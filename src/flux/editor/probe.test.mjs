// src/flux/editor/probe.test.mjs — P2 : la sonde de valeurs ambiantes + time-travel.
// Exactitude BYTE : le fake bridge sert les colonnes RÉELLEMENT calculées (def.compute du
// vrai registre sur OHLC synthétique) — les lectures de la sonde doivent être ces octets.
// + matrice contrôleur (live/step/clamp/jump), throttle crosshair (horloge manuelle),
// métamorphique translation, et l'intégration shell jsdom (strip + inlays ⟦kind · v⟧ + hover).

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<body></body>', { url: 'https://x.test/', pretendToBeVisual: true });
for (const k of ['document', 'window', 'navigator', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'Range', 'HTMLElement', 'Element', 'Node', 'Blob', 'URL', 'KeyboardEvent', 'PointerEvent', 'CustomEvent',
  'Window', 'Document', 'ShadowRoot', 'Selection', 'DOMRect', 'Text']) {
  if (!(k in globalThis) || ['document', 'window', 'navigator', 'getComputedStyle'].includes(k)) {
    try { Object.defineProperty(globalThis, k, { value: dom.window[k] ?? globalThis[k], configurable: true }); } catch { /* readonly */ }
  }
}
const RP = dom.window.Range.prototype;                       // cf. params-overlay.test.mjs (mesure CM6 sous jsdom)
if (typeof RP.getClientRects !== 'function') {
  RP.getClientRects = function getClientRects() { return { length: 0, item: () => null, [Symbol.iterator]: function* iter() {} }; };
  RP.getBoundingClientRect = function getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }; };
}

const { fmtVal, createProbeController } = await import('./probe.ts');
const { kindInlayMarks } = await import('./ide-extensions.ts');
const { analyze } = await import('./lang-service.ts');
const { registerFluxIndicator } = await import('../display/indicator.ts');
const { createFluxEditorShell } = await import('./editor-shell.ts');
const { createScriptStore, memoryKV } = await import('./script-store.ts');

// ── fmtVal ───────────────────────────────────────────────────────────────────

test('P2 fmtVal — matrice : na, entiers, magnitudes, zéros trimmés', () => {
  const M = [
    [NaN, 'na'], [Infinity, 'na'], [-Infinity, 'na'],
    [0, '0'], [42, '42'], [-7, '-7'],
    [123.456, '123.5'], [-250.04, '-250'],
    [12.345, '12.35'], [1.5, '1.5'], [-3.10, '-3.1'],
    [0.12345, '0.1235'], [0.5, '0.5'], [-0.0001, '-0.0001'],
    [-1e-7, '0'], [-0, '0'], [1e-7, '0'],                    // quasi-zéro arrondi : jamais « -0 » (R-B NIT)
  ];
  for (const [v, exp] of M) assert.equal(fmtVal(v), exp, String(v));
});

// ── colonnes RÉELLES : OHLC synthétique + def.compute du vrai registre ───────

const N = 60;
function syntheticCols(n = N) {
  const close = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    close[i] = 100 + Math.sin(i / 5) * 10 + i * 0.3;
    open[i] = i === 0 ? close[0] : close[i - 1];
    high[i] = Math.max(open[i], close[i]) + 1;
    low[i] = Math.min(open[i], close[i]) - 1;
    volume[i] = 1000 + (i % 7) * 100;
  }
  return { open, high, low, close, volume };
}

