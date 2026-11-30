// src/flux/editor/params-overlay.test.mjs — P1 : l'overlay de params (sliders input()).
// Modèle PUR (quantize/join/héritage — node sec) + intégration jsdom PILOTÉE PAR LE SHELL
// avec un bridge RÉALISTE : vrai registerFluxIndicator → vrai registre → vrais spans DAG
// (le join par span est prouvé contre le VRAI abaissement, pas un fake aligné à la main).

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<body></body>', { url: 'https://x.test/', pretendToBeVisual: true });
for (const k of ['document', 'window', 'navigator', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'Range', 'HTMLElement', 'Element', 'Node', 'Blob', 'URL', 'KeyboardEvent', 'PointerEvent', 'CustomEvent',
  'Window', 'Document', 'ShadowRoot', 'Selection', 'DOMRect', 'Text']) {                     // CM6 mesure : instanceof Window/Document…
  if (!(k in globalThis) || ['document', 'window', 'navigator', 'getComputedStyle'].includes(k)) {
    try { Object.defineProperty(globalThis, k, { value: dom.window[k] ?? globalThis[k], configurable: true }); } catch { /* readonly */ }
  }
}
// jsdom n'implémente PAS Range.getClientRects — le cycle de MESURE CM6 (layers curseur/
// sélection) jette alors en rAF, des uncaught qui poisonnent des tests au hasard. Stub inertes.
const RP = dom.window.Range.prototype;
if (typeof RP.getClientRects !== 'function') {
  RP.getClientRects = function getClientRects() { return { length: 0, item: () => null, [Symbol.iterator]: function* iter() {} }; };
  RP.getBoundingClientRect = function getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }; };
}

const { quantize, fmtNum, knobPatch, tunedCfgOf, fullCfgOf, buildKnobs, createParamsOverlay } = await import('./params-overlay.ts');
const { analyze } = await import('./lang-service.ts');
const { registerFluxIndicator } = await import('../display/indicator.ts');
const { createFluxEditorShell } = await import('./editor-shell.ts');
const { createScriptStore, memoryKV } = await import('./script-store.ts');
const { undo } = await import('@codemirror/commands');
const { EditorView } = await import('@codemirror/view');
const { EditorState } = await import('@codemirror/state');

// ── modèle pur ───────────────────────────────────────────────────────────────

test('P1 quantize — matrice clamp + pas (entier, flottant, poussière binaire, bornes, pas invalide)', () => {
  const M = [
    // [v, min, max, step, attendu]
    [7.4, 1, 500, 1, 7], [7.5, 1, 500, 1, 8], [-3, 1, 500, 1, 1], [9999, 1, 500, 1, 500],
    [0.305, 0.5, 9.5, 0.01, 0.5], [0.3, 0, 1, 0.1, 0.3],
    [2.505, 0.5, 9.5, 0.01, 2.5],                            // 2.505 binaire < point médian ⇒ 2.5 EST correct
    [2.507, 0.5, 9.5, 0.01, 2.51],
    [0.7000000001, 0, 1, 0.1, 0.7],                          // poussière binaire purgée
    [5, 2, 200, 1, 5], [2, 2, 200, 1, 2], [200, 2, 200, 1, 200],
    [3.7, 1, 10, 0, 3.7],                                    // pas invalide ⇒ clamp seul
    [NaN, 2, 200, 1, 2], [Infinity, 2, 200, 1, 2],           // non-fini ⇒ min
  ];
  for (const [v, min, max, step, exp] of M) assert.equal(quantize(v, min, max, step), exp, `quantize(${v},${min},${max},${step})`);
});

test('P1 fmtNum — round-trip exact Number(fmtNum(v)) ≡ v (négatifs, flottants)', () => {
  for (const v of [14, -5, 2.5, 0.75, 0.3, 200, -0.01]) assert.equal(Number(fmtNum(v)), v, String(v));
});

