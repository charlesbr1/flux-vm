// src/flux/editor/cone.ts — P4 : le CÔNE TYPABLE (§3.2.9 F / D10, approximation statement).
//
// « En erreur, ce qui compile encore reste VIVANT » : le cône = les statements top-level
// SANS erreur, moins la fermeture TRANSITIVE de tout ce qui référence un nom défini par un
// statement retiré (point fixe). La dernière-valide ne s'affiche que si le cône est vide ou
// sans sink présentable. Approximation ASSUMÉE (documentée) :
//   • granularité STATEMENT (un sous-arbre sain d'un statement cassé est perdu — « — ») ;
//   • les références = TOUS les nœuds Ident du sous-arbre (le shadowing local sur-retire —
//     direction SÛRE : un cône trop petit n'est jamais faux) ;
//   • les noms définis = pats de Bind + champ `name` des décls + constructeurs de variant
//     (une sous-collection éventuelle est rattrapée par le GATE : l'appelant RE-ANALYSE le
//     cône et se replie s'il ré-échoue — aucune approximation ne peut atteindre le chart).
//
// Fonction PURE (node-testable) : la re-analyse de gate et le register vivent dans preview.

import type { Analysis } from './lang-service.ts';
import type { Diagnostic } from '../lang/infer.ts';

export interface ConeResult {
  /** les slices SOURCE des statements gardés, jointes par '\n' (texte original, verbatim). */
  source: string;
  kept: number;
  total: number;
  /** noms de bindings/décls retirés (chip/debug). */
  dropped: string[];
}

/** kinds de statements PRÉSENTABLES (mêmes familles que le registre indicator.ts). */
const SINK_KINDS = new Set(['Plot', 'Mark', 'Fill', 'ColorBars']);

/** les noms DÉFINIS par un statement (pats de Bind, `name` des décls, ctors de variant).
 * b40-F-7 (6e lecteur accordé au langage) : une décl de TYPE non-PROPRIÉTAIRE (redécl
 * refusée — first-wins par NOM inter-familles) ne définit RIEN : ses ctors fantômes
 * traînaient hors du cône tout consommateur du nom (le prélude `order` re-mort sur
 * CETTE surface — le symptôme que b38-F-2/c25-F-4 tuent aux 5 autres lecteurs). */
function definedNames(s: unknown, typeOwner?: ReadonlyMap<string, unknown>): string[] {
  const out: string[] = [];
  const st = s as { kind?: string; pat?: { tag?: string; name?: string; fields?: string[] }; name?: unknown; alias?: unknown; ctors?: Array<{ name?: unknown }> };
  if ((st.kind === 'TypeDecl' || st.kind === 'RecordDecl' || st.kind === 'VariantDecl')
    && typeof st.name === 'string' && typeOwner !== undefined && typeOwner.get(st.name) !== s) return [];
  if (st.kind === 'Bind' && st.pat) {
    if (st.pat.tag === 'ident' && typeof st.pat.name === 'string') out.push(st.pat.name);
    else if (st.pat.tag === 'record' && Array.isArray(st.pat.fields)) for (const f of st.pat.fields) if (typeof f === 'string') out.push(f);
  }
  if (typeof st.name === 'string') out.push(st.name);
  if (typeof st.alias === 'string') out.push(st.alias);
  if (Array.isArray(st.ctors)) for (const c of st.ctors) if (typeof c?.name === 'string') out.push(c.name);
  return out;
}

/** tous les noms d'Ident du sous-arbre (marche GÉNÉRIQUE — totale par construction, aucun
 * kind à énumérer donc zéro dérive quand l'AST grandit ; sur-collection = direction sûre). */
