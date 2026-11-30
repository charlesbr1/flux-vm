# Palier 2b — SOTA designs for every remaining tranche (integration layer)

Status: ratified plan, hardest-first order. Protocol for this palier (user decision
2026-07-12): ONE adversarial Opus review per tranche (fix findings immediately), then a
FINAL HARDENING phase re-validating every tranche to a 2-CLEAN streak on the integrated
state. Performance and correctness are the stated priorities.

Execution order (hardest-first under dependency constraints), with the old I2a/b/c names
mapped for handoff traceability:

| # | Tranche | Old name | Difficulty | Depends on |
|---|---------|----------|------------|------------|
| T-A | Chrome riders: header / gutters / floats / handles | part of I2a/I2c | M | none (chrome W6 sealed, riders additive) |
| T-B | dom-host + composer (layout-dom) + providers + EXACT FIT rider | I2c + I2b | **H (hardest)** | T-A renderers |
| T-C | Real boot: IDB + Web Locks + live wos-zones migration | I3 | M-H | none (db-writer sealed) |
| T-D | pointer-adapter + container-adapter | I2a | M | T-A anchors (hit-test) |
| T-E | Page swap: chart page on LM, zone-editor dies | I4 | H (risk) | T-B, T-C, T-D |
| T-F | Playwright headed e2e | I5 | M | T-E |
| HARD | Final hardening: 2-CLEAN streak per tranche | — | — | all |

T-B is buildable before T-D because every adapter input is an injected seam — the composer
is built and matrix-tested against fake feeds; the real wiring is ~10 lines in T-E.

Resolved deferrals (all three pending items become design decisions here):
1. EXACT FIT for docked moves → T-B provider + additive W2 rider (see below). No I1 change.
2. Grab-offset float preview → RESOLVED AS PRODUCT CHOICE: v1 keeps pointer-centered
   previews (I1's documented behavior; re-centering on grab is a common toolkit pattern —
   Chrome tabs do it). Not debt: a deliberate, graved choice.
3. Missing pane header → T-A rider (spec §9/§2bis/a11y §651 require it first-class).

---

## T-A — Chrome riders (header, gutters, floats, handles)

Additive renderers in chrome.ts (sealed module → riders only, style of wrapRootWithLeaf).
All pure VElement producers, node-tested like W6.

