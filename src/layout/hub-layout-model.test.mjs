// src/layout/hub-layout-model.test.mjs — P7 ancre (étape 4) : PARITÉ hub-model ≡ modèle local.
// Même script de commandes joué des deux côtés → états BYTE-IDENTIQUES à chaque pas, retours
// de dispatch identiques, undo/redo identiques (même invertCommand, même reducer, mêmes
// dérivations pures partagées). Plus les cas hub-seuls : commit étranger notifié, undo×rebase
// (inverse invalidé = refus visible, entrée consommée), pré-bind inerte.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createHubLayoutModel } from './hub-layout-model.ts';
import { createLayoutModel } from './layout-model.ts';
import { createHubClient } from './hub-client.ts';
import { bootHub } from './hub-core.ts';
import { createMemoryDurableStore, createMemoryLockHost } from './db-writer.ts';
import { migrateFromLegacy, STRUCTURAL, paneScope, DEFAULT_CHART_CELL_ID } from './layout-store.ts';

const initial = () => migrateFromLegacy(null, (z, i) => `uid-${z}-${i}`);
const REC = (type = 'watch') => ({ type, contentRef: `ref:${type}`, linkGroup: null, alwaysSolid: false });
const SPLIT_B = { kind: 'split-with-pane', targetCellId: DEFAULT_CHART_CELL_ID, direction: 'east', newCellId: 'cell:b', paneId: 'pane:b', paneRecord: REC('panel'), scope: STRUCTURAL };
const FLOAT = (id, x = 10, z = 1) => ({ kind: 'float-pane', paneId: id, rect: { x, y: 20, w: 200, h: 150 }, z, pinned: false, paneRecord: REC(), index: null, scope: paneScope(id) });
const MOVE = (id, x) => ({ kind: 'move-float', paneId: id, rect: { x, y: 40, w: 200, h: 150 }, scope: paneScope(id) });
const FOCUS = (id) => ({ kind: 'set-focused', paneId: id, scope: paneScope(id) });
const settle = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (cond, n = 400) => {
  for (let i = 0; i < n; i++) { if (cond()) return; await new Promise((r) => setImmediate(r)); }
  assert.ok(cond(), 'until: condition never held');
};

/** hub-model wired to a REAL booted core over the manual clone-at-post wire. */
const mkHubSide = async (ctxId = 'ctx:a') => {
  const store = createMemoryDurableStore();
  const booted = await bootHub({ store, lockHost: createMemoryLockHost(), initial, buildSeq: 1, buildId: 'b', idle: { schedule: () => () => {} } });
  const hm = createHubLayoutModel(initial);
  const inbox = [];
  const port = { postMessage: (m) => inbox.push(structuredClone(m)) };
  const client = createHubClient({
    ctxId, buildSeq: 1, buildId: 'b', initial,
    onChange: (c) => hm.onClientChange(c),
  });
  hm.bind(client);
  booted.core.attach(port);
  client.connect((msg) => booted.core.receive(port, structuredClone(msg)));
  const deliver = () => { for (const m of inbox.splice(0)) client.handleMessage(m); };
  deliver();                                         // welcome
  return { hm, client, core: booted.core, deliver };
};

