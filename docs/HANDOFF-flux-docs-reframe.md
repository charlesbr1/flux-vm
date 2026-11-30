# HANDOFF — Flux docs reframe + experience redesign (LIVE session state)

> **Purpose.** Complete state of the Flux documentation reframe + UX-redesign program, written
> before a context compaction so nothing is lost. After the compaction, RE-READ this file to
> reload the full state. Durable vision facts also live in memory `project_flux_vision.md` and
> `project_flux_execution_tiers.md`; THIS file is the program's live working state.
> Chat = French; repo docs = English.

---

## 0. THE ONE-LINE STATE

Reframing Flux docs from "charting DSL look / research-language feel" → "general-purpose,
total, deterministic language for streaming compute + typed UI, charting = flagship", making
the doc **accessible + wow + demo-driven**, and shipping it to **flux.xmit.dev**. Design vision
is **ratified**. Two background workflows are **running**. The deploy target is **`docs/site`**,
NOT the `docs/flux` corpus I reframed first.

## 1. THE RATIFIED VISION (owner-approved 2026-07-19)

Flux is a **total, deterministic, capability-safe language for streaming computation AND typed
UI**, compiled to **WebAssembly + GPU**. One dataflow VM spans **compute → show → animate →
interact**. NOT "a charting DSL/app" — never describe it that way.

- **3 pillars:** (1) streaming compute **[REAL]** · (2) bounded data & collections **[Post-v1,
  needs Étage-1 runtime loops]** · (3) typed GPU-native UI / **islands** **[chart REAL; typed
  style vocabulary landing]**.
- **The moat (category contrast, name no product):** one language in place of a stack — a UI
  framework + a chart library + a 3-D library + a state manager + a sanitizer. Properties a
  stack can't give: totality · byte-identical determinism (I7 → replay/anti-cheat) ·
  zero-alloc/bounded memory · capability-safety (untrusted UGC by construction).
