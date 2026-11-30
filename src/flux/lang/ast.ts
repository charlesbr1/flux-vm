// src/flux/lang/ast.ts — the typed AST of Flux + lowering from the Lezer CST.
//
// P0 deliverable: `parse → typed AST`. One node interface per construct of the normative
// grammar (§4.1.2); the P1 kind-inference walker (§3.2.9) consumes THIS shape, never the raw
// CST. Lowering is TOTAL over grammatically-valid trees: an error node in the CST lowers to
// an ErrorExpr/ErrorStmt leaf (live-preview needs a typed hole, §3.2.9 F), it never throws.
//
// Naming note: the single `->` production (§4.1.4 pt 1) lowers to ONE `Arrow` node — the
// lambda/pair/on/match-arm/comprehension readings are the INFERENCE's business, not the AST's.

import type { SyntaxNode, Tree } from '@lezer/common';

export interface Span {
  from: number;
  to: number;
}

// ── expressions ─────────────────────────────────────────────────────────────

export type Expr =
  | NumberLit | DecLit | DurLit | PctLit | PxLit | RateLit | SpanLit | StringLit | BoolLit | NaLit
  | IdentRef
  | Arrow | IfExpr | LetExpr | Ternary | Coalesce | BinaryExpr | NotExpr | UnaryExpr
  | CallExpr | IndexExpr | MemberExpr | SafeNavExpr | ClockExpr | WithExpr
  | InputExpr | TweenSig | MatchExpr | ListLit | RecordLit | BlockExpr | InterpStr
  | SceneExpr | ParenForm | ErrorExpr;

export interface NumberLit extends Span { kind: 'Number'; value: number; raw: string }
export interface DecLit extends Span { kind: 'Dec'; raw: string }
export interface DurLit extends Span { kind: 'Dur'; raw: string }
export interface PctLit extends Span { kind: 'Pct'; raw: string }
export interface PxLit extends Span { kind: 'Px'; raw: string }
export interface RateLit extends Span { kind: 'Rate'; raw: string }
export interface SpanLit extends Span { kind: 'Span'; raw: string }
export interface StringLit extends Span { kind: 'String'; value: string }
export interface BoolLit extends Span { kind: 'Bool'; value: boolean }
export interface NaLit extends Span { kind: 'Na' }
export interface IdentRef extends Span { kind: 'Ident'; name: string }
export interface Arrow extends Span { kind: 'Arrow'; lhs: Expr; rhs: Expr }
export interface IfExpr extends Span { kind: 'If'; cond: Expr; then: Expr; else: Expr }
export interface LetExpr extends Span { kind: 'Let'; pat: LetPat; value: Expr; body: Expr }
export interface Ternary extends Span { kind: 'Ternary'; cond: Expr; then: Expr; else: Expr }
export interface Coalesce extends Span { kind: 'Coalesce'; lhs: Expr; rhs: Expr }
export interface BinaryExpr extends Span { kind: 'Binary'; op: string; lhs: Expr; rhs: Expr }
export interface NotExpr extends Span { kind: 'Not'; operand: Expr }
export interface UnaryExpr extends Span { kind: 'Neg'; operand: Expr }
export interface CallExpr extends Span { kind: 'Call'; callee: Expr; args: Arg[] }
export interface IndexExpr extends Span { kind: 'Index'; receiver: Expr; index: Expr }
export interface MemberExpr extends Span { kind: 'Member'; receiver: Expr; field: string }
export interface SafeNavExpr extends Span { kind: 'SafeNav'; receiver: Expr; field: string }
export interface ClockExpr extends Span { kind: 'Clock'; receiver: Expr; operand: ClockOperand }
export interface WithExpr extends Span { kind: 'With'; receiver: Expr; fields: FieldAssign[] }
export interface InputExpr extends Span { kind: 'Input'; def: Expr; extras: InputArg[] }
export interface TweenSig extends Span { kind: 'TweenSig'; pair: ArrowPair; args: Arg[] }
export interface MatchExpr extends Span { kind: 'Match'; scrutinee: Expr; arms: MatchArm[] }
export interface ListLit extends Span { kind: 'List'; items: Expr[] }
export interface RecordLit extends Span { kind: 'Record'; fields: FieldAssign[] }
export interface BlockExpr extends Span { kind: 'BlockExpr'; binds: BlockBind[]; result: Expr }
export interface InterpStr extends Span { kind: 'Interp'; frags: string[]; exprs: Expr[] }
export interface SceneExpr extends Span { kind: 'Scene'; children: UiChild[] }
export interface ParenForm extends Span { kind: 'Paren'; items: ParenItem[] }
export interface ErrorExpr extends Span { kind: 'ErrorExpr' }

export interface Arg extends Span { label: string | null; value: Expr }
export interface ArrowPair extends Span { from_: Expr; to_: Expr }
export interface FieldAssign extends Span { name: string; value: Expr }
export interface BlockBind extends Span { name: string; value: Expr }
export interface ParenItem extends Span { value: Expr; rangeTo: Expr | null }
/** Un bras de match : `pat [| pat…] [if garde] -> corps` (D+E, S3). `patterns` est une LISTE
 * — le motif simple est le cas à un élément —, et `guard` est null quand le bras n'en a pas.
 * v1 : une alternance ne porte que des constructeurs SANS charge (et `na`), donc un bras à
 * plusieurs motifs ne lie RIEN (l'unification des liaisons est la v2, §6 Q4). */
export interface MatchArm extends Span { patterns: Pattern[]; guard: Expr | null; body: Expr }
export type ClockOperand =
  | { tag: 'str'; value: string }
  | { tag: 'ref'; name: string; args: Arg[] | null }
  | { tag: 'expr'; expr: Expr };
export type InputArg =
  | { tag: 'meta'; name: string; value: Expr }
  | { tag: 'extra'; value: Expr; rangeTo: Expr | null };

export type Pattern =
  | { tag: 'na' } & Span
  | { tag: 'ctor'; name: string; qual: string | null; bare: boolean; args: Pattern[] } & Span // F/β : charge = MOTIF récursif ; Q4b : `qual.name` = ctor QUALIFIÉ (`T.A`), résolution EXACTE ; `bare` = écrit SANS parens (lecture-membre : F2 réclame les charges)
  | { tag: 'record'; fields: string[] } & Span
  | { tag: 'bind'; name: string } & Span;

export type LetPat = { tag: 'ident'; name: string } | { tag: 'record'; fields: string[] };

// ── kinds (surface kindExpr, §4.1.2 — resolved against the lattice in P1) ──

export type KindExpr =
  | { tag: 'name'; name: string; args: KindArg[] | null } & Span
  | { tag: 'variant'; ctors: CtorDecl[] } & Span
  | { tag: 'record'; fields: FieldDecl[] } & Span
  | { tag: 'error' } & Span;
export type KindArg = { tag: 'kind'; kind: KindExpr } | { tag: 'num'; value: number };

export interface CtorDecl extends Span { name: string; payload: CtorField[] | null }
export interface CtorField extends Span { name: string | null; kind: KindExpr }
export interface FieldDecl extends Span { name: string; kind: KindExpr; default_: Expr | null }
export interface ParamDecl extends Span { name: string; default_: Expr | null }

// ── statements ──────────────────────────────────────────────────────────────

export type Visibility = 'pub' | 'private' | 'package' | null;

export type Stmt =
  | BindStmt | DefStmt | TypeDeclStmt | VariantDeclStmt | RecordDeclStmt | ReprStmt | ToolStmt
  | PlotStmt | MarkStmt | FillStmt | ColorBarsStmt | AlertStmt | AssertStmt
  | OnStmt | GroupStmt | RepeatStmt | ForStmt | UiElementStmt | PrimStmt | SpawnStmt
  | TweenStmt | SetStmt | EffectStmt | MorphStmt | FocusStmt | ReplayStmt | AppStmt | ImportStmt
  | ErrorStmt;

export interface BindStmt extends Span { kind: 'Bind'; vis: Visibility; pat: LetPat; value: Expr }
export interface DefStmt extends Span { kind: 'Def'; vis: Visibility; doc: string | null; name: string; params: ParamDecl[]; body: Expr }
export interface TypeDeclStmt extends Span { kind: 'TypeDecl'; vis: Visibility; name: string; params: string[]; rhs: KindExpr }
export interface VariantDeclStmt extends Span { kind: 'VariantDecl'; vis: Visibility; name: string; ctors: CtorDecl[] }
export interface RecordDeclStmt extends Span { kind: 'RecordDecl'; vis: Visibility; name: string; fields: FieldDecl[] }
export interface ReprStmt extends Span { kind: 'Repr'; vis: Visibility; name: string; params: ParamDecl[]; hooks: Hook[] }
export interface ToolStmt extends Span { kind: 'Tool'; vis: Visibility; name: string; params: ParamDecl[]; hooks: Hook[] }
export interface Hook extends Span { key: string; value: HookVal }
export type HookVal = { tag: 'prim'; prim: PrimStmt } | { tag: 'block'; block: BlockItem[] } | { tag: 'expr'; expr: Expr };

export interface PlotStmt extends Span { kind: 'Plot'; exprs: Expr[]; alias: string | null; style: BlockItem[] | null }
export interface MarkStmt extends Span { kind: 'Mark'; cond: Expr; label: Expr | null; style: BlockItem[] | null }
export interface FillStmt extends Span { kind: 'Fill'; lo: Expr; hi: Expr; style: BlockItem[] | null }
export interface ColorBarsStmt extends Span { kind: 'ColorBars'; cond: Expr }
export interface AlertStmt extends Span { kind: 'Alert'; cond: Expr; label: Expr | null }
export interface AssertStmt extends Span { kind: 'Assert'; cond: Expr; label: Expr | null; at: Expr | null }
export interface OnStmt extends Span { kind: 'On'; event: EventSpec; action: Action }
export type EventSpec =
  | { tag: 'named'; name: string }
  | { tag: 'every'; approx: boolean; operand: Expr }
  | { tag: 'cond'; cond: Expr };
