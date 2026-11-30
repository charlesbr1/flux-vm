// src/flux/editor/palette.ts — P6 : la PALETTE de commandes (⌘K, §10.3).
//
// Module DOM PUR (zéro CM6, zéro dépendance éditeur) : un overlay dans le dock avec un champ
// de filtre fuzzy et une liste navigable au clavier. Les ACTIONS sont injectées par le shell
// via `getActions()`, RÉ-ÉVALUÉ à chaque ouverture — les libellés vivants (« worker → sync »)
// et les listes dynamiques (exemples doc-data) restent frais sans plomberie d'invalidation.
// La palette est BÊTE : elle filtre, elle navigue, elle exécute — la vérité des actions vit
// chez l'appelant (les actions à bouton existant font `btn.click()` : zéro seconde logique).
//
// Clavier : ↓/↑ (enroulé), Enter exécute (close AVANT run — le run peut re-focus ailleurs),
// Échap ferme en preventDefault (le gestionnaire Échap du dock respecte defaultPrevented —
// même convention que la complétion CM6). Fuzzy : sous-séquence GLOUTONNE (pas d'alignement
// optimal — assumé, c'est une palette) avec bonus tête/frontière-de-mot/consécutif.

export interface PaletteAction {
  id: string;
  label: string;
  /** détail grisé (résumé doc, raccourci…) — cherché aussi par le fuzzy, pondéré plus bas. */
  hint?: string;
  run(): void;
}

export interface Palette {
  open(): void;
  close(): void;
  isOpen(): boolean;
  el: HTMLElement;
  dispose(): void;
}

/** repli casse + ACCENTS (R-B) : « def » doit trouver « définition », « lecon » → « Leçon »
 * — NFD puis retrait des diacritiques ; les précomposés français gardent leur longueur. */
const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}+/gu, '');

/** score fuzzy : sous-séquence insensible à la casse ET aux accents ; null = pas une
 * sous-séquence. Plus HAUT = meilleur. Bonus : match en tête (+8), après une frontière de
 * mot (+6), consécutif (+5) ; malus : trous (borné 10/char) + léger biais pro-textes-courts. */
export function fuzzyScore(query: string, text: string): number | null {
  const q = fold(query);
  const t = fold(text);
  if (!q) return 0;
  let score = 0;
  let ti = 0;
  let prevHit = -2;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    let found = -1;
    while (ti < t.length) { if (t[ti] === c) { found = ti; break; } ti++; }
    if (found < 0) return null;
    if (found === 0) score += 8;
    else if (!/[a-zà-ö0-9_]/.test(t[found - 1])) score += 6;
    if (found === prevHit + 1) score += 5;
    score -= Math.min(found - (prevHit + 1), 10);
    prevHit = found;
    ti = found + 1;
  }
  return score - Math.floor((t.length - q.length) / 8);
}

/** tri d'actions par pertinence : label pondéré plein, hint à moitié ; stable par index. */
export function rankActions(actions: readonly PaletteAction[], query: string): PaletteAction[] {
  const scored: Array<{ a: PaletteAction; s: number; i: number }> = [];
  actions.forEach((a, i) => {
    const sl = fuzzyScore(query, a.label);
    const sh = a.hint ? fuzzyScore(query, a.hint) : null;
    const s = sl !== null ? sl : sh !== null ? Math.floor(sh / 2) - 4 : null; // le hint seul matche, moins bien
    if (s !== null) scored.push({ a, s, i });
  });
  scored.sort((x, y) => y.s - x.s || x.i - y.i);
  return scored.map((x) => x.a);
}

/** rendu borné : au-delà, le fuzzy est le chemin (219+ exemples doc-data — le DOM n'a pas
 * à porter la liste entière, le champ la réduit en 2 frappes). */
const MAX_RENDERED = 40;

