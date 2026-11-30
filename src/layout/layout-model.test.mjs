// src/layout/layout-model.test.mjs — P-LM wave-1 gate for the reactive model (§4 frontière
// model/store + §6 z-order & focus): notify-on-APPLIED-only (once, final state, refused =
// silence + history unwound) · undo/redo wiring through the pure store (state-exact, no
// re-record) · floats z-order (stable ascending sort, topZ, bring-to-front minting maxZ+1,
// already-top null, tie-break by array order) · focus memory (return pile, survivors only,
// closeWithFocusReturn atomic batch whose UNDO restores pane AND focus in one step) ·
// destructuring-safe surface · I-LM3 inertness.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createLayoutModel } from './layout-model.ts';
import {
  applyCommand, migrateFromLegacy, STRUCTURAL, paneScope, DEFAULT_CHART_CELL_ID,
} from './layout-store.ts';

const REC = (type = 'panel') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const floatMint = (paneId, z, type = 'w') => ({
  kind: 'float-pane', paneId, rect: { x: 10, y: 10, w: 100, h: 80 }, z, pinned: false,
  paneRecord: REC(type), index: null, scope: paneScope(paneId),
});
const focus = (paneId) => ({ kind: 'set-focused', paneId, scope: paneScope(paneId) });

const boot = () => {
  let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
  s = applyCommand(s, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL });
  return createLayoutModel(s);
};