export type Action = { tag: 'stmt'; stmt: Stmt } | { tag: 'block'; items: BlockItem[] };
/** vocabulaire GELÉ des événements canvas nommés (display §9 — la grammaire les lit par
 * mot-clé) : source unique grammaire ⇄ validateur de plan (sanitizer T6, draw.ts). */
export const SCENE_EVENT_NAMES: readonly string[] = ['hover', 'click', 'drag', 'enter', 'exit', 'move', 'wheel'];
/** vocabulaire GELÉ des effets (`flash <target> { … }`) — même source unique. */
export const SCENE_EFFECT_NAMES: readonly string[] = ['flash', 'bounce', 'pulse', 'shake'];
export interface GroupStmt extends Span { kind: 'Group'; body: BlockItem[] | null }
export interface RepeatStmt extends Span { kind: 'Repeat'; count: Expr; binder: string; body: BlockItem[] | null }
/** Compréhension : `for c in xs { child… }` (A, S2 ; la forme fléchée est RETIRÉE — ruling
 * owner Q1 2026-07-25, `parse.ts` la nomme et donne le remède). UNE forme
 * abaissée — la flèche est le cas à UN enfant —, si bien qu'aucun consommateur n'a deux
 * chemins : chacun itère `children`. Ordre d'émission : par ITÉRATION (les enfants d'un
 * élément restent groupés), jamais par enfant. */
export interface ForStmt extends Span { kind: 'For'; binder: string; coll: Expr; children: UiChild[] }
export interface UiElementStmt extends Span { kind: 'UiElement'; head: Expr; children: UiChild[] }
export interface PrimStmt extends Span { kind: 'Prim'; prim: string; content: Expr | null; style: BlockItem[] | null; when: Expr | null }
export interface SpawnStmt extends Span { kind: 'Spawn'; mode: { tag: 'spawn' } | { tag: 'burst'; count: Expr } | { tag: 'rate'; rate: Expr }; prim: PrimStmt }
export interface TweenStmt extends Span { kind: 'Tween'; path: string[]; pair: ArrowPair; over: Expr | null }
export interface SetStmt extends Span { kind: 'Set'; path: string[]; value: Expr }
export interface EffectStmt extends Span { kind: 'Effect'; effect: string; target: Expr | null; style: BlockItem[] | null }
export interface MorphStmt extends Span { kind: 'Morph'; target: string; over: Expr | null; style: BlockItem[] | null }
export interface FocusStmt extends Span { kind: 'Focus'; args: Arg[] }
export interface ReplayStmt extends Span { kind: 'Replay'; fromCond: Expr; over: Expr }
export interface AppStmt extends Span { kind: 'App'; name: string; capabilities: CapRef[]; members: AppMember[] }
export interface CapRef extends Span { ns: string | null; verb: string }
export interface AppMember extends Span { head: string; params: ParamDecl[]; body: { tag: 'ui'; ui: UiElementStmt } | { tag: 'expr'; expr: Expr } }
export interface ImportStmt extends Span { kind: 'Import'; author: string; pkg: string; alias: string | null }
export interface ErrorStmt extends Span { kind: 'ErrorStmt' }

export type BlockItem = { tag: 'prop'; prop: PropEntry } | { tag: 'stmt'; stmt: Stmt };
export interface PropEntry extends Span { name: string; value: PropValue | null }
export type PropValue =
  | { tag: 'pair'; pair: ArrowPair }
  | { tag: 'range'; lo: Expr; hi: Expr }
  | { tag: 'expr'; expr: Expr };
export type UiChild =
  | { tag: 'element'; el: UiElementStmt }
  | { tag: 'for'; stmt: ForStmt }
  | { tag: 'when'; cond: Expr; child: UiChild }
  | { tag: 'prim'; prim: PrimStmt }
  | { tag: 'expr'; expr: Expr };

export interface Program extends Span { kind: 'Program'; stmts: Stmt[]; lowerOverflow?: boolean }

// ── trivia (comments) — the ONE definition every gap-reader shares ───────────

/** A `@skip` comment node of the grammar (`//…`, `///…`, `/* … *\/`). */
export const isTriviaNode = (name: string): boolean => name.endsWith('Comment');

/** Blank every comment in `s`, ISO-LENGTH (offsets preserved), string-aware. THE single
 * definition of "a comment is whitespace" for every consumer that reads RAW SOURCE between
 * two CST nodes — the AST's own operator/label recovery (gapScan) and the editor's operator
 * overlay (semantic-tokens.ts). Both mirror grammar/tokens.ts; keeping one implementation is
 * what stops the mirrors from drifting apart (candidate C added `/* … *\/` to a rule that had
 * been written twice for `//`). A quote opens a string only if it CLOSES on the same line —
 * the lexer's own rule (scanFrag fails on NL), so a stray apostrophe cannot eat the rest. */
