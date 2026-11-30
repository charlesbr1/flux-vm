// src/flux/editor/lang-worker-impl.ts — P5 : le PROTOCOLE du service de langage hors main-thread.
//
// Jumeau du patron flux-compile-impl.ts : l'impl (types + handler + réhydratation) vit ICI,
// importable en node (les tests l'appellent direct, le shim worker_threads aussi) ET par le
// main (editor-core réhydrate) ; le wrapper `self` vit dans lang-worker.ts et n'est JAMAIS
// importé du main-thread.
//
// SPLIT DE SÉRIALISATION (handoff §9) : l'Analysis passe la clone structurée SAUF `tree` (le
// Tree Lezer est une instance de classe — prototype perdu, méthodes mortes après clone). AUCUN
// consommateur ne lit `analysis.tree` aujourd'hui (grep M8 : seul lang-service le produit) :
// on l'EXCLUT du transfert et le main le re-pose en getter PARESSEUX non-énumérable (parse
// local au 1er accès seulement) — le contrat de type `tree: Tree` tient sans re-payer un parse
// main-thread à chaque frappe (ce qui annulerait l'essentiel du gain du worker).

import { analyze } from './lang-service.ts';
import type { Analysis } from './lang-service.ts';
import { parseFlux } from '../lang/parse.ts';
import type { Tree } from '@lezer/common';

/** requête main → worker. La GÉNÉRATION fait l'identité : le main jette toute réponse dont le
 * gen ne correspond plus (générations croisées) — le worker se contente de l'échoyer. */
export interface LangRequest { gen: number; source: string }

/** l'Analysis SANS l'arbre Lezer — tout le reste est un POJO clonable par valeur
 * (kinds/AST/diagnostics : unions taguées, arrays, primitifs — ±Infinity compris). */
export type AnalysisRest = Omit<Analysis, 'tree'>;

export interface LangResponse { gen: number; analysis: AnalysisRest }

/** le handler PUR (node-testable, worker-agnostique) : analyse + retrait du tree. Ceinture
 * totale sur la requête : un message étranger/corrompu ne jette JAMAIS (analyze('') répond,
 * gen -1 — le client l'ignore par correspondance stricte) ; chaque message reçoit exactement
 * une réponse. */
export function handleLangRequest(req: LangRequest | null | undefined): LangResponse {
  const gen = typeof req?.gen === 'number' ? req.gen : -1;
  const source = typeof req?.source === 'string' ? req.source : '';
  const { tree, ...analysis } = analyze(source);
  void tree; // exclu du transfert (non-clonable) — reconstruit paresseusement côté main
  return { gen, analysis };
}

/** réhydrate côté main : re-pose `tree` en getter PARESSEUX, CACHÉ (même objet à chaque
 * lecture) et NON-ÉNUMÉRABLE (un spread `{...a}` ne doit pas forcer un parse ; les oracles de
 * test comparent les énumérables). Mutation assumée : `rest` sort de la clone structurée,
 * fraîchement possédé par l'appelant. */
export function rehydrateAnalysis(rest: AnalysisRest): Analysis {
  let cached: Tree | null = null;
  Object.defineProperty(rest, 'tree', {
    configurable: true,
    enumerable: false,
    get(): Tree {
      if (cached === null) cached = parseFlux(rest.source).tree;
      return cached;
    },
  });
  return rest as Analysis;
}