- `renderCell` gains a `.lm-cell-header` IFF the group is single-member — the EXACT
  complement of the tab-bar (§10.1: bar iff >1), so every cell has exactly ONE chrome
  band (chart-product doctrine: minimal vertical chrome; a trader's pixels are sacred).
  Multi-member cells already expose per-pane drag anchors (the tabs); a whole-group
  drag anchor is a graved future extension. Attrs: `data-pane` = the (single) pane id,
  `tabindex="0"`, `aria-label` from titleOf, `touch-action:none` inline (declarative —
  no runtime preventDefault for pen/touch drags), close button (UX parity with tabs).
- `renderGutters(layout)` NEW: one `.lm-gutter` div per solved gutter — attrs
  `data-gutter` = `${branchPath.join('/')}@${seam}`, `cursor: col-resize|row-resize` by
  axis, `touch-action:none`, positioned from the SETTLED CompassLayout rects. This
  makes sash hit-testing 100% DOM-walk (no coordinate bands at pointerdown), gives
  hover affordances and a11y anchors for free. (The W2 coordinate resolver stays for
  DROP-compass zones — unchanged.)
- `renderFloat(pane, rect, z, focused)` NEW: `.lm-float` (absolute, z-indexed) =
  header rider + content island (keyed `content:<paneId>` — same island doctrine) +
  8 `.lm-handle` divs `data-handle` ∈ {n,s,e,w,ne,nw,se,sw} (§9), touch-action:none.
- Matrix at write time: EXACTLY ONE band per cell (header iff mono, bar iff multi —
  never both, never neither), gutters positioned per axis (row AND column fixtures),
  gutter key format matches the controller's, float renders 8 handles + island keyed
  stable, islands mount once across re-renders (reuse W6 island test pattern). Key
  mutants: header rendered for multi too (double band); gutter key format drift;
  handle id set incomplete.

## T-B — dom-host + composer + providers + exact fit  (HARDEST)

### dom-host.ts — HostAdapter<Element>
The concrete DOM implementation of the sealed reconciler's `HostAdapter<H>` contract
(reconciler.ts:355; reference-host.ts is the in-memory twin — keep semantics identical,
its tests are the oracle). Delegated events per vnode's frozen DELEGATED_EVENTS: ONE
root listener per type, handler lookup via `WeakMap<Element, handlers>` walking
composedPath-free (plain parentNode walk to root, stop at root). Islands: the op stream
tells when to call mountContent/unmountContent — the host only brokers.
- Perf: applyOps is already minimal (diffed); the host applies verbatim, no extra
  reads (never getBoundingClientRect inside apply — layout reads live in adapters).
- Node tests: structural fake document (createElement → Element-lite objects with
  the narrow surface the host consumes). Browser truth = T-F. Parity suite: replay the
  reconciler test vectors against dom-host-on-fake and reference-host, assert same
  final shape (the cheap-but-strong oracle).

### layout-dom.ts — the composer
`createLayoutDom({ container, model, scheduler, rendererHost, mounts, minsOfType })`
→ `{ invalidate, dispose }`. Owns THE render loop:

- Inputs → scheduler: model subscribe → `scheduler.setInput(solveInputOf(state))`;
  container adapter (T-D) → `setContainer`; drag-controller's `onSashPreview` →
  `setSashPreview` (the dedicated W4 lane).
- ONE RENDER SOURCE (perf-critical): `invalidate()` arms a single rAF; the scheduler's
  `subscribe(solved)` also just invalidates (storing latest solved). The rAF callback
  renders ONCE from {latest solved, uiState}: build vnodes (cells via renderCell +
  header, gutters, floats sorted by z, compass overlay from uiState, ghost) →
  `reconcile(prev, next)` → `applyOps(host)` → `rendererHost.region(chartCells)`.
  Never two DOM writes per frame; preview spam (coalesced pointermoves) collapses.
- uiState (LOCAL, never in the store — commit-at-release doctrine): `{ dockZone,
  dockGhost, dockFits, floatPreview: {paneId, rect}|null, sashPreviewOn }` — written by
  the drag-controller's preview callbacks, each write → invalidate().
- region(): chart-type cells' DEVICE-px rects from the solved layout, passed on every
  render where the set/geometry changed (cheap shallow compare). The composer is the
  ONLY region caller (§10.2).
- dispose(): unsubscribe, cancel rAF, unmount islands (reconcile to null), release host.

### Providers (the old I2b, folded here — they only make sense wired)
- `layout()` = compassLayoutOf(latestSolved, dpr) — CACHED per solve tick, never
  re-solves (perf).
- `topZ`, `floatRectOf`, `solveInput`, `resizeConstraintsOf` = direct state reads;
  float mins from `minsOfType(pane.type)` policy + bounds = container.
- **EXACT FIT (resolves the P2 deferral)**: `fitInput(paneId)` fills a NEW OPTIONAL
  FitInput field `doomedCellId` = the pane's cell id IF the pane is docked and its cell
  is single-member, else null. An ADDITIVE W2 rider inside `wouldFit` honors it:
  ghost = ghostTreeForDrop(zone, tree); if (doomed && the zone does not target the
  doomed cell) ghost = closeLeaf(ghost, doomed); then min-check. Correctness argument
  (graved): insert-then-close ≡ close-then-insert for FIT purposes — the two ops
  commute on the leaf SET and total mins whenever the zone doesn't target the doomed
  cell (self-targets are refused by the model §8 anyway, conservative fit is fine
  there). This kills the gutter-branchPath desalignment trap (the zone maps on the
  CURRENT tree first). I1 stays byte-sealed: it already passes `fit` through.
- Matrix: composer render-once-per-frame (counter under preview spam), vnode shape per
  state fixture, region called with device rects (and NOT re-called when unchanged),
  islands survive re-render, dispose full teardown; providers: doomedCellId mono/multi/
  float; wouldFit rider: {zone kind × doomed presence × fits/misfits} incl. the
  previously-over-greyed case (single-member source, tight container) now ACCEPTED,
  and gutter zones with doomed source still resolved on the CURRENT tree.

## T-C — Real boot (IDB + Web Locks + live migration)

★ CORRECTED against the SEALED db-writer.ts (the doc's earlier single-blob sketch was
WRONG). db-writer is ALREADY log-structured with fencing, boot-replay and election built:
it exposes two seams — `DurableStore` (readSnapshot/readLog/appendLog/writeSnapshot/
truncateLog) and `WriterLockHost` (acquire → WriterLease{lost,release}|null) — plus
in-memory reference impls (createMemoryDurableStore, createMemoryLockHost+steal) that ARE
the test oracles. `openDbWriter` acquires the lock (null ⇒ reader), and `writer.boot(initial)`
does snapshot + idempotent tail replay. So T-C is NARROW: two thin platform adapters + boot
glue + a migration READ. Do NOT re-invent election, replay, coalescing, or fencing.

- `idb-durable-store.ts` — implements `DurableStore` over IndexedDB (injected `indexedDB`
  handle → ambient-pure). DB `wos-layout` v1, object stores: `snapshot` (single key 0 →
  SnapshotRecord) + `log` (keyPath `rev` → LogRecord). Each method = one atomic tx
  (`{durability:'relaxed'}`, resolve on `tx.oncomplete`; the db-writer's applied/durable +
  resubmission protocol is the safety net). truncateLog = delete over
  `IDBKeyRange.upperBound(upToRev)`. readLog = getAll (rev/insertion order; db-writer sorts).
  Lazy-open + cached connection; surface open/quota errors, don't swallow.
- `weblocks-writer-lock.ts` — implements `WriterLockHost.acquire` over navigator.locks
  (injected `locks` handle). `request(name, {mode:'exclusive', ifAvailable:true}, cb)`:
  cb(null) ⇒ someone holds it ⇒ resolve(null) (READER). cb(lock) ⇒ resolve a lease whose
  `lost` fires on our own `release()` (Web Locks are NOT stealable — lost only on release
  or tab-death, where the platform frees it and a waiting tab can acquire). No fallback
  (all WebGPU-era browsers ship Web Locks). v1 election is boot-time: the first tab is the
  writer, others are readers booting from the same IDB (live cross-tab push = §13bis rebase,
  a LATER palier — flagged, not built here).
- `boot-layout.ts` — the glue: `readLegacyZones(localStorageLike)` reads `wos-zones` (the
  EXACT LegacyZones shape src/chart-ui/zones.ts round-trips: `Record<zone, {item,options}[]>`,
  KEY='wos-zones') → `initial = () => migrateFromLegacy(zones, minter)`. openDbWriter →
  writer?.boot(initial) (reader: read snapshot+log directly via the store, fold, no lock) →
  createLayoutModel(bootResult.state) → subscribe(model → writer.persist(cmd, rev++)) →
  compact on idle (logSizeSinceSnapshot threshold). Returns {model, writer, dispose}.
  ★ Migration minter is DETERMINISTIC (stable `uid-z-i` counter over legacy content) ⇒
  two tabs racing the first boot mint BYTE-IDENTICAL states — benign by construction.
  Legacy `wos-zones` is NOT deleted (rollback window; only the WRITE path dies in T-E).
- Version fence: bootResult.state.version > LAYOUT_SCHEMA_VERSION ⇒ reader-only (never
  persist — protects a newer tab's data from older code).
- Matrix (against the memory oracles + fake platform): PARITY {db-writer boot/persist/
  compact over the IDB adapter (fake-idb) ≡ over createMemoryDurableStore, deep-equal
  BootResults} · migration {fresh (no snapshot,no log) ⇒ migrate localStorage; existing
  IDB ⇒ hydrate, no migration; determinism: two boots of the same legacy ⇒ deep-equal} ·
  election {writer gets the lock; a second acquire returns null ⇒ reader; release ⇒ next
  acquire succeeds} · persist {N dispatches ⇒ N log appends at strict rev+1; compaction
  snapshots+truncates} · truncate range correctness · version fence ⇒ no persist ·
  tx/open error surfaced not swallowed. Fakes: hand-rolled structural IDB subset
  (open/tx/objectStore/put/get/getAll/delete/IDBKeyRange) + structural locks. Real browser
  truth = T-F.

## T-D — pointer-adapter + container-adapter

(Design graved at deferred-audit n°7/n°8, upgraded by T-A's DOM gutters.)
- pointer-adapter: pointerdown → hitTargetOf (now 100% DOM-walk: closest header /
  tab / handle / gutter anchors from T-A) → found ⇒ setPointerCapture + latch pointerId
  + feed W1 press. getCoalescedEvents ordered (fallback: the event itself). Latched-id
  filtering (2nd finger ignored). Escape/blur/pointercancel/lostpointercapture → cancel.
  clientXY translated by root rect CACHED at down, refreshed via container callback
  (never per-move — no layout thrash). Listeners: ALL attached at construction; idle events
  early-return via the pointerId latch (negligible idle cost, simpler than arm/disarm churn);
  dispose removes every listener + releases an active capture. tMs = event.timeStamp verbatim.
- container-adapter: injected RO factory; initial sync emit; contentBoxSize with
  contentRect fallback; dpr via matchMedia re-armed per change (one-shot trap); dispose
  disconnects. Feeds composer.setContainer + pointer-adapter's rect refresh.
- Matrix: per graved design (down-on-target/none, coalesced×3-ordered, fallback,
  foreign-pointer ignored, Escape/blur, translation, dispose releases capture+listeners,
  no-throw fuzz) + hitTargetOf on T-A anchors (each anchor kind × nesting × absent).
  Key mutants: coalesced-ignored, rect-translation-dropped, latch-broken, escape-dead,
  dispose-leak, MQL-one-shot.

## T-E — Page swap (chart page on LM) — FULL scope, via RE-PARENTING

User decision (2026-07-13): FULL swap — the LM becomes the SSOT for BOTH pane docking AND the
control-widget zones. User then flagged concern about destroying the editor work. This design
RESOLVES that: the SOTA move is RE-PARENTING, not deletion. The key facts from recon make the
"destruction" far narrower than it first looked:

★ THE UNLOCKING INSIGHT (verified in code):
- `SlotContribution` (layout-store.ts:55) = `{uid, item, options}` — BYTE-IDENTICAL to a zone
  entry `{item, options?}`. The LM `state.slots` IS the zones model; migrateFromLegacy's
  ZONE_TO_SLOT already maps the 8 zones → 8 named slots. So the DATA is already unified.
- `zone-host.ts` renders `{item, options}[]` from the `TOOLBAR_ITEMS` registry into a lane
  (orientation/flow) — it is AGNOSTIC to where the list comes from. Feed it `state.slots[id]`
  instead of `loadZones()` and it works unchanged.
- Therefore the whole widget ECOSYSTEM (item catalog, per-item lifecycle, settings vitrine,
  form rendering, presets, hover affordance) is ORTHOGONAL to the layout SSOT and SURVIVES.

What actually dies is NARROW: (a) `zones.ts` PERSISTENCE (loadZones/saveZones over the
`wos-zones` localStorage key) — subsumed by the LM's durable boot (T-C); (b) the DUPLICATE
drag-math — but even that is RE-PARENTED, not deleted (amenager's lane interaction is exactly
the right reference for slot-lane reordering; it retargets onto LM slot commands).

### Per-file map/drop table (the ratified plan)

| File | Verdict | What happens |
|------|---------|--------------|
| `toolbar-items.ts` (TOOLBAR_ITEMS registry) | **KEEP** | the widget catalog — untouched, orthogonal to layout |
| `zone-host.ts` (renders one lane) | **KEEP + reparent feed** | fed from `state.slots[id]` instead of a zones map; render/lifecycle/error-isolation unchanged |
| `vitrine.ts` (widget settings showcase) | **KEEP** | orthogonal — "settings are widgets", no layout coupling |
| `schema-form.ts` (form renderers) | **KEEP** | orthogonal — reused by any configurator |
| `live-hover.ts` (hover ⠿ handle on placed widgets) | **KEEP + retarget** | targets `.lm-slot` tiles fed by LM slots; opens vitrine/settings unchanged |
| `zone-flow.ts` (overflow policy per zone) | **KEEP → slot metadata** | per-slot scroll/grow choice moves onto the slot (LM slot metadata or a sidecar store, decided in E1) |
| `zone-presets.ts` (named layouts over wos-zones) | **REPARENT** | a preset stores an LM `state.slots` snapshot (or a full workspace) instead of raw zones; apply = dispatch replace-slots. The existing preset UX survives |
| `chart-controls.ts` (8-zone controller) | **REPARENT** | mounts 8 zone-hosts fed by LM slots; the load/save funnel (loadZones/saveZones) → LM model dispatch/subscribe; its reactive dataChanged/rendered loop is KEPT |
| `amenager.ts` (in-situ arrange drag-drop) | **REPARENT (the crown jewel)** | its lane-level grab/insert/flip/bin interaction retargets onto LM slot commands (move-contribution, reorder, remove). This is the "editor work" — it is KEPT and UPGRADED, not destroyed |
| `zone-editor.ts` (modal WYSIWYG « Vue plan ») | **KEEP as-is or retire** | E5 decision: keep it as the modal plan-view over LM slots (reparent its save), or retire it since amenager is the primary surface. Not load-bearing either way |
| `zones.ts` — the MODEL constants (ZONES, zoneOrientation, zoneEdge, zoneFlow, canPlace) | **KEEP** | pure geometry/policy helpers, no persistence — consumed everywhere |
| `zones.ts` — loadZones/saveZones/normalizeZones over `wos-zones` | **DROP** | the ONLY real deletion: persistence dies (LM boot from T-C is the SSOT). `wos-zones` localStorage kept read-only for the migration + rollback window |

Net: of ~11 files, ONE loses a function-group (zones.ts persistence); everything else is kept
or reparented. The user's editor investment (amenager, zone-editor, vitrine, presets, forms)
is preserved — amenager is retargeted onto the superior LM drag system, not thrown away.

### Architecture

- LM `state.slots` = the single source of truth for control widgets. The composer (T-B) already
  renders panes; E1 extends it (or a sibling slot-composer) to render the 8 named slots as
  chrome LANES around/inside the chart cell, each a `zone-host` fed by `state.slots[id]`.
- Slot mutations = new LM commands (add/remove/move/reorder contribution) on the sealed store —
  a SMALL additive rider to layout-store (like W5's template ops), each an undo entry.
- Lane drag = amenager's interaction retargeted to emit those commands (its geometry/flip/bin
  logic is the reference; the mutation sink changes from saveZones to model.dispatch).
- Persistence = automatic: the LM boot (T-C) snapshots `state` (which includes slots) — no
  separate wos-zones write. The 2-SSOT gotcha is RESOLVED because there is now ONE SSOT.
- Pane mounts: 'chartView' → per-cell createChartRender + region() (GPU under the DOM sandwich);
  panel panes → DOM mounts; the 8 slot-lanes → zone-hosts.

### ★★ CORRECTION (2026-07-13, verified in code) — the swap is MUCH smaller and lower-risk

Two assumptions in the E1 spec below were WRONG; the code shows the real picture:

1. `set-slot-entries {slotId, entries}` ALREADY EXISTS and is SEALED (T9, 2-CLEAN):
   reducer (layout-store.ts:473, empty⇒absent-key I-LM3), EXACT invert (:703), duplicate-uid
   lint (:822), round-trip + lint tests. So the contribution mutations need NO new store
   commands: add/remove/move-within/set-options = `set-slot-entries` on one slot;
   cross-slot move = `batch[set-slot-entries(from), set-slot-entries(to)]` (batch is one undo
   entry, already invertible); preset apply = `batch` over the slots (or replace-layout).
   ⇒ E1's "4 new slot commands + inverses + lint" is UNNECESSARY — the primitive is done.

2. The 8 zones are positioned by the CHART-FRAME CSS GRID, not the LM. `chart-controls` mounts
   the 8 zone-hosts into pre-existing container elements. The composer must NOT render slot
   lanes (that would duplicate the CSS positioning in JS — invasive, risky). The LM owns the
   DATA (state.slots); the CSS grid keeps positioning the containers.
   ⇒ E1's "composer renders slot lanes" is UNNECESSARY and WRONG (layer-law: composer T1
   can't import zone-host T3 anyway).

REVISED SCOPE — the widget-zone swap is a PURE DATA RE-PARENT (no sealed-store change, no
composer change):
- E3 (the real meat): `chart-controls` reads `model.state().slots` (via a zone↔slotId map,
  = ZONE_TO_SLOT inverse) instead of `loadZones`; its mutation funnel dispatches
  `set-slot-entries`/`batch` via the model instead of `saveZones`; presets capture/apply
  `state.slots`. `amenager` unchanged (it already goes through `ctx.mutate` → the funnel).
- E4: the chart page boots the LM (T-C bootLayout) and passes the model to chart-controls;
  the `wos-zones` WRITE path dies (persistence = the LM's durable boot).
- E5: retire zones.ts persistence (loadZones/saveZones/normalizeZones); keep the geometry
  helpers + the ZONE model constants. Legacy wos-zones read-only for migration + rollback.
- ONE open decision — FLOW (zone-flow's grow/scroll per zone): it already lives in a SEPARATE
  store (zone-flow.ts: "stored separately so zones.ts stays untouched"). Options: (a) KEEP it
  separate (zero sealed-store change, but a small 2nd persistence — not truly one-SSOT); (b)
  REPARENT via a new `set-slot-flow` + `WorkspaceState.slotFlow?` (true one-SSOT, the ONLY
  sealed-store change in the whole swap, own 2-CLEAN seal). Recommend (b) for a clean single
  SSOT since the user chose the full swap — but (a) is a valid pragmatic fallback.

⇒ There is NO "E1 store rider" and NO "E1 composer lanes". The swap = E3 (reparent
chart-controls) + E4 (page boot) + E5 (retire persistence) + optionally set-slot-flow. The
map/drop table above stands; only the "how" got simpler. The pane-docking page boot (E4's
LM-for-panes half) is the other half of E4.

--- (superseded spec kept for the mutation-vocabulary reference) ---

### ★★★ SCOPE REALIZATION (2026-07-13, from reading src/chart-app/chart-boot.ts)

The live chart page (chart-boot.ts:299) mounts ONE chart (createChart) + the 8 CSS-grid control
zones (#zone-top/#zone-left/… positioned by chart.html's grid), fed from wos-zones. There are
NO dockable panes today. So T-E's two halves are VERY different work:

- HALF A — WIDGET ZONES → LM SLOTS (the reparent): small, low-risk DATA swap. chart-controls
  reads model.state().slots (zone↔slotId via ZONE_TO_SLOT) + dispatches set-slot-entries/batch
  instead of loadZones/saveZones. The 8 CSS containers stay put. E3/E4/E5 as revised above.
- HALF B — PANE DOCKING ON THE CHART PAGE: this is a NEW FEATURE, not a swap. The chart page
  has no dockable panels. Wiring the LM here means the chart becomes ONE CELL in a dockable
  workspace (drag/split/float panels around it) — a major product + UX change (the chart is no
  longer full-bleed). This is the LM's headline capability, but it's net-new functionality, and
  whether/how the chart page adopts it is a PRODUCT DECISION for the owner.

⇒ The user's ratified "full swap by reparenting" was about HALF A (the control-widget zones —
that was the A/B question). HALF B (making the chart page a dockable workspace) is a separate,
larger product call that was NOT part of the A/B question. NEEDS owner direction before any
live-page pane-docking work. HALF A can proceed independently.

### ★★★ CONTROL MODEL — OUTER (shared, follows focus) vs INNER (per-chart) (owner 2026-07-13)

The 8 control zones are TWO different natures, so they behave differently — this resolves the
multi-chart-controls question cleanly and matches TradingView:

- **OUTER (4 zones: topOuter/leftOuter/rightOuter/bottomOuter)** = WORKSPACE-LEVEL, SHARED. ONE
  set positioned around the WHOLE workspace (the outer frame). Placed ONCE (for all). They DRIVE
  the FOCUSED chart. → content lives in the LM WORKSPACE SLOTS (`state.slots`, 4 slots). Half A
  reparents ONLY these 4. A "focus router" binds them to the focused chart's api; on focus change
  they rebind. Refinement: bind to the last-focused CHART pane (focusing a non-chart panel keeps
  the toolbar on the previous chart, never blanks it).
- **INNER (4 zones: topInner/leftInner/rightInner/bottomInner)** = PER-CHART, part of the CHART-APP
  content. Each chart cell renders its OWN 4 inner-edge overlays, driving THAT chart. Placed PER
  pane; they TRAVEL with the chart (move the cell → its inner controls move). → content lives in
  the chart-app's PER-INSTANCE config, NOT in workspace slots.

Architecture consequences:
- The workspace ROOT is wrapped by the 4 outer CSS-grid zones (today's `.chart-frame` outer grid,
  but around the LM workspace instead of a single chart). Inside: the LM cells; each chart cell
  carries its 4 inner overlays (rendered by its chart-app).
- FOCUS ROUTER (new, small): watches `WorkspaceState.focused`; resolves the focused (or last-
  focused) chartView pane → its chart-app api; (re)binds the outer controls (asset/tf/indicators…)
  to it. Non-chart focus → keep the previous chart bound. This is the ONE coupling between the
  shared outer toolbar and the per-cell charts.
- CHART-APP (chart-content module) owns: createChart + the 4 INNER overlays (from per-instance
  config) + the chart's own consumers (drawing manager, htf/tampons…) + exposes its api + registers
  with the focus router on mount / unregisters on unmount.
- PER-CHART CONFIG persistence (asset, tf, indicators, drawings, INNER-control arrangement): part
  of the persisted workspace so it survives reload + travels with the pane. Decision: carry it in
  the LM state as an OPAQUE per-pane content-config blob (one SSOT — the LM stores it without
  understanding it, like contentRef) rather than a 2nd store. (Confirm at impl.)
- MIGRATION (wos-zones → this model): the 4 OUTER zones → workspace slots (existing ZONE_TO_SLOT
  for the outer ids); the 4 INNER zones → the DEFAULT chart's inner config (seed cell:main's
  chart-app). ZONE_TO_SLOT currently maps ALL 8 → slots; split it: outer→slots, inner→chart config.
- EDITING: OUTER edited once (workspace-level — amenager reparented to workspace slots, Half A);
  INNER edited PER chart (amenager scoped to a pane's inner zones — a per-pane arrange mode).

Reshaped sub-tranches (supersedes the earlier B2 sketch):
- B2a — chart-content module: createChart + 4 inner overlays (per-instance config) + the chart's
  consumers + api + focus-router registration. (The big one; imperative today, Flux-app-shaped.)
- B2b — focus router: focused-chart → outer-controls binding (rebind on focus change).
- B2c — outer frame + page boot: wrap the workspace root in the 4 outer zones; chart-boot registers
  chart-content + boots the workspace. wos-zones write dies.
- Half A (folded): reparent the 4 OUTER zones → workspace slots; the 8→4 split.
- B2d — per-chart inner editing (amenager scoped to a pane).
Each 2-CLEAN (Opus reviews resume 2026-07-18; headed T-F validates the live wiring meanwhile).

### ★★★ B2 SOTA DESIGN (full chart-boot.ts recon done, 2026-07-13)

The 526 lines partition CLEANLY into per-chart vs global — the same outer/inner split, at the
code level:

PER-CHART → the `chart-content` module (one per chartView cell, mounts into the CELL SLOT):
`createChart(slot)` + everything that overlays/uses a SPECIFIC chart — drawingManager,
convictRegister, htfOverlay, returnDigest, tampons/floor overlays, syncToolChrome (the
slot's classList), self-grade flag, and ALL the `api.subscribe(...)` wiring (error/dataChanged/
drawingsChanged/drawToolChange/sentinelReview). Today these mount into `#chart-root`; they move
to the slot. THIS module IS "the chart app" (imperative now, a Flux app later — the PaneMount
contract is unchanged).

GLOBAL → stays in `chart-boot` (ONE set): the 8-zone `chartControls` (`#zone-*`), `amenager`
(`.chart-frame` arrange mode), `zoneExtentsPublisher`, the ⌘K `toolPalette`, the document-level
draw-tool keydown, the address-bar `history.replaceState`. These are SHARED and bind to the
FOCUSED chart's api.

THE FOCUS ROUTER (the ONE coupling — small, forward-compatible): a `chart-registry` where each
chart-content registers its `{api, internal}` by paneId on mount / unregisters on unmount, and
resolves the focused chart's api from the LM `focused` field, emitting on change. The global
controls bind to `registry.focused()`. v0 (single chart) = bind once when the sole chart
mounts (no rebinding). v-next (multi-chart, the outer/inner model) = rebind on focus change —
the router IS exactly the outer-controls mechanism, so v0 builds the seam multi-chart needs.

STRUCTURE: chart.html's `#chart-root` becomes the WORKSPACE root (LM cells live here); the outer/
inner `#zone-*` containers + `.chart-frame` stay as the frame AROUND the workspace (Half A later
reparents the 4 outer to LM slots). chart-content mounts the chart + its per-chart overlays into
the cell slot; chart-boot builds the global controls when `registry.focused()` first resolves.

V0 SCOPE (minimal, shippable): single chart in cell:main; docking machinery LIVE (float panels
around it; splitting into a 2nd chart is possible but the global controls stay bound to the first
— full multi-chart routing deferred). Header on the chart cell kept (revisit hide-on-solo later).

VALIDATION: headed — extend `lm-workspace.spec` to load the LIVE chart page (chart renders in a
cell, a panel docks, controls work, reload persists). Opus review (budget back). ⚠ can't
deploy-verify while the git server is down — headed against the local server is the safety net.

EXECUTION ORDER: (B2a) chart-registry (tiny, unit-testable). (B2b) chart-content module = extract
the per-chart tooling from chart-boot (the big move; ~300 lines relocate, `#chart-root`→slot).
(B2c) chart-boot restructure: boot the workspace, build the global controls on focused() resolve.
(B2d) headed spec against the live page. Each committed locally (server down), pushed together
when it's back. Each 2-CLEAN (Opus) + headed.

### ★★★ B2b — chart-content.ts (the chart app AS a PaneMount) — IMPLEMENTATION SPEC (2026-07-13)

Full line-by-line recon of chart-boot.ts done. The 526 lines partition CLEANLY into PER-CHART
(→ the new `src/chart-app/chart-content.ts`) vs GLOBAL (stays in chart-boot, bound to
`registry.focused()` at B2c). Contracts pinned: `PaneMount = { mount(slot, paneId, record):void;
unmount(slot, paneId):void }` (layout-dom.ts:41); `mounts(record)` is called PER pane instance
(each chart cell → its own PaneMount → its own createChart); `api.subscribe(event,cb): ()=>void`
RETURNS an unsubscribe; every overlay factory returns `{ dispose() }`; on close layout-dom calls
`api.unmount(slot,paneId)` then the F5 reconciler removes the slot subtree.

**THE NEW DISCIPLINE = TEARDOWN (the correctness crux).** chart-boot today NEVER disposes — the
page owns ONE chart for its lifetime, so every `api.subscribe` and every overlay lives forever. In
a workspace a chart cell mounts/unmounts repeatedly (split, close, template switch, undock), so
`chart-content.unmount` MUST fully tear down or every dock/close LEAKS a subscription + an overlay
(memory growth AND a dead chart still driven by events → double-drive bugs). Slot-DOM removal alone
is NOT enough: overlays hold NON-DOM resources (controls-3d rAF loop + pointer listeners; others'
`dispose()` = `el.remove()`). This leak-freeness is INVISIBLE headed → it is the reason to
node-test with a fake api that COUNTS subscribe/unsubscribe and fake overlays that record dispose.

**ARCHITECTURE — `makeChartContent(deps): PaneMount`, ambient-pure by injection (the B1 pattern).**
Every DOM / platform / factory / global-state seam is a dep → node-testable with fakes; chart-boot
(B2c) passes the reals; headed (B2d) proves the live page. The already-sealed PURE computes are
imported DIRECTLY (node-safe): computeStructure, findGhosts (core/structure); computeHtfLevels
(chart/htf-levels); computeNoiseFloor, assessStop, floorBands (chart/noise-floor); crossScanSentinels
(chart/sentinel-cross-scan); drawingsScopeOf (chart/representation-scope); formatPriceFull
(chart-render/price-scale). Only these get INJECTED (they touch DOM/platform/global or the test must
fake them):
  · createChart, internalOf                                              (the chart factory + privileged surface)
  · makeDrawingManager, makeConvictRegister, makeHtfOverlay, makeTamponsOverlay,
    makeNoiseFloorOverlay, makeReturnDigest, makeControls3D               (overlay factories → {dispose})
  · storage (Storage-like), now (()=>epoch SECONDS — deterministic tests), toast (msg,kind,ms)=>void
  · assetSeries (the AS singleton: resolve/stepSec/baseOf/warm), assetLabel ((id)=>string; chart-boot
    owns the listAssets fetch + map, injects the lookup)
  · registry (ChartRegistry<ChartHandle>), syncControls (()=>void), makeChartConfig
    ((record, getSelfgrade)=>ChartConfig — chart-boot builds it from URL params + the settings
    singletons ConvictSettings/PositionSettings/LineSettings/TextSettings/FireEffect + default3D;
    those globals STAY in chart-boot), dimEl (()=>Element|null — controls-3d dims the drawing edge).
`ChartHandle = { api; internal }` — what the registry stores; global widgets read
`registry.focused().api/.internal`.

**mount(slot, paneId, record):**
  1. `selfgradeOn = storage.getItem('wos-selfgrade')==='1'` (per-instance flag).
  2. `api = createChart(slot, makeChartConfig(record, ()=>selfgradeOn))`; `internal = internalOf(api)`.
  3. Wire ALL per-chart consumers into the SLOT (each was `document.getElementById('chart-root')`):
     drawingManager, convictRegister, htfOverlay(+flags+refreshHtfLevels), tamponsOverlay(+the
     live-diff state machine+refreshTampons), noiseOverlay(+floor+crosshairMove), returnDigest
     (+pendingFocus+sentinelReview+`briefed`), controls3D(host=slot, dimEl=deps.dimEl()),
     syncToolChrome (toggles the SLOT's classList, not #chart-root).
  4. COLLECT every `api.subscribe(...)` unsub into `subs[]`; every disposable overlay into `disp[]`.
  5. Wire the `api.toggle*/get*` seam (htf/tampons/floor/manager/convictRegister/selfgrade) onto
     `api` — this is HOW the shared chart-overlays widget drives the FOCUSED chart (through the api).
  6. `registry.register(paneId, { api, internal })`.

**unmount(slot, paneId)** (idempotent — a `torn` guard):
  1. `registry.unregister(paneId)`  (stop routing to a dying chart FIRST).
  2. `for (const off of subs) off()`  (unsubscribe EVERY api subscription).
  3. `for (const o of disp) o.dispose()`  (release overlay non-DOM resources).
  4. `api.destroy()`.

**Per-chart TAMPONS live-diff state machine** (the one non-trivial per-instance logic, ~15 l):
`tampPrevProv / tampGhosts / tampLen / tampKey` + `emitTampons(ser, diff)` + the rendered-handler
gate (`diff` only when `st.asset+':'+st.tf === tampKey && ser.length > tampLen` — a native-tf
bar-close on the SAME symbol). Reset on dataChanged (fresh baseline, ghosts cleared). GHOST_CAP=64.
Worth its own node assertions (fake api emitting rendered/dataChanged over a fake series).

**api.toggle* typing:** chart-boot assigns `api.toggleHtf=…` though ChartApi (chart-api.d.ts:280)
has no such field — it typechecks because createChart's return is structurally loose (the api
object is built untyped, `any` in places). chart-content mirrors the assignment verbatim; if strict
mode rejects it under the new module, use `toolbar-items.ts:68`'s already-declared OverlayToggle
interface (`toggleHtf?:()=>void …`) as ONE documented local cast.

**STAYS GLOBAL (chart-boot, B2c) — bound to `registry.focused()`:** setLiveCandles (once);
toolbarCtx + chartControls (the 8 zones); dataChanged→address-bar `history.replaceState`
(chart-boot subscribes the FOCUSED api); amenager + customizeBtn; chromeReserves + RAIL/BOTTOM
reserves; zoneExtentsPublisher; indPicker (items/onAdd via focused; instancesChanged/typeChange
subscribed on focused); toolPalette (⌘K) + the document keydown; bottomInset + its change-listener;
listAssets→assetLabels (injected into chart-content as `assetLabel`); window.chartApi / ChartPage /
ChartPageInternal (set from focused). v0 single chart → these bind ONCE when the sole chart
resolves; `registry.subscribe` re-binds on focus change (v-next: unsub old api + sub new, using the
subscribe-returned unsubs).

**COUPLINGS chart-content ↔ global (only TWO, both clean):** (a) the `api` IS the interface — global
widgets drive the focused chart via `registry.focused().api` (toggles, indicators, tools); no direct
reach into chart-content. (b) `syncControls()` — a per-chart panel close (drawingManager/
convictRegister `onClose`) asks the toolbar to re-reflect its toggle state; harmless for ANY chart
(sync() re-reads the FOCUSED chart), injected as `()=>chartControls?.sync()`.

**TEST MATRIX (node, fakes) — verified complete at write time:**
  · mount → createChart called once with (slot, config); registry.register(paneId,{api,internal});
    each overlay factory received the SLOT (not a stale #chart-root).
  · toggles → each api.toggle* flips the RIGHT overlay.setVisible + persists storage; get* reflect.
  · dataChanged → htf levels recompute, tampons baseline reseeds (ghosts cleared), floor refreshes
    (lazy: only when floorOn), drawingManager+convictRegister refresh; address bar NOT touched.
  · rendered → projects htf/tampons/noise under the fresh-coords gate (null when isTransitioning OR
    viewStart mismatch); tampons live-diff fires ONLY on native-tf bar-close (length grew + same key).
  · crosshairMove → floor assess only when floorOn && noiseFloor.
  · sentinelReview → briefs ONCE (`briefed`); cross-scan concat; pendingFocus jump after the
    cross-symbol dataChanged.
  · unmount → registry.unregister; EVERY subs.off() (count == subscribe count — the leak test);
    EVERY overlay dispose; api.destroy. 2nd unmount = no-op (idempotent).
  KILL-MUTANTS: mount-not-register · unmount-not-unregister · unmount-skips-ONE-subscription (leak)
  · unmount-not-destroy · toggle-wrong-overlay · rendered-gate-removed (drift) · tampons-diff-
  without-key-guard (stale ghost burst) · tampons-diff-without-native-tf-guard (§5: a derived tf
  gets live-judged on synthetic candles) · controls3D-not-disposed (rAF leak).

**RISKS:** (a) `#chart-root`→slot for the 7 overlay hosts — headed catches a miswire; (b) teardown
completeness — the node leak test is the proof; (c) the api.toggle* typing — tsc tells us at write;
(d) zoneExtentsPublisher.plotRoot was #chart-root, now the workspace root — GLOBAL, resolved at B2c
against the live DOM (headed), NOT B2b's concern.

### ★★★ B2c — chart-boot.ts restructure — IMPLEMENTATION SPEC (Fable recon 2026-07-13)

The destructive live-page wire-in. B2b (chart-content) is IMPLEMENTED multi-tenant (one
PaneMount serves N panes via a paneId→instance Map), so chart-boot builds it ONCE. The T-F
harness (tests/fixtures/lm-workspace-harness.html) is the REFERENCE for the real-seam wiring —
copy its shapes, don't reinvent.

**chart-boot.ts new skeleton (order matters):**
 1. KEEP top-level: all imports, `setLiveCandles(LiveCandles)` (must precede any createChart),
    the settings singletons, URL `params`.
 2. `const registry = createChartRegistry<ChartHandle>()`.
 3. `deps: ChartContentDeps` = { createChart, internalOf, the 7 real factories, storage:
    window.localStorage, now: () => Math.floor(Date.now()/1000), toast: (m,k,ms) =>
    Toast.show(m, k ?? 'info', ms ?? 4000) (console.warn fallback), assetSeries: AssetSeries,
    assetLabel: (id) => assetLabels.get(id) || String(id || '').toUpperCase() (the Map stays in
    chart-boot, fed by listAssets), registry, syncControls: () => { chartControls?.sync(); },
    makeChartConfig: (record, getSelfgrade) => ({ asset: params.get('asset') || 'btc', tf:
    params.get('tf') || '1d', getSelfgrade, a11y: true, convictSettings, positionSettings,
    lineSettings, textSettings, fireEffect, default3D: … }) — v1 note: the config still reads
    URL params (ONE chart); per-pane contentRef-driven config = the multi-chart follow-up,
    dimEl: () => document.getElementById('zone-left') }.
 4. `const chartContent = makeChartContent(deps)` (ONCE — multi-tenant).
 5. `bootChartWorkspace({ store: createIdbDurableStore(indexedDB…), lockHost:
    createWebLocksHost(navigator.locks…), legacyStorage: window.localStorage, root: #chart-root,
    doc: document, keyHost: window, containerEl: #chart-root, frames: rAF-queue, timers,
    makeResizeObserver, matchMedia, getDpr: () => devicePixelRatio, mountContent: (record) =>
    record.type === 'chartView' ? chartContent : placeholderPanel, isChartPane, minsOfType
    (chartView ≥ 320×240, panels 120×80 — owner-tunable), titleOf })` — exact env shapes = the
    T-F harness.
 6. LM→registry link: `model.subscribe(() => registry.setFocused(model.activeWorkspace().focused))`
    + one initial call. ★ CORRECTED (B1 P5 audit, 2026-07-14): NO B1-assembled path mints
    `set-focused` today — the composer mints set-active-tab/close-pane/drag commands only, and
    the model's requestFocus/focusReturn helpers exist UNCALLED. So this wire is provably INERT
    in v0 (always setFocused(null) → the registry keeps its target). v0 focus is
    REGISTRATION-DRIVEN by design (first register = target; unregister falls back to the first
    live chart) — exactly right for mono-chart. KEEP the wire anyway (1 line, zero cost, becomes
    live the day click-to-focus mints set-focused — that lands with multi-chart routing, v-next).
    v-next NOTE: `setFocused(paneId)` for a CHART whose register has not landed yet is treated
    like a non-chart focus — the intent is DROPPED, not remembered (deliberate v0 simplicity).
    Multi-chart routing must order register-before-focus, or teach the registry one pending target.
 7. GLOBALS on first resolve: `registry.subscribe(h => …)` + immediate check — first non-null
    handle → `buildGlobals(handle)` ONCE (toolbarCtx {api: handle.api}, chartControls,
    zoneExtentsPublisher, amenager+customizeBtn, indPicker, toolPalette+keydown, bottomInset,
    RAIL/BOTTOM reserves, window.chartApi/ChartPage/ChartPageInternal, the dataChanged→
    replaceState+warm subscription on handle.api). LATER handles (multi-chart v-next): re-point
    window.chartApi/ChartPage/ChartPageInternal + move the replaceState/warm subscription
    (keep the returned unsubs); makeChartControls stays mono-bound v0 (documented degradation:
    a 2nd chart's toolbar routing = v-next).
 8. beforeunload → `ws.flush()` (persist-before-unload; bootLayout chain).

**CSS**: chart.html gains the lm-* block (harness base: .lm-cell-header/.lm-tabbar/.lm-tab/
.lm-gutter/.lm-float/.lm-handle + a REAL .lm-compass/.lm-compass-seam/.lm-compass-edge skin —
the harness never styled the compass). #chart-root keeps its frame position; the workspace
renders inside it.

**⚠ E2E BLAST RADIUS (re-verified at seal pass-1 — the original count was WRONG)**: ~46 specs
`page.goto` chart.html: the WHOLE `tests/chart/*` suite (~37 specs: a11y, drawings, obstacles,
controls, panzoom, series-type, multi-instance…) PLUS ~9 top-level (chart-3d — ~198
window.chartApi/#chart-root usages —, arcade-tetris ×2, arcade-xenon-reducedmotion,
arcade-zelda…). The original audit counted only the top-level five and shipped a red
`tests/chart/` suite past the pose gate (island relocation regressions: tool cursor, a11y
figure host, S6 obstacles). THE B2C GATE = `npx playwright test tests/chart/ --project=
chromium-desktop` + the top-level chart.html specs, ALL green (feedback_seal_gate_full_e2e:
grep ALL the specs — including subdirectories — never assume).
zoneExtentsPublisher.plotRoot stays #chart-root (the wheel now lives inside a slot INSIDE it —
measurement unchanged). The zone-editor/wos-zones SAVE path stays alive until Half A/E5.

### HALF B — dockable chart workspace (ratified 2026-07-13: A + B)

Goal: the chart page runs on the LM — the chart is ONE cell in a dockable workspace; users
drag/split/float/tab it and future panels. Rendering model DECISION: N INDEPENDENT
`createChart(slot)` instances (one per chartView cell), NOT the region single-renderer. Rationale:
the chart lib is ALREADY multi-instance (games-chart-api + pro-restructure removed `_liveInstance`,
per-pane subsystems done), so N-instance works today with zero chart-lib change; the region()
GPU-sandwich single-renderer (§10.2) is a PERF optimization deferrable to a later palier
(rendererHost stays null in v1 — the composer already tolerates null). Correctness first, the
GPU sandwich when the cell count makes it pay.

Sub-tranches (each its own 2-CLEAN seal; B1 is the testable core, B2 is the destructive wire-in):

- **B1 — chart-workspace-boot.ts (chart-app, testable core)**: the one function that assembles
  the LM workspace for the chart page. AMBIENT-PURE BY INJECTION (all DOM/platform/chart-factory
  seams injected → node-testable with fakes; the live page passes reals in B2). Assembles:
  bootLayout (T-C: IDB+locks+migration) → model → createResizeScheduler(frames, solveLayout) →
  createLayoutDom (T-B composer) with the PANE-MOUNT POLICY {chartView → createChart(slot, config)
  returning a PaneMount whose unmount = api.destroy(); panel types → their DOM mounts;
  minsOfCell/paneMinsOf/isChartPane/titleOf policies} → createPointerAdapter(root, gesture, keyHost)
  + createContainerAdapter(el, RO, matchMedia) wired to the composer. rendererHost: null (v1
  N-instance). Returns {model, dom, dispose}. Matrix: boot mounts the chart cell (createChart
  called once with the cell slot), a split creates a 2nd chart instance, close destroys the
  instance (api.destroy called), dispose tears down all + adapters, pointer→gesture→controller
  round-trip drives a real dock. Fakes: fake createChart (records mount/destroy), fake DOM/RO/
  locks/idb. Kill-mutants: chartView-not-createChart, close-not-destroy, adapter-not-disposed.
- **B2 — wire into chart-boot.ts (LIVE PAGE, destructive)** — SIZED 2026-07-13: NOT a one-line
  swap. The chart `api`/`internal` has **58 consumers** across chart-boot.ts (526 lines: drawing
  manager, convict register, htf/tampons overlays, error/dataChanged subscriptions, settings…),
  all assuming the synchronous `const api = createChart(root)` at :55. In the workspace, the chart
  is created ASYNC when cell:main's chartView pane mounts (inside the composer render), so those
  58 consumers can't reference `api` at module-eval time.
  ★ DESIGN (Option 1 — the SOTA path, aligns with "a Flux app drives the chart"): the CHART APP
  owns its wiring. New `src/chart-app/chart-content.ts` = `makeChartContent(deps): PaneMount` whose
  mount(slot) does `createChart(slot, config)` AND wires all 58 consumers against that api;
  unmount() tears them + `api.destroy()` down. chart-boot.ts shrinks to: build deps → register
  `{ chartView: () => makeChartContent(deps) }` → `bootChartWorkspace({ mountContent, …reals })`.
  ~450 lines of wiring MOVE from chart-boot into the self-contained chart-content module — which
  IS the "chart app" (imperative today; its logic becomes Flux when Flux lands). This is a big,
  destructive refactor of the live page → validated headed (T-F), NOT unit-only.
  ⚠ OPEN QUESTIONS FOR THE OWNER (before B2):
  · MULTI-CHART CONTROLS: the workspace can hold MULTIPLE chartView cells. The 8 control-widget
    zones (Half A) currently drive ONE chart via the api. Which chart do they drive when there are
    several — the FOCUSED cell? Or are the controls PER-chart (each chart cell carries its own)?
    v1 could keep a single chart + global controls, deferring multi-chart-controls. Owner call.
  · HEADER ON A SOLO CHART: T-A renders a `.lm-cell-header` on a mono cell — a strip the full-bleed
    chart doesn't have today. Keep it always, or hide/minimize it until there's more than one cell?
  · REVIEW CAPACITY: the Opus fresh-eye review agents hit the WEEKLY limit (resets 2026-07-18).
    B2 is a large live-page refactor; doing it with headed-only validation (no adversarial Opus
    seal until 07-18) is a risk trade-off the owner should accept or defer.
- **Half A folds in here too** (E3/E4/E5): chart-controls reads state.slots + dispatches
  set-slot-entries; the 8 CSS zones stay; wos-zones write dies. Sequence Half A around B2 (both
  touch chart-boot.ts).

### E1 — (SUPERSEDED — set-slot-entries already covers this; kept for the amenager mapping)

Recon (2026-07-13) pinned the mutation vocabulary the reparent must serve. `amenager` emits
`AmenagerMutation = {kind:'move'|'remove'|'add'|'options'}` (amenager.ts:20) and
`chart-controls` implements each as a zones-array edit + saveZones (chart-controls.ts:159-197).
E1's additive layout-store rider provides EXACTLY these as undoable commands (mirroring W5's
template ops — each self-contained, one undo entry, with an exact inverse):

| amenager mutation | E1 LayoutCommand | inverse |
|---|---|---|
| `add {zone, index, item}` | `add-contribution {slotId, index, uid, item, options}` (uid minted at dispatch, §12bis) | `remove-contribution {slotId, index}` |
| `remove {zone, index}` | `remove-contribution {slotId, index}` | `add-contribution` restoring the removed entry verbatim |
| `move {from, fromIndex, to, toIndex}` | `move-contribution {fromSlot, fromIndex, toSlot, toIndex}` | reverse move (to→from) |
| `options {zone, index, options}` | `set-contribution-options {slotId, index, options}` | `set-contribution-options` restoring prior options |

- Store shape: `WorkspaceState.slots: Record<SlotId, readonly SlotContribution[]>` ALREADY
  exists (layout-store.ts:103) and migrateFromLegacy populates it — E1 only adds the mutators.
- ★ TWO MORE commands the AmenagerCtx surface needs (recon 2026-07-13, amenager.ts:AmenagerCtx):
  · `replace-slots {slots}` — atomic swap of ALL slots (one undo entry), for `presets.apply`
    (amenager's [Presets ▾] panel). Mirrors W5's replace-layout; inverse = replace-slots with
    the prior slots. presets.save captures `state.slots`; presets are stored by E3, applied via
    this command.
  · `set-slot-flow {slotId, flow}` — the per-slot overflow policy (`flowMode`/`setFlow` in
    AmenagerCtx; zone-flow.ts's grow/scroll choice). Adds an optional
    `WorkspaceState.slotFlow?: Record<SlotId, 'grow'|'scroll'>` (absent = geometry default,
    preserving zone-flow's semantics). This RE-PARENTS zone-flow onto the one SSOT (its separate
    ZonesStore retires). Inverse = set-slot-flow restoring the prior value (or a clear).
- `coalesce` (amenager's drag-lift token, amenager.ts:596) → the command `scope` carries a
  coalesce key so a multi-step lift collapses to ONE undo entry (the store's undo-history
  already coalesces by scope; reuse it).
- Lint additions (layout-store lintLayout): every contribution uid unique within the
  workspace; every slotId a known slot; index in range. Mirrors the existing tree/float lints.
- Determinism: uid minted by the dispatcher (like cellIds §12bis) — `contrib-<n>` stable
  counter, so replay/rebase are deterministic (the graved §13bis discipline).
- Composer (layout-dom): render each named slot as a `.lm-slot` lane via `makeZoneHost`
  (KEPT) fed `state.slots[slotId]`, positioned by the slot's edge/orientation (zones.ts geometry
  helpers, KEPT). The lane is chrome around/inside the chart cell — a NEW island per slot,
  keyed `slot:<slotId>` (island doctrine: mount once, survive churn), the zone-host mounted
  into it and re-fed on slot change.
- Matrix (write-time): each command × {mount, inverse round-trip, refused (bad slot/index),
  lint-clean} · move within-slot AND cross-slot · coalesce collapses a lift to one undo ·
  determinism (two replays ⇒ byte-identical) · fuzz (N random slot ops, lint every step,
  full inverse unwind). Kill-mutants: add-not-minted, remove-wrong-index, move-index-shift
  (the classic — reuse the gutter-with-pane re-validation lesson: removing then inserting in
  the SAME slot shifts the target index), options-not-restored, coalesce-dropped.
  ★ MOVE INDEX SHIFT is the known trap (see the sealed gutter-with-pane fix): a within-slot
  move where fromIndex < toIndex must account for the removal shifting toIndex left by one.
  Pin it explicitly.

### Sub-tranches (T-E is big → break it; each its own 2-CLEAN seal)

- **E1 — slot rider + slot-lane chrome**: additive layout-store slot commands (add/remove/
  move/reorder contribution, inverses, lint) + composer renders named slots as lanes via
  zone-host fed from state.slots. Matrix + kill-checks. (This is the load-bearing new code.)
- **E2 — amenager reparent**: retarget its lane grab/insert/flip/bin onto the E1 slot commands
  (mutation sink swap saveZones→dispatch); keep its UX. Its existing tests reparent too.
- **E3 — chart-controls + presets + live-hover reparent**: feed zone-hosts from LM slots, swap
  the load/save funnel to model dispatch/subscribe, presets store slot snapshots.
- **E4 — page boot wiring**: the chart page boots T-C → createLayoutDom (T-B) → T-D adapters →
  I1 controller; mounts panes by type; renders slot-lanes. The wos-zones WRITE path dies.
- **E5 — zone-editor decision + cleanup**: keep-as-plan-view (reparent save) or retire; delete
  zones.ts persistence (loadZones/saveZones); grep ALL specs for the swapped surfaces
  (graved gate). Legacy wos-zones stays read-only for rollback.
- **E6 — Playwright headed** (this is T-F, listed separately).

★ This design is READY for user ratification. It achieves the full-swap unification the user
chose while PRESERVING the editor work they were worried about (amenager reparented, not
deleted; only zones.ts persistence dies). If the user prefers to defer the widget-zone swap
and ship pane-docking first, E1-E5 become a later palier and T-E collapses to just E4 (thin
page boot) — that fallback remains available.

## T-F — Playwright headed e2e

- REAL input only (graved rule): Playwright mouse/keyboard API, never synthesized
  events. Headed project (the repo's gpu-oracle pattern).
- Scenarios: dock a float onto a split zone (commit + undo single entry); undock to
  float born on top; sash drag (no inertia, exact release delta); resize clamp; tab
  reorder/move; ESC cancel mid-drag; !fits grey never commits; reload → state persists
  (IDB); second tab → single writer (no double-persist corruption); zone-editor gone.
- Gate rule (graved feedback): before sealing the palier, grep ALL specs for selectors
  touching swapped surfaces — the DOM-signal flip lesson.

## HARDENING — final 2-CLEAN streaks

For each tranche T-A..T-F on the INTEGRATED tree: sequential fresh-eye Opus passes until
2 consecutive CLEANs (findings reset that tranche's counter; fixes ripple to re-gates).
Order: T-B first (hub), then T-E (risk), then the rest. This replaces the per-tranche
2-CLEAN seals for this palier only (user decision — speed), and is BETTER on one axis:
final reviews see the whole system, catching cross-tranche seams no isolated seal could.
