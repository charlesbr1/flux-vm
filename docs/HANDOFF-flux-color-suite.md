# HANDOFF — Flux colour (#14b): what shipped, what remains, and what not to re-learn

**For a fresh session.** This is the single entry point for continuing the colour plan.
Spec: `docs/DESIGN-flux-color.md` (amended by this campaign — §9, §9bis and §10 are current).

## 1. Git state — read this first

- Worktree `~/Documents/m0trading-units-impl`, branch **`color-hb`**.
- Base: `origin/wyckoff-game-draft = 785bfc86b` (§9 shipped and pushed).
- **On top: the S10 and S11 tranches (§10) — LOCAL, not pushed.** Pushing needs an explicit owner GO,
  then: `fetch → rebase → RE-GATE ON THE REBASED BASE → FF push, explicit refspec
  `HEAD:wyckoff-game-draft`, never forced`. The trunk moves fast (a co-lane pushes continuously):
  loop `fetch → rebase → anchors → typecheck → push` with a retry.
- Gate state on the local tip: `typecheck` ×3 clean · `test:flux` **0 fail** ·
  `npm run check` **15 010 tests, 0 fail**, all 12 lints green · `check-flux-docs` CLEAN ·
  Playwright `chart-flux-indicator.spec.mjs` **29 passed / 1 skipped** · `flux-mutate` **1010 mutants, 0 invalid, adequacy 100 %** (the 9 survivors are the pre-existing
  documented equivalents/unreachables, listed by the harness itself).

## 2. What shipped

| step | status |
|---|---|
| A→G (runtime values → `{ color: }` plot channel) | shipped before this campaign; re-proved by execution |
| H-b (WCAG + compositing) | ✅ `color.relLuminance` `contrast` `over` `multiply` `screen` `overlay` |
| H-b.5 (op-meta) | ✅ WCAG thresholds as pane guides + qualified op-meta keys |
| H-a.1 (OKLCH) | ✅ `color.oklch` `withHue` `withChroma` `withLightness` `mixHue` |
| H-a.2 (scales) | ✅ `color.seq` `div` `cat` `quantize` |
| **S10 (§10) — the channel leaves the plot** | ✅ `mark`/`fill` carry `{ color: }`; marks and bands render it |
| **S11 (§10) — windowed colours** | ✅ the colour rides the engine's windowed replay (24/8 lossless split) — §10 is CLOSED |

**§9 and ALL of §10 are closed.** Design note for the last tranche:
`scratchpad/S10-couleur-hors-plot-design.md`. Earlier notes: `scratchpad/{Hb,Hb5-opmeta,
Ha1-oklch,Ha2-palettes}-design.md`; opening audit in `scratchpad/AUDIT-flux-color-A-H.md`.

## 3. What remains — NOTHING in §10

**S11 shipped the last one: windowed colours.** The colour channel used to replay the whole dag
over the whole history at every data revision, because a u32 cannot round-trip through the
engine's f32 column transport. It now rides the windowed replay the engine already performs for
the same def's series — one extra `mod.current()` per emitted bar — carried losslessly by a
**24/8 split** (`src/indicators/color-split.ts`): `rgb = c >>> 8` (≤ 0xFFFFFF < 2²⁴) and
`a = c & 255`, each exact in f32. Measured end-to-end through the real engine, and the new figure
includes the **series** pull, so it is the complete per-render cost:

| history | old (full colour run) | new (windowed pull) | gain |
|---|---|---|---|
| 5 000 | 7.6 ms | **1.235 ms** | ×6 |
| 20 000 | 20.2 ms | **1.124 ms** | ×18 |
| 100 000 | 99.6 ms | **1.214 ms** | ×82 |

Beyond speed: the colour **cannot** be a stale window's, by construction — same replay, same
result set, same pull. Host-side, the five render sites stopped indexing an array and now ask
`colorAt(bar)`, so the regime (windowed / MTF-lock / full run) is invisible to them and the
predicate is self-describing.

**A named coverage boundary** (found by a negative probe at the seal, worth carrying): the
browser specs register defs via `registerFluxIndicator` **directly**, without the flux service —
so no `def.live`, so they always exercise the **fallback**. The windowed path is proved
end-to-end by `src/flux/display/flux-engine.test.mjs` (real service + `createEngineCore` + real
wasm module, plus the `instSeriesKey` equality that proves the host composes the same key). The
three lines of `colorReader` that read those columns are the one link no browser exercises —
named at the site, not assumed.

**Not debt, by design** (do not "fix"): theme/CVD palette *definition* is a host concern;
wide-gamut / HDR / premultiplied alpha are out of scope; the `#rrggbb` grammar literal stays
deferred (it would reopen the frozen grammar) — `hex("#…")` covers it.

## 4. Things this campaign MEASURED — do not re-litigate them

