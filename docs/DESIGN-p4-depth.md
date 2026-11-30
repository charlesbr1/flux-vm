# DESIGN — Palier 4: depth (grade-2a conditional frost · tab depth-swap gel · the 2b chart redirect)

> Implementation design for what remains of palier 4 (`DESIGN-liquid-layout-engine.md` §5.3,
> §5.5, §12) after the L1/L3 campaign shipped the analytic shadow, the smin fusion and the
> compositor-internal grade-2b (acc → dual-Kawase → glass, one submit). Three independent
> slices, each shippable alone. DOM wiring (who toggles what on which gesture) belongs to the
> integration palier; everything here is engine/policy code with node-testable cores.

## 1. Grade-2a + conditional frost (§5.5) — `src/layout/frost-policy.ts` (T1, pure)

The §5.5 rule is a GEOMETRY decision, not a rendering feature. One pure function:

```ts
frostModeFor(frameRect: Rect, chartCellRects: readonly Rect[], liveCanvasRects: readonly Rect[])
  → 'backdrop' | 'baked'
```

- `'backdrop'` — the frame rect does NOT intersect any live canvas: CSS
  `backdrop-filter: blur(16px) saturate(1.1)` is free here (damage-driven compositing over a
  static page — H4 measured it holds cadence even over live canvas [single-glass harness;
  N-glass unmeasured — the governor guards]. §5.5's conservative rule « live below ⇒ baked
  by default, sampled only at focus » was WIDENED by owner ruling 2026-07-30: sampled for
  every float while the governor allows).
- `'baked'` — overlaps a live canvas: a self-contained CSS glass (no backdrop sampling):
  `background: color-mix(in srgb, var(--panel-bg) 78%, transparent)` + 1px inner hairline +
  a 64×64 base64 blue-noise PNG at 3% alpha (kills banding on dark themes). Visually
  indistinguishable from sampled frost on 6-16 px frames over dark themes (§5.5 claim — a
  one-off side-by-side screenshot in the review harness pins it).
- Upgrade [AMENDED, owner ruling 2026-07-30 — was « a FOCUSED float only »]: ANY float over
  live content may swap baked → `backdrop` (2a) or a compositor 2b pane; the swap is an L4
  policy reading `governor.effects().allowGrade2b` — the governor is the only gate left
  (rung ≥ 1 re-bakes every float at the next settled recompute).

Intersection uses the SETTLED store rects (§5.6 rule 1). Recomputed on `onLayoutChange`,
never per frame. Tests: intersection matrix (touching edges, containment, multi-cell), the
baked CSS class golden (string-pinned), policy determinism.

## 2. Tab depth-swap gel (§12 committed default) — a RECIPE over shipped modules

No new GPU code. The whole animation is ~1 capture + 1 filled pane (2 quad draws — material +
boxes, the §12 « 2 draws de quad ») animated main-side:

1. On `TAB_SWITCH(cell, from, to)`: `controller.arm(fromPaneId, snapshotFn)` (the sealed
   capture path — the DOM is still mounted at event time); the incoming pane's DOM mounts
   immediately (it is the real content — never captured).
2. For ~250 ms (closed-form ease, D6): post CompFrames with ONE extra pane:
   `{ mode:'filled', tex: fromTex, rect: lerp(cellRect → cellRect shrunk 4%),
      shadowZ: 1−t, opacity: 1−t }` — the outgoing gel sheet sinks and fades OVER the live
   incoming DOM. « Calme » skips straight to the swap.
3. At t=1: `controller.release(fromPaneId)` (hysteresis parks the texture — an immediate
   tab-back reuses it, §2bis continuity).

