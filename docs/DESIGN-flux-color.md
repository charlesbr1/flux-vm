# DESIGN — Flux color sort, end-to-end (#14b)

The last milestone of the P2 vertical slice: the `color` sort gains **runtime values**.
The TYPE layer is already end-to-end (`color` kind, `up`/`down`/`mix → color`, `if` joins
`color`, `color bars:` accepts `signal|dir|color`) — a program like
`color bars: if close > ema(close,200) then up else down` type-checks clean but cannot RUN
(`up`/`down`/`mix` fall into `unsupported[]` at lowering). This design gives colour a runtime.

## Thesis

Reconcile three properties that almost no charting system delivers together:
- **Bit-exact determinism** — interpreter ≡ WASM to the byte (gate I7), replay & anti-cheat safe.
- **Perceptual quality** — SOTA interpolation (OKLab), not muddy sRGB lerp.
- **Theme + accessibility** — themeable, colour-blind-safe.

The reconciliation is a clean **analysis / presentation split**: the per-bar colour *decision*
is ANALYSIS (deterministic, replayable), the *mapping to pixels* is PRESENTATION (theme, per
visitor). Determinism lives where the data lives; theme lives where the eyes are.

## 1. Value representation — u32 RGBA carried as an exact f64 integer

`color` = RGBA8 packed `0xRRGGBBAA` (R high byte, A low byte; **straight** alpha), carried in the
dataflow as a **non-negative f64 integer** (u32 < 2³² < 2⁵³ ⇒ exact, round-trips). Consequences:
- The whole f64 engine (`const`, `select`, `na`, the I7 gate over f64 columns) is reused **for
  free** — a colour is just an f64 integer; `if c then c1 else c2` is the existing f64 `select`;
  `color == color` is an exact f64 `==`. **No new compute channel.**
- `na` colour = canonical NaN — distinct from every finite colour integer; at the host it means
  "no per-bar override / transparent". `na` propagates through `select` (skip) — totality holds.
- Only the **sink serialization** differs: a colour column ships as `Uint32Array` (never f32,
  which truncates past 2²⁴). `na → 0x00000000` (transparent).

Packing order `0xRRGGBBAA` matches CSS `#rrggbbaa`; it is an internal, **pinned** detail (the host
extracts channels explicitly). What matters for I7 is that interp and WASM agree — they do, because
both compute the same f64 integers.

## 2. Analysis / presentation split — the correctness backbone

- **`dir` {-1,0,+1} is the semantic, deterministic bar-colour channel.** Analysis produces `dir`
  ("is this bar up / flat / down?"); the **host** maps `dir → theme colours` (up/neutral/down) — as
  `superTrend` already does. This gives theme-awareness **without** breaking determinism (the
  analysis value is `dir`, not RGBA) and **accessibility for free**: the host can map `dir` to a
  CVD-safe palette (≈8% of men cannot separate red/green). `dir` is the *idiomatic* bar-colouring.
- **`color` (explicit RGBA) is for custom colours / gradients.** Its values are **pinned constants**
  (`up`/`down`/`neutral`) or **det-math computed** (`mix`, `rgb` of computed channels) ⇒
  deterministic, I7-covered. A theme-varying colour value in ANALYSIS would be a firewall violation
  (§3.2.5, same class as reading `now()`/`screen`): forbidden. Theme is a host remap of the
  pinned/semantic values at render, never an ambient input into analysis.

## 3. Construction — the `color.*` surface (no grammar changes)

Pinned **semantic constants** (versioned, like det-math), aligned with the chart body theme:
- `up = 0x1FB68DFF` · `down = 0xDB4B68FF` · `neutral = 0x7D8696FF` (opaque).

**Registry constructors** (function calls — zero grammar, no Lezer re-verification):
- `rgb(r,g,b)` / `rgba(r,g,b,a)` — `r,g,b ∈ [0,255]`, `a ∈ [0,1]`, clamped deterministically.
- `hsl(h,s,l)` / `hsla(h,s,l,a)` — `h ∈ [0,360)`, `s,l ∈ [0,1]`; HSL→RGB is **piecewise-linear**
  (zero transcendentals ⇒ trivially deterministic).
- `hex(s)` — `s` a string literal `"#rgb"` / `"#rrggbb"` / `"#rrggbbaa"`; parsed at compile
  (const-fold). Replaces a `#rrggbb` grammar token (**deliberately out of scope**: a new Lezer token
  forces a 0-conflict re-verification of the frozen grammar; `hex(...)` covers the need without it).
