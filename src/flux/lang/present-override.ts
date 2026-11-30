// src/flux/lang/present-override.ts — P2 #14a : le bloc de `plot`/`fill`/`mark` → PresentOverride.
//
// §3.2.6 règle 6 : placement/échelle/cosmétiques authorés sont des `propEntry` du bloc
// générique (§4.1.2, « 0 production neuve »). Ce module PUR extrait la structure typée +
// les diagnostics de validité — UNE seule source lue des DEUX côtés (zéro dérive) :
//   • l'INFÉRENCE l'appelle pour ÉMETTRE les erreurs (kind-checks §3.2.6 règle 6) ;
//   • l'ABAISSEMENT (dag.ts) l'appelle pour ATTACHER `present` à la SinkSpec.
// Les valeurs d'override sont des <lit> (§4.1) — jamais des expressions calculées : pas
// d'inférence ici, juste une lecture structurelle.
//
// #14b sorte G — le canal `color:` d'un bloc `plot` est À PART : sa valeur est une
// EXPRESSION couleur par-barre (un DATAFLOW), pas un <lit> d'override statique. Il n'entre
// donc PAS dans `PresentOverride` ; `findColorChannel` l'expose depuis le MÊME bloc, source
// unique lue par l'inférence (kind-check color) ET l'abaissement (dag lower l'expr → colonne
// u32 attachée au sink plot). `collectPresentOverrides` l'ignore (nom hors allowlist).

import type { BlockItem, Expr, PropEntry } from './ast.ts';
import type { PresentOverride, GlyphStyle } from './present.ts';
import { GLYPH_STYLES } from './present.ts';

export interface OverrideIssue { code: string; from: number; to: number; message: string }

/** Les noms d'override reconnus (§3.2.6 règle 6). Le reste (host cosmetics : `size`…) = ignoré. */
export const OVERRIDE_PROP_NAMES: ReadonlySet<string> = new Set([
  'overlay', 'pane', 'scale', 'style', 'title', 'precision', 'width', 'offset', 'guides',
]);

/** Décalage `offset` max en barres, EN VALEUR ABSOLUE (§3.2.6 règle 6) — borne l'emit-X (projection
 * LINÉAIRE non bornée `emitXOf(s.i + offset)`) : une valeur énorme gonflerait la bbox du calque
 * .chart-pan PARTAGÉ (flou du « code-barre »), voire dépasserait le budget d'effondrement f32.
 * Miroir du clamp du jumeau `xShift`. #8 : SIGNÉ — <0 dessine vers le passé (chikou), >0 vers le
 * futur (senkou) ; un offset d'affichage déplace la POSITION x, jamais la valeur (jamais non-causal).
 * Exporté : la borne des offsets de DÉFINITION (dag.ts, displacement ichimoku) est la MÊME. */
export const MAX_OFFSET_BARS = 500;

/** const-fold structurel d'un <lit> numérique (`5` / `-5`) ; undefined si non-littéral. */
function litNum(e: Expr): number | undefined {
  if (e.kind === 'Number') return e.value;
  if (e.kind === 'Neg' && e.operand.kind === 'Number') return -e.operand.value;
  return undefined;
}

/**
 * Extrait les overrides authorés d'un bloc de `plot`/`fill`/`mark`. Total (jamais de throw).
 * Les props inconnues (cosmétiques host : `size`…) et les statements sont IGNORÉS — le bloc
 * est une surface fermée d'overrides + cosmétiques host (§3.2.6 « 0 production neuve »).
 */