/** InputParam[] construits comme realBridge : depuis le VRAI def registre. */
function paramsOfReg(reg, type) {
  const def = reg[type];
  const meta = def?.fluxMeta;
  if (!def || !meta) return null;
  return meta.inputIds.map((nid) => {
    const key = 'k' + nid, p = def.params[key], n = meta.dag.nodes[nid];
    return { key, def: def.defaults[key], min: p.min, max: p.max, step: p.step, from: n.from, to: n.to };
  });
}
function allParams(reg, types) {
  const seen = new Set(); const out = [];
  for (const t of types) for (const p of paramsOfReg(reg, t) ?? []) if (!seen.has(p.key)) { seen.add(p.key); out.push(p); }
  return out;
}
function knobsOf(src, prev = []) {
  const a = analyze(src);
  const reg = {};
  const r = registerFluxIndicator(reg, src, { id: 'p' });
  assert.equal(r.ok, true, `register ${src}`);
  return buildKnobs(a, allParams(reg, r.types), prev);
}

test('P1 buildKnobs — join par span contre le VRAI abaissement : simple, borné, flottant, niché', () => {
  const M = [
    ['n = input(14, 2..200)\nplot rsi(close, n)', { n: 1, def: 14, min: 2, max: 200, step: 1, keys: 1, name: 'n' }],
    ['w = input(2.5, 0.5..9.5)\nplot ema(close, 20) * w', { n: 1, def: 2.5, min: 0.5, max: 9.5, step: 0.01, keys: 1, name: 'w' }],
    ['plot ema(close, input(20))', { n: 1, def: 20, min: 1, max: 500, step: 1, keys: 1, name: null }],
  ];
  for (const [src, exp] of M) {
    const ks = knobsOf(src);
    assert.equal(ks.length, exp.n, src);
    const k = ks[0];
    assert.deepEqual({ def: k.def, min: k.min, max: k.max, step: k.step, keys: k.keys.length, name: k.name },
      { def: exp.def, min: exp.min, max: exp.max, step: exp.step, keys: exp.keys, name: exp.name }, src);
    assert.equal(k.value, k.def, 'sans prev : valeur = défaut');
    assert.ok(k.defFrom >= k.from && k.defTo <= k.to, 'defSpan ⊂ span');
  }
});

test('P1 buildKnobs — input dans un def instancié 2× : UN knob, DEUX clés (l’ordre ne peut pas s’aligner — le span si)', () => {
  const ks = knobsOf('def f(x) = ema(x, input(9))\nplot f(close)\nplot f(open)');
  assert.equal(ks.length, 1, 'un SITE source');
  assert.equal(ks[0].keys.length, 2, 'deux instanciations DAG');
  assert.notEqual(ks[0].keys[0], ks[0].keys[1]);
  const patch = knobPatch(ks[0], 21);
  assert.deepEqual(Object.values(patch), [21, 21], 'le patch pilote les DEUX clés');
});

test('P1 buildKnobs — héritage du réglage : from exact, chevauchement, self-bake, span dégénéré, input supprimé', () => {
  const src = 'n = input(14, 2..200)\nplot rsi(close, n)';
  const base = knobsOf(src);
  const tuned = { ...base[0], value: 50 };
  // from exact → hérité
  assert.equal(knobsOf(src, [tuned])[0].value, 50, 'hérité (from exact)');
  // chevauchement (span décalé de 1 — édition intérieure) → hérité
  assert.equal(knobsOf(src, [{ ...tuned, from: tuned.from + 1 }])[0].value, 50, 'hérité (chevauchement)');
  // self-bake : le nouveau défaut ÉGALE le réglage → plus d'override
  const baked = 'n = input(50, 2..200)\nplot rsi(close, n)';
  const kb = knobsOf(baked, [tuned]);
  assert.equal(kb[0].value, 50);
  assert.equal(kb[0].value, kb[0].def, 'self-bake : value ≡ def (plus d’override)');
  // ★ span dégénéré (bascule de script = replace doc-entier) → JAMAIS matché (anti-contamination)
  const other = 'm = input(10, 1..99)\nplot ema(close, m)';
  const kc = knobsOf(other, [{ ...tuned, from: 4, to: 4 }]);
  assert.equal(kc[0].value, kc[0].def, 'le script B n’hérite JAMAIS du réglage de A');
  // input supprimé → réglage abandonné (aucun knob fantôme)
  const ks = knobsOf('plot ema(close, 20)', [tuned]);
  assert.equal(ks.length, 0);
  // réglage hérité RE-CLAMPÉ aux nouvelles bornes
  const shrunk = 'n = input(14, 2..40)\nplot rsi(close, n)';
  assert.equal(knobsOf(shrunk, [tuned])[0].value, 40, 're-clampé aux bornes fraîches');
});

