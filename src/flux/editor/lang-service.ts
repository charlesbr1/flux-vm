// src/flux/editor/lang-service.ts — le SERVICE DE LANGAGE de l'éditeur Flux (H1, D3).
//
// LE CŒUR SÉMANTIQUE : une fonction PURE, sans DOM, testable en node, qui plie parse → lower →
// infer (les modules SCELLÉS de `../lang`) en UN SEUL POJO `Analysis` immuable dont TOUT le reste
// de l'éditeur dérive (diagnostics, hover, complétion, signature-help, quick-fixes, preview).
//
// Principe (D3) : le CM6 (Worker plus tard) consomme ce service par une façade debouncée ;
// l'API ne change pas si on le déplace hors-main-thread. On ne DUPLIQUE jamais le catalogue ni
// l'inférence — on lit les exports SSOT de `infer.ts` (BUILTINS/NAMESPACES/HOST_REFS dérivés) et
// la Map `nodes` (kind de CHAQUE sous-expression) que l'inférence produit déjà.

import type { Tree } from '@lezer/common';
import { parseFlux, presentableParseErrors } from '../lang/parse.ts';
import { deparen, lowerProgram } from '../lang/ast.ts';
import type { Program, Expr } from '../lang/ast.ts';
import { inferProgram } from '../lang/infer.ts';
import type { Diagnostic, NodeAnnotation, BuiltinParam } from '../lang/infer.ts';
import {
  BUILTIN_SURFACE_NAMES, MATH_PRELUDE_NAMES, HOST_REF_NAMES, HOST_REF_CANVAS_NAMES, NAMESPACE_NAMES, NAMESPACE_MEMBER_NAMES, SHADOWABLE_NS_NAMES,
} from '../lang/infer.ts';
import type { Kind } from '../lang/kinds.ts';
import { showKind, leq, QUANTITY, NUM, SIGNAL, STRING, COLOR, LEVEL, TOP } from '../lang/kinds.ts';
import { stdlibNs, stdlibNsNames, stdlibNsMembers } from '../lang/stdlib-fns.ts'; // c-1 LOW-6

export interface Span { from: number; to: number }

/** un intervalle [from,to) d'expression → son kind inféré. `approx` = corps de `def`
 * (l'inférence garde la DERNIÈRE instanciation d'appel — le hover doit hédger). */
export interface KindSpan extends Span { kind: Kind; cv?: number; maybeNa?: boolean; approx: boolean }

/** une liaison de niveau MODULE (top-level) — la « portée globale » de complétion/hover. */
export interface Binding { name: string; kind: Kind; label: string; nameSpan: Span; stmtSpan: Span; isDef: boolean }

/** un `input(...)` repéré (pour les sliders §10.2 / l'overlay params H3/P1). */
export interface InputSpec extends Span {
  def: number | null; lo: number | null; hi: number | null;
  /** le span de l'EXPRESSION défaut — la cible du « Bake » P1 (remplacée par la valeur réglée). */
  defSpan: Span;
  /** le nom lié si le statement est un `x = input(…)` DIRECT (étiquette du panneau), sinon null. */
  name: string | null;
}

/** un quick-fix appliquable = une édition de texte concrète, rattachée à son diagnostic. */
export interface QuickFix { diagIndex: number; title: string; from: number; to: number; insert: string }

/** le POJO immuable : TOUT ce que l'éditeur sait du source, en une passe. */
export interface Analysis {
  source: string;
  ok: boolean;                    // aucun diagnostic de sévérité 'error'
  tree: Tree;                     // le CST Lezer (contexte de complétion/signature — H2)
  program: Program;               // l'AST typé
  diagnostics: Diagnostic[];      // parse ∪ infer, triés (from asc, puis to asc)
  errorCount: number;
  warningCount: number;
  fixes: QuickFix[];              // did-you-mean… rattachés par diagIndex
  bindings: Binding[];            // portée module (Bind + Def top-level)
  inputs: InputSpec[];
  summary: string[];              // kind par statement top-level (goldens)
  maxLen: number;                 // N_max dynamique (loader-gate)
  kindIndex: KindSpan[];          // trié par LARGEUR croissante ⇒ kindAt = 1re contenante = innermost
}

// ── analyse : parse → lower → infer → POJO ──────────────────────────────────

export function analyze(source: string): Analysis {
  const parsed = parseFlux(source);
  const program = lowerProgram(source, parsed.tree);
  const inf = inferProgram(program);

  // diagnostics : parse (syntaxe) ∪ infer (kind/causalité), triés par position
  // b-10 F-1 : la MÊME présentation anti-cascade que sourceToDag (une vérité, deux
  // surfaces — l'éditeur rendait la cascade que la prod filtrait), même format.
  const parseDiags: Diagnostic[] = presentableParseErrors(parsed.errors).map((e) => ({
    code: 'ErrParse', severity: 'error' as const,
    message: e.reason !== undefined ? `${e.reason} (ligne ${e.line}, colonne ${e.col})` : `syntaxe invalide (ligne ${e.line}, colonne ${e.col})`,
    from: e.from, to: e.to,
  }));
  const diagnostics = [...parseDiags, ...inf.diagnostics].sort((a, b) => a.from - b.from || a.to - b.to);
  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.length - errorCount;

  const kindIndex = buildKindIndex(program, inf.nodes);
  const bindings = collectBindings(program, inf.nodes, source);
  const inputs = collectInputs(program, inf.nodes);
  const fixes = computeFixes(diagnostics, inf.nodes, source, bindings, program);

  return {
    source, ok: errorCount === 0, tree: parsed.tree, program, diagnostics,
    errorCount, warningCount, fixes, bindings, inputs,
    summary: inf.summary, maxLen: inf.maxLen, kindIndex,
  };
}

