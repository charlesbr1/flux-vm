// src/flux/lang/table.ts — pilier CALCUL : la FORME Table/Col, SSOT structurelle
// (DESIGN-flux-compute §2.1/§2.2 ; campagne flux-compute-impl, HANDOFF-flux-compute-impl.md).
//
// Une `Table` N'EST PAS une sorte du treillis : c'est l'ALIAS d'auteur du record-de-colonnes
//     record{ c1: vec<κ1>[N], …, cm: vec<κm>[N], live: vec<signal>[N], count: num }
// (§2.1 — le slotmap d'app-plane §5b transposé en struct-of-arrays : `live` = masque de
// présence, `count` = lignes vivantes ≤ N). `Col<κ>[N]` est l'alias de `vec<κ>[N]` (§2.2).
// Ce module est la SSOT de la FORME : l'inférence (infer.ts) et l'abaissement (dag.ts) la
// lisent tous deux — jamais deux dérivations d'une même règle (DESIGN-flux-factorisation §4).
// PUR (T0) : dépend de kinds.ts seulement.
//
// Réalisation A1 (HANDOFF §1) : les tables s'abaissent en BUNDLES compile-time sur le DAG
// scalaire existant (0 op runtime neuf) ⇒ interpréteur ≡ WASM byte-identique PAR CONSTRUCTION.

import { type Kind, record, vec, SIGNAL, NUM, isScalar, decOperand } from './kinds.ts';

/** noms de champs RÉSERVÉS de la forme Table (§2.1) — une colonne d'auteur ne peut pas les
 * porter (le record de sortie aurait des étiquettes dupliquées, [RecordLit] gelé). */
export const TABLE_LIVE = 'live';
export const TABLE_COUNT = 'count';

export interface TableShape {
  /** colonnes de données, dans l'ordre de déclaration (SANS live/count). */
  cols: ReadonlyArray<{ name: string; el: Kind }>;
  /** cap-ligne N (const-foldé). */
  n: number;
}

/** Une colonne v1 fenêtre un flux SCALAIRE par barre : scalaires du treillis (dim/spine/num/
 * quantity/lit) + `color` (u32 encodé scalaire, §4.4 dictionnaire ; `string` par-barre n'est
 * pas un flux dataflow as-built — hors colonne v1, comme clock/ui/record/vec/variant).
 * Un scalaire DÉCIMAL est EXCLU (A11 : un décimal est un scalaire par-run, jamais une série —
 * la gate vit à l'INFER pour qu'un bind mort ne compile pas 0-diagnostic ; revue S1 r1). */
export const colElAdmissible = (k: Kind): boolean =>
  (isScalar(k) && !decOperand(k)) || k.k === 'color';

/** Reconnaissance STRUCTURELLE (l'alias §2.1) : record avec `live: vec<signal>[N]`,
 * `count: num`, et ≥1 colonne de données `vec<κ>[N]` au MÊME cap N. Rend la forme, ou null.
 * (Un record d'auteur qui a exactement cette forme EST une table — doctrine d'alias : le
 * treillis ne voit que le record ; zéro sorte neuve.) */
export function tableShapeOf(k: Kind): TableShape | null {
  if (k.k !== 'record') return null;
  let n = -1;
  let live = false;
  let count = false;
  const cols: Array<{ name: string; el: Kind }> = [];
  for (const f of k.fields) {
    if (f.name === TABLE_LIVE) {
      if (f.kind.k !== 'vec' || f.kind.el.k !== 'signal') return null;
      if (n === -1) n = f.kind.n; else if (n !== f.kind.n) return null;
      live = true;
      continue;
    }
    if (f.name === TABLE_COUNT) {
      // num, ou un littéral f64 (lit ≤safe num — un record d'auteur `count: 3` EST table-shaped)
      if (f.kind.k !== 'num' && !(f.kind.k === 'lit' && f.kind.repr.r === 'f64')) return null;
      count = true;
      continue;
    }
    if (f.kind.k !== 'vec') return null;
    if (n === -1) n = f.kind.n; else if (n !== f.kind.n) return null;
    // la RECONNAISSANCE applique la même admissibilité que la CRÉATION (toTable) — sans quoi
    // un record forgé table-shaped à colonne vec<vec>/vec<record>/décimale serait « une table »
    // pour tous les verbes aval (revue S1 r1 : recognition ≡ creation, une seule règle)
    if (!colElAdmissible(f.kind.el)) return null;
    cols.push({ name: f.name, el: f.kind.el });
  }
  return live && count && cols.length >= 1 && n >= 1 ? { cols, n } : null;
}

