// src/flux/editor/ide-extensions.ts — hover, diagnostics, inlays (M-ide, §10.1).
//
// La PLOMBERIE fine sur les cœurs scellés : H1 (analysis : diagnostics/fixes/bindings/kindAt)
// + M-doc (docOf/renderDocCard). Trois cœurs PURS testés node + trois adaptateurs CM6 minces :
//   • hoverDataAt : le mot survolé → fiche doc / binding (kind inféré + hedge approx) / kind ;
//   • lintDiagnostics : Diagnostic H1 → lint CM6 (code en chip, quick-fixes en ACTIONS qui
//     appliquent l'édition concrète) ;
//   • kindInlayMarks : « ⟦kind⟧ » après chaque bind top-level (§10.1 inlay hints), toggleables
//     par compartiment (le shell M-shell branche le bouton).

import { StateEffect, StateField, Compartment } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { EditorView, Decoration, WidgetType, hoverTooltip } from '@codemirror/view';
import type { DecorationSet, Tooltip } from '@codemirror/view';
import { linter } from '@codemirror/lint';
import type { Diagnostic as CmDiagnostic } from '@codemirror/lint';
import type { Analysis, Binding, KindSpan } from './lang-service.ts';
import { kindAt, stdlibNsLiveAt, nsBuiltinLiveAt } from './lang-service.ts';
import { docOf } from './doc-data.ts';
import { renderDocCard } from './doc-render.ts';
import { showKind } from '../lang/kinds.ts';
import { stdlibNs } from '../lang/stdlib-fns.ts'; // c-5 F-1

// ── hover : le cœur pur ─────────────────────────────────────────────────────

export type HoverData =
  | { tag: 'doc'; name: string }
  | { tag: 'binding'; binding: Binding; at: KindSpan | null }
  | { tag: 'kind'; at: KindSpan }
  ;

/** le mot (frontières d'identifiant) couvrant pos, ou null. */
export function wordAt(source: string, pos: number): { from: number; to: number; word: string } | null {
  if (pos < 0 || pos > source.length) return null;
  let a = pos, b = pos;
  while (a > 0 && /[A-Za-z0-9_]/.test(source[a - 1])) a--;
  while (b < source.length && /[A-Za-z0-9_]/.test(source[b])) b++;
  if (a === b || /^[0-9]/.test(source.slice(a, b))) return null;
  return { from: a, to: b, word: source.slice(a, b) };
}

/** priorité : binding utilisateur (kind précis) > fiche doc (builtin/host/kw — chemin `ns.m`
 * inclus via le point) > kind inféré nu. */
export function hoverDataAt(analysis: Analysis, source: string, pos: number): (HoverData & { from: number; to: number }) | null {
  const w = wordAt(source, pos);
  if (!w) return null;
  const binding = analysis.bindings.find((b) => b.name === w.word);
  if (binding) return { tag: 'binding', binding, at: source === analysis.source ? kindAt(analysis, w.from) : null, from: w.from, to: w.to };
  // chemin de namespace : étend au `ns.membre` si le mot est précédé/suivi d'un point
  let name = w.word;
  if (w.from >= 2 && source[w.from - 1] === '.') {
    const prev = wordAt(source, w.from - 2);
    if (prev && docOf(`${prev.word}.${w.word}`)) name = `${prev.word}.${w.word}`;
  } else if (source[w.to] === '.') {
    const nxt = wordAt(source, w.to + 1);
    if (nxt && docOf(`${w.word}.${nxt.word}`)) name = `${w.word}.${nxt.word}`;
  }
  if (docOf(name)) {
    // c-5 F-1 : la 4e surface — une fiche du PRÉLUDE ne répond que si son ns est VIVANT
    // à pos (shadow séquentiel + 6 lieurs, même vérité que complétions/signature-help).
    // c28-F-2 : même règle pour un ns BUILTIN ombrable cédé (record Set ⇒ la fiche
    // doc:Set.of se tait, le hover RETOMBE sur kind/binding — dégradation honnête).
    const dot = name.indexOf('.');
    const root = dot < 0 ? null : name.slice(0, dot);
    if (root === null || ((!stdlibNs(root) || stdlibNsLiveAt(analysis, root, pos)) && nsBuiltinLiveAt(analysis, root))) {
      return { tag: 'doc', name, from: w.from, to: w.to };
    }
  }
  if (source === analysis.source) {
    const at = kindAt(analysis, w.from);
    if (at) return { tag: 'kind', at, from: w.from, to: w.to };
  }
  return null;
}

/** rendu DOM du hover (un seul chemin ; textContent only). `ambientValue` (P2) = la valeur
 * sondée du binding à la barre B — une ligne de plus sur la carte. */
export function renderHover(data: HoverData, ambientValue?: string): HTMLElement {
  if (data.tag === 'doc') return renderDocCard(data.name) ?? document.createElement('div');
  const el = document.createElement('div');
  el.className = 'fxe-doc-card';
  if (data.tag === 'binding') {
    const title = document.createElement('div');
    title.className = 'fxe-doc-sig';
    title.textContent = data.binding.label;
    el.appendChild(title);
    if (ambientValue !== undefined) {
      const val = document.createElement('div');
      val.className = 'fxe-doc-probe';
      val.textContent = `valeur à la barre sondée : ${ambientValue}`;
      el.appendChild(val);
    }
    if (data.at?.approx) {
      const hedge = document.createElement('div');
      hedge.className = 'fxe-doc-hedge';
      hedge.textContent = 'kind de la dernière instanciation (corps de def)';
      el.appendChild(hedge);
    }
  } else {
    const line = document.createElement('div');
    line.className = 'fxe-doc-sig';
    line.textContent = showKind(data.at.kind) + (data.at.approx ? ' (approx)' : '');
    el.appendChild(line);
  }
  return el;
}