// ── kindIndex : la Map `nodes` (kind par sous-expression) → intervalles interrogeables ──
// approx = le nœud tombe dans le corps d'un `def` top-level (dernière instanciation ; le
// hover hédge). Un `def` imbriqué est IMPOSSIBLE par grammaire (DefStmt ∈ DeclStmt, jamais
// une expr — vérifié M8) : la couverture des corps de def est donc TOTALE, rien en suivi.

function buildKindIndex(program: Program, nodes: ReadonlyMap<object, NodeAnnotation>): KindSpan[] {
  const defBodies: Span[] = [];
  for (const s of program.stmts) if (s.kind === 'Def') defBodies.push({ from: s.body.from, to: s.body.to });
  const inDef = (sp: Span) => defBodies.some((d) => sp.from >= d.from && sp.to <= d.to);

  const out: KindSpan[] = [];
  for (const [node, ann] of nodes) {
    const sp = node as Partial<Span>;
    if (typeof sp.from !== 'number' || typeof sp.to !== 'number' || sp.to <= sp.from) continue; // nœud sans span exploitable
    out.push({ from: sp.from, to: sp.to, kind: ann.kind, cv: ann.cv, maybeNa: ann.maybeNa, approx: inDef({ from: sp.from, to: sp.to }) });
  }
  // largeur croissante ⇒ la 1re contenante = la plus étroite (innermost)
  out.sort((a, b) => (a.to - a.from) - (b.to - b.from) || a.from - b.from);
  return out;
}

/** le kind du plus PETIT intervalle d'expression contenant `pos` (hover, explain). */
export function kindAt(a: Analysis, pos: number): KindSpan | null {
  for (const k of a.kindIndex) if (k.from <= pos && pos < k.to) return k; // trié par largeur ⇒ 1re = innermost
  return null;
}

// ── bindings top-level (portée module) ──────────────────────────────────────

function collectBindings(program: Program, nodes: ReadonlyMap<object, NodeAnnotation>, source: string): Binding[] {
  const out: Binding[] = [];
  for (const s of program.stmts) {
    if (s.kind === 'Bind' && s.pat.tag === 'ident') {
      const kind = nodes.get(s.value)?.kind ?? TOP;
      const nameSpan = identNameSpan(source, s.from, s.pat.name);
      out.push({ name: s.pat.name, kind, label: `${s.pat.name}: ${showKind(kind)}`, nameSpan, stmtSpan: { from: s.from, to: s.to }, isDef: false });
    } else if (s.kind === 'Bind' && s.pat.tag === 'record') {
      // ★ R-E : la DÉSTRUCTURATION record (`{upper, lower} = bollinger(close)`) lie chaque champ
      // à son kind précis (infer `destructure`) — sans cette branche, la portée de complétion/
      // hover perdait tous les noms déstructurés. Kind du champ = lu dans le record de la VALEUR
      // (⊤ si champ absent/non-record, miroir de l'infer). Le nameSpan mot-entier trouve chaque
      // nom À SA POSITION DE MOTIF (le motif précède la valeur dans le source).
      const vk = nodes.get(s.value)?.kind;
      for (const field of s.pat.fields) {
        const kind = (vk && vk.k === 'record' ? vk.fields.find((f) => f.name === field)?.kind : undefined) ?? TOP;
        const nameSpan = identNameSpan(source, s.from, field);
        out.push({ name: field, kind, label: `${field}: ${showKind(kind)}`, nameSpan, stmtSpan: { from: s.from, to: s.to }, isDef: false });
      }
    } else if (s.kind === 'Def') {
      const ret = nodes.get(s.body)?.kind ?? TOP;
      const sig = `${s.name}(${s.params.map((p) => p.name).join(', ')}) → ${showKind(ret)}`;
      const nameSpan = identNameSpan(source, s.from, s.name);
      out.push({ name: s.name, kind: ret, label: sig, nameSpan, stmtSpan: { from: s.from, to: s.to }, isDef: true });
    }
  }
  return out;
}

/** localise le token `name` à partir de `stmtFrom`, en MOT ENTIER (frontières d'identifiant) —
 * ★ R-A A12 : un `indexOf` nu matchait « de » DANS « def » (DefStmt.from = le mot-clé `def`) ⇒
 * span mal placé pour toute def/bind dont le nom préfixe un mot-clé qui la précède.
 * EXPORTÉ (amendement H3) : l'overlay sémantique localise les noms SANS span AST (let-pat,
 * binder de for) avec la MÊME logique — anti-seconde-vérité. */
export function identNameSpan(source: string, stmtFrom: number, name: string): Span {
  const re = new RegExp(`(?<![A-Za-z0-9_])${name.replace(/[^A-Za-z0-9_]/g, '')}(?![A-Za-z0-9_])`, 'g');
  re.lastIndex = Math.max(0, stmtFrom);
  const m = re.exec(source);
  return m ? { from: m.index, to: m.index + name.length } : { from: stmtFrom, to: stmtFrom };
}

// ── inputs (sliders §10.2) : les nœuds Input de la Map, défaut/lo/hi const-foldés ──

