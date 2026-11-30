# Flux for AI-generated code

Flux is a total, causal, byte-deterministic dataflow language whose compiler structurally rejects whole classes of the mistakes that untrusted code makes — and code emitted by a language model is exactly that: untrusted code you did not write. The safety here is not a review process or a runtime guard; it is a property of the language and host, so accepting a generated program becomes a routine act rather than a risk assessment. This is untrusted-code safety applied to a new kind of author, and it holds only for code that is *Flux*.

## What is true, and why

### It cannot hang the host — because a hanging program is inexpressible, not merely detected

Non-termination is prevented mostly at the grammar level, with a compile-time backstop for the cases the grammar cannot stop syntactically. There is no `while` token in the surface language — `time-and-state.md:385`: "No unbounded loop exists in the v1 surface: there is no token for one." Recursion is forbidden: the `def` call graph must be acyclic (`compiler-and-runtime.md:27`) and "Recursion is rejected (`[ErrTotalRec]`)" (`grammar.md:102`). Every window, vector and collection carries a const-folded length under a hard cap (`MAX_NODES = 3072` per script, `memory-model.md:207`; `N_max = 10000` browser / `100000` server, `compiler-and-runtime.md:223`). The one residual — a bound written as a non-constant expression or over the cap — is rejected at compile time as `[ErrTotal]` (`glossary.md:178`), a verdict decided by counters as a pure function of the source, never a wall-clock timeout: "There is no per-bar timeout... An over-budget graph is rejected at compilation, not killed mid-frame." (`compiler-and-runtime.md:243`). Whatever does compile has a statically bounded per-step cost, so there is no runtime left to hang.

*An infinite loop is something Flux cannot even spell — the pathological cases are rejected before they run, by a counter, not a stopwatch.*

### It runs untrusted code default-deny — an object-capability sandbox, not a permission checklist

There is no ambient authority: "no global object is in scope at all" (`app-plane.md:405`), and the language has no I/O primitive — no fetch, DOM, eval, or file handle (`book/02-design-pillars.md:237`). A script never holds a resource; it emits `emit Cap(args)` — inert declarative data — and "the host, the only holder, interprets it" (`app-plane.md:400`). An ungranted emit is a *compile* error, `[ErrCapDenied]` (`app-plane.md:136`), not a runtime event to be caught. The effective permission set is the sealed, compiler-derived manifest: the union of capability needs over the whole transitive dependency closure, intersected with the user's grant, inspectable before install (`app-plane.md:453`). Raw cookies and tokens are categorically host-held and never reachable by any grant (`fdk/host-services.md:39`).

*A hostile program's blast radius is capped at exactly the capabilities the user consented to — everything else has no name to call.*

### It is deterministic and bit-exact-replayable — so generated behavior is auditable

The I7 gate proves the shipped WASM is byte-for-byte identical to its reference interpreter, verified at every compilation against a hostile adaptive corpus, and any divergence blocks the artifact (`compiler-and-runtime.md:67`). Determinism holds across engines and machines, ARM and x86 (`book/02-design-pillars.md:103`): "A golden snapshot either matches exactly or the program changed. There is no tolerance to tune." (`02:136`). Application logic is a pure fold `(init, [msg]) → Model`, so state reconstructs bit-for-bit from a message journal — "step backwards as reliably as forwards" (`02:135`).

*What a generated program computes is exactly reproducible, golden-diffable and replayable — its behavior can be pinned, not guessed at.*

### Dimensional kinds catch nonsense at compile time

Adding a price to an oscillator, comparing a volume to a ratio, or mixing `btcUsd + ethUsd` is "well-typed nonsense in a float-only world" — Flux rejects it with `[ErrDim]` and a suggested fix (`02:159`, `kinds.md:603`). An LLM that emits `close + rsi(close, 14)` gets a hard, actionable error instead of a plausible-looking wrong chart.

*The most dangerous LLM output — the answer that looks right — is turned into a compile error with a "did you mean" attached.*

