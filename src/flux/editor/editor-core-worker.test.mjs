// src/flux/editor/editor-core-worker.test.mjs — P5 : la FAÇADE D3 en mode worker (jsdom).
// FakeLangWorker = handleLangRequest RÉEL livré via l'horloge manuelle (latence pilotable) —
// la fidélité de clone est prouvée ailleurs (LOI-CLONE) ; ici on prouve la FAÇADE : publication
// worker, générations croisées, mort → repli sync SANS PERTE, dispose. Le chemin partagé
// pushToView (garde complétion-pending) est déjà couvert par les suites P1/P2.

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
// jsdom n'implémente pas Range.getClientRects — le cycle de mesure CM6 jette sinon (leçon P1)
const RP = dom.window.Range.prototype;
if (typeof RP.getClientRects !== 'function') {
  RP.getClientRects = function getClientRects() { return { length: 0, item: () => null, [Symbol.iterator]: function* iter() {} }; };
  RP.getBoundingClientRect = function getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }; };
}

const { createFluxEditorCore } = await import('./editor-core.ts');
const { handleLangRequest } = await import('./lang-worker-impl.ts');

// ── harnais : horloge manuelle + FakeLangWorker (analyse réelle, latence pilotée) ──
const makeClock = () => {
  let now = 0, seq = 0;
  const timers = new Map();
  return {
    set: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
    clear: (id) => { timers.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now) { timers.delete(id); t.fn(); }
      }
    },
  };
};

class FakeLangWorker {
  constructor(clock, { latency = 5, dieOnPost = Infinity } = {}) {
    this.clock = clock; this.latency = latency; this.dieOnPost = dieOnPost;
    this.posts = []; this.deliveries = 0; this.terminated = false;
    this.onmessage = null; this.onerror = null; this.onmessageerror = null;
  }
  postMessage(req) {
    this.posts.push(req);
    if (this.posts.length >= this.dieOnPost) { this.clock.set(() => { this.onerror?.(new Error('boom')); }, 1); return; }
    this.clock.set(() => { if (!this.terminated && this.onmessage) { this.deliveries++; this.onmessage({ data: handleLangRequest(req) }); } }, this.latency);
  }
  terminate() { this.terminated = true; }
}

const harness = (workerOpts = {}, coreOpts = {}) => {
  const clock = makeClock();
  const fakes = [];                                           // P6 : la fabrique produit un fake NEUF par appel (setLangWorker(on) re-fabrique)
  const host = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(host);
  const published = [];
  const core = createFluxEditorCore(host, {
    analyzeDelayMs: 120,
    makeLangWorker: 'makeLangWorker' in coreOpts ? coreOpts.makeLangWorker
      : () => { const f = new FakeLangWorker(clock, workerOpts); fakes.push(f); return f; },
    setTimer: clock.set, clearTimer: clock.clear,
  });
  core.onAnalysis((a) => published.push(a.source));
  return { clock, fakes, get fake() { return fakes[0]; }, core, published, host };
};
const settleBoot = (h) => { h.clock.advance(126); };          // debounce 120 + latence 5 du boot

test('P5 façade — mode worker : la frappe publie via le worker (analyse fraîche, tree paresseux)', () => {
  const h = harness();
  assert.equal(h.core.langMode(), 'worker');
  assert.ok(h.core.getAnalysis(), 'analyse initiale SYNC non-nulle dès la construction');
  settleBoot(h);
  const doc = 'x = close\nplot x';
  h.core.setSource(doc);
  h.clock.advance(120);                                       // debounce → requête au worker
  assert.equal(h.fake.posts[h.fake.posts.length - 1].source, doc);
  assert.notEqual(h.core.getAnalysis().source, doc, 'pas encore livré (async)');
  h.clock.advance(5);                                         // latence → livraison
  const a = h.core.getAnalysis();
  assert.equal(a.source, doc, 'analyse fraîche publiée par le worker');
  assert.equal(h.published[h.published.length - 1], doc, 'listeners notifiés');
  assert.ok(!Object.keys(a).includes('tree'), 'tree non-énumérable (réhydraté paresseux)');
  assert.equal(a.tree.length, doc.length, 'tree lisible à la demande (parse local)');
  assert.equal(h.core.langMode(), 'worker', 'toujours worker après un round-trip');
  h.core.dispose();
});

test('P5 façade — générations croisées : la réponse périmée est jetée, la fraîche gagne', () => {
  const h = harness();
  settleBoot(h);
  const before = h.core.getAnalysis().source;
  h.core.setSource('a = close\nplot a');                      // A
  h.clock.advance(120);                                       // requête A en vol (livraison @+5)
  h.core.setSource('b = volume\nplot b');                     // B → gen++ (A devient périmée)
  const fired = h.published.length;
  const delivered = h.fake.deliveries;
  h.clock.advance(120);                                       // livre A (jetée) + poste B
  // R-B NIT : prouver que la réponse A a bien été LIVRÉE au client (pas « jamais arrivée »)
  assert.equal(h.fake.deliveries, delivered + 1, 'la réponse A est réellement passée par onmessage');
  assert.equal(h.core.getAnalysis().source, before, 'la réponse A périmée n’a PAS été publiée');
  assert.equal(h.published.length, fired, 'aucun listener pour une génération croisée');
  h.clock.advance(5);                                         // livraison B
  assert.equal(h.fake.deliveries, delivered + 2, 'la réponse B livrée à son tour');
  assert.equal(h.core.getAnalysis().source, 'b = volume\nplot b', 'la fraîche gagne');
  h.core.dispose();
});

