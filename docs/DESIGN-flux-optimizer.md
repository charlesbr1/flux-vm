# DESIGN — Flux optimizer (§7.1)

The DAG-level optimizer of the Flux compiler: pass pipeline, correctness law, rule charter,
ABI/provenance coupling, and the tier roadmap (T1 rules → inter-script CSE → cost model →
e-graph). Implements DESIGN-flux-lang §7.1 ("aggressive WITHOUT trust"). Owner decisions
baked in: failure policy = **serve O0 + diagnostic** (never block); T3 `@fast` = **PARKED**;
windowed materialization = flux-side capability in this chantier, chart wiring documented
as the adjacent project (§7).

## 1. Model & scope

- The optimizer is a **pure, deterministic, total** function `optimizeDag(dag, {rules})`
  over the typed DAG IR (`flux/lang/opt.ts`). It runs **upstream of emission**:
  `emitDagWasm` stays a pure emission of whatever dag it is given; Binaryen O3 stays
  MANDATORY downstream (DESIGN-flux-wasm-runtime §3).
- It lives **only** inside the two validated compile entry points — `compileDagWasm`
  (editor worker / node) and `compileDagWasmPack` (packs) — behind their blocking gate.
  It **never** touches the editor's immediate-serve path (interpreter on the O0 dag):
  a broken rule can never reach an ungated execution.
- Levels: `optLevel: 0 | 1` (default 1). 0 = strict bypass. 1 = the production rule table
  `T1_RULES`. Binaryen's own O0/O3 is a separate, always-on axis (its O0 is test-only).
- **Zero-change identity**: when no rule fires, `optimizeDag` returns the input dag **by
  reference** (`changed:false`) and the compile path is byte-for-byte what it was before
  the optimizer existed. An empty rule table is a strict no-op.

## 2. Correctness law (the §7.1 law, made literal)

- **Reference semantics = `interp(dag-O0)`** — the canonical evaluation of the
  *unoptimized* DAG. The compile gate compares that oracle against the **emitted wasm of
  the optimized dag** (batch + live advance + mixed-seed corpus + optional real data, all
  bit-exact on sink columns). One comparison covers the optimizer AND the emitter
  end-to-end; the optimizer is verified **at every compilation**, per the spec's
  translation-validation double duty.
- **Honest coverage bound (review pass-C)**: the gate proves equality over the corpus's
  VALUE coverage (hostile zones incl. na/±Inf/−0/ties/1e±9 and the subnormal/near-overflow
  zone N) and over knob periods up to the §2.3 sweep ceiling — the corpus is sized by
  `min(bound, RUNTIME_CORPUS_CEIL)`, so the longest observable clean window is ~4.6k bars
  (`wasm.ts` §2.3: "la gate prouve ≤ plafond, l'évidence n'est pas exhaustive"; the
  deliberate anti-DoS trade-off from the verifyPack arc). A rule whose divergence only
  manifests at effective periods beyond that ceiling on a high-bound knob would pass the
  per-compile gate, and recompile-provenance does NOT cover it (provenance ≠ correctness
  at every period). Consequence for rule authors → charter obligation #5 (§3).
- **Failure policy (owner: "servir O0 + diagnostic")**: if the optimized attempt diverges,
  the compile **retries with the O0 dag** (natural bisection: if O0 also fails it is an
  emitter/gate failure and errors exactly as before). The served result carries
  `optDiag: "optimiseur écarté (gate|panne): …"`. Product = silently correct; **the test
  suite treats any `optDiag` as a failure** (loud in CI, invisible to users).
- Cost: when the optimizer changes nothing → no gate overhead at all (identity fast-path
  skips everything). When it fires and passes → same gate cost as today (the oracle run
  was already paid). The fallback path (rare, a bug) pays one extra emission+gate.
- The metamorphic **suite** (`opt-corpus.test.mjs`) additionally locks `O0 ≡ O(T1_RULES)`
  over the §16 corpus, batch AND live (`makeLive`), on hostile data — the live leg
  complements the per-compile gate (whose live leg runs on the optimized module already).

## 3. Rule charter (proof obligations)

Every `RewriteRule` must satisfy, and document in its `why`:

1. **Bit-exact in IEEE-754 f64 for ALL inputs** — including `na` paths (canonical NaN),
   signed zeros and ±Inf. No float re-association, ever (§7.2; that is T3 territory and
   T3 is parked).
2. **Purity/order**: rules only rewire pure dataflow. Stateful nodes (delay/cross/kernel)
   may be shared or replaced only when the replacement provably produces the identical
   state trajectory (same deps, same params).
3. **Determinism**: no data-dependent or environment-dependent decisions; first-match by
   table order; rewrites built through the hash-consing `Rebuilder` only.
4. **ABI**: never eliminate, merge, retype or reorder `input` nodes (enforced by the
   engine guard, §5).
5. **Period-scaling proof (kernel/state rules)**: any rule that touches a kernel, delay
   or shared state MUST ship with a dedicated suite test at the REAL maximum period
   (bound of the knob / N_MAX_SERVER seed-completed run, the N_max étape-2d precedent) —
   the per-compile gate only proves periods up to the §2.3 sweep ceiling (§2 honest
   bound), so period-dependent divergence beyond it is the rule author's proof burden.
   Element-wise peepholes (§3 sound list) are period-independent by construction and
   exempt.

