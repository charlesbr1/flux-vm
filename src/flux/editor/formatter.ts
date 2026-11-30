// src/flux/editor/formatter.ts — P3 : le FORMATEUR CANONIQUE (gofmt-style, §10.1).
//
// « Une seule forme, zéro option » : re-émission du flux de tokens avec des règles FIXES —
// espaces autour des opérateurs binaires, après virgules/colons, accolades aérées, parens/
// crochets serrés, indentation 2 espaces par profondeur de délimiteur, lignes vides ≤ 1,
// espaces de fin supprimés. Les NEWLINES sont SÉMANTIQUES en Flux (séparateurs de
// statements) : le formateur les PRÉSERVE tous (il ne re-flowe jamais), il ne fait que
// compresser les runs vides. Chaînes (interpolations comprises) et commentaires : VERBATIM.
//
// LOIS (tests-machine, non négociables) : (1) idempotence — format∘format ≡ format ;
// (2) préservation sémantique — parse(format(x)) ISO-forme à parse(x), zéro erreur
// introduite ; (3) commentaires TOUS préservés (compte + contenu) ; (4) le corpus entier
// round-trip. Un source avec ERREUR DE PARSE n'est jamais formaté (no-op — les hypothèses
// de structure ne tiennent plus ; gofmt refuse pareil).
//
// Le scanner MIROIR du lexer source (grammar/tokens.ts, lu avant d'écrire — leçon 7) :
// chaînes `"`/`'` mono-lignes (\ échappe TOUT, y compris ⏎ — continuation), `{` non échappé
// ouvre TOUJOURS une interpolation (pas de `{{`), le code interpolé peut imbriquer chaînes
// et accolades ; `//` et `///` = commentaires de ligne, `/* … *\/` = bloc NON imbriqué (UN
// token même multi-ligne) ; `_` séparateur entre deux chiffres ; multi-chars : -> .. ?? ?. <= >= == !=.
//
// Cas de contexte gravés : ternaire `a ? b : c` (le `:` s'espace À GAUCHE ssi il ferme un
// `?` ouvert à la même profondeur) ; CapRef `ns:verb` (UN token lexer positionnel — un `:`
// SANS espace d'origine entre deux mots reste serré, sinon le re-espacer CHANGERAIT le
// parse) ; `(` d'APPEL serré après ident/)/]/mots-clés call-like (input/every/focus), espacé
// après les mots-clés de flux (if/and/…) ; unaire -/+/~ serré à l'opérande.
//
// Limite ASSUMÉE (R-I INFO, ISO-prouvée) : le flag « tête de statement » est PHYSIQUE
// (1er mot après \n ou `;`) — sur une ligne de CONTINUATION (`x = a and\nset - 1`), un
// mot-tête employé comme identifiant est traité en tête ; sortie idempotente et parse-ISO,
// juste non-symétrique avec la forme une-ligne. La tête LOGIQUE demanderait le parseur.

import { parseFlux } from '../lang/parse.ts';

interface Tok {
  text: string;
  kind: 'word' | 'num' | 'str' | 'op' | 'comment' | 'nl';
  /** du whitespace précédait ce token dans le SOURCE (la règle CapRef en dépend). */
  preGap: boolean;
  /** op '-'/'+'/'~' en position UNAIRE (serré à droite). */
  unary?: boolean;
  /** op ':' fermant un ternaire (espacé à gauche) / ':' de CapRef (serré des deux côtés). */
  ternary?: boolean;
  capref?: boolean;
  /** mot en TÊTE DE LIGNE (1er token significatif après un \n) — les têtes de statement
   * n'attendent un opérande QUE là (R-F : `x = set - 1` = set identifiant, binaire). */
  head?: boolean;
  /** mot en position de CHAMP de membre (le token significatif précédent est `.`) — miroir de
   * la grammaire (memberField) : un champ n'est JAMAIS un connecteur, même homonyme d'un
   * mot-clé (`order.then(a, b)` reste un appel serré, `x.then - 1` reste binaire). */
  field?: boolean;
}

