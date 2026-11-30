// src/flux/editor/editor-shell.test.mjs — M-shell : smoke jsdom du dock (store mémoire +
// bridge fake injectés ; le bridge réel + gestes = e2e). CM6 tourne sous jsdom.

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
// sélection, coordsAtPos) jette sinon en rAF (leçon P1 — uncaught qui poisonne au hasard)
const RP = dom.window.Range.prototype;
if (typeof RP.getClientRects !== 'function') {
  RP.getClientRects = function getClientRects() { return { length: 0, item: () => null, [Symbol.iterator]: function* iter() {} }; };
  RP.getBoundingClientRect = function getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }; };
}

const { createFluxEditorShell, realBridge } = await import('./editor-shell.ts');
const { createScriptStore, memoryKV } = await import('./script-store.ts');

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
const settled = (shell, status = 'ok') => waitFor(() => shell._test.preview.state().status === status, `preview ${status}`);

function fakeBridge() {
  let i = 0;
  const live = new Set();
  return {
    live,
    register: (source, id) => ({ ok: true, types: [`t-${id}`], skipped: [] }),
    addInstance: (t) => { const id = `${t}#${++i}`; live.add(id); return id; },
    removeInstance: (id) => { live.delete(id); },
    invalidate: () => {},
  };
}

async function makeShell() {
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const store = createScriptStore(memoryKV(), { now: () => Date.now() });
  const bridge = fakeBridge();
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge, store });
  return { shell, store, bridge, host };
}

test('M-shell dock — open : script créé + chargé + éditeur monté + preview ok', async () => {
  const { shell, bridge, host } = await makeShell();
  assert.equal(host.hidden, true, 'caché avant open');
  shell.open();
  await settled(shell);
  assert.equal(host.hidden, false);
  assert.ok(host.querySelector('.cm-content'), 'CM6 monté');
  assert.equal(shell._test.core.getSource(), 'plot ema(close, 20)', 'script par défaut chargé');
  assert.equal(shell._test.core.langMode(), 'sync', 'P5 : jsdom sans Worker global → repli sync silencieux');
  assert.equal(shell._test.preview.state().status, 'ok', 'preview verte');
  assert.equal(bridge.live.size, 1, 'instance de preview au chart');
  assert.match(host.querySelector('.fxe-chip').className, /fxe-chip-ok/);
  await shell.dispose();
});

test('M-shell dock — frappe → analyse → chip erreur ; retour valide → ok (dernière-valide gardée)', async () => {
  const { shell, bridge, host } = await makeShell();
  shell.open();
  await settled(shell);
  shell._test.core.setSource('plot nope(close)');
  await settled(shell, 'error');
  assert.match(host.querySelector('.fxe-chip').className, /fxe-chip-error/);
  assert.equal(bridge.live.size, 1, 'dernière valide conservée');
  shell._test.core.setSource('plot rsi(close, 9)');
  await settled(shell);
  assert.match(host.querySelector('.fxe-chip').className, /fxe-chip-ok/);
  await shell.dispose();
});

test('P4 dock — cône typable : casser 1 chaîne sur 2 → chip « ✗ n · cône » + title explicatif ; réparer → ✓', async () => {
  const { shell, host } = await makeShell();
  shell.open();
  await settled(shell);
  shell._test.core.setSource('a = ema(close, 9)\nplot a\nb = rsi(close, 14)\nplot b');
  await settled(shell);
  shell._test.core.setSource('a = ema(close, 9)\nplot a\nb = nope(close, 14)\nplot b');
  await settled(shell, 'error');
  const chip = host.querySelector('.fxe-chip');
  assert.ok(shell._test.preview.state().cone, 'cône actif');
  assert.match(chip.textContent, /✗ \d+ · cône/, 'le chip annonce le cône');
  assert.match(chip.title, /cône typable/, 'le title explique');
  shell._test.core.setSource('a = ema(close, 9)\nplot a\nb = rsi(close, 14)\nplot b');
  await settled(shell);
  assert.match(chip.className, /fxe-chip-ok/);
  assert.equal(shell._test.preview.state().cone, false);
  await shell.dispose();
});

test('M-shell dock — « Ajouter au chart » : commit + preview remplacée ; autosave persiste', async () => {
  const { shell, store, bridge, host } = await makeShell();
  shell.open();
  await settled(shell);
  shell._test.core.setSource('plot rsi(close, 14)');
  await settled(shell);
  const cur = await store.current();
  await waitFor(async () => (await store.load(cur))?.source === 'plot rsi(close, 14)', 'autosave');
  host.querySelector('.fxe-add').click();
  await waitFor(() => shell._test.preview.state().instances.length === 0, 'preview remplacée');
  assert.equal(bridge.live.size, 1, 'l’instance UTILISATEUR remplace la preview');
  assert.equal(shell._test.preview.state().instances.length, 0);
  await shell.dispose();
});

test('M-shell dock — nouveau / renommer / supprimer via le store ; close restaure le focus', async () => {
  const { shell, store, host } = await makeShell();
  shell.open();
  await settled(shell);
  const first = await store.current();
  host.querySelector('.fxe-new').click();
  await waitFor(async () => (await store.current()) !== first, 'nouveau courant');
  const second = await store.current();
  assert.notEqual(second, first, 'nouveau script courant');
  assert.equal((await store.list()).length, 2);
  await store.rename(second, 'Mon script');
  shell.close();
  assert.equal(host.hidden, true);
  await shell.dispose();
});

test('M-shell dock — bascule de script DANS la fenêtre d’autosave : A sauvé, B JAMAIS contaminé (R-C MAJOR)', async () => {
  const { shell, store, host } = await makeShell();
  shell.open();
  await settled(shell);
  const idA = await store.current();
  // éditer A puis BASCULER immédiatement via ＋ (création+ouverture — le VRAI chemin UI ;
  // le timer 400 ms d'A n'a pas tiré au moment de la bascule)
  shell._test.core.setSource('plot rsi(close, 7)');
  await settled(shell);                                      // l'analyse a armé l'autosave pour A
  host.querySelector('.fxe-new').click();
  await waitFor(async () => (await store.current()) !== idA, 'bascule vers le nouveau');
  const idB = await store.current();
  await waitFor(async () => (await store.load(idA))?.source === 'plot rsi(close, 7)', 'A sauvé AVANT la bascule');
  // laisser largement passer la fenêtre : le NOUVEAU ne doit JAMAIS recevoir le texte d'A
  await wait(600);
  assert.equal((await store.load(idB)).source, 'plot ema(close, 20)', 'B intact (pas de hijack cross-script)');
  await shell.dispose();
});

test('P3 dock — fmt formate le doc ; fmt+ persiste la préférence ; format-à-l’ajout committe la forme CANONIQUE', async () => {
  const kv = (await import('./script-store.ts')).memoryKV();
  const mkStore = () => createScriptStore(kv, { now: () => Date.now() });
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const bridge = fakeBridge();
  const registered = [];
  const reg0 = bridge.register.bind(bridge);
  bridge.register = (src, id) => { registered.push({ src, id }); return reg0(src, id); };
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge, store: mkStore() });
  shell.open();
  await waitFor(() => shell._test.preview.state().status === 'ok', 'ok');
  // bouton fmt : le doc devient canonique
  shell._test.core.setSource('plot   ema( close,20 )');
  await waitFor(() => shell._test.preview.state().status === 'ok', 'ok source moche');
  host.querySelector('.fxe-fmt').click();
  assert.equal(shell._test.core.getSource(), 'plot ema(close, 20)', 'formaté canonique');
  // fmt+ : activer + persister ; un NOUVEAU shell sur le MÊME kv restaure l'état
  const auto = host.querySelector('.fxe-fmt-auto');
  assert.equal(auto.getAttribute('aria-pressed'), 'false');
  auto.click();
  assert.equal(auto.getAttribute('aria-pressed'), 'true');
  // format-à-l'ajout : source moche → le COMMIT porte la forme canonique
  shell._test.core.setSource('plot   rsi( close,14 )');
  await waitFor(() => shell._test.preview.state().status === 'ok', 'ok moche 2');
  host.querySelector('.fxe-add').click();
  await waitFor(() => shell._test.preview.state().instances.length === 0, 'preview remplacée');
  const committed = registered.at(-1);
  assert.match(committed.id, /^fxe-/, 'le register du commit');
  assert.equal(committed.src, 'plot rsi(close, 14)', 'la forme CANONIQUE committée');
  assert.equal(shell._test.core.getSource(), 'plot rsi(close, 14)', 'le doc aussi');
  // l'echo d'analyse tardive ne re-préviewe PAS (garde anti-echo, attendue > debounce)
  await wait(400);
  assert.equal(shell._test.preview.state().instances.length, 0, 'aucune preview à côté du commit');
  assert.equal(bridge.live.size, 1, 'seule l’instance committée');
  await shell.dispose();
  // persistance : nouveau shell, même kv → fmt+ restauré pressé
  const host2 = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host2);
  const shell2 = await createFluxEditorShell({ host: host2, getChart: () => undefined, bridge: fakeBridge(), store: mkStore() });
  shell2.open();
  await waitFor(() => host2.querySelector('.fxe-fmt-auto').getAttribute('aria-pressed') === 'true', 'préférence restaurée');
  await shell2.dispose();
});

