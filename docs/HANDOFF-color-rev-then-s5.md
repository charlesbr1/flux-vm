# HANDOFF — next work: (B) S5 builtins. S3 LAST (gated). — (A) color-cols rev interim is DONE/SEALED.

**For a fresh session.** S4 is FULLY sealed + merged (fleet activation + windowed pull) — record in
`docs/HANDOFF-S4-flotte-chart-wiring.md`, as-built spec in `docs/DESIGN-windowed-pull.md`, sprint state
in `docs/SPRINT-flux-completion.md`. Chantier (A) below is DONE and 2-CLEAN sealed on branch
`s4-flotte-chart` (merge = owner GO). Owner sequencing: **B next; S3 only after S5** (S3 is
crosswalk-gated on the GPU-default flip closure — `DESIGN-foundation.md` "Phase crosswalk": T1–T4 =
DP-3, after the flip; the B-phases agent is actively closing it in game-draft).

## Setup (every session)
- Worktree `<worktree>/m0trading-s4` (branch `s4-flotte-chart`) is reusable — or cut a fresh
  one. FIRST: `git rebase <game-draft tip>` + `npm install` — the tip moves fast (a B-phases/foundation
  agent works in game-draft continuously). NEVER edit game-draft directly; before any ff-merge, check
  `git -C ../m0trading-game-draft status --short | grep -v '^??'` is EMPTY (tracked-dirty = another
  agent's WIP → do not merge; untracked-only is fine — verify path-intersection with your delta is empty).
- Canonical gate (REAL exit codes, `| tail` masks them): `npm run test:flux` + `npm run check` (tsc ×3 +
  tsc-coverage + layers + purity + det-math + timing + codex-drift + wgsl + test:unit) + `npm run build`
  + Playwright `--project=chromium-desktop` on the touched specs. Kill zombie test servers first:
  `lsof -ti:4570 | xargs kill -9`.
- Reviews: adversarial 2-CLEAN (independent opus agents, READ-ONLY, scratchpad in /tmp, sequential),
  fix-now, deferred-audit after each pass, VERIFY reviewer claims yourself. Chat FR · code/comments FR ·
  docs EN. Granular commits, stage own files only. NEVER deploy. MERGE = explicit owner GO.

## (A) Color-cols rev interim — DONE, SEALED 2-CLEAN (commits 301c1444 · 7c8af2ad · 8f97e592 · 53772473)
The last full-recompute-per-render flux path is closed. What a future session needs to know:
- **`src/chart/color-cols.ts`** — `createColorColsProvider()` (one per host): a cols wrapper per STORE
  (WeakMap keyed by `bars` — no thrash when preview↔main alternate, GC-safe), `rev` monotonic per
  provider (no ABA), bumped when column identities (o/h/l/c/vol/timeAt) change or `bars.__liveGen`
  turned. The mutation oracle is complete by construction: fixed-length TypedArrays ⇒ any reshape
  reallocates (identity change); the ONLY in-place writer is `live.ts combine()` and it always bumps
  `__liveGen` (checked at every read — no precompute-ordering dependence).
- The 3 host color sites (`barColors` + 2× `perBarColor` in `indicators-host.ts`) consume it ⇒ runFor
  (flux/display/indicator.ts, opt-in by `cols.rev`) memoizes: **1 dag run per data revision** instead of
  1 per render per channel; both channels of one script share the run. Byte parity with the old
  fresh-literal path is test-pinned (12 node tests `src/chart/color-cols.test.mjs` — provider semantics,
  ABA, A/B/A alternation, keyed-by-store, time-using memo, tick plumbing, bytes ≡ fresh-literal 6→2 runs).
- **Bonus sealed with it**: `barColors` gained the `isLocked` gate its two perBarColor siblings had
  (a flux barcolor instance CAN be MTF-locked via the param popup — it would have recolored candles
  from main-TF data = the forbidden "couleur fausse"); + `curDisplayTf = series.tf` posed at
  `barColors()` top (the lock-predicate pattern of precompute()/render()/kickPrebuild()). Browser test:
  lock/unlock round-trip in `tests/chart/chart-flux-indicator.spec.mjs`.
- Named follow-ups (real blockers, NOT deferred laziness): **windowed colors** = a later chantier
  (render-loop reads `perBarColor[s.repIdx]` in ABSOLUTE indices — full-length stays); **color by the
  LOCKED TF** under MTF-lock (today: base color, never a wrong one) — needs an mtf-host design round.

## (B) S5 — builtins (NEXT; small, shippable ONE BY ONE, parallelizable)
From `SPRINT-flux-completion.md` §S5: `smma`, `atr`, `roc`, `dema`, `tema`, `cci`, `hma`.

**PRECISION POLICY — owner decision 2026-07-07 (see memory `project_flux_precision_policy`):** flux
indicator VALUES are **f64 canonical everywhere**; f32 lives ONLY at the display sink (`sink-f32.ts`,
for the GPU). Rationale: the compute is already f64 (kernels write `Float64Array`), f32 is a
display/memory concern (~6e-8, non-compounding, sub-pixel), and **backtests must read the f64 compute
output**, not the f32 display column. CONSEQUENCE: multi-stage indicators are **pure f64 compositions —
NO `demote`/f32 node between stages** (that would only have byte-matched the native f32-chain). So the
design is SIMPLER than a fused-kernel-per-indicator:
- **Real kernels (only 2):** `smma` (Wilder RMA — `kEma` with recurrence `(carry·(p−1)+x)/p`, identical
  seed/gap ⇒ mono-stage, no seam) + `cci` (fused: `hlc3` TP, ONE shared mean for numerator+MAD, MAD is an
  O(n) window rescan, guard `mad<1e-6→0`).
- **Composition-lowerings (like `clamp`→`min(max)` at dag.ts:611, NO new kernel):**
  `dema(x,n)`→`2·ema(x,n)−ema(ema(x,n),n)` (CSE shares inner ema) · `tema`→`3·e1−3·e2+e3` ·
  `hma`→`wma(2·wma(x,½)−wma(x,n),round(√n))` (half/√ const-only in v1; input-period ⇒ clean diag) ·
  `atr(n)`→`smma(tr,n)`, `tr=max(high−low, max(abs(high−close[1]),abs(low−close[1])))` (flux `max`
  ABSORBS na ⇒ tr[0]=h−l, matching native fmax) · `roc(x,n)`→`if abs(x[n])<1e-6 then 0 else
  (x−x[n])/x[n]·100` (`select` op + `delay` both exist).
- Each: lowering/kernel → **I7 gate (interp≡wasm)** → cost-table entry → tests. Signatures are ALREADY in
  infer (`smma/dema/tema/hma`=`ma`, `cci`/`roc`=`OSC_FULL`, `atr`=`(len)→LEVEL`, `tr`/`typical`/`hlc3`
  present) ⇒ minimal-to-zero infer changes. `high`/`low`/`close`/`hlc3` are SOURCE exprs (`SOURCES` set,
  dag.ts:235) ⇒ sourceless atr/tr/cci reference them directly.
- **Goldens are flux f64-references** (the textbook f64 recurrence), NOT the native Rust f32-chain — so
  dema/tema/hma/atr **diverge from native by ~6e-8** BY DESIGN (accepted, invisible). Generate/verify the
  f64 reference; the equivalence gate is interp≡wasm + == f64-reference, NOT == native.
- `cost.ts` entries follow the M3a protocol (`DESIGN-flux-optimizer.md` §9.5): bench via
  `scripts/flux-cost-bench.mjs` run MANUALLY, table stays FROZEN with provenance — a review-gated diff.
  (smma ≈ ema O(1); cci ≈ O(n) window like stdev/wma.)
- **macd RETROFITTED to f64 (owner: "pas d'exception", 2026-07-07):** macd was the one flux indicator
  f32-staging between emas (I6). Now f64-pure in interp + wasm + the live `ComposedMacd` stepper
  (quantization at the sink only, like bollinger); the `fr()`/`fround` staging is GONE (helper removed).
  The i6 MACD test is re-based to an independent f64 reference (`emaF64`, quantized f32 like the sink) +
  a bounded tolerance-to-native. So EVERY flux indicator is now f64-canonical; bollinger was already f64.
- Zone = `src/flux/lang` (the old `flux-lang` worktree is DROPPED; work here).
- **ALL 7 SHIPPED + SEALED 2-CLEAN (b9228e58 → e896b99d), NOT merged (owner GO pending).** smma
  `6f111032` · macd-retrofit f64 `df08efb3` · dema+tema `eef226f0` · hma `92f92ba5` · atr `a9d852d3` ·
  roc `70c799bf` · cci `2d24293d`. Review passes 1-6: p3 found the ONE real bug (cci/roc OSC_FULL
  unpackable — jcs rejects osc ±∞ bounds → `metaSafeKinds` sanitizes fully-unbounded osc→null, keeps
  degenerate-mixed rejection, `ab6cff3b`); p4/p5/p6 all HIGH/MED-clean (only optional LOWs, treated:
  LIVE≡BATCH isolation `a0db6efa`, cost benched M3a `f980621e`, complexity-lock `b7f254ed`, cci
  refLines±100 + docs `e896b99d`). Cost is BENCHED (no longer provisional). Gate: test:flux 563/0 ·
  check 0 · build 0 · pack round-trip (7 + macd) bit-exact. Named non-treatable LOWs: `compileDagWasm`
  ignores its `mode` opt (pre-existing, blame 777d4572, runtime knobs go via compileDagWasmPack — not S5);
  atr auto-absmax scale (inherent to LEVEL dimensional model). NEXT after merge: S3 (gated).
  ★ NEW-KERNEL CHECKLIST (smma found a gap the I7 gate caught): a real kernel touches ~13 sites —
  infer BUILTINS · dag KERNELS(+state doc) · interp kernel+dispatch · interp-live stepper+dispatch ·
  wasm usedKinds + k_<id> func + emit dispatch + param-setup list (~:260) + **reset const (~:1003) AND
  runtime (~:1051) carry-init** (the smma miss) · cost KERNEL_COST · corpus PROGRAMS · tests. Compositions
  (dema/tema/hma/atr/roc) touch only the dag `call()` lowerer (like `clamp`→`min(max)`) + tests.

## S3 (price representations) — LAST, and re-check the gate
Before starting: confirm the GPU-default flip chantier is CLOSED (gpu-oracle gates GATE-1/GATE-2 —
the other agent's B-phases) — per the crosswalk, T1–T4 ≡ DP-3 comes after it. If the owner wants
SVG-first earlier, that is an explicit deviation to record. Read `DESIGN-price-representations.md` +
`HANDOFF-price-representations.md` IN FULL first (their own instruction).

## Session gotchas worth carrying (learned/confirmed across the campaign)
- macOS can revoke the host app's TCC file grants MID-SESSION (every content read/write in
  ~/Documents/Desktop/Downloads → EPERM while ls/stat still work; sandbox-off changes nothing). Fix
  from inside: `tccutil reset SystemPolicyDocumentsFolder com.apple.Terminal` (+Desktop/Downloads),
  then trigger one access → consent dialog reappears. Work is safe on disk; identify the grant holder
  by walking the process tree (it's the terminal app, not claude).
- Playwright dev-server zombies on :4570 make whole batches ERR_CONNECTION_REFUSED mid-run — kill first,
  and re-run a failed golden ISOLATED before suspecting a regression.
- `Edit`-tool escapes can materialize a REAL NUL byte in source; BSD grep then silently treats the file
  as binary (`grep -a`, or use Python for surgical edits + `count==N` asserted replaces).
- `compileDagWasm` FLOORS capacity at the I7 gate-corpus length (~2033): "small buckets" in tests
  degenerate equal — use real 2048/4096 and ASSERT capacities differ.
- Import maps do NOT apply to workers: in-page compiles of raw `.ts` workers fail silently (bare
  `binaryen`) — browser tests must route the BUNDLED `_dist` compiler worker (`/cw.js` pattern) and
  WITNESS the intended path (`liveMakes > 0`), never trust "it rendered".
- A small pan rides the transform FAST-PATH — indicators are NOT re-pulled; force a full render with the
  public `invalidate()` + `resize()` pair.
- When measuring service compile deltas, SETTLE the byte-oracle's own kicks first (`def.compute` sizes by
  n and legitimately kicks big buckets — await whenIdle before capturing counters).
- Engine `bundle.cols` identity churns on every live bar (viewBundle) — never key long-lived state on it.
- Reviewer agents are load-bearing but fallible: re-verify every finding against the code before fixing.
