// src/flux/lang/kernel-weights.ts — E2 : tables de poids côté HÔTE (DESIGN-flux-kernels-neuf §E2/§5).
//
// Les poids d'une MA fenêtrée (alma : gaussienne ; hammingMa : fenêtre cosinus) dépendent des
// PARAMS, pas des barres. UNE source TS partagée les calcule pour l'interp batch ET le stepper
// live ; le backend WASM les MIROITE à l'octet dans son reset() (boucle appelant les imports
// det_exp/det_cos — les MÊMES fonctions que ci-dessous, prouvé scalaire ≡ batch natif). Zéro
// transcendantal per-bar dans les $step, zéro drift interp/wasm.
//
// Ordre byte = le natif (ma.ts::alma/hammingMa) LITTÉRAL : poids j = 0..p−1 (chronologique,
// du plus ancien au plus récent), wSum = Σ w[j] dans ce même ordre. La normalisation est
// UNE division par wSum au dot (jamais des poids pré-normalisés — le natif divise après).
//
// Dégénérescences (byte-cohérentes tri-moteurs, miroir natif via les MÊMES ops) :
// - alma sigma=0 → s=p/0=Inf → arg −0/Inf = −0 → exp(−0)=1 partout (poids plats) ;
// - hammingMa p=1 → angle 2πj/0 : j=0 donne 0/0=NaN → cos(NaN)=NaN → wSum NaN → sorties na
//   (le natif GARDE p<2 → all-NaN ; ici la dégradation arithmétique donne na PARTOUT pareil —
//   le chemin const est de toute façon ErrArg au lowering, seul un knob runtime l'atteint).

import { detExp, detCos } from '../../indicators/lib/det-math.ts';

export interface WinWeights { w: Float64Array; wSum: number }

/** Gaussienne ALMA (Arnaud Legoux) : w[j] = exp(−((j−m)²)/(2s²)), m = offset·(p−1), s = p/sigma. */
export function almaWeights(period: number, offset: number, sigma: number): WinWeights {
  const m = offset * (period - 1);
  const s = period / sigma;
  const w = new Float64Array(period);
  let wSum = 0;
  for (let j = 0; j < period; j++) {
    w[j] = detExp(-((j - m) * (j - m)) / (2 * s * s));
    wSum += w[j];
  }
  return { w, wSum };
}

/** Fenêtre de Hamming : w[j] = 0.54 − 0.46·cos(2πj/(p−1)). */
export function hammingWeights(period: number): WinWeights {
  const w = new Float64Array(period);
  let wSum = 0;
  for (let j = 0; j < period; j++) {
    w[j] = 0.54 - 0.46 * detCos((2 * Math.PI * j) / (period - 1));
    wSum += w[j];
  }
  return { w, wSum };
}