function collectInputs(program: Program, nodes: ReadonlyMap<object, NodeAnnotation>): InputSpec[] {
  // nom d'un input DIRECTEMENT lié (`n = input(…)`) : identité d'OBJET AST — les clés de la Map
  // d'infer SONT les nœuds de l'AST abaissé (même patron que collectBindings/nodes.get(s.value))
  const nameOf = new Map<object, string>();
  for (const s of program.stmts) if (s.kind === 'Bind' && s.pat.tag === 'ident' && s.value.kind === 'Input') nameOf.set(s.value, s.pat.name);
  const out: InputSpec[] = [];
  for (const node of nodes.keys()) {
    const e = node as Expr;
    if (e.kind !== 'Input') continue;
    const def = constNum(e.def, nodes);
    let lo: number | null = null, hi: number | null = null;
    for (const extra of e.extras) {
      if (extra.tag === 'extra' && extra.rangeTo) { lo = constNum(extra.value, nodes); hi = constNum(extra.rangeTo, nodes); }
    }
    // defSpan : l'abaissement const-fold le défaut EN PLACE (span d'origine préservé) — le span
    // couvre donc l'expression ÉCRITE (`0 - 5`), exactement la cible d'un remplacement textuel
    out.push({ from: e.from, to: e.to, def, lo, hi, defSpan: { from: e.def.from, to: e.def.to }, name: nameOf.get(e) ?? null });
  }
  return out.sort((a, b) => a.from - b.from);
}

function constNum(e: Expr, nodes: ReadonlyMap<object, NodeAnnotation>): number | null {
  const cv = nodes.get(e)?.cv;
  if (typeof cv === 'number') return cv;
  if (e.kind === 'Number') return e.value;                 // littéral direct (pas toujours annoté cv)
  if (e.kind === 'Neg' && e.operand.kind === 'Number') return -e.operand.value;
  return null;
}

// ── acceptance de kind (filtre/boost de complétion, D5) ─────────────────────
// « une valeur de kind k conviendrait-elle à ce paramètre ? » — jamais un FAUX NÉGATIF :
// un kind inconnu/⊤ PASSE (complétion honnête, §7). safe|lossy acceptent tous deux.

export function acceptsKind(param: BuiltinParam, k: Kind): boolean {
  if (k.k === 'top' || k.k === 'bot') return true;         // inconnu ⇒ ne rien cacher
  switch (param.p) {
    case 'any': case 'lambda': return true;                // pas un filtre de valeur
    case 'alpha': return leq(k, QUANTITY) !== false;       // α ≤ quantity (contrat spec)
    case 'litNat': case 'cap': return leq(k, NUM) !== false; // position numérique (const-ness = infer, pas ici)
    case 'kind': return acceptsTag(param.kindTag, k);
    default: return true;
  }
}

// ★ R-B (MAJOR) : l'égalité de SORTE exacte (`k.k === 'signal'`) contredisait le treillis —
// `leq(LIT, signal/level) = 'safe'` (l'infer ACCEPTE un littéral dans count/renko/vwap…), et
// `level ≡ k.k==='dim'` SUR-acceptait price/volume que l'infer rejette (renko(close) = ErrArg).
// Le juge est le treillis : chaque tag connu route par `leq` contre son kind CIBLE concret.
const TAG_TARGETS: Readonly<Record<string, Kind>> = { num: NUM, signal: SIGNAL, string: STRING, color: COLOR, level: LEVEL };

function acceptsTag(tag: string | undefined, k: Kind): boolean {
  if (tag === undefined) return true;
  const target = TAG_TARGETS[tag];
  if (target) return leq(k, target) !== false;             // le treillis décide (safe|lossy passent)
  return k.k === tag;                                      // sortes hors-carte (clock/ui/…) : match de sorte, honnête sinon
}

// ── P8a : l'automate CHAÎNES + INTERPOLATIONS partagé ───────────────────────
// Miroir BYTE du lexer réel (grammar/tokens.ts scanFrag + ContextTracker) :
//   • `\` échappe TOUT le caractère suivant (⏎ ET `{` compris — `\{` n'ouvre pas) ;
//   • un `{` NON échappé dans un fragment ouvre TOUJOURS l'interpolation (pas de `{{`) ;
//   • un `}` ne referme l'interpolation qu'au niveau de braces d'ENTRÉE (les `{…}` de code
//     s'imbriquent — compteur local ≡ le `frame.base` global du tracker) ;
//   • `"` ET `'` ouvrent, la fermeture = LA MÊME quote ; les chaînes s'IMBRIQUENT dans le
//     code d'interpolation (pile de frames — `'a{f("x{y}z")}b'` = 2 frames).
// Divergence ASSUMÉE (héritée H2-R-B/R-C, même raison) : un \n BRUT vide TOUTE la pile —
// récupération de FRAPPE (le lexer échoue le token et récupère par Lezer ; sans la coupe,
// une quote ouverte faussait tout le reste du fichier). Les COMMENTAIRES sont À L'AUTOMATE
// (S1/candidat C) : `//` … EOL et `/* … *\/` multi-ligne, reconnus en CODE seulement — une
// quote y est inerte. C'était naguère l'affaire de l'appelant, en DEUX copies divergentes ;
// une apostrophe dans un commentaire (`/* d'arbre *\/`) suffisait alors à basculer tout le
// reste du fichier en « texte de chaîne » (complétion morte) — l'oracle métamorphique
// automate≡lexer l'a prouvé sur le corpus dès que le bloc a existé.

/** braces === -1 ⇔ on est dans le TEXTE du fragment ; ≥ 0 ⇔ code d'interpolation. */
interface StrFrame { quote: string; braces: number }

/** ce que feed() vient de consommer — l'appelant n'agit que sur 'code'/'openInterp'/'closeInterp'. */
export type StrEvent = 'text' | 'openStr' | 'closeStr' | 'openInterp' | 'closeInterp' | 'newline' | 'code' | 'comment';

