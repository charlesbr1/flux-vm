// src/flux/editor/params-overlay.ts — P1 : l'OVERLAY DE PARAMS (sliders input(), §10.2/H3).
//
// « Régler un input() ne recompile JAMAIS » : un drag patch le cfg des instances de preview
// par bridge.updateInstance (re-run advance seul — le point du H3) ; la SOURCE reste la
// vérité : « Bake » écrit la valeur réglée DANS le littéral défaut (1 dispatch = 1 undo).
//
// Identité d'un knob À TRAVERS LES ÉDITIONS = son SPAN COURANT, mappé à chaque transaction —
// JAMAIS l'id DAG (les ids renumérotent à l'édition) ni l'ordre (un input dans un `def`
// instancié N fois = 1 site source pour N clés cfg : les ordres ne peuvent PAS s'aligner —
// prouvé par sonde, gravé en test). Le join analysis.inputs × params registre se fait par
// span EXACT (les deux portent le span du MÊME nœud AST — identité prouvée).
//
// Architecture D3 : un MODÈLE PUR testable node (buildKnobs/knobPatch/tunedCfgOf/quantize)
// + adaptateurs fins : panneau DOM du dock + marqueurs inline CM6 (StateField mappé, patron
// inlays M-ide). La ré-application post-recompile (les instances fraîches bootent aux
// défauts) est déclenchée par le onChange du preview — coût : un updateInstance par édition
// pendant qu'une valeur réglée non-bakée existe (état transitoire, le bake est le durable).

import { EditorView, Decoration, WidgetType } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import { StateField, StateEffect } from '@codemirror/state';
import { completionStatus } from '@codemirror/autocomplete';
import type { Analysis } from './lang-service.ts';
import type { PreviewController, InputParam } from './preview.ts';

// ── modèle pur ───────────────────────────────────────────────────────────────

export interface Knob {
  /** span du site d'appel `input(...)` — coordonnées du DOC COURANT (mappées à l'édition). */
  from: number; to: number;
  /** span de l'expression défaut (cible du Bake), mêmes coordonnées. */
  defFrom: number; defTo: number;
  /** clés cfg (`'k'+idDag`) — ≥1 ; >1 quand le def englobant est instancié plusieurs fois. */
  keys: string[];
  def: number; min: number; max: number; step: number;
  /** valeur courante — réglée (≠ def ⇒ overridée) ou le défaut. */
  value: number;
  /** nom lié (`n = input(…)`) ou null — l'étiquette du panneau replie sur le snippet. */
  name: string | null;
  /** la slice source du site d'appel (étiquette de repli + title). */
  snippet: string;
}

/** clamp + quantification au pas (miroir du clampParam chart qui ARRONDIT au step) ;
 * `toFixed` purge la poussière binaire des pas flottants (0.30000000000000004 → 0.3). */
export function quantize(v: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(v)) return min;
  const c = Math.min(max, Math.max(min, v));
  if (!(step > 0)) return c;                                 // ceinture : pas invalide ⇒ clamp seul
  const q = min + Math.round((c - min) / step) * step;
  return Number(Math.min(max, Math.max(min, q)).toFixed(9));
}

/** le littéral texte d'une valeur bakée — round-trip exact (Number(fmtNum(v)) ≡ v). */
export function fmtNum(v: number): string { return String(v); }

/** le patch cfg d'UN knob (toutes ses clés — les N instanciations bougent ensemble). */
export function knobPatch(k: Knob, v: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of k.keys) out[key] = v;
  return out;
}

/** le cfg complet des knobs OVERRIDÉS (≠ défaut) — ce que porte le commit addToChart. */
export function tunedCfgOf(knobs: readonly Knob[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of knobs) if (k.value !== k.def) Object.assign(out, knobPatch(k, k.value));
  return out;
}

/** le SNAPSHOT complet (défauts inclus) — la ré-application post-recompile (R-B MAJOR) :
 * une édition qui RENUMÉROTE les ids DAG laisse dans le cfg de l'instance CONSERVÉE une clé
 * morte (`k0:50`) qui peut coller au NOUVEAU k0 — pousser seulement les overridés ne la
 * corrige jamais (le chart calculerait b=50 quand le panneau affiche 7). Le snapshot écrase
 * toute clé re-devenue un input réel ; le no-op guard chart absorbe l'inchangé. (Les clés
 * mortes ne collant à AUCUN input courant restent — inertes : overridesOf ne lit que les
 * ids courants.) */
export function fullCfgOf(knobs: readonly Knob[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of knobs) Object.assign(out, knobPatch(k, k.value));
  return out;
}