**Rider required on L1 (design decision, to land with this slice):** `CompPane.opacity?: number`
— a global premultiplied multiplier on the fragment output (1 ALU: `out * opacity`).
`PaneGeom` grows one `extra: vec4f` block (`PANE_F32 44 → 48` — the corner-2D campaign had
already grown the struct to 44; x = opacity, yzw reserved for palier-5 spatial knobs) — ONE
layout bump now, pinned by the existing WGSL⇄packer test, so later paliers never re-bump the
stride. planFrame validates `0 ≤ opacity ≤ 1`. A second rider ships with the recipe:
`contentScale?: number` (0, 1], the MOTION-ONLY uniform content scale — the sheet's rect
shrinks while its full-size capture draws scaled to match through the boxes' existing
sampling-scale lane (`scalePad.x = scale / cs` — zero new GPU code; the H3 dims gate compares
the capture against `rect / cs`).

Tests: recipe-level (L4 integration goldens — the D6 settled-goldens machinery replays the
250 ms at fixed steps); module-level: the opacity rider (packing offset test, WGSL golden,
kill-check opacity-dropped ⇒ headed probe sees full-alpha sheet).

## 3. The REAL 2b: chart-under-glass redirect (§5.3) — the engine seam

Today a 2b pane frosts the compositor's own below-accumulation. The §5.3 promise is the
CHART under the glass. Same worker + same device makes this a texture-bind seam, not a copy.

### 3.1 Chart side — reuse the shipped POST path

`renderer.ts` already owns the exact machinery (`ensurePostTarget` + post composite: scene →
offscreen `postTex` → full-screen blit to the swapchain). The redirect mode is that path
minus the post effects:

- New chart-family message `{ type: 'redirect'; id: ChartId; on: boolean }` (additive to
  `ToWorker`): while ON, every frame/redraw/clear resolves to `postTex` and blits — the visual
  output is unchanged (the POST pass is an identity composite), the cost is the blit
  (~0.1 ms) plus zero extra memory when post was already allocated.
- The renderer exposes `backdropTexture(): GPUTexture | null` (rider): postTex while
  redirected, null otherwise. `render-worker-core` stays UNTOUCHED: the entry wraps
  `drawFrame` deps (the P5 pattern) or reads the renderer through the per-chart map it
  already owns — decision at implementation, both zero-core-change.

### 3.2 Compositor side — a second backdrop source

- `CompPane.backdrop?: boolean` becomes `backdrop?: 'below' | 'chart'` ('below' = the shipped
  acc path; plain `true` maps to 'below' for compatibility at the type level — it is a design
  doc note, the field is young enough to break cleanly instead).
- Entry wiring: `createCompositor({ …, chartBackdrop: (chartId?) => GPUTexture | null })` —
  for a 'chart' pane the splice copies `chartBackdrop() → snap` instead of `acc → snap`; the
  Kawase chain and the glass draw are IDENTICAL (shared, §5.3's « UN blur partagé »).
- Frame coherence: same device + ordered queue ⇒ the compositor samples the chart's last
  SUBMITTED frame — no tearing (submits are atomic), at most one chart-frame of latency
  (invisible under blur).
- Arm choreography (L4): gesture-intent posts BOTH `{type:'redirect', on:true}` and
  `comp/arm`; settle+hysteresis posts both OFFs. The governor's `allowGrade2b:false` masks
  the pane's backdrop field at frame-build time (rung 1 short-circuits everything).

### 3.3 Budget & proofs

~0.15 ms copy + the existing 0.3-0.6 ms Kawase (H4-measured) + 0.1 ms chart blit ⇒ within
the §16 line (0.5-0.8 ms total, one submit). Proofs: node pass-graph golden (copy source
switches per backdrop kind); headed E2E — candles visible THROUGH the glass blurred (probe:
the glass region correlates with the chart region's hue, decorrelates from the compositor
acc); redirect OFF ⇒ byte-identical chart output (the §22 « flip du reroute chart
byte-identique au settle » row — readback compare).

## 4. Sequencing & ownership

1. frost-policy.ts (pure, tiny) — sealable immediately.
2. The opacity rider on L1 (layout bump 44→48) — BEFORE the seal phase freezes goldens.
3. Tab-gel recipe — lands with the integration palier's tab wiring (2b agent consumes).
4. Chart redirect — after palier 6's drawScene factoring IF it lands first (fewer merge
   conflicts in renderer.ts); the design above works on today's renderer either way.
