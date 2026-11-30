// src/flux/editor/flux-language.ts — le package de langage CodeMirror 6 de Flux (M1, D1/D2).
//
// UN SEUL artefact grammaire (§4.5 SSOT) : on enveloppe le parseur PRÉ-GÉNÉRÉ (grammar/
// flux-parser.js, le même que parse.ts) dans un LRLanguage ; styleTags / indentation /
// pliage s'attachent par `parser.configure({props})` — la grammaire normative et son gate
// 0-conflit ne sont JAMAIS touchés. La coloration ici est la COUCHE SYNTAXIQUE (instantanée,
// survit au code cassé — Lezer est tolérant aux erreurs) ; la couche SÉMANTIQUE par kind
// (§10.1 « coloration par kind ») est un overlay de décorations séparé (semantic-tokens.ts),
// le paradigme TextMate + semantic-tokens de VS Code.
//
// Toutes les classes sont préfixées `fxe-` (flux editor) et thémées dans flux-editor.css
// via les tokens du site — jamais de couleurs en dur ici.

import { LRLanguage, LanguageSupport, indentNodeProp, foldNodeProp, syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { styleTags, tags as t } from '@lezer/highlight';
import type { Tag } from '@lezer/highlight';
import { fluxParser } from '../lang/parse.ts';

// ── styleTags : chaque famille de tokens de la grammaire §4.1 ───────────────
// Les mots-clés spécialisés (kw<>/ckw<>) portent @name={word} ⇒ adressables par nom.
// Un nom absent ici tombe sur le style de son parent — le test M1 verrouille les familles.

// Le SPEC est nommé + exporté ⇒ le test d'anti-dérive dérive de LUI l'ensemble des mots stylés
// et le diffe contre les mots réservés de la grammaire (§4.5 « vérifié par machine ») : un
// mot-clé ajouté au langage et oublié ici (rendu comme un ident nu) = échec de test.
const STYLE_SPEC: Record<string, Tag | readonly Tag[]> = {
  // déclarations & modules (`test` = ReservedStmt : mot réservé-pour-le-futur §4.1.1 — tête
  // du futur bloc de test §4.6.4 ; stylé dès v1 pour rendre la réservation VISIBLE)
  'def type variant record let in as import pub private package test': t.definitionKeyword,
  'representation tool app capabilities init update subs contributes': t.definitionKeyword,
  // contrôle & événements
  'if then else match for when on every': t.controlKeyword,
  // opérateurs-mots (§4.1.2) — cross_up/cross_down = comparateurs du domaine
  'and or not with cross_up cross_down': t.operatorKeyword,
  // verbes de sortie ANALYSE (la « ligne RSI = 1 ligne » §17)
  'plot mark fill alert assert at input color bars': t.keyword,
  // CANVAS : primitives, spawn, effets, transitions
  'dot circle ring rect square triangle poly line path backdrop column text image svg sparkline': t.atom,
  'group repeat spawn burst emit rate tween over set morph focus view replay from scene': t.keyword,
  'flash bounce pulse shake': t.keyword,
  'hover click drag enter exit move wheel': t.controlKeyword,
  // hooks REPRESENTATION/TOOL (têtes réservées §8.1)
  'transform render reduce liveReduce updateLastUnit persistKey barExtent priceExtent': t.labelName,
  // littéraux
  'Number Dec': t.number,
  'Dur Pct Px Rate Span': t.unit,
  'String': t.string,
  'StrHead StrMid StrTail': t.special(t.string),
  'true false': t.bool,
  'na': t.null,
  'CapRef': t.meta,
  'LineComment': t.lineComment,
  'DocComment': t.docComment,
  'BlockComment': t.blockComment,
  // Identifiants par POSITION (chemins Parent/Enfant). RÈGLE DE SÛRETÉ (prouvée par sonde M1) :
  // Flux réutilise `Ident` pour la position DÉFINISSANTE *et* pour une valeur/référence nue, et
  // Lezer inline les règles d'expression minuscules ⇒ un `Ident`-valeur devient un enfant DIRECT
  // du même parent que le nom défini. Un sélecteur `Parent/Ident` colorerait alors la RÉFÉRENCE
  // comme une définition (faux positif : `x = close` peindrait `close` en « bind »). On ne garde
  // donc ICI que les positions à `Ident` UNIQUE (vérifiées) ; tout ce qui distingue
  // définition↔référence (noms de bind/def, clés de record, champ de `.`, ctor de motif) est
  // délégué à l'OVERLAY SÉMANTIQUE (semantic-tokens.ts, H3), qui lit l'AST typé — infalsifiable.
  // RÈGLE (durcie R-B) : on ne garde QUE les positions à Ident DIRECT UNIQUE. `argList`/`arg`
  // étant inlinés, `CallExpr/Ident` matchait AUSSI les arguments (close→fxe-call) ; `PropPath`
  // (segments multiples) et `TypeDecl` (nom + params) ont pareillement plusieurs Idents directs.
  // ⇒ callee, champ de `.`, récepteur lvalue, nom+params de type, ctor de MOTIF = tous délégués
  // à l'overlay sémantique H3 (AST : CallExpr.callee, MemberExpr.field…). ★ leçon sonde : tester
  // dans un CONTEXTE de statement VALIDE (`x = f(a)`), jamais un fragment nu (parse dégradé).
  'Param/Ident': t.local(t.variableName),                    // Param = 1 seul Ident (défaut = literal, jamais ident)
  'MetaArg/Ident FieldDecl/Ident': t.definition(t.propertyName), // clés SÛRES (valeur = strLit / KindExpr node, jamais ident nu direct)
  'KindExpr/Ident': t.typeName,                              // nom de kind (chaque KindExpr = 1 Ident ; imbriqués = leur propre KindExpr node)
  'VariantDecl/Ident RecordDecl/Ident': t.definition(t.typeName), // nom de déclaration (ctors/champs sous des nodes Body)
  'CtorDecl/Ident': t.className,                             // nom de ctor en DÉCLARATION (champs sous CtorField ; motif = H3)
  'ImportStmt/Ident PkgRef/Ident': t.namespace,              // alias + segments de module (même famille, 0 réf-de-valeur)
  // c.3 — `then`/`not` en position de CHAMP (grammaire memberField : `order.then`, `pred.not`) :
  // le chemin Parent/token est PLUS spécifique que la règle nue ⇒ le champ se style comme un
  // Ident-membre (même base que tout champ de `.`, repeint fxe-field par l'overlay H3), pas
  // comme le mot-clé homonyme. Les clés à `/` ne polluent pas STYLED_KEYWORDS (filtre).
  'MemberExpr/then MemberExpr/not': t.variableName,
  'Ident': t.variableName,
  // opérateurs. NOTE lezer (prouvé par sonde M1) : les tokens littéraux anonymes (`=`, `(`,
  // `{`, `<`, `+`, `@`…) ne produisent AUCUN nœud dans l'arbre ⇒ styleTags ne peut pas les
  // viser. Seuls ARROW/RANGE (règles Capitalisées) sont nommés. La coloration des opérateurs
  // binaires/ponctuations vient de l'OVERLAY SÉMANTIQUE (semantic-tokens.ts, spans AST) —
  // kind-aware, donc plus riche que du lexical.
  'ARROW': t.definitionOperator,
  'RANGE': t.operator,
};

const fluxStyle = styleTags(STYLE_SPEC);

/** Les mots RÉSERVÉS que la couche syntaxique stylise — dérivés du SPEC (clés minuscules sans
 * `/`, donc les mots-clés `kw<>`/`ckw<>`, pas les tokens Capitalisés ni les chemins). Le test
 * les diffe contre les mots réservés de la grammaire ⇒ 0 mot-clé oublié (rendu en ident nu). */
export const STYLED_KEYWORDS: ReadonlySet<string> = new Set(
  Object.keys(STYLE_SPEC)
    .flatMap((sel) => sel.split(/\s+/))
    .filter((tok) => /^[a-z][A-Za-z_]*$/.test(tok)),
);

// ── indentation & pliage : les nœuds à `{…}` / `[…]` / `(…)` ───────────────
// Les délimiteurs étant des tokens ANONYMES (aucun nœud), on lit le TEXTE : tous les nœuds
// de bloc de la grammaire COMMENCENT à leur délimiteur (`Block`/`UiBlock`/bodies = `{…}`,
// `ListLit`/`CapList` = `[…]`) — sauf `MatchExpr` (`match e {…}`), dont on localise le `{`
// juste avant son premier `MatchArm` (nœud nommé). Robuste aux arbres partiels : bloc non
// fermé ⇒ on plie jusqu'à la fin du nœud.

const BRACE_NODES = 'Block UiBlock RecordLit BlockExpr RecordBody VariantBody AppBody ReprBlock ToolBlock RecordUpdateBody';
const BRACKET_NODES = 'ListLit CapList';
const CLOSER: Record<string, string> = { '{': '}', '[': ']', '(': ')' };

function foldDelimited(node: SyntaxNode, state: EditorState): { from: number; to: number } | null {
  const open = state.doc.sliceString(node.from, node.from + 1);
  const close = CLOSER[open];
  if (!close) return null;
  const to = state.doc.sliceString(node.to - 1, node.to) === close ? node.to - 1 : node.to;
  return to > node.from + 1 ? { from: node.from + 1, to } : null;
}

function foldMatch(node: SyntaxNode, state: EditorState): { from: number; to: number } | null {
  const arm = node.getChild('MatchArm');
  if (!arm) return null;
  const brace = state.doc.sliceString(node.from, arm.from).lastIndexOf('{');
  if (brace < 0) return null;
  const from = node.from + brace + 1;
  const to = state.doc.sliceString(node.to - 1, node.to) === '}' ? node.to - 1 : node.to;
  return to > from ? { from, to } : null;
}

const fluxIndent = indentNodeProp.add({
  // tout groupe délimité multi-ligne : blocs `{…}`, listes/caps `[…]`, MatchExpr, parenthèses,
  // args de kind, ET args d'appel/index `f(…)` / `x[…]` (R-B #4 : mêmes délimiteurs, même indent).
  [`${BRACE_NODES} ${BRACKET_NODES} MatchExpr ParenForm KindArgs CallExpr IndexExpr`]: (cx) => {
    // fermeture en tête de ligne ⇒ aligne sur la ligne d'ouverture ; sinon +1 unité
    const after = cx.textAfter.trimStart();
    const closed = after.startsWith('}') || after.startsWith(']') || after.startsWith(')');
    return cx.lineIndent(cx.node.from) + (closed ? 0 : cx.unit);
  },
});

const fluxFold = foldNodeProp.add({
  [`${BRACE_NODES} ${BRACKET_NODES}`]: foldDelimited,
  MatchExpr: foldMatch,
});

// ── le langage ──────────────────────────────────────────────────────────────

export const fluxLanguage = LRLanguage.define({
  name: 'flux',
  parser: fluxParser().configure({ props: [fluxStyle, fluxIndent, fluxFold] }),
  languageData: {
    commentTokens: { line: '//' },
    closeBrackets: { brackets: ['(', '[', '{', '"'] },
    indentOnInput: /^\s*[}\])]$/,
    wordChars: '_',
  },
});

