# DESIGN — Palier 6 « SPLITS » : chart cells in ONE scene, multi-chart data, linked views

> The frozen S0 design for mother-spec §10 (+§10.1/10.2/10.3), §15/§15.1, §16, §5.2, §12/§12bis,
> §11bis, §13bis and DESIGN-axes §3/§8, reconciled to the LIVING contracts as of game-draft
> `b0d60d661`. Supersedes and absorbs `DESIGN-p6-chart-splits.md` (deleted with this commit).
> Owner rulings 2026-07-18 are GRAVED in §1. The P5-live harness escape block
> (HANDOFF `★ HARNESS FIX REQUIRED`) is scoped here as slice S1.

## 0. What the palier delivers (one paragraph)

The CHART becomes splittable: chart cells — leaves of the SHIPPED workspace split tree whose
active pane is a `chartView` — render as sub-viewports of ONE WebGPU scene (ONE canvas, ONE
pass, ONE submit), each cell a full chart instance (own asset/TF/camera/axes/sub-panes/
drawings/crosshair), tiled seam-free on the solver's integer device edges, joined by liquid
gutters, linked by §11bis (crosshair-sync, link groups, veins), with the P5 spatial lane
re-threaded per host cell. « Splitter la chart ≠ splitter un pane : la chart est la scène
WebGPU + base SVG. »

## 1. Owner rulings (2026-07-18, all six — GRAVED)

| # | Question | Ruling |
|---|---|---|
| 1 | `renderSecondary()` (chart/index.ts:1649, editor MINI) | **Migrate to a second owned instance + DELETE the seam** |
| 2 | Gutter insertion share | **Confirm the shipped `s = min(1/(n+1), 1/3)`** (split-tree.ts) |
| 3 | Template registry | **Keep t1/t2/t3/t4/t6/t8 + ADD `t2v` and `t3v`** (vertical stacks) |
| 4 | §11bis linked views | **ENTIRE §11bis in P6** (crosshair-sync + link groups + symbol-link + veins w/ the 3 caps) |
| 5 | Spatial × multi-chart | **GEOMETRIC per-pane host** — lift over cell X ⇒ X hosts; host close ⇒ SURFACE_LOST re-float (P5 law kept). Never focus-follow teleport, never a single designated host |
| 6 | Max live chart cells v1 | **8** (aligned with t8 and the β=0 painter-sort N≤8 bound) |

## 2. Living-contract inventory (what ALREADY ships — do not rebuild)

- **split-tree.ts** (layout, 472 L + 502 L tests): the FULL §10.1 model — n-ary branches,
  leaf = tab group, orientation by depth parity (same-axis nesting inexpressible), splitLeaf /
  closeLeaf (proportional renorm, grandchild graft), insertAtGutter `s = min(1/(n+1), 1/3)`,
  transferWeight, lintTree, `TEMPLATE_SPECS` (t1/t2/t3/t4/t6/t8), `treeFromTemplate`.
- **layout-solver.ts** (328 L): §10.1 pixel ownership — serial cumulative rounding in DEVICE
  px, pinned left→right fold (bit-identical, §13bis-ready), water-filling mins, overconstrained
  proportional-to-min, `sashDragPx` min-aware push chain with weight rebase, gutters emitted
  with {branchPath, seam, axis}. Pure; ghost solves are free.
- **layout-store / layout-model / template-switch**: tree+floats+spatial+stash state, commands
  with scope, per-actor undo, §12bis reconciliation ladder (cellId → greedy IoU → MRU →
  mint-at-plan-time), `PaneRecord = {type, contentRef, linkGroup, alwaysSolid}` (linkGroup is
  ALREADY on the record).
- **Interaction estate**: drag-controller `'sash'` session kind (commit-at-release, one undo
  entry) + `onSashPreview`; drop-compass 5 zones + gutter seam bars + container-edge bands
  (chrome.ts); `.lm-gutter` DOM hit divs; kbd docking; matter/gesture FSMs; effect-runtime.
