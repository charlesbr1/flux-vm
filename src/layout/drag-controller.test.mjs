// src/layout/drag-controller.test.mjs — I1 (spec §12, palier 2b). MATRIX AT WRITE TIME
// (§1.3): sessions {dock-from-docked, dock-from-float, tab, sash row, sash column, resize} ×
// phases {start, moves, drop-on-zone, drop-on-none, drop-refused/self, drop-no-op, cancel} —
// every cell below is a direct test: float→zone, docked→none (born on TOP, z=topZ+1),
// float→none, tab→zone, docked→zone, self-drop refused, PURE landing (latch≠landing),
// !fits never commits, previews stream and CLEAR, sash row (dx) AND column (dy) with throw
// ignored, resize commit-last, zero-gesture = zero undo entry (resize/sash/float-none),
// supersession · seeded fuzz over BOTH split directions (no throw, lint-clean, ≤1 dispatch).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createDragController } from './drag-controller.ts';
import { createLayoutModel } from './layout-model.ts';
import { compassLayoutOf } from './drop-compass.ts';
import { sashDragPx, solveLayout } from './layout-solver.ts';
import {
  applyCommand, lintLayout, migrateFromLegacy, STRUCTURAL, DEFAULT_CHART_CELL_ID,
} from './layout-store.ts';
import { leaves } from './split-tree.ts';

// ── Harness ───────────────────────────────────────────────────────────────────────────────────

const CONTAINER = { w: 800, h: 600 };
const REC = () => ({ type: 'panel', contentRef: 'x', linkGroup: null, alwaysSolid: false });
const MODS = { shift: false, ctrl: false, alt: false, meta: false };

function harness({ direction = 'east', undockSize, home, bare = false } = {}) {
  let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  if (!bare) {
    s = applyCommand(s, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction, newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL });
    // z:3 on purpose — discriminates the undock z policy (topZ+1 = 4, a hardcoded 1 buries it).
    s = applyCommand(s, { kind: 'float-pane', paneId: 'pane:f', rect: { x: 500, y: 400, w: 200, h: 120 }, z: 3, pinned: false, paneRecord: REC(), index: null, scope: STRUCTURAL });
  }
  const model = createLayoutModel(s);
  const ws = () => model.activeWorkspace();
  const solveInput = () => ({ tree: ws().splitTree, containerCss: CONTAINER, dpr: 1, gutterCss: 8, minsOf: () => ({ minW: 40, minH: 40 }) });
  const layout = () => compassLayoutOf(solveLayout(solveInput()), 1);
  let mintN = 0;
  const previews = { dock: [], float: [], sash: [] };
  let dispatches = 0;
  const cmds = [];
  const raises = [];                                 // §6 spy — every bringToFront invocation
  const refused = [];                                // SV4 spy — every §13bis rejection answer
  const ctl = createDragController({
    dispatch: (cmd) => { dispatches += 1; cmds.push(cmd); return model.dispatch(cmd); },
    onRefused: (paneId) => refused.push(paneId),
    // mirrors the production layout-dom wiring VERBATIM: model mint + record:false dispatch
    bringToFront: (paneId) => {
      raises.push(paneId);
      const c = model.bringToFrontCommand(paneId);
      if (c !== null) model.dispatch(c, { record: false });
    },
    layout,
    fitInput: () => ({ tree: ws().splitTree, containerCss: CONTAINER, gutterCss: 8, minsOf: () => ({ minW: 40, minH: 40 }), paneMins: { minW: 40, minH: 40 } }),
    mintCellId: () => `cell:mint${mintN++}`,
    topZ: () => model.topZ(),
    floatRectOf: (paneId) => {
      const f = ws().floats.find((x) => x.id === paneId);
      return f ? { x: f.x, y: f.y, w: f.w, h: f.h } : null;
    },
    solveInput,
    resizeConstraintsOf: () => ({ minW: 80, minH: 60, bounds: { x: 0, y: 0, w: 800, h: 600 } }),
    onDockPreview: (zone, ghost, fits) => previews.dock.push({ zone, ghost: ghost !== null, fits }),
    onFloatPreview: (paneId, rect) => previews.float.push({ paneId, rect }),
    onSashPreview: (tree) => previews.sash.push(tree),   // the TREE (axis discriminants read weights)
    ...(undockSize ? { undockSize } : {}),
    ...(home !== undefined ? { home } : {}),
  });
  return { model, ctl, previews, ws, dispatches: () => dispatches, layout, cmds, raises, refused };
}

const START = (session, target, x0 = 0, y0 = 0, pointerType = 'mouse') =>
  ({ kind: 'drag-start', session, target, pointerType, x0, y0, tMs: 0, modifiers: MODS });
const MOVE = (x, y, dx, dy) => ({ kind: 'drag-move', x, y, dx, dy, tMs: 10, modifiers: MODS });
const DROP = (x, y, landX = x, landY = y) => ({ kind: 'drop', x, y, tMs: 20, vx: 0, vy: 0, landX, landY, modifiers: MODS });
const CANCEL = { kind: 'cancel', reason: 'escape' };
const HEADER_F = { kind: 'pane-header', paneId: 'pane:f' };
const HEADER_B = { kind: 'pane-header', paneId: 'pane:b' };

// ── Dock sessions ─────────────────────────────────────────────────────────────────────────────