test('M-shell dock — Échap ferme ; dispose flushe l’autosave en attente', async () => {
  const { shell, store, host } = await makeShell();
  shell.open();
  await settled(shell);
  host.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(host.hidden, true, 'Échap ferme');
  shell.open();
  await shell._test.opened();                                // le RECHARGEMENT async du re-open est fini
  shell._test.core.setSource('plot close');
  // dispose IMMÉDIAT — l'analyse (120 ms) n'a pas tourné, l'autosave n'est PAS armé :
  // le flush inconditionnel doit quand même persister le tampon
  await shell.dispose();
  const cur = await store.current();
  assert.equal((await store.load(cur)).source, 'plot close', 'dispose a flushé l’autosave');
  // et CLOSE flushe aussi (le tampon n'est jamais perdu à la ré-ouverture)
  const kv2 = createScriptStore(memoryKV(), { now: () => Date.now() });
  const host2 = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host2);
  const { createFluxEditorShell: mk2 } = await import('./editor-shell.ts');
  const s2 = await mk2({ host: host2, getChart: () => undefined, bridge: fakeBridge(), store: kv2 });
  s2.open();
  await waitFor(() => s2._test.preview.state().status === 'ok', 's2 ok');
  s2._test.core.setSource('plot open');
  await waitFor(() => s2._test.preview.state().status === 'ok' && s2._test.core.getSource() === 'plot open', 's2 tapé');
  s2.close();                                                // flush au close
  const cur2 = await kv2.current();
  await waitFor(async () => (await kv2.load(cur2))?.source === 'plot open', 'close a flushé');
  await s2.dispose();
});

// ── P6 : palette ⌘K + leçons + doc-popover + go-to-def ──────────────────────

test('P6 shell — ⌘K ouvre la palette ; « Formater » normalise le doc ; Échap-palette laisse le dock ouvert', async () => {
  const { shell, host } = await makeShell();
  shell.open();
  await settled(shell);
  shell._test.core.setSource('plot   ema(close,20)');
  host.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(shell._test.palette.isOpen(), true, '⌘K/Ctrl-K ouvre');
  const input = host.querySelector('.fxe-palette-input');
  input.value = 'formater le doc';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.equal(shell._test.palette.isOpen(), false, 'fermée après exécution');
  assert.equal(shell._test.core.getSource(), 'plot ema(close, 20)', 'formaté par l’action');
  shell._test.palette.open();
  const inp2 = host.querySelector('.fxe-palette-input');
  inp2.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(shell._test.palette.isOpen(), false);
  assert.equal(host.hidden, false, 'le dock survit à l’Échap de la palette');
  // l’action worker existe avec un libellé VIVANT, et reste honnête sans Worker (jsdom)
  shell._test.palette.open();
  const inp3 = host.querySelector('.fxe-palette-input');
  inp3.value = 'service de langage';
  inp3.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  const first = host.querySelector('.fxe-palette-sel .fxe-palette-label');
  assert.match(first.textContent, /sync → worker/, 'libellé vivant (jsdom = sync)');
  inp3.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.equal(shell._test.core.langMode(), 'sync', 'honnête : pas de Worker constructible');
  await shell.dispose();
});

test('P6 shell — leçon : panneau ✓/✗ vivant au fil des analyses ; « Repartir » crée un NOUVEAU script', async () => {
  const { shell, store, host } = await makeShell();
  shell.open();
  await settled(shell);
  assert.equal(shell._test.lesson.open('rsi-borne'), true);
  assert.equal(shell._test.lesson.open('inconnue'), false, 'id inconnu refusé');
  const aside = host.querySelector('.fxe-lesson');
  assert.equal(aside.hidden, false);
  assert.match(host.querySelector('.fxe-lesson-title').textContent, /RSI/);
  await waitFor(() => shell._test.lesson.state()?.status === 'todo', 'todo sur le script par défaut');
  shell._test.core.setSource('r = rsi(close, 14)\nplot r');
  await waitFor(() => shell._test.lesson.state()?.status === 'done', 'done après la solution');
  assert.match(host.querySelector('.fxe-lesson-status').textContent, /objectif atteint/);
  shell._test.core.setSource('r = nope(');
  await waitFor(() => shell._test.lesson.state()?.status === 'errors', 'errors sur doc cassé');
  const before = (await store.list()).length;
  host.querySelector('.fxe-lesson-load').click();
  await waitFor(async () => (await store.list()).length === before + 1, 'script créé');
  await waitFor(() => shell._test.core.getSource().startsWith('// Leçon'), 'départ chargé');
  const cur = await store.current();
  const item = (await store.list()).find((x) => x.id === cur);
  assert.match(item.name, /Leçon : Un RSI borné/, 'script nommé d’après la leçon');
  host.querySelector('.fxe-lesson-close').click();
  assert.equal(aside.hidden, true);
  assert.equal(shell._test.lesson.activeId(), null);
  await shell.dispose();
});

test('P12 shell — figure de leçon : injectée UNE fois (role=img + aria-label), identité préservée aux analyses, reset à la fermeture', async () => {
  const { shell, host } = await makeShell();
  shell.open();
  await settled(shell);
  assert.ok(shell._test.lesson.open('rsi-borne'));
  const fig = host.querySelector('.fxe-lesson-fig');
  assert.equal(fig.hidden, false, 'figure visible avec la leçon');
  assert.equal(fig.getAttribute('role'), 'img', 'a11y PAR figure');
  assert.ok((fig.getAttribute('aria-label') ?? '').length > 10, 'libellé accessible réel');
  const svg1 = fig.querySelector('svg');
  assert.ok(svg1?.classList.contains('fxe-fig-rsi-borne'), 'figure de la leçon RSI');
  assert.equal(svg1.getAttribute('aria-hidden'), 'true', 'le SVG lui-même est décoratif');
  // une nouvelle ANALYSE ne re-crée pas le nœud (identité préservée — les animations CSS
  // ne re-jouent pas à chaque frappe)
  shell._test.core.setSource('r = rsi(close, 14)\nplot r');
  await waitFor(() => shell._test.lesson.state()?.status === 'done', 'leçon résolue');
  assert.equal(fig.querySelector('svg'), svg1, 'le SVG n’est PAS ré-injecté à chaque analyse');
  // changer de leçon → la figure SUIT
  assert.ok(shell._test.lesson.open('croisement'));
  await waitFor(() => !!fig.querySelector('svg')?.classList.contains('fxe-fig-croisement'), 'figure de la 2e leçon');
  const svgBefore = fig.querySelector('svg');
  // fermer → conteneur NETTOYÉ (jamais un role="img" périmé sous le panneau caché — passe 2)
  host.querySelector('.fxe-lesson-close').click();
  assert.equal(fig.hidden, true, 'figure cachée à la fermeture');
  assert.equal(fig.querySelector('svg'), null, 'DOM de la figure vidé');
  assert.equal(fig.getAttribute('role'), null, 'role retiré');
  // rouvrir la MÊME leçon → ré-injection RÉELLE (nouveau nœud — mord sur le reset lastFigId
  // ET sur le nettoyage : sans les deux, l'ancien nœud subsisterait ou rien ne serait injecté)
  assert.ok(shell._test.lesson.open('croisement'));
  const svgAfter = fig.querySelector('svg');
  assert.ok(svgAfter?.classList.contains('fxe-fig-croisement'), 'ré-ouverture ré-injecte la même leçon');
  assert.notEqual(svgAfter, svgBefore, 'nouveau nœud (animations re-jouées)');
  await shell.dispose();
});

test('P12 shell — les 6 leçons ouvertes tour à tour : figure conforme à CHAQUE leçon (parité vivante dans le shell)', async () => {
  const { shell, host } = await makeShell();
  shell.open();
  await settled(shell);
  const { LESSONS } = await import('./lessons.ts');
  for (const l of LESSONS) {
    assert.ok(shell._test.lesson.open(l.id), l.id);
    const svg = host.querySelector('.fxe-lesson-fig svg');
    assert.ok(svg?.classList.contains(`fxe-fig-${l.id}`), `figure de ${l.id}`);
  }
  await shell.dispose();
});