- **Renderer F4** (chart-3d/webgpu/renderer.ts:283-490): `region(list)` layout-change
  assignment + `setRegion(id)` per-frame apply — viewport+scissor together, clamped at apply,
  verbatim contractual integers, per-cell `Map<cellId, {streams, written}>` so the S5 skip
  survives N cells, leak-safe reconcile, `boundSources` cleared per cell, per-cell orphan-pane
  pruning. **Dormant — no production caller.** Its graved contract (renderer.ts:435-447):
  (1) SEED-BEFORE-SKIP per cell; (2) region() between frames, never mid-pass; (3) FX are
  full-screen, AFTER `setRegion(null)`, reading BASE streams.
- **Worker protocol**: `{type:'region'}` routed (worker-client.ts:192, render-worker-core
  tested). `'frame'` seeds per-chart residency at an epoch; `'redraw'` reuses it (drop on
  epoch mismatch); `'redirect'` handled at the entry; devicelost recovery retains canvases.
- **draw-frame.ts**: `drawFrame(renderer, frame)` — the WORKER-CLEAN consumer already factored
  out of mode3d, issuing the exact renderFull/redrawCamera sequence.
- **mode3d sink seam** (mode3d.ts:1137-1279): ONE switch — `postFrame/postRedraw/postClear` →
  `workerHandle` (from `registerChart(canvas, size, onMessage)`) or local renderer.
- **Multi-instance base**: `createChartRender()` per instance, per-instance `_main`/scaleMode,
  ref-counted live feeds, SYNC same-symbol drawings; chart-content.ts = the chart app as a
  PaneMount (mount/unmount per cell slot, idempotent, throw-safe); chart-registry +
  `redirectCharts` per registered id; the worker already hosts N canvases on ONE device.
- **P5 spatial estate**: spatial-stack publishes `hostChartCell` (chart-boot `hostCellId()` =
  the ONE chart pane's cell today); `spatialPort` per ChartInternal; scene lane
  `redraw.spatial?: SpatialDraw[]` re-posted WHOLE (≤8); SpatialTexStore resident.
- **Perf estate**: R16 ratio-bar law; quality-manager §16.1; l4-live-skin luma oracle (the
  ESCAPE — see S1); skin-lab SSIM goldens; capture 30 Hz.

## 3. The architecture (the load-bearing decisions)

### 3.1 One tree, chart cells = chartView leaves

No second tree. A « chart cell » is a workspace-tree leaf whose ACTIVE pane is a `chartView`.
`FrameSnapshot.cells[]` enumerates exactly those leaves (tree order). A chart pane in a
BACKGROUND tab is not a cell (its view suspends — §3.6). Templates keep applying to the
workspace tree (template-switch, unchanged). The « chart container » of the spec IS the tree.

### 3.2 The scene canvas = the UNION BBOX of chart cells (the N=1 anchor)

ONE `<canvas>` owned by the split-controller, positioned at the workspace layer (under the
pane DOM — DOM panes are opaque and occlude it; each chartView pane's DOM keeps ONLY its SVG
chrome, transparent to the canvas below; canvas `pointer-events:none`, hit-testing stays
DOM/SVG per cell exactly as today). Its size and position track the union bounding box of the
chart cells' solved device rects; region cell rects are RELATIVE to it (solver integers,
translated by the integer bbox origin — still integers, never re-rounded).

**Why bbox, not full workspace**: at N=1 the bbox IS the chart cell ⇒ the canvas has exactly
today's size, receives exactly today's messages (NO `cells[]` field, NO `region()` call — the
renderer never leaves its base cell), the relief MSAA transient keeps today's dimensions, and
the ONLY change is the canvas's DOM parent/position. That is the S3 anchor: **N=1 stays
byte-identical at the message AND renderer level by construction**, provable by goldens +
pixel parity + R16 ratio bars, with zero legacy fork kept alive.

At N≥2 the bbox grows to the union; cells arrive via `region()`; the relief tier law applies
to the WHOLE canvas (ONE tilted cell arms full-canvas MSAA — §10.2; governor visibility
unchanged). Non-contiguous chart cells: the bbox spans interleaved DOM panes — harmless
(transparent canvas behind opaque DOM panes).

### 3.3 The cell sink (DI on the shipped mode3d seam)