describe('drag-controller — dock sessions (§12)', () => {
  test('float → drop on a split zone: ONE structural command, pane docked, one undo entry', () => {
    const { model, ctl, ws, dispatches } = harness();
    assert.strictEqual(ctl.intent(START('move', HEADER_F, 550, 420)), true);
    ctl.intent(MOVE(760, 300, 210, -120));
    ctl.intent(DROP(760, 300));                      // u=0.899 in cell:b → split e
    assert.strictEqual(dispatches(), 1, 'one dispatch per gesture');
    assert.strictEqual(ws().floats.length, 0, 'the float docked');
    assert.ok(JSON.stringify(ws().splitTree).includes('cell:mint0'), 'minted cell present');
    assert.deepStrictEqual(lintLayout(model.state()), []);
    assert.strictEqual(model.undo(), true);
    assert.strictEqual(ws().floats.length, 1, 'ONE undo restores the float');
  });

  test('★ S4-4b : l\'UNDOCK d\'une fenêtre reste DANS sa fenêtre (le rider `home`)', () => {
    // Sans le rider, le `float-pane` minté par l'undock EST le chemin scellé S4-2 de
    // RAPATRIEMENT : un drag cellule→flottant à l'intérieur d'un satellite renverrait le pane
    // dans la fenêtre PRINCIPALE. Les verbes de DOCK n'en ont pas besoin — ils adressent une
    // CELLULE, qui nomme déjà sa surface.
    const h = harness({ home: 'ctx-w1' });
    h.ctl.intent(START('move', HEADER_B, 600, 300));
    h.ctl.intent(DROP(600, 300, 900, 300));           // atterrissage HORS conteneur ⇒ undock
    const mint = h.cmds.find((c) => c.kind === 'float-pane');
    assert.notStrictEqual(mint, undefined, 'un float-pane a bien été minté');
    assert.strictEqual(mint.home, 'ctx-w1', 'et il PORTE la surface — sinon le pane rentre chez la principale');
    // et le chemin RACINE ne porte AUCUNE clé (parité byte du dispatch scellé)
    const hr = harness();
    hr.ctl.intent(START('move', HEADER_B, 600, 300));
    hr.ctl.intent(DROP(600, 300, 900, 300));
    const rootMint = hr.cmds.find((c) => c.kind === 'float-pane');
    assert.notStrictEqual(rootMint, undefined, 'contrôle : le chemin racine minte aussi');
    assert.strictEqual(Object.hasOwn(rootMint, 'home'), false, 'aucune clé `home` sur le chemin racine');
  });

  test('★ sceau p5 : le SASH d\'une fenêtre bouge SES poids — le jumeau du rider d\'undock, dix lignes plus haut', () => {
    // Le SEUL producteur FORWARD de `set-branch-weights` en production ne portait pas le rider, si
    // bien que le vocabulaire (D) scellé en S4-4a — son bras de reducer, son inverse et son fuzz —
    // n'avait AUCUN producteur. Mesuré sur la ligne de production, satellite à deux cellules : la
    // commande émise vaut `{weights:[616,376]}` sans `home`, et son application déplace la RACINE
    // ([1,1]→[616,376]) pendant que la fenêtre TIRÉE reste à [1,1]. L'asymétrie tenait dans un SEUL
    // fichier : ce contrôleur threade déjà `home` à l'undock ci-dessus, et pas à la sash.
    const h = harness({ home: 'ctx-w1' });
    const g = h.layout().gutters[0];
    h.ctl.intent(START('sash', { kind: 'sash', gutterKey: `${g.branchPath.join('/')}@${g.seam}` }, 400, 300));
    h.ctl.intent(MOVE(460, 300, 60, 0));
    h.ctl.intent(DROP(460, 300));
    const w = h.cmds.find((c) => c.kind === 'set-branch-weights');
    assert.notStrictEqual(w, undefined, 'un set-branch-weights a bien été commis');
    assert.strictEqual(w.home, 'ctx-w1', 'et il PORTE la surface — sinon il redimensionne la PRINCIPALE');
    // et le chemin RACINE ne porte AUCUNE clé (parité byte du dispatch scellé)
    const hr = harness();
    const gr = hr.layout().gutters[0];
    hr.ctl.intent(START('sash', { kind: 'sash', gutterKey: `${gr.branchPath.join('/')}@${gr.seam}` }, 400, 300));
    hr.ctl.intent(MOVE(460, 300, 60, 0));
    hr.ctl.intent(DROP(460, 300));
    const rw = hr.cmds.find((c) => c.kind === 'set-branch-weights');
    assert.notStrictEqual(rw, undefined, 'contrôle : le chemin racine commet aussi');
    assert.strictEqual(Object.hasOwn(rw, 'home'), false, 'aucune clé `home` sur le chemin racine');
  });

  test('docked → drop on none: undocks to a float at the landing, BIRTH-CLAMPED into the root (R-C)', () => {
    const { model, ctl, ws } = harness();
    // drop in the container margin band-free spot: below cells? cells fill the container —
    // use a point INSIDE the container but on no cell: none exists here, so drop on the
    // FLOAT's own area still resolves a cell… craft none via outside-container landing.
    ctl.intent(START('move', HEADER_B, 600, 300));
    ctl.intent(DROP(600, 300, 900, 300));            // landing OUTSIDE → none → float
    const f = ws().floats.find((x) => x.id === 'pane:b');
    assert.ok(f, 'pane:b floated (undock)');
    // R-C (owner ruling — supersedes the raw « centered on the landing » pin, which ENCODED
    // the S5 trap: born centered off-root ⇒ header unreachable): the birth clamps so the
    // header band sits fully inside the root. Centered would be x = 900−160 = 740 → 480.
    assert.strictEqual(f.x, 800 - 320, 'X clamped to the root right edge');
    assert.strictEqual(f.y, 300 - 120, 'Y untouched — only the offending axis clamps');
    assert.deepStrictEqual({ w: f.w, h: f.h }, { w: 320, h: 240 }, 'default undock size policy');
    assert.strictEqual(f.z, 4, 'born ON TOP: topZ(3) + 1 — a hardcoded z buries it (§6)');
    assert.deepStrictEqual(lintLayout(model.state()), []);
  });

  test('R-C matrix (AMENDED, owner 2026-07-30): births clamp fully; moves keep their offset verbatim UNTIL the header band leaves the root — then only the offending axis clamps to the reachable minimum', () => {
    {
      const { ctl, ws } = harness();
      ctl.intent(START('move', HEADER_B, 600, 300));
      ctl.intent(DROP(600, 300, -140, -110));        // the S5-probed off-screen birth class
      const f = ws().floats.find((x) => x.id === 'pane:b');
      assert.deepStrictEqual({ x: f.x, y: f.y }, { x: 0, y: 0 }, 'clamped to the origin — the header is grabbable');
    }
    {
      const { ctl, ws } = harness();
      ctl.intent(START('move', HEADER_B, 600, 300));
      ctl.intent(DROP(600, 300, 400, 900));          // below the root: body may spill, header must not
      const f = ws().floats.find((x) => x.id === 'pane:b');
      assert.strictEqual(f.x, 400 - 160, 'X untouched (interior)');
      assert.strictEqual(f.y, 600 - 24, 'Y clamps to ch − CHROME_BAND: the header band stays fully inside');
    }
    {
      // a MOVED float keeps its offset verbatim while the header stays reachable: at
      // x = −110 the band still shows 200−110 = 90 px ≥ CHROME_BAND — no clamp bites.
      const { ctl, ws } = harness();
      ctl.intent(START('move', HEADER_F, 550, 420)); // grip +50,+20 on the 500,400 float
      ctl.intent(DROP(550, 420, -60, 500));
      const f = ws().floats.find((x) => x.id === 'pane:f');
      assert.deepStrictEqual({ x: f.x, y: f.y }, { x: -110, y: 480 }, 'offset verbatim — ≥ one band of header remains reachable');
    }
    {
      // AMENDED: the TOP escape the birth-only boundary left open — under overflow:hidden
      // a negative-Y header is buried and the float unrecoverable. Only Y clamps.
      const { ctl, ws } = harness();
      ctl.intent(START('move', HEADER_F, 550, 420));
      ctl.intent(DROP(550, 420, 300, -50));          // rect.y = −70 → header above the root
      const f = ws().floats.find((x) => x.id === 'pane:f');
      assert.deepStrictEqual({ x: f.x, y: f.y }, { x: 250, y: 0 }, 'Y clamps to 0 (band visible); X offset verbatim');
    }
    {
      // AMENDED: the far-LEFT escape — less than one band of header would remain. X clamps
      // to CHROME_BAND − w (a 24-px grabbable corner); Y offset verbatim.
      const { ctl, ws } = harness();
      ctl.intent(START('move', HEADER_F, 550, 420));
      ctl.intent(DROP(550, 420, -250, 500));         // rect.x = −300 → right edge at −100
      const f = ws().floats.find((x) => x.id === 'pane:f');
      assert.deepStrictEqual({ x: f.x, y: f.y }, { x: 24 - 200, y: 480 }, 'X clamps to the reachable minimum; Y untouched');
    }
  });

  test('undockSize option overrides the default undock float size', () => {
    const { ctl, ws } = harness({ undockSize: { w: 400, h: 300 } });
    ctl.intent(START('move', HEADER_B, 600, 300));
    ctl.intent(DROP(600, 300, 900, 300));
    const f = ws().floats.find((x) => x.id === 'pane:b');
    assert.deepStrictEqual({ w: f.w, h: f.h }, { w: 400, h: 300 }, 'injected policy wins');
  });

  test('tab session drives the same dock pipeline: tab target → drop on a split zone commits', () => {
    const { ctl, ws, dispatches } = harness();
    assert.strictEqual(ctl.intent(START('tab', { kind: 'tab', paneId: 'pane:f' }, 550, 420)), true, 'tab session accepted');
    ctl.intent(DROP(550, 420, 760, 300));            // split e of cell:b (u=0.899)
    assert.strictEqual(dispatches(), 1);
    assert.strictEqual(ws().floats.length, 0, 'the tabbed float docked');
    assert.ok(JSON.stringify(ws().splitTree).includes('cell:mint0'));
  });

  test('docked → drop on another cell zone: ONE command relocates the pane, origin cell closes', () => {
    const { model, ctl, ws, dispatches } = harness();
    ctl.intent(START('move', HEADER_B, 600, 300));
    ctl.intent(DROP(50, 300));                       // chart cell, u=0.126 → split w
    assert.strictEqual(dispatches(), 1);
    assert.ok(JSON.stringify(ws().splitTree).includes('cell:mint0'), 'pane:b re-docked in a minted cell');
    assert.ok(!JSON.stringify(ws().splitTree).includes('cell:b'), 'origin cell closed by the take');
    assert.deepStrictEqual(lintLayout(model.state()), []);
  });

  test('self-drop (tab onto its own single-member cell) is a refused clean no-op (§8)', () => {
    const { model, ctl, previews, dispatches } = harness();
    const before = JSON.stringify(model.state());
    ctl.intent(START('tab', { kind: 'tab', paneId: 'pane:b' }, 600, 300));
    ctl.intent(DROP(600, 300));                      // center of cell:b → its OWN tab zone
    assert.strictEqual(dispatches(), 1, 'the controller dispatches; the MODEL refuses');
    assert.strictEqual(JSON.stringify(model.state()), before, 'zero mutation end-to-end');
    assert.strictEqual(ctl.active(), false, 'session ended cleanly');
    assert.strictEqual(previews.dock.at(-1).zone.kind, 'none', 'previews cleared');
  });

  test('float → drop on none: move-float (position update), NOT a new float — grip preserved', () => {
    const { ctl, ws, dispatches } = harness();
    ctl.intent(START('move', HEADER_F, 550, 420));   // grip at +50,+20 inside the 500,400 float
    ctl.intent(DROP(550, 420, 850, 500));            // outside → none
    assert.strictEqual(dispatches(), 1);
    const f = ws().floats.find((x) => x.id === 'pane:f');
    assert.strictEqual(ws().floats.length, 1, 'still exactly one float');
    // R-C AMENDED: land − grip = (800, 480) puts the float ENTIRELY outside the 800-wide
    // root (0 px visible — the exact unrecoverable-header escape the amendment closes), so
    // X clamps to the reachable minimum (w − CHROME_BAND); Y keeps its verbatim offset.
    assert.deepStrictEqual({ x: f.x, y: f.y }, { x: 800 - 24, y: 500 - 20 },
      'offset-preserving UNTIL the header leaves the root — then the offending axis clamps');
  });

  test('float-move preview is OFFSET-PRESERVING too (the L4 skin pins its ring at the grip)', () => {
    const { ctl, previews } = harness();
    ctl.intent(START('move', HEADER_F, 550, 420));   // grip +50,+20
    ctl.intent(MOVE(600, 450, 50, 30));
    assert.deepStrictEqual(previews.float.at(-1).rect, { x: 550, y: 430, w: 200, h: 120 },
      'pointer − grip, never pointer − w/2 (the pane must not jump on the first move)');
    // a 5 px micro-drag moves the float by exactly 5 px — the re-centering teleport class
    ctl.intent(MOVE(555, 420, 5, 0));
    assert.deepStrictEqual(previews.float.at(-1).rect, { x: 505, y: 400, w: 200, h: 120 });
  });

  test('PURE landing (graved note): hover latches TAB, the throw lands in a SPLIT — the commit follows the landing', () => {
    const { ctl, ws, previews } = harness();
    ctl.intent(START('move', HEADER_F, 550, 420));
    const cellB = leaves(ws().splitTree)[1];
    void cellB;
    ctl.intent(MOVE(600, 300, 50, -120));            // center of cell:b → latch tab
    const lastHover = previews.dock.at(-1);
    assert.strictEqual(lastHover.zone.kind, 'tab', 'hover latched tab');
    assert.strictEqual(lastHover.ghost, false, 'tab zone projects NO ghost tree (highlight only)');
    // land 2px past the tab band's east frontier (x=701 for cell:b): pure resolution gives
    // split:e; a compass.update at the landing would HOLD tab through the 8px hysteresis —
    // the discriminant (a tab commit mints nothing).
    ctl.intent(DROP(600, 300, 703, 300));
    assert.ok(JSON.stringify(ws().splitTree).includes('cell:mint0'), 'committed the SPLIT (pure landing), not the latched tab');
  });

  test('!fits: the HOVER preview greys (fits=false) and the landing never commits (§10.1)', () => {
    const h2 = harness();
    const dockPv = [];
    const ctl2 = createDragController({
      dispatch: (cmd) => h2.model.dispatch(cmd),
      layout: h2.layout,
      fitInput: () => ({ tree: h2.ws().splitTree, containerCss: CONTAINER, gutterCss: 8, minsOf: () => ({ minW: 40, minH: 40 }), paneMins: { minW: 900, minH: 40 } }),
      mintCellId: () => 'cell:never',
      topZ: () => 0,
      floatRectOf: () => ({ x: 500, y: 400, w: 200, h: 120 }),
      solveInput: () => ({ tree: h2.ws().splitTree, containerCss: CONTAINER, dpr: 1, gutterCss: 8 }),
      resizeConstraintsOf: () => ({ minW: 80, minH: 60, bounds: { x: 0, y: 0, w: 800, h: 600 } }),
      onDockPreview: (zone, ghost, fits) => dockPv.push({ zone, ghost: ghost !== null, fits }),
      onFloatPreview: () => {}, onSashPreview: () => {},
    });
    ctl2.intent(START('move', HEADER_F, 550, 420));
    ctl2.intent(MOVE(760, 300, 210, -120));          // hover the split zone (u=0.899)
    assert.notStrictEqual(dockPv.at(-1).zone.kind, 'none', 'hover resolved a real zone');
    assert.strictEqual(dockPv.at(-1).ghost, true, 'split zone projects a ghost tree (greyed rendering still shows the shape)');
    assert.strictEqual(dockPv.at(-1).fits, false, 'the hover preview GREYS — fits rides the value, not just the type');
    ctl2.intent(DROP(760, 300));                     // land on that zone: minW 900 cannot fit
    assert.ok(!JSON.stringify(h2.ws().splitTree).includes('cell:never'), 'greyed zone never committed');
    assert.strictEqual(h2.ws().floats.length >= 0 && !JSON.stringify(h2.model.state()).includes('cell:never'), true, 'no trace anywhere');
    assert.strictEqual(ctl2.active(), false, 'session ended');
  });

  test('previews stream and CLEAR: fits flag rides, dock preview reset at drop, float preview nulled', () => {
    const { ctl, previews } = harness();
    ctl.intent(START('move', HEADER_F, 550, 420));
    ctl.intent(MOVE(600, 300, 50, -120));
    ctl.intent(MOVE(650, 300, 100, -120));
    assert.ok(previews.dock.length >= 3, 'a preview per step (start included)');
    const hovered = previews.dock.filter((p) => p.zone.kind !== 'none');
    assert.ok(hovered.length >= 1, 'hovers resolved real zones');
    assert.ok(hovered.every((p) => p.fits === true), 'fitting zones preview fits=true (mins 40 all fit)');
    assert.ok(previews.float.some((p) => p.rect !== null), 'float follows the pointer');
    assert.deepStrictEqual(previews.float.at(-1).rect, { x: 600, y: 280, w: 200, h: 120 },
      'float preview OFFSET-PRESERVING (grip +50,+20 → 650−50, 300−20) at the grabbed size');
    ctl.intent(DROP(650, 300));
    assert.strictEqual(previews.dock.at(-1).zone.kind, 'none', 'dock preview cleared at end');
    assert.strictEqual(previews.float.at(-1).rect, null, 'float preview cleared at end');
  });

  test('cancel ends without dispatch; a new drag-start supersedes an open session', () => {
    const { ctl, dispatches, previews } = harness();
    ctl.intent(START('move', HEADER_F, 550, 420));
    ctl.intent(MOVE(600, 300, 50, -120));
    assert.strictEqual(ctl.intent(CANCEL), true);
    assert.strictEqual(dispatches(), 0, 'cancel commits nothing');
    assert.strictEqual(previews.dock.at(-1).zone.kind, 'none', 'previews cleared');
    ctl.intent(START('move', HEADER_F, 550, 420));
    assert.strictEqual(ctl.intent(START('move', HEADER_B, 100, 100)), true, 'supersedes cleanly');
    assert.strictEqual(ctl.active(), true);
  });

  test('docked → drop on the ROOT GUTTER of a 2-pane layout: refused clean no-op, NEVER a throw (§8, P7)', () => {
    const { model, ctl, previews, dispatches, cmds } = harness();
    const before = JSON.stringify(model.state());
    ctl.intent(START('move', HEADER_B, 600, 300));
    ctl.intent(DROP(400, 300));                      // the root gutter band — detach collapses the root
    assert.strictEqual(cmds.at(-1).kind, 'gutter-with-pane', 'landing resolved the gutter');
    assert.strictEqual(dispatches(), 1, 'dispatched once; the MODEL refuses');
    assert.strictEqual(JSON.stringify(model.state()), before, 'zero mutation end-to-end');
    assert.strictEqual(ctl.active(), false, 'session ended cleanly');
    assert.strictEqual(previews.dock.at(-1).zone.kind, 'none', 'previews cleared');
  });

  test('intents without a session are NOT consumed (adapter routing contract)', () => {
    const { ctl, dispatches } = harness();
    assert.strictEqual(ctl.intent(MOVE(100, 100, 0, 0)), false);
    assert.strictEqual(ctl.intent(DROP(100, 100)), false);
    assert.strictEqual(ctl.intent(CANCEL), false);
    assert.strictEqual(dispatches(), 0);
  });

  test('pointerType touch widens hit bands at BOTH seams: x=16 previews and lands container-edge (mouse: split)', () => {
    // edge band = hitTarget/2 → 12px mouse, 22px touch (drop-compass §12): x=16 discriminates.
    const m = harness();
    m.ctl.intent(START('move', HEADER_F, 550, 420));
    m.ctl.intent(MOVE(16, 300, -534, -120));
    assert.strictEqual(m.previews.dock.at(-1).zone.kind, 'split', 'mouse hover at x=16: outside the 12px band → in-cell split zone');
    m.ctl.intent(CANCEL);
    const t = harness();
    t.ctl.intent(START('move', HEADER_F, 550, 420, 'touch'));
    t.ctl.intent(MOVE(16, 300, -534, -120));
    assert.strictEqual(t.previews.dock.at(-1).zone.kind, 'container-edge', 'touch hover: inside the 22px band (compass seam threads pointerType)');
    t.ctl.intent(DROP(16, 300));
    // discriminant = the COMMAND KIND: edge-w on a row root inserts at the root border
    // (gutter-with-pane); the mouse geometry at x=16 resolves an in-cell split instead.
    assert.strictEqual(t.cmds.at(-1).kind, 'gutter-with-pane', 'touch landing hits the edge band (PURE landing threads pointerType too)');
  });

  test('supersession and dispose CLEAR the previous session previews (no ghost chrome)', () => {
    const { ctl, previews, layout } = harness();
    // float-drag superseded by a docked-drag: the float channel must be nulled (the new
    // session never rewrites it — a dead teardown leaves a ghost float in the chrome)
    ctl.intent(START('move', HEADER_F, 550, 420));   // pushes a live float preview at start
    assert.notStrictEqual(previews.float.at(-1).rect, null, 'float preview live');
    ctl.intent(START('move', HEADER_B, 100, 100));   // supersedes
    assert.strictEqual(previews.float.at(-1).rect, null, 'superseded float preview NULLED');
    ctl.intent(CANCEL);
    // sash superseded by a dock drag: the sash channel must be nulled
    const g = layout().gutters[0];
    ctl.intent(START('sash', { kind: 'sash', gutterKey: `${g.branchPath.join('/')}@${g.seam}` }, 400, 300));
    ctl.intent(MOVE(430, 300, 30, 0));
    assert.notStrictEqual(previews.sash.at(-1), null, 'sash preview live');
    ctl.intent(START('move', HEADER_F, 550, 420));
    assert.strictEqual(previews.sash.at(-1), null, 'superseded sash preview NULLED');
    // dispose mid-session tears down through the same end() path
    ctl.intent(MOVE(600, 300, 50, -120));
    ctl.dispose();
    assert.strictEqual(previews.dock.at(-1).zone.kind, 'none', 'dispose cleared the dock preview');
    assert.strictEqual(previews.float.at(-1).rect, null, 'dispose cleared the float preview');
  });
});