const MULTI_OPS = ['->', '..', '??', '?.', '<=', '>=', '==', '!='] as const;
/** mots-clés qui attendent un opérande à droite — eux SEULS prennent un espace avant `(`/`[`
 * et rendent un -/+/~ suivant UNAIRE (R-D : l'ancienne allowlist collait un faux-unaire
 * après 72 ckws-identifiants et aérait les têtes call-like init(/burst(/tween(/rate( que
 * les fixtures écrivent serrées). Deux classes (R-F) : les CONNECTEURS valent PARTOUT
 * (`x = if a then b`, `a and b`) ; les TÊTES DE STATEMENT ne valent qu'EN TÊTE DE LIGNE —
 * ailleurs ce sont des identifiants-valeur légaux (`x = set - 1` reste binaire). */
const FLOW_CONNECTORS = new Set([
  'not', 'and', 'or', 'cross_up', 'cross_down', 'if', 'then', 'else', 'let', 'in', 'when',
  'with', 'match', 'as', 'over', 'from',                     // over/from ∈ PENDING/CONT_WORDS du lexer (R-I)
]);
const STATEMENT_HEADS = new Set([
  'plot', 'mark', 'fill', 'alert', 'assert', 'emit', 'return', 'on', 'set', 'spawn',
  'import', 'test', 'use', 'pub',
]);
/** ce token-mot attend-il un opérande ICI ? (connecteur partout SAUF en position de champ
 * après `.` ; tête ssi en tête de ligne) */
const expectsOperand = (t: Tok): boolean =>
  t.kind === 'word' && t.field !== true
  && (FLOW_CONNECTORS.has(t.text) || (STATEMENT_HEADS.has(t.text) && t.head === true));
const isIdentStart = (c: string): boolean => /[A-Za-z_]/.test(c);
const isIdentChar = (c: string): boolean => /[A-Za-z0-9_]/.test(c);
const isDigit = (c: string): boolean => c >= '0' && c <= '9';

/** fin (exclusive) d'une chaîne commençant à i0 (quote incluse), interpolations comprises —
 * miroir de scanFrag : \ échappe tout, `{` ouvre du code (imbrication chaînes/accolades),
 * mono-ligne hors continuation \⏎. -1 = non terminée (l'appelant no-ope). */
function scanString(s: string, i0: number): number {
  const quote = s[i0];
  let i = i0 + 1;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '\n') return -1;
    if (c === '{') {                                         // région CODE jusqu'au `}` apparié
      let depth = 1;
      i++;
      while (i < s.length && depth > 0) {
        const d = s[i];
        if (d === '"' || d === "'") { const j = scanString(s, i); if (j < 0) return -1; i = j; continue; }
        if (d === '\n') return -1;
        if (d === '{') depth++;
        else if (d === '}') depth--;
        i++;
      }
      if (depth > 0) return -1;
      continue;
    }
    if (c === quote) return i + 1;
    i++;
  }
  return -1;
}

