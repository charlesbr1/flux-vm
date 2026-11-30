// src/flux/editor/semantic-tokens.ts — l'OVERLAY SÉMANTIQUE de l'éditeur Flux (H3, D2).
//
// La 2e couche du paradigme TextMate+semantic-tokens : M1 (couche syntaxique) ne colore que
// les positions non-ambiguës du CST ; ICI, depuis l'AST TYPÉ (infalsifiable), on peint :
//   1. les rôles def/réf que M1 a DÉLIBÉRÉMENT différés (contrat du sceau M1) : noms de bind
//      (fxe-bind — y compris déstructuration/let/BlockExpr/binder de for), noms de def
//      (fxe-def-fn), callee d'appel (fxe-call), champ de `.`/`?.` (fxe-field), racine de
//      namespace en réception (fxe-ns), ctor de MOTIF (fxe-ctor) ;
//   2. la COLORATION PAR KIND (§10.1/§3.2.6(5) « un seul vocabulaire ») : chaque référence
//      de valeur porte fxe-k-<famille> (price/level/volume/osc/signal/color/…) lue de
//      l'analyse — l'éditeur MONTRE le système dimensionnel ;
//   3. les opérateurs (tokens lezer ANONYMES — leçon M1) : binaires (fxe-op / fxe-op-cmp),
//      `=` de bind (fxe-op-def), `@` d'horloge (fxe-clock).
//
// Cœur PUR : `semanticMarks(analysis)` → marks triés/bornés (testable node) ; l'adaptateur
// ViewPlugin mappe les décorations à travers les frappes et ne reconstruit que sur une
// analyse FRAÎCHE (source identique — generation check, jamais de positions périmées).
// Le walker AST est EXHAUSTIF à garde `never` : un variant ajouté à ast.ts CASSE ce build.

import { ViewPlugin, Decoration, EditorView } from '@codemirror/view';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import type { Analysis } from './lang-service.ts';
import { kindAt, identNameSpan, ownerVariantStmts, nsBuiltinLiveAt } from './lang-service.ts';
import { NAMESPACE_NAMES } from '../lang/infer.ts';
import type { Kind } from '../lang/kinds.ts';
import type {
  Expr, Stmt, BlockItem, UiChild, HookVal, Action, PrimStmt, MatchArm, Pattern, ParamDecl,
} from '../lang/ast.ts';
import { maskTrivia } from '../lang/ast.ts';
import { stdlibNs } from '../lang/stdlib-fns.ts'; // c-1 LOW-6

export interface SemanticMark { from: number; to: number; cls: string }

// ── famille de kind → suffixe de classe (la palette « un seul vocabulaire ») ─

export function kindFamily(k: Kind): string | null {
  switch (k.k) {
    case 'dim': {
      const d = k.dim;
      if (d.P === 1 && d.V === 0 && d.T === 0 && d.I === 0 && d.rad === 0) return k.pt ? 'price' : 'level';
      if (d.V === 1 && d.P === 0 && d.T === 0 && d.I === 0) return 'volume';
      if (d.T === 1 && d.P === 0 && d.V === 0 && d.I === 0) return 'time';
      if (d.I === 1 && d.P === 0 && d.V === 0 && d.T === 0) return 'barindex';
      return 'dim';                                          // pv, slope, dérivés — famille générique
    }
    case 'osc': return 'osc';
    case 'signal': return 'signal';
    case 'dir': return 'dir';
    case 'ratio': return 'ratio';
    case 'color': return 'color';
    case 'clock': return 'clock';
    case 'string': return 'string';
    case 'num': case 'quantity': case 'lit': return 'num';
    case 'record': return 'record';
    case 'vec': return 'vec';
    case 'ui': return 'ui';
    case 'depth': return 'depth';
    default: return null;                                    // top/bot/opaque/… : pas de peinture
  }
}

// ── le cœur pur ─────────────────────────────────────────────────────────────

const CMP_OPS = new Set(['<', '>', '<=', '>=', '==', '!=']);