export function maskTrivia(s: string): string {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < s.length && s[j] !== c && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1;
      if (j < s.length && s[j] === c) { out += s.slice(i, j + 1); i = j + 1; continue; }
      out += c; i++; continue;                               // unterminated ⇒ plain character
    }
    if (c === '/' && (s[i + 1] === '/' || s[i + 1] === '*')) {
      const block = s[i + 1] === '*';
      const end = block ? s.indexOf('*/', i + 2) : s.indexOf('\n', i + 2);
      const stop = end < 0 ? s.length : block ? end + 2 : end;
      for (; i < stop; i++) out += ' ';                      // iso-length: offsets stay exact
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// ── lowering ────────────────────────────────────────────────────────────────

class Lowerer {
  private readonly src: string;
  constructor(src: string) {
    this.src = src;
  }

  text(n: SyntaxNode): string {
    return this.src.slice(n.from, n.to);
  }

  /** Text of a NUMERIC-family literal, separators removed (candidate B). Stripping ONCE here
   * — the single boundary where source text becomes a literal value — is what keeps `raw`
   * meaningful for the ~15 downstream readers (parseDec, litDurMs/litSpanBars/litPxValue, the
   * `%` slice, infer's scale regex…): none of them ever sees a `_`. Spans (`from`/`to`) still
   * point at the source, so diagnostics underline what the author wrote. */
  private numText(n: SyntaxNode): string {
    const t = this.text(n);
    return t.includes('_') ? t.replaceAll('_', '') : t;
  }

  /** Named (non-keyword-leaf) children — keyword leaves have lowercase names. COMMENTS ARE
   * NOT CHILDREN: a `@skip` comment node sits in the CST wherever it was written, and every
   * positional read below (« the node after the ARROW », « the first non-VisMod kid ») would
   * otherwise pick the comment and lower a silent hole. Proven by execution before the fix:
   * `for c in xs { // k⏎dot(c) }` parsed CLEAN yet lowered an ErrorExpr child, and `pub // c⏎x = 1`
   * an ErrorStmt — both reachable with `//` alone, both made everyday by `/* … *\/` (candidate C). */
  private kids(n: SyntaxNode, name?: string): SyntaxNode[] {
    const out: SyntaxNode[] = [];
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (isTriviaNode(c.name)) continue;
      if (name ? c.name === name : true) out.push(c);
    }
    return out;
  }
  private kid(n: SyntaxNode, name: string): SyntaxNode | null {
    return n.getChild(name);
  }
  private hasKw(n: SyntaxNode, word: string): boolean {
    return n.getChild(word) !== null;
  }

  program(tree: Tree): Program {
    const root = tree.topNode;
    const stmts: Stmt[] = [];
    let pendingDoc: string | null = null;
    for (let c = root.firstChild; c; c = c.nextSibling) {
      if (c.name === 'DocComment') {
        pendingDoc = this.text(c).replace(/^\/\/\/\s?/, '');
        continue;
      }
      if (this.isStmtNode(c)) {
        const st = this.stmt(c);
        if (st.kind === 'Def' && pendingDoc !== null) st.doc = pendingDoc;
        stmts.push(st);
        pendingDoc = null;
      }
    }
    return { kind: 'Program', from: root.from, to: root.to, stmts };
  }

  private isStmtNode(n: SyntaxNode): boolean {
    return STMT_NODES.has(n.name);
  }

  stmt(n: SyntaxNode): Stmt {
    switch (n.name) {
      case 'DeclStmt': {
        const vis = (this.kid(n, 'VisMod') ? this.text(this.kid(n, 'VisMod')!) : null) as Visibility;
        const inner = this.kids(n).find((c) => c.name !== 'VisMod');
        if (!inner) return { kind: 'ErrorStmt', from: n.from, to: n.to };
        return this.decl(inner, vis);
      }
      case 'ReservedStmt': // §4.1.1 mot réservé (test) — le diagnostic vit en parse.ts ; ici un trou typé
        return { kind: 'ErrorStmt', from: n.from, to: n.to };
      case 'PlotStmt': {
        const asKw = n.getChild('as');
        const exprs = this.kids(n)
          .filter((c) => EXPR_NODES.has(c.name) && (!asKw || c.to <= asKw.from)) // l'alias n'est PAS une série
          .map((c) => this.expr(c));
        const alias = this.hasKw(n, 'as') ? this.identAfterKw(n, 'as') : null;
        return { kind: 'Plot', from: n.from, to: n.to, exprs, alias, style: this.optBlock(n) };
      }
      case 'MarkStmt': {
        const [cond, label] = this.condPlusLabel(n);
        return { kind: 'Mark', from: n.from, to: n.to, cond, label, style: this.optBlock(n) };
      }
      case 'FillStmt': {
        const es = this.kids(n).filter((c) => EXPR_NODES.has(c.name)).map((c) => this.expr(c));
        return { kind: 'Fill', from: n.from, to: n.to, lo: es[0] ?? this.errExpr(n), hi: es[1] ?? this.errExpr(n), style: this.optBlock(n) };
      }
      case 'ColorBarsStmt':
        return { kind: 'ColorBars', from: n.from, to: n.to, cond: this.firstExpr(n) };
      case 'AlertStmt': {
        const [cond, label] = this.condPlusLabel(n);
        return { kind: 'Alert', from: n.from, to: n.to, cond, label };
      }
      case 'AssertStmt': {
        const es = this.kids(n).filter((c) => EXPR_NODES.has(c.name) || c.name === 'String' || c.name === 'InterpStr');
        const cond = es.length ? this.expr(es[0]) : this.errExpr(n);
        let label: Expr | null = null;
        let at: Expr | null = null;
        const rest = es.slice(1).map((c) => this.expr(c));
        const hasAt = this.hasKw(n, 'at');
        if (rest.length === 2) [label, at] = [rest[0], rest[1]];
        else if (rest.length === 1) hasAt ? (at = rest[0]) : (label = rest[0]);
        return { kind: 'Assert', from: n.from, to: n.to, cond, label, at };
      }
      case 'OnStmt': {
        const event = this.eventSpec(n);
        const actionNode = this.kids(n).find((c) => c.name === 'Block' || STMT_NODES.has(c.name));
        const action: Action = !actionNode
          ? { tag: 'stmt', stmt: { kind: 'ErrorStmt', from: n.from, to: n.to } }
          : actionNode.name === 'Block'
            ? { tag: 'block', items: this.blockItems(actionNode) }
            : { tag: 'stmt', stmt: this.stmt(actionNode) };
        return { kind: 'On', from: n.from, to: n.to, event, action };
      }
      case 'GroupStmt':
        return { kind: 'Group', from: n.from, to: n.to, body: this.optBlock(n) };
      case 'RepeatStmt': {
        const count = this.firstExpr(n);
        const binder = this.identAfterKw(n, 'as') ?? '';
        return { kind: 'Repeat', from: n.from, to: n.to, count, binder, body: this.optBlock(n) };
      }
      case 'ForStmt': {
        // landmark split: binder = Ident before `in`, coll = the expr node between `in` and the
        // brace body (keyword leaves ARE tree nodes — reviewed finding F2). UNE forme d'enfant
        // depuis le ruling Q1 : le corps `{ … }`, ses enfants dans l'ordre du bloc.
        const inKw = n.getChild('in');
        const block = this.kid(n, 'UiBlock');
        const binderNode = this.kids(n, 'Ident').find((i) => !inKw || i.to <= inKw.from);
        const collNode = this.kids(n).find(
          (c) => EXPR_NODES.has(c.name) && (!inKw || c.from >= inKw.to) && (!block || c.to <= block.from),
        );
        return {
          kind: 'For', from: n.from, to: n.to,
          binder: binderNode ? this.text(binderNode) : '',
          coll: collNode ? this.expr(collNode) : this.errExpr(n),
          children: block ? this.uiChildren(block) : [],
        };
      }
      case 'UiElement':
        return this.uiElement(n);
      case 'PrimStmt':
        return this.primStmt(n);
      case 'SpawnStmt': {
        const prim = this.kid(n, 'PrimStmt');
        const primL = prim ? this.primStmt(prim) : this.primStmtFromPrimitive(n);
        const count = this.hasKw(n, 'burst') ? this.firstExpr(n) : null;
        const rate = this.hasKw(n, 'rate') && this.hasKw(n, 'emit') ? this.firstExpr(n) : null;
        const mode = this.hasKw(n, 'burst')
          ? ({ tag: 'burst', count: count ?? this.errExpr(n) } as const)
          : this.hasKw(n, 'emit')
            ? ({ tag: 'rate', rate: rate ?? this.errExpr(n) } as const)
            : ({ tag: 'spawn' } as const);
        return { kind: 'Spawn', from: n.from, to: n.to, mode, prim: primL };
      }
      case 'TweenStmt': {
        const pathNode = this.kid(n, 'PropPath');
        const pair = this.kid(n, 'ArrowPair');
        const over = this.kid(n, 'OverClause');
        return {
          kind: 'Tween', from: n.from, to: n.to,
          path: pathNode ? this.kids(pathNode, 'Ident').map((i) => this.text(i)) : [],
          pair: pair ? this.arrowPair(pair) : { from: n.from, to: n.to, from_: this.errExpr(n), to_: this.errExpr(n) },
          over: over ? this.firstExpr(over) : null,
        };
      }
      case 'SetStmt': {
        const pathNode = this.kid(n, 'PropPath');
        return {
          kind: 'Set', from: n.from, to: n.to,
          path: pathNode ? this.kids(pathNode, 'Ident').map((i) => this.text(i)) : [],
          value: this.firstExpr(n),
        };
      }
      case 'EffectStmt': {
        const effect = SCENE_EFFECT_NAMES.find((w) => this.hasKw(n, w)) ?? '';
        const target = this.kids(n).find((c) => EXPR_NODES.has(c.name));
        return {
          kind: 'Effect', from: n.from, to: n.to, effect,
          target: target ? this.expr(target) : null,
          style: this.optBlock(n),
        };
      }
      case 'MorphStmt': {
        const id = this.kid(n, 'Ident');
        const over = this.kid(n, 'OverClause');
        return {
          kind: 'Morph', from: n.from, to: n.to,
          target: id ? this.text(id) : '',
          over: over ? this.firstExpr(over) : null,
          style: this.optBlock(n),
        };
      }
      case 'FocusStmt':
        return { kind: 'Focus', from: n.from, to: n.to, args: this.args(n) };
      case 'ReplayStmt': {
        const over = this.kid(n, 'OverClause');
        return {
          kind: 'Replay', from: n.from, to: n.to,
          fromCond: this.firstExpr(n),
          over: over ? this.firstExpr(over) : this.errExpr(n),
        };
      }
      case 'AppStmt': {
        const name = this.kid(n, 'Ident');
        const body = this.kid(n, 'AppBody');
        const caps: CapRef[] = [];
        const members: AppMember[] = [];
        if (body) {
          for (const m of this.kids(body)) {
            if (m.name === 'CapEntry') {
              const list = this.kid(m, 'CapList');
              if (list) {
                for (const c of this.kids(list)) {
                  if (c.name === 'CapRef') {
                    const [ns, verb] = this.text(c).split(':');
                    caps.push({ from: c.from, to: c.to, ns, verb });
                  } else if (c.name === 'Ident') {
                    caps.push({ from: c.from, to: c.to, ns: null, verb: this.text(c) });
                  }
                }
              }
            } else if (m.name === 'MemberDef') {
              const head = ['init', 'update', 'view', 'subs', 'contributes'].find((w) => this.hasKw(m, w)) ?? '';
              const ui = this.kid(m, 'UiElement');
              const exprNode = this.kids(m).find((c) => EXPR_NODES.has(c.name));
              members.push({
                from: m.from, to: m.to, head,
                params: this.params(m),
                body: ui
                  ? { tag: 'ui', ui: this.uiElement(ui) }
                  : { tag: 'expr', expr: exprNode ? this.expr(exprNode) : this.errExpr(m) },
              });
            }
          }
        }
        return { kind: 'App', from: n.from, to: n.to, name: name ? this.text(name) : '', capabilities: caps, members };
      }
      case 'ImportStmt': {
        const pkg = this.kid(n, 'PkgRef');
        const ids = pkg ? this.kids(pkg, 'Ident').map((i) => this.text(i)) : [];
        return {
          kind: 'Import', from: n.from, to: n.to,
          author: ids[0] ?? '', pkg: ids[1] ?? '',
          alias: this.identAfterKw(n, 'as'),
        };
      }
      default:
        return { kind: 'ErrorStmt', from: n.from, to: n.to };
    }
  }

  private decl(n: SyntaxNode, vis: Visibility): Stmt {
    switch (n.name) {
      case 'BindStmt': {
        const pat = this.letPat(n);
        return { kind: 'Bind', from: n.from, to: n.to, vis, pat, value: this.lastExpr(n) };
      }
      case 'DefStmt': {
        const doc = null; // DocComment is a skipped node; attached later if needed
        const name = this.kid(n, 'Ident');
        return {
          kind: 'Def', from: n.from, to: n.to, vis, doc,
          name: name ? this.text(name) : '',
          params: this.params(n),
          body: this.lastExpr(n),
        };
      }
      case 'TypeDecl': {
        const ids = this.kids(n, 'Ident').map((i) => this.text(i));
        const kindNode = this.kid(n, 'KindExpr');
        return {
          kind: 'TypeDecl', from: n.from, to: n.to, vis,
          name: ids[0] ?? '', params: ids.slice(1),
          rhs: kindNode ? this.kindExpr(kindNode) : { tag: 'error', from: n.from, to: n.to },
        };
      }
      case 'VariantDecl': {
        const name = this.kid(n, 'Ident');
        const body = this.kid(n, 'VariantBody');
        return {
          kind: 'VariantDecl', from: n.from, to: n.to, vis,
          name: name ? this.text(name) : '',
          ctors: body ? this.kids(body, 'CtorDecl').map((c) => this.ctorDecl(c)) : [],
        };
      }
      case 'RecordDecl': {
        const name = this.kid(n, 'Ident');
        const body = this.kid(n, 'RecordBody');
        return {
          kind: 'RecordDecl', from: n.from, to: n.to, vis,
          name: name ? this.text(name) : '',
          fields: body ? this.kids(body, 'FieldDecl').map((f) => this.fieldDecl(f)) : [],
        };
      }
      case 'ReprStmt':
      case 'ToolStmt': {
        const name = this.kid(n, 'Ident');
        const block = this.kid(n, n.name === 'ReprStmt' ? 'ReprBlock' : 'ToolBlock');
        const hooks: Hook[] = [];
        if (block) {
          for (const h of this.kids(block)) {
            if (h.name !== 'ReprHook' && h.name !== 'ToolHook') continue;
            const key = this.kids(h).find((c) => c.name === 'ReprKey' || c.name === 'ToolKey');
            const prim = this.kid(h, 'PrimStmt');
            const blk = this.kid(h, 'Block');
            const exprNode = this.kids(h).find((c) => EXPR_NODES.has(c.name));
            const value: HookVal = prim
              ? { tag: 'prim', prim: this.primStmt(prim) }
              : blk
                ? { tag: 'block', block: this.blockItems(blk) }
                : { tag: 'expr', expr: exprNode ? this.expr(exprNode) : this.errExpr(h) };
            hooks.push({ from: h.from, to: h.to, key: key ? this.text(key) : '', value });
          }
        }
        const base = { from: n.from, to: n.to, vis, name: name ? this.text(name) : '', params: this.params(n), hooks };
        return n.name === 'ReprStmt' ? { kind: 'Repr', ...base } : { kind: 'Tool', ...base };
      }
      default:
        return { kind: 'ErrorStmt', from: n.from, to: n.to };
    }
  }

  // ── expression lowering ────────────────────────────────────────────────────

  expr(n: SyntaxNode): Expr {
    switch (n.name) {
      case 'Number': return { kind: 'Number', from: n.from, to: n.to, value: Number(this.numText(n)), raw: this.numText(n) };
      case 'Dec': return { kind: 'Dec', from: n.from, to: n.to, raw: this.numText(n) };
      case 'Dur': return { kind: 'Dur', from: n.from, to: n.to, raw: this.numText(n) };
      case 'Pct': return { kind: 'Pct', from: n.from, to: n.to, raw: this.numText(n) };
      case 'Px': return { kind: 'Px', from: n.from, to: n.to, raw: this.numText(n) };
      case 'Rate': return { kind: 'Rate', from: n.from, to: n.to, raw: this.numText(n) };
      case 'Span': return { kind: 'Span', from: n.from, to: n.to, raw: this.numText(n) };
      case 'String': return { kind: 'String', from: n.from, to: n.to, value: this.unescapeStr(this.text(n)) };
      case 'Bool': return { kind: 'Bool', from: n.from, to: n.to, value: this.text(n) === 'true' };
      case 'Na': return { kind: 'Na', from: n.from, to: n.to };
      case 'Ident': return { kind: 'Ident', from: n.from, to: n.to, name: this.text(n) };
      case 'Arrow': {
        const [l, r] = this.twoExprs(n);
        return { kind: 'Arrow', from: n.from, to: n.to, lhs: l, rhs: r };
      }
      case 'IfExpr': {
        const es = this.exprKids(n);
        return { kind: 'If', from: n.from, to: n.to, cond: es[0] ?? this.errExpr(n), then: es[1] ?? this.errExpr(n), else: es[2] ?? this.errExpr(n) };
      }
      case 'LetExpr': {
        const pat = this.letPat(n);
        const es = this.exprKids(n, true);
        return { kind: 'Let', from: n.from, to: n.to, pat, value: es[0] ?? this.errExpr(n), body: es[1] ?? this.errExpr(n) };
      }
      case 'Ternary': {
        const es = this.exprKids(n);
        return { kind: 'Ternary', from: n.from, to: n.to, cond: es[0] ?? this.errExpr(n), then: es[1] ?? this.errExpr(n), else: es[2] ?? this.errExpr(n) };
      }
      case 'Coalesce': {
        const [l, r] = this.twoExprs(n);
        return { kind: 'Coalesce', from: n.from, to: n.to, lhs: l, rhs: r };
      }
      case 'OrExpr': return this.chain(n, () => 'or');
      case 'AndExpr': return this.chain(n, () => 'and');
      case 'CmpExpr': return this.binary(n, this.cmpOp(n));
      case 'AddExpr': return this.chain(n, (g) => (g.includes('+') ? '+' : '-'));
      case 'MulExpr': return this.chain(n, (g) => ['*', '/', '%'].find((o) => g.includes(o)) ?? '?');
      case 'NotExpr': return { kind: 'Not', from: n.from, to: n.to, operand: this.firstExpr(n) };
      case 'UnaryExpr': return { kind: 'Neg', from: n.from, to: n.to, operand: this.firstExpr(n) };
      case 'CallExpr': {
        const kids = this.kids(n).filter((c) => EXPR_NODES.has(c.name) || c.name === 'InputExpr');
        const callee = kids.length ? this.expr(kids[0]) : this.errExpr(n);
        return { kind: 'Call', from: n.from, to: n.to, callee, args: this.args(n, kids[0]) };
      }
      case 'IndexExpr': {
        const [r, i] = this.twoExprs(n);
        return { kind: 'Index', from: n.from, to: n.to, receiver: r, index: i };
      }
      case 'MemberExpr': {
        const receiver = this.firstExpr(n);
        // c.3 — le champ admet les tokens spécialisés `then`/`not` (grammaire memberField) : le
        // token de champ est le DERNIER kid parmi Ident/then/not (« last Ident » seul rendait
        // `order.then` → field 'order', le récepteur). field = la STRING nue ('then'/'not').
        const ids = this.kids(n).filter((c) => c.name === 'Ident' || c.name === 'then' || c.name === 'not');
        return { kind: 'Member', from: n.from, to: n.to, receiver, field: ids.length ? this.text(ids[ids.length - 1]) : '' };
      }
      case 'SafeNavExpr': {
        const receiver = this.firstExpr(n);
        const ids = this.kids(n, 'Ident');
        return { kind: 'SafeNav', from: n.from, to: n.to, receiver, field: ids.length ? this.text(ids[ids.length - 1]) : '' };
      }
      case 'ClockExpr': {
        const receiver = this.firstExpr(n);
        return { kind: 'Clock', from: n.from, to: n.to, receiver, operand: this.clockOperand(n) };
      }
      case 'WithExpr': {
        const receiver = this.firstExpr(n);
        const body = this.kid(n, 'RecordUpdateBody');
        return {
          kind: 'With', from: n.from, to: n.to, receiver,
          fields: body ? this.kids(body, 'FieldAssign').map((f) => this.fieldAssign(f)) : [],
        };
      }
      case 'InputExpr': {
        const kids = this.kids(n);
        const defNode = kids.find((c) => EXPR_NODES.has(c.name) || c.name === 'ListLit');
        // `input(1+2)` / `input(-5)` / plage `input(5, -10..10)` : const-fold un DÉFAUT ou une BORNE arithmétique
        // CONSTANTE (Number, Neg, Binary +−*/%) en un Number littéral, pour que infer/dag le voient comme un
        // littéral (sans quoi dag droppe la borne → clamp non-borné). Un défaut NON-const (`input(close+5)`,
        // `input(-close)`) ne folde PAS → reste → rejeté proprement par infer (ErrArg), jamais un dag malformé.
        const foldConst = (e: Expr): Expr => {
          // `input((1+2))` / borne `(1-5)..(2*10)` : déballe un Paren mono-item non-plage (miroir infer)
          // — sans quoi la borne parenthésée est droppée du dag → clamp non-borné.
          if (e.kind === 'Paren' && e.items.length === 1 && e.items[0].rangeTo === null) return foldConst(e.items[0].value);
          if (e.kind === 'Neg') {
            const o = foldConst(e.operand);
            return o.kind === 'Number' ? { kind: 'Number', from: e.from, to: e.to, value: -o.value, raw: String(-o.value) } : (o === e.operand ? e : { ...e, operand: o });
          }
          if (e.kind === 'Binary' && INPUT_ARITH.has(e.op)) {
            const l = foldConst(e.lhs), r = foldConst(e.rhs);
            // ne folde QUE si le résultat est FINI : `input(1/0)`→Inf, `input(0/0)`/`input(2%0)`→NaN
            // ne foldent pas → restent Binary → infer ErrArg (un défaut non-fini est invalide).
            if (l.kind === 'Number' && r.kind === 'Number') { const v = INPUT_ARITH.get(e.op)!(l.value, r.value); if (Number.isFinite(v)) return { kind: 'Number', from: e.from, to: e.to, value: v, raw: String(v) }; }
            return (l === e.lhs && r === e.rhs) ? e : { ...e, lhs: l, rhs: r };
          }
          return e;
        };
        const extras: InputArg[] = [];
        for (const c of kids) {
          if (c.name === 'MetaArg') {
            const id = this.kid(c, 'Ident');
            const v = this.kids(c).find((k) => k.name === 'String' || k.name === 'InterpStr');
            extras.push({ tag: 'meta', name: id ? this.text(id) : '', value: v ? this.expr(v) : this.errExpr(c) });
          } else if (c.name === 'InputExtra') {
            const es = this.exprKids(c);
            extras.push({ tag: 'extra', value: foldConst(es[0] ?? this.errExpr(c)), rangeTo: es[1] ? foldConst(es[1]) : null });
          }
        }
        return { kind: 'Input', from: n.from, to: n.to, def: foldConst(defNode ? this.expr(defNode) : this.errExpr(n)), extras };
      }
      case 'TweenSig': {
        const pairNode = this.kid(n, 'ArrowPair');
        return {
          kind: 'TweenSig', from: n.from, to: n.to,
          pair: pairNode ? this.arrowPair(pairNode) : { from: n.from, to: n.to, from_: this.errExpr(n), to_: this.errExpr(n) },
          args: this.args(n),
        };
      }
      case 'MatchExpr': {
        const scrutinee = this.firstExpr(n);
        return {
          kind: 'Match', from: n.from, to: n.to, scrutinee,
          arms: this.kids(n, 'MatchArm').map((a) => this.matchArm(a)),
        };
      }
      case 'ListLit':
        return { kind: 'List', from: n.from, to: n.to, items: this.exprKids(n) };
      case 'RecordLit':
        return { kind: 'Record', from: n.from, to: n.to, fields: this.kids(n, 'FieldAssign').map((f) => this.fieldAssign(f)) };
      case 'BlockExpr': {
        const binds = this.kids(n, 'BlockBind').map((b) => {
          const id = this.kid(b, 'Ident');
          return { from: b.from, to: b.to, name: id ? this.text(id) : '', value: this.lastExpr(b) };
        });
        const exprs = this.kids(n).filter((c) => EXPR_NODES.has(c.name));
        return { kind: 'BlockExpr', from: n.from, to: n.to, binds, result: exprs.length ? this.expr(exprs[exprs.length - 1]) : this.errExpr(n) };
      }
      case 'InterpStr': {
        const frags: string[] = [];
        const exprs: Expr[] = [];
        let cursor = n.from;
        for (const c of this.kids(n)) {
          if (c.name === 'StrHead' || c.name === 'StrMid' || c.name === 'StrTail') {
            const t = this.text(c);
            frags.push(this.unescapeStr(t)); // A12 : \{ \} \\ seulement
            cursor = c.to;
          } else if (EXPR_NODES.has(c.name)) {
            exprs.push(this.expr(c));
          }
        }
        return { kind: 'Interp', from: n.from, to: n.to, frags, exprs };
      }
      case 'SceneExpr': {
        const block = this.kid(n, 'UiBlock');
        return { kind: 'Scene', from: n.from, to: n.to, children: block ? this.uiChildren(block) : [] };
      }
      case 'ParenForm': {
        // Une CHAÎNE de parens purs ((((x)))) est du GROUPING sans sémantique : descente ITÉRATIVE
        // jusqu'au ParenForm porteur de contenu, abaissé en UN SEUL nœud Paren (span = parens
        // EXTERNES). Sans elle, chaque niveau coûtait une frame au Lowerer PUIS à Infer — la
        // légalité d'une chaîne profonde (pin 900 parens) dépendait de l'état de tiering JIT
        // (frames interprétées ~3-5× plus grosses) : ErrTotal à froid, propre à chaud. La forme
        // Paren survit (arrow-params infer:4561, draw, foldConst) — seule la chaîne s'aplatit.
        let m = n;
        for (;;) {
          const inner = this.kids(m).filter((c) => EXPR_NODES.has(c.name) || c.name === 'RANGE');
          if (inner.length === 1 && inner[0].name === 'ParenForm') { m = inner[0]; continue; }
          break;
        }
        // RANGE is a NAMED leaf: a range item is expr RANGE expr in the child sequence (F6)
        const items: ParenItem[] = [];
        const kids = this.kids(m).filter((c) => EXPR_NODES.has(c.name) || c.name === 'RANGE');
        let idx = 0;
        while (idx < kids.length) {
          const a = kids[idx];
          if (a.name === 'RANGE') { idx++; continue; }
          if (kids[idx + 1]?.name === 'RANGE' && kids[idx + 2] && EXPR_NODES.has(kids[idx + 2].name)) {
            items.push({ from: a.from, to: kids[idx + 2].to, value: this.expr(a), rangeTo: this.expr(kids[idx + 2]) });
            idx += 3;
          } else {
            items.push({ from: a.from, to: a.to, value: this.expr(a), rangeTo: null });
            idx += 1;
          }
        }
        return { kind: 'Paren', from: n.from, to: n.to, items };
      }
      default:
        return { kind: 'ErrorExpr', from: n.from, to: n.to };
    }
  }

  // ── small helpers ──────────────────────────────────────────────────────────

  private errExpr(n: SyntaxNode): ErrorExpr {
    return { kind: 'ErrorExpr', from: n.from, to: n.to };
  }
  private exprKids(n: SyntaxNode, skipPat = false): Expr[] {
    const out: Expr[] = [];
    let first = true;
    for (const c of this.kids(n)) {
      if (skipPat && first && (c.name === 'Ident' || c.name === 'RecordPat')) { first = false; continue; }
      if (EXPR_NODES.has(c.name)) out.push(this.expr(c));
    }
    return out;
  }
  private firstExpr(n: SyntaxNode): Expr {
    const c = this.kids(n).find((k) => EXPR_NODES.has(k.name));
    return c ? this.expr(c) : this.errExpr(n);
  }
  private lastExpr(n: SyntaxNode): Expr {
    const all = this.kids(n).filter((k) => EXPR_NODES.has(k.name));
    return all.length ? this.expr(all[all.length - 1]) : this.errExpr(n);
  }
  private twoExprs(n: SyntaxNode): [Expr, Expr] {
    const es = this.exprKids(n);
    return [es[0] ?? this.errExpr(n), es[1] ?? this.errExpr(n)];
  }
  private binary(n: SyntaxNode, op: string): BinaryExpr {
    const [l, r] = this.twoExprs(n);
    return { kind: 'Binary', from: n.from, to: n.to, op, lhs: l, rhs: r };
  }
  /** #8 chain-repeat CST node (n-ary level) → LEFT-FOLDED Binary AST (associativity of the
   * old stratified encoding preserved; op read per masked gap — comments never fool it). */
  private chain(n: SyntaxNode, opOf: (gap: string) => string): Expr {
    const es = this.kids(n).filter((c) => EXPR_NODES.has(c.name));
    if (es.length === 0) return this.errExpr(n);
    let acc = this.expr(es[0]);
    for (let i = 1; i < es.length; i++) {
      const op = opOf(this.gapScan(es[i - 1].to, es[i].from));
      acc = { kind: 'Binary', from: n.from, to: es[i].to, op, lhs: acc, rhs: this.expr(es[i]) };
    }
    return acc;
  }
  /** Strip delimiters/braces + unescape the A12 set (\{ \} \\) — other backslashes pass
   * through verbatim. Shared by atomic strings, interp fragments and clock-operand strings. */
  private unescapeStr(raw: string): string {
    return raw.slice(1, -1).replace(/\\([{}\\])/g, '$1');
  }
  /** Gap text with comments blanked — operator/label recovery must never read through a
   * comment (reviewed findings F3/F4/F6/F7 ; candidate C extends it to `/* … *\/`). */
  private gapScan(from: number, to: number): string {
    return maskTrivia(this.src.slice(from, to));
  }
  private cmpOp(n: SyntaxNode): string {
    if (this.hasKw(n, 'cross_up')) return 'cross_up';
    if (this.hasKw(n, 'cross_down')) return 'cross_down';
    const es = this.kids(n).filter((c) => EXPR_NODES.has(c.name));
    if (es.length === 2) {
      const g = this.gapScan(es[0].to, es[1].from);
      for (const op of ['<=', '>=', '==', '!=', '<', '>']) if (g.includes(op)) return op;
    }
    return '?';
  }
  private identAfterKw(n: SyntaxNode, word: string): string | null {
    const kwNode = n.getChild(word);
    if (!kwNode) return null;
    for (let c = kwNode.nextSibling; c; c = c.nextSibling) {
      if (c.name === 'Ident') return this.text(c);
      if (c.name === 'PkgRef') continue;
    }
    return null;
  }
  private condPlusLabel(n: SyntaxNode): [Expr, Expr | null] {
    const es = this.kids(n).filter((c) => EXPR_NODES.has(c.name));
    const cond = es.length ? this.expr(es[0]) : this.errExpr(n);
    const label = es.length > 1 ? this.expr(es[1]) : null;
    return [cond, label];
  }
  private optBlock(n: SyntaxNode): BlockItem[] | null {
    const b = this.kid(n, 'Block');
    return b ? this.blockItems(b) : null;
  }
  private blockItems(n: SyntaxNode): BlockItem[] {
    const out: BlockItem[] = [];
    for (const c of this.kids(n)) {
      if (c.name === 'PropEntry') {
        const id = this.kid(c, 'Ident');
        const pv = this.propValue(c);
        out.push({ tag: 'prop', prop: { from: c.from, to: c.to, name: id ? this.text(id) : '', value: pv } });
      } else if (STMT_NODES.has(c.name)) {
        out.push({ tag: 'stmt', stmt: this.stmt(c) });
      }
    }
    return out;
  }
  private propValue(entry: SyntaxNode): PropValue | null {
    const pair = this.kid(entry, 'ArrowPair');
    if (pair) return { tag: 'pair', pair: this.arrowPair(pair) };
    const range = this.kid(entry, 'PropRange');
    if (range) {
      const es = this.exprKids(range);
      return { tag: 'range', lo: es[0] ?? this.errExpr(range), hi: es[1] ?? this.errExpr(range) };
    }
    const es = this.kids(entry).filter((c) => EXPR_NODES.has(c.name) && c.name !== 'Ident');
    const idKids = this.kids(entry, 'Ident');
    if (es.length) return { tag: 'expr', expr: this.expr(es[0]) };
    if (idKids.length > 1) return { tag: 'expr', expr: this.expr(idKids[1]) };
    return null;
  }
  private arrowPair(n: SyntaxNode): ArrowPair {
    const [a, b] = this.twoExprs(n);
    return { from: n.from, to: n.to, from_: a, to_: b };
  }
  private fieldAssign(n: SyntaxNode): FieldAssign {
    const id = this.kid(n, 'Ident');
    return { from: n.from, to: n.to, name: id ? this.text(id) : '', value: this.lastExpr(n) };
  }
  private letPat(n: SyntaxNode): LetPat {
    const rec = this.kid(n, 'RecordPat');
    if (rec) return { tag: 'record', fields: this.kids(rec, 'Ident').map((i) => this.text(i)) };
    const id = this.kid(n, 'Ident');
    return { tag: 'ident', name: id ? this.text(id) : '' };
  }
  private params(n: SyntaxNode): ParamDecl[] {
    return this.kids(n, 'Param').map((p) => {
      const id = this.kid(p, 'Ident');
      const lit = this.kids(p).find((c) => LITERAL_NODES.has(c.name));
      return { from: p.from, to: p.to, name: id ? this.text(id) : '', default_: lit ? this.expr(lit) : null };
    });
  }
  private args(n: SyntaxNode, skip?: SyntaxNode | null): Arg[] {
    // args live as inlined `arg` children: `Ident ":" expr` or bare expr. Pairwise fold:
    // an Ident whose comment-masked gap to the NEXT expr contains ':' is that expr's label (F7).
    const kids = this.kids(n)
      .filter((c) => EXPR_NODES.has(c.name))
      .filter((c) => !(skip && c.from === skip.from && c.to === skip.to));
    const out: Arg[] = [];
    let i = 0;
    while (i < kids.length) {
      const k = kids[i];
      const next = kids[i + 1];
      if (k.name === 'Ident' && next && this.gapScan(k.to, next.from).includes(':')) {
        out.push({ from: k.from, to: next.to, label: this.text(k), value: this.expr(next) });
        i += 2;
      } else {
        out.push({ from: k.from, to: k.to, label: null, value: this.expr(k) });
        i += 1;
      }
    }
    return out;
  }
  private eventSpec(n: SyntaxNode): EventSpec {
    const NAMED = SCENE_EVENT_NAMES;
    for (const w of NAMED) {
      if (this.hasKw(n, w)) return { tag: 'named', name: w };
    }
    const every = this.kid(n, 'EveryExpr');
    if (every) return { tag: 'every', approx: this.text(every).includes('~'), operand: this.firstExpr(every) };
    const cond = this.firstExpr(n);
    // the @extend fork may resolve a bare event head as Ident — the reading is SEMANTIC (C28)
    if (cond.kind === 'Ident' && NAMED.includes(cond.name)) return { tag: 'named', name: cond.name };
    return { tag: 'cond', cond };
  }
  private matchArm(n: SyntaxNode): MatchArm {
    // landmarks (mêmes que ForStmt) : les MOTIFS précèdent le `if` (ou la flèche), la GARDE
    // vit entre `if` et la flèche, le CORPS la suit. Discriminer par NOM serait faux : un
    // motif nu et une garde nue sont tous deux des `Ident`.
    const ifKw = n.getChild('if');
    const arrow = n.getChild('ARROW');
    const patEnd = ifKw ? ifKw.from : arrow ? arrow.from : n.to;
    const patterns = this.kids(n).filter((c) => c.to <= patEnd).map((c) => this.patternOf(c));
    const guardNode = ifKw && arrow
      ? this.kids(n).find((c) => c.from >= ifKw.to && c.to <= arrow.from)
      : undefined;
    return {
      from: n.from, to: n.to,
      patterns: patterns.length ? patterns : [{ tag: 'bind', name: '', from: n.from, to: n.to }],
      guard: guardNode ? this.expr(guardNode) : null,
      body: this.lastExpr(n),
    };
  }
  private static readonly PATTERN_NODES = new Set(['Ident', 'Na', 'CtorPat', 'QualPat', 'RecordPat']);
  private patternOf(p: SyntaxNode): Pattern {
    if (p.name === 'Na') return { tag: 'na', from: p.from, to: p.to };
    if (p.name === 'CtorPat') {
      // F/β : tête = le PREMIER Ident (garanti par la grammaire) ; le reste = des MOTIFS
      // récursifs (Na | CtorPat | QualPat | RecordPat | Ident-liaison), positionnels.
      const ks = this.kids(p).filter((c) => Lowerer.PATTERN_NODES.has(c.name));
      const head = ks[0];
      return {
        tag: 'ctor', name: head !== undefined && head.name === 'Ident' ? this.text(head) : '',
        qual: null, bare: false,
        args: ks.slice(1).map((k) => this.patternOf(k)), from: p.from, to: p.to,
      };
    }
    if (p.name === 'QualPat') {
      // Q4b : `T.A` / `T.A(x…)` — DEUX Idents de tête (résolution EXACTE `T.A`), les charges
      // dans le nœud QualArgs ; sans lui, la forme est NUE (lecture-membre : F2 réclame).
      const ids = this.kids(p, 'Ident');
      const argsNode = this.kids(p).find((c) => c.name === 'QualArgs');
      const argKs = argsNode !== undefined ? this.kids(argsNode).filter((c) => Lowerer.PATTERN_NODES.has(c.name)) : [];
      return {
        tag: 'ctor', name: ids[1] !== undefined ? this.text(ids[1]) : '',
        qual: ids[0] !== undefined ? this.text(ids[0]) : null, bare: argsNode === undefined,
        args: argKs.map((k) => this.patternOf(k)), from: p.from, to: p.to,
      };
    }
    if (p.name === 'RecordPat') {
      return { tag: 'record', fields: this.kids(p, 'Ident').map((i) => this.text(i)), from: p.from, to: p.to };
    }
    return { tag: 'bind', name: p.name === 'Ident' ? this.text(p) : '', from: p.from, to: p.to };
  }
  private clockOperand(n: SyntaxNode): ClockOperand {
    // children after '@': String | Ident (args)? | ( expr )
    const kids = this.kids(n).filter((c) => EXPR_NODES.has(c.name));
    const receiver = kids[0];
    const rest = kids.slice(1);
    if (!rest.length) return { tag: 'expr', expr: this.errExpr(n) };
    const c = rest[0];
    if (c.name === 'String') return { tag: 'str', value: this.unescapeStr(this.text(c)) };
    if (c.name === 'Ident') {
      const args = rest.length > 1 ? rest.slice(1).map((a) => ({ from: a.from, to: a.to, label: null, value: this.expr(a) })) : null;
      return { tag: 'ref', name: this.text(c), args };
    }
    void receiver;
    return { tag: 'expr', expr: this.expr(c) };
  }
  private kindExpr(n: SyntaxNode): KindExpr {
    const vb = this.kid(n, 'VariantBody');
    if (vb) return { tag: 'variant', ctors: this.kids(vb, 'CtorDecl').map((c) => this.ctorDecl(c)), from: n.from, to: n.to };
    const rb = this.kid(n, 'RecordBody');
    if (rb) return { tag: 'record', fields: this.kids(rb, 'FieldDecl').map((f) => this.fieldDecl(f)), from: n.from, to: n.to };
    const id = this.kid(n, 'Ident');
    const argsNode = this.kid(n, 'KindArgs');
    let args: KindArg[] | null = null;
    if (argsNode) {
      args = [];
      let prevEnd = argsNode.from + 1; // after '(' — the minus token is anonymous, so the
      for (const c of this.kids(argsNode)) { // sign is read from the comment-masked gap (F5)
        if (c.name === 'KindExpr') {
          args.push({ tag: 'kind', kind: this.kindExpr(c) });
        } else if (c.name === 'Number') {
          const neg = this.gapScan(prevEnd, c.from).includes('-');
          const v = Number(this.numText(c));
          args.push({ tag: 'num', value: neg ? -v : v });
        }
        prevEnd = c.to;
      }
    }
    return { tag: 'name', name: id ? this.text(id) : '', args, from: n.from, to: n.to };
  }
  private ctorDecl(n: SyntaxNode): CtorDecl {
    const id = this.kid(n, 'Ident');
    const fields = this.kids(n, 'CtorField');
    return {
      from: n.from, to: n.to,
      name: id ? this.text(id) : '',
      payload: this.text(n).includes('(') ? fields.map((f) => this.ctorField(f)) : null,
    };
  }
  private ctorField(n: SyntaxNode): CtorField {
    const kindNode = this.kid(n, 'KindExpr');
    const id = this.kid(n, 'Ident');
    const named = id !== null && this.gapScan(id.to, kindNode ? kindNode.from : n.to).includes(':');
    return {
      from: n.from, to: n.to,
      name: named && id ? this.text(id) : null,
      kind: kindNode ? this.kindExpr(kindNode) : { tag: 'error', from: n.from, to: n.to },
    };
  }
  private fieldDecl(n: SyntaxNode): FieldDecl {
    const id = this.kid(n, 'Ident');
    const kindNode = this.kid(n, 'KindExpr');
    const lit = this.kids(n).filter((c) => LITERAL_NODES.has(c.name) || c.name === 'Na');
    const defNode = lit.length && kindNode && lit[lit.length - 1].from > kindNode.to ? lit[lit.length - 1] : null;
    return {
      from: n.from, to: n.to,
      name: id ? this.text(id) : '',
      kind: kindNode ? this.kindExpr(kindNode) : { tag: 'error', from: n.from, to: n.to },
      default_: defNode ? this.expr(defNode) : null,
    };
  }
  private uiElement(n: SyntaxNode): UiElementStmt {
    const block = this.kid(n, 'UiBlock');
    const headNode = this.kids(n).find((c) => EXPR_NODES.has(c.name));
    let head: Expr;
    if (headNode) {
      head = this.expr(headNode);
    } else {
      // stmt-level form: Ident (args)? — synthesize the same Call/Ident head shape
      const id = this.kid(n, 'Ident');
      const idExpr: Expr = id ? { kind: 'Ident', from: id.from, to: id.to, name: this.text(id) } : this.errExpr(n);
      const hasCall = id && this.gapScan(id.to, block ? block.from : n.to).trimStart().startsWith('(');
      head = hasCall ? { kind: 'Call', from: n.from, to: block ? block.from : n.to, callee: idExpr, args: this.args(n) } : idExpr;
    }
    return { kind: 'UiElement', from: n.from, to: n.to, head, children: block ? this.uiChildren(block) : [] };
  }
  private uiChildren(block: SyntaxNode): UiChild[] {
    const out: UiChild[] = [];
    for (const c of this.kids(block)) {
      const child = this.uiChildOf(c);
      if (child) out.push(child);
    }
    return out;
  }
  private uiChildOf(c: SyntaxNode): UiChild | null {
    if (c.name === 'UiElement') return { tag: 'element', el: this.uiElement(c) };
    if (c.name === 'ForStmt') return { tag: 'for', stmt: this.stmt(c) as ForStmt };
    if (c.name === 'WhenChild') {
      const condNode = this.kids(c).find((k) => EXPR_NODES.has(k.name));
      const cond = condNode ? this.expr(condNode) : this.errExpr(c);
      const inner = condNode
        ? this.kids(c).filter((k) => k.from >= condNode.to).map((k) => this.uiChildOf(k)).find((x) => x !== null)
        : null;
      return { tag: 'when', cond, child: inner ?? { tag: 'expr', expr: this.errExpr(c) } };
    }
    if (c.name === 'PrimStmt') return { tag: 'prim', prim: this.primStmt(c) };
    if (EXPR_NODES.has(c.name)) return { tag: 'expr', expr: this.expr(c) };
    return null;
  }
  private primStmt(n: SyntaxNode): PrimStmt {
    const primKw = [...SHAPE_PRIMS, ...CONTENT_PRIMS].find((w) => this.text(n).startsWith(w));
    const shape = this.kid(n, 'ShapePrim');
    const content = this.kid(n, 'ContentPrim');
    const name = shape ? this.text(shape) : content ? this.text(content) : primKw ?? '';
    const contentExpr = content
      ? this.kids(n).find((c) => EXPR_NODES.has(c.name))
      : null;
    const whenExpr = this.hasKw(n, 'when') ? this.lastExpr(n) : null;
    return {
      kind: 'Prim', from: n.from, to: n.to, prim: name,
      content: contentExpr ? this.expr(contentExpr) : null,
      style: this.optBlock(n),
      when: whenExpr,
    };
  }
  private primStmtFromPrimitive(n: SyntaxNode): PrimStmt {
    // SpawnStmt's primitive is inlined: ShapePrim/ContentPrim + optional Block are direct kids
    return this.primStmt(n);
  }
}