export class StrScan {
  private stack: StrFrame[] = [];
  private comment: 'line' | 'block' | null = null;
  /** dans le TEXTE d'un fragment (complétion supprimée, cadres d'appel inertes). */
  inText(): boolean {
    const t = this.stack[this.stack.length - 1];
    return t !== undefined && t.braces === -1;
  }
  /** dans un COMMENTAIRE (complétion supprimée, comme le texte — mais la pile est intacte). */
  inComment(): boolean { return this.comment !== null; }
  /** dans du CODE — top-level OU intérieur d'interpolation (complétion/signature actives). */
  inCode(): boolean { return !this.inText() && this.comment === null; }
  /** consomme source[i] ; rend {consumed (2 sur échappement en texte), ev}. */
  feed(source: string, i: number): { consumed: number; ev: StrEvent } {
    const c = source[i];
    const top = this.stack[this.stack.length - 1];
    if (this.comment === 'line') {
      if (c !== '\n') return { consumed: 1, ev: 'comment' };
      this.comment = null;                                   // le \n ferme, PUIS coupe (ci-dessous)
    } else if (this.comment === 'block') {
      // un bloc AVALE le \n (loi du lexer : il ne coupe aucun énoncé) ⇒ pas de récupération ici
      if (c === '*' && source[i + 1] === '/') { this.comment = null; return { consumed: 2, ev: 'comment' } }
      return { consumed: 1, ev: 'comment' };
    }
    if (c === '\n') { this.stack.length = 0; return { consumed: 1, ev: 'newline' }; }
    if (top && top.braces === -1) {                          // TEXTE du fragment
      // `\x` échappe tout (miroir scanFrag i+=2) — SAUF `\⏎` : la coupe \n l'emporte
      // (divergence FRAPPE scellée H2-R-B/R-C : les lignes de continuation d'une chaîne \⏎
      // terminée [rare] sont vues comme du code ; coût R-C MINOR assumé, s'auto-répare)
      if (c === '\\') return { consumed: source[i + 1] === '\n' ? 1 : 2, ev: 'text' };
      if (c === top.quote) { this.stack.pop(); return { consumed: 1, ev: 'closeStr' }; }
      if (c === '{') { top.braces = 0; return { consumed: 1, ev: 'openInterp' }; }
      return { consumed: 1, ev: 'text' };
    }
    // CODE (top-level ou interpolation)
    if (c === '/' && (source[i + 1] === '/' || source[i + 1] === '*')) {
      this.comment = source[i + 1] === '/' ? 'line' : 'block';
      return { consumed: 2, ev: 'comment' };
    }
    if (c === '"' || c === "'") { this.stack.push({ quote: c, braces: -1 }); return { consumed: 1, ev: 'openStr' }; }
    if (top) {                                               // code D'INTERPOLATION : braces locales
      if (c === '{') { top.braces++; return { consumed: 1, ev: 'code' }; }
      if (c === '}') {
        if (top.braces === 0) { top.braces = -1; return { consumed: 1, ev: 'closeInterp' }; }
        top.braces--; return { consumed: 1, ev: 'code' };
      }
    }
    return { consumed: 1, ev: 'code' };
  }
}

// ── callContextAt : DANS QUEL appel/argument est le curseur ? (signature-help + boost H2) ──
// ★ Le CST n'a AUCUN nœud `Arg` (la règle `arg` est inlinée) ⇒ on NE PEUT PAS compter des nœuds.
// On scanne le SOURCE BRUT (toujours frais, robuste à `ema(` en cours de frappe) : une pile de
// cadres, profondeur (){}[], texte de chaîne opaque via StrScan (P8a : le CODE d'interpolation
// compte — un appel DANS `"{…}"` a son cadre, sa signature, son boost ; l'ouverture d'interp
// pousse un cadre NON-call, sa fermeture le pop — une virgule d'interp n'incrémente jamais
// l'argIndex de l'appel EXTERNE). Le cadre call au sommet à `pos` = l'appel actif.

export interface CallContext {
  callee: string; argIndex: number; openParen: number;
  /** P8(b) R-B : le cadre d'appel est-il DIRECTEMENT englobant (aucun cadre non-call — paren
   * de groupe, liste, interpolation — ouvert au-dessus) ? La signature-help IGNORE ce champ
   * (son skip des non-call est le comportement voulu) ; les méta-clés d'input l'exigent
   * (proposer `title:` dans `input(14, (a + ` serait un non-sens syntaxique). */
  direct: boolean;
}

export function callContextAt(source: string, pos: number): CallContext | null {
  interface Frame { call: boolean; callee: string; argIndex: number; openParen: number }
  const stack: Frame[] = [];
  // R-B (MAJOR) : les bornes d'interpolation TRONQUENT par LONGUEUR mémorisée, jamais un pop
  // aveugle — (1) closeInterp doit tuer AUSSI les cadres internes abandonnés (`"a{f(}` : le }
  // ferme l'interp MÊME avec un `(` ouvert — le lexer ne compte que les braces) ; (2) le \n
  // (récup de frappe — l'automate vide SA pile) doit tuer TOUS les cadres nés dans des interps
  // (sinon un `f(` d'interp non fermée hantait les lignes suivantes en signature fantôme —
  // la violation exacte de l'invariant H2-R-B), en PRÉSERVANT les cadres top-level (un appel
  // multi-ligne légitime `ema(⏎close…` survit, comportement historique).
  const interpMarks: number[] = [];                          // longueur de `stack` À l'ouverture de chaque interp
  const scan = new StrScan();
  let i = 0;
  const n = Math.min(pos, source.length);
  while (i < n) {
    const r = scan.feed(source, i);                          // commentaires compris (S1) : l'automate les saute
    const c = source[i];
    i += r.consumed;
    if (r.ev === 'openInterp') { interpMarks.push(stack.length); stack.push({ call: false, callee: '', argIndex: 0, openParen: i - 1 }); continue; }
    // R-D (MAJOR) : Min — le tronquage ne peut QUE décroître (re-grandir stack.length créait
    // des TROUS undefined → TypeError au premier .call ; avec le plancher ci-dessous c'est
    // invariant-garanti, le Min est la défense en profondeur qui tue la classe à jamais)
    if (r.ev === 'closeInterp') { stack.length = Math.min(stack.length, interpMarks.pop() ?? Math.max(0, stack.length - 1)); continue; }
    if (r.ev === 'newline') {
      if (interpMarks.length) { stack.length = interpMarks[0]; interpMarks.length = 0; }
      continue;
    }
    if (r.ev !== 'code') continue;                           // texte / quotes : inertes
    if (c === '(') {
      const callee = calleeBefore(source, i - 1);
      stack.push({ call: callee !== '', callee, argIndex: 0, openParen: i - 1 });
      continue;
    }
    if (c === '[' || c === '{') { stack.push({ call: false, callee: '', argIndex: 0, openParen: i - 1 }); continue; }
    if (c === ')' || c === ']' || c === '}') {
      // R-D (MAJOR) : PLANCHER — un fermeur d'interp-code ne dépile JAMAIS sous le cadre
      // d'interp courant (`"a{))}"` : le 2e `)` dépassait le plancher, dépilait l'appel
      // EXTERNE, puis closeInterp re-grandissait la pile → trou undefined → crash du
      // keystroke). Hors interp : plancher 0 ≡ le pop historique (no-op sur pile vide).
      const floor = interpMarks.length ? interpMarks[interpMarks.length - 1] + 1 : 0;
      if (stack.length > floor) stack.pop();
      continue;
    }
    if (c === ',' && stack.length && stack[stack.length - 1].call) stack[stack.length - 1].argIndex++;
  }
  for (let s = stack.length - 1; s >= 0; s--) {
    if (stack[s].call) return { callee: stack[s].callee, argIndex: stack[s].argIndex, openParen: stack[s].openParen, direct: s === stack.length - 1 };
  }
  return null;
}