test('P1 tunedCfgOf / fullCfgOf — commit = overridés seuls ; ré-application = SNAPSHOT complet', () => {
  const ks = knobsOf('a = input(10)\nb = input(2.5, 0.5..9.5)\nplot ema(close, a) * b');
  assert.deepEqual(tunedCfgOf(ks), {}, 'aucun override ⇒ {}');
  ks[1] = { ...ks[1], value: 3.5 };
  const cfg = tunedCfgOf(ks);
  assert.deepEqual(Object.values(cfg), [3.5], 'seul l’overridé (le commit reste minimal)');
  // fullCfgOf : TOUTES les clés à leur valeur courante (défauts inclus) — la ré-application
  // doit écraser une clé morte re-devenue un input réel (R-B MAJOR)
  const full = fullCfgOf(ks);
  assert.deepEqual(Object.values(full).sort((x, y) => x - y), [3.5, 10], 'snapshot complet');
});

// ── intégration jsdom (shell + bridge réaliste) ─────────────────────────────

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** JAMAIS de sleep fixe (règle maison) : poll le prédicat jusqu'au vrai (ou timeout dur). */
async function waitFor(pred, label, timeoutMs = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await pred()) return;
    await wait(20);
  }
  throw new Error(`waitFor timeout : ${label}`);
}

/** bridge RÉALISTE : vrai registre + instances en mémoire, journal des appels. */
function realishBridge() {
  const reg = {};
  let iSeq = 0;
  const live = new Map();                                    // id → cfg courant (miroir chart)
  const calls = { register: 0, add: [], update: [], remove: [] };
  return {
    reg, live, calls,
    register(source, id) { calls.register++; return registerFluxIndicator(reg, source, { id }); },
    addInstance(type, cfg) { const id = `${type}#${++iSeq}`; live.set(id, { ...(cfg ?? {}) }); calls.add.push({ type, id, cfg }); return id; },
    removeInstance(id) { live.delete(id); calls.remove.push(id); },
    updateInstance(id, patch) { const c = live.get(id); if (c) Object.assign(c, patch); calls.update.push({ id, patch }); },
    inputParamsOf(type) { return paramsOfReg(reg, type); },
    invalidate() {},
  };
}

async function makeShell(src) {
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const store = createScriptStore(memoryKV(), { now: () => Date.now() });
  const rec = await store.create('P1', src);
  await store.setCurrent(rec.id);
  const bridge = realishBridge();
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge, store });
  shell.open();
  await shell._test.opened();
  await waitFor(() => shell._test.preview.state().status === 'ok', 'preview ok');
  return { shell, store, bridge, host, overlay: shell._test.overlay };
}

const fire = (el, type) => el.dispatchEvent(new dom.window.Event(type, { bubbles: true }));