describe('layout-model — dispatch & notification (§4 the arrow store→model→render)', () => {
  test('APPLIED dispatch notifies once with the final state; REFUSED is silent and unwinds history', () => {
    const m = boot();
    const seen = [];
    m.subscribe((s) => seen.push(s));
    assert.strictEqual(m.dispatch(floatMint('pane:f', 1)), true);
    assert.strictEqual(seen.length, 1);
    assert.strictEqual(seen[0], m.state(), 'notified with THE reference');
    assert.strictEqual(m.canUndo(), true);
    const before = m.state();
    assert.strictEqual(m.dispatch(floatMint('pane:f', 2)), false, 'mint collision refuses');
    assert.strictEqual(seen.length, 1, 'refused = zero notification');
    assert.strictEqual(m.state(), before, 'zero mutation');
    assert.strictEqual(m.canUndo(), true, 'exactly ONE entry — the refusal touched neither stack');
    assert.strictEqual(m.canRedo(), false, 'and NO phantom ever reaches the redo lane');
    assert.strictEqual(m.undo(), true);
    assert.strictEqual(m.canUndo(), false, 'the stack never drifted from reality');
  });

  test('REVIEW REPRO (HIGH): a refused dispatch never mints a redo phantom nor kills a live redo lane', () => {
    // (a) refusal with NOTHING ever applied: redo must stay empty — the old record-then-unwind
    // path left a phantom whose later redo→undo DESTROYED an innocent pane.
    const m = boot();
    assert.strictEqual(m.dispatch({ kind: 'dock-as-tab', paneId: 'pane:b', toCellId: 'cell:b', index: null, makeActive: true, paneRecord: REC(), scope: STRUCTURAL }), false);
    assert.strictEqual(m.canRedo(), false, 'no phantom');
    assert.strictEqual(m.canUndo(), false);
    assert.strictEqual(m.activeWorkspace().panes['pane:b'].type, 'panel', 'pane:b untouched');
    // (b) refusal AFTER an undo: the live redo lane survives and still lands state-exact.
    m.dispatch(floatMint('pane:f', 1));
    const withFloat = m.state();
    m.undo();
    assert.strictEqual(m.canRedo(), true);
    assert.strictEqual(m.dispatch(floatMint('pane:b', 9)), false, 'refused (id collision)');
    assert.strictEqual(m.canRedo(), true, 'the legitimate redo was NOT wiped by the refusal');
    assert.strictEqual(m.redo(), true);
    assert.deepStrictEqual(m.state(), withFloat, 'redo lands exactly where it should');
    // (c) a soft-refused MOVE (§13bis stale command) returns false — never throws.
    assert.strictEqual(m.dispatch({ kind: 'float-pane', paneId: 'pane:ghost', rect: { x: 0, y: 0, w: 1, h: 1 }, z: 1, pinned: false, paneRecord: null, index: null, scope: paneScope('pane:ghost') }), false);
  });

  test('focus memory: cap (a 40-focus storm keeps the pile bounded and ordered)', () => {
    const m = boot();
    for (let i = 0; i < 40; i++) m.dispatch(floatMint(`pane:s${i}`, i));
    for (let i = 0; i < 40; i++) m.dispatch(m.focusCommand(`pane:s${i}`));
    m.dispatch(m.focusCommand('pane:s5'));            // refocus a capped-out oldie
    assert.strictEqual(m.focusReturnTarget('pane:s5'), 'pane:s39', 'newest survivor first');
    assert.strictEqual(m.focusReturnTarget('pane:s39'), 'pane:s38',
      'self-excluded, falls to the next; the capped pile still holds the deep entries');
  });

  test('focus memory: dedup is LOAD-BEARING — alternating focus never floods the cap (P3)', () => {
    const m = boot();
    m.dispatch(floatMint('pane:a', 1));
    m.dispatch(floatMint('pane:x', 2));
    m.dispatch(m.focusCommand('pane:b'));             // the deep survivor
    for (let i = 0; i < 40; i++) m.dispatch(m.focusCommand(i % 2 === 0 ? 'pane:a' : 'pane:x'));
    // With dedup the pile stays tiny (each refocus RE-POSITIONS its entry); without it, 40
    // alternations flood the 32-cap and EVICT pane:b — this assertion kills that mutant.
    m.dispatch({ kind: 'close-pane', paneId: 'pane:x', scope: paneScope('pane:x') });
    assert.strictEqual(m.focusReturnTarget('pane:a'), 'pane:b',
      'deep survivor still reachable through a 40-refocus storm');
  });

  test('unsubscribe stops delivery; multiple subscribers all see each applied state', () => {
    const m = boot();
    const a = [], b = [];
    const offA = m.subscribe((s) => a.push(s.workspaces.length));
    m.subscribe(() => b.push(1));
    m.dispatch(floatMint('pane:f', 1));
    offA();
    m.dispatch({ kind: 'move-float', paneId: 'pane:f', rect: { x: 1, y: 2, w: 100, h: 80 }, scope: paneScope('pane:f') });
    assert.strictEqual(a.length, 1);
    assert.strictEqual(b.length, 2);
  });
});

describe('layout-model — undo/redo wiring (§13bis per-actor, re-dispatched)', () => {
  test('undo/redo land state-exact and never re-record', () => {
    const m = boot();
    const initial = m.state();
    m.dispatch(floatMint('pane:f', 1));
    m.dispatch({ kind: 'move-float', paneId: 'pane:f', rect: { x: 50, y: 60, w: 100, h: 80 }, scope: paneScope('pane:f') });
    const final = m.state();
    assert.strictEqual(m.undo(), true);
    assert.strictEqual(m.undo(), true);
    assert.deepStrictEqual(m.state(), initial, 'undo-all is exact');
    assert.strictEqual(m.undo(), false, 'empty stack refuses quietly');
    assert.strictEqual(m.redo(), true);
    assert.strictEqual(m.redo(), true);
    assert.deepStrictEqual(m.state(), final, 'redo-all is exact');
    assert.strictEqual(m.canRedo(), false);
    m.undo();
    m.dispatch(focus('pane:b'));
    assert.strictEqual(m.canRedo(), false, 'a fresh recorded dispatch clears the redo lane');
  });

  test('record:false keeps programmatic syncs out of the user history', () => {
    const m = boot();
    m.dispatch(floatMint('pane:f', 1), { record: false });
    assert.strictEqual(m.canUndo(), false);
  });
});