/** le flux de tokens (chaînes/commentaires VERBATIM, unaire/ternaire/capref pré-classés). */
function scan(source: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  let preGap = false;
  /** dernier token SIGNIFICATIF (ni nl ni comment) — classification unaire/capref. */
  let prevSig: Tok | null = null;
  /** profondeur de délimiteurs + pile des `?` ternaires ouverts (par profondeur). */
  let depth = 0;
  const ternStack: number[] = [];
  let atLineHead = true;                                     // 1er token significatif de la ligne
  const push = (text: string, kind: Tok['kind']): Tok => {
    const t: Tok = { text, kind, preGap };
    if (kind === 'word' && atLineHead) t.head = true;
    out.push(t);
    preGap = false;
    if (kind === 'nl') atLineHead = true;
    else if (kind !== 'comment') { prevSig = t; atLineHead = text === ';'; } // `;` = termsep : la tête suivante compte (R-G)
    return t;
  };
  // valeur = tout ce qui TERMINE une expression : un -/+/~ qui suit est BINAIRE. Les mots ne
  // sont non-valeur QUE s'ils attendent un opérande ICI (R-D/R-F — les ckws-identifiants
  // comme `rate`/`set` hors tête de ligne sont des valeurs ; na/true/false aussi).
  const valueLike = (t: Tok | null): boolean =>
    !!t && (t.kind === 'num' || t.kind === 'str'
      || (t.kind === 'word' && !expectsOperand(t))
      || t.text === ')' || t.text === ']' || t.text === '}');

  while (i < source.length) {
    const c = source[i];
    if (c === '\n') { push('\n', 'nl'); i++; preGap = false; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { preGap = true; i++; continue; }
    if (c === '/' && source[i + 1] === '/') {                // // et /// — verbatim jusqu'à EOL
      let j = i;
      while (j < source.length && source[j] !== '\n') j++;
      push(source.slice(i, j).replace(/\s+$/, ''), 'comment');
      i = j;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {                // /* … *\/ — VERBATIM, sauts inclus
      // UN seul token même multi-ligne : ses newlines INTERNES ne sont pas des `nl` (le lexer
      // ne les voit pas non plus — le commentaire avale le TERM), donc le découpage en lignes
      // ne les compte pas et le corps ressort tel quel. Idempotent : l'indentation ne s'ajoute
      // qu'à la 1re ligne, que la passe suivante retrouve identique.
      const end = source.indexOf('*/', i + 2);
      if (end < 0) return null;                              // non terminé : parse-erreur de toute façon
      push(source.slice(i, end + 2), 'comment');
      i = end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const j = scanString(source, i);
      if (j < 0) return null;                                // non terminée : parse-erreur de toute façon
      push(source.slice(i, j), 'str');
      i = j;
      continue;
    }
    if (isDigit(c) || (c === '.' && isDigit(source[i + 1] ?? ''))) {
      // MIROIR de makeNumericTokenizer (grammar/tokens.ts) : mantisse (.5 accepté ; le point
      // JAMAIS mangé devant un 2e point), exposant, puis SUFFIXES COLLÉS à frontière d'ident —
      // ms/s (Dur), d (Dec), px, %, /min, /s (Rate : `40/s` = UN token !), bars/bar (Span,
      // collé OU avec EXACTEMENT UN espace : `200 bars` = UN token à espace interne).
      // séparateurs `_` : UNIQUEMENT entre deux chiffres (miroir exact de `digits()` du lexer) —
      // sans ça `1_000` se scannerait num(1)+word(_000) et le formateur y glisserait un espace,
      // CHANGEANT le parse (loi 2). Un `_` non encadré arrête le munch, comme au lexer.
      const digits = (k: number): number => {
        while (isDigit(source[k] ?? '')
          || (source[k] === '_' && isDigit(source[k - 1] ?? '') && isDigit(source[k + 1] ?? ''))) k++;
        return k;
      };
      let j = digits(c === '.' ? i + 1 : i);
      if (c !== '.' && source[j] === '.' && source[j + 1] !== '.' && isDigit(source[j + 1] ?? '')) {
        j = digits(j + 1);
      }
      if (source[j] === 'e' || source[j] === 'E') {
        let k = j + 1;
        if (source[k] === '+' || source[k] === '-') k++;
        if (isDigit(source[k] ?? '')) j = digits(k + 1);
      }
      const bound = (k: number): boolean => !isIdentChar(source[k] ?? ' ');
      const at = (k: number, s: string): boolean => source.startsWith(s, k);
      if (at(j, 'ms') && bound(j + 2)) j += 2;
      else if (at(j, 's') && bound(j + 1)) j += 1;
      // T4 : miroir EXACT du lexer (tokens.ts) — durées m/h alignées @clock
      else if (at(j, 'm') && bound(j + 1)) j += 1;
      else if (at(j, 'h') && bound(j + 1)) j += 1;
      else if (at(j, 'd') && bound(j + 1)) j += 1;
      else if (at(j, 'px') && bound(j + 2)) j += 2;
      else if (at(j, '%')) j += 1;
      else if (at(j, '/min') && bound(j + 4)) j += 4;
      else if (at(j, '/s') && bound(j + 2)) j += 2;
      else if (at(j, 'bars') && bound(j + 4)) j += 4;
      else if (at(j, 'bar') && bound(j + 3)) j += 3;
      else if (source[j] === ' ' && at(j + 1, 'bars') && bound(j + 5)) j += 5;
      else if (source[j] === ' ' && at(j + 1, 'bar') && bound(j + 4)) j += 4;
      push(source.slice(i, j), 'num');
      i = j;
      continue;
    }
    if (isIdentStart(c)) {
      let j = i;
      while (j < source.length && isIdentChar(source[j])) j++;
      // AVANT push (push re-pointe prevSig) : un mot qui suit le `.` de membre est un CHAMP.
      // (assertion anti-narrowing : prevSig n'est assigné QUE dans la closure push, cf. :215)
      const before = prevSig as Tok | null;
      const afterDot = before !== null && before.kind === 'op' && before.text === '.';
      const t = push(source.slice(i, j), 'word');
      if (afterDot) t.field = true;
      i = j;
      continue;
    }
    // opérateurs : multi-chars d'abord (longest-match)
    const two = source.slice(i, i + 2);
    const m = MULTI_OPS.find((op) => op === two);
    if (m) { push(m, 'op'); i += 2; continue; }
    // AVANT push (push re-pointe prevSig). L'assertion CASSE le faux narrowing : les
    // assignations de prevSig vivent dans la closure push (invisibles au CFA), tsc le
    // narrowe donc à `null` et un const hériterait du type narrowé malgré l'annotation.
    const before = prevSig as Tok | null;
    const t = push(c, 'op');
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth = Math.max(0, depth - 1);
      while (ternStack.length && ternStack[ternStack.length - 1] > depth) ternStack.pop(); // `?` orphelin d'un groupe fermé
    } else if (c === '?') ternStack.push(depth);
    else if (c === ':') {
      if (ternStack.length && ternStack[ternStack.length - 1] === depth) { t.ternary = true; ternStack.pop(); }
      else if (!t.preGap && before !== null && before.kind === 'word' && before === out[out.length - 2]
        && isIdentStart(source[i + 1] ?? '')) {
        // CapRef potentiel `ns:verb` : `:` collé entre deux mots ADJACENTS — rester serré
        // (re-espacer changerait le token lexer, CapRef est UN token positionnel)
        t.capref = true;
      }
    } else if ((c === '-' || c === '+' || c === '~') && !valueLike(before)) {
      t.unary = true;
    }
    i++;
  }
  return out;
}

const TIGHT_AFTER = new Set(['(', '[', '.', '?.', '..', '@', '~']);
const TIGHT_BEFORE = new Set([',', ';', ')', ']', '.', '?.', '..', '@']);

/** l'espace canonique entre deux tokens adjacents d'une même ligne. */
function gapBetween(prev: Tok, cur: Tok, curIsLast = true): string {
  // commentaire en FIN de ligne : 2 espaces (gofmt) ; commentaire INLINE (`a /* c *\/ + b`,
  // possible depuis le candidat C) : 1 espace — sinon le canonique gonflerait d'un espace un
  // source déjà propre (et la forme resterait un point fixe, mais décalée).
  if (cur.kind === 'comment') return curIsLast ? '  ' : ' ';
  if (prev.capref || cur.capref) return '';                  // ns:verb — UN token lexer, jamais aéré
  if (cur.text === ':' && cur.kind === 'op') return cur.ternary ? ' ' : '';
  if (prev.text === ':' && prev.kind === 'op') return ' ';
  if (TIGHT_BEFORE.has(cur.text) && cur.kind === 'op') return '';
  if (TIGHT_AFTER.has(prev.text) && prev.kind === 'op') return '';
  if (prev.unary) return '';                                 // -x, +x, ~x
  if (prev.text === '{' && prev.kind === 'op') return ' ';   // accolades aérées : { a, b }
  if (cur.text === '}' && cur.kind === 'op') return ' ';
  if (cur.text === '{' && cur.kind === 'op') return ' ';
  if (cur.text === '(' && cur.kind === 'op') {
    if (prev.kind === 'op' && (prev.text === ')' || prev.text === ']')) return '';
    if (prev.kind === 'word') return expectsOperand(prev) ? ' ' : ''; // appel serré (foo(, init(, na() ; groupe espacé (if (, plot ()
    return ' ';
  }
  if (cur.text === '[' && cur.kind === 'op') {
    // indexation serrée (a[1], f(x)[2], na[0]) ; littéral de liste espacé ([1, 2] après = / plot)
    if (prev.kind === 'word' && !expectsOperand(prev)) return '';
    if (prev.kind === 'op' && (prev.text === ')' || prev.text === ']')) return '';
    return ' ';
  }
  return ' ';
}

/**
 * Formate un source Flux ENTIER (canonique, zéro option). Un source qui ne PARSE pas est
 * rendu TEL QUEL (no-op) — les hypothèses de structure (newlines sémantiques, chaînes
 * terminées) ne tiennent plus sur un arbre cassé.
 */
export function formatFlux(source: string): string {
  if (source.trim() === '') return source.trim();
  if (parseFlux(source).errors.length > 0) return source;
  const toks = scan(source);
  if (toks === null) return source;

  // découpe en lignes (les nl sont des tokens) + compresse les runs vides (≤ 1 ligne vide)
  const lines: Tok[][] = [[]];
  for (const t of toks) {
    if (t.kind === 'nl') lines.push([]);
    else lines[lines.length - 1].push(t);
  }
  const kept: Tok[][] = [];
  let blanks = 0;
  for (const line of lines) {
    if (line.length === 0) {
      blanks++;
      if (kept.length > 0 && blanks === 1) kept.push(line);  // UNE ligne vide max, jamais en tête
    } else {
      blanks = 0;
      kept.push(line);
    }
  }
  while (kept.length > 0 && kept[kept.length - 1].length === 0) kept.pop(); // jamais en queue

  // émission : indentation = 2 × profondeur (les fermants EN TÊTE de ligne dé-indentent)
  const out: string[] = [];
  let depth = 0;
  for (const line of kept) {
    if (line.length === 0) { out.push(''); continue; }
    let lead = 0;
    while (lead < line.length && line[lead].kind === 'op' && (line[lead].text === ')' || line[lead].text === ']' || line[lead].text === '}')) lead++;
    const indent = Math.max(0, depth - lead);
    // R-D : le `/` d'un chemin de module (PkgRef, `import acme/wyckoff`) est un séparateur,
    // jamais une division — serré sur une VRAIE ligne d'import (R-F : `import = a / b`, un
    // binding dont l'identifiant s'appelle import, garde sa division espacée)
    const importLine = line[0].kind === 'word' && line[0].text === 'import' && line[1]?.text !== '=';
    let text = '  '.repeat(indent);
    line.forEach((t, k) => {
      if (k > 0) {
        const prev = line[k - 1];
        const slashPath = importLine && t.kind !== 'comment' && (t.text === '/' || prev.text === '/');
        text += slashPath ? '' : gapBetween(prev, t, k === line.length - 1);
      }
      text += t.text;
      if (t.kind === 'op') {
        if (t.text === '(' || t.text === '[' || t.text === '{') depth++;
        else if (t.text === ')' || t.text === ']' || t.text === '}') depth = Math.max(0, depth - 1);
      }
    });
    out.push(text.replace(/\s+$/, ''));
  }
  return out.join('\n');
}
