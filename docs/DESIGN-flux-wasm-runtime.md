# DESIGN — Flux WASM runtime integration: browser compiler, live wiring, distribution & rebuild

> Owner decisions 2026-07-03: (1) compilation happens IN THE BROWSER, inside the editor UI,
> with a lazy-fetched compiler; (2) Binaryen optimization passes are MANDATORY; (3) shared
> Flux apps ship as COMPILED archives ("zip"-class container) — a state-of-the-art format
> is required; (4) the `recursive` descriptor wiring question is settled HERE (wasm-backed,
> not interp-live-backed). This doc concretizes the frozen spec (§7.1/§7.2/§7.4/§4.6.5 of
> DESIGN-flux-lang.md) into an implementable architecture. It adds NOTHING to the language;
> everything below is host/runtime integration. Step-5 as-built decisions (compilation
> unit, canonical-na boundaries, A13-as-allocation, gate-in-compile) carry over unchanged
> except where explicitly evolved (E2: the param-runtime emission mode for distribution).

## 0. The invariant that makes all of this safe

Every engine agrees byte-for-byte on every sink column (I6/I7, gate-enforced at every
compilation). Consequences used throughout this design:

- **Engine swaps are invisible.** Serving batch-interpreter results now and wasm results
  a second later produces THE SAME BYTES — an async "upgrade" can never cause a visual
  glitch, a repaint, or a golden change. No migration states, no reconciliation.
- **The optimizer needs no trust.** Any optimize-induced value change is caught by the
  blocking gate at the compile that produced it (§7.1: aggressive WITHOUT trust).
- **A distributed module is verifiable.** Any consumer holding the IR can re-run the
  translation validation locally; identity is checkable, not promised.

## 1. Browser compilation service (the editor path)

### 1.1 Stakes (measured)

| Concern | Reality | Consequence |
|---|---|---|
| Payload | binaryen 130 = 13.4 MB parsed, **2.57 MB gzip** (single file) | NEVER on the chart path; lazy chunk fetched on editor intent only; immutable-cached (hashed filename) |
| CSP | runtime `new WebAssembly.Module` requires `'wasm-unsafe-eval'` | already spec-pinned (§7.2 — dedicated token, NOT `'unsafe-eval'`); det-math already instantiates wasm, so the site CSP must already carry it — verify at integration |
| Main-thread jank | binaryen init ≈ 100-300 ms; compile+gate ≈ 5-30 ms/module | compiler lives in a dedicated Worker; the main thread only ever instantiates FINISHED bytes (µs for our 1-3 KB modules) |
| Trust | the gate needs the ORACLE next to the candidate | the interpreter (browser-safe since step 4) runs INSIDE the compiler worker: compile and validation are one atomic operation, exactly like node-side `compileDagWasm` |

### 1.2 Architecture

```
editor UI (main thread)                     flux-compiler worker (lazy)
────────────────────────                    ───────────────────────────
open editor ──► modulepreload hint ─────►   [fetch compiler chunk: lang/* + wasm-emit + binaryen]
"apply"/"save" ──► postMessage {source,     parse → infer → lowerToDag
  params, capacity, reqId}                  emitDagWasm (OPTIMIZED, §3)
                                            I7 GATE (interp oracle vs candidate,
                                              batch + live, hostile corpus)
  ◄── {ok, bytes, meta} | {blocked, error}  divergence ⇒ {blocked} — NEVER ships
instantiate bytes (sync, tiny)
register def (batch compute + def.live)
IndexedDB cache put (key below)
```