const SHAPE_PRIMS = ['dot', 'circle', 'ring', 'rect', 'square', 'triangle', 'poly', 'line', 'path', 'backdrop', 'column'];
const CONTENT_PRIMS = ['text', 'image', 'svg', 'sparkline'];

const STMT_NODES = new Set([
  'DeclStmt', 'PlotStmt', 'MarkStmt', 'FillStmt', 'ColorBarsStmt', 'AlertStmt', 'AssertStmt',
  'OnStmt', 'GroupStmt', 'RepeatStmt', 'ForStmt', 'UiElement', 'PrimStmt', 'SpawnStmt',
  'TweenStmt', 'SetStmt', 'EffectStmt', 'MorphStmt', 'FocusStmt', 'ReplayStmt', 'AppStmt', 'ImportStmt',
  'ReservedStmt', // §4.1.1 mot réservé v1 (test) — bloc post-v1 §4.6.4 ; lowered to ErrorStmt, diag en parse.ts
]);

const EXPR_NODES = new Set([
  'Number', 'Dec', 'Dur', 'Pct', 'Px', 'Rate', 'Span', 'String', 'Bool', 'Na', 'Ident',
  'Arrow', 'IfExpr', 'LetExpr', 'Ternary', 'Coalesce', 'OrExpr', 'AndExpr', 'NotExpr', 'CmpExpr',
  'AddExpr', 'MulExpr', 'UnaryExpr', 'CallExpr', 'IndexExpr', 'MemberExpr', 'SafeNavExpr',
  'ClockExpr', 'WithExpr', 'InputExpr', 'TweenSig', 'MatchExpr', 'ListLit', 'RecordLit',
  'BlockExpr', 'InterpStr', 'SceneExpr', 'ParenForm',
]);