export function semanticMarks(analysis: Analysis): SemanticMark[] {
  const { program, source } = analysis;
  const marks: SemanticMark[] = [];
  const push = (from: number, to: number, cls: string): void => {
    if (from >= 0 && to > from && to <= source.length) marks.push({ from, to, cls });
  };
  // F/β — la lecture sémantique §4.1.2 pour les motifs : un nom NU de profondeur est un
  // CTOR s'il résout comme constructeur NULLAIRE déclaré (lecture GLOBALE — sans le
  // contexte de variant d'infer : approximation assumée, le cas croisé est une erreur
  // diagnostiquée de toute façon), sinon une liaison.
  // b38-F-2 rév. b39-F-1/c25-F-4 : propriétaires PAR NOM inter-familles (helper partagé)
  const nullaryCtors = new Set<string>();
  for (const s of ownerVariantStmts(program.stmts)) {
    for (const c of s.ctors) if ((c.payload?.length ?? 0) === 0) nullaryCtors.add(c.name);
  }
  /** nom localisé mot-entier depuis `from` (let-pat / binder de for — pas de span AST) */
  const pushName = (from: number, name: string, cls: string): void => {
    const sp = identNameSpan(source, from, name);
    if (sp.to > sp.from) push(sp.from, sp.to, cls);
  };
  /** famille de kind d'une RÉFÉRENCE de valeur (ident / champ) — innermost à sa position */
  const pushFamily = (from: number, to: number): void => {
    const k = kindAt(analysis, from)?.kind;
    const fam = k ? kindFamily(k) : null;
    if (fam) push(from, to, `fxe-k-${fam}`);
  };

  const expr = (e: Expr): void => {
    switch (e.kind) {
      case 'Number': case 'Dec': case 'Dur': case 'Pct': case 'Px': case 'Rate': case 'Span':
      case 'String': case 'Bool': case 'Na': case 'ErrorExpr':
        return;
      case 'Ident':
        pushFamily(e.from, e.to);
        return;
      case 'Arrow': expr(e.lhs); expr(e.rhs); return;
      case 'If': expr(e.cond); expr(e.then); expr(e.else); return;
      case 'Let':
        if (e.pat.tag === 'ident') pushName(e.from, e.pat.name, 'fxe-bind');
        else for (const f of e.pat.fields) pushName(e.from, f, 'fxe-bind');
        expr(e.value); expr(e.body);
        return;
      case 'Ternary': expr(e.cond); expr(e.then); expr(e.else); return;
      case 'Coalesce': expr(e.lhs); expr(e.rhs); return;
      case 'Binary': {
        // le span de l'opérateur = l'inter-opérandes trimé (tokens lezer anonymes — M1).
        // ★ R-B : MASQUER les commentaires d'abord (remplacement iso-longueur, offsets intacts)
        // — MÊME fonction que le lowerer AST (maskTrivia, gapScan) ; sans ça, un opérateur en
        // ligne de continuation (`close // c ⏎ + open`, source VALIDE) peignait « // » en fxe-op,
        // et un bloc inline (`close /* c *\/ + open`, candidat C) peindrait « /* ».
        const gapFrom = e.lhs.to, gapTo = e.rhs.from;
        const gap = maskTrivia(source.slice(gapFrom, gapTo));
        const m = /\S+/.exec(gap);
        if (m && !/^[A-Za-z_]/.test(m[0])) {                  // and/or/cross_* = mots-clés déjà stylés
          push(gapFrom + m.index, gapFrom + m.index + m[0].length, CMP_OPS.has(m[0]) ? 'fxe-op-cmp' : 'fxe-op');
        }
        expr(e.lhs); expr(e.rhs);
        return;
      }
      case 'Not': expr(e.operand); return;
      case 'Neg': expr(e.operand); return;
      case 'Call': {
        if (e.callee.kind === 'Ident') push(e.callee.from, e.callee.to, 'fxe-call');
        else if (e.callee.kind === 'Member') {
          const recv = e.callee.receiver;
          if (recv.kind === 'Ident' && (((NAMESPACE_NAMES as readonly string[]).includes(recv.name) && nsBuiltinLiveAt(analysis, recv.name)) || stdlibNs(recv.name))) push(recv.from, recv.to, 'fxe-ns'); // c-1 LOW-6 : prélude fns aussi ; c28-F-2 : un ns builtin CÉDÉ ne se peint plus fxe-ns — expr(recv) reprend (famille de kind réelle)
          else expr(recv);
          push(e.callee.to - e.callee.field.length, e.callee.to, 'fxe-call');
        } else expr(e.callee);
        for (const a of e.args) expr(a.value);
        return;
      }
      case 'Index': expr(e.receiver); expr(e.index); return;
      case 'Member': case 'SafeNav': {
        expr(e.receiver);
        const fieldFrom = e.to - e.field.length;             // le token de champ = fin du nœud (H1 prouvé)
        push(fieldFrom, e.to, 'fxe-field');
        pushFamily(fieldFrom, e.to);                          // le kind du membre = celui du champ
        return;
      }
      case 'Clock': {
        const at = source.indexOf('@', e.receiver.to);
        if (at >= 0 && at < e.to) {
          push(at, at + 1, 'fxe-clock');
          // P8(e) : le NOM de la ref d'horloge (`close@tf("4h")`, `close@weekly`) — l'operand
          // {tag:'ref'} n'a PAS de span AST : localisation mot-entier après le @, bornée e.to
          // (même famille visuelle que le @ — c'est LA sémantique d'horloge)
          if (e.operand.tag === 'ref') {
            const sp = identNameSpan(source, at + 1, e.operand.name);
            if (sp.to > sp.from && sp.to <= e.to) push(sp.from, sp.to, 'fxe-clock');
          }
        }
        expr(e.receiver);
        if (e.operand.tag === 'expr') expr(e.operand.expr);
        else if (e.operand.tag === 'ref' && e.operand.args) for (const a of e.operand.args) expr(a.value);
        return;
      }
      case 'With': expr(e.receiver); for (const f of e.fields) { push(f.from, f.from + f.name.length, 'fxe-field-def'); expr(f.value); } return;
      case 'Input': expr(e.def); for (const x of e.extras) { if (x.tag === 'extra') { expr(x.value); if (x.rangeTo) expr(x.rangeTo); } else expr(x.value); } return;
      case 'TweenSig': expr(e.pair.from_); expr(e.pair.to_); for (const a of e.args) expr(a.value); return;
      case 'Match': expr(e.scrutinee); for (const arm of e.arms) { arm.patterns.forEach(pattern); if (arm.guard) expr(arm.guard); expr(arm.body); } return;
      case 'List': for (const it of e.items) expr(it); return;
      case 'Record': for (const f of e.fields) { push(f.from, f.from + f.name.length, 'fxe-field-def'); expr(f.value); } return; // clé = début du FieldAssign (contrat M1 : clés différées)
      case 'BlockExpr': for (const b of e.binds) { push(b.from, b.from + b.name.length, 'fxe-bind'); expr(b.value); } expr(e.result); return;
      case 'Interp': for (const x of e.exprs) expr(x); return;
      case 'Scene': for (const c of e.children) uiChild(c); return;
      case 'Paren': for (const it of e.items) { expr(it.value); if (it.rangeTo) expr(it.rangeTo); } return;
      default: { const _exhaustive: never = e; void _exhaustive; return; }
    }
  };

  const pattern = (p: Pattern): void => {
    if (p.tag === 'ctor') {
      // Q4b : la forme QUALIFIÉE peint ses DEUX segments (`T.A` — le type puis le ctor)
      if (p.qual !== null) {
        push(p.from, p.from + p.qual.length, 'fxe-ctor');
        push(p.from + p.qual.length + 1, p.from + p.qual.length + 1 + p.name.length, 'fxe-ctor');
      } else push(p.from, p.from + p.name.length, 'fxe-ctor');
      // β : les charges sont des MOTIFS récursifs — une liaison porte désormais son PROPRE
      // span AST (plus de re-recherche textuelle) ; un nom nu qui résout ctor NULLAIRE se
      // peint CTOR (lecture §4.1.2, globale) ; le reste descend récursivement.
      for (const a of p.args) {
        if (a.tag === 'bind') {
          if (a.name !== '') push(a.from, a.from + a.name.length, nullaryCtors.has(a.name) ? 'fxe-ctor' : 'fxe-bind');
        } else pattern(a);
      }
    } else if (p.tag === 'record') {
      let searchFrom = p.from;
      for (const f of p.fields) {
        const sp = identNameSpan(source, searchFrom, f);
        if (sp.to > sp.from && sp.to <= p.to) { push(sp.from, sp.to, 'fxe-bind'); searchFrom = sp.to; }
      }
    }
  };

  const params = (ps: ParamDecl[]): void => { for (const p of ps) if (p.default_) expr(p.default_); };
  /** P8(e) : segments d'un PropPath (`set p.glow = …` / `tween p.x: …`) — path: string[] SANS
   * spans AST : identNameSpan SÉQUENTIEL depuis la fin du MOT-CLÉ de tête (un segment nommé
   * `set` ne re-matche jamais le mot-clé), chaque segment borné au statement. */
  const paintPath = (searchStart: number, to: number, path: string[]): void => {
    let searchFrom = searchStart;
    for (const seg of path) {
      const sp = identNameSpan(source, searchFrom, seg);
      if (sp.to > sp.from && sp.to <= to) { push(sp.from, sp.to, 'fxe-field'); searchFrom = sp.to; }
    }
  };
  const blockItems = (items: BlockItem[] | null): void => {
    if (!items) return;
    for (const it of items) {
      if (it.tag === 'stmt') stmt(it.stmt);
      else {
        push(it.prop.from, it.prop.from + it.prop.name.length, 'fxe-field-def'); // clé de prop (blocs de style)
        if (it.prop.value) {
          const v = it.prop.value;
          if (v.tag === 'expr') expr(v.expr);
          else if (v.tag === 'pair') { expr(v.pair.from_); expr(v.pair.to_); }
          else { expr(v.lo); expr(v.hi); }
        }
      }
    }
  };
  const uiChild = (c: UiChild): void => {
    switch (c.tag) {
      case 'element': stmt(c.el); return;
      case 'for': stmt(c.stmt); return;
      case 'when': expr(c.cond); uiChild(c.child); return;
      case 'prim': prim(c.prim); return;
      case 'expr': expr(c.expr); return;
      default: { const _exhaustive: never = c; void _exhaustive; return; }
    }
  };
  const prim = (p: PrimStmt): void => { if (p.content) expr(p.content); blockItems(p.style); if (p.when) expr(p.when); };
  const hookVal = (h: HookVal): void => {
    if (h.tag === 'expr') expr(h.expr);
    else if (h.tag === 'prim') prim(h.prim);
    else blockItems(h.block);
  };
  const action = (a: Action): void => { if (a.tag === 'stmt') stmt(a.stmt); else blockItems(a.items); };

  const stmt = (s: Stmt): void => {
    switch (s.kind) {
      case 'Bind': {
        // les noms (bind simple / déstructuré) via les spans DÉJÀ calculés de l'analyse
        for (const b of analysis.bindings) {
          if (b.stmtSpan.from === s.from && b.stmtSpan.to === s.to && !b.isDef) push(b.nameSpan.from, b.nameSpan.to, 'fxe-bind');
        }
        // `=` : entre le motif et la valeur
        const eq = source.indexOf('=', s.from);
        if (eq >= 0 && eq < s.value.from) push(eq, eq + 1, 'fxe-op-def');
        expr(s.value);
        return;
      }
      case 'Def': {
        pushName(s.from, s.name, 'fxe-def-fn');
        params(s.params);
        expr(s.body);
        return;
      }
      case 'TypeDecl': case 'Import': case 'ErrorStmt': return;   // couvert par la couche syntaxique
      case 'VariantDecl': return;                                  // ctors en DÉCLARATION = syntaxique
      case 'RecordDecl': for (const f of s.fields) if (f.default_) expr(f.default_); return;
      case 'Repr': case 'Tool': params(s.params); for (const h of s.hooks) hookVal(h.value); return;
      case 'Plot': for (const x of s.exprs) expr(x); blockItems(s.style); return;
      case 'Mark': expr(s.cond); if (s.label) expr(s.label); blockItems(s.style); return;
      case 'Fill': expr(s.lo); expr(s.hi); blockItems(s.style); return;
      case 'ColorBars': expr(s.cond); return;
      case 'Alert': expr(s.cond); if (s.label) expr(s.label); return;
      case 'Assert': expr(s.cond); if (s.label) expr(s.label); if (s.at) expr(s.at); return;
      case 'On': {
        if (s.event.tag === 'every' || s.event.tag === 'cond') expr(s.event.tag === 'every' ? s.event.operand : s.event.cond);
        action(s.action);
        return;
      }
      case 'Group': blockItems(s.body); return;
      case 'Repeat': expr(s.count); pushName(s.from, s.binder, 'fxe-bind'); blockItems(s.body); return;
      case 'For': pushName(s.from, s.binder, 'fxe-bind'); expr(s.coll); s.children.forEach(uiChild); return;
      case 'UiElement': expr(s.head); for (const c of s.children) uiChild(c); return;
      case 'Prim': prim(s); return;
      case 'Spawn': {
        if (s.mode.tag === 'burst') expr(s.mode.count);
        else if (s.mode.tag === 'rate') expr(s.mode.rate);
        prim(s.prim);
        return;
      }
      case 'Tween': paintPath(s.from + 'tween'.length, s.to, s.path); expr(s.pair.from_); expr(s.pair.to_); if (s.over) expr(s.over); return;
      case 'Set': paintPath(s.from + 'set'.length, s.to, s.path); expr(s.value); return;
      case 'Effect': if (s.target) expr(s.target); blockItems(s.style); return;
      case 'Morph': if (s.over) expr(s.over); blockItems(s.style); return;
      case 'Focus': for (const a of s.args) expr(a.value); return;
      case 'Replay': expr(s.fromCond); expr(s.over); return;
      case 'App': {
        for (const m of s.members) {
          params(m.params);
          if (m.body.tag === 'expr') expr(m.body.expr);
          else stmt(m.body.ui);
        }
        return;
      }
      default: { const _exhaustive: never = s; void _exhaustive; return; }
    }
  };

  for (const s of program.stmts) stmt(s);
  // tri (from, puis to) + dédoublonnage exact — le contrat RangeSet
  marks.sort((a, b) => a.from - b.from || a.to - b.to || (a.cls < b.cls ? -1 : a.cls > b.cls ? 1 : 0));
  return marks.filter((m, i) => i === 0 || m.from !== marks[i - 1].from || m.to !== marks[i - 1].to || m.cls !== marks[i - 1].cls);
}