- **Compiler chunk** = an esbuild code-split entry (`flux-compiler.js`): flux/lang/* +
  `wasm-emit.ts` + binaryen. Fetched on FIRST editor open (prefetch on hover/intent);
  never part of chart-boot. Failure to fetch degrades to today's interpreter-only path —
  the editor still fully works (typing feedback IS the interpreter per spec §7.2).
- **File split (implementation prerequisite)**: `flux/lang/wasm.ts` splits into
  `wasm-emit.ts` (emitter + gate; imports binaryen; worker/node only) and `wasm-run.ts`
  (browser-safe runtime wrapper: instantiate/run/advance/snapshot/restore/reset over
  received bytes; imports det-math only). The gate stays WITH the emitter (compilation
  and validation are inseparable — step-5 decision). Node tests keep importing both.
- **Cache**: IndexedDB `fluxWasm` store, key = `sha256(canonical-dag-json) · paramsKey ·
  capacityBucket · compilerVersion · binaryenVersion`, value = `{bytes, meta, gateReport}`.
  Hit ⇒ zero worker roundtrip (instantiate directly). Eviction: LRU, small (modules are KB).
  The cache NEVER bypasses the gate: entries are only ever written by a gate-passing
  compile of THIS compiler version (version in the key ⇒ upgrades invalidate naturally).
- **Capacity bucket**: capacity is rounded up to the next power-of-two ≥ max(bars, gate
  corpus) so a growing chart doesn't recompile per bar append (recompile only on bucket
  overflow — rare, async, invisible thanks to §0).

### 1.3 `def.live` wiring (the 'recursive' descriptor — SETTLED)

The wasm module IS the REC stepper (step 5 proved advance ≡ batch, checkpoint = state
memcpy, portability across instances; P2.4 reset-vif: the blob is HISTORY-DEPENDENT — cells beyond the live runtime-p geometry stay stale after reset, never read back [p-bounded accesses], restore rewrites them verbatim — NEVER use the blob as a logical-state key/hash). Wiring is additive and per-instance-graceful:

- `engine-core.ts` — `descFor(type)` gains: `if (def.live) { … }` where the live
  descriptor's `make(cfg)` may return **null** (= "no module for these params yet");
  engine-core falls back to the batch descriptor FOR THAT INSTANCE (≈3 lines, additive).
- flux def carries:
  `live = REC(seriesNames, (cfg) => wasmCache.instance(cfgKey(cfg)) ?? null,
     (sp, st, b, i) => sp.advance(barOf(b, i)))`
  with `stateWidth/snapshot/restore` from the module handle (`isWarm` ≡ true — full-state
  checkpoints are resume-exact unconditionally).
- Knob change ⇒ cache miss ⇒ THIS instance serves batch (bytes identical, §0) while the
  worker compiles the new params; on completion the def pokes `setInstances` and the next
  cold-compute picks up the wasm stepper. No throwaway path, no interp-live serialization
  surface: **interp-live is NOT wired as a REC backend** (it would need a snapshot/restore
  serializer per stepper class, dead the day wasm lands; it keeps its roles: step-2 proof
  artifact, live-semantics reference, debug candidate).
- Batch compute ALSO upgrades: when a module is cached for (dag, params), `def.compute`
  runs it instead of `runDag` (same bytes, spec-conform "wasm = run engine").

### 1.4 Sequencing & owner decisions (2026-07-03, settled)

Own step (étape 6, after step-5 closed at 2 consecutive CLEAN): split wasm.ts → wire
worker + STAGED cache → def.live + engine-core seam → script panel → E2E browser test
(editor compile → gate → chart columns byte-equal interp) with the same review-loop bar.

Owner decisions settled by AskUser:
- **UI exposure: PUBLIC minimal script panel** (textarea + diagnostics + compile + add to
  chart) — not dev-gated; the full §10 IDE (CM6, kind-driven autocompletion) stays its own
  later phase. Deploy remains go-gated as always.
- **Merge cadence: ONE merge flux-lang → game-draft after étape 7 closes** (no
  intermediate merges; engine-core.ts drift risk accepted by owner).
- **Infra kept separate from étapes 6-7**: site-wide CSP (none exists today — runtime
  compilation works without change; a real CSP with 'wasm-unsafe-eval' is its own
  hardening task) and multi-OS CI for the §7.4 rebuild matrix (étape 7 ships the
  ×2-process local gate + pack goldens).
- **Cache is STAGED (memoization directive)**: stage 1 keyed sha256(source) short-circuits
  parse+infer+lower; stage 2 keyed sha256(dag)·params·capacity-bucket·toolchain versions
  short-circuits emission+gate (bytes + gate verdict memoized). Plus the SHARED-RUN cache:
  the N defs of one multi-sink script share ONE runDag/wasm-run per recompute, keyed
  (dag identity, cfg, columns generation) — purges the step-4 « run-duplicated-per-def »
  boundary; witnesses required: hit ≡ recompute at the byte + count (1 run for N defs).

## 2. Distribution format `.fluxpack` + the §7.4 `rebuild` gate

### 2.1 What was actually blocking

The rebuild gate seals a hash over a DISTRIBUTION artifact and re-derives it on independent
rebuilds. Without a defined artifact (container, canonical bytes, manifest fields) there is
nothing to seal — the gate is "just" a golden ON the artifact, so the artifact format is
the real deliverable. Owner direction: compiled apps shared as zip-class archives.

### 2.2 The format (SOTA constraints → concrete choices)

**Container: ZIP, deterministically constrained** (owner direction; universal tooling for
inspection; random access via central directory). Determinism discipline (zip is
non-deterministic by default — this is WHY the rebuild gate exists):

- entries STORED (no per-entry compression — deflate bytes vary across zlib builds;
  transport compression is HTTP brotli/gzip, orthogonal);
- entry order = SORTED canonical paths; timestamps = fixed epoch (0); permissions fixed;
  no extra fields, no comments; UTF-8 names, NFC.
- `packHash = sha256(archive bytes)`; the package IS content-addressed by it (§4.6.5).

**Layout:**

```
manifest.json            canonical JSON (RFC 8785 JCS: sorted keys, minimal escapes)
module/analysis.wasm     the compiled DAG module (param-RUNTIME mode, §2.3; post-optimize)
src/main.flux            OPTIONAL source — the ONLY transparent artifact; verify RE-DERIVES the IR
                         from it locally (§2.4). Present ⇒ "verifiable" pack. Compiled IR is NEVER shipped.
doc/…                    optional: descriptions, i18n strings (FR/EN a11y per §17)
icon/icon.svg            OPTIONAL marketplace/legend icon (see "Icon" below)
sig/ed25519.sig          OPTIONAL signature over packHash (marketplace requirement later)
```

**Icon (optional).** Manifest field `icon` (an allowlisted path, e.g. `"icon/icon.svg"`)
+ `iconAlt` (i18n, a11y). Format allowlisted, size-capped. Default = **sanitized SVG**
(vector, deterministic, `currentColor`-themeable → follows the chart palette); raster
PNG/WebP accepted as a fallback. Because a pack is UNTRUSTED input, an SVG icon is **hard-
sanitized at load** (no `<script>`/`<foreignObject>`, no remote `href`/`url()`, no event
handlers — rendered inert). The icon is in `packHash` (content addressing) but NOT a
`wasmHash` ⊕ input — it is cosmetic, not semantic: re-skinning never re-seals the module.

**Compression: STORED, deliberately — and it costs ~nothing.** The single reason is
determinism: deflate bytes vary across zlib builds, which would break the byte-identical
rebuild gate AND content addressing. STORED buys determinism for free, and compression
still happens where it matters: (a) on the wire, the download is served `Content-Encoding:
br`/`gzip` — wasm + JSON + SVG compress well in transit regardless of the zip; (b) at rest,
an indicator pack is a few KB to tens of KB (the wasm is small). STORED also makes
decompression bombs impossible **by construction** (a §2.5 attack surface closed outright).
Deterministic per-entry compression IS possible later but reintroduces exactly what STORED
closes (a pinned+reproducible compressor as a new toolchain input, a bounded decompressor,
the bomb surface again); if APP packs ever ship heavy assets, add it as an OPTIONAL pinned
per-entry codec (version in the manifest ⊕, ratio+output-size caps) restricted to NON-
executable, NON-semantic assets (raster icons, docs) — NEVER the wasm or `src/main.flux`
(small, and they must stay byte-inspectable). Not needed for v1.

**manifest.json fields** (all load-bearing, §7.4 build-hash inputs marked ⊕):

- `format: "fluxpack/1"`, `kind: "indicator" | "representation" | "tool" | "app"`
- `distribution: "open" | "closed" | "licensed"` (default `"open"`) — open = SOURCE shipped +
  locally verifiable (verify RE-DERIVES the IR from the source, §2.4); closed = opaque (no source,
  §7.2 raison 4); licensed = closed + encrypted + key-gated (§2.7). `encryption` iff `licensed`.
- `name`, `version`, `license` (SPDX — completeness-linted per spec), `author`
- ⊕ `wasmHash` (sha256 of module/analysis.wasm — THE sealed hash the server replays)
- ⊕ `compiler` = `{fluxc: <version>, binaryen: "130.0.0"}` (toolchain versions are build
  inputs, §7.4)
- ⊕ `pinnedRoutines` = `{detMath: <sha256 of det-math wasm bytes>}` (the I7 twin —
  a consumer with a DIFFERENT det-math must refuse/re-fetch; closes the routine drift hole)
- ⊕ `memory` = `{pages, stateCells, capacityMax}` — the Q1 declaration: the consumer
  checks the module's declared min=max AGAINST the manifest BEFORE instantiating
  (footprint is a contract, not a surprise; §3.2.7 "chiffrable d'avance")
- `icon` / `iconAlt` — OPTIONAL cosmetic (see "Icon" above); path allowlisted, size-capped
- `params` schema (name, kind, default, lo..hi, step) — knobs WITHOUT source
- `presentation` — the D2 registry block indicator.ts derives today (mode, paneScale,
  refLines, cssClass, a11y FR/EN, series names): a consumer renders the pack with ZERO
  inference (the kind system's OUTPUT travels, not the kinds themselves)
- `capabilities: []` — default-deny (ANALYSE packs request nothing; APP packs list caps —
  the §3 app-plane moniteur consumes this)
- `gate` = `{corpusBars, sinkColumns, liveChecked: true, paramSweep: [...]}` — the pack-time
  I7 evidence (informative; consumers re-verify per §2.4, they don't trust it)

### 2.3 The param-RUNTIME emission mode (E2 — the one step-5 decision that evolves)

A distributed module CANNOT be per-(dag,params) — consumers tweak knobs without a compiler.
`emitDagWasm` gains a second mode `{params: 'runtime'}`:

- input values live in a PARAM BLOCK of linear memory (one f64 cell per input node, offsets
  in the manifest); `reset()` derives per-kernel scalars (α, 1−α, denominators) from them
  with the same f64 ops the interpreter's constructors use; kernel helpers ALREADY take
  p as wasm function parameters (step-5 shape) — call sites read locals instead of consts;
- state is allocated at the EFFECTIVE BOUND: `input(d, lo..hi)` ⇒ hi cells; a LENGTH knob
  without a declared hi receives the **implicit bound** (P2.5, owner-ruled spec change)
  `implicitLenHi(def, lo?) = min(max(5·⌈def⌉, 500, ⌈lo⌉), N_MAX)` (limits.ts — the ⌈lo⌉
  floor is a belt: infer already enforces def ≥ lo, so 5·⌈def⌉ ≥ ⌈lo⌉ on any legal
  source) and behaves EXACTLY as
  if that hi had been declared — allocation, emitted clamp, paramCells meta, UI slider
  range. The cap is the CONSTANT `N_MAX`, never the target's nMax (bytes stay
  nMax-independent — the §3.2.7 invariant); a period beyond it must be declared
  (`input(50000, 1..80000)`, accepted per target by the loader gate). "Which inputs are
  lengths" comes from ONE shared table+walk (`KERNEL_LEN_SLOTS`/`lengthInputIds`, dag.ts)
  consumed by interp, interp-live, resolveDag (const fold + runtime knobs) and the UI —
  three engines in lockstep by construction. A VALUE knob (never a length slot) keeps
  hi-absent = no upper clamp. SPEC CHANGE at the margin: settings ABOVE the implicit
  bound now clamp to it (previously ran up to N_max, erroring beyond); at or below it,
  real p, columns and bytes are STRICTLY unchanged — and `input(d, lo)` compiles
  byte-identical to `input(d, lo..implicitLenHi(d, lo))` (proven in wasm-runtime tests).
  Reader census (kept current — P3 review class "5th reader"): the acceptance-lockstep
  consumers above, PLUS `cost.ts` lenOf (cost at the effective bound — byte-identical
  programs cost identically) and `infer.ts` litNat→trackLen via the Synth field
  `lenHiImplicit` (manifest `maxLen`/loader gate reflect the implicit bound, 500
  browser ≡ server). GOLDEN-2 in rebuild.test pins the whole class (any bound
  evolution trips it). History: pre-P2.5 unbounded ⇒ N_max (10 000) cells, a lone
  unbounded knob cost 80 KB and the merged 8-kernel probe 860 KB → 43 KB (×20)
  under the implicit bound;
- clamp semantics (lo/hi, declared or implicit) enforced IN reset() — bit-mirror of `inputVal`;
- the pack-time gate sweeps params: defaults + lo + hi + 4 seeded samples per input
  (cartesian capped at 32 combos) — each sweep = full batch+live byte-compare;
- the EDITOR path keeps per-(dag,params) const mode (strictest validation, simplest
  codegen); 'runtime' mode is the PACK path. Both modes share the emitter and the gate.

### 2.4 Trust model — the SANDBOX is the foundation; verifiable packs are FORWARD-LOOKING (owner-reframed 2026-07)

**The security hierarchy (honest, owner-decided "keep but demote").** What actually protects
the consumer, in order:
1. **The sandbox (§2.5) is THE security.** A pack is a pure f64 function with no import beyond
   det-math, no I/O/clock/network, no memory growth, no escape. A malicious pack can at worst
   compute WRONG NUMBERS (a bad signal) — it can NEVER steal, crash, or exfiltrate. This is
   load-bearing and done; it needs no IR.
2. **Signature + reputation (deferred infra)** = accountability for who shipped a bad signal.
3. **Source + `verifyPack` = semantic-honesty verification, FORWARD-LOOKING.** NOT the foundation.

**Closed-pack rulings (owner decisions, implemented Slice P).** Two knobs, CLOSED-only (total
refusal on open — an open pack ships its source and verifyPack recompiles NOMINALLY, so an
open pack built with either knob would be honestly-built yet accused of lying):
1. `labelPolicy: 'neutral'` (the closed DEFAULT): labels are AUTHOR-AUTHORED COPY, never
   structure-derived — label = authored alias (`plot … as name`) else positional token
   `s{i}`; per-series names (record fields, binding idents = structure) always become
   `s{i}.a/b/…`. This holds on **EVERY channel of the artifact** (P4 review, the F1 HIGH):
   `manifest.json` presentation, **`module/meta.json`** (the shipped CompiledMeta whose
   `sinks[].label/names` would otherwise carry the RAW structure right next to the neutral
   manifest), and therefore the runtime API (`openFluxPack(...).run().sinks[].names`) —
   manifest ≡ meta ≡ API, ONE truth (`shippedMeta`, writer). The wasm bytes carry no names
   (string-scanned); functional fields (kinds/colOffsets/layout) and the attach identity
   (SNAP preimage = stateBytes|paramCells — cross-restore neutral↔authored proven) are
   untouched, and neutral/authored twins are wasmHash-IDENTICAL. Functional presentation
   (mode/paneScale/refLines/a11y — kind- or op-derived, needed to render) and authored
   cosmetics travel unchanged. An authored alias/title that repeats a CATALOG name — the
   catalog is the language SURFACE (infer BUILTINS + their record fields: stochastic,
   ichimoku, tenkan… which dissolve at lowering) ∪ internal kernel ids ∪ record fields ∪
   math fns, all registry-derived — triggers a build LINT (`lints[]` + CLI stderr), never
   a refusal: the author's copy is sovereign. Carve-out (seal round 2, S2-B F1): a sink's
   OWN positional token never lints — neither branch, whether auto-generated or authored
   verbatim (`as s1` on sink 1) — because the registry itself contains token-shaped names
   (pivotStandard.s1/s2/s3 ∈ record fields): without the exemption, every unaliased
   multi-sink closed pack linted its own neutralization. A token-shaped alias on ANOTHER
   sink (`as s0` on sink 1) lints as a COLLISION with neutral labels — and that branch
   takes PRIORITY over the catalog one (an alias like `s1` is both a registry name and
   token-shaped; the collision is the useful diagnostic).
2. Emission mode: RUNTIME by default (settings live in the param block, never fingerprintable
   in folded constants); `sealedSettings: true` = explicit opt-out to CONST — source defaults
   folded, zero knobs exposed (`params: []`, no param block, `gate.paramSweep: 1`), one
   artifact = one exact gated configuration. No new manifest keys either way (closed schema
   untouched): everything is observable through bytes/params/presentation.

**What `verifyPack` does (RECOMPILE-PROVENANCE).** The build-time I7 gate proves wasm≡interp — but on
the AUTHOR's machine; it does NOT travel (the consumer gets bytes + an unverifiable manifest CLAIM; a
malicious author can swap the wasm post-gate). `verifyPack` lets the consumer re-run the check on the
ACTUAL bytes, OFFLINE: it re-derives the IR from the shipped SOURCE (parse→lower→infer→lowerToDag),
**RECOMPILES it to wasm with the same pinned toolchain**, and requires `sha256(recompilation) ==
manifest.wasmHash` (the hash `openFluxPack` already sealed to the shipped wasm). Byte-identical ⇒ the
shipped wasm **IS** the compilation of the source ⇒ they agree on **ALL inputs at once** (every knob,
every continuous value, every multi-knob combination, huge periods, batch AND live) — a PROOF, not a
sample. The IR/wasm are re-derived locally from the readable source, so they are NON-FORGEABLE —
closing the pre-2026 ship-IR hole (forge an IR to match a lying wasm). verifyPack thus proves **wasm ≡
source**; the meta, the period (`maxLen`) and the presentation are coupled to the same
recompilation/source. The sandbox + sealed hash remain the security floor regardless; verifyPack is the
openness/honesty axis on top.

**Where it runs, and why it's SOUND-total.** Recompilation needs binaryen (the backend), so `verifyPack`
(`verify.ts`) lives OUTSIDE the light browser-safe load path (`openFluxPack`, no binaryen): in node, OR
in the browser's compiler Worker (`flux-compiler-worker`, which already lazy-loads binaryen at editor
intent — never in the default bundle). It is a spot-gate on install (once per wasmHash, cached verdict),
not a per-render cost. Byte-provenance is SOUND with NO sampling: the earlier interpreter-differential
approach (interp(IR) vs wasm on a hostile corpus × knob sweep) had FUNDAMENTAL coverage gaps — three
successive reviews found a lie at a single continuous float, a multi-knob integer joint, and a period
past a perf cap, plus an unbounded-sweep CPU DoS — all of which comparing the COMPILED BYTES simply does
not have (owner decision "ok A": recompile-provenance over best-effort sampling; less code, more robust).

- `verifiable: true` packs ship the SOURCE — marketplace surfaces the badge; consumers spot-gate on
  install (once per wasmHash, cached verdict). IMPLEMENTED: `verifyPack` (verify.ts, node/worker)
  recompiles `src/main.flux` and byte-compares to the shipped wasm; a lying pack (wasm ≢ recompilation
  of the source, even with an intact seal) is rejected — as is a forged meta/presentation/maxLen (each
  coupled to the same recompilation/source).
- Closed packs omit the source — opacity by author choice (§7.2 raison 4); `verifiable: false`, trust =
  signature + sandbox only (still safe by totality/caps; just not semantics-verifiable).
- IP honesty: the source leaks the full recipe — the marketplace copy states it; authors wanting
  opacity ship `closed` (wasm only).

**Why ship the SOURCE (not the compiled IR).** The wasm alone cannot verify ITSELF — "verify" means
compare to a reference, and a blob is its own only witness (run it and you learn its output, not
whether that output is honest). The reference must be TRUSTWORTHY: shipping a compiled IR made the
reference itself attacker-controlled (forge the IR to match a lying wasm — verifyPack would say "they
match"). Deriving the IR from the shipped SOURCE — the human-readable, auditable artifact (`ema`,
`sub`, …) — makes the reference non-forgeable AND collapses the two axes (machine-verifiability +
human openness) into ONE shipped thing. So: wasm = for the CPU (O3-fast, what RUNS); source = for the
human AND the verifier (readable, what's CHECKED — the verifier RE-LOWERS then RE-COMPILES it; the
toolchain already runs in the editor Worker). The trust gradient: *use it* = wasm+sandbox (no source,
= `closed`); *verify* = recompile-provenance (source→wasm, byte-compare — SOUND for ALL inputs, runs in
node or the compiler Worker; the shipped wasm becomes an equality witness + CDN convenience). Drop the
source ⇒ `closed`. Source is a hygiene-checked text blob (no
secrets/paths) in `packHash`, not a `wasmHash` ⊕ input; the wasm stays the pre-compiled runnable
module (no recompile-on-load — the browser runs it directly, gated only by the seal + sandbox).

### 2.5 Security model — packs are UNTRUSTED input (owner directive: "ce doit être sécurisé")

Threat model and enforcement, layer by layer. The prime asset: a pack must never be able
to touch anything outside pure numeric computation, never lie undetectably about what it
computes, and never take the host down.

| Threat | Enforcement (v1 unless marked) |
|---|---|
| Arbitrary code / DOM / network / storage escape | WASM sandbox + **import allowlist as a HARD LOAD CHECK**: `WebAssembly.Module.imports(mod)` must be ⊆ `detmath.{log,exp,sin,cos,tan,atan,pow,atan2,fmod}` for ANALYSE packs — anything else ⇒ reject BEFORE instantiate. Exports allowlisted the same way (`memory,run,advance,reset`). The host never binds any other import, so even a hand-crafted evil module has NO syscall surface at all. |
| Data exfiltration / fingerprinting | The ANALYSE import surface contains **no clock, no randomness, no I/O** — a pack is a pure f64 function of its inputs; its only output is sink columns rendered locally. There is no channel to leak INTO or OUT of. (APP-plane packs get channels only via the capability monitor below.) |
| CPU bomb (infinite loop in hand-crafted bytes) | Totality is a guarantee of OUR compiler, not of arbitrary bytes ⇒ untrusted pack instances run **in the indicators Worker, never in-thread** (pack modules are bytes — structured-cloneable; unlike local editor defs which are closures and stay inThread/trusted). Wall-clock **watchdog** + `terminate()` + quarantine per §7.2 fault-isolation. Extension (named, not v1): deterministic **fuel metering** (a decrement-per-back-edge counter injected at load, wasmtime-style). **Verifiable packs escape the problem entirely** — see local-rebuild below. |
| Memory bomb (huge declared memory) | Manifest `memory` (Q1 min=max) is a CONTRACT: the loader **parses the wasm memory-section limits from the bytes BEFORE instantiating** (tiny section scan — the JS API only reveals it after allocation, too late) and rejects on manifest mismatch or policy cap (per-instance + the §7.3 aggregate budget). min=max means no growth ever. |
| Zip/manifest parser as attack surface | STORED entries only (decompression bombs impossible **by construction**); exact-path allowlist (no traversal, no duplicates, no absolute paths — and nothing is ever extracted to FS, all in-memory); per-entry + total size caps; manifest = strict JSON → schema validation with own-property checks (no proto pollution) → JCS re-canonicalization must re-hash identically; loader **fuzzed** as a named harness suite (malformed zip/manifest/wasm ⇒ clean reject, never a hang or uncontrolled throw — harness (F) discipline). |
| Supply-chain tampering (transit/at rest) | **Content addressing is the primary integrity**: the consumer's lockfile pins `packHash` (§4.6.5 transitive closure) — any byte flip breaks the hash. `sig/ed25519.sig` over packHash adds AUTHOR authenticity (key distribution = registry rollout; format carries it now). Transparency-log (sigstore-style) = marketplace extension. |
| Semantics lying (the "pump & dump indicator") | **Verifiable packs (§2.4): RECOMPILE-PROVENANCE from the shipped SOURCE** — verify recompiles the source→wasm with the pinned toolchain and byte-compares to the shipped wasm (`sha256 == wasmHash`). Identical ⇒ the shipped wasm IS the compilation of the source ⇒ SOUND for ALL inputs at once (no sampling gaps). Runs in node or the browser's compiler Worker (binaryen, lazy). The shipped bytes are then a CDN convenience + equality witness, not a trust root. Closed packs: signature accountability + sandbox only (surfaced in UI as "non vérifiable"). |
| Routine drift (gated against a different libm) | `pinnedRoutines.detMath` hash must equal the host's det-math bytes — mismatch ⇒ refuse (protects I7's cross-machine meaning). |
| Compromised author key | Revocation list by `packHash`/author key at the registry (rollout-deferred; format needs no change — content addressing makes the list trivial). |
| Source leak in closed packs | The pack writer emits NO source, no comments, no paths, no timestamps (determinism discipline doubles as hygiene); build tests assert the closed-pack byte surface contains no source fragments. |
| Capability escalation (APP packs) | `capabilities: []` default-deny; APP-plane caps go through the model-checked monitor (§7.4 (C)) with user consent UI; ANALYSE packs are rejected if they declare ANY capability. |

### 2.6 The `rebuild` gate, concretely (v1 harness)

`scripts/flux-pack.mjs build <src> --seal` → `.fluxpack` + prints packHash/wasmHash.
Gate (CI + release): build the same (source, lock, toolchain) **twice in separate
processes** (CI matrix adds a second OS/arch runner when available) → assert byte-identical
archives ≡ sealed hash; plus the golden corpus: committed packs rebuilt and byte-compared
(review-gated goldens, GOLDEN_UPDATE discipline). Blocked-by chain is now empty: emitter
determinism is proven (step 5), the container discipline is this section, the writer is a
work item. AOT≡runtime (§7.4): the SAME emitter chunk runs in node (pack build) and in the
compiler worker (editor) — one deterministic function by construction; the pack path is
the canonical producer of SEALED bytes.

### 2.7 Licensed / encrypted packs (OPTIONAL, commercial — format hooks v1, key server deferred)

For packs that are SOLD, an optional `licensed` distribution class = **closed + encrypted +
key-gated**. Owner directive: available only for sold packs, opt-in per pack.

**The hard ceiling (stated honestly).** If a pack RUNS on the buyer's client, the plaintext
wasm must exist in their memory at run time, so any client-side key is ultimately
extractable by a determined attacker. Encryption + a license key therefore BUYS: blocking
casual copying (sharing the `.fluxpack` is useless without the key), commercial gating (only
payers get the key), revocation (server issuance), author authenticity (signature). It does
NOT buy: cryptographic un-extractability against a motivated reverse-engineer. This is the
same bar as ~all sold client software — sufficient in practice, not perfect.

**Format.** `distribution: "licensed"` + a manifest `encryption` block; the payload becomes
`module/analysis.wasm.enc` = AES-256-GCM(wasm, contentKey). `encryption = {alg:
"AES-256-GCM", kdf, nonce, keyRef, licenseServer?}` — the key is NEVER in the pack. The host
DECRYPTS in-memory inside the Worker, immediately before instantiate, and never persists
plaintext.

**Decrypted ≠ trusted (critical).** Buying a pack does not trust its code: the host runs the
decrypted bytes through the SAME §2.5 gauntlet (import allowlist, memory section scan,
Worker+watchdog). A licensed pack is necessarily `closed`, so it LOSES local verifiability
(§2.4) — you are hiding the code; the sandbox is then the ONLY runtime defense, so it must
be airtight. Trust model = signature + sandbox + the marketplace's attestation that IT
verified the plaintext ("verifiable at source, opaque at rest").

**Determinism stays intact.** The rebuild gate and `wasmHash` seal the PLAINTEXT (author /
marketplace side, who hold it); encryption is an envelope applied after, so `packHash`
covers the ciphertext. The buyer cannot rebuild-verify (the price of opacity); the author
keeps the full determinism proof.

**Key management (three tiers, deferred infra).** (1) server-issued content key (online once,
cached; best revocation); (2) license-string → KDF+salt → contentKey (offline after
purchase; bind to account, string is shareable); (3) per-device envelope (WebAuthn/passkey
wrap; strongest, non-shareable, device-bound). Key server = marketplace infra, deferred like
ed25519 signing and multi-OS CI.

**The only leak-proof tier: server-side execution (`licensed-server`).** For crown-jewel
strategies, don't ship the code at all — run the analysis on OUR infra (the pack lives
server-side), the client receives only rendered sink columns. The code never touches the
client. Free architecturally: the SAME param-runtime module runs server-side identically.
Cost: mandatory online + our compute.

**v1 scope:** lay the FORMAT HOOKS now (the `distribution`/`encryption` manifest block + the
loader path "decrypt-in-worker-before-sandbox"), so the format is commerce-ready; DEFER the
actual key server / server-execution plane (marketplace infra). Keeps v1 simple and safe
without closing the commercial door.

### 2.8 Obfuscation ↔ the transparency axis (owner-decided: obfuscate opaque packs)

Obfuscation and the IR have OPPOSITE intents — obfuscation HIDES the logic, the IR REVEALS
it — so they are the two ends of one axis, mutually exclusive PER PACK:

| Class | wasm | IR | verifyPack | Obfuscation |
|---|---|---|---|---|
| **open** (transparent) | O3-optimized | shipped | yes | NO — pointless (the IR is the plaintext; hiding the wasm hides nothing) |
| **closed / licensed** (opaque) | O3-optimized **+ obfuscated** | omitted | n/a | YES — this is where it earns its keep |

- **verifyPack is unaffected either way** — it compares OUTPUTS (sink columns byte-for-byte),
  never code structure. Any semantics-preserving transform (O3, obfuscation) is invisible to
  it; and the build-time I7 gate re-validates the FINAL artifact (interp ≡ obfuscated wasm),
  so a semantics-breaking obfuscator is blocked exactly like a bad optimizer. But open packs
  don't obfuscate, so the question is moot there; opaque packs don't ship SOURCE, so verifyPack
  reports `verifiable:false` — trust = sandbox + signature.
- **Pipeline order**: emit → O3 (§3, mandatory) → [obfuscate, opaque packs only] → re-gate
  (I7) → seal. Obfuscation is a post-optimize pass on the module bytes.
- **DETERMINISM is a HARD constraint** (not optional): the obfuscator MUST be deterministic +
  PINNED (seeded, version in the manifest ⊕ toolchain) — a random-renaming/junk-injecting
  obfuscator breaks the rebuild gate AND content-addressing (`packHash`). Same discipline as
  the binaryen pin.
- **Distinct from site-JS obfuscation**: the whole-site minify/obfuscate (mangle-safety
  constraint) is a SEPARATE concern; pack-wasm obfuscation is a dedicated deterministic pass
  on the pack module, not the site bundle.
- **Deferred** (like the key server): the actual obfuscator wiring is marketplace/opaque-pack
  infra; the format is ready (distribution class drives whether the pass runs; toolchain ⊕
  carries the obfuscator version when present).

## 3. Binaryen optimization — MANDATORY policy (implemented in step 5)

- Pinned pipeline: `setOptimizeLevel(3)` + `setShrinkLevel(0)` + `setFastMath(false)`
  (explicit — FP reassociation/FMA stay FORBIDDEN, §7.2) + `m.optimize()` + re-validate.
  Flags are constants in the emitter; the binaryen VERSION is a build input (pinned dep +
  test tripwire).
- Safety = the existing architecture, unchanged: the blocking I7 gate revalidates EVERY
  optimized artifact against the interpreter oracle (batch + live) — §7.1's "aggressive
  without trust" made literal. Emission determinism tests (×2 in-process + cross-process
  sha) now cover the optimized pipeline.
- New explicit leg (§7.1 "optimisé ≡ référence"): a suite test emits O0 and O3 variants of
  the same dags and byte-compares their sink columns on hostile data — the reference-vs-
  optimized translation validation, in addition to interp-vs-optimized.
- NaN-constant discipline survives optimization: constants are emitted as
  `i64.const bits` + `reinterpret`; binaryen's precompute folds through its own
  bit-preserving Literal (C++-side, no host-NaN marshaling) — covered by the determinism
  and gate tests either way.

## 4. Explicit non-goals (this doc)

- No SIMD, no threads in emitted modules (byte-identity, §7.2/§7.3 — the multi-worker
  plan parallelizes ACROSS the DAG under §7.3 rules, not inside kernels).
- No JS fallback-eval of any kind; blocked compile = interpreter serves (never worse than
  today).
- The marketplace/registry infra itself (§4.6.5 rollout) stays deferred — the FORMAT is
  designed so the mechanism is v1-complete (spec's mécanisme-vs-rollout line).

## 5. AS-BUILT O4b (2026-07-10) — the RANGE architecture of emitted modules

The per-bar body `step(i, t..v)` documented by the step-5 era no longer exists. Since
the O4b slice (catalogue P1.1, commits `5c0d28033`..`acae75777` on deque-extrema):

- **One range body** `stepRange(i0, i1, cbBase, colStride)` holds the bar loop INSIDE
  the module (j = 0..i1−i0, absolute i = i0+j rebuilt by add; columns read at
  cb_k + (j<<3) with per-column bases in locals — only the USED columns are loaded).
- **Exports are seams onto that body**: `run(n)` = guard + reset + stepRange(0, n,
  barBase, cap·8); `advance`/`warmup` = the live bar stored into a 6-cell SCRATCH at
  the TAIL of the state region (stateWidth +6, `barBase === stateBytes` preserved,
  SNAP_LAYOUT_VER = 'snap-layout-v2') then stepRange(bc, bc+1, scratchBase, 8) — the
  scratch is INERT: written-before-read, re-zeroed in the epilogue, every export
  return leaves it 0 (state-parity run ≡ advance is memcmp-locked); `warmupRange(n)`
  (É6, P2.6) = the BATCH warmup over refilled columns, sentinel writeIdx = cap+1
  unchanged, n = 0 is a total no-op (ALLOW-listed export, never REQUIRED — pre-É6
  bytes stay valid, the handle falls back per-bar).
- **State residency during a range** (the mem2reg the emitter alone can do —
  binaryen has no alias analysis over state stores): the 24 kernel kinds with
  persisted scalars are INLINED per node (13 carry kinds from É2 plus the cross op,
  11 ring/deque/winw kinds from É3 — verbatim transplant, labels/locals suffixed) with their scalar cells HOISTED into locals at the range preamble and
  spilled EXACTLY at the epilogue (f64.store for f64 cells, 4-byte i32.store for i32
  cells — never i64); rings/deques/weight tables stay in linear memory (law: «Rings
  in locals» is rejected forever). Runtime-mode scalar sub-regions live at dynamic
  addresses (So = base + pPI·8) computed ONCE per range into an address local —
  legal because knob cells are frozen intra-range (law 10: exports are the only
  observable boundaries). change/percentrank remain shared functions (pure ring
  scans, zero persisted scalars); wma/cci/stderr remain shared ONLY for RUNTIME-p
  (knob) sites — const-p sites are inlined per node since É-U (see the É-U bullet
  below).
- **É-U const-scan unrolling (Slice U, 2026-07-12 — catalogue P2.3).** A wma/cci/
  stderr site whose period is CONST (const/sealed mode, or a literal in runtime
  mode) is emitted INLINE at the node (per-site inlining IS the catalogue's
  per-(kind, p) cloning — single caller, const propagated, no clone machinery):
  straight-line UNROLLED body when p ≤ U_MAX[kind] within budgets (≤16 KB/site,
  ≤64 KB/module — counter in dag order, DETERMINISTIC loop fallback), else an
  inline const-p loop. alma/hammingMa (inlineWinw) gain an unrolled leg (weight
  loads at CONST addresses). percentrank untouched (measured NO-GO). U_MAX from
  the spike (scripts/flux-u-spike.mjs, M4): wma 64, cci 64, stderr 50, winw 200 —
  the marginal-win curve flips negative at p≈100 (front-end saturation) except
  winw. Byte proof: bodies are VERBATIM transplants of k_* (same loads, same
  f64 ops, same order — only the i32 counter and branch disappear); weights
  (pF−k), indices j and denominators fold to VALUE-EXACT consts (integers
  < 2^53); na early-outs at the SAME flow points (cci's pass-1 early-out is
  value-EQUIVALENT — any non-finite poisons mean so mad = NaN always, sink canon
  flattens payloads — while wma/winw early-outs are VALUE-BEARING: a lone ±Inf
  would traverse as ±Inf ≠ NaN; both facts mutant-proven M-U5/M-U8/M-U9).
  Layout/SNAP untouched. Test surface: A/B unrolled ≡ loop ≡ interp over
  hostile + clean + DECADES datasets (mixed 1e-3..1e3 amplitudes — a scan-order
  bug rotating a sum of |deviations| by one slot is bit-STABLE on homogeneous
  walks [proven 0/481, n=500/p=20] and only diverges on mixed amplitudes
  [193/481 at probe seed 0xe001; ~35-40 % across seeds]), U_MAX
  ±1 pins, budget 5-of-6 pin, const+knob coexistence sweep, live/continuation;
  `_disableUnroll` TEST-ONLY kill-switch; `EmittedDag.unrolledScans` counter.
  Mutant log M-U1..M-U11 in wasm-runtime.test.mjs (killed + restored; M-U10 budget boundary, M-U11 per-kind downward accounting — seal R1).
- **P2.11 cmp → truth-consumer fusion (2026-07-13 — catalogue P2.11).** A cmp
  consumed AS A CONDITION (a select's cond, a logic's operand, a not's operand —
  pre-scan `condCmpIds`) posts its two tests into DEDICATED i32 locals at ITS OWN
  emission site: `condNa` = x≠x | y≠y, `condRaw` = the raw predicate (`rawPred`, the
  SAME operator table the tri-state encode uses — zero drift). Its f64 tri-state is
  then BUILT ON those locals (single evaluation), and the condition-consumers READ
  the locals instead of decoding the f64 (`c≠c` then `c≠0`; `not` reads them with
  INVERTED arms). Multi-consumer: ONE computation — the catalogue's "duplicate the
  rawcmp" is moot. Sinks and by-VALUE consumers: the f64 column stays emitted,
  identical; binaryen DCEs it once dead (measured: the ideal form — `f64.ne` 4→2,
  `select` 4→2, one canon-NaN const instead of two). Kleene is UNTOUCHED: fusion
  applies to the OPERAND encode (tx/ty), never to the and/or combination — false-and-na
  must still absorb to false. Bar-invariant cmps (É4) fuse too: the local sets ride
  into the preamble with the node, the locals persist into the loop.
  **The design was NOT the catalogue's letter, and the difference is the lesson**: the
  naive form — re-testing the cmp's deps AT THE CONSUMER site — reads a RECYCLED A13
  slot (liveness is planned at the cmp; once it's emitted its deps may be dead and
  their slots reused: `close/open` became `high/low`, so `gt(low, high)` shipped).
  The embedded I7 gate killed it on the first compile. The dedicated-locals design
  extends NO liveness — the A13 plan and its I-M3-1 verifier are untouched.
  Byte proof: closed case table (both forms evaluate both arms — strict pure selects):
  x|y NaN ⇒ canon NaN in both; else raw true ⇒ then-arm, false ⇒ else-arm, bit-identical.
  Test surface: engineered 18-bar table (direction, equality, NaN x/y/xy, ±0 [0>−0 is
  false], ±Inf [NOT a hole for cmp], denormals, and PAYLOAD-NaN rows whose bits a JS
  literal cannot produce — output pinned to the CANON in bits), Kleene pivots pinned,
  6 ops × and/or matrix, fused ≡ decoded (`_disableCmpFusion`) on hostile+clean,
  live/advance + snapshot-restore + post-warmupRange window + merged (CSE cross-script
  on a shared fused cmp), knob-in-condition sweep. TWO counters and THREE guard families — the
  "silently disarmed optimization" class is invisible to every value gate (fused and decoded
  produce the SAME sink bytes, so tsc, test:flux, the byte-oracle and the I7 gate ALL stay
  green while the product silently loses the whole optimization). As-built:
  (1) `EmittedDag.fusedConds` — who POSTS the locals (emission side);
  (2) `EmittedDag.fusedReads` — who READS them, counted AT THE POINT OF ENGAGEMENT, never in
      the lookup: a counter that ticks on the REQUEST lies the moment a consumer asks for the
      locals and then emits the generic decode anyway (seal A-F1 — the select refusing to fuse
      in CONST mode, the PRIMARY served path, collapsed the served bytes onto the disarmed
      variant while the counter still certified "1 site reads");
  (3) both counters are EXPOSED by the three served paths (compileDagWasm / Pack / Merged) and
      pinned POST-optimizeDag — i.e. on the dag actually emitted. The merged path had NO pin and
      DROPPED the field (seal B-F1): a disarm confined to it passed 100/100 tests with a
      byte-identical oracle. The SAME hole existed for É-U's `unrolledScans` (a merged-only
      unroll disarm was invisible to every É-U pin, to the scheduler and to the oracle — −39 %
      on the production path); it is now exposed and pinned identically.
  Belt: the served bytes are ANCHORED to the optimized emission — a byte-anchor on witnesses
  VERIFIED opt-invariant (its method's limit is written down: a witness T1 rewrites would make
  the bytes differ legitimately), plus a counter-anchor that survives T1 rewrites. Magnitude:
  an INDICATIVE interleaved A/B (off-band anchor — the official numbers come from the bench
  certification, #13) put signal-dense scripts at −14.6 % and a kernel-pure control at +4.6 %
  (= the noise floor), so the honest reading today is « the dense end is worth measuring,
  the thin end is within noise » — not a certified range (seal B-F4).
  The perf-only seams (`_disableCmpFusion`, and É-U's `_disableUnroll`) carry a sha-lock
  proving the served paths (compileDagWasm/Pack/Merged) ignore them when forged — same
  class of hazard: a leak would produce a CORRECT but SLOW artifact that no gate can see.
  Mutant log M-P211-1..5 (wasm-runtime.test.mjs) + mechanized cluster PF-* (T2).
- **Params preamble** (É4): every runtime-knob derivation (clamp [1,bound], pI/pF,
  alpha/oneM/denom/M1, stderr's sx/dd) is memoized per (cell, kind) into ONE preamble
  local; bar-invariant DAG nodes (transitive support ⊆ {const, input}, pure ops
  including det_*) are computed once per range into DEDICATED locals outside the A13
  slot space. Contract-neutral: advance = range of 1 ⇒ re-derivation per tick, the
  L6 setParams matrix is unchanged. Const mode is bit-identical (hook inert).
- **Proof surface** (unchanged in kind, extended in coverage): I7 + O0≡O3 per
  compile, byte-oracle 663, state-parity matrix + scratch-inertness + chunk
  invariance L5 (o4b-range.test.mjs — its header carries the 25-entry mutant log
  M-A..M-X + M-STATE, 3 of them documented as non-executed equivalents/discards),
  M5 window law + warmupRange equivalence and its own É6 mutant log (M-Y/M-Z/M-AA
  + M-A1) in wasm-window.test.mjs.
