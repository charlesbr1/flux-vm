# Flux — Language & FDK documentation

Flux is a **total, causal, deterministic, capability-safe language for streaming computation
*and* typed user interface**, compiled to WebAssembly and the GPU. A Flux program is not a
sequence of instructions — it is a **typed dataflow graph**: every value is a stream, every
stream carries a **kind** (its dimension, not only its shape), and the engine — not the author
— owns evaluation, incrementality, memory and scheduling. Four cooperating planes separate what
a program *computes* (ANALYSIS) from what it *shows* (CANVAS), how it *animates between states*
(TRANSITION), and how it *interacts and persists* (APP), with a one-way firewall between them
that makes the core guarantees structural rather than disciplinary.

The language ships with the **FDK** (*Flux Development Kit*): the standard prelude and the
pillar APIs — compute (dataframes, statistics, domain math), collections, color, text, i18n,
units, networking, display, host services, the server plane, and asset/currency identity —
all bounded, capability-gated, and specified to the same determinism bar as the core.

Flux does not replace the web page; it **inhabits** it. A page is a static HTML shell — cheap,
fast, indexable — carrying interactive **`<div>` islands** rendered by the real engine where
the content is live, rich, or visual. In the place of a conventional stack — a UI framework, a
charting library, a 3-D library, a state manager, and, the moment any code is not yours, a
sanitizer — Flux is **one language**, and it carries what that assembly cannot: totality,
byte-identical determinism, bounded memory, and capability safety by construction. The full
identity — the three pillars, the islands model, the moat, safety by construction — is stated
once in [The vision](book/00-vision.md); the pages here describe mechanism and refer back to it.

One dataflow VM stands behind every surface — a live chart, a dashboard, a data-visualisation,
a 3-D scene, a server-checked game — because the four planes span *compute → show → animate →
interact*. Financial charting and market analytics are the **flagship**: the origin of the
language and a demanding domain that rides on top of the model, which is why many examples plot
prices, though nothing in the model is specific to markets. This documentation is itself meant
to run — its examples are live islands rendered by the engine, the language shown doing on the
page what the page claims. One line shows the character — **one VM, many surfaces**:

```flux
plot rsi(close, input(14))   // osc(0,100) → its own pane, 0–100 scale, 30/70 guides, params UI — all inferred
```

![The four planes](assets/four-planes.svg)
*Figure — the four planes and the one-way firewall.*

## Reading paths

- **New to Flux** — read the book in order:
  [What is Flux](book/01-what-is-flux.md) →
  [Design pillars](book/02-design-pillars.md) →
  [Getting started](book/03-getting-started.md) →
  [The four planes](book/04-the-four-planes.md).
