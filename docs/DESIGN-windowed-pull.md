# DESIGN — Windowed flux serving on the chart (S4 Part 2: the M5 wiring)

The chart-side consumer of the M5 windowed materialization (`DESIGN-flux-optimizer.md` §8 — flux side
IMPLEMENTED and module-gated; §7 — this wiring). Goal: a flux indicator on a large history costs
**O(K + window)** per pull instead of **O(history)**, byte-identical to the full recompute, with zero
behavioral change for native indicators, zero render-loop change, and zero new machinery — the engine's
existing checkpoint/replay serves flux once the REC adapter distinguishes *feeding* from *emitting*.

## 1. Ground truth (verified in code)

- **Host is already windowed at K=1** (`indicators-host.ts` ~:940): the render pull is
  `engine.window(ids, winA, winB)` with `[renderStart−1, renderEnd]` at `lodK === 1` — window length =
  visibleBars + 2·overscan + 1, which can reach ~2100–3600 on wide screens (spacing floor ~2px/bar,
  overscan up to 400–800) — and `[0, n−1]` (`fullSpan`) at `lodK > 1` or when a whole-array reader
  (zigzag/profile) is present.
- **The engine already serves RECURSIVE descriptors windowed** (`engine-core.values`): replay from the
  nearest `CheckpointStore` slot ≤ a (stride K=1024, committed-prefix-only — the live region is replayed
  fresh every pull), outputs read **only for i ≥ a** (`ret`/`state[name]`); `coldCompute` builds the
  checkpoints at setSeries/setInstances by walking `advance` over `[0, committedN)`, snapshotting before
  each `c·K` bar. Flux defs already ride this path via `def.live` (REC adapter `recStepper`/`recAdvance`,
  `flux-service.ts`) — **but only when the solo wasm module for `bucketOf(bundle.n)` is ready**, because:
- **`advance` writes a column cell per bar and REFUSES at `writeIdx ≥ capacity`** — so today the live
  path needs a module whose capacity covers the WHOLE history (`make(cfg, bars)` sizes `readySlot` by
  `bundle.n`, kicking giant buckets on big assets), and every replayed bar — even fed-only bars < a —
  pays a column write. `current()` reads the LAST WRITTEN column slot and is deliberately `na` during
  warmup (sentinel `writeIdx = cap+1`; module-gated).
- **M5 module capability** (merged, gated `wasm-window.test.mjs`): `warmup(bar)` advances the FULL state
  (barCount included) WITHOUT column writes and WITHOUT capacity bound; `beginWindow()` resets
  `writeIdx ← 0` with state intact; `snapshot()/restore()` carry header+params+state (writeIdx,
  barCount included), NaN-canonicalized.
- **Flux defs are main-thread** (`inThread` ⇒ `syncOnly`): the engine worker never serves them; every
  chart render reaches `sync.values()` — so an adapter-level change is reached on every render with no
  worker protocol change.
- **Bundle identities**: `viewBundle` mints a NEW `bundle.cols` object on every shape change (every new
  live bar) — nothing chart-side may key long-lived state on cols identity. The engine's CheckpointStore
  (rebuilt at setSeries, engine-owned) has exactly the right lifetime.

## 2. The design — feed vs emit, nothing else

**One additive flag through the existing recursive contract; all windowed machinery is the engine's.**

1. **Engine (`engine-core.ts`) — 3 additive touches, natives untouched:**
   - `values()` recursive replay passes the emit flag: `advance(sp, state, bundle, i, i >= a && i <= b)`.
     Native steppers take 4 args and ignore the 5th (feeding IS stepping for them — no column concept).
     The `i <= b` bound is LOAD-BEARING (review P2 pass-6): on a persisting cold-seed the walk extends
     past b to committedN−1, and the tail `(b, walkEnd]` MUST feed-only — `make` sized the capacity by
     `b − a + 1`, so emitting past b would hit the capacity refusal and freeze the recursive state that
     the tail's K-boundary snapshots persist.
   - `coldCompute` passes `false` (pure feeding — it never reads outputs).
   - **Lazy checkpoint persistence on cold-seed** (design-review F1): when a `values()` replay starts
     with NO usable checkpoint (`c < 0`, `startBar = 0`) it ALREADY walks the whole history — persist
     what it walks: `store.alloc` if absent, then `snapshot → store.put` at every `i % K === 0` with
     `i < committedN` (the exact coldCompute discipline: snapshot BEFORE stepping bar c·K). This closes
     the common load flow — `setInstances` ran while the wasm module was still compiling ⇒ `make` was
     null ⇒ no `rec` was ever alloc'd, and NOTHING re-runs coldCompute on module-ready — without any
     ready-signal plumbing: the first natural render after ready pays the one O(history) walk (it
     already did) and PERSISTS it; every later pull is O(K + window). Engine-generic (a native hitting
     the same ordering benefits identically); idempotent (a later coldCompute re-allocs and overwrites).
   - **Capacity is enforced by `make`, not by a guard**: `readySlot(need = winLen)` only returns slots
     with `capacity ≥ winLen`, so a too-narrow module ⇒ `make → null` ⇒ the EXISTING batch-fallback
     block. No `emitCap` check in the engine (it would be dead code — review F2); the adapter keeps its
     na-on-refusal belt if `advance` is ever driven past capacity.
