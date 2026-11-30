// src/flux/editor/token-bar.ts — P9 : la BARRE DE TOKENS mobile (§10.4).
//
// Module DOM PUR (patron palette P6) : un strip de CHIPS tapables au bas du dock — les
// candidats de completionsAt (kind-filtrés/boostés par le service, LA vérité D5) rendus
// tapables pour la frappe au POUCE, et la ligne SIGNATURE (signatureAt) ANCRÉE au-dessus
// des chips (un tooltip flottant sous un clavier virtuel est illisible — §10.4). La barre
// est BÊTE : elle lit deux getters, trie, rend, remonte les picks — le shell la monte
// UNIQUEMENT sous pointer:coarse (+ override de test) et branche les vérités du core.
//
// Un pick ne vole JAMAIS le focus de l'éditeur (pointerdown preventDefault — le clavier
// virtuel reste ouvert, patron boîte-palette R-A P6). Rafraîchissement débouncé (timers
// injectables) : analyse fraîche + curseur + doc.

export interface TokenCandidates { from: number; options: ReadonlyArray<{ label: string; type: string; boost?: number }> }
export interface TokenSignature { callee: string; params: ReadonlyArray<{ label: string; opt: boolean }>; activeIndex: number; overflow?: boolean }

export interface TokenBarDeps {
  host: HTMLElement;
  /** candidats au curseur (le shell branche completionsAt) — null = rien à montrer. */
  getCandidates(): TokenCandidates | null;
  /** signature au curseur (le shell branche signatureAt) — null = ligne cachée. */
  getSignature(): TokenSignature | null;
  /** un chip tapé : remplacer [from, curseur) par `label` (le shell dispatch CM6). */
  onPick(from: number, label: string): void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export interface TokenBar {
  /** re-rend après le DÉBOUNCE (frappe/curseur — coalescé). */
  schedule(): void;
  /** re-rend IMMÉDIATEMENT (montage, pick). */
  refresh(): void;
  el: HTMLElement;
  dispose(): void;
}

/** chips rendues au plus — le strip défile, le pouce n'ira jamais plus loin. */
const MAX_CHIPS = 14;

export function createTokenBar(deps: TokenBarDeps): TokenBar {
  const doc = deps.host.ownerDocument;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));

  const root = doc.createElement('div');
  root.className = 'fxe-tokenbar';
  // R-B a11y : des BOUTONS d'insertion dans une toolbar (un option ARIA ne doit pas être interactif)
  root.innerHTML = `
<div class="fxe-tokenbar-sig" hidden></div>
<div class="fxe-tokenbar-chips" role="toolbar" aria-label="Candidats de complétion"></div>`;
  deps.host.appendChild(root);
  const sigEl = root.querySelector('.fxe-tokenbar-sig') as HTMLElement;
  const chipsEl = root.querySelector('.fxe-tokenbar-chips') as HTMLElement;

  let timer: unknown = null;
  let disposed = false;                                      // R-B : schedule/refresh sourds post-dispose (patron preview/probe)

  const refresh = (): void => {
    if (disposed) return;
    // signature ancrée (le param ACTIF en évidence — textContent par segment, jamais d'HTML)
    const sig = deps.getSignature();
    sigEl.hidden = sig === null;
    if (sig) {
      sigEl.textContent = '';
      const head = doc.createElement('span');
      head.textContent = `${sig.callee}(`;
      sigEl.appendChild(head);
      sig.params.forEach((p, i) => {
        // R-B : en OVERFLOW, AUCUN param actif (miroir de renderSignature desktop)
        const active = sig.overflow !== true && i === Math.min(sig.activeIndex, sig.params.length - 1);
        if (i > 0) sigEl.appendChild(doc.createTextNode(', '));
        const seg = doc.createElement(active ? 'b' : 'span');
        seg.textContent = p.opt ? `${p.label}?` : p.label;
        sigEl.appendChild(seg);
      });
      sigEl.appendChild(doc.createTextNode(')'));
      // parité desktop (amendement post-sceau P9, NIT R-F — re-validé aux rounds P10) :
      // le cue d'overflow est VISIBLE, pas seulement la perte du param actif
      if (sig.overflow === true) {
        const over = doc.createElement('span');
        over.className = 'fxe-tokenbar-overflow';
        over.textContent = ' — trop d’arguments';
        sigEl.appendChild(over);
      }
    }
    // chips : tri boost DESC puis label (completionsAt ne trie pas — CM6 le fait ; ici c'est nous)
    const cand = deps.getCandidates();
    const opts = cand ? [...cand.options].sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)).slice(0, MAX_CHIPS) : [];
    chipsEl.textContent = '';
    for (const o of opts) {
      const chip = doc.createElement('button');
      chip.type = 'button';
      chip.className = `fxe-chip-token fxe-chip-token-${o.type}`;
      chip.textContent = o.label;                            // R-D : bouton NATIF = item de toolbar valide (jamais role=option hors listbox)
      // pointerdown preventDefault : le focus (et le clavier virtuel) RESTENT à l'éditeur
      chip.addEventListener('pointerdown', (e) => e.preventDefault());
      chip.addEventListener('mousedown', (e) => e.preventDefault());
      chip.addEventListener('click', () => { if (cand) deps.onPick(cand.from, o.label); });
      chipsEl.appendChild(chip);
    }
    root.hidden = opts.length === 0 && sig === null;
  };

  const schedule = (): void => {
    if (disposed) return;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => { timer = null; refresh(); }, 80);
  };

  refresh();
  return {
    schedule, refresh,
    el: root,
    dispose() {
      disposed = true;
      if (timer !== null) { clearTimer(timer); timer = null; }
      root.remove();
    },
  };
}