export function collectPresentOverrides(style: BlockItem[]): { present: PresentOverride; issues: OverrideIssue[] } {
  const present: PresentOverride = {};
  const issues: OverrideIssue[] = [];
  const bad = (at: { from: number; to: number }, message: string): void => { issues.push({ code: 'ErrPresent', from: at.from, to: at.to, message }); };
  for (const it of style) {
    if (it.tag !== 'prop') continue; // statements = non-analyse (ignorés)
    const p = it.prop;
    if (!OVERRIDE_PROP_NAMES.has(p.name)) continue; // prop host inconnue = cosmétique passthrough
    const v = p.value;
    switch (p.name) {
      case 'overlay':
      case 'pane': {
        if (v !== null) { bad(p, `« ${p.name} » ne prend pas de valeur (placement nu)`); break; }
        const want = p.name === 'overlay' ? 'overlay' : 'pane';
        if (present.placement && present.placement !== want) bad(p, 'overlay et pane sont mutuellement exclusifs');
        present.placement = want;
        break;
      }
      case 'scale': {
        const id = v && v.tag === 'expr' && v.expr.kind === 'Ident' ? v.expr.name : null;
        if (id === 'own' || id === 'shared') present.scale = id;
        else bad(p, 'scale attend own ou shared');
        break;
      }
      case 'style': {
        const id = v && v.tag === 'expr' && v.expr.kind === 'Ident' ? v.expr.name : null;
        if (id && GLYPH_STYLES.has(id)) present.glyph = id as GlyphStyle;
        else bad(p, `style attend un glyphe host-allowlisté (${[...GLYPH_STYLES].join(' | ')})`);
        break;
      }
      case 'title': {
        // les CLASSES hostiles (contrôles, bidi trojan-source, surrogates isolés) ne sont PAS
        // gardées ici : `title` voyage jusqu'à une surface d'affichage, mais c'est vrai de TOUT
        // littéral String du langage — la garde est unique et vit à la racine (le crible d'infer,
        // `astScan`). La dédoubler ici émettrait DEUX diagnostics pour une seule faute.
        // ⚠ la LONGUEUR, elle, n'est bornée NI ici NI à la racine (elle est propre à chaque
        // production ; un titre de 200 000 caractères compile et se ré-échappe à chaque rendu).
        // Pré-existant, hors périmètre de ce volet — consigné, pas résolu.
        if (v && v.tag === 'expr' && v.expr.kind === 'String') present.title = v.expr.value;
        else bad(p, 'title attend une chaîne littérale');
        break;
      }
      case 'precision':
      case 'width':
      case 'offset': {
        const n = v && v.tag === 'expr' ? litNum(v.expr) : undefined;
        if (n === undefined) { bad(p, `${p.name} attend un littéral numérique`); break; }
        if (!Number.isFinite(n)) { bad(p, `${p.name} doit être un nombre fini`); break; }
        // #8 : offset est SIGNÉ (le seul — <0 = vers le passé, >0 = vers le futur) ; precision/width restent ≥ 0.
        if (n < 0 && p.name !== 'offset') { bad(p, `${p.name} doit être ≥ 0`); break; }
        // offset = décalage EN BARRES (present.ts) : entier + borné [−MAX, +MAX] (emit-X non borné,
        // cf. jumeau xShift clampé) — sinon énorme→flou du calque partagé, fractionnaire→désaligne, ∞→NaN.
        if (p.name === 'offset' && (!Number.isInteger(n) || Math.abs(n) > MAX_OFFSET_BARS)) { bad(p, `offset attend un entier de −${MAX_OFFSET_BARS} à ${MAX_OFFSET_BARS} barres`); break; }
        if (p.name === 'precision') present.precision = n;
        else if (p.name === 'width') present.width = n;
        else present.offset = n;
        break;
      }
      case 'guides': {
        if (!v || v.tag !== 'expr' || v.expr.kind !== 'List') { bad(p, 'guides attend une liste de niveaux littéraux [30, 70]'); break; }
        const nums: number[] = [];
        let ok = true;
        for (const item of v.expr.items) {
          const n = litNum(item);
          if (n === undefined) { bad(item, 'un guide doit être un niveau littéral (refLine)'); ok = false; }
          else nums.push(n);
        }
        if (ok) present.guides = nums;
        break;
      }
    }
  }
  return { present, issues };
}

/**
 * Le canal `color:` d'un bloc de `plot` (§14b sorte G) : une EXPRESSION couleur par-barre
 * (un dataflow, jamais un <lit>). Retourne la 1re prop `color:` du bloc (span + valeur brute) ;
 * null si absente. Source UNIQUE lue par l'inférence (kind-check `color`) ET l'abaissement
 * (dag lower `.value.expr` en une colonne u32 attachée au sink plot) — zéro dérive. Le caller
 * valide la forme (`value.tag === 'expr'`) ; `color: 30..70` / `color:` nu ⇒ ErrArg à l'infer.
 */
export function findColorChannel(style: BlockItem[]): PropEntry | null {
  for (const it of style) if (it.tag === 'prop' && it.prop.name === 'color') return it.prop;
  return null;
}