test('P12 shell — « Montrer la solution » : remplit le golden (révélation à la demande), statut → done ; un undo restaure la tentative', async () => {
  const { shell, host } = await makeShell();
  shell.open();
  await settled(shell);
  const { LESSONS } = await import('./lessons.ts');
  const l = LESSONS.find((x) => x.id === 'periode-reglable');
  assert.ok(shell._test.lesson.open(l.id));
  // la tentative de l'apprenant (incomplète)
  shell._test.core.setSource('r = rsi(close, 14)\nplot r');
  await waitFor(() => shell._test.lesson.state()?.status === 'todo', 'todo : pas encore d’input()');
  const attempt = shell._test.core.getSource();
  // révéler → le golden EXACT remplit l'éditeur, la leçon passe done
  host.querySelector('.fxe-lesson-solution').click();
  assert.equal(shell._test.core.getSource(), l.golden, 'le golden exact est dans l’éditeur');
  await waitFor(() => shell._test.lesson.state()?.status === 'done', 'solution révélée → done');
  // révélation ISOLÉE (isolateHistory) : un seul undo restaure la tentative même si les
  // setSource se coalescent temporellement (jamais un travail perdu par la révélation)
  const { undo } = await import('@codemirror/commands');
  undo(shell._test.core.view);
  assert.equal(shell._test.core.getSource(), attempt, 'un undo ramène la tentative de l’apprenant');
  await shell.dispose();
});

test('P12 shell — révéler la solution ne CRÉDITE pas le flip novice (chargement programmatique)', async () => {
  const { shell, host, store } = await makeShell();
  shell.open();
  await settled(shell);
  assert.ok(shell._test.lesson.open('periode-reglable'));
  const cur = await store.current();
  host.querySelector('.fxe-lesson-solution').click();
  // ★ status===done PROUVE qu'une analyse a jugé le golden : le flip novice (même passe
  // onAnalysis) a donc été DÉCIDÉ à ce point — s'il devait tirer, il aurait tiré ICI.
  await waitFor(() => shell._test.lesson.state()?.status === 'done', 'done (une analyse a tourné)');
  // le flip persiste le pref de façon ASYNC (void setPref) : marge FRANCHE au-delà du débounce
  // (120 ms) + microtasks du store, pour que l'absence de flip soit un vrai négatif (jamais un
  // faux négatif de timing — prouvé mordant : neutraliser loadedSource=golden vire au rouge)
  await wait(250);
  assert.notEqual(await store.getPref(`novice:${cur}`), '1', 'voir la solution ne gradue pas le mode novice');
  await shell.dispose();
});

test('P6 shell — doc-popover (renderer du hover) + Échap-capture ; go-to-def sélectionne le nameSpan', async () => {
  const { shell, host } = await makeShell();
  shell.open();
  await settled(shell);
  const src = 'abc = ema(close, 20)\nplot abc';
  shell._test.core.setSource(src);
  await waitFor(() => shell._test.core.getAnalysis()?.source === src, 'analyse fraîche');
  shell._test.core.view.dispatch({ selection: { anchor: 7 } });   // dans « ema »
  shell._test.palette.open();
  const input = host.querySelector('.fxe-palette-input');
  input.value = 'documentation';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  const pop = host.querySelector('.fxe-doc-pop');
  assert.ok(pop, 'popover posée');
  assert.match(pop.textContent, /exponentielle/i, 'carte doc du symbole (résolveur du hover)');
  host.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(host.querySelector('.fxe-doc-pop'), null, 'Échap ferme la pop');
  assert.equal(host.hidden, false, 'le dock reste ouvert (capture + preventDefault)');
  const pos = src.lastIndexOf('abc') + 1;
  shell._test.core.view.dispatch({ selection: { anchor: pos } });
  shell._test.palette.open();
  const inp2 = host.querySelector('.fxe-palette-input');
  inp2.value = 'aller';
  inp2.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  inp2.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  const sel = shell._test.core.view.state.selection.main;
  assert.equal(sel.from, 0, 'sélection posée sur le nameSpan du binding');
  assert.equal(sel.to, 3);
  await shell.dispose();
});

test('P6 shell — « Insérer un exemple » : appendu en fin de doc, curseur après, séparateur correct', async () => {
  const { shell, host } = await makeShell();
  shell.open();
  await settled(shell);
  shell._test.core.setSource('plot close');
  shell._test.palette.open();
  const input = host.querySelector('.fxe-palette-input');
  input.value = 'exemple rsi';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  const top = host.querySelector('.fxe-palette-sel .fxe-palette-label');
  assert.match(top.textContent, /Exemple \(fonction\) : rsi/, 'le fuzzy remonte la fiche rsi');
  input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  const out = shell._test.core.getSource();
  assert.match(out, /^plot close\n.+rsi/s, 'exemple appendu avec séparateur');
  assert.ok(out.endsWith('\n'), 'newline final');
  await shell.dispose();
});

test('P6 shell — ouvrir la palette FERME un doc-pop ouvert (R-D : empilement)', async () => {
  const { shell, host } = await makeShell();
  shell.open();
  await settled(shell);
  const src = 'x = ema(close, 20)\nplot x';
  shell._test.core.setSource(src);
  await waitFor(() => shell._test.core.getAnalysis()?.source === src, 'analyse fraîche');
  shell._test.core.view.dispatch({ selection: { anchor: 5 } });   // dans « ema »
  shell._test.palette.open();
  const input = host.querySelector('.fxe-palette-input');
  input.value = 'documentation';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.ok(host.querySelector('.fxe-doc-pop'), 'pop ouverte');
  // ⌘K rouvre la palette → la pop doit être FERMÉE (jamais peinte par-dessus l'overlay)
  host.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(shell._test.palette.isOpen(), true);
  assert.equal(host.querySelector('.fxe-doc-pop'), null, 'doc-pop fermée à l’ouverture palette');
  shell._test.palette.close();
  await shell.dispose();
});

// ── P7 : registre NOVICE (§10.1/D7) ─────────────────────────────────────────
const WARN_DOC = 's = rsi(close, 14) > 150\nplot close';           // vert, 1 WarnLit (150 hors bornes osc)
const ERRWARN_DOC = 's = rsi(close, 14) > 150\nplot nope(close)';  // 1 erreur + 1 WarnLit
const warnMark = (host) => host.querySelector('.cm-lintRange-warning');
const errMark = (host) => host.querySelector('.cm-lintRange-error');

test('P7 novice — masqué avant réussite : erreurs SEULES au lint ; le seed pristine ne flippe pas', async () => {
  const { shell, store, host } = await makeShell();
  shell.open();
  await settled(shell);
  const cur = await store.current();
  assert.notEqual(await store.getPref(`novice:${cur}`), '1', 'le seed vert PRISTINE ne compte pas (jour 1)');
  shell._test.core.setSource(ERRWARN_DOC);
  await settled(shell, 'error');
  await waitFor(() => errMark(host), 'squiggle erreur posé');
  assert.equal(warnMark(host), null, 'le warning est MASQUÉ (novice)');
  await shell.dispose();
});

test('P7 novice — réussite (vert + ÉDITÉ) → flag persistant + révélation immédiate ; chip ⚠ suit', async () => {
  const { shell, store, host } = await makeShell();
  shell.open();
  await settled(shell);
  const cur = await store.current();
  shell._test.core.setSource(WARN_DOC);                      // vert ET édité → flip
  await settled(shell);
  await waitFor(async () => (await store.getPref(`novice:${cur}`)) === '1', 'flag persistant écrit');
  await waitFor(() => /⚠1/.test(host.querySelector('.fxe-chip').textContent), 'chip révèle ⚠1');
  await waitFor(() => warnMark(host), 'squiggle warning révélé');
  shell._test.core.setSource(ERRWARN_DOC);                   // et il RESTE révélé en état d'erreur
  await settled(shell, 'error');
  await waitFor(() => errMark(host) && warnMark(host), 'erreur + warning tous deux affichés');
  await shell.dispose();
});