/** le chemin d'appelé (`ema`, `math.log`) juste avant le `(` à `parenPos`, ou '' si aucun
 * (une parenthèse de GROUPE `(a + b)`). */
function calleeBefore(source: string, parenPos: number): string {
  let j = parenPos - 1;
  while (j >= 0 && /\s/.test(source[j])) j--;               // sauter l'espace `f (`
  const end = j + 1;
  while (j >= 0 && /[A-Za-z0-9_.]/.test(source[j])) j--;     // ident + chemin `math.log`
  const name = source.slice(j + 1, end);
  // chemin STRICT : segments d'ident séparés par des `.` simples — rejette `math.(`, `a..b(`
  // (R-B NIT : un chemin mal formé rendait « math. », lookup de signature garanti vide)
  return /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(name) ? name : '';
}

// ── quick-fixes (did-you-mean, D7) ──────────────────────────────────────────

// Portée du did-you-mean : catalogue + host refs + racines de namespaces — et, P8(0) (décision
// owner 2026-07-17, remplace le choix contexte-aveugle du sceau H1) : les host-refs CANVAS
// (`self`/`screen`/`hover`/`pane`…) ne sont offerts QUE si le diag est né en contexte canvas.
// La vérité = le flag `d.canvas` stampé par l'INFER au site d'émission (canvasDepth réel —
// couvre les opérandes d'événements que des spans de hooks rateraient, et ne dérive jamais
// avec les 12+ sites this.canvas() ; leçon P4/L1 : jamais une seconde énumération).
// + noms PLATS `ns.membre` (R-D : « math.lg(x) » → ErrUnbound sur le chemin « math.lg » —
// sans eux, aucun fix ; avec, « math.log » à distance 1 ; un typo court nu ne les atteint
// jamais [le « . » coûte, distance > 2] ⇒ zéro bruit croisé).
const SCOPE_BASE: readonly string[] = [...BUILTIN_SURFACE_NAMES, ...MATH_PRELUDE_NAMES, ...HOST_REF_NAMES, ...NAMESPACE_NAMES, ...NAMESPACE_MEMBER_NAMES,
  ...stdlibNsNames(), ...stdlibNsNames().flatMap((ns) => stdlibNsMembers(ns).map((m) => `${ns}.${m}`))]; // T2 : + prélude plat math (abz → abs, plus jamais adx) ; c-1 LOW-6 : + prélude fns (ordre.by → order.by)

/** P8(0), étage STRUCTUREL de l'union canvas : les spans des `on … -> …` ENTIERS. La position
 * d'ÉVÉNEMENT (`on hovr ->`) n'est JAMAIS inférée sous canvasDepth (la grammaire reconnaît
 * les événements host avant l'infer — le typo tombe en cond hors-canvas) : le span du On la
 * couvre (sur-approx sûre — l'action, elle, a déjà le flag). Marche GÉNÉRIQUE totale (patron
 * P4) : les On imbriqués dans les hooks de tool/representation sont pris. Si une autre
 * position structurelle émerge un jour, elle s'ajoute ICI — l'étage FLAG couvre tout le reste. */
