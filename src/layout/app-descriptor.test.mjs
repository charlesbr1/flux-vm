// src/layout/app-descriptor.test.mjs — F5 · the FOUR-GRAIN app test suite (flux-app-plane §2
// L106-112 — “0 new sort, 0 new firewall, 0 new mechanism”), run against a REAL sample app
// (bounded level editor: slotmap doc collection + doc/ui partition + correlation epochs):
//   (i)   STEP    — update(m,msg) == {model,cmds} deep-equal; cmds are INERT data ⇒ NO mock.
//   (ii)  TRACE   — fold(init,[msg]) == m over LITERAL msg lists; the journal IS the mock
//                   (host completions are verbatim fixtures — incl. the stale-epoch law).
//   (iii) VIEW    — view(m) == UiTree literal + it mounts through the real reconciler.
//   (iv)  PROPERTY— a seeded bounded [msg] generator; pure Model invariants asserted on EVERY
//                   intermediate model; a counterexample SHRINKS (remove-one bisection) to a
//                   minimal reproducible trace-golden before failing.
// Plus the fold-harness edge gates: empty trace, onModel indexing, cmd inertness, determinism.
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { foldApp, stepApp, NO_SUB, CMD_KINDS, SUB_KINDS } from './app-descriptor.ts';
import { emptySlotmap, slotmapAdd, slotmapRemove, slotmapGet, slotmapMask } from './slotmap.ts';
import { h } from './vnode.ts';
import { reconcile, applyOps, createApplyState } from './reconciler.ts';
import { createReferenceHost } from './reference-host.ts';

// ── The sample app: a bounded level editor (N=4) ─────────────────────────────────────────────
// Msg: Add(price) | Remove(h) | Select(h) | Save | Saved(epoch, ok)   — plain data, closed.
// Model: { doc: { levels: Slotmap<Level> }, ui: { sel, epoch, saveState } } — doc/ui partition:
// selection + in-flight epoch NEVER belong to the business state an undo would version.

const N = 4;
// module-stable completion ctor — carried BY the Cmd (deep-equal by reference in grain (i))
const Saved = (epoch, ok) => ({ t: 'saved', epoch, ok });

const LevelEditor = {
  id: 'level-editor',
  capabilities: ['storage:own', 'ui:contribute:panels'],
  init: () => ({
    doc: { levels: emptySlotmap(N) },
    ui: { sel: null, epoch: 0, saveState: 'idle' },
  }),
  update(m, msg) {
    switch (msg.t) {
      case 'add': {
        const r = slotmapAdd(m.doc.levels, (gen) => ({ price: msg.price, gen }));
        if (r === null) return { model: m, cmds: [{ kind: 'host-effect', name: 'sfx', payload: 'reject' }] };
        return { model: { ...m, doc: { levels: r.map }, ui: { ...m.ui, sel: r.handle } }, cmds: [] };
      }
      case 'remove': {
        const levels = slotmapRemove(m.doc.levels, msg.h);
        if (levels === m.doc.levels) return { model: m, cmds: [] };            // stale handle: total no-op
        const sel = m.ui.sel && m.ui.sel.slot === msg.h.slot && m.ui.sel.gen === msg.h.gen ? null : m.ui.sel;
        return { model: { ...m, doc: { levels }, ui: { ...m.ui, sel } }, cmds: [] };
      }
      case 'select': {
        const sel = slotmapGet(m.doc.levels, msg.h) !== null ? msg.h : null;   // stale select = deselect
        return { model: { ...m, ui: { ...m.ui, sel } }, cmds: [] };
      }
      case 'save': {
        const epoch = m.ui.epoch + 1;
        return {
          model: { ...m, ui: { ...m.ui, epoch, saveState: 'saving' } },
          cmds: [{
            kind: 'persist-save', key: 'levels',
            payload: slotmapMask(m.doc.levels).map((e) => (e === null ? null : e.price)),
            epoch, done: Saved,
          }],
        };
      }
      case 'saved': {
        if (msg.epoch !== m.ui.epoch) return { model: m, cmds: [] };           // STALE completion — ignored (§2 correlation)
        return { model: { ...m, ui: { ...m.ui, saveState: msg.ok ? 'saved' : 'failed' } }, cmds: [] };
      }
      default: return { model: m, cmds: [] };                                  // TOTAL (unknown msg = no-op)
    }
  },
  view(m) {
    const rows = [];
    m.doc.levels.slots.forEach((e, slot) => {
      if (e === null) return;
      const selected = m.ui.sel !== null && m.ui.sel.slot === slot && m.ui.sel.gen === e.gen;
      rows.push(h('div', { key: `lv-${slot}-${e.gen}`, attrs: { class: selected ? 'level selected' : 'level', 'data-price': e.price } }, String(e.price)));
    });
    return h('div', { attrs: { class: 'level-editor', 'data-save': m.ui.saveState } }, rows);
  },
  subs: (m) => [m.ui.saveState === 'saving' ? { kind: 'tick', everyMs: 500, make: (t) => ({ t: 'tickwhile', now: t }) } : NO_SUB],
  contributes: [{ slot: 'right.panel', kind: 'panels' }],
};

