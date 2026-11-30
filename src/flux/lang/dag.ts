// src/flux/lang/dag.ts — P2 étape 1 : le DAG IR exécutable (AST typé → graphe de flux).
//
// DESIGN (court, décisions actées ici — trail dans HANDOFF-flux-P1-asbuilt.md) :
//   • Un nœud = UNE valeur f64 par barre (les records vivent comme kernel multi-sorties
//     + nœuds `proj` ; pas de valeur structurée dans le dataflow).
//   • HASH-CONSING à la construction = CSE GLOBAL (T1, §7.1) : clé structurelle
//     (op canonique + deps) — bit-sûr par pureté (même op + mêmes entrées = même valeur).
//   • DCE depuis les sinks (un bind non consommé disparaît — [WarnTop] l'a déjà signalé).
//   • CONST-FOLD bit-sûr : plier `+ − × ÷ %`/neg/cmp/select sur des constantes utilise
//     l'arithmétique f64 EXACTE (identique interpréteur/WASM sur les finis, §7.2) ; les
//     transcendantaux ne sont JAMAIS pliés ici (det-math only, étape 3).
//   • INLINING des `def` par site d'appel (acyclicité garantie par [ErrTotalRec] à
//     l'inférence) ; les paramètres liés aux nœuds des arguments — un argument constant
//     redevient un nœud `const`, ce qui rend `close[k]`/`ema(close, n)` corrects PAR SITE.
//   • BUDGET RÉEL : maxNodes (§3.2.7) se compte ICI, post-CSE/DCE — l'inlining peut
//     dépasser le proxy AST de l'inférence ⇒ [ErrTotal] structuré, jamais un crash.
//   • PLAN MÉMOIRE A13 (minimal-réel) : slots de valeur par-barre assignés par VIVACITÉ
//     sur l'ordre topologique canonique (free-list) → `valueSlots` = pic-de-vivant ≤ N ;
//     état par nœud (rings delay/window, état kernel) chiffré statiquement — `dyn` quand
//     la longueur vient d'un input non-borné (résolu à l'instanciation, ≤ N_max).
//   • na-CLASS par nœud (provenance runtime) : source (la donnée peut porter na) /
//     propagate (arith/cmp/proj) / absorb (nz) / warmup (delay/kernel/cross).
//   • PLAN PRÉSENTATION : les statements CANVAS/UI/APP/TOOL/REPR ne produisent AUCUN
//     nœud compute (pare-feu §3.2.5 — P3 les abaisse vers le plan draw) ; comptés.
//   • TRANCHE P2 : les constructions ANALYSE hors tranche (scan/fold/match/vec/@clock/
//     with/records littéraux/strings-dataflow…) → `unsupported[]` PROPRE (limite moteur,
//     PAS un diagnostic de langage) ; dag=null si la tranche ne couvre pas le programme.

import type {
  Program, Stmt, Expr, DefStmt, Arg, LetPat, Pattern, BlockItem, CallExpr, FieldAssign, ClockOperand,
} from './ast.ts';
import { deparen, fnShapeCapable, isBareUnderscore, mentionsUnderscore, mentionsUnderscoreFreeArg } from './ast.ts';
import type { Diagnostic, InferResult, NodeAnnotation, MeasFoldAnn } from './infer.ts';
import { NAMESPACE_NAMES, UNSHADOWABLE_CALL_NAMES, LABEL_POLICED_NS, OPT_ARG_NAMES, MAT_ARG_NAMES, PERIOD_DEFAULTS, HO_LAMBDA_ARG_INDICES, isReservedNs } from './infer.ts'; // source unique : un `ns.f(x)` n'est jamais un UFCS ; D16 : noms que la précédence def ne prend jamais
// P1-c c.2 (D-C2/M3/M4) : le PRÉLUDE stdlib — le miroir lowering de la résolution
// `ns.membre` du dernier recours (mêmes gardes + rails dag), portée close, remap frontière.
import { appliedParamIdxOf, stdlibFnParamIdx, isStdlibSpan, stdlibBody, stdlibEntryOfSpan, stdlibLookup, stdlibNs, stdlibNsDefsOf, stdlibNsMembers } from './stdlib-fns.ts';
import type { Fold } from './units.ts';
// pilier CALCUL (DESIGN-flux-compute §2.1) : la FORME Table — SSOT partagée avec infer.ts
import { TABLE_VERBS, TABLE_LIVE, TABLE_COUNT, AGG_REDUCERS, PIVOT_REDUCERS, EXPANDING_REDUCERS } from './table.ts';
import { MAX_NODES, N_MAX, HULL_MAX, SQUARIFY_MAX, FN_LAM_DEPTH_MAX, N_CMP_MAX, VEC_SORT_MAX } from './limits.ts';
import type { Kind } from './kinds.ts';
import { COLOR } from './kinds.ts';
// S2 flux-collections : faits de kinds + primitives de réseau partagées (interface NetCtx
// structurelle — collections.ts n'importe jamais dag.ts, zéro cycle)
import {
  type NetCtx, type ContainerSig, eqCellsNet, lexLessNet, canonCellNet,
  containerSigOf, parseEmptyMarker, emptyMarkerName, mapCellNames, setCellNames, treeCellNames, dequeCellNames, cellCountOf,
  type ContainerFamily,
} from './collections.ts';
import type { PresentOverride } from './present.ts';
import { SceneLowerer, SCENE_ROUTED_KINDS, type ScenePlan, type DrawHooks } from './draw.ts';
import { collectPresentOverrides, findColorChannel, MAX_OFFSET_BARS } from './present-override.ts';
import { COLOR_CONSTS, isColorConst, COLOR_NUM_CTORS, COLOR_NS_FNS, hex as hexColor, oklabMix, DEG, RAD, CHROMA_EPS } from './color-value.ts';
import { type Dec, parseDec, addDec, mulDec, negDec, divDec, cmpDec, rescale, fromF64, toF64, toStringDec } from './decimal.ts'; // A11 : LA routine entière épinglée (T7a const-fold ; T7b runtime la réutilisera)

/** Un champ-réducteur d'agg PARSÉ (dagAggBody) — partagé §3.5 (agg), §3.6b (windowJoin),
 * §3.7 (pivot, via un spec synthétique mono-colonne). */
interface AggRedSpec {
  out: string; red: string; col: string | null; col2: string | null;
  q: number; M: number; seed: number | null;
  // P1-a fns : le pas du foldAgg est un APPLY fermé sur son site de création (lambdaOf) —
  // la discipline de capture vit dans applyDagResolved, plus jamais chez le consommateur.
  step: { apply: (bound: number[], at: { from: number; to: number }) => number | null } | null; at: FieldAssign | Arg;
}

// ── ops ─────────────────────────────────────────────────────────────────────

export type DagOp =
  | { op: 'src'; name: string } // close/open/high/low/hl2/hlc3/ohlc4/volume/time/bar.i
  | { op: 'const'; v: number }
  | { op: 'input'; def: number; lo?: number; hi?: number }
  | { op: 'bin'; o: '+' | '-' | '*' | '/' | '%' }
  | { op: 'neg' }
  | { op: 'not' }
  | { op: 'cmp'; o: '<' | '>' | '<=' | '>=' | '==' | '!=' }
  | { op: 'cross'; o: 'up' | 'down' } // stateful : paire précédente
  | { op: 'logic'; o: 'and' | 'or' }
  | { op: 'select' } // deps [cond, then, else] — cond na ⇒ na
  | { op: 'nz' } // deps [x, défaut] — remède na (A8)
  | { op: 'delay'; n: number } // ring n+1 ([Delay] const-nat, re-assertée ici)
  | { op: 'math'; fn: string } // scalaire déterministe ; transcendantaux routés det-math (étape 3)
  | { op: 'kernel'; id: string; field: string | null } // deps = séries ; params = paramDeps
  | { op: 'proj'; field: string } // sélection de sortie d'un kernel-record
  // ── @clock (T1 MTF, §3.4/§8.1①) : resample CAUSAL closed-only — l'unité en formation
  //    n'est JAMAIS révélée (I3), le locateur est le bucket floor-CONTENANT (I2), la valeur
  //    d'une barre = la dernière unité ENTIÈREMENT clôturée à son open (l'oracle natif
  //    remapLockedColumn 'step', indicators-mtf.ts). Machinerie par instance de clock :
  //    bstart(time) → clkgate → clkagg par source ; les ops à ÉTAT du sous-graphe stepppent
  //    UNE fois par commit (variantes g*, dep 0 = gate), les ops PURES restent per-bar
  //    (elles recomposent la même valeur tenue entre deux commits). ──
  | { op: 'bstart'; step: number; mon: boolean } // début d'unité (grille UTC ; mon = ancrage lundi multi-jours) — PUR, dep = time
  | { op: 'clkgate' } // dep = bstart ; émet 1 à la barre qui OUVRE une nouvelle unité (≥ 2ᵉ), sinon 0 — 1 cell (prev)
  | { op: 'clkagg'; f: 'first' | 'max' | 'min' | 'last' | 'sum' } // deps = [gate, x] ; agrégat de la dernière unité CLÔTURÉE, tenu (na avant) — 3 cells
  | { op: 'clkaggfm'; f: 'first' | 'max' | 'min' | 'last' | 'sum' } // #8.3b deps = [gate, x] ; agrégat du bucket EN FORMATION (cur POST-fold révélé — n'existe que sous `@ live(tf(…))`, non-replayable badge #8.4) ; MÊME machine que clkagg (out écrit au commit, jamais lu — layout uniforme, delta 1 lecture), op DISTINCT exprès : un moteur sans le case échoue BRUYANT, jamais du closed silencieux — 3 cells
  | { op: 'gdelay'; n: number } // deps = [gate, x] ; délai en UNITÉS de clock — ring n+1 + j + held
  | { op: 'gcross'; o: 'up' | 'down' } // deps = [gate, a, b] ; cross par unité — paire prev + held
  | { op: 'gkernel'; id: string; field: string | null } // deps = [gate, ...séries] ; kernel steppé par unité — cells kernel + j + held(+2 record)
  // ── T5 scan/stateful (§3.5) : FEEDBACK BORNÉ par la règle Lustre — y[0] = seed(0),
  //    y[t] = corps(prev = y[t−1], captures(t)). Le corps est un SOUS-GRAPHE PUR (le cône
  //    aval de `prev`, extrait au lowering ; tout op à état dans le cône = unsup) dont les
  //    feuilles sont `sprev` (l'état, par champ) et `scap` (une valeur par-barre du graphe
  //    principal). État = une cellule par champ (record pour stateful). deps du nœud =
  //    [seed par champ..., captures...] ; gscan = [gate, seeds..., captures...] (le pas
  //    court par UNITÉ close, seed à la première clôture). ──
  | { op: 'scan'; fields: string[] | null; body: ScanBody }
  | { op: 'gscan'; fields: string[] | null; body: ScanBody }
  // sph = INTERNE lowering (placeholder d'état d'un scan en cours d'extraction — clé CSE
  //   unique par u, extrait en `sprev`, DCE'd ensuite) : ne figure JAMAIS dans un dag rendu
  //   — validateDagShape le rejette (défense dag forgé).
  | { op: 'sph'; u: number; f: number }
  // dec = INTERNE lowering (T7a/A11) : une valeur point-fixe EXACTE (la vérité vit dans la
  //   table `decOf` du Lower ; `u` donne une identité UNIQUE — un décimal ne doit JAMAIS être
  //   CSE-confondu avec le const f64 de même valeur, sinon `toFloat` rendrait le nœud décimal
  //   lui-même). Matérialisé en `const` f64 aux ponts (`toFloat`, sinks) ; ne figure JAMAIS
  //   dans un dag rendu — validateDagShape le rejette.
  | { op: 'dec'; u: number }
  | { op: 'record'; fields: string[] }; // BUNDLE de composition (deps = nœuds champs, ordre = fields) — LOWERING-ONLY :
  //   proj-sur-record se résout au lowering (renvoie le dep du champ, PAS d'op runtime). INVARIANT (vérifié revue) :
  //   un nœud record survit au DCE ⟺ infer a émis une erreur (record en position SCALAIRE, rejeté α≤quantity). Donc
  //   pour tout programme infer-ACCEPTÉ le record est déréférencé (plot-éclate/bindPat/.field) puis DCE'd → jamais
  //   atteint par interp/wasm/cost/scheduler. Chemin infer-REJETÉ (jamais lowerToDag en prod : indicator.ts gate
  //   AVANT) : un record peut survivre au DCE mais les 3 runtimes échouent PROPREMENT ({ok:false} : interp batch,
  //   wasm, ET interp-live — rejet explicite au setup, jamais un silent-NaN ni un crash).

/** corps d'un scan : sous-graphe PUR topologique (deps internes < id), feuilles sprev/scap. */
export interface ScanBody {
  nodes: ScanBodyNode[];
  /** un root par champ d'état (scalaire : [root]) — indices dans nodes. */
  roots: number[];
}
export type ScanBodyOp =
  | { op: 'sprev'; f: number } // l'état précédent, champ f
  | { op: 'scap'; k: number } // capture k (valeur par-barre du graphe principal)
  | { op: 'const'; v: number }
  | { op: 'bin'; o: '+' | '-' | '*' | '/' | '%' }
  | { op: 'neg' }
  | { op: 'not' }
  | { op: 'cmp'; o: '<' | '>' | '<=' | '>=' | '==' | '!=' }
  | { op: 'logic'; o: 'and' | 'or' }
  | { op: 'select' }
  | { op: 'nz' }
  | { op: 'math'; fn: string };
export interface ScanBodyNode { o: ScanBodyOp; deps: number[] }

export type NaClass = 'source' | 'pure' | 'propagate' | 'absorb' | 'warmup';

export interface DagNode {
  id: number;
  o: DagOp;
  deps: number[];
  /** params scalaires-par-run (longueurs kernel) : ids de nœuds const|input. */
  paramDeps: number[];
  naClass: NaClass;
  kind?: Kind; // métadonnée debug/affichage (sites top-level via annotations)
  from: number;
  to: number;
}

export interface SinkSpec {
  s: 'plot' | 'mark' | 'fill' | 'colorBars' | 'alert' | 'assert' | 'feed';
  deps: number[];
  label: string | null;
  kinds: Array<Kind | undefined>;
  /** nom de champ par colonne (record éclaté §3.2.6 : bb→['upper','middle','lower']) ; null = expression simple. */
  names: Array<string | null>;
  /** #7 : nom du BUILTIN appelé DIRECTEMENT, par colonne — stamp au SINK, jamais au nœud (le
   * hash-consing unifie chaikinOscillator et sa forme manuelle ema(ad,3)−ema(ad,10) : un stamp
   * de nœud casserait le CSE). Un `.field` de record-call et chaque champ d'un record éclaté
   * portent le nom du RECORD. null = colonne non stampée (expression composée, Ident-bound,
   * destructure, def utilisateur — nom perdu, v1 documenté) ; champ ABSENT quand aucune colonne
   * n'est stampée (sinks byte-identiques à avant). Plot seulement (v1) — consommé par opMetaOf
   * (présentation D2 §3.2.6 règle 4) ; les runtimes l'ignorent. */
  opNames?: Array<string | null>;
  /** #8 : décalage d'AFFICHAGE en barres, par colonne — l'offset PAR DÉFAUT porté par la DÉFINITION
   * du builtin (ichimoku : chikou −disp, senkouA/B +disp ; williamsFractal −2). SIGNÉ : <0 dessine
   * vers le passé, >0 vers le futur — la POSITION x change, jamais la valeur (jamais non-causal).
   * Résolu au LOWERING (const-only v1, table `callOffsets` clé = CallExpr — jamais au nœud : le
   * champ chikou EST le nœud close, un offset au nœud fuirait dans tous les plots de close).
   * Même veine v1 que opNames : appel direct / .field d'un record-call ; Ident-bound/destructure =
   * perdu (documenté). 0 = aucun ; champ ABSENT quand tout-zéro (byte-identité). L'override
   * authoré `offset` SUPPLANTE (sink-level, uniforme — règle 6). Plot seulement (v1) — consommé
   * par indicator.ts (def.series[].xShiftConst) et le manifeste pack ; les runtimes l'ignorent. */
  offsets?: number[];
  /** overrides authorés du bloc plot/fill/mark (§3.2.6 règle 6) ; absent si aucun (sinks
   * sans override BYTE-IDENTIQUES à avant — présentation manifeste inchangée). */
  present?: PresentOverride;
  /** #14b sorte G : l'INDEX dans `deps`/`kinds`/`names` de la colonne CANAL COULEUR par-barre
   * d'un bloc plot (`{ color: <expr> }`) — une colonne u32 (kind `color`) parallèle aux séries.
   * Absent = pas de canal couleur. La colonne ride `deps` (sérialisation/gate I7/verifyPack
   * GRATUITS) ; `indicator.ts` l'extrait comme couleur par-barre au lieu d'une série tracée. */
  colorIdx?: number;
  /** T7-PSL : le sink consomme une expression LIVE (formant §3.2.5). L'attribution vient de
   * l'INFER (pré-CSE : Synth.live des nœuds AST top-level, via inf.nodes) — JAMAIS du dag :
   * le passthrough #8.2 rend `live(close)` et `close` LE MÊME nœud (hash-consing), un
   * marquage post-hoc fabriquerait des FAUX POSITIFS. ABSENT quand faux (sinks
   * byte-identiques à avant, patron opNames). Périmètre v1 : plot/mark/fill/colorBars
   * (alert/assert = ErrFirewall en amont, jamais live ; feed = plomberie scène, le badge
   * PROGRAMME hasLive couvre — consigné). Granularité NIVEAU-SINK (rev-r1 LOW-2) : un plot
   * multi-exprs dont UN SEUL expr est live teinte TOUTES ses séries — sur-approximation
   * fail-closed assumée (le per-COLONNE serait le raffinement suivant, sans demandeur).
   * Consommé par indicator (series[].live) → panneau de garanties ; les runtimes
   * l'ignorent. STRIPPÉ à la frontière CompiledMeta (projection explicite wasm.ts) —
   * packHash/goldens inchangés, prouvé rev-r1 §2. */
  live?: true;
  from: number;
  to: number;
}

export interface MemPlan {
  /** pic-de-vivant des valeurs par-barre (slots f64 réutilisés par vivacité). */
  valueSlots: number;
  /** slot assigné à chaque nœud (index = id). */
  slotOf: number[];
  /** état statique total (cells f64) ; les entrées `dyn` sont résolues à l'instanciation. */
  stateCells: number;
  statePerNode: Array<{ id: number; cells: number | 'dyn' }>;
}

export interface Dag {
  nodes: DagNode[];
  sinks: SinkSpec[];
  memPlan: MemPlan;
}

export interface DagResult {
  dag: Dag | null;
  diagnostics: Diagnostic[];
  /** limites de la TRANCHE moteur (pas des erreurs de langage). */
  unsupported: Array<{ from: number; to: number; what: string }>;
  /** statements du plan présentation (CANVAS/UI/APP/TOOL/REPR) — comptés ; la tranche
   * SCÈNE v1 est en plus ABAISSÉE au ScenePlan (T2.b). */
  presentationStmts: number;
  /** #8.2 (T7-item8 §6) : le programme contient un live() ABAISSÉ (host-symbol base-TF, ou
   * clock own-HTF `e @ live(tf("…"))`) — flag PROGRAMME v1 (per-sink = raffinement #8.4+),
   * fil du badge « ⚠ non-replayable » (#8.4). JAMAIS un marqueur de nœud : nodeKey exclut
   * la métadonnée, un champ DagNode serait effacé par le hash-consing — le collapse
   * live(x) ≡ x est VOULU (passthrough pur : dag identique, I6/I7 intacts par construction,
   * la frontière base-TF étant une CONFIRMATION — le sink display lit déjà la barre n−1). */
  hasLive: boolean;
  /** descripteur de scène (§2.2 display) — non-null SSI le dag est servi ET la scène est
   * clean (même guard : diags ET unsups) ; null pour un script d'analyse pur. */
  scenePlan: ScenePlan | null;
}

// ── clé de hash-consing : source UNIQUE lowering ↔ optimiseur (§7.1, opt.ts) ──

/** Clé structurelle du CSE (op canonique + deps + paramDeps). Bit-exacte pour les const
 * (JSON écrase NaN/±Inf en null et −0 en 0 — loi §7.1) ; un nœud `input` n'est JAMAIS
 * hash-consé (identité de réglage UI cachée) — c'est au CALLER de l'exclure (cseable). */
/** F4 (LOI par-run) : les DEUX ensembles de l'allowlist fail-closed du cône par-run —
 * module-level (partagés, zéro alloc par appel). Feuilles par-run = la politique feuille
 * EXISTANTE de sampled() (const/input/dec — R7-Z6) ; intérieurs = les ops scalaires PURS
 * du cône de scan (dag §T5) + record/proj (bundles de composition). */
const PER_RUN_LEAF_OPS: ReadonlySet<string> = new Set(['const', 'input', 'dec']);
const PER_RUN_PURE_OPS: ReadonlySet<string> = new Set(['bin', 'neg', 'not', 'cmp', 'logic', 'select', 'nz', 'math', 'record', 'proj']);

export function nodeKey(o: DagOp, deps: readonly number[], paramDeps: readonly number[]): string {
  const okey = o.op === 'const'
    ? 'c|' + (Number.isNaN(o.v) ? 'nan' : Object.is(o.v, -0) ? '-0' : String(o.v))
    : JSON.stringify(o);
  return okey + '|' + deps.join(',') + '|' + paramDeps.join(',');
}

/** Pli VALEUR d'un opérateur PUR sur constantes — SOURCE UNIQUE lowering ↔ optimiseur
 * (miroir const-fold Q4/P2.2) : exactement la sémantique du lowering (`combine`/`Not`),
 * qui est celle des moteurs (JS `+ − * /` ≡ f64.add/sub/mul/div IEEE bit-exacts ; `%` ≡
 * l'import fmod runtime `(x,y)=>x%y` ; cmp na⇒na puis trichotomie réelle ±0 comprise ;
 * not : na⇒na, −0===0 ⇒ not(−0)=1). Rend null quand l'op ne se PLIE PAS : and/or à
 * opérande na (le court-circuit Kleene absorbant est HORS périmètre — conservatif,
 * identique au lowering) et tout op non listé (cross = warmup, jamais plié). */
export function foldPureOp(op: string, a: number, b?: number): number | null {
  switch (op) {
    case '+': return a + (b as number);
    case '-': return a - (b as number);
    case '*': return a * (b as number);
    case '/': return a / (b as number);
    case '%': return a % (b as number); // ≡ det_fmod AS bit-à-bit (P2.1 — matrice 1M + gate I7)
    case '<': case '>': case '<=': case '>=': case '==': case '!=': {
      const y = b as number;
      if (Number.isNaN(a) || Number.isNaN(y)) return NaN;
      const v = op === '<' ? a < y : op === '>' ? a > y : op === '<=' ? a <= y : op === '>=' ? a >= y : op === '==' ? a === y : a !== y;
      return v ? 1 : 0;
    }
    case 'and': case 'or': {
      const y = b as number;
      if (Number.isNaN(a) || Number.isNaN(y)) return null;
      return (op === 'and' ? a !== 0 && y !== 0 : a !== 0 || y !== 0) ? 1 : 0;
    }
    case 'not': return Number.isNaN(a) ? NaN : a === 0 ? 1 : 0;
    default: return null;
  }
}

// ── DCE + plan mémoire : source UNIQUE lowering ↔ optimiseur (§7.1, opt.ts) ──

/** DCE depuis les sinks + renumérotation DENSE et MONOTONE. L'ordre relatif des nœuds
 * survivants est PRÉSERVÉ (invariant load-bearing : l'ordre des nœuds `input` détermine
 * les cells du bloc de params WASM — resolveDag les énumère par id croissant — et l'ordre
 * topologique canonique porte le plan A13). Rend le remap ancien→nouveau (absent = mort). */
export function sweepDag(nodesIn: readonly DagNode[], sinksIn: readonly SinkSpec[]): { nodes: DagNode[]; sinks: SinkSpec[]; remap: Map<number, number> } {
  const live = new Set<number>();
  const visit = (id: number): void => {
    if (live.has(id)) return;
    live.add(id);
    const n = nodesIn[id];
    for (const d of n.deps) visit(d);
    for (const d of n.paramDeps) visit(d);
  };
  for (const k of sinksIn) for (const d of k.deps) visit(d);

  const remap = new Map<number, number>();
  const nodes: DagNode[] = [];
  for (const n of nodesIn) {
    if (!live.has(n.id)) continue;
    const id = nodes.length;
    remap.set(n.id, id);
    nodes.push({
      ...n,
      id,
      deps: n.deps.map((d) => remap.get(d) as number),
      paramDeps: n.paramDeps.map((d) => remap.get(d) as number),
    });
  }
  const sinks = sinksIn.map((k) => ({ ...k, deps: k.deps.map((d) => remap.get(d) as number) }));
  return { nodes, sinks, remap };
}

/** Plan mémoire A13 (minimal-réel) : slots de valeur par-barre assignés par VIVACITÉ sur
 * l'ordre topologique canonique (free-list) → pic-de-vivant ; état par nœud chiffré
 * statiquement ('dyn' si la longueur vient d'un input non-borné). Attend un graphe DÉJÀ
 * balayé/renuméroté (ids denses ≡ index). */
export function planMemory(nodes: readonly DagNode[], sinks: readonly SinkSpec[]): MemPlan {
  const lastUse = nodes.map((n) => n.id);
  for (const n of nodes) for (const d of [...n.deps, ...n.paramDeps]) lastUse[d] = Math.max(lastUse[d], n.id);
  for (const k of sinks) for (const d of k.deps) lastUse[d] = nodes.length; // vivant-en-sortie
  const slotOf: number[] = new Array(nodes.length).fill(-1);
  const free: number[] = [];
  let valueSlots = 0;
  const expiring = new Map<number, number[]>();
  for (const n of nodes) {
    slotOf[n.id] = free.length ? (free.pop() as number) : valueSlots++;
    const exp = lastUse[n.id];
    if (exp < nodes.length) {
      const arr = expiring.get(exp) ?? [];
      arr.push(slotOf[n.id]);
      expiring.set(exp, arr);
    }
    const dying = expiring.get(n.id);
    if (dying) { free.push(...dying); expiring.delete(n.id); }
  }
  const statePerNode: Array<{ id: number; cells: number | 'dyn' }> = [];
  let stateCells = 0;
  for (const n of nodes) {
    let len: number | null = null;
    if (n.o.op === 'kernel' || n.o.op === 'gkernel') {
      // TOUJOURS lire le tableau REMAPPÉ (post-DCE) — lire un tableau pré-sweep avec un id
      // remappé alloue les cells d'un nœud ÉTRANGER (finding pass-2, sous-allocation)
      const p0o = n.paramDeps.length ? nodes[n.paramDeps[0]].o : null;
      const p0 = p0o && p0o.op === 'const' ? p0o.v : null;
      const hi = p0o && p0o.op === 'input' ? (p0o.hi !== undefined ? Math.max(p0o.hi, p0o.def) : null) : null; // belt : jamais sous le défaut
      len = p0 ?? hi;
    }
    const cells = stateCellsOf(n.o, len);
    if (cells !== 0) {
      statePerNode.push({ id: n.id, cells });
      if (cells !== 'dyn') stateCells += cells;
    }
  }
  return { valueSlots, slotOf, stateCells, statePerNode };
}

/** Vérificateur STATIQUE du plan A13 (I-M3-1, design optimiseur §9.4) : simule l'ordre
 * d'émission (l'ordre des nodes) et vérifie que chaque lecture — deps ET paramDeps (la
 * convention du plan étend la vivacité des params jusqu'à leur kernel) — trouve son
 * écrivain ENCORE propriétaire du slot, sinks compris (vivant-en-sortie). O(arêtes).
 * Défense en profondeur : l'émetteur WASM refuse d'émettre sur un plan violé — le gate
 * I7 attraperait la divergence de valeurs après coup, ICI elle est nommée avant. */
export function verifyA13Plan(nodes: readonly DagNode[], sinks: readonly SinkSpec[], plan: MemPlan): { ok: true } | { ok: false; error: string } {
  const { slotOf, valueSlots } = plan;
  if (slotOf.length !== nodes.length) return { ok: false, error: `plan A13 : slotOf ${slotOf.length} ≠ nodes ${nodes.length}` };
  const owner = new Int32Array(Math.max(1, valueSlots)).fill(-1);
  for (const n of nodes) {
    const s = slotOf[n.id];
    if (!(Number.isInteger(s) && s >= 0 && s < valueSlots)) return { ok: false, error: `plan A13 : slot ${s} hors [0,${valueSlots}) au nœud #${n.id}` };
    for (const d of [...n.deps, ...n.paramDeps]) {
      if (owner[slotOf[d]] !== d) return { ok: false, error: `plan A13 violé : le nœud #${n.id} lit #${d}, le slot ${slotOf[d]} appartient à #${owner[slotOf[d]]}` };
    }
    owner[s] = n.id;
  }
  for (const k of sinks) {
    for (const d of k.deps) {
      if (owner[slotOf[d]] !== d) return { ok: false, error: `plan A13 violé : le sink « ${k.label ?? '?'} » lit #${d}, le slot ${slotOf[d]} appartient à #${owner[slotOf[d]]}` };
    }
  }
  return { ok: true };
}

// ── catalogue de la tranche ─────────────────────────────────────────────────

export const SOURCES: ReadonlySet<string> = new Set(['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume', 'time']); // R7-Z7 : exporté — opEnumErrorOf valide src.name (un name forgé routait ohlc4 en batch/live)

// ── @clock : token → secondes, MIROIR EXACT de asset-series.ts::stepSec (TF_TOKEN_RE +
//    unités w/d/m/h[mm]) — la grille du langage EST la grille native (I6). 0 = malformé. ──
const TF_TOKEN_RE = /^(\d+)(w|d|m|h(?:(\d{2}))?)$/;
export function clockStepSec(tok: string): number {
  const m = TF_TOKEN_RE.exec(tok);
  if (!m) return 0;
  const n = +m[1], unit = m[2][0], mm = m[3] != null ? +m[3] : 0;
  if (unit === 'w') return n * 604800;
  if (unit === 'd') return n * 86400;
  if (unit === 'm') return n * 60;
  return n * 3600 + mm * 60; // heures, optionnellement + minutes 2-chiffres (1h30)
}
/** début d'unité pour un temps t (sec) — MIROIR EXACT de asset-series.ts::bucketStartSec :
 * intraday/1d = aligné epoch UTC ; multi-JOURS entiers (2d/3d/1w) = ancré LUNDI (1970-01-05
 * = jour 4). Partagé par les 3 moteurs (l'interp l'appelle ; le wasm émet les MÊMES ops f64). */
export function clockBucketStart(t: number, step: number, mon: boolean): number {
  if (mon) { const di = Math.floor(t / 86400), f = step / 86400; return (Math.floor((di - 4) / f) * f + 4) * 86400; }
  return Math.floor(t / step) * step;
}

interface KernelSpec {
  /** positions d'arguments SÉRIE (le reste = params scalaires-par-run). */
  series: number[];
  minArgs: number;
  maxArgs: number;
  fields: string[] | null; // sorties record
  /** index de paramDeps EXEMPTS du check entier (multiplicateurs — bollinger mult=2.5). */
  freeParams?: number[];
  /** cells d'état PERSISTÉ par instance (slots 8 octets), fonction du 1er param (longueur).
   * Décision Q1 (étape 5) : le plan A13 EST l'allocation (`Memory min=max` du module WASM) ⇒
   * ces comptes = les cellules RÉELLEMENT persistées entre deux barres par la forme stepper
   * canonique (interp-live ≡ WASM), positions de rings dérivées du compteur de barre exclues :
   *   ema/smma  carry + run + sum                             = 3
   *   sma/sum ring n + S + finite + anchored                  = n+3
   *   stdev  ring n + c + S + Q + finite + anchored           = n+5
   *   rsi    ring n + run + prev + seeded + avgGain + avgLoss
   *          + pushCount (pos du ring de variations)          = n+6
   *   wma/change/cci  ring n                                  = n
   *   highest/lowest  déque monotone (valeurs w + index w)
   *          + tête + queue + naUntil, fenêtre w = n          = 2n+3
   *   aroonup/aroondown  idem, fenêtre w = n+1                = 2n+5
   *   cum    acc                                              = 1
   *   macd   3 EMA composées (3×3)                            = 9
   *   bollinger  FUSIONNÉ : ring n + S (sum plain) + c + Sd
   *          + Q (shift-origin) + fin + anch                  = n+6 */
  state: (n: number | null) => number;
}

export const KERNELS: Record<string, KernelSpec> = {
  ema: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: () => 3 },
  smma: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: () => 3 }, // Wilder/RMA — même forme d'état que l'ema (carry+run+sum)
  sma: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n === null ? NaN : n + 3) },
  wma: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n ?? NaN) },
  cci: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n ?? NaN) }, // ring de période (mean + MAD par rescan)
  rsi: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n === null ? NaN : n + 6) },
  stdev: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n === null ? NaN : n + 5) },
  sum: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n === null ? NaN : n + 3) },
  change: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n ?? NaN) },
  // highest/lowest : DÉQUE MONOTONE O(1) amorti (tranche déque — DESIGN-flux-kernels-neuf §1,
  // byte-id au scan : comparaisons pures). Cells : déque valeurs w + déque index w + tête +
  // queue + naUntil (compteurs monotones, positions dérivées mod w), fenêtre w = n ⇒ 2n+3.
  highest: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n === null ? NaN : 2 * n + 3) },
  // aroonup/aroondown : kernels INTERNES (aucune sig infer — seuls les lowerings du builtin
  // `aroon` les émettent, patron highest/lowest : un codegen partagé codegen aroon, flag hi/lo).
  // Déque monotone sur la fenêtre canon [i−period .. i] (w = period+1) ⇒ 2(n+1)+3 = 2n+5.
  aroonup: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n === null ? NaN : 2 * n + 5) },
  aroondown: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n === null ? NaN : 2 * n + 5) },
  // kdjs : lissage KDJ y = (1−1/p)·y₁ + (1/p)·x, seed 50 (émis dès la 1ʳᵉ barre valide — jamais
  // de warm-up), carry conservé sur trou. Cells : y + flag d'init lazy (mémoire wasm zéro-init).
  kdjs: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: () => 2 },
  // supertrend : PREMIER kernel MULTI-SÉRIES (E1, DESIGN-flux-kernels-neuf §3) — 3 entrées
  // (up, dn, close), zéro paramDep (période/mult vivent dans la COMPO amont). Kernel-RECORD
  // {st, dir} (patron macd/bollinger). Machine à état O(1) : lastSt, lastDir, seeded.
  // JAMAIS appelable par nom (le builtin superTrend() compose ; corpus via template dédié).
  supertrend: { series: [0, 1, 2], minArgs: 3, maxArgs: 3, fields: ['st', 'dir'], state: () => 3 },
  // psar : machine à état SAR de Wilder (E1 : 2 séries high, low) + 3 paramDeps SCALAIRES
  // (start, inc, max — freeParams : fractionnaires, jamais length-checkés, jamais dans maxLen).
  // Cells : sar, ep, af, dir (0 = non-seedé — mémoire wasm zéro-init), h₁, l₁, h₂, l₂
  // (sentinelle NaN tant que la 2ᵉ barre précédente n'existe pas — le clamp i−2 du natif
  // `if (i >= 2)` ne s'active qu'à la 2ᵉ barre post-seed). JAMAIS appelable par nom (le builtin
  // parabolicSar() compose ; corpus cost/scheduler via templates dédiés, patron supertrend).
  psar: { series: [0, 1], minArgs: 5, maxArgs: 5, fields: null, freeParams: [0, 1, 2], state: () => 8 },
  // alma / hammingMa : famille fenêtre-de-poids (E2, DESIGN-flux-kernels-neuf §5) — UN codegen
  // $step partagé (codegen winw : dot chronologique / wSum, na full-window ≡ natif), les POIDS posés
  // par reset() (E2 : boucle miroir de kernel-weights.ts via les imports det_exp/det_cos —
  // mêmes fns que la TS partagée, scalaire ≡ batch prouvé). paramDeps alma = [période LN,
  // offset K(NUM) FREE, sigma K(NUM) FREE] ; ids = NOMS BUILTINS (constructibles par la
  // grammaire — corpus cost/MW — via le lowering dédié qui pose les défauts 9/0.85/6 et 20).
  // Cells : ring n (cursorless i mod p) + poids n + wSum ⇒ 2n+1.
  alma: { series: [0], minArgs: 2, maxArgs: 4, fields: null, freeParams: [1, 2], state: (n) => (n === null ? NaN : 2 * n + 1) },
  hammingMa: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n === null ? NaN : 2 * n + 1) },
  // mcginleyDynamic : récurrence à FEEDBACK dans le dénominateur (irréductible en compo) —
  // y = y₁ + (x−y₁)/max(n·((x/y₁)²)², 1e-15). Seed = SMA des n premières finies CONSÉCUTIVES
  // (patron ema — le natif sma[p−1] littéral est mort-à-jamais sur préfixe sale : classe).
  // Gates natifs : !(x>0) → carry+na (≤0 = trou ; +Inf PASSE puis meurt à la garde candidate
  // — même chemin que le natif, PAS de divergence ±Inf ici) ; candidate non-fini OU ≤0 →
  // carry+na. (x/y₁)⁴ = sq∘sq (design §7 : multiplications pures — le natif appelle detPow,
  // écart ~ULP f64 sous la tolérance f32). Cells : y + run + sum (patron ema) = 3.
  mcginleyDynamic: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: () => 3 },
  // stderr : erreur-type de la régression OLS sur la fenêtre p (stdErrorBands §11) — DEUX
  // passes par fenêtre : scan 1 chronologique sy=Σx, sxy=Σj·x (≡ rollingPosWeighted natif,
  // byte-id au cumul naïf) → sl/ic (forme moments du natif pour la DROITE) ; scan 2 = SSE
  // par RÉSIDUS DIRECTS (jamais Σx²−… : cancellation catastrophique proscrite) ; SE =
  // √(sse/(p−2)). Garde native |d|<1e-10 MIRROR (morte : d entier ≥ 1 dès p≥2). Fenêtre
  // trouée (non-fini, ±Inf=trou classe flux — le natif propagerait Inf) → na full-window.
  // PUBLIC (chemin générique, période requise). Ring p cursorless ⇒ state(n) = n.
  stderr: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n ?? NaN) },
  // kvf : Volume Force de Klinger (§10) — E1 3-séries (hlcSum, dm, volume). Machine à état :
  // graine à la 1ʳᵉ barre (hlcSum, dm) FINIS [≈ h/l/c finis — plus strict d'un cheveu : une
  // somme/différence débordant en ±Inf à ~6e307 gate aussi, hors-marché — revue G] : cm=dm,
  // prevDm=dm, trend=1,
  // ÉMET 0 (le natif vf[j]=0 zéro-init) ; barres pré-graine et trouées → ÉMET 0 (état intact —
  // jamais na !) ; sinon trend = hlc>prevHlc ? 1 : −1 ; cm = trend===prevTrend ? cm+dm :
  // prevDm+dm ; temp = cm===0 ? 2 : |2·(dm/cm−1)| ; vf = ((vol·temp)·trend)·100 (vol NaN →
  // vf NaN STOCKÉ, l'état avance — mirror). Cells : prevHlc@0, cm@8, prevDm@16, trend@24
  // (0 = non-seedé, zéro-init). JAMAIS appelable par nom (templates corpus, patron supertrend).
  kvf: { series: [0, 1, 2], minArgs: 3, maxArgs: 3, fields: null, state: () => 4 },
  // streak : run-length SIGNÉ des hausses/baisses consécutives (connorsRsi §9) — mirror
  // LITTÉRAL du natif : x>prev → run₁>0?run₁+1:1 ; x<prev → run₁<0?run₁−1:−1 ; SINON 0
  // (égalité, NaN-compare-false, bar0). ÉMET TOUJOURS (jamais na — le natif pose 0 sur trou,
  // streak[0]=0). prev ← x TOUJOURS (même na). Cells : prev@0 (CANON-init au reset — la
  // zéro-init donnerait « x>0 » à bar0 ⇒ streak=1 ≠ natif 0, leçon mcginley) + run@8.
  streak: { series: [0], minArgs: 1, maxArgs: 1, fields: null, state: () => 2 },
  // percentrank : % STRICT des valeurs FINIES de la fenêtre des p barres PRÉCÉDENTES
  // (EXCLUT la courante — ring lu AVANT push, patron change) < x courant ; sortie
  // (cnt/p)·100. Warm-up générique i ≥ p ; x na → na (politique flux — co-gated par les
  // rsi du shell connors, parité native préservée). Ring p cursorless ⇒ state(n) = n.
  percentrank: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n ?? NaN) },
  // fisherv : pré-lissage Ehlers (fisher §8) — v = 0.33·x + 0.67·v₁, CLAMP asymétrique DANS le
  // feedback (seuil ±0.99 → valeur ±0.999, le v₁ suivant voit le clampé). Carry initial 0 ≡
  // natif (value1=0 dès le départ, AUCUN seed) ⇒ zéro-init wasm GRATUIT (pas d'initCell).
  // Gate : x na → carry conservé + na (natif : continue, « pas d'empoisonnement IIR »).
  fisherv: { series: [0], minArgs: 1, maxArgs: 1, fields: null, state: () => 1 },
  // iirhalf : y = 0.5·x + 0.5·y₁ (le lissage FINAL du fisher — PAS un ema(3) : le natif part
  // de prevFish=0, l'ema seed SMA ; PAS un kdjs : seed 50). Carry 0 zéro-init gratuit.
  iirhalf: { series: [0], minArgs: 1, maxArgs: 1, fields: null, state: () => 1 },
  // emadaptive : lissage à α PAR-BARRE (E1 2-séries : x, alpha — kernel PUBLIC réutilisable,
  // consommé par kama §6). Seed au premier x FINI (alpha IGNORÉ au seed — le shell kama masque
  // x pour caler le seed sur la barre p−1 native) ; seedé : x na OU alpha na → carry + na ;
  // sinon y = y₁ + α·(x−y₁). Cells : y + flag seeded (mémoire wasm zéro-init).
  emadaptive: { series: [0, 1], minArgs: 2, maxArgs: 2, fields: null, state: () => 2 },
  lowest: { series: [0], minArgs: 2, maxArgs: 2, fields: null, state: (n) => (n === null ? NaN : 2 * n + 3) }, // déque monotone ≡ highest

  cum: { series: [0], minArgs: 1, maxArgs: 1, fields: null, state: () => 1 },
  macd: { series: [0], minArgs: 1, maxArgs: 4, fields: ['macd', 'signal', 'hist'], state: () => 9 },
  bollinger: { series: [0], minArgs: 2, maxArgs: 3, fields: ['upper', 'middle', 'lower'], freeParams: [1], state: (n) => (n === null ? NaN : n + 6) }, // kernel FUSIONNÉ (O3) — cf. doc du bloc
};

/** ids du registre des kernels (M3a : le test de totalité du modèle de coût vérifie la
 * synchronisation registre ↔ KERNEL_COST dans les DEUX sens). */
export const KERNEL_IDS: readonly string[] = Object.keys(KERNELS);
/** noms de CHAMPS de records du catalogue (macd/signal/hist, upper/middle/lower…) — dérivés
 * de KERNELS (même patron anti-drift que KERNEL_LEN_SLOTS). Consommé par le LINT de labels
 * des packs fermés (writer) : un alias/titre authoré qui répète un nom de catalogue re-fuit
 * la structure que labelPolicy 'neutral' vient de cacher. */
export const KERNEL_FIELD_NAMES: readonly string[] = [...new Set(Object.values(KERNELS).flatMap((s) => s.fields ?? []))].sort();
/** Cellules d'état persisté d'un nœud (slots f64) pour une longueur RÉSOLUE — la source
 * UNIQUE partagée par le plan A13 (memPlan) et la carte d'allocation du backend WASM
 * (étape 5) : plan et allocation ne peuvent pas dériver. `len` = longueur résolue du
 * 1er param pour les kernels (null ⇒ 'dyn', résolu à l'instanciation §3.2.7). */
export function stateCellsOf(o: DagOp, len: number | null): number | 'dyn' {
  if (o.op === 'delay') return o.n + 1; // ring n+1 (contrat [Delay] étape-1)
  if (o.op === 'cross') return 2; // paire précédente
  if (o.op === 'kernel') {
    // revue-gate #17 F4 : lookup OWN-KEY — un id hérité (constructor/toString) résolvait via
    // le prototype et `.state is not a function` FUYAIT de mergeDags au lieu d'un rejet
    // propre. TOTAL : l'id forgé est rejeté par opEnumErrorOf sur toutes les voies validées ;
    // ici = 0 cellule (inerte, jamais atteint en légal).
    if (!Object.hasOwn(KERNELS, o.id)) return 0;
    const v = KERNELS[o.id].state(len);
    return Number.isNaN(v) ? 'dyn' : Math.ceil(v); // un compte de cells est ENTIER (hi fractionnaire arrondi sup)
  }
  // ── @clock : les variantes gated = l'état du kernel/ring + j (compteur d'unités) + held
  //    (valeur tenue entre commits ; +2 helds de champs pour un kernel-record) ──
  if (o.op === 'clkgate') return 1; // prev bucket-start
  if (o.op === 'clkagg') return 3; // cur + out + opened
  if (o.op === 'clkaggfm') return 3; // #8.3b : même machine (cur + out + opened), émission = cur
  if (o.op === 'gdelay') return o.n + 3; // ring n+1 + j + held
  if (o.op === 'gcross') return 3; // paire prev + held (pas de j : warm-up = paire na)
  if (o.op === 'gkernel') {
    if (!Object.hasOwn(KERNELS, o.id)) return 0; // revue-gate #17 F4 : miroir de la jambe kernel
    const v = KERNELS[o.id].state(len);
    if (Number.isNaN(v)) return 'dyn';
    return Math.ceil(v) + 2 + (KERNELS[o.id].fields ? 2 : 0); // + j + held (+ e1/e2 record)
  }
  if (o.op === 'scan') return o.fields?.length ?? 1; // une cellule d'état par champ
  if (o.op === 'gscan') return (o.fields?.length ?? 1) + 1; // + j (compteur d'unités — l'état EST la valeur tenue)
  return 0;
}

/** P2.5 — slots de LONGUEUR par kernel : indices de paramDeps qui dimensionnent fenêtre/état.
 * DÉRIVÉ de KERNELS (revue P3-A F2 : la table recensée-main était une SECONDE vérité sans
 * filet anti-drift — le mutant « stderr retiré » survivait) : la source unique est
 * `freeParams` (slots EXEMPTS du check entier), exactement la vérité que call() applique
 * déjà aux longueurs CONST (`isLen`) — slots de longueur = [0, maxArgs−séries) ∖ freeParams.
 * Les slots VALEUR (bollinger.mult, alma.offset/sigma, psar.start/inc/max) sont freeParams
 * ⇒ jamais ici ; kernels sans param (cum, supertrend, emadaptive, fisherv, iirhalf, streak,
 * kvf) : aucune entrée. Le CONTENU dérivé (macd [0,1,2] + 20 kernels [0]) est ÉPINGLÉ par
 * test (wasm-runtime P2.5) : éditer freeParams devient un rouge conscient, plus une dérive. */
export const KERNEL_LEN_SLOTS: ReadonlyMap<string, readonly number[]> = new Map(
  Object.entries(KERNELS).flatMap(([id, spec]) => {
    const free = spec.freeParams ?? [];
    const slots = Array.from({ length: spec.maxArgs - spec.series.length }, (_, i) => i).filter((i) => !free.includes(i));
    return slots.length ? ([[id, slots as readonly number[]]] as const) : [];
  })
);

/** P2.5 — ids des nœuds input alimentant AU MOINS un slot de longueur : sans `hi` déclaré
 * ils reçoivent la borne implicite `implicitLenHi(def)` (limits.ts) et se comportent ensuite
 * comme bornés-déclarés. Consommé par les TROIS moteurs (interp, interp-live, resolveDag
 * const+runtime) ET l'UI (indicator.ts) — un seul point de vérité, lockstep par construction.
 * (Les paramDeps sont const|input par la tranche — le lien knob→longueur est DIRECT.) */
export function lengthInputIds(dag: Dag): Set<number> {
  const ids = new Set<number>();
  for (const n of dag.nodes) {
    if (n.o.op !== 'kernel' && n.o.op !== 'gkernel') continue;
    const slots = KERNEL_LEN_SLOTS.get(n.o.id);
    if (!slots) continue;
    for (const i of slots) {
      const dep = n.paramDeps[i];
      // revue-gate #17 F2 : dérefs GARDÉS — un paramDep forgé hors-bornes (9999/−3) faisait
      // jeter les DEUX moteurs (makeLive appelle cette fonction AVANT sa ceinture). TOTAL,
      // jamais un throw ; la ceinture topo des moteurs rejette la forge en propre.
      if (dep !== undefined && dag.nodes[dep]?.o?.op === 'input') ids.add(dep);
    }
  }
  return ids;
}

/** T2 : clés d'actifs requises par un dag (sources `asset:KEY:field`) — triées, uniques.
 * Consommée par l'hôte (fetch + asofAlign) et par la gate (fabrication du corpus). */
export function requiredAssets(dag: Dag): string[] {
  const keys = new Set<string>();
  for (const n of dag.nodes) {
    if (n.o.op === 'src' && n.o.name.startsWith('asset:')) {
      keys.add(n.o.name.slice(6, n.o.name.lastIndexOf(':')));
    }
  }
  return [...keys].sort();
}

/** scalaires déterministes par-barre (fn → arité) ; transcendantaux → det-math (étape 3).
 * Miroir EXACT de la surface exécutable (interp MATH1∪MATH2) — pas de `sign` : la stdlib
 * gelée ne l'a pas, l'inférence le rejette en amont ([ErrUnbound]), une entrée ici serait
 * morte (purge étape-5 ; les moteurs gardent leur rejet « non routé » en défense). */
/** Les namespaces qui CÈDENT leur nom à une liaison utilisateur (S2 R2-F6 pour les ctors
 * capitalisés, S3.4 R1-F9 pour `tree`, #14b H-b pour `color`) — les minuscules historiques
 * (math/vec/stat/fmt/time/decimal) gardent leur précédence INCONDITIONNELLE. Source unique
 * du prédicat `nsReceiverName` ; miroir infer : les gardes de `nsReceiverLive`. */
const SHADOWABLE_NS = new Set(['Map', 'Set', 'Tree', 'Deque', 'tree', 'color']);

/** les builders d'ops COULEUR partagés (colorOps) tels que les voient les blends H-b. */
interface ColorBlendOps {
  K: (v: number) => number;
  B: (o: '+' | '-' | '*' | '/' | '%', x: number, y: number) => number;
  C: (o: '<' | '>' | '<=', x: number, y: number) => number;
  S: (c: number, t: number, f: number) => number;
}
/** #14b H-b : les blends séparables côté SOUS-GRAPHE — MIROIR de `BLENDS` (color-value.ts),
 * clés = les membres `color.*` qui composent. `over` = le blend `normal` (B(Cb,Cs) = Cs), ce
 * qui fait retomber la loi W3C EXACTEMENT sur le source-over de Porter-Duff. Une entrée ici
 * SANS son jumeau TS (ou l'inverse) casserait le const-fold ≡ dynamique : les deux tables
 * sont appariées par test. */
/** projection TEST-ONLY des membres `color.*` qui COMPOSENT (même vocation que
 * MATH_FN_NAMES / BUILTIN_PARAM_SPECS) : le filet d'appariement des quatre miroirs du lot
 * H-b — sigs infer ⇄ jumeaux TS ⇄ blends du sous-graphe ⇄ fiches de doc — lit CETTE table.
 * Un membre ajouté d'un seul côté est une `unsup` au lowering ou une fiche manquante ; c'est
 * exactement la dérive de miroir qui a déjà mordu deux fois ce dépôt. */
export const DAG_BLEND_NAMES: readonly string[] = ['over', 'multiply', 'screen', 'overlay'];

const DAG_BLENDS: Record<string, (ops: ColorBlendOps, cb: number, cs: number) => number> = {
  over: (_ops, _cb, cs) => cs,
  multiply: (o, cb, cs) => o.B('*', cb, cs),
  screen: (o, cb, cs) => o.B('-', o.B('+', cb, cs), o.B('*', cb, cs)), // (cb + cs) − cb·cs
  // overlay(Cb,Cs) = hardLight(Cs,Cb) : c'est le FOND qui choisit la branche. Mêmes
  // associativités que le jumeau TS — ((2·cb)·cs) et 1 − ((2·(1−cb))·(1−cs)).
  overlay: (o, cb, cs) => o.S(o.C('<=', cb, o.K(0.5)),
    o.B('*', o.B('*', o.K(2), cb), cs),
    o.B('-', o.K(1), o.B('*', o.B('*', o.K(2), o.B('-', o.K(1), cb)), o.B('-', o.K(1), cs)))),
};

const MATH_FNS: Record<string, number> = {
  abs: 1, floor: 1, ceil: 1, round: 1, sqrt: 1,
  log: 1, exp: 1, sin: 1, cos: 1, tan: 1, atan: 1,
  atan2: 2, pow: 2, min: 2, max: 2,
};
// T2 (conformité item 1) : PRÉLUDE PLAT — les 15 scalaires math sont admis NUS (miroir du
// fallback infer : même route MATH_FNS, mêmes nœuds ⇒ CSE bare≡qualifié) ; la précédence
// def-utilisateur D9 (:8581) shadow par NOM avant ce site. clamp reste du catalogue P1.
const TOP_MATH = new Set([...Object.keys(MATH_FNS), 'clamp']); // idents nus admis (P1 + T2)
/** noms du catalogue math (M3a : totalité du modèle de coût, deux sens). */
export const MATH_FN_NAMES: readonly string[] = Object.keys(MATH_FNS);
/** fns math BINAIRES, DÉRIVÉES de MATH_FNS (arité 2) — consommées par dag-validate (arité
 * math exacte par fn). Revue-gate #17 (O4) : dag-validate portait sa propre liste en dur
 * {pow, atan2, min, max} — une SECONDE vérité sans filet (classe KERNEL_LEN_SLOTS, revue
 * P3-A F2) ; dériver de la table d'arité élimine la duplication. Dérive résiduelle
 * fail-safe : une arité fausse ici rougit toute la suite (chaque fn est exercée). */
export const MATH2_FN_NAMES: readonly string[] = Object.keys(MATH_FNS).filter((f) => MATH_FNS[f] === 2);

/** Nom de CIBLE d'un appel nominal — la clé de DISPATCH de call() : Ident → name ;
 * Member → field (math.log ET la forme UFCS close.ema donnent le field) ; null = cible
 * non-nominale (call() la rejette). Le STAMP #7, lui, passe par `opStampOf` : il QUALIFIE
 * les membres de namespace, ce que le dispatch ne doit surtout pas faire. */
function calleeNameOf(callee: Expr): string | null {
  return callee.kind === 'Ident' ? callee.name : callee.kind === 'Member' ? callee.field : null;
}

/** D4 : réseau de tri de BATCHER (odd-even mergesort) — DATA-OBLIVIOUS (une suite fixe de
 * compare-échange, sans contrôle de flux) : LE choix pour un DAG en ligne droite. Généré sur
 * m = 2^⌈log2 n⌉ fils puis ÉLAGUÉ aux comparateurs dont les DEUX indices sont < n — valide
 * (un comparateur touchant un fil de bourrage compare contre +∞ : il n'échange jamais).
 * O(n·log²n) comparateurs (n=8 → 19 ; n=16 → 63 ; n=32 → 191). Déterministe ⇒ I7 gratuit. */
export function batcherPairs(n: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (!Number.isInteger(n) || n < 2) return out;
  let m = 1;
  while (m < n) m *= 2;
  for (let p = 1; p < m; p *= 2) {
    for (let k = p; k >= 1; k = Math.floor(k / 2)) {
      for (let j = k % p; j <= m - 1 - k; j += 2 * k) {
        for (let i = 0; i <= Math.min(k - 1, m - j - k - 1); i++) {
          if (Math.floor((i + j) / (p * 2)) === Math.floor((i + j + k) / (p * 2))) {
            const a = i + j, b = i + j + k;
            if (a < n && b < n) out.push([a, b]);
          }
        }
      }
    }
  }
  return out;
}

/** D4 : étages d'un tri BITONIQUE d'une suite BITONIQUE de longueur K (puissance de 2) —
 * K/2·log₂K comparateurs (le « bitonic merge » classique). Utilisé par le réseau de sélection
 * top-K (la suite issue du min-croisé EST bitonique par construction). */
export function bitonicMergePairs(K: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let step = K >> 1; step >= 1; step >>= 1) {
    for (let i = 0; i < K; i++) {
      if ((i & step) === 0 && i + step < K) out.push([i, i + step]);
    }
  }
  return out;
}

/** D4 : plafond du tri DÉPLIÉ (le réseau vit dans le graphe : n=32 ⇒ 191 comparateurs
 * lexicographiques (clé, slot) ⇒ ~2,3 k nœuds — le budget §3.2.7 (MAX_NODES) tranche
 * au-delà, ce cap donne le message JUSTE. */
export { VEC_SORT_MAX } from './limits.ts'; // b-19 : la constante vit dans limits (l'infer la gate aussi)

/** P1-c c.3 (M6, D-C3-bis) — les ANCRES d'identité de la normalisation comparateur→clé :
 * le prélude charge UNE fois par realm (stdlib-fns), chaque corps est un SINGLETON d'AST —
 * un lam issu de `order.by(p)` porte body === (Arrow de by).rhs, sa capture fnEnv porte p.
 * Lazy (déclenche le chargement du registre au premier tri à comparateur). */
let cmpAnchorCache: {
  ascDef: unknown; descDef: unknown;
  byRhs: unknown; byDescRhs: unknown; thenRhs: unknown; reverseRhs: unknown;
} | null = null;
function cmpAnchors(): NonNullable<typeof cmpAnchorCache> {
  if (cmpAnchorCache === null) {
    const arrowRhs = (q: string): unknown => {
      const b = stdlibBody(q);
      return b !== undefined && b.kind === 'Arrow' ? b.rhs : undefined;
    };
    cmpAnchorCache = {
      ascDef: stdlibLookup('order', 'asc')?.def,
      descDef: stdlibLookup('order', 'desc')?.def,
      byRhs: arrowRhs('order.by'),
      byDescRhs: arrowRhs('order.byDesc'),
      thenRhs: arrowRhs('order.then'),
      reverseRhs: arrowRhs('order.reverse'),
    };
  }
  return cmpAnchorCache;
}

/** D4 : la stdlib `vec.*` câblée au lowering (`map`/`fold` = alias des formes top-level T3). */
/** T6b : préfixe du champ de TAG d'un bundle de variant (`_tag@Phase`) — l'identité du
 * variant est gravée dans le nom du champ (source unique du lowering). */
const TAG_FIELD = '_tag@';

// S1 flux-collections : + occupation (isEmpty/isFull/cap — `count` est routé PAR ARITÉ dans
// call(), jamais listé ici : la forme kernel ta.count(signal, n) garde son message hors-tranche)
const VEC_STD = new Set(['fill', 'range', 'where', 'mask', 'setAt', 'update', 'findIndex', 'sortBy', 'topK', 'isEmpty', 'isFull', 'cap', 'first', 'last', 'push', 'pop', 'slice', 'zip', 'scan',
  'toSet', 'toMap']); // S5.2/S5.3 : conversions §8 (réseaux partagés vecToSetNet / mapFromLanes)
// S2 : verbes routés STRUCTURELLEMENT quand arg0 est un bundle container (les homonymes
// vec — count/isEmpty/isFull/cap/update — retombent sur leurs chemins sinon)
const CONTAINER_VERBS = new Set(['insert', 'get', 'getOr', 'has', 'remove', 'update', 'add', 'count', 'isEmpty', 'isFull', 'cap',
  'minKey', 'maxKey', 'floorKey', 'ceilKey', 'range', 'rangeDesc', 'keys', 'values', 'entries', 'fold', // S2.3
  'map', 'where', 'union', 'intersect', 'diff', 'subset', // S2.4 (map/where dual-home vec)
  'root', 'children', 'parent', 'depth', 'flatten', 'insertChild', 'prune', 'scanUp', 'scanDown', 'scanDownBatch', // S3 Tree
  'pushFront', 'pushBack', 'popFront', 'popBack', 'peekFront', 'peekBack', 'at', // S4 Deque
  'toVec']); // S5.1 : le pivot §4 (4 familles)

// ── lowering ────────────────────────────────────────────────────────────────

/** P1-a fns : la VALEUR-fonction STATIQUE du lowering — le jumeau EXACT du FnVal d'infer.
 * - `def` : réf-de-def (corps CLOS — envs vides à l'apply, miroir du def-inline).
 * - `lam` : lambda/corps-placeholder + TRIPLE de capture {env nœuds, strEnv, fnEnv} —
 *   SNAPSHOT à la création pour une lambda LIABLE (le « dernier bind gagne » du Bind rend
 *   le snapshot obligatoire) ; PAR RÉFÉRENCE pour une lambda INLINE (`inline: true`,
 *   chemin historique des positions HO — appliquée immédiatement, jamais échappée,
 *   nœuds byte-identiques à l'ancien inner=new Map(env)).
 * - `sel` : if-fonction — la condition est un NŒUD (abaissée à la CRÉATION dans l'env de
 *   création : capture-correcte par construction) ; l'apply émet `select(cond, tA, fA)`
 *   (op existant, mode propagate — ZÉRO moteur touché, l'effacement est total). */
type DagFnVal =
  | { fk: 'def'; def: DefStmt }
  | { fk: 'lam'; params: string[]; body: Expr; env: Map<string, number>; strEnv: Map<string, string>; fnEnv: Map<string, DagFnVal>; key: object; inline?: true } // key = identité de FERMETURE (R3 F-4 — l'identité de corps refusait compose(compose(…)))
  | { fk: 'sel'; cond: number; t: DagFnVal; f: DagFnVal };

/** R12 F-1 : le protocole de sonde à QUATRE états — la sonde ne JETTE plus son travail.
 * 'data' NU = « pas une fonction », décidé SANS abaissement utile (feuilles : Ident,
 * formes non-capables, callee-builtin) — la voie données abaisse, comme toujours.
 * `{ data: nœud }` = « pas une fonction », et le CONTENEUR (bloc/let/corps de
 * combinateur) a DÉJÀ tout abaissé pour en décider : le nœud EST l'abaissement de la
 * voie données (mêmes envs, même code, mêmes émissions — l'évaluation est unique par
 * construction) et l'appelant le RÉUTILISE au lieu de ré-abaisser. Sans ce 4e état,
 * chaque bind fn-capable s'abaissait DEUX fois (sonde jetée + voie données) :
 * T(d) = 2·T(d−1) sur les imbrications — R11 l'avait payé par un filtre NÉGATIF de
 * spine (spineSurelyData), mais TOUTE queue « peut-être-fn » (appel de builtin, de
 * def, HOF, curry) y échappait structurellement : le 2^d survivait sur l'idiome
 * dominant (abs(b)…) et, avec un input dans l'imbrication (2^d nœuds RÉELS, jamais
 * hash-consés), DÉGÉNÉRAIT en [ErrTotal] sur un programme de DONNÉES PURES que
 * pré-P1-a exécute (R12 F-1). Le filtre est SUPPRIMÉ (le patron R3 : l'évaluation
 * est l'autorité — on la rend simplement non-jetable) ; un verdict {data} conserve
 * ses émissions (elles SONT la voie données — fini aussi le double-diagnostic du
 * ré-abaissement) et hasLive n'y est PAS restauré (le badge est réel). */
type DagFnRes = DagFnVal | 'data' | { data: number | null } | null;

/** discrimine le 4e état ({data}) des DagFnVal (porteurs de 'fk'). {data: null} =
 * échec DONNÉES (R13 F-2 — les causes ont parlé, le chemin d'échec historique route). */
function isDataNode(r: DagFnRes): r is { data: number | null } {
  return r !== null && typeof r === 'object' && 'data' in r;
}

/** R21 F-1 : la SENTINELLE d'un bind fn-CASSÉ (classification, R20 F-2). Nommée NUE,
 * elle reste une valeur-fn (le rail fn répond : verdict FN, D-A8 tenu) ; APPLIQUÉE,
 * elle est un échec DONNÉES — le résultat d'une APPLICATION n'est pas la fonction
 * (R18 F-2 « le résultat dit le genre ») : les deux portes d'apply la reconnaissent à
 * sa clé PARTAGÉE et rendent {data: na} SANS évaluer le corps (l'ancienne sentinelle
 * ré-évaluait la RHS sous des envs VIDES — toute application re-cassait ⇒ verdict FN
 * forcé : un bloc infer-clean dont le résultat APPLIQUE le bind cassé était REFUSÉ
 * là où pré-R20 il compilait na-avec-causes). Le corps n'est JAMAIS évalué ; la clé
 * partagée ne touche ni occurs ni CSE (jamais poussée sur dagLamStack). */
const BROKEN_FN_SENTINEL_KEY: object = {};
function brokenFnSentinel(value: Expr): DagFnVal {
  return { fk: 'lam', params: [], body: value, env: new Map(), strEnv: new Map(), fnEnv: new Map(), key: BROKEN_FN_SENTINEL_KEY };
}

class Lower {
  private readonly nodes: DagNode[] = [];
  private readonly cse = new Map<string, number>();
  private readonly sinks: SinkSpec[] = [];
  private readonly diagnostics: Diagnostic[] = [];
  private readonly unsupported: Array<{ from: number; to: number; what: string }> = [];
  // P1-c c.2 (M3) : `defs` n'est plus readonly — miroir exact d'infer : l'évaluation d'un
  // corps du PRÉLUDE la bascule sur les SIBLINGS du namespace (portée close, try/finally),
  // celle d'un corps UTILISATEUR sous cadre actif revient à `defsUser` (la map du
  // programme — même objet, peuplé par .set).
  private defs = new Map<string, DefStmt>();
  private readonly defsUser = this.defs;
  private readonly defStack: string[] = [];
  /** #7 : les CallExpr résolus par INLINING de def utilisateur (identité d'objet AST) — le stamp
   * opNames les écarte : le stamp par NOM est refusé à TOUT appel def, y compris un def HOMONYME
   * d'une clé OP_META (def-precedence : `def rsi(…)` existe — c'est CE set qui empêche d'hériter
   * des refLines 30/70 du builtin, pas un postulat de nom inconnu) ; et la racine kernel du CORPS
   * garde la règle 4 (un `def monRsi(x) = rsi(x, 14)` tracé garde 30/70). Témoins :
   * indicator.test #7/E1b + def-precedence.test F. */
  private readonly userCalls = new Set<object>();
  /** #8 : offsets d'affichage PAR CHAMP déclarés par la DÉFINITION d'un builtin record, clé =
   * l'objet CallExpr (même veine que userCalls — jamais au nœud : chikou EST le nœud close).
   * Peuplé par le lowering du call (qui a résolu ses args const, ex. disp) ; lu par le Plot. */
  private readonly callOffsets = new Map<object, Readonly<Record<string, number>>>();
  private presentationStmts = 0;
  /** #8.2 (T7-item8 §6) : ≥1 live() host-symbol ABAISSÉ (base-TF ou clock own-HTF) — flag
   * PROGRAMME publié au DagResult (badge #8.4). Jamais porté par un nœud (hazard CSE :
   * nodeKey exclut la métadonnée — le passthrough live(x) ≡ x est voulu). */
  private hasLive = false;
  /** lowering de scène (T2.b) — LAZY : jamais construit pour un script d'analyse pur. */
  private scene: SceneLowerer | null = null;
  /** unsupported capturés pendant un bind ÉCHOUÉ, réels seulement si le nom est lu ensuite. */
  private readonly failedBinds = new Map<string, Array<{ from: number; to: number; what: string }>>();

  private readonly ann: ReadonlyMap<object, NodeAnnotation>;
  // A14 (units §2/§3) : les folds de conversion EXACTS décidés par l'inférence, clés
  // par-chemin-d'appel — l'abaissement pousse les MÊMES objets CallExpr (measPath) et relit
  // chaque fold via measKeyOf, puis l'émet en nœuds const-arithmétiques ORDINAIRES
  // ((x·n [+a]) / d, ordre fixe, étapes neutres omises — la routine épinglée units.ts) ⇒
  // interpréteur ≡ WASM byte-identique par construction, CSE/const-fold/A13 gratuits.
  private readonly measFolds: ReadonlyMap<string, MeasFoldAnn>;
  private readonly measKeyOf: (path: readonly object[], node: object) => string | null;
  private readonly measPath: object[] = [];
  /** T6b : tables de variants (source unique infer) — un variant RUNTIME est un BUNDLE
   * défonctionnalisé { _tag: index du constructeur, _p0.._p(m−1): charges } ; `match`
   * discrimine par `_tag == k` et lie les charges. */
  private readonly ctors: ReadonlyMap<string, { variant: string; index: number; arity: number; payload?: readonly Kind[] }>;
  private readonly variantSlots: ReadonlyMap<string, number>;
  // N_max dynamique (§3.2.7) : plafond de validation des longueurs/délais const, PAR-CIBLE (défaut navigateur).
  private readonly nMax: number;
  /** @clock : contexte de domaine ACTIF pendant le lowering du receiver d'un `e @ tok` —
   * node() intercepte src/kernel/delay/cross et les réécrit en variantes de domaine
   * (clkagg / gkernel / gdelay / gcross, gate en dep 0). null = chart-domaine. */
  private clockCtx: { gate: number; step: number; mon: boolean; forming: boolean } | null = null;
  /** #8.3b : première interception g* SOUS un clockCtx FORMANT (kernel/delay/cross/scan dans le
   * receiver d'un `@ live(tf(…))`) — le handler @ unsup APRÈS l'abaissement du receiver (borne
   * v1 : agrégats de source seuls ; le steppage SPÉCULATIF d'un op à état sur bucket formant =
   * clone d'état par barre × 3 moteurs, différé). Sauvé/restauré par @ imbriqué comme clockCtx. */
  private formingGstar: { from: number; to: number } | null = null;
  /** nœud → GATE de son domaine (agrégats, gated, compositions dessus) — pilote le wrap
   * agg-last d'un Ident/proj lu sous @ : membre du MÊME domaine = réutilisé tel quel ;
   * autre domaine ou chart = échantillonné (agg-last). Clé par gate : deux clocks du même
   * pas partagent leur gate par CSE, donc leur domaine. */
  private readonly domainNodes = new Map<number, number>();
  /** R12-Z5 : teinte FEEDBACK (state-derived) — germée aux placeholders d'état `sph`,
   * propagée par deps dans node(). Une valeur dérivée de l'ÉTAT est déjà unit-domaine :
   * l'échantillonner (clkagg) fabriquait un op à état DANS le cône ⇒ sur-rejet de
   * programmes valides (`scan(1, (p) -> match (p+0) { z -> z })@`). Sert d'exemption dans
   * sampled() ; auto-scopée (un nœud sph-dérivé ne vit que dans un cône, jamais en capture). */
  private readonly feedbackTaint = new Set<number>();
  /** true pendant la construction de la MACHINERIE de clock (aggs/gate/bar.i) : suspend
   * l'interception de node() (la machinerie est du chart-domaine par construction). */
  private clkBuilding = false;
  /** R11-Z5 : vrai pendant l'abaissement d'un CORPS de scan/stateful — y neutralise
   * `clockNaHold` (la garde warm-up est parasite dans un cône de feedback). */
  private inScanBody = false;
  /** S2.5 : passe-SONDE d'un seed-marqueur (note §7/R2 F1 pt 3) — pendant la sonde, les
   *  diagnostics sont capturés-jetés et failedBinds n'est PAS consommé (pins S0-R3 F2). */
  private inProbe = false;
  /** T5 : identités uniques des placeholders d'état de scan (jamais CSE-fusionnés). */
  private scanSeq = 0;
  /** T9 : environnement de CHAÎNES CONST (nom → littéral) — peuplé par les binds `k = "BTC"`
   * et l'INLINING des defs (un argument String lie son paramètre). Permet à `series(k)` de
   * résoudre une clé STATIQUE à travers un `def` (`def rel(k) = series(k).close / close`),
   * ce qui est le patron d'usage réel. Une clé vraiment RUNTIME reste hors tranche (host P2+). */
  private strEnv: Map<string, string> = new Map();

  /** P1-a fns : environnement de VALEURS-FONCTIONS statiques (nom → DagFnVal) — la
   * généralisation EXACTE du patron strEnv (valeur hors-dataflow, portée save/restore,
   * traverse les defs). Peuplé par les binds `f = (x) -> …` et l'inlining des defs (un
   * argument-fonction lie son paramètre). Le jumeau du Synth.fn d'infer (l'invariant
   * miroir : infer accepte ⟺ le dag abaisse — jamais de divergence accept/unsup). */
  private fnEnv: Map<string, DagFnVal> = new Map();
  /** P1-a fns : pile d'occurs-check des lambdas (identité = l'objet corps) — CEINTURE
   * dag-forcé (l'infer gate la prod) : jamais un débordement de pile sur omega/Y. */
  private readonly dagLamStack: object[] = []; // R3 F-4 : identités de FERMETURE (key), plus jamais le corps

  /** T7a (A11) : valeur EXACTE d'un nœud const portant un décimal — le nœud porte le f64
   * le plus proche (pour l'affichage / le pont `toFloat`), la table porte la vérité
   * point-fixe. Un décimal ne devient JAMAIS une série (A11 : « les 84 kernels restent en
   * f64 ; la série ANALYSE reste f64 ») : il vit à la frontière CONST, et le treillis
   * ([ErrRepr]) interdit tout mélange f64/decimal sans conversion explicite. */
  private readonly decOf = new Map<number, Dec>();
  private decSeq = 0;
  /** vague sans-différé (asymétrie types UFCS, rb-4/rb-5) : les noms de TYPES
   * utilisateur (type/variant/record) — l'infer les consulte dans nsReceiverLive,
   * le dag ne les voyait pas (types inexistants ici) : un `variant Map { … }`
   * ombrait d'un seul côté. Rempli au run() depuis les stmts du programme. */
  private userTypeNames: ReadonlySet<string> = new Set();

  constructor(inf: Pick<InferResult, 'nodes' | 'measFolds' | 'measKeyOf' | 'ctors' | 'variantSlots'>, nMax: number = N_MAX) {
    this.ann = inf.nodes;
    this.measFolds = inf.measFolds;
    this.measKeyOf = inf.measKeyOf;
    this.nMax = nMax;
    this.ctors = inf.ctors;
    this.variantSlots = inf.variantSlots;
  }

  private measFoldAt(node: object): MeasFoldAnn | null {
    if (this.measFolds.size === 0) return null;
    const k = this.measKeyOf(this.measPath, node);
    return k !== null ? this.measFolds.get(k) ?? null : null;
  }

  /** applique le fold épinglé `y = (x·n [+ a]) / d` (units.ts) en nœuds bin const-foldables. */
  private applyMeasFold(x: number, f: Fold | undefined, at: { from: number; to: number }): number {
    if (!f) return x;
    let v = x;
    for (const [o, c] of [['*', f.n], ['+', f.a], ['/', f.d]] as const) {
      if ((o === '*' || o === '/') && c === 1) continue;
      if (o === '+' && c === 0) continue;
      v = this.measIntOp(v, o, c, at);
    }
    return v;
  }

  /** un étage de fold (op à constante entière), const-foldé quand l'opérande l'est. */
  private measIntOp(x: number, o: '+' | '*' | '/', c: number, at: { from: number; to: number }): number {
    const a = this.constOf(x);
    return a !== null
      ? this.cst(foldPureOp(o, a, c) as number, at)
      : this.node({ op: 'bin', o }, [x, this.cst(c, at)], at, 'propagate');
  }

  private err(code: string, at: { from: number; to: number }, message: string): void {
    this.diagnostics.push({ code, severity: 'error', message: `[${code}] ${message}`, from: at.from, to: at.to });
  }

  /** S2 flux-collections (note §8 — infra NOMMÉE) : canal WARNING du Lower, jumeau d'err —
   *  pousse severity 'warning' dans le MÊME tableau (l'éditeur rend déjà les warnings
   *  d'infer par ce tuyau). Consommé par [WarnFloatKey]/[WarnNaUpdate] (provenance et sonde
   *  = des faits de LOWERING, invisibles à l'infer). */
  private warn(code: string, at: { from: number; to: number }, message: string): void {
    const msg = `[${code}] ${message}`;
    // IDEMPOTENT (revue S2 R2) : le pré-dispatch container abaisse arg0 puis retombe sur
    // les chemins existants qui le RE-abaissent — les nœuds sont CSE-dédupliqués, les
    // warnings doivent l'être aussi (même code + même span + même texte = même info).
    if (this.diagnostics.some((d) => d.severity === 'warning' && d.code === code && d.from === at.from && d.to === at.to && d.message === msg)) return;
    this.diagnostics.push({ code, severity: 'warning', message: msg, from: at.from, to: at.to });
  }

  private unsup(at: { from: number; to: number }, what: string): null {
    this.unsupported.push({ from: at.from, to: at.to, what });
    return null;
  }

  private node(o: DagOp, deps: number[], at: { from: number; to: number }, naClass: NaClass, paramDeps: number[] = [], kind?: Kind): number {
    // ── @clock : INTERCEPTION de domaine — sous un `e @ tok`, les sources deviennent les
    //    agrégats d'unité (clkagg) et les ops à ÉTAT steppent par unité (g*, gate en dep 0).
    //    Les ops PURES passent telles quelles (elles recomposent la valeur tenue). Couvre
    //    TOUTES les compositions builtins (atr/donchian/dm… créent leurs src/delay ici). ──
    const ctx = this.clockCtx;
    if (ctx !== null && !this.clkBuilding) {
      if (o.op === 'src') return this.clockSrc(o.name, at, ctx);
      // #8.3b borne v1 : un op à ÉTAT sous un bucket FORMANT exigerait le steppage spéculatif —
      // enregistré AVANT la réécriture g* (couvre création ET hit CSE), le handler @ unsup net
      if (ctx.forming && this.formingGstar === null && (o.op === 'kernel' || o.op === 'delay' || o.op === 'cross' || o.op === 'scan')) {
        this.formingGstar = { from: at.from, to: at.to };
      }
      if (o.op === 'kernel') { o = { op: 'gkernel', id: o.id, field: o.field }; deps = [ctx.gate, ...deps]; naClass = 'warmup'; }
      else if (o.op === 'delay') { o = { op: 'gdelay', n: o.n }; deps = [ctx.gate, ...deps]; naClass = 'warmup'; }
      else if (o.op === 'cross') { o = { op: 'gcross', o: o.o }; deps = [ctx.gate, ...deps]; naClass = 'warmup'; }
      else if (o.op === 'scan') { o = { op: 'gscan', fields: o.fields, body: o.body }; deps = [ctx.gate, ...deps]; naClass = 'warmup'; } // T5 : le scan steppe par UNITÉ close
    }
    // `input` porte une IDENTITÉ cachée (le réglage UI de l'occurrence) : sa valeur n'est
    // PAS fonction du programme seul ⇒ JAMAIS hash-consé (deux input(14) = deux réglages).
    const cseable = o.op !== 'input';
    const key = nodeKey(o, deps, paramDeps); // clé bit-exacte partagée (source unique)
    // propagation de la teinte de domaine (wrap agg-last des Idents/projs) : gated/agg par
    // nature, sinon héritée des deps — appliquée aussi au hit CSE (mêmes deps ⇒ même teinte)
    const mark = (id: number): number => {
      if (ctx !== null && (o.op === 'gkernel' || o.op === 'gdelay' || o.op === 'gcross' || o.op === 'gscan' || o.op === 'clkagg' || o.op === 'clkaggfm' || deps.some((d) => this.domainNodes.get(d) === ctx.gate))) {
        this.domainNodes.set(id, ctx.gate);
      }
      return id;
    };
    if (cseable) {
      const hit = this.cse.get(key);
      if (hit !== undefined) return mark(hit);
    }
    // plafond de CONSTRUCTION (§3.2.7) : l'inlining exponentiel ne doit jamais OOM le
    // compilateur — le filet RangeError de run() convertit en [ErrTotal] net (pass-5)
    if (this.nodes.length >= MAX_NODES * 64) throw new RangeError('budget de construction (§3.2.7)');
    const id = this.nodes.length;
    this.nodes.push({ id, o, deps, paramDeps, naClass, kind, from: at.from, to: at.to });
    if (cseable) this.cse.set(key, id);
    // R12-Z5 : teinte feedback à la CRÉATION (fonction des deps, qui sont dans la clé CSE ⇒
    // déterministe — un hit CSE porte déjà sa teinte ; sph a un `u` unique par scan ⇒ jamais
    // de collision cross-scan).
    if (o.op === 'sph' || deps.some((d) => this.feedbackTaint.has(d))) this.feedbackTaint.add(id);
    return mark(id);
  }

  /** @clock : SOURCE de domaine — l'agrégat causal de l'unité CLÔTURÉE, tenu entre commits
   * (o=first, h=max, l=min, c=last, v=sum : la loi d'aggregateToSeries, littérale ; hl2/hlc3/
   * ohlc4 recomposés des agrégats comme buildCols sur la série agrégée ; time = début d'unité
   * (grille) ; bar.i = ordinal d'unité clôturée). Construit sous clkBuilding (la machinerie
   * n'est pas ré-interceptée) ; les résultats sont teintés domaine. */
  private clockSrc(name: string, at: { from: number; to: number }, ctx: { gate: number; step: number; mon: boolean; forming: boolean }): number {
    const prev = this.clkBuilding;
    this.clkBuilding = true;
    try {
      // #8.3b : sous un `@ live(tf(…))` les agrégats révèlent le bucket EN FORMATION (clkaggfm,
      // cur post-fold — CSE-distinct du jumeau closed par l'op même) ; fermé sinon, byte-au-même
      const aggOp = (f: 'first' | 'max' | 'min' | 'last' | 'sum'): DagOp => (ctx.forming ? { op: 'clkaggfm', f } : { op: 'clkagg', f });
      const agg = (f: 'first' | 'max' | 'min' | 'last' | 'sum', srcName: string): number => {
        const s = this.node({ op: 'src', name: srcName }, [], at, 'source');
        const a = this.node(aggOp(f), [ctx.gate, s], at, 'warmup');
        this.domainNodes.set(a, ctx.gate);
        return a;
      };
      const bin = (o: '+' | '-' | '*' | '/', l: number, r: number): number => {
        const b = this.node({ op: 'bin', o }, [l, r], at, 'propagate');
        this.domainNodes.set(b, ctx.gate);
        return b;
      };
      // sources d'ACTIF sous @ : mêmes folds que les primaires, par suffixe de champ
      // (time étranger = agg-last : le dernier temps aligné de l'unité close)
      if (name.startsWith('asset:')) {
        const field = name.slice(name.lastIndexOf(':') + 1);
        const fold = field === 'open' ? 'first' : field === 'high' ? 'max' : field === 'low' ? 'min' : field === 'volume' ? 'sum' : 'last';
        return agg(fold as 'first' | 'max' | 'min' | 'last' | 'sum', name);
      }
      switch (name) {
        case 'close': return agg('last', 'close');
        case 'open': return agg('first', 'open');
        case 'high': return agg('max', 'high');
        case 'low': return agg('min', 'low');
        case 'volume': return agg('sum', 'volume');
        case 'time': {
          // temps d'unité = début de bucket sur la grille (≡ aggregateToSeries : tC[w] = curT)
          const t = this.node({ op: 'src', name: 'time' }, [], at, 'source');
          const bs = this.node({ op: 'bstart', step: ctx.step, mon: ctx.mon }, [t], at, 'propagate');
          const a = this.node(aggOp('first'), [ctx.gate, bs], at, 'warmup'); // #8.3b formant : début du bucket COURANT
          this.domainNodes.set(a, ctx.gate);
          return a;
        }
        case 'bar.i': {
          // ordinal de la dernière unité CLÔTURÉE : cum(gate) − 1, na avant la 1re clôture
          // (cum = kernel CHART-domaine sur la colonne gate — il avance chaque barre)
          const c = this.node({ op: 'kernel', id: 'cum', field: null }, [ctx.gate], at, 'warmup');
          const pos = this.node({ op: 'cmp', o: '>' }, [c, this.cst(0, at)], at, 'propagate');
          const idx = this.node({ op: 'bin', o: '-' }, [c, this.cst(1, at)], at, 'propagate');
          const sel = this.node({ op: 'select' }, [pos, idx, this.cst(NaN, at)], at, 'propagate');
          this.domainNodes.set(sel, ctx.gate);
          return sel;
        }
        case 'hl2': return bin('/', bin('+', agg('max', 'high'), agg('min', 'low')), this.cst(2, at));
        case 'hlc3': return bin('/', bin('+', bin('+', agg('max', 'high'), agg('min', 'low')), agg('last', 'close')), this.cst(3, at));
        default: // ohlc4
          return bin('/', bin('+', bin('+', bin('+', agg('first', 'open'), agg('max', 'high')), agg('min', 'low')), agg('last', 'close')), this.cst(4, at));
      }
    } finally {
      this.clkBuilding = prev;
    }
  }

  /** @clock : ÉCHANTILLONNAGE d'une série chart-domaine lue sous @ (Ident lié hors domaine,
   * proj d'un kernel-record chart) — la valeur de l'unité clôturée = son DERNIER point
   * (agg-last), tenue. Jamais appliqué aux scalaires par-run (const/input : un scalaire
   * sous @ reste le scalaire). */
  private clockSample(id: number, at: { from: number; to: number }): number {
    const ctx = this.clockCtx as { gate: number; forming: boolean };
    const prev = this.clkBuilding;
    this.clkBuilding = true;
    try {
      // #8.3b : sous un domaine FORMANT, l'échantillon-last révèle la valeur courante du bucket
      // partiel (la « dernière vue » de la série chart au sein de l'unité en formation)
      const a = this.node(ctx.forming ? { op: 'clkaggfm', f: 'last' } : { op: 'clkagg', f: 'last' }, [ctx.gate, id], at, 'warmup');
      this.domainNodes.set(a, ctx.gate);
      return a;
    } finally {
      this.clkBuilding = prev;
    }
  }

  /** @clock : LE point d'entrée d'un nœud DÉJÀ CONSTRUIT dans le domaine courant — IDEMPOTENT.
   * Tout site qui fait entrer une valeur existante sous une clock passe par ici : liaisons
   * (Ident), projections (projField), éléments de vec (vecElems), et TOUTE déstructuration de
   * bundle au lowering (`with`, `v[i]`, charges de `match`, select/== de bundles, captures de
   * scan). Sans lui la valeur extraite resterait la série CHART BRUTE : elle bougerait à chaque
   * barre À L'INTÉRIEUR de l'unité en formation — repaint, violation de I3. Scalaires par-run
   * (const/input) et feuilles d'état T5 (sph) : jamais échantillonnés. Idempotent : le résultat
   * est teinté in-domain, donc un second appel est un no-op (aucun clkagg en double). */
  /** F4 (LOI par-run, ruling owner 2026-07-17) : cône PAR-RUN d'un nœud — feuilles
   * {const, input, dec} et intérieurs PURS {bin, neg, not, cmp, logic, select, nz, math,
   * record, proj} exclusivement, deps ET paramDeps ; TOUT autre op (src/kernel/gkernel/
   * scan/gscan/sph/delay/gdelay/clkagg/…) = bar-dépendant — allowlist FAIL-CLOSED (un op
   * futur inconnu retombe sur l'échantillonnage, jamais une fausse exemption). Mémoïsé
   * (nœuds hash-consés append-only ⇒ jamais périmé), parcours ITÉRATIF post-ordre
   * (profondeur > pile JS possible près de MAX_NODES). */
  private readonly perRunMemo = new Map<number, boolean>();
  /** F4 × LOI §9 : racines des chaînes à COUVERTURE NA en forme LIÉE (??/nz/match-na
   * abaissés HORS ctx @ — le na-tenu de warm-up de leur forme liée naissait du clkagg au
   * sampled() aval, que la loi par-run ne doit pas leur retirer). La couverture na est une
   * BARRIÈRE du cône par-run : §9 (scellée flux-analyse §11) prime sur les FORMES, la loi
   * par-run couvre les réseaux SANS forme de couverture. Tag posé par clockNaHold
   * (l'entonnoir unique des 3 sites §9). Bord accepté : une collision CSE
   * inter-provenances (nz identique construit par un réseau interne PUIS re-produit par un
   * ?? utilisateur) peut ordonner tag-après-consommation — par-site, graphe figé, jamais
   * une divergence 3-moteurs. */
  private readonly law9Roots = new Set<number>();
  private tagLaw9(id: number): void {
    if (this.isBundleNode(id)) { for (const d of this.nodes[id].deps) this.tagLaw9(d); return; }
    const op = this.nodes[id].o.op;
    // garde d'élision : une feuille nue const/input/dec n'est pas une FORME de couverture.
    // F4-R1 MINOR-1 / R2 H-3 : clear() COMPLET du memo (pas delete(id) seul) — un tag
    // atterrissant par CSE sur un nœud déjà DANS un cône mémoïsé-true laissait l'ancêtre
    // exempt. La fenêtre CSE inter-provenances est ATTEIGNABLE (témoin R2 gravé en test :
    // le nz interne `usable` d'un map per-run, canonKey k+0, CSE-partagé avec une forme
    // ?? utilisateur) — le clear() est LOAD-BEARING, pas une ceinture (coût : recalcul
    // linéaire par tag, mesuré 41 ms / 2914 nœuds / 20 tags).
    if (op !== 'const' && op !== 'input' && op !== 'dec') { this.law9Roots.add(id); this.perRunMemo.clear(); }
  }
  private isPerRun(root: number): boolean {
    const memo = this.perRunMemo;
    const c0 = memo.get(root);
    if (c0 !== undefined) return c0;
    const LEAF = PER_RUN_LEAF_OPS, PURE = PER_RUN_PURE_OPS;
    const stack: number[] = [root];
    const entered = new Set<number>();
    while (stack.length > 0) {
      const id = stack[stack.length - 1];
      if (memo.has(id)) { stack.pop(); continue; }
      if (this.law9Roots.has(id)) { memo.set(id, false); stack.pop(); continue; }
      const o = this.nodes[id].o;
      if (LEAF.has(o.op)) { memo.set(id, true); stack.pop(); continue; }
      if (!PURE.has(o.op)) { memo.set(id, false); stack.pop(); continue; }
      const n = this.nodes[id];
      if (!entered.has(id)) {
        entered.add(id);
        for (const d of n.deps) if (!memo.has(d)) stack.push(d);
        for (const d of n.paramDeps) if (!memo.has(d)) stack.push(d);
        continue; // repasse après résolution des enfants (dag acyclique)
      }
      let ok = true;
      for (const d of n.deps) if (memo.get(d) !== true) { ok = false; break; }
      if (ok) for (const d of n.paramDeps) if (memo.get(d) !== true) { ok = false; break; }
      memo.set(id, ok);
      entered.delete(id);
      stack.pop();
    }
    return memo.get(root) === true;
  }

  private sampled(id: number, at: { from: number; to: number }): number {
    const ctx = this.clockCtx;
    // R12-Z5 : une valeur STATE-DERIVED (cône transitif contenant un sph) est déjà unit-
    // domaine — l'échantillonner fabriquait un clkagg DANS le cône (sur-rejet « op à état
    // dans le feedback » de programmes valides : ident de bras / proj / vec[i] / let sur un
    // scrutinee CALCULÉ ←prev). Les CAPTURES ne sont jamais sph-dérivées : elles restent
    // échantillonnées (la sémantique des commits).
    if (ctx === null || this.domainNodes.get(id) === ctx.gate || this.feedbackTaint.has(id)) return id;
    const o = this.nodes[id].o;
    // R7-Z6 : `dec` est un scalaire PAR-RUN (A11) comme const/input — le wrapper dans un
    // clkagg l'enterrait AVANT toute matérialisation/ceinture (`[1.5d,2.5d][1]@"1h"` perçait
    // en « dag forgé » quand le même source sans @ const-folde 2.5).
    if (o.op === 'const' || o.op === 'input' || o.op === 'sph' || o.op === 'dec') return id;
    // F4 (LOI, ruling owner 2026-07-17) : PAR-RUN TRANSITIF — un réseau pur dont les
    // feuilles sont {const, input, dec} vaut la même chose à chaque barre : l'échantillon
    // d'unité n'est qu'une identité sémantique, et le clkagg fabriquait un na de warm-up
    // FANTÔME (R14 F4 : Map const « [0,0,0,1…] » vs jumeau const-foldé « [1,1,1…] » —
    // dépendance à la ROUTE du const-fold). L'exemption feuille ci-dessus devient
    // transitivement cohérente ; les knobs suivent la politique feuille EXISTANTE
    // (input = par-run — aucune politique neuve). Fail-closed : op inconnu = bar-dépendant.
    if (this.isPerRun(id)) return id;
    // revue R2-Z1 : un BUNDLE (record/vec/variant/kernel-record) n'a pas de colonne — le
    // wrapper dans un clkagg produit une colonne inexistante et casse la projection AVAL. Il
    // reste BRUT ; ce sont ses FEUILLES qui s'échantillonnent à la déstructuration suivante
    // (projField/vecElems/…). Sans ce garde, `v[0].x @clock` (vec de records) régressait —
    // un programme valide accepté par infer, qui compilait+tenait AVANT le fix R1-Z1.
    if (this.isBundleNode(id)) return id;
    return this.clockSample(id, at);
  }

  /** R10-Z1 : LOI §9 pour les chaînes à COUVERTURE NA (`match` dont un bras na/`_` reçoit le
   * routage isVal) — sous @, le na STRUCTUREL de warm-up (aucune unité clôturée ⇒ scrutinee
   * échantillonné na) reste NA-TENU ; seul le na de VALEUR d'une unité CLOSE route vers le
   * bras. Sans cette porte, la garde isVal routait le warm-up vers le corps (42,42,… là où
   * la forme LIÉE `r = match …; plot r@` tient na — les 3 moteurs concordaient sur la valeur
   * fausse : invisible à I7). Porte = « une unité a clôturé » : cum(gate) > 0, la construction
   * de `bar.i` (CSE partagé). Construit sous clkBuilding (machinerie chart-domaine, jamais
   * ré-interceptée en gkernel) ; résultat teinté domaine. No-op hors @ (aucun nœud). */
  private clockNaHold(id: number, at: { from: number; to: number }): number | null {
    const ctx = this.clockCtx;
    if (ctx === null || this.inScanBody) {
      // R11-Z5 : jamais de hold DANS un corps de feedback (cf. scanForm). F4 (LOI par-run) :
      // la forme LIÉE (pas de ctx ici) reste NA-TENUE via le clkagg aval — taguer la racine
      // comme BARRIÈRE du cône par-run (law9Roots), sinon l'exemption par-run retirerait le
      // clkagg qui IMPLÉMENTAIT §9-lié (R11-Z7 : bloc ≡ lié, épinglé octets).
      this.tagLaw9(id);
      return id;
    }
    const prev = this.clkBuilding;
    this.clkBuilding = true;
    try {
      const cum = this.node({ op: 'kernel', id: 'cum', field: null }, [ctx.gate], at, 'warmup');
      const closed = this.node({ op: 'cmp', o: '>' }, [cum, this.cst(0, at)], at, 'propagate');
      const held = this.isBundleNode(id)
        ? this.selectBundles(closed, id, this.cst(NaN, at), at)
        : this.node({ op: 'select' }, [closed, id, this.cst(NaN, at)], at, 'propagate');
      // F4-R1 MAJOR-1 : teindre AUSSI chaque CELLULE d'un bundle tenu (récursif) — pré-F4
      // elles héritaient la teinte via le clkagg de l'opérande ; l'exemption par-run l'a
      // retiré → une cellule ni domaine ni per-run (cône cum) refabriquait un clkagg
      // PARASITE (+1 unité, valeurs fabriquées par routage na paresseux — la signature
      // exacte du mutant §11c/R11-Z7, côté bundles). Miroir récursif du fix scalaire :1026.
      if (held !== null) this.taintDomainDeep(held, ctx.gate);
      return held;
    } finally {
      this.clkBuilding = prev;
    }
  }

  /** F4-R1 MAJOR-1 : teinte domaine RÉCURSIVE d'un bundle tenu — chaque cellule (et
   * sous-record) est une valeur unit-domaine ; sans la teinte, sa re-consommation
   * fabrique un clkagg parasite. */
  private taintDomainDeep(id: number, gate: number): void {
    this.domainNodes.set(id, gate);
    if (this.isBundleNode(id)) for (const d of this.nodes[id].deps) this.taintDomainDeep(d, gate);
  }

  /** R16-Z4 : LE na-remède unifié — la sémantique UNIQUE des orthographes `x ?? d` et
   * `nz(x, d)` (et la brique du match na-arm) : ceinture décimale, bundles (records
   * PAR-CHAMP ; variants EN ENTIER gardés sur le tag — R15), scalaire nz, hold warm-up @
   * (R11). Avant, le builtin `nz` avait sa PROPRE copie scalaire-seule : `nz(record,
   * record)` forgeait un nz à deps-bundle qui compilait ok:true puis CRASHAIT les 3
   * moteurs au runtime (atteignable via `==` — renverse le non-finding Z1-R12). */
  private naRemedy(x: number, d: number, e: { from: number; to: number }): number | null {
        if (this.decOf.has(x) || this.decOf.has(d)) {
      return this.unsup(e, '?? sur un décimal — un décimal est un scalaire par-run (jamais na) en ANALYSE (A11)');
    }
    if (this.isBundleNode(x) || this.isBundleNode(d)) { // T6b : `??` par-champ (bundles)
      // R5-Z4 (récursion) + R6-Z4 (miroir COMPLET de selectBundles) : les DEUX
      // normalisations manquaient encore — `alignNaSlot` (broadcast na ↔ bundle : le
      // littéral `{…} ?? na`) et `asRecordBundle` (kernel-record / scan-record
      // matérialisés : `bollinger(…) ?? {…}`) — et l'ÉGALITÉ DES NOMS de champs (le
      // check R5 ne comparait que les longueurs : `{a} ?? {b}` mélangeait en position).
      const coalesceFields = (a0: number, b0: number): number | null => {
        let [aN, bN] = this.alignNaSlot(a0, b0, e);
        if (!this.isBundleNode(aN) && !this.isBundleNode(bN)) {
      if (this.decOf.has(aN) || this.decOf.has(bN)) { // ceinture décimale aux FEUILLES
        this.unsup(e, '?? sur un champ décimal — un décimal est un scalaire par-run (A11)');
        return null;
      }
      return this.node({ op: 'nz' }, [this.sampled(aN, e), this.sampled(bN, e)], e, 'absorb');
        }
        // R15-Z4 [HIGH] : un VARIANT (à TOUTE profondeur) se remédie EN ENTIER, gardé sur
        // son TAG — un variant est na SSI son tag est na (la brique isVal du match R9).
        // Le par-champ (correct pour les RECORDS, sans tag) fabriquait un FRANKENSTEIN :
        // un variant PRÉSENT à charge na absorbait la charge du fallback
        // (S.P(close,1) ?? S.P(2,3) → P(2,1) sur les trous de close) — une valeur
        // qu'AUCUN opérande ne produit, 3 moteurs d'accord sur le faux, hors I7. Les
        // nullaires (tag seul) étaient sains par coïncidence (par-champ ≡ whole-value).
        // S2 (miroir R15-Z4, revue S2 R2 MAJOR) : un CONTAINER se remédie EN ENTIER, gardé
        // sur son OCCUPATION — le vide EST le na-de-la-forme (F4/règle 1). Le par-champ
        // fabriquait une map DÉNORMALISÉE (M1 violé : minKey > maxKey, clés perdues) —
        // le Frankenstein exact du variant, silencieux 3 moteurs. Route selectBundles
        // (expandMarker y traite les marqueurs C.empty des deux côtés).
        // (revue S2 R7 MAJOR — 3e route de la famille) : un stateful MIXTE {m: Map, x} rend
        // un scan-record à champs PRÉFIXÉS (m@k0@0…, x) — ni bundle container pur (R2) ni
        // scan-record pur (R3). DÉSAPLATIR les groupes de préfixe dont le reste forme une
        // signature container (l'inverse exact de l'aplatissement S2.5) : le champ redevient
        // un bundle container et route le whole-value ; les feuilles scalaires gardent leur
        // nz par-champ (la sémantique voulue du record mixte).
        aN = this.unflattenPrefixed(this.isBundleNode(aN) && (this.nodes[aN].o.op === 'scan' || this.nodes[aN].o.op === 'gscan') ? (this.asRecordBundle(aN, e) ?? aN) : aN, e);
        bN = this.unflattenPrefixed(this.isBundleNode(bN) && (this.nodes[bN].o.op === 'scan' || this.nodes[bN].o.op === 'gscan') ? (this.asRecordBundle(bN, e) ?? bN) : bN, e);
        const contOf = (x: number): number | null => {
          const o = this.nodes[x].o;
          if (o.op === 'record') return containerSigOf(o.fields) !== null ? x : null;
          if ((o.op === 'scan' || o.op === 'gscan') && o.fields !== null && containerSigOf(o.fields) !== null) {
            return this.asRecordBundle(x, e);
          }
          return null;
        };
        const aC = contOf(aN), bC = contOf(bN);
        if (aC !== null || bC !== null) {
          const aa = aC ?? aN, bb = bC ?? bN;
          // S3.5 : l'occupation d'un TREE se lit sur rt (nz(rt,N) ≠ N) — JAMAIS la
          // someness des cellules : le VIDE canonique porte ns=i+1/fh=0 SOME (T1), un
          // ?? sur tree vide ne fallback-erait jamais avec isSomeNet. S4.2 : même piège
          // pour DEQUE (hd/ln SOME-0 sur le vide concret) — probe nz(ln,0) ≠ 0 (D-10,
          // « deque-VIDE ?? d2 = d2 ENTIER » ; le dégradé tout-na → nz 0 → fallback,
          // total). Map/Set gardent leur probe cellules (M1 : vide ⟺ tout-na).
          const aSig = this.isBundleNode(aa) && this.nodes[aa].o.op === 'record' ? containerSigOf((this.nodes[aa].o as Extract<DagOp, { op: 'record' }>).fields) : null;
          let probe: number | null;
          if (aSig !== null && aSig.fam === 'tree' && aSig.kCells !== null) {
            const cx2 = this.netCtx(e);
            const nT = aSig.n, gT = aSig.gCells as number;
            const rtD = cx2.nz(this.sampled(this.nodes[aa].deps[nT * gT + 2 * nT], e), cx2.cst(nT));
            probe = cx2.nz(cx2.cmp('!=', rtD, cx2.cst(nT)), cx2.cst(0));
          } else if (aSig !== null && aSig.fam === 'deque' && aSig.kCells !== null) {
            const cx2 = this.netCtx(e);
            const nD = aSig.n, gD = aSig.gCells as number;
            const lnD = cx2.nz(this.sampled(this.nodes[aa].deps[nD * gD + 1], e), cx2.cst(0));
            probe = cx2.nz(cx2.cmp('!=', lnD, cx2.cst(0)), cx2.cst(0));
          } else {
            probe = this.isSomeNet(aa, e);
          }
          if (probe === null) return null;
          return this.selectBundles(probe, aa, bb, e);
        }
        if (this.variantOfBundle(aN) !== null || this.variantOfBundle(bN) !== null) {
      const probe = this.isBundleNode(aN) ? this.sampled(this.nodes[aN].deps[0], e) : this.sampled(aN, e); // le tag EST le champ 0 (naLike ⇒ tag cst-NaN)
      const isVal = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [probe, probe], e, 'propagate'), this.cst(0, e)], e, 'absorb');
      return this.selectBundles(isVal, aN, bN, e);
        }
        const a = this.asRecordBundle(aN, e), b = this.asRecordBundle(bN, e);
        if (a === null || b === null) return null;
        const ao = this.nodes[a].o, bo = this.nodes[b].o;
        if (ao.op !== 'record' || bo.op !== 'record') {
      this.unsup(e, '?? entre bundle et scalaire — hors tranche');
      return null;
        }
        if (ao.fields.length !== bo.fields.length || ao.fields.some((nm, i) => nm !== bo.fields[i])) {
      this.unsup(e, `?? entre bundles de champs différents ({ ${ao.fields.join(', ')} } vs { ${bo.fields.join(', ')} })`);
      return null;
        }
        const deps: number[] = [];
        for (let i = 0; i < ao.fields.length; i++) {
      const v = coalesceFields(this.nodes[a].deps[i], this.nodes[b].deps[i]);
      if (v === null) return null;
      deps.push(v);
        }
        return this.recordNode(ao.fields.slice(), deps, e);
      };
      const cf = coalesceFields(x, d);
      if (cf === null) return null;
      // R11-Z1 : ?? est un na-REMÈDE — la MÊME fonction que `match x { na -> d, v -> v }`
      // (fixé R10) ; sans le hold, `({…} ?? {…}).f@` rendait d au warm-up là où la forme
      // liée tient na. Le hold racine couvre tout l'arbre (selectBundles par feuille).
      return this.clockNaHold(cf, e);
    }
    // R11-Z1 : idem scalaire — `(close ?? 42)@` rendait 42 au warm-up (LOI §11 : na-tenu ;
    // seul le na de VALEUR d'une unité CLOSE route vers d). No-op hors @ et en corps de scan.
    return this.clockNaHold(this.node({ op: 'nz' }, [x, d], e, 'absorb'), e);
  }

  /** R21-Z2 : LA résolution de clé-chaîne — strEnv d'abord (la vérité LEXICALE du lowering,
   * y compris les suppressions last-bind-wins R4-Z2), puis le `sv` d'INFER en repli (Paren,
   * valeur-de-bloc, retour-de-def, passthrough — toutes les formes qu'infer PROUVE ; sans ce
   * repli, 6 formes infer-valides échouaient « clé dynamique » au lowering). */
  private svOf(x: Expr): string | undefined {
    if (x.kind === 'String') return x.value;
    if (x.kind === 'Ident') return this.strEnv.get(x.name) ?? this.ann.get(x)?.sv;
    // R22-Z2 : Paren mono non-plage = transparent, résolu STRUCTURELLEMENT (l'ident dessous
    // passe par strEnv, per-appel) — via le repli ann il lirait le DERNIER inline (cf. garde).
    if (x.kind === 'Paren' && x.items.length === 1 && x.items[0].rangeTo === null) return this.svOf(x.items[0].value);
    // R22-Z2 : `nodeAnn` d'infer est PAR-OBJET-AST, dernière-écriture-gagne — or un corps de
    // def est le SEUL AST abaissé plusieurs fois (une fois par inline). Une forme qui y
    // mentionne un nom du strEnv courant (= exactement les noms per-appel : paramètres et
    // lets du corps) porterait le sv du DERNIER inline ⇒ miscompilation d'actif silencieuse
    // (« dernier inliné gagne »). Repli refusé ⇒ unsup sûr (≡ pré-R21). Les formes fermées
    // (globaux, retours de def sans paramètre) restent prouvées par ann. Over-reject assumé :
    // un let-littéral du corps consommé par une forme non-Ident (stable per-inline) refuse
    // aussi — fail-closed, le raffinement « taint varying » n'est pas justifié par ce coin.
    if (this.defStack.length > 0 && this.mentionsStrEnv(x)) return undefined;
    return this.ann.get(x)?.sv;
  }

  /** R22-Z2 : x mentionne-t-il un Ident dont le nom est lié dans le strEnv COURANT ?
   * Marche générique sur l'AST (arbre pur, sans cycles) — conservatrice par construction :
   * tout nouveau nœud d'expression est couvert d'office, les binders (`tag:'ident'`) et les
   * noms bruts (champs, labels) ne matchent pas `kind:'Ident'`. R23-Z2 (F4, assumé) : l'USAGE
   * d'un binder RE-LIANT homonyme (param de lambda `(k) -> k*2` sous un def à param k) est un
   * Ident et matche aussi — over-reject PROPRE (« clé dynamique », jamais un miscompile) ;
   * la marche scope-aware n'est pas justifiée par ce coin (garde fraîche = surface minimale). */
  private mentionsStrEnv(x: unknown): boolean {
    if (x === null || typeof x !== 'object') return false;
    if (Array.isArray(x)) return x.some((v) => this.mentionsStrEnv(v));
    const o = x as Record<string, unknown>;
    if (o.kind === 'Ident' && typeof o.name === 'string' && this.strEnv.has(o.name)) return true;
    for (const k of Object.keys(o)) if (this.mentionsStrEnv(o[k])) return true;
    return false;
  }

  private cst(v: number, at: { from: number; to: number }): number {
    return this.node({ op: 'const', v }, [], at, 'pure');
  }

  /** T7a : un nœud DÉCIMAL (identité unique — jamais CSE-confondu avec un const f64). La
   * vérité point-fixe vit dans `decOf` ; le nœud est matérialisé en `const` f64 aux PONTS
   * (`toFloat`, sinks d'affichage — « f32 au sink SEUL », A11) puis DCE'd. */
  private decNode(d: Dec, at: { from: number; to: number }): number {
    const id = this.node({ op: 'dec', u: this.decSeq++ }, [], at, 'pure');
    this.decOf.set(id, d);
    return id;
  }

  /** T7a : matérialise un nœud décimal en `const` f64 (le plus proche) — le PONT d'affichage.
   * Identité sur tout autre nœud. */
  private matDec(id: number, at: { from: number; to: number }): number {
    const d = this.decOf.get(id);
    return d === undefined ? id : this.cst(toF64(d), at);
  }

  /** T7a : dépassement de la borne déclarée / division par zéro ⇒ diagnostic NET (la valeur
   * est statiquement connue : un `na` silencieux masquerait une erreur de domaine). */
  private decOverflow(at: { from: number; to: number }, what: string): null {
    this.err('ErrArg', at, `décimal : ${what} (A11 — la précision déclarée EST le contrat de domaine)`);
    return null;
  }

  /** nœud source (close/high/low/hl2/hlc3/…) — SOURCES §3, na-class 'source'. */
  private srcNode(name: string, at: { from: number; to: number }): number {
    return this.node({ op: 'src', name }, [], at, 'source');
  }

  /** True Range = max(high−low, |high−close[1]|, |low−close[1]|) en f64 PUR. Le max ABSORBE na (A8)
   *  ⇒ tr[0]=high−low (pas de close[−1] ; ≡ natif fmax NaN-ignorant). Partagé par `atr` et `tr`/`trueRange`. */
  private trueRangeNode(at: { from: number; to: number }): number {
    const high = this.srcNode('high', at), low = this.srcNode('low', at);
    const cPrev = this.node({ op: 'delay', n: 1 }, [this.srcNode('close', at)], at, 'warmup');
    const abs = (y: number): number => this.node({ op: 'math', fn: 'abs' }, [y], at, 'propagate');
    const sub = (l: number, r: number): number => this.node({ op: 'bin', o: '-' }, [l, r], at, 'propagate');
    const max = (a: number, b: number): number => this.node({ op: 'math', fn: 'max' }, [a, b], at, 'absorb'); // A8 : absorbe na (fmax)
    return max(sub(high, low), max(abs(sub(high, cPrev)), abs(sub(low, cPrev))));
  }

  /** ROC = (x − x[nc]) / x[nc] · 100, garde |x[nc]| < 1e-6 → 0 (natif). nc = période CONST (delay indice const).
   *  Partagé par `roc` et coppock/chaikinVolatility (compositions qui réutilisent le ROC). */
  private rocNode(x: number, nc: number, at: { from: number; to: number }): number {
    const lag = this.node({ op: 'delay', n: nc }, [x], at, 'warmup'); // x[nc]
    const bin = (o: '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], at, 'propagate');
    const guard = this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'math', fn: 'abs' }, [lag], at, 'propagate'), this.cst(1e-6, at)], at, 'propagate');
    return this.node({ op: 'select' }, [guard, this.cst(0, at), bin('*', bin('/', bin('-', x, lag), lag), this.cst(100, at))], at, 'propagate');
  }

  /** Canal donchian (SOURCELESS high/low) : upper = highest(H,n), lower = lowest(L,n), middle = (upper+lower)/2.
   *  Partagé par `donchian` et `ichimoku` (tenkan/kijun/senkouB = des MILIEUX donchian — byte-identiques par CSE
   *  quand les deux co-existent). HÉRITE williamsR (highest/lowest full-window vs natif NaN-ignorant). Un
   *  consommateur qui n'utilise pas upper/lower les laisse au DCE (records lowering-only). */
  private donchianNodes(nD: number, at: { from: number; to: number }): { upper: number; middle: number; lower: number } {
    const upper = this.node({ op: 'kernel', id: 'highest', field: null }, [this.srcNode('high', at)], at, 'warmup', [nD]);
    const lower = this.node({ op: 'kernel', id: 'lowest', field: null }, [this.srcNode('low', at)], at, 'warmup', [nD]);
    const middle = this.node({ op: 'bin', o: '/' }, [this.node({ op: 'bin', o: '+' }, [upper, lower], at, 'propagate'), this.cst(2, at)], at, 'propagate');
    return { upper, middle, lower };
  }

  /** S1 collections (§3.1 / note as-built §1.3, F4) : primitives d'OCCUPATION en réseau — 2 nœuds.
   *  isSome(x) = nz(x == x, 0) → 1 si x est une valeur, 0 si na (le na-Kleene du cmp est coalescé
   *  par nz — le patron isVal de naRemedy) ; isNa(x) = nz(x != x, 1). Loi : isSome ≡ not(isNa),
   *  byte-identique (testée). Un DÉCIMAL est TOUJOURS présent (scalaire par-run, jamais na — A11)
   *  ⇒ cst(1)/cst(0), jamais un dec en dep de cmp (ceinture miroir vec.*). BUNDLE (record/vec/
   *  variant, récursif) : is_some = OR des CELLULES, is_na = AND (note §3 F4 — ∃ cellule some ⇒
   *  some) — le bundle est d'abord MATÉRIALISÉ via asRecordBundle (revue S1 R2, MAJOR : les deps
   *  BRUTS d'un kernel-record/scan-record sont ses ENTRÉES — source du kernel, seeds/captures —
   *  pas ses cellules ; itérer les deps rendait is_some(macd(…)) ≡ isSome(close), faux pendant
   *  tout le warm-up — la norme du codebase est « matérialiser d'abord », selectBundles/naLike/
   *  naRemedy). Chaque cellule lue via sampled() (règle :871 — projField échantillonne déjà les
   *  proj, la récursion re-échantillonne idempotemment). Bundle VIDE (vacuité F4) : is_some = 0,
   *  is_na = 1. null = matérialisation impossible (unsup déjà poussé par projField — propagé).
   *  Deux étages : *Cell = la brique par-CELLULE scalaire (jamais null — celle que consomment
   *  les réseaux vec S1 et les réseaux container S2-S5) ; *Net = la surface F4 (composites). */
  private isSomeCell(x: number, at: { from: number; to: number }): number {
    if (this.decOf.has(x)) return this.cst(1, at);
    const eq = this.node({ op: 'cmp', o: '==' }, [x, x], at, 'propagate');
    return this.node({ op: 'nz' }, [eq, this.cst(0, at)], at, 'absorb');
  }

  private isNaCell(x: number, at: { from: number; to: number }): number {
    if (this.decOf.has(x)) return this.cst(0, at);
    const ne = this.node({ op: 'cmp', o: '!=' }, [x, x], at, 'propagate');
    return this.node({ op: 'nz' }, [ne, this.cst(1, at)], at, 'absorb');
  }

  private isSomeNet(x: number, at: { from: number; to: number }): number | null {
    if (!this.isBundleNode(x)) return this.isSomeCell(x, at);
    const rx = this.asRecordBundle(x, at);
    if (rx === null) return null;
    let acc: number | null = null;
    for (const d of this.nodes[rx].deps) {
      const cell = this.isSomeNet(this.sampled(d, at), at);
      if (cell === null) return null;
      acc = acc === null ? cell : this.node({ op: 'logic', o: 'or' }, [acc, cell], at, 'propagate');
    }
    return acc ?? this.cst(0, at);
  }

  private isNaNet(x: number, at: { from: number; to: number }): number | null {
    if (!this.isBundleNode(x)) return this.isNaCell(x, at);
    const rx = this.asRecordBundle(x, at);
    if (rx === null) return null;
    let acc: number | null = null;
    for (const d of this.nodes[rx].deps) {
      const cell = this.isNaNet(this.sampled(d, at), at);
      if (cell === null) return null;
      acc = acc === null ? cell : this.node({ op: 'logic', o: 'and' }, [acc, cell], at, 'propagate');
    }
    return acc ?? this.cst(1, at);
  }

  // ═══ S2 flux-collections : machinerie container Map/Set (bundles plats M1/S1, note §3-§6) ═══

  /** ctx de réseau at-bindé — l'interface STRUCTURELLE des primitives de collections.ts
   *  (eqCellsNet/lexLessNet/canonCellNet). Conds crisp par construction. */
  private netCtx(at: { from: number; to: number }): NetCtx {
    return {
      cst: (v) => this.cst(v, at),
      bin: (o, a, b) => this.node({ op: 'bin', o }, [a, b], at, 'propagate'),
      cmp: (o, a, b) => this.node({ op: 'cmp', o }, [a, b], at, 'propagate'),
      logic: (o, a, b) => this.node({ op: 'logic', o }, [a, b], at, 'propagate'),
      select: (c, t, f) => this.node({ op: 'select' }, [c, t, f], at, 'propagate'),
      nz: (a, d) => this.node({ op: 'nz' }, [a, d], at, 'absorb'),
      isSome: (x) => this.isSomeCell(x, at),
      isNa: (x) => this.isNaCell(x, at),
    };
  }

  /** aplatit une valeur ABAISSÉE en cellules scalaires échantillonnées (ordre positionnel
   *  F5, récursif — bundles matérialisés via asRecordBundle). Ceintures : décimal (A11) ;
   *  MARQUEUR C.empty rejeté (un container-⊥ NESTÉ en valeur n'a pas de géométrie — le
   *  concrétiser d'abord par une écriture ; couture nommée au handoff). null = unsup poussé. */
  private flatCells(id: number, at: { from: number; to: number }, what: string): number[] | null {
    if (this.decOf.has(id)) return this.unsup(at, `${what} : cellule décimale — convertir avec toFloat (A11)`);
    if (!this.isBundleNode(id)) return [this.sampled(id, at)];
    const r = this.asRecordBundle(id, at);
    if (r === null) return null;
    const ro = this.nodes[r].o as Extract<DagOp, { op: 'record' }>;
    if (ro.fields.length === 1 && parseEmptyMarker(ro.fields[0]) !== null) {
      return this.unsup(at, `${what} : container au kind encore ⊥ (C.empty non concrétisé) — lui donner une première écriture avant de l'imbriquer`);
    }
    const out: number[] = [];
    for (const d of this.nodes[r].deps) {
      const sub = this.flatCells(this.sampled(d, at), at, what);
      if (sub === null) return null;
      out.push(...sub);
    }
    return out;
  }

  /** reconstruit une valeur à la FORME d'un template co-abaissé (getOr : le défaut PORTE la
   *  forme — résurrection STRUCTURELLE, jamais une annotation, R23-immune), feuilles prises
   *  en ordre positionnel dans `leaves`. */
  private rebuildLike(template: number, leaves: readonly number[], cursor: { i: number }, at: { from: number; to: number }): number | null {
    if (!this.isBundleNode(template)) return leaves[cursor.i++];
    const r = this.asRecordBundle(template, at);
    if (r === null) return null;
    const ro = this.nodes[r].o as Extract<DagOp, { op: 'record' }>;
    const deps: number[] = [];
    for (const d of this.nodes[r].deps) {
      const s = this.rebuildLike(d, leaves, cursor, at);
      if (s === null) return null;
      deps.push(s);
    }
    return this.recordNode(ro.fields.slice(), deps, at);
  }

  /** S2.4 : construit un Set CANONIQUE (S1 = préfixe dense trié) depuis une lane de clés
   *  déjà CANONISÉES (na = absent) : tri réseau (batcherPairs, prédicat lexicographique
   *  (clé, slot) via lexLessNet — na en QUEUE, stable, JAMAIS le bourrage ±∞ R1 F10) puis
   *  dedup-adjacent (eq crisp : na≠na ⇒ les na ne fusionnent pas mais keep exige isSome)
   *  puis compact par rang. outSlots = cap du résultat. */
  private setFromLane(cx: NetCtx, lane0: number[], outSlots: number, e: { from: number; to: number }): number {
    const m = lane0.length;
    const keys = lane0.slice();
    const slots = Array.from({ length: m }, (_, i) => cx.cst(i));
    for (const [a, b] of batcherPairs(m)) {
      const swap = lexLessNet(cx, [keys[b], slots[b]], [keys[a], slots[a]]);
      const ka = cx.select(swap, keys[b], keys[a]), kb = cx.select(swap, keys[a], keys[b]);
      const sa = cx.select(swap, slots[b], slots[a]), sb = cx.select(swap, slots[a], slots[b]);
      keys[a] = ka; keys[b] = kb; slots[a] = sa; slots[b] = sb;
    }
    const keep = Array.from({ length: m }, (_, i) => {
      const someK = cx.isSome(keys[i]);
      if (i === m - 1) return someK;
      const eqNext = cx.nz(cx.cmp('==', keys[i], keys[i + 1]), cx.cst(0));
      return cx.logic('and', someK, this.node({ op: 'not' }, [eqNext], e, 'propagate')); // garde le DERNIER d'un run d'égaux
    });
    const rank: number[] = new Array(m);
    let cum = cx.cst(0);
    for (let i = 0; i < m; i++) { rank[i] = cum; cum = cx.bin('+', cum, keep[i]); }
    const NA = this.cst(NaN, e);
    const out = Array.from({ length: outSlots }, (_, j) => {
      let acc = NA;
      const jC = cx.cst(j);
      for (let i = 0; i < m; i++) {
        acc = cx.select(cx.logic('and', keep[i], cx.nz(cx.cmp('==', rank[i], jC), cx.cst(0))), keys[i], acc);
      }
      return acc;
    });
    return this.recordNode(setCellNames(1, outSlots), out, e);
  }

  /** S5.3 : Map CANONIQUE (M1) depuis lanes (clés, valeurs) PARALLÈLES — tri Batcher
   *  (clé, slot) STABLE, les valeurs SUIVENT les swaps ; dedup DERNIÈRE-GAGNE (§8 « la
   *  dernière gagne » : keep = dernier d'un run d'égaux — la sémantique du keep de
   *  setFromLane) ; compact par rang, 2 lanes. Clés supposées CANONISÉES par l'appelant ;
   *  valeurs BRUTES (byte-préservées, doctrine des valeurs). kc = vc = 1 (tranche S2.3). */
  private mapFromLanes(cx: NetCtx, keys0: readonly number[], vals0: readonly number[], outSlots: number, e: { from: number; to: number }): number {
    const m = keys0.length;
    const keys = keys0.slice(), vals = vals0.slice();
    const slots = Array.from({ length: m }, (_, i) => cx.cst(i));
    for (const [a, b] of batcherPairs(m)) {
      const swap = lexLessNet(cx, [keys[b], slots[b]], [keys[a], slots[a]]);
      const ka = cx.select(swap, keys[b], keys[a]), kb = cx.select(swap, keys[a], keys[b]);
      const sa = cx.select(swap, slots[b], slots[a]), sb = cx.select(swap, slots[a], slots[b]);
      const va = cx.select(swap, vals[b], vals[a]), vb = cx.select(swap, vals[a], vals[b]);
      keys[a] = ka; keys[b] = kb; slots[a] = sa; slots[b] = sb; vals[a] = va; vals[b] = vb;
    }
    const keep = Array.from({ length: m }, (_, i) => {
      const someK = cx.isSome(keys[i]);
      if (i === m - 1) return someK;
      const eqNext = cx.nz(cx.cmp('==', keys[i], keys[i + 1]), cx.cst(0));
      return cx.logic('and', someK, this.node({ op: 'not' }, [eqNext], e, 'propagate')); // dernier d'un run = slot source MAX = l'écriture la plus TARDIVE
    });
    const rank: number[] = new Array(m);
    let cum = cx.cst(0);
    for (let i = 0; i < m; i++) { rank[i] = cum; cum = cx.bin('+', cum, keep[i]); }
    const NA = this.cst(NaN, e);
    const gather = (lane: number[]): number[] => Array.from({ length: outSlots }, (_, j) => {
      let acc = NA;
      const jC = cx.cst(j);
      for (let i = 0; i < m; i++) acc = cx.select(cx.logic('and', keep[i], cx.nz(cx.cmp('==', rank[i], jC), cx.cst(0))), lane[i], acc);
      return acc;
    });
    return this.recordNode(mapCellNames(1, 1, outSlots), [...gather(keys), ...gather(vals)], e);
  }

  /** [WarnFloatKey] (note §4, R2 F3) — provenance au SITE : l'AST de l'argument-clé est une
   *  COMPOSITION ARITHMÉTIQUE (le const-fold effacerait la provenance du nœud : 0.1+0.2
   *  arrive en const), OU le nœud runtime est bin/neg/math-transcendante. Jamais sur
   *  src/kernel/proj/const/delay/input ni floor/ceil/round (la quantification EST le fix). */
  private warnFloatKey(a: Arg, keyNode: number): void {
    const ast = a.value;
    const astArith = (x: Expr): boolean => (x.kind === 'Binary' && ['+', '-', '*', '/', '%'].includes(x.op))
      || x.kind === 'Neg'
      || (x.kind === 'Paren' && x.items.length === 1 && astArith(x.items[0].value));
    const o = this.nodes[keyNode].o;
    const nodeArith = o.op === 'bin' || o.op === 'neg' || (o.op === 'math' && !['floor', 'ceil', 'round'].includes(o.fn));
    if (astArith(ast) || nodeArith) {
      this.warn('WarnFloatKey', a, 'clé flottante CALCULÉE — quantifier (math.round / grille) avant d\'indexer');
    }
  }

  /** S2 : l'aiguillage structurel des MÉTHODES container (receveur = bundle à signature
   *  container, relue des CHAMPS — jamais une annotation, R23). Réseaux §6 : insert
   *  ≈(5|K|+2|G|+4)/slot (réseau UNIFIÉ insert/replace/remove/skip — la loi insert(k,na)
   *  ≡ remove est RUNTIME) ; get ≈(3|K|+|G|)/slot ; has ≈3|K|/slot ; update = get+|f|+insert
   *  (l'entry-API en une loi, réseau composé) ; remove ≈ insert. */
  /** S3.1a : ops Tree — occupation par le BIT de vivacité fc (T1 amendé : fc na ⟺ slot
   * libre, lu RAW — count = Σ isSome(fc_i) en ≈3N ; jamais les cellules valeur, un vivant
   * peut être valeur-na post-map §5 du plan) ; isEmpty/isFull via les DÉFAUTS par-index de
   * rt/fh (R1 F1 : jamais la na-ité brute) ; root = lecteur (sentinelle N → na, règle 2) ;
   * cap = const du kind (légal sur marqueur). Layout deps (treeCellNames) : e-bloc n·gc,
   * fc-bloc n, ns-bloc n, rt, fh. sampled() sur CHAQUE lecture de cellule (§6). */
  private treeOp(name: string, sig: ContainerSig, m: number, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const cx = this.netCtx(e);
    const n = sig.n;
    if (name === 'cap') {
      if (args.length !== 1) return this.unsup(e, 'cap() ne prend aucun argument');
      return this.cst(n, e);
    }
    if (sig.kCells === null && name !== 'insertChild') { // insertChild = DONNEUSE (§5.2) : passe, concrétise depuis x
      return this.unsup(e, `${name} sur un container au kind encore ⊥ — l'infer gate en amont (défensif)`);
    }
    const gc = sig.gCells as number; // null ssi marqueur — seul insertChild y arrive (isMarker branch)
    const deps = this.nodes[m].deps;
    const cell = (idx: number): number => this.sampled(deps[idx], e);
    const rtN = (): number => cx.nz(cell(n * gc + 2 * n), cx.cst(n));
    const fh0 = (): number => cx.nz(cell(n * gc + 2 * n + 1), cx.cst(0));
    switch (name) {
      case 'count': {
        if (args.length !== 1) return this.unsup(e, 'count() ne prend aucun argument');
        let acc: number | null = null;
        for (let i = 0; i < n; i++) {
          const sm = cx.isSome(cell(n * gc + i)); // fc_i RAW — le bit de vivacité
          acc = acc === null ? sm : cx.bin('+', acc, sm);
        }
        return acc as number;
      }
      case 'isEmpty': {
        if (args.length !== 1) return this.unsup(e, 'isEmpty() ne prend aucun argument');
        return cx.nz(cx.cmp('==', rtN(), cx.cst(n)), cx.cst(0));
      }
      case 'isFull': {
        if (args.length !== 1) return this.unsup(e, 'isFull() ne prend aucun argument');
        return cx.nz(cx.cmp('==', fh0(), cx.cst(n)), cx.cst(0));
      }
      case 'root': {
        if (args.length !== 1) return this.unsup(e, 'root() ne prend aucun argument');
        const x = rtN();
        const sent = cx.nz(cx.cmp('==', x, cx.cst(n)), cx.cst(0));
        return cx.select(sent, this.cst(NaN, e), x);
      }
      // ── S3.2 : lecteurs hiérarchiques + écritures ──
      case 'children': {
        if (args.length !== 2) return this.unsup(e, 'children attend (h)');
        const h = this.expr(args[1].value, env);
        if (h === null) return null;
        if (this.isBundleNode(h)) return this.unsup(args[1], `le handle de children : SCALAIRE exigé — l'infer gate en amont (défensif, R6)`);
        if (this.decOf.has(h)) return this.unsup(args[1], 'handle de children décimal — convertir avec toFloat (A11)');
        const NAc = this.cst(NaN, e);
        const liveJ = (j: number): number => cx.isSome(cell(n * gc + j));
        const gatherLive = (idx: number, at: (j: number) => number): number => {
          let acc = NAc;
          for (let j = n - 1; j >= 0; j--) acc = cx.select(cx.logic('and', liveJ(j), cx.nz(cx.cmp('==', idx, cx.cst(j)), cx.cst(0))), at(j), acc);
          return acc;
        };
        const surf = (v: number): number => cx.select(cx.nz(cx.cmp('==', v, cx.cst(n)), cx.cst(0)), NAc, v); // sentinelle → na (règle 2)
        let c = gatherLive(this.sampled(h, e), (j) => cell(n * gc + j)); // fc RAW du vivant (some|N)
        const out: number[] = [surf(c)];
        for (let k = 1; k < n; k++) {
          c = gatherLive(c, (j) => cell(n * gc + n + j)); // ns RAW du vivant — na propage
          out.push(surf(c));
        }
        return this.recordNode(out.map((_, i) => String(i)), out, e); // vec(num, N) na-paddé
      }
      case 'parent': {
        if (args.length !== 2) return this.unsup(e, 'parent attend (h)');
        const h = this.expr(args[1].value, env);
        if (h === null) return null;
        if (this.isBundleNode(h)) return this.unsup(args[1], `le handle de parent : SCALAIRE exigé — l'infer gate en amont (défensif, R6)`);
        if (this.decOf.has(h)) return this.unsup(args[1], 'handle de parent décimal — convertir avec toFloat (A11)');
        const NAc = this.cst(NaN, e);
        const liveJ = (j: number): number => cx.isSome(cell(n * gc + j));
        // marche-AÎNÉS à point fixe : elder(cur) = « j vivant tel que ns_j == cur » ;
        // introuvable ⇒ cur inchangé (converge vers le PREMIER de la fratrie en ≤N pas —
        // h invalide/libre/na : aucun match, cur reste na/h et le fc-parent final rend na)
        let cur = this.sampled(h, e);
        for (let k = 0; k < n; k++) {
          let elder = NAc;
          for (let j = n - 1; j >= 0; j--) {
            elder = cx.select(cx.logic('and', liveJ(j), cx.nz(cx.cmp('==', cell(n * gc + n + j), cur), cx.cst(0))), cx.cst(j), elder);
          }
          cur = cx.select(cx.isSome(elder), elder, cur);
        }
        let par = NAc;
        for (let j = n - 1; j >= 0; j--) {
          par = cx.select(cx.logic('and', liveJ(j), cx.nz(cx.cmp('==', cell(n * gc + j), cur), cx.cst(0))), cx.cst(j), par);
        }
        return par; // racine/invalide → na (règle 2)
      }
      case 'depth': {
        if (args.length !== 1) return this.unsup(e, 'depth() ne prend aucun argument');
        const tour = this.eulerTourNet(sig, m, e);
        let mx = cx.cst(0);
        for (let st = 0; st < tour.enterVal.length; st++) {
          const cand = cx.select(tour.enterIs[st], cx.bin('+', tour.spAt[st], cx.cst(1)), cx.cst(0));
          mx = cx.select(cx.nz(cx.cmp('>', cand, mx), cx.cst(0)), cand, mx);
        }
        return mx; // arbre vide : 0
      }
      case 'flatten': case 'toVec': { // S5.1 : tree.toVec ≡ flatten (pré-ordre, le pivot §4)
        if (args.length !== 1) return this.unsup(e, 'flatten() ne prend aucun argument');
        if (gc !== 1) return this.unsup(e, 'flatten d\'un élément COMPOSITE — l\'infer gate en amont (défensif)');
        const tour = this.eulerTourNet(sig, m, e);
        const NAc = this.cst(NaN, e);
        // enterRank préfixe, puis slotAt[j] par select-réduction, puis gather de la valeur
        let rank = cx.cst(0);
        const ranks: number[] = [];
        for (let st = 0; st < tour.enterVal.length; st++) { ranks.push(rank); rank = cx.bin('+', rank, tour.enterIs[st]); }
        const out: number[] = [];
        for (let j = 0; j < n; j++) {
          let slot = NAc;
          for (let st = tour.enterVal.length - 1; st >= 0; st--) {
            slot = cx.select(cx.logic('and', tour.enterIs[st], cx.nz(cx.cmp('==', ranks[st], cx.cst(j)), cx.cst(0))), tour.enterVal[st], slot);
          }
          let v = NAc;
          for (let i = n - 1; i >= 0; i--) v = cx.select(cx.nz(cx.cmp('==', slot, cx.cst(i)), cx.cst(0)), cell(i), v);
          out.push(v); // pré-ordre, queue na (jamais de na interne sur un arbre ctor-построен ; vivant-na post-map = EN PLACE, §5 du plan)
        }
        return this.recordNode(out.map((_, i) => String(i)), out, e);
      }
      case 'insertChild': {
        if (args.length !== 3) return this.unsup(e, 'insertChild attend (parent, x)');
        const pN = this.expr(args[1].value, env);
        if (pN === null) return null;
        if (this.isBundleNode(pN)) return this.unsup(args[1], `le handle de insertChild : SCALAIRE exigé — l'infer gate en amont (défensif, R6)`);
        if (this.decOf.has(pN)) return this.unsup(args[1], 'handle d\'insertChild décimal — convertir avec toFloat (A11)');
        const xN = this.expr(args[2].value, env);
        if (xN === null) return null;
        const xCells = this.flatCells(xN, e, 'valeur d\'insertChild'); // belt décimale A11
        if (xCells === null) return null;
        const NAc = this.cst(NaN, e);
        // DONNEUSE : sur MARQUEUR, la géométrie vient de x et la base est le vide canonique
        const isMarker = sig.kCells === null;
        const g2 = isMarker ? xCells.length : gc;
        if (!isMarker && xCells.length !== gc) return this.unsup(args[2], `valeur d'insertChild : ${xCells.length} cellule(s), l'arbre en a ${gc} — l'infer gate en amont (défensif)`);
        const cellAt = (idx: number): number => (isMarker ? NAc : cell(idx));
        const p = this.sampled(pN, e);
        // probe fc[p] RAW : na ⟺ p na / hors-plage / slot LIBRE — orphan-proof en 3N (T1 amendé)
        let probe = NAc;
        for (let j = n - 1; j >= 0; j--) probe = cx.select(cx.nz(cx.cmp('==', p, cx.cst(j)), cx.cst(0)), cellAt(n * g2 + j), probe);
        const fhD = cx.nz(cellAt(n * g2 + 2 * n + 1), cx.cst(0));
        const notFull = cx.nz(cx.cmp('!=', fhD, cx.cst(n)), cx.cst(0));
        let gate = cx.logic('and', cx.isSome(probe), notFull);
        if (!this.isBundleNode(xN)) gate = cx.logic('and', gate, cx.isSome(xCells[0])); // hygiène : x SCALAIRE na sauté (§5.1)
        const slot = fhD;
        let nsAtSlot = NAc; // ns[slot] AVEC défauts (la chaîne libre)
        for (let j = n - 1; j >= 0; j--) nsAtSlot = cx.select(cx.nz(cx.cmp('==', slot, cx.cst(j)), cx.cst(0)), cx.nz(cellAt(n * g2 + n + j), cx.cst(j < n - 1 ? j + 1 : n)), nsAtSlot);
        const cells: number[] = [];
        for (let i = 0; i < n; i++) {
          const isS = cx.logic('and', gate, cx.nz(cx.cmp('==', cx.cst(i), slot), cx.cst(0)));
          for (let c = 0; c < g2; c++) cells.push(cx.select(isS, xCells[c], cellAt(i * g2 + c)));
        }
        for (let i = 0; i < n; i++) {
          const isS = cx.logic('and', gate, cx.nz(cx.cmp('==', cx.cst(i), slot), cx.cst(0)));
          const isP = cx.logic('and', gate, cx.nz(cx.cmp('==', cx.cst(i), p), cx.cst(0)));
          cells.push(cx.select(isP, slot, cx.select(isS, cx.cst(n), cellAt(n * g2 + i)))); // fc' (p et slot disjoints : p vivant, slot libre)
        }
        for (let i = 0; i < n; i++) {
          const isS = cx.logic('and', gate, cx.nz(cx.cmp('==', cx.cst(i), slot), cx.cst(0)));
          cells.push(cx.select(isS, probe, cellAt(n * g2 + n + i))); // ns' : PREPEND (pin) — l'ancien fc[p]
        }
        cells.push(cellAt(n * g2 + 2 * n)); // rt inchangé
        cells.push(cx.select(gate, nsAtSlot, cellAt(n * g2 + 2 * n + 1))); // fh' = pop de la chaîne
        const treeB = this.recordNode(treeCellNames(g2, n), cells, e);
        const nodeV = cx.select(gate, slot, NAc);
        return this.recordNode(['tree', 'node'], [treeB, nodeV], e);
      }
      case 'prune': {
        if (args.length !== 2) return this.unsup(e, 'prune attend (h)');
        const hN = this.expr(args[1].value, env);
        if (hN === null) return null;
        if (this.isBundleNode(hN)) return this.unsup(args[1], `le handle de prune : SCALAIRE exigé — l'infer gate en amont (défensif, R6)`);
        if (this.decOf.has(hN)) return this.unsup(args[1], 'handle de prune décimal — convertir avec toFloat (A11)');
        const NAc = this.cst(NaN, e);
        const h = this.sampled(hN, e);
        let probe = NAc; // fc[h] RAW — même probe qu'insertChild (CSE) : h vivant ⟺ some
        for (let j = n - 1; j >= 0; j--) probe = cx.select(cx.nz(cx.cmp('==', h, cx.cst(j)), cx.cst(0)), cell(n * gc + j), probe);
        const gate = cx.isSome(probe);
        const tour = this.eulerTourNet(sig, m, e);
        const STEPS = tour.enterVal.length;
        // latch « dans le sous-arbre de h » : SET à enter(h) (mémorise spH), CLEAR quand la
        // pile redescend SOUS spH — les enter-steps du sous-arbre sont exactement couverts
        let inSub = cx.cst(0), spH = NAc;
        const inSubAt: number[] = [];
        for (let st = 0; st < STEPS; st++) {
          const isH = cx.nz(cx.cmp('==', tour.enterVal[st], h), cx.cst(0));
          // ≤ et non < : le FRÈRE de h re-entre au MÊME niveau spH (hors sous-arbre) ;
          // seuls les enters STRICTEMENT au-dessus (les descendants) restent couverts,
          // h lui-même étant protégé par la priorité du set isH. spH na ⇒ 0 (jamais entré).
          const below = cx.nz(cx.cmp('<=', tour.spAt[st], spH), cx.cst(0));
          inSub = cx.select(isH, cx.cst(1), cx.select(below, cx.cst(0), inSub));
          spH = cx.select(isH, tour.spAt[st], spH);
          inSubAt.push(inSub);
        }
        const marked: number[] = [];
        for (let i = 0; i < n; i++) {
          let mk = cx.cst(0);
          for (let st = 0; st < STEPS; st++) {
            mk = cx.logic('or', mk, cx.logic('and', inSubAt[st], cx.nz(cx.cmp('==', tour.enterVal[st], cx.cst(i)), cx.cst(0))));
          }
          marked.push(cx.logic('and', gate, mk));
        }
        // libération POST-ORDRE (spec scellée) : la chaîne suit les leaveVal marqués —
        // chaque libéré pointe le PRÉCÉDENT libéré (LIFO : le premier pointe la vieille
        // tête, fh' = h — la racine du sous-arbre part DERNIÈRE par construction du tour)
        const fhD = cx.nz(cell(n * gc + 2 * n + 1), cx.cst(0));
        let prev = fhD;
        const prevAt: number[] = [];
        for (let st = 0; st < STEPS; st++) {
          prevAt.push(prev);
          let lvMarked = cx.cst(0);
          for (let i = 0; i < n; i++) lvMarked = cx.logic('or', lvMarked, cx.logic('and', cx.nz(cx.cmp('==', tour.leaveVal[st], cx.cst(i)), cx.cst(0)), marked[i]));
          prev = cx.select(lvMarked, tour.leaveVal[st], prev);
        }
        const nsOfH = (() => { let a = NAc; for (let j = n - 1; j >= 0; j--) a = cx.select(cx.nz(cx.cmp('==', h, cx.cst(j)), cx.cst(0)), cell(n * gc + n + j), a); return a; })();
        const cells: number[] = [];
        for (let i = 0; i < n; i++) for (let c = 0; c < gc; c++) cells.push(cx.select(marked[i], NAc, cell(i * gc + c)));
        for (let i = 0; i < n; i++) {
          const fcRaw = cell(n * gc + i);
          const unl = cx.select(cx.logic('and', gate, cx.nz(cx.cmp('==', fcRaw, h), cx.cst(0))), nsOfH, fcRaw); // préd-parent : fc pointe le frère suivant de h
          cells.push(cx.select(marked[i], NAc, unl)); // libéré ⇒ fc na (le bit)
        }
        for (let i = 0; i < n; i++) {
          const nsRaw = cell(n * gc + n + i);
          const unl = cx.select(cx.logic('and', gate, cx.nz(cx.cmp('==', nsRaw, h), cx.cst(0))), nsOfH, nsRaw); // préd-frère
          let chain = NAc; // ns du libéré i = prevAt au pas où i part
          for (let st = STEPS - 1; st >= 0; st--) chain = cx.select(cx.nz(cx.cmp('==', tour.leaveVal[st], cx.cst(i)), cx.cst(0)), prevAt[st], chain);
          cells.push(cx.select(marked[i], chain, unl));
        }
        const rtC = cell(n * gc + 2 * n);
        cells.push(cx.select(cx.logic('and', gate, cx.nz(cx.cmp('==', cx.nz(rtC, cx.cst(n)), h), cx.cst(0))), cx.cst(n), rtC)); // prune(racine) ⇒ arbre vide (rt = N, na-libre)
        cells.push(cx.select(gate, h, cell(n * gc + 2 * n + 1))); // fh' = h (LIFO post-ordre)
        return this.recordNode(treeCellNames(gc, n), cells, e);
      }
      // ── S3.3 : map (valeurs, structure INTACTE — liens copiés par node-ids, 0 nœud) ──
      case 'map': {
        if (args.length !== 2) return this.unsup(e, 'map attend ((v) -> r)');
        const lam = this.lambdaOf(args[1], 1, 'tree.map', env);
        if (lam === null) return null;
        if (gc !== 1) return this.unsup(e, 'map d\'un élément COMPOSITE — l\'infer gate en amont (défensif)');
        const NAc = this.cst(NaN, e);
        const rCells: number[][] = [];
        let gcR = -1;
        for (let i = 0; i < n; i++) {
          const body = lam.apply([cell(i)], args[1]);
          if (body === null) return null;
          const rc = this.flatCells(body, e, 'résultat de tree.map');
          if (rc === null) return null;
          if (gcR === -1) gcR = rc.length;
          else if (rc.length !== gcR) return this.unsup(e, `résultat de tree.map : ${rc.length} cellule(s) au slot ${i}, ${gcR} au premier — l'infer gate en amont (défensif)`);
          rCells.push(rc);
        }
        const cells: number[] = [];
        for (let i = 0; i < n; i++) {
          const live = cx.isSome(cell(n * gc + i)); // le BIT fc — JAMAIS isSome(e_i) (vivant-na légal post-map, §5)
          for (let c = 0; c < gcR; c++) cells.push(cx.select(live, rCells[i][c], NAc));
        }
        const deps = this.nodes[m].deps;
        for (let i = 0; i < 2 * n + 2; i++) cells.push(deps[n * gc + i]); // liens VERBATIM (node-ids copiés — la free-list reste valide, 0 nœud)
        return this.recordNode(treeCellNames(gcR, n), cells, e);
      }
      // ── S3.3 : fold/scanUp — catamorphisme en SHIFT-REDUCE sur le POST-ORDRE du tour.
      //    Pile de résultats à SENTINELLES PARALLÈLES (lane rsSent crisp — un R
      //    légitimement na reste une VALEUR, jamais confondu avec un marqueur) : à
      //    enter(X) on pousse une sentinelle ; à leave(X) les résultats AU-DESSUS de la
      //    dernière sentinelle sont EXACTEMENT les kidResults de X (ordre frères) —
      //    aucun childCount à précalculer. Les lanes au-delà de rsp sont MORTES (les
      //    lectures sont gardées j < rsp) : zéro nettoyage. ~4-6N³ (famille kid-batch). ──
      case 'fold': case 'scanUp': {
        if (args.length !== 2) return this.unsup(e, `${name} attend ((value, kidResults) -> R)`);
        const lam = this.lambdaOf(args[1], 2, `tree.${name}`, env);
        if (lam === null) return null;
        if (gc !== 1) return this.unsup(e, `${name} d'un élément COMPOSITE — l'infer gate en amont (défensif)`);
        const NAc = this.cst(NaN, e);
        const tour = this.eulerTourNet(sig, m, e);
        const STEPS = tour.enterVal.length;
        let rsVal: number[] = Array.from({ length: n }, () => NAc);
        let rsSent: number[] = Array.from({ length: n }, () => cx.cst(0));
        let rsp: number = cx.cst(0);
        const rAt: number[] = [], lAt: number[] = [];
        for (let st = 0; st < STEPS; st++) {
          // phase A — PUSH sentinelle à enter(X) (précède le reduce du même pas : feuille)
          const eIs = tour.enterIs[st];
          for (let j = 0; j < n; j++) {
            const at = cx.logic('and', eIs, cx.nz(cx.cmp('==', rsp, cx.cst(j)), cx.cst(0)));
            rsVal[j] = cx.select(at, NAc, rsVal[j]);
            rsSent[j] = cx.select(at, cx.cst(1), rsSent[j]);
          }
          rsp = cx.bin('+', rsp, eIs);
          // phase B — REDUCE à leave(L) : dernière sentinelle sous rsp, kids na-paddés
          const L = tour.leaveVal[st];
          const isLeave = cx.nz(cx.cmp('!=', L, cx.cst(n)), cx.cst(0));
          let ls = NAc;
          for (let j = 0; j < n; j++) {
            const isS = cx.logic('and', cx.nz(cx.cmp('<', cx.cst(j), rsp), cx.cst(0)), rsSent[j]);
            ls = cx.select(isS, cx.cst(j), ls); // ascendant : garde la DERNIÈRE
          }
          const k = cx.bin('-', cx.bin('-', rsp, ls), cx.cst(1));
          const kids: number[] = [];
          for (let j = 0; j < n; j++) {
            const pos = cx.bin('+', cx.bin('+', ls, cx.cst(1)), cx.cst(j));
            let v = NAc;
            // pos = ls+1+j ≥ j+1 (ls ≥ 0) : les lanes q ≤ j sont STATIQUEMENT inaccessibles
            for (let q = j + 1; q < n; q++) v = cx.select(cx.nz(cx.cmp('==', pos, cx.cst(q)), cx.cst(0)), rsVal[q], v);
            kids.push(cx.select(cx.nz(cx.cmp('<', cx.cst(j), k), cx.cst(0)), v, NAc));
          }
          let eX = NAc;
          for (let q = n - 1; q >= 0; q--) eX = cx.select(cx.nz(cx.cmp('==', L, cx.cst(q)), cx.cst(0)), cell(q), eX);
          const r = lam.apply([eX, this.recordNode(kids.map((_, j) => String(j)), kids, e)], args[1]);
          if (r === null) return null;
          if (this.isBundleNode(r)) return this.unsup(e, `${name} à résultat COMPOSITE — l'infer gate en amont (défensif)`);
          // S4-R5 (finding cross-famille, classe R3/R4) : belt du λ-résultat — ces kernels
          // catamorphes sont SANS SEED, aucun garde infer seed-vs-pas n'attrape le dec pur
          if (this.decOf.has(r)) return this.unsup(e, `${name} à résultat décimal — SCALAIRE f64 exigé (convertir avec toFloat, A11)`);
          const rS = this.sampled(r, e);
          rAt.push(rS); lAt.push(L);
          const nextVal: number[] = [], nextSent: number[] = [];
          for (let j = 0; j < n; j++) {
            const at = cx.logic('and', isLeave, cx.nz(cx.cmp('==', cx.cst(j), ls), cx.cst(0)));
            nextVal.push(cx.select(at, rS, rsVal[j]));
            nextSent.push(cx.select(at, cx.cst(0), rsSent[j]));
          }
          rsVal = nextVal; rsSent = nextSent;
          rsp = cx.select(isLeave, cx.bin('+', ls, cx.cst(1)), rsp);
        }
        if (name === 'fold') return rsVal[0]; // arbre vide : na (catamorphisme du vide, pin)
        const out: number[] = [];
        for (let i = 0; i < n; i++) {
          let v = NAc;
          for (let st = STEPS - 1; st >= 0; st--) v = cx.select(cx.nz(cx.cmp('==', lAt[st], cx.cst(i)), cx.cst(0)), rAt[st], v);
          out.push(v); // slot mort : jamais leave ⇒ na ✓ canonique
        }
        const deps = this.nodes[m].deps;
        for (let i = 0; i < 2 * n + 2; i++) out.push(deps[n * gc + i]); // liens VERBATIM
        return this.recordNode(treeCellNames(1, n), out, e);
      }
      // ── S3.4 : scanDown — accumulation héritée INTRINSÈQUE (pré-ordre) : pile d'ACCS
      //    PARALLÈLE au tour (le top de la pile du tour EST le parent au moment d'enter) ;
      //    racine : parentAcc = SEED (pin spec) ; C composite LÉGAL (le seed est le
      //    TEMPLATE — rebuildLike). ~tour + 15N²·|C| (famille légère). ──
      case 'scanDown': {
        if (args.length !== 3) return this.unsup(e, 'scanDown attend (seed, (parentAcc, v) -> C)');
        // ST9 (statué owner 2026-07-27) : les args-DONNÉES s'abaissent AVANT lambdaOf — l'adoption {data} abaisse le corps À LA SONDE : l'ordre seed-avant-corps préserve l'identité k<id> des scripts pré-P1-a à corps-bloc (wrap)
        const seedN = this.expr(args[1].value, env);
        if (seedN === null) return null;
        const lam = this.lambdaOf(args[2], 2, 'tree.scanDown', env);
        if (lam === null) return null;
        if (gc !== 1) return this.unsup(e, 'scanDown d\'un élément COMPOSITE — l\'infer gate en amont (défensif)');
        const seedIsBundle = this.isBundleNode(seedN);
        const seedCells = this.flatCells(seedN, e, 'seed de scanDown');
        if (seedCells === null) return null;
        const cc = seedCells.length;
        const NAc = this.cst(NaN, e);
        const tour = this.eulerTourNet(sig, m, e);
        const STEPS = tour.enterVal.length;
        const down = (st: number): number => (st < STEPS - 1 ? cx.nz(cx.cmp('==', cx.bin('-', tour.spAt[st + 1], tour.spAt[st]), cx.cst(1)), cx.cst(0)) : cx.cst(0));
        const accStk: number[][] = Array.from({ length: n }, () => Array.from({ length: cc }, () => NAc));
        const cAt: number[][] = [];
        for (let st = 0; st < STEPS; st++) {
          const sp0 = cx.nz(cx.cmp('==', tour.spAt[st], cx.cst(0)), cx.cst(0));
          const parentAcc: number[] = [];
          for (let c = 0; c < cc; c++) {
            let top = NAc;
            for (let k = n - 1; k >= 0; k--) top = cx.select(cx.nz(cx.cmp('==', tour.spAt[st], cx.cst(k + 1)), cx.cst(0)), accStk[k][c], top);
            parentAcc.push(cx.select(sp0, seedCells[c], top));
          }
          let eX = NAc;
          for (let q = n - 1; q >= 0; q--) eX = cx.select(cx.nz(cx.cmp('==', tour.enterVal[st], cx.cst(q)), cx.cst(0)), cell(q), eX);
          const accB = seedIsBundle ? this.rebuildLike(seedN, parentAcc, { i: 0 }, e) : parentAcc[0];
          if (accB === null) return null;
          const r = lam.apply([accB, eX], args[2]);
          if (r === null) return null;
          const rc = this.flatCells(r, e, 'pas de scanDown');
          if (rc === null) return null;
          if (rc.length !== cc) return this.unsup(e, `pas de scanDown : ${rc.length} cellule(s), le seed en a ${cc} — l'infer gate en amont (défensif)`);
          cAt.push(rc);
          const dn = down(st);
          for (let k = 0; k < n; k++) {
            const at = cx.logic('and', dn, cx.nz(cx.cmp('==', tour.spAt[st], cx.cst(k)), cx.cst(0)));
            for (let c = 0; c < cc; c++) accStk[k][c] = cx.select(at, rc[c], accStk[k][c]);
          }
        }
        const out: number[] = [];
        for (let i = 0; i < n; i++) {
          for (let c = 0; c < cc; c++) {
            let v = NAc;
            for (let st = STEPS - 1; st >= 0; st--) v = cx.select(cx.nz(cx.cmp('==', tour.enterVal[st], cx.cst(i)), cx.cst(0)), cAt[st][c], v);
            out.push(v); // mort : jamais entré ⇒ na canonique
          }
        }
        const deps = this.nodes[m].deps;
        for (let i = 0; i < 2 * n + 2; i++) out.push(deps[n * gc + i]); // liens VERBATIM
        return this.recordNode(treeCellNames(cc, n), out, e);
      }
      // ── S3.4 : scanDownBatch — allocation PAR-LE-PARENT (contrat SCELLÉ §3.5) : le
      //    parent voit le LOT kids et rend vec(C, B) ; lecture PAR INDEX ; densité
      //    count == nbKids ET pushPos == nbKids sinon lot REJETÉ pour CE nœud (enfants
      //    ← seed, règle 1) ; la racine REÇOIT seed tel quel. Pile de LOTS (N·|C| par
      //    niveau, 2N³·|C| — kid-batch assumé) + APPARIEMENT PAR SLOT (pile kidSlots). ──
      case 'scanDownBatch': {
        if (args.length !== 3) return this.unsup(e, 'scanDownBatch attend (seed, (parentAcc, v, kids) -> vec(C, B))');
        // ST9 (statué owner 2026-07-27) : les args-DONNÉES s'abaissent AVANT lambdaOf — l'adoption {data} abaisse le corps À LA SONDE : l'ordre seed-avant-corps préserve l'identité k<id> des scripts pré-P1-a à corps-bloc (wrap)
        const seedN = this.expr(args[1].value, env);
        if (seedN === null) return null;
        const lam = this.lambdaOf(args[2], 3, 'tree.scanDownBatch', env);
        if (lam === null) return null;
        if (gc !== 1) return this.unsup(e, 'scanDownBatch d\'un élément COMPOSITE — l\'infer gate en amont (défensif)');
        const seedIsBundle = this.isBundleNode(seedN);
        const seedCells = this.flatCells(seedN, e, 'seed de scanDownBatch');
        if (seedCells === null) return null;
        const cc = seedCells.length;
        const NAc = this.cst(NaN, e);
        const tour = this.eulerTourNet(sig, m, e);
        const STEPS = tour.enterVal.length;
        const down = (st: number): number => (st < STEPS - 1 ? cx.nz(cx.cmp('==', cx.bin('-', tour.spAt[st + 1], tour.spAt[st]), cx.cst(1)), cx.cst(0)) : cx.cst(0));
        const lotStk: number[][] = Array.from({ length: n }, () => Array.from({ length: n * cc }, () => NAc));
        // S3-R1 MAJOR : la lecture du lot se fait par APPARIEMENT DE SLOT — une pile
        // kidSlots PARALLÈLE au lot (les slots-enfants du parent, ordre children) et
        // acc(X)[c] = l'élément du lot dont le kidSlot == X. Le contrat « lecture PAR
        // INDEX » est honoré par construction (ret[j] ↔ children[j] figé au push) et la
        // comptabilité de rang par deltas de pile DISPARAÎT (le pop-then-side la
        // double-incrémentait : l'enfant de rang ≥1 suivant un frère à sous-arbre
        // recevait na — le cas treemap usuel ; + pop multi-niveaux et off-by-one de
        // restauration latents, tous morts avec elle).
        const kidStk: number[][] = Array.from({ length: n }, () => Array.from({ length: n }, () => NAc));
        const accAt: number[][] = [];
        for (let st = 0; st < STEPS; st++) {
          const sp0 = cx.nz(cx.cmp('==', tour.spAt[st], cx.cst(0)), cx.cst(0));
          const X0 = tour.enterVal[st];
          // acc(X) = seed à la racine ; sinon Σ_j select(kidSlotsTop[j] == X, lotTop[j·cc+c])
          const acc: number[] = [];
          for (let c = 0; c < cc; c++) {
            let fromLot = NAc;
            for (let k = n - 1; k >= 0; k--) {
              let el2 = NAc;
              for (let j = n - 1; j >= 0; j--) el2 = cx.select(cx.nz(cx.cmp('==', kidStk[k][j], X0), cx.cst(0)), lotStk[k][j * cc + c], el2);
              fromLot = cx.select(cx.nz(cx.cmp('==', tour.spAt[st], cx.cst(k + 1)), cx.cst(0)), el2, fromLot);
            }
            acc.push(cx.select(sp0, seedCells[c], fromLot));
          }
          accAt.push(acc);
          // valeurs des ENFANTS de X (chaîne fc/ns — le lot d'entrée du λ)
          const X = tour.enterVal[st];
          let eX = NAc;
          for (let q = n - 1; q >= 0; q--) eX = cx.select(cx.nz(cx.cmp('==', X, cx.cst(q)), cx.cst(0)), cell(q), eX);
          const kidSlots: number[] = [];
          let kc = (() => { let a = NAc; for (let j = n - 1; j >= 0; j--) a = cx.select(cx.nz(cx.cmp('==', X, cx.cst(j)), cx.cst(0)), cell(n * gc + j), a); return a; })();
          for (let j = 0; j < n; j++) {
            kidSlots.push(kc);
            kc = (() => { let a = NAc; for (let q = n - 1; q >= 0; q--) a = cx.select(cx.nz(cx.cmp('==', kc, cx.cst(q)), cx.cst(0)), cell(n * gc + n + q), a); return a; })();
          }
          const kidVals: number[] = kidSlots.map((ks) => {
            let v = NAc;
            for (let q = n - 1; q >= 0; q--) v = cx.select(cx.nz(cx.cmp('==', ks, cx.cst(q)), cx.cst(0)), cell(q), v);
            return v;
          });
          const nbKids = kidSlots.reduce((a, ks) => cx.bin('+', a, cx.nz(cx.cmp('<', ks, cx.cst(n)), cx.cst(0))), cx.cst(0));
          const accB = seedIsBundle ? this.rebuildLike(seedN, acc, { i: 0 }, e) : acc[0];
          if (accB === null) return null;
          const r = lam.apply([accB, eX, this.recordNode(kidVals.map((_, j) => String(j)), kidVals, e)], args[2]);
          if (r === null) return null;
          if (!this.isBundleNode(r)) return this.unsup(e, 'le pas de scanDownBatch rend un vec — l\'infer gate en amont (défensif)');
          const rB = this.asRecordBundle(r, e);
          if (rB === null) return null;
          const retDeps = this.nodes[rB].deps;
          const B = retDeps.length / cc;
          if (!Number.isInteger(B)) return this.unsup(e, `lot de scanDownBatch : ${retDeps.length} cellule(s) pour |C| = ${cc} — l'infer gate en amont (défensif)`);
          // CONTRAT SCELLÉ : count == nbKids ET position-de-push == nbKids (préfixe DENSE —
          // un na interne COMPENSÉ ou un surplus de queue REJETTE, jamais un layout troué)
          const elSome: number[] = [];
          for (let j = 0; j < B; j++) {
            let sm = cx.cst(0);
            for (let c = 0; c < cc; c++) sm = cx.logic('or', sm, cx.isSome(this.sampled(retDeps[j * cc + c], e)));
            elSome.push(sm); // is_some(composite) = OR des cellules (F4)
          }
          let cnt = cx.cst(0);
          for (let j = 0; j < B; j++) cnt = cx.bin('+', cnt, elSome[j]);
          let suf = cx.cst(1); // suffixe-na depuis la droite ; pushPos = Σ (1 − suf)
          let pushPos = cx.cst(0);
          for (let j = B - 1; j >= 0; j--) {
            suf = cx.logic('and', suf, cx.bin('-', cx.cst(1), elSome[j]));
            pushPos = cx.bin('+', pushPos, cx.bin('-', cx.cst(1), suf));
          }
          const okCnt = cx.nz(cx.cmp('==', cnt, nbKids), cx.cst(0));
          const okPos = cx.nz(cx.cmp('==', pushPos, nbKids), cx.cst(0));
          const accept = cx.logic('and', okCnt, okPos);
          // lot STOCKÉ : accepté = ret par-index ; rejeté = SEED broadcast (enfants ← seed)
          const lot: number[] = [];
          for (let j = 0; j < n; j++) {
            for (let c = 0; c < cc; c++) {
              const rv = j < B ? this.sampled(retDeps[j * cc + c], e) : NAc;
              lot.push(cx.select(accept, rv, seedCells[c]));
            }
          }
          const dn = down(st);
          for (let k = 0; k < n; k++) {
            const at = cx.logic('and', dn, cx.nz(cx.cmp('==', tour.spAt[st], cx.cst(k)), cx.cst(0)));
            for (let idx = 0; idx < n * cc; idx++) lotStk[k][idx] = cx.select(at, lot[idx], lotStk[k][idx]);
            for (let j = 0; j < n; j++) kidStk[k][j] = cx.select(at, kidSlots[j], kidStk[k][j]);
          }
        }
        const out: number[] = [];
        for (let i = 0; i < n; i++) {
          for (let c = 0; c < cc; c++) {
            let v = NAc;
            for (let st = STEPS - 1; st >= 0; st--) v = cx.select(cx.nz(cx.cmp('==', tour.enterVal[st], cx.cst(i)), cx.cst(0)), accAt[st][c], v);
            out.push(v);
          }
        }
        const deps = this.nodes[m].deps;
        for (let i = 0; i < 2 * n + 2; i++) out.push(deps[n * gc + i]);
        return this.recordNode(treeCellNames(cc, n), out, e);
      }
      default:
        return this.unsup(e, `« ${name} » n'est pas une op Tree de la tranche S3.4 — l'infer gate en amont (défensif)`);
    }
  }

  /** S4 Deque(κ,N) — anneau D1 (plan S4-DEQUE-PLAN D-2/D-4) : lecteurs O(1) sur ln@ ;
   *  peek·at = gather modulaire (≈3N). hd/ln na-gardés nz(·,0) — le deque DÉGRADÉ
   *  (cellules toutes-na) EST le vide canonique, total (règle 1 §4). peek NU : la
   *  canonicité D1 (cellules hors fenêtre = na) rend peek(vide)=na sans garde — y
   *  compris peekBack à pos négative (det_fmod garde le signe : −1%N=−1, aucun slot ne
   *  matche ⇒ na) ; at(i) DOIT être fenêtre-gardé (0≤i<ln) : pour i≥ln le modulo
   *  wrapperait sur un slot VIVANT (alias plein-tour). L'occupation ne lit JAMAIS les
   *  e-cellules (doctrine (d) : un composite tout-na est STOCKÉ — ln fait foi). */
  private dequeOp(name: string, sig: ContainerSig, m: number, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const cx = this.netCtx(e);
    const n = sig.n;
    if (name === 'cap') {
      if (args.length !== 1) return this.unsup(e, 'cap() ne prend aucun argument');
      return this.cst(n, e);
    }
    if (sig.kCells === null && name !== 'pushBack' && name !== 'pushFront') { // push* = DONNEUSES (§5.2) : passent, concrétisent depuis x
      return this.unsup(e, `${name} sur un container au kind encore ⊥ — l'infer gate en amont (défensif)`);
    }
    const gc = sig.gCells as number; // null ssi marqueur — seuls push* y arrivent (isMarker branch)
    const deps = this.nodes[m].deps;
    const cell = (idx: number): number => this.sampled(deps[idx], e);
    const hd0 = (): number => cx.nz(cell(n * gc), cx.cst(0));
    const ln0 = (): number => cx.nz(cell(n * gc + 1), cx.cst(0));
    const mod = (x: number): number => this.node({ op: 'bin', o: '%' }, [x, this.cst(n, e)], e, 'propagate');
    // gather d'UN slot scalaire à position runtime (≈3N) — cases gc==1 seulement (peek/at/fold/where)
    const gatherCell = (pos: number): number => {
      let acc = this.cst(NaN, e);
      for (let j = n - 1; j >= 0; j--) acc = cx.select(cx.nz(cx.cmp('==', pos, cx.cst(j)), cx.cst(0)), cell(j), acc);
      return acc;
    };
    // dé-rotation w[j] = élément logique j (gather NU ×N ≈ 3N² — la canonicité D1 rend
    // les j ≥ ln na GRATUITEMENT : (hd+j)%N pointe alors un slot physique HORS fenêtre = na)
    const deRotate = (): number[] => {
      const hdD = hd0();
      const w: number[] = [];
      for (let j = 0; j < n; j++) w.push(gatherCell(mod(cx.bin('+', hdD, cx.cst(j)))));
      return w;
    };
    switch (name) {
      case 'count': {
        if (args.length !== 1) return this.unsup(e, 'count() ne prend aucun argument');
        return ln0(); // O(1) crisp — l'occupation VIT sur ln (D-2)
      }
      case 'isEmpty': {
        if (args.length !== 1) return this.unsup(e, 'isEmpty() ne prend aucun argument');
        return cx.nz(cx.cmp('==', ln0(), cx.cst(0)), cx.cst(0));
      }
      case 'isFull': {
        if (args.length !== 1) return this.unsup(e, 'isFull() ne prend aucun argument');
        return cx.nz(cx.cmp('==', ln0(), cx.cst(n)), cx.cst(0));
      }
      // ── S4.2 : point-ops bi-bout — UN SEUL bit `ok` gate hd', ln' ET l'écriture (D-3 :
      //    ln n'avance jamais sans son write) ; push* DONNEUSES (base marqueur = vide
      //    canonique tout-na, géométrie de x — miroir insertChild §5.2) ; pop* NETTOIE le
      //    slot sorti (canonicité D1 « hors fenêtre = na » — le kill-vector : peekBack
      //    après popBack+popFront lirait le slot SALE) ; plein/vide/na-scalaire ⇒
      //    INCHANGÉ silencieux (règle 1 §4) ; x byte-PRÉSERVÉ (jamais canonisé — miroir
      //    valeurs Tree, dénormales/−0 intacts). ──
      case 'pushBack': case 'pushFront': {
        if (args.length !== 2) return this.unsup(e, `${name} attend (x)`);
        const xN = this.expr(args[1].value, env);
        if (xN === null) return null;
        const xCells = this.flatCells(xN, e, `valeur de ${name}`); // belt décimale A11
        if (xCells === null) return null;
        const NAc = this.cst(NaN, e);
        const isMarker = sig.kCells === null;
        const g2 = isMarker ? xCells.length : gc;
        if (!isMarker && xCells.length !== gc) return this.unsup(args[1], `valeur de ${name} : ${xCells.length} cellule(s), le deque en a ${gc} — l'infer gate en amont (défensif)`);
        const cellAt = (idx: number): number => (isMarker ? NAc : cell(idx));
        const hdD = cx.nz(cellAt(n * g2), cx.cst(0));
        const lnD = cx.nz(cellAt(n * g2 + 1), cx.cst(0));
        let ok = cx.nz(cx.cmp('<', lnD, cx.cst(n)), cx.cst(0)); // plein ⇒ inchangé (éviction EXPLICITE §3.2)
        if (!this.isBundleNode(xN)) ok = cx.logic('and', ok, cx.isSome(xCells[0])); // DENSE : le na SCALAIRE n'est pas un élément ; composite (même tout-na) STOCKÉ — doctrine (d)
        const hdNew = name === 'pushFront' ? mod(cx.bin('+', hdD, cx.cst(n - 1))) : hdD; // hd−1 mod N, jamais négatif
        const wpos = name === 'pushFront' ? hdNew : mod(cx.bin('+', hdD, lnD));
        const cells: number[] = [];
        for (let i = 0; i < n; i++) {
          const isW = cx.logic('and', ok, cx.nz(cx.cmp('==', cx.cst(i), wpos), cx.cst(0)));
          for (let c = 0; c < g2; c++) cells.push(cx.select(isW, xCells[c], cellAt(i * g2 + c)));
        }
        cells.push(cx.select(ok, hdNew, hdD)); // hd' (pushBack : hdNew ≡ hdD — select DCE-trivial)
        cells.push(cx.bin('+', lnD, ok)); // ln' = ln + ok (crisp 0/1, cellule SOME — re-canonise le dégradé)
        return this.recordNode(dequeCellNames(g2, n), cells, e);
      }
      case 'popFront': case 'popBack': {
        if (args.length !== 1) return this.unsup(e, `${name}() ne prend aucun argument`);
        const NAc = this.cst(NaN, e);
        const hdD = hd0(), lnD = ln0();
        const ok = cx.nz(cx.cmp('>', lnD, cx.cst(0)), cx.cst(0)); // vide ⇒ inchangé, silencieux (§3.2 — la valeur se lit par peek*)
        const cpos = name === 'popFront' ? hdD : mod(cx.bin('-', cx.bin('+', hdD, lnD), cx.cst(1)));
        const cells: number[] = [];
        for (let i = 0; i < n; i++) {
          const isC = cx.logic('and', ok, cx.nz(cx.cmp('==', cx.cst(i), cpos), cx.cst(0)));
          for (let c = 0; c < gc; c++) cells.push(cx.select(isC, NAc, cell(i * gc + c))); // NETTOIE (canonicité D1)
        }
        cells.push(name === 'popFront' ? cx.select(ok, mod(cx.bin('+', hdD, cx.cst(1))), hdD) : hdD); // hd'
        cells.push(cx.bin('-', lnD, ok)); // ln' = ln − ok
        return this.recordNode(dequeCellNames(gc, n), cells, e);
      }
      case 'toVec': {
        // S5.1 : le pivot §4 — dé-rotation publique (deRotate S4.4) ; préfixe dense [0,ln)
        // + queue na = vec CANONIQUE (les j ≥ ln sont na par canonicité D1, 0 garde)
        if (args.length !== 1) return this.unsup(e, 'toVec() ne prend aucun argument');
        if (gc !== 1) return this.unsup(e, `toVec sur élément composite — l'infer gate en amont (défensif, structGate R6)`);
        const w = deRotate();
        return this.recordNode(w.map((_, j) => String(j)), w, e);
      }
      case 'peekFront': case 'peekBack': case 'at': {
        if (gc !== 1) return this.unsup(e, `${name} sur élément composite — l'infer gate en amont (défensif, structGate R6)`);
        const NAc = this.cst(NaN, e);
        if (name === 'peekFront') {
          if (args.length !== 1) return this.unsup(e, 'peekFront() ne prend aucun argument');
          return gatherCell(hd0());
        }
        if (name === 'peekBack') {
          if (args.length !== 1) return this.unsup(e, 'peekBack() ne prend aucun argument');
          return gatherCell(mod(cx.bin('-', cx.bin('+', hd0(), ln0()), cx.cst(1))));
        }
        if (args.length !== 2) return this.unsup(e, 'at attend (i)');
        const i = this.expr(args[1].value, env);
        if (i === null) return null;
        if (this.isBundleNode(i)) return this.unsup(args[1], `l'indice de at : SCALAIRE exigé — l'infer gate en amont (défensif, R5)`);
        if (this.decOf.has(i)) return this.unsup(args[1], 'at : index décimal — convertir avec toFloat (A11)'); // S4-R3 #1
        const iN = this.sampled(i, e);
        const guard = cx.logic('and',
          cx.nz(cx.cmp('>=', iN, cx.cst(0)), cx.cst(0)),
          cx.nz(cx.cmp('<', iN, ln0()), cx.cst(0)));
        return cx.select(guard, gatherCell(mod(cx.bin('+', hd0(), iN))), NAc);
      }
      // ── S4.4 : balayages (D-5/D-6/D-7) ──
      case 'map': {
        // IN-PLACE slot-wise (D-5 — 0 dé-rotation, N(|λ|+7) vs ~6N²) : e'_i =
        // select(inWindow(i), f(e_i), na), inWindow = ((i−hd+N)%N) < ln ; hd/ln VERBATIM
        // (structure-préservante). VIVANT-na pinné (miroir tree.map) : f→na sur un vivant
        // reste PRÉSENT (l'occupation vit sur ln). Le select garantit hors-fenêtre = na
        // (f sur cellule morte jamais exposée). Dégradé : hd/ln verbatim na → reste dégradé.
        if (args.length !== 2) return this.unsup(e, 'map attend ((x) -> r)');
        if (gc !== 1) return this.unsup(e, 'map d\'un élément COMPOSITE — l\'infer gate en amont (défensif)');
        const NAc = this.cst(NaN, e);
        const hdD = hd0(), lnD = ln0();
        // ST9 complété (R18 F-4) : lambdaOf APRÈS les nœuds structurels — le corps adopté
        // se plaçait avant NAc/hd/ln et décalait l'identité k<id> vs pré-P1-a
        const lam = this.lambdaOf(args[1], 1, 'deque.map', env);
        if (lam === null) return null;
        const rCells: number[][] = [];
        let gcR = -1;
        for (let i = 0; i < n; i++) {
          const body = lam.apply([cell(i)], args[1]);
          if (body === null) return null;
          const rc = this.flatCells(body, e, 'résultat de deque.map');
          if (rc === null) return null;
          if (gcR === -1) gcR = rc.length;
          else if (rc.length !== gcR) return this.unsup(e, `résultat de deque.map : ${rc.length} cellule(s) au slot ${i}, ${gcR} au premier — l'infer gate en amont (défensif)`);
          rCells.push(rc);
        }
        const cells: number[] = [];
        for (let i = 0; i < n; i++) {
          const inW = cx.nz(cx.cmp('<', mod(cx.bin('-', cx.cst(i + n), hdD)), lnD), cx.cst(0));
          for (let c = 0; c < gcR; c++) cells.push(cx.select(inW, rCells[i][c], NAc));
        }
        cells.push(deps[n * gc], deps[n * gc + 1]); // hd/ln VERBATIM (node-ids copiés, 0 nœud)
        return this.recordNode(dequeCellNames(gcR, n), cells, e);
      }
      case 'fold': {
        // dé-rotation + pli linéaire front→back NA-SKIP par VALEUR (D-6 : un vivant-na
        // créé par map est SAUTÉ — pli par valeur-présence, cohérent avec la face vec
        // sur les mêmes valeurs ; count(=ln) ≠ nb-pliés dans ce seul cas exotique).
        if (args.length !== 3) return this.unsup(e, 'fold attend (seed, (acc, x) -> acc)');
        // ST9 (statué owner 2026-07-27) : les args-DONNÉES s'abaissent AVANT lambdaOf — l'adoption {data} abaisse le corps À LA SONDE : l'ordre seed-avant-corps préserve l'identité k<id> des scripts pré-P1-a à corps-bloc (wrap)
        const seedN = this.expr(args[1].value, env);
        if (seedN === null) return null;
        const lam = this.lambdaOf(args[2], 2, 'deque.fold', env);
        if (lam === null) return null;
        if (gc !== 1) return this.unsup(e, 'fold d\'un élément COMPOSITE — l\'infer gate en amont (défensif)');
        // S4-R4 #1 : belt du seed (miroir fold container :2663 — un seed dec CUIT crashait
        // les 3 moteurs « op dec non interprété » ; le seed bundle est gaté infer, défensif ici)
        if (this.isBundleNode(seedN) || this.decOf.has(seedN)) {
          return this.unsup(args[1], 'seed de fold deque : SCALAIRE exigé (décimal — convertir avec toFloat, A11)');
        }
        const w = deRotate();
        let acc = this.sampled(seedN, e);
        for (let j = 0; j < n; j++) {
          const body = lam.apply([acc, w[j]], args[2]);
          if (body === null) return null;
          acc = cx.select(cx.isSome(w[j]), body, acc);
        }
        return acc;
      }
      case 'where': {
        // dé-rotation + pred CRISP + compaction rank-prefix PARTAGÉE (Deque.of), hd'=0
        // (D-7, as-built pin). keep = isSome(w) ∧ truthy0(pred) — patron S2 :
        // pred na = FAUX (retiré) ; le fantôme hors-fenêtre (λ constante vraie) tué par
        // isSome ; le vivant-na retiré par les DEUX (where RETIRE — sa valeur na ne
        // matche jamais).
        if (args.length !== 2) return this.unsup(e, 'where attend ((x) -> pred)');
        if (gc !== 1) return this.unsup(e, 'where d\'un élément COMPOSITE — l\'infer gate en amont (défensif)');
        const w = deRotate();
        // ST9 complété (R18 F-4) : lambdaOf APRÈS deRotate — miroir deque.map
        const lam = this.lambdaOf(args[1], 1, 'deque.where', env);
        if (lam === null) return null;
        const keep: number[] = [];
        for (let j = 0; j < n; j++) {
          const body = lam.apply([w[j]], args[1]);
          if (body === null) return null;
          // S4-R4 #2 : belt du prédicat (miroir set.where — un pred dec/bundle CUIT
          // crashait les 3 moteurs). c16-F-5 : chaque bras NOMME SA cause (le message
          // unique disait « décimal » pour un record — classe menteur ST12).
          if (this.isBundleNode(body)) {
            return this.unsup(args[1], 'prédicat de where deque : SCALAIRE exigé (un bundle record/vec/variant se projette d\'abord)');
          }
          if (this.decOf.has(body)) {
            return this.unsup(args[1], 'prédicat de where deque : SCALAIRE exigé (décimal — convertir avec toFloat, A11)');
          }
          keep.push(cx.logic('and', cx.isSome(w[j]), cx.nz(body, cx.cst(0))));
        }
        return this.recordNode(dequeCellNames(1, n), this.compactDequeCells(cx, w, keep, n, e), e);
      }
      default:
        return this.unsup(e, `« ${name} » n'est pas une op Deque de la tranche S4 — l'infer gate en amont (défensif)`); // R6 NIT : label sans numéro de sous-étape (il datait de S4.1)
    }
  }

  /** S5.4 : auto-PONT §8 « C.of(foldable) » — un arg CONTAINER concret est projeté par
   *  SON réseau toVec (containerOp) avant le ctor ; marqueur ⊥ = unsup honnête ; non-container
   *  = rendu tel quel (la suite valide la route vec). */
  private bridgeOfArg(what: string, vN: number, e: { from: number; to: number }, arg: Arg, env: Map<string, number>): number | null {
    const o = this.nodes[vN].o;
    if (o.op !== 'record') return vN;
    const sig = containerSigOf(o.fields);
    if (sig === null) return vN;
    if (sig.kCells === null) {
      return this.unsup(arg, `${what} d'un container au kind encore ⊥ (C.empty non concrétisé) — donnez-lui une première écriture avant la conversion`);
    }
    return this.containerOp('toVec', sig, vN, e, [arg], env);
  }

  /** S5.2 : le réseau PARTAGÉ de Set.of(v) / v.toSet() — belt décimal IMMÉDIAT (leçon
   *  R3/R4 : tout writer belte), canonCellNet par cellule (hygiène clé −0 — les éléments
   *  d'un vec ne sont PAS canoniques, contrairement aux clés stockées), puis setFromLane
   *  (tri Batcher (clé, slot) stable + dedup dernier-gagne + compact — S2.4 verbatim).
   *  cap résultat = N source (§8). */
  private vecToSetNet(what: string, e: { from: number; to: number }, arg: Arg, env: Map<string, number>): number | null {
    const cx = this.netCtx(e);
    const vN0 = this.expr(arg.value, env);
    if (vN0 === null) return null;
    const vN = this.bridgeOfArg(what, vN0, e, arg, env); // S5.4 : container → toVec d'abord (§8)
    if (vN === null) return null;
    // pont tiré ⇒ le bundle EST déjà la forme vec (deps = cellules) — vecElems re-vérifierait
    // la ROUTE sur l'expr SOURCE (kind container) et mentirait « attend un vec »
    const elems = vN !== vN0 ? this.nodes[vN].deps.map((d) => this.sampled(d, e)) : this.vecElems(vN, arg.value, e, what);
    if (elems === null) return null;
    for (const d of this.nodes[vN].deps) {
      if (this.decOf.has(d)) return this.unsup(arg, `${what} : cellule décimale — convertir avec toFloat (A11)`);
    }
    const n = elems.length;
    if (n < 1 || n > this.nMax) return this.unsup(arg, `${what} : source de ${n} élément(s) — 0 < N ≤ ${this.nMax} exigé`);
    return this.setFromLane(cx, elems.map((s) => canonCellNet(cx, s)), n, e);
  }

  /** S5.3 : Map.of(pairs) — vec(record{key, val}, M) champs EXACTS (miroir entries, le
   *  round-trip Map.of(m.toVec()) ≡ m) → clés canonisées + beltées, valeurs BRUTES
   *  beltées → mapFromLanes (dernière-gagne §8). */
  private mapOfCtor(e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const cx = this.netCtx(e);
    if (args.length !== 1) return this.unsup(e, 'Map.of attend (pairs) — un vec de records {key, val}');
    let vN = this.expr(args[0].value, env);
    if (vN === null) return null;
    vN = this.bridgeOfArg('Map.of', vN, e, args[0], env); // S5.4 : Map.of(m) ≡ Map.of(m.toVec()) — round-trip direct
    if (vN === null) return null;
    const o = this.nodes[vN].o;
    if (o.op !== 'record') return this.unsup(args[0], 'Map.of attend un vec LITTÉRAL de records {key, val} (§8)');
    const deps = this.nodes[vN].deps;
    const m = deps.length;
    if (m < 1 || m > this.nMax) return this.unsup(args[0], `Map.of : source de ${m} paire(s) — 0 < N ≤ ${this.nMax} exigé`);
    const keys: number[] = [], vals: number[] = [];
    for (let i = 0; i < m; i++) {
      const pr = this.asRecordBundle(this.sampled(deps[i], e), e);
      if (pr === null) return null;
      const po = this.nodes[pr].o;
      if (po.op !== 'record' || po.fields.length !== 2 || po.fields[0] !== 'key' || po.fields[1] !== 'val') {
        return this.unsup(args[0], `Map.of : chaque paire est un record {key, val} EXACT (reçu ${po.op === 'record' ? `{${po.fields.join(', ')}}` : 'un scalaire'}) — miroir entries §8`);
      }
      const kD = this.nodes[pr].deps[0], vD = this.nodes[pr].deps[1];
      if (this.decOf.has(kD) || this.decOf.has(vD)) return this.unsup(args[0], 'Map.of : cellule décimale — convertir avec toFloat (A11)');
      keys.push(canonCellNet(cx, this.sampled(kD, e)));
      vals.push(this.sampled(vD, e));
    }
    return this.mapFromLanes(cx, keys, vals, m, e);
  }

  /** S4.3 : Deque.of(v) — compaction NA-SAUTÉE stable O(N²) (D-8) : rank_j = Σ_{k<j} occ_k
   *  (préfixe incrémental N nœuds) ; out_i = l'élément j tel que occ_j ∧ rank_j == i (N²
   *  selects, ordre source PRÉSERVÉ) ; hd = 0, ln = Σ occ. Valeurs byte-PRÉSERVÉES (jamais
   *  canonisées — dénormales/−0 intacts). Source toute-na ⇒ VIDE canonique (out tous na,
   *  ln = 0). El scalaire v1 (l'infer gate structGate en amont). */
  private dequeOfCtor(e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const cx = this.netCtx(e);
    if (args.length !== 1) return this.unsup(e, 'Deque.of attend (v)');
    const vN0 = this.expr(args[0].value, env);
    if (vN0 === null) return null;
    const vN = this.bridgeOfArg('Deque.of', vN0, e, args[0], env); // S5.4 : container → toVec d'abord (§8)
    if (vN === null) return null;
    const elems = vN !== vN0 ? this.nodes[vN].deps.map((d) => this.sampled(d, e)) : this.vecElems(vN, args[0].value, e, 'Deque.of');
    if (elems === null) return null;
    // S4-R3 #1 : belt décimal A11 — Deque.of était le SEUL writer sans belt (les cellules
    // dec CUITES rendaient « op dec non interprété » aux lecteurs : mauvaise couche,
    // non-récupérable même par map(toFloat)). Miroir flatCells :1347.
    for (const d of this.nodes[vN].deps) {
      if (this.decOf.has(d)) return this.unsup(args[0], 'Deque.of : cellule décimale — convertir avec toFloat (A11)');
    }
    const n = elems.length;
    if (n < 1 || n > this.nMax) return this.unsup(args[0], `Deque.of : source de ${n} élément(s) — 0 < N ≤ ${this.nMax} exigé`);
    const occ: number[] = elems.map((s) => cx.isSome(s));
    return this.recordNode(dequeCellNames(1, n), this.compactDequeCells(cx, elems, occ, n, e), e);
  }

  /** Compaction rank-prefix STABLE vers cellules deque hd=0 (partagée Deque.of / where —
   *  D-8) : rank_j = Σ_{k<j} occ_k (préfixe incrémental N nœuds) ; out_i = l'élément j tel
   *  que occ_j ∧ rank_j == i (N² selects, ordre PRÉSERVÉ) ; hd = 0, ln = rank_N. occ DOIT
   *  être crisp 0/1 (le rank en dépend — isSome/logic les rendent tels). */
  private compactDequeCells(cx: NetCtx, elems: readonly number[], occ: readonly number[], n: number, e: { from: number; to: number }): number[] {
    const NAc = this.cst(NaN, e);
    const rank: number[] = [cx.cst(0)];
    for (let j = 0; j < n; j++) rank.push(cx.bin('+', rank[j], occ[j])); // rank[n] = ln
    const cells: number[] = [];
    for (let i = 0; i < n; i++) {
      let acc = NAc;
      for (let j = n - 1; j >= 0; j--) {
        acc = cx.select(cx.logic('and', occ[j], cx.nz(cx.cmp('==', rank[j], cx.cst(i)), cx.cst(0))), elems[j], acc);
      }
      cells.push(acc);
    }
    cells.push(cx.cst(0)); // hd = 0 (compacté)
    cells.push(rank[n]); // ln = Σ occ (crisp)
    return cells;
  }

  /** S3.1b : Tree.node(x, kid1, …) — pool par OFFSETS STATIQUES (racine slot 0, kid j à
   * off_j = 1+ΣNi). Liens kid lus AVEC les défauts DU KID puis re-adressés (R2 F8) :
   * remap(v) = select(v == Nk, N, v + off) — un fc na (slot libre, T1 amendé) TRAVERSE na
   * (cond na ⇒ select na) ; le kid DÉGRADÉ tout-na ≡ kid vide par les mêmes défauts.
   * Chaîne de frères = racines des kids NON-VIDES (kid vide SAUTÉ, ses slots libres).
   * Free-list du résultat = index CROISSANT (pin as-built, cohérent Tree.empty) via
   * suffix-scan nextFree. Hygiène §5 : x runtime-na (κ SCALAIRE) ⇒ arbre VIDE canonique
   * tout-na (gate global) ; x composite = toujours présent (note (e)). */
  private treeNodeCtor(e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const cx = this.netCtx(e);
    if (args.length < 1) return this.unsup(e, 'Tree.node attend (x, kid1, kid2, …)');
    const xN = this.expr(args[0].value, env);
    if (xN === null) return null;
    const xIsBundle = this.isBundleNode(xN);
    const xCells = this.flatCells(xN, e, 'valeur de Tree.node'); // scalaire inclus (belt décimale A11)
    if (xCells === null) return null;
    const gc = xCells.length;
    interface KidView { n: number; cell: (idx: number) => number } // idx = index treeCellNames LOCAL
    const kids: KidView[] = [];
    for (let i = 1; i < args.length; i++) {
      let kN = this.expr(args[i].value, env);
      if (kN === null) return null;
      kN = this.normBundle(kN, e);
      const ko = this.nodes[kN].o;
      if (ko.op !== 'record') return this.unsup(args[i], 'kid de Tree.node : un Tree exigé — l\'infer gate en amont (défensif)');
      const sig = containerSigOf(ko.fields);
      if (sig === null || sig.fam !== 'tree') return this.unsup(args[i], 'kid de Tree.node : un Tree exigé — l\'infer gate en amont (défensif)');
      if (sig.kCells === null) {
        // marqueur Tree.empty(Nk) : kid VIDE — toutes cellules na (les défauts kid-relatifs
        // reconstituent le vide canonique, exactement le kid DÉGRADÉ)
        const NAc = this.cst(NaN, e);
        kids.push({ n: sig.n, cell: () => NAc });
        continue;
      }
      if ((sig.gCells as number) !== gc) return this.unsup(args[i], `kid de Tree.node : ${sig.gCells} cellule(s) de valeur, la racine en a ${gc} — l'infer gate en amont (défensif)`);
      const deps = this.nodes[kN].deps;
      kids.push({ n: sig.n, cell: (idx: number) => this.sampled(deps[idx], e) });
    }
    const N = 1 + kids.reduce((a, k) => a + k.n, 0);
    const NAc = this.cst(NaN, e);
    // vues locales AVEC défauts par-index (R2 F8) — fc reste RAW (le bit de vivacité)
    const offs: number[] = []; { let o = 1; for (const k of kids) { offs.push(o); o += k.n; } }
    const rtLoc = kids.map((k) => cx.nz(k.cell(k.n * gc + 2 * k.n), cx.cst(k.n)));
    const nonEmpty = kids.map((k, j) => cx.nz(cx.cmp('!=', rtLoc[j], cx.cst(k.n)), cx.cst(0)));
    // chaînes de racines : cand_j = première racine offsetée NON-VIDE parmi kids[j..]
    const cand: number[] = new Array(kids.length + 1);
    cand[kids.length] = cx.cst(N);
    for (let j = kids.length - 1; j >= 0; j--) {
      cand[j] = cx.select(nonEmpty[j], cx.bin('+', rtLoc[j], cx.cst(offs[j])), cand[j + 1]);
    }
    // cellules du résultat (ordre treeCellNames) — construites par bloc
    const eCells: number[] = [...xCells];
    const fcLive: number[] = [cand[0]]; // fc racine = première racine de kid non-vide (N si aucun)
    const nsLive: number[] = [cx.cst(N)]; // la racine n'a pas de frère
    const freeBit: Array<number | null> = [null]; // slot 0 jamais libre (null = statiquement vivant)
    for (let j = 0; j < kids.length; j++) {
      const k = kids[j], off = offs[j], Nk = k.n;
      const remap = (v: number): number => cx.select(cx.nz(cx.cmp('==', v, cx.cst(Nk)), cx.cst(0)), cx.cst(N), cx.bin('+', v, cx.cst(off)));
      for (let i = 0; i < Nk; i++) for (let c = 0; c < gc; c++) eCells.push(k.cell(i * gc + c));
      for (let i = 0; i < Nk; i++) {
        const fcRaw = k.cell(Nk * gc + i);
        // fc na (libre) TRAVERSE : cmp na ⇒ crisp 0 ⇒ bin '+' na+off = na ✓
        fcLive.push(cx.select(cx.nz(cx.cmp('==', fcRaw, cx.cst(Nk)), cx.cst(0)), cx.cst(N), cx.bin('+', fcRaw, cx.cst(off))));
        freeBit.push(cx.isNa(fcRaw));
      }
      for (let i = 0; i < Nk; i++) {
        const nsRaw = k.cell(Nk * gc + Nk + i);
        const nsDef = cx.nz(nsRaw, cx.cst(i < Nk - 1 ? i + 1 : Nk)); // défaut par-index DU KID
        const base = remap(nsDef);
        // exception racine-de-kid : son ns = racine du PROCHAIN kid non-vide (chaîne de frères)
        const isRoot = cx.logic('and', cx.nz(cx.cmp('==', cx.cst(i), rtLoc[j]), cx.cst(0)), nonEmpty[j]);
        nsLive.push(cx.select(isRoot, cand[j + 1], base));
      }
    }
    // réordonner : e-bloc puis fc-bloc puis ns-bloc (fcLive/nsLive indexés par slot)
    // free-list CROISSANTE : nextFree suffix-scan sur le bit (slot 0 exclu)
    const nf: number[] = new Array(N + 1);
    nf[N] = cx.cst(N);
    for (let s = N - 1; s >= 1; s--) {
      nf[s] = freeBit[s] === null ? nf[s + 1] : cx.select(freeBit[s] as number, cx.cst(s), nf[s + 1]);
    }
    nf[0] = nf[1] ?? cx.cst(N);
    const fcFinal: number[] = [], nsFinal: number[] = [];
    for (let sIdx = 0; sIdx < N; sIdx++) {
      const fb = freeBit[sIdx];
      fcFinal.push(fb === null ? fcLive[sIdx] : cx.select(fb, NAc, fcLive[sIdx]));
      nsFinal.push(fb === null ? nsLive[sIdx] : cx.select(fb, nf[sIdx + 1], nsLive[sIdx]));
    }
    let cells = [...eCells, ...fcFinal, ...nsFinal, this.cst(0, e), nf[0]];
    // hygiène : x SCALAIRE runtime-na ⇒ arbre VIDE canonique tout-na (dégradé ≡ vide)
    if (!xIsBundle) {
      const gate = this.isSomeCell(xCells[0], e);
      cells = cells.map((cell) => cx.select(gate, cell, NAc));
    }
    return this.recordNode(treeCellNames(gc, N), cells, e);
  }

  /** S3.1b : Tree.unfold(seed, step, N) — anamorphisme BFS DÉROULÉ. File FIFO à positions
   * STATIQUES (l'entrée k EST le slot k — zéro gather en lecture ; le refus value-na
   * laisse un slot LIBRE INTERNE threadé par la free-list, T1 n'exige pas la densité) ;
   * l'enqueue des kid-seeds est le seul scatter (positions runtime qLen+j, cap N =
   * « surnuméraires ABANDONNÉS » automatique — aucun match hors [0,N)). parent[pos] =
   * cst(k) posé à l'enqueue (const !) ; fc/ns dérivés post-déroulé par select-réductions
   * (frères = même parent, ordre FIFO ⇒ contigus sauf refus). step : (s) ->
   * record{value, kids} (forme épinglée, infer gate) ; kid-seed na = jugé à SON tour. */
  private treeUnfoldCtor(e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const cx = this.netCtx(e);
    if (args.length !== 3) return this.unsup(e, 'Tree.unfold attend (seed, (s) -> { value, kids }, N)');
    // ST9 (statué owner 2026-07-27) : les args-DONNÉES s'abaissent AVANT lambdaOf — l'adoption {data} abaisse le corps À LA SONDE : l'ordre seed-avant-corps préserve l'identité k<id> des scripts pré-P1-a à corps-bloc (wrap)
    const seedN = this.expr(args[0].value, env);
    if (seedN === null) return null;
    const lam = this.lambdaOf(args[1], 1, 'Tree.unfold', env);
    if (lam === null) return null;
    const seedIsBundle = this.isBundleNode(seedN);
    const seedCells0 = this.flatCells(seedN, e, 'seed de Tree.unfold'); // scalaire inclus (belt décimale A11)
    if (seedCells0 === null) return null;
    const sc = seedCells0.length;
    const nD = this.expr(args[2].value, env);
    if (nD === null) return null;
    const N = this.constOf(nD);
    if (N === null || !Number.isInteger(N) || N < 1 || N > this.nMax) {
      return this.unsup(args[2], `N de Tree.unfold : entier CONST 0 < N ≤ ${this.nMax} exigé`);
    }
    const NAc = this.cst(NaN, e);
    // file : qCells[k] (|S| cellules), parentOf[k], qLen (réseau) — entrée k = slot k
    const qCells: number[][] = Array.from({ length: N }, (_, k) => (k === 0 ? [...seedCells0] : Array.from({ length: sc }, () => NAc)));
    const parentOf: number[] = Array.from({ length: N }, () => NAc);
    let qLen: number = cx.cst(1);
    const alloc: number[] = [];
    const valCellsAt: number[][] = [];
    let gc = -1;
    for (let k = 0; k < N; k++) {
      const inQueue = cx.nz(cx.cmp('<', cx.cst(k), qLen), cx.cst(0));
      const sBundle = seedIsBundle ? this.rebuildLike(seedN, qCells[k], { i: 0 }, e) : qCells[k][0];
      if (sBundle === null) return null;
      const body = lam.apply([sBundle], args[1]);
      if (body === null) return null;
      const vN = this.projField(body, 'value', e);
      if (vN === null) return null;
      const vIsBundle = this.isBundleNode(vN);
      const vCells = this.flatCells(vN, e, 'value du pas de Tree.unfold');
      if (vCells === null) return null;
      if (gc === -1) gc = vCells.length;
      else if (vCells.length !== gc) return this.unsup(e, `value du pas de Tree.unfold : ${vCells.length} cellule(s) à l'itération ${k}, ${gc} à la première — l'infer gate en amont (défensif)`);
      // refus : value SCALAIRE runtime-na = branche NON expansée (composite = toujours créé)
      const ok = vIsBundle ? inQueue : cx.logic('and', inQueue, this.isSomeCell(vCells[0], e));
      alloc.push(ok);
      valCellsAt.push(vCells);
      const kidsN = this.projField(body, 'kids', e);
      if (kidsN === null) return null;
      const ko = this.nodes[kidsN].o;
      if (!this.isBundleNode(kidsN) || ko.op !== 'record') return this.unsup(e, 'kids du pas de Tree.unfold : un vec littéral exigé — l\'infer gate en amont (défensif)');
      const kidElems = this.nodes[kidsN].deps;
      for (let j = 0; j < kidElems.length; j++) {
        const el = kidElems[j];
        const elCells = this.flatCells(el, e, 'kid-seed de Tree.unfold');
        if (elCells === null) return null;
        if (elCells.length !== sc) return this.unsup(e, `kid-seed du pas de Tree.unfold : ${elCells.length} cellule(s), le seed en a ${sc} — l'infer gate en amont (défensif)`);
        const pos = cx.bin('+', qLen, cx.cst(j)); // position d'enqueue (runtime)
        for (let p = k + 1; p < N; p++) {
          const hit = cx.logic('and', ok, cx.nz(cx.cmp('==', cx.cst(p), pos), cx.cst(0)));
          for (let c = 0; c < sc; c++) qCells[p][c] = cx.select(hit, elCells[c], qCells[p][c]);
          parentOf[p] = cx.select(hit, cx.cst(k), parentOf[p]);
        }
      }
      qLen = cx.select(ok, cx.bin('+', qLen, cx.cst(kidElems.length)), qLen);
    }
    // liens post-déroulé : fc[k] = première position p alloc à parent k ; ns[k] = prochaine
    // position p > k alloc au MÊME parent — select-réductions arrière (O(N²))
    const fcLive: number[] = [], nsLive: number[] = [];
    for (let k = 0; k < N; k++) {
      let fcC = cx.cst(N);
      for (let pp = N - 1; pp > k; pp--) {
        const isChild = cx.logic('and', alloc[pp], cx.nz(cx.cmp('==', parentOf[pp], cx.cst(k)), cx.cst(0)));
        fcC = cx.select(isChild, cx.cst(pp), fcC);
      }
      fcLive.push(fcC);
      let nsC = cx.cst(N);
      for (let pp = N - 1; pp > k; pp--) {
        const isSib = cx.logic('and', alloc[pp], cx.nz(cx.cmp('==', parentOf[pp], parentOf[k]), cx.cst(0)));
        nsC = cx.select(isSib, cx.cst(pp), nsC);
      }
      nsLive.push(k === 0 ? cx.cst(N) : nsC); // la racine (slot 0) n'a pas de frère
    }
    // libres = NON alloués ; free-list croissante (le refus laisse un trou THREADÉ)
    const nf: number[] = new Array(N + 1);
    nf[N] = cx.cst(N);
    for (let s2 = N - 1; s2 >= 0; s2--) {
      const freeS = cx.nz(cx.cmp('==', alloc[s2], cx.cst(0)), cx.cst(0));
      nf[s2] = cx.select(freeS, cx.cst(s2), nf[s2 + 1]);
    }
    const eCells: number[] = [];
    for (let k = 0; k < N; k++) for (let c = 0; c < gc; c++) eCells.push(cx.select(alloc[k], valCellsAt[k][c], NAc));
    const fcFinal: number[] = [], nsFinal: number[] = [];
    for (let k = 0; k < N; k++) {
      fcFinal.push(cx.select(alloc[k], fcLive[k], NAc)); // libre ⇒ fc na (le bit)
      nsFinal.push(cx.select(alloc[k], nsLive[k], nf[k + 1]));
    }
    const rt = cx.select(alloc[0], cx.cst(0), cx.cst(N));
    const fh = nf[0];
    return this.recordNode(treeCellNames(gc, N), [...eCells, ...fcFinal, ...nsFinal, rt, fh], e);
  }

  /** S3.2 : tour d'EULER pré-ordre DÉROULÉ — automate (cur, mode ∈ {enter, resume}) + pile
   * explicite, ≤ 2N+1 pas (chaque slot vivant : 1 enter + ≤1 pas-de-départ). Transitions :
   * enter∧fc → DOWN (push) ; sinon ns → SIDE ; sinon pile → POP (mode resume) ; sinon FINI
   * (cur = N, gelé — un cur na gèle aussi : cmp na ⇒ crisp 0). Produits par pas :
   * enterVal (slot entré ou N), spAt (profondeur de pile AVANT transition), leaveVal
   * (slot TERMINÉ à ce pas = cur quand il ne descend pas — chaque vivant part exactement
   * une fois, en POST-ORDRE : la brique de prune). ~10N+15 nœuds/pas ⇒ ~24N². Les nœuds
   * se CSE entre ops du MÊME arbre (mêmes deps ⇒ mêmes clés) : flatten + depth + prune
   * paient UN tour. Arbre DÉGRADÉ : rt défauté → N, tour vide immédiat (≡ vide). */
  private eulerTourNet(sig: ContainerSig, m: number, e: { from: number; to: number }): { enterVal: number[]; enterIs: number[]; spAt: number[]; leaveVal: number[] } {
    const cx = this.netCtx(e);
    const n = sig.n, gc = sig.gCells as number;
    const deps = this.nodes[m].deps;
    const cell = (idx: number): number => this.sampled(deps[idx], e);
    const NAc = this.cst(NaN, e);
    const liveJ = (j: number): number => cx.isSome(cell(n * gc + j)); // fc RAW = bit T1
    const gatherBy = (idx: number, at: (j: number) => number): number => {
      let acc = NAc;
      for (let j = n - 1; j >= 0; j--) acc = cx.select(cx.nz(cx.cmp('==', idx, cx.cst(j)), cx.cst(0)), at(j), acc);
      return acc;
    };
    const fcAt = (j: number): number => cell(n * gc + j);
    const nsAt = (j: number): number => cell(n * gc + n + j);
    const STEPS = 2 * n + 1;
    let cur = cx.nz(cell(n * gc + 2 * n), cx.cst(n)); // rt défauté
    let mode = cx.cst(1); // 1 = enter, 0 = resume
    let sp = cx.cst(0);
    const stk: number[] = Array.from({ length: n }, () => NAc);
    const enterVal: number[] = [], enterIs: number[] = [], spAt: number[] = [], leaveVal: number[] = [];
    for (let st = 0; st < STEPS; st++) {
      const alive = cx.nz(cx.cmp('!=', cur, cx.cst(n)), cx.cst(0)); // cur na ⇒ 0 (gelé)
      const isEnter = cx.logic('and', alive, mode);
      enterVal.push(cx.select(isEnter, cur, cx.cst(n)));
      enterIs.push(isEnter);
      spAt.push(sp);
      const fcC = gatherBy(cur, fcAt), nsC = gatherBy(cur, nsAt);
      const hasFc = cx.nz(cx.cmp('!=', fcC, cx.cst(n)), cx.cst(0)); // na ⇒ 0
      const hasNs = cx.nz(cx.cmp('!=', nsC, cx.cst(n)), cx.cst(0));
      const canPop = cx.nz(cx.cmp('>', sp, cx.cst(0)), cx.cst(0));
      let top = NAc;
      for (let k = n - 1; k >= 0; k--) top = cx.select(cx.nz(cx.cmp('==', sp, cx.cst(k + 1)), cx.cst(0)), stk[k], top);
      const wantDown = cx.logic('and', isEnter, hasFc);
      const notDown = cx.bin('-', cx.cst(1), wantDown);
      const wantSide = cx.logic('and', cx.logic('and', alive, notDown), hasNs);
      const notSide = cx.bin('-', cx.cst(1), wantSide);
      const wantPop = cx.logic('and', cx.logic('and', cx.logic('and', alive, notDown), notSide), canPop);
      // cur part quand il ne DESCEND pas (side/pop/fini) — exactement une fois par vivant
      leaveVal.push(cx.select(cx.logic('and', alive, notDown), cur, cx.cst(n)));
      for (let k = 0; k < n; k++) stk[k] = cx.select(cx.logic('and', wantDown, cx.nz(cx.cmp('==', sp, cx.cst(k)), cx.cst(0))), cur, stk[k]);
      cur = cx.select(wantDown, fcC, cx.select(wantSide, nsC, cx.select(wantPop, top, cx.cst(n))));
      mode = cx.bin('-', cx.cst(1), wantPop); // resume ssi pop
      sp = cx.bin('-', cx.bin('+', sp, wantDown), wantPop);
    }
    return { enterVal, enterIs, spAt, leaveVal };
  }

  private containerOp(name: string, sig: ContainerSig, m: number, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const labC = args.find((a) => a.label !== null);
    if (labC !== undefined) return this.unsup(labC, `étiquette « ${labC.label} » sur « ${name} » : liaison POSITIONNELLE (méthode container) — rejeté à l'inférence (D16)`);
    if (sig.fam === 'tree') return this.treeOp(name, sig, m, e, args, env);
    if (sig.fam === 'deque') return this.dequeOp(name, sig, m, e, args, env);
    const cx = this.netCtx(e);
    const isMap = sig.fam === 'map';
    const n = sig.n;
    // occupation/cap : cap est LÉGAL sur marqueur (const du kind) ; le reste = ⊥ gaté infer
    if (name === 'cap') {
      if (args.length !== 1) return this.unsup(e, 'cap() ne prend aucun argument');
      return this.cst(n, e);
    }
    // insert/add sont les sites DONNEURS : sur un MARQUEUR, la géométrie |K|/|G| se dérive
    // des co-arguments ABAISSÉS (R2 F1 — structurel, per-inline, jamais une annotation) et
    // la base est le container VIDE canonique (cellules toutes-na) — le réseau d'écriture
    // est INCHANGÉ. Tout autre verbe sur marqueur = défensif (l'infer ⊥-crispe gate en amont).
    const isWrite = name === 'insert' || name === 'add' || name === 'update'; // update = donneuse (§5.2)
    if (sig.kCells === null && !isWrite) {
      return this.unsup(e, `${name} sur un container au kind encore ⊥ — l'infer gate en amont (défensif)`);
    }
    const NA = this.cst(NaN, e);
    if (name === 'insert' && args.length !== 3) return this.unsup(e, 'insert attend (clé, valeur)');
    if (name === 'add' && args.length !== 2) return this.unsup(e, 'add attend (clé)');
    // la valeur d'insert s'abaisse TÔT (sa géométrie |G| concrétise un marqueur)
    let wCellsPre: number[] | null = null;
    if (name === 'insert') {
      if (!isMap) return this.unsup(e, 'insert est une méthode Map — Set s\'écrit add(k)');
      const wNode = this.expr(args[2].value, env);
      if (wNode === null) return null;
      wCellsPre = this.flatCells(wNode, e, 'valeur d\'insert');
      if (wCellsPre === null) return null;
    }
    if (name === 'add' && isMap) return this.unsup(e, 'add est une méthode Set — Map s\'écrit insert(k, v)');
    // ── occupation (containers CONCRETS seulement — jamais un marqueur ici) ──
    const kcConcrete = sig.kCells;
    if (name === 'count' || name === 'isEmpty' || name === 'isFull') {
      if (args.length !== 1) return this.unsup(e, `${name}() ne prend aucun argument`);
      const kc0 = kcConcrete as number;
      const mdeps0 = this.nodes[m].deps.map((d) => this.sampled(d, e));
      const occ = (i: number): number => this.isSomeCell(mdeps0[i * kc0], e); // M1 : slot libre ⟺ k{i}@0 na
      if (name === 'isFull') return occ(n - 1); // préfixe DENSE : plein ⟺ dernier slot occupé
      let cnt = occ(0);
      for (let i = 1; i < n; i++) cnt = cx.bin('+', cnt, occ(i));
      return name === 'count' ? cnt : cx.nz(cx.cmp('==', cnt, cx.cst(0)), cx.cst(0));
    }
    // ── S2.3 : verbes SANS clé — minKey/maxKey (bouts M1), keys/values/entries
    //    (ponts re-bundle 0 nœud), fold (élément plié record{key,val}/K, ordre M1, gardes
    //    d'occupation ~3/slot). Jamais un marqueur ici (⊥ gaté infer). Les COMPOSITES qui
    //    exigeraient une résurrection de forme sans template = tranche nommée (→ getOr). ──
    if (name === 'minKey' || name === 'maxKey' || name === 'keys' || name === 'values' || name === 'entries' || name === 'fold' || name === 'toVec'
      || name === 'map' || name === 'where' || name === 'union' || name === 'intersect' || name === 'diff' || name === 'subset') {
      const kc0 = sig.kCells as number, vc0 = sig.vCells ?? 0;
      const md = this.nodes[m].deps.map((d) => this.sampled(d, e));
      const kCell = (i: number, c: number): number => md[i * kc0 + c];
      const vCell = (i: number, c: number): number => md[n * kc0 + i * vc0 + c];
      const occ = (i: number): number => this.isSomeCell(kCell(i, 0), e);
      const NA0 = this.cst(NaN, e);
      const vecBundle = (cells: number[]): number => this.recordNode(cells.map((_, j) => String(j)), cells, e);
      if (name === 'minKey' || name === 'maxKey') {
        if (args.length !== 1) return this.unsup(e, `${name}() ne prend aucun argument`);
        if (kc0 !== 1) return this.unsup(e, `${name} d'une clé COMPOSITE : hors tranche S2 (résurrection de forme sans template — projeter par entries/fold)`);
        if (name === 'minKey') return kCell(0, 0); // M1 : slot 0 = la plus petite clé (vide ⇒ na)
        let acc = NA0;
        for (let i = 0; i < n; i++) acc = cx.select(occ(i), kCell(i, 0), acc);
        return acc;
      }
      if (name === 'keys' || name === 'values' || name === 'entries' || name === 'toVec') {
        if (args.length !== 1) return this.unsup(e, `${name}() ne prend aucun argument`);
        // S5.1 : toVec = le PIVOT §4 — Set → le réseau keys VERBATIM ; Map → entries VERBATIM
        if (name === 'keys' || (name === 'toVec' && !isMap)) {
          if (kc0 !== 1) return this.unsup(e, `${name} d'une clé COMPOSITE : hors tranche S2 (projeter par fold)`);
          return vecBundle(Array.from({ length: n }, (_, i) => kCell(i, 0)));
        }
        if (!isMap) return this.unsup(e, `${name} est une méthode Map`);
        if (name === 'values') {
          if (vc0 !== 1) return this.unsup(e, 'values d\'une valeur COMPOSITE : hors tranche S2 (→ getOr par clé)');
          return vecBundle(Array.from({ length: n }, (_, i) => vCell(i, 0)));
        }
        if (kc0 !== 1 || vc0 !== 1) return this.unsup(e, `${name} à clé/valeur COMPOSITE : hors tranche S2`);
        return vecBundle(Array.from({ length: n }, (_, i) => this.recordNode(['key', 'val'], [kCell(i, 0), vCell(i, 0)], e)));
      }
      // ── S2.4 : balayages + algèbre — briques compactNet (stable, O(N²) selects) et tri
      //    multi-lanes (batcherPairs + prédicat (clé, slot) via lexLessNet — JAMAIS le
      //    bourrage ±∞, R1 F10 : une clé ±∞ RÉELLE n'est pas un slot libre). ──
      const gatherRank = (keep: number[], lanes: number[][], outSlots: number): number[][] => {
        // rang cumulé ASC puis gather : out[l][j] = la j-ième cellule gardée de la lane l
        const rank: number[] = new Array(n);
        let cum = cx.cst(0);
        for (let i = 0; i < n; i++) { rank[i] = cum; cum = cx.bin('+', cum, keep[i]); }
        return lanes.map((lane) => Array.from({ length: outSlots }, (_, j) => {
          let acc = NA0;
          const jC = cx.cst(j);
          for (let i = 0; i < n; i++) {
            acc = cx.select(cx.logic('and', keep[i], cx.nz(cx.cmp('==', rank[i], jC), cx.cst(0))), lane[i], acc);
          }
          return acc;
        }));
      };
      const truthy0 = (p: number): number => cx.nz(p, cx.cst(0));
      if (name === 'where') {
        if (args.length !== 2) return this.unsup(e, 'where attend ((e) -> signal)');
        if (kc0 !== 1 || (isMap && vc0 !== 1)) return this.unsup(e, 'where à clé/valeur COMPOSITE : hors tranche S2');
        const lam = this.lambdaOf(args[1], 1, `where ${sig.fam}`, env);
        if (lam === null) return null;
        const keep: number[] = [];
        for (let i = 0; i < n; i++) {
          const el = isMap ? this.recordNode(['key', 'val'], [kCell(i, 0), vCell(i, 0)], e) : kCell(i, 0);
          const pr = lam.apply([el], args[1]);
          if (pr === null) return null;
          // c16-F-5 : chaque bras NOMME SA cause + remède (le message nu « SCALAIRE
          // exigé » ne disait ni le reçu ni le remède — miroir du bras deque)
          if (this.isBundleNode(pr)) return this.unsup(args[1], 'prédicat de where : SCALAIRE exigé (un bundle record/vec/variant se projette d\'abord)');
          if (this.decOf.has(pr)) return this.unsup(args[1], 'prédicat de where : SCALAIRE exigé (décimal — convertir avec toFloat, A11)');
          keep.push(cx.logic('and', occ(i), truthy0(pr))); // where RETIRE (§4 par-face) — pred na = FAUX
        }
        const lanes = [Array.from({ length: n }, (_, i) => kCell(i, 0)), ...(isMap ? [Array.from({ length: n }, (_, i) => vCell(i, 0))] : [])];
        const out = gatherRank(keep, lanes, n);
        return this.recordNode(isMap ? mapCellNames(1, 1, n) : setCellNames(1, n), isMap ? [...out[0], ...out[1]] : out[0], e);
      }
      if (name === 'map') {
        if (args.length !== 2) return this.unsup(e, 'map attend ((v) -> v\')');
        if (kc0 !== 1 || (isMap && vc0 !== 1)) return this.unsup(e, 'map à clé/valeur COMPOSITE : hors tranche S2');
        const lam = this.lambdaOf(args[1], 1, `map ${sig.fam}`, env);
        if (lam === null) return null;
        if (isMap) {
          // valeurs transformées, clés INCHANGÉES ; f(v) = na RETIRE la clé (loi purge §3.3) ⇒ compact
          const keep: number[] = [], vOut: number[] = [];
          for (let i = 0; i < n; i++) {
            const r = lam.apply([vCell(i, 0)], args[1]);
            if (r === null) return null;
            if (this.isBundleNode(r) || this.decOf.has(r)) return this.unsup(args[1], 'résultat de la lambda de map : SCALAIRE exigé');
            vOut.push(r);
            keep.push(cx.logic('and', occ(i), this.isSomeCell(r, e)));
          }
          const out = gatherRank(keep, [Array.from({ length: n }, (_, i) => kCell(i, 0)), vOut], n);
          return this.recordNode(mapCellNames(1, 1, n), [...out[0], ...out[1]], e);
        }
        // Set.map = RE-CLÉE : image canonisée, slots libres masqués, puis tri + dedup + compact
        const img: number[] = [];
        for (let i = 0; i < n; i++) {
          const r = lam.apply([kCell(i, 0)], args[1]);
          if (r === null) return null;
          if (this.isBundleNode(r) || this.decOf.has(r)) return this.unsup(args[1], 'clé-image de Set.map : SCALAIRE exigé');
          img.push(cx.select(occ(i), canonCellNet(cx, r), NA0)); // libre ⇒ na (jamais f(na) injecté)
        }
        return this.setFromLane(cx, img, n, e);
      }
      if (name === 'union' || name === 'intersect' || name === 'diff' || name === 'subset') {
        if (args.length !== 2) return this.unsup(e, `${name} attend (autre Set)`);
        if (kc0 !== 1) return this.unsup(e, `${name} à clé COMPOSITE : hors tranche S2`);
        const bN0 = this.expr(args[1].value, env);
        if (bN0 === null) return null;
        const bN = this.asRecordBundle(bN0, e); // norme « matérialiser d'abord » — un Set
        if (bN === null) return null; //            résultat de scan est un argument LÉGAL
        const bO = this.nodes[bN].o;
        const bSig = bO.op === 'record' ? containerSigOf(bO.fields) : null;
        if (bSig === null || bSig.fam !== 'set' || bSig.kCells === null) return this.unsup(args[1], `${name} attend un Set CONCRET`);
        if (bSig.kCells !== 1) return this.unsup(args[1], `${name} à clé COMPOSITE : hors tranche S2`);
        const bDeps = this.nodes[bN].deps.map((d) => this.sampled(d, e));
        const nB = bSig.n;
        const bCell = (j: number): number => bDeps[j];
        if (name === 'union') {
          // concat (cap Na+Nb, gaté ErrTotal à l'INFER) → tri + dedup + compact
          const lane = [...Array.from({ length: n }, (_, i) => kCell(i, 0)), ...Array.from({ length: nB }, (_, j) => bCell(j))];
          return this.setFromLane(cx, lane, n + nB, e);
        }
        // membership : hasB(k) = OR_j eq(k, b_j) — ≈3·Nb par slot source
        const hasB = (k: number): number => {
          let acc: number | null = null;
          for (let j = 0; j < nB; j++) {
            const eq = cx.nz(cx.cmp('==', k, bCell(j)), cx.cst(0));
            acc = acc === null ? eq : cx.logic('or', acc, eq);
          }
          return acc ?? cx.cst(0);
        };
        const NOT0 = (x: number): number => this.node({ op: 'not' }, [x], e, 'propagate');
        if (name === 'subset') {
          let acc: number | null = null;
          for (let i = 0; i < n; i++) {
            const ok = cx.logic('or', NOT0(occ(i)), hasB(kCell(i, 0))); // occ ⇒ membre
            acc = acc === null ? ok : cx.logic('and', acc, ok);
          }
          return acc ?? cx.cst(1);
        }
        const keep = Array.from({ length: n }, (_, i) => (name === 'intersect'
          ? cx.logic('and', occ(i), hasB(kCell(i, 0)))
          : cx.logic('and', occ(i), NOT0(hasB(kCell(i, 0))))));
        const outSlots = name === 'intersect' ? Math.min(n, nB) : n; // caps §3.4 (a triée ⇒ résultat trié, 0 tri)
        const out = gatherRank(keep, [Array.from({ length: n }, (_, i) => kCell(i, 0))], outSlots);
        return this.recordNode(setCellNames(1, outSlots), out[0], e);
      }
      // fold(seed, (acc, e) -> acc') — séquentiel en ordre M1, slot LIBRE sauté (select)
      if (args.length !== 3) return this.unsup(e, 'fold attend (seed, (acc, e) -> acc)');
      if (kc0 !== 1 || (isMap && vc0 !== 1)) return this.unsup(e, 'fold à clé/valeur COMPOSITE : hors tranche S2');
      const seed = this.expr(args[1].value, env);
      if (seed === null) return null;
      if (this.isBundleNode(seed) || this.decOf.has(seed)) return this.unsup(args[1], 'seed de fold container : SCALAIRE exigé dans la tranche');
      const lam = this.lambdaOf(args[2], 2, `fold ${sig.fam}`, env);
      if (lam === null) return null;
      let acc = this.sampled(seed, e);
      for (let i = 0; i < n; i++) {
        const el = isMap ? this.recordNode(['key', 'val'], [kCell(i, 0), vCell(i, 0)], e) : kCell(i, 0);
        const r = lam.apply([acc, el], args[2]);
        if (r === null) return null;
        if (this.isBundleNode(r) || this.decOf.has(r)) return this.unsup(args[2], 'résultat de la lambda de fold : SCALAIRE exigé dans la tranche');
        acc = cx.select(occ(i), r, acc); // slot libre ⇒ acc inchangé (garde d'occupation)
      }
      return acc;
    }
    // ── probe de clé (tous les autres verbes) ──
    const kIdx = 1; // args = [receveur, clé, …]
    if (args.length < 2) return this.unsup(e, `${name} attend une clé`);
    const kNode = this.expr(args[kIdx].value, env);
    if (kNode === null) return null;
    const qRaw = this.flatCells(kNode, e, `clé de ${name}`);
    if (qRaw === null) return null;
    if (kcConcrete !== null && qRaw.length !== kcConcrete) {
      return this.unsup(args[kIdx], `clé de ${name} : ${qRaw.length} cellule(s) reçue(s), la clé du container en a ${kcConcrete}`);
    }
    const kc = kcConcrete ?? qRaw.length;
    const vc = sig.vCells ?? (kcConcrete === null ? (name === 'insert' ? (wCellsPre as number[]).length : name === 'update' ? 1 : 0) : 0);
    const mdeps = kcConcrete === null
      ? Array.from({ length: n * (kc + vc) }, () => NA) // concrétisation : le VIDE canonique
      : this.nodes[m].deps.map((d) => this.sampled(d, e));
    const keyCell = (i: number, c: number): number => mdeps[i * kc + c];
    const valCell = (i: number, c: number): number => mdeps[n * kc + i * vc + c];
    const q = qRaw.map((c) => canonCellNet(cx, c)); // hygiène −0→+0 (§4)
    const usable = q.reduce<number | null>((acc, c) => (acc === null ? this.isSomeCell(c, e) : cx.logic('and', acc, this.isSomeCell(c, e))), null) as number; // clé sautée ssi UNE cellule na (F4a)
    const eqAt = (i: number): number => eqCellsNet(cx, Array.from({ length: kc }, (_, c) => keyCell(i, c)), q);
    const ltAt = (i: number): number => lexLessNet(cx, Array.from({ length: kc }, (_, c) => keyCell(i, c)), q);
    const eqs = Array.from({ length: n }, (_, i) => eqAt(i));
    const present = eqs.reduce((a, b) => cx.logic('or', a, b));
    if (name === 'has') {
      if (args.length !== 2) return this.unsup(e, 'has attend (clé)');
      return present; // probe na ⇒ aucun eq (nz crisp) ⇒ 0 — automatique
    }
    if (name === 'floorKey' || name === 'ceilKey') {
      if (args.length !== 2) return this.unsup(e, `${name} attend (clé)`);
      if (kc !== 1) return this.unsup(e, `${name} d'une clé COMPOSITE : hors tranche S2`);
      // floor : la PLUS GRANDE clé ≤ q (repli ascendant) ; ceil : la plus petite ≥ q
      // (repli descendant). Slots libres : lt/eq = 0 (crisp) ⇒ sautés d'eux-mêmes.
      let acc = NA;
      if (name === 'floorKey') {
        for (let i = 0; i < n; i++) {
          const le = cx.logic('or', lexLessNet(cx, [keyCell(i, 0)], q), eqs[i]);
          acc = cx.select(le, keyCell(i, 0), acc);
        }
      } else {
        for (let i = n - 1; i >= 0; i--) {
          const ge = cx.logic('or', lexLessNet(cx, q, [keyCell(i, 0)]), eqs[i]);
          acc = cx.select(ge, keyCell(i, 0), acc);
        }
      }
      // probe na ⇒ na (hygiène UNIFORME des lectures — get/has pareil ; sans gate, l'ordre
      // na-en-queue ferait floor(na) = maxKey, surprise silencieuse en warm-up)
      return cx.select(usable, acc, NA);
    }
    if (name === 'range' || name === 'rangeDesc') {
      if (args.length !== 4) return this.unsup(e, `${name} attend (lo, hi, k)`);
      if (kc !== 1 || vc !== 1) return this.unsup(e, `${name} à clé/valeur COMPOSITE : hors tranche S2`);
      // ici args[1] = lo (le probe q), args[2] = hi, args[3] = k const
      const hiNode = this.expr(args[2].value, env);
      if (hiNode === null) return null;
      const hiCells = this.flatCells(hiNode, e, `hi de ${name}`);
      if (hiCells === null || hiCells.length !== 1) return this.unsup(args[2], `hi de ${name} : clé scalaire exigée`);
      const hi = [canonCellNet(cx, hiCells[0])];
      const kD = this.expr(args[3].value, env);
      if (kD === null) return null;
      const kC = this.constOf(kD);
      if (kC === null || !Number.isInteger(kC) || kC < 1 || kC > this.nMax) return this.unsup(args[3], `k de ${name} : entier CONST 0 < k ≤ ${this.nMax} exigé`);
      // bornes INCLUSES [lo, hi] (§3.3) : in[i] = occ ∧ ¬(key < lo) ∧ ¬(hi < key)
      const NOTc = (x: number): number => this.node({ op: 'not' }, [x], e, 'propagate');
      // bornes na ⇒ plage VIDE (hygiène UNIFORME des lectures, miroir floor/ceil — sans ce
      // gate, hi na en warm-up valait +∞ silencieux : la surprise exacte que floor gate)
      const boundsUsable = cx.logic('and', this.isSomeCell(q[0], e), this.isSomeCell(hi[0], e));
      const inR = Array.from({ length: n }, (_, i) => {
        const cell = [keyCell(i, 0)];
        const geLo = NOTc(lexLessNet(cx, cell, q));
        const leHi = NOTc(lexLessNet(cx, hi, cell));
        return cx.logic('and', boundsUsable, cx.logic('and', this.isSomeCell(keyCell(i, 0), e), cx.logic('and', geLo, leHi)));
      });
      // rang : asc = nb d'in-range AVANT i (les k PREMIÈRES) ; desc = nb APRÈS i (les k
      // DERNIÈRES, rendues en ordre DÉCROISSANT — le top-K bid d'un carnet, §3.3)
      const rank: number[] = new Array(n);
      if (name === 'range') {
        let cum = cx.cst(0);
        for (let i = 0; i < n; i++) { rank[i] = cum; cum = cx.bin('+', cum, inR[i]); }
      } else {
        let cum = cx.cst(0);
        for (let i = n - 1; i >= 0; i--) { rank[i] = cum; cum = cx.bin('+', cum, inR[i]); }
      }
      const outEls: number[] = [];
      for (let j = 0; j < kC; j++) {
        let kAcc = NA, vAcc = NA;
        const jC = cx.cst(j);
        for (let i = 0; i < n; i++) {
          const hit = cx.logic('and', inR[i], cx.nz(cx.cmp('==', rank[i], jC), cx.cst(0)));
          kAcc = cx.select(hit, keyCell(i, 0), kAcc);
          vAcc = cx.select(hit, valCell(i, 0), vAcc);
        }
        outEls.push(this.recordNode(['key', 'val'], [kAcc, vAcc], e));
      }
      return this.recordNode(outEls.map((_, j) => String(j)), outEls, e);
    }
    if (name === 'get' || name === 'getOr') {
      if (!isMap) return this.unsup(e, `${name} est une méthode Map`);
      if (args.length !== (name === 'get' ? 2 : 3)) return this.unsup(e, `${name} attend ${name === 'get' ? '(clé)' : '(clé, défaut)'}`);
      // gather par cellule de valeur : chaîne de selects sur eq (absent ⇒ na — na ⇔ absence)
      const gathered = Array.from({ length: vc }, (_, c) => {
        let acc = NA;
        for (let i = n - 1; i >= 0; i--) acc = cx.select(eqs[i], valCell(i, c), acc);
        return acc;
      });
      if (name === 'get') {
        if (vc === 1) return gathered[0];
        return this.unsup(e, 'get d\'une valeur COMPOSITE : utiliser getOr(k, défaut) — le défaut porte la FORME du résultat (tranche S2, résurrection structurelle)');
      }
      const dNode = this.expr(args[2].value, env);
      if (dNode === null) return null;
      if (vc === 1 && !this.isBundleNode(dNode)) {
        // F4-R1 MAJOR-2 : getOr = get + nz (§6) ET une forme de COUVERTURE NA — il entre
        // dans l'entonnoir §9 (clockNaHold) comme ses deux orthographes sœurs : (a) en
        // bloc @, le DÉFAUT ne fuit plus au warm-up (la maladie R11-Z1, jamais couverte
        // pour getOr) ; (b) les orthographes `m.getOr(k, d)` et `nz(m.get(k), d)`
        // redeviennent BYTE-IDENTIQUES sous @ (machinerie unique R16-Z4).
        return this.clockNaHold(cx.nz(gathered[0], this.sampled(dNode, e)), e);
      }
      // (revue S2 R6) : un défaut BUNDLE route la résurrection par template MÊME à vc=1
      // (valeur composite mono-cellule — record{a}/vec(κ,1)) — le chemin « SCALAIRE exigé »
      // était un unsup mensonger quand le défaut portait légitimement la forme.
      const dCells = this.flatCells(dNode, e, 'défaut de getOr');
      if (dCells === null) return null;
      if (dCells.length !== vc) return this.unsup(args[2], `défaut de getOr : ${dCells.length} cellule(s), la valeur du container en a ${vc}`);
      const found = cx.logic('and', usable, present);
      const leaves = gathered.map((g, c) => cx.select(found, g, dCells[c]));
      const resurrected = this.rebuildLike(dNode, leaves, { i: 0 }, e);
      // F4-R1 MAJOR-2 (chemin composite) : même entonnoir §9 — le défaut-template ne fuit
      // pas au warm-up @ (hold bundle, cellules teintes via taintDomainDeep).
      return resurrected === null ? null : this.clockNaHold(resurrected, e);
    }
    // ── écritures : insert / add / remove / update — réseau UNIFIÉ décale-et-place ──
    const lts = Array.from({ length: n }, (_, i) => ltAt(i));
    let pos = lts[0];
    for (let i = 1; i < n; i++) pos = cx.bin('+', pos, lts[i]);
    const full = this.isSomeCell(keyCell(n - 1, 0), e); // M1 : plein ⟺ dernier slot occupé
    const NOT = (x: number): number => this.node({ op: 'not' }, [x], e, 'propagate');
    /** le réseau d'écriture partagé : écrit (insertion triée / remplacement / retrait) —
     *  wCells=null ⇒ RETRAIT pur (remove). wSomeOverride force la présence (valeur
     *  composite : TOUJOURS stockée, F4b). */
    const writeNet = (wCells: number[] | null, wSome: number | null): number => {
      const doRem = wCells === null
        ? cx.logic('and', usable, present)
        : (wSome === null ? cx.cst(0) : cx.logic('and', cx.logic('and', usable, present), NOT(wSome)));
      const doRepl = wCells === null ? cx.cst(0) : cx.logic('and', cx.logic('and', usable, present), wSome ?? cx.cst(1));
      const doIns = wCells === null ? cx.cst(0)
        : cx.logic('and', cx.logic('and', cx.logic('and', usable, wSome ?? cx.cst(1)), NOT(present)), NOT(full));
      const geP = Array.from({ length: n }, (_, i) => cx.nz(cx.cmp('<=', pos, cx.cst(i)), cx.cst(0)));
      const eqP = Array.from({ length: n }, (_, i) => cx.nz(cx.cmp('==', pos, cx.cst(i)), cx.cst(0)));
      const outK: number[] = [], outV: number[] = [];
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < kc; c++) {
          const insCell = cx.select(geP[i], i === 0 ? q[c] : cx.select(eqP[i], q[c], keyCell(i - 1, c)), keyCell(i, c));
          const remCell = cx.select(geP[i], i === n - 1 ? NA : keyCell(i + 1, c), keyCell(i, c));
          outK.push(cx.select(doIns, insCell, cx.select(doRem, remCell, keyCell(i, c))));
        }
      }
      for (let i = 0; i < n && vc > 0; i++) {
        for (let c = 0; c < vc; c++) {
          const w = wCells === null ? NA : wCells[c];
          const insCell = cx.select(geP[i], i === 0 ? w : cx.select(eqP[i], w, valCell(i - 1, c)), valCell(i, c));
          const remCell = cx.select(geP[i], i === n - 1 ? NA : valCell(i + 1, c), valCell(i, c));
          const replCell = cx.select(cx.logic('and', doRepl, eqs[i]), w, valCell(i, c));
          outV.push(cx.select(doIns, insCell, cx.select(doRem, remCell, replCell)));
        }
      }
      return this.recordNode(isMap ? mapCellNames(kc, vc, n) : setCellNames(kc, n), [...outK, ...outV], e);
    };
    if (name === 'remove') {
      if (args.length !== 2) return this.unsup(e, 'remove attend (clé)');
      return writeNet(null, null);
    }
    if (name === 'add') {
      this.warnFloatKey(args[kIdx], kNode);
      // add d'une clé PRÉSENTE = ensemble inchangé (idempotent) : wSome=1, doRepl sans effet (vc=0)
      return writeNet([], cx.cst(1));
    }
    if (name === 'insert') {
      const wCells = wCellsPre as number[]; // abaissée TÔT (géométrie de concrétisation)
      this.warnFloatKey(args[kIdx], kNode);
      if (wCells.length !== vc) return this.unsup(args[2], `valeur d'insert : ${wCells.length} cellule(s), la valeur du container en a ${vc}`);
      // V SCALAIRE : insert(k, na) ≡ remove(k) — la loi na⇔absence (runtime) ; V COMPOSITE :
      // toujours stockée, même toute-na (F4b — l'occupation vit sur les cellules de CLÉ)
      return writeNet(wCells, vc === 1 ? this.isSomeCell(wCells[0], e) : null);
    }
    if (name === 'update') {
      if (!isMap) return this.unsup(e, 'update(k, f) est une méthode Map');
      if (args.length !== 3) return this.unsup(e, 'update attend (clé, (v) -> v\')');
      if (vc !== 1) return this.unsup(e, 'update d\'une valeur COMPOSITE : composer getOr + insert (tranche S2)');
      this.warnFloatKey(args[kIdx], kNode);
      const lam = this.lambdaOf(args[2], 1, 'update', env);
      if (lam === null) return null;
      // cur = get(k) (na sur clé absente — l'entry-API : f(na) s'évalue, insert-or-update) ;
      // sur un MARQUEUR (concrétisation par update) : la map est VIDE, cur = na directement
      let cur = NA;
      if (kcConcrete !== null) for (let i = n - 1; i >= 0; i--) cur = cx.select(eqs[i], valCell(i, 0), cur);
      const fRes = lam.apply([cur], args[2]);
      if (fRes === null) return null;
      if (this.isBundleNode(fRes) || this.decOf.has(fRes)) return this.unsup(e, 'résultat de la lambda d\'update : SCALAIRE exigé (bundle/décimal — tranche)');
      // [WarnNaUpdate] : sonde STATIQUE f(na) — un f qui ne coalesce pas le na de la clé
      // absente dégénère l'insert-or-update en update-only (le compteur n'incrémente jamais)
      // sonde = ré-abaissement du corps ⇒ swap-restore des diagnostics (pin i — sinon tout
      // warning de lowering du corps de f sort en DOUBLE, exponentiel sous nestage)
      const savedD = this.diagnostics.splice(0), savedU = this.unsupported.splice(0);
      const prevProbe = this.inProbe;
      this.inProbe = true;
      let probeRes: number | null;
      try {
        probeRes = lam.apply([NA], args[2]);
      } finally {
        this.inProbe = prevProbe;
        this.diagnostics.length = 0; this.diagnostics.push(...savedD);
        this.unsupported.length = 0; this.unsupported.push(...savedU);
      }
      if (probeRes !== null && this.isConstNa(probeRes)) {
        this.warn('WarnNaUpdate', args[2], 'f(na) est statiquement na — sur clé ABSENTE l\'update ne crée jamais l\'entrée ; coalescer : (v) -> nz(v, défaut) + …');
      }
      // update(k, f) ≡ insert(k, f(get(k))) — LA loi (§3.3), le réseau composé la RÉALISE
      return writeNet([fRes], this.isSomeCell(fRes, e));
    }
    return this.unsup(e, `« ${name} » n'est pas une méthode container S2`);
  }

  /** Awesome Oscillator = sma(hl2, 5) − sma(hl2, 34) (périodes FIXES). Partagé par `awesome` et `accelerator`. */
  private awesomeNode(at: { from: number; to: number }): number {
    const hl2 = this.srcNode('hl2', at);
    const sma = (p: number): number => this.node({ op: 'kernel', id: 'sma', field: null }, [hl2], at, 'warmup', [this.cst(p, at)]);
    return this.node({ op: 'bin', o: '-' }, [sma(5), sma(34)], at, 'propagate');
  }

  /** TSI = 100·EMA(EMA(Δx,lD),sD) / EMA(EMA(|Δx|,lD),sD), Δx=change(x,1), garde |dénom|<1e-9 → na. Partagé par
   *  `tsi` et `smiErgodic` (= tsi + ema(tsi, signal)). lD/sD = nœuds période (const|input). */
  private tsiNode(x: number, lD: number, sD: number, at: { from: number; to: number }): number {
    const d = this.node({ op: 'kernel', id: 'change', field: null }, [x], at, 'warmup', [this.cst(1, at)]);
    const absd = this.node({ op: 'math', fn: 'abs' }, [d], at, 'propagate');
    const dblEma = (src: number): number => this.node({ op: 'kernel', id: 'ema', field: null }, [this.node({ op: 'kernel', id: 'ema', field: null }, [src], at, 'warmup', [lD])], at, 'warmup', [sD]);
    const num = dblEma(d), den = dblEma(absd);
    const guard = this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'math', fn: 'abs' }, [den], at, 'propagate'), this.cst(1e-9, at)], at, 'propagate');
    return this.node({ op: 'select' }, [guard, this.cst(NaN, at), this.node({ op: 'bin', o: '*' }, [this.node({ op: 'bin', o: '/' }, [num, den], at, 'propagate'), this.cst(100, at)], at, 'propagate')], at, 'propagate');
  }

  /** +DM / −DM per-barre (Wilder) : upMove = ΔH = H−H[1] ; dnMove = −ΔL = L[1]−L ; +DM = (up>dn ET up>0) ? up : 0 ;
   *  −DM = (dn>up ET dn>0) ? dn : 0. Le natif init un Float32Array à 0 et ne pose DM[0]=NaN qu'à bar0 : un TROU
   *  (i≥1, up na) tombe donc sur le DÉFAUT 0 (ternaire faux), PAS na. On reproduit à l'octet : nz(select, 0) rend
   *  le trou → 0, puis + barZero (delay(cst(0),1) = na@bar0 / 0 sinon, O0≡O3-safe) restaure le NaN de bar0 SEUL.
   *  Partagé par le record `directionalMovement` et `adx` (qui lisse pdm/ndm en smma). SOURCELESS (high/low). */
  private dmNodes(at: { from: number; to: number }): { plus: number; minus: number } {
    const H = this.srcNode('high', at), L = this.srcNode('low', at);
    const upMove = this.node({ op: 'bin', o: '-' }, [H, this.node({ op: 'delay', n: 1 }, [H], at, 'warmup')], at, 'propagate'); // ΔH
    const dnMove = this.node({ op: 'bin', o: '-' }, [this.node({ op: 'delay', n: 1 }, [L], at, 'warmup'), L], at, 'propagate'); // L[1]−L
    const gt = (a: number, b: number): number => this.node({ op: 'cmp', o: '>' }, [a, b], at, 'propagate');
    const and = (a: number, b: number): number => this.node({ op: 'logic', o: 'and' }, [a, b], at, 'propagate');
    const z = this.cst(0, at);
    const barZero = this.node({ op: 'delay', n: 1 }, [z], at, 'warmup'); // na@bar0, 0@i≥1 (mask du NaN de bar0 natif)
    const dm = (cmp: number, mv: number): number =>
      this.node({ op: 'bin', o: '+' }, [this.node({ op: 'nz' }, [this.node({ op: 'select' }, [cmp, mv, z], at, 'propagate'), z], at, 'absorb'), barZero], at, 'propagate');
    return {
      plus: dm(and(gt(upMove, dnMove), gt(upMove, z)), upMove),
      minus: dm(and(gt(dnMove, upMove), gt(dnMove, z)), dnMove),
    };
  }

  /** A/D (Accumulation/Distribution) = cum(clv·volume), clv = ((C−L)−(H−C))/(H−L) garde H−L<1e-9 → 0. La barre 0
   *  EST incluse (clv fini dès b0). Partagé par `ad` et `chaikinOscillator` (= ema(ad, rapide) − ema(ad, lente)). */
  private adNode(at: { from: number; to: number }): number {
    const H = this.srcNode('high', at), L = this.srcNode('low', at), C = this.srcNode('close', at);
    const bin = (o: '-' | '/' | '*', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], at, 'propagate');
    const range = bin('-', H, L);
    const clv = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '<' }, [range, this.cst(1e-9, at)], at, 'propagate'), this.cst(0, at), bin('/', bin('-', bin('-', C, L), bin('-', H, C)), range)], at, 'propagate');
    return this.node({ op: 'kernel', id: 'cum', field: null }, [bin('*', clv, this.srcNode('volume', at))], at, 'warmup');
  }

  /** SWMA symétrique [1,2,2,1] BRUT : s + 2·s[1] + 2·s[2] + s[3] (NON normalisé — le /6 est à la charge de
   *  l'appelant, ex. le signal RVI ; les num/den RVI l'utilisent brut car le /6 se cancelle dans le ratio). */
  private swmaNode(s: number, at: { from: number; to: number }): number {
    const d = (n: number): number => this.node({ op: 'delay', n }, [s], at, 'warmup');
    const bin = (l: number, r: number): number => this.node({ op: 'bin', o: '+' }, [l, r], at, 'propagate');
    const two = (x: number): number => this.node({ op: 'bin', o: '*' }, [this.cst(2, at), x], at, 'propagate');
    return bin(bin(bin(s, two(d(1))), two(d(2))), d(3)); // s + 2·s[1] + 2·s[2] + s[3]
  }

  /** valide un nœud de PÉRIODE (déjà lowered) : const|input entier min≤n≤nMax (ou CONST-only). `min` par défaut 1
   *  (0<n) ; un min>1 sert les indicateurs à plancher (ex. lsma : régression sur ≥2 points, natif = all-NaN si n<2).
   *  Sur input, seul le const est validable à la compile — un min>1 borne le const, l'input reste au contrat runtime.
   *  Retourne le nœud si valide, sinon null (après diag propre — jamais un throw). Dégraisse les lowerings-compositions. */
  private periodArg(nd: number, arg: { from: number; to: number }, label: string, constOnly = false, min = 1): number | null {
    const nv = this.nodes[nd];
    if (nv.o.op !== 'const' && !(nv.o.op === 'input' && !constOnly)) {
      this.unsup(arg, nv.o.op === 'input' && constOnly ? `période de ${label} : CONST exigée (un input n'est pas supporté ici)` : `période de ${label} ${constOnly ? 'CONST ' : ''}ni const ni input dans la tranche`);
      return null;
    }
    if (nv.o.op === 'const' && (!Number.isInteger(nv.o.v) || nv.o.v < min || nv.o.v > this.nMax)) { this.err('ErrArg', arg, `longueur de ${label} : entier ${min > 1 ? `${min} ≤ n` : '0 < n'} ≤ ${this.nMax} exigé — reçu ${nv.o.v}`); return null; }
    return nd;
  }

  private constOf(id: number): number | null {
    const n = this.nodes[id];
    if (n === undefined) return null; // vague sans-différé : l'idiome `?? -1` des appelants déréférençait nodes[-1] quand l'expr échouait (dag-forcé) — CRASH « reading 'o' » ; null = la voie que chaque appelant gère déjà (unsup nommé)
    return n.o.op === 'const' ? n.o.v : null;
  }

  /** enrobe `body` d'une garde RUNTIME « période ≥ min » quand nD est un INPUT (le CONST est déjà borné par
   *  periodArg à la compile). Un input < min au runtime → na PARTOUT (natif : n<min → all-NaN, ex. lsma/corr/
   *  histVol/linRegSlope). nD se broadcaste en colonne (interp: out.fill(v) ; wasm idem), cmp par barre. Const :
   *  jamais enrobé (déjà ≥min ⇒ cmp folderait false). Retourne body inchangé si nD const. */
  private minPeriodBody(body: number, nD: number, min: number, e: { from: number; to: number }): number {
    if (this.nodes[nD].o.op !== 'input') return body;
    const guard = this.node({ op: 'cmp', o: '<' }, [nD, this.cst(min, e)], e, 'propagate');
    return this.node({ op: 'select' }, [guard, this.cst(NaN, e), body], e, 'propagate');
  }

  /** BUNDLE de composition record : `fields[i]` porté par `deps[i]`. Utilisé par les builtins-record compositions
   *  (keltner/donchian/envelopes…) et le RecordLit. Le nœud est LOWERING-ONLY (jamais évalué : proj se résout au
   *  lowering, puis DCE). `fields.length === deps.length` (contrat d'appel). */
  private recordNode(fields: string[], deps: number[], at: { from: number; to: number }): number {
    return this.node({ op: 'record', fields }, deps, at, 'propagate');
  }

  /** T3/P1-a fns : la LAMBDA d'une position HO, sous forme d'APPLY — miroir d'infer.lambdaArg.
   * Formes admises : Arrow inline (chemin historique, envs PAR RÉFÉRENCE — nœuds
   * byte-identiques à l'ancien inner=new Map(env)), placeholder `_` (corps nu, arité 1),
   * et P1-a/R3 : toute VALEUR-fonction (réf-de-def nue, liaison fn, if-fonction, appel-
   * combinateur) routée par la SONDE dagFnProbe — la MÊME évaluation que l'infer (une
   * approximation de route était une divergence accept/unsup, cinq findings payés).
   * L'apply retourné porte TOUTE la discipline de capture (applyDagFn) ; les appelants ne
   * touchent plus jamais un env de corps. */
  private lambdaOf(a: Arg | undefined, arity: number, what: string, env: Map<string, number>, flex2?: { fv?: DagFnVal }): { apply: (bound: number[], at: { from: number; to: number }) => number | null } | null {
    const v = a?.value;
    let fv: DagFnVal | null = null;
    if (v && v.kind === 'Arrow') {
      const params: string[] = [];
      if (v.lhs.kind === 'Ident') params.push(v.lhs.name);
      else if (v.lhs.kind === 'Paren') {
        for (const it of v.lhs.items) {
          // R2 F-6 / R8 F-4 : item-RANGE refusé NOMMÉ (un range ACCOMPAGNÉ du bon compte
          // passait muet — l'arité seule ne le voyait pas) ; non-Ident nu droppé
          // (pré-existant, byte-compat T8) — miroir exact d'infer.lambdaArg.
          if (it.rangeTo !== null) { this.unsup(a as Arg, 'paramètres de lambda : des identifiants nus (rejeté à l\'inférence)'); return null; }
          if (it.value.kind === 'Ident') params.push(it.value.name);
        }
      }
      // c.3 M9 : à une position FLEX ([1, 2] — vec.sortBy/topK), l'Arrow à 2 paramètres est
      // un COMPARATEUR : elle sort par flex2 (le bloc commun ci-dessous) au lieu de l'unsup.
      if (params.length !== arity && !(flex2 !== undefined && params.length === 2)) { this.unsup(a as Arg, `la lambda de ${what} attend ${flex2 !== undefined ? '1–2' : arity} paramètre(s)`); return null; }
      fv = { fk: 'lam', params, body: v.rhs, env, strEnv: this.strEnv, fnEnv: this.fnEnv, key: {}, inline: true };
    } else if (v) {
      // R14 F-1 amendé R15 F-1 : la position HO ADOPTE le {data} — mais SEULEMENT un corps
      // qui ne MENTIONNE PAS `_`. Le gate `_` de la sonde ne tire que si `_` est NON-LIÉ
      // (relaxation R4 F-1) : sous un wrap T8 ENGLOBANT, un corps-`_` fn-shaped se sondait
      // et son {data} lisait le `_` EXTERNE — l'apply () => n ignorait bound = VALEURS
      // FAUSSES muettes (8 verbes, R15 F-1). Un corps-`_` appartient au wrap : sonde à
      // ÉCART (le verdict FN reste possible — R4 F-1, useF((y) -> y + _, 1)), puis le
      // wrap re-lie `_` à chaque apply. Un corps SANS `_` : abaissement sondé ≡
      // wrap-appliqué (CSE) — adoption, émissions réelles ; c'est lui qui porte la
      // linéarité R14 (22 s → 0,4 ms à d=22). Consigné : les corps-`_` fn-shaped gardent
      // le double sonde+wrap (les idiomes plats `_ * 2`/`_.close` ne sondent jamais).
      if (isBareUnderscore(v)) {
        // ST8 (statué owner 2026-07-27) : à une position LAMBDA, un `_` NU est TOUJOURS
        // le placeholder (l'élément) — aucune liaison externe de `_`, d'AUCUN rail, n'y
        // capture (le privilège fn était un accident d'ordre de résolution ; les rails
        // donnée/chaîne cédaient déjà, R15/PRE). Ailleurs `_` reste un nom ordinaire.
        // fv reste null → wrap (arité 1) ou refus historique.
      } else if (mentionsUnderscore(v) && !this.stdlibFnArgCallDag(v, env) && !this.userFnArgCallDag(v, env)) { // b-20 F-3 : UNIFIÉ sur les prédicats du gate de sonde
        // R17 F-1 : la sonde-`_` n'est JAMAIS fatale (miroir dag du fix infer R16 F-2) —
        // son échec comme son verdict données retombent sur le wrap qui re-lie `_`.
        // c.3 : à une position FLEX, un appel-combinateur stdlib (`order.by(_.close)`)
        // n'appartient pas au wrap — il prend la sonde normale (miroir infer, cmpCall).
        const probed = this.probeUnderscoreBody(v, env);
        if (probed !== 'data') fv = probed;
      } else {
        const probed = this.dagFnProbe(v, env, true); // position lambda (R19 F-1)
        if (probed === null) return null; // fn-formée cassée : émissions conservées
        if (isDataNode(probed)) {
          if (probed.data === null) return null; // échec données : causes conservées
          if (arity === 1) {
            const n = probed.data;
            return { apply: () => n };
          }
          this.unsup(a ?? { from: 0, to: 0 }, `${what} attend une lambda (p) -> corps`);
          return null;
        }
        if (probed !== 'data') fv = probed;
      }
    }
    // c.3 M9 (miroir infer.lambdaArg) : à une position FLEX, l'ARITÉ DE LA VALEUR route —
    // un verdict FN d'arité 2 sort par flex2 (comparateur) ; un mélange 1↔2 dans un
    // if-fonction est refusé NOMMÉ ; arité 1 (et tout NON-fn : wrap `_`, adoption) reste
    // le chemin clé SCELLÉ, lignes et octets inchangés.
    if (flex2 !== undefined && fv !== null) {
      // c3 F-4 rév. c-4 F-1/F-6 (ST13, miroir infer) : feuille {1,2} (def à défauts) =
      // AMBIGUË ⇒ refus ; {1}/{2} ⇒ refus mixte ; sinon 2 présent ⇒ comparateur
      // (PRE-compat {3}/{2}) ; sinon clé.
      const leaf: Array<Set<number>> = [];
      this.dagFnValLeafAritySets(fv, leaf);
      if (leaf.some((st) => st.has(1) && st.has(2))) {
        this.unsup(a as Arg, 'un def à paramètre PAR DÉFAUT est AMBIGU à une position de tri — order.by(f) pour la clé, (a, b) -> f(a, b) pour le comparateur (rejeté à l\'inférence)');
        return null;
      }
      const has1 = leaf.some((st) => st.has(1)), has2 = leaf.some((st) => st.has(2));
      if (has1 && has2) {
        this.unsup(a as Arg, 'les deux branches d\'un if-fonction de tri doivent partager l\'arité — clé (x) -> … ou comparateur (a, b) -> dir, jamais un mélange (rejeté à l\'inférence)');
        return null;
      }
      if (has2) { flex2.fv = fv; return null; }
    }
    if (fv === null) {
      if (v && arity === 1) {
        // T8 : placeholder `_` — une expression NUE en position de lambda MONO-ARG est une
        // lambda implicite de paramètre `_` (miroir EXACT d'infer.lambdaArg)
        fv = { fk: 'lam', params: ['_'], body: v, env, strEnv: this.strEnv, fnEnv: this.fnEnv, key: {}, inline: true };
      } else {
        this.unsup(a ?? { from: 0, to: 0 }, `${what} attend une lambda (p) -> corps`);
        return null;
      }
    }
    const val = fv;
    return { apply: (bound, at) => this.applyDagFn(val, bound, at, arity, what) };
  }

  // ── P1-a : fonctions PREMIÈRE CLASSE — le jumeau lowering (DESIGN-flux-first-class-fns) ──


  /** R3 (architecture de sonde) : l'ÉVALUATION d'une expression fn-capable — protocole
   * TROIS-ÉTATS, le cœur du miroir exact avec l'infer (qui route par ÉVALUATION, jamais
   * par approximation — trois rounds de revue avaient payé des bugs du peek boolean) :
   * - DagFnVal  ⇒ c'est une fonction (émissions de route conservées) ;
   * - 'data'    ⇒ ce n'est PAS une fonction — ZÉRO émission, l'appelant prend la voie
   *   données (les nœuds éventuellement créés en route — args, cond — sont soit CSE-unifiés
   *   avec ceux de la voie données, soit ORPHELINS balayés par la DCE (sweepDag) : les
   *   nœuds non-hash-consés (input, scan) dupliqués par une sonde jetée sont morts —
   *   byte-sûreté PROUVÉE par différentiel R4, le hash-consing seul ne suffisait pas) ;
   * - null      ⇒ fn-FORMÉE mais CASSÉE (ceintures/échecs) — émissions CONSERVÉES,
   *   l'appelant ÉCHOUE sans voie données (jamais un double-diagnostic). */

  /** c31-F-3 (fixMATCH) : le masquage TRIPLE (chaîne / fn / clés COMPOSÉES) des noms liés
   * par un BRAS de match — le 7e lieur, seul à n'en avoir aucun (les 6 autres le font).
   * LIFO, restauration exacte. */
  private withArmMask<T>(outer: Map<string, number>, inner: Map<string, number>, f: () => T): T {
    const savedS: Array<[string, string]> = [];
    const savedF: Array<[string, DagFnVal]> = [];
    for (const nm of inner.keys()) {
      if (outer.has(nm) && outer.get(nm) === inner.get(nm)) continue;
      const ps = this.strEnv.get(nm); if (ps !== undefined) { savedS.push([nm, ps]); this.strEnv.delete(nm); }
      const pf = this.fnEnv.get(nm); if (pf !== undefined) { savedF.push([nm, pf]); this.fnEnv.delete(nm); }
      const pfx = nm + '.';
      for (const [k, pv] of [...this.fnEnv]) if (k.startsWith(pfx)) { savedF.push([k, pv]); this.fnEnv.delete(k); }
    }
    if (savedS.length === 0 && savedF.length === 0) return f();
    try { return f(); } finally {
      for (let i = savedF.length - 1; i >= 0; i--) this.fnEnv.set(savedF[i][0], savedF[i][1]);
      for (let i = savedS.length - 1; i >= 0; i--) this.strEnv.set(savedS[i][0], savedS[i][1]);
    }
  }

  /** P1-d (D-D1) : les CHAMPS-FONCTION d'un record de config — le 4e rail du patron
   * strEnv/fnEnv. Rend la map champ→DagFnVal d'une expression-config (RecordLit à
   * champs-fn, Ident lié à clés composées, if-de-configs → sel PAR CHAMP, with =
   * les fnFields du récepteur RIDENT), null si l'expression n'est pas une config.
   * L'infer a déjà statué la légalité (ensembles alignés, pas d'imbrication) — ici
   * on ABAISSE, fail-closed (mismatch ⇒ null, jamais une perte muette). */
  private configFieldsOf(x0: Expr, env: Map<string, number>): Map<string, DagFnVal> | null {
    const x = deparen(x0);
    if (x.kind === 'Record') {
      const out = new Map<string, DagFnVal>();
      for (const f of x.fields) {
        const fv = this.dagFnProbe(f.value, env, false, true); // sonde fn-capable sans gate (miroir infer : champ synthFnCapable)
        if (fv !== null && fv !== 'data' && !isDataNode(fv)) out.set(f.name, fv);
      }
      return out.size > 0 ? out : null;
    }
    if (x.kind === 'Ident') {
      const out = new Map<string, DagFnVal>();
      const pref = x.name + '.';
      for (const [k, v] of this.fnEnv) if (k.startsWith(pref)) out.set(k.slice(pref.length), v);
      return out.size > 0 ? out : null;
    }
    if (x.kind === 'If' || x.kind === 'Ternary') {
      const t = this.configFieldsOf(x.then, env);
      const f = this.configFieldsOf(x.else, env);
      if (t === null || f === null) return null;
      const keys = [...t.keys()].sort();
      if (keys.join(',') !== [...f.keys()].sort().join(',')) return null; // l'infer refuse déjà (D-D1)
      const cond = this.expr(x.cond, env);
      if (cond === null) return null;
      const out = new Map<string, DagFnVal>();
      for (const k of keys) out.set(k, { fk: 'sel', cond, t: t.get(k) as DagFnVal, f: f.get(k) as DagFnVal });
      return out;
    }
    if (x.kind === 'With') return this.configFieldsOf(x.receiver, env); // data-update seul (infer refuse l'update fn) — les champs-fn RIDENT
    return null;
  }

  /** P1-d : dernier-bind-gagne pour les clés COMPOSÉES d'une config (`nm.champ`). */
  private clearConfigKeys(nm: string): void {
    const pref = nm + '.';
    for (const k of [...this.fnEnv.keys()]) if (k.startsWith(pref)) this.fnEnv.delete(k);
  }

  private dagFnValueOf(x0: Expr, env: Map<string, number>): DagFnRes {
    const x = deparen(x0);
    // P1-d (D-D1) : la projection d'un champ-fonction d'une CONFIG liée — les clés
    // composées `cfg.cmp` résolvent AVANT toute autre lecture Member (jamais un ns :
    // seuls les binds-config écrivent des clés composées).
    if (x.kind === 'Member') {
      const rcv = deparen(x.receiver); // P1-d.2 (fixPAREN) : (cfg).cmp ≡ cfg.cmp
      // c31-F-2 (fixVAL) en forme NUE (b45-F-3a — la MÊME règle de clôture aux 2 faces) :
      // unit/meas réservés au DISPATCH NU gagnent aussi au mode-VALEUR.
      if (rcv.kind === 'Ident' && !(x.receiver.kind === 'Ident' && isReservedNs(x.receiver.name))) {
        const hitC = this.fnEnv.get(`${rcv.name}.${x.field}`);
        if (hitC !== undefined) return hitC;
      }
    }
    switch (x.kind) {
      case 'Arrow': {
        const params: string[] = [];
        let badP = false;
        if (x.lhs.kind === 'Ident') params.push(x.lhs.name);
        else if (x.lhs.kind === 'Paren') {
          for (const it of x.lhs.items) {
            if (it.rangeTo === null && it.value.kind === 'Ident') params.push(it.value.name);
            else badP = true;
          }
        } else badP = true;
        // R2 F-6 : ceintures MIROIR de la validation de création d'infer — un item non-Ident/
        // range JETÉ en silence changeait l'ARITÉ abaissée ((a, 2) -> a lowerisait arité 1) ;
        // un param répété laissait « le dernier gagne ».
        if (badP) { this.unsup(x, 'paramètres de lambda : des identifiants nus (rejeté à l\'inférence)'); return null; }
        const dupP = params.find((p, i) => params.indexOf(p) !== i);
        if (dupP !== undefined) { this.unsup(x, `paramètre « ${dupP} » répété dans la lambda (rejeté à l'inférence)`); return null; }
        // capture = SNAPSHOT (lambda liable — l'infer a validé les paramètres à la création)
        return { fk: 'lam', params, body: x.rhs, env: new Map(env), strEnv: new Map(this.strEnv), fnEnv: new Map(this.fnEnv), key: {} }; // key = identité de FERMETURE (R3 F-4)
      }
      case 'Ident': {
        const local = this.fnEnv.get(x.name);
        if (local !== undefined) return local;
        const d = this.defs.get(x.name);
        if (d !== undefined && !UNSHADOWABLE_CALL_NAMES.has(x.name) && !this.strEnv.has(x.name) && !env.has(x.name)) {
          return { fk: 'def', def: d };
        }
        // R10 F-2 : un bind ÉCHOUÉ (causes différées) référencé ici est CASSÉ — null,
        // causes RÉALISÉES (miroir exact des chemins Ident-donnée et appel) — JAMAIS
        // 'data' : reclassé 'data', le fold voyait (fn, 'data') et un « if mixte »
        // USURPAIT la vraie cause ; en bras MORT, la sonde jette les causes et le fold
        // prend le vif (jumeau exact). Gardé par l'absence de liaison VIVE (un nom
        // re-lié depuis appartient à sa liaison).
        if (!env.has(x.name) && !this.strEnv.has(x.name)) {
          const failed = this.failedBinds.get(x.name);
          if (failed) {
            this.unsupported.push(...failed);
            if (!this.inProbe) for (const [k, v] of this.failedBinds) if (v === failed) this.failedBinds.delete(k); // pin (iii) : jamais consommé sous sonde
            return null;
          }
        }
        return 'data'; // liaison donnée/chaîne/host — la voie données parle (ses propres ceintures)
      }
      case 'If': case 'Ternary': {
        const cond = this.expr(x.cond, env);
        if (cond === null) return null; // cond cassée : émissions réelles conservées (l'if données échouerait pareil)
        // R5 F-1 : ceinture [ColLift] MIROIR du if-donnée — une cond bundle mourrait
        // tardivement aux 3 moteurs dans le select de l'apply (« dag forgé »)
        if (this.isBundleNode(cond)) {
          return this.unsup(x, 'condition COLONNE/bundle — la condition d’un if/?: est un signal scalaire (réduire la colonne, ou indexer un élément : m[i])');
        }
        // R8 F-1 : le fold CONST se décide À LA CRÉATION AUSSI — miroir exact du if-donnée
        // (expr case 'If') : seul le bras PRIS se construit en émissions réelles ; le bras
        // MORT s'évalue en SONDE (diagnostics/unsups/hasLive restaurés). Sans ça, la
        // CONSTRUCTION du bras mort (cond d'un sel imbriqué, binds d'un let/bloc, args d'un
        // combinateur) émettait pour de vrai : un unsup A11 de CODE MORT tuait un programme
        // dont le jumeau données compile, un live() y badgeait les deux canaux (le fold R6
        // F-1 de l'APPLY arrivait trop tard — la création avait déjà abaissé).
        // R13 F-1 : la cellule If COMPLÈTE ses verdicts DONNÉES avec les NŒUDS déjà
        // abaissés — le miroir EXACT des trois queues d'expr(If) (fold const / na /
        // runtime). Jeter le nœud d'un bras-conteneur (norm3 R12) ré-abaissait l'if
        // entier au niveau au-dessus : T(d) = 2·T(d−1) re-vivait à travers les chaînes
        // if-de-blocs (jusqu'au FAUX REFUS [ErrTotal] avec un input dans l'imbrication).
        // Après quoi PLUS AUCUN conteneur récursif ne rend 'data' NU : la classe meurt
        // par construction. {data: null} (échec données) se juge comme un bras CASSÉ.
        const norm = (r: DagFnRes): DagFnVal | null | 'data' => (isDataNode(r) ? (r.data === null ? null : 'data') : r);
        const armNode = (r: DagFnRes, arm: Expr): number | null => (isDataNode(r) ? r.data : this.expr(arm, env));
        const armShapeProbed = (r: DagFnRes, arm: Expr): number | null => (isDataNode(r) ? r.data : this.probeFn(() => this.expr(arm, env)));
        const markerish = (id: number): boolean => {
          const o = this.nodes[id].o;
          return o.op === 'record' && o.fields.length === 1 && parseEmptyMarker(o.fields[0]) !== null;
        };
        const cv = this.constOf(cond);
        if (cv !== null && !Number.isNaN(cv)) {
          const takenE = cv !== 0 ? x.then : x.else, deadE = cv !== 0 ? x.else : x.then;
          const takenR = this.dagFnValueOf(takenE, env);
          const taken = norm(takenR);
          if (taken === null) return null;
          // R14 F-2 : le bras PRIS s'abaisse ENTIÈREMENT avant la sonde du bras mort —
          // l'ordre de création des nœuds est l'IDENTITÉ DES KNOBS (`k<id>` — permutés,
          // le curseur agissait sur le MAUVAIS paramètre, silencieusement) et le CSE
          // premier-arrivé décide des spans (le span d'un `close` de bras MORT fuyait
          // sur le nœud vivant). expr(If) abaisse le pris d'abord (9149) et ne sonde le
          // mort qu'aux marqueurs.
          const takenN = taken === 'data' ? armNode(takenR, takenE) : undefined;
          if (takenN === null) return { data: null }; // R17 F-2 : le bras pris était DONNÉES — son échec est un échec DONNÉES (jamais « fn-cassée »)
          // R16 F-1 : le FG se CAPTURE pendant la sonde de verdict — la fuite au marqueur
          // se fait SANS ré-abaisser (le re-lower R15 était T(d)=2·T(d−1), 5e résurgence,
          // faux refus à d=13 sur données pures).
          let deadFG: { from: number; to: number } | null = null;
          const deadR = this.probeFn(() => {
            const r = this.dagFnValueOf(deadE, env);
            deadFG = this.formingGstar;
            return r;
          });
          const dead = norm(deadR);
          // R10 F-1 : le bras mort CASSÉ n'oppose RIEN (sonde jetée) — le fold prend le vif
          if (dead === null) {
            if (taken !== 'data') return taken;
            const tN0 = takenN as number;
            // R16 F-1 : même à sonde ÉCHOUÉE, le jumeau a sondé (probeArm sans restore) —
            // si le pris porte un marqueur, le FG atteint pendant la sonde fuit pareil
            if (this.isBundleNode(tN0) && this.hasMarkerDeep(tN0) && this.formingGstar === null && deadFG !== null) this.formingGstar = deadFG;
            return { data: tN0 }; // expansion de marqueurs sautée — « sonde échouée », résiduel honnête R8
          }
          if (taken === 'data' && dead === 'data') {
            // if de DONNÉES const-foldé : bras PRIS complété ; l'expansion de marqueurs lit
            // la forme du bras mort SONDÉ (miroir exact d'expr(If) — probeArm des marqueurs)
            const tN = takenN as number;
            if (this.isBundleNode(tN) && this.hasMarkerDeep(tN)) {
              // R15 F-2 amendé R16 F-1 : la fuite FG SANS ré-abaissement — le jumeau
              // probeArm sonde le mort dès que le pris porte un marqueur (#8.3b doit
              // tirer pareil), mais un {data} déjà abaissé se RÉUTILISE : la fuite vient
              // du FG CAPTURÉ pendant la sonde de verdict (le re-lower doublait chaque
              // niveau). Un bras 'data'-NU (feuille/Call — le verdict a bail avant les
              // args) se sonde en forme sous fuite : PREMIER abaissement, pas un double.
              if (this.formingGstar === null && deadFG !== null) this.formingGstar = deadFG;
              const oN = isDataNode(deadR) ? deadR.data : this.probeFGLeak(() => this.expr(deadE, env));
              if (oN !== null && this.isBundleNode(oN)) {
                return { data: this.expandMarkerDeep(tN, this.normBundle(oN, x), x) };
              }
            }
            return { data: tN };
          }
          // le MIXTE (deux bras ÉVALUABLES, un data un fn) reste refusé sous fold :
          // l'infer le refuse INDÉPENDAMMENT de cv (le join des types couvre les deux bras)
          if (taken === 'data' || dead === 'data') { this.unsup(x, 'if mixte fonction/donnée (rejeté à l\'inférence)'); return null; }
          return { fk: 'sel', cond, t: cv !== 0 ? (takenR as DagFnVal) : (deadR as DagFnVal), f: cv !== 0 ? (deadR as DagFnVal) : (takenR as DagFnVal) };
        }
        if (cv !== null) {
          // cond STATIQUEMENT na : AUCUN bras ne vit — les deux en SONDE. if de DONNÉES ⇒
          // naLike de la FORME (miroir exact de la queue na d'expr(If) : marqueurs croisés,
          // un bras cassé n'oppose que l'absence de forme — « sonde échouée » 8852/8853) ;
          // if de FONCTIONS ⇒ sel (l'apply rendra naLike) ; les deux cassés ⇒ ré-évaluation
          // réelle (émissions conservées, comportement d'avant — résiduel honnête).
          // R14 F-4 : la queue na LAISSE FUIR formingGstar — miroir EXACT de probeArm :
          // le jumeau données REFUSE un kernel de bras-na sous @ live(tf) (#8.3b), la
          // cellule doit tirer pareil. Le restore R9 F-1 ne vaut qu'au bras MORT d'un
          // fold cv-DÉFINI (que le jumeau n'évalue jamais).
          const armShapeNa = (r: DagFnRes, arm: Expr): number | null => (isDataNode(r) ? r.data : this.probeFGLeak(() => this.expr(arm, env)));
          const tR = this.probeFGLeak(() => this.dagFnValueOf(x.then, env));
          const fR = this.probeFGLeak(() => this.dagFnValueOf(x.else, env));
          const tV = norm(tR), fV = norm(fR);
          const tFn = tV !== null && tV !== 'data' ? (tR as DagFnVal) : null;
          const fFn = fV !== null && fV !== 'data' ? (fR as DagFnVal) : null;
          if ((tV === 'data' && fFn !== null) || (fV === 'data' && tFn !== null)) { this.unsup(x, 'if mixte fonction/donnée (rejeté à l\'inférence)'); return null; }
          if (tV === 'data' || fV === 'data') {
            const tN = tV === 'data' ? armShapeNa(tR, x.then) : null;
            const fN = fV === 'data' ? armShapeNa(fR, x.else) : null;
            const tB = tN !== null && this.isBundleNode(tN), fB = fN !== null && this.isBundleNode(fN);
            if (tB && fB) {
              const tE = this.expandMarkerDeep(this.normBundle(tN!, x), this.normBundle(fN!, x), x);
              return { data: markerish(tE) ? tE : this.naLike(tE, x) };
            }
            if (tB) return { data: markerish(tN!) ? tN! : this.naLike(this.normBundle(tN!, x), x) };
            if (fB) return { data: markerish(fN!) ? fN! : this.naLike(this.normBundle(fN!, x), x) };
            return { data: this.cst(NaN, x) };
          }
          if (tFn !== null || fFn !== null) return { fk: 'sel', cond, t: tFn ?? fFn!, f: fFn ?? tFn! };
          // R17 F-2 : les deux bras DONNÉES-cassés ({data: null} — A11 & co, ifs imbriqués
          // compris via la classification du fold) ⇒ le jumeau expr(If) dégrade en cst(na)
          // et COMPILE (ses deux sondes échouées) — la position ne décide plus de
          // l'acceptation. La ré-évaluation réelle ne reste que pour un bras FN-cassé
          // (résiduel honnête consigné R8).
          if (isDataNode(tR) && isDataNode(fR)) return { data: this.cst(NaN, x) };
          this.dagFnValueOf(x.then, env);
          this.dagFnValueOf(x.else, env);
          return null;
        }
        const tR2 = this.dagFnValueOf(x.then, env);
        const t = norm(tR2);
        // R14 F-2 : le bras THEN complète son nœud AVANT que ELSE ne commence (l'ordre de
        // création = l'identité des knobs, miroir exact d'expr(If) 9159-9160), et les
        // DEUX bras s'abaissent avant TOUT verdict (9161 — un échec du then n'avale plus
        // la cause du else).
        const tN2 = t === 'data' ? armNode(tR2, x.then) : undefined;
        const fR2 = this.dagFnValueOf(x.else, env);
        const f = norm(fR2);
        const fN2 = f === 'data' ? armNode(fR2, x.else) : undefined;
        if (tN2 === null || fN2 === null) return { data: null }; // R17 F-2 : échec de complétion d'un bras DONNÉES = échec DONNÉES
        if (t === null || f === null) return null;
        if (t === 'data' && f === 'data') {
          // if de DONNÉES à cond RUNTIME — la queue d'expr(If) VERBATIM sur les nœuds
          // complétés : ceinture décimale A11, bundles champ-par-champ, select BRUT
          // (cond NON-échantillonnée ici — miroir exact ; R6 F-2 ne vaut qu'aux APPLYS)
          const tN = tN2 as number;
          const fN = fN2 as number;
          if (this.decOf.has(tN) || this.decOf.has(fN)) {
            this.unsup(x, 'décimal sous une condition RUNTIME — un décimal est un scalaire par-run en ANALYSE (A11) : convertir (toFloat) avant de brancher');
            return { data: null }; // R19 F-3 : échec DONNÉES classifié (cause émise) — la queue na de l'appelant dégrade en cst(na) ≡ jumeau
          }
          if (this.isBundleNode(tN) || this.isBundleNode(fN)) return { data: this.selectBundles(cond, tN, fN, x) };
          return { data: this.node({ op: 'select' }, [cond, tN, fN], x, 'propagate') };
        }
        if (t === 'data' || f === 'data') { this.unsup(x, 'if mixte fonction/donnée (rejeté à l\'inférence)'); return null; }
        // R6 F-2 : la cond se porte BRUTE — l'échantillonnage @clock arrive à l'ÉMISSION
        // (selectApplied), dans le contexte d'horloge du site d'APPLY. L'échantillonner à
        // la CRÉATION (clockCtx du bind, souvent null) rendait des VALEURS FAUSSES sous @
        // (cond lue à la TF du chart, opérandes au bucket) — le jumeau données et la
        // capture-nœud (contrôle E de R6) échantillonnent à la LECTURE.
        return { fk: 'sel', cond, t: tR2 as DagFnVal, f: fR2 as DagFnVal };
      }
      case 'Let': {
        // portée : miroir du Let-donnée (le corps voit la liaison ; les 3 envs save/restore)
        return this.scopedLetFn(x, env);
      }
      case 'BlockExpr': {
        // R1 F-1 : le bloc en MODE-VALEUR — les binds passent le MÊME triage scopé que le
        // bloc-donnée (chaîne/fonction/nœud), le RÉSULTAT s'évalue en valeur-fonction.
        return this.scopedBlockFn(x, env);
      }
      case 'Call': {
        // appel-combinateur : l'inline du def/lam en MODE-fn (le corps s'évalue en valeur)
        return this.dagFnValueOfCall(x, env);
      }
      case 'Member': {
        // P1-c c.2 (D-C2/M5) : la résolution stdlib `ns.membre` en position VALEUR —
        // DERNIER recours, miroir exact d'infer.synthExpr[Member] : le receveur-Ident
        // n'est résolu par AUCUN rail (stdlibReceiverDag). Hit ⇒ la réf-de-def du
        // prélude (DagFnRes). TOUT le reste — receveur lié, non-Ident, membre inconnu —
        // rend 'data' : EXACTEMENT ce que l'absence de case rendait (le default), zéro
        // émission, zéro consommation (failedBinds compris — la voie données parle).
        if (x.receiver.kind === 'Ident' && this.stdlibReceiverDag(x.receiver.name, env)) {
          const ent = stdlibLookup(x.receiver.name, x.field);
          if (ent !== undefined) return { fk: 'def', def: ent.def };
        }
        return 'data';
      }
      default:
        return 'data';
    }
  }

  /** P1-c c.2 (D-C2) : le receveur d'un DERNIER RECOURS stdlib au lowering — le miroir
   * d'infer.stdlibReceiver, aux rails dag : les 3 envs (env/strEnv/fnEnv — l'infer les
   * porte tous dans SON env), defs, ctors, failedBinds (b-8 : un bind CASSÉ est « lié »
   * à l'infer [Synth poison] alors que le dag a fait env.delete — sans ce rail, le
   * prélude répondrait à la place de la cause différée), types utilisateur (miroir de la
   * garde variants/records/aliases) et namespaces builtins. */
  private stdlibReceiverDag(name: string, env: Map<string, number>): boolean {
    return !env.has(name) && !this.strEnv.has(name) && !this.fnEnv.has(name)
      && !this.defs.has(name) && !this.ctors.has(name) && !this.failedBinds.has(name)
      && !this.userTypeNames.has(name) && !NAMESPACE_NAMES.includes(name) && stdlibNs(name);
  }

  /** P1-c c.3 — miroir EXACT d'infer.stdlibCmpCall : l'appel d'un COMBINATEUR de
   * comparateurs du prélude (`order.by/byDesc/then/reverse`, receveur stdlib au dernier
   * recours). Gate structurel du `_`-probe (cf. dagFnProbe) et des positions de tri flex. */
  /** c-5 F-4 (miroir infer.stdlibFnArgCall) : appel d'un combinateur du prélude à
   * positions-FONCTION — le gate `_` de la sonde le laisse passer (lecture interne). */
  private stdlibFnArgCallDag(v0: Expr, env: Map<string, number>): boolean {
    const v = deparen(v0);
    if (v.kind !== 'Call') return false;
    const cal = deparen(v.callee);
    if (cal.kind !== 'Member' || cal.receiver.kind !== 'Ident') return false;
    const ns = cal.receiver.name;
    if (!this.stdlibReceiverDag(ns, env)) return false;
    const idx = stdlibFnParamIdx(ns, cal.field);
    if (idx === undefined || idx.size === 0) return false;
    return v.args.every((a, i) => idx.has(i) || !mentionsUnderscoreFreeArg(a.value, this.scanKDag(env))); // c11-F-3 : forme plate (no-op prouvé — miroir infer)
  }

  // b-20 F-3 : stdlibCmpCallDag SUPPRIMÉ — unifié sur stdlibFnArgCallDag/userFnArgCallDag
  // (deux prédicats pour une même décision de routage divergeaient — leçon b-3).

  /** c8-F1 (miroir infer.scanK) : LE k du scan `_` côté dag — une construction, partagée
   * lecture d'argument + confinement du carve-out (accord par construction). */
  private scanKDag(env: Map<string, number>): Parameters<typeof mentionsUnderscoreFreeArg>[1] {
    return {
      hoIdx: (n) => HO_LAMBDA_ARG_INDICES.get(n),
      isApplyCallee: (n) => !UNSHADOWABLE_CALL_NAMES.has(n) && (this.fnEnv.has(n) || this.defs.has(n)), // b-2 MED-2 + c9-F1 : l'échelle — une liaison de DONNÉES (env/strEnv) n'a pas rang au callee, le def reste l'apply-callee (miroir infer)
      isNamespace: (n) => this.nsNameLive(n, env), // b-3 HIGH-1 : SHADOW-AWARE (la vérité de nsReceiverName)
      labelAt: (qn, i) => OPT_ARG_NAMES[qn.split('.')[1] ?? '']?.[i], // b-9 F-1 : miroir infer
      stdlibHoIdx: (ns, m) => (this.stdlibReceiverDag(ns, env) ? stdlibFnParamIdx(ns, m) : undefined), // b-18 F-1 : miroir infer (positions-fn du prélude, shadow-aware)
      defFnIdx: (n, argc) => this.defFnIdxOfDag(n, argc, env), // b-20 F-2 rév. c8-F1/c9 : per-position, rails = échelle (miroir infer)
      defParamNames: (n) => this.defs.get(n)?.params.map((p) => p.name), // b25-F-1 : miroir infer
    };
  }

  /** miroir infer.defFnIdxOf — rails = L'ÉCHELLE DU CALLEE (c9-F1 : seule une liaison-FN
   * [fnEnv] tue ; env/strEnv = DONNÉES sans rang — le def garde la main ; failedBinds =
   * la cause du bind parle, pas le carve) + count-1-arg (c9-F2). */
  private defFnIdxOfDag(n: string, argCount: number, env: Map<string, number>): ReadonlySet<number> | undefined {
    // b30-F-1 ≡ c16-F-1 : le rail CTOR suit la démotion du TRIPLE (miroir infer.defFnIdxOf)
    if (UNSHADOWABLE_CALL_NAMES.has(n) || this.fnEnv.has(n) || (this.ctors.has(n) && !this.ctorDemotedByTriple(n, env))) return undefined;
    if (n === 'count' && argCount === 1) return undefined;
    const d = this.defs.get(n);
    if (d === undefined || deparen(d.body).kind !== 'Arrow') return undefined;
    const ix = appliedParamIdxOf(d, (c) => this.ctors.has(c));
    return ix.size > 0 ? ix : undefined;
  }

  /** b-20 F-2 rév. c8-F1 (miroir infer.userFnArgCall) : per-position + CONFINEMENT + count-1-arg. */
  private userFnArgCallDag(v0: Expr, env: Map<string, number>): boolean {
    const v = deparen(v0);
    if (v.kind !== 'Call') return false;
    const cal = deparen(v.callee);
    if (cal.kind !== 'Ident') return false;
    const ix = this.defFnIdxOfDag(cal.name, v.args.length, env); // count-1-arg compris (c9-F2, miroir infer)
    if (ix === undefined) return false;
    const d = this.defs.get(cal.name);
    // b23-F-3 + b24-F-1 (miroir infer) : liaison D14 — étiqueté par nom, positionnel au COMPTEUR
    let posIdx = 0;
    for (const a of v.args) {
      const pos = a.label !== null ? (d !== undefined ? d.params.findIndex((p) => p.name === a.label) : -1) : posIdx++;
      if (!(pos >= 0 && ix.has(pos)) && mentionsUnderscoreFreeArg(a.value, this.scanKDag(env))) return false;
    }
    return true;
  }

  /** P1-c c.3 (M9) + c3 F-4 : les arités EFFECTIVES par FEUILLE (miroir
   * infer.fnValLeafAritySets) — un def à DÉFAUTS admet [requis..len] ; lam = {len} ;
   * sel = ses feuilles. Le routage flex intersecte. */
  private dagFnValLeafAritySets(v: DagFnVal, out: Array<Set<number>>): void {
    if (v.fk === 'sel') { this.dagFnValLeafAritySets(v.t, out); this.dagFnValLeafAritySets(v.f, out); return; }
    if (v.fk === 'def') {
      const req = v.def.params.filter((pp) => pp.default_ === null).length;
      const set = new Set<number>();
      for (let k = req; k <= v.def.params.length; k++) set.add(k);
      out.push(set);
      return;
    }
    out.push(new Set([v.params.length]));
  }

  /** R3 : LA SONDE — l'entrée de routage fn-vs-données de TOUTES les positions fn-capables
   * du lowering. Filtre de FORME (zéro surcoût sur littéraux/binaires) + gate `_` (un
   * corps-placeholder ne se sonde jamais sous l'env externe — ErrUnbound parasite sinon ;
   * il appartient au wrap T8), puis l'ÉVALUATION 3-états. Remplace le peek boolean
   * (R1 F-3, R2 F-1/2/3, R3 F-1/5 : cinq findings payés sur l'approximation — l'exactitude
   * est désormais STRUCTURELLE : les deux étages routent par la même évaluation). */
  // b-15 HIGH-1 : `argMode` — aux positions d'ARGUMENT (fallback de dagArgFnProbe), le
  // gate `_` ne s'applique PAS : le miroir exact d'infer.synthFnCapable (qui sonde
  // inconditionnellement). Sans lui, `ap9(fn.id(_))` : l'infer résolvait le def-prélude
  // et lisait `_` à SON argument (machinerie interne D-B1) pendant que le gate dag
  // classait l'appel ENTIER 'data' → belt → F1 (fn.id/compose/pipe, 20/130 couples).
  // Le gate reste la loi aux positions à SPEC/lambdaOf (le wrap T8 y possède `_`).
  private dagFnProbe(e: Expr, env: Map<string, number>, atLambda = false, argMode = false): DagFnRes {
    // R4 F-1 : le gate `_` ne vaut que si `_` est NON-LIÉ ici — sous un wrap T8 (qui lie
    // `_` en nœud d'élément), une expression fn mentionnant `_` est une CAPTURE légitime
    // du placeholder externe (`vec.map(w, useF((y) -> y + _, 1))`) et DOIT se sonder.
    if (!fnShapeCapable(e)) return 'data';
    // c.3 (miroir infer.stdlibCmpCall) : un APPEL-combinateur `order.by/byDesc/then/reverse`
    // mentionnant `_` se sonde quand même — ses `_` vivent dans SES arguments (lecture
    // D-B1 par dagArgFnProbe) ; classé 'data', il partait en voie données et mourait au
    // belt « une lambda est une VALEUR-fonction » (les 4 combinateurs rendent une fonction :
    // aucun programme accepté ne change — le gate reste la loi partout ailleurs).
    if (!argMode && mentionsUnderscore(e) && !env.has('_') && !this.fnEnv.has('_') && !this.strEnv.has('_') && (atLambda || !this.defs.has('_')) && !this.stdlibFnArgCallDag(e, env) && !this.userFnArgCallDag(e, env)) return 'data'; // c-5 F-4 + b-20 F-2 : prélude ET defs-Arrow (miroir infer) // R18 F-3 amendé R19 F-1 ; b-15 : argMode = pas de gate (miroir infer) : un def « _ » est un nom ordinaire HORS positions lambda (ST8) — AUX positions lambda, le placeholder garde le corps-`_` (un def ne capture jamais le wrap : valeurs fausses muettes sinon)
    // R5 F-3 : une sonde JETÉE ('data') ne laisse AUCUNE trace — la DCE balaie ses nœuds
    // orphelins (R4), mais les TABLES ANNEXES (hasLive — le badge non-replayable #8.4) ne
    // passent pas par la DCE : un live() dans une branche MORTE const-foldée marquait le
    // programme entier. La voie données re-dérive ce qu'elle abaisse (un live vivant re-set).
    const live0 = this.hasLive;
    const r = this.dagFnValueOf(e, env);
    if (r === 'data') this.hasLive = live0; // 'data' NU seulement — un {data} garde son badge : son abaissement EST la voie données (R12 F-1)
    return r;
  }

  /** R12 F-1 : COMPLÈTE un verdict 'data' NU d'un corps de conteneur — le conteneur a
   * déjà abaissé son contexte (binds/params dans `env`) : abaisser le RÉSULTAT ici rend
   * le nœud complet, que l'appelant RÉUTILISE ({data}) au lieu de tout ré-abaisser.
   * Un échec rend null (émissions conservées — même contrat qu'avant). */
  private completeData(r: DagFnRes, e: Expr, env: Map<string, number>): DagFnRes {
    if (r !== 'data') return r;
    // R13 F-2 : un échec DONNÉES reste un échec DONNÉES — {data: null}, jamais null
    // (« fn-formée cassée ») : classé fn, un bloc/let/corps DONNÉES dont l'abaissement
    // échoue faisait tirer la ceinture pub-fn (« pub sur une liaison-fonction » sans
    // aucune fonction) et court-circuitait la ceinture callee non-nominale. Les
    // adoptants routent {data: null} par leur chemin d'échec HISTORIQUE.
    return { data: this.expr(e, env) };
  }

  private scopedLetFn(x: Extract<Expr, { kind: 'Let' }>, env: Map<string, number>): DagFnRes {
    // R1 F-1 : la DESTRUCTURE-donnée dont le CORPS rend une fonction est légale
    // (`let { p } = r in g`) — les champs se lient en DONNÉES (bindPat), les rails
    // chaîne/fn homonymes se masquent (triple dernier-bind, version lexicale).
    if (x.pat.tag !== 'ident') {
      const n = this.expr(x.value, env);
      if (n === null) return { data: null }; // R14 F-5 : échec DONNÉES-sûr (un record ne porte pas de fn v1) — jamais « fn-cassée »
      const env2 = new Map(env);
      // P1-d.3 (c30-F-1, fixLETD) : la DESTRUCTURE de config au mode-VALEUR — le miroir
      // EXACT du case 'Let' data (champs-fn → fnEnv, bindPat sur le reste).
      const cfP = this.configFieldsOf(x.value, env);
      const patD = cfP !== null ? { ...x.pat, fields: x.pat.fields.filter((f) => !cfP.has(f)) } : x.pat;
      if (!this.bindPat(patD, n, env2, x)) return null;
      const savedFn = this.fnEnv;
      const savedStr = this.strEnv;
      this.fnEnv = new Map(this.fnEnv);
      this.strEnv = new Map(this.strEnv);
      try {
        for (const f of x.pat.fields) { this.fnEnv.delete(f); this.strEnv.delete(f); const pfx = f + '.'; for (const k of [...this.fnEnv.keys()]) if (k.startsWith(pfx)) this.fnEnv.delete(k); } // c31-F-4 (fixLETD2) : le miroir du maskC de Let-donnée
        if (cfP !== null) for (const f of x.pat.fields) { const fvP = cfP.get(f); if (fvP !== undefined) this.fnEnv.set(f, fvP); }
        return this.completeData(this.dagFnValueOf(x.body, env2), x.body, env2); // R12 F-1 : le corps 'data' se COMPLÈTE ici (binds déjà abaissés) — {data} réutilisable
      } finally {
        this.fnEnv = savedFn;
        this.strEnv = savedStr;
      }
    }
    const nm = x.pat.name;
    const env2 = new Map(env);
    const savedFn = this.fnEnv;
    const savedStr = this.strEnv;
    this.fnEnv = new Map(this.fnEnv);
    this.strEnv = new Map(this.strEnv);
    try {
      const sv = this.svOf(x.value);
      if (sv !== undefined) { this.strEnv.set(nm, sv); env2.delete(nm); this.fnEnv.delete(nm); }
      else {
        const fv = this.dagFnProbe(x.value, env, false, true); // R3 : la SONDE remplace le peek // b-16 : bind fn-capable = position SANS wrap T8 ⇒ sonde sans gate (miroir synthFnCapable)
        if (fv === null) {
          // R19 F-3 amendé R20 F-2 : le nom fn-CASSÉ se lie à une SENTINELLE fn dans la
          // sonde du corps — un corps qui le nomme reste FN (causes conservées)
          const shape = this.probeFn(() => {
            const savedFn2 = this.fnEnv;
            this.fnEnv = new Map(this.fnEnv);
            this.fnEnv.set(nm, brokenFnSentinel(x.value)); // R21 F-1 : nommée nue = FN ; appliquée = {data: na}
            try { return this.dagFnValueOf(x.body, env2); } finally { this.fnEnv = savedFn2; }
          });
          return shape === 'data' || isDataNode(shape) ? { data: null } : null;
        }
        if (fv !== 'data' && !isDataNode(fv)) {
          this.fnEnv.set(nm, fv);
          env2.delete(nm);
          this.strEnv.delete(nm);
        } else {
          const n = isDataNode(fv) ? fv.data : this.expr(x.value, env); // R12 F-1 : nœud réutilisé
          if (n === null) {
            // R20 F-2 : le nom DONNÉES-cassé se lie à un placeholder na (genre correct)
            const shape = this.probeFn(() => {
              const env3 = new Map(env2);
              env3.set(nm, this.cst(NaN, x));
              return this.dagFnValueOf(x.body, env3);
            });
            return shape === 'data' || isDataNode(shape) ? { data: null } : null;
          }
          env2.set(nm, n);
          this.strEnv.delete(nm);
          this.fnEnv.delete(nm);
          // P1-d (D-D1) : la face CONFIG du let — clés composées `nm.champ` (portée du
          // corps : le fnEnv scopé les restaure à la sortie).
          this.clearConfigKeys(nm);
          const cfLet = this.configFieldsOf(x.value, env);
          if (cfLet !== null) for (const [fldL, fvL] of cfLet) this.fnEnv.set(`${nm}.${fldL}`, fvL);
        }
      }
      return this.completeData(this.dagFnValueOf(x.body, env2), x.body, env2); // R12 F-1 : le corps 'data' se COMPLÈTE ici (binds déjà abaissés) — {data} réutilisable
    } finally {
      this.fnEnv = savedFn;
      this.strEnv = savedStr;
    }
  }

  /** R18 F-2 amendé R19 F-2/F-3 : classer un CONTENEUR au bind cassé — le GENRE vient
   * du RÉSULTAT, jugé sous une sonde à écart qui MARCHE LA SUITE du bloc (les binds
   * postérieurs peuplent leurs rails : un résultat nommant une fn liée APRÈS l'échec
   * EST une fn) en tolérant les échecs (nom absent). Verdict fn OU fn-CASSÉE (null —
   * la preuve la plus forte que le résultat est une fonction) ⇒ null, causes
   * conservées (contre-exemple R14) ; données ⇒ {data: null} (queue na → cst(na)).
   * R21 F-2 : l'évidence du bind d'ENTRÉE est CONNUE de l'appelant (il vient de le
   * sonder) — `entry` la passe et la marche la SEED sans re-sonde. La re-dériver
   * (from=bi nu, R20) ré-abaissait tout le sous-arbre du bind d'entrée : T(d)=2·T(d−1),
   * 8e strate du 2^d (2^(d+4) appels dagFnValueOf mesurés, ~4 s à d=16 sur un
   * programme de 366 caractères que T19 abaisse PLAT). */
  private classifyBrokenBlock(x: Extract<Expr, { kind: 'BlockExpr' }>, from: number, inner0: Map<string, number>, entry?: 'fn' | 'data'): DagFnRes {
    const shape = this.probeFn((): DagFnRes => {
      const inner = new Map(inner0);
      const savedFn = this.fnEnv;
      const savedStr = this.strEnv;
      this.fnEnv = new Map(this.fnEnv);
      this.strEnv = new Map(this.strEnv);
      try {
        for (let i = from; i < x.binds.length; i++) {
          const b = x.binds[i];
          if (i === from && entry !== undefined) {
            // R21 F-2 : seed de l'évidence déjà dérivée — miroir EXACT des deux bras
            // cassés de la marche ci-dessous, sans la re-sonde.
            if (entry === 'fn') {
              this.fnEnv.set(b.name, brokenFnSentinel(b.value));
              inner.delete(b.name);
              this.strEnv.delete(b.name);
            } else {
              inner.set(b.name, this.cst(NaN, b));
              this.strEnv.delete(b.name);
              this.fnEnv.delete(b.name);
            }
            continue;
          }
          const sv = this.svOf(b.value);
          if (sv !== undefined) { this.strEnv.set(b.name, sv); inner.delete(b.name); this.fnEnv.delete(b.name); continue; }
          const fv = this.dagFnProbe(b.value, inner, false, true); // b-16 : bind fn-capable = position SANS wrap T8 ⇒ sonde sans gate (miroir synthFnCapable)
          if (fv !== null && fv !== 'data' && !isDataNode(fv)) { this.fnEnv.set(b.name, fv); inner.delete(b.name); this.strEnv.delete(b.name); continue; }
          // R20 F-2 : la marche PRÉSERVE L'ÉVIDENCE du genre — un bind fn-CASSÉ (sonde
          // null) se lie à une SENTINELLE fn (le résultat qui le NOMME reste FN ⇒ les
          // causes parlent — le traiter « absent » le faisait retomber 'data' :
          // cst(na) MUET d'une fn, régression vs R18 + violation D-A8) ; un bind
          // DONNÉES-cassé se lie à un placeholder na (rail donnée, genre correct).
          // R21 F-1 : le résultat qui l'APPLIQUE est un échec DONNÉES ({data: na} aux
          // portes d'apply) — une application n'est pas la fonction.
          if (fv === null) {
            this.fnEnv.set(b.name, brokenFnSentinel(b.value));
            inner.delete(b.name);
            this.strEnv.delete(b.name);
            continue;
          }
          const v = isDataNode(fv) ? fv.data : this.expr(b.value, inner);
          inner.set(b.name, v === null ? this.cst(NaN, b) : v);
          this.strEnv.delete(b.name);
          this.fnEnv.delete(b.name);
        }
        return this.dagFnValueOf(x.result, inner);
      } finally {
        this.fnEnv = savedFn;
        this.strEnv = savedStr;
      }
    });
    return shape === 'data' || isDataNode(shape) ? { data: null } : null;
  }

  /** R19 F-2c amendé R20 F-1 : un ARG cassé ne dit pas le genre de l'APPLY — le CORPS
   * le dit, sondé à écart avec les RAILS DÉJÀ TRIÉS (un corps qui rend un
   * paramètre-FONCTION est FN — les lier tous à na jetait le triage et avalait la
   * cause). Seuls les slots CASSÉS reçoivent le placeholder na. fn/fn-cassée ⇒ null
   * (les VRAIES causes parlent) ; données ⇒ {data: null} (queue na → cst(na)). */
  private classifyApplyShape(v: Extract<DagFnVal, { fk: 'def' | 'lam' }>, inner: Map<string, number>, innerStr: Map<string, string>, innerFn: Map<string, DagFnVal>, at: { from: number; to: number }): DagFnRes {
    const shape = this.probeFn((): DagFnRes => {
      const params = v.fk === 'def' ? v.def.params.map((q) => q.name) : v.params;
      const innerP = new Map(inner);
      for (const nm of params) {
        if (!innerP.has(nm) && !innerStr.has(nm) && !innerFn.has(nm)) innerP.set(nm, this.cst(NaN, at)); // slot cassé/absent ⇒ placeholder na
      }
      return this.invokeFnBodyAsVal(v, innerP, new Map(innerStr), new Map(innerFn), at);
    });
    return shape === 'data' || isDataNode(shape) ? { data: null } : null;
  }

  /** R1 F-1 : BlockExpr en MODE-VALEUR — miroir exact du bloc-donnée (triage scopé des
   * binds sur les 3 rails, restauration LIFO), le résultat évalué en DagFnVal. */
  private scopedBlockFn(x: Extract<Expr, { kind: 'BlockExpr' }>, env: Map<string, number>): DagFnRes {
    const inner = new Map(env);
    const savedFn = this.fnEnv;
    const savedStr = this.strEnv;
    this.fnEnv = new Map(this.fnEnv);
    this.strEnv = new Map(this.strEnv);
    try {
      for (let bi = 0; bi < x.binds.length; bi++) {
        const b = x.binds[bi];
        const sv = this.svOf(b.value);
        if (sv !== undefined) {
          this.strEnv.set(b.name, sv);
          inner.delete(b.name);
          this.fnEnv.delete(b.name);
          continue;
        }
        const fv = this.dagFnProbe(b.value, inner, false, true); // R3 : la SONDE remplace le peek // b-16 : bind fn-capable = position SANS wrap T8 ⇒ sonde sans gate (miroir synthFnCapable)
        if (fv === null) return this.classifyBrokenBlock(x, bi, inner, 'fn'); // R19 F-3 amendé R21 F-2 : l'évidence CONNUE (fn-cassé) est PASSÉE — la re-dériver doublait l'abaissement à chaque niveau
        if (fv !== 'data' && !isDataNode(fv)) {
          this.fnEnv.set(b.name, fv);
          inner.delete(b.name);
          this.strEnv.delete(b.name);
          continue;
        }
        const v = isDataNode(fv) ? fv.data : this.expr(b.value, inner); // R12 F-1 : nœud réutilisé
        if (v === null) return this.classifyBrokenBlock(x, bi, inner, 'data'); // R18 F-2 amendé R21 F-2 : l'évidence CONNUE (donnée-cassée ⇒ placeholder na) est PASSÉE, pas re-dérivée
        inner.set(b.name, v);
        this.strEnv.delete(b.name);
        this.fnEnv.delete(b.name);
        // P1-d (D-D1) : la face CONFIG du bind de bloc — même rail que Bind/Let.
        this.clearConfigKeys(b.name);
        const cfBlk = this.configFieldsOf(b.value, inner);
        if (cfBlk !== null) for (const [fldB, fvB] of cfBlk) this.fnEnv.set(`${b.name}.${fldB}`, fvB);
      }
      return this.completeData(this.dagFnValueOf(x.result, inner), x.result, inner); // R12 F-1 : résultat 'data' complété — le travail des binds n'est plus jeté
    } finally {
      this.fnEnv = savedFn;
      this.strEnv = savedStr;
    }
  }

  /** c15-F-6b : la DÉMOTION du ctor sur le TRIPLE (ctor ∧ liaison-DONNÉES ∧ def) — le
   * miroir de la lecture infer (Ident : `env.lookup` démet le ctor AVANT dispatch ; la
   * donnée est sans rang au callee c9-F3 ⇒ le def gagne). Sans elle, le dag construisait
   * le VARIANT pendant que l'infer exécutait le def : 12 cellules à message MENTEUR
   * (« + sur un record/variant ») ou arité-de-ctor hors-sujet. Guard ÉTROIT = strictement
   * la conjonction (un ctor sans liaison, ou sans def, garde le dispatch Q4b scellé —
   * fn-liaison inatteignable ici : son rung précède). failedBinds compte comme liaison
   * (le bind a existé — miroir de l'env poison à l'infer). UN prédicat, QUATRE lecteurs
   * dag (dagFnValueOfCall · bloc ctor de call · def-inline D9 · rail du carve
   * defFnIdxOfDag) + le miroir inline d'infer.defFnIdxOf — accord par construction
   * (c16-F-6 : le docblock disait « deux » pendant que la vague en posait trois). */
  private ctorDemotedByTriple(name: string, env: Map<string, number>): boolean {
    return this.defs.has(name) && !UNSHADOWABLE_CALL_NAMES.has(name)
      && (env.has(name) || this.strEnv.has(name) || this.failedBinds.has(name));
  }

  private dagFnValueOfCall(x: Extract<Expr, { kind: 'Call' }>, env: Map<string, number>): DagFnRes {
    const callee = deparen(x.callee);
    let target: DagFnRes = 'data';
    if (callee.kind === 'Ident') {
      const local = this.fnEnv.get(callee.name);
      if (local !== undefined && !UNSHADOWABLE_CALL_NAMES.has(callee.name)) target = local; // c-1-vague : le mode-VALEUR honore UNSHADOWABLE (miroir infer D-A6.2 — latent, exposé par argMode : une liaison `map` détournait l'appel)
      else if (!this.ctors.has(callee.name) || this.ctorDemotedByTriple(callee.name, env)) { // b23-F-1 : rail CTOR (loi b-7, miroir infer — le rung manquait à la table) ; c15-F-6b : démoté sur le TRIPLE
        // b-22 (racine du signalé b-21) : les gates !env.has/!strEnv.has TOMBENT — une
        // liaison de DONNÉES ne bloquait le def QUE dans ce mode (D9 statement et
        // infer.defEarly font defs-d'abord) : `def c9 + c9 = 3 + y9 = c9(lam, lam)`
        // partait en voie données → ceinture menteuse en prod. L'échelle du callee est
        // UNE : fn-liaison > defs > builtins > refus-DONNÉE (D1 étendu, les 2 étages —
        // et le rung CTOR au-dessus des defs, b23-F-1).
        const d = this.defs.get(callee.name);
        if (d !== undefined && !UNSHADOWABLE_CALL_NAMES.has(callee.name)) target = { fk: 'def', def: d };
      }
    } else {
      target = this.probeDataDiscarded(callee, env); // R3 : callee-EXPRESSION ; R13 F-4 : {data} jeté = traces roulées arrière
    }
    if (target === null) return null;
    if (target === 'data') return 'data'; // l'appel est un appel DONNÉES — la voie données parle (ses ceintures)
    return this.applyDagFnToVal(target, x.args, env, x);
  }

  /** L'apply en MODE-VALEUR (le résultat est une FONCTION, pas un nœud) — la moitié
   * « combinateur » : lie les arguments (labels D14 pour def/lam — miroir infer), évalue le
   * CORPS en DagFnVal sous les envs de la cible. R9 F-2/F-3 : un callee-SEL triage ses
   * args UNE fois puis distribue (miroir applyFnCallSiteDag — « un sel n'abaisse jamais
   * ses args deux fois » : un nœud à IDENTITÉ comme input, JAMAIS hash-consé, se
   * dupliquait par bras — 2 knobs pour UNE occurrence source, 2ⁿ en imbrication, valeurs
   * fausses muettes), et FOLD sa cond const (le 3e site d'apply — miroir R6 F-1/R8 F-1). */
  private applyDagFnToVal(v: DagFnVal, args: Arg[], env: Map<string, number>, at: { from: number; to: number }): DagFnRes {
    if (v.fk === 'sel') {
      // étiquettes : liaison POSITIONNELLE sur un if-fonction (statué #5) — belt miroir
      // du site d'appel (hier, la feuille liait l'étiquette EN SILENCE en dag-forcé)
      const lab = args.find((a) => a.label !== null);
      if (lab !== undefined) { this.unsup(lab, 'étiquette sur un if-fonction : liaison positionnelle (rejeté à l\'inférence)'); return null; }
      const vals: Array<{ n: number } | { s: string } | { f: DagFnVal }> = [];
      let brokenArg = false; // R20 F-3
      for (const a of args) {
        const sv = this.svOf(a.value);
        if (sv !== undefined) { vals.push({ s: sv }); continue; }
        const fv = this.dagArgFnProbe(a.value, env); // R3 : la SONDE remplace le peek ; P1-b : `_`-libre = lam implicite (D-B1)
        if (fv === null) return null;
        if (fv !== 'data' && !isDataNode(fv)) { vals.push({ f: fv }); continue; }
        const n = isDataNode(fv) ? fv.data : this.expr(a.value, env); // R12 F-1 : nœud réutilisé
        if (n === null) { brokenArg = true; vals.push({ n: this.cst(NaN, at) }); continue; } // R20 F-3 : placeholder na — le sel appliqué dira le genre
        vals.push({ n });
      }
      if (brokenArg) {
        // R20 F-3 : arg(s) cassé(s) — le SEL APPLIQUÉ (sous sonde, placeholders na) dit
        // le genre : fn/fn-cassée ⇒ null (causes) ; données ⇒ {data: null}
        const shape = this.probeFn(() => this.applyDagSelToVal(v, vals, env, at));
        return shape === 'data' || isDataNode(shape) ? { data: null } : null;
      }
      return this.applyDagSelToVal(v, vals, env, at);
    }
    if (v.fk === 'lam' && v.key === BROKEN_FN_SENTINEL_KEY) return { data: this.cst(NaN, at) }; // R21 F-1 : appliquer un bind fn-cassé = échec DONNÉES (jamais un verdict FN forcé)
    const params = v.fk === 'def' ? v.def.params : v.params.map((name) => ({ name, default_: null as Expr | null }));
    const positional = args.filter((a) => a.label === null);
    if (positional.length > params.length) { this.unsup(at, 'combinateur : arguments en surplus (rejeté à l\'inférence)'); return null; }
    const inner = new Map<string, number>();
    const innerStr = new Map<string, string>();
    const innerFn = new Map<string, DagFnVal>();
    let brokenData = false; // R21 F-3
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      const arg = args.find((a) => a.label === p.name)?.value ?? positional[i]?.value ?? p.default_;
      if (arg === null || arg === undefined) { this.unsup(at, `combinateur : argument manquant « ${p.name} » (rejeté à l'inférence)`); return null; }
      const sv = this.svOf(arg);
      if (sv !== undefined) { innerStr.set(p.name, sv); continue; }
      const fv = this.dagArgFnProbe(arg, env); // R3 : la SONDE remplace le peek ; P1-b : `_`-libre = lam implicite (D-B1)
      if (fv === null) return null;
      if (fv !== 'data' && !isDataNode(fv)) {
        innerFn.set(p.name, fv);
        continue;
      }
      const n = isDataNode(fv) ? fv.data : this.expr(arg, env); // R12 F-1 : nœud réutilisé
      // R21 F-3 : un arg cassé ne COUPE plus le triage — sortir au i-ème laissait les
      // slots SUIVANTS hors rails (placeholder na pour un arg-LAMBDA écrit dans la
      // source : le genre dépendait de l'ORDRE des paramètres — cst(na) muet d'une
      // fonction [D-A8] quand le cassé précédait la fn). Le slot cassé reste HORS
      // rails (classifyApplyShape lui donne le placeholder) ; le CORPS dit le genre.
      if (n === null) { brokenData = true; continue; }
      inner.set(p.name, n);
    }
    if (brokenData) return this.classifyApplyShape(v, inner, innerStr, innerFn, at); // R20 F-1 : le CORPS dit le genre — avec les rails TOUS triés (R21 F-3)
    return this.invokeFnBodyAsVal(v, inner, innerStr, innerFn, at);
  }

  /** R9 F-3 amendé R17 F-3 : l'apply-VALEUR d'un sel sur des vals PRÉ-TRIAGÉS — les
   * cellules DONNÉES se COMPLÈTENT avec les nœuds déjà appliqués, le MIROIR EXACT du sel
   * d'applyDagResolved (fold const + expansion de marqueurs sur la forme du mort sondé ;
   * queue na naLike/markerish/cst(na) ; queue runtime selectApplied). Rendre 'data' NU
   * après avoir tout abaissé faisait ré-abaisser l'appel ENTIER par les consommateurs :
   * T(d)=2·T(d−1) par les chaînes de sels appliqués (6e résurgence du 2^d), faux refus
   * [ErrTotal] à d=12 avec knob. Un échec de bras DONNÉES rend {data: null} (causes
   * émises, classification préservée) ; les deux bras FN-cassés = ré-application réelle
   * (résiduel honnête consigné R8) ; les cellules FN (sel-de-combinateurs, R3 F-2) et le
   * MIXTE sont inchangés. */
  private applyDagSelToVal(v: Extract<DagFnVal, { fk: 'sel' }>, vals: Array<{ n: number } | { s: string } | { f: DagFnVal }>, env: Map<string, number>, at: { from: number; to: number }): DagFnRes {
    const applyArm = (w: DagFnVal): DagFnRes =>
      w.fk === 'sel' ? this.applyDagSelToVal(w, vals, env, at) : this.applyDagLeafFromVals(w, vals, env, at);
    const norm = (r: DagFnRes): DagFnVal | null | 'data' => (isDataNode(r) ? (r.data === null ? null : 'data') : r);
    const markerish = (id: number): boolean => {
      const o = this.nodes[id].o;
      return o.op === 'record' && o.fields.length === 1 && parseEmptyMarker(o.fields[0]) !== null;
    };
    const cv = this.constOf(v.cond);
    if (cv !== null && !Number.isNaN(cv)) {
      const takenR = applyArm(cv !== 0 ? v.t : v.f);
      const taken = norm(takenR);
      if (taken === null) return isDataNode(takenR) ? { data: null } : null; // échec DONNÉES classifié, fn-cassée sinon
      const deadR = this.probeFn(() => applyArm(cv !== 0 ? v.f : v.t));
      const dead = norm(deadR);
      // R10 F-1 : le bras mort CASSÉ n'oppose RIEN — le fold prend le vif
      if (dead === null) return isDataNode(takenR) ? takenR : (takenR as DagFnVal); // {data:tn} complété — expansion sautée (sonde échouée, miroir R8)
      if (taken === 'data' && dead === 'data') {
        const tn = (takenR as { data: number }).data;
        const dn = isDataNode(deadR) ? deadR.data : null;
        if (this.isBundleNode(tn) && this.hasMarkerDeep(tn) && dn !== null && this.isBundleNode(dn)) {
          return { data: this.expandMarkerDeep(tn, this.normBundle(dn, at), at) }; // miroir du fold node-mode (marqueurs)
        }
        return { data: tn };
      }
      if (taken === 'data' || dead === 'data') { this.unsup(at, 'sel appliqué mixte fonction/donnée (rejeté à l\'inférence)'); return null; }
      return { fk: 'sel', cond: v.cond, t: cv !== 0 ? (takenR as DagFnVal) : (deadR as DagFnVal), f: cv !== 0 ? (deadR as DagFnVal) : (takenR as DagFnVal) };
    }
    if (cv !== null) {
      const tR = this.probeFn(() => applyArm(v.t));
      const fR = this.probeFn(() => applyArm(v.f));
      const tV = norm(tR), fV = norm(fR);
      const tFn = tV !== null && tV !== 'data' ? (tR as DagFnVal) : null;
      const fFn = fV !== null && fV !== 'data' ? (fR as DagFnVal) : null;
      if ((tV === 'data' && fFn !== null) || (fV === 'data' && tFn !== null)) { this.unsup(at, 'sel appliqué mixte fonction/donnée (rejeté à l\'inférence)'); return null; }
      if (tV === 'data' || fV === 'data') {
        // cellules DONNÉES sous na — miroir exact de la queue na du sel node-mode :
        // naLike de la forme, marqueurs croisés, cst(na) à défaut de forme
        const tN = tV === 'data' ? (tR as { data: number }).data : null;
        const fN = fV === 'data' ? (fR as { data: number }).data : null;
        const tB = tN !== null && this.isBundleNode(tN), fB = fN !== null && this.isBundleNode(fN);
        if (tB && fB) {
          const tE = this.expandMarkerDeep(this.normBundle(tN as number, at), this.normBundle(fN as number, at), at);
          return { data: markerish(tE) ? tE : this.naLike(tE, at) };
        }
        if (tB) return { data: markerish(tN as number) ? (tN as number) : this.naLike(this.normBundle(tN as number, at), at) };
        if (fB) return { data: markerish(fN as number) ? (fN as number) : this.naLike(this.normBundle(fN as number, at), at) };
        return { data: this.cst(NaN, at) };
      }
      if (tFn !== null || fFn !== null) return { fk: 'sel', cond: v.cond, t: tFn ?? fFn!, f: fFn ?? tFn! };
      // les deux cassés : DONNÉES-cassés ⇒ cst(na) (miroir node-mode) ; fn-cassé présent ⇒
      // ré-application réelle (résiduel honnête consigné R8)
      if (isDataNode(tR) && isDataNode(fR)) return { data: this.cst(NaN, at) };
      applyArm(v.t);
      applyArm(v.f);
      return null;
    }
    const tR2 = applyArm(v.t);
    const t2 = norm(tR2);
    if (t2 === null) return isDataNode(tR2) ? { data: null } : null;
    const fR2 = applyArm(v.f);
    const f2 = norm(fR2);
    if (f2 === null) return isDataNode(fR2) ? { data: null } : null;
    if (t2 === 'data' && f2 === 'data') {
      // queue RUNTIME — selectApplied VERBATIM sur les nœuds appliqués (le miroir R5 F-1)
      const n = this.selectApplied(v.cond, (tR2 as { data: number }).data, (fR2 as { data: number }).data, at);
      return { data: n }; // R19 F-3 : un échec de selectApplied (belt décimale) est un échec DONNÉES ({data: null}, causes émises)
    }
    if (t2 === 'data' || f2 === 'data') { this.unsup(at, 'sel appliqué mixte fonction/donnée (rejeté à l\'inférence)'); return null; }
    return { fk: 'sel', cond: v.cond, t: tR2 as DagFnVal, f: fR2 as DagFnVal };
  }

  /** Le bras-FEUILLE d'un sel appliqué en mode-valeur : liaison POSITIONNELLE depuis les
   * vals pré-triagés (R9 F-2 — plus jamais de ré-abaissement par bras) ; les DÉFAUTS
   * restent per-leaf (literal-only, statué #3 — deux feuilles, deux défauts). */
  private applyDagLeafFromVals(v: Extract<DagFnVal, { fk: 'def' | 'lam' }>, vals: Array<{ n: number } | { s: string } | { f: DagFnVal }>, env: Map<string, number>, at: { from: number; to: number }): DagFnRes {
    if (v.fk === 'lam' && v.key === BROKEN_FN_SENTINEL_KEY) return { data: this.cst(NaN, at) }; // R21 F-1 : un bras-sentinelle (bind fn-cassé) appliqué = échec DONNÉES
    const params = v.fk === 'def' ? v.def.params : v.params.map((name) => ({ name, default_: null as Expr | null }));
    if (vals.length > params.length) { this.unsup(at, 'combinateur : arguments en surplus (rejeté à l\'inférence)'); return null; }
    const inner = new Map<string, number>();
    const innerStr = new Map<string, string>();
    const innerFn = new Map<string, DagFnVal>();
    let brokenData = false; // R21 F-3
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      const w = vals[i];
      if (w !== undefined) {
        if ('s' in w) innerStr.set(p.name, w.s);
        else if ('f' in w) innerFn.set(p.name, w.f);
        else inner.set(p.name, w.n);
        continue;
      }
      if (p.default_ === null) { this.unsup(at, `combinateur : argument manquant « ${p.name} » (rejeté à l'inférence)`); return null; }
      const sv = this.svOf(p.default_);
      if (sv !== undefined) { innerStr.set(p.name, sv); continue; }
      const fv = this.dagFnProbe(p.default_, env);
      if (fv === null) return null;
      if (fv !== 'data' && !isDataNode(fv)) { innerFn.set(p.name, fv); continue; }
      const n = isDataNode(fv) ? fv.data : this.expr(p.default_, env); // R12 F-1 : nœud réutilisé
      if (n === null) { brokenData = true; continue; } // R21 F-3 : le triage des défauts CONTINUE (l'ordre ne change pas le genre)
      inner.set(p.name, n);
    }
    if (brokenData) return this.classifyApplyShape(v, inner, innerStr, innerFn, at); // R20 F-1 : rails réels, TOUS triés (R21 F-3)
    return this.invokeFnBodyAsVal(v, inner, innerStr, innerFn, at);
  }

  private invokeFnBodyAsVal(v: Extract<DagFnVal, { fk: 'def' | 'lam' }>, inner: Map<string, number>, innerStr: Map<string, string>, innerFn: Map<string, DagFnVal>, at: { from: number; to: number }): DagFnRes {
    const body = v.fk === 'def' ? v.def.body : v.body;
    if (v.fk === 'def') {
      if (this.defStack.includes(v.def.name)) { this.unsup(at, `récursion par valeur-fonction « ${v.def.name} » (déjà rejetée à l'inférence)`); return null; }
    } else {
      if (this.dagLamStack.includes(v.key)) { this.unsup(at, 'récursion par valeur-fonction (auto-application — déjà rejetée à l\'inférence)'); return null; }
      // R2 F-5 : le plafond vaut AUSSI en mode-valeur (le rail combinateur) — miroir du
      // mode-nœud ; sans lui, un refus [ErrTotal] d'infer s'abaissait silencieusement.
      if (this.dagLamStack.length >= FN_LAM_DEPTH_MAX) { this.unsup(at, `profondeur d'instanciation de lambdas > ${FN_LAM_DEPTH_MAX} (rejetée à l'inférence)`); return null; }
      // capture de la lam SOUS les params — R1 F-2 : un nom LIÉ par un param (quel que soit
      // SON rail) est masqué sur LES TROIS rails de la capture (jamais une capture homonyme
      // qui répond à la place d'un paramètre).
      const bound = new Set<string>([...inner.keys(), ...innerStr.keys(), ...innerFn.keys()]);
      for (const [k, n] of v.env) if (!bound.has(k)) inner.set(k, n);
      for (const [k, s] of v.strEnv) if (!bound.has(k)) innerStr.set(k, s);
      // P1-d.2 (b43-F-2, VALEURS FAUSSES) : une clé COMPOSÉE capturée dont la RACINE est
      // un nom LIÉ par un param est MASQUÉE aussi — sinon la config EXTERNE répond à la
      // place du paramètre (le masque plat ne voyait pas `cfg.cmp` sous un param `cfg`).
      // b44-F-5 (statué Post-d.3) : CEINTURE datée — 0 forme discriminante sur 1080
      // programmes d'ombrage (le refus « une config ne se passe pas à une lambda » du
      // même commit ferme le chemin d'accès) ; gardée par COHÉRENCE de patron (le miroir
      // du masque fixD au mode-DONNÉE, lui VIVANT), jamais par cellule.
      for (const [k, f] of v.fnEnv) {
        const rootK = k.includes('.') ? k.slice(0, k.indexOf('.')) : k;
        if (!bound.has(k) && !bound.has(rootK)) innerFn.set(k, f);
      }
    }
    const savedStr = this.strEnv;
    const savedFn = this.fnEnv;
    this.strEnv = innerStr;
    this.fnEnv = innerFn;
    if (v.fk === 'def') this.defStack.push(v.def.name); else this.dagLamStack.push(v.key);
    // A14 miroir : l'infer évalue ce corps via userCall (measPath poussé du MÊME CallExpr) —
    // un `let k = sma(…) in (x) -> …` dans un combinateur clé ses folds SOUS ce segment.
    this.measPath.push(at);
    try {
      return this.framedBodyDag(body, at, () => this.completeData(this.dagFnValueOf(body, inner), body, inner)); // P1-c c.2 (M3/M4) : cadre stdlib/user (R12 F-1 : corps de combinateur 'data' complété — les chaînes HOF restent linéaires)
    } finally {
      this.measPath.pop();
      if (v.fk === 'def') this.defStack.pop(); else this.dagLamStack.pop();
      this.strEnv = savedStr;
      this.fnEnv = savedFn;
    }
  }

  /** L'APPLY en MODE-NŒUD (le résultat est un nœud du dag) — la voie de TOUTES les positions
   * HO et des sites d'appel. `sel` DISTRIBUE en `select(cond, tA, fA)` (l'effacement total :
   * la sélection est runtime, les fonctions jamais). Miroir d'infer.applyFn : mêmes piles
   * (defStack/dagLamStack — ceintures, l'infer gate la prod), même discipline measPath
   * (une lambda LIABLE pousse son site d'apply — l'objet AST MÊME qu'infer — jamais une
   * lambda inline), même plafond FN_LAM_DEPTH_MAX. */
  private applyDagFn(v: DagFnVal, bound: number[], at: { from: number; to: number }, arity: number, what: string): number | null {
    return this.applyDagResolved(v, bound.map((n) => ({ n })), at, what);
  }

  /** Le cœur d'apply NŒUD, arguments TRI-TYPÉS ({n} nœud de dataflow, {s} chaîne const,
   * {f} valeur-fonction) — le miroir exact du triage des params de def (T9/P1-a). */
  private applyDagResolved(v: DagFnVal, vals: Array<{ n: number } | { s: string } | { f: DagFnVal }>, at: { from: number; to: number }, what: string): number | null {
    if (v.fk === 'sel') {
      // R6 F-1 : le fold CONST se décide AVANT d'abaisser — le if-donnée n'abaisse que le
      // bras PRIS (l'autre en SONDE pour la forme des marqueurs) ; abaisser les deux
      // faisait fuir hasLive et tuait des programmes par des unsups de CODE MORT.
      const cv = this.constOf(v.cond);
      if (cv !== null && !Number.isNaN(cv)) {
        const taken = this.applyDagResolved(cv !== 0 ? v.t : v.f, vals, at, what);
        if (taken === null) return null;
        if (this.isBundleNode(taken) && this.hasMarkerDeep(taken)) {
          const other = this.probeApplied(cv !== 0 ? v.f : v.t, vals, at, what);
          if (other !== null && this.isBundleNode(other)) {
            return this.expandMarkerDeep(taken, this.normBundle(other, at), at);
          }
        }
        return taken;
      }
      if (cv !== null) {
        // cond STATIQUEMENT na : les DEUX bras en SONDE (forme seulement — diagnostics,
        // unsups et hasLive restaurés), résultat naLike — miroir R13 F1 du if-donnée.
        const tP = this.probeApplied(v.t, vals, at, what);
        const fP = this.probeApplied(v.f, vals, at, what);
        const markerish = (id: number): boolean => {
          const o = this.nodes[id].o;
          return o.op === 'record' && o.fields.length === 1 && parseEmptyMarker(o.fields[0]) !== null;
        };
        const tB = tP !== null && this.isBundleNode(tP), fB = fP !== null && this.isBundleNode(fP);
        if (tB && fB) {
          const tN = this.expandMarkerDeep(this.normBundle(tP as number, at), this.normBundle(fP as number, at), at);
          if (markerish(tN)) return tN;
          return this.naLike(tN, at);
        }
        if (tB) return markerish(tP as number) ? (tP as number) : this.naLike(this.normBundle(tP as number, at), at);
        if (fB) return markerish(fP as number) ? (fP as number) : this.naLike(this.normBundle(fP as number, at), at);
        return this.cst(NaN, at);
      }
      const t = this.applyDagResolved(v.t, vals, at, what);
      if (t === null) return null;
      const f = this.applyDagResolved(v.f, vals, at, what);
      if (f === null) return null;
      return this.selectApplied(v.cond, t, f, at); // R5 F-1 : le MIROIR EXACT du if-donnée
    }
    if (v.fk === 'def') {
      if (this.defStack.includes(v.def.name)) return this.unsup(at, `récursion par valeur-fonction « ${v.def.name} » (déjà rejetée à l'inférence)`);
      if (vals.length > v.def.params.length) return this.unsup(at, `${what} : « ${v.def.name} » attend ${v.def.params.length} paramètre(s) — ${vals.length} fourni(s) (rejeté à l'inférence)`);
      const inner = new Map<string, number>();
      const innerStr = new Map<string, string>();
      const innerFn = new Map<string, DagFnVal>();
      for (let i = 0; i < v.def.params.length; i++) {
        const p = v.def.params[i];
        if (i < vals.length) {
          const w = vals[i];
          if ('n' in w) inner.set(p.name, w.n);
          else if ('s' in w) innerStr.set(p.name, w.s);
          else innerFn.set(p.name, w.f);
          continue;
        }
        if (p.default_ === null) return this.unsup(at, `${what} : argument manquant « ${p.name} » de ${v.def.name} (rejeté à l'inférence)`);
        const sv = this.svOf(p.default_);
        if (sv !== undefined) { innerStr.set(p.name, sv); continue; }
        const n = this.expr(p.default_, new Map());
        if (n === null) return null;
        inner.set(p.name, n);
      }
      return this.invokeDefDag(v.def, inner, innerStr, innerFn, at);
    }
    // lam
    if (this.dagLamStack.includes(v.key)) return this.unsup(at, 'récursion par valeur-fonction (auto-application — déjà rejetée à l\'inférence)');
    if (this.dagLamStack.length >= FN_LAM_DEPTH_MAX) return this.unsup(at, `profondeur d'instanciation de lambdas > ${FN_LAM_DEPTH_MAX} (rejetée à l'inférence)`);
    if (vals.length !== v.params.length) return this.unsup(at, `${what} : cette fonction attend ${v.params.length} paramètre(s) — ${vals.length} fourni(s) (rejeté à l'inférence)`);
    const env2 = new Map(v.env);
    // les envs de corps : la CAPTURE de la lam, params PAR-DESSUS — le triage {n|s|f} range
    // chaque param dans SON env (miroir du def-inline T9/P1-a). R1 F-2 : un paramètre
    // MASQUE toute liaison homonyme de la capture SUR LES TROIS RAILS — sans le masque, un
    // param-nœud nommé comme une fn/chaîne capturée laissait la capture répondre à sa place
    // (octets FAUX : `pick = (scale) -> vec.map(w, scale)` avec `scale` fn externe calculait
    // la lambda capturée au lieu de la constante). Ferme AUSSI le trou PRÉ-EXISTANT des
    // lambdas INLINE (`(k) -> series(k)…` sous `k = "BTC"` lisait la chaîne externe).
    const baseStr = v.inline === true ? this.strEnv : v.strEnv;
    const baseFn = v.inline === true ? this.fnEnv : v.fnEnv;
    let bodyStr: Map<string, string> | null = null;
    let bodyFn: Map<string, DagFnVal> | null = null;
    const overlay = (): void => {
      if (bodyStr === null) { bodyStr = new Map(baseStr); bodyFn = new Map(baseFn); }
    };
    // P1-d.3 (b44-F-2, fixD) : le masque du param couvre AUSSI les clés COMPOSÉES
    // `p.*` (la config du module répondait à la place du paramètre — VAL qui bascule
    // avec la config externe, muet). Les DEUX bras (nœud et chaîne/fn).
    const hasCompositeP = (nm: string): boolean => { const pref = nm + '.'; for (const k of baseFn.keys()) if (k.startsWith(pref)) return true; return false; };
    const delCompositeP = (nm: string): void => { const pref = nm + '.'; for (const k of [...(bodyFn as Map<string, DagFnVal>).keys()]) if (k.startsWith(pref)) (bodyFn as Map<string, DagFnVal>).delete(k); };
    v.params.forEach((p, i) => {
      const w = vals[i];
      if ('n' in w) {
        env2.set(p, w.n);
        if (baseStr.has(p) || baseFn.has(p) || hasCompositeP(p)) { overlay(); (bodyStr as Map<string, string>).delete(p); (bodyFn as Map<string, DagFnVal>).delete(p); delCompositeP(p); }
        return;
      }
      overlay();
      env2.delete(p);
      if ('s' in w) { (bodyStr as Map<string, string>).set(p, w.s); (bodyFn as Map<string, DagFnVal>).delete(p); delCompositeP(p); }
      else { (bodyFn as Map<string, DagFnVal>).set(p, w.f); (bodyStr as Map<string, string>).delete(p); delCompositeP(p); }
    });
    const savedStr = this.strEnv;
    const savedFn = this.fnEnv;
    const swap = v.inline !== true || bodyStr !== null;
    if (swap) {
      this.strEnv = bodyStr ?? baseStr;
      this.fnEnv = bodyFn ?? baseFn;
    }
    this.dagLamStack.push(v.key);
    // D-A7 miroir : lambda LIABLE → push du site d'apply (l'objet AST MÊME que l'infer :
    // l'Arg aux positions HO, le CallExpr au callee) ; lambda INLINE → rien (byte-compat A14).
    if (v.inline !== true) this.measPath.push(at);
    try {
      return this.framedBodyDag(v.body, at, () => this.expr(v.body, env2)); // P1-c c.2 (M3/M4) : cadre stdlib/user
    } finally {
      if (v.inline !== true) this.measPath.pop();
      this.dagLamStack.pop();
      if (swap) { this.strEnv = savedStr; this.fnEnv = savedFn; }
    }
  }

  /** P1-a fns : l'apply au SITE D'APPEL du lowering — miroir d'infer.applyFnCallSite.
   * Réf-de-def → le def-inline nommé VERBATIM (labels D14) ; lam → résolution d'étiquettes
   * contre ses params ; sel → positionnel (belt — l'infer refuse). Chaque argument est
   * TRIAGÉ une seule fois (chaîne/fonction/nœud), puis distribué (un sel n'abaisse jamais
   * ses args deux fois — les nœuds seraient CSE-identiques mais les unsups doubleraient). */
  private applyFnCallSiteDag(v: DagFnVal, args: Arg[], env: Map<string, number>, e: { from: number; to: number }): number | null {
    if (v.fk === 'def') return this.inlineDefCall(v.def, args, env, e);
    const triage = (a: Arg): { n: number } | { s: string } | { f: DagFnVal } | null => {
      const sv = this.svOf(a.value);
      if (sv !== undefined) return { s: sv };
      const fv = this.dagArgFnProbe(a.value, env); // R3 : la SONDE remplace le peek ; P1-b : `_`-libre = lam implicite (D-B1)
      if (fv === null) return null;
      if (isDataNode(fv)) return fv.data === null ? null : { n: fv.data }; // R12 F-1 : nœud réutilisé ({data: null} = échec données, causes déjà émises)
      if (fv !== 'data') return { f: fv };
      const n = this.expr(a.value, env);
      return n === null ? null : { n };
    };
    if (v.fk === 'sel') {
      const lab = args.find((a) => a.label !== null);
      if (lab !== undefined) return this.unsup(lab, 'étiquette sur un if-fonction : liaison positionnelle (rejeté à l\'inférence)');
      const vals: Array<{ n: number } | { s: string } | { f: DagFnVal }> = [];
      for (const a of args) {
        const w = triage(a);
        if (w === null) return null;
        vals.push(w);
      }
      return this.applyDagResolved(v, vals, e, 'l\'appel d\'un if-fonction');
    }
    // lam : résolution d'étiquettes D14 contre v.params (ceinture — l'infer gate la prod)
    const pnames = v.params;
    const badLabel = args.find((a) => a.label !== null && !pnames.includes(a.label));
    if (badLabel !== undefined) return this.unsup(badLabel, `étiquette inconnue « ${badLabel.label} » (rejetée à l'inférence)`);
    const positional = args.filter((a) => a.label === null);
    if (positional.length > pnames.length) return this.unsup(e, `cette fonction attend ${pnames.length} paramètre(s) (rejeté à l'inférence)`);
    const vals: Array<{ n: number } | { s: string } | { f: DagFnVal }> = [];
    for (let i = 0; i < pnames.length; i++) {
      const arg = args.find((a) => a.label === pnames[i]) ?? positional[i];
      if (arg === undefined) return this.unsup(e, `argument manquant « ${pnames[i]} » (rejeté à l'inférence)`);
      const w = triage(arg);
      if (w === null) return null;
      vals.push(w);
    }
    return this.applyDagResolved(v, vals, e, 'l\'appel');
  }

  /** P1-a fns : l'APPEL NOMMÉ d'un def — extrait VERBATIM du def-inline de call() (D9/D14,
   * byte-compat des messages) + le triage FN des arguments (params-HOF §2.4 : un argument
   * valeur-fonction lie son paramètre dans fnEnv — la généralisation exacte du T9 chaînes).
   * Partagé par call() et applyFnCallSiteDag(def) — une réf-de-def liée appelée = l'appel. */
  /** P1-b D-B1 (miroir dag) : `_`-libre à une position d'ARGUMENT ⇒ lam{['_'], body}
   * sous TRIPLE snapshot — le miroir exact de l'Arrow écrite là (dagFnValueOf Arrow).
   * Jamais au bind ; les positions à spec gardent le gate `_` de lambdaOf (D-B2).
   * Paiements b-1..b-6 (miroir exact d'infer.synthArgFnCapable) : la liberté honore
   * les CINQ lieurs de `_` (Arrow · spec-lambda · let/bloc · motif-record de match ·
   * for-de-scène) et le rail defs R19 F-1 (un `def _` GAGNE aux arguments). */
  private dagArgFnProbe(e: Expr, env: Map<string, number>): DagFnRes {
    if (!env.has('_') && !this.strEnv.has('_') && !this.fnEnv.has('_') && !this.defs.has('_') && !this.ctors.has('_') && !this.failedBinds.has('_') && !this.underscoreBindFailed // b-7 CTORS + b-8/b-9 FAILEDBINDS (rail + drapeau monotone — la consommation ne ré-ouvre plus) (un bind cassé fait env.delete PUIS failedBinds.set — sans ce rail la cause A11 disparaissait et une valeur naissait, FN-R10-F2)
      && mentionsUnderscoreFreeArg(e, this.scanKDag(env))) {
      return { fk: 'lam', params: ['_'], body: e, env: new Map(env), strEnv: new Map(this.strEnv), fnEnv: new Map(this.fnEnv), key: {} };
    }
    return this.dagFnProbe(e, env, false, true); // b-15 HIGH-1 : fallback SANS gate `_` (miroir infer)
  }

  private inlineDefCall(def: DefStmt, args: Arg[], env: Map<string, number>, e: { from: number; to: number }): number | null {
    const name = def.name;
    if (this.defStack.includes(name)) {
      this.err('ErrTotalRec', e, `récursion def « ${name} » (déjà rejetée à l'inférence)`);
      return null;
    }
    // D14 miroir (ceinture — l'infer gate déjà) : aucun argument silencieusement avalé.
    const pnames = def.params.map((p) => p.name);
    // D14-décl miroir : paramètres homonymes (rejetés à la déclaration par l'infer) —
    // le shadowing inner.set perdrait la première position en silence au dag-forcé.
    const dupP = pnames.find((p, i) => pnames.some((q, j) => j < i && q === p));
    if (dupP !== undefined) return this.unsup(e, `paramètre « ${dupP} » répété dans la déclaration de ${name} — chaque paramètre doit être unique`);
    const badLabel = args.find((a) => a.label !== null && !pnames.includes(a.label));
    if (badLabel) return this.unsup(badLabel, `étiquette inconnue « ${badLabel.label} » de ${name} (paramètres : ${pnames.join(', ') || 'aucun'})`);
    const dupLabel = args.find((a, i) => a.label !== null && args.some((b, j) => j < i && b.label === a.label));
    if (dupLabel) return this.unsup(dupLabel, `étiquette « ${dupLabel.label} » répétée dans l'appel de ${name} — la liaison ne consomme que la première`);
    const positional = args.filter((a) => !a.label);
    if (positional.length > def.params.length) {
      return this.unsup(positional[def.params.length], `« ${name} » attend ${def.params.length} argument(s) (${pnames.join(', ') || '—'}) — ${positional.length} positionnel(s) reçus`);
    }
    const orphan = positional.findIndex((_, i) => args.some((a) => a.label === pnames[i]));
    if (orphan >= 0) return this.unsup(positional[orphan], `argument positionnel non consommé — « ${pnames[orphan]} » de ${name} est déjà lié par étiquette`);
    const inner = new Map<string, number>();
    const innerStr = new Map<string, string>(); // T9 : les chaînes CONST traversent le def
    const innerFn = new Map<string, DagFnVal>(); // P1-a fns : les valeurs-fonctions aussi (params-HOF)
    for (let i = 0; i < def.params.length; i++) {
      const p = def.params[i];
      // labels d'abord (gelé §4.1.2/[Call] — miroir d'infer), positionnels ensuite
      const named = args.find((a) => a.label === p.name);
      const arg = named?.value ?? positional[i]?.value ?? p.default_;
      if (!arg) return this.unsup(e, `argument manquant pour ${name}(${p.name})`);
      // P1-d.3 (b44-F-3) : la face CONFIG se lit AVANT les chemins probe/{data}-continue
      // — un if-de-configs en argument DIRECT sondait {data} et SAUTAIT le rail (miroir
      // rompu). Lue ici, posée quel que soit le chemin de la face data.
      const cfArg0 = this.configFieldsOf(arg, env);
      if (cfArg0 !== null) for (const [fld0, fvC0] of cfArg0) innerFn.set(`${p.name}.${fld0}`, fvC0);
      // T9 : une CHAÎNE (littérale ou liée) n'est pas une valeur du dataflow — elle lie le
      // paramètre dans l'environnement de chaînes (clés `series(k)` à travers les defs)
      const sv = this.svOf(arg); // R21-Z2
      if (sv !== undefined) { innerStr.set(p.name, sv); continue; }
      // P1-a fns : un argument VALEUR-FONCTION (réf-de-def, liaison fn, lambda, if-fonction,
      // combinateur) lie son paramètre dans fnEnv — miroir d'infer.userCall (synthFnCapable).
      {
        const fv = this.dagArgFnProbe(arg, env); // R3 : la SONDE remplace le peek ; P1-b : `_`-libre = lam implicite (D-B1)
        if (fv === null) return null;
        if (isDataNode(fv)) { if (fv.data === null) return null; inner.set(p.name, fv.data); continue; } // R12 F-1 : nœud réutilisé ({data: null} = échec, causes émises)
        if (fv !== 'data') {
          innerFn.set(p.name, fv);
          continue;
        }
      }
      const v = this.expr(arg, env);
      if (v === null) return null;
      inner.set(p.name, v);
    }
    return this.invokeDefDag(def, inner, innerStr, innerFn, e);
  }

  /** R8 F-1 / R9 : LA sonde fn générique — save/restore diagnostics, unsups, hasLive,
   * inProbe ET `formingGstar` (R9 F-1 : la table #8.3b que node() POSE quand un op à état
   * naît sous un @ live(tf) FORMANT — le handler @ la consomme APRÈS l'abaissement du
   * receiver : sans la restaurer, un kernel de CODE MORT sondé faisait unsupper tout le
   * programme après coup, pendant que le jumeau données compile). Sert le fold-création
   * (case If) et le fold du 3e site d'apply (applyDagSelToVal). NOTE : probeApplied et
   * probeArm (if-donnée) ont la même omission formingGstar mais elle y est SYMÉTRIQUE
   * fn ≡ jumeau (site marqueur/apply — vérifié R9, consigné) : on ne touche pas au
   * comportement données. */
  private probeFn<T>(run: () => T): T {
    const savedD = this.diagnostics.splice(0), savedU = this.unsupported.splice(0);
    const prevProbe = this.inProbe;
    const live0 = this.hasLive;
    const fg0 = this.formingGstar; // R9 F-1
    this.inProbe = true;
    try {
      return run();
    } finally {
      this.inProbe = prevProbe;
      this.hasLive = live0;
      this.formingGstar = fg0;
      this.diagnostics.length = 0; this.diagnostics.push(...savedD);
      this.unsupported.length = 0; this.unsupported.push(...savedU);
    }
  }

  /** R14 F-4 / R15 F-2 : sonde à FUITE de formingGstar — le miroir exact de probeArm
   * (if-donnée) qui restaure diagnostics/unsups/hasLive mais LAISSE la table #8.3b : un
   * kernel d'un bras que le JUMEAU sonde aussi (queue na ; FORME du bras mort quand le
   * bras pris porte un MARQUEUR) doit déclencher la ceinture pareil des deux côtés. Le
   * restore R9 F-1 reste au bras mort SANS marqueur d'un fold cv-défini — le seul que le
   * jumeau n'évalue jamais. node() re-déclenche #8.3b même sur un hit CSE : la
   * ré-évaluation sous fuite d'un bras déjà abaissé est correcte ET quasi gratuite. */
  private probeFGLeak<T>(run: () => T): T {
    const fg0 = this.formingGstar;
    let fgIn = fg0;
    const out = this.probeFn(() => { const r = run(); fgIn = this.formingGstar; return r; });
    if (fg0 === null && fgIn !== null) this.formingGstar = fgIn;
    return out;
  }

  /** R17 F-1 : la sonde d'un corps-`_` à une position lambda — le MIROIR dag du fix
   * infer R16 F-2 : NI un {data} NI un ÉCHEC (null) n'y est fatal. La sonde évaluait le
   * corps avec le MAUVAIS `_` (celui du wrap englobant) : son échec est aussi suspect
   * que son verdict données — le corps appartient au wrap T8, qui re-lie `_` à chaque
   * apply et re-diagnostique ce qui est réel. Tout est roulé arrière (diagnostics,
   * unsups, badges, registre failedBinds — leçon R15 F-3). Seul un verdict FN sort
   * (la capture légitime R4 F-1 : useF((y) -> y + _, 1)). */
  private probeUnderscoreBody(e: Expr, env: Map<string, number>): DagFnVal | 'data' {
    const savedD = this.diagnostics.length, savedU = this.unsupported.length;
    const live0 = this.hasLive;
    const fg0 = this.formingGstar;
    const savedFB = new Map(this.failedBinds);
    const savedUBF = this.underscoreBindFailed; // b-10 consigné-payé : le drapeau suit failedBinds (leçon R15 F-3)
    const r = this.dagFnProbe(e, env, true); // position lambda (R19 F-1)
    if (r !== null && r !== 'data' && !isDataNode(r)) return r; // FN : émissions conservées
    if (r === 'data') return 'data'; // zéro travail — rien à rouler
    this.diagnostics.length = savedD;
    this.unsupported.length = savedU;
    this.hasLive = live0;
    this.formingGstar = fg0;
    this.failedBinds.clear();
    for (const [k, w] of savedFB) this.failedBinds.set(k, w);
    this.underscoreBindFailed = savedUBF; // b-10 : restauration miroir
    return 'data';
  }

  /** R13 F-3/F-4 : la sonde d'une position NON-CONSOMMATRICE — les DEUX seuls appelants
   * sont des CALLEE-expressions (3975 mode-valeur, 10947 voie données ; b-17 F-2 : la
   * position lambda, elle, passe par probeUnderscoreBody ci-dessus, jamais ici) — un
   * verdict {data} y est JETÉ (les voies historiques ré-abaissent/refusent) : ses
   * émissions ET ses badges sont ROULÉS ARRIÈRE (le contrat « données = zéro trace »
   * d'avant R12, préservé LOCALEMENT là où le nœud ne sert à rien — sinon un live()/warn
   * d'un callee-bloc jeté fuyait, et la cause interne d'un callee-bloc CASSÉ remplaçait
   * la ceinture « appel à cible non-nominale »). fn et null gardent tout (inchangé). */
  private probeDataDiscarded(e: Expr, env: Map<string, number>): DagFnVal | null | 'data' {
    const savedD = this.diagnostics.length, savedU = this.unsupported.length;
    const live0 = this.hasLive;
    const fg0 = this.formingGstar;
    // R14 F-3 amendé R15 F-3 : la sonde ne doit NI consommer failedBinds sur un {data}
    // jeté (la cause mourait : consommée puis roulée arrière), NI empêcher la
    // consommation sur un verdict null/fn — l'inProbe BLANKET de R14 bloquait la purge
    // et la cause parlait TROIS fois. Le SNAPSHOT du registre règle les deux : {data} ⇒
    // tout restauré, l'entrée COMPRISE (une lecture ultérieure réalisera, une fois) ;
    // null/fn ⇒ consommation naturelle (les causes réalisées sont RÉELLES), une fois.
    const savedFB = new Map(this.failedBinds);
    const savedUBF = this.underscoreBindFailed; // b-10 consigné-payé : le drapeau suit failedBinds (leçon R15 F-3)
    const r = this.dagFnProbe(e, env, false, true); // b-16, précisé b-17 F-2 : ce site est la sonde de CALLEE (appelants 3975 mode-valeur / 10947 voie données — jamais un wrap T8) ⇒ sonde sans gate ; l'argMode y a tué la F1 « appel à cible non-nominale » — (mk9(_ + 1))(3) vit, loi FN-PB19
    if (isDataNode(r)) {
      this.diagnostics.length = savedD;
      this.unsupported.length = savedU;
      this.hasLive = live0;
      this.formingGstar = fg0;
      this.failedBinds.clear();
      for (const [k, w] of savedFB) this.failedBinds.set(k, w);
      this.underscoreBindFailed = savedUBF; // b-11 F-3 : la capture existait, la restauration manquait ({data} ⇒ tout restauré, drapeau COMPRIS)
      return 'data';
    }
    return r;
  }

  /** R5 F-1 : la SÉLECTION d'un sel APPLIQUÉ — le MIROIR EXACT du if-donnée (dag.ts case
   * 'If'), sur des branches DÉJÀ abaissées. Sans lui, le sel-apply émettait un select
   * scalaire BRUT : un résultat décimal forgeait le dag (« nœud dec au nœud 3 » — le pire
   * mode), un résultat record/vec faisait accept/unsup (le jumeau données passait par
   * selectBundles). §7.2-2 : « la SÉLECTION peut être runtime » — donc EXACTEMENT la
   * sémantique du if. Différence assumée avec le if-donnée : les DEUX branches sont déjà
   * des nœuds (l'apply les a construites) — le fold const n'a pas besoin de probeArm,
   * l'expansion de marqueurs lit les frères directement. */
  /** R6 F-1 : l'apply d'un bras de sel EN SONDE — le jumeau de probeArm (if-donnée) pour
   * les bras MORTS/na d'un fold const : diagnostics, unsups ET hasLive (table annexe que
   * la DCE ne voit pas) restaurés ; seuls les NŒUDS restent (orphelins → DCE). */
  private probeApplied(v: DagFnVal, vals: Array<{ n: number } | { s: string } | { f: DagFnVal }>, at: { from: number; to: number }, what: string): number | null {
    const savedD = this.diagnostics.splice(0), savedU = this.unsupported.splice(0);
    const prevProbe = this.inProbe;
    const live0 = this.hasLive;
    this.inProbe = true;
    try {
      return this.applyDagResolved(v, vals, at, what);
    } finally {
      this.inProbe = prevProbe;
      this.hasLive = live0;
      this.diagnostics.length = 0; this.diagnostics.push(...savedD);
      this.unsupported.length = 0; this.unsupported.push(...savedU);
    }
  }

  private selectApplied(cond: number, t: number, f: number, at: { from: number; to: number }): number | null {
    const cv = this.constOf(cond);
    if (cv !== null) {
      if (Number.isNaN(cv)) {
        // cond STATIQUEMENT na — miroir R13 F1 : bundles ⇒ naLike de la forme (marqueur
        // survivant vivant), scalaires ⇒ cst(na)
        const tB = this.isBundleNode(t), fB = this.isBundleNode(f);
        const markerish = (id: number): boolean => {
          const o = this.nodes[id].o;
          return o.op === 'record' && o.fields.length === 1 && parseEmptyMarker(o.fields[0]) !== null;
        };
        if (tB && fB) {
          const tN = this.expandMarkerDeep(this.normBundle(t, at), this.normBundle(f, at), at);
          if (markerish(tN)) return tN;
          return this.naLike(tN, at);
        }
        if (tB) return markerish(t) ? t : this.naLike(this.normBundle(t, at), at);
        if (fB) return markerish(f) ? f : this.naLike(this.normBundle(f, at), at);
        return this.cst(NaN, at);
      }
      const taken = cv !== 0 ? t : f;
      const other = cv !== 0 ? f : t;
      if (this.isBundleNode(taken) && this.hasMarkerDeep(taken) && this.isBundleNode(other)) {
        return this.expandMarkerDeep(taken, this.normBundle(other, at), at);
      }
      return taken;
    }
    // T7a miroir : un décimal SÉLECTIONNÉ AU RUNTIME serait une série décimale — hors A11
    if (this.decOf.has(t) || this.decOf.has(f)) {
      return this.unsup(at, 'décimal sous une condition RUNTIME — un décimal est un scalaire par-run en ANALYSE (A11) : convertir (toFloat) avant de brancher');
    }
    // R6 F-2 : l'échantillonnage @clock de la cond se fait ICI, à l'ÉMISSION — le contexte
    // d'horloge est celui du site d'APPLY (miroir exact de la capture-nœud relue).
    const c = this.sampled(cond, at);
    // T6b miroir : branches STRUCTURÉES (record/variant/vec) ⇒ select CHAMP PAR CHAMP
    if (this.isBundleNode(t) || this.isBundleNode(f)) return this.selectBundles(c, t, f, at);
    return this.node({ op: 'select' }, [c, t, f], at, 'propagate');
  }

  /** Le CŒUR d'inlining d'un def (piles + swap des 3 envs + corps) — extrait du def-inline
   * de call() (byte-compat) pour être partagé avec applyDagFn(def). Miroir d'infer.invokeDef. */
  private invokeDefDag(def: DefStmt, inner: Map<string, number>, innerStr: Map<string, string>, innerFn: Map<string, DagFnVal>, e: { from: number; to: number }): number | null {
    this.defStack.push(def.name);
    // A14 : miroir EXACT du chemin de sites de l'inférence (userCall) — les folds meas
    // d'un corps de def sont clés par-site, la pile porte les MÊMES objets CallExpr
    this.measPath.push(e);
    const outerStr = this.strEnv;
    const outerFn = this.fnEnv;
    this.strEnv = innerStr; // portée LEXICALE : le corps du def ne voit QUE ses propres chaînes
    this.fnEnv = innerFn; // P1-a fns : idem pour les valeurs-fonctions (params-HOF)
    let out: number | null;
    try {
      out = this.framedBodyDag(def.body, e, () => this.expr(def.body, inner)); // P1-c c.2 (M3/M4) : cadre stdlib/user
    } finally {
      this.strEnv = outerStr;
      this.fnEnv = outerFn;
      this.measPath.pop();
      this.defStack.pop();
    }
    return out;
  }

  /** P1-c c.2 (M3/M4) : l'évaluation d'un CORPS de fonction sous son CADRE de defs — le
   * miroir exact d'infer.framedBody, aux DEUX canaux du lowering (diagnostics ET
   * unsupported). Un corps du PRÉLUDE (span décalé M4 — l'identité qui survit à
   * l'échappement des fermetures) s'évalue sous ses SIBLINGS (M3, noms plats) puis ses
   * diagnostics nés à span stdlib sont RÉ-ANCRÉS au site d'appel et suffixés du nom
   * qualifié ; un corps UTILISATEUR sous cadre actif (callback appliqué depuis un corps
   * stdlib) re-voit les defs du PROGRAMME. Sert les TROIS sites de corps : invokeDefDag,
   * invokeFnBodyAsVal (mode-valeur def/lam — classifyApplyShape hérite), et le bras lam
   * d'applyDagResolved (mode-nœud). Chemin commun : deux compares, zéro travail. */
  private framedBodyDag<T>(body: Expr, e: { from: number; to: number }, run: () => T): T {
    if (isStdlibSpan(body.from)) {
      const ent = stdlibEntryOfSpan(body.from);
      const sibs = ent === undefined ? undefined : stdlibNsDefsOf(ent.def);
      if (ent !== undefined && sibs !== undefined) {
        const saved = this.defs;
        const d0 = this.diagnostics.length, u0 = this.unsupported.length;
        this.defs = new Map(sibs); // M3 — portée CLOSE : siblings + builtins, rien d'autre
        try {
          return run();
        } finally {
          this.defs = saved;
          // M4 — remap frontière (les deux canaux) : jamais un span utilisateur touché ;
          // cadres imbriqués = cascade (le site interne est stdlib, l'englobant re-ancre).
          for (let i = d0; i < this.diagnostics.length; i++) {
            const d = this.diagnostics[i];
            if (isStdlibSpan(d.from)) { d.from = e.from; d.to = e.to; d.message += ` (dans « ${ent.qualified} »)`; }
          }
          for (let i = u0; i < this.unsupported.length; i++) {
            const u = this.unsupported[i];
            if (isStdlibSpan(u.from)) { u.from = e.from; u.to = e.to; u.what += ` (dans « ${ent.qualified} »)`; }
          }
        }
      }
    }
    if (this.defs === this.defsUser) return run();
    const saved = this.defs;
    this.defs = this.defsUser;
    try { return run(); } finally { this.defs = saved; }
  }

  /** T3 : les éléments d'un nœud vec (bundle de lowering) — null + unsup sinon. Le KIND
   * vec est exigé (miroir [Index], revue T3 F2) : un record de COMPOSITION lowerise aussi
   * en op 'record' mais n'est PAS un vec — sans la garde, map(keltner(…)) itérait ses
   * champs pendant qu'infer le typait vec(record, 0). */
  private vecElems(node: number, vecExpr: Expr, at: { from: number; to: number }, what: string): number[] | null {
    if (this.bundleRouteOf(vecExpr, node) !== 'vec') { this.unsup(at, `${what} attend un vec (littéral / window / map) — record/kernel = projeter un champ`); return null; } // R23-Z2 : per-appel (ann périmée en corps de def)
    const o = this.nodes[node].o;
    if (o.op !== 'record') { this.unsup(at, `${what} attend un vec de la tranche (littéral / window / map)`); return null; }
    return this.nodes[node].deps.map((d) => this.sampled(d, at)); // @clock : un élément chart lu sous @ est échantillonné
  }

  /** T5 (§3.5) : scan(seed, (prev) -> pas) / stateful(seedRecord, (st, bar) -> pasRecord) —
   * le FEEDBACK BORNÉ par la règle Lustre : y[0] = seed(barre 0) ; y[t] = pas(prev = y[t−1],
   * captures(t)). Le corps est loweré NORMALEMENT (les sous-exprs indépendantes de `prev`
   * restent dans le graphe principal = hoisting gratuit), puis le CÔNE AVAL des placeholders
   * d'état est EXTRAIT en sous-graphe PUR (ScanBody) — tout op à état dans le cône = unsup
   * (la récurrence passe par l'état, jamais par un kernel sur le feedback). `na` traverse
   * prev tel quel (primitive brute — nz à la charge de l'auteur, comme les gardes des
   * kernels). stateful : état RECORD (une cellule par champ), `bar` = record des 6 sources
   * (hérite l'interception @clock). */
  private scanForm(name: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    if (args.length !== 2) return this.unsup(e, `${name} attend (seed, ${name === 'scan' ? '(prev) -> pas' : '(st, bar) -> pas'})`);
    // ST9 (statué owner 2026-07-27) : les args-DONNÉES s'abaissent AVANT lambdaOf — l'adoption {data} abaisse le corps À LA SONDE : l'ordre seed-avant-corps préserve l'identité k<id> des scripts pré-P1-a à corps-bloc (wrap)
    let seedN = this.expr(args[0].value, env);
    if (seedN === null) return null;
    const lam = this.lambdaOf(args[1], name === 'scan' ? 1 : 2, name, env);
    if (lam === null) return null;
    let fields: string[] | null = null;
    let seeds: number[];
    if (name === 'stateful') {
      // S2 (revue R11 F2, 8e position du patron représentation-mixte) : un seed nourri par
      // le RÉSULTAT d'un autre stateful/scan est un bundle scan/gscan aux champs APLATIS
      // (kind record à l'infer) — normBundle avant la garde record ; le prev se re-bundle
      // alors FORME-FIDÈLE nesté. Le jumeau `stateful({a: s1.a}, …)` marchait déjà.
      seedN = this.normBundle(seedN, args[0]);
      const so = this.nodes[seedN].o;
      if (so.op !== 'record') return this.unsup(args[0], 'stateful attend un RECORD d’état en seed ({carry: na, run: 0, …}) — état scalaire = scan');
      fields = so.fields.slice();
      seeds = this.nodes[seedN].deps.map((d) => this.sampled(d, args[0])); // @clock : seed chart = agg-last
    } else {
      seeds = [seedN];
    }
    // ═ S2.5 flux-collections (note §7, portes 1-2) : cellules d'état RÉCURSIVES ═
    // Un champ CONTAINER (bundle plat k{i}@{c}) ou RECORD-IMBRIQUÉ se déplie en cellules à
    // chemin préfixé (m@k0@0…) ; le prev est re-bundlé FORME-FIDÈLE (rebuildLike). Les
    // champs VEC et VARIANT restent UNSUP (pin d'injectivité F5 — un chemin terminé par un
    // chiffre nu / _tag@ casserait le parse unique). Un champ-MARQUEUR C.empty top-level se
    // concrétise par une PASSE-SONDE (3 pins S0-R3 F2 : diags capturés-jetés, sphs scalaires
    // créés AVANT et PARTAGÉS sonde/réel, failedBinds non-consommé). Le seed scalaire nu de
    // `scan` garde son chemin HISTORIQUE non-échantillonné (divergence héritée, R2 F12b).
    const topFields: string[] | null = fields;
    const topDeps: number[] = name === 'stateful' ? this.nodes[seedN].deps.slice() : [seedN];
    const markerAt = topDeps.map((d) => {
      const o = this.nodes[d].o;
      return o.op === 'record' && o.fields.length === 1 ? parseEmptyMarker(o.fields[0]) : null;
    });
    // aplatissement d'un champ (récursif) — rend null si forme unsup (diag poussé)
    const flatOne = (prefix: string, id: number): { paths: string[]; cells: number[] } | null => {
      const out = { paths: [] as string[], cells: [] as number[] };
      const walk = (pfx: string, nid: number): boolean => {
        if (!this.isBundleNode(nid)) {
          if (this.decOf.has(nid)) { this.unsup(args[0], `${name} : cellule d'état décimale — convertir avec toFloat (A11)`); return false; }
          out.paths.push(pfx);
          out.cells.push(this.sampled(nid, args[0])); // convention STATEFUL : seed échantillonné par cellule (@clock)
          return true;
        }
        const r = this.asRecordBundle(nid, args[0]);
        if (r === null) return false;
        const ro = this.nodes[r].o as Extract<DagOp, { op: 'record' }>;
        if (ro.fields.length > 0 && /^\d+$/.test(ro.fields[0])) { this.unsup(args[0], `${name} : cellule d'état SCALAIRE exigée — un champ VEC en état reste unsup (pin injectivité F5) ; composer par record de scalaires ou container`); return false; }
        if (ro.fields.length > 0 && ro.fields[0].startsWith('_tag@')) { this.unsup(args[0], `${name} : cellule d'état SCALAIRE exigée — un champ VARIANT en état reste unsup (F5) ; composer autrement`); return false; }
        if (ro.fields.length === 1 && parseEmptyMarker(ro.fields[0]) !== null) { this.unsup(args[0], `${name} : marqueur C.empty NESTÉ en état — le concrétiser d'abord (une écriture) ; seul un champ top-level se sonde (tranche S2)`); return false; }
        for (let i = 0; i < ro.fields.length; i++) {
          if (!walk(pfx === '' ? ro.fields[i] : `${pfx}@${ro.fields[i]}`, this.nodes[r].deps[i])) return false;
        }
        return true;
      };
      return walk(prefix, id) ? out : null;
    };
    // a. aplatir les champs NON-marqueur + créer leurs sphs (AVANT la sonde — pin ii)
    interface FieldPlan { path0: string; paths: string[]; cells: number[]; sphs: number[]; marker: { fam: ContainerFamily; n: number } | null; geo?: { kc: number; vc: number } }
    const plans: FieldPlan[] = [];
    for (let i = 0; i < topDeps.length; i++) {
      const path0 = topFields === null ? '' : topFields[i];
      if (markerAt[i] !== null) {
        plans.push({ path0, paths: [], cells: [], sphs: [], marker: markerAt[i] });
        continue;
      }
      const fl = flatOne(path0, topDeps[i]);
      if (fl === null) return null;
      const sphs = fl.cells.map(() => this.node({ op: 'sph', u: this.scanSeq++, f: 0 }, [], e, 'pure'));
      plans.push({ path0, paths: fl.paths, cells: fl.cells, sphs, marker: null });
    }
    // b. PASSE-SONDE si un marqueur top-level existe : prev = {sphs re-bundlés | marqueur},
    //    le corps concrétise (insert/add/update) ⇒ la géométrie se lit sur le champ du pas
    const barFields = ['time', 'open', 'high', 'low', 'close', 'volume'];
    const mkBar = (): number => this.recordNode(barFields, barFields.map((nm) => this.srcNode(nm, e)), e);
    const prevFieldNode = (pl: FieldPlan): number => {
      if (pl.marker !== null && pl.geo === undefined) return topDeps[plans.indexOf(pl)]; // sonde : le marqueur lui-même
      if (pl.marker !== null) {
        const geo = pl.geo as { kc: number; vc: number };
        const names = pl.marker.fam === 'map' ? mapCellNames(geo.kc, geo.vc, pl.marker.n) : pl.marker.fam === 'tree' ? treeCellNames(geo.kc, pl.marker.n) : pl.marker.fam === 'deque' ? dequeCellNames(geo.kc, pl.marker.n) : setCellNames(geo.kc, pl.marker.n);
        return this.recordNode(names, pl.sphs.slice(), e);
      }
      if (pl.paths.length === 1 && pl.paths[0] === pl.path0) return pl.sphs[0]; // feuille scalaire
      return this.rebuildLike(topDeps[plans.indexOf(pl)], pl.sphs, { i: 0 }, e) as number; // forme-fidèle
    };
    const mkBound = (): number[] | null => {
      if (topFields !== null) {
        const fieldNodes: number[] = [];
        for (const pl of plans) {
          const fn = prevFieldNode(pl);
          if (fn === null as unknown as number) return null;
          fieldNodes.push(fn);
        }
        return [this.recordNode(topFields.slice(), fieldNodes, e), mkBar()];
      }
      return [prevFieldNode(plans[0])];
    };
    if (plans.some((pl) => pl.marker !== null)) {
      const probeBound = mkBound();
      if (probeBound === null) return null;
      const savedDiags = this.diagnostics.splice(0), savedUnsup = this.unsupported.splice(0); // pin (i) : swap-restore
      const prevProbe = this.inProbe, prevBody = this.inScanBody;
      this.inProbe = true; this.inScanBody = true;
      let probeRoot: number | null;
      try {
        probeRoot = lam.apply(probeBound, args[1]);
      } finally {
        this.inProbe = prevProbe; this.inScanBody = prevBody;
        // pin (i) : les diags de SONDE sont JETÉS (la passe réelle ré-émet les siens)
        this.diagnostics.length = 0; this.diagnostics.push(...savedDiags);
        this.unsupported.length = 0; this.unsupported.push(...savedUnsup);
      }
      // S2 (revue R11, 10e position du patron) : la racine de SONDE d'un pas rendant un
      // stateful NU (ou un champ = état container PUR d'un autre scan) est un bundle
      // scan/gscan — normBundle avant de lire fields/sig, sinon « ne CONCRÉTISE pas »
      // mensonger là où le jumeau littéral compile (post-restore : les proj émis sont
      // des nœuds purs, CSE-partagés avec la passe réelle).
      if (probeRoot !== null) probeRoot = this.normBundle(probeRoot, args[1]);
      for (const pl of plans) {
        if (pl.marker === null) continue;
        let probeField: number | null = null;
        if (probeRoot !== null) {
          const pro = this.nodes[probeRoot].o;
          if (topFields === null) probeField = probeRoot;
          else if (pro.op === 'record') {
            const idx = pro.fields.indexOf(pl.path0);
            probeField = idx >= 0 ? this.nodes[probeRoot].deps[idx] : null;
          }
        }
        if (probeField !== null) probeField = this.normBundle(probeField, args[1]);
        const po = probeField !== null ? this.nodes[probeField].o : null;
        const psig = po !== null && po.op === 'record' ? containerSigOf(po.fields) : null;
        if (psig === null || psig.kCells === null || psig.fam !== pl.marker.fam || psig.n !== pl.marker.n) {
          return this.unsup(args[0], `${name} : le pas ne CONCRÉTISE pas le container ⊥ « ${pl.path0 || 'seed'} » (aucune écriture insert/add/update dessus, ou forme discordante) — donnez-lui une première écriture dans le pas, ou construisez le seed par une écriture`);
        }
        pl.geo = { kc: psig.kCells, vc: psig.vCells ?? 0 };
        const NAc = this.cst(NaN, e);
        const names = pl.marker.fam === 'map' ? mapCellNames(pl.geo.kc, pl.geo.vc, pl.marker.n) : pl.marker.fam === 'tree' ? treeCellNames(pl.geo.kc, pl.marker.n) : pl.marker.fam === 'deque' ? dequeCellNames(pl.geo.kc, pl.marker.n) : setCellNames(pl.geo.kc, pl.marker.n);
        pl.paths = names.map((nm) => (pl.path0 === '' ? nm : `${pl.path0}@${nm}`));
        // S3.0 : le COMPTE dérive des NOMS (uniformément vrai 3 familles — tree porte
        // 2n+2 cellules de LIEN au-delà de n·(kc+vc), l'arithmétique par-géométrie mentait)
        pl.cells = names.map(() => NAc); // C.empty = le VIDE canonique (toutes-na)
        pl.sphs = pl.cells.map(() => this.node({ op: 'sph', u: this.scanSeq++, f: 0 }, [], e, 'pure'));
      }
    }
    // c. tableaux plats FINALS (ordre des champs) + normalisation des indices f des sphs
    const flatPaths: string[] = [], flatCells: number[] = [], phs: number[] = [];
    for (const pl of plans) { flatPaths.push(...pl.paths); flatCells.push(...pl.cells); phs.push(...pl.sphs); }
    for (let f = 0; f < phs.length; f++) {
      const ph = this.nodes[phs[f]];
      (ph.o as { f: number }).f = f; // l'indice de champ RÉEL (les sphs furent créés f=0)
    }
    seeds = flatCells;
    fields = topFields === null && flatPaths.length === 1 && flatPaths[0] === '' ? null : flatPaths.map((pth) => (pth === '' ? 'value' : pth));
    // scan scalaire historique : fields = null, seed NON échantillonné (chemin :1241 hérité)
    if (name === 'scan' && fields === null) {
      seeds = [seedN];
      if (this.isBundleNode(seedN)) return this.unsup(args[0], 'scan : seed bundle inattendu (interne)');
      if (this.decOf.has(seedN)) return this.unsup(args[0], 'scan : seed décimal — convertir avec toFloat (A11)');
    }
    const bound = mkBound();
    if (bound === null) return null;
    // R11-Z5 : la garde warm-up `clockNaHold` est PARASITE dans un corps de FEEDBACK — le
    // g-scan tient déjà na avant la 1re clôture, et `prev` n'est jamais un na STRUCTUREL
    // chart-domaine. Sans ce drapeau, le select injecté tombait dans le CÔNE et son opérande
    // cum(gate)>0 (non-teinté) était ré-échantillonné agg-last sur l'unité EN FORMATION ⇒ 0
    // au 1er commit ⇒ NaN empoisonnait toute la récurrence (3 moteurs concordants, hors I7).
    // Le na de VALEUR reste routé par la garde isVal (pointwise) — sémantique ≡ hors-@.
    const prevInBody = this.inScanBody;
    this.inScanBody = true;
    let rootExpr: number | null;
    try {
      rootExpr = lam.apply(bound, args[1]);
    } finally {
      this.inScanBody = prevInBody;
    }
    if (rootExpr === null) return null;
    let roots: number[];
    if (name === 'scan' && fields === null) {
      roots = [rootExpr]; // chemin scalaire historique
    } else if (name === 'scan') {
      // scan à seed CONTAINER : le pas rend le container ENTIER — aplati aux mêmes cellules
      const fl = flatOne('', rootExpr);
      if (fl === null) return null;
      if (fl.cells.length !== seeds.length) return this.unsup(args[1], `le pas du scan rend une forme ≠ du seed (${fl.cells.length} cellule(s) vs ${seeds.length})`);
      roots = fl.cells;
    } else {
      // stateful : le pas rend le RECORD d'état complet — chaque champ s'aplatit comme le
      // seed (S2.5 : un champ container/record rend SES cellules, comptes vérifiés).
      // S2 (revue R11 F3, 9e position du patron) : un pas rendant un stateful NU
      // (scan/gscan, ex. `(p, bar) -> other`) passe par normBundle — miroir F2/R10 ;
      // le jumeau `(p, bar) -> {a: other.a}` marchait déjà.
      const rootN = this.normBundle(rootExpr, args[1]);
      const ro = this.nodes[rootN].o;
      if (ro.op !== 'record') return this.unsup(args[1], 'le pas d’un stateful rend le RECORD d’état complet (mêmes champs que le seed)');
      roots = [];
      for (const pl of plans) {
        const idx = ro.fields.indexOf(pl.path0);
        if (idx < 0) { this.unsup(args[1], `champ « ${pl.path0} » absent du record rendu par le pas du stateful`); return null; }
        const fl = flatOne(pl.path0, this.nodes[rootN].deps[idx]);
        if (fl === null) return null;
        if (fl.cells.length !== pl.cells.length) {
          return this.unsup(args[1], `champ « ${pl.path0} » : le pas rend ${fl.cells.length} cellule(s), le seed en a ${pl.cells.length} (formes ≠)`);
        }
        roots.push(...fl.cells);
      }
    }
    return this.extractScan(e, name, fields, phs, seeds, roots);
  }

  /** T5 : extraction du CÔNE de feedback → ScanBody. Le cône = les nœuds dépendant
   * (transitivement) d'un placeholder d'état ; les deps HORS cône deviennent des CAPTURES
   * (valeurs par-barre, dédupliquées, ordre déterministe = DFS racines/deps gauche-droite) ;
   * les const s'INLINENT dans le corps (zéro capture gaspillée). Les nœuds du cône restent
   * morts dans le graphe principal (DCE les balaie). */
  private extractScan(at: { from: number; to: number }, name: string, fields: string[] | null, phs: number[], seeds: number[], roots: number[]): number | null {
    const inCone = new Set<number>(phs);
    for (const n of this.nodes) {
      if (inCone.has(n.id)) continue;
      if (n.deps.some((d) => inCone.has(d)) || n.paramDeps.some((d) => inCone.has(d))) inCone.add(n.id);
    }
    const PURE = new Set(['bin', 'neg', 'not', 'cmp', 'logic', 'select', 'nz', 'math']);
    // ancêtres des roots ∩ cône = le corps ; deps hors-cône = captures (ou const inliné)
    const needed = new Set<number>();
    const stack: number[] = [];
    for (const r of roots) if (inCone.has(r)) { if (!needed.has(r)) { needed.add(r); stack.push(r); } }
    while (stack.length) {
      const id = stack.pop() as number;
      for (const d of this.nodes[id].deps) {
        if (inCone.has(d) && !needed.has(d)) { needed.add(d); stack.push(d); }
      }
    }
    // vérif de PURETÉ du corps (avant toute construction — rejet propre)
    for (const id of needed) {
      const o = this.nodes[id].o;
      if (o.op === 'sph' || o.op === 'record') continue; // feuilles d'état / bundles transparents (projections résolues)
      if (!PURE.has(o.op)) {
        this.unsup(at, `op à état « ${o.op} » dans le feedback d'un ${name} — la récurrence passe par l'état (composer les kernels HORS du ${name})`);
        return null;
      }
    }
    const bodyNodes: ScanBodyNode[] = [];
    const bodyIdOf = new Map<number, number>();
    const captures: number[] = [];
    const capBodyIdOf = new Map<number, number>();
    const capOf = (mainId: number): number => {
      const hit = capBodyIdOf.get(mainId);
      if (hit !== undefined) return hit;
      const mo = this.nodes[mainId].o;
      let bid: number;
      if (mo.op === 'const') {
        bid = bodyNodes.length;
        bodyNodes.push({ o: { op: 'const', v: mo.v }, deps: [] }); // const inliné (pas une capture)
      } else {
        bid = bodyNodes.length;
        bodyNodes.push({ o: { op: 'scap', k: captures.length }, deps: [] });
        captures.push(this.sampled(mainId, at)); // @clock : une capture chart = agg-last (hors cône ⇒ jamais sph)
      }
      capBodyIdOf.set(mainId, bid);
      return bid;
    };
    for (const id of [...needed].sort((a, b) => a - b)) { // ordre d'id croissant = topologique
      const n = this.nodes[id];
      if (n.o.op === 'sph') {
        bodyIdOf.set(id, bodyNodes.length);
        bodyNodes.push({ o: { op: 'sprev', f: n.o.f }, deps: [] });
        continue;
      }
      if (n.o.op === 'record') continue; // jamais référencé (projField a résolu)
      const deps = n.deps.map((d) => (bodyIdOf.has(d) ? (bodyIdOf.get(d) as number) : capOf(d)));
      bodyIdOf.set(id, bodyNodes.length);
      bodyNodes.push({ o: n.o as ScanBodyOp, deps });
    }
    const bodyRoots = roots.map((r) => (bodyIdOf.has(r) ? (bodyIdOf.get(r) as number) : capOf(r)));
    return this.node({ op: 'scan', fields, body: { nodes: bodyNodes, roots: bodyRoots } }, [...seeds, ...captures], at, 'warmup');
  }
  /** T3/T5 : un nœud BUNDLE (record de composition, kernel-record, scan-record) — jamais une
   * valeur runtime (déréférencé au lowering puis DCE). */
  private isBundleNode(id: number): boolean {
    const o = this.nodes[id].o;
    if (o.op === 'record') return true;
    if ((o.op === 'kernel' || o.op === 'gkernel') && o.field === null && !!KERNELS[o.id]?.fields) return true;
    if ((o.op === 'scan' || o.op === 'gscan') && o.fields !== null) return true;
    return false;
  }

  /** Décision owner ties (2026-07-13) : `(clé_b, slot_b) <lex (clé_a, slot_a)` — le prédicat
   * d'échange STABLE des réseaux de tri. Clés ET slots sont sans-na par construction (clé :
   * `nz(·, +∞)` ; slot : const 0..n−1 ou bourrage +∞) ⇒ cmp rend 0/1, logic est booléen pur.
   * Les paires (clé, slot) sont TOUTES DISTINCTES ⇒ le résultat trié est UNIQUE quel que soit
   * le réseau (Batcher, bitonique partiel, futur réseau optimisé) — c'est ce qui rend
   * k-const ≡ k-runtime à l'octet sur TOUTES les entrées, ties compris (§4.6.3). */
  private lexLess(kb: number, xb: number, ka: number, xa: number, at: { from: number; to: number }): number {
    const lt = this.node({ op: 'cmp', o: '<' }, [kb, ka], at, 'propagate');
    const eq = this.node({ op: 'cmp', o: '==' }, [kb, ka], at, 'propagate');
    const li = this.node({ op: 'cmp', o: '<' }, [xb, xa], at, 'propagate');
    const tie = this.node({ op: 'logic', o: 'and' }, [eq, li], at, 'propagate');
    return this.node({ op: 'logic', o: 'or' }, [lt, tie], at, 'propagate');
  }

  /** D4 : le réseau de tri appliqué aux fils (élément, clé, slot) — 11 nœuds par comparateur
   * (5 de prédicat lexicographique + 6 selects). Tri ASCENDANT **STABLE par (clé, index de
   * slot)** — la promesse DESIGN §4.6.3, décision owner ties : na-vs-na et toute égalité de
   * clé sont départagés par l'ordre d'origine. */
  private vecSortNetwork(elems: readonly number[], keys: readonly number[], idxs: readonly number[], at: { from: number; to: number }): { elems: number[]; keys: number[]; idxs: number[] } {
    const e = elems.slice(), k = keys.slice(), x = idxs.slice();
    for (const [a, b] of batcherPairs(e.length)) {
      const swap = this.lexLess(k[b], x[b], k[a], x[a], at);
      const ea = this.node({ op: 'select' }, [swap, e[b], e[a]], at, 'propagate');
      const eb = this.node({ op: 'select' }, [swap, e[a], e[b]], at, 'propagate');
      const ka = this.node({ op: 'select' }, [swap, k[b], k[a]], at, 'propagate');
      const kb = this.node({ op: 'select' }, [swap, k[a], k[b]], at, 'propagate');
      const xa = this.node({ op: 'select' }, [swap, x[b], x[a]], at, 'propagate');
      const xb = this.node({ op: 'select' }, [swap, x[a], x[b]], at, 'propagate');
      e[a] = ea; e[b] = eb; k[a] = ka; k[b] = kb; x[a] = xa; x[b] = xb;
    }
    return { elems: e, keys: k, idxs: x };
  }

  /** §3.4 (S4, flux-compute) — les LANES (clé, slot) de l'ordre épinglé, préparées EXACTEMENT
   * comme vecStd sortBy/topK (UN point de spec, DEUX émetteurs — l'ordre d'émission du chemin
   * vecStd est GELÉ, garder ce miroir en LOCKSTEP avec lui) : desc ⇒ −clé (décroissant STABLE
   * ≡ croissant sur −clé) ; une clé na prend le slot DÉCALÉ r+n + la clé +∞ (na en QUEUE
   * STRICTE, ±∞ hostiles compris — le dé-décalage `idx − n·(idx ≥ n)` retrouve le slot
   * d'origine au gather) ; le réseau ne compare jamais de na. */
  private sortLanes(rawKeys: readonly number[], desc: boolean, at: { from: number; to: number }): { keys: number[]; idxs: number[] } {
    const INF = this.cst(Infinity, at);
    const Z = this.cst(0, at);
    const n = rawKeys.length;
    const keys: number[] = [];
    const idxs: number[] = [];
    for (let r = 0; r < n; r++) {
      let kk = rawKeys[r];
      if (desc) kk = this.node({ op: 'neg' }, [kk], at, 'propagate');
      const okK = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [kk, kk], at, 'propagate'), Z], at, 'absorb');
      idxs.push(this.node({ op: 'select' }, [okK, this.cst(r, at), this.cst(r + n, at)], at, 'propagate'));
      keys.push(this.node({ op: 'nz' }, [kk, INF], at, 'absorb'));
    }
    return { keys, idxs };
  }

  /** §3.5 (S5) — le réseau épinglé GÉNÉRALISÉ aux clés MULTI-LANES (ordre LEXICOGRAPHIQUE
   * composante par composante, §3.5 « clé composite ») + lanes TRANSPORTÉES en lockstep
   * (drapeaux, colonnes utilisées). Le prédicat d'échange lexLessN s'émet de la DERNIÈRE
   * composante à la première : acc = (idx_b < idx_a) ; acc = k_c< OR (k_c== AND acc) — pour
   * L = 1 c'est la sémantique EXACTE du lexLess scellé (mêmes nœuds, CSE). Lanes et idx
   * sans-na PAR CONSTRUCTION (nz(·,+∞) / slot décalé — préparation miroir de sortLanes) ⇒
   * cmp rend 0/1, logic booléen pur, le trié est UNIQUE quel que soit le réseau. */
  private lexSortCarry(
    keyLanes: ReadonlyArray<readonly number[]>, idxs: readonly number[],
    carry: ReadonlyArray<readonly number[]>, at: { from: number; to: number },
  ): { keyLanes: number[][]; idxs: number[]; carry: number[][] } {
    const K = keyLanes.map((l) => l.slice());
    const X = idxs.slice();
    const C = carry.map((l) => l.slice());
    for (const [a, b] of batcherPairs(X.length)) {
      let swap = this.node({ op: 'cmp', o: '<' }, [X[b], X[a]], at, 'propagate');
      for (let c = K.length - 1; c >= 0; c--) {
        const lt = this.node({ op: 'cmp', o: '<' }, [K[c][b], K[c][a]], at, 'propagate');
        const eq = this.node({ op: 'cmp', o: '==' }, [K[c][b], K[c][a]], at, 'propagate');
        swap = this.node({ op: 'logic', o: 'or' }, [lt, this.node({ op: 'logic', o: 'and' }, [eq, swap], at, 'propagate')], at, 'propagate');
      }
      const sw = (arr: number[]): void => {
        const va = this.node({ op: 'select' }, [swap, arr[b], arr[a]], at, 'propagate');
        const vb = this.node({ op: 'select' }, [swap, arr[a], arr[b]], at, 'propagate');
        arr[a] = va; arr[b] = vb;
      };
      for (const k of K) sw(k);
      sw(X);
      for (const cl of C) sw(cl);
    }
    return { keyLanes: K, idxs: X, carry: C };
  }

  /** Σ live — left-fold SÉQUENTIEL 0..n−1 (ordre de réduction épinglé, I7 §3.0) — RE-compté
   * sur le masque effectif, jamais dérivé d'un ancien count (§3.3 fix). SSOT de l'assemblage
   * (tableStd ET aggStd — un seul propriétaire, DESIGN-flux-factorisation). */
  private liveCount(live: readonly number[], at: { from: number; to: number }): number {
    let c: number = this.cst(0, at);
    for (const l of live) c = this.node({ op: 'bin', o: '+' }, [c, l], at, 'propagate');
    return c;
  }

  /** Assemble le bundle-table (§2.1 : colonnes, live, count — l'ordre de la forme). */
  private tableNode(cols: ReadonlyArray<{ name: string; elems: number[] }>, live: number[], count: number, at: { from: number; to: number }): number {
    return this.recordNode(
      [...cols.map((c) => c.name), TABLE_LIVE, TABLE_COUNT],
      [...cols.map((c) => this.recordNode(c.elems.map((_, i) => String(i)), c.elems, at)), this.recordNode(live.map((_, i) => String(i)), live, at), count],
      at,
    );
  }

  /** D4 stdlib `vec.*` — SÉMANTIQUES SCELLÉES (toutes LENGTH-PRESERVING : la longueur d'un
   * vec est const-foldée, une « suppression » se lit `na`) :
   *   • `fill(n, x)` / `range(n)` : bundles const (n CONST — la capacité est une longueur).
   *   • `map` / `fold` : alias EXACTS des formes top-level (T3).
   *   • `where(v, pred)` / `mask(v, m)` : masquage — élément gardé, sinon `na` (pred/masque
   *     `na` = FAUX : `nz(p, 0)`).
   *   • `setAt(v, i, x)` / `update(v, i, f)` : i CONST → replacement plié ; i RUNTIME →
   *     `select(i == k, …)` par élément (i na/hors-borne/fractionnaire ⇒ vec INCHANGÉ, total).
   *   • `findIndex(v, pred)` : PREMIER indice qui matche (chaîne de select), `na` si aucun.
   *   • `sortBy(v, clé)` : tri CROISSANT par clé, **clés `na` en QUEUE**, tri **STABLE par
   *     (clé, index de slot)** (§4.6.3, décision owner ties) — toute égalité de clé, na-vs-na
   *     compris, est départagée par l'ordre d'origine ; les paires (clé, slot) étant toutes
   *     distinctes, le résultat est UNIQUE quel que soit le réseau (version-proof).
   *   • `topK(v, clé, k?)` : les k plus GRANDES clés, triées DÉCROISSANT **STABLE** (ordre
   *     d'origine sur clés égales), queue `na` ; k omis = tri décroissant complet ; k const ⇒
   *     réseau de sélection partielle, k runtime ⇒ `select(r < k, …)` — **les deux chemins
   *     rendent les MÊMES octets, ties compris** (clé, slot distincts ⇒ résultat unique).
   *     (clé `na` ≡ clé −∞ : « la pire » — les deux finissent en queue, documenté.) */
  private vecStd(name: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    // S5.2 : v.toSet() — le réseau Set.of partagé (vecToSetNet)
    if (name === 'toSet') {
      if (args.length !== 1) return this.unsup(e, 'toSet() ne prend aucun argument');
      return this.vecToSetNet('toSet', e, args[0], env);
    }
    // S5.3 : v.toMap(keyFn) — clés = keyFn(el) par slot (beltées, canonisées), valeurs = el BRUTS
    if (name === 'toMap') {
      const cx = this.netCtx(e);
      if (args.length !== 2) return this.unsup(e, 'toMap attend ((x) -> clé)');
      // ST9 (statué owner 2026-07-27) : les args-DONNÉES s'abaissent AVANT lambdaOf — l'adoption {data} abaisse le corps À LA SONDE : l'ordre seed-avant-corps préserve l'identité k<id> des scripts pré-P1-a à corps-bloc (wrap)
      const vN = this.expr(args[0].value, env);
      if (vN === null) return null;
      const lam = this.lambdaOf(args[1], 1, 'toMap', env);
      if (lam === null) return null;
      const elems = this.vecElems(vN, args[0].value, e, 'toMap');
      if (elems === null) return null;
      for (const d of this.nodes[vN].deps) {
        if (this.decOf.has(d)) return this.unsup(args[0], 'toMap : cellule décimale — convertir avec toFloat (A11)');
      }
      const nV = elems.length;
      if (nV < 1 || nV > this.nMax) return this.unsup(args[0], `toMap : source de ${nV} élément(s) — 0 < N ≤ ${this.nMax} exigé`);
      const keys: number[] = [];
      for (const el of elems) {
        const r = lam.apply([el], args[1]);
        if (r === null) return null;
        if (this.isBundleNode(r) || this.decOf.has(r)) return this.unsup(args[1], 'clé de toMap : SCALAIRE exigé (décimal — convertir avec toFloat, A11)');
        // clé d'un élément ABSENT (na) : neutralisée na (jamais une clé fantôme d'un slot vide)
        keys.push(cx.select(this.isSomeCell(el, e), canonCellNet(cx, this.sampled(r, e)), this.cst(NaN, e)));
      }
      return this.mapFromLanes(cx, keys, elems, nV, e);
    }
    const bundle = (deps: number[]): number => this.recordNode(deps.map((_, i) => String(i)), deps, e);
    if (name === 'map' || name === 'fold') return this.collection(name, e, args, env); // alias exacts (T3)

    if (name === 'fill' || name === 'range') {
      const want = name === 'fill' ? 2 : 1;
      if (args.length !== want) return this.unsup(e, `vec.${name} attend ${name === 'fill' ? '(n, x)' : '(n)'}`);
      const nD = this.expr(args[0].value, env);
      if (nD === null) return null;
      const nv = this.constOf(nD);
      if (nv === null) return this.unsup(args[0], `n de vec.${name} CONST exigé dans la tranche (capacité const-foldée §3.2.4c)`);
      if (!Number.isInteger(nv) || nv < 1 || nv > this.nMax) { this.err('ErrArg', args[0], `n de vec.${name} : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv}`); return null; }
      if (name === 'range') return bundle(Array.from({ length: nv }, (_, i) => this.cst(i, e)));
      const x = this.expr(args[1].value, env);
      if (x === null) return null;
      return bundle(Array.from({ length: nv }, () => x)); // n copies (le CSE partage le nœud)
    }

    // toutes les autres formes prennent un VEC en argument 0
    const v = this.expr(args[0]?.value ?? e as unknown as Expr, env);
    if (v === null) return null;
    const elems = this.vecElems(v, args[0].value, args[0], `vec.${name}`);
    if (elems === null) return null;
    // ROBUSTESSE : ces formes construisent des `select` SUR LES ÉLÉMENTS — un élément BUNDLE
    // (vec de records / de vecs) n'est pas une valeur runtime : rejet PROPRE au lowering
    // (sans cette garde, le bundle atterrissait en dep d'un select et les moteurs
    // échouaient tardivement). `map`/`fold` (projection lowering) restent, eux, licites.
    if (elems.some((id) => this.isBundleNode(id))) {
      // c20-F-4 statué, MOTIF CORRIGÉ (c21-F-5 + c22-F-4) : le dag POURRAIT brancher
      // par les noms de champs synthétiques (["0","1"] vec · ["a9"] record ·
      // ["_tag@V8","_p0"] variant — mesurés) mais ces noms ne sont PAS contractuels ⇒
      // il garde le texte COMBINÉ ; l'infer, qui connaît LA SORTE au kind, sert le
      // reçu + LA branche jouable. Le contrat est le PATRON, pas le « verbatim ».
      return this.unsup(e, `vec.${name} : éléments SCALAIRES exigés dans la tranche — un vec de records se projette d'abord (map(v, (r) -> r.champ)) ; un élément CONTAINER reste hors tranche vec`);
    }
    // R4-Z6 : même ceinture pour un élément DÉCIMAL (plan-const, A11) — il atterrirait en dep
    // d'un select runtime exactement comme le bundle ci-dessus (dec survivait au lowering).
    if (elems.some((id) => this.decOf.has(id))) {
      return this.unsup(e, `vec.${name} sur des éléments décimaux — convertir avec toFloat (A11)`);
    }
    // ROBUSTESSE (revue Z3-F2) : la garde ci-dessus ne couvre que les ÉLÉMENTS ; un bundle peut
    // AUSSI fuir par la VALEUR (setAt/update), le MASQUE (mask) ou le RÉSULTAT d'une lambda
    // (where/findIndex/update/clé de sortBy/topK) — il atterrirait en dep d'un select/cmp/nz et
    // les 3 moteurs échoueraient TARDIVEMENT (« op record non interprété »). notBundle rejette
    // PROPREMENT au lowering (rend false + pousse l'unsup ; le caller `return null`).
    const notBundle = (id: number, what: string): boolean => {
      if (this.isBundleNode(id)) { this.unsup(e, `vec.${name} : ${what} doit être SCALAIRE (un bundle record/vec/variant se projette d'abord : map(v, (r) -> r.champ))`); return false; }
      // R4-Z6 : un DÉCIMAL fuit par les MÊMES portes que le bundle (valeur de setAt/update,
      // masque, résultat de lambda, clé de tri) — même rejet propre (A11, toFloat).
      if (this.decOf.has(id)) { this.unsup(e, `vec.${name} : ${what} décimal — convertir avec toFloat (A11)`); return false; }
      return true;
    };
    const n = elems.length;
    const NA = this.cst(NaN, e);
    const Z = this.cst(0, e);
    const truthy = (p: number): number => this.node({ op: 'nz' }, [p, Z], e, 'absorb'); // pred na = FAUX

    if (name === 'where') {
      const lam = this.lambdaOf(args[1], 1, 'vec.where', env);
      if (lam === null) return null;
      const out: number[] = [];
      for (const el of elems) {
        const p = lam.apply([el], args[1]);
        if (p === null) return null;
        if (!notBundle(p, 'le prédicat de la lambda')) return null;
        out.push(this.node({ op: 'select' }, [truthy(p), el, NA], e, 'propagate'));
      }
      return bundle(out);
    }
    if (name === 'mask') {
      if (args.length !== 2) return this.unsup(e, 'vec.mask attend (vec, masque)');
      const mv = this.expr(args[1].value, env);
      if (mv === null) return null;
      const melems = this.vecElems(mv, args[1].value, args[1], 'vec.mask (masque)');
      if (melems === null) return null;
      if (melems.some((id) => this.isBundleNode(id))) return this.unsup(e, 'vec.mask : le masque doit porter des SCALAIRES (un vec de bundles se projette d’abord)');
      // R6-Z6 : miroir de la ceinture des éléments PRIMAIRES — un masque décimal perçait le
      // lowering (dec en dep de truthy/select ⇒ « dag forgé » interne au lieu du rejet A11).
      if (melems.some((id) => this.decOf.has(id))) return this.unsup(e, 'vec.mask : masque décimal — convertir avec toFloat (A11)');
      const out = elems.map((el, i) => (i < melems.length
        ? this.node({ op: 'select' }, [truthy(melems[i]), el, NA], e, 'propagate')
        : NA)); // masque plus court : les éléments sans masque sont des trous
      return bundle(out);
    }
    if (name === 'setAt' || name === 'update') {
      if (args.length !== 3) return this.unsup(e, `vec.${name} attend (vec, i, ${name === 'setAt' ? 'x' : '(el) -> corps'})`);
      const iD = this.expr(args[1].value, env);
      if (iD === null) return null;
      if (!notBundle(iD, "l'indice")) return null; // revue R2-Z3 : un bundle en INDICE (vec/record) fuyait dans le cmp/select (F2 gardait valeur/masque/lambda, pas l'indice) — indice RECORD = valeur silencieusement fausse
      const valAt = (el: number): number | null => {
        if (name === 'setAt') return this.expr(args[2].value, env);
        const lam = this.lambdaOf(args[2], 1, 'vec.update', env);
        if (lam === null) return null;
        return lam.apply([el], args[2]);
      };
      const ic = this.constOf(iD);
      if (ic !== null) { // indice CONST : replacement plié (hors-borne ⇒ vec inchangé)
        if (!Number.isInteger(ic) || ic < 0 || ic >= n) return bundle(elems.slice());
        const nv2 = valAt(elems[ic]);
        if (nv2 === null) return null;
        if (!notBundle(nv2, name === 'setAt' ? 'la valeur insérée' : 'le résultat de la lambda')) return null;
        const out = elems.slice();
        out[ic] = nv2;
        return bundle(out);
      }
      const out: number[] = [];
      for (let k = 0; k < n; k++) {
        const nv2 = valAt(elems[k]);
        if (nv2 === null) return null;
        if (!notBundle(nv2, name === 'setAt' ? 'la valeur insérée' : 'le résultat de la lambda')) return null;
        const hit = this.node({ op: 'cmp', o: '==' }, [iD, this.cst(k, e)], e, 'propagate'); // i na ⇒ na ⇒ select rend na… → nz : garde le vec INTACT
        out.push(this.node({ op: 'select' }, [truthy(hit), nv2, elems[k]], e, 'propagate'));
      }
      return bundle(out);
    }
    if (name === 'findIndex') {
      const lam = this.lambdaOf(args[1], 1, 'vec.findIndex', env);
      if (lam === null) return null;
      let acc = NA; // aucun match ⇒ na
      for (let k = n - 1; k >= 0; k--) {
        const p = lam.apply([elems[k]], args[1]);
        if (p === null) return null;
        if (!notBundle(p, 'le prédicat de la lambda')) return null;
        acc = this.node({ op: 'select' }, [truthy(p), this.cst(k, e), acc], e, 'propagate'); // PREMIER (droite→gauche)
      }
      return acc;
    }
    // ── S1 flux-collections (§4.6.3/note §6) : zip(a, b, (x, y) -> r) — combine élément par
    //    élément, résultat vec[min(na, nb)] (re-bundle + N×|λ| ; pas de tuple en Flux, la
    //    lambda 2-args EST la paire). vecB passe les MÊMES ceintures que vecA (patron mask). ──
    if (name === 'zip') {
      if (args.length !== 3) return this.unsup(e, 'vec.zip attend (vecA, vecB, (x, y) -> r)');
      const bv = this.expr(args[1].value, env);
      if (bv === null) return null;
      const belems = this.vecElems(bv, args[1].value, args[1], 'vec.zip (vecB)');
      if (belems === null) return null;
      if (belems.some((id) => this.isBundleNode(id))) return this.unsup(e, 'vec.zip : éléments SCALAIRES exigés dans la tranche — un vec de records se projette d’abord (map(v, (r) -> r.champ))');
      if (belems.some((id) => this.decOf.has(id))) return this.unsup(e, 'vec.zip sur des éléments décimaux — convertir avec toFloat (A11)');
      const lam = this.lambdaOf(args[2], 2, 'vec.zip', env);
      if (lam === null) return null;
      const out: number[] = [];
      for (let k = 0; k < Math.min(n, belems.length); k++) {
        const rr = lam.apply([elems[k], belems[k]], args[2]);
        if (rr === null) return null;
        if (!notBundle(rr, 'le résultat de la lambda')) return null;
        out.push(rr);
      }
      return bundle(out);
    }
    // ── S1 flux-collections (§4.6.3/note §6) : scan(v, seed, (acc, x) -> acc') — préfixe
    //    INCLUSIF déplié (result[i] = fold des i+1 premiers, longueur n, N×|λ|). Même chaîne
    //    d'ops que fold ⇒ scan(v, s, f)[n−1] ≡ fold(v, s, f) BYTE-IDENTIQUE (CSE partagé).
    //    na PROPAGE dans la chaîne d'acc (réseau pur — nz à la charge de l'auteur, comme le
    //    scan-feedback). ──
    if (name === 'scan') {
      if (args.length !== 3) return this.unsup(e, 'vec.scan attend (vec, seed, (acc, x) -> acc)');
      let acc = this.expr(args[1].value, env);
      if (acc === null) return null;
      if (!notBundle(acc, 'le seed')) return null;
      const lam = this.lambdaOf(args[2], 2, 'vec.scan', env);
      if (lam === null) return null;
      const out: number[] = [];
      for (let k = 0; k < n; k++) {
        acc = lam.apply([acc, elems[k]], args[2]);
        if (acc === null) return null;
        if (!notBundle(acc, 'le résultat de la lambda')) return null;
        out.push(acc);
      }
      return bundle(out);
    }
    // ── S1 flux-collections (§3.1/note §6) : slice(v, at:off, len:cap) — re-bundle STATIQUE
    //    `cells[at .. at+len)` (≡ drop(at).take(len), SSOT Table.slice), hors-borne ⇒
    //    cst(NaN). 0 nœud runtime : les cellules SONT les nœuds source. Résultat vec[len]
    //    (l'infer a déjà gaté at/len const via off/cap ; re-garde miroir ici, patron fill). ──
    if (name === 'slice') {
      if (args.length !== 3) return this.unsup(e, 'vec.slice attend (vec, at, len)');
      const atD = this.expr(args[1].value, env);
      const lenD = this.expr(args[2].value, env);
      if (atD === null || lenD === null) return null;
      const atC = this.constOf(atD), lenC = this.constOf(lenD);
      if (atC === null || !Number.isInteger(atC) || atC < 0 || atC > this.nMax) return this.unsup(args[1], `at de vec.slice : entier CONST 0 ≤ at ≤ ${this.nMax} exigé`);
      if (lenC === null || !Number.isInteger(lenC) || lenC < 1 || lenC > this.nMax) return this.unsup(args[2], `len de vec.slice : entier CONST 0 < len ≤ ${this.nMax} exigé`);
      return bundle(Array.from({ length: lenC }, (_, i) => (atC + i < n ? elems[atC + i] : NA)));
    }
    // ── S1 flux-collections (§3.1/note §6) : push/pop en QUEUE, LENGTH-PRESERVING, sur la
    //    règle du SUFFIXE-na MAXIMAL (les tombstones INTERNES sont invisibles — disciplines
    //    pile et slotmap jamais mélangées). push écrit x à la PREMIÈRE cellule du suffixe-na
    //    (vide ⇒ index 0 ; PLEIN ⇒ vec inchangé, aucun atPush ne tire) ; pop pose na sur le
    //    DERNIER is_some (vide ⇒ inchangé SILENCIEUX, précédent Deque.pop*). PAS de garde
    //    na-x (S0-R3) : push(na) est un no-op AUTOMATIQUE — la cellule d'écriture est déjà
    //    na canonique et select(atPush, na, na) = na ⇒ bundle byte-identique. ~7/slot :
    //    chaîne sufNa droite→gauche (3/slot) + atPush/atPop (3/slot) + select (1/slot). ──
    if (name === 'push' || name === 'pop') {
      if (args.length !== (name === 'push' ? 2 : 1)) return this.unsup(e, `vec.${name} attend ${name === 'push' ? '(vec, x)' : '(vec)'}`);
      let x: number | null = null;
      if (name === 'push') {
        x = this.expr(args[1].value, env);
        if (x === null) return null;
        if (!notBundle(x, 'la valeur poussée')) return null;
      }
      // sufNa[k] ⟺ cellules k..N−1 TOUTES na (chaîne droite→gauche ; conds crisp 0/1)
      const sufNa: number[] = new Array(n);
      for (let k = n - 1; k >= 0; k--) {
        const cellNa = this.isNaCell(elems[k], e);
        sufNa[k] = k === n - 1 ? cellNa : this.node({ op: 'logic', o: 'and' }, [cellNa, sufNa[k + 1]], e, 'propagate');
      }
      const out: number[] = [];
      for (let k = 0; k < n; k++) {
        if (name === 'push') {
          // atPush[k] : k est la PREMIÈRE cellule du suffixe-na (sufNa[k] ∧ cell[k−1] some)
          const atPush = k === 0 ? sufNa[0] : this.node({ op: 'logic', o: 'and' }, [sufNa[k], this.isSomeCell(elems[k - 1], e)], e, 'propagate');
          out.push(this.node({ op: 'select' }, [atPush, x as number, elems[k]], e, 'propagate'));
        } else {
          // atPop[k] : k est le DERNIER is_some (cell[k] some ∧ suffixe-na juste après ;
          // sufNa[N] = 1 statiquement ⇒ atPop[N−1] = isSome(cell[N−1]) sans AND)
          const atPop = k === n - 1 ? this.isSomeCell(elems[k], e) : this.node({ op: 'logic', o: 'and' }, [this.isSomeCell(elems[k], e), sufNa[k + 1]], e, 'propagate');
          out.push(this.node({ op: 'select' }, [atPop, NA, elems[k]], e, 'propagate'));
        }
      }
      return bundle(out);
    }
    // ── S1 flux-collections (§3.1/note §6) : first/last = LECTEURS → κ|na (~3/slot).
    //    first = PREMIER is_some (repli droite→gauche : le plus à gauche gagne) ; last =
    //    DERNIER (gauche→droite). Vide (aucun some) ⇒ na ; ±0/±Inf préservés au bit (select
    //    copie la valeur ; la cond isSomeCell est crisp 0/1, jamais na). ──
    if (name === 'first' || name === 'last') {
      if (args.length !== 1) return this.unsup(e, `vec.${name} attend (vec)`);
      let acc = NA;
      for (let j = 0; j < n; j++) {
        const k = name === 'first' ? n - 1 - j : j;
        acc = this.node({ op: 'select' }, [this.isSomeCell(elems[k], e), elems[k], acc], e, 'propagate');
      }
      return acc;
    }
    // ── S1 flux-collections (§3.1/note §6) : OCCUPATION, définie sur la VALEUR (un vec n'a
    //    pas de champ len). count = Σ isSome (≈3/slot) ; isEmpty = count == 0 (partage le
    //    réseau count par CSE) ; isFull = isSome(cell[N−1]) — suffixe-na vide ⟺ dernière
    //    cellule some, COHÉRENT avec push et JAMAIS count == cap ([1, na, 3] est PLEIN à
    //    count 2, tombstones internes invisibles) ; cap = const N du KIND (0 op runtime). ──
    if (name === 'count' || name === 'isEmpty' || name === 'isFull' || name === 'cap') {
      if (args.length !== 1) return this.unsup(e, `vec.${name} attend (vec)`);
      if (name === 'cap') return this.cst(n, e);
      if (name === 'isFull') return this.isSomeCell(elems[n - 1], e);
      let cnt = this.isSomeCell(elems[0], e);
      for (let k = 1; k < n; k++) cnt = this.node({ op: 'bin', o: '+' }, [cnt, this.isSomeCell(elems[k], e)], e, 'propagate');
      return name === 'count' ? cnt : this.node({ op: 'cmp', o: '==' }, [cnt, this.cst(0, e)], e, 'propagate');
    }
    // sortBy / topK — réseaux DÉPLIÉS (Batcher complet | sélection partielle bitonique)
    if (n > VEC_SORT_MAX) {
      return this.unsup(e, `vec.${name} : réseau de tri DÉPLIÉ — vec ≤ ${VEC_SORT_MAX} éléments dans la tranche (reçu ${n})`);
    }
    // ── P1-c c.3 (M9) : détection d'arité — la VALEUR route. Un verdict arité 2 sort par
    //    flex2 (forme COMPARATEUR : normalisation D-C3-bis puis réseau) ; tout le reste est
    //    la CLÉ d'hier (lam, arité 1) — mêmes lignes, mêmes octets (vecSortKeyed). ──
    const flex2: { fv?: DagFnVal } = {};
    const lam = this.lambdaOf(args[1], 1, `vec.${name}`, env, flex2);
    if (flex2.fv !== undefined) {
      return this.vecSortCmpForm(name as 'sortBy' | 'topK', e, args, env, elems, flex2.fv, notBundle, bundle, truthy);
    }
    if (lam === null) return null;
    return this.vecSortKeyed(name as 'sortBy' | 'topK', e, args, env, elems, (el) => lam.apply([el], args[1]), name === 'topK', notBundle, bundle, truthy);
  }

  /** P1-c c.3 (M7) — le chemin CLÉ scellé, extrait VERBATIM de vecStd (garde structurelle :
   * UN émetteur pour la clé ÉCRITE (arité 1 — keyAt = lam.apply, octets d'hier) ET les
   * comparateurs NORMALISÉS en clé unique (asc/desc/by/byDesc, D-C3-bis — keyAt = identité
   * ou p appliqué, `desc` = dir −1). Sémantique inchangée : tri stable (clé, slot), clés na
   * en QUEUE stricte (slot décalé r+n), topK = sélection partielle k-const / masque k-runtime. */
  private vecSortKeyed(
    name: 'sortBy' | 'topK', e: { from: number; to: number }, args: Arg[], env: Map<string, number>,
    elems: readonly number[], keyAt: (el: number) => number | null, desc: boolean,
    notBundle: (id: number, what: string) => boolean, bundle: (deps: number[]) => number, truthy: (p: number) => number,
  ): number | null {
    const n = elems.length;
    const NA = this.cst(NaN, e);
    const INF = this.cst(Infinity, e);
    // décision owner ties : lane de SLOT — tie-break lexicographique (clé, slot) ⇒ tri STABLE
    // §4.6.3 (l'ordre d'origine préservé ; desc aussi : −clé asc + slot asc = clé desc STABLE)
    // et résultat UNIQUE quel que soit le réseau. Pin « clés na DERNIÈRES » tenu STRICTEMENT :
    // une clé na prend le slot DÉCALÉ r+n ⇒ sa paire (+∞, r+n) passe après TOUTE clé réelle,
    // +∞ RÉEL compris (données hostiles ±Inf — sans l'offset, un vrai +∞ s'intercalait dans
    // la queue na par ordre de slot) ; le relatif na-vs-na reste l'ordre d'origine.
    const keys: number[] = [];
    const idxs: number[] = [];
    for (const [r, el] of elems.entries()) {
      let kk = keyAt(el);
      if (kk === null) return null;
      if (!notBundle(kk, 'la clé de tri')) return null;
      if (desc) kk = this.node({ op: 'neg' }, [kk], e, 'propagate'); // décroissant ≡ croissant sur −clé
      const okK = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [kk, kk], e, 'propagate'), this.cst(0, e)], e, 'absorb'); // 1 = clé réelle (±∞ compris), 0 = na
      idxs.push(this.node({ op: 'select' }, [okK, this.cst(r, e), this.cst(r + elems.length, e)], e, 'propagate'));
      keys.push(this.node({ op: 'nz' }, [kk, INF], e, 'absorb')); // clé na → +∞ : QUEUE, et le réseau compare sans na
    }
    if (name === 'sortBy') return bundle(this.vecSortNetwork(elems, keys, idxs, e).elems);
    // topK : k CONST ⇒ réseau de SÉLECTION partielle (2-3× moins de nœuds que le tri complet,
    // et seul à tenir dans le budget à n=32) ; k RUNTIME ⇒ tri complet + masque `r < k`.
    // Les paires (clé, slot) étant distinctes, les DEUX chemins rendent les MÊMES octets.
    let kNode: number | null = null;
    if (args.length >= 3) { kNode = this.expr(args[2].value, env); if (kNode === null) return null; }
    // R6-Z3/Z6 : le compteur k passe par la MÊME ceinture que valeur/masque/clé/indice — un k
    // BUNDLE ou DÉCIMAL (2.5d accepté par `count` : kind lit) atteignait floor() et le dec
    // perçait le lowering (« dag forgé » interne au lieu du rejet A11 propre).
    if (kNode !== null && !notBundle(kNode, 'le compteur k')) return null;
    const kc = kNode === null ? null : this.constOf(kNode);
    if (kNode !== null && kc !== null) {
      const kk = Math.floor(kc);
      if (!Number.isFinite(kc) || kk <= 0) return bundle(elems.map(() => NA)); // k ≤ 0 / na ⇒ rien
      const keep = Math.min(kk, n);
      const best = this.vecTopKNetwork(elems, keys, idxs, keep, e); // les `keep` meilleurs, triés
      const out = elems.map((_, r) => (r < keep ? best.elems[r] : NA));
      return bundle(out);
    }
    const sorted = this.vecSortNetwork(elems, keys, idxs, e);
    // R5-Z3 : k RUNTIME NORMALISÉ — miroir EXACT de la voie const (Math.floor + !isFinite ⇒
    // rien). Sans ⌊k⌋, k=2.5 gardait 3 éléments en runtime et 2 en const (divergence
    // éditeur↔pack scellé — la classe exacte que les paires (clé, slot) venaient de fermer) ;
    // sans le garde fini, k=+∞ (atteignable : 1/0 d'un knob) gardait tout quand const rend rien.
    const kf = kNode === null ? null : this.node({ op: 'math', fn: 'floor' }, [kNode], e, 'propagate');
    const fin = kf === null ? null : this.node({ op: 'cmp', o: '<' }, [kf, INF], e, 'propagate'); // 0 sur +∞ ; na propage
    const out: number[] = [];
    for (let r = 0; r < n; r++) {
      if (kf === null || fin === null) { out.push(sorted.elems[r]); continue; } // k omis = tri décroissant complet
      const keep = this.node({ op: 'logic', o: 'and' }, [this.node({ op: 'cmp', o: '<' }, [this.cst(r, e), kf], e, 'propagate'), fin], e, 'propagate');
      out.push(this.node({ op: 'select' }, [truthy(keep), sorted.elems[r], NA], e, 'propagate')); // k na/±∞ ⇒ tout na (rien)
    }
    return bundle(out);
  }

  /** P1-c c.3 (M6, D-C3-bis) — normalisation COMPARATEUR → CLÉ(S) par IDENTITÉ d'AST :
   * le chargement-unique du prélude fait de chaque corps un SINGLETON — un DagFnVal issu
   * de `order.*` se reconnaît à l'identité (def === ascDef ; lam.body === rhs de l'Arrow
   * de by/byDesc/then/reverse, sa capture fnEnv portant p/c/c1/c2) :
   *   asc/desc → clé IDENTITÉ, dir ±1 ; by(p)/byDesc(p) → clé p, dir ±1 ;
   *   reverse(c′) → normalise c′ puis INVERSE tous les dirs ;
   *   then(c1, c2) → CONCAT des normalisations (aplatissement RÉCURSIF : then(a, then(b, c))
   *   = 3 clés) — un bras non-clé ⇒ tout le then est 'cmp' (then-mixte, consigné v1).
   * `null` (clé) = identité — l'élément EST la clé (zéro nœud, l'octet de la forme legacy).
   * Tout le reste (Arrow utilisateur, def arité 2, sel — consigné v1) → 'cmp' (réseau
   * comparateur borné N_CMP_MAX). Terminaison : les fermetures sont des VALEURS finies
   * (aucun letrec — la récursion suit la structure, bornée par le programme). */
  private normalizeComparator(fv: DagFnVal): { keys: Array<DagFnVal | null>; dirs: number[] } | 'cmp' {
    const anchors = cmpAnchors();
    if (fv.fk === 'def') {
      if (fv.def === anchors.ascDef) return { keys: [null], dirs: [1] };
      if (fv.def === anchors.descDef) return { keys: [null], dirs: [-1] };
      return 'cmp';
    }
    if (fv.fk === 'lam') {
      if (fv.body === anchors.byRhs || fv.body === anchors.byDescRhs) {
        const p = fv.fnEnv.get('p');
        if (p === undefined) return 'cmp'; // p non-fn (dag-forcé) : le réseau inliné parlera
        return { keys: [p], dirs: [fv.body === anchors.byRhs ? 1 : -1] };
      }
      if (fv.body === anchors.reverseRhs) {
        const c = fv.fnEnv.get('c');
        if (c === undefined) return 'cmp';
        const inner = this.normalizeComparator(c);
        return inner === 'cmp' ? 'cmp' : { keys: inner.keys, dirs: inner.dirs.map((d) => -d) };
      }
      if (fv.body === anchors.thenRhs) {
        const c1 = fv.fnEnv.get('c1');
        const c2 = fv.fnEnv.get('c2');
        if (c1 === undefined || c2 === undefined) return 'cmp';
        const n1 = this.normalizeComparator(c1);
        const n2 = this.normalizeComparator(c2);
        if (n1 === 'cmp' || n2 === 'cmp') return 'cmp'; // then-mixte (clé + cmp) ⇒ 'cmp' (consigné)
        return { keys: [...n1.keys, ...n2.keys], dirs: [...n1.dirs, ...n2.dirs] };
      }
      return 'cmp';
    }
    return 'cmp'; // sel-de-comparateurs (asc|desc sous cond runtime) ⇒ réseau 'cmp' borné (consigné v1)
  }

  /** P1-c c.3 (M6+M7) — la forme COMPARATEUR de vec.sortBy/topK (valeur d'arité 2).
   * Normalisation d'abord (D-C3-bis — la quasi-totalité des usages réels se normalise) :
   *   • 1 clé  ⇒ vecSortKeyed — l'ÉMETTEUR SCELLÉ lui-même (asc ≡ legacy-asc à l'octet).
   *     topK garde le « TOP » du scellé : topK(v, C, k) = les k DERNIERS de l'ordre C
   *     ascendant (l'ordre se FLIPPE, le tie-break slot jamais) — le pin D-C3 « mêmes
   *     octets que la forme-clé quand c = order.by(id) » : topK(v, by(id), k) ≡
   *     topK(v, (x) -> x, k) = k plus GRANDS, à l'octet ;
   *   • N clés ⇒ réseau LEXICOGRAPHIQUE (k1…kn, slot) — généralisation du (clé, slot)
   *     scellé (lexSortCarry, le réseau multi-lanes de groupBy/pivot) ; par lane : dir −1 ⇒
   *     −clé, na ⇒ +∞ AVEC drapeau-na en lane SECONDAIRE (na après +∞ RÉEL dans SA lane —
   *     le pin « na en queue » du scellé, généralisé par-composante) ; slot NON décalé (le
   *     drapeau paie la distinction que l'offset payait à 1 clé) ;
   *   • 'cmp'  ⇒ réseau comparateur INLINE (M7), borné N_CMP_MAX (M10 — l'infer gate,
   *     ceinture miroir ici) : par paire de Batcher, la sémantique compare-exchange PINNÉE
   *     (D-C3 au mot) — swap = g ? (c==1 ? 1 : (c==0 ? slotᵢ>slotⱼ : 0)) : naSwap,
   *     g = isSome(eᵢ)∧isSome(eⱼ)∧isSome(c) ; naSwap pousse les éléments na en QUEUE
   *     (na-vs-na : ordre d'origine) ; c na ⇒ flat-avec-slot. STABLE et total. */
  private vecSortCmpForm(
    name: 'sortBy' | 'topK', e: { from: number; to: number }, args: Arg[], env: Map<string, number>,
    elems: readonly number[], fv: DagFnVal,
    notBundle: (id: number, what: string) => boolean, bundle: (deps: number[]) => number, truthy: (p: number) => number,
  ): number | null {
    const n = elems.length;
    const norm = this.normalizeComparator(fv);
    if (norm !== 'cmp' && norm.keys.length === 1) {
      const key = norm.keys[0];
      const keyAt = key === null
        ? (el: number): number | null => el // clé IDENTITÉ : l'élément est la clé (l'octet du legacy `(x) -> x`)
        : (el: number): number | null => this.applyDagFn(key, [el], args[1], 1, `la clé de vec.${name} (order.by)`);
      // lane négative ⟺ dir EFFECTIF −1, avec dir effectif = topK ? −dir : dir (le flip
      // « top » ci-dessus) : sortBy+asc → rien ; sortBy+desc → neg ; topK+asc → neg
      // (l'octet EXACT du legacy topK) ; topK+byDesc → rien (le top d'un ordre desc).
      const neg = (name === 'topK') === (norm.dirs[0] === 1);
      return this.vecSortKeyed(name, e, args, env, elems, keyAt, neg, notBundle, bundle, truthy);
    }
    if (norm !== 'cmp') return this.vecSortLexKeys(name, e, args, env, elems, norm, notBundle, bundle, truthy);
    // ── réseau comparateur inliné (M7/M10) ──
    if (n > N_CMP_MAX) {
      return this.unsup(e, `vec.${name} : forme comparateur ≤ ${N_CMP_MAX} éléments (le corps s'inline par paire du réseau) — au-delà, la forme CLÉ (réseau partagé) : order.by/le catalogue passent à l'échelle (reçu ${n})`);
    }
    const Z = this.cst(0, e);
    const ONE = this.cst(1, e);
    const E = elems.slice();
    const S = elems.map((_, r) => this.cst(r, e)); // lane de SLOT (stabilité + na-vs-na) — jamais décalée : naSwap la lit
    // topK garde le « top » du scellé (pin « mêmes octets quand c = order.by(id) ») : le
    // réseau trie l'ordre INVERSE du comparateur — c(b, a), la loi d'order.reverse — et le
    // masque garde les k premiers ; le tie-break slot reste ASC (stabilité d'ORIGINE).
    const rev = name === 'topK';
    for (const [a2, b2] of batcherPairs(n)) {
      const c = this.applyDagFn(fv, rev ? [E[b2], E[a2]] : [E[a2], E[b2]], args[1], 2, `le comparateur de vec.${name}`);
      if (c === null) return null;
      if (!notBundle(c, 'le résultat du comparateur')) return null;
      const sA = this.isSomeCell(E[a2], e);
      const sB = this.isSomeCell(E[b2], e);
      const sC = this.isSomeCell(c, e);
      const g = this.node({ op: 'logic', o: 'and' }, [this.node({ op: 'logic', o: 'and' }, [sA, sB], e, 'propagate'), sC], e, 'propagate');
      const slotGt = this.node({ op: 'cmp', o: '>' }, [S[a2], S[b2]], e, 'propagate');
      // g : la sémantique pinnée — c==1 ⇒ swap ; c==0 ⇒ tie, l'ordre d'origine (slot) ;
      // tout autre dir (−1 compris) ⇒ pas de swap. Conds crisp (g gate le c-na).
      const gSwap = this.node({ op: 'logic', o: 'or' }, [
        this.node({ op: 'cmp', o: '==' }, [c, ONE], e, 'propagate'),
        this.node({ op: 'logic', o: 'and' }, [this.node({ op: 'cmp', o: '==' }, [c, Z], e, 'propagate'), slotGt], e, 'propagate'),
      ], e, 'propagate');
      // ¬g : naSwap — élément na en QUEUE (a na, b some ⇒ swap ; a some, b na ⇒ tient) ;
      // les deux na OU c na ⇒ flat-avec-slot (ordre d'origine, total).
      const naSwap = this.node({ op: 'select' }, [sA,
        this.node({ op: 'select' }, [sB, slotGt, Z], e, 'propagate'),
        this.node({ op: 'select' }, [sB, ONE, slotGt], e, 'propagate'),
      ], e, 'propagate');
      const swap = this.node({ op: 'select' }, [g, gSwap, naSwap], e, 'propagate');
      const ea = this.node({ op: 'select' }, [swap, E[b2], E[a2]], e, 'propagate');
      const eb = this.node({ op: 'select' }, [swap, E[a2], E[b2]], e, 'propagate');
      const xa = this.node({ op: 'select' }, [swap, S[b2], S[a2]], e, 'propagate');
      const xb = this.node({ op: 'select' }, [swap, S[a2], S[b2]], e, 'propagate');
      E[a2] = ea; E[b2] = eb; S[a2] = xa; S[b2] = xb;
    }
    if (name === 'sortBy') return bundle(E);
    return this.vecTopKMask(e, args, env, E, bundle, truthy, notBundle);
  }

  /** P1-c c.3 (M7) — le réseau CLÉS LEXICOGRAPHIQUES (N ≥ 2, then normalisé) : lanes
   * (k1', na1, k2', na2, …, slot) sous lexSortCarry (le réseau multi-lanes SCELLÉ de
   * groupBy/pivot — prédicat émis de la dernière composante à la première). Par lane :
   * dir −1 ⇒ −clé ; clé na ⇒ +∞ ET drapeau-na=1 en lane secondaire (na APRÈS le +∞ réel
   * de SA lane — le pin du scellé, généralisé par-composante ; le drapeau remplace le
   * slot-décalé, qui ne sait porter qu'UNE lane). Éléments transportés en carry. topK :
   * tri complet + masque (les paires étant toutes distinctes, résultat unique — la
   * sélection partielle reste l'optimisation de la forme 1-clé scellée). */
  private vecSortLexKeys(
    name: 'sortBy' | 'topK', e: { from: number; to: number }, args: Arg[], env: Map<string, number>,
    elems: readonly number[], norm: { keys: Array<DagFnVal | null>; dirs: number[] },
    notBundle: (id: number, what: string) => boolean, bundle: (deps: number[]) => number, truthy: (p: number) => number,
  ): number | null {
    const INF = this.cst(Infinity, e);
    const Z = this.cst(0, e);
    const ONE = this.cst(1, e);
    const L = norm.keys.length;
    const lanes: number[][] = Array.from({ length: 2 * L }, () => []);
    const idxs: number[] = [];
    for (const [r, el] of elems.entries()) {
      for (let c = 0; c < L; c++) {
        const key = norm.keys[c];
        // topK garde le « top » du scellé : les k DERNIERS de l'ordre C ascendant — les
        // dirs se FLIPPENT (le pin D-C3 « mêmes octets que la forme-clé quand c =
        // order.by(id) » : topK(v, by(id), k) ≡ topK(v, (x) -> x, k) = k plus GRANDS) ;
        // le tie-break slot reste ASC (stabilité par l'ordre d'ORIGINE, jamais inversée).
        let kk = key === null ? el : this.applyDagFn(key, [el], args[1], 1, `la clé ${c + 1} de vec.${name} (order.then)`);
        if (kk === null) return null;
        if (!notBundle(kk, `la clé ${c + 1} de tri`)) return null;
        if ((norm.dirs[c] === -1) !== (name === 'topK')) kk = this.node({ op: 'neg' }, [kk], e, 'propagate');
        const isNa = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '!=' }, [kk, kk], e, 'propagate'), ONE], e, 'absorb'); // 1 = na, 0 = réelle (±∞ comprises)
        lanes[2 * c].push(this.node({ op: 'nz' }, [kk, INF], e, 'absorb'));
        lanes[2 * c + 1].push(isNa);
      }
      idxs.push(this.cst(r, e));
    }
    const sorted = this.lexSortCarry(lanes, idxs, [elems.slice()], e);
    const E = sorted.carry[0];
    if (name === 'sortBy') return bundle(E);
    return this.vecTopKMask(e, args, env, E, bundle, truthy, notBundle);
  }

  /** P1-c c.3 — le masque top-k des formes comparateur/multi-clés : garde les k PREMIERS
   * du tri (k const plié ; k runtime = ⌊k⌋ + garde fini, miroir EXACT de la voie clé
   * scellée R5-Z3 — mêmes valeurs const/runtime). k omis = l'ordre entier. */
  private vecTopKMask(
    e: { from: number; to: number }, args: Arg[], env: Map<string, number>, E: readonly number[],
    bundle: (deps: number[]) => number, truthy: (p: number) => number, notBundle: (id: number, what: string) => boolean,
  ): number | null {
    const NA = this.cst(NaN, e);
    const INF = this.cst(Infinity, e);
    let kNode: number | null = null;
    if (args.length >= 3) { kNode = this.expr(args[2].value, env); if (kNode === null) return null; }
    if (kNode !== null && !notBundle(kNode, 'le compteur k')) return null; // R6-Z3/Z6 : même ceinture que la voie clé
    if (kNode === null) return bundle(E.slice()); // k omis = l'ordre entier du comparateur
    const kc = this.constOf(kNode);
    if (kc !== null) {
      const kk = Math.floor(kc);
      if (!Number.isFinite(kc) || kk <= 0) return bundle(E.map(() => NA)); // k ≤ 0 / na ⇒ rien
      const keep = Math.min(kk, E.length);
      return bundle(E.map((el, r) => (r < keep ? el : NA)));
    }
    const kf = this.node({ op: 'math', fn: 'floor' }, [kNode], e, 'propagate'); // R5-Z3 : ⌊k⌋ + fini — miroir de la voie const
    const fin = this.node({ op: 'cmp', o: '<' }, [kf, INF], e, 'propagate');
    const out: number[] = [];
    for (let r = 0; r < E.length; r++) {
      const keep = this.node({ op: 'logic', o: 'and' }, [this.node({ op: 'cmp', o: '<' }, [this.cst(r, e), kf], e, 'propagate'), fin], e, 'propagate');
      out.push(this.node({ op: 'select' }, [truthy(keep), E[r], NA], e, 'propagate'));
    }
    return bundle(out);
  }

  /** D4 : réseau de SÉLECTION top-K (bitonic partial merge — le patron des top-k GPU) :
   * blocs de K = 2^⌈log₂k⌉ triés (Batcher, bourrage (clé, slot) = (+∞, +∞) = « pire », perd
   * tout tie contre un slot réel), puis fusions deux à deux gardant les K MEILLEURS — étape
   * « min croisé » `L_i = min(A_i, B_{K−1−i})` (les K plus petites paires (clé, slot) d'A∪B,
   * et la suite est BITONIQUE — propriété du half-cleaner) suivie d'un tri bitonique de K.
   * Dégénère EXACTEMENT au tri complet quand K ≥ n (un seul bloc, zéro fusion) ⇒ un seul
   * chemin de code à prouver. Rend les `keep` meilleurs, triés STABLE par (clé, slot) —
   * paires distinctes ⇒ ce réseau partiel ≡ le tri complet À L'OCTET, ties compris. */
  private vecTopKNetwork(elems: readonly number[], keys: readonly number[], idxs: readonly number[], keep: number, at: { from: number; to: number }): { elems: number[]; keys: number[]; idxs: number[] } {
    const n = elems.length;
    let K = 1;
    while (K < keep) K *= 2; // puissance de 2 ≥ keep
    if (K >= n) return this.vecSortNetwork(elems, keys, idxs, at); // dégénérescence : tri complet
    const NA = this.cst(NaN, at);
    const INF = this.cst(Infinity, at);
    let chunks: Array<{ elems: number[]; keys: number[]; idxs: number[] }> = [];
    for (let i = 0; i < n; i += K) {
      const e2 = elems.slice(i, i + K), k2 = keys.slice(i, i + K), x2 = idxs.slice(i, i + K);
      while (e2.length < K) { e2.push(NA); k2.push(INF); x2.push(INF); } // bourrage : élément na, (clé, slot) = (+∞, +∞)
      chunks.push(this.vecSortNetwork(e2, k2, x2, at));
    }
    while (chunks.length > 1) {
      const next: Array<{ elems: number[]; keys: number[]; idxs: number[] }> = [];
      for (let i = 0; i < chunks.length; i += 2) {
        if (i + 1 >= chunks.length) { next.push(chunks[i]); continue; }
        next.push(this.mergeKeepK(chunks[i], chunks[i + 1], K, at));
      }
      chunks = next;
    }
    return chunks[0];
  }

  /** D4 : fusion « garder les K meilleurs » de deux blocs TRIÉS croissants (min croisé +
   * tri bitonique). Le min croisé coûte 8 nœuds (prédicat lexicographique 5 + 3 select),
   * contre 11 pour un compare-échange complet — c'est là que la sélection partielle gagne. */
  private mergeKeepK(A: { elems: number[]; keys: number[]; idxs: number[] }, B: { elems: number[]; keys: number[]; idxs: number[] }, K: number, at: { from: number; to: number }): { elems: number[]; keys: number[]; idxs: number[] } {
    const e: number[] = [], k: number[] = [], x: number[] = [];
    for (let i = 0; i < K; i++) {
      const j = K - 1 - i;
      const takeB = this.lexLess(B.keys[j], B.idxs[j], A.keys[i], A.idxs[i], at);
      e.push(this.node({ op: 'select' }, [takeB, B.elems[j], A.elems[i]], at, 'propagate'));
      k.push(this.node({ op: 'select' }, [takeB, B.keys[j], A.keys[i]], at, 'propagate'));
      x.push(this.node({ op: 'select' }, [takeB, B.idxs[j], A.idxs[i]], at, 'propagate'));
    }
    for (const [a, b] of bitonicMergePairs(K)) { // la suite est BITONIQUE : un merge suffit
      const swap = this.lexLess(k[b], x[b], k[a], x[a], at);
      const ea = this.node({ op: 'select' }, [swap, e[b], e[a]], at, 'propagate');
      const eb = this.node({ op: 'select' }, [swap, e[a], e[b]], at, 'propagate');
      const ka = this.node({ op: 'select' }, [swap, k[b], k[a]], at, 'propagate');
      const kb = this.node({ op: 'select' }, [swap, k[a], k[b]], at, 'propagate');
      const xa2 = this.node({ op: 'select' }, [swap, x[b], x[a]], at, 'propagate');
      const xb2 = this.node({ op: 'select' }, [swap, x[a], x[b]], at, 'propagate');
      e[a] = ea; e[b] = eb; k[a] = ka; k[b] = kb; x[a] = xa2; x[b] = xb2;
    }
    return { elems: e, keys: k, idxs: x };
  }

  /** lit un BUNDLE record (op 'record') → {fields, deps}, ou null (pas un record). */
  private recordParts(id: number): { fields: string[]; deps: number[] } | null {
    const o = this.nodes[id]?.o;
    return o && o.op === 'record' ? { fields: (o as { fields: string[] }).fields.slice(), deps: this.nodes[id].deps.slice() } : null;
  }

  /** lit la FORME table d'un bundle (§2.1 : colonnes-bundles + live-bundle + count scalaire),
   * ou null. Miroir abaissement de tableShapeOf (table.ts) — même reconnaissance, côté
   * nœuds. Les éléments rendus sont ÉCHANTILLONNÉS (loi @clock à la déstructuration, revue
   * S1 r2 — systématisée ici S3 : TOUT verbe qui consomme tableParts hérite la loi). */
  private tableParts(id: number, at: { from: number; to: number }): { cols: Array<{ name: string; elems: number[] }>; live: number[]; count: number; n: number } | null {
    const parts = this.recordParts(id);
    if (!parts) return null;
    let live: number[] | null = null;
    let count: number | null = null;
    const cols: Array<{ name: string; elems: number[] }> = [];
    let n = -1;
    for (let i = 0; i < parts.fields.length; i++) {
      const f = parts.fields[i], d = parts.deps[i];
      if (f === TABLE_COUNT) {
        if (this.isBundleNode(d)) return null;
        count = this.sampled(d, at);
        continue;
      }
      const el = this.recordParts(d);
      if (!el) return null;
      if (n === -1) n = el.deps.length; else if (n !== el.deps.length) return null;
      // miroir nœuds de colElAdmissible (table.ts) : un élément BUNDLE (vec de vecs/records)
      // ou DÉCIMAL n'est pas une valeur scalaire runtime — la reconnaissance le refuse comme
      // la création (ceinture vecStd, revue S1 r1) ; les consommateurs aval restent scalaires.
      if (el.deps.some((id) => this.isBundleNode(id) || this.decOf.has(id))) return null;
      const sampled = el.deps.map((d2) => this.sampled(d2, at));
      if (f === TABLE_LIVE) { live = sampled; continue; }
      cols.push({ name: f, elems: sampled });
    }
    return live !== null && count !== null && cols.length >= 1 && n >= 1 ? { cols, live, count, n } : null;
  }

  /** ── pilier CALCUL — verbes-table S1 : toTable / rows / collect (DESIGN-flux-compute
   * §2.5a/§4.1 ; campagne flux-compute-impl). Réalisation A1 : une table = BUNDLE
   * record{colonnes: bundles vec, live: bundle vec<signal>, count: scalaire} sur les ops
   * scalaires EXISTANTS — mêmes octets interpréteur/WASM par construction, CSE/DCE/A13
   * gratuits. La forme est la SSOT table.ts (l'infer lit la même). ── */
  private tableStd(name: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    if (args.length === 0) return this.unsup(e, `${name} attend un récepteur (UFCS : x.${name}(…))`);
    // §3.5 : agg consomme l'ENCHAÎNEMENT DIRECT — le récepteur est pattern-matché à l'AST
    // AVANT tout abaissement (le « groupé » n'est pas une valeur — miroir infer aggVerb).
    if (name === 'agg') return this.aggStd(e, args, env);
    const recv = this.expr(args[0].value, env);
    if (recv === null) return null;

    if (name === 'toTable') {
      // §2.5(a) : chaque champ scalaire → fenêtre CHRONOLOGIQUE (élément 0 = le plus ancien,
      // n−1 = la barre courante) — la sémantique EXACTE de window(x, n) (délais dépliés,
      // interception @clock héritée : toTable sous @ fenêtre des UNITÉS, comme window).
      if (args.length !== 2) return this.unsup(e, 'toTable attend (record, n:lit)');
      // Récepteur : un BUNDLE record (series(), record littéral), OU un kernel-record
      // (macd) / scan-record (stateful) — asRecordBundle matérialise ces derniers via
      // projField (loi sampled() @clock héritée) EN LISANT LES NOMS DU NŒUD (KERNELS[id]
      // .fields / o.fields), JAMAIS l'annotation d'infer : nodeAnn est last-write-wins
      // dans un corps de def multi-instancié (classe R22-Z2 — revue S1 r4 ; le miroir
      // infer↔lowering du contrat récepteur reste : tout record de flux scalaires).
      const bundled = this.asRecordBundle(recv, e);
      if (bundled === null) return null;
      const parts = this.recordParts(bundled);
      if (!parts) return this.unsup(e, 'toTable : récepteur RECORD de flux scalaires exigé (series(id), {c: close, …})');
      const nD = this.expr(args[1].value, env);
      if (nD === null) return null;
      const nv = this.constOf(nD);
      if (nv === null) return this.unsup(args[1], 'n de toTable CONST exigé dans la tranche (fenêtre dépliée au lowering)');
      if (!Number.isInteger(nv) || nv < 1 || nv > this.nMax) {
        this.err('ErrArg', args[1], `n de toTable : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv}`);
        return null;
      }
      const n = nv;
      const colNames: string[] = [];
      const colBundles: number[] = [];
      for (let f = 0; f < parts.fields.length; f++) {
        // sampled() : TOUTE déstructuration de bundle passe par là (loi @clock — ici en
        // direct, ou déjà appliqué par le projField d'asRecordBundle ; idempotent) — un
        // récepteur LIÉ HORS d'un `@` fenêtrerait sinon la série chart BRUTE (repaint,
        // violation I3 ; revue S1 r2).
        const fname = parts.fields[f];
        if (fname === TABLE_LIVE || fname === TABLE_COUNT) return this.unsup(e, `toTable : le champ « ${fname} » est réservé par la forme Table (live/count, §2.1)`);
        const x = this.sampled(parts.deps[f], e);
        if (this.isBundleNode(x)) return this.unsup(e, `toTable : le champ « ${fname} » n'est pas un flux scalaire (bundle) — une colonne v1 fenêtre un scalaire par barre`);
        if (this.decOf.has(x)) return this.unsup(e, `toTable : le champ « ${fname} » est décimal — convertir avec toFloat (A11)`);
        const deps: number[] = [];
        for (let k = 0; k < n; k++) {
          const lag = n - 1 - k;
          deps.push(lag === 0 ? x : this.node({ op: 'delay', n: lag }, [x], e, 'warmup'));
        }
        colNames.push(fname);
        colBundles.push(this.recordNode(deps.map((_, i) => String(i)), deps, e));
      }
      // live[k] = « slot rempli » : bar.i ≥ lag (§2.1 masque de présence). Le cmp est rendu
      // na-PROOF par nz(·, 0) : sous @clock, bar.i se réécrit `cum(gate)−1` = na AVANT la
      // première unité clôturée (clockSrc) et le cmp PROPAGERAIT ⇒ live/count na — or §2.1
      // pin live comme masque 1/0 TOTAL (un slot de warm-up est MORT, pas na ; revue S1 r1).
      // En chart-domaine bar.i n'est jamais na : le nz est un passe-plat de valeur.
      const barI = this.node({ op: 'src', name: 'bar.i' }, [], e, 'source');
      const Z0 = this.cst(0, e);
      const liveDeps: number[] = [];
      for (let k = 0; k < n; k++) {
        const lag = n - 1 - k;
        const filled = this.node({ op: 'cmp', o: '>=' }, [barI, this.cst(lag, e)], e, 'propagate');
        liveDeps.push(this.node({ op: 'nz' }, [filled, Z0], e, 'absorb'));
      }
      const liveB = this.recordNode(liveDeps.map((_, i) => String(i)), liveDeps, e);
      // count = Σ live — left-fold SÉQUENTIEL 0..n−1 (ordre de réduction épinglé, I7 §3.0)
      let count = this.cst(0, e);
      for (const l of liveDeps) count = this.node({ op: 'bin', o: '+' }, [count, l], e, 'propagate');
      return this.recordNode([...colNames, TABLE_LIVE, TABLE_COUNT], [...colBundles, liveB, count], e);
    }

    // ── §3.4 note : argsort / gather — récepteur VEC (jamais une table), AVANT la gate de
    //    forme. argsort = la permutation de l'ordre épinglé (lanes sortLanes + réseau gelé,
    //    slots DÉ-DÉCALÉS en sortie — TOTALE) ; gather(v, idx) ≡ vec.map(idx, (i) -> v[i])
    //    ([Index] : hors-borne/na → na), chaîne de selects par sortie. ──
    if (name === 'argsort' || name === 'gather') {
      const elems = this.vecElems(recv, args[0].value, args[0], name);
      if (elems === null) return null;
      if (elems.some((id) => this.isBundleNode(id))) return this.unsup(e, `${name} : éléments SCALAIRES exigés — un vec de records se projette d'abord (map(v, (r) -> r.champ))`);
      if (elems.some((id) => this.decOf.has(id))) return this.unsup(e, `${name} : éléments décimaux — convertir avec toFloat (A11)`);
      const NAg = this.cst(NaN, e);
      if (name === 'argsort') {
        if (args.length !== 1) return this.unsup(e, 'argsort attend (vec)');
        if (elems.length > VEC_SORT_MAX) return this.unsup(e, `argsort : réseau de tri DÉPLIÉ — vec ≤ ${VEC_SORT_MAX} éléments dans la tranche (reçu ${elems.length})`);
        const lanes = this.sortLanes(elems, false, e);
        const sorted = this.vecSortNetwork(lanes.idxs, lanes.keys, lanes.idxs, e).elems;
        const Nn = this.cst(elems.length, e);
        const out = sorted.map((p) => {
          const ge = this.node({ op: 'cmp', o: '>=' }, [p, Nn], e, 'propagate');
          return this.node({ op: 'select' }, [ge, this.node({ op: 'bin', o: '-' }, [p, Nn], e, 'propagate'), p], e, 'propagate');
        });
        return this.recordNode(out.map((_, i) => String(i)), out, e);
      }
      if (args.length !== 2) return this.unsup(e, 'gather attend (vec, indices)');
      const ix = this.expr(args[1].value, env);
      if (ix === null) return null;
      const idxE = this.vecElems(ix, args[1].value, args[1], 'gather (indices)');
      if (idxE === null) return null;
      if (idxE.some((id) => this.isBundleNode(id) || this.decOf.has(id))) return this.unsup(args[1], 'gather : indices SCALAIRES f64 exigés');
      const out = idxE.map((p) => {
        let acc = NAg;
        for (let s = 0; s < elems.length; s++) {
          acc = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '==' }, [p, this.cst(s, e)], e, 'propagate'), elems[s], acc], e, 'propagate');
        }
        return acc;
      });
      return this.recordNode(out.map((_, i) => String(i)), out, e);
    }

    // ── récepteur TABLE (S1 rows/collect + S3 verbes §3.1-3.3 + S4 §3.4) — tableParts
    //    échantillonne les éléments (loi @clock systématisée) ; ré-assemblée mkTableNode. ──
    const t = this.tableParts(recv, e);
    if (!t) {
      // nom PARTAGÉ avec la stdlib vec : récepteur non-table ⇒ délégation vec (arg0
      // re-loweré PROPRE : CSE dédoublonne, un récepteur déjà valide n'émet rien de neuf)
      if (name === 'where') return this.vecStd('where', e, args, env);
      if (name === 'sortBy') return this.vecStd('sortBy', e, args, env);
      if (name === 'slice') return this.vecStd('slice', e, args, env); // union merge : miroir infer (vec.slice collections × verbe table compute)
      return this.unsup(e, `${name} attend une Table (record de colonnes + live/count, §2.1)`);
    }
    const NA = this.cst(NaN, e);
    const Z0 = this.cst(0, e);
    // Σ live re-compté + assemblage — SSOT extraite (liveCount/tableNode, partagée avec
    // aggStd §3.5) ; mêmes émissions qu'avant l'extraction (S5), octets identiques.
    const countOf = (live: number[]): number => this.liveCount(live, e);
    const mkTableNode = (cols: Array<{ name: string; elems: number[] }>, live: number[], count: number): number =>
      this.tableNode(cols, live, count, e);
    /** nom de colonne en position SOURCE (grounding par RÔLE §3.1 — jamais this.expr). */
    const colName = (a: Arg): string | null => {
      if (a.label !== null || a.value.kind !== 'Ident') { this.unsup(a, `${name} : nom de COLONNE nu attendu (sélecteur [Proj], §3.1)`); return null; }
      return a.value.name;
    };
    const colByName = (nm: string, at: Arg | { from: number; to: number }): { name: string; elems: number[] } | null => {
      const c = t.cols.find((x) => x.name === nm);
      if (!c) { this.unsup(at, `${name} : champ « ${nm} » absent du schéma { ${t.cols.map((x) => x.name).join(', ')} }`); return null; }
      return c;
    };
    /** masque 0/1 TOTAL par slot depuis une expr masque (Col<signal>[n] ou signal broadcast) —
     * un masque na = FAUX (nz, §3.2) ; live reste TOTAL (décision as-built : §2.1 gagne sur
     * l'esquisse vec.mask de §3.2 — les valeurs/T3 sont identiques, le Σ-count exige 0/1). */
    const maskBits = (mx: number): number[] | null => {
      const elems = this.vecBundleElems(mx, e);
      if (elems !== null) {
        if (elems.length !== t.n) { this.unsup(e, `${name} : masque de cap ${elems.length} ≠ cap-ligne ${t.n} (§3.2)`); return null; }
        return elems.map((m) => this.node({ op: 'nz' }, [m, Z0], e, 'absorb'));
      }
      if (this.isBundleNode(mx)) { this.unsup(e, `${name} : masque Col<signal> attendu (bundle non-vec reçu)`); return null; }
      const b = this.node({ op: 'nz' }, [mx, Z0], e, 'absorb');
      return t.live.map(() => b); // broadcast scalaire
    };
    /** applique un masque-bits : colonnes → na hors-masque, live → and, count re-compté. */
    const applyMask = (bits: number[]): number => {
      const cols = t.cols.map((c) => ({
        name: c.name,
        elems: c.elems.map((el, i) => this.node({ op: 'select' }, [bits[i], el, NA], e, 'propagate')),
      }));
      const live = t.live.map((l, i) => this.node({ op: 'logic', o: 'and' }, [l, bits[i]], e, 'propagate'));
      return mkTableNode(cols, live, countOf(live));
    };

    switch (name) {
      case 'collect': {
        if (args.length !== 1) return this.unsup(e, 'collect attend (table)');
        return recv; // §4.1 : identité sous A1 — la valeur EST ses colonnes
      }
      case 'rows': {
        // §4.1 : vec<Row>[N] — chaque champ d'un slot MORT (live==0) se lit na
        // (matérialisation à la frontière de VUE ; jamais un record AoS sur le chemin de calcul)
        if (args.length !== 1) return this.unsup(e, 'rows attend (table)');
        const rowIds: number[] = [];
        for (let i = 0; i < t.n; i++) {
          const deps = t.cols.map((c) => this.node({ op: 'select' }, [t.live[i], c.elems[i], NA], e, 'propagate'));
          rowIds.push(this.recordNode(t.cols.map((c) => c.name), deps, e));
        }
        return this.recordNode(rowIds.map((_, i) => String(i)), rowIds, e);
      }
      case 'select': case 'without': {
        // §3.1 : sous-record / complément — re-câblage de champs, cap et live/count INCHANGÉS
        const names: string[] = [];
        for (const a of args.slice(1)) { const nm = colName(a); if (nm === null) return null; names.push(nm); }
        let cols: Array<{ name: string; elems: number[] }>;
        if (name === 'select') {
          cols = [];
          for (let i = 0; i < names.length; i++) { const c = colByName(names[i], args[i + 1]); if (!c) return null; cols.push(c); }
        } else {
          for (let i = 0; i < names.length; i++) { if (!colByName(names[i], args[i + 1])) return null; }
          cols = t.cols.filter((c) => !names.includes(c.name));
        }
        if (cols.length === 0) return this.unsup(e, `${name} : une table porte ≥ 1 colonne de données (§2.1)`);
        return mkTableNode(cols, t.live, t.count);
      }
      case 'rename': {
        // §3.1 : réétiquetage statique (label = source, valeur = IDENT frais — jamais évaluée)
        const map = new Map<string, string>();
        for (const a of args.slice(1)) {
          if (a.label === null || a.value.kind !== 'Ident') return this.unsup(a, 'rename : forme « ancien: nouveau » (IDENTs nus)');
          if (!colByName(a.label, a)) return null;
          map.set(a.label, a.value.name);
        }
        return mkTableNode(t.cols.map((c) => ({ name: map.get(c.name) ?? c.name, elems: c.elems })), t.live, t.count);
      }
      case 'derive': {
        // §3.1 : record FRAIS {R, c:κ} — Col[N] du même cap, ou scalaire BROADCASTÉ ;
        // les slots MORTS portent na dans la colonne neuve (l'invariant slotmap §2.1
        // « une ligne effacée porte na dans chaque colonne »)
        // deux orthographes (miroir infer, revue S3 r1 m5) : labeled `derive(c: expr)` et
        // positionnelle §2.4 `derive(c, expr)`
        let cn: string | null = null;
        let valueArg: Arg | null = null;
        if (args.length === 2 && args[1].label !== null) { cn = args[1].label; valueArg = args[1]; }
        else if (args.length === 3 && args[1].label === null && args[1].value.kind === 'Ident' && args[2].label === null) { cn = args[1].value.name; valueArg = args[2]; }
        if (cn === null || valueArg === null) return this.unsup(e, 'derive attend (table, colonne: expr) — ou derive(table, colonne, expr)');
        if (cn === TABLE_LIVE || cn === TABLE_COUNT || t.cols.some((c) => c.name === cn)) return this.unsup(valueArg, `derive : étiquette « ${cn} » réservée ou déjà prise (§3.1 — with pour redéfinir)`);
        args = [args[0], { ...valueArg, label: cn }];
        const vx = this.expr(args[1].value, env);
        if (vx === null) return null;
        if (this.decOf.has(vx)) return this.unsup(args[1], 'derive : colonne décimale — convertir avec toFloat (A11)');
        let vals: number[];
        const velems = this.vecBundleElems(vx, e);
        if (velems !== null) {
          if (velems.length !== t.n) return this.unsup(args[1], `derive : colonne de cap ${velems.length} ≠ cap-ligne ${t.n}`);
          if (velems.some((v2) => this.isBundleNode(v2) || this.decOf.has(v2))) return this.unsup(args[1], 'derive : éléments SCALAIRES exigés (bundle/décimal refusé)');
          vals = velems;
        } else if (this.isBundleNode(vx)) {
          return this.unsup(args[1], 'derive : colonne Col<κ>[N] ou scalaire broadcasté attendu (record/variant reçu)');
        } else {
          vals = t.live.map(() => vx); // broadcast (CSE partage le nœud)
        }
        const elems = vals.map((v2, i) => this.node({ op: 'select' }, [t.live[i], v2, NA], e, 'propagate'));
        return mkTableNode([...t.cols, { name: cn, elems }], t.live, t.count);
      }
      case 'where': {
        // §3.2 : MASQUE length-préservant — colonnes → na, live → ∧, count RE-compté
        if (args.length !== 2) return this.unsup(e, 'where attend (table, masque)');
        const mx = this.expr(args[1].value, env);
        if (mx === null) return null;
        const bits = maskBits(mx);
        if (bits === null) return null;
        return applyMask(bits);
      }
      case 'dropNa': {
        // §3.2 : where(is_some(c1) and …) — la brique is_some = nz(x == x, 0) (Kleene)
        const bits: number[] = [];
        const keys: Array<{ name: string; elems: number[] }> = [];
        for (const a of args.slice(1)) { const nm = colName(a); if (nm === null) return null; const c = colByName(nm, a); if (!c) return null; keys.push(c); }
        for (let i = 0; i < t.n; i++) {
          let b: number | null = null;
          for (const k of keys) {
            const someK = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [k.elems[i], k.elems[i]], e, 'propagate'), Z0], e, 'absorb');
            b = b === null ? someK : this.node({ op: 'logic', o: 'and' }, [b, someK], e, 'propagate');
          }
          bits.push(b as number);
        }
        return applyMask(bits);
      }
      case 'distinct': {
        // §3.2 : dedup par MASQUE — survivant CANONIQUE = plus bas rang-de-ligne (j < i),
        // clés na jamais égales (Kleene → faux), tombales ni candidates ni tueuses.
        // O(N²·K) assumé (la classe sonde-linéaire §4.6 — le budget §3.2.7 tranche).
        const keys: Array<{ name: string; elems: number[] }> = [];
        for (const a of args.slice(1)) { const nm = colName(a); if (nm === null) return null; const c = colByName(nm, a); if (!c) return null; keys.push(c); }
        const keep: number[] = [];
        for (let i = 0; i < t.n; i++) {
          let dup: number | null = null;
          for (let j = 0; j < i; j++) {
            let eq: number | null = null;
            for (const k of keys) {
              const kEq = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [k.elems[i], k.elems[j]], e, 'propagate'), Z0], e, 'absorb');
              eq = eq === null ? kEq : this.node({ op: 'logic', o: 'and' }, [eq, kEq], e, 'propagate');
            }
            const kills = this.node({ op: 'logic', o: 'and' }, [t.live[j], eq as number], e, 'propagate');
            dup = dup === null ? kills : this.node({ op: 'logic', o: 'or' }, [dup, kills], e, 'propagate');
          }
          keep.push(dup === null ? this.cst(1, e) : this.notOne(dup, e));
        }
        return applyMask(keep);
      }
      case 'take': case 'limit': case 'dropFirst': case 'slice': {
        // §3.3 : re-câblage de SLOTS (gratuit sous A1) + count RE-compté sur le masque pris
        const k1 = this.constOf(this.expr(args[1].value, env) ?? -1);
        const k2 = name === 'slice' ? this.constOf(this.expr(args[2].value, env) ?? -1) : null;
        if (k1 === null || (name === 'slice' && k2 === null)) return this.unsup(e, `${name} : bornes const-foldées exigées (§3.3)`);
        const [from, len] = name === 'take' || name === 'limit' ? [0, Math.min(t.n, k1)]
          : name === 'dropFirst' ? [k1, t.n - k1]
            : [k1, k2 as number];
        if (from < 0 || len < 1 || from + len > t.n) return this.unsup(e, `${name} : bornes hors cap (${from}+${len} vs ${t.n}, §3.3 strict)`);
        const cols = t.cols.map((c) => ({ name: c.name, elems: c.elems.slice(from, from + len) }));
        const live = t.live.slice(from, from + len);
        return mkTableNode(cols, live, countOf(live));
      }
      case 'sortBy': case 'top': {
        // §3.4 : UN argsort (lanes sortLanes + réseau ÉPINGLÉ — plein pour sortBy, sélection
        // partielle pour top), puis le GATHER des lignes ENTIÈRES par la permutation
        // DÉ-DÉCALÉE (une clé na porte le slot r+n : ses VALEURS et son live voyagent, seule
        // sa POSITION coule en queue — §3.4 blotter ; les tombales ont des clés na par
        // construction). Les prédicats (orig == s) sont PARTAGÉS par toutes les colonnes +
        // live (CSE) — « UN argsort, m gathers » (§3.4).
        const isTop = name === 'top';
        if (isTop ? args.length !== 3 : (args.length !== 2 && args.length !== 3)) {
          return this.unsup(e, isTop ? 'top attend (table, k:lit, (r) -> clé)' : 'sortBy attend (table, (r) -> clé[, dir])');
        }
        if (t.n > VEC_SORT_MAX) return this.unsup(e, `${name} : réseau de tri DÉPLIÉ — table ≤ ${VEC_SORT_MAX} lignes dans la tranche (reçu ${t.n})`);
        const keyArg = isTop ? args[2] : args[1];
        const lam = this.lambdaOf(keyArg, 1, name, env);
        if (lam === null) return null;
        const rawKeys: number[] = [];
        for (let i = 0; i < t.n; i++) {
          // Row = record-de-schéma du slot i — les projections [Proj] se résolvent AU
          // LOWERING (recordParts) : aucun AoS runtime si le corps ne fait que projeter
          const kk = lam.apply([this.recordNode(t.cols.map((c) => c.name), t.cols.map((c) => c.elems[i]), e)], keyArg);
          if (kk === null) return null;
          if (this.isBundleNode(kk)) return this.unsup(keyArg, `${name} : la clé de tri doit être SCALAIRE (bundle reçu) — projeter un champ`);
          if (this.decOf.has(kk)) return this.unsup(keyArg, `${name} : clé de tri décimale — convertir avec toFloat (A11)`);
          rawKeys.push(kk);
        }
        let kOut = t.n;
        if (isTop) {
          const kc = this.constOf(this.expr(args[1].value, env) ?? -1);
          if (kc === null) return this.unsup(args[1], 'top : k const-foldé exigé (k:lit, §3.4)');
          if (!Number.isInteger(kc) || kc < 1) return this.unsup(args[1], `top : entier k ≥ 1 exigé — reçu ${kc}`);
          if (kc > this.nMax) { // [R28] ceinture jumelle toTable/pivot-maxRows [R27] : l'infer borne contre SA cible, le dag re-borne contre la SIENNE (cross-target : k=10001 compilait à 65 nœuds — les elems[] grossissent SANS nœuds, le budget ne voit rien sous DCE)
            this.err('ErrArg', args[1], `k de top : entier 0 < k ≤ ${this.nMax} exigé — reçu ${kc}`);
            return null;
          }
          kOut = kc;
        }
        let desc = isTop; // top = les k plus GRANDES clés (décroissant stable)
        if (name === 'sortBy' && args.length === 3) {
          const d = this.constOf(this.expr(args[2].value, env) ?? -1);
          if (d !== 1 && d !== -1) return this.unsup(args[2], 'sortBy : dir = littéral 1 (croissant) ou -1 (décroissant)');
          desc = d === -1;
        }
        const lanes = this.sortLanes(rawKeys, desc, e);
        const keep = Math.min(kOut, t.n);
        const sortedIdx = isTop
          ? this.vecTopKNetwork(lanes.idxs, lanes.keys, lanes.idxs, keep, e).elems.slice(0, keep)
          : this.vecSortNetwork(lanes.idxs, lanes.keys, lanes.idxs, e).elems;
        const Nn = this.cst(t.n, e);
        const outCols = t.cols.map((c) => ({ name: c.name, elems: [] as number[] }));
        const outLive: number[] = [];
        for (const pIdx of sortedIdx) {
          const ge = this.node({ op: 'cmp', o: '>=' }, [pIdx, Nn], e, 'propagate');
          const orig = this.node({ op: 'select' }, [ge, this.node({ op: 'bin', o: '-' }, [pIdx, Nn], e, 'propagate'), pIdx], e, 'propagate');
          const preds = t.live.map((_, s) => this.node({ op: 'cmp', o: '==' }, [orig, this.cst(s, e)], e, 'propagate'));
          for (let ci = 0; ci < t.cols.length; ci++) {
            let acc: number = NA;
            for (let s = 0; s < t.n; s++) acc = this.node({ op: 'select' }, [preds[s], t.cols[ci].elems[s], acc], e, 'propagate');
            outCols[ci].elems.push(acc);
          }
          // live gathered : défaut 0 (jamais na — §2.1 masque TOTAL) ; le padding bitonique
          // de vecTopKNetwork porte (clé,slot)=(+∞,+∞) ⇒ orig hors [0,n) ⇒ tombale 0 ✓
          let lv: number = Z0;
          for (let s = 0; s < t.n; s++) lv = this.node({ op: 'select' }, [preds[s], t.live[s], lv], e, 'propagate');
          outLive.push(lv);
        }
        // top : vivants < k ⇒ REMPLISSAGE PAR TOMBALES (§3.4 — colonnes na, live 0)
        for (let p = sortedIdx.length; p < kOut; p++) {
          outCols.forEach((c) => c.elems.push(NA));
          outLive.push(Z0);
        }
        return mkTableNode(outCols, outLive, countOf(outLive));
      }
      case 'rankBy': {
        // §3.4 : rang MOYEN 1-basé (politique d'égalité moyenne, stat.rank) — pairwise
        // O(N²) assumé (classe sonde-linéaire §4.6, le budget §3.2.7 tranche) ; clé na →
        // rang na ; une clé na ne compte dans le rang de personne (Kleene → 0).
        if (args.length !== 2) return this.unsup(e, 'rankBy attend (table, (r) -> clé)');
        const lam = this.lambdaOf(args[1], 1, 'rankBy', env);
        if (lam === null) return null;
        const rawKeys: number[] = [];
        for (let i = 0; i < t.n; i++) {
          const kk = lam.apply([this.recordNode(t.cols.map((c) => c.name), t.cols.map((c) => c.elems[i]), e)], args[1]);
          if (kk === null) return null;
          if (this.isBundleNode(kk)) return this.unsup(args[1], 'rankBy : la clé doit être SCALAIRE (bundle reçu) — projeter un champ');
          if (this.decOf.has(kk)) return this.unsup(args[1], 'rankBy : clé décimale — convertir avec toFloat (A11)');
          rawKeys.push(kk);
        }
        const TWO = this.cst(2, e);
        const ONE = this.cst(1, e);
        const out: number[] = [];
        for (let i = 0; i < t.n; i++) {
          let less: number = Z0;
          let eq: number = Z0;
          for (let j = 0; j < t.n; j++) {
            less = this.node({ op: 'bin', o: '+' }, [less, this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '<' }, [rawKeys[j], rawKeys[i]], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
            eq = this.node({ op: 'bin', o: '+' }, [eq, this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [rawKeys[j], rawKeys[i]], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
          }
          // rang = less + (eq + 1)/2 — eq INCLUT i (clé réelle) : distinct → less+1 ; k-ex-æquo
          // après L → chacun L + (k+1)/2 = la moyenne des rangs L+1..L+k ✓
          const rank = this.node({ op: 'bin', o: '+' }, [less, this.node({ op: 'bin', o: '/' }, [this.node({ op: 'bin', o: '+' }, [eq, ONE], e, 'propagate'), TWO], e, 'propagate')], e, 'propagate');
          // clé na → na (select à cond na PROPAGE)
          out.push(this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '==' }, [rawKeys[i], rawKeys[i]], e, 'propagate'), rank, NA], e, 'propagate'));
        }
        return this.recordNode(out.map((_, i) => String(i)), out, e);
      }
      // ── §3.6 jointures + §3.7 set-ops/melt/cast (S6) ──
      case 'asofJoin': case 'floorJoin': case 'windowJoin': case 'join': case 'cross':
      case 'concat': case 'union': case 'intersect': case 'except': {
        // table DROITE (positionnelle args[1])
        if (args.length < 2 || args[1].label !== null) return this.unsup(e, `${name} attend une table DROITE positionnelle (§3.6/3.7)`);
        const rx = this.expr(args[1].value, env);
        if (rx === null) return null;
        const t2 = this.tableParts(rx, e);
        if (!t2) return this.unsup(args[1], `${name} : la table DROITE est un record de colonnes + live/count (§2.1)`);
        const rest = args.slice(2);
        const lab = (nm: string): Arg | undefined => rest.find((a) => a.label === nm);
        const bit = (x: number): number => this.node({ op: 'nz' }, [x, Z0], e, 'absorb');
        const and2 = (a: number, b: number): number => this.node({ op: 'logic', o: 'and' }, [a, b], e, 'propagate');
        const or2 = (a: number, b: number): number => this.node({ op: 'logic', o: 'or' }, [a, b], e, 'propagate');
        const not1 = (x: number): number => this.node({ op: 'not' }, [x], e, 'propagate');
        const cmp2 = (o: '<' | '<=' | '>' | '>=' | '==' | '!=', a: number, b: number): number => this.node({ op: 'cmp', o }, [a, b], e, 'propagate');
        const sel3 = (c: number, a: number, b: number): number => this.node({ op: 'select' }, [c, a, b], e, 'propagate');
        const bin2 = (o: '+' | '-', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
        const keyCols = (): { kl: number[]; kr: number[]; nm: string } | null => {
          const ka = lab('key');
          if (!ka || ka.value.kind !== 'Ident') { this.unsup(e, `${name} : key: colonne exigée (ident nu, §3.6)`); return null; }
          const nm = ka.value.name;
          const cl = t.cols.find((c) => c.name === nm);
          const cr = t2.cols.find((c) => c.name === nm);
          if (!cl || !cr) { this.unsup(ka, `${name} : clé « ${nm} » absente d'un des schémas`); return null; }
          return { kl: cl.elems, kr: cr.elems, nm };
        };

        if (name === 'asofJoin' || name === 'floorJoin') {
          // §3.6(a) : tri du côté droit (lanes gatées live∧réel) puis, par ligne gauche,
          // chaîne ASCENDANTE écrasante sur cond = ok ∧ (clé_droite ≤ clé_gauche) — la
          // dernière qualifiante = LA plus grande clé ≤, dernier ex æquo (pick canonique
          // kdb+ aj, résolu par la stabilité (clé, slot) du réseau épinglé, §3.6a).
          if (t2.n > VEC_SORT_MAX) return this.unsup(e, `${name} : réseau de tri DÉPLIÉ — table droite ≤ ${VEC_SORT_MAX} lignes (reçu ${t2.n})`);
          const K = keyCols();
          if (!K) return null;
          const takeA = lab('take');
          if (!takeA) return this.unsup(e, `${name} : take: manquant`);
          const names: string[] = takeA.value.kind === 'Ident' ? [takeA.value.name]
            : takeA.value.kind === 'List' ? takeA.value.items.map((it) => (it.kind === 'Ident' ? it.name : '')) : [];
          if (names.length === 0 || names.includes('')) return this.unsup(takeA, `${name} : take = noms de colonne nus`);
          const taken: Array<{ name: string; elems: number[] }> = [];
          for (const nm of names) {
            const c = t2.cols.find((x) => x.name === nm);
            if (!c) return this.unsup(takeA, `${name} : champ « ${nm} » absent du schéma DROIT`);
            taken.push(c);
          }
          const carryA = lab('carry');
          if (carryA && !(carryA.value.kind === 'Ident' && carryA.value.name === 'KeepLast')) return this.unsup(carryA, `${name} : carry = KeepLast (v1)`);
          if (K.kr.some((id) => this.decOf.has(id)) || K.kl.some((id) => this.decOf.has(id))) return this.unsup(e, `${name} : clé décimale — toFloat (A11)`);
          // lanes droites gatées + tri (carry : ok + colonnes prises)
          const INF = this.cst(Infinity, e);
          const oks: number[] = [];
          const idxs: number[] = [];
          const lane: number[] = [];
          for (let r = 0; r < t2.n; r++) {
            const ok = and2(bit(t2.live[r]), bit(cmp2('==', K.kr[r], K.kr[r])));
            oks.push(ok);
            idxs.push(sel3(ok, this.cst(r, e), this.cst(r + t2.n, e)));
            lane.push(this.node({ op: 'nz' }, [K.kr[r], INF], e, 'absorb'));
          }
          const sorted = this.lexSortCarry([lane], idxs, [oks, ...taken.map((c) => c.elems)], e);
          const laneS = sorted.keyLanes[0];
          const okS = sorted.carry[0];
          const takenS = taken.map((_, i) => sorted.carry[i + 1]);
          const outCols: Array<{ name: string; elems: number[] }> = t.cols.map((c) => ({ name: c.name, elems: c.elems }));
          const picked: Array<{ name: string; elems: number[] }> = taken.map((c) => ({ name: c.name, elems: [] }));
          for (let i = 0; i < t.n; i++) {
            const conds: number[] = [];
            for (let p = 0; p < t2.n; p++) conds.push(and2(okS[p], bit(cmp2('<=', laneS[p], K.kl[i]))));
            for (let c = 0; c < taken.length; c++) {
              let acc: number = NA;
              for (let p = 0; p < t2.n; p++) acc = sel3(conds[p], takenS[c][p], acc);
              picked[c].elems.push(acc);
            }
          }
          return mkTableNode([...outCols, ...picked], t.live, countOf(t.live));
        }

        if (name === 'windowJoin') {
          // §3.6(b) : par ligne gauche, membres droits dans [clé+lo, clé+hi] (ok = live∧réel),
          // RETENUE = les maxInWindow de plus BAS rang-de-ligne-droite (préfixe, T4 Truncate),
          // puis les réducteurs de l'ensemble clos sur le masque retenu (emitReducer).
          const K = keyCols();
          if (!K) return null;
          const loA = lab('lo'); const hiA = lab('hi'); const mA = lab('maxInWindow'); const aggA = lab('agg');
          if (!loA || !hiA || !mA || !aggA) return this.unsup(e, 'windowJoin : key/lo/hi/agg/maxInWindow requis (§3.6b)');
          const lo = this.constOf(this.expr(loA.value, env) ?? -1);
          const hi = this.constOf(this.expr(hiA.value, env) ?? -1);
          if (lo === null || hi === null || !Number.isFinite(lo) || !Number.isFinite(hi)) return this.unsup(loA, 'windowJoin : lo/hi const-foldés finis exigés (:lit)');
          if (hi > 0) { this.err('ErrCausal', hiA, `windowJoin : hi = ${hi} > 0 lit le FUTUR (§3.6b)`); return null; }
          if (lo > hi) return this.unsup(loA, `windowJoin : lo > hi — fenêtre vide par construction`);
          const M = this.constOf(this.expr(mA.value, env) ?? -1);
          if (M === null || !Number.isInteger(M) || M < 1) return this.unsup(mA, 'windowJoin : maxInWindow = entier ≥ 1 const-foldé');
          if (M > VEC_SORT_MAX) return this.unsup(mA, `windowJoin : maxInWindow ≤ ${VEC_SORT_MAX} (réseau d'ordre déplié — reçu ${M})`);
          const parsed = this.dagAggBody('windowJoin', aggA, t2.cols.map((c) => c.name), env, 'window', M, e);
          if (parsed === null) return null;
          if (K.kr.some((id) => this.decOf.has(id)) || K.kl.some((id) => this.decOf.has(id))) return this.unsup(e, 'windowJoin : clé décimale — toFloat (A11)');
          const oks = t2.live.map((lv, r) => and2(bit(lv), bit(cmp2('==', K.kr[r], K.kr[r]))));
          const loC = this.cst(lo, e); const hiC = this.cst(hi, e); const Mc = this.cst(M, e);
          const outCols: Array<{ name: string; elems: number[] }> = t.cols.map((c) => ({ name: c.name, elems: c.elems }));
          const aggCols: Array<{ name: string; elems: number[] }> = parsed.specs.map((s) => ({ name: s.out, elems: [] }));
          for (let i = 0; i < t.n; i++) {
            const loB = bin2('+', K.kl[i], loC);
            const hiB = bin2('+', K.kl[i], hiC);
            const retained: number[] = [];
            let pref: number = Z0;
            for (let r = 0; r < t2.n; r++) {
              const memb = and2(oks[r], and2(bit(cmp2('>=', K.kr[r], loB)), bit(cmp2('<=', K.kr[r], hiB))));
              pref = this.node({ op: 'bin', o: '+' }, [pref, memb], e, 'propagate');
              retained.push(and2(memb, bit(cmp2('<=', pref, Mc))));
            }
            const liveBit = bit(t.live[i]);
            for (let s = 0; s < parsed.specs.length; s++) {
              const out = this.emitReducer(parsed.specs[s], retained, (nm) => (t2.cols.find((c) => c.name === nm) as { elems: number[] }).elems, env, e);
              if (out === null) return null;
              aggCols[s].elems.push(sel3(liveBit, out, NA)); // ligne gauche morte ⇒ na partout
            }
          }
          return mkTableNode([...outCols, ...aggCols], t.live, countOf(t.live));
        }

        if (name === 'join' || name === 'cross') {
          // §3.6(c) : equi = préfixe de matches par ligne gauche, F premiers rangs droits
          // (T4 Truncate canonique) ; suffixe Right|Outer = droites non-matchées, par rang ;
          // la clé DROITE n'est pas dupliquée (USING) — suffixe : la clé porte la valeur droite.
          let jk = 'Inner';
          let F = 1;
          let K: { kl: number[]; kr: number[]; nm: string } | null = null;
          if (name === 'join') {
            K = keyCols();
            if (!K) return null;
            const fA = lab('maxFanout');
            if (!fA) return this.unsup(e, 'join : maxFanout: F:lit requis (§3.6c, Q3)');
            const fv = this.constOf(this.expr(fA.value, env) ?? -1);
            if (fv === null || !Number.isInteger(fv) || fv < 1) return this.unsup(fA, 'join : maxFanout = entier ≥ 1 const-foldé');
            F = fv;
            const kA = lab('kind');
            if (kA) {
              if (!(kA.value.kind === 'Ident' && ['Inner', 'Left', 'Right', 'Outer'].includes(kA.value.name))) return this.unsup(kA, 'join : kind = Inner | Left | Right | Outer');
              jk = kA.value.name;
            }
            if (K.kr.some((id) => this.decOf.has(id)) || K.kl.some((id) => this.decOf.has(id))) return this.unsup(e, 'join : clé décimale — toFloat (A11)');
          }
          const rCols = t2.cols.filter((c) => !K || c.name !== K.nm);
          const outCols: Array<{ name: string; elems: number[] }> = [
            ...t.cols.map((c) => ({ name: c.name, elems: [] as number[] })),
            ...rCols.map((c) => ({ name: c.name, elems: [] as number[] })),
          ];
          const liveOut: number[] = [];
          if (name === 'cross') {
            for (let i = 0; i < t.n; i++) {
              for (let r = 0; r < t2.n; r++) {
                // décision as-built (§2) : une paire n'existe que si les DEUX lignes existent
                const lv = and2(bit(t.live[i]), bit(t2.live[r]));
                liveOut.push(lv);
                t.cols.forEach((c, ci) => outCols[ci].elems.push(sel3(lv, c.elems[i], NA)));
                rCols.forEach((c, ci) => outCols[t.cols.length + ci].elems.push(sel3(lv, c.elems[r], NA)));
              }
            }
            return mkTableNode(outCols, liveOut, countOf(liveOut));
          }
          const Kk = K as { kl: number[]; kr: number[]; nm: string };
          const matchable = t2.live.map((lv, r) => and2(bit(lv), bit(cmp2('==', Kk.kr[r], Kk.kr[r]))));
          const keyIdx = t.cols.findIndex((c) => c.name === Kk.nm);
          for (let i = 0; i < t.n; i++) {
            const eqs: number[] = [];
            const prefs: number[] = [];
            let pref: number = Z0;
            for (let r = 0; r < t2.n; r++) {
              const eq = and2(matchable[r], bit(cmp2('==', Kk.kl[i], Kk.kr[r])));
              eqs.push(eq);
              pref = this.node({ op: 'bin', o: '+' }, [pref, eq], e, 'propagate');
              prefs.push(pref);
            }
            const liveL = bit(t.live[i]);
            for (let f = 0; f < F; f++) {
              const fC = this.cst(f + 1, e);
              const hasF = bit(cmp2('>=', prefs[t2.n - 1], fC));
              const lv = name === 'join' && (jk === 'Left' || jk === 'Outer') && f === 0 ? liveL : and2(liveL, hasF);
              liveOut.push(lv);
              t.cols.forEach((c, ci) => outCols[ci].elems.push(sel3(lv, c.elems[i], NA)));
              rCols.forEach((c, ci) => {
                let acc: number = NA;
                for (let r = 0; r < t2.n; r++) acc = sel3(and2(eqs[r], bit(cmp2('==', prefs[r], fC))), c.elems[r], acc);
                outCols[t.cols.length + ci].elems.push(sel3(lv, acc, NA));
              });
            }
          }
          if (jk === 'Right' || jk === 'Outer') {
            // suffixe des droites NON-matchées (aucune gauche VIVANTE de clé égale — la
            // troncature F ne « dé-matche » pas), ordonné par rang de ligne droite (I7)
            for (let r = 0; r < t2.n; r++) {
              let matched: number = Z0;
              for (let i = 0; i < t.n; i++) matched = or2(matched, and2(bit(t.live[i]), bit(cmp2('==', Kk.kl[i], Kk.kr[r]))));
              const lv = and2(bit(t2.live[r]), not1(matched));
              liveOut.push(lv);
              t.cols.forEach((c, ci) => outCols[ci].elems.push(ci === keyIdx ? sel3(lv, Kk.kr[r], NA) : NA));
              rCols.forEach((c, ci) => outCols[t.cols.length + ci].elems.push(sel3(lv, c.elems[r], NA)));
            }
          }
          return mkTableNode(outCols, liveOut, countOf(liveOut));
        }

        // ── §3.7 set-ops (mêmes ensembles de colonnes — l'infer l'a gaté) ──
        if (name === 'concat' || name === 'union') {
          const cols = t.cols.map((c) => {
            const cb = t2.cols.find((x) => x.name === c.name);
            if (!cb) return null;
            return { name: c.name, elems: [...c.elems, ...cb.elems] };
          });
          if (cols.some((c) => c === null)) return this.unsup(args[1], `${name} : mêmes ensembles de colonnes exigés (§3.7)`);
          const live = [...t.live, ...t2.live];
          if (name === 'concat') return mkTableNode(cols as Array<{ name: string; elems: number[] }>, live, countOf(live));
          // union = concat + dedup LIGNE ENTIÈRE par masque (survivant = plus bas rang de
          // l'empilement ; une ligne à valeur na n'égale jamais — Kleene, comme distinct §3.2)
          const C = cols as Array<{ name: string; elems: number[] }>;
          const nAll = live.length;
          const bits: number[] = [];
          for (let j = 0; j < nAll; j++) {
            let dup: number = Z0;
            for (let i = 0; i < j; i++) {
              let eq: number = this.cst(1, e);
              for (const c of C) eq = and2(eq, bit(cmp2('==', c.elems[i], c.elems[j])));
              dup = or2(dup, eq);
            }
            bits.push(not1(dup));
          }
          const cols2 = C.map((c) => ({ name: c.name, elems: c.elems.map((el, j) => sel3(bits[j], el, NA)) }));
          const live2 = live.map((l, j) => and2(l, bits[j]));
          return mkTableNode(cols2, live2, countOf(live2));
        }
        if (name === 'intersect' || name === 'except') {
          // §3.7 : masquer a par la présence de sa LIGNE ENTIÈRE dans b (les lignes mortes
          // portent na ⇒ jamais égales — Kleene ; cap Na, T2)
          const bits: number[] = [];
          for (let i = 0; i < t.n; i++) {
            let present: number = Z0;
            for (let j = 0; j < t2.n; j++) {
              let eq: number = this.cst(1, e);
              for (const c of t.cols) {
                const cb = t2.cols.find((x) => x.name === c.name);
                if (!cb) return this.unsup(args[1], `${name} : mêmes ensembles de colonnes exigés (§3.7)`);
                eq = and2(eq, bit(cmp2('==', c.elems[i], cb.elems[j])));
              }
              present = or2(present, eq);
            }
            bits.push(name === 'intersect' ? present : not1(present));
          }
          const cols2 = t.cols.map((c) => ({ name: c.name, elems: c.elems.map((el, i) => sel3(bits[i], el, NA)) }));
          const live2 = t.live.map((l, i) => and2(l, bits[i]));
          return mkTableNode(cols2, live2, countOf(live2));
        }
        return this.unsup(e, `verbe-table inconnu « ${name} »`);
      }
      case 'unpivot': {
        // §3.7 melt : K blocs empilés (bloc-major, ordre de déclaration) — nameCol = INDEX
        // num v1 (pas de dataflow string, décision §2) masqué par live ; value = colonnes
        // melted empilées ; cap N×K, count re-compté.
        if (args.length !== 4) return this.unsup(e, 'unpivot attend (table, [c1, …], nameCol, valueCol)');
        const lst = args[1].value;
        if (lst.kind !== 'List' || lst.items.some((it) => it.kind !== 'Ident') || lst.items.length === 0) return this.unsup(args[1], 'unpivot : [c1, …] = liste de noms nus');
        const melted: Array<{ name: string; elems: number[] }> = [];
        for (const it of lst.items) {
          const c = t.cols.find((x) => x.name === (it as Extract<Expr, { kind: 'Ident' }>).name);
          if (!c) return this.unsup(args[1], `unpivot : champ absent du schéma`);
          melted.push(c);
        }
        if (args[2].value.kind !== 'Ident' || args[3].value.kind !== 'Ident') return this.unsup(e, 'unpivot : nameCol/valueCol = idents nus');
        const nameCol = args[2].value.name;
        const valueCol = args[3].value.name;
        const ids = t.cols.filter((c) => !melted.some((m) => m.name === c.name));
        const outCols: Array<{ name: string; elems: number[] }> = [
          ...ids.map((c) => ({ name: c.name, elems: [] as number[] })),
          { name: nameCol, elems: [] },
          { name: valueCol, elems: [] },
        ];
        const live: number[] = [];
        const Z = this.cst(0, e);
        for (let k = 0; k < melted.length; k++) {
          const kC = this.cst(k, e);
          for (let i = 0; i < t.n; i++) {
            const lb = this.node({ op: 'nz' }, [t.live[i], Z], e, 'absorb');
            live.push(t.live[i]);
            ids.forEach((c, ci) => outCols[ci].elems.push(c.elems[i]));
            outCols[ids.length].elems.push(this.node({ op: 'select' }, [lb, kC, NA], e, 'propagate'));
            outCols[ids.length + 1].elems.push(melted[k].elems[i]);
          }
        }
        return mkTableNode(outCols, live, countOf(live));
      }
      case 'pivot': {
        // §3.7 cast : LA réalisation groupBy §3.5 sur les colonnes ID (pin canonique de
        // débordement hérité — R plus petites clés) × C colonnes déclarées {nom: lit} ;
        // cellule = réducteur mono-valeur gaté par (membre ∧ keyCol == lit) — hors-liste
        // dropé (T4 Truncate) ; jamais un narrow de tag depuis la clé.
        const rest = args.slice(1);
        const lab = (nm: string): Arg | undefined => rest.find((a) => a.label === nm);
        const keyA = lab('key'); const valA = lab('value'); const colsA = lab('columns'); const aggA = lab('agg'); const rA = lab('maxRows');
        if (!keyA || !valA || !colsA || !aggA || !rA) return this.unsup(e, 'pivot : key/value/columns/agg/maxRows requis (§3.7)');
        if (keyA.value.kind !== 'Ident' || valA.value.kind !== 'Ident') return this.unsup(e, 'pivot : key/value = noms de colonne nus');
        const keyC = t.cols.find((c) => c.name === (keyA.value as Extract<Expr, { kind: 'Ident' }>).name);
        const valC = t.cols.find((c) => c.name === (valA.value as Extract<Expr, { kind: 'Ident' }>).name);
        if (!keyC || !valC) return this.unsup(e, 'pivot : key/value absents du schéma');
        if (colsA.value.kind !== 'Record' || colsA.value.fields.length === 0) return this.unsup(colsA, 'pivot : columns = record littéral {nom: lit, …}');
        const declared: Array<{ name: string; v: number }> = [];
        for (const cf of colsA.value.fields) {
          const cv = this.constOf(this.expr(cf.value, env) ?? -1);
          if (cv === null) return this.unsup(cf, `pivot : valeur-match de « ${cf.name} » const-foldée exigée`);
          declared.push({ name: cf.name, v: cv });
        }
        const R = this.constOf(this.expr(rA.value, env) ?? -1);
        if (R === null || !Number.isInteger(R) || R < 1) return this.unsup(rA, 'pivot : maxRows = entier ≥ 1 const-foldé');
        if (R > this.nMax) { // [R27] ceinture jumelle de toTable (4198) : l'infer borne déjà, le dag re-borne PAR CIBLE (nMax navigateur < serveur — un appelant cross-target ou qui ignore les diagnostics compilait 8× la capacité cible)
          this.err('ErrArg', rA, `maxRows de pivot : entier 0 < n ≤ ${this.nMax} exigé — reçu ${R}`);
          return null;
        }
        const mono = this.dagMonoAggSpec('pivot', aggA, env, PIVOT_REDUCERS);
        if (!mono) return null;
        const redName = mono.red;
        const spec: AggRedSpec = { out: '·', red: redName, col: valC.name, col2: null, q: mono.q, M: 0, seed: null, step: null, at: aggA };
        if (redName === 'median' || redName === 'quantile') {
          const mA = lab('maxPerGroup');
          const mv = mA ? this.constOf(this.expr(mA.value, env) ?? -1) : null;
          if (mv === null || !Number.isInteger(mv) || mv < 1) return this.unsup(e, 'pivot : agrégat d\'ordre — maxPerGroup: M:lit exigé (Q5)');
          if (mv > VEC_SORT_MAX) return this.unsup(mA as Arg, `pivot : maxPerGroup ≤ ${VEC_SORT_MAX}`);
          spec.M = mv;
        }
        if (t.n > VEC_SORT_MAX) return this.unsup(e, `pivot : réseau de tri DÉPLIÉ — table ≤ ${VEC_SORT_MAX} lignes (reçu ${t.n})`);
        // groupement par les colonnes ID (composite §3.5) — lanes gatées live ∧ réel
        const ids = t.cols.filter((c) => c.name !== keyC.name && c.name !== valC.name);
        const INF = this.cst(Infinity, e);
        const oks: number[] = [];
        const idxs: number[] = [];
        const lanes: number[][] = ids.map(() => []);
        for (let r = 0; r < t.n; r++) {
          let ok = this.node({ op: 'nz' }, [t.live[r], Z0], e, 'absorb');
          for (const c of ids) ok = this.node({ op: 'logic', o: 'and' }, [ok, this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [c.elems[r], c.elems[r]], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
          oks.push(ok);
          idxs.push(this.node({ op: 'select' }, [ok, this.cst(r, e), this.cst(r + t.n, e)], e, 'propagate'));
          ids.forEach((c, ci) => lanes[ci].push(this.node({ op: 'nz' }, [c.elems[r], INF], e, 'absorb')));
        }
        const sorted = this.lexSortCarry(lanes, idxs, [oks, keyC.elems, valC.elems], e);
        const sOk = sorted.carry[0];
        const keyS = sorted.carry[1];
        const valS = sorted.carry[2];
        const newRun: number[] = [];
        for (let p = 0; p < t.n; p++) {
          if (p === 0) { newRun.push(sOk[0]); continue; }
          let neq: number = Z0;
          for (const lane of sorted.keyLanes) neq = this.node({ op: 'logic', o: 'or' }, [neq, this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '!=' }, [lane[p], lane[p - 1]], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
          newRun.push(this.node({ op: 'logic', o: 'and' }, [sOk[p], neq], e, 'propagate'));
        }
        const prefix: number[] = [];
        {
          let acc: number = Z0;
          for (let p = 0; p < t.n; p++) { acc = this.node({ op: 'bin', o: '+' }, [acc, newRun[p]], e, 'propagate'); prefix.push(acc); }
        }
        const totalRuns = prefix[t.n - 1];
        const liveOut: number[] = [];
        const outCols: Array<{ name: string; elems: number[] }> = [
          ...ids.map((c) => ({ name: c.name, elems: [] as number[] })),
          ...declared.map((d) => ({ name: d.name, elems: [] as number[] })),
        ];
        for (let g = 0; g < R; g++) {
          const lo = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '>' }, [totalRuns, this.cst(g, e)], e, 'propagate'), Z0], e, 'absorb');
          liveOut.push(lo);
          const gp1 = this.cst(g + 1, e);
          const member = prefix.map((pf, p) => this.node({ op: 'logic', o: 'and' }, [sOk[p], this.node({ op: 'cmp', o: '==' }, [pf, gp1], e, 'propagate')], e, 'propagate'));
          ids.forEach((c, ci) => {
            let acc: number = NA;
            for (let p = t.n - 1; p >= 0; p--) acc = this.node({ op: 'select' }, [member[p], sorted.keyLanes[ci][p], acc], e, 'propagate');
            outCols[ci].elems.push(this.node({ op: 'select' }, [lo, acc, NA], e, 'propagate'));
          });
          declared.forEach((d, di) => {
            const cellMask = member.map((mb, p) => this.node({ op: 'logic', o: 'and' }, [mb, this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [keyS[p], this.cst(d.v, e)], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate'));
            const out = this.emitReducer(spec, cellMask, () => valS, env, e);
            if (out === null) return;
            outCols[ids.length + di].elems.push(this.node({ op: 'select' }, [lo, out, NA], e, 'propagate'));
          });
        }
        if (outCols.some((c) => c.elems.length !== R)) return null; // un emitReducer a échoué
        return mkTableNode(outCols, liveOut, countOf(liveOut));
      }
      // ── §3.8 fenêtres sur table + §2.5b pont Series (S7) ──
      case 'rolling': case 'expanding': {
        // §3.8 : fenêtre STATIQUE de rangs [i−n+1, i] (rolling) / [0, i] (expanding) —
        // masque = live des lignes de la plage (T3), réducteur partagé emitReducer ;
        // ligne i MORTE ⇒ sortie na. fold FRAIS par fenêtre (jamais un ring incrémental).
        const isRoll = name === 'rolling';
        if (args.length !== (isRoll ? 4 : 3)) return this.unsup(e, `${name} attend (table, colonne, ${isRoll ? 'n:lit, ' : ''}agg) (§3.8)`);
        const cn = colName(args[1]);
        if (cn === null) return null;
        const c = colByName(cn, args[1]);
        if (!c) return null;
        let n = t.n;
        if (isRoll) {
          const nv = this.constOf(this.expr(args[2].value, env) ?? -1);
          if (nv === null || !Number.isInteger(nv) || nv < 1) return this.unsup(args[2], 'rolling : n = entier ≥ 1 const-foldé (§3.8)');
          n = nv;
        }
        const aggA = args[isRoll ? 3 : 2];
        const mono = this.dagMonoAggSpec(name, aggA, env, PIVOT_REDUCERS);
        if (!mono) return null;
        if (!isRoll && !EXPANDING_REDUCERS.has(mono.red)) {
          return this.unsup(aggA, `expanding : agrégat d'ORDRE non borné — [ErrState] (§3.8)`);
        }
        const M = Math.min(n, t.n);
        if ((mono.red === 'median' || mono.red === 'quantile') && M > VEC_SORT_MAX) {
          return this.unsup(aggA, `${name} : fenêtre d'ORDRE min(n, N) = ${M} > ${VEC_SORT_MAX} (réseau déplié dans la tranche)`);
        }
        const spec: AggRedSpec = { out: '·', red: mono.red, col: c.name, col2: null, q: mono.q, M, seed: null, step: null, at: aggA };
        const bits = t.live.map((l) => this.node({ op: 'nz' }, [l, Z0], e, 'absorb'));
        const out: number[] = [];
        for (let i = 0; i < t.n; i++) {
          const from = isRoll ? Math.max(0, i - n + 1) : 0;
          const mask = t.live.map((_, j) => (j >= from && j <= i ? bits[j] : Z0));
          const red = this.emitReducer(spec, mask, () => c.elems, env, e);
          if (red === null) return null;
          out.push(this.node({ op: 'select' }, [bits[i], red, NA], e, 'propagate'));
        }
        return this.recordNode(out.map((_, i) => String(i)), out, e);
      }
      case 'groupedRolling': {
        // §3.8 : fenêtre = les n DERNIERS MEMBRES du groupe de la ligne (rang ≤ i) —
        // égalité de clé par lanes splattées (Kleene : composante na ⇒ hors groupe),
        // rétention par comptage de préfixe (O(N²)), sortie en ordre de ligne.
        if (args.length !== 5) return this.unsup(e, 'groupedRolling attend (table, colonne, (r) -> clé, n:lit, agg) (§3.8)');
        const cn = colName(args[1]);
        if (cn === null) return null;
        const c = colByName(cn, args[1]);
        if (!c) return null;
        const keyLam = this.lambdaOf(args[2], 1, 'groupedRolling', env);
        if (keyLam === null) return null;
        const rawLanes: number[][] = [];
        for (let i = 0; i < t.n; i++) {
          const kk = keyLam.apply([this.recordNode(t.cols.map((x) => x.name), t.cols.map((x) => x.elems[i]), e)], args[2]);
          if (kk === null) return null;
          let comps: number[];
          if (this.isBundleNode(kk)) {
            const parts = this.recordParts(kk);
            if (!parts) return this.unsup(args[2], 'groupedRolling : clé scalaire ou record PLAT (§3.5)');
            comps = parts.deps.map((d) => this.sampled(d, e));
            if (comps.some((d) => this.isBundleNode(d))) return this.unsup(args[2], 'groupedRolling : composante de clé imbriquée (v1 plat)');
          } else comps = [kk];
          if (comps.some((d) => this.decOf.has(d))) return this.unsup(args[2], 'groupedRolling : clé décimale — toFloat (A11)');
          if (i === 0) comps.forEach(() => rawLanes.push([]));
          else if (comps.length !== rawLanes.length) return this.unsup(args[2], 'groupedRolling : clé de forme instable');
          comps.forEach((d, ci) => rawLanes[ci].push(d));
        }
        const nv = this.constOf(this.expr(args[3].value, env) ?? -1);
        if (nv === null || !Number.isInteger(nv) || nv < 1) return this.unsup(args[3], 'groupedRolling : n = entier ≥ 1 const-foldé');
        const mono = this.dagMonoAggSpec('groupedRolling', args[4], env, PIVOT_REDUCERS);
        if (!mono) return null;
        const M = Math.min(nv, t.n);
        if ((mono.red === 'median' || mono.red === 'quantile') && M > VEC_SORT_MAX) {
          return this.unsup(args[4], `groupedRolling : fenêtre d'ORDRE min(n, N) = ${M} > ${VEC_SORT_MAX}`);
        }
        const spec: AggRedSpec = { out: '·', red: mono.red, col: c.name, col2: null, q: mono.q, M, seed: null, step: null, at: args[4] };
        const oks = t.live.map((l, r) => {
          let ok = this.node({ op: 'nz' }, [l, Z0], e, 'absorb');
          for (const lane of rawLanes) ok = this.node({ op: 'logic', o: 'and' }, [ok, this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [lane[r], lane[r]], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
          return ok;
        });
        const nC = this.cst(nv, e);
        const out: number[] = [];
        for (let i = 0; i < t.n; i++) {
          // membres du groupe de i (rang ≤ i) : eqm_j = ok_i ∧ ok_j ∧ clés égales toutes lanes
          const eqm: number[] = [];
          for (let j = 0; j <= i; j++) {
            let m = this.node({ op: 'logic', o: 'and' }, [oks[i], oks[j]], e, 'propagate');
            for (const lane of rawLanes) m = this.node({ op: 'logic', o: 'and' }, [m, this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [lane[i], lane[j]], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
            eqm.push(m);
          }
          // préfixe P_j = Σ_{m ≤ j} eqm ; rétention : membres dans (j, i] < n ⇔ P_i − P_j < n
          const pref: number[] = [];
          {
            let acc: number = Z0;
            for (let j = 0; j <= i; j++) { acc = this.node({ op: 'bin', o: '+' }, [acc, eqm[j]], e, 'propagate'); pref.push(acc); }
          }
          const mask = t.live.map((_, j) => {
            if (j > i) return Z0;
            const after = this.node({ op: 'bin', o: '-' }, [pref[i], pref[j]], e, 'propagate');
            return this.node({ op: 'logic', o: 'and' }, [eqm[j], this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '<' }, [after, nC], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
          });
          const red = this.emitReducer(spec, mask, () => c.elems, env, e);
          if (red === null) return null;
          out.push(this.node({ op: 'select' }, [oks[i], red, NA], e, 'propagate'));
        }
        return this.recordNode(out.map((_, i) => String(i)), out, e);
      }
      case 'toSeries': {
        // §2.5b : pick floor-contenant de la ligne au temps ≤ MAINTENANT (source time de la
        // barre — la clock cible s'applique en AVAL par @) — record de flux scalaires.
        if (args.length !== 1) return this.unsup(e, 'toSeries attend (table) (§2.5b)');
        const tc = t.cols.find((x) => x.name === 'time');
        if (!tc) return this.unsup(e, 'toSeries : colonne « time » exigée (§2.5b)');
        if (t.n > VEC_SORT_MAX) return this.unsup(e, `toSeries : réseau de tri DÉPLIÉ — table ≤ ${VEC_SORT_MAX} lignes (reçu ${t.n})`);
        const INF = this.cst(Infinity, e);
        const oks: number[] = [];
        const idxs: number[] = [];
        const lane: number[] = [];
        for (let r = 0; r < t.n; r++) {
          const ok = this.node({ op: 'logic', o: 'and' }, [this.node({ op: 'nz' }, [t.live[r], Z0], e, 'absorb'), this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [tc.elems[r], tc.elems[r]], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
          oks.push(ok);
          idxs.push(this.node({ op: 'select' }, [ok, this.cst(r, e), this.cst(r + t.n, e)], e, 'propagate'));
          lane.push(this.node({ op: 'nz' }, [tc.elems[r], INF], e, 'absorb'));
        }
        const dataCols = t.cols;
        const sorted = this.lexSortCarry([lane], idxs, [oks, ...dataCols.map((x) => x.elems)], e);
        const laneS = sorted.keyLanes[0];
        const okS = sorted.carry[0];
        const now = this.sampled(this.node({ op: 'src', name: 'time' }, [], e, 'source'), e);
        const conds: number[] = [];
        for (let p = 0; p < t.n; p++) conds.push(this.node({ op: 'logic', o: 'and' }, [okS[p], this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '<=' }, [laneS[p], now], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate'));
        const fields: number[] = [];
        for (let ci = 0; ci < dataCols.length; ci++) {
          let acc: number = NA;
          for (let p = 0; p < t.n; p++) acc = this.node({ op: 'select' }, [conds[p], sorted.carry[ci + 1][p], acc], e, 'propagate');
          fields.push(acc);
        }
        return this.recordNode(dataCols.map((x) => x.name), fields, e);
      }
      case 'groupBy': {
        // §3.5 : jamais une valeur première-classe — aggStd pattern-matche l'appel et ne
        // passe pas ici ; seul un groupBy NON consommé par agg atterrit là (miroir infer).
        return this.unsup(e, 'groupBy s\'emploie ENCHAÎNÉ : t.groupBy((r) -> clé, maxGroups: G).agg((g) -> { … }) (§3.5)');
      }
      default:
        return this.unsup(e, `verbe-table inconnu « ${name} »`);
    }
  }

  /** L'appel groupBy sous le récepteur d'agg — miroir EXACT du groupByParts d'infer
   * (précédence des defs comprise : un def `groupBy` utilisateur garde la main, classe
   * hijack S3 r1). Rend {table, key, maxG} (key/maxG null si l'arité diverge), ou null. */
  private dagGroupByParts(a: Arg): { table: Expr; key: Arg | null; maxG: Arg | null } | null {
    const v = a.value;
    if (v.kind !== 'Call' || this.defs.has('groupBy')) return null;
    let table: Expr;
    let rest: Arg[];
    if (v.callee.kind === 'Member' && v.callee.field === 'groupBy') {
      table = v.callee.receiver;
      rest = v.args;
    } else if (v.callee.kind === 'Ident' && v.callee.name === 'groupBy') {
      if (v.args.length < 1) return null;
      table = v.args[0].value;
      rest = v.args.slice(1);
    } else return null;
    return rest.length === 2 ? { table, key: rest[0], maxG: rest[1] } : { table, key: null, maxG: null };
  }

  /** ── §3.5 groupBy(keyFn, maxGroups: G).agg((g) -> { … }) — le verbe SUBTIL, réalisation
   * (β) segments-triés (canonique I6/I7) sous A1 :
   *   1. clé par ligne (geste §3.4), GATÉE par live : kEff = na pour une tombale (une clé
   *      CONST ne recrute jamais une ligne morte — T3) ; composantes SPLATTÉES (record plat).
   *   2. lanes épinglées multi-composantes (nz(·,+∞), slot décalé si mort OU composante na —
   *      une ligne à clé na ne rejoint AUCUN groupe, égalité Kleene) + tri lexicographique
   *      (lexSortCarry) transportant drapeaux + colonnes UTILISÉES par les réducteurs
   *      (pushdown de projection LITTÉRAL : une colonne non lue n'est jamais transportée).
   *   3. runs de clés égales sur le trié : newRun_p = ok_p ∧ (p=0 ∨ clé_p ≠ clé_{p−1}) —
   *      les lignes mortes/na s'intercalent sans JAMAIS scinder un run de clés égales
   *      (l'idx décalé les trie APRÈS les vivantes de même clé) ni masquer une frontière
   *      (deux voisines vivantes de même clé sont toujours adjacentes).
   *   4. le groupe g = le (g+1)-ième run — l'ordre CROISSANT épinglé fait des G premiers
   *      runs les G plus PETITES clés : la loi de débordement (T4 Truncate canonique,
   *      α ≡ β) tombe PAR CONSTRUCTION ; surplus dropé, jamais un octet faux.
   *   5. réducteurs = chaînes GATÉES par membre, left-fold en ordre de position triée
   *      (= rang de ligne d'origine DANS le groupe — stable (clé, slot)) ; le na de
   *      TOMBALE est exclu AVANT réduction (gating), le na de VALEUR d'une ligne vivante
   *      PROPAGE (A8) — sauf first/last (positionnels) et count (masque pur).
   *   6. sortie Table<{key/splat, …aggs}, G> — cellules masquées par liveOut, count
   *      RE-compté (liveCount). ── */
  private aggStd(e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const usage = 't.groupBy((r) -> clé, maxGroups: G).agg((g) -> { sortie: réducteur, … })';
    const gb = this.dagGroupByParts(args[0]);
    if (!gb) {
      if (this.expr(args[0].value, env) === null) return null; // ses propres erreurs d'abord
      return this.unsup(args[0], `agg s'applique au résultat DIRECT de groupBy — ${usage} (§3.5)`);
    }
    if (args.length !== 2) return this.unsup(e, `agg attend UNE lambda (g) -> record — ${usage}`);
    const tx = this.expr(gb.table, env);
    if (tx === null) return null;
    const t = this.tableParts(tx, e);
    if (!t) return this.unsup(e, 'groupBy attend une Table (record de colonnes + live/count, §2.1)');
    if (gb.key === null || gb.maxG === null) return this.unsup(args[0], 'groupBy attend ((r) -> clé, maxGroups: G:lit) (§3.5)');
    const n = t.n;
    if (n > VEC_SORT_MAX) return this.unsup(e, `groupBy : réseau de tri DÉPLIÉ — table ≤ ${VEC_SORT_MAX} lignes dans la tranche (reçu ${n})`);
    if (gb.maxG.label !== null && gb.maxG.label !== 'maxGroups') {
      return this.unsup(gb.maxG, `groupBy : étiquette « ${gb.maxG.label}: » inconnue — la borne se déclare maxGroups: G:lit (§3.5)`);
    }
    const gv = this.constOf(this.expr(gb.maxG.value, env) ?? -1);
    if (gv === null) return this.unsup(gb.maxG, 'groupBy : maxGroups const-foldé exigé (G:lit, §3.5)');
    if (!Number.isInteger(gv) || gv < 1 || gv > this.nMax) { this.err('ErrArg', gb.maxG, `groupBy : entier 1 ≤ maxGroups ≤ ${this.nMax} exigé — reçu ${gv}`); return null; }
    const G = gv;

    // ── 1. clé par ligne (Row = record-de-schéma du slot, geste §3.4) — composantes splattées
    const keyLam = this.lambdaOf(gb.key, 1, 'groupBy', env);
    if (keyLam === null) return null;
    let keyNames: string[] | null = null; // null = clé scalaire (colonne `key`)
    const rawLanes: number[][] = [];
    for (let i = 0; i < n; i++) {
      const kk = keyLam.apply([this.recordNode(t.cols.map((c) => c.name), t.cols.map((c) => c.elems[i]), e)], gb.key);
      if (kk === null) return null;
      let comps: number[];
      let names: string[] | null;
      if (this.isBundleNode(kk)) {
        const parts = this.recordParts(kk);
        if (!parts) return this.unsup(gb.key, 'groupBy : clé scalaire ou record PLAT de scalaires exigé (§3.5)');
        const sampled = parts.deps.map((d) => this.sampled(d, e));
        if (sampled.some((d) => this.isBundleNode(d))) return this.unsup(gb.key, 'groupBy : composante de clé IMBRIQUÉE — v1 : record plat de scalaires (§3.5)');
        comps = sampled;
        names = parts.fields;
      } else { comps = [kk]; names = null; }
      if (comps.some((d) => this.decOf.has(d))) return this.unsup(gb.key, 'groupBy : clé décimale — convertir avec toFloat (A11)');
      if (i === 0) {
        keyNames = names;
        comps.forEach(() => rawLanes.push([]));
      } else if (comps.length !== rawLanes.length || (names === null) !== (keyNames === null) || (names !== null && keyNames !== null && names.join('\0') !== keyNames.join('\0'))) {
        return this.unsup(gb.key, 'groupBy : clé de FORME instable entre lignes (composantes fixes exigées)');
      }
      comps.forEach((d, c) => rawLanes[c].push(d));
    }
    const outKeyNames = keyNames === null ? ['key'] : keyNames;

    // ── parse du corps d'agg (ensemble CLOS — miroir infer aggBody/aggReducer) + colonnes
    //    utilisées — extrait en dagAggBody (partagé windowJoin §3.6b, S6)
    const parsed = this.dagAggBody('agg', args[1], t.cols.map((c) => c.name), env, 'maxPerGroup', 0, e);
    if (parsed === null) return null;
    const { specs, used } = parsed;

    // ── 2. lanes épinglées (gating live ∧ composantes réelles) + tri lexicographique
    const INF = this.cst(Infinity, e);
    const Z0 = this.cst(0, e);
    const NA = this.cst(NaN, e);
    const oks: number[] = [];
    const idxs: number[] = [];
    const lanes: number[][] = rawLanes.map(() => []);
    for (let r = 0; r < n; r++) {
      let ok = this.node({ op: 'nz' }, [t.live[r], Z0], e, 'absorb'); // live TOTAL (ceinture)
      for (const lane of rawLanes) {
        const real = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [lane[r], lane[r]], e, 'propagate'), Z0], e, 'absorb');
        ok = this.node({ op: 'logic', o: 'and' }, [ok, real], e, 'propagate');
      }
      oks.push(ok);
      idxs.push(this.node({ op: 'select' }, [ok, this.cst(r, e), this.cst(r + n, e)], e, 'propagate'));
      rawLanes.forEach((lane, c) => lanes[c].push(this.node({ op: 'nz' }, [lane[r], INF], e, 'absorb')));
    }
    const sorted = this.lexSortCarry(lanes, idxs, [oks, ...used.map((nm) => t.cols.find((c) => c.name === nm)!.elems)], e);
    const sLanes = sorted.keyLanes;
    const sOk = sorted.carry[0];
    const sCols = new Map<string, number[]>(used.map((nm, i) => [nm, sorted.carry[i + 1]]));

    // ── 3./4. runs → préfixe → membres/liveOut (les G premiers runs = les G plus petites clés)
    const newRun: number[] = [];
    for (let p = 0; p < n; p++) {
      if (p === 0) { newRun.push(sOk[0]); continue; }
      let neq: number = Z0;
      for (const lane of sLanes) {
        const ne = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '!=' }, [lane[p], lane[p - 1]], e, 'propagate'), Z0], e, 'absorb');
        neq = this.node({ op: 'logic', o: 'or' }, [neq, ne], e, 'propagate');
      }
      newRun.push(this.node({ op: 'logic', o: 'and' }, [sOk[p], neq], e, 'propagate'));
    }
    const prefix: number[] = [];
    {
      let acc: number = Z0;
      for (let p = 0; p < n; p++) { acc = this.node({ op: 'bin', o: '+' }, [acc, newRun[p]], e, 'propagate'); prefix.push(acc); }
    }
    const totalRuns = prefix[n - 1];
    const liveOut: number[] = [];
    const members: number[][] = [];
    for (let g = 0; g < G; g++) {
      liveOut.push(this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '>' }, [totalRuns, this.cst(g, e)], e, 'propagate'), Z0], e, 'absorb'));
      const gp1 = this.cst(g + 1, e);
      members.push(prefix.map((pf, p) => this.node({ op: 'logic', o: 'and' }, [sOk[p], this.node({ op: 'cmp', o: '==' }, [pf, gp1], e, 'propagate')], e, 'propagate')));
    }

    // ── helpers locaux (le gros des chaînes vit dans emitReducer — partagé §3.5/§3.6b/§3.7)
    const sel = (c: number, a: number, b: number): number => this.node({ op: 'select' }, [c, a, b], e, 'propagate');
    // ── 5./6. réducteurs par groupe, cellules masquées par liveOut, count re-compté
    const outCols: Array<{ name: string; elems: number[] }> = outKeyNames.map((nm) => ({ name: nm, elems: [] }));
    for (let g = 0; g < G; g++) {
      sLanes.forEach((lane, c) => {
        let acc: number = NA;
        for (let p = n - 1; p >= 0; p--) acc = sel(members[g][p], lane[p], acc); // 1er membre = la clé du run
        outCols[c].elems.push(sel(liveOut[g], acc, NA));
      });
    }
    for (const spec of specs) {
      const elems: number[] = [];
      for (let g = 0; g < G; g++) {
        const out = this.emitReducer(spec, members[g], (nm) => sCols.get(nm) as number[], env, e);
        if (out === null) return null;
        elems.push(sel(liveOut[g], out, NA)); // §2.1 : une ligne morte porte na partout
      }
      outCols.push({ name: spec.out, elems });
    }
    return this.tableNode(outCols, liveOut, this.liveCount(liveOut, e), e);
  }


  /** Le corps de réducteurs (g) -> { … } côté ABAISSEMENT — miroir de l'infer aggBody
   * (ensemble CLOS, précédence g.count()/g.col.red(…)) ; `orderBound` 'window' = la borne
   * des agrégats d'ORDRE vient du contexte (maxInWindow → contextM), l'étiquette
   * maxPerGroup y est interdite (miroir §3.6b). Rend {specs, used}, ou null (unsup émis). */
  private dagAggBody(verb: string, a: Arg, colNames: readonly string[], env: Map<string, number>, orderBound: 'maxPerGroup' | 'window', contextM: number, e: { from: number; to: number }): { specs: AggRedSpec[]; used: string[] } | null {
    const lamV = deparen(a.value); // R7 F-4 miroir : la lambda sur-place parenthésée est admise
    let gName: string | null = null; // `g -> …` ou `(g) -> …` — miroir lambdaOf/infer
    if (lamV.kind === 'Arrow') {
      if (lamV.lhs.kind === 'Ident') gName = lamV.lhs.name;
      else if (lamV.lhs.kind === 'Paren' && lamV.lhs.items.length === 1 && lamV.lhs.items[0].rangeTo === null && lamV.lhs.items[0].value.kind === 'Ident') gName = lamV.lhs.items[0].value.name; // R7 F-3 miroir : item-range ≠ paramètre
    }
    // R5 F-5 / R6 F-3 miroir : trois causes, trois messages exacts
    if (lamV.kind === 'Arrow' && gName === null) return this.unsup(a, `${verb} attend une lambda MONO-PARAMÈTRE (g) -> { … } (§3.5)`) as null;
    if (lamV.kind !== 'Arrow') {
      return this.unsup(a, fnShapeCapable(lamV)
        ? `${verb} attend sa lambda ÉCRITE SUR PLACE — (g) -> { … } (§3.5 ; liaison/réf : fns c.3)`
        : `${verb} attend une lambda (g) -> { … } (§3.5)`) as null;
    }
    if (gName === null) return this.unsup(a, `${verb} attend une lambda MONO-PARAMÈTRE (g) -> { … } (§3.5)`) as null;
    const body = lamV.rhs;
    if (body.kind !== 'Record') return this.unsup(a, `le corps de ${verb} est un record LITTÉRAL { sortie: réducteur, … } (§3.5)`) as null;
    const specs: AggRedSpec[] = [];
    const used: string[] = [];
    const useCol = (nm: string, at: FieldAssign | Arg): string | null => {
      if (!colNames.includes(nm)) { this.unsup(at, `${verb} : champ « ${nm} » absent du schéma { ${colNames.join(', ')} }`); return null; }
      if (!used.includes(nm)) used.push(nm);
      return nm;
    };
    for (const f of body.fields) {
      const v = f.value;
      if (v.kind !== 'Call' || v.callee.kind !== 'Member') { this.unsup(f, `${verb}, sortie « ${f.name} » : un réducteur du groupe attendu — g.count() ou g.colonne.réducteur(…)`); return null; }
      const red = v.callee.field;
      const recvE = v.callee.receiver;
      if (recvE.kind === 'Ident' && recvE.name === gName) {
        if (red !== 'count' || v.args.length !== 0) { this.unsup(f, `${verb}, sortie « ${f.name} » : g.count() (sans argument) — les autres réducteurs lisent une colonne`); return null; }
        specs.push({ out: f.name, red: 'count', col: null, col2: null, q: 0, M: 0, seed: null, step: null, at: f });
        continue;
      }
      if (!(recvE.kind === 'Member' && recvE.receiver.kind === 'Ident' && recvE.receiver.name === gName) || !AGG_REDUCERS.has(red) || red === 'count') {
        this.unsup(f, `${verb}, sortie « ${f.name} » : réducteur inconnu ou récepteur hors groupe — g.colonne.réducteur(…) (ensemble clos §3.5)`);
        return null;
      }
      const col = useCol(recvE.field, f);
      if (col === null) return null;
      const spec: AggRedSpec = { out: f.name, red, col, col2: null, q: 0.5, M: 0, seed: null, step: null, at: f };
      if (red === 'median' || red === 'quantile') {
        if (red === 'quantile') {
          const qa = v.args.find((x) => x.label === null);
          if (!qa) { this.unsup(f, `${verb}, sortie « ${f.name} » : quantile attend (q:lit${orderBound === 'maxPerGroup' ? ', maxPerGroup: M:lit' : ''})`); return null; }
          const qv = this.constOf(this.expr(qa.value, env) ?? -1);
          if (qv === null || !(qv >= 0 && qv <= 1)) { this.unsup(qa, `${verb}, sortie « ${f.name} » : q = littéral const-foldé dans [0, 1] (R-7, §3.5)`); return null; }
          spec.q = qv;
        }
        const mArg = v.args.find((x) => x.label === 'maxPerGroup');
        if (orderBound === 'window') {
          if (mArg) { this.unsup(mArg, `${verb}, sortie « ${f.name} » : la borne vient de maxInWindow (§3.6b) — pas de maxPerGroup ici`); return null; }
          spec.M = contextM;
        } else {
          if (!mArg) { this.unsup(f, `${verb}, sortie « ${f.name} » : un agrégat d'ORDRE exige maxPerGroup: M:lit (§3.5, Q5)`); return null; }
          const mv = this.constOf(this.expr(mArg.value, env) ?? -1);
          if (mv === null || !Number.isInteger(mv) || mv < 1) { this.unsup(mArg, `${verb}, sortie « ${f.name} » : maxPerGroup = entier ≥ 1 const-foldé exigé`); return null; }
          if (mv > VEC_SORT_MAX) { this.unsup(mArg, `${verb}, sortie « ${f.name} » : maxPerGroup ≤ ${VEC_SORT_MAX} (réseau d'ordre déplié dans la tranche — reçu ${mv})`); return null; }
          spec.M = mv;
        }
      } else if (red === 'correl' || red === 'covar') {
        const bArg = v.args[0];
        if (v.args.length !== 1 || !bArg || bArg.label !== null || !(bArg.value.kind === 'Member' && bArg.value.receiver.kind === 'Ident' && bArg.value.receiver.name === gName)) {
          this.unsup(f, `${verb}, sortie « ${f.name} » : ${red} attend une seconde colonne du groupe — g.${col}.${red}(g.autre)`);
          return null;
        }
        const c2 = useCol(bArg.value.field, bArg);
        if (c2 === null) return null;
        spec.col2 = c2;
      } else if (red === 'foldAgg') {
        if (v.args.length !== 2) { this.unsup(f, `${verb}, sortie « ${f.name} » : foldAgg attend (seed, (acc, x) -> pas) (§3.5)`); return null; }
        const seed = this.expr(v.args[0].value, env); // env EXTERNE — le seed ne voit pas g
        if (seed === null) return null;
        if (this.isBundleNode(seed)) { this.unsup(v.args[0], `${verb}, sortie « ${f.name} » : seed BORNÉ scalaire exigé (v1, §3.5)`); return null; }
        if (this.decOf.has(seed)) { this.unsup(v.args[0], `${verb}, sortie « ${f.name} » : seed décimal — convertir avec toFloat (A11)`); return null; }
        const step = this.lambdaOf(v.args[1], 2, 'foldAgg', env);
        if (step === null) return null;
        spec.seed = this.sampled(seed, e);
        // le site d'apply CAPTURÉ = v.args[1] (l'objet Arg MÊME que l'infer — contrat measPath D-A7)
        spec.step = { apply: (bound) => step.apply(bound, v.args[1]) };
      } else if (v.args.length !== 0) {
        this.unsup(f, `${verb}, sortie « ${f.name} » : ${red} ne prend pas d'argument — g.${col}.${red}()`);
        return null;
      }
      specs.push(spec);
    }
    if (specs.length === 0) return this.unsup(a, `${verb} : au moins UN réducteur de sortie (§3.5)`) as null;
    return { specs, used };
  }

  /** agg MONO-valeur côté abaissement (pivot §3.7 ; §3.8) — miroir de l'infer monoAggSpec.
   * Rend {red, q}, ou null (unsup émis). */
  private dagMonoAggSpec(verb: string, a: Arg, env: Map<string, number>, allowed: ReadonlySet<string>): { red: string; q: number } | null {
    let red: string | null = null;
    let redArgs: Arg[] = [];
    if (a.value.kind === 'Ident') red = a.value.name;
    else if (a.value.kind === 'Call' && a.value.callee.kind === 'Ident') { red = a.value.callee.name; redArgs = a.value.args; }
    if (red === null || !allowed.has(red)) return this.unsup(a, `${verb} : agg = réducteur mono-valeur de l'ensemble clos (§3.7/3.8)`) as null;
    let q = 0.5;
    if (red === 'quantile') {
      const qa = redArgs.find((x) => x.label === null);
      const qv = qa ? this.constOf(this.expr(qa.value, env) ?? -1) : null;
      if (qv === null || !(qv >= 0 && qv <= 1)) return this.unsup(a, `${verb} : quantile(q:lit) — q ∈ [0, 1]`) as null;
      q = qv;
    }
    return { red, q };
  }

  /** UN réducteur de l'ensemble clos §3.5 sur UN masque de membres — chaînes GATÉES,
   * l'ordre des positions = l'ordre du tableau de lanes (rang épinglé du contexte : rang
   * trié pour agg, rang de ligne droite pour windowJoin, rang trié des ids pour pivot).
   * Partagé §3.5 / §3.6b / §3.7 (extraction S6 — mêmes chaînes que le seal S5, le CSE
   * remplace la mémo cntOf par le hash-consing). Rend le nœud, ou null (unsup émis). */
  private emitReducer(spec: AggRedSpec, m: readonly number[], xsOf: (nm: string) => number[], env: Map<string, number>, e: { from: number; to: number }): number | null {
    const n = m.length;
    const Z0 = this.cst(0, e);
    const NA = this.cst(NaN, e);
    const bin = (o: '+' | '-' | '*' | '/' | '%', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
    const sel = (c: number, a: number, b: number): number => this.node({ op: 'select' }, [c, a, b], e, 'propagate');
    const sqrt = (x: number): number => this.node({ op: 'math', fn: 'sqrt' }, [x], e, 'propagate');
    let cntMemo: number | null = null;
    const cntOf = (): number => {
      if (cntMemo === null) {
        let c: number = Z0;
        for (let p = 0; p < n; p++) c = bin('+', c, m[p]);
        cntMemo = c;
      }
      return cntMemo;
    };
    const gatedSum = (xs: number[]): number => {
      let s: number = Z0;
      for (let p = 0; p < n; p++) s = bin('+', s, sel(m[p], xs[p], Z0));
      return s;
    };
    let out: number;
    switch (spec.red) {
      case 'count': out = cntOf(); break;
      case 'sum': out = gatedSum(xsOf(spec.col as string)); break;
      case 'mean': {
        const xs = xsOf(spec.col as string);
        out = bin('/', gatedSum(xs), cntOf());
        break;
      }
      case 'stdev': case 'variance': {
        const xs = xsOf(spec.col as string);
        const cnt = cntOf();
        const mean = bin('/', gatedSum(xs), cnt);
        let ss: number = Z0;
        for (let p = 0; p < n; p++) {
          const d = bin('-', xs[p], mean);
          ss = bin('+', ss, sel(m[p], bin('*', d, d), Z0));
        }
        const vr = bin('/', ss, cnt); // POPULATION (÷n — la convention du kernel stdev)
        out = spec.red === 'variance' ? vr : sqrt(vr);
        break;
      }
      case 'correl': case 'covar': {
        const xs = xsOf(spec.col as string);
        const ys = xsOf(spec.col2 as string);
        const cnt = cntOf();
        const mx = bin('/', gatedSum(xs), cnt);
        const my = bin('/', gatedSum(ys), cnt);
        let sxy: number = Z0;
        let sxx: number = Z0;
        let syy: number = Z0;
        for (let p = 0; p < n; p++) {
          const dx = bin('-', xs[p], mx);
          const dy = bin('-', ys[p], my);
          sxy = bin('+', sxy, sel(m[p], bin('*', dx, dy), Z0));
          if (spec.red === 'correl') {
            sxx = bin('+', sxx, sel(m[p], bin('*', dx, dx), Z0));
            syy = bin('+', syy, sel(m[p], bin('*', dy, dy), Z0));
          }
        }
        const cov = bin('/', sxy, cnt);
        // correl = cov / (sqrt(varx)·sqrt(vary)) — [R23-F2] premiere puissance ; [R24]
        // CLAMP à [−1,1] par select (r>1 d'un ULP rend t=NaN en aval — jamais math.min/max,
        // na-SKIPPING au nœud). L'invariance d'échelle de l'agg MASQUÉ reste consignée.
        if (spec.red === 'covar') { out = cov; } else {
          const rRaw = bin('/', cov, bin('*', sqrt(bin('/', sxx, cnt)), sqrt(bin('/', syy, cnt))));
          const oneA = this.cst(1, e);
          const bitA = (x: number): number => this.node({ op: 'nz' }, [x, Z0], e, 'absorb');
          const selA = (c: number, a: number, b2: number): number => this.node({ op: 'select' }, [c, a, b2], e, 'propagate');
          const rHiA = selA(bitA(this.node({ op: 'cmp', o: '<' }, [oneA, rRaw], e, 'propagate')), oneA, rRaw);
          out = selA(bitA(this.node({ op: 'cmp', o: '<' }, [rHiA, this.cst(-1, e)], e, 'propagate')), this.cst(-1, e), rHiA);
        }
        break;
      }
      case 'lowest': case 'highest': {
        const xs = xsOf(spec.col as string);
        let anyNa: number = Z0;
        let acc: number = NA;
        for (let p = 0; p < n; p++) {
          const naV = this.node({ op: 'not' }, [this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [xs[p], xs[p]], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
          anyNa = this.node({ op: 'logic', o: 'or' }, [anyNa, this.node({ op: 'logic', o: 'and' }, [m[p], naV], e, 'propagate')], e, 'propagate');
          const started = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [acc, acc], e, 'propagate'), Z0], e, 'absorb');
          const better = this.node({ op: 'cmp', o: spec.red === 'lowest' ? '<' : '>' }, [xs[p], acc], e, 'propagate');
          acc = sel(m[p], sel(started, sel(better, xs[p], acc), xs[p]), acc);
        }
        out = sel(anyNa, NA, acc); // na de VALEUR d'un membre PROPAGE (A8 fenêtre à trou)
        break;
      }
      case 'first': case 'last': {
        const xs = xsOf(spec.col as string);
        let acc: number = NA;
        if (spec.red === 'first') { for (let p = n - 1; p >= 0; p--) acc = sel(m[p], xs[p], acc); }
        else { for (let p = 0; p < n; p++) acc = sel(m[p], xs[p], acc); }
        out = acc; // positionnel : la valeur (même na) du 1er/dernier membre par rang
        break;
      }
      case 'median': case 'quantile': {
        const xs = xsOf(spec.col as string);
        const M = spec.M;
        const cnt = cntOf();
        // préfixe de membres → fenêtre w_j = valeur du (j+1)-ième membre (rang croissant :
        // les M retenus = plus BAS rang-de-ligne — l'épinglage T4 de §3.5)
        const cpref: number[] = [];
        {
          let a: number = Z0;
          for (let p = 0; p < n; p++) { a = bin('+', a, m[p]); cpref.push(a); }
        }
        const w: number[] = [];
        for (let j = 0; j < M; j++) {
          const jj = this.cst(j + 1, e);
          let acc: number = NA;
          for (let p = n - 1; p >= 0; p--) {
            const hit = this.node({ op: 'logic', o: 'and' }, [m[p], this.node({ op: 'cmp', o: '==' }, [cpref[p], jj], e, 'propagate')], e, 'propagate');
            acc = sel(hit, xs[p], acc);
          }
          w.push(acc);
        }
        const Mc = this.cst(M, e);
        const cntM = sel(this.node({ op: 'cmp', o: '<' }, [cnt, Mc], e, 'propagate'), cnt, Mc);
        // na de VALEUR parmi les retenus → propage (A8) ; les slots j ≥ cntM (na de
        // construction) sont exclus du drapeau
        let anyNa: number = Z0;
        for (let j = 0; j < M; j++) {
          const usedJ = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '<' }, [this.cst(j, e), cntM], e, 'propagate'), Z0], e, 'absorb');
          const naJ = this.node({ op: 'not' }, [this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [w[j], w[j]], e, 'propagate'), Z0], e, 'absorb')], e, 'propagate');
          anyNa = this.node({ op: 'logic', o: 'or' }, [anyNa, this.node({ op: 'logic', o: 'and' }, [usedJ, naJ], e, 'propagate')], e, 'propagate');
        }
        // ordre épinglé sur la fenêtre + interpolation R-7 par nombre retenu (chaîne const)
        const lanes2 = this.sortLanes(w, false, e);
        const sortedW = this.vecSortNetwork(w, lanes2.keys, lanes2.idxs, e).elems;
        let med: number = NA;
        for (let c = 1; c <= M; c++) {
          const h = (c - 1) * spec.q;
          const lo = Math.floor(h);
          const hi = Math.ceil(h);
          const frac = h - lo;
          const val = frac === 0 ? sortedW[lo] : bin('+', sortedW[lo], bin('*', this.cst(frac, e), bin('-', sortedW[hi], sortedW[lo])));
          med = sel(this.node({ op: 'cmp', o: '==' }, [cntM, this.cst(c, e)], e, 'propagate'), val, med);
        }
        out = sel(anyNa, NA, med);
        break;
      }
      case 'foldAgg': {
        const xs = xsOf(spec.col as string);
        const step = spec.step as NonNullable<AggRedSpec['step']>;
        let acc = spec.seed as number;
        for (let p = 0; p < n; p++) {
          const fx = step.apply([acc, xs[p]], spec.at);
          if (fx === null) return null;
          if (this.isBundleNode(fx) || this.decOf.has(fx)) return this.unsup(spec.at, `agg, sortie « ${spec.out} » : le pas du foldAgg rend un scalaire f64 (§3.5)`);
          acc = sel(m[p], fx, acc); // left-fold SÉQUENTIEL, jamais réassocié (§3.5)
        }
        out = acc;
        break;
      }
      default:
        return this.unsup(spec.at, `agg : réducteur inconnu « ${spec.red} »`);
    }
    return out;
  }

  /** ── pilier CALCUL §2.3/§5.2 (S9a) : mat.* — Mat = bundle vec-de-vec RECTANGULAIRE
   * ([MatLit] : la ceinture BUNDLE attrape le jagged que le join [ListLit] masque au kind).
   * Sommes de contraction = ARBRE PAIRWISE à forme FIGÉE (split à ⌊len/2⌋, récursif —
   * Higham §5.2, pin distinct du left-fold d'agg ; déterministe, jamais réassocié). ── */
  private pairwiseSum(xs: readonly number[], at: { from: number; to: number }): number {
    if (xs.length === 0) return this.cst(0, at);
    if (xs.length === 1) return xs[0];
    const mid = Math.floor(xs.length / 2);
    return this.node({ op: 'bin', o: '+' }, [this.pairwiseSum(xs.slice(0, mid), at), this.pairwiseSum(xs.slice(mid), at)], at, 'propagate');
  }

  /** lit un bundle Mat (vec-de-vec) : lignes RECTANGULAIRES, éléments échantillonnés —
   * null + unsup sinon (miroir nœuds du matArg d'infer). */
  private matParts(id: number, verb: string, at: Arg | { from: number; to: number }): { rows: number[][]; R: number; C: number } | null {
    const outer = this.recordParts(id);
    if (!outer) { this.unsup(at, `mat.${verb} : Mat<κ>[R,C] attendu (bundle vec-de-vec)`); return null; }
    const rows: number[][] = [];
    let C = -1;
    for (const d of outer.deps) {
      const row = this.recordParts(d);
      if (!row) { this.unsup(at, `mat.${verb} : ligne non-vec (bundle attendu)`); return null; }
      if (C === -1) C = row.deps.length;
      else if (C !== row.deps.length) { this.unsup(at, `mat.${verb} : [MatLit] — lignes de longueurs ≠ (${C} vs ${row.deps.length}) : une matrice est RECTANGULAIRE (ErrLen, §2.3)`); return null; }
      const elems = row.deps.map((x) => this.sampled(x, at)); // Arg porte from/to (Span)
      if (elems.some((x) => this.isBundleNode(x))) { this.unsup(at, `mat.${verb} : élément non-scalaire (bundle de profondeur > 2)`); return null; }
      if (elems.some((x) => this.decOf.has(x))) { this.unsup(at, `mat.${verb} : élément décimal — toFloat (A11)`); return null; }
      rows.push(elems);
    }
    if (rows.length === 0 || C < 1) { this.unsup(at, `mat.${verb} : matrice vide`); return null; }
    return { rows, R: rows.length, C };
  }


  // D16 miroir (revue 1 F1) : matStd/optStd lisent par POSITION — la ceinture dag-forcé
  // applique la même validation nom-à-position que l'infer (policedLabels).
  private policedLabelsStd(ns: string, field: string, args: Arg[], names: Readonly<Record<number, string>>): number | null | undefined {
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.label === null) continue;
      const want = names[i];
      if (want === undefined || a.label !== want) {
        return this.unsup(a, `${ns}.${field} : étiquette « ${a.label} » ${want === undefined ? 'inadmissible à cette position' : `n'est pas le nom de cette position (« ${want} » attendu)`} — rejeté à l'inférence (D16)`);
      }
    }
    return undefined;
  }

  private matStd(field: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const labStd = this.policedLabelsStd('mat', field, args, MAT_ARG_NAMES[field] ?? {});
    if (labStd !== undefined) return labStd;
    const bundle = (rows: number[][]): number =>
      this.recordNode(rows.map((_, i) => String(i)), rows.map((r) => this.recordNode(r.map((_, j) => String(j)), r, e)), e);
    const vecB = (xs: number[]): number => this.recordNode(xs.map((_, i) => String(i)), xs, e);
    const mul = (a: number, b: number): number => this.node({ op: 'bin', o: '*' }, [a, b], e, 'propagate');
    const matOf = (i: number): { rows: number[][]; R: number; C: number } | null => {
      const x = this.expr(args[i].value, env);
      if (x === null) return null;
      return this.matParts(x, field, args[i]);
    };
    const vecOf = (i: number): number[] | null => {
      const x = this.expr(args[i].value, env);
      if (x === null) return null;
      const elems = this.vecElems(x, args[i].value, args[i], `mat.${field}`);
      if (elems === null) return null;
      if (elems.some((id) => this.isBundleNode(id))) return this.unsup(args[i], `mat.${field} : vec SCALAIRE attendu`) as null;
      if (elems.some((id) => this.decOf.has(id))) return this.unsup(args[i], `mat.${field} : élément décimal — toFloat (A11)`) as null;
      return elems.map((x2) => this.sampled(x2, e));
    };
    switch (field) {
      case 'flip': {
        const m = matOf(0);
        if (!m) return null;
        return bundle(Array.from({ length: m.C }, (_, j) => m.rows.map((row) => row[j])));
      }
      case 'matMul': {
        const A = matOf(0);
        if (!A) return null;
        const B = matOf(1);
        if (!B) return null;
        if (A.C !== B.R) return this.unsup(e, `mat.matMul : axes incompatibles [${A.R},${A.C}]·[${B.R},${B.C}]`);
        return bundle(A.rows.map((ar) => Array.from({ length: B.C }, (_, j) => this.pairwiseSum(ar.map((av, k) => mul(av, B.rows[k][j])), e))));
      }
      case 'matVec': {
        const m = matOf(0);
        if (!m) return null;
        const v = vecOf(1);
        if (!v) return null;
        if (m.C !== v.length) return this.unsup(e, `mat.matVec : [${m.R},${m.C}]·[${v.length}]`);
        return vecB(m.rows.map((row) => this.pairwiseSum(row.map((x, k) => mul(x, v[k])), e)));
      }
      case 'dotProd': {
        const a = vecOf(0);
        if (!a) return null;
        const b = vecOf(1);
        if (!b) return null;
        if (a.length !== b.length) return this.unsup(e, `mat.dotProd : longueurs ${a.length} ≠ ${b.length}`);
        return this.pairwiseSum(a.map((x, k) => mul(x, b[k])), e);
      }
      case 'outer': {
        const a = vecOf(0);
        if (!a) return null;
        const b = vecOf(1);
        if (!b) return null;
        return bundle(a.map((av) => b.map((bv) => mul(av, bv))));
      }
      case 'trace': {
        const m = matOf(0);
        if (!m) return null;
        if (m.R !== m.C) return this.unsup(e, `mat.trace : carrée exigée — [${m.R},${m.C}]`);
        return this.pairwiseSum(m.rows.map((row, i) => row[i]), e);
      }
      case 'add': case 'sub': {
        const A = matOf(0);
        if (!A) return null;
        const B = matOf(1);
        if (!B) return null;
        if (A.R !== B.R || A.C !== B.C) return this.unsup(e, `mat.${field} : axes ≠`);
        const o = field === 'add' ? '+' : '-';
        return bundle(A.rows.map((ar, i) => ar.map((av, j) => this.node({ op: 'bin', o }, [av, B.rows[i][j]], e, 'propagate'))));
      }
      case 'scale': {
        const m = matOf(0);
        if (!m) return null;
        const s = this.expr(args[1].value, env);
        if (s === null) return null;
        if (this.isBundleNode(s)) return this.unsup(args[1], 'mat.scale : scalaire attendu');
        if (this.decOf.has(s)) return this.unsup(args[1], 'mat.scale : scalaire décimal — toFloat (A11)');
        const sv = this.sampled(s, e);
        return bundle(m.rows.map((row) => row.map((x) => mul(x, sv))));
      }
      case 'norm': {
        // L2/Frobenius : √(Σ pairwise x²) — carré+racine, dimension préservée (§5.2 (a))
        const x0 = this.expr(args[0].value, env);
        if (x0 === null) return null;
        const outer = this.recordParts(x0);
        let flat: number[] | null = null;
        if (outer && outer.deps.some((d) => this.isBundleNode(d))) {
          const m = this.matParts(x0, 'norm', args[0]);
          if (!m) return null;
          flat = m.rows.flat();
        } else {
          flat = vecOf(0);
          if (!flat) return null;
        }
        // [R23-F3] dlapy2 : la somme de carres NUE rendait un vecteur NON nul de norme
        // NULLE (1e-170 -> 0.0) et un vecteur FINI de norme INFINIE (1e155 -> +Inf) ; mx=0 -> 0
        const absF = (x: number): number => this.node({ op: 'math', fn: 'abs' }, [x], e, 'propagate');
        let mxN = absF(flat[0]);
        for (let i2 = 1; i2 < flat.length; i2++) mxN = this.node({ op: 'math', fn: 'max' }, [mxN, absF(flat[i2])], e, 'absorb');
        const scl = this.pairwiseSum(flat.map((x) => { const q2 = this.node({ op: 'bin', o: '/' }, [x, mxN], e, 'propagate'); return mul(q2, q2); }), e);
        const nrm = this.node({ op: 'bin', o: '*' }, [mxN, this.node({ op: 'math', fn: 'sqrt' }, [scl], e, 'propagate')], e, 'propagate');
        // [R24-F3] la branche mx=0 rend un zéro MASQUÉ (Σ 0·x) et non une CONSTANTE : le
        // max étant na-SKIPPING au nœud, mat.norm([0, na]) rendait 0 — « inconnu » devenu
        // « exactement zéro » ; le zéro masqué laisse le na traverser
        const zeroMx = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), mxN], e, 'propagate'), this.cst(0, e)], e, 'absorb');
        const zeroMasked = this.pairwiseSum(flat.map((x) => mul(this.cst(0, e), x)), e);
        return this.node({ op: 'select' }, [zeroMx, zeroMasked, nrm], e, 'propagate');
      }
      case 'at': {
        const m = matOf(0);
        if (!m) return null;
        const i = this.expr(args[1].value, env);
        const j = this.expr(args[2].value, env);
        if (i === null || j === null) return null;
        const NA = this.cst(NaN, e);
        let acc: number = NA;
        for (let r = 0; r < m.R; r++) {
          for (let c = 0; c < m.C; c++) {
            const hit = this.node({ op: 'logic', o: 'and' }, [
              this.node({ op: 'cmp', o: '==' }, [this.sampled(i, e), this.cst(r, e)], e, 'propagate'),
              this.node({ op: 'cmp', o: '==' }, [this.sampled(j, e), this.cst(c, e)], e, 'propagate'),
            ], e, 'propagate');
            acc = this.node({ op: 'select' }, [hit, m.rows[r][c], acc], e, 'propagate');
          }
        }
        return acc;
      }
      // ── S9b : factorisations LU-famille (§5.2) — pivot PARTIEL, départage LEXICAL
      //    (strict > garde le plus bas indice), échanges VIRTUELS par chaînes select,
      //    drapeau ok + sorties na (jamais une exception). ──
      case 'det': case 'lu': case 'inv': case 'solve': {
        const m = matOf(0);
        if (!m) return null;
        if (m.R !== m.C) return this.unsup(e, `mat.${field} : carrée exigée`);
        const lu = this.luDecomp(m.rows, e);
        const NA = this.cst(NaN, e);
        const sel = (c: number, a: number, b: number): number => this.node({ op: 'select' }, [c, a, b], e, 'propagate');
        if (field === 'det') {
          // det = signe × Π U[k][k] (chaîne séquentielle épinglée) — singulière → 0, na → na
          let p = lu.sign;
          for (let k = 0; k < m.R; k++) p = mul(p, lu.U[k][k]);
          return p;
        }
        if (field === 'lu') {
          return this.recordNode(['l', 'u', 'p', 'ok'], [bundle(lu.L), bundle(lu.U), vecB(lu.perm), lu.ok], e);
        }
        if (field === 'solve') {
          const b = vecOf(1);
          if (!b) return null;
          if (b.length !== m.R) return this.unsup(e, `mat.solve : b de longueur ${b.length} ≠ ${m.R}`);
          const x = this.luSolve(lu, b, e);
          return this.recordNode(['x', 'ok'], [vecB(x.map((xi) => sel(lu.ok, xi, NA))), lu.ok], e);
        }
        // inv : résoudre pour chaque vecteur de base — colonnes de l'inverse
        const cols: number[][] = [];
        for (let j = 0; j < m.R; j++) {
          const ej = Array.from({ length: m.R }, (_, i) => this.cst(i === j ? 1 : 0, e));
          cols.push(this.luSolve(lu, ej, e));
        }
        const invRows = Array.from({ length: m.R }, (_, i) => Array.from({ length: m.R }, (_, j) => sel(lu.ok, cols[j][i], NA)));
        return this.recordNode(['m', 'ok'], [bundle(invRows), lu.ok], e);
      }
      case 'solveTri': {
        const m = matOf(0);
        if (!m) return null;
        if (m.R !== m.C) return this.unsup(e, 'mat.solveTri : carrée exigée');
        const b = vecOf(1);
        if (!b) return null;
        if (b.length !== m.R) return this.unsup(e, `mat.solveTri : b de longueur ${b.length} ≠ ${m.R}`);
        const uv = this.constOf(this.expr(args[2].value, env) ?? -1);
        if (uv !== 0 && uv !== 1) return this.unsup(args[2], 'mat.solveTri : upper = littéral 0 | 1');
        const NA = this.cst(NaN, e);
        const Z = this.cst(0, e);
        const sel = (c: number, a: number, b2: number): number => this.node({ op: 'select' }, [c, a, b2], e, 'propagate');
        const bit = (x: number): number => this.node({ op: 'nz' }, [x, Z], e, 'absorb');
        let ok = this.cst(1, e);
        for (let i = 0; i < m.R; i++) ok = this.node({ op: 'logic', o: 'and' }, [ok, bit(this.node({ op: 'cmp', o: '!=' }, [m.rows[i][i], Z], e, 'propagate'))], e, 'propagate');
        const x: number[] = new Array(m.R);
        const order = uv === 0 ? Array.from({ length: m.R }, (_, i) => i) : Array.from({ length: m.R }, (_, i) => m.R - 1 - i);
        for (const i of order) {
          const terms: number[] = [];
          for (const j of order) {
            if (j === i) break;
            terms.push(mul(m.rows[i][j], x[j]));
          }
          const rhs = this.node({ op: 'bin', o: '-' }, [b[i], this.pairwiseSum(terms, e)], e, 'propagate');
          x[i] = this.node({ op: 'bin', o: '/' }, [rhs, m.rows[i][i]], e, 'propagate');
        }
        return this.recordNode(['x', 'ok'], [vecB(x.map((xi) => sel(ok, xi, NA))), ok], e);
      }
      case 'chol': {
        const m = matOf(0);
        if (!m) return null;
        if (m.R !== m.C) return this.unsup(e, 'mat.chol : carrée exigée');
        const NA = this.cst(NaN, e);
        const Z = this.cst(0, e);
        const sel = (c: number, a: number, b2: number): number => this.node({ op: 'select' }, [c, a, b2], e, 'propagate');
        const bit = (x: number): number => this.node({ op: 'nz' }, [x, Z], e, 'absorb');
        const L: number[][] = Array.from({ length: m.R }, () => new Array(m.R).fill(Z));
        let ok = this.cst(1, e);
        for (let j = 0; j < m.R; j++) {
          const sq = this.node({ op: 'bin', o: '-' }, [m.rows[j][j], this.pairwiseSum(L[j].slice(0, j).map((v) => mul(v, v)), e)], e, 'propagate');
          ok = this.node({ op: 'logic', o: 'and' }, [ok, bit(this.node({ op: 'cmp', o: '>' }, [sq, Z], e, 'propagate'))], e, 'propagate');
          L[j][j] = this.node({ op: 'math', fn: 'sqrt' }, [sq], e, 'propagate');
          for (let i = j + 1; i < m.R; i++) {
            const dot = this.pairwiseSum(Array.from({ length: j }, (_, k) => mul(L[i][k], L[j][k])), e);
            L[i][j] = this.node({ op: 'bin', o: '/' }, [this.node({ op: 'bin', o: '-' }, [m.rows[i][j], dot], e, 'propagate'), L[j][j]], e, 'propagate');
          }
        }
        const outRows = L.map((row) => row.map((v) => sel(ok, v, NA)));
        return this.recordNode(['l', 'ok'], [bundle(outRows), ok], e);
      }
      case 'qr': case 'lstsq': {
        // §5.2 : Householder — v = x − α·e1, α = −sign(x0)·‖x‖ (signe STABLE par select),
        // H = I − β v vᵀ appliqué colonne par colonne ; garde ‖v‖² = 0 ⇒ réflexion identité.
        const m = matOf(0);
        if (!m) return null;
        if (m.R < m.C) return this.unsup(e, `mat.${field} : R ≥ C exigé`);
        const Z = this.cst(0, e);
        const NA = this.cst(NaN, e);
        const sel = (c: number, a: number, b2: number): number => this.node({ op: 'select' }, [c, a, b2], e, 'propagate');
        const bit = (x: number): number => this.node({ op: 'nz' }, [x, Z], e, 'absorb');
        const sub2 = (a: number, b2: number): number => this.node({ op: 'bin', o: '-' }, [a, b2], e, 'propagate');
        const div2 = (a: number, b2: number): number => this.node({ op: 'bin', o: '/' }, [a, b2], e, 'propagate');
        const sqrtN = (x: number): number => this.node({ op: 'math', fn: 'sqrt' }, [x], e, 'propagate');
        const M: number[][] = m.rows.map((r2) => r2.slice());
        let y: number[] | null = null;
        if (field === 'lstsq') {
          y = vecOf(1);
          if (!y) return null;
          if (y.length !== m.R) return this.unsup(e, `mat.lstsq : y de longueur ${y.length} ≠ ${m.R}`);
          y = y.slice();
        }
        const Q: number[][] | null = field === 'qr'
          ? Array.from({ length: m.R }, (_, i) => Array.from({ length: m.R }, (_, j) => this.cst(i === j ? 1 : 0, e)))
          : null;
        for (let k = 0; k < m.C; k++) {
          const x0 = M[k][k];
          const nrm = sqrtN(this.pairwiseSum(Array.from({ length: m.R - k }, (_, t) => mul(M[k + t][k], M[k + t][k])), e));
          const alpha = sel(bit(this.node({ op: 'cmp', o: '>=' }, [x0, Z], e, 'propagate')), this.node({ op: 'neg' }, [nrm], e, 'propagate'), nrm);
          const v: number[] = Array.from({ length: m.R - k }, (_, t) => (t === 0 ? sub2(x0, alpha) : M[k + t][k]));
          const vtv = this.pairwiseSum(v.map((vi) => mul(vi, vi)), e);
          const degenerate = bit(this.node({ op: 'cmp', o: '==' }, [vtv, Z], e, 'propagate'));
          const beta = sel(degenerate, Z, div2(this.cst(2, e), vtv));
          const applyCol = (col: number[]): number[] => {
            const dot = this.pairwiseSum(v.map((vi, t) => mul(vi, col[t])), e);
            const bd = mul(beta, dot);
            return col.map((cv, t) => sub2(cv, mul(v[t], bd)));
          };
          for (let j = k; j < m.C; j++) {
            const seg = applyCol(Array.from({ length: m.R - k }, (_, t) => M[k + t][j]));
            for (let t = 0; t < seg.length; t++) M[k + t][j] = seg[t];
          }
          if (y) {
            const seg = applyCol(Array.from({ length: m.R - k }, (_, t) => (y as number[])[k + t]));
            for (let t = 0; t < seg.length; t++) y[k + t] = seg[t];
          }
          if (Q) {
            // Q ← Q·Hᵀ = Q·H : appliquer la réflexion aux LIGNES tronquées de Q (colonnes k..)
            for (let i = 0; i < m.R; i++) {
              const seg = applyCol(Array.from({ length: m.R - k }, (_, t) => Q[i][k + t]));
              for (let t = 0; t < seg.length; t++) Q[i][k + t] = seg[t];
            }
          }
        }
        // [R20-F2→R21-F5] ok = plein rang par COLONNE : |r_kk| > 16·max(R,C)·2⁻⁵²·‖a_k‖ —
        // le sinus de l'angle entre la colonne k et le span des précédentes. Historique :
        // le ==0 exact ratait un pivot Householder à 4.4e-16 (colonnes IDENTIQUES, β~1e13
        // sous ok=1) ; un 1e-12·max|r_jj| SUR-rejetait (diag(1,1e-12) inversible déclarée
        // singulière, design [prix, bps] → β=na sous le seul ré-échelonnement d'une
        // colonne) ; et eps·max|r_jj| SOUS-rejetait — R21 a PROUVÉ qu'aucun seuil sur la
        // diagonale normalisée GLOBALEMENT ne sépare le rang d'un QR non pivoté (paire :
        // singulière EXACTE [[1,7],[3,21]] ratio 2.25e-15 CONTRE plein-rang
        // [[1,0],[1,1e-15]] ratio 5.0e-16 — ordre INVERSÉ). Normalisé par SA colonne, la
        // paire se sépare (3.2e-16 vs 0.707), la famille col2=c·col1 meurt à tout c (le
        // bruit Householder est ~eps·‖a_k‖) et le mauvais échelonnement ne sur-rejette
        // plus. ‖a_k‖ prises sur la matrice D'ORIGINE (m.rows — M est muté en place).
        // Marges mesurées ≥ 20×. Le rank-revealing complet (pivotage/SVD) reste
        // prescrit-absent, consigné owner (§5.2).
        const absD = (dv: number): number => this.node({ op: 'math', fn: 'abs' }, [dv], e, 'propagate');
        // [R22-F1] ‖a_k‖ MISE À L'ÉCHELLE (dlapy2) : la somme de carrés NUE underflowait —
        // colonne ~1e-200 ⇒ ‖a‖² = 0 exact ⇒ le test redevenait le ==0 pré-R20 (β servi sur
        // une singulière EXACTE, et ±Inf sous ok=1 dès c~1e-140, l'overflow de beta=2/vtv
        // passant tout seuil fini). mx = max|a_ik| en PREMIÈRE puissance ; mx=0 ⇒ NaN ⇒
        // ok=0 (colonne nulle). ∧ |r_kk| FINI par colonne.
        const colNorms: number[] = Array.from({ length: m.C }, (_, k) => {
          let mx = absD(m.rows[0][k]);
          for (let i2 = 1; i2 < m.R; i2++) mx = this.node({ op: 'math', fn: 'max' }, [mx, absD(m.rows[i2][k])], e, 'absorb');
          const scaled = this.pairwiseSum(Array.from({ length: m.R }, (_, i2) => { const q2 = div2(m.rows[i2][k], mx); return mul(q2, q2); }), e);
          return this.node({ op: 'bin', o: '*' }, [mx, sqrtN(scaled)], e, 'propagate');
        });
        const rankC = this.cst(16 * Math.max(m.R, m.C) * 2.220446049250313e-16, e);
        const infQ = this.cst(Infinity, e);
        let ok = this.cst(1, e);
        for (let k = 0; k < m.C; k++) {
          const okK = this.node({ op: 'logic', o: 'and' }, [
            this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'bin', o: '*' }, [colNorms[k], rankC], e, 'propagate'), absD(M[k][k])], e, 'propagate'),
            this.node({ op: 'cmp', o: '<' }, [absD(M[k][k]), infQ], e, 'propagate'),
          ], e, 'propagate');
          ok = this.node({ op: 'logic', o: 'and' }, [ok, bit(okK)], e, 'propagate');
        }
        if (field === 'qr') {
          const Rr = Array.from({ length: m.R }, (_, i) => Array.from({ length: m.C }, (_, j) => (j >= i ? M[i][j] : Z)));
          return this.recordNode(['q', 'r', 'ok'], [bundle(Q as number[][]), bundle(Rr), ok], e);
        }
        // lstsq : R·β = (Qᵀy)[0..C) — substitution arrière
        const x: number[] = new Array(m.C);
        for (let i = m.C - 1; i >= 0; i--) {
          const terms = Array.from({ length: m.C - 1 - i }, (_, t) => mul(M[i][i + 1 + t], x[i + 1 + t]));
          x[i] = div2(sub2((y as number[])[i], this.pairwiseSum(terms, e)), M[i][i]);
        }
        return this.recordNode(['beta', 'ok'], [vecB(x.map((xi) => sel(ok, xi, NA))), ok], e);
      }
      case 'eigSym': {
        // §5.2 : Jacobi CYCLIQUE — lit la partie SYMÉTRIQUE (A+Aᵀ)/2 (sémantique épinglée) ;
        // rotation gardée (a_pq = 0 ⇒ identité) ; maxIter balayages figés ; converged =
        // Σ hors-diag² < 1e-18 (claim) ; le meilleur itéré au plafond.
        const m = matOf(0);
        if (!m) return null;
        if (m.R !== m.C) return this.unsup(e, 'mat.eigSym : carrée exigée');
        const it = this.constOf(this.expr(args[1].value, env) ?? -1);
        if (it === null || !Number.isInteger(it) || it < 1 || it > 64) return this.unsup(args[1], 'mat.eigSym : maxIter = entier 1..64 const-foldé');
        const Z = this.cst(0, e);
        const half = this.cst(0.5, e);
        const one = this.cst(1, e);
        const sel = (c: number, a: number, b2: number): number => this.node({ op: 'select' }, [c, a, b2], e, 'propagate');
        const bit = (x: number): number => this.node({ op: 'nz' }, [x, Z], e, 'absorb');
        const add2 = (a: number, b2: number): number => this.node({ op: 'bin', o: '+' }, [a, b2], e, 'propagate');
        const sub2 = (a: number, b2: number): number => this.node({ op: 'bin', o: '-' }, [a, b2], e, 'propagate');
        const div2 = (a: number, b2: number): number => this.node({ op: 'bin', o: '/' }, [a, b2], e, 'propagate');
        const sqrtN = (x: number): number => this.node({ op: 'math', fn: 'sqrt' }, [x], e, 'propagate');
        const absN = (x: number): number => this.node({ op: 'math', fn: 'abs' }, [x], e, 'propagate');
        const R = m.R;
        let A2: number[][] = Array.from({ length: R }, (_, i) => Array.from({ length: R }, (_, j) => mul(half, add2(m.rows[i][j], m.rows[j][i]))));
        const V: number[][] = Array.from({ length: R }, (_, i) => Array.from({ length: R }, (_, j) => this.cst(i === j ? 1 : 0, e)));
        for (let sweep = 0; sweep < it; sweep++) {
          for (let p = 0; p < R - 1; p++) {
            for (let q = p + 1; q < R; q++) {
              const apq = A2[p][q];
              const zero = bit(this.node({ op: 'cmp', o: '==' }, [apq, Z], e, 'propagate'));
              const tau = div2(sub2(A2[q][q], A2[p][p]), mul(this.cst(2, e), apq));
              const sgn = sel(bit(this.node({ op: 'cmp', o: '>=' }, [tau, Z], e, 'propagate')), one, this.cst(-1, e));
              const t = sel(zero, Z, div2(sgn, add2(absN(tau), sqrtN(add2(one, mul(tau, tau))))));
              const c = div2(one, sqrtN(add2(one, mul(t, t))));
              const s = mul(t, c);
              const An: number[][] = A2.map((row) => row.slice());
              for (let i = 0; i < R; i++) {
                An[i][p] = sub2(mul(c, A2[i][p]), mul(s, A2[i][q]));
                An[i][q] = add2(mul(s, A2[i][p]), mul(c, A2[i][q]));
              }
              for (let j = 0; j < R; j++) {
                const rp = An[p][j];
                const rq = An[q][j];
                An[p][j] = sub2(mul(c, rp), mul(s, rq));
                An[q][j] = add2(mul(s, rp), mul(c, rq));
              }
              A2 = An;
              for (let i = 0; i < R; i++) {
                const vp = V[i][p];
                const vq = V[i][q];
                V[i][p] = sub2(mul(c, vp), mul(s, vq));
                V[i][q] = add2(mul(s, vp), mul(c, vq));
              }
            }
          }
        }
        // R19 : le seuil de convergence était l'ABSOLU `Σ hors-diag² < 1e-18` — sur une
        // quantité en λ², donc cassé DANS LES DEUX SENS par un simple changement d'échelle.
        // Faux VERT : la même matrice ×1e-10 rend converged=1 dès maxIter=1, avec 7.46 % / 0.93 %
        // / 0.31 % d'erreur relative sur les valeurs propres (à λ=1 le drapeau discriminait :
        // 0 à maxIter 1-2, 1 à 3). Faux ROUGE sur un programme ORDINAIRE : une covariance de
        // prix `[[close·close, …], …]` (entrées ~4e8, rang 1, donc diagonalisable exactement)
        // rend converged=0 même à maxIter=6. Contrairement à `opt.*`, ce 1e-18 est INTERNE et
        // invisible : l'utilisateur ne peut ni le connaître ni le régler. Le juge honnête est
        // RELATIF — `Σ hors-diag² < 1e-18 · Σ A²` — c'est-à-dire « la masse hors-diagonale est
        // négligeable devant la masse totale », un critère sans dimension et invariant d'échelle.
        // [R20-F3] SANS plancher : max(1e-300, ·) réinstaurait l'ABSOLU sous |A| ≲ 1e-150
        // (vert à 2.18 % d'erreur là où l'échelle 1 dit rouge — même matrice, même maxIter).
        // Et le test se fait sur (A/m∞)² : les CARRÉS underflowent 150 décades avant la
        // première puissance (1e-200² = 0 exact), un « Σ A² == 0 ⇒ zéro » nu bénirait une
        // matrice NON nulle ; normaliser par m∞ = max|a_ij| rend le verdict identique dans
        // la plage normale (les deux côtés ÷ m∞²) et juste dans les bandes under/overflow.
        // m∞ = 0 ⟺ matrice réellement ZÉRO ⇒ déjà diagonale, converged = 1
        const absE = (av: number): number => this.node({ op: 'math', fn: 'abs' }, [av], e, 'propagate');
        let mInf = absE(A2[0][0]);
        for (let i = 0; i < R; i++) for (let j = 0; j < R; j++) {
          if (i === 0 && j === 0) continue;
          mInf = this.node({ op: 'math', fn: 'max' }, [mInf, absE(A2[i][j])], e, 'absorb');
        }
        // [R21-F3] critère de Rutishauser PAR PAIRE : |a_pq| ≤ 1e-9·√|a_pp|·√|a_qq| — la
        // masse de Frobenius GLOBALE (même normalisée) était AVEUGLE aux sous-blocs de
        // faible variance : sur une covMat prix+rendements réaliste, λ du bloc fausses de
        // 16.5 % sous vert, le drapeau étant piloté par la variance d'une colonne SANS
        // RAPPORT (mesuré : bloc byte-identique, verdict retourné par le seul coin).
        // PREMIÈRE puissance (√·√ — jamais le produit des carrés : underflow 150 décades
        // plus tôt, F3 R20) ; paire à diagonale nulle : 0 ≤ 0 ⇒ la matrice ZÉRO converge
        // sans branche à part ; ∧ m∞ FINI (une entrée ±∞/NaN ne sort jamais certifiée)
        const sqA = (v9: number): number => sqrtN(absE(v9));
        let pairsOk = one;
        for (let i = 0; i < R; i++) for (let j = i + 1; j < R; j++) {
          const rhs = this.node({ op: 'bin', o: '*' }, [this.cst(1e-9, e), mul(sqA(A2[i][i]), sqA(A2[j][j]))], e, 'propagate');
          pairsOk = this.node({ op: 'logic', o: 'and' }, [pairsOk, this.node({ op: 'cmp', o: '>=' }, [rhs, absE(A2[i][j])], e, 'propagate')], e, 'propagate');
        }
        const converged = this.node({ op: 'nz' }, [this.node({ op: 'logic', o: 'and' }, [pairsOk,
          this.node({ op: 'cmp', o: '<' }, [mInf, this.cst(Infinity, e)], e, 'propagate')], e, 'propagate'), this.cst(0, e)], e, 'absorb');
        return this.recordNode(['values', 'vectors', 'converged'], [vecB(A2.map((row, i) => row[i])), bundle(V), converged], e);
      }
      case 'fft': {
        // §5.3 : radix-2 DIT — permutation bit-reverse STATIQUE, log2N étages de papillons,
        // twiddles cos/sin(−2πj/len) det-math sur CONSTANTES (jamais pliés — I7)
        const xs = vecOf(0);
        if (!xs) return null;
        const N = xs.length;
        if ((N & (N - 1)) !== 0) return this.unsup(args[0], `mat.fft : N = ${N} n'est pas une puissance de 2`);
        const add2 = (a: number, b2: number): number => this.node({ op: 'bin', o: '+' }, [a, b2], e, 'propagate');
        const sub2 = (a: number, b2: number): number => this.node({ op: 'bin', o: '-' }, [a, b2], e, 'propagate');
        const rev = (i: number, bits: number): number => {
          let r2 = 0;
          for (let b2 = 0; b2 < bits; b2++) r2 = (r2 << 1) | ((i >> b2) & 1);
          return r2;
        };
        // log2 ENTIER par boucle de bits (union merge : le lint det-math du tier autoritaire
        // interdit Math.log2 — N est 2^k vérifié, la structure compile-time doit être
        // déterministe cross-machine sans transcendantale)
        let bits = 0;
        while ((1 << bits) < N) bits++;
        const re: number[] = Array.from({ length: N }, (_, i) => xs[rev(i, bits)]);
        const im: number[] = Array.from({ length: N }, () => this.cst(0, e));
        for (let len = 2; len <= N; len <<= 1) {
          for (let start = 0; start < N; start += len) {
            for (let j = 0; j < len / 2; j++) {
              const ang = (-2 * Math.PI * j) / len;
              const wr = this.node({ op: 'math', fn: 'cos' }, [this.cst(ang, e)], e, 'propagate');
              const wi = this.node({ op: 'math', fn: 'sin' }, [this.cst(ang, e)], e, 'propagate');
              const a = start + j;
              const b2 = start + j + len / 2;
              const tr = sub2(mul(re[b2], wr), mul(im[b2], wi));
              const ti = add2(mul(re[b2], wi), mul(im[b2], wr));
              const ar = re[a];
              const ai = im[a];
              re[a] = add2(ar, tr);
              im[a] = add2(ai, ti);
              re[b2] = sub2(ar, tr);
              im[b2] = sub2(ai, ti);
            }
          }
        }
        return this.recordNode(['re', 'im'], [vecB(re), vecB(im)], e);
      }
      default:
        return this.unsup(e, `« mat.${field} » est inconnu (S9)`);
    }
  }

  /** LU à pivot PARTIEL, départage LEXICAL (strict > ⇒ plus bas indice sur ex æquo) —
   * échanges VIRTUELS par chaînes select (déplié comme les réseaux de tri) ; L unit-diag,
   * U triangulaire (sous-diagonale = 0 exacte) ; perm = trace runtime de la permutation ;
   * ok = tous pivots ≠ 0 (na-pivot → 0 par Kleene) ; sign = parité des échanges. §5.2. */
  private luDecomp(A: readonly (readonly number[])[], e: { from: number; to: number }): { L: number[][]; U: number[][]; perm: number[]; steps: Array<{ k: number; preds: number[] }>; sign: number; ok: number } {
    const R = A.length;
    const Z = this.cst(0, e);
    const mul = (a: number, b: number): number => this.node({ op: 'bin', o: '*' }, [a, b], e, 'propagate');
    const sel = (c: number, a: number, b: number): number => this.node({ op: 'select' }, [c, a, b], e, 'propagate');
    const bit = (x: number): number => this.node({ op: 'nz' }, [x, Z], e, 'absorb');
    const abs = (x: number): number => this.node({ op: 'math', fn: 'abs' }, [x], e, 'propagate');
    const M: number[][] = A.map((r) => r.slice());
    const L: number[][] = Array.from({ length: R }, (_, i) => Array.from({ length: R }, (_, j) => this.cst(i === j ? 1 : 0, e)));
    let perm: number[] = Array.from({ length: R }, (_, i) => this.cst(i, e));
    let sign = this.cst(1, e);
    let ok = this.cst(1, e);
    const steps: Array<{ k: number; preds: number[] }> = [];
    for (let k = 0; k < R; k++) {
      let bestMag = abs(M[k][k]);
      let bestIdx: number = this.cst(k, e);
      for (let i = k + 1; i < R; i++) {
        const mag = abs(M[i][k]);
        const better = bit(this.node({ op: 'cmp', o: '>' }, [mag, bestMag], e, 'propagate'));
        bestMag = sel(better, mag, bestMag);
        bestIdx = sel(better, this.cst(i, e), bestIdx);
      }
      const preds: number[] = [];
      for (let i = k + 1; i < R; i++) preds[i] = bit(this.node({ op: 'cmp', o: '==' }, [bestIdx, this.cst(i, e)], e, 'propagate'));
      steps.push({ k, preds });
      const swapRows = (rows: number[][], loJ: number, hiJ: number): void => {
        const oldK = rows[k].slice();
        for (let j = loJ; j < hiJ; j++) {
          let acc = rows[k][j];
          for (let i = k + 1; i < R; i++) acc = sel(preds[i], rows[i][j], acc);
          rows[k][j] = acc;
        }
        for (let i = k + 1; i < R; i++) for (let j = loJ; j < hiJ; j++) rows[i][j] = sel(preds[i], oldK[j], rows[i][j]);
      };
      swapRows(M, 0, R);
      if (k > 0) swapRows(L, 0, k); // les facteurs déjà calculés suivent la permutation
      {
        const oldK = perm[k];
        let acc = oldK;
        for (let i = k + 1; i < R; i++) acc = sel(preds[i], perm[i], acc);
        for (let i = k + 1; i < R; i++) perm[i] = sel(preds[i], oldK, perm[i]);
        perm[k] = acc;
      }
      const swapped = bit(this.node({ op: 'cmp', o: '!=' }, [bestIdx, this.cst(k, e)], e, 'propagate'));
      sign = sel(swapped, this.node({ op: 'neg' }, [sign], e, 'propagate'), sign);
      ok = this.node({ op: 'logic', o: 'and' }, [ok, bit(this.node({ op: 'cmp', o: '!=' }, [M[k][k], Z], e, 'propagate'))], e, 'propagate');
      for (let i = k + 1; i < R; i++) {
        const f = this.node({ op: 'bin', o: '/' }, [M[i][k], M[k][k]], e, 'propagate');
        L[i][k] = f;
        for (let j = k; j < R; j++) M[i][j] = this.node({ op: 'bin', o: '-' }, [M[i][j], mul(f, M[k][j])], e, 'propagate');
      }
    }
    const U: number[][] = Array.from({ length: R }, (_, i) => Array.from({ length: R }, (_, j) => (j >= i ? M[i][j] : Z)));
    return { L, U, perm, steps, sign, ok };
  }

  /** résout A·x = b via une décomposition luDecomp : b PERMUTÉ (mêmes échanges virtuels),
   * substitution avant (L unit-diag) puis arrière (U) — sommes pairwise épinglées. */
  private luSolve(lu: { L: number[][]; U: number[][]; steps: Array<{ k: number; preds: number[] }> }, b: readonly number[], e: { from: number; to: number }): number[] {
    const R = b.length;
    const sel = (c: number, a: number, b2: number): number => this.node({ op: 'select' }, [c, a, b2], e, 'propagate');
    const mul = (a: number, b2: number): number => this.node({ op: 'bin', o: '*' }, [a, b2], e, 'propagate');
    const pb = b.slice();
    for (const { k, preds } of lu.steps) {
      const oldK = pb[k];
      let acc = oldK;
      for (let i = k + 1; i < R; i++) acc = sel(preds[i], pb[i], acc);
      for (let i = k + 1; i < R; i++) pb[i] = sel(preds[i], oldK, pb[i]);
      pb[k] = acc;
    }
    const y: number[] = new Array(R);
    for (let i = 0; i < R; i++) {
      const terms = Array.from({ length: i }, (_, j) => mul(lu.L[i][j], y[j]));
      y[i] = this.node({ op: 'bin', o: '-' }, [pb[i], this.pairwiseSum(terms, e)], e, 'propagate');
    }
    const x: number[] = new Array(R);
    for (let i = R - 1; i >= 0; i--) {
      const terms = Array.from({ length: R - 1 - i }, (_, t) => mul(lu.U[i][i + 1 + t], x[i + 1 + t]));
      x[i] = this.node({ op: 'bin', o: '/' }, [this.node({ op: 'bin', o: '-' }, [y[i], this.pairwiseSum(terms, e)], e, 'propagate'), lu.U[i][i]], e, 'propagate');
    }
    return x;
  }

  /** ── S9c : WELFORD épinglé (§5.3) — récurrence FIXE (jamais one-pass Σx²−(Σx)²/n,
   * jamais Kahan) : d = x−M ; M += d/(k+1) ; S += d·(x−M_nouveau). Population. ── */
  private welfordMS(xs: readonly number[], at: { from: number; to: number }): { M: number; S: number } {
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], at, 'propagate');
    let M = xs[0];
    let S = this.cst(0, at);
    for (let k = 1; k < xs.length; k++) {
      const d = bin('-', xs[k], M);
      M = bin('+', M, bin('/', d, this.cst(k + 1, at)));
      S = bin('+', S, bin('*', d, bin('-', xs[k], M)));
    }
    return { M, S };
  }

  /** co-moment de Welford (ordre de mise à jour ÉPINGLÉ) : dx = x−Mx ; Mx += dx/(k+1) ;
   * dy = y−My ; My += dy/(k+1) ; C += dx·(y−My_nouveau). */
  /** [R24] r de Pearson NORMALISÉ puis CLAMPÉ. Normalisation = décalage par le PREMIER
   * élément + division par le m∞ du DÉCALÉ, par série — r est EXACTEMENT invariant par
   * décalage-échelle, et la précision devient relative au SPREAD, pas au niveau (la
   * division par un m∞ de niveau arrondissait chaque donnée à ulp(1)·niveau/spread —
   * F4-R24 : 33× l'erreur du stdev à niveau 1e3). Clamp à [−1,1] par SELECT — jamais
   * math.min/max, dont le nœud DAG est na-SKIPPING (F1/F3-R24) : r>1 d'un ULP rendait
   * t=NaN, p=NaN sur une paire affine à prix 100. Série constante ⇒ m∞=0 ⇒ 0/0 ⇒ na
   * (variance nulle, comme avant) ; tout na d'entrée traverse. */
  private pearsonR(xs: readonly number[], ys: readonly number[], e: { from: number; to: number }): number {
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
    const absv = (v: number): number => this.node({ op: 'math', fn: 'abs' }, [v], e, 'propagate');
    const sq = (v: number): number => this.node({ op: 'math', fn: 'sqrt' }, [v], e, 'propagate');
    const nC2 = this.cst(xs.length, e);
    const norm = (zs: readonly number[]): number[] => {
      const sh = zs.map((z) => bin('-', z, zs[0]));
      let mx = absv(sh[0]);
      for (let i2 = 1; i2 < sh.length; i2++) mx = this.node({ op: 'math', fn: 'max' }, [mx, absv(sh[i2])], e, 'absorb');
      return sh.map((v) => bin('/', v, mx));
    };
    const xn = norm(xs);
    const yn = norm(ys);
    const cov = bin('/', this.welfordCo(xn, yn, e).C, nC2);
    const vx = bin('/', this.welfordMS(xn, e).S, nC2);
    const vy = bin('/', this.welfordMS(yn, e).S, nC2);
    const r0 = bin('/', cov, bin('*', sq(vx), sq(vy)));
    const bit2 = (x: number): number => this.node({ op: 'nz' }, [x, this.cst(0, e)], e, 'absorb');
    const sel2 = (c: number, a: number, b: number): number => this.node({ op: 'select' }, [c, a, b], e, 'propagate');
    const one2 = this.cst(1, e);
    const rHi = sel2(bit2(this.node({ op: 'cmp', o: '<' }, [one2, r0], e, 'propagate')), one2, r0);
    return sel2(bit2(this.node({ op: 'cmp', o: '<' }, [rHi, this.cst(-1, e)], e, 'propagate')), this.cst(-1, e), rHi);
  }

  private welfordCo(xs: readonly number[], ys: readonly number[], at: { from: number; to: number }): { Mx: number; My: number; C: number } {
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], at, 'propagate');
    let Mx = xs[0];
    let My = ys[0];
    let C = this.cst(0, at);
    for (let k = 1; k < xs.length; k++) {
      const kc = this.cst(k + 1, at);
      const dx = bin('-', xs[k], Mx);
      Mx = bin('+', Mx, bin('/', dx, kc));
      const dy = bin('-', ys[k], My);
      My = bin('+', My, bin('/', dy, kc));
      C = bin('+', C, bin('*', dx, bin('-', ys[k], My)));
    }
    return { Mx, My, C };
  }

  /** erf par l'approx RATIONNELLE ÉPINGLÉE (A&S 7.1.26, Horner, exp gelé) — les coefficients
   * et l'ordre d'évaluation SONT l'artefact I7 (§5.3/§9). */
  private erfChain(x: number, at: { from: number; to: number }): number {
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], at, 'propagate');
    const C = (v: number): number => this.cst(v, at);
    const ax = this.node({ op: 'math', fn: 'abs' }, [x], at, 'propagate');
    const t = bin('/', C(1), bin('+', C(1), bin('*', C(0.3275911), ax)));
    // Horner : t·(a1 + t·(a2 + t·(a3 + t·(a4 + t·a5))))
    let poly: number = C(1.061405429);
    for (const a of [-1.453152027, 1.421413741, -0.284496736, 0.254829592]) poly = bin('+', C(a), bin('*', t, poly));
    poly = bin('*', t, poly);
    const em = this.node({ op: 'math', fn: 'exp' }, [this.node({ op: 'neg' }, [bin('*', ax, ax)], at, 'propagate')], at, 'propagate');
    const pos = bin('-', C(1), bin('*', poly, em));
    const nonNeg = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '>=' }, [x, C(0)], at, 'propagate'), C(0)], at, 'absorb');
    return this.node({ op: 'select' }, [nonNeg, pos, this.node({ op: 'neg' }, [pos], at, 'propagate')], at, 'propagate');
  }

  /** S9c : dist.* — erf/normCdf/normPdf sur l'artefact erfChain épinglé. */
  private distStd(field: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    if (!['erf', 'normCdf', 'normPdf'].includes(field)) return this.unsup(e, `« dist.${field} » est inconnu`);
    if (args.length !== 1) return this.unsup(e, `dist.${field} attend (x)`);
    const x0 = this.expr(args[0].value, env);
    if (x0 === null) return null;
    if (this.isBundleNode(x0)) return this.unsup(args[0], `dist.${field} : scalaire attendu`);
    if (this.decOf.has(x0)) return this.unsup(args[0], `dist.${field} : décimal — toFloat (A11)`);
    const x = this.sampled(x0, e);
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
    if (field === 'erf') return this.erfChain(x, e);
    if (field === 'normCdf') {
      // Φ(x) = ½(1 + erf(x·(1/√2))) — constante SQRT1_2 épinglée
      return bin('*', this.cst(0.5, e), bin('+', this.cst(1, e), this.erfChain(bin('*', x, this.cst(Math.SQRT1_2, e)), e)));
    }
    // φ(x) = exp(−x²/2)·(1/√(2π)) — constante épinglée
    const ex = this.node({ op: 'math', fn: 'exp' }, [this.node({ op: 'neg' }, [bin('/', bin('*', x, x), this.cst(2, e))], e, 'propagate')], e, 'propagate');
    return bin('*', ex, this.cst(0.3989422804014327, e));
  }

  /** S9c : stat.* GÉNÉRALISÉ au VECTEUR (§5.3) — Welford épinglé, POPULATION (sauf le kit
   * d'inférence tTest/ci/corrTest : ÉCHANTILLON n−1, documenté — la convention des tests). */
  private statVecStd(field: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>, x0: number): number | null {
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
    const sqrtN = (x: number): number => this.node({ op: 'math', fn: 'sqrt' }, [x], e, 'propagate');
    const vecEl = (id: number, a: Arg): number[] | null => {
      const elems = this.vecElems(id, a.value, a, `stat.${field}`);
      if (elems === null) return null;
      if (elems.some((v) => this.isBundleNode(v))) return this.unsup(a, `stat.${field} : vec SCALAIRE attendu`) as null;
      if (elems.some((v) => this.decOf.has(v))) return this.unsup(a, `stat.${field} : élément décimal — toFloat (A11)`) as null;
      return elems.map((v) => this.sampled(v, e));
    };
    // covMat/corrMat : collection de colonnes (bundle de bundles)
    if (field === 'covMat' || field === 'corrMat') {
      const parts = this.recordParts(x0);
      if (!parts || !parts.deps.every((d) => this.isBundleNode(d))) return this.unsup(args[0], `stat.${field} : collection de colonnes attendue`);
      const cols: number[][] = [];
      for (const d of parts.deps) {
        const p2 = this.recordParts(d);
        if (!p2) return this.unsup(args[0], `stat.${field} : colonne non-vec`);
        if (cols.length > 0 && p2.deps.length !== cols[0].length) return this.unsup(args[0], `stat.${field} : colonnes de longueurs ≠`);
        cols.push(p2.deps.map((v) => this.sampled(v, e)));
      }
      const k = cols.length;
      const n = cols[0].length;
      const cells: number[][] = Array.from({ length: k }, () => new Array(k));
      for (let i = 0; i < k; i++) {
        for (let j = 0; j <= i; j++) {
          let cell: number;
          if (field === 'corrMat') {
            if (i === j) {
              // [R24] diagonale EXACTE : r(x,x) = 1 par définition — le calcul rendait
              // 0.9999999999999999/1.0000000000000002 même à c=1. na si la colonne a un na
              // OU une variance NULLE (r(const,const) = 0/0, convention na) : m∞ du décalé
              // > 0 ⇒ 1 exact ; = 0 (constante, ou na skippé par le max) ⇒ 0/0 = na
              const shD = cols[i].map((v) => bin('-', v, cols[i][0]));
              let mxD = this.node({ op: 'math', fn: 'abs' }, [shD[0]], e, 'propagate');
              for (let q2 = 1; q2 < shD.length; q2++) mxD = this.node({ op: 'math', fn: 'max' }, [mxD, this.node({ op: 'math', fn: 'abs' }, [shD[q2]], e, 'propagate')], e, 'absorb');
              // [R25-F1] le 1 est MASQUÉ par la colonne (1 + 0·Σcol) : le max de mxD est
              // na-SKIPPING — une colonne [1, na, 3] variait (mxD>0) et rendait un 1 nu
              // quand correl(v,v), covMat et l'off-diagonale disaient na (3 voix contre 1)
              // [R26-F1] masque PAR ÉLÉMENT (Σ 0·x) comme ses frères cvar/impliedVol —
              // la forme 0·Σcol débordait (Σ>1.8e308, ou Inf−Inf sur signes opposés) et
              // rendait un faux na sur colonne 100 % FINIE (~1.2e307/élément à 16 obs)
              const oneW = bin('+', this.cst(1, e), this.pairwiseSum(cols[i].map((x) => bin('*', this.cst(0, e), x)), e));
              cell = this.node({ op: 'select' }, [this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '<' }, [this.cst(0, e), mxD], e, 'propagate'), this.cst(0, e)], e, 'absorb'), oneW, bin('/', mxD, mxD)], e, 'propagate');
            } else {
              cell = this.pearsonR(cols[i], cols[j], e); // [R24] décalé-normalisé + clampé
            }
          } else {
            cell = bin('/', this.welfordCo(cols[i], cols[j], e).C, this.cst(n, e));
          }
          cells[i][j] = cell;
          cells[j][i] = cell; // symétrie par PARTAGE du nœud (pas un recalcul)
        }
      }
      return this.recordNode(cells.map((_, i) => String(i)), cells.map((row) => this.recordNode(row.map((_, j) => String(j)), row, e)), e);
    }
    const xs = vecEl(x0, args[0]);
    if (!xs) return null;
    const n = xs.length;
    const nC = this.cst(n, e);
    switch (field) {
      case 'mean': return this.welfordMS(xs, e).M;
      case 'variance': return bin('/', this.welfordMS(xs, e).S, nC);
      case 'stdev': return sqrtN(bin('/', this.welfordMS(xs, e).S, nC));
      case 'zscore': {
        // [R23-F6→R24-F4] Welford sur données DÉCALÉES (1er élément) puis normalisées par
        // le m∞ du DÉCALÉ : le m∞ de NIVEAU arrondissait chaque donnée à ulp(1)·niveau/
        // spread (33× l'erreur du stdev à niveau 1e3) — le zscore est invariant EXACT par
        // décalage-échelle, la précision redevient celle du spread, la plage 330 décades
        const absZ = (x: number): number => this.node({ op: 'math', fn: 'abs' }, [x], e, 'propagate');
        const shZ = xs.map((x) => bin('-', x, xs[0]));
        let mI = absZ(shZ[0]);
        for (let i2 = 1; i2 < shZ.length; i2++) mI = this.node({ op: 'math', fn: 'max' }, [mI, absZ(shZ[i2])], e, 'absorb');
        const xsN = shZ.map((x) => bin('/', x, mI));
        const { M, S } = this.welfordMS(xsN, e);
        const sd = sqrtN(bin('/', S, nC));
        const out = xsN.map((x) => bin('/', bin('-', x, M), sd));
        return this.recordNode(out.map((_, i) => String(i)), out, e);
      }
      case 'covar': case 'correl': case 'beta': case 'corrTest': {
        const y0 = this.expr(args[1].value, env);
        if (y0 === null) return null;
        const ys = vecEl(y0, args[1]);
        if (!ys) return null;
        if (ys.length !== n) return this.unsup(e, `stat.${field} : longueurs ${n} ≠ ${ys.length}`);
        if (field === 'correl') return this.pearsonR(xs, ys, e); // [R24] décalé-normalisé + clampé (avant welford : zéro nœud mort)
        const co = this.welfordCo(xs, ys, e);
        const cov = bin('/', co.C, nC);
        if (field === 'covar') return cov;
        const vy = bin('/', this.welfordMS(ys, e).S, nC);
        if (field === 'beta') return bin('/', cov, vy);
        // corrTest : r, t = r·√((n−2)/(1−r²)), p = 2(1 − Φ(|t|)) — approx normale documentée ;
        // [R24] r clampé ⇒ paire affine exacte : t=±Inf, p=0 (avant : t=NaN, p=NaN dès r=1+ULP)
        void cov;
        const r = this.pearsonR(xs, ys, e);
        const t = bin('*', r, sqrtN(bin('/', this.cst(n - 2, e), bin('-', this.cst(1, e), bin('*', r, r)))));
        const at2 = this.node({ op: 'math', fn: 'abs' }, [t], e, 'propagate');
        const phi = bin('*', this.cst(0.5, e), bin('+', this.cst(1, e), this.erfChain(bin('*', at2, this.cst(Math.SQRT1_2, e)), e)));
        const p = bin('*', this.cst(2, e), bin('-', this.cst(1, e), phi));
        return this.recordNode(['r', 't', 'p'], [r, t, p], e);
      }
      case 'tTest': {
        // ÉCHANTILLON (n−1) — la convention du test ; p par approx normale (documenté)
        let mu0: number = this.cst(0, e);
        if (args.length === 2) {
          const mv = this.constOf(this.expr(args[1].value, env) ?? -1);
          if (mv === null) return this.unsup(args[1], 'stat.tTest : mu0 const-foldé');
          mu0 = this.cst(mv, e);
        }
        const { M, S } = this.welfordMS(xs, e);
        const sd = sqrtN(bin('/', S, this.cst(n - 1, e)));
        const t = bin('/', bin('-', M, mu0), bin('/', sd, sqrtN(nC)));
        const at2 = this.node({ op: 'math', fn: 'abs' }, [t], e, 'propagate');
        const phi = bin('*', this.cst(0.5, e), bin('+', this.cst(1, e), this.erfChain(bin('*', at2, this.cst(Math.SQRT1_2, e)), e)));
        const p = bin('*', this.cst(2, e), bin('-', this.cst(1, e), phi));
        return this.recordNode(['t', 'p'], [t, p], e);
      }
      case 'ci': {
        // IC 95 % : M ± z·s/√n, z = 1.959963984540054 ÉPINGLÉ (l'inverse-normale générale
        // est hors gel — v1), s = ÉCHANTILLON
        const { M, S } = this.welfordMS(xs, e);
        const half = bin('*', this.cst(1.959963984540054, e), bin('/', sqrtN(bin('/', S, this.cst(n - 1, e))), sqrtN(nC)));
        return this.recordNode(['lo', 'hi'], [bin('-', M, half), bin('+', M, half)], e);
      }
      default:
        return this.unsup(e, `« stat.${field} » sur VECTEUR est inconnu (§5.3)`);
    }
  }

  /** S9d : opt.* — budget FIXE déplié (maxIter:lit ≤ 64), lambdas ordinaires par site,
   * converged = drapeau claim, le meilleur itéré au plafond (§5.3). */
  private optStd(field: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const labStd = this.policedLabelsStd('opt', field, args, OPT_ARG_NAMES[field] ?? {});
    if (labStd !== undefined) return labStd;
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
    const sel = (c: number, a: number, b: number): number => this.node({ op: 'select' }, [c, a, b], e, 'propagate');
    const bit = (x: number): number => this.node({ op: 'nz' }, [x, this.cst(0, e)], e, 'absorb');
    const absN = (x: number): number => this.node({ op: 'math', fn: 'abs' }, [x], e, 'propagate');
    const applyF = (lamIdx: number, x: number): number | null => {
      if (args[lamIdx] === undefined) return this.unsup(e, `opt.${field} : argument manquant (rejeté à l'inférence)`) as null; // vague sans-différé : le dag-forcé CRASHAIT (reading 'value') sur arité manquante
      const lam = this.lambdaOf(args[lamIdx], 1, `opt.${field}`, env);
      if (lam === null) return null;
      const r = lam.apply([x], args[lamIdx]);
      if (r === null) return null;
      if (this.isBundleNode(r) || this.decOf.has(r)) return this.unsup(args[lamIdx], `opt.${field} : l'objectif rend un scalaire f64`) as null;
      return this.sampled(r, e);
    };
    const scalar = (i: number): number | null => {
      if (args[i] === undefined) return this.unsup(e, `opt.${field} : argument manquant (rejeté à l'inférence)`) as null;
      const v = this.expr(args[i].value, env);
      if (v === null) return null;
      if (this.isBundleNode(v) || this.decOf.has(v)) return this.unsup(args[i], `opt.${field} : scalaire attendu`) as null;
      return this.sampled(v, e);
    };
    const iters = (i: number): number | null => {
      if (args[i] === undefined) return this.unsup(e, `opt.${field} : argument manquant (rejeté à l'inférence)`) as null;
      const it = this.constOf(this.expr(args[i].value, env) ?? -1);
      if (it === null || !Number.isInteger(it) || it < 1 || it > 64) return this.unsup(args[i], `opt.${field} : maxIter = entier 1..64 const-foldé`) as null;
      return it;
    };
    switch (field) {
      case 'bisect': {
        let a = scalar(1);
        let b = scalar(2);
        const it = iters(3);
        if (a === null || b === null || it === null) return null;
        let fa = applyF(0, a);
        if (fa === null) return null;
        const fb0 = applyF(0, b);
        if (fb0 === null) return null;
        // échelle initiale de f — seuil du résidu RELATIF [R20] : un absolu bascule au gré
        // d'un facteur f→c·f qui ne déplace pas la racine (faux VERT sous c petit, faux
        // ROUGE dès c ~ 4e4 sur une racine exacte) ; les DEUX bornes, une racine collée à
        // a0 rendant |f(a0)| arbitrairement petit
        const maxN = (p: number, q: number): number => this.node({ op: 'math', fn: 'max' }, [p, q], e, 'absorb');
        const scale0 = maxN(absN(fa), absN(fb0));
        const w0b = absN(bin('-', b, a));
        const a0i = a;
        const b0i = b;
        for (let k = 0; k < it; k++) {
          const m = bin('/', bin('+', a, b), this.cst(2, e));
          const fm = applyF(0, m);
          if (fm === null) return null;
          // [R23-F4] terminaison sur fm==0 : l'ancien fm*fa >= 0 faisait de fa=0 un
          // aimant — un midpoint EXACT sur la racine (racine 1 dans [0,2]) faisait marcher
          // a vers b, x finissait AU BORD oppose, anti-monotone en budget (k=64 pire que
          // k=1). fm==0 => le bracket COLLAPSE sur m et s'y GELE (racine trouvee) ; le
          // test de signe reste fm*fa>=0 (l'aimant ne nait que de fm==0, intercepte ici).
          const isRoot = bit(this.node({ op: 'cmp', o: '==' }, [fm, this.cst(0, e)], e, 'propagate'));
          const same = bit(this.node({ op: 'cmp', o: '>=' }, [bin('*', fm, fa), this.cst(0, e)], e, 'propagate'));
          const a2 = sel(isRoot, m, sel(same, m, a));
          fa = sel(isRoot, this.cst(0, e), sel(same, fm, fa));
          b = sel(isRoot, m, sel(same, b, m));
          a = a2;
        }
        const x = bin('/', bin('+', a, b), this.cst(2, e));
        // converged = RÉSIDU |f(x)| < 1e-9·max(|f(a0)|,|f(b0)|) — résidu, pas largeur
        // (revue r2 M1 : un [lo,hi] SANS changement de signe collapse sur un bord), RELATIF
        // [R20] et SANS plancher (un plancher réinstaure l'absolu sous son échelle — F3
        // R20 sur eigSym) ; échelle nulle (f≡0 aux deux bornes) ⇒ exiger |f(x)| == 0
        const fx = applyF(0, x);
        if (fx === null) return null;
        const zeroS = bit(this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), scale0], e, 'propagate'));
        const resOk = sel(zeroS,
          bit(this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), absN(fx)], e, 'propagate')),
          bit(this.node({ op: 'cmp', o: '<' }, [absN(fx), bin('*', scale0, this.cst(1e-9, e))], e, 'propagate')));
        // [R21-F1] échelle FINIE exigée : f(borne)=±∞ rendait le seuil VACUEUX (|f|<∞ vrai
        // pour tout résidu — σ de vol faux de 1298 % béni, « racine » de 1/x bénie) ; et
        // |x|<∞ (un x infini ne doit jamais sortir certifié)
        const infC = this.cst(Infinity, e);
        const finOk = this.node({ op: 'logic', o: 'and' }, [
          this.node({ op: 'cmp', o: '<' }, [scale0, infC], e, 'propagate'),
          this.node({ op: 'cmp', o: '<' }, [absN(x), infC], e, 'propagate'),
        ], e, 'propagate');
        // [R21-F4] garde anti-astronomique : résidu-relatif seul, le drapeau devenait une
        // fonction pure de maxIter sur f affine (racine 1, [0,1e30], k=64 : x=2.7e10 sous
        // vert). Le bracket FINAL doit tenir dans 1 % de x (garde de cohérence, pas un
        // certificat de précision — la précision reste le résidu), OU s'être resserré
        // autour de ZÉRO (a<0<b) à 1e-9 du bracket initial : x*≈0 n'a pas d'échelle
        // relative propre, sa localisation honnête est relative au bracket de départ
        const wFin = absN(bin('-', b, a));
        const maxAB = this.node({ op: 'math', fn: 'max' }, [absN(a), absN(b)], e, 'absorb');
        // [R22-F2] « contient zéro » ne suffit pas : avec a0<0 et b0 astronomique, a ne
        // bouge JAMAIS et le bras s'armait pour n'importe quelle racine (x=2.7e10 pour
        // racine 1 sous vert — un signe sur a0 retournait le verdict du témoin R21). Les
        // DEUX bornes doivent avoir bougé : le bracket s'est resserré AUTOUR de zéro.
        const straddle = this.node({ op: 'logic', o: 'and' }, [
          this.node({ op: 'logic', o: 'and' }, [
            this.node({ op: 'cmp', o: '<' }, [a, this.cst(0, e)], e, 'propagate'),
            this.node({ op: 'cmp', o: '<' }, [this.cst(0, e), b], e, 'propagate'),
          ], e, 'propagate'),
          this.node({ op: 'logic', o: 'and' }, [
            this.node({ op: 'cmp', o: '<' }, [a0i, a], e, 'propagate'),
            this.node({ op: 'cmp', o: '<' }, [b, b0i], e, 'propagate'),
          ], e, 'propagate'),
        ], e, 'propagate');
        const xOk = sel(bit(this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), wFin], e, 'propagate')),
          this.cst(1, e), // [R23-F4] largeur EXACTEMENT nulle = bracket collapse sur la racine (y compris racine 0)
          sel(bit(this.node({ op: 'cmp', o: '<' }, [wFin, bin('*', maxAB, this.cst(1e-2, e))], e, 'propagate')),
            this.cst(1, e),
            bit(this.node({ op: 'logic', o: 'and' }, [straddle,
              this.node({ op: 'cmp', o: '<' }, [wFin, bin('*', w0b, this.cst(1e-9, e))], e, 'propagate')], e, 'propagate'))));
        const conv = this.node({ op: 'nz' }, [this.node({ op: 'logic', o: 'and' }, [resOk,
          this.node({ op: 'logic', o: 'and' }, [finOk, xOk], e, 'propagate')], e, 'propagate'), this.cst(0, e)], e, 'absorb');
        return this.recordNode(['x', 'converged'], [x, conv], e);
      }
      case 'newton': case 'gradDesc': {
        const isNewton = field === 'newton';
        let x = scalar(2);
        const lrIdx = isNewton ? -1 : 3;
        const itIdx = isNewton ? 3 : 4;
        if (!isNewton && args[lrIdx] === undefined) return this.unsup(e, `opt.${field} : argument manquant (rejeté à l'inférence)`); // vague sans-différé : crash « reading 'value' » sur arité manquante
        const lr = isNewton ? null : this.constOf(this.expr(args[lrIdx].value, env) ?? -1);
        if (!isNewton && (lr === null || !(lr > 0))) return this.unsup(args[3], 'opt.gradDesc : lr = littéral > 0');
        const it = iters(itIdx);
        if (x === null || it === null) return null;
        // échelle initiale (k=0 : |f(x0)| newton, |d(x0)| gradDesc — capturée DANS la
        // boucle, zéro évaluation de plus) ; seuil du résidu RELATIF [R20], sans plancher
        let scale0: number | null = null;
        let prevX = x;
        for (let k = 0; k < it; k++) {
          const d = applyF(1, x);
          if (d === null) return null;
          if (k === it - 1) prevX = x;
          if (isNewton) {
            const f = applyF(0, x);
            if (f === null) return null;
            if (k === 0) scale0 = absN(f);
            // [R23-F5] f==0 => x est une racine EXACTE : geler (l'iteration 0/0 rendait
            // NaN — augmenter le budget DETRUISAIT un resultat vert et correct)
            x = sel(bit(this.node({ op: 'cmp', o: '==' }, [f, this.cst(0, e)], e, 'propagate')), x, bin('-', x, bin('/', f, d)));
          } else {
            if (k === 0) scale0 = absN(d);
            x = bin('-', x, bin('*', this.cst(lr as number, e), d));
          }
        }
        const last = applyF(isNewton ? 0 : 1, x);
        if (last === null || scale0 === null) return null;
        // échelle nulle = départ SUR la solution : exiger un résidu final exactement 0
        const zeroS = bit(this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), scale0], e, 'propagate'));
        const resOk = sel(zeroS,
          bit(this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), absN(last)], e, 'propagate')),
          bit(this.node({ op: 'cmp', o: '<' }, [absN(last), bin('*', scale0, this.cst(isNewton ? 1e-9 : 1e-6, e))], e, 'propagate')));
        // [R21-F1] échelle FINIE (|d(x0)|=∞ rendait le seuil vacueux) ∧ |x| FINI (newton
        // avec d=0 rendait x=−∞ certifié à échelle FINIE — deux défauts indépendants) ;
        // un plateau LOINTAIN mais fini de gradDesc (|d|→0 par underflow, x fini) reste
        // vert : le critère de gradient est VRAI là-bas, loi documentée
        // [R22-F3] ∧ pas-relatif : sur f HOMOGÈNE le résidu-relatif au départ est une
        // fonction PURE de maxIter (newton x³−1 depuis 1e100 : bascule à k=18 IDENTIQUE à
        // tout x0, x faux de 88 décades sous vert au budget 64) — le DERNIER pas doit
        // tenir dans 1 % de x (Cauchy multiplicatif), ou être EXACTEMENT nul (point
        // fixe). Une racine/min EXACTEMENT à 0 ne se stabilise jamais RELATIVEMENT
        // (décroissance géométrique) : rouge CONSERVATEUR documenté — les noyaux à
        // bracket (bisect/minScalar) portent ce cas.
        const infC2 = this.cst(Infinity, e);
        const dxN = bin('-', x, prevX);
        const stepOk = sel(bit(this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), absN(dxN)], e, 'propagate')),
          this.cst(1, e),
          bit(this.node({ op: 'cmp', o: '<' }, [absN(dxN), bin('*', absN(x), this.cst(1e-2, e))], e, 'propagate')));
        const conv = this.node({ op: 'nz' }, [this.node({ op: 'logic', o: 'and' }, [resOk,
          this.node({ op: 'logic', o: 'and' }, [stepOk,
            this.node({ op: 'logic', o: 'and' }, [
              this.node({ op: 'cmp', o: '<' }, [scale0, infC2], e, 'propagate'),
              this.node({ op: 'cmp', o: '<' }, [absN(x), infC2], e, 'propagate'),
            ], e, 'propagate')], e, 'propagate')], e, 'propagate'), this.cst(0, e)], e, 'absorb');
        return this.recordNode(['x', 'converged'], [x, conv], e);
      }
      case 'minScalar': {
        // section DORÉE — φ = 0.6180339887498949 épinglé
        let a = scalar(1);
        let b = scalar(2);
        const it = iters(3);
        if (a === null || b === null || it === null) return null;
        const w0 = absN(bin('-', b, a));
        const phi = this.cst(0.6180339887498949, e);
        for (let k = 0; k < it; k++) {
          const w = bin('*', phi, bin('-', b, a));
          const c = bin('-', b, w);
          const d = bin('+', a, w);
          const fc = applyF(0, c);
          const fd = applyF(0, d);
          if (fc === null || fd === null) return null;
          const left = bit(this.node({ op: 'cmp', o: '<' }, [fc, fd], e, 'propagate'));
          b = sel(left, d, b);
          a = sel(left, a, c);
        }
        const x = bin('/', bin('+', a, b), this.cst(2, e));
        const fx = applyF(0, x);
        if (fx === null) return null;
        // converged [R20] = largeur RELATIVE au bracket INITIAL (l'absolu bénissait SANS
        // AUCUN travail tout bracket déjà < 1e-6, et rendait converged inatteignable
        // au-delà de hi−lo > 2.37e7 — F1 R20) ∧ f(x) FINI (la section dorée rétrécit à
        // taux φ quel que soit f — sans la garde, un objectif NaN/∞ était béni) ; bracket
        // dégénéré (w0=0) : le point rendu est trivialement le min CONTRAINT ; garantie =
        // min contraint à [a,b], localisé à 1e-6·w0 près sous unimodalité
        const zeroW = bit(this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), w0], e, 'propagate'));
        const wFin = absN(bin('-', b, a));
        const wOk = sel(zeroW,
          bit(this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), wFin], e, 'propagate')),
          bit(this.node({ op: 'cmp', o: '<' }, [wFin, bin('*', w0, this.cst(1e-6, e))], e, 'propagate')));
        const conv = this.node({ op: 'nz' }, [this.node({ op: 'logic', o: 'and' }, [wOk,
          this.node({ op: 'cmp', o: '<' }, [absN(fx), this.cst(Infinity, e)], e, 'propagate'),
        ], e, 'propagate'), this.cst(0, e)], e, 'absorb');
        return this.recordNode(['x', 'fx', 'converged'], [x, fx, conv], e);
      }
      default:
        return this.unsup(e, `« opt.${field} » est inconnu — bisect/newton/minScalar/gradDesc (§5.3)`);
    }
  }

  /** S10b : fin.* (§6) — compositions FINIES d'ops gelés (kickoff S10 (a)). Pins :
   * dispersions = WELFORD POPULATION (famille stat §4-16 — sortino : moyenne Welford des
   * min(x−mar,0)²) ; annualisation = ×√barsPerYear PRÉ-CALCULÉ const (sqrt IEEE exact-rounded,
   * ≡ const-fold det-math) ; drawdown = scan running-max (max A8 na-absorbant, seed na) ;
   * cvar = réseau de tri épinglé na-last (nz(·,+∞)) + moyenne Welford du préfixe k ;
   * rollOls = ÉMISSION BYTE-IDENTIQUE à la composition stat.covar(window(y,n), window(x,n)) ÷
   * stat.variance(window(x,n)) — (C/n)/(S/n) émis TEL QUEL, fold frais/barre, jamais de ring. */
  private finStd(field: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
    const sqrtN = (x: number): number => this.node({ op: 'math', fn: 'sqrt' }, [x], e, 'propagate');
    const pos = args.filter((a) => a.label === null);
    const vecEl = (i: number): number[] | null => {
      const id = this.expr(pos[i].value, env);
      if (id === null) return null;
      const elems = this.vecElems(id, pos[i].value, pos[i], `fin.${field}`);
      if (elems === null) return null;
      if (elems.some((v) => this.isBundleNode(v))) return this.unsup(pos[i], `fin.${field} : vec SCALAIRE attendu`) as null;
      if (elems.some((v) => this.decOf.has(v))) return this.unsup(pos[i], `fin.${field} : élément décimal — toFloat (A11)`) as null;
      return elems.map((v) => this.sampled(v, e));
    };
    const scal = (i: number): number | null => {
      const v = this.expr(pos[i].value, env);
      if (v === null) return null;
      if (this.isBundleNode(v) || this.decOf.has(v)) return this.unsup(pos[i], `fin.${field} : scalaire f64 attendu`) as null;
      return this.sampled(v, e);
    };
    const litOf = (i: number, dflt: number): number | null => {
      if (pos.length <= i) return dflt;
      const c = this.constOf(this.expr(pos[i].value, env) ?? -1);
      if (c === null) return this.unsup(pos[i], `fin.${field} : littéral const-foldé exigé`) as null;
      return c;
    };
    const bpyOf = (): number | undefined | null => {
      const a = args.find((x) => x.label === 'barsPerYear');
      if (!a) return undefined;
      const c = this.constOf(this.expr(a.value, env) ?? -1);
      if (c === null || !Number.isInteger(c) || c < 1) return this.unsup(a, `fin.${field} : barsPerYear = entier littéral ≥ 1`) as null;
      return c;
    };
    const annualize = (val: number, bpy: number | undefined): number => (bpy === undefined ? val : bin('*', val, this.cst(Math.sqrt(bpy), e)));
    const runScan = (seed: number, mk: (prev: number) => number): number | null => {
      const ph = this.node({ op: 'sph', u: this.scanSeq++, f: 0 }, [], e, 'pure');
      return this.extractScan(e, 'scan', null, [ph], [seed], [mk(ph)]);
    };
    switch (field) {
      case 'pctChange': {
        const a = scal(0);
        const b = scal(1);
        if (a === null || b === null) return null;
        return bin('-', bin('/', a, b), this.cst(1, e));
      }
      case 'sharpe': case 'sortino': {
        const xs = vecEl(0);
        if (!xs) return null;
        const ref = litOf(1, 0);
        const bpy = bpyOf();
        if (ref === null || bpy === null) return null;
        const n = xs.length;
        // [R23-F6] dispersion via Welford NORMALISÉ m∞ (S = produit d'écarts, demi-plage :
        // sharpe — sans dimension — rendait 0.0 à c=1e160 et +Inf à c=1e-170, sans AUCUN
        // drapeau pour le dire) ; la moyenne M reste sur les données BRUTES (pas de carré)
        const absS = (x: number): number => this.node({ op: 'math', fn: 'abs' }, [x], e, 'propagate');
        // [R24-F4] décalage par le 1er élément AVANT le m∞ (précision relative au spread)
        const shS = xs.map((x) => bin('-', x, xs[0]));
        let mS = absS(shS[0]);
        for (let i2 = 1; i2 < shS.length; i2++) mS = this.node({ op: 'math', fn: 'max' }, [mS, absS(shS[i2])], e, 'absorb');
        const { M } = this.welfordMS(xs, e);
        const SN = this.welfordMS(shS.map((x) => bin('/', x, mS)), e).S;
        const excess = bin('-', M, this.cst(ref, e));
        if (field === 'sharpe') {
          const sdS = bin('*', mS, sqrtN(bin('/', SN, this.cst(n, e))));
          return annualize(bin('/', excess, sdS), bpy);
        }
        // sortino : déviation-baisse = √(moyenne Welford des min(x−mar, 0)²) — POPULATION n.
        // [R23-F6→R24-F4] échelle = m∞ des écarts-baisse EUX-MÊMES (pas le niveau — le
        // niveau arrondissait au spread près) ; aucun écart-baisse ⇒ dd=0 (excess/0 = ±Inf
        // comme avant), na traverse par la moyenne
        const ds = xs.map((x) => this.node({ op: 'math', fn: 'min' }, [bin('-', x, this.cst(ref, e)), this.cst(0, e)], e, 'absorb'));
        const absD2 = (v: number): number => this.node({ op: 'math', fn: 'abs' }, [v], e, 'propagate');
        let mD = absD2(ds[0]);
        for (let i2 = 1; i2 < ds.length; i2++) mD = this.node({ op: 'math', fn: 'max' }, [mD, absD2(ds[i2])], e, 'absorb');
        const zs = ds.map((d) => { const q2 = bin('/', d, mD); return bin('*', q2, q2); });
        const ddRel = bin('*', mD, sqrtN(this.welfordMS(zs, e).M));
        const dd = this.node({ op: 'select' }, [this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '>=' }, [this.cst(0, e), mD], e, 'propagate'), this.cst(0, e)], e, 'absorb'), this.cst(0, e), ddRel], e, 'propagate');
        return annualize(bin('/', excess, dd), bpy);
      }
      case 'volatility': {
        const xs = vecEl(0);
        if (!xs) return null;
        const bpy = bpyOf();
        if (bpy === null) return null;
        return annualize(sqrtN(bin('/', this.welfordMS(xs, e).S, this.cst(xs.length, e))), bpy);
      }
      case 'cagr': {
        const xs = vecEl(0);
        if (!xs) return null;
        const bpy = bpyOf();
        if (bpy === null) return null;
        const n = xs.length;
        const expo = (bpy === undefined ? 1 : bpy) / (n - 1);
        const growth = this.node({ op: 'math', fn: 'pow' }, [bin('/', xs[n - 1], xs[0]), this.cst(expo, e)], e, 'propagate');
        return bin('-', growth, this.cst(1, e));
      }
      case 'drawdown': case 'maxDrawdown': {
        const x = scal(0);
        if (x === null) return null;
        // [R27] masque COLLANT armé après démarrage : le nœud max du scan est na-SKIPPING —
        // une barre INCONNUE était résolue en « pas un nouveau pic » (maxDD bit-identique au
        // cas concret, −0.40 servi quand le trou pouvait cacher −0.88, sans drapeau) ; même
        // loi que la ceinture anyNa des agg §lowest et que cvar [R25-F3] : un na APRÈS le
        // 1er x fini rend rm/dd/maxDD inconnus pour toujours ; les na de WARM-UP (avant
        // démarrage) restent sautés (seed na du scan — parité bit avec l'existant).
        const finX = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [x, x], e, 'propagate'), this.cst(0, e)], e, 'absorb');
        const naX = this.node({ op: 'not' }, [finX], e, 'propagate');
        const st = runScan(this.cst(0, e), (prev) => this.node({ op: 'logic', o: 'or' }, [prev, finX], e, 'propagate'));
        if (st === null) return null;
        const hole = runScan(this.cst(0, e), (prev) => this.node({ op: 'logic', o: 'or' }, [prev, this.node({ op: 'logic', o: 'and' }, [st, naX], e, 'propagate')], e, 'propagate'));
        if (hole === null) return null;
        const rm0 = runScan(this.cst(NaN, e), (prev) => this.node({ op: 'math', fn: 'max' }, [prev, x], e, 'absorb'));
        if (rm0 === null) return null;
        const rm = this.node({ op: 'select' }, [hole, this.cst(NaN, e), rm0], e, 'propagate');
        const dd = bin('-', bin('/', x, rm), this.cst(1, e));
        if (field === 'drawdown') return dd;
        const mdd0 = runScan(this.cst(NaN, e), (prev) => this.node({ op: 'math', fn: 'min' }, [prev, dd], e, 'absorb'));
        if (mdd0 === null) return null;
        return this.node({ op: 'select' }, [hole, this.cst(NaN, e), mdd0], e, 'propagate');
      }
      case 'cvar': {
        const xs = vecEl(0);
        if (!xs) return null;
        const alpha = this.constOf(this.expr(pos[1].value, env) ?? -1);
        if (alpha === null || !(alpha > 0 && alpha <= 1)) return this.unsup(pos[1], 'fin.cvar : alpha = littéral dans (0, 1]');
        const n = xs.length;
        if (n > VEC_SORT_MAX) return this.unsup(pos[0], `fin.cvar : réseau de tri DÉPLIÉ — vec ≤ ${VEC_SORT_MAX} éléments dans la tranche (reçu ${n})`);
        const k = Math.max(1, Math.floor(alpha * n));
        const keys = xs.map((x) => this.node({ op: 'nz' }, [x, this.cst(Infinity, e)], e, 'absorb'));
        const idxs = xs.map((_, i) => this.cst(i, e));
        const sorted = this.vecSortNetwork(xs, keys, idxs, e).elems;
        // [R25-F3] moyenne de queue MASQUÉE par le vec ENTIER : nz(x, +∞) poussait le na
        // HORS de la queue — un rendement INCONNU était traité comme LE MEILLEUR possible
        // (l'expected-shortfall sous-estimait le risque, direction maximalement dangereuse) ;
        // la ceinture anyNa des agg de table (dag.ts §lowest/median) porte la même loi
        const cvarW = this.pairwiseSum(xs.map((x) => bin('*', this.cst(0, e), x)), e);
        return bin('+', this.welfordMS(sorted.slice(0, k), e).M, cvarW);
      }
      case 'rollOls': {
        const y = this.expr(pos[0].value, env);
        const x = this.expr(pos[1].value, env);
        if (y === null || x === null) return null;
        if (this.isBundleNode(y) || this.isBundleNode(x)) return this.unsup(e, 'fin.rollOls : séries SCALAIRES attendues');
        if (this.decOf.has(y) || this.decOf.has(x)) return this.unsup(e, 'fin.rollOls : opérande décimal — toFloat (A11)');
        const nv = this.constOf(this.expr(pos[2].value, env) ?? -1);
        if (nv === null || !Number.isInteger(nv) || nv < 2 || nv > this.nMax) return this.unsup(pos[2], `fin.rollOls : n = entier littéral 2..${this.nMax}`);
        // fenêtres CHRONOLOGIQUES [x[n−1], …, x] (miroir window §3.5 — délais @clock-interceptés)
        const win = (src: number): number[] => {
          const deps: number[] = [];
          for (let j = 0; j < nv; j++) {
            const lag = nv - 1 - j;
            deps.push(lag === 0 ? src : this.node({ op: 'delay', n: lag }, [src], e, 'warmup'));
          }
          return deps.map((d) => this.sampled(d, e));
        };
        const ys = win(y);
        const xs2 = win(x);
        const nC = this.cst(nv, e);
        const cov = bin('/', this.welfordCo(ys, xs2, e).C, nC);
        const vx = bin('/', this.welfordMS(xs2, e).S, nC);
        return bin('/', cov, vx);
      }
      case 'blackScholes': case 'impliedVol': case 'impliedVolPut': {
        // Φ/φ = MIROIR BYTE des émissions distStd (normCdf/normPdf) — même chaîne erf épinglée
        const phiN = (x: number): number => bin('*', this.cst(0.5, e), bin('+', this.cst(1, e), this.erfChain(bin('*', x, this.cst(Math.SQRT1_2, e)), e)));
        const pdfN = (x: number): number => bin('*', this.node({ op: 'math', fn: 'exp' }, [this.node({ op: 'neg' }, [bin('/', bin('*', x, x), this.cst(2, e))], e, 'propagate')], e, 'propagate'), this.cst(0.3989422804014327, e));
        const negN = (x: number): number => this.node({ op: 'neg' }, [x], e, 'propagate');
        // {call, put, delta, gamma, vega, theta, d1, d2} pour (s, k, t, r, sg) donnés en nœuds
        const bs = (s: number, kk: number, t: number, r: number, sg: number): Record<string, number> => {
          const sqT = sqrtN(t);
          const d1 = bin('/', bin('+', this.node({ op: 'math', fn: 'log' }, [bin('/', s, kk)], e, 'propagate'), bin('*', bin('+', r, bin('/', bin('*', sg, sg), this.cst(2, e))), t)), bin('*', sg, sqT));
          const d2 = bin('-', d1, bin('*', sg, sqT));
          const disc = this.node({ op: 'math', fn: 'exp' }, [negN(bin('*', r, t))], e, 'propagate');
          const call = bin('-', bin('*', s, phiN(d1)), bin('*', bin('*', kk, disc), phiN(d2)));
          const put = bin('-', bin('*', bin('*', kk, disc), phiN(negN(d2))), bin('*', s, phiN(negN(d1))));
          const pd1 = pdfN(d1);
          const gamma = bin('/', pd1, bin('*', bin('*', s, sg), sqT));
          const vega = bin('*', bin('*', s, pd1), sqT);
          const theta = bin('-', negN(bin('/', bin('*', bin('*', s, pd1), sg), bin('*', this.cst(2, e), sqT))), bin('*', bin('*', r, kk), bin('*', disc, phiN(d2))));
          return { call, put, delta: phiN(d1), gamma, vega, theta, d1, d2 };
        };
        if (field === 'blackScholes') {
          const s = scal(0), kk = scal(1), t = scal(2), r = scal(3), sg = scal(4);
          if (s === null || kk === null || t === null || r === null || sg === null) return null;
          const o = bs(s, kk, t, r, sg);
          const names = ['call', 'put', 'delta', 'gamma', 'vega', 'theta', 'd1', 'd2'];
          return this.recordNode(names, names.map((nm) => o[nm]), e);
        }
        // impliedVol/impliedVolPut : Newton σ ← σ − (V(σ) − p)/vega(σ) où V = call
        // (impliedVol) ou put (impliedVolPut, S13c — vega IDENTIQUE call/put ⇒ même
        // Newton, même seed ; la branche non lue de bs() tombe au DCE), seed Brenner-
        // Subrahmanyam √(2π/t)·p/s, itéré gardé en DOMAINE [1e-9, 1e9] (plancher max A8 et
        // son PLAFOND jumeau — le seed vaut +∞ à t→0, et le plancher seul ne borne pas en
        // haut : σ = +Infinity ruisselait dans le dataflow, σ−σ = na chez l'appelant) ;
        // converged = RÉSIDU |V(σ)−p| < 1e-9 (loi S9 r2) ET σ DÉTERMINÉE (R16, voir plus
        // bas) ; d1/d2 PARTAGÉS V/vega (CSE)
        const p = scal(0), s = scal(1), kk = scal(2), t = scal(3), r = scal(4);
        if (p === null || s === null || kk === null || t === null || r === null) return null;
        const it = this.constOf(this.expr(pos[5].value, env) ?? -1);
        if (it === null || !Number.isInteger(it) || it < 1 || it > 64) return this.unsup(pos[5], `fin.${field} : maxIter = entier 1..64 const-foldé`);
        const Vof = (o: Record<string, number>): number => (field === 'impliedVolPut' ? o.put : o.call);
        const absN = (x: number): number => this.node({ op: 'math', fn: 'abs' }, [x], e, 'propagate');
        const ltN = (a: number, b: number): number => this.node({ op: 'cmp', o: '<' }, [a, b], e, 'propagate');
        const domN = (x: number): number => this.node({ op: 'math', fn: 'min' }, [this.node({ op: 'math', fn: 'max' }, [x, this.cst(1e-9, e)], e, 'absorb'), this.cst(1e9, e)], e, 'absorb');
        let sg = domN(bin('*', sqrtN(bin('/', this.cst(2 * Math.PI, e), t)), bin('/', p, s)));
        for (let k2 = 0; k2 < it; k2++) {
          const o = bs(s, kk, t, r, sg);
          sg = domN(bin('-', sg, bin('/', bin('-', Vof(o), p), o.vega)));
        }
        const oF = bs(s, kk, t, r, sg);
        const res = bin('-', Vof(oF), p);
        // R16/R17/R18 — le résidu SEUL est un appariement de PRIX, pas une convergence en σ :
        // là où vega s'effondre, TOUT σ d'un large intervalle satisfait |V(σ)−p| < 1e-9 et le
        // drapeau certifie n'importe quoi (mesuré : σ = 3.10 rendu pour σ_vrai = 0.05).
        // On teste donc l'IDENTIFIABILITÉ : l'ensemble des σ que le prix ADMET est
        // {σ' : |V(σ')−p| < 1e-9}, et σ n'est déterminée à ±tol que si les DEUX bords de la
        // fenêtre en sortent — d'où le MIN des deux demi-écarts, chacun mesuré depuis p.
        // ⚠ DEUX FORMES FAUSSES ont précédé celle-ci, toutes deux démasquées par un témoin :
        //  · la SOMME `V(σ+tol) − V(σ−tol) > 2e-9` — un demi-écart nul est masqué par l'autre.
        //    Témoin (R18) : spot 5000, strike 4999.5, 3 mois, r=0, prix un cran AU-DESSUS de
        //    l'intrinsèque forward ⇒ σ=3.9e-5 sous drapeau vert alors que σ=1e-9 est tout
        //    aussi compatible (38.6× la borne). R17 avait fermé le prix EXACTEMENT à
        //    l'intrinsèque ; un cran au-dessus, la fenêtre traverse le genou de vega.
        //  · l'ancrage sur V(σ) au lieu de p — comme |résidu| peut valoir jusqu'à 1e-9, il
        //    CÈDE presque une tolérance entière (mesuré : 232 mensonges contre 5).
        // DIFFÉRENCE FINIE, PAS DÉRIVÉE : la version linéarisée (un seuil sur vega, ou sur
        // ulp(V)/vega) suppose vega ~constant sur la fenêtre. C'est FAUX sous σ_ret, où vega
        // décroît en exp(−A²/2σ²t) : le round 17 a exhibé un call ATM à 1 an coté à son
        // intrinsèque forward dont le plateau réel vaut 1.4e-3 — 1400× la borne — quand la
        // linéarisation l'estimait à 8.2e-7. La sonde à deux côtés ne peut pas se tromper
        // ainsi : elle LIT le prix aux deux bords de la fenêtre.
        // Le seuil 2e-9 est celui de la loi S9 r2 elle-même : la tolérance d'acceptation est
        // absolue en unités de prix, donc le verdict l'est aussi — un sous-jacent à bas prix
        // détermine RÉELLEMENT moins bien sa vol, et le drapeau doit le dire.
        // GARANTIE ÉNONÇABLE : converged = 1 ⇒ tout σ compatible avec le prix à 1e-9 près est
        // à moins de 1e-6 du σ rendu. Mesuré 0 contre-exemple sur 7180 contrats réalistes ET
        // 4086 contrats à σ_vrai ∈ [1e-6, 3e-2] (le régime que la linéarisation ratait).
        // na en tout point ⇒ cmp na ⇒ nz FERME à 0.
        // R19 : le seuil ne peut pas être un ABSOLU nu. `V = s·Φ(d1) − k·e^{−rT}·Φ(d2)` est une
        // DIFFÉRENCE de deux grands nombres : son bruit f64 vaut `M·2⁻⁵²` avec
        // `M = max(s, k·e^{−rT})`, pas `ulp(V)` — quand V est petit devant ses termes, le bruit
        // le dépasse de plusieurs ordres. Témoin (contrat de bureau : spot 1.5e7, strike 1.35e7,
        // 1 mois, r=2 %) : bruit 3.331e-9 contre un « signal » de 1.863e-9 ⇒ la sonde lisait du
        // BRUIT et rendait vert un σ dont 1 767 501 concurrents sur 2 000 001 sont tout aussi
        // compatibles (49 414× la borne). R17 avait fermé la direction BAS-prix ; la direction
        // HAUT-prix était son jumeau non fermé — quatrième régime de la même fonction.
        const negT = (x: number): number => bin('-', this.cst(0, e), x);
        const discN = this.node({ op: 'math', fn: 'exp' }, [negT(bin('*', r, t))], e, 'propagate');
        const magM = this.node({ op: 'math', fn: 'max' }, [absN(s), absN(bin('*', kk, discN))], e, 'absorb');
        const noiseTol = bin('+', this.cst(1e-9, e), bin('*', magM, this.cst(4 * 2.220446049250313e-16, e)));
        const tolS = this.cst(1e-6, e);
        const vHi = Vof(bs(s, kk, t, r, domN(bin('+', sg, tolS))));
        const vLo = Vof(bs(s, kk, t, r, domN(bin('-', sg, tolS))));
        const conv = this.node({ op: 'nz' }, [this.node({ op: 'logic', o: 'and' }, [
          ltN(absN(res), this.cst(1e-9, e)),
          ltN(noiseTol, this.node({ op: 'math', fn: 'min' }, [bin('-', vHi, p), bin('-', p, vLo)], e, 'absorb')),
        ], e, 'absorb'), this.cst(0, e)], e, 'absorb');
        // [R25-F2] σ MASQUÉ par les entrées (Σ 0·entrée) : domN re-clampe à chaque
        // itération avec des min/max na-SKIPPING — une entrée na rendait σ = 1e-9, une
        // vol PLAUSIBLE, quand blackScholes (le frère) propage na sur ses 3 champs ;
        // 6e instance de la classe [R20] « garde absolue qui SUBSTITUE une valeur »
        const naW = this.pairwiseSum([p, s, kk, t, r].map((v) => bin('*', this.cst(0, e), v)), e);
        return this.recordNode(['sigma', 'converged'], [bin('+', sg, naW), conv], e);
      }
      default:
        return this.unsup(e, `« fin.${field} » est inconnu (§6)`);
    }
  }

  /** S10b : econ.* (§6) — indices de panier SYNTHÉTIQUE ; sommes Σp·q = dotProd PAIRWISE
   * (le pin de contraction S9, ⌊len/2⌋) ; fisher = √(L·P). */
  private econStd(field: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    if (!['laspeyres', 'paasche', 'fisher'].includes(field)) return this.unsup(e, `« econ.${field} » est inconnu (§6)`);
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
    const vecs: number[][] = [];
    for (let i = 0; i < args.length; i++) {
      const id = this.expr(args[i].value, env);
      if (id === null) return null;
      const elems = this.vecElems(id, args[i].value, args[i], `econ.${field}`);
      if (elems === null) return null;
      if (elems.some((v) => this.isBundleNode(v))) return this.unsup(args[i], `econ.${field} : vec SCALAIRE attendu`);
      if (elems.some((v) => this.decOf.has(v))) return this.unsup(args[i], `econ.${field} : élément décimal — toFloat (A11)`);
      if (vecs.length > 0 && elems.length !== vecs[0].length) return this.unsup(args[i], `econ.${field} : longueurs ≠`);
      vecs.push(elems.map((v) => this.sampled(v, e)));
    }
    const dot = (a: number[], b: number[]): number => this.pairwiseSum(a.map((ai, i) => bin('*', ai, b[i])), e);
    if (field === 'laspeyres') return bin('/', dot(vecs[0], vecs[2]), dot(vecs[1], vecs[2]));
    if (field === 'paasche') return bin('/', dot(vecs[0], vecs[2]), dot(vecs[1], vecs[2]));
    const L = bin('/', dot(vecs[0], vecs[2]), dot(vecs[1], vecs[2]));
    const P = bin('/', dot(vecs[0], vecs[3]), dot(vecs[1], vecs[3]));
    return this.node({ op: 'math', fn: 'sqrt' }, [bin('*', L, P)], e, 'propagate');
  }

  /** S10c : geom.* (§6b) — pur calcul écran/scène sur det-math gelé. Pins : Xf = convention
   * SVG matrix(a,b,c,d,tx,ty) [x' = a·x + c·y + tx ; y' = b·x + d·y + ty], compose(outer,
   * inner) = outer∘inner (inner d'abord, produit SVG) ; bezier = DE CASTELJAU (stabilité —
   * jamais la forme polynomiale), split = les intermédiaires de la MÊME chaîne ; bbox =
   * EXACTE par racines de la dérivée quadratique (S13b — remplace le polygone de contrôle
   * conservatif S10c) ; invert singulier → ok:0 +
   * champs na (miroir mat.inv) ; segXseg parallèle → hit:0 (nz(cmp na, 0) = 0 — la ceinture
   * bit() absorbe le na du dénominateur) ; snapToPoints/nearestOnPath/nearestOnBezier
   * (S13d, polyline De Casteljau échantillonnée) = argmin par selects, STRICT < ⇒ le
   * PREMIER candidat gagne les ex æquo (épinglé) ; min/max A8 na-absorbants (bbox de
   * points na = bbox des restants). */
  private geomStd(field: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    const labG = this.policedLabelsStd('geom', field, args, {});
    if (labG !== undefined) return labG; // ceinture cohérence pilier (revue 4 obs. : geomStd lisait positionnellement — l'infer rejette déjà, miroir aligné)
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
    const m1 = (fn: 'sqrt' | 'abs' | 'sin' | 'cos' | 'tan' | 'round' | 'log' | 'exp', x: number): number => this.node({ op: 'math', fn }, [x], e, 'propagate');
    const m2 = (fn: 'atan2' | 'min' | 'max' | 'pow', a: number, b: number): number => this.node({ op: 'math', fn }, [a, b], e, fn === 'min' || fn === 'max' ? 'absorb' : 'propagate'); // [R27] le nœud min/max SKIPPE le na — l'étiquette doit le dire (§16)
    const sel = (c: number, a: number, b: number): number => this.node({ op: 'select' }, [c, a, b], e, 'propagate');
    const bit = (x: number): number => this.node({ op: 'nz' }, [x, this.cst(0, e)], e, 'absorb');
    const cmp = (o: '==' | '<' | '>=', a: number, b: number): number => this.node({ op: 'cmp', o }, [a, b], e, 'propagate');
    const andB = (a: number, b: number): number => this.node({ op: 'logic', o: 'and' }, [a, b], e, 'propagate');
    const notB = (x: number): number => this.node({ op: 'not' }, [x], e, 'propagate');
    const naC = (): number => this.cst(NaN, e);
    type V2 = { x: number; y: number };
    const scalN = (i: number): number | null => {
      const v = this.expr(args[i].value, env);
      if (v === null) return null;
      if (this.isBundleNode(v) || this.decOf.has(v)) return this.unsup(args[i], `geom.${field} : scalaire f64 attendu`) as null;
      return this.sampled(v, e);
    };
    const recOf = (id: number, i: number, fields: string[], what: string): Record<string, number> | null => {
      const parts = this.recordParts(id);
      if (!parts) return this.unsup(args[i], `geom.${field} : ${what} record{${fields.join(', ')}} attendu`) as null;
      const out: Record<string, number> = Object.create(null);
      for (const f of fields) {
        const idx = parts.fields.indexOf(f);
        if (idx < 0) return this.unsup(args[i], `geom.${field} : champ « ${f} » manquant au ${what}`) as null;
        const d = parts.deps[idx];
        if (this.isBundleNode(d)) return this.unsup(args[i], `geom.${field} : ${what}.${f} scalaire attendu`) as null;
        if (this.decOf.has(d)) return this.unsup(args[i], `geom.${field} : ${what}.${f} décimal — toFloat (A11)`) as null;
        out[f] = this.sampled(d, e);
      }
      return out;
    };
    const v2Of = (i: number): V2 | null => {
      const id = this.expr(args[i].value, env);
      if (id === null) return null;
      const r = recOf(id, i, ['x', 'y'], 'point V2');
      return r ? { x: r.x, y: r.y } : null;
    };
    const v2OfNode = (id: number, i: number): V2 | null => {
      const r = recOf(id, i, ['x', 'y'], 'point V2');
      return r ? { x: r.x, y: r.y } : null;
    };
    const rectOf = (i: number): Record<string, number> | null => {
      const id = this.expr(args[i].value, env);
      if (id === null) return null;
      return recOf(id, i, ['x', 'y', 'w', 'h'], 'rect');
    };
    const xfOf = (i: number): Record<string, number> | null => {
      const id = this.expr(args[i].value, env);
      if (id === null) return null;
      return recOf(id, i, ['a', 'b', 'c', 'd', 'tx', 'ty'], 'Xf');
    };
    const bzOf = (i: number): { p0: V2; c0: V2; c1: V2; p1: V2 } | null => {
      const id = this.expr(args[i].value, env);
      if (id === null) return null;
      const parts = this.recordParts(id);
      if (!parts) return this.unsup(args[i], `geom.${field} : bezier record{p0, c0, c1, p1} attendu`) as null;
      const out: Partial<Record<'p0' | 'c0' | 'c1' | 'p1', V2>> = {};
      for (const f of ['p0', 'c0', 'c1', 'p1'] as const) {
        const idx = parts.fields.indexOf(f);
        if (idx < 0) return this.unsup(args[i], `geom.${field} : champ « ${f} » manquant au bezier`) as null;
        const v = v2OfNode(parts.deps[idx], i);
        if (!v) return null;
        out[f] = v;
      }
      return out as { p0: V2; c0: V2; c1: V2; p1: V2 };
    };
    const vecV2Of = (i: number): V2[] | null => {
      const id = this.expr(args[i].value, env);
      if (id === null) return null;
      const elems = this.vecElems(id, args[i].value, args[i], `geom.${field}`);
      if (elems === null) return null;
      const out: V2[] = [];
      for (const d of elems) {
        const v = v2OfNode(d, i);
        if (!v) return null;
        out.push(v);
      }
      return out;
    };
    const v2Node = (v: V2): number => this.recordNode(['x', 'y'], [v.x, v.y], e);
    const xfNode = (m: Record<string, number>): number => this.recordNode(['a', 'b', 'c', 'd', 'tx', 'ty'], [m.a, m.b, m.c, m.d, m.tx, m.ty], e);
    const dotV = (a: V2, b: V2): number => bin('+', bin('*', a.x, b.x), bin('*', a.y, b.y));
    const crossV = (a: V2, b: V2): number => bin('-', bin('*', a.x, b.y), bin('*', a.y, b.x));
    const subV = (a: V2, b: V2): V2 => ({ x: bin('-', a.x, b.x), y: bin('-', a.y, b.y) });
    const lerpV = (a: V2, b: V2, t: number): V2 => ({ x: bin('+', a.x, bin('*', bin('-', b.x, a.x), t)), y: bin('+', a.y, bin('*', bin('-', b.y, a.y), t)) });
    const applyXf = (m: Record<string, number>, v: V2): V2 => ({
      x: bin('+', bin('+', bin('*', m.a, v.x), bin('*', m.c, v.y)), m.tx),
      y: bin('+', bin('+', bin('*', m.b, v.x), bin('*', m.d, v.y)), m.ty),
    });
    // projection p→segment [a,b] : t = clamp(dot(p−a, ab)/‖ab‖², 0, 1) — min/max A8 (seg
    // dégénéré a=b : t = 0/0 = na → absorbé → extrémité, pin kickoff) ; rend {t, point}
    const projSeg = (p: V2, a: V2, b: V2): { d2: number; pt: V2 } => {
      const ab = subV(b, a);
      const t = bin('/', dotV(subV(p, a), ab), dotV(ab, ab));
      const tc = m2('max', m2('min', t, this.cst(1, e)), this.cst(0, e));
      const pt: V2 = { x: bin('+', a.x, bin('*', ab.x, tc)), y: bin('+', a.y, bin('*', ab.y, tc)) };
      const dv = subV(p, pt);
      return { d2: dotV(dv, dv), pt };
    };
    switch (field) {
      case 'add': case 'sub': {
        const a = v2Of(0), b = v2Of(1);
        if (!a || !b) return null;
        const o = field === 'add' ? '+' : '-';
        return v2Node({ x: bin(o, a.x, b.x), y: bin(o, a.y, b.y) });
      }
      case 'scale': {
        const a = v2Of(0), s = scalN(1);
        if (!a || s === null) return null;
        return v2Node({ x: bin('*', a.x, s), y: bin('*', a.y, s) });
      }
      case 'dot': case 'cross': {
        const a = v2Of(0), b = v2Of(1);
        if (!a || !b) return null;
        return field === 'dot' ? dotV(a, b) : crossV(a, b);
      }
      case 'len': {
        const a = v2Of(0);
        return a ? m1('sqrt', dotV(a, a)) : null;
      }
      case 'norm': {
        const a = v2Of(0);
        if (!a) return null;
        const l = m1('sqrt', dotV(a, a));
        return v2Node({ x: bin('/', a.x, l), y: bin('/', a.y, l) });
      }
      case 'rotate': {
        const a = v2Of(0), th = scalN(1);
        if (!a || th === null) return null;
        const c = m1('cos', th), s = m1('sin', th);
        return v2Node({ x: bin('-', bin('*', a.x, c), bin('*', a.y, s)), y: bin('+', bin('*', a.x, s), bin('*', a.y, c)) });
      }
      case 'angle': {
        const a = v2Of(0);
        return a ? m2('atan2', a.y, a.x) : null;
      }
      case 'lerp': {
        const a = v2Of(0), b = v2Of(1), t = scalN(2);
        if (!a || !b || t === null) return null;
        return v2Node(lerpV(a, b, t));
      }
      case 'xfTranslate': case 'xfScale': case 'xfRotate': case 'xfSkew': {
        const p0 = scalN(0);
        if (p0 === null) return null;
        const one = this.cst(1, e), zero = this.cst(0, e);
        if (field === 'xfRotate') {
          const c = m1('cos', p0), s = m1('sin', p0);
          return xfNode({ a: c, b: s, c: this.node({ op: 'neg' }, [s], e, 'propagate'), d: c, tx: zero, ty: zero });
        }
        const p1 = scalN(1);
        if (p1 === null) return null;
        if (field === 'xfTranslate') return xfNode({ a: one, b: zero, c: zero, d: one, tx: p0, ty: p1 });
        if (field === 'xfScale') return xfNode({ a: p0, b: zero, c: zero, d: p1, tx: zero, ty: zero });
        return xfNode({ a: one, b: m1('tan', p1), c: m1('tan', p0), d: one, tx: zero, ty: zero }); // skew(ax, ay)
      }
      case 'compose': {
        const M = xfOf(0), N = xfOf(1);
        if (!M || !N) return null;
        return xfNode({
          a: bin('+', bin('*', M.a, N.a), bin('*', M.c, N.b)), b: bin('+', bin('*', M.b, N.a), bin('*', M.d, N.b)),
          c: bin('+', bin('*', M.a, N.c), bin('*', M.c, N.d)), d: bin('+', bin('*', M.b, N.c), bin('*', M.d, N.d)),
          tx: bin('+', bin('+', bin('*', M.a, N.tx), bin('*', M.c, N.ty)), M.tx),
          ty: bin('+', bin('+', bin('*', M.b, N.tx), bin('*', M.d, N.ty)), M.ty),
        });
      }
      case 'invert': {
        const M = xfOf(0);
        if (!M) return null;
        const det = bin('-', bin('*', M.a, M.d), bin('*', M.b, M.c));
        const sing = bit(cmp('==', det, this.cst(0, e)));
        const ok = notB(sing);
        const g = (v: number): number => sel(sing, naC(), bin('/', v, det));
        const ia = g(M.d), ib = g(this.node({ op: 'neg' }, [M.b], e, 'propagate')), ic = g(this.node({ op: 'neg' }, [M.c], e, 'propagate')), id = g(M.a);
        const itx = g(bin('-', bin('*', M.c, M.ty), bin('*', M.d, M.tx)));
        const ity = g(bin('-', bin('*', M.b, M.tx), bin('*', M.a, M.ty)));
        return this.recordNode(['ok', 'a', 'b', 'c', 'd', 'tx', 'ty'], [ok, ia, ib, ic, id, itx, ity], e);
      }
      case 'apply': {
        const M = xfOf(0);
        if (!M) return null;
        const v = v2Of(1);
        if (!v) return null;
        return v2Node(applyXf(M, v));
      }
      case 'applyAll': {
        const M = xfOf(0);
        if (!M) return null;
        const vs = vecV2Of(1);
        if (!vs) return null;
        const out = vs.map((v) => v2Node(applyXf(M, v)));
        return this.recordNode(out.map((_, i) => String(i)), out, e);
      }
      case 'bezier': {
        const ps: number[] = [];
        for (let i = 0; i < 4; i++) {
          const v = v2Of(i);
          if (!v) return null;
          ps.push(v2Node(v));
        }
        return this.recordNode(['p0', 'c0', 'c1', 'p1'], ps, e);
      }
      case 'bezierAt': case 'bezierSplit': {
        const bz = bzOf(0), t = scalN(1);
        if (!bz || t === null) return null;
        const q0 = lerpV(bz.p0, bz.c0, t), q1 = lerpV(bz.c0, bz.c1, t), q2 = lerpV(bz.c1, bz.p1, t);
        const r0 = lerpV(q0, q1, t), r1 = lerpV(q1, q2, t);
        const pt = lerpV(r0, r1, t);
        if (field === 'bezierAt') return v2Node(pt);
        const mk = (a: V2, b: V2, c: V2, d: V2): number => this.recordNode(['p0', 'c0', 'c1', 'p1'], [v2Node(a), v2Node(b), v2Node(c), v2Node(d)], e);
        return this.recordNode(['left', 'right'], [mk(bz.p0, q0, r0, pt), mk(pt, r1, q2, bz.p1)], e);
      }
      case 'bezierBbox': {
        // S13b : bbox EXACTE par racines de la dérivée (remplace le polygone de contrôle
        // conservatif S10c — enveloppe item 8). Par axe : B'(t)/3 = d0(1−t)² + 2d1(1−t)t
        // + d2t² avec d0 = c0−p0, d1 = c1−c0, d2 = p1−c1 ⇒ quadratique a·t²+b·t+c,
        // a = d0−2d1+d2, b = 2(d1−d0), c = d0. Racines gardées si t ∈ (0,1) STRICT (les
        // extrémités B(0)=p0/B(1)=p1 sont déjà candidates) ; a == 0 EXACT (la convention
        // det == 0 d'invert) → racine linéaire t = −c/b si b ≠ 0 ; disc < 0 → extrémités
        // seules. Un candidat invalide est REPLIÉ sur p0 (déjà candidat ⇒ le min/max ne
        // bouge pas) : un na de coefficient tombe en bit() absorbé ⇒ repli, jamais un na
        // fabriqué — une coordonnée na dégrade l'AXE aux extrémités restantes (min/max A8).
        // Évaluation B(t) = De Casteljau SCALAIRE par axe (t = nœud runtime, jamais la
        // forme polynomiale — le pin S10c).
        const bz = bzOf(0);
        if (!bz) return null;
        const zero = this.cst(0, e), one = this.cst(1, e), two = this.cst(2, e), four = this.cst(4, e);
        const negN = (x: number): number => this.node({ op: 'neg' }, [x], e, 'propagate');
        const lerp1 = (A: number, B: number, t: number): number => bin('+', A, bin('*', bin('-', B, A), t));
        const axis = (P0: number, C0: number, C1: number, P1: number): { lo: number; hi: number } => {
          const d0 = bin('-', C0, P0), d1 = bin('-', C1, C0), d2 = bin('-', P1, C1);
          const qa = bin('+', bin('-', d0, bin('*', two, d1)), d2);
          const qb = bin('*', two, bin('-', d1, d0));
          const qc = d0;
          const disc = bin('-', bin('*', qb, qb), bin('*', four, bin('*', qa, qc)));
          const sq = m1('sqrt', disc);
          const negB = negN(qb);
          const twoA = bin('*', two, qa);
          const tQp = bin('/', bin('+', negB, sq), twoA);
          const tQm = bin('/', bin('-', negB, sq), twoA);
          const tL = bin('/', negN(qc), qb);
          const aZ = bit(cmp('==', qa, zero));
          const dOk = bit(cmp('>=', disc, zero));
          const in01 = (t: number): number => andB(bit(cmp('<', zero, t)), bit(cmp('<', t, one)));
          const at = (t: number): number => {
            const q0 = lerp1(P0, C0, t), q1 = lerp1(C0, C1, t), q2 = lerp1(C1, P1, t);
            return lerp1(lerp1(q0, q1, t), lerp1(q1, q2, t), t);
          };
          const gate = (ok: number, t: number): number => sel(ok, at(t), P0);
          const cQp = gate(andB(notB(aZ), andB(dOk, in01(tQp))), tQp);
          const cQm = gate(andB(notB(aZ), andB(dOk, in01(tQm))), tQm);
          const cL = gate(andB(aZ, andB(notB(bit(cmp('==', qb, zero))), in01(tL))), tL);
          const cands = [P0, P1, cQp, cQm, cL];
          return { lo: cands.reduce((p, c) => m2('min', p, c)), hi: cands.reduce((p, c) => m2('max', p, c)) };
        };
        const X = axis(bz.p0.x, bz.c0.x, bz.c1.x, bz.p1.x);
        const Y = axis(bz.p0.y, bz.c0.y, bz.c1.y, bz.p1.y);
        return this.recordNode(['x', 'y', 'w', 'h'], [X.lo, Y.lo, bin('-', X.hi, X.lo), bin('-', Y.hi, Y.lo)], e);
      }
      case 'bezierLen': {
        const bz = bzOf(0);
        if (!bz) return null;
        const sc = this.constOf(this.expr(args[1].value, env) ?? -1);
        if (sc === null || !Number.isInteger(sc) || sc < 2 || sc > 64) return this.unsup(args[1], 'geom.bezierLen : samples = entier 2..64 const-foldé (§5.1)');
        const at = (t: number): V2 => {
          const tc = this.cst(t, e);
          const q0 = lerpV(bz.p0, bz.c0, tc), q1 = lerpV(bz.c0, bz.c1, tc), q2 = lerpV(bz.c1, bz.p1, tc);
          return lerpV(lerpV(q0, q1, tc), lerpV(q1, q2, tc), tc);
        };
        const pts: V2[] = [];
        for (let i = 0; i <= sc; i++) pts.push(at(i / sc));
        const segs: number[] = [];
        for (let i = 0; i < sc; i++) {
          const d = subV(pts[i + 1], pts[i]);
          segs.push(m1('sqrt', dotV(d, d)));
        }
        return this.pairwiseSum(segs, e);
      }
      case 'inRect': {
        const p = v2Of(0), r = rectOf(1);
        if (!p || !r) return null;
        const inX = andB(bit(cmp('>=', p.x, r.x)), bit(cmp('>=', bin('+', r.x, r.w), p.x)));
        const inY = andB(bit(cmp('>=', p.y, r.y)), bit(cmp('>=', bin('+', r.y, r.h), p.y)));
        return andB(inX, inY); // bornes INCLUSIVES (pin)
      }
      case 'inCircle': {
        const p = v2Of(0), c = v2Of(1), rad = scalN(2);
        if (!p || !c || rad === null) return null;
        const d = subV(p, c);
        return bit(cmp('>=', bin('*', rad, rad), dotV(d, d))); // d² ≤ r² — sans sqrt (exact)
      }
      case 'inPoly': {
        const p = v2Of(0), poly = vecV2Of(1);
        if (!p || !poly) return null;
        if (poly.length < 3) return this.unsup(args[1], 'geom.inPoly : polygone ≥ 3 sommets');
        // even-odd ray-cast (+x) — bord = épinglé-impl (kickoff) ; arête horizontale :
        // cond = 0 ⇒ select court-circuite (jamais de na de division dans le verdict)
        let acc = this.cst(0, e);
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i], b = poly[(i + 1) % poly.length];
          const above = bit(cmp('<', p.y, a.y)); // ai au-dessus de py ?
          const babove = bit(cmp('<', p.y, b.y));
          const cond = bin('-', bin('+', above, babove), bin('*', this.cst(2, e), bin('*', above, babove))); // XOR arithmétique
          const xc = bin('+', a.x, bin('/', bin('*', bin('-', p.y, a.y), bin('-', b.x, a.x)), bin('-', b.y, a.y)));
          const hitE = sel(cond, bit(cmp('<', p.x, xc)), this.cst(0, e));
          acc = bin('-', bin('+', acc, hitE), bin('*', this.cst(2, e), bin('*', acc, hitE))); // parité XOR
        }
        return acc;
      }
      case 'distToSeg': case 'nearestOnSeg': {
        const p = v2Of(0), a = v2Of(1), b = v2Of(2);
        if (!p || !a || !b) return null;
        const pr = projSeg(p, a, b);
        return field === 'distToSeg' ? m1('sqrt', pr.d2) : v2Node(pr.pt);
      }
      case 'nearestOnPath': {
        const p = v2Of(0), pts = vecV2Of(1);
        if (!p || !pts) return null;
        if (pts.length < 2) return this.unsup(args[1], 'geom.nearestOnPath : polyline ≥ 2 points');
        let best = projSeg(p, pts[0], pts[1]);
        for (let i = 1; i < pts.length - 1; i++) {
          const cand = projSeg(p, pts[i], pts[i + 1]);
          const better = bit(cmp('<', cand.d2, best.d2)); // STRICT < : le PREMIER gagne les ex æquo
          best = { d2: sel(better, cand.d2, best.d2), pt: { x: sel(better, cand.pt.x, best.pt.x), y: sel(better, cand.pt.y, best.pt.y) } };
        }
        return v2Node(best.pt);
      }
      case 'nearestOnBezier': {
        // S13d (enveloppe : le bezier composait nearestOnPath À LA MAIN) : projection sur
        // la polyline ÉCHANTILLONNÉE du bezier — MÊME échantillonnage De Casteljau à compte
        // CONST que bezierLen (t = i/samples), MÊME argmin projSeg STRICT-< premier-gagne
        // que nearestOnPath. APPROXIMATION documentée : le point rendu vit sur la polyline
        // échantillonnée, PAS le pied analytique (résolution de cubique hors-budget — la
        // convention v1 miroir bezierLen) ; samples ∈ [2, 64] (§5.1 ; le budget de graphe
        // reste le garde-fou résiduel aux comptes extrêmes, précédent impliedVol maxIter).
        // Hérités : seg dégénéré / p na → absorption projSeg vers l'extrémité (pin kickoff).
        const p = v2Of(0);
        if (!p) return null;
        const bz = bzOf(1);
        if (!bz) return null;
        const sc = this.constOf(this.expr(args[2].value, env) ?? -1);
        if (sc === null || !Number.isInteger(sc) || sc < 2 || sc > 64) return this.unsup(args[2], 'geom.nearestOnBezier : samples = entier 2..64 const-foldé (§5.1)');
        const at = (t: number): V2 => {
          const tc = this.cst(t, e);
          const q0 = lerpV(bz.p0, bz.c0, tc), q1 = lerpV(bz.c0, bz.c1, tc), q2 = lerpV(bz.c1, bz.p1, tc);
          return lerpV(lerpV(q0, q1, tc), lerpV(q1, q2, tc), tc);
        };
        const pts: V2[] = [];
        for (let i = 0; i <= sc; i++) pts.push(at(i / sc));
        let best = projSeg(p, pts[0], pts[1]);
        for (let i = 1; i < sc; i++) {
          const cand = projSeg(p, pts[i], pts[i + 1]);
          const better = bit(cmp('<', cand.d2, best.d2)); // STRICT < : le PREMIER gagne les ex æquo
          best = { d2: sel(better, cand.d2, best.d2), pt: { x: sel(better, cand.pt.x, best.pt.x), y: sel(better, cand.pt.y, best.pt.y) } };
        }
        return v2Node(best.pt);
      }
      case 'segXseg': case 'lineXline': {
        const a1 = v2Of(0), a2 = v2Of(1), b1 = v2Of(2), b2 = v2Of(3);
        if (!a1 || !a2 || !b1 || !b2) return null;
        const r = subV(a2, a1), s = subV(b2, b1);
        const den = crossV(r, s);
        const qp = subV(b1, a1);
        const t = bin('/', crossV(qp, s), den);
        const u = bin('/', crossV(qp, r), den);
        const nz0 = notB(bit(cmp('==', den, this.cst(0, e))));
        let hit = nz0;
        if (field === 'segXseg') {
          const in01 = (v: number): number => andB(bit(cmp('>=', v, this.cst(0, e))), bit(cmp('>=', this.cst(1, e), v)));
          // bit() = nz(cmp, 0) : le na de t/u (den = 0) est ABSORBÉ à 0 — hit reste 0/1 pur
          hit = andB(hit, andB(in01(t), in01(u)));
        }
        const px = sel(hit, bin('+', a1.x, bin('*', t, r.x)), naC());
        const py = sel(hit, bin('+', a1.y, bin('*', t, r.y)), naC());
        return this.recordNode(['hit', 'x', 'y'], [hit, px, py], e);
      }
      case 'rectXrect': {
        const A = rectOf(0), B = rectOf(1);
        if (!A || !B) return null;
        const ox = andB(bit(cmp('>=', bin('+', A.x, A.w), B.x)), bit(cmp('>=', bin('+', B.x, B.w), A.x)));
        const oy = andB(bit(cmp('>=', bin('+', A.y, A.h), B.y)), bit(cmp('>=', bin('+', B.y, B.h), A.y)));
        return andB(ox, oy); // contact inclus (pin)
      }
      case 'bboxUnion': case 'bboxIntersect': {
        const A = rectOf(0), B = rectOf(1);
        if (!A || !B) return null;
        if (field === 'bboxUnion') {
          const x0 = m2('min', A.x, B.x), y0 = m2('min', A.y, B.y);
          const x1 = m2('max', bin('+', A.x, A.w), bin('+', B.x, B.w));
          const y1 = m2('max', bin('+', A.y, A.h), bin('+', B.y, B.h));
          return this.recordNode(['x', 'y', 'w', 'h'], [x0, y0, bin('-', x1, x0), bin('-', y1, y0)], e);
        }
        const ix = m2('max', A.x, B.x), iy = m2('max', A.y, B.y);
        const ex = m2('min', bin('+', A.x, A.w), bin('+', B.x, B.w));
        const ey = m2('min', bin('+', A.y, A.h), bin('+', B.y, B.h));
        // vide → w/h CLAMPÉS 0 (zéro-aire, JAMAIS na — le contrat treemap/partition transposé)
        return this.recordNode(['x', 'y', 'w', 'h'], [ix, iy, m2('max', bin('-', ex, ix), this.cst(0, e)), m2('max', bin('-', ey, iy), this.cst(0, e))], e);
      }
      case 'snapToGrid': {
        const p = v2Of(0), st = scalN(1);
        if (!p || st === null) return null;
        const snap = (v: number): number => bin('*', m1('round', bin('/', v, st)), st);
        return v2Node({ x: snap(p.x), y: snap(p.y) });
      }
      case 'snapToPoints': {
        const p = v2Of(0), cands = vecV2Of(1), tol = scalN(2);
        if (!p || !cands || tol === null) return null;
        if (cands.length < 1) return this.unsup(args[1], 'geom.snapToPoints : candidats ≥ 1');
        const d2Of = (c: V2): number => { const d = subV(p, c); return dotV(d, d); };
        let bD = d2Of(cands[0]), bX = cands[0].x, bY = cands[0].y, bI = this.cst(0, e);
        for (let i = 1; i < cands.length; i++) {
          const d2 = d2Of(cands[i]);
          const better = bit(cmp('<', d2, bD)); // STRICT < : le premier gagne
          bD = sel(better, d2, bD); bX = sel(better, cands[i].x, bX); bY = sel(better, cands[i].y, bY); bI = sel(better, this.cst(i, e), bI);
        }
        const snapped = bit(cmp('>=', bin('*', tol, tol), bD));
        return this.recordNode(['snapped', 'x', 'y', 'idx'], [snapped, sel(snapped, bX, naC()), sel(snapped, bY, naC()), sel(snapped, bI, naC())], e);
      }
      case 'hull': {
        // S13e : enveloppe convexe par MARCHE DE JARVIS déroulée — l'item « hull différé-
        // enveloppe » RÉALISÉ (gift-wrapping STACK-FREE ; le monotone-chain du design §6b
        // coûtait 2 tris stables + pile déroulée > budget — la marche est l'équivalent
        // sans pile, ~24·n² nœuds mesurés garde comprise, n ≤ HULL_MAX=10 la borne). Sortie
        // { verts, count } : le hull est un SOUS-ENSEMBLE en ordre CCW (repère y-HAUT ;
        // à l'écran y-bas il se lit CW), NA-paddé — PAS positionnel (documenté comme le
        // tri). Tout en REGISTRES + selects, 0 indexation runtime :
        // · start = plus-à-gauche (min x, tie min y), premier-gagne STRICT ; ÉLIGIBILITÉ
        //   par point (x==x ∧ y==y — un point à coordonnée na est INVISIBLE, hull des
        //   restants, l'esprit min/max A8) ; seed (+Inf,+Inf) — AUCUN point éligible →
        //   alive0 = 0 → count 0, tous les slots na (des coords ±Inf réelles sont
        //   hors-domaine déterministe, la classe BS-négatifs) ;
        // · marche : nxt s'AUTO-AMORCE à cur (orient(cur,cur,r) = 0 EXACT et d² = 0 ⇒ le
        //   1er candidat DISTINCT est pris par la voie tie-farther — zéro machinerie de
        //   seed) ; prise si orient(cur,nxt,r) < 0 (r strictement plus-CW du bord) OU
        //   (orient == 0 ET plus-loin : les colinéaires s'étendent à l'EXTRÊME — les
        //   points de bord intermédiaires sont EXCLUS, hull STRICT) ; un candidat à na
        //   s'auto-exclut (orient/d² na → bits 0) ;
        // · arrêt par ÉGALITÉ DE VALEUR à TOUT sommet DÉJÀ ÉMIS (« dead-on-revisit », le
        //   seal r2 : sur des entrées QUASI-colinéaires — chaque point à un sub-ULP d'une
        //   droite — l'orientation fp fait OSCILLER la marche entre deux sommets non-start
        //   en 2-cycle ; le seul arrêt nxt == start ne tombait jamais ⇒ MULTISET émis,
        //   contrat SOUS-ENSEMBLE violé. En arithmétique EXACTE la marche de Jarvis ne
        //   revisite QUE start ⇒ la garde généralisée est un SUR-ENSEMBLE strict de
        //   l'arrêt classique, comportement inchangé sur entrées propres ; en dégénéré fp
        //   elle TERMINE au premier doublon — sous-ensemble DISTINCT restauré. Un doublon
        //   du start se confond toujours — dégénérescence documentée) ; avance
        //   INCONDITIONNELLE (slots morts masqués) ; count = Σ alive. Dégénérés PAR LA
        //   MÊME MÉCANIQUE (zéro cas spécial) : n=1 → 1 ; doublons purs → 1 ;
        //   colinéaires → 2 (les extrêmes) ; carré+intérieur → 4.
        const pts = vecV2Of(0);
        if (!pts) return null;
        const n = pts.length;
        if (n > HULL_MAX) return this.unsup(args[0], `geom.hull : marche de Jarvis DÉROULÉE — vec ≤ ${HULL_MAX} points (~24·n² nœuds, n=12 dépasse maxNodes ; reçu ${n})`);
        const orB = (a: number, b: number): number => this.node({ op: 'logic', o: 'or' }, [a, b], e, 'propagate');
        const zero = this.cst(0, e), inf = this.cst(Infinity, e);
        const selfEq = (v: number): number => bit(cmp('==', v, v)); // 1 ssi non-na
        let sX = inf, sY = inf;
        for (let i = 0; i < n; i++) {
          const elig = andB(selfEq(pts[i].x), selfEq(pts[i].y));
          const lt = bit(cmp('<', pts[i].x, sX));
          const tieY = andB(bit(cmp('==', pts[i].x, sX)), bit(cmp('<', pts[i].y, sY)));
          const better = andB(elig, orB(lt, tieY));
          sX = sel(better, pts[i].x, sX); sY = sel(better, pts[i].y, sY);
        }
        let alive = notB(bit(cmp('==', sX, inf))); // 0 éligible → mort-né (count 0)
        let curX = sX, curY = sY;
        let count = zero;
        const outX: number[] = [], outY: number[] = [];
        const emitted: { x: number; y: number }[] = []; // snapshots REGISTRES (pré-masquage)
        for (let k2 = 0; k2 < n; k2++) {
          outX.push(sel(alive, curX, naC()));
          outY.push(sel(alive, curY, naC()));
          emitted.push({ x: curX, y: curY });
          count = bin('+', count, alive);
          let nxtX = curX, nxtY = curY, nxtD2 = zero; // auto-amorce
          for (let r = 0; r < n; r++) {
            const bx = bin('-', nxtX, curX), by = bin('-', nxtY, curY);
            const cx = bin('-', pts[r].x, curX), cy = bin('-', pts[r].y, curY);
            const orient = bin('-', bin('*', bx, cy), bin('*', by, cx));
            const d2r = bin('+', bin('*', cx, cx), bin('*', cy, cy));
            const take = orB(bit(cmp('<', orient, zero)), andB(bit(cmp('==', orient, zero)), bit(cmp('<', nxtD2, d2r))));
            nxtX = sel(take, pts[r].x, nxtX); nxtY = sel(take, pts[r].y, nxtY); nxtD2 = sel(take, d2r, nxtD2);
          }
          // dead-on-revisit : nxt ∈ {émis 0..k} (start = émis 0 ⇒ l'arrêt classique est
          // le cas particulier j=0 ; les registres morts comparent vers des valeurs figées
          // — sans effet, les slots sont déjà masqués)
          let revisit = andB(bit(cmp('==', nxtX, emitted[0].x)), bit(cmp('==', nxtY, emitted[0].y)));
          for (let j = 1; j <= k2; j++) {
            revisit = orB(revisit, andB(bit(cmp('==', nxtX, emitted[j].x)), bit(cmp('==', nxtY, emitted[j].y))));
          }
          alive = andB(alive, notB(revisit));
          curX = nxtX; curY = nxtY;
        }
        const verts = outX.map((x, i) => this.recordNode(['x', 'y'], [x, outY[i]], e));
        return this.recordNode(['verts', 'count'], [this.recordNode(verts.map((_, i) => String(i)), verts, e), count], e);
      }
      default:
        return this.unsup(e, `« geom.${field} » est inconnu (§6b)`);
    }
  }

  /** S10d + S13a : layout.* (§6b, amendements #1/#3) — partition = cumsum 1-D proportionnel
   * (les préfixes sont des SORTIES distinctes ⇒ CHAÎNE GAUCHE épinglée, ≠ pairwise-
   * réduction) ; treemap (S13a — l'esquisse rowId du handoff RÉALISÉE) = SQUARIFY réel
   * Bruls–Huizing–van Wijk pour n ≤ SQUARIFY_MAX (tri desc épinglé sortLanes/réseau +
   * marche à registres fusionnée [s/amax/amin + rect restant, coupe si worstWith >
   * worstWithout STRICT — égalité JOINT, la lettre « while improves »] + rowId prefix-sum
   * + géométrie par selects + RE-ATTACHE aux positions d'entrée par idx transporté),
   * AU-DELÀ retombée SLICE-DICE S10d scellée (même contrat, qualité d'aspect moindre —
   * totalité préservée, owner ratifie). Contrat de l'amendement #1 tenu aux DEUX chemins :
   * positionnel ret[j] ↔ weights[j] ; poids 0 → cellule zéro-mesure EXACTE (slice-dice :
   * même nœud de préfixe ; squarify : parts GARDÉES sel(a==0, 0, ·) + bande zéro-somme
   * t = sel(s==0, 0, s/L) → rect {x0, y0, 0, 0} au coin consommé, jamais na — un poids 0
   * fait TOUJOURS couper [amin'=0 ⇒ worstWith=+∞, d3-conforme] et les zéros se groupent
   * en UNE rangée zéro-somme de queue [cmp vs na-worst → 0 → joint]) ; total = 0 → na
   * (0/0) ; poids na → le total propage : les MESURES (w/h) et offsets long-côté na,
   * mais les origines court-côté peuvent RESTER finies (bits de coupe/dir absorbés → les
   * registres du rect se figent aux consts) — cellules INUTILISABLES sans être
   * uniformément na, les DEUX chemins (le slice-dice fige pareillement son origine
   * court-côté sel(dir, na, F)), documenté ; poids négatifs = hors-domaine déterministe
   * sans clamp (classe BS-négatifs) ; borne dénormale (seal r2) : Σpoids < ~1.3e-307 ⇒
   * scale = W·H/total DÉBORDE → cellules na (déterministe, parité tenue, transition
   * propre — la frontière « total ≈ 0 » du même régime que total = 0 ; non-physique :
   * des poids individuels 1e-300 restent finis). */
  private layoutStd(field: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    if (field !== 'partition' && field !== 'treemap') return this.unsup(e, `« layout.${field} » est inconnu (§6b — partition/treemap v1)`);
    const bin = (o: '+' | '-' | '*' | '/', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
    const sel = (c: number, a: number, b: number): number => this.node({ op: 'select' }, [c, a, b], e, 'propagate');
    const wid = this.expr(args[0].value, env);
    if (wid === null) return null;
    const elems = this.vecElems(wid, args[0].value, args[0], `layout.${field}`);
    if (elems === null) return null;
    if (elems.some((v) => this.isBundleNode(v))) return this.unsup(args[0], `layout.${field} : poids SCALAIRES attendus`);
    if (elems.some((v) => this.decOf.has(v))) return this.unsup(args[0], `layout.${field} : poids décimal — toFloat (A11)`);
    const ws = elems.map((v) => this.sampled(v, e));
    const fid = this.expr(args[1].value, env);
    if (fid === null) return null;
    const need = field === 'partition' ? ['lo', 'hi'] : ['x', 'y', 'w', 'h'];
    const parts = this.recordParts(fid);
    if (!parts) return this.unsup(args[1], `layout.${field} : record{${need.join(', ')}} attendu`);
    const F: Record<string, number> = Object.create(null);
    for (const f of need) {
      const idx = parts.fields.indexOf(f);
      if (idx < 0) return this.unsup(args[1], `layout.${field} : champ « ${f} » manquant`);
      const d = parts.deps[idx];
      if (this.isBundleNode(d) || this.decOf.has(d)) return this.unsup(args[1], `layout.${field} : ${f} scalaire f64 attendu`);
      F[f] = this.sampled(d, e);
    }
    // préfixes p_0 = 0, p_{j+1} = p_j + w_j — CHAÎNE GAUCHE (sorties distinctes, pin S10d)
    const prefix: number[] = [this.cst(0, e)];
    for (const w of ws) prefix.push(bin('+', prefix[prefix.length - 1], w));
    const total = prefix[ws.length];
    if (field === 'partition') {
      const span = bin('-', F.hi, F.lo);
      const cells = ws.map((_, j) => {
        const lo = bin('+', F.lo, bin('/', bin('*', prefix[j], span), total));
        const hi = bin('+', F.lo, bin('/', bin('*', prefix[j + 1], span), total));
        return this.recordNode(['lo', 'hi'], [lo, hi], e);
      });
      return this.recordNode(cells.map((_, i) => String(i)), cells, e);
    }
    if (ws.length <= SQUARIFY_MAX) {
      // S13a — SQUARIFY réel (voir le doc-bloc de tête ; registres + selects, 0 indexation
      // runtime). Les émissions locales miroir geomStd (bit = nz(cmp,·) absorbant).
      const n = ws.length;
      const zero = this.cst(0, e);
      const cmp = (o: '==' | '<' | '>=', a: number, b: number): number => this.node({ op: 'cmp', o }, [a, b], e, 'propagate');
      const bit = (x: number): number => this.node({ op: 'nz' }, [x, zero], e, 'absorb');
      const m2 = (fn: 'min' | 'max', a: number, b: number): number => this.node({ op: 'math', fn }, [a, b], e, 'absorb'); // [R27] miroir geomStd — le nœud skippe, l'étiquette le dit (§16)
      // tri DESC STABLE épinglé (sortLanes : −clé, na → slot décalé r+n + clé +∞) ; idx
      // transporté par le réseau, dé-décalé au scatter (le pin sortBy/topK, S4)
      const lanes = this.sortLanes(ws, true, e);
      const sorted = this.vecSortNetwork(ws, lanes.keys, lanes.idxs, e);
      const nC = this.cst(n, e);
      const origIdx = sorted.idxs.map((ix) => bin('-', ix, bin('*', nC, bit(cmp('>=', ix, nC)))));
      const scale = bin('/', bin('*', F.w, F.h), total);
      const a = sorted.elems.map((w) => bin('*', w, scale));
      // marche fusionnée : registres (s, amax, amin) de rangée + (x0, y0, Wr, Hr) du rect
      // restant ; à chaque p : worst SANS vs AVEC (formules amax/amin/s classiques BHvW),
      // coupe b_p sur STRICT < ; le snapshot de bande (pré-blend) capture la rangée FERMÉE
      let x0 = F.x, y0 = F.y, Wr = F.w, Hr = F.h;
      let s = a[0], amax = a[0], amin = a[0];
      const worst = (ss: number, mx: number, mn: number, L2: number): number =>
        m2('max', bin('/', bin('*', L2, mx), bin('*', ss, ss)), bin('/', bin('*', ss, ss), bin('*', L2, mn)));
      const lay = (): { bx: number; by: number; bw: number; bh: number; dir: number; nx0: number; ny0: number; nW: number; nH: number } => {
        const dir = bit(cmp('>=', Wr, Hr)); // 1 = bande VERTICALE (côté court = Hr)
        const L = m2('min', Wr, Hr);
        const t = sel(bit(cmp('==', s, zero)), zero, bin('/', s, L)); // rangée zéro-somme → bande 0 (jamais 0/0)
        return {
          bx: x0, by: y0, bw: sel(dir, t, Wr), bh: sel(dir, Hr, t), dir,
          nx0: bin('+', x0, sel(dir, t, zero)), ny0: bin('+', y0, sel(dir, zero, t)),
          nW: bin('-', Wr, sel(dir, t, zero)), nH: bin('-', Hr, sel(dir, zero, t)),
        };
      };
      const cutB: number[] = [zero];
      const cPrev: number[] = []; // c_{p−1} par p (pour le match de bande au rowId fermé)
      const snaps: { bx: number; by: number; bw: number; bh: number; dir: number }[] = [{ bx: zero, by: zero, bw: zero, bh: zero, dir: zero }];
      const cId: number[] = [zero]; // c_0 = 0
      for (let p = 1; p < n; p++) {
        const L = m2('min', Wr, Hr);
        const L2 = bin('*', L, L);
        const wo = worst(s, amax, amin, L2);
        const s2 = bin('+', s, a[p]), amax2 = m2('max', amax, a[p]), amin2 = m2('min', amin, a[p]);
        const wi = worst(s2, amax2, amin2, L2);
        const b = bit(cmp('<', wo, wi)); // coupe si AJOUTER dégrade STRICTEMENT (égalité/na → joint)
        cutB.push(b);
        const laid = lay(); // pré-blend : la rangée qui SE FERME si b=1
        snaps.push(laid);
        x0 = sel(b, laid.nx0, x0); y0 = sel(b, laid.ny0, y0);
        Wr = sel(b, laid.nW, Wr); Hr = sel(b, laid.nH, Hr);
        s = sel(b, a[p], s2); amax = sel(b, a[p], amax2); amin = sel(b, a[p], amin2);
        cPrev.push(cId[p - 1]);
        cId.push(bin('+', cId[p - 1], b));
      }
      const fin = lay(); // la DERNIÈRE rangée (jamais coupée) = l'état final des registres
      // géométrie par item (position TRIÉE p) : bande du rowId via chaîne de selects sur
      // les snapshots de coupe (match = b_k · [c_p == c_{k−1}] — au plus UN match, le
      // produit de bits est l'AND arithmétique du pin inPoly), repli = bande finale
      const rects: { x: number; y: number; w: number; h: number }[] = [];
      // matrice d'égalité de rowId par paire ORDONNÉE (émission canonique q<p, CSE une fois)
      const eqM: number[][] = Array.from({ length: n }, () => []);
      for (let q = 0; q < n; q++) for (let p2 = q + 1; p2 < n; p2++) eqM[q][p2] = bit(cmp('==', cId[q], cId[p2]));
      for (let p = 0; p < n; p++) {
        let bx = fin.bx, by = fin.by, bw = fin.bw, bh = fin.bh, bd = fin.dir;
        for (let k = 1; k < n; k++) {
          const match = bin('*', cutB[k], bit(cmp('==', cId[p], cPrev[k - 1])));
          bx = sel(match, snaps[k].bx, bx); by = sel(match, snaps[k].by, by);
          bw = sel(match, snaps[k].bw, bw); bh = sel(match, snaps[k].bh, bh);
          bd = sel(match, snaps[k].dir, bd);
        }
        let pre = zero, rowSum = a[p];
        for (let q = 0; q < n; q++) {
          if (q === p) continue;
          const eq = q < p ? eqM[q][p] : eqM[p][q];
          rowSum = bin('+', rowSum, bin('*', a[q], eq));
          if (q < p) pre = bin('+', pre, bin('*', a[q], eq));
        }
        const off = sel(bit(cmp('==', rowSum, zero)), zero, bin('/', pre, rowSum)); // rangée zéro-somme → tout au coin
        const share = sel(bit(cmp('==', a[p], zero)), zero, bin('/', a[p], rowSum)); // poids 0 → part 0 EXACTE
        rects.push({
          x: sel(bd, bx, bin('+', bx, bin('*', off, bw))),
          y: sel(bd, bin('+', by, bin('*', off, bh)), by),
          w: sel(bd, bw, bin('*', share, bw)),
          h: sel(bd, bin('*', share, bh), bh),
        });
      }
      // RE-ATTACHE positionnelle : cellule d'entrée j = Σ_p rects[p]·[origIdx_p == j]
      const cells2 = ws.map((_, j) => {
        const jC = this.cst(j, e);
        let rx = zero, ry = zero, rw = zero, rh = zero;
        for (let p = 0; p < n; p++) {
          const hit = bit(cmp('==', origIdx[p], jC));
          rx = sel(hit, rects[p].x, rx); ry = sel(hit, rects[p].y, ry);
          rw = sel(hit, rects[p].w, rw); rh = sel(hit, rects[p].h, rh);
        }
        return this.recordNode(['x', 'y', 'w', 'h'], [rx, ry, rw, rh], e);
      });
      return this.recordNode(cells2.map((_, i) => String(i)), cells2, e);
    }
    // treemap slice-dice (n > SQUARIFY_MAX — la retombée S10d scellée) : dir = (w ≥ h) →
    // découpe le CÔTÉ LONG
    const dir = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '>=' }, [F.w, F.h], e, 'propagate'), this.cst(0, e)], e, 'absorb');
    const cells = ws.map((w, j) => {
      const off = bin('/', prefix[j], total);
      const frac = bin('/', w, total);
      const hx = bin('+', F.x, bin('*', off, F.w)), hw = bin('*', frac, F.w);
      const vy = bin('+', F.y, bin('*', off, F.h)), vh = bin('*', frac, F.h);
      return this.recordNode(['x', 'y', 'w', 'h'], [
        sel(dir, hx, F.x), sel(dir, F.y, vy),
        sel(dir, hw, F.w), sel(dir, F.h, vh),
      ], e);
    });
    return this.recordNode(cells.map((_, i) => String(i)), cells, e);
  }

  /** T3 collections (§3.5) : window / fold / map / loop — DÉPLIAGE compile-time. */
  private collection(name: string, e: { from: number; to: number }, args: Arg[], env: Map<string, number>): number | null {
    if (name === 'window') {
      // window(x, n) → vec<κ>[n] CHRONOLOGIQUE (élément 0 = le plus ancien, n−1 = la barre
      // courante) : [x[n−1], …, x[1], x] — les délais héritent l'interception @clock
      // (window sous @ = fenêtre d'UNITÉS). n = CONST dans la tranche (fenêtre dépliée).
      if (args.length !== 2) return this.unsup(e, 'window attend (série, n)');
      const x = this.expr(args[0].value, env);
      if (x === null) return null;
      const nD = this.expr(args[1].value, env);
      if (nD === null) return null;
      const nv = this.nodes[nD].o;
      if (nv.op !== 'const') return this.unsup(args[1], 'n de window CONST exigé dans la tranche (fenêtre dépliée au lowering)');
      if (!Number.isInteger(nv.v) || nv.v < 1 || nv.v > this.nMax) { this.err('ErrArg', args[1], `n de window : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv.v}`); return null; }
      const n = nv.v;
      const deps: number[] = [];
      for (let k = 0; k < n; k++) {
        const lag = n - 1 - k;
        deps.push(lag === 0 ? x : this.node({ op: 'delay', n: lag }, [x], e, 'warmup'));
      }
      return this.recordNode(deps.map((_, i) => String(i)), deps, e);
    }
    if (name === 'fold') {
      // fold(vec, seed, (acc, el) -> corps) — dépliage chronologique 0..n−1 (§3.5 : un
      // `for i=0..n-1` TOTAL) ; le corps est re-loweré PAR élément (substitution pure).
      if (args.length !== 3) return this.unsup(e, 'fold attend (vec, seed, (acc, el) -> corps)');
      const v = this.expr(args[0].value, env);
      if (v === null) return null;
      const elems = this.vecElems(v, args[0].value, args[0], 'fold');
      if (elems === null) return null;
      const seed = this.expr(args[1].value, env);
      if (seed === null) return null;
      const lam = this.lambdaOf(args[2], 2, 'fold', env);
      if (lam === null) return null;
      let acc = seed;
      for (const el of elems) {
        const next = lam.apply([acc, el], args[2]);
        if (next === null) return null;
        acc = next;
      }
      return acc;
    }
    if (name === 'map') {
      // map(vec, (el) -> corps) → vec même longueur
      if (args.length !== 2) return this.unsup(e, 'map attend (vec, (el) -> corps)');
      const v = this.expr(args[0].value, env);
      if (v === null) return null;
      const elems = this.vecElems(v, args[0].value, args[0], 'map');
      if (elems === null) return null;
      const lam = this.lambdaOf(args[1], 1, 'map', env);
      if (lam === null) return null;
      const deps: number[] = [];
      for (const el of elems) {
        const out = lam.apply([el], args[1]);
        if (out === null) return null;
        deps.push(out);
      }
      return this.recordNode(deps.map((_, i) => String(i)), deps, e);
    }
    // loop(max, init, (prev) -> pas) — itération BORNÉE dépliée (le `while` pratique de
    // Pine, §3.5/§3.6) ; max = CONST (le budget de nœuds §3.2.7 borne le produit
    // max × |corps| — dépassement = [ErrTotal] net, jamais un déroulé pathologique).
    if (args.length !== 3 && args.length !== 4) return this.unsup(e, 'loop attend (max, init, (prev) -> pas, until?)'); // T1 : 4e arg optionnel
    const mD = this.expr(args[0].value, env);
    if (mD === null) return null;
    const mo = this.nodes[mD].o;
    if (mo.op !== 'const') return this.unsup(args[0], 'max de loop CONST exigé dans la tranche (boucle dépliée au lowering)');
    if (!Number.isInteger(mo.v) || mo.v < 1 || mo.v > this.nMax) { this.err('ErrArg', args[0], `max de loop : entier 0 < n ≤ ${this.nMax} exigé — reçu ${mo.v}`); return null; } // min 1 ≡ la règle cap d'infer ([Window]/[VecFill])
    const init = this.expr(args[1].value, env);
    if (init === null) return null;
    const lam = this.lambdaOf(args[2], 1, 'loop', env);
    if (lam === null) return null;
    // T1 (T-K1, conformité item 4) : 4e arg OPTIONNEL `until` (état)->signal — sémantique
    // PRÉ-TEST épinglée (recursion §3.0/§8) : l'état au PREMIER until-vrai est GELÉ (init
    // convergé ⇒ 0 pas ; max sans until-vrai ⇒ round max). v1 = SELECT-GATING dans le
    // dépliage : s' = select(until(s), s, pas(s)) — byte-identique aux 3 moteurs par
    // construction (mêmes nœuds), budget statique inchangé (max × corps, l'until s'ajoute
    // au corps). Le nœud-boucle wasm (br_if, étage 1 du plan bounded-loops) est
    // l'optimisation ULTÉRIEURE consignée — MÊME contrat d'octets, économie de travail.
    const lamU = args.length >= 4 ? this.lambdaOf(args[3], 1, 'until de loop', env) : null;
    if (args.length >= 4 && lamU === null) return null;
    let acc = init;
    for (let k = 0; k < mo.v; k++) {
      let gate: number | null = null;
      if (lamU !== null) {
        gate = lamU.apply([acc], args[3]);
        if (gate === null) return null;
      }
      const next = lam.apply([acc], args[2]);
      if (next === null) return null;
      // T1-R2 finding 1 : l'ÉTAT gelé peut être STRUCTURÉ (record/variant — le même état
      // que la forme 3-args porte déjà) : un bundle se gate CHAMP PAR CHAMP via
      // selectBundles (la brique partagée de if/match/?? ; cond PARTAGÉE ⇒ per-champ ≡
      // whole-value). Le scalaire garde son select brut — mêmes nœuds qu'avant, byte-parité
      // du golden Newton préservée par construction.
      if (gate === null) {
        acc = next;
      } else if (this.isBundleNode(acc) || this.isBundleNode(next)) {
        const sel = this.selectBundles(gate, acc, next, e);
        if (sel === null) return null;
        acc = sel;
      } else {
        // ceinture A11 (round T1-R3) : un état DÉCIMAL nu perçait le gel en select brut —
        // dag « réussi » puis les 5 moteurs en crash « dag forgé ». Miroir des ceintures
        // de if/??/selectBundles (:7171) : unsup NOMMÉ, jamais un nœud dec sous select.
        if (this.decOf.has(acc) || this.decOf.has(next)) {
          return this.unsup(e, 'until de loop sur un état décimal — un décimal est un scalaire par-run en ANALYSE (A11) : convertir (toFloat) avant de geler');
        }
        acc = this.node({ op: 'select' }, [gate, acc, next], e, 'propagate');
      }
    }
    return acc;
  }

  /** T6b : les champs d'un bundle de VARIANT — `_tag` puis `_p0.._p(m−1)`. */
  private variantFields(variant: string): string[] {
    const m = this.variantSlots.get(variant) ?? 0;
    // le nom du champ de tag PORTE le variant : deux variants de même largeur ne se
    // confondent jamais, et un select/== entre variants DIFFÉRENTS échoue proprement
    // (champs ≠) au lieu de mélanger des tags incompatibles.
    return [`${TAG_FIELD}${variant}`, ...Array.from({ length: m }, (_, i) => `_p${i}`)];
  }

  /** T6b : le variant d'un bundle (null si ce n'est pas un bundle de variant). */
  private variantOfBundle(id: number): string | null {
    const o = this.nodes[id].o;
    if (o.op !== 'record' || o.fields.length === 0 || !o.fields[0].startsWith(TAG_FIELD)) return null;
    return o.fields[0].slice(TAG_FIELD.length);
  }

  /** T6b : CONSTRUCTION d'une valeur de variant (défonctionnalisation) — bundle
   * { _tag: const(index), _p0..: charges, slots inutilisés: na }. Un ctor NULLAIRE est une
   * valeur (pas un appel) ; un ctor à charge s'applique. */
  private ctorValue(key: string, argNodes: number[], at: { from: number; to: number }): number | null {
    const c = this.ctors.get(key);
    if (!c) return this.unsup(at, `constructeur « ${key} » inconnu`);
    if (argNodes.length !== c.arity) {
      return this.unsup(at, `« ${key} » attend ${c.arity} charge(s), reçu ${argNodes.length}`); // défense (infer a déjà gaté)
    }
    const fields = this.variantFields(c.variant);
    const deps = [this.cst(c.index, at)];
    for (let i = 1; i < fields.length; i++) {
      let d = i - 1 < argNodes.length ? argNodes[i - 1] : this.cst(NaN, at);
      // S2 (revue R13 S13b) : charge MARQUEUR C.empty (nue ou nestée dans un record) —
      // le ctor est un site DONNEUR : le kind DÉCLARÉ du slot (table structurelle des
      // variants, R23-safe — jamais une nodeAnn) donne la géométrie ; fam/N discordants
      // ou kind non-container : inchangé (l'aval parle). Sans ça, la lecture par
      // match-bind perçait l'unsup « défensif » sur un programme infer-légal.
      if (i - 1 < argNodes.length && c.payload !== undefined && i - 1 < c.payload.length) {
        const d2 = this.expandMarkerFromKind(d, c.payload[i - 1], at);
        if (d2 === null) return null; // R14 F2 : tranche string-container nommée (unsup émis)
        d = d2;
      }
      deps.push(d);
    }
    return this.recordNode(fields, deps, at);
  }

  /** S2 (revue R13 S13b) : expansion d'un marqueur C.empty par un KIND déclaré (charge de
   * ctor variant) — cellules toutes-na de la géométrie du kind ; récursif sur les records
   * de composition (champs appariés par NOM au kind record) ; variants/_tag@, containers
   * concrets, kinds discordants : rendus INCHANGÉS (l'aval parle, honnête).
   * R14 F2 : kind container fam/N-CONCORDANT mais à cellules NULL (clé/valeur string) —
   * l'expansion est IMPOSSIBLE et le laisser-passer poserait un marqueur sous _tag@
   * (lecture mensongère « l'infer gate en amont ») ⇒ unsup PROPRE nommant la tranche
   * (miroir du « string dans le dataflow » hors-variant) ; rend null (propagé). */
  private expandMarkerFromKind(x: number, k: Kind, at: { from: number; to: number }): number | null {
    const o = this.nodes[x].o;
    if (o.op !== 'record') return x;
    if (o.fields.length === 1) {
      const mk = parseEmptyMarker(o.fields[0]);
      if (mk !== null) {
        if (mk.fam === 'map' && k.k === 'map' && k.n === mk.n) {
          const kc = cellCountOf(k.key), vc = cellCountOf(k.val);
          if (kc !== null && vc !== null) {
            const names = mapCellNames(kc, vc, mk.n);
            return this.recordNode(names, names.map(() => this.cst(NaN, at)), at);
          }
          return this.unsup(at, 'charge de ctor : Map à clé/valeur string — pas de string-dataflow en ANALYSE (labels de sinks seulement) ; composer autrement');
        }
        if (mk.fam === 'set' && k.k === 'set' && k.n === mk.n) {
          const kc = cellCountOf(k.key);
          if (kc !== null) {
            const names = setCellNames(kc, mk.n);
            return this.recordNode(names, names.map(() => this.cst(NaN, at)), at);
          }
          return this.unsup(at, 'charge de ctor : Set à clé string — pas de string-dataflow en ANALYSE (labels de sinks seulement) ; composer autrement');
        }
        // S4 sceau R1 #1 : tree/deque MANQUAIENT (oubli propagé depuis S3, pas une tranche
        // décidée) — un marqueur en charge de ctor à kind DÉCLARÉ concret perçait l'unsup
        // « défensif » des lecteurs (message FAUX : l'infer accepte, needForm ne tire pas).
        // Le vide toutes-na EST canonique-dégradé (les défauts par-index nz reconstituent
        // la forme vide à la consommation — même choix que la sonde FieldPlan S2.5).
        if (mk.fam === 'tree' && k.k === 'tree' && k.n === mk.n) {
          const gcT = cellCountOf(k.el);
          if (gcT !== null) {
            const names = treeCellNames(gcT, mk.n);
            return this.recordNode(names, names.map(() => this.cst(NaN, at)), at);
          }
          return this.unsup(at, 'charge de ctor : Tree à élément string — pas de string-dataflow en ANALYSE (labels de sinks seulement) ; composer autrement');
        }
        if (mk.fam === 'deque' && k.k === 'deque' && k.n === mk.n) {
          const gcD = cellCountOf(k.el);
          if (gcD !== null) {
            const names = dequeCellNames(gcD, mk.n);
            return this.recordNode(names, names.map(() => this.cst(NaN, at)), at);
          }
          return this.unsup(at, 'charge de ctor : Deque à élément string — pas de string-dataflow en ANALYSE (labels de sinks seulement) ; composer autrement');
        }
        return x;
      }
    }
    if (o.fields.some((f) => f.startsWith('_tag@'))) return x;
    if (containerSigOf(o.fields) !== null) return x;
    if (k.k !== 'record') return x;
    const xd = this.nodes[x].deps;
    const outD: number[] = [];
    let changed = false;
    for (let i = 0; i < o.fields.length; i++) {
      const fk = k.fields.find((f) => f.name === o.fields[i])?.kind;
      const sub = fk !== undefined ? this.expandMarkerFromKind(xd[i], fk, at) : xd[i];
      if (sub === null) return null;
      if (sub !== xd[i]) changed = true;
      outD.push(sub);
    }
    return changed ? this.recordNode(o.fields.slice(), outD, at) : x;
  }

  /** un nœud const NaN (un slot de charge de variant INUTILISÉ — cf. ctorValue). */
  /** un slot de charge de variant STATIQUEMENT na : un cst NaN littéral, OU (revue R3-Z4) un
   * na CALCULÉ — un `select(cond, na, na)` dont les DEUX bras sont statiquement na (récursif),
   * produit par un `if`/`match`/`??` interne dont les charges-bundle sont toutes inutilisées.
   * Un VRAI scalaire (`price`) ou un `select(cond, price, na)` n'est PAS statique-na : le slot
   * hétérogène légitime (`V { C(price) | D(Inner) }`) reste rejeté (le scalaire porte une valeur). */
  private isConstNa(id: number): boolean {
    const o = this.nodes[id].o;
    if (o.op === 'const') return Number.isNaN(o.v);
    if (o.op === 'select') { const d = this.nodes[id].deps; return this.isConstNa(d[1]) && this.isConstNa(d[2]); }
    return false;
  }

  /** F3 (revue Z4) : broadcast d'un slot INUTILISÉ (cst NaN) en NaN de la MÊME FORME que le
   * `template` — pour qu'une charge BUNDLE (variant/record/vec imbriqué) présente pour un ctor
   * et absente pour un autre s'aligne champ-par-champ dans select/==. Sémantiquement neutre :
   * un slot inutilisé n'est jamais projeté quand SON tag est actif (infer aligne les formes). */
  private naLike(template: number, at: { from: number; to: number }): number {
    if (!this.isBundleNode(template)) return this.cst(NaN, at);
    const b = this.asRecordBundle(template, at);
    if (b === null || this.nodes[b].o.op !== 'record') return this.cst(NaN, at);
    return this.recordNode((this.nodes[b].o as { fields: string[] }).fields.slice(), this.nodes[b].deps.map((d) => this.naLike(d, at)), at);
  }

  /** F3 : un slot BUNDLE face à un slot cst-NaN → broadcast du NaN en bundle de même forme. */
  private alignNaSlot(a: number, b: number, at: { from: number; to: number }): [number, number] {
    if (this.isBundleNode(a) && this.isConstNa(b)) return [a, this.naLike(a, at)];
    if (this.isBundleNode(b) && this.isConstNa(a)) return [this.naLike(b, at), b];
    return [a, b];
  }

  /** T6b : `select` sur des branches STRUCTURÉES (record / variant / vec) — un bundle n'est
   * pas une valeur runtime : on sélectionne CHAMP PAR CHAMP (mêmes champs des deux côtés —
   * garanti par le join d'infer). Débloque `if c then bbA else bbB`, `??`, et les bras de
   * `match` qui rendent un variant. Récursif (bundles imbriqués). */
  private selectBundles(cond: number, t0: number, f0: number, at: { from: number; to: number }): number | null {
    [t0, f0] = this.alignNaSlot(t0, f0, at); // F3 : slot de charge inutilisé (NaN) ↔ bundle
    // normalisation : un kernel-record / scan-record est un bundle d'une AUTRE op — on le
    // matérialise en bundle `record` par projection de ses champs (les proj sont des nœuds
    // runtime ; le CSE les partage si les deux branches projettent le même kernel)
    let t = this.asRecordBundle(t0, at), f = this.asRecordBundle(f0, at);
    if (t === null || f === null) return null;
    // S2 (revue R8, 4e route représentation-mixte) : un résultat d'état S2.5 APLATI face à
    // un littéral NESTÉ portait les mêmes champs-langage sous des noms ≠ (« { m, seen } vs
    // { m@k0@0, … } ») — désaplatir des DEUX côtés avant tout check (per-cell à cond
    // PARTAGÉE ≡ whole-value : le select par champ reste sain)
    t = this.unflattenPrefixed(t, at);
    f = this.unflattenPrefixed(f, at);
    // S2 (site DONNEUR §5.2) : un marqueur C.empty en bras de select/if s'ÉTEND aux cellules
    // toutes-na de la FORME du frère concret (le vide canonique) — l'idiome RESET
    // `if cond then Map.empty(N) else m.insert(…)` en vit. Fam/N discordants : on laisse
    // l'erreur de champs existante tomber (honnête). (R11 F4 : hissé en méthode — `with`
    // est un site donneur du MÊME patron, sibling = l'ancien dep du champ.)
    t = this.expandMarkerLike(t, f, at); f = this.expandMarkerLike(f, t, at);
    const to = this.nodes[t].o, fo = this.nodes[f].o;
    if (to.op !== 'record' || fo.op !== 'record') {
      return this.unsup(at, 'branches de formes différentes (bundle vs scalaire) — hors tranche');
    }
    if (to.fields.length !== fo.fields.length || to.fields.some((nm, i) => nm !== fo.fields[i])) {
      return this.unsup(at, `branches de champs différents ({ ${to.fields.join(', ')} } vs { ${fo.fields.join(', ')} })`);
    }
    const td = this.nodes[t].deps, fd = this.nodes[f].deps;
    const deps: number[] = [];
    for (let i = 0; i < to.fields.length; i++) {
      const a = td[i], b = fd[i];
      if (this.isBundleNode(a) || this.isBundleNode(b)) {
        const sub = this.selectBundles(cond, a, b, at); // imbriqué (record de records)
        if (sub === null) return null;
        deps.push(sub);
        continue;
      }
      // R7-Z4 : ceinture décimale à la FEUILLE (réciproque du fix R6 de coalesceFields) — un
      // CHAMP décimal sous if/match runtime perçait le lowering (le garde top-level de If ne
      // voit que le nœud record, jamais ses champs).
      if (this.decOf.has(a) || this.decOf.has(b)) {
        return this.unsup(at, 'décimal sous une condition RUNTIME dans un champ — un décimal est un scalaire par-run (A11) : convertir (toFloat) avant de brancher');
      }
      deps.push(this.node({ op: 'select' }, [cond, this.sampled(a, at), this.sampled(b, at)], at, 'propagate'));
    }
    return this.recordNode(to.fields.slice(), deps, at);
  }

  /** S2 (revue R11, patron représentation-mixte) : NORMALISER un bundle receveur/argument —
   * matérialiser un scan/gscan (asRecordBundle) puis DÉSAPLATIR les chemins préfixés
   * (unflattenPrefixed, gardes internes : variants _tag@ et containers purs intouchés).
   * Tout site qui lit `.fields`/`op === 'record'` sur une valeur record NIVEAU-LANGAGE
   * doit passer ici d'abord — sinon la disponibilité dépend de la REPRÉSENTATION
   * (la classe des routes R7-R11). */
  private normBundle(x: number, at: { from: number; to: number }): number {
    let r = x;
    if (this.isBundleNode(r) && (this.nodes[r].o.op === 'scan' || this.nodes[r].o.op === 'gscan')) {
      r = this.asRecordBundle(r, at) ?? r;
    }
    return this.unflattenPrefixed(r, at);
  }

  /** S2 (site DONNEUR §5.2, hissé R11 F4) : un marqueur C.empty s'étend aux cellules
   * toutes-na de la FORME du frère concret (vide canonique). Fam/N discordants ou frère
   * sans signature container : rendu INCHANGÉ (l'erreur aval parle, honnête). */
  private expandMarkerLike(x: number, sib: number, at: { from: number; to: number }): number {
    const xo = this.nodes[x].o, so = this.nodes[sib].o;
    if (xo.op !== 'record' || so.op !== 'record' || xo.fields.length !== 1) return x;
    const mk = parseEmptyMarker(xo.fields[0]);
    if (mk === null) return x;
    const sg = containerSigOf(so.fields);
    if (sg === null || sg.kCells === null || sg.fam !== mk.fam || sg.n !== mk.n) return x;
    return this.recordNode(so.fields.slice(), so.fields.map(() => this.cst(NaN, at)), at);
  }

  /** S2 (revue R13 F1) : un bundle de composition porte-t-il un marqueur C.empty (top-level
   * ou nesté) ? — le déclencheur de la sonde du fold If/Ternary (les marqueurs ne vivent
   * que dans les records de composition ; kernel/scan n'en portent jamais). */
  private hasMarkerDeep(id: number): boolean {
    const o = this.nodes[id].o;
    if (o.op !== 'record') return false;
    if (o.fields.length === 1 && parseEmptyMarker(o.fields[0]) !== null) return true;
    return this.nodes[id].deps.some((d) => this.hasMarkerDeep(d));
  }

  /** S2 (revue R12) : expansion RÉCURSIVE des marqueurs — miroir de la récursion de
   * selectBundles (qui étend niveau par niveau via ses appels imbriqués) : expandMarkerLike
   * au niveau courant, sinon descente champ-par-champ des records de composition ALIGNÉS
   * (mêmes champs ; variants _tag@ et containers concrets intouchés). Niveau discordant :
   * rendu inchangé (l'aval parle). Consommateur : le site donneur `with` (R11 F4) — un
   * marqueur NESTÉ dans le littéral de remplacement s'étend comme sous if/match. */
  private expandMarkerDeep(x: number, sib: number, at: { from: number; to: number }): number {
    const top = this.expandMarkerLike(x, sib, at);
    if (top !== x) return top;
    const xo = this.nodes[x].o, so = this.nodes[sib].o;
    if (xo.op !== 'record' || so.op !== 'record') return x;
    if (xo.fields.some((f) => f.startsWith('_tag@'))) return x; // variant : whole-value partout
    if (containerSigOf(xo.fields) !== null) return x; // container concret : rien à étendre
    if (xo.fields.length !== so.fields.length || xo.fields.some((nm, i) => nm !== so.fields[i])) return x;
    const xd = this.nodes[x].deps, sd = this.nodes[sib].deps;
    const outD: number[] = [];
    let changed = false;
    for (let i = 0; i < xd.length; i++) {
      const sub = this.expandMarkerDeep(xd[i], sd[i], at);
      if (sub !== xd[i]) changed = true;
      outD.push(sub);
    }
    return changed ? this.recordNode(xo.fields.slice(), outD, at) : x;
  }

  /** T6b : égalité PROFONDE de deux bundles (cf. combine). Rend un `signal` (na-Kleene). */
  private bundleEq(l0: number, r0: number, at: { from: number; to: number }): number | null {
    [l0, r0] = this.alignNaSlot(l0, r0, at); // F3 : slot de charge inutilisé (NaN) ↔ bundle
    let l = this.asRecordBundle(l0, at), r = this.asRecordBundle(r0, at);
    if (l === null || r === null) return null;
    // S2 (revue R9, 5e route représentation-mixte) : miroir du fix R8 (selectBundles) — un
    // état S2.5 APLATI (record-de-records pur scalaire → champs préfixés r@x) comparé à un
    // littéral NESTÉ (ou à un if-résultat désaplati) portait les mêmes champs-langage sous
    // des noms ≠ (« { r@x, r@y, s } vs { r, s } »). Désaplatir des DEUX côtés avant le check
    // de champs ; variants (_tag@) et containers purs sont intouchés (gardes internes).
    l = this.unflattenPrefixed(l, at);
    r = this.unflattenPrefixed(r, at);
    const lo = this.nodes[l].o, ro = this.nodes[r].o;
    if (lo.op !== 'record' || ro.op !== 'record') return this.unsup(at, '== entre un bundle et un scalaire — hors tranche');
    if (lo.fields.length !== ro.fields.length || lo.fields.some((nm, i) => nm !== ro.fields[i])) {
      return this.unsup(at, `== entre bundles de champs différents ({ ${lo.fields.join(', ')} } vs { ${ro.fields.join(', ')} })`);
    }
    const ld = this.nodes[l].deps, rd = this.nodes[r].deps;
    const and = (a: number, b: number): number => this.node({ op: 'logic', o: 'and' }, [a, b], at, 'propagate');
    const eqOf = (a: number, b: number): number | null => {
      if (this.isBundleNode(a) || this.isBundleNode(b)) return this.bundleEq(a, b, at); // bundles imbriqués
      // R7-Z4 : ceinture décimale à la FEUILLE (réciproque du fix R6 de coalesceFields) — un
      // champ décimal sous `==` de records perçait le lowering en « dag forgé ».
      if (this.decOf.has(a) || this.decOf.has(b)) return this.unsup(at, '== sur un champ décimal — un décimal est un scalaire par-run (A11) : convertir (toFloat) avant de comparer');
      return this.node({ op: 'cmp', o: '==' }, [this.sampled(a, at), this.sampled(b, at)], at, 'propagate');
    };
    // VARIANT : tag égal ∧ charges du constructeur ÉLU égales (le variant est LU dans le champ)
    const vname = this.variantOfBundle(l);
    if (vname !== null) {
      // revue R3-Z1 : le TAG (_tag = champ 0) doit ENTRER dans le domaine @clock comme les
      // charges (via eqOf/sampled) — sans quoi `p == q` de variants liés hors @ et comparés
      // sous @ REPAINT (le tag reste la série chart brute, bouge dans l'unité en formation).
      const lt = this.sampled(ld[0], at), rt = this.sampled(rd[0], at);
      let acc = this.node({ op: 'cmp', o: '==' }, [lt, rt], at, 'propagate');
      const ctorList = [...this.ctors.entries()].filter(([k, c]) => c.variant === vname && !k.includes('.'));
      for (const [, c] of ctorList) {
        if (c.arity === 0) continue;
        let pEq: number | null = null;
        for (let j = 0; j < c.arity; j++) {
          const one = eqOf(ld[1 + j], rd[1 + j]);
          if (one === null) return null;
          pEq = pEq === null ? one : and(pEq, one);
        }
        if (pEq === null) continue;
        const isC = this.node({ op: 'cmp', o: '==' }, [lt, this.cst(c.index, at)], at, 'propagate');
        const impl = this.node({ op: 'logic', o: 'or' }, [this.node({ op: 'not' }, [isC], at, 'propagate'), pEq], at, 'propagate');
        acc = and(acc, impl);
      }
      return acc;
    }
    // RECORD / VEC : conjonction des champs
    let acc: number | null = null;
    for (let i = 0; i < lo.fields.length; i++) {
      const one = eqOf(ld[i], rd[i]);
      if (one === null) return null;
      acc = acc === null ? one : and(acc, one);
    }
    return acc ?? this.cst(1, at); // bundle vide (inconstructible) : vrai
  }

  /** T6b : matérialise TOUT bundle (record | kernel-record | scan-record) en bundle `record`
   * — les champs d'un kernel/scan-record deviennent des nœuds `proj`. Identité sur un record. */
  /** S2 (revues R7+R8) : DÉSAPLATIT les champs préfixés d'un résultat d'état S2.5 —
   *  l'inverse de l'aplatissement scanForm : les groupes de préfixe à signature container
   *  redeviennent des bundles container, les autres des records nestés (récursif). Partagé
   *  par naRemedy (?? — R7) ET selectBundles (if/match — R8, 4e route de la famille
   *  représentation-mixte : un littéral NESTÉ vs un stateful APLATI portaient les mêmes
   *  champs au niveau langage mais des noms ≠). VARIANT (_tag@) jamais désaplati. */
  private unflattenPrefixed(x: number, e: { from: number; to: number }): number {
    const o = this.nodes[x].o;
    if (o.op !== 'record') return x;
    if (!o.fields.some((f) => f.includes('@'))) return x;
    if (o.fields.some((f) => f.startsWith('_tag@'))) return x; // VARIANT : le tag porte '@' — jamais désaplati (la branche variant whole-value le prend)
    if (containerSigOf(o.fields) !== null) return x; // container PUR : contOf le prend
    const groups = new Map<string, Array<{ rest: string; dep: number }>>();
    const order: string[] = [];
    const leaves: Array<{ name: string; dep: number }> = [];
    for (let i = 0; i < o.fields.length; i++) {
      const f = o.fields[i];
      const at = f.indexOf('@');
      if (at <= 0) { leaves.push({ name: f, dep: this.nodes[x].deps[i] }); order.includes(f) || order.push(f); continue; }
      const head = f.slice(0, at), rest = f.slice(at + 1);
      if (!groups.has(head)) { groups.set(head, []); order.push(head); }
      (groups.get(head) as Array<{ rest: string; dep: number }>).push({ rest, dep: this.nodes[x].deps[i] });
    }
    if (groups.size === 0) return x;
    const outF: string[] = [], outD: number[] = [];
    for (const name of order) {
      const g = groups.get(name);
      if (g === undefined) {
        const lf = leaves.find((l) => l.name === name);
        if (lf) { outF.push(lf.name); outD.push(lf.dep); }
        continue;
      }
      const sub = this.recordNode(g.map((e) => e.rest), g.map((e) => e.dep), e);
      outF.push(name);
      outD.push(containerSigOf(g.map((x2) => x2.rest)) !== null ? sub : this.unflattenPrefixed(sub, e));
    }
    return this.recordNode(outF, outD, e);
  }

  private asRecordBundle(id: number, at: { from: number; to: number }): number | null {
    const o = this.nodes[id].o;
    if (o.op === 'record') return id;
    let fields: string[] | null = null;
    if ((o.op === 'kernel' || o.op === 'gkernel') && o.field === null) fields = KERNELS[o.id]?.fields ?? null;
    else if ((o.op === 'scan' || o.op === 'gscan') && o.fields !== null) fields = o.fields;
    if (fields === null) return id; // scalaire : rendu tel quel (le caller tranche)
    const deps: number[] = [];
    for (const fnm of fields) {
      const p = this.projField(id, fnm, at);
      if (p === null) return null;
      deps.push(p);
    }
    return this.recordNode(fields.slice(), deps, at);
  }

  /** projète un champ d'un record OU d'un kernel-record. RECORD (composition) : résolu AU LOWERING → renvoie
   *  directement le dep du champ (aucun op runtime). KERNEL-record (macd/bollinger) : nœud `proj` runtime (lit la
   *  colonne-champ du kernel). Sinon → unsup + null. Source UNIQUE des 3 sites de déstructuration (Member/bindPat/plot). */
  private projField(node: number, field: string, at: { from: number; to: number }): number | null {
    const o = this.nodes[node].o;
    if (o.op === 'record') {
      const idx = o.fields.indexOf(field);
      if (idx < 0) {
        // S2.5 (porte 4) : REGROUPEMENT PAR PRÉFIXE — un champ container/record APLATI en
        // état (m@k0@0…) se re-bundle sous sa signature au split `@` (un seul helper, la
        // même convention que l'aplatissement de scanForm). bindPat en hérite (il route ici).
        const pref = field + '@';
        const subs = o.fields.map((f, i) => [f, i] as const).filter(([f]) => f.startsWith(pref));
        if (subs.length > 0) {
          return this.recordNode(subs.map(([f]) => f.slice(pref.length)), subs.map(([, i]) => this.sampled(this.nodes[node].deps[i], at)), at);
        }
        this.unsup(at, `champ « ${field} » absent du record { ${o.fields.join(', ')} }`);
        return null;
      }
      return this.sampled(this.nodes[node].deps[idx], at); // résolu au lowering : le dep du champ (pas d'op runtime)
    }
    if ((o.op === 'kernel' || o.op === 'gkernel') && o.field === null && KERNELS[o.id]?.fields?.includes(field)) {
      return this.sampled(this.node({ op: 'proj', field }, [node], at, 'propagate'), at);
    }
    if ((o.op === 'scan' || o.op === 'gscan') && o.fields !== null && !o.fields.includes(field) && o.fields.some((f) => f.startsWith(field + '@'))) {
      // S2.5 (portes 3+4) : champ container d'un RÉSULTAT de stateful — matérialise les
      // cellules (proj par chemin complet) puis re-bundle sous la signature container
      const pref = field + '@';
      const subs = o.fields.filter((f) => f.startsWith(pref));
      return this.recordNode(subs.map((f) => f.slice(pref.length)),
        subs.map((f) => this.sampled(this.node({ op: 'proj', field: f }, [node], at, 'propagate'), at)), at);
    }
    if ((o.op === 'scan' || o.op === 'gscan') && o.fields?.includes(field)) { // T5 : champ d'état d'un stateful
      return this.sampled(this.node({ op: 'proj', field }, [node], at, 'propagate'), at);
    }
    this.unsup(at, `projection .${field} hors record/kernel-record`);
    return null;
  }

  // ── expressions ──

  private expr(e: Expr, env: Map<string, number>): number | null {
    switch (e.kind) {
      case 'Number': return this.cst(e.value, e);
      case 'Bool': return this.cst(e.value ? 1 : 0, e);
      case 'Na': return this.cst(NaN, e);
      case 'Pct': return this.cst(parseFloat(e.raw) / 100, e);
      case 'Paren': {
        // ParenForm à 1 item sans range = groupage ; sinon (range/tuple) hors tranche
        if (e.items.length === 1 && e.items[0].rangeTo === null) return this.expr(e.items[0].value, env);
        return this.unsup(e, 'paren-form non-groupante (range/tuple)');
      }
      case 'Ident': {
        const local = env.get(e.name);
        if (local !== undefined) {
          // @clock : une liaison lue sous @ HORS de ce domaine (chart, ou domaine d'une
          // AUTRE clock) = série resamplée (agg-last tenu). Scalaires par-run (const/input)
          // et records (projetés d'abord) : jamais wrappés.
          // Un BUNDLE n'a pas de colonne : il reste brut et ce sont ses CHAMPS qui
          // s'échantillonnent à la déstructuration (projField/vecElems/with/index/match) ;
          // un bundle qui atteint @ sans être déstructuré = le garde « record nu » plus bas.
          if (!this.isBundleNode(local)) return this.sampled(local, e);
          return local;
        }
        if (SOURCES.has(e.name)) return this.node({ op: 'src', name: e.name }, [], e, 'source');
        // T6b : constructeur NULLAIRE en position de valeur (`Bull`) → bundle de variant.
        // R4-Z4 : GATE sur le kind d'infer — un ctor qui SHADOWE un host-ref (up/down/neutral/
        // bar) est typé color/record par infer (HOST_REFS AVANT ctors, infer:1006) : le DAG
        // suit la MÊME précédence, sinon déclarer `variant P { up | A }` cassait `mark up ==
        // neutral` (infer accepte, lowering rejetait — mirror-break). kind absent (nœud
        // synthétique) ⇒ comportement ctor inchangé.
        if (this.ctors.has(e.name) && (this.ctors.get(e.name) as { arity: number }).arity === 0
          && (this.kindOf(e)?.k ?? 'variant') === 'variant') {
          return this.ctorValue(e.name, [], e);
        }
        // constante couleur épinglée (up/down/neutral) : un u32 RGBA porté en entier f64 exact
        // (DESIGN-flux-color §1) — un `const` ordinaire, donc CSE/select/na le traitent gratis.
        if (isColorConst(e.name) && this.kindOf(e)?.k === 'color') return this.cst(COLOR_CONSTS[e.name], e);
        const failed = this.failedBinds.get(e.name);
        if (failed) {
          // le bind échoué EST consommé : ses causes deviennent réelles (une seule fois,
          // même si plusieurs noms d'un destructure partagent les mêmes causes)
          this.unsupported.push(...failed);
          if (!this.inProbe) for (const [k, v] of this.failedBinds) if (v === failed) this.failedBinds.delete(k); // pin (iii) : jamais consommé sous sonde
        }
        // P1-a fns (ceinture nommée) : une liaison-FONCTION lue en position DONNÉE — le
        // dag-forcé NOMME la cause au lieu du générique. R2 F-7 : sans revendiquer un refus
        // d'infer (un trip de budget adversarial peut router ici sur un programme infer-clean).
        if (this.fnEnv.has(e.name)) {
          return this.unsup(e, `« ${e.name} » est une VALEUR-fonction (étage statique) — une fonction ne se consomme pas en donnée (fns §7.2)`);
        }
        return this.unsup(e, `référence « ${e.name} » hors tranche (host/def non-résolu)`);
      }
      case 'Member': {
        if (e.receiver.kind === 'Ident' && e.receiver.name === 'bar' && e.field === 'i') {
          return this.node({ op: 'src', name: 'bar.i' }, [], e, 'pure'); // sous @ : intercepté (ordinal d'unité)
        }
        // T6b : constructeur QUALIFIÉ nullaire (`Phase.Bull`) — le récepteur est un TYPE
        if (e.receiver.kind === 'Ident' && !env.has(e.receiver.name)) {
          const key = `${e.receiver.name}.${e.field}`;
          const c = this.ctors.get(key);
          if (c && c.arity === 0) return this.ctorValue(key, [], e);
        }
        const r = this.expr(e.receiver, env);
        if (r === null) return null;
        const p = this.projField(r, e.field, e); // record (composition) OU kernel-record ; unsup + null sinon
        if (p === null) return null;
        return p; // @clock : projField a déjà fait entrer le champ dans le domaine (sampled)
      }
      case 'Neg': {
        const v = this.expr(e.operand, env);
        if (v === null) return null;
        // [ColLift] §2.4 : −Col élément-par-élément, RÉCURSIF en profondeur (vec<vec>,
        // miroir de l'infer negLiftSynth — revue S2 r1 M2 ; feuilles échantillonnées,
        // loi @clock) ; un bundle NON-vec (record/variant) meurt proprement.
        return this.unaryLift(v, e, 'neg');
      }
      case 'Not': {
        const v = this.expr(e.operand, env);
        if (v === null) return null;
        // [ColLift] §2.4 : not Col<signal> élément-par-élément, récursif (miroir de Neg)
        return this.unaryLift(v, e, 'not');
      }
      case 'Binary': {
        // spine gauche ITÉRATIVE (une chaîne de 1000 termes ne doit pas récurser — totalité)
        const spine: Array<{ from: number; to: number; op: string; lhs: Expr; rhs: Expr }> = [];
        let cur: Expr = e;
        while (cur.kind === 'Binary') { spine.push(cur); cur = cur.lhs; }
        let acc = this.expr(cur, env);
        for (let i = spine.length - 1; i >= 0; i--) {
          if (acc === null) return null;
          const b = spine[i];
          const r = this.expr(b.rhs, env);
          if (r === null) return null;
          acc = this.combine(b, acc, r);
        }
        return acc;
      }
      case 'If': case 'Ternary': {
        const c = this.expr(e.cond, env);
        if (c === null) return null;
        // ceinture [ColLift] §2.4 (revue S2 r2 M1) : une CONDITION bundle (colonne de
        // signals — p.ex. le résidu `w == nz(na)` : ⊥ à l'infer ⇒ routé PROFOND scalaire,
        // const-0 à la tranche ⇒ levé en colonne) meurt PROPREMENT ici — jamais un select
        // à cond-bundle qui échouerait TARDIVEMENT aux 3 moteurs (« dag forgé »).
        if (this.isBundleNode(c)) {
          return this.unsup(e, 'condition COLONNE/bundle — la condition d’un if/?: est un signal scalaire (réduire la colonne, ou indexer un élément : m[i])');
        }
        const cv = this.constOf(c);
        if (cv !== null) {
          // cond constante : seule la branche PRISE est abaissée (le code mort hors-tranche
          // ne doit pas invalider le programme — finding pass-1). S2 (revue R13 F1) : le
          // fold ne court-circuite plus les sites DONNEURS — si la branche prise porte un
          // marqueur C.empty, l'AUTRE bras s'abaisse en SONDE (swap-restore, pins S2.5)
          // pour donner sa forme (expandMarkerDeep, jumeau exact du if runtime) ; sonde
          // échouée (code mort hors-tranche) ⇒ comportement d'avant, résiduel honnête.
          const probeArm = (arm: Expr): number | null => {
            const savedDiags = this.diagnostics.splice(0), savedUnsup = this.unsupported.splice(0);
            const prevProbe = this.inProbe;
            const live0 = this.hasLive; // R7 F-1 : un live() dans un bras SONDÉ (mort) ne badge pas — miroir probeApplied (R6 F-1)
            this.inProbe = true;
            try {
              return this.expr(arm, env);
            } finally {
              this.inProbe = prevProbe;
              this.hasLive = live0;
              this.diagnostics.length = 0; this.diagnostics.push(...savedDiags);
              this.unsupported.length = 0; this.unsupported.push(...savedUnsup);
            }
          };
          const markerish = (id: number): boolean => {
            const o = this.nodes[id].o;
            return o.op === 'record' && o.fields.length === 1 && parseEmptyMarker(o.fields[0]) !== null;
          };
          if (Number.isNaN(cv)) {
            // R13 F1 (cond STATIQUEMENT na) : la règle scellée « if à cond na dégrade en
            // container VIDE canonique » (as-built §3) vaut aussi au chemin statique —
            // bras bundles ⇒ naLike de la forme concrète (≡ select per-cell na runtime) ;
            // DEUX marqueurs ⇒ le marqueur survit VIVANT (miroir exact du runtime R12) ;
            // bras scalaires ⇒ cst(na) (chemin historique).
            const tP = probeArm(e.then), fP = probeArm(e.else);
            const tB = tP !== null && this.isBundleNode(tP), fB = fP !== null && this.isBundleNode(fP);
            if (tB && fB) {
              // R14 F1 : expansion CROISÉE avant naLike — un marqueur (top-level OU NESTÉ)
              // de chaque bras reçoit la forme du frère (miroir exact de selectBundles,
              // qui récurse) ; 2 marqueurs au même champ restent VIVANTS par construction
              // (expandMarkerLike exige un sibling à container-sig CONCRET).
              const tN = this.expandMarkerDeep(this.normBundle(tP, e), this.normBundle(fP, e), e);
              if (markerish(tN)) return tN;
              return this.naLike(tN, e);
            }
            // un seul bras bundle = frère SONDE échoué (code mort hors-tranche — l'infer
            // rejette bundle⊔scalaire sinon) : résiduel honnête, doctrine sonde-échouée R13
            if (tB) return markerish(tP) ? tP : this.naLike(this.normBundle(tP, e), e);
            if (fB) return markerish(fP) ? fP : this.naLike(this.normBundle(fP, e), e);
            return this.cst(NaN, e);
          }
          const taken = this.expr(cv !== 0 ? e.then : e.else, env);
          if (taken === null) return null;
          if (this.isBundleNode(taken) && this.hasMarkerDeep(taken)) {
            const other = probeArm(cv !== 0 ? e.else : e.then);
            if (other !== null && this.isBundleNode(other)) {
              return this.expandMarkerDeep(taken, this.normBundle(other, e), e);
            }
          }
          return taken;
        }
        const t = this.expr(e.then, env);
        const f = this.expr(e.else, env);
        if (t === null || f === null) return null;
        // T7a : un décimal SÉLECTIONNÉ AU RUNTIME serait une série décimale — hors ANALYSE
        // (A11 : « la série ANALYSE reste f64 ») ; la cond CONST est déjà pliée plus haut
        if (this.decOf.has(t) || this.decOf.has(f)) {
          return this.unsup(e, 'décimal sous une condition RUNTIME — un décimal est un scalaire par-run en ANALYSE (A11) : convertir (toFloat) avant de brancher');
        }
        // T6b : branches STRUCTURÉES (record/variant/vec) ⇒ select CHAMP PAR CHAMP
        if (this.isBundleNode(t) || this.isBundleNode(f)) return this.selectBundles(c, t, f, e);
        return this.node({ op: 'select' }, [c, t, f], e, 'propagate');
      }
      case 'Coalesce': {
        const x = this.expr(e.lhs, env);
        const d = this.expr(e.rhs, env);
        if (x === null || d === null) return null;
        return this.naRemedy(x, d, e); // R16-Z4 : machinerie UNIQUE, partagée avec le builtin nz
      }
      case 'Let': {
        // R20-Z2 : une clé de CHAÎNE liée par let est STATIQUE (infer la prouve, tag A9
        // précis) — elle peuple un strEnv SCOPÉ (save/restore, miroir de la portée def)
        // au lieu d'entrer dans le dataflow. Sans ça, le DAG unsuppait « string dans le
        // dataflow » une clé prouvée (divergence infer↔DAG fail-closed — bord F4 jamais
        // étendu aux portées d'EXPRESSION ; les jumeaux Bind top-level et def marchaient).
        let probedNode: number | null | undefined; // R13 F-5 : le nœud {data} de la sonde (ident seulement) — réutilisé, sinon l'oubli re-permutait les ids
        if (e.pat.tag === 'ident') {
          const sv = this.svOf(e.value); // R21-Z2
          if (sv !== undefined) {
            const prev = this.strEnv.get(e.pat.name);
            const prevF = this.fnEnv.get(e.pat.name); // P1-a fns : masquage triple (une fn homonyme externe ne fuit pas dans le corps)
            this.strEnv.set(e.pat.name, sv);
            this.fnEnv.delete(e.pat.name);
            const innerS = new Map(env);
            innerS.delete(e.pat.name); // la chaîne n'est PAS une valeur dataflow
            try { return this.expr(e.body, innerS); }
            finally {
              if (prev === undefined) this.strEnv.delete(e.pat.name); else this.strEnv.set(e.pat.name, prev);
              if (prevF !== undefined) this.fnEnv.set(e.pat.name, prevF);
            }
          }
          // P1-a fns : un let de VALEUR-FONCTION peuple un fnEnv SCOPÉ (save/restore —
          // le patron R20-Z2 des chaînes, généralisé aux trois envs). R3 : la SONDE route.
          const fvL = this.dagFnProbe(e.value, env, false, true); // b-16 : bind fn-capable = position SANS wrap T8 ⇒ sonde sans gate (miroir synthFnCapable)
          if (fvL === null) return null;
          if (fvL !== 'data' && !isDataNode(fvL)) {
            const fv = fvL;
            const prevF = this.fnEnv.get(e.pat.name);
            const prevS = this.strEnv.get(e.pat.name);
            this.fnEnv.set(e.pat.name, fv);
            this.strEnv.delete(e.pat.name);
            const innerF = new Map(env);
            innerF.delete(e.pat.name); // la fonction n'est PAS une valeur dataflow
            try { return this.expr(e.body, innerF); }
            finally {
              if (prevF === undefined) this.fnEnv.delete(e.pat.name); else this.fnEnv.set(e.pat.name, prevF);
              if (prevS !== undefined) this.strEnv.set(e.pat.name, prevS);
            }
          }
          if (isDataNode(fvL)) probedNode = fvL.data;
        }
        const v = probedNode !== undefined ? probedNode : this.expr(e.value, env);
        if (v === null) return null;
        const inner = new Map(env);
        // P1-d (D-D1) : la DESTRUCTURE d'une config au let — champs-fn en liaisons
        // fnEnv SCOPÉES (posées au bloc de masquage), bindPat data sur le reste
        // (miroir du Bind top-level ; le champ-fn est ABSENT du nœud record).
        const cfP = e.pat.tag === 'record' ? this.configFieldsOf(e.value, env) : null;
        const patD = cfP !== null && e.pat.tag === 'record' ? { ...e.pat, fields: e.pat.fields.filter((f) => !cfP.has(f)) } : e.pat;
        if (!this.bindPat(patD, v, inner, e)) return null;
        // R20-Z2 : un let NON-chaîne MASQUE une clé homonyme du strEnv externe dans son
        // corps (la classe R4-Z2 « last-bind-wins », version LEXICALE — sinon series(k)
        // du corps traçait la clé externe périmée). P1-a fns : idem pour une FN homonyme.
        {
          const names = e.pat.tag === 'ident' ? [e.pat.name] : e.pat.fields;
          const maskS: Array<[string, string]> = [];
          const maskF: Array<[string, DagFnVal]> = [];
          // P1-d (D-D1) : la face CONFIG du let-donnée — cf lue AVANT les masques
          // (lexical), anciennes clés `nm.*` masquées, les neuves SCOPÉES au corps.
          const cfL = e.pat.tag === 'ident' ? this.configFieldsOf(e.value, env) : null;
          const maskC: Array<[string, DagFnVal]> = [];
          const addC: string[] = [];
          for (const nm of names) {
            const ps = this.strEnv.get(nm);
            if (ps !== undefined) { maskS.push([nm, ps]); this.strEnv.delete(nm); }
            const pf = this.fnEnv.get(nm);
            if (pf !== undefined) { maskF.push([nm, pf]); this.fnEnv.delete(nm); }
            const pref = nm + '.';
            for (const [k, pv] of [...this.fnEnv]) if (k.startsWith(pref)) { maskC.push([k, pv]); this.fnEnv.delete(k); }
          }
          if (cfL !== null && e.pat.tag === 'ident') for (const [fld, fvC] of cfL) { const kC = `${e.pat.name}.${fld}`; this.fnEnv.set(kC, fvC); addC.push(kC); }
          if (cfP !== null && e.pat.tag === 'record') for (const f of e.pat.fields) { const fvC = cfP.get(f); if (fvC !== undefined) { this.fnEnv.set(f, fvC); addC.push(f); } }
          if (maskS.length > 0 || maskF.length > 0 || maskC.length > 0 || addC.length > 0) {
            try { return this.expr(e.body, inner); }
            finally {
              for (const kC of addC) this.fnEnv.delete(kC);
              for (const [kC, pv] of maskC) this.fnEnv.set(kC, pv);
              for (const [nm, ps] of maskS) this.strEnv.set(nm, ps);
              for (const [nm, pf] of maskF) this.fnEnv.set(nm, pf);
            }
          }
        }
        return this.expr(e.body, inner);
      }
      case 'BlockExpr': {
        const inner = new Map(env);
        const saved: Array<[string, string | undefined]> = []; // R20-Z2 : restauration LIFO du strEnv scopé
        const savedF: Array<[string, DagFnVal | undefined]> = []; // P1-a fns : le rail fn, même LIFO
        try {
          for (const b of e.binds) {
            // P1-d.2 (b43-F-2, VALEURS FAUSSES) : le masquage SCOPÉ couvre AUSSI les
            // clés COMPOSÉES `b.name.*` — sinon la config EXTERNE homonyme répondait à
            // la place de la liaison interne (2,8 au lieu de 2,2, muet). LIFO ≡ savedF.
            const maskComposite = (nm2: string): void => { const pref2 = nm2 + '.'; for (const [k2, pv2] of [...this.fnEnv]) if (k2.startsWith(pref2)) { savedF.push([k2, pv2]); this.fnEnv.delete(k2); } };
            const sv = this.svOf(b.value); // R21-Z2
            if (sv !== undefined) { // clé de chaîne : strEnv scopé, pas de nœud (≡ Let/Bind)
              saved.push([b.name, this.strEnv.get(b.name)]);
              this.strEnv.set(b.name, sv);
              inner.delete(b.name);
              if (this.fnEnv.has(b.name)) { savedF.push([b.name, this.fnEnv.get(b.name)]); this.fnEnv.delete(b.name); } // masquage triple
              maskComposite(b.name);
              continue;
            }
            // P1-a fns : bind de VALEUR-FONCTION scopé (≡ Let/Bind — le patron strEnv
            // généralisé). R3 : la SONDE route.
            const fvB = this.dagFnProbe(b.value, inner, false, true); // b-16 : bind fn-capable = position SANS wrap T8 ⇒ sonde sans gate (miroir synthFnCapable)
            if (fvB === null) return null;
            if (fvB !== 'data' && !isDataNode(fvB)) {
              const fv = fvB;
              savedF.push([b.name, this.fnEnv.get(b.name)]);
              this.fnEnv.set(b.name, fv);
              inner.delete(b.name);
              if (this.strEnv.has(b.name)) { saved.push([b.name, this.strEnv.get(b.name)]); this.strEnv.delete(b.name); }
              maskComposite(b.name);
              continue;
            }
            const v = isDataNode(fvB) ? fvB.data : this.expr(b.value, inner); // R13 F-5 : nœud réutilisé
            if (v === null) return null;
            // P1-d.2 : la face CONFIG du bind de bloc-donnée — cf lue AVANT les masques
            const cfB = this.configFieldsOf(b.value, inner);
            if (this.strEnv.has(b.name)) { saved.push([b.name, this.strEnv.get(b.name)]); this.strEnv.delete(b.name); } // masquage scopé (R4-Z2)
            if (this.fnEnv.has(b.name)) { savedF.push([b.name, this.fnEnv.get(b.name)]); this.fnEnv.delete(b.name); } // P1-a fns : miroir
            maskComposite(b.name);
            if (cfB !== null) for (const [fldB2, fvB2] of cfB) { const kB = `${b.name}.${fldB2}`; savedF.push([kB, this.fnEnv.get(kB)]); this.fnEnv.set(kB, fvB2); }
            inner.set(b.name, v);
          }
          return this.expr(e.result, inner);
        } finally {
          for (let i = saved.length - 1; i >= 0; i--) { const [nm, prev] = saved[i]; if (prev === undefined) this.strEnv.delete(nm); else this.strEnv.set(nm, prev); }
          for (let i = savedF.length - 1; i >= 0; i--) { const [nm, prev] = savedF[i]; if (prev === undefined) this.fnEnv.delete(nm); else this.fnEnv.set(nm, prev); }
        }
      }
      case 'Index': {
        const r = this.expr(e.receiver, env);
        const i = this.expr(e.index, env);
        if (r === null || i === null) return null;
        // ── T3 [Index] : récepteur vec (borné) — lecture d'élément, indice RUNTIME admis,
        //    hors-borne/na/non-entier → na (§3.2.3). Const : résolu au lowering (le dep) ;
        //    runtime : chaîne de select `i == k` (na propage par cmp, total). ──
        if (this.bundleRouteOf(e.receiver, r) === 'vec') { // R23-Z2 : per-appel (ann périmée en corps de def)
          const ro = this.nodes[r].o;
          if (ro.op !== 'record') return this.unsup(e, 'vec indexé non-littéral (hors tranche)');
          const elems = this.nodes[r].deps.map((d) => this.sampled(d, e)); // @clock : l'élément entre dans le domaine
          const c = this.constOf(i);
          if (c !== null) {
            return Number.isInteger(c) && c >= 0 && c < elems.length ? elems[c] : this.cst(NaN, e);
          }
          // revue R3-Z3 : l'index RUNTIME construit une chaîne de `select` SUR les éléments — un
          // vec de VECS/records (élément bundle) y fuirait en dep de select (dag non-null mais
          // les 3 moteurs échouent tard). L'index CONST ci-dessus renvoie l'élément DIRECT (un
          // bundle y reste licite). Rejet PROPRE au lowering.
          if (elems.some((el) => this.isBundleNode(el))) return this.unsup(e, 'index RUNTIME sur un vec de records/vecs — projeter un champ (.f) d’abord, ou utiliser un indice CONST');
          // R4-Z6 : un élément DÉCIMAL fuit par la même porte (dep de select runtime — 3 nœuds
          // dec survivaient au lowering). L'index CONST ci-dessus reste licite (l'élément dec
          // se matérialise au pont toFloat). Miroir des ceintures vec.*.
          if (elems.some((el) => this.decOf.has(el))) return this.unsup(e, 'index RUNTIME sur un vec d’éléments décimaux — convertir avec toFloat, ou utiliser un indice CONST (A11)');
          let sel = this.cst(NaN, e);
          for (let k = elems.length - 1; k >= 0; k--) {
            sel = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '==' }, [i, this.cst(k, e)], e, 'propagate'), elems[k], sel], e, 'propagate');
          }
          return sel;
        }
        const n = this.constOf(i);
        if (n === null) return this.unsup(e, 'délai à indice non-const dans la tranche');
        if (!Number.isInteger(n) || n < 0 || n > this.nMax) {
          // re-assertion défensive (C1 + §3.2.7) — l'inférence l'a déjà rejeté ; le ring
          // n+1 est un TAMPON : n > N_max serait le seul tampon non-borné du graphe
          this.err(n < 0 ? 'ErrCausal' : 'ErrTotal', e, `délai e[${n}] — un naturel ≤ N_max (${this.nMax}) exigé`);
          return null;
        }
        if (n === 0) return r;
        // R24-AUDIT : ceinture MIROIR de la gate infer — un délai n ≥ 1 sur un décimal
        // émettait un nœud dec SURVIVANT (« aucun dec ne survit au lowering » violé :
        // batch « op dec non interprété », wasm « dag forgé »). [0] = identité, légal.
        if (this.decOf.has(r)) return this.unsup(e, 'délai sur un décimal — un décimal est un scalaire PAR-RUN (A11), pas une série ; convertir avec toFloat');
        return this.node({ op: 'delay', n }, [r], e, 'warmup');
      }
      case 'Input': {
        if (e.def.kind !== 'Number' && e.def.kind !== 'Bool') {
          return this.unsup(e, 'input non-numérique dans la tranche (source/énum P2+)');
        }
        const def = e.def.kind === 'Number' ? e.def.value : (e.def.value ? 1 : 0);
        let lo: number | undefined, hi: number | undefined;
        for (const x of e.extras) {
          if (x.tag !== 'extra') continue;
          // Une borne non-Number (décimale) est ACCEPTÉE en infer (range-check référentiel `cv ?? decVal`) mais le
          // lowering ne la supporte pas encore (P2+/S3, comme un défaut décimal → unsup ci-dessus). La DROPPER en
          // silence laisserait le knob NON borné au runtime (classe de bug #12 : borne perdue → override non clampé).
          // On unsup EXPLICITEMENT, cohérent avec le défaut décimal. Couvre lo-décimal, hi-décimal (half-open partiel), les 2.
          if (x.value.kind !== 'Number' || (x.rangeTo && x.rangeTo.kind !== 'Number')) {
            return this.unsup(e, "borne d'input non-numérique (décimale P2+)");
          }
          lo = x.value.value;
          if (x.rangeTo) hi = x.rangeTo.value;
        }
        const inp = this.node({ op: 'input', def, ...(lo !== undefined ? { lo } : {}), ...(hi !== undefined ? { hi } : {}) }, [], e, 'pure');
        // A14 (units §3) : canonicalisation de collision au DECODE — le fold exact de la map
        // déclarée (unit:"km·m" → ×1000) s'applique à la valeur du knob (bornes/défaut restent
        // dans les unités déclarées ; le clamp runtime opère AVANT le fold)
        return this.applyMeasFold(inp, this.measFoldAt(e)?.call, e);
      }
      case 'Call': return this.call(e, env);
      case 'String': case 'Interp':
        return this.unsup(e, 'string dans le dataflow (labels de sinks seulement dans la tranche)');
      case 'Dec': {
        const d = parseDec(e.raw);
        if (d === null) return this.decOverflow(e, `littéral « ${e.raw} » hors domaine décimal (scale 0..38 — écrit ou via exposant — et borne i128)`);
        return this.decNode(d, e);
      }
      case 'Dur': case 'Px': case 'Rate': case 'Span':
        return this.unsup(e, `littéral ${e.kind} hors tranche (sémantique de représentation P2+)`);
      case 'Clock': {
        // ── @clock (T1) : resample causal closed-only — I2 (floor-contenant), I3 (unité
        //    clôturée, jamais en formation), I5 (chaque nœud à ÉTAT appartient à UNE clock).
        //    Sémantique = l'oracle natif remapLockedColumn 'step' : la valeur d'une barre
        //    est celle de la dernière unité ENTIÈREMENT clôturée à son open ; na avant.
        //    IMBRIQUÉ = resample SÉQUENTIEL : l'interne se lower dans SON domaine (l'externe
        //    suspendu), puis sa série TENUE est échantillonnée agg-last par l'externe — le
        //    même chemin qu'une liaison `y = x@"1h" ; y@"1d"` (aucune double-clock d'état). ──
        const outerCtx = this.clockCtx;
        const outerFG = this.formingGstar; // #8.3b : borne g* scopée PAR @ (imbriqué compris)
        this.clockCtx = null;
        this.formingGstar = null;
        let out: number | null;
        try {
          // #8.2/#8.3b own-HTF : `e @ live(tf("1h"))` — la route live SANCTIONNÉE (§3d). Le
          // token vient du tf(<littéral>) SOUS le wrapper (liveClockToken — ref-forme de
          // grammaire et parenthésée, miroir infer) ; le domaine devient FORMANT : les agrégats
          // révèlent le bucket PARTIEL (clkaggfm, #8.3b) au lieu du dernier clos — receiver
          // borné aux agrégats/pur (op à état → unsup, formingGstar). TOUT le reste (tf nu
          // NON-live, renko/pnf/range, clock-valeur, tf(k) lié) garde l'unsup d'avant,
          // byte-au-même (inertie non-live).
          const liveTok = e.operand.tag === 'str' ? null : this.liveClockToken(e.operand);
          if (e.operand.tag !== 'str' && liveTok === null) {
            return this.unsup(e, 'clock non-token (tf()/renko/pnf/range = clocks-prix du plan REPRÉSENTATION ; valeur clock P2+)');
          }
          if (liveTok !== null) this.hasLive = true; // own-HTF : le programme porte live (badge #8.4)
          const token = e.operand.tag === 'str' ? e.operand.value : liveTok as string;
          const step = clockStepSec(token);
          if (step <= 0) {
            this.err('ErrArg', e, `token de clock invalide « ${token} » — forme 5m / 45m / 1h / 1h30 / 4h / 1d / 3d / 1w`);
            return null;
          }
          const mon = step % 86400 === 0 && step > 86400; // multi-jours entiers : semaine ancrée LUNDI (grille native)
          // machinerie CHART-domaine, partagée par CSE entre instances du même pas :
          // bstart(time) → clkgate (le gate n'est jamais lui-même sous un domaine —
          // PARTAGÉE closed⊗forming du même token : seul l'agrégat diffère, #8.3b)
          const t = this.srcNode('time', e);
          const bs = this.node({ op: 'bstart', step, mon }, [t], e, 'propagate');
          const gate = this.node({ op: 'clkgate' }, [bs], e, 'pure');
          this.clockCtx = { gate, step, mon, forming: liveTok !== null };
          try {
            out = this.expr(e.receiver, env);
          } finally {
            this.clockCtx = null;
          }
          if (out === null) return null;
          // un record nu (chart OU tenu d'une autre clock) atteint @ sans resample
          // champ-par-champ défini : projeter un champ (`bb.upper @ "1d"`) ou appliquer
          // le kernel SOUS la clock
          if (this.domainNodes.get(out) !== gate && this.isBundleNode(out)) {
            return this.unsup(e, 'record nu sous @ — projeter un champ (.upper) ou appliquer le kernel sous la clock');
          }
          // #8.3b borne v1 : le receiver a intercepté un op à ÉTAT (kernel/delay/cross/scan →
          // g*) sous le bucket FORMANT — steppage spéculatif différé, agrégats de source seuls
          if (this.formingGstar !== null) {
            return this.unsup(this.formingGstar, 'kernel/retard [n]/cross/scan sous @ live(…) — le bucket FORMANT v1 sert les agrégats de source ; un kernel HTF se calcule sur les unités CLOSES (retirer live() du clock), forming-kernel différé');
          }
        } finally {
          this.clockCtx = outerCtx;
          this.formingGstar = outerFG;
        }
        // imbriqué : la série TENUE de la clock interne est échantillonnée par l'externe
        // (agg-last, même chemin que l'Ident) — const/input restent des scalaires par-run
        return this.sampled(out, e); // imbriqué : la série tenue de l'interne entre dans l'externe
      }
      case 'Match': {
        // ── D4 match ANALYSE (§4.6.2) : desugar LOWERING-ONLY première-qui-matche, zéro op
        //    runtime neuf (I7 hérité). SÉMANTIQUE SCELLÉE : na est une VALEUR — seul le
        //    motif `na` la discrimine ; une LIAISON (ou « _ ») matche AUSSI na (bras na
        //    absent + x na ⇒ le résultat suit l'attrape-tout). Brique na : nz(x == x, 0) —
        //    1 ssi x porte une valeur (±Inf COMPRIS), 0 ssi na (cmp propage na, nz
        //    l'absorbe) ⇒ la cond d'un select de bras n'est JAMAIS na.
        //    Le scrutinee est évalué UNE fois (nœud lié, jamais re-loweré par bras).
        //    Variants runtime : porteur = plan APP/TEA — unsup PROPRE ici. ──
        const x = this.expr(e.scrutinee, env);
        if (x === null) return null;
        // ── T6b : match de VARIANT (défonctionnalisé) — discrimination par `_tag == index`,
        //    bras en ordre TEXTUEL, charges liées depuis `_p0..`. Un bras `_`/liaison attrape
        //    tout ; l'exhaustivité est garantie par l'infer ([ErrTotalMatch]). ──
        // R23-Z2 : routage per-appel (l'ann de scrutinee est périmée en corps de def)
        const skRoute = this.bundleRouteOf(e.scrutinee, x);
        // ceinture S2 r3 : un scrutinee VEC-bundle sous un match SCALAIRE (le résidu eq
        // ⊥/const-0, typé signal à l'infer) fabriquerait des selects à dep-bundle dans le
        // desugar — mort propre (les VARIANTS, bundles taggés, passent : champ _tag@ ≠ "0")
        const armHasCtorPat = (a: { patterns: { tag: string; name?: string; qual?: string | null }[] }): boolean =>
          a.patterns.some((q) => q.tag === 'ctor' && (q.qual != null ? this.ctors.has(`${q.qual}.${q.name}`) : this.ctors.has(q.name as string)));
        if (this.vecBundleElems(x, e) !== null && !e.arms.some(armHasCtorPat)) {
          return this.unsup(e, 'match sur une COLONNE/vec — le scrutinee d’un match scalaire est un scalaire (indexer un élément : m[i])');
        }
        if (skRoute === 'variant' || e.arms.some(armHasCtorPat)) {
          const xo = this.nodes[x].o;
          if (this.variantOfBundle(x) === null || xo.op !== 'record') {
            return this.unsup(e, 'scrutinee de match non-variant (bundle attendu)'); // défense
          }
          const tagN = this.sampled(this.nodes[x].deps[0], e); // le tag EST le champ 0 (@clock : entre dans le domaine)
          const payload = (i: number): number | null => {
            const idx = xo.fields.indexOf(`_p${i}`);
            return idx < 0 ? null : this.sampled(this.nodes[x].deps[idx], e);
          };
          const vname = this.variantOfBundle(x) as string;
          /** LECTURE SÉMANTIQUE (≡ infer, §4.1.2) : un motif de constructeur NULLAIRE (`A ->`)
           * parse comme un IDENT — donc comme une LIAISON. Il n'est un CTOR que si le nom
           * résout vers un constructeur du variant scrutiné ; sinon c'est un attrape-tout. */
          const asCtor = (p: { tag: string; name?: string; qual?: string | null }): { index: number; arity: number } | null => {
            // F1 (revue Z4) : QUALIFIÉ-D'ABORD par le variant scruté + garde `variant === vname`
            // sur les DEUX branches — un motif ne peut jamais résoudre vers le ctor d'un AUTRE
            // variant (le nom nu était résolu en premier ⇒ un variant sans rapport inversait le match).
            if (p.tag === 'ctor') {
              // Q4b : un motif QUALIFIÉ résout EXACTEMENT (`T.A` → clé `T.A`) — un qualifieur
              // étranger rend null (bras inerte/mort, infer a déjà émis l'erreur).
              const c = p.qual != null
                ? this.ctors.get(`${p.qual}.${p.name}`)
                : this.ctors.get(`${vname}.${p.name}`) ?? this.ctors.get(p.name as string);
              return c && c.variant === vname ? c : null;
            }
            if (p.tag === 'bind' && p.name !== '_' && p.name !== '') {
              const c = this.ctors.get(`${vname}.${p.name}`) ?? this.ctors.get(p.name as string);
              if (c && c.variant === vname && c.arity === 0) return c; // ctor nullaire, pas une liaison
            }
            return null;
          };
          // R9-Z4 : plus d'early-return sur tag statiquement na — le bras `na`/`_` doit le
          // COUVRIR (l'early-return court-circuitait aussi un bras na explicite légitime).
          const tagCst = this.constOf(tagN);
          const staticallyNa = tagCst !== null && Number.isNaN(tagCst);
          let acc: number | null = null; // aucun bras ⇒ na (inatteignable : exhaustivité infer)
          // R9-Z4 : cible du na RUNTIME — bras `na` explicite OU attrape-tout (`_`/liaison, qui
          // couvre na : DESIGN « un match couvre na »). UN SEUL accumulateur (D, S3) : la passe
          // est ARRIÈRE, donc un bras plus TÔT écrase — première-qui-matche, y compris quand une
          // GARDE fait retomber le na sur un bras plus tardif (`_ if g` puis `na ->`).
          let naTarget: number | null = null;
          // R10-Z4 : PREMIÈRE-QUI-MATCHE — tout bras APRÈS le premier attrape-tout (`_`/liaison)
          // est MORT : jamais loweré (doctrine R5 « du code mort n'invalide pas le programme »,
          // ≡ le chemin scalaire `taken`). Corrige `naTarget` insensible à l'ORDRE : un bras
          // `na` placé APRÈS le `_` ne capte plus le routage du na runtime (mort — le `_`
          // couvre na), et le corps d'un bras ctor mort ne coûte plus ses nœuds.
          // D (S3) : un attrape-tout GARDÉ n'arrête RIEN — sa garde peut être fausse, les bras
          // suivants restent vivants.
          // F/β — une ALTERNANCE à charge se DÉPLIE en bras virtuels (un par alternative :
          // même corps, même garde, abaissés PAR branche avec SES liaisons) — le desugar
          // implémente la loi E « alternance ≡ bras dépliés » à la lettre. Les alternances
          // NULLAIRES gardent le chemin réunion-de-tags historique (zéro churn de nœuds).
          const varms = e.arms.flatMap((a) => (a.patterns.length > 1 && a.patterns.some((q) => (q.tag === 'ctor' && q.args.length > 0) || q.tag === 'record'))
            ? a.patterns.map((q) => ({ patterns: [q], guard: a.guard, body: a.body, from: a.from, to: a.to }))
            : [a]);
          let lastLive = varms.length - 1;
          for (let i = 0; i < varms.length; i++) {
            const a = varms[i];
            if (a.guard !== null) continue;
            const p = a.patterns[0];
            if (p.tag !== 'na' && asCtor(p) === null) { lastLive = i; break; }
          }
          /** `select(cond, a, b)` avec les DEUX ceintures de la famille : bundle (matérialise)
           * et décimale (A11 — un décimal est un scalaire par-run, jamais branché au runtime). */
          const sel2 = (cond: number, a: number, b: number, at: { from: number; to: number }): number | null => {
            if (this.decOf.has(a) || this.decOf.has(b)) {
              return this.unsup(at, 'bras décimal sous un match RUNTIME — un décimal est un scalaire par-run (A11) : convertir (toFloat) avant de brancher');
            }
            if (this.isBundleNode(a) || this.isBundleNode(b)) return this.selectBundles(cond, a, b, at);
            return this.node({ op: 'select' }, [cond, a, b], at, 'propagate');
          };
          /** La GARDE, ramenée à un booléen : `na` n'est PAS pris (le bras ne matche pas et on
           * tombe au suivant) — `nz(g, 0)`, exactement la loi « une garde na est fausse ». */
          const guardOf = (arm: { guard: Expr | null }, inner: Map<string, number>): number | null | 'err' => {
            if (arm.guard === null) return null;
            const g = this.expr(arm.guard, inner);
            if (g === null) return 'err';
            return this.node({ op: 'nz' }, [g, this.cst(0, arm.guard)], arm.guard, 'absorb');
          };
          /** F/β — un MOTIF de charge, descendu récursivement contre son nœud de slot : les
           * LIAISONS entrent dans `inner` (le nœud du slot, bundle compris), les TESTS
           * résiduels (tag imbriqué, na) se composent en AND. Chaque test est NZ-ENVELOPPÉ :
           * un na de charge rend le test FAUX (le bras ne matche pas et la main passe) —
           * jamais un na qui empoisonnerait la chaîne. `null` = motif irréfutable (liaison,
           * `_`, record) ; `'err'` = unsup déjà posé. La lecture sémantique (§4.1.2 — un nom
           * nu est un ctor nullaire s'il résout) est celle d'infer, à l'identique. */
          const patResidual = (q: Pattern, v: number, inner: Map<string, number>): number | null | 'err' => {
            const boolCmp = (aN: number, bN: number, at: { from: number; to: number }): number =>
              this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [aN, bN], at, 'propagate'), this.cst(0, at)], at, 'absorb');
            if (q.tag === 'bind') {
              if (q.name !== '_' && q.name !== '') {
                const vn0 = this.variantOfBundle(v);
                if (vn0 !== null) {
                  const c = this.ctors.get(`${vn0}.${q.name}`) ?? this.ctors.get(q.name);
                  if (c && c.variant === vn0 && c.arity === 0) {
                    // même garde de forme que le cas ctor imbriqué : la lecture-ctor exige
                    // un bundle (infer a compté une LIGNE ctor — diverger ici serait la
                    // classe infer↔lowering ; inatteignable connu, mais BRUYANT si jamais)
                    if (this.nodes[v].o.op !== 'record') { this.unsup(q, `motif « ${q.name} » sur une charge non-variant`); return 'err'; }
                    return boolCmp(this.sampled(this.nodes[v].deps[0], q), this.cst(c.index, q), q);
                  }
                }
                inner.set(q.name, v);
              }
              return null;
            }
            if (q.tag === 'na') {
              // le na d'une charge se lit sur sa cellule de TÊTE (tag si variant, la valeur
              // sinon) : isVal = nz(cmp(v == v), 0) — na ⇒ 0 ; le test na = (isVal == 0).
              const vn0 = this.variantOfBundle(v);
              const cell = vn0 !== null && this.nodes[v].o.op === 'record' ? this.sampled(this.nodes[v].deps[0], q) : v;
              const isVal = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [cell, cell], q, 'propagate'), this.cst(0, q)], q, 'absorb');
              return this.node({ op: 'cmp', o: '==' }, [isVal, this.cst(0, q)], q, 'propagate');
            }
            if (q.tag === 'record') {
              for (const f of q.fields) {
                const pf = this.projField(v, f, q);
                if (pf === null) return 'err';
                inner.set(f, pf);
              }
              return null; // irréfutable : des projections, aucun test (le na ride PAR CHAMP)
            }
            // ctor IMBRIQUÉ : le slot doit être un bundle de variant — tag testé, charges descendues
            const vn = this.variantOfBundle(v);
            if (vn === null || this.nodes[v].o.op !== 'record') {
              this.unsup(q, `motif « ${q.name} » sur une charge non-variant`);
              return 'err';
            }
            const c = q.qual !== null ? this.ctors.get(`${q.qual}.${q.name}`) : this.ctors.get(`${vn}.${q.name}`) ?? this.ctors.get(q.name);
            if (!c || c.variant !== vn) {
              this.unsup(q, `« ${q.name} » n'est pas un constructeur du variant de la charge`);
              return 'err';
            }
            const vo = this.nodes[v].o as { op: 'record'; fields: string[] };
            let cond: number = boolCmp(this.sampled(this.nodes[v].deps[0], q), this.cst(c.index, q), q);
            for (let j = 0; j < q.args.length && j < c.arity; j++) {
              const fi = vo.fields.indexOf(`_p${j}`);
              if (fi < 0) { this.unsup(q, `charge ${j + 1} absente du bundle de variant`); return 'err'; }
              const sub = patResidual(q.args[j], this.sampled(this.nodes[v].deps[fi], q), inner);
              if (sub === 'err') return 'err';
              if (sub !== null) cond = this.node({ op: 'logic', o: 'and' }, [cond, sub], q, 'propagate');
            }
            return cond;
          };
          // [R29] le pli de base (site [R28] ci-dessous) exige de plus qu'AUCUN bras vivant
          // ne porte de test de charge quand le TAG est runtime : R28 ne regardait que le
          // bras PLIÉ — un dernier bras NULLAIRE (résiduel structurellement nul) pliait
          // quand même, test de tag élidé, et servait son corps à la charge na que les
          // résiduels ABSORBANTS des autres bras venaient de rater : verdict concret d'un
          // ctor que la valeur N'EST PAS (tag mesuré = W, corps de Z servi), ordre-dépendant,
          // route de production @clock (warm-up MTF sans na littéral). Prédicat CONSERVATEUR
          // §4.1.2 : un nom nu qui RÉSOUT comme ctor est un TEST (l'affiner au variant exact
          // de la charge = arbitrage owner) — sur-bloquer ne coûte que ~2 nœuds, la chaîne
          // testée reste correcte ; tag CONST ⇒ pli historique intact (octets inchangés).
          const argTests = (s: Pattern): boolean => s.tag === 'na' || s.tag === 'ctor'
            || (s.tag === 'bind' && s.name !== '_' && s.name !== '' && this.ctors.has(s.name));
          const chainHasPayloadTest = varms.slice(0, lastLive + 1).some((a) => a.patterns.some((q) => q.tag === 'ctor' && q.args.some(argTests)));
          for (let i = lastLive; i >= 0; i--) {
            const arm = varms[i];
            const p = arm.patterns[0];
            const c = asCtor(p);
            if (c === null) { // `_` / VRAIE liaison / bras `na` : hors chaîne de ctors
              if (p.tag === 'na') {
                const g = guardOf(arm, env);
                if (g === 'err') return null;
                const body = this.expr(arm.body, env);
                if (body === null) return null;
                if (g === null) { naTarget = body; continue; }
                const next = naTarget ?? this.cst(NaN, arm);
                const sub = sel2(g, body, next, arm);
                if (sub === null) return null;
                naTarget = sub;
                continue;
              }
              if (p.tag !== 'bind') return this.unsup(arm, `« ${(p as { name?: string }).name ?? '?'} » n'est pas un constructeur du variant`);
              const inner = new Map(env);
              if (p.name !== '_' && p.name !== '') inner.set(p.name, x);
              const g = this.withArmMask(env, inner, () => guardOf(arm, inner)); // b46-F-2 ≡ c32-F-2 (fixGUARD) : la GARDE aussi — elle lisait les rails du MODULE (valeur fausse muette)
              if (g === 'err') return null;
              const body = this.withArmMask(env, inner, () => this.expr(arm.body, inner)); // c31-F-3 (fixMATCH) : le 7e lieur masqué
              if (body === null) return null;
              if (g === null) { acc = body; naTarget = body; continue; }
              // GARDÉ : l'attrape-tout ne prend que si la garde tient — sur la chaîne ctor ET
              // sur le chemin na (les deux retombent sur ce qui a été accumulé APRÈS lui).
              const accNext = acc ?? this.cst(NaN, arm);
              const accSub = sel2(g, body, accNext, arm);
              if (accSub === null) return null;
              acc = accSub;
              const naNext: number = naTarget ?? this.cst(NaN, arm);
              const naSub: number | null = naNext === accNext ? accSub : sel2(g, body, naNext, arm);
              if (naSub === null) return null;
              naTarget = naSub;
              continue;
            }
            // R5-Z4 : un bras statiquement MORT (tag const ≠ ctor) n'est JAMAIS loweré — avant,
            // son corps était abaissé avec des charges liées au slot cst-NaN, et un match
            // INTERNE sur cette charge étouffait (`match O.Z { W(i) -> match i {…}, Z -> 0 }`
            // unsupait un programme infer-valide, quel que soit l'ordre des bras). Un tag const
            // HORS domaine (forge) ⇒ acc reste null ⇒ na TOTAL en sortie de chaîne.
            const tagC = tagCst;
            // E (S3) : une ALTERNANCE `A | B` est la RÉUNION de ses tags — le bras matche si
            // l'un d'eux tombe. v1 : alternatives SANS charge (rien à lier), plus `na` (qui
            // ne se compare pas au tag et rejoint le chemin na ci-dessous).
            const cs = arm.patterns.map(asCtor).filter((q): q is { index: number; arity: number } => q !== null);
            const hasNaAlt = arm.patterns.some((q) => q.tag === 'na');
            // R5-Z4 (étendu S3) : un bras statiquement MORT n'est JAMAIS abaissé. Une
            // alternative `na` ne le ressuscite que si le tag const EST na — sinon la valeur
            // n'est ni ce ctor ni na, et son corps ne coûterait que des nœuds morts.
            const deadByTag = tagC !== null && !cs.some((q) => q.index === tagC);
            if (deadByTag && !(hasNaAlt && Number.isNaN(tagC))) continue;
            const inner = new Map(env);
            // F/β — charges du motif : liaisons + condition RÉSIDUELLE des sous-motifs
            // (tags imbriqués, na de charge). Plate = liaisons pures, residual null (chemin
            // historique à l'octet). Un ctor ÉTRANGER (cs vide) ne descend pas (bras inerte).
            let residual: number | null = null;
            if (arm.patterns.length === 1 && p.tag === 'ctor' && cs.length === 1) {
              const c0 = cs[0];
              for (let j = 0; j < p.args.length && j < c0.arity; j++) {
                const pv = payload(j);
                if (pv === null) return this.unsup(arm, `charge ${j + 1} absente du bundle de variant`);
                const sub = patResidual(p.args[j], pv, inner);
                if (sub === 'err') return null;
                if (sub !== null) residual = residual === null ? sub : this.node({ op: 'logic', o: 'and' }, [residual, sub], arm, 'propagate');
              }
            }
            const g = this.withArmMask(env, inner, () => guardOf(arm, inner)); // b46-F-2 ≡ c32-F-2 (fixGUARD) : la GARDE aussi — elle lisait les rails du MODULE (valeur fausse muette)
            if (g === 'err') return null;
            const body = this.withArmMask(env, inner, () => this.expr(arm.body, inner)); // c31-F-3 (fixMATCH) : le 7e lieur masqué
            if (body === null) return null;
            // `A | na -> corps` : la branche na du bras rejoint la cible du na runtime (même
            // règle de première-qui-matche — la passe est arrière, un bras plus tôt écrase).
            if (hasNaAlt) {
              if (g === null) naTarget = body;
              else {
                const naSub = sel2(g, body, naTarget ?? this.cst(NaN, arm), arm);
                if (naSub === null) return null;
                naTarget = naSub;
              }
            }
            if (cs.length === 0 || deadByTag) continue;               // `na`-seul, ou mort côté ctors
            // [R28] la base de chaîne ne se plie que SANS résiduel β : plier un bras À TEST DE
            // CHARGE supprimait ce test — une charge na (warm-up d'indicateur) était servie
            // comme le corps CONCRET du dernier bras écrit, byte-identique au cas légitime, et
            // la valeur dépendait de l'ORDRE des bras. Le gate d'exhaustivité crédite la
            // STRUCTURE, jamais le na de charge (nonExhaustiveWitness) — le trou assumé doit
            // rendre na : résiduel présent ⇒ le bras se TESTE, la base reste na (accNext).
            if (g === null && acc === null && residual === null && (tagC !== null || !chainHasPayloadTest)) { acc = body; continue; } // dernier bras : le défaut de la chaîne — [R29] jamais plié si un bras vivant teste une charge sous tag runtime
            // tag CONST (constructeur littéral) ⇒ le bras se PLIE au lowering : un variant
            // statiquement connu coûte ZÉRO nœud runtime (le match disparaît). GARDÉ, il ne
            // plie pas : la garde reste une donnée d'exécution. β : un RÉSIDUEL profond non
            // plus — « tag matche » n'implique plus « motif matche » (LE piège nommé du
            // handoff §3) : les réfutations de charge restent des tests runtime.
            if (g === null && tagC !== null && residual === null) { acc = body; continue; } // tagC ∈ cs ici (les morts sont skippés)
            const accNext = acc ?? this.cst(NaN, arm);
            // R8-Z4 : ceinture décimale des CORPS (4e site de la famille if/==/??/match — un
            // match runtime à bras scalaires TOUS décimaux perçait le lowering en dag forgé)
            if (this.decOf.has(body) || this.decOf.has(accNext)) {
              return this.unsup(arm, 'bras décimal sous un match RUNTIME — un décimal est un scalaire par-run (A11) : convertir (toFloat) avant de brancher');
            }
            // tag const + garde : la comparaison se plie, seule la garde reste — et le
            // RÉSIDUEL profond (β) s'insère entre les deux : hit = tag ∧ résiduel ∧ garde.
            const tagHit = tagC !== null ? null : cs
              .map((q) => this.node({ op: 'cmp', o: '==' }, [tagN, this.cst(q.index, arm)], arm, 'propagate'))
              .reduce((a: number | null, b) => (a === null ? b : this.node({ op: 'logic', o: 'or' }, [a, b], arm, 'propagate')), null);
            const tr = tagHit === null ? residual : residual === null ? tagHit : this.node({ op: 'logic', o: 'and' }, [tagHit, residual], arm, 'propagate');
            const hit = tr === null ? g : g === null ? tr : this.node({ op: 'logic', o: 'and' }, [tr, g], arm, 'propagate');
            if (hit === null) return this.unsup(arm, 'bras de match sans condition'); // défense (inatteignable)
            const sub = sel2(hit, body, accNext, arm);
            if (sub === null) return null;
            acc = sub;
          }
          // R9-Z4 [HIGH] : COUVERTURE NA de la chaîne — un scrutinee maybeNa (tag na RUNTIME)
          // traversait `cmp(tagN == idx)` en na ⇒ TOUTE la chaîne rendait na au lieu du corps
          // du `_`/`na` (les 3 moteurs concordaient sur la valeur FAUSSE ; le chemin SCALAIRE
          // a sa garde isVal depuis toujours, le variant ne l'avait pas). Le bras `na` VIVANT
          // prime sur l'attrape-tout (un bras mort ne pose plus naBody/catchBody — R10-Z4) ;
          // ctor-only ⇒ pas de garde : infer rejette le maybeNa STATIQUE (ErrTotalMatch), et
          // le na RUNTIME résiduel (trous de données, warm-up @) PROPAGE na sur la chaîne —
          // la propagation VOULUE (le maybeNa d'infer est une provenance statique, pas une
          // garantie runtime) ; `_`-seul ⇒ naTarget === acc, la garde serait un no-op — skip.
          if (staticallyNa) return naTarget ?? this.cst(NaN, e);
          if (naTarget !== null && acc !== null && naTarget !== acc && tagCst === null) {
            if (this.decOf.has(naTarget) || this.decOf.has(acc)) {
              return this.unsup(e, 'bras décimal sous un match RUNTIME — un décimal est un scalaire par-run (A11) : convertir (toFloat) avant de brancher');
            }
            const isVal = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [tagN, tagN], e, 'propagate'), this.cst(0, e)], e, 'absorb');
            if (this.isBundleNode(acc) || this.isBundleNode(naTarget)) {
              const sub = this.selectBundles(isVal, acc, naTarget, e);
              if (sub === null) return null;
              acc = sub;
            } else {
              acc = this.node({ op: 'select' }, [isVal, acc, naTarget], e, 'propagate');
            }
            // R10-Z1 : la garde vient de ROUTER le na runtime — le na STRUCTUREL de warm-up
            // (@ sans unité close) ne doit pas la traverser : na-tenu (LOI §9 ≡ forme liée).
            const held = this.clockNaHold(acc, e);
            if (held === null) return null;
            acc = held;
          }
          return acc ?? this.cst(NaN, e);
        }
        // record : UN bras destructurant (l'infer l'impose) — ≡ let {a, b} = scrutinee
        if (skRoute === 'record') {
          const arm = e.arms[0];
          const pr = arm?.patterns[0];
          if (e.arms.length !== 1 || arm.patterns.length !== 1 || pr.tag !== 'record' || arm.guard !== null) {
            return this.unsup(e, 'match sur record = un unique bras destructurant { a, b } -> corps'); // défense (infer [Match] record)
          }
          const inner = new Map(env);
          for (const f of pr.fields) {
            const p = this.projField(x, f, pr);
            if (p === null) return null;
            inner.set(f, p);
          }
          return this.withArmMask(env, inner, () => this.expr(arm.body, inner)); // c31-F-3 (fixMATCH)
        }
        // scalaire : bras en ordre TEXTUEL jusqu'au premier attrape-tout INCLUS — les bras
        // suivants sont MORTS (jamais lowerés, comme la branche non-prise d'un if const :
        // du code mort hors-tranche n'invalide pas le programme)
        const taken: typeof e.arms = [];
        for (const arm of e.arms) {
          taken.push(arm);
          // D : un attrape-tout GARDÉ n'attrape pas tout — les bras suivants restent VIVANTS
          if (arm.patterns.length === 1 && arm.patterns[0].tag === 'bind' && arm.guard === null) break;
        }
        // droite-à-gauche : acc = « aucun bras ne matche » = na (l'infer exige un
        // attrape-tout scalaire — le seed na ne survit que pour un scrutinee statiquement
        // na dont seul le bras na est donné, où le cas valeur est inhabité)
        let acc = this.cst(NaN, e);
        let usedNaArm = false; // R10-Z1 : un bras `na` abaissé ⇒ warm-up @ na-tenu (LOI §9)
        // D (S3) : la GARDE d'un bras scalaire — `nz(g, 0)` (une garde na n'est PAS prise) —
        // et un bras gardé ne REMPLACE jamais : il sélectionne contre ce qui suit.
        const guardOfS = (arm: { guard: Expr | null }, inner: Map<string, number>): number | null | 'err' => {
          if (arm.guard === null) return null;
          const g = this.expr(arm.guard, inner);
          if (g === null) return 'err';
          return this.node({ op: 'nz' }, [g, this.cst(0, arm.guard)], arm.guard, 'absorb');
        };
        const selS = (cond: number, a: number, b: number, at: { from: number; to: number }): number | null => {
          if (this.decOf.has(a) || this.decOf.has(b)) {
            return this.unsup(at, 'match RUNTIME sur/vers un décimal — un décimal est un scalaire par-run (A11) : convertir (toFloat)');
          }
          if (this.isBundleNode(a) || this.isBundleNode(b)) return this.selectBundles(cond, a, b, at);
          return this.node({ op: 'select' }, [cond, a, b], at, 'propagate');
        };
        for (let i = taken.length - 1; i >= 0; i--) {
          const arm = taken[i];
          if (arm.patterns.length !== 1) {
            return this.unsup(arm, 'alternance « | » sur un scrutinee scalaire — v1 alterne des constructeurs de variant'); // défense (infer ErrArg)
          }
          const p = arm.patterns[0];
          if (p.tag === 'bind') {
            const inner = new Map(env);
            if (p.name !== '_' && p.name !== '') inner.set(p.name, x);
            const g = this.withArmMask(env, inner, () => guardOfS(arm, inner)); // b46-F-2 ≡ c32-F-2 (fixGUARD)
            if (g === 'err') return null;
            const body = this.withArmMask(env, inner, () => this.expr(arm.body, inner)); // c31-F-3 (fixMATCH) : le 7e lieur masqué
            if (body === null) return null;
            if (g === null) {
              acc = body; // l'attrape-tout REMPLACE (rien ne passe au travers)
            } else {
              const sub = selS(g, body, acc, arm);
              if (sub === null) return null;
              acc = sub;
            }
          } else if (p.tag === 'na') {
            const g = guardOfS(arm, env);
            if (g === 'err') return null;
            const body = this.expr(arm.body, env);
            if (body === null) return null;
            // R8-Z4 : ceinture décimale — SCRUTINEE (cmp(x,x) sur un dec perçait) et CORPS
            // (select sur des dec bruts), 5e site de la famille if/==/??/match-variant
            if (this.decOf.has(x) || this.decOf.has(body) || this.decOf.has(acc)) {
              return this.unsup(arm, 'match RUNTIME sur/vers un décimal — un décimal est un scalaire par-run (A11) : convertir (toFloat)');
            }
            // select(x-porte-une-valeur, bras-suivants, corps-na) ; GARDÉ (D) : le corps na
            // n'est pris que si la garde tient — sinon le na retombe sur les bras suivants.
            usedNaArm = true;
            let naBodyS = body;
            if (g !== null) {
              const sub = selS(g, body, acc, arm);
              if (sub === null) return null;
              naBodyS = sub;
            }
            const isVal = this.node({ op: 'nz' }, [this.node({ op: 'cmp', o: '==' }, [x, x], e, 'propagate'), this.cst(0, e)], e, 'absorb');
            if (this.isBundleNode(body) || this.isBundleNode(acc)) {
              // S2 (revue R11 F1, 7e route représentation-mixte — MAJOR) : un corps BUNDLE
              // (record / scan-record / kernel-record) passait dans un select FORGÉ (la
              // isBundle locale ratait scan/gscan — classe R45-Z6) ⇒ valeurs fausses
              // silencieuses 3 moteurs (is_some(r)=0 vs 1). Miroir EXACT de la garde na du
              // match VARIANT (:3372) : selectBundles matérialise + désaplatit + expandMarker.
              // L'ancienne tranche « bras record hors tranche v1 » citait un « même loi que
              // if » périmé — le if sur records marche depuis T6b/R8 ; le match s'aligne.
              const sub = this.selectBundles(isVal, acc, naBodyS, arm);
              if (sub === null) return null;
              acc = sub;
            } else {
              acc = this.node({ op: 'select' }, [isVal, acc, naBodyS], e, 'propagate');
            }
          } else {
            return this.unsup(p, 'motif de match hors tranche'); // défense (record sur scalaire : infer ErrField)
          }
        }
        // R10-Z1 : le na STRUCTUREL de warm-up (@ sans unité close) ne route PAS vers le bras
        // na — na-tenu (LOI §9 ≡ forme liée `r = match …; plot r@`). No-op hors @.
        if (usedNaArm) {
          const held = this.clockNaHold(acc, e);
          if (held === null) return null;
          acc = held;
        }
        return acc;
      }
      case 'List': {
        // ── T3 collections : vec LITTÉRAL = bundle de lowering (record à champs ordinaux
        //    '0'..'n-1', jamais évalué au runtime — déréférencé par [Index]/fold/map/plot
        //    puis DCE, l'invariant des records de composition). Longueur = const-foldée
        //    par construction (la longueur du littéral), treillis §3.2.1 respecté. ──
        if (e.items.length === 0) return this.unsup(e, 'vec vide (l’épine [Cmd]/[Sub] vide est plan APP — un vec ANALYSE porte ≥ 1 élément)');
        const deps: number[] = [];
        for (const it of e.items) {
          const v = this.expr(it, env);
          if (v === null) return null;
          deps.push(v);
        }
        return this.recordNode(deps.map((_, i) => String(i)), deps, e);
      }
      case 'Record': {
        // RecordLit `{a: x, b: y}` → nœud record (bundle des champs). Ordre + dédup first-wins ≡ infer [RecordLit]
        // (les valeurs sont TOUTES lowerées comme infer les synthétise ; le champ répété — déjà ErrField en infer,
        // donc jamais atteint en programme valide — garde le PREMIER). proj/bindPat/plot déstructurent au lowering.
        const fields: string[] = [];
        const deps: number[] = [];
        const seen = new Set<string>();
        for (const f of e.fields) {
          // P1-d (D-D1) : un champ-FONCTION ne se matérialise pas — le nœud record ne
          // porte QUE les data-fields (miroir du kind d'infer) ; le champ-fn vit dans
          // les clés composées du bind/param (configFieldsOf).
          const fvF = this.dagFnProbe(f.value, env, false, true);
          if (fvF !== null && fvF !== 'data' && !isDataNode(fvF)) continue;
          const v = this.expr(f.value, env);
          if (v === null) return null;
          if (seen.has(f.name)) continue;
          seen.add(f.name); fields.push(f.name); deps.push(v);
        }
        return this.recordNode(fields, deps, e);
      }
      case 'With': {
        // ── D4 : `e with { f: v, … }` — mise à jour FONCTIONNELLE de record ([With] infer,
        //    kind-preserving). LOWERING-ONLY, zéro op runtime neuf (I7 hérité) : le résultat
        //    est un BUNDLE record aux mêmes champs, deps remplacés pour les champs cités.
        //    Receveur composition (op record) : deps repris tels quels ; receveur KERNEL-
        //    record (bollinger/macd/supertrend…) : chaque champ projeté d'abord (proj —
        //    CSE partage avec un .field déjà projeté). Sous @clock : les champs REPRIS du
        //    receveur entrent dans le domaine (sampled) — sans quoi ils resteraient la série
        //    CHART brute et le record recomposé repeindrait l'unité en formation. ──
        let r = this.expr(e.receiver, env);
        if (r === null) return null;
        // S2 (revue R10, 6e route représentation-mixte) : un résultat de stateful/scan est
        // un bundle scan/gscan aux champs APLATIS (m@k0@0…, r@x…) — normBundle (miroir
        // naRemedy R7 / selectBundles R8 / bundleEq R9) rend `with` uniforme sur toutes
        // les représentations du même record niveau-langage. fields.indexOf retrouve alors
        // les feuilles scalaires ET le champ container entier ; sampled bundle-idempotent (:926).
        r = this.normBundle(r, e);
        const ro = this.nodes[r].o;
        let fields: string[];
        let deps: number[];
        if (ro.op === 'record') {
          fields = ro.fields.slice();
          deps = this.nodes[r].deps.map((d) => this.sampled(d, e));
        } else if ((ro.op === 'kernel' || ro.op === 'gkernel') && ro.field === null && KERNELS[ro.id]?.fields) {
          fields = [...(KERNELS[ro.id].fields as readonly string[])];
          deps = [];
          for (const f of fields) {
            const p = this.projField(r, f, e);
            if (p === null) return null;
            deps.push(p);
          }
        } else {
          // défense : [With] exige un record en infer (ErrField) et les scan-records sont
          // matérialisés+désaplatis ci-dessus (R10) — jamais atteint en programme valide
          return this.unsup(e, 'with hors record/kernel-record');
        }
        // remplacements en ordre textuel (champ répété = déjà ErrField en infer ; le dernier
        // gagne en défense — cohérent avec « une maj puis l'autre ») ; champ absent = déjà
        // ErrField (« with ne crée pas de champ ») — unsup propre en défense.
        for (const f of e.fields) {
          const idx = fields.indexOf(f.name);
          if (idx < 0) return this.unsup(f, `champ « ${f.name} » absent du record { ${fields.join(', ')} } (with ne crée pas de champ)`);
          const v = this.expr(f.value, env);
          if (v === null) return null;
          // S2 (revue R11 F4 + R12) : remplaçant MARQUEUR C.empty — `with` est un site
          // DONNEUR (§5.2), le sibling = l'ANCIEN dep du champ (idiome RESET par with :
          // `st with { m: Map.empty(N) }` = champ m remis au vide canonique) — et
          // l'expansion est RÉCURSIVE (R12 : un marqueur NESTÉ dans un littéral de
          // remplacement `{ a: { b: Map.empty(2), c } }` s'étend comme sous if/match).
          // Fam/N discordants : infer (N-rigide) ou l'erreur de champs aval parlent.
          deps[idx] = this.expandMarkerDeep(v, deps[idx], e);
        }
        return this.recordNode(fields, deps, e);
      }
      case 'SafeNav': {
        // ── T3 : e?.f — dans le modèle scalaire (un record = bundle de colonnes f64), la
        //    na-ité du RECEVEUR est exactement celle de ses champs : le court-circuit
        //    « si e est na alors na sinon e.f » est identiquement la projection (le na du
        //    champ PORTE déjà le na du record). Chaînable par construction. ──
        const r = this.expr(e.receiver, env);
        if (r === null) return null;
        const p = this.projField(r, e.field, e);
        if (p === null) return null;
        return p; // @clock : projField a déjà fait entrer le champ dans le domaine (sampled)
      }
      case 'Arrow': return this.unsup(e, 'une lambda est une VALEUR-fonction (étage statique) — position donnée refusée à l\'inférence (fns §7.2)'); // ceinture : les positions fn-capables la lisent AVANT expr()
      case 'Scene': case 'TweenSig': return this.unsup(e, 'valeur de présentation dans l’ANALYSE');
      case 'ErrorExpr': return this.unsup(e, 'expression erronée (parse)');
      default: return this.unsup(e as { from: number; to: number }, `forme ${(e as { kind: string }).kind} hors tranche`);
    }
  }

  /** la négation d'UN scalaire (dec exact / const-fold / nœud neg) — une dérivation, deux
   * sites (scalaire + élément de colonne [ColLift] §2.4). */
  private negOne(v: number, at: { from: number; to: number }): number {
    const dv = this.decOf.get(v); // T7a : négation EXACTE d'un décimal
    if (dv !== undefined) return this.decNode(negDec(dv), at);
    const c = this.constOf(v);
    if (c !== null) return this.cst(-c, at);
    return this.node({ op: 'neg' }, [v], at, 'propagate');
  }

  /** le `not` d'UN scalaire (const-fold / nœud not) — même factorisation que negOne. */
  private notOne(v: number, at: { from: number; to: number }): number {
    const c = this.constOf(v);
    if (c !== null) return this.cst(foldPureOp('not', c) as number, at); // source unique (miroir Q4)
    return this.node({ op: 'not' }, [v], at, 'propagate');
  }

  /** [ColLift] §2.4 — l'unaire (neg/not) levé RÉCURSIVEMENT sur les bundles-vec (miroir des
   * negLiftSynth/notLiftSynth de l'infer) ; un bundle NON-vec meurt proprement (jamais un
   * nœud à dep-bundle qui échouerait TARDIVEMENT aux 3 moteurs — revue S2 r1 M2). */
  private unaryLift(v: number, at: { from: number; to: number }, un: 'neg' | 'not'): number | null {
    if (!this.isBundleNode(v)) return un === 'neg' ? this.negOne(v, at) : this.notOne(v, at);
    const elems = this.vecBundleElems(v, at);
    if (elems === null) {
      return this.unsup(at, `${un === 'neg' ? 'négation' : 'not'} d’un record/variant — [ColLift] (§2.4) lève les colonnes vec ; projeter un champ`);
    }
    const out: number[] = [];
    for (const el of elems) {
      const o = this.unaryLift(el, at, un);
      if (o === null) return null;
      out.push(o);
    }
    return this.recordNode(out.map((_, i) => String(i)), out, at);
  }

  /** ceinture SINK (revue S2 r3 — le prédicat unique de feed R44/R45 étendu à TOUS les
   * sinks à dep brut) : un dep de sink est un SCALAIRE — un bundle RÉSIDUEL (la classe
   * eq ⊥-à-l'infer / const-0-à-la-tranche, `w == nz(na)` : typé signal, levé colonne)
   * meurt PROPREMENT ici, jamais « op record non interprété » aux 3 moteurs. Rend le dep
   * ponté matDec, ou null (unsup émis). Tout FUTUR sink à dep scalaire passe par ici. */
  private sinkScalar(id: number | null, at: { from: number; to: number }, what: string): number | null {
    if (id === null) return null;
    if (this.isBundleNode(id)) {
      this.unsup(at, `${what} : argument COLONNE/bundle — un sink consomme un scalaire (indexer un élément : m[i], ou réduire la colonne)`);
      return null;
    }
    return this.matDec(id, at);
  }

  /** éléments d'un bundle-VEC (champs "0".."n−1"), ÉCHANTILLONNÉS (loi @clock à la
   * déstructuration, revue S1 r2) ; null si l'id n'est pas un bundle-vec (scalaire,
   * record nommé, variant taggé). */
  private vecBundleElems(id: number, at: { from: number; to: number }): number[] | null {
    const o = this.nodes[id].o;
    if (o.op !== 'record') return null;
    const f = (o as { fields: string[] }).fields;
    for (let i = 0; i < f.length; i++) if (f[i] !== String(i)) return null;
    return this.nodes[id].deps.map((d) => this.sampled(d, at));
  }

  /** [ColLift] §2.4 — abaissement du relèvement de colonne : zip élément-par-élément par
   * RÉCURSION dans combine (broadcast du côté scalaire). Rend un id, null (diagnostic émis),
   * ou undefined (== / != broadcast sur un bundle NON-vec → le caller chute vers bundleEq). */
  private liftCombine(e: { from: number; to: number; op: string }, l: number, r: number): number | null | undefined {
    if (e.op === 'cross_up' || e.op === 'cross_down') {
      return this.unsup(e, `${e.op} sur une colonne — hors [ColLift] (§2.4) : appliquer au flux scalaire, puis fenêtrer`);
    }
    const lv = this.vecBundleElems(l, e), rv = this.vecBundleElems(r, e);
    if (lv === null && rv === null) {
      if (e.op === '==' || e.op === '!=') return undefined;
      return this.unsup(e, `${e.op} sur un record/variant — l'algèbre de colonne (§2.4) lève les vec ; projeter un champ d'abord`);
    }
    if (lv !== null && rv !== null && lv.length !== rv.length) {
      return this.unsup(e, `[ColLift] : colonnes de caps différents (${lv.length} vs ${rv.length}) — même cap-ligne N exigé (§2.4)`);
    }
    const n = (lv ?? (rv as number[])).length;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const c = this.combine(e, lv !== null ? lv[i] : l, rv !== null ? rv[i] : r);
      if (c === null) return null;
      out.push(c);
    }
    return this.recordNode(out.map((_, i) => String(i)), out, e);
  }

  private combine(e: { from: number; to: number; op: string }, l: number, r: number): number | null {
    // ── [ColLift] §2.4 (S2, flux-compute) : la branche BUNDLE passe AVANT le fast-path
    //    décimal — un broadcast dec-scalaire ⊗ dec-colonne ([2.0d, 3.0d] + 1.5d) prendrait
    //    sinon le bras « mélange décimal/f64 » (FAUX : aucun f64 — les bundles ne portent
    //    jamais decOf ; revue S2 r1 M1, classe R25-Z6). La récursion par élément ré-entre
    //    le bras décimal correctement. Exclusions MIROIR de l'infer : `==`/`!=`
    //    bundle↔bundle ET bundle↔na-CONST restent la [CmpEq] PROFONDE T6b (la classe
    //    EXÉCUTABLE du na littéral/const-foldé — alignNaSlot la rend runnable, valeur na
    //    Kleene ; revue S2 r1 M3). Les proxys divergent aux BORDS (revue r2 M1) : nz(na)
    //    est ⊥ à l'infer (routé profond scalaire) mais const-0 ici (levé colonne) — le
    //    résidu meurt PROPREMENT aux ceintures de consommation (cond d'if, sinks), le
    //    comportement pré-S2 (unsup tranche) ; 0/0 est lit à l'infer (levé) mais const-NaN
    //    ici (profond) — unsup propre en aval, source jamais exécutable ni fausse. ──
    if (this.isBundleNode(l) || this.isBundleNode(r)) {
      const bothB = this.isBundleNode(l) && this.isBundleNode(r);
      const eqOp = e.op === '==' || e.op === '!=';
      const scalarSide = this.isBundleNode(l) ? r : l;
      const naBroadcast = !bothB && Number.isNaN(this.constOf(scalarSide) ?? 0);
      if (!(eqOp && (bothB || naBroadcast))) {
        const lifted = this.liftCombine(e, l, r);
        if (lifted !== undefined) return lifted;
        // undefined : ==/!= broadcast sur un bundle NON-vec → la voie bundleEq existante
      }
    }
    // ── T7a (A11) : arithmétique DÉCIMALE exacte (BigInt épinglé) — `+`/`−` (scale max),
    //    `×` (scale somme), comparaisons (exactes) ; `÷` est NON-FERMÉ ⇒ `decimal.div(a,b,scale)`
    //    exigé. Un mélange f64/décimal n'arrive jamais ici (le treillis [ErrRepr] l'a rejeté). ──
    const dl = this.decOf.get(l), dr = this.decOf.get(r);
    if (dl !== undefined || dr !== undefined) {
      if (dl === undefined || dr === undefined) {
        return this.unsup(e, 'mélange décimal / f64 — conversion explicite exigée (toDecimal / toFloat, A11)');
      }
      switch (e.op) {
        case '+': case '-': {
          const v = addDec(dl, dr, e.op === '-');
          return v === null ? this.decOverflow(e, 'dépassement de la borne à l’addition') : this.decNode(v, e);
        }
        case '*': {
          const v = mulDec(dl, dr);
          return v === null ? this.decOverflow(e, 'dépassement de la borne au produit') : this.decNode(v, e);
        }
        case '/': return this.unsup(e, '÷ décimal NON-FERMÉ (A11) — écrire decimal.div(a, b, scale) : scale cible + arrondi explicites');
        case '<': case '>': case '<=': case '>=': case '==': case '!=': {
          const c = cmpDec(dl, dr);
          const v = e.op === '<' ? c < 0 : e.op === '>' ? c > 0 : e.op === '<=' ? c <= 0 : e.op === '>=' ? c >= 0 : e.op === '==' ? c === 0 : c !== 0;
          return this.cst(v ? 1 : 0, e); // comparaison EXACTE (jamais le f64 approché)
        }
        default: return this.unsup(e, `opérateur ${e.op} indéfini sur un décimal`);
      }
    }
    // ── T6b : [CmpEq] PROFOND sur les bundles (record / vec / variant — l'infer l'autorise :
    //    « decidable equality, deep for record/vec/variant »). Un bundle n'est pas une valeur
    //    runtime : l'égalité se DÉPLIE. Variant : même tag ET charges du constructeur ÉLU
    //    égales (les slots des AUTRES constructeurs sont `na` — les comparer rendrait tout
    //    `na`) ⇒ tagEq ∧ ⋀_c (tag ≠ c ∨ charges_c égales). Record/vec : ⋀ des champs.
    //    `na` propage (Kleene), comme un `==` scalaire. ──
    if ((e.op === '==' || e.op === '!=') && (this.isBundleNode(l) || this.isBundleNode(r))) {
      const eq = this.bundleEq(l, r, e);
      if (eq === null) return null;
      return e.op === '==' ? eq : this.node({ op: 'not' }, [eq], e, 'propagate');
    }
    // A14 : collision d'unités au ×/÷ — la forme FUSIONNÉE exacte (units §2 / MeasFoldAnn) :
    // multiplicateurs ENTIERS par-opérande, puis UNE division entière du résultat (× seul) —
    // c'est ce qui garde `2 km ÷ 1 km·h⁻¹` = 7200 EXACT (jamais 2/(1/3600)). Après les
    // early-returns décimal/bundle : le fold meas ne vit que sur le chemin numérique f64.
    let measDiv: number | undefined;
    if (e.op === '*' || e.op === '/') {
      const ann = this.measFoldAt(e);
      if (ann) {
        if (ann.l !== undefined) l = this.measIntOp(l, '*', ann.l, e);
        if (ann.r !== undefined) r = this.measIntOp(r, '*', ann.r, e);
        measDiv = ann.div;
      }
    }
    // pli const : SOURCE UNIQUE foldPureOp (partagée avec le miroir de l'optimiseur, Q4)
    const a = this.constOf(l), b = this.constOf(r);
    switch (e.op) {
      case '+': case '-': case '*': case '/': case '%': {
        const out = a !== null && b !== null
          ? this.cst(foldPureOp(e.op, a, b) as number, e)
          : this.node({ op: 'bin', o: e.op }, [l, r], e, 'propagate');
        return measDiv !== undefined ? this.measIntOp(out, '/', measDiv, e) : out;
      }
      case '<': case '>': case '<=': case '>=': case '==': case '!=': {
        if (a !== null && b !== null) return this.cst(foldPureOp(e.op, a, b) as number, e);
        return this.node({ op: 'cmp', o: e.op }, [l, r], e, 'propagate');
      }
      case 'cross_up': return this.node({ op: 'cross', o: 'up' }, [l, r], e, 'warmup');
      case 'cross_down': return this.node({ op: 'cross', o: 'down' }, [l, r], e, 'warmup');
      case 'and': case 'or': {
        if (a !== null && b !== null) {
          const v = foldPureOp(e.op, a, b);
          if (v !== null) return this.cst(v, e);
        }
        return this.node({ op: 'logic', o: e.op }, [l, r], e, 'propagate');
      }
      default: return this.unsup(e, `opérateur ${e.op} hors tranche`);
    }
  }

  /** b-9 F-2 (placé b-11 F-4 : chaque symbole porte SA doc) : le rail
   * failedBinds est VOLATIL (une lecture consomme l'entrée et re-parque les causes
   * sous l'autre nom — le gate `_` se ré-ouvrait, la cause A11 disparaissait). Ce
   * drapeau est MONOTONE : posé à chaque échec de bind `_` (3 sites, tous dans
   * lowerTopStmt), jamais consommé ; snapshoté/restauré par les sondes (miroir
   * failedBinds, leçon R15 F-3 — restauration aux DEUX sites, b-11 F-3). Le chemin
   * « repeat poly-plan sous sonde » est RÉFUTÉ (b-11 : la scène-expression n'admet
   * que `for` — repeat n'est que top-level) : la défense est préventive. */
  private underscoreBindFailed = false;

  /** b-3 HIGH-1 : le cœur NOM-basé, partagé avec le scan `_` (dagArgFnProbe) — une
   * SEULE vérité shadow-aware (la 4e copie nom-pur du prédicat avalait le wrap T8
   * d'un receveur OMBRÉ : `tree = Tree.node(close)` + s9(tree.map(_ * 2)…)). */
  private nsNameLive(ns: string, env: Map<string, number>): boolean {
    if (!NAMESPACE_NAMES.includes(ns)) return false;
    // vague sans-différé : le miroir COMPLET d'infer.nsReceiverLive — types utilisateur
    // ET les 3 rails d'env (une chaîne/liaison-fn nommée Map ombrait à l'infer seul)
    if (SHADOWABLE_NS.has(ns) && (env.has(ns) || this.strEnv.has(ns) || this.fnEnv.has(ns) || this.userTypeNames.has(ns))) return false;
    return true;
  }

  /** Le RÉCEPTEUR-NAMESPACE d'un appel, ou null — prédicat PARTAGÉ par les deux consommateurs
   * qui en dépendent : `call()` (un `ns.f(x)` n'est JAMAIS un UFCS, ses args restent tels
   * quels) et `opStampOf` (le stamp #7 QUALIFIE les membres de namespace, §H-b.5). Les avoir
   * séparés aurait été une seconde vérité — et la garde d'ombrage, en particulier, doit valoir
   * des deux côtés : un `Map`/`Set`/`Tree`/`Deque`/`tree`/`color` LIÉ par l'utilisateur
   * redevient un receveur UFCS ordinaire, donc son appel ne se qualifie pas non plus.
   *
   * Miroir infer : `nsReceiverLive` — MÊME ensemble de noms ombrables, mais infer consulte AUSSI
   * les TYPES utilisateur (alias/record/variant) là où on ne lit que l'env. Asymétrie
   * PRÉ-EXISTANTE, et INERTE pour le stamp : un ctor de variant qualifié homonyme d'un namespace
   * (`variant color { A(num) }` + `color.A(3)`) n'est jamais l'expression STAMPÉE d'un plot — un
   * variant n'est pas traçable ([ErrPlot]), et l'en extraire demande un `match`, qui n'est pas un
   * appel direct (`directCallOf` → null, donc aucun stamp). Côté VALEUR, le bloc ctor-qualifié
   * gère déjà ce cas (son slice est conditionné à `!nsRecv`). Ne pas « resserrer » ce prédicat
   * sur les types sans traiter ce slice : c'est lui qui droppait la 1ʳᵉ charge (commentaire S2). */
  private nsReceiverName(callee: Expr, env: Map<string, number>): string | null {
    if (callee.kind !== 'Member' || callee.receiver.kind !== 'Ident') return null;
    const ns = callee.receiver.name;
    return this.nsNameLive(ns, env) ? ns : null;
  }

  private call(e: { from: number; to: number; callee: Expr; args: Arg[] }, env: Map<string, number>): number | null {
    // cible + forme UFCS (close.ema(20) — récepteur préfixé aux args, C-sémantique P1)
    const callee = e.callee;
    // A14 (units §2/§3) : `unit.*` = tag PUR (identité de VALEUR — pas de normalisation à la
    // construction, §8 Q5) ; `meas.value` = strip PUR (fidèle à l'unité du tag) ;
    // `meas.valueIn` = le fold épinglé annoté par l'inférence. AVANT l'UFCS (récepteur réservé).
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && isReservedNs(callee.receiver.name)) {
      const labU = e.args.find((a) => a.label !== null);
      if (labU !== undefined) return this.unsup(labU, `étiquette « ${labU.label} » sur « ${callee.receiver.name}.${callee.field} » : liaison POSITIONNELLE — rejeté à l'inférence (D16)`);
      if (callee.receiver.name === 'unit') {
        if (e.args.length !== 1) return this.unsup(e, `unit.${callee.field} attend 1 argument`);
        return this.expr(e.args[0].value, env);
      }
      if (callee.field === 'value') {
        if (e.args.length !== 1) return this.unsup(e, 'meas.value attend 1 argument');
        return this.expr(e.args[0].value, env);
      }
      if (callee.field === 'valueIn') {
        if (e.args.length !== 2) return this.unsup(e, 'meas.valueIn attend (mesure, symbole)');
        const x = this.expr(e.args[0].value, env); // args[1] = SYMBOLE du catalogue, jamais abaissé
        if (x === null) return null;
        return this.applyMeasFold(x, this.measFoldAt(e)?.call, e);
      }
      return this.unsup(e, `meas.${callee.field} hors tranche`);
    }
    const name = calleeNameOf(callee); // source unique avec le stamp #7 (opNames)
    let args: Arg[] = e.args;
    // UFCS ssi le récepteur est une VALEUR : un NAMESPACE (math/vec/stat/fmt/time/pane —
    // liste partagée avec infer) n'est pas une valeur, ses appels gardent leurs args tels quels
    // S2 (R2 F6, garde env DES DEUX CÔTÉS) : un binding utilisateur nommé Map/Set redevient
    // un receveur UFCS normal (miroir infer) — les namespaces minuscules historiques gardent
    // leur précédence inconditionnelle (pré-existant, jamais élargi en plein sceau)
    const nsRecv = this.nsReceiverName(callee, env) !== null;
    // P1-c c.2 (D-C2) : le PRÉLUDE stdlib en position CALLEE — le DERNIER recours, AVANT
    // la réécriture UFCS (miroir exact d'infer.call : hier ces appels partaient en UFCS
    // sur un receveur que rien ne résout ⇒ échec toujours — aucune capture). Hit ⇒ le
    // def-inline VERBATIM (inlineDefCall : D14, rails T9/fnEnv, defStack — tout hérité),
    // sous portée close + remap M3/M4 via invokeDefDag ; miss ⇒ l'unsup nommé MIROIR de
    // l'[ErrUnbound] d'infer (dag-forcé : même refus, même liste).
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && this.stdlibReceiverDag(callee.receiver.name, env)) {
      const ent = stdlibLookup(callee.receiver.name, callee.field);
      if (ent !== undefined) return this.inlineDefCall(ent.def, e.args, env, e);
      return this.unsup(callee, `« ${callee.receiver.name}.${callee.field} » n'est pas dans le prélude ${callee.receiver.name} (membres : ${stdlibNsMembers(callee.receiver.name).join(', ')})`);
    }
    // P1-d (D-D1) : l'APPEL d'une projection de config — `cfg.cmp(x)` : la clé composée
    // résout et s'applique (miroir infer : le champ-fn projeté est une valeur-fonction ;
    // AVANT la réécriture UFCS — le champ n'est pas une méthode). Étiquettes : la même
    // ceinture D16 que tout callee-expression (liaison positionnelle).
    if (callee.kind === 'Member' && deparen(callee.receiver).kind === 'Ident') {
      const hitC = this.fnEnv.get(`${(deparen(callee.receiver) as { name: string }).name}.${callee.field}`);
      if (hitC !== undefined) {
        const labC = e.args.find((a) => a.label !== null);
        if (labC !== undefined) return this.unsup(labC, `étiquette « ${labC.label} » sur un callee-expression : liaison POSITIONNELLE — rejetée à l'inférence (D16)`);
        return this.applyFnCallSiteDag(hitC, e.args, env, e);
      }
    }
    if (callee.kind === 'Member' && !nsRecv) {
      args = [{ from: callee.receiver.from, to: callee.receiver.to, label: null, value: callee.receiver }, ...e.args]; // UFCS : receiver devient l'argument 0
    }
    // ── P1-a fns : callee-EXPRESSION — `(if c then g else h)(x)`, `((x) -> x)(2)`, curry
    //    `f(1)(2)`. AVANT l'unsup non-nominal (miroir de la queue non-Ident d'infer.call). ──
    if (name === null) {
      const fvC = this.probeDataDiscarded(callee, env); // R3 : la SONDE ; R13 F-3 : {data} jeté = traces roulées arrière, la ceinture non-nominale reparle
      if (fvC === null) return null;
      if (fvC !== 'data') {
        // R1 F-5a : le gate D16 d'infer refuse TOUTE étiquette sur un callee-EXPRESSION
        // (fname null ⇒ liaison positionnelle, statué #5) — la ceinture MIROIR vit ICI,
        // AVANT l'apply (sinon le dag résolvait des étiquettes que l'infer refuse).
        const labE = e.args.find((a) => a.label !== null);
        if (labE !== undefined) {
          return this.unsup(labE, `étiquette « ${labE.label} » sur un callee-expression : liaison POSITIONNELLE — rejetée à l'inférence (D16)`);
        }
        return this.applyFnCallSiteDag(fvC, e.args, env, e);
      }
    }
    if (name === null) return this.unsup(e, 'appel à cible non-nominale hors tranche');

    // ── D16 miroir (ceinture — l'infer gate la prod) : un argument ÉTIQUETÉ n'est admis
    //    que là où il est consommé (defs D14, verbes de table à validation nommée,
    //    P1-a fns : liaisons-FONCTION locales appelées par leur nom — lambda ≡ def local) —
    //    partout ailleurs la liaison est POSITIONNELLE et l'étiquette serait avalée
    //    (`bollinger(close, mult: 3)` abaissait bollinger(close, 3)). Les args UFCS
    //    portent le receveur préfixé label:null ; e.args ≡ labels de l'utilisateur. ──
    {
      const labeledArg = e.args.find((a) => a.label !== null);
      const policedNs = callee.kind === 'Member' && callee.receiver.kind === 'Ident' && LABEL_POLICED_NS.has(callee.receiver.name);
      const fnBindTargetD = callee.kind === 'Ident' && this.fnEnv.has(name) && !UNSHADOWABLE_CALL_NAMES.has(name);
      if (labeledArg !== undefined && !policedNs
        && !(!nsRecv && (TABLE_VERBS.has(name) || fnBindTargetD || (this.defs.has(name) && !UNSHADOWABLE_CALL_NAMES.has(name))))) {
        return this.unsup(labeledArg, `étiquette « ${labeledArg.label} » sur « ${name} » : liaison POSITIONNELLE — rejeté à l'inférence (D16)`);
      }
    }

    // ── P1-a fns : liaison-FONCTION locale appelée par son nom — la résolution la plus
    //    interne (miroir EXACT du dispatch infer : env AVANT defs/builtins/verbes), au
    //    POINT LE PLUS HAUT post-ceinture (les routes par-nom d'en-dessous — container/
    //    decimal/is_na/formes — vivent APRÈS le def-inline à l'infer pour un nom lié fn).
    //    UNSHADOWABLE exclu (un bind fn homonyme ne détourne jamais map/fold/scan/nz/…).
    //    Sentinelle D9 : interception gardée par fnEnv (jamais par nom nu) — miroir infer. ──
    if (callee.kind === 'Ident' && !UNSHADOWABLE_CALL_NAMES.has(name)) {
      const fv = this.fnEnv.get(name);
      if (fv !== undefined) return this.applyFnCallSiteDag(fv, e.args, env, e);
    }

    // A14 : toUnit(x, cible) — le fold exact par-site annoté par l'inférence (units §3)
    if (name === 'toUnit') {
      if (args.length !== 2) return this.unsup(e, 'toUnit attend (mesure, symbole)');
      const x = this.expr(args[0].value, env); // args[1] = SYMBOLE du catalogue, jamais abaissé
      if (x === null) return null;
      return this.applyMeasFold(x, this.measFoldAt(e)?.call, e);
    }

    // ── T6b : CONSTRUCTEUR de variant à charge (`Event(k)` ou `Tool.Event(k)`) — la clé
    //    QUALIFIÉE prime (homonymie inter-variants levée §4.1.2). L'UFCS a préfixé le
    //    récepteur : pour un ctor qualifié, `args` porte le TYPE en tête — on le retire. ──
    {
      const qual = callee.kind === 'Member' && callee.receiver.kind === 'Ident' && !env.has(callee.receiver.name)
        ? `${callee.receiver.name}.${callee.field}` : null;
      // c15-F-6b : l'Ident nu est démoté sur le TRIPLE (le def-inline D9 en aval sert —
      // même prédicat que dagFnValueOfCall) ; le ctor QUALIFIÉ T.A8 reste explicite.
      const key = qual !== null && this.ctors.has(qual) ? qual : (name !== null && this.ctors.has(name) && callee.kind === 'Ident' && !this.ctorDemotedByTriple(name, env) ? name : null);
      if (key !== null) {
        // S2 : slice ssi le récepteur A ÉTÉ préfixé (⇔ !nsRecv) — un variant utilisateur
        // HOMONYME d'un namespace (Map/Set S2, ou vec/math… depuis toujours) n'est pas
        // préfixé ; slicer inconditionnellement DROPPAIT sa première charge (latent pré-S2,
        // inatteignable alors : l'infer rejetait ces programmes avant le dag)
        const ctorArgs = qual !== null && key === qual && !nsRecv ? args.slice(1) : args; // retire le récepteur-TYPE (UFCS)
        const xs: number[] = [];
        for (const a of ctorArgs) {
          const v = this.expr(a.value, env);
          if (v === null) return null;
          xs.push(v);
        }
        return this.ctorValue(key, xs, e);
      }
    }
    // ── pilier CALCUL §2.3/§5 (S9) : mat.*/dist.*/opt.* + stat.* sur VECTEUR — appels
    //    namespace (args BRUTS, jamais UFCS) ──
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'mat') {
      return this.matStd(callee.field, e, e.args, env);
    }
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'dist') {
      return this.distStd(callee.field, e, e.args, env);
    }
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'opt') {
      return this.optStd(callee.field, e, e.args, env);
    }
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'fin') {
      return this.finStd(callee.field, e, e.args, env);
    }
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'econ') {
      return this.econStd(callee.field, e, e.args, env);
    }
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'geom') {
      return this.geomStd(callee.field, e, e.args, env);
    }
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'layout') {
      return this.layoutStd(callee.field, e, e.args, env);
    }
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'stat' && e.args.length >= 1) {
      const a0 = this.expr(e.args[0].value, env);
      if (a0 === null) return null;
      if (this.isBundleNode(a0)) return this.statVecStd(callee.field, e, e.args, env, a0);
      // récepteur SÉRIE : la voie scellée (kernels) — l'arg0 re-lowé est dédupliqué par CSE.
      // [R23-F1] EXCEPTION correl : le kernel natif est la forme one-pass que §334 INTERDIT
      // pour stat.* (annulation catastrophique MESURÉE : r=1.59 — 59 % au-dessus du max
      // d'un Pearson — puis 0.0 puis NaN à prix de marché ordinaires ; plus une garde
      // absolue den<1e-15 qui SUBSTITUE la valeur 0 — 5e instance de la classe [R20]).
      // stat.correl(x, y, n) matérialise la fenêtre (délais, warmup na comme la voie vec)
      // et passe par Welford en racine-par-racine ; `correl` NU reste le kernel natif.
      if (callee.field === 'correl' && e.args.length === 3) {
        const y0 = this.expr(e.args[1].value, env);
        if (y0 === null) return null;
        const nC = this.constOf(this.expr(e.args[2].value, env) ?? -1);
        if (nC === null || !Number.isInteger(nC) || nC < 2 || nC > this.nMax) return this.unsup(e.args[2], 'stat.correl : n = entier 2..N const');
        const wob = (s0: number): number[] => Array.from({ length: nC }, (_, k) => {
          const lag = nC - 1 - k;
          return this.sampled(lag === 0 ? s0 : this.node({ op: 'delay', n: lag }, [s0], e, 'warmup'), e);
        });
        return this.pearsonR(wob(a0), wob(y0), e); // [R24] décalé-normalisé + clampé
      }
    }
    // ── T7a (A11) : les ponts de représentation + les ops non-fermées du décimal ──
    // def-precedence D10 : les formes NUES toDecimal/toFloat cèdent à un def homonyme
    // (miroir infer : BUILTINS.toDecimal/toFloat passent APRÈS defs au dispatch) ; le
    // QUALIFIÉ decimal.div/round reste namespace inconditionnel (D5).
    if (((name === 'toDecimal' || name === 'toFloat') && !this.defs.has(name)) || (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'decimal' && (name === 'div' || name === 'round'))) {
      const isNs = callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'decimal';
      const xs: number[] = [];
      for (const a of args) {
        const v = this.expr(a.value, env);
        if (v === null) return null;
        xs.push(v);
      }
      const decAt = (i: number): Dec | null => this.decOf.get(xs[i]) ?? null;
      const constAt = (i: number): number | null => this.constOf(xs[i]);
      if (name === 'toFloat') {
        if (xs.length !== 1) return this.unsup(e, 'toFloat attend (décimal)');
        return this.matDec(xs[0], e); // le f64 le plus proche — le décimal EST oublié (pont explicite) ; idempotent sur un f64
      }
      if (name === 'toDecimal') {
        if (xs.length !== 2) return this.unsup(e, 'toDecimal attend (x, scale)');
        const sc = constAt(1);
        if (sc === null || !Number.isInteger(sc) || sc < 0 || sc > 38) { this.err('ErrArg', args[1], 'scale de toDecimal : entier 0 ≤ s ≤ 38 CONST exigé'); return null; }
        // revue Z6-F2 : re-quantifier un décimal = decimal.round(d, s) — MIROIR de l'ErrArg
        // d'infer (toDecimal prend un f64). Sans ce rejet, le dag construisait un dag runnable
        // pour un programme qu'infer rejette (ceinture inversée).
        if (decAt(0) !== null) return this.unsup(args[0], 'toDecimal attend un f64 — re-quantifier un décimal se fait avec decimal.round(d, scale)');
        const x = constAt(0);
        if (x === null) return this.unsup(args[0], 'toDecimal attend une valeur CONST (le décimal vit au plan CONST en ANALYSE — A11)');
        const v = fromF64(x, sc);
        return v === null ? this.decOverflow(e, `conversion de ${x} impossible (non-fini ou hors borne)`) : this.decNode(v, e);
      }
      if (isNs && name === 'round') {
        if (xs.length !== 2) return this.unsup(e, 'decimal.round attend (d, scale)');
        const d = decAt(0);
        const sc = constAt(1);
        if (d === null) return this.unsup(args[0], 'decimal.round attend un décimal (toDecimal d’abord)');
        if (sc === null || !Number.isInteger(sc) || sc < 0 || sc > 38) { this.err('ErrArg', args[1], 'scale de decimal.round : entier 0 ≤ s ≤ 38 CONST exigé'); return null; }
        const v = rescale(d, sc);
        return v === null ? this.decOverflow(e, 'dépassement à l’arrondi') : this.decNode(v, e);
      }
      // decimal.div(a, b, scale) — LE seul op non-fermé (A11)
      if (xs.length !== 3) return this.unsup(e, 'decimal.div attend (a, b, scale)');
      const a0 = decAt(0), b0 = decAt(1), sc = constAt(2);
      if (a0 === null || b0 === null) return this.unsup(e, 'decimal.div attend deux décimaux (toDecimal d’abord)');
      if (sc === null || !Number.isInteger(sc) || sc < 0 || sc > 38) { this.err('ErrArg', args[2], 'scale de decimal.div : entier 0 ≤ s ≤ 38 CONST exigé'); return null; }
      const v = divDec(a0, b0, sc);
      return v === null ? this.decOverflow(e, b0.unscaled === 0n ? 'division par zéro' : 'dépassement à la division') : this.decNode(v, e);
    }
    if (name === 'nz') {
      const xs = args.map((a) => this.expr(a.value, env));
      if (xs.some((x) => x === null)) return null;
      // revue R2-Z6 : un décimal n'est JAMAIS na (scalaire par-run, A11) — `nz`/`??` sur décimal
      // est un non-sens, rejeté proprement comme le jumeau `Coalesce` (sans ce garde un nœud
      // `dec` survivait au lowering ⇒ « dag forgé » tardif au lieu d'un message clair).
      // R16-Z4 : nz EST la 2e orthographe de `??` — MÊME machinerie naRemedy (dec-belt,
      // bundles par-champ/whole-value, hold). Sa copie locale scalaire-seule laissait
      // nz(record, record) forger un nz à deps-bundle (compile ok, crash runtime 3 moteurs).
      return this.naRemedy(xs[0] as number, xs.length === 1 ? this.cst(0, e) : xs[1] as number, e);
    }
    // ── S1 collections (§3.1) : is_na / is_some — typés depuis P1 (infer:301), abaissés ICI
    //    en réseaux 2 nœuds (isSomeNet/isNaNet ; composites récursifs OR/AND, décimal présent).
    //    sampled() sur l'argument (miroir naRemedy) — la lecture sous @ est l'unité CLOSE. ──
    // def-precedence D10 : builtins-FONCTIONS ordinaires (pas des formes) — un def homonyme
    // gagne (miroir infer : BUILTINS.is_na/is_some après defs) → fallthrough au def-inline.
    if ((name === 'is_na' || name === 'is_some') && !this.defs.has(name)) {
      if (args.length !== 1) return this.unsup(e, `${name} attend (x)`);
      const x = this.expr(args[0].value, env);
      if (x === null) return null;
      const s = this.sampled(x, e);
      return name === 'is_some' ? this.isSomeNet(s, e) : this.isNaNet(s, e);
    }
    // ── S2 : MÉTHODES container — dispatch STRUCTUREL par la signature de champs du bundle
    //    receveur (containerSigOf — relue des CHAMPS, jamais une annotation, R23). Les noms
    //    partagés avec vec (count/isEmpty/isFull/cap/update) routent container quand arg0
    //    EST un container, sinon retombent sur les chemins existants (le re-lower d'arg0 y
    //    est CSE-identique — le premier a réussi, zéro diagnostic neuf). ──
    // def-precedence D8 : à l'appel NU (callee Ident), un def homonyme d'un verbe container
    // gagne (miroir infer : le dispatch nu ne connaît pas ces noms → defs ; témoin exécuté
    // pré-fix : `def has(a,b)=close` + `has(m,1)` typait price/def, calculait 1/container).
    // L'UFCS (callee Member) garde la route container-wins (S0-R3 F6 scellé) ; sans def, le
    // nu ne l'atteint que théoriquement (l'infer le rejette en amont) — statu quo.
    if (CONTAINER_VERBS.has(name) && args.length >= 1 && (callee.kind === 'Member' || !this.defs.has(name))) {
      const recv0 = this.expr(args[0].value, env);
      if (recv0 === null) return null;
      let recvC = recv0;
      let ro0 = this.nodes[recvC].o;
      // S2.5 (porte 3) : un résultat de scan/gscan DONT LES CHAMPS SONT des cellules
      // container se matérialise d'abord (asRecordBundle — coût ~|cellules| proj, §6)
      if ((ro0.op === 'scan' || ro0.op === 'gscan') && ro0.fields !== null && containerSigOf(ro0.fields) !== null) {
        const mat = this.asRecordBundle(recvC, e);
        if (mat === null) return null;
        recvC = mat;
        ro0 = this.nodes[recvC].o;
      }
      if (ro0.op === 'record') {
        const csig = containerSigOf(ro0.fields);
        if (csig !== null) return this.containerOp(name, csig, recvC, e, args, env);
      }
    }
    // ── T3 collections (§3.5) : HO BORNÉS dépliés AU LOWERING — zéro op runtime neuf
    //    (fold/map/loop = substitution de lambda + ops scalaires existants ; window = vec
    //    de délais). Totalité : bornes CONST, budget de nœuds §3.2.7 en filet. ──
    if (name === 'window' || name === 'fold' || name === 'map' || name === 'loop') {
      return this.collection(name, e, args, env);
    }
    // ── T5 scan/stateful (§3.5) : FEEDBACK BORNÉ (règle Lustre) — voir scanForm. S1 (noms
    //    ambigus, note §5) : `scan` n'est FEEDBACK qu'en forme 2-args (seed, (prev) -> pas) ;
    //    3 args = le PRÉFIXE-scan vec (v.scan(seed, f) UFCS / vec.scan(v, seed, f)) → vecStd.
    //    L'infer gate les formes mal-typées ⇒ le dag ne voit jamais un 2-args vec ni un
    //    3-args feedback. ──
    if (name === 'stateful' || (name === 'scan' && args.length === 2)) {
      return this.scanForm(name, e, args, env);
    }
    // D15 ceinture : `scan` NU à arité ≠ 2 est infer-REJETÉ (la forme exige
    // (seed, (prev) -> pas)) — seuls l'UFCS et le qualifié vec (v.scan(seed, f) /
    // vec.scan(v, seed, f), callee Member) portent 3 args légitimes. Un dag-forcé rend
    // un unsup nommé au lieu d'abaisser un vec-scan asymétrique de l'infer.
    if (name === 'scan' && callee.kind !== 'Member') {
      return this.unsup(e, `scan nu : (seed, (prev) -> pas) exigé — rejeté à l'inférence`);
    }
    // ── D4 stdlib `vec.*` (§4.6.3) : DÉPLIAGE compile-time, zéro op runtime neuf (I7
    //    hérité). Les deux écritures convergent : `vec.f(v, …)` (namespace) et `v.f(…)`
    //    (UFCS, récepteur préfixé) donnent les MÊMES args. ──
    // ── S2 flux-collections : constructeurs container — Map.empty(N)/Set.empty(N) abaissent
    //    en bundle-MARQUEUR mono-champ empty@{fam}@{N} (concrétisé au premier site DONNEUR ;
    //    R2 F1). Gardes user-decl (miroir infer R2 F6 + F-r5 revue 5) : un variant Map {…}
    //    (ctors.has) OU un binding env `Map = close` (env.has — le receveur redevient une
    //    VALEUR UFCS, le champ route vers le def/la méthode comme à l'infer nsReceiverLive)
    //    reprennent le nom — sans la garde env, `def empty(a, b)` + `Map = close` +
    //    `Map.empty(b: 5)` était béni à l'infer et REJETÉ ici (« Map.empty attend (N) »). ──
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'Tree'
      && (callee.field === 'node' || callee.field === 'unfold')
      && !this.ctors.has(`Tree.${callee.field}`) && !env.has(callee.receiver.name)) {
      return callee.field === 'node' ? this.treeNodeCtor(e, args, env) : this.treeUnfoldCtor(e, args, env);
    }
    // S4.3 : Deque.of(v) — compaction na-sautée du pivot vec (D-8 ; garde user-decl miroir)
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'Deque'
      && callee.field === 'of' && !this.ctors.has('Deque.of') && !env.has(callee.receiver.name)) { // F-r5 : garde env (miroir nsRecv)
      return this.dequeOfCtor(e, args, env);
    }
    // S5.2 : Set.of(v) — tri+dedup+compact du pivot vec (réseau partagé avec v.toSet())
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'Set'
      && callee.field === 'of' && !this.ctors.has('Set.of') && !env.has(callee.receiver.name)) { // F-r5
      if (args.length !== 1) return this.unsup(e, 'Set.of attend (v)');
      return this.vecToSetNet('Set.of', e, args[0], env);
    }
    // S5.3 : Map.of(pairs) — vec de records {key, val} EXACTS (miroir entries) → mapFromLanes
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'Map'
      && callee.field === 'of' && !this.ctors.has('Map.of') && !env.has(callee.receiver.name)) { // F-r5
      return this.mapOfCtor(e, args, env);
    }
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident'
      && (callee.receiver.name === 'Map' || callee.receiver.name === 'Set' || callee.receiver.name === 'Tree' || callee.receiver.name === 'Deque') && callee.field === 'empty'
      && !env.has(callee.receiver.name)) { // F-r5 : Map/Set/Tree/Deque env-shadowés = receveur VALEUR
      if (args.length !== 1) return this.unsup(e, `${callee.receiver.name}.empty attend (N)`);
      const nD = this.expr(args[0].value, env);
      if (nD === null) return null;
      const nv = this.constOf(nD);
      if (nv === null || !Number.isInteger(nv) || nv < 1 || nv > this.nMax) {
        return this.unsup(args[0], `N de ${callee.receiver.name}.empty : entier CONST 0 < N ≤ ${this.nMax} exigé`);
      }
      return this.recordNode([emptyMarkerName(callee.receiver.name === 'Map' ? 'map' : callee.receiver.name === 'Set' ? 'set' : callee.receiver.name === 'Deque' ? 'deque' : 'tree', nv)], [this.cst(NaN, e)], e);
    }
    // S1 flux-collections (note §5, noms ambigus) : `count` 1-arg = OCCUPATION (vec) ; la
    // forme kernel ta.count(signal, n) — 2 args — garde son chemin (hors tranche, message
    // inchangé). Dispatch par ARITÉ au dag, miroir du dispatch par KIND d'infer (un def
    // `count` n'atteint JAMAIS le dag en 1-arg : BUILTINS.count le happe à l'infer).
    // D15 ceinture : la forme NUE count(x) 1-arg est infer-REJETÉE (BUILTINS.count exige
    // (signal, n)) — seul l'UFCS v.count() (receveur préfixé, callee Member) porte 1 arg
    // légitime. Un dag-forcé (outillage ignorant les diagnostics) rend un unsup nommé,
    // jamais une occupation silencieuse asymétrique de l'infer.
    if (name === 'count' && args.length === 1) {
      if (callee.kind !== 'Member') return this.unsup(e, `count nu 1-arg — rejeté à l'inférence (l'occupation s'écrit v.count())`);
      return this.vecStd('count', e, args, env);
    }
    // S1 (R2 F6 « les déclarations utilisateur gagnent ») : un def HOMONYME d'un membre
    // vec.* garde l'UFCS/le bare — miroir de la précédence INFER (defs avant NAMESPACES.vec
    // dans la branche UFCS). Sans ce garde, `def where(a, b) = …` + `x.where(y)` typait le
    // def à l'infer puis le dag ABAISSAIT vec.where (divergence infer↔lowering, latente sur
    // les 9 noms pré-S1). Le QUALIFIÉ `vec.f(…)` (nsRecv) reste l'échappatoire namespace.
        // ── pilier CALCUL (DESIGN-flux-compute) : verbes-table — BUNDLES compile-time sur les
    //    ops scalaires existants (réalisation A1 : 0 op runtime neuf ⇒ I7 hérité, comme la
    //    stdlib vec.*). Gardé par defs : un def utilisateur homonyme garde la main (l'infer
    //    lui a donné la priorité — l'inlining def plus bas doit le voir). AVANT VEC_STD :
    //    le nom PARTAGÉ `where` se route par la FORME du récepteur (tableStd délègue à
    //    vecStd quand le récepteur n'est pas une table — miroir de l'infer, S3). ──
    if (TABLE_VERBS.has(name) && !nsRecv && !this.defs.has(name)) return this.tableStd(name, e, args, env); // union merge : nsRecv (vec.slice/where qualifié) va droit à vecStd
    // même garde defs que la ligne table (revue S3 r1 M1 : un def homonyme d'un nom vec-std
    // — `def where(v, k) = …` — était HIJACKÉ ici en silence, valeurs fausses 3 moteurs
    // d'accord ; l'infer donne la priorité aux defs, le lowering doit la refléter)
        if (VEC_STD.has(name) && (nsRecv || !this.defs.has(name))) return this.vecStd(name, e, args, env);
    // ── T2 multi-actifs (§8.5(a)) : series(key) → record de SOURCES d'actif. Les colonnes
    //    sont PRÉ-ALIGNÉES par l'hôte (as-of causal closed-only, asofAlign — §8.5(b)/(d)) et
    //    fournies en entrées supplémentaires ; un actif absent des données = na partout
    //    (sémantique na : « pas encore de donnée »). Clé LITTÉRALE seule dans la tranche. ──
    if (name === 'series') {
      const s0 = args[0]?.value;
      // T9 : la clé peut être un LITTÉRAL, ou un IDENT résolu en littéral (bind / paramètre de
      // def inliné) — la clé reste STATIQUE, donc les tags A9 restent précis
      const key = s0 === undefined ? null : (this.svOf(s0) ?? null); // R21-Z2 : svOf (String|Ident-strEnv|sv d'infer)
      if (args.length !== 1 || key === null) {
        return this.unsup(e, 'series à clé dynamique (résolution host) hors tranche — clé string littérale (ou liée à un littéral) exigée');
      }
      const f = (field: string): number => this.node({ op: 'src', name: `asset:${key}:${field}` }, [], e, 'source');
      return this.recordNode(
        ['open', 'high', 'low', 'close', 'volume', 'time'],
        [f('open'), f('high'), f('low'), f('close'), f('volume'), f('time')],
        e,
      );
    }
    // ── def-precedence D9 : def utilisateur — INLINING par site d'appel, AVANT tout
    //    builtin-FONCTION (couleurs, mix/clamp, math nus TOP_MATH, dema/tema, catalogues
    //    C-owner/D-J, returns/roc, KERNELS) — miroir EXACT du dispatch infer (defs avant
    //    BUILTINS). Pré-fix, `def barssince(a) = close` + `barssince(sig)` calculait le
    //    def ici (barssince ∉ KERNELS) pendant que l'infer typait le builtin (barspan) ;
    //    `def min(a,b)` + `min(c,o)` calculait TOP_MATH pendant que l'infer typait le def.
    //    Les interceptions AU-DESSUS restent la SPEC de précédence : formes D2 (window/
    //    fold/map/loop, stateful/scan-2-args), mots-clés D3 (nz/toUnit/series), routes
    //    container/vec/table gardées D7/D8, count-1-arg D4, ctors/qualifiés D5/D6.
    //    `!nsRecv` (D5) : un appel QUALIFIÉ (math.sqrt, decimal.div, vec.mask…) reste
    //    namespace même quand un def porte le nom du CHAMP — l'infer garde le ns, le dag
    //    doit faire pareil (calleeNameOf rend le field d'un Member). ──
    if (name !== null && !nsRecv && !(deparen(e.callee).kind === 'Ident' && this.ctors.has(name) && !this.ctorDemotedByTriple(name, env)) && this.defs.has(name)) { // b23-F-1 rév. b24-F-2 : le rail CTOR garde la FORME (Ident nu SEUL) — calleeNameOf rend le CHAMP d'un Member : l'UFCS close.A9(…) d'un def-et-ctor homonyme droppait (le ctor se nomme A9(…) nu, jamais en méthode) ; c15-F-6b : rail démoté sur le TRIPLE (3e lecteur — le corps d'une λ-wrap passait ICI et tombait « hors tranche » quand le mode-valeur servait déjà le def)
      this.userCalls.add(e); // #7 : appel user-def — jamais un stamp opNames (même si l'inlining échoue)
      return this.inlineDefCall(this.defs.get(name) as DefStmt, args, env, e);
    }
    // ── #8.2 (T7-item8 §6) : host-symbol `live(e)` — PASSTHROUGH pur. La frontière base-TF
    //    est une CONFIRMATION (le sink display lit DÉJÀ la barre formante n−1) : la valeur de
    //    `plot live(rsi(…))` EST celle de `plot rsi(…)` — le wrapper s'évapore, le dag est
    //    IDENTIQUE (CSE/I6/I7/goldens intacts par construction ; AUCUN marqueur de nœud :
    //    nodeKey exclut la métadonnée, un champ DagNode serait effacé par le hash-consing —
    //    seul le flag PROGRAMME hasLive voyage, fil du badge #8.4). Le pare-feu repaint est
    //    l'affaire d'INFER (#8.1 ErrFirewall aux entrées d'analyse) — le dag ne re-dérive
    //    jamais le taint. APRÈS le def-inline (un `def live` utilisateur SHADOW le host-symbol,
    //    miroir EXACT d'infer) ; Ident-only (l'infer ne route live ni en UFCS ni qualifié :
    //    close.live() / math.live(x) restent hors tranche — symétrie des 2 étages). ──
    if (name === 'live' && callee.kind !== 'Member') {
      if (args.length !== 1) return this.unsup(e, 'live(e) attend UN argument — il tague une analyse « en formation » (déjà rejeté à l’inférence)');
      const inner = this.expr(args[0].value, env);
      if (inner === null) return null;
      this.hasLive = true; // flag programme (meta badge #8.4) — jamais le nœud
      return inner; // PASSTHROUGH : le nœud interne INCHANGÉ
    }
    // constructeurs couleur (§14b étape B) : arguments LITTÉRAUX ⇒ const-fold en un `const` u32
    // (déterminisme trivial — les deux moteurs relisent le const) ; canal dynamique = étape C.
    if (name === 'hex') {
      const s = args[0]?.value;
      if (args.length !== 1 || !s || s.kind !== 'String') return this.unsup(e, 'hex attend une chaîne littérale');
      return this.cst(hexColor(s.value), e); // syntaxe invalide → na (total)
    }
    // ── #14b H-b (DESIGN-flux-color §9) : le lot couleur GÉNÉRALISTE vit sous le NAMESPACE
    //    `color.*`. On dispatche sur le RÉCEPTEUR, pas sur `calleeNameOf` (qui ne rend que le
    //    FIELD) : un `contrast(a,b)` nu, un UFCS `x.relLuminance()` ou un `def contrast(…)`
    //    utilisateur ne sont pas des Member à récepteur-namespace et ne peuvent donc pas
    //    tomber ici. `nsRecv` porte la garde d'ombrage (un `color` LIÉ redevient un receveur
    //    UFCS — miroir infer nsReceiverLive) et l'infer a déjà typé la position (K(COLOR)).
    //    ÉTAT EXACT du conjonct `receiver.name === 'color'` : aujourd'hui REDONDANT — aucun
    //    autre namespace ne porte un membre `relLuminance`/`contrast`, et l'infer rejetterait
    //    `vec.contrast(…)` avant le dag. Il est gardé en DÉFENSE EN PROFONDEUR (le jour où un
    //    namespace gagne un homonyme, il évite le routage silencieux). Son mutant est donc
    //    ÉQUIVALENT : consigné ici, PAS au catalogue — il ne se maquille pas. ──
    if (nsRecv && callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'color'
      && Object.prototype.hasOwnProperty.call(COLOR_NS_FNS, callee.field)) {
      const ns: number[] = [];
      for (const a of args) {
        const v = this.expr(a.value, env);
        if (v === null) return null;
        ns.push(v);
      }
      const cs = ns.map((v) => this.constOf(v));
      if (cs.every((c) => c !== null)) return this.cst(COLOR_NS_FNS[callee.field](cs as number[]), e); // tous const → const-fold
      const sub = this.colorNsOp(callee.field, ns, e); // argument CALCULÉ → sous-graphe (miroir du jumeau TS)
      return sub === null ? this.unsup(e, `color.${callee.field} dynamique non supporté`) : sub;
    }
    if (name !== null && COLOR_NUM_CTORS[name]) {
      const ns: number[] = [];
      for (const a of args) {
        const v = this.expr(a.value, env);
        if (v === null) return null;
        ns.push(v);
      }
      const cs = ns.map((v) => this.constOf(v));
      if (cs.every((c) => c !== null)) return this.cst(COLOR_NUM_CTORS[name](cs as number[]), e); // tous const → const-fold
      const sub = this.colorCtor(name, ns, e); // canal CALCULÉ → sous-graphe (§14b C, miroir de la fonction TS)
      return sub === null ? this.unsup(e, `${name} dynamique non supporté`) : sub;
    }
    // mix OKLab (§14b C) : à arguments CONST → const-fold perceptuel (oklabMix, ties-to-even ≡ WASM) ;
    // dynamique (t/couleur calculé) → le SOUS-GRAPHE OKLab (étape C-dyn) ; pour l'instant unsupported.
    if (name === 'mix') {
      const xs = args.map((a) => this.expr(a.value, env));
      if (xs.some((x) => x === null)) return null;
      if (xs.length !== 3) return this.unsup(e, 'mix attend 3 arguments (couleur, couleur, t)');
      const cs = (xs as number[]).map((v) => this.constOf(v));
      if (cs.every((c) => c !== null)) return this.cst(oklabMix(cs[0] as number, cs[1] as number, cs[2] as number), e);
      return this.colorMix(xs[0] as number, xs[1] as number, xs[2] as number, e); // dynamique → sous-graphe OKLab
    }
    if (name === 'clamp') {
      const xs = args.map((a) => this.expr(a.value, env));
      if (xs.some((x) => x === null) || xs.length !== 3) return this.unsup(e, 'clamp attend 3 args');
      // R4-Z6 : ceinture décimale (miroir du chemin MATH_FNS ci-dessous) — clamp COMPOSE des
      // min/max runtime sans passer par lui : un dec y survivait au lowering (batch/wasm
      // rejetaient tard, live rendait la valeur NON clampée). Convertir avec toFloat (A11).
      if ((xs as number[]).some((d) => this.decOf.has(d))) return this.unsup(e, 'clamp sur un décimal — convertir avec toFloat (A11)');
      const [x, lo, hi] = xs as number[];
      const inner = this.node({ op: 'math', fn: 'max' }, [x, lo], e, 'absorb'); // A8
      return this.node({ op: 'math', fn: 'min' }, [inner, hi], e, 'absorb');
    }
    if (name !== null && (MATH_FNS[name] !== undefined) && (callee.kind === 'Member' || TOP_MATH.has(name))) {
      const arity = MATH_FNS[name];
      const xs = args.map((a) => this.expr(a.value, env));
      if (xs.some((x) => x === null)) return null;
      if (xs.length !== arity) return this.unsup(e, `${name} attend ${arity} arg(s)`);
      // revue R3-Z6 : ceinture décimale (miroir de nz/??) — un `dec` ne doit jamais entrer dans
      // un `math` runtime (les 84 kernels/ops restent f64, A11). Les transcendantes 1|2-aires le
      // gataient déjà à l'infer (params `A`) ; ce garde ferme aussi le lowering (message clair
      // au lieu du « dag forgé » tardif). Convertir avec toFloat.
      if (xs.some((x) => x !== null && this.decOf.has(x as number))) return this.unsup(e, `math.${name} sur un décimal — convertir avec toFloat (un décimal est un scalaire par-run, jamais dans le dataflow f64 ; A11)`);
      // min/max ABSORBENT na (A8 gelé — max(x, na) → x) ; le reste propage
      const naC: NaClass = name === 'min' || name === 'max' ? 'absorb' : 'propagate';
      return this.node({ op: 'math', fn: name }, xs as number[], e, naC);
    }

    // dema/tema : compositions d'ema en f64 PUR (politique f64 — AUCUN fround d'étage). Sucre de
    // lowering (comme clamp→min(max)) : réutilisent le kernel ema DÉJÀ gaté ; le CSE partage l'ema
    // interne (2·e1 et l'entrée de e2 = le MÊME nœud). Période REQUISE (const ou input, entière —
    // miroir de la validation kernel), comme ema. dema=2·e1−e2 ; tema=3·e1−3·e2+e3 (ordre f64 natif).
    if (name === 'dema' || name === 'tema') {
      if (args.length < 1 || args.length > 2) return this.unsup(e, `${name} attend (série, période?)`);
      const x = this.expr(args[0].value, env);
      if (x === null) return null;
      let nD: number;
      if (args.length === 1) nD = this.cst(PERIOD_DEFAULTS[name] as number, e); // D17 : défaut canon Mulloy/TV (registry maEntry)
      else {
        const r = this.expr(args[1].value, env);
        if (r === null) return null;
        nD = r;
        const nv = this.nodes[nD];
        if (nv.o.op !== 'const' && nv.o.op !== 'input') return this.unsup(args[1], `période de ${name} ni const ni input dans la tranche`);
        if (nv.o.op === 'const' && (!Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax)) {
          this.err('ErrArg', args[1], `longueur de ${name} : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv.o.v}`);
          return null;
        }
      }
      const ema = (src: number): number => this.node({ op: 'kernel', id: 'ema', field: null }, [src], e, 'warmup', [nD]);
      const bin = (o: '+' | '-' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const e1 = ema(x), e2 = ema(e1);
      if (name === 'dema') return bin('-', bin('*', this.cst(2, e), e1), e2);            // 2·e1 − e2
      const e3 = ema(e2);
      return bin('+', bin('-', bin('*', this.cst(3, e), e1), bin('*', this.cst(3, e), e2)), e3); // 3·e1 − 3·e2 + e3
    }

    // hma (Hull MA) : wma(2·wma(x, ½n) − wma(x, n), round(√n)) en f64 PUR (politique f64). Sucre de
    // lowering. ½n et √n DÉRIVENT de n ⇒ période CONST en v1 : un input rendrait floor(n/2) ni const
    // ni input pour le wma interne (rejet propre). Chaîne des wma en f64 (natif = f32-chaîné, écart by design).
    if (name === 'hma') {
      if (args.length < 1 || args.length > 2) return this.unsup(e, 'hma attend (série, période?)');
      const x = this.expr(args[0].value, env);
      if (x === null) return null;
      const nD = args.length === 1 ? this.cst(PERIOD_DEFAULTS.hma as number, e) : this.expr(args[1].value, env); // D17 : défaut registry
      if (nD === null) return null;
      const nv = this.nodes[nD];
      if (nv.o.op !== 'const' || !Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax) {
        this.err('ErrArg', args[1], `période de hma : entier CONST 0 < n ≤ ${this.nMax} exigé (v1 : ½n et √n dérivés au lowering, pas d'input) — reçu ${nv.o.op === 'const' ? nv.o.v : nv.o.op}`);
        return null;
      }
      const n = nv.o.v;
      const half = Math.max(Math.floor(n / 2), 1);
      const sqrtP = Math.max(Math.round(Math.sqrt(n)), 1); // round natif (Math.round, .5→sup) — const au lowering
      const wma = (src: number, period: number): number => this.node({ op: 'kernel', id: 'wma', field: null }, [src], e, 'warmup', [this.cst(period, e)]);
      const bin = (o: '+' | '-' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const diff = bin('-', bin('*', this.cst(2, e), wma(x, half)), wma(x, n)); // 2·wma(½n) − wma(n)
      return wma(diff, sqrtP);
    }

    // atr (Average True Range) : smma(TR, n) en f64 PUR, TR = max(high−low, |high−close[1]|, |low−close[1]|).
    // SOURCELESS (lit high/low/close). Le max ABSORBE na (A8) ⇒ tr[0]=high−low (natif fmax NaN-ignorant,
    // pas de close[−1]). Défaut n=14 (natif). smma déjà gaté ; natif = smma(TR-f32), écart ~6e-8 by design.
    if (name === 'atr') {
      if (args.length > 1) return this.unsup(e, 'atr attend (période?) — lit high/low/close');
      let nD: number;
      if (args.length === 1) {
        const v = this.expr(args[0].value, env);
        if (v === null) return null;
        const nv = this.nodes[v];
        if (nv.o.op !== 'const' && nv.o.op !== 'input') return this.unsup(args[0], 'période de atr ni const ni input dans la tranche');
        if (nv.o.op === 'const' && (!Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax)) {
          this.err('ErrArg', args[0], `longueur de atr : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv.o.v}`);
          return null;
        }
        nD = v;
      } else {
        nD = this.cst(14, e); // défaut ATR natif
      }
      return this.node({ op: 'kernel', id: 'smma', field: null }, [this.trueRangeNode(e)], e, 'warmup', [nD]);
    }

    // tr / trueRange : le True Range NU (LEVEL), sourceless. Même composition que dans atr (helper partagé).
    if (name === 'tr' || name === 'trueRange') {
      if (args.length !== 0) return this.unsup(e, `${name} ne prend aucun argument (lit high/low/close)`);
      return this.trueRangeNode(e);
    }

    // typical (hlc3) / median (hl2) : alias de sources composées (§3, déjà des SOURCES). Sourceless.
    if (name === 'typical') { if (args.length) return this.unsup(e, 'typical ne prend aucun argument'); return this.srcNode('hlc3', e); }
    if (name === 'median') { if (args.length) return this.unsup(e, 'median ne prend aucun argument'); return this.srcNode('hl2', e); }

    // momentum(x, n) : x − x[n] — IDENTIQUE au kernel `change` (ring, supporte input) ; alias de lowering.
    if (name === 'momentum') {
      if (args.length !== 2) return this.unsup(e, 'momentum attend (série, période)');
      const x = this.expr(args[0].value, env);
      const nD = this.expr(args[1].value, env);
      if (x === null || nD === null) return null;
      const nv = this.nodes[nD];
      if (nv.o.op !== 'const' && nv.o.op !== 'input') return this.unsup(args[1], 'période de momentum ni const ni input dans la tranche');
      if (nv.o.op === 'const' && (!Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax)) {
        this.err('ErrArg', args[1], `longueur de momentum : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv.o.v}`);
        return null;
      }
      return this.node({ op: 'kernel', id: 'change', field: null }, [x], e, 'warmup', [nD]);
    }

    // priceOscillator(x, fast, slow) : ema(x,fast) − ema(x,slow) (oscillateur de prix ABSOLU, ≡ ligne macd
    // paramétrée) en f64 PUR. Périodes const|input (transmises aux kernels ema). CSE si fast==slow (rare).
    if (name === 'priceOscillator') {
      if (args.length !== 3) return this.unsup(e, 'priceOscillator attend (série, rapide, lente)');
      const x = this.expr(args[0].value, env);
      const fD = this.expr(args[1].value, env);
      const sD = this.expr(args[2].value, env);
      if (x === null || fD === null || sD === null) return null;
      for (const [d, arg] of [[fD, args[1]], [sD, args[2]]] as const) {
        const nv = this.nodes[d];
        if (nv.o.op !== 'const' && nv.o.op !== 'input') return this.unsup(arg, 'période de priceOscillator ni const ni input dans la tranche');
        if (nv.o.op === 'const' && (!Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax)) {
          this.err('ErrArg', arg, `longueur de priceOscillator : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv.o.v}`);
          return null;
        }
      }
      const ema = (p: number): number => this.node({ op: 'kernel', id: 'ema', field: null }, [x], e, 'warmup', [p]);
      return this.node({ op: 'bin', o: '-' }, [ema(fD), ema(sD)], e, 'propagate');
    }

    // awesome (Awesome Oscillator) : sma(hl2, 5) − sma(hl2, 34) — périodes FIXES, sourceless (hl2). f64 PUR.
    if (name === 'awesome') {
      if (args.length !== 0) return this.unsup(e, 'awesome ne prend aucun argument (lit hl2)');
      return this.awesomeNode(e); // helper partagé (awesome + accelerator)
    }

    // balanceOfPower : (close − open) / (high − low), garde (high−low) < 1e-9 → 0 (natif). Sourceless, osc(-1,1).
    if (name === 'balanceOfPower') {
      if (args.length !== 0) return this.unsup(e, 'balanceOfPower ne prend aucun argument');
      const range = this.node({ op: 'bin', o: '-' }, [this.srcNode('high', e), this.srcNode('low', e)], e, 'propagate');
      const body = this.node({ op: 'bin', o: '/' }, [this.node({ op: 'bin', o: '-' }, [this.srcNode('close', e), this.srcNode('open', e)], e, 'propagate'), range], e, 'propagate');
      const guard = this.node({ op: 'cmp', o: '<' }, [range, this.cst(1e-9, e)], e, 'propagate'); // (high−low) < 1e-9
      return this.node({ op: 'select' }, [guard, this.cst(0, e), body], e, 'propagate'); // garde ? 0 : (close−open)/(high−low)
    }

    // williamsR(n?) : −100·(hh − close)/(hh − ll), garde (hh−ll) < 1e-9 → −50 (natif). SOURCELESS (high/low/close),
    // hh=highest(high,n) / ll=lowest(low,n) (kernels, supportent input). osc(-100,0). CSE partage hh et le range.
    // Défaut n=14 (natif ; honore le `opt:true` du sig, comme atr). ⚠ hh/ll = fenêtre PLEINE (comme wma/cci) :
    // un TROU dans high/low rend na pendant `period` barres (tant que le trou est dans la fenêtre) — le natif
    // (rollingMax/min NaN-ignorant) reste FINI (ignore le NaN, jamais na sur ce trou). Divergence flux↔natif
    // HÉRITÉE de highest/lowest (choix flux cohérent, PAS f32), testée + documentée (interp≡wasm intact).
    if (name === 'williamsR') {
      if (args.length > 1) return this.unsup(e, 'williamsR attend (période?) — lit high/low/close');
      const nD = args.length === 1 ? this.expr(args[0].value, env) : this.cst(14, e); // défaut ATR-like
      if (nD === null) return null;
      const nv = this.nodes[nD];
      if (nv.o.op !== 'const' && nv.o.op !== 'input') return this.unsup(args[0], 'période de williamsR ni const ni input dans la tranche');
      if (nv.o.op === 'const' && (!Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax)) {
        this.err('ErrArg', args[0], `longueur de williamsR : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv.o.v}`);
        return null;
      }
      const hh = this.node({ op: 'kernel', id: 'highest', field: null }, [this.srcNode('high', e)], e, 'warmup', [nD]);
      const ll = this.node({ op: 'kernel', id: 'lowest', field: null }, [this.srcNode('low', e)], e, 'warmup', [nD]);
      const range = this.node({ op: 'bin', o: '-' }, [hh, ll], e, 'propagate');
      const num = this.node({ op: 'bin', o: '-' }, [hh, this.srcNode('close', e)], e, 'propagate');
      const body = this.node({ op: 'bin', o: '*' }, [this.node({ op: 'bin', o: '/' }, [num, range], e, 'propagate'), this.cst(-100, e)], e, 'propagate');
      const guard = this.node({ op: 'cmp', o: '<' }, [range, this.cst(1e-9, e)], e, 'propagate');
      return this.node({ op: 'select' }, [guard, this.cst(-50, e), body], e, 'propagate'); // (hh−ll)<1e-9 ? −50 : (hh−close)/(hh−ll)·−100
    }

    // dpo (Detrended Price Oscillator) : x[½n+1] − sma(x, n) en f64 PUR. Décalage ½n+1 dérivé de n ⇒ période
    // CONST v1 (x[shift] = delay à indice const). LEVEL. na avant sma (period−1) ET avant le delay (shift).
    if (name === 'dpo') {
      if (args.length !== 2) return this.unsup(e, 'dpo attend (série, période)');
      const x = this.expr(args[0].value, env);
      const nD = this.expr(args[1].value, env);
      if (x === null || nD === null) return null;
      const nv = this.nodes[nD];
      if (nv.o.op !== 'const' || !Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax) {
        this.err('ErrArg', args[1], `période de dpo : entier CONST 0 < n ≤ ${this.nMax} exigé (v1 : décalage ½n+1 = delay à indice const) — reçu ${nv.o.op === 'const' ? nv.o.v : nv.o.op}`);
        return null;
      }
      const shift = Math.floor(nv.o.v / 2) + 1;
      const lagged = this.node({ op: 'delay', n: shift }, [x], e, 'warmup'); // x[½n+1]
      const smaN = this.node({ op: 'kernel', id: 'sma', field: null }, [x], e, 'warmup', [nD]);
      return this.node({ op: 'bin', o: '-' }, [lagged, smaN], e, 'propagate'); // x[½n+1] − sma(x,n)
    }

    // trix(x, n) : taux de variation (·100) de la TRIPLE ema, garde |e3[1]| < 1e-9 → na (natif : continue).
    // e3 = ema(ema(ema(x,n),n),n) ; e3[1] = delay 1 (const). Période const|input (emas la supportent). OSC_FULL.
    if (name === 'trix') {
      if (args.length !== 2) return this.unsup(e, 'trix attend (série, période)');
      const x = this.expr(args[0].value, env);
      const nD = this.expr(args[1].value, env);
      if (x === null || nD === null) return null;
      const nv = this.nodes[nD];
      if (nv.o.op !== 'const' && nv.o.op !== 'input') return this.unsup(args[1], 'période de trix ni const ni input dans la tranche');
      if (nv.o.op === 'const' && (!Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax)) {
        this.err('ErrArg', args[1], `longueur de trix : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv.o.v}`);
        return null;
      }
      const ema = (src: number): number => this.node({ op: 'kernel', id: 'ema', field: null }, [src], e, 'warmup', [nD]);
      const e3 = ema(ema(ema(x)));
      const prev = this.node({ op: 'delay', n: 1 }, [e3], e, 'warmup'); // e3[1]
      const rate = this.node({ op: 'bin', o: '*' }, [this.node({ op: 'bin', o: '/' }, [this.node({ op: 'bin', o: '-' }, [e3, prev], e, 'propagate'), prev], e, 'propagate'), this.cst(100, e)], e, 'propagate');
      const guard = this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'math', fn: 'abs' }, [prev], e, 'propagate'), this.cst(1e-9, e)], e, 'propagate'); // |e3[1]| < 1e-9
      return this.node({ op: 'select' }, [guard, this.cst(NaN, e), rate], e, 'propagate'); // garde → na (natif) ; sinon (e3−e3[1])/e3[1]·100
    }

    // vwma(x, n) : Σ(x·volume, n) / Σ(volume, n) — pondération volume ; garde Σvol < 1e-6 → x (natif). PRICE.
    // Période const|input (kernel sum). Sourceless en volume (lu implicitement, comme atr lit high/low/close).
    if (name === 'vwma') {
      if (args.length !== 2) return this.unsup(e, 'vwma attend (série, période)');
      const x = this.expr(args[0].value, env);
      const nD = this.expr(args[1].value, env);
      if (x === null || nD === null) return null;
      const nv = this.nodes[nD];
      if (nv.o.op !== 'const' && nv.o.op !== 'input') return this.unsup(args[1], 'période de vwma ni const ni input dans la tranche');
      if (nv.o.op === 'const' && (!Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax)) {
        this.err('ErrArg', args[1], `longueur de vwma : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv.o.v}`);
        return null;
      }
      const vol = this.srcNode('volume', e);
      const sum = (src: number): number => this.node({ op: 'kernel', id: 'sum', field: null }, [src], e, 'warmup', [nD]);
      const sumV = sum(vol);
      const body = this.node({ op: 'bin', o: '/' }, [sum(this.node({ op: 'bin', o: '*' }, [x, vol], e, 'propagate')), sumV], e, 'propagate'); // Σ(x·vol)/Σvol
      const guard = this.node({ op: 'cmp', o: '<' }, [sumV, this.cst(1e-6, e)], e, 'propagate'); // Σvol < 1e-6
      return this.node({ op: 'select' }, [guard, x, body], e, 'propagate'); // Σvol<1e-6 ? x : Σ(x·vol)/Σvol
    }

    // ── catalogue D : 15 compositions mono-sortie (réutilisent kernels/sources/helpers rocNode/awesomeNode) ──

    // lsma(x,n) : régression endpoint = 3·wma(x,n) − 2·sma(x,n) (identité algébrique prouvée ; ≡ natif à
    // l'ordre f64 près — wma/sma sont des primitives, donc PAS un kernel de régression). Période const|input, ≥ 2
    // (natif : n<2 → all-NaN ; la régression exige ≥2 points ; n=1 donnerait 3·x−2·x = x, ≠ natif).
    if (name === 'lsma') {
      if (args.length !== 2) return this.unsup(e, 'lsma attend (série, période)');
      const x = this.expr(args[0].value, env), raw = this.expr(args[1].value, env);
      if (x === null || raw === null) return null;
      const nD = this.periodArg(raw, args[1], 'lsma', false, 2); if (nD === null) return null;
      const wma = this.node({ op: 'kernel', id: 'wma', field: null }, [x], e, 'warmup', [nD]);
      const sma = this.node({ op: 'kernel', id: 'sma', field: null }, [x], e, 'warmup', [nD]);
      const mul = (kk: number, s: number): number => this.node({ op: 'bin', o: '*' }, [this.cst(kk, e), s], e, 'propagate');
      const body = this.node({ op: 'bin', o: '-' }, [mul(3, wma), mul(2, sma)], e, 'propagate'); // 3·wma − 2·sma
      return this.minPeriodBody(body, nD, 2, e); // input runtime n<2 → na (≡ natif ; ≠ 3x−2x=x qui plotterait le prix)
    }

    // cmo(x,n) : Chande Momentum = 100·(ΣUp − ΣDown)/(ΣUp + ΣDown), garde total<1e-15 → 0 (natif). Up/Down
    // par SELECT (propage na sur trou = natif `bad`→na, ≠ max qui absorberait). Δ=change(x,1). osc(-100,100).
    if (name === 'cmo') {
      if (args.length !== 2) return this.unsup(e, 'cmo attend (série, période)');
      const x = this.expr(args[0].value, env), raw = this.expr(args[1].value, env);
      if (x === null || raw === null) return null;
      const nD = this.periodArg(raw, args[1], 'cmo'); if (nD === null) return null;
      const bin = (o: '+' | '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const d = this.node({ op: 'kernel', id: 'change', field: null }, [x], e, 'warmup', [this.cst(1, e)]); // Δ = x − x[1]
      const up = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '>' }, [d, this.cst(0, e)], e, 'propagate'), d, this.cst(0, e)], e, 'propagate');
      const dn = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '<' }, [d, this.cst(0, e)], e, 'propagate'), this.node({ op: 'bin', o: '*' }, [this.cst(-1, e), d], e, 'propagate'), this.cst(0, e)], e, 'propagate');
      const sum = (s: number): number => this.node({ op: 'kernel', id: 'sum', field: null }, [s], e, 'warmup', [nD]);
      const su = sum(up), sd = sum(dn), total = bin('+', su, sd);
      const guard = this.node({ op: 'cmp', o: '<' }, [total, this.cst(1e-15, e)], e, 'propagate');
      return this.node({ op: 'select' }, [guard, this.cst(0, e), bin('*', bin('/', bin('-', su, sd), total), this.cst(100, e))], e, 'propagate');
    }

    // tsi(x,long,short) : True Strength Index = 100·EMA(EMA(Δ,long),short)/EMA(EMA(|Δ|,long),short), Δ=change(x,1),
    // garde |dénom|<1e-9 → na (natif skip). Périodes const|input (emas). OSC_FULL(-100,100).
    if (name === 'tsi') {
      if (args.length !== 3) return this.unsup(e, 'tsi attend (série, longue, courte)');
      const x = this.expr(args[0].value, env), rl = this.expr(args[1].value, env), rs = this.expr(args[2].value, env);
      if (x === null || rl === null || rs === null) return null;
      const lD = this.periodArg(rl, args[1], 'tsi'); if (lD === null) return null;
      const sD = this.periodArg(rs, args[2], 'tsi'); if (sD === null) return null;
      return this.tsiNode(x, lD, sD, e);
    }

    // volumeOscillator(fast,slow) : 100·(sma(V,fast) − sma(V,slow))/sma(V,slow), garde |sma_slow|<1e-9 → na.
    // SOURCELESS (volume). Périodes const|input. OSC_FULL.
    if (name === 'volumeOscillator') {
      if (args.length !== 2) return this.unsup(e, 'volumeOscillator attend (rapide, lente)');
      const rf = this.expr(args[0].value, env), rs = this.expr(args[1].value, env);
      if (rf === null || rs === null) return null;
      const fD = this.periodArg(rf, args[0], 'volumeOscillator'); if (fD === null) return null;
      const sD = this.periodArg(rs, args[1], 'volumeOscillator'); if (sD === null) return null;
      const vol = this.srcNode('volume', e);
      const sma = (p: number): number => this.node({ op: 'kernel', id: 'sma', field: null }, [vol], e, 'warmup', [p]);
      const slow = sma(sD);
      const guard = this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'math', fn: 'abs' }, [slow], e, 'propagate'), this.cst(1e-9, e)], e, 'propagate');
      return this.node({ op: 'select' }, [guard, this.cst(NaN, e), this.node({ op: 'bin', o: '*' }, [this.node({ op: 'bin', o: '/' }, [this.node({ op: 'bin', o: '-' }, [sma(fD), slow], e, 'propagate'), slow], e, 'propagate'), this.cst(100, e)], e, 'propagate')], e, 'propagate');
    }

    // eldersForceIndex(x,n) : ema(Δx · volume, n), Δx=change(x,1). SOURCELESS en volume. Période const|input. PV.
    if (name === 'eldersForceIndex') {
      if (args.length !== 2) return this.unsup(e, 'eldersForceIndex attend (série, période)');
      const x = this.expr(args[0].value, env), raw = this.expr(args[1].value, env);
      if (x === null || raw === null) return null;
      const nD = this.periodArg(raw, args[1], 'eldersForceIndex'); if (nD === null) return null;
      const d = this.node({ op: 'kernel', id: 'change', field: null }, [x], e, 'warmup', [this.cst(1, e)]);
      const force = this.node({ op: 'bin', o: '*' }, [d, this.srcNode('volume', e)], e, 'propagate');
      return this.node({ op: 'kernel', id: 'ema', field: null }, [force], e, 'warmup', [nD]);
    }

    // coppock(x, longue, courte, wma) : wma(roc(x,longue) + roc(x,courte), wma). roc = période CONST (delay).
    if (name === 'coppock') {
      if (args.length !== 4) return this.unsup(e, 'coppock attend (série, longue, courte, wma)');
      const x = this.expr(args[0].value, env), rl = this.expr(args[1].value, env), rsh = this.expr(args[2].value, env), rw = this.expr(args[3].value, env);
      if (x === null || rl === null || rsh === null || rw === null) return null;
      const lD = this.periodArg(rl, args[1], 'coppock', true); if (lD === null) return null;
      const shD = this.periodArg(rsh, args[2], 'coppock', true); if (shD === null) return null;
      const wD = this.periodArg(rw, args[3], 'coppock'); if (wD === null) return null;
      const cval = (nd: number): number => (this.nodes[nd].o as { op: 'const'; v: number }).v; // périodes roc = const (validées)
      const sumRoc = this.node({ op: 'bin', o: '+' }, [this.rocNode(x, cval(lD), e), this.rocNode(x, cval(shD), e)], e, 'propagate');
      return this.node({ op: 'kernel', id: 'wma', field: null }, [sumRoc], e, 'warmup', [wD]);
    }

    // accelerator (Accelerator Oscillator) : ao − sma(ao, 5), ao = Awesome (helper partagé). Sourceless. LEVEL.
    if (name === 'accelerator') {
      if (args.length !== 0) return this.unsup(e, 'accelerator ne prend aucun argument (lit hl2)');
      const ao = this.awesomeNode(e);
      return this.node({ op: 'bin', o: '-' }, [ao, this.node({ op: 'kernel', id: 'sma', field: null }, [ao], e, 'warmup', [this.cst(5, e)])], e, 'propagate');
    }

    // bbw (Bollinger Band Width) : 100·(upper − lower)/middle, garde |middle|<1e-6 → na (natif). RATIO.
    // bbPctB (%B) : (x − lower)/(upper − lower), garde |range|<1e-6 → 0.5 (natif). osc(0,1). Tous deux via
    // bollinger(x, n, mult=2 par défaut) + proj des champs (mécanisme kernel-record existant).
    if (name === 'bbw' || name === 'bbPctB') {
      if (args.length < 1 || args.length > 3) return this.unsup(e, `${name} attend (série, période?, mult?)`);
      const x = this.expr(args[0].value, env);
      if (x === null) return null;
      let nD: number;
      if (args.length === 1) nD = this.cst(PERIOD_DEFAULTS[name] as number, e); // D17 : défaut bollinger (registry)
      else {
        const raw = this.expr(args[1].value, env);
        if (raw === null) return null;
        const p = this.periodArg(raw, args[1], name); if (p === null) return null;
        nD = p;
      }
      let multD = this.cst(2, e);
      if (args.length === 3) {
        const m = this.expr(args[2].value, env); if (m === null) return null;
        if (this.nodes[m].o.op !== 'const' && this.nodes[m].o.op !== 'input') return this.unsup(args[2], `mult de ${name} ni const ni input dans la tranche`);
        multD = m;
      }
      const bb = this.node({ op: 'kernel', id: 'bollinger', field: null }, [x], e, 'warmup', [nD, multD]);
      const proj = (f: string): number => this.node({ op: 'proj', field: f }, [bb], e, 'propagate');
      const bin = (o: '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const lower = proj('lower'), upper = proj('upper');
      if (name === 'bbw') {
        const middle = proj('middle');
        const guard = this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'math', fn: 'abs' }, [middle], e, 'propagate'), this.cst(1e-6, e)], e, 'propagate');
        return this.node({ op: 'select' }, [guard, this.cst(NaN, e), bin('*', bin('/', bin('-', upper, lower), middle), this.cst(100, e))], e, 'propagate');
      }
      const range = bin('-', upper, lower);
      const guard = this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'math', fn: 'abs' }, [range], e, 'propagate'), this.cst(1e-6, e)], e, 'propagate');
      return this.node({ op: 'select' }, [guard, this.cst(0.5, e), bin('/', bin('-', x, lower), range)], e, 'propagate');
    }

    // cmf (Chaikin Money Flow) : Σ(clv·V, n)/Σ(V, n), clv=((C−L)−(H−C))/(H−L) garde H−L<1e-9→0, garde ΣV<1e-15→0.
    // SOURCELESS (high/low/close/volume). Période const|input. osc(-1,1).
    if (name === 'cmf') {
      if (args.length !== 1) return this.unsup(e, 'cmf attend (période) — lit high/low/close/volume');
      const raw = this.expr(args[0].value, env); if (raw === null) return null;
      const nD = this.periodArg(raw, args[0], 'cmf'); if (nD === null) return null;
      const H = this.srcNode('high', e), L = this.srcNode('low', e), C = this.srcNode('close', e), V = this.srcNode('volume', e);
      const bin = (o: '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const range = bin('-', H, L);
      const clv = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '<' }, [range, this.cst(1e-9, e)], e, 'propagate'), this.cst(0, e), bin('/', bin('-', bin('-', C, L), bin('-', H, C)), range)], e, 'propagate');
      const sum = (s: number): number => this.node({ op: 'kernel', id: 'sum', field: null }, [s], e, 'warmup', [nD]);
      const volSum = sum(V);
      const guard = this.node({ op: 'cmp', o: '<' }, [volSum, this.cst(1e-15, e)], e, 'propagate');
      return this.node({ op: 'select' }, [guard, this.cst(0, e), bin('/', sum(bin('*', clv, V)), volSum)], e, 'propagate');
    }

    // massIndex(ema, somme) : Σ( ema(H−L, ema) / ema(ema(H−L, ema), ema), somme ), garde |dénom|<1e-9 → na.
    // SOURCELESS (high−low). 2 périodes const|input. Sortie = somme BRUTE (kernel `sum`, pas une moyenne). NUM.
    if (name === 'massIndex') {
      if (args.length !== 2) return this.unsup(e, 'massIndex attend (période ema, période somme)');
      const re = this.expr(args[0].value, env), rsu = this.expr(args[1].value, env);
      if (re === null || rsu === null) return null;
      const eD = this.periodArg(re, args[0], 'massIndex'); if (eD === null) return null;
      const suD = this.periodArg(rsu, args[1], 'massIndex'); if (suD === null) return null;
      const range = this.node({ op: 'bin', o: '-' }, [this.srcNode('high', e), this.srcNode('low', e)], e, 'propagate');
      const ema = (src: number): number => this.node({ op: 'kernel', id: 'ema', field: null }, [src], e, 'warmup', [eD]);
      const e1 = ema(range), e2 = ema(e1);
      const guard = this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'math', fn: 'abs' }, [e2], e, 'propagate'), this.cst(1e-9, e)], e, 'propagate');
      const ratio = this.node({ op: 'select' }, [guard, this.cst(NaN, e), this.node({ op: 'bin', o: '/' }, [e1, e2], e, 'propagate')], e, 'propagate');
      return this.node({ op: 'kernel', id: 'sum', field: null }, [ratio], e, 'warmup', [suD]);
    }

    // obv (On-Balance Volume) : cum( sign(Δclose) · volume ), Δ=change(close,1). sign par SELECT imbriqué
    // (±1/0). SOURCELESS. cum conserve le carry sur trou (≡ natif). VOLUME.
    if (name === 'obv') {
      if (args.length !== 0) return this.unsup(e, 'obv ne prend aucun argument');
      const d = this.node({ op: 'kernel', id: 'change', field: null }, [this.srcNode('close', e)], e, 'warmup', [this.cst(1, e)]);
      const sign = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '>' }, [d, this.cst(0, e)], e, 'propagate'), this.cst(1, e),
        this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '<' }, [d, this.cst(0, e)], e, 'propagate'), this.cst(-1, e), this.cst(0, e)], e, 'propagate')], e, 'propagate');
      return this.node({ op: 'kernel', id: 'cum', field: null }, [this.node({ op: 'bin', o: '*' }, [sign, this.srcNode('volume', e)], e, 'propagate')], e, 'warmup');
    }

    // ad (Accumulation/Distribution) : cum( clv · volume ), clv=((C−L)−(H−C))/(H−L) garde H−L<1e-9→0.
    // SOURCELESS. La barre 0 EST incluse (clv fini dès b0). VOLUME. (helper adNode, partagé avec chaikinOscillator)
    if (name === 'ad') {
      if (args.length !== 0) return this.unsup(e, 'ad ne prend aucun argument');
      return this.adNode(e);
    }

    // pvt (Price Volume Trend) : cum( (Δclose/close[1]) · volume ), garde |close[1]|<1e-9 → pct 0. SOURCELESS. VOLUME.
    if (name === 'pvt') {
      if (args.length !== 0) return this.unsup(e, 'pvt ne prend aucun argument');
      const C = this.srcNode('close', e);
      const Cy = this.node({ op: 'delay', n: 1 }, [C], e, 'warmup');
      const d = this.node({ op: 'kernel', id: 'change', field: null }, [C], e, 'warmup', [this.cst(1, e)]);
      const bin = (o: '/' | '*', a: number, b: number): number => this.node({ op: 'bin', o }, [a, b], e, 'propagate');
      const pct = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'math', fn: 'abs' }, [Cy], e, 'propagate'), this.cst(1e-9, e)], e, 'propagate'), this.cst(0, e), bin('/', d, Cy)], e, 'propagate');
      return this.node({ op: 'kernel', id: 'cum', field: null }, [bin('*', pct, this.srcNode('volume', e))], e, 'warmup');
    }

    // netVolume : volume signé PAR BARRE (PAS cumulatif) — close>close[1] ? +V : close<close[1] ? −V : 0. Le natif
    // init `out` à 0 (loop i=1) et son ternaire tombe sur 0 quand une comparaison est NaN (barre 0 ET close trou) ⇒
    // on enveloppe dans nz(…, 0) : condition-na (close[0] ou close[−1] non-fini) → 0, ≡ natif sur les cas RÉELS
    // (barre 0, trou pleine-barre où close+volume sont na ensemble). SEUL écart au natif : close fini montant/
    // descendant + volume na SEUL (trou partiel improbable — données réelles nullent tous les champs ensemble) :
    // natif propage V=NaN, nz→0. Lettre-exact exigerait un op isFinite(close) (absent des ops flux) — non porté.
    // SOURCELESS. VOLUME.
    if (name === 'netVolume') {
      if (args.length !== 0) return this.unsup(e, 'netVolume ne prend aucun argument');
      const C = this.srcNode('close', e), V = this.srcNode('volume', e);
      const Cy = this.node({ op: 'delay', n: 1 }, [C], e, 'warmup');
      const negV = this.node({ op: 'bin', o: '*' }, [this.cst(-1, e), V], e, 'propagate');
      const per = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '>' }, [C, Cy], e, 'propagate'), V,
        this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '<' }, [C, Cy], e, 'propagate'), negV, this.cst(0, e)], e, 'propagate')], e, 'propagate');
      return this.node({ op: 'nz' }, [per, this.cst(0, e)], e, 'absorb'); // condition-na (bar0 / close trou) → 0 (≡ natif sur cas réels)
    }

    // ── catalogue E : 7 compositions COMPO (volatilité/oscillateur/statistique/volume) ──

    // chaikinVolatility(n) : roc(ema(H−L, n), n) — variation % de l'EMA du range sur n barres. n = période EMA ET
    // roc ⇒ CONST-only (roc = delay à indice const). SOURCELESS (high/low). OSC_FULL. roc garde |lag|<1e-6 → 0.
    if (name === 'chaikinVolatility') {
      if (args.length !== 1) return this.unsup(e, 'chaikinVolatility attend (période) — lit high/low');
      const raw = this.expr(args[0].value, env); if (raw === null) return null;
      const nD = this.periodArg(raw, args[0], 'chaikinVolatility', true); if (nD === null) return null; // const-only (roc)
      const hl = this.node({ op: 'bin', o: '-' }, [this.srcNode('high', e), this.srcNode('low', e)], e, 'propagate');
      const emaHl = this.node({ op: 'kernel', id: 'ema', field: null }, [hl], e, 'warmup', [nD]);
      return this.rocNode(emaHl, this.constOf(nD)!, e); // roc période = n (const validé)
    }

    // historicalVolatility(x, n) : stdev-ÉCHANTILLON(logret, n) · √252, logret = ln(x/x[1]) (SEULEMENT si x>0 ET
    // x[1]>0, sinon na = natif). flux stdev = POPULATION ⇒ ·√(n/(n−1)) → échantillon (ddof=1) ; combine √(252n/(n−1)).
    // n≥2 (natif n<2 → all-NaN). SÉRIES + période const|input. RATIO.
    if (name === 'historicalVolatility') {
      if (args.length !== 2) return this.unsup(e, 'historicalVolatility attend (série, période)');
      const x = this.expr(args[0].value, env), raw = this.expr(args[1].value, env);
      if (x === null || raw === null) return null;
      const nD = this.periodArg(raw, args[1], 'historicalVolatility', false, 2); if (nD === null) return null;
      const bin = (o: '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const xPrev = this.node({ op: 'delay', n: 1 }, [x], e, 'warmup');
      const pos = (v: number): number => this.node({ op: 'cmp', o: '>' }, [v, this.cst(0, e)], e, 'propagate');
      // ratio = x/x[1] SEULEMENT si x>0 ET x[1]>0 (select imbriqué propage na sinon = natif)
      const ratio = this.node({ op: 'select' }, [pos(x), this.node({ op: 'select' }, [pos(xPrev), bin('/', x, xPrev), this.cst(NaN, e)], e, 'propagate'), this.cst(NaN, e)], e, 'propagate');
      const logret = this.node({ op: 'math', fn: 'log' }, [ratio], e, 'propagate');
      const sd = this.node({ op: 'kernel', id: 'stdev', field: null }, [logret], e, 'warmup', [nD]);
      const pc = this.constOf(nD);
      // ·√(252·n/(n−1)) : scalaire foldé si n const, sinon dérivé de nD (broadcast). n=1 (input) → dénom 0 = Inf,
      // mais minPeriodBody sélectionne la branche na AVANT ⇒ l'Inf de la branche morte est jeté.
      const factor = pc !== null
        ? this.cst(Math.sqrt((252 * pc) / (pc - 1)), e)
        : this.node({ op: 'math', fn: 'sqrt' }, [bin('/', bin('*', this.cst(252, e), nD), bin('-', nD, this.cst(1, e)))], e, 'propagate');
      return this.minPeriodBody(bin('*', sd, factor), nD, 2, e);
    }

    // choppiness(n) : 100·ln(Σ(TR,n) / (highest(H,n) − lowest(L,n))) / ln(n). Gardes : range<1e-6 → na, ΣTR<1e-6 →
    // na, ln(n)<1e-6 (n=1) → na (natif : lp<1e-6 → all-NaN). SOURCELESS. INHÉRITE la divergence williamsR :
    // highest/lowest sont FULL-WINDOW (na `n` barres après un trou high/low), le natif rollingMax/min est
    // NaN-IGNORANT (recouvre tout de suite) ⇒ choppiness DIVERGE du natif sur high/low troués (documenté+testé,
    // PAS corrigé = chantier kernel NaN-ignorant). osc(0,100). Période const|input.
    if (name === 'choppiness') {
      if (args.length !== 1) return this.unsup(e, 'choppiness attend (période) — lit high/low/close');
      const raw = this.expr(args[0].value, env); if (raw === null) return null;
      const nD = this.periodArg(raw, args[0], 'choppiness'); if (nD === null) return null;
      const bin = (o: '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const trSum = this.node({ op: 'kernel', id: 'sum', field: null }, [this.trueRangeNode(e)], e, 'warmup', [nD]);
      const hh = this.node({ op: 'kernel', id: 'highest', field: null }, [this.srcNode('high', e)], e, 'warmup', [nD]);
      const ll = this.node({ op: 'kernel', id: 'lowest', field: null }, [this.srcNode('low', e)], e, 'warmup', [nD]);
      const range = bin('-', hh, ll);
      const lnN = this.node({ op: 'math', fn: 'log' }, [nD], e, 'propagate'); // ln(n) — transcendantal JAMAIS foldé au lowering (det-math étape 3) ; nD const|input se broadcaste
      const lnRatio = this.node({ op: 'math', fn: 'log' }, [bin('/', trSum, range)], e, 'propagate');
      const body = bin('/', bin('*', this.cst(100, e), lnRatio), lnN); // 100·ln(ΣTR/range)/ln(n)
      const lt = (v: number, c: number): number => this.node({ op: 'cmp', o: '<' }, [v, this.cst(c, e)], e, 'propagate');
      const na = this.cst(NaN, e);
      // gardes (natif) : lp<1e-6 → all-NaN ; range<1e-6 OU ΣTR<1e-6 → na. Nid de select propage na.
      return this.node({ op: 'select' }, [lt(lnN, 1e-6), na,
        this.node({ op: 'select' }, [lt(range, 1e-6), na,
          this.node({ op: 'select' }, [lt(trSum, 1e-6), na, body], e, 'propagate')], e, 'propagate')], e, 'propagate');
    }

    // ultimateOscillator(p1,p2,p3) : BP = C − min(L, C[1]) ; TR = trueRange ; av_i = Σ(BP,pi)/Σ(TR,pi) (ΣTR<1e-15 →
    // 0.5) ; out = ((4·av1 + 2·av2 + av3)/7)·100. SOURCELESS (H/L/C). 3 périodes const|input. osc(0,100). Le natif
    // EXCLUT bar0 (boucle i=1) ⇒ BP[0]/TR[0] doivent être na (sinon min/TR absorbent le na de C[1] → bp[0]/tr[0]
    // FINIS, et Σ sort une barre TROP TÔT à i=pi−1). On masque par C[1]·0 (na@bar0 via na·0, 0 sinon ; O0≡O3 protège).
    // DIVERGENCE gap (documentée+testée, flux PLUS robuste) : le natif somme en INCRÉMENTAL sans skip-NaN ⇒ un
    // trou EMPOISONNE b/t à vie (na pour TOUTES les barres suivantes) ; le kernel `sum` full-window RECOUVRE (na
    // seulement `pi` barres). Impossible d'empoisonner en flux (pas de somme-poison ; ce serait pire) — flux
    // recouvre CORRECTEMENT (Σ des barres propres), forward-compatible avec un futur fix natif.
    if (name === 'ultimateOscillator') {
      if (args.length !== 3) return this.unsup(e, 'ultimateOscillator attend (p1, p2, p3)');
      const r1 = this.expr(args[0].value, env), r2 = this.expr(args[1].value, env), r3 = this.expr(args[2].value, env);
      if (r1 === null || r2 === null || r3 === null) return null;
      const p1 = this.periodArg(r1, args[0], 'ultimateOscillator'); if (p1 === null) return null;
      const p2 = this.periodArg(r2, args[1], 'ultimateOscillator'); if (p2 === null) return null;
      const p3 = this.periodArg(r3, args[2], 'ultimateOscillator'); if (p3 === null) return null;
      const C = this.srcNode('close', e);
      const Cprev = this.node({ op: 'delay', n: 1 }, [C], e, 'warmup');
      const bin = (o: '-' | '/' | '*' | '+', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const m0 = bin('*', Cprev, this.cst(0, e)); // na@bar0 (C[1] na → na·0), 0 aux barres i≥1 ⇒ exclut bar0 comme le natif
      const tl = this.node({ op: 'math', fn: 'min' }, [this.srcNode('low', e), Cprev], e, 'absorb'); // fmin absorbe na (i≥1 : min normal)
      const bp = bin('+', bin('-', C, tl), m0); // C − min(L, C[1]), na@bar0
      const tr = bin('+', this.trueRangeNode(e), m0); // trueRange, na@bar0 (le tr[0]=H−L du helper est exclu ici)
      const av = (pi: number): number => {
        const sbp = this.node({ op: 'kernel', id: 'sum', field: null }, [bp], e, 'warmup', [pi]);
        const str = this.node({ op: 'kernel', id: 'sum', field: null }, [tr], e, 'warmup', [pi]);
        const guard = this.node({ op: 'cmp', o: '<' }, [str, this.cst(1e-15, e)], e, 'propagate');
        return this.node({ op: 'select' }, [guard, this.cst(0.5, e), bin('/', sbp, str)], e, 'propagate'); // ΣTR<1e-15 ? 0.5 : ΣBP/ΣTR
      };
      const wsum = bin('+', bin('+', bin('*', this.cst(4, e), av(p1)), bin('*', this.cst(2, e), av(p2))), av(p3));
      return bin('*', bin('/', wsum, this.cst(7, e)), this.cst(100, e)); // ((4av1+2av2+av3)/7)·100
    }

    // correl(x, y, n) [= correlationCoefficient natif] : Pearson glissant. num = n·Σxy − Σx·Σy ; den =
    // √((n·Σx²−(Σx)²)(n·Σy²−(Σy)²)) ; den<1e-15 → 0. n≥2 (natif n<2 → all-NaN). 2 SÉRIES + période const|input.
    // n comme VALEUR = le nœud période (const/input se broadcastent). osc(-1,1). corr(s, s) = 1.
    if (name === 'correl') {
      if (args.length !== 3) return this.unsup(e, 'correl attend (série x, série y, période)');
      const x = this.expr(args[0].value, env), y = this.expr(args[1].value, env), raw = this.expr(args[2].value, env);
      if (x === null || y === null || raw === null) return null;
      const nD = this.periodArg(raw, args[2], 'correl', false, 2); if (nD === null) return null;
      const bin = (o: '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const sum = (s: number): number => this.node({ op: 'kernel', id: 'sum', field: null }, [s], e, 'warmup', [nD]);
      const sx = sum(x), sy = sum(y), sxy = sum(bin('*', x, y)), sxx = sum(bin('*', x, x)), syy = sum(bin('*', y, y));
      const num = bin('-', bin('*', nD, sxy), bin('*', sx, sy)); // n·Σxy − Σx·Σy
      const den = this.node({ op: 'math', fn: 'sqrt' }, [bin('*', bin('-', bin('*', nD, sxx), bin('*', sx, sx)), bin('-', bin('*', nD, syy), bin('*', sy, sy)))], e, 'propagate');
      const guard = this.node({ op: 'cmp', o: '<' }, [den, this.cst(1e-15, e)], e, 'propagate');
      const body = this.node({ op: 'select' }, [guard, this.cst(0, e), bin('/', num, den)], e, 'propagate'); // den<1e-15 ? 0 : num/den
      return this.minPeriodBody(body, nD, 2, e);
    }

    // vwap() : Σ(hlc3·V) / Σ(V), cumulatif sans reset. Garde ΣV<1e-15 → na. SOURCELESS (H/L/C/V). Le natif n'accumule
    // (tpv ET vol) QUE si tp ET V finis ⇒ V est MASQUÉ par hlc3 (V + hlc3·0 : na si hlc3 OU V na, ≡ tpv) pour que
    // les 2 cum partagent le masque (lettre-exact sur trou partiel ; O0≡O3 protège le masque : pas de règle x·0→0).
    if (name === 'vwap') {
      if (args.length !== 0) return this.unsup(e, 'vwap ne prend aucun argument (cumulatif ; lit high/low/close/volume)');
      const hlc3 = this.srcNode('hlc3', e), V = this.srcNode('volume', e);
      const bin = (o: '/' | '*' | '+', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const cumTpv = this.node({ op: 'kernel', id: 'cum', field: null }, [bin('*', hlc3, V)], e, 'warmup'); // Σ(hlc3·V) — na si hlc3|V na
      const vMasked = bin('+', V, bin('*', hlc3, this.cst(0, e))); // V masqué par hlc3 : na si hlc3 na (≡ garde tp du natif)
      const cumVol = this.node({ op: 'kernel', id: 'cum', field: null }, [vMasked], e, 'warmup');
      const guard = this.node({ op: 'cmp', o: '<' }, [cumVol, this.cst(1e-15, e)], e, 'propagate');
      return this.node({ op: 'select' }, [guard, this.cst(NaN, e), bin('/', cumTpv, cumVol)], e, 'propagate'); // ΣV<1e-15 ? na : ΣTPV/ΣV
    }

    // lrSlope(x, n) [= linearRegressionSlope natif] : pente de la régression glissante = 6·(wma(x,n) − sma(x,n)) /
    // (n−1) — identité algébrique (≡ natif à l'ordre f64 près ; wma/sma primitives, PAS un kernel). n≥2 (natif
    // n<2 → all-NaN ; n−1 = dénom). SÉRIES + période const|input. SLOPE.
    if (name === 'lrSlope') {
      if (args.length !== 2) return this.unsup(e, 'lrSlope attend (série, période)');
      const x = this.expr(args[0].value, env), raw = this.expr(args[1].value, env);
      if (x === null || raw === null) return null;
      const nD = this.periodArg(raw, args[1], 'lrSlope', false, 2); if (nD === null) return null;
      const wma = this.node({ op: 'kernel', id: 'wma', field: null }, [x], e, 'warmup', [nD]);
      const sma = this.node({ op: 'kernel', id: 'sma', field: null }, [x], e, 'warmup', [nD]);
      const bin = (o: '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const pc = this.constOf(nD);
      const nm1 = pc !== null ? this.cst(pc - 1, e) : bin('-', nD, this.cst(1, e)); // n−1 (foldé si const)
      return this.minPeriodBody(bin('/', bin('*', this.cst(6, e), bin('-', wma, sma)), nm1), nD, 2, e); // 6·(wma−sma)/(n−1)
    }

    // ── catalogue F : indicateurs-RECORD comme COMPOSITIONS (mécanisme record-composition) ──

    // donchian(n) : { upper: highest(H,n), middle: (upper+lower)/2, lower: lowest(L,n) }. SOURCELESS (high/low).
    // Période const|input. INHÉRITE la divergence williamsR (highest/lowest full-window vs natif rollingMax/min
    // NaN-ignorant : na `n` barres après un trou high/low). bands = 3×PRICE.
    if (name === 'donchian') {
      if (args.length !== 1) return this.unsup(e, 'donchian attend (période) — lit high/low');
      const raw = this.expr(args[0].value, env); if (raw === null) return null;
      const nD = this.periodArg(raw, args[0], 'donchian'); if (nD === null) return null;
      const { upper, middle, lower } = this.donchianNodes(nD, e);
      return this.recordNode(['upper', 'middle', 'lower'], [upper, middle, lower], e);
    }

    // superTrend(période?, mult?) : { st, dir } — SOURCELESS (H/L/C), défauts 10/3 (mult FRACTIONNAIRE
    // K(NUM), ≡ keltner). COMPO : atr = smma(trueRange, période) ; up = hl2 − mult·atr (stop BAS —
    // noms natifs INVERSÉS) ; dn = hl2 + mult·atr. KERNEL 3-séries supertrend(up, dn, close) — E1 :
    // la machine à état (seed close>dn, ratchet max/min, flip) est le SEUL feedback ; le gate natif
    // (atr na OU h/l/c non-fini → carry) devient « une entrée non-finie → carry » (up/dn portent
    // atr∧h∧l, close direct — ≡ natif ; ±Inf = trou, classe flux documentée : le natif isNaN(atr)
    // laisserait passer un atr ±Inf et empoisonnerait).
    if (name === 'superTrend') {
      if (args.length > 2) return this.unsup(e, 'superTrend attend (période?, mult?) — lit high/low/close');
      let nD: number;
      if (args.length >= 1) {
        const raw = this.expr(args[0].value, env); if (raw === null) return null;
        const p = this.periodArg(raw, args[0], 'superTrend'); if (p === null) return null;
        nD = p;
      } else {
        nD = this.cst(10, e);
      }
      let multD = this.cst(3, e);
      if (args.length === 2) {
        const mv = this.expr(args[1].value, env); if (mv === null) return null;
        if (this.nodes[mv].o.op !== 'const' && this.nodes[mv].o.op !== 'input') return this.unsup(args[1], 'mult de superTrend ni const ni input dans la tranche');
        multD = mv;
      }
      const atr = this.node({ op: 'kernel', id: 'smma', field: null }, [this.trueRangeNode(e)], e, 'warmup', [nD]);
      const bin = (o: '+' | '-' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const hl2 = this.srcNode('hl2', e);
      const band = bin('*', multD, atr); // mult·atr (ordre natif : hl2 − mult*atr)
      const up = bin('-', hl2, band);
      const dn = bin('+', hl2, band);
      return this.node({ op: 'kernel', id: 'supertrend', field: null }, [up, dn, this.srcNode('close', e)], e, 'warmup', []);
    }

    // parabolicSar(start?, inc?, max?) : le SAR de Wilder — SOURCELESS (H/L), défauts 0.02/0.02/0.2.
    // KERNEL psar(high, low) 2-séries (E1) + 3 paramDeps SCALAIRES K(NUM) fractionnaires : l'AF
    // évolue DANS la machine à état (af = min(af+inc, max) sur nouvel extrême, af = start au flip)
    // — les scalaires entrent au KERNEL, pas à la compo. Le natif (trend.ts) n'expose que
    // (afStep, afMax) : start = inc = afStep ; la forme 3-params est le canon Wilder et les
    // défauts reproduisent le natif à l'octet (TOUJOURS émis en const ⇒ défaut ≡ explicite par
    // CSE). Gate : high OU low non-fini → carry, sortie na (classe flux ±Inf=trou ; le natif
    // SANS gate émet le SAR accéléré SUR le trou et ses fmin/fmax NaN-ignorants self-réparent —
    // divergence de classe documentée+testée, jamais « fixée »).
    if (name === 'parabolicSar') {
      if (args.length > 3) return this.unsup(e, 'parabolicSar attend (start?, inc?, max?) — lit high/low');
      const psDefaults = [0.02, 0.02, 0.2];
      const psLabels = ['start', 'inc', 'max'];
      const ps: number[] = [];
      for (let k = 0; k < 3; k++) {
        if (args.length > k) {
          const v = this.expr(args[k].value, env); if (v === null) return null;
          if (this.nodes[v].o.op !== 'const' && this.nodes[v].o.op !== 'input') return this.unsup(args[k], `${psLabels[k]} de parabolicSar ni const ni input dans la tranche`);
          ps.push(v);
        } else ps.push(this.cst(psDefaults[k], e));
      }
      return this.node({ op: 'kernel', id: 'psar', field: null }, [this.srcNode('high', e), this.srcNode('low', e)], e, 'warmup', ps);
    }

    // alma(x, période?=9, offset?=0.85, sigma?=6) — Legoux/TV canon. KERNEL fenêtre-de-poids
    // (E2 §5) : période = LN (const|input, ring — compte dans maxLen), offset/sigma = SCALAIRES
    // K(NUM) FREE (const|input, fractionnaires). Défauts TOUJOURS émis en const (défaut ≡
    // explicite par CSE). na full-window ≡ natif EXACT (le dot NaN empoisonne, recover fenêtre
    // propre) ; ±Inf = trou (classe flux — le natif sortirait ±Inf). Le natif garde period>n
    // (batch) : sans objet en streaming (warm-up na tant que la fenêtre n'est pas pleine).
    if (name === 'alma') {
      if (args.length < 1 || args.length > 4) return this.unsup(e, 'alma attend (série, période?, offset?, sigma?)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      let nD: number;
      if (args.length >= 2) {
        const raw = this.expr(args[1].value, env); if (raw === null) return null;
        const p = this.periodArg(raw, args[1], 'alma'); if (p === null) return null;
        nD = p;
      } else nD = this.cst(9, e);
      const almaDefs = [0.85, 6];
      const almaLabels = ['offset', 'sigma'];
      const ps: number[] = [nD];
      for (let k = 0; k < 2; k++) {
        if (args.length > k + 2) {
          const v = this.expr(args[k + 2].value, env); if (v === null) return null;
          if (this.nodes[v].o.op !== 'const' && this.nodes[v].o.op !== 'input') return this.unsup(args[k + 2], `${almaLabels[k]} d'alma ni const ni input dans la tranche`);
          ps.push(v);
        } else ps.push(this.cst(almaDefs[k], e));
      }
      return this.node({ op: 'kernel', id: 'alma', field: null }, [x], e, 'warmup', ps);
    }

    // hammingMa(x, période?=20) — fenêtre de Hamming 0.54 − 0.46·cos (E2 §5, codegen partagé
    // avec alma). ⚠ période ≥ 2 (const : ErrArg — le cos natif divise par period−1 ; un knob
    // runtime clampé à 1 dégrade en na PARTOUT, byte-cohérent tri-moteurs : angle 0/0 = NaN).
    if (name === 'hammingMa') {
      if (args.length < 1 || args.length > 2) return this.unsup(e, 'hammingMa attend (série, période?)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      let nD: number;
      if (args.length === 2) {
        const raw = this.expr(args[1].value, env); if (raw === null) return null;
        const p = this.periodArg(raw, args[1], 'hammingMa', false, 2); if (p === null) return null;
        nD = p;
      } else nD = this.cst(20, e);
      return this.node({ op: 'kernel', id: 'hammingMa', field: null }, [x], e, 'warmup', [nD]);
    }

    // stdErrorBands(x, période?=21, mult?=2) : { upper, middle, lower } — Andersen canon
    // (registry). COMPO : rawMid = 3·wma − 2·sma (MÊMES nœuds que le lowering lsma → CSE
    // byte-id avec un lsma utilisateur ; ≡ endpoint natif par identité algébrique, tolérance
    // f64) ; rawSE = KERNEL stderr(x, p) ; middle = sma(rawMid, 3), se = sma(rawSE, 3)
    // (lissage Andersen — périodes FIXES 3) ; upper/lower = middle ± mult·se (ordre natif
    // littéral). période ≥ 3 (le SE divise par p−2 : p=2 = ÷0 structurel, patron hammingMa —
    // un knob runtime <3 dégrade arithmétiquement cohérent tri-moteurs) ; mult K(NUM) FREE.
    if (name === 'stdErrorBands') {
      if (args.length < 1 || args.length > 3) return this.unsup(e, 'stdErrorBands attend (série, période?, mult?)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      let nD: number;
      if (args.length >= 2) {
        const raw = this.expr(args[1].value, env); if (raw === null) return null;
        const pv = this.periodArg(raw, args[1], 'stdErrorBands', false, 3); if (pv === null) return null;
        nD = pv;
      } else nD = this.cst(21, e);
      let multD = this.cst(2, e);
      if (args.length === 3) {
        const mv = this.expr(args[2].value, env); if (mv === null) return null;
        if (this.nodes[mv].o.op !== 'const' && this.nodes[mv].o.op !== 'input') return this.unsup(args[2], 'mult de stdErrorBands ni const ni input dans la tranche');
        multD = mv;
      }
      const bin = (o: '+' | '-' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const wma = this.node({ op: 'kernel', id: 'wma', field: null }, [x], e, 'warmup', [nD]);
      const sma = this.node({ op: 'kernel', id: 'sma', field: null }, [x], e, 'warmup', [nD]);
      const rawMid = bin('-', bin('*', this.cst(3, e), wma), bin('*', this.cst(2, e), sma)); // ≡ lowering lsma (CSE)
      const rawSE = this.node({ op: 'kernel', id: 'stderr', field: null }, [x], e, 'warmup', [nD]);
      const mid = this.node({ op: 'kernel', id: 'sma', field: null }, [rawMid], e, 'warmup', [this.cst(3, e)]);
      const se = this.node({ op: 'kernel', id: 'sma', field: null }, [rawSE], e, 'warmup', [this.cst(3, e)]);
      const band = bin('*', multD, se);
      return this.recordNode(['upper', 'middle', 'lower'], [bin('+', mid, band), mid, bin('-', mid, band)], e);
    }

    // klingerOscillator(fast?=34, slow?=55, signal?=13) : { kvo, signal } — SOURCELESS
    // (H/L/C/V, registry). COMPO : hlc = (h+l)+c ; dm = h−l ; vf = KERNEL kvf(hlc, dm, volume)
    // (E1 — le seul état) ; kvo = ema(vf, fast) − ema(vf, slow) ≡ priceOscillator natif (le
    // bin propage na ≡ son gate) ; signal = ema(kvo, signal). Divergence de classe : AUCUNE
    // au niveau vf (0 mirror partout, vol-NaN stocké) ; le préfixe-NaN est déjà géré par la
    // graine mobile NATIVE (parité ema/smma/fisher — commentaire natif).
    if (name === 'klingerOscillator') {
      if (args.length > 3) return this.unsup(e, 'klingerOscillator attend (rapide?, lente?, signal?) — lit high/low/close/volume');
      const koDefaults = [34, 55, 13];
      const koLabels = ['rapide', 'lente', 'signal'];
      const ps: number[] = [];
      for (let k = 0; k < 3; k++) {
        if (args.length > k) {
          const raw = this.expr(args[k].value, env); if (raw === null) return null;
          const pv = this.periodArg(raw, args[k], `klingerOscillator.${koLabels[k]}`); if (pv === null) return null;
          ps.push(pv);
        } else ps.push(this.cst(koDefaults[k], e));
      }
      const bin = (o: '+' | '-', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const H = this.srcNode('high', e), L = this.srcNode('low', e);
      const hlc = bin('+', bin('+', H, L), this.srcNode('close', e));
      const dm = bin('-', H, L);
      const vf = this.node({ op: 'kernel', id: 'kvf', field: null }, [hlc, dm, this.srcNode('volume', e)], e, 'warmup', []);
      const kvo = bin('-', this.node({ op: 'kernel', id: 'ema', field: null }, [vf], e, 'warmup', [ps[0]]), this.node({ op: 'kernel', id: 'ema', field: null }, [vf], e, 'warmup', [ps[1]]));
      const sig = this.node({ op: 'kernel', id: 'ema', field: null }, [kvo], e, 'warmup', [ps[2]]);
      return this.recordNode(['kvo', 'signal'], [kvo, sig], e);
    }

    // connorsRsi(x, pRsi?=3, pStreak?=2, pRank?=100) : (rsi(x,pRsi) + rsi(streak(x),pStreak)
    // + percentrank(roc1,pRank))/3 — ordre natif littéral ((a+b)+pr)/3. roc1 composé À LA MAIN
    // (garde native close₁ == 0 STRICT → 0 — le rocNode partagé garde |x₁|<1e-6, seuil ≠) ;
    // masque tête = delay(cst(0), pRank+1) (barZero généralisé, batch H : na jusqu'à pRank
    // inclus / 0 ensuite, INSENSIBLE aux trous glissants — cale la 1ʳᵉ émission sur le natif
    // i ≥ pRank+1, roc1[0] structurellement absent) ⇒ pRank CONST-only (delay n const,
    // précédent roc/dpo/ichimoku-disp). Divergence de classe : n<2 natif (garde batch,
    // streaming ≡ psar) ; x na → streak 0 (mirror) et sortie na via rsi (co-gate).
    if (name === 'connorsRsi') {
      if (args.length < 1 || args.length > 4) return this.unsup(e, 'connorsRsi attend (série, pRsi?, pStreak?, pRank?)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      const crDefaults = [3, 2, 100];
      const crLabels = ['pRsi', 'pStreak', 'pRank'];
      const ps: number[] = [];
      for (let k = 0; k < 3; k++) {
        if (args.length > k + 1) {
          const raw = this.expr(args[k + 1].value, env); if (raw === null) return null;
          const pv = this.periodArg(raw, args[k + 1], `connorsRsi.${crLabels[k]}`, k === 2); if (pv === null) return null;
          ps.push(pv);
        } else ps.push(this.cst(crDefaults[k], e));
      }
      const pRankV = this.constOf(ps[2]) as number; // const-only (validé periodArg)
      if (pRankV > this.nMax - 1) { // le masque delay(cst(0), pRank+1) consomme un cran de la borne délai
        this.err('ErrArg', args.length > 3 ? args[3] : e, `pRank de connorsRsi : entier 0 < n ≤ ${this.nMax - 1} exigé (le masque de tête réserve un cran) — reçu ${pRankV}`);
        return null;
      }
      const bin = (o: '+' | '-' | '*' | '/', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const rsiC = this.node({ op: 'kernel', id: 'rsi', field: null }, [x], e, 'warmup', [ps[0]]);
      const rsiS = this.node({ op: 'kernel', id: 'rsi', field: null }, [this.node({ op: 'kernel', id: 'streak', field: null }, [x], e, 'warmup', [])], e, 'warmup', [ps[1]]);
      const x1 = this.node({ op: 'delay', n: 1 }, [x], e, 'warmup');
      const roc1 = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '==' }, [x1, this.cst(0, e)], e, 'propagate'), this.cst(0, e), bin('*', bin('/', bin('-', x, x1), x1), this.cst(100, e))], e, 'propagate');
      const pr = this.node({ op: 'kernel', id: 'percentrank', field: null }, [roc1], e, 'warmup', [ps[2]]);
      const prM = bin('+', pr, this.node({ op: 'delay', n: pRankV + 1 }, [this.cst(0, e)], e, 'warmup'));
      return bin('/', bin('+', bin('+', rsiC, rsiS), prM), this.cst(3, e));
    }

    // fisher(période?=9) : { fisher, trigger } — SOURCELESS (H/L), défaut 9 (registry). COMPO :
    // hh/ll fenêtre p (full-window ≡ natif : il EXIGE cnt===period — AUCUN héritage williamsR
    // ici, ni divergence ±Inf [bothFinite natif = isFinite], ni classe préfixe [carrys 0]) ;
    // norm = select(range<1e-9, 0, 2·(mid−ll)/range − 1) ordre natif littéral, mid = hl2 ;
    // v = fisherv(norm) [0.33/0.67 + clamp .99→.999 DANS le feedback] ; L = math.log((1+v)/
    // (1−v)) DET-ROUTÉ (jamais dans un $step) ; fish = iirhalf(L) = 0.5·L + 0.5·fish₁ ≡ natif
    // fish=0.5·log(...) puis out=fish+0.5·prev (mêmes ops, 0.5 = puissance de 2 exacte) ;
    // trigger = delay(fish, 1) (natif trigger[i]=f[i−1], NaN@bar0).
    if (name === 'fisher') {
      if (args.length > 1) return this.unsup(e, 'fisher attend (période?) — lit high/low');
      let nD: number;
      if (args.length === 1) {
        const raw = this.expr(args[0].value, env); if (raw === null) return null;
        const p = this.periodArg(raw, args[0], 'fisher'); if (p === null) return null;
        nD = p;
      } else nD = this.cst(9, e);
      const bin = (o: '+' | '-' | '*' | '/', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const hh = this.node({ op: 'kernel', id: 'highest', field: null }, [this.srcNode('high', e)], e, 'warmup', [nD]);
      const ll = this.node({ op: 'kernel', id: 'lowest', field: null }, [this.srcNode('low', e)], e, 'warmup', [nD]);
      const range = bin('-', hh, ll);
      const mid = this.srcNode('hl2', e);
      const norm = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '<' }, [range, this.cst(1e-9, e)], e, 'propagate'), this.cst(0, e), bin('-', bin('/', bin('*', this.cst(2, e), bin('-', mid, ll)), range), this.cst(1, e))], e, 'propagate');
      const v = this.node({ op: 'kernel', id: 'fisherv', field: null }, [norm], e, 'warmup', []);
      const L = this.node({ op: 'math', fn: 'log' }, [bin('/', bin('+', this.cst(1, e), v), bin('-', this.cst(1, e), v))], e, 'propagate');
      const fish = this.node({ op: 'kernel', id: 'iirhalf', field: null }, [L], e, 'warmup', []);
      const trigger = this.node({ op: 'delay', n: 1 }, [fish], e, 'warmup');
      return this.recordNode(['fisher', 'trigger'], [fish, trigger], e);
    }

    // mcginleyDynamic(x, période?=14) : kernel DÉDIÉ (feedback y₁ au dénominateur — jamais une
    // compo). Défaut 14 = registry natif. periodArg min 1 (natif period≤0 → all-NaN ; p=1 :
    // seed=x, denom=max(r⁴,1e-15) — valide).
    if (name === 'mcginleyDynamic') {
      if (args.length < 1 || args.length > 2) return this.unsup(e, 'mcginleyDynamic attend (série, période?)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      let nD: number;
      if (args.length === 2) {
        const raw = this.expr(args[1].value, env); if (raw === null) return null;
        const p = this.periodArg(raw, args[1], 'mcginleyDynamic'); if (p === null) return null;
        nD = p;
      } else nD = this.cst(14, e);
      return this.node({ op: 'kernel', id: 'mcginleyDynamic', field: null }, [x], e, 'warmup', [nD]);
    }

    // kama(x, période?=10) — Kaufman canon 10/2/30 (fast/slow FIGÉS : α 2/3 et 2/31). COMPO :
    // dir = |change(x, p)| ; vol = sum(|change(x,1)|, p) ; er = select(vol<1e-15, 1, dir/vol)
    // (garde native : plat → er=1, PAS 0) ; sc = (er·(2/3−2/31) + 2/31)² par MULTIPLICATION ;
    // xM = x + 0·sum(x, p) — le masque cale le SEED du kernel sur la barre p−1 (sum full-window
    // devient fini PILE là ; O0≡O3-safe, pas de règle x·0→0) ≡ natif out[p−1]=input[p−1] BRUT.
    // KERNEL emadaptive(xM, sc) : récurrence y = y₁ + sc·(x−y₁) (E1). Divergences de classe
    // documentées+testées : préfixe-NaN (le natif seed la barre p−1 LITTÉRALE puis avance
    // lastIdx ⇒ mort-à-jamais ; flux re-seed au premier xM fini) ; ±Inf = trou ; carry natif
    // f32 RE-LU (rechargé du Float32Array — PAS un ReLU) vs flux f64 pur (~3e-7 accumulé,
    // politique). NB : le masque + change −0 en +0 au seed (cosmétique — I7 intact, les 3
    // moteurs flippent pareil ; le natif garderait −0). Garde native period<2 → ErrArg (min 2).
    if (name === 'kama') {
      if (args.length < 1 || args.length > 2) return this.unsup(e, 'kama attend (série, période?)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      let nD: number;
      if (args.length === 2) {
        const raw = this.expr(args[1].value, env); if (raw === null) return null;
        const p = this.periodArg(raw, args[1], 'kama', false, 2); if (p === null) return null;
        nD = p;
      } else nD = this.cst(10, e);
      const bin = (o: '+' | '-' | '*' | '/', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const abs1 = (v: number): number => this.node({ op: 'math', fn: 'abs' }, [v], e, 'propagate');
      const dir = abs1(this.node({ op: 'kernel', id: 'change', field: null }, [x], e, 'warmup', [nD]));
      const vol = this.node({ op: 'kernel', id: 'sum', field: null }, [abs1(this.node({ op: 'kernel', id: 'change', field: null }, [x], e, 'warmup', [this.cst(1, e)]))], e, 'warmup', [nD]);
      const er = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '<' }, [vol, this.cst(1e-15, e)], e, 'propagate'), this.cst(1, e), bin('/', dir, vol)], e, 'propagate');
      const scB = bin('+', bin('*', er, this.cst(2 / 3 - 2 / 31, e)), this.cst(2 / 31, e));
      const sc = bin('*', scB, scB);
      const xM = bin('+', x, bin('*', this.cst(0, e), this.node({ op: 'kernel', id: 'sum', field: null }, [x], e, 'warmup', [nD])));
      return this.node({ op: 'kernel', id: 'emadaptive', field: null }, [xM, sc], e, 'warmup', []);
    }

    // kdj(période?, kP?, dP?) : { k, d, j } — SOURCELESS (H/L/C), défauts 9/3/3. RSV ≡ stochastic.k
    // (BYTE-shape : hh/ll fenêtre `période` + garde range<1e-9 → 50) mais MASQUÉ `50 + close·0`
    // (le natif gate close AVANT le rsv : close na sur fenêtre PLATE doit rester na — idiome
    // vwap/UO, O0≡O3-safe). K = kdjs(rsv, kP) ; D = kdjs(K, dP) — le kernel voit le K DÉJÀ mis à
    // jour intra-barre, ≡ natif pd=(1−aD)·pd+aD·pk ; J = 3·K − 2·D. na : fenêtre h/l trouée OU
    // close na → rsv na → carry kernel conservé (≡ gate natif « ok », classe ±Inf=trou flux).
    if (name === 'kdj') {
      if (args.length > 3) return this.unsup(e, 'kdj attend (période?, kPériode?, dPériode?) — lit high/low/close');
      const defaults = [9, 3, 3];
      const ps: number[] = [];
      for (let i = 0; i < 3; i++) {
        if (i < args.length) {
          const raw = this.expr(args[i].value, env); if (raw === null) return null;
          const p = this.periodArg(raw, args[i], 'kdj'); if (p === null) return null;
          ps.push(p);
        } else {
          ps.push(this.cst(defaults[i], e));
        }
      }
      const hh = this.node({ op: 'kernel', id: 'highest', field: null }, [this.srcNode('high', e)], e, 'warmup', [ps[0]]);
      const ll = this.node({ op: 'kernel', id: 'lowest', field: null }, [this.srcNode('low', e)], e, 'warmup', [ps[0]]);
      const bin = (o: '+' | '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const close = this.srcNode('close', e);
      const range = bin('-', hh, ll);
      const guard = this.node({ op: 'cmp', o: '<' }, [range, this.cst(1e-9, e)], e, 'propagate');
      const flat = bin('+', this.cst(50, e), bin('*', close, this.cst(0, e))); // 50 masqué close·0
      const rsv = this.node({ op: 'select' }, [guard, flat, bin('*', bin('/', bin('-', close, ll), range), this.cst(100, e))], e, 'propagate');
      const k = this.node({ op: 'kernel', id: 'kdjs', field: null }, [rsv], e, 'warmup', [ps[1]]);
      const d = this.node({ op: 'kernel', id: 'kdjs', field: null }, [k], e, 'warmup', [ps[2]]);
      const j = bin('-', bin('*', this.cst(3, e), k), bin('*', this.cst(2, e), d)); // 3·k − 2·d (ordre natif)
      return this.recordNode(['k', 'd', 'j'], [k, d, j], e);
    }

    // aroon(n?) : { up: 100·(n − âge(plus-haut))/n, down: symétrique sur low } — SOURCELESS
    // (high/low), défaut 25 (Chande ; le min 2 du popup natif est cosmétique UI, la lib accepte
    // n≥1). Kernels INTERNES mono-série aroonup/aroondown (un codegen codegen aroon, flag — patron
    // highest/lowest), fenêtre n+1 barres, égalités = DERNIÈRE occurrence, na FULL-WINDOW
    // (hérite williamsR — le natif est NaN-ignorant). Période const|input (kernel standard).
    if (name === 'aroon') {
      if (args.length > 1) return this.unsup(e, 'aroon attend (période?) — lit high/low');
      let nD: number;
      if (args.length === 1) {
        const raw = this.expr(args[0].value, env); if (raw === null) return null;
        const p = this.periodArg(raw, args[0], 'aroon'); if (p === null) return null;
        nD = p;
      } else {
        nD = this.cst(25, e);
      }
      const up = this.node({ op: 'kernel', id: 'aroonup', field: null }, [this.srcNode('high', e)], e, 'warmup', [nD]);
      const down = this.node({ op: 'kernel', id: 'aroondown', field: null }, [this.srcNode('low', e)], e, 'warmup', [nD]);
      return this.recordNode(['up', 'down'], [up, down], e);
    }

    // ichimoku(tenkan?, kijun?, senkouB?, displacement?) : { tenkan, kijun, senkouA, senkouB, chikou } —
    // SOURCELESS (high/low/close), défauts 9/26/52/=kijun. tenkan/kijun/senkouB = MILIEUX donchian
    // (donchianNodes partagé, hérite williamsR) ; senkouA = (tenkan+kijun)/2 ; chikou = close NU.
    // Le natif ne décale PAS les valeurs senkou (lib) — il les décale au RENDU (sd.xShift registre) ;
    // chikou natif est pré-décalé DANS la data (chikou[i−disp] = close[i], queue NaN). Flux : les 5
    // VALEURS sont brutes, le décalage est un OFFSET D'AFFICHAGE de la définition (#8, callOffsets :
    // senkouA/B = +disp, chikou = −disp) — pixels ≡ natif ré-alignés, AUCUNE lecture du futur.
    // displacement CONST-only (v1 : l'offset d'affichage est résolu au lowering), entier 1..MAX_OFFSET_BARS ;
    // défaut = la valeur CONST de kijun (kijun input sans displacement explicite → ErrArg propre).
    if (name === 'ichimoku') {
      if (args.length > 4) return this.unsup(e, 'ichimoku attend (tenkan?, kijun?, senkouB?, displacement?) — lit high/low/close');
      const periods: number[] = [];
      const defaults = [9, 26, 52];
      for (let i = 0; i < 3; i++) {
        if (i < args.length) {
          const raw = this.expr(args[i].value, env); if (raw === null) return null;
          const nD = this.periodArg(raw, args[i], 'ichimoku'); if (nD === null) return null;
          periods.push(nD);
        } else {
          periods.push(this.cst(defaults[i], e));
        }
      }
      let disp: number; // VALEUR const (pas un nœud : l'offset d'affichage vit hors du dataflow)
      const kijunOp = this.nodes[periods[1]].o;
      if (args.length === 4) {
        const rd = this.expr(args[3].value, env); if (rd === null) return null;
        const dOp = this.nodes[rd].o;
        if (dOp.op !== 'const') return this.unsup(args[3], 'displacement d’ichimoku CONST dans la tranche (v1 : l’offset d’affichage est résolu au lowering, pas un knob)');
        if (!Number.isInteger(dOp.v) || dOp.v <= 0 || dOp.v > MAX_OFFSET_BARS) {
          this.err('ErrArg', args[3], `displacement d’ichimoku : entier 0 < d ≤ ${MAX_OFFSET_BARS} exigé — reçu ${dOp.v}`);
          return null;
        }
        disp = dOp.v;
      } else if (kijunOp.op === 'const' && Number.isInteger(kijunOp.v) && kijunOp.v > 0 && kijunOp.v <= MAX_OFFSET_BARS) {
        disp = kijunOp.v; // défaut natif : displacement = kijunP
      } else {
        this.err('ErrArg', args[1] ?? e, `displacement d’ichimoku requis quand kijun n’est pas un const ≤ ${MAX_OFFSET_BARS} (défaut disp = kijun, résolu au lowering — v1)`);
        return null;
      }
      const tenkan = this.donchianNodes(periods[0], e).middle;
      const kijun = this.donchianNodes(periods[1], e).middle;
      const senkouB = this.donchianNodes(periods[2], e).middle;
      const senkouA = this.node({ op: 'bin', o: '/' }, [this.node({ op: 'bin', o: '+' }, [tenkan, kijun], e, 'propagate'), this.cst(2, e)], e, 'propagate');
      const chikou = this.srcNode('close', e);
      this.callOffsets.set(e, { senkouA: disp, senkouB: disp, chikou: -disp });
      return this.recordNode(['tenkan', 'kijun', 'senkouA', 'senkouB', 'chikou'], [tenkan, kijun, senkouA, senkouB, chikou], e);
    }

    // williamsFractal() : { up, down } — motif 5 barres STRICT (natif : up[i] = high[i] si high[i] >
    // high[i±1], high[i±2] ; down symétrique sur low). SOURCELESS, zéro paramètre. Recadrage CAUSAL :
    // le natif LIT i+1/i+2 (futur) ; flux évalue à la barre de CONFIRMATION t = i+2 — centre = H[2],
    // voisins H[4], H[3], H[1], H : up_flux[t] = up_natif[t−2] EXACTEMENT (domaine complet : le natif
    // laisse ses 2 dernières barres non-confirmables à NaN ; en flux elles n'existent pas encore).
    // L'offset d'affichage −2 (#8) repose le marqueur SUR la barre du fractal — pixels ≡ natif.
    // na : un voisin/centre na ⇒ cmp na ⇒ and na ⇒ select na (natif : comparaison NaN fausse ⇒ NaN) —
    // même absence de marque des deux côtés. Égalités STRICTES (un plateau ne marque pas, ≡ natif).
    if (name === 'williamsFractal') {
      if (args.length !== 0) return this.unsup(e, 'williamsFractal ne prend pas d’argument — motif 5 barres fixe (i±2)');
      const and = (a: number, b: number): number => this.node({ op: 'logic', o: 'and' }, [a, b], e, 'propagate');
      const na = this.cst(NaN, e);
      const face = (src: 'high' | 'low', o: '>' | '<'): number => {
        const s = this.srcNode(src, e);
        const d = (n: number): number => (n === 0 ? s : this.node({ op: 'delay', n }, [s], e, 'warmup'));
        const c = d(2); // le centre du motif, vu de la barre de confirmation
        const cmp = (r: number): number => this.node({ op: 'cmp', o }, [c, r], e, 'propagate');
        const cond = and(and(cmp(d(4)), cmp(d(3))), and(cmp(d(1)), cmp(d(0))));
        return this.node({ op: 'select' }, [cond, c, na], e, 'propagate');
      };
      this.callOffsets.set(e, { up: -2, down: -2 });
      return this.recordNode(['up', 'down'], [face('high', '>'), face('low', '<')], e);
    }

    // envelopes(x, n, pct) : { upper: mid·(1+pct/100), middle: mid, lower: mid·(1−pct/100) }, mid = sma(x,n). pct =
    // POURCENTAGE (2.5 → ±2,5 %). SÉRIE + période const|input + pct const|input. bands = 3×PRICE.
    if (name === 'envelopes') {
      if (args.length !== 3) return this.unsup(e, 'envelopes attend (série, période, pct)');
      const x = this.expr(args[0].value, env), raw = this.expr(args[1].value, env), rp = this.expr(args[2].value, env);
      if (x === null || raw === null || rp === null) return null;
      const nD = this.periodArg(raw, args[1], 'envelopes'); if (nD === null) return null;
      if (this.nodes[rp].o.op !== 'const' && this.nodes[rp].o.op !== 'input') return this.unsup(args[2], 'pct de envelopes ni const ni input dans la tranche');
      const mid = this.node({ op: 'kernel', id: 'sma', field: null }, [x], e, 'warmup', [nD]);
      const factor = this.node({ op: 'bin', o: '/' }, [rp, this.cst(100, e)], e, 'propagate'); // pct/100
      const bin = (o: '+' | '-' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const upper = bin('*', mid, bin('+', this.cst(1, e), factor));
      const lower = bin('*', mid, bin('-', this.cst(1, e), factor));
      return this.recordNode(['upper', 'middle', 'lower'], [upper, mid, lower], e);
    }

    // keltner(x, n, mult, atrN?) : { upper: ema(x,n)+mult·atr, middle: ema(x,n), lower: ema(x,n)−mult·atr },
    // atr = smma(trueRange, atrN) (atrN défaut = n). Le CENTRE est la série x (conventionnellement close) ; l'atr
    // lit TOUJOURS le vrai high/low/close (sourceless) ⇒ keltner(close,…) = keltner natif standard. mult/atrN
    // const|input. bands = 3×PRICE.
    if (name === 'keltner') {
      if (args.length < 2 || args.length > 4) return this.unsup(e, 'keltner attend (série, période, mult?, atrPériode?)');
      const x = this.expr(args[0].value, env), raw = this.expr(args[1].value, env);
      if (x === null || raw === null) return null;
      const nD = this.periodArg(raw, args[1], 'keltner'); if (nD === null) return null;
      let multD = this.cst(2, e);
      if (args.length >= 3) {
        const m = this.expr(args[2].value, env); if (m === null) return null;
        if (this.nodes[m].o.op !== 'const' && this.nodes[m].o.op !== 'input') return this.unsup(args[2], 'mult de keltner ni const ni input dans la tranche');
        multD = m;
      }
      let atrD = nD;
      if (args.length === 4) {
        const ra = this.expr(args[3].value, env); if (ra === null) return null;
        const a = this.periodArg(ra, args[3], 'keltner'); if (a === null) return null;
        atrD = a;
      }
      const middle = this.node({ op: 'kernel', id: 'ema', field: null }, [x], e, 'warmup', [nD]);
      const atr = this.node({ op: 'kernel', id: 'smma', field: null }, [this.trueRangeNode(e)], e, 'warmup', [atrD]);
      const bin = (o: '+' | '-' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const band = bin('*', multD, atr); // mult·atr
      return this.recordNode(['upper', 'middle', 'lower'], [bin('+', middle, band), middle, bin('-', middle, band)], e);
    }

    // ── catalogue G : records oscillateurs/tendance (compositions record) ──

    // stochastic(kP, dP) : { k: range<1e-9 → 50 sinon (C−lowest(L,kP))/(highest(H,kP)−lowest(L,kP))·100, d: sma(k,dP) }.
    // SOURCELESS (H/L/C). HÉRITE williamsR (highest/lowest full-window ; le natif rollingMax/min NaN-ignorant donne
    // 50 sur fenêtre tout-NaN via emptyFill ±Inf, flux → na). kP/dP const|input. rec 2×osc(0,100).
    if (name === 'stochastic') {
      if (args.length !== 2) return this.unsup(e, 'stochastic attend (kPériode, dPériode) — lit high/low/close');
      const rk = this.expr(args[0].value, env), rd = this.expr(args[1].value, env);
      if (rk === null || rd === null) return null;
      const kP = this.periodArg(rk, args[0], 'stochastic'); if (kP === null) return null;
      const dP = this.periodArg(rd, args[1], 'stochastic'); if (dP === null) return null;
      const hh = this.node({ op: 'kernel', id: 'highest', field: null }, [this.srcNode('high', e)], e, 'warmup', [kP]);
      const ll = this.node({ op: 'kernel', id: 'lowest', field: null }, [this.srcNode('low', e)], e, 'warmup', [kP]);
      const bin = (o: '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const range = bin('-', hh, ll);
      const guard = this.node({ op: 'cmp', o: '<' }, [range, this.cst(1e-9, e)], e, 'propagate');
      const k = this.node({ op: 'select' }, [guard, this.cst(50, e), bin('*', bin('/', bin('-', this.srcNode('close', e), ll), range), this.cst(100, e))], e, 'propagate');
      const d = this.node({ op: 'kernel', id: 'sma', field: null }, [k], e, 'warmup', [dP]);
      return this.recordNode(['k', 'd'], [k, d], e);
    }

    // stochRsi(x, rsiP, stochP, smoothK?, smoothD?) : rawStoch = range<1e-9 → 50 sinon (RSI−lowest(RSI,stochP))/
    // (highest−lowest)·100 ; k = sma(rawStoch, smoothK) ; d = sma(k, smoothD). smoothK/D défaut 3. SÉRIE. HÉRITE
    // williamsR (highest/lowest sur RSI). rec 2×osc(0,100). ⚠ FRONTIÈRE f64-canonique : le RSI est ACCUMULÉ (Wilder)
    // ⇒ sur un plateau où le RSI-f32 natif s'aplatit bit-identique (range=0<1e-9 → 50) le RSI-f64 flux garde un
    // micro-écart (range>1e-9 → branche normale). N'arrive QUE sur données pathologiques (closes constants à
    // l'epsilon f32 près) ; sur données réelles f32≈f64. Politique de précision scellée, PAS un bug. (Cf. project_flux_precision_policy.)
    if (name === 'stochRsi') {
      if (args.length < 3 || args.length > 5) return this.unsup(e, 'stochRsi attend (série, rsiPériode, stochPériode, smoothK?, smoothD?)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      const rr = this.expr(args[1].value, env), rst = this.expr(args[2].value, env);
      if (rr === null || rst === null) return null;
      const rsiP = this.periodArg(rr, args[1], 'stochRsi'); if (rsiP === null) return null;
      const stochP = this.periodArg(rst, args[2], 'stochRsi'); if (stochP === null) return null;
      let smK = this.cst(3, e);
      if (args.length >= 4) { const r = this.expr(args[3].value, env); if (r === null) return null; const p = this.periodArg(r, args[3], 'stochRsi'); if (p === null) return null; smK = p; }
      let smD = this.cst(3, e);
      if (args.length === 5) { const r = this.expr(args[4].value, env); if (r === null) return null; const p = this.periodArg(r, args[4], 'stochRsi'); if (p === null) return null; smD = p; }
      const rsiV = this.node({ op: 'kernel', id: 'rsi', field: null }, [x], e, 'warmup', [rsiP]);
      const hh = this.node({ op: 'kernel', id: 'highest', field: null }, [rsiV], e, 'warmup', [stochP]);
      const ll = this.node({ op: 'kernel', id: 'lowest', field: null }, [rsiV], e, 'warmup', [stochP]);
      const bin = (o: '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const range = bin('-', hh, ll);
      const guard = this.node({ op: 'cmp', o: '<' }, [range, this.cst(1e-9, e)], e, 'propagate');
      const raw = this.node({ op: 'select' }, [guard, this.cst(50, e), bin('*', bin('/', bin('-', rsiV, ll), range), this.cst(100, e))], e, 'propagate');
      const k = this.node({ op: 'kernel', id: 'sma', field: null }, [raw], e, 'warmup', [smK]);
      const d = this.node({ op: 'kernel', id: 'sma', field: null }, [k], e, 'warmup', [smD]);
      return this.recordNode(['k', 'd'], [k, d], e);
    }

    // vortex(n) : { plus: Σ(|H−L[1]|,n)/ΣTR, minus: Σ(|L−H[1]|,n)/ΣTR }, garde ΣTR<1e-9 → na. SOURCELESS (H/L/C).
    // Les VM ont na@bar0 via delay (H/L[1]=na ⇒ terme na) ⇒ Σ ne sort pas trop tôt (le tr[0]=H−L fini du helper
    // est masqué par Σvm=na). Période const|input. rec 2×RATIO.
    if (name === 'vortex') {
      if (args.length !== 1) return this.unsup(e, 'vortex attend (période) — lit high/low/close');
      const raw = this.expr(args[0].value, env); if (raw === null) return null;
      const nD = this.periodArg(raw, args[0], 'vortex'); if (nD === null) return null;
      const H = this.srcNode('high', e), L = this.srcNode('low', e);
      const Hy = this.node({ op: 'delay', n: 1 }, [H], e, 'warmup'), Ly = this.node({ op: 'delay', n: 1 }, [L], e, 'warmup');
      const bin = (o: '-' | '/', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const abs = (y: number): number => this.node({ op: 'math', fn: 'abs' }, [y], e, 'propagate');
      const sum = (s: number): number => this.node({ op: 'kernel', id: 'sum', field: null }, [s], e, 'warmup', [nD]);
      const trS = sum(this.trueRangeNode(e));
      const guard = this.node({ op: 'cmp', o: '<' }, [trS, this.cst(1e-9, e)], e, 'propagate');
      const line = (vm: number): number => this.node({ op: 'select' }, [guard, this.cst(NaN, e), bin('/', sum(vm), trS)], e, 'propagate');
      return this.recordNode(['plus', 'minus'], [line(abs(bin('-', H, Ly))), line(abs(bin('-', L, Hy)))], e);
    }

    // kst(x) : { kst: sma(roc10,10)+2·sma(roc15,10)+3·sma(roc20,10)+4·sma(roc30,15), signal: sma(kst,9) }. Périodes
    // FIXES (roc = delay const). SÉRIE. rec 2×OSC_FULL.
    if (name === 'kst') {
      if (args.length !== 1) return this.unsup(e, 'kst attend (série)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      const bin = (o: '+' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const smaRoc = (rocP: number, smaP: number): number => this.node({ op: 'kernel', id: 'sma', field: null }, [this.rocNode(x, rocP, e)], e, 'warmup', [this.cst(smaP, e)]);
      const line = bin('+', bin('+', bin('+', smaRoc(10, 10), bin('*', this.cst(2, e), smaRoc(15, 10))), bin('*', this.cst(3, e), smaRoc(20, 10))), bin('*', this.cst(4, e), smaRoc(30, 15)));
      const signal = this.node({ op: 'kernel', id: 'sma', field: null }, [line], e, 'warmup', [this.cst(9, e)]);
      return this.recordNode(['kst', 'signal'], [line, signal], e);
    }

    // smiErgodic(x, long, short, signal) : { smi: tsi(x,long,short), signal: ema(smi, signal) }. SÉRIE + 3 périodes
    // const|input. rec 2×osc(-100,100).
    if (name === 'smiErgodic') {
      if (args.length !== 4) return this.unsup(e, 'smiErgodic attend (série, longue, courte, signal)');
      const x = this.expr(args[0].value, env), rl = this.expr(args[1].value, env), rs = this.expr(args[2].value, env), rsig = this.expr(args[3].value, env);
      if (x === null || rl === null || rs === null || rsig === null) return null;
      const lD = this.periodArg(rl, args[1], 'smiErgodic'); if (lD === null) return null;
      const sD = this.periodArg(rs, args[2], 'smiErgodic'); if (sD === null) return null;
      const sigD = this.periodArg(rsig, args[3], 'smiErgodic'); if (sigD === null) return null;
      const smi = this.tsiNode(x, lD, sD, e);
      const signal = this.node({ op: 'kernel', id: 'ema', field: null }, [smi], e, 'warmup', [sigD]);
      return this.recordNode(['smi', 'signal'], [smi, signal], e);
    }

    // ── catalogue H : records tendance directionnelle (DM / ADX) ──

    // directionalMovement() : { plus: +DM, minus: −DM } per-barre (helper dmNodes). SOURCELESS (high/low). rec 2×LEVEL.
    if (name === 'directionalMovement') {
      if (args.length !== 0) return this.unsup(e, 'directionalMovement ne prend aucun argument (lit high/low)');
      const dm = this.dmNodes(e);
      return this.recordNode(['plus', 'minus'], [dm.plus, dm.minus], e);
    }

    // adx(n) : { adx: smma(dx,n), plusDi: pdi, minusDi: ndi }. atr=smma(trueRange,n) ; pdi=smma(+DM,n)/atr·100,
    // ndi=smma(−DM,n)/atr·100 (garde atr<1e-9 → na) ; dx=|pdi−ndi|/(pdi+ndi)·100 (garde somme<1e-9 → 0). SOURCELESS
    // (H/L/C). Période const|input. rec 3×osc(0,100). smma « durci » = skip-nan natif (préfixe NaN du DX/DM).
    if (name === 'adx') {
      if (args.length !== 1) return this.unsup(e, 'adx attend (période) — lit high/low/close');
      const raw = this.expr(args[0].value, env); if (raw === null) return null;
      const nD = this.periodArg(raw, args[0], 'adx'); if (nD === null) return null;
      const smma = (s: number): number => this.node({ op: 'kernel', id: 'smma', field: null }, [s], e, 'warmup', [nD]);
      const atr = smma(this.trueRangeNode(e)); // atr = smma(trueRange, n)
      const dm = this.dmNodes(e);
      const bin = (o: '+' | '-' | '/' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const atrGuard = this.node({ op: 'cmp', o: '<' }, [atr, this.cst(1e-9, e)], e, 'propagate');
      const di = (dmS: number): number => this.node({ op: 'select' }, [atrGuard, this.cst(NaN, e), bin('*', bin('/', dmS, atr), this.cst(100, e))], e, 'propagate'); // atr<1e-9 → na ; dmS na → na
      const pdi = di(smma(dm.plus)), ndi = di(smma(dm.minus));
      const sum = bin('+', pdi, ndi);
      const dxGuard = this.node({ op: 'cmp', o: '<' }, [sum, this.cst(1e-9, e)], e, 'propagate');
      const dx = this.node({ op: 'select' }, [dxGuard, this.cst(0, e), bin('*', bin('/', this.node({ op: 'math', fn: 'abs' }, [bin('-', pdi, ndi)], e, 'propagate'), sum), this.cst(100, e))], e, 'propagate'); // somme<1e-9 → 0
      return this.recordNode(['adx', 'plusDi', 'minusDi'], [smma(dx), pdi, ndi], e);
    }

    // ── catalogue I : derniers records COMPO (gmma 12-EMA · rvi SWMA) ──

    // gmma(x) : Guppy MMA = 12 EMA { ma3, ma5, ma8, ma10, ma12, ma15, ma30, ma35, ma40, ma45, ma50, ma60 }. SÉRIE.
    // rec 12×PRICE.
    if (name === 'gmma') {
      if (args.length !== 1) return this.unsup(e, 'gmma attend (série)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      const periods = [3, 5, 8, 10, 12, 15, 30, 35, 40, 45, 50, 60];
      return this.recordNode(periods.map((p) => `ma${p}`), periods.map((p) => this.node({ op: 'kernel', id: 'ema', field: null }, [x], e, 'warmup', [this.cst(p, e)])), e);
    }

    // rvi(n) : Relative Vigor Index = { rvi: Σ(SWMA(C−O),n)/Σ(SWMA(H−L),n) (|den|<1e-12→0), signal: SWMA(rvi)/6 }.
    // SWMA brut [1,2,2,1] (le /6 se cancelle dans le ratio num/den ; SEUL le signal /6). SOURCELESS (O/H/L/C).
    // Période const|input. rec 2×osc(-1,1).
    if (name === 'rvi') {
      if (args.length !== 1) return this.unsup(e, 'rvi attend (période) — lit open/high/low/close');
      const raw = this.expr(args[0].value, env); if (raw === null) return null;
      const nD = this.periodArg(raw, args[0], 'rvi'); if (nD === null) return null;
      const co = this.node({ op: 'bin', o: '-' }, [this.srcNode('close', e), this.srcNode('open', e)], e, 'propagate'); // C−O
      const hl = this.node({ op: 'bin', o: '-' }, [this.srcNode('high', e), this.srcNode('low', e)], e, 'propagate'); // H−L
      const sum = (s: number): number => this.node({ op: 'kernel', id: 'sum', field: null }, [s], e, 'warmup', [nD]);
      const num = sum(this.swmaNode(co, e)), den = sum(this.swmaNode(hl, e));
      const guard = this.node({ op: 'cmp', o: '<' }, [this.node({ op: 'math', fn: 'abs' }, [den], e, 'propagate'), this.cst(1e-12, e)], e, 'propagate');
      const line = this.node({ op: 'select' }, [guard, this.cst(0, e), this.node({ op: 'bin', o: '/' }, [num, den], e, 'propagate')], e, 'propagate'); // |den|<1e-12 ? 0 : num/den
      const signal = this.node({ op: 'bin', o: '/' }, [this.swmaNode(line, e), this.cst(6, e)], e, 'propagate'); // SWMA(rvi)/6
      return this.recordNode(['rvi', 'signal'], [line, signal], e);
    }

    // ── catalogue J : COMPO du re-survey (typés depuis toujours, jamais lowerés — hors liste kernel-neuf) ──

    // chaikinOscillator(rapide?, lente?) : ema(ad, rapide) − ema(ad, lente), défauts 3/10 (canon Chaikin, ≡ macd).
    // SOURCELESS (H/L/C/V via adNode). ⚠ le natif stocke l'AD en Float32Array PUIS lisse — flux garde l'AD f64 :
    // la DIFFÉRENCE de deux lissages d'un cumul amplifie la quantization f32 quand |AD| est grand (volume crypto
    // ~1e6 ⇒ |AD|~1e8 ⇒ écart vs natif au-delà de la tolérance) — écart f64-canonique BY DESIGN (≡ macd/atr,
    // cf. project_flux_precision_policy) ; flux ≡ modèle f64 PUR au bit près (testé à l'échelle). VOLUME.
    if (name === 'chaikinOscillator') {
      if (args.length > 2) return this.unsup(e, 'chaikinOscillator attend (rapide?, lente?) — lit high/low/close/volume');
      let fD = this.cst(3, e), sD = this.cst(10, e);
      if (args.length >= 1) { const r = this.expr(args[0].value, env); if (r === null) return null; const p = this.periodArg(r, args[0], 'chaikinOscillator'); if (p === null) return null; fD = p; }
      if (args.length === 2) { const r = this.expr(args[1].value, env); if (r === null) return null; const p = this.periodArg(r, args[1], 'chaikinOscillator'); if (p === null) return null; sD = p; }
      const ad = this.adNode(e);
      const ema = (pD: number): number => this.node({ op: 'kernel', id: 'ema', field: null }, [ad], e, 'warmup', [pD]);
      return this.node({ op: 'bin', o: '-' }, [ema(fD), ema(sD)], e, 'propagate');
    }

    // williamsAlligator() : { jaw: smma(hl2,13), teeth: smma(hl2,8), lips: smma(hl2,5) } — périodes FIXES canon.
    // SOURCELESS (high/low). Parité pleine (smma carry-skip ≡ natif). rec 3×PRICE.
    if (name === 'williamsAlligator') {
      if (args.length !== 0) return this.unsup(e, 'williamsAlligator ne prend aucun argument (lit high/low)');
      const hl2 = this.srcNode('hl2', e);
      const smma = (p: number): number => this.node({ op: 'kernel', id: 'smma', field: null }, [hl2], e, 'warmup', [this.cst(p, e)]);
      return this.recordNode(['jaw', 'teeth', 'lips'], [smma(13), smma(8), smma(5)], e);
    }

    // pivotStandard() : p=hlc3 ; r1=2p−L, s1=2p−H ; r2=p+range, s2=p−range ; r3=H+2(p−L), s3=L−2(H−p), range=H−L.
    // PER-BARRE pur (le décalage « période précédente » des pivots classiques = concern de RENDU, ≡ natif).
    // SOURCELESS (H/L/C). Parité pleine (arithmétique par barre, na propage des deux côtés). rec 7×PRICE.
    if (name === 'pivotStandard') {
      if (args.length !== 0) return this.unsup(e, 'pivotStandard ne prend aucun argument (lit high/low/close)');
      const H = this.srcNode('high', e), L = this.srcNode('low', e), p = this.srcNode('hlc3', e);
      const bin = (o: '+' | '-' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const two = this.cst(2, e);
      const range = bin('-', H, L);
      const r1 = bin('-', bin('*', two, p), L), s1 = bin('-', bin('*', two, p), H);
      const r2 = bin('+', p, range), s2 = bin('-', p, range);
      const r3 = bin('+', H, bin('*', two, bin('-', p, L))), s3 = bin('-', L, bin('*', two, bin('-', H, p)));
      return this.recordNode(['p', 'r1', 's1', 'r2', 's2', 'r3', 's3'], [p, r1, s1, r2, s2, r3, s3], e);
    }

    // fiftyTwoWeek(n?) : { high: highest(high,n), low: lowest(low,n) }, défaut 365 (le nom EST la fenêtre — quotidien
    // crypto 7j/7). SOURCELESS (high/low). HÉRITE williamsR (highest/lowest full-window ; natif deque NaN-ignorante
    // recouvre tout de suite sur trou high/low). rec 2×PRICE.
    if (name === 'fiftyTwoWeek') {
      if (args.length > 1) return this.unsup(e, 'fiftyTwoWeek attend (période?) — lit high/low');
      let nD = this.cst(365, e);
      if (args.length === 1) { const r = this.expr(args[0].value, env); if (r === null) return null; const p = this.periodArg(r, args[0], 'fiftyTwoWeek'); if (p === null) return null; nD = p; }
      const upper = this.node({ op: 'kernel', id: 'highest', field: null }, [this.srcNode('high', e)], e, 'warmup', [nD]);
      const lower = this.node({ op: 'kernel', id: 'lowest', field: null }, [this.srcNode('low', e)], e, 'warmup', [nD]);
      return this.recordNode(['high', 'low'], [upper, lower], e);
    }

    // chandeKrollStop(n, mult, q) : passe 1 : ph = highest(H,n) − mult·atr(n), pl = lowest(L,n) + mult·atr(n)
    // (atr = smma(trueRange, n)) ; passe 2 : { short: highest(ph, q), long: lowest(pl, q) }. La passe 2 native EXIGE
    // la fenêtre toute-finie (cnt===smooth) ⇒ ≡ full-window flux EXACT ; la passe 1 HÉRITE williamsR (deque native
    // NaN-ignorante sur H/L). SOURCELESS (H/L/C). (période, mult, lissage) REQUIS (natif sans défaut). rec 2×PRICE.
    if (name === 'chandeKrollStop') {
      if (args.length !== 3) return this.unsup(e, 'chandeKrollStop attend (période, mult, lissage) — lit high/low/close');
      const rn = this.expr(args[0].value, env), rm = this.expr(args[1].value, env), rq = this.expr(args[2].value, env);
      if (rn === null || rm === null || rq === null) return null;
      const nD = this.periodArg(rn, args[0], 'chandeKrollStop'); if (nD === null) return null;
      if (this.nodes[rm].o.op !== 'const' && this.nodes[rm].o.op !== 'input') return this.unsup(args[1], 'mult de chandeKrollStop ni const ni input dans la tranche');
      const qD = this.periodArg(rq, args[2], 'chandeKrollStop'); if (qD === null) return null;
      const bin = (o: '+' | '-' | '*', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const atr = this.node({ op: 'kernel', id: 'smma', field: null }, [this.trueRangeNode(e)], e, 'warmup', [nD]);
      const band = bin('*', rm, atr); // mult·atr
      const ph = bin('-', this.node({ op: 'kernel', id: 'highest', field: null }, [this.srcNode('high', e)], e, 'warmup', [nD]), band);
      const pl = bin('+', this.node({ op: 'kernel', id: 'lowest', field: null }, [this.srcNode('low', e)], e, 'warmup', [nD]), band);
      const short = this.node({ op: 'kernel', id: 'highest', field: null }, [ph], e, 'warmup', [qD]);
      const long = this.node({ op: 'kernel', id: 'lowest', field: null }, [pl], e, 'warmup', [qD]);
      return this.recordNode(['long', 'short'], [long, short], e);
    }

    // mfi(n?) : TP=hlc3, MF=TP·V ; up = TP>TP[1] ? MF : 0, dn = TP<TP[1] ? MF : 0 (TP inchangé EXCLU, canon) ;
    // pos=Σ(up,n), neg=Σ(dn,n) ; (pos+neg)<1e-15 → 50 ; neg<1e-15 → 100 ; sinon 100 − 100/(1+pos/neg). Défaut 14
    // (canon « RSI du volume », ≡ williamsR/atr). up/dn na@bar0 via delay ⇒ 1ʳᵉ sortie à n (≡ natif). HÉRITE
    // williamsR sur trou (Σ full-window na ; natif rescan saute les comparaisons NaN et recouvre — un trou de V
    // seul avec neg=0 donnerait aussi natif 100 / flux na, même classe). SOURCELESS (H/L/C/V). osc(0,100).
    if (name === 'mfi') {
      if (args.length > 1) return this.unsup(e, 'mfi attend (période?) — lit high/low/close/volume');
      let nD = this.cst(14, e);
      if (args.length === 1) { const r = this.expr(args[0].value, env); if (r === null) return null; const p = this.periodArg(r, args[0], 'mfi'); if (p === null) return null; nD = p; }
      const tp = this.srcNode('hlc3', e);
      const mf = this.node({ op: 'bin', o: '*' }, [tp, this.srcNode('volume', e)], e, 'propagate');
      const tpY = this.node({ op: 'delay', n: 1 }, [tp], e, 'warmup');
      const z = this.cst(0, e);
      const cmp = (o: '<' | '>', l: number, r: number): number => this.node({ op: 'cmp', o }, [l, r], e, 'propagate');
      const sum = (s: number): number => this.node({ op: 'kernel', id: 'sum', field: null }, [s], e, 'warmup', [nD]);
      const pos = sum(this.node({ op: 'select' }, [cmp('>', tp, tpY), mf, z], e, 'propagate'));
      const neg = sum(this.node({ op: 'select' }, [cmp('<', tp, tpY), mf, z], e, 'propagate'));
      const bin = (o: '+' | '-' | '/', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const c100 = this.cst(100, e);
      const ratio = bin('-', c100, bin('/', c100, bin('+', this.cst(1, e), bin('/', pos, neg))));
      const flat = cmp('<', bin('+', pos, neg), this.cst(1e-15, e));
      const noNeg = cmp('<', neg, this.cst(1e-15, e));
      return this.node({ op: 'select' }, [flat, this.cst(50, e), this.node({ op: 'select' }, [noNeg, c100, ratio], e, 'propagate')], e, 'propagate');
    }

    // eom(n?, échelle?) : EMV1 = V<1e-9 ? 0 : Δhl2·(H−L)·échelle/V, puis sma(EMV1, n) — défauts natifs 14/10000.
    // raw[0]=NaN natif (boucle dès 1, MÊME si V[0]<1e-9) ⇒ mask barZero (delay(0,1)). Parité pleine ailleurs
    // (V na → cmp na → select na ≡ ternaire natif NaN ; sma full-window ≡). SOURCELESS (H/L/V). P²/V.
    if (name === 'eom') {
      if (args.length > 2) return this.unsup(e, 'eom attend (période?, échelle?) — lit high/low/volume');
      let nD = this.cst(14, e), scD = this.cst(10000, e);
      if (args.length >= 1) { const r = this.expr(args[0].value, env); if (r === null) return null; const p = this.periodArg(r, args[0], 'eom'); if (p === null) return null; nD = p; }
      if (args.length === 2) {
        const r = this.expr(args[1].value, env); if (r === null) return null;
        if (this.nodes[r].o.op !== 'const' && this.nodes[r].o.op !== 'input') return this.unsup(args[1], 'échelle de eom ni const ni input dans la tranche');
        scD = r;
      }
      const H = this.srcNode('high', e), L = this.srcNode('low', e), V = this.srcNode('volume', e);
      const hl2 = this.srcNode('hl2', e);
      const bin = (o: '+' | '-' | '*' | '/', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const dm = bin('-', hl2, this.node({ op: 'delay', n: 1 }, [hl2], e, 'warmup'));
      const body = bin('/', bin('*', bin('*', dm, bin('-', H, L)), scD), V);
      const guard = this.node({ op: 'cmp', o: '<' }, [V, this.cst(1e-9, e)], e, 'propagate');
      const per = this.node({ op: 'select' }, [guard, this.cst(0, e), body], e, 'propagate');
      const barZero = this.node({ op: 'delay', n: 1 }, [this.cst(0, e)], e, 'warmup'); // na@bar0 (raw[0]=NaN natif), 0 sinon
      const raw = bin('+', per, barZero);
      return this.node({ op: 'kernel', id: 'sma', field: null }, [raw], e, 'warmup', [nD]);
    }

    // chopZone(n?) : angle signé (°) de la pente de l'EMA(n), défaut 34 (canon TV : ema34 + HH/LL sur 30 barres
    // FIXES). slope = Δema·((25/range)·LL)/hlc3, angle = atan(slope)·180/π (atan = math node dét-routé) ; garde
    // (range<1e-9 OU hlc3<1e-9) → 0. Le 0 est MASQUÉ par Δema·0 (na tant que l'EMA n'est pas chaude : le natif
    // vérifie ema[i]/ema[i−1] AVANT isZero — un select nu renverrait 0 pendant le warm-up sur données plates).
    // HÉRITE williamsR sur les 30 barres HH/LL, DEUX faces : (a) trou high/low → flux na 30 barres, deque native
    // NaN-ignorante recouvre (fenêtre toute-NaN native → range −Inf → 0, flux → na) ; (b) DÉBUT DE SÉRIE : la deque
    // native CLAMPE la fenêtre (sorties dès n), flux full-window attend la 30ᵉ barre ⇒ 1ʳᵉ sortie = max(n, 29)
    // (n < 29 → 29−n barres na en plus ; n=34 canon : invisible). SOURCELESS (H/L/C). ANGLE.
    if (name === 'chopZone') {
      if (args.length > 1) return this.unsup(e, 'chopZone attend (période?) — lit high/low/close');
      let nD = this.cst(34, e);
      if (args.length === 1) { const r = this.expr(args[0].value, env); if (r === null) return null; const p = this.periodArg(r, args[0], 'chopZone'); if (p === null) return null; nD = p; }
      const bin = (o: '+' | '-' | '*' | '/', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const emaC = this.node({ op: 'kernel', id: 'ema', field: null }, [this.srcNode('close', e)], e, 'warmup', [nD]);
      const de = bin('-', emaC, this.node({ op: 'delay', n: 1 }, [emaC], e, 'warmup')); // Δema (na ⟺ ema[i] ou ema[i−1] na, ≡ garde native)
      const hh = this.node({ op: 'kernel', id: 'highest', field: null }, [this.srcNode('high', e)], e, 'warmup', [this.cst(30, e)]);
      const ll = this.node({ op: 'kernel', id: 'lowest', field: null }, [this.srcNode('low', e)], e, 'warmup', [this.cst(30, e)]);
      const range = bin('-', hh, ll);
      const avg = this.srcNode('hlc3', e);
      const span = bin('*', bin('/', this.cst(25, e), range), ll); // (25/range)·LL (assoc native exacte)
      const slope = bin('/', bin('*', de, span), avg);
      const angle = bin('*', this.node({ op: 'math', fn: 'atan' }, [slope], e, 'propagate'), this.cst(180 / Math.PI, e));
      const guard = this.node({ op: 'logic', o: 'or' }, [this.node({ op: 'cmp', o: '<' }, [range, this.cst(1e-9, e)], e, 'propagate'), this.node({ op: 'cmp', o: '<' }, [avg, this.cst(1e-9, e)], e, 'propagate')], e, 'propagate');
      const zeroMasked = bin('*', this.node({ op: 'math', fn: 'abs' }, [de], e, 'propagate'), this.cst(0, e)); // 0 gaté par la chaleur de l'EMA (|Δema| : un Δema epsilon-négatif donnerait −0, le natif écrit +0 ; pas de règle x·0→0 : O0≡O3 sûr)
      return this.node({ op: 'select' }, [guard, zeroMasked, angle], e, 'propagate');
    }

    // accumulativeSwingIndex(T?) : ASI de Wilder = cum(SI). N=(C−Cy)+0.5(C−O)+0.25(Cy−Oy) ; K=max(|H−Cy|,|L−Cy|) ;
    // R en 3 cas (hcY/lcY/hl dominant) ; SI = |R|>1e-12 ? 50·(N/R)·(K/T) : 0. T=limitMove (défaut 1 natif ; const ≤0
    // → ErrArg, input ≤0 → na partout ≡ natif all-NaN). Le natif init `asi` À CHAUD sans garde na : un trou de
    // H/L/Cy/Oy → R na → ternaire faux → SI=0 (l'ASI STALE est réimprimé) ; le kernel cum ABSORBE le na (imprime le
    // carry, A8) ⇒ SI na → carry réimprimé, MÊME rendu — et bar0 (out[0]=NaN natif, cum imprimerait 0) est restauré
    // par + barZero APRÈS le cum. SEUL écart (classe UO, flux + robuste) : C/O na avec R FINI (trou partiel) → natif
    // SI=NaN EMPOISONNE le cumul pour toujours, flux absorbe et REPREND. Le max de K ABSORBE na — sûr : R fini ⟹
    // H/L/Cy/Oy finis ⟹ hcY/lcY finis (l'absorb ne peut « choisir » que dans une branche morte). SOURCELESS (O/H/L/C). NUM.
    if (name === 'accumulativeSwingIndex') {
      if (args.length > 1) return this.unsup(e, 'accumulativeSwingIndex attend (limitMove?) — lit open/high/low/close');
      let tD = this.cst(1, e);
      if (args.length === 1) {
        const r = this.expr(args[0].value, env); if (r === null) return null;
        const o = this.nodes[r].o;
        if (o.op !== 'const' && o.op !== 'input') return this.unsup(args[0], 'limitMove de accumulativeSwingIndex ni const ni input dans la tranche');
        if (o.op === 'const' && !(o.v > 0)) { this.err('ErrArg', args[0], `limitMove de accumulativeSwingIndex : > 0 exigé (natif : T ≤ 0 → tout-NaN) — reçu ${o.v}`); return null; }
        tD = r;
      }
      const O = this.srcNode('open', e), H = this.srcNode('high', e), L = this.srcNode('low', e), C = this.srcNode('close', e);
      const Cy = this.node({ op: 'delay', n: 1 }, [C], e, 'warmup'), Oy = this.node({ op: 'delay', n: 1 }, [O], e, 'warmup');
      const bin = (o: '+' | '-' | '*' | '/', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const abs = (y: number): number => this.node({ op: 'math', fn: 'abs' }, [y], e, 'propagate');
      const hcY = abs(bin('-', H, Cy)), lcY = abs(bin('-', L, Cy)), hl = bin('-', H, L);
      const K = this.node({ op: 'math', fn: 'max' }, [hcY, lcY], e, 'absorb'); // A8 (sûr : lu seulement si R fini)
      const cyoy = bin('*', this.cst(0.25, e), abs(bin('-', Cy, Oy)));
      const ge = (l: number, r: number): number => this.node({ op: 'cmp', o: '>=' }, [l, r], e, 'propagate');
      const and = (a: number, b: number): number => this.node({ op: 'logic', o: 'and' }, [a, b], e, 'propagate');
      const half = this.cst(0.5, e);
      const rA = bin('+', bin('-', hcY, bin('*', half, lcY)), cyoy);
      const rB = bin('+', bin('-', lcY, bin('*', half, hcY)), cyoy);
      const rC = bin('+', hl, cyoy);
      const R = this.node({ op: 'select' }, [and(ge(hcY, lcY), ge(hcY, hl)), rA, this.node({ op: 'select' }, [and(ge(lcY, hcY), ge(lcY, hl)), rB, rC], e, 'propagate')], e, 'propagate');
      const num = bin('+', bin('+', bin('-', C, Cy), bin('*', half, bin('-', C, O))), bin('*', this.cst(0.25, e), bin('-', Cy, Oy)));
      const siVal = bin('*', bin('*', this.cst(50, e), bin('/', num, R)), bin('/', K, tD));
      const z = this.cst(0, e);
      const si = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '>' }, [abs(R), this.cst(1e-12, e)], e, 'propagate'), siVal, z], e, 'propagate');
      const barZero = this.node({ op: 'delay', n: 1 }, [z], e, 'warmup'); // na@bar0 (out[0]=NaN natif), 0 sinon — APRÈS le cum (qui absorbe)
      const body = bin('+', this.node({ op: 'kernel', id: 'cum', field: null }, [si], e, 'warmup'), barZero);
      if (this.nodes[tD].o.op !== 'input') return body;
      const badT = this.node({ op: 'cmp', o: '<=' }, [tD, z], e, 'propagate'); // input : T ≤ 0 au runtime → na partout (natif all-NaN)
      return this.node({ op: 'select' }, [badT, this.cst(NaN, e), body], e, 'propagate');
    }

    // ── catalogue C-owner : absents du natif, définition tranchée par l'owner (2026-07-08) ──

    // ulcerIndex(x, n?) : Ulcer Index de Peter Martin (1987)/StockCharts — √(sma(dd², n)), dd = (100·(x − hh))/hh,
    // hh = highest(x, n). ABSENT du natif (référence = modèle f64 pur des tests, pas un « ≈ natif »). Décision
    // owner : canon StockCharts UNE période (lookback = lissage), défaut 14, SÉRIE-arg (close par usage). Kind
    // osc(0, ∞) : le ≥ 0 tient par le CLAMP msq→0 ci-dessous (la moyenne de carrés est ≥ 0 en réel mais le
    // kernel télescope un ε négatif sur fenêtre plate) ; le ≤ 100 du canon ne tient que sur
    // série POSITIVE (x ≤ hh ⇒ dd ≤ 0 exige hh > 0 — sur une série signée hh < 0 rend dd ≥ 0 NON borné, l'UI
    // peut dépasser 100 : kind borné = UNSOUND, revue C). HÉRITE williamsR (highest full-window). hh → 0 :
    // dd → ±Inf/na = invariant flux « ±Inf = trou » (pas de garde canon — l'UI canonique vit sur des prix).
    // Scale-invariant : UI(2x) ≡ UI(x) à l'octet.
    if (name === 'ulcerIndex') {
      if (args.length < 1 || args.length > 2) return this.unsup(e, 'ulcerIndex attend (série, période?)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      let nD = this.cst(14, e);
      if (args.length === 2) { const r = this.expr(args[1].value, env); if (r === null) return null; const p = this.periodArg(r, args[1], 'ulcerIndex'); if (p === null) return null; nD = p; }
      const bin = (o: '-' | '*' | '/', l: number, r: number): number => this.node({ op: 'bin', o }, [l, r], e, 'propagate');
      const hh = this.node({ op: 'kernel', id: 'highest', field: null }, [x], e, 'warmup', [nD]);
      const dd = bin('/', bin('*', this.cst(100, e), bin('-', x, hh)), hh);
      const msq = this.node({ op: 'kernel', id: 'sma', field: null }, [bin('*', dd, dd)], e, 'warmup', [nD]);
      // CLAMP msq à 0 (revue C passe-B HIGH) : la somme du kernel sma est TÉLESCOPIQUE ré-ancrée — sur une
      // fenêtre de dd² tous nuls (plateau, plus-haut roulant : dd = 0 PAR CONSTRUCTION aux sommets) l'annulation
      // laisse un ε NÉGATIF (~−1e-36) ⇒ sqrt(−ε) = NaN FANTÔME (mesuré sur toutes les graines à 30k barres).
      // select (PAS math.max : il ABSORBERAIT le na du warm-up en 0). Précédent : clamp stdev vv<0.
      const z = this.cst(0, e);
      const msqC = this.node({ op: 'select' }, [this.node({ op: 'cmp', o: '<' }, [msq, z], e, 'propagate'), z, msq], e, 'propagate');
      return this.node({ op: 'math', fn: 'sqrt' }, [msqC], e, 'propagate');
    }

    // returns(x, n?) : LOG-returns ln(x/x[n]) (décision owner — distinct de roc [le simple % existe déjà],
    // additif, standard vol/stats). Garde 0 < x < ∞ ET 0 < x[n] < ∞ sinon na : le SIGNE est le miroir du logret
    // de historicalVolatility ; la FINITUDE est ADDITIONNELLE (revue C passe-B MED : +Inf > 0 passe la garde de
    // signe ⇒ log(±Inf/x) = ±Inf FUYAIT au sink — histVol ne fuit pas car son kernel stdev AVAL absorbe les
    // non-finis, returns n'a pas de kernel aval). n CONST (delay à indice const, ≡ roc), défaut 1. ln = math
    // node dét-routé. ABSENT du natif (référence = modèle f64 pur des tests). OSC_FULL (centré 0).
    // Scale-invariant : r(2x) ≡ r(x).
    if (name === 'returns') {
      if (args.length < 1 || args.length > 2) return this.unsup(e, 'returns attend (série, période?)');
      const x = this.expr(args[0].value, env); if (x === null) return null;
      let nc = 1;
      if (args.length === 2) {
        const r = this.expr(args[1].value, env); if (r === null) return null;
        const p = this.periodArg(r, args[1], 'returns', true); if (p === null) return null; // CONST-only (delay, ≡ roc)
        nc = this.constOf(p)!;
      }
      const lag = this.node({ op: 'delay', n: nc }, [x], e, 'warmup');
      const inRange = (v: number): number => this.node({ op: 'logic', o: 'and' }, [
        this.node({ op: 'cmp', o: '>' }, [v, this.cst(0, e)], e, 'propagate'),
        this.node({ op: 'cmp', o: '<' }, [v, this.cst(Infinity, e)], e, 'propagate'),
      ], e, 'propagate');
      const ratio = this.node({ op: 'select' }, [inRange(x), this.node({ op: 'select' }, [inRange(lag), this.node({ op: 'bin', o: '/' }, [x, lag], e, 'propagate'), this.cst(NaN, e)], e, 'propagate'), this.cst(NaN, e)], e, 'propagate');
      // garde le RATIO aussi (revue C passe-C MED) : deux entrées FINIES positives peuvent déborder le / —
      // ratio → +Inf (saut > ~308 ordres de grandeur) ou underflow → +0 ⇒ log = ±Inf fuirait au sink
      const safe = this.node({ op: 'select' }, [inRange(ratio), ratio, this.cst(NaN, e)], e, 'propagate');
      return this.node({ op: 'math', fn: 'log' }, [safe], e, 'propagate');
    }

    // roc (Rate of Change) : (x − x[n]) / x[n] · 100, garde |x[n]| < 1e-6 → 0 (natif). x[n] = delay à
    // indice CONST ⇒ période CONST en v1 (un input rendrait le delay à indice non-const). Pointwise (pas de
    // récurrence) ⇒ seul écart au natif = store f32 vs f64. na avant la barre n (delay na ⇒ cmp na ⇒ select na).
    if (name === 'roc') {
      if (args.length !== 2) return this.unsup(e, 'roc attend (série, période)');
      const x = this.expr(args[0].value, env);
      const nD = this.expr(args[1].value, env);
      if (x === null || nD === null) return null;
      const nv = this.nodes[nD];
      if (nv.o.op !== 'const' || !Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax) {
        this.err('ErrArg', args[1], `période de roc : entier CONST 0 < n ≤ ${this.nMax} exigé (v1 : x[n] = delay à indice const, pas d'input) — reçu ${nv.o.op === 'const' ? nv.o.v : nv.o.op}`);
        return null;
      }
      return this.rocNode(x, nv.o.v, e); // helper partagé (roc + coppock/chaikinVolatility)
    }

    // kernel de la tranche
    if (name !== null && KERNELS[name]) {
      const spec = KERNELS[name];
      // D17 (invariant « opt ⟺ défaut de lowering ») : défauts de PÉRIODE canoniques —
      // SSOT = src/indicators/registry.ts (maEntry/defaults) — câblés au call-site : la
      // sig promettait l'appel minimal (période opt), le kernel l'exigeait ⇒ unsup
      // menteur. La période est le PREMIER paramDep ; useDefault ⇒ aucun param fourni.
      const defPeriod = PERIOD_DEFAULTS[name]; // (les compositions dema/tema/hma/bbw* ont leurs routes dédiées — jamais ce bloc)
      const useDefault = defPeriod !== undefined && args.length === spec.minArgs - 1;
      if ((useDefault ? args.length + 1 : args.length) < spec.minArgs || args.length > spec.maxArgs) {
        return this.unsup(e, `${name} : arité hors tranche`);
      }
      const deps: number[] = [];
      const paramDeps: number[] = [];
      for (let i = 0; i < args.length; i++) {
        const v = this.expr(args[i].value, env);
        if (v === null) return null;
        if (spec.series.includes(i)) deps.push(v);
        else {
          const nv = this.nodes[v];
          if (nv.o.op !== 'const' && nv.o.op !== 'input') {
            return this.unsup(args[i], `paramètre de ${name} ni const ni input dans la tranche`);
          }
          const isLen = !(spec.freeParams ?? []).includes(paramDeps.length);
          if (isLen && nv.o.op === 'const' && (!Number.isInteger(nv.o.v) || nv.o.v <= 0 || nv.o.v > this.nMax)) {
            this.err('ErrArg', args[i], `longueur de ${name} : entier 0 < n ≤ ${this.nMax} exigé — reçu ${nv.o.v}`);
            return null;
          }
          paramDeps.push(v);
        }
      }
      if (useDefault) paramDeps.push(this.cst(defPeriod, e)); // D17 : période canonique
      return this.node({ op: 'kernel', id: name, field: null }, deps, e, 'warmup', paramDeps);
    }

    // (def-precedence D9 : le def-inline vit désormais AVANT les couleurs/math-nus/
    // catalogues/KERNELS — voir le bloc après `series`. Un nom AVEC def ne descend jamais
    // jusqu'ici ; ce point terminal ne voit que des noms builtin hors tranche ou inconnus.)
    // P1-a fns : APPELER un nom est une CONSOMMATION — un bind-fn ÉCHOUÉ (if mixte…) rend
    // ses causes différées réelles ICI (le miroir du chemin Ident ; sinon la cause primaire
    // était avalée et seul « appel hors tranche » parlait).
    if (name !== null) {
      const failedC = this.failedBinds.get(name);
      if (failedC) {
        this.unsupported.push(...failedC);
        if (!this.inProbe) for (const [k, v] of this.failedBinds) if (v === failedC) this.failedBinds.delete(k);
      }
    }
    return this.unsup(e, `appel « ${name ?? '?' } » hors tranche`);
  }

  /** #8.2 own-HTF (T7-item8 §6/§3d) : reconnaître un opérande @ ENVELOPPÉ live() — la forme
   * sanctionnée `e @ live(tf("1h"))` (ref-forme : clockOperand parse IDENT(args) — la
   * « réalité de grammaire » d'infer §3d) et sa parenthésée `e @ (live(tf("1h")))`
   * (expr-forme). Rend le TOKEN du `tf(<string LITTÉRALE>)` interne — le même token que
   * `@ "1h"`, l'interim closed-bucket #8.2 ; null hors-forme (le caller garde l'unsup
   * « clock non-token » INCHANGÉ : renko/pnf/range, tf nu non-live, tf(k) lié, clock-valeur —
   * la tranche d'avant, byte-au-même). Un `def live` / `def tf` utilisateur garde son nom
   * (jamais la route host — miroir def-precedence des 2 étages ; l'infer rejette déjà ces
   * formes en amont, la garde ici est la ceinture dag-forcé). */
  private liveClockToken(operand: ClockOperand): string | null {
    if (this.defs.has('live')) return null;
    let inner: Expr | null = null;
    if (operand.tag === 'ref' && operand.name === 'live' && operand.args !== null
      && operand.args.length === 1 && operand.args[0].label === null) {
      inner = operand.args[0].value;
    } else if (operand.tag === 'expr') {
      let x = operand.expr;
      while (x.kind === 'Paren' && x.items.length === 1 && x.items[0].rangeTo === null) x = x.items[0].value; // dégroupage (idiome svOf)
      if (x.kind === 'Call' && x.callee.kind === 'Ident' && x.callee.name === 'live'
        && x.args.length === 1 && x.args[0].label === null) {
        inner = x.args[0].value;
      }
    }
    if (inner === null) return null;
    if (inner.kind === 'Call' && inner.callee.kind === 'Ident' && inner.callee.name === 'tf' && !this.defs.has('tf')
      && inner.args.length === 1 && inner.args[0].label === null && inner.args[0].value.kind === 'String') {
      return inner.args[0].value.value;
    }
    return null; // live(renko(2)) / live(tf(k)) / live(clock-valeur) / live(live(tf)) imbriqué (r1-B2,
    // infer-CLEAN par idempotence mais SANS récursion ici — fail-safe) : hors tranche v1 (consigné)
  }

  private bindPat(pat: LetPat, v: number, env: Map<string, number>, at: { from: number; to: number }): boolean {
    if (pat.tag === 'ident') {
      env.set(pat.name, v);
      return true;
    }
    // destructure d'un record (composition : {u,m,l} = keltner(…)) OU kernel-record ({macd, hist} = macd(close)) —
    // projField résout : record → dep du champ (lowering) ; kernel → nœud proj runtime.
    const o = this.nodes[v].o;
    if (o.op === 'record' || ((o.op === 'kernel' || o.op === 'gkernel') && o.field === null && KERNELS[o.id]?.fields) || ((o.op === 'scan' || o.op === 'gscan') && o.fields)) {
      for (const f of pat.fields) {
        const p = this.projField(v, f, at);
        if (p === null) return false; // projField a déjà émis le diag (champ absent)
        env.set(f, p);
      }
      return true;
    }
    this.unsup(at, 'destructure hors record / kernel-record dans la tranche');
    return false;
  }

  // ── statements ──

  private stmtLabel(label: Expr | null): string | null {
    return label && label.kind === 'String' ? label.value : null;
  }

  private kindOf(e: Expr): Kind | undefined {
    return this.ann.get(e)?.kind;
  }

  /** R23-Z2 : routage vec/variant PER-APPEL — le 2ᵉ lecteur de la classe R22. `ann.kind` est
   * par-OBJET-AST (dernière-écriture-gagne ; le contrat d'infer exige des consommateurs
   * top-level et une re-dérivation dans les corps inlinés — contrat que le DAG violait).
   * Dans un corps de def — le SEUL AST abaissé plusieurs fois — l'ann peut porter le kind
   * d'un AUTRE inline : bundle pris pour scalaire ⇒ le lowering émettait un dag PROPRE à op
   * `record` survivant (validate le déclare forgé, 3 moteurs !ok — violation 4-voies) ;
   * scalaire pris pour bundle ⇒ sur-rejet d'une forme prouvée, dépendant de l'ORDRE des
   * appels. La vérité per-appel est la STRUCTURE du nœud VIF, dont les marqueurs sont
   * INFABRICABLES en record de composition (variant : champ 0 `_tag@…` ; vec : champs
   * `0,1,…` — un identifiant ne commence ni par un chiffre ni par `_tag@` ; le vec VIDE est
   * rejeté en amont « vec vide » donc fields[0] existe) : en corps de def elle répond À LA
   * PLACE de l'ann ; top-level (objet abaissé une fois), l'ann reste la vérité — le
   * comportement scellé Z3/Z4 est byte-identique hors corps de def. */
  private bundleRouteOf(e: Expr, node: number): 'vec' | 'variant' | 'record' | 'other' {
    if (this.defStack.length === 0) {
      const k = this.ann.get(e)?.kind?.k;
      return k === 'vec' || k === 'variant' || k === 'record' ? k : 'other';
    }
    const o = this.nodes[node].o;
    if (o.op === 'record') {
      if (o.fields.length === 0) return 'other';
      if (o.fields[0].startsWith(TAG_FIELD)) return 'variant';
      return o.fields[0] === '0' ? 'vec' : 'record';
    }
    return this.isBundleNode(node) ? 'record' : 'other'; // kernel/gkernel/scan/gscan à champs = records de composition
  }

  /** overrides authorés d'un bloc plot/fill/mark (§3.2.6 règle 6) — la validité a déjà été
   * gatée par l'inférence (même collector) ; undefined quand vide ⇒ sink byte-identique. */
  private presentOf(style: BlockItem[] | null): PresentOverride | undefined {
    if (!style) return undefined;
    const { present } = collectPresentOverrides(style);
    return Object.keys(present).length ? present : undefined;
  }

  /** Builders d'ops partagés (couleur dynamique §14b C/C-dyn) liés à un site `at` : K(const), B(bin),
   * MF(math), NEG, C(cmp), S(select), byte(dépack canal floor/%256 ≡ &255), clampSel(clamp par SELECT
   * — `na` PROPAGE, jamais min/max qui l'absorberaient A8), clamp8(round ties-to-even de clampSel[0,255]
   * ≡ clamp8 TS/WASM), pack(repack 0xRRGGBBAA arithmétique). Partagés par colorMix ET colorCtor. */
  private colorOps(at: { from: number; to: number }) {
    const K = (v: number): number => this.cst(v, at);
    const B = (o: '+' | '-' | '*' | '/' | '%', x: number, y: number): number => this.node({ op: 'bin', o }, [x, y], at, 'propagate');
    const MF = (fn: string, ...xs: number[]): number => this.node({ op: 'math', fn }, xs, at, 'propagate');
    const NEG = (x: number): number => this.node({ op: 'neg' }, [x], at, 'propagate');
    const C = (o: '<' | '>' | '<=' | '==', x: number, y: number): number => this.node({ op: 'cmp', o }, [x, y], at, 'propagate');
    const S = (c: number, t: number, f: number): number => this.node({ op: 'select' }, [c, t, f], at, 'propagate');
    const byte = (cN: number, shift: number): number => B('%', MF('floor', B('/', cN, K(shift))), K(256));
    const clampSel = (x: number, lo: number, hi: number): number => S(C('<', x, K(lo)), K(lo), S(C('>', x, K(hi)), K(hi), x));
    const clamp8 = (x: number): number => MF('round', clampSel(x, 0, 255));
    const pack = (r: number, g: number, b: number, a: number): number => B('+', B('+', B('+', B('*', r, K(0x1000000)), B('*', g, K(0x10000))), B('*', b, K(0x100))), a);
    return { K, B, MF, NEG, C, S, byte, clampSel, clamp8, pack };
  }

  /** Builders OKLab PARTAGÉS (§14b C/§3) — le pipeline perceptuel en SOUS-GRAPHE d'ops existantes
   * (dépack floor/% → gamma/cbrt pow → matrices → repack), MIROIR EXACT de color-value.ts. Factorisé
   * de colorMix pour être réutilisé par colorLighten (lighten/darken) SANS dupliquer les matrices
   * Ottosson ; la gate I7 + les vecteurs byte-exacts de color.test.mjs prouvent l'invariance. `lin` =
   * canal sRGB→linéaire ; `toLab` = RGB linéaire→OKLab ; `fromLab` = OKLab→canaux sRGB8 clamp8és. */
  private oklabOps(at: { from: number; to: number }) {
    const { K, B, MF, NEG, C, S, byte, clamp8 } = this.colorOps(at);
    const s2l = (c: number): number => S(C('<=', c, K(0.04045)), B('/', c, K(12.92)), MF('pow', B('/', B('+', c, K(0.055)), K(1.055)), K(2.4)));
    const l2s = (c: number): number => S(C('<=', c, K(0.0031308)), B('*', K(12.92), c), B('-', B('*', K(1.055), MF('pow', c, K(1 / 2.4))), K(0.055)));
    const cbrt = (x: number): number => S(C('<', x, K(0)), NEG(MF('pow', NEG(x), K(1 / 3))), MF('pow', x, K(1 / 3))); // impair
    const row = (m0: number, m1: number, m2: number, x: number, y: number, z: number): number => B('+', B('+', B('*', K(m0), x), B('*', K(m1), y)), B('*', K(m2), z));
    const lin = (cN: number, shift: number): number => s2l(B('/', byte(cN, shift), K(255)));
    const toLab = (r: number, g: number, b: number): [number, number, number] => {
      const l = cbrt(row(0.4122214708, 0.5363325363, 0.0514459929, r, g, b));
      const m = cbrt(row(0.2119034982, 0.6806995451, 0.1073969566, r, g, b));
      const s = cbrt(row(0.0883024619, 0.2817188376, 0.6299787005, r, g, b));
      return [row(0.2104542553, 0.7936177850, -0.0040720468, l, m, s), row(1.9779984951, -2.4285922050, 0.4505937099, l, m, s), row(0.0259040371, 0.7827717662, -0.8086757660, l, m, s)];
    };
    // `row` sort du clos : H-b réutilise la MÊME combinaison linéaire ((m0·x + m1·y) + m2·z)
    // pour la luminance WCAG — associativité partagée avec les matrices Ottosson, donc avec
    // le jumeau TS, donc byte-identique (gate I7). Jamais une seconde formule.
    const cube = (x: number): number => B('*', B('*', x, x), x);
    const fromLab = (L: number, la: number, lb: number): [number, number, number] => {
      const l_ = B('+', B('+', L, B('*', K(0.3963377774), la)), B('*', K(0.2158037573), lb));
      const m_ = B('-', B('-', L, B('*', K(0.1055613458), la)), B('*', K(0.0638541728), lb));
      const s_ = B('-', B('-', L, B('*', K(0.0894841775), la)), B('*', K(1.2914855480), lb));
      const ll = cube(l_), mm = cube(m_), ss = cube(s_);
      return [
        clamp8(B('*', l2s(row(4.0767416621, -3.3077115913, 0.2309699292, ll, mm, ss)), K(255))),
        clamp8(B('*', l2s(row(-1.2684380046, 2.6097574011, -0.3413193965, ll, mm, ss)), K(255))),
        clamp8(B('*', l2s(row(-0.0041960863, -0.7034186147, 1.7076147010, ll, mm, ss)), K(255))),
      ];
    };
    return { lin, toLab, fromLab, row };
  }

  /** Builders OKLCH (H-a.1) — la forme POLAIRE d'OKLab, par-dessus `oklabOps`. MIROIR EXACT des
   * jumeaux TS (`toLch`/`fromLch`, color-value.ts) : mêmes constantes DEG/RAD IMPORTÉES (jamais
   * ré-écrites ici — une seconde π/180 serait une seconde vérité), même ordre d'opérations, donc
   * const-fold ≡ dynamique à l'octet et interp ≡ WASM gratis (gate I7). `sqrt` NATIF (IEEE-exact,
   * non banni) ; `atan2`/`cos`/`sin` routent la libm det-math épinglée, comme `pow`. */
  private oklchOps(at: { from: number; to: number }) {
    const { K, B, MF, C, S, byte, clampSel, clamp8, pack } = this.colorOps(at);
    const { lin, toLab, fromLab } = this.oklabOps(at);
    /** ((h % 360) + 360) % 360 — le wrap du jumeau TS, verbatim. */
    const wrap360 = (h: number): number => B('%', B('+', B('%', h, K(360)), K(360)), K(360));
    /** couleur u32 → [L, C, h°]. */
    const toLch = (cN: number): [number, number, number] => {
      const lab = toLab(lin(cN, 0x1000000), lin(cN, 0x10000), lin(cN, 0x100));
      const a = lab[1], b = lab[2];
      return [lab[0], MF('sqrt', B('+', B('*', a, a), B('*', b, b))), wrap360(B('*', MF('atan2', b, a), K(DEG)))];
    };
    /** [L, C, h°] + canal alpha → u32 (canaux clampés au gamut par `fromLab`). */
    const fromLch = (L: number, C: number, h: number, alphaN: number): number => {
      const r = B('*', h, K(RAD));
      const [R, G, Bo] = fromLab(L, B('*', C, MF('cos', r)), B('*', C, MF('sin', r)));
      return pack(R, G, Bo, alphaN);
    };
    /** withHue en BUILDER (partagé par le membre `color.withHue` et par `color.cat`). */
    const withHue = (cN: number, hN: number): number => {
      const [L, Ch, ] = toLch(cN);
      // achromatique : rien à orienter ⇒ la couleur ressort INCHANGÉE (garde ÉQUIVALENTE,
      // mesurée — chemin rapide + énoncé de la loi ; cf. le jumeau TS)
      return S(C('<', Ch, K(CHROMA_EPS)), cN, fromLch(L, Ch, wrap360(hN), byte(cN, 1)));
    };
    /** mixHue en BUILDER (partagé par le membre `color.mixHue` et par `color.seq`/`div`). */
    const mixHue = (aN: number, bN: number, tN: number): number => {
      const [La, Ca, ha] = toLch(aN), [Lb, Cb, hb] = toLch(bN);
      const tt = clampSel(tN, 0, 1);
      // achromatie : la teinte absente EMPRUNTE celle de l'autre (CSS Color 4) — sinon on
      // partirait de l'atan2(0,0) arbitraire d'un gris.
      const h1 = S(C('<', Ca, K(CHROMA_EPS)), hb, ha), h2 = S(C('<', Cb, K(CHROMA_EPS)), ha, hb);
      // arc SIGNÉ le plus court ∈ (−180, 180] : ((h2 − h1 + 540) % 360) − 180
      const dh = B('-', B('%', B('+', B('-', h2, h1), K(540)), K(360)), K(180));
      const lerp = (x: number, y: number): number => B('+', x, B('*', tt, B('-', y, x)));
      const h = B('%', B('+', h1, B('*', tt, dh)), K(360));
      return fromLch(lerp(La, Lb), lerp(Ca, Cb), wrap360(h), clamp8(lerp(byte(aN, 1), byte(bN, 1))));
    };
    return { toLch, fromLch, wrap360, withHue, mixHue };
  }

  /** #14b H-b (DESIGN-flux-color §9) : le lot couleur GÉNÉRALISTE en SOUS-GRAPHE — MIROIR EXACT
   * des jumeaux TS de color-value.ts (`relLuminance`, `contrast`), donc const-fold ≡ dynamique
   * à l'octet et interp ≡ WASM gratis (gate I7). 0 op neuve. Rend null si `name` non géré. */
  private colorNsOp(name: string, argNs: number[], at: { from: number; to: number }): number | null {
    const ops = this.colorOps(at);
    const { K, B, C, S, MF, byte, clampSel, clamp8, pack } = ops;
    const { lin, row } = this.oklabOps(at);
    /** luminance relative WCAG : 0.2126·R + 0.7152·G + 0.0722·B sur les canaux LINÉARISÉS
     * (`lin` = le srgbToLinear DÉJÀ routé det-math de l'étape C). Alpha ignoré (WCAG est
     * défini sur des couleurs opaques) ; na propage (byte → floor/% garde NaN). */
    const relLum = (cN: number): number => row(0.2126, 0.7152, 0.0722, lin(cN, 0x1000000), lin(cN, 0x10000), lin(cN, 0x100));
    if (name === 'relLuminance') return relLum(argNs[0]);
    // ── algèbre de COMPOSITING : la loi W3C, MIROIR EXACT de `composite` (color-value.ts).
    //    `over` = cette loi au blend `normal` ; les blends du volet 3 ne changeront QUE la
    //    fonction `bl`. Alpha DROIT, espace sRGB. Zéro transcendantal : + − × ÷ et cmp. ──
    const blend = DAG_BLENDS[name];
    if (blend !== undefined) {
      const aN = argNs[0], bN = argNs[1];
      const nrm = (cN: number, shift: number): number => B('/', byte(cN, shift), K(255)); // canal → [0,1]
      const as = nrm(aN, 1), ab = nrm(bN, 1); // canal 0 = alpha (poids faible) ⇒ shift 1
      const ao = B('+', as, B('*', ab, B('-', K(1), as)));
      const ch = (shift: number): number => {
        const cs = nrm(aN, shift), cb = nrm(bN, shift);
        // MÊME associativité que le jumeau TS : ((t1 + t2) + t3) / ao — c'est ce qui rend
        // const-fold ≡ dynamique byte-identique (gate I7).
        const t1 = B('*', B('*', B('-', K(1), ab), cs), as);
        const t2 = B('*', B('*', B('-', K(1), as), cb), ab);
        const t3 = B('*', B('*', as, ab), blend(ops, cb, cs));
        return B('/', B('+', B('+', t1, t2), t3), ao);
      };
      const packed = pack(clamp8(B('*', ch(0x1000000), K(255))), clamp8(B('*', ch(0x10000), K(255))), clamp8(B('*', ch(0x100), K(255))), clamp8(B('*', ao, K(255))));
      // αo = 0 ⇒ transparent (total, jamais un ÷0 propagé) ; sur na le cmp est FAUX, donc la
      // branche calculée garde son NaN et na ressort — exactement comme le jumeau TS.
      return S(C('<=', ao, K(0)), K(0), packed);
    }
    // ── OKLCH (H-a.1) : ctor + les trois accesseurs + le mix HUE-TRUE. MIROIRS EXACTS des
    //    jumeaux TS. Les gardes sont des SELECTS (jamais math:min/max, qui absorbent na). ──
    if (name === 'oklch' || name === 'withHue' || name === 'withChroma' || name === 'withLightness' || name === 'mixHue') {
      const { toLch, fromLch, wrap360, withHue, mixHue } = this.oklchOps(at);
      /** `x < 0 ? 0 : x` en SELECT (na traverse : le cmp REND NaN, le select aussi). */
      const nonNeg = (x: number): number => S(C('<', x, K(0)), K(0), x);
      if (name === 'oklch') return fromLch(clampSel(argNs[0], 0, 1), nonNeg(argNs[1]), wrap360(argNs[2]), K(255));
      if (name === 'mixHue') return mixHue(argNs[0], argNs[1], argNs[2]);
      if (name === 'withHue') return withHue(argNs[0], argNs[1]);
      const cN = argNs[0], alpha = byte(cN, 1);
      const [L, Ch, h] = toLch(cN);
      if (name === 'withChroma') return fromLch(L, nonNeg(argNs[1]), h, alpha);
      return fromLch(clampSel(argNs[1], 0, 1), Ch, h, alpha); // withLightness : POSE la clarté
    }
    // ── ÉCHELLES (H-a.2) : elles portent le DOMAINE — c'est leur seule raison d'exister.
    //    Chacune DIVISE par une largeur de domaine, donc chacune doit être TOTALE : un domaine
    //    dégénéré rend 0, jamais ±∞. Le `==` du cmp PROPAGE NaN (interp.ts), et le select
    //    aussi — la totalité est donc structurelle, pas rattrapée après coup. ──
    if (name === 'seq' || name === 'div' || name === 'cat' || name === 'quantize') {
      const { toLch, fromLch, wrap360, withHue, mixHue } = this.oklchOps(at);
      /** `(v − lo)/(hi − lo)` clampé [0,1] ; largeur nulle ⇒ 0. Domaine INVERSÉ légal. */
      const norm01 = (v: number, lo: number, hi: number): number => {
        const d = B('-', hi, lo);
        return S(C('==', d, K(0)), K(0), clampSel(B('/', B('-', v, lo), d), 0, 1));
      };
      /** `n < 1 ? 1 : floor(n)` — au moins une bande / une catégorie. */
      const bands = (nN: number): number => S(C('<', nN, K(1)), K(1), MF('floor', nN));
      if (name === 'seq') return mixHue(argNs[3], argNs[4], norm01(argNs[0], argNs[1], argNs[2]));
      if (name === 'div') {
        const [vN, midN, spanN, aN, bN] = argNs;
        const s = S(C('==', spanN, K(0)), K(0), clampSel(B('/', B('-', vN, midN), spanN), -1, 1));
        // le NEUTRE est DÉRIVÉ : l'achromatique à la clarté MOYENNE des deux extrêmes — aucune
        // constante inventée, symétrie par construction (miroir de `midOf`, color-value.ts).
        const [La] = toLch(aN), [Lb] = toLch(bN);
        const m = fromLch(clampSel(B('/', B('+', La, Lb), K(2)), 0, 1), K(0), K(0), K(255));
        return S(C('<=', s, K(0)), mixHue(aN, m, B('+', K(1), s)), mixHue(m, bN, s));
      }
      if (name === 'cat') {
        const [iN, nN, baseN] = argNs;
        const k = bands(nN);
        const idx = B('%', B('+', B('%', MF('floor', iN), k), k), k); // wrap modulo, indices négatifs compris
        const [, , h] = toLch(baseN);
        return S(C('==', idx, K(0)), baseN, withHue(baseN, B('+', h, B('*', idx, B('/', K(360), k)))));
      }
      // quantize : centre de bande, DANS le domaine d'origine (donc composable tel quel)
      const [vN, loN, hiN, nN] = argNs;
      const k = bands(nN);
      const t = norm01(vN, loN, hiN);
      // `math:min` ABSORBERAIT na (A8) — select, comme partout dans ce lot
      const kM1 = B('-', k, K(1)), ft = MF('floor', B('*', t, k));
      const band = S(C('<', kM1, ft), kM1, ft);
      return B('+', loN, B('*', B('-', hiN, loN), B('/', B('+', band, K(0.5)), k)));
    }
    if (name === 'contrast') {
      const La = relLum(argNs[0]), Lb = relLum(argNs[1]);
      // UNE comparaison PARTAGÉE, deux selects croisés : chaque branche conserve l'UN des deux
      // opérandes ⇒ `La` na (cond faux ⇒ lo = La) comme `Lb` na (cond faux ⇒ hi = Lb) ressortent
      // en na. `math:max`/`math:min` ABSORBERAIENT le na (A8 gelé) et le feraient fuir en NOMBRE.
      const cond = C('>', La, Lb);
      const hi = S(cond, La, Lb), lo = S(cond, Lb, La);
      return B('/', B('+', hi, K(0.05)), B('+', lo, K(0.05)));
    }
    return null;
  }

  /** mix OKLab DYNAMIQUE (§14b C-dyn) : abaisse mix(a,b,t) en SOUS-GRAPHE d'ops EXISTANTES — 0 op
   * neuf, la gate I7 prouve interp≡wasm gratis ; MIROIR EXACT de `oklabMix` (color-value.ts) ⇒
   * const-fold ≡ dynamique à l'octet. `na` propage (select-clamp, jamais min/max qui absorberaient). */
  private colorMix(aN: number, bN: number, tN: number, at: { from: number; to: number }): number {
    const { B, byte, clampSel, clamp8, pack } = this.colorOps(at);
    const { lin, toLab, fromLab } = this.oklabOps(at);
    const A = toLab(lin(aN, 0x1000000), lin(aN, 0x10000), lin(aN, 0x100));
    const D = toLab(lin(bN, 0x1000000), lin(bN, 0x10000), lin(bN, 0x100));
    const tt = clampSel(tN, 0, 1); // clamp [0,1] (na propage)
    const lerp = (a0: number, b0: number): number => B('+', a0, B('*', tt, B('-', b0, a0)));
    const [R, G, Bo] = fromLab(lerp(A[0], D[0]), lerp(A[1], D[1]), lerp(A[2], D[2]));
    const alpha = clamp8(B('+', byte(aN, 1), B('*', tt, B('-', byte(bN, 1), byte(aN, 1))))); // alpha lerp linéaire
    return pack(R, G, Bo, alpha); // repack 0xRRGGBBAA
  }

  /** lighten/darken DYNAMIQUE (§3/§4) : abaisse `lighten(c,amt)`/`darken(c,amt)` en SOUS-GRAPHE OKLab
   * (RGB→OKLab, L ± amt clampé [0,1], OKLab→RGB) — MIROIR EXACT d'`adjustL` (color-value.ts), byte-id
   * interp≡wasm (gate I7). `dLsign` = +1 (lighten) / −1 (darken). Alpha préservé. `na` propage. */
  private colorLighten(cN: number, amtN: number, dLsign: 1 | -1, at: { from: number; to: number }): number {
    const { K, B, byte, clampSel, pack } = this.colorOps(at);
    const { lin, toLab, fromLab } = this.oklabOps(at);
    const [L, la, lb] = toLab(lin(cN, 0x1000000), lin(cN, 0x10000), lin(cN, 0x100));
    const dL = dLsign === 1 ? amtN : this.node({ op: 'neg' }, [amtN], at, 'propagate');
    const L2 = clampSel(B('+', L, dL), 0, 1); // L += ±amt, clampé [0,1] (na propage)
    const [R, G, Bo] = fromLab(L2, la, lb);
    return pack(R, G, Bo, byte(cN, 1)); // alpha préservé (canal 0 = poids faible)
  }

  /** T7-PSL : la teinte live d'un SINK = ∃ une de ses exprs TOP-LEVEL teintée (inf.nodes —
   * le caveat « top-level seuls » de la map est EXACTEMENT cet usage). Spread au push :
   * `{}` quand faux ⇒ champ ABSENT (byte-identité, patron opNames). */
  private sinkLive(...exprs: Array<object | null | undefined>): { live?: true } {
    return exprs.some((e) => e != null && this.ann.get(e)?.live) ? { live: true } : {};
  }

  /** #14b sorte G, généralisé S10.1 (§10) : le canal `color:` d'un bloc plot/mark/fill = une
   * EXPRESSION couleur par-barre lowerée en une colonne u32 (kind color) APPENDUE aux colonnes
   * du sink ; `colorIdx` la repère. La colonne ride `deps` ⇒ sérialisation u32 (sink-f32), gate
   * I7 et verifyPack GRATUITS (interp.ts dérive sinks.columns = deps.map). Appendue seulement
   * s'il y a ≥1 colonne à colorer (rien à colorer sinon). Un canal aux ops non supportées → cv
   * null → this.unsup ⇒ script rejeté (correct).
   *
   * UNE méthode, TROIS appelants : trois copies produiraient toutes « une colonne couleur » et
   * ne divergeraient que par l'alignement `colorIdx`/`deps` — une dérive invisible ici, fatale
   * très en aval (manifeste du pack, rendu hôte).
   *
   * `opNames`/`offsets` sont OPTIONNELS : ils n'existent que sur le sink plot. Sur mark/fill ils
   * seraient uniformément null/0, donc jamais émis — mais les fabriquer serait de la machinerie
   * spéculative pour des sinks qui n'ont JAMAIS de stamp par décision (v1). L'optionnel dit la
   * vérité — « ces colonnes-là n'ont pas de stamp » — au lieu de la simuler.
   *
   * `matDec` (pont d'affichage T7a) est appliqué ICI : c'est ce que `sinkScalar` donne aux
   * autres colonnes de mark/fill. Sur plot la boucle-couverture le ré-applique, NO-OP par
   * construction (matDec lit `decOf`, que `cst()` ne peuple jamais — site d'écriture unique).
   *
   * DEUX MUTANTS ÉQUIVALENTS, mesurés, délibérément HORS catalogue (ne pas les « réparer ») :
   * • retirer ce `matDec` — `decOf` n'est peuplé que par `decNode` (littéral décimal A11), et
   *   l'infer type-checke le canal en `color` : aucun littéral décimal ne peut l'atteindre. On
   *   le garde comme CEINTURE et par symétrie (la colonne couleur reçoit ce que reçoit toute
   *   colonne de sink) — pas parce qu'un test le prouverait.
   * • retirer la garde `deps.length === 0` — sondé sur 5 formes : tout plot qui l'atteindrait a
   *   DÉJÀ émis un `unsup`, donc rend un dag null ; l'état est inatteignable dans un programme
   *   accepté. La garde reste : elle rend l'invariant `colorIdx < deps.length` vrai par
   *   STRUCTURE plutôt que par circonstance. */
  private colorChannel(
    style: BlockItem[] | null | undefined, env: Map<string, number>, at: { from: number; to: number },
    deps: number[], kinds: Array<Kind | undefined>, names: Array<string | null>,
    opNames?: Array<string | null>, offsets?: number[],
  ): { colorIdx: number | undefined; colorNode: object | null } {
    if (!style || deps.length === 0) return { colorIdx: undefined, colorNode: null };
    const cc = findColorChannel(style);
    if (!cc || cc.value?.tag !== 'expr') return { colorIdx: undefined, colorNode: null };
    const cv = this.expr(cc.value.expr, env);
    if (cv === null) return { colorIdx: undefined, colorNode: null };
    const colorIdx = deps.length;
    deps.push(this.matDec(cv, at));
    // le canal EST une colonne color (u32 lossless, DESIGN §1) — même si l'expr est
    // statiquement `na` (kind bot : `color: na`), on force `color` pour que sink-f32
    // sérialise en Uint32Array (un bot laisserait un f32, incohérent avec §1).
    const ck = this.kindOf(cc.value.expr);
    kinds.push(ck && ck.k === 'color' ? ck : COLOR);
    names.push(null);
    opNames?.push(null); // canal couleur : jamais une série → jamais un stamp (alignement)
    offsets?.push(0); // #8 : la couleur suit sa barre, jamais décalée (alignement)
    // T7-PSL : le nœud AST du canal — un canal live teinte le sink
    return { colorIdx, colorNode: cc.value.expr };
  }

  /** construction couleur DYNAMIQUE (§14b C) : abaisse rgb/rgba/withAlpha/hsl à canaux CALCULÉS en
   * SOUS-GRAPHE (MIROIR des fonctions TS de color-value.ts) — const-fold ≡ dynamique à l'octet,
   * byte-id interp≡wasm gratis (gate I7). `na` propage. Retourne null si `name` non géré. */
  private colorCtor(name: string, argNs: number[], at: { from: number; to: number }): number | null {
    const { K, B, byte, clampSel, clamp8, pack } = this.colorOps(at);
    const a01 = (aN: number): number => clamp8(B('*', clampSel(aN, 0, 1), K(255))); // clamp8(clamp(a,0,1)*255)
    if (name === 'rgb') return pack(clamp8(argNs[0]), clamp8(argNs[1]), clamp8(argNs[2]), K(255));
    if (name === 'rgba') return pack(clamp8(argNs[0]), clamp8(argNs[1]), clamp8(argNs[2]), a01(argNs[3]));
    if (name === 'withAlpha' || name === 'fade') { const c = argNs[0]; return pack(byte(c, 0x1000000), byte(c, 0x10000), byte(c, 0x100), a01(argNs[1])); } // fade = alias (§3)
    if (name === 'lighten') return this.colorLighten(argNs[0], argNs[1], 1, at); // OKLab L+ (§3/§4)
    if (name === 'darken') return this.colorLighten(argNs[0], argNs[1], -1, at); // OKLab L−
    if (name === 'hsl' || name === 'hsla') {
      const [hN, sN, lN] = argNs;
      const hh = B('%', B('+', B('%', hN, K(360)), K(360)), K(360)); // ((h%360)+360)%360
      const ss = clampSel(sN, 0, 1), ll = clampSel(lN, 0, 1);
      const c = B('*', B('-', K(1), this.node({ op: 'math', fn: 'abs' }, [B('-', B('*', K(2), ll), K(1))], at, 'propagate')), ss); // (1-|2l-1|)*s
      const x = B('*', c, B('-', K(1), this.node({ op: 'math', fn: 'abs' }, [B('-', B('%', B('/', hh, K(60)), K(2)), K(1))], at, 'propagate'))); // c*(1-|((h/60)%2)-1|)
      const m = B('-', ll, B('/', c, K(2))), z = K(0);
      const lt = (bound: number): number => this.node({ op: 'cmp', o: '<' }, [hh, K(bound)], at, 'propagate');
      const S3 = (cd: number, t: number, f: number): number => this.node({ op: 'select' }, [cd, t, f], at, 'propagate');
      const r = S3(lt(60), c, S3(lt(120), x, S3(lt(180), z, S3(lt(240), z, S3(lt(300), x, c)))));
      const g = S3(lt(60), x, S3(lt(120), c, S3(lt(180), c, S3(lt(240), x, z)))); // hh≥240 ⇒ 0
      const b = S3(lt(60), z, S3(lt(120), z, S3(lt(180), x, S3(lt(240), c, S3(lt(300), c, x)))));
      const alpha = argNs.length >= 4 ? a01(argNs[3]) : K(255); // hsl(h,s,l) : a défaut 1 ⇒ 255
      return pack(clamp8(B('*', B('+', r, m), K(255))), clamp8(B('*', B('+', g, m), K(255))), clamp8(B('*', B('+', b, m), K(255))), alpha);
    }
    return null;
  }

  run(prog: Program): DagResult {
    this.userTypeNames = new Set(prog.stmts.filter((st) => st.kind === 'TypeDecl' || st.kind === 'VariantDecl' || st.kind === 'RecordDecl').map((st) => (st as { name: string }).name)); // vague sans-différé (miroir types)
    try {
      return this.runInner(prog);
    } catch (err) {
      if (err instanceof RangeError) {
        // profondeur pathologique (imbrication ?? / defs) → rejet NET, jamais un crash (F1)
        this.err('ErrTotal', prog, 'profondeur d’expression pathologique — découper le script (§3.2.7)');
        return { dag: null, diagnostics: this.diagnostics, unsupported: this.unsupported, presentationStmts: this.presentationStmts, hasLive: this.hasLive, scenePlan: null };
      }
      throw err;
    }
  }

  /** les hooks RÉELS du SceneLowerer (contrat draw.ts §4) : clôtures sur le Lower —
   * lowerExpr = this.expr (switch pur, SANS mémo par identité AST : le même Expr
   * s'abaisse sous des envs de rangée différents, hyp. ① r15) ; le hash-consing de
   * node() donne le CSE exigé par le contrat ; constValueOf lit le fold (cst NaN
   * PRÉSERVÉ — hyp. ③ : un na-const rend NaN, jamais undefined). */
  private makeDrawHooks(): DrawHooks {
    return {
      lowerExpr: (e, env) => this.expr(e, env),
      lowerStmt: (st, env) => this.lowerTopStmt(st, env),
      constNode: (v, at) => this.cst(v, at),
      constValueOf: (id) => {
        const o = this.nodes[id].o;
        if (o.op === 'const') return o.v;
        // R46-Z6 : un DEC constant porte sa valeur dans decOf (pontée seulement au sink par
        // matDec) — constValueOf rendait undefined ⇒ dataPV le COLONNISAIT : `repeat 400
        // { dot at:(bar.i, 1.5d) }` allouait 400 colonnes feed runtime vs 0 pour le jumeau
        // f64 (valeurs justes, ressource ×N). Même pont que matDec (f64 correctly-rounded,
        // I7-cohérent). Le compte de repeat est gaté à l'INFER (cv exigé) — pas d'effet là.
        const d = this.decOf.get(id);
        return d !== undefined ? toF64(d) : undefined;
      },
      kindAt: (e) => this.kindOf(e),
      diag: (code, at, msg) => this.err(code, at, msg),
      unsup: (at, what) => { this.unsup(at, what); },
    };
  }

  /** abaisse UN statement top-level (corps du dispatch de runInner, extrait T2.b) —
   * RÉENTRANT : le SceneLowerer le rappelle via hooks.lowerStmt pour dérouler les
   * statements d'ANALYSE d'un corps de repeat (poly-plan §7.3), rangée par rangée.
   * ⚠ strEnv est GLOBAL à la passe : des binds de CHAÎNE dans un corps déroulé se
   * réécrivent par rangée (last-row-wins) et restent visibles après — edge v1
   * consigné et pinné (dag.test). */
  private lowerTopStmt(s: Stmt, env: Map<string, number>): void {
    switch (s.kind) {
      case 'Def': case 'TypeDecl': case 'VariantDecl': case 'RecordDecl': case 'Import':
        break; // déclarations : pas de nœuds
      case 'Bind': {
        // T9 : un bind de CHAÎNE littérale n'entre pas dans le dataflow — il peuple
        // l'environnement de chaînes (clés `series(k)`)
        if (s.pat.tag === 'ident' && s.value.kind === 'String') {
          this.strEnv.set(s.pat.name, s.value.value);
          env.delete(s.pat.name); // le dernier bind gagne (jamais de valeur périmée)
          this.fnEnv.delete(s.pat.name); // P1-a fns : … sur les TROIS envs (jamais de fn périmée)
          break;
        }
        // F4 (revue Z2) : chaîne const via un AUTRE bind (`k2 = k`) — propagation TRANSITIVE
        // du strEnv, miroir du jumeau `sv` d'infer. Sans elle, le DAG refuse comme « clé
        // dynamique » une clé qu'infer a prouvée STATIQUE (tags A9 précis) ⇒ divergence type↔DAG.
        if (s.pat.tag === 'ident' && s.value.kind === 'Ident' && this.strEnv.has(s.value.name)) {
          this.strEnv.set(s.pat.name, this.strEnv.get(s.value.name) as string);
          env.delete(s.pat.name);
          this.fnEnv.delete(s.pat.name); // P1-a fns : triple dernier-bind-gagne
          break;
        }
        // ── P1-a fns : un bind de VALEUR-FONCTION n'entre pas dans le dataflow — il peuple
        //    fnEnv (la généralisation exacte du patron strEnv). La RHS voit encore la
        //    liaison précédente (lexical — le snapshot de capture arrive dans dagFnValueOf),
        //    PUIS le triple dernier-bind-gagne efface les liaisons homonymes périmées. ──
        // R3 : la SONDE route ('data' ⇒ voie données ci-dessous, zéro émission ; null ⇒
        // fn-formée cassée, causes DIFFÉRÉES ; valeur ⇒ liaison fn). Le mark des émissions
        // PRÉCÈDE la sonde (ses causes appartiennent au bind).
        const beforeBind = this.unsupported.length;
        const fvBind = s.pat.tag === 'ident' ? this.dagFnProbe(s.value, env, false, true) : 'data'; // b-16 : bind fn-capable = position SANS wrap T8 ⇒ sonde sans gate (miroir synthFnCapable)
        if (s.pat.tag === 'ident' && fvBind !== 'data' && !isDataNode(fvBind)) {
          // R14 F-5a : l'ÉCHEC (null) se juge AVANT la ceinture pub-fn — un conteneur dont
          // un BIND casse ne prouve pas une fonction (le bloc-données `pub hh = { zz =
          // <A11>; zz + 1 }` recevait « pub sur une liaison-fonction » sans fonction) ;
          // les causes se difèrent comme toujours, la lecture les réalise.
          if (fvBind === null) {
            env.delete(s.pat.name);
            this.strEnv.delete(s.pat.name);
            this.fnEnv.delete(s.pat.name);
            if (this.unsupported.length > beforeBind) {
              this.failedBinds.set(s.pat.name, this.unsupported.splice(beforeBind));
              if (s.pat.name === '_') this.underscoreBindFailed = true; // b-9 F-2
            }
            break;
          }
          // R1 F-5b : `pub`/`package` sur une liaison-fonction — refus d'infer (hors palier
          // 1) ; ceinture MIROIR : jamais un abaissement silencieux du refus.
          if (s.vis === 'pub' || s.vis === 'package') {
            this.unsup(s, `« ${s.vis} » sur une liaison-fonction : hors palier 1 (fns §8) — rejeté à l'inférence`);
            env.delete(s.pat.name);
            this.strEnv.delete(s.pat.name);
            this.fnEnv.delete(s.pat.name);
            this.failedBinds.set(s.pat.name, this.unsupported.splice(beforeBind));
            if (s.pat.name === '_') this.underscoreBindFailed = true; // b-9 F-2
            break;
          }
          env.delete(s.pat.name);
          this.strEnv.delete(s.pat.name);
          this.fnEnv.set(s.pat.name, fvBind);
          break;
        }
        // R13bis (gate rouge réparée) : les causes d'un {data: null} ont été émises PENDANT
        // la sonde (avant ce point) — le mark de déferral doit les couvrir, sinon un bind
        // bloc-chaîne cassé côté dataflow restait un unsup VIF (A9 R21-Z2 : `k = { z = 1;
        // "BTC-USD" }` mourait pendant que series(k) résout par le sv d'infer).
        const before = isDataNode(fvBind) ? beforeBind : this.unsupported.length;
        const v = isDataNode(fvBind) ? fvBind.data : this.expr(s.value, env); // R12 F-1 : le nœud de la sonde est RÉUTILISÉ — plus jamais deux abaissements
        // R4-Z2 : le DERNIER bind gagne AUSSI pour strEnv — une clé re-liée à une valeur
        // NON-chaîne (input(), expr) laissait la chaîne du 1er bind PÉRIMÉE ⇒ series(k)
        // traçait le MAUVAIS actif (soustraction inter-actifs SILENCIEUSE, gate ± A9
        // contournée) pendant qu'infer typait la clé dynamique ⊤⊤. APRÈS l'expr : la RHS
        // voit encore la liaison précédente (lexical) — miroir des env.delete ci-dessous.
        // P1-d (D-D1) : la face CONFIG du bind — lue AVANT les deletes (lexical :
        // `cfg2 = cfg` copie les clés de l'ancien cfg).
        const cfBind = this.configFieldsOf(s.value, env);
        for (const nm of s.pat.tag === 'ident' ? [s.pat.name] : s.pat.fields) { this.strEnv.delete(nm); this.fnEnv.delete(nm); this.clearConfigKeys(nm); } // P1-a fns : triple dernier-bind-gagne ; P1-d : clés composées comprises
        if (s.pat.tag === 'ident' && cfBind !== null) {
          for (const [fld, fvC] of cfBind) this.fnEnv.set(`${s.pat.name}.${fld}`, fvC);
        }
        if (v !== null) {
          // P1-d : au destructure, un champ-FONCTION lie son nom dans fnEnv (liaison fn
          // PLEINE — {cmp} = cfg fait de cmp un comparateur) ; le bindPat data ne reçoit
          // que les champs restants (le champ-fn est ABSENT du nœud record).
          const dataPat = s.pat.tag === 'record' && cfBind !== null
            ? { ...s.pat, fields: s.pat.fields.filter((f) => !cfBind.has(f)) }
            : s.pat;
          if (s.pat.tag === 'record' && cfBind !== null) {
            for (const f of s.pat.fields) { const fvC = cfBind.get(f); if (fvC !== undefined) this.fnEnv.set(f, fvC); }
          }
          this.bindPat(dataPat, v, env, s);
        } else {
          // le DERNIER bind gagne MÊME en échec : la liaison périmée ne survit jamais
          // (sinon un x re-bindé hors-tranche traçait l'ancienne série — finding pass-2)
          const names = s.pat.tag === 'ident' ? [s.pat.name] : s.pat.fields;
          for (const nm of names) env.delete(nm);
          if (this.unsupported.length > before) {
            // chaque nom lié défère les mêmes causes ; consommer L'UN les rend réelles
            const entries = this.unsupported.splice(before);
            for (const nm of names) this.failedBinds.set(nm, entries);
            if (names.includes('_')) this.underscoreBindFailed = true; // b-9 F-2 (destructure)
          }
        }
        break;
      }
      case 'Plot': {
        const deps: number[] = [];
        const kinds: Array<Kind | undefined> = [];
        const names: Array<string | null> = [];
        const opNames: Array<string | null> = [];
        const offsets: number[] = [];
        // #7 : stamp du nom builtin PAR COLONNE quand l'expr du plot est un APPEL DIRECT — au
        // SinkSpec, jamais au nœud (le hash-consing doit unifier chaikinOscillator et sa forme
        // manuelle). Paren dégroupé comme expr() ; `.field` d'un record-call = nom du RECORD ;
        // Ident-bound / destructure / def utilisateur (userCalls) → null (nom perdu, v1).
        const unwrap = (c0: Expr): Expr => {
          let c = c0;
          // Paren dégroupé + Clock TRANSPARENT (le stamp/nom d'un `plot rsi(close,14)@"1d"`
          // reste « rsi » — l'@ ne change ni le kind ni la présentation, règle 4 intacte)
          // + #8.2 live() TRANSPARENT (passthrough pur : le stamp/OP_META d'un
          // `plot live(rsi(close,14))` restent « rsi » — le wrapper s'évapore au lowering,
          // la présentation suit le MÊME nœud, sink byte-identique au jumeau sans live).
          // Un appel `def live` reste OPAQUE (userCalls — peuplé par le lowering de x AVANT
          // stampOf) : le stamp d'un def est null, comme tout appel utilisateur.
          const liveWrap = (x: Expr): x is CallExpr => x.kind === 'Call' && x.callee.kind === 'Ident' && x.callee.name === 'live'
            && x.args.length === 1 && x.args[0].label === null && !this.userCalls.has(x);
          while ((c.kind === 'Paren' && c.items.length === 1 && c.items[0].rangeTo === null) || c.kind === 'Clock' || liveWrap(c)) {
            c = c.kind === 'Clock' ? c.receiver : c.kind === 'Call' ? c.args[0].value : c.items[0].value;
          }
          return c;
        };
        const directCallOf = (x0: Expr): CallExpr | null => {
          let c = unwrap(x0);
          if (c.kind === 'Member') {
            const r = unwrap(c.receiver);
            if (r.kind === 'Call') c = r; // keltner(20).middle → le call sous-jacent
          }
          return c.kind === 'Call' ? c : null;
        };
        // #7 + H-b.5 : le stamp est le nom qui DÉSIGNE l'opération dans le langage — donc le
        // nom QUALIFIÉ pour un membre de namespace. Sans ça, `color.contrast` se stampait
        // `contrast`, un nom qui ne résout à RIEN en position nue ([ErrUnbound]), et
        // `vec.count` se stampait `count`, qui désigne un builtin DIFFÉRENT : l'espace de clés
        // d'OP_META était plat là où celui du langage ne l'est plus. Les autres formes étaient
        // déjà justes et ne bougent pas — builtin nu (le nom EST l'op), UFCS `close.ema(20)`
        // (≡ `ema(close,20)`, donc `ema`), champ de record-call (le record appelé), et AUCUN
        // stamp pour un appel de def (userCalls, règle #7 inchangée).
        const stampOf = (x0: Expr): string | null => {
          const c = directCallOf(x0);
          if (c === null || this.userCalls.has(c)) return null;
          const nm = calleeNameOf(c.callee);
          if (nm === null) return null;
          const ns = this.nsReceiverName(c.callee, env);
          return ns === null ? nm : `${ns}.${nm}`;
        };
        // #8 : la TABLE d'offsets d'affichage déclarée par la DÉFINITION du call sous-jacent
        // (callOffsets, par champ) — même veine v1 que le stamp (Ident-bound/destructure = perdu).
        const offTableOf = (x0: Expr): Readonly<Record<string, number>> | undefined => {
          const c = directCallOf(x0);
          return c !== null ? this.callOffsets.get(c) : undefined;
        };
        for (const x of s.exprs) {
          const v = this.expr(x, env);
          if (v === null) continue;
          const k = this.kindOf(x);
          const stamp = stampOf(x); // APRÈS this.expr : userCalls/callOffsets sont peuplés par le lowering de x
          const offTable = offTableOf(x);
          // §3.2.6 (ligne record de la table) : un record est ÉCLATÉ par champ — une colonne par champ, kind/nom
          // par champ (bb→3×price ; macd→3×level ; keltner→3×price). projField résout : kernel-record → proj
          // runtime (CSE : .field déjà projeté réutilisé) ; record composition → dep du champ (lowering).
          // S2 r4 : la branche record s'arme AUSSI node-based quand k est ABSENT (harnais
          // dégénéré sans ann, parse double des tests moteur) — un record de composition à
          // k absent était poussé BRUT par le fallthrough (dag « valide » que les 3 moteurs
          // refusent) ; l'éclatement node-based rend ce dag EXÉCUTABLE et permet la clôture
          // TOTALE post-DCE (aucun op 'record' survivant, sans exemption).
          const nodeRecFields = !k && this.nodes[v].o.op === 'record'
            ? (this.nodes[v].o as { fields: string[] }).fields.map((name) => ({ name, kind: undefined as Kind | undefined }))
            : null;
          if ((k && k.k === 'record') || nodeRecFields) {
            const fields = k && k.k === 'record' ? k.fields : (nodeRecFields as Array<{ name: string; kind: Kind | undefined }>);
            for (const f of fields) {
              // R43-Z6 : un champ BUNDLE (record/vec dans le record) n'est PAS éclaté par ce
              // split (une colonne = un scalaire) — poussé tel quel, il survivait au lowering
              // (« op record non interprété » au runtime ; un décimal NICHÉ violait §5 : nœud
              // dec dans un dag non-null, compile annoncé RÉUSSI puis plot silencieusement
              // vide). Même garde que le notBundle de vec.std : unsup honnête à la
              // MATÉRIALISATION (presentable est récursif — frontière de tranche, pas un type).
              // Node-based (k absent) : le même verdict par isBundleNode sur le dep projeté.
              if (f.kind && (f.kind.k === 'record' || f.kind.k === 'vec')) { this.unsup(x, `plot : champ « ${f.name} » = bundle NICHÉ (record/vec dans un record) hors tranche — aplatir ou projeter le champ`); continue; }
              const p = this.projField(v, f.name, x);
              if (p === null) continue; // champ absent (kind ⊃ nœud : ne devrait pas arriver) — diag déjà émis
              if (!f.kind && this.isBundleNode(p)) { this.unsup(x, `plot : champ « ${f.name} » = bundle NICHÉ (record/vec dans un record) hors tranche — aplatir ou projeter le champ`); continue; }
              deps.push(p);
              kinds.push(f.kind);
              names.push(f.name);
              opNames.push(stamp); // chaque champ éclaté porte le nom du record appelé
              offsets.push(offTable?.[f.name] ?? 0); // #8 : l'offset-def du CHAMP (ichimoku chikou −disp…)
            }
            continue;
          }
          // T3 : un VEC tracé s'éclate par élément (une colonne par élément, kind = el) —
          // même patron que le record (§3.2.6), bundle déréférencé au lowering puis DCE
          if (k && k.k === 'vec' && this.nodes[v].o.op === 'record') {
            // R43-Z6 : même garde côté vec — des éléments BUNDLE ne s'éclatent pas en colonnes
            if (k.el.k === 'record' || k.el.k === 'vec') { this.unsup(x, 'plot : vec de BUNDLES (record/vec imbriqué) hors tranche — aplatir'); continue; }
            const elems = this.nodes[v].deps;
            for (let ei = 0; ei < elems.length; ei++) {
              deps.push(elems[ei]);
              kinds.push(k.el);
              names.push(String(ei));
              opNames.push(stamp);
              offsets.push(0);
            }
            continue;
          }
          // R43-Z6 : le fallthrough (vec CALCULÉ, node non-littéral — window, setAt, map…)
          // poussait le nœud bundle entier → mort runtime « op … non interprété ».
          // S2 r3 : + le prédicat MIXTE kind-SCALAIRE × nœud-record — le résidu eq ⊥/const-0
          // (w == nz(na)) est typé SIGNAL à l'infer (k défini, non-record) mais levé COLONNE
          // (op 'record') à la tranche. Les kernel/scan-records (op kernel/scan) restent
          // LÉGITIMES (éclatés en colonnes-champs), et un record à k ABSENT (harnais dégénéré
          // sans ann — parse double des tests moteur) garde le comportement pré-S2.
          // (k non-record ici par construction — la branche record a `continue` plus haut)
          if (k && (k.k === 'vec' || this.nodes[v].o.op === 'record')) { this.unsup(x, 'plot : vec CALCULÉ non-éclatable dans la tranche — indexer les éléments (v[0], v[1], …)'); continue; }
          deps.push(v);
          kinds.push(k);
          // #8 : une colonne .field d'un record-call porte l'offset-def de SON champ ; une expr
          // composée / un call non-record n'en a pas (aucune table ou pas de champ → 0).
          const xu = unwrap(x);
          // NOM DE SÉRIE d'une expr simple (fix UX 2026-07-09) : `{k,d}=stochastic() ; plot k`
          // étiquette « k » (le nom que l'UTILISATEUR a choisi) ; `plot f().field` étiquette le
          // champ. Une expr composée reste anonyme (le label authoré prime en aval, inchangé).
          names.push(xu.kind === 'Ident' ? xu.name : xu.kind === 'Member' ? xu.field : null);
          opNames.push(stamp);
          offsets.push(xu.kind === 'Member' ? (offTable?.[xu.field] ?? 0) : 0);
          if (k && this.nodes[v].kind === undefined) this.nodes[v].kind = k; // racine de sink annotée
        }
        const { colorIdx, colorNode } = this.colorChannel(s.style, env, s, deps, kinds, names, opNames, offsets);
        for (let di = 0; di < deps.length; di++) deps[di] = this.matDec(deps[di], s); // T7a : pont d'affichage
        if (deps.length) this.sinks.push({ s: 'plot', deps, label: s.alias, kinds, names, ...(opNames.some((nm) => nm !== null) ? { opNames } : {}), ...(offsets.some((o) => o !== 0) ? { offsets } : {}), present: this.presentOf(s.style), colorIdx, ...this.sinkLive(...s.exprs, colorNode), from: s.from, to: s.to });
        break;
      }
      case 'Mark': {
        const c = this.sinkScalar(this.expr(s.cond, env), s, 'mark');
        if (c !== null) {
          // S10.1 : le canal `color:` colore le GLYPHE (le point), même mécanique qu'un plot —
          // colonne u32 appendue, `colorIdx` à 1. Sans canal : `colorIdx` undefined ⇒ droppé à
          // la sérialisation, sink byte-identique à avant la tranche.
          const deps = [c], kinds = [this.kindOf(s.cond)], names: Array<string | null> = [null];
          const { colorIdx, colorNode } = this.colorChannel(s.style, env, s, deps, kinds, names);
          this.sinks.push({ s: 'mark', deps, label: this.stmtLabel(s.label), kinds, names, present: this.presentOf(s.style), colorIdx, ...this.sinkLive(s.cond, colorNode), from: s.from, to: s.to });
        }
        break;
      }
      case 'Fill': {
        const a = this.sinkScalar(this.expr(s.lo, env), s, 'fill');
        const b = this.sinkScalar(this.expr(s.hi, env), s, 'fill');
        if (a !== null && b !== null) {
          // S10.1 : le canal `color:` colore la BANDE (l'aire), `colorIdx` à 2 (après lo, hi)
          const deps = [a, b], kinds = [this.kindOf(s.lo), this.kindOf(s.hi)], names: Array<string | null> = [null, null];
          const { colorIdx, colorNode } = this.colorChannel(s.style, env, s, deps, kinds, names);
          this.sinks.push({ s: 'fill', deps, label: null, kinds, names, present: this.presentOf(s.style), colorIdx, ...this.sinkLive(s.lo, s.hi, colorNode), from: s.from, to: s.to });
        }
        break;
      }
      case 'ColorBars': {
        // R9-Z6 : pont matDec défensif (symétrie plot/mark/fill/assert) — porté par
        // sinkScalar (ceinture bundle S2 r3 comprise)
        const c = this.sinkScalar(this.expr(s.cond, env), s, 'color bars');
        if (c !== null) this.sinks.push({ s: 'colorBars', deps: [c], label: null, kinds: [this.kindOf(s.cond)], names: [null], ...this.sinkLive(s.cond), from: s.from, to: s.to });
        break;
      }
      case 'Alert': {
        const c = this.sinkScalar(this.expr(s.cond, env), s, 'alert');
        if (c !== null) this.sinks.push({ s: 'alert', deps: [c], label: this.stmtLabel(s.label), kinds: [this.kindOf(s.cond)], names: [null], from: s.from, to: s.to });
        break;
      }
      case 'Assert': {
        // ── T4 : `assert cond at <barre>` — la condition n'est EXIGÉE qu'à la barre
        //    donnée : cond' = select(bar.i == at, cond, na), et le VERDICT na = PASS
        //    (§4.1.2 — vacuously satisfait ailleurs, exactement le contrat du sink
        //    assert existant). Zéro op neuf ; `at` = un addExpr d'indice (const|calculé). ──
        // R7-Z6 pont matDec + ceinture bundle S2 r3 (sinkScalar) AVANT le wrap `at` — un
        // résidu colonne en cond fabriquerait sinon un select à dep-bundle
        let c = this.sinkScalar(this.expr(s.cond, env), s, 'assert');
        if (c !== null && s.at) {
          const at = this.expr(s.at, env);
          if (at === null) break;
          const here = this.node({ op: 'cmp', o: '==' }, [this.node({ op: 'src', name: 'bar.i' }, [], s.at, 'pure'), at], s.at, 'propagate');
          c = this.node({ op: 'select' }, [here, c, this.cst(NaN, s.at)], s, 'propagate');
        }
        if (c !== null) this.sinks.push({ s: 'assert', deps: [c], label: this.stmtLabel(s.label), kinds: [], names: [], from: s.from, to: s.to });
        break;
      }
      case 'ErrorStmt':
        this.unsup(s, 'statement erroné (parse)');
        break;
      default:
        // plan présentation : la tranche SCÈNE v1 s'abaisse au ScenePlan (T2.b — hooks
        // réels, SceneLowerer LAZY : zéro alloc pour un script d'analyse pur) ;
        // Morph/Focus/Replay/UiElement/App/Tool/Repr restent COMPTÉS sans routage
        // (ils compilent comme avant — leur abaissement est hors tranche v1).
        this.presentationStmts++;
        if (SCENE_ROUTED_KINDS.has(s.kind)) {
          if (!this.scene) {
            this.scene = new SceneLowerer(this.makeDrawHooks());
            this.scene.setDefs(this.defs);
          }
          this.scene.stmt(s, env);
        }
        break;
    }
  }

  private runInner(prog: Program): DagResult {
    if (prog.lowerOverflow) {
      this.err('ErrTotal', prog, 'profondeur pathologique au lowering AST — découper le script (§3.2.7)');
      return { dag: null, diagnostics: this.diagnostics, unsupported: this.unsupported, presentationStmts: this.presentationStmts, hasLive: this.hasLive, scenePlan: null };
    }
    for (const s of prog.stmts) if (s.kind === 'Def') this.defs.set(s.name, s);
    const env = new Map<string, number>();

    for (const s of prog.stmts) this.lowerTopStmt(s, env);

    // ── T2.b : sceller le plan de SCÈNE (§2.2 display). Le plan n'est servi que si le
    //    dag l'est (guard ④ : diags ET unsups — jamais d'allocation depuis un plan mort) ;
    //    le sink 'feed' se pousse AVANT le DCE : colonnes wasm (uniqueDeps), budget réel
    //    et pont décimal (matDec T7a) en héritent, et le hash-consing partage les
    //    colonnes feed↔plot gratuitement. ──
    let scenePlan: ScenePlan | null = null;
    if (this.scene) {
      const fin = this.scene.finish(prog);
      if (fin.plan !== null && !this.unsupported.length && !this.diagnostics.some((d) => d.severity === 'error')) {
        scenePlan = fin.plan;
        if (fin.feedDeps.length) {
          // R44-Z6 : la sœur FEED du R43 — un nœud BUNDLE (record/vec, op 'record') entrait
          // TEL QUEL dans le feed (`fmt.*({a: 1.5d})` : params any à l'infer, dataPV sans
          // garde, matDec non-récursif) ⇒ un dec NICHÉ survivait au lowering (§5 violé),
          // compile annoncé ok:true puis overlay SILENCIEUSEMENT vide. Même frontière, même
          // garde que le split du plot : unsup honnête (f64 et dec au même étage).
          // R45-Z6 : `op === 'record'` était PLUS ÉTROIT que le vrai prédicat isBundleNode —
          // les KERNEL-records (bollinger/macd/supertrend, op 'kernel' à fields) et les
          // SCAN-records (stateful, op 'scan' à fields) traversaient : fmt.price(bollinger(…))
          // compilait ok:true et l'overlay valait silencieusement la colonne PRIMAIRE du
          // kernel (prouvé ≡ .middle à l'octet). isBundleNode = le prédicat unique.
          if (fin.feedDeps.some((d) => this.isBundleNode(d))) {
            this.unsup(prog, 'feed (fmt/scène) : argument BUNDLE (record/vec) hors tranche — aplatir ou projeter un champ scalaire');
          } else {
            const deps = fin.feedDeps.map((d) => this.matDec(d, prog));
            this.sinks.push({ s: 'feed', deps, label: null, kinds: fin.feedKinds, names: deps.map(() => null), from: prog.from, to: prog.to });
          }
        }
      }
    }

    // ── DCE depuis les sinks (source unique sweepDag — partagée avec l'optimiseur §7.1) ──
    const { nodes, sinks } = sweepDag(this.nodes, this.sinks);

    // ── clôture TOTALE bundle (revue S2 r4) : un op 'record' est LOWERING-ONLY (bundle de
    //    composition, en-tête DagNode) — s'il SURVIT au DCE, un consommateur brut l'a
    //    accepté (la classe résidu eq ⊥-à-l'infer/const-0-à-la-tranche : kernels, math,
    //    délais, window, …) et les 3 moteurs mourraient « op record non interprété » /
    //    « dag forgé ». Mort PROPRE ici, UNE invariante pour tous les consommateurs
    //    présents et futurs (les ceintures par-site restent : messages plus précoces). ──
    if (!this.unsupported.length && nodes.some((n) => n.o.op === 'record')) {
      this.unsup(prog, 'valeur COLONNE/bundle consommée comme un flux scalaire (résidu de composition) — indexer un élément (m[i]) ou réduire la colonne');
    }

    // ── budget RÉEL (§3.2.7 — sur le graphe, l'inlining peut dépasser le proxy AST) ──
    // T5 : les corps de scan comptent (ils échappent au compte de nodes post-DCE)
    let scanBodyNodes = 0;
    for (const n of nodes) if (n.o.op === 'scan' || n.o.op === 'gscan') scanBodyNodes += n.o.body.nodes.length;
    if (nodes.length + scanBodyNodes > MAX_NODES) {
      // post-sceau (ticket E3 R8) : le message affichait nodes.length SEUL alors que la
      // garde teste le TOTAL — « 3005 > 3072 » absurde dès qu'un corps de scan existe
      this.err('ErrTotal', prog, `graphe de ${nodes.length + scanBodyNodes} nœuds${scanBodyNodes > 0 ? ` (${nodes.length} + ${scanBodyNodes} en corps de scan)` : ''} > maxNodes (${MAX_NODES}) — découper le script (§3.2.7)`);
      return { dag: null, diagnostics: this.diagnostics, unsupported: this.unsupported, presentationStmts: this.presentationStmts, hasLive: this.hasLive, scenePlan: null };
    }
    // [R41] F6 (= M2 consigné au R40) : l'axe SINKS est borné au PRODUCTEUR, comme les
    // nœuds — la CSE dédoublonne les expressions, pas les sorties (mesuré : `plot close`
    // ×50 000 ⇒ nodes=1, sinks=50 000, ZÉRO diagnostic), et TOUT l'aval borne déjà cet axe
    // en le nommant « forgé » (dag-validate ≤ maxNodes, wasm-run « méta forgée », mergeDags) :
    // une source LÉGALE de 3 073 plots produisait un dag que le module d'à côté classait
    // « dag forgé » — le producteur doit refuser AVANT tout ce qui promet qu'il l'a fait.
    if (sinks.length > MAX_NODES) {
      this.err('ErrTotal', prog, `${sinks.length} sorties (plot/mark/fill/…) > maxNodes (${MAX_NODES}) — découper le script (§3.2.7)`);
      return { dag: null, diagnostics: this.diagnostics, unsupported: this.unsupported, presentationStmts: this.presentationStmts, hasLive: this.hasLive, scenePlan: null };
    }
    // [R42] F3 — le budget de sorties a DEUX axes, et l'aval les borne TOUS LES DEUX : le
    // NOMBRE (ci-dessus, [R41] F6) et la SOMME DES ARITÉS (`Σ colOffsets`, wasm-run — le
    // site « alloc-fraîche-par-élément » : une Float64Array PAR colonne). Le cap sur le seul
    // nombre laissait le no-man's-land ouvert UNE ARITÉ PLUS LOIN : 1 537 `fill a..b`
    // (2 deps chacun) = 1 537 sorties LÉGALES ici, Σ=3 074 ⇒ « méta forgée » à l'attache —
    // exactement la classe que [R41] F6 venait de payer, sur l'axe voisin (mesuré :
    // 1 536 attache ok:true / 1 537 ok:false, et les mix plots+fills basculent au même Σ).
    // Un producteur ne rend JAMAIS ce que l'aval appellera forgerie : même borne, même
    // source (limits.ts), le refus arrive ici.
    let sinkCols = 0;
    for (const k of sinks) sinkCols += k.deps.length;
    if (sinkCols > MAX_NODES) {
      this.err('ErrTotal', prog, `${sinkCols} colonnes de sortie (Σ des arités de ${sinks.length} sorties) > maxNodes (${MAX_NODES}) — découper le script (§3.2.7)`);
      return { dag: null, diagnostics: this.diagnostics, unsupported: this.unsupported, presentationStmts: this.presentationStmts, hasLive: this.hasLive, scenePlan: null };
    }
    if (this.unsupported.length || this.diagnostics.some((d) => d.severity === 'error')) {
      return { dag: null, diagnostics: this.diagnostics, unsupported: this.unsupported, presentationStmts: this.presentationStmts, hasLive: this.hasLive, scenePlan: null };
    }

    return {
      dag: { nodes, sinks, memPlan: planMemory(nodes, sinks) },
      diagnostics: this.diagnostics,
      unsupported: this.unsupported,
      presentationStmts: this.presentationStmts,
      hasLive: this.hasLive,
      scenePlan,
    };
  }
}

/** AST typé (+ annotations d'inférence) → DAG IR de la tranche P2. TOTAL : jamais de throw ;
 * hors-tranche = `unsupported[]`, fautes de langage = `diagnostics`. */
export function lowerToDag(prog: Program, infer: InferResult, nMax: number = N_MAX): DagResult {
  return new Lower(infer, nMax).run(prog);
}
