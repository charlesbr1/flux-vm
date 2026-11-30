// src/flux/lang/parse.ts — parse Flux sources with the PRE-GENERATED parser artifact.
//
// BROWSER-SAFE by construction: this module (and its whole import graph) has no node:*
// and no @lezer/generator — the chart page imports it live (flux/display). The §4.5
// 0-conflict machine gate (grammar built from source + freshness) lives in parse-gate.ts
// (node-only: test suites + scripts/build-flux-parser.mjs). One .grammar stays the SSOT.

import type { LRParser } from '@lezer/lr';
import type { Tree } from '@lezer/common';
import { parser as generatedParser } from './grammar/flux-parser.js';

/** The production parser = the PRE-GENERATED artifact (#8b — no 30-70 s grammar build). */
export function fluxParser(): LRParser {
  return generatedParser as LRParser;
}

export interface ParseError {
  from: number;
  to: number;
  /** 1-based line/col of `from` */
  line: number;
  col: number;
  /** Message actionnable attaché à CERTAINES erreurs (sinon absent). DEUX producteurs :
   *  (a) P#24 — dépassement du budget de PILE d'analyse (expression trop profondément imbriquée, parenthèses) ;
   *  (b) §4.1.1 — mot réservé (`test`) rencontré en tête d'énoncé (bloc de test différé post-v1, §4.6.4). */
  reason?: string;
}

export interface ParseResult {
  tree: Tree;
  errors: ParseError[];
}

// P#24 — diagnostic « expression trop profondément imbriquée ». Le parser lezer a un BUDGET DE PILE
// (~100-125 nœuds dans UNE chaîne de parenthésage imbriqué — cf. grammar-fuzz.test.mjs item 4) ; au
// dépassement il produit un nœud d'erreur À EOF, cryptique (« nœud d'erreur à EOF » ne dit pas la cause).
// Ce diagnostic POST-PARSE reconnaît la SIGNATURE du débordement et ENRICHIT l'erreur d'une `reason`
// actionnable, RELOCALISÉE à la parenthèse la plus profonde (≠ EOF, inutile). Il n'AJOUTE jamais d'erreur
// ni ne rejette un programme valide — il n'enrichit qu'une erreur DÉJÀ produite ⇒ AUCUN plafond dur,
// robuste à une évolution du budget lezer (si le budget monte, le diagnostic mord simplement moins souvent).
// Le cœur = deux VÉRIFICATIONS par re-parse (≠ heuristique) tranchant « la profondeur est-elle LA cause ? » :
// (a) CAUSALITÉ-EN-CONTEXTE — RÉDUIRE la profondeur du SEUL GROUPE diagnostiqué [openPos, end) (reduceNesting :
// un sous-groupe au-delà du cap → `close`) en gardant le RESTE DU SOURCE VERBATIM ; si le réduit parse ENCORE,
// la profondeur du groupe n'était PAS la cause (construct incomplet `if <profond> then` sans else, opérateur
// pendant frère `a + (<profond> +)`, `.`-pendant `a.(<profond>)`, erreur de contexte, OU — round 8 — une
// erreur NON-profondeur dans un FRÈRE hors du groupe `if a then (<profond> +) else (<profond>)`) — testé au
// BUDGET RÉEL du contexte, PAS isolé ; (b) ISOLATION — le groupe finissant à EOF, seul, déborde (nœud vide
// à sa fin) : exclut la typo INTERNE que la réduction efface au-delà du cap. Les deux ⇒ la profondeur est LA
// cause ⇒ mord. Loi let-factoring EXÉCUTÉE, robuste au budget de pile ≠ selon la position (bras > top-level)
// ET au mé-appariement de TYPE `]`/`(` (une erreur de bracket recouvre en ≥ 2 nœuds ⇒ écartée par le garde
// `count === 1` de (b) : un vrai débordement produit EXACTEMENT UN nœud d'erreur).
// PORTÉE : enrichit le débordement en DERNIER élément du source ; un débordement suivi de code valide garde
// l'erreur de base (conservateur). Seuil 13 = pré-filtre d'efficacité + source du N. 13 < 14 (`if` emballé).
const MIN_NEST_DEPTH_FOR_DIAG = 13;
const REDUCE_DEPTH_CAP = 8; // < 14 (le + tôt qu'une forme déborde) ⇒ le source réduit ne peut plus déborder
const isWs = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13; // espace/tab/LF/CR
const isOpen = (c: number): boolean => c === 40 || c === 91;  // ( [
const isClose = (c: number): boolean => c === 41 || c === 93; // ) ]