/** bridge réaliste P2 : vrai registre, vraies colonnes calculées, crosshair pilotable. */
function probeBridge(src, { shift = 0 } = {}) {
  const reg = {};
  const r = registerFluxIndicator(reg, src, { id: 'p' });
  assert.equal(r.ok, true, `register ${src}`);
  const cols = syntheticCols();
  let iSeq = 0;
  const live = new Map();                                    // instanceId → { type, cfg }
  const crossCbs = new Set();
  const renderCbs = new Set();
  const bridge = {
    reg, live, types: r.types,
    fed: true,                                               // false = le moteur n'a pas ENCORE calculé (course e2e)
    register(source, id) { return registerFluxIndicator(reg, source, { id }); },
    addInstance(type, cfg) { const id = `${type}#${++iSeq}`; live.set(id, { type, cfg: { ...(cfg ?? {}) } }); return id; },
    removeInstance(id) { live.delete(id); },
    updateInstance(id, patch) { const e = live.get(id); if (e) Object.assign(e.cfg, patch); },
    invalidate() {},
    sinkInfoOf(type) {                                       // MÊME logique que realBridge (span de sink + colonnes)
      const meta = reg[type]?.fluxMeta;
      const sink = meta?.dag?.sinks?.[meta.sinkIdx];
      if (!sink || !Array.isArray(meta.seriesNames)) return null;
      return { from: sink.from, to: sink.to, seriesNames: [...meta.seriesNames] };
    },
    readSeries(instanceId, names, a, b) {
      if (!bridge.fed) return null;                          // zSeries ok=false tant que le reRender n'a pas tourné
      const e = live.get(instanceId);
      const def = e && reg[e.type];
      if (!def) return null;
      const full = def.compute(cols, { ...def.defaults, ...e.cfg });
      const out = {};
      for (const nm of names) {
        const col = full[nm];
        if (!col) return null;
        // `shift` simule une série RALLONGÉE de k barres en tête (translation métamorphique)
        const sl = new Float64Array(b - a + 1);
        for (let i = a; i <= b; i++) sl[i - a] = i - shift >= 0 && i - shift < col.length ? col[i - shift] : NaN;
        out[nm] = sl;
      }
      return { n: N + shift, a, cols: out };
    },
    onCrosshair(cb) { crossCbs.add(cb); return () => crossCbs.delete(cb); },
    fireCrosshair(bar) { for (const cb of crossCbs) cb(bar); },
    onRendered(cb) { renderCbs.add(cb); return () => renderCbs.delete(cb); },
    fireRendered() { for (const cb of renderCbs) cb(); },
  };
  return bridge;
}

/** faux preview minimal : statuts/instances pilotés (la sonde ne lit QUE ces 3 membres). */
function fakePreview(bridge, src) {
  const a = analyze(src);
  const instances = bridge.types.map((t) => bridge.addInstance(t));
  const listeners = new Set();
  return {
    state: () => ({ status: 'ok', types: [...bridge.types], instances: [...instances] }),
    analysis: () => a,
    onChange: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    _notify: () => { for (const cb of listeners) cb(); },
  };
}

const manualClock = () => {
  const pend = new Map(); let seq = 0;
  return {
    setTimer: (fn) => { const id = ++seq; pend.set(id, fn); return id; },
    clearTimer: (id) => pend.delete(id),
    tick: () => { const fns = [...pend.values()]; pend.clear(); for (const f of fns) f(); },
    count: () => pend.size,
  };
};

const SRC = 'r = rsi(close, 14)\nplot r';
/** la colonne moteur du 1er type (`plot r` nomme sa colonne 'v' — jamais le binding). */
const truthOf = (bridge, t = bridge.types[0]) => {
  const def = bridge.reg[t];
  return def.compute(syntheticCols(), { ...def.defaults })[def.fluxMeta.seriesNames[0]];
};