describe('layout-model — z-order (§6 pile of floats)', () => {
  test('floatsByZ sorts ascending, STABLE on ties; topZ tracks the max', () => {
    const m = boot();
    m.dispatch(floatMint('pane:f1', 5));
    m.dispatch(floatMint('pane:f2', 2));
    m.dispatch(floatMint('pane:f3', 5, 'w3'));       // tie with f1 — array order breaks it
    assert.deepStrictEqual(m.floatsByZ().map((f) => f.id), ['pane:f2', 'pane:f1', 'pane:f3']);
    assert.strictEqual(m.topZ(), 5);
  });

  test('bringToFrontCommand mints maxZ+1 at dispatch; already-frontmost (tie-aware) returns null', () => {
    const m = boot();
    m.dispatch(floatMint('pane:f1', 3));
    m.dispatch(floatMint('pane:f2', 7));
    const cmd = m.bringToFrontCommand('pane:f1');
    assert.deepStrictEqual({ kind: cmd.kind, z: cmd.z }, { kind: 'set-float-z', z: 8 });
    m.dispatch(cmd);
    assert.deepStrictEqual(m.floatsByZ().map((f) => f.id), ['pane:f2', 'pane:f1']);
    assert.strictEqual(m.bringToFrontCommand('pane:f1'), null, 'now frontmost');
    assert.strictEqual(m.bringToFrontCommand('pane:b'), null, 'not a float');
    // tie at the top: the LATER array entry wins the tie, so the earlier one is NOT frontmost
    const m2 = boot();
    m2.dispatch(floatMint('pane:a', 4));
    m2.dispatch(floatMint('pane:z', 4));
    assert.notStrictEqual(m2.bringToFrontCommand('pane:a'), null, 'tied-under must still raise');
    assert.strictEqual(m2.bringToFrontCommand('pane:z'), null, 'tie winner is frontmost');
  });
});