test('P7 novice — PAR SCRIPT : A réussi révèle, B neuf masque ; persistance à travers un autre shell', async () => {
  const kv = memoryKV();
  const mkStore = () => createScriptStore(kv, { now: () => Date.now() });
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const s1 = await createFluxEditorShell({ host, getChart: () => undefined, bridge: fakeBridge(), store: mkStore() });
  s1.open();
  await waitFor(() => s1._test.preview.state().status === 'ok', 's1 ok');
  const idA = await s1._test.store.current();
  s1._test.core.setSource(WARN_DOC);                         // A réussit
  await waitFor(async () => (await s1._test.store.getPref(`novice:${idA}`)) === '1', 'A flaggé');
  host.querySelector('.fxe-new').click();                    // B neuf (seed pristine)
  await waitFor(async () => (await s1._test.store.current()) !== idA, 'B courant');
  s1._test.core.setSource(ERRWARN_DOC);
  await waitFor(() => s1._test.preview.state().status === 'error', 'B en erreur');
  await waitFor(() => errMark(host), 'erreur B posée');
  assert.equal(warnMark(host), null, 'B jamais réussi → warning masqué (par-script)');
  await s1.dispose();
  // un AUTRE shell, même KV : A révèle d'emblée (flag persistant)
  const host2 = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host2);
  const s2 = await createFluxEditorShell({ host: host2, getChart: () => undefined, bridge: fakeBridge(), store: mkStore() });
  s2.open();
  await s2._test.opened();
  const sel2 = host2.querySelector('.fxe-scripts');
  sel2.value = idA;
  sel2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  await waitFor(async () => (await s2._test.store.current()) === idA, 'A rouvert');
  s2._test.core.setSource(ERRWARN_DOC);
  await waitFor(() => s2._test.preview.state().status === 'error', 'A en erreur');
  await waitFor(() => errMark(host2) && warnMark(host2), 'A : warning visible d’emblée (flag relu)');
  await s2.dispose();
});

test('P7 novice — pristine-à-warnings : PAS de flip sans édition, chip ⚠ masqué ; une édition verte flippe', async () => {
  // un script SAUVÉ avec warnings mais jamais flaggé (préparé par le store) : le boot l'analyse
  // vert mais NON-ÉDITÉ → pas de flip, chip ✓ SANS ⚠, lint sans warning — la ceinture chip est réelle
  const kv = memoryKV();
  const store = createScriptStore(kv, { now: () => Date.now() });
  const rec = await store.create();
  await store.save(rec.id, WARN_DOC);
  await store.setCurrent(rec.id);
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge: fakeBridge(), store });
  shell.open();
  await settled(shell);
  assert.notEqual(await store.getPref(`novice:${rec.id}`), '1', 'pristine : pas de flip');
  assert.ok(!/⚠/.test(host.querySelector('.fxe-chip').textContent), 'chip ✓ sans ⚠ (masque)');
  assert.equal(warnMark(host), null, 'lint sans warning');
  shell._test.core.setSource(WARN_DOC + '\n// édité');       // édition → vert → flip
  await waitFor(async () => (await store.getPref(`novice:${rec.id}`)) === '1', 'flip après édition verte');
  await waitFor(() => warnMark(host), 'warning révélé');
  await shell.dispose();
});

test('P7 novice — toggle « tout montrer » : révèle sur jamais-réussi, persiste, re-masque ; libellé palette vivant', async () => {
  const { shell, store, host } = await makeShell();
  shell.open();
  await settled(shell);
  shell._test.core.setSource(ERRWARN_DOC);
  await settled(shell, 'error');
  await waitFor(() => errMark(host), 'erreur posée');
  assert.equal(warnMark(host), null, 'masqué au départ');
  host.querySelector('.fxe-novice').click();
  await waitFor(() => warnMark(host), 'toggle ON → warning révélé sans réussite');
  assert.equal(await store.getPref('noviceShowAll'), '1', 'pref globale persistée');
  shell._test.palette.open();
  const input = host.querySelector('.fxe-palette-input');
  input.value = 'avertissements';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.match(host.querySelector('.fxe-palette-sel .fxe-palette-label').textContent, /revenir au masque/, 'libellé vivant (ON)');
  shell._test.palette.close();
  host.querySelector('.fxe-novice').click();
  await waitFor(() => !warnMark(host), 'toggle OFF → re-masqué');
  assert.equal(await store.getPref('noviceShowAll'), '0');
  await shell.dispose();
});

// ── P9 : barre de tokens mobile ─────────────────────────────────────────────

test('P9 shell — forceTokenBar : barre montée + classe coarse ; PICK réel insère dans le doc CM6, focus préservé', async () => {
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const store = createScriptStore(memoryKV(), { now: () => Date.now() });
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge: fakeBridge(), store, forceTokenBar: true });
  shell.open();
  await settled(shell);
  assert.ok(host.classList.contains('fxe-coarse'), 'classe jumelle du média posée');
  const bar = host.querySelector('.fxe-tokenbar');
  assert.ok(bar, 'barre montée');
  // curseur en fin de doc vide-ligne : la barre expose des candidats après le débounce
  shell._test.core.setSource('');
  await waitFor(() => {
    shell._test.tokenBar()?.refresh();
    return host.querySelectorAll('.fxe-chip-token').length > 0;
  }, 'chips rendues sur doc vide (tête de statement)');
  const labels = [...host.querySelectorAll('.fxe-chip-token')].map((c) => c.textContent);
  assert.ok(labels.includes('plot'), `les verbes de tête sont là (${labels.slice(0, 6).join(',')})`);
  // tap « plot » : insertion réelle dans le doc, curseur après
  const chip = [...host.querySelectorAll('.fxe-chip-token')].find((c) => c.textContent === 'plot');
  chip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.equal(shell._test.core.getSource(), 'plot', 'le pick a inséré');
  assert.equal(shell._test.core.view.state.selection.main.head, 4, 'curseur après l’insertion');
  // la signature s'ancre dans la barre quand on entre dans un appel
  shell._test.core.setSource('x = ema(');
  shell._test.core.view.dispatch({ selection: { anchor: 8 } });
  await waitFor(() => {
    shell._test.tokenBar()?.refresh();
    const sig = host.querySelector('.fxe-tokenbar-sig');
    return sig && !sig.hidden && /ema\(/.test(sig.textContent);
  }, 'signature ancrée dans la barre');
  await shell.dispose();
  assert.equal(host.querySelector('.fxe-tokenbar'), null, 'dispose retire la barre');
});

test('P9 shell — sans coarse (défaut jsdom) : AUCUNE barre, aucune classe — zéro coût desktop', async () => {
  const { shell, host } = await makeShell();
  shell.open();
  await settled(shell);
  assert.equal(host.querySelector('.fxe-tokenbar'), null);
  assert.equal(host.classList.contains('fxe-coarse'), false);
  assert.equal(shell._test.tokenBar(), null);
  await shell.dispose();
});

test('P9 shell — le mot PARTIEL filtre les chips (miroir CM6) : « pl » → plot en tête, jamais 19 keywords', async () => {
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const store = createScriptStore(memoryKV(), { now: () => Date.now() });
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge: fakeBridge(), store, forceTokenBar: true });
  shell.open();
  await settled(shell);
  shell._test.core.setSource('pl');
  shell._test.core.view.dispatch({ selection: { anchor: 2 } });
  await waitFor(() => {
    shell._test.tokenBar()?.refresh();
    const labels = [...host.querySelectorAll('.fxe-chip-token')].map((c) => c.textContent);
    return labels.length > 0 && labels.every((l) => l.startsWith('pl'));
  }, 'chips filtrées par le préfixe');
  const labels = [...host.querySelectorAll('.fxe-chip-token')].map((c) => c.textContent);
  assert.ok(labels.includes('plot'), `plot présent (${labels.join(',')})`);
  // mot vide → liste large à nouveau
  shell._test.core.setSource('');
  await waitFor(() => {
    shell._test.tokenBar()?.refresh();
    return host.querySelectorAll('.fxe-chip-token').length >= 10;
  }, 'liste large sans mot');
  await shell.dispose();
});

test('P9 shell — R-B : un pick PÉRIMÉ (doc allongé sous le from) est refusé — jamais d’écrasement', async () => {
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const store = createScriptStore(memoryKV(), { now: () => Date.now() });
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge: fakeBridge(), store, forceTokenBar: true });
  shell.open();
  await settled(shell);
  // chips rendues pour un doc court…
  shell._test.core.setSource('plot em');
  shell._test.core.view.dispatch({ selection: { anchor: 7 } });
  await waitFor(() => { shell._test.tokenBar()?.refresh(); return host.querySelectorAll('.fxe-chip-token').length > 0; }, 'chips posées');
  const chip = [...host.querySelectorAll('.fxe-chip-token')][0];
  // …puis le doc s'ALLONGE (frappe programmatique rapide) SANS refresh de la barre : le span
  // [from, head] n'est plus un mot — le pick doit REFUSER (validation d'ident, miroir validFor)
  shell._test.core.view.dispatch({ changes: { from: 7, to: 7, insert: ' close' }, selection: { anchor: 13 } });
  const before = shell._test.core.getSource();
  chip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.equal(shell._test.core.getSource(), before, 'le pick périmé est un no-op (jamais « zeta » sur « em close »)');
  await shell.dispose();
});