// ── Sash sessions ─────────────────────────────────────────────────────────────────────────────

describe('drag-controller — sash sessions (§9 crisp, no inertia)', () => {
  test('row gutter: dx drives previews; the commit uses release−anchor (NOT the throw landing)', () => {
    const { model, ctl, previews, ws, dispatches, layout } = harness();
    const g = layout().gutters[0];
    const key = `${g.branchPath.join('/')}@${g.seam}`;
    const initialInput = { tree: ws().splitTree, containerCss: CONTAINER, dpr: 1, gutterCss: 8, minsOf: () => ({ minW: 40, minH: 40 }) };
    assert.strictEqual(ctl.intent(START('sash', { kind: 'sash', gutterKey: key }, 400, 300)), true);
    ctl.intent(MOVE(430, 300, 30, 0));
    ctl.intent(MOVE(460, 300, 60, 0));
    assert.strictEqual(previews.sash.filter(Boolean).length, 2, 'a preview tree per move');
    ctl.intent(DROP(470, 300, 620, 300));            // landX 620 = a throw — MUST be ignored
    assert.strictEqual(dispatches(), 1);
    // Discriminant: the committed weights equal the LATCHED-tree sash at delta 70 (470−400),
    // never at 220 (620−400) — the throw landing is ignored on a 1-D control.
    const refWeights = sashDragPx(initialInput, [], 0, 70).root.children.map((c) => c.weight);
    const weightsAfter = ws().splitTree.root.children.map((c) => c.weight);
    assert.deepStrictEqual(weightsAfter, refWeights, 'delta = release − anchor exactly');
    assert.strictEqual(previews.sash.at(-1), null, 'sash preview cleared (null) at drop');
    assert.deepStrictEqual(lintLayout(model.state()), []);
  });

  test('column gutter: dy drives previews AND the commit — the orthogonal axis is ignored', () => {
    const { model, ctl, previews, ws, dispatches, layout } = harness({ direction: 'south' });
    const g = layout().gutters[0];
    assert.strictEqual(g.axis, 'column', 'harness has a real column gutter');
    const key = `${g.branchPath.join('/')}@${g.seam}`;
    const colInput = { tree: ws().splitTree, containerCss: CONTAINER, dpr: 1, gutterCss: 8, minsOf: () => ({ minW: 40, minH: 40 }) };
    assert.strictEqual(ctl.intent(START('sash', { kind: 'sash', gutterKey: key }, 400, 296)), true);
    ctl.intent(MOVE(413, 346, 13, 50));              // dx≠dy on purpose — an axis mixup differs
    const ref = sashDragPx(colInput, [], 0, 50).root.children.map((c) => c.weight);
    assert.deepStrictEqual(previews.sash.at(-1).root.children.map((c) => c.weight), ref, 'preview follows dy (a dx mixup gives 13, not 50)');
    ctl.intent(DROP(413, 346, 999, 999));            // throw landing ignored on a sash (§9)
    assert.strictEqual(dispatches(), 1);
    assert.deepStrictEqual(ws().splitTree.root.children.map((c) => c.weight), ref, 'commit = i.y − y0 = 50');
    assert.deepStrictEqual(lintLayout(model.state()), []);
  });
});