/** Un fragment, parsé SEUL, montre-t-il la signature de débordement de pile — un nœud d'erreur VIDE
 * (from==to) à SA fin (le parser a tout consommé, équilibré, mais n'a pas pu réduire à EOF) ? C'est la loi
 * let-factoring EXÉCUTÉE : ISOLE la chaîne profonde de son contexte pour trancher « la profondeur est-elle
 * LA cause ? ». Fragment VALIDE ⇒ pas d'erreur ⇒ false ; erreur AILLEURS (typo interne, from<to, ou
 * mid-fragment) ⇒ false. Parser BRUT (pas parseFlux) ⇒ zéro récursion. */
function overflowsInIsolation(fragment: string): boolean {
  let count = 0, from = -1, to = -1;
  fluxParser().parse(fragment).iterate({ enter(nd) { if (nd.type.isError) { count++; from = nd.from; to = nd.to; } } });
  // un vrai débordement = EXACTEMENT UN nœud d'erreur, VIDE, à SA fin. Une typo PROFONDE (au-delà du cap,
  // effacée par la réduction (4)) recouvre en PLUSIEURS nœuds d'erreur ⇒ count > 1 ⇒ rejetée ici (sinon
  // faux positif « imbriqué » sur une expr NON-débordante à typo profonde ; le débordement donne toujours 1).
  if (count !== 1) return false;
  let e = fragment.length; while (e > 0 && isWs(fragment.charCodeAt(e - 1))) e--;
  return from === to && to >= e; // nœud d'erreur VIDE à SA fin = signature de débordement
}

/** Un fragment produit-il un nœud d'erreur (quelconque) ? Parser BRUT (pas parseFlux) ⇒ zéro récursion. */
function parseHasError(fragment: string): boolean {
  let bad = false;
  fluxParser().parse(fragment).iterate({ enter(nd) { if (nd.type.isError) bad = true; } });
  return bad;
}

/** RÉDUIT la profondeur de parenthésage du source à ≤ `cap` en GARDANT tout le reste — frères,
 * opérateurs pendants, typos, contexte. Un GROUPE entier au-delà de `cap` (open + son close apparié)
 * est remplacé par `close` (WHOLE-group : préserve la structure ternaire/`if` des niveaux ≤ cap, ≠ un
 * retrait de parenthèses individuelles qui casserait `?:`/`if`). Masqué : brackets de chaînes/commentaires
 * gardés verbatim. Sert la CAUSALITÉ EN CONTEXTE : si le réduit parse ENCORE, la profondeur n'était PAS la
 * cause (loi let-factoring EXÉCUTÉE au BUDGET RÉEL, tout le reste préservé). `cap` < 14 (le + tôt qu'une
 * forme déborde) ⇒ le réduit ne peut plus déborder. */
function reduceNesting(src: string, cap: number, skip: Array<[number, number]>): string {
  const n = src.length;
  // masque O(1) : Uint8Array pré-rempli depuis skip (clampé — les intervalles décalés hors [0,n) sont ignorés) ;
  // ≠ un scan linéaire de skip PAR CARACTÈRE (qui serait O(n·|skip|)=O(n²) sur une source à nombreuses feuilles).
  const maskArr = new Uint8Array(n);
  for (const [a, b] of skip) { const lo = a < 0 ? 0 : a, hi = b > n ? n : b; if (lo < hi) maskArr.fill(1, lo, hi); }
  const masked = (i: number): boolean => maskArr[i] === 1;
  let out = '', depth = 0, i = 0;
  while (i < n) {
    if (masked(i)) { out += src[i]; i++; continue; }
    const c = src.charCodeAt(i);
    if (isOpen(c)) {
      if (depth === cap) { // ce groupe irait à cap+1 ⇒ remplace-le ENTIER par `close` (trouve son close apparié)
        let d = 0, j = i;
        for (; j < n; j++) { if (masked(j)) continue; const cc = src.charCodeAt(j); if (isOpen(cc)) d++; else if (isClose(cc) && --d === 0) break; }
        out += 'close'; i = j + 1; continue;
      }
      depth++; out += src[i]; i++;
    } else if (isClose(c)) { depth--; out += src[i]; i++; }
    else { out += src[i]; i++; }
  }
  return out;
}

