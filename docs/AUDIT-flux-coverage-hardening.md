# Flux compiler — test-coverage deep audit (synthesis)

Branch: wyckoff-game-draft @ fd01216c2 (clone m0trading-retrofit, ff'd 203 commits past retrofit merge).
Baseline: test:flux 848 tests (845 pass, 3 skip RUN_SLOW, 0 fail). Coverage src/flux: **98.44% line / 95.09% branch / 95.88% func**.
Core path parse→infer→dag→opt→interp→wasm 99–100% line, 96–99% branch. Gaps at edges.

Assurance stack (multi-anchored, strong):
- numpy f64 golden vectors: 83 series (gen-golden.py seed 42, 1000 candles w/ spike/crash/flat/near-zero)
- independent Rust f32 oracle (main.rs, ~95 indicators) — cross-language ground truth
- flux byte-oracle 663 cases vs pristine
- 4-engine lawkit (runFluxOn/runRawOn/runLiveOn/runWasmOn + assertRawColBytes) + scale/causality laws
- NO mutation-testing framework (bite = manual/narrative during 2-CLEAN rounds)

## CROSS-CUTTING (verified by me)
- X1 [HIGH] interp-live.ts 70% funcs: ~12 advanced kernel live-Steppers (supertrend, alma/hammingMa=winw, stderr, klinger=kvf, streak, percentrank, fisherv, iirhalf, mcginley, kama=emadaptive, psar, kdj) byte-checked in BATCH but their live step() never exercised in default suite. Real-time render path under-proven.
- X2 [MED] CI runs `npm run check` WITHOUT RUN_SLOW (ci.yml:43). Grammar 0-conflict + stale-artifact freshness gate (parse-gate.ts) + 3 vol tests only at predeploy, not per-PR.
- X3 [MED] Flux browser e2e specs (flux-browser-compile/flux-coi*/chart-flux-*) NOT in CI (only 2 chart-golden specs run). Whole browser path (real workers, COI, browser wasm) unguarded in CI.
- X4 [HIGH-meta] Mutation adequacy not mechanized: no stryker/custom mutant runner. Suite's fault-detection power asserted by process, not measured.
- 29 kernels in KERNELS (dag.ts:320-418). Catalog: ema smma sma wma cci rsi stdev sum change highest aroonup aroondown kdjs supertrend psar alma hammingMa mcginleyDynamic stderr kvf streak percentrank fisherv iirhalf emadaptive lowest cum macd bollinger.

## CLUSTER A — FRONT-END (parse/infer/kinds) [agent done]
- G1 [HIGH] Builtin sig table (133) enumerated ONLY for over-arity (asserts generic Err*, not exact) + totality (doesNotThrow). Under-arity NOT asserted per builtin; wrong-kind rejection NOT asserted per builtin; exact-arity positive only ~25 by hand. Mutating any single builtin's kind/alpha/cap/litNat check to 'any' → suite stays GREEN. infer.test.mjs:647-672. FIX: full matrix per builtin {required-1→ErrArg, wrong-kind-per-typed-position→exact code, exact-arity→diagnostics==[]}, generator reads sig.params.
- G2 [MED] 0-conflict gate (parse-gate buildFluxParserFromSource) + freshness gate slowTest-gated (parser.test.mjs:26,600). Empirically `skipped 2` w/o RUN_SLOW. Prod parser = pre-generated flux-parser.js; hand-edit of flux.grammar w/o build:flux-parser → all fast tests GREEN while grammar/artifact diverge; new LR conflict invisible till predeploy. FIX: fast grammar-hash staleness guard (~0ms) on normal loop.
- G3 [LOW-MED] WarnLossy: 4 sites. LIVE+asserted: ctorCall infer.ts:1508, with:1062 (infer.test.mjs:625-640). DEAD (unreachable under current table — no kind:QUANTITY param exists): applySig:1632, checkAgainst:845. Prior audit "applySig covered" REFUTED. Comments infer.ts:1505-1507/1061 cite applySig as working exemplar — inaccurate. FIX: delete dead branches+fix comments, OR pin unreachable w/ note.
- G4 [MED] match w/ record-destructuring pattern untested e2e (ast.ts:841-842 lowering, infer.ts:1727-1728 infer). All match tests use ctor/nullary/wildcard. FIX: corpus+AST golden + infer assert for `match x { {a,b}->... }`.
- G5 [HIGH] Parser REJECT surface = 7 files, asserts only errors.length>0. Hostile fuzzer parser.test.mjs:512-547 (240 inputs) asserts ONLY doesNotThrow (:542), never rejection → over-permissive parser (silently accepts garbage) passes every fast test. FIX: enumerate malformed classes as reject fixtures w/ exact span; split fuzzer known-invalid cases → assert reject.
- G6 [MED] 8 reachable checker edges, concrete inputs given: ctor arity mismatch (1499-1500), destructure absent field (764), foreign ctor arm w/ payload (1723-1724), cyclic type alias (509-510), vec annotation len>Nmax/frac (494-495), forward-ref nested record (533-536,540-544), error-node kind annot (484), on-cond brace form (642).
- G7 [MED] addClass/mulClass dimensional algebra example-based not matrix (kinds.test.mjs:98). Fallthroughs kinds.ts:483,529 defensive/unreachable. FIX: role-degradation matrix (slope*angle, barspan+barindex).
- G8 [MED-HIGH] Fuzzers never assert interp-vs-wasm byte-parity on RANDOM programs (only totality + optimizer O0-diff, grammar-fuzz.test.mjs:350). Byte oracle runs only on curated programs. FIX: fuzzed program → interp≡wasm byte-parity.
- Defensive/unreachable (low value): ast.ts:401,472,652,725,733-735,922-927; infer.ts:755,1773-1783; kinds.ts:483,529,675; tokens.ts:324.
- Bugs: none functional. Doc inaccuracy (G3). Design obs: α-position (sma/ema alpha) erases dimension SILENTLY by design (no WarnLossy) — worth a pinning test.

## CLUSTER E — CONCURRENCY/FLEET [agent done]
Theme: node real-thread fleet (workers.test.mjs) lacks a WorkerCtor injection seam (browser HAS it) → hostile-data, protocol-guards, self-heal all proven only on browser MOCK or by twin-symmetry.
- E1 [HIGH] Real-thread node fleet tested ONLY on benign mkData. The one test crossing real worker_threads+SAB+Atomics+ArrayBuffer-transfer runs no hostile classes. Byte-exact NaN/±Inf payload preservation through real cross-thread transfer (mw-core.ts:83-86) UNTESTED. Browser hostile matrix (mw-fleet-browser.test.mjs:256) is same-process mock (no real clone/transfer). FIX: mirror hostile matrix N∈{1,2,4}×{holes/NaN,±Inf,plateau,singular n∈{1,2,3}} on spawnFleet + direct results(N)≡results(1) law + ULP-flip bite.
- E2 [HIGH] onDone mis-route + node protocol guards (workers.ts:121 stale batchId / :122 unknown-dup / :126 misroute) mutation-uncatchable — proven only in browser twin (mw-fleet-browser.test.mjs:183). Node = dead branches (no forge seam). Bulk of 83.13% branch gap. FIX: add WorkerCtor seam to spawnFleet (symmetry w/ browser SpawnBrowserOpts.WorkerCtor) + port mkHive forging tests (misroute/stale/dup/unknown/garbage) to real threads.
- E3 [MED] Retry self-heal respawn workers.ts:191-193 (0% line) never runs — every retry test pre-heals via killWorker so respawnDeadLocked finds nothing. no-op mutation green. MW-3 contract unproven. FIX: inject un-solicited worker exit (slot threadId===-1 not replaced) + runBatch{retries:1} + assert byte replay + resilience().respawns incremented from this path.
- E4 [MED] Browser killWorker respawn-failure catch mw-fleet-browser.ts:252-254 (0% line) untested (only timeout-path poison tested). FIX: killWorker on fleet whose WorkerCtor throws on 2nd construction → assert /flotte morte/ + subsequent runBatch rejects broken.
- E5 [MED] Browser worker-entry core-load-failure degradation mw-worker-browser.ts:27-32 (0% line) untested — import().catch → done{error} → drain. Regression → hang. FIX: stub dynamic import to reject once, assert done{error:'cœur MW indisponible'} + buffered msg drained.
- E6 [LOW] Node worker-entry non-'run' guard mw-worker.ts:18 + :15 !port throw untested (browser twin tests it).
- E7 [LOW] mw-core.ts:81 valid-compile-but-run-fails branch (all corruption tests fail at ATTACH not run); :79 empty non-null knobs []. Defensive.
- E8 [LOW, loud-fail] Timing residual: >50ms main-thread stall window in kill/dispose-in-flight tests (workers.test.mjs:256-257/308-309/320-323) → timeout not silent inversion. Optional: RUN_SLOW-gated higher busy-wait cap or re-poll progress() before kill/dispose.
- Minor: task submission-order invariance (vs completion-order) untested both twins. Low value (out.sort by taskId).
- pool.ts saturated (33k-op property model). No actionable gap.

## CLUSTER F — DISPLAY/SERVICE + E2E [agent done]
- F1 [HIGH] flux-compiler-worker.ts ENTIRE file 0 unit coverage (no *.test.mjs imports it; body guarded by `typeof self`). .catch() transient-degradation branch (:39-47, impl/binaryen import fails → {ok:false,transient:true}+drain) UNTESTED ANYWHERE (not even e2e — binaryen always loads). Happy path only via Playwright _dist desktop-chromium, unmeasured. FIX: unit-drive by setting globalThis.self={onmessage,postMessage:capture} before dynamic import; invoke onmessage before/after impl promise settles (single + partition transfer lists); catch path needs rejecting loader shim OR extract buffer/drain state machine into injectable load() factory.
- F2 [HIGH, trivial fix] fleet-probe.ts probeFleetCapability 50% branch, NO dedicated test, RETURN VALUE never asserted anywhere. Prod §10.5 fleet-activation gate. Mutant Math.min(8→16), hc>1→hc>=1, drop clamp all survive. Only touched incidentally (node happens to have hardwareConcurrency=10, crossOriginIsolated=undefined). FIX: enumeration matrix stub globalThis.crossOriginIsolated∈{true,false,undefined} × navigator.hardwareConcurrency∈{undefined,1,2,9,16} → assert exact {enabled,workers}; restore globals.
- F3 [MED-HIGH] flux-service.ts:1251-1252 kickFleetRun recomposeFleet→null → fleetFallbacks++ on FORGED run-result (wrong-arity columns, no throw) UNTESTED (existing tests corrupt compile response or reject via hangOnce, never a runBatch that RESOLVES with garbage). Last defense vs worker demuxing garbage into chart. FIX: mkHive whose runBatch resolves with tampered column → assert fleetFallbacks++, fleetServes===0, mono serves byte-exact.
- F4 [MED] flux-service.ts:622-628 ensureFleet catch: spawnFleetBrowser throws → fleetBroken=true (session-permanent) UNTESTED (grep fleetBroken *.test.mjs=∅). FIX: fleet WorkerCtor that throws → assert fleetFallbacks, no throw, no respawn on 2nd tick (latched).
- F5 [MED] flux-chart-wiring.ts internalOf prod seam (:51 listInstances, :89 invalidate — the REAL createChart api path) unproven in unit (all unit tests use fakes w/ duck-first branch :50/:88); 0 mutant-bites; **REAL-TIMER FLAKE flux-chart-wiring.test.mjs:126-146** (20+20ms gaps vs 50ms debounce, asserts calls.length===0 → ≥50ms stall fires sync timer early → length===1 flake; rest of file correctly uses debounceMs:0+flushMicrotasks). FIX: t.mock.timers or poll-until-settled; add internalOf-only stub; proven-bite invalidate-before-resize ordering.
- F6 [MED] flux-panel.ts:114-115 onInput rAF live-debounce ("re-vérifie à la frappe" headline contract) 0 unit coverage (tests call check() directly, never dispatch input event); :150-176 window.FluxPanel dialog IIFE (ensure/open/close/backdrop/Escape/focus-restore) entire IIFE unit-uncovered (guard typeof document false at import time); 0 mutant-bites; mkEnv:21-23 overwrites globalThis.window/document/rAF with NO afterEach restore (fragile, only node per-file isolation saves it). FIX: dispatch input event + flush rAF; set globalThis.document before import + drive dialog in jsdom; add afterEach restore.
- F7 [MED-LOW] flux-service.ts: 1011-1012 SET-IDB rehydration accept-body happy path untested (only reject tested); 791-795/1051-1055 safeAttach→{ok:false} deterministic failed (module compiles but validateMeta rejects) untested (existing pass-4 fails earlier at wm===null); 1099-1104 kickPart {ok:false} transient-vs-failed; 1343 stateWidth() null path.
- F8 [LOW] flux-compile-impl.ts:105-106 handleCompile single-source lower-failure ?? fallback; indicator.ts:406-407 barcolor paneLabel with knobs. Defensive.
- E2E MAP — PROVEN: browser-worker binaryen compile+gate I7 (flux-browser-compile.spec:60), COI=SAB (flux-coi.spec:28), real fleet 1≡N byte-exact real workers+SAB (flux-coi-fleet.spec:150), fleet activation push+repaint fleetServes>0 byte-exact (flux-coi-activation.spec:183)+no-headers fallback, windowed live wasm→SVG 12k bars follows pan (chart-flux-windowed), source→def→SVG≡native RSI via INTERP (chart-flux-indicator:134). UNPROVEN: both workers' catch-degradation (never fault-injected); COI-true-but-Worker-spawn-blocked→fleetBroken (neither unit nor e2e); fleet run-result integrity forge; NO single e2e proves source→browser-worker-wasm-MODULE→SVG-render in ONE chain (module render proven only as DATA/columns not SVG). e2e requires npm run build, desktop-chromium only, NOT in CI (X3), unmeasured.
- No functional bugs. Code exceptionally defensive — gaps are missing PROOFS not missing correctness. One quality regression: real-timer flake F5.

## CLUSTER B — MIDDLE-END (dag/opt/cost/scheduler) [agent done]
Leads: #1 classifyNode/record REFUTED (now closed over full 16-tag DagOp union scheduler.test.mjs:78-121, record locked 'stateful' w/ documented asymmetry — NOT a gap). #2 opt semantics-preserving LARGELY COVERED (interp(O0)≡interp(opt) byte batch+live hostile opt-corpus:77-116, per-rule laws+mutants, confluence, termination). #4 CSE/DCE COVERED (CSE +1-node matrix+no-CSE mutant+idempotence; DCE dead-bind matrix; dead-plot elim proven byte-level metamorphic:134-152 bitten).
- B1 [HIGH] Cost table (cost.ts:38-113) ZERO mutation bite vs value drift. ~30 "frozen" calibration constants protected only by RELATIVE (bin:/>bin:* :147) or SELF-REFERENTIAL (c==a+b·p reads the table it checks :96) assertions. Fat-finger preserving orderings (cmp 32.6→3.26, ema.a 6.4→64) passes ALL tests + emitted-byte goldens (cost never enters codegen). Header says "FIGÉE relire le diff" = relies on human review NOT a test. Feeds fleet-dispatch THRESHOLD_CU, LPT, budget degrade → silent scheduling degradation. FIX: assert.deepEqual({OP_COST,KERNEL_COST,SRC_COST,UNKNOWN_KERNEL_COST,SINK_COLUMN_COST}, GOLDEN).
- B2 [MED, owner-decision] cost.ts:162 costOfNode Math.min(N_MAX,len) uses BROWSER N_MAX(10000) unconditionally, no target awareness. Legal server kernel input(50000,1..80000)→wma costed a+b·10000 not a+b·80000 → up to ~8-10× slope under-estimate. Untested (:182 only forged huge periods where clamp is correct). Blast radius = scheduler/fleet routing quality NOT correctness. Confirm intent w/ owner then test or thread nMax into costOfNode.
- B3 [MED] Opt-preservation differential SINGLE-SEED not hostile matrix (opt-corpus:78 mkHostile(280) one seed; opt-rules:39 one mkData/test). Random NaN/±Inf but never deterministic na-prefix/monotone/alternating (lawkit:29 uses normal magnitudes). Rule depending on structural pattern would slip. FIX: parameterize assertO0EquivOpt over hostileDatasets()+monotone+alternating+na-prefix generators.
- B4 [MED-LOW] cost.ts:131 + lenOf branches 124/127/129/130: kernel paramDeps[0] neither const nor input (synthesized/forged compute node) → len=0. Totality belt, file promises §7.3/M4 totality. FIX: forge {op:'kernel',id:'wma',paramDeps:[<bin node>]} assert costOfNode==k.a.
- B5 [LOW] scheduler.ts:182 non-finite PRIORITY in degradeToBudget untested (costs get NaN path :514, priorities always finite). FIX: degradeToBudget([5,5],[NaN,1],4).
- B6 [LOW, honesty] Dead/unreachable belts no bite: opt.ts:739-740 mergeDags catch (budget below rebuild ceiling, can't throw); dag.ts:2583 colorCtor null return DEAD (caller guards COLOR_NUM_CTORS, handles every key); dag.ts lowering belts 702-703/2387-2388/2398-2399/2416-2418/2456-2457/2754-2755 all infer/parse-gated anti-drift (never lowerToDag in prod w/o gate). Either white-box direct-lowerToDag tests or annotate provably-unreachable.
- dag-validate.ts:37/47 sub-branch disjuncts not independently exercised (low). limits.ts:63 implicitLenHi lo-ceiling belt — verify forged lo>formula case in locks.test.mjs else untested belt.
- NO correctness bugs. Only owner decision = B2 clamp.

## CLUSTER D — PRESENTATION/COLOR + PACK [agent done]
NO fail-OPEN found — firewall sound. Gaps = untested fail-closed branches, wrong-layer mutation witness, oracle hole, hardening asymmetry. Leads: a11y CLOSED (present.test.mjs:264 exact FR/kind+5-way bite); manifest round-trip CLOSED + field×mutation complete for named sub-fields.
- D1 [HIGH-SEC] loader.ts:52-53 WebAssembly.Module compile guard REACHABLE but UNTESTED. parseMemoryLimits validates only magic/section-IDs/memory-section NOT section CONTENTS. Hostile pack: valid memory + allowlisted-but-CORRUPT code section (id10) passes byte-parse+SECTION_ALLOW, rejected ONLY by new WebAssembly.Module() throw (:53). MATRICE test loader.test.mjs:177 claims "chaque violation rejetée" but EVERY case dies at parseMemoryLimits BEFORE compile — compile guard (only defense vs corrupt section CONTENTS) never exercised. Mutant neutering try-compile survives. FIX: matrix case valid memory + garbage code section → assert /module invalide/.
- D2 [MED-SEC] meta.json NOT schema-closed on browser openFluxPack path (manifest closed this via MANIFEST_KEYS = audit NEW-4). meta gets recanon+__proto__reject+consistency only, no closed key-set. openFluxPack(meta+{evilExtra})→ok:true, evilExtra survives to consumer (mod.meta.evilExtra). verifyPack rejects but that's node/worker path NOT default browser load. No test probes meta extra-keys on openFluxPack. FIX: META_KEYS allowlist mirroring manifest OR test pinning intentional asymmetry (currently silently unspecified).
- D3 [MED] verify.ts:85 meta-compare stateBytes/paramCells forges caught by WRONG layer. writer.test.mjs:757 3 forges → 3 layers: stateBytes→openFluxPack:124, paramCells→attachCompiledFlux, colOffsets→verify.ts:85. Test asserts only v.ok===false. verify.ts:85 genuinely proven ONLY by colOffsets; mutation to :85 survives stateBytes+paramCells. FIX: assert each forge's message (verify=/méta forgée/); forge stateBytes in meta AND manifest consistently so openFluxPack:124 passes → reaches verify.
- D4 [MED-SEC] parseMemoryLimits LEB128 fuzzed at 1 of 5 read-sites. Matrix has ONE case hitting count read (:161). Truncation/overflow for section-size(:156), flags(:163), min(:164), max(:166) UNCOVERED. FIX: matrix cases raw(5,0x80) size, raw(5,3,1,0x80) flags, raw(5,3,1,1,0x80) min, raw(5,4,1,1,1,0x80) max.
- D5 [MED-SEC] zip.ts READ-path anti-traversal/dup proven WRITE-side only. :166 traversal/non-canonical + :167 duplicate demonstrated only via zipStore throw (pack.test.mjs:45). No raw-ZIP w/ ../evil/NFC/dup CD names asserting unzip rejects. Also :178 cumulative sum>maxTotal, :148 CD truncated untested. FIX: hand-assemble ZIP bytes traversal+dup → assert unzip {ok:false} /traversal//dupliqué/.
- D6 [MED-ORACLE] color-value lighten/darken/adjustL NO absolute byte oracle. lighten(c,a)≡darken(c,-a) is TAUTOLOGY (both eval adjustL). color.test.mjs DAG-vs-color-value CIRCULAR (same oracle). oklabMix IS anchored (2 abs pins :91-92). Mutant in adjustL (wrong sRGB gamma / L+=0.9·dL) survives. FIX: pin ≥2 absolute lighten(up,0.2)/darken(down,0.3) u32 hand-verified vs reference OKLab.
- D7 [LOW] verify.ts:64-66 optDiag firewall branch UN-mutatable (verifyPack accepts no bailout hook; twin writer.ts:114 IS proven via _optRules/LIAR). FIX: thread _optRules hook OR document unreachable.
- D8 [LOW] Untested fail-closed: loader.ts:84 manifest absent, :114 meta non-UTF-8, :71 passthrough; verify.ts:44 non-UTF-8 main.flux, :59-60 recompile-throws/not-ok.
- D9 [LOW] manifest.ts:32 jcs type-throw untested + jcs([undefined]) throws vs object filters undefined (:26 vs :29 asymmetry).
- D10 [LOW] color-value 93.33%F = rgba/hsla literal-arg const-fold arrows uncovered (hsla only reachable via arrow); validateManifest missing top-level structural mutations (non-object :98, license/wasmHash MISSING vs invalid, presentation not-array); writer.ts:69-70 paramSchemaOf infinite-bound :null sides.

## CLUSTER C — BACK-END/SEMANTICS (interp/interp-live/wasm) [agent done] ★ crown jewel
- C1 [CRITICAL — mutation adequacy] interp-live.ts: 10 stateful kernel steppers have ZERO executed lines (scoped 64.77% func, full-suite 70.45%). = mathematical proof of zero mutation adequacy. All byte-CORRECT today (agent ran interp≡live≡wasm on 11 hostile classes × singular periods, 0 divergences). The 10: ComposedSupertrend(superTrend), WinwStep(alma/hammingMa), StreakStep+PercentrankStep(connorsRsi), FishervStep+IirhalfStep(fisher), McginleyStep(mcginleyDynamic), EmadaptiveStep(kama), PsarStep(parabolicSar), KdjsStep(kdj). SMOKING GUN: live≡batch differential only in metamorphic.test.mjs CORPUS(:25-36 ema/rsi/macd/bollinger/adx/highest/lowest/atr/stdev)+PERIODIC(:106-111 sma/ema/wma... periods{1,2,3}) — NONE of the 10. WASM re-validated vs interp EVERY compile via buildGateCorpus(wasm.ts:2647)+wasm-window PROGRAMS(:100-110 has all 10). They added dedicated 3-engine fixtures for klinger/stderr ("leçon klinger" wasm.test.mjs:1396,:1427) — KNEW live leg needed per-kernel — but skipped these 10. Several state-heavy (PsarStep=8-cell Wilder w/ i-2 sentinels, ComposedSupertrend=3-series flip, McginleyStep=feedback-denom overflow guard). Regression fence not bug hunt. FIX: build live leg into wasm-window.test.mjs:113 M5 loop (already iterates PROGRAMS for wasm — also makeLive(dag)+advance+assertRawColBytes vs runDag). srcs: superTrend(10,3), alma(close,9)/alma(close,1), hammingMa(close,9), connorsRsi(close,3,2,100), fisher(14), mcginleyDynamic(close,14)/p=1, kama(close,10), parabolicSar(), kdj(9,3,3) × {walk,holes,plateau}+hostile.
- C2 [REAL BUG — interp≢live] ★ONLY functional bug in whole audit★ interp.ts null-protos BOTH MATH1(:89)+MATH2(:90) (revue Q3-B anti-prototype). interp-live.ts got NEITHER (MATH1 :33-36 keeps Object.prototype; guard :646 `node.o.fn in MATH1`). Forged {op:'math',fn:'constructor'} → batch clean REJECT, LIVE returns garbage 0.5; fn:'hasOwnProperty'→live 0; toString/valueOf→live NaN; fn:'__proto__' → batch REJECT, LIVE UNCAUGHT TypeError from advance(); isPrototypeOf→live 0. Violates file's OWN rule (:642-645 "Rejet PROPRE jamais silent-NaN via default advance"). In-scope by file's own threat model (:607-610,:649-657 harden forged/server dag reaching makeLive w/o validateDagShape). FIX: add `Object.setPrototypeOf(MATH1, null);` after :36 (mirror interp.ts:89). TEST: forge {op:'math',fn:'constructor'|'__proto__'} assert makeLive returns {ok:false} identically to runDag (bites mutant + covers :647-648).
- C3 [MED coverage-modes] collect:'all'(line 616) + collect:'none'(line 828) NEVER exercised anywhere (grep: only default 'sinks' passed to makeLive). Both byte-correct when probed. FIX: metamorphic interp≡live also build makeLive(dag,undefined,'all') assert sink cols byte-match batch; 'none' → empty cols + correct value().
- C4 [MED hardening] wasm.ts forged-opts guards 476-477(capacity not int/<0)+479-480(inputs not Map) meaningful untested (cheap: compileDagWasm(dag,{capacity:NaN}), {inputs:{}}); wasm-run.ts 224-225/274-275 forged-meta hardening (col offset OOB / mem-bytes≠pages); wasm.ts:3076 optDiag-propagation NON-defensive worth targeted test; 205/2164-2165/2582-2585/2599-2602 pure defensive (2164-2165 coverable via forged unknown-op).
- C5 [LOW thin] collectFrom byte-checked only single src (ema+highest/lowest, wasm-window:180); live-knob only sma (wasm-runtime:366); alma/mcginleyDynamic/kdj take knob periods none live-knob-checked. Snapshot/restore WASM-only (interp-live can't checkpoint — engine-capability asymmetry not gap).
- Differential health GOOD: knob path byte-checked vs const-fold; ±0/NaN/det-math canonicalization exercised; NO period/hostile class compiles-but-diverges interp≡wasm. interp.ts 409/870 defensive+correct.

═══════════════════════════════════════════════════════════════════
## EXECUTION LOG (full-closure)
### T0 — DONE (gated: test:flux 849/0-fail, oracle 663/0, tsc 0)
- ★REAL BUG FIXED★ interp-live forged-math divergence (C2): added Object.setPrototypeOf(MATH1,null) at interp-live.ts:37 (mirror interp.ts:89). Was: forged {op:math,fn:constructor} → live garbage 0.5; fn:__proto__ → uncaught TypeError from advance(). Now: clean reject, interp≡live. Bite-proven (revert→red). Oracle 663/0 (defensive-only, no legit output change). [NOTE: this production change was made BEFORE user's "ask before dropping code" instruction — flag in report for confirmation.]
- Test added: interp.test.mjs anti-prototype PARITÉ interp≡live (5 forged fns × reject-parity).
- FLAKE FIXED: flux-chart-wiring.test.mjs:126-146 real-timer race → node mock timers (deterministic). Test-only.
- TEST BUG (mine, caught): assumed LiveEngine.bars() method; it's readonly property → fixed test. Not a product bug.

### T1 — DONE (gated: test:flux 853/0-fail, oracle 663/0). interp-live 70.45%→100% func, 87.34%→99.41% line.
- Live-stepper FENCE (wasm-window.test.mjs): makeLive ≡ runDag byte-exact across 20 PROGRAMS × 5 random seeds — the 10 uncovered steppers (superTrend/alma/hammingMa/connors/fisher/mcginley/kama/psar/kdj/kvf/stderr) now exercised+fenced. Bite-proven (mutated WinwStep → red on alma).
- AGGRESSIVE FENCE: same × 8 DETERMINISTIC hostile classes (flat/monoUp/monoDown/altExtreme/naPrefix/tiny/huge/spike). 0 divergences → steppers byte-CORRECT even at breaking points. NO product bug (gap was coverage not correctness, per agent C).
- collect:'all'/'none' mode parity (C3) + collectFrom on 5 stateful kernels (C5) — all byte-exact.
- Forged-record hardening (interp.test.mjs) covers interp-live record-reject guard.
- interp-live remaining: line 639 (inputVal NaN fall-through, defensive forged-dag) — minor.

### T2 — DONE (gated: test:flux 854/851-pass/0-fail, oracle 663/0, tsc 0; tree restored byte-clean).
Mechanized mutation-testing harness — `scripts/flux-mutate.mjs` (engine) + `scripts/flux-mutants.mjs`
(24-mutant catalog) + `npm run mutate`. TEST-ONLY infra (no production change); package.json got a
`mutate` script (test-only). Harness: snapshots WORKING-TREE bytes (not HEAD — preserves T0/T1),
mutates one unique site, runs scoped test files, expects RED=killed, restores after each mutant +
on signal/crash, TWO-PHASE confirms every scoped survivor against the FULL suite (real gap vs narrow
scope), exits non-zero on any UNEXPECTED survivor/invalid/dirty. Deterministic.
- RESULT: 24 mutants | **18 killed | 6 survived | 0 invalid | 0 error** | **100% adequacy on
  load-bearing sites (18/18)** | ZERO unexpected survivors.
- ★ CROWN-JEWEL CONFIRMED ★ all 7 interp-live steppers (supertrend-ratchet/fisher/mcginley/kama/
  percentrank/stderr/psar) + both wasm-codegen twins (fisher-clamp, streak-inc) KILLED ⇒ T1's live
  fence provably BITES (fault-detection, not just coverage lines). interp≡wasm byte differential
  catches per-kernel emit drift.
- Survivors CLASSIFIED (all MISSING-PROOF, none a bug — matches the audit thesis):
  · **B1 [CONFIRMED+MEASURED]** cost table zero bite: 3 fat-finger drifts (cmp 32.6→3.26, ema.a
    6.4→64, SINK_COLUMN_COST 2→3) survive the WHOLE suite. Fix=golden-lock (T6).
  · **D1 [CONFIRMED+MEASURED]** loader compile-guard unreached: neutering the WebAssembly.Module
    reject → survives (no memory-valid+corrupt-code pack fixture). NOTE: LD-section-allow (start id 8)
    was KILLED ⇒ the section-allowlist IS proven; only the compile-fallback sub-guard is unexercised.
    Fix=hostile-pack fixture (T5).
  · **G1 [CONFIRMED+MEASURED, scope TIGHTENED]** per-builtin type contract: percentrank series-arg
    alpha-check → any survives. BUT the GLOBAL applySig guards are all COVERED (INF over/under-arity,
    alpha-kind, litNat-bounds ALL killed) — so the audit's "under-arity/wrong-kind NOT asserted" is too
    broad: the machinery is proven; only the per-builtin ENUMERATION (133 builtins × typed params) is
    the residual gap. Fix=enumeration matrix (T4).
  · **D4 [near-equivalent]** section-bound off-by-one survives — differs only at an exact +1 overrun
    (measure-zero boundary). Low value; a missing boundary proof, not a bug.
  · **B2 [clarified]** COST-clamp min→max was KILLED ⇒ clamp DIRECTION is pinned; B2's semantic
    under-costing (browser N_MAX unconditional) is a separate owner decision (§6.4), not a mutation gap.
- METHOD note: IL-supertrend-ge (seed-tie compare) found NEAR-EQUIVALENT on first smoke (bands collapse
  ⇒ st column invariant) → replaced with IL-supertrend-ratchet (kills). The harness surfaces survivors;
  we classify, never blind-report.

### T2b — GAP CLOSURES (test-only; each verified by the harness flipping survivor→killed).
- **B1 CLOSED** — `cost.test.mjs` absolute deepEqual GOLDEN-LOCK on OP_COST/KERNEL_COST/SRC_COST/
  UNKNOWN_KERNEL_COST/SINK_COLUMN_COST (golden derived mechanically from the calibrated tables, no
  hand-transcription). `cost.ts`: SRC_COST got a test-only `export`. `npm run mutate` now KILLS
  COST-cmp/ema/sink-drift (were survivors). Re-calibration must update the golden in the same diff.
- **D1 CLOSED** — `loader.test.mjs` fail-closed MATRICE gains a corrupt-code-section case
  (`raw(5,4,1,1,1,1, 10,1,1)`): memory+sections valid at byte-parse, rejected ONLY by
  `new WebAssembly.Module()` (loader.ts:52-53) — the first case to exercise the compile guard (all
  others die at parseMemoryLimits first). `npm run mutate` now KILLS LD-compile-guard.
- Gates after closures: tsc 0, test:flux 857/854-pass/0-fail, oracle 663/0. Catalog flips recorded.

### T4 — G1 CLOSED (per-builtin type-contract, test-only). "Tranche most likely to reveal a real
###      enforcement hole" — revealed NONE (see classification below).
- `infer.ts`: test-only export `BUILTIN_PARAM_SPECS` (projection of BUILTINS params + kind tags).
- `infer.test.mjs`: (1) ENUMERATION over all 133 builtins — exact-arity clean, under-arity→arity
  error, wrong-kind at EVERY typed position→error (behavioral: kills the applySig guard-logic
  mutants INF-underarity/alpha-kind). (2) structural GOLDEN-LOCK on param-type signatures — a
  data-driven enumeration is blind to a table-cell relax-to-'any' (projection follows the mutation),
  so the golden deepEqual pins the type structure (percentrank "alpha,litNat"→"any,litNat" = RED).
  Kills INF-percentrank-anytype. `npm run mutate --only=INF` = 5/5 killed.
- ★ CLASSIFIED (bug-hunt §1.2): the ONE anomaly — a numeric LITERAL `2` accepted at a `kind:signal`
  position (count/cumSince/barssince/valuewhen/vwap) — is INTENTIONAL: `leq(LIT,SIGNAL)='safe'` (a
  const serves as a constant signal), while `leq(NUM,SIGNAL)=false` (a price SERIES is rejected).
  Not a hole. (My first wrong-arg `2` was simply invalid for signal positions → use a `close` series.)
- REMAINING measured gaps: **D4** (section-bound off-by-one — near-equivalent boundary, low value).

### T3 — front-end REJECT enumeration (G5/G6 CLOSED, test-only).
- `parser.test.mjs`: the hostile fuzzer asserted only `doesNotThrow` (never rejection ⇒ an over-
  permissive parser passes). Added an ENUMERATION of 23 malformed classes (13 parser-malformed + 10
  infer/ast semantic edges — ctor arity, unbound name/field, keyword-as-expr, not-on-num, builtin
  under-arity, wrong-kind, cycle-direct) each asserted REFUSED with its exact code. Semantic cases
  bite infer.ts guards. New mutant `INF-ctor-arity` (neutralize variant ctor arity guard) → KILLED.
- ★ FINDING T3-1 (bug-hunt §1.2 — needs OWNER decision, NOT a fix yet): the "finite type height"
  invariant is enforced only for DIRECT self-inclusion (`variant V { C(V) }` → ErrTotalType) —
  **MUTUAL recursion** (`variant V{C(W)}` + `variant W{D(V)}`) and an **unused cyclic alias**
  (`type T = T`) are ACCEPTED with no error. Classified: resolution TERMINATES (no hang), the types
  are UNINHABITABLE (can't construct a value ⇒ no runtime unsoundness) — so it is an INCOMPLETE
  ENFORCEMENT, not a crash/soundness bug. Fix = thread the resolution stack across type definitions
  (a production change) → ASK before doing. Pinned only the rejected forms in the test.
- STILL OPEN in T3 (lower priority): G8 (interp≡wasm byte-parity on FUZZED programs), G2 (fast
  grammar-hash staleness guard).

### T5/T6 — more closures (test-only, each mutation-verified).
- **D4 CLOSED** (T5): `loader.test.mjs` LEB128 truncation at the 4 under-tested read-sites (section
  size/flags/min/max) + an exact-+1 section-overrun case. New mutants LD-leb-trunc + LD-section-bound
  → KILLED. **Loader firewall now 7/7 mutation-adequate.**
- **D6 CLOSED** (T6): `color-value.test.mjs` lighten/darken had only a TAUTOLOGICAL oracle
  (≡darken(-a), both eval adjustL). Added 4 ABSOLUTE u32 pins (lighten(up,0.2)=0x74f8ccff,
  darken(down,0.3)=0x720018ff, lighten(neutral,0.15)=0xabb4c5ff, darken(up,0.25)=0x006945ff),
  VERIFIED byte-exact vs an independent Ottosson OKLab reimpl (Math.pow, no shared code). New mutant
  COLOR-adjustL (dL scaled 1→0.9) → KILLED.
- Catalog now ~28 mutants; every closure flips its survivor→killed. All pushed, in sync.
- **B3 CLOSED** (T6): `opt-corpus.test.mjs` assertO0EquivOpt parameterized over the seed + 8
  deterministic hostile classes (flat/mono/altExtreme/naPrefix/tiny/huge/spike) for BATCH+LIVE.
  opt(O0)≡opt holds byte-exact on ALL classes — opt is robust under hostile data (no divergence
  found); the LIAR meta-test still proves the comparator bites on any real divergence.
- **G2 CLOSED**: fast per-PR grammar↔artefact freshness pin (hash of flux.grammar + flux-parser.js +
  .terms.js) in parser.test.mjs — the full regen + byte-identical diff were RUN_SLOW (predeploy only),
  so a grammar edit without rebuild was invisible per-PR; the ~0ms hash-pin flips RED on any drift.
- CI NOTE: `npm run check` → `test:unit` runs ALL *.test.mjs, so every coverage test above IS
  enforced per-PR. **`npm run mutate` is now WIRED into `predeploy`** (owner chose full run):
  `predeploy = RUN_SLOW=1 npm run check && npm run mutate` — the mutation-adequacy gate runs before
  every deploy (exits non-zero on any unexpected survivor/invalid), catching test-STRENGTH regressions.
  Zero per-PR cost. Combined catalog = 36 mutants (this effort + concurrent session), 100% adequacy.
- STILL OPEN (test-only, lower-value): D5 (zip read-path), F1/F2 (display worker/fleet-probe), E1
  (node fleet hostile-DATA matrix), kernel×engine totality meta-test, G8 (interp≡wasm on fuzzed programs).
- OWNER DECISIONS (2026-07-12): **D2 APPROVED + DONE** — META_KEYS allowlist in loader.ts closes the
  meta.json schema on the browser openFluxPack path (was: an evilExtra key survived to the consumer);
  forge test + mutant LD-meta-keys → KILLED. **E2 APPROVED + DONE** — WorkerCtor seam added to
  spawnFleet (NodeFleetWorkerLike/SpawnFleetOpts, symmetric with the browser; prod behavior unchanged
  when opts omitted); forge test exercises the node protocol guards (epoch/unknown/dup/mis-route) that
  were dead branches → mutants WK-misroute + WK-dup → KILLED. **B2 + T3-1: accepted AS-IS** (owner
  declined the production change — B2 clamp stays browser-N_MAX; cyclic-type stays lazy/incomplete-
  but-sound). **T0 forged-math fix: KEPT** on trunk.

### BUGS FOUND SO FAR (for report): 1 REAL (forged-math interp≢live, FIXED in T0). 0 from live fence
### (steppers correct). 0 from T2 mutation harness (all 6 survivors = MISSING PROOFS: B1/D1/G1/D4,
### already audit-documented; now MEASURED). Test bugs: 1 (mine, T0, fixed same-turn).