test('P2 exactitude — les lectures ≡ les colonnes RÉELLEMENT calculées (byte), live = dernière barre', () => {
  const bridge = probeBridge(SRC);
  const preview = fakePreview(bridge, SRC);
  const clock = manualClock();
  const probe = createProbeController({ bridge, preview, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  const st = probe.state();
  assert.equal(st.n, N);
  assert.equal(st.live, true);
  assert.equal(st.bar, N - 1, 'live = dernière barre');
  assert.equal(st.readings.length, 1);
  assert.equal(st.readings[0].name, 'r', 'AFFICHÉ sous le nom du BINDING (la série moteur s’appelle v)');
  // la VÉRITÉ : def.compute directement
  const truth = truthOf(bridge);
  assert.equal(st.readings[0].value, truth[N - 1], 'valeur ≡ colonne calculée (byte)');
  // setBar : valeur exacte à B ; clamp aux bornes
  probe.setBar(20);
  assert.equal(probe.state().readings[0].value, truth[20]);
  probe.setBar(-5);
  assert.equal(probe.state().bar, 0);
  probe.setBar(9999);
  assert.equal(probe.state().bar, N - 1);
  // step ±1 + goLive
  probe.setBar(20); probe.step(1);
  assert.equal(probe.state().bar, 21);
  probe.step(-2);
  assert.equal(probe.state().bar, 19);
  probe.goLive();
  assert.equal(probe.state().live, true);
  assert.equal(probe.state().bar, N - 1);
  // ambient : formaté, sous le nom du BINDING
  assert.equal(probe.ambient().get('r'), fmtVal(truth[N - 1]));
  probe.dispose();
  probe.setBar(5);                                           // terminal
  assert.equal(probe.state().readings.length, 0);
});

test('P2 mapping — seuls les bindings PLOTTÉS ont une valeur ; les defs jamais', () => {
  const src = 'hidden = ema(close, 5)\nr = rsi(close, 14)\ndef f(x) = x + 1\nplot r';
  const bridge = probeBridge(src);
  const preview = fakePreview(bridge, src);
  const probe = createProbeController({ bridge, preview });
  const names = probe.state().readings.map((x) => x.name);
  assert.deepEqual(names, ['r'], 'hidden (non plotté) et f (def) absents');
  assert.equal(probe.ambient().get('hidden'), undefined);
  probe.dispose();
});

test('P2 mapping multi — deux plots (2 defs) + plot composé : chaque binding lit SA colonne (join par span)', () => {
  // 2 statements plot → 2 types ; le join par span de sink route chaque binding vers le bon def
  const src2 = 'a = ema(close, 5)\nb = rsi(close, 14)\nplot a\nplot b';
  const bridge2 = probeBridge(src2);
  const probe2 = createProbeController({ bridge: bridge2, preview: fakePreview(bridge2, src2) });
  const st2 = probe2.state();
  assert.deepEqual(st2.readings.map((x) => x.name).sort(), ['a', 'b']);
  const tA = truthOf(bridge2, bridge2.types[0]);
  const tB = truthOf(bridge2, bridge2.types[1]);
  const val = (nm) => st2.readings.find((x) => x.name === nm).value;
  assert.equal(val('a'), tA[N - 1], 'a lit la colonne du def de « plot a »');
  assert.equal(val('b'), tB[N - 1], 'b lit la colonne du def de « plot b »');
  assert.notEqual(val('a'), val('b'), 'sanity : deux séries distinctes');
  probe2.dispose();
  // plot COMPOSÉ `plot a, b` : colonnes j ↔ exprs[j] du MÊME def
  const src3 = 'a = ema(close, 5)\nb = ema(close, 20)\nplot a, b';
  const bridge3 = probeBridge(src3);
  const probe3 = createProbeController({ bridge: bridge3, preview: fakePreview(bridge3, src3) });
  const st3 = probe3.state();
  assert.deepEqual(st3.readings.map((x) => x.name).sort(), ['a', 'b']);
  const def3 = bridge3.reg[bridge3.types[0]];
  const full3 = def3.compute(syntheticCols(), { ...def3.defaults });
  const [n0, n1] = def3.fluxMeta.seriesNames;
  const val3 = (nm) => st3.readings.find((x) => x.name === nm).value;
  assert.equal(val3('a'), full3[n0][N - 1], 'a ↔ colonne 0');
  assert.equal(val3('b'), full3[n1][N - 1], 'b ↔ colonne 1');
  probe3.dispose();
});

test('P2 crosshair — rafale throttlée (UNE lecture, la DERNIÈRE barre gagne) ; sticky après', () => {
  const bridge = probeBridge(SRC);
  const preview = fakePreview(bridge, SRC);
  const clock = manualClock();
  const probe = createProbeController({ bridge, preview, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  let notified = 0;
  probe.onChange(() => notified++);
  bridge.fireCrosshair(10);
  bridge.fireCrosshair(11);
  bridge.fireCrosshair(12);
  assert.equal(probe.state().bar, N - 1, 'rien avant le tick (throttle trailing)');
  clock.tick();
  assert.equal(probe.state().bar, 12, 'la DERNIÈRE barre de la rafale');
  assert.equal(notified, 1, 'UNE lecture pour la rafale');
  assert.equal(probe.state().live, false, 'sticky : la sonde reste à la barre survolée');
  probe.dispose();
});

test('P2 jumpNext — saute à la prochaine barre VRAIE ; false si aucune ; depuis la barre courante', () => {
  const src = 's = close > open\nplot s';
  const bridge = probeBridge(src);
  const preview = fakePreview(bridge, src);
  const probe = createProbeController({ bridge, preview });
  assert.deepEqual(probe.signalNames(), ['s']);
  const truth = truthOf(bridge);
  // vérité : les indices vrais
  const trues = [];
  for (let i = 0; i < N; i++) if (truth[i] > 0) trues.push(i);
  assert.ok(trues.length >= 2, 'le synthétique a des barres vraies (sanity)');
  probe.setBar(trues[0]);                                    // se placer SUR une vraie
  assert.equal(probe.jumpNext('s'), true);
  assert.equal(probe.state().bar, trues.find((i) => i > trues[0]), 'la PROCHAINE vraie (strictement après)');
  probe.setBar(N - 1);
  assert.equal(probe.jumpNext('s'), false, 'rien après la dernière barre');
  assert.equal(probe.jumpNext('inconnu'), false, 'binding non mappé');
  probe.dispose();
});

test('P2 métamorphique TRANSLATION — série rallongée de k en tête : lecture(B+k) ≡ lecture(B)', () => {
  const K = 7;
  const base = probeBridge(SRC);
  const shifted = probeBridge(SRC, { shift: K });
  const pBase = createProbeController({ bridge: base, preview: fakePreview(base, SRC) });
  const pShift = createProbeController({ bridge: shifted, preview: fakePreview(shifted, SRC) });
  for (const b of [14, 20, 33, N - 1]) {
    pBase.setBar(b);
    pShift.setBar(b + K);
    assert.equal(pShift.state().readings[0].value, pBase.state().readings[0].value, `translation @${b}`);
  }
  pBase.dispose(); pShift.dispose();
});

test('P2 COURSE initiale (e2e réel) — moteur pas encore calculé au refresh : le RETRY borné rattrape SEUL (chart statique, zéro événement)', () => {
  const bridge = probeBridge(SRC);
  bridge.fed = false;                                        // l'instance de preview n'est PAS calculée
  const preview = fakePreview(bridge, SRC);
  const clock = manualClock();
  const probe = createProbeController({ bridge, preview, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  assert.equal(probe.state().n, 0, 'rien de lisible au boot (la course)');
  assert.equal(clock.count(), 1, 'un retry armé');
  clock.tick();                                              // retry 1 : toujours pas calculé → re-armé
  assert.equal(probe.state().n, 0);
  assert.equal(clock.count(), 1, 're-armé (budget borné)');
  bridge.fed = true;                                         // le reRender async atterrit — AUCUN événement émis (chart statique)
  clock.tick();                                              // retry 2 : lisible
  const st = probe.state();
  assert.equal(st.n, N, 'rattrapé PAR LE RETRY seul');
  assert.equal(st.readings.length, 1);
  assert.equal(st.bar, N - 1, 'live');
  assert.equal(clock.count(), 0, 'lisible ⇒ plus aucun retry armé');
  probe.dispose();
  bridge.fireRendered();                                     // post-dispose : inerte
  clock.tick();
  assert.equal(probe.state().readings.length, 0);
});

test('P2 R-B — crosshair PENDANT le chargement : la barre VOULUE est honorée une fois n connu (jamais figée à 0)', () => {
  const bridge = probeBridge(SRC);
  bridge.fed = false;                                        // instance pas encore calculée : n inconnu
  const clock = manualClock();
  const probe = createProbeController({ bridge, preview: fakePreview(bridge, SRC), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  bridge.fireCrosshair(30);
  clock.tick();                                              // throttle → readAt(30) : rien de lisible, barre 30 GARDÉE brute
  assert.equal(probe.state().n, 0);
  bridge.fed = true;
  clock.tick();                                              // retry → apprend n=60 → clamp(30) = 30 ✓
  const st = probe.state();
  assert.equal(st.n, N);
  assert.equal(st.bar, 30, 'la barre survolée est HONORÉE (le mutant clampait à 0)');
  assert.equal(st.live, false);
  probe.dispose();
});

test('P2 R-B — série RACCOURCIE sous une barre fixe : re-clamp + write-back (jamais une barre hors-bornes figée)', () => {
  const bridge = probeBridge(SRC);
  // enveloppe : n rapporté = cut ; toute lecture au-delà = refusée (défensif : la sonde ne
  // doit JAMAIS demander hors-bornes une fois n connu)
  let cut = N;
  const real = bridge.readSeries.bind(bridge);
  bridge.readSeries = (inst, names, a, b) => {
    if (a > cut - 1 || b > cut - 1) return null;
    const w = real(inst, names, a, b);
    return w ? { ...w, n: cut } : null;
  };
  const clock = manualClock();
  const probe = createProbeController({ bridge, preview: fakePreview(bridge, SRC), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  probe.setBar(50);
  assert.equal(probe.state().bar, 50);
  cut = 30;                                                  // switch tf/actif : la série raccourcit
  bridge.fireRendered();
  clock.tick();                                              // rendered → readAt : apprend n=30 → write-back 29
  const st = probe.state();
  assert.equal(st.n, 30);
  assert.equal(st.bar, 29, 'barre sticky RE-CLAMPÉE au frais (le mutant gardait 50 hors-bornes)');
  assert.equal(st.readings.length, 1, 'valeurs lues à la barre re-clampée');
  probe.dispose();
});

test('P2 lecture PARTIELLE (R-A) — une instance servie, l’autre refusée : le retry rattrape (jamais un état bancal figé)', () => {
  const src = 'a = ema(close, 5)\nb = rsi(close, 14)\nplot a\nplot b';
  const bridge = probeBridge(src);
  const real = bridge.readSeries.bind(bridge);
  let blockSecond = true;
  bridge.readSeries = (inst, names, x, y) => (blockSecond && inst.endsWith('#2') ? null : real(inst, names, x, y));
  const clock = manualClock();
  const probe = createProbeController({ bridge, preview: fakePreview(bridge, src), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  assert.deepEqual(probe.state().readings.map((x) => x.name), ['a'], 'lecture PARTIELLE au boot');
  assert.ok(probe.state().n > 0, 'n connu via l’instance servie');
  assert.equal(clock.count(), 1, 'retry armé malgré n > 0 (le mutant n===0 le raterait)');
  blockSecond = false;
  clock.tick();
  assert.deepEqual(probe.state().readings.map((x) => x.name).sort(), ['a', 'b'], 'rattrapé complet');
  assert.equal(clock.count(), 0, 'complet ⇒ plus de retry');
  probe.dispose();
});

test('P2 « rendered » — raccourci événementiel throttlé (charts VIVANTS : ticks live) + budget retry FINI sans chart', () => {
  { // rendered rattrape aussi (avant le retry)
    const bridge = probeBridge(SRC);
    bridge.fed = false;
    const clock = manualClock();
    const probe = createProbeController({ bridge, preview: fakePreview(bridge, SRC), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    bridge.fed = true;
    bridge.fireRendered();
    bridge.fireRendered();                                   // rafale de frames : UN timer de plus (throttle trailing)
    assert.equal(clock.count(), 2, 'retry + throttle rendered');
    clock.tick();
    assert.equal(probe.state().n, N, 'rattrapé');
    probe.dispose();
  }
  { // readSeries à jamais nul : le budget s'épuise, la sonde se tait (jamais un poll infini)
    const bridge = probeBridge(SRC);
    bridge.fed = false;
    const clock = manualClock();
    const probe = createProbeController({ bridge, preview: fakePreview(bridge, SRC), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    for (let i = 0; i < 40 && clock.count() > 0; i++) clock.tick();
    assert.equal(clock.count(), 0, 'budget épuisé — silence');
    assert.equal(probe.state().n, 0);
    probe.dispose();
  }
});

test('P2 bridge muet/fautif — sonde inerte, jamais un throw ; recompile re-résout le mapping', () => {
  { // bridge sans readSeries
    const bridge = probeBridge(SRC);
    delete bridge.readSeries;
    const probe = createProbeController({ bridge, preview: fakePreview(bridge, SRC) });
    assert.equal(probe.state().n, 0);
    assert.equal(probe.ambient(), null);
    probe.dispose();
  }
  { // readSeries qui jette
    const bridge = probeBridge(SRC);
    bridge.readSeries = () => { throw new Error('boom'); };
    const probe = createProbeController({ bridge, preview: fakePreview(bridge, SRC) });
    assert.equal(probe.state().readings.length, 0, 'throw absorbé');
    probe.dispose();
  }
  { // preview change (recompile) → mapping re-résolu
    const bridge = probeBridge(SRC);
    const preview = fakePreview(bridge, SRC);
    const probe = createProbeController({ bridge, preview });
    assert.equal(probe.state().readings.length, 1);
    preview._notify();                                       // statut ok → refresh (pas de crash, mapping stable)
    assert.equal(probe.state().readings.length, 1);
    probe.dispose();
  }
});

// ── inlays ⟦kind · v⟧ (cœur pur M-ide) ──────────────────────────────────────

test('P2 kindInlayMarks — la valeur ambiante s’ajoute au kind ; absente = kind nu', () => {
  const a = analyze('r = rsi(close, 14)\nx = ema(close, 5)\nplot r');
  const bare = kindInlayMarks(a);
  assert.ok(bare.every((m) => !m.label.includes('·')), 'sans ambient : kinds nus');
  const marks = kindInlayMarks(a, new Map([['r', '54.3']]));
  const rMark = marks.find((m) => m.label.includes('54.3'));
  assert.ok(rMark, 'r porte sa valeur');
  assert.match(rMark.label, /⟦osc\(0,100\) · 54\.3⟧/);
  assert.ok(marks.some((m) => !m.label.includes('·')), 'x (non sondé) reste nu');
});

// ── intégration shell (jsdom) ────────────────────────────────────────────────

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, label, timeoutMs = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await pred()) return;
    await wait(20);
  }
  throw new Error(`waitFor timeout : ${label}`);
}

test('P2 shell — strip visible, inlays ⟦kind · v⟧ posés, hover porte la valeur, ◂/▸ pilotent', async () => {
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const store = createScriptStore(memoryKV(), { now: () => Date.now() });
  const rec = await store.create('P2', SRC);
  await store.setCurrent(rec.id);
  const bridge = probeBridge(SRC);
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge, store });
  shell.open();
  await shell._test.opened();
  await waitFor(() => shell._test.preview.state().status === 'ok', 'preview ok');
  await waitFor(() => shell._test.probe.state().n === N, 'sonde alimentée');
  const strip = host.querySelector('.fxe-probe');
  assert.equal(strip.hidden, false, 'bande visible');
  assert.equal(strip.querySelector('.fxe-probe-bar').value, String(N - 1), 'live = dernière barre');
  // inlay ⟦kind · v⟧ posé dans le doc
  const truth = truthOf(bridge);
  await waitFor(() => (host.querySelector('.fxe-inlay')?.textContent ?? '').includes('·'), 'inlay avec valeur');
  assert.ok(host.querySelector('.fxe-inlay').textContent.includes(fmtVal(truth[N - 1])), 'la valeur EXACTE au live');
  // ◂ : barre précédente → inlay re-posé avec la valeur de N-2
  strip.querySelector('.fxe-probe-back').click();
  await waitFor(() => shell._test.probe.state().bar === N - 2, 'step -1');
  await waitFor(() => (host.querySelector('.fxe-inlay')?.textContent ?? '').includes(fmtVal(truth[N - 2])), 'inlay re-posé à B-1');
  // crosshair simulé → la barre suit (throttle réel ~30 ms)
  bridge.fireCrosshair(10);
  await waitFor(() => shell._test.probe.state().bar === 10, 'crosshair → barre 10');
  // « ● » live
  strip.querySelector('.fxe-probe-live').click();
  await waitFor(() => shell._test.probe.state().live === true, 'retour live');
  await shell.dispose();
});

test('P2 shell — bridge sans lectures (fakes P1/M-shell) : bande cachée, zéro régression', async () => {
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const store = createScriptStore(memoryKV(), { now: () => Date.now() });
  let i = 0;
  const shell = await createFluxEditorShell({
    host, getChart: () => undefined, store,
    bridge: { register: () => ({ ok: true, types: ['t0'], skipped: [] }), addInstance: () => `t0#${++i}`, removeInstance: () => {}, invalidate: () => {} },
  });
  shell.open();
  await shell._test.opened();
  await waitFor(() => shell._test.preview.state().status === 'ok', 'preview ok');
  assert.equal(host.querySelector('.fxe-probe').hidden, true, 'bande cachée (aucune lecture possible)');
  await shell.dispose();
});
