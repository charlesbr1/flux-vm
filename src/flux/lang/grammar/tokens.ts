// src/flux/lang/grammar/tokens.ts — external tokenizers + context for the Flux grammar.
//
// Implements the four lexer devices the normative grammar (DESIGN-flux-lang.md §4.1) assigns
// to the tokenizer rather than the parse table:
//   • TERM — significant newline (§4.1.4): emitted at a newline UNLESS (a) ()/[] depth > 0,
//     (b) the previous line ends on an operator/opener/pending keyword, or (c) the next token
//     is a CONTINUATOR (normatively: ∉ ⋃FIRST(item) over every list context; the sets below
//     transcribe that rule). A non-significant newline is consumed as `newlineSkip` (skipped).
//   • Numeric family (§4.1.1 munch): NUMBER never eats a "." followed by "." or a non-digit
//     ("2..200" = NUMBER RANGE NUMBER); suffixes DEC/DUR/PCT/PX/RATE are GLUED with an
//     ident-boundary check ("1.50d"=DEC but "1.50 d"=NUMBER IDENT; "40/sec"≠RATE); SPAN
//     allows one space ("200 bars"). Separators (candidate B): a "_" is part of the literal
//     ONLY between two digits — "1_000", "1.0_5", "1e1_0"; "1_", "1__2", "1_.5", "1._5",
//     "1e_5" all stop the munch (the "_" then starts an Ident ⇒ parse error). The value is
//     separator-free from the AST down (ast.ts strips it once, at lowering).
//   • String interpolation (§4.1.1 STR_HEAD/STR_MID/STR_TAIL): a `{` inside a string opens a
//     lexer mode bounded by the existing brace counter; both '"' and "'" delimiters.
//   • CAPREF (§4.1.1): `ns:verb` lexed as ONE token ONLY where the grammar can shift it
//     (capability-list state) — the first segment is read literally even for reserved words
//     (`app:launch`).
//
// The ContextTracker carries what tokenization needs across tokens: ()/[] depth and the
// interpolation frame stack. It classifies shifted tokens by their FIRST CHARACTER (input is
// positioned at token start during shift), so it needs no term ids beyond the string family.

import { ExternalTokenizer, ContextTracker, InputStream } from '@lezer/lr';

export type Terms = Record<string, number>;

// ── context ─────────────────────────────────────────────────────────────────

interface InterpFrame {
  readonly quote: number; // char code of the opening delimiter
  readonly base: number; // brace depth when the frame opened
}

export class FluxContext {
  readonly parens: number; // combined ()/[] depth — clause (a) of §4.1.4
  readonly braces: number; // {} depth — bounds STR_MID/STR_TAIL interception
  readonly interp: readonly InterpFrame[];
  constructor(parens: number, braces: number, interp: readonly InterpFrame[]) {
    this.parens = parens;
    this.braces = braces;
    this.interp = interp;
  }
  static readonly START = new FluxContext(0, 0, []);
}

const LPAREN = 40, RPAREN = 41, LBRACKET = 91, RBRACKET = 93, LBRACE = 123, RBRACE = 125;
const NL = 10, SPACE = 32, TAB = 9, CR = 13, BACKSLASH = 92, DQUOTE = 34, SQUOTE = 39, DOT = 46;
const SLASH = 47, STAR = 42, UNDERSCORE = 95;

export function makeContextTracker(terms: Terms): ContextTracker<FluxContext> {
  const { StrHead, StrMid, StrTail } = terms;
  return new ContextTracker<FluxContext>({
    start: FluxContext.START,
    shift(ctx, term, _stack, input) {
      if (term === StrHead) return new FluxContext(ctx.parens, ctx.braces, [...ctx.interp, { quote: input.next, base: ctx.braces }]);
      if (term === StrTail) return new FluxContext(ctx.parens, ctx.braces, ctx.interp.slice(0, -1));
      if (term === StrMid) return ctx;
      const c = input.next;
      if (c === LPAREN || c === LBRACKET) return new FluxContext(ctx.parens + 1, ctx.braces, ctx.interp);
      if (c === RPAREN || c === RBRACKET) return new FluxContext(Math.max(0, ctx.parens - 1), ctx.braces, ctx.interp);
      if (c === LBRACE) return new FluxContext(ctx.parens, ctx.braces + 1, ctx.interp);
      if (c === RBRACE) return new FluxContext(ctx.parens, Math.max(0, ctx.braces - 1), ctx.interp);
      return ctx;
    },
    hash: (ctx) => ctx.parens * 33 + ctx.braces * 1009 + ctx.interp.length * 65537,
    strict: false,
  });
}