test('P5 façade — mort du worker : repli sync DÉFINITIF, sans perte (le doc courant est re-analysé)', () => {
  const h = harness({ dieOnPost: 2 });                        // le 2e post tue le worker
  settleBoot(h);                                              // post 1 (boot) OK
  assert.equal(h.core.langMode(), 'worker');
  const doc = 'c = rsi(close, 14)\nplot c';
  h.core.setSource(doc);
  h.clock.advance(120);                                       // post 2 → mort programmée @+1
  h.clock.advance(1);                                         // onerror → onDead → repli + re-analyse SYNC
  assert.equal(h.core.langMode(), 'sync', 'repli définitif');
  assert.equal(h.core.getAnalysis().source, doc, 'SANS PERTE : le doc courant est analysé quand même');
  assert.ok(h.fake.terminated, 'worker terminé');
  // et la suite vit en sync, sans worker
  const doc2 = 'd = ema(close, 9)\nplot d';
  h.core.setSource(doc2);
  h.clock.advance(120);
  assert.equal(h.core.getAnalysis().source, doc2, 'la frappe suivante marche en sync');
  assert.equal(h.fake.posts.length, 2, 'plus jamais de post');
  h.core.dispose();
});

test('P5 façade — makeLangWorker:null = sync forcé dès la construction (chemin historique intact)', () => {
  const h = harness({}, { makeLangWorker: null });
  assert.equal(h.core.langMode(), 'sync');
  const doc = 'plot ema(close, 21)';
  h.core.setSource(doc);
  h.clock.advance(120);                                       // pas de latence : publication sync
  assert.equal(h.core.getAnalysis().source, doc);
  assert.equal(h.fakes.length, 0, 'aucun worker fabriqué ni sollicité');
  h.core.dispose();
});

test('P5 façade — dispose : le worker est terminé, plus aucune publication posthume', () => {
  const h = harness({ latency: 50 });
  h.clock.advance(170);                                       // boot : debounce 120 + latence 50
  h.core.setSource('x = close\nplot x');
  h.clock.advance(120);                                       // requête en vol (livraison @+50)
  const before = h.core.getAnalysis().source;
  h.core.dispose();
  h.clock.advance(100);                                       // la livraison arrive post-dispose
  assert.ok(h.fake.terminated);
  assert.equal(h.core.getAnalysis().source, before, 'rien publié après dispose');
});

test('P6 façade — setLangWorker : OFF en plein vol SANS PERTE ; ON = worker NEUF ; honnête sans Worker', () => {
  const h = harness();
  settleBoot(h);
  assert.equal(h.core.langMode(), 'worker');
  // OFF pendant qu'une requête vole : la réponse en vol meurt avec le client → la bascule
  // DOIT re-analyser sync le doc courant (sinon perte)
  const doc = 'w = ema(close, 9)\nplot w';
  h.core.setSource(doc);
  h.clock.advance(120);                                       // requête en vol (livraison @+5 jamais atteinte)
  assert.equal(h.core.setLangWorker(false), 'sync');
  assert.equal(h.core.getAnalysis().source, doc, 'SANS PERTE malgré le vol tué');
  assert.ok(h.fakes[0].terminated, 'ancien worker terminé');
  assert.equal(h.core.setLangWorker(false), 'sync', 'idempotent');
  assert.equal(h.fakes.length, 1, 'pas de re-fabrication en no-op');
  // ON : un worker NEUF est fabriqué, chauffé par la re-analyse immédiate
  assert.equal(h.core.setLangWorker(true), 'worker');
  assert.equal(h.fakes.length, 2, 'worker neuf (jamais réutiliser un terminé)');
  h.clock.advance(5);                                         // la re-analyse ON livre via le neuf
  assert.equal(h.core.getAnalysis().source, doc);
  assert.equal(h.core.langMode(), 'worker');
  // la frappe suivante passe par le worker neuf (2 temps : l'horloge fige un instantané —
  // un timer armé PENDANT l'avance ne tire qu'à l'avance suivante, comme les tests P5)
  const doc2 = 'v = rsi(close, 14)\nplot v';
  h.core.setSource(doc2);
  h.clock.advance(120);
  h.clock.advance(5);
  assert.equal(h.core.getAnalysis().source, doc2);
  assert.equal(h.fakes[1].posts.length >= 2, true, 'le neuf sert');
  h.core.dispose();
  assert.ok(h.fakes[1].terminated, 'dispose termine le worker courant');
});

test('P6 façade — setLangWorker(true) sans Worker constructible : reste sync, honnête', () => {
  const h = harness({}, { makeLangWorker: null });
  assert.equal(h.core.langMode(), 'sync');
  assert.equal(h.core.setLangWorker(true), 'sync', 'demander worker sans fabrique → sync');
  const doc = 'plot ema(close, 21)';
  h.core.setSource(doc);
  h.clock.advance(120);
  assert.equal(h.core.getAnalysis().source, doc, 'et l’analyse vit');
  h.core.dispose();
});