// ── P10 : multi-onglets (2 shells, même KV + hub de canaux) ─────────────────
const makeHub = () => {
  const channels = new Set();
  return {
    channel() {
      const ch = { onmessage: null, postMessage(msg) { for (const o of channels) if (o !== ch) o.onmessage?.({ data: msg }); }, close() { channels.delete(ch); } };
      channels.add(ch);
      return ch;
    },
  };
};
const makeLocks = () => {
  const queues = new Map();
  return { request(name, _o, cb) { const prev = queues.get(name) ?? Promise.resolve(); const run = prev.then(cb); queues.set(name, run.catch(() => undefined)); return run; } };
};
async function twinShells(wrapStoreA) {
  const kv = memoryKV();
  const hub = makeHub();
  const locks = makeLocks();
  const mk = async (wrap) => {
    const host = dom.window.document.createElement('section');
    dom.window.document.body.appendChild(host);
    let store = createScriptStore(kv, { now: () => Date.now(), locks, channel: hub.channel() });
    if (wrap) store = wrap(store);
    const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge: fakeBridge(), store });
    shell.open();
    await waitFor(() => shell._test.preview.state().status === 'ok', 'twin ok');
    return { shell, host, store };
  };
  const a = await mk(wrapStoreA);
  await a.shell._test.opened();
  const b = await mk();
  await b.shell._test.opened();
  return { a, b, kv };
}

test('P10 shell — rename DISTANT : la liste de l’autre onglet se rafraîchit (le <select> montre le nouveau nom)', async () => {
  const { a, b } = await twinShells();
  const cur = await b.store.current();
  await b.store.rename(cur, 'Renommé ailleurs');
  await waitFor(() => [...a.host.querySelectorAll('.fxe-scripts option')].some((o) => o.textContent === 'Renommé ailleurs'), 'liste de A rafraîchie');
  await a.shell.dispose();
  await b.shell.dispose();
});

test('P10 shell — script courant modifié ailleurs, tampon PROPRE : recharge SILENCIEUSE (pas de bandeau)', async () => {
  const { a, b } = await twinShells();
  assert.equal(await a.store.current(), await b.store.current(), 'les 2 onglets sur le MÊME script');
  const cur = await a.store.current();
  // B édite PAR SON ÉDITEUR (flux réel) — son autosave écrit puis broadcast
  b.shell._test.core.setSource('plot rsi(close, 14)');
  await waitFor(async () => (await b.store.load(cur))?.source === 'plot rsi(close, 14)', 'autosave B a écrit');
  await waitFor(() => a.shell._test.core.getSource() === 'plot rsi(close, 14)', 'A rechargé silencieusement');
  assert.equal(a.host.querySelector('.fxe-remote').hidden, true, 'aucun bandeau');
  await a.shell.dispose();
  await b.shell.dispose();
});

test('P10 shell — tampon SALE : bandeau, doc INTACT ; [Recharger] → version distante ; [Garder] → dernier-écrit-gagne', async () => {
  // B est DISPOSÉ après le setup : les écritures-choc passent par SON store (canal vivant,
  // le store injecté survit au dispose du shell) — sans autosave B concurrent, la séquence
  // est DÉTERMINISTE (leçon sonde : un B vivant ré-écrase fidèlement son propre tampon,
  // c'est le dernier-écrit-gagne documenté, pas un défaut)
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  await b.shell.dispose();
  // A tape (sale — son autosave n'a pas tiré) puis l'autre onglet écrit
  a.shell._test.core.setSource('plot ema(close, 9)');
  await b.store.save(cur, 'plot rsi(close, 14)');
  await waitFor(() => !a.host.querySelector('.fxe-remote').hidden, 'bandeau visible');
  assert.equal(a.shell._test.core.getSource(), 'plot ema(close, 9)', 'le doc local est INTACT');
  // fenêtre d'ABSENCE (analyse 120 + autosave 400 + marge) : pendant le conflit, l'autosave
  // local est SUSPENDU — la version distante n'est PAS clobbée avant le choix (bug vu en e2e
  // réel : le timer du tampon sale tirait entre le choc et le clic)
  await wait(700);
  assert.equal((await a.store.load(cur))?.source, 'plot rsi(close, 14)', 'autosave suspendu : le store garde la version distante');
  // [Recharger] → la version OFFERTE (pendingRemote) remplace le doc, bandeau caché ;
  // reloadCurrent désarme tout timer résiduel et le garde de persist (≡ lastPersisted)
  // bloque toute écriture-fantôme ultérieure. Le bouton avait le focus : il est RENDU à
  // l'éditeur quand le bandeau disparaît (R-B a11y — jamais un focus perdu sur <body>)
  const reloadBtn = a.host.querySelector('.fxe-remote-reload');
  reloadBtn.focus();
  reloadBtn.click();
  await waitFor(() => a.shell._test.core.getSource() === 'plot rsi(close, 14)', 'rechargé');
  assert.equal(a.host.querySelector('.fxe-remote').hidden, true);
  await waitFor(() => a.host.contains(dom.window.document.activeElement) && !!dom.window.document.activeElement?.closest('.cm-editor'), 'focus rendu à l’éditeur');
  await waitFor(async () => (await a.store.load(cur))?.source === 'plot rsi(close, 14)', 'le store reste la version distante (pas d’écriture périmée)');
  // fenêtre d'ABSENCE (analyse 120 ms + autosave 400 ms + marge) : aucune écriture périmée
  // ne tire APRÈS coup — l'oracle primaire est le désarmement sync dans reloadCurrent
  await wait(700);
  assert.equal((await a.store.load(cur))?.source, 'plot rsi(close, 14)', 'toujours la version distante après la fenêtre d’autosave');
  // re-salir, re-choc, [Garder] → bandeau soldé + commit IMMÉDIAT de la version locale
  a.shell._test.core.setSource('plot ema(close, 21)');
  await b.store.save(cur, 'plot rsi(close, 7)');
  await waitFor(() => !a.host.querySelector('.fxe-remote').hidden, 're-bandeau');
  a.host.querySelector('.fxe-remote-keep').click();
  assert.equal(a.host.querySelector('.fxe-remote').hidden, true, '[Garder] solde le bandeau');
  assert.equal(a.shell._test.core.getSource(), 'plot ema(close, 21)', 'doc local gardé');
  await waitFor(async () => (await a.store.load(cur))?.source === 'plot ema(close, 21)', '[Garder] committe la version locale (dernier-écrit-gagne)');
  await a.shell.dispose();
});

test('P10 shell — micro-fenêtre pré-bandeau : [Recharger] restaure la version OFFERTE même si le store a été clobbé', async () => {
  // Simule la course perdue vue en e2e réel : un autosave local parti AVANT la suspension
  // clobbe le store APRÈS l'affichage du bandeau — pendingRemote garantit que [Recharger]
  // rend quand même la version offerte, la RÉ-ANCRE dans le store et annonce la convergence.
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  await b.shell.dispose();
  a.shell._test.core.setSource('plot ema(close, 9)');
  await b.store.save(cur, 'plot rsi(close, 14)');
  await waitFor(() => !a.host.querySelector('.fxe-remote').hidden, 'bandeau');
  await a.store.save(cur, 'plot ema(close, 9)');             // clobber via le store de A (pas d'écho vers soi)
  a.host.querySelector('.fxe-remote-reload').click();
  await waitFor(() => a.shell._test.core.getSource() === 'plot rsi(close, 14)', 'la version OFFERTE restaurée au doc');
  await waitFor(async () => (await a.store.load(cur))?.source === 'plot rsi(close, 14)', 'et ré-ancrée dans le store');
  await a.shell.dispose();
});

