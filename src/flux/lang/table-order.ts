// src/flux/lang/table-order.ts — pilier CALCUL : l'ORDRE CANONIQUE des clés de regroupement
// (DESIGN-flux-compute §3.5 « l'ordre canonique des groupes selon la sorte de clé » ;
// campagne flux-compute-impl, HANDOFF §4 engagement 4 : les ordres catégoriels vivent dans
// UN module — l'inférence (aggVerb) et l'abaissement (aggStd) lisent la MÊME admission).
// PUR (T0) : dépend de kinds.ts seulement, comme table.ts.
//
// « L'ordre total épinglé sur la VALEUR de clé » (§3.0/§3.5) se lit selon la sorte :
//   • scalaire ORDONNÉ [CmpOrd] (num/price/level/osc/ratio/time/signal/lit…) → la routine
//     d'ordre épinglée (lanes (clé, slot), na en QUEUE stricte — le chemin (β) sort-agrégat) ;
//   • dir → ordre ÉNUMÉRÉ {-1, 0, +1} (la valeur runtime EST -1/0/+1 : mêmes lanes) ;
//   • color → ordre de VALEUR (u32 empaqueté §4.4 : mêmes lanes numériques) ;
//   • record PLAT de composantes admissibles → ordre LEXICOGRAPHIQUE champ-par-champ dans
//     l'ordre de déclaration, chaque composante par son propre ordre (SPLAT en colonnes de
//     sortie, §3.5 — jamais une colonne key:record opaque).
// Enveloppe v1 (A1 — documentée, jamais un octet faux) : string (pas de dataflow string
// par-barre, même restriction que les colonnes de toTable), variant (nullaire admis par le
// spec via l'index de ctor — pas de représentation dataflow v1), record IMBRIQUÉ / vec
// (l'ordre lexicographique récursif est spécifié ; le splat de sortie n'a pas de noms de
// colonnes naturels v1) → rejet PROPRE à l'infer ([ErrArg], classe dead-bind R25-Z6).

import { type Kind, isScalar, decOperand, cmpOrd, showKind } from './kinds.ts';
import { TABLE_LIVE, TABLE_COUNT } from './table.ts';

/** Une composante de clé : `name` = étiquette de colonne de sortie (null pour une clé
 * SCALAIRE — la colonne s'appelle `key`, signature §3.5), `el` = kind de la composante. */
export interface GroupKeyComp { name: string | null; el: Kind }

/** Admission d'une clé de groupBy (le duo §3.5 : égalité décidable ET ordre canonique) —
 * rend les composantes-lanes (1 pour un scalaire, k pour un record plat SPLATTÉ), ou la
 * RAISON du rejet (l'appelant émet [ErrArg]). */
export function groupKeyComps(k: Kind): { comps: GroupKeyComp[] } | { reason: string } {
  if (k.k === 'record') {
    if (k.fields.length === 0) return { reason: 'clé record VIDE — au moins une composante (§3.5)' };
    const comps: GroupKeyComp[] = [];
    for (const f of k.fields) {
      if (f.name === TABLE_LIVE || f.name === TABLE_COUNT) {
        return { reason: `composante de clé « ${f.name} » : nom réservé par la forme Table (live/count, §2.1)` };
      }
      const one = scalarComp(f.kind, `composante « ${f.name} » : `);
      if (one !== null) return { reason: one };
      comps.push({ name: f.name, el: f.kind });
    }
    return { comps };
  }
  const r = scalarComp(k, '');
  if (r !== null) return { reason: r };
  return { comps: [{ name: null, el: k }] };
}

/** Admission d'UNE composante scalaire — null si admise, sinon la raison. */
function scalarComp(k: Kind, pfx: string): string | null {
  if (k.k === 'bot') {
    return `${pfx}clé na (⊥) — aucune ligne ne peut rejoindre un groupe (égalité Kleene, §3.5) ; donner un kind concret`;
  }
  if (k.k === 'dir' || k.k === 'color') return null; // ordre énuméré / ordre de valeur (§3.5)
  if (k.k === 'string') {
    return `${pfx}clé string — ordre code-point épinglé au spec (§3.5), hors enveloppe v1 (pas de dataflow string par-barre, comme les colonnes de toTable)`;
  }
  if (k.k === 'variant') {
    return `${pfx}clé variant — le NULLAIRE est ordonné par index de constructeur (§3.5), hors enveloppe v1 (pas de représentation dataflow) ; un variant à CHARGE reste hors-SSOT`;
  }
  if (k.k === 'record' || k.k === 'vec') {
    return `${pfx}clé composite IMBRIQUÉE (${showKind(k)}) — v1 : clé scalaire ou record PLAT de scalaires (l'ordre lexicographique récursif du spec est une extension)`;
  }
  if (!isScalar(k)) {
    return `${pfx}clé ${showKind(k)} — égalité décidable [CmpEq] ET ordre canonique épinglé exigés (§3.5 ; clock/ui exclus)`;
  }
  if (decOperand(k)) {
    return `${pfx}clé décimale — convertir avec toFloat (A11 ; un décimal est un scalaire par-run, jamais une clé de flux)`;
  }
  if (cmpOrd(k, k).k === 'top') {
    return `${pfx}clé ${showKind(k)} sans ordre total épinglé ([CmpOrd], §3.5)`;
  }
  return null;
}