function referencedNames(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) { for (const x of node) referencedNames(x, out); return; }
  if (node === null || typeof node !== 'object') return;
  const n = node as Record<string, unknown>;
  if (n.kind === 'Ident' && typeof n.name === 'string') out.add(n.name);
  // R-B/R-D/R-F (MAJOR, L1) : les résolutions PAR NOM-CHAÎNE d'infer hors nœuds Ident —
  // l'énumération COMPLÈTE (2 agents indépendants ont balayé infer.ts) :
  //   • {tag:'ref'}  — clock-ref `x @ c` (env.lookup) ;
  //   • {tag:'name'} — ref de TYPE d'un KindExpr (resolveKind records/variants/aliases) ;
  //   • {tag:'ctor'} — discriminant de pattern `At(p) ->` (this.ctors.get) ;
  //   • {tag:'bind'} — pattern NU `At ->` relu sémantiquement comme ctor nullaire (infer
  //     :3064) — collecter le nom d'un vrai binder local sur-approxime (shadowing documenté).
  // ⚠ Toute FUTURE forme de résolution par nom dans infer doit s'ajouter ICI (le gate de
  // preview replie en attendant — jamais faux, juste une UX dégradée).
  if ((n.tag === 'ref' || n.tag === 'name' || n.tag === 'ctor' || n.tag === 'bind') && typeof n.name === 'string') out.add(n.name);
  // Q4b : le motif QUALIFIÉ résout par la CLÉ `qual.name` (this.ctors.get(`${qual}.${name}`))
  // — collecter le qualifieur ET la clé composée (sur-approximation sûre, doctrine ci-dessus).
  if (n.tag === 'ctor' && typeof n.qual === 'string' && typeof n.name === 'string') { out.add(n.qual); out.add(`${n.qual}.${n.name}`); }
  // UFCS (R-F) : `x.f(a) ≡ f(x, a)` — le FIELD d'un callee Member/SafeNav se résout contre
  // defs/builtins (infer :2513-2519). PRÉCIS (field-en-position-callee seulement) : un
  // `.field` de PROJECTION (`r.close`) se résout contre le kind du récepteur, jamais un nom
  // top-level — le collecter partout élargirait le sur-retrait au-delà du documenté.
  if (n.kind === 'Call') {
    const callee = n.callee as Record<string, unknown> | undefined;
    if (callee && (callee.kind === 'Member' || callee.kind === 'SafeNav') && typeof callee.field === 'string') out.add(callee.field);
  }
  for (const key of Object.keys(n)) {
    // R-D : ne JAMAIS sauter la clé `kind` — les FieldDecl/CtorField portent leur KindExpr
    // SOUS `.kind` (le discriminant string, lui, no-ope déjà à la récursion : primitif)
    if (key === 'from' || key === 'to') continue;
    referencedNames(n[key], out);
  }
}

/**
 * Le cône typable d'une analyse. Total : sur une analyse SAINE, tout est gardé. null ssi le
 * cône n'a AUCUN statement présentable (tout cassé, ou plus aucun sink) — l'appelant se
 * replie alors sur la dernière-valide.
 */
export function coneOf(a: Analysis): ConeResult | null {
  const stmts = a.program.stmts;
  if (stmts.length === 0) return null;
  const errors: Diagnostic[] = a.diagnostics.filter((d) => d.severity === 'error');

  // 1) statements DIRECTEMENT cassés : chevauchement avec un span d'erreur. Un span VIDE
  // (point) attache INCLUSIVEMENT aux deux bouts — `def f(` / `plot a {` n'émettent qu'un
  // ErrParse zéro-largeur PILE à la fin du statement (R-A, prouvé) ; sans l'inclusif, le
  // fragment restait dans le cône et le gate se repliait (UX dégradée, jamais fausse).
  const removed = new Set<number>();
  stmts.forEach((s, i) => {
    for (const d of errors) {
      const hit = d.to > d.from
        ? d.from < s.to && s.from < d.to                     // span réel : chevauchement strict
        : s.from <= d.from && d.from <= s.to;                // point : inclusif (fin de fragment)
      if (hit) { removed.add(i); break; }
    }
  });

  // 2) fermeture transitive par les NOMS (point fixe) : qui référence un nom retiré tombe
  // b40-F-7 : la carte propriétaire first-wins par NOM (les 3 familles) — le miroir de
  // declareTypes/ownerVariantStmts, réduit à l'identité de statement.
  const typeOwner = new Map<string, unknown>();
  for (const s of stmts) {
    const st = s as { kind?: string; name?: unknown };
    if ((st.kind === 'TypeDecl' || st.kind === 'RecordDecl' || st.kind === 'VariantDecl')
      && typeof st.name === 'string' && !typeOwner.has(st.name)) typeOwner.set(st.name, s);
  }
  const defined = stmts.map((s) => definedNames(s, typeOwner));
  const referenced = stmts.map((s) => { const set = new Set<string>(); referencedNames(s, set); return set; });
  let changed = true;
  while (changed) {
    changed = false;
    const brokenNames = new Set<string>();
    for (const i of removed) for (const nm of defined[i]) brokenNames.add(nm);
    stmts.forEach((s, i) => {
      if (removed.has(i)) return;
      for (const nm of brokenNames) {
        if (referenced[i].has(nm)) { removed.add(i); changed = true; return; }
      }
    });
  }

  // 3) présentable ? (au moins un sink survivant — sinon le chart serait VIDE, pire que la
  // dernière-valide)
  const keptIdx = stmts.map((_, i) => i).filter((i) => !removed.has(i));
  if (keptIdx.length === 0) return null;
  if (!keptIdx.some((i) => SINK_KINDS.has(stmts[i].kind))) return null;

  const dropped: string[] = [];
  for (const i of removed) for (const nm of defined[i]) dropped.push(nm);
  return {
    source: keptIdx.map((i) => a.source.slice(stmts[i].from, stmts[i].to)).join('\n'),
    kept: keptIdx.length,
    total: stmts.length,
    dropped: dropped.sort(),
  };
}