/** joint analysis.inputs × params registre PAR SPAN + hérite les valeurs réglées de `prev`
 * (spans de prev déjà mappés au doc courant — match par from exact, repli par chevauchement).
 * Un réglage revenu ÉGAL au (nouveau) défaut est abandonné : le « self-bake ».
 * ★ GARDE ANTI-CONTAMINATION : un span de prev DÉGÉNÉRÉ (to ≤ from — son texte a été
 * remplacé/supprimé, p.ex. la bascule de script = replace doc-entier) ne matche JAMAIS —
 * sans elle, le réglage du script A « chevaucherait » un input du script B près de 0. */
export function buildKnobs(a: Analysis, params: readonly InputParam[], prev: readonly Knob[]): Knob[] {
  const bySpan = new Map<string, InputParam[]>();
  for (const p of params) {
    const key = `${p.from}:${p.to}`;
    const arr = bySpan.get(key);
    if (arr) arr.push(p); else bySpan.set(key, [p]);
  }
  const alive = prev.filter((o) => o.to > o.from);
  const out: Knob[] = [];
  for (const inp of a.inputs) {
    const group = bySpan.get(`${inp.from}:${inp.to}`);
    if (!group || group.length === 0) continue;              // pas au registre (jamais normal en ok)
    const p0 = group[0];
    const old = alive.find((o) => o.from === inp.from)
      ?? alive.find((o) => o.from < inp.to && inp.from < o.to);
    const tuned = old && old.value !== old.def ? quantize(old.value, p0.min, p0.max, p0.step) : null;
    out.push({
      from: inp.from, to: inp.to, defFrom: inp.defSpan.from, defTo: inp.defSpan.to,
      keys: group.map((g) => g.key), def: p0.def, min: p0.min, max: p0.max, step: p0.step,
      value: tuned !== null ? tuned : p0.def,
      name: inp.name, snippet: a.source.slice(inp.from, inp.to),
    });
  }
  return out;                                                // a.inputs est trié par from — ordre source
}

// ── marqueurs inline (patron inlays M-ide : StateField mappé + effet de re-pose) ──

const setParamMarks = StateEffect.define<DecorationSet>();

class ParamMarkWidget extends WidgetType {
  private readonly index: number;
  private readonly title: string;
  private readonly onPick: (i: number) => void;
  constructor(index: number, title: string, onPick: (i: number) => void) {
    super(); this.index = index; this.title = title; this.onPick = onPick;    // pas de param-property (strip-only node)
  }
  override eq(other: ParamMarkWidget): boolean { return other.index === this.index && other.title === this.title; }
  toDOM(): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fxe-param-mark';
    b.textContent = '◈';
    b.title = `Régler ${this.title} (panneau Params)`;
    b.setAttribute('aria-label', `Régler ${this.title}`);
    const i = this.index, pick = this.onPick;
    b.addEventListener('mousedown', (e) => { e.preventDefault(); pick(i); });
    return b;
  }
  override ignoreEvent(): boolean { return true; }           // le clic est à NOUS, pas à l'éditeur
}

// ── l'overlay ────────────────────────────────────────────────────────────────

export interface ParamsOverlay {
  /** l'état courant (tests / debug) — spans en coordonnées du doc courant. */
  knobs(): readonly Knob[];
  /** règle le knob i (clamp+quantize) : maj UI + patch débouncé vers la preview. */
  setValue(i: number, v: number): void;
  /** écrit la valeur réglée DANS le littéral défaut (1 undo) — gaté doc ≡ analyse. */
  bake(i: number): boolean;
  /** le cfg des knobs overridés (le commit « Ajouter au chart » le porte). */
  tunedCfg(): Record<string, number>;
  /** focus le slider du knob i (le chemin des marqueurs inline). */
  focusRow(i: number): void;
  /** applique MAINTENANT le patch débouncé en attente (tests / blur). */
  flush(): void;
  dispose(): void;
}

