# Guarantees

This page is for the reader who has to decide whether to trust Flux with something that matters.
It states each guarantee in one sentence, says exactly what it does and does not cover, and names
the **machine check** that enforces it — because a guarantee whose only enforcement is a promise
in a document is not a guarantee.

Nothing here is aspirational. Where a limit is real, it is stated as a limit.

## The seven guarantees

| Guarantee | In one sentence | Enforced by |
|---|---|---|
| **Totality** | Every program terminates, and its cost per step is known before it runs. | Const-folded bounds on every window, loop and collection; a graph-size budget; `[ErrTotal]` at compile time |
| **Causality (no-repaint)** | A value, once produced for a step, can never change. | Past-only delays; closed-unit resampling; every feedback cycle crosses a unit delay; `[ErrCausal]` |
| **Byte-determinism** | The same program on the same data produces the same bytes, on every engine and every machine. | Pinned routines; a fixed reduction order; canonical `na`; the I7 gate at **every** compilation |
| **Dimensional soundness** | Meaningless arithmetic does not compile. | The kind lattice and the operator algebra, enumerated and machine-checked per family |
| **The firewall** | Presentation may read analysis; analysis may never read presentation. | A static dependency check; `[ErrFirewall]` |
| **Capability security** | A script has no ambient authority; every effect is inert data the host executes under a granted capability. | Compile-time rejection of an ungranted request (`[ErrCapDenied]`); a model-checked capability monitor |
| **Verified optimization** | The optimizer cannot ship a wrong value. | Translation validation against the unoptimized graph, **at every compilation** |

## What each one actually means

### Totality

Every window, every loop, every collection carries a **constant** bound, under a cap. A program
that cannot state its bound does not compile.

**What it covers.** Termination, and a cost per step that is computable at compile time. There is
no per-step timeout, because there is nothing to time out: an over-budget program is *rejected*,
not killed.

**And the verdict itself is deterministic.** Accept or reject is a **pure function of the source**,
decided by counters alone — never by a clock. The editor's build timeout (on the order of two
seconds) is an *interactive cancellation*, a matter of keeping the UI responsive; it is **never a
verdict**.

> **Why this rule exists.** A wall-clock verdict would be machine-dependent — the same script
> accepted on a fast machine and rejected on a slow one. Two users would then not be running the
> same language, and replay, which assumes that what compiled there compiles here, would break;
> anti-cheat would break with it. Determinism has to start at the compiler's answer, or it does not
> hold anywhere downstream.

**What it does not cover.** It does not make your algorithm fast. It makes its cost *knowable*.

### Causality — "no-repaint"

Delays reach backwards only. A resample reads the **last closed** unit of a coarser clock, never
the one still forming. Every feedback cycle must cross a unit delay.

**What it covers.** A value, once produced for a step, is the value it keeps. Live and
historical evaluation produce **the same bytes**. Repaint is not discouraged — it is
*inexpressible*: there is no syntax for a negative index, and no name for the forming unit inside
analysis.

**The one exception, and its wall.** `live(e)` reads the forming unit, and it may flow **only** to
display sinks. Feeding it into an alert, an assertion or a calculation is `[ErrFirewall]`. A
script that uses it is flagged **non-replayable**, visibly, in the guarantees panel.

### Byte-determinism

Scalar `f64`. No SIMD in the deterministic domain. No floating-point reassociation. Every
transcendental, every decimal operation, every Unicode fold, every calendar addition, every random
draw, and every sort over absent values goes through **one pinned routine**, shared by the
interpreter, the compiled module and the server.

**What it covers.** Two engines agree bit for bit. A golden holds. Replay reconstructs a model
exactly.

**Post-v1.** Server re-execution — a server re-running a client's work to catch a forged result —
rests on exactly this determinism, and is designed. But in v1 the native/server leg is verified
**client-side**: re-execution on the server follows the server port of the grader, and is deferred.

**What it does not cover.** Presentation. The GPU, the compositor, unseeded randomness and
wall-clock time are **outside** the oracle by design — and the firewall guarantees they never
enter it.

### Dimensional soundness

A price is not a volume; a BTC price is not an ETH price; an exact decimal is not a float. Adding
them is a **compile error**, not a runtime surprise and not a silently wrong number.

**What it covers.** A whole class of bugs that other systems find in production, if at all.

**What it does not cover.** It is not a proof system. An `osc(0,100)` bound is a *presentation
claim*, not a runtime invariant — only `clamp` makes a bound real. Flux deliberately has no
solver, and says so.

### The firewall

Four things may never reach analysis: screen space, the wall clock, unseeded randomness, and the
forming unit. All four raise `[ErrFirewall]`.

**What it covers.** A stranger's animated, random, interactive scene can run **next to** the
number your decision rests on, and cannot touch it. This is what makes user-generated content a
routine act rather than a risk assessment.