// ── §4.1.4 TERM — significant newline ───────────────────────────────────────

// Clause (c): CONTINUATORS = tokens that begin NO list item (complement of ⋃FIRST(item)).
// Punctuation continuators, matched at the character level after the newline.
// `-` `[` `(` are item-heads (unary minus / listLit / parenForm) — NOT continuators (§4.1.4).
const CONT_WORDS = new Set(['and', 'or', 'with', 'then', 'else', 'in', 'as', 'from', 'cross_up', 'cross_down']);

// Clause (b): a line ending on one of these is "pending" — the newline continues it.
const PENDING_WORDS = new Set([
  'if', 'then', 'else', 'let', 'in', 'not', 'and', 'or', 'as', 'from', 'with', 'over',
  'def', 'match', 'variant', 'record', 'app', 'import', 'type', 'representation', 'tool',
  'on', 'every', 'when', 'tween', 'spawn', 'burst', 'emit', 'rate', 'set', 'morph',
  'replay', 'focus', 'cross_up', 'cross_down', 'pub', 'private', 'package', 'scene',
]);
// Trailing operator/opener/separator characters that leave the line pending.
const PENDING_CHARS = new Set([...'+-*/%<>=!?:,.([{|@~&']);

const isIdentChar = (c: number): boolean =>
  (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95;
const isIdentStart = (c: number): boolean =>
  (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;

/** Offset of the closing `quote` of the string opened at `from`, or NOT_FOUND if it does not
 * close BEFORE the newline (every real offset here is < 0, so the sentinel is +1). Mirrors the
 * lexer's own rule (scanFrag fails on NL): a string never crosses a line, so a lone quote is an
 * ordinary character — which is what keeps an apostrophe inside a multi-line block comment
 * (`/* don't …`) from swallowing the rest of the line. */
const NOT_FOUND = 1;
function closeQuoteBefore(input: InputStream, from: number, quote: number): number {
  for (let j = from + 1; j < 0; j++) {
    const c = input.peek(j);
    if (c === BACKSLASH) { j++; continue; }
    if (c === quote) return j;
  }
  return NOT_FOUND;
}

// Offset just past the `*\/` closing a block comment whose body starts at `from`, or 0 (the
// newline) if it does not close on this line — in which case the rest of the line is comment.
// A comment closing exactly AT the newline also yields 0: same outcome, the scan is over.
function blockEndBefore(input: InputStream, from: number): number {
  for (let j = from; j + 1 < 0; j++) {
    if (input.peek(j) === STAR && input.peek(j + 1) === SLASH) return j + 2;
  }
  return 0;
}

// Scan the LINE before the newline at `pos` (offset 0): strip trailing comments — `//…` to
// EOL AND `/*…*\/` runs (candidate C) — then classify its last significant token, clause (b).
//
// Block comments are handled EXACTLY like `//`: a comment is whitespace, so a line whose only
// content is a comment is BLANK, hence not pending (shipped `//` behaviour, machine-checked by
// the paired `//`⇄`/*…*\/` matrix). Two directions matter — a comment that OPENS on this line
// (`x = close /* tail *\/`, stackable) is skipped forward; a line that BEGINS inside a comment
// (the `b *\/` tail of a multi-line one) is detected by a `*\/` reached in code state, which
// proves everything before it was comment content ⇒ significant text restarts after it.
//
// `*\/*` is the one overlap of those two readings, and the OPENER wins — the lexer scans left
// to right FROM CODE, so `close *\/* c *\/` is a multiplication followed by a comment. Letting
// the recovery win there would blank a line that must stay pending (the `*` is its last real
// token) and CUT a valid statement; the reverse mistake — reading the tail of a multi-line
// comment as `code + opener` — lands on the same not-pending verdict anyway.
function lineIsPending(input: InputStream): boolean {
  // find start of line (relative offsets from input.pos, which sits on the newline)
  let start = -1;
  while (input.peek(start) !== NL && input.peek(start) >= 0) start--;
  start++; // first char of the line (or 0 if BOF gave -1 sentinel handling below)
  let end = start; // exclusive offset of significant text; `start` = none seen yet
  for (let i = start; i < 0; i++) {
    const c = input.peek(i);
    if (c === DQUOTE || c === SQUOTE) {
      // string CONTENT is significant text (a line ending in a string is NOT pending); the
      // quote tracking only exists so a `//` or `/*` inside a string is not read as a comment
      const close = closeQuoteBefore(input, i, c);
      if (close < 0) { end = close + 1; i = close; continue; }
      // no closing quote on this line ⇒ not a string: fall through, plain character
    } else if (c === SLASH && i + 1 < 0) {
      const d = input.peek(i + 1);
      if (d === SLASH) break;                                  // `//…` to EOL — trivia
      if (d === STAR) { i = blockEndBefore(input, i + 2) - 1; continue; } // `/*…*/` — trivia
    } else if (c === STAR && i + 1 < 0 && input.peek(i + 1) === SLASH && input.peek(i + 2) !== STAR) {
      end = start;                                             // the line BEGAN inside a comment:
      i++;                                                     // everything before `*/` was its body
      continue;                                                // (`*/*` = the OPENER wins — see below)
    }
    if (c !== SPACE && c !== TAB && c !== CR) end = i + 1;
  }
  // last significant char before `end`
  const k = end - 1;
  if (k < start) return false; // blank line (or comment-only — a comment is whitespace)
  const last = input.peek(k);
  if (PENDING_CHARS.has(String.fromCharCode(last))) {
    // a trailing `%` right after a digit is a Pct LITERAL (munch §4.1.1), not a pending modulo
    if (last === 37 /* % */ && isDigit(input.peek(k - 1))) return false;
    return true;
  }
  if (isIdentChar(last)) {
    let w = k;
    while (w >= start && isIdentChar(input.peek(w))) w--;
    if (!isDigit(input.peek(w + 1))) {
      const word = String.fromCharCode(...Array.from({ length: k - w }, (_, j) => input.peek(w + 1 + j)));
      if (!PENDING_WORDS.has(word)) return false;
      // un mot-clé Tier-1 en position de CHAMP (`x = P.on`, `r.set`) termine le statement —
      // seul l'usage tête-de-clause laisse la ligne pending (§4.1.4 clause b)
      let d = w;
      while (d >= start && (input.peek(d) === SPACE || input.peek(d) === TAB)) d--;
      if (input.peek(d) === DOT) return false;
      return true;
    }
  }
  return false;
}

/** Peek the first significant char/word after the newline — clause (c). */
function nextIsContinuator(input: InputStream): boolean {
  let i = 1; // input.pos is on the newline
  for (;;) {
    const c = input.peek(i);
    if (c === SPACE || c === TAB || c === CR || c === NL) { i++; continue; }
    if (c === SLASH && input.peek(i + 1) === SLASH) { // comment line — skip to its newline
      i += 2;
      while (input.peek(i) !== NL && input.peek(i) >= 0) i++;
      continue;
    }
    if (c === SLASH && input.peek(i + 1) === STAR) { // `/*…*/` (candidate C) — whitespace: look PAST
      i += 2;                                       // it, exactly as the `//` arm above does
      for (;;) {
        const d = input.peek(i);
        if (d < 0) return true;                     // unterminated ⇒ EOF rule (no item follows)
        if (d === STAR && input.peek(i + 1) === SLASH) { i += 2; break; }
        i++;
      }
      continue;
    }
    if (c < 0) return true; // EOF: no item follows — treat as continuation (no TERM needed; program tolerates trailing TERMs anyway)
    // punctuation continuators
    const c2 = input.peek(i + 1);
    switch (c) {
      case 46 /* . */: return !isDigit(c2); // `.m` and `..` continuent ; `.5` = NUMBER (§4.1.1) = tête d'item
      case 64 /* @ */: return true;
      case 43 /* + */: case 42 /* * */: case 37 /* % */: return true;
      case 47 /* / */: return true; // comment handled above ⇒ division
      case 60 /* < */: case 62 /* > */: return true;
      case 61 /* = */: return true; // `=`, `==`
      case 33 /* ! */: return c2 === 61; // `!=` only
      case 63 /* ? */: return true; // `?` `??` `?.`
      case 58 /* : */: case 44 /* , */: case 59 /* ; */: return true;
      case 41 /* ) */: case 93 /* ] */: case 125 /* } */: return true; // closers begin no item
      case 124 /* | */: return true; // variant ctor separator
      case 45 /* - */: return c2 === 62; // `->` continues; bare `-` is an item-head (unary)
    }
    if (isIdentStart(c)) {
      let j = i;
      while (isIdentChar(input.peek(j))) j++;
      const word = String.fromCharCode(...Array.from({ length: j - i }, (_, k) => input.peek(i + k)));
      return CONT_WORDS.has(word);
    }
    return false; // digits, `(`, `[`, `{`, quotes, `-`… — item-heads or expression starts
  }
}

export function makeNewlineTokenizer(terms: Terms): ExternalTokenizer {
  const { term, newlineSkip } = terms;
  return new ExternalTokenizer(
    (input, stack) => {
      if (input.next !== NL) return;
      const ctx = stack.context as FluxContext;
      const significant = ctx.parens === 0 && !lineIsPending(input) && !nextIsContinuator(input);
      input.advance();
      input.acceptToken(significant ? term : newlineSkip);
    },
    { contextual: true },
  );
}

// ── §4.1.1 numeric family (munch + glued suffixes) ──────────────────────────

export function makeNumericTokenizer(terms: Terms): ExternalTokenizer {
  const { Number: NumberT, Dec, Dur, Pct, Px, Rate, Span } = terms;
  return new ExternalTokenizer((input) => {
    const c0 = input.next;
    let i = 0;
    /** Munch a digit run, `_` included ONLY between two digits (candidate B) — ONE positional
     * rule, applied identically to the integer part, the fraction and the exponent. `1_` /
     * `1__2` / `1_.5` stop here, so the `_` starts an Ident and the parse errors out. */
    const digits = (k: number): number => {
      while (isDigit(input.peek(k))
        || (input.peek(k) === UNDERSCORE && isDigit(input.peek(k - 1)) && isDigit(input.peek(k + 1)))) k++;
      return k;
    };
    if (c0 === 46 /* . */) {
      if (!isDigit(input.peek(1))) return; // `.m` / `..` — not ours
      i = 1;
    } else if (!isDigit(c0)) return;
    i = digits(i);
    if (c0 !== 46 && input.peek(i) === 46 && isDigit(input.peek(i + 1))) {
      i++; // the dot — NEVER eaten before a second dot or a non-digit (§4.1.1 munch)
      i = digits(i);
    }
    const e = input.peek(i);
    if (e === 101 /* e */ || e === 69 /* E */) {
      let j = i + 1;
      const s = input.peek(j);
      if (s === 43 || s === 45) j++;
      if (isDigit(input.peek(j))) i = digits(j + 1);
    }
    // suffixes — GLUED, with an ident-boundary check so "1.50d"≠"1.50 d" and "40/sec"≠RATE
    const boundary = (k: number): boolean => !isIdentChar(input.peek(k));
    const at = (k: number, s: string): boolean => {
      for (let j = 0; j < s.length; j++) if (input.peek(k + j) !== s.charCodeAt(j)) return false;
      return true;
    };
    if (at(i, 'ms') && boundary(i + 2)) return input.acceptToken(Dur, i + 2);
    if (at(i, 's') && boundary(i + 1)) return input.acceptToken(Dur, i + 1);
    // T4 (conformité item 14) : minutes/heures ALIGNÉES sur la grammaire @clock (w/d/m/h) —
    // `5m`/`2h` étaient des PARSE-ERR (additif strict) ; l'ordre du munch garde `ms` avant
    // `m` ; `d` RESTE Dec (C12 gelé — le jour s'écrit en @clock ou days(1), hint à l'infer).
    if (at(i, 'm') && boundary(i + 1)) return input.acceptToken(Dur, i + 1);
    if (at(i, 'h') && boundary(i + 1)) return input.acceptToken(Dur, i + 1);
    if (at(i, 'd') && boundary(i + 1)) return input.acceptToken(Dec, i + 1);
    if (at(i, 'px') && boundary(i + 2)) return input.acceptToken(Px, i + 2);
    if (at(i, '%')) return input.acceptToken(Pct, i + 1);
    if (at(i, '/min') && boundary(i + 4)) return input.acceptToken(Rate, i + 4);
    if (at(i, '/s') && boundary(i + 2)) return input.acceptToken(Rate, i + 2);
    // SPAN: "200bars" glued or "200 bars" (exactly one space), word-bounded
    const spanAt = (k: number): number => {
      if (at(k, 'bars') && boundary(k + 4)) return k + 4;
      if (at(k, 'bar') && boundary(k + 3)) return k + 3;
      return -1;
    };
    let spanEnd = spanAt(i);
    if (spanEnd < 0 && input.peek(i) === SPACE) spanEnd = spanAt(i + 1);
    if (spanEnd > 0) return input.acceptToken(Span, spanEnd);
    input.acceptToken(NumberT, i);
  });
}

// ── §4.1.1 strings + interpolation ──────────────────────────────────────────

export function makeStringsTokenizer(terms: Terms): ExternalTokenizer {
  const { String: StringT, StrHead, StrMid, StrTail } = terms;
  /** Scan a fragment from offset `i` (exclusive of the opener) until an unescaped `{`,
   * the closing `quote`, or a newline/EOF. Returns [kind, endOffsetExclusive]. */
  const scanFrag = (input: InputStream, i: number, quote: number): ['brace' | 'quote' | 'fail', number] => {
    for (;;) {
      const c = input.peek(i);
      if (c < 0 || c === NL) return ['fail', i];
      if (c === BACKSLASH) { i += 2; continue; }
      if (c === LBRACE) return ['brace', i + 1];
      if (c === quote) return ['quote', i + 1];
      i++;
    }
  };
  return new ExternalTokenizer(
    (input, stack) => {
      const ctx = stack.context as FluxContext;
      const c = input.next;
      if (c === DQUOTE || c === SQUOTE) {
        const [kind, end] = scanFrag(input, 1, c);
        if (kind === 'quote') input.acceptToken(StringT, end);
        else if (kind === 'brace') input.acceptToken(StrHead, end);
        return; // 'fail' (unterminated) — decline; Lezer error recovery takes over
      }
      if (c === RBRACE && ctx.interp.length > 0) {
        const frame = ctx.interp[ctx.interp.length - 1];
        if (ctx.braces !== frame.base) return; // an inner `}` — plain brace token
        const [kind, end] = scanFrag(input, 1, frame.quote);
        if (kind === 'brace') input.acceptToken(StrMid, end);
        else if (kind === 'quote') input.acceptToken(StrTail, end);
      }
    },
    { contextual: true },
  );
}

// ── §4.1.1 CAPREF — `ns:verb`, only where the grammar can shift it ──────────

export function makeCapRefTokenizer(terms: Terms): ExternalTokenizer {
  const { CapRef } = terms;
  return new ExternalTokenizer(
    (input, stack) => {
      if (!stack.canShift(CapRef)) return;
      if (!isIdentStart(input.next)) return;
      let i = 1;
      while (isIdentChar(input.peek(i))) i++;
      if (input.peek(i) !== 58 /* : */) return;
      i++;
      if (!isIdentStart(input.peek(i))) return;
      i++;
      while (isIdentChar(input.peek(i))) i++;
      input.acceptToken(CapRef, i);
    },
    { contextual: true },
  );
}

/** buildParser hook: resolve the `@external tokens` declarations of flux.grammar. */
// ── #8b — instances for the PRE-GENERATED parser (flux-parser.js imports these by name;
// term ids come from the generated terms module, kept fresh by the artifact gate) ──
import * as GENERATED_TERMS from './flux-parser.terms.js';
const GT = GENERATED_TERMS as unknown as Terms;
export const strings = makeStringsTokenizer(GT);
export const numerics = makeNumericTokenizer(GT);
export const caprefs = makeCapRefTokenizer(GT);
export const newlines = makeNewlineTokenizer(GT);
export const trackContext = makeContextTracker(GT);

export function externalTokenizer(name: string, terms: Terms): ExternalTokenizer {
  switch (name) {
    case 'newlines': return makeNewlineTokenizer(terms);
    case 'numerics': return makeNumericTokenizer(terms);
    case 'strings': return makeStringsTokenizer(terms);
    case 'caprefs': return makeCapRefTokenizer(terms);
    default: throw new Error(`unknown external tokenizer ${name}`);
  }
}