**Two §10 items were mis-stated in this very document's previous revision**, and only execution
found it. Carry the habit, not the conclusions:
- **Colour under MTF-lock was already shipped** — `lockedColorCol` (`indicators-host.ts`) +
  `mtf.colorSeriesFor` + the `isLocked` gate on `barColors`, at all three colour sites, with a
  non-repaint index remap. 13/13 node tests + 2 e2e. The doc said "falls back to the base colour".
- **Per-bar colour on marks was half-done** — the *lowering* already produced the colour column
  (`colorIdx`); only the display stage dropped it with a named skip.

**Perf (three A/B runs, alternating, best-of-5 at N=3M).** The naive "0 alloc" refactors of the
OKLab pipeline are *slower*, and the code says so at the site:
- shared `Float64Array` register instead of tuples: **~6.5 % slower** (V8 already scalar-replaces
  the non-escaping tuple; a module-level array *escapes*);
- factoring the depack into `toOklab(c)`: **~6 % slower**;
- unrolling `composite`'s per-channel closure: **~40 % FASTER** — kept. **Do not reassociate the
  products**: `(x·y)·z ≠ x·(y·z)` would break the byte-lock with the dag sub-graph.

**Equivalent mutants — consigned at their sites, deliberately NOT catalogued.** Each found by a
survivor, verified by measurement, comment corrected: the 0.04045 vs 0.03928 threshold
(indistinguishable on 8-bit input); `contrast`'s cross-ternaries → `Math.max`/`min` (in **JS**
`Math.max` *propagates* NaN — it is the **flux** `math:max` op that absorbs it, A8);
`composite`'s `αo ≤ 0` guard TS-side (`packRGBA` re-masks NaN via `& 255`; the dag *does* need
it); `withHue`'s achromatic guard; `cat`'s index re-wrap. Plus two from S10: the colour column's
`matDec` (no decimal literal can reach a `color`-typed channel) and the `deps.length === 0` guard
(probed on 5 forms — any plot reaching it has already emitted `unsup`, so the dag is null).

**Gamut, measured**: the three `withX` are idempotent to 1 LSB **only in gamut**; out of gamut the
per-channel clamp is lossy (up to ~36 LSB). Gamut *mapping* stays out — a rendering policy, and in
a dataflow sub-graph an unrolled bisection (~500 nodes).

**Node cost, measured**: `mix` 314 · `mixHue` 354 · `seq` 363 · `div` 653 · `cat` 245 ·
`quantize` 32. Pinned < 1000 by test.

## 5. Tooling and traps this campaign added or paid for

- **`scripts/check-mutant-anchors.mjs`** (wired into `npm run check`): the static "invalid"
  predicate. ~1000 mutants in 0.15 s versus ~3 h of the executed catalogue. **It has now fired
  three times for real**, each time because a refactor moved code under a mutant. Run it first.
- **`npm run check` includes `lint:artifacts`**: editing `src/chart/*` makes `chart-verify.js`
  stale. Rebuild with `node scripts/build-chart-verify.mjs` and commit it.
- **The doc gate catches design errors, not just typos**, and it *does* compile FDK samples —
  verified by a negative probe (a deliberately broken sample yields exactly 1 defect). Lines
  marked `✗` are **skipped**, so a claimed-error example is *not* verified by the gate: back it
  with a node test (S10 does).
- **The e2e tests must be proven to bite.** Both S10 render tests were validated by breaking the
  wiring and checking that each fails *its own* test alone. A green e2e that would stay green with
  the feature removed is worse than none.
- **A diagnostic no test reads will drift into a lie.** S10's round-4 review found the `mark
  <dir>` skip message still saying "coloration hors colorBars non rendue" — false once colour
  left the plot, and actively misleading on `mark <dir> { color: … }`. It is now pinned by test
  and by mutant.
- **`colorNsOp` dispatches on the RECEIVER**, not on `calleeNameOf`. The namespace-receiver
  predicate is one shared method (`nsReceiverName`, dag).
- **`cmp` propagates NaN and `select` propagates a NaN condition** — totality is structural. But
  `math:min`/`math:max` **absorb** na (A8): never in a guard.
- Mutation runs must never be concurrent with another gate; `--jobs=1` mutates the **main tree**
  in place. After any interruption: `git diff --name-only` and restore.

## 6. Working agreements in force

Design note first (`scratchpad/<tranche>-design.md`), then implementation. Gates per volet:
anchors → `typecheck` → `test:flux` → the lints → `mutate` → Playwright on touched specs.
**2-CLEAN seal per volet** on the final unchanged state; a round that finds anything resets the
counter (S10 took six rounds: three found something). Mutants on every load-bearing decision, **on
both stages** (TS const-fold twin *and* dag sub-graph). An equivalent mutant is consigned in a
comment and kept out of the catalogue. Chat FR · code/comments FR · docs EN. Never push without an
explicit GO.