/** Construit le kind-record d'une table (colonnes dans l'ordre donné, puis live, count). */
export function mkTableKind(cols: ReadonlyArray<{ name: string; el: Kind }>, n: number): Kind {
  return record([
    ...cols.map((c) => ({ name: c.name, kind: vec(c.el, n) })),
    { name: TABLE_LIVE, kind: vec(SIGNAL, n) },
    { name: TABLE_COUNT, kind: NUM },
  ]);
}

/** Le record-de-ligne (`Row`, §3.4 note) : les colonnes de données en scalaires — la forme
 * que `rows(t)` matérialise à la frontière de VUE (§4.1 ; un slot tombale se lit na). */
export function rowKindOf(shape: TableShape): Kind {
  return record(shape.cols.map((c) => ({ name: c.name, kind: c.el })));
}

/** Les verbes-table câblés (grandit par tranche — HANDOFF §3). Résolution : UFCS
 * `t.verbe(…)` et appel direct `verbe(t, …)` (receveur = argument 0), APRÈS builtins/defs
 * (un def d'utilisateur homonyme gagne — précédent vec.* UFCS). Les noms PARTAGÉS avec la
 * stdlib vec (`where`) se routent par la FORME du récepteur : table → verbe-table, sinon
 * délégation vec (une seule synthèse du récepteur — voir tableVerb/tableStd). */
export const TABLE_VERBS: ReadonlySet<string> = new Set([
  'toTable', 'rows', 'collect', // S1
  'select', 'without', 'rename', 'derive', // §3.1
  'where', 'dropNa', 'distinct', // §3.2 (where = nom partagé avec vec.where)
  'take', 'limit', 'dropFirst', 'slice', // §3.3 (limit = l'alias du doc « take / limit »)
  'sortBy', 'rankBy', 'top', // §3.4 (sortBy = nom partagé avec vec.sortBy — délégation vec sur récepteur non-table)
  'argsort', 'gather', // §3.4 note : combinateurs DÉRIVÉS additifs (ledger §9), récepteur VEC
  'groupBy', 'agg', // §3.5 (paire FUSIONNÉE à l'AST — groupBy seul = ErrArg, agg exige l'enchaînement direct)
  'asofJoin', 'floorJoin', 'windowJoin', 'join', 'cross', // §3.6 (as-of en tête ; equi = seul cap qui explose, déclaré)
  'concat', 'union', 'intersect', 'except', 'unpivot', 'pivot', // §3.7 (set-ops lignes entières ; melt/cast bornés)
  'rolling', 'expanding', 'groupedRolling', 'toSeries', // §3.8 fenêtres sur table + §2.5b pont Series
]);

/** Réducteurs d'expanding (§3.8) — un agg d'ORDRE (median/quantile) retiendrait TOUT ⇒
 * [ErrState] (le doc l'épingle) ; le reste de l'ensemble mono-valeur passe (accumulateur
 * scalaire borné). rolling/groupedRolling gardent PIVOT_REDUCERS entier (borne = n). */
export const EXPANDING_REDUCERS: ReadonlySet<string> = new Set([
  'count', 'sum', 'mean', 'lowest', 'highest', 'first', 'last', 'stdev', 'variance',
]);

/** Réducteurs de CELLULE de pivot (§3.7) — mono-colonne `value` : l'ensemble §3.5 SANS les
 * bi-colonnes (correl/covar) ni le seedé (foldAgg). windowJoin garde l'ensemble §3.5 entier. */
export const PIVOT_REDUCERS: ReadonlySet<string> = new Set([
  'count', 'sum', 'mean', 'lowest', 'highest', 'first', 'last', 'stdev', 'variance', 'median', 'quantile',
]);

/** Les réducteurs d'agg (§3.5, ensemble CLOS) — le corps de la lambda d'agg est un record
 * littéral dont chaque champ est UN appel de réducteur `g.col.red(…)` / `g.count()` (jamais
 * une expression libre — composer en aval par derive). L'inférence (aggVerb) et l'abaissement
 * (aggStd) lisent le MÊME ensemble (miroir infer↔lowering). */
export const AGG_REDUCERS: ReadonlySet<string> = new Set([
  'count', 'sum', 'mean', 'lowest', 'highest', 'first', 'last',
  'stdev', 'variance', 'median', 'quantile', 'correl', 'covar', 'foldAgg',
]);