test('P10 shell — offre GELÉE PÉRIMÉE (lag IDB inter-connexions) : [Recharger] prend le store FRAIS, pas l’offre (revue 6 MAJOR)', async () => {
  // Vraies connexions IDB par onglet : l'annonce peut précéder la VISIBILITÉ de l'écriture —
  // le load de handleRemote lit alors l'avant-dernière version et pendingRemote gèle une
  // offre plus vieille que le commit annoncé. Miroir jsdom : le load de A sert la version
  // RETARDÉE une fois, pendant l'annonce.
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  await b.shell.dispose();
  a.shell._test.core.setSource('plot ema(close, 9)');        // sale
  const origLoad = a.store.load.bind(a.store);
  let lagServed = false;
  a.store.load = async (id) => {
    const r = await origLoad(id);
    if (!lagServed && r && r.source === 'plot wma(close, 30)') {
      lagServed = true;                                      // la connexion de A « retarde » d'un commit
      return { ...r, source: 'plot rsi(close, 14)' };
    }
    return r;
  };
  await b.store.save(cur, 'plot rsi(close, 14)');            // 1er choc (offre légitime rsi14)
  await waitFor(() => !a.host.querySelector('.fxe-remote').hidden, 'bandeau');
  await b.store.save(cur, 'plot wma(close, 30)');            // 2e choc — le load de A servira ENCORE rsi14
  await waitFor(() => lagServed, 'la lecture retardée a eu lieu (pendingRemote gelé périmé)');
  a.store.load = origLoad;                                   // la connexion « rattrape »
  a.host.querySelector('.fxe-remote-reload').click();
  await waitFor(() => a.shell._test.core.getSource() === 'plot wma(close, 30)', '[Recharger] rend le commit ANNONCÉ, jamais l’offre périmée');
  assert.equal(a.host.querySelector('.fxe-remote').hidden, true, 'bandeau soldé');
  await waitFor(async () => (await a.store.load(cur))?.source === 'plot wma(close, 30)', 'le store reste frais (aucun ré-ancrage régressif)');
  await a.shell.dispose();
});

test('P10 shell — [Garder] avec tampon ramené ≡ lastPersisted (undo) : « ma version » gagne quand même (commit forcé)', async () => {
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  const seed = a.shell._test.core.getSource();
  await b.shell.dispose();
  a.shell._test.core.setSource('plot ema(close, 9)');
  await b.store.save(cur, 'plot rsi(close, 14)');
  await waitFor(() => !a.host.querySelector('.fxe-remote').hidden, 'bandeau');
  a.shell._test.core.setSource(seed);                        // undo : tampon redevenu ≡ lastPersisted
  a.host.querySelector('.fxe-remote-keep').click();
  assert.equal(a.host.querySelector('.fxe-remote').hidden, true, 'conflit soldé');
  await waitFor(async () => (await a.store.load(cur))?.source === seed, 'commit forcé : le garde de persist ne bloque pas [Garder]');
  await a.shell.dispose();
});

test('P10 shell — l’autre onglet écrit EXACTEMENT le texte local : conflit auto-soldé, tampon compté PROPRE', async () => {
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  await b.shell.dispose();
  a.shell._test.core.setSource('plot ema(close, 9)');
  await b.store.save(cur, 'plot rsi(close, 14)');
  await waitFor(() => !a.host.querySelector('.fxe-remote').hidden, 'bandeau');
  await b.store.save(cur, 'plot ema(close, 9)');             // l'autre onglet converge sur MON texte
  await waitFor(() => a.host.querySelector('.fxe-remote').hidden, 'bandeau auto-soldé (état convergent)');
  // le tampon est désormais PROPRE : un nouveau choc distant recharge SILENCIEUSEMENT
  await b.store.save(cur, 'plot wma(close, 30)');
  await waitFor(() => a.shell._test.core.getSource() === 'plot wma(close, 30)', 'recharge silencieuse post-convergence');
  assert.equal(a.host.querySelector('.fxe-remote').hidden, true, 'jamais de bandeau sur tampon propre');
  await a.shell.dispose();
});

test('P10 shell — SWITCH de script PENDANT un conflit = [Garder] implicite : frappes committées, bandeau soldé (revue 2 MAJOR)', async () => {
  // Quitter le script conflité via le <select> REMPLACE le doc CM6 : ne pas flusher perdrait
  // les frappes (invariant n°1) — le flush committe donc la version locale, comme close/dispose.
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  const other = await a.store.create('Refuge', 'plot close');
  await b.shell.dispose();
  a.shell._test.core.setSource('plot ema(close, 9)');        // sale
  await b.store.save(cur, 'plot rsi(close, 14)');            // choc distant
  await waitFor(() => !a.host.querySelector('.fxe-remote').hidden, 'bandeau');
  const sel = a.host.querySelector('.fxe-scripts');
  await waitFor(() => [...sel.options].some((o) => o.value === other.id), 'liste à jour (refreshList du choc)');
  sel.value = other.id;
  sel.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  await waitFor(() => a.shell._test.core.getSource() === 'plot close', 'switché sur le refuge');
  assert.equal(a.host.querySelector('.fxe-remote').hidden, true, 'le switch a soldé le conflit');
  await waitFor(async () => (await a.store.load(cur))?.source === 'plot ema(close, 9)', '[Garder] implicite : la version locale du script quitté est committée (jamais des frappes perdues)');
  await a.shell.dispose();
});

test('P10 shell — [＋] Nouveau avec create() qui REJETTE (KV fautif) : aucun crash, le script courant reste', async () => {
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  await b.shell.dispose();
  const orig = a.store.create.bind(a.store);
  a.store.create = () => Promise.reject(new Error('QuotaExceededError (simulé)'));
  a.host.querySelector('.fxe-new').click();
  // fenêtre d'absence : une rejection non gérée ferait échouer le run node --test entier
  await wait(50);
  assert.equal(await a.store.current(), cur, 'le script courant est inchangé');
  a.store.create = orig;
  await a.shell.dispose();
});

test('P10 shell — « Repartir du début » (leçon) avec create() qui REJETTE : aucun crash, le script courant reste', async () => {
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  await b.shell.dispose();
  assert.ok(a.shell._test.lesson.open('rsi-borne'), 'leçon ouverte');
  const orig = a.store.create.bind(a.store);
  a.store.create = () => Promise.reject(new Error('QuotaExceededError (simulé)'));
  a.host.querySelector('.fxe-lesson-load').click();
  // fenêtre d'absence : une rejection non gérée ferait échouer le run node --test entier
  await wait(50);
  assert.equal(await a.store.current(), cur, 'le script courant est inchangé');
  a.store.create = orig;
  await a.shell.dispose();
});

test('P10 shell — dispose PENDANT un conflit : les frappes locales ne sont jamais perdues (le flush écrit)', async () => {
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  await b.shell.dispose();
  a.shell._test.core.setSource('plot ema(close, 9)');
  await b.store.save(cur, 'plot rsi(close, 14)');
  await waitFor(() => !a.host.querySelector('.fxe-remote').hidden, 'bandeau');
  await a.shell.dispose();                                   // fermé sans choisir → politique : le local gagne
  assert.equal((await b.store.load(cur))?.source, 'plot ema(close, 9)', 'le flush du dispose écrit la version locale (frappes préservées)');
});

test('P10 shell — tampon JAMAIS édité : le flush (dispose) n’émet AUCUNE écriture-fantôme qui clobberait un choc distant', async () => {
  // Classe prouvée par sonde en suite complète : l'autosave d'init de A (capture = seed) tirait
  // APRÈS l'écriture distante et ré-écrivait le seed par-dessus — puis [Recharger] relisait le
  // seed. Repro DÉTERMINISTE sans course de timer : le choc et le dispose partent dans la même
  // rafale — flushSave lit la source SYNC (seed ≡ lastPersisted) → le garde doit skipper ;
  // sans garde, l'écriture seed se sérialise DERRIÈRE le choc (verrou FIFO) et le clobbe.
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  await b.shell.dispose();
  const shock = b.store.save(cur, 'plot rsi(close, 14)');
  const gone = a.shell.dispose();
  await Promise.all([shock, gone]);
  assert.equal((await b.store.load(cur))?.source, 'plot rsi(close, 14)', 'la version distante SURVIT au flush d’un tampon non édité');
});

test('P10 shell — le script COURANT supprimé ailleurs : bascule propre sur un autre (ou création)', async () => {
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  const other = await b.store.create('Refuge', 'plot close');
  await b.store.remove(cur);
  // ⚠ meta:current est PARTAGÉ : B.remove le supprime — l'oracle attend l'ATTERRISSAGE réel
  await waitFor(async () => (await a.store.current()) === other.id, 'A a basculé sur le script restant');
  assert.equal(a.shell._test.core.getSource(), 'plot close', 'le doc de A est le refuge');
  await a.shell.dispose();
  await b.shell.dispose();
});

test('P10 shell — dispose : désabonné RÉELLEMENT (compteur à zéro) ; un save distant post-dispose est inerte', async () => {
  // R-B : l'oracle DOM seul est aveugle (dispose vide innerHTML de toute façon) — compter
  // les abonnements via un wrap de onRemote prouve le désabonnement lui-même
  const subs = new Set();
  const { a, b } = await twinShells((st) => {
    const orig = st.onRemote.bind(st);
    st.onRemote = (cb) => { subs.add(cb); const un = orig(cb); return () => { subs.delete(cb); un(); }; };
    return st;
  });
  const cur = await a.store.current();
  assert.equal(subs.size, 1, 'le shell A est abonné à son store');
  await a.shell.dispose();
  assert.equal(subs.size, 0, 'dispose a DÉSABONNÉ (oracle direct)');
  await b.store.save(cur, 'plot rsi(close, 5)');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(a.host.querySelector('.fxe-remote'), null, 'DOM du shell A démonté, aucun bandeau fantôme');
  await b.shell.dispose();
});