export const LITERAL_NODES = new Set(['Number', 'Dec', 'Dur', 'Pct', 'Px', 'Span', 'String', 'Bool']);

/** P1-a fns : dégroupage de Paren 1-item sans range (l'idiome svOf) — SOURCE UNIQUE des deux
 * étages (infer.synthFnCapable/sonde, dag.dagFnProbe/dagFnValueOf) : une divergence de
 * dégroupage serait une divergence de ROUTE type↔lowering. */
export function deparen(x0: Expr): Expr {
  let x = x0;
  while (x.kind === 'Paren' && x.items.length === 1 && x.items[0].rangeTo === null) x = x.items[0].value;
  return x;
}

/** R3 (architecture de sonde) : le FILTRE DE FORME des positions fn-capables — les seules
 * formes qu'une expression-fonction peut prendre (Arrow, réf/liaison, sélection, portées,
 * appel-combinateur). Tout le reste (littéraux, binaires, index, member…) est DONNÉE sans
 * sonde — zéro surcoût sur le chemin commun. SOURCE UNIQUE des deux étages. */
// b-17 F-1 : `Match` est EXCLU À DESSEIN — un match qui rend une fonction est refusé
// NOMMÉ à l'inférence (infer.match : « la sélection de fonctions passe par l'if-fonction »),
// le miroir des deux étages est donc le REFUS, pas l'abaissement (sel = la seule voie v1).
const FN_CAPABLE_SHAPES: ReadonlySet<string> = new Set(['Arrow', 'Ident', 'Call', 'If', 'Ternary', 'Let', 'BlockExpr']);
export function fnShapeCapable(e: Expr): boolean {
  const d = deparen(e);
  // P1-c c.2 (M5) : le Member-À-RECEVEUR-IDENT est fn-capable — la seule forme Member qui
  // puisse porter une fonction (le prélude `ns.membre`, D-C2 ; un a.b.c niché n'est jamais
  // stdlib en v1 — surface de sonde minimale). Pour TOUT Member non-stdlib, l'évaluation
  // des deux étages rend 'data'/le Synth de projection — le comportement d'hier.
  if (d.kind === 'Member') return deparen(d.receiver).kind === 'Ident'; // P1-d.2 (c29-F-4, fixPAREN) : (cfg).cmp ≡ cfg.cmp
  return FN_CAPABLE_SHAPES.has(d.kind);
}