/** l'extension hover CM6 (clavier-accessible via hoverTime court). `getAmbient` (P2) = les
 * valeurs sondées lues À L'OUVERTURE du tooltip (fraîches, jamais figées à la création). */
export function fluxHover(getAnalysis: () => Analysis | null, getAmbient?: () => ReadonlyMap<string, string> | null): Extension {
  return hoverTooltip((view, pos): Tooltip | null => {
    const analysis = getAnalysis();
    if (!analysis) return null;
    const data = hoverDataAt(analysis, view.state.doc.toString(), pos);
    if (!data) return null;
    const ambient = data.tag === 'binding' ? getAmbient?.()?.get(data.binding.name) : undefined;
    return { pos: data.from, end: data.to, above: true, create: () => ({ dom: renderHover(data, ambient) }) };
  }, { hoverTime: 250 });
}

// ── diagnostics : H1 → lint CM6 (actions = quick-fixes) ─────────────────────

/** P7 : `warningsOn = false` = registre NOVICE (§10.1/D7) — seules les ERREURS s'affichent.
 * Pure politique de PRÉSENTATION (la classification §3.2.5 est inchangée) ; le filtre court
 * APRÈS le mapping — les indices de fixes restent alignés sur analysis.diagnostics. */
export function lintDiagnostics(analysis: Analysis, warningsOn = true): CmDiagnostic[] {
  const docLen = analysis.source.length;
  const all = analysis.diagnostics.map((d, i) => {
    let from = Math.max(0, Math.min(d.from, docLen));
    let to = Math.max(from, Math.min(Math.max(d.to, from + 1), docLen));
    if (from === to && docLen > 0) from = to - 1;            // diagnostic à EOF : élargir vers l'ARRIÈRE (jamais vide)
    const fixes = analysis.fixes.filter((f) => f.diagIndex === i);
    return {
      from, to,
      severity: d.severity === 'error' ? 'error' as const : 'warning' as const,
      message: `[${d.code}] ${d.message}`,
      actions: fixes.map((f) => ({
        name: f.title,
        apply(view: EditorView) { view.dispatch({ changes: { from: f.from, to: f.to, insert: f.insert } }); },
      })),
    };
  });
  return warningsOn ? all : all.filter((d) => d.severity === 'error');
}

/** l'extension lint CM6 — re-calcule sur la DERNIÈRE analyse (le service re-lint au frais).
 * `warningsVisible` (P7) : lu à CHAQUE passe — la politique novice vit chez le shell. */
export function fluxLinter(getAnalysis: () => Analysis | null, warningsVisible?: () => boolean): Extension {
  return linter((view) => {
    const analysis = getAnalysis();
    if (!analysis || analysis.source !== view.state.doc.toString()) return []; // jamais des spans périmés
    return lintDiagnostics(analysis, warningsVisible?.() ?? true);
  }, { delay: 150 });
}

// ── inlays de kind : « ⟦kind⟧ » après chaque bind top-level ─────────────────

export interface InlayMark { at: number; label: string }

export function kindInlayMarks(analysis: Analysis, ambient?: ReadonlyMap<string, string> | null): InlayMark[] {
  return analysis.bindings
    .filter((b) => !b.isDef)                                 // les defs portent déjà leur signature au hover
    .map((b) => {
      const v = ambient?.get(b.name);                        // P2 : valeur sondée à la barre B (binding plotté)
      return { at: b.stmtSpan.to, label: `⟦${showKind(b.kind)}${v !== undefined ? ` · ${v}` : ''}⟧` };
    })
    .sort((a, b) => a.at - b.at);
}

class InlayWidget extends WidgetType {
  private readonly label: string;
  constructor(label: string) { super(); this.label = label; }   // pas de param-property (strip-only node)
  override eq(other: InlayWidget): boolean { return other.label === this.label; }
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'fxe-inlay';
    span.textContent = this.label;
    span.setAttribute('aria-hidden', 'true');                // décoratif — le hover porte l'info accessible
    return span;
  }
}

const setInlays = StateEffect.define<DecorationSet>();

/** champ d'inlays generation-checked + compartiment de TOGGLE. `field` = l'extension BRUTE
 * (la cible de reconfigure — jamais `extension`, qui EST déjà le compartiment).
 * `getAmbient` (P2) = les valeurs sondées, lues à CHAQUE build (la sonde re-build au move). */
export function fluxInlays(getAnalysis: () => Analysis | null, getAmbient?: () => ReadonlyMap<string, string> | null): { extension: Extension; compartment: Compartment; field: Extension; build: (view: EditorView) => void } {
  const field = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setInlays)) return e.value;
      return tr.docChanged ? value.map(tr.changes) : value;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  const compartment = new Compartment();
  const build = (view: EditorView): void => {
    const analysis = getAnalysis();
    if (!analysis || analysis.source !== view.state.doc.toString()) return;
    const docLen = view.state.doc.length;
    const marks = kindInlayMarks(analysis, getAmbient?.() ?? null).filter((m) => m.at <= docLen);
    const set = Decoration.set(marks.map((m) => Decoration.widget({ widget: new InlayWidget(m.label), side: 1 }).range(m.at)), true);
    view.dispatch({ effects: setInlays.of(set) });
  };
  return { extension: compartment.of(field), compartment, field, build };
}
