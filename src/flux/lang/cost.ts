// src/flux/lang/cost.ts — M3a : le MODÈLE DE COÛT statique (design optimiseur §9).
//
// Consommateurs : la granularité du scheduler multi-worker §7.3 (« ne pas spawner un
// worker pour un nœud minuscule » — M3 est son prérequis explicite), l'extraction
// e-graph M4, le Perf-HUD §10.2. Unités RELATIVES : 1 cu ≡ un f64.add émis sur la
// machine de calibration — le modèle donne des ORDRES DE GRANDEUR stables, pas des
// nanosecondes ; les consommateurs seuillent en conséquence (design §9.1).
//
// La table est FIGÉE : calibrée UNE fois par scripts/flux-cost-bench.mjs (différentiel
// de chaînes sur le moteur WASM réel, optLevel 0), re-calibrer = relancer le script et
// relire le diff de CE fichier. Totalité (I-M3-5) : tout op/kernel du langage a un coût
// fini > 0 ; un kernel hors table (ajouté au registre sans re-calibration) reçoit
// UNKNOWN_KERNEL_COST — conservateur, jamais un throw.
//
// ── ÉCART O0-cu ↔ ns OPTIMISÉ (certif #13, 2026-07-14) — DOCUMENTÉ, by-design, PAS un bug ──
//    La table est calibrée à optLevel 0 (1:1 nœud↔émission) ⇒ ADDITIVE (costOfDag = Σ nœuds,
//    exact) et RELATIVE. La prod tourne OPTIMISÉE : binaryen écrase non-uniformément — le O0
//    SUR-prédit les kernels optimizer-friendly (rsi/stdev/sma/cci/wma, ×2-4 en ns réel) et
//    SOUS-prédit les résistants (smma/ema/extrema/kdjs, ×1.5-2.9). C'est INHÉRENT : un modèle O0
//    composable NE PEUT PAS prédire le ns par-kernel optimisé (l'optimiseur fusionne les
//    composites ≠ Σ des kernels isolés — ex. stdErrorBands = wma+sma+stderr+2·sma, coût sommé).
//    ⇒ NE PAS ré-anchrer CETTE table aux ns (ça casserait la composabilité + la provenance). Le
//    seul consommateur sensible au ns absolu (seuil flotte) porte sa PROPRE conversion re-anchrée
//    (limits.ts THRESHOLD_CU ≈ 0.117 ns/cu). Preuves + facteurs : docs/BENCH §8.
//    Pentes CONST-scan VALIDÉES au bench final 2026-07-15 (re-run O0 flux-cost-bench stable ;
//    drifts < 3.5 % ou conservateurs) ⇒ table INCHANGÉE. docs/BENCH §8.6 pt 4.

import type { Dag, DagNode, DagOp } from './dag.ts';
import { KERNEL_LEN_SLOTS } from './dag.ts'; // P2.5 : slot 0 = longueur ? (borne implicite)
import { N_MAX, implicitLenHi } from './limits.ts';