// ── grain (i): STEP — the {model, cmds} record deep-equals; cmds asserted WITHOUT any mock ──

describe('F5 — grain (i): step', () => {
  test('save: exact named record {model, cmds} — the persist-save descriptor IS the assertion', () => {
    const { model: m1 } = stepApp(LevelEditor, LevelEditor.init(), { t: 'add', price: 100 });
    const r = stepApp(LevelEditor, m1, { t: 'save' });
    assert.deepStrictEqual(r, {
      model: { ...m1, ui: { ...m1.ui, epoch: 1, saveState: 'saving' } },
      cmds: [{ kind: 'persist-save', key: 'levels', payload: [100, null, null, null], epoch: 1, done: Saved }],
    });
    assert.strictEqual(r.cmds[0].done, Saved, 'the carried completion ctor is the module-stable reference');
  });

  test('add on a FULL map: the model comes back by REFERENCE (pure no-op) + the reject effect', () => {
    let m = LevelEditor.init();
    for (const p of [1, 2, 3, 4]) m = stepApp(LevelEditor, m, { t: 'add', price: p }).model;
    const r = stepApp(LevelEditor, m, { t: 'add', price: 5 });
    assert.strictEqual(r.model, m, 'overflow leaves the model untouched — same reference');
    assert.deepStrictEqual(r.cmds, [{ kind: 'host-effect', name: 'sfx', payload: 'reject' }]);
  });

  test('remove with a STALE handle: total no-op, same model reference, zero cmds', () => {
    const m0 = LevelEditor.init();
    const { model: m1 } = stepApp(LevelEditor, m0, { t: 'add', price: 9 });
    const r = stepApp(LevelEditor, m1, { t: 'remove', h: { slot: 3, gen: 7 } });
    assert.strictEqual(r.model, m1);
    assert.deepStrictEqual(r.cmds, []);
  });

  test('update is REFERENTIALLY transparent: same (model, msg) twice ⇒ deep-equal results', () => {
    const m = stepApp(LevelEditor, LevelEditor.init(), { t: 'add', price: 5 }).model;
    assert.deepStrictEqual(stepApp(LevelEditor, m, { t: 'save' }), stepApp(LevelEditor, m, { t: 'save' }));
  });
});

// ── grain (ii): TRACE — fold(init, [msg]) over literal journals ─────────────────────────────