- **Writing programs** — the [cookbook](guides/cookbook.md), then the
  [FDK reference](fdk/index.md) for the API you need, with the
  [language reference](#language-reference) at your elbow.
- **Evaluating the guarantees** — [Guarantees](guides/guarantees.md), then
  [Compiler & runtime](internals/compiler-and-runtime.md) and
  [Kinds](reference/kinds.md).
- **Extending the host** (representations, tools, panes) —
  [Host integration](internals/host-integration.md).

## The map

### The book

| Page | Covers |
|---|---|
| [01 — What is Flux](book/01-what-is-flux.md) | The mental model, what programs look like, where they run, trust tiers, honest non-goals |
| [02 — Design pillars](book/02-design-pillars.md) | Total · causal · byte-deterministic · dimensional · fire-walled · capability-secure · optimizable |
| [03 — Getting started](book/03-getting-started.md) | From one line to parameters, composition, state, clocks, canvas and a first app |
| [04 — The four planes](book/04-the-four-planes.md) | ANALYSIS / CANVAS / TRANSITION / APP in depth; the firewall; `live()` |

### Language reference

| Page | Covers |
|---|---|
| [Lexical structure](reference/lexical-structure.md) | Tokens, literals, interpolation, keyword tiers, newline rules |
| [Grammar](reference/grammar.md) | The normative grammar, the single arrow's four readings, precedence, formal properties |
| [Kinds](reference/kinds.md) | The dimensional type system: sorts, lattice, coercion, tags, named types |
| [Operators](reference/operators.md) | The dimensional algebra of every operator; UFCS; `with`; the `?` family |
| [Inference](reference/inference.md) | Kind inference; presentation inference (kind → pane/scale/guides); the error policy |
| [Time and state](reference/time-and-state.md) | Streams, delay, windows, `scan`, clocks and `@`, causality, `live()` |
| [Canvas](reference/canvas.md) | Signals as properties, spaces, events → actions, primitives, the performance model |
| [Transitions](reference/transitions.md) | Morph, replay, focus, view — cosmetic interpolation between computed states |
| [App plane](reference/app-plane.md) | The Elm-architecture core, messages, subscriptions, commands, slots, capabilities |

### FDK reference

| Page | Covers |
|---|---|
| [FDK overview](fdk/index.md) | Prelude, namespaces, doc-as-data, the capability model, status matrix |
| [compute](fdk/compute.md) | `math/stat/vec/decimal/time/ta`, `Table`/`Col`/`Mat` dataframes, domain libraries |
| [collections](fdk/collections.md) | `Vec`/`Deque`/`Map`/`Set`/`Tree` — bounded, ordered, value-semantic |
| [color](fdk/color.md) | The `color` kind, construction, OKLab interpolation, output channels |
| [text](fdk/text.md) | `string`, `str/fmt`, the Md codec, editing, highlighting, diff, search, validators |
| [i18n](fdk/i18n.md) | Locales, message catalogues, MessageFormat 2, collation, RTL |
| [units](fdk/units.md) | `meas[u]` quantities: conversions, affine point/delta, walls |
| [net](fdk/net.md) | Verbs, transports, codecs, streams, backpressure, presets, cache/offline |
| [display](fdk/display.md) | Scenes as values, the two strata, 2D/3D models, `viz.*`, panes, tool bindings |
| [host services](fdk/host-services.md) | Files, clipboard, notifications, auth, payments, media, print, fonts, embedding |
| [server](fdk/server.md) | Headless apps, shared storage with tiered ACLs, prerender, the third determinism leg |
| [asset & currency](fdk/asset-currency.md) | Asset tags `(B,Q[,@v])`, `fx` and `money`, venues, `toSource` |

### Internals

| Page | Covers |
|---|---|
| [Compiler & runtime](internals/compiler-and-runtime.md) | The pipeline, interpreter ≡ WASM (I7), pinned routines, budgets, the verification harness |
| [Memory model](internals/memory-model.md) | Value representation, SoA columns, the liveness plan, slotmaps, arenas, linear memory |
| [Optimizer](internals/optimizer.md) | The correctness law, translation validation, tiers T0–T3, the cost model |
| [Concurrency](internals/concurrency.md) | Scheduling the pure DAG, barriers vs work-stealing, 1 ≡ N byte-equality |
| [Packages](internals/packages.md) | fluxpack, content addressing, minimal version selection, capability aggregation |
| [Host integration](internals/host-integration.md) | The five descriptors, open registries, representations, extension seams |

### Guides

| Page | Covers |
|---|---|
| [Cookbook](guides/cookbook.md) | Working recipes for every aspect of the language |
| [Guarantees](guides/guarantees.md) | What is guaranteed, and how each guarantee is enforced and machine-verified |
| [Editor](guides/editor.md) | Kind-aware completion, hover documentation, live preview, dataflow debugging |
| [FAQ](guides/faq.md) | Common questions answered by the model; deliberate non-goals |
| [Glossary](guides/glossary.md) | Every term, precisely defined |

## Implementation status

The documentation describes **Flux v1 as specified** by the sealed design plans
(`docs/DESIGN-flux-*.md`). Status at a glance:

| Area | Status |
|---|---|
| ANALYSIS-plane core — grammar (Lezer), kinds & inference, DAG interpreter, optimizer with translation validation, golden corpus & differential tests | **Implemented** (`src/flux/lang`) |
| WASM backend (Binaryen), multi-worker execution (shared memory, atomic ready-counters), chart wiring | **Implemented** (`src/flux/lang`, `src/flux/display`) |
| fluxpack distribution format — writer, loader, manifest, verification, rebuild gate | **Implemented** (`src/flux/pack`) |
| CANVAS / TRANSITION planes | Sealed design; implementation staged |
| APP plane (TEA harness, capabilities, slots) | Sealed design; implementation staged |
| FDK pillars (collections first, then per the frozen order) | Sealed designs; implementation staged |

Individual pages do not repeat this table; features the design itself defers are labelled
**Post-v1**, **Reserved**, or **Open decision** inline (see the conventions below).

## Conventions used throughout

- **Kinds** are written in code style: `price`, `level`, `osc(0,100)`, `signal`, `vec(κ, N)`, `record{…}`.
- **Error codes** are verbatim and load-bearing: `[ErrDim]`, `[ErrCausal]`, `[ErrTotal]`, `[ErrFirewall]`, `[WarnTop]`…
- **Invariants** are numbered I1–I7 (the clock/determinism contract); **amendment rules** A1–A15 refine the kind system.
- Sample lines carry teaching annotations: `plot x   // level → centered pane` ; rejected forms are marked `// ✗ [ErrDim] …`.
- **Post-v1.** / **Reserved.** / **Open decision.** label design-deferred material inline.

## See also

- [What is Flux](book/01-what-is-flux.md) — start here if the language is new to you.
- [Getting started](book/03-getting-started.md) — the first program, and what it infers for you.
- [Kinds](reference/kinds.md) — the dimensional type system everything else leans on.
- [Guarantees](guides/guarantees.md) — what is promised, and how each promise is machine-checked.
- [FDK overview](fdk/index.md) — the libraries and the capability model.
- [Glossary](guides/glossary.md) — every term, precisely defined.