describe('layout-model — focus memory (§6 retour de focus)', () => {
  test('focusCommand mints only on change; the return pile remembers survivors newest-first', () => {
    const m = boot();
    m.dispatch(floatMint('pane:f1', 1));
    m.dispatch(floatMint('pane:f2', 2));
    assert.strictEqual(m.focusCommand('nope'), null);
    m.dispatch(m.focusCommand('pane:b'));
    assert.strictEqual(m.focusCommand('pane:b'), null, 'already focused');
    m.dispatch(m.focusCommand('pane:f1'));
    m.dispatch(m.focusCommand('pane:f2'));
    assert.strictEqual(m.focusReturnTarget('pane:f2'), 'pane:f1', 'newest surviving ≠ closing');
    assert.strictEqual(m.focusReturnTarget('pane:f1'), 'pane:b', 'self-excluded: falls to the next survivor');
  });

  test('closeWithFocusReturn: atomic batch — the pane closes, focus returns; UNDO restores both at once', () => {
    const m = boot();
    m.dispatch(floatMint('pane:f1', 1));
    m.dispatch(floatMint('pane:f2', 2));
    m.dispatch(m.focusCommand('pane:f1'));
    m.dispatch(m.focusCommand('pane:f2'));
    const before = m.state();
    const cmd = m.closeWithFocusReturnCommand('pane:f2');
    assert.strictEqual(cmd.kind, 'batch');
    assert.strictEqual(m.dispatch(cmd), true);
    assert.strictEqual(m.activeWorkspace().panes['pane:f2'], undefined, 'closed');
    assert.strictEqual(m.activeWorkspace().focused, 'pane:f1', 'focus returned (§6)');
    assert.strictEqual(m.undo(), true);
    assert.deepStrictEqual(m.state(), before, 'ONE undo restores the pane AND its focus');
  });

  test('REVIEW LOCK (P2): closing a NON-focused pane never steals the live focus', () => {
    const m = boot();
    m.dispatch(floatMint('pane:f1', 1));
    m.dispatch(floatMint('pane:f2', 2));
    m.dispatch(m.focusCommand('pane:b'));            // seed a SURVIVOR into the pile — without
    m.dispatch(m.focusCommand('pane:f1'));           // it, focusReturnTarget('pane:f1') is null
    m.dispatch(m.focusCommand('pane:f2'));           // either way and the guard is not exercised
    assert.strictEqual(m.focusReturnTarget('pane:f1'), 'pane:b', 'fixture is discriminant (P3)');
    const cmd = m.closeWithFocusReturnCommand('pane:f1');   // close f1 in the BACKGROUND
    assert.strictEqual(cmd.commands.length, 1, 'no set-focused leg: the closing pane has no focus to return');
    assert.strictEqual(m.dispatch(cmd), true);
    assert.strictEqual(m.activeWorkspace().focused, 'pane:f2', 'live focus untouched');
  });

  test('seal p10 MED: the focus-return pile filters by SURFACE — a DETACHED pane is never a return target', () => {
    // S4-2 routes set-focused by the pane's home, and a detached pane KEEPS its record on the
    // shared workspace. Filtering on the record made a purely local close reach ACROSS the
    // window boundary: this window's focus went null while the SATELLITE's focused was
    // overwritten — by a command that commits, rebroadcasts and persists. lintLayout stays
    // empty (the state is legal), so the oracle cannot catch it; only this witness can.
    const m = boot();
    m.dispatch(floatMint('pane:gone', 1));
    m.dispatch(floatMint('pane:here', 2));
    m.dispatch(m.focusCommand('pane:here'));         // survivor, deeper in the pile
    m.dispatch(m.focusCommand('pane:gone'));         // the one about to leave the window
    m.dispatch(m.focusCommand('pane:b'));            // the pane we will close (pile = [here, gone])
    const detach = {
      kind: 'detach-pane', paneId: 'pane:gone', toWindow: 'ctx-w1',
      rect: { x: 5, y: 5, w: 100, h: 80 }, z: 1, index: null,
      from: { kind: 'float', rect: { x: 10, y: 10, w: 100, h: 80 }, z: 1, pinned: false },
      scope: STRUCTURAL,
    };
    assert.strictEqual(m.dispatch(detach), true, 'pane:gone now lives in another window');
    const satBefore = m.activeWorkspace().satellites['ctx-w1'];
    assert.strictEqual(m.focusReturnTarget('pane:b'), 'pane:here', 'the detached pane is SKIPPED, the root survivor wins');
    const cmd = m.closeWithFocusReturnCommand('pane:b');
    assert.strictEqual(m.dispatch(cmd), true);
    assert.strictEqual(m.activeWorkspace().focused, 'pane:here', 'the focus returns INSIDE this window');
    assert.deepStrictEqual(m.activeWorkspace().satellites['ctx-w1'], satBefore, 'the other window is untouched, byte for byte');
  });

  test('seal p11: focusCommand ALSO reads the surface — never mint a set-focused for another window\'s pane', () => {
    // The twin of the p10 payment in the same file. A stashed pane stays eligible (home
    // 'root' — the legal state seal p9 graved); a DETACHED one does not.
    const m = boot();
    m.dispatch(floatMint('pane:away', 1));
    assert.notStrictEqual(m.focusCommand('pane:away'), null, 'fixture: focusable while it lives here');
    m.dispatch({
      kind: 'detach-pane', paneId: 'pane:away', toWindow: 'ctx-w1',
      rect: { x: 5, y: 5, w: 100, h: 80 }, z: 1, index: null,
      from: { kind: 'float', rect: { x: 10, y: 10, w: 100, h: 80 }, z: 1, pinned: false },
      scope: STRUCTURAL,
    });
    assert.strictEqual(m.focusCommand('pane:away'), null, 'a pane of ANOTHER window is not focusable from here');
    assert.strictEqual(m.activeWorkspace().satellites['ctx-w1'].focused, null, 'and that window keeps its own focus state');
    assert.strictEqual(m.focusCommand('unknown:pane'), null, 'unknown stays null');
  });

  test('focus memory: the CAP is load-bearing — evicted entries are truly gone (P5)', () => {
    const m = boot();
    m.dispatch(floatMint('pane:deep', 1));
    m.dispatch(m.focusCommand('pane:deep'));         // deep becomes focused (pile still empty)
    for (let i = 0; i < 40; i++) m.dispatch(floatMint(`pane:s${i}`, i + 2));
    // focus(s0) pushes deep as pile[0]; the next 39 pushes bury it past the 32-cap → evicted.
    for (let i = 0; i < 40; i++) m.dispatch(m.focusCommand(`pane:s${i}`));
    for (let i = 0; i < 40; i++) m.dispatch({ kind: 'close-pane', paneId: `pane:s${i}`, scope: paneScope(`pane:s${i}`) });
    // Every entry inside the 32-cap window is now DEAD; pane:deep is ALIVE but was evicted.
    // A pile whose shift() is removed keeps deep forever and resurrects it here — this
    // assert is what kills that mutant (the ONLY test that crosses the cap horizon).
    assert.strictEqual(m.focusReturnTarget('pane:b'), null,
      'bounded pile: evicted means gone — dead window filtered, nothing returns');
  });

  test('the pile skips dead panes and yields null when nothing survives', () => {
    const m = boot();
    m.dispatch(floatMint('pane:f1', 1));
    m.dispatch(m.focusCommand('pane:f1'));
    m.dispatch(m.focusCommand('pane:b'));
    m.dispatch({ kind: 'close-pane', paneId: 'pane:f1', scope: paneScope('pane:f1') });
    assert.strictEqual(m.focusReturnTarget('pane:b'), null, 'f1 is dead, nothing else was ever focused');
    const closeCmd = m.closeWithFocusReturnCommand('pane:b');
    assert.strictEqual(closeCmd.commands.length, 1, 'no set-focused leg when no survivor');
  });
});

