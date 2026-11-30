// src/flux/display/fleet-probe.ts — S4 : la sonde RÉELLE de capacité flotte multi-worker.
//
// Feuille PURE (aucun import) : consommée par le service (capOf, le défaut prod) ET importable
// seule par la preuve navigateur (tests/chart/flux-coi*.spec.mjs). La sonde EST la décision
// d'activation prod de la flotte S1 (design §10.5) : `crossOriginIsolated === true` — le SAB
// des colonnes hôtes ne se postMessage que là — ET ≥ 2 cœurs — sinon il n'y a rien à
// paralléliser, le mergé-mono EST le chemin. Le service la résout UNE fois par session
// (crossOriginIsolated ne change jamais dans une page) ; les tests injectent leur capacité
// via FluxServiceOpts.fleet sans passer par elle.

/** Capacité flotte sondée : `enabled` = COI réel + ≥ 2 cœurs ; `workers` = cœurs − 1
 * (le main thread reste servi), clampé 1..8 (au-delà, la mémoire des instances wasm
 * par worker coûte plus que le gain — design §10.5). */
export function probeFleetCapability(): { enabled: boolean; workers: number } {
  const g = globalThis as { crossOriginIsolated?: boolean; navigator?: { hardwareConcurrency?: number } };
  const hc = g.navigator?.hardwareConcurrency ?? 1;
  return {
    enabled: g.crossOriginIsolated === true && hc > 1,
    workers: Math.min(8, Math.max(1, hc - 1)),
  };
}