Canonical REJECTED rules (adversarial float analysis — keep as negative examples):

| Candidate | Counterexample |
|---|---|
| `x + 0 → x` | `x = −0`: `−0 + 0 = +0 ≠ −0` |
| `0 − x → neg(x)` | `x = +0`: `0 − 0 = +0`, `neg(+0) = −0` |
| `select(c, x, x) → x` | `c = na` ⇒ result is `na`, not `x` |
| `x − x → 0` | `x = na` or `±Inf` ⇒ `na` |
| `x * 0 → 0` | `x = na/±Inf` ⇒ `na`; `x = −1` ⇒ `−0` |
| re-association `(a+b)+c → a+(b+c)` | changes rounding — forbidden by §7.2 |

Sound examples (proven by witness rules in the tests; production adoption is M1):
`x*1 → x`, `1*x → x`, `x/1 → x` (IEEE exact multiplication/division by 1.0),
`x + (−0) → x` (`+0 + −0 = +0`, `−0 + −0 = −0`), `neg(neg(x)) → x` (sign-bit flip is
involutive), `x + x → 2*x` (doubling is the same rounded operation).

## 4. Pass engine invariants

- **Rebuild with hash-consing**: each pass reconstructs the graph in topological order
  through the SAME structural key as the lowering (`nodeKey`, single source in `dag.ts`)
  — cascade CSE after a rewrite is free; forged un-CSE'd dags get normalized. `input` is
  never hash-consed (hidden UI-setting identity).
- **Monotone renumbering**: the relative order of surviving nodes is preserved (the DCE
  sweep is the shared `sweepDag`). Load-bearing: param-block cells follow input-node id
  order (`resolveDag`), so knob cells are stable across optimization.
- **Termination**: passes repeat to fixpoint (zero rule hits AND zero structural
  compaction), bounded by `maxPasses` (8). Total: any rule throw / invalid id /
  shape-check failure returns the **identity** with `stats.failed` (never a throw).
- **Post-conditions**: `validateDagShape` re-checked; `planMemory` (A13) re-derived on
  the optimized graph. `remap` maps input-dag ids → optimized ids (absent = dead node).

## 5. ABI & provenance coupling

- **All public surfaces speak input-dag ids**: `opts.inputs` are translated internally
  for emission; `KnobDesc.id` and `meta.paramCells.inputId` are rewritten back through
  `knobIdBack` (well-defined because the engine guard forces the input-node image to be
  **total, injective and input-typed** — a rule that kills/merges/retypes a knob is
  discarded as identity+failed). Lifting this guard requires an explicit params-schema
  versioning decision, not a rule.