describe('F5 — grain (ii): trace', () => {
  test('a literal [msg] journal folds to the expected model — the trace IS the mock', () => {
    const { model, cmdLog } = foldApp(LevelEditor, {}, [
      { t: 'add', price: 100 },
      { t: 'add', price: 200 },
      { t: 'remove', h: { slot: 0, gen: 0 } },
      { t: 'save' },
      { t: 'saved', epoch: 1, ok: true },        // the host completion, replayed VERBATIM
    ]);
    assert.deepStrictEqual(model.doc.levels.slots.map((e) => e && e.price), [null, 200, null, null]);
    assert.strictEqual(model.doc.levels.count, 1);
    assert.deepStrictEqual(model.ui, { sel: { slot: 1, gen: 1 }, epoch: 1, saveState: 'saved' });
    assert.deepStrictEqual(cmdLog.map((c) => c.length), [0, 0, 0, 1, 0], 'cmds logged per step, never executed');
  });

  test('the STALE-epoch law as a trace golden: a superseded completion is IGNORED', () => {
    const { model } = foldApp(LevelEditor, {}, [
      { t: 'save' },                              // epoch 1 in flight
      { t: 'save' },                              // epoch 2 supersedes it
      { t: 'saved', epoch: 1, ok: true },         // the FIRST save's completion arrives late
    ]);
    assert.strictEqual(model.ui.saveState, 'saving', 'the stale completion did not settle the state');
    assert.strictEqual(model.ui.epoch, 2);
    const settled = foldApp(LevelEditor, {}, [
      { t: 'save' }, { t: 'save' }, { t: 'saved', epoch: 2, ok: false },
    ]).model;
    assert.strictEqual(settled.ui.saveState, 'failed', 'the CURRENT epoch settles normally');
  });

  test('fold edges: empty journal = init; onModel sees init at -1 then every step', () => {
    const seen = [];
    const { model, cmdLog } = foldApp(LevelEditor, {}, [], (m, i) => seen.push([i, m.ui.epoch]));
    assert.deepStrictEqual(model, LevelEditor.init());
    assert.deepStrictEqual(cmdLog, []);
    assert.deepStrictEqual(seen, [[-1, 0]]);
    const seen2 = [];
    foldApp(LevelEditor, {}, [{ t: 'save' }, { t: 'save' }], (m, i) => seen2.push([i, m.ui.epoch]));
    assert.deepStrictEqual(seen2, [[-1, 0], [0, 1], [1, 2]]);
  });

  test('replay determinism: the same journal folds to a deep-equal model AND cmdLog, twice', () => {
    const journal = [{ t: 'add', price: 4 }, { t: 'save' }, { t: 'saved', epoch: 1, ok: true }, { t: 'add', price: 5 }];
    const a = foldApp(LevelEditor, {}, journal);
    const b = foldApp(LevelEditor, {}, journal);
    assert.deepStrictEqual(a.model, b.model);
    assert.deepStrictEqual(a.cmdLog, b.cmdLog, 'identical inert descriptors (stable ctor refs)');
  });
});

// ── grain (iii): VIEW — UiTree snapshot + it mounts through the real reconciler ─────────────

