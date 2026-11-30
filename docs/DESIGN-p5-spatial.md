# DESIGN — Palier 5 « SPATIAL » (panequad · painter/relief occlusion · anchors · LOD · live)

> **Contract.** A grabbed pane lifts INTO the host chart cell's 3D scene as a textured quad —
> the pane's fourth matter state becomes REAL. Implementation design for
> `DESIGN-liquid-layout-engine.md` §7 + §7.1 (+ §2bis routes/matter, §11 « remonter », §12bis
> stash exclusions, §14 spatial[] lane, §15/§10.2 snapshot, §16/§16.1 budgets/governor, §22
> battery, H5 bar), **reconciled to the LIVING engine contracts** (every claim below was read
> in the code, not assumed). Display doctrine: flat default = zero depth/zero MSAA; closed-form
> easings; frame TOTAL median ≤ 8 ms; ≤ 128 MB GPU at rest; WebGPU mandatory.

---

## 0. Inherited facts (verified in the living code — do not rediscover)

| Fact | Where |
|---|---|
| Matter FSM SPATIAL rows COMPLETE: `LIFT_SPATIAL` guarded `hasHostCell` from solid/liquid/floating; `SURFACE`/`SURFACE_LOST` → floating; `requires(hostChartCell)` eviction; spatial `GRAB:'ignore'`; `initialMatterState('spatial')` | `src/layout/matter-state.ts:53-192` |
| Store lane COMPLETE: `SpatialPlacement {id, anchorMode, zNorm, billboard, anchor, keepAliveIfCulled}`, `SpatialAnchor` viewport `{cellFracX,cellFracY}` / chart `{bar,price}`, commands `lift-spatial` + `update-spatial`, total inverses, `placementOf`, detach | `src/layout/layout-store.ts:78-89,165,174,391-395,448-452` |
| `SpatialPane.setDepth` facade + `match()` bridge + `PaneState {kind:'spatial'}` | `src/layout/port.ts:110-164,313` |
| `camera.unproject(f,px,py,zR)` PURE analytic inverse (EVENT-TIME only) + `unprojectPlaneZ0`; `zLim = 0.6·d`; `w = 1−zR/d ∈ [0.4,1.6]` on the domain; depth row `m=−1/zLim, n=zLim/d`; clip-z `0.5·Zclip+0.5·w` | `src/chart-3d/camera.ts:117-118,126-142,182-244` |
| Two pipeline families on ONE device in ONE worker; `flat1x:true` descriptor axis DERIVES the msaa:1/no-depth twin (never hand-authored); `pick()` selects it under `flatMode` | `pipeline-descriptors.ts:291-297`, `renderer.ts:237,503` |
| Textured-geom precedent: kernel `sceneTex`, bgl `'uniformTex'` (group0 = shared dynamic uniform, group1 = texture+sampler), per-texture bind group cached in a WeakMap, TRILINEAR sampler already minted | `pipeline-descriptors.ts:250`, `pipelines.ts:59-68`, `renderer.ts:931-953` |
| Frame-lane precedent: `lastPrice` (re-posted whole on every redraw, ~10 floats) and `compares` (absent ⇒ byte-identical frame) | `draw-frame.ts:151-169`, `worker-protocol.ts:86-92` |
| Painter's order at flat is structural (less-families → main → chrome tail → panes); `setClip(null)` is a NO-OP (documented footgun — full-attachment reset = explicit `setScissorRect`) | `draw-frame.ts:189-374`, `renderer.ts:369-374` |
| Capture station SEALED: `CaptureController` (arm/cancel/confirmDrag/getView/onReady/notifyContentChanged/release), dirty-union with poison-to-full, in-place sub-write, texIds minted main-side, worker-side `TextureStation`, 64-px buckets / 64 MB / LRU-6 / 250 ms hysteresis | `capture-replay.ts:885-1380`, `compositor-client.ts:97-145`, `substrate-texture.ts` |
| `comp/pool-flush` (fired by skin-session's rest-disarm, 400 ms) DESTROYS the station's LIVE+FREE textures; `maxEntries = 6` LRU evicts by recency | `chrome-compositor.ts:648-651`, `skin-session.ts:412-421`, `capture-geometry.ts:32-40` |
| Cross-family seam precedent: `chartBackdrop` dep injected at the worker ENTRY (compositor samples the chart's `postTex`); `rendererOf(id)` introspection rider | `render-worker.ts:50-61`, `render-worker-core.ts:275-285` |
| Mips: NONE anywhere in the capture family; flux `loadAsset` chains OffscreenCanvas half-size + per-level `copyExternalImageToTexture`; the compositor owns a sampled format-crossing BLIT pipeline | `scene-hosts-browser.ts:182-205`, `chrome-compositor.ts:160-162,501-507` |
| Governor knob PUBLISHED unconsumed: `liveTexturePanes: 'live'|'badge'` (rung 2 flips `'badge'`); `makeCaptureBudget` + `CaptureBudget.shouldRecapture()` sealed seams | `quality-manager.ts:19,83,90`, `workspace-skin.ts:58-73` |
| Producer-extension precedent (the gel): optional session port + per-tick view + poll-in-tick + rest gating extended + calm/dispose fan-out | `skin-session.ts:107-130,472-490`, `tab-gel.ts` |
| Sealed-controller extension precedent: spread-and-override-one-method wrap (tee then delegate) | `layout-dom.ts:256-264,423-426` |
| Intent tee BEFORE the controller at boot: `onIntent: (i) => skin?.intent(i)` | `chart-boot.ts:364` |
| `hostChartCell` bus key EXISTS, **no publisher yet** | `context-bus.ts:52` |
| skin-session mints matter machines lazily AT GRAB (initial coerced floating/solid) — a spatial pane never grabs there ⇒ machine ownership stays disjoint by placement | `skin-session.ts:285` |
| H5 parity PROTOTYPE exists (β=0 painter≡depth byte-exact GPU readback + 0-depth-bytes structural probe + β>0 must-differ pin) | `tests/gpu-oracle/skin-lab/h5.spec.mjs`, `_harness_h5.html` |
| Harness patterns: machine-keyed goldens (self-agreement ×2, regional worst-window SSIM 0.98, in-test kill-probe) · node pass-graph fake-device encoder-log goldens · R16 RATIO estimator (K=4 paired alternating blocks, per-pair ratios, off≤0 discard, ≥3 valid) · real-input lm-workspace lane | `l6-settled.spec.mjs`, `chrome-compositor.test.mjs:16-139,577-703`, `l1-skin.spec.mjs:689-768`, `tests/lm-workspace.spec.mjs` |
| ⚠ Headless WebGPU renders 0 fragments for flat z=0 quads — EVERY pixel proof is headed-or-skip (paid trap) | `reference_headless_webgpu_flat_slab` + H5 harness |

**PANE_F32 `extra.yzw` riders:** this palier consumes **none** of them — the skin never draws
spatial panes and the lift handoff needs no skin knob (§7). The reservation survives intact.

**Two choices of the PRE-RECONCILIATION draft are REFUTED by the living contracts** (recorded
so no reviewer re-proposes them):
1. *«Spatial textures = station rider `mips:true`»* — the station is TRANSIENT by sealed
   design: `pool-flush` at every skin rest-disarm destroys live+free, and LRU `maxEntries 6`
   would evict parked panes' textures while visible. Residency is a different lifetime class
   → a separate resident store (§5).
2. *«The DOM `suspend()`s at lift»* — a LIVE spatial pane re-captures by REPLAYING the
   MEASURED boxes of a MOUNTED DOM (§5.4); suspend would kill re-capture. The content DOM
   stays mounted `visibility:hidden` (layout + AT + measure survive — the §22
   « capture-survit-hidden » row exists for exactly this). `suspend()` belongs to the CULLED
   LOD rung only (§8).

---

## 1. Architecture — ownership map

```
MAIN THREAD                                      RENDER WORKER (one GPUDevice, two families)
───────────                                      ──────────────────────────────────────────
layout-store  spatial[] (SSOT, sealed)           CHART family                COMPOSITOR family
     │ lift-spatial / update-spatial /            drawFrame(+spatial lane)    TextureStation (transient)
     │ float-pane(= surface)                      panequad pipelines ×2       SpatialTexStore (NEW, resident,
     ▼                                            renderer.drawPaneQuads        exact-size, mips L0+L1)
spatial-session.ts (NEW, T1 pure conductor)          ▲       │ spatialTexOf(paneId)   ▲
  poses · lift/surface anims (closed-form)           │       └────────← ENTRY seam ───┘
  LOD ladder + floor hysteresis                      │       (mirrors chartBackdrop, same device)
  dirty-recapture lane (D4 + governor)               │
  matter machines (initial 'spatial')                │ ToWorker 'frame'/'redraw' carry f.spatial
     │ onQuads(SpatialDraw[] | null)                 │ (re-posted whole — the lastPrice discipline)
     ▼                                               │
mode3d.setSpatialQuads(list) ────────────────────────┘
  (additive producer lane; scheduleRedraw coalesces; cameraParams() introspection for events)

workspace-skin (glue): Ctrl+drag / long-press routes → spatial preview; sealed drag-controller
  suppressed via the injected spatialRoute seam on the layout-dom wrap; adopt-at-lift.
chart-boot: publishes bus 'hostChartCell'; mounts the per-pane chrome entry (badge + a11y).
```

- **Tier law:** `spatial-session` (T1) never imports chart-3d — it emits plain `SpatialDraw[]`
  through an injected callback; `mode3d` receives plain data (no layout import). The families
  touch ONLY at the worker entry (§16 same-device invariant).
- **The quad is a CHART-family concern** (occlusion with candles is the point): a parked
  SPATIAL repaints ONLY because the chart repaints its scene, carrying the resident lane —
  zero own rAF, **rest-zero is structural, not scheduled**. There is NO standing
  frame-producer in this palier (relevant to the focus-upgrade question, §14).
- v0 host cell = the FIRST registered chart (the redirect-table precedent); multi-chart id
  threading is palier 6 (left open deliberately).

---

## 2. Slice map (each sealed 2-CLEAN before the next)

| Slice | Content | Touched |
|---|---|---|
| **S1** | Store hardening: reducer refuses non-finite zNorm/anchor; restore re-clamp pass (zNorm→[−1,1], cellFrac→[0,1], non-finite chart anchor ⇒ pane falls back to float — the FancyZones lesson); `SpatialPane.setDepth`→`update-spatial` wiring audit; surface round-trip tests | layout-store (additive), port audit |
| **S2** | Gesture routes: Ctrl on drag-start, long-press latch, kbd-lift; `spatialRoute` seam on the layout-dom controller wrap; `.can('LIFT_SPATIAL')` affordance; REAL-input reachability proved BEFORE wiring (I3 law) | layout-dom (seam), workspace-skin |
| **S3** | THE ENGINE (hard slice): `panequad.wgsl` + kernel + ONE descriptor row (flat1x twin derived); `SpatialTexStore` + `comp/spatial-*` + entry seam `spatialTexOf`; `renderer.drawPaneQuads`; `GpuFrame.spatial` lane + painter insertion flat/relief; `mode3d.setSpatialQuads` + `cameraParams()`; node pass-graph goldens + H5-extension parity golden + R16 ratio gate | chart-3d/webgpu/*, chrome-compositor, mode3d |
| **S4** | Anchors + depth + « remonter »: viewport↔chart toggle (event-time unproject), depthMap lift law, re-grab in-plane, Ctrl+wheel scrub, floor SIGNAL (projected minor axis + hysteresis), surface closed-form + Escape/kbd; spatial-session core (preview→commit-at-release, machines, eviction) | spatial-session (NEW), glue |
| **S5** | LOD ladder + lifecycle: full→proxy→point→culled+`suspend()`/auto-`resume()`; proxy node; culled stays PLACED in spatial[] (never stash/MRU); `keepAliveIfCulled` default OFF; rest-zero proofs | spatial-session, port lifecycle |
| **S6** | Live re-capture: notifyPaint/reconciler dirty rects → D4 sub-writes (<50 % dirty in <10 rects ⇒ sub-write else full) + scoped L1 refresh; governor cadence (`CaptureBudget` + CONSUME `liveTexturePanes`); saturation ⇒ snapshot + « live » badge VISIBLE | spatial-session recapture lane, chrome entry |
| **S7** | Integration + E2E: `hostChartCell` publisher, boot wiring, chrome entry (badge + roving a11y), restore-at-boot, lm-workspace real-input lift (Ctrl+drag + touch long-press + kbd), headed goldens (parity, park-rest-zero, LOD steps, badge), Calme run, campaign close | chart-boot, tests |

Difficulty map: S3 is the spine (longest seal expected); S5/S6 are lifecycle-correctness
heavy; S1/S2/S4 ride proven patterns. **Left for palier 6:** multi-chart threading, per-cell
streams, drawScene factoring, the standing at-rest focus-upgrade (owner-ratified at S0).

---

## 3. The panequad contract (S3)

### 3.1 Kernel + descriptor (ONE row, two families by derivation)

```ts
// KERNELS (pipeline-descriptors.ts) — the sceneTex idiom:
panequad: { cat: 'geom', module: PANEQUAD_WGSL, buffers: [particleQuad, panequadInst],
            bgl: 'uniformTex', label: 'panequad' }

// PIPELINE_DESCRIPTORS — one row; the flat twin is DERIVED (state cannot drift):
{ cat: 'geom', key: 'panequad', kernel: 'panequad', blend: 'premult',
  depthTest: 'less', depthWrite: false, cull: 'none', flat1x: true }
// + 'panequad' appended to FLAT1X_KEYS (the runtime pin keeps type ≡ flag ≡ built).
```

- **Relief family** (msaa:4 + depth): `less`, no write, premultiplied, drawn AFTER the
  opaques — the exact §7.4 β>0 family; the candles' written depth rejects quad fragments
  behind opaque bodies per-pixel.
- **Flat family** (derived twin, msaa:1, NO depth): occlusion = painter's order (§4).
- Call sites use `pick(pipelines.panequad, 'panequad')` — zero branching, the candle idiom.

### 3.2 Instance stream (`panequadInst`, 24 f32/quad, stepMode 'instance')

| f32 | field | notes |
|---|---|---|
| 0-1 | `anchor` vec2 | **world CSS px** (chart-anchored — CPU-mapped from (bar,price) through the frame's main viewport affine at frame build; the CPU sort needs the geometry anyway) or **screen CSS px** (viewport-anchored) |
| 2-3 | `halfSize` vec2 | CSS px at THIS frame (LOD/data scaling resolved by the producer) |
| 4 | `zR` | rotated-space depth, ALREADY clamped ±zLim CPU-side |
| 5 | `mode` | bit0 anchor space (0 viewport / 1 chart-world) · bit1 billboard · bit2 flat-color (point rung — FS skips sampling) |
| 6-9 | `uv` vec4 | content sub-rect; full [0,1] for exact-size store textures (kept for generality) |
| 10 | `mipBias` | DOF whisper — CPU-clamped ≤ +1.0 AND shader-clamped `min(bias, 1.0)` (a wrong CPU value can never blur text — doctrine); 0 for focused/hovered; 0 under « Calme » |
| 11 | `opacity` | premultiplied global multiplier (far-atten × lift anim); 1 = IEEE identity |
| 12 | `radiusPx` | rounded-corner mask radius |
| 13 | `bandPx` | frost rim band width (0 ⇒ none) |
| 14-15 | `restHalf` vec2 | rest half-size (bevel/band scale stays pose-independent — consumed at the S4/S5 LOD rungs; S3 packs restHalf == half) |
| 16-19 | `accent` vec4 | rim / flat-color RGBA (straight alpha) — vec4-aligned |
| 20-23 | reserved | written 0 — one stride, later riders never re-bump (the PANE_F32 lesson) |

N ≤ 8 quads ⇒ ≤ 768 B/frame, FULLY re-uploaded through `vData('panequad', …)` — no dirty
machinery (tracking would cost more than the upload).

### 3.3 WGSL (one module, both families)

- **VS, viewport-anchored** (bit0=0): DIRECT clip emission — the §7.1 ~10-flop formula:
  `w = 1 − zR/d` · `ndcA = (2·ax/cw − 1, 1 − 2·ay/ch)` · `ndcH = (2·hx/cw, 2·hy/ch)` ·
  `clip = vec4((ndcA ± corner·ndcH)·w, 0.5·(m·zR + n) + 0.5·w, w)`. Pixel stationarity and
  fixed size are EXACT BY CONSTRUCTION (zero matrix round-trip wobble — the §22
  billboard-stability row).
- **VS, chart-anchored** (bit0=1): billboard (bit1=1) — project the anchor through `M` (the
  candles' exact path: parallax correct), expand ±halfSize in screen space at the anchor's
  `w`; non-billboard (bit1=0) — corners in WORLD space `(ax±hx, ay±hy, zWorld)` through `M`
  (the quad orbits/tilts with the scene).
- **Uniform** (the shared 48-float dynamic-offset block, per-draw — each kernel interprets
  the block its own way, candle precedent): `M` @0 (16) · `camScalars` @16 = (cw, ch, d,
  zLim) · flags/df @20.
- **VS billboard clarification (S5)**: the anchor projects through M, then the corner expands
  by a FIXED ndc half PRE-divide — the hardware divide by w shrinks the quad in 1/w (recedes
  ⇒ smaller), which is the projectedMinorAxis model and the §8 ladder's premise. (S3 shipped
  a « · c0.w » that froze screen size — fixed at S5, no golden pinned the old behaviour.)
- **FS**: bit2 ? flat accent : `textureSampleBias(tex, samp, uv, min(bias, 1.0))`; rounded
  rounded-rect SDF mask on the local quad (fwidth coverage AA — the flat-family discipline);
  frost rim = distance band inside the edge (bandPx, accent-tinted — the §5.5 frame look).
  Content UVs are NEVER displaced (glyph rigidity holds because the quad is rigid). Output
  premultiplied ×opacity.
- **Sampler**: the minted trilinear clamp-to-edge `sceneTexSampler` semantics, reused.

### 3.4 Renderer method

`drawPaneQuads(cam, quads)` — resolves each quad's texture through the entry-injected
`spatialTexOf` closure (per-texture bind group cached by texture identity in a WeakMap — the
sceneTexGroups idiom), ONE uniform block push, draws grouped by texture (adjacent
same-texture quads batch; N≤8 keeps this trivial). A missing texture (adopt in flight,
device-loss window) draws in flat-color material mode — **a pane is never invisible because
its capture is late** (§5.4 stance). `spatialTexOf` is wired at `makeRenderer` in the ENTRY —
the frame stays plain data, the worker core stays untouched routing-wise.

---

## 4. Painter-sort insertion (S3) — exact, provable

`GpuFrame.spatial?: readonly SpatialDraw[]` (absent ⇒ **byte-identical** call sequence — the
compares invariant, node-goldened). `drawFrame` splits by sign of `zR`, sorts back-to-front
(ascending zR; insertion sort, N ≤ 8, zero alloc):

- **FLAT frame** (β=0): quads are screen-parallel planes at constant eye depth (§7.4), so
  painter order IS the depth image, exactly, for 0 depth bytes (the H5 bar):
  1. `behind` set (zR < 0) FIRST — right after `beginFrame()`, BEFORE `setClip(f.clip)`
     (quads honor the CELL, not the committed plot x-clip; today cell = full attachment,
     palier 6 puts this inside `setRegion(cell)`).
  2. The existing flat sequence, untouched.
  3. `front` set (zR ≥ 0) LAST — after the pane draws, under an explicit full-attachment
     scissor set by `drawPaneQuads` itself (`setClip(null)` is a no-op; nothing draws after
     in the pass). zR = 0 belongs to the FRONT set: a pane touching the glass sits above the
     chart — consistent with its exit to the DOM overlay (§6 « remonter »).
- **RELIEF frame** (β>0): ALL quads LAST, one back-to-front set, depth `less`, no write —
  candle occlusion is per-pixel; quad-vs-quad stays painter (exact for parallel quads; a
  tilted chart-anchored interpenetration takes the translucent-family stance tube/slab
  already take).
- **Transient passes** (morph/xfade) draw the lane at the same two slots — an asset switch
  must not blink 8 parked panes.
- **Worker protocol:** the lane is RE-POSTED WHOLE on every `frame` AND `redraw` (`redraw`
  gains `spatial?:` — the lastPrice discipline, ~200 floats max; caching would buy nothing
  and cost coherence). `clear` draws no quads (pre-data transient; real cell death runs the
  eviction). LOCAL renderer path: `spatialTexOf` absent → material-mode quads (documented;
  the worker is the product default).

---

## 5. Textures — resident store + mips (S3; re-capture S6)

**`SpatialTexStore`** — a small worker-side store in the compositor family (module-scope
sibling of the station; survives arm/disarm and `pool-flush`; dies at device-loss/
unregister):

- `comp/spatial-adopt { paneId, texId, contentW, contentH }` — **the lift path**:
  `copyTextureToTexture(station L0 content sub-rect → spatial L0)` (same `rgba8unorm`;
  destination EXACT-size, `mipLevelCount: 2` — resident textures never pool-cycle, exact
  size kills UV-bleed complexity) + ONE sampled blit L0→L1 (half-res target view) through
  the existing blit pipeline. **Zero main-thread re-raster at lift** — the grab-time capture
  (already armed at pointerdown, §5.4) IS the truth. Station not ready ⇒ the glue adopts on
  `onReady` (material-mode quad meanwhile).
- `comp/spatial-in { paneId, bitmap, contentW, contentH, dirty? }` — **re-capture (S6)** and
  restore-at-boot: full ⇒ `copyExternalImageToTexture` L0 (premultiplied, srgb — the
  station's exact recipe) + full L1 blit; dirty ⇒ L0 sub-write at origin/extent + L1 blit
  SCISSORED to the half-res dirty rect (+1 px guard band). The D4 ranged-write contract
  (~2 MB/s, never the naive full-pane ~460 MB/s).
- `comp/spatial-drop { paneId }` — destroy (surface / close / eviction).
- **Entry seam**: `compositor.spatialTexOf(paneId)` injected into the CHART side at
  `makeRenderer` — the chartBackdrop mirror, same device, same worker (§16 invariant).
- **Queue-order safety** (paid trap): the L0 copy is a queue op, the L1 blit a submit —
  message-serialized BEFORE any later chart frame samples the texture; the downsample can
  never be half-built under a draw.

**Mip depth 2 is sufficient BY DESIGN:** the DOF bias is clamped ≤ +1.0 (spec) and below
0.5× projected scale the LOD ladder swaps to the proxy — λ = log2(1/s) + bias ≤ 2 only in a
corner where hardware clamping to L1 merely softens the atmosphere whisper (never aliases:
s < 0.5 is never textured). A third level is a named extension if measurement ever wants it
(+0.5 MB/pane).

**Budget:** 800×600 css @dpr2 ⇒ L0 7.7 MB + L1 1.9 MB ≈ **9.6 MB/pane** (the spec's
committed number); §22 probe pins 4 parked panes + live chart ≤ 128 MB. The station's
2048-device-px long-side cap applies unchanged.

**Device-loss:** the store dies with the device; `comp/lost` already means « every handle is
stale » — the glue re-captures every spatial pane (S7), material-mode in the gap.

---

## 6. Poses, anchors, depth math (S4) — event-time only, zero per-frame inverse

- **Pose (store)**: `zNorm ∈ [−1,1]` (zR = zNorm·zLim(camera), rebuilt per frame CPU-side —
  screen-size independent; restore re-clamp is data-side). `billboard` applies to
  chart-anchored only (viewport-anchored is billboard by construction).
- **`zLimOf(f: CameraConfig) = 0.6·focalDistance(f)`** — one new pure export in `camera.ts`
  (keeps the ONE `d` rule shared; producer and session can never disagree).
- **`mode3d.cameraParams(): CameraConfig | null`** — additive introspection returning
  exactly what postFrame builds (ONE extracted `buildCamParams(coords)` helper used by all
  four post sites + the getter — no drift possible).
- **Lift drag law**: `zR = −clamp(dragPx·k, 0, zLim)`, `k = zLim/300` (~300 px reaches full
  depth — spec §7.2). The pointer position is the anchor (`unproject(f, px, py, zR)` per
  move — event-time, ~20 flops). The lift pushes INTO the scene; release parks
  (commit-at-release, §7).
- **Re-grab of a parked quad**: in-plane move at CONSTANT zR (`unproject` at the quad's
  depth — the module's documented use-case). Depth does not ride the re-grab.
- **Depth scrub**: Ctrl+wheel over a hovered quad adjusts zNorm across the full ±zLim,
  coalesced to ONE `update-spatial` at wheel-idle (~200 ms — one undo entry per scrub).
  Sign convention (graved at S4 seal p3): wheel up (deltaY < 0) pulls the pane TOWARD the
  viewer (zR grows, front of glass); wheel down pushes it INTO the scene — the scroll-up =
  closer mapping. A scrub during an in-flight re-grab refuses (one driver per pane).
- **Anchor toggle** (per-pane, viewport↔chart): event-time conversion at the current camera
  (viewport→chart: `unproject` → world → (bar,price) via the frame's inverse viewport
  affine; chart→viewport: project → cellFrac); the quad animates 'data'→'screen' in closed
  form (~200 ms); ONE store commit at toggle time.
- **Floor SIGNAL** (feeds §8): projected minor axis = `min(wPx,hPx)·(1/w)` (billboard) or
  ×|cosθ| of the tilted plane (non-billboard), recomputed on camera-snapshot change (the
  chart's `rendered` fan-out — NEVER an own per-frame subscription); proxy below 0.5× rest,
  back above 0.6× (Schmitt — §22 no-flutter row).
- **« Remonter »** (double-click quad / Enter on the chrome entry): closed-form
  `zR(t) = zR₀·(1−ease(τ))` over ~250 ms (critically-damped, the gelProgress twin); at τ=1
  the screen rect at zR=0 IS the float rect (w=1 ⇒ identity — exact entry symmetry) →
  dispatch `float-pane` (born topZ+1) → machine `SURFACE` → `comp/spatial-drop` after the
  float's DOM is visible (one-frame overlap tolerated over a one-frame hole — pinned by the
  crossover test). « Calme » ⇒ duration 0, same commit path.

---

## 7. Interaction routes (S2) + lift choreography

| Input | Route |
|---|---|
| Ctrl + drag-start on pane-header/tab (float OR docked) | spatial lift PREVIEW |
| long-press (touch) on header/tab, then slop-cross | spatial lift PREVIEW (a still long-press stays a tap — slop disambiguates from scroll, §5.6 rule 8) |
| Ctrl+Enter on the focused header/tab (kbd-lift) | IMMEDIATE `lift-spatial` at default pose (zNorm −0.35, viewport anchor at rect centre) — announced. Headers are focusable today (tabindex 0); TAB focusability arrives with the S7 roving-tabindex chrome (the route already accepts both kinds — forward-correct, reachability lands in-campaign) |
| drag on a parked quad | in-plane re-grab (constant zR) |
| Ctrl+wheel over a hovered quad | depth scrub |
| double-click quad / Enter on chrome entry | « remonter » |
| Escape mid-preview / mid-re-grab | abort — restore pre-gesture placement (§2bis wildcard) |

- The modifier already rides `drag-start.modifiers`; the long-press intent latches a
  per-pane flag consumed by the next drag-start (dies at up/cancel/tap).
- **Suppression of the sealed dock route**: `bootChartWorkspace` gains an injected
  `spatialRoute?: (i: GestureIntent) => boolean`; the EXISTING controller wrap
  (`layout-dom.ts:423`, spread-and-override precedent) consults it FIRST — `true` consumes
  the intent (the sealed drag-controller never sees the gesture). Additive, node-testable,
  no fork.
- **Preview → commit-at-release** (§12 doctrine, the dock-ghost precedent): during the drag
  the spatial-session drives a TRANSIENT pose (store untouched, no machine yet); the pane's
  DOM hides (`visibility:hidden`); DROP ⇒ ONE `lift-spatial` command + machine minted
  (initial 'spatial') + `comp/spatial-adopt`; CANCEL/Escape ⇒ restore visibility, drop the
  preview — zero store traffic, zero undo entry.
- **Hit-test** on parked quads: front-to-back (descending zR) point-in-projected-rect
  (billboard: screen rect; tilted: the 4 projected corners), event-time pure function of
  (camParams, poses) — node-tested; wired at the chart-boot pointerdown seam (capture phase,
  BEFORE click-to-focus). `.can('LIFT_SPATIAL')` greys affordances — guard logic lives in
  the machine only.
- **S4 port obligations (seal p2+p4 notes, graved):** (a) the closeHit asymmetry is
  PRINCIPLED — Ctrl+drag from a × lifts (a grab from the × drags, the sealed anchor
  precedent; closing is a tap concern) while Ctrl+Enter on a focused × is excluded (there
  Enter IS the close activation); (b) `kbdLift`'s single-driver safety rides the adapter's
  `activeId` gate — a SECOND caller wired outside the adapter (S4/S7) must re-prove it
  cannot fire over an open `beginLift`; (c) only HEADER lifts (grab 'move') carry a
  pre-armed §5.4 capture — TAB-originated lifts emit no 'press' (gesture law), so the port
  arms/rasterizes ITSELF at `beginLift` for them and rides material-mode until ready (never
  a universal `confirmDrag`).
- **Reachability law (I3):** the FIRST test of each route really performs it (Playwright
  `mouse` + Control down for Ctrl+drag; `page.touchscreen` for long-press; real
  `keyboard.press`) BEFORE the route is considered wired.

---

## 8. LOD ladder + lifecycle (S5)

Chart-anchored panes only (viewport-anchored = fixed size, NO LOD — §7.1):

| Rung | Enter / exit (projected minor axis vs rest) | Representation | Content lifecycle |
|---|---|---|---|
| full | ≥ 0.5 / < 0.5 | textured quad (bias ≤ +1) | DOM mounted-hidden, live, dirty re-capture |
| proxy | < 0.5 / > 0.6 | proxy quad — **title + sparkline** (owner-ratified P5 scope): a dedicated LM-owned proxy node (title strip + accent) measured/rastered through the pure capture half, then the SPARKLINE is stroked straight onto the SAME raster ctx post-`paint()` (`proxy-raster.ts`: pure Canvas2D polyline from a data array — no DOM/SVG capture regime, no lint extension, node-tested on an op-log ctx). Data via an injected `sparklineOf(paneId): Float32Array \| null` (glue wires chartView panes to ~50 downsampled visible closes; null ⇒ title-only). Own store entry `paneId#proxy`; re-rastered on title change, on rung ENTRY, and at a slow governor-gated cadence while AT the rung (bar-close class, never per-frame). Fixed screen size, billboard | DOM mounted-hidden, live |
| point | < 0.15 / > 0.2 | flat-color rounded dot (mode bit2, no texture) | DOM mounted-hidden |
| culled | frustum-out OR < 0.05 | ZERO draws | `suspend()` (frees heavy DOM/live feed — the PORT cycle) unless `keepAliveIfCulled` (default OFF); auto `resume()` on re-entry |

- Ladder transitions ONLY on camera-snapshot change or pose commit (0 cost at rest, never
  per-frame); hysteresis per rung (no flutter).
- A culled pane **stays PLACED in `spatial[]`** — never enters the stash tray nor its MRU
  (§12bis); only the suspend/resume lifecycle is shared.
- Rest-zero proofs: (a) node — zero `onQuads` emissions without input; (b) headed — a parked
  scene posts NO worker traffic while the chart idles; (c) suspend really drops the live
  feed (introspection counter).

**S5 completions (graved at implementation):**
- Culled exit threshold **0.065** (the graved 0.05 enter × ~1.3 — same family as the other
  pairs); non-finite ratio ⇒ culled (fewest draws is the safe side); a degenerate camera
  (`lodInput` null) keeps the current rung — a glitch never suspends.
- Under the graved depth law (zLim = 0.6·d) a **billboard**'s ratio floors at ~0.625 — the
  deep rungs are DRIVEN by the **in-plane face under tilt** (cos β through the sealed
  `projectedMinorAxis`) plus **frustum-out** for both faces (pan scrolls the anchor off).
- Proxy quad css size **160×44** (`PROXY_W/H`); point dot radius **6** (`DOT_R`). Proxy and
  point emit as chart billboards with halves (and chrome radii) PRE-scaled by the snapshot
  `w` — the shader's 1/w cancels to exact screen px at settled cadence (second-order size
  drift between snapshots; position stays parallax-exact through M).
- **Texture-key contract**: a proxy quad's emitted `paneId` IS its resident-store key
  (`paneId#proxy` — §8's own store entry); the hit-test glue strips it via `paneIdOfQuad`.
- Depth whisper laws (§3.2 rows 10-11): `dofBias = clamp01(−zR/zLim)` behind the glass, 0
  in front; `farAtten = 1 → 0.85` linearly to −zLim (`FAR_ATTEN_MIN`). « Calme » zeroes both
  at the emit site (§10) — placement is not an effect. The whisper applies to the FULL rung
  and viewport quads only: **proxy and point emit at bias 0 / opacity 1 BY INTENTION** — a
  distance summary is a legibility affordance, never blurred or dimmed by the very distance
  it summarizes.
- The rung is **FROZEN during a « remonter » ride** (the pane is leaving the lane); ladder
  refresh sites: camera snapshot (`onCameraChanged` → all), pose events (scrub, toggle,
  `onPlacementChanged`, restore). `keepAliveIfCulled` rides restore/onPlacementChanged; a
  foreign keepAlive flip on a suspended pane resumes it. Suspend/resume and proxy ensure/drop
  are strictly paired across ALL pane exits (forget/finishSurface/dispose).

---

## 9. Live re-capture + badge (S6)

- Dirty sources: reconciler commit (LM-painted chrome) + `port.notifyPaint()` (opaque
  substrates), unioned with the sealed poison-to-full discipline (reuse the station's pure
  helpers; wrong or missing advice must never under-paint).
- Cadence: coalesced ≥ `minRecaptureMs` (30 Hz cap ratified) AND
  `CaptureBudget.shouldRecapture()` (the 0.6×budget sealed gate). D4 rule: < 50 % dirty in
  < 10 rects ⇒ cropped-bitmap sub-write(s) (`comp/spatial-in {dirty}`), else full.
- Saturation (governor rung 2 flips `liveTexturePanes:'badge'` — the published knob gets its
  FIRST consumer): re-capture stops, the last frame stands as a snapshot, the chrome entry
  shows « live » struck/amber — VISIBLE, never silent; restoration mandatory when the rung
  lifts (§16.1 law).
- **Chrome entry** (one small DOM element per spatial pane, workspace-root overlay): title +
  badge state; repositions at SETTLED cadence (camera-snapshot signal); focusable (roving
  tabindex), Enter = « remonter », aria-live announces lift/park/surface/badge — the §17
  keyboard-return guarantee. One element serves badge AND a11y.

**S6 completions (graved at implementation):**
- Engine = `spatial-live.ts` (layout tier, port-shaped, unit-agnostic — rects flow in the
  glue's chosen space). Multi-rect accumulator REUSES the station's exported pure helpers
  (`unionRect`, `clampToSnapshot`) with the same poison-to-full stance; overlapping rects
  cascade-merge (pairwise-disjoint list ⇒ exact area sum); ≥ 10 rects collapse to FULL
  early. D4 boundaries are STRICT per the § wording: area ≥ 50 % ⇒ full, count ≥ 10 ⇒ full.
- Budget refusal DEFERS (re-armed at minRecaptureMs), never drops dirt. Raster failure ⇒
  onError + poison + retry FULL (station self-heal stance). In-flight damage re-schedules
  after completion — never lost.
- Badge stops are LAZY (the armed trailing fire sees 'badge' ≤ 33 ms later — prompt, zero
  extra bookkeeping); dirt is kept but moot (restore forces FULL). `unregister` clears a
  live badge (chrome never shows a stale one). A title change while badged DEFERS to the
  mandatory restore. Proxy cadence = 1000 ms (`PROXY_CADENCE_MS`, bar-close class), ticking
  while AT the rung, each tick governor- AND budget-gated (skipped ticks keep ticking).
- The SESSION drives the engine's lifecycle through a DORMANT optional port (S2 precedent —
  byte-identical until injected): `register` at texture adopt (both immediate and deferred
  onReady paths; D4 base = capture dims), `unregister` at the 3 pane exits, `setProxyLive`
  at proxy rung edges (incl. the chart→viewport remint). Dirty SOURCES (reconciler commit +
  port.notifyPaint) and the governor/quality subscription are S7 glue.

---

## 10. « Calme » & a11y (transversal; proven at S7)

- Parked spatial panes KEEP placement + occlusion under « Calme » (§2 — a11y never evacuates
  layout): quads draw; mip bias → 0, far-attenuation → 1, anims → duration 0. The LOD ladder
  STAYS (legibility, not an effect).
- The lift preview still previews under « Calme » (placement is user intent); only easing is
  cut.
- AT: content DOM mounted-hidden keeps the tree; the chrome entry is the focus path; SR
  catalogue: lift / park / surface / badge transitions.

---

## 11. Budgets (§16 row, committed)

| Item | Bar |
|---|---|
| CPU/frame, 8 quads | billboard solve ~10 flops/quad + insertion sort + 768 B upload — asserted by the R16 RATIO gate, never absolute ms |
| GPU/frame per quad | < 0.05 ms (1 draw) — R16 ratio bar (8 parked ON/OFF, K=4 paired blocks) set from the measured clean ratio + margin |
| Parked pane at rest | texture 9.6 MB (L0+L1); ZERO own frames; §22 probe 4 parked + live chart ≤ 128 MB |
| Lift (event-time) | adopt: 1 copy + 1 blit (≪ 1 ms GPU, zero raster); raster fallback ≤ ~2 ms CPU once |
| Re-capture | ≤ 30 Hz/pane, governor-capped, D4 sub-writes ~2 MB/s |
| Frame TOTAL | median ≤ 8 ms / p99 ≤ 16 ms with live chart — unchanged; the lane fits inside |

---

## 12. Persistence & restore (S1 + S7)

- Reducer validation (S1): `lift-spatial`/`update-spatial` REFUSE non-finite zNorm/anchor
  (fail-loud local dispatch); zNorm clamped [−1,1] at apply.
- Restore normalization (S1): persisted workspaces re-clamp zNorm [−1,1] and cellFrac [0,1];
  a non-finite chart anchor demotes the pane to a float (never a broken workspace — §14.1
  constraints-pass lesson).
- Boot rehydrate (S7): spatial panes mount content DOM hidden → session restores poses from
  `spatial[]` → material-mode quads → idle-scheduled first capture (`comp/spatial-in`) →
  textured. Machines minted `initialMatterState('spatial')`. anchorMode round-trips
  byte-exact (§22 row).

---

## 13. Test matrix (write-time, kill-checked; §22 « spatial » battery mapped)

**Node (pure):**
- S1 — reducer refuse/clamp matrix (±1e9, NaN, −0, Infinity on zNorm/bar/price/cellFrac —
  §22 clamp row); lift→update→surface→undo→redo round-trips; placementOf/lint after every
  command; restore-normalization goldens.
- S2 — route table matrix (ctrl × target × hostCell × calm); long-press latch lifecycle;
  wrap suppression (spatialRoute true ⇒ the sealed controller sees NOTHING — spy);
  `.can('LIFT_SPATIAL')` parity with the machine guard.
- S3 — draw-frame call-sequence goldens (spy renderer): absent lane ⇒ BYTE-IDENTICAL;
  behind/front split + back-to-front order (flat) and all-last (relief) on crafted zR sets
  incl. zR=0 ties; `chrome-compositor.test.mjs` new describe (fake-device encoder log):
  spatial-adopt (copy + L1-blit ops), spatial-in full + dirty (sub-write origin/extent +
  SCISSORED L1 blit), drop, **pool-flush independence** (station flush must NOT touch the
  spatial store), spatialTexOf identity/cache; project∘unproject round-trip property over
  the pose domain (β/yaw sweep × zNorm grid — w > 0 everywhere, §22 row).
- S4 — depthMap clamp property (±1e9/NaN/−0 — the function is BORN in the S4 pose module;
  re-sequenced from S3 at build time, graved); toggle conversion round-trip (< 1e-6 px at
  random cameras); « remonter » closed-form
  endpoints (τ=0 exact pose, τ=1 exact float rect); floor hysteresis sequences (single
  transition each way under oscillating zoom); hit-test front-to-back order + miss cases.
- S5 — ladder transition matrix (rungs × hysteresis edges × keepAliveIfCulled);
  suspend/resume pairing (spy port — suspend exactly once, resume on re-entry, never stash);
  spatial[] untouched across cull cycles; rest-zero emission counts.
- S6 — dirty union/poison parity with the station semantics; D4 boundary (50 %, 10 rects);
  budget gate + rung-2 freeze + badge flag; `liveTexturePanes` consumption.

**Headed (calm protocol; worktree-dedicated port via lsof — 4573 known free; headless
renders 0 fragments for flat quads ⇒ every pixel proof headed-or-skip):**
- S3 — **panequad parity golden** (H5 extension, REAL panequad): β=0 painter ≡ depth
  reference BYTE-EXACT via GPU readback + STRUCTURAL 0-depth-bytes probe + β>0 must-differ
  pin; R16 ratio perf gate.
- S7 — machine-keyed goldens (l6-settled skeleton: self-agreement ×2, regional worst-window
  SSIM 0.98, in-test kill-probe): parked scene, LOD steps, badge; park-rest-zero (no worker
  traffic at idle); lm-workspace REAL input: Ctrl+drag lift → parked quad visible (pixel
  probe) → re-grab → dblclick remonter → float back (undo/redo sanity); touch long-press
  lift; kbd lift + Enter surface; Calme run (placement preserved, snaps); 128 MB probe at 4
  parked panes.

**Kill-checks** (cp→mutate→red→cmp-restore, printed mutation proof): sort-order flip ·
zR-clamp drop · L1-blit drop (trilinear seam pixel-probed at bias>0) · adopt-copy drop
(material-mode forever) · station-flush-kills-spatial (pool independence) ·
suppression-wrap drop (double session) · hysteresis drop (flutter) · badge-flag drop.

---

## 14. Owner rulings (S0 gate — ratified)

1. **Standing at-rest focus-upgrade** → **palier 6.** This palier keeps rest-zero
   STRUCTURAL: no standing frame-producer anywhere (spatial rides the chart's own frames).
2. **Proxy** → **title + sparkline IN P5** (§8): the sparkline is stroked onto the proxy
   raster post-`paint()` (pure Canvas2D, injected data array) — no new capture regime.
3. **Depth mapping** → as designed: lift drag pushes INTO the scene ([−zLim, 0], ~300 px to
   full); Ctrl+wheel scrubs the full ±zLim; re-grab is in-plane at constant zR.
4. **Long-press without movement stays a tap** (lift confirms at slop-cross).