test('P10 shell — KV fautif : un save qui REJETTE est absorbé (autosave/flush), retry au prochain édit', async () => {
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const store = createScriptStore(memoryKV(), { now: () => Date.now() });
  let failNext = false;
  const origSave = store.save.bind(store);
  store.save = (id, src) => {
    if (failNext) { failNext = false; return Promise.reject(new Error('QuotaExceededError (simulé)')); }
    return origSave(id, src);
  };
  const shell = await createFluxEditorShell({ host, getChart: () => undefined, bridge: fakeBridge(), store });
  shell.open();
  await shell._test.opened();
  const cur = await store.current();
  const seed = shell._test.core.getSource();
  failNext = true;
  shell._test.core.setSource('plot ema(close, 9)');
  // dispose → flushSave → persist → save REJETTE : persist avale, dispose NE JETTE PAS
  // (une rejection non gérée ferait échouer le run node --test tout entier)
  await shell.dispose();
  assert.equal((await store.load(cur))?.source, seed, 'l’écriture a réellement échoué (le rejet a eu lieu)');
  // retry : nouveau shell sur le même store — le tampon rechargé (seed) puis édité s’écrit
  const shell2 = await createFluxEditorShell({ host, getChart: () => undefined, bridge: fakeBridge(), store });
  shell2.open();
  await shell2._test.opened();
  shell2._test.core.setSource('plot ema(close, 21)');
  await waitFor(async () => (await store.load(cur))?.source === 'plot ema(close, 21)', 'retry réussi après le rejet');
  await shell2.dispose();
});

test('P10 shell — [Recharger] avec ré-ancrage qui REJETTE (KV fautif) : doc = version offerte, bandeau soldé, zéro rejection', async () => {
  const { a, b } = await twinShells();
  const cur = await a.store.current();
  await b.shell.dispose();
  a.shell._test.core.setSource('plot ema(close, 9)');
  await b.store.save(cur, 'plot rsi(close, 14)');
  await waitFor(() => !a.host.querySelector('.fxe-remote').hidden, 'bandeau');
  await a.store.save(cur, 'plot ema(close, 9)');             // clobber micro-fenêtre simulée
  const orig = a.store.save.bind(a.store);
  a.store.save = () => Promise.reject(new Error('QuotaExceededError (simulé)'));
  a.host.querySelector('.fxe-remote-reload').click();
  await waitFor(() => a.shell._test.core.getSource() === 'plot rsi(close, 14)', 'doc = version offerte malgré le rejet du ré-ancrage');
  assert.equal(a.host.querySelector('.fxe-remote').hidden, true, 'bandeau soldé (le flux a continué)');
  a.store.save = orig;
  await a.shell.dispose();
});