describe('F5 — grain (iii): view', () => {
  test('view(m) deep-equals the UiTree literal (keys carry slot+gen identity)', () => {
    const m = foldApp(LevelEditor, {}, [{ t: 'add', price: 100 }, { t: 'add', price: 200 }, { t: 'select', h: { slot: 0, gen: 0 } }]).model;
    assert.deepStrictEqual(LevelEditor.view(m), h('div', { attrs: { class: 'level-editor', 'data-save': 'idle' } }, [
      h('div', { key: 'lv-0-0', attrs: { class: 'level selected', 'data-price': 100 } }, '100'),
      h('div', { key: 'lv-1-1', attrs: { class: 'level', 'data-price': 200 } }, '200'),
    ]));
  });

  test('the view MOUNTS through the reconciler; a remove re-render is a keyed patch, not a rebuild', () => {
    const { root, adapter } = createReferenceHost();
    const state = createApplyState(root);
    const m1 = foldApp(LevelEditor, {}, [{ t: 'add', price: 1 }, { t: 'add', price: 2 }]).model;
    const r1 = reconcile(null, LevelEditor.view(m1));
    applyOps(r1.ops, adapter, state);
    const mounted = r1.mounted;
    const keepNode = root.children[0].children[1];
    const m2 = stepApp(LevelEditor, m1, { t: 'remove', h: { slot: 0, gen: 0 } }).model;
    const r2 = reconcile(mounted, LevelEditor.view(m2));
    applyOps(r2.ops, adapter, state);
    assert.strictEqual(root.children[0].children.length, 1);
    assert.strictEqual(root.children[0].children[0], keepNode, 'the surviving level kept its node (slot-gen key)');
    // ABA at the VIEW level: re-adding into slot 0 mints gen 2 ⇒ a NEW key ⇒ a fresh node, never identity theft
    const m3 = stepApp(LevelEditor, m2, { t: 'add', price: 99 }).model;
    const r3 = reconcile(r2.mounted, LevelEditor.view(m3));
    applyOps(r3.ops, adapter, state);
    assert.strictEqual(root.children[0].children.length, 2);
    assert.notStrictEqual(root.children[0].children[0], keepNode, 'slot reuse across gens is a distinct identity');
  });

  test('subs are declarative data: saving ⇒ a tick sub; idle ⇒ the NoSub idiom (frozen singleton)', () => {
    const idle = LevelEditor.init();
    const idleSubs = LevelEditor.subs(idle);
    assert.strictEqual(idleSubs[0], NO_SUB, 'the singleton itself — not a lookalike');
    assert.ok(Object.isFrozen(NO_SUB));
    const saving = stepApp(LevelEditor, idle, { t: 'save' }).model;
    const subs = LevelEditor.subs(saving);
    assert.strictEqual(subs[0].kind, 'tick');
    assert.strictEqual(subs[0].everyMs, 500);
  });
});

// ── grain (iv): PROPERTY — seeded journals, per-model invariants, shrink-to-golden ───────────

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function genJournal(rng, len) {
  const msgs = [];
  for (let i = 0; i < len; i++) {
    const roll = rng();
    const synthHandle = { slot: Math.floor(rng() * (N + 2)), gen: Math.floor(rng() * 5) };  // mostly stale/junk — totality food
    if (roll < 0.4) msgs.push({ t: 'add', price: Math.floor(rng() * 1000) });
    else if (roll < 0.6) msgs.push({ t: 'remove', h: synthHandle });
    else if (roll < 0.75) msgs.push({ t: 'select', h: synthHandle });
    else if (roll < 0.87) msgs.push({ t: 'save' });
    else msgs.push({ t: 'saved', epoch: Math.floor(rng() * 6), ok: rng() < 0.5 });
  }
  return msgs;
}

const SAVE_STATES = ['idle', 'saving', 'saved', 'failed'];
function checkInvariants(m) {
  const { levels } = m.doc;
  const pop = levels.live.reduce((a, b) => a + b, 0);
  if (levels.count !== pop) return `count ${levels.count} != popcount ${pop}`;
  if (levels.count < 0 || levels.count > N) return `count ${levels.count} out of [0,${N}]`;
  for (let i = 0; i < N; i++) {
    if ((levels.slots[i] === null) !== (levels.live[i] === 0)) return `slot ${i} / live mismatch`;
  }
  if (m.ui.sel !== null && slotmapGet(levels, m.ui.sel) === null) return `selection dangles: ${JSON.stringify(m.ui.sel)}`;
  if (!SAVE_STATES.includes(m.ui.saveState)) return `saveState '${m.ui.saveState}' out of the closed set`;
  return null;
}

// run one journal; returns the first invariant violation (with its step) or null
function runJournal(journal) {
  let violation = null;
  foldApp(LevelEditor, {}, journal, (m, i) => {
    if (violation) return;
    const v = checkInvariants(m);
    if (v) violation = { step: i, v };
  });
  return violation;
}

