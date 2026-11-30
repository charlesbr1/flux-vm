# HANDOFF — Flux optimizer §7.1 : M0 (engine) + M1 (T1 rules) DONE, both 2-CLEAN

**Status (2026-07-05): M0 CLOSED (2-CLEAN) · M1 CLOSED (2-CLEAN) · NOT merged to game-draft · next = M2a.**
Worktree `flux-lang` (`<worktree>/m0trading-fluxlang`), commits `a6e601df`…`e147a469`.
Owner decisions baked in: gate failure ⇒ **serve O0 + optDiag** (never block; CI treats any fallback as FAIL) · **option A** for windowed materialization (M5 flux-side in this chantier, chart wiring documented TO BUILD) · **T3 `@fast` PARKED**.

## What shipped

### M0 — pass engine + guard-rail (commits `a6e601df`→`1e72d13d`, 5 review passes, 3 fix waves)
- `flux/lang/opt.ts` — DAG→DAG pass pipeline: hash-consed rebuild per pass (`nodeKey` shared with lowering — single source, exported from `dag.ts` along with `sweepDag`/`planMemory`), first-match rule table, bounded fixpoint (maxPasses 8), rebuild budget MAX_NODES×64 (anti-OOM), final DCE + A13 re-plan, TOTAL (any failure ⇒ identity + `stats.failed`, never a throw — incl. null-ish forged dags).
- Integration in `compileDagWasm`/`compileDagWasmPack` ONLY (worker/node — never the editor's interp serve path). **Single oracle = `interp(dag-O0)`** vs the emitted wasm of the optimized dag: one comparison covers optimizer AND emitter; failure ⇒ retry O0 served + `optDiag` (natural bisection). Identity fast-path: zero rule hits ⇒ input dag by reference, zero overhead, bytes byte-identical to pre-optimizer.
- **ABI**: all public surfaces speak input-dag ids (`inputs` translated for emission; `KnobDesc.id`/`paramCells.inputId` rewritten via bijective `knobIdBack`); engine guard forbids killing/merging/retyping any `input` node; monotone renumbering keeps knob cells stable. Presentation/manifest derive from the O0 dag on both build & verify.
- **Gate corpus zone N** (review find): 32 bars of subnormals (±MIN_VALUE, k·MIN) + near-overflow (±MAX_VALUE, MAX/2^k) taken from tail L at CONSTANT length (gateLen/cap/emitted bytes unchanged) — without it, multi-rounding liars ((x·0.5)·2→x, (x/2)·2→x, (x·2)/2→x) PASSED the gate.
- **Honest coverage bound** (design §2): the gate proves periods only up to the §2.3 sweep ceiling (~4.6k observable clean bars on a knob); recompile-provenance does NOT extend it ⇒ **charter #5**: kernel/state rules carry a dedicated max-real-period proof burden; element-wise peepholes exempt.
- Metamorphic suite `opt-corpus.test.mjs` (O0 ≡ O(T1_RULES) over corpus §16, batch AND live) with liar meta-test proving the comparator bites.

### M1 — production T1 rules + product chain (commits `bc696db3`→`e147a469`, 3 review passes)
- **Table** (`T1_RULES`): `mul-one` (x·1/1·x→x) · `div-one` (x÷1→x, NEVER 1÷x — negative-tested) · `neg-neg` (sign-flip involution; wasm-invisible since Binaryen folds it — its value is interp node-count) · **`sma-to-sum`** (`sma(x,p) → sum(x,p)÷p`, unconditional normalization — the opt dag is never interpreted in product so the extra div is free; CSE then shares ONE n+3 ring between sma/sum of same (x,p): state 46→23 cells proven, and at period 12000 server-side per charter #5). **Domain guard** on sma-to-sum: p = const OR input(lo ≥ 1 AND hi defined) — outside, kernel period clamp ([1,bound]) and input value clamp (lo/hi) diverge (setParams(0) ⇒ period-1 vs ÷0; missing hi ⇒ period capped at nMax vs free value). Excluded with written reasons: x−0/x+(−0) (zero frequency), x+x→2·x (adds a node).
- **Product chain**: `FLUXC_VERSION` exported + `FLUX_ABI` LOCKSTEP test (owner decision: both stay at **'1'** during the whole v1 construction — nothing is published; the lockstep bump rule applies from the first published artifact) · `buildFluxPack` REFUSES to seal under optDiag (fallback ≠ nominal toolchain output) · verify's precise diagnostic "toolchain antérieure" (re-derives the O0 hash on wasmHash mismatch; non-nominal local recompile fail-closes without accusing the pack) · `FluxCompileResponse.optDiag` propagated + service-level assert-absent test · golden packHash rebased `afc8f78c…` (manifest fluxc only — the golden rsi program matches no rule, wasm unchanged).
- Activation caught a REAL latent bug via the pre-existing totality test: `translateInputs` iterated a forged get-callable pseudo-Map — rewritten to probe input nodes via `get` (the historical contract).
- Review evidence: rule soundness re-derived independently (adversarial IEEE vectors incl. raw NaN payloads, subnormal cancellation, ±Inf accumulation, knob borders); end-to-end display integration bit-exact (single f32 seam `toDisplaySinks`, u32 color channel survives); cross-process determinism; IDB key symmetric; final stress 1100 seeded programs / 1069 rewritten / **0 real failures**.

## Gates at HEAD `e147a469`
`node --test` flux glob (lang+display+pack): **406/0** · `tsc --noEmit`: 0 · `check-layers`: 422/0 · Playwright flux specs: **15/15** (binaryen in-browser worker + chart citizen-identical). `git status` clean.

## What's NEXT (design doc §6 roadmap)
1. **M2a — inter-script CSE, pure lang** ("la grosse"): `mergeDags` (in opt.ts, same Rebuild engine): union of N co-active OPEN scripts into one global DAG — structural hash-consing across scripts, `input` never merged (per-script knobs), per-script sink ranges + remaps, deterministic order, per-script budget validation + N_ACTIVE cap (merged may exceed per-script MAX_NODES — shape check with widened bound). **Merged-dag oracle stays PER SCRIPT** (each solo interp vs its sink slice of the merged — never interp(merged) in prod: no oracle OOM, and the proof IS the metamorphic relation co-active ≡ solo). Value-invariance under script permutation. Closed packs (wasm-only) excluded by construction.
2. **M2b — host integration**: dedicated merged-compile entry (gate per script solo vs merged sinks), flux-service compiles the active set as one module (cache by set-hash), add/remove = re-merge + silent upgrade.
3. **M5 — windowed materialization flux-side** (owner option A): `warmup`/`runWindow` module entries + interp twin + checkpoint ladder; **chart wiring stays TO BUILD** (design §7: `compute(cols)→full columns` contract must become window-aware — adjacent chart-engine project, benefits native indicators too).
4. **M3 — cost model + A13-ordering + interp slot-sharing** · **M4 — T2 e-graph go/no-go** (pinned lexical tie-break) · **T3 PARKED**.

## Conventions (carry forward)
Worktree `flux-lang` only; never edit game-draft for flux; no git stash; granular commits, own files only. Chat FR, docs EN (code comments follow the file's French style). Gates per commit: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test --experimental-strip-types flux/lang/*.test.mjs flux/display/*.test.mjs flux/pack/*.test.mjs` + `npx tsc --noEmit -p tsconfig.json` + `node scripts/check-layers.mjs`; Playwright flux specs when the browser path is touched. Adversarial reviews 2-CLEAN, sequential, `model: opus`, scratchpad OUTSIDE the repo, mutations git-restored, repo left clean. Any byte-affecting toolchain change bumps FLUXC_VERSION + FLUX_ABI (lockstep test enforces). Merge = owner GO; deploy = separate decision.

---

## UPDATE (même session) — M2a + M2b-1 DONE, both 2-CLEAN

- **M2a — `mergeDags` (inter-script CSE, pure lang)**: DONE, 2-CLEAN (3 passes, 2 LOW fixed:
  per-target nMax threaded + readonly-cast refactor). Co-active ≡ solo proven batch+LIVE,
  cross-script ring sharing (state 46→23), value-invariance under permutation, N_ACTIVE_MAX=16,
  §7.3 linearity proven (flat ns/node). Commits `d3d24092`…`f91310bb`.
- **M2b-1 — `compileMergedDagWasm` (per-script gated set compile)**: DONE, 2-CLEAN (5 passes;
  1 MED fixed: optimizeDag post-shape now threads target nMax/maxNodes — server delay × T1
  rule silently disarmed the optimizer with spurious optDiag; 2 LOW fixed: early sinks budget
  (>1024 = §7.3 degradation message, closes the validateMeta no-man's-land) + clamp killer
  test). Firewall proven: the widened 16384 bound NEVER leaks into single-script/pack paths.
  Commits `421f18f7`…`604a3f1a`. Gates at HEAD: flux **430/0** · tsc 0 · layers 422 ·
  Playwright 15/15.
- **M2b-2 — `acquireSet` (flux-service set wiring)**: DONE, 2-CLEAN (5 passes; fixes:
  stale-rev + IDB slice invariant [pass-1], mutualization key = host cols OBJECT via
  `tick {rev, cols}` on WasmRunner — the f32 host contract made any data.close key useless
  [pass-2 MED], doc/test hygiene [pass-3]). Explicit host-declared set API, canonical key,
  mem+IDB by `set|…|bucket|ABI` (slices validated to the merge invariant), per-member slice
  demux, ONE shared run per host tick (3 defs × real compute() f32 path = 1 run, proven
  bit-exact), settings guard, LIVE-of-set boundary documented (engine-core advances
  per-def). Commits `e670c8a5`…`550a772c`. Gates: flux **439/0** · tsc 0 · layers 422 ·
  Playwright 15/15. **THE WHOLE M2 BLOCK (inter-script CSE end-to-end) IS CLOSED.**
- **M5 — windowed materialization flux-side (owner option A)**: DONE, **2-CLEAN** (7 passes;
  fixes: OOB-guard + warmup-sentinel coverage locked by killer tests [pass-1], version
  references aligned to the owner '1' policy [pass-3], **the real MED: current() NaN'd a
  legitimately FULL buffer** — the warmup sentinel became cap+1, DISTINCT from
  writeIdx==cap-after-cap-writes; current() reads raw∈[1,cap] (pre-M5 contract restored)
  [pass-4], stale sentinel comments [pass-5]). Two counters in ONE header cell
  (barCount i32@0 = absolute state clock; writeIdx i32@4 = column write index): zero
  layout shift, snapshot/reset cover the window for free. Module entries warmup/beginWindow
  (loader allowlist widened, the 4 historical exports stay REQUIRED); interp twin
  makeLive(collectFrom). Proven: full-run ≡ warmup+window byte-exact (6 programs × 5 cuts,
  T1 motifs traversed), TITLE CASE history 4000 ≫ cap 500 in O(cap) memory, checkpoint
  MID-WINDOW, successive windows, full-buffer current(), **M5×M2 composition** (windows
  over a MERGED module: per-script slices byte-exact, beyond-cap included — pass-7).
  Golden `886a96b7…` (toolchain stays '1' per owner policy). Commits `60b54df4`…`1d6cc30e`.
  Gates: flux **448/0** · tsc 0 · layers 422 · Playwright 15/15. **Chart wiring stays TO
  BUILD (design §7)** — the flux capability awaits the window-aware chart engine.
- **OWNER DECISIONS (this session's end)**: `FLUXC_VERSION` stays **'1'** during the whole
  v1 construction (bump rule applies from the first PUBLISHED artifact — design §5) ·
  **MULTI-WORKER 1≡N (§7.3) PRIORITIZED**: enters the chantier AFTER M3 (cost model is its
  explicit prerequisite: scheduler granularity) and BEFORE M4. Cut: MW-0 (IR classification
  stateless/stateful/reduction + level-barrier scheduler + IN-PROCESS 1≡N harness — value
  invariance under randomized assignment needs no threads) → MW-1 (per-worker A13 arenas)
  → MW-2 (real substrate: workers+SAB+Atomics, provable in node worker_threads without
  COOP/COEP) → MW-3 (adversarial replayable stress + §7.3 aggregate budget/degradation).
  Work-stealing = MW-4 on BENCH evidence (architecture keeps the assignment policy
  swappable; barrier ships v1). ⚠ Browser activation needs COOP/COEP headers (owner infra
  decision — full audit of the chart page's third-party resources due at MW-2; without
  crossOriginIsolated the chart falls back to N=1 automatically).
- **M3 — cost model + A13 emitter wiring + liveness ordering: DONE, 2-CLEAN** (5 passes;
  design §9). (a) `flux/lang/cost.ts` — static table calibrated on the REAL wasm engine
  (`scripts/flux-cost-bench.mjs`, chain-differential, frozen with provenance; 1 cu ≡
  f64.add = 0.22 ns darwin/arm64): transcendentals/% are det-math host calls (log 90,
  exp 143, fmod 73 cu), wma/highest/lowest TRULY O(p)/bar (slope 3.9-7.4 cu/p),
  ema/rsi/stdev O(1) amortized; costOfNode TOTAL — the totality family was closed over
  passes 1-3 (forged op/bin → UNKNOWN; NaN/±Inf period; finite-overflow ≥4.6e307 →
  len clamped [0, N_MAX]). **KNOWN LIMIT (pass-4, judged acceptable)**: on a SERVER
  target (nMax 100k) a slope-kernel period 20k-100k saturates at k.b·N_MAX (~74k cu,
  up to ~90% under-estimate) — relative ordering vs element ops (what scheduler/HUD
  need) is preserved; widening the API for a second-order bias was declined.
  (b) M3b-1: the A13 plan is WIRED into the emitter (`locOf = 7+slotOf[id]`, plan
  recomputed in-emitter, `verifyA13Plan` refuses violated plans BEFORE emission —
  ownership simulation incl. paramDeps; 60-link chain ⇒ ≤12 locals, proven on WAT;
  golden byte-identical, the sealed program is too small to reuse slots).
  (c) M3b-2: `orderForLiveness` — release-driven greedy (lazy max-heap, tie-break
  ascending original id), never-worse STRICT, sinks never reordered, input relative
  order preserved (param-cell invariant); wired in BOTH optimizeDag paths (zero-hit
  and post-sweep, hit `~order`); comb 16→7 slots. Adversarial fuzz: 200k dags pass-1 +
  5000 pass-4, zero bit-divergence/topo/never-worse/input-order violations, greedy ==
  brute-force optimum on combs. M3c interp slot-sharing REJECTED with analysis (§9.1).
  Discoveries recorded: post-compile pack param cells now carry the program DEFAULTS
  (owner deferred-audit fix — was: last gate-sweep combo residue, an API trap);
  cost-model len clamps [0,N_MAX] while planMemory must NOT clamp (sizes the real
  ring) — deviation named in §9.1. Commits `af34b709`…`9f755ac2` (8).
  Gates: flux **468/0** · tsc 0 · layers 423 · Playwright 15/15.
- **MW-0 — scheduler + in-process 1≡N harness: DONE, 2-CLEAN** (3 passes; design §10).
  `flux/lang/scheduler.ts`: `classifyNode` (lang §7.3 contract — coherence TESTED
  against stateCellsOf, forged→stateful conservative, 'reduction' reserved);
  `partitionTasks` — connected components of the MERGED dag with the **LEAF-CUT**
  (pass-1 MED: duplicable stateless leaves src/const/input are CSE-shared by EVERY
  script — unioning through them glued 16 independent indicators into ONE task, zero
  parallelism; leaves re-materialize per task via sweepDag byte-identically, shared
  INTERNAL nodes — real work, state cells — always glue; sinks bind their non-leaf
  deps; TOTAL — malformed dags return [] instead of the infinite parent-cycle loop,
  pass-1 MED #2); `planSchedule` — LPT Graham, deterministic, PROVABLE bounds only
  (own pre-review finding: makespan ≤ 4/3·LB was theoretically FALSE — ratio reaches
  3N/(2N+1) on K≡1 mod N equal tasks; replaced by total/N+maxCost + (4/3−1/3N)·OPT
  vs exact brute force). THE HARNESS: merged-mono ≡ tasks-per-component byte-exact
  under seeded adversarial orders × N∈{1..15}, seeds JOURNALED in every assert;
  a knob SHARED by 2 disjoint cones is DUPLICATED by the leaf-cut into ≥2 tasks and
  overrides must hit ALL copies (pass-2 NIT hardened — the product motif for MW-2's
  demux). Fuzz: 1352 merged sets × odd N, zero divergence. Commits
  `224b707c`…`1c49e8ca` (5). Gates: flux **478/0** · tsc 0 · layers 424 · PW 15/15.
- **MW-1 — per-worker InstancePool: DONE, 2-CLEAN** (2 passes; design §10.4). Pure
  POLICY layer (`flux/lang/pool.ts`): opaque handles, the pool DECIDES (who lives
  where, who leaves) and returns what the caller must dispose — zero effects, zero
  clock (LRU epoch = logical access counter). Sticky task→worker affinity (module
  STATE lives in its worker; changed plans never migrate implicitly, `drop()` frees
  affinity even without a logged entry). Deterministic total eviction order:
  priority ASC (host-supplied, never data-dependent) → logical-LRU → lexicographic
  key; per-worker AND aggregate budgets; entry bigger than budget = clean reject
  (caller runs disposable). CALLER CONTRACTS engraved (pass-1): setParams REQUIRED
  on EVERY hit (reset PRESERVES param cells — the M3 sweep-residue motif at pool
  scale, proven on the PACK path: hit+reset without setParams ≡ residue p=5, NOT
  the default); never reset a live-continuation handle (MW-2 scheduler contract);
  key is caller-owned (collision = documented silent replace); footprint ≤ 0/NaN
  REJECTED no-store (was: 100k invisible zombies outside budgets). Proven:
  property-based vs naive model (3×8000 + reviewer 5×5000 ops, exact parity incl.
  evictions/replaced/rejected), mutations MUT1-4 + F1/F2 reverts all killed,
  integration hit+reset≡fresh byte-exact + live continuation via sticky affinity ≡
  continuous witness. Commits `011a8b2d`+`79d704f6`. Gates: flux **484/0** · tsc 0
  · layers 425 · PW 15/15.
- **COOP/COEP AUDIT (owner deliverable, done)** — `chart.html` is ALREADY
  cross-origin-isolation-ready: its CSP is `script-src 'self'` (zero third-party
  scripts), `font-src 'self'` (self-hosted fonts), `frame-src 'self'` (zero
  third-party iframes), `style-src 'self' 'unsafe-inline'`; the ONLY external
  origins are `connect-src` entries (Supabase + Binance/OKX/Coinbase REST+WSS) —
  COEP does NOT constrain fetch/XHR/WebSocket, only no-cors EMBEDDED resources.
  Setting `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy:
  require-corp` on chart.html breaks NOTHING identifiable today. Residual watch:
  `img-src` allows `https:` but no external img exists in the page (re-check if JS
  ever injects one). CRITICAL: headers must be set PER-PAGE — index.html embeds
  YouTube/Discord/Clarity and must NOT receive COEP. Infra question for owner:
  can xmit set per-path response headers? (fallback: the proven coi-serviceworker
  pattern). Without headers the chart falls back to N=1 automatically.
- **MW-2 — real substrate worker_threads+SAB+Atomics: DONE, 2-CLEAN** (3 passes;
  design §10.4). `mw-worker.ts` (node-only entry: attachCompiledFlux — THE same
  runtime —, direct SAB column views [bitCopy is BigUint64Array, NaN payloads
  bit-exact], reset→setParams(message knobs: PACK path)→run, sink columns returned
  by zero-copy TRANSFER, Atomics ONLY on {claimed,done}); `workers.ts` (spawnFleet
  with DYNAMIC node:worker_threads import — module stays browser-loadable; runBatch
  driven by the LPT plan; ONE batch at a time GUARDED + batch epoch in every
  run/done message [pass-1 HIGH: two in-flight batches crossed their dones —
  deterministic silent corruption]; per-worker error/exit handlers + dispose()
  rejects the in-flight batch [pass-1 HIGH: dead worker or dispose hung forever];
  runBatch after dispose rejects [pass-2 MED: postMessage on terminated workers is
  silently ignored — eternal hang]; unique-taskId + finite-assignment preconditions
  [LOW]). THE SAME 1≡N harness on REAL threads: merged-mono ≡ fleet byte-exact ×
  N ∈ {1..8} × seeded jitter; knobs on the PRODUCT path (const-compile per task,
  leaf-cut duplicates all set) AND the PACK path (setParams in-worker ≡ witness);
  teardown matrix complete (concurrent/dispose-mid-batch/post-dispose/double-
  dispose — never a hang, all named rejects, mutation re-hangs). PROCESS incident
  (own): commit 6f6c9df7 went out with a red test (grep pipe masked the exit code)
  — fixed next commit; lesson: capture the real exit, never trust the pipe.
  Commits `792cb5a8`…`ae137c1b` (5). Gates: flux **489/0 exit 0** · tsc 0 ·
  layers 427 · PW 15/15. NOTE: reviewer's "atr/roc/dema fail mergeDags" =
  NON-issue (those builtins are outside the P1 slice — lowerToDag refuses them
  cleanly with dag:null; mergeDags totality degraded a forged null properly).
- **MW-3 — resilience + aggregate budget: DONE, 2-CLEAN** (2 passes; design §10.4 +
  lang §7.3 budget clause). `killWorker(i)` self-healing; `runBatch {retries}` —
  ONLY a worker crash replays (task purity makes the full-batch replay
  byte-identical by construction; task/contract errors are deterministic, never
  replayed); maintenance MUTEX serializing respawn/kill/dispose + TARGETED respawn
  (threadId −1) — two concurrent respawns of one slot leaked an ORPHAN worker (the
  first 7-min hang, mechanically explained); protocol hardened: DUPLICATE done
  (double pending-decrement = premature settle) and UNKNOWN done ignored —
  reviewer proved both load-bearing (18/18 corrupted runs without the guards).
  **THE 50% DEADLOCK, traced**: terminate() of a worker still LOADING its module
  (10-60 ms window) exits code 0 — the `code!==0` filter left the batch pending
  FOREVER; ANY exit during a batch is abnormal (fleet workers never self-exit;
  dispose settles "disposée" BEFORE its terminates) ⇒ filter removed; adversarial
  loop 20/20 + 3 consecutive --test runs + reviewer 2-kills×retries:3 escalation
  all stable. `degradeToBudget` (PURE policy): above the aggregate budget,
  low-priority tasks are DEFERRED (never killed) in the TOTAL order prio ASC /
  cost DESC / index; zero-cost tasks never deferred; reviewer proved permutation-
  covariance + strong priority-monotonicity on 5000 cases vs an independent
  oracle. Priority scales MW-3×MW-1 judged COHERENT by contract (both host-
  sourced, priority-first, never data-dependent; orthogonal secondary keys).
  MW×M5 windowed tasks in the worker protocol = chart wiring §7 by design, not a
  gap. Commits `efdc172f` (+`test:flux` canonical script at closure — the
  shallow-glob count confusion and the masked-exit incident both die at the
  root). Gates: flux **492/0 exit 0** · tsc 0 · layers 427 · PW 15/15.
- **THE OWNER-PRIORITIZED MULTI-WORKER PROGRAM (MW-0..3) IS COMPLETE.**
- **M4-evidence — e-graph NO-GO: DONE, 2-CLEAN** (3 passes; design §6 M4). The
  no-go is a THEOREM guarded by a permanent test, in TWO independent legs:
  (A) the T1 table is orthogonal left-linear ⇒ confluent (Rosen) + ZERO generative
  rules ⇒ an e-graph explores the same space (the byte-exact law forbids the
  generative classes where saturation shines); (B) the ONE extraction-divergent
  class (lone sma vs sum÷p — M3a statically prefers sma at large p: 51.7 vs 57.2
  cu at p=300) is a PHANTOM: the emitter lowers both to the same k_slide+div (the
  sma form even carries an extra NaN-guard, +26 bytes — extraction would gain
  nothing, bench ratio 0.992, output byte-identical over 50k bars).
  `opt-confluence.test.mjs` (3 permanent tests): orthogonality probe with FRESH
  sentinel ids (a future overlapping rule that commits via non-null return or
  throw FAILS it → no-go auto-INVALIDATED, reopen §6 M4 with saturation +
  M3a-extraction + pinned lexical tie-break §7.4); empirical confluence in STRICT
  equality (a divergence EITHER way is a confluence bug); cascade depth ≤ 3.
  Reviewer corrections absorbed: the first draft's "unique normal form ⇒ nothing
  better" inference was WRONG under M3a (pass-1 MED — the phantom is real and now
  documented so nobody re-derives it). Commits `a0cb60a0`…`cc912cda` (3).
- **THE OPTIMIZER CHANTIER §7.1 IS COMPLETE**: M0 (engine+guard-rail) · M1 (T1
  rules) · M2a/M2b-1/M2b-2 (inter-script CSE + service sets) · M5 (windowed
  materialization, owner option A) · M3 (cost model + A13 wiring + ordering) ·
  MW-0..3 (the owner-prioritized multi-worker 1≡N program) · M4 (no-go proven &
  guarded) — ALL 2-CLEAN. T3 `@fast` PARKED (owner; reopen conditions in §6).
  Work-stealing = MW-4 on bench evidence of real worker idleness. Chart wiring of
  M5 = adjacent project (§7). Browser Web-Worker port = service wiring, behind
  crossOriginIsolated (automatic N=1 fallback); COOP/COEP audit DELIVERED and
  xmit per-path headers CONFIRMED SUPPORTED (xmit.json `headers: [{name, value,
  on: regex}]`); the 2 header lines go in WITH that wiring. **MERGE to game-draft
  = owner GO (never done during the chantier, per rule); deploy = separate owner
  decision.** Canonical gate: `npm run test:flux` (495/0) + tsc + lint:layers
  (427) + Playwright flux (15/15).
  Then M4 (e-graph go/no-go — likely NO-GO: the byte-exact law forbids the
  high-interaction rules where saturation shines; the evidence bench is small, the
  full build only on GO). T3 stays PARKED.