test('P1 panneau — rendu depuis le VRAI registre : bornes effectives, marqueur inline, drag → patch débouncé SANS re-register', async () => {
  const { shell, bridge, host, overlay } = await makeShell('n = input(14, 2..200)\nplot rsi(close, n)');
  const params = host.querySelector('.fxe-params');
  assert.equal(params.hidden, false, 'panneau visible');
  const slider = params.querySelector('.fxe-param-slider');
  assert.deepEqual([slider.min, slider.max, slider.step, slider.value], ['2', '200', '1', '14'], 'bornes du REGISTRE');
  assert.equal(params.querySelector('.fxe-param-name').textContent, 'n', 'étiquette = nom lié');
  assert.ok(host.querySelector('.fxe-param-mark'), 'marqueur inline présent dans le doc');
  assert.equal(params.querySelector('.fxe-param-bake').hidden, true, 'pas d’override ⇒ bake caché');

  const regs = bridge.calls.register;
  const u0 = bridge.calls.update.length;                     // le rebuild au boot pousse un snapshot (no-op côté vrai chart)
  const inst = shell._test.preview.state().instances[0];
  slider.value = '50';
  fire(slider, 'input');
  await waitFor(() => bridge.calls.update.length > u0, 'patch appliqué');
  assert.equal(bridge.calls.register, regs, '★ INVARIANT : un drag ne re-register JAMAIS');
  assert.deepEqual(Object.values(bridge.live.get(inst)), [50], 'l’instance de preview porte 50');
  assert.equal(params.querySelector('.fxe-param-bake').hidden, false, 'override ⇒ bake visible');
  assert.deepEqual(Object.values(overlay.tunedCfg()), [50]);
  // reset → retour au défaut, patch du défaut appliqué
  params.querySelector('.fxe-param-reset').click();
  await waitFor(() => Object.values(bridge.live.get(inst))[0] === 14, 'reset appliqué');
  assert.deepEqual(overlay.tunedCfg(), {}, 'plus d’override');
  await shell.dispose();
});

test('P1 saisie exacte — le champ number commit au change (clamp+quantize) ; drags rafale = UN patch (debounce)', async () => {
  const { shell, bridge } = await makeShell('n = input(14, 2..200)\nplot rsi(close, n)');
  const params = shell.el.querySelector('.fxe-params');
  const num = params.querySelector('.fxe-param-num');
  const u0 = bridge.calls.update.length;                     // snapshot de boot (cf. test panneau)
  // saisie vide/poubelle : l'affichage est RESTAURÉ, aucun patch (Number('')=0 sauterait au min)
  num.value = '';
  fire(num, 'change');
  assert.equal(num.value, '14', 'vide ⇒ restauré au courant');
  assert.equal(bridge.calls.update.length, u0, 'aucun patch fantôme');
  num.value = '9999';                                        // clampé à 200
  fire(num, 'change');
  await waitFor(() => bridge.calls.update.length > u0, 'patch number');
  assert.deepEqual(Object.values(bridge.calls.update.at(-1).patch), [200], 'clampé aux bornes');
  // rafale slider : 3 inputs dans la fenêtre 30 ms → UN SEUL updateInstance de plus par instance
  const before = bridge.calls.update.length;
  const slider = params.querySelector('.fxe-param-slider');
  for (const v of ['20', '30', '40']) { slider.value = v; fire(slider, 'input'); }
  await waitFor(() => bridge.calls.update.length > before, 'patch rafale');
  await wait(80);                                            // laisse passer d'éventuels patchs excédentaires
  assert.equal(bridge.calls.update.length, before + 1, 'rafale débouncée = UN patch');
  assert.deepEqual(Object.values(bridge.calls.update.at(-1).patch), [40], 'la DERNIÈRE valeur');
  await shell.dispose();
});

test('P1 bake — écrit le littéral EXACT dans le source (1 undo), puis self-bake au rebuild', async () => {
  const { shell, overlay } = await makeShell('n = input(14, 2..200)\nplot rsi(close, n)');
  overlay.setValue(0, 50);
  overlay.flush();
  assert.equal(overlay.bake(0), true, 'bake accepté (doc ≡ analyse)');
  assert.equal(shell._test.core.getSource(), 'n = input(50, 2..200)\nplot rsi(close, n)', 'littéral remplacé EXACTEMENT');
  await waitFor(() => shell._test.preview.state().status === 'ok' && overlay.knobs()[0]?.def === 50, 're-register post-bake');
  const k = overlay.knobs()[0];
  assert.equal(k.value, 50);
  assert.equal(k.value, k.def, 'self-bake : plus d’override');
  assert.equal(shell.el.querySelector('.fxe-param-bake').hidden, true);
  // 1 SEUL undo restaure le texte d'avant bake
  undo(shell._test.core.view);
  assert.equal(shell._test.core.getSource(), 'n = input(14, 2..200)\nplot rsi(close, n)', 'un undo = restauré');
  await shell.dispose();
});