// remove-one bisection: shrink a failing journal to a locally-minimal reproduction
function shrink(journal) {
  let cur = journal;
  let progress = true;
  while (progress) {
    progress = false;
    for (let i = 0; i < cur.length; i++) {
      const candidate = cur.slice(0, i).concat(cur.slice(i + 1));
      if (runJournal(candidate)) { cur = candidate; progress = true; break; }
    }
  }
  return cur;
}

describe('F5 — grain (iv): property (seeded, shrinking)', () => {
  test('pure Model invariants hold on EVERY intermediate model — 80 journals × 60 msgs', () => {
    for (let seed = 1; seed <= 80; seed++) {
      const journal = genJournal(mulberry32(seed), 60);
      const violation = runJournal(journal);
      if (violation) {
        const minimal = shrink(journal);
        assert.fail(`seed ${seed} step ${violation.step}: ${violation.v}\nminimal trace-golden:\n${JSON.stringify(minimal)}`);
      }
    }
  });

  test('cmd hygiene: every emitted cmd is in the CLOSED catalogue, across all seeds (non-vacuous)', () => {
    let seen = 0;
    for (let seed = 100; seed < 130; seed++) {
      const { cmdLog } = foldApp(LevelEditor, {}, genJournal(mulberry32(seed), 40));
      for (const cmds of cmdLog) for (const c of cmds) {
        seen++;
        assert.ok(CMD_KINDS.includes(c.kind), `cmd kind '${c.kind}' outside the closed catalogue`);
      }
    }
    assert.ok(seen > 0, `the hygiene sweep actually saw cmds (${seen}) — an empty cmdLog cannot green this test`);
  });

  test('the shrinker is live: a seeded violation of a DELIBERATELY broken invariant shrinks to ≤2 msgs', () => {
    // sanity of the harness itself (non-vacuity): pretend 'epoch must stay 0' is an invariant —
    // any journal containing one save violates it; the shrinker must isolate exactly that.
    const journal = genJournal(mulberry32(7), 60);
    assert.ok(journal.some((m) => m.t === 'save'), 'fixture journal exercises save');
    let cur = journal;
    const violates = (j) => foldApp(LevelEditor, {}, j).model.ui.epoch > 0;
    assert.ok(violates(cur));
    let progress = true;
    while (progress) {
      progress = false;
      for (let i = 0; i < cur.length; i++) {
        const cand = cur.slice(0, i).concat(cur.slice(i + 1));
        if (violates(cand)) { cur = cand; progress = true; break; }
      }
    }
    assert.strictEqual(cur.length, 1, 'shrunk to the single offending msg');
    assert.strictEqual(cur[0].t, 'save');
  });

  test('the closed catalogues are frozen runtime goldens (CMD_KINDS ∧ SUB_KINDS — symmetry)', () => {
    assert.deepStrictEqual([...CMD_KINDS], ['after', 'host-effect', 'persist-save', 'persist-load', 'journal']);
    assert.deepStrictEqual([...SUB_KINDS], ['tick', 'frame', 'chart-click', 'hover', 'series', 'rand', 'reveal', 'none']);
    assert.ok(Object.isFrozen(CMD_KINDS) && Object.isFrozen(SUB_KINDS));
    assert.ok(SUB_KINDS.includes(NO_SUB.kind), 'the NoSub idiom is a catalogue member');
  });

  test('fold determinism across seeds: same seed ⇒ bit-equal journal ⇒ deep-equal model + cmdLog', () => {
    for (const seed of [3, 17, 55]) {
      const j1 = genJournal(mulberry32(seed), 50);
      const j2 = genJournal(mulberry32(seed), 50);
      assert.deepStrictEqual(j1, j2, 'the generator itself is deterministic');
      assert.deepStrictEqual(foldApp(LevelEditor, {}, j1), foldApp(LevelEditor, {}, j2));
    }
  });
});