/** Enrichit (in place) la dernière erreur si elle = débordement du budget de PILE (imbrication).
 * DÉMARCHE : (1) une CHAÎNE de parenthèses finit à EOF (dernier char sig = `)`/`]`, blancs/commentaires
 * de fin ignorés) ; (2) apparie le `)` final à son `(` ⇒ le GROUPE le plus externe finissant à EOF ;
 * (3) profondeur du groupe ≥ seuil (efficacité + N) ; (4) CAUSALITÉ EN CONTEXTE : RÉDUIRE la profondeur du
 * SEUL groupe diagnostiqué [openPos, end) (reduceNesting), le reste du source verbatim, répare le parse
 * (sinon = construct incomplet / opérateur pendant / erreur DANS UN FRÈRE, PAS la profondeur — au BUDGET
 * RÉEL) ; (5) le groupe ISOLÉ déborde vraiment = EXACTEMENT UN
 * nœud d'erreur VIDE à sa fin (exclut la typo interne effacée par (4) ET le mé-appariement de type `]`/`(`,
 * qui recouvrent en ≥ 2 nœuds). (4)+(5)
 * tranchent « la profondeur est-elle LA cause ? ». AUCUN plafond dur ; ne touche QUE des erreurs.
 * EFFICACE : 0 erreur → coût nul (retour immédiat) ; pas-de-`)`-final → sortie AVANT tout re-parse. Sur le
 * chemin rare (erreur + `)`-final) le coût est LINÉAIRE O(n) : masque String/Comment PRÉ-CALCULÉ en Uint8Array
 * (item A11-1 : le scan linéaire du tableau skip PAR CARACTÈRE était O(n²) sur une source à nombreuses feuilles). */
