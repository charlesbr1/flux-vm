# The map

Flux is a total, causal, deterministic application language for the web platform, documented
across a Guide you read in order and a Reference you land in from search. This page is the
index to both: every page on the site, grouped the way the left navigation groups it, each
with a one-line statement of what it covers. Where the
[Overview](overview.md) states the model in prose, this page hands you
the whole table of contents and the shortest path to the page you actually need.

Two doors, one book. The **Guide** teaches the language as a narrative, one runnable idea at a
time; the **Reference** — split into The Language, the Language Spec, the FVM and the FDK —
specifies it exhaustively for random access. Support pages sit beside both.

**New here? Start with [Guide §1 — What is Flux?](../../guide/01-what-is-flux.md) →**

## Reading paths

Pick the path that matches why you are here; each names the pages to read in sequence.

- **New to Flux** — read the Guide in order. It opens with
  [What is Flux?](../../guide/01-what-is-flux.md),
  [Why Flux is built this way](../../guide/02-why-built-this-way.md) and
  [Your first session](../../guide/03-your-first-session.md), then builds through streams, kinds,
  clocks, signals, the four planes, scenes, applications and trust to
  [Where to go next](../../guide/15-where-to-go-next.md).
- **Writing programs** — start from the [Cookbook](../../guide/13-cookbook.md), reach for the
  [FDK overview](../fdk/overview.md) when you need an API, and keep the language spec
  — [Kinds](../spec/kinds.md), [Operators](../spec/operators.md),
  [Grammar](../spec/grammar.md) — at your elbow.
- **Evaluating the guarantees** — read [Guarantees](../../support/guarantees.md), then
  [Compiler & runtime](../fvm/compiler-and-runtime.md) for how each one is enforced
  and machine-verified, with [Kinds](../spec/kinds.md) for the type system the rest
  leans on.
- **Extending the host** — representations, tools and panes are covered in
  [Host integration](../fvm/host-integration.md).

![A map of the site: the Learn and Look-up doors and the reference pillars](../../../flux/assets/reading-map.svg)
*Figure — the two doors and the reference pillars, and how a reader crosses between them.*

## Landing

| Page | Covers |
|---|---|
| [Flux](../../presentation.md) | The one-page introduction: the mental model, one line of code, and the doors into the Guide and Reference. |

## The Guide

The Learn door — fifteen linear chapters, each teaching one idea and closing with a down-link
to the formal rules.