// ── table RE-calibrée 2026-07-10 SOIR, machine M4 dédiée, POST-O4b (stepRange +
//    inline-hoist É2/É3 + params preamble É4 — l'émission O0 porte AUSSI O4b : le modèle
//    mesure le vrai moteur) — node darwin/arm64, 50 000 barres, médiane de 9 runs,
//    différentiel K=24→72 (kernels 6→18), unité f64.add ≈ 0.13 ns brut ; les ratios
//    inter-kernels font foi (§9.1). scripts/flux-cost-bench.mjs.
//    ★ Changements RÉELS capturés par O4b (la prédiction du catalogue « O(1) intercepts
//    collapse » est MESURÉE) : intercepts a des kernels à scalaires hissés effondrés —
//    ema 16.6→6.4, smma 19→6.8, sma 41.8→22.9, sum 29.4→10.2, stdev 100.6→61,
//    rsi 77.5→66.6, bollinger 54.2→30.1 (b 0.047→0), macd 60.5→33.2, kdjs 9→3.7,
//    fisherv 10.1→5.3, iirhalf 7.3→3.7, streak 6.4→3.5, cum 7.7→1.6. Les scans
//    spec-locked gardent leur pente (wma b 4.25→4.57, cci 8.77→8.85, alma ~5.1,
//    percentrank 2.75→2.83, stderr 6.91→7.59) ; les déques bougent peu (état = rings).
//    ⚠ Artefact de MESURE assumé : cmp/cross/logic/det (exp 57.5→99.4 cu) MONTENT en cu
//    sur les chaînes synthétiques denses — spills de regalloc autour des calls dans la
//    GRANDE frame stepRange (mêmes locals vivants que la chaîne) ; les SPOTS réels
//    s'améliorent (choppiness 47→26, fisher 37→26) : les ratios intra-famille restent
//    l'ordre de grandeur juste pour le scheduler/l'optimiseur.
//    Notes de lecture : % et les transcendantaux restent des appels det-math ;
//    neg/abs/floor/ceil/round fusionnent sous le bruit ⇒ plancher 0.5.
export const OP_COST: Record<string, number> = {
  'bin:+': 1,
  'bin:-': 1,
  'bin:*': 1,
  'bin:/': 8.7,
  'bin:%': 53.3, // P2.1 det_fmod (liaison directe AS, était 81.6 via trampoline JS) — brut 6.76/6.77 ns stable sur 2 runs, ratio pris au run baseline P-mode (bin:+ 0.12 ns ≡ calibration) ; spike chaîne-dépendante : −52 %/appel
  'neg': 0.5,
  'select': 5,
  'cmp': 32.6,
  'cross': 43.9,
  'not': 9.5,
  'logic': 36.2,
  'nz': 4.9,
  'delay': 1.2,
  'math:abs': 0.5,
  'math:floor': 0.5,
  'math:ceil': 0.5,
  'math:round': 0.5,
  'math:sqrt': 13.6,
  'math:log': 67.6,
  'math:exp': 99.4,
  'math:sin': 48.5,
  'math:cos': 52.4,
  'math:tan': 113.9,
  'math:atan': 75,
  'math:atan2': 29.7,
  'math:pow': 29.9,
  'math:min': 9.5,
  'math:max': 9.5,
  // ── @clock (T1) — ESTIMÉS par composition des mesures ci-dessus (pas de re-calibration
  //    bench : les ops gated sont dominées par le CHEMIN FROID « held-load + garde » — le
  //    step kernel ne court qu'une barre sur ~unitBars ≫ 1, amorti sous le bruit) :
  //    bstart ≈ floor+div+mul (2×bin:/ pessimiste) ; clkgate ≈ 2 cmp-NaN + branche + cell ;
  //    clkagg ≈ branche + fold + 2 cells. Ordres de grandeur pour le scheduler (§9.1). ──
  'bstart': 10,
  'clkgate': 12,
  'clkagg': 12,
};

/** coût affine a + b·période par kernel — les pentes < 5% du signal sont mises à 0
 * (ema/rsi/stdev/… sont O(1) amorti par barre) ; wma/cci/alma/hammingMa/percentrank/
 * stderr sont VRAIMENT O(p) par barre (boucle sur le ring) ; les extrema (highest/
 * lowest/aroonup/aroondown) sont en DÉQUE MONOTONE O(1) amorti — tranche déque, pentes
 * effondrées 7.3–15.4 → ~0. macd = périodes fixes 12/26/9. */