/** rebuild FINI = statut ok ET analyse ≡ doc (le mapping de spans, lui, est synchrone —
 * un prédicat « from a bougé » passerait AVANT la fraîcheur, attrapé au 1er run). */
const fresh = (shell) => shell._test.preview.state().status === 'ok'
  && shell._test.preview.analysis()?.source === shell._test.core.getSource();

test('P1 bake — gaté quand doc ≢ analyse (frappe en cours) : no-op propre', async () => {
  const { shell, overlay } = await makeShell('n = input(14, 2..200)\nplot rsi(close, n)');
  overlay.setValue(0, 50);
  overlay.flush();
  // frappe : le doc bouge, l'analyse n'a pas re-tourné → spans non sûrs → refus
  shell._test.core.view.dispatch({ changes: { from: 0, to: 0, insert: '// c\n' } });
  assert.equal(overlay.bake(0), false, 'bake refusé pendant la fenêtre sale');
  await waitFor(() => fresh(shell), 'rebuild post-frappe');
  assert.equal(overlay.bake(0), true, 'bake accepté une fois l’analyse fraîche');
  assert.ok(shell._test.core.getSource().includes('input(50, 2..200)'), 'bake au BON span (mappé)');
  await shell.dispose();
});

test('P1 persistance — éditer AILLEURS conserve le réglage (spans mappés) et le RE-APPLIQUE post-recompile', async () => {
  const { shell, bridge, overlay } = await makeShell('n = input(14, 2..200)\nplot rsi(close, n)');
  overlay.setValue(0, 50);
  overlay.flush();
  const inst0 = shell._test.preview.state().instances[0];
  assert.deepEqual(Object.values(bridge.live.get(inst0)), [50]);
  // frappe utilisateur EN TÊTE (pas core.setSource : une bascule de script, elle, RESET)
  shell._test.core.view.dispatch({ changes: { from: 0, to: 0, insert: '// commentaire\n' } });
  await waitFor(() => fresh(shell), 'recompile post-édition');
  const k = overlay.knobs()[0];
  assert.equal(k.value, 50, 'réglage CONSERVÉ à travers l’édition');
  const inst = shell._test.preview.state().instances[0];
  await waitFor(() => Object.values(bridge.live.get(inst) ?? {})[0] === 50, 'réglage RE-APPLIQUÉ à l’instance');
  await shell.dispose();
});