- `withAlpha(c,a)` — set alpha (cheap channel replace).
- Perceptual `mix(a,b,t)` — OKLab blend (built on §4).

The **v1 registry** ships `rgb`/`rgba`/`hsl`/`hsla`/`hex`/`withAlpha`/`fade`/`lighten`/`darken`/`mix`.
`fade(c,a)` = `withAlpha` alias; the perceptual `lighten(c,amt)` / `darken(c,amt)` adjust OKLab L± (§4),
const-folded AND lowered to a dynamic sub-graph like `mix` (byte-identical interp≡WASM, gate I7).

Constant-arg constructors **const-fold** to a `const` colour node; dynamic-arg constructors lower to
a deterministic runtime op (`color.pack` etc.), byte-identical interp≡WASM.

## 4. Interpolation — OKLab, perceptually uniform, deterministic

`mix(a,b,t)` blends in **OKLab** (owner decision): red→green passes through clean colours, not muddy
brown — the quality of CSS Color-4 `color-mix(in oklab)`, D3, chroma.js. Pipeline (per channel):
`sRGB8 → [/255] → linear (gamma decode, pow 2.4) → LMS (3×3 matrix) → L'M'S' (cbrt) → OKLab (matrix)`;
lerp `L,a,b` by `t`; then the exact inverse (`cube` is `x·x·x`, exact) `→ linear → sRGB (pow 1/2.4) →
[×255, round]`.