/** ST8 (statué owner 2026-07-27, fns) : à une position LAMBDA, un `_` NU (déparenthésé)
 * est TOUJOURS le placeholder T8 — jamais une référence à une liaison `_` externe,
 * quel que soit son rail. Partout ailleurs, `_` reste un nom ordinaire (doctrine
 * « les noms ne sont jamais réservés »). Partagé infer/dag (miroir exact). */
export function isBareUnderscore(e: Expr): boolean {
  const d = deparen(e);
  return d.kind === 'Ident' && d.name === '_';
}

/** R3/R4 : une expression MENTIONNE-t-elle un `_` LIBRE (le placeholder T8) ? Gate de la
 * sonde — un corps-`_` (`map(v, myDef(_))`) ne doit jamais être sondé là où `_` n'est pas
 * lié (ErrUnbound parasite) ; il appartient au wrap T8. R4 F-2 : la marche est CONSCIENTE
 * DE LA PORTÉE des lambdas — un Arrow dont un PARAMÈTRE s'appelle `_` lie tout son
 * sous-arbre (`(_) -> _ * 2` est une lambda EXPLICITE, jamais un corps-placeholder) ; le
 * lhs d'un Arrow (les noms de paramètres) n'est jamais une mention. Résidu conservatif
 * consigné : un `_` lié par un let/bloc interne compte encore comme libre (le binder est
 * une string de pat, pas un Ident — seul le CORPS re-mentionnant `_` route wrap ; rare et
 * sûr : la position appelante gate en plus sur « `_` non-lié dans l'env »). */
