// src/flux/editor/token-bar.test.mjs — P9 : la barre de tokens mobile (module DOM pur).
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<body></body>', { url: 'https://x.test/' });
for (const k of ['document', 'window', 'HTMLElement', 'Element', 'Node', 'MouseEvent']) {
  if (!(k in globalThis) || ['document', 'window'].includes(k)) {
    try { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true }); } catch { /* readonly */ }
  }
}

const { createTokenBar } = await import('./token-bar.ts');

const makeClock = () => {
  let now = 0, seq = 0;
  const timers = new Map();
  return {
    set: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
    clear: (id) => { timers.delete(id); },
    advance(ms) { now += ms; for (const [id, t] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now) { timers.delete(id); t.fn(); } },
    pending: () => timers.size,
  };
};

const harness = (state = {}) => {
  const clock = makeClock();
  const host = dom.window.document.createElement('section');
  dom.window.document.body.appendChild(host);
  const picks = [];
  const st = { candidates: null, signature: null, ...state };
  const bar = createTokenBar({
    host,
    getCandidates: () => st.candidates,
    getSignature: () => st.signature,
    onPick: (from, label) => picks.push({ from, label }),
    setTimer: clock.set, clearTimer: clock.clear,
  });
  const chips = () => [...host.querySelectorAll('.fxe-chip-token')].map((c) => c.textContent);
  return { clock, host, bar, picks, st, chips };
};

test('P9 barre — rendu : tri boost DESC puis label, cap 14, tap → onPick(from, label), focus préservé', () => {
  const h = harness({
    candidates: {
      from: 7,
      options: [
        { label: 'zeta', type: 'variable', boost: 1 },
        { label: 'plot', type: 'keyword', boost: 4 },
        { label: 'alpha', type: 'variable', boost: 1 },
        { label: 'close', type: 'constant', boost: 3 },
      ],
    },
  });
  h.bar.refresh();
  assert.deepStrictEqual(h.chips(), ['plot', 'close', 'alpha', 'zeta'], 'boost desc, puis label asc');
  const chip = h.host.querySelectorAll('.fxe-chip-token')[1];
  const pd = new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
  chip.dispatchEvent(pd);
  assert.equal(pd.defaultPrevented, true, 'mousedown preventDefault : le focus éditeur survit');
  chip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.deepStrictEqual(h.picks, [{ from: 7, label: 'close' }]);
  // cap 14
  h.st.candidates = { from: 0, options: Array.from({ length: 30 }, (_, i) => ({ label: `c${String(i).padStart(2, '0')}`, type: 'variable', boost: 30 - i })) };
  h.bar.refresh();
  assert.equal(h.chips().length, 14, 'cap de rendu (le strip défile)');
  assert.equal(h.chips()[0], 'c00', 'le meilleur boost en tête');
  h.bar.dispose();
});

test('P9 barre — signature ancrée : param ACTIF en <b>, opt suffixé ?, clamp au dernier', () => {
  const h = harness({
    signature: { callee: 'ema', params: [{ label: 'α', opt: false }, { label: 'n', opt: true }], activeIndex: 1 },
  });
  h.bar.refresh();
  const sig = h.host.querySelector('.fxe-tokenbar-sig');
  assert.equal(sig.hidden, false);
  assert.equal(sig.textContent, 'ema(α, n?)');
  assert.equal(sig.querySelector('b')?.textContent, 'n?', 'le param actif est le <b>');
  h.st.signature = { callee: 'f', params: [{ label: 'a', opt: false }], activeIndex: 9 };
  h.bar.refresh();
  assert.equal(h.host.querySelector('.fxe-tokenbar-sig b')?.textContent, 'a', 'activeIndex hors-borne clampé au dernier');
  h.st.signature = null;
  h.bar.refresh();
  assert.equal(h.host.querySelector('.fxe-tokenbar-sig').hidden, true, 'null → ligne cachée');
  h.bar.dispose();
});

test('P9 barre — vide → barre cachée ; candidats sans signature / signature sans candidats', () => {
  const h = harness();
  h.bar.refresh();
  assert.equal(h.bar.el.hidden, true, 'rien → cachée');
  h.st.candidates = { from: 0, options: [{ label: 'x', type: 'variable' }] };
  h.bar.refresh();
  assert.equal(h.bar.el.hidden, false, 'candidats seuls → visible');
  h.st.candidates = null;
  h.st.signature = { callee: 'g', params: [], activeIndex: 0 };
  h.bar.refresh();
  assert.equal(h.bar.el.hidden, false, 'signature seule → visible');
  h.bar.dispose();
});

test('P9 barre — schedule débounce (80 ms) : coalesce, dernier état gagne ; dispose nettoie le timer', () => {
  let calls = 0;
  const h = harness();
  const orig = h.st;
  Object.defineProperty(orig, 'candidates', {
    get() { calls++; return { from: 0, options: [{ label: `v${calls}`, type: 'variable' }] }; },
    configurable: true,
  });
  h.bar.schedule();
  h.bar.schedule();
  h.bar.schedule();
  assert.equal(calls, 0, 'rien avant le débounce');
  h.clock.advance(80);
  assert.equal(calls, 1, 'UNE lecture coalescée');
  assert.deepStrictEqual(h.chips(), ['v1']);
  h.bar.schedule();
  h.bar.dispose();
  h.clock.advance(200);
  assert.equal(calls, 1, 'dispose : le timer en vol est nettoyé');
  assert.equal(h.host.querySelector('.fxe-tokenbar'), null, 'DOM retiré');
});

test('P9 barre — R-B : overflow → AUCUN param actif (miroir desktop) ; disposed → schedule/refresh sourds', () => {
  const h = harness({ signature: { callee: 'ema', params: [{ label: 'α', opt: false }, { label: 'n', opt: true }], activeIndex: 2, overflow: true } });
  h.bar.refresh();
  assert.equal(h.host.querySelector('.fxe-tokenbar-sig b'), null, 'overflow : pas de <b>');
  assert.equal(h.host.querySelector('.fxe-tokenbar-sig').textContent, 'ema(α, n?) — trop d’arguments', 'signature lisible + cue d’overflow VISIBLE (parité desktop)');
  assert.ok(h.host.querySelector('.fxe-tokenbar-overflow'), 'le cue est un span dédié');
  h.bar.dispose();
  h.bar.schedule();                                          // ré-armement post-dispose : sourd
  h.clock.advance(200);
  assert.equal(h.clock.pending(), 0, 'aucun timer ré-armé après dispose');
  assert.equal(h.host.querySelector('.fxe-tokenbar'), null, 'et le DOM reste retiré');
});

test('P9 barre — R-D : ARIA valide — conteneur toolbar, chips = <button> NATIFS sans role', () => {
  const h = harness({ candidates: { from: 0, options: [{ label: 'x', type: 'variable' }] } });
  h.bar.refresh();
  assert.equal(h.host.querySelector('.fxe-tokenbar-chips')?.getAttribute('role'), 'toolbar');
  const chip = h.host.querySelector('.fxe-chip-token');
  assert.equal(chip.getAttribute('role'), null, 'jamais role=option hors listbox');
  assert.equal(chip.tagName, 'BUTTON');
  h.bar.dispose();
});
