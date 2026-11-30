# Flux — positioning: uncommon strengths, honest limits

The pitch and the boundary are the same coin: the discipline that makes Flux uniquely
safe (total, sandboxed, deterministic, a controlled render surface) is exactly the
discipline that bounds what it is for. Selling the strengths hard *and* naming the
limits plainly is what makes the claims credible instead of hype — the same standard
we held the benchmark to.

## The one-liner

Flux is a small deterministic VM, with its compiler, that runs **inside the browser** —
so you can finally run untrusted or generated code **safely**, and get **bit-identical
results on every machine**, for reactive, visual, client-side apps. It is not a backend,
not a general-purpose language, and not for unbounded or SIMD-heavy computation.

## Uncommon strengths (sell these — they are genuinely rare)

**1. A compiler + VM that live in the page.**
Languages normally compile ahead-of-time on a dev machine. Flux ships a small
compiler-to-WebAssembly and a VM into the browser itself, so it *accepts, compiles,
gates and runs* code at runtime, client-side. That single fact unlocks live editing,
hot-reload, generated code, and "the program is data you can ship." Almost nothing on
the web does this with real language guarantees.

**2. Finally — untrusted code running safely in a web app.**
The web's `eval()` is a loaded gun; third-party / user / AI code risks XSS, data
exfiltration, a hung tab, a supply-chain poison. WebAssembly alone sandboxes *memory*.
Flux adds the guarantees WASM does not: **capability default-deny** (no network, DOM,
storage or cookies unless explicitly granted), **totality** (the code cannot hang the
tab), **bounded memory & declarative resource lifetime** (it cannot leak memory, and
sockets/timers/subscriptions are released by construction — there is no manual `close()`
to forget), **no-repaint** (it cannot rewrite already-produced history), and effects are
inert descriptors the host executes under granted capabilities. So a **marketplace of user
indicators/strategies**, a **plugin ecosystem**, or **AI-generated UIs** can run *in the
page*, safely. The web never had a good story for this; Flux is one.
*Honest caveat (verified): this capability / app-plane sandbox is **sealed design, staged
for v1+, not yet shipped** — it rests on two ordinary reviewed-and-fuzzed components, and
v1 replay proves execution **coherence**, with server-side re-verification of truthfulness
coming post-v1. Present it as a designed guarantee on the way, not a shipped fact.*