### Inference makes generated code short — a smaller error and review surface

"That single line is a complete, shippable program. Everything else is inferred from the kind." (`book/01-what-is-flux.md:96`). Presentation, parameter UI and even the accessibility label are derived, not written (`inference.md:143`). The parser and type checker are total — any input yields one tree or a clean, linked, actionable rejection (`compiler-and-runtime.md:279`, `inference.md:304`).

*Less generated code means less to get wrong and less to review, and every rejection is a fix the model can self-correct against on recompile.*

### The firewall bounds blast radius across planes

Presentation may read analysis; analysis may never read presentation — compiler-enforced with `[ErrFirewall]` (`book/01-what-is-flux.md:80`, `02:192`). A generated animation or interactive scene "can run next to the number your decision rests on, and cannot touch it" (`guarantees.md:94`) because the dependency simply cannot be expressed.

*A generated decorative effect is structurally unable to contaminate a computed value or a verdict.*

## What NOT to claim (and the honest version)

**Do not say: "near-native WebAssembly speed, like an installed game or CAD app."** The docs' own heading is "Why WebAssembly — Not for speed." The execution engine is only ~1.1–2× a modern JS JIT on the same algorithm; the larger batch wins come from fused, allocation-free dataflow and O(n) algorithms, and in the one streaming case a native library beats Flux ×5–8 (`compiler-and-runtime.md:186, :326, :346`). SIMD is deliberately off for byte-identity.
*Honest version:* Flux compiles to WebAssembly for **correctness, determinism and distribution — not raw speed**; its real batch wins come from fused, allocation-free dataflow and O(n) algorithms, not from WASM as an execution engine.

**Do not say: "guaranteed 60 FPS."** No FPS number appears anywhere in the docs; "frame rate" appears once as a warning about what a verdict must never depend on. Work is *counted at compile time, never timed at run time* — over-budget scene work is `[ErrSceneBudget]` at compile, and aggregate pressure triggers a deterministic degradation policy, not a held rate (`compiler-and-runtime.md:216`, `canvas.md:177`, `:251`).
*Honest version:* Flux guarantees **bounded, compile-time-counted work** — cost is made *knowable*, not pinned to a frame rate; an over-budget aggregate is deterministically throttled, not held at 60.

**Do not say: "the CANVAS plane paints pixel-identically across every GPU."** The Flux display plane renders **graphics and text alike on WebGPU** — text as an **SDF glyph atlas**, crisp at any zoom and DPR — sidestepping DOM-layout cost (`display.md`, `compiler-and-runtime.md`). What is deterministic is the **numbers and the scene / draw-list**, not the pixels: two GPUs need not paint identical pixels, and the docs never promise they do. Keep one distinction straight — this WebGPU display plane is not the separate native chart engine (`createChart` + its own GPU stack); "WebGL" belongs to that engine, not to the Flux plane.
*Honest version:* The Flux display plane paints graphics and text on **WebGPU** (text as SDF glyphs); the guarantee is **the same numbers and the same scene on every machine, not identical pixels** — and, per the status ledger, the display/CANVAS plane is **sealed design, staged**, not yet shipped.

**Do not say: "prompt-injection is neutralized."** Every "injection" the docs neutralize is code-level and structural (SQL, markup/XSS, CSS, eval) — not LLM prompt injection, which targets the model writing the code and is outside Flux's scope.
*Honest version:* Code-level injection (eval / DOM / SQL / markup) is **structurally inexpressible**, and the *consequences* of any malicious program — including one an LLM was tricked into emitting — are bounded to its granted capabilities.

**Do not say: "AI-generated code is a stated Flux design goal."** The words "AI", "LLM", "prompt-injection" and "generated code" appear nowhere in the Flux docs. The design targets *untrusted authors generically*.
*Honest version:* Flux is designed for **untrusted code** — code shared, sold and run by people who did not write it. AI-generated code is a legitimate instance of that, so the guarantees apply identically; but this is our framing, not a claim the docs make.

