// src/layout/spatial-session.test.mjs — P5 S4 conductor gates (DESIGN-p5-spatial §6/§7/§13):
// REAL layout-store commits + REAL injected chart-3d math (the tier-free test privilege) +
// spied capture/tx/frames/timers. Pins: header vs TAB capture hand-off (obligations a/c) ·
// commit-at-release (preview = zero store traffic) · « remonter » exact endpoints + eviction
// · scrub coalescing (ONE update-spatial) · re-grab in-plane · restore/forget · rest-zero
// emission (structural) · the SpatialQuadOut ≡ SpatialDraw structural twin.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createSpatialSession, KBD_LIFT_ZNORM, SCRUB_IDLE_MS, SURFACE_RIDE_MS, PROXY_W, PROXY_H, DOT_R, PROXY_TEX_SUFFIX, paneIdOfQuad } from './spatial-session.ts';
import { createLayoutModel } from './layout-model.ts';
import { applyCommand, migrateFromLegacy, placementOf, lintLayout, locatePane, locateWindow, STRUCTURAL, DEFAULT_CHART_CELL_ID } from './layout-store.ts';
import { createContextBus } from './context-bus.ts';
import * as pose from '../chart-3d/spatial-pose.ts';
import { zLimOf } from '../chart-3d/camera.ts';
import { splitSpatial } from '../chart-3d/webgpu/draw-frame.ts';

const CAM = { cw: 1024, ch: 768, padX: 12, padR: 60, padT: 8, chartH: 700, betaDeg: 0, yawDeg: 0 };
const CELL = { x: 0, y: 0, w: 1024, h: 768 };
const Z = zLimOf(CAM);
const REC = (type = 'panel') => ({ type, contentRef: `r:${type}`, linkGroup: null, alwaysSolid: false });

function bootModel() {
  let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  s = applyCommand(s, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL });
  s = applyCommand(s, { kind: 'float-pane', paneId: 'pane:f', rect: { x: 300, y: 200, w: 200, h: 140 }, z: 1, pinned: false, paneRecord: REC('watch'), index: null, scope: STRUCTURAL });
  return createLayoutModel(s);
}

function harness({ camera = CAM, cell = CELL, calm = false, captureReady = true, portAtPoint } = {}) {
  const model = bootModel();
  const bus = createContextBus();
  bus.set('hostChartCell', 'cell:main');
  bus.set('reducedMotion', calm);
  let clock = 1000;
  const rafQ = [];
  const frames = { queue: (cb) => { rafQ.push(cb); let dead = false; return () => { dead = true; const i = rafQ.indexOf(cb); if (i >= 0) rafQ.splice(i, 1); void dead; }; } };
  const drainFrames = (dtMs = 16) => { clock += dtMs; const q = rafQ.splice(0); for (const cb of q) cb(clock); };
  const timerQ = [];
  const timers = {
    setTimeout: (cb, ms) => { const t = { cb, at: clock + ms, dead: false }; timerQ.push(t); return t; },
    clearTimeout: (t) => { if (t) t.dead = true; },
  };
  const fireTimers = (advMs) => { clock += advMs; for (const t of timerQ.splice(0)) if (!t.dead && t.at <= clock) t.cb(); };
  const cap = { calls: [], views: new Map(), readyCbs: new Map() };
  const capture = {
    arm: (p, fn) => { cap.calls.push(['arm', p]); void fn(); },
    confirmDrag: (p) => cap.calls.push(['confirm', p]),
    getView: (p) => cap.views.get(p) ?? null,
    onReady: (p, cb) => { cap.calls.push(['onReady', p]); cap.readyCbs.set(p, cb); return () => cap.readyCbs.delete(p); },
    release: (p) => cap.calls.push(['release', p]),
  };
  if (captureReady) cap.views.set('pane:f', { handle: { texId: 7 }, texW: 400, texH: 280 });
  const tx = { calls: [] };
  const emitted = [];
  const errors = [];
  const lifted = [];
  const dispatched = [];
  const veto = { on: false };                          // seal p2: force-refuse seam (belt test)
  const cellRect = { v: cell };                        // round-3 LOW-b: overridable host cell rect
  const session = createSpatialSession({ home: 'root',
    dispatch: (cmd) => { if (veto.on) { dispatched.push('VETO:' + cmd.kind); return false; } dispatched.push(cmd.kind); return model.dispatch(cmd); },
    topZ: () => model.topZ(),
    paneRectOf: (p) => (p === 'pane:f' ? { x: 300, y: 200, w: 200, h: 140 } : p === 'pane:b' ? { x: 512, y: 0, w: 512, h: 768 } : null),
    cellRect: () => cellRect.v,
    camera: () => camera,
    math: pose,
    capture,
    snapshotOf: (p) => ({ snap: p }),
    spatialTx: { adopt: (p, t, w, h) => tx.calls.push(['adopt', p, t, w, h]), drop: (p) => tx.calls.push(['drop', p]) },
    onQuads: (q) => emitted.push(q === null ? null : q.map((x) => ({ ...x }))),
    onLift: (p) => lifted.push(['lift', p]),
    onLiftCancel: (p) => lifted.push(['cancel', p]),
    frames, timers, now: () => clock, bus,
    ...(portAtPoint !== undefined ? { portAtPoint } : {}),
    onError: (e, w) => errors.push([String(e), w]),
  });
  const ws = () => model.state().workspaces.find((w) => w.name === model.state().activeWorkspace).layout;
  return { session, model, ws, bus, cap, tx, emitted, errors, lifted, dispatched, veto, cellRect, drainFrames, fireTimers, clockAt: () => clock };
}

describe('spatial-session — lift flows (§7 routes; obligations a/c)', () => {
  test('HEADER lift: pre-armed capture TAKEN (confirm, never arm) → preview → commit-at-release → adopt+release, machine minted', () => {
    const h = harness();
    const before = h.model.state();
    h.session.beginLift('pane:f', 400, 300);
    assert.deepStrictEqual(h.cap.calls.filter((c) => c[0] === 'arm'), [], 'a header lift NEVER self-arms (obligation a)');
    assert.deepStrictEqual(h.cap.calls.filter((c) => c[0] === 'confirm'), [['confirm', 'pane:f']]);
    assert.strictEqual(h.model.state(), before, 'PREVIEW: zero store traffic (commit-at-release §12)');
    assert.strictEqual(h.session.liftActive(), true);
    const q0 = h.emitted.at(-1);
    assert.strictEqual(q0.length, 1);
    assert.deepStrictEqual([q0[0].anchorX, q0[0].anchorY, q0[0].halfW, q0[0].halfH], [400, 300, 100, 70], 'preview at the pointer, rest halves');
    h.session.moveLift(400, 450);                      // 150 px of drag
    const q1 = h.emitted.at(-1)[0];
    assert.ok(Math.abs(q1.zR - pose.depthMap(150, Z)) < 1e-9, 'zR = the REAL depthMap law');
    assert.deepStrictEqual([q1.anchorX, q1.anchorY], [400, 450], 'the anchor follows the pointer');
    h.session.dropLift(400, 450, 400, 450);
    const pl = placementOf(h.ws(), 'pane:f');
    assert.strictEqual(pl.kind, 'spatial', 'ONE lift-spatial committed at release');
    assert.ok(Math.abs(pl.placement.zNorm - pose.normOfZR(CAM, pose.depthMap(150, Z))) < 1e-9, 'zNorm from the real law');
    assert.ok(Math.abs(pl.placement.anchor.cellFracX - 400 / 1024) < 1e-9);
    assert.deepStrictEqual(h.tx.calls, [['adopt', 'pane:f', 7, 400, 280]], 'the grab-time capture adopted (texId+dims)');
    assert.deepStrictEqual(h.cap.calls.at(-1), ['release', 'pane:f'], 'terminal release (the transient parks)');
    assert.strictEqual(h.session.paneCount(), 1);
    assert.deepStrictEqual(h.lifted, [['lift', 'pane:f']]);
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
    assert.deepStrictEqual(h.errors, []);
  });

  test('TAB lift (obligation c): NO pre-armed capture ⇒ the port ARMS ITSELF; adopt defers to onReady (material-mode rides)', () => {
    const h = harness({ captureReady: false });
    h.session.beginLift('pane:b', 600, 200);
    assert.deepStrictEqual(h.cap.calls.filter((c) => c[0] === 'arm'), [['arm', 'pane:b']], 'self-armed (obligation c)');
    h.session.dropLift(600, 300, 600, 300);
    assert.strictEqual(placementOf(h.ws(), 'pane:b').kind, 'spatial');
    assert.deepStrictEqual(h.tx.calls, [], 'no adopt yet — material-mode rides (§5.4)');
    assert.ok(h.cap.readyCbs.has('pane:b'), 'onReady armed');
    h.cap.views.set('pane:b', { handle: { texId: 9 }, texW: 512, texH: 768 });
    h.cap.readyCbs.get('pane:b')();
    assert.deepStrictEqual(h.tx.calls, [['adopt', 'pane:b', 9, 512, 768]], 'the late capture adopts');
    assert.deepStrictEqual(h.cap.calls.at(-1), ['release', 'pane:b']);
  });

  test('cancelLift: terminal release + onLiftCancel + ZERO store traffic + quads cleared', () => {
    const h = harness();
    const before = h.model.state();
    h.session.beginLift('pane:f', 400, 300);
    h.session.moveLift(500, 400);
    h.session.cancelLift();
    assert.strictEqual(h.model.state(), before, 'no command ever dispatched');
    assert.deepStrictEqual(h.cap.calls.at(-1), ['release', 'pane:f']);
    assert.deepStrictEqual(h.lifted.at(-1), ['cancel', 'pane:f']);
    assert.strictEqual(h.emitted.at(-1), null, 'the preview quad left the lane');
    assert.strictEqual(h.session.liftActive(), false);
  });

  test('a REFUSED drop (unknown pane) degrades to a clean cancel; a null camera at drop too', () => {
    const h = harness();
    h.session.beginLift('pane:ghost', 100, 100);       // not in the model → lift-spatial refuses
    h.session.dropLift(100, 150, 100, 150);
    assert.deepStrictEqual(h.lifted.at(-1), ['cancel', 'pane:ghost']);
    assert.strictEqual(h.session.paneCount(), 0);
    const h2 = harness({ camera: null });
    h2.session.beginLift('pane:f', 100, 100);
    // S7 seal p1 (byte-path pin): the lift PREVIEW must emit NOTHING while the global
    // camera is null — the sealed P5 emit pushed no quad there; a phantom billboard broke
    // the « emit guards camera()==null » invariant (the boot-rehydrate window leans on it).
    const previewEmits = h2.emitted.filter((q) => q !== null && q.some((x) => x.paneId === 'pane:f'));
    assert.deepStrictEqual(previewEmits, [], 'no camera ⇒ no preview quad ever emitted');
    h2.session.dropLift(100, 150, 100, 150);
    assert.deepStrictEqual(h2.lifted.at(-1), ['cancel', 'pane:f'], 'no scene to land in — clean cancel');
  });

  test('kbdLift: IMMEDIATE commit at the default pose (zNorm −0.35, anchor = rect centre fracs)', () => {
    const h = harness({ captureReady: false });
    h.session.kbdLift('pane:b');
    const pl = placementOf(h.ws(), 'pane:b');
    assert.strictEqual(pl.kind, 'spatial');
    assert.strictEqual(pl.placement.zNorm, -0.35, 'the §7 design LITERAL (not the imported constant — anti-tautology, seal p8)');
    assert.ok(pl.placement.zNorm < 0, 'INTO the scene — a positive default would lift in FRONT of the glass');
    assert.ok(Math.abs(pl.placement.anchor.cellFracX - (512 + 256) / 1024) < 1e-9, 'rect centre X frac');
    assert.deepStrictEqual(h.lifted, [['lift', 'pane:b']]);
    h.session.kbdLift('pane:b');                       // already spatial → inert
    assert.strictEqual(h.session.paneCount(), 1);
  });
});