A cell view's chart instance gets an INJECTED sink instead of registering its own canvas:
`createChartRender` opts grow `renderSink?: (size, onMessage) => ChartHandle` (the T4
registry-seam pattern). `ensureGPU` (mode3d.ts:1137) uses it in place of `registerChart`;
absent ⇒ today's path byte-identical. The controller mints per-cell sinks; each sink stamps
its `cellId` and feeds the AGGREGATOR (§3.4). `'ready'` fires per cell at the first scene
paint that included the cell (the 2D-candles hide stays seamless per cell); `msaaIntent`
forwards scene-level (tilt intent on ANY cell prepays the ONE full-canvas 4× pair);
`deactivate`/`unregister` reconcile the region list.

### 3.4 The multi-cell frame protocol (S3 — one message, one scene paint)

Legacy `'frame'`/`'redraw'`/`'clear'` are UNTOUCHED (the N=1 path). One NEW message:

```ts
| { type: 'cells'; id: ChartId; cw: number; ch: number; dpr: number;
    cells: readonly {
      cellId: string; epoch: number;                    // per-cell epoch (each view owns its generation)
      payload: { kind: 'seed'; frame: GpuFrame }        // = renderFull: seed THIS cell's residency + draw
             | { kind: 'delta'; redraw: RedrawCore }    // = redrawCamera: reuse THIS cell's residency
             | { kind: 'clear' }                        // S3 amendment: the cell went degenerate/pre-data or suspended — drop its residency (a hole until re-seeded; re-seed re-fires the cell's 'ready')
    }[];
    spatial?: readonly (SpatialDraw & { hostCellId: string })[] }   // scene lane, WHOLE (≤8, the P5 discipline)
```

S3 amendments (landed with the implementation, graved):
- `RedrawCore` = the legacy 'redraw' payload minus its envelope, FACTORED so both messages share one
  serializer (post-frame.redrawCore) and one worker recompose (recomposeFromCache) — the legacy wire
  shape is unchanged.
- The `'clear'` payload kind (above) — mode3d's postClear needs a cell expression; without it a
  degenerate cell would keep drawing its stale residency.