test('P1 renumérotage (R-B MAJOR) — un input inséré EN AMONT vole la clé d’un knob réglé : la clé morte est ÉCRASÉE, panneau ≡ chart', async () => {
  // a réglé à 50 (clé k0). Insérer `b = input(2, 1..9)` ET l'utiliser AVANT a dans le sink
  // (un binding inutilisé ne crée AUCUN nœud DAG — l'ordre de création suit l'USAGE) :
  // b=k0, a=k1. L'instance est CONSERVÉE (même type unique) → son cfg garde k0:50 (mort).
  // Sans le snapshot complet au rebuild, le chart calculerait b=50 quand le panneau montre 2.
  const src = 'a = input(14, 2..200)\nplot rsi(close, a)';
  const { shell, bridge, overlay } = await makeShell(src);
  overlay.setValue(0, 50);
  overlay.flush();
  const inst = shell._test.preview.state().instances[0];
  await waitFor(() => Object.values(bridge.live.get(inst))[0] === 50, 'a réglé');
  const aKey0 = overlay.knobs()[0].keys[0];
  // UNE transaction, deux changes : la ligne b + son usage `close * b` (avant a)
  const at = src.indexOf('close') + 'close'.length;
  shell._test.core.view.dispatch({ changes: [
    { from: 0, to: 0, insert: 'b = input(2, 1..9)\n' },
    { from: at, to: at, insert: ' * b' },
  ] });
  await waitFor(() => fresh(shell) && overlay.knobs().length === 2, 'recompile 2 knobs');
  const [kb, ka] = overlay.knobs();                          // tri par from : b puis a
  assert.equal(kb.def, 2, 'b premier');
  assert.equal(ka.value, 50, 'a garde son réglage (span mappé)');
  assert.equal(kb.keys[0], aKey0, 'PRÉ-CONDITION du bug : b a VOLÉ l’ancienne clé de a (renumérotage)');
  const inst2 = shell._test.preview.state().instances[0];
  assert.equal(inst2, inst, 'instance CONSERVÉE (update in-place — la condition du bug)');
  await waitFor(() => {
    const cfg = bridge.live.get(inst2) ?? {};
    return kb.keys.every((k) => cfg[k] === 2) && ka.keys.every((k) => cfg[k] === 50);
  }, 'cfg de l’instance ≡ panneau (clé morte écrasée)');
  await shell.dispose();
});

test('P1 ordre adverse (R-D MAJOR) — drag armé AVANT un renumérotage, flush APRÈS : le pending périmé est PURGÉ, jamais de clobber', async () => {
  // Horloge MANUELLE : on force l'ordre adverse impossible à timer en réel (recompile ~240 ms
  // ≫ debounce 30 ms — auto-guérison d'ordinaire ; la fenêtre existe pourtant, R-D l'a prouvée).
  const pending = new Map(); let seq = 0;
  const clock = {
    setTimer: (fn) => { const id = ++seq; pending.set(id, fn); return id; },
    clearTimer: (id) => { pending.delete(id); },
    tick: () => { const fns = [...pending.values()]; pending.clear(); for (const f of fns) f(); },
  };
  const srcA = 'a = input(14, 2..200)\nplot rsi(close, a)';
  const srcB = 'b = input(2, 1..9)\na = input(14, 2..200)\nplot rsi(close * b, a)';
  const aA = analyze(srcA), aB = analyze(srcB);
  // params : ids VOLÉS comme le vrai DAG le fait (A : a=k0 ; B : b=k0, a=k1)
  const P = (key, inp, def, min, max) => ({ key, def, min, max, step: 1, from: inp.from, to: inp.to });
  let cur = { a: aA, params: [P('k0', aA.inputs[0], 14, 2, 200)] };
  const updates = [];
  const listeners = new Set();
  const fakePreview = {
    state: () => ({ status: 'ok' }),
    analysis: () => cur.a,
    inputParams: () => cur.params,
    updateParams: (patch) => updates.push(patch),
    onChange: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
  };
  const host = dom.window.document.createElement('aside');
  dom.window.document.body.appendChild(host);
  const view = new EditorView({ state: EditorState.create({ doc: srcA }), parent: dom.window.document.body });
  const overlay = createParamsOverlay({ view, preview: fakePreview, host, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  assert.deepEqual(updates.at(-1), { k0: 14 }, 'snapshot initial');
  // 1) drag armé (PAS flushé) — pendingPatch = {k0:199} avec la VIEILLE clé de a
  overlay.setValue(0, 199);
  // 2) l'édition renumérotante atterrit + rebuild AVANT le flush du drag
  const at = srcA.indexOf('close') + 'close'.length;         // multi-changes : TOUTES en coords du doc d'ORIGINE
  view.dispatch({ changes: [{ from: 0, to: 0, insert: 'b = input(2, 1..9)\n' }, { from: at, to: at, insert: ' * b' }] });
  assert.equal(view.state.doc.toString(), srcB, 'doc ≡ srcB (sanity du scénario)');
  cur = { a: aB, params: [P('k0', aB.inputs[0], 2, 1, 9), P('k1', aB.inputs[1], 14, 2, 200)] };
  for (const cb of listeners) cb();                          // notify 'ok' → rebuild
  const snapshot = updates.at(-1);
  assert.deepEqual(snapshot, { k0: 2, k1: 199 }, 'snapshot frais : b=2 (défaut), a=199 (héritée par span)');
  // 3) le timer du drag tire MAINTENANT — le pending périmé doit avoir été PURGÉ
  const n = updates.length;
  clock.tick();
  assert.equal(updates.length, n, 'AUCUN patch après le snapshot — le {k0:199} périmé ne clobber jamais');
  overlay.dispose();
  view.destroy();
});

test('P1 bascule de script — le réglage de A ne contamine JAMAIS B (le chemin <select> réel)', async () => {
  // B doit exister AVANT l'open : le <select> n'est rafraîchi qu'aux openScript/new/delete
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const store = createScriptStore(memoryKV(), { now: () => Date.now() });
  const a = await store.create('A', 'n = input(14, 2..200)\nplot rsi(close, n)');
  const b = await store.create('B', 'm = input(10, 1..99)\nplot ema(close, m)');
  await store.setCurrent(a.id);
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge: realishBridge(), store });
  shell.open();
  await shell._test.opened();
  await waitFor(() => shell._test.preview.state().status === 'ok', 'A ok');
  const overlay = shell._test.overlay;
  overlay.setValue(0, 50);
  overlay.flush();
  const sel = host.querySelector('.fxe-scripts');
  sel.value = b.id;
  fire(sel, 'change');
  await waitFor(() => overlay.knobs()[0]?.min === 1 && overlay.knobs()[0]?.max === 99, 'script B chargé');
  assert.equal(overlay.knobs()[0].value, 10, 'B aux DÉFAUTS (anti-contamination)');
  assert.deepEqual(overlay.tunedCfg(), {}, 'aucun override hérité');
  await shell.dispose();
});