test('r8A-2/r9 — realBridge DÉLÈGUE : id reçu, RÉFÉRENCE identique, le cb VOYAGE, le off() est celui du service', async () => {
  // r9 B9-1 : « la VALEUR ressort » ne tenait que bars — un objet trafiqué (sinkColumns:0,
  // optDiag perdu) survivait et ÉTEIGNAIT la 5ᵉ ligne en prod. L'IDENTITÉ subsume tout.
  // r9 A-2 : calls.sub ne prouvait pas que le cb REÇU voyage — un substitut () => {} passait.
  // r10 A-1 puis r11 B-1 : le fait est DÉGELÉ EXPRÈS — le freeze ne fermait que le trafic
  // qui PROPAGE (une écriture avalée par un try local, l'idiome maison, passait : le
  // gardien vivait dans la FIXTURE, pas dans une ASSERTION). La parade prouvée (A9 r11-B) :
  // objet ordinaire + SNAPSHOT + deepEqual APRÈS les appels — l'écriture ATTERRIT et se
  // VOIT, avalée ou pas ; et fwd-mutate meurt sur une jambe NOMMÉE, plus un TypeError.
  const FACT = { bars: 1961, mixedBars: 34, sinkColumns: 2, liveChecked: true, realDataChecked: false, optDiag: 'optimiseur écarté (gate) : test' };
  // r12 A-1/B-1 puis r13 : la fixture UNIQUE laissait passer l'écriture CONDITIONNELLE.
  // Le quantificateur r12 (« tout prédicat mono-champ tire ») était FAUX — réfuté par
  // exécution (bars===99999 et mixedBars===0 sont mono-champ et survivaient : deux valeurs
  // épuisent un BOOLÉEN, jamais un numérique). LA FORME HONNÊTE EST L'ÉNUMÉRATION D'ÉTATS :
  //   FACT  = browser-nominal (live✓, real✗, diag présent)
  //   FACT2 = complément booléen (live✗, real✓, diag présent, numériques changés)
  //   FACT3 = ÉTAT PROD data (live✓, real✓ — la paire que wasm.ts écrit — SANS optDiag,
  //           l'état NOMINAL : les deux premières l'avaient, optDiag===undefined survivait)
  // Les booléens sont ÉPUISÉS (2 champs × 2 valeurs) ; numériques et chaîne ne sont couverts
  // que SUR CES VALEURS — un prédicat de VALEUR hors de cet espace ne TIRE jamais, mais son
  // CONTACT est journalisé (fwd-vread le prouve) ; seul un prédicat SANS CONTACT reste hors
  // d'atteinte dynamique (r15 B-3 : la version antérieure disait « inobservable » tout court
  // — fausse depuis fwd-vread). Canal set — récrit r16 (A-3 ≡ B-3), la « preuve » r15 était
  // fausse DEUX fois : « aucun champ ne partage sa valeur entre les 3 » (live t/f/t partage
  // 2 à 2) et « une écriture préservante exige une LECTURE » (réfutée par exécution : un
  // littéral id-conditionnel égal à la valeur d'UNE fixture écrit sans lire). La borne
  // VRAIE, mesurée : aucun CHAMP ne porte une valeur commune aux TROIS fixtures (r17-A :
  // la version r16 avait perdu le mot CHAMP — la valeur true, elle, est dans les trois ;
  // le partage 2-à-2 par champ est inoffensif — un littéral aveugle diffère d'AU MOINS une
  // fixture, dont le SNAP rougit) ; trap set ABLATÉ, une écriture receveur=proxy retombe
  // sur [[GetOwnProperty]] + [[DefineOwnProperty]] du Proxy, JOURNALISÉS (gOPD+defP —
  // mesuré r16-B) ; et une écriture à receveur ÉTRANGER n'atteint le fait QUE si le
  // receveur y RE-DÉLÈGUE (proxy du fait : le SNAP rougit alors — mesuré r17-A ; un
  // receveur SANS LIEN ne l'atteint pas, [[Set]] la pose sur le receveur) — elle a SA
  // dent, fwd-recvset. Les jambes SNAP voient Symbol, coercition, -0 et proto PARCE QUE
  // node:assert/strict (deepEqual ≡ deepStrictEqual, import :5) — /strict PORTE cette
  // borne-là ; les clés-chaîne NEUVES, elles, sont vues MÊME en assert lâche (r17-A —
  // la version r16 les attribuait à /strict, mesuré faux).
  // La délégation prod est UNE ligne ; la table du handoff la garde.
  const FACT2 = { bars: 2513, mixedBars: 250, sinkColumns: 1, liveChecked: false, realDataChecked: true, optDiag: 'optimiseur écarté (gate) : autre' };
  const FACT3 = { bars: 977, mixedBars: 21, sinkColumns: 3, liveChecked: true, realDataChecked: true };
  const SNAP = { ...FACT };
  const SNAP2 = { ...FACT2 };
  const SNAP3 = { ...FACT3 };
  // r13-B, LE remède qui ferme la CLASSE entière (remède MESURÉ par la revue : prod intacte,
  // le bi-champ survivant meurt) : une écriture CONDITIONNELLE exige une LECTURE — le shim
  // est une délégation AVEUGLE, il ne lit JAMAIS le fait. Journal de CONTACTS par Proxy —
  // r15 A-2 : 5 traps de lecture ne suffisaient PAS (preventExtensions scellait le fait sans
  // trace, isExtensible/isFrozen lisaient sans trace — 43/43 verts mesurés) ; 11/11 armés.
  const lus = [];
  // r16 A-1 : le VERROU TEMPOREL — la phrase quantifie sur CONTACT = canaux × TEMPS. Le jeu
  // attend UN tour de macro-tâche avant de juger (un contact différé d'un tour atterrit AVANT
  // les jambes) ; finJeu fait JETER tout contact plus tardif DANS SA TÂCHE et RE-LÈVE dans
  // une macro-tâche NEUVE (r19 A-1 : un try local du shim AVALAIT le jet direct — exit 0,
  // 43/43, 0 uncaught, 0 CONTACT DIFFÉRÉ mesuré, alors qu'en prod il n'y a pas de proxy et
  // rien à avaler : le dégât frappe ; la tâche neuve échappe à TOUT try du shim) — l'event
  // loop ne peut pas se vider avec un timer REF en attente, donc un contact in-process finit
  // toujours par journaliser, rougir une jambe, ou jeter. BORNE DITE (côté temps, classe ouverte) : un
  // différé qui ne se déclenche JAMAIS in-process n'est vu par personne — inoffensif ici ;
  // mais un timer unref() ou plus long que la vie du process de test peut mourir muet EN NODE
  // et frapper EN NAVIGATEUR (pas d'unref côté window) — hors d'atteinte de tout test à durée
  // finie ; la jambe borne sa revendication à l'in-process pour cette raison.
  let finJeu = false;
  const toc = (canal) => { if (finJeu) { const m = 'CONTACT DIFFÉRÉ post-jeu : ' + canal; setTimeout(() => { throw new Error(m); }, 0); throw new Error(m); } lus.push(canal); };
  const espion = (nom, obj) => new Proxy(obj, {
    get(t, p, r) { toc(nom + '.' + String(p)); return Reflect.get(t, p, r); },
    getOwnPropertyDescriptor(t, p) { toc(nom + '.gOPD.' + String(p)); return Reflect.getOwnPropertyDescriptor(t, p); },
    ownKeys(t) { toc(nom + '.ownKeys'); return Reflect.ownKeys(t); },
    has(t, p) { toc(nom + '.has.' + String(p)); return Reflect.has(t, p); },                            // r14 A-1 : l'opérateur in était INVISIBLE (trap absent = délégation silencieuse)
    getPrototypeOf(t) { toc(nom + '.getProto'); return Reflect.getPrototypeOf(t); },                    // r14 A-1 : idem getPrototypeOf
    set(t, p, v, r) { toc(nom + '.set.' + String(p)); return Reflect.set(t, p, v, r); },                // r15 A-2 : 11/11 traps — un objet ordinaire non appelable n'a QUE ces canaux ; r16 A-2 : le RECEVEUR voyage — l'espion r15 le jetait et une écriture à receveur ÉTRANGER atterrissait sur le FAIT : l'espion fabriquait le dégât qu'il dénonçait (en prod le fait restait INTACT) ; receveur transmis ⇒ set a SA dent (fwd-recvset)
    defineProperty(t, p, d) { toc(nom + '.defP.' + String(p)); return Reflect.defineProperty(t, p, d); }, // (ECMA-262) : la classe des CANAUX est FINIE — fermeture structurelle,
    deleteProperty(t, p) { toc(nom + '.del.' + String(p)); return Reflect.deleteProperty(t, p); },      // plus jamais par liste de cas cités
    setPrototypeOf(t, p) { toc(nom + '.setProto'); return Reflect.setPrototypeOf(t, p); },
    isExtensible(t) { toc(nom + '.isExt'); return Reflect.isExtensible(t); },                           // r15 A-2 : isExtensible/isFrozen échappaient (43/43 verts, lus vide, mesuré)
    preventExtensions(t) { toc(nom + '.prevExt'); return Reflect.preventExtensions(t); },               // r15 A-2 : preventExtensions SCELLAIT le fait délégué SANS journal (mesuré)
  });
  const P1 = espion('F1', FACT), P2 = espion('F2', FACT2), P3 = espion('F3', FACT3);
  const calls = { fact: [], sub: 0, unsub: 0 };
  let cbTenuParLeService = null;
  const fakeService = {
    gateFactOf(id) { calls.fact.push(id); return id === 'px10' ? P2 : id === 'px11' ? P3 : P1; },
    onCompileSettled(cb) { calls.sub++; cbTenuParLeService = cb; return () => { calls.unsub++; }; },
  };
  const bridge = realBridge(() => undefined, () => fakeService, () => {});
  const f = bridge.gateFact('px9');
  const f2 = bridge.gateFact('px10');                       // r11 A-2 : un id LITTÉRAL égal au premier survivait — DEUX ids distincts l'excluent
  const f3 = bridge.gateFact('px11');                       // r13 : l'ÉTAT PROD (live✓ real✓, sans diag)
  assert.deepEqual(calls.fact, ['px9', 'px10', 'px11'], 'gateFact délégué au service avec CHAQUE id REÇU — jamais un littéral (des ids DISTINCTS, r11 A-2), jamais null local');
  assert.equal(f, P1, 'la RÉFÉRENCE du service ressort IDENTIQUE — délégation pure, ni copie ni filtrage (un champ trafiqué ou perdu casse ICI)');
  assert.equal(f2, P2, 'la 2ᵉ référence aussi — la délégation est pure pour CHAQUE appel');
  assert.equal(f3, P3, 'la 3ᵉ aussi — y compris l\'état PROD (live✓ real✓, optDiag ABSENT)');
  let cbDuPanneauEntendu = 0;
  const off = bridge.onCompileSettled(() => cbDuPanneauEntendu++);
  assert.equal(calls.sub, 1, 'onCompileSettled délégué au service');
  cbTenuParLeService();
  assert.equal(cbDuPanneauEntendu, 1, 'le cb du panneau EST ENTENDU quand le service règle — un substitut SOURD casse ici (r10 B-2 : un wrapper fidèle passe, l\'EFFET est le contrat)');
  off();
  assert.equal(calls.unsub, 1, 'le désabonnement AGIT sur le service — un off() SOURD casse ici (wrapper fidèle admis : l\'effet est le contrat)');
  // r11 B-1 : l'intégrité se VÉRIFIE, elle ne se suppose pas — un trafic SUR PLACE (même
  // avalé par un try du shim) atterrit sur FACT et casse ICI, nommément.
  // r16 A-1 : le jeu attend UN tour de macro-tâche AVANT de juger — un contact différé
  // (queueMicrotask, then, setTimeout 0) atterrit AVANT ces jambes au lieu d'échapper à
  // l'instantané synchrone ; au-delà du tour, le verrou finJeu jette dans la tâche fautive.
  await new Promise((resoudre) => { setTimeout(resoudre, 0); });
  assert.deepEqual(FACT, SNAP, 'le FAIT du service n\'a pas été TRAFIQUÉ EN PLACE par le shim — aucun champ écrasé ni perdu, écriture avalée ou pas, SYNCHRONE ou DIFFÉRÉE d\'un tour (r16)');
  assert.deepEqual(FACT2, SNAP2, 'le fait COMPLÉMENTAIRE non plus — une écriture CONDITIONNÉE à un prédicat booléen tire sous l\'une des fixtures (r13 : les booléens sont ÉPUISÉS, les numériques couverts sur les valeurs énumérées)');
  assert.deepEqual(FACT3, SNAP3, 'le fait ÉTAT-PROD non plus — la paire (live✓, real✓) que wasm.ts écrit et l\'optDiag ABSENT (l\'état nominal) sont dans l\'énumération (r13)');
  assert.deepEqual(lus, [], 'le shim n\'a AUCUN CONTACT avec le fait — délégation AVEUGLE : l\'espion journalise les 11/11 traps d\'un objet ordinaire (get/gOPD/ownKeys/has/getProto/set/defP/del/setProto/isExt/prevExt — ECMA-262 n\'en définit pas d\'autre pour un non-appelable), le jeu attend UN TOUR de macro-tâche avant de juger et le verrou finJeu fait jeter tout contact plus tardif dans sa propre tâche (r16 : le contact DIFFÉRÉ échappait à l\'instantané synchrone) ; HORS CONTACT il ne reste que la forme, épuisée par les 3 fixtures ÉNUMÉRÉES et les ids distincts sous node:assert/strict — /strict porte la borne : Symbol, coercition, -0, proto (les clés-chaîne neuves : vues même en lâche, r17) ; borne STRUCTURELLE côté canaux et côté temps in-process, ÉNUMÉRÉE côté valeurs (classe ouverte, r13/r15/r16)');
  finJeu = true;  // r16 A-1 : le verrou — un contact différé au-delà du tour attendu jette
  // désormais DANS SA TÂCHE (l'event loop ne se vide pas avec un timer en attente : le
  // contact in-process ne peut pas attendre la mort du process pour frapper en silence).
});