// ── adaptateur CM6 : ViewPlugin à décorations mappées (prouvé en e2e M-e2e) ──

/** l'overlay sémantique — reconstruit sur analyse FRAÎCHE (source ≡ doc), sinon les
 * décorations existantes sont MAPPÉES à travers l'édition (zéro flicker, zéro position fausse). */
export function fluxSemanticTokens(getAnalysis: () => Analysis | null): Extension {
  const build = (analysis: Analysis | null, docLen: number): DecorationSet => {
    if (!analysis) return Decoration.none;
    const ranges = semanticMarks(analysis)
      .filter((m) => m.to <= docLen)
      .map((m) => Decoration.mark({ class: m.cls }).range(m.from, m.to));
    return Decoration.set(ranges, true);
  };
  const plugin = ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    private analysis: Analysis | null;
    constructor(view: EditorView) {
      this.analysis = getAnalysis();
      this.decorations = this.analysis && this.analysis.source === view.state.doc.toString()
        ? build(this.analysis, view.state.doc.length) : Decoration.none;
    }
    update(u: ViewUpdate): void {
      const fresh = getAnalysis();
      if (fresh && fresh !== this.analysis && fresh.source === u.state.doc.toString()) {
        this.analysis = fresh;
        this.decorations = build(fresh, u.state.doc.length);
      } else if (u.docChanged) {
        this.decorations = this.decorations.map(u.changes);
      }
    }
  }, { decorations: (v) => v.decorations });
  return [plugin];
}