describe('hub-layout-model — parité stricte avec le modèle local', () => {
  test('script commun : états byte-identiques à chaque pas, retours identiques, mints identiques', async () => {
    const local = createLayoutModel(initial());
    const { hm, core, deliver } = await mkHubSide();
    const script = [SPLIT_B, FLOAT('pane:f'), MOVE('pane:f', 77), FLOAT('pane:g', 30, 2), FOCUS('pane:b')];
    for (const cmd of script) {
      const rl = local.dispatch(structuredClone(cmd));
      const rh = hm.model.dispatch(structuredClone(cmd));
      assert.strictEqual(rh, rl, `retour dispatch ${cmd.kind}`);
      assert.strictEqual(JSON.stringify(hm.model.state()), JSON.stringify(local.state()), `état après ${cmd.kind}`);
    }
    assert.deepStrictEqual(hm.model.floatsByZ(), local.floatsByZ());
    assert.strictEqual(hm.model.topZ(), local.topZ());
    assert.deepStrictEqual(hm.model.bringToFrontCommand('pane:f'), local.bringToFrontCommand('pane:f'));
    assert.deepStrictEqual(hm.model.focusCommand('pane:g'), local.focusCommand('pane:g'));
    assert.deepStrictEqual(hm.model.closeWithFocusReturnCommand('pane:b'), local.closeWithFocusReturnCommand('pane:b'));
    deliver(); await settle();
    await until(() => core.rev() === script.length);
    assert.strictEqual(JSON.stringify(hm.model.state()), JSON.stringify(core.state()), 'convergé au hub');
  });

  test('undo/redo : parité stricte (mêmes retours, mêmes états) — et refus identique sans historique', async () => {
    const local = createLayoutModel(initial());
    const { hm, deliver } = await mkHubSide();
    for (const cmd of [SPLIT_B, FLOAT('pane:f'), MOVE('pane:f', 99)]) {
      local.dispatch(structuredClone(cmd));
      hm.model.dispatch(structuredClone(cmd));
    }
    const ghost = MOVE('pane:ghost', 5);             // refusé des deux côtés
    assert.strictEqual(hm.model.dispatch(structuredClone(ghost)), local.dispatch(structuredClone(ghost)));
    for (const step of ['undo', 'undo', 'redo', 'undo', 'redo', 'redo']) {
      const rl = local[step]();
      const rh = hm.model[step]();
      assert.strictEqual(rh, rl, `retour ${step}`);
      assert.strictEqual(JSON.stringify(hm.model.state()), JSON.stringify(local.state()), `état après ${step}`);
    }
    assert.strictEqual(hm.model.canUndo(), local.canUndo());
    assert.strictEqual(hm.model.canRedo(), local.canRedo());
    deliver(); await settle();
  });

  test('commit ÉTRANGER : notifié via la porte unique, état convergé (sans analogue local)', async () => {
    const { hm, core, deliver } = await mkHubSide('ctx:a');
    const notif = [];
    hm.model.subscribe((s) => notif.push(s));
    const inboxB = [];
    const portB = { postMessage: (m) => inboxB.push(structuredClone(m)) };
    const clientB = createHubClient({ ctxId: 'ctx:b', buildSeq: 1, buildId: 'b', initial, onChange: () => {} });
    core.attach(portB);
    clientB.connect((msg) => core.receive(portB, structuredClone(msg)));
    for (const m of inboxB.splice(0)) clientB.handleMessage(m);
    clientB.dispatch(FLOAT('pane:etranger'));
    await until(() => core.rev() === 1);
    deliver();                                       // A reçoit le commit étranger
    assert.ok(notif.length >= 1, 'la porte unique a notifié');
    assert.strictEqual(JSON.stringify(hm.model.state()), JSON.stringify(core.state()));
  });

  test('undo × rebase : un inverse invalidé par un close étranger → refus VISIBLE, entrée consommée', async () => {
    const { hm, core, deliver } = await mkHubSide('ctx:a');
    hm.model.dispatch(SPLIT_B);
    hm.model.dispatch(FLOAT('pane:f'));
    hm.model.dispatch(MOVE('pane:f', 77));           // l'inverse au sommet : move-float retour
    deliver(); await settle(); await until(() => core.rev() === 3); deliver();
    // B ferme pane:f structurellement — l'inverse du move devient inapplicable
    const inboxB = [];
    const portB = { postMessage: (m) => inboxB.push(structuredClone(m)) };
    const clientB = createHubClient({ ctxId: 'ctx:b', buildSeq: 1, buildId: 'b', initial, onChange: () => {} });
    core.attach(portB);
    clientB.connect((msg) => core.receive(portB, structuredClone(msg)));
    for (const m of inboxB.splice(0)) clientB.handleMessage(m);
    clientB.dispatch({ kind: 'close-pane', paneId: 'pane:f', scope: paneScope('pane:f') });
    await until(() => core.rev() === 4);
    deliver();                                       // A folde le close étranger (rebase)
    const undoDepthBefore = hm.model.canUndo();
    assert.strictEqual(undoDepthBefore, true);
    assert.strictEqual(hm.model.undo(), false, 'inverse du move — pane disparu → refus visible');
    // entrées consommées (pop-puis-tente, sémantique locale) ; l'inverse du float vise le
    // MÊME pane disparu → refuse aussi ; celui du split reste applicable
    assert.strictEqual(hm.model.undo(), false, 'inverse du float — même pane disparu');
    assert.strictEqual(hm.model.undo(), true, 'le split se défait normalement');
    deliver(); await settle();
    await until(() => JSON.stringify(hm.model.state()) === JSON.stringify(core.state()));
  });

  test('pré-bind : dispatch/undo inertes (false), state = vue offline initiale', () => {
    const hm = createHubLayoutModel(initial);
    assert.strictEqual(hm.model.dispatch(FLOAT('pane:x')), false);
    assert.strictEqual(hm.model.undo(), false);
    assert.strictEqual(JSON.stringify(hm.model.state()), JSON.stringify(initial()));
  });
});