describe('spatial-session — « remonter » (§6: exact endpoints; eviction; « Calme »)', () => {
  const liftF = (h) => { h.session.beginLift('pane:f', 400, 300); h.session.dropLift(400, 450, 400, 450); };

  test('surface: the ride lands EXACTLY at the anchor rect (the §11 entry symmetry), float committed above topZ, runtime cleaned', () => {
    const h = harness();
    liftF(h);
    h.session.surface('pane:f');
    for (let i = 0; i < 30 && h.session.paneCount() > 0; i++) h.drainFrames(16);
    assert.strictEqual(h.session.paneCount(), 0, 'the ride finished');
    const pl = placementOf(h.ws(), 'pane:f');
    assert.strictEqual(pl.kind, 'float');
    assert.deepStrictEqual(
      { x: pl.placement.x, y: pl.placement.y, w: pl.placement.w, h: pl.placement.h },
      { x: 400 - 100, y: 450 - 70, w: 200, h: 140 },
      'zR=0 ⇒ the screen rect IS the float rect — exact symmetry');
    assert.ok(pl.placement.z >= 1, 'born at topZ+1 (the lifted float had LEFT the lane — an empty lane births at 1)');
    assert.deepStrictEqual(h.tx.calls.at(-1), ['drop', 'pane:f'], 'residency ends at surface');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
    assert.deepStrictEqual(h.errors, []);
  });

  test('« Calme »: the ride is INSTANT (duration 0 — placement is not an effect)', () => {
    const h = harness({ calm: true });
    liftF(h);
    h.session.surface('pane:f');
    h.drainFrames(0);
    assert.strictEqual(h.session.paneCount(), 0, 'one tick lands under Calme');
    assert.strictEqual(placementOf(h.ws(), 'pane:f').kind, 'float');
  });

  test('EVICTION: hostChartCell dies ⇒ SURFACE_LOST through the REAL machine ⇒ instant re-float', () => {
    const h = harness();
    liftF(h);
    assert.strictEqual(h.session.paneCount(), 1);
    h.bus.set('hostChartCell', null);                  // the ambient guard fires (§2bis requires)
    h.drainFrames(0);
    assert.strictEqual(h.session.paneCount(), 0, 'the eviction surfaced the pane');
    assert.strictEqual(placementOf(h.ws(), 'pane:f').kind, 'float', 'placement preserved as a float — never a dangling quad');
  });

  test('seal p7 MED: an EVICTED pane never leaks its scrub timer onto a re-lifted same-id entry', () => {
    const h = harness();
    liftF(h);
    h.session.scrubDepth('pane:f', -100);              // flush armed (+200 ms), no commit
    h.bus.set('hostChartCell', null);                  // eviction — the 2nd ride creator
    h.drainFrames(0);
    assert.strictEqual(h.session.paneCount(), 0, 'evicted');
    const nAfterEvict = h.dispatched.filter((k) => k === 'update-spatial').length;
    h.bus.set('hostChartCell', 'cell:main');
    liftF(h);                                          // SAME paneId returns within the window
    h.fireTimers(1000);                                // stale deadline passes
    assert.strictEqual(h.dispatched.filter((k) => k === 'update-spatial').length, nAfterEvict,
      'the stale timer NEVER fires on the new entry (no phantom commit)');
    h.session.scrubDepth('pane:f', -50);
    h.fireTimers(1000);
    assert.strictEqual(h.dispatched.filter((k) => k === 'update-spatial').length, nAfterEvict + 1,
      'a fresh scrub commits exactly ONCE (§6 invariant intact — no double-fire)');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('seal p7 MED: a BIRTH eviction (host dead at mint) surfaces instantly — never a stranded pane', () => {
    // commit path: host dies during the preview, camera still live (independent signals)
    const h = harness();
    h.session.beginLift('pane:f', 400, 300);
    h.bus.set('hostChartCell', null);                  // dies mid-preview
    h.session.dropLift(400, 450, 400, 450);            // commit still lands (camera ≠ null)
    h.drainFrames(0);
    assert.strictEqual(h.session.paneCount(), 0, 'the birth-evicted pane surfaced instantly (not stranded)');
    assert.strictEqual(placementOf(h.ws(), 'pane:f').kind, 'float', 'placement preserved as a float');
    // restore path: boot restore before the host publisher fires
    const h2 = harness();
    h2.bus.set('hostChartCell', null);
    h2.session.restore('pane:r', { anchorMode: 'viewport', anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 }, zNorm: -0.4, billboard: true }, { w: 200, h: 140 });
    h2.drainFrames(0);
    assert.strictEqual(h2.session.paneCount(), 0, 'a restore under a dead host rides out instantly');
    assert.deepStrictEqual(lintLayout(h2.model.state()), []);
  });

  test('the ride is monotone toward 0 across frames (closed form, never a dt-blend)', () => {
    const h = harness();
    liftF(h);
    const zStart = h.emitted.at(-1)[0].zR;
    h.session.surface('pane:f');
    h.drainFrames(SURFACE_RIDE_MS / 2);                // τ = 0.5 — mid-flight frame
    const mid = h.emitted.at(-1)[0].zR;
    assert.ok(mid > zStart + 1e-6 && mid < -1e-6,
      `STRICTLY in flight at τ=0.5 (${zStart} < ${mid} < 0) — a frozen quad OR a teleport both fail (seal p8: the ride must ANIMATE in emit)`);
    let prev = mid;
    for (let i = 0; i < 10 && h.session.paneCount() > 0; i++) {
      h.drainFrames(SURFACE_RIDE_MS / 10);
      const cur = h.emitted.at(-1);
      if (cur === null || cur.length === 0) break;
      assert.ok(cur[0].zR >= prev - 1e-9, `monotone at step ${i}`);
      prev = cur[0].zR;
    }
  });

  test('seal p8: a NON-ZERO cell origin is load-bearing in emit AND finishSurface; a 0-size cell at drop cancels clean', () => {
    const cell = { x: 100, y: 50, w: 800, h: 600 };
    const h = harness({ cell });
    h.session.beginLift('pane:f', 500, 400);
    h.session.dropLift(500, 470, 500, 470);
    const pl = placementOf(h.ws(), 'pane:f').placement;
    assert.ok(Math.abs(pl.anchor.cellFracX - (500 - 100) / 800) < 1e-9, 'frac measured FROM the cell origin');
    assert.ok(Math.abs(pl.anchor.cellFracY - (470 - 50) / 600) < 1e-9);
    const q = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(q.anchorX, 500, 'emit maps back through cell.x (offset load-bearing)');
    assert.strictEqual(q.anchorY, 470, 'emit maps back through cell.y');
    h.session.surface('pane:f');
    h.drainFrames(0); h.drainFrames(300);
    const fl = placementOf(h.ws(), 'pane:f');
    assert.strictEqual(fl.kind, 'float');
    assert.strictEqual(fl.placement.x, 500 - 200 / 2, 'the float rect is centred on the SCREEN anchor (cell.x carried — §11 symmetry)');
    assert.strictEqual(fl.placement.y, 470 - 140 / 2, 'cell.y carried');
    // 0-size cell mid-preview ⇒ dropLift takes the clean-cancel branch (no throw, no commit)
    const h2Cell = { x: 100, y: 50, w: 800, h: 600 };
    const h2 = harness({ cell: h2Cell });
    h2.session.beginLift('pane:f', 500, 400);
    h2Cell.w = 0;                                      // the host cell collapses mid-drag
    h2.session.dropLift(500, 470, 500, 470);
    assert.ok(!h2.dispatched.includes('lift-spatial'), 'no commit into a degenerate cell');
    assert.strictEqual(h2.session.liftActive(), false, 'preview cleanly gone');
    assert.deepStrictEqual(h2.cap.calls.at(-1), ['release', 'pane:f'], 'capture released on the cancel path');
    assert.deepStrictEqual(h2.lifted.at(-1), ['cancel', 'pane:f'], 'onLiftCancel fired (chrome restores the pane)');
  });
});

describe('spatial-session — parked interactions (§7 table)', () => {
  const liftF = (h) => { h.session.beginLift('pane:f', 400, 300); h.session.dropLift(400, 450, 400, 450); };

  test('scrubDepth: wheel notches coalesce to ONE update-spatial at idle; zNorm clamps at ±1', () => {
    const h = harness();
    liftF(h);
    const z0 = placementOf(h.ws(), 'pane:f').placement.zNorm;
    const base = h.dispatched.filter((k) => k === 'update-spatial').length;
    h.session.scrubDepth('pane:f', -100);              // wheel up (deltaY<0) ⇒ +0.2 toward the VIEWER (front of glass)
    h.session.scrubDepth('pane:f', -100);
    h.session.scrubDepth('pane:f', -100);
    assert.strictEqual(placementOf(h.ws(), 'pane:f').placement.zNorm, z0, 'no commit during the scrub burst');
    h.fireTimers(SCRUB_IDLE_MS + 10);
    assert.strictEqual(h.dispatched.filter((k) => k === 'update-spatial').length - base, 1,
      'exactly ONE commit for the whole burst (COUNT, not just value — seal p11: one undo entry per scrub)');
    const z1 = placementOf(h.ws(), 'pane:f').placement.zNorm;
    assert.ok(Math.abs(z1 - (z0 + 0.6)) < 1e-9 || z1 === 1, 'the coalesced commit carries the summed scrub');
    for (let i = 0; i < 30; i++) h.session.scrubDepth('pane:f', -1000);
    h.fireTimers(SCRUB_IDLE_MS + 10);
    assert.strictEqual(h.dispatched.filter((k) => k === 'update-spatial').length - base, 2, 'the 2nd burst = ONE more commit');
    assert.strictEqual(placementOf(h.ws(), 'pane:f').placement.zNorm, 1, 'clamped at +1');
    h.session.scrubDepth('pane:f', NaN);               // total
    assert.deepStrictEqual(h.errors, []);
  });

  test('onPlacementChanged (seal p1 MED): the SSOT resync — an undone scrub re-renders the STORE pose, a pending flush is voided (no ghost-redo)', () => {
    const h = harness();
    liftF(h);
    const z0 = placementOf(h.ws(), 'pane:f').placement.zNorm;
    h.session.scrubDepth('pane:f', -100);
    h.fireTimers(SCRUB_IDLE_MS + 10);                  // ONE commit: zNorm z0+0.2
    const scrubbed = placementOf(h.ws(), 'pane:f').placement;
    assert.ok(Math.abs(scrubbed.zNorm - (z0 + 0.2)) < 1e-9);
    // the user undoes: the STORE returns to z0 (here: a foreign update-spatial back to z0 —
    // the exact shape model.undo() re-dispatches); the S7 subscribe calls the hook.
    h.model.dispatch({ kind: 'update-spatial', paneId: 'pane:f', placement: { anchorMode: scrubbed.anchorMode, zNorm: z0, billboard: scrubbed.billboard, anchor: scrubbed.anchor, keepAliveIfCulled: false }, scope: { paneIds: ['pane:f'], structural: false } });
    h.session.scrubDepth('pane:f', -100);              // a pending flush rides when the hook fires…
    h.session.onPlacementChanged('pane:f', { anchorMode: scrubbed.anchorMode, anchor: scrubbed.anchor, zNorm: z0, billboard: scrubbed.billboard });
    const q = h.emitted.at(-1)[0];
    assert.ok(Math.abs(q.zR - pose.zRofNorm(CAM, z0)) < 1e-9, 'the emission re-renders the STORE pose (desync closed)');
    const nDispatched = h.dispatched.length;
    h.fireTimers(SCRUB_IDLE_MS + 10);
    assert.strictEqual(placementOf(h.ws(), 'pane:f').placement.zNorm, z0, 'no stale re-commit');
    assert.strictEqual(h.dispatched.length, nDispatched, 'the VOIDED flush dispatched NOTHING — un-voided it would mint a PHANTOM no-op commit (undo noise, the ghost-redo)');
    h.session.scrubDepth('pane:f', -100);
    h.fireTimers(SCRUB_IDLE_MS + 10);
    assert.ok(Math.abs(placementOf(h.ws(), 'pane:f').placement.zNorm - (z0 + 0.2)) < 1e-9, 'the NEXT scrub starts from the SYNCED value');
  });

  test('single-driver re-grab (seal p1): a 2nd grabParked REFUSES while one rides; move/drop stay O(1) on the latch', () => {
    const h = harness();
    liftF(h);
    h.model.dispatch({ kind: 'lift-spatial', paneId: 'pane:b', placement: { anchorMode: 'viewport', zNorm: -0.2, billboard: true, anchor: { kind: 'viewport', cellFracX: 0.7, cellFracY: 0.3 }, keepAliveIfCulled: false }, paneRecord: null, index: null, scope: { paneIds: ['pane:b'], structural: false } });
    h.session.restore('pane:b', { anchorMode: 'viewport', anchor: { kind: 'viewport', cellFracX: 0.7, cellFracY: 0.3 }, zNorm: -0.2, billboard: true }, { w: 100, h: 80 });
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    assert.strictEqual(h.session.grabParked('pane:b', 700, 200), false, 'the 2nd grab refuses (single-driver — the matter GRAB:ignore analogue)');
    h.session.moveParked(500, 420);
    h.session.dropParked(500, 420);
    const pf = placementOf(h.ws(), 'pane:f').placement;
    assert.ok(Math.abs(pf.anchor.cellFracX - 500 / 1024) < 1e-9, 'the FIRST grab moved');
    const pb = placementOf(h.ws(), 'pane:b').placement;
    assert.strictEqual(pb.anchor.cellFracX, 0.7, 'the refused pane never moved');
    assert.strictEqual(h.session.grabParked('pane:b', 700, 200), true, 'free again after the drop');
  });

  test('re-grab in-plane: anchor follows at CONSTANT zR; ONE update-spatial at drop', () => {
    const h = harness();
    liftF(h);
    const zBefore = placementOf(h.ws(), 'pane:f').placement.zNorm;
    assert.strictEqual(h.session.grabParked('pane:f', 500, 380), true);
    h.session.moveParked(620, 500);
    const q = h.emitted.at(-1)[0];
    assert.deepStrictEqual([q.anchorX, q.anchorY], [620, 500], 'the preview follows');
    assert.ok(Math.abs(q.zR - pose.zRofNorm(CAM, zBefore)) < 1e-9, 'depth NEVER rides a re-grab');
    h.session.dropParked(640, 520);
    const pl = placementOf(h.ws(), 'pane:f').placement;
    assert.ok(Math.abs(pl.anchor.cellFracX - 640 / 1024) < 1e-9, 'committed at the drop point');
    assert.strictEqual(pl.zNorm, zBefore, 'depth untouched');
    assert.strictEqual(h.session.grabParked('pane:ghost', 0, 0), false, 'unknown pane refuses');
  });

  test('seal p2 MED: a CHART-anchored pane refuses the in-plane re-grab structurally (cellFrac is a viewport notion)', () => {
    const h = harness();
    liftF(h);
    const zN = placementOf(h.ws(), 'pane:f').placement.zNorm;
    const foreign = { anchorMode: 'chart', zNorm: zN, billboard: true, anchor: { kind: 'chart', bar: 12, price: 105 }, keepAliveIfCulled: false };
    assert.strictEqual(h.model.dispatch({ kind: 'update-spatial', paneId: 'pane:f', placement: foreign, scope: h.model.state().activeWorkspace }), true, 'foreign chart commit lands');
    h.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: foreign.anchor, zNorm: zN, billboard: true });
    const n = h.dispatched.length;
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), false, 'chart-anchored ⇒ grab refuses (needs the S7 data affine)');
    h.session.dropParked(640, 520);
    assert.strictEqual(h.dispatched.length, n, 'refused grab ⇒ ZERO store traffic — the desync repro is structurally dead');
    assert.strictEqual(placementOf(h.ws(), 'pane:f').placement.anchorMode, 'chart', 'store untouched');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('seal p2 MED: a foreign commit RACING an in-flight grab WINS — grab cancelled, drop no-ops, latch released', () => {
    const h = harness();
    liftF(h);
    h.session.beginLift('pane:b', 700, 100);
    h.session.dropLift(700, 200, 700, 200);
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    h.session.moveParked(500, 300);
    const zN = placementOf(h.ws(), 'pane:f').placement.zNorm;
    const foreign = { anchorMode: 'chart', zNorm: zN, billboard: true, anchor: { kind: 'chart', bar: 8, price: 99 }, keepAliveIfCulled: false };
    assert.strictEqual(h.model.dispatch({ kind: 'update-spatial', paneId: 'pane:f', placement: foreign, scope: h.model.state().activeWorkspace }), true);
    h.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: foreign.anchor, zNorm: zN, billboard: true });
    assert.ok(!(h.emitted.at(-1) ?? []).some((q) => q.paneId === 'pane:f' && q.anchorMode === 'viewport'),
      'the runtime adopts the store verbatim (no viewport ghost of the cancelled grab)');
    const n = h.dispatched.length;
    h.session.dropParked(640, 520);
    assert.strictEqual(h.dispatched.length, n, 'the drop of a cancelled grab NEVER dispatches (the store already spoke)');
    const pl = placementOf(h.ws(), 'pane:f').placement;
    assert.strictEqual(pl.anchorMode, 'chart');
    assert.deepStrictEqual([pl.anchor.bar, pl.anchor.price], [8, 99], 'the foreign placement survives the drop untouched');
    assert.strictEqual(h.session.grabParked('pane:b', 700, 200), true, 'the single-driver latch was released at cancel');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('seal p2 MED belt: a REFUSED drop dispatch restores the PRE-GRAB anchor — the runtime never renders what the store refused', () => {
    const h = harness();
    liftF(h);
    const before = placementOf(h.ws(), 'pane:f').placement;
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    h.session.moveParked(620, 500);
    h.veto.on = true;
    h.session.dropParked(620, 500);
    h.veto.on = false;
    assert.ok(h.dispatched.at(-1).startsWith('VETO:'), 'the dispatch was refused');
    const q = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    const preX = before.anchor.cellFracX * CELL.w + CELL.x;
    const preY = before.anchor.cellFracY * CELL.h + CELL.y;
    assert.ok(Math.abs(q.anchorX - preX) < 1e-9 && Math.abs(q.anchorY - preY) < 1e-9,
      `the emitted quad is BACK at the pre-grab anchor (${preX},${preY}) — not the refused drop point`);
    const pl = placementOf(h.ws(), 'pane:f').placement;
    assert.strictEqual(pl.anchor.cellFracX, before.anchor.cellFracX, 'store untouched by the veto');
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true, 'latch released even on a refused drop');
    h.session.dropParked(500, 400);
    assert.ok(Math.abs(placementOf(h.ws(), 'pane:f').placement.anchor.cellFracX - 500 / 1024) < 1e-9, 'the next drop commits normally');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('seal p3 MED: an OFF-CELL drop clamps at the source — runtime anchor ≡ store anchor (edge), preview pinned too', () => {
    const h = harness();
    liftF(h);
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    h.session.moveParked(-500, 400);
    const qPrev = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(qPrev.anchorX, 0, 'the PREVIEW pins to the cell edge (faithful to the commit)');
    h.session.dropParked(-500, 400);
    const pl = placementOf(h.ws(), 'pane:f').placement;
    assert.strictEqual(pl.anchor.cellFracX, 0, 'store clamped at the edge');
    const q = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(q.anchorX, pl.anchor.cellFracX * CELL.w + CELL.x, 'runtime ≡ store — no off-cell ghost');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('SV1 MED-2: cancelParked drops the preview WITHOUT any dispatch — the parked pose re-emits verbatim, the latch frees', () => {
    const h = harness();
    liftF(h);
    const before = placementOf(h.ws(), 'pane:f').placement;
    const preX = before.anchor.cellFracX * CELL.w + CELL.x;
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    h.session.moveParked(620, 500);
    assert.notStrictEqual(h.emitted.at(-1).find((x) => x.paneId === 'pane:f').anchorX, preX, 'the preview rode the move');
    const n = h.dispatched.length;
    h.session.cancelParked();
    assert.strictEqual(h.dispatched.length, n, 'abort = ZERO store traffic (the cancelLift doctrine)');
    const q = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.ok(Math.abs(q.anchorX - preX) < 1e-9, 'the emitted quad is BACK at the pre-grab anchor');
    assert.strictEqual(placementOf(h.ws(), 'pane:f').placement.anchor.cellFracX, before.anchor.cellFracX, 'store untouched');
    h.session.moveParked(700, 300);
    assert.strictEqual(h.dispatched.length, n, 'post-cancel motion is inert (no zombie grab)');
    h.session.dropParked(700, 300);
    assert.strictEqual(h.dispatched.length, n, 'post-cancel drop is inert too');
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true, 'the single-driver latch was released');
    h.session.cancelParked();
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('round-2 MED-1: a grab taking over a PENDING scrub, then a cancel — the scrubbed zNorm still commits (the seal-p5 law survives the abort)', () => {
    const h = harness();
    liftF(h);
    const z0 = placementOf(h.ws(), 'pane:f').placement.zNorm;
    h.session.scrubDepth('pane:f', -100);              // scrub IN FLIGHT (idle flush armed, nothing committed)
    const zScrubbed = h.emitted.at(-1).find((x) => x.paneId === 'pane:f').zR;
    assert.strictEqual(placementOf(h.ws(), 'pane:f').placement.zNorm, z0, 'precondition: the flush has not fired');
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);   // takeover voids the timer
    h.session.moveParked(620, 500);
    const n = h.dispatched.length;
    h.session.cancelParked();                          // abort the ANCHOR…
    h.fireTimers(1000);                                // …but the depth flush re-armed and fires
    assert.strictEqual(h.dispatched.length, n + 1, 'exactly ONE commit: the re-armed scrub flush');
    const pl = placementOf(h.ws(), 'pane:f').placement;
    assert.notStrictEqual(pl.zNorm, z0, 'the scrubbed depth REACHED the store (never lost)');
    assert.strictEqual(h.emitted.at(-1).find((x) => x.paneId === 'pane:f').zR, zScrubbed, 'runtime ≡ store depth');
    // control: a cancel WITHOUT a pending scrub re-arms nothing (zero phantom commit)
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    h.session.cancelParked();
    h.fireTimers(1000);
    assert.strictEqual(h.dispatched.length, n + 1, 'no scrub pending ⇒ no flush ⇒ no dispatch');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('r10-LOW-1: a REFUSED drop re-arms the voided scrub flush — the scrubbed depth still reaches the store (never lost, veto race included)', () => {
    const h = harness();
    liftF(h);
    const z0 = placementOf(h.ws(), 'pane:f').placement.zNorm;
    h.session.scrubDepth('pane:f', -100);              // scrub in flight, flush armed
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);   // takeover voids the timer
    h.session.moveParked(620, 500);
    h.veto.on = true;
    h.session.dropParked(620, 500);                    // the drop dispatch is REFUSED (foreign race)
    h.veto.on = false;
    assert.strictEqual(placementOf(h.ws(), 'pane:f').placement.zNorm, z0, 'precondition: the refused drop committed nothing');
    h.fireTimers(1000);                                // the re-armed flush retries post-race
    assert.notStrictEqual(placementOf(h.ws(), 'pane:f').placement.zNorm, z0, 'the scrubbed depth reached the store');
    // r20-F2a — the ¬applied conjunct: an APPLIED drop that took over a pending scrub must
    // NOT re-arm (its commit already carried e.zNorm — a re-armed flush would mint a
    // phantom SECOND update-spatial and duplicate the undo entry, the seal-p5 doctrine).
    h.session.scrubDepth('pane:f', -100);
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    const nA = h.dispatched.length;
    h.session.dropParked(500, 400);                    // APPLIED
    assert.strictEqual(h.dispatched.length, nA + 1, 'the applied drop committed exactly once');
    h.fireTimers(1000);
    assert.strictEqual(h.dispatched.length, nA + 1, 'NO phantom second commit — applied ⇒ no re-arm');
    // r20-F2b — the rearmScrub conjunct: a REFUSED drop with NO scrub pending arms nothing.
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    const nB = h.dispatched.length;
    h.veto.on = true;
    h.session.dropParked(620, 500);
    h.veto.on = false;
    h.fireTimers(1000);
    assert.strictEqual(h.dispatched.length, nB + 1, 'only the vetoed attempt — no phantom flush without a pending scrub');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('SV1 MED-1/LOW-5: canGrabParked mirrors the grab guards WITHOUT mutating (viewport ok · chart-anchored no · latched no · unknown no)', () => {
    const h = harness();
    liftF(h);
    assert.strictEqual(h.session.canGrabParked('pane:f'), true, 'a parked viewport pane is grabbable');
    assert.strictEqual(placementOf(h.ws(), 'pane:f').placement.anchor.kind, 'viewport', 'probe did not mutate the store');
    assert.strictEqual(h.session.canGrabParked('pane:ghost'), false, 'unknown pane');
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    assert.strictEqual(h.session.canGrabParked('pane:f'), false, 'latched (single-driver) — a probe during a grab refuses');
    h.session.cancelParked();
    assert.strictEqual(h.session.canGrabParked('pane:f'), true, 'free again after cancel');
    // chart-anchored: the foreign-commit recipe from the cancelled-grab test above
    const zN = placementOf(h.ws(), 'pane:f').placement.zNorm;
    const foreign = { anchorMode: 'chart', zNorm: zN, billboard: true, anchor: { kind: 'chart', bar: 8, price: 99 }, keepAliveIfCulled: false };
    assert.strictEqual(h.model.dispatch({ kind: 'update-spatial', paneId: 'pane:f', placement: foreign, scope: h.model.state().activeWorkspace }), true);
    h.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: foreign.anchor, zNorm: zN, billboard: true });
    assert.strictEqual(h.session.canGrabParked('pane:f'), false, 'chart-anchored ⇒ not grabbable (grabParked twin)');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('r19-F1: a RIDING pane refuses canGrabParked — the quad stays hittable through the whole SURFACE_RIDE window, and a lying gate would consume-then-abandon the press', () => {
    const h = harness();
    liftF(h);
    assert.strictEqual(h.session.canGrabParked('pane:f'), true, 'precondition: grabbable while parked');
    assert.strictEqual(h.session.surface('pane:f'), true);   // the « remonter » ride opens
    assert.strictEqual(h.session.canGrabParked('pane:f'), false, 'RIDING ⇒ the press must fall through (the ride conjunct, mirrored)');
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), false, 'the mirrored truth: grabParked refuses too');
  });

  test('round-3 LOW-b: canGrabParked refuses when the host cell rect cannot map a cellFrac (the COMPLETE grabParked mirror)', () => {
    const h = harness();
    liftF(h);
    assert.strictEqual(h.session.canGrabParked('pane:f'), true, 'precondition: grabbable with a live cell');
    h.cellRect.v = null;                               // the host cell rect dies (workspace switch / degenerate solve)
    assert.strictEqual(h.session.canGrabParked('pane:f'), false, 'no cell rect ⇒ the press must fall through, never be consumed-then-abandoned');
    h.cellRect.v = { x: 0, y: 0, w: 0, h: 0 };
    assert.strictEqual(h.session.canGrabParked('pane:f'), false, 'degenerate rect ⇒ same refusal (cellFracIn twin)');
  });

  test('seal p3 LOW: a 2nd beginLift on an ALREADY-spatial pane refuses (kbdLift symmetry — no orphaned machine/residency)', () => {
    const h = harness();
    liftF(h);
    const drops0 = h.tx.calls.filter((c) => c[0] === 'drop').length;
    h.session.beginLift('pane:f', 400, 300);
    assert.strictEqual(h.session.liftActive(), false, 'refused — the pane is already spatial');
    assert.strictEqual(h.session.paneCount(), 1);
    h.session.forget('pane:f');
    assert.strictEqual(h.tx.calls.filter((c) => c[0] === 'drop').length, drops0 + 1, 'exactly ONE residency dropped (no orphan)');
  });

  test('seal p3: surface AND scrub refuse during an in-flight grab (one driver per pane, all pairs)', () => {
    const h = harness();
    liftF(h);
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    const zBefore = h.emitted.at(-1).find((x) => x.paneId === 'pane:f').zR;
    h.session.surface('pane:f');
    h.drainFrames(16); h.drainFrames(300);
    const qAfter = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(qAfter.zR, zBefore, 'no ride minted under a grab (zR did not move)');
    const n = h.dispatched.length;
    h.session.scrubDepth('pane:f', -100);
    h.fireTimers(1000);
    assert.strictEqual(h.dispatched.length, n, 'no scrub commit under a grab (zero dispatch)');
    assert.strictEqual(h.emitted.at(-1).find((x) => x.paneId === 'pane:f').zR, zBefore, 'zNorm untouched');
    h.session.dropParked(500, 400);
    h.session.surface('pane:f');
    h.drainFrames(16); h.drainFrames(300);
    assert.ok(h.dispatched.includes('float-pane'), 'surface WORKS again once the grab dropped (ride ran to the float commit)');
  });

  test('seal p4 MED: a scrub DURING a « remonter » ride refuses — no invisible zNorm mutation, no phantom commit before the float', () => {
    const h = harness();
    liftF(h);
    const zStore = placementOf(h.ws(), 'pane:f').placement.zNorm;
    h.session.surface('pane:f');
    h.drainFrames(16);                                 // ride in flight (250 ms)
    const n = h.dispatched.length;
    h.session.scrubDepth('pane:f', -100);              // wheel mid-flight
    h.fireTimers(1000);                                // past the 200 ms idle flush
    assert.strictEqual(h.dispatched.length, n, 'ZERO dispatch — the flush of a mid-ride scrub would commit a never-displayed depth');
    assert.strictEqual(placementOf(h.ws(), 'pane:f').placement.zNorm, zStore, 'store depth untouched mid-flight');
    h.drainFrames(300);                                // ride lands
    assert.strictEqual(h.dispatched.at(-1), 'float-pane', 'the ride runs to its float commit — undo now resurrects the SEEN pose');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('seal p4: toggleAnchor refuses under BOTH drivers (grab and ride) — anchorMode≡anchor.kind never breaks session-side', () => {
    const dataFromWorld = (x, y) => ({ bar: (x - 40) / 8, price: (700 - y) / 2 });
    const worldFromData = (bar, price) => ({ x: 40 + bar * 8, y: 700 - price * 2 });
    const model = bootModel();
    const bus = createContextBus();
    bus.set('hostChartCell', 'cell:main');
    const noop = () => () => {};
    const rafQ = [];
    const session = createSpatialSession({ home: 'root',
      dispatch: (cmd) => model.dispatch(cmd), topZ: () => model.topZ(),
      paneRectOf: () => ({ x: 300, y: 200, w: 200, h: 140 }), cellRect: () => CELL, camera: () => CAM,
      math: pose,
      capture: { arm: () => {}, confirmDrag: () => {}, getView: () => null, onReady: () => noop(), release: () => {} },
      snapshotOf: () => ({}), spatialTx: { adopt: () => {}, drop: () => {} },
      dataFromWorld, worldFromData,
      onQuads: () => {}, frames: { queue: (cb) => { rafQ.push(cb); return () => {}; } }, timers: { setTimeout: () => 0, clearTimeout: () => {} },
      now: () => 0, bus, onError: () => {},
    });
    session.beginLift('pane:f', 400, 300);
    session.dropLift(400, 400, 400, 400);
    assert.strictEqual(session.toggleAnchor('pane:f'), true, 'baseline: toggle works parked');
    assert.strictEqual(session.toggleAnchor('pane:f'), true, 'and back');
    assert.strictEqual(session.grabParked('pane:f', 400, 400), true);
    assert.strictEqual(session.toggleAnchor('pane:f'), false, 'REFUSED under a grab (would desync store vs preview)');
    session.dropParked(410, 400);
    session.surface('pane:f');
    assert.strictEqual(session.toggleAnchor('pane:f'), false, 'REFUSED under a ride');
  });

  test('seal p5 MED: a scrub timer armed BEFORE a takeover NEVER fires a phantom — surface/grab/toggle all void it', () => {
    // scrub → surface: the ride departs from the scrubbed pose, ZERO update-spatial
    const h = harness();
    liftF(h);
    h.session.scrubDepth('pane:f', -100);              // timer armed (+200 ms), no commit yet
    const n0 = h.dispatched.length;
    h.session.surface('pane:f');                       // takeover within the idle window
    h.drainFrames(16);
    h.fireTimers(1000);                                // past the flush deadline, mid-ride
    assert.ok(!h.dispatched.slice(n0).includes('update-spatial'), 'no phantom commit mid-ride');
    h.drainFrames(300);
    assert.strictEqual(h.dispatched.at(-1), 'float-pane', 'undo stack = [lift, float] — clean');
    assert.ok(!h.dispatched.slice(n0).includes('update-spatial'), 'the discarded scrub never reached the store');
    // scrub → grab: coalesced into the drop (exactly ONE update-spatial, carrying the scrubbed zNorm)
    const h2 = harness();
    liftF(h2);
    h2.session.scrubDepth('pane:f', -100);
    const zScrubbed = h2.emitted.at(-1).find((q) => q.paneId === 'pane:f').zR;
    assert.strictEqual(h2.session.grabParked('pane:f', 400, 380), true);
    h2.fireTimers(1000);                               // deadline passes mid-grab
    const nMid = h2.dispatched.filter((k) => k === 'update-spatial').length;
    assert.strictEqual(nMid, 0, 'zero commit mid-grab');
    h2.session.dropParked(500, 400);
    assert.strictEqual(h2.dispatched.filter((k) => k === 'update-spatial').length, 1, 'ONE commit at the drop (scrub coalesced)');
    assert.ok(Math.abs(placementOf(h2.ws(), 'pane:f').placement.zNorm - pose.normOfZR(CAM, zScrubbed)) < 1e-9, 'the drop carries the SCRUBBED depth');
    // scrub → toggle: the toggle's own commit carries zNorm; the timer never re-commits
    const dataFromWorld = (x, y) => ({ bar: (x - 40) / 8, price: (700 - y) / 2 });
    const worldFromData = (bar, price) => ({ x: 40 + bar * 8, y: 700 - price * 2 });
    const model3 = bootModel();
    const bus3 = createContextBus();
    bus3.set('hostChartCell', 'cell:main');
    const noop3 = () => () => {};
    const timerQ3 = [];
    let clock3 = 0;
    const dispatched3 = [];
    const session3 = createSpatialSession({ home: 'root',
      dispatch: (cmd) => { dispatched3.push(cmd.kind); return model3.dispatch(cmd); }, topZ: () => model3.topZ(),
      paneRectOf: () => ({ x: 300, y: 200, w: 200, h: 140 }), cellRect: () => CELL, camera: () => CAM,
      math: pose,
      capture: { arm: () => {}, confirmDrag: () => {}, getView: () => null, onReady: () => noop3(), release: () => {} },
      snapshotOf: () => ({}), spatialTx: { adopt: () => {}, drop: () => {} },
      dataFromWorld, worldFromData,
      onQuads: () => {}, frames: { queue: () => () => {} },
      timers: { setTimeout: (cb, ms) => { const t = { cb, at: clock3 + ms, dead: false }; timerQ3.push(t); return t; }, clearTimeout: (t) => { if (t) t.dead = true; } },
      now: () => clock3, bus: bus3, onError: () => {},
    });
    session3.beginLift('pane:f', 400, 300);
    session3.dropLift(400, 400, 400, 400);
    session3.scrubDepth('pane:f', -100);
    assert.strictEqual(session3.toggleAnchor('pane:f'), true);
    const nAfterToggle = dispatched3.filter((k) => k === 'update-spatial').length;
    clock3 += 1000;
    for (const t of timerQ3.splice(0)) if (!t.dead && t.at <= clock3) t.cb();
    assert.strictEqual(dispatched3.filter((k) => k === 'update-spatial').length, nAfterToggle, 'no redundant re-commit after the toggle (single undo entry)');
  });

  test('seal p6 MED: a REFUSED toggle leaves the pending scrub flush ALIVE — the scrubbed depth still reaches the store', () => {
    const h = harness();                               // no affine deps ⇒ toggle refuses
    liftF(h);
    h.session.scrubDepth('pane:f', -100);              // e.zNorm mutated, flush armed
    const zScrubbed = h.emitted.at(-1).find((q) => q.paneId === 'pane:f').zR;
    assert.strictEqual(h.session.toggleAnchor('pane:f'), false, 'refused (no affine)');
    h.fireTimers(1000);                                // idle flush fires
    const pl = placementOf(h.ws(), 'pane:f').placement;
    assert.ok(Math.abs(pl.zNorm - pose.normOfZR(CAM, zScrubbed)) < 1e-9,
      'the flush COMMITTED the scrubbed depth — a refused toggle never discards user input');
    assert.strictEqual(pl.anchorMode, 'viewport', 'placement untouched by the refusal');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('seal p6: finishSurface settles a deferred adopt (4th exit — forget/dispose symmetry)', () => {
    const h = harness({ captureReady: false });        // adopt deferred
    h.session.beginLift('pane:f', 400, 300);
    h.session.dropLift(400, 400, 400, 400);
    assert.strictEqual(h.cap.readyCbs.size, 1, 'raster in flight');
    h.session.surface('pane:f');
    h.drainFrames(16); h.drainFrames(300);             // ride lands → finishSurface
    assert.strictEqual(h.dispatched.at(-1), 'float-pane', 'the pane left the lane');
    assert.strictEqual(h.cap.readyCbs.size, 0, 'off() called — no orphan callback');
    assert.ok(h.cap.calls.some((c) => c[0] === 'release' && c[1] === 'pane:f'), 'the confirmed capture released');
  });

  test('seal p10 MED: a scrub timer due in the eviction→rAF window NEVER fires a phantom (timer-first interleave)', () => {
    const h = harness();
    liftF(h);
    h.session.scrubDepth('pane:f', -100);              // flush armed (+200 ms)
    h.bus.set('hostChartCell', null);                  // eviction — ride armed, rAF QUEUED not run
    const n = h.dispatched.filter((k) => k === 'update-spatial').length;
    h.fireTimers(1000);                                // the timer fires BEFORE the next frame
    assert.strictEqual(h.dispatched.filter((k) => k === 'update-spatial').length, n,
      'ZERO phantom commit in the setTimeout-before-rAF window (the 5th takeover voids too)');
    h.drainFrames(0);                                  // now the rAF runs finishSurface
    assert.strictEqual(h.dispatched.at(-1), 'float-pane', 'undo stack = [lift, float] — clean');
    assert.strictEqual(h.session.paneCount(), 0);
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('seal p9: grabParked REFUSES during a « remonter » ride (the untested half of the driver pair)', () => {
    const h = harness();
    liftF(h);
    h.session.surface('pane:f');
    h.drainFrames(16);                                 // ride in flight
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), false, 'no grab on an animating pane');
    h.drainFrames(300);
    assert.strictEqual(h.dispatched.at(-1), 'float-pane', 'the ride finished clean');
    assert.strictEqual(h.session.paneCount(), 0);
  });

  test('seal p12 MED: eviction mid-grab CANCELS the grab in the eviction→rAF window — a racing pointerup never commits', () => {
    const h = harness();
    liftF(h);
    const preGrabX = placementOf(h.ws(), 'pane:f').placement.anchor.cellFracX;
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    h.session.moveParked(500, 420);
    h.bus.set('hostChartCell', null);                  // eviction — ride armed, rAF QUEUED not run
    const n = h.dispatched.filter((k) => k === 'update-spatial').length;
    h.session.dropParked(640, 520);                    // pointerup lands INSIDE the window
    assert.strictEqual(h.dispatched.filter((k) => k === 'update-spatial').length, n,
      'the racing drop never commits (grab was cancelled at the takeover — onPlacementChanged mirror)');
    h.drainFrames(0);                                  // rAF → finishSurface
    const fl = placementOf(h.ws(), 'pane:f');
    assert.strictEqual(fl.kind, 'float');
    assert.strictEqual(fl.placement.x, preGrabX * CELL.w + CELL.x - 200 / 2,
      'DETERMINISTIC landing at the PRE-GRAB anchor — never the mid-race drop point');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('seal p9: an eviction landing MID-GRAB releases the single-driver latch at the shared exit', () => {
    const h = harness();
    liftF(h);
    h.session.beginLift('pane:b', 700, 100);
    h.session.dropLift(700, 200, 700, 200);
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true);
    h.bus.set('hostChartCell', null);                  // eviction fires while the grab rides
    h.drainFrames(0);
    assert.strictEqual(h.session.paneCount(), 0, 'both panes surfaced');
    h.bus.set('hostChartCell', 'cell:main');
    liftF(h);
    assert.strictEqual(h.session.grabParked('pane:f', 400, 380), true,
      'the latch was released at finishSurface — the NEXT grab works immediately (no stale-latch refusal)');
  });

  test('seal p9: the toggle chart→viewport CLAMPS an off-cell reprojection — runtime ≡ store at the edge (p3 class, toggle path)', () => {
    const dataFromWorld = (x, y) => ({ bar: (x - 40) / 8, price: (700 - y) / 2 });
    const worldFromData = (bar, price) => ({ x: 40 + bar * 8, y: 700 - price * 2 });
    const model = bootModel();
    const bus = createContextBus();
    bus.set('hostChartCell', 'cell:main');
    const noop = () => () => {};
    const emitted = [];
    const session = createSpatialSession({ home: 'root',
      dispatch: (cmd) => model.dispatch(cmd), topZ: () => model.topZ(),
      paneRectOf: () => ({ x: 300, y: 200, w: 200, h: 140 }), cellRect: () => CELL, camera: () => CAM,
      math: pose,
      capture: { arm: () => {}, confirmDrag: () => {}, getView: () => null, onReady: () => noop(), release: () => {} },
      snapshotOf: () => ({}), spatialTx: { adopt: () => {}, drop: () => {} },
      dataFromWorld, worldFromData,
      onQuads: (q) => emitted.push(q === null ? null : q.map((x) => ({ ...x }))),
      frames: { queue: () => () => {} }, timers: { setTimeout: () => 0, clearTimeout: () => {} },
      now: () => 0, bus, onError: () => {},
    });
    session.beginLift('pane:f', 400, 300);
    session.dropLift(400, 400, 400, 400);
    const ws = () => model.state().workspaces.find((w) => w.name === model.state().activeWorkspace).layout;
    const zN = placementOf(ws(), 'pane:f').placement.zNorm;
    // foreign chart placement whose world point projects OFF-CELL (bar 200 ⇒ x = 1640 > 1024)
    const foreign = { anchorMode: 'chart', zNorm: zN, billboard: true, anchor: { kind: 'chart', bar: 200, price: 105 }, keepAliveIfCulled: false };
    assert.strictEqual(model.dispatch({ kind: 'update-spatial', paneId: 'pane:f', placement: foreign, scope: model.state().activeWorkspace }), true);
    session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: foreign.anchor, zNorm: zN, billboard: true });
    assert.strictEqual(session.toggleAnchor('pane:f'), true, 'toggle back to viewport');
    const pl = placementOf(ws(), 'pane:f').placement;
    assert.strictEqual(pl.anchorMode, 'viewport');
    assert.strictEqual(pl.anchor.cellFracX, 1, 'STORE clamped at the right edge');
    const q = emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(q.anchorX, CELL.x + 1 * CELL.w, 'RUNTIME quad clamped to the same edge (≡ store, never off-cell)');
    assert.deepStrictEqual(lintLayout(model.state()), []);
  });

  test('seal p4: forget/dispose SETTLE a deferred adopt — off()+release, the confirmed capture never leaks to pool-flush', () => {
    const h = harness({ captureReady: false });        // getView null ⇒ onReady armed
    h.session.beginLift('pane:f', 400, 300);
    h.session.dropLift(400, 400, 400, 400);
    assert.strictEqual(h.cap.readyCbs.size, 1, 'adopt deferred (raster in flight)');
    assert.ok(!h.cap.calls.some((c) => c[0] === 'release'), 'capture still held (load-bearing)');
    h.session.forget('pane:f');                        // close BEFORE the raster lands
    assert.strictEqual(h.cap.readyCbs.size, 0, 'off() called — the orphan callback is gone');
    assert.deepStrictEqual(h.cap.calls.at(-1), ['release', 'pane:f'], 'the CONFIRMED capture released at forget');
    // dispose path: same settle
    const h2 = harness({ captureReady: false });
    h2.session.beginLift('pane:f', 400, 300);
    h2.session.dropLift(400, 400, 400, 400);
    h2.session.dispose();
    assert.strictEqual(h2.cap.readyCbs.size, 0, 'off() at dispose');
    assert.ok(h2.cap.calls.some((c) => c[0] === 'release' && c[1] === 'pane:f'), 'released at dispose');
    // natural-fire path: settle clears, forget does NOT double-release
    const h3 = harness({ captureReady: false });
    h3.session.beginLift('pane:f', 400, 300);
    h3.session.dropLift(400, 400, 400, 400);
    h3.cap.views.set('pane:f', { handle: { texId: 9 }, texW: 400, texH: 280 });
    h3.cap.readyCbs.get('pane:f')();                   // raster lands
    const releases = () => h3.cap.calls.filter((c) => c[0] === 'release').length;
    assert.strictEqual(releases(), 1, 'natural adopt released once');
    assert.deepStrictEqual(h3.tx.calls.at(-1), ['adopt', 'pane:f', 9, 400, 280]);
    h3.session.forget('pane:f');
    assert.strictEqual(releases(), 1, 'forget after natural settle does NOT double-release');
  });
});

describe('spatial-session — anchor toggle (§6: one command, refuses without the affine)', () => {
  test('viewport → chart → viewport round-trips through the REAL math + store; absent affine refuses inert', () => {
    const dataFromWorld = (x, y) => ({ bar: (x - 40) / 8, price: (700 - y) / 2 });
    const worldFromData = (bar, price) => ({ x: 40 + bar * 8, y: 700 - price * 2 });
    const model = bootModel();
    const bus = createContextBus();
    bus.set('hostChartCell', 'cell:main');
    const noop = () => () => {};
    const session = createSpatialSession({ home: 'root',
      dispatch: (cmd) => model.dispatch(cmd), topZ: () => model.topZ(),
      paneRectOf: () => ({ x: 300, y: 200, w: 200, h: 140 }), cellRect: () => CELL, camera: () => CAM,
      math: pose,
      capture: { arm: () => {}, confirmDrag: () => {}, getView: () => null, onReady: () => noop(), release: () => {} },
      snapshotOf: () => ({}), spatialTx: { adopt: () => {}, drop: () => {} },
      dataFromWorld, worldFromData,
      onQuads: () => {}, frames: { queue: () => () => {} }, timers: { setTimeout: () => 0, clearTimeout: () => {} },
      now: () => 0, bus, onError: () => {},
    });
    session.beginLift('pane:f', 400, 300);
    session.dropLift(400, 400, 400, 400);
    const ws = () => model.state().workspaces.find((w) => w.name === model.state().activeWorkspace).layout;
    const p0 = placementOf(ws(), 'pane:f').placement;
    assert.strictEqual(p0.anchorMode, 'viewport');
    assert.strictEqual(session.toggleAnchor('pane:f'), true);
    const p1 = placementOf(ws(), 'pane:f').placement;
    assert.strictEqual(p1.anchorMode, 'chart');
    assert.ok(Number.isFinite(p1.anchor.bar) && Number.isFinite(p1.anchor.price), 'a DATA anchor (restorable §14)');
    assert.strictEqual(session.toggleAnchor('pane:f'), true);
    const p2 = placementOf(ws(), 'pane:f').placement;
    assert.strictEqual(p2.anchorMode, 'viewport');
    assert.ok(Math.abs(p2.anchor.cellFracX - p0.anchor.cellFracX) < 1e-6 && Math.abs(p2.anchor.cellFracY - p0.anchor.cellFracY) < 1e-6,
      'the round-trip lands back on the SAME screen anchor (< 1e-6 frac — §6)');
    assert.strictEqual(p2.zNorm, p0.zNorm, 'depth survives both toggles');
    assert.deepStrictEqual(lintLayout(model.state()), []);
    // seal p3 MED: the SAME round-trip at a TILTED camera (β=30/yaw=15) — the two converters
    // must speak the same depth currency (zR); a zW/zR confusion drifts ~6.4e-3 frac here
    // and 79+ px at β=60 (the reviewer's repro).
    const camT = { ...CAM, betaDeg: 30, yawDeg: 15 };
    const modelT = bootModel();
    const busT = createContextBus();
    busT.set('hostChartCell', 'cell:main');
    const sessionT = createSpatialSession({ home: 'root',
      dispatch: (cmd) => modelT.dispatch(cmd), topZ: () => modelT.topZ(),
      paneRectOf: () => ({ x: 300, y: 200, w: 200, h: 140 }), cellRect: () => CELL, camera: () => camT,
      math: pose,
      capture: { arm: () => {}, confirmDrag: () => {}, getView: () => null, onReady: () => noop(), release: () => {} },
      snapshotOf: () => ({}), spatialTx: { adopt: () => {}, drop: () => {} },
      dataFromWorld, worldFromData,
      onQuads: () => {}, frames: { queue: () => () => {} }, timers: { setTimeout: () => 0, clearTimeout: () => {} },
      now: () => 0, bus: busT, onError: () => {},
    });
    sessionT.beginLift('pane:f', 400, 300);
    sessionT.dropLift(400, 400, 400, 400);
    const wsT = () => modelT.state().workspaces.find((w) => w.name === modelT.state().activeWorkspace).layout;
    const t0 = placementOf(wsT(), 'pane:f').placement;
    assert.strictEqual(sessionT.toggleAnchor('pane:f'), true, 'tilted toggle out');
    assert.strictEqual(sessionT.toggleAnchor('pane:f'), true, 'tilted toggle back');
    const t2 = placementOf(wsT(), 'pane:f').placement;
    assert.ok(Math.abs(t2.anchor.cellFracX - t0.anchor.cellFracX) < 1e-6 && Math.abs(t2.anchor.cellFracY - t0.anchor.cellFracY) < 1e-6,
      `TILTED round-trip < 1e-6 frac (got Δ ${Math.abs(t2.anchor.cellFracX - t0.anchor.cellFracX)}, ${Math.abs(t2.anchor.cellFracY - t0.anchor.cellFracY)})`);
    // absent affine ⇒ refuse (inert, explicit)
    const h2 = harness();
    h2.session.beginLift('pane:f', 400, 300);
    h2.session.dropLift(400, 400, 400, 400);
    assert.strictEqual(h2.session.toggleAnchor('pane:f'), false, 'no affine deps ⇒ refuses');
    assert.strictEqual(placementOf(h2.ws(), 'pane:f').placement.anchorMode, 'viewport', 'untouched');
  });
});

describe('spatial-session — lifecycle + rest-zero (§13)', () => {
  test('restore hydrates (machine + material-mode quad); forget drops runtime + residency', () => {
    const h = harness();
    // seed a REAL spatial placement through the store first (restore mirrors boot)
    h.model.dispatch({ kind: 'lift-spatial', paneId: 'pane:b', placement: { anchorMode: 'viewport', zNorm: -0.4, billboard: true, anchor: { kind: 'viewport', cellFracX: 0.25, cellFracY: 0.5 }, keepAliveIfCulled: false }, paneRecord: null, index: null, scope: { paneIds: ['pane:b'], structural: false } });
    h.session.restore('pane:b', { anchorMode: 'viewport', anchor: { kind: 'viewport', cellFracX: 0.25, cellFracY: 0.5 }, zNorm: -0.4, billboard: true }, { w: 300, h: 200 });
    assert.strictEqual(h.session.paneCount(), 1);
    const q = h.emitted.at(-1)[0];
    assert.deepStrictEqual([q.anchorX, q.anchorY, q.halfW, q.halfH], [0.25 * 1024, 0.5 * 768, 150, 100]);
    assert.ok(Math.abs(q.zR - pose.zRofNorm(CAM, -0.4)) < 1e-9);
    h.session.forget('pane:b');
    assert.strictEqual(h.session.paneCount(), 0);
    assert.deepStrictEqual(h.tx.calls.at(-1), ['drop', 'pane:b']);
    assert.strictEqual(h.emitted.at(-1), null);
  });

  test('restore of a CHART-anchored pane: COUNTED but not emitted (the documented S7 affine seam — never a wrong-position quad)', () => {
    const h = harness();
    h.model.dispatch({ kind: 'lift-spatial', paneId: 'pane:b', placement: { anchorMode: 'chart', zNorm: -0.3, billboard: true, anchor: { kind: 'chart', bar: 42, price: 105.5 }, keepAliveIfCulled: false }, paneRecord: null, index: null, scope: { paneIds: ['pane:b'], structural: false } });
    h.session.restore('pane:b', { anchorMode: 'chart', anchor: { kind: 'chart', bar: 42, price: 105.5 }, zNorm: -0.3, billboard: true }, { w: 300, h: 200 });
    assert.strictEqual(h.session.paneCount(), 1, 'the placement is REAL (machine minted, eviction armed)');
    assert.strictEqual(h.emitted.at(-1), null, 'no quad until the S7 data-affine seam lands — never a wrong position');
  });

  test('REST-ZERO structural: once parked, ZERO emissions without input; onCameraChanged re-emits only with panes', () => {
    const h = harness();
    h.session.beginLift('pane:f', 400, 300);
    h.session.dropLift(400, 450, 400, 450);
    const n0 = h.emitted.length;
    h.drainFrames(16); h.drainFrames(16); h.fireTimers(1000);
    assert.strictEqual(h.emitted.length, n0, 'a PARKED pane emits nothing on its own (no rAF, no timer)');
    h.session.onCameraChanged();
    assert.strictEqual(h.emitted.length, n0 + 1, 'the settled-cadence camera signal re-emits');
    h.session.forget('pane:f');
    const n1 = h.emitted.length;
    h.session.onCameraChanged();
    assert.strictEqual(h.emitted.length, n1, 'no panes ⇒ no emission');
  });

  test('dispose mid-preview releases the capture; mid-ride cancels the loop; quads cleared', () => {
    const h = harness();
    h.session.beginLift('pane:f', 400, 300);
    h.session.dispose();
    assert.deepStrictEqual(h.cap.calls.at(-1), ['release', 'pane:f']);
    assert.strictEqual(h.emitted.at(-1), null);
    h.session.beginLift('pane:f', 1, 1);               // disposed → inert
    assert.strictEqual(h.session.liftActive(), false);
  });

  test('the emitted quad is the SpatialDraw structural twin (the REAL chart-3d sort consumes it verbatim)', () => {
    const h = harness();
    h.session.beginLift('pane:f', 400, 300);
    h.session.moveLift(400, 450);
    const q = h.emitted.at(-1)[0];
    const sp = splitSpatial([q]);                      // the REAL chart-3d consumer
    assert.strictEqual(sp.behind.length + sp.front.length, 1, 'consumed without adaptation');
    for (const k of ['paneId', 'anchorMode', 'anchorX', 'anchorY', 'halfW', 'halfH', 'depth', 'zR', 'billboard', 'flat', 'mipBias', 'opacity', 'radiusPx', 'bandPx', 'accent']) {
      assert.ok(k in q, `field ${k} present (the twin pin)`);
    }
  });
});

// ═══ S5 — LOD ladder + lifecycle (§8) ══════════════════════════════════════════════════════
describe('spatial-session — S5 LOD ladder + lifecycle (§8; REAL math, tilt-driven rungs)', () => {
  const AFF = {
    dataFromWorld: (x, y) => ({ bar: (x - 40) / 8, price: (700 - y) / 2 }),
    worldFromData: (bar, price) => ({ x: 40 + bar * 8, y: 700 - price * 2 }),
  };
  const ANCHOR = { kind: 'chart', bar: 57.5, price: 175 };   // world (500, 350) — canvas centre
  const CP = 'pane:f';                                   // lives in a boot cell — the REAL store accepts its lift
  function chartHarness({ calm = false } = {}) {
    const model = bootModel();
    const bus = createContextBus();
    bus.set('hostChartCell', 'cell:main');
    bus.set('reducedMotion', calm);
    let cam = { ...CAM };
    let clock = 0;
    const rafQ = [];
    const frames = { queue: (cb) => { rafQ.push(cb); return () => { const i = rafQ.indexOf(cb); if (i >= 0) rafQ.splice(i, 1); }; } };
    const drainFrames = (dt = 16) => { clock += dt; for (const cb of rafQ.splice(0)) cb(clock); };
    const timerQ = [];
    const timers = {
      setTimeout: (cb, ms) => { const t = { cb, at: clock + ms, dead: false }; timerQ.push(t); return t; },
      clearTimeout: (t) => { if (t) t.dead = true; },
    };
    const fireTimers = (adv) => { clock += adv; for (const t of timerQ.splice(0)) if (!t.dead && t.at <= clock) t.cb(); };
    const life = [];
    const proxy = [];
    const emitted = [];
    const dispatched = [];
    const noop = () => () => {};
    const session = createSpatialSession({ home: 'root',
      dispatch: (cmd) => { dispatched.push(cmd.kind); return model.dispatch(cmd); }, topZ: () => model.topZ(),
      paneRectOf: () => ({ x: 300, y: 200, w: 200, h: 140 }), cellRect: () => CELL, camera: () => cam,
      math: pose,
      capture: { arm: () => {}, confirmDrag: () => {}, getView: () => null, onReady: () => noop(), release: () => {} },
      snapshotOf: () => ({}), spatialTx: { adopt: () => {}, drop: () => {} },
      ...AFF,
      lifecycle: { suspend: (p) => life.push(['suspend', p]), resume: (p) => life.push(['resume', p]) },
      proxyTex: { ensure: (p, d) => proxy.push(['ensure', p, d]), drop: (p) => proxy.push(['drop', p]) },
      sparklineOf: () => Float32Array.from([1, 2, 3]),
      onQuads: (q) => emitted.push(q === null ? null : q.map((x) => ({ ...x }))),
      frames, timers, now: () => clock, bus, onError: () => { throw new Error('onError hit'); },
    });
    const setCam = (over) => { cam = { ...CAM, ...over }; session.onCameraChanged(); };
    const restoreChart = (over = {}) => {
      const placement = { anchorMode: 'chart', anchor: ANCHOR, zNorm: 0, billboard: false, keepAliveIfCulled: false, ...over };
      assert.strictEqual(model.dispatch({                    // REAL store first (the pane lives in a cell at boot)
        kind: 'lift-spatial', paneId: CP, placement, paneRecord: null, index: null,
        scope: model.state().activeWorkspace,
      }), true, 'seed: the store accepts the chart placement');
      session.restore(CP, placement, { w: 200, h: 140 });
    };
    return { session, model, bus, life, proxy, emitted, dispatched, setCam, restoreChart, drainFrames, fireTimers };
  }

  test('FULL rung chart emission: WORLD anchor px + WORLD depth (§3.3 slots), in-plane face honoured', () => {
    const h = chartHarness();
    h.restoreChart();
    const q = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.ok(q, 'chart quad EMITTED (the affine is injected — the S4 gap closes here)');
    assert.strictEqual(q.anchorMode, 'chart');
    assert.deepStrictEqual([q.anchorX, q.anchorY], [500, 350], 'worldFromData px verbatim');
    const zW = pose.worldZforZR(CAM, 500, 350, pose.zRofNorm(CAM, 0));
    assert.ok(Math.abs(q.depth - zW) < 1e-9, 'depth = WORLD z via the shared inversion');
    assert.deepStrictEqual([q.halfW, q.halfH], [100, 70], 'rest halves (true perspective size)');
    assert.strictEqual(q.billboard, false, 'the persisted in-plane face rides through');
    assert.strictEqual(q.flat, false);
  });

  test('the LADDER rides camera SNAPSHOTS: tilt β 0→75→85→88 descends full→proxy→point→culled; back to 0 climbs home', () => {
    const h = chartHarness();
    h.restoreChart();
    h.setCam({ betaDeg: 75 });
    let q = h.emitted.at(-1).find((x) => paneIdOfQuad(x.paneId) === 'pane:f');
    assert.strictEqual(q.paneId, 'pane:f' + PROXY_TEX_SUFFIX, 'PROXY: the emitted id IS the store tex key (§8)');
    assert.strictEqual(q.billboard, true, 'proxy is always billboard (§8)');
    const w75 = pose.lodInput({ ...CAM, betaDeg: 75 }, { x: 500, y: 350 }, 0, 200, 140, false).w;
    assert.ok(Math.abs(q.halfW - (PROXY_W / 2) * w75) < 1e-9, 'fixed SCREEN size: halves pre-scaled by the snapshot w');
    assert.ok(Math.abs(q.halfH - (PROXY_H / 2) * w75) < 1e-9);
    assert.deepStrictEqual(h.proxy, [['ensure', 'pane:f', Float32Array.from([1, 2, 3])]], 'ONE ensure at rung ENTRY, sparkline through');
    h.setCam({ betaDeg: 85 });
    q = h.emitted.at(-1).find((x) => paneIdOfQuad(x.paneId) === 'pane:f');
    assert.strictEqual(q.paneId, 'pane:f', 'POINT: plain id (flat — no texture)');
    assert.strictEqual(q.flat, true, 'mode bit2');
    assert.ok(Math.abs(q.halfW - DOT_R) < 1e-9, 'dot half exact at w=1 (zR=0)');
    assert.strictEqual(q.radiusPx, q.halfW, 'fully rounded dot');
    assert.deepStrictEqual(h.life, [], 'point does NOT suspend');
    h.setCam({ betaDeg: 88 });
    assert.ok(!(h.emitted.at(-1) ?? []).some((x) => paneIdOfQuad(x.paneId) === 'pane:f'), 'CULLED: zero draws');
    assert.deepStrictEqual(h.life, [['suspend', 'pane:f']], 'suspend fires ONCE at culled entry (keepAlive off)');
    assert.strictEqual(h.session.paneCount(), 1, 'the culled pane STAYS PLACED in spatial[] (§8 — never the stash)');
    h.setCam({ betaDeg: 88 });
    assert.deepStrictEqual(h.life, [['suspend', 'pane:f']], 'idempotent — never two suspends in a row');
    h.setCam({ betaDeg: 0 });
    assert.deepStrictEqual(h.life, [['suspend', 'pane:f'], ['resume', 'pane:f']], 'auto resume on re-entry');
    const back = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(back.flat, false, 'full again');
  });

  test('keepAliveIfCulled=true: culled emits nothing but NEVER suspends; a foreign keepAlive flip resumes a suspended pane', () => {
    const h = chartHarness();
    h.restoreChart({ keepAliveIfCulled: true });
    h.setCam({ betaDeg: 88 });
    assert.deepStrictEqual(h.life, [], 'opted-in pane keeps its live feed');
    const h2 = chartHarness();
    h2.restoreChart();
    h2.setCam({ betaDeg: 88 });
    assert.deepStrictEqual(h2.life, [['suspend', 'pane:f']]);
    h2.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: ANCHOR, zNorm: 0, billboard: false, keepAliveIfCulled: true });
    assert.deepStrictEqual(h2.life, [['suspend', 'pane:f'], ['resume', 'pane:f']], 'the owner asked it to stay alive — resumed');
  });

  test('FRUSTUM-OUT culls at ANY size: the anchor scrolls off-canvas (pan) ⇒ culled ⇒ suspend; back in ⇒ resume', () => {
    const h = chartHarness();
    h.restoreChart();
    h.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: { kind: 'chart', bar: -400, price: 175 }, zNorm: 0, billboard: false });
    assert.deepStrictEqual(h.life, [['suspend', 'pane:f']], 'off-canvas anchor culls (the §8 OR clause)');
    h.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: ANCHOR, zNorm: 0, billboard: false });
    assert.deepStrictEqual(h.life.at(-1), ['resume', 'pane:f']);
  });

  test('REST-ZERO structural: a parked chart pane emits NOTHING and transitions NOTHING without input', () => {
    const h = chartHarness();
    h.restoreChart();
    const n = h.emitted.length, l = h.life.length, p = h.proxy.length;
    h.drainFrames(16); h.drainFrames(16); h.fireTimers(1000);
    assert.strictEqual(h.emitted.length, n, 'zero emissions at rest (no rAF in the LOD path)');
    assert.strictEqual(h.life.length, l, 'zero lifecycle churn');
    assert.strictEqual(h.proxy.length, p, 'zero proxy churn');
  });

  test('RIDE FREEZE: rung transitions are frozen while « remonter » rides (the pane is leaving)', () => {
    const h = chartHarness();
    h.restoreChart();
    h.session.surface('pane:f');
    h.drainFrames(16);                                 // ride in flight
    h.setCam({ betaDeg: 88 });                         // a culling snapshot mid-ride
    assert.deepStrictEqual(h.life, [], 'NO suspend mid-ride — the rung is frozen');
    h.drainFrames(300);
    assert.strictEqual(h.session.paneCount(), 0, 'the ride finished (float committed)');
    assert.strictEqual(h.dispatched.at(-1), 'float-pane');
  });

  test('EXIT BALANCE: forget/dispose/finishSurface resume a suspended pane and drop the proxy entry exactly once', () => {
    const h = chartHarness();
    h.restoreChart();
    h.setCam({ betaDeg: 75 });                         // proxy ensured
    h.setCam({ betaDeg: 88 });                         // suspended
    h.session.forget('pane:f');
    assert.deepStrictEqual(h.life, [['suspend', 'pane:f'], ['resume', 'pane:f']], 'forget resumes (DOM returns to normal life)');
    assert.deepStrictEqual(h.proxy.at(-1), ['drop', 'pane:f'], 'proxy store entry dropped at exit');
    assert.strictEqual(h.proxy.filter((c) => c[0] === 'drop').length, 1, 'exactly once');
    const h2 = chartHarness();
    h2.restoreChart();
    h2.setCam({ betaDeg: 75 });
    h2.session.dispose();
    assert.deepStrictEqual(h2.proxy.at(-1), ['drop', 'pane:f'], 'dispose drops too');
    const h3 = chartHarness();
    h3.restoreChart();
    h3.setCam({ betaDeg: 75 });
    h3.session.surface('pane:f');
    h3.drainFrames(16); h3.drainFrames(300);
    assert.deepStrictEqual(h3.proxy.at(-1), ['drop', 'pane:f'], 'finishSurface drops (the 4-exit balance)');
  });

  test('anchorMode flip drops/mints the ladder: chart→viewport settles suspend+proxy; viewport→chart starts at full', () => {
    const h = chartHarness();
    h.restoreChart();
    h.setCam({ betaDeg: 75 });                         // proxy
    h.session.onPlacementChanged('pane:f', { anchorMode: 'viewport', anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 }, zNorm: 0, billboard: true });
    assert.deepStrictEqual(h.proxy.at(-1), ['drop', 'pane:f'], 'the viewport face needs no proxy — settled');
    const q = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(q.anchorMode, 'viewport', 'emits as a fixed-size viewport quad now');
  });

  test('depth WHISPER on viewport quads: mipBias/opacity ride zR (§3.2 rows); « Calme » zeroes both (§10)', () => {
    const lift = (hh) => { hh.session.beginLift('pane:f', 400, 300); hh.session.dropLift(400, 450, 400, 450); };
    const h = harness();
    lift(h);
    h.session.scrubDepth('pane:f', 500);               // deep INTO the scene (zNorm → −1)
    h.fireTimers(1000);
    const q = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.ok(Math.abs(q.mipBias - 1) < 1e-9, 'bias 1 at −zLim');
    assert.ok(Math.abs(q.opacity - 0.85) < 1e-9, 'far-atten 0.85 at −zLim');
    const hc = harness({ calm: true });
    lift(hc);
    hc.session.scrubDepth('pane:f', 500);
    hc.fireTimers(1000);
    const qc = hc.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(qc.mipBias, 0, 'Calme: no blur whisper');
    assert.strictEqual(qc.opacity, 1, 'Calme: no attenuation — placement is not an effect');
  });

  test('proxy fixed-SCREEN size under DEPTH: halves pre-scaled by w ≠ 1 (the lodW carrier is load-bearing)', () => {
    const h = chartHarness();
    // zNorm −0.05 keeps the tilted anchor ON-canvas (a deep pose under β=75 slides the
    // projection off-screen — geometrically correct, and then it CULLS, not proxies)
    h.restoreChart({ zNorm: -0.05 });                  // w = 1 + 0.05·0.6 = 1.03
    h.setCam({ betaDeg: 75 });                         // in-plane tilt → proxy band
    const q = h.emitted.at(-1).find((x) => x.paneId === 'pane:f' + PROXY_TEX_SUFFIX);
    assert.ok(q, 'proxy rung reached at depth');
    const inp = pose.lodInput({ ...CAM, betaDeg: 75 }, { x: 500, y: 350 }, pose.zRofNorm(CAM, -0.05), 200, 140, false);
    assert.ok(Math.abs(inp.w - 1.03) < 1e-9, 'the snapshot w is 1.03 here');
    assert.ok(Math.abs(q.halfW - (PROXY_W / 2) * 1.03) < 1e-9, 'halves × w — the shader 1/w cancels to EXACT screen px (mutating lodW→1 misses by 2.4 px)');
    assert.ok(Math.abs(q.radiusPx - 8 * 1.03) < 1e-9, 'chrome radius rides the same pre-scale');
    assert.ok(Math.abs(q.halfH - (PROXY_H / 2) * 1.03) < 1e-9, 'halfH rides lodW too (dropping it squishes the card 15% at w=1.18 — « halves », plural)');
    assert.ok(Math.abs(q.bandPx - 2 * 1.03) < 1e-9, 'the frost band rides the same pre-scale (constant screen px)');
    assert.deepStrictEqual([q.anchorX, q.anchorY], [500, 350], 'proxy WORLD anchor verbatim (the shader projects it through M — seal p15)');
    const zWp = pose.worldZforZR({ ...CAM, betaDeg: 75 }, 500, 350, pose.zRofNorm(CAM, -0.05));
    assert.ok(Math.abs(q.depth - zWp) < 1e-9 && Math.abs(zWp) > 1, 'proxy depth = the NON-ZERO world z (depth:0 would displace the card ~29 px)');
    assert.ok(q.mipBias === 0 && q.opacity === 1, 'proxy = LEGIBILITY affordance: zero whisper BY INTENTION (§8 gravure — never blurred/dimmed by the distance it summarizes)');
    assert.strictEqual(q.flat, false, 'proxy is TEXTURED (title+sparkline — the owner-ratified deliverable; flat:true would blank it to an accent rectangle)');
  });

  test('S5 seal p1 MED: the 3 commit paths PRESERVE keepAliveIfCulled — a scrub/toggle/re-grab never clobbers the opt-in', () => {
    const h = chartHarness();
    h.restoreChart({ keepAliveIfCulled: true });
    const stored = () => placementOf(h.model.state().workspaces.find((w) => w.name === h.model.state().activeWorkspace).layout, 'pane:f').placement.keepAliveIfCulled;
    assert.strictEqual(stored(), true, 'seeded true');
    h.session.scrubDepth('pane:f', -50);
    h.fireTimers(1000);                                // idle flush commits
    assert.strictEqual(stored(), true, 'SCRUB preserves the opt-in');
    assert.strictEqual(h.session.toggleAnchor('pane:f'), true);
    assert.strictEqual(stored(), true, 'TOGGLE preserves it (chart→viewport)');
    assert.strictEqual(h.session.grabParked('pane:f', 500, 380), true);   // viewport now
    h.session.dropParked(520, 400);
    assert.strictEqual(stored(), true, 'RE-GRAB drop preserves it');
    h.setCam({ betaDeg: 0 });                          // still emitting, no desync
    assert.deepStrictEqual(h.life, [], 'the opted-in pane never suspends anywhere along the way');
  });

  test('S5 seal p1 LOW: keepAlive flipped OFF while ALREADY culled suspends immediately (no rung transition to ride)', () => {
    const h = chartHarness();
    h.restoreChart({ keepAliveIfCulled: true });
    h.setCam({ betaDeg: 88 });                         // culled, kept alive
    assert.deepStrictEqual(h.life, [], 'opted-in: no suspend at cull');
    h.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: ANCHOR, zNorm: 0, billboard: false, keepAliveIfCulled: false });
    assert.deepStrictEqual(h.life, [['suspend', 'pane:f']], 'the OFF flip suspends NOW — the feed never leaks at rest');
    h.setCam({ betaDeg: 0 });
    assert.deepStrictEqual(h.life.at(-1), ['resume', 'pane:f'], 'and the normal re-entry resume still pairs');
  });

  test('S5 seal p3: depth-dependent chart fields pinned OFF their identity point (zW/whisper on FULL; lodW on POINT)', () => {
    // FULL at zNorm −0.5, β=0: stays full (ratio 0.769 > 0.5), zW = −768 ≠ 0, whisper mid-range
    const h = chartHarness();
    h.restoreChart({ zNorm: -0.5 });
    const zR = pose.zRofNorm(CAM, -0.5);
    const q = h.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(q.flat, false, 'full rung at depth (billboard ratio floors at 0.625)');
    const zW = pose.worldZforZR(CAM, 500, 350, zR);
    assert.ok(Math.abs(q.depth - zW) < 1e-9 && Math.abs(zW) > 700, 'depth = the NON-ZERO world z (β≠0 parallax rides it — depth:0 would misplace)');
    assert.ok(Math.abs(q.mipBias - 0.5) < 1e-9, 'DOF whisper 0.5 at half depth ON THE CHART BRANCH (§3.2 row 10)');
    assert.ok(Math.abs(q.opacity - 0.925) < 1e-9, 'far-atten 0.925 at half depth (§3.2 row 11)');
    // POINT at zNorm −0.01, yaw −84: ratio 0.1484 (point band), ON-canvas (screen ≈ 747,350), w = 1.006 ≠ 1
    const h2 = chartHarness();
    h2.restoreChart({ zNorm: -0.01 });
    h2.setCam({ yawDeg: -84 });
    const inp = pose.lodInput({ ...CAM, yawDeg: -84 }, { x: 500, y: 350 }, pose.zRofNorm(CAM, -0.01), 200, 140, false);
    assert.ok(inp.ratio < 0.15 && !inp.frustumOut && Math.abs(inp.w - 1.006) < 1e-9, 'the pose lands the point band on-canvas with w ≠ 1');
    const qd = h2.emitted.at(-1).find((x) => x.paneId === 'pane:f');
    assert.strictEqual(qd.flat, true, 'point rung');
    assert.ok(Math.abs(qd.halfW - DOT_R * 1.006) < 1e-9, 'dot half = DOT_R·w — the fixed-screen pre-scale (DOT_R alone misses by 0.036 px exactly)');
    assert.ok(Math.abs(qd.radiusPx - DOT_R * 1.006) < 1e-9, 'radius rides the same pre-scale (fully round on screen)');
    assert.ok(Math.abs(qd.halfH - DOT_R * 1.006) < 1e-9, 'halfH too — a dot, never an ellipse');
    assert.deepStrictEqual([qd.anchorX, qd.anchorY], [500, 350], 'point WORLD anchor verbatim (seal p15)');
    const zWd = pose.worldZforZR({ ...CAM, yawDeg: -84 }, 500, 350, pose.zRofNorm(CAM, -0.01));
    assert.ok(Math.abs(qd.depth - zWd) < 1e-9 && Math.abs(zWd) > 1, 'point depth = the non-zero world z');
    assert.ok(qd.mipBias === 0 && qd.opacity === 1, 'point = legibility affordance too: zero whisper by intention (§8)');
    assert.strictEqual(qd.bandPx, 0, 'the dot has NO frost rim (band 0 — a rim would bump its edge alpha)');
    assert.deepStrictEqual(h2.proxy, [], 'full→point in ONE chained call NEVER materializes proxy (no phantom ensure)');
  });

  test('S5 seal p4: the SCRUB and TOGGLE refresh sites drive the ladder (§8 pose events — not only camera/placement)', () => {
    // SCRUB site: in-plane pane at yaw 67 (rest ratio 0.558 — full), scrubbed to zn −0.3
    // (ratio 0.473 — proxy, on-canvas): the transition happens AT the scrub, no camera move.
    const h = chartHarness();
    h.restoreChart({ anchor: { kind: 'chart', bar: 76.25, price: 175 } });   // world (650, 350)
    h.setCam({ yawDeg: 67 });
    assert.ok(h.emitted.at(-1).find((x) => x.paneId === 'pane:f'), 'full at rest (0.558 > 0.5)');
    assert.deepStrictEqual(h.proxy, [], 'no proxy yet');
    h.session.scrubDepth('pane:f', 150);               // zn 0 → −0.3 in ONE notch burst
    const q = h.emitted.at(-1).find((x) => paneIdOfQuad(x.paneId) === 'pane:f');
    assert.strictEqual(q.paneId, 'pane:f' + PROXY_TEX_SUFFIX,
      'the SCRUB ITSELF crossed full→proxy (rung stale until a fortuitous pan otherwise — rest-zero means: maybe never)');
    assert.strictEqual(h.proxy.filter((c) => c[0] === 'ensure').length, 1, 'ensure fired at the scrub-driven entry');
    const wDeep = pose.lodInput({ ...CAM, yawDeg: 67 }, { x: 650, y: 350 }, pose.zRofNorm(CAM, -0.3), 200, 140, false).w;
    assert.ok(Math.abs(q.halfW - (PROXY_W / 2) * wDeep) < 1e-9, 'lodW re-scaled by the scrub refresh (w = 1.18)');
    // TOGGLE site: an IN-PLANE pane (billboard:false survives both toggles) round-tripped
    // chart→viewport→chart at yaw 75 (in-plane ratio 0.37 — proxy band; a toggled BILLBOARD
    // can never leave full: tilt-immune + the unproject round-trip is on-canvas by
    // construction). The SECOND toggle's own refresh must re-land proxy — a fresh ladder
    // left at 'full' would draw a full textured quad instead.
    const h2 = chartHarness();
    h2.restoreChart({ billboard: false });
    h2.setCam({ yawDeg: 75 });                         // in-plane → proxy (ensure #1)
    assert.strictEqual(h2.proxy.filter((c) => c[0] === 'ensure').length, 1);
    assert.strictEqual(h2.session.toggleAnchor('pane:f'), true, 'chart→viewport (ladder dropped, proxy dropped)');
    assert.deepStrictEqual(h2.proxy.at(-1), ['drop', 'pane:f']);
    assert.strictEqual(h2.session.toggleAnchor('pane:f'), true, 'viewport→chart (in-plane again)');
    const qt = h2.emitted.at(-1).find((x) => paneIdOfQuad(x.paneId) === 'pane:f');
    assert.strictEqual(qt.paneId, 'pane:f' + PROXY_TEX_SUFFIX,
      'the TOGGLE ITSELF re-landed proxy — a stale fresh-full ladder would draw full-textured');
    assert.strictEqual(h2.proxy.filter((c) => c[0] === 'ensure').length, 2, 'ensure re-fired at the toggle-driven entry');
  });

  test('S5 seal p5 MED: a CHART pane surfaces AND evicts to its PROJECTED rect — never the (24,24) corner teleport', () => {
    // « remonter » : world (500,350) at zR=0 projects to (500,350) at β=0 → rect (400,280)
    const h = chartHarness();
    h.restoreChart();
    h.session.surface('pane:f');
    h.drainFrames(16); h.drainFrames(300);
    const fl = placementOf(h.model.state().workspaces.find((w) => w.name === h.model.state().activeWorkspace).layout, 'pane:f');
    assert.strictEqual(fl.kind, 'float');
    assert.ok(Math.abs(fl.placement.x - (500 - 100)) < 1e-9 && Math.abs(fl.placement.y - (350 - 70)) < 1e-9,
      `lands at the projected rect (400,280) — got (${fl.placement.x},${fl.placement.y}); the corner would be (24,24)`);
    // EVICTION (fully session-internal — no S7 glue involved): same landing law
    const h2 = chartHarness();
    h2.restoreChart();
    h2.bus.set('hostChartCell', null);
    h2.drainFrames(0);
    const fl2 = placementOf(h2.model.state().workspaces.find((w) => w.name === h2.model.state().activeWorkspace).layout, 'pane:f');
    assert.strictEqual(fl2.kind, 'float');
    assert.ok(Math.abs(fl2.placement.x - 400) < 1e-9 && Math.abs(fl2.placement.y - 280) < 1e-9,
      'the evicted chart pane lands at its projection too (§2bis « never a dangling quad », §11 entry symmetry)');
  });

  test('S5 seal p7: the NEGATIVE sides of the keepAlive branches never fire on a visible pane (kill-checks for the p1 guards)', () => {
    const h = chartHarness();
    h.restoreChart();                                  // full, on-canvas, keepAlive=false
    h.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: ANCHOR, zNorm: -0.1, billboard: false, keepAliveIfCulled: false });
    assert.deepStrictEqual(h.life, [], 'a resync on a VISIBLE (non-culled) pane NEVER suspends — the rung guard is load-bearing');
    h.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: ANCHOR, zNorm: -0.1, billboard: false, keepAliveIfCulled: true });
    assert.deepStrictEqual(h.life, [], 'a keepAlive-ON flip on a NON-suspended pane never emits a redundant resume');
  });

  test('S5 seal p8: the remaining NEGATIVE kill-checks — unpaired drop, double-suspend on resync, glass-vs-parked landing', () => {
    // (1) a chart pane that NEVER reached proxy exits WITHOUT a proxyTex.drop (strict pairing §8)
    const h = chartHarness();
    h.restoreChart();                                  // full — never proxied
    h.session.forget('pane:f');
    assert.deepStrictEqual(h.proxy, [], 'zero drop for a never-ensured pane (pairing is strict, not unconditional)');
    // (2) a culled+suspended pane resynced (keepAlive OFF, still culled) suspends EXACTLY once
    const h2 = chartHarness();
    h2.restoreChart();
    h2.setCam({ betaDeg: 88 });                        // culled → suspended
    h2.session.onPlacementChanged('pane:f', { anchorMode: 'chart', anchor: ANCHOR, zNorm: 0, billboard: false, keepAliveIfCulled: false });
    assert.deepStrictEqual(h2.life, [['suspend', 'pane:f']], 'the undo/multi-window resync NEVER double-suspends (§8 « never two suspends in a row »)');
    // (3) « remonter » from a PARKED DEPTH lands at the GLASS projection (zR=0), not the parked one
    const h3 = chartHarness();
    h3.restoreChart({ zNorm: -0.4 });                  // parked DEEP — w = 1.24 at rest
    h3.session.surface('pane:f');
    h3.drainFrames(16); h3.drainFrames(300);
    const fl = placementOf(h3.model.state().workspaces.find((w) => w.name === h3.model.state().activeWorkspace).layout, 'pane:f');
    assert.strictEqual(fl.kind, 'float');
    assert.ok(Math.abs(fl.placement.x - 400) < 1e-9 && Math.abs(fl.placement.y - 280) < 1e-9,
      `lands at the zR=0 GLASS projection (400,280) exactly — projecting at the PARKED depth would drift ~2.3 px (got ${fl.placement.x},${fl.placement.y})`);
  });

  test('S5 seal p10: RESTORE is a live refresh site — boot-rehydrate under a tilted camera lands the rung AT restore', () => {
    // culled at boot: β=88 already set when the persisted pane rehydrates
    const h = chartHarness();
    h.setCam({ betaDeg: 88 });
    h.life.length = 0;                                 // ignore any churn from setCam on empty session
    h.restoreChart();
    assert.deepStrictEqual(h.life, [['suspend', 'pane:f']], 'the rung is DRIVEN at restore (culled ⇒ suspend NOW — a full-rung boot would leak the feed until the first camera event)');
    assert.ok(!(h.emitted.at(-1) ?? []).some((x) => paneIdOfQuad(x.paneId) === 'pane:f'), 'zero draws at boot for a culled pane');
    // proxy at boot: β=75 — the #proxy texture must be ensured immediately (else the quad points at nothing)
    const h2 = chartHarness();
    h2.setCam({ betaDeg: 75 });
    h2.restoreChart();
    assert.strictEqual(h2.proxy.filter((c) => c[0] === 'ensure').length, 1, 'proxy ensured AT restore, not deferred');
    const q = h2.emitted.at(-1).find((x) => paneIdOfQuad(x.paneId) === 'pane:f');
    assert.strictEqual(q.paneId, 'pane:f' + PROXY_TEX_SUFFIX, 'and the boot quad IS the proxy');
  });

  test('S6: the session drives the DORMANT live port — register at adopt (both paths), unregister at exits, proxy cadence at rung edges', () => {
    // immediate-adopt path + rung edges + the 3 exits
    const mk = () => {
      const lv = [];
      const model = bootModel();
      const bus = createContextBus();
      bus.set('hostChartCell', 'cell:main');
      let cam = { ...CAM };
      let clock = 0;
      const rafQ = [];
      const noop = () => () => {};
      const cap = { views: new Map([['pane:f', { handle: { texId: 7 }, texW: 400, texH: 280 }]]), readyCbs: new Map() };
      const session = createSpatialSession({ home: 'root',
        dispatch: (cmd) => model.dispatch(cmd), topZ: () => model.topZ(),
        paneRectOf: () => ({ x: 300, y: 200, w: 200, h: 140 }), cellRect: () => CELL, camera: () => cam,
        math: pose,
        capture: { arm: () => {}, confirmDrag: () => {}, getView: (p) => cap.views.get(p) ?? null, onReady: (p, cb) => { cap.readyCbs.set(p, cb); return () => cap.readyCbs.delete(p); }, release: () => {} },
        snapshotOf: () => ({}), spatialTx: { adopt: () => {}, drop: () => {} },
        dataFromWorld: (x, y) => ({ bar: (x - 40) / 8, price: (700 - y) / 2 }),
        worldFromData: (bar, price) => ({ x: 40 + bar * 8, y: 700 - price * 2 }),
        live: { register: (p, w, h) => lv.push(['reg', p, w, h]), unregister: (p) => lv.push(['unreg', p]), setProxyLive: (p, on) => lv.push(['proxy', p, on]) },
        onQuads: () => {}, frames: { queue: (cb) => { rafQ.push(cb); return () => {}; } }, timers: { setTimeout: () => 0, clearTimeout: () => {} },
        now: () => clock, bus, onError: () => {},
      });
      const setCam = (over) => { cam = { ...CAM, ...over }; session.onCameraChanged(); };
      const drainFrames = (dt) => { clock += dt; for (const cb of rafQ.splice(0)) cb(clock); };
      return { session, model, lv, setCam, cap, drainFrames };
    };
    const a = mk();
    a.session.beginLift('pane:f', 400, 300);
    a.session.dropLift(400, 400, 400, 400);
    assert.deepStrictEqual(a.lv, [['reg', 'pane:f', 400, 280]], 'register at IMMEDIATE adopt with the capture dims (the D4 base)');
    a.session.forget('pane:f');
    assert.deepStrictEqual(a.lv.at(-1), ['unreg', 'pane:f'], 'unregister at forget');
    // DEFERRED adopt path (§5.4 not-ready is NORMAL): register fires when the raster LANDS
    const d = mk();
    d.cap.views.delete('pane:f');                      // not ready at commit
    d.session.beginLift('pane:f', 400, 300);
    d.session.dropLift(400, 400, 400, 400);
    assert.ok(!d.lv.some((c) => c[0] === 'reg'), 'no register while the capture is in flight');
    d.cap.views.set('pane:f', { handle: { texId: 9 }, texW: 320, texH: 240 });
    d.cap.readyCbs.get('pane:f')();                    // raster lands
    assert.deepStrictEqual(d.lv.at(-1), ['reg', 'pane:f', 320, 240], 'register at the DEFERRED adopt — a lifted-before-ready pane still joins the live set');
    // SURFACE exit: the ride out unregisters too (never a live-timer on a departed pane)
    const sfr = mk();
    sfr.session.beginLift('pane:f', 400, 300);
    sfr.session.dropLift(400, 400, 400, 400);
    sfr.session.surface('pane:f');
    sfr.drainFrames(16); sfr.drainFrames(300);
    assert.deepStrictEqual(sfr.lv.at(-1), ['unreg', 'pane:f'], 'unregister at finishSurface (the 3rd exit)');
    // rung edges: chart in-plane β 0→75 (proxy ON) →85 (proxy OFF, point) → back (no churn)
    const b = mk();
    assert.strictEqual(b.model.dispatch({ kind: 'lift-spatial', paneId: 'pane:f', placement: { anchorMode: 'chart', anchor: { kind: 'chart', bar: 57.5, price: 175 }, zNorm: 0, billboard: false, keepAliveIfCulled: false }, paneRecord: null, index: null, scope: b.model.state().activeWorkspace }), true);
    b.session.restore('pane:f', { anchorMode: 'chart', anchor: { kind: 'chart', bar: 57.5, price: 175 }, zNorm: 0, billboard: false }, { w: 200, h: 140 });
    b.setCam({ betaDeg: 75 });
    assert.deepStrictEqual(b.lv.filter((c) => c[0] === 'proxy').at(-1), ['proxy', 'pane:f', true], 'cadence ON at proxy entry');
    b.setCam({ betaDeg: 85 });
    assert.deepStrictEqual(b.lv.filter((c) => c[0] === 'proxy').at(-1), ['proxy', 'pane:f', false], 'cadence OFF leaving proxy (point)');
    b.setCam({ betaDeg: 75 });                         // proxy ON again
    b.session.onPlacementChanged('pane:f', { anchorMode: 'viewport', anchor: { kind: 'viewport', cellFracX: 0.5, cellFracY: 0.5 }, zNorm: 0, billboard: true });
    assert.deepStrictEqual(b.lv.filter((c) => c[0] === 'proxy').at(-1), ['proxy', 'pane:f', false], 'the REMINT (chart→viewport) cuts the cadence — it never outlives the rung');
    b.session.dispose();
    assert.deepStrictEqual(b.lv.filter((c) => c[0] === 'proxy').at(-1), ['proxy', 'pane:f', false], 'dispose settles the cadence via unregister+dropLodSideEffects');
    assert.ok(b.lv.some((c) => c[0] === 'unreg'), 'unregister at dispose');
  });

  test('paneIdOfQuad strips the tex-key suffix (the hit-test glue contract)', () => {
    assert.strictEqual(paneIdOfQuad('pane:f' + PROXY_TEX_SUFFIX), 'pane:f');
    assert.strictEqual(paneIdOfQuad('pane:f'), 'pane:f');
  });
});