- **Presentation & manifest derive from the O0 dag on BOTH build and verify**
  (`derivePackPresentation(dag)` in writer.ts and verify.ts) — the optimizer affects
  module bytes only; nothing of the optimized dag is shipped or serialized ("no IR
  shipped", §2.4).
- **verifyPack (recompile-provenance) coupling**: the optimizer is part of the pinned
  toolchain. Build and verify both go through `compileDagWasmPack`, hence the same
  optimization — byte-provenance holds by construction. Provenance guarantees the shipped
  wasm IS the toolchain's compilation of the source — it does NOT extend the gate's
  period-coverage bound (§2): both sides carry the same bound.
- **Versioning policy (owner decision)**: `FLUXC_VERSION` stays `'1'` for the WHOLE v1
  construction — nothing is published (no pack circulates, dev caches are disposable), so
  intra-development byte changes (T1 rules, M5 windowing) do NOT increment the toolchain:
  they are traced in the golden tests' motivated rebases instead. The lockstep bump rule
  (any byte-affecting toolchain change ⇒ FLUXC_VERSION + FLUX_ABI move together, enforced
  by the lockstep test) APPLIES FROM the first PUBLISHED artifact (a distributed pack or a
  production cache) onward. **From the first published artifact onward, any change to the rule
  table or engine that alters emitted bytes MUST bump** `FLUXC_VERSION` (writer manifest
  `compiler.fluxc`) **and** `FLUX_ABI` (flux-service IDB cache key) — during v1
  construction both stay '1' (owner policy above). A verify across
  toolchain versions fails closed with the wasmHash mismatch; comparing
  `manifest.compiler` first to emit a friendlier "older toolchain" diagnostic is an M1
  nicety (no deployed packs exist yet).
- Gate corpus is sized by the optimized dag's `maxLen`: dead-node warmup shrinkage is
  unobservable by construction (dead ⇒ contributes to no sink).
- **Provenance under fallback (M1 ship-prerequisite, review pass-1)**: a shipped pack must
  be the NOMINAL toolchain output, never a fallback artifact — otherwise a build that
  sealed opt-bytes and a verify whose own gate discards the optimizer (any divergence)
  would reject an honest pack. Rule for M1 (when T1_RULES becomes non-empty):
  `buildFluxPack` REFUSES to seal when `optDiag` is present (`{ok:false}` — a discarded
  optimizer at build time is a toolchain bug to fix, not to ship around). Verify side:
  on wasmHash mismatch, additionally compare against the O0 recompilation hash to emit
  the precise diagnostic ("pack built by older/unoptimized toolchain") instead of the
  generic "pack lies". Environment divergence is already excluded upstream (the loader
  gates `nMax(env) ≥ maxLen` before verify recompiles at the pack's own parameters).

## 6. Tier roadmap (this chantier)

- **M0 (done)** — engine + gate + fallback + ABI guards + metamorphic suite + this doc.
  Production table EMPTY: zero byte changes anywhere. Validated 2-CLEAN.
- **M1 (done) — T1 production rules**: `mul-one` (x·1/1·x→x), `div-one` (x÷1→x, never
  1÷x), `neg-neg` (sign-flip involution), and the **kernel-state unification**
  `sma-to-sum` (`sma(x,p) → sum(x,p) ÷ p`, unconditional normalization — the opt dag is
  never interpreted in product, so the +1 div node is free; CSE then shares ONE n+3 ring
  between sma/sum of identical (x,p), state halved, proven at period 12000 per charter
  #5). **Domain guard** on sma-to-sum: p must be a const or an input with `lo ≥ 1 AND hi
  defined` — outside it the kernel period clamp ([1,bound], clampPF) and the input value
  clamp (lo/hi, pValF) diverge (setParams(0) ⇒ period 1 vs division by zero; missing hi ⇒
  period capped at nMax vs free value). Adopted-with-reason exclusions: `x−0`/`x+(−0)`
  (sound but zero real-world frequency), `x+x→2·x` (adds a const node — engine witness
  only). Product chain shipped: FLUXC_VERSION exported + FLUX_ABI lockstep test (both at '1'
  during v1 construction — §5 owner policy),
  `buildFluxPack` refuses to seal under optDiag, verify's precise "older toolchain"
  diagnostic (O0-hash re-derivation), `FluxCompileResponse.optDiag` propagated with the
  service-level assert-absent test. Golden packHash rebased (manifest fluxc bump only —
  the golden rsi program matches no rule, its wasm is unchanged). Activation caught one
  real bug via the pre-existing totality test: `translateInputs` now probes input nodes
  through `get` (the historical forged-inputs contract) instead of iterating.
- **M2a (done) — inter-script CSE, pure lang ("la grosse")**: `mergeDags` (opt.ts, same
  Rebuild engine — single-source hash-consing): union of N co-active open scripts into
  one global DAG; `input` never merged (per-script knobs, independent settings proven);
  per-script sink ranges + remaps (composed through the hygiene sweep); deterministic;
  N_ACTIVE_MAX=16 cap (limits.ts) with per-script MAX_NODES validation and the widened
  global bound in validateDagShape. **The merged-dag oracle stays PER SCRIPT** (each solo
  interp vs its sink slice — never interp(merged) in prod: no oracle OOM; the proof IS
  the metamorphic relation). Proven: co-active ≡ solo bit-exact (4 mixed scripts incl.
  records/color/logic), value-invariance under script permutation, cross-script ring
  sharing through merge∘optimize (sma in script A + sum in script B → ONE n+3 ring,
  state 46→23 cells), totality on forged inputs. Closed packs (wasm-only) excluded by
  construction — documented boundary, not a gap.
- **M2b-1 (done) — merged compile entry**: `compileMergedDagWasm(dags, {inputsPerScript,
  nMax, capacity})` — mergeDags (nMax threaded per-target) → T1 on the merged → const-mode
  emission with the widened global shape bound (emitDagWasm gains a `maxNodes` opt,
  CLAMPED to N_ACTIVE_MAX×MAX_NODES — opts are forged surface, the anti-DoS guard never
  weakens; optimizeDag's post-shape re-validation threads the SAME target bounds
  nMax/maxNodes, else a legit server delay or >1024-node merged silently disarmed the
  optimizer with a spurious optDiag) → **gate PER SCRIPT**: each script's solo interp
  oracle (own settings, own ids) vs its sink slice of the merged module — batch, live and
  mixed-seed, bit-exact; a divergence NAMES the script; emission failure identifies the
  guilty script(s) by solo re-emission (error path only). **Sinks budget**: mergeDags
  rejects >MAX_NODES total sinks EARLY with a §7.3 degradation message (the attach cap
  validateMeta is 1024 — without the early bound, a legit 1025..16384-plot set died at
  attach accused of a forged meta). Fallback §7.1 unchanged (merged-O0 served + optDiag).
  Returns `scripts` (slices + remaps) for the service demux. Proven: cross-script ring
  sharing survives compile (module stateWidth 1+23 for sma+sum), per-script knobs on
  identical sources, server nMax × T1 armed, >1024-node merged armed, 1024-sink set
  end-to-end, clamp mutation-killed, determinism, totality.
- **M2b-2 (done) — flux-service set wiring**: explicit `acquireSet(members)` API (the HOST
  declares the co-active set — no lifecycle inference), worker `set:` request dispatched to
  `compileMergedDagWasm` (wrapper untouched — internal dispatch in handleCompile), response
  carries per-member `slices`. Service: CANONICAL set key (sort by sha(source)|cfgKey —
  acquisition order is unobservable, same ensemble reuses the module), mem+IDB cache by
  `set|…|bucket|ABI`, bucket ladder mirroring the solo path, `runnerFor(i)` demuxes the
  member's sink slice, **shared run** (one `mod.run` per (host cols object, rev, n) —
  `WasmRunner` gained an optional `tick {rev, cols}` from runFor: the HOST cols object is
  the identity key, same doctrine as the solo runCache WeakMap, because (a) rev alone
  served STALE columns when a fresh bundle restarts at rev=1 (asset switch) and (b) any
  key on derived data.close never matches — the host close contract is Float32Array, so
  runFor makes a FRESH f64 copy per member; without sharing, N members × merged-module
  would cost N× the whole set, WORSE than solo), settings guard
  (a pull at a different cfg than declared returns null ⇒ member falls back to its solo
  path), degradation on empty/oversized/invalid sets. **Boundary documented**: the set
  LIVE path is NOT wired — engine-core advances per-def, a shared module would be advanced
  N times per bar; members keep their solo live. Proven: slices ≡ interp solo (f32 seam),
  shared state at service level (stateWidth 1+23+3 for sma|sum+ema), 3-members-1-run,
  canonical key under permutation, settings guard, clean degradations, optDiag-absent.
- **M5 — windowed materialization (flux side)**: `warmup`/`runWindow` entries in the
  emitted module + interpreter twin + checkpoint ladder (snapshot/restore is proven
  memcpy) so a window [a,b) is served without materializing full columns. Gated by
  full-run ≡ warmup+window byte-equality. **Chart wiring stays TO BUILD** (§7).
- **M3 — cost model + A13-driven ordering**: static per-op/per-kernel cost table
  (feeds e-graph extraction, §7.3 scheduler granularity, §10.2 Perf-HUD); A13 plan
  wired into the emitter (slot locals instead of one per node); peak-liveness
  minimization over admissible topological orders (value-invariant, deterministic
  tie-break); interp-side A13 slot sharing REJECTED with analysis. **Design: §9.**
- **M4 — T2 e-graph: NO-GO (evidence delivered, guard tested)**. TWO independent
  legs (review pass-1 corrected the first draft's inference):
  (leg A — search space) the T1 table is ORTHOGONAL (structurally disjoint
  left-linear LHS: bin·1 / bin÷1 / neg∘neg / kernel-sma) ⇒ confluent (Rosen) ⇒ the
  direct fixpoint reaches THE unique normal form — and with no GENERATIVE rules in
  the table, an e-graph explores exactly the same equivalence space; the byte-exact
  law (§2) structurally forbids the high-interaction generative classes
  (reassociation/commutativity/distribution change IEEE rounding) where saturation
  shines. (leg B — the one place extraction COULD differ is a phantom) sma-to-sum
  is a byte-neutral CANONICALIZATION for cross-script state sharing, NOT a cost
  reduction: for a lone sma the M3a static cost of `sum÷p` is HIGHER (large p), and
  an e-graph would extract the cheaper `sma` form — but the EMITTER lowers both
  forms to the same `k_slide + div` sequence (wasm.ts) — the sma form additionally
  carries a NaN-guard (select + f64.ne), making it marginally BIGGER, so extraction
  to sma would gain nothing (the no-go only strengthens); real cost is identical
  (bench 50k bars: ratio 0.992): extraction would optimize a model artifact, not
  the program. The M3a per-node delta is NOT emitted cost — documented here so nobody
  re-derives the phantom. Evidence is a PERMANENT test: `opt-confluence.test.mjs` —
  (1) orthogonality probe over the grammar corpus (a future overlapping rule whose
  match commits via non-null return or throw FAILS the test — the probe's builder
  returns fresh sentinel ids to close the self-read escape — and INVALIDATES this
  no-go: reopen with equality saturation + M3a-cost extraction + the pinned lexical
  tie-break on equal cost, §7.4 ship-prerequisite); (2) empirical confluence —
  adversarial seeded single-rule strategies land on EXACTLY the pipeline's
  node-count and cost (strict equality: confluence + count-preserving ordering
  guarantee it; a strict divergence EITHER way is a confluence bug); (3) cascade
  depth ≤ 3 (tight: the worst chain sma(x,1)→sum÷1→sum) ≪ maxPasses 8.
  Reopen conditions: an overlapping rule, a tolerance mode (T3 `@fast`), a future
  rule whose two forms EMIT differently (leg B collapses), or test #2 divergence.
- **T3 `@fast` — PARKED (owner)**: opt-in relaxed FP contradicts every byte-exact gate,
  needs tolerance-golden infra, and the perf audit already showed scalar f64 ≈1.0–1.4×
  with SIMD/re-association excluded from the product. Reopen only with a real bench case.

## 7. Chart wiring left TO BUILD (adjacent project — NOT this chantier)

The M5 flux-side capability has no product caller until the chart indicators engine
becomes window-aware. Today `indicator.ts` `compute(cols, cfg)` receives the FULL host
columns of the current bucket and must return FULL-length output columns (registry /
engine-core contract shared with all native indicators); LOD is already per-bucket
(flux-service keys instances by `(script, cfg, bucket)`).

To wire windowed materialization end-to-end, the **chart engine** project must:
1. Extend the indicator pull contract with a windowed query (visible range + margins)
   alongside the full-column one — for native indicators too.
2. Route chart pan/zoom through checkpoint-based replays (flux: `restore(snapshot)` +
   `runWindow`; native: engine-core equivalents) instead of full-column reads.
3. Decide cache policy (checkpoint ladder spacing vs recompute latency; memory budget
   per pane).

Until then, the flux capability is a sound, tested function without a product flow —
the same accepted pattern as `verifyPack` awaiting the marketplace gate.

## 8. Windowed materialization — M5 (owner option A), flux side — IMPLEMENTED

Serve a window [a,b) of sink columns in O(window) memory instead of O(history), after
warming the state over 0..a-1 (or restoring a checkpoint). Module + interp twin + the
metamorphic gate live HERE; the chart wiring stays TO BUILD (§7).

- **Two counters, one truth**: `barCount` stays the module's STATE clock — delay/kernel
  ring positions are addressed by the ABSOLUTE bar index and never change meaning. A new
  header counter `writeIdx` (i32@4 — barCount i32@0 and writeIdx share the first 8-byte header slot) is the COLUMN
  write index: `step` writes each sink at `colBase + writeIdx·8` iff `writeIdx < cap`
  (single branch per bar) and increments it. All column READS (`sinkColumns`, gate
  compare) switch from barCount to `min(writeIdx, cap)` — batch `run(n)` keeps
  `writeIdx == barCount == n` so nothing observable changes on the existing paths.
- **New module entries**: `warmup(t,o,h,l,c,v)` = advance the state WITHOUT column writes
  and WITHOUT capacity bound (sets `writeIdx = cap+1` — a sentinel DISTINCT from a
  legitimately full buffer at `writeIdx == cap`, review pass-4 — then steps; barCount++
  as usual; `current()` alone distinguishes the two, clamped reads treat both as cap) ·
  `beginWindow()` = `writeIdx ← 0` (state untouched). The windowed sequence is
  `reset → warmup×a → beginWindow → advance×(b−a) → sinkColumns()` — advance keeps its
  historical contract (refuses when `writeIdx ≥ cap`, the service falls back).
- **Checkpoints come free**: the snapshot region is header+params+state — `writeIdx` is
  part of it, so `snapshot()/restore()` already carry window positions; the service-side
  checkpoint ladder is a trivial layer over `snapshot()` and is DEFERRED to the chart
  wiring (no consumer until the engine pulls windows — §7).
- **Interp twin**: `makeLive` gains a `collectFrom` bound (history arrays only accumulate
  from that bar) — the interp window is its sink slice from `collectFrom`.
- **THE gate (metamorphic, suite-level)**: for hostile corpora and multiple cuts a:
  `full run(C)` sliced to [a,b) ≡ `warmup(C[0..a)) + beginWindow + advance(C[a..b))`,
  byte-exact per sink column, wasm AND interp twin, plus checkpoint-resume mid-window.
  The per-compile I7 gate keeps covering run/advance as today.
- **Bytes move**: header layout + step change every module — traced in the golden
  packHash rebase (review-gated, motivated). Per the §5 owner versioning policy, the
  toolchain STAYS '1' during v1 construction; the lockstep bump is deferred to the
  first published artifact.

## 9. M3 — cost model + A13 emitter wiring + liveness ordering (design)

### 9.1 Scope and consumers

Three deliverables, one rejection:

- **M3a — static cost table** (`flux/lang/cost.ts`). Consumers: the §7.3 multi-worker
  scheduler granularity (M3 is its EXPLICIT prerequisite — "don't spawn a worker for a
  tiny node"), M4 e-graph extraction, §10.2 Perf-HUD. Units are RELATIVE cost units
  (1 cu ≡ one emitted f64.add on the calibration engine); the table is calibrated ONCE
  on the real wasm engine by a reproducible bench script, then FROZEN in code with its
  provenance (date, machine, node version, script) — coarse by design, consumers must
  threshold conservatively. Kernels cost `a + b·len` (len resolved like
  planMemory — const p0, else `max(hi, def)` of the input, never below the default —
  then clamped to [0, N_MAX] finite: the cost model BOUNDS, planMemory sizes the real
  ring and must not clamp; totality on synthesized nodes, review passes 2-4);
  slopes measured at p ∈ {5, 50, 200} and ZEROED below the noise threshold (5%).
- **M3b-1 — wire the A13 plan into the emitter.** Today the emitter allocates ONE f64
  local per node (`locOf = 7 + id`, `stepVars = N + 2·extras + 4`) while `memPlan`
  (A13) is computed on every dag and consumed by NOBODY — `dag.ts` declared from day
  one that the plan should be "the single map shared by A13 and the WASM backend
  allocation". Wiring `slotOf` makes step locals = `valueSlots` (the liveness peak)
  instead of N. Honest gains: solo modules shrink marginally (LEB indices); MERGED
  modules (≤16k nodes) drop to ~peak locals — engine register-allocator pressure and
  index bytes — and MW-1 per-worker arenas inherit a VERIFIED allocation contract.
- **M3b-2 — peak-liveness ordering.** Greedy release-driven topological list
  scheduling over admissible orders, applied INSIDE optimizeDag as a final pass
  (O1 only — O0 keeps emitting the raw reference order).
- **M3c interp-side slot sharing — REJECTED with analysis**: per-node `hist` IS the
  inspection semantics (slot columns would interleave unrelated nodes' values —
  destroys the feature it would serve); the transient `cur` array is 8·N bytes
  (≤128 KiB merged — negligible); `collect:'all'` has NO product caller (checked:
  display/ and pack/ never call makeLive). Nothing to save.

### 9.2 Correctness law (unchanged) + new invariants

The single oracle stays: `interp(dag-O0)` vs emitted wasm at EVERY compile. An
ordering is a pure topological permutation — per-bar evaluation is functional (each
node reads deps already computed this bar), kernel/delay/cum state cells are
per-node — so values are assignment-order-invariant; slot wiring only renames
storage. Both land under the existing gate; plan violations are ALSO caught
statically at emission, before any gate run.

- **I-M3-1 (plan totality + ownership)**: every node gets `slot ∈ [0, valueSlots)`;
  at emission, reading dep `d` asserts `owner[slotOf[d]] === d` (writer still owns
  the slot), sink writes re-assert at the end; violation ⇒ throw ⇒ the existing
  compileDagWasm catch serves O0 + optDiag (totality, never a broken module).
- **I-M3-2 (topological)**: emitted order keeps deps before users; the existing
  `validateDagShape` (deps < id) re-checks after renumbering.
- **I-M3-3 (never-worse)**: `peak(ordered) ≤ peak(original)` — measured by running
  planMemory on both — or the ordering is DROPPED (identity). No regression possible.
- **I-M3-4 (determinism)**: tie-break = ascending ORIGINAL id, no randomness; same
  dag ⇒ same order ⇒ same bytes (the §5 provenance contract).
- **I-M3-5 (cost totality)**: every op and kernel of the language registry has a
  finite cost > 0 — enforced by an enumeration test compiled FROM the grammar.
- **ABI unchanged**: inputs never killed/merged/retyped (existing guard); ordering
  only permutes + renumbers densely, and the COMPOSED remap rewires public surfaces
  (knobsPub, paramCells, knobIdBack) to O0 ids through the mechanics T1/CSE already
  use. Sinks are NEVER reordered (column order is the product ABI).

### 9.3 The greedy ordering (M3b-2)

Release-driven list scheduling: among READY nodes (all deps emitted), pick the one
whose emission RELEASES the most slots (deps whose remaining-user count reaches zero
and which are not sink-live), tie-break ascending original id. Lazy max-heap with
version stamps; maintaining exact release counts costs O((n+e)·log n) — instant at
16k merged nodes. Sink-live deps (planMemory `lastUse = ∞` mirror) never release.
The candidate order's peak is then simulated with planMemory and compared to the
original's (I-M3-3); `changed` reflects a pure permutation so planOpt emits it.

### 9.4 The emitter wiring (M3b-1)

`locOf(id) = 7 + slotOf[id]`; record extras (macd/bollinger fields 2–3) keep
DEDICATED locals after the slot block (`7 + valueSlots + …`), then the TA/TB/TI/TJ
temporaries; `stepVars = valueSlots + 2·extras + 4`. The static plan verifier runs
at emission cost O(edges): before each dep read assert ownership, after each node
emission take ownership, re-assert on sink writes (I-M3-1). `proj` reads its
record's SLOT (field 1) + the record's dedicated extras — the record stays live
through its last proj by ordinary dep liveness. Consts keep their slot-local
(uniformity — no inline special case; the ordering naturally sinks a const next to
its first consumer since it releases nothing). Bytes shrink on every module ⇒
golden packHash rebase (review-gated, motivated); toolchain stays '1' (§5).

### 9.5 Calibration protocol (M3a bench)

`scripts/flux-cost-bench.mjs`, run MANUALLY per re-calibration (never in CI):
chains of K=64 non-CSE-able ops over ≥50k synthetic bars, median of ≥9 runs,
baseline (`plot close`) subtracted, normalized to the measured f64.add; kernels as
K=16 independent instances at p ∈ {5, 50, 200} → affine fit, slope zeroed under the
5% threshold. Output = the ready-to-paste TS table. The frozen table plus its
provenance live in `cost.ts`; re-calibration is a reviewed diff of that table.

## 10. MW — multi-worker 1≡N (§7.3 lang), the current-runtime incarnation

Owner-prioritized. The normative contract is lang §7.3 (+ A13 §3.2.8, compute §3.0/§5.2):
scheduler separate from the compiler; IR classification stateless/stateful/reduction;
byte-identical by default with UNOBSERVABLE assignment; inputs shared-read, outputs
owned-write; per-worker A13 arenas; Atomics ONLY for scheduler counters, never on data;
level-barrier v1 (work-stealing = MW-4 on bench evidence, owner decision); every
producer→consumer handoff carries a happens-before edge; the 1≡N stress harness with a
JOURNALED, replayable assignment seed is a BLOCKING deliverable; aggregate multi-script
budget with deterministic degradation. Mono is the degenerate N=1 case.

### 10.1 What parallelizes TODAY (granularity decision, cost-model-backed)

Our current IR is per-bar scalars + stateful kernels. Per-node-per-bar parallelism is
ABSURD here: nodes cost 1–143 cu (1 cu ≡ 0.22 ns) while any cross-worker handoff costs
~µs — this is precisely the "don't spawn a worker for a tiny node" clause M3 was the
prerequisite for. Chunked-bars data-parallelism over stateless subgraphs is also out in
v1: real programs interleave their stateless ops into the stateful cone (a separate
stateless emission path would reopen the emitter for marginal gain).

**The v1 unit of work (task) = a CONNECTED COMPONENT of the (merged) DAG**, weighted by
`costOfDag_component × bars`. The M2 merged module is where this shines: 16 co-active
scripts merge into ONE dag whose components re-separate exactly along real data
dependencies — CSE-shared nodes GLUE their scripts into one component (shared state must
not split); independent scripts split apart and spread across workers. A batch task at
50k bars × 200–2000 cu/bar ≈ 2–20 ms — far above dispatch cost. Sinks BIND their deps'
components (a task must own every column it produces); each sink belongs to exactly one
task.

**Scheduler v1** = LPT (Longest Processing Time first) over components: sort by cost
descending (tie-break: ascending component id = ascending lowest node id), assign each
to the least-loaded worker (tie-break: lowest worker index). Deterministic, 4/3-approx
of optimal makespan — the right SOTA point for independent tasks on identical workers.
The task graph in v1 batch has NO cross-task edges ⇒ ONE topological level ⇒ the
level-barrier contract holds trivially and EVERY assignment is correct by construction.
The architecture stays general: `planSchedule` emits `levels: taskId[][]` so future
cross-task edges (vec/Mat scan-prefix pipelines of the full design) slot into the same
barrier scheduler without re-design.

**IR classification is DELIVERED as contracted** (`classifyNode`): stateless
(src/const/input/bin/neg/not/cmp/logic/select/nz/math/proj) · stateful (kernel/delay/
cross/cum — everything with state cells; time is sequential along the cone) · reduction
(RESERVED — no current op; kernels aggregate internally through their own state and are
classified stateful; the pairwise-fixed-tree clause binds when Mat/linalg arrive).
Chunked exploitation of stateless subgraphs is documented as future-design, not v1.

### 10.2 Substrate decision: per-task = per-module (reconciliation with lang §7.3)

Lang §7.3's "shared COMPUTE module instantiated per worker against one shared Memory"
targets the full-design runtime (shared kernels, one columnar pool). Our current runtime
compiles ONE wasm module per script/set with its OWN linear memory (state + columns,
min=max, A13-planned — M3b-1). MW keeps that: **each task runs its own module instance,
owned by its worker** — ownership is STRONGER than the contract's owned-write outputs
(nothing is shared in write at all), and per-worker A13 arenas hold BY CONSTRUCTION
(one arena per module per worker). The two-level doctrine is preserved in spirit:
- **shared-read**: host columns (t/o/h/l/c/v) live in ONE SharedArrayBuffer written once
  by the host; each worker bit-copies into its module's memory locally (50k bars × 6
  cols ≈ 2.4 MB ≈ 0.25 ms — no postMessage serialization of data).
- **owned-write**: module memories, one per task per worker; result columns return by
  ArrayBuffer TRANSFER (zero-copy), never shared.
- **Atomics**: scheduler counters only (task-claim cursor, done counters, epoch), in a
  small dedicated SAB — NEVER on data (the contract's letter).
Rewiring to one shared Memory + region offsets is the full-design P1 runtime and would
reopen M5/snapshot/verify for no v1 gain; explicitly OUT of MW scope.

### 10.3 The 1≡N theorem, concretely

Each task's module bytes are already proven deterministic (gate I7 + golden rebuild);
its execution is a pure function of (bytes, input columns, knob values). Under 10.2
no two tasks share ANY writable byte, and batch tasks have no cross-task edges. Hence
output columns are assignment-independent: **1 worker ≡ N workers bit-for-bit, for any
assignment, any interleaving** — by construction, not by luck. What can ACTUALLY break
is the PLUMBING, so the harness stresses exactly that surface:
- demux integrity (per-script sink slices under permuted task completion order),
- instance reuse (a module instance must never serve two tasks concurrently; affinity
  reuse across ticks must reset/warm state correctly),
- buffer lifecycle (a transferred ArrayBuffer must never be read after detach),
- seed-journaled adversarial orders (completion permutations, worker counts 1/2/4/8,
  duplicate-claim injection MUST be refused).
**Harness (S) v1 (MW-0, in-process)**: same merged set run under (a) the plain solo
path, (b) N simulated workers × seeded adversarial task orders/completions — assert
per-script columns byte-equal (BigUint64 compare, NaN payloads included) and plumbing
invariants (each task claimed EXACTLY once, each sink written exactly once, no instance
aliasing). The seed is JOURNALED in the failure message and replayable as a direct test.
MW-2 reruns the SAME harness on real `worker_threads`; a failure there but not
in-process isolates the substrate (transfer/atomics/measure), not the math.

### 10.4 Milestones

- **MW-0 (in-process)**: `flux/lang/scheduler.ts` — `classifyNode` (total over DagOp),
  `partitionTasks(dag)` (union-find over deps∪paramDeps **EXCEPT through duplicable
  stateless leaves** — src/const/input with no deps are CSE-shared by every script and
  must never glue independent cones; sweepDag re-materializes them per task,
  byte-identical; shared INTERNAL nodes — real work, state cells — always glue;
  sink-binding over non-leaf deps, all-leaf sinks group by their own leaves;
  deterministic component ids; TOTAL — malformed out-of-bounds dags return [] cleanly,
  never spin), `planSchedule(tasks, nWorkers)` (LPT, levels array) — pure, T-lang;
  plus the in-process 1≡N harness over M2 merged sets (corpus + generated), seeded,
  replayable. Gate: byte-equality across worker counts × orders; plumbing invariants;
  classification totality by the grammar corpus; LPT determinism + balance bound
  (makespan ≤ 4/3·OPT + largest-task witness on constructed cases).
- **MW-1 (arenas/pool)**: per-worker instance pool with stable task→worker affinity
  (live/replay reuse), aggregate footprint = Σ per-module peaks per worker reported
  against the §10.2 Perf-HUD budget; eviction = deterministic (LRU by explicit priority
  order, never data-dependent).
- **MW-2 (real substrate)**: `worker_threads` pool (node — SAB needs no COOP/COEP
  there), compile-on-main (binaryen), bytes+meta to workers, host columns via SAB,
  results via transfer, Atomics claim-cursor; the SAME harness re-run on real threads;
  browser path behind `crossOriginIsolated` (fallback N=1 automatic) — provable in CI
  by setting COOP/COEP on OUR Playwright test server; the PRODUCT deployment headers
  stay an owner infra decision (re-signal with the chart-page third-party audit).
- **MW-3 (stress + budget)**: adversarial replayable stress at scale (generated sets,
  duplicate/late/lost-claim injections, kill-a-worker mid-batch ⇒ deterministic retry);
  aggregate frame budget + deterministic degradation (explicit script priority order,
  throttle lowest first — lang §7.3 budget clause).
- **MW-4 (work-stealing)**: PARKED on bench evidence (owner decision) — the assignment
  policy is a swappable module behind `planSchedule`; the same harness revalidates.

### 10.5 S1 — the BROWSER substrate (sprint S1, owner-first)

Same protocol, second transport. The node fleet (10.2-10.4) stays the CI-provable
reference; the browser adapter reuses its types, its SAB host-columns builder and its
batch discipline. Pieces:

- **Shared worker CORE** (`flux/lang/mw-core.ts`, T-lang, browser-safe): the pure
  RunMsg→DoneMsg handler (attach, SAB column views, reset→setParams→run, bit-exact
  column copies + transfer list, {claimed,done} Atomics). Two THIN entries:
  `mw-worker.ts` (node, parentPort) and `flux/display/mw-worker-browser.ts` (browser,
  `self.onmessage` with the SYNC-handler + buffer-until-import pattern of
  flux-compiler-worker — the proven guard against the lost-first-message class, plus
  the same transient-degradation catch).
- **Browser fleet** (`flux/display/mw-fleet-browser.ts`): implements THE SAME `Fleet`
  interface. API deltas OWNED AT DESIGN TIME: Web Workers have NO 'exit' event and no
  threadId — a browser worker never dies silently (an uncaught throw fires `onerror`
  → named batch reject; a wasm trap is caught in-worker → done{error}); the remaining
  hazard is a HUNG task ⇒ **batch TIMEOUT** (`batchTimeoutMs`, caller-supplied — the
  service derives it from costOfDag×bars with a generous margin): on expiry the batch
  rejects named, ALL workers of the fleet are terminated+respawned (state is lost;
  purity makes the {retries} replay byte-identical — same law as MW-3), and the
  epoch/batchId discipline drops any late done. `terminate()` is sync; killWorker =
  terminate + new Worker. One-batch-at-a-time, preconditions, duplicate/unknown-done
  guards: inherited verbatim.
- **Build** (the S1 hard part, solved by precedent): the worker joins TIER_A_WORKERS
  (es2020 self-contained module workers — NO binaryen/node:* in its graph, unlike the
  compiler worker); the fleet module joins WORKER_IMPORTERS (its
  `new URL('./mw-worker-browser.ts', import.meta.url)` gets rewritten); the worker is
  PRECACHE-EXCLUDED (useful only under crossOriginIsolated — don't bloat the offline
  shell of players who never get the headers).
- **Service activation** (`flux-service.ts` acquireSet): the fleet path replaces the
  merged-mono run ONLY when `crossOriginIsolated && navigator.hardwareConcurrency > 1
  && costOfDag(merged)×bars > THRESHOLD_CU` (documented constant); otherwise the
  CURRENT merged-mono path runs — it IS the automatic N=1 fallback, zero new failure
  mode when headers are absent. Partition (MW-0) + LPT + InstancePool affinity; the
  per-sink recomposition mechanics come straight from the MW-0 harness. Any fleet
  error ⇒ fall back to merged-mono for that tick (loud in stats, silent to the user).
- **Headers + CI**: xmit.json gains the 2 per-path headers on `^/chart(\.html)?$`
  (support confirmed); the Playwright test server sets COOP/COEP so CI PROVES
  `crossOriginIsolated === true` + a real browser 1≡N run; a second spec WITHOUT
  headers proves the silent N=1 fallback. Deploy of the headers = owner (with the
  wiring, not before).