function diagnoseDeepNesting(src: string, tree: Tree, errors: ParseError[]): void {
  if (errors.length === 0) return; // cas dominant (programme valide) : coût nul
  const last = errors[errors.length - 1];
  // masque les FEUILLES String/Comment (une `(` littérale ne compte pas) — `!firstChild` masque String/
  //   StrHead/StrMid/StrTail + LineComment/DocComment mais PAS le conteneur InterpStr (le code `${…}` compte).
  const skip: Array<[number, number]> = [];
  tree.iterate({ enter(nd) { if (!nd.node.firstChild && (nd.name.includes('Str') || nd.name.includes('Comment'))) skip.push([nd.from, nd.to]); } });
  // masque O(1) : Uint8Array pré-rempli (skip ⊆ [0,src.length)) ; ≠ scan linéaire du tableau PAR CARACTÈRE
  // (O(n²) sur une source à nombreuses feuilles Str/Comment — item A11-1, coût sur le span du groupe, pas la profondeur).
  const maskArr = new Uint8Array(src.length);
  for (const [a, b] of skip) maskArr.fill(1, a, b);
  const masked = (i: number): boolean => maskArr[i] === 1;
  // fin SIGNIFICATIVE : ignore les blancs ET les commentaires/chaînes de FIN — un `// …` final ne doit
  //   PAS masquer le `)` de la chaîne profonde (sinon faux négatif « débordement + commentaire final »).
  let end = src.length; while (end > 0 && (isWs(src.charCodeAt(end - 1)) || masked(end - 1))) end--;
  // (1) une CHAÎNE de parenthèses finit à EOF (dernier char significatif = `)`/`]`) — sinon pas de chaîne
  //     profonde en dernier (les cas hors-`)` sont tranchés ici ou par la vérif re-parse).
  if (end === 0 || !isClose(src.charCodeAt(end - 1))) return;
  // (2) apparie le `)` final à son `(` (arrière, masqué) ⇒ GROUPE le plus externe finissant à EOF
  let openPos = -1, dm = 0;
  for (let i = end - 1; i >= 0; i--) {
    if (masked(i)) continue;
    const c = src.charCodeAt(i);
    if (isClose(c)) dm++;
    else if (isOpen(c)) { if (--dm === 0) { openPos = i; break; } }
  }
  if (openPos < 0) return; // `)` final non apparié (déséquilibré) ⇒ pas un débordement
  // (3) profondeur du GROUPE (masquée) ≥ seuil + parenthèse la + profonde (efficacité + N + relocalisation).
  //     [Un mé-appariement de TYPE `]`/`(` n'a PAS besoin d'être détecté ici : il recouvre en ≥ 2 nœuds
  //     d'erreur ⇒ écarté par le garde `count === 1` de (5).]
  let depth = 0, maxDepth = 0, deepestPos = -1;
  for (let i = openPos; i < end; i++) {
    if (masked(i)) continue;
    const c = src.charCodeAt(i);
    if (isOpen(c)) { if (++depth > maxDepth) { maxDepth = depth; deepestPos = i; } }
    else if (isClose(c)) depth--;
  }
  if (maxDepth < MIN_NEST_DEPTH_FOR_DIAG) return;
  // (4) CAUSALITÉ EN CONTEXTE (loi let-factoring EXÉCUTÉE) : RÉDUIT la profondeur du SEUL GROUPE diagnostiqué
  //     [openPos, end) à ≤ REDUCE_DEPTH_CAP (un sous-groupe au-delà du cap → `close`) en gardant le RESTE DU
  //     SOURCE VERBATIM (round 8). Si le réduit parse ENCORE, la profondeur du groupe n'était PAS la cause :
  //     construct INCOMPLET (`if <profond> then` sans else), opérateur pendant frère (`a + (<profond> +)`),
  //     `.`/`?.` pendant (`a.(<profond>)`), erreur de contexte, OU — round 8 — une erreur NON-profondeur dans
  //     un FRÈRE hors du groupe (bras then d'un `if/let/ternaire` COMPLET dont le bras final profond finit à
  //     EOF : `if a then (<9-deep> +) else (<125-deep>)`). Réduire TOUT le source EFFAÇAIT ce frère (collabé
  //     avec la profondeur) ⇒ faux positif ; réduire le SEUL groupe le préserve ⇒ le réduit erre ⇒ décline.
  //     TESTÉ AU BUDGET RÉEL du contexte (≠ isolation dont le budget top-level diffère d'un bras then/in/`:`).
  const causalitySkip = skip.map(([a, b]) => [a - openPos, b - openPos] as [number, number]);
  if (parseHasError(src.slice(0, openPos) + reduceNesting(src.slice(openPos, end), REDUCE_DEPTH_CAP, causalitySkip) + src.slice(end))) return;
  // (5) exclut la typo INTERNE profonde (que la réduction (4) EFFACE au-delà du cap) : le groupe ISOLÉ
  //     doit déborder (nœud d'erreur VIDE à SA fin) et non échouer AILLEURS (top-level ≤ budget contexte,
  //     donc pas de faux négatif : un débordement en contexte déborde aussi isolé).
  if (!overflowsInIsolation('plot ' + src.slice(openPos, end))) return;
  // SIGNATURE confirmée : enrichis + RELOCALISE à la parenthèse la plus profonde (≠ EOF inutile)
  const upTo = src.slice(0, deepestPos);
  last.reason = `expression trop profondément imbriquée (${maxDepth} niveaux de parenthèses) — factorise en étapes avec \`let\` (ou \`match\` pour des conditionnels imbriqués)`;
  last.from = deepestPos;
  last.to = deepestPos + 1;
  last.line = upTo.split('\n').length;
  last.col = deepestPos - (upTo.lastIndexOf('\n') + 1) + 1;
}