| Page | Covers |
|---|---|
| [§1 — What is Flux?](../../guide/01-what-is-flux.md) | The mental model, what programs look like, where they run, trust tiers, honest non-goals. |
| [§2 — Why Flux is built this way](../../guide/02-why-built-this-way.md) | The design pillars, from intuition: total, causal, byte-deterministic, dimensional, fire-walled, capability-secure, optimizable. |
| [§3 — Your first session](../../guide/03-your-first-session.md) | From one line to parameters, composition, state, multi-timeframe, canvas and a first app. |
| [§4 — Streams, delay and running state](../../guide/04-streams-delay-state.md) | Values as streams, `delay`, windows and `scan` — how state is expressed without mutation. |
| [§5 — Kinds — types that carry meaning](../../guide/05-kinds.md) | Kinds as dimensions, and how a kind alone infers the presentation. |
| [§6 — More than one clock](../../guide/06-more-than-one-clock.md) | Clocks, `@`, causality and multi-timeframe composition. |
| [§7 — Signals, marks and alerts](../../guide/07-signals-marks-alerts.md) | Turning computed streams into signals, on-chart marks and alerts. |
| [§8 — The four planes](../../guide/08-the-four-planes.md) | ANALYSIS / CANVAS / TRANSITION / APP and the one-way firewall between them. |
| [§9 — A scene that moves](../../guide/09-a-scene-that-moves.md) | Building a canvas scene and animating between computed states with transitions. |
| [§10 — Building an application](../../guide/10-building-an-application.md) | The Elm-architecture core: messages, subscriptions, commands, slots. |
| [§11 — Determinism, replay and trust](../../guide/11-determinism-replay-trust.md) | Why replay re-derives the same numbers and the same scene, and what that buys you. |
| [§12 — Working in the editor](../../guide/12-working-in-the-editor.md) | Kind-aware completion, hover docs, live preview, dataflow debugging. |
| [§13 — Cookbook — recipes that run](../../guide/13-cookbook.md) | Working recipes for every aspect of the language. |
| [§14 — What Flux deliberately doesn't do](../../guide/14-what-flux-doesnt-do.md) | The deliberate non-goals and the trades behind them. |
| [§15 — Where to go next](../../guide/15-where-to-go-next.md) | The onward paths into the Reference, by what you want to do next. |

## Reference · The Language

The model, the pillars, the planes, and the ground rules that run through every other page.

| Page | Covers |
|---|---|
| [Overview — a dataflow language](overview.md) | What a Flux program is, the four planes, the FDK, and the range one runtime stands behind. |
| [The map](the-map.md) | This page — every page on the site and the paths through them. |
| [The seven design pillars](seven-design-pillars.md) | Total, causal, byte-deterministic, dimensional, fire-walled, capability-secure, optimizable — one by one. |
| [The four planes & the firewall](four-planes-firewall.md) | ANALYSIS / CANVAS / TRANSITION / APP, the one-way firewall, and `live()`, in depth. |
| [Non-goals (v1)](non-goals.md) | What Flux does not attempt, and why each boundary is deliberate. |
| [Conventions & notation](conventions.md) | How kinds, error codes, invariants and sample annotations are written throughout the docs. |
| [Implementation status](implementation-status.md) | What is implemented versus sealed-design-staged, and the meaning of the inline status labels. |

## Reference · Language Spec

The normative specification of the ANALYSIS plane and the plane surfaces — grammar, kinds,
operators, inference, time, canvas, transitions and the app harness.

| Page | Covers |
|---|---|
| [Lexical structure](../spec/lexical-structure.md) | Tokens, literals, interpolation, keyword tiers, newline rules. |
| [Grammar](../spec/grammar.md) | The normative grammar, the single arrow's four readings, precedence, formal properties. |
| [Kinds — the dimensional type system](../spec/kinds.md) | Sorts, the lattice, coercion, tags, named types — the canonical home of the kind algebra. |
| [Operators](../spec/operators.md) | The dimensional algebra of every operator; UFCS; `with`; the `?` family. |
| [Inference & the error policy](../spec/inference.md) | Kind inference, presentation inference (kind → pane/scale/guides), and the error policy. |
| [Time & state (Analysis)](../spec/time-and-state.md) | Streams, delay, windows, `scan`, clocks and `@`, causality, `live()`. |
| [The Canvas plane](../spec/canvas.md) | Signals as properties, spaces, events → actions, primitives, the performance model. |
| [The Transition plane](../spec/transitions.md) | Morph, replay, focus, view — cosmetic interpolation between computed states. |
| [The App plane](../spec/app-plane.md) | The Elm-architecture core, messages, subscriptions, commands, slots, capabilities. |

## Reference · The FVM

How Flux runs: the two engines behind the one contract, memory, optimization, concurrency,
host integration, packaging and the verification that ties them together.

| Page | Covers |
|---|---|
| [Overview — two engines, one contract](../fvm/overview.md) | The interpreter and the WASM backend, and the contract that makes them interchangeable. |
| [Compiler & runtime](../fvm/compiler-and-runtime.md) | The pipeline, interpreter ≡ WASM (I7), pinned routines, budgets, the verification harness. |
| [The optimizer](../fvm/optimizer.md) | The correctness law, translation validation, tiers T0–T3, the cost model. |
| [Memory model](../fvm/memory-model.md) | Value representation, SoA columns, the liveness plan, slotmaps, arenas, linear memory. |
| [Concurrency & the 1≡N proof](../fvm/concurrency.md) | Scheduling the pure DAG, barriers vs work-stealing, 1 ≡ N byte-equality. |
| [Host integration](../fvm/host-integration.md) | The five descriptors, open registries, representations, extension seams. |
| [Packages & distribution](../fvm/packages.md) | fluxpack, content addressing, minimal version selection, capability aggregation. |
| [Verification & reproducible builds](../fvm/verification.md) | The harness, the golden corpus and differential tests, and reproducible-build proofs. |

## Reference · The FDK

The Flux Development Kit — the standard prelude and the pillar APIs, all bounded,
capability-gated, and specified to the same determinism bar as the core.

| Page | Covers |
|---|---|
| [Overview & the prelude](../fdk/overview.md) | Prelude, namespaces, doc-as-data, the capability model, status matrix. |
| [compute](../fdk/compute.md) | `math/stat/vec/decimal/time/ta`, `Table`/`Col`/`Mat` dataframes, domain libraries. |
| [collections](../fdk/collections.md) | `Vec`/`Deque`/`Map`/`Set`/`Tree` — bounded, ordered, value-semantic. |
| [units](../fdk/units.md) | `meas[u]` quantities: conversions, affine point/delta, walls. |
| [asset & currency](../fdk/asset-currency.md) | Asset tags `(B,Q[,@v])`, `fx` and `money`, venues, `toSource`. |
| [text](../fdk/text.md) | `string`, `str/fmt`, the Md codec, editing, highlighting, diff, search, validators. |
| [i18n](../fdk/i18n.md) | Locales, message catalogues, MessageFormat 2, collation, RTL. |
| [color](../fdk/color.md) | The `color` kind, construction, OKLab interpolation, output channels. |
| [display](../fdk/display.md) | Scenes as values, the two strata, 2D/3D models, `viz.*`, panes, tool bindings. |
| [net](../fdk/net.md) | Verbs, transports, codecs, streams, backpressure, presets, cache/offline. |
| [host-services](../fdk/host-services.md) | Files, clipboard, notifications, auth, payments, media, print, fonts, embedding. |
| [server](../fdk/server.md) | Headless apps, shared storage with tiered ACLs, prerender, the third determinism leg. |

## Support

Beside both doors: what is promised, the common questions, and every term defined.

| Page | Covers |
|---|---|
| [Guarantees](../../support/guarantees.md) | What is guaranteed, and how each guarantee is enforced and machine-verified. |
| [FAQ](../../support/faq.md) | Common questions answered by the model, and the deliberate non-goals. |
| [Glossary](../../support/glossary.md) | Every term, precisely defined. |

## See also

- [Overview — a dataflow language](overview.md) — the model stated in prose, if you want the idea before the index.
- [Conventions & notation](conventions.md) — how kinds, error codes and invariants are written across every page.
- [Implementation status](implementation-status.md) — what is implemented versus sealed-design-staged.
- [Guide §1 — What is Flux?](../../guide/01-what-is-flux.md) — the start of the linear path through the same material.
- [Kinds — the dimensional type system](../spec/kinds.md) — the type system everything else leans on.
- [FDK overview](../fdk/overview.md) — the libraries and the capability model.