test('P1 commit — « Ajouter au chart » porte le cfg réglé ; un drag encore débouncé COMPTE', async () => {
  const { shell, bridge } = await makeShell('n = input(14, 2..200)\nplot rsi(close, n)');
  const slider = shell.el.querySelector('.fxe-param-slider');
  slider.value = '50';
  fire(slider, 'input');                                     // PAS de flush : le debounce est en vol
  shell.el.querySelector('.fxe-add').click();
  await waitFor(() => shell._test.preview.state().instances.length === 0, 'preview remplacée');
  const committed = bridge.calls.add.at(-1);
  assert.deepEqual(Object.values(committed.cfg ?? {}), [50], 'l’instance committée PORTE le réglage');
  await shell.dispose();
});

test('P1 knob multi-clés (def 2×) — le drag patch les DEUX clés ; marqueur → focus panneau', async () => {
  const { shell, bridge, overlay } = await makeShell('def f(x) = ema(x, input(9))\nplot f(close)\nplot f(open)');
  assert.equal(overlay.knobs().length, 1, 'un site source');
  assert.equal(overlay.knobs()[0].keys.length, 2, 'deux clés DAG');
  overlay.setValue(0, 21);
  overlay.flush();
  const patch = bridge.calls.update.at(-1).patch;
  assert.deepEqual(Object.values(patch), [21, 21], 'les deux instanciations pilotées ensemble');
  // marqueur inline → focus le slider du panneau
  const mark = shell.el.querySelector('.fxe-param-mark');
  mark.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
  assert.equal(dom.window.document.activeElement, shell.el.querySelector('.fxe-param-slider'), 'focus au slider');
  await shell.dispose();
});

test('P1 sans input — panneau caché, aucun marqueur', async () => {
  const { shell, host } = await makeShell('plot ema(close, 20)');
  assert.equal(host.querySelector('.fxe-params').hidden, true);
  assert.equal(host.querySelector('.fxe-param-mark'), null);
  await shell.dispose();
});