export function mentionsUnderscore(e: Expr): boolean {
  const arrowParams = (lhs: unknown): string[] => {
    const rec = lhs as Record<string, unknown>;
    if (rec !== null && typeof rec === 'object' && rec.kind === 'Ident') return [String(rec.name)];
    if (rec !== null && typeof rec === 'object' && rec.kind === 'Paren') {
      const out: string[] = [];
      for (const it of (rec.items as Array<Record<string, unknown>>) ?? []) {
        const v = it.value as Record<string, unknown> | undefined;
        if (it.rangeTo === null && v !== undefined && v.kind === 'Ident') out.push(String(v.name));
      }
      return out;
    }
    return [];
  };
  const walk = (o: unknown): boolean => {
    if (o === null || typeof o !== 'object') return false;
    if (Array.isArray(o)) return o.some(walk);
    const rec = o as Record<string, unknown>;
    if (rec.kind === 'Arrow') {
      if (arrowParams(rec.lhs).includes('_')) return false; // `_` LIÉ par ce paramètre — sous-arbre couvert
      return walk(rec.rhs); // le lhs = des noms de paramètres, jamais des mentions
    }
    if (rec.kind === 'Ident' && rec.name === '_') return true;
    for (const k of Object.keys(rec)) {
      if (k === 'from' || k === 'to') continue;
      if (walk(rec[k])) return true;
    }
    return false;
  };
  return walk(e);
}

/** P1-b (paiement b-1 HIGH-1) : la LIBERTÉ de `_` pour la lecture-argument D-B1 — le
 * miroir de mentionsUnderscore, CONSCIENT DES CINQ LIEURS de `_` du langage (b-6) :
 * le paramètre d'Arrow · la position d'argument à SPEC-LAMBDA (wrap T8, b-1) · le
 * let/bloc/destructure INTERNE (b-4) · le MOTIF-RECORD d'un bras de match (b-5) ·
 * le `for` d'une scène-expression (b-6 ; repeat couvert par symétrie). Chaque
 * clôture affirmée a été réfutée une fois (b-2, b-6) : la liste se RE-VÉRIFIE à
 * tout nouveau nœud liant de la grammaire.
 * La connaissance des specs est INJECTÉE (zéro cycle d'import) :
 * - hoIdx(nom) : index d'arguments lambda-spec'd à SAUTER (dérivés des tables Sig) ;
 * - isApplyCallee(nom) : def utilisateur / liaison-fn — territoire APPLY : on descend
 *   (la capture externe y est la règle gravée FN-B5) ;
 * - isNamespace(nom) : receveur-namespace (vec/tree/…) — lookup « ns.membre ».
 * Callee Member à receveur NON-namespace (UFCS `w9.map(…)`, projections, verbes table
 * enchaînés) : args sautés EN BLOC, receveur scanné (conservateur — leur `_` reste au
 * binder interne ou ErrUnbound, ≡ pré-b). Callee-expression (curry, paren-arrow) =
 * apply : on descend. */