### Capability security

A script holds no capability object. It emits a **request**; the host, the only holder of the
resource, executes it — and only if the manifest declared it and the user granted it.

**What it covers.** No ambient authority. No token in the script. No re-delegation. A transitive
manifest that surfaces a dependency's appetite for the network **before install**, capped by the
user's grant. A revocation mid-session is journaled, so a re-fold reproduces it and commands
issued after it **fail closed**.

**The honest limit.** The language is safe by construction; the **capability monitor and the view
sanitizer** are ordinary code, and they are the residual attack surface. That is precisely why
they are the one component that earns a model check, and why the view primitives are a closed,
typed set rather than a string.

There is a structural reason that surface stays *small*. A conventional interactive page is a
stack — a UI framework, a charting library, a 3-D library, a state manager, and, the moment any
code is not the author's, a third-party sanitizer over free markup — and a sanitizer is a filter,
so new escapes are found against it for as long as it exists. Flux is one language in place of that
stack, and visual richness arrives as
[typed style props](../fdk/display.md#typed-style-props-not-a-style-string) — a length, a `color`,
a closed variant the host validates — never a CSS string a constructor could hand over. There is
nothing to filter, so no third-party sanitizer is bolted on; what remains to review is the monitor
and the view sanitizer, not an open string. See
[the vision · safety by construction](../book/00-vision.md#safety-by-construction).

### Verified optimization

The reference semantics of a program is the evaluation of its **unoptimized** graph. Every
compilation checks the optimized module against it, **bit for bit**, on hostile data.

**What it covers.** A miscompilation cannot ship. If the optimizer diverges, the compile serves
the unoptimized path and raises a diagnostic that turns the test suite red.

**The honest limit.** The gate proves equality over the corpus's value coverage and up to a sweep
ceiling of periods. A rule whose divergence only appears beyond that ceiling would pass — which is
why rules touching kernels or state carry an explicit proof obligation at the real maximum period.

## The verification harness

The guarantees are checked by a suite whose sub-suites each declare an oracle and a corpus:

| Suite | Asserts | Blocking |
|---|---|---|
| **Goldens** | every example is a deterministic golden; an unchanged golden stays byte-identical | yes |
| **Properties** | principality; confluence (the kind is invariant under any topological order); incremental re-typing ≡ full inference; the memory plan is a deterministic function of the graph | yes |
| **Fuzz + a well-typed generator** | the parser and the type checker are **total** (any input yields one tree or a clean rejection); the generator emits type-correct causal graphs that feed the oracle | yes, once it feeds the oracle |
| **Differential oracle** | interpreter ↔ WASM ↔ native kernel — covering I6, optimized ≡ reference, and I7 | yes |
| **Metamorphic** | the enumerated semantics-preserving relations: optimized ≡ reference · interpreter ≡ WASM ≡ server · 1 ≡ N workers · peak-plan ≡ sum-plan · confluence under any topological order · recompile ≡ recompile, byte-identical · the absolute draw-list is invariant to target and sequence | yes |
| **Stress 1 ≡ N** | the same graph under one worker and under many, adversarially assigned: identical bytes, zero concurrent slot writes | yes |
| **Lattice enumeration** | the laws and every admissibility judgment, enumerated per family | yes |
| **Capability monitor** | "no command outside the manifest is ever executed" | yes |
| **Bench** | the cost model is calibrated by measurement; the runtime peak equals the planned peak | advisory |

One subtlety is worth knowing about, because it is the kind of thing a careful reader asks: the
three-way oracle calls **the same pinned routine** on all three sides, so it is *blind to a bug
inside a pinned routine*. Each pinned routine therefore carries a **second, independent reference
implementation**, compared bit for bit on fuzzed input. The oracle catches disagreement; only the
second implementation catches a shared mistake.

## Reproducible builds

The build hash is a pure function of the source, the dependency closure, the compiler version, the
pinned routines and the canonical memory plan. The **rebuild gate** recompiles the same inputs
twice — on different machines, with different thread counts — and asserts the emitted module is
byte-identical.

Server-side replay depends on this. A non-reproducible build would break replay *silently*,
because a value-level oracle cannot see the bytes emitted across two compilations.

## The guarantees panel

After a compile, the editor states what your program actually earned:

```
No-repaint · No-lookahead · Déterministe · Mémoire bornée
Byte-identique (interp ≡ WASM : 1961 barres × 2 col)   (conditional — appears once the I7 gate CONCLUDES, non-empty, for this program)
⚠ contient live() → non-replayable                     (conditional — only when the program lowers a live())
séries live : …                                        (conditional — names the live sinks, one line after the badge)
```

It is not decoration. A guarantee you traded away should be visible at the moment you traded it —
and a guarantee that is *earned later* appears **when it is earned**, never before.

*(Typography note: the `✓` glyphs in the language spec's rendition are the spec's own
presentation. The editor renders the bare labels above, joined with `·` in the chip tooltip —
what is verbatim here is the **label text**, which is what a user searches for.)*

⚠ **These are the panel's labels verbatim**, mixed English/French as the language spec fixes them
(`DESIGN-flux-lang.md`, §10.2). An earlier version of this page rendered them fully anglicised —
`No look-ahead`, `Deterministic`, `Bounded memory` — which matched neither the spec nor the
editor: a third spelling of the same four things. Quoting a UI in a doc is quoting, not
translating.

### The panel ⇄ the seven guarantees

The panel is a **per-program summary shown by the editor**; this page is the SSOT for what the
*language* guarantees. They use different vocabularies on purpose — one answers « what did THIS
program earn », the other « what does Flux enforce ». The correspondence, so the two stop
drifting apart:

| Panel line | Guarantee above | Why the wording differs |
|---|---|---|
| `✓ No-repaint` | **Causality (no-repaint)** | same property, the panel keeps the short name users search for |
| `✓ No-lookahead` | **Causality (no-repaint)** | the same theorem read forward: a step may not read the future |
| `✓ Déterministe` | **The firewall** (+ pinned routines) | the panel states the *outcome* — no presentation signal reached analysis — where the guarantee names the *mechanism* |
| `✓ Mémoire bornée` | **Totality** | totality bounds cost AND peak-live memory (A13); the panel surfaces the half a user feels |
| `✓ Byte-identique (…)` *(conditional)* | **Byte-determinism** | ⚠ see below — a **fact of the I7 gate**, shown when it concludes, never before |
| *(no panel line)* | **Dimensional soundness** · **Capability security** · **Verified optimization** | enforced at compile time; a program that violates them does not compile, so there is nothing to display for a program that did |

⚠ **Why `Byte-identique` is conditional.** The language spec lists it as a fifth panel line, and
the reason it cannot be a *static* one is a category one: the four static lines are properties
the compiler proves for *this* program before anything runs. Byte-determinism is enforced — the
I7 gate blocks every compilation that diverges, comparing 64-bit words so that a NaN payload or
a −0 sign counts as a difference — but it is established **after** the panel first speaks, **in
a worker**, on a **hostile synthetic corpus** rather than your data, and **not at all** for
programs outside the engine slice (those run on the interpreter alone, with no module to
compare against). So the line states a **fact, once the fact exists** (`DESIGN-flux-lang.md`
§18.9, resolution B): it appears when the gate has **concluded non-empty** for the current
program, names what was proven — N bars × M sink columns compared bit-for-bit — and appends the
optimizer-fallback diagnostic when the compiling session reported one (`— optimiseur écarté (gate) : …`, the O0
artifact that serves is itself gated; the diagnostic is deliberately NOT persisted — an
artifact served from cache does not carry it, only the session that compiled reports it). No
conclusion yet, an empty gate (zero columns compared), or no module at all ⇒ no line: an
`ok:true` that compared nothing is not displayed as proof.

## What is not guaranteed

Stated plainly, because a trust page that only lists strengths is a sales page:

- **Presentation is not deterministic**, and does not try to be. The GPU, the compositor and
  unseeded randomness are outside the oracle — contained by the firewall, never eliminated.
- **Replay proves coherence, not truthfulness.** A host-pushed payload journaled as data — a pick
  result, a pre-computed outcome — is re-folded verbatim; replay does not re-run the ray-cast to
  attest it. A score that depends on such an outcome needs the server to re-derive it, or must be
  excluded from a shared leaderboard. This is a **named open problem**, not a hidden one.
- **Post-v1.** Server re-execution is designed, not shipped. The determinism that would let a
  server re-run a client's work and catch a forged result is real, and verified — but in v1 it is
  verified *on the client*. The server leg waits on the server port of the grader.
- **Bounds are claims, not invariants.** `osc(0,100)` says what a value conventionally is, not
  what it provably is. Only `clamp` makes it real.
- **The sandbox rests on two pieces of ordinary code** — the capability monitor and the view
  sanitizer. Everything else is safe by construction; those two are safe by review, by model
  checking, and by fuzzing.

## See also

- [Design pillars](../book/02-design-pillars.md) — the same properties, from the design side.
- [Compiler and runtime](../internals/compiler-and-runtime.md) — the gate and the pinned routines.
- [Optimizer](../internals/optimizer.md) — the correctness law, and the rewrites that look sound and are not.
- [Concurrency](../internals/concurrency.md) — why parallelism cannot change a value.
- [App plane](../reference/app-plane.md) — capabilities, journals, and replay.
- [FAQ](faq.md) — the questions this page provokes.