describe('layout-model — surface discipline', () => {
  test('destructuring-safe: no method depends on `this`', () => {
    const m = boot();
    const { dispatch, floatsByZ, topZ, bringToFrontCommand, focusReturnTarget, closeWithFocusReturnCommand, undo } = m;
    dispatch(floatMint('pane:f1', 1));
    assert.strictEqual(floatsByZ().length, 1);
    assert.strictEqual(topZ(), 1);
    assert.strictEqual(bringToFrontCommand('pane:f1'), null);
    assert.strictEqual(focusReturnTarget('pane:f1'), null);
    assert.strictEqual(closeWithFocusReturnCommand('pane:f1').kind, 'batch');
    assert.strictEqual(undo(), true);
  });

  test('I-LM3: the model is inert between dispatches (no timers, no rAF — source-level ban)', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const src = readFileSync(fileURLToPath(new URL('./layout-model.ts', import.meta.url)), 'utf8');
    for (const banned of ['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask']) {
      assert.ok(!src.includes(banned), `layout-model must not schedule (${banned})`);
    }
  });
});

// ── S4-4b (T1) : LA PORTE UNIQUE — le modèle rend la SURFACE de sa fenêtre ─────────────────────
// La vue lit `activeWorkspace()` en QUINZE endroits (mesuré : 14 dans chart-boot, 1 dans
// layout-dom). Projeter « dans les dérivations » y laisserait quinze lectures comparer leur clic
// au `focused` RACINE et empiler leurs flottants sur le `topZ` RACINE. Toutes les dérivations du
// modèle sont de la forme `f(activeWorkspace())`, donc elles SUIVENT cette seule substitution —
// sauf `focusReturnTarget` et `focusCommand` qui codaient 'root' en dur (paiements p10/p11) et se
// paramètrent ici. MATRICE : porte · dérivations qui suivent (z DISCRIMINANTS) · focus qui reste
// dans la fenêtre · mémo par référence de WORKSPACE · racine à la MÊME référence.
describe('layout-model — S4-4b : la projection de surface', () => {
  /** racine à 2 cellules + 1 float z=9 ; fenêtre CTX avec 2 floats z=2,3 et son propre focus. */
  const CTX = 'ctx-w1';
  const twoSurfaces = () => {
    let s = migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
    s = applyCommand(s, { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC(), scope: STRUCTURAL });
    s = applyCommand(s, floatMint('pane:rootf', 9));
    for (const [p, z] of [['pane:w1', 2], ['pane:w2', 3]]) {
      s = applyCommand(s, floatMint(p, z));
      const loc = { kind: 'float', rect: { x: 10, y: 10, w: 100, h: 80 }, z, pinned: false };
      s = applyCommand(s, { kind: 'detach-pane', paneId: p, toWindow: CTX, rect: { x: 5, y: 5, w: 90, h: 70 }, z, index: null, from: loc, scope: STRUCTURAL });
    }
    s = applyCommand(s, focus('pane:w2'));
    return s;
  };

  test('LA PORTE : le modèle d\'une fenêtre rend SA surface ; celui de la racine rend la MÊME référence', () => {
    const s = twoSurfaces();
    const root = createLayoutModel(s);
    const win = createLayoutModel(s, CTX);
    assert.strictEqual(root.home, 'root', 'le home est exposé…');
    assert.strictEqual(win.home, CTX, '…et c\'est celui de la fenêtre');
    const entry = s.workspaces.find((w) => w.name === s.activeWorkspace).layout;
    assert.strictEqual(root.activeWorkspace(), entry, 'RACINE : la MÊME RÉFÉRENCE (parité N=1, zéro alloc)');
    assert.deepStrictEqual(win.activeWorkspace().floats.map((f) => f.id), ['pane:w1', 'pane:w2'], 'FENÊTRE : ses propres flottants');
    assert.strictEqual(win.activeWorkspace().splitTree, null, 'et pas d\'arbre : née floats-only');
    assert.strictEqual(win.activeWorkspace().focused, 'pane:w2', 'et son propre focus');
    assert.strictEqual(root.activeWorkspace().focused, null, 'la racine, elle, n\'a pas de focus ici — les deux surfaces sont DISJOINTES');
  });

  test('LES DÉRIVATIONS SUIVENT la porte : topZ, floatsByZ et bring-to-front sont ceux de la FENÊTRE', () => {
    const s = twoSurfaces();
    const root = createLayoutModel(s);
    const win = createLayoutModel(s, CTX);
    // z DISCRIMINANTS (racine 9, fenêtre 2 et 3) : sans ça, lire la mauvaise surface coïnciderait
    assert.strictEqual(root.topZ(), 9, 'la racine empile au-dessus de SON flottant');
    assert.strictEqual(win.topZ(), 3, 'la fenêtre au-dessus des SIENS — un mint qui lirait la racine naîtrait à z=10 dans une fenêtre qui plafonne à 3');
    assert.deepStrictEqual(root.floatsByZ().map((f) => f.id), ['pane:rootf']);
    assert.deepStrictEqual(win.floatsByZ().map((f) => f.id), ['pane:w1', 'pane:w2'], 'ordre de rendu par z ascendant, dans la fenêtre');
    assert.strictEqual(win.bringToFrontCommand('pane:w2'), null, 'déjà au sommet DE SA FENÊTRE');
    assert.strictEqual(win.bringToFrontCommand('pane:w1').z, 4, 'et le bring-to-front minte topZ+1 de la FENÊTRE (10 si la racine était lue)');
  });

  test('LE FOCUS RESTE DANS LA FENÊTRE : returnTarget et focusCommand paramétrés par le home (p10/p11 généralisés)', () => {
    const s = twoSurfaces();
    const win = createLayoutModel(s, CTX);
    // la mémoire de focus de CETTE fenêtre : on lui fait voir deux focus successifs chez elle
    win.dispatch(focus('pane:w1'));
    win.dispatch(focus('pane:w2'));
    assert.strictEqual(win.focusReturnTarget('pane:w2'), 'pane:w1', 'le retour vise un pane DE LA FENÊTRE');
    // ★ LE DISCRIMINANT du paramétrage par `home` (loi p10 généralisée) : le candidat mémorisé
    // PART vers une AUTRE fenêtre. Son RECORD survit (les records sont partagés au workspace),
    // donc un test sur le record le rendrait encore — et le `set-focused` émis écraserait le
    // focus de CETTE autre fenêtre : commande commitée, rediffusée, persistée, à partir d'un
    // geste purement local. Le test de SURFACE le refuse.
    win.dispatch({ kind: 'detach-pane', paneId: 'pane:w1', toWindow: 'ctx-w2', rect: { x: 5, y: 5, w: 90, h: 70 }, z: 1, index: null, from: { kind: 'float', rect: { x: 5, y: 5, w: 90, h: 70 }, z: 2, pinned: false }, scope: STRUCTURAL });
    assert.notStrictEqual(win.state().workspaces[0].layout.panes['pane:w1'], undefined, 'le RECORD de pane:w1 survit (partagé au workspace) — c\'est ce qui piège un test sur le record');
    assert.strictEqual(win.focusReturnTarget('pane:w2'), null, 'mais il vit désormais AILLEURS : plus de cible de retour');
    assert.strictEqual(win.focusCommand('pane:w1'), null, 'et focusCommand le refuse pour la même raison');
    assert.strictEqual(win.focusCommand('pane:rootf'), null, 'un pane RACINE aussi : la frontière vaut dans les deux sens');
    // contrôle positif : il faut un pane de la fenêtre NON focusé (focusCommand rend null sur le
    // focus courant — comportement scellé). On le MINTE chez elle par le rider (B) de S4-4a, ce
    // qui vérifie au passage que le rider et la projection composent.
    assert.strictEqual(win.dispatch({ kind: 'float-pane', paneId: 'pane:w3', rect: { x: 1, y: 1, w: 80, h: 60 }, z: 1, pinned: false, paneRecord: REC(), index: null, home: CTX, scope: paneScope('pane:w3') }), true, 'le mint atterrit dans la fenêtre');
    assert.deepStrictEqual(win.activeWorkspace().floats.map((f) => f.id), ['pane:w2', 'pane:w3'], 'et la projection le VOIT');
    assert.notStrictEqual(win.focusCommand('pane:w3'), null, 'contrôle positif : un pane NON focusé de la fenêtre est focusable');
  });

  test('LE MÉMO : même référence tant que le WORKSPACE ne bouge pas, neuve après un commit', () => {
    const s = twoSurfaces();
    const win = createLayoutModel(s, CTX);
    const a = win.activeWorkspace();
    assert.strictEqual(win.activeWorkspace(), a, 'deux lectures du même état ⇒ UNE allocation (layout-dom lit ~15×/render)');
    win.dispatch(focus('pane:w1'));
    assert.notStrictEqual(win.activeWorkspace(), a, 'un commit swappe la référence du workspace ⇒ projection neuve');
    assert.strictEqual(win.activeWorkspace().focused, 'pane:w1', 'et elle est À JOUR');
    // le mémo est clé par le WORKSPACE, pas par le LayoutState : rename/set-thumb swappent l'un
    // sans l'autre, et une clé sur le LayoutState re-projetterait pour rien.
    const before = win.activeWorkspace();
    win.dispatch({ kind: 'set-thumb', name: win.state().activeWorkspace, thumbRef: 'thumb:x', scope: STRUCTURAL });
    assert.strictEqual(win.activeWorkspace(), before, 'set-thumb ne touche pas le layout ⇒ la projection est RÉUTILISÉE');
  });
});