**3. Identical results on every machine — the web's oldest nightmare, for compute.**
"Works on my machine" is endemic to the web: transcendentals, floating-point, canvas and
font rasterisation diverge across browsers, OS and GPU. Flux **pins its arithmetic** (its
own transcendental library, canonical NaN, f64 everywhere) and binds the interpreter and
the compiled module **bit-for-bit (I7)**, so the same program computes the same bits
everywhere. Existential for trading (everyone's indicator agrees to the last bit); it also
gives goldens, non-flaky tests, and a server that can **re-run a client's work to catch a
lie**. Scope: the guarantee is bit-identical **computation** and a deterministic **scene /
draw-list**. The scene's **graphics and text both render on WebGPU** — GPU-accelerated, sidestepping
HTML-DOM layout cost — text as an **SDF glyph atlas**, crisp at any zoom and DPR; accessibility
rides a separate host **a11y membrane** (`describe:`/`a11y:` annotations), not glyphs left in the DOM. So "GPU-fluid rendering that avoids the DOM's layout
slowness" is fair, with one honest nuance — the bit-identity is the *numbers and the
scene*, not the pixels; pixel-exactness across different GPUs is not the promise. Say "the
same numbers and the same scene on every machine, drawn on a GPU path with crisp,
accessible SDF text" — never "identical pixels on every GPU."

**4. The type is the configuration.**
Dimensional **kinds** (a value knows it is a price, an oscillator, a ratio) let the engine
*infer* the presentation — pane, scale, guides, colour. You do not configure a chart; you
plot a value, and nonsensical arithmetic fails at compile. A whole class of config
boilerplate disappears.

**5. Replay and audit are free.**
No-repaint plus a journal give **bit-exact replay**, time-travel debugging, undo/redo for
free, and an auditable record of exactly what happened — anti-cheat by re-execution,
reproducible bug reports, "scrub the history."

**6. One VM, many surfaces.**
compute -> show -> animate -> interact in one execution model and one artifact: charts,
reactive UIs, animated scenes, server-verified multiplayer — learned once.

## Honest limits (name these — they build trust, like a good "when not to use")

**1. It is client-side. It is not a backend.**
Despite a *server plane*, Flux is not for writing a REST API, a database, an auth service,
a message queue, or microservices. The server plane **re-runs the same deterministic app
server-side** to verify, persist and arbitrate (anti-cheat, storage tiers, authority) —
not a general backend runtime. Use a normal backend for backends.

**2. A specialized dataflow DSL, not a general application/systems language.**
No OS, compiler, video editor, 3-D modeler, or arbitrary CRUD-with-any-backend business
app. It excels at deterministic reactive dataflow with inferred presentation (indicators,
charts, live dashboards, reactive UIs, verified games) — not general software.

*When not to reach for it — and an honest nuance.* For a generic app with **no data-rich core
and no untrusted/verified code** (a plain CRUD form, a chat, a marketing page), reach for a
general safe-typed stack (Elm, TypeScript-React): the guarantees have nothing to pay for there.
The nuance an adversarial review pinned down: Flux is **not *strictly worse*** even there — it
still buys no-freeze-by-construction and free deterministic replay/undo that a Turing-complete
stack cannot *guarantee* — but those benefits lie **dormant** when nothing needs them, so they do
not justify the specialization cost. So the honest guidance is not "Flux is beaten on generic
apps" but "its advantages sleep there": use a general language for general apps, and reach for
Flux when a data-rich or untrusted/verified core makes the guarantees *pay*.

**3. Total ⇒ not Turing-complete — what that rules out, and whether it matters.**
Flux is **total**: every program provably terminates, which by definition makes it *not
Turing-complete*. The model is **unbounded over time, bounded per step**: a program is a
finite dataflow graph (node cap `MAX_NODES`), user `def`s form an *acyclic* graph (no
recursion — backstop `[ErrTotalRec]`), and iteration is only bounded combinators (`fold`
over a bounded `vec`, `scan` over the time axis, `loop(max, …)`; an un-const-foldable bad
bound is compile-rejected `[ErrTotal]`). A stream runs forever; the work *inside each tick*
is finite and statically bounded — exactly the synchronous-dataflow model of Lustre /
Esterel / SCADE, the languages that run avionics and trains, total for the same reliability
reasons.

What you genuinely cannot express (data-dependent, unbounded *inner* computation):

| Not expressible | Why | In-domain reality |
|---|---|---|
| Newton / gradient / fixed-point "until epsilon" | unbounded inner loop | Ship a fixed max-iteration bound — what numeric UI code does anyway |
| A general interpreter / language runtime / compiler | open-ended eval + recursion | Out of scope — use a host language |
| SAT / SMT / constraint solver with open search | unbounded search | Out of scope |
| Arbitrary-depth tree/graph traversal (depth unknown at compile) | recursion forbidden | Bounded depth works; truly-unbounded does not |
| "Simulate until steady state (unknown time)" / Life-to-fixpoint | unbounded | Fixed N steps — fine (games do exactly this) |
| Backtracking regex / unbounded backtracking | unbounded | text/net pillars deliberately have no regex |
| A Turing-machine / Rule-110 simulator | that *is* the definition | Out of scope by construction |

**Niche?** Honestly, no — because of the domain. The limit only bites on unbounded *inner*
computation, and Flux is **client-side and reactive**, where you never wanted that anyway:
an unbounded loop in a tick/render path is a **hung tab**, i.e. a bug. So across Flux's
domain (charts, dashboards, data-viz, reactive UIs, generative/AI-driven UIs, verified
casual games, marketplaces of user indicators) the constraint costs almost nothing while
buying the no-freeze guarantee. The rare things that *do* need unbounded iteration — a
solver, an interpreter — are exactly what you would never run on the UI thread; they belong
in a backend, where the "not a backend / not a general language" limits already send you.
Flux is **specialized** (reactive, visual, deterministic, client-side) over a **broad**
domain — honestly not general-purpose, but not a toy.

**4. Sandboxed means no ambient system access.**
No filesystem, no process spawning, no raw sockets beyond the gated `net` verbs, no OS
calls, no ambient authority. So: no desktop app with full system access, no CLI or build
tooling, nothing that must reach outside the capability sandbox.

**5. Determinism forecloses some performance and behaviours.**
No SIMD (byte-identity forbids it), so heavy signal-processing / ML-inference workloads
that need it are slower or out of scope. No true ambient randomness or wall-clock in the
pure planes (both must be seeded or host-provided), so true-RNG Monte-Carlo is *modelled*,
not native. No floating-point reassociation, so some numeric optimisations are off. Not
for HPC, ML training, or big-data batch — data is bounded by the browser.

*Scope — do not read this as "the data-viz core is slow".* An adversarial review corrected a
common mis-reading: the foreclosure above is scoped to **heavy SIMD-class compute** (DSP, FFT,
dense matrix, ML inference), **not** to charting/data-viz. On the **batch path every chart takes**,
Flux's fused, allocation-free dataflow *beats* the same algorithm written in allocating JS/TS — a
certified **×1.6–14**, and it comes from **O(n) fused pipelines, not from WASM as an execution
engine** (the engine itself is only ~1.1–2× a JS JIT). The one case native leads is a **single
O(1) kernel streamed bar-by-bar** with an f32 native stepper (**×5–8**) — and the batch path
takes it back. So the data-viz core is the **strongest-performing** path, not a slow one; its true
performance holes — real-time *simulation* and SIMD-heavy numerics — are the *adjacent* limits
named in #3 and above, never the core itself.

**6. A controlled render surface, not arbitrary DOM.**
Presentation goes through the CANVAS / display plane's vetted primitives, not free-form
HTML/CSS/DOM or arbitrary JS libraries in the render path. Excellent for consistent, safe,
GPU-friendly rendering; not a drop-in for "manipulate any DOM / use any React component"
(host islands exist for opaque substrates, but they are mediated). Not a general
web-page / React replacement.

*What "controlled" does and does not exclude (do not under-read it as "no rich UI").* The vetted
surface is **broad, not bare**. Structured and rich **text** — Markdown-class documents, sanitized
rich rendering, a full **editing** model (caret, selection, grapheme-safe edits, **IME**), syntax
highlighting, diff, search and form validators — is covered by the text pillar
([DESIGN-flux-text.md](DESIGN-flux-text.md)); the curated `ui` catalogue (v2 §2.9) covers the common
widget set; and accessibility is **by construction** on that surface (v2 §2.11). So the residual the
closed surface genuinely excludes is **non-text, arbitrary *interactive* content** — a bespoke
custom widget, a novel embed, or any existing React/DOM component dropped in *with* the guarantees —
which needs `ui:raw` (trusted, v2 §2.5) or a mediated host-island. Read the limit as "no arbitrary
*interactive* substrate, and no drop-in of the existing component ecosystem", **not** "no rich text
or documents".

## How to use this on the landing

- Lead the hero and the "Why Flux" grid with strengths 1-3 (in-browser VM · safe untrusted
  code · identical-everywhere) — they are the rare, differentiating ones — plus the
  type-infers-presentation reveal.
- Include a short, confident **"What Flux is not"** / "When not to reach for Flux" block.
  Naming limits 1-2 (not a backend, not a general language) up front is a trust signal and
  pre-empts the "so it replaces my stack?" misread. Keep it graceful, not apologetic.
- Every strength that touches speed or rendering must match the certified benchmark and the
  verified [ObsDeterminism] scope — no "near-native", no "guaranteed 60 FPS", and no
  "identical pixels" unless the display plane actually promises it.