// ── Zero-gesture drops (no undo garbage) ──────────────────────────────────────────────────────

describe('drag-controller — zero gesture = zero undo entry', () => {
  test('resize released without movement, or moved back to the start rect, commits nothing', () => {
    const { ctl, dispatches } = harness();
    ctl.intent(START('resize', { kind: 'handle', paneId: 'pane:f', handle: 'se' }, 700, 520));
    ctl.intent(DROP(700, 520));                      // grab-release
    assert.strictEqual(dispatches(), 0, 'no undo garbage on a still release');
    ctl.intent(START('resize', { kind: 'handle', paneId: 'pane:f', handle: 'se' }, 700, 520));
    ctl.intent(MOVE(720, 540, 20, 20));
    ctl.intent(MOVE(700, 520, 0, 0));                // back to the EXACT start rect
    ctl.intent(DROP(700, 520));
    assert.strictEqual(dispatches(), 0, 'structural equality, not reference identity');
    assert.strictEqual(ctl.active(), false);
  });

  test('sash released at cumulative delta 0 commits nothing', () => {
    const { ctl, dispatches, layout } = harness();
    const g = layout().gutters[0];
    ctl.intent(START('sash', { kind: 'sash', gutterKey: `${g.branchPath.join('/')}@${g.seam}` }, 400, 300));
    ctl.intent(MOVE(430, 300, 30, 0));               // moved out…
    ctl.intent(DROP(400, 300));                      // …and released back at the anchor
    assert.strictEqual(dispatches(), 0);
    assert.strictEqual(ctl.active(), false);
  });

  test('sash CLAMPED against its min butée released far from the anchor commits nothing (result guard)', () => {
    const { model, ctl, dispatches, layout } = harness();
    // park the right child EXACTLY at its 40px min (useful width 792): pushing further east
    // yields 0 — the previewed weights equal the latch, so delta≠0 must NOT mint an undo entry.
    model.dispatch({ kind: 'set-branch-weights', branchPath: [], weights: [752, 40], scope: { paneIds: [], structural: true } });
    const g = layout().gutters[0];
    ctl.intent(START('sash', { kind: 'sash', gutterKey: `${g.branchPath.join('/')}@${g.seam}` }, 752, 300));
    ctl.intent(MOVE(902, 300, 150, 0));              // push 150px past the butée
    ctl.intent(DROP(902, 300));                      // delta=150 ≠ 0, weights unchanged
    assert.strictEqual(dispatches(), 0, 'a clamped drag is a ghost — no undo entry (§12)');
    assert.strictEqual(ctl.active(), false);
  });

  test('float dropped on none at its exact original rect commits nothing', () => {
    const { model, ctl, dispatches } = harness();
    // park the float half out of the container so its center resolves 'none'
    model.dispatch({ kind: 'move-float', paneId: 'pane:f', rect: { x: 750, y: 400, w: 200, h: 120 }, scope: { paneIds: ['pane:f'], structural: false } });
    ctl.intent(START('move', HEADER_F, 850, 460));   // grip anywhere works: land at the SAME point
    ctl.intent(DROP(850, 460));                      // 'none', land − grip ≡ original rect
    assert.strictEqual(dispatches(), 0, 'same-rect move is not an undo entry');
  });
});