// ── rider #2 (P5-ratified) — the preview reads the HOVERED cell's camera ─────────────────────
describe('rider #2 — preview per-host camera (portAt: depth, dof, atten)', () => {
  const CAM2 = { cw: 512, ch: 400, padX: 12, padR: 60, padT: 8, chartH: 360, betaDeg: 0, yawDeg: 0 };
  const RIGHT_CELL = { x: 512, y: 0, w: 512, h: 400 };
  const portAtRight = (x) => (x >= 512 ? { camera: () => CAM2, cellRect: () => RIGHT_CELL } : null);

  test('the preview DEPTH maps in the hovered cell camera; off-cell and camera-less hosts fall back to the voice', () => {
    assert.notStrictEqual(zLimOf(CAM2), zLimOf(CAM), 'discriminating fixture: distinct zLims');
    const h = harness({ portAtPoint: portAtRight });
    h.session.beginLift('pane:f', 400, 300);
    h.session.moveLift(400, 450);                       // LEFT hover → the voice camera
    assert.strictEqual(h.emitted.at(-1)[0].zR, pose.depthMap(Math.hypot(0, 150), zLimOf(CAM)), 'left: voice zLim');
    h.session.moveLift(700, 450);                       // RIGHT hover → CAM2
    assert.strictEqual(h.emitted.at(-1)[0].zR, pose.depthMap(Math.hypot(300, 150), zLimOf(CAM2)), 'right: the HOVERED cell zLim');
    // a camera-less hovered host falls back to the voice (the preview never dies mid-hover)
    const h2 = harness({ portAtPoint: (x) => (x >= 512 ? { camera: () => null, cellRect: () => RIGHT_CELL } : null) });
    h2.session.beginLift('pane:f', 400, 300);
    h2.session.moveLift(700, 450);
    assert.strictEqual(h2.emitted.at(-1)[0].zR, pose.depthMap(Math.hypot(300, 150), zLimOf(CAM)), 'camera-less host: voice fallback');
  });

  test('seal r1 LOW — portAt resolves ONCE per move (begin + N moves = N+1 calls); emit reuses the cached LIVE port', () => {
    let calls = 0;
    const h = harness({ portAtPoint: (x) => { calls += 1; return portAtRight(x); } });
    h.session.beginLift('pane:f', 400, 300);
    h.session.moveLift(500, 350);
    h.session.moveLift(700, 450);
    h.session.moveLift(710, 460);
    assert.strictEqual(calls, 4, 'never a second resolve inside emit — the 3-zeros law on the drag hot path');
    assert.strictEqual(h.emitted.at(-1)[0].zR, pose.depthMap(Math.hypot(310, 160), zLimOf(CAM2)), 'the cached port still projects per-host');
  });

  test('emit projects dof/atten through the hovered camera; the WIDENED S7 p1 guard: hovered-only camera ⇒ quad, no camera anywhere ⇒ none', () => {
    const h = harness({ portAtPoint: portAtRight });
    h.session.beginLift('pane:f', 400, 300);
    h.session.moveLift(700, 450);
    const q = h.emitted.at(-1)[0];
    assert.strictEqual(q.mipBias, pose.dofBias(q.zR, zLimOf(CAM2)), 'dof bias in the hovered zLim');
    assert.strictEqual(q.opacity, pose.farAtten(q.zR, zLimOf(CAM2)), 'far atten in the hovered zLim');
    // voice DEAD + hovered ALIVE: the preview quad legitimately exists (multi-chart boot)
    const h2 = harness({ camera: null, portAtPoint: portAtRight });
    h2.session.beginLift('pane:f', 400, 300);
    h2.session.moveLift(700, 450);
    const q2 = (h2.emitted.at(-1) ?? []).find((x) => x.paneId === 'pane:f');
    assert.ok(q2 !== undefined, 'hovered-only camera ⇒ the preview quad EXISTS');
    assert.strictEqual(q2.zR, pose.depthMap(Math.hypot(300, 150), zLimOf(CAM2)));
    // no camera anywhere: the invariant, byte-form — nothing emitted
    const h3 = harness({ camera: null, portAtPoint: () => null });
    h3.session.beginLift('pane:f', 400, 300);
    h3.session.moveLift(700, 450);
    assert.strictEqual(h3.emitted.at(-1), null, 'no camera anywhere ⇒ no preview quad');
  });
});