**Determinism**: every `pow` routes through the pinned **det-math** routine (the same base64
AssemblyScript libm that `ema`'s log/pow use) — identical bits in interpreter and WASM ⇒ I7 holds
like any kernel. **OKLab *Cartesian*** (not OKLCH) is chosen deliberately: it needs only `pow`
(available), never `atan2`/`sin`/`cos` (absent from det-math). `cbrt` is realised **odd** —
`cbrt(x) = sign(x)·pow(|x|, ⅓)` — so slightly out-of-gamut negative LMS stays total (no NaN).
Channels clamp to `[0,255]` on output (gamut clamp), rounding pinned (ties-to-even, like the sinks).

## 5. Output channels

- `color bars: <signal|dir|color>` (statement, exists at the type) → a per-bar colour column
  (`s:'colorBars'` sink). `signal`/`dir` route through the host semantic map; explicit `color`
  ships RGBA.
- `{ color: <color per bar> }` in a `plot` block → colours the plotted series per bar (the
  "coloured MACD histogram" §15): `if hist>0 then up else down`. Lowered as a colour dataflow
  attached to the plot sink (a parallel colour column), consumed by the host.
- `dir → colour`: the host maps `{-1,0,+1}` to up/neutral/down theme (or CVD) colours.

## 6. Host rendering — the per-bar colour capability (chart-engine)

The chart gains a **per-bar colour input** (owner decision: end-to-end now):
- a `dir`/`signal` column recolours candles via the existing mechanism (superTrend-style class /
  split — theme & CVD aware);
- an explicit `color` (u32) column drives a new per-bar RGBA path (candle body/wick, or a series);
- a histogram/`plot` with `{ color: }` colours each bar/segment.
Proven by a browser test (E-style): a Flux colour programme actually recolours the chart.

## 7. Gate I7 — colour programmes

The gate compares every sink column at the f64 bit level (`BigUint64Array`) and is **agnostic** to a
column's meaning: a colour column (u32-in-f64) is compared like any other. Work: (i) each colour
`DagOp` emits identical bits both sides (const/select are free; `pack`/OKLab route det-math), (ii) a
hostile colour corpus (channel 0/255 extremes, alpha, `na`, out-of-gamut `mix` inputs). No change to
`compareSinks`.

## 8. Totality & the lattice (already enforced)

`color` is a flat categorical sort: `color ± num` is rejected by the lattice (not scalar), the only
op is `color == color → signal` (bit). Every colour op is total — channels clamped, `na` propagated,
no UB. `color` is not line-plottable ([ErrPlot]); it is consumed by `color bars:` / `fill` / the
`{ color: }` channel. **Runtime consumers** = `color bars:` (candles) + the `{ color: }` block
channel, which S10 (§9bis) generalised from plot-only to **plot, `mark` and `fill`** — one
contract for the host, one u32 column per bar, whatever the sink shape.

## 9. Sequence (each step: commit + gates + adversarial 2-CLEAN)

- **A** — runtime values: pinned `up`/`down`/`neutral` consts lowered; `select` (exists) ⇒
  `color bars: if cond then up else down` RUNS; interp ≡ WASM; gate a colour programme.
- **B** — constructors: `rgb`/`rgba`/`hsl`/`hex`/`withAlpha` (const-fold + runtime `pack`).
- **C** — OKLab `mix` (det-math), perceptual, I7-covered.
- **D** — lossless colour column serialization (`Uint32Array`, `na → 0`).
- **E** — data-complete def + lift the `indicator.ts` colorBars SKIP + `dir → colour`.
- **F** — host rendering capability + browser proof.
- **G** — the `{ color: }` plot channel + gradients / palettes (built on OKLab `mix`).
- **H — the generalist colour lot:** two halves with distinct gates.
  **H-a (1) OKLCH** — hue-preserving interpolation + `withHue/withChroma/withLightness`
  (unblocks the deferred boundary below). **The gate this design stated is LIFTED** (audit
  2026-07-25, proven by execution, not by reading): `atan2`, `sin` and `cos` are already
  exported by `src/indicators/lib/det-math.ts` *and* already lower end-to-end, bit-identical
  interp ≡ WASM (the `MATH_FNS` table in `dag.ts`); `cbrt` is not needed as a primitive — it is
  realised **odd** as `sign·pow(|x|,⅓)` and has been in production inside `mix` since step C (and `Math.cbrt` is
  banned by the det-math lint anyway); `asin`/`acos` are not used by OKLab↔OKLCH. Cost: an
  `oklchOps` builder over `oklabOps` (~30 lines of sub-graph, 0 new op, 0 new WASM emit site),
  4 namespace entries, the const-fold twins, goldens + mutants. **✅ SHIPPED 2026-07-25** as
  `color.oklch` · `withHue` · `withChroma` · `withLightness` · `mixHue` (hue-true, shortest-arc).
  `mix` (bare) stays the OKLab **Cartesian** interpolation and is untouched — `mixHue` is its
  polar sibling, not a corrected version, hence two names rather than a mode on one. Two laws
  worth carrying: an **achromatic** input has no hue (`withHue` leaves a grey intact; `mixHue`
  makes it **borrow** the other's hue, CSS Color 4), and the three `withX` are idempotent to
  1 LSB **only in gamut** — out of gamut the per-channel clamp is lossy (measured up to ~36 LSB
  on re-application). Gamut *mapping* stays out: it is a rendering policy, and in a dataflow
  sub-graph it would mean an unrolled bisection (~500 nodes). Both regimes are pinned by test.
  **H-a (2) palette generation** — `color.seq/div/cat/quantize` scheme builders over OKLCH.
  Genuinely gated, but **not by det-math**: this design justifies them by "the `viz.*` scales
  (display §4.7) get first-party schemes", and `viz.*` has **no implementation** — it is
  classified a post-v1 pillar API (`scripts/check-flux-docs.mjs:404`). Shipping (2) now would
  ship a producer with no consumer. **That gate was WRONG and is now lifted** (2026-07-25):
  `seq/div/cat/quantize` are pure functions, and their consumers shipped at step G — the plot
  `{ color: }` channel and `color bars:`. `viz.*` would be an ADDITIONAL consumer (its legend),
  never the first. **✅ SHIPPED 2026-07-25.** As-built, three decisions:
  - the scales carry the **DOMAIN** — that is their only reason to exist (a `seq(t, a, b)` on an
    already-normalised `t` would be `mixHue` under a second name). Authors hold a RAW indicator
    value, and normalise-then-clamp is exactly what one gets wrong by hand;
  - **no named scheme tables** (`"viridis"`): the point of those schemes is perceptual
    uniformity, which OKLCH gives by construction. We generate, we do not store. `cat` is
    therefore the *principled* construction — n hues evenly spread on the wheel at the base's
    lightness and chroma — and says so, rather than posing as a hand-tuned Tableau10;
  - the domain positions are **alpha** params (the `clamp(x, lo, hi)` precedent), so colouring
    by a PRICE, a VOLUME or a delta works; `quantize` **rides** its value's kind. Restricting
    them to `num` was caught by the doc gate, which refused the design's own example.
  **H-b (ungated — pure channel arithmetic) — ✅ SHIPPED 2026-07-25.** (3) **WCAG helpers** —
  `color.relLuminance(c)` (the step-C linearization exposed; needs only `pow`) and
  `color.contrast(a, b) -> ratio` (authors validate their palettes at compile; a11y-depth
  consumer, display §10.3); (4) **compositing algebra** — `color.over(a, b)` (Porter-Duff
  source-over, straight-alpha) + `multiply/screen/overlay`. All pinned + goldens; still 8-bit
  sRGB (the HDR boundary stands). As-built, three decisions worth carrying:
  - **surface = a `color.*` NAMESPACE**, not flat builtins. Not a preference — flat, `screen`
    as an ident is already `[ErrFirewall]` (a presentation signal), `over` is a contextual
    grammar keyword (`OverClause`), and `contrast`/`over` are legal user `def` names. A
    `color.f(…)` call **already parses** (`MemberExpr`) ⇒ **no grammar change**, the frozen
    grammar is never reopened. `color` also gets the `tree`-style shadow guard on both sides
    (infer + dag): it is a natural binding name, so a bound `color` reverts to a plain receiver.
  - **one law for all four members** — the W3C "Compositing and Blending" form, straight alpha,
    in **sRGB** (CSS/canvas convention and the host's GPU blend; `mix` stays the only perceptual
    operator, in OKLab). `over` is that law at blend `normal`; two opaques degenerate to exactly
    `B(Cb,Cs)`. Both properties are tested, not asserted in prose.
  - **realisation** — sub-graphs of existing ops mirroring the TS twins, like `mix`: **0 new dag
    op, 0 new WASM emit site, no manifest/def field** (so existing packs stay byte-identical by
    construction). Gate I7 then holds for free.

## 9bis. S10 — the colour channel leaves the plot ✅ SHIPPED 2026-07-26

The §10 boundaries below said the `{ color: }` channel was plot-only, that marks were
uncoloured, and that a colour under MTF-lock fell back to the base colour. **An opening audit
by execution found the third claim already false** (`lockedColorCol` + `mtf.colorSeriesFor` had
shipped under a later owner GO, with a non-repaint index remap) and the second only half true
(the *lowering* already produced the colour column; only the host stage dropped it). What
remained is now shipped, in three volets — design note
`scratchpad/S10-couleur-hors-plot-design.md`:

- **S10.1 (language)** — the plot-only guard is lifted. `mark <cond> { color: }` and
  `fill lo..hi { color: }` carry the channel exactly as `plot` does: a u32 column appended after
  the data columns, `colorIdx` pointing at it (1 for mark, 2 for fill). Zero grammar change —
  `color:` was already parsed on all three blocks. What the guard protected is still protected,
  by the channel's type-check rather than by the guard: `color: 30..70` remains `[ErrArg]`, never
  a silent no-op. The append is now **one method with three callers** (`Lower.colorChannel`);
  three copies would all have produced "a colour column" and diverged only in the
  `colorIdx`/`deps` alignment — invisible here, fatal far downstream.
- **S10.2 (display)** — `def.perBarColor` is emitted for every sink carrying a `colorIdx`, with
  no mode boundary: pane, overlay, **marks** (the lifted v1 skip) and **band**. One contract for
  the host: *here is each bar's colour*; the renderer decides what to do with it. This volet also
  closed an armed trap: `def.band` was predicated on `sink.deps.length === 2`, and a coloured
  fill has **three** deps — the band would have vanished silently. The predicate reads `nSeries`.
- **S10.3 (host)** — two new geometries in the bucket-by-colour idiom. **Markers**: same glyphs
  (`markerGlyph` extracted so the coloured variant cannot drift from `markersPath`), grouped by
  colour; a glyph is independent, so no seam. **Band**: the `bandPath` polygon cut at colour
  changes, with the **same segment convention as coloured lines** (segment `[i−1 → i]` takes bar
  `i`'s colour) and a **shared edge** between runs — disjoint runs would leave a one-pixel strip
  of background between colours. `perBarColor` absent, or an all-`na` channel, renders
  byte-identically to the uncoloured path: a channel that says nothing changes nothing.

Two as-built consequences, pinned by test rather than left accidental:

- **A coloured `fill` colours its two boundary lines too.** A `fill` sink already emits its
  bounds as series; there is no second colour to give them. One statement, one colour, one
  visual object.
- **The band keeps its CSS translucency** (`path.flux-fill { opacity: 0.10 }`): the channel
  changes the *hue*, not the transparency, and an author alpha rides `fill-opacity` on top —
  the same composition the uncoloured band has always had.

Every downstream consumer was verified rather than assumed: no validator, serializer or pack
stage special-cases `colorIdx` by sink kind — they are all driven by `deps`, which is exactly
why the column "rides deps". I7 (interp ≡ wasm ≡ live, byte-for-byte) and the full pack
round-trip (manifest → module → `verifyPack`) are now exercised on **both** new sink shapes,
not inherited from the plot case.

## 10. Deliberate boundaries

- `#rrggbb` grammar literal — deferred (frozen-grammar 0-conflict re-verification); `hex("#…")` covers it.
- ~~OKLCH / hue interpolation — gated~~ **✅ SHIPPED (§9 H-a).** Two gates this document posed were
  both found FALSE and lifted: the det-math one (`atan2`/`sin`/`cos` are present and bit-exact;
  `cbrt` is realised odd via `pow`), and the palette one — the scales were said to be frozen for
  want of a `viz.*` consumer, but they are PURE functions whose consumers (`{ color: }` and
  `color bars:`) shipped at step G. `viz.*` would be an *additional* consumer, never the first.
  Ships: `color.oklch` `withHue` `withChroma` `withLightness` `mixHue` `seq` `div` `cat` `quantize`.
- **Gamut *mapping*** (chroma reduction for out-of-gamut OKLCH) stays out: it is a rendering
  policy, versioned and debatable, not value algebra — and in a dataflow sub-graph it would be an
  unrolled bisection (~500 nodes). Per-channel clamp ships, like the whole lot. The three `withX`
  are therefore idempotent to 1 LSB **in gamut only** (measured: up to ~36 LSB out of it).
- **Named scheme tables** (`"viridis"`, `"RdBu"`) stay out: their point is perceptual uniformity,
  which OKLCH gives by construction — we generate, we do not store tens of kB of frozen data. If
  a *named* scheme ever becomes necessary it enters as a separate pinned table, not as a builtin.
- **Read accessors** (`color.lightnessOf(c) → num`) — not written: nothing asked for them, and
  `relLuminance` already covers the a11y need. To open when a consumer appears.
- **Windowed colours — ✅ SHIPPED (S11).** Was the last open §10 item, and a *performance* one:
  nothing wrong rendered, but the colour channel replayed the whole dag over the whole history at
  every data revision (≈1 µs/bar — 7.6 ms at 5 k bars, 20 ms at 20 k, 100 ms at 100 k), because a
  u32 cannot round-trip through the engine's f32 column transport.

  The fix does not add a second windowing machine. **The colour is not a separate thing to be
  synchronised with the series — it is another output of the same computation, so it travels on
  the same wire.** The engine already replays this dag, on this module, in this state, for the
  same def's series; `recAdvance` already reads `mod.current(sinkIdx, j)` per series, and the
  colour column sits at index `seriesNames.length` — one more read per emitted bar. The f32
  obstacle is *lifted*, not worked around, by a lossless **24/8 split** (`indicators/color-split.ts`):
  `rgb = c >>> 8` (≤ 0xFFFFFF < 2²⁴) and `a = c & 255`, each exactly representable in f32. The
  split is semantic rather than arbitrary: the renderer's "is there an override?" test is
  `(c & 255) === 0`, read straight off the alpha column.

  Measured end-to-end through the real engine — and the new figure includes the **series** pull,
  so it is the complete per-render cost: **1.2 ms, flat** at 5 k / 20 k / 100 k bars (×6, ×18,
  ×82). Consequence beyond speed: the colour **cannot** be a stale window's, by construction —
  same replay, same result set, same pull. The worst failure class is removed structurally, not
  by discipline. Host-side, the five render sites stopped indexing an array and now ask a reader
  `colorAt(bar)`, so the regime (windowed / MTF-lock / full run) is invisible to them and the
  predicate is self-describing: the columns are there, or they are not.

- Theme / CVD palette *definition* — a host concern; analysis emits `dir` / pinned colours, the host maps.
- Wide-gamut / HDR / premultiplied alpha — beyond charting; 8-bit straight-alpha sRGB ships.

---

> **Implémentation — partage de code (à lire AVANT d'implémenter ce plan)** : [`DESIGN-flux-factorisation.md`](DESIGN-flux-factorisation.md) — carte des patterns transverses & de leurs propriétaires (slotmap → app-plane §5b · codec → net §3/§4.4 · as-of / arène / tag-algèbre / FDK §4.6.3 → lang). **Référencer un propriétaire, jamais dupliquer** (le partage relève de la correction I7, pas du DRY).