/** Parse a Flux source. Total: never throws on any input — errors surface as error nodes. */
export function parseFlux(src: string): ParseResult {
  let tree: Tree;
  try {
    tree = fluxParser().parse(src);
  } catch (e) {
    if (e instanceof RangeError) {
      // Totalité : Lezer lui-même déborde la pile sur des chaînes PRÉFIXES pathologiques
      // (~2600 unaires empilés, mesuré — les parens profonds, eux, dégradent en nœuds d'erreur
      // via son propre plafond). Dégrade en programme vide + UNE erreur explicite, jamais un
      // throw (contrat d'en-tête) ; le verdict global (rejet) reste déterministe.
      return { tree: fluxParser().parse(''), errors: [{ from: 0, to: src.length, line: 1, col: 1, reason: 'imbrication pathologique — profondeur de parse dépassée : factorise en étapes avec `let`' }] };
    }
    throw e;
  }
  const errors: ParseError[] = [];
  // débuts de ligne PRÉ-CALCULÉS : positions des '\n' (O(n) une fois) ⇒ line/col par nœud d'erreur en O(log n)
  // (recherche binaire) au lieu de `src.slice(0, from).split('\n')` PAR nœud = O(erreurs × n) = O(n²) sur une
  // entrée à des milliers de nœuds d'erreur (parse.ts chargé LIVE par la page chart). line/col IDENTIQUES.
  const nlPos: number[] = [];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) nlPos.push(i);
  const lineColOf = (from: number): [number, number] => {
    let lo = 0, hi = nlPos.length; // lo = nombre de '\n' STRICTEMENT avant `from` (1er index dont nlPos[idx] >= from)
    while (lo < hi) { const mid = (lo + hi) >> 1; if (nlPos[mid] < from) lo = mid + 1; else hi = mid; }
    const lineStart = lo > 0 ? nlPos[lo - 1] + 1 : 0; // char après le dernier '\n' avant `from` (ou 0)
    return [lo + 1, from - lineStart + 1];            // [line, col] 1-based — ≡ split('\n').length / lastIndexOf
  };
  tree.iterate({
    enter(node) {
      if (node.type.isError) {
        const [line, col] = lineColOf(node.from);
        errors.push({ from: node.from, to: node.to, line, col });
      } else if (node.name === 'ReservedStmt') {
        // §4.1.1 : `test` réservé dès v1 (le lexer bloque le mot ; production du bloc différée post-v1, §4.6.4).
        // Le mot est un keyword dur (@specialize) ⇒ bloqué PARTOUT ; ce nœud n'existe qu'à la tête d'énoncé,
        // où on donne le message clair (les autres positions échouent en nœud d'erreur Lezer ci-dessus).
        const [line, col] = lineColOf(node.from);
        errors.push({ from: node.from, to: node.to, line, col, reason: '« test » est un mot réservé (bloc de test différé post-v1, §4.1.1/§4.6.4) — choisis un autre nom' });
      }
    },
  });
  diagnoseDeepNesting(src, tree, errors); // P#24 : enrichit l'erreur de débordement (imbrication) si signature
  diagnoseNonAscii(src, errors); // Batch B item e : nomme le caractère non-ASCII (lexer v1 ASCII)
  diagnoseForArrow(src, errors); // Q1 : nomme la compréhension fléchée RETIRÉE et donne le remède
  diagnoseLetTuplePat(src, errors); // vague sans-différé (F1 rb-1) : nomme le tuple-let illégal et donne le remède
  return { tree, errors };
}


/** Batch B item e (contreseing 2026-07-24) : le lexer v1 est ASCII — un ident unicode
 * (`prix_é`) produisait un nœud d'erreur Lezer à message VIDE. Enrichissement post-hoc
 * (même patron que diagnoseDeepNesting) : si le nœud d'erreur COUVRE un caractère
 * non-ASCII, le NOMMER. Les strings unicode légales ne produisent pas de nœud d'erreur
 * (aucun faux positif possible) ; une vraie faute de syntaxe ASCII reste sans reason. */
function diagnoseNonAscii(src: string, errors: ParseError[]): void {
  for (const e of errors) {
    if (e.reason !== undefined) continue;
    const seg = src.slice(e.from, Math.max(e.to, e.from + 1));
    for (const ch of seg) {
      if ((ch.codePointAt(0) as number) > 127) {
        e.reason = `caractère non-ASCII « ${ch} » — le lexer v1 est ASCII (idents [a-zA-Z_][a-zA-Z0-9_]*, l'unicode vit dans les strings) ; renommer`;
        break;
      }
    }
  }
}