// ── ★ sceau S4-4b p4 — LA FAMILLE SPATIALE ET LE RIDER `home` ─────────────────────────────────
// Le recensement 4b des consommateurs du rider nommait TROIS sites (« + panneau », « + graphique »,
// l'undock du drag-controller) et en oubliait la famille spatiale entière. Conséquence MESURÉE :
// lever un pane dans une fenêtre secondaire l'envoyait dans la lane spatiale de la RACINE, vidait
// `sat.floats`, faisait DISPARAÎTRE l'entrée satellite (« jamais de fenêtre fantôme ») et
// `locateWindow` rendait 'nowhere' — c'est-à-dire que le geste TUAIT LA FENÊTRE.
// Pourquoi le compilateur ne l'a pas vu : `home?` est OPTIONNEL sur la commande, donc l'omettre
// compile. C'est le rider REQUIS de `SpatialSessionDeps` qui ferme la classe, et le refus bruyant
// de son absence qui la ferme AUSSI pour les harnais `.mjs`, que tsc ne regarde pas.
describe('★ sceau S4-4b p4 — la famille spatiale nomme sa surface', () => {
  const CTX = 'ctx-0a1b2c3d-a';
  /** `pane:f` DÉTACHÉ vers la fenêtre CTX ⇒ satellite floats-only (le cas de naissance). */
  const satState = () => {
    const s = applyCommand(bootModel().state(), {
      kind: 'detach-pane', paneId: 'pane:f', toWindow: CTX,
      rect: { x: 40, y: 40, w: 300, h: 200 }, z: 1, index: null,
      from: { kind: 'float', rect: { x: 300, y: 200, w: 200, h: 140 }, z: 1, pinned: false },
      scope: STRUCTURAL,
    });
    assert.deepStrictEqual(lintLayout(s), [], 'fixture propre — bâtie par une VRAIE commande');
    return s;
  };
  const wsOf = (m) => m.state().workspaces.find((w) => w.name === m.state().activeWorkspace).layout;
  const alive = (m) => Object.prototype.hasOwnProperty.call(wsOf(m).satellites ?? {}, CTX);
  /** une session MINIMALE sur un home donné, qui CAPTURE les commandes entières (le harnais
   *  scellé n'enregistre que `cmd.kind`, donc il ne peut rien dire d'un rider). */
  const mk = (home, state) => {
    const model = createLayoutModel(state, home);
    const cmds = [];
    let clock = 1000;
    const rafQ = [];
    const timerQ = [];
    // ★ FIDÈLE AU HARNAIS SCELLÉ : sans `hostChartCell` sur le bus, la machine matière ÉVINCE le
    // pane (`requires(hostChartCell)` → SURFACE_LOST) dès qu'un timer tourne, et le témoin des
    // verbes ROUTÉS n'observait plus rien — mesuré, c'est ce qui l'a fait échouer.
    const bus = createContextBus();
    bus.set('hostChartCell', 'cell:main');
    const session = createSpatialSession({
      home,
      dispatch: (cmd) => { cmds.push(cmd); return model.dispatch(cmd); },
      topZ: () => model.topZ(),
      paneRectOf: () => ({ x: 40, y: 40, w: 300, h: 200 }),
      cellRect: () => CELL, camera: () => CAM, math: pose,
      capture: { arm: () => {}, confirmDrag: () => {}, getView: () => null, onReady: () => () => {}, release: () => {} },
      snapshotOf: () => ({}), spatialTx: { adopt: () => {}, drop: () => {} },
      onQuads: () => {},
      frames: { queue: (cb) => { rafQ.push(cb); return () => { const i = rafQ.indexOf(cb); if (i >= 0) rafQ.splice(i, 1); }; } },
      // de VRAIS timers : le scrub est COALESCÉ (§6, un seul update-spatial par scrub), donc avec
      // des no-ops le flush ne tire jamais et le témoin des verbes routés passerait à vide —
      // mesuré, il a échoué sur `au moins un update-spatial` avant cette correction.
      timers: { setTimeout: (cb, ms) => { const t = { cb, at: clock + ms, dead: false }; timerQ.push(t); return t; }, clearTimeout: (t) => { if (t) t.dead = true; } },
      now: () => clock, bus, onError: () => {},
    });
    const drain = (dt = 16) => { clock += dt; for (const cb of rafQ.splice(0)) cb(clock); };
    const fire = (dt) => { clock += dt; for (const t of timerQ.splice(0)) if (!t.dead && t.at <= clock) t.cb(); };
    return { session, model, cmds, drain, fire };
  };

  test('depuis un SATELLITE : le lift ET le retour posent le rider, et l’ENTRÉE DE FENÊTRE SURVIT', () => {
    const h = mk(CTX, satState());
    assert.ok(alive(h.model), 'baseline : la fenêtre existe');
    h.session.beginLift('pane:f', 400, 300);
    h.session.dropLift(400, 400, 400, 400);
    assert.strictEqual(h.cmds.find((c) => c.kind === 'lift-spatial').home, CTX, 'lift-spatial nomme sa surface');
    assert.strictEqual(locatePane(wsOf(h.model), 'pane:f').home, CTX, 'le pane est resté CHEZ MOI');
    assert.strictEqual(locatePane(wsOf(h.model), 'pane:f').placement.kind, 'spatial');
    assert.ok(alive(h.model), 'entrée VIVANTE');
    assert.strictEqual(locateWindow(h.model.state(), CTX).where, 'active', 'et la fenêtre est chez elle');

    // le RETOUR (spatial → flottant) : une RIDE, donc il faut drainer les frames
    h.session.surface('pane:f');
    for (let i = 0; i < 40 && h.session.paneCount() > 0; i++) h.drain(16);
    const back = h.cmds.filter((c) => c.kind === 'float-pane').at(-1);
    assert.strictEqual(back.home, CTX, 'le retour aussi — sinon il RENDRAIT le pane à la principale');
    assert.strictEqual(locatePane(wsOf(h.model), 'pane:f').home, CTX);
    assert.ok(alive(h.model), 'entrée toujours vivante après le retour');
    assert.strictEqual(locateWindow(h.model.state(), CTX).where, 'active');
  });

  test('à la RACINE le rider est ABSENT — jamais `home: \'root\'` : resolveHome le REFUSE, et la parité N=1 l’exige', () => {
    const h = mk('root', bootModel().state());
    h.session.beginLift('pane:f', 400, 300);
    h.session.dropLift(400, 400, 400, 400);
    h.session.surface('pane:f');
    for (let i = 0; i < 40 && h.session.paneCount() > 0; i++) h.drain(16);
    const placements = h.cmds.filter((c) => c.kind === 'lift-spatial' || c.kind === 'float-pane');
    assert.ok(placements.length >= 2, 'les deux verbes ont bien été émis');
    for (const c of placements) {
      assert.ok(!Object.prototype.hasOwnProperty.call(c, 'home'), `${c.kind} : AUCUNE clé \`home\` (pas même undefined)`);
    }
  });

  test('les `update-spatial` n’ont PAS de rider — ils sont ROUTÉS par pane, et lui en donner serait une divergence', () => {
    const h = mk(CTX, satState());
    h.session.beginLift('pane:f', 400, 300);
    h.session.dropLift(400, 400, 400, 400);
    h.session.scrubDepth('pane:f', -100);
    h.fire(SCRUB_IDLE_MS + 10);                      // le scrub est COALESCÉ : sans ce flush, rien n'est émis
    h.session.grabParked('pane:f', 400, 400);
    h.session.dropParked(430, 420);
    const ups = h.cmds.filter((c) => c.kind === 'update-spatial');
    assert.ok(ups.length >= 1, 'au moins un update-spatial a été émis');
    for (const c of ups) assert.ok(!Object.prototype.hasOwnProperty.call(c, 'home'), 'update-spatial sans rider');
    // et il atteint quand même la bonne surface : le reducer le résout par `locatePane`/`loc.home`
    assert.strictEqual(locatePane(wsOf(h.model), 'pane:f').home, CTX, 'routé CHEZ MOI sans rider');
  });

  test('omettre `home` est REFUSÉ BRUYAMMENT — les harnais sont en `.mjs`, que tsc ne regarde pas', () => {
    // Sans ce refus, `deps.home` absent rendrait `deps.home !== 'root'` VRAI et poserait
    // `home: undefined` sur la commande : une clé de plus sur un chemin qui doit rester
    // byte-identique à la racine. Le demi-état devient INATTEIGNABLE au lieu d'être rattrapé.
    assert.throws(() => mk(undefined, bootModel().state()), /`home` is required/);
    assert.throws(() => mk('', bootModel().state()), /`home` is required/);
  });
});