export function createPalette(opts: { host: HTMLElement; getActions: () => PaletteAction[]; onClose?: () => void }): Palette {
  const doc = opts.host.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'fxe-palette';
  root.hidden = true;
  root.innerHTML = `
<div class="fxe-palette-box" role="dialog" aria-label="Commandes de l’éditeur">
  <input class="fxe-palette-input" type="text" placeholder="Commande…" aria-label="Filtrer les commandes"
    role="combobox" aria-expanded="true" aria-controls="fxe-pal-list" aria-activedescendant="">
  <ul class="fxe-palette-list" id="fxe-pal-list" role="listbox"></ul>
</div>`;
  opts.host.appendChild(root);
  const input = root.querySelector('.fxe-palette-input') as HTMLInputElement;
  const list = root.querySelector('.fxe-palette-list') as HTMLUListElement;

  let actions: PaletteAction[] = [];
  let shown: PaletteAction[] = [];
  let sel = 0;
  let opener: Element | null = null;

  const render = (): void => {
    shown = rankActions(actions, input.value).slice(0, MAX_RENDERED);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.innerHTML = '';
    shown.forEach((a, i) => {
      const li = doc.createElement('li');
      li.id = `fxe-pal-opt-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === sel));
      li.className = 'fxe-palette-item' + (i === sel ? ' fxe-palette-sel' : '');
      const lab = doc.createElement('span');
      lab.className = 'fxe-palette-label';
      lab.textContent = a.label;
      li.appendChild(lab);
      if (a.hint) {
        const h = doc.createElement('span');
        h.className = 'fxe-palette-hint';
        h.textContent = a.hint;
        li.appendChild(h);
      }
      // mousedown (pas click) : exécuter AVANT que le blur du champ ne referme quoi que ce soit
      li.addEventListener('mousedown', (e) => { e.preventDefault(); sel = i; runSelected(); });
      list.appendChild(li);
    });
    input.setAttribute('aria-activedescendant', shown.length ? `fxe-pal-opt-${sel}` : '');
    if (shown.length === 0) {
      const li = doc.createElement('li');
      li.className = 'fxe-palette-empty';
      li.textContent = 'aucune commande';
      list.appendChild(li);
    }
  };
  const move = (d: number): void => {
    if (shown.length === 0) return;
    sel = (sel + d + shown.length) % shown.length;           // enroulé
    render();
    list.querySelector('.fxe-palette-sel')?.scrollIntoView?.({ block: 'nearest' }); // méthode absente sous jsdom (convention params-overlay)
  };
  const runSelected = (): void => {
    const a = shown[sel];
    close();                                                 // close AVANT run (focus rendu, puis l'action décide)
    a?.run();
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); runSelected(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } // le dock reste ouvert (defaultPrevented)
  };
  const onInput = (): void => { sel = 0; render(); };
  const onBackdrop = (e: MouseEvent): void => { if (e.target === root) close(); };
  // un mousedown DANS la boîte (padding, scrollbar…) ne doit jamais voler le focus du champ —
  // sinon Échap/↓/Enter deviennent sourds (la palette n'écoute que son input)
  const box = root.querySelector('.fxe-palette-box') as HTMLElement;
  const onBoxDown = (e: MouseEvent): void => { if (e.target !== input) e.preventDefault(); };
  input.addEventListener('keydown', onKey);
  input.addEventListener('input', onInput);
  root.addEventListener('mousedown', onBackdrop);
  box.addEventListener('mousedown', onBoxDown);

  const open = (): void => {
    if (!root.hidden) return;
    opener = doc.activeElement;
    actions = opts.getActions();                             // frais à CHAQUE ouverture (libellés vivants)
    input.value = '';
    sel = 0;
    root.hidden = false;
    render();
    input.focus();
  };
  const close = (): void => {
    if (root.hidden) return;
    root.hidden = true;
    if (opener instanceof HTMLElement && opener.isConnected) { try { opener.focus(); } catch { /* détaché */ } }
    opener = null;
    opts.onClose?.();
  };

  return {
    open, close,
    isOpen: () => !root.hidden,
    el: root,
    dispose() {
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('input', onInput);
      root.removeEventListener('mousedown', onBackdrop);
      box.removeEventListener('mousedown', onBoxDown);
      root.remove();
    },
  };
}
