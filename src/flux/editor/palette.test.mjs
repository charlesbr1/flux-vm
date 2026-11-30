// src/flux/editor/palette.test.mjs — P6 : la palette (fuzzy + machine DOM/clavier).
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<body></body>', { url: 'https://x.test/' });
for (const k of ['document', 'window', 'HTMLElement', 'Element', 'Node', 'KeyboardEvent', 'MouseEvent']) {
  if (!(k in globalThis) || ['document', 'window'].includes(k)) {
    try { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true }); } catch { /* readonly */ }
  }
}

const { fuzzyScore, rankActions, createPalette } = await import('./palette.ts');

// ── fuzzy : matrice ──────────────────────────────────────────────────────────

test('P6 fuzzy — sous-séquence : match/non-match, casse, requête vide', () => {
  assert.equal(fuzzyScore('', 'quoi que ce soit'), 0);
  assert.notEqual(fuzzyScore('fmt', 'ForMaTer le document'), null, 'insensible à la casse');
  assert.equal(fuzzyScore('xyz', 'formater'), null, 'pas une sous-séquence');
  assert.equal(fuzzyScore('formaterx', 'formater'), null, 'requête plus longue que les hits');
  assert.notEqual(fuzzyScore('fld', 'formater le document'), null, 'sous-séquence éparse');
});

test('P6 fuzzy — ordre : tête > frontière > éparpillé ; consécutif récompensé', () => {
  const head = fuzzyScore('for', 'formater');
  const mid = fuzzyScore('for', 'informel');
  assert.ok(head !== null && mid !== null && head > mid, 'match en tête > match interne');
  const boundary = fuzzyScore('doc', 'ouvrir la doc');
  const scattered = fuzzyScore('doc', 'validation obscure du calcul');
  assert.ok(boundary !== null && scattered !== null && boundary > scattered, 'frontière de mot > éparpillé');
  const consec = fuzzyScore('ema', 'ema');
  const gappy = fuzzyScore('ema', 'exemplaire');
  assert.ok(consec !== null && gappy !== null && consec > gappy, 'consécutif > troué');
});

test('P6 rankActions — label plein, hint à demi ; stable ; exclusion des non-matchs', () => {
  const A = { id: 'a', label: 'Formater le document', run() {} };
  const B = { id: 'b', label: 'Nouveau script', hint: 'formater ?', run() {} };
  const C = { id: 'c', label: 'Zorglub', run() {} };
  const r = rankActions([C, B, A], 'format');
  assert.deepStrictEqual(r.map((x) => x.id), ['a', 'b'], 'label gagne, hint suit, non-match exclu');
  const tie = rankActions([{ id: '1', label: 'aaa', run() {} }, { id: '2', label: 'aaa', run() {} }], 'aaa');
  assert.deepStrictEqual(tie.map((x) => x.id), ['1', '2'], 'stable à score égal');
});

// ── DOM/clavier ──────────────────────────────────────────────────────────────

const key = (el, k, init = {}) => {
  const e = new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
};
const harness = (mkActions) => {
  const host = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(host);
  const ran = [];
  const actions = mkActions ?? (() => [
    { id: 'fmt', label: 'Formater le document', run: () => ran.push('fmt') },
    { id: 'new', label: 'Nouveau script', run: () => ran.push('new') },
    { id: 'doc', label: 'Documentation du symbole', run: () => ran.push('doc') },
  ]);
  const pal = createPalette({ host, getActions: actions });
  const input = host.querySelector('.fxe-palette-input');
  const items = () => [...host.querySelectorAll('.fxe-palette-item')].map((li) => li.querySelector('.fxe-palette-label').textContent);
  return { host, pal, input, items, ran };
};

test('P6 palette — open : rendu complet, focus champ, requête remise à zéro', () => {
  const h = harness();
  assert.equal(h.pal.isOpen(), false);
  h.pal.open();
  assert.equal(h.pal.isOpen(), true);
  assert.equal(h.items().length, 3);
  assert.equal(dom.window.document.activeElement, h.input, 'focus dans le champ');
  h.input.value = 'form';
  h.input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.deepStrictEqual(h.items(), ['Formater le document']);
  h.pal.close();
  h.pal.open();
  assert.equal(h.input.value, '', 'requête remise à zéro à l’ouverture');
  assert.equal(h.items().length, 3);
  h.pal.dispose();
});