export function mentionsUnderscoreFreeArg(e: Expr, k: {
  hoIdx: (calleeName: string) => ReadonlySet<number> | undefined;
  isApplyCallee: (name: string) => boolean;
  isNamespace: (name: string) => boolean;
  labelAt: (qualifiedName: string, index: number) => string | undefined; // b-9 F-1 : le nom DOCUMENTAIRE de la position i (namespaces policés)
  stdlibHoIdx: (ns: string, member: string) => ReadonlySet<number> | undefined; // b-18 F-1 : positions-FN d'un membre du PRÉLUDE (receveur VIVANT, shadow-aware côté appelant) — undefined ⇔ pas un membre stdlib vivant
  defFnIdx: (calleeName: string, argCount: number) => ReadonlySet<number> | undefined; // b-20 F-2 rév. c-9 : positions-fn d'un DEF utilisateur à corps-Arrow — rails = L'ÉCHELLE DU CALLEE (fn-liaison/ctor/UNSHADOWABLE tuent ; une liaison de DONNÉES ne tue PAS — le def garde la main) + count-1-arg (c9-F2, par APPEL d'où argCount)
  defParamNames: (calleeName: string) => readonly string[] | undefined; // b25-F-1 : les NOMS de params du def (la D14 du scan — un def est MIXTE par définition, le skip doit résoudre les étiquettes ; le prélude n'en a pas besoin : mixtes = 0 épinglé)
}): boolean {
  const arrowParams = (lhs: unknown): string[] => {
    const rec = lhs as Record<string, unknown>;
    if (rec !== null && typeof rec === 'object' && rec.kind === 'Ident') return [String(rec.name)];
    if (rec !== null && typeof rec === 'object' && rec.kind === 'Paren') {
      const out: string[] = [];
      for (const it of (rec.items as Array<Record<string, unknown>>) ?? []) {
        const v = it.value as Record<string, unknown> | undefined;
        if (it.rangeTo === null && v !== undefined && v.kind === 'Ident') out.push(String(v.name));
      }
      return out;
    }
    return [];
  };
  const walk = (o: unknown): boolean => {
    if (o === null || typeof o !== 'object') return false;
    if (Array.isArray(o)) return o.some(walk);
    const rec = o as Record<string, unknown>;
    if (rec.kind === 'Arrow') {
      if (arrowParams(rec.lhs).includes('_')) return false; // `_` LIÉ par ce paramètre
      return walk(rec.rhs);
    }
    // b-4 MED-1 : le TROISIÈME binder de `_` — un let/bloc/destructure INTERNE qui lie
    // `_` couvre sa suite (la RHS voit encore le `_` EXTERNE ; le corps/les binds
    // suivants/le résultat lisent le `_` LIÉ — les compter faisait capturer
    // `d9(let _ = 3 in _ * 2)`, une DONNÉE valide pré-b). Le gate T8 garde son
    // consigné R4 (l'effet y est inerte) — seul le scan-argument honore ce binder.
    if (rec.kind === 'Let') {
      const pat = rec.pat as { tag: string; name?: string; fields?: string[] };
      const bindsU = pat.tag === 'ident' ? pat.name === '_' : ((pat.fields as string[] | undefined) ?? []).includes('_');
      if (walk(rec.value)) return true;
      return bindsU ? false : walk(rec.body);
    }
    if (rec.kind === 'BlockExpr') {
      for (const b of ((rec.binds as Array<Record<string, unknown>>) ?? [])) {
        if (walk(b.value)) return true;
        if (b.name === '_') return false; // les binds suivants + le résultat lisent le `_` du bloc
      }
      return walk(rec.result);
    }
    // b-5 MED-1 : le QUATRIÈME binder de `_` — le MOTIF-RECORD d'un bras de match
    // (racine ou charge de ctor, à toute profondeur) destructure et LIE `_` sur la
    // garde et le corps du bras. Le motif `_` NU est un WILDCARD (ne lie rien —
    // miroir infer) ; le scrutinee voit le `_` EXTERNE.
    if (rec.kind === 'Match') {
      if (walk(rec.scrutinee)) return true;
      for (const arm of ((rec.arms as Array<Record<string, unknown>>) ?? [])) {
        const pats = (arm.patterns as Array<{ tag: string; fields?: string[]; args?: unknown[] }>) ?? [];
        const patBindsU = (p: { tag: string; fields?: string[]; args?: unknown[] }): boolean => {
          if (p.tag === 'record') return (p.fields ?? []).includes('_');
          if (p.tag === 'ctor') return ((p.args as Array<{ tag: string; fields?: string[]; args?: unknown[] }>) ?? []).some(patBindsU);
          return false;
        };
        if (!pats.some(patBindsU) && (walk(arm.guard) || walk(arm.body))) return true;
      }
      return false;
    }
    if (rec.kind === 'Call') {
      const callee = deparen(rec.callee as Expr) as unknown as Record<string, unknown>;
      const args = (rec.args as Array<Record<string, unknown>>) ?? [];
      if (callee.kind === 'Ident' && callee.name === '_') return true; // b-3 LOW-3 : `_`-callee EST une mention (miroir du gate T8 — `hof9(_(3))` lit λ_. _(3))
      // b-9 F-1 (répare la vague) : les labels des namespaces POLICÉS sont POSITIONNELS-
      // documentaires — la position écrite EST la position résolue quand chaque label est
      // LÉGAL à sa place (k.labelAt) : le skip par index reste juste et `_` COMPOSE aux
      // positions données étiquetées (7/7 cellules opt.* re-vivantes). Un label ILLÉGAL/
      // déplacé ⇒ skip EN BLOC (fail-closed : la cause VRAIE de policedLabels parle —
      // l'ex-consigné b-3 reste payé). Branche Ident (verbes table) : labels appariés
      // par NOM ⇒ skip en bloc conservateur inchangé (aucune perte légale prouvée).
      const hasLabel = (): boolean => args.some((a) => a.label !== null && a.label !== undefined);
      if (callee.kind === 'Ident') {
        const nm = String(callee.name);
        if (!k.isApplyCallee(nm)) {
          const skip = k.hoIdx(nm);
          if (skip !== undefined) return hasLabel() ? false : args.some((a, i) => !skip.has(i) && walk(a.value));
        }
        // b-20 F-2 : un DEF utilisateur à corps-Arrow = le jumeau du prélude — ses
        // positions-fn lisent leur `_` en interne (skip), les positions DONNÉE composent.
        // b25-F-1 : la D14 AU SCAN aussi (le 5e lecteur, branche DEF — mixte par
        // définition, l'argument mixtes=0 du prélude n'y vaut pas) : étiqueté par NOM,
        // positionnel au COMPTEUR ; étiquette irrésoluble ⇒ fail-closed en bloc.
        const dskip = k.defFnIdx(nm, args.length);
        if (dskip !== undefined) {
          const pnames = k.defParamNames(nm);
          let pi = 0;
          let unknownLabel = false;
          const rpos = args.map((a) => {
            if (a.label === null || a.label === undefined) return pi++;
            const ix = pnames !== undefined ? pnames.indexOf(String(a.label)) : -1;
            if (ix < 0) unknownLabel = true;
            return ix;
          });
          if (unknownLabel) return false;
          return args.some((a, j) => !dskip.has(rpos[j]) && walk(a.value));
        }
        return args.some((a) => walk(a.value));
      }
      if (callee.kind === 'Member') {
        const recv = deparen(callee.receiver as Expr) as unknown as Record<string, unknown>;
        if (recv.kind === 'Ident' && k.isNamespace(String(recv.name))) {
          const qn = `${String(recv.name)}.${String(callee.field)}`;
          const skip = k.hoIdx(qn);
          if (skip !== undefined) {
            const labelsOk = args.every((a, i) => a.label === null || a.label === undefined || k.labelAt(qn, i) === a.label);
            return labelsOk ? args.some((a, i) => !skip.has(i) && walk(a.value)) : false;
          }
          return args.some((a) => walk(a.value)); // verbe DONNÉE d'un namespace : `_` compose
        }
        if (recv.kind === 'Ident') {
          // b-18 F-1 : membre du PRÉLUDE (order/pred/fn/agg VIVANT — le callback est
          // shadow-aware, il rend undefined sinon) : les positions FONCTION lisent leur
          // `_` en INTERNE (D-B1/FN-C3-2 — by(_.close) inchangé), les positions DONNÉE
          // COMPOSENT vers l'extérieur (fn.id(_) + 1 ≡ id9(_) + 1, le jumeau def —
          // l'aveuglement UFCS refusait « + sur une valeur-FONCTION » un programme légal).
          // Labels : fail-closed en bloc, miroir de la branche Ident (defs à labels).
          const sk = k.stdlibHoIdx(String(recv.name), String(callee.field));
          // c11-F-1 : les étiquettes du prélude sont LÉGALES (c10-F-3) et ne changent PAS
          // quelles positions sont fn (mixtes = 0/24, invariant ÉPINGLÉ au chargement :
          // skip-par-index ≡ skip-résolu — prouvé 9 072 programmes c-11) — le blanket
          // hasLabel→false refusait fn.id(x: _) + 1 là où le positionnel calcule.
          if (sk !== undefined) return args.some((a, i) => !sk.has(i) && walk(a.value));
        }
        return walk(callee.receiver); // UFCS/projection : args sautés EN BLOC
      }
      return walk(rec.callee) || args.some((a) => walk(a.value)); // callee-expression = apply
    }
    // b-6 MED-1 : le CINQUIÈME lieur — le `for` d'une SCÈNE-EXPRESSION
    // (ForStmt.binder, une STRING comme BlockBind.name) lie `_` sur ses enfants ;
    // `coll` voit le `_` EXTERNE. Sans ce cas, une scène-argument était lue
    // λ_. scene{…} et le refus « présentation dans l'analyse » DISPARAISSAIT
    // (fail-open). Repeat = le même patron binder/corps — PORTANT (b-7 : atteignable
    // via `;` dans le Block d'une primitive — expr → Scene → Prim → Repeat).
    if (rec.kind === 'For' || rec.kind === 'Repeat') {
      if (walk(rec.kind === 'For' ? rec.coll : rec.count)) return true;
      if (rec.binder === '_') return false;
      return walk(rec.kind === 'For' ? rec.children : rec.body);
    }
    if (rec.kind === 'Ident' && rec.name === '_') return true;
    for (const key of Object.keys(rec)) {
      if (key === 'from' || key === 'to') continue;
      if (walk(rec[key])) return true;
    }
    return false;
  };
  return walk(e);
}
// opérateurs arithmétiques const-foldés dans un DÉFAUT/BORNE d'input (`input(1+2)`, `input(60*24)`, `input(10 % 3)`) —
// foldConst opère sur l'AST : `%` n'y est vu que comme `Binary(%)` (vrai modulo, ESPACÉ) ; `10%` est un `Pct`
// (pourcentage) que foldConst ne touche pas — donc aucune ambiguïté ici (l'ambiguïté est LEXER, déjà tranchée).
const INPUT_ARITH = new Map<string, (a: number, b: number) => number>([['+', (a, b) => a + b], ['-', (a, b) => a - b], ['*', (a, b) => a * b], ['/', (a, b) => a / b], ['%', (a, b) => a % b]]);

/** Lower a parsed tree to the typed AST. Total: never throws on grammatically-broken input,
 * and a pathologically deep nesting (recursion limit) degrades to a flagged empty program
 * instead of a crash (the checker turns the flag into [ErrTotal]). */
export function lowerProgram(src: string, tree: Tree): Program {
  try {
    return new Lowerer(src).program(tree);
  } catch (e) {
    if (e instanceof RangeError) {
      return { kind: 'Program', from: 0, to: src.length, stmts: [], lowerOverflow: true };
    }
    throw e;
  }
}