function onSpans(program: Program): Span[] {
  const out: Span[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { for (const x of node) walk(x); return; }
    if (node === null || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    if (n.kind === 'On' && typeof n.from === 'number' && typeof n.to === 'number') out.push({ from: n.from, to: n.to });
    for (const key of Object.keys(n)) { if (key === 'from' || key === 'to') continue; walk(n[key]); }
  };
  walk(program.stmts);
  return out;
}

/** rc3 F-6 rév. c-4 F-3/F-4 : le ns du prélude est-il VIVANT à la position pos ?
 * Les BINDS sont SÉQUENTIELS (un `agg = 3` ne shadow qu'APRÈS sa déclaration — avant,
 * le langage résout le prélude et l'aide doit dire VRAI, prouvé par exécution) ; les
 * defs sont HOISTÉS (portée module, prouvé) ; les 3 rails TYPE (alias / variant+ctors /
 * record) shadowent aussi (miroir des 5 rails de la garde stdlibReceiver de l'infer). */
export function stdlibNsLiveAt(analysis: Analysis, name: string, pos: number): boolean {
  if (!stdlibNs(name)) return false;
  for (const b of analysis.bindings) {
    if (b.name !== name) continue;
    if (b.isDef || b.stmtSpan.to < pos) return false; // c-5 F-2 : la frontière est la FIN du statement — dans SA PROPRE valeur, un bind ne shadow pas encore (fn = fn.compose(f, g) compile : le langage fait foi, x = x + 1 ⇒ ErrUnbound)
  }
  // b38-F-2 rév. b39-F-1/c25-F-4 : les ctors des décls PROPRIÉTAIRES PAR NOM
  // (inter-familles — le prédicat partagé ownerVariantStmts, miroir du contrat v24).
  for (const st of analysis.program.stmts) {
    if ((st.kind === 'TypeDecl' || st.kind === 'VariantDecl' || st.kind === 'RecordDecl') && st.name === name) return false;
  }
  for (const vd of ownerVariantStmts(analysis.program.stmts)) {
    if (vd.ctors.some((c) => c.name === name)) return false;
  }
  // c-5 F-3 : les lieurs LOCAUX (param de def, Arrow, let, binds de bloc, motifs de
  // match, for/repeat — la liste des 6 lieurs du scan `_`, leçons b-4..b-7) shadowent
  // au langage : l'aide ne sert le prélude que hors de leur portée. Marche générique
  // sur les spans (pos ∈ [from, to] du CORPS lié) — motifs : ident/bind par .name,
  // record par .fields, ctor récursif par .args (miroir patBindsU).
  if (localBinderShadowsAt(analysis.program.stmts, name, pos)) return false;
  return true;
}

function patBindsName(p: unknown, name: string): boolean {
  if (p === null || typeof p !== 'object') return false;
  const rec = p as { tag?: string; name?: string; fields?: string[]; args?: unknown[] };
  if (rec.name === name && rec.tag !== 'ctor') return true; // ident/bind — jamais le NOM d'un ctor
  if ((rec.fields ?? []).includes(name)) return true;
  return (rec.args ?? []).some((a) => patBindsName(a, name));
}

/** b27-F-2 rév. b28 rév. b29-F-1/F-2/F-3 rév. b30-F-4 : le rung LOCAL du callee —
 * verdict TERNAIRE : 'ambiguous' = les PORTEURS DE PARAMS SEULS (Def/Repr/Tool/Arrow —
 * la preuve-202 `g9(fn.id) + g9(3)` ne porte que sur eux : le même site route param OU
 * def selon l'ARGUMENT, la seule fiche honnête est null) ; les lieurs de match/for/
 * repeat sont des DONNÉES PAR CONSTRUCTION (b30-F-4 : un compte de repeat est un
 * nombre, un élément de vec ne porte pas de fonction, une charge de variant non plus —
 * le langage SERT le def [103,103], la fiche doit suivre) ⇒ 'data' ; 'fn'/'data'
 * (let/bloc — le kind du RHS par SPAN EXACT dans kindIndex, SANS gate de fraîcheur
 * [pendant la frappe le gate était toujours faux et retombait sur le prédicat
 * syntaxique condamné] : un miss de span [source décalée] rend 'ambiguous', jamais une
 * devinette) ; null = aucun lieur ne couvre. kindAt était HORS CONTRAT ici
 * (plus-petit-intervalle-à-from = la TÊTE d'une application, pas le RHS). */
export function localBinderNatureAt(analysis: Analysis, name: string, pos: number): 'fn' | 'data' | 'ambiguous' | null {
  const exactKind = (v: unknown): 'fn' | 'data' | 'ambiguous' => {
    const d = deparen(v as Expr) as { from?: number; to?: number };
    if (typeof d.from !== 'number' || typeof d.to !== 'number') return 'ambiguous';
    for (const k of analysis.kindIndex) {
      if (k.from === d.from && k.to === d.to) return k.kind.k === 'fn' ? 'fn' : 'data';
    }
    return 'ambiguous';
  };
  const covering: Array<{ span: number; nature: 'fn' | 'data' | 'ambiguous' }> = [];
  const inSpan = (o: { from?: unknown; to?: unknown }): boolean =>
    typeof o.from === 'number' && typeof o.to === 'number' && pos >= (o.from as number) && pos <= (o.to as number);
  const push = (spanLen: number, nature: 'fn' | 'data' | 'ambiguous'): void => { covering.push({ span: spanLen, nature }); };
  const arrowNames = (lhs: unknown): string[] => {
    const rec = lhs as { kind?: string; name?: string; items?: Array<{ name?: string; value?: { name?: string } }> } | null;
    if (rec === null || typeof rec !== 'object') return [];
    if (rec.kind === 'Ident' && typeof rec.name === 'string') return [rec.name];
    return (rec.items ?? []).map((it) => it.value?.name ?? it.name ?? '').filter((n) => n !== '');
  };
  const walk = (o: unknown): void => {
    if (o === null || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const it of o) walk(it); return; }
    const rec = o as Record<string, unknown> & { from?: number; to?: number };
    if (rec.kind === 'Def' || rec.kind === 'Repr' || rec.kind === 'Tool' || (typeof rec.head === 'string' && rec.body !== undefined && Array.isArray(rec.params))) {
      if (inSpan(rec) && (rec.params as Array<{ name: string }> ?? []).some((p) => p.name === name)) push((rec.to ?? 0) - (rec.from ?? 0), 'ambiguous');
    }
    if (rec.kind === 'Arrow') {
      const b = rec.rhs as { from?: number; to?: number } | null;
      if (b !== null && inSpan(b) && arrowNames(rec.lhs).includes(name)) push((b.to ?? 0) - (b.from ?? 0), 'ambiguous');
    }
    if (rec.kind === 'Let') {
      const pat = rec.pat as { tag?: string; name?: string } | null;
      const body = rec.body as { from?: number; to?: number } | null;
      if (pat?.tag === 'ident' && pat.name === name && body !== null && inSpan(body)) push((body.to ?? 0) - (body.from ?? 0), exactKind(rec.value));
    }
    if (rec.kind === 'BlockExpr') {
      for (const bd of (rec.binds as Array<{ name?: string; value?: unknown; to?: number }> ?? [])) {
        if (bd.name === name && typeof bd.to === 'number' && bd.to <= pos && inSpan(rec)) push((rec.to ?? 0) - (bd.to ?? 0), exactKind(bd.value));
      }
    }
    if (rec.kind === 'Match') {
      for (const arm of (rec.arms as Array<Record<string, unknown> & { from?: number; to?: number }> ?? [])) {
        if (inSpan(arm) && (arm.patterns as unknown[] ?? []).some((p) => patBindsName(p, name))) push((arm.to ?? 0) - (arm.from ?? 0), 'data'); // b30-F-4 : un motif lie des DONNÉES (charge/champ/scrutinee — jamais une fn)
      }
    }
    if ((rec.kind === 'For' || rec.kind === 'Repeat') && rec.binder === name) {
      const outer = rec.kind === 'For' ? rec.coll : rec.count;
      const outerIn = outer !== null && typeof outer === 'object' && inSpan(outer as { from?: unknown; to?: unknown });
      if (inSpan(rec) && !outerIn) push((rec.to ?? 0) - (rec.from ?? 0), 'data'); // b30-F-4 : compte/élément = DONNÉES par construction
    }
    for (const k of Object.keys(rec)) { if (k !== 'from' && k !== 'to') walk(rec[k]); }
  };
  walk(analysis.program.stmts);
  if (covering.length === 0) return null;
  covering.sort((a, b) => a.span - b.span);
  return covering[0].nature; // le lieur INNERMOST décide
}