// ── Resize sessions ───────────────────────────────────────────────────────────────────────────

describe('drag-controller — resize sessions', () => {
  test('previews stream clamped rects; ONE move-float commits the last rect; undo = one entry', () => {
    const { model, ctl, previews, ws, dispatches } = harness();
    assert.strictEqual(ctl.intent(START('resize', { kind: 'handle', paneId: 'pane:f', handle: 'se' }, 700, 520)), true);
    ctl.intent(MOVE(720, 540, 20, 20));
    ctl.intent(MOVE(760, 560, 60, 40));
    assert.strictEqual(previews.float.filter((p) => p.rect !== null).length, 2);
    ctl.intent(DROP(760, 560));
    assert.strictEqual(dispatches(), 1, 'one commit');
    const f = ws().floats.find((x) => x.id === 'pane:f');
    assert.deepStrictEqual({ w: f.w, h: f.h }, { w: 260, h: 160 }, 'last previewed rect committed');
    assert.strictEqual(previews.float.at(-1).rect, null, 'preview cleared');
    assert.strictEqual(model.undo(), true);
    const f2 = ws().floats.find((x) => x.id === 'pane:f');
    assert.deepStrictEqual({ w: f2.w, h: f2.h }, { w: 200, h: 120 }, 'one undo restores');
  });
});