**Do not say "uniquely" as a proven superlative.** Nothing benchmarks Flux against other safe compile targets (WASM sandboxes, Lua/Luau, Starlark, CEL, eBPF). The properties are real; the superlative is unearned.
*Honest version:* Flux is a **strong, unusually complete** safe target — describe the combination of guarantees, not a ranking.

**Do not imply the sandbox is fully shipped or safe-by-construction end to end.** The entire capability/application plane is stamped "DESIGN/PLAN. Rien d'implémenté" and POST-v1 (`DESIGN-flux-app-plane.md:3`); the analysis/charting core is implemented but the capability-secured application sandbox is sealed design, not shipped. Its last mile rests on two ordinary (reviewed, model-checked, fuzzed) components — the capability monitor and the view sanitizer (`guarantees.md:183`). And v1 replay "proves coherence, not truthfulness" — it re-folds host-fed inputs verbatim without attesting they were honest; server-side re-verification is post-v1 (`guarantees.md:172`).
*Honest version:* The analysis and charting core is shipped and byte-deterministic; the **capability-secured application sandbox is sealed design, staged for implementation**, and its residual attack surface is two hand-written, model-checked components. Replay attests what the code computed, not the truthfulness of host inputs.

## Honest landing section

**Headline:** A safe home for AI-generated code.

**Sub-line:** Code you didn't write — and a model's output is exactly that — runs default-deny, cannot hang, cannot lie about what it did, and cannot touch anything you didn't grant.

**Benefit cards:**

- **Cannot hang, ever.** An infinite loop is inexpressible: there is no loop token, recursion is forbidden, and every bound is a compile-time constant under a hard cap. Pathological code is rejected before it runs.
- **Default-deny by construction.** Generated code holds no socket, cookie, token, or DOM handle. It can only emit inert requests, and an ungranted one is a compile error — its reach is capped at exactly what you consented to.
- **Catches confident nonsense.** Dimensional kinds turn the most dangerous LLM output — the answer that looks right — into a compile error with a suggested fix, instead of a plausible wrong chart.
- **Reproducible and auditable.** Every build is proven byte-identical to its reference interpreter, so what a generated program does is exactly replayable and golden-diffable — no tolerance to tune.

**Caveat line:** The code must be Flux — a total, non-Turing-complete dataflow language, not general JS or Python — and the capability-secured application sandbox is sealed design, staged for implementation.

## Figure concept

A single left-to-right pipeline titled **"Where generated code goes to be safe."**

- **Stage 1 — LLM output.** A code icon at the left labeled "untrusted Flux source (any author)." Two candidate programs feed in: one well-formed, one adversarial (an infinite loop, a `close + rsi` dimension error, and a raw `fetch`).
- **Stage 2 — Compile gate.** A vertical bar the code must pass. Rejected paths peel off downward in red with their exact error tags: `[ErrTotal]` / `[ErrTotalRec]` (cannot hang), `[ErrDim]` (dimensional nonsense), `[ErrCapDenied]` (ungranted effect), `[ErrFirewall]` (presentation writing analysis). Each rejection is annotated "decided by a counter, before it runs — never a timeout."
- **Stage 3 — Capability sandbox.** Only compiled code proceeds, into a bounded box labeled "object-capability realm: no ambient authority." Show the sealed manifest as a small checklist of *granted* capabilities (e.g. `net:fetch → api.example.com`, `storage:own`) with everything else — raw sockets, cookies, tokens, DOM, eval — struck through as "host-held, unreachable."
- **Stage 4 — Bounded render + firewall.** The code emits an inert draw-list into a "cosmetic, read-only" presentation pane sitting beside a locked "analysis / verdict" pane, with a one-way arrow (analysis → presentation only) making the firewall visible.
- **Footer strip:** a thin "byte-exact replay" ribbon under the whole pipeline, showing the run reconstructs identically from its message journal.

Use a dashed border around Stages 3–4 with a small "design-stage" tag, so the diagram sells the model honestly without implying the application sandbox has shipped.