/** b39-F-1 ≡ c25-F-4 : LE prédicat propriétaire — le contrat langage (v24) est
 * first-wins PAR NOM inter-familles (record V8 + variant V8 = le record possède le
 * nom, les ctors du variant sont FANTÔMES). Les lecteurs de ctors de l'éditeur
 * first-winsaient PAR FAMILLE : désaccord né de v24. UNE fonction, TOUS les lecteurs. */
/** c28-F-1/F-2 (fixNS/fixED) : le namespace builtin `name` est-il VIVANT à la portée
 * module ? — le miroir éditeur de nsReceiverLive (infer), sur la SSOT exportée
 * SHADOWABLE_NS_NAMES. UN prédicat, QUATRE lecteurs (completions branche-ns, hover
 * doc, semantic fxe-ns, signature-help table-ns + bras UFCS) — le jumeau exact de
 * stdlibNsLiveAt pour les ns builtins. Approximation portée-module (bindings +
 * décls de type), comme les autres surfaces. */
export function nsBuiltinLiveAt(analysis: Analysis, name: string): boolean {
  if (!SHADOWABLE_NS_NAMES.has(name)) return true;
  if (analysis.bindings.some((b) => b.name === name)) return false;
  return !analysis.program.stmts.some((st) =>
    (st.kind === 'TypeDecl' || st.kind === 'RecordDecl' || st.kind === 'VariantDecl') && st.name === name);
}

export function ownerVariantStmts(stmts: ReadonlyArray<import('../lang/ast.ts').Stmt>): Array<import('../lang/ast.ts').VariantDeclStmt> {
  const seen = new Set<string>();
  const out: Array<import('../lang/ast.ts').VariantDeclStmt> = [];
  for (const st of stmts) {
    if (st.kind === 'TypeDecl' || st.kind === 'RecordDecl' || st.kind === 'VariantDecl') {
      if (seen.has(st.name)) continue;
      seen.add(st.name);
      if (st.kind === 'VariantDecl') out.push(st);
    }
  }
  return out;
}