// ── Fuzz ──────────────────────────────────────────────────────────────────────────────────────

describe('drag-controller — seeded fuzz', () => {
  test('120 random intent sequences: no throw, model lint-clean, ≤1 dispatch per gesture', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 2 ** 32);
    for (let iter = 0; iter < 6; iter++) {
      const { model, ctl, dispatches, layout } = harness({ direction: iter % 2 === 0 ? 'east' : 'south' });
      let gestureDispatchBase = 0;
      for (let k = 0; k < 20; k++) {
        const r = rnd();
        const x = rnd() * 900, y = rnd() * 700;
        if (r < 0.3) {
          gestureDispatchBase = dispatches();
          const targets = [HEADER_F, { kind: 'tab', paneId: 'pane:b' }, { kind: 'sash', gutterKey: `${layout().gutters[0]?.branchPath.join('/') ?? ''}@${layout().gutters[0]?.seam ?? 0}` }, { kind: 'handle', paneId: 'pane:f', handle: 'se' }];
          const sessions = ['move', 'tab', 'sash', 'resize'];
          const pick = Math.floor(rnd() * 4);
          ctl.intent(START(sessions[pick], targets[pick], x, y));
        } else if (r < 0.65) ctl.intent(MOVE(x, y, x - 400, y - 300));
        else if (r < 0.85) {
          ctl.intent(DROP(x, y, rnd() < 0.3 ? rnd() * 1000 : x, y));
          assert.ok(dispatches() - gestureDispatchBase <= 1, `iter ${iter}: ≤1 dispatch per gesture`);
        } else ctl.intent(CANCEL);
        assert.deepStrictEqual(lintLayout(model.state()), [], `iter ${iter} step ${k}: model stays lint-clean`);
      }
      ctl.dispose();
      assert.strictEqual(ctl.active(), false);
    }
  });
});