- One cellId MAY appear twice in one message, in order (seed then delta — the hub's same-rAF pair);
  the worker processes entries sequentially.
- 'ready' fires PER CELL: `FromWorker 'ready'` grows `cellId?` (absent = the legacy chart-level paint).
- TRANSIENTS SNAP IN CELLS v1: morph/xfade ticks are DROPPED at the cell sink (a full-canvas transient
  pass cannot coexist with the other cells' steady frame); the settle renderFull re-seeds. See §8.
- IMAGE MARKS IN CELLS (seal p1 MED, key hardened p2): the renderer's mark-texture store is
  SCENE-GLOBAL (setRegion swaps streams, never marks) — so the cells loop PREFIXES each cell's mark
  ids with the INJECTIVE length-prefixed key `len:cellId/id` (no cross-cell texture/version collision
  for ANY cellId charset — S5 inherits zero naming constraint), DEFERS the per-cell inline prune, and
  prunes ONCE over the union of the field-owning drawn cells' prefixed keep-sets (no owner ⇒ no
  prune). The legacy arg-less drawCellBody keeps its inline prune, byte-identical.

- The worker draws **every region cell each message**: cells present in the message draw from
  their fresh payload; absent cells draw from residency (their epochs untouched). A `delta`
  whose epoch ≠ the cell's seeded epoch, or whose cell was never seeded, degrades that CELL to
  a skip (transparent hole for one message) and requests a re-seed via the existing
  self-healing renderFull path — never a stale draw (the P5 null=not-ready law).
- Worker residency becomes `Map<cellId, FrameCache>` per chart id (tentacle 2); the epoch
  guard applies per cell. The base (no-region) path keeps the single legacy cache — untouched.
- The AGGREGATOR (split-controller): per-rAF coalesce — each cell sink's latest un-posted
  payload rides ONE `'cells'` message (a live tick in cell A posts A's delta only; B/C ride
  residency). Sinks never post directly.
- `tier = max over cells` (one tilted cell ⇒ relief frame for the canvas; flat cells draw
  df=0 inside a relief frame exactly as the shipped flat-in-relief path).
- FX lanes (particles/trails/fire/tunnel) are **unsupported inside cells v1** (renderer
  precondition (3); they remain full-screen base-path features for intros/games). Declared,
  asserted in the controller.
- SEED-BEFORE-SKIP: the controller REFUSES a `delta` for a cell it has not seeded since the
  cell's mint/region-change (producer-side assert — the renderer footgun (1) cannot fire).

### 3.5 Engine-side cell loop (S3 — the 4 tentacles, named)

New `src/chart-3d/webgpu/draw-cells.ts` (worker-clean, like draw-frame.ts):

```
beginFrame(tier)                                   // bracket hoisted ONCE (tentacle 1)
for cell of regionCells:
  renderer.setRegion(cell.cellId)                  // viewport+scissor + the cell's OWN stream set (shipped F4)
  drawCellBody(renderer, cellState)                // = drawFrame's body minus begin/endFrame — mechanical extraction
  drawSpatialSubset(cell)                          // the scene spatial lane filtered hostCellId === cell (ruling 5)
renderer.setRegion(null)                           // explicit reset (shipped contract)
endFrame()                                         // ONE pass, ONE submit
```

Tentacle 1 = the bracket hoist (drawFrame keeps its own begin/end for the legacy path;
`drawCellBody` is extracted and drawFrame becomes bracket+body — byte-identical, golden-pinned).
Tentacle 2 = worker residency per (chartId, cellId) (§3.4). Tentacle 3 = the `'cells'`
protocol (§3.4). Tentacle 4 = per-cell axes + per-cell β: camera is already a pure function of
the cell's camParams (`makeCamera(f)`), β/yaw ride each cell's payload; the SVG side is §3.7.

### 3.6 chart-view.ts + chart-split-controller.ts (S5/S6 — main side)

- `chart-view.ts`: one VIEW = one owned `createChartRender` instance bound to a cell —
  a thin PORT-lifecycle wrapper `mount(cellId, slot, record) / setRect / suspend / resume /
  dispose` over chart-content's mount (which already tears down completely and remounts
  idempotently). `suspend()` on tab-background/stash (unsubscribe live, keep state);
  chart-content grows per-record config: `contentRef` carries the materialized §12bis seeds
  (`'btc:1d'` — parsed at mount; the v1 « URL params » read becomes the ONE-chart default,
  the paneFactoryPolicy mints clone-of-focused-at-another-TF contentRefs, auto-linked).
- `chart-split-controller.ts`: the LM→engine bridge —
  on layout commits: solve → chart-cell list → canvas bbox resize/move → `region(cells)`
  (worker port, BETWEEN frames by postMessage ordering) → reconcile views (mint on split,
  suspend on close/background, dispose on pane close) → rebuild FrameSnapshot;
  per frame: the §3.4 aggregator;
  owns the scene canvas registration (ONE chart id) and the redirect rect (chart-under-glass
  samples THE scene texture — the P4 « multi-chart id threading » debt DISSOLVES for in-scene
  cells; it survives only for foreign canvases like the editor MINI, out of scope).