2. **Flux REC adapter (`flux-service.ts`):**
   - `recAdvance(sp, st, bundle, i, emit)`:
     - `emit === false` → `mod.warmup(bar)` — state advances, NO column write, NO capacity bound, and
       skip the `current()` reads entirely (cheaper than today's fed bars).
     - first `emit === true` after feeds → `mod.beginWindow()` once (`writeIdx ← 0`; tracked by a flag
       on the per-replay `st`, reset by `seed0`/`restore`), then `mod.advance(bar)` + `current()` reads
       as today. Emitted span ≤ `emitCap` by the engine guard; a refusal is still na-safe (belt).
   - Contiguity stays `i !== mod.bars()` (warmup increments barCount like advance).
   - **Cross-bucket restore is a stated invariant** (review F3): checkpoints are snapshot by whichever
     bucket `coldCompute`/cold-seed used (typically 2048) and may be restored into the bucket `values()`
     serves (4096 on wide windows). This is sound because the snapshot region (header+params+state) is
     CAPACITY-INDEPENDENT — `stateBytes` is computed before the column stride in the emitter
     (`wasm.ts`), verified empirically at 2048 vs 4096 — and because the restored `writeIdx` (possibly
     the OLD bucket's warmup sentinel, a VALID index in a larger bucket) is never consumed before the
     adapter's first `warmup`/`beginWindow` overwrites it. G1 gates BOTH directions, including a
     during-warmup (stale-sentinel) snapshot.
3. **`attachLive.make` stops sizing by history:** serve the smallest READY slot whose capacity ≥ the
   window need, and kick `bucketOf(need)` when absent — `readySlot(entry, overrides, need)` with
   `need = winLen` (new optional 3rd `make` param, passed by `values()`; `coldCompute`'s call keeps the
   old arity ⇒ `need = 1` = smallest ready). The giant `bucketOf(bundle.n)` kick disappears from the
   live path entirely; window buckets are 2048/4096 (compiled in seconds, 2048 kicked at register). The
   BATCH runner keeps sizing by `n` (full runs write all columns — that is its correct regime).

That is the whole mechanism. Checkpoints, committedN frontier, live-region fresh replay, store lifetime,
eviction, worker routing: all pre-existing engine behavior, already exercised by natives.

## 3. Consequences (and what stays exactly as it is)

- **Big histories become servable windowed** once a bucket covering the WINDOW is ready — 2048 for
  typical views, 4096 on wide screens (winLen = visible + 2·overscan can reach ~2100–3600; until that
  bucket compiles, `make → null` ⇒ batch fallback, transient and named). No giant-bucket compile, no
  O(history) column memory: state-only feeding + O(window) emission. Per-pull cost = (≤K + window)
  wasm boundary calls (~3k ≈ sub-ms), replacing today's full `run()` per revision + O(n) f64 copies
  in `runFor`.
- **`coldCompute` now runs for flux on any history** (make no longer null once 2048 is ready): one
  O(committedN) walk per instance at setSeries — one JS→wasm `warmup` call per bar (heavier per bar
  than the natives' pure-JS steppers, review F5 — tens of ms per instance per 1M bars at asset-switch),
  but strictly lighter than today's flux advance-walk (no column writes, no current() reads, no giant
  module) which already ran whenever the full-size module was ready. Named cost; a bulk `warmup_n`
  module export is the follow-up if profiling demands it.
- **`fullSpan` pulls (lodK > 1, zigzag/profile) fall to the batch path on LARGE histories** via
  `make → null` (no bucket covers winLen = n): `def.compute → runFor → set/fleet` — **S4 Part 1 keeps
  its regime there** (full-history recomputes, cold start, mutualized set, fleet + push+repaint), with
  the runFor runCache mutualizing per (cols, rev) as today. On SMALL histories (n ≤ bucket) a fullSpan
  pull is served windowed (make non-null, winLen = n ≤ cap) — byte-identical, and matching today's
  behavior where the live path already preferred the ready module. At K=1 the windowed path never needs
  the fleet (O(window) beats any batch dispatch). A fleet batch settling after the user zooms back to
  K=1 triggers one harmless repaint (memo unread — the stale-tick guard covers rev churn; single wasted
  render, accepted and documented).
- **Color channels (`perBarColor`/`barColors`)** already run on host-supplied FULL fresh cols (no rev,
  recomputed per render — pre-existing) and are untouched. Windowed color = named follow-up.
- **MTF-locked instances**: served by the MTF host's own full-column once-cache — untouched, named.
- **Set sharing at K=1**: members replay per-instance (liveMod is already shared per (script,cfg) slot);
  a shared multi-member window walk is a named follow-up (sub-ms stakes at window scale).
- **No new caches**: fresh Float32Arrays per pull (the host mip WeakMap contract), no memo (O(K+window)
  per render is cheap; the landed-cache/kick machinery stays as-is for natives).

## 4. Correctness law and gates

**The law**: for every corpus, every cut `[a, b]`, every cfg, every checkpoint/restore composition, the
windowed replay's emitted values ≡ the full batch run's bars `[a, b]`, bit-exact at f32 (NaN payloads
included), wasm and interp routes alike.

- **G1 — module-level composition gate** (extends `wasm-window.test.mjs`): `snapshot()` taken DURING a
  warmup walk at K-boundaries → `restore` → continue warmup → `beginWindow` → advance window ≡ full-run
  slice — over a hostile corpus covering every stateful species (delay rings, cum, kernels, cross pairs)
  plus a non-canonical-NaN state probe (snapshot canonicalizes; prove the composition can't diverge),
  **and CROSS-BUCKET both directions** (snapshot@2048 → restore@4096 and back, including a
  during-warmup snapshot whose stale sentinel is a valid index in the larger bucket — review F3).
- **G2 — adapter-level (node)**: `recAdvance` feed/emit against the batch runner — cuts at
  {0, 1, K−1, K, K+1, committedN−1, committedN, committedN+1, n−1}, cfg edits, live-region rewrites
  (rev bumps between pulls), pan sequences (backward jumps, repeated pulls, stepper reuse across pulls),
  make-null fallback (winLen > every ready bucket ⇒ batch bytes), beginWindow-once discipline.
- **G3 — engine integration (node)**: `values()` on flux instances ≡ the batch fallback bytes with the
  live path stripped; checkpoint reuse witnessed structurally (bar-walk counters — a second pull must
  not rewalk history); coldCompute feed-only; native descriptors byte-stable (5th arg ignored);
  **the F1 ordering**: `setInstances` while the module is still COMPILING → module ready → pull №1
  (cold-seed, persists) → pull №2 asserts bar-walk ≤ K + window + slack.
- **G4 — chart E2E**: goldens (`renderchart-golden`, `chart-instance-golden`) byte-stable,
  `chart-flux-indicator.spec.mjs` green (NOTE — its `registerFluxIndicator`-direct harness has no
  `def.live`, so those byte-assertions ride the BATCH path; only its panel test goes through the
  service), flux-coi* suite green, PLUS a large-history smoke (history ≫ bucket) registering through
  the SERVICE (def.live attached — the prod pipeline) with a `liveMakes > 0` witness that the
  windowed path actually served (review P2 pass-4: an E2E without the witness proved nothing).
- **G5 — perf witness (node, structural, never wall-clock)**: pull-2 module bar-walk ≤ K + window +
  slack via barCount deltas.

## 5. Anti-patterns (what NOT to build)

- ❌ No `computeWindow` def method, no engine batch-branch change — the recursive path IS the windowed
  path; a parallel contract would shadow it and duplicate the byte-law surface.
- ❌ No service-side checkpoint ladder, no `WeakMap<cols>` keying (cols identity churns per live bar —
  `viewBundle` mints new objects; the engine store already has the correct lifetime).
- ❌ No render-loop or worker-protocol changes; no changes to winA/winB.
- ❌ Never size the live path by `bundle.n` again (that is the batch runner's regime).
- ❌ No eager/idle ladder builders, no memo layers — measure first (G5), add only on evidence.
- ❌ Don't touch the fleet, push+repaint, setActive routing, or the LRU bounds — Part 1 owns the batch
  regime; this chantier owns the windowed regime; the capacity guard is the ONLY seam between them.

## 6. Slices (each shippable, gated, committed)

- **W1**: G1 module-composition gate (proves the M5 primitive composition BEFORE any consumer).
- **W2**: adapter feed/emit + `emitCap` + engine 3-touch (flag, guard, make `need`) + G2 + G3.
- **W3**: make/kick policy (smallest-ready, `bucketOf(need)`, drop history sizing — `entry.lastBars`
  stays for the register kick, its makeRunner write documented as batch-regime-only, review F6) +
  coldCompute-for-flux witnesses + the F1 lazy-persistence path + G5.
- **W4**: G4 campaign (E2E + goldens + large-history smoke) + docs + 2-CLEAN review cycle.