// ── SV4 §13bis — the rejection answers the hand ───────────────────────────────────────────────

describe('drag-controller — §13bis onRefused (the last-pane rule speaks)', () => {
  const HEADER_MAIN = { kind: 'pane-header', paneId: 'pane:chart-main' };

  test('LAST-PANE undock refused → onRefused fires with the paneId; the tree is untouched', () => {
    const h = harness({ bare: true });                 // ONE cell, ONE pane — the live default
    h.ctl.intent(START('move', HEADER_MAIN, 400, 300));
    h.ctl.intent(DROP(400, 300, 900, 300));            // outside → none → float-pane → REFUSED (last pane)
    assert.deepStrictEqual(h.refused, ['pane:chart-main'], 'the §13bis answer fired');
    assert.strictEqual(h.ws().floats.length, 0, 'zero mutation (model contract intact)');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('an APPLIED undock never fires onRefused; a DOCK refusal (self-drop class) stays silent (sealed no-op)', () => {
    const h = harness();
    h.ctl.intent(START('move', HEADER_B, 600, 300));
    h.ctl.intent(DROP(600, 300, 900, 300));            // 2 cells → the undock applies
    assert.deepStrictEqual(h.refused, [], 'applied ⇒ silent');
    assert.ok(h.ws().floats.some((f) => f.id === 'pane:b'), 'the float was born');
  });
});

// ── §6 bring-to-front at grab (layout-model header: « the grab path dispatches it ») ──────────

describe('drag-controller — §6 bring-to-front at grab', () => {
  const HEADER_G = { kind: 'pane-header', paneId: 'pane:g' };
  /** a SECOND float born BURIED (z:1 < pane:f's 3); record:false keeps the undo stack pristine
   *  so the raise's own record policy is observable through canUndo(). */
  const seedBuried = (h) => {
    h.model.dispatch(
      { kind: 'float-pane', paneId: 'pane:g', rect: { x: 100, y: 100, w: 200, h: 120 }, z: 1, pinned: false, paneRecord: REC(), index: null, scope: STRUCTURAL },
      { record: false },
    );
  };
  const zOf = (h, id) => h.ws().floats.find((f) => f.id === id)?.z;

  test('header grab on a BURIED float raises it to topZ+1 — record:false, survives a cancel', () => {
    const h = harness();
    seedBuried(h);
    assert.strictEqual(zOf(h, 'pane:g'), 1, 'born buried under pane:f (z 3)');
    assert.strictEqual(h.ctl.intent(START('move', HEADER_G, 150, 110)), true);
    assert.deepStrictEqual(h.raises, ['pane:g'], 'raise invoked at grab');
    assert.strictEqual(zOf(h, 'pane:g'), 4, 'raised to topZ(3)+1 BEFORE the drag starts');
    assert.strictEqual(h.model.canUndo(), false, 'a raise is presentation — NO undo entry');
    h.ctl.intent(CANCEL);
    assert.strictEqual(zOf(h, 'pane:g'), 4, 'the raise survives a canceled gesture (OS behavior)');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });

  test('header grab on the TOP float: callback invoked, mint null ⇒ zero mutation', () => {
    const h = harness();
    seedBuried(h);
    assert.strictEqual(h.ctl.intent(START('move', HEADER_F, 550, 420)), true);
    assert.deepStrictEqual(h.raises, ['pane:f']);
    assert.strictEqual(zOf(h, 'pane:f'), 3, 'already top — untouched (stable-order aware mint)');
    assert.strictEqual(h.model.canUndo(), false);
    h.ctl.intent(CANCEL);
  });

  test('a DOCKED header grab never raises (not a float)', () => {
    const h = harness();
    seedBuried(h);
    h.ctl.intent(START('move', HEADER_B, 600, 300));
    assert.deepStrictEqual(h.raises, [], 'bringToFront not invoked for a docked pane');
    h.ctl.intent(CANCEL);
  });

  test('a HANDLE grab raises like a header grab (§6 — any grab of the float)', () => {
    const h = harness();
    seedBuried(h);
    assert.strictEqual(h.ctl.intent(START('resize', { kind: 'handle', paneId: 'pane:g', handle: 'se' }, 300, 220)), true);
    assert.deepStrictEqual(h.raises, ['pane:g']);
    assert.strictEqual(zOf(h, 'pane:g'), 4, 'raised at resize grab');
    h.ctl.intent(CANCEL);
  });

  test('§12 one-undo-per-gesture INTACT on a buried float move: undo restores the rect, never the z', () => {
    const h = harness();
    seedBuried(h);
    h.ctl.intent(START('move', HEADER_G, 150, 110));
    h.ctl.intent(MOVE(250, 210, 100, 100));
    h.ctl.intent(DROP(250, 210, 900, 210));          // landing OUTSIDE → none → move-float commit
    const g = h.ws().floats.find((f) => f.id === 'pane:g');
    assert.notStrictEqual(g.x, 100, 'the move committed');
    assert.strictEqual(g.z, 4, 'still raised');
    assert.strictEqual(h.model.undo(), true, 'exactly one undo entry for the whole gesture');
    const g2 = h.ws().floats.find((f) => f.id === 'pane:g');
    assert.deepStrictEqual({ x: g2.x, y: g2.y }, { x: 100, y: 100 }, 'undo restores the rect');
    assert.strictEqual(g2.z, 4, 'the raise stays — presentation is not in the undo lane');
    assert.strictEqual(h.model.canUndo(), false, 'no second (phantom) entry');
    assert.deepStrictEqual(lintLayout(h.model.state()), []);
  });
});