- Frame-snapshot assembly stays OFF the rAF hot path (layout commits + camera changes only —
  today's cadence).

S5 amendments (landed with the implementation, graved):
- chart-view v1: SUSPEND = complete content unmount with {cellId, slot, record} retained (the
  strongest « unsubscribe live » — chart-content's B2b teardown holds zero subscriptions);
  RESUME re-seeds from the SAME record. Live view state (pan position) does not survive v1 —
  carrying it rides the §14 serialize/hydrate stash (the P-layout pillar). A disposed view is
  TERMINAL (the controller mints a new one — downstream residency/ready lifecycles key on it).
- chart-view has NO setRect in v1 (deviation from the §3.6 sketch): the composer positions the
  cell slot and the chart's own ResizeObserver re-measures; a stored-but-unread rect would be
  dead state. If the C3 controller needs an explicit nudge, the seam lands there WITH a reader.
- ★ chart-view DROPPED at the S5 seal (p2 MED — dead code): C3/C4 landed the real seams as
  renderSink DI + the SHIPPED composer lifecycle (layout-dom syncIslands → chart-content's
  multi-tenant PaneMount already mints on split, unmounts/remounts on tab switch, disposes on
  close — the §3.6 « reconcile views » sketch dissolved into estate that existed), leaving the
  ChartView FSM unwired: no production importer, a maintainer-misleading claim. Removed with
  its test per the no-dead-code law (git history keeps it). §12bis contentRef parsing re-lands
  in S6 WHERE the data threading consumes it — with a wired consumer, never speculatively.

### 3.7 FrameSnapshot per cell + SVG chrome + axes (S4)

`FrameSnapshot = { dpr, canvasDev, tier, cells: [{ id, rectDev, rectCss, camera, coords,
safeArea, obstacles }], floats, spatial }` (spec §10.2 verbatim — plain data, crosses the
worker protocol). `port.geometry()` ALIASES the snapshot (§15 — the producer already builds
it; a second projection path would be a divergence source, so crosshair + drawings consume
the snapshot, never re-stamped SVG). Each cell = its own `<svg>` keyed `svg.id` (shipped
multi-instance keying) consuming ITS `coords` (CHART_GEOMETRY_FIELDS + paneH + scaleMode).
Axes per cell per DESIGN-axes §3/§8: per-cell time+price strips through the cell's OWN camera
(pure per-rect), per-pane Y INSIDE each cell through the cell's shared camera at the cell's
`cx` (never a per-pane pivot). `safeArea()/obstacles()` per cell (§15.1), recomputed on
layout change, O(1) getters.

S4 amendments (landed with the implementation, graved):
- `portGeometryOf(svg)` is LAZY + IDENTITY-CACHED (key = producer-stash identity × meta identity):
  zero alloc on the live hot path (a tick that only merges the stash allocates nothing; the rebuild
  lands on the next consumer poll), and the alias identity doubles as the consumer's dirty flag.
  The meta (paneH + FRAME-resolved scaleMode) rides a producer-side WeakMap note co-located with
  renderInto's stamp — supersedes §15's « paneH via dataset » consumer read, and stays invisible
  to the editor's raw-dataset goldens. A stash with no note (foreign producer) aliases nothing.
- The canonical `PortGeometry` TYPE lives in chart-render/geometry.ts beside its producer;
  layout/port.ts re-exports it (one source of truth — the flux-campaign lesson).
- safe-area ×4 (layout/safe-area.ts): an obstacle insets an edge IFF its clipped rect touches that
  border (edge-crossing penetration — the iOS inset semantic; the 1-D seed's band generalized);
  an INSIDE float is an obstacle with zero inset (the candidate-chain consumer dodges it); no
  breathing gap in the pure core (consumer-side policy); integers per §15.1.
- Snapshot ownership: coords + camera ALIASED (identity — §15), rects COPIED-frozen (solver
  scratches must not leak), rectCss derived /dpr never re-rounded, tier derived from the cell
  cameras (betaDeg ≠ 0 || (yawDeg ?? 0) ≠ 0 — the RENDER truth; negative pitch tilts, the lone
  mode3d `> 0` site is a prefetch heuristic). The port glue (cellGeometryProviders) reads through
  a getCell indirection so a rebuilt snapshot needs no port re-wiring.
- Per-cell axes: the shipped trackers needed ZERO change — proven by shear-pivot pins (anchors at
  the CELL's cx/cy, never a global or per-pane pivot); pane refs sit at the cell gutter +3 (the
  shipped pane offset; main price labels at +6).
- The crosshair/drawings MIGRATION onto the snapshot happens at S5 port-mount, not S4 — the
  stamped-SVG consumers stay untouched (N=1 byte-identity).
- S5-seal amendment: the migration DEFERRED to S6 with the snapshot FEED itself (chart-boot's
  snapshotInput/onSnapshot are graved null-stubs until the S6 data threading lands the
  per-cell camera/coords accessors). No functional gap: in multi, each cell renders crosshair/
  drawings through its OWN per-cell SVG chrome, island-exact — the snapshot consumers arrive
  WITH their feed, never speculatively (the chart-view lesson, same law).

### 3.8 Liquid gutter + splits UX (S5)

The `.lm-gutter` hit divs and sash sessions are shipped; P6 adds the SKIN: the gutter is a
band-shader family member (§5.2 — same displaced-field WGSL, band mode) painted by the chrome
compositor during gesture windows ONLY (gesture-intent → settle+hysteresis; at rest the
gutter is the static DOM div — I-LM3 zero-cost). Sash drag previews via ghost solve (shipped)
with the liquid band riding the seam; compass gutter-insertion + container-edge bands
(shipped chrome) get chart-cell mins enforced by the solver (`chartView` 320×240 — shipped
minsOfType). Templates: add `t2v` (2 stacked) + `t3v` (3 stacked) to TEMPLATE_SPECS —
`rootOrientation:'column'` single-branch specs; the §12bis ladder + lastCellByTemplate work
unchanged (registry-by-id). **Every skin affordance lands with a live-page witness (S1
doctrine) and real-input reachability BEFORE wiring.**

### 3.9 Multi-chart data + spatial re-thread (S6)

N views = N owned instances; live feeds ref-counted (shipped — N same-symbol cells = 1 feed);
same-symbol drawings SYNC (shipped). Cap: **8 live chart cells** (ruling 6) enforced at the
policy desk (mint refuses beyond 8 — compass greys, the §10.1 refusal pattern; stash/suspend
don't count). Spatial (ruling 5): `SpatialPlacement` gains `hostCellId` (schema v2 rider,
restore re-validates: dead cell ⇒ SURFACE_LOST re-float at rehydrate); lift-over-cell-X binds
X (the gesture knows the drop cell — shipped hit-testing); the spatial session re-threads
per-pane through the HOST view's spatialPort (anchors/LOD/live per host camera — the P5
machinery per instance); `hostChartCell` bus key stays (presence = ANY host alive is wrong —
it becomes per-pane: the machine's `requires` reads its OWN host's liveness through the
placement, the §2bis guard re-keyed). The scene spatial lane carries hostCellId (§3.4); each
cell draws its subset in its region (clip = host cell — a lifted pane is visually INSIDE its
host's window, the P5 semantic generalized). Focus-upgrade §1 rider: the FOCUSED float over a
live chart swaps baked→backdrop (shipped composer seam) — with N cells the overlap test runs
against the UNION of chart cells (frost-policy already takes chartCells[]).

### 3.10 §11bis integral (S7 — ruling 4)

- **Crosshair-sync auto same-asset**: bucket-granular (column/time), coalesced rAF, via
  context-bus (`linkGroup` key exists); TIME always, PRICE when the scale is identical
  (same scaleMode + same asset); passive echo styling (time line only, attenuated) for
  non-pointer cells. Same-window first; the §13bis bus channel shape is honored so P7
  cross-window inherits it unchanged.
- **Link groups**: colored groups (TradingView-family UX) on the pane header chrome;
  `PaneRecord.linkGroup` is the store field (shipped); symbol-link follows the group
  (asset switch propagates to group members through the content seam).
- **Veins (conduit liquide)** with the THREE binding caps, verbatim: (1) gutter SVG/CSS
  chrome at Z20, pulsed per coalesced tick batch — NEVER a compositor draw (data flow never
  arms the GPU compositor); (2) coalescing: decay ≥ 250 ms, saturates at 100 ticks/s;
  (3) spine topology per group (N veins, never N² pairs) + governor rung (§16.1: degrades to
  a static colored seam under pressure; sleeps hidden). « Calme » cuts pulses. Veins address
  gutters by the solver's {branchPath, seam} identity (shipped).

## 4. Slice map (S0-frozen; each sealed 2-CLEAN sequential fresh-Opus)

| Slice | Content | Difficulty |
|---|---|---|
| S1 | **Live-skin harness fix** (HANDOFF block): GEOMETRY-BOUNDS oracle on the live skin path (painted region ⊆ paneRect ± band-width + far-field probe = bare chart) landed as characterization; DIAGNOSE the oversized-band live bug (coordinate/scale on the live path; `.lm-skin-canvas` 300×150 is a graved red herring) then FIX it (fix-now law); doctrine graved: fixture = unit harness, chart.html = integration harness | ●●● |
| S2 | De-glob: kill `export const ChartRender` (chart-render.ts:612) repo-wide; migrate the editor MINI off `renderSecondary` onto an owned instance and DELETE the seam (ruling 1) | ●● |
| S3 | ★ THE HARD SLICE: draw-cells extraction + `'cells'` protocol + worker per-cell residency + cell sink DI + aggregator + tier=max + FX law + seed-before-skip. ANCHOR: N=1 byte-identical (messages + renderer path + pixel parity + R16 ratios) | ●●●●● |
| S4 | FrameSnapshot per cell + geometry-port aliasing + per-cell SVG chrome/coords/axes (incl. per-pane Y) + safeArea/obstacles per cell | ●●●● |
| S5 | split-controller + canvas elevation (bbox law) + liquid gutter skin + compass/templates on chart cells + t2v/t3v + real-input reachability + live witnesses (chart-view: built then DROPPED at seal — §3.6 amendment; the shipped composer lifecycle is the truth) | ●●●● |
| S6 | Multi-chart data: per-record config seeds, N feeds, cap 8, spatial hostCellId re-thread (ruling 5) + focus-upgrade rider | ●●●● |
| S7 | §11bis integral: crosshair-sync + link groups + symbol-link + veins (3 caps + governor + Calme) | ●●● |
| S8 | Integration + e2e + goldens + R16 + campaign close (handoff + memory) | ●●● |

Order: S1 first (it hardens the very harness S5/S7 skin work will be judged by), then S2
(mechanical, unblocks instance hygiene), then S3 → S4 → S5 → S6 → S7 → S8.

## 5. Test matrix (write-time exhaustive; the §22 gates)

- **S1**: bounds oracle (containment + far-field) on live chart.html; red-until-fixed
  characterization discipline; after the fix: green + the luma oracle kept; kill-probe = the
  fix reverted ⇒ red.
- **S3 node**: draw-cells golden — N=1 legacy message replays a committed frame trace ⇒
  encoder log BYTE-EQUAL to pre-palier; N=3 fake-device battery (camera-only delta of cell B
  ⇒ 0 candle bytes for A/C — write counters, the L3 pattern); epoch-per-cell guards (stale
  delta ⇒ hole+reseed, never stale draw); seed-before-skip refusal; tier=max matrix
  (0/1/N tilted; hysteresis release); FX-in-cells assert; region reconcile leak checks
  (mint/close/re-rect); message-order pin (region lands between frames).
- **S3 headed**: N=1 pixel parity (scene canvas vs pre-elevation golden, crop-free since bbox
  ⇒ same dims); R16 ratio bars: elevation N=1 (≈1.0), 2×2 live vs N=1 (bounded), one-tilted
  relief arm/release. Headed-or-skip (headless z=0 → 0 fragments — P5 law ⑤).
- **S4 node**: snapshot golden per layout script; geometry-port aliasing identity (ONE object,
  never a copy); per-cell axes kept-set goldens at β=0 (byte-identical to 2D per cell);
  safeArea/obstacles canonical-order matrix (0/1/2 obstacles, edges, clipping).
- **S5 node**: t2v/t3v lint + ladder round-trips (8→2v→8 memory); bbox law matrix (N=1 ⇒
  no region; contiguous/non-contiguous unions; dpr 1/1.25/1.5/2/2.6 tiling Σ=canvas);
  controller lifecycle script (mint/suspend/dispose vs layout sequences); aggregator
  coalescing (A-tick ⇒ A-only delta). Headed: sash drag with liquid band (bounds oracle
  ACTIVE), compass insert on chart cell, template switch live.
- **S6 node**: cap-8 refusal; ref-count matrix (N same-symbol = 1 feed; mixed); hostCellId
  restore re-validation (dead cell ⇒ refloat); per-pane requires re-key (host A dies, pane
  hosted by B UNTOUCHED — the matrix that kills the global-presence bug). Headed: lift over
  cell B lands in B (clip witnessed), host close re-floats.
- **S7 node**: sync eligibility matrix (same asset × scaleMode × linkGroup); bucket coalescing
  at 100 ticks/s (saturation, decay); spine topology (N members ⇒ N veins); governor rung
  degrade/restore. Headed: two linked cells, real pointer — time line echoes, price only when
  same-scale; veins pulse ≤ caps; Calme cuts.
- **S8 e2e (REAL inputs)**: split 2×2 via compass drags → 4 live cells → sash push-chain →
  tab-background suspends → close re-merges → reload rehydrates (tree+assignments+spatial
  hosts) → kbd docking cross-cell → Calme → bounds oracle green throughout. Uptime + pgrep
  before any headed lane; kill stale :4570; PORT_AUDIO_TESTS=4573.
- **Mutant kill-checks** every seal: cp→mute→RED→cmp-restore, with WRITTEN-patch verification
  (the print-without-write trap bit twice in P5).

## 6. Performance model (§16 — measured, ratio-gated)

- One canvas ⇒ any dirty cell repaints the scene (swapchain re-clears). Cost shape: uploads
  stay per-cell (S5 skip per cell ⇒ 0 bytes for clean cells); draw cost ×N per frame. Bounded
  by cap 8; gated R16 (ratios, never ms): 2×2-live/1×1-live bar set after first calm measure;
  the budget stays D4 (median ≤ 8 ms TOTAL incl. compositor).
- Relief: ONE tilted cell arms full-canvas MSAA (~118 MB transient at workspace-bbox size,
  gesture-window + hysteresis, msaaIntent prepaid) — the graved §10.2 law; governor visibility
  unchanged.
- Veins/crosshair-sync: chrome-only (Z20), never arm the compositor; coalesced rAF; spine
  topology. At rest: 0 frames (I-LM3) — split layouts idle at ZERO GPU work, proven by the
  REST-ZERO pattern (worker post counters frozen).
- Memory: per-cell streams ≤ 320 KB × N (renderer-owned, leak-reconciled); textures/pool
  unchanged; no per-cell swapchain, no per-cell depth.

## 7. Traps (graved — from the living contracts + P5 laws)

1. `region()` STRICTLY between messages (renderer contract (2)) — postMessage ordering gives
   it; pin with a test anyway.
2. FX full-screen only, after `setRegion(null)` (contract (3)) — assert, don't trust.
3. Seed-before-skip PER CELL (contract (1)) — controller-side refusal + node pin.
4. Solver fold order is pinned left→right — never iterate cells by Map order anywhere that
   reaches bytes (rebase §13bis + cross-window bit-identity depend on it).
5. Store notifies SYNCHRONOUSLY — controller bookkeeping BEFORE dispatch (P5 law ①).
6. IDENTITY guards after every await: `views.get(cellId) !== view` + geometry epoch (law ②).
7. null = not-ready silent (a cell hole self-heals via re-seed); onError = real faults (law ③).
8. Headless WebGPU rasterizes 0 fragments at z=0 — pixel proofs headed-or-skip (law ⑤).
9. Stale serve-sources on :4570 serves an OLD checkout (reuseExistingServer) — kill first;
   PORT_AUDIO_TESTS=4573.
10. `.lm-skin-canvas` 300×150 main-thread read = EXPECTED (transferControlToOffscreen) — the
    S1 bug is band geometry/space, not sizing.
11. The aggregator must mark producer lanes clean ONLY after its coalesced message actually
    posts (mode3d's markDashLanesClean discipline, now controller-side).
12. Canvas elevation changes the pane DOM contract — chart-rect/redirect measures must follow
    the SCENE canvas; the compositor's chartBackdrop needs no per-cell change (positional
    sampling of the one texture).

## 8. Not in P6 (declared, owner-visible)

- Multi-window (§13/§13bis execution) = P7. The solver bit-identity + bus channel shapes are
  P7-ready by construction.
- FX lanes inside cells (intros/games stay base-path full-screen).
- Transition passes inside cells (asset-switch morph, type-switch xfade): the ticks DROP at the cell
  sink and the settle re-seeds — a switch inside a cell lands as a SNAP in v1 (S3 amendment; a per-cell
  transient lane is a later palier's seam).
- Editor MINI beyond the S2 migration (it keeps its own canvas — a foreign instance, not a
  scene cell).
- mip L3 third level (measurement-gated, unchanged from P5).
- Cross-window veins degradation (edge pulsation) — designed in §11bis, lands with P7.