/** Ruling Q1 (2026-07-25) : la compréhension FLÉCHÉE `for x in coll -> enfant` est RETIRÉE —
 * seul le corps `{ … }` subsiste. Une forme retirée doit être un PANNEAU, pas un cul-de-sac
 * (diagnostics guidés, DESIGN-flux-lang-v2 §2.12) : si un nœud d'erreur tombe sur le `->` d'une
 * tête `for … in …`, on nomme la forme et on donne le remède. Même patron post-hoc que ses deux
 * voisins ; ne touche QUE des erreurs déjà présentes, jamais un parse propre. */
function diagnoseForArrow(src: string, errors: ParseError[]): void {
  const done = new Set<number>(); // b-12 (consigné payé) : UN panneau par ligne — la boucle posait 6-8 remèdes IDENTIQUES sur la même ligne
  for (const e of errors) {
    if (e.reason !== undefined) continue;
    if (done.has(e.line)) continue;
    // le `->` est-il À l'erreur, ou juste avant elle (la reprise Lezer peut décaler d'un token) ?
    const arrow = src.startsWith('->', e.from) ? e.from : src.lastIndexOf('->', e.from);
    if (arrow < 0) continue;
    // [R24-F5] le panneau ne se cloue qu'à SA porte : la flèche doit vivre sur la LIGNE de
    // l'erreur (un -> d'un commentaire deux lignes plus haut étiquetait des erreurs SANS
    // rapport), hors commentaire, hors chaîne, et hors parenthèses — la flèche d'une LAMBDA
    // dans la collection (`for p in map(v, (q) -> …) { … }`) n'est PAS la flèche de
    // compréhension, et le « remède » imprimé tronquait la collection en un texte qui ne
    // parse pas
    const errLineStart = src.lastIndexOf('\n', Math.max(0, e.from - 1)) + 1;
    if (arrow < errLineStart && !src.startsWith('->', e.from)) continue;
    const lineStart = src.lastIndexOf('\n', arrow - 1) + 1;
    if (arrow - lineStart > 400) continue;                   // la tête `for` vit sur la même ligne
    const head = src.slice(lineStart, arrow);
    const mFor = /\bfor\s+[A-Za-z_][A-Za-z0-9_]*\s+in\s+/.exec(head);
    if (!mFor) continue;
    const before = head.slice(0, mFor.index);
    const between = head.slice(mFor.index + mFor[0].length);
    if (before.includes('//') || between.includes('//')) continue; // flèche commentée
    if ((before.split('"').length - 1) % 2 === 1) continue;        // `for` dans une chaîne
    let depth = 0;
    let quotes = 0;
    for (const ch of between) {
      if (ch === '"') quotes++;
      else if (quotes % 2 === 0 && ch === '(') depth++;
      else if (quotes % 2 === 0 && ch === ')') depth--;
    }
    if (depth > 0 || quotes % 2 === 1) continue;             // flèche DANS la collection ou une chaîne
    const coll = between.trim();
    e.reason = `la compréhension FLÉCHÉE est retirée — écrire le corps entre accolades : `
      + `« for … in ${coll || '<coll>'} { <enfant> } » (plusieurs enfants sont permis, spliced par élément)`;
    done.add(e.line);
  }
}

/** Vague sans-différé (F1 let-à-motif, round b-1) : `let (a, b) = …` n'est PAS un motif
 * de let (LetPat = ident | {record}) — la reprise Lezer produisait 8 erreurs de spans
 * cryptiques et un arbre à moitié formé (infer muet dessus dans le pipeline TOLÉRANT de
 * l'éditeur). Même patron post-hoc que diagnoseForArrow : on NOMME la forme à la
 * PREMIÈRE erreur concernée et on donne le remède ; ne touche que des erreurs déjà
 * présentes, jamais un parse propre. */