export const KERNEL_COST: Record<string, { a: number; b: number }> = Object.assign(Object.create(null), { // R69 post-sceau : null-proto, patron FIXED_ARITY/OP_ENUMS (un id prototype-key forgé lisait une fonction — inatteignable sur dag validé, cohérence de patron)
  ema: { a: 6.4, b: 0 }, // O4b : carry en LOCAL pendant la plage (était 16.6)
  smma: { a: 6.8, b: 0.004 }, // O(1) carry (Wilder)
  sma: { a: 22.9, b: 0 }, // O4b : S/fin/anch hissés (était 41.8)
  wma: { a: 15.1, b: 4.567 }, // scan spec-locked : la pente reste
  cci: { a: 67.1, b: 8.853 }, // 2 scans O(period)/barre (mean + MAD) — b ≈ 2× wma comme prévu
  rsi: { a: 66.6, b: 0 },
  stdev: { a: 61, b: 0 }, // O4b : c/S/Q/fin/anch hissés (était 100.6)
  sum: { a: 10.2, b: 0.007 },
  change: { a: 9.2, b: 0 },
  highest: { a: 27.8, b: 0 }, // déque monotone (état = rings — peu sensible à O4b)
  lowest: { a: 28.1, b: 0 },
  aroonup: { a: 21.5, b: 0.105 },
  aroondown: { a: 37.8, b: 0 },
  kdjs: { a: 3.7, b: 0 },
  supertrend: { a: 2.8, b: 0 }, // différentiel parallèle, overhead compo soustrait
  psar: { a: 12, b: 0 }, // différentiel parallèle
  alma: { a: 0.5, b: 5.135 }, // dot : le coût réel est ~tout dans b·p (poids pré-calculés)
  hammingMa: { a: 0.5, b: 5.203 }, // même codegen winw que alma
  emadaptive: { a: 8, b: 0 }, // 2e série (α par-barre) CSE-partagée
  mcginleyDynamic: { a: 35.1, b: 0 },
  fisherv: { a: 5.3, b: 0 },
  iirhalf: { a: 3.7, b: 0 },
  streak: { a: 3.5, b: 0 },
  percentrank: { a: 36.5, b: 2.832 }, // vrai coût fixe, scan léger (comptage entier)
  kvf: { a: 3.1, b: 0 }, // dérivé supertrend×1.1 (state 4 vs 3 — non-mesurable, CSE partage l'unique nœud)
  stderr: { a: 95.5, b: 7.587 }, // a lourd (sl/ic + gardes), b ~moitié de cci (2 scans légers)
  macd: { a: 33.2, b: 0 }, // O4b : 9 cellules (3 ema) hissées (était 60.5)
  bollinger: { a: 30.1, b: 0 }, // FUSIONNÉ + O4b : b effondré à 0 (0.123 → 0.047 → 0)
  cum: { a: 1.6, b: 0 },
});

/** kernel hors table (registre étendu sans re-calibration) : conservateur, fini, > 0. */
export const UNKNOWN_KERNEL_COST = 100;

/** sources composées : dérivées des mesures bin (hl2 = add+div, hlc3 = 2·add+div,
 * ohlc4 = 3·add+div) — le différentiel du bench ne les isole pas (coût fixe). */
export const SRC_COST: Record<string, number> = Object.assign(Object.create(null), { // export : test-only (golden-lock B1) — sinon `const` privé ; R69 post-sceau : null-proto (patron)
  hl2: 10.7, hlc3: 11.7, ohlc4: 12.7,
});

/** longueur RÉSOLUE du 1er param d'un kernel — const → v ; input à borne EFFECTIVE
 * (hi déclaré, sinon borne implicite P2.5 quand le slot 0 est une LONGUEUR — revue
 * P3-B F2 : deux programmes byte-identiques `input(14, 1)` ≡ `input(14, 1..500)`
 * doivent coûter PAREIL) → max(hi, def) (jamais sous le défaut, même belt que
 * planMemory) ; input de slot-VALEUR non borné (psar…) → def, inchangé (§9.1).
 * Sans param → 0. */
function lenOf(nodes: readonly DagNode[], n: DagNode): number {
  if (n.paramDeps.length === 0) return 0;
  const p0 = nodes[n.paramDeps[0]]?.o;
  if (!p0) return 0;
  if (p0.op === 'const') return p0.v;
  if (p0.op === 'input') {
    const isLen = (n.o.op === 'kernel' || n.o.op === 'gkernel') && (KERNEL_LEN_SLOTS.get(n.o.id)?.includes(0) ?? false);
    const hi = p0.hi ?? (isLen ? implicitLenHi(p0.def, p0.lo) : undefined);
    return hi !== undefined ? Math.max(hi, p0.def) : p0.def;
  }
  return 0;
}