// ── style syntaxique : classes fxe-* (thème = flux-editor.css, tokens du site) ─

export const fluxHighlightStyle = HighlightStyle.define([
  { tag: t.definitionKeyword, class: 'fxe-kw-def' },
  { tag: t.controlKeyword, class: 'fxe-kw-ctrl' },
  { tag: t.operatorKeyword, class: 'fxe-kw-op' },
  { tag: t.keyword, class: 'fxe-kw' },
  { tag: t.atom, class: 'fxe-prim' },
  { tag: t.labelName, class: 'fxe-hook' },
  { tag: t.number, class: 'fxe-num' },
  { tag: t.unit, class: 'fxe-unit' },
  { tag: t.string, class: 'fxe-str' },
  { tag: t.special(t.string), class: 'fxe-str-interp' },
  { tag: t.bool, class: 'fxe-bool' },
  { tag: t.null, class: 'fxe-na' },
  { tag: t.meta, class: 'fxe-capref' },
  { tag: t.lineComment, class: 'fxe-comment' },
  { tag: t.docComment, class: 'fxe-doc-comment' },
  // NOTE : fxe-bind/fxe-def-fn (noms de bind/def), fxe-call (callee), fxe-field (champ de `.` /
  // récepteur lvalue) ne sont PAS émis par la couche syntaxique (positions à Idents multiples,
  // cf. styleTags) — l'overlay sémantique H3 les peint depuis l'AST (infalsifiable). Leurs
  // classes vivent dans le CSS et sont posées par décoration, jamais par un tag lezer ici.
  { tag: t.local(t.variableName), class: 'fxe-param' },
  { tag: t.definition(t.propertyName), class: 'fxe-field-def' },
  { tag: t.typeName, class: 'fxe-kind' },
  { tag: t.definition(t.typeName), class: 'fxe-kind-def' },
  { tag: t.className, class: 'fxe-ctor' },
  { tag: t.namespace, class: 'fxe-ns' },
  { tag: t.variableName, class: 'fxe-ident' },
  { tag: t.definitionOperator, class: 'fxe-op-def' },
  { tag: t.operator, class: 'fxe-op' },
]);

/** Le support de langage complet (langage + coloration syntaxique) — l'extension à poser
 * dans l'EditorState. La couche sémantique par kind s'ajoute par-dessus (semantic-tokens). */
export function fluxLanguageSupport(): LanguageSupport {
  return new LanguageSupport(fluxLanguage, [syntaxHighlighting(fluxHighlightStyle)]);
}