- **Islands model** (Astro-like, don't name Astro): static HTML shell (SEO) + interactive
  `<div>` Flux islands rendered by the real engine. **Dogfood** = the site's live islands
  (hero/playground/live examples), not the static shell.
- **Flagship = financial charting** (origin + proof of power); a domain that rides ON TOP.
  Two baked assumptions to keep as flagship fingerprints (do NOT rewrite): the 6 OHLCV source
  columns; the `morph chart` transition literal.
- **Security by construction:** free CSS/HTML string is the ONE injection surface — structurally
  absent. Visual richness = **typed style props** the host applies, never a string.
- **"no framework to import" was REMOVED** (owner: imprecise — Flux HAS a framework, it's the
  language). Keep the moat "one language instead of a stack"; drop the "no framework" flex.

## 2. THE TWO-TREE STRUCTURE ⚠️ (critical — the deploy target)

- **`docs/flux/`** = the technical **corpus** (book/reference/fdk/guides/internals). Governor:
  `docs/flux/STYLE.md`. Gated by `check-flux-docs.mjs`. **My first reframe workflow edited THIS.**
- **`docs/site/`** = the **DEPLOYED SITE**. `scripts/build-flux-site.mjs` renders `docs/site/*.md`
  (per `docs/site/manifest.mjs`) → `_site/` → **flux.xmit.dev**. Governor: `docs/site/VOICE.md`
  (which **inherits** STYLE.md). It is a REORGANIZED, learn-first tree:
  - `docs/site/guide/00-15` — 16-page narrative Guide (00-vision → 01-what-is → 02-why-built-this-way
    → 03-your-first-session → 04-streams-delay-state → 05-kinds → 06-more-than-one-clock →
    07-signals-marks-alerts → 08-the-four-planes → 09-a-scene-that-moves → 10-building-an-application
    → 11-determinism-replay-trust → 12-working-in-the-editor → 13-cookbook → 14-what-flux-doesnt-do
    → 15-where-to-go-next).
  - `docs/site/support/` — faq, glossary, guarantees.
  - `docs/site/reference/{language,spec,fvm,fdk}/` — the reference (manifest disposition
    `moved`=seeded copy of docs/flux, `compose`=authored).
  - `docs/site/landing.md` — the landing (ALREADY well-aligned to the vision).
  - `docs/site/manifest.mjs`, `docs/site/MANIFEST.md`, `docs/site/VOICE.md`.
- **KEY:** `docs/site` pages are INDEPENDENT files (scaffold-seeded from `docs/flux`, then hand-
  cohered). Editing `docs/flux` does NOT flow into them. **To reframe flux.xmit.dev, `docs/site`
  needs its OWN reframe.** VOICE.md already codifies the accessibility layering (Guide=narrative/
  one-runnable-idea/link-down; Reference=terse; fixed cross-link banners "The formal rules →" /
  "New here? Start with Guide §N →") — so the accessibility overhaul mostly ENHANCES an existing
  gentle structure. **DEPLOY = `docs/site`.**

## 3. DESIGN VISION (ratified)

- **Artifact (the visual target):** https://claude.ai/code/artifact/58c66e03-9b2a-4d3a-8779-7930dcd8945b
  — landing live-dataflow hero (data pulses through a typed graph → rendered surface), three-door
  IA (Learn/Reference/Playground), plane colour-coding, code-|-render demo split, honest status matrix.
- **Design language:** mint `#22d3a3` / text-mint `#17a583` on charcoal; house diagram palette
  (warn `#d96b76`, grey `#7f8b96`); travelling-pulse motion; plane hues (ANALYSIS mint · CANVAS
  amber · TRANSITION slate-blue · APP rose); dark-first + light; reduced-motion-safe.
- Owner: "I love it, everything else is perfect" (after removing "no framework to import").

## 4. THE GATES (non-negotiable — NEVER silence)

Run before claiming done. Memory: "gate — JAMAIS la faire taire."
- **`node scripts/check-flux-docs.mjs`** (targets `docs/flux/`, 6 legs): PARSE · **INFER (only
  type-checks the ANALYSIS plane — a stray domain var `temperature`/`sensor`/`cell` = KIND fail;
  for neutral runnable code use `app{}` blocks OR `Map./Set./Deque./Tree./Vec.` (auto carve-out,
  parsed+arity not kinded) OR `<!-- flux:fragment -->` (narrow: "not a program"))** · ARITY · **BANS
  (literals forbidden: `pine`, `tradingview`, `unlike other languages`, `blazing`, `world-class`,
  `state of the art`, `simply`, `≫`)** · LINKS (internal .md + #anchors resolve; renaming a heading
  breaks incoming anchors) · INLINE.
- **`node scripts/check-flux-svg.mjs`** (67 SVG): viewBox 960 · house palette (mint/warn/grey,
  arrowhead colour = line stroke) · CSS-only motion with `@media (prefers-reduced-motion: reduce)`.
  Create the figure BEFORE referencing it.
- **`node scripts/build-flux-site.mjs`** → `_site/`, then **`node scripts/check-flux-links.mjs _site`**
  and **`node scripts/check-flux-site.mjs`** (structure · PRESERVATION [every docs/flux source cited
  as a source of some site page — de-skew ≠ remove a source] · figures · nav).
- Whether `docs/site` is gated by check-flux-docs is TBD (the site-understand workflow is checking).

## 5. TRUE FACTS TO ENFORCE (fact-verification — the ~17 erratums, doc ahead of engine)

From `docs/site/VOICE.md` honesty guardrails — verify every claim vs `src/flux`:
- **Render (CORRECTED, source-grounded via `src/chart-3d/webgpu/renderer.ts` + `src/flux/display/*`;
  authority `docs/DESIGN-display.md:32-65`):** ALL graphics render on **WebGPU** — ONE GPU backend.
  **2-D is the flat β=0 case of the same engine** (no Canvas-2D path, no SVG-2D series fallback; a
  dormant SVG candle path survives ONLY as the headless CI / SSR-OG oracle, `candle-representation.ts:11`).
  The **host chart composites its chrome — axis ticks, price/time labels, drawings — as SVG** over the
  transparent WebGPU canvas. A Flux **scene's OWN text is GPU-drawn (SDF atlas, `scene-hosts-browser.ts`),
  NOT DOM.** ⇒ the honest hybrid boundary is **chart-chrome(SVG) vs GPU-surface(series+scene)**, NOT the
  blanket "graphics WebGPU / text DOM/SVG". User-facing safe form: *"graphics on the GPU (WebGPU); crisp
  SVG chrome — axes, labels, drawings — composited around them."* NEVER "2-D through Canvas" (wrong twice),
  NEVER "all text is DOM/SVG". The imprecise claim lives in `docs/DESIGN-flux-docs-site.md:145,293` +
  `00-vision:38-42` (both trees) + the artifact — fix each in its phase (`DESIGN-flux-docs-site.md` is
  edited by w2d03j7g1 → reconcile after it lands).
- **Determinism = DRAW-LIST level (numbers/scene), NOT pixels.** Sealed plan (JCS) × byte-identical feed
  × pure IEEE-f64 (**no `Math.*`**) ⇒ **byte-identical numeric draw-list, interp ≡ WASM** (`draw-list.ts:35-42`);
  the SAME draw-list feeds both the canonical encoder (oracle/goldens/replay) and the WebGPU renderer, which
  merely projects it to instances. Pixels may vary by GPU (a headed real-GPU pixel-oracle is FUTURE). Never
  "identical pixels".
- **Mount primitives (WS5 blueprint):** `createChart(el,config)` @`src/chart/index.ts:124` (builds the SVG
  scaffold; WebGPU opt-in via `default3D`/`mode3d`) + `mountFluxSceneOverlay(opts)` @`src/flux/display/scene-mount.ts:85`
  (transparent WebGPU canvas over the SVG, own GPUDevice, driven by the chart bus; real caller
  `src/flux/editor/editor-shell.ts:253`). `flux-service.ts` = the WASM compile/compute service (worker),
  NOT a mount. ⚠ **NO generic `<div data-flux>` island hydrator exists** — "island auto-boot" is a docs
  ASPIRATION. WS5 must WRITE the client mount glue: scan demo `<div>`s → build-time-compiled pack (via
  `compileFluxIndicator`) → `createChart` + `mountFluxSceneOverlay`, with a graceful no-WebGPU fallback.
  GPU render already proven end-to-end by `tests/gpu-oracle/flux-scene.spec.mjs`.
- **"the win is the datapath, not the engine"** — no "near-native", no "guaranteed 60 FPS"
  (work is compile-budgeted/counted `[ErrSceneBudget]`, degrades deterministically).
- Capability sandbox/app-plane = sealed DESIGN (state as designed properties + Post-v1/Reserved labels,
  don't hedge "not shipped" in body prose, don't claim battle-tested).

## 6. WORK DONE THIS SESSION (file changes)

- **CREATED `docs/flux/book/00-vision.md`** — the SSOT vision page. Gate-clean. "no framework"
  removed. ⚠ STILL NEEDS: render-hybrid fix (its "2-D through Canvas, 3-D through WebGPU" → the
  WebGPU-graphics + DOM-text hybrid).
- **EDITED `docs/flux/STYLE.md`** — §1 positioning + operational honesty rule (prose generalist,
  runnable analysis samples stay charting, category-contrast allowed, status labels); §2
  category-contrast carve-out; §4 frozen vocab (island/scene/view/style prop/viz); §3 file-map
  adds 00-vision. Gate-clean (0 defects from my changes).
- **EDITED `docs/site/VOICE.md`** — positioning-inheritance note (3 pillars + moat) + two honesty
  guardrails (typed-style-props-never-a-CSS-string; islands & dogfood).
- Design-vision artifact published (URL in §3), edited to drop "no framework to import".

## 7. RUNNING WORKFLOWS (background — CHECK on reload with TaskOutput({task_id, block:false}))

- **`w2d03j7g1`** — **docs/flux reframe + 3 review passes** — RUNNING at last check. Wire (00-vision
  into manifest) → 8 rework agents (readme+fdk-index / display+canvas / book-01-04 / book-03 /
  guides / book-02+refs / fdk-light+refs / site+design) → 3 adversarial review passes with fixes.
  Script: `<session>/workflows/scripts/flux-docs-reframe-wf_784df68e-e14.js`.
  It edits `docs/flux/*` + `docs/site/landing.md` + `docs/DESIGN-flux-landing-ux.md` +
  `docs/DESIGN-flux-docs-site.md` + (Wire) `docs/site/guide/00-vision.md`.
- **`whpnek7hf`** — **docs/site understand** (read-only mapping of the deploy tree) — RUNNING.
  Returns a docs/site reframe map (per-page verdicts + pillar-3 injection + fact-issues +
  accessibility + live-demo placement + landing plan + gate constraints + "no framework" list).
  Script: `<session>/workflows/scripts/flux-site-understand-wf_88066b1d-2ea.js`.
- **`wevdfg0d4`** — docs/flux understand — DONE. Map saved at
  `<session>/tasks/wevdfg0d4.output` (per-page reframe map for docs/flux; the reframe workflow used it).
- `<session>` = `/private/tmp/claude-501/-Users-skirb-Documents-m0trading-game-draft/89d5d0b3-59bb-454e-a38e-10de5ecbbd15`.

## 8. THE PLAN / SEQUENCE (phased program)

1. **`docs/flux` reframe** (`w2d03j7g1`, running) → my **FINAL PASS**: run all gates; sweep
   **"no framework" flex** (docs/flux/03-getting-started, reference/canvas + wherever) → precise
   moat; **render-hybrid fix** (00-vision + throughout); fix pre-existing gate defect
   **`cookbook.md:313 [ErrUnbound] « last »`**.
2. **`docs/site` UNDERSTAND** (`whpnek7hf`) lands → gives the deploy-tree map.
3. **`docs/site` REFRAME** (the deploy-critical + accessibility pass) against that map + VOICE.md:
   vision (charting→generalist) + pillar-3 (islands/GPU/dogfood/typed-props) + **fact-verify** (17
   erratums, render-hybrid, determinism) + **accessibility** (keep the gentle Guide, add on-ramps)
   + the **"no framework" sweep** (docs/site residuals: guide/09, guide/00-vision, reference/spec/canvas).
   NEVER trash deep content — re-tier + on-ramp. Author keystones myself; fan-out the rest; 3 review passes.
4. **WS4 schemas/animations** (house style, interactive figures — kind-lattice, one-arrow-five-readings,
   four-planes firewall as live islands) woven into the reframe.
5. **WS5 live demos** — build-time compile ` ```flux demo ` blocks (reuse check-flux-docs compile
   infra) → WASM pack → client mounts via `createChart(el, config)` / `scene-mount` → renders
   (WebGPU graphics + DOM text, ~113KB runtime, no compiler shipped, SEO-friendly). Editor-embed
   playground for hero + a "try it" page. Scoped to the runnable subset (ANALYSIS/chart TODAY),
   grows as P3-T7/P4/Étage-1 land. Smoke-test = "add one compiled demo to the site build."
6. **Build `_site/` + all 5 gates green → DEPLOY `docs/site` to flux.xmit.dev.**
7. Design-system uplift of `build-flux-site.mjs` shells to the ratified design language (the artifact).

## 9. Site de présentation

Documentation en ligne sur [flux.xmit.dev](https://flux.xmit.dev/).

## 10. PENDING / OPEN ITEMS

- Task list (5, tracking docs/flux rework): #1 cookbook (in_progress) · #2 faq · #3 glossary ·
  #4 editor · #5 guarantees.
- Fix `cookbook.md:313 « last »` (pre-existing gate defect).
- "no framework" sweep (both trees). Render-hybrid fix (00-vision + artifact + docs/site).
- Verify whether `docs/site` is check-flux-docs-gated + how it re-syncs from docs/flux (if at all).

## 11. BROADER ENGINEERING CONTEXT (earlier this session — see project_flux_execution_tiers.md)

- Flux compiles to a fully-UNROLLED scalar CIRCUIT (not code-with-loops). Data size = circuit
  size; the wall is binaryen compile-time + per-frame exec, NOT RAM. `MAX_NODES=3072`,
  `VEC_SORT_MAX=32`, `N_MAX=10000/100000`.
- **Étage 0** (SoA node storage + kill the `JSON.stringify(o)` per-node CSE key at dag.ts:234 →
  integer key) — unconditional, but corrects the WRONG axis (not data). **Étage 1** (bounded
  runtime loops + arena; vec/container = runtime value; map/fold/loop/sort/Map.get = 1 node emitted
  as a real wasm loop bounded by const cap) = **THE KEYSTONE** — unblocks sort 10k, median any
  window, real O(log N) collections, `loop(N)`, vec-in-state; preserves I7/A13/zero-alloc (cap
  const); reuses the roll/unroll byte-identity already proven for kernels (wasm.ts:631); old
  unrolled code = CI oracle. **Étage 2** (dynamic heap) = NON-GOAL. **Refactors (Étage 0/1 +
  syntax) gate the remaining API writing** (owner) — don't build more APIs on the unroll model.
- **Syntax:** for-comprehension braces `for x in xs { … }` (candidate, parser-only, reuse UiBlock);
  block-body `def f = { a=…; result }` **ALREADY WORKS** (BlockExpr C35, verified by compiling);
  paren-less lambda `x -> body` + placeholder `_ + 1` **ALREADY WORK** (verified); match guards +
  or-patterns (medium, semantic); deep nested patterns (medium-high, deferred, Maranget
  exhaustiveness); numeric separators `1_000_000` + block comments `/* */` (easy, lexer-only,
  currently ABSENT); `&&`/`||` (trivial alias, low value — keep `and`/`or`). First-class functions
  = REJECTED (no arrow kind in kinds.ts; breaks totality/cost-bound).
- **flux-lang state:** editor DONE; flux-lang almost done (P4 missing, P3 on last step T7 = big,
  carries deferred); chart engine (apichart refonte) almost done.
- **Bundle sizes (real `_dist`):** Flux-UI ~113KB gz · full app-chart ~700KB gz · compiler+binaryen
  ~2.5MB gz (WORKER-ONLY, lazy, never on render path). `<div>` drop-in viable.
- **Render-in-div API:** `createChart(el: HTMLElement, config)` confirmed (`src/chart/index.ts:124`)
  + `scene-mount.ts` + `flux-service`. NO dev-server script (demos piggyback the build).
- Text pillar = fixed-grammar codecs (Md etc.), NOT regex (A12 permanent); needs Étage 1.
- Strings today = only `str.v` + `fmt.*` (concat/format), no slice/len/replace (need runtime repr).

## 12. OWNER WORKING STYLE (this session)

Take-the-lead + ultrathink + use-many-agents + take-your-time + full-token-budget. Never trash
useful content; verify TRUE facts; accessible-to-everyone without losing depth ("not a research
language"). SOTA-polished UX + a "wow". Keystones authored by me, fan-out delegated, 3 deep review
passes. Chat FR, docs EN. Collegial teammate rapport — honest pushback valued (owner catches
imprecision; I verify by compiling, not asserting). Owner background: low-latency Java/C, GC-less,
lock-free/wait-free (Flux's zero-alloc/bounded/determinism DNA = the owner's engineering soul).

---

## 13. docs/site MAP — the Phase-B execution spec (whpnek7hf + render-grounding, BOTH LANDED)

Status: **`whpnek7hf` DONE** (map below; full text `tasks/whpnek7hf.output`, re-runnable via its scriptPath) ·
**render-grounding DONE** (fact corrected in §5) · **`w2d03j7g1` still running** (its 3 review passes; the 5
rework tracking-tasks all completed). Runnable TODAY = **ANALYSIS plane only**; CANVAS/TRANSITION/APP =
sealed design, staged. **⚠ GATE-GAP: no gate type-checks docs/site fences** (`check-flux-docs` targets
`docs/flux`; `check-flux-site` = structure/links only) — so site sample bugs are LATENT; fix by hand +
grounded in `src/flux`. (07:126 is uncatchable even by the checker: `live`=ErrUnbound.)

Execution in 5 blocks:
- **BLOC 1 — facts (gate can't catch):** `guide/07:126` `plot ema(live(close),20)` → **`plot live(ema(close,20))`**
  (firewall breach). · `guide/13-cookbook:366` `PlaySfx("reset")` missing cap → add **`sfx`** at `:359` ([ErrCapDenied]).
  · `guide/00-vision:38-42` render → the §5 hybrid; **broken links** `L21,124-125,132-135` → slugs
  (`/guide/02-why-built-this-way`, `/guide/08-the-four-planes`, `/reference/fdk/display`, `/reference/language/implementation-status`).
  · `landing:50-53` hero "runs as a live island" over-claims (wire the runtime OR conditional wording — the WS5 hydrator doesn't exist yet).
- **BLOC 2 — pillar-3 (islands/typed-props/dogfood):** name **island** + **typed style props vs CSS string** in
  `guide/09:177-188` (PRIORITY 1), `guide/10:203`, `guide/12` (body, not Post-v1 asides), `guide/08`, `guide/11`,
  `guide/15` (4th reading-door). · `support/glossary`: define the FROZEN surface-vocab (island/scene/view/style-prop/viz) — single-source-owner hole.
  · `landing` (~L142-148): state the **category moat** (UI framework + chart lib + 3-D lib + state manager + sanitizer) — absent from the #1 positioning page.
- **BLOC 3 — swaps + neutralize:** homogenize **"the bar"→"unit/step"** corpus-wide (models `04:17-22`,
  `spec/time-and-state:23-24`; gloss don't rewrite; charting SAMPLES stay). · `faq:90-134` non-goals 100%-trading → rebalance.
  · `landing:6-8` drop product **"Electron"** + speed adj **"desktop-grade… fast"** → "GPU-drawn, reproducible to the byte, safe".
  · **"no framework" ×3:** `00-vision:37-38` remove; `09:31` → "no animation framework"; `spec/canvas:25` → "no animation framework".
  · positioning ×2: `language/overview:67` + `fdk/overview:14` "not general-purpose" → scope the negation ("systems" / "standard library") to match VOICE.md.
- **BLOC 4 — accessibility ("not research-looking"):** lighten `guide/10` (densest — counter→slotmap→ABA→epoch→undo; link-down to `/reference/spec/app-plane`),
  `guide/06` (~6 formal ideas), `guide/09` (two-chapters-in-one), `guide/05` (defer the ⊔/⊤/⊥ lattice). Add a general-anchor sentence early in `guide/03`; generalize the "New here? Start with Guide §N →" up-banners.
- **BLOC 5 — live demos (WS5), biggest levers first:** ★ **editor-island** (`guide/12` — strongest dogfood; `src/flux/editor/` is real; today 2 static SVGs) + **hero `plot rsi(close,input(14))`** (landing/faq/cookbook). Then: error-demo `close+rsi(close,14)`→`[ErrDim]` (guide/02,05); one signal→3 sinks (`guide/07:56`); `scan` running-max (`guide/04`); replay (guide/00,11). **Staged — mark, don't imply runnable:** spring/ring/tween/morph (`guide/09`, `landing:159-161`), app counter (`guide/10:31`).
- **DO NOT TOUCH (honest anchors, already conformant):** `guide/14`, `support/guarantees`, `reference/conventions`, `fvm/*`, `guide/04`.

---

## RELOAD INSTRUCTIONS (after the compaction)

1. Read this file top to bottom.
2. Check the two running workflows: `TaskOutput({task_id:"w2d03j7g1", block:false})` and
   `TaskOutput({task_id:"whpnek7hf", block:false})`. If done, read their result/output; if running, wait.
3. When `w2d03j7g1` (docs/flux reframe) is done → do the FINAL PASS (§8.1): gates + sweeps + fixes.
4. When `whpnek7hf` (docs/site map) is done → launch the `docs/site` reframe (§8.3) using the map + VOICE.md.
5. Then WS4/WS5, build `_site/`, all gates green, and DEPLOY `docs/site` to flux.xmit.dev (CONFIRM the command, §9).
6. Update the persistent memory files (`project_flux_vision.md`) with any durable deltas.