test('P6 palette — clavier : ↓/↑ enroulés, Enter exécute la sélection PUIS ferme', () => {
  const h = harness();
  h.pal.open();
  key(h.input, 'ArrowDown');
  key(h.input, 'ArrowDown');
  const sel = h.host.querySelector('.fxe-palette-sel .fxe-palette-label').textContent;
  assert.equal(sel, 'Documentation du symbole');
  key(h.input, 'ArrowDown');                                  // enroule vers le haut
  assert.equal(h.host.querySelector('.fxe-palette-sel .fxe-palette-label').textContent, 'Formater le document');
  key(h.input, 'ArrowUp');                                    // enroule vers le bas
  assert.equal(h.host.querySelector('.fxe-palette-sel .fxe-palette-label').textContent, 'Documentation du symbole');
  key(h.input, 'Enter');
  assert.deepStrictEqual(h.ran, ['doc']);
  assert.equal(h.pal.isOpen(), false, 'fermée après exécution');
  h.pal.dispose();
});

test('P6 palette — Échap : ferme SANS exécuter, preventDefault + stopPropagation (le dock survit)', () => {
  const h = harness();
  let hostSaw = 0;
  h.host.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) hostSaw++; });
  h.pal.open();
  const e = key(h.input, 'Escape');
  assert.equal(h.pal.isOpen(), false);
  assert.deepStrictEqual(h.ran, []);
  assert.equal(e.defaultPrevented, true);
  assert.equal(hostSaw, 0, 'le gestionnaire Échap du dock ne voit rien d’actionnable');
  h.pal.dispose();
});

test('P6 palette — souris : mousedown sur un item exécute ; backdrop ferme sans exécuter', () => {
  const h = harness();
  h.pal.open();
  const li = h.host.querySelectorAll('.fxe-palette-item')[1];
  li.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  assert.deepStrictEqual(h.ran, ['new']);
  assert.equal(h.pal.isOpen(), false);
  h.pal.open();
  h.pal.el.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  assert.equal(h.pal.isOpen(), false, 'backdrop ferme');
  assert.deepStrictEqual(h.ran, ['new'], 'sans exécuter');
  h.pal.dispose();
});

test('P6 palette — getActions frais à chaque ouverture (libellés vivants) + cap de rendu 40', () => {
  let n = 0;
  const h = harness(() => {
    n++;
    return Array.from({ length: 120 }, (_, i) => ({ id: `a${i}`, label: n === 1 ? `Alpha ${i}` : `Beta ${i}`, run() {} }));
  });
  h.pal.open();
  assert.equal(h.items().length, 40, 'rendu borné (le fuzzy est le chemin)');
  assert.match(h.items()[0], /^Alpha/);
  h.pal.close();
  h.pal.open();
  assert.match(h.items()[0], /^Beta/, 're-évalué à l’ouverture');
  h.pal.dispose();
});

test('P6 palette — état vide + dispose retire le DOM et les listeners', () => {
  const h = harness();
  h.pal.open();
  h.input.value = 'zzzzzz';
  h.input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(h.items().length, 0);
  assert.ok(h.host.querySelector('.fxe-palette-empty'), 'ligne « aucune commande »');
  key(h.input, 'Enter');                                      // Enter sur vide : no-op sûr (ferme)
  assert.deepStrictEqual(h.ran, []);
  h.pal.dispose();
  assert.equal(h.host.querySelector('.fxe-palette'), null, 'DOM retiré');
});

test('P6 palette — restauration du focus à la fermeture (opener reconnecté)', () => {
  const h = harness();
  const btn = dom.window.document.createElement('button');
  dom.window.document.body.appendChild(btn);
  btn.focus();
  h.pal.open();
  assert.notEqual(dom.window.document.activeElement, btn);
  h.pal.close();
  assert.equal(dom.window.document.activeElement, btn, 'focus rendu à l’ouvreur');
  btn.remove();
  h.pal.dispose();
});

test('P6 palette — mousedown dans la BOÎTE (padding) ne vole pas le focus du champ (R-A)', () => {
  const h = harness();
  h.pal.open();
  const box = h.host.querySelector('.fxe-palette-box');
  const e = new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
  box.dispatchEvent(e);
  assert.equal(e.defaultPrevented, true, 'le focus du champ est préservé');
  assert.equal(h.pal.isOpen(), true, 'la boîte n’est pas le backdrop : reste ouverte');
  // et le clavier reste opérant
  key(h.input, 'Enter');
  assert.deepStrictEqual(h.ran, ['fmt']);
  h.pal.dispose();
});

test('P6 fuzzy — repli d’accents (R-B) : def→définition, lecon→Leçon, les deux sens', () => {
  assert.notEqual(fuzzyScore('def', 'Aller à la définition'), null, 'requête nue sur texte accentué');
  assert.notEqual(fuzzyScore('defin', 'Aller à la définition'), null);
  assert.notEqual(fuzzyScore('lecon', 'Leçon : Un RSI borné'), null, 'ç replié');
  assert.notEqual(fuzzyScore('déf', 'definition brute'), null, 'requête accentuée sur texte nu');
  assert.notEqual(fuzzyScore('LEÇON', 'lecon'), null, 'casse + accents ensemble');
});