export function localBinderShadowsAt(root: unknown, name: string, pos: number): boolean { // b26-F-4 : exporté — le rung LOCAL de sig-help (la classe c-5 F-3/c-7 F-1)
  const inSpan = (o: { from?: unknown; to?: unknown }): boolean =>
    typeof o.from === 'number' && typeof o.to === 'number' && pos >= o.from && pos <= o.to;
  let hit = false;
  const walk = (o: unknown): void => {
    if (hit || o === null || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const it of o) walk(it); return; }
    const rec = o as Record<string, unknown> & { from?: number; to?: number };
    const body = (key: string): (Record<string, unknown> & { from?: number; to?: number }) | null => {
      const b = rec[key];
      return b !== null && typeof b === 'object' ? b as Record<string, unknown> & { from?: number; to?: number } : null;
    };
    if (rec.kind === 'Def') {
      const b = body('body');
      if (b !== null && inSpan(b) && (rec.params as Array<{ name: string }> ?? []).some((p) => p.name === name)) { hit = true; return; }
    }
    // c-7 F-1 : les AUTRES porteurs de params — Repr/Tool (params sur hooks) et les
    // membres d'app (head + params, pas de kind) — shadowent au langage aussi.
    if ((rec.kind === 'Repr' || rec.kind === 'Tool' || (typeof rec.head === 'string' && rec.body !== undefined && Array.isArray(rec.params)))
      && inSpan(rec) && (rec.params as Array<{ name: string }> ?? []).some((p) => p.name === name)) { hit = true; return; }
    if (rec.kind === 'Arrow') {
      const b = body('rhs');
      // c-6 F-1 : la forme RÉELLE d'un lhs parenthésé est items[].value.{kind:'Ident',name}
      // (dumpée) — lire .name directement rendait [''] et le lieur ne tirait JAMAIS.
      const lhs = rec.lhs as { kind?: string; name?: string; items?: Array<{ name?: string; value?: { kind?: string; name?: string } }> } | null;
      const names: string[] = lhs?.kind === 'Ident' && lhs.name !== undefined ? [lhs.name]
        : Array.isArray(lhs?.items) ? lhs.items.map((it) => it.value?.name ?? it.name ?? '') : [];
      if (b !== null && inSpan(b) && names.includes(name)) { hit = true; return; }
    }
    if (rec.kind === 'Let') {
      const b = body('body');
      if (b !== null && inSpan(b) && patBindsName(rec.pat, name)) { hit = true; return; }
    }
    if (rec.kind === 'BlockExpr') {
      for (const bd of (rec.binds as Array<{ name?: string; pat?: unknown; to?: number }> ?? [])) {
        if (typeof bd.to === 'number' && bd.to <= pos && inSpan(rec) && (bd.name === name || patBindsName(bd.pat, name))) { hit = true; return; }
      }
    }
    if (rec.kind === 'Match') {
      for (const arm of (rec.arms as Array<Record<string, unknown> & { from?: number; to?: number }> ?? [])) {
        if (inSpan(arm) && (arm.patterns as unknown[] ?? []).some((p) => patBindsName(p, name))) { hit = true; return; }
      }
    }
    if ((rec.kind === 'For' || rec.kind === 'Repeat') && rec.binder === name) {
      // c-6 F-1 : children/body est un TABLEAU (sans from/to) — inSpan y était toujours
      // faux. Portée honnête : pos dans le NŒUD, hors de coll/count (qui voient l'externe,
      // miroir du scan `_` b-6).
      const outer = rec.kind === 'For' ? rec.coll : rec.count;
      const outerIn = outer !== null && typeof outer === 'object' && inSpan(outer as { from?: unknown; to?: unknown });
      if (inSpan(rec) && !outerIn) { hit = true; return; }
    }
    for (const k of Object.keys(rec)) { if (k !== 'from' && k !== 'to') walk(rec[k]); }
  };
  walk(root);
  return hit;
}

function computeFixes(diags: Diagnostic[], nodes: ReadonlyMap<object, NodeAnnotation>, source: string, bindings: Binding[], program: Program): QuickFix[] {
  const scopeBase = [...new Set([...SCOPE_BASE, ...bindings.map((b) => b.name)])];
  const scopeCanvas = [...scopeBase, ...HOST_REF_CANVAS_NAMES.filter((n) => !scopeBase.includes(n))];
  const ons = onSpans(program);
  const inCanvas = (d: Diagnostic): boolean => d.canvas === true || ons.some((s) => d.from >= s.from && d.from < s.to);
  const fixes: QuickFix[] = [];
  diags.forEach((d, diagIndex) => {
    if (d.code === 'ErrUnbound') {
      // ★ R-C (MAJOR) : l'ErrUnbound en POSITION D'APPEL est estampillé sur le nœud CallExpr
      // ENTIER (« e() », infer) — comparer/remplacer la slice brute (1) ratait « smaa(close,5) »
      // (distance du tout > 2) et (2) CORROMPAIT la source quand la slice courte matchait
      // (« x = e() » → « x = ema », parens détruites). On borne au CHEMIN D'IDENT DE TÊTE
      // (même modèle que calleeBefore) : comparaison ET remplacement sur le nom seul.
      const raw = source.slice(d.from, d.to);
      const m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(raw);
      const bad = m ? m[0] : raw;
      const to = d.from + bad.length;
      for (const sug of nearestNames(bad, inCanvas(d) ? scopeCanvas : scopeBase)) fixes.push({ diagIndex, title: `Remplacer par « ${sug} »`, from: d.from, to, insert: sug });
    } else if (d.code === 'ErrField') {
      const fx = fieldFix(d, nodes, source);
      for (const f of fx) fixes.push({ diagIndex, ...f });
    }
  });
  return fixes;
}

/** un champ absent → le champ le plus proche du record du récepteur (localisé au dernier `.`). */
function fieldFix(d: Diagnostic, nodes: ReadonlyMap<object, NodeAnnotation>, source: string): Array<{ title: string; from: number; to: number; insert: string }> {
  for (const node of nodes.keys()) {
    const e = node as Expr;
    if ((e.kind !== 'Member' && e.kind !== 'SafeNav') || e.from !== d.from || e.to !== d.to) continue;
    const recv = nodes.get(e.receiver)?.kind;
    if (!recv || recv.k !== 'record') return [];
    const fields = recv.fields.map((f) => f.name);
    const fieldFrom = e.to - e.field.length;                // le token de champ = fin du nœud
    return nearestNames(e.field, fields).map((sug) => ({ title: `Remplacer par « .${sug} »`, from: fieldFrom, to: e.to, insert: sug }));
  }
  return [];
}

/** distance d'édition bornée (≤ max) puis top-`limit` par distance croissante — le « did-you-mean »
 * façon Elm/Rust : un seul suggéré si net, sinon quelques candidats. */
export function nearestNames(word: string, candidates: readonly string[], max = 2, limit = 3): string[] {
  if (!word) return [];
  const scored: Array<{ name: string; d: number }> = [];
  for (const cand of candidates) {
    if (cand === word) continue;
    const d = editDistance(word, cand, max);
    if (d <= max) scored.push({ name: cand, d });
  }
  scored.sort((a, b) => a.d - b.d || a.name.localeCompare(b.name));
  return scored.slice(0, limit).map((s) => s.name);
}

/** Levenshtein borné : renvoie une distance > `max` (early-out) dès qu'elle est dépassée. */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;                        // toute la ligne dépasse ⇒ inutile de continuer
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}