/** coût par-barre d'UN nœud, en cu (I-M3-5 : total, fini, > 0 — jamais un throw). */
export function costOfNode(nodes: readonly DagNode[], n: DagNode): number {
  const o: DagOp = n.o;
  switch (o.op) {
    case 'src': return SRC_COST[o.name] ?? 1;
    case 'const': return 1;
    case 'input': return 1;
    case 'proj': return 1;
    case 'bin': return OP_COST[`bin:${o.o}`] ?? UNKNOWN_KERNEL_COST; // opérateur forgé : conservateur
    case 'neg': return OP_COST['neg'] as number;
    case 'not': return OP_COST['not'] as number;
    case 'cmp': return OP_COST['cmp'] as number;
    case 'cross': return OP_COST['cross'] as number;
    case 'logic': return OP_COST['logic'] as number;
    case 'select': return OP_COST['select'] as number;
    case 'nz': return OP_COST['nz'] as number;
    case 'delay': return OP_COST['delay'] as number;
    case 'math': return OP_COST[`math:${o.fn}`] ?? UNKNOWN_KERNEL_COST;
    // ── @clock : le per-bar d'un op GATED = held-load + garde (~delay+cmp) ; le step
    //    kernel/ring ne court qu'aux commits (1 barre sur ~unitBars) — on le compte PLEIN
    //    (pessimiste STATIQUE : le modèle ne connaît pas la clock du chart servi, et le
    //    scheduler préfère sur-estimer un nœud que sous-estimer un spawn — §9.1). ──
    case 'bstart': return OP_COST['bstart'] as number;
    case 'clkgate': return OP_COST['clkgate'] as number;
    case 'clkagg': return OP_COST['clkagg'] as number;
    case 'clkaggfm': return OP_COST['clkagg'] as number; // #8.3b : même machine (la lecture émise change de cellule) — table FIGÉE intacte
    case 'gdelay': return (OP_COST['delay'] as number) + (OP_COST['clkagg'] as number);
    case 'gcross': return (OP_COST['cross'] as number) + (OP_COST['clkagg'] as number);
    // T5 : coût d'un scan = per-bar du corps (≈ 2 cu/op de corps, ordre de grandeur des
    //    ops scalaires ci-dessus) + fixe (seed/branche/cellules) ; gscan amorti par unité
    //    mais compté PLEIN (pessimisme statique cohérent avec gkernel)
    case 'scan': return 5 + 2 * (o.body?.nodes?.length ?? 0); // revue Z7-F3 : jamais un throw sur corps forgé malformé (en-tête « totalité HORS-grammaire »)
    case 'gscan': return 5 + 2 * (o.body?.nodes?.length ?? 0) + (OP_COST['clkagg'] as number);
    case 'gkernel': {
      const k = KERNEL_COST[o.id];
      if (!k) return UNKNOWN_KERNEL_COST;
      const len = lenOf(nodes, n);
      return k.a + k.b * Math.min(N_MAX, Math.max(0, Number.isFinite(len) ? len : 0)) + (OP_COST['clkagg'] as number);
    }
    case 'kernel': {
      const k = KERNEL_COST[o.id];
      if (!k) return UNKNOWN_KERNEL_COST;
      // findings pass-2/pass-3 M3 : la longueur est bornée [0, N_MAX] FINIE —
      // Math.max(0, NaN) = NaN (gotcha JS) et un const v=NaN/±Inf forgé empoisonnait
      // k.a + k.b·len ; une période FINIE mais énorme (≥ ~4.6e307) débordait encore le
      // produit en +Infinity sur les kernels à pente. Hors-grammaire (le lowering
      // rejette na/Inf et N_MAX plafonne les périodes réelles : k.b·N_MAX ≤ ~74k cu)
      // mais dans la promesse de totalité de l'en-tête (nœuds synthétisés §7.3/M4).
      const len = lenOf(nodes, n);
      return k.a + k.b * Math.min(N_MAX, Math.max(0, Number.isFinite(len) ? len : 0));
    }
    // I-M3-5 sur op FORGÉE hors-grammaire (finding pass-1 M3) : le switch est exhaustif au
    // TYPE, mais un consommateur futur (scheduler §7.3, e-graph M4) peut synthétiser des
    // nœuds — la totalité promise en tête de fichier vaut aussi pour eux.
    default: return UNKNOWN_KERNEL_COST;
  }
}

/** coût par-barre estimé d'une écriture de colonne de sink (store + canonical-na) —
 * ESTIMÉ, non calibré : le différentiel du bench l'élimine avec le coût fixe. */
export const SINK_COLUMN_COST = 2;

/** coût par-barre TOTAL d'un dag (Σ nœuds + colonnes de sinks), en cu. */
export function costOfDag(dag: Pick<Dag, 'nodes' | 'sinks'>): number {
  let total = 0;
  for (const n of dag.nodes) total += costOfNode(dag.nodes, n);
  for (const s of dag.sinks) total += s.deps.length * SINK_COLUMN_COST;
  return total;
}