export function createParamsOverlay(deps: {
  view: EditorView;
  preview: PreviewController;
  /** le conteneur du panneau (l'<aside> .fxe-params du dock) — l'overlay gère son hidden. */
  host: HTMLElement;
  debounceMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}): ParamsOverlay {
  const { view, preview, host } = deps;
  const debounceMs = deps.debounceMs ?? 30;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));

  let disposed = false;
  let knobs: Knob[] = [];
  let rows: Array<{ root: HTMLElement; slider: HTMLInputElement; num: HTMLInputElement; bakeBtn: HTMLButtonElement; resetBtn: HTMLButtonElement }> = [];
  let pendingPatch: Record<string, number> = {};
  let applyTimer: unknown = null;

  // spans mappés à CHAQUE transaction — l'héritage des réglages à travers les éditions
  // (un edit AU-DESSUS d'un input décale tout ; sans mapping, le match par from perdrait
  // le réglage à chaque frappe). assoc : from colle APRÈS une insertion à from (1), to
  // reste AVANT une insertion à to (-1) — le span ne gobe pas le texte voisin.
  const mapSpans = EditorView.updateListener.of((u) => {
    if (!u.docChanged || disposed) return;
    for (const k of knobs) {
      k.from = u.changes.mapPos(k.from, 1); k.to = u.changes.mapPos(k.to, -1);
      k.defFrom = u.changes.mapPos(k.defFrom, 1); k.defTo = u.changes.mapPos(k.defTo, -1);
    }
  });

  const markField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setParamMarks)) return e.value;
      return tr.docChanged ? value.map(tr.changes) : value;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  view.dispatch({ effects: StateEffect.appendConfig.of([markField, mapSpans]) });

  const labelOf = (k: Knob): string => k.name ?? k.snippet;

  let marksKick: unknown = null;
  const buildMarks = (): void => {
    // MÊME garde que refreshInlays (leçon v1/P2) : un dispatch pendant une requête de
    // complétion EN VOL la tue — différer tant que le popup est pending (un seul timer).
    if (disposed) return;
    if (completionStatus(view.state) === 'pending') {
      if (marksKick !== null) return;
      marksKick = setTimer(() => { marksKick = null; buildMarks(); }, 60);
      return;
    }
    const docLen = view.state.doc.length;
    const set = Decoration.set(
      knobs.map((k, i) => ({ k, i })).filter(({ k }) => k.to <= docLen)
        .map(({ k, i }) => Decoration.widget({ widget: new ParamMarkWidget(i, labelOf(k), focusRow), side: 1 }).range(k.to)),
      true,
    );
    view.dispatch({ effects: setParamMarks.of(set) });
  };

  // ── panneau DOM ──
  const syncRow = (i: number): void => {
    const k = knobs[i], r = rows[i];
    if (!k || !r) return;
    r.slider.value = String(k.value);
    r.num.value = String(k.value);
    const over = k.value !== k.def;
    r.bakeBtn.hidden = !over;
    r.resetBtn.hidden = !over;
    r.root.classList.toggle('fxe-param-over', over);
  };

  const renderPanel = (): void => {
    host.innerHTML = '';
    rows = [];
    for (let i = 0; i < knobs.length; i++) {
      const k = knobs[i];
      const root = document.createElement('div');
      root.className = 'fxe-param-row';                      // JAMAIS `fxe-param` : classe token M1 (variables locales)
      root.setAttribute('role', 'group');
      root.setAttribute('aria-label', labelOf(k));
      const name = document.createElement('span');
      name.className = 'fxe-param-name';
      name.textContent = labelOf(k);
      name.title = `${k.snippet} — ${k.min}..${k.max}`;
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.className = 'fxe-param-slider';
      slider.min = String(k.min); slider.max = String(k.max); slider.step = String(k.step);
      slider.setAttribute('aria-label', `${labelOf(k)} (${k.min} à ${k.max})`);
      const num = document.createElement('input');
      num.type = 'number';
      num.className = 'fxe-param-num';
      num.min = String(k.min); num.max = String(k.max); num.step = String(k.step);
      num.setAttribute('aria-label', `${labelOf(k)} — valeur exacte`);
      const bakeBtn = document.createElement('button');
      bakeBtn.type = 'button';
      bakeBtn.className = 'fxe-btn fxe-param-bake';
      bakeBtn.textContent = '⤓';
      bakeBtn.title = 'Écrire la valeur dans le source (Bake)';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'fxe-btn fxe-param-reset';
      resetBtn.textContent = '↺';
      resetBtn.title = 'Revenir au défaut';
      slider.addEventListener('input', () => setValue(i, Number(slider.value)));
      // commit à l'Enter/blur (jamais en cours de frappe) ; saisie vide/poubelle = RESTAURER
      // l'affichage, jamais sauter au min (Number('') vaut 0 — le piège classique)
      num.addEventListener('change', () => {
        const n = Number(num.value);
        if (num.value.trim() === '' || !Number.isFinite(n)) { syncRow(i); return; }
        setValue(i, n);
      });
      bakeBtn.addEventListener('click', () => { bake(i); });
      // le bouton se cache après (plus d'override) — rendre le focus au slider, pas à body
      resetBtn.addEventListener('click', () => { setValue(i, knobs[i]?.def ?? k.def); rows[i]?.slider.focus(); });
      root.append(name, slider, num, bakeBtn, resetBtn);
      host.appendChild(root);
      rows.push({ root, slider, num, bakeBtn, resetBtn });
      syncRow(i);
    }
    host.hidden = knobs.length === 0;
  };

  // ── application débouncée (drag = updates rapides ; le no-op guard chart absorbe) ──
  const armApply = (): void => {
    if (applyTimer !== null) clearTimer(applyTimer);
    applyTimer = setTimer(() => { applyTimer = null; applyNow(); }, debounceMs);
  };
  const applyNow = (): void => {
    const p = pendingPatch;
    pendingPatch = {};
    if (Object.keys(p).length) preview.updateParams(p);
  };

  const setValue = (i: number, v: number): void => {
    const k = knobs[i];
    if (!k || disposed) return;
    const q = quantize(v, k.min, k.max, k.step);
    if (q === k.value) { syncRow(i); return; }               // re-pose au même point : rien à patcher
    k.value = q;
    syncRow(i);
    Object.assign(pendingPatch, knobPatch(k, q));
    armApply();
  };

  const bake = (i: number): boolean => {
    const k = knobs[i];
    if (!k || disposed) return false;
    // spans sûrs SEULEMENT quand doc ≡ analyse enregistrée (à 'ok', prouvé : run est sync,
    // aucune frappe ne peut s'interposer) — en frappe, le bouton no-op (panneau .stale dim)
    const a = preview.analysis();
    if (preview.state().status !== 'ok' || !a || a.source !== view.state.doc.toString()) return false;
    const insert = fmtNum(k.value);
    view.dispatch({
      changes: { from: k.defFrom, to: k.defTo, insert },
      selection: { anchor: k.defFrom + insert.length },      // curseur APRÈS le littéral baké
      userEvent: 'input.bake',
    });
    view.focus();                                            // le bouton va se cacher (self-bake) — on continue d'éditer
    return true;                                             // le réglage se « self-bake » au rebuild (def ≡ value)
  };

  const focusRow = (i: number): void => {
    const r = rows[i];
    if (!r) return;
    r.slider.focus();
    r.root.scrollIntoView?.({ block: 'nearest' });           // absent sous jsdom
  };

  // ── rebuild à chaque preview 'ok' (source ≡ doc à cet instant) + ré-application ──
  const rebuild = (): void => {
    if (disposed) return;
    const st = preview.state();
    host.classList.toggle('fxe-params-stale', st.status !== 'ok');
    if (st.status !== 'ok') return;                          // knobs conservés : sliders actifs sur la dernière valide
    const a = preview.analysis();
    if (!a) return;
    // ★ R-D MAJOR : PURGER l'en-vol débouncé AVANT le snapshot — un drag armé juste avant un
    // re-register porte des clés d'AVANT renumérotage ; flushé APRÈS, il clobberait le
    // snapshot frais (même classe que R-B, porte jumelle). Aucune perte : setValue a déjà
    // capturé la valeur dans le knob, l'héritage buildKnobs la porte au snapshot.
    if (applyTimer !== null) { clearTimer(applyTimer); applyTimer = null; }
    pendingPatch = {};
    knobs = buildKnobs(a, preview.inputParams(), knobs);
    renderPanel();
    buildMarks();
    // SNAPSHOT COMPLET, jamais les seuls overridés (R-B MAJOR — clé morte post-renumérotage)
    const cfg = fullCfgOf(knobs);
    if (Object.keys(cfg).length) preview.updateParams(cfg);
  };
  const unsub = preview.onChange(rebuild);
  rebuild();

  return {
    knobs: () => knobs,
    setValue,
    bake,
    tunedCfg: () => tunedCfgOf(knobs),
    focusRow,
    flush() { if (applyTimer !== null) { clearTimer(applyTimer); applyTimer = null; } applyNow(); },
    dispose() {
      disposed = true;
      unsub();
      if (applyTimer !== null) { clearTimer(applyTimer); applyTimer = null; }
      if (marksKick !== null) { clearTimer(marksKick); marksKick = null; }
      pendingPatch = {};
      knobs = [];
      rows = [];
      try { view.dispatch({ effects: setParamMarks.of(Decoration.none) }); } catch { /* vue déjà détruite */ }
      host.innerHTML = '';
      host.hidden = true;
    },
  };
}