function diagnoseLetTuplePat(src: string, errors: ParseError[]): void {
  const done = new Set<number>(); // b-11 F-1 : un panneau PAR LIGNE de construct — le
  // `break` global (posé sous le régime pré-par-ligne) laissait la 2e occurrence sans
  // remède, et sa cascade Lezer sortait brute (1→11 diagnostics mesurés).
  for (const e of errors) {
    if (e.reason !== undefined) continue;
    if (done.has(e.line)) continue;
    const lineStart = src.lastIndexOf('\n', Math.max(0, e.from - 1)) + 1;
    const head = src.slice(lineStart, Math.min(src.length, e.from + 1));
    let m = /\blet\s*\(\s*[A-Za-z_][A-Za-z0-9_]*\s*,/.exec(head);
    let guard = head;
    if (!m && !done.has(e.line - 1)) {
      // b-12 amendé b-13 : un `let (a9,`⏎`b9)` COUPÉ se détecte — la ligne PRÉCÉDENTE
      // ne compte que si (1) elle se termine en VIRGULE PENDANTE (le construct continue
      // visiblement) ET (2) elle ne porte pas DÉJÀ ce panneau (b-13 LOW ; b-14 : la loi
      // réelle est « jamais la MÊME phrase sur 2 lignes consécutives » — `done` étant le
      // set TUPLE-LET seul, une ligne remédiée par une AUTRE famille laisse la fenêtre
      // s'ouvrir, et les 2 remèdes DIFFÉRENTS parlent — cohérent, prouvé 3/3).
      const prevStart = src.lastIndexOf('\n', Math.max(0, lineStart - 2)) + 1;
      const prev = src.slice(prevStart, Math.max(prevStart, lineStart - 1));
      m = /\blet\s*\(\s*[A-Za-z_][A-Za-z0-9_]*\s*,\s*$/.exec(prev);
      guard = prev;
    }
    if (!m) continue;
    if (guard.slice(0, m.index).includes('//')) continue; // let commenté
    if ((guard.slice(0, m.index).split('"').length - 1) % 2 === 1) continue; // let dans une chaîne
    e.reason = 'le motif de `let` n\u2019admet qu\u2019un NOM ou un record `{ a, b }` — le tuple '
      + '`let (a, b) = \u2026` n\u2019existe pas : deux let imbriqu\u00e9s, ou un record';
    done.add(e.line);
  }
}

/** b-10 F-1/F-2 : la PRÉSENTATION anti-cascade des erreurs de parse — la vérité
 * UNIQUE des deux consommateurs (sourceToDag ET l'éditeur analyze ; b-9 l'avait payée
 * à un seul, et en GLOBAL-fichier — une vraie erreur d'une AUTRE ligne était avalée).
 * Règle PAR-LIGNE : un remède nommé fait taire les erreurs SANS reason de SA ligne
 * seulement (la cascade de reprise Lezer du même construct) ; toute ligne sans remède
 * garde ses erreurs. */
export function presentableParseErrors(errors: readonly ParseError[]): ParseError[] {
  // b-12 (REVERT de la zone-STATEMENT b-11) : les DEUX variantes de zone (statement,
  // statement∪ligne) AVALENT EN SILENCE — sur un arbre cassé, lowerProgram récupère
  // souvent UN statement couvrant tout le fichier (152/256 cellules b-12) et la vraie
  // faute d'un autre statement disparaissait (41 % du corpus). DOCTRINE GRAVÉE : du
  // BRUIT, jamais du SILENCE — la règle PAR-LIGNE pure n'a AUCUNE perte silencieuse
  // mesurée sur toute la série b-9..b-12 ; sa seule imperfection ASSUMÉE : un
  // construct étalé sur 2+ lignes laisse sa propre cascade visible (7 diags au lieu
  // de 1 — bruyant, honnête).
  const reasonedLines = new Set(errors.filter((e) => e.reason !== undefined).map((e) => e.line));
  if (reasonedLines.size === 0) return [...errors];
  return errors.filter((e) => e.reason !== undefined || !reasonedLines.has(e.line));
}

/** Serialize a tree to the golden format: indented node names with source slices for leaves. */
export function treeToString(src: string, tree: Tree): string {
  const out: string[] = [];
  let depth = 0;
  tree.iterate({
    enter(node) {
      const pad = '  '.repeat(depth);
      if (!node.node.firstChild) {
        const text = src.slice(node.from, node.to);
        out.push(`${pad}${node.name} ${JSON.stringify(text)}`);
      } else {
        out.push(`${pad}${node.name}`);
      }
      depth++;
    },
    leave() {
      depth--;
    },
  });
  return out.join('\n');
}
