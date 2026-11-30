// src/flux/lang/infer.ts — bidirectional kind inference over the typed AST (§3.2.3 / §3.2.9).
//
// SYNTHESIS ⇒ (default, bottom-up) produces the SMALLEST kind; VERIFICATION ⇐ runs at
// consumption sites only (call arguments, sink operands, record-field values); [Sub] fires
// EXCLUSIVELY at that boundary (≤safe silent, ≤lossy warning) — never in synthesis, so the
// synthesized kind stays principal (§3.2.9 B/C). ⊤ is the single error channel: hard only in
// demanding positions; a poisoned operand never re-diagnoses (anti-cascade §3.2.5); unbound
// names synthesize a closed ⊤ hole ([ErrUnbound], §3.2.9 F).
//
// [Affine] (§3.2.2/A7): ± over same-dimension POINT-bearing operands routes through the
// normalized Σλᵢ·ptᵢ analysis (λ tracked through lit-× / ÷ / ±): Σ=1→pt, Σ=0→vec, else
// quantity+[WarnAffine] — this is what makes dema/tema/(high+low)/2 type correctly.
//
// P1 scope notes (deliberate, additive): the TRANSITION/APP plane statements type their
// embedded expressions permissively (full plane checking: TRANSITION = P4, APP = post-v1);
// causality beyond [Delay] (scan cycles, @-resample legality) and the A13 liveness plan need
// the DAG IR and land with the P2 lowering.
//
// P3-T1 (Canvas): the CANVAS plane is now FULLY checked — prop schemas per primitive
// (canvas.ts, the single source shared with the T2 lowering), the coordinate rule kind→axis
// with inter-space [ErrDim] and the frozen composite anchor `dataExpr ± Npx` (const, §4.5 —
// resolved STRUCTURALLY at coordinate sites, never as arithmetic), canvas-only generators
// ([ErrFirewall] from ANALYSE — the §3.2.5 firewall now has its full trigger surface),
// container item policies (a prim block carries only props; an ANALYSE sink can never hang
// under a presentation event), tween/set self-paths, and the const-folded scene budgets
// ([ErrSceneBudget], display §7.3).

import type {
  Program, Stmt, Expr, BlockItem, UiChild, KindExpr as SurfaceKind, Arg, MatchArm, Pattern, DefStmt, PropEntry, PrimStmt, FieldAssign,
} from './ast.ts';
import { LITERAL_NODES, deparen, fnShapeCapable, isBareUnderscore, mentionsUnderscore, mentionsUnderscoreFreeArg } from './ast.ts';
// P1-c c.2 (D-C2/M3/M4) : le PRÉLUDE stdlib — résolution `ns.membre` du DERNIER recours,
// portée close des corps (siblings), remap frontière des diagnostics (spans décalés M4).
import { appliedParamIdxOf, isStdlibSpan, stdlibAggSeedOf, stdlibFnParamIdx, stdlibBody, stdlibEntryOfSpan, stdlibLookup, stdlibNs, stdlibNsDefsOf, stdlibNsMembers } from './stdlib-fns.ts';

// round T3-R11 : l'oracle de CAUSE constLen couvre les 10 genres littéraux du lowering.
// LITERAL_NODES (la règle grammaticale `literal`, écrite pour les DEFAULTS de champ) omet
// Rate (oubli grammatical : Span y est, Rate saute — flux.grammar:278) et Na (sentinelle,
// exclue cohérente côté grammaire) ; pour la CLASSIFICATION de cause, `R = 40/min` et
// `x = na` sont des littéraux au sens utilisateur — jamais « série/input/expression ».
const CONSTLEN_LIT_KINDS: ReadonlySet<string> = new Set([...LITERAL_NODES, 'Rate', 'Na']);
/** [R38] M5 — les mots-clés de SINK que la fourche de tête `IDENT {` peut avaler : quand les
 *  accolades LISENT comme des props, `assert { close, open }` se parse UiElement — et si
 *  `assert` est LIÉ (liaison Tier-1 légale), le sink disparaît sans un mot. grammar.md promet
 *  « the parser never forks on `{` » ; la re-scellée de grammaire est consignée owner
 *  (artefact généré, gate 0-conflit §4.5) — d'ici là, une tête d'élément UI ne porte JAMAIS
 *  un nom de sink. */
const SINK_HEAD_KEYWORDS: ReadonlySet<string> = new Set(['plot', 'mark', 'fill', 'alert', 'assert']);
/** [R40] ce qui est PUR dans le corps d'un hook d'ANALYSE — la LISTE BLANCHE nommée dont la
 *  ceinture §3.2.5 est le complément : une liaison de travail, et un statement déjà en
 *  erreur (le diagnostic est déjà émis, ne pas doubler). Tout le reste est hors-place, y
 *  compris un kind ajouté demain à l'union Stmt : il hérite du refus d'office. Le témoin
 *  d'infer.test.mjs ÉNUMÈRE l'union et n'admet d'exception que celles nommées ici. */
export const ANALYSIS_HOOK_PURE_KINDS: ReadonlySet<string> = new Set(['Bind', 'ErrorStmt']);  // [R41] F1 : le tag RÉEL de l'union est 'ErrorStmt' (ast.ts) — 'Error' était un nom MORT, l'exemption annoncée n'était jamais délivrée (double diagnostic + message faux « statement de PRÉSENTATION (errorstmt) … poser sous render: » sur un mot réservé)
const SINK_KINDS: ReadonlySet<string> = new Set(['Plot', 'Mark', 'Fill', 'ColorBars', 'Alert', 'Assert']);
const DECL_KINDS: ReadonlySet<string> = new Set(['Def', 'TypeDecl', 'VariantDecl', 'RecordDecl', 'Repr', 'Tool', 'App', 'Import']);
import type { Kind } from './kinds.ts';
import {
  TOP, BOT, LIT, RATIO, SIGNAL, DIR, NUM, QUANTITY, STRING, COLOR, CLOCK, UI, FN,
  PRICE, LEVEL, VOLUME, PV, TIME, DURATION, PERIOD, BARINDEX, BARSPAN, SLOPE, ANGLE,
  osc, OSC_FULL, vec, record, kindEq, showKind, leq, join, addClass, mulClass, divClass,
  cmpOrd, cmpEq, cmpEqSelectGates, measCmpGateOk, measKeyGateOkDeep, presentable, fillOperand, namedKind, isScalar, F64, DIM0, joinPrec,
  measNum, measOfKind, measLegOf, assetCompat, assetTagOf, assetKeyError, assetJoin, dimEq,
  normAsset, consumedEqSort,
} from './kinds.ts';
import type { Dim } from './kinds.ts';
import type { Fold, MeasTag } from './units.ts';
import {
  unitSymbol, measTagOf, measToUnit, measCompose, measScaleTag, measTagEq, measScaleEq, foldIsId,
  ratIsOne, showMeasTag, isTimeFamily, isAffineStandalone, measProductLeg, parseUnitMap, AFFINE_CTORS,
  UNITS_CATALOGUE_VERSION,
} from './units.ts';
import { type Dec, parseDec, addDec, mulDec, negDec, divDec, rescale, fromF64, toF64 } from './decimal.ts'; // A11 : LA routine exacte (partagée avec le lowering)
import { type ColTy, type Pat, useful1, usefulness, wilds, ctorP, nonExhaustiveWitness, showPat, WILD, WILD_ROW, NA_ROW, NA_P, PLAIN_P } from './usefulness.ts'; // F (sceaux α+β) : l'autorité d'exhaustivité de match
import { keyReject } from './collections.ts'; // S2 : gate d'admissibilité de clé §4 (motifs nommés)
// pilier CALCUL (DESIGN-flux-compute §2.1/§2.2) : la FORME Table (SSOT partagée avec dag.ts)
import { TABLE_VERBS, TABLE_LIVE, TABLE_COUNT, tableShapeOf, mkTableKind, rowKindOf, colElAdmissible, AGG_REDUCERS, PIVOT_REDUCERS, EXPANDING_REDUCERS, type TableShape } from './table.ts';
import { decOperand } from './kinds.ts';
import { groupKeyComps } from './table-order.ts';
import { collectPresentOverrides, findColorChannel } from './present-override.ts';
// P3-T1 : tables du plan CANVAS (source unique typage ⇄ lowering T2)
import {
  CANVAS_BUILTINS, WAVE_KINDS, BLEND_MODES, EASE_NAMES, EASE_CALL_ARITY,
  GROUP_PROPS, REPEAT_PROPS, EFFECT_PROPS, CONTENT_PRIMS, propsForPrim, sceneBudget, sceneValueBudget, splitAnchor, hasScreenLeaf, isCanvasChild,
  parsePathData, litDurMs, litSpanBars, authoredCharViolation,
  SCREEN_FIELDS, SELF_FIELDS as CANVAS_SELF_FIELDS,
} from './canvas.ts';
import type { CanvasSig, PropSpec } from './canvas.ts';

import { N_MAX, MAX_NODES, MAX_EXPR_DEPTH, implicitLenHi, MAX_SCENE_INSTANCES, SPAWN_POOL_CAP, POLY_N_MAX, MAX_PIVOT_COLS, MAT_MAX, HULL_MAX, FN_LAM_DEPTH_MAX, N_CMP_MAX, VEC_SORT_MAX } from './limits.ts'; // §3.2.7 : bornes structurelles + borne implicite P2.5 + budgets de scène P3 + borne comparateur c.3, SOURCE UNIQUE (compile ≡ runtime)

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  from: number;
  to: number;
  /** AJOUT ADDITIF P8(0) (éditeur) : posé sur les SEULS [ErrUnbound] — le site d'émission
   * était-il en contexte CANVAS (canvasDepth > 0) ? Le did-you-mean de l'éditeur n'offre les
   * host-refs canvas (self/screen/hover…) que si vrai — la vérité vient du compteur RÉEL au
   * site, jamais d'une seconde carte de spans (les 12+ sites this.canvas() dériveraient). */
  canvas?: boolean;
}

export interface InferResult {
  diagnostics: Diagnostic[];
  /** kind of each top-level statement's main value, for goldens (bind name / sink label). */
  summary: string[];
  /** N_max dynamique (§3.2.7) : la période/fenêtre/délai RÉEL maximal du programme — bornes-hautes de
   * knobs comprises (via `cvMax`). 0 si aucun kernel. Enregistré au pack ⇒ le loader gate nMax ≥ maxLen. */
  maxLen: number;
  /** T6b : table des CONSTRUCTEURS de variants (clés : nom simple ET `Type.Ctor`) — le
   * lowering en dérive le TAG (index) et l'arité de charge. Source UNIQUE (zéro re-parse).
   * S2 (revue R13 S13b) : + les kinds DÉCLARÉS des charges (table structurelle, R23-safe —
   * jamais une nodeAnn) — le ctor est un site DONNEUR pour une charge marqueur C.empty. */
  ctors: ReadonlyMap<string, { variant: string; index: number; arity: number; payload: readonly Kind[] }>;
  /** T6b : nombre de SLOTS de charge d'un variant (max des arités de ses constructeurs) —
   * la largeur du bundle {_tag, _p0.._p(m−1)}. */
  variantSlots: ReadonlyMap<string, number>;
  /** Per-AST-node principal synthesis, identity-keyed (P2 API note, as-built). CAVEAT:
   * a def body re-synthesized per call site keeps its LAST instantiation — consumers
   * (DAG lowering) read TOP-LEVEL sites only and re-derive inside inlined bodies. */
  nodes: ReadonlyMap<object, NodeAnnotation>;
  /** A14 (units §2/§3) : les FOLDS de conversion exacts décidés par l'inférence, clés
   * PAR-CHEMIN-D'APPEL (l'inférence re-synthétise chaque corps de def PAR SITE — la seule
   * passe qui connaît le tag au bon moment ; `nodes` garde la DERNIÈRE instanciation, donc
   * inutilisable pour une valeur). L'abaissement (qui inline les defs avec les MÊMES objets
   * CallExpr) relit chaque fold via `measKeyOf(pile-de-sites, nœud)` et l'émet en nœuds DAG
   * const-arithmétiques ordinaires ⇒ interpréteur ≡ WASM byte-identique par construction. */
  measFolds: ReadonlyMap<string, MeasFoldAnn>;
  /** Résout la clé de fold d'un (chemin d'objets CallExpr, nœud AST) — null si jamais visité. */
  measKeyOf: (path: readonly object[], node: object) => string | null;
}

/** A14 : fold(s) épinglés d'un nœud.
 *   • `×`/`÷` : la forme FUSIONNÉE exacte — les rationnels par-opérande (nL/dL, nR/dR)
 *     de la collision se réécrivent en multiplicateurs ENTIERS par-opérande + UNE division
 *     entière du résultat : `×` ⇒ ((a·nL)·(b·nR))/(dL·dR) ; `÷` ⇒ ((a·nL·dR))/((b·nR·dL)).
 *     C'est ce qui rend `meas[km] ÷ meas[km·h⁻¹]` EXACT (2·3600/1 = 7200, jamais
 *     2/(1/3600) — « carries the ×3600 exactly », units §2) — la division arrondit UNE fois.
 *   • `call` : toUnit/meas.valueIn/decode d'input — la forme (x·n [+a])/d de la routine.
 * Champs absents = neutres. */
export interface MeasFoldAnn {
  /** multiplicateur ENTIER de l'opérande gauche (×/÷). */
  l?: number;
  /** multiplicateur ENTIER de l'opérande droit (×/÷). */
  r?: number;
  /** diviseur ENTIER du résultat (× seulement — le ÷ fusionne tout dans les opérandes). */
  div?: number;
  call?: Fold;
}

export interface NodeAnnotation {
  kind: Kind;
  cv?: number;
  cvMax?: number;
  maybeNa?: boolean;
  poison?: boolean;
  /** R21-Z2 : la valeur de CHAÎNE const (clés series, T9) — le « jumeau typé du strEnv ».
   * La donnée était DÉJÀ là (nodeAnn stocke le Synth entier) ; l'interface la masquait, et
   * le lowering re-dérivait un SOUS-ensemble syntaxique (String|Ident) des formes qu'infer
   * prouve (Paren, valeur-de-bloc, retour-de-def…) — divergence fail-closed. */
  sv?: string;
  /** T7-PSL (patron R21-Z2 rejoué) : la teinte LIVE de l'expression (Synth.live, formant
   * §3.2.5) — la donnée était DÉJÀ là (nodeAnn stocke le Synth entier), démasquée pour
   * l'attribution PER-SINK du lowering. Lue aux sites TOP-LEVEL seuls (le caveat de
   * `nodes` : un corps de def re-synthétisé garde sa DERNIÈRE instanciation — les exprs de
   * sink sont top-level par construction, l'usage sanctionné). */
  live?: boolean;
}

// synthesis result: principal kind + const-value tracking (bounds, osc shifting, [Affine] λ)
interface Synth {
  kind: Kind;
  cv?: number; // const-folded value, when statically known
  cvMax?: number; // worst-case bound (input ranges — §3.2.4c allocates the range hi)
  /** P2.5 (revue P3-B F1) : plafond implicite d'un input SANS hi déclaré, S'IL est utilisé comme
   * LONGUEUR — implicitLenHi(def, lo), le miroir EXACT de l'allocation wasm (resolveDag effHi).
   * LU UNIQUEMENT par le slot litNat (trackLen → maxLen manifeste/loader-gate) : jamais par 'cap'
   * ni un ret ⇒ l'ACCEPTATION reste invariante (un knob-VALEUR le porte mais personne ne le lit). */
  lenHiImplicit?: number;
  affine?: { lam: number; dim: Dim; asset?: import('./kinds.ts').AssetTag } | null; // Σλ over same-dim points (A7) ; R73-Z2 : le tag A9 RIDE l'état affine (la re-dérivation ×/÷ le restaurait NU — dissolution silencieuse du milieu OHLC d'une série étrangère)
  /** A14 §4 : Σλ sur POINTS de MÊME ÉCHELLE affine (la route [Affine] DURCIE des mesures —
   * Σλ=1→point, Σλ=0→delta, sinon [ErrDim] à la consommation ; `scale` = la map sans bit). */
  measAffine?: { lam: number; scale: MeasTag } | null;
  affineWarned?: boolean; // [WarnAffine] already emitted for this root combination
  consumed?: boolean; // read at least once ([WarnTop] tracking)
  maybeNa?: boolean; // na provenance (⊥-branch joins, delay warm-up, safe-nav, index) — [Match] coverage
  live?: boolean; // #8 (T7-item8 §3) : provenance « EN FORMATION » (live(e), frontière barre n−1) — RIDE les combinateurs pointwise (miroir du sous-ensemble maybeNa, fail-closed : sur-taguer est bénin, un taint perdu = TROU pare-feu/repaint) ; les entrées d'ANALYSE (applySig/tableVerb/delay e[n]/@-LHS/alert/assert/scan/stateful) REJETTENT [ErrFirewall] ; l'affichage (plot/mark/fill/color bars) reste LIBRE ; le clock live de @ est la route own-HTF sanctionnée (§3d). Absent = confirmé. Porté au DAG au #8.2 ; DÉMASQUÉ dans NodeAnnotation au T7-PSL (l'attribution per-sink lit nodeAnn aux sites top-level).
  poison?: boolean; // ⊤ already diagnosed upstream (anti-cascade)
  sv?: string; // T9 : valeur d'une CHAÎNE CONST (littéral, ou paramètre de def lié à un littéral) — porte la clé de `series(k)` À TRAVERS les defs, pour que les TAGS D'ACTIF (A9) restent PRÉCIS (sans elle, `def px(k) = series(k).close` typerait price[⊤,⊤] et `px("BTC") + px("ETH")` passerait en silence). Jumeau typé du `strEnv` du lowering.
  dec?: Dec; // T7a (A11) : la valeur point-fixe EXACTE d'une expression décimale CONST (littéral, ± × −, decimal.div/round, toDecimal) — `decVal` en est le f64 correctement arrondi. Sert au const-fold décimal ET au check plancher/plage d'un défaut d'input : la loi « toute forme produisant V ≡ le littéral V » vaut ainsi EXACTEMENT.
  decVal?: number; // valeur numérique d'un littéral Dec (`1.5d`→1.5, lossy-float) — SÉPARÉE de `cv` (qu'un Dec n'a PAS, pour rester non-const-folable en index : `close[1.5d]`=ErrTotal). Lue UNIQUEMENT par identDefVal (check plancher/plage d'un défaut d'input Dec-bind, #13-Ident/B), JAMAIS par le const-fold. Dispo pour S3 (box-sizes P&F).
  /** P1-a fns : la VALEUR STATIQUE d'une expression-fonction (DESIGN-flux-first-class-fns §2) —
   * une donnée de COMPILATION, effacée par instanciation avant le DAG.
   * INVARIANT I1 : `kind.k === 'fn'` ⟺ `fn` présent. Producteurs FERMÉS : Arrow-synth,
   * réf-de-def nue aux positions fn-capables (synthFnCapable), if-de-fonctions (sel), corps
   * de def/lambda qui REND fn (ride naturel). Le treillis garantit qu'aucun merge ne peut
   * fabriquer la sorte sans la valeur (join(fn, κ) = ⊤ TOUJOURS, kinds.ts). */
  fn?: FnVal;
  /** P1-d (D-D1) : les CHAMPS-FONCTION d'un record de config — le 4e rail du patron
   * strEnv/fnEnv. INVARIANT I1-bis : présent ⟹ kind.k === 'record' et le kind ne porte
   * QUE les data-fields (jamais une sorte fn dans un record — I1 intact) ; les noms de
   * fnFields et du kind sont DISJOINTS. Un record à fnFields est STATIQUE (D-D2) : il ne
   * se matérialise jamais (carriesFn aux sites de refus fn), il se PROJETTE (Member →
   * FN-synth), se DESTRUCTURE, traverse les defs et se joint par SEL par-champ. */
  fnFields?: ReadonlyMap<string, FnVal>;
}

/** P1-a fns : le domaine des valeurs-fonctions STATIQUES.
 * - `def` : réf-de-def nue (`band`) — corps CLOS (new Env(null)), le miroir exact d'un appel.
 * - `lam` : lambda (ou corps-placeholder `_` normalisé) + son ENV DE CAPTURE. Capture =
 *   SNAPSHOT à la création (lexicalité stricte : « le dernier bind gagne » du lowering rend
 *   le snapshot obligatoire — une lambda voit le monde de sa DÉFINITION, jamais celui de
 *   l'apply). `inline` : lambda ÉCRITE à sa position HO (chemin historique lambdaArg) —
 *   env par référence (appliquée immédiatement, jamais échappée) et PAS de segment measPath
 *   (byte-compat des clés de fold A14) ; une lambda LIABLE (bound) snapshotte et pousse son
 *   site d'apply (deux applies d'une même lambda ne collisionnent jamais leurs clés meas).
 *   Identité d'occurs-check = l'OBJET `body`.
 * - `sel` : `if c then g else h` — la SÉLECTION peut être runtime, les FONCTIONS jamais
 *   (§7.2) ; la condition est VÉRIFIÉE à la CRÉATION (capture-correcte par construction),
 *   l'apply DISTRIBUE sur les branches (le dag émet un `select` de deux applies). */
type FnVal =
  | { fk: 'def'; def: DefStmt }
  // R3 F-4 : `key` = l'identité de FERMETURE (objet frais PAR ÉVALUATION de l'Arrow) — la
  // clé d'occurs-check. L'identité de CORPS refusait la composition IMBRIQUÉE
  // (compose(compose(a,b),c) : deux fermetures distinctes du MÊME Arrow partageaient le
  // corps → faux ErrTotalRec sur un programme FINI, prouvé au témoin dédoublé). omega/Y
  // restent attrapés (l'auto-application re-rencontre la MÊME fermeture) ; la terminaison
  // absolue reste garantie par FN_LAM_DEPTH_MAX + le budget d'expansion.
  | { fk: 'lam'; params: string[]; body: Expr; env: Env; key: object; inline?: true }
  | { fk: 'sel'; cond: Synth; t: FnVal; f: FnVal };

/** P1-c c.3 (M9) : les ARITÉS d'une valeur-fonction — def/lam par params.length, `sel`
 * par SES BRANCHES (récursif : un sel de sels collecte toutes les feuilles). Le routage
 * clé/comparateur prend la branche t (le contrat D-C3 au mot) ; la garde M9 refuse un
 * mélange 1↔2 NOMMÉ avant tout apply (à la place d'un échec d'arité profond illisible). */
/** c3 F-4 : les arités EFFECTIVES d'une valeur-fonction, PAR FEUILLE — un def à DÉFAUTS
 * admet tout [requis..len] (def k(x, y = 2) est une clé d'arité 1 AUSSI) ; lam = {len} ;
 * sel = ses feuilles. Le routage flex intersecte (miroir dag.dagFnValLeafAritySets). */
function fnValLeafAritySets(v: FnVal, out: Array<Set<number>>): void {
  if (v.fk === 'sel') { fnValLeafAritySets(v.t, out); fnValLeafAritySets(v.f, out); return; }
  if (v.fk === 'def') {
    const req = v.def.params.filter((pp) => pp.default_ === null).length;
    const set = new Set<number>();
    for (let k = req; k <= v.def.params.length; k++) set.add(k);
    out.push(set);
    return;
  }
  out.push(new Set([v.params.length]));
}

const synth = (kind: Kind, extra: Partial<Synth> = {}): Synth => ({ kind, ...extra });

/** A9 : fusion de tags compatibles (⊤/null absorbé par la composante concrète) — miroir
 * du merge d'addClass ; absent+absent = absent (mono-actif intact). */
function assetMergeOf(a: import('./kinds.ts').AssetTag | undefined, b: import('./kinds.ts').AssetTag | undefined): import('./kinds.ts').AssetTag | undefined {
  if (a === undefined && b === undefined) return undefined;
  if (a === undefined || b === undefined) return a ?? b;
  // R71-Z2 : normAsset — miroir du producteur assetMerge (kinds) : la paire sentinelle
  // complétée par la fusion ({#primary,⊤}+{⊤,#baseccy}) doit collapser à ABSENT (R14).
  return normAsset({ base: a.base === null ? b.base : a.base, quote: a.quote === null ? b.quote : a.quote });
}

// ── builtin catalog (P1 slice of §4.2 — every signature FAMILY represented) ─

type ParamSpec =
  | { p: 'alpha' } // α ≤ quantity, joined across α-positions ([CallPoly])
  | { p: 'litNat' } // kernel length (registry param — an unbounded input is fine; ≤ N_max when known)
  | { p: 'cap' } // MEMORY capacity — const-folded or range-bounded input required (§3.2.4c)
  | { p: 'count' } // R5-Z3 : compteur TOTAL (k de topK) — kind lit/num comme litNat, mais AUCUNE
  //   borne de valeur ni trackLen : la sémantique du lowering est totale (⌊k⌋ ; na/±∞/≤0 ⇒ rien ;
  //   >n ⇒ tout) et IDENTIQUE const/runtime — une valeur que le runtime accepte totalement ne
  //   peut jamais être un rejet de compile (symétrie éditeur↔pack scellé), et k ne dimensionne
  //   AUCUNE allocation (keep = min(k, n), n ≤ VEC_SORT_MAX)
  | { p: 'dscale' } // R14-Z6 : scale DÉCIMAL (decimal.div/round/toDecimal) — kind-check seul ;
  //   le domaine 0..38 CONST est gardé par decFold.badScale (miroir exact du dag), pour toutes
  //   les formes (inline/bind/défaut de knob). JAMAIS trackLen : un scale n'est PAS une
  //   longueur (typé litNat il gonflait maxLen du manifeste — scale 38 écrasait la vraie
  //   longueur 5 — et un scale négatif recevait le message « longueur » du mauvais domaine).
  | { p: 'kind'; kind: Kind }
  | { p: 'off' } // S1 flux-collections : OFFSET const ≥ 0 (at de vec.slice) — miroir de `cap`
  //   (lit const-foldé, entier, 0 ≤ at ≤ N_max) SANS l'exigence > 0 et SANS trackLen (un
  //   offset n'alloue rien). Un décimal-lit y meurt à l'infer (k === 'lit' passe mais cv
  //   undefined ⇒ ErrTotal) — même clôture décimale que `cap`, loi (a) sans liste fermée.
  | { p: 'ordIdx' } // R26-Z6 : indice ORDINAL de vec.setAt/update — gate DEC-ONLY à l'infer
  //   (un décimal comme indice est ill-typé : la sœur READ v[i] le rejette « ordinal (num) »
  //   à l'infer, mais setAt/update ne l'avaient qu'au belt notBundle du lowering ⇒ bind mort
  //   ET défaut de knob compilaient 0-diagnostic et TOURNAIENT). Hors décimal : comportement
  //   'any' byte-identique — ne pas élargir une gate en plein sceau (le belt garde le reste).
  | { p: 'lambda'; arity: number | readonly number[]; binds: Array<{ arg: number; el?: boolean }> } // second-class lambda ([Lam]):
  //   params bound from prior args (el: the vec ELEMENT kind of that arg).
  //   P1-c c.3 (D-C3/M9) : `arity` TABLEAU = position FLEXIBLE routée par l'ARITÉ DE LA
  //   VALEUR (lam.params.length / def.params.length / sel→branches) — [1, 2] sur
  //   vec.sortBy/topK SEULS (liste fermée) : arité 1 = clé (chemin scellé INCHANGÉ, l'Arrow
  //   écrite et le wrap `_` restent octet pour octet), arité 2 = comparateur (a, b) -> dir.
  | { p: 'any' };

interface Sig {
  params: Array<ParamSpec & { name?: string; opt?: boolean }>;
  ret: (alpha: Kind | null, args: Synth[]) => Kind;
  /** S1 flux-collections : valeur CONST du résultat quand elle est STRUCTURELLE (vec.cap → N
   * du kind) — posée en `cv` sur la Synth, pour que le résultat nourrisse les positions
   * const-foldées (cap/litNat/off) en aval : `v.slice(0, v.cap())` compile. */
  cvOf?: (args: Synth[]) => number | undefined;
  /** S1 (revue R1) : le ret enveloppe un JOIN seed⊔corps dans un vec (vec.scan) — les filets
   * R40/R41 d'applySig doivent voir l'élément À TRAVERS l'enveloppe. JAMAIS posé sur un ret
   * PASSTHROUGH de arg0 (vec.update/topK…) : la chasse aux paires y nommerait des opérandes
   * qui ne participent à aucun join (l'indice, le compteur k) et fabriquerait un
   * WarnBranchDim FAUX sur un programme légal — la leçon R42-Z6 exactement. */
  joinRet?: true;
  /** R114-Z2 : réducteur HO à ACCUMULATEUR (loop / vec.fold / vec.scan) — leur ret joignait
   * seed⊔corps au niveau KIND (`join` brut) : le point⊔delta same-actif s'effaçait en quantity
   * NU, droppant l'actif que joinBranches porte depuis R113 (l'asymétrie que R40 documentait :
   * « scan/stateful passent par joinBranches qui DIAGNOSTIQUE »). applySig délègue le join à
   * joinBranches (UNE source de vérité : gates pending, clash repr/⊤ nommé, WarnBranchDim,
   * portage affine lam=2) ; combiné à joinRet (slot EL d'un vec), un pending PORTÉ ne peut pas
   * être figé dans un Kind d'élément (R113b) — rejet franc par les messagers standard. */
  accJoin?: true;
  /** A14-R31 : slot VALEUR d'un verbe d'ÉCRITURE vec (setAt/update/push) — index de l'arg
   * écrit (le λ pour update : son ret). Écrire ≡ CONSTRUIRE : l'el rendu est le JOIN
   * littéral (adoption lit, widen linéaire §2, point-⊤ nommé §1.4, feuilles R116) — le
   * ret verbatim mistaggait (°F écrit dans un vec °C lu 212 au lieu de 100 ; m dans km
   * ×1000, 5 moteurs d'accord). R79-Z2 avait fermé le slot INDEX ; la VALEUR restait. */
  elWrite?: number;
}

const A: ParamSpec & { opt?: boolean } = { p: 'alpha' };
const LN: ParamSpec & { opt?: boolean } = { p: 'litNat' };
/** P1-c c.3 (D-C3) : l'arité FLEXIBLE des positions de TRI (vec.sortBy/topK SEULS) —
 * `[1, 2]` : clé (1) | comparateur (2), routée par l'ARITÉ DE LA VALEUR (M9). */
const SORT_FLEX_ARITY: readonly number[] = [1, 2];
const DS: ParamSpec & { opt?: boolean } = { p: 'dscale' }; // R14-Z6
const K = (kind: Kind): ParamSpec => ({ p: 'kind', kind });
const rec = (names: string[], kind: Kind): Kind => record(names.map((name) => ({ name, kind })));
const bands = rec(['upper', 'middle', 'lower'], PRICE);

/** revue R2-Z2 : porte le tag d'actif A9 de la source α sur un résultat DIMENSIONNÉ. Les
 *  indicateurs bâtis sur `fixed()` rendaient un dim CONSTANT non-taggé ⇒ ils JETAIENT le tag
 *  (vwma/momentum/macd/bollinger… de `series("BTC")` typaient price[⊤,⊤] et `vwma(BTC)+vwma(ETH)`
 *  contournait la gate ± en silence, comme F1/recipDim mais dans la couche sig). Loi de portage :
 *  `pv` (P¹V¹, money-flow) DROP la base ; sinon porte (base, quote). α null (sonde `ret(null,[])`)
 *  ou non-taggé (chart primaire) : résultat INCHANGÉ (mono-actif intact). Miroir de `ma`/`delta`. */
const rideAsset = (result: Kind, alpha: Kind | null): Kind => {
  if (alpha === null || alpha.k !== 'dim' || alpha.asset === undefined || result.k !== 'dim') return result;
  const isPv = result.dim.P !== 0 && result.dim.V !== 0;
  return { ...result, asset: isPv ? { base: null, quote: alpha.asset.quote } : alpha.asset };
};
const bandsOf = (a: Kind | null): Kind => rec(['upper', 'middle', 'lower'], rideAsset(PRICE, a));

/** δ(α): the difference kind — pt(d)→vec(d), osc shifts to a centred envelope, else α.
 * A14 §4 : les familles de différence mappent le bit affine point→delta sur la MÊME map
 * (change/stdev → δ(α), unit-correct — une correction, pas une perte). */
function delta(a: Kind): Kind {
  if (a.k === 'num' && a.meas?.bit === 'point') return measNum({ units: a.meas.units, bit: 'delta' });
  if (a.k === 'dim' && a.pt) return { ...a, pt: false };
  if (a.k === 'osc') {
    const w = a.hi - a.lo;
    return osc(-w, w);
  }
  if (a.k === 'lit') return NUM;
  // [R127] miroir R126 sur la voie DELTA : une différence/dispersion de TAUX est une magnitude,
  // pas un taux (jumeau fx−fx→ratio §3.1) — l'annotation de paire tombe, sinon change/stdev/
  // stderr/% ré-armaient la conversion × (le tag A9 des dims ride toujours, branche pt ci-dessus).
  return dropFxPair(a);
}

/** A9 [R126/R127/R128] — UNE SOURCE DE VÉRITÉ pour le drop de l'annotation de PAIRE fx : tout
 * transform NON-préservant-de-taux (jumeaux fx×fx→num §3.4, fx±fx→ratio §3.1 : pow/sqrt, ±lit,
 * réducteurs Σλ≠1 change/sum/cum/stdev/%, prime bs, agrégats table sum/cum) doit APPELER CECI —
 * l'annotation fx est un déclencheur ACTIF de conversion × ; la garder sur une magnitude ré-arme
 * la conversion en silence. Ne touche QUE `ratio.fx` : le tag A9 des `dim` ride toujours (R112/R118).
 * La classe a fui 3 rounds (R126→R127→R128, routes de dispatch séparées) faute de ce point unique. */
function dropFxPair(k: Kind): Kind {
  return k.k === 'ratio' && k.fx !== undefined ? RATIO : k;
}

/** A11 : re-tague la REPRÉSENTATION d'un kind numérique (dimension et rôle INTACTS — les
 * deux axes sont orthogonaux). Un kind non-numérique passe inchangé (l'arité gate en amont). */
function withRepr(k: Kind, repr: import('./kinds.ts').NumRepr): Kind {
  if (k.k === 'lit') return { k: 'lit', repr };
  if (k.k === 'dim') return { ...k, repr };
  return k; // ratio/osc/num/… : sans représentation (sans-dim) — inchangé
}

/** R24-Z6 : la precision DÉCLARÉE d'un kind décimal (null = i128 / kind non-décimal). */
function kindPrec(k: Kind | undefined): number | null {
  return k !== undefined && (k.k === 'lit' || k.k === 'dim') && k.repr.r === 'decimal' ? k.repr.precision : null;
}

/** R24-AUDIT : le kind porte-t-il une repr DÉCIMALE ? (lit ou dim — les autres scalaires
 *  sont f64 par nature, sans champ repr). */
function isDecKind(k: Kind): boolean {
  return (k.k === 'lit' || k.k === 'dim') && k.repr.r === 'decimal';
}

/** b35-F-1 ≡ c21-F-1 (HIGH) rév. c28-F-3 : la moitié de KIND de la décision « le gate
 * récepteur parlera » — elle ne se lit plus SEULE : la condition COMPLÈTE est
 * vecReceiverGateWillSpeak ci-dessous (poison compris), et c'est ELLE que gate, skip
 * et compléments lisent (grep vecReceiverGateWillSpeak fait foi — c24-F-5, jamais de
 * compte de lecteurs). Leçon scanK/c8-F1 : deux écritures de la même décision
 * divergent (v19 ⊤ trop large, v20 skip trop large, v25 clause d'un seul côté).
 * Vrai ssi : récepteur non-vec hors ⊤/⊥ (anti-cascade), OU vec à éléments
 * bundle/décimaux (la ceinture). Sur ⊥/⊤ le funnel TYPE ses clés (leurs fautes
 * PROPRES — firewall, mesure — parlent comme à PRE). */
const vecReceiverGateSpeaks = (rk: Kind): boolean =>
  (rk.k !== 'vec' && rk.k !== 'top' && rk.k !== 'bot')
  || (rk.k === 'vec' && (isBundleKind(rk.el) || isDecKind(rk.el)));

/** b40-F-1 ≡ c26-F-1 : LA condition COMPLÈTE « le gate récepteur PARLERA » — le gate
 * (post-pass where/sortBy/topK/slice) et le skip du funnel lisent CETTE fonction, pas
 * seulement le prédicat de kind. La moitié partagée ne suffisait pas : la clause poison
 * retirée d'un seul côté (v25) = « personne ne parle » sur un récepteur POISON à kind
 * parlant (48 cellules ≡ PRE perdues). « poison ⇒ ⊤ » est FAUX : un Synth poison peut
 * porter record/vec (champ-fn refusé, littéral à dimension effacée, binder for,
 * ret:'arg0' fautif). L'anti-cascade du gate (Post-v22 (5) : le miroir EXACT) vit ICI —
 * UNE écriture ; ne PAS compter les lecteurs (c24-F-5) : grep vecReceiverGateWillSpeak
 * fait foi (protocole 8c). */
const vecReceiverGateWillSpeak = (s: { kind: Kind; poison?: boolean }): boolean =>
  s.poison !== true && vecReceiverGateSpeaks(s.kind);

/** P1-d (D-D2) : « cette valeur PORTE une fonction » — LA règle UNE des sites de refus
 * de matérialisation (vec-el, graine, plot/sinks, charge de ctor, delay, …) : une sorte
 * fn OU un record de config (fnFields). UN prédicat, tous les lecteurs (grep carriesFn
 * fait foi — c24-F-5, jamais de compte). */
const carriesFn = (s: { kind: Kind; fnFields?: ReadonlyMap<string, FnVal> }): boolean =>
  s.kind.k === 'fn' || s.fnFields !== undefined;

/** b49-F-2 ≡ b50-F-5 ≡ c36-F-3 : LE prédicat des deux ns RÉSERVÉS au dispatch NU
 * (unit/meas, A14) — UNE écriture, tous les lecteurs (grep isReservedNs fait foi ;
 * les littéraux dupliqués divergeaient déjà 3× dans ce volet). */
export const isReservedNs = (n: string): boolean => n === 'unit' || n === 'meas';

/** P1-d (D-D2) : le message UNIQUE du refus de matérialisation d'une config — chaque
 * site l'appelle avec SON contexte (le remède est toujours le même : projeter ou
 * passer au def). */
const configRefusalMsg = (fnFields: ReadonlyMap<string, FnVal>, quoi: string): string =>
  `${quoi} : un record de config est STATIQUE (champs-fonction : ${[...fnFields.keys()].join(', ')}) — il ne se matérialise pas (fns D-D2) ; projeter un champ (cfg.champ ; « (cfg).champ » si le nom est réservé unit/meas) ou passer la config entière à un def`;

/** b30-F-2 : LE prédicat de scalarité côté infer — miroir du isBundleNode de lowering.
 * Un container (Map/Set/Deque/Tree) est un record au dag : le même notBundle le refuse
 * avec le même texte. UNE liste pour TOUS les sites de scalarité du contrat — clé
 * sortBy/topK, prédicat where (vec ET containers deque/Set/Map), funnel des clés
 * normalisées ; ne PAS compter les lecteurs ici (c17-F-4 : « trois » était faux à la
 * naissance) — grep isBundleKind fait foi. Hier deux listes divergentes (record/vec/
 * variant à l'infer vs tout-record au dag = 15 miroirs rompus Map/Set/Deque). */
const isBundleKind = (k: Kind): boolean =>
  k.k === 'record' || k.k === 'vec' || k.k === 'variant' || k.k === 'map' || k.k === 'set' || k.k === 'deque' || k.k === 'tree';

const ma: Sig = { params: [A, { ...LN, opt: true }], ret: (a) => a ?? TOP };
// D17 (invariant passe B « opt ⟺ défaut de lowering ») : la variante période-REQUISE —
// pour les kernels SANS défaut au lowering (l'appel minimal était infer-clean puis
// « arité hors tranche » au dag : la sig MENTAIT). L'énumération def-precedence.test L
// prouve mécaniquement que chaque sig restante honore son appel minimal.
const maReq: Sig = { params: [A, LN], ret: (a) => a ?? TOP };
const oscSig = (lo: number, hi: number, n = 2): Sig =>
  ({ params: Array.from({ length: n }, (_, i) => (i === 0 ? A : { ...LN, opt: true })), ret: () => osc(lo, hi) });
const fixed = (ret: Kind, params: Array<ParamSpec & { name?: string; opt?: boolean }> = [A, { ...LN, opt: true }]): Sig =>
  ({ params, ret: () => ret });

const BUILTINS: Record<string, Sig> = {
  // moyennes/tendance — (src:α, len:lit)→α (A7 affine-preserving)
  sma: ma, ema: ma, wma: ma, smma: ma, dema: ma, tema: ma, hma: ma, // D17 : défauts registry câblés au lowering (20/20/20/7/9/9/16)
  alma: { params: [A, { ...LN, opt: true }, { ...K(NUM), opt: true }, { ...K(NUM), opt: true }], ret: (a) => a ?? TOP }, // sig PROPRE (E2 §5) : (série, période?=9, offset?=0.85, sigma?=6) — offset/sigma = SCALAIRES K(NUM) fractionnaires (dé-partagée de `ma` : la forme 2-params cachait les 2 knobs Legoux)
  hammingMa: ma, mcginleyDynamic: ma, kama: ma,
  lsma: { params: [A, LN], ret: (a) => a ?? TOP }, // dé-partagé de `ma` (passe B) : période REQUISE (lowering, régression ≥2 pts) ; ret α-preserving (3·wma−2·sma, Σλ=1)
  vwma: { params: [A, LN], ret: (a) => rideAsset(PRICE, a) }, // rideAsset (R2-Z2) : une VWMA de series("BTC") EST un prix BTC — porte le tag α
  gmma: { params: [A], ret: (a) => rec([3, 5, 8, 10, 12, 15, 30, 35, 40, 45, 50, 60].map((p) => `ma${p}`), rideAsset(PRICE, a)) }, // 12 EMA (périodes Guppy), série seule — chaque bande porte le tag α
  // oscillateurs
  rsi: oscSig(0, 100), mfi: fixed(osc(0, 100), [{ ...LN, opt: true }]), ultimateOscillator: fixed(osc(0, 100), [LN, LN, LN]), // mfi SOURCELESS (H/L/C/V) — période (défaut 14, ≡ williamsR/atr) ; UO SOURCELESS (H/L/C) — 3 périodes REQUISES (BP/TR, lowering sans défaut)
  connorsRsi: oscSig(0, 100, 4), stochastic: fixed(rec(['k', 'd'], osc(0, 100)), [LN, LN]), // SOURCELESS (H/L/C) — (kPériode, dPériode)
  stochRsi: fixed(rec(['k', 'd'], osc(0, 100)), [A, LN, LN, { ...LN, opt: true }, { ...LN, opt: true }]), // (série, rsiP, stochP, smoothK?, smoothD?)
  cmo: fixed(osc(-100, 100), [A, LN]), tsi: fixed(osc(-100, 100), [A, LN, LN]), // périodes REQUISES (invariant passe B : opt ⟺ défaut de lowering)
  smiErgodic: fixed(rec(['smi', 'signal'], osc(-100, 100)), [A, LN, LN, LN]), // (série, longue, courte, signal)
  williamsR: fixed(osc(-100, 0), [{ ...LN, opt: true }]), // SOURCELESS (lit high/low/close) — juste la période (≡ atr)
  cci: fixed(OSC_FULL), trix: fixed(OSC_FULL, [A, LN]), coppock: fixed(OSC_FULL, [A, LN, LN, LN]),
  roc: fixed(OSC_FULL, [A, LN]), returns: fixed(OSC_FULL),
  fisher: fixed(rec(['fisher', 'trigger'], OSC_FULL), [{ ...LN, opt: true }]), // SOURCELESS (H/L) — (période?=9 registry) ; record {fisher, trigger=fisher[1]} ≡ natif 2 séries ; l'ancienne sig OSC_FULL sans période NI record était PARASITE (§8)
  stderr: { params: [A, LN], ret: (a) => delta(a ?? PRICE) }, // kernel PUBLIC (stdErrorBands §11) : erreur-type OLS fenêtrée — une DISPERSION (delta α-preserving ≡ stdev : suit la dimension de l'entrée, jamais un point-prix — stderr(volume) irait sinon sur l'axe prix, revue A MED)
  streak: fixed(NUM, [A]), // kernel PUBLIC (connorsRsi §9) : run-length SIGNÉ des hausses/baisses — émet TOUJOURS (0 sur égalité/trou/bar0, mirror natif)
  percentrank: fixed(osc(0, 100), [A, LN]), // kernel PUBLIC (connorsRsi §9) : % strict des p PRÉCÉDENTES < x (fenêtre exclut la courante)
  fisherv: fixed(osc(-0.999, 0.999), [A]), // kernel PUBLIC (fisher §8) : pré-lissage Ehlers clampé ±0.999 DANS le feedback — borné ∀ entrée
  iirhalf: { params: [A], ret: (a) => a ?? TOP }, // kernel PUBLIC (fisher §8) : y = 0.5·x + 0.5·y₁ (carry 0) — α-preserving ; ≡ natif en f64 (le natif re-arrondit son carry en f32 via out[] — politique f64, précédent mcginley)
  momentum: { params: [A, LN], ret: (a) => rideAsset(LEVEL, a) }, priceOscillator: { params: [A, LN, LN], ret: (a) => rideAsset(LEVEL, a) }, awesome: fixed(LEVEL, []), // awesome/accelerator SOURCELESS (H/L) = chart primaire
  accelerator: fixed(LEVEL, []), dpo: { params: [A, LN], ret: (a) => rideAsset(LEVEL, a) }, // momentum/priceOsc/dpo : une DIFFÉRENCE de prix de la source α = un level tagué α (R2-Z2)
  macd: { params: [A, { ...LN, opt: true }, { ...LN, opt: true }, { ...LN, opt: true }], ret: (a) => rec(['macd', 'signal', 'hist'], rideAsset(LEVEL, a)) },
  kdj: { params: [{ ...LN, opt: true }, { ...LN, opt: true }, { ...LN, opt: true }], ret: () => record([{ name: 'k', kind: osc(0, 100) }, { name: 'd', kind: osc(0, 100) }, { name: 'j', kind: NUM }]) }, // SOURCELESS (H/L/C — l'A était parasite, recette §2) ; (période?, kP?, dP?) défauts 9/3/3
  kdjs: { params: [A, LN], ret: (a) => a ?? TOP }, // lissage KDJ y=(1−1/p)·y₁+(1/p)·x seed-50 (kernel PUBLIC, invariant corpus) — α-preserving (Σλ=1 ; le seed 50 est un transitoire ~5p barres vers l'échelle de l'entrée)
  kst: fixed(rec(['kst', 'signal'], OSC_FULL), [A]),
  rvi: fixed(rec(['rvi', 'signal'], osc(-1, 1)), [LN]), // SOURCELESS (O/H/L/C) — période REQUISE (≡ famille record)
  chopZone: fixed(ANGLE, [{ ...LN, opt: true }]), accumulativeSwingIndex: fixed(NUM, [{ ...K(NUM), opt: true }]), // SOURCELESS — chopZone (H/L/C) : période EMA (défaut 34, canon TV ema34 + HH/LL 30 fixe) ; ASI (O/H/L/C) : limitMove T (défaut 1 natif) = SCALAIRE K(NUM), pas litNat (un T d'actif cher se compte en MILLIERS — litNat bornerait à N_max et gonflerait maxLen)
  // prix
  typical: fixed(PRICE, []), median: fixed(PRICE, []), balanceOfPower: fixed(osc(-1, 1), []),
  trueRange: fixed(LEVEL, []), tr: fixed(LEVEL, []),
  // volatilité/bandes
  stdev: { params: [A, LN], ret: (a) => delta(a ?? PRICE) }, atr: fixed(LEVEL, [{ ...LN, opt: true }]), // D17 : stdev sans défaut ; atr garde le sien (14)
  bollinger: { params: [A, { ...LN, opt: true }, { ...K(NUM), opt: true }], ret: (a) => bandsOf(a) }, keltner: { params: [A, LN, { ...K(NUM), opt: true }, { ...LN, opt: true }], ret: (a) => bandsOf(a) }, // keltner (série-centre, période, mult?, atrPériode?) ; mult = SCALAIRE K(NUM) ; bandes tagées α (R2-Z2)
  donchian: fixed(bands, [LN]), envelopes: { params: [A, LN, K(NUM)], ret: (a) => bandsOf(a) }, stdErrorBands: { params: [A, { ...LN, opt: true }, { ...K(NUM), opt: true }], ret: (a) => bandsOf(a) }, // donchian (période) SOURCELESS = chart primaire ; envelopes/stdErrorBands source α ⇒ bandes tagées
  bbw: fixed(RATIO, [A, { ...LN, opt: true }, { ...K(NUM), opt: true }]), historicalVolatility: fixed(RATIO, [A, LN]), chaikinVolatility: fixed(OSC_FULL, [LN]), // bbw : (série, période, mult?) — mult scalaire K(NUM) ; histVol/chaikinVol périodes REQUISES (passe B)
  ulcerIndex: fixed(osc(0, Infinity), [A, { ...LN, opt: true }]), // Ulcer Index Martin/StockCharts (décision owner) — √(sma(dd²,n)) ; ≥ 0 INCONDITIONNEL (√), mais ≤ 100 SEULEMENT si la série est positive (hh<0 sur série signée ⇒ dd>0 non borné — revue C HIGH : osc(0,100) était UNSOUND) ; (série, période? défaut 14)
  bbPctB: fixed(osc(0, 1), [A, { ...LN, opt: true }, { ...K(NUM), opt: true }]), choppiness: fixed(osc(0, 100), [LN]), massIndex: fixed(NUM, [LN, LN]), // bbPctB : (série, période, mult? K(NUM)) ; choppiness/massIndex : périodes REQUISES (passe B)
  // tendance/structure
  adx: fixed(rec(['adx', 'plusDi', 'minusDi'], osc(0, 100)), [LN]), // SOURCELESS (H/L/C) — période REQUISE (≡ famille record)
  aroon: fixed(rec(['up', 'down'], osc(0, 100)), [{ ...LN, opt: true }]), // SOURCELESS (high/low), défaut 25 (Chande)
  // primitives PUBLIQUES du kernel aroon (mono-série, période REQUISE — B-arity : le chemin
  // KERNELS générique n'a pas de défaut) : % d'âge de l'extremum sur la fenêtre n+1 —
  // aroonup(high, n) ≡ aroon(n).up ; réutilisables sur toute série (invariant : tout id de
  // KERNEL_IDS est constructible par la grammaire — corpus cost/MW-0).
  aroonup: fixed(osc(0, 100), [A, LN]), aroondown: fixed(osc(0, 100), [A, LN]),
  emadaptive: { params: [A, A], ret: (_a, args) => args[0]?.kind ?? TOP }, // kernel PUBLIC E1 (kama §6) : lissage à α PAR-BARRE — y = y₁ + α·(x−y₁), seed premier x fini (α ignoré au seed) ; α-preserving sur x — R42 (routé Z2) : le ret ridait le JOIN des 2 alphas ⇒ un α-SÉRIE (usage documenté rsi/100) effaçait la dim de x en quantity SANS diagnostic (ema/kama préservent) ; le ret ride x SEUL (un facteur de lissage ne change pas la dimension du lissé ; les gates alpha des 2 params restent)
  directionalMovement: fixed(rec(['plus', 'minus'], LEVEL), []), // SOURCELESS (high/low) — per-barre, AUCUN argument
  vortex: fixed(rec(['plus', 'minus'], RATIO), [LN]), // période REQUISE (sourceless H/L/C ; ≡ famille record donchian, pas de défaut natif)
  parabolicSar: fixed(PRICE, [{ ...K(NUM), opt: true }, { ...K(NUM), opt: true }, { ...K(NUM), opt: true }]), // SOURCELESS (H/L) — (start?=0.02, inc?=0.02, max?=0.2) : 3 SCALAIRES K(NUM) fractionnaires (accélération Wilder), pas des litNat ; le natif n'expose que (afStep, afMax) avec start=inc=afStep — défauts ≡ natif
  superTrend: { params: [{ ...LN, opt: true }, { ...K(NUM), opt: true }], ret: () => record([{ name: 'st', kind: PRICE }, { name: 'dir', kind: DIR }]) }, // SOURCELESS (H/L/C) — (période?=10, mult?=3) ; mult = SCALAIRE K(NUM) fractionnaire (0.1..20 natif), l'ancien LN (entier) était FAUX
  ichimoku: fixed(rec(['tenkan', 'kijun', 'senkouA', 'senkouB', 'chikou'], PRICE), [{ ...LN, opt: true }, { ...LN, opt: true }, { ...LN, opt: true }, { ...LN, opt: true }]), // SOURCELESS (H/L/C) — (tenkan?, kijun?, senkouB?, displacement?) défauts 9/26/52/=kijun ; displacement = OFFSET D'AFFICHAGE (#8), const-only au lowering
  williamsAlligator: fixed(rec(['jaw', 'teeth', 'lips'], PRICE), []),
  chandeKrollStop: fixed(rec(['long', 'short'], PRICE), [LN, K(NUM), LN]), // SOURCELESS (H/L/C) — (période, mult, lissage) REQUIS (≡ famille record, natif sans défaut) ; mult = scalaire K(NUM), pas une longueur
  pivotStandard: fixed(rec(['p', 'r1', 's1', 'r2', 's2', 'r3', 's3'], PRICE), []),
  williamsFractal: fixed(rec(['up', 'down'], SIGNAL), []),
  fiftyTwoWeek: fixed(rec(['high', 'low'], PRICE), [{ ...LN, opt: true }]), // SOURCELESS (high/low) — période (défaut 365 : le nom EST la fenêtre, quotidien crypto 7j/7)
  // volume
  obv: fixed(VOLUME, []), ad: fixed(VOLUME, []), pvt: fixed(VOLUME, []), netVolume: fixed(VOLUME, []),
  chaikinOscillator: fixed(VOLUME, [{ ...LN, opt: true }, { ...LN, opt: true }]), klingerOscillator: fixed(rec(['kvo', 'signal'], VOLUME), [{ ...LN, opt: true }, { ...LN, opt: true }, { ...LN, opt: true }]), // chaikinOscillator SOURCELESS (H/L/C/V) — (rapide?, lente?) défauts 3/10 canon (≡ macd) ; klinger (rapide?=34, lente?=55, signal?=13) record {kvo, signal} — l'ancienne sig VOLUME sans params ni record était PARASITE (§10)
  volumeOscillator: fixed(OSC_FULL, [LN, LN]),
  cmf: fixed(osc(-1, 1), [LN]), vwap: fixed(PRICE, []), // D17 : le lowering est CUMULATIF sans argument — l'anchor SIGNAL de l'ancienne sig n'existait nulle part (anchored-vwap = backlog owner) // cmf SOURCELESS (high/low/close/volume) — période REQUISE (passe B)
  eldersForceIndex: { params: [A, LN], ret: (a) => rideAsset(PV, a) }, // (close−close₁)·volume = un money-flow tagué (quote de α ; base droppée = loi pv, R2-Z2)
  eom: fixed({ k: 'dim', dim: { ...DIM0, P: 2, V: -1 }, pt: false, repr: F64, trepr: 'machine' }, [{ ...LN, opt: true }, { ...K(NUM), opt: true }]), // (période?, échelle?) défauts natifs 14/10000 ; échelle = SCALAIRE K(NUM), pas litNat (le défaut 10000 = N_max navigateur : litNat rejetterait toute échelle au-dessus ET la trackerait en maxLen)
  // statistique
  correl: fixed(osc(-1, 1), [A, A, LN]), lrSlope: { params: [A, LN], ret: (a) => rideAsset(SLOPE, a) }, // lrSlope = pente régression (série, période) — SLOPE contient P ⇒ porte le tag α (R2-Z2 avait manqué SLOPE)
  // réducteurs / événements / combinateurs (§4.2)
  highest: maReq, lowest: maReq, avg: maReq, // D17 : période REQUISE — aucune valeur canonique (ni registry ni natif) ; avg reste non-abaissé (liste L)
  sum: { params: [A, LN], ret: (a) => (a ? dropFxPair(a) : TOP) }, // [R127] dé-partagé de maReq : Σ de taux (Σλ≠1) = magnitude, l'annotation fx tombe (jumeau fx+fx→ratio) — highest/lowest (extremum = un vrai taux) et avg (Σλ=1) restent porteurs via maReq
  change: { params: [A, LN], ret: (a) => delta(a ?? TOP) }, // D17 : le kernel exige n
  count: { params: [K(SIGNAL), LN], ret: (_a, args) => osc(0, args[1]?.cvMax ?? args[1]?.cv ?? Infinity) },
  cum: { params: [A], ret: (a) => (a ? dropFxPair(a) : TOP) }, // [R127] Σ cumulative de taux = magnitude (jumeau fx+fx)
  cumSince: { params: [K(SIGNAL), A], ret: (a) => (a ? dropFxPair(a) : TOP) }, // [R127] idem
  rising: fixed(SIGNAL), falling: fixed(SIGNAL),
  in_session: fixed(SIGNAL, [{ p: 'kind', kind: STRING, opt: true }]),
  barssince: fixed(BARSPAN, [K(SIGNAL)]),
  valuewhen: { params: [K(SIGNAL), A], ret: (a) => a ?? TOP },
  pivot_high: fixed(SIGNAL, [A, LN, LN]), pivot_low: fixed(SIGNAL, [A, LN, LN]),
  // HO bornés (lambdas second-class, §3.2.3)
  // ── A11 (T7a) : les DEUX ponts de représentation, EXPLICITES (jamais de coercition
  //    silencieuse) — `toDecimal(x, scale)` ARRONDIT (half-even) ; `toFloat(d)` peut PERDRE
  //    l'exactitude. La dimension est PRÉSERVÉE (les deux axes sont orthogonaux, A11).
  toDecimal: { params: [A, DS], ret: (a, args) => withRepr(a ?? LIT, { r: 'decimal', scale: args[1]?.cv ?? 0, precision: null }) },
  toFloat: { params: [{ p: 'any' }], ret: (_a, args) => withRepr(args[0]?.kind ?? LIT, F64) },
  window: { params: [A, { p: 'cap' }], ret: (a, args) => vec(a ?? TOP, args[1]?.cvMax ?? args[1]?.cv ?? 0) },
  // HO rets read the LAMBDA BODY synth (accumulator = join(seed, body); map = vec du body)
  // R115-Z2 : accJoin ICI AUSSI — l'appel PRÉFIXE fold(vec, seed, corps) route vers CETTE sig,
  // l'UFCS .fold vers NAMESPACES.vec.fold ; R114 n'avait flaggé que l'UFCS ⇒ le préfixe fuyait
  // le tag (byte-identiques sauf le flag). Un balayage de classe doit énumérer les ROUTES DE
  // DISPATCH, pas seulement les surfaces.
  fold: { params: [{ p: 'any' }, { p: 'any' }, { p: 'lambda', arity: 2, binds: [{ arg: 1 }, { arg: 0, el: true }] }], ret: (_a, args) => join(args[1]?.kind ?? BOT, args[2]?.kind ?? BOT), accJoin: true },
  map: { params: [{ p: 'any' }, { p: 'lambda', arity: 1, binds: [{ arg: 0, el: true }] }], ret: (_a, args) => vec(args[1]?.kind ?? TOP, args[0]?.kind.k === 'vec' ? (args[0].kind as { n: number }).n : 0) },
  loop: { params: [{ p: 'cap' }, { p: 'any' }, { p: 'lambda', arity: 1, binds: [{ arg: 1 }] }, { p: 'lambda', arity: 1, binds: [{ arg: 1 }], opt: true }], ret: (_a, args) => join(args[1]?.kind ?? BOT, args[2]?.kind ?? BOT), accJoin: true }, // T1 (T-K1) : 4e arg optionnel until (état)->signal — spec gelée §3.5, câblée ; le ret IGNORE vals[3] (le signal ne joint jamais l'état)
  // sélection / na
  is_na: fixed(SIGNAL, [{ p: 'any' }]), is_some: fixed(SIGNAL, [{ p: 'any' }]),
  // clock constructeurs (§3.2.4a — box:level forcé par le treillis)
  tf: fixed(CLOCK, [K(STRING)]),
  renko: fixed(CLOCK, [K(LEVEL)]),
  pnf: fixed(CLOCK, [K(LEVEL), LN]),
  range: fixed(CLOCK, [K(LEVEL)]),
  // divers hôte/canvas fréquents (P1: typés lâche, resserrés en P3)
  norm: fixed(osc(0, 1), [{ p: 'any' }]),
  clamp: { params: [A, A, A], ret: (a) => a ?? TOP }, // R4-Z6 : bornes `A` et non `{p:'any'}` (miroir R3 transcendantes) — un décimal ne passe plus l'infer
  str: fixed(STRING, [{ p: 'any' }]),
  // constructeurs couleur (§14b, DESIGN-flux-color §3) — canaux ∈ num sans-dim ; hex d'une string
  rgb: fixed(COLOR, [K(NUM), K(NUM), K(NUM)]), rgba: fixed(COLOR, [K(NUM), K(NUM), K(NUM), K(NUM)]),
  hsl: fixed(COLOR, [K(NUM), K(NUM), K(NUM)]), hsla: fixed(COLOR, [K(NUM), K(NUM), K(NUM), K(NUM)]),
  hex: fixed(COLOR, [K(STRING)]), withAlpha: fixed(COLOR, [K(COLOR), K(NUM)]),
  fade: fixed(COLOR, [K(COLOR), K(NUM)]), // §3 : alias de withAlpha
  lighten: fixed(COLOR, [K(COLOR), K(NUM)]), darken: fixed(COLOR, [K(COLOR), K(NUM)]), // OKLab L± (§3/§4)
  mix: fixed(COLOR, [K(COLOR), K(COLOR), K(NUM)]), // OKLab (§14b C) : deux couleurs + t∈[0,1]
  // (P3-T1 : `spring` a MIGRÉ vers CANVAS_BUILTINS (canvas.ts) — un générateur d'animation
  // per-frame n'a aucune sémantique par-barre ; le lire depuis l'ANALYSE est [ErrFirewall].)
};

/** P4-A F2 — le catalogue de SURFACE du langage (les noms que l'utilisateur TAPE) : les
 * builtins ci-dessus, compositions comprises (stochastic/ichimoku/adx… se DISSOLVENT au
 * lowering et n'apparaissent jamais dans KERNEL_IDS — c'était le trou du lint des packs
 * fermés). Dérivé mécaniquement (anti-drift, patron KERNEL_FIELD_NAMES). */
export const BUILTIN_SURFACE_NAMES: readonly string[] = Object.keys(BUILTINS).sort();

/** def-precedence D2 — les FORMES kernel ne sont pas des fonctions : un def homonyme ne
 * les vole JAMAIS à l'appel nu (les lambdas sont second-class §3.2.3 — un def ne peut pas
 * recevoir de lambda, donc un def homonyme ne remplacerait jamais les usages réels de la
 * forme). `scan`/`stateful` sont de plus interceptés par NOM en tête de dispatch (jamais
 * atteints par la précédence def) — listés ici pour l'ANTI-DÉRIVE : si leur interception
 * early bouge, la précédence def ne doit toujours pas les prendre. Miroir du lowering
 * (dag.call intercepte window/fold/map/loop et stateful/scan-2-args par nom AVANT le
 * def-inline). Toute entrée NOUVELLE ici doit être interceptée par nom aux DEUX étages. */
export const KERNEL_FORM_NAMES: ReadonlySet<string> = new Set(['scan', 'stateful', 'window', 'fold', 'map', 'loop']);

/** def-precedence D16 — les NOMS D'APPEL que la précédence def ne prend jamais : les
 * formes kernel (D2) + les mots-clés early nz/toUnit/series (D3, interceptés par nom
 * AVANT les defs aux deux étages). Source unique du gate d'ÉTIQUETTES (D16) : un arg
 * étiqueté n'est admis que si la cible CONSOMME les étiquettes (def utilisateur qui a
 * réellement la main, ou verbe de table à validation nommée) — sur ces noms-ci, un def
 * homonyme n'a jamais la main, donc l'étiquette serait avalée. Consommé par infer.call
 * ET dag.call (miroir). */
export const UNSHADOWABLE_CALL_NAMES: ReadonlySet<string> = new Set([...KERNEL_FORM_NAMES, 'nz', 'toUnit', 'series']);

/** D16 — les namespaces du pilier CALCUL dont la route *Call DÉDIÉE porte sa PROPRE
 * politique d'étiquettes (fin consomme barsPerYear: avec liste admise ; mat/opt consomment
 * maxIter:/lr: ; econ/geom/layout rejettent nommément) : le gate d'étiquettes de call()
 * les laisse passer — leur validation locale est la SSOT. `dist` N'y est PAS : sa route
 * n'a aucune politique (sondé : dist.normCdf(zz: 1) avalait) — le gate d'entrée le couvre.
 * Consommé aussi par dag.call (miroir). */
export const LABEL_POLICED_NS: ReadonlySet<string> = new Set(['mat', 'opt', 'fin', 'econ', 'geom', 'layout']);

// D16 (revue 1 F1) : noms documentés PAR POSITION des étiquettes admises sur mat/opt —
// consommés par policedLabels (liaison positionnelle, étiquette = documentation vérifiée).
export const OPT_ARG_NAMES: Readonly<Record<string, Readonly<Record<number, string>>>> = Object.assign(Object.create(null), {
  bisect: { 3: 'maxIter' }, newton: { 3: 'maxIter' }, minScalar: { 3: 'maxIter' }, gradDesc: { 3: 'lr', 4: 'maxIter' },
});
export const MAT_ARG_NAMES: Readonly<Record<string, Readonly<Record<number, string>>>> = Object.assign(Object.create(null), {
  eigSym: { 1: 'maxIter' },
});

// D17 : défauts de PÉRIODE canoniques des kernels ET compositions à sig « période? » —
// SSOT = src/indicators/registry.ts (maEntry 4e argument / defaults.period ; bbw/bbPctB
// héritent de bollinger). Vit À L'INFER (D17bis) : (a) le dag l'importe pour câbler le
// défaut au lowering ; (b) applySig la compte dans maxLen quand la période est ABSENTE —
// sinon `plot ema(close)` déclarait maxLen 0 au manifeste et le loader-gate nMax ≥ maxLen
// sous-estimait la fenêtre réelle (20). def-precedence.test L2/L3 : jumeaux 48 barres +
// assert par-entrée ≡ registry + maxLen(minimal) ≡ maxLen(explicite).
export const PERIOD_DEFAULTS: Readonly<Record<string, number>> = Object.assign(Object.create(null), {
  ema: 20, sma: 20, wma: 20, smma: 7, rsi: 14, cci: 20, bollinger: 20, // kernels génériques (dag)
  dema: 9, tema: 9, hma: 16, bbw: 20, bbPctB: 20, // compositions dédiées (dag)
});
/** champs de RECORDS de surface (gmma ma3…, stochastic k/d, ichimoku tenkan/kijun…) —
 * extraits en évaluant ret() à vide (total : les rets non-évaluables sont sautés ;
 * les constructeurs de kinds sont purs, aucune dépendance aux args réels). */
export const BUILTIN_FIELD_NAMES: readonly string[] = [...new Set(
  Object.values(BUILTINS).flatMap((sig) => {
    try {
      const k = sig.ret(null, []) as { k?: string; fields?: Array<{ name: string }> };
      return k && k.k === 'record' && Array.isArray(k.fields) ? k.fields.map((f) => f.name) : [];
    } catch { return []; }
  }),
)].sort();

/** Consigné-1 (GO owner 2026-07-24, CONFORMITÉ §4.6.3 « pow scale les exposants ») : map^k
 * VRAI sur l'axe DIM quand tous les e·k sont ENTIERS (k=2 ⇒ P→P², k=−1 ⇒ P⁻¹, k=0.5 ⇒
 * P²→level — subsume sqrt) ; tout-zéro ⇒ NUM (sans-dimension) ; e·k fractionnaire ⇒ null
 * (le caller garde sa loi : ride R118 à pow, ride R112 à sqrt, ErrDim au chol). pt tombe
 * (sémantique produit — P²→level), asset préservé. SSOT de pow, sqrt ET sqrtElKind. */
function powDimScaled(el: Kind, k: number): Kind | null {
  if (el.k !== 'dim') return null;
  const d = el.dim;
  const P = d.P * k, V = d.V * k, T = d.T * k, I = d.I * k, rad = d.rad * k;
  if (![P, V, T, I, rad].every(Number.isInteger)) return null;
  if (P === 0 && V === 0 && T === 0 && I === 0 && rad === 0) return NUM;
  return { k: 'dim', dim: { P, V, T, I, rad }, pt: false, repr: F64, trepr: 'machine', ...(el.asset !== undefined ? { asset: el.asset } : {}) };
}
const sqrtDimEven = (el: Kind): Kind | null => powDimScaled(el, 0.5);

const NAMESPACES: Record<string, Record<string, Sig>> = {
  math: {
    // revue R3-Z6 : les 8 transcendantes prennent un `A` (alpha scalaire/série) et NON `{p:'any'}`
    // — sinon un DÉCIMAL passait l'infer (comme math.sqrt/abs qui utilisent déjà `A` et rejettent
    // le décimal), un nœud `dec` survivait le lowering. `A` accepte série+f64 lit, rejette décimal+bundle.
    log: fixed(NUM, [A]), exp: fixed(NUM, [A]),
    sin: fixed(NUM, [A]), cos: fixed(NUM, [A]), tan: fixed(NUM, [A]),
    atan: fixed(NUM, [A]), atan2: fixed(NUM, [A, A]),
    // R112-Z2 : pow RIDE la base (comme sqrt/× — produit itéré §4) au lieu de `fixed(NUM)` : un
    // `fixed(NUM)` DROPPAIT le tag A9 (pow(price[BTC],2) → NUM) ⇒ pow(BTC,2)+pow(ETH,2) fuyait alors
    // que ×/sqrt/pow-sur-mesure gatent. La mesure est traitée en amont (measMathHook :6316, map^k) ;
    // ce ret est le fallback non-mesure — il porte le tag A9 comme sqrt (base lit → NUM ; sinon ride).
    pow: { params: [A, A], ret: (_a, args) => {
      const k0 = args[0]?.kind;
      if (!k0 || k0.k === 'lit') return NUM;
      // Consigné-1 : axe DIM map^k (exposant CONST, e·k entiers — powDimScaled) ; sinon le
      // ride R118 demeure (son CŒUR — jamais joindre base⊔exposant — est INTACT).
      if (k0.k === 'dim') {
        const kc = args[1]?.cv;
        // ceinture R12 (miroir du gate amont) : jamais fabriquer P⁻ⁿ[asset] — un chemin qui
        // sauterait le gate ride (le kind reste celui du jumeau pré-existant, pas le forgé)
        if (kc !== undefined && Number.isFinite(kc) && !(kc < 0 && k0.asset !== undefined)) {
          const h = powDimScaled(k0, kc);
          if (h) return dropFxPair(h);
        }
      }
      return dropFxPair(k0);
    } }, // R118 (routé Z2, résidu R112) : le ret ridait l'alpha JOINT ⇒ un exposant NON-CONST d'un autre kind (rsi/delta/volume/ratio) effondrait join(base, exp) en quantity NU, droppant le tag A9 sans diagnostic (l'exposant lit ADOPTE — le seul cas que R112 épinglait) ; miroir R42 emadaptive : la base SEULE ride (map^k ne change pas la sorte de la base) ; les gates α inter-positions restent (exposant taggé ≠ → ErrDim, sondé). [R126] l'annotation de PAIRE fx est DROPPÉE (jumeau fx×fx→num : pow(fx,k) n'est plus un taux — la garder ré-armait la conversion × en silence) ; le tag A9 des dims RIDE toujours.
    // Batch B item c (contreseing 2026-07-24, AMENDEMENT R112 côté sqrt) : les exposants
    // PAIRS halvent (sqrt(P²)=price — la vérité dimensionnelle, miroir scalaire du
    // sqrtElKind de chol §5.2, SSOT sqrtDimEven) ; les IMPAIRS gardent le ride R112
    // (famille de tolérance H3 — log(price) golden ; √P n'a pas de grammaire). Le ride de
    // POW reste R118 SCELLÉ tel quel — candidat symétrique CONSIGNÉ owner, pas amendé ici.
    sqrt: { params: [A], ret: (a) => { if (!a || a.k === 'lit') return NUM; if (a.k === 'dim') { const h = sqrtDimEven(a); if (h) return dropFxPair(h); } return dropFxPair(a); } }, // [R126] : sqrt(fx) droppe l'annotation de paire (degré ½ ≠ taux)
    abs: { params: [A], ret: (a) => a ?? TOP },
    floor: { params: [A], ret: (a) => a ?? TOP },
    ceil: { params: [A], ret: (a) => a ?? TOP },
    round: { params: [A], ret: (a) => a ?? TOP }, // pinned half-even (§7.2) — R25-Z6 : le 2ᵉ param optionnel (digits) était un FANTÔME (le lowering n'a que round/1, spec muette, zéro usage) : `math.round(close, 3)` acceptait à l'infer puis « round attend 1 arg(s) » au lowering (bind mort = 0 diag) ; l'arité meurt à l'infer désormais — quantizer = decimal.round
    min: { params: [A, A], ret: (a) => a ?? TOP }, // na-ABSORBING (A8)
    max: { params: [A, A], ret: (a) => a ?? TOP },
  },
  vec: {
    fill: { params: [{ p: 'cap' }, { p: 'any' }], ret: (_a, args) => vec(args[1]?.kind ?? BOT, args[0]?.cvMax ?? args[0]?.cv ?? 0) }, // [VecFill]
    range: { params: [{ p: 'cap' }], ret: (_a, args) => vec(NUM, args[0]?.cvMax ?? args[0]?.cv ?? 0) }, // [VecRange]
    map: { params: [{ p: 'any' }, { p: 'lambda', arity: 1, binds: [{ arg: 0, el: true }] }], ret: (_a, args) => vec(args[1]?.kind ?? TOP, args[0]?.kind.k === 'vec' ? (args[0].kind as { n: number }).n : 0) },
    fold: { params: [{ p: 'any' }, { p: 'any' }, { p: 'lambda', arity: 2, binds: [{ arg: 1 }, { arg: 0, el: true }] }], ret: (_a, args) => join(args[1]?.kind ?? BOT, args[2]?.kind ?? BOT), accJoin: true },
    // [ColLift] §2.4 (flux-compute S2) : le zip BINAIRE gelé — l'assemblage cross-colonnes
    // irrégulier (2 colonnes lues en parallèle, jamais un record AoS par ligne). Longueurs
    // ÉGALES exigées (la tranche d'abaissement le vérifie, comme le n const de window).
    where: NAMESPACE_HO(1),
    // P1-c c.3 (D-C3/M9) : arité FLEXIBLE [1, 2] sur sortBy/topK SEULS (liste fermée) —
    // la VALEUR route : arité 1 = clé (chemin scellé inchangé), arité 2 = comparateur
    // (a, b) -> dir (admission M8 + normalisation D-C3-bis au lowering).
    sortBy: { params: [{ p: 'any' }, { p: 'lambda', arity: SORT_FLEX_ARITY, binds: [{ arg: 0, el: true }] }], ret: (_a, args) => args[0]?.kind ?? TOP },
    topK: { params: [{ p: 'any' }, { p: 'lambda', arity: SORT_FLEX_ARITY, binds: [{ arg: 0, el: true }] }, { p: 'count', opt: true }], ret: (_a, args) => args[0]?.kind ?? TOP }, // R5-Z3 : k = count (total), plus litNat — `topK(w, f, -1)` compilait ErrTotal quand le runtime rendait « rien »
    mask: { params: [{ p: 'any' }, { p: 'any' }], ret: (_a, args) => args[0]?.kind ?? TOP },
    setAt: { params: [{ p: 'any' }, { p: 'ordIdx' }, { p: 'any' }], ret: (_a, args) => args[0]?.kind ?? TOP, elWrite: 2 }, // R26-Z6 : indice ordinal — dec gaté à l'infer (valeur = frontière-de-plan, belt) ; R31 : la valeur JOINT l'el
    update: { params: [{ p: 'any' }, { p: 'ordIdx' }, { p: 'lambda', arity: 1, binds: [{ arg: 0, el: true }] }], ret: (_a, args) => args[0]?.kind ?? TOP, elWrite: 2 }, // R26-Z6 : idem setAt ; R31 : le ret du λ joint l'el
    findIndex: { params: [{ p: 'any' }, { p: 'lambda', arity: 1, binds: [{ arg: 0, el: true }] }], ret: () => NUM },
    // ── S1 flux-collections (DESIGN-flux-collections §3.1/§4, SSOT lang §4.6.3) : OCCUPATION
    //    d'un vec, définie sur la VALEUR (pas de champ len) — count = nb d'is_some ; isFull ⟺
    //    suffixe-na vide (JAMAIS count == cap : [1, na, 3] est PLEIN à count 2) ; cap = N,
    //    const du KIND (cvOf : le résultat nourrit les positions cap/off const-foldées). ──
    count: { params: [{ p: 'any' }], ret: () => NUM },
    isEmpty: { params: [{ p: 'any' }], ret: () => SIGNAL },
    isFull: { params: [{ p: 'any' }], ret: () => SIGNAL },
    cap: { params: [{ p: 'any' }], ret: () => LIT, cvOf: (args) => (args[0]?.kind.k === 'vec' ? (args[0].kind as { n: number }).n : undefined) },
    // first/last = LECTEURS → κ|na (premier/dernier is_some — jamais une écriture)
    first: { params: [{ p: 'any' }], ret: (_a, args) => (args[0]?.kind.k === 'vec' ? (args[0].kind as { el: Kind }).el : TOP) },
    last: { params: [{ p: 'any' }], ret: (_a, args) => (args[0]?.kind.k === 'vec' ? (args[0].kind as { el: Kind }).el : TOP) },
    // push/pop = LENGTH-PRESERVING (écrivent na, le type vec<κ>[n] est INCHANGÉ — §3.1) ;
    // la valeur poussée reste {p:'any'} (miroir setAt : la ceinture bundle/décimal vit au
    // lowering, notBundle)
    push: { params: [{ p: 'any' }, { p: 'any' }], ret: (_a, args) => args[0]?.kind ?? TOP, elWrite: 1 }, // R31 : la valeur poussée joint l'el
    pop: { params: [{ p: 'any' }], ret: (_a, args) => args[0]?.kind ?? TOP },
    // slice(v, at:off, len:cap) ≡ drop(at).take(len) — verbe à CAP CONST (résultat vec[len],
    // signature alignée SSOT Table.slice(at, len), jamais un slice(i, j) à borne-fin)
    slice: { params: [{ p: 'any' }, { p: 'off' }, { p: 'cap' }], ret: (_a, args) => vec(args[0]?.kind.k === 'vec' ? (args[0].kind as { el: Kind }).el : TOP, args[2]?.cvMax ?? args[2]?.cv ?? 0) },
    // zip(a, b, (x, y) -> r) → vec[min(na, nb)] (pas de tuple en Flux : la lambda 2-args EST
    // la paire — miroir map/fold) ; scan(v, seed, (acc, x) -> acc') = préfixe INCLUSIF
    // (result[i] = fold des i+1 premiers), longueur n, élément = join seed ⊔ corps (≡ fold).
    // NB dispatch : la forme FEEDBACK scan(seed, f) 2-args reste le dispatch-case nominal —
    // v.scan(seed, f) / vec.scan(v, seed, f) arrivent ici (scan ∉ BUILTINS, l'UFCS tombe au
    // bon chemin) ; bare scan(v, seed, f) 3-args erre « scan attend (seed, …) » (voulu).
    zip: { params: [{ p: 'any' }, { p: 'any' }, { p: 'lambda', arity: 2, binds: [{ arg: 0, el: true }, { arg: 1, el: true }] }], ret: (_a, args) => vec(args[2]?.kind ?? TOP, Math.min(args[0]?.kind.k === 'vec' ? (args[0].kind as { n: number }).n : 0, args[1]?.kind.k === 'vec' ? (args[1].kind as { n: number }).n : 0)) },
    scan: { params: [{ p: 'any' }, { p: 'any' }, { p: 'lambda', arity: 2, binds: [{ arg: 1 }, { arg: 0, el: true }] }], ret: (_a, args) => vec(join(args[1]?.kind ?? BOT, args[2]?.kind ?? BOT), args[0]?.kind.k === 'vec' ? (args[0].kind as { n: number }).n : 0), joinRet: true, accJoin: true },
  },
  // A11 : `÷` est LE seul op non-fermé du décimal ⇒ scale cible + arrondi EXPLICITES ;
  // `round` quantize à un scale (half-even). Le reste (± ×) est l'algèbre normale, gatée
  // par le canal [ErrRepr] du treillis (jamais de mélange f64/decimal silencieux).
  decimal: {
    div: { params: [{ p: 'any' }, { p: 'any' }, DS], ret: (_a, args) => {
      const q = divClass({ kind: args[0]?.kind ?? LIT }, { kind: args[1]?.kind ?? LIT });
      // R24-Z6 : deux dims IDENTIQUES s'annulent en RATIO — sans champ repr, withRepr perdait
      // le décimal (ratio nu ⇒ `decimal.div(a,a,2) + 0.5` passait l'infer puis mourait en
      // unsup « mélange » au lowering, quand le jumeau lit rejette net). Le quotient décimal
      // sans dimension EST dim0·decimal (≡ l'annotation decimal(s)) ; fx-ratio = belt ⊤
      // (inatteignable [R131] : les args de decimal.div sont gatés DÉCIMAUX en amont — ErrArg
      // sinon — et un décimal÷décimal annulé rend `dim0·decimal` (un `dim`), jamais un `ratio`
      // porteur d'annotation fx ; le tag d'actif d'un décimal EST porté, mais n'atteint pas cette
      // branche). PRECISION = joinPrec
      // des kinds d'args (miroir du défaut de divDec — `null` en dur divergeait de la
      // routine : la classe R23 « ±/× posaient null en dur », étendue à ÷).
      const repr = { r: 'decimal', scale: args[2]?.cv ?? 0, precision: joinPrec(kindPrec(args[0]?.kind), kindPrec(args[1]?.kind)) } as const;
      if (q.k === 'ratio') return q.fx !== undefined ? TOP : { k: 'dim', dim: DIM0, pt: false, repr, trepr: 'machine' };
      return withRepr(q, repr);
    } },
    // round : la precision SUIT l'arg (miroir de rescale, qui PRÉSERVE d.precision)
    round: { params: [{ p: 'any' }, DS], ret: (_a, args) => withRepr(args[0]?.kind ?? LIT, { r: 'decimal', scale: args[1]?.cv ?? 0, precision: kindPrec(args[0]?.kind) }) },
  },
  stat: {
    stdev: { params: [A, { ...LN, opt: true }], ret: (a) => delta(a ?? PRICE) }, correl: fixed(osc(-1, 1), [A, A, LN]),
    zscore: fixed(OSC_FULL), mean: ma,
  },
  fmt: {
    num: fixed(STRING, [{ p: 'any' }, { ...LN, opt: true }]), price: fixed(STRING, [{ p: 'any' }]),
    pct: fixed(STRING, [{ p: 'any' }]), time: fixed(STRING, [{ p: 'any' }, { p: 'kind', kind: STRING, opt: true }]),
    cat: { params: [{ p: 'any' }, { p: 'any', opt: true }, { p: 'any', opt: true }, { p: 'any', opt: true }], ret: () => STRING },
    // A14 (units §6) : valeur + symbole d'unité épinglé (espacement SI ; variantes locale =
    // machinerie CLDR d'i18n, qui est le foyer LOCALE — pas la source de cette routine).
    // Points et deltas admis (le rendu LIT le tag, aucun strip) ; opérande nu = ErrArg (gate
    // dans measMathHook — le kind-param 'any' laisse passer, la famille est nommée).
    meas: fixed(STRING, [{ p: 'any' }, { p: 'kind', kind: STRING, opt: true }]),
  },
  time: {
    years: fixed(PERIOD, [LN]), months: fixed(PERIOD, [LN]), weeks: fixed(PERIOD, [LN]), days: fixed(PERIOD, [LN]),
  },
  // ── #14b H-b (DESIGN-flux-color §9) : le lot couleur GÉNÉRALISTE. Namespace et non
  //    builtins plats — `screen` nu est déjà [ErrFirewall] (signal de présentation), `over`
  //    est un mot-clé contextuel de la grammaire (OverClause), et `contrast`/`over` sont des
  //    noms de `def` utilisateur légaux : trois collisions frontales qu'un préfixe évite.
  //    `color.f(…)` PARSE déjà (MemberExpr) ⇒ AUCUN changement de grammaire. Positions
  //    K(COLOR)/K(NUM) et jamais {p:'any'} : la clôture décimale (decimal.test) énumère
  //    NAMESPACE_PARAM_SPECS et exige le rejet d'un décimal à CHAQUE position. ──
  color: {
    relLuminance: fixed(NUM, [K(COLOR)]), // luminance relative WCAG ∈ [0,1] (alpha ignoré)
    contrast: fixed(NUM, [K(COLOR), K(COLOR)]), // ratio WCAG ∈ [1,21], symétrique
    over: fixed(COLOR, [K(COLOR), K(COLOR)]), // Porter-Duff source-over : a PAR-DESSUS b
    multiply: fixed(COLOR, [K(COLOR), K(COLOR)]), // blends séparables W3C, même loi de
    screen: fixed(COLOR, [K(COLOR), K(COLOR)]),   // compositing que `over` (§9 H-b) — seule
    overlay: fixed(COLOR, [K(COLOR), K(COLOR)]),  // la fonction B(Cb,Cs) change
    // H-a.1 — OKLCH : la forme POLAIRE d'OKLab. `mix` (nu) reste l'interpolation CARTÉSIENNE
    // et ne bouge pas ; `mixHue` est son frère polaire (arc de teinte le plus court), pas une
    // version corrigée — d'où deux noms plutôt qu'un mode sur le même.
    oklch: fixed(COLOR, [K(NUM), K(NUM), K(NUM)]), // (L∈[0,1], C≥0, h en degrés) — opaque
    withHue: fixed(COLOR, [K(COLOR), K(NUM)]),
    withChroma: fixed(COLOR, [K(COLOR), K(NUM)]),
    withLightness: fixed(COLOR, [K(COLOR), K(NUM)]), // POSE la clarté (≠ lighten/darken qui la DÉCALENT)
    mixHue: fixed(COLOR, [K(COLOR), K(COLOR), K(NUM)]),
    // H-a.2 — les ÉCHELLES portent le DOMAINE : c'est leur seule raison d'exister (un
    // `seq(t, a, b)` à t normalisé serait `mixHue` sous un second nom). L'auteur a une valeur
    // BRUTE d'indicateur, pas un t.
    // Les positions de VALEUR/DOMAINE sont des `A` (alpha) et NON `K(NUM)` — précédent exact :
    // `clamp(x, lo, hi)`. Sinon colorer par un PRIX ou un VOLUME serait interdit, alors que
    // c'est l'usage premier (`color.seq(close, lo, hi, a, b)`). `A` accepte série + dim + litt.
    // et rejette décimal/bundle. Comme pour `clamp`, la CONCORDANCE dimensionnelle entre v, lo
    // et hi n'est pas unifiée par la signature — même statut, consigné.
    seq: { params: [A, A, A, K(COLOR), K(COLOR)], ret: () => COLOR },
    div: { params: [A, A, A, K(COLOR), K(COLOR)], ret: () => COLOR },
    cat: { params: [A, A, K(COLOR)], ret: () => COLOR },
    // `quantize` RIDE le kind de sa valeur (patron `clamp`) : snapper un prix rend un prix —
    // c'est ce qui rend `seq(quantize(v, lo, hi, n), lo, hi, a, b)` typable tel quel.
    quantize: { params: [A, A, A, A], ret: (a) => a ?? NUM },
  },
  // ── S2 flux-collections (§5 note as-built) : CONSTRUCTEURS container — namespaces
  //    CAPITALISÉS (Map.empty/Set.empty ; .of arrive avec les briques de tri S2.4). La
  //    machinerie dérivée (M-doc, clôture décimale, complétions, nsRecv du dag) suit
  //    MÉCANIQUEMENT. C.empty(N) rend la ⊥-FORME (composantes ⊥, concrétisées au premier
  //    site donneur — le join du treillis fait le reste) ; la branche namespace ET
  //    resolveKind sont gardées par le lookup des types utilisateur (R2 F6). ──
  Map: {
    empty: { params: [{ p: 'cap' }], ret: (_a, args) => ({ k: 'map', key: BOT, val: BOT, n: args[0]?.cvMax ?? args[0]?.cv ?? 0 }) },
    of: { params: [{ p: 'any' }], ret: () => TOP }, // S5.3 : ctor donneur (sig NOMINALE, interception dédiée)
  },
  Set: {
    empty: { params: [{ p: 'cap' }], ret: (_a, args) => ({ k: 'set', key: BOT, n: args[0]?.cvMax ?? args[0]?.cv ?? 0 }) },
    of: { params: [{ p: 'any' }], ret: () => TOP }, // S5.2 : ctor donneur (sig NOMINALE, interception dédiée)
  },
  // S3 : Tree.empty(N) — ⊥-forme ; node/unfold = ctors DONNEURS (S3.1b) : sigs NOMINALES
  // pour les tables dérivées (M-doc/complétions/signature-help), jamais applyées — le
  // dispatch intercepte AVANT (node est variadique, unfold lie sa lambda au kind du seed).
  Tree: {
    empty: { params: [{ p: 'cap' }], ret: (_a, args) => ({ k: 'tree', el: BOT, n: args[0]?.cvMax ?? args[0]?.cv ?? 0 }) },
    node: { params: [{ p: 'any' }, { p: 'any' }], ret: () => TOP },
    unfold: { params: [{ p: 'any' }, { p: 'lambda', arity: 1, binds: [{ arg: 0 }] }, { p: 'cap' }], ret: () => TOP },
  },
  // pilier CALCUL §2.3/§5 (S9) : mat.* / dist.* / opt.* — VIDES ici (les règles vivent dans
  // matCall/distCall/optCall, hors du gabarit applySig) ; les entrées inscrivent les noms
  // dans NAMESPACE_NAMES (un mat.f(x) n'est jamais un UFCS).
  mat: {},
  dist: {},
  opt: {},
  // pilier CALCUL §6/§6b (S10) : fin.* / econ.* — même statut (règles dans finCall/econCall ;
  // réalisation = entrées NATIVES, décision kickoff S10 (a) : le statut « prélude de defs »
  // du design est préservé — chaque entrée est une composition FINIE d'ops gelés).
  fin: {},
  econ: {},
  geom: {},
  layout: {},
  // S4 : Deque.empty(N) — ⊥-forme D1 ; of = ctor DONNEUR (sig NOMINALE, interception dédiée)
  Deque: {
    empty: { params: [{ p: 'cap' }], ret: (_a, args) => ({ k: 'deque', el: BOT, n: args[0]?.cvMax ?? args[0]?.cv ?? 0 }) },
    of: { params: [{ p: 'any' }], ret: () => TOP },
  },
  // S3.4 : namespace tree MINUSCULE (prose doc §3.5) — tree.f(t, …) ≡ t.f(…) (les deux
  // écritures convergent) : sigs NOMINALES (tables dérivées), interception amont vers
  // treeCall ; garde d'ombrage R1 F9 : un `tree` LIÉ par l'utilisateur redevient un
  // receveur normal (env-garde des 2 côtés, patron Map/Set)
  tree: {
    fold: { params: [{ p: 'any' }, { p: 'lambda', arity: 2, binds: [{ arg: 0 }, { arg: 0 }] }], ret: () => TOP },
    map: { params: [{ p: 'any' }, { p: 'lambda', arity: 1, binds: [{ arg: 0 }] }], ret: () => TOP },
    flatten: { params: [{ p: 'any' }], ret: () => TOP },
    depth: { params: [{ p: 'any' }], ret: () => TOP },
    scanUp: { params: [{ p: 'any' }, { p: 'lambda', arity: 2, binds: [{ arg: 0 }, { arg: 0 }] }], ret: () => TOP },
    scanDown: { params: [{ p: 'any' }, { p: 'any' }, { p: 'lambda', arity: 2, binds: [{ arg: 1 }, { arg: 0 }] }], ret: () => TOP },
    scanDownBatch: { params: [{ p: 'any' }, { p: 'any' }, { p: 'lambda', arity: 3, binds: [{ arg: 1 }, { arg: 0 }, { arg: 0 }] }], ret: () => TOP },
  },
};
// ANTI-PROTOTYPE (revue Q3-B, hors-tranche traité en ouverture Q4) : les tables de
// lookup par nom SOURCE sont des littéraux objet — `BUILTINS['constructor']` /
// `ns['toString']` résolvaient les MEMBRES HÉRITÉS d'Object.prototype (truthy) et
// `plot math.constructor(1)` JETAIT dans applySig (sig = une fonction, pas un Sig).
// Prototype null = le lookup rend undefined, le diagnostic ErrUnbound normal tombe.
Object.setPrototypeOf(BUILTINS, null);
Object.setPrototypeOf(NAMESPACES, null);
for (const ns of Object.values(NAMESPACES)) Object.setPrototypeOf(ns, null);

// Noms des builtins (source unique = clés de BUILTINS), exposés pour l'ÉNUMÉRATION de totalité
// des tests (arité/kinds gardés par CONSTRUCTION, pas par échantillon). Frozen (lecture seule).
export const BUILTIN_NAMES: readonly string[] = Object.freeze(Object.keys(BUILTINS));

// Membres de namespace, à plat (`math.max`, `vec.topK`, …) — même vocation d'INTROSPECTION que
// BUILTIN_NAMES au-dessus. Un outil (complétion, gate de doc) doit pouvoir distinguer un nom
// VRAIMENT inconnu d'un appel NON QUALIFIÉ à une fonction de namespace : `max(a, b)` est
// [ErrUnbound] alors que `math.max(a, b)` résout, et seule cette table dit lequel des deux.
export const NAMESPACE_MEMBER_NAMES: readonly string[] = Object.freeze(
  Object.entries(NAMESPACES).flatMap(([ns, members]) => Object.keys(members).map((m) => `${ns}.${m}`)),
);

// Projection TEST-ONLY des paramètres de BUILTINS (fix G1 — audit T4) : l'énumération de
// CONTRAT DE TYPE (sous-arité→ErrArg, mauvais-kind-par-position-typée→ErrArg, arité-exacte→propre)
// lit CETTE table dérivée de BUILTINS (source unique) pour couvrir les 133 builtins par
// CONSTRUCTION — sans elle, relâcher UNE case (kind/alpha/cap/litNat → any) passait au vert.
// kindTag distingue les 5 kinds de position (num/signal/string/color/level) pour fabriquer un
// argument VALIDE et un argument MAUVAIS par position. Précédent : BUILTIN_NAMES/BUILTIN_SURFACE_NAMES.
function kindTagOf(k: Kind): string {
  if (kindEq(k, NUM)) return 'num';
  if (kindEq(k, SIGNAL)) return 'signal';
  if (kindEq(k, STRING)) return 'string';
  if (kindEq(k, COLOR)) return 'color';
  if (kindEq(k, LEVEL)) return 'level';
  return k.k;
}
export interface BuiltinParam { p: string; opt: boolean; kindTag?: string; arity?: number | readonly number[]; lit?: boolean } // c.3 : arité [1,2] des positions de tri flexibles (vec.sortBy/topK) ; lit (c-1 LOW-6) : p = nom SOURCE d'un def stdlib, à rendre tel quel (pas un token)
// PROTOTYPE NULL (même classe anti-prototype que BUILTINS/NAMESPACES) : l'ÉDITEUR fait des
// lookups par nom TAPÉ PAR L'UTILISATEUR (`toString(` → specs['toString'] rendait la MÉTHODE
// HÉRITÉE, truthy ⇒ specs.map jetait dans le StateField CM6). Object.entries/keys inchangés.
export const BUILTIN_PARAM_SPECS: Readonly<Record<string, readonly BuiltinParam[]>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, readonly BuiltinParam[]>,
    Object.fromEntries(Object.entries(BUILTINS).map(([name, sig]) => [name, sig.params.map((pp): BuiltinParam => ({
      p: pp.p,
      opt: !!pp.opt,
      ...(pp.p === 'kind' ? { kindTag: kindTagOf(pp.kind) } : {}),
      ...(pp.p === 'lambda' ? { arity: pp.arity } : {}),
    }))]))),
);

// Projection TEST-ONLY des paramètres des NAMESPACES (R26-Z6) — même vocation et même
// doctrine source-unique que BUILTIN_PARAM_SPECS : la CLÔTURE décimale par construction
// (« un décimal à CHAQUE position d'argument ») énumère CETTE table — une sig ajoutée ou
// relâchée demain entre dans le balayage sans geste manuel (le trou R26 vec.setAt/update
// venait exactement d'une surface de sigs HORS de l'énumération G1).
export const NAMESPACE_PARAM_SPECS: Readonly<Record<string, readonly BuiltinParam[]>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, readonly BuiltinParam[]>, // prototype null — même raison que BUILTIN_PARAM_SPECS
    Object.fromEntries(Object.entries(NAMESPACES).flatMap(([ns, members]) =>
      Object.entries(members).map(([m, sig]) => [`${ns}.${m}`, sig.params.map((pp): BuiltinParam => ({
        p: pp.p,
        opt: !!pp.opt,
        ...(pp.p === 'kind' ? { kindTag: kindTagOf(pp.kind) } : {}),
        ...(pp.p === 'lambda' ? { arity: pp.arity } : {}),
      }))])),
    )),
);

/** noms des NAMESPACES (math/vec/stat/fmt/time/pane) — source UNIQUE partagée avec le
 * lowering : un `ns.f(x)` n'est JAMAIS un UFCS (le récepteur est un namespace, pas une
 * valeur). Sans ce partage, dag.ts re-listait math/stat à la main et mutilait `vec.map(v,f)`
 * en `map(vec, v, f)` (récepteur préfixé) — classe de bug « seconde vérité ». */
export const NAMESPACE_NAMES: readonly string[] = Object.keys(NAMESPACES);
/** T2 (conformité item 1) : le PRÉLUDE PLAT des scalaires math — SSOT dérivée de la table
 * NAMESPACES.math MÊME que lit le fallback d'appel (les surfaces éditeur la consomment :
 * did-you-mean + complétions ; le dag dérive TOP_MATH de MATH_FNS, parité testée). */
export const MATH_PRELUDE_NAMES: readonly string[] = Object.keys(NAMESPACES.math).sort();

/** P1-b (paiement b-1 HIGH-1) : les index d'arguments LAMBDA-SPEC'D par nom de surface —
 * DÉRIVÉS des tables Sig elles-mêmes (BUILTINS + NAMESPACES : SSOT, zéro drift) + les
 * sites CÂBLÉS hors-table, chacun cité (scan/stateful = foldAccFixpoint ; agg/groupBy/
 * groupedRolling/sortBy/rankBy/top = verbes table à rowKey/lambdaArgFw en forme Ident
 * directe — les formes UFCS/Member à receveur-valeur sont sautées EN BLOC par le scan,
 * sans index). Une position à spec est un BINDER de `_` (le wrap T8) : le scan de
 * liberté du `_`-argument (D-B1, ast.mentionsUnderscoreFreeArg) ne descend jamais
 * dedans — b-1 HIGH-1 : y descendre faisait avaler un wrap T8 imbriqué par la position
 * d'argument externe (`avg9(vec.map(w9, _ * 2))` refusé là où pré-b compilait). */
export const HO_LAMBDA_ARG_INDICES: ReadonlyMap<string, ReadonlySet<number>> = (() => {
  const m = new Map<string, Set<number>>();
  const harvest = (name: string, sig: Sig): void => {
    sig.params.forEach((p, i) => {
      if (p.p === 'lambda') {
        const s = m.get(name) ?? new Set<number>();
        s.add(i);
        m.set(name, s);
      }
    });
  };
  for (const [name, sig] of Object.entries(BUILTINS)) harvest(name, sig);
  for (const [ns, members] of Object.entries(NAMESPACES)) {
    for (const [f, sig] of Object.entries(members)) harvest(`${ns}.${f}`, sig);
  }
  const WIRED: ReadonlyArray<readonly [string, readonly number[]]> = [
    ['scan', [1]], ['stateful', [1]], ['agg', [1]], ['groupBy', [1]],
    ['groupedRolling', [2]], ['sortBy', [1]], ['rankBy', [1]], ['top', [2]], ['toMap', [0]],
    // b-2 HIGH-1 : le namespace opt est VIDE dans NAMESPACES (règles dans optCall) —
    // ses 6 positions lambda sont câblées via lambdaArgFw('opt.…', args[i]) : bisect
    // lam(0), newton lam(0)+lam(1), minScalar lam(0), gradDesc lam(0)+lam(1).
    ['opt.bisect', [0]], ['opt.newton', [0, 1]], ['opt.minScalar', [0]], ['opt.gradDesc', [0, 1]],
  ];
  for (const [name, idx] of WIRED) {
    const s = m.get(name) ?? new Set<number>();
    for (const i of idx) s.add(i);
    m.set(name, s);
  }
  return m;
})();

function NAMESPACE_HO(arity: number): Sig {
  return { params: [{ p: 'any' }, { p: 'lambda', arity, binds: [{ arg: 0, el: true }] }], ret: (_a, args) => args[0]?.kind ?? TOP };
}

// A14 (units §2) : la porte transcendantale n'admet JAMAIS une mesure taggée par
// subsomption — la forme pleinement NUE (map vide) est exigée ([Sub]-carve-out math.*).
// `pow`/`sqrt` en sont EXCLUS : leur règle est le scaling ENTIER de la map (measScaleTag).
// Noms sans collision : ces fonctions n'existent que sous math.* (jamais BUILTINS/UFCS).
const TRANSCENDENTAL_BARE = new Set(['log', 'exp', 'sin', 'cos', 'tan', 'atan', 'atan2']);

// A14 §4 — le routage PAR-FAMILLE des POINTS affines (fini, énuméré — units §4/§7) :
// • MEAS_POINT_EXCLUDED : familles qui LISENT le zéro arbitraire de l'échelle en divisant
//   par le niveau — roc/returns (arête SCELLÉE §7) + la classe divise-par-niveau dérivée
//   du MÊME principe (trix/coppock/kst = roc embarqué ; historicalVolatility = log-returns ;
//   ulcerIndex = drawdown/hh ; bbw = largeur/middle) — extension dérivée À CONTRESIGNER
//   (rapport owner) ; linéaires/deltas légaux → sortie pinnée sans tag.
// • MEAS_SUM_CLASS : sommes à poids libres (sum/cum/cumSince) — reconstruiraient la Σλ=n
//   que la règle syntaxique durcie interdit (quick-fix : sommer les deltas, ou mean).
// • MEAS_ZERO_READERS : ponctuels qui lisent le zéro (abs — `sign` n'existe pas au
//   catalogue math.* as-built) ; deltas légaux (une pente positive commute).
// floor/ceil/round = quantization in-scale LÉGALE (points et deltas — aucun gate) ;
// sma/ema/wma/mean (Σλ=1) et highest/lowest/min/max/valuewhen (ordre) PRÉSERVENT le point.
const MEAS_POINT_EXCLUDED = new Set(['roc', 'returns', 'trix', 'coppock', 'kst', 'historicalVolatility', 'ulcerIndex', 'bbw', 'mcginleyDynamic']);
const MEAS_SUM_CLASS = new Set(['sum', 'cum', 'cumSince']);
const MEAS_ZERO_READERS = new Set(['abs']);
// R89-Z2 (ruling owner) : la famille α-préservante d'ORDRE — min/max/clamp EFFECTUENT une
// comparaison interne (min = a<b?a:b, clamp = bornes) : leurs positions α doivent gater
// l'ACTIF comme cmpOrd/± (isAssetMismatch), jamais l'élargissement silencieux du join.
// emadaptive (2ᵉ α = COEFFICIENT de lissage, pas une valeur comparée) et correl (osc,
// asset-indépendant) sont HORS — leurs α ne s'ordonnent pas entre eux.
const ORDER_ALPHA = new Set(['min', 'max', 'clamp']);
// • MEAS_POINT_SEED : récurrences à graine constante = 0 dans l'échelle (iirhalf carry-0,
//   fisherv carry-0) — un POINT °C vs °F divergerait pendant le transitoire (0°C ≠ 0°F : le
//   carry-0 lit le zéro ARBITRAIRE de l'échelle affine) ; mais en LINÉAIRE/delta 0 covarie
//   (0 m = 0 km), donc POINT-ONLY. Audit MÉCANIQUE complet de la table α (§3).
const MEAS_POINT_SEED = new Set(['iirhalf', 'fisherv']);
// • MEAS_NONZERO_SEED : graine constante NON-NULLE (kdjs seed-50) — ne covarie avec AUCUNE
//   échelle : toUnit(kdjs(xₘ), km) ≠ kdjs(x_km) (~1000× off pendant tout le transitoire, le
//   50 est lu dans l'unité de l'entrée). Gate pour TOUTE mesure (linéaire/delta/point), pas
//   seulement point [A14-R1 : la classe graine sépare carry-0 (covariant en linéaire) de
//   seed≠0 (non-covariant PARTOUT) — l'as-built « linéaires légaux » ne valait que carry-0].
const MEAS_NONZERO_SEED = new Set(['kdjs']);

/** kind de retour contenant une DIMENSION (price/level/pv/… ou record/vec en portant) —
 * le test mécanique des familles pinnées-dimensionnelles (momentum/dpo/vwma/bollinger…) :
 * elles ne voient JAMAIS un meas (units §4 — quick-fix : les siblings α change/stdev). */
function kindHasDim(k: Kind): boolean {
  if (k.k === 'dim') return true;
  if (k.k === 'record') return k.fields.some((f) => kindHasDim(f.kind));
  if (k.k === 'vec') return kindHasDim(k.el);
  return false;
}

// S1 flux-collections (note as-built §5) : méthodes container HOMONYMES d'un builtin — v1 :
// `count` (ta.count(signal, n) ↔ occupation d'un vec). L'UFCS x.f(…) synthétise le receveur
// UNE seule fois : kind vec → la sig NAMESPACES.vec (occupation) ; sinon fallthrough vers les
// chemins existants en THREADANT la Synth déjà calculée (param `pre0` de dispatch/applySig/
// userCall) — jamais de re-synthèse (elle DUPLIQUERAIT les diagnostics du sous-arbre receveur,
// exponentiellement sous chaînage — R1 F3/R2 F5). S2 étend aux kinds container (Map/Set/…)
// et aux verbes partagés (map/fold/where/toVec), dispatch par kind du receveur.
const CONTAINER_METHODS: ReadonlySet<string> = new Set([
  'count', // S1 (collision ta.count) — receveur vec → occupation
  // S2 Map/Set : point-ops + occupation (le receveur container route vers containerCall ;
  // les autres kinds retombent sur les chemins existants via pre0)
  'get', 'has', 'insert', 'remove', 'getOr', 'update', 'add', 'isEmpty', 'isFull', 'cap',
  // S2.3 NavigableMap (§3.3) + ponts + fold — `range` collide avec le ctor clock ET
  // vec.range (dispatch par kind du receveur, note §5 noms ambigus) ; `fold` est dual-home
  'minKey', 'maxKey', 'floorKey', 'ceilKey', 'range', 'rangeDesc', 'keys', 'values', 'entries', 'fold',
  // S2.4 : balayages (where RETIRE — régime par-FACE §4 ; map = valeurs + loi purge) +
  // algèbre Set (§3.4, caps dérivés) — `map`/`where` dual-home vec↔container (kind du receveur)
  'map', 'where', 'union', 'intersect', 'diff', 'subset',
  // S3.1a Tree : occupation partagée (count/isEmpty/isFull/cap déjà listés) + root (lecteur)
  'root',
  // S3.2 Tree : lecteurs + écritures hiérarchiques (children/parent/depth/flatten dual-home possibles plus tard — dispatch par kind)
  'children', 'parent', 'depth', 'flatten', 'insertChild', 'prune', 'scanUp', 'scanDown', 'scanDownBatch',
  // S4.1 Deque : lecteurs (occupation count/isEmpty/isFull/cap déjà listés)
  'peekFront', 'peekBack', 'at',
  // S4.2 Deque : point-ops bi-bout (push* = DONNEUSES §5.2, pop* = retrait rendant le Deque)
  'pushFront', 'pushBack', 'popFront', 'popBack',
  // S4-R3 NIT : toVec ROUTE vers les defaults container (message ENSEIGNANT « S5
  // conversions ») — sans l'entrée, d.toVec() mourait en ErrField projection cryptique
  'toVec',
  // S5.2/S5.3 : conversions §8 sur receveur VEC (dispatch par kind — dual-home)
  'toSet', 'toMap',
  // NIT hérité S2 (consigné S3-R1, fixé au sceau campagne) : mask sur un CONTAINER route
  // vers les defaults ENSEIGNANTS (« n'est pas une méthode Map — l'API… » ; §4 : mask est
  // séquence-seule) au lieu du message vec générique ; receveur vec = fallthrough pre0 inchangé
  'mask',
]);
/** S2 : namespaces-constructeurs capitalisés — cèdent le nom aux déclarations utilisateur. */
const CONTAINER_CTOR_NS: ReadonlySet<string> = new Set(['Map', 'Set', 'Tree', 'Deque']);
/** c28-F-1/F-2 : les namespaces OMBRABLES — l'ENSEMBLE exporté est LA vérité (lu par
 * l'éditeur via lang-service.nsBuiltinLiveAt ; dag.ts:nsRecv en est le miroir moteur).
 * = CONTAINER_CTOR_NS + tree + color (les gardes de nsReceiverLive, même liste). Les
 * ns minuscules historiques (math/vec/stat/fmt/time/decimal) gardent leur précédence
 * INCONDITIONNELLE — jamais ombrables. */
export const SHADOWABLE_NS_NAMES: ReadonlySet<string> = new Set([...CONTAINER_CTOR_NS, 'tree', 'color']);

// CANVAS-only host refs (U7/U8 FROZEN table, as-built): reading these from ANALYSE is the
// firewall's first real trigger ([ErrFirewall], §3.2.5)
const HOST_REFS_CANVAS: Record<string, Kind> = {
  // records self/screen DÉRIVÉS des listes canvas.ts (T6 : source unique typage ⇄
  // validateur de plan ⇄ packer — un champ s'ajoute LÀ-BAS, jamais ici)
  self: record(CANVAS_SELF_FIELDS.map((name) => ({ name, kind: NUM }))),
  // §5 axe 1 : `screen.*(center/top/cx/w…)` — champs viewport px (P3-T1 complète w/h de P1) ;
  // en position d'ANCRE ils restent SYMBOLIQUES (résolus par l'hôte au paint, display §4.5)
  screen: record(SCREEN_FIELDS.map((name) => ({ name, kind: NUM }))),
  hover: SIGNAL,
  pane: { k: 'opaque', name: 'Pane' },
};
/** champs légaux d'un chemin `self.<f>` de tween/set (Set local — la liste canvas est la source). */
const SELF_FIELDS: ReadonlySet<string> = new Set(CANVAS_SELF_FIELDS);

// ── P3-T1 : prédicats de kind du plan CANVAS ────────────────────────────────

/** scalaire de STYLE — SANS dimension (une taille/opacité/glow n'est jamais un prix ; un
 * signal/dir 0-1/±1 pilote légitimement une visibilité/direction). */
const isStyleScalar = (k: Kind): boolean =>
  k.k === 'lit' || (k.k === 'num' && !k.meas) || k.k === 'ratio' || k.k === 'osc' || k.k === 'signal' || k.k === 'dir'; // A14-R10 : les kinds meas SONT k='num' (leçon-axes fft R9)
/** taux `N/s` (littéral RATE — dim T⁻¹ pure, U3). */
const isRateDim = (k: Kind): boolean =>
  k.k === 'dim' && !k.pt && k.dim.T === -1 && k.dim.P === 0 && k.dim.V === 0 && k.dim.I === 0 && k.dim.rad === 0;
/** valeur d'un générateur `tween(a->b, d, ease?)` (opaque — §5 axe 2, animable en prop). */
const isTweenSignal = (k: Kind): boolean => k.k === 'opaque' && k.name === 'TweenSignal';

// host refs (U7/U8 table, frozen P0)
const HOST_REFS: Record<string, Kind> = {
  close: PRICE, open: PRICE, high: PRICE, low: PRICE, hl2: PRICE, hlc3: PRICE, ohlc4: PRICE,
  volume: VOLUME, time: TIME,
  bar: record([{ name: 'i', kind: BARINDEX }]),
  up: COLOR, down: COLOR, neutral: COLOR,
};
// même classe anti-prototype que BUILTINS/NAMESPACES (lookup par nom source)
Object.setPrototypeOf(HOST_REFS_CANVAS, null);
Object.setPrototypeOf(HOST_REFS, null);
/** noms des host refs (table U7/U8 gelée) — DÉRIVÉS (anti-drift, patron KERNEL_LEN_SLOTS).
 *  Consommé par le LINT closed-pack du writer : un alias « hl2 »/« close » répète un nom du
 *  langage exactement comme « stochastic » (OBS validation-P « hl2/hlc3/ohlc4 hors catalogue »,
 *  owner GO 2026-07-12 — élargi aux frères de la même table ; HOST_REFS_CANVAS = surface
 *  canvas, consciemment HORS périmètre du lint de packs). */
export const HOST_REF_NAMES: readonly string[] = Object.keys(HOST_REFS).sort();
/** noms des host refs CANVAS (self/screen/hover/pane — table U7/U8, gelée) — DÉRIVÉS, même
 *  doctrine anti-seconde-vérité que HOST_REF_NAMES au-dessus. Consommé par l'ÉDITEUR §10
 *  (did-you-mean : un typo « sef » en bloc canvas doit suggérer « self ») ; reste HORS
 *  périmètre du lint de packs (surface canvas, cf. note HOST_REF_NAMES). */
export const HOST_REF_CANVAS_NAMES: readonly string[] = Object.keys(HOST_REFS_CANVAS).sort();
/** kinds des host refs (ANALYSE et CANVAS) — DÉRIVÉS des mêmes tables gelées (copies figées à
 *  PROTOTYPE NULL — un spread nu rendrait `['constructor']` truthy, la classe anti-prototype
 *  documentée sur BUILTINS/NAMESPACES). Consommés par l'ÉDITEUR §10 : complétion par NOM
 *  (`close.` → builtins dont le 1er param accepte price ; `bar.` → champs du record) —
 *  lookup insensible aux décalages de positions pendant la frappe. */
export const HOST_REF_KINDS: Readonly<Record<string, Kind>> = Object.freeze(Object.assign(Object.create(null) as Record<string, Kind>, HOST_REFS));
export const HOST_REF_CANVAS_KINDS: Readonly<Record<string, Kind>> = Object.freeze(Object.assign(Object.create(null) as Record<string, Kind>, HOST_REFS_CANVAS));

// ── environment ─────────────────────────────────────────────────────────────

interface TypeDefs {
  records: Map<string, Kind>;
  variants: Map<string, Kind>;
  aliases: Map<string, { params: string[]; rhs: SurfaceKind }>;
}

class Env {
  private readonly vars = new Map<string, Synth>();
  private readonly parent: Env | null;
  constructor(parent: Env | null) {
    this.parent = parent;
  }
  lookup(name: string): Synth | null {
    const s = this.vars.get(name) ?? this.parent?.lookup(name) ?? null;
    if (s) s.consumed = true;
    return s;
  }
  bind(name: string, s: Synth): void {
    this.vars.set(name, s);
  }
  /** P1-a fns : SNAPSHOT de capture (lexicalité stricte, D-A3) — aplatissement de la chaîne
   * (parents d'abord : l'enfant écrase). Les OBJETS Synth sont partagés (capture par-valeur ≡
   * par-référence : tout est immuable ; consumed/sourceSynths gardent leur identité). Accès
   * direct aux Maps — un snapshot ne CONSOMME pas ([WarnTop] : capturer n'est pas lire ;
   * la lecture arrive au lookup du corps, à l'apply). */
  snapshot(): Env {
    const flat = new Env(null);
    const chain: Env[] = [];
    for (let e: Env | null = this; e !== null; e = e.parent) chain.push(e);
    for (let i = chain.length - 1; i >= 0; i--) {
      for (const [k, v] of chain[i].vars) flat.vars.set(k, v);
    }
    return flat;
  }
}

// ── the checker ─────────────────────────────────────────────────────────────

class Infer {
  readonly diagnostics: Diagnostic[] = [];
  readonly summary: string[] = [];
  /** N_max dynamique (§3.2.7) : `nMax` = plafond de validation PAR-CIBLE (défaut navigateur) ; `maxLen`
   * = période/délai RÉEL max rencontré (bornes-hautes de knobs comprises), enregistré au pack. nMax ne
   * touche AUCUN octet calculé ⇒ un programme accepté sous deux nMax produit des octets identiques. */
  private maxLen = 0;
  private readonly nMax: number;
  constructor(nMax: number = N_MAX) { this.nMax = nMax; }
  /** N_max dynamique : mémorise la plus grande longueur/délai ACCEPTÉ (≤ nMax) → `maxLen` du pack. */
  private trackLen(n: number | undefined): void { if (n !== undefined && n >= 0 && n <= this.nMax && n > this.maxLen) this.maxLen = n; }
  private readonly nodeAnn = new Map<object, Synth>();
  // A14 : folds meas décidés PAR SITE (le chemin = la pile des CallExpr de defs inlinés) —
  // voir InferResult.measFolds. Les ids sont assignés à la VISITE (l'inférence visite un
  // sur-ensemble de ce que l'abaissement abaisse : branches mortes comprises), le résolveur
  // exposé n'assigne jamais.
  private readonly measFolds = new Map<string, MeasFoldAnn>();
  private readonly measIds = new WeakMap<object, number>();
  private measNextId = 1;
  private readonly measPath: number[] = [];
  private measIdOf(o: object): number {
    let id = this.measIds.get(o);
    if (id === undefined) { id = this.measNextId++; this.measIds.set(o, id); }
    return id;
  }
  private measKeyAt(node: object): string {
    return this.measPath.join('/') + '#' + this.measIdOf(node);
  }
  private recordMeasFold(node: object, ann: MeasFoldAnn): void {
    this.measFolds.set(this.measKeyAt(node), ann);
  }
  readonly measResult = {
    folds: this.measFolds as ReadonlyMap<string, MeasFoldAnn>,
    keyOf: (path: readonly object[], node: object): string | null => {
      const parts: number[] = [];
      for (const p of path) {
        const id = this.measIds.get(p);
        if (id === undefined) return null;
        parts.push(id);
      }
      const nid = this.measIds.get(node);
      if (nid === undefined) return null;
      return parts.join('/') + '#' + nid;
    },
  };
  // Q2 (owner 2026-07-02) : verdict par COMPTEURS déterministes, jamais un wall-clock —
  // l'inlining exponentiel de defs ne gèle plus l'inférence (miroir du plafond DAG)
  private expansionBudget = MAX_NODES * 64;
  private canvasDepth = 0;
  private canvas<T>(fn: () => T): T {
    this.canvasDepth++;
    try {
      return fn();
    } finally {
      this.canvasDepth--;
    }
  }
  /** [R38] le corps d'un hook d'ANALYSE (toute clé de repr/tool sauf `render:`) : la spec en fait
   *  une FONCTION PURE (grammar.md §repr : « le script écrit les fonctions pures »). Un contexte
   *  canvas OUVERT LÀ-DEDANS ne rend donc pas la présentation légale — mesuré : une primitive
   *  canvas UN NIVEAU PLUS BAS (`transform: { circle { at: (rand(), 2.0) } }`, idem sous
   *  group/scene) allumait canvasDepth par elle-même et 42/112 noms canvas passaient SANS AUCUN
   *  diagnostic jusqu'au driver. [R37] n'avait fermé que le cas où la primitive EST la valeur du
   *  hook — la garde était écrite sur le TAG AST de la valeur, pas sur le contexte. */
  private inAnalysisHook = false;
  private analysisHook<T>(fn: () => T): T {
    const prev = this.inAnalysisHook;
    this.inAnalysisHook = true;
    try {
      return fn();
    } finally {
      this.inAnalysisHook = prev;
    }
  }
  /** SSOT du pare-feu §3.2.5 : la présentation n'est lisible QUE sous un contexte canvas ouvert
   *  par une clé de PRÉSENTATION. Les 4 sites de refus (tween, host-refs canvas, bar.isLast /
   *  chart.lastBar, builtins canvas) et le drapeau `canvas` des ErrUnbound le consultent — une
   *  seule ligne à corriger le jour où la loi bouge (R35 : le drapeau avait menti à l'éditeur
   *  parce qu'il dupliquait la condition). */
  private presentationAllowed(): boolean {
    return this.canvasDepth > 0 && !this.inAnalysisHook;
  }
  // P1-c c.2 (M3) : `defs` n'est plus readonly — l'invocation d'un def du PRÉLUDE la
  // bascule sur la map des SIBLINGS du namespace (portée close, try/finally) ; `defsUser`
  // épingle la map du PROGRAMME (même objet, peuplé par .set) pour que le corps d'une
  // lambda UTILISATEUR appliquée depuis un corps stdlib re-voie les defs du programme.
  private defs = new Map<string, DefStmt>();
  private readonly defsUser = this.defs;
  private readonly defStack: string[] = []; // [ErrTotalRec]
  // P1-a fns : pile d'instanciation des LAMBDAS (occurs-check §7.1 — identité = la
  // FERMETURE, `key` frais par évaluation d'Arrow [R3 F-4 : l'identité de corps refusait
  // compose(compose(…))] ; refuse omega/Y/auto-application) + plafond FN_LAM_DEPTH_MAX.
  // La moitié DEFS de l'occurs-check est HÉRITÉE de defStack (applyFn(def) → invokeDef).
  private readonly lamStack: object[] = [];
  // PROVENANCE source-feuille (§3.2.4c) : les synths des HOST_REFS price/volume/time (close/…/volume/time, :830). Keyed
  // par IDENTITÉ d'objet — un bind (`env.bind` stocke l'objet, :510) et un Paren (retour direct) préservent l'identité ⇒
  // restent sources ; TOUTE opération (Neg/Binary/join/ema…) construit un NOUVEL objet (spread ou synth()) ⇒ auto-non-source.
  // Gate l'admissibilité d'un défaut d'input source (input() ne sélectionne qu'une source-feuille, pas une formule).
  private readonly sourceSynths = new WeakSet<Synth>();
  private readonly types: TypeDefs = { records: new Map(), variants: new Map(), aliases: new Map() };
  /** b36-F-2 + b37-F-5 : la décl PROPRIÉTAIRE de chaque nom de TYPE (variant/record/
   * alias) — le garde de redéclaration juge par IDENTITÉ de statement (declareTypes
   * PRÉ-PEUPLE les tables — c23-F-4 : un has(nom) nu refusait sa propre décl). */
  private readonly typeOwnerOf = new Map<string, Stmt>();
  private readonly ctors = new Map<string, { variant: string; payload: Kind[]; total: number; index: number }>();

  private err(code: string, span: { from: number; to: number }, message: string): Synth {
    // P8(0) additif : les [ErrUnbound] portent leur contexte canvas (les 5 sites émetteurs
    // passent tous ICI — un futur site est couvert d'office)
    this.diagnostics.push({
      code, severity: 'error', message: `[${code}] ${message}`, from: span.from, to: span.to,
      ...(code === 'ErrUnbound' ? { canvas: this.presentationAllowed() } : {}),
    });
    return synth(TOP, { poison: true });
  }
  /** Contreseing owner flag 6 (C33) : N usages d'un alias fautif ré-émettaient N diagnostics
   * OCTET-IDENTIQUES au même span — information nulle, compteur éditeur gonflé. Dédup au
   * RETOUR (premier-gagne, ordre stable — jamais à la source : l'idiome save/restore de
   * foldAccFixpoint tronque puis re-pousse, un Set à l'émission perdrait les restaurés). */
  private dedupDiagnostics(): Diagnostic[] {
    const seen = new Set<string>();
    const out: Diagnostic[] = [];
    for (const d of this.diagnostics) {
      const k = `${d.severity}|${d.code}|${d.from}|${d.to}|${d.message}`;
      if (!seen.has(k)) { seen.add(k); out.push(d); }
    }
    return out;
  }
  private warn(code: string, span: { from: number; to: number }, message: string): void {
    this.diagnostics.push({ code, severity: 'warning', message: `[${code}] ${message}`, from: span.from, to: span.to });
  }

  program(prog: Program): void {
    const env = new Env(null);
    // T3 (conformité item 5) : pass 0 — collecte des CONSTANTES DE LONGUEUR (§4.1.2
    // constLen = NUMBER | IDENT) : un bind top-level `MAX_Q = 64` (littéral entier) devient
    // référençable en position N des kindExpr (vec/Map/Set/Tree/Deque), y compris dans les
    // typeDecls (résolus au pass 1, AVANT la marche des statements — d'où cette pré-passe ;
    // ordre-indépendant, miroir du hissage des types). Liaison UNIQUE et LITTÉRALE exigée :
    // les types sont hissés (ordre-indépendants) mais la valeur d'un nom re-lié est
    // séquentielle (dernier-gagne) — un nom re-lié (même à un littéral) ou lié non-littéral
    // (série/input/float/expr, pattern record) est POISONNÉ (sentinelle NaN), sinon la 1ʳᵉ
    // liaison littérale survivrait en fantôme (round T3-R1, finding 1 : `MAX = 64` puis
    // `MAX = close` acceptait vec(num, MAX) à cap 64). Un IDENT non-const en position N
    // ⇒ ErrTotal NOMMANT l'ident (constLenArg).
    for (const s of prog.stmts) {
      if (s.kind !== 'Bind') continue;
      // CODES DE CAUSE (round T3-R3 : les sentinelles IEEE confluaient 3 causes en 1 message
      // partiellement faux — `F = 1.5` lié UNE fois s'entendait dire « re-lié ») : une
      // longueur légitime est un entier ≥ 0, l'espace négatif porte la cause EXACTE —
      // -1 lié PLUSIEURS fois (tout ordre, toute forme) · -2 destructuré (unique) ·
      // -3 littéral NON entier (unique) · -4 valeur non-littérale (unique) · -5 littéral
      // NON NUMÉRIQUE (round T3-R10 : `X = 8px`/`S = "hi"`/`D = 5m` sont des LITTÉRAUX au
      // sens du moteur — ast.ts LITERAL_NODES — et s'entendaient dire « non-littérale
      // (série/input/expression) », deux disjoints faux). Chaque cause a SON message vrai
      // dans constLenArg ; TOUS les champs d'un pattern record comptent (round T3-R2).
      if (s.pat.tag === 'ident') {
        const c = s.value.kind === 'Number'
          ? (Number.isInteger(s.value.value) ? s.value.value : -3)
          : CONSTLEN_LIT_KINDS.has(s.value.kind) ? -5 : -4;
        this.constLens.set(s.pat.name, this.constLens.has(s.pat.name) ? -1 : c);
      } else {
        for (const f of s.pat.fields) this.constLens.set(f, this.constLens.has(f) ? -1 : -2);
      }
    }
    // pass 1 — declare types (records/variants/aliases), then check acyclicity [ErrTotalType]
    for (const s of prog.stmts) this.declareTypes(s);
    this.checkTypeAcyclicity(prog);
    // pass 2 — declare defs (bodies typed per call site, [CallPoly]-style)
    for (const s of prog.stmts) {
      if (s.kind === 'Def') {
        // D14-décl (revue 1 flux-def-arity) : paramètres HOMONYMES rejetés à la
        // DÉCLARATION — `def f(a, a) = a` liait les deux positions puis le shadowing
        // d'environnement perdait la première EN SILENCE (footgun de la même veine que
        // l'arité stricte : une valeur fournie qui ne nourrit rien d'observable).
        const dupP = s.params.find((p, i) => s.params.some((q, j) => j < i && q.name === p.name));
        if (dupP) this.err('ErrArg', s, `paramètre « ${dupP.name} » répété dans la déclaration de ${s.name} — chaque paramètre doit être unique`);
        this.defs.set(s.name, s);
      }
    }
    // pass 3 — statements in order
    for (const s of prog.stmts) this.stmt(s, env);
    // [WarnTop] (§3.2.5): an intermediate binding erased to quantity/⊤ and never traced/read
    for (const t of this.topBinds) {
      if (!t.synth.consumed && !t.synth.poison && (t.synth.kind.k === 'quantity' || t.synth.kind.k === 'top')) {
        this.warn('WarnTop', t.at, `« ${t.name} » vaut ${showKind(t.synth.kind)} (dimension effacée) et n'est jamais consommé — mélange suspect`);
      }
    }
    // P3-T1 — budget de SCÈNE AGRÉGÉ (§7.3 display) : les CAPS (ops + instances, produits
    // repeat/for imbriqués + pools spawn compris) se vérifient ICI, une seule source —
    // les checks par-cas ne portent que la CONST-abilité (anti-cascade : 1 faute = 1 message,
    // un site non-const a déjà son diagnostic ⇒ l'agrégat ne re-signale pas). L'INTÉRIEUR
    // d'une scène-VALEUR se budgète à sa synthèse (case 'Scene' — purge A-F2).
    {
      const b = sceneBudget(prog.stmts, this.budgetOracles());
      if (!b.unbounded && b.exceeded) {
        this.err('ErrSceneBudget', b.exceeded, `budget de scène : ${b.exceeded.what} — §7.3 display (const-foldé au compile, jamais un OOM au run)`);
      }
    }
  }

  /** oracles du budget de scène (canvas.ts) — const-value + cardinal vec, depuis nodeAnn. */
  private budgetOracles(): { cvOf(e: Expr): number | undefined; vecLenOf(e: Expr): number | undefined } {
    return {
      cvOf: (e) => this.nodeAnn.get(e)?.cv,
      vecLenOf: (e) => {
        const k = this.nodeAnn.get(e)?.kind;
        return k && k.k === 'vec' ? k.n : undefined;
      },
    };
  }
  private readonly topBinds: Array<{ name: string; synth: Synth; at: { from: number; to: number } }> = [];

  // ── types ──────────────────────────────────────────────────────────────────

  private declareTypes(s: Stmt): void {
    if (s.kind === 'RecordDecl' || s.kind === 'VariantDecl' || s.kind === 'TypeDecl') {
      // b36-F-2 (variant, v22) étendu b37-F-5 ≡ c23-F-5 : « une seule déclaration par
      // nom » vaut pour les TROIS familles — record redéclaré = last-wins POSITIONNEL
      // muet, alias = RÉTROACTIF muet (prouvés b-37), variant = tags par-décl (valeur
      // fausse, v22). Garde par IDENTITÉ de statement, posé ICI — declareTypes
      // PRÉ-PEUPLE les tables (c23-F-4 : la VRAIE cause du double passage — pas une
      // « re-visite » : le motif v22 était faux, corrigé). First-wins partout.
      // c24-F-1b : clé par NOM (inter-familles) — record N9 + type N9 coexistaient et
      // l'alias EFFAÇAIT le record en silence ; un nom de type = UNE décl, toutes
      // familles confondues.
      const owner = this.typeOwnerOf.get(s.name);
      if (owner !== undefined && owner !== s) {
        // b39-F-6 : la famille NOMMÉE est celle du PROPRIÉTAIRE (la 1re décl, celle qui
        // reste LA vérité) — « type N9 déjà déclaré » après `record N9` mentait. b40-F-8 :
        // intra-famille, seule la FAMILLE nommée est inchangée — le TEXTE (la raison
        // croisée « un nom de type est UNIQUE ») a bougé pour les 3 collisions (v25).
        const fam = owner.kind === 'RecordDecl' ? 'record' : owner.kind === 'TypeDecl' ? 'type' : 'variant';
        this.err('ErrTotalType', s, `${fam} « ${s.name} » déjà déclaré — un nom de type est UNIQUE, toutes familles confondues (les redéclarations divergeaient en SILENCE : variant = tags par-décl [match/== inversés], record = champs positionnels, alias = RÉTROACTIF)`);
        return; // first-wins : la 1re décl reste LA vérité
      }
      this.typeOwnerOf.set(s.name, s);
    }
    if (s.kind === 'RecordDecl') {
      this.types.records.set(s.name, TOP); // placeholder until resolved
    } else if (s.kind === 'VariantDecl') {
      this.types.variants.set(s.name, TOP);
    } else if (s.kind === 'TypeDecl') {
      this.types.aliases.set(s.name, { params: s.params, rhs: s.rhs });
    }
  }

  private checkTypeAcyclicity(prog: Program): void {
    // resolve each named type with an explicit stack; cycles ⇒ [ErrTotalType]
    for (const s of prog.stmts) {
      if (s.kind === 'RecordDecl') {
        // b38-F-1 ≡ c24-F-1 : le first-wins des RECORDS était un MESSAGE, pas une
        // sémantique — CE set (la résolution réelle) restait last-wins pendant que le
        // garde vivait dans declareTypes (le placeholder). Le miroir EXACT du continue
        // variant, plus bas — la leçon « énumérer qui ÉCRIT l'état ».
        // b39-F-5 rév. b40-F-4/F-5 : résoudre AVANT le saut non-propriétaire — les
        // fautes PROPRES de la décl refusée (réf inconnue) restent émises (miroir
        // variant ; c27-F-3 : le miroir vaut pour les 2 familles EAGER [record/variant]
        // — l'ALIAS mort reste muet PAR DESIGN, sa résolution est PARESSEUSE [params
        // liés à l'usage seulement], ≡ pré-campagne, asymétrie DATÉE au pin fns).
        // MAIS : (F-4) la pile ne s'amorce qu'au PROPRIÉTAIRE — sous
        // first-wins, le nom dans une décl MORTE désigne le propriétaire (légal, pas
        // un cycle) ; l'amorcer au nom fabriquait « alias cyclique » sur un type
        // patemment acyclique. (F-5) resolveKind ÉCRIT aussi maxLen (trackLen ×4,
        // manifeste/loader-gate) — la décl morte le RESTAURE (« énumérer qui ÉCRIT
        // l'état », appliqué à TOUT l'état, pas au seul types.records).
        const owns = this.typeOwnerOf.get(s.name) === s;
        const mlSave = this.maxLen;
        const k = this.resolveKind(
          { tag: 'record', fields: s.fields, from: s.from, to: s.to },
          new Map(), owns ? [s.name] : [], s,
        );
        if (!owns) { this.maxLen = mlSave; continue; }
        this.types.records.set(s.name, k);
      } else if (s.kind === 'VariantDecl') {
        // b40-F-4/F-5 (miroir record) : pile amorcée au PROPRIÉTAIRE seul ; maxLen
        // restauré pour une décl morte (ses payloads se résolvent — fautes propres —
        // mais n'écrivent AUCUN état).
        const vOwns = this.typeOwnerOf.get(s.name) === s;
        const vMlSave = this.maxLen;
        const seenC = new Set<string>();
        const ctors: Array<{ name: string; payload: Kind[] }> = [];
        for (const c of s.ctors) {
          if (seenC.has(c.name)) {
            this.err('ErrTotalType', s, `étiquettes distinctes requises — constructeur « ${c.name} » répété dans ${s.name}`);
            continue; // first-wins : le 2e n'écrase pas (sinon C(close) valide se fait rejeter)
          }
          seenC.add(c.name);
          ctors.push({ name: c.name, payload: (c.payload ?? []).map((f) => this.resolveKind(f.kind, new Map(), vOwns ? [s.name] : [], s)) });
        }
        if (!vOwns) { this.maxLen = vMlSave; continue; }
        // b36-F-2 (HIGH — valeur silencieusement FAUSSE) : la REDÉCLARATION d'un variant
        // homonyme est REFUSÉE — chaque décl repartait de index=0 (le TAG runtime) et
        // types.variants gardait la dernière : `match V8.A8 { B8 -> 2 }` rendait 2 et
        // A8 == B8 rendait 1, en silence. Le garde-fou F1 ci-dessous ne voyait que le
        // conflit CROISÉ (prior.variant !== s.name) — même famille de message, même
        // doctrine (« le programme est ambigu »). First-wins : la 1re décl reste la
        // vérité (miroir du first-wins des ctors répétés ci-dessus).
        // b36-F-2 : le garde de redéclaration vit dans declareTypes (une écriture, les
        // 3 familles) — ici, une décl NON-propriétaire a DÉJÀ sauté (vOwns ci-dessus,
        // erreur déjà émise ; first-wins : types/ctors de la 1re intacts).
        const vk: Kind = { k: 'variant', name: s.name, ctors };
        this.types.variants.set(s.name, vk);
        ctors.forEach((c, index) => {
          // T6b : `index` EST le tag runtime (défonctionnalisation : un variant = {_tag, charges})
          const rec = { variant: s.name, payload: [...c.payload], total: ctors.length, index };
          // F1 (revue Z4) : étiquettes GLOBALEMENT distinctes. Un nom NU doit résoudre vers UN
          // seul variant — sinon `match p:P { A -> … }` prend le `A` du DERNIER variant déclaré
          // (dernier-écrit-gagne sur la clé nue) ⇒ RÉPONSE INVERSÉE en silence. Le nom qualifié
          // P.A / Q.A reste pour la lisibilité, pas la désambiguïsation d'un conflit.
          const prior = this.ctors.get(c.name);
          if (prior && prior.variant !== s.name) {
            this.err('ErrTotalType', s, `constructeur « ${c.name} » déjà déclaré dans le variant ${prior.variant} — les étiquettes doivent être distinctes entre variants (le programme est ambigu)`);
          } else {
            this.ctors.set(c.name, rec); // premier-gagne sur conflit (défensif ; le programme est de toute façon empoisonné)
          }
          this.ctors.set(`${s.name}.${c.name}`, rec); // qualifié : toujours posé (sans ambiguïté)
        });
      }
    }
  }

  /** T3 (item 5) : constantes de longueur top-level (`MAX_Q = 64`) — consommées par les
   * positions N des kindExpr via constLenArg. */
  private readonly constLens = new Map<string, number>();
  /** T3 : lit une position N de kindExpr — NUMBER littéral OU IDENT const-collecté (§4.1.2
   * constLen). `subst` = les paramètres d'alias C33 en portée : un param HOMONYME d'une
   * constante top-level MASQUE la constante (lexical — round T3-R1, finding 1b : sans cette
   * garde, `type S(MAX_Q) = vec(num, MAX_Q)` lisait la constante et ignorait S(8)/S(16)).
   * Rend null (erreur NOMMANT l'ident DÉJÀ émise) pour un IDENT non-const ; NaN pour les
   * autres formes (le check de plage du slot garde son message générique). */
  private constLenArg(a: { tag: 'kind'; kind: SurfaceKind } | { tag: 'num'; value: number }, what: string, at: { from: number; to: number }, subst: ReadonlyMap<string, Kind>): number | null {
    if (a.tag === 'num') return a.value;
    const k = a.kind;
    if (k.tag === 'name' && (k.args === null || k.args.length === 0)) {
      if (subst.has(k.name)) {
        this.err('ErrTotal', at, `${what} : « ${k.name} » est ici un PARAMÈTRE d'alias — pas une liaison const top-level (§4.1.2 constLen : la longueur vient d'une constante top-level, ex. N = 64, ou d'un NUMBER littéral)`);
        return null;
      }
      const v = this.constLens.get(k.name);
      if (v !== undefined && v >= 0) return v; // ≥ 0 = longueur ; négatif = code de cause
      this.err('ErrTotal', at, v === undefined
        ? `${what} : « ${k.name} » n'est pas const-foldable — un IDENT de longueur doit lier un LITTÉRAL entier top-level (§4.1.2 constLen, ex. ${k.name} = 64)`
        : v === -1
          ? `${what} : « ${k.name} » n'est pas const-foldable — la liaison const doit être UNIQUE (§4.1.2 constLen) : « ${k.name} » est lié PLUSIEURS fois top-level`
          : v === -2
            ? `${what} : « ${k.name} » n'est pas const-foldable — « ${k.name} » est lié par DESTRUCTURATION (pattern record), pas par une liaison littérale directe (§4.1.2 constLen : écrire ${k.name} = 64 top-level)`
            : v === -3
              ? `${what} : « ${k.name} » n'est pas const-foldable — « ${k.name} » est lié au littéral NON ENTIER : une longueur est un LITTÉRAL ENTIER (§4.1.2 constLen, ex. ${k.name} = 64)`
              : v === -5
                ? `${what} : « ${k.name} » n'est pas const-foldable — « ${k.name} » est lié à un LITTÉRAL non NUMÉRIQUE (durée/pixel/pourcentage/chaîne/booléen/décimal/span/rate/na) : une longueur est un LITTÉRAL ENTIER (§4.1.2 constLen, ex. ${k.name} = 64)`
                : `${what} : « ${k.name} » n'est pas const-foldable — « ${k.name} » est lié à une valeur NON-LITTÉRALE (série/input/expression) : un IDENT de longueur doit lier un LITTÉRAL entier top-level (§4.1.2 constLen)`);
      return null;
    }
    return NaN;
  }

  /** Resolve a surface kindExpr to a lattice kind. `stack` carries named-type expansion for
   * [ErrTotalType]; `subst` carries alias parameters (transparent substitution, C33). */
  private resolveKind(sk: SurfaceKind, subst: Map<string, Kind>, stack: string[], at: { from: number; to: number }): Kind {
    switch (sk.tag) {
      case 'variant': {
        const ctors: Array<{ name: string; payload: Kind[] }> = [];
        const seenC = new Set<string>();
        for (const c of sk.ctors) {
          if (seenC.has(c.name)) {
            this.err('ErrTotalType', at, `étiquettes distinctes requises — constructeur « ${c.name} » répété`);
            continue; // first-wins
          }
          seenC.add(c.name);
          ctors.push({ name: c.name, payload: (c.payload ?? []).map((f) => this.resolveKind(f.kind, subst, stack, at)) });
        }
        return { k: 'variant', name: null, ctors };
      }
      case 'record': {
        const fields: Array<{ name: string; kind: Kind }> = [];
        const seenF = new Set<string>();
        for (const f of sk.fields) {
          if (seenF.has(f.name)) {
            this.err('ErrTotalType', at, `étiquettes distinctes requises — champ « ${f.name} » répété`);
            continue; // first-wins
          }
          seenF.add(f.name);
          fields.push({ name: f.name, kind: this.resolveKind(f.kind, subst, stack, at) });
        }
        return record(fields);
      }
      case 'error':
        return TOP;
      case 'name': {
        const sub = subst.get(sk.name);
        if (sub) return sub;
        if (sk.name === 'vec') {
          // vec(E, N) — element kind + const-folded capacity (§3.2.4c)
          if (!sk.args || sk.args.length !== 2) return this.err('ErrTotal', sk, 'vec(E, N) attend un kind d’élément et une longueur const').kind;
          const el = sk.args[0].tag === 'kind' ? this.resolveKind(sk.args[0].kind, subst, stack, sk) : TOP;
          const nv = this.constLenArg(sk.args[1], 'longueur de vec', sk, subst); // T3 : NUMBER | IDENT const
          if (nv === null) return TOP;
          const n = nv;
          if (!Number.isInteger(n) || n < 0 || n > this.nMax) {
            return this.err('ErrTotal', sk, `longueur de vec non const-foldable ou > N_max (${this.nMax})`).kind;
          }
          this.trackLen(n);
          return vec(el, n);
        }
        // ── S2 flux-collections (§5 note as-built) : kinds container Map(K, V, N) / Set(K, N)
        //    — miroir du bloc vec (N const 0 < N ≤ nMax, trackLen ; composantes résolues
        //    d'abord). GARDE de précédence (R2 F6) : une déclaration UTILISATEUR homonyme
        //    (alias/record/variant nommé Map ou Set) garde le nom — doctrine back-compat
        //    CANVAS_BUILTINS (« ces noms étaient LIBRES »). Admissibilité de CLÉ §4 gate ICI
        //    (motifs distincts §8) ; la représentation des VALEURS (string/clock/…) reste une
        //    limite de TRANCHE aux ops du lowering (unsup propre, jamais un ErrArg de decl). ──
        if ((sk.name === 'Map' || sk.name === 'Set')
          && !this.types.aliases.has(sk.name) && !this.types.records.has(sk.name) && !this.types.variants.has(sk.name)) {
          const isMap = sk.name === 'Map';
          const want = isMap ? 3 : 2;
          if (!sk.args || sk.args.length !== want) {
            return this.err('ErrTotal', sk, `${sk.name}(${isMap ? 'K, V, N' : 'K, N'}) attend ${want} arguments — kinds puis capacité const`).kind;
          }
          const K = sk.args[0].tag === 'kind' ? this.resolveKind(sk.args[0].kind, subst, stack, sk) : TOP;
          const V = isMap ? (sk.args[1].tag === 'kind' ? this.resolveKind(sk.args[1].kind, subst, stack, sk) : TOP) : null;
          const nArg = sk.args[want - 1];
          const nv2 = this.constLenArg(nArg, `capacité de ${sk.name}`, sk, subst); // T3
          if (nv2 === null) return TOP;
          const n = nv2;
          if (!Number.isInteger(n) || n <= 0 || n > this.nMax) {
            return this.err('ErrTotal', sk, `capacité de ${sk.name} : entier CONST 0 < N ≤ ${this.nMax} exigé (§3.2.4c)`).kind;
          }
          const rej = keyReject(K, showKind);
          if (rej !== null) {
            const msg = rej.motif === 'no-eq'
              ? `clé de ${sk.name} inadmissible — ${rej.what} n'a pas d'égalité décidable`
              : rej.motif === 'no-order'
                ? `clé de ${sk.name} inadmissible — ${rej.what} n'a pas d'ordre canonique SSOT (compute §3.5) ; un variant s'admet NULLAIRE (ordre = index de constructeur), sinon passer par un discriminant num`
                : rej.motif === 'hidden'
                  ? `clé de ${sk.name} inadmissible — ${rej.what} est à représentation CACHÉE (jamais comparée, utiliser l'API)`
                  : `clé de ${sk.name} inadmissible — ${rej.what} n'a pas de représentation en cellules`;
            return this.err('ErrArg', sk, msg).kind;
          }
          this.trackLen(n);
          return isMap ? { k: 'map', key: K, val: V as Kind, n } : { k: 'set', key: K, n };
        }
        // ── S3 flux-collections : kind container Tree(κ, N) — miroir exact du bloc Map/Set
        //    (N const 0 < N ≤ nMax, trackLen ; garde de précédence user-decl R2 F6). PAS de
        //    gate d'admissibilité sur κ : l'élément est une VALEUR (pas une clé) — sa
        //    représentation (string/clock/…) reste une limite de TRANCHE aux ops du
        //    lowering, exactement la doctrine des VALEURS de Map (unsup propre, jamais un
        //    ErrArg de décl). ──
        if (sk.name === 'Tree'
          && !this.types.aliases.has(sk.name) && !this.types.records.has(sk.name) && !this.types.variants.has(sk.name)) {
          if (!sk.args || sk.args.length !== 2) {
            return this.err('ErrTotal', sk, 'Tree(κ, N) attend 2 arguments — kind d’élément puis capacité const').kind;
          }
          const E = sk.args[0].tag === 'kind' ? this.resolveKind(sk.args[0].kind, subst, stack, sk) : TOP;
          const nArg = sk.args[1];
          const nv3 = this.constLenArg(nArg, `capacité de ${sk.name}`, sk, subst); // T3
          if (nv3 === null) return TOP;
          const n = nv3;
          if (!Number.isInteger(n) || n <= 0 || n > this.nMax) {
            return this.err('ErrTotal', sk, `capacité de Tree : entier CONST 0 < N ≤ ${this.nMax} exigé (§3.2.4c)`).kind;
          }
          this.trackLen(n);
          return { k: 'tree', el: E, n };
        }
        // ── S4 flux-collections : kind container Deque(κ, N) — miroir exact du bloc Tree
        //    (élément = VALEUR, pas de gate d'admissibilité — tranche aux ops du lowering). ──
        if (sk.name === 'Deque'
          && !this.types.aliases.has(sk.name) && !this.types.records.has(sk.name) && !this.types.variants.has(sk.name)) {
          if (!sk.args || sk.args.length !== 2) {
            return this.err('ErrTotal', sk, 'Deque(κ, N) attend 2 arguments — kind d’élément puis capacité const').kind;
          }
          const E = sk.args[0].tag === 'kind' ? this.resolveKind(sk.args[0].kind, subst, stack, sk) : TOP;
          const nArg = sk.args[1];
          const nv3 = this.constLenArg(nArg, `capacité de ${sk.name}`, sk, subst); // T3
          if (nv3 === null) return TOP;
          const n = nv3;
          if (!Number.isInteger(n) || n <= 0 || n > this.nMax) {
            return this.err('ErrTotal', sk, `capacité de Deque : entier CONST 0 < N ≤ ${this.nMax} exigé (§3.2.4c)`).kind;
          }
          this.trackLen(n);
          return { k: 'deque', el: E, n };
        }
        // R23-Z6 : le DOMAINE des args de `decimal(…)` est validé ICI (miroir du bloc vec
        // ci-dessus et de la borne « 0 ≤ s ≤ 38 » appliquée par TOUS les autres sites du
        // système — parseDec, mulDec, decFold.badScale, dag) : `decimal(99)`/`decimal(2.5)`
        // fabriquaient un kind hors-domaine qui circulait sans diagnostic. Syntaxe (miroir
        // namedKind, ordre NUMERIC) : decimal(s) | decimal(p, s).
        if (sk.name === 'decimal' && sk.args && sk.args.length > 0) {
          const nums = sk.args.every((a) => a.tag === 'num') ? sk.args.map((a) => (a.tag === 'num' ? a.value : 0)) : null;
          if (nums === null || nums.length > 2 || !nums.every((v) => Number.isInteger(v) && v >= 0 && v <= 38)) {
            return this.err('ErrTotal', sk, 'decimal : scale (et precision) entiers 0 ≤ x ≤ 38 CONST exigés — decimal(s) ou decimal(p, s)').kind;
          }
        }
        const numArgs = sk.args?.every((a) => a.tag === 'num') ? sk.args.map((a) => (a.tag === 'num' ? a.value : 0)) : null;
        const base = namedKind(sk.name, numArgs);
        if (base) return base;
        // named user types
        if (stack.includes(sk.name) && (this.types.records.has(sk.name) || this.types.variants.has(sk.name))) {
          return this.err('ErrTotalType', sk, `cycle de références de type via « ${sk.name} » — un record/variant ne peut pas se contenir (hauteur de type finie)`).kind;
        }
        const alias = this.types.aliases.get(sk.name);
        if (alias) {
          if (stack.includes(sk.name)) {
            return this.err('ErrTotalType', sk, `alias de type cyclique « ${sk.name} »`).kind;
          }
          const inner = new Map<string, Kind>();
          alias.params.forEach((p, i) => {
            const arg = sk.args?.[i];
            inner.set(p, arg ? (arg.tag === 'kind' ? this.resolveKind(arg.kind, subst, [...stack, sk.name], sk) : LIT) : TOP);
          });
          return this.resolveKind(alias.rhs, inner, [...stack, sk.name], at);
        }
        const rk = this.types.records.get(sk.name);
        if (rk !== undefined) {
          return this.expandNamed(sk.name, 'record', stack, sk);
        }
        const vk = this.types.variants.get(sk.name);
        if (vk !== undefined) return vk; // variants are nominal: reference by value is safe post-resolution
        return this.err('ErrUnbound', sk, `kind ou type inconnu « ${sk.name} »`).kind;
      }
    }
  }

  private readonly recordDecls = new Map<string, Stmt>();
  private expandNamed(name: string, _sort: 'record', stack: string[], at: { from: number; to: number }): Kind {
    const resolved = this.types.records.get(name);
    if (resolved && resolved.k !== 'top') return resolved;
    // record still resolving: find its decl fields via the stored placeholder path
    const decl = this.recordDeclByName(name);
    if (!decl) return TOP;
    return this.resolveKind({ tag: 'record', fields: decl.fields, from: at.from, to: at.to }, new Map(), [...stack, name], at);
  }
  private prog: Program | null = null;
  private recordDeclByName(name: string): Extract<Stmt, { kind: 'RecordDecl' }> | null {
    for (const s of this.prog?.stmts ?? []) {
      if (s.kind === 'RecordDecl' && s.name === name) return s;
    }
    return null;
  }

  /** T6b : les tables de variants exposées au LOWERING (source unique — zéro re-parse). */
  private ctorTables(): Pick<InferResult, 'ctors' | 'variantSlots'> {
    const ctors = new Map<string, { variant: string; index: number; arity: number; payload: readonly Kind[] }>();
    const variantSlots = new Map<string, number>();
    for (const [key, c] of this.ctors) {
      ctors.set(key, { variant: c.variant, index: c.index, arity: c.payload.length, payload: c.payload });
      variantSlots.set(c.variant, Math.max(variantSlots.get(c.variant) ?? 0, c.payload.length));
    }
    return { ctors, variantSlots };
  }

  /** Parcours ITÉRATIF UNIQUE de l'AST abaissé : {nœuds, profondeur} + le CRIBLE DE TEXTE.
   * Remplace le comptage JSON.stringify (lui-même récursif — RangeError possible sur l'AST qu'il
   * devait juger) et fournit la profondeur pour la garde MAX_EXPR_DEPTH. Métrique lhs-flat : la
   * spine GAUCHE d'un Binary n'incrémente pas (l'axe rhs/enfant est celui qui coûte la pile) ;
   * tableaux et objets porteurs sans `kind` (ParenItem, fields…) sont transparents. L'AST est un
   * arbre par construction (chain() imbrique des objets frais) — pas de garde de cycle.
   *
   * ── LE CRIBLE (règle générale, GO owner 2026-07-25) ──────────────────────────────────────
   * Tout TEXTE AUTHORÉ d'un programme finit sur une surface d'affichage — label de
   * `mark`/`alert`/`assert`, override `title:`, metaArg et défaut d'`input()`, clé d'actif, jeton
   * d'horloge, fragment d'interpolation. Il doit donc refuser les CLASSES hostiles (contrôles C0/C1, bidi trojan-source,
   * surrogates isolés) — même prédicat que les strings de plan. La LONGUEUR, elle, reste propre à
   * chaque production (plan : MAX_PLAN_STR_LEN ; donnée de path `d:` : bien plus) : les confondre
   * rejetait un path parfaitement légal.
   *
   * ⚠ CE QU'IL NE COUVRE PAS : le crible ne voit que l'AST. La tranche de SOURCE BRUTE que le
   * survol de paramètre recopie (`params-overlay.ts`, `a.source.slice(...)`) peut donc contenir
   * du texte de COMMENTAIRE non criblé. Puits en propriété DOM (`.title`/`textContent`) ⇒ pas
   * d'injection, mais le spoofing bidi y reste possible : consigné, hors périmètre de ce volet.
   *
   * Le crible teste TOUTE valeur `string` rencontrée, jamais une liste de productions : indexer
   * sur `kind === 'String'` ratait le texte porté par des champs NUS (`ClockOperand.value`,
   * `InterpStr.frags[]`) — c'est-à-dire précisément le trou qu'une garde « à la racine » est
   * censée fermer. (`DefStmt.doc` est du même genre de champ nu, mais il est EXEMPTÉ plus bas
   * pour une raison distincte — un commentaire n'est pas du contenu d'affichage : voir le
   * `continue` de l'exemption et le mutant `LBL-doc-screened`.) Les chaînes NON authorées qu'il croise au passage (`kind`, `op`,
   * `name`, `raw`, `tag`) sont contraintes par le lexer à des jeux sûrs : elles ne peuvent pas
   * déclencher. La couverture est donc par CONSTRUCTION, pas par énumération.
   *
   * Pourquoi REJETER plutôt qu'échapper en aval : un assainisseur d'affichage doit BORNER, et
   * borner un label le tronque en silence sur une entrée légale. Le rejet arrive là où l'auteur
   * peut corriger. Coût de migration MESURÉ (balayage de l'arbre suivi, `git ls-files`) :
   * aucun texte hostile hors fixtures adversariales, et AUCUN dans une source Flux (.flux) —
   * la règle ne rejette aucun programme existant.
   *
   * ⚠ COÛT ASSUMÉ : un C0 autre qu'un BLANC (U+0001, DEL…) est désormais refusé dans un littéral
   * qui compilait avant. Assumé : ces points de code sont INVISIBLES, donc de la même famille que
   * le bidi. Les TROIS blancs — TAB, LF, CR — sont exclus de la classe (`authoredCharViolation`) :
   * ce sont des blancs légitimes, exactement ceux que `parsePathData` saute, et les refuser
   * n'aurait servi que la canonicité du PLAN, une préoccupation distincte de l'affichage. Les
   * trois sont ATTEIGNABLES (le LF par continuation de ligne) — voir canvas.ts, aucune des trois
   * jambes n'est décorative.
   * (Un commentaire `///` est exempté pour une raison DISTINCTE : ce n'est pas du CONTENU, et le
   * cribler rendrait `///` plus strict qu'un `//`, qui n'entre pas dans l'AST.)
   * ⚠ FRONTIÈRE DE LA CLASSE, à connaître : les INVISIBLES non-bidi passent — ZWSP (U+200B), BOM
   * (U+FEFF), soft-hyphen (U+00AD), ZWJ (U+200D), VS16 — mesuré, des deux côtés du prédicat.
   * C'est DÉLIBÉRÉ et hérité de la politique du plan : ZWJ est nécessaire (un emoji famille en
   * est fait, épinglé en suite), et distinguer « bon Cf » de « mauvais Cf » forkerait la classe,
   * donc rouvrirait la dérive. Ils ne réordonnent pas le texte — le trojan-source, si.
   * ⚠ i18n : rejette les TROIS marques de direction — LRM/RLM (U+200E/U+200F) et ALM (U+061C,
   * l'équivalent en écriture arabe) — légitimes en texte mixte. Si l'i18n RTL devient un objectif,
   * la sortie est d'échapper AUX PUITS et de re-légaliser ces TROIS points de code ICI — jamais de
   * relâcher le prédicat par site. */
  private astScan(prog: Program): { nodes: number; depth: number; badStr: Array<{ from: number; to: number; why: string }> } {
    let nodes = 0, depth = 0;
    const badStr: Array<{ from: number; to: number; why: string }> = [];
    // pas de dédup ICI : `dedupDiagnostics` la fait AU RETOUR sur une clé strictement plus fine
    // (severity|code|from|to|message), et la politique de cette classe l'exige à cet endroit-là
    // (l'idiome save/restore de foldAccFixpoint perdrait les diagnostics restaurés).
    const note = (sp: { from: number; to: number }, txt: string): void => {
      const why = authoredCharViolation(txt);
      if (why !== null) badStr.push({ from: sp.from, to: sp.to, why });
    };
    const stack: Array<[unknown, number, { from: number; to: number }]> = [[prog, 1, prog]];
    while (stack.length) {
      const [v, pending, span] = stack.pop()!;
      if (typeof v === 'string') { note(span, v); continue; } // élément de tableau (InterpStr.frags)
      if (typeof v !== 'object' || v === null) continue;
      if (Array.isArray(v)) {
        for (const el of v) stack.push([el, pending, span]);
        continue;
      }
      const o = v as Record<string, unknown>;
      const isNode = typeof o.kind === 'string';
      if (isNode) {
        nodes++;
        if (pending > depth) depth = pending;
      }
      // le span le PLUS PROCHE qui en porte un : les champs nus (ClockOperand) n'en ont pas.
      // On ADOPTE le nœud lui-même — `note` n'en lit que from/to — plutôt que d'allouer un objet
      // par nœud visité : ce parcours tourne à chaque frappe de l'éditeur (bar « 0 alloc »).
      const sp = typeof o.from === 'number' && typeof o.to === 'number' ? (o as unknown as { from: number; to: number }) : span;
      const lhsFlat = isNode && o.kind === 'Binary';
      for (const k in o) {
        const c = o[k];
        // Le texte d'un `///`. EXEMPTÉ pour UNE raison : un `//` ordinaire n'entre pas dans l'AST,
        // donc le cribler rendrait `///` plus strict que `//` sur les mêmes octets. Un commentaire
        // n'est pas du contenu d'affichage (vérifié : `Def.doc` n'a aucun lecteur).
        // ⚠ ce n'est PAS une histoire de tabulation : les blancs passent déjà (authoredCharViolation).
        // Borné au seul porteur réel et aux CHAÎNES — un `doc` ailleurs, ou porteur d'objet, doit
        // rester criblé ET compté par nodes/depth (garde anti-DoS).
        if (k === 'doc' && o.kind === 'Def' && typeof c === 'string') continue;
        if (typeof c === 'string') note(sp, c);
        else if (typeof c === 'object' && c !== null) stack.push([c, !isNode ? pending : lhsFlat && k === 'lhs' ? pending : pending + 1, sp]);
      }
    }
    badStr.sort((a2, b2) => a2.from - b2.from || a2.to - b2.to); // ordre SOURCE — le parcours est en pile, les messages doivent être stables
    return { nodes, depth, badStr };
  }

  run(prog: Program): InferResult {
    this.prog = prog;
    if (prog.lowerOverflow) {
      this.err('ErrTotal', prog, 'imbrication d’expressions pathologique — le script dépasse la profondeur d’abaissement');
      return { diagnostics: this.dedupDiagnostics(), summary: this.summary, nodes: this.nodeAnn, maxLen: this.maxLen, measFolds: this.measResult.folds, measKeyOf: this.measResult.keyOf, ...this.ctorTables() };
    }
    const { nodes, depth, badStr } = this.astScan(prog);
    if (depth > MAX_EXPR_DEPTH) {
      // Garde de profondeur DÉTERMINISTE : sans elle, la frontière propre/ErrTotal était le
      // débordement de pile V8 attrapé — dépendant du tiering JIT (frames interprétées 3-5×
      // plus grosses), donc de la charge/du réchauffage : le MÊME source acceptait à chaud et
      // rejetait à froid, en violation du contrat de déterminisme (:7375).
      this.err('ErrTotal', prog, `expression imbriquée à ${depth} niveaux (plafond ${MAX_EXPR_DEPTH}, §3.2.7) — factorise en étapes avec \`let\``);
      return { diagnostics: this.dedupDiagnostics(), summary: this.summary, nodes: this.nodeAnn, maxLen: this.maxLen, measFolds: this.measResult.folds, measKeyOf: this.measResult.keyOf, ...this.ctorTables() };
    }
    if (nodes > MAX_NODES * 64) {
      // Q4 (owner 2026-07-02) : le budget maxNodes=1024 se juge au GRAPHE (DAG post-CSE/DCE,
      // seule autorité) — cette garde AST est un pur anti-DoS du vérificateur (×64)
      this.err('ErrTotal', prog, `source dégénéré (${nodes} nœuds d'AST) — le vérificateur refuse avant le budget de graphe (§3.2.7)`);
      return { diagnostics: this.dedupDiagnostics(), summary: this.summary, nodes: this.nodeAnn, maxLen: this.maxLen, measFolds: this.measResult.folds, measKeyOf: this.measResult.keyOf, ...this.ctorTables() };
    }
    // les diagnostics du crible passent APRÈS les gardes anti-DoS : un source dégénéré sort alors
    // sur un SEUL ErrTotal au lieu de N erreurs de chaîne à chaque frappe. ⚠ seule l'ÉMISSION est
    // différée — le parcours, les appels au prédicat ET l'accumulation de `badStr` (une entrée par
    // chaîne fautive, jusqu'au plafond de nœuds) sont déjà payés dans astScan : ce report économise
    // les N diagnostics, pas le scan.
    for (const b2 of badStr) this.err('ErrArg', b2, `chaîne : ${b2.why}`);
    this.program(prog);
    return { diagnostics: this.dedupDiagnostics(), summary: this.summary, nodes: this.nodeAnn, maxLen: this.maxLen, measFolds: this.measResult.folds, measKeyOf: this.measResult.keyOf, ...this.ctorTables() };
  }

  // ── statements ─────────────────────────────────────────────────────────────

  private stmt(s: Stmt, env: Env): void {
    // P3-T1 — POLITIQUE DE CONTENEUR CANVAS (§3.2.5) : sous un contexte de présentation
    // (action d'`on`, corps de group/repeat, bloc de spawn), un SINK d'ANALYSE est un trou de
    // pare-feu INVERSE — la sortie d'analyse (alerte, plot, assert…) dépendrait d'un événement
    // de présentation non-déterministe (hover/click/frame), donc repeindrait. Les DÉCLARATIONS
    // (def/type/repr/tool/app/import) n'ont pas non plus de sens dans un bloc : hors-place.
    // Les BINDS locaux restent légaux (liaison de travail d'une action/scène).
    // [R38] LE DUAL, sur l'autre versant de la même loi : dans le corps d'un hook d'ANALYSE
    // (fonction pure), les statements de PRÉSENTATION et les SINKS d'analyse sont hors-place —
    // et surtout AVALÉS EN SILENCE : le dag ne route JAMAIS les hooks de repr/tool, donc un
    // `assert close > 0.0` dans `transform: { … }` était typé, compté au summary, et jamais
    // abaissé — 35/35 formes servies avec ZÉRO diagnostic (un invariant qui devait tenir à
    // chaque barre disparaissait sans un mot ; la moitié VALEUR de la leçon 24). Le belt
    // canvasDepth d'à côté mordait sous `render:` et manquait là où la loi §3.2.5 vit.
    // [R39] la ceinture porte sur le CONTEXTE SEUL — le `&& canvasDepth === 0` de [R38]
    // disait une AUTRE loi que le SSOT presentationAllowed() : toute RE-ENTRÉE canvas dans
    // le hook (une scene {…} en position d'expression, un élément UI à tête liée) rallumait
    // canvasDepth et la garde cessait de mordre — 56/63 primitives servies avec ZÉRO
    // diagnostic, scenePlan null (11e « défaut dans le fix »). Et les DÉCLARATIONS entrent
    // au belt (le miroir du bras canvas d'à côté) : une def imbriquée n'est JAMAIS
    // enregistrée (le compilateur comptait au summary une def qui n'existe pas, la porte
    // D14 était contournée) et une repr imbriquée voyait son render: sur-rejeté — refusée
    // NET ici, on ne descend plus dedans.
    if (this.inAnalysisHook && !ANALYSIS_HOOK_PURE_KINDS.has(s.kind)) {
      // [R40] LISTE BLANCHE, pas énumération de refus : trois vagues ont ajouté des kinds à
      // ce bras (R38 prims+sinks · R39 déclarations+présentation · R40 conteneurs — 28/49
      // formes encore muettes au round précédent, comptées au summary et jamais routées).
      // La garde est désormais TOTALE PAR CONSTRUCTION : ce qui est PUR dans un hook est
      // NOMMÉ (une liaison de travail, un statement déjà en erreur) ; tout le reste est
      // hors-place, y compris un kind AJOUTÉ DEMAIN à l'union — il hérite du refus d'office
      // (leçon 29 : dériver des TAGS de l'union source, jamais énumérer à la main).
      const famille = SINK_KINDS.has(s.kind)
        ? `un sink d'ANALYSE (${s.kind.toLowerCase()})`
        : DECL_KINDS.has(s.kind)
          ? `une déclaration (${s.kind.toLowerCase()})`
          : s.kind === 'Prim'
            ? `une primitive CANVAS (${s.prim})`
            : `un statement de PRÉSENTATION (${s.kind.toLowerCase()})`;
      this.err(DECL_KINDS.has(s.kind) ? 'ErrArg' : 'ErrFirewall', s,
        `${famille} ne peut pas vivre dans un hook d'ANALYSE — un hook est une fonction PURE que rien n'abaisse : ce serait perdu en silence (§3.2.5) ; le poser sous render: ou au niveau du script`);
      return;
    }
    if (this.canvasDepth > 0) {
      switch (s.kind) {
        case 'Plot': case 'Mark': case 'Fill': case 'ColorBars': case 'Alert': case 'Assert':
          this.err('ErrFirewall', s, `un sink d'ANALYSE (${s.kind.toLowerCase()}) ne peut pas vivre dans un bloc de PRÉSENTATION — sa sortie dépendrait d'un événement/frame non-replayable (§3.2.5) ; le poser au niveau du script`);
          return;
        case 'Def': case 'TypeDecl': case 'VariantDecl': case 'RecordDecl':
        case 'Repr': case 'Tool': case 'App': case 'Import':
          this.err('ErrArg', s, `déclaration hors-place dans un bloc CANVAS — les déclarations vivent au niveau du script`);
          return;
        default: break;
      }
    }
    switch (s.kind) {
      case 'Bind': {
        const v = this.synthFnCapable(s.value, env); // P1-a fns : RHS fn-capable (réf-de-def nue liable, §2.1)
        // P1-a fns : `pub` sur une liaison-FONCTION = hors palier 1 (la surface d'export des
        // packages est une surface de DONNÉES typées — consigné, additive au besoin).
        // R1 F-6 : le nom reste LIÉ (au refus, empoisonné) — sinon chaque usage cascadait
        // un « fonction inconnue » par-dessus le refus (l'anti-cascade promet 1 diagnostic).
        if (carriesFn(v) && (s.vis === 'pub' || s.vis === 'package')) {
          const p = this.err('ErrArg', s, v.fnFields !== undefined ? configRefusalMsg(v.fnFields, `« ${s.vis} »`) : `« ${s.vis} » sur une liaison-fonction : hors palier 1 (fns §8) — une valeur-fonction est une donnée de COMPILATION, pas une surface d'export ; exporter un def`);
          if (s.pat.tag === 'ident') env.bind(s.pat.name, p);
          return;
        }
        this.warnDenormAffine(v, s.value);
        if (s.pat.tag === 'ident') {
          env.bind(s.pat.name, v);
          this.topBinds.push({ name: s.pat.name, synth: v, at: s.value });
          this.summary.push(`${s.pat.name}: ${showKind(v.kind)}`);
        } else {
          this.destructure(s.pat.fields, v, s, env);
          this.summary.push(`{${s.pat.fields.join(', ')}}: ${showKind(v.kind)}`);
        }
        return;
      }
      case 'Def':
        this.summary.push(`def ${s.name}(${s.params.map((p) => p.name).join(', ')})`);
        return; // typed per call site ([CallPoly]-style, §3.2.3 [Def])
      case 'VariantDecl':
        this.summary.push(`variant ${s.name}`);
        return;
      case 'RecordDecl':
        this.summary.push(`record ${s.name}`);
        return;
      case 'TypeDecl':
        this.summary.push(`type ${s.name}`);
        return;
      case 'Plot': {
        const vals = s.exprs.map((e) => this.synthExpr(e, env));
        vals.forEach((v, i) => {
          if (v.poison || v.kind.k === 'bot') return; // na satisfies vacuously (na : ∀κ.κ)
          this.warnDenormAffine(v, s.exprs[i]);
          // P1-a fns (§7.2) : le refus NOMMÉ avec remède — jamais le générique « fn n'est pas traçable »
          if (v.fnFields !== undefined) {
            this.err('ErrPlot', s.exprs[i], configRefusalMsg(v.fnFields, 'plot'));
          } else if (v.kind.k === 'fn') {
            this.err('ErrPlot', s.exprs[i], `une valeur-FONCTION n'est pas traçable — l'appliquer d'abord : f(…) (fns §7.2)`);
          } else if (!presentable(v.kind)) {
            this.err('ErrPlot', s.exprs[i], `« ${showKind(v.kind)} » n’est pas traçable — plot attend une série scalaire/record/vec traçable`);
          }
        });
        if (s.style) { this.presentOverrides(s.style); this.colorChannel(s.style, env); }
        this.summary.push(`plot: ${vals.map((v) => showKind(v.kind)).join(', ')}`);
        return;
      }
      case 'Mark': {
        this.checkAgainst(s.cond, env, [SIGNAL, DIR], 'ErrArg', 'mark attend un signal ou un dir');
        if (s.label) this.checkAgainst(s.label, env, [STRING], 'ErrArg', 'le label de mark est un string');
        if (s.style) { this.presentOverrides(s.style); this.colorChannel(s.style, env); }
        this.summary.push('mark');
        return;
      }
      case 'Fill': {
        const a = this.synthExpr(s.lo, env);
        const b = this.synthExpr(s.hi, env);
        if (!a.poison && !b.poison && a.kind.k !== 'bot' && b.kind.k !== 'bot') {
          const j = join(a.kind, b.kind);
          // R105-Z2 : `fill lo..hi` est une BANDE ORDONNÉE (min/max entre deux lignes) — le MÊME
          // axe ordonné exige l'IDENTITÉ D'ACTIF, comme cmpOrd/min/max (R89/R98). `join` ÉLARGIT
          // l'actif (assetJoin → price[BTC,⊤quote], jamais quantity/top ; « safety lives in ±, not
          // ⊔ » kinds.ts:124) ⇒ il gate la dimension/kind/point-delta mais LAISSAIT FUIR le cross-
          // devise (`fill BTC-USD..BTC-EUR` rendait une bande inter-devises silencieuse, lowerée en
          // dag). Miroir de la jambe actif de cmpOrd (isAssetMismatch) — le membre SINK de la
          // famille ordonnée que les rounds scalaires R89-R99 n'avaient pas couvert.
          const assetMm = this.isAssetMismatch(a.kind, b.kind);
          if (!fillOperand(a.kind) || !fillOperand(b.kind) || j.k === 'quantity' || j.k === 'top' || assetMm) {
            this.err('ErrDim', s, assetMm
              ? `fill ${showKind(a.kind)}..${showKind(b.kind)} — la bande exige le MÊME axe ordonné : dimension égale mais ACTIFS/DEVISES distincts (comme > / min) — combiner via un ratio (lo/hi) ou convertir la devise via × fx (si seules les DEVISES diffèrent)`
              : `fill ${showKind(a.kind)}..${showKind(b.kind)} — remplir exige deux valeurs du MÊME axe ordonné (fill price..osc est un non-sens dimensionnel)`);
          }
        }
        if (s.style) { this.presentOverrides(s.style); this.colorChannel(s.style, env); }
        this.summary.push('fill');
        return;
      }
      case 'ColorBars':
        this.checkAgainst(s.cond, env, [SIGNAL, DIR, COLOR], 'ErrArg', 'color bars: attend signal, dir ou color');
        this.summary.push('color bars');
        return;
      case 'Alert':
      case 'Assert': {
        const cnd = this.checkAgainst(s.cond, env, [SIGNAL], 'ErrArg', `${s.kind === 'Alert' ? 'alert' : 'assert'} attend un signal`);
        // #8 pare-feu (T7-item8 §3c-5) : les sinks d'ANALYSE ne lisent JAMAIS une condition
        // « en formation » — elle déclencherait/retesterait à chaque frame (repaint). `s.at`
        // d'assert : indice de barre, pas concerné. (poison : déjà diagnostiqué, anti-cascade.)
        if (cnd.live && !cnd.poison) {
          this.err('ErrFirewall', s.cond, `une condition d'${s.kind === 'Alert' ? 'alert' : 'assert'} live() (en formation) déclencherait/retesterait à chaque frame (repaint) — l'analyse lit l'unité CLÔTURÉE (§3.2.5)`);
        }
        if (s.label) this.checkAgainst(s.label, env, [STRING], 'ErrArg', 'le message est un string');
        if (s.kind === 'Assert' && s.at) {
          // T4 (revue F1) : `at` est un INDICE DE BARRE (barindex | ordinal num) — un `at`
          // dimensionné (prix…) fabriquerait un `bar.i == price` que la surface interdit
          // ([ErrDim]) et produirait des échecs fantômes data-dépendants.
          this.checkAgainst(s.at, env, [BARINDEX, NUM], 'ErrArg', 'assert … at attend un indice de barre (barindex/num)');
        }
        this.summary.push(s.kind.toLowerCase());
        return;
      }
      case 'On': {
        // ── P3-T1 : événements → actions (§5 axe 3). L'événement : signal (bord), cadence
        //    every(durée | span | N barres const), ou événement hôte (hover/click/… —
        //    grammaire-fixé). L'action : statements CANVAS seulement (garde d'entrée stmt()). ──
        if (s.event.tag === 'cond') this.checkAgainst(s.event.cond, env, [SIGNAL], 'ErrArg', 'on <cond> attend un signal');
        if (s.event.tag === 'every') {
          const operand = s.event.operand;
          const op = this.canvas(() => this.synthExpr(operand, env));
          if (!op.poison && op.kind.k !== 'bot') {
            // un LIT se juge d'abord (règle N-barres const ≥ 1) — sinon lit≤duration coercerait
            // silencieusement every(0)/every(-3) en « durée » (fuite attrapée par la matrice T1)
            if (op.kind.k === 'lit') {
              // T4 (item 14) : un LIT DÉCIMAL (« every(1.5d) ») reçoit le hint ciblé C12 —
              // l'utilisateur voulait presque sûrement un JOUR (le d des strings @clock).
              if (isDecKind(op.kind)) {
                this.err('ErrArg', operand, `every(…) attend une durée — 1d est un décimal (C12) ; jour machine = 24h ; calendaire = days(1)`);
              } else if (op.cv === undefined || !Number.isInteger(op.cv) || op.cv < 1) {
                this.err('ErrArg', operand, `every(n) : n barres CONST (entier ≥ 1) — reçu ${op.cv ?? showKind(op.kind)}`);
              }
            } else if (leq(op.kind, DURATION) !== 'safe' && leq(op.kind, BARSPAN) !== 'safe') {
              // T4 (item 14) : hint ciblé Dec-où-durée (1d = décimal, C12 gelé)
              this.err('ErrArg', operand, isDecKind(op.kind)
                ? `every(…) attend une durée — 1d est un décimal (C12) ; jour machine = 24h ; calendaire = days(1)`
                : `every(…) attend une durée (2s), un span (10 bars) ou un nombre CONST de barres ≥ 1 — reçu ${showKind(op.kind)}`);
            } else if (operand.kind === 'Dur' || operand.kind === 'Span') {
              // purge A-F2 r3 + A-F1 r5 : la VALEUR d'un littéral durée/span se juge ici
              // (source unique canvas.ts litDurMs/litSpanBars — la MÊME lecture que le
              // lowering). Une durée (continue) exige q > 0 ; un SPAN de cadence exige un
              // ENTIER ≥ 1 — le VRAI miroir du « entier ≥ 1 » des nombres nus (every(2.5)
              // et every(2.5 bars) se rejettent pareil). Ceinture « illisible » : atteinte
              // par les littéraux en dépassement f64 (1e309ms — purge B-F1 r5, finitude
              // jugée sur le PRODUIT).
              const q = operand.kind === 'Dur' ? litDurMs(operand.raw) : litSpanBars(operand.raw);
              if (q === null) {
                this.err('ErrArg', operand, `every(…) : littéral de durée/span illisible — ${operand.raw}`);
              } else if (operand.kind === 'Span' ? (!Number.isInteger(q) || q < 1) : (q <= 0)) {
                this.err('ErrArg', operand, operand.kind === 'Span'
                  ? `every(n bars) : n barres ENTIER ≥ 1 — reçu ${operand.raw}`
                  : `every(…) : cadence STRICTEMENT positive exigée — reçu ${operand.raw}`);
              }
            }
          }
        }
        this.canvas(() => this.actionItems(s.action, env));
        this.summary.push('on');
        return;
      }
      case 'Group':
        // group{} : props de transform/blend/clip (GROUP_PROPS) + enfants statements CANVAS
        if (s.body) this.canvas(() => this.containerBlock(s.body!, GROUP_PROPS, 'group', new Env(env)));
        this.summary.push('group');
        return;
      case 'Repeat': {
        const n = this.synthExpr(s.count, env);
        // #8 PURGE-2 (census binds) : le COMPTE est une position CONST qui DÉROULE des sinks
        // d'ANALYSE poly-plan — live PRÉSERVE cv, donc `repeat live(2)` passait la gate const
        // (la classe capValue/delay-index exactement). Miroir du slot 'cap'.
        { const g = this.liveGate('repeat', n, s.count); if (g !== null) return; }
        // §4.2 display (resserrement additif au statut de vec/window) : compte CONST-foldé —
        // le budget d'instances se calcule au compile ; les CAPS sont vérifiés par l'AGRÉGAT
        // sceneBudget (une seule source, produits imbriqués compris — anti-cascade).
        // T2/A4-INFO-2 : kind-aware comme every() — un Pct/Span à cv entier (300%, 3 bars)
        // n'est PAS un compte d'instances ; seul un nombre nu (lit/num) compte.
        if (!n.poison && n.kind.k !== 'bot') {
          if (n.kind.k !== 'lit' && (n.kind.k !== 'num' || n.kind.meas)) { // A14-R10 : meas ≠ nombre NU
            this.err('ErrSceneBudget', s.count, `repeat n : n est un COMPTE (nombre nu CONST, entier ≥ 0) — reçu ${showKind(n.kind)}`);
          } else if (n.cv === undefined || !Number.isInteger(n.cv) || n.cv < 0) {
            this.err('ErrSceneBudget', s.count, `repeat n : n doit être CONST-foldé (entier ≥ 0) — le budget d'instances se calcule au compile (§7.3 display) ; reçu ${showKind(n.kind)}`);
          }
        }
        const inner = new Env(env);
        inner.bind(s.binder, synth(NUM, { cvMax: n.cvMax ?? n.cv }));
        // repeat est une COMPRÉHENSION de statements POLY-PLAN (le ruban 8-EMA de §15 :
        // `repeat 8 as i { plot ema(close, 8·(i+1)) }` — T2 la dé-roule en n sinks d'ANALYSE) :
        // le corps ne force PAS le contexte canvas — chaque enfant garde son plan (une
        // primitive s'enveloppe elle-même ; un plot y reste un sink d'analyse paramétré par i).
        if (s.body) {
          // V2-r2 (T7F, HIGH A-r3 : la capacité était INATTEIGNABLE — l'infer passait
          // un schéma null ⇒ ErrArg « repeat ne porte pas de props » sur TOUT, et le
          // driver prod gate sur les diags AVANT le lowering) : les PROPS du TRIO
          // {opacity, rotate, scale} s'infèrent en contexte CANVAS avec le schéma
          // REPEAT_PROPS (parité group — gens cosmétiques légaux, message actionnable
          // « props légales : opacity rotate scale ») ; les STATEMENTS gardent le
          // poly-plan (chaque enfant son plan — le commentaire ci-dessus reste vrai).
          this.canvas(() => this.containerBlock(s.body!.filter((it) => it.tag === 'prop'), REPEAT_PROPS, 'repeat', inner, false));
          this.containerBlock(s.body!.filter((it) => it.tag === 'stmt'), null, 'repeat', inner);
        }
        this.summary.push('repeat');
        return;
      }
      case 'For': {
        const coll = this.synthExpr(s.coll, env);
        const inner = new Env(env);
        // branche CANVAS (enfant primitive) : collection BORNÉE exigée (§7.3 display — le
        // cardinal const fait le budget) ; branche VUE (element/expr, plan APP post-v1) : permissive
        // S2 : la forme à accolades porte PLUSIEURS enfants — UN SEUL enfant canvas suffit à
        // exiger la borne (même prédicat que le budget de scène, isCanvasChild)
        const canvasChild = s.children.some(isCanvasChild);
        let elFault = false;
        if (canvasChild && !coll.poison && coll.kind.k !== 'bot' && coll.kind.k !== 'vec') {
          this.err('ErrSceneBudget', s.coll, `for … in <coll> (flèche ou accolades) : collection BORNÉE requise pour un enfant canvas (vec/window, cardinal const §7.3 display) — reçu ${showKind(coll.kind)}`);
          elFault = true; // anti-cascade : le binder est poisonné, l'enfant ne re-signale pas
        }
        inner.bind(s.binder, synth(coll.kind.k === 'vec' ? coll.kind.el : TOP, elFault ? { poison: true } : {}));
        for (const c of s.children) this.uiChild(c, inner);
        this.summary.push('for');
        return;
      }
      case 'UiElement': {
        // [R38] M5 — la moitié SILENCIEUSE de la fourche de tête : mesuré, `assert = 3.0` puis
        // `assert { close, open }` compilait VERT (zéro diagnostic, driver ok=true) et l'assert
        // n'existait plus nulle part. Le refus est NOMMÉ tant que la grammaire n'est pas
        // re-scellée ; la forme condition (`assert { close < open }`) reste AssertStmt et ne
        // passe jamais ici.
        if (s.head.kind === 'Ident' && SINK_HEAD_KEYWORDS.has(s.head.name)) {
          this.err('ErrArg', s.head, `« ${s.head.name} { … } » se lit ÉLÉMENT UI, pas comme le sink ${s.head.name} — le sink disparaîtrait en silence (la fourche de tête sur « { », §4.1.2) ; écrire la condition en clair (${s.head.name} <expr> …) ou renommer l'élément`);
          return;
        }
        this.canvas(() => {
          this.synthExpr(s.head, env);
          for (const c of s.children) this.uiChild(c, new Env(env));
        });
        this.summary.push('ui');
        return;
      }
      case 'Prim':
        this.primStmt(s, env);
        return;
      case 'Spawn': {
        // §5 axe 3 : émetteur POOLÉ (plafond host-const, §7.3 — SPAWN_POOL_CAP entre au budget)
        if (s.mode.tag === 'burst') {
          const count = s.mode.count;
          const c = this.canvas(() => this.synthExpr(count, env));
          // T2/A4-INFO-2 : kind-aware comme every()/repeat — un Pct/Span à cv entier n'est
          // pas un compte d'émission.
          if (!c.poison && c.kind.k !== 'bot' && c.kind.k !== 'lit' && (c.kind.k !== 'num' || c.kind.meas)) { // A14-R10
            this.err('ErrSceneBudget', count, `burst(n) : n est un COMPTE (nombre nu CONST, entier ≥ 1) — reçu ${showKind(c.kind)}`);
          } else if (!c.poison && c.kind.k !== 'bot' && (c.cv === undefined || !Number.isInteger(c.cv) || c.cv < 1)) {
            this.err('ErrSceneBudget', count, `burst(n) : n doit être CONST-foldé (entier ≥ 1) — le pool se plafonne au compile (§7.3 display) ; reçu ${showKind(c.kind)}`);
          } else if (c.cv !== undefined && c.cv > SPAWN_POOL_CAP) {
            this.err('ErrSceneBudget', count, `burst(${c.cv}) > plafond de pool (${SPAWN_POOL_CAP})`);
          }
        }
        if (s.mode.tag === 'rate') {
          // taux DATA-DÉPENDANT admis (météo §15 : rate(norm(volume)·40/s)) — CLAMPÉ au pool au run
          const rate = s.mode.rate;
          const r = this.canvas(() => this.synthExpr(rate, env));
          if (!r.poison && r.kind.k !== 'bot' && !isStyleScalar(r.kind) && !isRateDim(r.kind)) {
            this.err('ErrArg', rate, `emit rate(…) attend un taux (scalaire sans dimension, ou N/s) — reçu ${showKind(r.kind)}`);
          }
        }
        this.stmt(s.prim, env);
        this.summary.pop();
        this.summary.push('spawn');
        return;
      }
      case 'Tween': {
        // §5 axe 3 : `tween prop a->b` — cible = prop de PRÉSENTATION self.* (v1)
        this.checkSelfPath(s.path, s, 'tween');
        this.canvas(() => {
          for (const [v, at] of [[this.synthExpr(s.pair.from_, env), s.pair.from_], [this.synthExpr(s.pair.to_, env), s.pair.to_]] as const) {
            if (!v.poison && v.kind.k !== 'bot' && !isStyleScalar(v.kind)) {
              this.err('ErrArg', at, `tween self.* : bornes scalaires sans dimension — reçu ${showKind(v.kind)}`);
            }
          }
          if (s.over) this.checkDurSpan(s.over!, env, 'over');
        });
        this.summary.push('tween');
        return;
      }
      case 'Set': {
        this.checkSelfPath(s.path, s, 'set');
        this.canvas(() => {
          const v = this.synthExpr(s.value, env);
          if (!v.poison && v.kind.k !== 'bot' && !isStyleScalar(v.kind)) {
            this.err('ErrArg', s.value, `set self.* attend un scalaire sans dimension — reçu ${showKind(v.kind)}`);
          }
        });
        this.summary.push('set');
        return;
      }
      case 'Effect':
        // flash/bounce/pulse/shake : style = props d'effet SEULEMENT (EFFECT_PROPS)
        this.canvas(() => {
          if (s.target) this.synthExpr(s.target!, env);
          if (s.style) this.containerBlock(s.style!, EFFECT_PROPS, s.effect, new Env(env), false);
        });
        this.summary.push(s.effect);
        return;
      case 'Morph':
        this.canvas(() => {
          // Batch B item a (contreseing 2026-07-24) : `over` = durée/span — la route
          // synthétisait sans checkDurSpan (`over close` ACCEPTÉ, une série comme durée).
          // Miroir exact de la route Transition ; hints T4 (Dec/nombre-nu) hérités.
          if (s.over) this.checkDurSpan(s.over!, env, 'over');
          if (s.style) this.blockItems(s.style!, new Env(env));
        });
        this.summary.push('morph');
        return;
      case 'Focus':
        this.canvas(() => {
          for (const a of s.args) this.synthExpr(a.value, env);
        });
        this.summary.push('focus');
        return;
      case 'Replay':
        this.checkAgainst(s.fromCond, env, [SIGNAL], 'ErrArg', 'replay from attend un signal');
        this.checkDurSpan(s.over, env, 'over'); // Batch B item a : même trou, même miroir
        this.summary.push('replay');
        return;
      case 'Repr':
      case 'Tool': {
        const inner = new Env(env);
        for (const p of s.params) inner.bind(p.name, synth(p.default_ ? this.synthExpr(p.default_, env).kind : TOP));
        for (const h of s.hooks) {
          // [R34] sous canvas() : blockItems NU laissait un sink d'ANALYSE (assert/plot/alert)
          // TYPÉ mais jamais abaissé ni diagnostiqué dans un hook repr/tool — le DERNIER
          // conteneur de BlockItem muet (la moitié VALEUR de la leçon 24) ; le pare-feu
          // §3.2.5 nomme désormais les 8 formes illégitimes, les 7 légitimes inchangées.
          // [R35] la clé DÉCIDE, jamais la forme : seul `render:` est de la PRÉSENTATION —
          // le canvas() posé sur tag==='block' (R34) allumait canvasDepth dans transform:/
          // reduce:/barExtent:/… (l'ANALYSE : binning P&F, reducer) et ÉTEIGNAIT le pare-feu
          // §3.2.5 (rand()/now()/hover acceptés — 18/18 fuyaient, prouvé par bascule) tout en
          // faisant mentir le drapeau canvas des ErrUnbound (l'éditeur proposait self/hover
          // dans un hook de binning). 7e « défaut dans le fix ». M-R35-HOOKCANVAS-KEYBLIND.
          // [R37] … et la clé décide pour LES TROIS formes de HookVal, pas deux. La branche
          // `prim` restait aveugle à la clé : primStmt() ouvre canvas() LUI-MÊME, donc
          // `transform: circle { at: (rand(), 2.0) }` allumait canvasDepth et 96/96 noms
          // canvas traversaient les 6 clés d'ANALYSE (8 noms sans AUCUN diagnostic, jusqu'au
          // dag). Et `render:` en forme EXPR n'était jamais couvert par canvas() — sur-rejet
          // ErrFirewall 16/16 d'expressions de présentation légitimes. Sous render:, tout est
          // canvas ; sous une clé d'ANALYSE, une primitive CANVAS est refusée NET (le dual du
          // garde d'entrée de stmt() : un sink d'analyse sous canvas ⇄ une primitive de
          // présentation sous analyse), expr/bloc restent analyse. M-R37-PRIM-KEYBLIND.
          // [R38] la clé décide, et elle décide POUR TOUT LE CORPS, à toute profondeur : le
          // belt [R37] était écrit sur le TAG AST de la valeur (prim en position de valeur),
          // donc une primitive canvas un niveau plus bas — `transform: { circle { … } }`, ou
          // sous un group/scene — ouvrait son propre canvas() et rallumait la présentation
          // (42/112 noms canvas SILENCIEUX jusqu'au driver). analysisHook() est la barrière de
          // CONTEXTE : presentationAllowed() reste faux dessous, où que la présentation se cache.
          const v = h.value;
          if (h.key === 'render') {
            if (v.tag === 'expr') this.canvas(() => this.synthExpr(v.expr, inner));
            else if (v.tag === 'block') this.canvas(() => this.blockItems(v.block, inner));
            else this.stmt(v.prim, inner); // primStmt ouvre canvas lui-même
          } else this.analysisHook(() => {
            if (v.tag === 'expr') this.synthExpr(v.expr, inner);
            else if (v.tag === 'block') this.blockItems(v.block, inner);
            else this.stmt(v.prim, inner); // refusé NET par la politique de stmt() ci-dessous
          });
        }
        this.summary.push(`${s.kind.toLowerCase()} ${s.name}`);
        return;
      }
      case 'App': {
        const inner = new Env(env);
        for (const m of s.members) {
          const menv = new Env(inner);
          for (const p of m.params) menv.bind(p.name, synth(TOP)); // plan APP typing lands post-v1
          if (m.body.tag === 'expr') this.synthExpr(m.body.expr, menv);
          else this.stmt(m.body.ui, menv);
        }
        this.summary.push(`app ${s.name}`);
        return;
      }
      case 'Import':
        this.summary.push(`import ${s.author}/${s.pkg}`);
        return;
      case 'ErrorStmt':
        return;
    }
  }

  private destructure(fields: string[], v: Synth, at: { from: number; to: number }, env: Env): void {
    if (v.kind.k === 'record') {
      for (const f of fields) {
        // P1-d (D-D1) : un champ-FONCTION se destructure en LIAISON-fn ({cmp} = cfg —
        // cmp est le comparateur, valeur statique intacte, patron Member).
        const fvD = v.fnFields?.get(f);
        if (fvD !== undefined) { env.bind(f, synth(FN, { fn: fvD })); continue; }
        const fk = v.kind.fields.find((x) => x.name === f);
        if (!fk) {
          const hint = v.fnFields !== undefined ? ` ; champs-fonction : ${[...v.fnFields.keys()].join(', ')}` : '';
          env.bind(f, this.err('ErrField', at, `champ « ${f} » absent du record ${showKind(v.kind)}${hint}`));
        } else {
          env.bind(f, synth(fk.kind, { maybeNa: v.maybeNa, live: v.live })); // #8 §3b : une variable liée à un champ d'un record formant reste formante
        }
      }
    } else if (v.poison || v.kind.k === 'top' || v.kind.k === 'bot') {
      for (const f of fields) env.bind(f, synth(v.kind, { poison: v.poison }));
    } else {
      const p = this.err('ErrField', at, `destructuration d’un non-record (${showKind(v.kind)})`);
      for (const f of fields) env.bind(f, p);
    }
  }

  /** Valide les overrides authorés d'un bloc de plot/fill/mark (§3.2.6 règle 6) via le
   * collector PARTAGÉ (le MÊME que l'abaissement dag lit — zéro dérive) et émet ses issues.
   * Les valeurs d'override sont des <lit> (§4.1) — pas de synthèse ; les props host inconnues
   * (`size`…) et les statements du bloc sont une surface passthrough, pas de l'analyse. */
  private presentOverrides(style: BlockItem[]): void {
    // [R33] un bloc de style ne porte que des PROPS : un STATEMENT d'analyse écrit là
    // (`plot`, `assert`, `alert`, `mark`, `repeat`…) était sauté par le collecteur (à
    // raison — sa pureté est un contrat témoin) puis par TOUT LE MONDE ensuite : perdu en
    // silence sur les 5 moteurs, sous-arbre JAMAIS typé (fonction inconnue, arité fausse,
    // ident non lié = zéro diagnostic — un programme cassé compilait vert), un assert de
    // sûreté n'exécutait jamais. La totalité se rétablit ICI, au typage : refus nommé,
    // le remède est de sortir le statement du bloc. M-R33-STYLE-STMT-SILENT.
    for (const it of style) {
      if (it.tag === 'stmt') {
        const at = it.stmt as unknown as { from: number; to: number };
        this.diagnostics.push({ code: 'ErrPresent', severity: 'error', message: '[ErrPresent] un bloc de style ne porte que des propriétés (width:, pane, color:, …) — ce statement d’ANALYSE y serait IGNORÉ en silence (aucune série, aucun octet, jamais typé) : le sortir du bloc', from: at.from, to: at.to });
      }
    }
    for (const i of collectPresentOverrides(style).issues) {
      this.diagnostics.push({ code: i.code, severity: 'error', message: `[${i.code}] ${i.message}`, from: i.from, to: i.to });
    }
  }

  /** #14b sorte G : le canal `color:` d'un bloc plot/mark/fill = une EXPRESSION couleur
   * par-barre (un dataflow), pas un <lit> d'override — `collectPresentOverrides` l'ignore (hors
   * allowlist). Type-checké kind `color` (l'abaissement le lower en une colonne u32 attachée
   * au sink) ; une valeur non-expr (`color: 30..70` / `color:` nu) ⇒ ErrArg.
   * S10.1 (§10) : plus de garde plot-only — `mark`/`fill` portent le canal comme `plot`. Le
   * garbage `color: 30..70` reste rejeté, par le `else` ci-dessous au lieu de la garde : MÊME
   * code, autre message, et jamais un silence. */
  private colorChannel(style: BlockItem[], env: Env): void {
    const cc = findColorChannel(style);
    if (!cc) return;
    if (cc.value?.tag === 'expr') {
      this.checkAgainst(cc.value.expr, env, [COLOR], 'ErrArg', 'color: attend une expression de couleur (ex. « if hist > 0 then up else down » ou « mix(down, up, t) »)');
    } else {
      this.err('ErrArg', cc, 'color: attend une expression de couleur');
    }
  }

  private blockItems(items: BlockItem[], env: Env): void {
    for (const it of items) {
      if (it.tag === 'stmt') this.stmt(it.stmt, env);
      else if (it.prop.value) {
        if (it.prop.value.tag === 'expr') this.synthExpr(it.prop.value.expr, env);
        else if (it.prop.value.tag === 'pair') {
          this.synthExpr(it.prop.value.pair.from_, env);
          this.synthExpr(it.prop.value.pair.to_, env);
        } else {
          this.synthExpr(it.prop.value.lo, env);
          this.synthExpr(it.prop.value.hi, env);
        }
      }
    }
  }

  // ── P3-T1 : typage COMPLET du plan CANVAS (tables canvas.ts — source unique T1 ⇄ T2) ──

  /** primitive CANVAS : contenu (positionnel OU content:, jamais les deux) + schéma de
   * props CLOS (§4.1 display / §5) + `when` signal. */
  private primStmt(s: PrimStmt, env: Env): void {
    const table = propsForPrim(s.prim);
    this.canvas(() => {
      const contentProp = s.style?.find((it) => it.tag === 'prop' && it.prop.name === 'content');
      if (s.content && contentProp && contentProp.tag === 'prop') {
        this.err('ErrArg', contentProp.prop, `contenu en double sur ${s.prim} — positionnel (${s.prim} «…») OU content:, pas les deux`);
      }
      if (CONTENT_PRIMS.has(s.prim) && !s.content && !contentProp) {
        this.err('ErrArg', s, `${s.prim} attend un contenu — positionnel (${s.prim} <contenu> { … }) ou par la prop content:`);
      }
      if (s.content) this.checkPropExpr(table.content ?? { t: 'content' }, s.content, env, s.prim, 'content');
      if (s.style) {
        const seen = new Set<string>(); // duplicat = footgun last-wins silencieux
        for (const it of s.style) {
          if (it.tag === 'stmt') this.err('ErrArg', it.stmt, `bloc de primitive ${s.prim} = props seulement (§5) — un enfant vit dans group{}/scene{}`);
          // A2-F3 : la ré-occurrence d'une prop INCONNUE reste silencieuse (la racine
          // « prop inconnue » est déjà signalée — « écraserait » serait trompeur)
          else if (seen.has(it.prop.name)) { if (table[it.prop.name]) this.err('ErrArg', it.prop, `prop « ${it.prop.name} » dupliquée sur ${s.prim} — la dernière écraserait la première`); }
          else { seen.add(it.prop.name); this.checkPropEntry(table, it.prop, env, s.prim); }
        }
      }
      if (s.when) this.checkAgainst(s.when!, env, [SIGNAL], 'ErrArg', 'when attend un signal');
      // §4.5 display (A3-INFO-1) : « une primitive porte paintOrder OU z selon son
      // intention » — l'ordre de peinture 2D et la profondeur 3D ne se confondent jamais
      if (s.style) {
        const has = (n: string) => s.style!.some((it) => it.tag === 'prop' && it.prop.name === n);
        if (has('z') && has('paintOrder')) {
          this.err('ErrArg', s, `${s.prim} porte paintOrder OU z, jamais les deux (§4.5 display : ordre de peinture 2D ≠ profondeur 3D)`);
        }
      }
      // T2/A-I5 (décision owner : « at REQUIS — rejet net ») : une primitive POSITIONNELLE
      // sans `at` n'a pas de position devinable — seul backdrop couvre la pane sans position.
      // Quick-fix dans le message ; la forme y-seule (`at: close` ⇒ x = barre live) existe déjà.
      if (s.prim !== 'backdrop' && !s.style?.some((it) => it.tag === 'prop' && it.prop.name === 'at')) {
        this.err('ErrArg', s, `${s.prim} sans position — poser at: (x, y), at: (y) ou at: <y> (y seul ⇒ x = barre live) ; seul backdrop n'a pas de position`);
      }
    });
    this.summary.push(s.prim);
  }

  /** une entrée de prop contre son schéma (prop inconnue = ErrArg — set CLOS §4.1 ;
   * drapeau nu ssi flag ; paire a->b ssi pairable ; plage lo..hi jamais en v1). */
  private checkPropEntry(table: Readonly<Record<string, PropSpec>>, p: PropEntry, env: Env, ctx: string): void {
    const spec = table[p.name];
    if (!spec) {
      this.err('ErrArg', p, `prop inconnue « ${p.name} » sur ${ctx} — props légales : ${Object.keys(table).sort().join(' ')}`);
      return;
    }
    if (!p.value) {
      if (!spec.flag) this.err('ErrArg', p, `la prop « ${p.name} » attend une valeur (seuls les drapeaux — stagger/clip — se posent nus)`);
      return;
    }
    switch (p.value.tag) {
      case 'range':
        this.err('ErrArg', p, `plage lo..hi non supportée sur une prop (v1) — une valeur, ou une paire a -> b si animable`);
        return;
      case 'pair':
        if (!spec.pairable) { this.err('ErrArg', p, `« ${p.name} » n'est pas animable par paire a -> b`); return; }
        if (spec.t === 'coord') {
          // GÉOMÉTRIE 2-POINTS (line/rect, SEGMENT_PRIMS) : chaque extrémité est un point
          // complet, et les DEUX vivent dans le MÊME espace (§4.5 — un segment data→screen
          // n'existe pas, même incohérence qu'au sein d'un point)
          const sa = this.coordProp(p.value.pair.from_, env);
          const sb = this.coordProp(p.value.pair.to_, env);
          if ((sa === 'data' && sb === 'screen') || (sa === 'screen' && sb === 'data')) {
            this.err('ErrDim', p, `un segment mélange les espaces (${sa} -> ${sb}) — les deux extrémités vivent dans le même espace (§4.5)`);
          }
          return;
        }
        this.checkPropExpr(spec, p.value.pair.from_, env, ctx, p.name);
        this.checkPropExpr(spec, p.value.pair.to_, env, ctx, p.name);
        return;
      case 'expr':
        this.checkPropExpr(spec, p.value.expr, env, ctx, p.name);
        return;
    }
  }

  /** la valeur d'une prop contre sa CLASSE (canvas.ts PropClass). */
  private checkPropExpr(spec: PropSpec, e: Expr, env: Env, ctx: string, propName: string): void {
    switch (spec.t) {
      case 'coord':
        this.coordProp(e, env);
        return;
      case 'blend':
        // enum host-allowlisté, tranché AU SITE (patron C28e — jamais un lookup d'ident libre)
        if (e.kind !== 'Ident' || !BLEND_MODES.has(e.name)) {
          this.err('ErrArg', e, `blend attend un mode host-allowlisté : ${[...BLEND_MODES].join(' | ')}`);
        }
        return;
      case 'scalar': {
        const v = this.synthExpr(e, env);
        if (v.poison || v.kind.k === 'bot') return;
        if (isStyleScalar(v.kind) || isTweenSignal(v.kind)) return;
        this.err('ErrDim', e, `« ${propName} » est un scalaire de STYLE sans dimension (lit/num/ratio/osc/signal, ou un tween) — reçu ${showKind(v.kind)} ; normaliser (norm/…) pour piloter un style par une série dimensionnée`);
        return;
      }
      case 'paint': {
        const v = this.synthExpr(e, env);
        if (v.poison || v.kind.k === 'bot') return;
        if (v.kind.k === 'color' || isTweenSignal(v.kind)) return; // un tween de couleurs anime la paint (§5 : toute prop est un signal)
        this.err('ErrArg', e, `« ${propName} » attend un color (token up/down/neutral, rgb/rgba/hsl/hex, mix/lighten/…) — reçu ${showKind(v.kind)} ; jamais une string CSS libre (§10.1 display)`);
        return;
      }
      case 'lifespan':
        this.checkDurSpan(e, env, propName);
        return;
      case 'depthz': {
        const v = this.synthExpr(e, env);
        if (v.poison || v.kind.k === 'bot') return;
        if (isScalar(v.kind) || v.kind.k === 'depth' || v.kind.k === 'signal') return;
        this.err('ErrArg', e, `« ${propName} » attend un scalaire (auto-normalisé §3.2.4d ; depth shunte la normalisation) — reçu ${showKind(v.kind)}`);
        return;
      }
      case 'content':
        this.checkAgainst(e, env, [STRING], 'ErrArg', `le contenu de ${ctx} est un string (str()/fmt.* pour formater)`);
        return;
      case 'keyid': {
        const v = this.synthExpr(e, env);
        if (v.poison || v.kind.k === 'bot') return;
        if (v.kind.k === 'string' || isScalar(v.kind)) return;
        this.err('ErrArg', e, `« key » attend un scalaire ou un string (identité de diff, §4.6 display) — reçu ${showKind(v.kind)}`);
        return;
      }
      case 'geomN': {
        // T2/A0 (owner GO) : compte de sommets CONST — kind-aware comme every() (un Pct/Span
        // à cv entier ne compte pas des sommets) ; 3 ≤ n ≤ POLY_N_MAX (host-fixe)
        const v = this.synthExpr(e, env);
        if (v.poison || v.kind.k === 'bot') return;
        if (v.kind.k !== 'lit' && (v.kind.k !== 'num' || v.kind.meas)) { // A14-R10
          this.err('ErrArg', e, `poly n: attend un COMPTE de sommets (nombre nu const) — reçu ${showKind(v.kind)}`);
          return;
        }
        if (v.cv === undefined || !Number.isInteger(v.cv) || v.cv < 3 || v.cv > POLY_N_MAX) {
          this.err('ErrArg', e, `poly n: entier CONST 3..${POLY_N_MAX} exigé — reçu ${v.cv ?? showKind(v.kind)}`);
        }
        return;
      }
      case 'pathData': {
        // T2/A0 (owner GO) : d: est un LITTÉRAL du sous-ensemble clos M/L/Q/C/Z — jamais une
        // string calculée (surface d'injection fermée PAR CONSTRUCTION ; parsePathData =
        // source unique typage ⇄ lowering ⇄ validation de plan ; sanitizer T6 = défense finale)
        if (e.kind !== 'String') {
          this.err('ErrArg', e, `path d: attend un LITTÉRAL de tracé ("M 0 0 L 10 5 Z") — jamais une string calculée (§10.1 display)`);
          return;
        }
        const p = parsePathData(e.value);
        if ('error' in p) this.err('ErrArg', e, `path ${p.error}`);
        return;
      }
    }
  }

  /** LE VÉRIFICATEUR DE COORDONNÉE (§4.5 display / §5 axe 1). Formes : `at: (x, y)` ·
   * `at: (y)` / `at: y` (y seul — idiome comète, x = barre live). Chaque composante déduit
   * son AXE de son kind ; l'ancre composite `dataExpr ± Npx` (Npx LITTÉRAL const) est un
   * CONSTRUCTEUR tranché STRUCTURELLEMENT (splitAnchor, canvas.ts — partagé avec T2) : hors
   * coordonnée, `high + 8px` reste [ErrDim] (la règle gelée « PAS une addition »). Un point
   * qui MÉLANGE data ↔ screen entre ses composantes est [ErrDim] (« il n'existe pas de
   * scène géométriquement incohérente ») ; les scalaires sans dimension sont espace-NEUTRES. */
  private coordProp(e: Expr, env: Env): 'data' | 'screen' | 'neutral' {
    if (e.kind === 'Paren' && e.items.some((i) => i.rangeTo)) {
      // A-I6 : une plage lo..hi n'est pas une coordonnée (le fallthrough donnait un
      // « axe y : … reçu Range » trompeur)
      this.err('ErrArg', e, `plage lo..hi dans une coordonnée — at attend (x, y) ou (y) (§4.5)`);
      return 'neutral';
    }
    if (e.kind === 'Paren') {
      if (e.items.length === 2) {
        const sx = this.coordComponent(e.items[0].value, 'x', env);
        const sy = this.coordComponent(e.items[1].value, 'y', env);
        if ((sx === 'screen' && sy === 'data') || (sx === 'data' && sy === 'screen')) {
          this.err('ErrDim', e, `un point mélange les espaces (${sx === 'screen' ? 'x écran, y donnée' : 'x donnée, y écran'}) — un point est data (barindex/time × price/level) OU screen.* (§4.5)`);
          return 'neutral'; // déjà diagnostiqué — le consommateur (segment) ne re-signale pas
        }
        return sx === 'neutral' ? sy : sx;
      }
      if (e.items.length === 1) {
        return this.coordComponent(e.items[0].value, 'y', env);
      }
      this.err('ErrArg', e, `at attend (x, y) ou (y) — reçu ${e.items.length} composantes`);
      return 'neutral';
    }
    return this.coordComponent(e, 'y', env); // y seul sans parens (`at: spring(close)`)
  }

  /** une composante : strippe l'ancre ± Npx (splitAnchor), détecte la provenance screen.*
   * STRUCTURELLEMENT — propagée à travers TOUTE arithmétique pure (A-F1 : `screen.w * 0.5`
   * est le « % de viewport » idiomatique, son kind num est neutre, seule la PROVENANCE fait
   * l'espace), classe et vérifie l'axe. */
  private coordComponent(e: Expr, axis: 'x' | 'y', env: Env): 'data' | 'screen' | 'neutral' {
    const split = splitAnchor(e);
    if (split === 'double') {
      this.err('ErrArg', e, `ancre composite : UN seul décalage ± Npx (§4.5)`);
      return 'neutral';
    }
    // purge A-F1 r6 : un décalage px en DÉPASSEMENT f64 (1e309px) est illisible — ErrArg
    // net à l'inférence (miroir de la discipline durée/span r4/r5)
    if (!Number.isFinite(split.dxPx)) {
      this.err('ErrArg', e, `ancre composite : décalage ± Npx illisible (dépassement) — §4.5`);
      return 'neutral';
    }
    const base = split.base;
    if (base.kind === 'Px') return 'neutral'; // un px nu est un scalaire écran-neutre
    if (base.kind === 'Binary' && (base.op === '+' || base.op === '-') && base.lhs.kind === 'Px') {
      // A-I3 : forme canonique de l'ancre — le message générique « num + price » n'orientait pas
      this.err('ErrArg', base, `ancre composite : le décalage ± Npx se pose à DROITE de l'ancre (dataExpr + 8px, §4.5)`);
      return 'neutral';
    }
    const v = this.synthExpr(base, env);
    if (v.poison || v.kind.k === 'bot') return 'neutral';
    // provenance ÉCRAN (après le check poison — anti-cascade : un mélange dimensionnel
    // déjà diagnostiqué à la racine ne re-signale pas l'espace) ; shadowable par un bind local
    if (!env.lookup('screen') && hasScreenLeaf(base)) return 'screen';
    const k = v.kind;
    if (axis === 'x') {
      if (leq(k, BARINDEX) === 'safe' || leq(k, TIME) === 'safe') return 'data';
      if (isStyleScalar(k) || isTweenSignal(k)) return 'neutral'; // sweep/lerp/const
      this.err('ErrDim', base, `axe x : barindex/time (donnée), screen.*, ou un scalaire sans dimension — reçu ${showKind(k)} (§4.5 : le kind déduit l'axe)`);
      return 'neutral';
    }
    if (k.k === 'dim') {
      const d = k.dim;
      if (d.P === 1 && d.V === 0 && d.T === 0 && d.I === 0 && d.rad === 0) return 'data'; // price/level → axe prix
      if (d.V === 1 && d.P === 0 && d.T === 0 && d.I === 0 && d.rad === 0) return 'data'; // volume → bande volume (T7.b)
      this.err('ErrDim', base, `axe y : price/level, volume, osc/ratio, ou un scalaire num sans dimension — reçu ${showKind(k)} (§4.5)`);
      return 'neutral';
    }
    // T7.b : osc/ratio (RSI, norm, stoch…) sont des axes DATA — leur axe est une SOUS-PANE
    // (§4.5), pas du px neutre. MIROIR de draw.componentSpace ; sans quoi un mélange
    // `screen.cx × rsi` échapperait au [ErrDim] d'espace. num/lit/signal/dir/depth = neutre.
    if (k.k === 'osc' || k.k === 'ratio') return 'data';
    if (isStyleScalar(k) || isTweenSignal(k) || k.k === 'depth') return 'neutral';
    this.err('ErrDim', base, `axe y : price/level, volume, osc/ratio, ou un scalaire num sans dimension — reçu ${showKind(k)} (§4.5)`);
    return 'neutral';
  }

  /** durée/vie : DURATION (2s) ou BARSPAN (200 bars) — un LIT NU est rejeté avec quick-fix
   * (sinon lit≤duration coercerait silencieusement `over 5`/`life: 200` — fuite matrice T1). */
  private checkDurSpan(e: Expr, env: Env, what: string): void {
    const v = this.synthExpr(e, env);
    if (v.poison || v.kind.k === 'bot') return;
    // T4 (item 14) : un LIT DÉCIMAL reçoit le hint ciblé C12 AVANT la règle nombre-nu
    // (« life: 2.0d » voulait presque sûrement un jour — le d des strings @clock).
    if (isDecKind(v.kind)) {
      this.err('ErrArg', e, `« ${what} » attend une durée — 1d est un décimal (C12) ; jour machine = 24h ; calendaire = days(1)`);
      return;
    }
    if (v.kind.k === 'lit') {
      this.err('ErrArg', e, `« ${what} » attend une durée EXPLICITE — écrire ${v.cv ?? 'N'} bars ou ${v.cv ?? 'N'}s (jamais un nombre nu)`);
      return;
    }
    if (leq(v.kind, DURATION) === 'safe' || leq(v.kind, BARSPAN) === 'safe') return;
    // (branche Dec dupliquée supprimée — MORTE : la 1re branche isDecKind retourne avant ; batch B)
    this.err('ErrArg', e, `« ${what} » attend une durée (2s) ou un span (200 bars) — reçu ${showKind(v.kind)}`);
  }

  /** cible d'un tween/set : un chemin de prop de PRÉSENTATION `self.<f>` (v1). */
  private checkSelfPath(path: string[], s: { from: number; to: number }, what: string): void {
    if (path.length !== 2 || path[0] !== 'self' || !SELF_FIELDS.has(path[1])) {
      this.err('ErrArg', s, `${what} cible self.<prop> (v1 : ${[...SELF_FIELDS].join('/')}) — reçu « ${path.join('.')} »`);
    }
  }

  /** l'action d'un `on` : statement(s) CANVAS (la garde d'entrée stmt() interdit les sinks
   * d'ANALYSE et les déclarations) ; une prop nue n'y a pas de sens. */
  private actionItems(action: Extract<Stmt, { kind: 'On' }>['action'], env: Env): void {
    if (action.tag === 'stmt') {
      this.stmt(action.stmt, new Env(env));
      return;
    }
    const inner = new Env(env);
    for (const it of action.items) {
      if (it.tag === 'prop') this.err('ErrArg', it.prop, `une action d'on est un statement CANVAS (spawn/tween/set/effet/primitive/group) — pas une prop`);
      else this.stmt(it.stmt, inner);
    }
  }

  /** bloc d'un CONTENEUR canvas : props contre sa table (null = aucun prop légal) +
   * enfants statements (stmtsAllowed=false ⇒ props seulement, cas des effets). */
  private containerBlock(items: BlockItem[], props: Readonly<Record<string, PropSpec>> | null, ctx: string, env: Env, stmtsAllowed = true): void {
    const seen = new Set<string>(); // duplicat = footgun last-wins silencieux
    for (const it of items) {
      if (it.tag === 'prop') {
        if (!props) this.err('ErrArg', it.prop, `${ctx} ne porte pas de props — enfants (statements CANVAS) seulement`);
        // A2-F3 : ré-occurrence d'une prop INCONNUE silencieuse (racine déjà signalée)
        else if (seen.has(it.prop.name)) { if (props[it.prop.name]) this.err('ErrArg', it.prop, `prop « ${it.prop.name} » dupliquée sur ${ctx} — la dernière écraserait la première`); }
        else { seen.add(it.prop.name); this.checkPropEntry(props, it.prop, env, ctx); }
      } else if (!stmtsAllowed) {
        this.err('ErrArg', it.stmt, `bloc de ${ctx} = props seulement`);
      } else {
        this.stmt(it.stmt, env);
      }
    }
  }

  /** application d'un générateur CANVAS (CANVAS_BUILTINS) — positionnel ; formes d'enum
   * STRUCTURELLES (waveKind) ; retours-projection SANS const-value (une valeur animée n'est
   * jamais const-foldable — `burst(hold(4, 2s))` reste non-const au budget de scène ; au
   * top-level d'ANALYSE le pare-feu précède le budget, B-F1 round 1). */
  private canvasCall(name: string, sig: CanvasSig, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    const req = sig.params.filter((p) => !p.opt).length;
    if (args.length < req || args.length > sig.params.length) {
      return this.err('ErrArg', e, `${name} attend ${req === sig.params.length ? req : `${req}..${sig.params.length}`} argument(s) — reçu ${args.length}`);
    }
    // ANTI-CASCADE : un argument fautif diagnostique ICI (la racine) et POISONNE le résultat —
    // le consommateur (prop/coordonnée) ne re-signale jamais (fuite ⊤→ErrDim, matrice T1)
    let fault = false;
    const synths: (Synth | null)[] = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      const spec = sig.params[i];
      if (a.label) return this.err('ErrArg', a.value, `${name} : arguments positionnels (pas d'argument nommé)`);
      switch (spec.p) {
        case 'waveKind':
          if (a.value.kind !== 'Ident' || !WAVE_KINDS.has(a.value.name)) {
            this.err('ErrArg', a.value, `wave attend une forme ${[...WAVE_KINDS].join(' | ')} en 1er argument`);
            fault = true;
          }
          synths.push(null);
          break;
        case 'pair': {
          if (a.value.kind !== 'Arrow') {
            this.err('ErrArg', a.value, `${name} attend une paire a -> b`);
            synths.push(null);
            fault = true;
            break;
          }
          const l = this.synthExpr(a.value.lhs, env);
          const r = this.synthExpr(a.value.rhs, env);
          synths.push(synth(join(l.kind, r.kind)));
          break;
        }
        case 'duration': {
          // même règle que checkDurSpan (un LIT nu ne coerce jamais en durée) — inline pour
          // garder le message au nom du générateur
          const v = this.synthExpr(a.value, env);
          if (!v.poison && v.kind.k !== 'bot') {
            // Batch B item b : la 3e route durée (T4 n'avait couvert que every/checkDurSpan)
            // — un Dec prenait « jamais un nombre nu » (mensonge : 1.5d n'est pas un nombre
            // nu, l'utilisateur voulait presque sûrement un jour). Hint C12, AVANT la règle lit.
            if (isDecKind(v.kind)) {
              this.err('ErrArg', a.value, `${name} : durée attendue — 1d est un décimal (C12) ; jour machine = 24h ; calendaire = days(1)`);
              fault = true;
            } else if (v.kind.k === 'lit') {
              this.err('ErrArg', a.value, `${name} : durée EXPLICITE requise — écrire ${v.cv ?? 'N'}s ou ${v.cv ?? 'N'} bars (jamais un nombre nu)`);
              fault = true;
            } else if (leq(v.kind, DURATION) !== 'safe' && leq(v.kind, BARSPAN) !== 'safe') {
              this.err('ErrArg', a.value, `${name} : durée (2s) ou span (N bars) attendu — reçu ${showKind(v.kind)}`);
              fault = true;
            }
          }
          synths.push(v);
          break;
        }
        case 'signal': {
          const v = this.synthExpr(a.value, env);
          if (!v.poison && v.kind.k !== 'bot' && leq(v.kind, SIGNAL) === false) {
            this.err('ErrArg', a.value, `${name} attend un signal — reçu ${showKind(v.kind)}`);
            fault = true;
          }
          synths.push(v);
          break;
        }
        case 'vec': {
          const v = this.synthExpr(a.value, env);
          if (!v.poison && v.kind.k !== 'bot' && v.kind.k !== 'vec') {
            this.err('ErrArg', a.value, `${name} attend un vec (listLit [a, b, …]) — reçu ${showKind(v.kind)}`);
            fault = true;
          }
          synths.push(v);
          break;
        }
        case 'scalar': {
          const v = this.synthExpr(a.value, env);
          if (!v.poison && v.kind.k !== 'bot' && !isScalar(v.kind)) {
            this.err('ErrArg', a.value, `${name} attend un scalaire — reçu ${showKind(v.kind)}`);
            fault = true;
          }
          synths.push(v);
          break;
        }
        case 'animable': {
          // T7.a a2 (typage plein des args — remplace le 'any' de P1) : LE prédicat des
          // bornes de tween (scalaire ∪ color — spring(close) = bord d'état légal,
          // spring(up) = unsup propre au lowering v1, réouverture colorMix T7.e)
          const v = this.synthExpr(a.value, env);
          if (!v.poison && v.kind.k !== 'bot' && !isScalar(v.kind) && v.kind.k !== 'color') {
            this.err('ErrArg', a.value, `${name} attend une valeur ANIMABLE (scalaire — dimensionné compris — ou color) — reçu ${showKind(v.kind)}`);
            fault = true;
          }
          synths.push(v);
          break;
        }
      }
    }
    const extra = fault ? { poison: true } : {};
    const ret = sig.ret;
    if (typeof ret !== 'string') return synth(ret, extra);
    switch (ret) {
      case 'arg0': return synth(synths[0]?.kind ?? TOP, extra);
      case 'el0': {
        const k = synths[0]?.kind;
        return synth(k && k.k === 'vec' ? k.el : TOP, extra);
      }
      case 'join01': return synth(join(synths[0]?.kind ?? BOT, synths[1]?.kind ?? BOT), extra);
      case 'pairJoin0': return synth(synths[0]?.kind ?? TOP, extra);
    }
  }

  /** P3-T1 (§5 axe 2) : tween(a -> b, d?, ease?) — un GÉNÉRATEUR de présentation : le lire
   * depuis l'ANALYSE est [ErrFirewall] (comme throb/now — même table §3.2.5). Corps extrait
   * de synthExprImpl (marge de pile de la récursion d'expressions). */
  private tweenSigSynth(e: Extract<Expr, { kind: 'TweenSig' }>, env: Env): Synth {
    if (!this.presentationAllowed()) {
      return this.err('ErrFirewall', e, `tween(…) est un générateur de PRÉSENTATION (per-frame) — l'ANALYSE ne lit pas la présentation (§3.2.5) ; utilisable dans les props/blocs CANVAS`);
    }
    let fault = false;
    for (const [v, at] of [[this.synthExpr(e.pair.from_, env), e.pair.from_], [this.synthExpr(e.pair.to_, env), e.pair.to_]] as const) {
      if (!v.poison && v.kind.k !== 'bot' && !isScalar(v.kind) && v.kind.k !== 'color') {
        this.err('ErrArg', at, `tween : bornes scalaires ou color — reçu ${showKind(v.kind)}`);
        fault = true; // anti-cascade : le consommateur (prop) ne re-signale pas
      }
    }
    if (e.args.length > 2) this.err('ErrArg', e, `tween(a -> b, durée?, ease?) — reçu ${e.args.length + 1} arguments`);
    if (e.args[0]) {
      const d = this.synthExpr(e.args[0].value, env);
      if (!d.poison && d.kind.k !== 'bot' && (d.kind.k === 'lit' || (leq(d.kind, DURATION) !== 'safe' && leq(d.kind, BARSPAN) !== 'safe'))) {
        this.err('ErrArg', e.args[0].value, `tween : durée (300ms) ou span (N bars) en 2ᵉ argument — reçu ${d.kind.k === 'lit' ? 'un nombre nu' : showKind(d.kind)}`);
      }
    }
    if (e.args[1]) this.easeArg(e.args[1].value, env);
    return synth({ k: 'opaque', name: 'TweenSignal' }, fault ? { poison: true } : {});
  }

  /** [SceneLit] : scène-VALEUR — enfants typés sous contexte canvas, puis BUDGET à la
   * synthèse (purge A-F2 round 1 : par SITE D'APPEL pour un corps de def, doctrine [Def] —
   * un def jamais appelé = code mort, non vérifié ; le multiplicateur d'un splice
   * `for … -> s()` se compte côté agrégat, walkChild 'expr' × mult). Anti-cascade : un
   * site non-const a déjà son diagnostic. Corps extrait (marge de pile). */
  private sceneSynth(e: Extract<Expr, { kind: 'Scene' }>, env: Env): Synth {
    this.canvas(() => {
      for (const c of e.children) this.uiChild(c, new Env(env));
    });
    const b = sceneValueBudget(e.children, this.budgetOracles());
    if (!b.unbounded && b.exceeded) {
      this.err('ErrSceneBudget', b.exceeded, `budget de scène : ${b.exceeded.what} — §7.3 display (const-foldé au compile, jamais un OOM au run)`);
    }
    return synth(UI);
  }

  /** l'argument `ease` d'un tween : nom nu du catalogue host-vetté (linear/inOutCubic) ou
   * forme appliquée à paramètres CONST (outBack(1.2)/cubicBezier(a,b,c,d)/springCurve(k,d)) —
   * STRUCTUREL (jamais un lookup d'ident libre, display §3). */
  private easeArg(v: Expr, env: Env): void {
    if (v.kind === 'Ident' && EASE_NAMES.has(v.name)) {
      const arity = EASE_CALL_ARITY[v.name];
      if (arity) this.err('ErrArg', v, `${v.name} attend ${arity} paramètre(s) const — ${v.name}(…)`);
      return;
    }
    if (v.kind === 'Call' && v.callee.kind === 'Ident' && EASE_NAMES.has(v.callee.name)) {
      const name = v.callee.name;
      const arity = EASE_CALL_ARITY[name];
      if (!arity) {
        this.err('ErrArg', v, `${name} ne prend pas de paramètre`);
        return;
      }
      if (v.args.length !== arity) {
        this.err('ErrArg', v, `${name} attend ${arity} paramètre(s) const — reçu ${v.args.length}`);
        return;
      }
      for (const a of v.args) {
        const s = this.synthExpr(a.value, env);
        if (!s.poison && s.cv === undefined) this.err('ErrArg', a.value, `paramètre d'ease CONST requis (validé par l'hôte : monotonie/settle, display §3)`);
      }
      return;
    }
    this.err('ErrArg', v, `ease : ${[...EASE_NAMES].join(' | ')} — nom nu, ou appliqué (outBack(1.2), cubicBezier(a,b,c,d), springCurve(k,d))`);
  }

  private uiChild(c: UiChild, env: Env): void {
    switch (c.tag) {
      case 'element': this.stmt(c.el, env); return;
      case 'for': this.stmt(c.stmt, env); return;
      case 'when':
        this.checkAgainst(c.cond, env, [SIGNAL], 'ErrArg', 'when attend un signal');
        this.uiChild(c.child, env);
        return;
      case 'prim': this.stmt(c.prim, env); return;
      case 'expr': this.synthExpr(c.expr, env); return;
    }
  }

  /** ⇐ verification against a set of admissible expected kinds ([Sub] at the boundary).
   * #8 (T7-item8 §3c-5) : REND la Synth du contrôlé (au lieu de void) — les sinks qui gatent
   * la provenance live (Alert/Assert) et le ride de condition (If) la lisent SANS re-synthèse
   * (une double synthExpr dupliquerait les diagnostics). Tous les appelants historiques
   * ignorent le retour — comportement byte-identique. */
  private checkAgainst(e: Expr, env: Env, expected: Kind[], code: string, msg: string): Synth {
    const v = this.synthExpr(e, env);
    if (v.poison || v.kind.k === 'bot') return v; // na / poison satisfy vacuously
    const pend = this.measPendingOf(v);
    if (pend) { this.errMeasPending(e, pend.lam); return v; } // A14 §4 durci
    // R76-Z2 : le jumeau prix taggé — même site, même message précis que la mesure (le rejet
    // tombait déjà par leq, mais en « attend un signal — reçu quantity » : le tag invisible)
    const pp = this.pxPendingOf(v);
    if (pp) { this.errPxPending(e, pp); return v; }
    for (const k of expected) {
      const t = leq(v.kind, k);
      // A14 : le ≤lossy meas→num porte son quick-fix (units §2 [CallPoly] — jamais silencieux)
      if (t === 'lossy') this.warn('WarnLossy', e, `coercition avec perte ${showKind(v.kind)} → ${showKind(k)}${measOfKind(v.kind) ? ' — strip explicite via meas.value/meas.valueIn' : ''}`);
      if (t !== false) return v;
    }
    for (const k of expected) if (this.errPointAtBareNum(e, v, k)) return v; // A14-R3 spec §2
    this.err(code, e, `${msg} — reçu ${showKind(v.kind)}`);
    return v;
  }

  // ── expressions (synthesis ⇒) ──────────────────────────────────────────────

  synthExpr(e: Expr, env: Env): Synth {
    const s = this.synthExprImpl(e, env);
    this.nodeAnn.set(e, s);
    return s;
  }

  private synthExprImpl(e: Expr, env: Env): Synth {
    switch (e.kind) {
      case 'Number': return synth(LIT, { cv: e.value, cvMax: e.value });
      case 'Dec': {
        const m = /^(?:\d+)?(?:\.(\d+))?(?:[eE]([+-]?\d+))?d$/.exec(e.raw);
        const scale = Math.max(0, (m?.[1]?.length ?? 0) - (m?.[2] ? Number(m[2]) : 0));
        // Le Dec porte sa valeur numérique dans `decVal` (lossy-float), MAIS PAS dans `cv` — délibéré : `cv` pilote le
        // const-fold (index delay/cap), et un décimal n'y est pas valide (`close[1.5d]`=ErrTotal reste). `decVal` est lu
        // UNIQUEMENT par le check plancher/plage d'un défaut d'input Dec-bind (#13-Ident/B clos ici) + dispo pour S3 (box-sizes P&F).
        const exact = parseDec(e.raw);
        // R10-Z6 : littéral HORS DOMAINE (scale > 38 — écrit ou via exposant — ou > i128) ⇒
        // [ErrRepr] AU SITE du littéral (le repli decVal silencieux laissait le programme
        // filer jusqu'au decOverflow du lowering, au message trompeur). Anti-cascade : on
        // synthétise quand même le kind decimal, mais SANS decVal — la valeur artefact
        // (parseFloat → Infinity/5e-40) cascadait en « non-fini »/plancher MENTEURS : une
        // seule erreur, la racine (bind ≡ littéral, #13-Ident/B).
        if (exact === null) this.err('ErrRepr', e, `littéral décimal hors domaine — scale 0..38 (écrit ou via exposant) et borne i128`);
        return synth({ k: 'lit', repr: { r: 'decimal', scale, precision: null } }, exact === null ? {} : { dec: exact, decVal: toF64(exact) });
      }
      case 'Dur': return synth(DURATION);
      case 'Pct': return synth(RATIO, { cv: Number(e.raw.slice(0, -1)) / 100 });
      // P3-T1 purge A3-F1 : PAS de cv sur un littéral px — il fuyait dans le plan ANALYSE
      // (`close[8px]`/`repeat 8px`/`burst(8px)` devenaient const-foldables et passaient les
      // gardes ErrTotal/ErrSceneBudget en alimentant trackLen/maxLen). L'ancre §4.5 n'en a
      // JAMAIS eu besoin : splitAnchor lit e.rhs.raw structurellement. Leçon « ne pas
      // complexifier sans raison mesurée » — l'ajout spéculatif « pour T2 » avait un impact.
      case 'Px': return synth(NUM);
      case 'Rate': return synth({ k: 'dim', dim: { P: 0, V: 0, T: -1, I: 0, rad: 0 }, pt: false, repr: F64, trepr: 'machine' }); // U3 acté : num·T⁻¹
      case 'Span': {
        // purge A-F1 r7 (clôture de la classe r4 — l'UNIQUE résidu du balayage) : le cv
        // lisait le raw par la regex chiffres-de-tête (close[2e2bars] → cv 2, maxLen FAUX
        // par 100× dans la direction dangereuse) — source unique litSpanBars ; illisible
        // (dépassement, 1e400bars) = cv ABSENT ⇒ l'indice [Delay] le rejette en non-const ;
        // .5bars, lui, porte cv 0.5 PRÉSENT et se rejette en non-entier (post-sceau r17)
        const v = litSpanBars(e.raw);
        return synth(BARSPAN, v === null ? {} : { cv: v });
      }
      case 'String': return synth(STRING, { sv: e.value }); // T9 : la valeur voyage (clés series) ; le CONTENU est criblé une fois pour toutes par astScan
      case 'Bool': return synth(SIGNAL, { cv: e.value ? 1 : 0 });
      case 'Na': return synth(BOT);
      case 'Ident': {
        const local = env.lookup(e.name);
        if (local) return local;
        const canvasRef = HOST_REFS_CANVAS[e.name];
        if (canvasRef) {
          if (!this.presentationAllowed()) {
            return this.err('ErrFirewall', e, `« ${e.name} » est un signal de PRÉSENTATION (non-déterministe/non-replayable) — l'ANALYSE ne lit pas la présentation ; déplacer vers un bloc CANVAS ou passer par un input épinglé (§3.2.5)`);
          }
          return synth(canvasRef);
        }
        const host = HOST_REFS[e.name];
        if (host) {
          const s = synth(host, host.k === 'dim' && host.pt ? { affine: { lam: 1, dim: host.dim, ...(host.asset !== undefined ? { asset: host.asset } : {}) } } : {}); // R73-Z2 : la source porte son tag
          if (host === PRICE || host === VOLUME || host === TIME) this.sourceSynths.add(s); // PROVENANCE source-feuille (§3.2.4c) — PAS bar(record)/up/down/neutral(color)
          return s;
        }
        const ctor = this.ctors.get(e.name);
        if (ctor) {
          if (ctor.payload.length > 0) {
            return this.err('ErrArg', e, `le constructeur « ${e.name} » attend ${ctor.payload.length} argument(s)`);
          }
          return synth(this.types.variants.get(ctor.variant) ?? TOP);
        }
        // T2 round 4 : le prélude plat math NU est une fonction ICI aussi (miroir du
        // fallback d'appel :~4229) — sans ce bras, `x = log` (args oubliés) disait
        // « identifiant non lié » et le did-you-mean proposait low/avg/cos.
        if (BUILTINS[e.name] || this.defs.has(e.name) || NAMESPACES[e.name] || NAMESPACES.math[e.name]) {
          return this.err('ErrArg', e, `« ${e.name} » est une fonction — il manque ses arguments`);
        }
        return this.err('ErrUnbound', e, `identifiant non lié « ${e.name} »`);
      }
      case 'Arrow': {
        // P1-a fns (§2.3) : une lambda EST une valeur — de COMPILATION (sorte fn, étage
        // statique). Le corps ne se vérifie PAS ici : lambda liable ≡ def local, ⇐ à chaque
        // site d'apply (générique implicite). Paramètres validés à la CRÉATION (Idents purs,
        // sans doublon) — l'arité, elle, ne se juge qu'à l'apply. Capture = SNAPSHOT (D-A3).
        const params: string[] = [];
        let badParam = false;
        const lhs = e.lhs; // formes admises : Ident nu (`x -> …`) ou parenForm d'Idents (`(a, b) -> …` ; `(x)` = Paren 1-item, couvert)
        if (lhs.kind === 'Ident') params.push(lhs.name);
        else if (lhs.kind === 'Paren') {
          for (const it of lhs.items) {
            if (it.rangeTo === null && it.value.kind === 'Ident') params.push(it.value.name);
            else badParam = true;
          }
        } else badParam = true;
        if (badParam) {
          return this.err('ErrArg', e, 'paramètres de lambda : des identifiants nus — `(a, b) -> corps` ou `x -> corps`');
        }
        const dup = params.find((p, i) => params.indexOf(p) !== i);
        if (dup !== undefined) {
          return this.err('ErrArg', e, `paramètre « ${dup} » répété dans la lambda — chaque paramètre doit être unique`);
        }
        return synth(FN, { fn: { fk: 'lam', params, body: e.rhs, env: env.snapshot(), key: {} } }); // key = identité de FERMETURE (R3 F-4)
      }
      case 'If': case 'Ternary': {
        const cnd = this.checkAgainst(e.cond, env, [SIGNAL], 'ErrArg', 'la condition d’un if est un signal');
        const t = this.synthFnCapable(e.then, env); // P1-a fns : réf-de-def nue admise en branche d'if-fonction
        const f = this.synthFnCapable(e.else, env);
        // P1-a fns (§7.2) : if-de-FONCTIONS → sel (la SÉLECTION peut être runtime, les
        // FONCTIONS jamais — l'apply distribue, le dag émet un select de deux applies).
        // Un if MIXTE fonction/donnée est refusé NOMMÉ (jamais un join → ⊤ muet).
        if ((t.kind.k === 'fn' || f.kind.k === 'fn') && !t.poison && !f.poison) {
          if (t.kind.k !== 'fn' || f.kind.k !== 'fn') {
            const dataB = t.kind.k !== 'fn' ? t : f;
            return this.err('ErrArg', e, `if mixte fonction/donnée : les deux branches d'un if-fonction sont des fonctions — une branche est ${showKind(dataB.kind)} (appliquer la fonction dans SA branche, ou sélectionner entre deux fonctions)`);
          }
          return synth(FN, { fn: { fk: 'sel', cond: cnd, t: t.fn as FnVal, f: f.fn as FnVal }, ...(cnd.live === true ? { live: true } : {}) });
        }
        // P1-d (D-D1) : if-de-CONFIGS — le data se joint par le join record EXISTANT,
        // chaque champ-fonction devient un sel{cond} PAR CHAMP (cond partagée). Un if
        // MIXTE config/non-config ou à ensembles de champs-fn DIFFÉRENTS est refusé
        // NOMMÉ (fail-closed — jamais un record qui perd ses fonctions en silence).
        if ((t.fnFields !== undefined || f.fnFields !== undefined) && !t.poison && !f.poison) {
          const tk = [...(t.fnFields?.keys() ?? [])].sort();
          const fk2 = [...(f.fnFields?.keys() ?? [])].sort();
          if (tk.join(',') !== fk2.join(',')) {
            return this.err('ErrArg', e, `if de records de config : les deux branches portent les MÊMES champs-fonction — vu {${tk.join(', ')}} et {${fk2.join(', ')}} (fns D-D1 ; aligner les configs, ou appliquer les fonctions dans leurs branches)`);
          }
          const jb0 = this.joinBranches({ ...t, fnFields: undefined }, { ...f, fnFields: undefined }, e, 'les deux branches du if'); // data-seul : le sel par champ fait les fns (fixJOIN2)
          if (jb0.poison) return jb0;
          const selF = new Map<string, FnVal>();
          for (const k of tk) selF.set(k, { fk: 'sel', cond: cnd, t: (t.fnFields as ReadonlyMap<string, FnVal>).get(k) as FnVal, f: (f.fnFields as ReadonlyMap<string, FnVal>).get(k) as FnVal });
          return { ...jb0, fnFields: selF, ...(cnd.live === true ? { live: true } : {}) };
        }
        const jb = this.joinBranches(t, f, e, 'les deux branches du if');
        // R7 F-1 (jumeau donnée du canal ANN) : à cond CONST, le live ne ride que de la
        // branche PRISE — un live() en branche MORTE ne badge plus le sink (le type et les
        // diagnostics du code mort restent) ; cond-na : seul le live de la cond ride.
        const cvIf = cnd.cv;
        if (!jb.poison && cvIf !== undefined) {
          const liveTaken = Number.isNaN(cvIf) ? false : (cvIf !== 0 ? t : f).live === true;
          return { ...jb, live: liveTaken || cnd.live === true || undefined };
        }
        // #8 (T7-item8, extension fail-closed du jumeau §3b) : une CONDITION « en formation »
        // SÉLECTIONNE la valeur → le résultat en dépend barre-à-barre — sans ce ride,
        // `sma(live(c) ? a : b, n)` lavait le taint (trou pare-feu).
        return cnd.live && !jb.poison ? { ...jb, live: true } : jb;
      }
      case 'Coalesce': {
        const a = this.synthExpr(e.lhs, env);
        const b = this.synthExpr(e.rhs, env);
        // R24-AUDIT : le remède-na sur un DÉCIMAL est rejeté à l'INFER (miroir exact du belt
        // lowering) — en DÉFAUT DE KNOB le lowering ne tourne jamais : le jumeau
        // input(nz(1.50d, 2.50d)) compilait sans AUCUN diagnostic (5e variante de la famille
        // R12/R13 « le knob court-circuite le lowering »).
        // LHS décimal = remède-sur-décimal (ErrArg, message du belt) ; défaut décimal SEUL =
        // un MIX que le join diagnostique déjà en ErrRepr (toujours à l'infer — pas de trou).
        if (isDecKind(a.kind)) {
          return this.err('ErrArg', e, '?? sur un décimal — un décimal est un scalaire par-run (jamais na) en ANALYSE (A11)');
        }
        return this.joinBranches(a, b, e, 'x ?? défaut', 'rhs');
      }
      case 'Let': {
        const v = this.synthFnCapable(e.value, env); // P1-a fns : RHS fn-capable (réf-de-def nue liable, §2.1)
        const inner = new Env(env);
        if (e.pat.tag === 'ident') inner.bind(e.pat.name, v);
        else this.destructure(e.pat.fields, v, e, inner);
        const outLet = this.synthFnCapable(e.body, inner); // R2 F-4 : la QUEUE d'un let est fn-capable (`let z = 1 in dbl`)
        // P1-d.2 (refus de SORTIE v1, miroir bloc) : un let ne REND pas une config.
        if (outLet.fnFields !== undefined && !outLet.poison) {
          return this.err('ErrArg', e, `un let ne rend pas un record de config (v1) — lier la config au module (fns D-D1)`);
        }
        return outLet;
      }
      case 'Binary': {
        const spine: Array<Extract<Expr, { kind: 'Binary' }>> = [];
        let cur: Expr = e;
        while (cur.kind === 'Binary') { spine.push(cur); cur = cur.lhs; }
        let acc = this.synthExpr(cur, env);
        for (let i = spine.length - 1; i >= 0; i--) {
          const b = spine[i];
          acc = this.combineBinary(b, acc, this.synthExpr(b.rhs, env));
          this.nodeAnn.set(b, acc); // chaque préfixe est un nœud annoté
        }
        return acc;
      }
      case 'Not': {
        // synthèse UNIQUE (le checkAgainst historique re-synthétisait — un seul appel pour
        // pouvoir relever la colonne sans double-diagnostic), sémantique scalaire INTACTE :
        // poison/bot satisfont vacuement, ≤lossy avertit, incoercible → ErrArg.
        const v = this.synthExpr(e.operand, env);
        if (!v.poison && v.kind.k === 'vec') {
          // [ColLift] §2.4 : not Col<signal>[N] → Col<signal>[N] — récursif en profondeur
          // (vec<vec>, miroir de Neg ; revue S2 r1 M2), élément ⊥ traverse en valeur
          return this.notLiftSynth(e, v);
        }
        if (!v.poison && v.kind.k !== 'bot') {
          const t = leq(v.kind, SIGNAL);
          if (t === 'lossy') this.warn('WarnLossy', e.operand, `coercition avec perte ${showKind(v.kind)} → ${showKind(SIGNAL)}`);
          if (t === false) this.err('ErrArg', e.operand, `not attend un signal — reçu ${showKind(v.kind)}`);
        }
        return synth(SIGNAL, { live: v.live }); // #8 §3b (extension fail-closed) : not live(sig) reste formant — sinon alert(not live(x)) lavait le taint
      }
      case 'Neg': {
        const v = this.synthExpr(e.operand, env);
        if (v.poison || v.kind.k === 'bot') return v;
        // [ColLift] §2.4 : −Col se relève élément-par-élément (la négation EST l'algèbre B,
        // −x ≡ 0−x, loi métamorphique préservée en PROFONDEUR : vec<vec> récursé comme 0−x
        // le fait via colLift ; un élément ⊥ traverse — na in → na out, miroir du scalaire ;
        // revue S2 r1 M2). Verdict scalaire calculé UNE fois, intervalle osc nié par élément.
        if (v.kind.k === 'vec') return this.negLiftSynth(e, v);
        return this.negSynth(e, v);
      }
      case 'Call': return this.call(e, env);
      case 'Index': {
        const r = this.synthExpr(e.receiver, env);
        const i = this.synthExpr(e.index, env);
        if (r.poison) return r;
        if (r.kind.k === 'vec') {
          // [Index] — bounded receiver ⇒ total even with a runtime index; out-of-bounds → na
          if (i.kind.k !== 'bot' && !i.poison && leq(i.kind, NUM) === false) {
            return this.err('ErrArg', e, `l’indice d’un vec est ordinal (num) — reçu ${showKind(i.kind)}`);
          }
          this.warnOrdinalStrip(e, i.kind, `l'indice d'un vec`); // A14-R6 §2
          // #8 (T7-item8 §3b) : pick pointwise d'un élément — la provenance live RIDE (receveur
          // OU indice ; edge exotique consigné §3h, PROPAGÉ fail-closed, jamais droppé)
          return synth(r.kind.el, { maybeNa: true, live: r.live || i.live || undefined }); // hors-borne → na (§3.2.5)
        }
        if (isScalar(r.kind)) {
          // [Delay] — const-nat ≥ 0 required
          if (i.poison) return synth(r.kind, { maybeNa: true }); // anti-cascade : la racine a déjà son message
          // #8 pare-feu (T7-item8 §3c-3) : e[n] lit l'historique CONFIRMÉ — un flux « en
          // formation » retardé = repaint (`live(e)[n]` rejeté ; `live(e[n])` reste légal).
          if (r.live) return this.err('ErrFirewall', e, `un signal live() ne peut pas être retardé — e[n] lit l'historique confirmé (repaint, §3.2.5) ; tag après : live(e[n])`);
          // #8 : l'INDICE live — live() PRÉSERVE cv (κ inchangé, §3a), donc live(2) PASSERAIT la
          // gate const : rejet EXPLICITE fail-closed (le design §3c-3 attend ce refus — sa note
          // « tombe en ErrTotal » supposait un cv absent, faux par construction).
          if (i.live) return this.err('ErrFirewall', e, `le délai e[n] exige un n du plan CONFIRMÉ — un indice live() (en formation) est rejeté (§3.2.5)`);
          // A14 : un délai est un COMPTE nu de barres — une MESURE const-foldée (unit.m(2)
          // porte cv=2) ne doit jamais passer pour un naturel (le miroir barres≠durée)
          if (measOfKind(i.kind)) return this.err('ErrDim', e, `le délai e[n] est un COMPTE nu de barres — reçu ${showKind(i.kind)} (meas.value si le nombre est voulu)`);
          if (i.cv === undefined) return this.err('ErrTotal', e, 'le délai e[n] exige un n constant (const-foldé)');
          if (i.cv < 0) return this.err('ErrCausal', e, `e[${i.cv}] lit le FUTUR — un délai est ≥ 0 (no-repaint par construction)`);
          if (!Number.isInteger(i.cv)) return this.err('ErrTotal', e, `e[${i.cv}] — un délai est un naturel (const-nat)`);
          if (i.cv > this.nMax) return this.err('ErrTotal', e, `délai e[${i.cv}] > N_max (${this.nMax}) — un ring de délai est un tampon borné (§3.2.7)`);
          // R24-AUDIT : un délai n ≥ 1 sur un DÉCIMAL fabrique une SÉRIE (na de warm-up) — or
          // un décimal est un SCALAIRE PAR-RUN (A11). L'infer acceptait, le lowering émettait
          // un nœud dec SURVIVANT (batch « op dec non interprété », wasm « dag forgé ») et le
          // DÉFAUT DE KNOB compilait sans AUCUN diagnostic (4e variante de la famille
          // R12/R13 « le knob court-circuite le lowering »). [0] = identité, reste légal.
          if (i.cv > 0 && isDecKind(r.kind)) {
            return this.err('ErrArg', e, `délai e[${i.cv}] sur un décimal — un décimal est un scalaire PAR-RUN (A11), pas une série ; convertir avec toFloat`);
          }
          this.trackLen(i.cv);
          // A14 §4 : measAffine PRÉSERVÉ à travers le délai (un pending retardé reste la même
          // combinaison — la normalisation λ aval reste possible, jamais un échappement quantity)
          // R75-Z2 : le canal PRIX ride AUSSI (miroir [At]) — le combo retardé EST le combo des
          // opérandes retardés ; sans lui, (s.high+s.low)[1]/2 renaissait quantity NU (tag dissous)
          return synth(r.kind, { maybeNa: true, affine: r.affine, measAffine: r.measAffine ?? undefined }); // warm-up: e[n] vaut na sur les n premières barres
        }
        if (r.kind.k === 'top' || r.kind.k === 'bot') return r;
        return this.err('ErrArg', e, `[..] s’applique à un vec (lecture) ou à un flux scalaire (délai) — reçu ${showKind(r.kind)}`);
      }
      case 'Member': {
        // CANVAS-only host members (U7/U8): bar.isLast / chart.lastBar
        if (e.receiver.kind === 'Ident' && ((e.receiver.name === 'bar' && e.field === 'isLast') || (e.receiver.name === 'chart' && e.field === 'lastBar'))) {
          if (!this.presentationAllowed()) {
            return this.err('ErrFirewall', e, `« ${e.receiver.name}.${e.field} » est CANVAS-only (la barre en formation repaint) — l'ANALYSE lit l'unité CLÔTURÉE (§3.2.5/E1)`);
          }
          return synth(e.field === 'isLast' ? SIGNAL : BARINDEX);
        }
        // namespace member (math.log…) referenced without a call — S3.1a (trou pré-existant
        // S2 exposé par les ctor-ns) : un TYPE UTILISATEUR homonyme (variant Map { A | B })
        // garde le nom (doctrine R2 F6, miroir de la garde d'appel) — la position
        // membre-nullaire-qualifié `Map.A` cède au chemin [CtorQual] ci-dessous.
        // #14b H-b : la garde ENV manquait ICI (trou PRÉ-EXISTANT, symétrique de S3.1a côté
        // types) — `let tree = { a: 5 } in tree.a` / `let Map = … in Map.a` rendaient déjà
        // « est une fonction » sur un accès de CHAMP parfaitement valide, alors que le chemin
        // d'APPEL, lui, cédait le nom (nsReceiverLive). On unifie sur CE prédicat : les noms
        // qui se déclarent ombrables (Map/Set/Tree/Deque/tree/color) cèdent des DEUX côtés ;
        // les minuscules historiques (math/vec/stat/fmt/time/decimal) gardent leur précédence
        // INCONDITIONNELLE, inchangée. Sans quoi `color` — nom de liaison naturel — aurait
        // apporté cette régression à une identité très commune.
        if (e.receiver.kind === 'Ident' && NAMESPACES[e.receiver.name]
          && !this.types.variants.has(e.receiver.name) && !this.types.records.has(e.receiver.name) && !this.types.aliases.has(e.receiver.name)
          && this.nsReceiverLive(e.receiver.name, env)) {
          return this.err('ErrArg', e, `« ${e.receiver.name}.${e.field} » est une fonction — il manque ses arguments`);
        }
        // qualified ctor T.C ([CtorQual])
        if (e.receiver.kind === 'Ident' && this.types.variants.has(e.receiver.name)) {
          const c = this.ctors.get(`${e.receiver.name}.${e.field}`);
          if (!c) return this.err('ErrField', e, `« ${e.field} » n’est pas un constructeur de ${e.receiver.name}`);
          if (c.payload.length > 0) return this.err('ErrArg', e, `le constructeur « ${e.field} » attend ${c.payload.length} argument(s)`);
          return synth(this.types.variants.get(c.variant) ?? TOP);
        }
        // P1-c c.2 (D-C2/M5) : le PRÉLUDE stdlib en position VALEUR — le DERNIER recours :
        // hier, un receveur-Ident NI lié NI def NI ctor NI type NI namespace tombait en
        // projection sur un ErrUnbound — la résolution ne s'insère QU'À ce point (aucune
        // capture d'un nom existant ; back-compat prouvée par différentiel). Hit ⇒ la
        // réf-de-def du prélude (le patron EXACT de synthFnCapable — FN à valeur statique,
        // l'effacement pré-DAG ride tout ce qui existe) ; miss ⇒ refus NOMMÉ qui liste les
        // membres (la source flux EST la doc, D-C1).
        if (e.receiver.kind === 'Ident' && this.stdlibReceiver(e.receiver.name, env)) {
          const ent = stdlibLookup(e.receiver.name, e.field);
          if (ent !== undefined) return synth(FN, { fn: { fk: 'def', def: ent.def } });
          return this.err('ErrUnbound', e, `« ${e.receiver.name}.${e.field} » n'est pas dans le prélude ${e.receiver.name} (membres : ${stdlibNsMembers(e.receiver.name).join(', ')})`);
        }
        const r = this.synthExpr(e.receiver, env);
        if (r.poison || r.kind.k === 'top' || r.kind.k === 'bot') return r;
        // P1-d (D-D1) : la projection d'un CHAMP-FONCTION d'un record de config rend le
        // FN-synth (valeur statique intacte — cfg.cmp est un comparateur première-classe).
        // b46-F-1 ≡ c32-F-1 (fixF1/fixFACE3, convergents) : le 3e LECTEUR du carve-out —
        // unit/meas sont réservés au DISPATCH NU aux TROIS lectures (rung, dag-VALEUR,
        // et CETTE position-VALEUR) : l'Ident NU réservé ne projette pas le champ-fn
        // (sinon infer CLEAN ∧ dag null — 36 miroirs rompus, message menteur).
        // b47-F-3 ≡ c33-F-4 (fixMSG) : le refus du réservé NOMME LA RÉSERVE — « champ
        // absent » d'un champ qu'il énumérait était auto-contradictoire, et SafeNav
        // prescrivait la forme refusée.
        if (r.fnFields !== undefined && e.receiver.kind === 'Ident' && isReservedNs(e.receiver.name) && r.fnFields.get(e.field) !== undefined) {
          return this.err('ErrField', e, `« ${e.receiver.name} » est RÉSERVÉ au dispatch d'unités/mesures (A14) : « ${e.receiver.name}.${e.field} » NE projette pas le champ-fonction de votre record de config — écrire « (${e.receiver.name}).${e.field} » (voie config) ou lier la config à un autre nom`);
        }
        if (r.fnFields !== undefined) { // b48-F-1 ≡ c34-F-1 (fixDEAD) : le carve-out unit/meas est PORTÉ par le refus nommé ci-dessus (fixMSG) — un Ident nu réservé à champ-fn n'atteint JAMAIS cette ligne (équivalence prouvée par les REPRO b-48/c-34/b-49 — jamais de compte ici)
          const fv = r.fnFields.get(e.field);
          if (fv !== undefined) return synth(FN, { fn: fv });
        }
        if (r.kind.k === 'record') {
          const f = r.kind.fields.find((x) => x.name === e.field);
          if (!f) {
            // P1-d : le remède NOMME les deux familles si le record est une config
            const rsvName = e.receiver.kind === 'Ident' && isReservedNs(e.receiver.name) ? e.receiver.name : null; // c35-F-2 (fixHINT) : sur un RÉSERVÉ, le hint dit la voie VIVANTE
            const hint = r.fnFields !== undefined ? ` ; champs-fonction${rsvName !== null ? ` (atteignables par « (${rsvName}).champ » — le nom nu réserve ses champs-FONCTION au dispatch d'unités/mesures — les champs DATA se projettent normalement)` : ''} : ${[...r.fnFields.keys()].join(', ')}` : '';
            return this.err('ErrField', e, `champ « ${e.field} » absent de ${showKind(r.kind)}${hint}`);
          }
          // un champ d'un record potentiellement na est lui-même potentiellement na (§3.2.5)
          return synth(f.kind, {
            ...(f.kind.k === 'dim' && f.kind.pt ? { affine: { lam: 1, dim: f.kind.dim, ...(f.kind.asset !== undefined ? { asset: f.kind.asset } : {}) } } : {}), // R73-Z2
            maybeNa: r.maybeNa,
            live: r.live, // #8 §3b : approximation record-ENTIER (miroir maybeNa) — un champ d'un record formant est formant
          });
        }
        return this.err('ErrField', e, `projection .${e.field} sur un non-record (${showKind(r.kind)})`);
      }
      case 'SafeNav': {
        const r = this.synthExpr(e.receiver, env);
        if (r.poison || r.kind.k === 'top' || r.kind.k === 'bot') return r;
        if (r.kind.k === 'record') {
          // P1-d.3 (b44-F-6b) : le message VRAI sur un champ-FONCTION — « cmp absent »
          // mentait (cmp EST dans la config) ; la projection fn passe par `.` (une
          // config n'est jamais na — ?. n'a pas de sens dessus).
          if (r.fnFields?.has(e.field)) {
            // b48-F-3 ≡ c34-F-2 (fixSN) : sur un récepteur RÉSERVÉ, « . » est refusé
            // depuis d.6 (fixMSG) — la prescription générique enchaînait 2 refus.
            if (e.receiver.kind === 'Ident' && isReservedNs(e.receiver.name)) {
              return this.err('ErrField', e, `« ${e.receiver.name} » est RÉSERVÉ au dispatch d'unités/mesures (A14) : ni « ${e.receiver.name}?.${e.field} » ni « ${e.receiver.name}.${e.field} » ne projettent le champ-fonction de votre record de config — écrire « (${e.receiver.name}).${e.field} » (voie config) ou lier la config à un autre nom`);
            }
            return this.err('ErrField', e, `« ${e.field} » est un champ-FONCTION du record de config — projeter avec « . »${e.receiver.kind === 'Ident' ? ` : ${e.receiver.name}.${e.field}` : ''} (?. est le court-circuit na, une config n'est jamais na)`);
          }
          const f = r.kind.fields.find((x) => x.name === e.field);
          if (!f) {
            const rsvNameS = e.receiver.kind === 'Ident' && isReservedNs(e.receiver.name) ? e.receiver.name : null; // c35-F-2 (fixHINT)
            const hintS = r.fnFields !== undefined ? ` ; champs-fonction${rsvNameS !== null ? ` (atteignables par « (${rsvNameS}).champ » — le nom nu réserve ses champs-FONCTION au dispatch d'unités/mesures — les champs DATA se projettent normalement)` : ''} : ${[...r.fnFields.keys()].join(', ')}` : '';
            return this.err('ErrField', e, `champ « ${e.field} » absent de ${showKind(r.kind)}${hintS}`);
          }
          return synth(f.kind, { maybeNa: true, live: r.live }); // court-circuit na (§4.6.2) ; #8 §3b : la provenance live ride (∪ le maybeNa:true existant)
        }
        return this.err('ErrField', e, `?.${e.field} sur un non-record (${showKind(r.kind)})`);
      }
      case 'Clock': {
        const r = this.synthExpr(e.receiver, env);
        if (r.poison) return r; // [At] est un éliminateur comme Index/Member — l'anti-cascade tient
        // P1-a fns (R5 F-4) : [At] est KIND-PRESERVING — il recopiait `kind fn` en PERDANT
        // la valeur statique (I1 rompu : « z est lié à une DONNÉE (fn) », auto-contradictoire).
        // P1-d : une config sous @ = matérialisation refusée (avant le refus fn)
        if (r.fnFields !== undefined && !r.poison) return this.err('ErrArg', e, configRefusalMsg(r.fnFields, '« @ »'));
        // Le refus NOMMÉ promis par D-A8 pour `@` :
        if (r.kind.k === 'fn') {
          return this.err('ErrArg', e, `« @ » sur une valeur-FONCTION — l'horloge échantillonne des SÉRIES (fns §7.2) ; appliquer d'abord : f(…) @ clock`);
        }
        // #8 pare-feu (T7-item8 §3c-4) : resampler une SÉRIE « en formation » lit l'historique
        // par bucket = repaint ; tag après : live(e @ clk). (DISTINCT du CLOCK live ci-dessous.)
        if (r.live) return this.err('ErrFirewall', e, `resampler une série live() (… @ clock) lit l'historique par bucket — repaint (§3.2.5) ; tag après : live(e @ clock)`);
        // #8 ALLOW (§3d) : un CLOCK live (`e @ live(tf("1h"))`) = la route own-HTF SANCTIONNÉE
        // (bucket en formation) — JAMAIS rejetée ; le RÉSULTAT porte live (routage runtime
        // forming-bucket = #8.2 flag DAG + #8.3b ; ici on ne fait que TYPER + propager). Un
        // opérande tag:'ref' (@ tf nu, non enveloppé) n'est jamais live.
        let clkLive: boolean | undefined;
        if (e.operand.tag === 'ref' && e.operand.name === 'live' && e.operand.args !== null && !this.defs.has('live')) {
          // #8 §3d (réalité de grammaire) : la forme NUE `e @ live(tf("1h"))` parse en
          // ref{name:'live', args} (clockOperand : IDENT(args) = ref, seul `@ (expr)` est un
          // expr) — le design supposait expr-only ; on ROUTE le ref-forme vers le host-symbol
          // (même arité, même clock-check). Un `def live` utilisateur garde la main sur le nom
          // (fall-through vers le chemin ref historique — les defs n'y résolvent pas, inchangé).
          if (e.operand.args.length !== 1) {
            this.err('ErrArg', e, 'live(e) attend UN argument — il tague une analyse « en formation » (frontière formante, §3.2.5)');
          } else {
            const c = this.synthExpr(e.operand.args[0].value, env);
            if (!c.poison && !kindEq(c.kind, CLOCK)) this.err('ErrArg', e, `@ attend un clock — reçu ${showKind(c.kind)}`);
            clkLive = true; // la route own-HTF sanctionnée : le résultat PORTE live
          }
        } else if (e.operand.tag === 'ref') {
          const sig = BUILTINS[e.operand.name];
          if (!sig || !kindEq(sig.ret(null, []), CLOCK)) {
            const local = env.lookup(e.operand.name);
            if (!local || !kindEq(local.kind, CLOCK)) {
              this.err('ErrArg', e, `@ attend un clock (tf/renko/pnf/range ou une valeur clock) — « ${e.operand.name} »`);
            } else {
              clkLive = local.live; // #8 §3d : un clock BIND-é live (`c = live(tf(…)) ; e @ c`) arrive en tag:'ref' NU — propagé fail-closed
            }
          }
        } else if (e.operand.tag === 'expr') {
          const c = this.synthExpr(e.operand.expr, env);
          if (!c.poison && !kindEq(c.kind, CLOCK)) this.err('ErrArg', e, `@ attend un clock — reçu ${showKind(c.kind)}`);
          clkLive = c.live;
        }
        return synth(r.kind, { affine: r.affine, measAffine: r.measAffine ?? undefined, maybeNa: r.maybeNa, live: clkLive || undefined }); // [At] kind-preserving (na provenance comprise) ; #8 §3d : le clock live PORTE le résultat own-HTF
      }
      case 'With': {
        const r = this.synthExpr(e.receiver, env);
        if (r.poison || r.kind.k === 'top' || r.kind.k === 'bot') return r;
        if (r.kind.k !== 'record') return this.err('ErrField', e, `with s’applique à un record — reçu ${showKind(r.kind)}`);
        let anyNa = !!r.maybeNa;
        let anyLiveW = !!r.live; // #8 §3b : jumeau live du anyNa (record-builder)
        const seenW = new Set<string>();
        for (const f of e.fields) {
          if (seenW.has(f.name)) {
            this.err('ErrField', f, `étiquettes distinctes requises — champ « ${f.name} » répété dans le with`);
            continue;
          }
          seenW.add(f.name);
          // P1-d (D-D2, borne v1 consignée) : l'update d'un CHAMP-FONCTION est refusé
          // NOMMÉ — l'update fonctionnel attend un besoin réel ; les data-fields d'une
          // config se mettent à jour normalement (les fnFields RIDENT le résultat).
          if (r.fnFields?.has(f.name)) {
            this.err('ErrArg', f, `with ne met pas à jour un champ-FONCTION (v1) — « ${f.name} » est un champ-fonction du record de config (reconstruire la config : {…, ${f.name}: nouvelleFn})`);
            continue;
          }
          const fk = r.kind.fields.find((x) => x.name === f.name);
          if (!fk) {
            this.err('ErrField', f, `champ « ${f.name} » absent de ${showKind(r.kind)} — with ne crée pas de champ`);
            continue;
          }
          const v = this.synthExpr(f.value, env);
          // P1-d.2 (c29-F-2, fixWITH) : le with est L'AUTRE record-builder — même refus
          // d'imbrication que [RecordLit] (rr with {a: cfg} nichait une config BLANCHIE :
          // leq(record{data} ≤ record{data}) passait, les fns droppées en silence).
          if (v.fnFields !== undefined && !v.poison) {
            this.err('ErrArg', f.value, `un record de config ne s'imbrique pas dans un record (v1) — aplatir les champs-fonction au niveau du record de config (fns §2.1/D-D1)`);
            continue;
          }
          // A14 §4 + R75-Z2 : jamais un pending figé en champ — le with est un record-builder
          // comme [RecordLit] mais SES champs n'avaient AUCUN des deux gates (la porte
          // coercibilité laissait passer quantity→quantity : mesure ET prix taggé filaient nus)
          const pendW = this.measPendingOf(v);
          if (pendW) { this.errMeasPending(f.value, pendW.lam); continue; }
          const ppW = this.pxPendingOf(v);
          if (ppW) { this.errPxPending(f.value, ppW); continue; }
          anyNa = anyNa || !!v.maybeNa || v.kind.k === 'bot';
          anyLiveW = anyLiveW || !!v.live; // #8 §3b
          const ft = (v.poison || v.kind.k === 'bot') ? 'safe' : leq(v.kind, fk.kind);
          // [Sub] : ≤lossy (effacement D→quantity) ⇒ WarnLossy (comme ctor/applySig) — bord non câblé (revue owner)
          if (ft === 'lossy') this.warn('WarnLossy', f, `coercition avec perte ${showKind(v.kind)} → ${showKind(fk.kind)}`);
          if (ft === false) {
            // A14-R4 : la 4ᵉ route [Sub]/≤num — le fix R3 n'en câblait que 3 (même helper SSOT)
            if (!this.errPointAtBareNum(f, v, fk.kind)) this.err('ErrArg', f, `champ « ${f.name} » : ${showKind(v.kind)} n’est pas coercible vers ${showKind(fk.kind)}`);
          }
        }
        return synth(r.kind, { maybeNa: anyNa || undefined, live: anyLiveW || undefined, ...(r.fnFields !== undefined ? { fnFields: r.fnFields } : {}) }); // kind-preserving [With] (provenances na ET live comprises ; P1-d : les fnFields d'une config RIDENT — data-update seul)
      }
      case 'Input': {
        const d = e.def;
        let base: Synth;
        let identDefVal: number | undefined = undefined; // #13-Ident : valeur const d'un défaut Ident (capturée AVANT le strip cv :1027), pour les checks plage/plancher — sinon `k=5; input(k,7)` sautait le warning que `input(5,7)` émet (référentiel)
        // un défaut LITTÉRAL non-fini (`input(1e400)` → Number(±Infinity) via lexer) est invalide — ferme
        // le contrat de f67e4621 (le calculé `input(1e308*10)` reste Binary non-foldé → rejeté à 998 ;
        // le littéral débordé échappait au garde Number.isFinite qui ne vit que dans la branche Binary).
        if (d.kind === 'Number') base = Number.isFinite(d.value) ? synth(LIT) : this.err('ErrArg', d, `défaut d'input non-fini (${d.value}) — un défaut doit être un nombre fini`); // runtime-adjustable: NOT const-folded
        else if (d.kind === 'Dec') base = { ...this.synthExpr(d, env), decVal: undefined, dec: undefined }; // R10-Z6 : le case 'Dec' émet [ErrRepr] si le littéral est hors domaine (scale/i128 — dont l'ex-« non-fini » 1e400d) : l'erreur RACINE, au site, bind ≡ littéral. decVal/dec STRIPPÉS — un knob décimal n'est PAS const-folable en aval (jumeau du strip cv ; le plancher local lit defRaw)
        else if (d.kind === 'Bool') base = synth(SIGNAL);
        else if (d.kind === 'String') base = synth(STRING);
        else if (d.kind === 'List') {
          // H10/H11 : une énum = liste NON VIDE d'étiquettes string DISTINCTES (comme record/with/variantDecl) —
          // `input([])` (variant{} inhabité) et `input(["a","a"])` (variant{a|a}, match ambigu en aval) passaient.
          const names = d.items.every((x) => x.kind === 'String') ? d.items.map((x) => (x as { value: string }).value) : null;
          if (names === null) base = this.err('ErrArg', d, 'input([...]) : une énumération est une liste d’étiquettes string');
          else if (names.length === 0) base = this.err('ErrArg', d, 'input([]) : une énumération exige au moins une étiquette');
          else if (new Set(names).size !== names.length) base = this.err('ErrArg', d, 'input([...]) : étiquettes d’énumération dupliquées — distinctes exigées');
          else base = synth({ k: 'variant', name: null, ctors: names.map((name) => ({ name, payload: [] })) });
        }
        else {
          // défaut = Ident OU EXPR CALCULÉE (Call/Binary/Member/…) — jugé sur le KIND RÉSOLU + la PROVENANCE, jamais la
          // forme AST. RÉFÉRENTIEL TOTAL : `input(<expr>)` ≡ `x = <expr>; input(x)` — le littéral calculé passe par le
          // MÊME chemin synthExpr+H8 que son bind (plus de dispatch-else asymétrique qui rejetait `input(ema(…))`/`input(1+1)`
          // alors que leur bind passait). synthExpr synthétise tout ; H8 filtre.
          base = this.synthExpr(d, env);
          identDefVal = base.kind.k === 'lit' ? (base.cv ?? base.decVal) : undefined; // valeur const capturée AVANT le strip cv/cvMax, SEULEMENT si résolu en `lit` : un Number-bind porte `cv`, un Dec-bind (`k=1.5d`) porte `decVal` (#13-Ident/B — clos ici, plancher/overflow marchent). Le garde `lit` évite qu'un bool (signal cv=0/1) ou pct (ratio cv=0.5) cascade un plancher PARASITE (message menteur « défaut 1 » pour `true`) — miroir inverse de #12 (les bornes testent le kind AST pour ne pas avaler ce cv)
          // H8 : un défaut doit RÉSOUDRE à un kind ADMISSIBLE (§3.2.4c) : nombre const (lit), booléen (signal), string,
          // énum (variant), horloge (clock), OU une SOURCE-FEUILLE price/volume/time. Jugé sur le KIND RÉSOLU **+ la
          // PROVENANCE `isSource`** (posée aux HOST_REFS close/open/high/low/hl2/hlc3/ohlc4/volume/time :830, survit aux
          // binds) : un dim CALCULÉ de MÊME kind (ema/(high+low)/2/close-open → PRICE ; span/durée) N'a PAS isSource →
          // rejeté comme son littéral (l'UI d'input ne sélectionne qu'une source-feuille, pas une formule). color/record/
          // osc/ratio/num/quantity aussi. `top` (défaut DÉJÀ en erreur) skippé — pas de double ; `bot`(=na) REJETÉ (F2).
          const bk = base.kind.k;
          const ok = bk === 'lit' || (base.kind.k === 'dim' && this.sourceSynths.has(base)) || bk === 'clock' || bk === 'signal' || bk === 'string' || bk === 'variant' || bk === 'top';
          if (!ok) base = this.err('ErrArg', d, `défaut d'input de kind « ${bk} » invalide — un défaut est un nombre const, un booléen, une source-feuille (price/volume/time), une string, une énum ou une horloge (§3.2.4c)`);
          // OVERFLOW-BIND : un bind Number débordé (`k=1e400` → cv=Infinity via :802) résout en `lit` mais échappait au
          // garde de finitude que le LITTÉRAL applique (:1006 `input(1e400)`→ErrArg). Miroir → référentiel `input(k)≡input(<lit>)`.
          else if (identDefVal !== undefined && !Number.isFinite(identDefVal)) base = this.err('ErrArg', d, `défaut d'input non-fini (${identDefVal}) — un défaut doit être un nombre fini`);
          // R32-Z6 : PAS de gate « lit sans cv » ici — le produit na-arithmétique post-strip
          // (`input(na + 5.0, …)`, plus de fantôme cv) rejoint la famille « défaut CALCULÉ =
          // P2+ » (vif = unsup lowering « input non-numérique », bind mort compile — doctrine),
          // ≡ `input(math.abs(-5))`. Une gate maybeNa ici sur-rejetterait l'index-provenance
          // (`input(decVec[0])` : maybe-na, valeur réelle NON-na) avec un message menteur, et
          // le knob-de-knob (lit sans cv SANS provenance na) doit rester légal.
          // FUITE RÉFÉRENTIELLE (revue observateurs) : un défaut Ident CONST (`k=5; input(k)`) HÉRITAIT `cv`/`cvMax`/`decVal`
          // du bind, alors qu'un `input(5)` littéral les STRIP (:1006, « runtime-adjustable »). Un knob est runtime-
          // ajustable → il ne DOIT PAS être const-folable en aval (delay `close[k]`, capacité `window`, borne `count`, borne
          // OU défaut d'un AUTRE input). `decVal` = le jumeau DÉCIMAL (`k=input(1.5d)`) — sans son strip, un knob décimal
          // fuyait comme borne const (faux négatif) ET propageait un plancher const via combineBinary (`input(y+1d,3..200)`
          // rejeté « défaut 2.5 hors plage » = FAUX POSITIF sur code valide). identDefVal (:1039) est capturé AVANT ⇒ le
          // plancher LOCAL de CET input reste correct. On strip cv/cvMax/decVal pour tenir `input(k) ≡ input(5)` (kind/affine/poison conservés ; le spread `{...}` perd l'appartenance sourceSynths — CORRECT : un knob n'est PAS une source-feuille, `input(input(close))`→ErrArg).
          else base = { ...base, cv: undefined, cvMax: undefined, decVal: undefined, dec: undefined, sv: undefined }; // `dec` (T7a) et `sv` (T9) = les jumeaux de decVal : même strip, même raison (un knob n'est PAS const)
        }
        // H3 : la valeur numérique du défaut, comparable aux bornes — Number OU Dec (les autres kinds n'ont pas
        // de valeur à comparer). Les checks plage/plancher testaient `d.kind === 'Number'` seul → un défaut Dec
        // (`input(1.5d, 3..200)`) échappait aux deux. Dec porte sa valeur dans `.raw` (parseFloat tolère le suffixe).
        // F1 : `defVal` est FINI-seulement — un défaut non-fini est DÉJÀ rejeté ci-dessus (:1006 Number/:1007 Dec),
        // on ne cascade donc pas sa valeur (Infinity) dans les checks plage/plancher (une seule erreur, celle du défaut).
        const defRaw = d.kind === 'Number' ? d.value : d.kind === 'Dec' ? (parseDec((d as { raw: string }).raw) !== null ? parseFloat((d as { raw: string }).raw) : undefined) : identDefVal; // identDefVal couvre TOUT le général-else (Ident + expr CALCULÉE : bind, arithmétique décimale `0d-5.5d`→decVal) ; il reste undefined pour Bool/String/List (branches explicites qui ne le posent pas) donc leur plancher est bien sauté. R10-Z6 : un littéral Dec HORS DOMAINE (déjà [ErrRepr]) ne cascade pas sa valeur artefact (parseFloat) dans plage/plancher — une seule erreur, la racine
        const defVal = defRaw !== undefined && Number.isFinite(defRaw) ? defRaw : undefined;
        let loSeen: number | undefined; // P2.5 : lo déclaré (fini) — entre dans implicitLenHi (ceinture lo)
        for (const x of e.extras) {
          if (x.tag === 'extra') {
            const lo = this.synthExpr(x.value, env);
            const hi = x.rangeTo ? this.synthExpr(x.rangeTo, env) : null;
            // Follow-up #12 (+ revue sceau) : TOUTE borne d'input doit être un NOMBRE CONSTANT FINI. Le dag lit
            // `lo` de x.value INCONDITIONNELLEMENT (dag.ts:496 — même pour une borne LONE half-open `input(d, x)`)
            // et `hi` SEULEMENT en range (dag.ts:498) : on MIROITE ces deux lectures — `badLo` toujours, `badHi`
            // seulement si `x.rangeTo`. Une borne malformée (non-Number/non-finie) était droppée (→ knob non-borné,
            // le symptôme #12 d'origine), ou PIRE en lone : `input(5, 1e400)` landait `lo=Infinity` dans l'IR →
            // override clampé à Infinity (knob EMPOISONNÉ, runtime). Jugé sur le KIND RÉSOLU `lit` + la valeur
            // `cv ?? decVal` (ci-dessous) : rejette Bool/Pct/Span (kind ≠ lit malgré leur cv), admet Dec/bind/calculé
            // (référentiel). Signalé UNE fois par borne, sans cascader (`continue`). Une borne LONE BIEN
            // FORMÉE (`input(5, 7)`, un Number fini) reste acceptée (le `def<lo` half-open = wart séparé, #13).
            // Une borne = un NOMBRE CONST FINI, jugé sur le KIND RÉSOLU `lit` + la VALEUR `cv ?? decVal` (RÉFÉRENTIEL, comme
            // le défaut #13-Ident) : admet un Number/Dec LITTÉRAL, BIND, ou CALCULÉ (`1.5d`, `k=2`, `0d-5.5d`) ; rejette
            // bool/pct/span (kind ≠ `lit` même s'ils portent un cv — c'était la raison du test AST-only d'origine) et
            // non-const (close, kind ≠ lit). `decVal` couvre le décimal. Le dag lit lo/hi de l'AST (dag.ts) et unsupporte
            // les non-Number (P2+), donc un cvMax décimal ne sert qu'au check de totalité en infer (comparé à N_MAX).
            const loVal = lo.kind.k === 'lit' ? (lo.cv ?? lo.decVal) : undefined;
            const badLo = loVal === undefined ? 'un nombre constant' : !Number.isFinite(loVal) ? 'un nombre FINI' : null;
            if (badLo) this.err('ErrArg', x.value, `borne d'input invalide — ${badLo} est exigé (une borne de knob est connue à la compilation, §3.2.4c)`);
            let badHi: string | null = null;
            let hiVal: number | undefined;
            if (x.rangeTo && hi) {
              hiVal = hi.kind.k === 'lit' ? (hi.cv ?? hi.decVal) : undefined;
              badHi = hiVal === undefined ? 'un nombre constant' : !Number.isFinite(hiVal) ? 'un nombre FINI' : null;
              if (badHi) this.err('ErrArg', x.rangeTo, `borne HAUTE de plage d'input invalide — ${badHi} est exigé (une borne de knob est connue à la compilation, §3.2.4c)`);
            }
            if (badLo || badHi) continue; // borne malformée signalée : ne pas propager cvMax ni cascader
            if (loVal !== undefined) loSeen = loVal; // P2.5 : borne basse bien formée capturée
            if (hiVal !== undefined) base = { ...base, cvMax: hiVal }; // §3.2.4c: allocate the range hi (décimal via decVal)
            // §3.2.4c — une plage malformée fabrique une SOUS-allocation A13 en aval
            if (loVal !== undefined && hiVal !== undefined) {
              if (loVal > hiVal) this.err('ErrArg', x.value, `plage d'input inversée : ${loVal}..${hiVal} (lo ≤ hi exigé, §3.2.4c)`);
              else if (defVal !== undefined && (defVal < loVal || defVal > hiVal)) {
                this.err('ErrArg', e, `défaut d'input ${defVal} hors de la plage ${loVal}..${hiVal}`);
              }
            }
            // #13 : une borne LONE `input(d, lo)` est un PLANCHER (dag pose lo, pas de hi) — le défaut doit être ≥ lo,
            // comme une plage vérifie def ∈ [lo,hi]. Sinon clampé SILENCIEUSEMENT au runtime (asymétrie avec la plage).
            else if (hi === null && loVal !== undefined && defVal !== undefined && defVal < loVal) {
              this.err('ErrArg', e, `défaut d'input ${defVal} sous la borne inférieure ${loVal} (borne half-open)`);
            }
          }
        }
        // P2.5 (revue P3-B F1) : SANS hi déclaré, si ce knob alimente une LONGUEUR son plafond
        // RÉEL est implicitLenHi(def, lo) — le miroir exact de l'allocation wasm (resolveDag
        // effHi ; ceinture lo comprise). Posé ICI (seul site qui connaît def/lo) ; consommé
        // UNIQUEMENT par litNat→trackLen ⇒ maxLen manifeste/loader-gate juste (un pack
        // `input(14)` chargeait à maxLen=nMax : 10000/100000 — refus browser injustifié).
        if (base.cvMax === undefined) base = { ...base, lenHiImplicit: implicitLenHi(defVal ?? NaN, loSeen) };
        // #14 : une borne/plage exige un défaut NUMÉRIQUE (le knob = un nombre clampé à [lo,hi] / ≥ lo). Un
        // défaut bool (signal), source (price/dim), string, énum (variant) ou horloge portait une borne
        // SILENCIEUSEMENT (dénuée de sens sur un knob non-numérique). Seul `lit` (Number/Dec const) est numérique
        // ici — H8 rejette déjà EN AMONT le num non-const (→ top) ; skip top/bot (défaut déjà en erreur, ou `na`).
        if (e.extras.some((x) => x.tag === 'extra') && base.kind.k !== 'lit' && base.kind.k !== 'top' && base.kind.k !== 'bot') {
          this.err('ErrArg', e, `une borne d'input exige un défaut numérique — le défaut est de kind « ${base.kind.k} » (§3.2.4c)`);
        }
        if (e.extras.filter((x) => x.tag === 'extra').length > 1) {
          this.err('ErrArg', e, 'input : UNE seule plage lo..hi (§3.2.4c) — la seconde masquait la première');
        }
        // H2 : les args META (title:/group:/tooltip:/inline:) n'étaient JAMAIS validés (parsés puis droppés — aucun
        // lecteur de `tag==='meta'`). Ils doivent être ALLOWLISTÉS (§3.2.6 l.424), DISTINCTS, et de valeur STRING
        // LITTÉRALE (pas 'Interp' — miroir de present-override:76 qui rejette déjà un title interpolé). Avant : clé
        // inconnue (`wat:`), doublon (`title:…, title:…`) et valeur interpolée (`title:"a{close}b"`) passaient.
        const seenMeta = new Set<string>();
        for (const x of e.extras) {
          if (x.tag !== 'meta') continue;
          // A14 (units §3) : l'allowlist close des meta-heads GAGNE `unit` (le précédent
          // `currency:` d'asset-dynamic §2 — tête sémantique, grammaire metaArg gelée réutilisée)
          if (x.name !== 'title' && x.name !== 'group' && x.name !== 'tooltip' && x.name !== 'inline' && x.name !== 'unit') {
            this.err('ErrArg', x.value, `clé meta d'input inconnue « ${x.name} » — attendu title/group/tooltip/inline/unit (§3.2.6, units §3)`);
          } else if (seenMeta.has(x.name)) {
            this.err('ErrArg', x.value, `clé meta d'input « ${x.name} » dupliquée — une seule occurrence`);
          } else seenMeta.add(x.name);
          if (x.value.kind === 'Interp') this.err('ErrArg', x.value, `valeur meta d'input « ${x.name} » : une chaîne LITTÉRALE est exigée (pas interpolée)`);
        }
        // A14 [Input] (units §3) : `unit:"…"` mappe le kind de valeur vers meas[u] —
        // membership compile-checkée contre le catalogue ([ErrInput]) ; map déclarée
        // canonicalisée par LA règle de collision de l'algèbre (fold exact sur la valeur
        // décodée, appliqué par l'abaissement) ; nets DIMENSIONLESS et PUR-TEMPS rejetés
        // à l'entrée (les mêmes prédicats que l'algèbre — le mur fermé à chaque entrée).
        const unitMeta = e.extras.find((x) => x.tag === 'meta' && x.name === 'unit');
        if (unitMeta && unitMeta.tag === 'meta' && unitMeta.value.kind === 'String' && base.kind.k !== 'top') {
          if (base.kind.k !== 'lit' || base.kind.repr.r !== 'f64') {
            base = this.err('ErrInput', unitMeta.value, `unit: exige un défaut NUMÉRIQUE f64 — un input mesuré est un nombre dans l'unité déclarée (v1 ; decimal = re-quantize A11 explicite, post-v1)`);
          } else {
            const parsed = parseUnitMap(unitMeta.value.value);
            if ('err' in parsed) {
              base = this.err('ErrInput', unitMeta.value, `unit: ${parsed.err}`);
            } else {
              if (!foldIsId(parsed.fold)) this.recordMeasFold(e, { call: parsed.fold });
              base = { ...base, kind: measNum(parsed.tag), cv: undefined, cvMax: undefined, lenHiImplicit: undefined };
            }
          }
        }
        return base;
      }
      // P3-T1 : corps EXTRAITS en méthodes (tweenSigSynth/sceneSynth) — synthExprImpl est
      // LA frame de la récursion d'expressions (900-parens = ~2×900 activations) : chaque
      // local ajouté ici grossit CHAQUE frame et mange la marge de pile du test pass-3
      // (flaky famine-CPU caractérisé : sous contention, TurboFan n'a pas encore rétréci
      // les frames ignition). Les cas restent des délégations à ~zéro local.
      case 'TweenSig': return this.tweenSigSynth(e, env);
      case 'Match': return this.match(e, env);
      case 'List': {
        if (e.items.length === 0) return synth(vec(BOT, 0));
        let el: Kind = BOT;
        let poisoned = false;
        let fnElSeen = false; // R2 F-7 : dédup du refus fn-élément (une cause = un diagnostic)
        let anyLiveL = false; // #8 §3b : vec littéral — un élément formant marque la colonne (miroir record)
        let elAsset: import('./kinds.ts').AssetTag | undefined; // R113b : l'actif JOINT des éléments taggés
        for (const it of e.items) {
          const s = this.synthExpr(it, env);
          // P1-a fns (§7.2) : jamais une FONCTION en élément de vec — la matérialisation en
          // cellules indexées runtime est EXACTEMENT ce que le palier 2 (Reynolds) lèvera.
          // R2 F-7 : UNE cause = UN diagnostic ([f, f] émettait deux fois — anti-cascade ;
          // drapeau DÉDIÉ : un pend/px antérieur ne doit pas taire la cause fn, distincte).
          if (carriesFn(s) && !s.poison) {
            if (!fnElSeen) {
              if (s.fnFields !== undefined) this.err('ErrArg', it, configRefusalMsg(s.fnFields, 'un élément de vec'));
              else this.err('ErrArg', it, `un élément de vec ne porte pas de FONCTION (sélection runtime = palier 2, fns §7.2) — sélectionner par if-fonction, ou appliquer d'abord : f(…)`);
            }
            fnElSeen = true;
            poisoned = true;
            continue;
          }
          anyLiveL = anyLiveL || !!s.live; // #8 §3b (AVANT les continue — fail-closed)
          const pend = this.measPendingOf(s); // A14 §4 : jamais un pending figé en élément
          if (pend) { this.errMeasPending(it, pend.lam); poisoned = true; continue; }
          const ppl = this.pxPendingOf(s); // R75-Z2 : le jumeau prix taggé (l'élément figerait le tag)
          if (ppl) { this.errPxPending(it, ppl); poisoned = true; continue; }
          poisoned = poisoned || !!s.poison;
          const a = s.kind.k === 'dim' ? s.kind.asset : s.affine?.asset;
          if (a !== undefined) elAsset = elAsset === undefined ? a : assetJoin(elAsset, a);
          const prevEl = el;
          el = join(el, s.kind);
          // R116-Z2 : le frère STRUCTUREL du check scalaire R113b ci-dessous — des éléments
          // RECORD/VEC dont le join efface une FEUILLE point⊔delta same-actif
          // ([{v: BTC.close}, {v: BTC.high-BTC.low}][0].v + ETH fuyait) : le check scalaire ne
          // voit pas les feuilles. Rejet franc par la même doctrine (marche parallèle des feuilles).
          if (prevEl.k !== 'bot' && (el.k === 'record' || el.k === 'vec' || el.k === 'deque' || el.k === 'tree' || el.k === 'set' || el.k === 'map')) {
            const er = this.erasedTaggedLeafOf(prevEl, s.kind, el);
            if (er !== null) {
              this.err('ErrDim', it, `les éléments de cette liste effacent la dimension (point⊔delta / D⊔D′) dans une FEUILLE (champ/élément) en portant le MÊME actif — le tag y serait perdu ; uniformiser la dimension (tout point OU tout delta) des deux côtés`);
              poisoned = true;
              continue;
            }
          }
        }
        if (poisoned) return synth(vec(el.k === 'top' ? BOT : el, e.items.length), { poison: true }); // anti-cascade
        if (el.k === 'top') return this.err('ErrDim', e, 'les éléments d’une liste doivent se joindre (kinds incompatibles)');
        // R113b : les éléments effacent la dimension (point⊔delta / D⊔D') en QUANTITY NU MAIS portent le
        // MÊME actif (base concrète) — l'el-kind d'un vec est un Kind (pas un Synth), il ne PEUT porter le
        // tag via le canal affine (≠ joinBranches R113) ⇒ le tag serait perdu et un ± cross-actif aval
        // fuirait. Rejet franc : uniformiser la dimension (tout point OU tout delta) préserve le tag dans
        // el ; base ⊤ (branches vraiment cross-base) = widen sélectif ratifié, PAS gaté (elAsset.base null).
        if (el.k === 'quantity' && elAsset !== undefined && elAsset.base !== null) {
          return this.err('ErrDim', e, `les éléments de cette liste effacent la dimension (point⊔delta) en quantity mais portent le MÊME actif (${showKind({ k: 'dim', dim: { P: 1, V: 0, T: 0, I: 0, rad: 0 }, pt: true, repr: F64, trepr: 'machine', asset: elAsset })}) — le tag serait perdu ; uniformiser la dimension (tout point OU tout delta) pour le préserver, ou retirer les tags`);
        }
        return synth(vec(el, e.items.length), { live: anyLiveL || undefined }); // [ListLit] — capacity = literal length ; #8 : provenance live des éléments
      }
      case 'Record': {
        const fields: Array<{ name: string; kind: Kind }> = [];
        const seenF = new Set<string>();
        const fnFields = new Map<string, FnVal>();
        let anyNa = false;
        let anyLiveR = false; // #8 §3b : jumeau live du anyNa
        let fnFieldRefused = false; // P1-d : champ-fn SANS valeur statique / config imbriquée ⇒ empoisonné (anti-cascade)
        for (const f of e.fields) {
          // P1-d (D-D1) : les champs sont FN-CAPABLES (cfg = {cmp: monDef} — la réf-de-def
          // nue est liable en champ, comme au RHS d'un bind).
          const v = this.synthFnCapable(f.value, env);
          anyLiveR = anyLiveR || !!v.live; // #8 §3b (AVANT les continue — fail-closed)
          // P1-d (D-D1, supersède le refus R1 F-4 de la tranche a) : un champ-FONCTION à
          // valeur STATIQUE entre dans fnFields — le kind ne porte QUE les data-fields
          // (I1 intact : jamais une sorte fn dans un record ; I1-bis : noms disjoints).
          if (v.kind.k === 'fn' && !v.poison) {
            if (v.fn === undefined) { // I1 garantit le contraire — sentinelle fail-closed
              this.err('ErrArg', f.value, `champ-fonction sans valeur statique — invariant I1 (fns §2)`);
              fnFieldRefused = true;
              continue;
            }
            if (seenF.has(f.name) || fnFields.has(f.name)) {
              this.err('ErrField', e, `étiquettes distinctes requises ([RecordLit]) — champ « ${f.name} » répété`);
              continue; // first-wins
            }
            seenF.add(f.name);
            fnFields.set(f.name, v.fn);
            continue;
          }
          // P1-d (D-D2, borne v1 consignée) : une config IMBRIQUÉE en champ (le champ
          // porte lui-même des fnFields) est REFUSÉE NOMMÉE — un niveau de config, v1.
          if (v.fnFields !== undefined && !v.poison) {
            this.err('ErrArg', f.value, `un record de config ne s'imbrique pas dans un record (v1) — aplatir les champs-fonction au niveau du record de config (fns §2.1/D-D1)`);
            fnFieldRefused = true;
            continue;
          }
          const pend = this.measPendingOf(v); // A14 §4 : jamais un pending figé en champ
          if (pend) { this.errMeasPending(f.value, pend.lam); continue; }
          const ppr = this.pxPendingOf(v); // R75-Z2 : le jumeau prix taggé (le champ figerait le tag)
          if (ppr) { this.errPxPending(f.value, ppr); continue; }
          if (seenF.has(f.name) || fnFields.has(f.name)) {
            this.err('ErrField', e, `étiquettes distinctes requises ([RecordLit]) — champ « ${f.name} » répété`);
            continue; // first-wins
          }
          seenF.add(f.name);
          anyNa = anyNa || !!v.maybeNa || v.kind.k === 'bot';
          fields.push({ name: f.name, kind: v.kind });
        }
        // approximation record-ENTIER (actée) : la provenance na d'un champ marque le record —
        // la précision par-champ = na-flow du DAG (P2) ; flags ∉ Kind (frontière as-built).
        // #8 : live suit la MÊME approximation (un champ formant marque le record).
        return synth(record(fields), { maybeNa: anyNa || undefined, live: anyLiveR || undefined, ...(fnFieldRefused ? { poison: true } : {}), ...(fnFields.size > 0 ? { fnFields } : {}) });
      }
      case 'BlockExpr': {
        const inner = new Env(env);
        for (const b of e.binds) inner.bind(b.name, this.synthFnCapable(b.value, inner)); // P1-a fns : binds fn-capables (réf-de-def nue liable)
        const outB = this.synthFnCapable(e.result, inner); // R2 F-4 : le RÉSULTAT d'un bloc est fn-capable (`{ z = 1; dbl }`)
        // P1-d.2 (b43-F-1, refus de SORTIE v1) : un bloc ne REND pas une config (le
        // bloc-BIND de config consommée DANS le bloc reste légal — c'est le résultat
        // qui n'a pas de rail dag).
        if (outB.fnFields !== undefined && !outB.poison) {
          return this.err('ErrArg', e, `un bloc ne rend pas un record de config (v1) — lier la config au module (fns D-D1)`);
        }
        return outB;
      }
      case 'Interp': {
        for (const x of e.exprs) {
          const v = this.synthExpr(x, env);
          if (!v.poison && v.kind.k !== 'bot' && !isScalar(v.kind) && v.kind.k !== 'string') {
            this.err('ErrArg', x, `« {…} » d’interpolation : ${showKind(v.kind)} n’est pas formatable en texte`);
          }
        }
        return synth(STRING); // [Str] — AST fmt.cat(...)
      }
      case 'Scene': return this.sceneSynth(e, env); // [SceneLit] (corps extrait — marge de pile, cf. TweenSig)
      case 'Paren': {
        if (e.items.length === 1 && !e.items[0].rangeTo) return this.synthExpr(e.items[0].value, env);
        for (const it of e.items) {
          this.synthExpr(it.value, env);
          if (it.rangeTo) this.synthExpr(it.rangeTo, env);
        }
        return synth({ k: 'opaque', name: e.items.some((i) => i.rangeTo) ? 'Range' : 'Coord' });
      }
      case 'ErrorExpr':
        return synth(TOP, { poison: true }); // syntax hole — diagnosed by the parser already
    }
  }

  /** [WarnLit] (§3.2.5): comparing a bounded osc against a constant outside its bounds. */
  private warnLitBounds(a: Synth, b: Synth, at: { from: number; to: number }): void {
    for (const [oscSide, litSide] of [[a, b], [b, a]] as const) {
      if (oscSide.kind.k === 'osc' && litSide.kind.k === 'lit' && litSide.cv !== undefined) {
        if (litSide.cv < oscSide.kind.lo || litSide.cv > oscSide.kind.hi) {
          this.warn('WarnLit', at, `comparaison avec ${litSide.cv}, hors des bornes ${showKind(oscSide.kind)} — condition constante (toujours vraie ou fausse)`);
        }
      }
    }
  }

  /** [WarnAffine] at a consumption site: a value that STAYS a denormalized affine combo.
   * A14 §4 : pour une MESURE affine le même état est DURCI en [ErrDim] (l'escape [Affine]
   * n'a aucune lecture scale-indépendante — golden « bare-sum rejection »). */
  private warnDenormAffine(v: Synth, at: { from: number; to: number }): void {
    const pend = this.measPendingOf(v);
    if (pend && !v.affineWarned) {
      v.affineWarned = true; // un seul message par combinaison racine (§3.2.5)
      this.errMeasPending(at, pend.lam);
      return;
    }
        // [ColLift] §2.4 (S2) : le pending affine RIDE la colonne (vec<quantity> + affine) —
    // la parité d'avertissement avec le jumeau scalaire vaut au site de consommation
    // (revue S2 r1 m4 : `m = t.h + t.l` doit avertir comme `m = high + low`)
    const kk = v.kind.k === 'vec' ? v.kind.el : v.kind;
    if (kk.k === 'quantity' && v.affine && v.affine.lam !== 0 && v.affine.lam !== 1 && !v.affineWarned) {
      v.affineWarned = true; // once per ROOT combination (§3.2.5 « 1 faute = 1 message »)
      this.warn('WarnAffine', at, `combinaison affine non normalisée (Σλ = ${v.affine.lam}) — diviser par ${v.affine.lam} (ou normaliser avant de lier) ; hl2/hlc3/ohlc4 pour les moyennes OHLC`);
    }
  }

  /** join of two branches ([If]/[Nz]) with the §3.2.3 annotations. */
  private joinBranches(a: Synth, b: Synth, at: { from: number; to: number }, what: string, naMode: 'both' | 'rhs' = 'both'): Synth {
    // A14 §4 : un PENDING affine (Σλ∉{0,1}) n'entre dans AUCUN join de branches — son kind
    // quantity masquerait le λ et la combinaison ouverte s'échapperait en silence (durci)
    {
      const pend = this.measPendingOf(a) ?? this.measPendingOf(b);
      if (pend) return this.errMeasPending(at, pend.lam);
      // R75-Z2 : le jumeau PRIX TAGGÉ — le join figerait l'état en quantity nu (tag dissous)
      const pp = this.pxPendingOf(a) ?? this.pxPendingOf(b);
      if (pp) return this.errPxPending(at, pp);
    }
    // 'rhs' = na-remedy ops (nz/??, A8) : seule la branche DÉFAUT peut laisser passer na
    const maybeNa = (naMode === 'rhs'
      ? b.maybeNa || b.kind.k === 'bot'
      : a.maybeNa || b.maybeNa || a.kind.k === 'bot' || b.kind.k === 'bot') || undefined;
    // #8 (T7-item8 §3b) : jumeau live du calcul na — a∨b dans les DEUX modes (fail-closed).
    // ⚠ Déviation ASSUMÉE du design (« mode rhs : b.live seul ») : le remède nz/?? purge le
    // NA mais PAS la provenance live — quand x ≠ na la valeur COULE de x, donc `nz(live(x), 0)`
    // PORTE live (c'est le test §3f) ; un b-seul laverait le taint (`sma(nz(live(x), 0), n)`
    // passerait le pare-feu = TROU repaint).
    const liveJ = a.live || b.live || undefined;
    if (a.poison) return a;
    if (b.poison) return b;
    // P1-d.2 (c29-F-1, fixJOIN2) : une JONCTION (??/nz-2/bras de match/join d'if géré
    // en amont) ne BLANCHIT jamais une config — les fnFields seraient PERDUS en silence
    // et les 5 gardes D-D2 contournées par cette porte (plot (cfg ?? b) compilait).
    // Gate ÉTROIT sur fnFields SEULS : le `kind fn` nu garde son verdict aval
    // « kinds inconciliables » (FN-R8-F3 — la version large le cassait, mesuré c-29).
    if (a.fnFields !== undefined || b.fnFields !== undefined) {
      const ff = a.fnFields ?? b.fnFields as ReadonlyMap<string, FnVal>;
      return this.err('ErrArg', at, configRefusalMsg(ff, `${what} : une jonction`));
    }
    // R33-Z6 : la SŒUR du na-shortcut R32 — en mode 'both' (join `?:`/if), `{...survivant}`
    // recopiait cv/cvMax/dec/decVal À TRAVERS na : le cv FANTÔME défaisait les gates de TYPE
    // à l'infer (`close[c ? 1 : na]` compilait PROPRE en bind mort et rétrogradait au belt en
    // vif, pendant que ses frères c?1:2 / na+1 / na nu meurent tous ErrTotal ; idem la BORNE
    // d'input join-na). Un join na-free ne porte JAMAIS de cv (synth(j) nu) — le strip rend
    // join-na ≡ join-na-free, zéro sur-rejet possible. Le mode 'rhs' (nz/??) est VALEUR-
    // CORRECT (nz(na, 5) VAUT 5 — le défaut remédie) : il garde ses valeurs, inchangé.
    // R34-Z6 : `sv` (string-const T9) rejoint le strip 'both' — `series((c) ? "BTC" : na)`
    // COMPILAIT en résolvant le tag BTC (le sv fantôme promettait une clé CONST sur une
    // valeur runtime-conditionnelle) pendant que le jumeau `series(c ? "BTC" : "ETH")` est
    // rejeté « clé dynamique » ; post-strip les deux jumeaux meurent pareil. 'rhs' inchangé
    // (nz(const-string) : la valeur est VRAIMENT la const — jamais na).
    if (a.kind.k === 'bot') return naMode === 'rhs' ? { ...b, live: liveJ } : { ...b, cv: undefined, cvMax: undefined, dec: undefined, decVal: undefined, sv: undefined, lenHiImplicit: undefined, maybeNa: true, live: liveJ }; // #8 : liveJ explicite (la branche ⊥ peut être la live — live(na))
    if (b.kind.k === 'bot') return naMode === 'rhs' ? { ...a, maybeNa: true, live: liveJ } : { ...a, cv: undefined, cvMax: undefined, dec: undefined, decVal: undefined, sv: undefined, lenHiImplicit: undefined, maybeNa: true, live: liveJ }; // lenHiImplicit : lot post-sceau R36, symétrie avec le strip arithmétique
    const j = join(a.kind, b.kind);
    if (j.k === 'top') {
      // R25-Z6 : jumeaux f64 des joins LIT×catégoriel légaux (`? true : 1.5` accepté,
      // `? dir : 1.5` accepté mod ErrPlot) ⇒ le conseil « conversion » est VRAI ici.
      if (this.isReprMismatch(a.kind, b.kind, { signal: true, dir: true })) {
        return this.err('ErrRepr', at, `${what} mélangent deux représentations (${showKind(a.kind)} vs ${showKind(b.kind)}) — conversion explicite requise`);
      }
      // A14 §4 : le carve-out du join — un ⊔ qui élargirait AWAY le bit POINT ([ErrRepr]-
      // précédent) : jamais un nombre nu scale-ambigu ; quick-fix valueIn dans la branche point
      const pt = [a.kind, b.kind].find((x) => measOfKind(x)?.bit === 'point');
      if (pt) {
        return this.err('ErrDim', at, `${what} : un join qui élargirait le bit POINT (${showKind(pt)}) vers le nu est refusé — meas.valueIn dans la branche point (units §4, précédent [ErrRepr])`);
      }
      return this.err('ErrDim', at, `${what} ont des kinds inconciliables : ${showKind(a.kind)} ⊔ ${showKind(b.kind)} = ⊤`);
    }
    if (j.k === 'quantity' && !kindEq(a.kind, QUANTITY) && !kindEq(b.kind, QUANTITY)) {
      this.warn('WarnBranchDim', at, `${what} ont des dimensions différentes (${showKind(a.kind)} vs ${showKind(b.kind)}) — le résultat s’efface en quantity`);
      // R113-Z2 : le join point⊔delta (ou D⊔D') s'efface en QUANTITY NU, DROPPANT l'asset que les DEUX
      // branches portaient (kinds.ts:588/594) → un ± cross-actif AVAL fuyait (`nz(BTC.c, BTC.h-BTC.l) +
      // ETH` acceptait, silencieux). Porter l'asset COMMUN via le canal affine (R73-R78) — miroir du
      // +-path :3038 — ⇒ le ± aval gate le cross-actif (frank-reject :3015) et accumule le same-actif
      // (:3024), exactement comme `(high+low)`. Actif ≠ (branches cross-actif) = widen sélectif ratifié.
      const aA = a.kind.k === 'dim' ? a.kind.asset : a.affine?.asset;
      const bA = b.kind.k === 'dim' ? b.kind.asset : b.affine?.asset;
      const dm = a.kind.k === 'dim' ? a.kind.dim : b.kind.k === 'dim' ? b.kind.dim : undefined;
      // assetJoin ÉLARGIT par-composante (miroir du point⊔point :589) : base/quote communes gardées, ≠ → ⊤.
      // On ne porte QUE si la BASE reste CONCRÈTE (base ≠ null) : même-actif → gate cross ; même-base/quote≠
      // (price⊔volume, BTC-USD⊔BTC-EUR) → gate cross-BASE ; cross-base (BTC⊔ETH) → ⊤base ⇒ on N'attache PAS,
      // le join reste le widen SÉLECTIF ratifié (nz de branches cross-actif ≡ point⊔point ⊤base, R100).
      const merged = aA !== undefined || bA !== undefined ? assetJoin(aA, bA) : undefined;
      // lam=2 (∉{0,1}) = pending TAGGÉ non-normalisé, EXACTEMENT comme `(high+low)` : le ± accumule le
      // same-actif / gate le cross-actif (:3015/:3024) ET min/max/consommateurs frank-rejettent via
      // pxPendingOf (:3047) — un lam∈{0,1} re-dériverait en dim concret que min ne verrait pas.
      if (merged !== undefined && merged.base !== null && dm !== undefined) {
        return synth(j, { maybeNa, live: liveJ, affine: { lam: 2, dim: dm, asset: merged } });
      }
    }
    // R116-Z2 : le MÊME effacement (kinds:588/594) dans une FEUILLE d'un résultat STRUCTUREL —
    // record (stateful, if/ternaire/nz/??, match à bras records, seeds record des fold) ou vec
    // (branches vec) : le bloc R113 ci-dessus ne voit que le scalaire, et une feuille (un Kind)
    // ne peut PAS porter le carry affine (R113b) ⇒ le tag se dissolvait SANS un mot (ni carry ni
    // warn) et un ± cross-actif aval fuyait (`stateful({v: BTC.c}, … -> {v: BTC.h-BTC.l}).v + ETH`
    // acceptait, 3-moteurs). Rejet FRANC miroir R113b ; les feuilles cross-base (⊤base) restent
    // le widen sélectif ratifié (assetJoin base null → null, le contrôle cross-base reste CLEAN).
    if (j.k === 'record' || j.k === 'vec' || j.k === 'deque' || j.k === 'tree' || j.k === 'set' || j.k === 'map') {
      const erased = this.erasedTaggedLeafOf(a.kind, b.kind, j);
      if (erased !== null) {
        return this.err('ErrDim', at, `${what} effacent la dimension (point⊔delta / D⊔D′) dans une FEUILLE de leur résultat (champ ou élément) tout en portant le MÊME actif (${showKind({ k: 'dim', dim: { P: 1, V: 0, T: 0, I: 0, rad: 0 }, pt: true, repr: F64, trepr: 'machine', asset: erased })}) — le tag y serait perdu ; uniformiser la dimension (tout point OU tout delta) des deux côtés, ou retirer les tags`);
      }
    }
    return synth(j, { maybeNa, live: liveJ });
  }

  /** R116-Z2 : marche PARALLÈLE des feuilles (a, b, j = join(a, b)) d'un résultat STRUCTUREL —
   * détecte une feuille tombée en quantity NU (kinds:588/594, point⊔delta ou D⊔D′) dont les DEUX
   * sources portaient un actif de base COMMUNE concrète : le tag s'y dissoudrait (une feuille est
   * un Kind, elle ne peut pas porter le carry affine — la leçon R113b). Feuilles cross-base
   * (⊤base) → null (widen sélectif ratifié R100). Les kinds sont de petits arbres bornés. */
  private erasedTaggedLeafOf(a: Kind, b: Kind, j: Kind): import('./kinds.ts').AssetTag | null {
    if (j.k === 'quantity' && a.k === 'dim' && b.k === 'dim') {
      const m = assetJoin(a.asset, b.asset);
      return m !== undefined && m.base !== null ? m : null;
    }
    if (j.k === 'record' && a.k === 'record' && b.k === 'record') {
      for (const f of j.fields) {
        const fa = a.fields.find((x) => x.name === f.name);
        const fb = b.fields.find((x) => x.name === f.name);
        if (!fa || !fb) continue;
        const er = this.erasedTaggedLeafOf(fa.kind, fb.kind, f.kind);
        if (er !== null) return er;
      }
      return null;
    }
    if (j.k === 'vec' && a.k === 'vec' && b.k === 'vec') return this.erasedTaggedLeafOf(a.el, b.el, j.el);
    if (j.k === 'deque' && a.k === 'deque' && b.k === 'deque') return this.erasedTaggedLeafOf(a.el, b.el, j.el);
    if (j.k === 'tree' && a.k === 'tree' && b.k === 'tree') return this.erasedTaggedLeafOf(a.el, b.el, j.el);
    if (j.k === 'set' && a.k === 'set' && b.k === 'set') return this.erasedTaggedLeafOf(a.key, b.key, j.key);
    if (j.k === 'map' && a.k === 'map' && b.k === 'map') {
      return this.erasedTaggedLeafOf(a.key, b.key, j.key) ?? this.erasedTaggedLeafOf(a.val, b.val, j.val);
    }
    return null;
  }

  // ── binary operators (algebra B + [Affine]) ─────────────────────────────────

  private combineBinary(e: Extract<Expr, { kind: 'Binary' }>, a: Synth, b: Synth): Synth {
    // #8 (T7-item8 §3b) : choke-point UNIQUE de la provenance live pour TOUT combinateur
    // binaire — arith ±×÷%, comparaisons/logique (le résultat DÉPEND de l'opérande formant :
    // `live(a) > 50` PORTE live), [ColLift], routes measAffine (3157/3167/3438 couvertes ICI,
    // pas par-site : une double-pose fabriquerait des mutants ÉQUIVALENTS). Un site interne
    // raté ne peut PAS dropper le taint (la classe « trou pare-feu » §3b) ; poison passe
    // intact (anti-cascade — un err() ne porte jamais live).
    // P1-a fns (§7.2) : choke-point des REFUS binaires sur valeur-fonction — arith/logique
    // (« f + 1 » n'a pas de sens) ET comparaisons (« f == g » : l'égalité de fonctions n'a
    // pas de sens, [CmpEq]). Nommés ICI (un join → ⊤ muet serait la classe anti-diagnostic).
    if ((carriesFn(a) || carriesFn(b)) && !a.poison && !b.poison) {
      const cmp = e.op === '==' || e.op === '!=' || e.op === '<' || e.op === '>' || e.op === '<=' || e.op === '>=' || e.op === 'cross_up' || e.op === 'cross_down';
      // P1-d.2 (c29-F-3) : MÊME choke-point pour les CONFIGS — « cfgA == cfgB » lisait
      // les data-seuls et déclarait ÉGALES deux configs aux comportements opposés
      // (valeur fausse muette, contre [CmpEq]).
      const ffB = a.fnFields ?? b.fnFields;
      if (ffB !== undefined) return this.err('ErrArg', e, configRefusalMsg(ffB, `« ${e.op} »`));
      return this.err('ErrArg', e, cmp
        ? `« ${e.op} » sur une valeur-FONCTION — l'égalité/l'ordre de fonctions n'a pas de sens ([CmpEq], fns §7.2) ; appliquer d'abord : f(…)`
        : `« ${e.op} » sur une valeur-FONCTION — une fonction n'est pas une donnée (fns §7.2) ; appliquer d'abord : f(…)`);
    }
    const rB = this.combineBinaryDec(e, a, b);
    return (a.live || b.live) && !rB.poison ? { ...rB, live: true } : rB;
  }

  private combineBinaryDec(e: Extract<Expr, { kind: 'Binary' }>, a: Synth, b: Synth): Synth {
    // #13-Ident/B (arithmétique DÉCIMALE) : foldConst (ast) folde le Number AVANT infer, mais l'arithmétique décimale reste
    // Binary → si les 2 opérandes portent un `decVal` (const décimaux) et le résultat est `lit`, propager `decVal = a.decVal
    // op b.decVal` (lossy-float) — POUR le check plancher/plage d'un défaut d'input (`input(0d-5.5d, 3..200)`), JAMAIS pour
    // le const-fold (decVal n'entre pas dans cv). Contenu : la garde « les 2 ont decVal » ⇒ uniquement des décimaux const.
    const r = this.combineBinaryImpl(e, a, b);
    // A11 : l'arithmétique décimale CONST est EXACTE (routine BigInt épinglée) — `±`/`×` ;
    // le `÷` est rejeté en amont (non-fermé). `decVal` = le f64 correctement arrondi de
    // l'exact ⇒ la loi « toute forme produisant V ≡ le littéral V » (plancher/plage d'input) vaut.
    if (r.kind.k === 'lit' && a.dec !== undefined && b.dec !== undefined) {
      const o = e.op;
      if (o === '+' || o === '-' || o === '*') {
        const x = o === '+' ? addDec(a.dec, b.dec) : o === '-' ? addDec(a.dec, b.dec, true) : mulDec(a.dec, b.dec);
        if (x !== null) return { ...r, dec: x, decVal: toF64(x) };
        // R11-Z6 : l'op EXACTE a DÉBORDÉ (scale > 38 / i128) — l'overflow s'émet ICI, miroir
        // du decOverflow du lowering, au lieu de tomber dans le repli decVal FLOAT qui
        // l'AVALAIT : `input(big*big, 0..1)` était ACCEPTÉ bout-en-bout (un défaut de knob ne
        // passe jamais par le lowering déc) pendant que le bind-jumeau rejetait — référentiel
        // inline ≡ bind (:1225). Anti-cascade : r SANS dec/decVal (l'artefact ne fuit plus).
        this.err('ErrArg', e, `décimal : dépassement de la borne ${o === '*' ? 'au produit' : 'à l’addition'} (A11 — la précision déclarée EST le contrat de domaine)`);
        return r;
      }
    }
    // R12-Z6 : le repli decVal-FLOAT « décimal sans exact » est RETIRÉ — mort prouvé : depuis
    // R10 (plus de decVal artefact sur littéral hors domaine) et R11 (overflow strippe dec ET
    // decVal), la SEULE source d'un decVal sans dec était le repli lui-même (toFloat strippe,
    // les ponts posent les deux, le strip de knob retire les deux, Neg conserve sans créer).
    return r;
  }

  /** −Col récursif ([ColLift] §2.4) : vec<vec> se lève en profondeur (≡ 0−x via colLift),
   * un élément ⊥ traverse (na in → na out), sinon négation scalaire de l'élément. */
  private negLiftSynth(e: { from: number; to: number }, v: Synth): Synth {
    if (v.kind.k !== 'vec') {
      return this.negSynth(e, { ...v, cv: undefined, cvMax: undefined, sv: undefined, dec: undefined, decVal: undefined });
    }
    if (v.kind.el.k === 'bot') return v; // colonne de na : le scalaire renvoie v tel quel
    const el = this.negLiftSynth(e, { ...v, kind: v.kind.el });
    if (el.poison) return el;
    return {
      ...synth(vec(el.kind, v.kind.n)),
      ...(el.maybeNa || v.maybeNa ? { maybeNa: true } : {}),
      ...(el.live || v.live ? { live: true } : {}), // #8 §3b : le ride live du relèvement
      ...(el.affine !== undefined ? { affine: el.affine } : {}),
    };
  }

  /** not Col récursif ([ColLift] §2.4) : miroir de negLiftSynth pour la logique — élément
   * signal (ou ⊥ : na traverse en valeur, le kind reste signal) → vec<signal>[N]. */
  private notLiftSynth(e: { from: number; to: number }, v: Synth): Synth {
    if (v.kind.k !== 'vec') return synth(SIGNAL, { live: v.live }); // feuille : le scalaire `not` rend signal ; #8 : live ride
    if (v.kind.el.k === 'vec') {
      const el = this.notLiftSynth(e, { ...v, kind: v.kind.el });
      if (el.poison) return el;
      return { ...synth(vec(el.kind, v.kind.n)), ...(el.maybeNa || v.maybeNa ? { maybeNa: true } : {}), ...(el.live || v.live ? { live: true } : {}) }; // #8 §3b
    }
    if (v.kind.el.k !== 'bot' && leq(v.kind.el, SIGNAL) === false) {
      return this.err('ErrArg', e, `not attend un signal (colonne comprise, §2.4) — reçu ${showKind(v.kind)}`);
    }
    return { ...synth(vec(SIGNAL, v.kind.n)), ...(v.maybeNa ? { maybeNa: true } : {}), ...(v.live ? { live: true } : {}) }; // #8 §3b
  }

  /** la négation SCALAIRE (−x ≡ 0−x, routée par la table de ±) — extraite du case Neg pour
   * le relèvement de colonne [ColLift] §2.4 (une seule dérivation, deux sites). */
  private negSynth(e: { from: number; to: number }, v: Synth): Synth {
    // A14 §4 : −x ≡ 0−x suit la table lit pinnée — −POINT = lit−point → DELTA ;
    // −delta → delta ; −pending → λ négocié (−λ, toujours pending)
    // (union merge : bloc A14 [units, game-draft] injecté dans negSynth extrait [ColLift S2])
    const mf = this.measAffineOf(v);
    if (mf) {
      const lam = (mf.lam === 1 ? 1 : 0) - mf.lam; // l'exception lit−point (λlit=1 ssi point)
      return this.measAffineSynth(lam, mf.scale, { cv: v.cv !== undefined ? -v.cv : undefined, maybeNa: v.maybeNa, live: v.live }); // #8 §3b
    }
    // reject side of the metamorphic law −x ≡ 0−x: route through the same table. Le ZÉRO
    // doit porter la MÊME REPRÉSENTATION que l'opérande (A11) — un `0` f64 face à un
    // décimal serait un mélange [ErrRepr] et rejetterait `-1.25d` à tort (fix T7a).
    const zeroLike: Kind = (v.kind.k === 'lit' || v.kind.k === 'dim') ? { k: 'lit', repr: v.kind.repr } : LIT;
    if (addClass('-', { kind: zeroLike, constVal: 0 }, { kind: v.kind, constVal: v.cv }).k === 'top') {
      return this.err('ErrDim', e, `négation de ${showKind(v.kind)} — la négation suit la table de ± (pas d'arithmétique sur ${v.kind.k === 'signal' ? 'signal (utiliser not)' : showKind(v.kind)})`);
    }
    const negAff = v.affine ? { ...v.affine, lam: -v.affine.lam } : v.affine;
    // R102-Z2 : −x RE-DÉRIVE le kind quand le λ FLIPPÉ atterrit sur Σ=1/Σ=0 — MIROIR de la re-dérivation
    // ×/÷ (:3153) et ± (:2944) que negSynth (R82) OMETTAIT. `-((h+l)/(-2))` (λ: −1→1) gardait
    // kind=`quantity` alors que c'est le midpoint price[BTC,USD] ; TOUT gate lisant v.kind
    // (min/max/clamp/÷/×/atan2/cmp) le prenait pour un ⊤ ⇒ le cross-actif FUYAIT silencieusement.
    // L'unary-minus est l'UNIQUE op qui change λ sans re-dériver (les formes naturelles finissent en
    // ×/÷/± qui re-dérivent) — le fixer au SOURCE ferme la classe pour tous les gates d'un coup.
    if (negAff && v.kind.k === 'quantity' && (negAff.lam === 0 || negAff.lam === 1)) {
      return synth({ k: 'dim', dim: negAff.dim, pt: negAff.lam === 1, repr: F64, trepr: 'machine', ...(negAff.asset !== undefined ? { asset: negAff.asset } : {}) },
        { cv: v.cv !== undefined ? -v.cv : undefined, cvMax: v.cvMax !== undefined ? -v.cvMax : undefined, affine: negAff, maybeNa: v.maybeNa, live: v.live }); // #8 §3b
    }
    return {
      ...v,
      kind: v.kind.k === 'osc' ? osc(-v.kind.hi, -v.kind.lo) : v.kind, // −osc nie l'intervalle
      ...(v.dec !== undefined ? { dec: negDec(v.dec), decVal: toF64(negDec(v.dec)) } : {}), // A11 : négation EXACTE
      cv: v.cv !== undefined ? -v.cv : undefined,
      cvMax: v.cvMax !== undefined ? -v.cvMax : undefined,
      affine: negAff,
    };
  }

  /** [ColLift] §2.4 — le RELÈVEMENT : calcule le kind d'ÉLÉMENT par la règle scalaire
   * (récursion dans combineBinaryImpl : mêmes verdicts, mêmes messages, mêmes warnings —
   * émis UNE fois, la colonne étant homogène), puis rend vec<ρ>[N]. Le côté colonne perd
   * ses attributs de VALEUR (cv/cvMax/sv/dec — une colonne n'est jamais const) mais GARDE
   * `affine` (le pending Σλ ride la colonne : (t.high+t.low)/2 se normalise en price) et
   * `maybeNa` (na-aware par élément). Le côté SCALAIRE broadcasté passe INTACT (son cv
   * porte le flip λ de `lit − pt`, ses bornes le warnLitBounds). */
  private colLift(e: Extract<Expr, { kind: 'Binary' }>, a: Synth, b: Synth): Synth {
    const av = a.kind.k === 'vec', bv = b.kind.k === 'vec';
    if (av && bv && (a.kind as Extract<Kind, { k: 'vec' }>).n !== (b.kind as Extract<Kind, { k: 'vec' }>).n) {
      return this.err('ErrArg', e, `[ColLift] : colonnes de caps différents (${(a.kind as Extract<Kind, { k: 'vec' }>).n} vs ${(b.kind as Extract<Kind, { k: 'vec' }>).n}) — même cap-ligne N exigé (§2.4)`);
    }
    const elem = (s: Synth): Synth => (s.kind.k === 'vec'
      ? { ...s, kind: s.kind.el, cv: undefined, cvMax: undefined, sv: undefined, dec: undefined, decVal: undefined }
      : s);
    const el = this.combineBinaryImpl(e, elem(a), elem(b));
    if (el.poison) return el;
    const n = av ? (a.kind as Extract<Kind, { k: 'vec' }>).n : (b.kind as Extract<Kind, { k: 'vec' }>).n;
    return {
      ...synth(vec(el.kind, n)),
      ...(el.maybeNa || a.maybeNa || b.maybeNa ? { maybeNa: true } : {}),
      ...(el.affine !== undefined ? { affine: el.affine } : {}),
    };
  }

  private combineBinaryImpl(e: Extract<Expr, { kind: 'Binary' }>, a: Synth, b: Synth): Synth {
    if (a.poison) return a;
    if (b.poison) return b;
    const op = e.op;
    // ── [ColLift] (DESIGN-flux-compute §2.4 ; campagne flux-compute-impl S2) — l'unique
    // règle additive de l'arithmétique de colonne : une opération scalaire du treillis
    // (algèbre B ±×÷%, [CmpOrd] </>/≤/≥, [CmpEq] broadcast, logique and/or) se RELÈVE
    // élément-par-élément quand un opérande est une colonne (`vec`) — Col⊕Col au MÊME cap,
    // ou broadcast d'un opérande SCALAIRE. Le kind (tags compris) du résultat élément =
    // EXACTEMENT la règle scalaire, calculée UNE fois (colonne homogène ⇒ un verdict, un
    // warning) ; na-aware par élément (l'abaissement est élément-par-élément, §2.4).
    // DEUX exclusions déclarées (décision as-built, HANDOFF §4) : (a) `==`/`!=` vec↔vec —
    // ET vec↔na (⊥ inhabite le vec : `w == na` était la [CmpEq] profonde AVANT S2, une
    // règle additive ne rejette pas du source légal ; revue S2 r1 M3) — restent la [CmpEq]
    // PROFONDE gelée (T6b — valeur-vec entière → signal ; l'élémentaire s'écrit
    // vec.zip(a, b, (x, y) -> x == y)) — seul le broadcast d'un scalaire NON-na se lève ;
    // (b) cross_up/cross_down (état PAR-FLUX, hors liste §2.4) ne se lèvent pas.
    if (a.kind.k === 'vec' || b.kind.k === 'vec') {
      const bothVec = a.kind.k === 'vec' && b.kind.k === 'vec';
      const naSide = a.kind.k === 'bot' || b.kind.k === 'bot';
      if (op === 'cross_up' || op === 'cross_down') {
        return this.err('ErrArg', e, `${op} sur une colonne — hors [ColLift] (§2.4 lève algèbre/comparaison/égalité-broadcast/logique) : appliquer au flux scalaire, puis fenêtrer`);
      }
      if (!((op === '==' || op === '!=') && (bothVec || naSide))) return this.colLift(e, a, b);
      // vec == vec / vec == na : chute vers la [CmpEq] profonde gelée ci-dessous
    }
    // na-shortcut applies to ARITHMETIC only (na propagates, kind preserved by the other
    // side); a comparison/logic op KINDS as signal even on na operands (§3.2.5: the runtime
    // VALUE is na, the kind is signal)
    if (['+', '-', '*', '/', '%'].includes(op)) {
      if (a.kind.k === 'bot' || b.kind.k === 'bot') {
        const s = a.kind.k === 'bot' ? b : a;
        // R32-Z6 : le KIND traverse na (A8, na-shortcut « na+x kinds as x ») mais JAMAIS la
        // VALEUR — `{...s}` recopiait cv/cvMax/dec/decVal À TRAVERS na : le check de plage
        // d'input jugeait un FANTÔME (« défaut d'input 5 hors de la plage » sur un défaut
        // RÉELLEMENT na) et les positions const (litNat/cap/dscale) traînaient jusqu'au NaN
        // du lowering. Un décimal n'est JAMAIS na (A11, famille nz/??/délai R24-AUDIT) ⇒ le
        // survivant DÉCIMAL est gaté ICI (sa sœur `1.5d + 2.0` meurt déjà à l'infer — même
        // étage) ; le survivant f64 garde son KIND, perd sa VALEUR, et porte maybeNa — même
        // comportement que le na NU dans ces positions (`sma(close, na)`, jumeau-général).
        // COPIE : nouvel objet ⇒ hors sourceSynths (inchangé).
        if (isDecKind(s.kind)) {
          return this.err('ErrArg', e, `na en arithmétique décimale — un décimal est un scalaire par-run (jamais na) en ANALYSE (A11) ; convertir avec toFloat`);
        }
        // R34-Z6 : le shortcut tirait AVANT toute gate de type — un survivant NON-NUMÉRIQUE
        // (string/color/dir/signal/vec…) était blanchi en valeur bien-typée VIVE (`na + "BTC"`
        // typait string et TOURNAIT, jumeau `1 + "BTC"` = ErrDim) ; et `sv` (string-const T9)
        // n'était pas strippé : `series(na + "BTC")` résolvait un tag d'actif CONCRET (A9
        // subverti). Référentiel : na op X meurt comme <nombre> op X. bot ⊑ quantity ⇒
        // na+na passe (le shortcut bot-kind reste le chemin nz(na+na, d)).
        // R35-Z6 : le proxy `leq(·, QUANTITY) === false` de R34 était INFIDÈLE pour les dims
        // CALENDAR — `period` est un scalaire NUMÉRIQUE (isScalar) mais l'arête d'effacement
        // quantity est réservée aux dims machine ⇒ `na + time.days(2)` était SUR-rejeté avec
        // un message FAUX pendant que le jumeau `1 + time.days(2)` est légal (et la sœur
        // duration=machine mirroitait, elle). Prédicat fidèle : !isScalar. signal/dir :
        // scalaires-catégoriels, l'arithmétique les refuse (≡ exclusion addClass) — dédié.
        // bot (na+na) : non-scalaire mais DOIT passer (le flux bot⊔remède, nz(na+na, d)).
        if (s.kind.k !== 'bot' && (!isScalar(s.kind) || s.kind.k === 'signal' || s.kind.k === 'dir')) {
          return this.err('ErrDim', e, `na ${op} ${showKind(s.kind)} : opérande non-numérique — l’arithmétique na-transparente (A8) exige un survivant numérique`);
        }
        return { ...s, cv: undefined, cvMax: undefined, dec: undefined, decVal: undefined, sv: undefined, lenHiImplicit: undefined, maybeNa: true }; // lenHiImplicit : lot post-sceau R36 (inerte-prouvé — aucun consommateur n'acceptait le survivant ; la doctrine « la valeur ne traverse jamais na » est complète)
      }
    } else if (a.kind.k === 'bot' || b.kind.k === 'bot') {
      // R38-Z6 : la 6ᵉ sœur na — le shortcut COMPARAISON/LOGIQUE rendait SIGNAL sans gater
      // un survivant DÉCIMAL (il court-circuitait les gates cmpEq/cmpOrd/and-or) : `na ==
      // 1.50d` mourait au belt lowering (bind mort compilait) pendant que le jumeau
      // `1 == 1.50d` meurt à l'infer ErrRepr. Miroir exact de la gate arithmétique R32.
      // Le survivant NON-dec reste légal (na == close / na == 5 / na and true : SIGNAL).
      const sv = a.kind.k === 'bot' ? b : a;
      if (isDecKind(sv.kind)) {
        return this.err('ErrArg', e, `na ${op} ${showKind(sv.kind)} : un décimal est un scalaire par-run (jamais na) en ANALYSE (A11) — convertir avec toFloat`);
      }
      return synth(SIGNAL);
    }
    // A14 §4 : un PENDING affine n'entre dans AUCUNE comparaison/logique (il n'a pas de
    // lecture) — les routes λ de ± et ×/÷ ci-dessous le consomment ou le durcissent
    if (!['+', '-', '*', '/'].includes(op)) {
      const pend = this.measPendingOf(a) ?? this.measPendingOf(b);
      if (pend) return this.errMeasPending(e, pend.lam);
      // R76-Z2 : le jumeau PRIX TAGGÉ manquait à CE bloc (R75 l'a posé aux join/List/
      // Record/With/α mais pas ici) — `%` est le seul op routé ici qui SURVIT en
      // delta(quantity) : `((s.high+s.low) % 2) + close` lavait le tag et acceptait le
      // mélange ; les cmp gagnent au passage le message franc (au lieu du « quantity » muet)
      const pp = this.pxPendingOf(a) ?? this.pxPendingOf(b);
      if (pp) return this.errPxPending(e, pp);
    }
    if (op === 'and' || op === 'or') {
      for (const [side, v] of [[e.lhs, a], [e.rhs, b]] as const) {
        if (leq(v.kind, SIGNAL) === false) this.err('ErrArg', side, `${op} attend des signals — reçu ${showKind(v.kind)}`);
      }
      return synth(SIGNAL);
    }
    if (op === '==' || op === '!=') {
      this.warnLitBounds(a, b, e);
      const k = cmpEq(a.kind, b.kind);
      if (k.k === 'top') {
        // R11-Z2 : miroir isReprMismatch de ± (cmpEq/cmpOrd ne l'ont jamais eu) — un
        // décimal↔f64 de MÊME dimension disait « égalité indéfinie » [ErrDim] là où ±
        // dit [ErrRepr] : même racine ⇒ même code, même remède.
        // R25-Z6 : `1.5 == true` et `dir == 1` sont LÉGAUX ⇒ pour ==, toFloat répare
        // vraiment un lit·dec×signal/dir — le conseil reste (avec le fix cmpEq dir×lit·dec→⊤).
        if (this.isReprMismatch(a.kind, b.kind, { signal: true, dir: true })) return this.err('ErrRepr', e, `égalité entre ${showKind(a.kind)} et ${showKind(b.kind)} : représentations incompatibles — conversion explicite (toDecimal/toFloat)`);
        // R12-Z2 : le palier ACTIFS manquait à `==` SEUL (mirror-break du polish R10/R11 —
        // ses 3 sœurs ±/%/cmpOrd l'ont) : même racine, même remède, même ordre repr→actif.
        if (this.isAssetMismatch(a.kind, b.kind)) return this.err('ErrDim', e, `égalité entre ${showKind(a.kind)} et ${showKind(b.kind)} : dimension égale mais ACTIFS/DEVISES distincts — comparer via un ratio (a/b) ou convertir la devise via × fx (si seules les DEVISES diffèrent)`);
        // N1-r1 : le classifieur du canal est kinds.consumedEqSort —
        // le jumeau local ne connaissait que clock/ui ⇒ codec==codec aurait émis [ErrDim].
        return this.err(consumedEqSort(a.kind) || consumedEqSort(b.kind) ? 'ErrArg' : 'ErrDim', e, `égalité indéfinie entre ${showKind(a.kind)} et ${showKind(b.kind)}`);
      }
      return synth(SIGNAL);
    }
    if (['<', '>', '<=', '>=', 'cross_up', 'cross_down'].includes(op)) {
      this.warnLitBounds(a, b, e);
      const k = cmpOrd(a.kind, b.kind);
      if (k.k === 'top') {
        // ordre des motifs (comme ±) : repr d'abord, actif ensuite, MESURE, générique en dernier
        if (this.isReprMismatch(a.kind, b.kind, { signal: true })) return this.err('ErrRepr', e, `comparaison d’ordre entre ${showKind(a.kind)} et ${showKind(b.kind)} : représentations incompatibles — conversion explicite (toDecimal/toFloat)`);
        if (this.isAssetMismatch(a.kind, b.kind)) return this.err('ErrDim', e, `comparaison d’ordre entre ${showKind(a.kind)} et ${showKind(b.kind)} : dimension égale mais ACTIFS/DEVISES distincts — comparer via un ratio (a/b) ou convertir la devise via × fx (si seules les DEVISES diffèrent)`);
        // A14 : le gate d'identité des comparaisons — quick-fix toUnit (units §2)
        if (measOfKind(a.kind) || measOfKind(b.kind)) {
          return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : une comparaison gate sur l'unité IDENTIQUE comme ± — toUnit pour convertir explicitement`);
        }
        return this.err('ErrDim', e, `comparaison d’ordre indéfinie entre ${showKind(a.kind)} et ${showKind(b.kind)} — l’ordre n’existe que sur des scalaires de même dimension`);
      }
      return synth(SIGNAL);
    }
    if (op === '+' || op === '-') {
      // A14 §4 — la route [Affine] des MESURES affines, DURCIE : Σλ=1→point, Σλ=0→delta
      // (l'anomalie zéro-somme), sinon PENDING → [ErrDim] à la consommation (jamais le
      // quantity+WARN des prix). Table lit ÉPINGLÉE (décret, non dérivable) : le lit lit
      // DELTA dans TOUT ± affine, les deux ordres — SAUF `lit − point` (delta−point ∉ [Add])
      // où il lit POINT → un delta (50 − tempC(20) = Δ30). Subsume les arêtes [Add] du bit.
      const mfA = this.measAffineOf(a);
      const mfB = this.measAffineOf(b);
      if (mfA && mfB && measScaleEq(mfA.scale, mfB.scale)) {
        const lam = op === '+' ? mfA.lam + mfB.lam : mfA.lam - mfB.lam;
        const cvAdd = a.cv !== undefined && b.cv !== undefined ? (op === '+' ? a.cv + b.cv : a.cv - b.cv) : undefined;
        return this.measAffineSynth(lam, mfA.scale, { cv: cvAdd, maybeNa: a.maybeNa || b.maybeNa || undefined });
      }
      if ((mfA && b.kind.k === 'lit') || (mfB && a.kind.k === 'lit')) {
        const mf = (mfA ?? mfB)!;
        const litLeft = a.kind.k === 'lit';
        const litLam = op === '-' && litLeft && mf.lam === 1 ? 1 : 0; // l'exception pinnée lit−point
        const lam = litLeft
          ? (op === '+' ? litLam + mf.lam : litLam - mf.lam)
          : (op === '+' ? mf.lam + litLam : mf.lam - litLam);
        const cvAdd = a.cv !== undefined && b.cv !== undefined ? (op === '+' ? a.cv + b.cv : a.cv - b.cv) : undefined;
        return this.measAffineSynth(lam, mf.scale, { cv: cvAdd, maybeNa: a.maybeNa || b.maybeNa || undefined });
      }
      {
        // pending qui n'a PAS été consommé par les routes ci-dessus (échelles ≠, opérande
        // non-lit non-affine) : durci — jamais un ± silencieux sur une combinaison ouverte
        const pend = this.measPendingOf(a) ?? this.measPendingOf(b);
        if (pend) return this.errMeasPending(e, pend.lam);
      }
      // [Affine] route: same-dimension operands where at least one side carries points
      const affA = this.affineOf(a);
      const affB = this.affineOf(b);
      // A9 : la route [Affine] gate elle aussi sur l'identité de tag (deux dims taggées
      // incompatibles NE combinENT PAS affinement — elles tombent sur addClass → ErrDim)
      // R74-Z2 : les tags EFFECTIFS se lisent d'ABORD depuis les ÉTATS affine (un
      // QUANTITY-pending porte son tag dans Synth.affine.asset, PAS dans son kind
      // « quantity ») puis des kinds — miroir du jumeau mesures (measAffineSynth lit
      // mfA.scale, pas le kind). AVANT : (1) deux pending combinés par ± renaissaient NUS
      // (le trou/sur-réjection R73 au bord double-pending) ; (2) le GATE ne voyait pas le
      // tag d'un pending ⇒ pending-chart + dim-BTC passait pour du PUR BTC et pending-BTC
      // + dim-ETH pour du PUR ETH (mélanges inter-actifs ACCEPTÉS, la doctrine ± contournée).
      const effTagA = affA?.asset !== undefined ? affA.asset : (a.kind.k === 'dim' ? a.kind.asset : undefined);
      const effTagB = affB?.asset !== undefined ? affB.asset : (b.kind.k === 'dim' ? b.kind.asset : undefined);
      const tagsOk = assetCompat(effTagA, effTagB);
      const affinePair = affA && affB && JSON.stringify(affA.dim) === JSON.stringify(affB.dim) && (this.hasPoint(a) || this.hasPoint(b));
      if (!tagsOk && affinePair) {
        // R74-Z2 : le REJET FRANC des mélanges inter-actifs à pending — sans lui, la route
        // affine refusée chutait vers addClass qui ne connaît pas les quantities : le mélange
        // circulait en quantity-warn SILENCIEUX (pending-chart + dim-BTC, pending-BTC +
        // dim-ETH). Miroir exact du message addClass (les kinds d'affichage portent les
        // tags EFFECTIFS — le « price » nu d'un pending redevient parlant).
        const showT = (dim0: Dim, t: import('./kinds.ts').AssetTag | undefined) => showKind({ k: 'dim', dim: dim0, pt: true, repr: F64, trepr: 'machine', ...(t !== undefined ? { asset: t } : {}) });
        return this.err('ErrDim', e, `${showT(affA.dim, effTagA)} ${op} ${showT(affB.dim, effTagB)} : dimension égale mais ACTIFS/DEVISES distincts — combiner via un ratio (a/b) ou convertir la devise via × fx (si seules les DEVISES diffèrent)`);
      }
      if (tagsOk && affinePair) {
        const lam = op === '+' ? affA.lam + affB.lam : affA.lam - affB.lam;
        const dim = affA.dim;
        // le tag commun ride la combinaison ((high+low)/2 d'un actif taggé reste price[B,Q])
        const tag = effTagA !== undefined || effTagB !== undefined ? assetMergeOf(effTagA, effTagB) : undefined;
        const at = tag !== undefined ? { asset: tag } : {};
        if (lam === 1) return synth({ k: 'dim', dim, pt: true, repr: F64, trepr: 'machine', ...at }, { affine: { lam: 1, dim, ...at } }); // R73-Z2 : le tag ride
        if (lam === 0) return synth({ k: 'dim', dim, pt: false, repr: F64, trepr: 'machine', ...at }, { affine: { lam: 0, dim, ...at } }); // R73-Z2
        // no warn HERE: an enclosing lit-÷/× may still normalize ((high+low)/2 → price);
        // [WarnAffine] fires at the CONSUMPTION site if λ stays ∉ {0,1} (warnDenormAffine)
        // R73-Z2 : l'état QUANTITY-pending PORTE le tag calculé (:tag) — il était JETÉ ici,
        // et la re-dérivation ×/÷ (Σλ→1/0) rendait un dim NU : (s.high+s.low)/2 d'une série
        // étrangère devenait l'implicite du CHART (trou de solidité : + close acceptait ;
        // sur-réjection : + s.close rejetait).
        return synth(QUANTITY, { affine: { lam, dim, ...at } });
      }
      // R78-Z2 : un pending prix TAGGÉ que la route [Affine] n'a PAS consommé (opérande
      // non-affine : osc/lit/dim-étrangère) retomberait vers addClass qui ne lit que les
      // KINDS — le tag de l'état se dissolvait en quantity nu : (s.high+s.low) − rsi
      // acceptait puis se mélangeait inter-actifs. Miroir du guard mesure « durci »
      // ci-dessus (lui vit AVANT la route : sa rescale early-return en amont ; ici le
      // gate vit APRÈS pour laisser les paires affines légales à leur route).
      {
        const pp = this.pxPendingOf(a) ?? this.pxPendingOf(b);
        if (pp) return this.errPxPending(e, pp);
      }
      const k = addClass(op, { kind: a.kind, constVal: a.cv }, { kind: b.kind, constVal: b.cv });
      if (k.k === 'top') {
        if (this.isReprMismatch(a.kind, b.kind)) {
          return this.err('ErrRepr', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : représentations incompatibles — conversion explicite (toDecimal/toFloat, duration↔period)`);
        }
        // A14 : gate d'identité d'unité — quick-fix toUnit (units §2/§3, le précédent USDT)
        if (measOfKind(a.kind) || measOfKind(b.kind)) {
          return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : ± exige l'unité IDENTIQUE — convertir explicitement via toUnit(_, ${showMeasTag(measOfKind(a.kind) ?? measOfKind(b.kind)!)}) ou tagger l'opérande nu (unit.*), jamais de coercition silencieuse`);
        }
        // R10-Z2 : dimension ÉGALE mais actifs/devises distincts ⇒ nommer le VRAI motif
        if (this.isAssetMismatch(a.kind, b.kind)) return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : dimension égale mais ACTIFS/DEVISES distincts — combiner via un ratio (a/b) ou convertir la devise via × fx (si seules les DEVISES diffèrent)`);
        // [R130→corrigé] deux dims DÉCIMALES de MÊME dim/actif dont la combinaison affine (Σλ,
        // ≥1 point) n'est pas fermée. La cause profonde : le décimal est CONST-plane en ANALYSE
        // (A11) — un `toDecimal(série)` est déjà refusé au lowering (« plan CONST seulement ») ;
        // l'ANALYSE calcule en f64 (les 84 kernels, l'equity/PnL), l'arithmétique décimale EXACTE
        // au runtime vit dans le plan APP (fills/soldes/ordres). Le générique « dimensions
        // incompatibles » MENTAIT (dims/tags/reprs identiques) ; on nomme le vrai plan.
        if (a.kind.k === 'dim' && b.kind.k === 'dim' && a.kind.repr.r === 'decimal' && b.kind.repr.r === 'decimal'
            && dimEq(a.kind.dim, b.kind.dim) && assetCompat(a.kind.asset, b.kind.asset) && (a.kind.pt || b.kind.pt)) {
          return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : arithmétique sur des prix DÉCIMAUX runtime — en ANALYSE le calcul est en f64 (indicateurs, equity/PnL) ; le décimal y sert de CONST (seuils/tailles de tick → toFloat pour combiner), l'exact runtime (montants/ordres) vit dans le plan APP. Pour une moyenne de prix : f64 (high + low) / 2`);
        }
        // #7 pixel-anchor (T7 — diagnostic SEUL, comportement inchangé) : hors coordonnée,
        // « dataExpr ± Npx » reste [ErrDim] PAR DESIGN (§4.5 : l'ancre composite est un
        // CONSTRUCTEUR de coordonnée à deux composantes, légale en `at:` seulement — PAS une
        // addition inter-sorte). Le générique « dimensions incompatibles » montrait
        // « price + num » (un px nu infère NUM, :2241) sans nommer la règle ni la sortie ;
        // on pointe §4.5. Même code ErrDim, même poison — l'anti-cascade est préservée.
        if (e.lhs.kind === 'Px' || e.rhs.kind === 'Px') {
          return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : un décalage « ± Npx » n'est légal que dans une COORDONNÉE « at: … » (§4.5) — hors coordonnée, « price ± px » est une addition inter-sorte`);
        }
        return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : dimensions incompatibles (l’addition exige la même dimension)`);
      }
      const cvAdd = a.cv !== undefined && b.cv !== undefined ? (op === '+' ? a.cv + b.cv : a.cv - b.cv) : undefined;
      const aMax = a.cvMax ?? a.cv, bMax = b.cvMax ?? b.cv;
      const sign = op === '-' && a.kind.k === 'lit' ? -1 : 1; // 0−close : λ=−1 (lit−pt flips)
      return synth(k, {
        cv: cvAdd,
        // worst-case bound rides `+` of non-negative bounds (capacity checks, §3.2.4c)
        cvMax: cvAdd ?? (op === '+' && aMax !== undefined && bMax !== undefined && aMax >= 0 && bMax >= 0 ? aMax + bMax : undefined),
        // R75-Z2 : l'affine produit ici porte le tag du kind — sans lui, `(0 − s.close) × 2`
        // devenait un pending {lam:−2} SANS asset dont la re-dérivation (÷−2) renaissait
        // price NU : `((0−s.close)×2)/(−2) + close` acceptait le mélange (et rejetait le
        // témoin same-asset) — la porte R73 exacte, rouverte par CE producteur.
        affine: k.k === 'dim' ? { lam: k.pt ? sign : 0, dim: k.dim, ...(k.asset !== undefined ? { asset: k.asset } : {}) } : null,
      });
    }
    if (op === '/') {
      // A11 : `÷` est LE seul op NON-FERMÉ du décimal — le scale cible et l'arrondi doivent
      // être EXPLICITES (`decimal.div(a, b, scale)`). Règle de LANGAGE ⇒ diagnostic d'infer
      // (le lowering garde la même garde en ceinture).
      const dA = a.kind.k === 'lit' || a.kind.k === 'dim' ? a.kind.repr.r === 'decimal' : false;
      const dB = b.kind.k === 'lit' || b.kind.k === 'dim' ? b.kind.repr.r === 'decimal' : false;
      if (dA || dB) {
        return this.err('ErrRepr', e, 'la division décimale est NON-FERMÉE (A11) — écrire decimal.div(a, b, scale) : scale cible et arrondi explicites');
      }
    }
    if (op === '%') {
      // A11 (revue Z6-F1) : le reste `%` n'est PAS un op décimal fermé — gaté à l'infer par
      // SYMÉTRIE avec `/` (sans quoi deux décimaux passaient l'infer et n'étaient rejetés que
      // tard au lowering). Convertir avec toFloat / decimal.round.
      const dA = a.kind.k === 'lit' || a.kind.k === 'dim' ? a.kind.repr.r === 'decimal' : false;
      const dB = b.kind.k === 'lit' || b.kind.k === 'dim' ? b.kind.repr.r === 'decimal' : false;
      if (dA || dB) return this.err('ErrRepr', e, 'le reste `%` n’est pas défini sur un décimal (A11) — convertir avec toFloat, ou re-quantifier avec decimal.round');
      // A14 §4 : le reste d'un POINT affine lit le zéro arbitraire de l'échelle (la classe
      // abs/sign/sum) → [ErrDim] ; les deltas restent légaux (δ du même tag). NOTE OWNER :
      // % n'est pas énuméré au ledger units §7 — décision dérivée du principe zéro-arbitraire,
      // à contresigner.
      const ptSide = [a.kind, b.kind].find((x) => measOfKind(x)?.bit === 'point');
      if (ptSide) {
        return this.err('ErrDim', e, `% sur un POINT affine (${showKind(ptSide)}) — le reste lit le zéro arbitraire de l'échelle (units §4) ; prendre le delta d'abord, ou meas.valueIn`);
      }
      // U4 acté (as-built) : reste = déplacement — même dimension exigée (table de ±),
      // résultat = δ(gauche) ; lit%lit→lit
      const probe = addClass('-', { kind: a.kind, constVal: a.cv }, { kind: b.kind, constVal: b.cv });
      if (probe.k === 'top') {
        if (this.isReprMismatch(a.kind, b.kind)) return this.err('ErrRepr', e, `${showKind(a.kind)} % ${showKind(b.kind)} : représentations incompatibles`);
        // R10-Z2 : dimension ÉGALE mais actifs/devises distincts ⇒ nommer le VRAI motif
        if (this.isAssetMismatch(a.kind, b.kind)) return this.err('ErrDim', e, `${showKind(a.kind)} % ${showKind(b.kind)} : dimension égale mais ACTIFS/DEVISES distincts — combiner via un ratio (a/b) ou convertir la devise via × fx (si seules les DEVISES diffèrent)`);
        return this.err('ErrDim', e, `${showKind(a.kind)} % ${showKind(b.kind)} : le reste exige la même dimension (comme ±)`);
      }
      const rk = a.kind.k === 'lit' && b.kind.k === 'lit' ? a.kind : delta(a.kind);
      const rcv = a.cv !== undefined && b.cv !== undefined && b.cv !== 0 ? a.cv % b.cv : undefined;
      return synth(rk, { cv: rcv, cvMax: rcv });
    }
    // × ÷
    const k = op === '*'
      ? mulClass({ kind: a.kind, constVal: a.cv }, { kind: b.kind, constVal: b.cv })
      : divClass({ kind: a.kind, constVal: a.cv }, { kind: b.kind, constVal: b.cv });
    if (k.k === 'top') {
      // A14 : messages dédiés quand une MESURE est en jeu — priorité sur le motif repr
      // générique. Un `meas × period calendaire` a un trepr distinct (machine↔calendar) que
      // isReprMismatch prendrait pour un mix de représentations, or le VRAI motif est le pont
      // temps (matérialiser la durée machine). Le mur mixte cède en revanche à un vrai
      // opérande DÉCIMAL (seul conflit de repr d'une mesure — toujours f64) → ErrRepr honnête.
      if (measOfKind(a.kind) || measOfKind(b.kind)) {
        const cal = [a.kind, b.kind].find((x) => x.k === 'dim' && x.dim.T === 1 && x.dim.P === 0 && x.dim.V === 0 && !x.pt && x.trepr === 'calendar');
        if (cal) {
          return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : un period CALENDAIRE (DST-aware, sans compte de secondes fixe) n'entre jamais au pont temps — matérialiser la duration MACHINE exacte d'abord (A10, units §2)`);
        }
        if (!isDecKind(a.kind) && !isDecKind(b.kind)) {
          return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : une mesure ne compose jamais avec un kind dimensionnel (le mur mixte, units §2) — strip explicite via meas.value si le scalaire est voulu`);
        }
      }
      // R24-Z6 : nommer le VRAI motif — miroir des fabricants ± (:combineBinary '+') et % :
      // le mix f64↔décimal sur × recevait « dimensionnellement indéfinie » (code ErrDim)
      // quand la cause est le REPR — le + jumeau dit ErrRepr net.
      if (this.isReprMismatch(a.kind, b.kind)) {
        return this.err('ErrRepr', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : représentations incompatibles — conversion explicite (toDecimal/toFloat)`);
      }
      // R24-Z6 (verdict final) : le ⊤ de la jambe KIND sur un scale-somme > 38 (decimalMul
      // borné, miroir mulDec R10) garde le message HISTORIQUE du decFold — même code ErrArg,
      // même libellé (« dépassement de la borne au produit »), émis un cran plus tôt.
      const sOf = (kk: Kind): number | null => ((kk.k === 'lit' || kk.k === 'dim') && kk.repr.r === 'decimal' ? kk.repr.scale : null);
      const sA = sOf(a.kind), sB = sOf(b.kind);
      if (op === '*' && sA !== null && sB !== null && sA + sB > 38) {
        return this.err('ErrArg', e, `décimal : dépassement de la borne au produit (A11 — la précision déclarée EST le contrat de domaine)`);
      }
      // R120-Z2 (ruling owner « × différencié ») + R121-Z2 : nommer le VRAI motif quand la
      // cause est l'ACTIF, pas la dimension — discriminé par RE-CALCUL à tags EFFACÉS (si le
      // produit NU se définit, le ⊤ venait du gate d'actif de tagDimResult — jamais un mensonge
      // inverse sur un vrai clash dimensionnel). R121 : le miroir de l'IMPLICITE (kinds :1149) —
      // `close × series(...)` recevait ENCORE le générique menteur : le fabricant lisait l'asset
      // BRUT (undefined) au lieu de refléter le sentinel du chart que tagDimResult substitue
      // AVANT de gater (la leçon R117 appliquée au fabricant de message lui-même).
      // [R123-Z2] OQ-AC1 : le RÉCIPROQUE d'un dim TAGGÉ (lit/sans-dim ÷ price[B,Q]…) — nommer
      // la VRAIE règle (aucune arête lit÷price §3.3), jamais le générique « indéfinie » ni un
      // faux « ACTIFS distincts » (il n'y a qu'UN actif). Le mur meas (A14) reste au générique.
      if (op === '/' && b.kind.k === 'dim' && b.kind.asset !== undefined
          && (a.kind.k === 'lit' || a.kind.k === 'ratio' || a.kind.k === 'osc' || (a.kind.k === 'num' && !a.kind.meas))) {
        return this.err('ErrDim', e, `${showKind(a.kind)} / ${showKind(b.kind)} : le RÉCIPROQUE d'un prix/level/volume TAGGÉ est refusé — aucune arête lit ÷ price dans la dispatch énumérée (§3.3, ruling OQ-AC1) ; inverser un TAUX : 1 ÷ fx[Q1/Q2] → fx[Q2/Q1] ; reconvertir un prix : × fx ou ÷ fx`);
      }
      // [R123-Z2] véracité du MISMATCH fx (la leçon-fabricant R121 sur la famille fx) : la
      // conversion gate sur le dénominateur (×) / numérateur (÷) du taux = la quote à
      // convertir ; une paire inadaptée est une erreur de SÉRIE [R120], pas une « opération
      // dimensionnellement indéfinie ».
      if ((a.kind.k === 'dim' && b.kind.k === 'ratio' && b.kind.fx !== undefined)
          || (b.kind.k === 'dim' && a.kind.k === 'ratio' && a.kind.fx !== undefined && op === '*')) {
        return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : paire fx INADAPTÉE — la conversion gate sur ${op === '*' ? 'le DÉNOMINATEUR' : 'le NUMÉRATEUR'} du taux (la quote à convertir doit le matcher — [R120]) ; re-dériver le bon taux (priceA ÷ priceB même-base) ou l'inverser (1 ÷ fx)`);
      }
      if (a.kind.k === 'dim' && b.kind.k === 'dim') {
        const strip = (kk: Extract<Kind, { k: 'dim' }>): Kind => ({ ...kk, asset: undefined });
        const bare = op === '*'
          ? mulClass({ kind: strip(a.kind), constVal: a.cv }, { kind: strip(b.kind), constVal: b.cv })
          : divClass({ kind: strip(a.kind), constVal: a.cv }, { kind: strip(b.kind), constVal: b.cv });
        if (bare.k !== 'top') {
          const ta = a.kind.asset, tb = b.kind.asset;
          const qClash = ta?.quote != null && tb?.quote != null && ta.quote !== tb.quote;
          const oneImplicit = (ta === undefined) !== (tb === undefined);
          const cause = qClash ? 'DEVISES distinctes' : oneImplicit ? 'ACTIF IMPLICITE du chart × actif concret (inconnaissable à la compile — series() explicite des deux côtés)' : 'ACTIFS distincts';
          const regle = op === '*'
            ? 'un produit cross-actif n\'est défini qu\'à MÊME devise concrète des deux côtés (la base s\'élargit alors en ⊤base, ruling R120 miroir ÷)'
            : 'un quotient cross-actif exige une composante partagée (même base ⇒ fx, même devise ⇒ ratio — R99)';
          return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : ${cause} — ${regle} ; pour une covariance/un β prêts-à-l'emploi : stat.covar/fin.rollOls`);
        }
      }
      return this.err('ErrDim', e, `${showKind(a.kind)} ${op} ${showKind(b.kind)} : opération dimensionnellement indéfinie`);
    }
    // A14 : collision cross-symbole d'une famille au ×/÷ ⇒ folds exacts en forme FUSIONNÉE
    // (multiplicateurs entiers par-opérande + une division de résultat — voir MeasFoldAnn),
    // enregistrés par-site pour l'abaissement (units §2). La jambe {s:1} d'une duration
    // MACHINE (le pont) entre dans la composition via measLegOf — la normalisation h→s la
    // voit. Le cv const-foldé est alors abandonné (il ignorerait le fold — le DAG
    // re-const-folde les nœuds de fold lui-même).
    let measFolded = false;
    if ((measOfKind(a.kind) || measOfKind(b.kind)) && (op === '*' || op === '/')) {
      const comp = measCompose(measLegOf(a.kind), measLegOf(b.kind), op === '/');
      if (!ratIsOne(comp.ratL) || !ratIsOne(comp.ratR)) {
        // la forme FUSIONNÉE : produits n·d en BigInt EXACT, UNE conversion Number
        // (correctly-rounded) par constante émise — jamais de double-arrondi
        const ann: MeasFoldAnn = {};
        if (op === '*') {
          const l = Number(comp.ratL.n), r = Number(comp.ratR.n), div = Number(comp.ratL.d * comp.ratR.d);
          if (l !== 1) ann.l = l;
          if (r !== 1) ann.r = r;
          if (div !== 1) ann.div = div;
        } else {
          const l = Number(comp.ratL.n * comp.ratR.d), r = Number(comp.ratR.n * comp.ratL.d);
          if (l !== 1) ann.l = l;
          if (r !== 1) ann.r = r;
        }
        this.recordMeasFold(e, ann);
        measFolded = true;
      }
    }
    const cv = !measFolded && a.cv !== undefined && b.cv !== undefined
      ? (op === '*' ? a.cv * b.cv : a.cv / b.cv)
      : undefined;
    const mulMax = !measFolded && op === '*' && (a.cvMax ?? a.cv) !== undefined && (b.cvMax ?? b.cv) !== undefined &&
      (a.cvMax ?? a.cv)! >= 0 && (b.cvMax ?? b.cv)! >= 0
      ? (a.cvMax ?? a.cv)! * (b.cvMax ?? b.cv)! : undefined;
    // A14 §4 : λ-scaling des MESURES affines par lit-×/lit-÷ ((a+b)/2 → midpoint point).
    // Le K-POINT nu n'y passe pas (le carve-out produit offset-0 l'a déjà composé
    // K-linéaire → K·delta — le golden tempK(300)×2) mais un PENDING d'échelle K (issu
    // d'un ± de points K) DOIT se λ-rescaler comme °C : (tempK+tempK)/2 est un midpoint
    // légal. Un coefficient NON-const sur un point/pending = [ErrDim] (λ const-foldés).
    {
      const measSide = (x: Synth, y: Synth): { mf: NonNullable<ReturnType<Infer['measAffineOf']>>; x: Synth; lit: Synth } | null => {
        const mf = this.measAffineOf(x);
        return mf && y.kind.k === 'lit' ? { mf, x, lit: y } : null;
      };
      const ms = op === '*' ? (measSide(a, b) ?? measSide(b, a)) : op === '/' ? measSide(a, b) : null;
      if (ms && ms.mf.lam !== 0) { // deltas (λ=0) composent linéairement — pas de λ-tracking
        // seul le POINT-KIND K nu route vers le carve-out produit ; un pending K λ-rescale
        const kPointKind = measOfKind(ms.x.kind)?.bit === 'point' &&
          ms.mf.scale.units.length === 1 && ms.mf.scale.units[0].sym === 'K';
        if (!kPointKind) {
          const c = ms.lit.cv;
          if (c === undefined) {
            return this.err('ErrDim', e, `coefficient non-constant sur un POINT affine — les λ d'une combinaison [Affine] sont const-foldés (units §4) ; quick-fix meas.valueIn`);
          }
          const lam = op === '*' ? ms.mf.lam * c : (c !== 0 ? ms.mf.lam / c : ms.mf.lam);
          const cvS = a.cv !== undefined && b.cv !== undefined ? (op === '*' ? a.cv * b.cv : a.cv / b.cv) : undefined;
          return this.measAffineSynth(lam, ms.mf.scale, { cv: cvS, maybeNa: a.maybeNa || b.maybeNa || undefined });
        }
      }
    }
    {
      // A14 §4 : pending non consommé par le λ-rescale ci-dessus ((2·tempC) × ratio…) → durci
      const pend = this.measPendingOf(a) ?? this.measPendingOf(b);
      if (pend) return this.errMeasPending(e, pend.lam);
    }
    // λ scaling through lit-× / lit-÷ (A7)
    let affine: Synth['affine'] = null;
    if (op === '*') {
      const affB = this.affineOf(b);
      const affA = this.affineOf(a);
      if (a.kind.k === 'lit' && a.cv !== undefined && affB) affine = { lam: affB.lam * a.cv, dim: affB.dim, ...(affB.asset !== undefined ? { asset: affB.asset } : {}) }; // R73-Z2
      if (b.kind.k === 'lit' && b.cv !== undefined && affA) affine = { lam: affA.lam * b.cv, dim: affA.dim, ...(affA.asset !== undefined ? { asset: affA.asset } : {}) }; // R73-Z2
    } else if (op === '/' && b.kind.k === 'lit' && b.cv !== undefined && b.cv !== 0) {
      const affA = this.affineOf(a);
      if (affA) affine = { lam: affA.lam / b.cv, dim: affA.dim, ...(affA.asset !== undefined ? { asset: affA.asset } : {}) }; // R73-Z2
    }
    // a λ-scaling that lands on Σ=1/Σ=0 re-derives the affine kind ((high+low)/2 → price) ;
    // symmetrically, a lone POINT scaled to λ∉{0,1} (2·high) degrades to quantity — same
    // [Affine] Σλ rule as +/-, so the ×-spelling cannot bypass [WarnAffine]
    if (affine && k.k === 'quantity') {
      if (affine.lam === 1) return synth({ k: 'dim', dim: affine.dim, pt: true, repr: F64, trepr: 'machine', ...(affine.asset !== undefined ? { asset: affine.asset } : {}) }, { cv, affine }); // R73-Z2 : restaure le tag ridé
      if (affine.lam === 0) return synth({ k: 'dim', dim: affine.dim, pt: false, repr: F64, trepr: 'machine', ...(affine.asset !== undefined ? { asset: affine.asset } : {}) }, { cv, affine }); // R73-Z2
    }
    if (affine && affine.lam !== 0 && affine.lam !== 1 && k.k === 'dim' && k.pt) {
      return synth(QUANTITY, { cv, affine });
    }
    // R78-Z2 : un pending prix TAGGÉ non consommé par le λ-scaling ci-dessus (opérande
    // non-lit : osc/série/pending — dont le dénominateur réciproque 1/pending) sortirait
    // en kinds-only, l'état et son tag dissous : (s.high+s.low)×rsi se mélangeait ensuite
    // inter-actifs. Miroir du guard mesure (:2897), placé APRÈS les poses lit pour
    // laisser (s.h+s.l)×2 / ÷2 rider — le durci ne mord que si l'état meurt ici.
    if (!affine) {
      const pp = this.pxPendingOf(a) ?? this.pxPendingOf(b);
      if (pp) return this.errPxPending(e, pp);
    }
    return synth(k, { cv, cvMax: cv ?? mulMax, affine });
  }

  /** two scalars whose ONLY incompatibility is the representation tag (f64/decimal or
   * machine/calendar on the same or literal dimension) — the [ErrRepr] channel. */
  private isReprMismatch(a: Kind, b: Kind, catAdvice: { signal?: boolean; dir?: boolean } = {}): boolean {
    const reprOf = (k: Kind) => (k.k === 'dim' || k.k === 'lit' ? k.repr.r : 'f64');
    const trOf = (k: Kind) => (k.k === 'dim' ? k.trepr : 'machine');
    if (!isScalar(a) || !isScalar(b)) return false;
    // R25-Z6 : signal/dir (catégoriels, f64 par nature) — le conseil « conversion » n'est
    // honnête que si le JUMEAU f64 de l'op est légal, et c'est l'OPÉRATEUR qui le sait :
    // `1.5 > true`, `dir == 1`, `cond ? true : 1.5` sont ACCEPTÉS (toFloat répare donc
    // vraiment) ; `1.5 + true` est [ErrDim] (toFloat ne répare rien — `1.50d + true`
    // recevait le conseil MENTEUR). L'appelant déclare les catégories où le remède marche ;
    // hors déclaration, un signal/dir ⇒ pas un ErrRepr (le générique honnête prend la main).
    if ((a.k === 'signal' || b.k === 'signal') && catAdvice.signal !== true) return false;
    if ((a.k === 'dir' || b.k === 'dir') && catAdvice.dir !== true) return false;
    // R24-AUDIT : dim × scalaire SANS-dim (ratio/osc/num — f64 par nature, sans repr) est
    // une op LÉGALE en f64 (D × sans-dim → D) — quand elle échoue, la seule cause possible
    // côté repr mérite son nom (dim·dec × osc recevait « dimensionnellement indéfinie »).
    // L'exclusion signal/dir du 3ᵉ disjunct reste LOAD-BEARING même caller-autorisé : les
    // jumeaux f64 DIM×catégoriel échouent TOUS (`close == true` → ErrDim) — l'autorisation
    // de l'appelant ne vaut que pour un LIT (seul jumeau accepté).
    const dimsComparable = a.k === 'lit' || b.k === 'lit' ||
      (a.k === 'dim' && b.k === 'dim' && JSON.stringify(a.dim) === JSON.stringify(b.dim)) ||
      (((a.k === 'dim') !== (b.k === 'dim')) && a.k !== 'signal' && b.k !== 'signal' && a.k !== 'dir' && b.k !== 'dir');
    return dimsComparable && (reprOf(a) !== reprOf(b) || trOf(a) !== trOf(b));
  }

  /** A14 §4 : un synth PENDING = une combinaison affine de mesure NON normalisée
   * (Σλ∉{0,1}) — le durcissement de l'escape [Affine] : elle n'est consommable QUE par la
   * normalisation λ (±-même-échelle, lit-×/÷) ; partout ailleurs = [ErrDim] (jamais le
   * quantity+WARN des prix — « no scale-independent reading at all », units §4). */
  private measPendingOf(s: Synth): { lam: number } | null {
    return s.measAffine && s.measAffine.lam !== 0 && s.measAffine.lam !== 1 ? s.measAffine : null;
  }
  private errMeasPending(at: { from: number; to: number }, lam: number): Synth {
    return this.err('ErrDim', at, `combinaison affine de mesure NON normalisée (Σλ = ${lam}) — seuls Σλ=1 (point : midpoint/lerp) et Σλ=0 (delta) ont une lecture scale-indépendante (units §4) ; normaliser (…/${lam}) ou sortir via meas.valueIn`);
  }

  /** A14-R3 (spec §2 [CallPoly]) : un POINT affine à une demande de num NU est EXCLU du tier
   * ≤lossy — le site est scale-ambigu pour lui (le rationale du point-strip) ⇒ le code est
   * `[ErrDim]` + quick-fix valueIn, PINNÉ PAR LE TEXTE SCELLÉ (« meas[°C·point] ≤ num =
   * [ErrDim] ») — jamais l'ErrArg générique d'incoercibilité. Ne mord QUE le point (delta/
   * linéaire gardent le WARN ≤lossy) et QUE le num NU (les autres kinds gardent leur rejet
   * propre). UNE source de vérité pour les 3 routes génériques (checkAgainst / applySig /
   * charge de variant). */
  private errPointAtBareNum(at: { from: number; to: number }, v: Synth, want: Kind): boolean {
    const mt = measOfKind(v.kind);
    if (!mt || mt.bit !== 'point' || want.k !== 'num' || measOfKind(want)) return false;
    this.err('ErrDim', at, `un POINT affine (${showKind(v.kind)}) à un site num NU est scale-ambigu — l'exclusion du tier ≤lossy (units §2) ; nommer l'échelle via meas.valueIn`);
    return true;
  }

  /** A14-R6 (§2 [CallPoly] « a bare-num site never strips the unit silently ») : les sites
   * ORDINAUX (index READ, gather, mat.at, dscale) gardent leur ADMISSION R79-Z2 (prédicat
   * leq-NUM exact, verdicts INCHANGÉS) mais le strip d'une MESURE y devient BRUYANT, comme
   * aux routes [CallPoly]. Le hazard est réel : l'ordinal lit la valeur BRUTE — toUnit
   * (value-preserving comme MESURE) change la valeur lue, donc l'élément visé (v[cm(300)]
   * = OOB/na là où v[toUnit(cm(300),m)] = v[3]). Meas-SEUL : le silence des dims A9 aux
   * ordinaux est la forme R79-Z2 souveraine, hors A14. */
  private warnOrdinalStrip(at: { from: number; to: number }, k: Kind, what: string): void {
    if (measOfKind(k)) this.warn('WarnLossy', at, `coercition avec perte ${showKind(k)} → num : ${what} lit la valeur BRUTE (toUnit changerait la valeur lue) — strip explicite via meas.value`);
  }

  /** A14-R7 : le miroir READ de v[i] (:2346) pour les positions ORDINALES des handlers
   * conteneurs (dequeCall/treeCall vérifient leurs args EUX-MÊMES, hors applySig/measMathHook
   * — l'énumération R6 par pattern leq-NUM les a manqués) : le point/dim n'y gataient NULLE
   * PART (violation de l'invariant R5 « le point gate à tout site num ») et le strip meas
   * était SILENCIEUX (deque.at(cm(200))=na vs at(toUnit(cm(200),m))=élément 2 — le hazard
   * R6 exact). Rend le MESSAGE d'erreur (l'appelant émet via son bad()) ou null (admis,
   * warn meas posé). */
  private ordinalArgGate(at: { from: number; to: number }, k: Kind, what: string): string | null {
    // le DÉCIMAL est EXCLU du gate : la campagne collections route les handles/indices
    // décimaux vers sa ceinture A11 NOMMÉE au dag (« convertir avec toFloat », miroir
    // S4-R3/R6 — contrat voisin SOUVERAIN) ; l'intercepter ici servirait un générique pire.
    if (k.k !== 'bot' && !isDecKind(k) && leq(k, NUM) === false) return `${what} est ordinal (num) — reçu ${showKind(k)}`;
    this.warnOrdinalStrip(at, k, what);
    return null;
  }

  /** A14-R14/R15 : le message du gate-clé des lecteurs d'égalité — le CONSEIL suit la clé
   * du conteneur (véracité R15) : clé taggée → toUnit (convertir la requête) ; clé NUE
   * (map widené R100 ou num pure) → strip la requête via meas.value (toUnit n'y convertit
   * vers rien). Le CODE ErrDim est le même dans les deux cas. */
  private measKeyGateMsg(verb: string, keyK: Kind, probeK: Kind): string {
    const advice = measOfKind(keyK)
      ? `toUnit d'abord`
      : `la clé du conteneur est NUE (num) — strip la requête via meas.value`;
    return `${verb} : clé-requête ${showKind(probeK)} vs clé ${showKind(keyK)} — l'appartenance compare ([CmpEq]) : tags meas IDENTIQUES exigés, ${advice} (units §2)`;
  }

  /** R75-Z2 : le jumeau PRIX de measPendingOf, restreint aux pendings dont l'affine PORTE
   * un tag A9 — un tel état RIDE les passe-valeur (delay/[At]/bind/ref) et MEURT franc à
   * tout site qui l'effacerait (join de branches, α-kernel, élément, champ) : son kind
   * quantity est MUET sur l'actif, le figer dissoudrait le tag en silence (A9). Le pending
   * chart-implicite (asset absent) garde ses échappements quantity+WARN — privilège R72. */
  private pxPendingOf(s: Synth): { lam: number; dim: Dim; asset: import('./kinds.ts').AssetTag } | null {
    const af = s.affine;
    return s.kind.k === 'quantity' && af && af.lam !== 0 && af.lam !== 1 && af.asset !== undefined
      ? { lam: af.lam, dim: af.dim, asset: af.asset }
      : null;
  }
  private errPxPending(at: { from: number; to: number }, p: { lam: number; dim: Dim; asset: import('./kinds.ts').AssetTag }): Synth {
    const shown = showKind({ k: 'dim', dim: p.dim, pt: true, repr: F64, trepr: 'machine', asset: p.asset });
    return this.err('ErrDim', at, `combinaison affine NON normalisée (Σλ = ${p.lam}) de points ${shown} — le tag A9 ne se dissout jamais en silence : normaliser (…/${p.lam}) avant de lier ; hl2/hlc3/ohlc4 pour les moyennes OHLC`);
  }

  /** A14 §4 : lecture affine d'un synth de MESURE — un point standalone vaut λ=1, un delta
   * λ=0 ; un pending (combinaison non normalisée) porte son λ accumulé. Les mesures
   * LINÉAIRES ne routent pas ici (bit dégénéré — l'identité addClass suffit). */
  private measAffineOf(s: Synth): { lam: number; scale: MeasTag } | null {
    if (s.measAffine) return s.measAffine;
    const tag = measOfKind(s.kind);
    if (tag && isAffineStandalone(tag) && tag.bit) {
      return { lam: tag.bit === 'point' ? 1 : 0, scale: { units: tag.units } };
    }
    return null;
  }

  /** kind + synth d'un résultat Σλ (§4) : λ=1 → POINT ; λ=0 → DELTA (l'anomalie zéro-somme
   * est un delta scale-indépendant) ; sinon PENDING (quantity porteur du λ — DURCI en
   * [ErrDim] s'il échappe à la normalisation : bind/plot/α, jamais un WARN). */
  private measAffineSynth(lam: number, scale: MeasTag, extra: Partial<Synth> = {}): Synth {
    if (lam === 1) return synth(measNum({ units: scale.units, bit: 'point' }), { ...extra, measAffine: { lam: 1, scale } });
    if (lam === 0) return synth(measNum({ units: scale.units, bit: 'delta' }), { ...extra, measAffine: { lam: 0, scale } });
    return synth(QUANTITY, { ...extra, measAffine: { lam, scale } });
  }

  /** R10-Z2 : deux dims dont la SEULE incompatibilité est le tag d'actif (A9) — dimension
   * ÉGALE, actifs/devises non-coercibles. Sert à nommer le VRAI motif dans ±/%/cmpOrd (le
   * générique « dimensions incompatibles » imputait la dimension, qui est égale). */
  private isAssetMismatch(a: Kind, b: Kind): boolean {
    return a.k === 'dim' && b.k === 'dim' && dimEq(a.dim, b.dim) && !assetCompat(a.asset, b.asset);
  }

  private affineOf(s: Synth): NonNullable<Synth['affine']> | null {
    if (s.affine) return s.affine;
    if (s.kind.k === 'dim' && s.kind.repr.r === 'f64' && s.kind.trepr === 'machine') {
      // R73-Z2 : la SYNTHÈSE d'affine depuis un dim direct porte son tag (une sortie de
      // kernel taggée re-scalée — sma(s.close,2)*2/2 — dissolvait sinon, même chaîne).
      return { lam: s.kind.pt ? 1 : 0, dim: s.kind.dim, ...(s.kind.asset !== undefined ? { asset: s.kind.asset } : {}) };
    }
    return null;
  }
  private hasPoint(s: Synth): boolean {
    return (s.kind.k === 'dim' && s.kind.pt) || (s.affine !== null && s.affine !== undefined && s.affine.lam !== 0);
  }
  /** A14-R27 : un meas-POINT affine A14 quelque part dans κ (récursif record/vec/variant) —
   * le déclencheur de la sonde anti-blanchiment (l'axe du dommage : Σλ=n casse valueIn).
   * L'axe px A9 (dim.pt, carry affine) est EXCLU à dessein : souverain, WarnAffine par
   * doctrine — jamais sondé. */
  private hasMeasPointDeepK(k: Kind): boolean {
    if (k.k === 'num') return k.meas !== undefined && k.meas.bit === 'point';
    if (k.k === 'record') return k.fields.some((f) => this.hasMeasPointDeepK(f.kind));
    if (k.k === 'vec') return this.hasMeasPointDeepK(k.el);
    if (k.k === 'variant') return k.ctors.some((c) => c.payload.some((p) => this.hasMeasPointDeepK(p)));
    return false;
  }
  /** A14-R28c : un tag meas (point OU covariant) quelque part dans κ — le déclencheur de la
   * re-frappe HONNÊTE d'unfold (el périmé). Même exclusion px/asset que le frère point. */
  private hasMeasAnyDeepK(k: Kind): boolean {
    if (k.k === 'num') return k.meas !== undefined;
    if (k.k === 'record') return k.fields.some((f) => this.hasMeasAnyDeepK(f.kind));
    if (k.k === 'vec') return this.hasMeasAnyDeepK(k.el);
    if (k.k === 'variant') return k.ctors.some((c) => c.payload.some((p) => this.hasMeasAnyDeepK(p)));
    return false;
  }
  /** A14-R30 : le déclencheur POSITIONNEL — « une POSITION du join a gagné ce que la même
   * position du seed n'avait pas » (record par NOM, vec par élément, variant par
   * ctor+payload ; divergence de forme → conservateur « gagné » : le détecteur est une
   * sonde, sur-sonder est sûr — une re-frappe légale garde la loi passe-0). Leçon-axes R20
   * appliquée aux préconditions R27/R28 ELLES-MÊMES : la comparaison whole-kind
   * (∃-récursion sur UN côté) laissait un frère point DECOY dans le seed masquer le champ
   * lit-seedé qui somme — {sum: 0.0, last: tempC(0)} re-ouvrait la classe SUM entière. */
  private measGainedDeepK(jK: Kind, seedK: Kind, has: (k: Kind) => boolean): boolean {
    if (jK.k === 'record' && seedK.k === 'record') {
      return jK.fields.some((f) => {
        const g = seedK.fields.find((x) => x.name === f.name);
        return g === undefined ? has(f.kind) : this.measGainedDeepK(f.kind, g.kind, has);
      });
    }
    if (jK.k === 'vec' && seedK.k === 'vec') return this.measGainedDeepK(jK.el, seedK.el, has);
    if (jK.k === 'variant' && seedK.k === 'variant') {
      return jK.ctors.some((c) => {
        const g = seedK.ctors.find((x) => x.name === c.name);
        return g === undefined || g.payload.length !== c.payload.length
          ? c.payload.some((p) => has(p))
          : c.payload.some((p, i) => this.measGainedDeepK(p, g.payload[i], has));
      });
    }
    return has(jK) && !has(seedK);
  }

  // ── calls ([Call]/[CallPoly]/[Ctor]/UFCS §4.6) ─────────────────────────────

  /** D16 F1 (revue 4) : la classification « ce receveur EST un namespace VIVANT » —
   * SOURCE UNIQUE partagée entre le ROUTAGE ns et le gate d'étiquettes de call(). Les
   * namespaces container-ctor (Map/Set/Tree/Deque) et `tree` cèdent au SHADOWING
   * utilisateur (types OU env — S2 R2-F6, S3.4 R1-F9) ; la dupliquer au gate avait
   * OUBLIÉ ces gardes → `Map = close` + `Map.g(b: 5)` (UFCS d'un def) était FAUSSEMENT
   * rejeté à l'infer pendant que le dag (nsRecv shadow-aware) acceptait — un programme
   * VALIDE mort en prod. Miroir dag : nsRecv (dag.call). */
  private nsReceiverLive(name: string, env: Env): boolean {
    if (NAMESPACES[name] === undefined) return false;
    if (CONTAINER_CTOR_NS.has(name)
      && (this.types.aliases.has(name) || this.types.records.has(name) || this.types.variants.has(name) || env.lookup(name) !== null)) return false; // R2 F6 : garde TYPES **et** ENV
    // S3.4 (R1 F9) : `tree` MINUSCULE est un nom de liaison NATUREL pour une valeur
    // d'arbre — un `tree` lié (env ou type) redevient un receveur UFCS normal
    if (name === 'tree'
      && (env.lookup('tree') !== null || this.types.aliases.has('tree') || this.types.records.has('tree') || this.types.variants.has('tree'))) return false;
    // #14b H-b (même patron que `tree`) : `color` est un nom de liaison NATUREL — bindable en
    // position d'EXPRESSION (`let color = … in color.f(…)`, paramètre de def), seule la TÊTE
    // d'instruction est prise par ckw<"color">. Un `color` lié par l'utilisateur redevient donc
    // un receveur UFCS normal ; sans cette garde, `color.foo(1)` sur SA valeur régresserait en
    // [ErrUnbound] « color.foo » est inconnu. Miroir dag : nsRecv (dag.call).
    if (name === 'color'
      && (env.lookup('color') !== null || this.types.aliases.has('color') || this.types.records.has('color') || this.types.variants.has('color'))) return false;
    return true;
  }

  /** P1-c c.2 (D-C2) : le receveur d'un DERNIER RECOURS stdlib — vrai ssi le nom n'est
   * résolu par RIEN d'existant (liaison, def, ctor, type utilisateur, namespace builtin :
   * « hier errorait », doctrine noms-jamais-réservés — un `order` utilisateur shadow) ET
   * nomme un namespace du prélude. La garde NAMESPACES est structurellement redondante
   * (order/pred/fn/agg n'y sont pas) mais gèle l'ordre de préséance si un nom y entrait. */
  private stdlibReceiver(name: string, env: Env): boolean {
    return env.lookup(name) === null && !this.defs.has(name) && !this.ctors.has(name)
      && !this.types.variants.has(name) && !this.types.records.has(name) && !this.types.aliases.has(name)
      && NAMESPACES[name] === undefined && stdlibNs(name);
  }

  /** P1-c c.3 (M10) — miroir-LITE de la normalisation M6 du lowering (mêmes SINGLETONS) :
   * ce comparateur normalisera-t-il en CLÉS (réseau partagé, borne VEC_SORT_MAX) ? La gate
   * N_CMP_MAX ne frappe que ce qui restera un réseau INLINÉ. Reconnaissance par IDENTITÉ :
   * def === asc/desc ; lam.body === rhs de l'Arrow singleton de by/byDesc (clé extraite au
   * lowering) / reverse/then (récursion sur les captures — env.lookup, le rail fn du Synth).
   * `sel` et tout corps utilisateur → false (réseau cmp). Approximation SÛRE : un faux
   * `false` sur-refuse à n > N_CMP_MAX (fail-closed), jamais l'inverse. */
  private cmpNormalizesToKeys(v: FnVal): boolean {
    if (v.fk === 'def') return v.def === stdlibLookup('order', 'asc')?.def || v.def === stdlibLookup('order', 'desc')?.def;
    if (v.fk === 'sel') return false;
    const rhs = (q: string): Expr | undefined => {
      const b = stdlibBody(q);
      return b !== undefined && b.kind === 'Arrow' ? b.rhs : undefined;
    };
    if (v.body === rhs('order.by') || v.body === rhs('order.byDesc')) {
      const pv = v.env.lookup('p');
      return pv !== null && pv.fn !== undefined; // c-2 HIGH-3 : p NON-fonction ⇒ 'cmp' (le corps reprend le typage : le refus ErrArg « lié à une DONNÉE » d'origine revient — miroir exact du dag 'cmp')
    }
    if (v.body === rhs('order.reverse')) {
      const c = v.env.lookup('c');
      return c !== null && c.fn !== undefined && this.cmpNormalizesToKeys(c.fn);
    }
    if (v.body === rhs('order.then')) {
      const c1 = v.env.lookup('c1');
      const c2 = v.env.lookup('c2');
      return c1 !== null && c1.fn !== undefined && c2 !== null && c2.fn !== undefined
        && this.cmpNormalizesToKeys(c1.fn) && this.cmpNormalizesToKeys(c2.fn);
    }
    return false;
  }

  /** c-1 HIGH-1 : les CLÉS d'un comparateur normalisable — le pendant EXTRACTION de
   * cmpNormalizesToKeys (mêmes singletons ; null = clé IDENTITÉ, asc/desc). Sert le
   * funnel : un comparateur qui normalise ne type JAMAIS son corps (le `<` d'order.asc
   * n'est pas émis — la normalisation M6 extrait p et route le réseau CLÉ) ; on type
   * CHAQUE clé sur l'élément, le miroir exact du chemin nu. Précondition :
   * cmpNormalizesToKeys(v) === true. */
  private cmpKeysOf(v: FnVal): Array<FnVal | null> {
    if (v.fk === 'def') return [null];
    if (v.fk === 'sel') return [];
    const rhs = (q: string): Expr | undefined => {
      const b = stdlibBody(q);
      return b !== undefined && b.kind === 'Arrow' ? b.rhs : undefined;
    };
    if (v.body === rhs('order.by') || v.body === rhs('order.byDesc')) {
      const pv = v.env.lookup('p');
      return pv !== null && pv.fn !== undefined ? [pv.fn] : []; // p non-fn = jamais normalisé (HIGH-3) — le repli identité mentait
    }
    if (v.body === rhs('order.reverse')) {
      const c = v.env.lookup('c');
      return c !== null && c.fn !== undefined ? this.cmpKeysOf(c.fn) : [];
    }
    if (v.body === rhs('order.then')) {
      const c1 = v.env.lookup('c1');
      const c2 = v.env.lookup('c2');
      return [
        ...(c1 !== null && c1.fn !== undefined ? this.cmpKeysOf(c1.fn) : []),
        ...(c2 !== null && c2.fn !== undefined ? this.cmpKeysOf(c2.fn) : []),
      ];
    }
    return [];
  }

  /** P1-c c.3 : la valeur est-elle un APPEL d'un COMBINATEUR de comparateurs du prélude
   * (`order.by/byDesc/then/reverse`, receveur stdlib au DERNIER recours — un `order`
   * utilisateur shadow) ? Gate structurel ÉTROIT des positions de tri FLEX : un tel appel
   * mentionnant `_` n'appartient pas au wrap T8 (ses `_` vivent dans SES arguments,
   * lecture D-B1) — hier le wrap l'avalait et refusait TOUJOURS « rend une FONCTION »
   * (les 4 combinateurs rendent une fonction) : aucun programme accepté ne change. */
  /** c-5 F-4 : l'appel d'un combinateur du prélude À POSITIONS-FONCTION (pred.not/all/
   * any, fn.compose/pipe, order.* — appliedParamIdx non vide) : son `_` vit dans SES
   * arguments-fonction (lecture D-B1 interne), la sonde est LIBRE de le router — la
   * justification du carve-out cmp (« un combinateur rend toujours une fonction : le
   * wrap était TOUJOURS refusé, aucun programme accepté capturé ») vaut mot pour mot.
   * v1 : aucun membre à positions MIXTES (fn-positions ⇒ toutes-fn — invariant vérifié
   * par la dérivation). Miroir dag : stdlibFnArgCallDag. */
  private stdlibFnArgCall(v0: Expr, env: Env): boolean {
    const v = deparen(v0);
    if (v.kind !== 'Call') return false;
    const cal = deparen(v.callee);
    if (cal.kind !== 'Member' || cal.receiver.kind !== 'Ident') return false;
    const ns = cal.receiver.name;
    if (!this.stdlibReceiver(ns, env)) return false;
    const idx = stdlibFnParamIdx(ns, cal.field);
    if (idx === undefined || idx.size === 0) return false;
    return v.args.every((a, i) => idx.has(i) || !mentionsUnderscoreFreeArg(a.value, this.scanK(env))); // c11-F-3 : la résolution D14 est un NO-OP prouvé ici (mixtes = 0/24 épinglé ⇒ has(pos) ≡ has(i) — 9 072 programmes, non-vacuité 3/3) : forme plate, l'invariant du chargement la garde
  }

  // b-20 F-3 : stdlibCmpCall SUPPRIMÉ — mort depuis c-5 F-4 (stdlibFnArgCall l'a
  // remplacé au seul gate) ; le dag unifie de même (deux prédicats pour une décision
  // divergeaient — leçon b-3).

  /** b-20 F-2 : le jumeau UTILISATEUR du carve-out — un def dont le CORPS est une
   * Arrow (le résultat est TOUJOURS une fonction : le wrap T8 serait toujours refusé —
   * la justification du prélude, mot pour mot, tenue STRUCTURELLEMENT) et dont ≥1
   * param est APPLIQUÉ (même dérivation appliedParamIdxOf). Une liaison locale
   * homonyme gagne (rails) ; les fn-liaisons lambda restent hors v1. Miroir dag. */
  private userFnArgCall(v0: Expr, env: Env): boolean {
    const v = deparen(v0);
    if (v.kind !== 'Call') return false;
    const cal = deparen(v.callee);
    if (cal.kind !== 'Ident') return false;
    const ix = this.defFnIdxOf(cal.name, v.args.length, env); // rails complets (count-1-arg compris, c9-F2) — LE MÊME defFnIdx que le scan (une vérité)
    if (ix === undefined) return false;
    const d = this.defs.get(cal.name);
    // c8-F1 (CONFINEMENT) rév. b23-F-3 + b24-F-1 : la position d'un argument est SA
    // LIAISON D14 — étiqueté : par NOM de paramètre ; positionnel : le COMPTEUR de
    // positionnels (userCall lie positional[i] → param i), PAS l'index d'écriture (une
    // étiquette écrite avant décalait l'index : sc9(k9: 10, _ + 1) refusait, λ = 40).
    // Étiquette inconnue ⇒ inéligible (fail-closed, la D14 refusera nommé).
    let posIdx = 0;
    for (const a of v.args) {
      const pos = a.label !== null ? (d !== undefined ? d.params.findIndex((p) => p.name === a.label) : -1) : posIdx++;
      if (!(pos >= 0 && ix.has(pos)) && mentionsUnderscoreFreeArg(a.value, this.scanK(env))) return false;
    }
    return true;
  }

  private call(e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    const callee = e.callee;
    // ── D16 : gate d'ÉTIQUETTES — un argument étiqueté n'est admis que là où il est
    //    CONSOMMÉ. Consommateurs (liste FERMÉE) : les defs utilisateur (liaison D14), les
    //    verbes de table (validation nommée dédiée : rename/derive/joins/pivot/groupBy…),
    //    et le mot-clé input (production de grammaire, message dédié en repli). PARTOUT
    //    ailleurs (builtins/applySig, formes kernel, mots-clés nz/toUnit/series, ctors de
    //    variant et de container, méthodes container/vec, namespaces qualifiés math/vec/
    //    stat/decimal/unit/meas/…), la liaison est POSITIONNELLE : avant ce gate,
    //    l'étiquette était JETÉE et la valeur consommée par position — `bollinger(close,
    //    mult: 3)` calculait bollinger(close, 3) (mult devenu la PÉRIODE, silencieusement).
    //    Les routes qui GAGNENT sur un def homonyme (containerCall/treeCall/dequeCall,
    //    count-1-arg via applySig) portent le même gate en helper — un def laissé-passer
    //    ici peut y perdre la main (D7). Miroir dag.call (ceinture dag-forcé).
    {
      const labeled = e.args.find((a) => a.label !== null);
      if (labeled !== undefined) {
        const fname = callee.kind === 'Ident' ? callee.name : callee.kind === 'Member' ? callee.field : null;
        const policedNs = callee.kind === 'Member' && callee.receiver.kind === 'Ident' && LABEL_POLICED_NS.has(callee.receiver.name);
        // F1 (revue 4) : nsReceiverLive — la MÊME classification que le routage (un
        // Map/Set/Tree/Deque/tree SHADOWÉ par l'utilisateur redevient un receveur UFCS
        // normal, son étiquette part au def/à la route valeur) ; unit/meas restent
        // réservés INCONDITIONNELLEMENT (symétrique aux deux étages).
        const nsQual = !policedNs && callee.kind === 'Member' && callee.receiver.kind === 'Ident'
          && (this.nsReceiverLive(callee.receiver.name, env) || isReservedNs(callee.receiver.name) || this.types.variants.has(callee.receiver.name));
        // c10-F-3 : un membre QUALIFIÉ du prélude consomme les étiquettes par SA table
        // (ses defs ont des params D14 — la source EST la doc) ; hier le gate lisait
        // defs.has(CHAMP) : un `def by` utilisateur SANS RAPPORT débloquait
        // order.by(p: fn.id), et sans lui l'étiquette légitime refusait (23/24 membres).
        const stdlibLabelTarget = callee.kind === 'Member' && callee.receiver.kind === 'Ident'
          && this.stdlibReceiver(callee.receiver.name, env) && stdlibLookup(callee.receiver.name, callee.field) !== undefined;
        const defTarget = fname !== null && !UNSHADOWABLE_CALL_NAMES.has(fname)
          && (stdlibLabelTarget || this.defs.has(fname));
        // P1-a fns : une liaison-FONCTION locale appelée par son nom CONSOMME les étiquettes
        // (lambda liable ≡ def local — même résolution D14 dans applyFnCallSite). Les
        // callee-EXPRESSIONS (fname null) restent positionnels.
        const fnBindTarget = fname !== null && callee.kind === 'Ident' && !UNSHADOWABLE_CALL_NAMES.has(fname) && env.lookup(fname)?.kind.k === 'fn';
        if (!policedNs && (nsQual || fname === null || !(defTarget || fnBindTarget || TABLE_VERBS.has(fname) || fname === 'input'))) {
          return this.err('ErrArg', labeled, `étiquette « ${labeled.label} » sur ${fname === null ? 'un callee-EXPRESSION' : `« ${fname} »`} : les étiquettes ne sont consommées que par les defs utilisateur, les verbes de table et les paramètres nommés documentés (input, fin/mat/opt) — ici la liaison est POSITIONNELLE (l'étiquette serait avalée, la valeur glisserait de position)`);
        }
      }
    }
    // P1-d.2 (b43-F-3, échelle ALIGNÉE aux deux étages) : l'APPEL d'une projection de
    // config — `cfg.cmp(x)` : la projection est LA référence la plus spécifique, elle
    // GAGNE (le dag résout la clé composée avant l'UFCS ; sans ce rung, l'infer typait
    // un def homonyme du champ pendant que le dag émettait le champ — divergence MUETTE).
    // Étiquettes : ceinture D16 callee-expression (liaison positionnelle), miroir dag.
    if (callee.kind === 'Member') {
      const rcvC = deparen(callee.receiver);
      // b44-F-1 (fixC) rév. d.5/d.6 : le rung CÈDE aux deux ns réservés au DISPATCH NU
      // (unit/meas) ; une config homonyme d'un autre ns = la config gagne À LA FACE
      // APPEL (la face VALEUR garde le ns — asymétrie CONSIGNÉE datée Post-d.5,
      // l'alignement = tranche au GO owner).
      // b45-F-3 (fixC2, verdict-neutre) : le carve-out teste la FORME — unit/meas sont
      // réservés au DISPATCH NU (l'Ident nu, comme le dispatch lui-même) ; la forme
      // parenthésée est une EXPRESSION, elle suit la voie config (≡ dag, gravure amendée).
      // c33-F-3 (fixWARN, coût nul) : la face APPEL d'un réservé LIÉ n'est plus muette —
      // la liaison ignorée se DIT (la face VALEUR refuse nommé depuis d.5, symétrie).
      if (callee.receiver.kind === 'Ident' && isReservedNs(callee.receiver.name) && env.lookup(callee.receiver.name) !== null) {
        // b48-F-2 ≡ c34-F-3 (fixWARN2) : le remède ne se prescrit QUE s'il marche — la
        // voie config exige un champ-FONCTION homonyme sur la liaison ; sinon elle ERRE.
        const bR = env.lookup(callee.receiver.name);
        const hasF = bR !== null && bR.fnFields !== undefined && bR.fnFields.get(callee.field) !== undefined;
        this.warn('WarnShadowReserved', callee, `« ${callee.receiver.name} » est RÉSERVÉ au dispatch d'unités/mesures (A14) : votre liaison « ${callee.receiver.name} » est IGNORÉE ici` + (hasF ? ` — « (${callee.receiver.name}).${callee.field}(…) » appelle le champ de votre record` : ` (elle ne porte pas de champ-fonction « ${callee.field} » : c'est le dispatch d'unités qui répond — renommer la liaison si l'ombrage n'est pas voulu)`));
      }
      if (rcvC.kind === 'Ident' && !(callee.receiver.kind === 'Ident' && isReservedNs(callee.receiver.name))) {
        const fvC = env.lookup(rcvC.name)?.fnFields?.get(callee.field);
        if (fvC !== undefined) {
          const labC = e.args.find((a) => a.label !== null);
          if (labC !== undefined) return this.err('ErrArg', labC.value, `étiquette « ${labC.label} » sur un callee-expression : liaison POSITIONNELLE — (D16)`);
          this.synthExpr(callee.receiver, env); // b45-F-1 ≡ c31-F-1 : ANNOTER le RÉCEPTEUR seul (aucune ceinture) …
          this.nodeAnn.set(callee, synth(FN, { fn: fvC })); // … et POSER le callee-Member à la main (span exact) — synthExpr(callee) réveillait les ceintures ns/host/ctor du case Member (18 refus MENTEURS, dag divergent)
          const valsC = e.args.map((a) => this.synthFnCapable(a.value, env));
          return this.applyFn(fvC, valsC, e, `l'appel de ${rcvC.name}.${callee.field}`);
        }
      }
    }
    // A14 (units §2/§3) : les espaces `unit.*` (constructeurs) et `meas.*` (sorties) sont
    // DÉDIÉS — positions symbole + gates de tag, pas des Sig génériques. Même statut de nom
    // que math/vec/stat (réservé-par-pratique, non shadowable en position d'appel).
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'unit') {
      return this.unitCtorCall(callee.field, e, env);
    }
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && callee.receiver.name === 'meas') {
      return this.measExitCall(callee.field, e, env);
    }
    // namespace call: math.log(x)
    // S2 (R2 F6) : les namespaces-CONSTRUCTEURS capitalisés (Map/Set) cèdent le nom à une
    // déclaration UTILISATEUR homonyme (variant/record/alias) — back-compat « ces noms
    // étaient LIBRES » ; les minuscules historiques (math/vec/…) gardent leur précédence.
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && this.nsReceiverLive(callee.receiver.name, env)) {
      // pilier CALCUL §2.3/§5 (S9) : mat.*/dist.*/opt.* = règles dédiées (axes/rectangularité/
      // transport dimensionnel/lambdas — hors du gabarit applySig), interceptées AVANT la
      // table de sigs ; stat.* sur récepteur VEC = la généralisation fenêtre→vecteur §5.3
      // (WELFORD épinglé), la forme SÉRIE scellée passant par la sig existante.
      if (callee.receiver.name === 'mat') return this.matCall(callee.field, e.args, e, env);
      if (callee.receiver.name === 'dist') return this.distCall(callee.field, e.args, e, env);
      if (callee.receiver.name === 'opt') return this.optCall(callee.field, e.args, e, env);
      if (callee.receiver.name === 'fin') return this.finCall(callee.field, e.args, e, env);
      if (callee.receiver.name === 'econ') return this.econCall(callee.field, e.args, e, env);
      if (callee.receiver.name === 'geom') return this.geomCall(callee.field, e.args, e, env);
      if (callee.receiver.name === 'layout') return this.layoutCall(callee.field, e.args, e, env);
      if (callee.receiver.name === 'stat' && e.args.length >= 1) {
        const a0 = this.synthExpr(e.args[0].value, env);
        if (a0.poison) return a0;
        if (a0.kind.k === 'vec') return this.statVecCall(callee.field, e.args, e, env, a0);
        const sig0 = NAMESPACES.stat[callee.field];
        if (!sig0) return this.err('ErrUnbound', callee, `« stat.${callee.field} » est inconnu`);
        return this.decFold(callee.field, this.applySig(callee.field, sig0, e.args, e, env, a0), e.args, env, e, null);
      }
      const ns = NAMESPACES[callee.receiver.name];
      // S3.1b : ctors donneurs Tree — node est VARIADIQUE et unfold lie une lambda au kind
      // du seed : hors gabarit Sig (interception dédiée, miroir containerCall)
      if (callee.receiver.name === 'Tree' && (callee.field === 'node' || callee.field === 'unfold')) {
        return this.treeCtorCall(callee.field, e.args, e, env);
      }
      // S4.3 : Deque.of(v) — ctor donneur depuis le pivot vec (interception dédiée, D-8)
      if (callee.receiver.name === 'Deque' && callee.field === 'of') {
        return this.dequeOfCall(e.args, e, env);
      }
      // S5.2 : Set.of(v) — ctor donneur (admissibilité de CLÉ §4 sur l'élément)
      if (callee.receiver.name === 'Set' && callee.field === 'of') {
        return this.setOfCall(e.args, e, env);
      }
      // S5.3 : Map.of(pairs) — vec de records {key, val} exacts (miroir entries)
      if (callee.receiver.name === 'Map' && callee.field === 'of') {
        return this.mapOfCall(e.args, e, env);
      }
      // S3.4 : ns tree MINUSCULE — tree.f(t, args) ≡ t.f(args) : receveur = arg 0, le
      // reste route vers treeCall (kind gate inclus — un arg 0 non-tree = ErrArg nommé)
      if (callee.receiver.name === 'tree' && NAMESPACES.tree[callee.field] !== undefined) {
        if (e.args.length < 1) return this.err('ErrArg', e, `tree.${callee.field} attend l'arbre en premier argument`);
        const recv0 = this.synthExpr(e.args[0].value, env);
        if (recv0.kind.k !== 'tree' && recv0.poison !== true && recv0.kind.k !== 'top') {
          return this.err('ErrArg', e, `tree.${callee.field} attend un Tree en premier argument — reçu ${showKind(recv0.kind)}`);
        }
        if (recv0.kind.k !== 'tree') return { ...recv0 }; // poison/⊤ : anti-cascade
        return this.treeCall(callee.field, recv0, e.args.slice(1), e, env);
      }
      const sig = ns[callee.field];
      if (!sig) return this.err('ErrUnbound', callee, `« ${callee.receiver.name}.${callee.field} » est inconnu`);
      // A11 : decimal.div / decimal.round const-foldés — le flag ns porte le VRAI namespace
      // (math.round passe AUSSI ici : le gate d'arg décimal ne doit tirer que sur decimal.*)
      return this.decFold(callee.field, this.applySig(callee.field, sig, e.args, e, env), e.args, env, e, callee.receiver.name === 'decimal' ? 'decimal' : null);
    }
    // P1-c c.2 (D-C2) : le PRÉLUDE stdlib en position CALLEE — le même DERNIER recours
    // qu'en valeur, inséré au point qui, hier, partait en UFCS sur un receveur non-lié
    // (⇒ [ErrUnbound] toujours : aucun programme valide capturé). Hit ⇒ l'appel de def
    // VERBATIM (userCall : D14 étiquettes/défauts/arité, budget, occurs — tout hérité),
    // sous portée close + remap M3/M4 via invokeDef ; miss ⇒ le refus NOMMÉ à liste.
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && this.stdlibReceiver(callee.receiver.name, env)) {
      const ent = stdlibLookup(callee.receiver.name, callee.field);
      if (ent !== undefined) return this.userCall(ent.def, e.args, e, env);
      return this.err('ErrUnbound', callee, `« ${callee.receiver.name}.${callee.field} » n'est pas dans le prélude ${callee.receiver.name} (membres : ${stdlibNsMembers(callee.receiver.name).join(', ')})`);
    }
    // qualified ctor call: T.C(args) ([CtorQual]+[Ctor])
    if (callee.kind === 'Member' && callee.receiver.kind === 'Ident' && this.types.variants.has(callee.receiver.name)) {
      return this.ctorCall(`${callee.receiver.name}.${callee.field}`, callee.field, e, env);
    }
    // UFCS: x.f(args) ≡ f(x, args) (§4.6 — semantic rule, no grammar)
    if (callee.kind === 'Member') {
      const fname = callee.field;
      // S1 flux-collections : interception CONTAINER_METHODS AVANT le check BUILTINS —
      // `v.count()` (occupation) collide avec ta.count. Receveur synthétisé UNE fois ;
      // kind vec → sig d'occupation ; sinon les chemins existants reçoivent la Synth en
      // pre0 (comportement préservé À L'IDENTIQUE, zéro diagnostic dupliqué).
      if (CONTAINER_METHODS.has(fname)) {
        const recvArg: Arg = { from: callee.receiver.from, to: callee.receiver.to, label: null, value: callee.receiver };
        const recv = this.synthExpr(callee.receiver, env);
        // (revue S2 R6 F2) anti-cascade : un receveur POISON hors-container ne part JAMAIS
        // au dispatch de repli (il finissait en « fonction inconnue » mensonger + erreurs
        // ta.count dérivées, un maillon par appel chaîné) — miroir du fallthrough historique
        if (recv.poison === true && recv.kind.k !== 'map' && recv.kind.k !== 'set' && recv.kind.k !== 'tree' && recv.kind.k !== 'deque' && recv.kind.k !== 'vec') return { ...recv };
        // Sceau campagne R3 : pin S1 (R2 F6 « les déclarations utilisateur gagnent »)
        // PRÉSERVÉ pour les noms S5 sur receveur VEC — un def homonyme garde l'UFCS aux
        // DEUX étages (le lowering VEC_STD garde déjà defs ; sans ce fallthrough l'infer
        // routait au builtin ⇒ désaccord infer↔lowering). Les containers gardent leur
        // route enseignante (S0-R3 F6 : containerCall gagne sur def) ; map/fold/count
        // historiques restent builtin-wins (statu quo scellé S1/S2).
        if (recv.kind.k === 'vec' && (fname === 'toSet' || fname === 'toMap' || fname === 'mask') && this.defs.has(fname)) {
          return this.dispatch(fname, [recvArg, ...e.args], e, env, recv);
        }
        // S2 : receveur CONTAINER → l'applier dédié (gagne MÊME sur un def homonyme —
        // S0-R3 F6 : aucun def pré-existant ne pouvait recevoir un container)
        if (recv.kind.k === 'map' || recv.kind.k === 'set') return this.containerCall(fname, recv, e.args, e, env);
        if (recv.kind.k === 'tree') return this.treeCall(fname, recv, e.args, e, env);
        if (recv.kind.k === 'deque') return this.dequeCall(fname, recv, e.args, e, env);
        if (recv.kind.k === 'vec' && fname === 'toSet') return this.vecToSetCall(recv, e.args, e, env); // S5.2
        if (recv.kind.k === 'vec' && fname === 'toMap') return this.vecToMapCall(recv, e.args, e, env); // S5.3
        // Sceau campagne R4 [MAJOR] : garde MIROIR du lowering (la garde defs du
        // dispatch VEC_STD au dag, `nsRecv || !defs.has`) — sans elle, un def homonyme de
        // cap/isEmpty/isFull/where/update + receveur vec divergeait infer(builtin)↔
        // lowering(def) (régression S2.2 : l'entrée de ces noms dans CONTAINER_METHODS
        // court-circuitait la précédence def de la branche UFCS ; isEmpty rendait une
        // VALEUR FAUSSE silencieuse). `count` reste builtin-wins (occupation, le
        // spécial-cas count-par-ARITÉ du lowering — accord des 2 côtés).
        // ⚠ SENTINELLE anti-dérive : tout NOUVEAU nom ajouté à CONTAINER_METHODS qui vit
        // aussi dans NAMESPACES.vec/VEC_STD DOIT s'accorder avec la garde def du lowering.
        if (recv.kind.k === 'vec' && NAMESPACES.vec[fname] && (fname === 'count' || !this.defs.has(fname))) return this.applySig(fname, NAMESPACES.vec[fname], [recvArg, ...e.args], e, env, recv);
        return this.dispatch(fname, [recvArg, ...e.args], e, env, recv);
      }
      // P3-T1 : les générateurs CANVAS sont UFCS-ables comme les builtins (§4.6.1 —
      // `close.spring()` ; dispatch porte déjà le pare-feu + l'application canvasCall)
      // A14 : `toUnit` est également UFCS-able (`x.toUnit(...)`) — position réservée.
      if (BUILTINS[fname] || this.defs.has(fname) || fname === 'toUnit' || CANVAS_BUILTINS[fname]) {
        const recvArg: Arg = { from: callee.receiver.from, to: callee.receiver.to, label: null, value: callee.receiver };
        return this.dispatch(fname, [recvArg, ...e.args], e, env);
      }
      // Batch C (contreseing flag 4 « il faut tout inclure ») : le prélude MATH est
      // UFCS-able — §4.6.3 le promet (`close.rsi(14).abs()`), T2 a posé nu ≡ qualifié,
      // l'UFCS est le 3ᵉ HABIT du même nom (SSOT NAMESPACES.math ; chasse collisions VIDE :
      // math ∩ vec/TABLE_VERBS/CONTAINER_METHODS = ∅ ; un def homonyme garde la main au
      // bras précédent — D7). decFold miroir de l'appel qualifié : messages byte-identiques
      // aux 3 habits. Le DAG accepte déjà par construction (préfixe UFCS Member générique +
      // branche MATH_FNS Member :8714, précédence def D9 en amont — miroir exact).
      {
        const msig = NAMESPACES.math[fname];
        if (msig) {
          const recvArg: Arg = { from: callee.receiver.from, to: callee.receiver.to, label: null, value: callee.receiver };
          const uargs = [recvArg, ...e.args];
          return this.decFold(fname, this.applySig(fname, msig, uargs, e, env), uargs, env, e, null);
        }
      }
      // D4 : la stdlib `vec.*` est UFCS-able (le design l'écrit : `slots.mask(live)`,
      // §4.6.3/app-plane §4) — le receveur EST l'argument 0. Les autres namespaces
      // (math/stat/fmt/time/pane) restent en appel QUALIFIÉ (aucune valeur de ces sortes
      // ne circule dans le dataflow ANALYSE) — le lowering exclut symétriquement les
      // receveurs-namespace de l'UFCS (NAMESPACE_NAMES, source unique).
      // pilier CALCUL : verbes-table UFCS-ables (`t.toTable(n)` ≡ `toTable(t, n)`, récepteur =
      // argument 0) — APRÈS builtins/defs/canvas (un homonyme d'utilisateur garde la main),
      // AVANT la stdlib vec : le nom PARTAGÉ `where` se route par la FORME du récepteur
      // (tableVerb délègue à vec.where via pre0 quand le récepteur n'est pas une table —
      // sinon l'UFCS `t.where(m)` passerait par la sig vec PASSE-PLAT et sauterait la gate
      // de masque, revue S3).
      if (TABLE_VERBS.has(fname)) {
        const recvArg: Arg = { from: callee.receiver.from, to: callee.receiver.to, label: null, value: callee.receiver };
        return this.tableVerb(fname, [recvArg, ...e.args], e, env);
      }
      const vsig = NAMESPACES.vec[fname];
      if (vsig) {
        const recvArg: Arg = { from: callee.receiver.from, to: callee.receiver.to, label: null, value: callee.receiver };
        return this.applySig(fname, vsig, [recvArg, ...e.args], e, env);
      }
      // fall through: P1-a fns — un champ/receveur qui SYNTHÉTISE fn s'applique (palier d :
      // record de config projeté ; défensif-uniforme dès a) ; sinon le refus historique.
      const r = this.synthFnCapable(callee, env); // R3 F-3 : la réf-de-def parenthésée est un callee légal
      if (r.poison) return r;
      if (r.kind.k === 'fn' && r.fn !== undefined) return this.applyFnCallSite(r.fn, callee.field, e, env);
      return this.err('ErrArg', e, 'appel d’une valeur non-fonction (une valeur-fonction se lie/passe aux positions fn — fns §2)');
    }
    if (callee.kind === 'Ident') {
      const c = this.ctors.get(callee.name);
      if (c && !env.lookup(callee.name)) return this.ctorCall(callee.name, callee.name, e, env);
      return this.dispatch(callee.name, e.args, e, env);
    }
    // P1-a fns : callee-EXPRESSION — `(if c then g else h)(x)`, `((x) -> x)(2)`, curry
    // `f(1)(2)` (CallT postfix : tout parse déjà). La synthèse ride la valeur-fn ; une
    // donnée garde le refus historique.
    const v = this.synthFnCapable(callee, env); // R3 F-3 : `(dbl)(close)` — la réf-de-def parenthésée passe (statué #1)
    if (v.poison) return v;
    if (v.kind.k === 'fn' && v.fn !== undefined) return this.applyFnCallSite(v.fn, 'cette fonction', e, env);
    return this.err('ErrArg', e, 'appel d’une valeur non-fonction');
  }

  // ── A14 : constructeurs unit.* + sorties meas.* + toUnit (units §2/§3) ─────

  /** `unit.m(5)` / `unit.km(1.2)` — tagge un scalaire numérique NU (aucune normalisation à la
   * construction : la valeur reste dans l'unité du symbole, units §3/§8 Q5). */
  private unitCtorCall(sym: string, e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    // §4 : les constructeurs AFFINES sont duaux — unit.tempC(20) → point, unit.tempCDelta(5)
    // → delta (le nom du constructeur ≠ le symbole : C/F/K restent les cibles de toUnit)
    const affine = AFFINE_CTORS[sym];
    if (affine) return this.unitCtorTagged(measTagOf(affine.sym, affine.bit), `unit.${sym}`, e, env);
    const def = unitSymbol(sym);
    if (!def) return this.err('ErrUnbound', e, `unité inconnue « unit.${sym} » — catalogue ${UNITS_CATALOGUE_VERSION} clos (units §3)`);
    if (def.affine) {
      return this.err('ErrArg', e, `unit.${sym} n'existe pas nu — une échelle affine se construit DUALE : unit.temp${sym}(x) (point) ou unit.temp${sym}Delta(x) (delta) (units §4)`);
    }
    if (isTimeFamily(def.family)) {
      // §2 : les symboles temps sont des COMPOSANTES DE TAUX seulement — aucun constructeur
      // standalone (une valeur de durée a exactement un chez-soi : `duration`, A10)
      return this.err('ErrArg', e, `unit.${sym} n'existe pas — les symboles temps sont des composantes de taux (meas[m·s⁻¹]), jamais une mesure standalone ; une durée est un \`duration\` (A10, units §2)`);
    }
    return this.unitCtorTagged(measTagOf(sym), `unit.${sym}`, e, env);
  }

  private unitCtorTagged(tag: MeasTag, label: string, e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    if (e.args.length !== 1) return this.err('ErrArg', e, `${label} attend 1 argument (la valeur numérique)`);
    const v = this.synthExpr(e.args[0].value, env);
    if (v.poison) return v;
    if (v.kind.k === 'bot') return synth(BOT); // na : ∀κ.κ
    if (measOfKind(v.kind)) {
      return this.err('ErrArg', e.args[0], `${label} : l'opérande est déjà une mesure (${showKind(v.kind)}) — jamais de re-tag silencieux ; strip explicite via meas.value, ou conversion via toUnit`);
    }
    if (v.kind.k === 'signal' || v.kind.k === 'dir' || leq(v.kind, NUM) === false) {
      return this.err('ErrArg', e.args[0], `${label} attend un scalaire numérique sans-dimension — reçu ${showKind(v.kind)} (les kinds financiers gardent leurs axes : A9/A10, units §2)`);
    }
    return synth(measNum(tag), { cv: v.cv, cvMax: v.cvMax, maybeNa: v.maybeNa, live: v.live }); // #8 §3b : tag pointwise — live ride
  }

  /** `meas.value(x)` (strip fidèle à l'unité du tag) / `meas.valueIn(x, target)` (l'exit
   * une-passe nommant l'unité — units §3). Le fold de valueIn est enregistré par-site. */
  private measExitCall(field: string, e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    if (field !== 'value' && field !== 'valueIn') {
      return this.err('ErrUnbound', e, `« meas.${field} » est inconnu — les sorties sont meas.value / meas.valueIn (units §3)`);
    }
    if (e.args.length !== (field === 'value' ? 1 : 2)) {
      return this.err('ErrArg', e, field === 'value' ? 'meas.value attend 1 argument (la mesure)' : 'meas.valueIn attend (mesure, symbole cible)');
    }
    const v = this.synthExpr(e.args[0].value, env);
    if (v.poison) return v;
    if (v.kind.k === 'bot') return synth(BOT);
    const tag = measOfKind(v.kind);
    if (!tag) {
      return this.err('ErrArg', e.args[0], `meas.${field} s'applique à une mesure (meas[u]) — reçu ${showKind(v.kind)}`);
    }
    if (field === 'value') {
      if (tag.bit === 'point') {
        // §3/§4 : le strip nu d'un POINT est scale-ambigu — [ErrArg] + quick-fix valueIn
        // (l'exit qui NOMME l'échelle — la classe de bug historique strip-sans-convertir)
        return this.err('ErrArg', e.args[0], `meas.value sur un POINT affine (${showKind(v.kind)}) : un strip nu serait scale-ambigu — nommer l'échelle via meas.valueIn(x, ${tag.units[0].sym}) (units §3)`);
      }
      return synth(NUM, { maybeNa: v.maybeNa, live: v.live }); // #8 §3b : strip pointwise — live ride
    }
    const target = this.unitTargetArg(e.args[1]);
    if (target === null) return this.err('ErrArg', e.args[1], `la cible de meas.valueIn est un symbole du catalogue (m, km, … — units §3)`);
    const res = this.resolveToUnit(tag, target, e.args[1]);
    if (!res) return synth(TOP, { poison: true }); // resolveToUnit a déjà émis le diagnostic
    if (!foldIsId(res.fold)) this.recordMeasFold(e, { call: res.fold });
    return synth(NUM, { maybeNa: v.maybeNa, live: v.live }); // #8 §3b : exit pointwise — live ride
  }

  /** `toUnit(x, target)` — l'unique verbe de conversion (units §3) : même-famille par
   * symbole, facteur = produit de rationnels exacts épinglés, point-preserving (le dual
   * affine par le bit arrive avec la famille température). */
  private toUnitCall(args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    if (args.length !== 2) return this.err('ErrArg', e, 'toUnit attend (mesure, symbole cible)');
    const v = this.synthExpr(args[0].value, env);
    if (v.poison) return v;
    if (v.kind.k === 'bot') return synth(BOT);
    const tag = measOfKind(v.kind);
    if (!tag) {
      return this.err('ErrArg', args[0], `toUnit convertit une MESURE — reçu ${showKind(v.kind)} (tagger via unit.* ou input(…, unit:"…"))`);
    }
    const target = this.unitTargetArg(args[1]);
    if (target === null) return this.err('ErrArg', args[1], `la cible de toUnit est un symbole du catalogue (m, km, … — units §3)`);
    const res = this.resolveToUnit(tag, target, args[1]);
    if (!res) return synth(TOP, { poison: true });
    if (!foldIsId(res.fold)) this.recordMeasFold(e, { call: res.fold });
    return synth(measNum(res.tag), { maybeNa: v.maybeNa, live: v.live }); // #8 §3b : conversion pointwise — live ride
  }

  /** position SYMBOLE (2ᵉ arg de toUnit/valueIn) : un Ident nu lu comme entrée du catalogue,
   * JAMAIS synthétisé comme variable (le miroir de la source-feuille d'input, §3.2.4c). */
  private unitTargetArg(a: Arg): string | null {
    return a.value.kind === 'Ident' ? a.value.name : null;
  }

  private resolveToUnit(tag: MeasTag, target: string, at: { from: number; to: number }): { tag: MeasTag; fold: Fold } | null {
    if (!unitSymbol(target)) {
      this.err('ErrUnbound', at, `unité inconnue « ${target} » — catalogue ${UNITS_CATALOGUE_VERSION} clos (units §3)`);
      return null;
    }
    const res = measToUnit(tag, target);
    if (res === 'cross') {
      // cross-famille = [ErrArg] (units §3 — aucune conversion implicite, aucun pont de famille)
      this.err('ErrArg', at, `toUnit ${showMeasTag(tag)} → ${target} : familles disjointes ([ErrArg], units §3) — une conversion ne quitte jamais sa famille`);
      return null;
    }
    if (res === 'frac') {
      this.err('ErrArg', at, `toUnit ${showMeasTag(tag)} → ${target} : l'exposant cible serait FRACTIONNAIRE — la grammaire de tag n'en a pas (units §2)`);
      return null;
    }
    if (res === 'overflow') {
      this.err('ErrArg', at, `toUnit ${showMeasTag(tag)} → ${target} : l'exposant cible dépasse la borne de totalité (§2) — un composite de cette puissance n'est pas représentable`);
      return null;
    }
    return res;
  }

  private ctorCall(key: string, name: string, e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    const c = this.ctors.get(key);
    if (!c) return this.err('ErrUnbound', e, `constructeur inconnu « ${name} »`);
    if (e.args.length !== c.payload.length) {
      return this.err('ErrArg', e, `« ${name} » attend ${c.payload.length} argument(s), reçu ${e.args.length}`);
    }
    let anyLiveC = false; // #8 PURGE (audit) : la CHARGE d'un variant est un WRAPPER pointwise — PROPAGER (pas rejeter : `plot match some(live(x)) {…}` reste un affichage légal) ; sans ce ride, `v = some(live(close))` blanchissait (le match-scrut ne voit plus le taint)
    e.args.forEach((a, i) => {
      const v = this.synthExpr(a.value, env);
      anyLiveC = anyLiveC || !!v.live;
      if (v.poison || v.kind.k === 'bot') return;
      // A14 §4 + R77-Z2 : jamais un pending figé en CHARGE de constructeur — le payload
      // `quantity` avalait les deux canaux (leq(quantity,quantity)='safe', tag/λ dissous)
      const pend = this.measPendingOf(v);
      if (pend) { this.errMeasPending(a, pend.lam); return; }
      const pp = this.pxPendingOf(v);
      if (pp) { this.errPxPending(a, pp); return; }
      const t = leq(v.kind, c.payload[i]);
      // [Sub] : ≤lossy = effacement D→quantity ⇒ WARNING (DESIGN §3.2.3, comme applySig) ;
      // ≤false = incoercible ⇒ ErrArg. Sans la branche lossy, un `V.C(close)` sur un payload
      // `quantity` effaçait la dimension EN SILENCE (bord [Sub] non câblé, revue owner).
      if (t === 'lossy') this.warn('WarnLossy', a, `coercition avec perte ${showKind(v.kind)} → ${showKind(c.payload[i])}`);
      if (t === false) {
        if (!this.errPointAtBareNum(a, v, c.payload[i])) this.err('ErrArg', a, `charge ${i + 1} de ${name} : ${showKind(v.kind)} n’est pas coercible vers ${showKind(c.payload[i])}`); // A14-R3 spec §2
      }
    });
    return synth(this.types.variants.get(c.variant) ?? TOP, { live: anyLiveC || undefined }); // #8 : le variant PORTE la provenance de ses charges
  }

  /** `pre0` (S1 flux-collections, R1 F3/R2 F5) : Synth DÉJÀ calculée de args[0] — le receveur
   * UFCS d'une CONTAINER_METHOD retombée sur les chemins existants. Consommée au lieu d'un
   * re-synth (synthExpr n'est pas mémoïsé : re-synthétiser dupliquerait les diagnostics). */
  private dispatch(name: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env, pre0?: Synth): Synth {
    if (name === 'scan') {
      // [Scan] seed:ρ step:ρ→ρ — ρ est le join seed⊔corps (le point-fixe Model §3.2.9 C,
      // ITÉRÉ jusqu'à stabilité depuis R27 : « convergent en une passe » était faux pour
      // le seed-lit × point) ; incompatibilité ⇒ ErrRepr/ErrDim/WarnBranchDim
      if (args.length !== 2) return this.err('ErrArg', e, 'scan attend (seed, (prev) -> pas)');
      const seed = this.synthExpr(args[0].value, env);
      if (seed.poison) return seed;
      // P1-a fns (§7.2) : l'ÉTAT ne porte jamais de fonction (Model/journal = palier 3)
      if (seed.fnFields !== undefined) return this.err('ErrArg', e, configRefusalMsg(seed.fnFields, 'le seed de « scan »'));
      if (seed.kind.k === 'fn') return this.err('ErrArg', e, `le seed de « scan » ne porte pas de FONCTION — l'état est une DONNÉE (fns §7.2 ; Model/persistance = palier 3)`);
      // #8 pare-feu (T7-item8 §3c-1, forme kernel HORS applySig) : scan EST l'analyse stateful
      // par excellence — un seed OU un pas « en formation » entre dans l'accumulateur qui
      // traverse les barres = REPAINT (fail-closed, même doctrine que rsi/sma/fold).
      if (seed.live) return this.err('ErrFirewall', e, `un signal live() (en formation) ne peut pas nourrir le seed de « scan » — l'accumulateur traverse l'historique (repaint, §3.2.5) ; tag le RÉSULTAT : live(scan(…)) si le confirmé-jusqu'à-formante est voulu`);
      const { jb, body } = this.foldAccFixpoint(seed, null, (acc) => this.lambdaArg(args[1], { arity: 1, binds: [{ arg: 0 }] }, [acc], env), e, 'le seed et le pas du scan');
      if (body.poison) return body;
      if (body.live) return this.err('ErrFirewall', e, `le pas de « scan » livre un signal live() (en formation) dans l'accumulateur — repaint (§3.2.5) ; tag le RÉSULTAT : live(scan(…))`);
      return jb;
    }
    if (name === 'stateful') {
      // T5 [Scan]-record : l'échappatoire §3.5 — état RECORD, pas (st, bar) -> record ;
      // bar = le record des 6 sources de la barre (time/open/high/low/close/volume)
      if (args.length !== 2) return this.err('ErrArg', e, 'stateful attend (seedRecord, (st, bar) -> pasRecord)');
      const seed = this.synthExpr(args[0].value, env);
      if (!seed.poison && seed.kind.k !== 'bot' && seed.kind.k !== 'record') {
        return this.err('ErrArg', e, `stateful attend un RECORD d'état en seed (reçu ${showKind(seed.kind)}) — un état scalaire OU un container NU passent par scan(seed, (prev) -> pas)`);
      }
      const barKind = record([
        { name: 'time', kind: TIME }, { name: 'open', kind: PRICE }, { name: 'high', kind: PRICE },
        { name: 'low', kind: PRICE }, { name: 'close', kind: PRICE }, { name: 'volume', kind: VOLUME },
      ]);
      if (seed.poison) return seed;
      // #8 pare-feu (T7-item8 §3c-1, forme kernel HORS applySig — miroir scan)
      if (seed.live) return this.err('ErrFirewall', e, `un signal live() (en formation) ne peut pas nourrir le seed de « stateful » — l'état traverse l'historique (repaint, §3.2.5) ; tag le RÉSULTAT : live(stateful(…)) si le confirmé-jusqu'à-formante est voulu`);
      const barS = synth(barKind);
      const redST = { arity: 1 as 1 | 2, fv: undefined as FnVal | undefined }; // rc3 F-1 (stateful : le consigné de la vague, payé)
      const { jb, body } = this.foldAccFixpoint(seed, null, (acc) => this.lambdaArg(args[1], { arity: 2, binds: [{ arg: 0 }, { arg: 1 }] }, [acc, barS], env, redST), e, 'le seed et le pas du stateful');
      if (body.poison !== true && body.live !== true) { const sg = this.aggSeedError(redST.fv, seed, 'stateful', args[1] ?? e); if (sg !== null) return sg; } // rc3 F-1 ; c-4 F-5 : pas de cascade (poison ET live ont leurs propres remèdes ci-dessous)
      if (body.poison) return body;
      if (body.live) return this.err('ErrFirewall', e, `le pas de « stateful » livre un signal live() (en formation) dans l'état — repaint (§3.2.5) ; tag le RÉSULTAT : live(stateful(…))`);
      return jb;
    }
    if (name === 'nz') {
      // [Nz] is a branch JOIN (§3.2.3): same ErrRepr/WarnBranchDim channels as if/?? — and
      // na-ABSORBING (A8), which the join gives for free (⊥ ⊔ κ = κ)
      if (args.length < 1 || args.length > 2) return this.err('ErrArg', e, 'nz attend 1 ou 2 arguments');
      const a0 = this.synthExpr(args[0].value, env);
      const a1 = args.length === 2 ? this.synthExpr(args[1].value, env) : null;
      // P1-a fns (R7 F-2) : `nz(f)` 1-arg — le spread `{ ...a0 }` PRÉSERVAIT `.fn` (le
      // DERNIER producteur kind-preserving, hors BUILTINS donc raté par deux audits) :
      // l'infer fabriquait une valeur-fonction « remédiée » que le dag refuse. Le jumeau
      // exact des refus @ (R5 F-4) et live (R6 F-4) ; couvre aussi nz(f, g) NOMMÉ.
      if ((carriesFn(a0) && !a0.poison) || (a1 !== null && carriesFn(a1) && !a1.poison)) {
        const ffN = a0.fnFields ?? a1?.fnFields;
        if (ffN !== undefined) return this.err('ErrArg', e, configRefusalMsg(ffN, 'nz')); // P1-d.2 : une config n'est jamais na — nz n'a pas de sens dessus
        return this.err('ErrArg', e, `nz coalesce une SÉRIE — pas une valeur-FONCTION (fns §7.2) ; appliquer d'abord : nz(f(…))`);
      }
      // R24-AUDIT : nz sur un DÉCIMAL (a0 = l'opérande REMÉDIÉ) — gate INFER miroir du belt
      // lowering (l'autre orthographe de ??, même message) ; `input(nz(1.50d, 2.50d))`
      // compilait sans AUCUN diagnostic (le défaut de knob court-circuite le lowering —
      // 5e variante famille). Un DÉFAUT décimal seul (nz(close, 1.50d)) reste le MIX que le
      // join diagnostique en ErrRepr (pin P1) — toujours à l'infer, pas de trou.
      if (isDecKind(a0.kind)) {
        return this.err('ErrArg', e, '?? sur un décimal — un décimal est un scalaire par-run (jamais na) en ANALYSE (A11)');
      }
      if (a1 === null) return { ...a0 }; // COPIE : nz(x) 1-arg (na→0, §A8) est une OPÉRATION, pas la source-feuille — nouvel objet ⇒ hors sourceSynths (comme le na-shortcut combineBinary). Sinon input(nz(close)) fuyait comme source.
      return this.joinBranches(a0, a1, e, 'nz(x, défaut)', 'rhs');
    }
    // A14 : le verbe de conversion `toUnit` reste NU (le précédent toDecimal/toFloat, units §16-note)
    if (name === 'toUnit') return this.toUnitCall(args, e, env);
    if (name === 'series') {
      // §8.5(a) : series(key) → record{open/high/low/close: price[B,Q], volume: volume[B], time}.
      // Clé LITTÉRALE statique → tag concret (convention "BASE-QUOTE" ; sans '-' → quote
      // #baseccy symbolique) ; clé string DYNAMIQUE → tags ⊤ (générique autorisé, perd la
      // sûreté — §8.5(c)) ; non-string → ErrArg. La clé est une désignation de RÉSOLUTION
      // host-unique — jamais un argument quote:/@venue (A9).
      if (args.length !== 1) return this.err('ErrArg', e, 'series attend (clé) — une clé de résolution string');
      const a0 = args[0].value;
      let tag: { base: string | null; quote: string | null };
      // clé STATIQUE (littéral, ou chaîne const via bind/def) : validée (revue Z2-F2/F3 —
      // sentinelle « # » réservée, tiret en tête/fin interdit) AVANT d'en dériver le tag.
      if (a0.kind === 'String') {
        const ke = assetKeyError(a0.value);
        if (ke) return this.err('ErrArg', a0, `clé series() invalide « ${a0.value} » : ${ke}`);
        tag = assetTagOf(a0.value);
      } else {
        const v = this.synthExpr(a0, env);
        if (v.poison) return v;
        if (v.kind.k !== 'string') return this.err('ErrArg', e, `series attend une clé string — reçu ${showKind(v.kind)}`);
        // T9 : une chaîne CONST (paramètre de def lié à un littéral, bind) garde des TAGS
        // PRÉCIS — sinon un `def px(k) = series(k).close` perdrait la sûreté A9
        if (v.sv !== undefined) {
          const ke = assetKeyError(v.sv);
          if (ke) return this.err('ErrArg', e, `clé series() invalide « ${v.sv} » : ${ke}`);
          tag = assetTagOf(v.sv);
        } else {
          tag = { base: null, quote: null };
        }
      }
      const priceT: Kind = { k: 'dim', dim: { ...DIM0, P: 1 }, pt: true, repr: F64, trepr: 'machine', asset: tag };
      const volT: Kind = { k: 'dim', dim: { ...DIM0, V: 1 }, pt: false, repr: F64, trepr: 'machine', asset: { base: tag.base, quote: null } };
      return synth(record([
        { name: 'open', kind: priceT }, { name: 'high', kind: priceT },
        { name: 'low', kind: priceT }, { name: 'close', kind: priceT },
        { name: 'volume', kind: volT }, { name: 'time', kind: TIME },
      ]), { maybeNa: true }); // une série étrangère porte des na (warm-up as-of, trous)
    }
    const local = env.lookup(name);
    // P1-a fns : une liaison-FONCTION locale est APPELABLE — la résolution la plus interne
    // (miroir exact de l'ordre Ident-synth : env AVANT defs/builtins), SAUF les mots-clés
    // UNSHADOWABLE (formes D2 + nz/toUnit/series : leur sémantique de FORME reste — un bind
    // fn homonyme ne détourne jamais map/fold/scan). Sentinelle D1 : interception gardée
    // par env (jamais par nom nu) — miroir exact au dag.call (fnEnv avant def-inline).
    // c15-F-6a : un nom de MÉTHODE n'est pas une référence (b-22-F-2) — un callee Member
    // ne résout JAMAIS la fn-liaison : l'échelle Member est defs > builtins (D7/D9,
    // miroir dag). Sans ce gate, close.A8(2) sous {A8 = λ ; def A8} appliquait la
    // LIAISON sur e.args SANS le receveur : muet sur l'arité-def (dag UNSUP), et sorte
    // FANTÔME quand l'arité passait (infer typait λ(2)=num, le dag exécutait le def).
    if (local && local.kind.k === 'fn' && local.fn !== undefined && !UNSHADOWABLE_CALL_NAMES.has(name) && e.callee.kind !== 'Member') {
      return this.applyFnCallSite(local.fn, name, e, env);
    }
    // b30-F-3 : les DEUX branches liaison ci-dessous sont gardées par la FORME du callee —
    // un nom de MÉTHODE (Member) n'est jamais une référence à la liaison (b-22 F-2, la
    // même règle que le gate fn-liaison c15-F-6a au-dessus) : tout Member qui atteint
    // dispatch résout PLUS BAS (canvas/container/table/ns — c'est la garde d'entrée de la
    // branche Member). Sans cette forme-garde, `spring = λ` + `close.spring()` tombait au
    // refus-DONNÉE avec le message auto-contradictoire « lié à une DONNÉE (fn) » (53
    // formes, 0 à PRE) et FN-PB29 était démentie 300/1440 α-paires.
    if (local && local.poison === true && !BUILTINS[name] && !this.defs.has(name) && e.callee.kind !== 'Member') {
      return synth(TOP, { poison: true }); // anti-cascade : la liaison a déjà son diagnostic — l'appel se tait
    }
    if (local && !BUILTINS[name] && !this.defs.has(name) && e.callee.kind !== 'Member') { // b-22 F-2 (revert b-21) : un def homonyme REPREND l'appel (échelle defs > donnée)
      return this.err('ErrArg', e, `« ${name} » est lié à une DONNÉE (${showKind(local.kind)}) — pas appelable ; une valeur-fonction se lie par lambda ((x) -> …), if-fonction ou combinateur (fns §2)`);
    }
    // def-precedence D1 : les DÉCLARATIONS UTILISATEUR GAGNENT à l'appel NU aussi — defs
    // AVANT BUILTINS, la même règle que l'UFCS (pin S1 R2-F6) et les ctors qualifiés.
    // Miroir EXACT du lowering (dag.call : def-inline AVANT couleurs/math-nus/catalogues/
    // KERNELS) — sans cet accord, `def count(a, b) = close` + `count(sig, 10)` typait le
    // builtin (osc) pendant que le dag calculait le def (price). Exceptions FERMÉES,
    // chacune testée (def-precedence.test.mjs) :
    //   • formes kernel D2 (KERNEL_FORM_NAMES — lambdas second-class, forme-wins 2 étages) ;
    //   • count-1-arg D4 (occupation vec, spécial-cas d'ARITÉ des 2 étages — témoin
    //     SCEAU-CAMPAGNE R4 ; count ≥2 args = précédence def normale).
    // ⚠ SENTINELLE anti-dérive : toute NOUVELLE interception par nom au dag.call avant son
    // def-inline doit être soit gardée par defs, soit ajoutée aux exceptions ICI (2 étages).
    const defEarly = this.defs.get(name);
    if (defEarly && !KERNEL_FORM_NAMES.has(name) && !(name === 'count' && args.length === 1)) {
      // b-22 F-1 (REVERT du hunk b-21) : l'échelle du CALLEE est fn-liaison > DEFS >
      // builtins > refus-DONNÉE — une liaison de DONNÉES n'a JAMAIS eu rang au callee
      // (D1 étendu, gravé Post-b-22). Ma garde env b-21 faisait typer le BUILTIN homonyme
      // pendant que le dag inlinait le DEF (sorte fantôme aux octets, 47/170 noms muets).
      // Le vrai coin du signalé b-21 était au DAG (dagFnValueOfCall gateait defs par env)
      // — payé LÀ-BAS : les deux étages font def-d'abord, le miroir est vrai.
      return this.userCall(defEarly, args, e, env, pre0);
    }
    // #8 (T7-item8 §3a) : host-symbol de PROVENANCE `live(e)` — tag « en formation » (forming
    // frontier, barre n−1). Légal en ANALYSE (≠ CANVAS_BUILTINS : il ENVELOPPE une analyse) ;
    // non-replayable ⇒ hors-oracle (porté au DAG au #8.2) ; ne doit JAMAIS entrer un kernel qui
    // lit l'historique (pare-feu ErrFirewall aux entrées d'analyse — applySig/tableVerb/delay/
    // @-LHS/alert/assert/scan/stateful). κ(live(e)) = κ(e), TOUS champs préservés. APRÈS defs
    // (un `def live(x)` utilisateur SHADOW le host-symbol — noms jamais réservés, doctrine
    // CANVAS ci-dessous) ; PAS dans UNSHADOWABLE/BUILTINS/CANVAS_BUILTINS ; les étiquettes sont
    // déjà gatées D16 (liaison positionnelle). Idempotent : live(live(e)) = live(e).
    if (name === 'live') {
      if (args.length !== 1) return this.err('ErrArg', e, 'live(e) attend UN argument — il tague une analyse « en formation » (frontière formante, §3.2.5)');
      const r = this.synthExpr(args[0].value, env);
      if (r.poison) return r; // anti-cascade : la racine a déjà son message
      // P1-a fns (R6 F-4) : le spread préservait `.fn` — l'infer fabriquait une
      // « valeur-fonction live » que le dag ne connaît pas (accept/unsup ; et le statué #2
      // interdit les builtins-valeurs-fn). Le jumeau exact du refus « @ » (R5 F-4).
      if (carriesFn(r)) {
        if (r.fnFields !== undefined) return this.err('ErrArg', e, configRefusalMsg(r.fnFields, 'live()')); // P1-d.2
        return this.err('ErrArg', e, `live() tague une SÉRIE en formation — pas une valeur-FONCTION (fns §7.2) ; appliquer d'abord : live(f(…))`);
      }
      return { ...r, live: true }; // κ inchangé (affine/measAffine/cv/maybeNa/sv/dec… préservés) + live
    }
    const sig = BUILTINS[name];
    if (sig) {
      const r = this.applySig(name, sig, args, e, env, pre0);
      return this.decFold(name, r, args, env, e); // A11 : toDecimal / toFloat const-foldés EXACTEMENT
    }
    // (def-precedence D1 : le lookup defs vit AVANT BUILTINS désormais — un def exclu par
    // D2/D4 est TOUJOURS un nom de BUILTINS, donc aucun def n'atteint ce point ; pas de
    // second lookup filet : une exclusion future hors-BUILTINS doit échouer BRUYAMMENT en
    // « fonction inconnue » plutôt que retomber en silence sur un chemin non-miroir du dag.)
    // ── pilier CALCUL (DESIGN-flux-compute) : verbes-table en appel DIRECT `rows(t)` —
    //    APRÈS les defs (un def utilisateur homonyme reste prioritaire, doctrine CANVAS
    //    ci-dessous ; l'UFCS `t.rows()` passe par la branche Member de call()). ──
    if (TABLE_VERBS.has(name)) return this.tableVerb(name, args, e, env);
    // P3-T1 : générateurs/combinateurs CANVAS-only (§5 axe 2 — canvas.ts, source unique).
    // APRÈS les defs : un `def rand(x) = …` utilisateur (noms jamais réservés) reste prioritaire
    // (back-compat : ces noms étaient LIBRES avant P3). Le pare-feu §3.2.5 gagne ici sa
    // pleine surface de déclenchement.
    const csig = CANVAS_BUILTINS[name];
    if (csig) {
      if (!this.presentationAllowed()) {
        return this.err('ErrFirewall', e, `« ${name} » est un générateur de PRÉSENTATION (per-frame, non-replayable) — l'ANALYSE ne lit pas la présentation (§3.2.5) ; utilisable dans les props/blocs CANVAS`);
      }
      return this.canvasCall(name, csig, args, e, env);
    }
    // T2 (conformité item 1) : PRÉLUDE PLAT des scalaires math — `log(x)` ≡ `math.log(x)`.
    // Résolution au LOOKUP (0 coût runtime) : MÊME Sig, MÊME route applySig+decFold que la
    // forme qualifiée (messages au nom nu = byte-identiques, nœuds dag identiques ⇒ CSE) ;
    // un def utilisateur homonyme shadow naturellement EN AMONT (D7 — ce fallback est le
    // dernier avant ErrUnbound). Chasse aux collisions VIDE (15 noms × builtins nus × mots
    // réservés §4.1.1 × sources × canvas). vec./fmt./econ./fin. restent QUALIFIÉS
    // (erratum §4.6.3 : plat = scalaires math ; qualifié = familles de pilier).
    {
      const msig = NAMESPACES.math[name];
      if (msig) return this.decFold(name, this.applySig(name, msig, e.args, e, env), e.args, env, e, null);
    }
    // H5/H6 : un `input(...)` MAL FORMÉ (valeur meta non-string `title:5`, `input()` zéro-arg, `input(title:"x")`
    // sans défaut) ne matche pas la production `InputExpr` → se replie en Call ; comme `input` est un mot-clé (pas
    // un builtin ni un def), il tombait ici avec « fonction inconnue input » — trompeur. Message orienté vers la cause.
    if (name === 'input') return this.err('ErrArg', e, `input() invalide — un DÉFAUT est requis (nombre/booléen/source/string/énum) ; les args nommés (title:/group:/tooltip:/inline:) veulent une valeur STRING ; une borne s'écrit lo..hi (§3.2.6)`);
    return this.err('ErrUnbound', e, `fonction inconnue « ${name} »`);
  }

  /** ── pilier CALCUL — verbes-table (DESIGN-flux-compute ; campagne flux-compute-impl) ──
   * S1 : toTable / rows / collect (§2.5a/§4.1). Récepteur = argument 0 (l'UFCS et l'appel
   * direct convergent, comme la stdlib vec.*). La FORME table (record-de-colonnes +
   * live/count) est la SSOT table.ts — l'abaissement (dag.ts) lit la même, jamais deux
   * dérivations. Doctrine d'alias §2.1 : AUCUNE sorte neuve, le treillis ne voit que
   * record/vec ; ces verbes ne font que CALCULER des kinds record/vec. */
  private tableVerb(name: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    if (args.length === 0) return this.err('ErrArg', e, `« ${name} » attend un récepteur (UFCS : x.${name}(…))`);
    // §3.5 : agg consomme l'ENCHAÎNEMENT DIRECT t.groupBy(…).agg(…) — le récepteur est
    // pattern-matché à l'AST (jamais synthétisé seul : le « groupé » n'est pas une valeur
    // première-classe, aucune sorte Row/Group au treillis — §3.4 note). AVANT le synth.
    if (name === 'agg') return this.aggVerb(args, e, env);
    const recv = this.synthExpr(args[0].value, env);
    if (recv.poison) {
      // b42-F-2 (remW2) : les 3 noms PARTAGÉS par-forme délèguent à la stdlib vec MÊME
      // sur récepteur poison — sinon la cause PROPRE de la clé/du prédicat ne parle
      // qu'à l'orthographe qualifiée (W2 n'atteignait qu'1 des 4 écritures ; à PRE les
      // 4 étaient d'accord — la divergence était née de v27). Le pare-feu live() et la
      // route table restent en amont : aucun chemin sain n'est déplacé.
      if ((name === 'where' || name === 'sortBy' || name === 'slice') && !tableShapeOf(recv.kind) && NAMESPACES.vec[name] !== undefined) {
        return this.applySig(name, NAMESPACES.vec[name], args, e, env, recv);
      }
      return recv;
    }
    // #8 pare-feu (T7-item8 §3c-2) : fenêtrer/lire multi-barre une valeur « en formation » =
    // repaint — gardé au RÉCEPTEUR (l'unique canal série des verbes ; couvre l'UFCS et l'appel
    // direct). Bound v1 consigné : les args VALEUR des verbes 2-aires (masque/indices) ne sont
    // pas gardés ici (exotiques — le tag DAG #8.2 reste l'autorité runtime).
    if (recv.live) {
      return this.err('ErrFirewall', e, `un signal live() (en formation) ne peut pas entrer « ${name} » — fenêtrage/lecture multi-barre d'une valeur formante = REPAINT (§3.2.5) ; tag le RÉSULTAT : live(…) si le confirmé-jusqu'à-formante est voulu`);
    }
    // P1-d.2 (b43-F-4) : un RÉCEPTEUR-config ne se matérialise dans AUCUN verbe de
    // table (toTable fenêtrait les data-seuls, fns droppées en silence — VAL muette).
    if (recv.fnFields !== undefined) {
      return this.err('ErrArg', e, configRefusalMsg(recv.fnFields, `« ${name} »`));
    }

    if (name === 'toTable') {
      // §2.5(a) : fenêtre CHAQUE champ du record en colonne vec<κ>[n] + le masque de
      // présence live/count (§2.1). Récepteur = record de FLUX SCALAIRES — le record de
      // series(id) est l'idiome primaire ; tout record littéral de scalaires est admis
      // (généralisation additive, décision as-built — permet les tables du chart primaire
      // `{c: close, v: volume}.toTable(n)`).
      if (args.length !== 2) return this.err('ErrArg', e, 'toTable attend (record, n:lit) — series(id).toTable(n)');
      if (recv.kind.k !== 'record') {
        return this.err('ErrArg', e, `toTable fenêtre un RECORD de flux scalaires (series(id), {c: close, …}) — reçu ${showKind(recv.kind)}`);
      }
      for (const f of recv.kind.fields) {
        if (f.name === TABLE_LIVE || f.name === TABLE_COUNT) {
          return this.err('ErrArg', e, `toTable : le champ « ${f.name} » est RÉSERVÉ par la forme Table (live/count, §2.1) — renommer la colonne`);
        }
        if (!colElAdmissible(f.kind)) {
          return this.err('ErrArg', e, `toTable : le champ « ${f.name} » n'est pas un flux scalaire (${showKind(f.kind)}) — une colonne v1 fenêtre un scalaire par barre`);
        }
      }
      const n = this.capValue('toTable', args[1], env);
      if (n === null) return synth(TOP, { poison: true });
      // maybeNa : les slots de warm-up d'une fenêtre sont na (na-de-VALEUR d'une ligne morte)
      return synth(mkTableKind(recv.kind.fields.map((f) => ({ name: f.name, el: f.kind })), n), { maybeNa: true });
    }

    // ── §3.4 note : argsort / gather — combinateurs DÉRIVÉS à récepteur VEC (ledger §9),
    //    AVANT la gate de forme table (ils ne prennent jamais une table). ──
    if (name === 'argsort') {
      // argsort(v) → la PERMUTATION (slot d'origine du p-ième plus petit), ordre épinglé
      // (croissant, na en queue, stable (clé, slot)) — vec<num>[n], TOTALE (jamais na).
      if (args.length !== 1) return this.err('ErrArg', e, 'argsort attend (vec) — la permutation de l’ordre épinglé (§3.4)');
      if (recv.kind.k !== 'vec') return this.err('ErrArg', e, `argsort attend un vec — reçu ${showKind(recv.kind)}`);
      if (recv.kind.el.k !== 'bot' && cmpOrd(recv.kind.el, recv.kind.el).k === 'top') {
        return this.err('ErrDim', e, `argsort : éléments d'un kind ORDONNÉ ([CmpOrd]) exigés — reçu ${showKind(recv.kind)} (§3.4)`);
      }
      return synth(vec(NUM, recv.kind.n));
    }
    if (name === 'gather') {
      // gather(v, idx) ≡ vec.map(idx, (i) -> v[i]) — [Index] gelé, hors-borne/na → na (§3.4)
      if (args.length !== 2) return this.err('ErrArg', e, 'gather attend (vec, indices) — gather(col, idx) ≡ vec.map(idx, (i) -> col[i]) (§3.4)');
      if (recv.kind.k !== 'vec') return this.err('ErrArg', e, `gather attend un vec — reçu ${showKind(recv.kind)}`);
      const ix = this.synthArgFw(name, args[1].value, args[1], env);
      if (ix.poison) return ix;
      if (ix.kind.k !== 'vec') return this.err('ErrArg', args[1], `gather : indices = vec<num> — reçu ${showKind(ix.kind)}`);
      if (ix.kind.el.k !== 'bot' && leq(ix.kind.el, NUM) === false) {
        return this.err('ErrArg', args[1], `gather : indices ORDINAUX (num) — reçu ${showKind(ix.kind)}`);
      }
      this.warnOrdinalStrip(args[1], ix.kind.el, 'un indice de gather'); // A14-R6 §2
      return synth(vec(recv.kind.el, ix.kind.n), { maybeNa: true });
    }

    // ── récepteur TABLE (reconnaissance structurelle §2.1) — S1 rows/collect + S3 verbes ──
    const shape = tableShapeOf(recv.kind);
    if (!shape) {
      // nom PARTAGÉ avec la stdlib vec : récepteur non-table ⇒ DÉLÉGATION vec, avec le
      // récepteur DÉJÀ synthétisé (pre0 — une seule synthèse, zéro double-diagnostic)
      // b31-F-1 ≡ c17-F-2 rév. b32-F-1/c18-F-1 : le miroir « attend un vec » vit
      // désormais au POST-PASS d'applySig (une vérité, les 3 routes, causes d'args
      // préservées) — la délégation ci-dessous y mène ; plus aucun gate ICI (le gate
      // v17 faisait `return` avant la synthèse des args et avalait leurs causes).
      if (name === 'where') return this.applySig('where', NAMESPACES.vec.where, args, e, env, recv);
      if (name === 'sortBy') return this.applySig('sortBy', NAMESPACES.vec.sortBy, args, e, env, recv);
      if (name === 'slice') return this.applySig('slice', NAMESPACES.vec.slice, args, e, env, recv); // union merge : vec.slice (collections S1e) partage désormais le nom avec le verbe table (compute §3.3) — même route par-forme que where/sortBy
      return this.err('ErrArg', e, `${name} attend une Table (record de colonnes vec<κ>[N] + live/count, §2.1) — reçu ${showKind(recv.kind)}`);
    }
    const N = shape.n;
    const again = (cols: ReadonlyArray<{ name: string; el: Kind }>, n: number): Synth =>
      synth(mkTableKind(cols, n), { maybeNa: true });

    switch (name) {
      case 'rows': {
        // §4.1 : l'éliminateur de VUE SoA→lignes — vec<Row>[N] ; un slot tombale (live==0)
        // se lit na par champ (matérialisé à la frontière de vue, jamais sur le chemin de calcul)
        if (args.length !== 1) return this.err('ErrArg', e, 'rows attend (table) — sans autre argument');
        return synth(vec(rowKindOf(shape), N), { maybeNa: true });
      }
      case 'collect': {
        // §4.1 : force la matérialisation — sous A1 la valeur EST ses colonnes : identité TYPÉE
        if (args.length !== 1) return this.err('ErrArg', e, 'collect attend (table) — sans autre argument');
        return synth(recv.kind, recv.maybeNa ? { maybeNa: true } : {});
      }
      case 'select': {
        // §3.1 : sous-record de colonnes, DANS L'ORDRE LISTÉ ; cap inchangé
        if (args.length < 2) return this.err('ErrArg', e, 'select attend (table, c1, …) — au moins une colonne');
        const cols: Array<{ name: string; el: Kind }> = [];
        for (const a of args.slice(1)) {
          const c = this.colArg('select', a, shape);
          if (!c) return synth(TOP, { poison: true });
          if (cols.some((x) => x.name === c.name)) return this.err('ErrArg', a, `select : colonne « ${c.name} » listée deux fois (étiquettes distinctes, [RecordLit])`);
          cols.push(c);
        }
        return again(cols, N);
      }
      case 'without': {
        // §3.1 : complément de select sur les noms, ordre d'origine préservé
        if (args.length < 2) return this.err('ErrArg', e, 'without attend (table, c1, …) — au moins une colonne');
        const drop = new Set<string>();
        for (const a of args.slice(1)) {
          const c = this.colArg('without', a, shape);
          if (!c) return synth(TOP, { poison: true });
          drop.add(c.name);
        }
        const cols = shape.cols.filter((c) => !drop.has(c.name));
        if (cols.length === 0) return this.err('ErrArg', e, 'without : toutes les colonnes retirées — une table porte ≥ 1 colonne de données (§2.1)');
        return again(cols, N);
      }
      case 'rename': {
        // §3.1 : réétiquetage STATIQUE — label = ancien nom (SOURCE, [Proj]), valeur = IDENT
        // nu = étiquette FRAÎCHE (jamais synthétisée — grounding par rôle)
        if (args.length < 2) return this.err('ErrArg', e, 'rename attend (table, ancien: nouveau, …)');
        const renames = new Map<string, string>();
        for (const a of args.slice(1)) {
          if (a.label === null) return this.err('ErrArg', a, 'rename : forme « ancien: nouveau » attendue (label = colonne source)');
          if (a.label === TABLE_LIVE || a.label === TABLE_COUNT) return this.err('ErrArg', a, `rename : « ${a.label} » est la plomberie de la forme Table (live/count)`);
          if (!shape.cols.some((c) => c.name === a.label)) return this.err('ErrField', a, `rename : champ « ${a.label} » absent du schéma { ${shape.cols.map((x) => x.name).join(', ')} }`);
          if (renames.has(a.label)) return this.err('ErrArg', a, `rename : « ${a.label} » renommé deux fois`);
          if (a.value.kind !== 'Ident') return this.err('ErrArg', a, 'rename : le nouveau nom est un IDENT nu (étiquette fraîche, jamais une expression)');
          const nn = a.value.name;
          if (nn === TABLE_LIVE || nn === TABLE_COUNT) return this.err('ErrArg', a, `rename : « ${nn} » est réservé par la forme Table (live/count, §2.1)`);
          renames.set(a.label, nn);
        }
        // le réétiquetage est SIMULTANÉ (§3.1 — statique) : la validation porte sur le
        // multiset d'étiquettes FINALES, pas sur un balayage séquentiel (revue S3 r1 m3 :
        // rename(t, c: z, o: c) et rename(t, o: c, c: z) sont le MÊME ensemble — même verdict ;
        // le swap rename(t, c: o, o: c) est légal, le lowering est déjà simultané)
        const finals = shape.cols.map((c) => ({ name: renames.get(c.name) ?? c.name, el: c.el }));
        const seen = new Set<string>();
        for (const f of finals) {
          if (seen.has(f.name)) return this.err('ErrArg', e, `rename : étiquette finale « ${f.name} » dupliquée (étiquettes distinctes, [RecordLit])`);
          seen.add(f.name);
        }
        return again(finals, N);
      }
      case 'derive': {
        // §3.1 : AJOUTE une colonne — record FRAIS {R, c:κ}, étiquette NEUVE c∉R (le
        // blocker [With] : `with` reste la REDÉFINITION d'une colonne existante). La forme
        // est `derive(c: colExpr)` (label = binder frais) ; colExpr = Col<κ>[N] du MÊME cap,
        // ou un SCALAIRE broadcasté (colonne constante-par-barre — décision as-built).
        // deux orthographes : `derive(c: expr)` (label = binder frais) ET la forme
        // POSITIONNELLE du doc §2.4 `derive(c, expr)` (IDENT nu = binder — même rôle (b),
        // revue S3 r1 m5). Les deux convergent sur (cn, valueArg).
        let cn: string | null = null;
        let valueArg: Arg | null = null;
        if (args.length === 2 && args[1].label !== null) { cn = args[1].label; valueArg = args[1]; }
        else if (args.length === 3 && args[1].label === null && args[1].value.kind === 'Ident' && args[2].label === null) { cn = args[1].value.name; valueArg = args[2]; }
        if (cn === null || valueArg === null) return this.err('ErrArg', e, 'derive attend (table, colonne: expr) — ou la forme positionnelle derive(table, colonne, expr)');
        args = [args[0], { ...valueArg, label: cn }]; // forme canonique pour la suite
        if (cn === TABLE_LIVE || cn === TABLE_COUNT) return this.err('ErrArg', args[1], `derive : « ${cn} » est réservé par la forme Table (live/count, §2.1)`);
        if (shape.cols.some((c) => c.name === cn)) return this.err('ErrArg', args[1], `derive : « ${cn} » existe déjà — derive AJOUTE (étiquette fraîche) ; redéfinir = \`t with { ${cn}: … }\` (§3.1)`);
        const v = this.synthArgFw(name, args[1].value, args[1], env);
        if (v.poison) return v;
        { const g = this.freezePendingErr(v, args[1]); if (g !== null) return g; } // R95-Z2 : derive ne fige pas un pending taggé en colonne (miroir R94 Tree/Deque — le broadcast scalaire dissolvait le tag)
        let el: Kind;
        if (v.kind.k === 'vec') {
          if (v.kind.n !== N) return this.err('ErrArg', args[1], `derive : colonne de cap ${v.kind.n} ≠ cap-ligne ${N} de la table (§2.4 même N)`);
          el = v.kind.el;
        } else {
          el = v.kind; // broadcast scalaire
        }
        // ⊥ (na) REFUSÉ : une colonne porte un kind CONCRET — recognition ≡ creation (S1 r1) :
        // toTable refuse une colonne ⊥, derive ne peut pas la minter (le pseudo-table qui en
        // sortirait n'est pas table-shaped et contournait la gate de masque ; revue S3 r1 M2)
        if (el.k === 'bot') return this.err('ErrArg', args[1], `derive : « ${cn} » est une colonne de na (⊥) — donner un kind concret (nz(…, défaut) ou un littéral typé)`);
        if (!colElAdmissible(el)) return this.err('ErrArg', args[1], `derive : « ${cn} » n'est pas un flux scalaire de colonne (${showKind(el)}) — v1 : scalaires/color, jamais decimal (A11)`);
        return again([...shape.cols, { name: cn, el }], N);
      }
      case 'where': {
        // §3.2 : MASQUE length-préservant — jamais un rétrécissement. Le masque est une
        // Col<signal>[N] (expression-colonne [ColLift]) ou un signal SCALAIRE broadcasté.
        if (args.length !== 2) return this.err('ErrArg', e, 'where attend (table, masque: Col<signal>[N])');
        const m = this.synthArgFw(name, args[1].value, args[1], env);
        if (m.poison) return m;
        if (m.kind.k === 'vec') {
          if (m.kind.n !== N) return this.err('ErrArg', args[1], `where : masque de cap ${m.kind.n} ≠ cap-ligne ${N} (§3.2)`);
          if (m.kind.el.k !== 'bot' && leq(m.kind.el, SIGNAL) === false) return this.err('ErrArg', args[1], `where : masque Col<signal> attendu — reçu ${showKind(m.kind)}`);
        } else if (m.kind.k !== 'bot' && leq(m.kind, SIGNAL) === false) {
          return this.err('ErrArg', args[1], `where : masque signal attendu (colonne ou broadcast) — reçu ${showKind(m.kind)}`);
        }
        return again(shape.cols, N);
      }
      case 'dropNa': {
        // §3.2 : where(is_some(c1) and …) — masque les lignes à cellule ABSENTE
        if (args.length < 2) return this.err('ErrArg', e, 'dropNa attend (table, c1, …) — au moins une colonne');
        for (const a of args.slice(1)) { if (!this.colArg('dropNa', a, shape)) return synth(TOP, { poison: true }); }
        return again(shape.cols, N);
      }
      case 'distinct': {
        // §3.2 : dedup par MASQUE — survivant CANONIQUE = plus bas rang-de-ligne ; length-préservant
        if (args.length < 2) return this.err('ErrArg', e, 'distinct attend (table, clé1, …) — au moins une colonne-clé');
        for (const a of args.slice(1)) {
          const c = this.colArg('distinct', a, shape);
          if (!c) return synth(TOP, { poison: true });
          if (cmpEq(c.el, c.el).k === 'top') return this.err('ErrArg', a, `distinct : la clé « ${c.name} » (${showKind(c.el)}) n'a pas d'égalité décidable ([CmpEq])`);
        }
        return again(shape.cols, N);
      }
      case 'take': case 'limit': case 'dropFirst': {
        // §3.3 : cap dérivé const — min(N,k) / N−k ; count RE-compté au lowering
        // (`limit` = l'alias déclaré par la cellule « take / limit » du doc)
        if (args.length !== 2) return this.err('ErrArg', e, `${name} attend (table, k:lit)`);
        const k = this.intArg(name, args[1], env, 1);
        if (k === null) return synth(TOP, { poison: true });
        if (name !== 'dropFirst') return again(shape.cols, Math.min(N, k));
        if (k >= N) return this.err('ErrArg', args[1], `dropFirst : k=${k} ≥ cap ${N} — une table porte ≥ 1 ligne (§2.1)`);
        return again(shape.cols, N - k);
      }
      case 'slice': {
        // §3.3 : t.slice(at:lit, len:lit) → Table[len] — bornes STRICTES const (at+len ≤ N,
        // décision as-built : jamais de slots fantômes ; hors-borne = ErrArg au compile)
        if (args.length !== 3) return this.err('ErrArg', e, 'slice attend (table, at:lit, len:lit)');
        const at = this.intArg('slice', args[1], env, 0);
        const len = this.intArg('slice', args[2], env, 1);
        if (at === null || len === null) return synth(TOP, { poison: true });
        if (at + len > N) return this.err('ErrArg', e, `slice : at+len = ${at + len} > cap ${N} (§3.3 — bornes const strictes)`);
        return again(shape.cols, len);
      }
      case 'sortBy': {
        // §3.4 : permutation par l'ordre ÉPINGLÉ sur la clé — cap et schéma INCHANGÉS ;
        // clés na en QUEUE, tri STABLE (clé, slot) ; les tombales voyagent avec leur ligne
        // (leur clé, lue sur des colonnes na, est na ⇒ elles coulent en queue — §3.4 blotter).
        // dir : littéral 1 (croissant, défaut) | -1 (décroissant STABLE ≡ croissant sur −clé,
        // le geste topK) — lecture as-built du paramètre `dir` de la signature scellée.
        if (args.length !== 2 && args.length !== 3) return this.err('ErrArg', e, 'sortBy attend (table, (r) -> clé[, dir]) — dir = 1 | -1');
        if (this.rowKey('sortBy', args[1], shape, env) === null) return synth(TOP, { poison: true });
        if (args.length === 3) {
          const d = this.synthArgFw(name, args[2].value, args[2], env);
          if (d.poison) return d;
          if (d.kind.k !== 'lit' || (d.cv !== 1 && d.cv !== -1)) {
            return this.err('ErrArg', args[2], `sortBy : dir = littéral 1 (croissant) ou -1 (décroissant) — reçu ${showKind(d.kind)}`);
          }
        }
        return again(shape.cols, N);
      }
      case 'rankBy': {
        // §3.4 : rangs 1-basés, égalité à politique MOYENNE (stat.rank), clé na → rang na
        if (args.length !== 2) return this.err('ErrArg', e, 'rankBy attend (table, (r) -> clé)');
        if (this.rowKey('rankBy', args[1], shape, env) === null) return synth(TOP, { poison: true });
        return synth(vec(NUM, N), { maybeNa: true });
      }
      case 'top': {
        // §3.4 : les k plus GRANDES clés (décroissant STABLE), cap k const — vivants < k ⇒
        // REMPLISSAGE PAR TOMBALES (clé na) ; count' RE-compté sur le masque gatheré
        if (args.length !== 3) return this.err('ErrArg', e, 'top attend (table, k:lit, (r) -> clé)');
        const k = this.intArg('top', args[1], env, 1);
        if (k === null) return synth(TOP, { poison: true });
        if (this.rowKey('top', args[2], shape, env) === null) return synth(TOP, { poison: true });
        return again(shape.cols, k);
      }
      // ── §3.6 jointures — l'AS-OF en tête (cap Ng), l'equi déclaré (cap Ng×F), cross ──
      case 'asofJoin': case 'floorJoin': {
        // §3.6(a) : pour chaque ligne gauche, la DERNIÈRE ligne droite à clé ≤ clé-gauche
        // (floor-contenant, pick canonique kdb+ aj) ; asofJoin = l'instance TIME-keyée
        // (no-look-ahead I2, gate time) ; floorJoin = le range-lookup [CmpOrd] général.
        const usage = `${name} attend (gauche, droite, key: colonne, take: col | [c1, …]${name === 'asofJoin' ? '[, carry: KeepLast]' : ''})`;
        if (args.length < 2 || args[1].label !== null) return this.err('ErrArg', e, usage);
        const R = this.tableArg(name, args[1], env);
        if (!R) return synth(TOP, { poison: true });
        const allowed = name === 'asofJoin' ? ['key', 'take', 'carry'] : ['key', 'take'];
        const rest = args.slice(2);
        for (const a of rest) { if (a.label === null || !allowed.includes(a.label)) return this.err('ErrArg', a, `${name} : argument « ${a.label ?? '(positionnel)'} » inattendu — ${usage}`); }
        const key = this.joinKeyArg(name, rest.find((a) => a.label === 'key'), shape, R.shape, name === 'asofJoin' ? 'time' : 'ord', e);
        if (!key) return synth(TOP, { poison: true });
        const takeA = rest.find((a) => a.label === 'take');
        if (!takeA) return this.err('ErrArg', e, `${name} : take: manquant — les colonnes DROITES à coller (${usage})`);
        const taken = this.takeCols(name, takeA, R.shape);
        if (!taken) return synth(TOP, { poison: true });
        const carryA = rest.find((a) => a.label === 'carry');
        if (carryA && !(carryA.value.kind === 'Ident' && carryA.value.name === 'KeepLast')) {
          return this.err('ErrArg', carryA, `${name} : carry = KeepLast (la seule politique v1 — la valeur prévalente, l'aj de kdb+)`);
        }
        const out = [...shape.cols];
        for (const c of taken) {
          if (out.some((x) => x.name === c.name)) return this.err('ErrField', takeA, `${name} : colonne « ${c.name} » déjà au schéma GAUCHE — renommer d'abord ([RecordLit] étiquettes distinctes, §3.6)`);
          out.push(c);
        }
        return again(out, N);
      }
      case 'windowJoin': {
        // §3.6(b) : agréger les lignes droites dans [clé_i+lo, clé_i+hi] — fenêtre CAUSALE
        // lo ≤ hi ≤ 0 (hi > 0 = [ErrCausal] TOUJOURS) ; débordement (> maxInWindow) =
        // Truncate au plus BAS rang-de-ligne-droite (T4, I7).
        const usage = 'windowJoin attend (gauche, droite, key: colonne, lo: lit, hi: lit, agg: (g) -> { sortie: réducteur, … }, maxInWindow: M:lit)';
        if (args.length < 2 || args[1].label !== null) return this.err('ErrArg', e, usage);
        const R = this.tableArg('windowJoin', args[1], env);
        if (!R) return synth(TOP, { poison: true });
        const rest = args.slice(2);
        for (const a of rest) { if (a.label === null || !['key', 'lo', 'hi', 'agg', 'maxInWindow'].includes(a.label)) return this.err('ErrArg', a, `windowJoin : argument « ${a.label ?? '(positionnel)'} » inattendu — ${usage}`); }
        const key = this.joinKeyArg('windowJoin', rest.find((a) => a.label === 'key'), shape, R.shape, 'time', e);
        if (!key) return synth(TOP, { poison: true });
        const loA = rest.find((a) => a.label === 'lo');
        const hiA = rest.find((a) => a.label === 'hi');
        if (!loA || !hiA) return this.err('ErrArg', e, `windowJoin : lo:/hi: manquants — ${usage}`);
        const lo = this.litNum('windowJoin', loA, env);
        const hi = this.litNum('windowJoin', hiA, env);
        if (lo === null || hi === null) return synth(TOP, { poison: true });
        if (hi > 0) return this.err('ErrCausal', hiA, `windowJoin : hi = ${hi} > 0 lit le FUTUR — fenêtre causale lo ≤ hi ≤ 0 (le look-ahead est inexprimable, §3.6b)`);
        if (lo > hi) return this.err('ErrArg', loA, `windowJoin : lo = ${lo} > hi = ${hi} — fenêtre [clé+lo, clé+hi] vide par construction`);
        const mA = rest.find((a) => a.label === 'maxInWindow');
        if (!mA) return this.err('ErrState', e, 'windowJoin : un agrégat de fenêtre exige une borne — maxInWindow: M:lit (§3.6b, T4)');
        if (this.intArg('windowJoin', mA, env, 1) === null) return synth(TOP, { poison: true });
        const aggA = rest.find((a) => a.label === 'agg');
        if (!aggA) return this.err('ErrArg', e, `windowJoin : agg: manquant — ${usage}`);
        const fields = this.aggBody('windowJoin', aggA, R.shape, R.shape.n, env, 'window');
        if (!fields) return synth(TOP, { poison: true });
        const out = [...shape.cols];
        for (const c of fields) {
          if (out.some((x) => x.name === c.name)) return this.err('ErrField', aggA, `windowJoin : sortie « ${c.name} » déjà au schéma GAUCHE — renommer ([RecordLit], §3.6)`);
          out.push(c);
        }
        return again(out, N);
      }
      case 'join': {
        // §3.6(c) : equi-join — cap Ng×F DÉCLARÉ (+Nr en Right|Outer), survivants = les F
        // plus petits rangs-de-ligne-droite par clé (T4 Truncate canonique, I7) ; la
        // colonne-clé DROITE n'est pas dupliquée (USING — décision as-built §2).
        const usage = 'join attend (gauche, droite, key: colonne, maxFanout: F:lit[, kind: Inner | Left | Right | Outer])';
        if (args.length < 2 || args[1].label !== null) return this.err('ErrArg', e, usage);
        const R = this.tableArg('join', args[1], env);
        if (!R) return synth(TOP, { poison: true });
        const rest = args.slice(2);
        for (const a of rest) { if (a.label === null || !['key', 'maxFanout', 'kind'].includes(a.label)) return this.err('ErrArg', a, `join : argument « ${a.label ?? '(positionnel)'} » inattendu — ${usage}`); }
        const key = this.joinKeyArg('join', rest.find((a) => a.label === 'key'), shape, R.shape, 'eq', e);
        if (!key) return synth(TOP, { poison: true });
        const fA = rest.find((a) => a.label === 'maxFanout');
        if (!fA) return this.err('ErrState', e, 'join : le fan-out se DÉCLARE — maxFanout: F:lit (§3.6c, Q3)');
        const F = this.intArg('join', fA, env, 1);
        if (F === null) return synth(TOP, { poison: true });
        const kA = rest.find((a) => a.label === 'kind');
        let jk = 'Inner';
        if (kA) {
          if (!(kA.value.kind === 'Ident' && ['Inner', 'Left', 'Right', 'Outer'].includes(kA.value.name))) {
            return this.err('ErrArg', kA, 'join : kind = Inner | Left | Right | Outer (défaut Inner)');
          }
          jk = kA.value.name;
        }
        const cap = N * F + (jk === 'Right' || jk === 'Outer' ? R.shape.n : 0);
        if (cap > this.nMax) return this.err('ErrTotal', e, `join : cap dérivé Ng×F${jk === 'Right' || jk === 'Outer' ? '+Nr' : ''} = ${cap} > N_max (${this.nMax}) — uncompilable (T1, §3.0)`);
        const out = [...shape.cols];
        if (jk === 'Right' || jk === 'Outer') {
          // le SUFFIXE écrit des valeurs de clé DROITE dans la colonne-clé (coalesce USING) —
          // son kind est le ⊔ des DEUX clés (élargissement par-composante, cohérent avec
          // concat/union/unpivot ; revue S6 r2 m1 : typer depuis la gauche seule SOUS-élargit
          // — fail-closed, mais la colonne PORTE des valeurs droites). Inner/Left : clé
          // gauche EXACTE (aucune valeur droite n'entre dans la colonne).
          const ki = out.findIndex((c) => c.name === key.name);
          out[ki] = { name: key.name, el: join(key.elL, key.elR) };
        }
        for (const c of R.shape.cols) {
          if (c.name === key.name) continue; // USING : la clé droite n'est pas dupliquée
          if (out.some((x) => x.name === c.name)) return this.err('ErrField', args[1], `join : colonne « ${c.name} » des DEUX côtés — renommer d'abord ([RecordLit] étiquettes distinctes, §3.6)`);
          out.push(c);
        }
        return again(out, cap);
      }
      case 'cross': {
        // §3.6(c) : produit cartésien — join sans clé, cap Ng×Ncap_right (≤ N_max sinon ErrTotal)
        if (args.length !== 2 || args[1].label !== null) return this.err('ErrArg', e, 'cross attend (gauche, droite) — le plein produit, cap Ng×Nr (§3.6c)');
        const R = this.tableArg('cross', args[1], env);
        if (!R) return synth(TOP, { poison: true });
        const cap = N * R.shape.n;
        if (cap > this.nMax) return this.err('ErrTotal', e, `cross : cap dérivé Ng×Nr = ${cap} > N_max (${this.nMax}) — uncompilable (T1, §3.0)`);
        const out = [...shape.cols];
        for (const c of R.shape.cols) {
          if (out.some((x) => x.name === c.name)) return this.err('ErrField', args[1], `cross : colonne « ${c.name} » des DEUX côtés — renommer d'abord ([RecordLit], §3.6)`);
          out.push(c);
        }
        return again(out, cap);
      }
      // ── §3.7 set-ops + melt/cast — bornés, caps dérivés ──
      case 'concat': case 'union': {
        // §3.7 : empiler (cap Na+Nb ≤ N_max) — kind par colonne homonyme = ⊔ (élargissement
        // de tags par-composante ; dims ≠ → quantity = [WarnBranchDim] ; inter-sorte → ⊤ =
        // DUR ici, la forme Table exige des colonnes admissibles) ; union = concat + dedup
        // ligne-entière par masque (survivant = plus bas rang de l'empilement).
        if (args.length !== 2 || args[1].label !== null) return this.err('ErrArg', e, `${name} attend (a, b) — deux tables au MÊME ensemble de colonnes (§3.7)`);
        const B = this.tableArg(name, args[1], env);
        if (!B) return synth(TOP, { poison: true });
        const cap = N + B.shape.n;
        if (cap > this.nMax) return this.err('ErrTotal', e, `${name} : cap dérivé Na+Nb = ${cap} > N_max (${this.nMax}) — uncompilable (T1)`);
        if (shape.cols.length !== B.shape.cols.length || !shape.cols.every((c) => B.shape.cols.some((x) => x.name === c.name))) {
          return this.err('ErrArg', args[1], `${name} : mêmes ensembles de colonnes exigés — { ${shape.cols.map((x) => x.name).join(', ')} } vs { ${B.shape.cols.map((x) => x.name).join(', ')} } (Ra⊔Rb, §3.7)`);
        }
        const out: Array<{ name: string; el: Kind }> = [];
        for (const c of shape.cols) {
          const cb = B.shape.cols.find((x) => x.name === c.name) as { name: string; el: Kind };
          const j = join(c.el, cb.el);
          if (j.k === 'top' || !colElAdmissible(j)) {
            return this.err('ErrArg', args[1], `${name} : colonne « ${c.name} » — join inter-sorte ${showKind(c.el)} ⊔ ${showKind(cb.el)} = ⊤ (la forme Table exige des colonnes scalaires, §3.7)`);
          }
          if (j.k === 'quantity' && c.el.k !== 'quantity' && cb.el.k !== 'quantity') {
            this.warn('WarnBranchDim', args[1], `${name} : colonne « ${c.name} » — dimensions ≠ (${showKind(c.el)} ⊔ ${showKind(cb.el)} → quantity), plottable mais suspecte (§3.7)`);
          }
          // R117-Z2 : frère R113b — l'empilement (concat) qui efface pt⊔delta / D⊔D′ à base
          // commune concrète dissout le tag de la colonne (le warn ne gate rien) ; frank-reject.
          // union/intersect/except gatent DÉJÀ plus loin par cmpEq (R109) — ici même verdict plus tôt.
          const erC = this.erasedTaggedLeafOf(c.el, cb.el, j);
          if (erC !== null) {
            return this.err('ErrDim', args[1], `${name} : colonne « ${c.name} » — l'empilement efface la dimension (point⊔delta / D⊔D′) en perdant l'actif commun — uniformiser la dimension des deux tables`);
          }
          out.push({ name: c.name, el: j });
        }
        if (name === 'union') {
          // union dédup les LIGNES entières (une DÉCISION d'égalité, comme intersect/except) : il faut
          // gater l'actif cross-opérande — sinon un BTC-USD et un BTC-EUR à f64 égal seraient dédupés
          // en SILENCE (perte de ligne inter-devises). `concat` = UNION ALL (empile sans dédup) reste
          // le widening ratifié. Miroir de intersect/except :4162 (cmpEq des 2 colonnes ORIGINALES,
          // pas le self-check de la colonne JOINTE qui ne voyait que la bonne-formation).
          for (const c of shape.cols) {
            const cb = B.shape.cols.find((x) => x.name === c.name) as { name: string; el: Kind };
            // [Finding 2] cmpEqSelectGates : la dédup de ligne SÉLECTIONNE (garde/retire des lignes), elle ne
            // COMBINE pas de colonnes (distinct du join) — le CONCRET-concret BTC-USD/BTC-EUR gate toujours,
            // mais une colonne ⊤base hétérogène (ratifiée R100 via concat cross-actif) reste dédupable.
            if (cmpEqSelectGates(c.el, cb.el)) {
              if (this.isAssetMismatch(c.el, cb.el)) return this.err('ErrDim', args[1], `union : colonne « ${c.name} » — ${showKind(c.el)} vs ${showKind(cb.el)} : dimension égale mais ACTIFS/DEVISES distincts — le dedup compare la LIGNE entière (empiler sans dédup = concat, ou convertir la devise via × fx)`);
              return this.err('ErrDim', args[1], `union : colonne « ${c.name} » (${showKind(c.el)} vs ${showKind(cb.el)}) sans égalité décidable ([CmpEq]) — le dedup compare la LIGNE entière (§3.7)`);
            }
          }
        }
        return again(out, cap);
      }
      case 'intersect': case 'except': {
        // §3.7 : masquer a par la présence/absence de sa LIGNE ENTIÈRE dans b — cap Na (T2) ;
        // gate [CmpEq] par CHAMP (même (B,Q) ou top par-composante — jamais un vide silencieux)
        if (args.length !== 2 || args[1].label !== null) return this.err('ErrArg', e, `${name} attend (a, b) — comparaison de LIGNE entière (§3.7)`);
        const B = this.tableArg(name, args[1], env);
        if (!B) return synth(TOP, { poison: true });
        if (shape.cols.length !== B.shape.cols.length || !shape.cols.every((c) => B.shape.cols.some((x) => x.name === c.name))) {
          return this.err('ErrArg', args[1], `${name} : mêmes ensembles de colonnes exigés — { ${shape.cols.map((x) => x.name).join(', ')} } vs { ${B.shape.cols.map((x) => x.name).join(', ')} } (§3.7)`);
        }
        for (const c of shape.cols) {
          const cb = B.shape.cols.find((x) => x.name === c.name) as { name: string; el: Kind };
          // [Finding 2] cmpEqSelectGates : masquer par présence de ligne SÉLECTIONNE, ne COMBINE pas — le
          // CONCRET-concret gate, une colonne ⊤base hétérogène (R100) reste comparable (jumeau des ops Set).
          if (cmpEqSelectGates(c.el, cb.el)) {
            return this.err('ErrDim', args[1], `${name} : colonne « ${c.name} » — ${showKind(c.el)} vs ${showKind(cb.el)} sans égalité décidable ([CmpEq] par champ, §3.7)`);
          }
        }
        return again(shape.cols, N);
      }
      case 'unpivot': {
        // §3.7 melt : K colonnes empilées — cap N×K ; value = ⊔κᵢ (le geste concat) ;
        // v1 : la colonne label est un INDEX num (ordre de déclaration) — le string
        // par-barre n'a pas de dataflow (même enveloppe que toTable, décision §2)
        if (args.length !== 4 || args[1].label !== null || args[2].label !== null || args[3].label !== null) {
          return this.err('ErrArg', e, 'unpivot attend (table, [c1, …], nameCol, valueCol) — melt des K colonnes (§3.7)');
        }
        const lst = args[1].value;
        if (lst.kind !== 'List' || lst.items.length === 0 || lst.items.some((it) => it.kind !== 'Ident')) {
          return this.err('ErrArg', args[1], 'unpivot : [c1, …] = une LISTE de noms de colonnes nus ([Proj] statique)');
        }
        const melted: Array<{ name: string; el: Kind }> = [];
        for (const it of lst.items) {
          const nm = (it as Extract<Expr, { kind: 'Ident' }>).name;
          const c = shape.cols.find((x) => x.name === nm);
          if (!c) return this.err('ErrField', args[1], `unpivot : champ « ${nm} » absent du schéma { ${shape.cols.map((x) => x.name).join(', ')} }`);
          if (melted.some((x) => x.name === nm)) return this.err('ErrArg', args[1], `unpivot : colonne « ${nm} » listée deux fois`);
          melted.push(c);
        }
        if (args[2].value.kind !== 'Ident' || args[3].value.kind !== 'Ident') {
          return this.err('ErrArg', e, 'unpivot : nameCol/valueCol = des IDENTs nus (étiquettes FRAÎCHES, rôle (b) §3.1)');
        }
        const nameCol = args[2].value.name;
        const valueCol = args[3].value.name;
        const ids = shape.cols.filter((c) => !melted.some((m) => m.name === c.name));
        for (const fresh of [nameCol, valueCol]) {
          if (fresh === TABLE_LIVE || fresh === TABLE_COUNT) return this.err('ErrArg', e, `unpivot : « ${fresh} » est réservé par la forme Table (live/count)`);
          if (ids.some((c) => c.name === fresh)) return this.err('ErrArg', e, `unpivot : « ${fresh} » existe déjà parmi les colonnes id — étiquette FRAÎCHE exigée`);
        }
        if (nameCol === valueCol) return this.err('ErrArg', e, 'unpivot : nameCol et valueCol doivent différer');
        let vEl: Kind = melted[0].el;
        for (const m of melted.slice(1)) {
          const j = join(vEl, m.el);
          if (j.k === 'top' || !colElAdmissible(j)) {
            return this.err('ErrArg', args[1], `unpivot : value — join inter-sorte ${showKind(vEl)} ⊔ ${showKind(m.el)} = ⊤ (§3.7)`);
          }
          if (j.k === 'quantity' && vEl.k !== 'quantity' && m.el.k !== 'quantity') {
            this.warn('WarnBranchDim', args[1], `unpivot : value — dimensions ≠ (→ quantity), plottable mais suspecte (§3.7)`);
          }
          // R117-Z2 : frère R113b — le melt qui efface pt⊔delta / D⊔D′ à base commune dans la
          // colonne value dissoudrait le tag ; frank-reject (⊤base = widen intact).
          const erU = this.erasedTaggedLeafOf(vEl, m.el, j);
          if (erU !== null) {
            return this.err('ErrDim', args[1], `unpivot : value — le melt efface la dimension (point⊔delta / D⊔D′) en perdant l'actif commun — uniformiser la dimension des colonnes fondues`);
          }
          vEl = j;
        }
        const cap = N * melted.length;
        if (cap > this.nMax) return this.err('ErrTotal', e, `unpivot : cap dérivé N×K = ${cap} > N_max (${this.nMax}) — uncompilable (T1)`);
        return again([...ids, { name: nameCol, el: NUM }, { name: valueCol, el: vEl }], cap);
      }
      case 'pivot': {
        // §3.7 cast : regroupement par les colonnes ID (la réalisation groupBy §3.5, pin
        // canonique de débordement HÉRITÉ) × C colonnes DÉCLARÉES {nom: litMatch, …}
        // (match RUNTIME sur la valeur de keyCol — jamais un narrow de tag) ; cellule =
        // réducteur mono-valeur ; agg d'ORDRE ⇒ maxPerGroup obligatoire (empreinte R×C×M).
        const usage = 'pivot attend (table, key: colonne, value: colonne, columns: {nom: lit, …}, agg: réducteur, maxRows: R:lit[, maxPerGroup: M:lit])';
        const rest = args.slice(1);
        for (const a of rest) { if (a.label === null || !['key', 'value', 'columns', 'agg', 'maxRows', 'maxPerGroup'].includes(a.label)) return this.err('ErrArg', a, `pivot : argument « ${a.label ?? '(positionnel)'} » inattendu — ${usage}`); }
        const keyA = rest.find((a) => a.label === 'key');
        const valA = rest.find((a) => a.label === 'value');
        const colsA = rest.find((a) => a.label === 'columns');
        const aggA = rest.find((a) => a.label === 'agg');
        const rA = rest.find((a) => a.label === 'maxRows');
        if (!keyA || !valA || !colsA || !aggA || !rA) return this.err('ErrArg', e, `pivot : key/value/columns/agg/maxRows requis — ${usage}`);
        const keyC = this.colArg('pivot', { ...keyA, label: null }, shape);
        if (!keyC) return synth(TOP, { poison: true });
        if (!(isScalar(keyC.el) && !decOperand(keyC.el) && cmpEq(keyC.el, LIT).k !== 'top')) {
          return this.err('ErrArg', keyA, `pivot : keyCol « ${keyC.name} » (${showKind(keyC.el)}) — v1 : clé de colonne matchable par LITTÉRAL (scalaires/dir/signal ; color hors enveloppe)`);
        }
        const valC = this.colArg('pivot', { ...valA, label: null }, shape);
        if (!valC) return synth(TOP, { poison: true });
        if (colsA.value.kind !== 'Record' || colsA.value.fields.length === 0) {
          return this.err('ErrArg', colsA, 'pivot : columns = un record LITTÉRAL {nom: litMatch, …} — colonnes DÉCLARÉES (le cas runtime est hors-v1, §3.7)');
        }
        if (colsA.value.fields.length > MAX_PIVOT_COLS) {
          return this.err('ErrTotal', colsA, `pivot : C = ${colsA.value.fields.length} colonnes > maxCols (${MAX_PIVOT_COLS}, constante de design §2) — [ErrTotal]`);
        }
        const declared: string[] = [];
        for (const cf of colsA.value.fields) {
          const cv = this.synthArgFw(name, cf.value, cf, env);
          if (cv.poison) return synth(TOP, { poison: true });
          if (cv.kind.k !== 'lit' || cv.cv === undefined) return this.err('ErrTotal', cf, `pivot : la valeur-match de « ${cf.name} » = littéral const-foldé (match RUNTIME déclaré, §3.7)`);
          if (cf.name === TABLE_LIVE || cf.name === TABLE_COUNT) return this.err('ErrArg', cf, `pivot : « ${cf.name} » est réservé par la forme Table`);
          if (declared.includes(cf.name)) return this.err('ErrArg', cf, `pivot : colonne « ${cf.name} » déclarée deux fois`);
          declared.push(cf.name);
        }
        const R = this.intArg('pivot', rA, env, 1);
        if (R === null) return synth(TOP, { poison: true });
        // agg : Ident (sum) ou Call (quantile(0.25)) de l'ensemble mono-valeur — helper
        // partagé §3.7/§3.8 (monoAggSpec, extraction S7)
        const mono = this.monoAggSpec('pivot', aggA, env, PIVOT_REDUCERS);
        if (!mono) return synth(TOP, { poison: true });
        const redName = mono.red;
        const isOrder = redName === 'median' || redName === 'quantile';
        const mA = rest.find((a) => a.label === 'maxPerGroup');
        if (isOrder && !mA) return this.err('ErrState', e, 'pivot : un agrégat d\'ORDRE exige maxPerGroup: M:lit (hérité §3.5 — empreinte R×C×M, Q5)');
        if (!isOrder && mA) return this.err('ErrArg', mA, `pivot : maxPerGroup n'a de sens que pour median/quantile`);
        if (mA && this.intArg('pivot', mA, env, 1) === null) return synth(TOP, { poison: true });
        // kind de cellule : le réducteur sur la colonne value (mêmes règles §3.5 — helper
        // partagé monoReducerKind, extraction S7)
        const cellEl = this.monoReducerKind('pivot', redName, valC.el, N, valA);
        if (cellEl === null) return synth(TOP, { poison: true });
        if (cellEl.k === 'bot' || !colElAdmissible(cellEl)) {
          return this.err('ErrArg', aggA, `pivot : cellule (${showKind(cellEl)}) n'est pas une colonne v1`);
        }
        // rowKey = les colonnes ID restantes (composite groupBy §3.5 — chaque composante admissible)
        const ids = shape.cols.filter((c) => c.name !== keyC.name && c.name !== valC.name);
        for (const c of ids) {
          const adm = groupKeyComps(c.el);
          if ('reason' in adm) return this.err('ErrArg', e, `pivot : colonne id « ${c.name} » — ${adm.reason}`);
        }
        const out: Array<{ name: string; el: Kind }> = [...ids];
        for (const nm of declared) {
          if (out.some((x) => x.name === nm)) return this.err('ErrArg', colsA, `pivot : colonne déclarée « ${nm} » entre en collision avec une colonne id`);
          out.push({ name: nm, el: cellEl });
        }
        return again(out, R);
      }
      // ── §3.8 fenêtres sur table + §2.5b pont Series (S7) ──
      case 'rolling': case 'expanding': {
        // §3.8 : agrégat ROULANT (fenêtre n, rangée par rangée) / CUMULATIF (0..i) sur UNE
        // colonne — sortie Col<κ'>[N] ; membres = lignes VIVANTES de la fenêtre (T3) ; un
        // expanding d'ORDRE (median/quantile) retiendrait TOUT ⇒ [ErrState].
        const isRoll = name === 'rolling';
        const want = isRoll ? 'rolling attend (table, colonne, n:lit, agg)' : 'expanding attend (table, colonne, agg)';
        if (args.length !== (isRoll ? 4 : 3) || args.slice(1).some((a) => a.label !== null)) return this.err('ErrArg', e, `${want} (§3.8)`);
        const c = this.colArg(name, args[1], shape);
        if (!c) return synth(TOP, { poison: true });
        let n = N;
        if (isRoll) {
          const nv = this.intArg('rolling', args[2], env, 1);
          if (nv === null) return synth(TOP, { poison: true });
          n = nv;
        }
        const aggA = args[isRoll ? 3 : 2];
        const mono = this.monoAggSpec(name, aggA, env, PIVOT_REDUCERS);
        if (!mono) return synth(TOP, { poison: true });
        if (!isRoll && !EXPANDING_REDUCERS.has(mono.red)) {
          return this.err('ErrState', aggA, `expanding : un agrégat d'ORDRE (${mono.red}) retiendrait TOUTES les valeurs — accumulateur non borné (§3.8) ; utiliser rolling(n)`);
        }
        const el = this.monoReducerKind(name, mono.red, c.el, isRoll ? Math.min(n, N) : N, aggA);
        if (el === null) return synth(TOP, { poison: true });
        return synth(vec(el, N), { maybeNa: true });
      }
      case 'groupedRolling': {
        // §3.8 : rolling RÉINITIALISÉ par groupe — fenêtre = les n derniers MEMBRES du
        // groupe de la ligne (rang ≤), sortie length-préservante en ordre de ligne ;
        // admission de clé = le duo §3.5 (groupKeyComps).
        if (args.length !== 5 || args.slice(1).some((a) => a.label !== null)) {
          return this.err('ErrArg', e, 'groupedRolling attend (table, colonne, (r) -> clé, n:lit, agg) (§3.8)');
        }
        const c = this.colArg('groupedRolling', args[1], shape);
        if (!c) return synth(TOP, { poison: true });
        const rowS = synth(rowKindOf(shape), { maybeNa: true });
        const key = this.lambdaArgFw(name, args[2], { arity: 1, binds: [{ arg: 0 }] }, [rowS], env);
        if (key.poison) return synth(TOP, { poison: true });
        const adm = groupKeyComps(key.kind);
        if ('reason' in adm) return this.err('ErrArg', args[2], `groupedRolling : ${adm.reason}`);
        const n = this.intArg('groupedRolling', args[3], env, 1);
        if (n === null) return synth(TOP, { poison: true });
        const mono = this.monoAggSpec('groupedRolling', args[4], env, PIVOT_REDUCERS);
        if (!mono) return synth(TOP, { poison: true });
        const el = this.monoReducerKind('groupedRolling', mono.red, c.el, Math.min(n, N), args[4]);
        if (el === null) return synth(TOP, { poison: true });
        return synth(vec(el, N), { maybeNa: true });
      }
      case 'toSeries': {
        // §2.5b : ré-indexation intra-ANALYSE d'une Table PORTEUSE d'une colonne `time` sur
        // l'axe-barre (pick floor-contenant, I2 — aucune ligne future) — sortie = RECORD de
        // flux scalaires (les champs de la Series) ; la clock cible = l'@ AVAL (v1, I5).
        if (args.length !== 1) return this.err('ErrArg', e, 'toSeries attend (table) — la clock cible s\'applique en AVAL (@ clk, §2.5b v1)');
        const tc = shape.cols.find((x) => x.name === 'time');
        // T¹ ne suffit PAS : le pick compare la colonne au `now` MACHINE-instant — une
        // duration (pt=false) ou une period[calendar] passe la forme T¹ mais n'est PAS
        // ordre-comparable à now (cmpOrd = ⊤ ; le canal « time[machine] ne joint pas
        // period[calendar] » des jointures §3.6a) — revue S7 r2 m1.
        if (!tc || !(tc.el.k === 'dim' && tc.el.dim.T === 1 && tc.el.dim.P === 0 && tc.el.dim.V === 0 && tc.el.dim.I === 0 && tc.el.dim.rad === 0)
          || cmpOrd(tc.el, TIME).k === 'top') {
          return this.err('ErrArg', e, `toSeries : la table doit PORTER une colonne « time » d'INSTANTS machine (comparable au temps de la barre — ni duration, ni period[calendar]) — reçu { ${shape.cols.map((x) => `${x.name}${x.name === 'time' ? `: ${showKind(x.el)}` : ''}`).join(', ')} } (§2.5b)`);
        }
        return synth(record(shape.cols.map((x) => ({ name: x.name, kind: x.el }))), { maybeNa: true });
      }
      case 'groupBy': {
        // §3.5 : groupBy ne produit PAS de valeur première-classe — la paire se consomme
        // enchaînée (aggVerb pattern-matche l'appel groupBy à l'AST et ne passe jamais ici).
        return this.err('ErrArg', e, 'groupBy s\'emploie ENCHAÎNÉ : t.groupBy((r) -> clé, maxGroups: G).agg((g) -> { sortie: réducteur, … }) — le groupé n\'est pas une valeur première-classe (§3.5)');
      }
      default:
        return this.err('ErrArg', e, `verbe-table inconnu « ${name} »`);
    }
  }

  /** L'appel groupBy sous le récepteur d'agg (§3.5) — pattern AST t.groupBy(…) (UFCS) ou
   * groupBy(t, …) (direct), en respectant la précédence des defs (un def utilisateur
   * homonyme garde la main — classe hijack revue S3 r1) : si `groupBy` est un def, ce
   * N'EST PAS le verbe. Rend {table, key, maxG}, ou null (pas un appel groupBy-verbe). */
  private groupByParts(a: Arg): { table: Expr; key: Arg | null; maxG: Arg | null } | null {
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

  /** §3.5 — la paire groupBy(keyFn, maxGroups: G).agg((g) -> { … }) réalisée comme UN verbe
   * fusionné à l'AST. Sortie : Table<{key/splat…, sorties…}, G> — ordre canonique des groupes
   * = l'ordre total épinglé sur la VALEUR de clé (table-order.ts) ; au débordement (> G clés
   * distinctes) les G plus PETITES clés survivent (T4 Truncate canonique — l'abaissement β
   * le donne par construction). Le corps de la lambda est un record littéral dont chaque
   * champ est UN réducteur de l'ensemble CLOS (AGG_REDUCERS) — jamais une expression libre. */
  private aggVerb(args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    const usage = 't.groupBy((r) -> clé, maxGroups: G).agg((g) -> { sortie: réducteur, … })';
    const gb = this.groupByParts(args[0]);
    if (!gb) {
      // récepteur non-groupBy : on le synthétise pour l'hygiène (ses propres erreurs
      // d'abord), puis le diagnostic d'enchaînement
      const r = this.synthArgFw('agg', args[0].value, args[0], env);
      if (r.poison) return r;
      return this.err('ErrArg', args[0], `agg s'applique au résultat DIRECT de groupBy — ${usage} (§3.5)`);
    }
    if (args.length !== 2) return this.err('ErrArg', e, `agg attend UNE lambda (g) -> record — ${usage}`);
    const recv = this.synthArgFw('groupBy', gb.table, gb.table, env);
    if (recv.poison) return recv;
    const shape = tableShapeOf(recv.kind);
    if (!shape) return this.err('ErrArg', e, `groupBy attend une Table (record de colonnes vec<κ>[N] + live/count, §2.1) — reçu ${showKind(recv.kind)}`);
    if (gb.key === null || gb.maxG === null) return this.err('ErrArg', args[0], `groupBy attend ((r) -> clé, maxGroups: G:lit) — ${usage}`);
    const N = shape.n;
    // maxGroups : 2e argument de groupBy, étiqueté `maxGroups:` (surface §3.5) ou positionnel
    if (gb.maxG.label !== null && gb.maxG.label !== 'maxGroups') {
      return this.err('ErrArg', gb.maxG, `groupBy : étiquette « ${gb.maxG.label}: » inconnue — la borne se déclare maxGroups: G:lit (§3.5)`);
    }
    const G = this.intArg('groupBy', gb.maxG, env, 1);
    if (G === null) return synth(TOP, { poison: true });
    // clé : lambda (Row) -> K — admission = le duo [CmpEq] + ordre canonique (table-order.ts)
    const rowS = synth(rowKindOf(shape), { maybeNa: true });
    const key = this.lambdaArgFw('groupBy', gb.key, { arity: 1, binds: [{ arg: 0 }] }, [rowS], env);
    if (key.poison) return synth(TOP, { poison: true });
    const adm = groupKeyComps(key.kind);
    if ('reason' in adm) return this.err('ErrArg', gb.key, `groupBy : ${adm.reason}`);
    const keyCols = adm.comps.map((c) => ({ name: c.name ?? 'key', el: c.el }));
    {
      const seen = new Set<string>();
      for (const c of keyCols) {
        if (seen.has(c.name)) return this.err('ErrArg', gb.key, `groupBy : composante de clé « ${c.name} » dupliquée (étiquettes distinctes, [RecordLit])`);
        seen.add(c.name);
      }
    }
    // corps d'agg : record littéral de réducteurs (ensemble CLOS — composer en aval par derive)
    const fields = this.aggBody('agg', args[1], shape, N, env, 'maxPerGroup', keyCols.map((c) => c.name));
    if (!fields) return synth(TOP, { poison: true });
    return synth(mkTableKind([...keyCols, ...fields], G), { maybeNa: true });
  }

  /** Le corps de réducteurs (g) -> { sortie: réducteur, … } — partagé agg §3.5 / windowJoin
   * §3.6b : lambda mono-paramètre, corps record LITTÉRAL, chaque champ UN réducteur de
   * l'ensemble clos ; `orderBound` = d'où vient la borne des agrégats d'ORDRE ('maxPerGroup'
   * = étiquette obligatoire Q5 ; 'window' = maxInWindow contextuel, étiquette interdite).
   * Rend les colonnes de sortie, ou null (diagnostic émis). */
  private aggBody(verb: string, a: Arg, shape: TableShape, N: number, env: Env, orderBound: 'maxPerGroup' | 'window', reserved: string[] = []): Array<{ name: string; el: Kind }> | null {
    const lamV = deparen(a.value); // R7 F-4 : la lambda sur-place PARENTHÉSÉE est admise (la parenthèse est transparente partout ailleurs — fnShapeCapable dépare)
    // le paramètre : `g -> …` (Ident nu) ou `(g) -> …` (Paren mono) — miroir de lambdaOf
    let gName: string | null = null;
    if (lamV.kind === 'Arrow') {
      if (lamV.lhs.kind === 'Ident') gName = lamV.lhs.name;
      else if (lamV.lhs.kind === 'Paren' && lamV.lhs.items.length === 1 && lamV.lhs.items[0].rangeTo === null && lamV.lhs.items[0].value.kind === 'Ident') gName = lamV.lhs.items[0].value.name; // R7 F-3 : un item-RANGE n'est pas un paramètre (miroir R2 F-6)
    }
    if (lamV.kind !== 'Arrow' || gName === null) {
      // R5 F-5 / R6 F-3 : TROIS causes, TROIS messages exacts — (b) une lambda écrite sur
      // place à la mauvaise ARITÉ garde le message historique ; (c) une liaison/réf de
      // fonction (forme fn-capable) est renvoyée à c.3 ; (a) tout le reste n'est pas une lambda.
      if (lamV.kind === 'Arrow') {
        this.err('ErrArg', a, `${verb} attend une lambda MONO-PARAMÈTRE (g) -> { sortie: réducteur, … } (§3.5)`);
      } else if (fnShapeCapable(lamV)) {
        this.err('ErrArg', a, `${verb} attend sa lambda ÉCRITE SUR PLACE — (g) -> { sortie: réducteur, … } (§3.5 : la FORME structure les sorties, lue à l'AST ; une liaison/réf de fonction n'y est pas encore admise — fns c.3)`);
      } else {
        this.err('ErrArg', a, `${verb} attend une lambda (g) -> { sortie: réducteur, … } (§3.5)`);
      }
      return null;
    }
    const body = lamV.rhs;
    if (body.kind !== 'Record') {
      this.err('ErrArg', a, `le corps de ${verb} est un record LITTÉRAL { sortie: réducteur, … } (§3.5 — chaque champ est un agrégat scalaire)`);
      return null;
    }
    const fields: Array<{ name: string; el: Kind }> = [];
    for (const f of body.fields) {
      if (f.name === TABLE_LIVE || f.name === TABLE_COUNT) {
        this.err('ErrArg', f, `${verb} : « ${f.name} » est réservé par la forme Table (live/count, §2.1)`);
        return null;
      }
      if (reserved.includes(f.name) || fields.some((c) => c.name === f.name)) {
        this.err('ErrArg', f, `${verb} : étiquette « ${f.name} » dupliquée (clé comprise — étiquettes distinctes, [RecordLit])`);
        return null;
      }
      const el = this.aggReducer(f, gName, shape, N, env, orderBound);
      if (el === null) return null;
      if (el.k === 'bot' || !colElAdmissible(el)) {
        this.err('ErrArg', f, `${verb} : la sortie « ${f.name} » (${showKind(el)}) n'est pas une colonne v1 (scalaire concret, jamais decimal — A11)`);
        return null;
      }
      fields.push({ name: f.name, el });
    }
    if (fields.length === 0) {
      this.err('ErrArg', a, `${verb} : au moins UN réducteur de sortie (§3.5)`);
      return null;
    }
    return fields;
  }

  /** La table DROITE d'un verbe binaire (§3.6/3.7) — synth + forme, ou null. */
  private tableArg(verb: string, a: Arg, env: Env): { shape: TableShape; kind: Kind } | null {
    const s = this.synthExpr(a.value, env);
    if (s.poison) return null;
    { const g = this.liveGate(verb, s, a); if (g !== null) return null; } // #8 PURGE : la table DROITE peut arriver live(t2) — même ceinture que le récepteur
    const sh = tableShapeOf(s.kind);
    if (!sh) { this.err('ErrArg', a, `${verb} : la table DROITE est un record de colonnes vec<κ>[N] + live/count (§2.1) — reçu ${showKind(s.kind)}`); return null; }
    return { shape: sh, kind: s.kind };
  }

  /** Clé de jointure (§3.6 — grounding par RÔLE) : UN ident nu, projeté contre le schéma de
   * CHAQUE côté ; gate selon le verbe — 'time' (asofJoin/windowJoin : famille T¹ machine,
   * même kind des deux côtés, [ErrRepr] sinon), 'ord' (floorJoin : [CmpOrd] paire, la
   * clause-tag A9 tombe gratuitement), 'eq' (equi-join : [CmpEq] paire + même (B,Q)). */
  private joinKeyArg(verb: string, a: Arg | undefined, L: TableShape, R: TableShape, gate: 'time' | 'ord' | 'eq', at: { from: number; to: number }): { name: string; elL: Kind; elR: Kind } | null {
    if (!a) { this.err('ErrArg', at, `${verb} : key: manquant — la colonne-clé, projetée contre le schéma de CHAQUE côté (§3.6)`); return null; }
    if (a.value.kind !== 'Ident') { this.err('ErrArg', a, `${verb} : key = un nom de COLONNE nu (sélecteur [Proj] statique, §3.1) — pas une expression`); return null; }
    const nm = a.value.name;
    const cL = L.cols.find((c) => c.name === nm);
    const cR = R.cols.find((c) => c.name === nm);
    if (!cL || !cR) {
      this.err('ErrField', a, `${verb} : clé « ${nm} » absente du schéma ${!cL ? 'GAUCHE' : 'DROIT'} { ${(!cL ? L : R).cols.map((x) => x.name).join(', ')} }`);
      return null;
    }
    if (gate === 'time') {
      const isTime = (k: Kind): boolean => k.k === 'dim' && k.dim.T === 1 && k.dim.P === 0 && k.dim.V === 0 && k.dim.I === 0 && k.dim.rad === 0;
      if (!isTime(cL.el) || !isTime(cR.el) || !kindEq(cL.el, cR.el)) {
        this.err('ErrRepr', a, `${verb} : clé TEMPS exigée des deux côtés, même kind (time[machine] ne joint pas period[calendar]) — reçu ${showKind(cL.el)} / ${showKind(cR.el)} (§3.6a)`);
        return null;
      }
    } else if (gate === 'ord') {
      if (cmpOrd(cL.el, cR.el).k === 'top') {
        this.err('ErrDim', a, `${verb} : clé ORDONNÉE ([CmpOrd]) comparable des deux côtés exigée — reçu ${showKind(cL.el)} / ${showKind(cR.el)} (§3.6a)`);
        return null;
      }
    } else if (cmpEq(cL.el, cR.el).k === 'top') {
      this.err('ErrDim', a, `${verb} : clé à égalité décidable ([CmpEq], même (B,Q)) exigée — reçu ${showKind(cL.el)} / ${showKind(cR.el)} (§3.6c)`);
      return null;
    }
    return { name: nm, elL: cL.el, elR: cR.el };
  }

  /** take: du §3.6a — UN ident nu ou une LISTE d'idents nus, projetés contre le schéma DROIT. */
  private takeCols(verb: string, a: Arg, R: TableShape): Array<{ name: string; el: Kind }> | null {
    const names: string[] = [];
    if (a.value.kind === 'Ident') names.push(a.value.name);
    else if (a.value.kind === 'List') {
      for (const it of a.value.items) {
        if (it.kind !== 'Ident') { this.err('ErrArg', a, `${verb} : take = noms de COLONNE nus ([Proj] statique) — take: col ou take: [c1, c2, …]`); return null; }
        names.push(it.name);
      }
    } else { this.err('ErrArg', a, `${verb} : take = noms de COLONNE nus — take: col ou take: [c1, c2, …]`); return null; }
    if (names.length === 0) { this.err('ErrArg', a, `${verb} : take = au moins une colonne droite`); return null; }
    const out: Array<{ name: string; el: Kind }> = [];
    for (const nm of names) {
      if (nm === TABLE_LIVE || nm === TABLE_COUNT) { this.err('ErrArg', a, `${verb} : « ${nm} » est la plomberie de la forme Table (live/count)`); return null; }
      const c = R.cols.find((x) => x.name === nm);
      if (!c) { this.err('ErrField', a, `${verb} : champ « ${nm} » absent du schéma DROIT { ${R.cols.map((x) => x.name).join(', ')} }`); return null; }
      if (out.some((x) => x.name === nm)) { this.err('ErrArg', a, `${verb} : colonne « ${nm} » listée deux fois`); return null; }
      out.push(c);
    }
    return out;
  }

  /** littéral numérique const-foldé FINI (les lo/hi de windowJoin — signés, fractionnaires
   * admis, sœurs des offsets :lit) — [ErrTotal] sinon. */
  private litNum(verb: string, a: Arg, env: Env): number | null {
    const v = this.synthExpr(a.value, env);
    if (v.poison) return null;
    { const g = this.liveGate(verb, v, a); if (g !== null) return null; } // #8 PURGE : live() PRÉSERVE cv — un lit live passerait la gate const (miroir delay-index §3c-3)
    if (v.kind.k !== 'lit' || v.cv === undefined || !Number.isFinite(v.cv)) {
      this.err('ErrTotal', a, `${verb} : littéral const-foldé FINI exigé (:lit) — reçu ${showKind(v.kind)}`);
      return null;
    }
    return v.cv;
  }

  /** UN champ-réducteur du corps d'agg (§3.5) : `g.count()` / `g.col.red(…)` — rend le kind
   * de sortie, ou null (diagnostic émis). L'ensemble et les kinds viennent du tableau §3.5
   * (« agrégats — kinds DÉRIVÉS du catalogue gelé ») : count→osc(0,N) [N = cap-ligne, jamais
   * G], sum/mean→α, lowest/highest/first/last→α, stdev→δ(α), variance→δ(α)² (mult §6),
   * median/quantile→α (maxPerGroup: M:lit OBLIGATOIRE — Q5 [ErrState]), correl→osc(-1,1),
   * covar→δ(α)·δ(β) (élargissement A9 par mulClass), foldAgg→join(seed, pas) (seed scalaire
   * BORNÉ sinon [ErrState]). */
  private aggReducer(f: FieldAssign, gName: string, shape: TableShape, N: number, env: Env, orderBound: 'maxPerGroup' | 'window' = 'maxPerGroup'): Kind | null {
    const bad = (msg: string): null => { this.err('ErrArg', f, `agg, sortie « ${f.name} » : ${msg}`); return null; };
    const v = f.value;
    if (v.kind !== 'Call' || v.callee.kind !== 'Member') {
      return bad(`un réducteur du groupe attendu — g.count() ou g.colonne.réducteur(…) (ensemble clos : ${[...AGG_REDUCERS].join('/')})`);
    }
    const red = v.callee.field;
    const recvE = v.callee.receiver;
    // g.count() — le compte des lignes VIVANTES du groupe (= sum du masque live, §3.5)
    if (recvE.kind === 'Ident' && recvE.name === gName) {
      if (red !== 'count') {
        if (AGG_REDUCERS.has(red)) return bad(`${red} réduit une COLONNE — g.colonne.${red}(…)`);
        return bad(`réducteur inconnu « ${red} » (ensemble clos : ${[...AGG_REDUCERS].join('/')})`);
      }
      if (v.args.length !== 0) return bad('g.count() ne prend pas d\'argument');
      return osc(0, N); // count:(signal,n)→osc(0,n) — n = cap-ligne N (tout N dans UN groupe)
    }
    // g.col.red(…)
    if (!(recvE.kind === 'Member' && recvE.receiver.kind === 'Ident' && recvE.receiver.name === gName)) {
      return bad(`le récepteur du réducteur est le paramètre de groupe « ${gName} » — g.count() ou g.colonne.réducteur(…)`);
    }
    if (!AGG_REDUCERS.has(red)) return bad(`réducteur inconnu « ${red} » (ensemble clos : ${[...AGG_REDUCERS].join('/')})`);
    if (red === 'count') return bad('count se lit sur le GROUPE — g.count() (le compte des lignes vivantes, §3.5)');
    const colName = recvE.field;
    const col = shape.cols.find((c) => c.name === colName);
    if (!col) { this.err('ErrField', f, `agg, sortie « ${f.name} » : champ « ${colName} » absent du schéma { ${shape.cols.map((x) => x.name).join(', ')} }`); return null; }
    const el = col.el;
    const arith = (): boolean => {
      if (el.k === 'signal' || el.k === 'dir' || el.k === 'color') {
        bad(`colonne « ${colName} » CATÉGORIELLE (${showKind(el)}) — agrégat arithmétique/d'ordre sur scalaires ordonnés (count/first/last pour les catégorielles)`);
        return false;
      }
      return true;
    };
    const noArgs = (): boolean => {
      if (v.args.length !== 0) { bad(`${red} ne prend pas d'argument — g.${colName}.${red}()`); return false; }
      return true;
    };
    switch (red) {
      case 'sum': { // [R128] Σλ≠1 : magnitude ⇒ l'annotation fx tombe (route agg — mean garde el, Σλ=1)
        if (!(arith() && noArgs())) return null;
        const pm = this.sumReducerPointGate(el); // A14-R26 : parité kernel (ErrDim)
        if (pm !== null) { this.err('ErrDim', f, `agg, sortie « ${f.name} » : ${pm}`); return null; }
        return dropFxPair(el);
      }
      case 'mean':
        return arith() && noArgs() ? el : null;
      case 'lowest': case 'highest':
        // l'ORDRE suffit ([CmpOrd] — signal admis, dir/color exclus A12) ; na PROPAGE (A8)
        if (cmpOrd(el, el).k === 'top') return bad(`colonne « ${colName} » (${showKind(el)}) sans ordre ([CmpOrd] — dir/color n'ont pas d'ordre, A12)`);
        return noArgs() ? el : null;
      case 'first': case 'last':
        return noArgs() ? el : null; // keep-first/keep-last — toute colonne (catégorielles comprises)
      case 'stdev':
        return arith() && noArgs() ? delta(el) : null;
      case 'variance': {
        if (!arith() || !noArgs()) return null;
        // variance ≡ covar(x, x) — MÊME geste de tags (régime élargissement §3.5 ; revue S5
        // r4 M1 : le chemin mulClass nu re-laundrait un ⊤⊤ hérité en primaire-implicite)
        const vk = this.dispersionProductKind(el, el);
        if (vk.k === 'top') return bad(`variance : δ(${showKind(el)})² indéfini (mult §6)`);
        return vk;
      }
      case 'median': case 'quantile': {
        if (!arith()) return null;
        // q (quantile seul) : littéral 0 ≤ q ≤ 1, 1er argument positionnel
        const positional = v.args.filter((a) => a.label === null);
        if (red === 'quantile') {
          if (positional.length !== 1) return bad('quantile attend (q:lit, maxPerGroup: M:lit) — q ∈ [0, 1] (R-7, §3.5)');
          const q = this.synthArgFw('agg', positional[0].value, positional[0], env);
          if (q.poison) return null;
          if (q.kind.k !== 'lit' || q.cv === undefined || !(q.cv >= 0 && q.cv <= 1)) {
            return bad(`quantile : q = littéral const-foldé dans [0, 1] — reçu ${showKind(q.kind)}`);
          }
        } else if (positional.length !== 0) {
          return bad('median attend (maxPerGroup: M:lit) seulement — la médiane EST quantile(0.5)');
        }
        // maxPerGroup : OBLIGATOIRE (Q5) — « un agrégat d'ordre exige une borne par-groupe » ;
        // en contexte windowJoin la borne EST maxInWindow (l'étiquette y est interdite, §3.6b)
        const mArg = v.args.find((a) => a.label === 'maxPerGroup');
        const extra = v.args.find((a) => a.label !== null && a.label !== 'maxPerGroup');
        if (extra) return bad(`étiquette « ${extra.label}: » inconnue — ${red}(${red === 'quantile' ? 'q, ' : ''}maxPerGroup: M:lit)`);
        if (orderBound === 'window') {
          if (mArg) return bad(`${red} : la borne vient de maxInWindow (windowJoin §3.6b) — pas de maxPerGroup ici`);
          return el;
        }
        if (!mArg) { this.err('ErrState', f, `agg, sortie « ${f.name} » : un agrégat d'ORDRE exige une borne par-groupe — ${red}(${red === 'quantile' ? 'q, ' : ''}maxPerGroup: M:lit) (§3.5, Q5)`); return null; }
        const M = this.intArg(red, mArg, env, 1);
        if (M === null) return null;
        return el;
      }
      case 'correl': case 'covar': {
        if (!arith()) return null;
        if (v.args.length !== 1) return bad(`${red} attend UNE seconde colonne — g.${colName}.${red}(g.autre)`);
        const bArg = v.args[0];
        if (!(bArg.label === null && bArg.value.kind === 'Member' && bArg.value.receiver.kind === 'Ident' && bArg.value.receiver.name === gName)) {
          return bad(`${red} : la seconde colonne se lit sur le groupe — g.${colName}.${red}(g.autre)`);
        }
        const b = shape.cols.find((c) => c.name === (bArg.value as Extract<Expr, { kind: 'Member' }>).field);
        if (!b) { this.err('ErrField', bArg, `agg, sortie « ${f.name} » : champ « ${(bArg.value as Extract<Expr, { kind: 'Member' }>).field} » absent du schéma { ${shape.cols.map((x) => x.name).join(', ')} }`); return null; }
        if (b.el.k === 'signal' || b.el.k === 'dir' || b.el.k === 'color') {
          return bad(`seconde colonne « ${b.name} » CATÉGORIELLE (${showKind(b.el)}) — ${red} réduit des scalaires ordonnés`);
        }
        if (red === 'correl') return osc(-1, 1); // pinné, sans tag (§3.5)
        const ck = this.dispersionProductKind(el, b.el);
        if (ck.k === 'top') return bad(`covar : δ(${showKind(el)})·δ(${showKind(b.el)}) indéfini (mult §6 / A9)`);
        return ck;
      }
      case 'foldAgg': {
        if (v.args.length !== 2) return bad('foldAgg attend (seed, (acc, x) -> pas) — réduction SÉQUENTIELLE left-fold sur le rang de ligne (§3.5)');
        const seed = this.synthArgFw('agg', v.args[0].value, v.args[0], env);
        if (seed.poison) return null;
        if (seed.kind.k !== 'bot' && !isScalar(seed.kind) && seed.kind.k !== 'color') {
          this.err('ErrState', v.args[0], `agg, sortie « ${f.name} » : seed BORNÉ scalaire exigé (v1) — un état record/vec par groupe est [ErrState] (§3.5)`);
          return null;
        }
        const redAgg = { arity: 1 as 1 | 2, fv: undefined as FnVal | undefined }; // rc3 F-1
        const { jb: j, body: step } = this.foldAccFixpoint(seed, null, (acc) => this.lambdaArgFw('agg', v.args[1], { arity: 2, binds: [{ arg: 0 }, { arg: 1 }] }, [acc, synth(el, { maybeNa: true })], env, redAgg), f, 'le seed et le pas du foldAgg');
        if (step.poison) return null;
        if (this.aggSeedError(redAgg.fv, seed, 'foldAgg', v.args[1] ?? f) !== null) return null; // rc3 F-1 ; c-4 F-5 : jamais en CASCADE d'un pas déjà en faute
        if (j.poison) return null;
        return j.kind;
      }
      default:
        return bad(`réducteur inconnu « ${red} »`);
    }
  }

  /** §3.5 « Tags des agrégats » — kind du produit de dispersions δ(a)·δ(b) au régime
   * ÉLARGISSEMENT A9 (covar ; variance = covar(x, x)) : composante IDENTIQUE préservée,
   * DIFFÉRENTE → ⊤ HÉRITÉ, JAMAIS [ErrDim] (le cas nommé du spec : covar(g.btcClose,
   * g.ethClose) → P²[⊤base,Q]). mulClass porte la gate STRICTE du ± (concret≠concret →
   * ⊤kind ; ⊤+concret RÉTRÉCIT par compMerge) — revue S5 r2 M1 : on JOINT donc les tags
   * d'abord (assetJoin, la SSOT du widening) et on multiplie les deux opérandes au tag
   * JOINT ; mono-actif (deux tags absents ⇒ joint absent) et pv passent par les MÊMES
   * chemins qu'avant. Joint PLEINEMENT ⊤ ({⊤base,⊤quote} — cross-devise, ou ⊤ hérité) :
   * tagDimResult efface un tag aux DEUX composantes nulles (« plus rien à porter » —
   * collapse PRÉ-EXISTANT partagé avec le ⊔ moteur, hors périmètre d'y toucher) — or un
   * dim[P²] NU est le point PRIMAIRE-IMPLICITE du treillis (fail-open face au primaire),
   * pas le top permissif épinglé §3.5/§5.3 : on RÉ-ATTACHE le top hérité (revues r3 m1 +
   * r4 M1 variance). Les joints PARTIELS ({⊤,Q}, {B,⊤}) survivent déjà ; P/V absents
   * (T²…) restent nus (règle maison). S9 : covMat/corrMat (diagonale = variances) DOIVENT
   * partager ce geste. */
  private dispersionProductKind(a: Kind, b: Kind): Kind {
    const da = delta(a);
    const db = delta(b);
    const joint = da.k === 'dim' && db.k === 'dim' ? assetJoin(da.asset, db.asset) : undefined;
    const ck = da.k === 'dim' && db.k === 'dim'
      ? this.mulKindStrict({ ...da, asset: joint }, { ...db, asset: joint })
      : this.mulKindStrict(da, db);
    if (ck.k === 'dim' && ck.asset === undefined && joint !== undefined
      && joint.base === null && joint.quote === null && (ck.dim.P !== 0 || ck.dim.V !== 0)) {
      return { ...ck, asset: { base: null, quote: null } };
    }
    return ck;
  }

  /** A14-R4 : le contrat PRIVÉ kinds↔route-λ — mulClass (`lit × point-non-K`, kinds :987) et
   * divClass (`point ÷ lit`, kinds :1093) DIFFÈRENT le point en rendant son kind TEL QUEL :
   * seule la route [Affine] Σλ de combineBinary sait le consommer (pending → durci). TOUT
   * autre consommateur doit le refuser FRANC : un kind-produit à bit POINT est TOUJOURS le
   * cas différé (aucun produit légal ne rend un point — K compose K·delta, delta ride, §4
   * « no point survives a product entry »). Fuites R4 : mat.scale/matMul/matVec/dotProd/
   * outer/solve/lstsq, fin.pctChange/blackScholes. Les wrappers ⇒ TOP (chaque site garde
   * son fabricant) ; les sites λ (combineBinary) restent sur mulClass/divClass BRUTS. */
  private strictProductKind(k: Kind): Kind {
    return k.k === 'num' && k.meas?.bit === 'point' ? TOP : k;
  }
  private mulKindStrict(a: Kind, b: Kind): Kind {
    return this.strictProductKind(mulClass({ kind: a }, { kind: b }));
  }
  private divKindStrict(a: Kind, b: Kind): Kind {
    return this.strictProductKind(divClass({ kind: a }, { kind: b }));
  }

  /** A14-R9 : les verbes mat dont la SORTIE dérive d'une ARITHMÉTIQUE d'éléments HORS
   * addClass/wrappers stricts — trace (somme diagonale), norm (carrés+racine), lu/chol/
   * qr/eigSym (factorisations = combinaisons de lignes) — rendaient m.el BRUT : un POINT
   * affine y survivait en tag MENTEUR (trace 2×2 °C : valueIn(F) = 41 vs la vraie trace
   * 73 — l'écart (n−1)·offset ; le point-fantôme est first-class en aval). Un POINT
   * n'entre jamais dans une somme/décomposition (§4 — le zéro arbitraire) ; delta/
   * linéaire COVARIANTS restent légaux (témoins pinnés). Rend le message ou null. */
  private matPointElGate(verb: string, el: Kind): string | null {
    if (measOfKind(el)?.bit !== 'point') return null;
    return `mat.${verb} : une somme/décomposition lit le zéro ARBITRAIRE d'un POINT affine (${showKind(el)}) — prendre le delta ou sortir via meas.valueIn d'abord (units §4)`;
  }

  /** A14-R27 : le POINT-FIXE du kind d'accumulateur (Model §3.2.9 C) — la claim « convergent
   * en une passe » du commentaire scan était FAUSSE pour le seed-LIT × POINT : lit+point→
   * point est légal UN pas (Σλ=1, l'adoption lit §1.5), mais l'acc DEVIENT point dès
   * l'itération 1 ⇒ le calcul réel est Σλ=n — la classe sum LAUNDERÉE par le lit (8
   * cellules des 3 populations : kernel scan/stateful · vec.fold/scan/loop · Deque/Map/
   * Set.fold · tree.scanDown(Batch) · foldAgg ; dommage 194-vs-258 °F, Δ=(n−1)·32).
   * SSOT : le point-fixe est un DÉTECTEUR de blanchiment, pas un changeur de sémantique.
   * Passe 0 = loi historique une-passe (byte-identique pour tout programme légal). Si le
   * join a ÉLARGI le kind en SILENCE (adoption lit→κ, passthrough quantity, carry) : une
   * SONDE re-type le pas à acc := jb, diags capturés-JETÉS (l'idiome tree.fold, doctrine
   * S2.5 pin i). Sonde LÉGALE ⇒ la passe 0 reste la loi (le px-belt WarnAffine des
   * Σ-points garde sa sémantique souveraine A9 ; les élargissements légaux inchangés).
   * Sonde en ERREUR ⇒ le blanchiment est réel — re-typer EN CLAIR : les messagers parlent
   * (meas : lit→point puis point+point → le gate ± kernel EXISTANT tire, Σλ=2). UNE sonde
   * suffit : l'axe px est couvert par WarnAffine (A9), l'axe meas erre dur à la sonde.
   * Un join qui PARLE (warn R41 d'effacement, gates) reste final — jamais sondé.
   * `firstBody` : le corps DÉJÀ typé à acc=seed (route applySig, tour de params) ou null
   * (sites main-rolled : la passe 0 est typée ici). */
  private foldAccFixpoint(
    seedS: Synth,
    firstBody: Synth | null,
    typeStep: (acc: Synth) => Synth,
    e: { from: number; to: number },
    what: string,
  ): { jb: Synth; body: Synth } {
    const body = firstBody ?? typeStep(seedS);
    const joinMark = this.diagnostics.length;
    const jb = this.joinBranches(seedS, body, e, what);
    if (kindEq(jb.kind, seedS.kind) || jb.kind.k === 'top' || jb.poison === true || body.poison === true) {
      return { jb, body };
    }
    if (this.diagnostics.length !== joinMark) return { jb, body }; // le join a parlé : loi une-passe
    // sonde UNIQUEMENT si le join fait GAGNER un meas-POINT A14 (l'axe du dommage R27 :
    // Σλ=n casse valueIn) — tout autre élargissement silencieux garde la loi une-passe
    // (px : WarnAffine souverain A9 ; lin/delta : Σ légal ; clés container : marqueurs
    // enseignés une-shot, un re-type heurterait [CmpEq] pour une raison étrangère).
    // R30 : déclencheur POSITIONNEL (measGainedDeepK) — la comparaison whole-kind laissait
    // un frère point DECOY du seed record masquer le champ lit-seedé qui somme.
    if (!this.measGainedDeepK(jb.kind, seedS.kind, (k) => this.hasMeasPointDeepK(k))) return { jb, body };
    if (!this.measLaunderProbe(typeStep, jb)) return { jb, body };
    // blanchiment réel : la passe en clair — le corps re-typé à l'acc élargi erre, et un
    // pending du pas est FIGÉ ici (l'accumulateur boucle sur lui-même : Σλ=n au runtime).
    const body2 = typeStep(jb);
    const mp2 = this.measPendingOf(body2);
    if (mp2) return { jb: this.errMeasPending(e, mp2.lam), body: body2 };
    const jb2 = this.joinBranches(jb, body2, e, what);
    return { jb: jb2, body: body2 };
  }

  /** A14-R27/R28 : le cœur de la SONDE anti-blanchiment, partagé fold-λ (foldAccFixpoint)
   * et anamorphisme (Tree.unfold) — re-frappe du pas à l'acc ÉLARGI, diags capturés-jetés
   * (idiome tree.fold S2.5 pin i). Vrai ssi la re-frappe ERRE ou PEND : le ± point+point
   * ne POUSSE pas de diagnostic, il fabrique un PENDING (measAffine Σλ∉{0,1}) qui n'erre
   * qu'au FIGEMENT (gates R77) — la sonde teste ce canal directement. */
  private measLaunderProbe(typeStep: (acc: Synth) => Synth, widened: Synth): boolean {
    const savedD = this.diagnostics.splice(0);
    try {
      const pb = typeStep(widened);
      return pb.poison === true || this.measPendingOf(pb) !== null || this.diagnostics.some((d) => d.severity === 'error');
    } finally {
      this.diagnostics.length = 0;
      for (const d of savedD) this.diagnostics.push(d);
    }
  }

  /** A14-R26 (4ᵉ tir de sceau) : la classe SUM (§4 « free-weight sums on affine POINTS =
   * [ErrDim] », ledger §3 « interdits à TOUT meas taggé ») était fermée au KERNEL
   * (measMathHook/MEAS_SUM_CLASS) mais PAS à la 3ᵉ population de réducteurs — les agrégats
   * de TABLE (aggReducer : groupBy.agg/windowJoin ; monoReducerKind : rolling/expanding/
   * groupedRolling/pivot) court-circuitaient vers dropFxPair : sum(colonne de POINTS)
   * typait meas[°C·point] VALIDE — Σλ=n compte l'offset n fois (sum(8×20 °C)→320 °F vs
   * sum(8×68 °F)→544 °F, Δ=(n−1)·32). Gate TOUT point, K COMPRIS (la sum-class n'a pas
   * de carve-out K — parité kernel). Delta/linéaire/composite inchangés (dropFxPair
   * légal). mean (Σλ=1), stdev (δ), ordre : corrects sans gate. Rend message ou null. */
  private sumReducerPointGate(el: Kind): string | null {
    if (measOfKind(el)?.bit !== 'point') return null;
    return `sum d'une colonne de POINTS affines (${showKind(el)}) — une somme à poids libres (Σλ=n) compte le zéro arbitraire n fois (units §4, la classe sum) ; prendre le delta (change/stdev) ou meas.valueIn d'abord`;
  }

  /** agg MONO-valeur (pivot §3.7 ; rolling/expanding/groupedRolling §3.8) : un Ident (sum)
   * ou un Call (quantile(0.25)) de l'ensemble `allowed` — q gaté [0, 1]. Rend {red, q}, ou
   * null (diagnostic émis). */
  private monoAggSpec(verb: string, a: Arg, env: Env, allowed: ReadonlySet<string>): { red: string; q: number } | null {
    let red: string | null = null;
    let redArgs: Arg[] = [];
    if (a.value.kind === 'Ident') red = a.value.name;
    else if (a.value.kind === 'Call' && a.value.callee.kind === 'Ident') { red = a.value.callee.name; redArgs = a.value.args; }
    if (red === null || !allowed.has(red)) {
      this.err('ErrArg', a, `${verb} : agg = un réducteur MONO-valeur de l'ensemble clos { ${[...allowed].join(', ')} }`);
      return null;
    }
    let q = 0.5;
    if (red === 'quantile') {
      const qa = redArgs.find((x) => x.label === null);
      if (redArgs.length !== 1 || !qa) { this.err('ErrArg', a, `${verb} : quantile(q:lit) — q ∈ [0, 1]`); return null; }
      const qv = this.synthArgFw(verb, qa.value, qa, env);
      if (qv.poison) return null;
      if (qv.kind.k !== 'lit' || qv.cv === undefined || !(qv.cv >= 0 && qv.cv <= 1)) { this.err('ErrArg', qa, `${verb} : q = littéral dans [0, 1] — reçu ${showKind(qv.kind)}`); return null; }
      q = qv.cv;
    } else if (redArgs.length !== 0) {
      this.err('ErrArg', a, `${verb} : ${red} ne prend pas d'argument`);
      return null;
    }
    return { red, q };
  }

  /** kind d'un réducteur MONO-valeur sur un élément de colonne (la table §3.5 des agrégats,
   * geste partagé pivot/§3.8) — `countN` = le n du count:(signal,n)→osc(0,n). Rend le kind,
   * ou null (diagnostic émis). */
  private monoReducerKind(verb: string, red: string, el: Kind, countN: number, at: Arg | { from: number; to: number }): Kind | null {
    if (red === 'count') return osc(0, countN);
    if (red === 'first' || red === 'last') return el;
    if (red === 'lowest' || red === 'highest') {
      if (cmpOrd(el, el).k === 'top') { this.err('ErrDim', at, `${verb} : ${red} — ${showKind(el)} sans ordre ([CmpOrd])`); return null; }
      return el;
    }
    if (el.k === 'signal' || el.k === 'dir' || el.k === 'color') {
      this.err('ErrArg', at, `${verb} : colonne CATÉGORIELLE (${showKind(el)}) — agrégat arithmétique sur scalaires ordonnés (count/first/last sinon)`);
      return null;
    }
    if (red === 'stdev') return delta(el);
    if (red === 'variance') {
      const vk = this.dispersionProductKind(el, el);
      if (vk.k === 'top') { this.err('ErrDim', at, `${verb} : variance de ${showKind(el)} indéfinie (mult §6)`); return null; }
      return vk;
    }
    if (red === 'sum') { // [R128] route rolling/expanding : Σλ≠1 = magnitude (la table `cum`) — l'annotation
      const pm = this.sumReducerPointGate(el); // A14-R26 : parité kernel (ErrDim)
      if (pm !== null) { this.err('ErrDim', at, `${verb} : ${pm}`); return null; }
      return dropFxPair(el);
    } // l'annotation fx tombe ; mean/median/quantile (Σλ=1/ordinal) gardent el
    return el; // mean/median/quantile : α préservé (tag transparent)
  }

  /** ── pilier CALCUL §2.3/§5 (S9a) : mat.* — la couche numérique sur Mat<κ>[R,C] =
   * vec<vec<κ>[C]>[R] STRUCTUREL (jamais un alias transparent : rectangularité [MatLit],
   * axes ≤ Mat_max, transport dimensionnel §5.2). Les sommes de contraction s'abaissent en
   * ARBRE PAIRWISE à forme figée (Higham — pin distinct du left-fold d'agg, §4-17/kickoff c). ── */
  private matCall(field: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    {
      const labErr = this.policedLabels('mat', field, args, MAT_ARG_NAMES[field] ?? {});
      if (labErr !== null) return labErr;
    }
    const matArg = (verb: string, a: Arg | undefined): { el: Kind; R: number; C: number } | null => {
      if (!a) { this.err('ErrArg', e, `mat.${verb} : matrice manquante`); return null; }
      // [MatLit] niveau-LITTÉRAL : lignes de longueurs ≠ → ErrLen (le join [ListLit]
      // masquerait l'inégalité au niveau kind — le lowering porte la ceinture bundle)
      if (a.value.kind === 'List' && a.value.items.length > 0 && a.value.items.every((it) => it.kind === 'List')) {
        const lens = a.value.items.map((it) => (it as Extract<Expr, { kind: 'List' }>).items.length);
        if (new Set(lens).size > 1) {
          this.err('ErrArg', a, `mat.${verb} : [MatLit] — lignes de longueurs ≠ (${lens.join(', ')}) : une matrice est RECTANGULAIRE (ErrLen, §2.3)`);
          return null;
        }
      }
      const s = this.synthArgFw(`mat.${verb}`, a.value, a, env);
      if (s.poison) return null;
      if (!(s.kind.k === 'vec' && s.kind.el.k === 'vec')) {
        this.err('ErrArg', a, `mat.${verb} : Mat<κ>[R,C] attendu (vec de vecs rectangulaire, [MatLit] §2.3) — reçu ${showKind(s.kind)}`);
        return null;
      }
      const el = s.kind.el.el;
      if (el.k === 'bot' || !isScalar(el)) { this.err('ErrArg', a, `mat.${verb} : élément SCALAIRE concret exigé — reçu ${showKind(el)}`); return null; }
      if (decOperand(el)) { this.err('ErrArg', a, `mat.${verb} : élément décimal — toFloat (A11)`); return null; }
      const R = s.kind.n;
      const C = s.kind.el.n;
      if (R > MAT_MAX || C > MAT_MAX) { this.err('ErrTotal', a, `mat.${verb} : axe ${Math.max(R, C)} > Mat_max (${MAT_MAX}) — [ErrTotal] (§5.1)`); return null; }
      return { el, R, C };
    };
    const vecArg = (verb: string, a: Arg | undefined, gateMat: boolean): { el: Kind; n: number } | null => {
      if (!a) { this.err('ErrArg', e, `mat.${verb} : vecteur manquant`); return null; }
      const s = this.synthArgFw(`mat.${verb}`, a.value, a, env);
      if (s.poison) return null;
      if (s.kind.k !== 'vec' || s.kind.el.k === 'vec') { this.err('ErrArg', a, `mat.${verb} : vec<κ>[n] scalaire attendu — reçu ${showKind(s.kind)}`); return null; }
      const el = s.kind.el;
      if (el.k === 'bot' || !isScalar(el)) { this.err('ErrArg', a, `mat.${verb} : élément SCALAIRE concret exigé — reçu ${showKind(el)}`); return null; }
      if (decOperand(el)) { this.err('ErrArg', a, `mat.${verb} : élément décimal — toFloat (A11)`); return null; }
      if (gateMat && s.kind.n > MAT_MAX) { this.err('ErrTotal', a, `mat.${verb} : axe ${s.kind.n} > Mat_max (${MAT_MAX}) — gate d'axe EXPLICITE du pont vec→Mat (§5.2)`); return null; }
      return { el, n: s.kind.n };
    };
    // §5.2 : une matrice CATÉGORIELLE n'a aucune arithmétique (le gel n'a pas d'arête +) —
    // toute Σ-réduction / produit y est [ErrDim]
    const arith = (verb: string, el: Kind, at: Arg | { from: number; to: number }): boolean => {
      if (el.k === 'signal' || el.k === 'dir' || el.k === 'color') {
        this.err('ErrDim', at, `mat.${verb} : élément CATÉGORIEL (${showKind(el)}) — aucune arithmétique (§5.2)`);
        return false;
      }
      return true;
    };
    const mulEl = (verb: string, a: Kind, b: Kind, at: Arg | { from: number; to: number }): Kind | null => {
      const k = mulClass({ kind: a }, { kind: b });
      // A14-R4 : le cas DIFFÉRÉ lit×point (kinds :987 rend le point tel quel, pour la seule
      // route λ) — les ops matricielles ne SONT pas cette route : refus franc §4 (« a point
      // never scales silently »), message véridique + quick-fix ; K/delta rident (composés
      // par mulClass AVANT ce check, jamais un bit point en sortie de produit légal)
      if (k.k === 'num' && k.meas?.bit === 'point') {
        this.err('ErrDim', at, `mat.${verb} : un POINT affine (${showKind(k)}) n'entre jamais en PRODUIT — le λ-scaling est réservé à la forme ± de l'inférence (units §4) ; prendre le delta ou sortir via meas.valueIn`);
        return null;
      }
      if (k.k === 'top') { this.err('ErrDim', at, `mat.${verb} : produit ${showKind(a)} × ${showKind(b)} indéfini (§5.2/§6)`); return null; }
      return k;
    };
    switch (field) {
      case 'flip': {
        if (args.length !== 1) return this.err('ErrArg', e, 'mat.flip attend (m)');
        const m = matArg('flip', args[0]);
        if (!m) return synth(TOP, { poison: true });
        return synth(vec(vec(m.el, m.R), m.C), { maybeNa: true });
      }
      case 'matMul': {
        if (args.length !== 2) return this.err('ErrArg', e, 'mat.matMul attend (a, b)');
        const A2 = matArg('matMul', args[0]);
        const B2 = matArg('matMul', args[1]);
        if (!A2 || !B2) return synth(TOP, { poison: true });
        if (A2.C !== B2.R) return this.err('ErrArg', e, `mat.matMul : axes incompatibles [${A2.R},${A2.C}]·[${B2.R},${B2.C}] — K doit coïncider (§5.2)`);
        if (!arith('matMul', A2.el, args[0]) || !arith('matMul', B2.el, args[1])) return synth(TOP, { poison: true });
        const el = mulEl('matMul', A2.el, B2.el, e);
        if (!el) return synth(TOP, { poison: true });
        return synth(vec(vec(el, B2.C), A2.R), { maybeNa: true });
      }
      case 'matVec': {
        if (args.length !== 2) return this.err('ErrArg', e, 'mat.matVec attend (m, v)');
        const m = matArg('matVec', args[0]);
        const v = vecArg('matVec', args[1], false);
        if (!m || !v) return synth(TOP, { poison: true });
        if (m.C !== v.n) return this.err('ErrArg', e, `mat.matVec : [${m.R},${m.C}]·[${v.n}] — C doit coïncider`);
        if (!arith('matVec', m.el, args[0]) || !arith('matVec', v.el, args[1])) return synth(TOP, { poison: true });
        const el = mulEl('matVec', m.el, v.el, e);
        if (!el) return synth(TOP, { poison: true });
        return synth(vec(el, m.R), { maybeNa: true });
      }
      case 'dotProd': {
        if (args.length !== 2) return this.err('ErrArg', e, 'mat.dotProd attend (a, b)');
        const a = vecArg('dotProd', args[0], false);
        const b = vecArg('dotProd', args[1], false);
        if (!a || !b) return synth(TOP, { poison: true });
        if (a.n !== b.n) return this.err('ErrArg', e, `mat.dotProd : longueurs ${a.n} ≠ ${b.n}`);
        if (!arith('dotProd', a.el, args[0]) || !arith('dotProd', b.el, args[1])) return synth(TOP, { poison: true });
        const el = mulEl('dotProd', a.el, b.el, e);
        if (!el) return synth(TOP, { poison: true });
        return synth(el, { maybeNa: true });
      }
      case 'outer': {
        // le PONT vec→Mat : gate d'axe EXPLICITE (n'hérite d'aucun Mat, §5.2)
        if (args.length !== 2) return this.err('ErrArg', e, 'mat.outer attend (a, b)');
        const a = vecArg('outer', args[0], true);
        const b = vecArg('outer', args[1], true);
        if (!a || !b) return synth(TOP, { poison: true });
        if (!arith('outer', a.el, args[0]) || !arith('outer', b.el, args[1])) return synth(TOP, { poison: true });
        const el = mulEl('outer', a.el, b.el, e);
        if (!el) return synth(TOP, { poison: true });
        return synth(vec(vec(el, b.n), a.n), { maybeNa: true });
      }
      case 'trace': {
        // Σ UNAIRE sur sommands directs — dimension PRÉSERVÉE ; un sommand borné osc(L,H)
        // propage l'intervalle EXACT osc(C·L, C·H) (C = longueur de l'axe — §5.2 (a),
        // le même élargissement que le + gelé ; revue S9 r1 m1)
        if (args.length !== 1) return this.err('ErrArg', e, 'mat.trace attend (m)');
        const m = matArg('trace', args[0]);
        if (!m) return synth(TOP, { poison: true });
        if (m.R !== m.C) return this.err('ErrArg', e, `mat.trace : matrice CARRÉE exigée — [${m.R},${m.C}]`);
        if (!arith('trace', m.el, args[0])) return synth(TOP, { poison: true });
        if (m.R >= 2) { // A14-R9 : Σ de R points = Σλ=R ∉{0,1} ; R=1 = identité, point LÉGAL
          const pm = this.matPointElGate('trace', m.el);
          if (pm !== null) return this.err('ErrDim', e, pm);
        }
        const out = m.el.k === 'osc' ? osc(m.R * m.el.lo, m.R * m.el.hi) : m.el;
        return synth(out, { maybeNa: true });
      }
      case 'add': case 'sub': {
        if (args.length !== 2) return this.err('ErrArg', e, `mat.${field} attend (a, b)`);
        const A2 = matArg(field, args[0]);
        const B2 = matArg(field, args[1]);
        if (!A2 || !B2) return synth(TOP, { poison: true });
        if (A2.R !== B2.R || A2.C !== B2.C) return this.err('ErrArg', e, `mat.${field} : axes ≠ ([${A2.R},${A2.C}] vs [${B2.R},${B2.C}])`);
        if (!arith(field, A2.el, args[0]) || !arith(field, B2.el, args[1])) return synth(TOP, { poison: true });
        const el = addClass(field === 'add' ? '+' : '-', { kind: A2.el }, { kind: B2.el });
        if (el.k === 'top') return this.err('ErrDim', e, `mat.${field} : ${showKind(A2.el)} ± ${showKind(B2.el)} indéfini (dimensions/tags, §5.2)`);
        return synth(vec(vec(el, A2.C), A2.R), { maybeNa: true });
      }
      case 'scale': {
        if (args.length !== 2) return this.err('ErrArg', e, 'mat.scale attend (m, s)');
        const m = matArg('scale', args[0]);
        if (!m) return synth(TOP, { poison: true });
        const s = this.synthArgFw(`mat.${field}`, args[1].value, args[1], env);
        if (s.poison) return s;
        { const g = this.freezePendingErr(s, args[1].value); if (g !== null) return g; } // A14-R9 : le SEUL slot scalaire non-gelé de matCall — le pending Σλ (meas OU prix) ridait en quantity dans le vec (scale([[2]], tempC(20)+tempC(30)) → 100 au runtime)
        if (!isScalar(s.kind) || decOperand(s.kind)) return this.err('ErrArg', args[1], `mat.scale : scalaire f64 attendu — reçu ${showKind(s.kind)}`);
        if (!arith('scale', m.el, args[0]) || !arith('scale', s.kind, args[1])) return synth(TOP, { poison: true });
        const el = mulEl('scale', m.el, s.kind, e);
        if (!el) return synth(TOP, { poison: true });
        return synth(vec(vec(el, m.C), m.R), { maybeNa: true });
      }
      case 'norm': {
        // L2 : carré+racine par-composante — dimension PRÉSERVÉE (§5.2 (a)) ; vec OU Mat (Frobenius)
        if (args.length !== 1) return this.err('ErrArg', e, 'mat.norm attend (v | m)');
        const s = this.synthArgFw(`mat.${field}`, args[0].value, args[0], env);
        if (s.poison) return s;
        let el: Kind;
        if (s.kind.k === 'vec' && s.kind.el.k === 'vec') { const m = matArg('norm', args[0]); if (!m) return synth(TOP, { poison: true }); el = m.el; }
        else { const v = vecArg('norm', args[0], false); if (!v) return synth(TOP, { poison: true }); el = v.el; }
        if (!arith('norm', el, args[0])) return synth(TOP, { poison: true });
        { const pm = this.matPointElGate('norm', el); if (pm !== null) return this.err('ErrDim', e, pm); } // A14-R9 (même 1×1 : |point| = la classe abs §4)
        // un élément BORNÉ osc perd sa borne au carré (osc×osc→num, §5.2 (b) — même loi que
        // dotProd ; revue S9 r4 m1, le frère du fix trace r1) ; les dims restent préservées
        return synth(el.k === 'osc' ? NUM : el, { maybeNa: true });
      }
      case 'at': {
        // élimination m.at(i, j) — hors-borne ⇒ na (§2.3 ; l'indexation chaînée m[i][j]
        // passe par l'[Index] gelé sur la forme vec-de-vec, comportement coïncident)
        if (args.length !== 3) return this.err('ErrArg', e, 'mat.at attend (m, i, j)');
        const m = matArg('at', args[0]);
        if (!m) return synth(TOP, { poison: true });
        for (const ix of [args[1], args[2]]) {
          const s = this.synthArgFw(`mat.${field}`, ix.value, ix, env);
          if (s.poison) return s;
          if (s.kind.k !== 'bot' && leq(s.kind, NUM) === false) return this.err('ErrArg', ix, `mat.at : indices ORDINAUX (num) — reçu ${showKind(s.kind)}`);
          this.warnOrdinalStrip(ix, s.kind, 'un indice de mat.at'); // A14-R6 §2
        }
        return synth(m.el, { maybeNa: true });
      }
      // ── S9b : factorisations (§5.2) — algorithme STABLE épinglé, drapeaux ok + na ──
      case 'det': {
        // det(Mat<κ>[R,R]) → κ^R (produit d'éléments A2 — exposants ×R) ; singulière → 0,
        // pivot na → na (jamais une exception)
        if (args.length !== 1) return this.err('ErrArg', e, 'mat.det attend (m)');
        const m = matArg('det', args[0]);
        if (!m) return synth(TOP, { poison: true });
        if (m.R !== m.C) return this.err('ErrArg', e, `mat.det : carrée exigée — [${m.R},${m.C}]`);
        if (!arith('det', m.el, args[0])) return synth(TOP, { poison: true });
        let k: Kind = m.el;
        for (let i = 1; i < m.R; i++) {
          const nk = this.mulKindStrict(k, m.el);
          if (nk.k === 'top') return this.err('ErrDim', e, `mat.det : κ^${m.R} indéfini pour ${showKind(m.el)} (§5.2)`);
          k = nk;
        }
        return synth(k, { maybeNa: true });
      }
      case 'inv': case 'solve': case 'solveTri': case 'lu': case 'chol': {
        const m = matArg(field, args[0]);
        if (!m) return synth(TOP, { poison: true });
        if (m.R !== m.C) return this.err('ErrArg', e, `mat.${field} : carrée exigée — [${m.R},${m.C}]`);
        if (!arith(field, m.el, args[0])) return synth(TOP, { poison: true });
        if (field === 'lu' || field === 'chol') { // A14-R9 (inv/solve déjà gatés par les wrappers stricts R4)
          const pm = this.matPointElGate(field, m.el);
          if (pm !== null) return this.err('ErrDim', e, pm);
        }
        const one: Kind = { k: 'lit', repr: F64 };
        if (field === 'inv') {
          if (args.length !== 1) return this.err('ErrArg', e, 'mat.inv attend (m)');
          const rk = this.divKindStrict(one, m.el); // κ⁻¹ par la loi ÷ GELÉE (OQ-AC1 [R124] : κ TAGGÉ → TOP ⇒ l'ErrDim propre ci-dessous — plus jamais un κ⁻¹ à tag inversé ; surfacé owner : Σ⁻¹ Markowitz sur covariance TAGGÉE gate désormais)
          if (rk.k === 'top') return this.err('ErrDim', e, `mat.inv : κ⁻¹ indéfini pour ${showKind(m.el)}`);
          return synth(record([{ name: 'm', kind: vec(vec(rk, m.R), m.R) }, { name: 'ok', kind: SIGNAL }]), { maybeNa: true });
        }
        if (field === 'solve' || field === 'solveTri') {
          const wantN = field === 'solve' ? 2 : 3;
          if (args.length !== wantN) return this.err('ErrArg', e, `mat.${field} attend (m, b${field === 'solveTri' ? ', upper: 0 | 1' : ''})`);
          const b = vecArg(field, args[1], false);
          if (!b) return synth(TOP, { poison: true });
          if (b.n !== m.R) return this.err('ErrArg', e, `mat.${field} : b de longueur ${b.n} ≠ R = ${m.R}`);
          if (!arith(field, b.el, args[1])) return synth(TOP, { poison: true });
          if (field === 'solveTri') {
            const u = this.synthArgFw(`mat.${field}`, args[2].value, args[2], env);
            if (u.poison) return u;
            if (u.kind.k !== 'lit' || (u.cv !== 0 && u.cv !== 1)) return this.err('ErrArg', args[2], 'mat.solveTri : upper = littéral 0 (inférieure) | 1 (supérieure)');
          }
          const xk = this.divKindStrict(b.el, m.el); // x : ρ·κ⁻¹ (A·x retrouve b — la lentille §5.2)
          if (xk.k === 'top') return this.err('ErrDim', e, `mat.${field} : ρ÷κ indéfini (${showKind(b.el)} ÷ ${showKind(m.el)})`);
          return synth(record([{ name: 'x', kind: vec(xk, m.R) }, { name: 'ok', kind: SIGNAL }]), { maybeNa: true });
        }
        if (field === 'lu') {
          if (args.length !== 1) return this.err('ErrArg', e, 'mat.lu attend (m)');
          return synth(record([
            { name: 'l', kind: vec(vec(NUM, m.R), m.R) }, // facteurs = ratios sans-dim
            { name: 'u', kind: vec(vec(m.el.k === 'osc' ? NUM : m.el, m.R), m.R) }, // U croît au-delà de la borne osc (croissance du pivot — classe r1/r4, revue r5 M3)
            { name: 'p', kind: vec(NUM, m.R) },
            { name: 'ok', kind: SIGNAL },
          ]), { maybeNa: true });
        }
        // chol : Mat<κ²> → Mat<κ_moitié> (la racine HALVE les exposants — §5.2, exposants pairs)
        if (args.length !== 1) return this.err('ErrArg', e, 'mat.chol attend (m)');
        const hk = this.sqrtElKind(m.el);
        if (hk === null) return this.err('ErrDim', e, `mat.chol : √(${showKind(m.el)}) indéfinie — exposants dimensionnels PAIRS exigés (§5.2)`);
        return synth(record([{ name: 'l', kind: vec(vec(hk, m.R), m.R) }, { name: 'ok', kind: SIGNAL }]), { maybeNa: true });
      }
      case 'qr': {
        // §5.2 : QR-Householder (réflecteurs, signe stable) — R ≥ C ; Q orthonormal (num),
        // R triangulaire porte κ ; ok = rang plein (diag ≠ 0)
        if (args.length !== 1) return this.err('ErrArg', e, 'mat.qr attend (m)');
        const m = matArg('qr', args[0]);
        if (!m) return synth(TOP, { poison: true });
        if (m.R < m.C) return this.err('ErrArg', e, `mat.qr : R ≥ C exigé — [${m.R},${m.C}] (transposer d'abord)`);
        if (!arith('qr', m.el, args[0])) return synth(TOP, { poison: true });
        { const pm = this.matPointElGate('qr', m.el); if (pm !== null) return this.err('ErrDim', e, pm); } // A14-R9
        return synth(record([
          { name: 'q', kind: vec(vec(NUM, m.R), m.R) },
          { name: 'r', kind: vec(vec(m.el.k === 'osc' ? NUM : m.el, m.C), m.R) }, // R diag = ±‖colonne‖ (la quantité norm — classe r1/r4, revue r5 M2)
          { name: 'ok', kind: SIGNAL },
        ]), { maybeNa: true });
      }
      case 'lstsq': {
        // §5.2 : moindres carrés par QR-Householder — JAMAIS les équations normales XᵀX
        if (args.length !== 2) return this.err('ErrArg', e, 'mat.lstsq attend (X, y)');
        const m = matArg('lstsq', args[0]);
        const y = vecArg('lstsq', args[1], false);
        if (!m || !y) return synth(TOP, { poison: true });
        if (m.R < m.C) return this.err('ErrArg', e, `mat.lstsq : R ≥ C exigé — [${m.R},${m.C}]`);
        if (y.n !== m.R) return this.err('ErrArg', e, `mat.lstsq : y de longueur ${y.n} ≠ R = ${m.R}`);
        if (!arith('lstsq', m.el, args[0]) || !arith('lstsq', y.el, args[1])) return synth(TOP, { poison: true });
        const bk = this.divKindStrict(y.el, m.el);
        if (bk.k === 'top') return this.err('ErrDim', e, `mat.lstsq : ρ÷κ indéfini (${showKind(y.el)} ÷ ${showKind(m.el)})`);
        return synth(record([{ name: 'beta', kind: vec(bk, m.C) }, { name: 'ok', kind: SIGNAL }]), { maybeNa: true });
      }
      case 'eigSym': {
        // §5.2 : Jacobi CYCLIQUE (ordre de balayage figé), maxIter:lit — lit la partie
        // SYMÉTRIQUE (A+Aᵀ)/2 (sémantique épinglée, jamais un octet non-documenté) ;
        // converged = drapeau explicite, le meilleur itéré au plafond
        if (args.length !== 2) return this.err('ErrArg', e, 'mat.eigSym attend (m, maxIter: lit)');
        const m = matArg('eigSym', args[0]);
        if (!m) return synth(TOP, { poison: true });
        if (m.R !== m.C) return this.err('ErrArg', e, `mat.eigSym : carrée exigée — [${m.R},${m.C}]`);
        if (!arith('eigSym', m.el, args[0])) return synth(TOP, { poison: true });
        { const pm = this.matPointElGate('eigSym', m.el); if (pm !== null) return this.err('ErrDim', e, pm); } // A14-R9
        const it = this.intArg('eigSym', args[1], env, 1);
        if (it === null) return synth(TOP, { poison: true });
        if (it > 64) return this.err('ErrTotal', args[1], `mat.eigSym : maxIter ${it} > 64 (plafond d'itération, axe-ITÉRATION de la totalité §5.1)`);
        return synth(record([
          { name: 'values', kind: vec(m.el.k === 'osc' ? NUM : m.el, m.R) }, // |λ| ≤ R·max|osc| dépasse [L,H] (classe r1/r4, revue r5 M1)
          { name: 'vectors', kind: vec(vec(NUM, m.R), m.R) },
          { name: 'converged', kind: SIGNAL },
        ]), { maybeNa: true });
      }
      case 'fft': {
        // §5.3 : radix-2 DIT, N = 2^k ; deux colonnes RÉELLES {re, im} (0 sorte complexe) ;
        // sans-dimension exigé ; twiddles cos/sin det-math épinglés
        if (args.length !== 1) return this.err('ErrArg', e, 'mat.fft attend (v)');
        const v = vecArg('fft', args[0], false);
        if (!v) return synth(TOP, { poison: true });
        // A14-R9 : `k === 'num'` INCLUAIT les meas (les kinds meas SONT k='num') — fft
        // strippait toute mesure en NUM silencieux (re/im), points compris. « sans-dim »
        // au sens de SON contrat = l'axe units aussi : meas.value d'abord.
        const sansDim = (v.el.k === 'num' && !v.el.meas) || v.el.k === 'ratio' || v.el.k === 'osc' || v.el.k === 'lit';
        if (!sansDim) return this.err('ErrDim', args[0], `mat.fft : éléments SANS-dimension exigés (num/osc/ratio) — reçu ${showKind(v.el)} (§5.3)`);
        if ((v.n & (v.n - 1)) !== 0) return this.err('ErrTotal', args[0], `mat.fft : N = ${v.n} n'est pas une puissance de 2 (radix-2, §5.3)`);
        return synth(record([{ name: 're', kind: vec(NUM, v.n) }, { name: 'im', kind: vec(NUM, v.n) }]), { maybeNa: true });
      }
      default:
        return this.err('ErrUnbound', e, `« mat.${field} » est inconnu — S9 : flip/matMul/matVec/dotProd/outer/trace/add/sub/scale/norm/at/det/lu/inv/solve/solveTri/chol/qr/lstsq/eigSym/fft`);
    }
  }

  /** ── S9c : stat.* GÉNÉRALISÉ fenêtre→VECTEUR (§5.3) — moments par WELFORD épinglé
   * (récurrence FIXE, jamais one-pass Σx²−(Σx)²/n [annulation], jamais Kahan) ; divergence
   * ASSUMÉE avec agg-deux-passes (§4-16, deux pins par-famille). covMat/corrMat = pont
   * collection→Mat (k ≤ Mat_max EXPLICITE, tag UNIFORME via dispersionProductKind + ⊔). ── */
  private statVecCall(field: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env, a0: Synth): Synth {
    { const g = this.liveGate(`stat.${field}`, a0, e); if (g !== null) return g; } // #8 PURGE F2 : a0 pré-synthétisé (vec de live via [ListLit], ou live(v) direct)
    const vk = a0.kind as Extract<Kind, { k: 'vec' }>;
    const arith = (el: Kind, at: Arg | { from: number; to: number }): boolean => {
      if (el.k === 'bot' || !isScalar(el) || decOperand(el) || el.k === 'signal' || el.k === 'dir') {
        this.err('ErrArg', at, `stat.${field} : éléments scalaires ARITHMÉTIQUES exigés — reçu ${showKind(el)} (§5.3)`);
        return false;
      }
      return true;
    };
    const vec2 = (i: number): { el: Kind; n: number } | null => {
      const s = this.synthArgFw(`stat.${field}`, args[i].value, args[i], env);
      if (s.poison) return null;
      if (s.kind.k !== 'vec' || s.kind.el.k === 'vec') { this.err('ErrArg', args[i], `stat.${field} : vec<κ>[n] attendu — reçu ${showKind(s.kind)}`); return null; }
      if (!arith(s.kind.el, args[i])) return null;
      return { el: s.kind.el, n: s.kind.n };
    };
    // covMat/corrMat : arg0 = COLLECTION de colonnes (vec-de-vec) — le pont vers Mat
    if (field === 'covMat' || field === 'corrMat') {
      if (args.length !== 1) return this.err('ErrArg', e, `stat.${field} attend ([c1, c2, …]) — une collection de colonnes`);
      if (vk.el.k !== 'vec') return this.err('ErrArg', args[0], `stat.${field} : collection de COLONNES attendue (vec de vecs)`);
      // gate niveau-LITTÉRAL des longueurs (le join [ListLit] masque le jagged au kind —
      // miroir du [MatLit] de matArg ; la ceinture bundle du lowering reste — revue r4 n1)
      if (args[0].value.kind === 'List' && args[0].value.items.every((it) => it.kind === 'List')) {
        const lens = args[0].value.items.map((it) => (it as Extract<Expr, { kind: 'List' }>).items.length);
        if (new Set(lens).size > 1) {
          return this.err('ErrArg', args[0], `stat.${field} : colonnes de longueurs ≠ (${lens.join(', ')}) — mêmes longueurs exigées (§5.3)`);
        }
      }
      const k = vk.n;
      if (k > MAT_MAX) return this.err('ErrTotal', args[0], `stat.${field} : k = ${k} > Mat_max (${MAT_MAX}) — gate d'axe EXPLICITE du pont collection→Mat (§5.3)`);
      const el = vk.el.el;
      if (!arith(el, args[0])) return synth(TOP, { poison: true });
      if (field === 'corrMat') return synth(vec(vec(osc(-1, 1), k), k), { maybeNa: true });
      const cell = this.dispersionProductKind(el, el);
      if (cell.k === 'top') return this.err('ErrDim', e, `stat.covMat : δ(${showKind(el)})² indéfini`);
      return synth(vec(vec(cell, k), k), { maybeNa: true });
    }
    if (vk.el.k === 'vec') return this.err('ErrArg', args[0], `stat.${field} : vec<κ>[n] SCALAIRE attendu (collection → covMat/corrMat)`);
    if (!arith(vk.el, args[0])) return synth(TOP, { poison: true });
    const el = vk.el;
    switch (field) {
      case 'mean':
        if (args.length !== 1) return this.err('ErrArg', e, 'stat.mean attend (v)');
        return synth(el, { maybeNa: true });
      case 'variance': {
        if (args.length !== 1) return this.err('ErrArg', e, 'stat.variance attend (v)');
        const k2 = this.dispersionProductKind(el, el);
        if (k2.k === 'top') return this.err('ErrDim', e, `stat.variance : δ(${showKind(el)})² indéfini`);
        return synth(k2, { maybeNa: true });
      }
      case 'stdev':
        if (args.length !== 1) return this.err('ErrArg', e, 'stat.stdev attend (v)');
        return synth(delta(el), { maybeNa: true });
      case 'zscore':
        if (args.length !== 1) return this.err('ErrArg', e, 'stat.zscore attend (v)');
        return synth(vec(NUM, vk.n), { maybeNa: true });
      case 'covar': case 'correl': case 'beta': case 'corrTest': {
        if (args.length !== 2) return this.err('ErrArg', e, `stat.${field} attend (x, y)`);
        const b = vec2(1);
        if (!b) return synth(TOP, { poison: true });
        if (b.n !== vk.n) return this.err('ErrArg', e, `stat.${field} : longueurs ${vk.n} ≠ ${b.n}`);
        if (field === 'correl') return synth(osc(-1, 1), { maybeNa: true });
        if (field === 'corrTest') {
          return synth(record([{ name: 'r', kind: osc(-1, 1) }, { name: 't', kind: NUM }, { name: 'p', kind: osc(0, 1) }]), { maybeNa: true });
        }
        const cov = this.dispersionProductKind(el, b.el);
        if (cov.k === 'top') return this.err('ErrDim', e, `stat.${field} : δ·δ indéfini`);
        if (field === 'covar') return synth(cov, { maybeNa: true });
        const varY = this.dispersionProductKind(b.el, b.el);
        const bk = varY.k === 'top' ? TOP : this.divKindStrict(cov, varY);
        if (bk.k === 'top') return this.err('ErrDim', e, 'stat.beta : covar/var indéfini');
        return synth(bk, { maybeNa: true });
      }
      case 'tTest': {
        // v1 (§5.3) : statistique t + p par APPROX NORMALE (erf épinglé — documenté)
        if (args.length < 1 || args.length > 2) return this.err('ErrArg', e, 'stat.tTest attend (v[, mu0:lit])');
        if (args.length === 2) {
          const mu = this.synthArgFw(`stat.${field}`, args[1].value, args[1], env);
          if (mu.poison) return mu;
          if (mu.kind.k !== 'lit' || mu.cv === undefined) return this.err('ErrArg', args[1], 'stat.tTest : mu0 = littéral const-foldé');
        }
        return synth(record([{ name: 't', kind: NUM }, { name: 'p', kind: osc(0, 1) }]), { maybeNa: true });
      }
      case 'ci': {
        // v1 : IC 95 % (z = 1.959963984540054 épinglé — l'inverse-normale générale est hors gel)
        if (args.length !== 1) return this.err('ErrArg', e, 'stat.ci attend (v) — IC 95 % (z épinglé, v1)');
        const ciEl = el.k === 'osc' ? NUM : el; // mean ± z·s/√n dépasse [L,H] (classe borne-osc r1/r4/r5, revue r6 m1)
        return synth(record([{ name: 'lo', kind: ciEl }, { name: 'hi', kind: ciEl }]), { maybeNa: true });
      }
      default:
        return this.err('ErrUnbound', e, `« stat.${field} » sur VECTEUR est inconnu — mean/variance/stdev/covar/correl/zscore/beta/covMat/corrMat/tTest/ci/corrTest (§5.3)`);
    }
  }

  /** S9c : dist.* — erf/normCdf par approx RATIONNELLE épinglée (A&S 7.1.26, Horner sur exp
   * gelé — les coefficients + l'ordre d'évaluation SONT l'artefact I7, §5.3/§9). */
  private distCall(field: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    if (!['erf', 'normCdf', 'normPdf'].includes(field)) {
      return this.err('ErrUnbound', e, `« dist.${field} » est inconnu — erf/normCdf/normPdf (§5.3)`);
    }
    if (args.length !== 1) return this.err('ErrArg', e, `dist.${field} attend (x)`);
    const x = this.synthArgFw(`dist.${field}`, args[0].value, args[0], env);
    if (x.poison) return x;
    const k = x.kind;
    const ok = (k.k === 'num' && !k.meas) || k.k === 'ratio' || k.k === 'osc' || (k.k === 'lit' && !decOperand(k)) || k.k === 'bot'; // A14-R10 : leçon-axes fft R9 — meas EST k='num'
    if (!ok) return this.err('ErrDim', args[0], `dist.${field} : argument SANS-dimension exigé (num/osc/ratio) — reçu ${showKind(k)} (§5.3)`);
    if (field === 'erf') return synth(osc(-1, 1), { maybeNa: true });
    if (field === 'normCdf') return synth(osc(0, 1), { maybeNa: true });
    return synth(NUM, { maybeNa: true });
  }

  /** S9d : opt.* — budget FIXE maxIter:lit (axe-ITÉRATION §5.1), objectifs = lambdas
   * ORDINAIRES, converged:signal explicite ; domaine sans-dimension v1 (root-finders
   * scalaires) ; pas d'AD v1 (newton/gradDesc prennent df EXPLICITE). */
  /** D16 (revue 1 F1) : mat/opt lisaient maxIter:/lr: par POSITION en AVALANT l'étiquette —
   * `opt.gradDesc(…, lr: 2, maxIter: 6)` RÉORDONNÉ donnait un autre résultat sans erreur
   * (le glissement bollinger sur la surface policée même). La liaison RESTE positionnelle ;
   * une étiquette, si présente, doit être LE nom documenté de SA position — inconnue ou
   * déplacée = ErrArg nommé. (fin lie barsPerYear PAR NOM — allow-list propre, intact ;
   * econ/geom/layout rejettent déjà tout label.) */
  private policedLabels(ns: string, field: string, args: Arg[], names: Readonly<Record<number, string>>): Synth | null {
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.label === null) continue;
      const want = names[i];
      if (want === undefined || a.label !== want) {
        const admis = Object.entries(names).map(([k, v]) => `« ${v} » (position ${Number(k) + 1})`).join(', ');
        return this.err('ErrArg', a, `${ns}.${field} : étiquette « ${a.label} » ${want === undefined ? 'inadmissible à cette position' : `n'est pas le nom de cette position (« ${want} » attendu)`} — la liaison est POSITIONNELLE, étiquettes documentaires : ${admis || 'aucune'}`);
      }
    }
    return null;
  }

  private optCall(field: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    {
      const labErr = this.policedLabels('opt', field, args, OPT_ARG_NAMES[field] ?? {});
      if (labErr !== null) return labErr;
    }
    const lam = (i: number): Synth | null => {
      const r = this.lambdaArgFw(`opt.${field}`, args[i], { arity: 1, binds: [{ arg: 0 }] }, [synth(NUM, { maybeNa: true })], env);
      if (r.poison) return null;
      if (r.kind.k !== 'bot' && !isScalar(r.kind)) { this.err('ErrArg', args[i], `opt.${field} : l'objectif rend un SCALAIRE — reçu ${showKind(r.kind)}`); return null; }
      // gate décimale à l'INFER (classe dead-bind R25-Z6 — revue S9 r2 m1, miroir mat/stat)
      if (decOperand(r.kind)) { this.err('ErrArg', args[i], `opt.${field} : objectif décimal — convertir avec toFloat (A11)`); return null; }
      return r;
    };
    const scalarArg = (i: number): boolean => {
      const s = this.synthArgFw(`opt.${field}`, args[i].value, args[i], env);
      if (s.poison) return false;
      if (!isScalar(s.kind) && s.kind.k !== 'bot') { this.err('ErrArg', args[i], `opt.${field} : scalaire attendu — reçu ${showKind(s.kind)}`); return false; }
      if (decOperand(s.kind)) { this.err('ErrArg', args[i], `opt.${field} : argument décimal — convertir avec toFloat (A11)`); return false; }
      // R107-Z2 : le DOMAINE d'opt.* est SANS-DIMENSION v1 (doc de optCall) — scalarArg ne l'imposait PAS.
      // Un intervalle [lo,hi]/x0 DIMENSIONNÉ (price/volume) ou CROSS-ACTIF (price[BTC,USD]..price[BTC,EUR])
      // passait, or bisect/minScalar construisent en interne (lo+hi)/2 et cmp(lo,hi) — càd un `±`/`>` cross-
      // devise que le langage REJETTE partout ailleurs (twins : `(BTC-USD+BTC-EUR)/2`, `fill BTC-USD..BTC-EUR`
      // → ErrDim). C'est la classe R105/fill sur la surface OPT (intervalle ordonné). Gate sans-dim (miroir
      // dist/fin/geom) : ferme l'axe ACTIF (un prix taggé EST dimensionné) ET la dimension, sur bisect/newton/
      // minScalar/gradDesc d'un COUP (scalarArg partagé). num/osc/ratio/lit = domaine légal v1 (0 régression).
      const sd = (k: Kind): boolean => (k.k === 'num' && !k.meas) || k.k === 'ratio' || k.k === 'osc' || k.k === 'bot' || (k.k === 'lit' && !decOperand(k));
      if (!sd(s.kind)) { this.err('ErrDim', args[i], `opt.${field} : domaine SANS-DIMENSION exigé (num/osc/ratio — root-finder scalaire v1 §5.1) — reçu ${showKind(s.kind)} ; un intervalle dimensionné/taggé mélangerait les axes (la bisection construit (lo+hi)/2, que ± rejette pour ${showKind(s.kind)})`); return false; }
      return true;
    };
    const iterArg = (i: number): number | null => {
      const it = this.intArg(`opt.${field}`, args[i], env, 1);
      if (it === null) return null;
      if (it > 64) { this.err('ErrTotal', args[i], `opt.${field} : maxIter ${it} > 64 (plafond d'itération §5.1)`); return null; }
      return it;
    };
    const res = (fields: Array<{ name: string; kind: Kind }>): Synth => synth(record(fields), { maybeNa: true });
    switch (field) {
      case 'bisect': {
        if (args.length !== 4) return this.err('ErrArg', e, 'opt.bisect attend (f, lo, hi, maxIter: lit)');
        if (!lam(0) || !scalarArg(1) || !scalarArg(2) || iterArg(3) === null) return synth(TOP, { poison: true });
        return res([{ name: 'x', kind: NUM }, { name: 'converged', kind: SIGNAL }]);
      }
      case 'newton': {
        if (args.length !== 4) return this.err('ErrArg', e, 'opt.newton attend (f, df, x0, maxIter: lit) — pas d\'AD v1, df explicite');
        if (!lam(0) || !lam(1) || !scalarArg(2) || iterArg(3) === null) return synth(TOP, { poison: true });
        return res([{ name: 'x', kind: NUM }, { name: 'converged', kind: SIGNAL }]);
      }
      case 'minScalar': {
        // section dorée sur [lo, hi] — déterministe, budget fixe
        if (args.length !== 4) return this.err('ErrArg', e, 'opt.minScalar attend (f, lo, hi, maxIter: lit)');
        if (!lam(0) || !scalarArg(1) || !scalarArg(2) || iterArg(3) === null) return synth(TOP, { poison: true });
        return res([{ name: 'x', kind: NUM }, { name: 'fx', kind: NUM }, { name: 'converged', kind: SIGNAL }]);
      }
      case 'gradDesc': {
        if (args.length !== 5) return this.err('ErrArg', e, 'opt.gradDesc attend (f, df, x0, lr: lit, maxIter: lit)');
        if (!lam(0) || !lam(1) || !scalarArg(2)) return synth(TOP, { poison: true });
        const lr = this.synthArgFw(`opt.${field}`, args[3].value, args[3], env);
        if (lr.poison) return lr;
        if (lr.kind.k !== 'lit' || lr.cv === undefined || !(lr.cv > 0)) return this.err('ErrArg', args[3], 'opt.gradDesc : lr = littéral > 0');
        if (iterArg(4) === null) return synth(TOP, { poison: true });
        return res([{ name: 'x', kind: NUM }, { name: 'converged', kind: SIGNAL }]);
      }
      default:
        return this.err('ErrUnbound', e, `« opt.${field} » est inconnu — bisect/newton/minScalar/gradDesc (§5.3)`);
    }
  }

  /** S10b : fin.* (§6) — entrées NATIVES (kickoff S10 (a)) ; chaque retour TOMBE de la table
   * de kinds §6 : pctChange/cagr/drawdown PINNÉS osc(-∞,∞) (ancre de rôle, miroir returns) ;
   * sharpe/sortino → ratio (osc÷osc, règle ÷-P⁰) ; volatility → δ(el) ; cvar → el (moyenne de
   * queue = combinaison CONVEXE d'éléments ⇒ in-bound — la classe borne-osc S9 ne s'applique
   * PAS) ; rollOls → kind de beta (dispersionProductKind ÷ dispersionProductKind, §6 L364).
   * Labels : `barsPerYear:` consommé où déclaré, tout autre label = ErrArg (STRICT — les
   * entrées S10 n'héritent pas du silence math.pow ; annualisation clock-derived = bloquée
   * kickoff (b), le littéral explicite est la voie v1). */
  private finCall(field: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    const pos = args.filter((a) => a.label === null);
    const known = field === 'sharpe' || field === 'sortino' || field === 'volatility' || field === 'cagr' ? ['barsPerYear'] : [];
    for (const a of args) {
      if (a.label !== null && !known.includes(a.label)) return this.err('ErrArg', a, `fin.${field} : label « ${a.label}: » inconnu${known.length ? ` — admis : ${known.join(', ')}` : ''}`);
    }
    const arith = (k: Kind, at: Arg | Extract<Expr, { kind: 'Call' }>): boolean => {
      if (k.k === 'bot') return true;
      if (!isScalar(k) || k.k === 'signal' || k.k === 'dir') { this.err('ErrArg', at, `fin.${field} : scalaire ARITHMÉTIQUE exigé — reçu ${showKind(k)}`); return false; }
      if (decOperand(k)) { this.err('ErrArg', at, `fin.${field} : opérande décimal — convertir avec toFloat (A11)`); return false; }
      return true;
    };
    const sansDim = (k: Kind): boolean => (k.k === 'num' && !k.meas) || k.k === 'ratio' || k.k === 'osc' || k.k === 'bot' || (k.k === 'lit' && !decOperand(k));
    const vecArg = (i: number, needSansDim: boolean): { el: Kind; n: number } | null => {
      const s = this.synthArgFw(`fin.${field}`, pos[i].value, pos[i], env);
      if (s.poison) return null;
      if (s.kind.k !== 'vec' || s.kind.el.k === 'vec') { this.err('ErrArg', pos[i], `fin.${field} : vec<κ>[n] SCALAIRE attendu — reçu ${showKind(s.kind)}`); return null; }
      if (!arith(s.kind.el, pos[i])) return null;
      if (needSansDim && !sansDim(s.kind.el)) { this.err('ErrDim', pos[i], `fin.${field} : éléments SANS-dimension exigés (rendements osc/num/ratio, §6) — reçu ${showKind(s.kind.el)}`); return null; }
      return { el: s.kind.el, n: s.kind.n };
    };
    const litOpt = (i: number, what: string): boolean => {
      if (pos.length <= i) return true;
      const s = this.synthArgFw(`fin.${field}`, pos[i].value, pos[i], env);
      if (s.poison) return false;
      if (s.kind.k !== 'lit' || s.cv === undefined || decOperand(s.kind)) { this.err('ErrArg', pos[i], `fin.${field} : ${what} = littéral const-foldé f64`); return false; }
      return true;
    };
    const bpyOk = (): boolean => {
      const a = args.find((x) => x.label === 'barsPerYear');
      if (!a) return true;
      const s = this.synthArgFw(`fin.${field}`, a.value, a, env);
      if (s.poison) return false;
      if (s.kind.k !== 'lit' || s.cv === undefined || !Number.isInteger(s.cv) || s.cv < 1) { this.err('ErrArg', a, `fin.${field} : barsPerYear = entier littéral ≥ 1`); return false; }
      return true;
    };
    const scalArg = (i: number): Kind | null => {
      const s = this.synthArgFw(`fin.${field}`, pos[i].value, pos[i], env);
      if (s.poison) return null;
      if (!arith(s.kind, pos[i])) return null;
      return s.kind;
    };
    switch (field) {
      case 'pctChange': {
        // (a − b)/b pinné →osc(-∞,∞) : le rôle centré-0 est assigné AU SITE (§6 L362, miroir
        // du pinning de returns) — jamais inféré de ratio−1
        if (pos.length !== 2 || args.length !== 2) return this.err('ErrArg', e, 'fin.pctChange attend (a, b)');
        const a = scalArg(0);
        const b = scalArg(1);
        if (a === null || b === null) return synth(TOP, { poison: true });
        const q = this.divKindStrict(a, b);
        if (q.k === 'top' || q.k === 'dim') return this.err('ErrDim', e, `fin.pctChange : a÷b doit être SANS-dimension (variation %) — ${showKind(a)} ÷ ${showKind(b)} = ${showKind(q)}`);
        return synth(OSC_FULL, { maybeNa: true });
      }
      case 'sharpe': case 'sortino': {
        // (mean − rf|mar) ÷ dispersion = osc÷osc → ratio (la ligne Sharpe/Sortino de la
        // table §6 ; rf/mar PAR-PÉRIODE ; annualisation ×√barsPerYear si label — pin S10b)
        if (pos.length < 1 || pos.length > 2) return this.err('ErrArg', e, `fin.${field} attend (v[, ${field === 'sharpe' ? 'rf' : 'mar'}: lit][, barsPerYear: lit])`);
        const v = vecArg(0, true);
        if (!v || !litOpt(1, field === 'sharpe' ? 'rf' : 'mar') || !bpyOk()) return synth(TOP, { poison: true });
        if (v.n < 2) return this.err('ErrArg', pos[0], `fin.${field} : n ≥ 2 exigé (dispersion)`);
        return synth(RATIO, { maybeNa: true });
      }
      case 'volatility': {
        // stdev POPULATION (×√barsPerYear si label) — δ(el) : rendements → osc, prix → level
        // (les DEUX lignes volatilité de la table §6 ; dims ADMISES ici, ≠ sharpe)
        if (pos.length !== 1) return this.err('ErrArg', e, 'fin.volatility attend (v[, barsPerYear: lit])');
        const v = vecArg(0, false);
        if (!v || !bpyOk()) return synth(TOP, { poison: true });
        if (v.n < 2) return this.err('ErrArg', pos[0], 'fin.volatility : n ≥ 2 exigé');
        // ×√bpy INVALIDE la borne δ(osc(lo,hi)) = osc(-w,w) — stdev ≤ w/2 mais √252·stdev
        // peut atteindre ~7.9w (classe borne-osc, revue r3 m1) ; δ(price)=level reste vrai
        // annualisé (dim × sans-dim) ; sans label, δ(el) est SAIN (conservatif)
        const annual = args.some((x) => x.label === 'barsPerYear');
        return synth(annual && v.el.k === 'osc' ? NUM : delta(v.el), { maybeNa: true });
      }
      case 'cagr': {
        // (v[n−1]/v[0])^(barsPerYear/(n−1)) − 1 pinné →osc(-∞,∞) (famille pctChange) ;
        // sans label : taux de croissance composé PAR-BARRE
        if (pos.length !== 1) return this.err('ErrArg', e, 'fin.cagr attend (v[, barsPerYear: lit])');
        const v = vecArg(0, false);
        if (!v || !bpyOk()) return synth(TOP, { poison: true });
        if (v.n < 2) return this.err('ErrArg', pos[0], 'fin.cagr : n ≥ 2 exigé');
        const q = this.divKindStrict(v.el, v.el);
        if (q.k === 'top' || q.k === 'dim') return this.err('ErrDim', pos[0], `fin.cagr : el÷el doit être SANS-dimension — reçu ${showKind(v.el)}`);
        return synth(OSC_FULL, { maybeNa: true });
      }
      case 'drawdown': case 'maxDrawdown': {
        // x/runningMax(x) − 1 (running-max par scan, max A8 na-absorbant) pinné →osc(-∞,∞) ;
        // maxDrawdown = running-min du drawdown (2e scan)
        if (pos.length !== 1 || args.length !== 1) return this.err('ErrArg', e, `fin.${field} attend (x)`);
        const a = scalArg(0);
        if (a === null) return synth(TOP, { poison: true });
        const q = this.divKindStrict(a, a);
        if (q.k === 'top' || q.k === 'dim') return this.err('ErrDim', e, `fin.${field} : x÷x doit être SANS-dimension — reçu ${showKind(a)}`);
        return synth(OSC_FULL, { maybeNa: true });
      }
      case 'cvar': {
        // moyenne de la QUEUE (k = max(1, ⌊α·n⌋) pires éléments, tri épinglé na-last §6) —
        // retour = el : une moyenne d'éléments est CONVEXE ⇒ in-bound (osc LÉGAL, ≠ classe
        // borne-osc S9) ; moins de k non-na → na (honnête, par propagation du préfixe trié)
        if (pos.length !== 2 || args.length !== 2) return this.err('ErrArg', e, 'fin.cvar attend (v, alpha: lit)');
        const v = vecArg(0, true);
        if (!v) return synth(TOP, { poison: true });
        const s = this.synthArgFw(`fin.${field}`, pos[1].value, pos[1], env);
        if (s.poison) return s;
        if (s.kind.k !== 'lit' || s.cv === undefined || !(s.cv > 0 && s.cv <= 1)) return this.err('ErrArg', pos[1], 'fin.cvar : alpha = littéral dans (0, 1]');
        return synth(v.el.k === 'lit' ? NUM : v.el, { maybeNa: true }); // lit → num (moyenne CALCULÉE — hygiène kind, revue r3 n2)
      }
      case 'rollOls': {
        // KILLER #4 (§6 L364) : pente OLS glissante = covar(window(y,n), window(x,n)) ÷
        // variance(window(x,n)) — fold FRAIS O(n)/barre (JAMAIS de ring incrémental) ; kind =
        // exactement la chaîne beta (dispersionProductKind ÷ dispersionProductKind)
        if (pos.length !== 3 || args.length !== 3) return this.err('ErrArg', e, 'fin.rollOls attend (y, x, n: lit)');
        const y = scalArg(0);
        const x = scalArg(1);
        if (y === null || x === null) return synth(TOP, { poison: true });
        const s = this.synthArgFw(`fin.${field}`, pos[2].value, pos[2], env);
        if (s.poison) return s;
        if (s.kind.k !== 'lit' || s.cv === undefined || !Number.isInteger(s.cv) || s.cv < 2) return this.err('ErrArg', pos[2], 'fin.rollOls : n = entier littéral ≥ 2');
        const cov = this.dispersionProductKind(y, x);
        if (cov.k === 'top') return this.err('ErrDim', e, `fin.rollOls : δ(${showKind(y)})·δ(${showKind(x)}) indéfini`);
        const vx = this.dispersionProductKind(x, x);
        if (vx.k === 'top') return this.err('ErrDim', e, `fin.rollOls : δ(${showKind(x)})² indéfini`);
        const bk = this.divKindStrict(cov, vx);
        if (bk.k === 'top') return this.err('ErrDim', e, 'fin.rollOls : covar/var indéfini');
        return synth(bk, { maybeNa: true });
      }
      case 'blackScholes': {
        // formule fermée sur math.* gelé + normCdf ÉPINGLÉ (§6 : pricing bit-identique
        // cross-machine) — kinds VRAIS de la table §6 : prime/put/vega/theta = kind de S
        // (price×num→price), delta PINNÉ ratio (hedge ratio), gamma = 1/S — S TAGGÉ ⇒ κ⁻¹
        // TOP (OQ-AC1) ⇒ gamma retombe `num` NON-taggé (effaceur de force, famille osc/ratio
        // — [R124] ; call/put/vega/theta gardent leur tag et gatent le cross-actif) ;
        // v1 : t = num (années) ⇒ theta en kind de S (déviation « price·T⁻¹ » documentée
        // kickoff) ; t=0 / σ=0 → na (0-div) ; NÉGATIFS → hors-domaine DÉTERMINISTE sans
        // clamp (même classe que les poids négatifs layout — précision revue r1 n2)
        if (pos.length !== 5 || args.length !== 5) return this.err('ErrArg', e, 'fin.blackScholes attend (s, k, t, r, sigma)');
        const sK0 = scalArg(0);
        const kK0 = scalArg(1);
        if (sK0 === null || kK0 === null) return synth(TOP, { poison: true });
        // R17 : ADOPTION LIT, miroir exact du ± — un strike littéral prend la famille du
        // sous-jacent. Sans elle, l'idiome CANONIQUE de l'API (`blackScholes(close, 90.0, …)`)
        // était refusé « s÷k doit être SANS-dimension — price ÷ lit », alors que le jumeau
        // `close - 90.0` adopte le littéral depuis toujours : le corpus entier CONTOURNAIT
        // l'API (`k = close*0.0 + 90.0`). Le littéral est dans la devise du sous-jacent, donc
        // l'adoption ne troue NI la garde de famille NI celle d'actif (deux littéraux restent
        // deux littéraux ; un s taggé transmet son tag au strike, ce qui est la vérité).
        const sK = sK0.k === 'lit' && kK0.k !== 'lit' ? kK0 : sK0;
        const kK = kK0.k === 'lit' && sK0.k !== 'lit' ? sK0 : kK0;
        const mono = this.divKindStrict(sK, kK);
        if (mono.k === 'top' || mono.k === 'dim') return this.err('ErrDim', e, `fin.blackScholes : s÷k doit être SANS-dimension (même famille de prix) — ${showKind(sK)} ÷ ${showKind(kK)}`);
        // R16 : la garde s÷k est DIMENSIONNELLE seule — price[BTC,USD] ÷ price[BTC,EUR] rend
        // un fx (ni top ni dim) et passait, alors que le noyau émet s·Φ(d1) − k·e^{−rT}·Φ(d2),
        // un ± entre deux termes d'ACTIF/DEVISE distincts (A9 : ± exige (B,Q) identiques).
        // Le retour prenait le tag de s VERBATIM ⇒ prime fausse sous label forgé, et le label
        // ré-armait l'arithmétique de s. Même prédicat SSOT que ±/cmpOrd/cmpEq.
        if (this.isAssetMismatch(sK, kK)) return this.err('ErrDim', e, `fin.blackScholes : s et k de dimension égale mais ACTIFS/DEVISES distincts — ${showKind(sK)} vs ${showKind(kK)} : convertir k dans la devise de s via × fx (la prime suit s)`);
        for (let i = 2; i < 5; i++) {
          const a = scalArg(i);
          if (a === null) return synth(TOP, { poison: true });
          if (!sansDim(a)) return this.err('ErrDim', pos[i], `fin.blackScholes : ${['t', 'r', 'sigma'][i - 2]} SANS-dimension exigé — reçu ${showKind(a)}`);
        }
        const prem = sK.k === 'lit' || sK.k === 'osc' ? NUM : dropFxPair(sK); // vega = s·φ·√t DÉPASSE [lo,hi] (classe borne-osc S9 r1-r6, revue S10 r2 m1). [R126] sous-jacent fx : la PRIME est une magnitude, pas un taux — l'annotation de paire droppée (sinon call/put ré-armaient la conversion ×)
        const gam = this.divKindStrict(NUM, prem);
        return synth(record([
          { name: 'call', kind: prem }, { name: 'put', kind: prem },
          { name: 'delta', kind: RATIO }, { name: 'gamma', kind: gam.k === 'top' ? NUM : gam },
          { name: 'vega', kind: prem }, { name: 'theta', kind: prem },
          { name: 'd1', kind: NUM }, { name: 'd2', kind: NUM },
        ]), { maybeNa: true });
      }
      case 'impliedVol': case 'impliedVolPut': {
        // NEWTON sur vega (kickoff S10b-2 : le bisect déroulé à résidu 1e-9 excède MAX_NODES
        // — ~38 itérations × ~70 nœuds/Φ ; Newton quadratique ≈ 8-12), seed Brenner-
        // Subrahmanyam √(2π/t)·p/s, itéré gardé en domaine [1e-9, 1e9] (R16), converged =
        // RÉSIDU |BS(σ)−p| < 1e-9 (la loi S9 r2) ET σ DÉTERMINÉE — l'incertitude en σ,
        // (|résidu| + ulp(V))/vega, sous 1e-6 (R16 : le résidu seul apparie un PRIX, il ne
        // dit rien là où vega s'annule) ; maxIter ≤ 64 (§5.1). S13c (enveloppe item 9) :
        // impliedVolPut =
        // variante PUT NATIVE — vega IDENTIQUE call/put (∂C/∂σ = ∂P/∂σ) ⇒ MÊME Newton et
        // même seed, seul le résidu lit bs().put ; kinds identiques (« put par parité »
        // reste valide mais n'est plus requis)
        if (pos.length !== 6 || args.length !== 6) return this.err('ErrArg', e, `fin.${field} attend (p, s, k, t, r, maxIter: lit)${field === 'impliedVol' ? ' — CALL (put : fin.impliedVolPut)' : ' — PUT natif (S13c)'}`);
        const pK0 = scalArg(0);
        const sK0 = scalArg(1);
        const kK0 = scalArg(2);
        if (pK0 === null || sK0 === null || kK0 === null) return synth(TOP, { poison: true });
        // R17 : ADOPTION LIT, miroir du ± et jumeau de blackScholes — un prix, un spot ou un
        // strike LITTÉRAL prend la famille des autres (le littéral est dans leur devise).
        const famIV = [pK0, sK0, kK0].find((x) => x.k !== 'lit') ?? pK0;
        const adoptIV = (x: Kind): Kind => (x.k === 'lit' ? famIV : x);
        const pK = adoptIV(pK0), sK = adoptIV(sK0), kK = adoptIV(kK0);
        const ps = this.divKindStrict(pK, sK);
        const sk = this.divKindStrict(sK, kK);
        if (ps.k === 'top' || ps.k === 'dim' || sk.k === 'top' || sk.k === 'dim') {
          return this.err('ErrDim', e, `fin.${field} : p, s, k = même famille de prix — ${showKind(pK)}, ${showKind(sK)}, ${showKind(kK)}`);
        }
        // R16 : jumeau de la garde blackScholes — la famille de prix ne dit rien de l'ACTIF.
        // p/s/k cross-devise passaient et rendaient une σ (num, donc non traçable) FAUSSE
        // sous converged=1 : ici le mensonge n'a même pas de tag pour se trahir en aval.
        if (this.isAssetMismatch(pK, sK) || this.isAssetMismatch(sK, kK) || this.isAssetMismatch(pK, kK)) {
          return this.err('ErrDim', e, `fin.${field} : p, s, k de dimension égale mais ACTIFS/DEVISES distincts — ${showKind(pK)}, ${showKind(sK)}, ${showKind(kK)} : tout convertir dans une seule devise via × fx`);
        }
        for (let i = 3; i < 5; i++) {
          const a = scalArg(i);
          if (a === null) return synth(TOP, { poison: true });
          if (!sansDim(a)) return this.err('ErrDim', pos[i], `fin.${field} : ${['t', 'r'][i - 3]} SANS-dimension exigé — reçu ${showKind(a)}`);
        }
        const it = this.intArg(`fin.${field}`, pos[5], env, 1);
        if (it === null) return synth(TOP, { poison: true });
        if (it > 64) return this.err('ErrTotal', pos[5], `fin.${field} : maxIter ${it} > 64 (plafond d'itération §5.1)`);
        return synth(record([{ name: 'sigma', kind: NUM }, { name: 'converged', kind: SIGNAL }]), { maybeNa: true });
      }
      default:
        return this.err('ErrUnbound', e, `« fin.${field} » est inconnu — pctChange/sharpe/sortino/volatility/cagr/drawdown/maxDrawdown/cvar/rollOls/blackScholes/impliedVol/impliedVolPut (§6)`);
    }
  }

  /** S10b : econ.* (§6) — builders d'indice PINNÉS →ratio AU SITE (§6 L356 : « comme
   * returns, pas inférés de ratio×ratio » — fisher = √(L·P) serait num par la règle ×-P⁰) ;
   * paniers SYNTHÉTIQUES vec<price>/vec<volume> (les vraies séries macro = metric-bloquées,
   * kickoff S10 (b)). Sommes de panier = dotProd PAIRWISE (le pin de contraction S9). */
  private econCall(field: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    const arity: Record<string, [number, string]> = {
      laspeyres: [3, '(p1, p0, q0)'], paasche: [3, '(p1, p0, q1)'], fisher: [4, '(p1, p0, q0, q1)'],
    };
    if (!arity[field]) return this.err('ErrUnbound', e, `« econ.${field} » est inconnu — laspeyres/paasche/fisher (§6)`);
    const [nA, sig] = arity[field];
    if (args.length !== nA || args.some((a) => a.label !== null)) return this.err('ErrArg', e, `econ.${field} attend ${sig}`);
    const els: Kind[] = [];
    let len = -1;
    for (let i = 0; i < nA; i++) {
      const s = this.synthArgFw(`econ.${field}`, args[i].value, args[i], env);
      if (s.poison) return s;
      if (s.kind.k !== 'vec' || s.kind.el.k === 'vec') return this.err('ErrArg', args[i], `econ.${field} : vec<κ>[n] SCALAIRE attendu — reçu ${showKind(s.kind)}`);
      const el = s.kind.el;
      if (el.k !== 'bot' && (!isScalar(el) || el.k === 'signal' || el.k === 'dir')) return this.err('ErrArg', args[i], `econ.${field} : éléments ARITHMÉTIQUES exigés — reçu ${showKind(el)}`);
      if (decOperand(el)) return this.err('ErrArg', args[i], `econ.${field} : élément décimal — convertir avec toFloat (A11)`);
      if (len === -1) len = s.kind.n;
      else if (s.kind.n !== len) return this.err('ErrArg', args[i], `econ.${field} : longueurs ${len} ≠ ${s.kind.n}`);
      els.push(el);
    }
    // gates de COHÉRENCE dimensionnelle : p·q défini, et p1/p0 (resp. q1/q0) comparables
    const pq = this.mulKindStrict(els[0], els[2]);
    if (pq.k === 'top') return this.err('ErrDim', e, `econ.${field} : p·q indéfini (${showKind(els[0])} × ${showKind(els[2])})`);
    const pp = this.divKindStrict(els[0], els[1]);
    if (pp.k === 'top' || pp.k === 'dim') return this.err('ErrDim', e, `econ.${field} : p1÷p0 doit être SANS-dimension — ${showKind(els[0])} ÷ ${showKind(els[1])}`);
    if (field === 'fisher') {
      const qq = this.divKindStrict(els[3], els[2]);
      if (qq.k === 'top' || qq.k === 'dim') return this.err('ErrDim', e, `econ.fisher : q1÷q0 doit être SANS-dimension — ${showKind(els[3])} ÷ ${showKind(els[2])}`);
    }
    return synth(RATIO, { maybeNa: true });
  }

  /** S10c : geom.* (§6b) — géométrie 2D PURE en espace écran/scène : records ordinaires de
   * num (V2{x,y}, rect{x,y,w,h}, Xf{a,b,c,d,tx,ty}, bezier{p0,c0,c1,p1}), det-math gelé
   * (sin/cos/atan2 AS-BUILT — prérequis P1 satisfait). SPEC-TABLE : formes d'args → forme de
   * retour ; TOUT sans-dim (coordonnées écran — dims → ErrDim), non-décimal. Déviations
   * kickoff : ctors Xf = xfTranslate/xfScale/xfRotate/xfSkew (collision de noms scale/rotate
   * dans le namespace PLAT) ; snapToPoints → record{snapped:signal,…} (pas de variant
   * as-built) ; bezierBbox = EXACTE par racines de la dérivée quadratique (S13b — le
   * polygone de contrôle conservatif S10c est remplacé, kind inchangé) ; nearestOnPath =
   * projection sur POLYLINE ; nearestOnBezier (S13d) = projection sur la polyline
   * ÉCHANTILLONNÉE du bezier (De Casteljau à compte CONST miroir bezierLen — PAS le pied
   * analytique) ; hull (S13e — le différé-enveloppe RÉALISÉ) = marche de JARVIS déroulée
   * (stack-free, ≠ le monotone-chain du design §6b > budget), n ≤ HULL_MAX, sortie
   * { verts: vec<V2>[n] NA-paddé CCW, count } — SOUS-ENSEMBLE, pas positionnel. */
  private geomCall(field: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    // formes : v=V2, r=rect, m=Xf, z=bezier, s=scalaire sans-dim, V=vec<V2>
    const SPEC: Record<string, { a: string; ret: string }> = {
      add: { a: 'vv', ret: 'v' }, sub: { a: 'vv', ret: 'v' }, scale: { a: 'vs', ret: 'v' },
      dot: { a: 'vv', ret: 's' }, cross: { a: 'vv', ret: 's' }, len: { a: 'v', ret: 's' },
      norm: { a: 'v', ret: 'v' }, rotate: { a: 'vs', ret: 'v' }, angle: { a: 'v', ret: 's' },
      lerp: { a: 'vvs', ret: 'v' },
      xfTranslate: { a: 'ss', ret: 'm' }, xfScale: { a: 'ss', ret: 'm' }, xfRotate: { a: 's', ret: 'm' },
      xfSkew: { a: 'ss', ret: 'm' }, compose: { a: 'mm', ret: 'm' }, invert: { a: 'm', ret: 'M' },
      apply: { a: 'mv', ret: 'v' }, applyAll: { a: 'mV', ret: 'W' },
      bezier: { a: 'vvvv', ret: 'z' }, bezierAt: { a: 'zs', ret: 'v' }, bezierSplit: { a: 'zs', ret: 'Z' },
      bezierBbox: { a: 'z', ret: 'r' }, bezierLen: { a: 'zi', ret: 's' },
      inRect: { a: 'vr', ret: 'g' }, inCircle: { a: 'vvs', ret: 'g' }, inPoly: { a: 'vV', ret: 'g' },
      distToSeg: { a: 'vvv', ret: 's' }, nearestOnSeg: { a: 'vvv', ret: 'v' }, nearestOnPath: { a: 'vV', ret: 'v' },
      nearestOnBezier: { a: 'vzi', ret: 'v' },
      segXseg: { a: 'vvvv', ret: 'H' }, lineXline: { a: 'vvvv', ret: 'H' }, rectXrect: { a: 'rr', ret: 'g' },
      bboxUnion: { a: 'rr', ret: 'r' }, bboxIntersect: { a: 'rr', ret: 'r' },
      snapToGrid: { a: 'vs', ret: 'v' }, snapToPoints: { a: 'vVs', ret: 'S' },
      hull: { a: 'V', ret: 'U' },
    };
    Object.setPrototypeOf(SPEC, null);
    const spec = SPEC[field];
    if (!spec) return this.err('ErrUnbound', e, `« geom.${field} » est inconnu (§6b)`);
    if (args.length !== spec.a.length || args.some((a) => a.label !== null)) {
      return this.err('ErrArg', e, `geom.${field} attend ${spec.a.length} argument(s) positionnels`);
    }
    const sansDimOk = (k: Kind): boolean => (k.k === 'num' && !k.meas) || k.k === 'ratio' || k.k === 'osc' || k.k === 'bot' || (k.k === 'lit' && !decOperand(k));
    const scalOk = (k: Kind, at: Arg): boolean => {
      if (k.k !== 'bot' && (!isScalar(k) || k.k === 'signal' || k.k === 'dir')) { this.err('ErrArg', at, `geom.${field} : scalaire ARITHMÉTIQUE exigé — reçu ${showKind(k)}`); return false; }
      if (decOperand(k)) { this.err('ErrArg', at, `geom.${field} : opérande décimal — toFloat (A11)`); return false; }
      if (!sansDimOk(k)) { this.err('ErrDim', at, `geom.${field} : coordonnées SANS-dimension (espace écran/scène, §6b) — reçu ${showKind(k)}`); return false; }
      return true;
    };
    const recOk = (k: Kind, at: Arg, fields: string[], what: string): boolean => {
      if (k.k === 'bot') return true;
      if (k.k !== 'record') { this.err('ErrArg', at, `geom.${field} : ${what} record{${fields.join(', ')}} attendu — reçu ${showKind(k)}`); return false; }
      for (const f of fields) {
        const fk = k.fields.find((x) => x.name === f);
        if (!fk) { this.err('ErrField', at, `geom.${field} : champ « ${f} » manquant au ${what}`); return false; }
        if (!scalOk(fk.kind, at)) return false;
      }
      return true;
    };
    // le bezier est le SEUL argument record-de-records du dispatch : la vérification descend
    // d'un niveau (p0/c0/c1/p1 chacun un V2 sans-dim), sinon un meas hand-buildé dans un
    // sous-record échappe au gate §6b que tous les frères appliquent
    const bezOk = (k: Kind, at: Arg): boolean => {
      if (k.k === 'bot') return true;
      if (k.k !== 'record') { this.err('ErrArg', at, `geom.${field} : bezier record{p0, c0, c1, p1} attendu — reçu ${showKind(k)}`); return false; }
      for (const f of ['p0', 'c0', 'c1', 'p1']) {
        const fk = k.fields.find((x) => x.name === f);
        if (!fk) { this.err('ErrField', at, `geom.${field} : champ « ${f} » manquant au bezier`); return false; }
        if (!recOk(fk.kind, at, ['x', 'y'], `bezier.${f}`)) return false;
      }
      return true;
    };
    for (let i = 0; i < spec.a.length; i++) {
      const c = spec.a[i];
      const s = this.synthArgFw(`geom.${field}`, args[i].value, args[i], env);
      if (s.poison) return s;
      const k = s.kind;
      if (c === 's') { if (!scalOk(k, args[i])) return synth(TOP, { poison: true }); continue; }
      if (c === 'i') {
        if (k.k !== 'lit' || s.cv === undefined || !Number.isInteger(s.cv) || s.cv < 2) return this.err('ErrArg', args[i], `geom.${field} : samples = entier littéral ≥ 2`);
        if (s.cv > 64) return this.err('ErrTotal', args[i], `geom.${field} : samples ${s.cv} > 64 (plafond d'itération §5.1)`);
        continue;
      }
      if (c === 'v') { if (!recOk(k, args[i], ['x', 'y'], 'point V2')) return synth(TOP, { poison: true }); continue; }
      if (c === 'r') { if (!recOk(k, args[i], ['x', 'y', 'w', 'h'], 'rect')) return synth(TOP, { poison: true }); continue; }
      if (c === 'm') { if (!recOk(k, args[i], ['a', 'b', 'c', 'd', 'tx', 'ty'], 'Xf')) return synth(TOP, { poison: true }); continue; }
      if (c === 'z') { if (!bezOk(k, args[i])) return synth(TOP, { poison: true }); continue; }
      if (c === 'V') {
        if (k.k === 'bot') continue;
        if (k.k !== 'vec' || k.el.k !== 'record') return this.err('ErrArg', args[i], `geom.${field} : vec<V2>[n] attendu — reçu ${showKind(k)}`);
        if (!recOk(k.el, args[i], ['x', 'y'], 'point V2')) return synth(TOP, { poison: true });
        // S13e : borne HONNÊTE du hull (marche Jarvis ~24·n² nœuds — n=12 > MAX_NODES seul)
        if (field === 'hull' && k.n > HULL_MAX) return this.err('ErrTotal', args[i], `geom.hull : marche de Jarvis DÉROULÉE — vec ≤ ${HULL_MAX} points (~24·n² nœuds, n=12 dépasse maxNodes ; reçu ${k.n})`);
        continue;
      }
      return this.err('ErrArg', args[i], `geom.${field} : forme d'argument inconnue`);
    }
    const V2K = record([{ name: 'x', kind: NUM }, { name: 'y', kind: NUM }]);
    const XFK = record(['a', 'b', 'c', 'd', 'tx', 'ty'].map((n) => ({ name: n, kind: NUM })));
    const RECTK = record(['x', 'y', 'w', 'h'].map((n) => ({ name: n, kind: NUM })));
    const BZK = record([{ name: 'p0', kind: V2K }, { name: 'c0', kind: V2K }, { name: 'c1', kind: V2K }, { name: 'p1', kind: V2K }]);
    switch (spec.ret) {
      case 'v': return synth(V2K, { maybeNa: true });
      case 's': return synth(NUM, { maybeNa: true });
      case 'g': return synth(SIGNAL, { maybeNa: true });
      case 'r': return synth(RECTK, { maybeNa: true });
      case 'm': return synth(XFK, { maybeNa: true });
      case 'M': return synth(record([{ name: 'ok', kind: SIGNAL }, ...['a', 'b', 'c', 'd', 'tx', 'ty'].map((n) => ({ name: n, kind: NUM }))]), { maybeNa: true });
      case 'z': return synth(BZK, { maybeNa: true });
      case 'Z': return synth(record([{ name: 'left', kind: BZK }, { name: 'right', kind: BZK }]), { maybeNa: true });
      case 'W': {
        const a1 = this.synthArgFw(`geom.${field}`, args[1].value, args[1], env);
        const n = a1.kind.k === 'vec' ? a1.kind.n : 0;
        return synth(vec(V2K, n), { maybeNa: true });
      }
      case 'H': return synth(record([{ name: 'hit', kind: SIGNAL }, { name: 'x', kind: NUM }, { name: 'y', kind: NUM }]), { maybeNa: true });
      case 'S': return synth(record([{ name: 'snapped', kind: SIGNAL }, { name: 'x', kind: NUM }, { name: 'y', kind: NUM }, { name: 'idx', kind: NUM }]), { maybeNa: true });
      case 'U': { // S13e hull : { verts: vec<V2>[n] NA-paddé (sous-ensemble CCW), count }
        const a0 = this.synthExpr(args[0].value, env);
        const n = a0.kind.k === 'vec' ? a0.kind.n : 0;
        return synth(record([{ name: 'verts', kind: vec(V2K, n) }, { name: 'count', kind: NUM }]), { maybeNa: true });
      }
      default: return this.err('ErrUnbound', e, `geom.${field} : forme de retour inconnue`);
    }
  }

  /** S10d + S13a : layout.* (§6b, amendements #1/#3) — les DEUX entrées à consommateur
   * nommé : partition (1-D proportionnel MONO-NIVEAU, le primitif sunburst/icicle) et
   * treemap. Contrat COMMUN épinglé (amendements) : sortie POSITIONNELLE ret[j] ↔
   * weights[j], poids 0 → cellule DÉGÉNÉRÉE zéro-mesure JAMAIS na. S13a : treemap =
   * SQUARIFY réel (BHvW, l'esquisse rowId du handoff réalisée — coupures flattenées en
   * selects) pour n ≤ SQUARIFY_MAX, retombée SLICE-DICE S10d au-delà (même contrat,
   * qualité d'aspect moindre — totalité préservée, owner ratifie ; kind INCHANGÉ, le
   * seuil est un fait de LOWERING). tidyTree/radial/distribute = stubs by-consumer PAR
   * le design ; force = PRNG-bloqué (classe rng S9). */
  private layoutCall(field: string, args: Arg[], e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    if (field !== 'partition' && field !== 'treemap') {
      return this.err('ErrUnbound', e, `« layout.${field} » est inconnu — partition/treemap (§6b ; tidyTree/radial/distribute : stubs by-consumer ; force : PRNG-bloqué)`);
    }
    if (args.length !== 2 || args.some((a) => a.label !== null)) {
      return this.err('ErrArg', e, `layout.${field} attend (weights, ${field === 'partition' ? 'arc' : 'rect'})`);
    }
    const w = this.synthArgFw(`layout.${field}`, args[0].value, args[0], env);
    if (w.poison) return w;
    if (w.kind.k !== 'vec' || w.kind.el.k === 'vec') return this.err('ErrArg', args[0], `layout.${field} : weights = vec<κ>[n] SCALAIRE — reçu ${showKind(w.kind)}`);
    const el = w.kind.el;
    const sansDim = (el.k === 'num' && !el.meas) || el.k === 'ratio' || el.k === 'osc' || el.k === 'bot' || (el.k === 'lit' && !decOperand(el)); // A14-R10
    if (el.k !== 'bot' && (!isScalar(el) || el.k === 'signal' || el.k === 'dir')) return this.err('ErrArg', args[0], `layout.${field} : poids ARITHMÉTIQUES exigés — reçu ${showKind(el)}`);
    if (decOperand(el)) return this.err('ErrArg', args[0], `layout.${field} : poids décimal — toFloat (A11)`);
    if (!sansDim) return this.err('ErrDim', args[0], `layout.${field} : poids SANS-dimension (proportions) — reçu ${showKind(el)}`);
    const frame = this.synthArgFw(`layout.${field}`, args[1].value, args[1], env);
    if (frame.poison) return frame;
    const need = field === 'partition' ? ['lo', 'hi'] : ['x', 'y', 'w', 'h'];
    if (frame.kind.k !== 'bot') {
      if (frame.kind.k !== 'record') return this.err('ErrArg', args[1], `layout.${field} : record{${need.join(', ')}} attendu — reçu ${showKind(frame.kind)}`);
      for (const f of need) {
        const fk = frame.kind.fields.find((x) => x.name === f);
        if (!fk) return this.err('ErrField', args[1], `layout.${field} : champ « ${f} » manquant`);
        const k = fk.kind;
        if (k.k !== 'bot' && (k.k !== 'num' || k.meas) && k.k !== 'ratio' && k.k !== 'osc' && !(k.k === 'lit' && !decOperand(k))) { // A14-R10
          return this.err('ErrDim', args[1], `layout.${field} : ${f} SANS-dimension (espace scène) — reçu ${showKind(k)}`);
        }
      }
    }
    const cell = field === 'partition'
      ? record([{ name: 'lo', kind: NUM }, { name: 'hi', kind: NUM }])
      : record(['x', 'y', 'w', 'h'].map((n) => ({ name: n, kind: NUM })));
    return synth(vec(cell, w.kind.n), { maybeNa: true });
  }

  /** √ d'un élément-kind (chol §5.2) : dim à exposants PAIRS → halvés (pt tombe — P²→level),
   * tag préservé par-composante ; num/ratio → soi ; osc/lit → num ; sinon null. */
  private sqrtElKind(el: Kind): Kind | null {
    if (el.k === 'dim') return sqrtDimEven(el); // SSOT batch B item c (même loi que le sqrt scalaire)
    if (el.k === 'num' || el.k === 'ratio') {
      // A14-R11 : cette branche rendait le MEAS inchangé — chol ne halvait JAMAIS la map
      // d'unités (l: meas[m²] pour un Gram m² alors que la VALEUR covarie comme m — preuve
      // métamorphique ×100) et admettait l'exposant IMPAIR (√m) que math.sqrt SCELLÉ
      // refuse. Miroir EXACT du hook scalaire sqrt (measScaleTag ·0.5, re-entry delta
      // comprise) : halvé → measNum, map vide → RATIO, fractionnaire/overflow → null
      // (l'ErrDim « exposants PAIRS » existant du caller). Le bit POINT est pré-gaté
      // par matPointElGate (R9).
      if (el.k === 'num' && el.meas) {
        const scaled = measScaleTag(el.meas, 0.5);
        if (!scaled) return null;
        return scaled.tag ? measNum(scaled.tag) : RATIO;
      }
      return el;
    }
    if (el.k === 'osc' || el.k === 'lit') return NUM;
    return null;
  }

  /** keyFn d'un verbe d'ordre (§3.4) : lambda (Row) -> κ — le paramètre est lié au
   * record-de-schéma de ligne (désucré en projections de colonne, §3.4 note « Row/Group ») ;
   * la clé doit être un scalaire ORDONNÉ ([CmpOrd], sinon [ErrDim] §3.4) — ⊥ (na const)
   * admis (clé dégénérée totale : tout est ex æquo, l'ordre stable = l'ordre d'origine).
   * Rend le kind de clé, ou null (diagnostic émis). */
  private rowKey(verb: string, a: Arg, shape: TableShape, env: Env): Kind | null {
    const rowS = synth(rowKindOf(shape), { maybeNa: true });
    const key = this.lambdaArgFw(verb, a, { arity: 1, binds: [{ arg: 0 }] }, [rowS], env);
    if (key.poison) return null;
    if (key.kind.k !== 'bot' && cmpOrd(key.kind, key.kind).k === 'top') {
      // T6 : le remède string nommé (l'ordre code-point est un fait de structure, i18n §5)
      const hint = key.kind.k === 'string' ? ' ; ordre string = épinglé code-point (i18n §5) : passer par Map/Set' : '';
      this.err('ErrDim', a, `${verb} : la clé est un scalaire ORDONNÉ ([CmpOrd]) — reçu ${showKind(key.kind)} (§3.4 ; dir/string/couleur n'ont pas d'ordre, A12)${hint}`);
      return null;
    }
    // b31-F-6 : [CmpOrd] ne couvre PAS le décimal (ordonné mais hors-plan) — la route
    // table mourait au dag « clé de tri décimale » pendant que l'infer était clean
    // (la clôture T7a R26-Z6 ne balaie pas TABLE_VERBS). Texte du dag PAR VERBE
    // (b32-F-4 : rankBy a SON bras au dag, « clé décimale » — un texte unique n'était
    // verbatim que pour 2 des 3).
    if (key.kind.k !== 'bot' && isDecKind(key.kind)) {
      this.err('ErrDim', a, `${verb} : ${verb === 'rankBy' ? 'clé décimale' : 'clé de tri décimale'} — convertir avec toFloat (A11)`);
      return null;
    }
    return key.kind;
  }

  /** argument nom-de-colonne en position SOURCE (grounding par RÔLE, §3.1 note) : un IDENT
   * nu, résolu en sélecteur [Proj] STATIQUE contre le schéma — JAMAIS synthétisé ([Var]
   * vers le `close` ambiant interdit). Rend la colonne, ou null (diagnostic émis). */
  private colArg(verb: string, a: Arg, shape: TableShape): { name: string; el: Kind } | null {
    if (a.label !== null || a.value.kind !== 'Ident') {
      this.err('ErrArg', a, `${verb} : un nom de COLONNE nu attendu (sélecteur [Proj] statique, §3.1) — pas une expression`);
      return null;
    }
    const nm = a.value.name;
    if (nm === TABLE_LIVE || nm === TABLE_COUNT) {
      this.err('ErrArg', a, `${verb} : « ${nm} » est la plomberie de la forme Table (live/count) — pas une colonne de données`);
      return null;
    }
    const c = shape.cols.find((x) => x.name === nm);
    if (!c) {
      this.err('ErrField', a, `${verb} : champ « ${nm} » absent du schéma { ${shape.cols.map((x) => x.name).join(', ')} }`);
      return null;
    }
    return c;
  }

  /** entier CONST-foldé ≥ min d'un verbe-table (§3.3 — même discipline lit que capValue,
   * borne basse paramétrée : slice admet at=0). Rend la valeur, ou null (diagnostic émis). */
  private intArg(verb: string, a: Arg, env: Env, min: number): number | null {
    const v = this.synthExpr(a.value, env);
    if (v.poison) return null;
    { const g = this.liveGate(verb, v, a); if (g !== null) return null; } // #8 PURGE : miroir litNum (cv préservé par live)
    if (v.kind.k !== 'lit' || v.cv === undefined) {
      this.err('ErrTotal', a, `${verb} : littéral const-foldé exigé (k:lit, §3.3) — reçu ${showKind(v.kind)}`);
      return null;
    }
    if (!Number.isInteger(v.cv) || v.cv < min || v.cv > this.nMax) {
      this.err('ErrTotal', a, `${verb} : entier ${min} ≤ k ≤ N_max exigé — reçu ${v.cv}`);
      return null;
    }
    return v.cv;
  }

  /** capacité const-foldée d'un verbe-table — miroir EXACT du slot 'cap' d'applySig
   * (§3.2.4c, UN point de spec, messages identiques). Rend n, ou null (diagnostic émis). */
  private capValue(name: string, a: Arg, env: Env): number | null {
    const v = this.synthExpr(a.value, env);
    if (v.poison) return null;
    { const g = this.liveGate(name, v, a); if (g !== null) return null; } // #8 PURGE : miroir du slot 'cap' d'applySig (TOUS les args) — toTable(live(5)) rejette comme sma(close, live(10))
    if (v.kind.k !== 'lit') {
      this.err('ErrArg', a, `une capacité est un littéral const-foldé (n:lit, §3.2.3 [Window]/[VecFill]) — reçu ${showKind(v.kind)}`);
      return null;
    }
    const n = v.cvMax ?? v.cv;
    if (n === undefined) {
      this.err('ErrTotal', a, `« ${name} » alloue de la mémoire : capacité const-foldée exigée (un input doit porter une plage bornée lo..hi, §3.2.4c)`);
      return null;
    }
    if (n <= 0 || !Number.isFinite(n) || !Number.isInteger(n)) {
      this.err('ErrTotal', a, 'capacité invalide — 0 < N ≤ N_max, entière et const-foldée (§3.2.3 [Window]/[VecFill])');
      return null;
    }
    if (n > this.nMax) {
      this.err('ErrTotal', a, `capacité ${n} > N_max (${this.nMax}) — réduire la fenêtre ou découper le calcul (§3.2.7)`);
      return null;
    }
    // maxLen manifeste/loader-gate (§3.2.7 N_max dynamique) : une capacité de table EST une
    // longueur allouée — même piste que le slot cap d'applySig (garder en LOCKSTEP ; revue S1 r1)
    this.trackLen(n);
    return n;
  }

  /** [Call]/[CallPoly]: α := ⊔ of α-position kinds, closed monomorphic-per-site (§3.2.9 E). */
  /** A11 (T7a) : const-fold EXACT des ponts et des ops non-fermées du décimal —
   * `toDecimal(x, s)` / `toFloat(d)` / `decimal.div(a, b, s)` / `decimal.round(d, s)`.
   * Sans ce fold, une FORME produisant V (ex. `decimal.div(12d, 2d, 0)` = 6) ne se
   * comporterait pas comme le littéral V (plancher/plage d'un défaut d'input) — la loi
   * métamorphique du langage. Rend le Synth enrichi (dec/decVal/cv), ou inchangé. */
  private decFold(name: string, r: Synth, args: Arg[], env: Env, at: { from: number; to: number }, ns: 'decimal' | null = null): Synth {
    if (r.poison) return r;
    const A = (i: number): Synth | undefined => (args[i] ? this.nodeAnn.get(args[i].value) : undefined); // nodeAnn EST le Synth par nœud d'AST
    const argDec = (i: number): Dec | undefined => A(i)?.dec;
    const argCv = (i: number): number | undefined => { const s = A(i); return s?.cv ?? s?.decVal; };
    const scaleAt = (i: number): number | undefined => { const v = A(i)?.cv; return v !== undefined && Number.isInteger(v) && v >= 0 && v <= 38 ? v : undefined; };
    // R12-Z6 : quand les préconditions CONST sont réunies mais que la routine rend null
    // (overflow / division par zéro), l'erreur s'émet ICI — miroir exact du decOverflow du
    // lowering. Avant, `return r` silencieux : un div/round/toDecimal DÉBORDÉ en défaut de
    // knob était ACCEPTÉ sans diagnostic (un défaut d'input ne passe jamais par le lowering
    // déc — la variante adjacente du fix R11 sur combineBinary). Anti-cascade : r sans dec.
    const ovf = (what: string): Synth => { this.err('ErrArg', at, `décimal : ${what} (A11 — la précision déclarée EST le contrat de domaine)`); return r; };
    // R13-Z6 : un scale ARG hors domaine (39 / 2.5 / na / knob runtime) court-circuitait en
    // `return r` AVANT la routine — l'ovf() R12 ne tirait jamais, et un DÉFAUT DE KNOB
    // (jamais loweré) compilait sans diagnostic quand le jumeau inline rejette. Dès que
    // arg0 QUALIFIE, le scale invalide s'émet ICI — miroir exact du dag (:2541/2556/2564).
    const badScale = (which: string, argIdx: number): Synth => { this.err('ErrArg', args[argIdx] !== undefined ? args[argIdx].value : at, `scale de ${which} : entier 0 ≤ s ≤ 38 CONST exigé`); return r; };
    if (name === 'toFloat') {
      const d = argDec(0);
      const v = d !== undefined ? toF64(d) : argCv(0);
      return v === undefined ? r : { ...r, cv: v, dec: undefined, decVal: undefined }; // devient un f64 CONST (cv)
    }
    if (name === 'toDecimal') {
      // toDecimal prend un f64 (la sig borne arg0 ≤ quantity) — RE-quantifier un décimal est
      // decimal.round(d, s). decFold ne const-folde donc QUE le pont f64→décimal ; un arg0
      // décimal laisse l'ErrArg de la sig se poser (revue Z6-F2 : plus de branche morte qui
      // re-quantifiait, cohérente avec le rejet dag).
      if (argDec(0) !== undefined || argCv(0) === undefined) return r; // pas const-foldable ici (la sig gère arg0 décimal ; défaut non-const → gate de kind)
      const sc = scaleAt(1);
      if (sc === undefined) return badScale('toDecimal', 1); // R13-Z6
      const x = fromF64(argCv(0) as number, sc);
      if (x === null) return ovf(`conversion de ${argCv(0)} impossible (non-fini ou hors borne)`);
      return { ...r, dec: x, decVal: toF64(x) };
    }
    if (ns === 'decimal' && (name === 'div' || name === 'round')) { // R24 : le flag ns remplace la foi « seul namespace à porter ces noms » — le builtin MATH `round` passe AUSSI ici (nom nu), le gate d'arg le frappait
      // R24-Z6 : le GATE d'arg (« attend un décimal ») ne vivait qu'au LOWERING — un DÉFAUT
      // DE KNOB ne le traverse jamais : `input(decimal.round(1.5, 2))` compilait sans AUCUN
      // diagnostic quand l'inline rejette (3e variante de la famille R12/R13 « le knob
      // court-circuite le lowering »). Le KIND d'arg est gaté ICI, miroir exact du belt dag.
      // R39-Z6 : l'anti-cascade « ⊤/⊥ passent » était trop large d'une MOITIÉ — ⊤ est
      // déjà-diagnostiqué (poison amont, opaque correct) mais ⊥ = na ne l'est JAMAIS :
      // `str(decimal.div(1.50d, na, 2))` compilait 0-diagnostic ET TOURNAIT (divClass(dec,
      // bot) → ⊤ silencieux, str absorbe le ⊤ en STRING et contourne le filet WarnTop) —
      // la 7ᵉ sœur na. Un décimal n'est jamais na (A11) ⇒ l'opérande na est gaté, miroir R32.
      const argRepr = (i: number): 'dec' | 'other' | 'na' | 'opaque' => {
        const k = A(i)?.kind;
        if (k === undefined || k.k === 'top') return 'opaque';
        if (k.k === 'bot') return 'na';
        return (k.k === 'lit' || k.k === 'dim') && k.repr.r === 'decimal' ? 'dec' : 'other';
      };
      if (argRepr(0) === 'na') { this.err('ErrArg', args[0]?.value ?? at, `decimal.${name} : opérande na — un décimal est un scalaire par-run (jamais na) en ANALYSE (A11)`); return r; }
      if (argRepr(0) === 'other') { this.err('ErrArg', args[0]?.value ?? at, `decimal.${name} attend un décimal (toDecimal d’abord)`); return r; }
      if (name === 'div' && argRepr(1) === 'na') { this.err('ErrArg', args[1]?.value ?? at, 'decimal.div : opérande na — un décimal est un scalaire par-run (jamais na) en ANALYSE (A11)'); return r; }
      if (name === 'div' && argRepr(1) === 'other') { this.err('ErrArg', args[1]?.value ?? at, 'decimal.div attend un décimal (toDecimal d’abord)'); return r; }
      // R88-Z2 : le RÉSULTAT ⊤ d'un decimal.div à DEUX opérandes décimaux VALIDES (le mélange
      // est dans les ACTIFS/dimensions, pas les args) — le `/` BINAIRE le diagnostique au site
      // (:3010) mais le builtin le rendait ⊤ SILENCIEUX : `str(decimal.div(BTC-USD, ETH-EUR))`
      // compilait 0-diagnostic (str/{p:any} blanchit le ⊤ — la classe R39/R40-Z6, réapparue
      // pour le non-sens inter-actifs décimal). Le commentaire :5579 « ⊤ = déjà diagnostiqué »
      // ne valait que pour un ARG ⊤ (opaque, sauté ici) — un ⊤ PRODUIT par divClass ne l'est
      // pas. Miroir exact du `/` binaire (message :3010).
      if (name === 'div' && r.kind.k === 'top' && argRepr(0) === 'dec' && argRepr(1) === 'dec') {
        this.err('ErrDim', at, `${showKind(A(0)?.kind ?? TOP)} / ${showKind(A(1)?.kind ?? TOP)} : opération dimensionnellement indéfinie (actifs/dimensions inconciliables)`);
        return r;
      }
      const a0 = argDec(0);
      if (a0 === undefined) return r;
      const sc = scaleAt(name === 'div' ? 2 : 1);
      if (sc === undefined) return badScale(name === 'div' ? 'decimal.div' : 'decimal.round', name === 'div' ? 2 : 1); // R13-Z6
      if (name === 'round') {
        const x = rescale(a0, sc);
        if (x === null) return ovf('dépassement à l’arrondi');
        return { ...r, dec: x, decVal: toF64(x) };
      }
      const b0 = argDec(1);
      if (b0 === undefined) return r; // diviseur non-const : pas foldable ici (la sig/le dag gardent)
      const x = divDec(a0, b0, sc);
      if (x === null) return ovf(b0.unscaled === 0n ? 'division par zéro' : 'dépassement à la division');
      return { ...r, dec: x, decVal: toF64(x) };
    }
    return r;
  }

  /** D16 helper : rejette le premier argument étiqueté sur les routes à liaison
   * POSITIONNELLE qui s'atteignent MALGRÉ le gate d'entrée de call() — soit parce
   * qu'elles gagnent sur un def homonyme laissé-passer (containerCall/treeCall/dequeCall
   * D7, count-1-arg D4), soit par délégation interne (tableVerb → applySig). */
  private rejectLabeledArgs(what: string, args: Arg[]): Synth | null {
    const lab = args.find((a) => a.label !== null);
    if (lab === undefined) return null;
    return this.err('ErrArg', lab, `étiquette « ${lab.label} » sur « ${what} » : liaison POSITIONNELLE (builtin/méthode) — l'étiquette serait avalée`);
  }

  /** #8 PURGE F1/F2 (§3c-6) : pare-feu live d'un opérande DÉJÀ synthétisé (récepteur de
   * container/verbe, a0 stat) — REJECT-ALL fail-closed. `live` est un FLAG PUR (≠ maybeNa qui
   * ride une valeur représentable) : toute route DÉDIÉE hors applySig/combineBinary qui
   * fabrique des Synth FRAIS blanchissait le taint (containers, mat/fin/stat/dist, verbes-
   * table…) et le #8.2 ne peut PAS re-dériver un flag droppé (il ne fait que le PORTER).
   * Rend le Synth d'erreur (poison — l'anti-cascade des appelants s'applique), ou null. */
  private liveGate(op: string, v: Synth, at: { from: number; to: number }): Synth | null {
    if (!v.poison && v.live) {
      return this.err('ErrFirewall', at, `un signal live() (en formation) ne peut pas entrer « ${op} » — ce serait le REPAINT (§3.2.5) ; tag le RÉSULTAT : live(${op}(…)) si le confirmé-jusqu'à-formante est voulu`);
    }
    return null;
  }

  /** #8 PURGE F1/F2 : synthèse d'un ARG VALEUR d'une route d'analyse dédiée + pare-feu live —
   * remplace `this.synthExpr(a.value, env)` site-à-site dans containers/ctors donneurs/
   * mat/fin/stat/dist/opt/econ/geom/layout/verbes-table/agg (rejet à l'ENTRÉE : un container
   * ne CONTIENT jamais de live ⇒ les lectures sont saines par construction ; le récepteur
   * garde sa ceinture liveGate). Poison rendu par err() ⇒ les checks .poison existants font
   * l'anti-cascade tels quels. */
  private synthArgFw(op: string, value: Expr, at: { from: number; to: number }, env: Env): Synth {
    const v = this.synthExpr(value, env);
    return this.liveGate(op, v, at) ?? v;
  }

  /** #8 PURGE F1/F2 : jumeau lambda de synthArgFw — le CORPS d'une lambda de ces routes qui
   * livre du live() dans l'accumulation/la fenêtre/la clé = la même faute que l'arg direct
   * (miroir du guard lambda d'applySig). Les callbacks de foldAccFixpoint court-circuitent
   * sur poison AVANT la sonde/la re-passe ⇒ jamais de diagnostic dupliqué. */
  /** rc1 F-4 + rc3 F-1/F-2/F-3 : la graine d'un agg.* du prélude est CONTRACTUELLE
   * (D-C4/ST10) — LE check unique de tous les accumulateurs (vec.fold/scan/loop via
   * accJoin ; deque.fold ; Map/Set.fold ; tree.scanDown ; table foldAgg ; stateful).
   * Refus du PROUVABLE seul, PAR FAMILLE (rc3 F-3) : les réducteurs à bootstrap na
   * (lowest/highest/first/last) refusent un LITTÉRAL numérique — la graine gagnerait le
   * fold en silence ; sum/count refusent le na-LITTÉRAL (absorbant : chaque pas rend na),
   * mais un offset numérique littéral est LÉGAL (fold(v, 10, agg.sum) = somme + 10).
   * Un sel (rc3 F-2) n'est refusé que si la graine est fausse pour TOUTES ses feuilles ;
   * une feuille opaque (lam / non-agg) rend le tout inprouvable — silence. Une graine
   * CALCULÉE (pas de cv, pas bot) passe toujours. */
  private aggSeedError(fv: FnVal | undefined, seedS: Synth | undefined, verb: string, at: { from: number; to: number }): Synth | null {
    if (fv === undefined || seedS === undefined) return null;
    const leaves: FnVal[] = [];
    const walk = (v: FnVal): void => { if (v.fk === 'sel') { walk(v.t); walk(v.f); } else leaves.push(v); };
    walk(fv);
    const hits: Array<{ m: string; want: number | 'na' }> = [];
    for (const leaf of leaves) {
      if (leaf.fk !== 'def') return null;
      const m = stdlibNsMembers('agg').find((mm) => leaf.def === stdlibLookup('agg', mm)?.def);
      const want = m !== undefined ? stdlibAggSeedOf(m) : undefined;
      if (m === undefined || want === undefined) return null;
      hits.push({ m, want });
    }
    if (hits.length === 0) return null;
    const isNaLit = seedS.kind.k === 'bot';
    const isNumLit = !isNaLit && seedS.cv !== undefined;
    const wrongFor = (w: number | 'na'): boolean => (w === 'na' ? isNumLit : isNaLit);
    if (!hits.every((h) => wrongFor(h.want))) return null;
    const uniqM = [...new Set(hits.map((h) => `agg.${h.m}`))].join(' / ');
    const uniqW = [...new Set(hits.map((h) => String(h.want)))].join(' / ');
    return this.err('ErrArg', at, `« ${uniqM} » attend sa graine documentée ${uniqW} — reçu ${isNaLit ? 'na (ABSORBANT : chaque pas rendrait na)' : seedS.cv} (la graine est le contrat du fold, D-C4 : les gardes du corps la supposent) ; écris ${verb}(…, ${uniqW}, agg.${hits[0].m})`);
  }

  private lambdaArgFw(op: string, a: Arg, spec: { arity: number; binds: Array<{ arg: number; el?: boolean }> }, priorArgs: Synth[], env: Env, flexOut?: { arity: 1 | 2; fv?: FnVal }): Synth {
    const v = this.lambdaArg(a, spec, priorArgs, env, flexOut);
    if (!v.poison && v.live) {
      return this.err('ErrFirewall', a, `le corps de la lambda de « ${op} » livre un signal live() (en formation) dans l'analyse — ce serait le REPAINT (§3.2.5) ; tag le RÉSULTAT : live(${op}(…)) si le confirmé-jusqu'à-formante est voulu`);
    }
    return v;
  }

  private applySig(name: string, sig: Sig, args: Arg[], e: { from: number; to: number }, env: Env, pre0?: Synth): Synth {
    const labErr = this.rejectLabeledArgs(name, args);
    if (labErr !== null) return labErr; // D16 (count-1-arg def-exclu, délégation tableVerb)
    // D17bis : la PÉRIODE ABSENTE d'un builtin à défaut câblé (PERIOD_DEFAULTS, position 1)
    // compte dans maxLen — le manifeste/loader-gate voit la fenêtre RÉELLE du lowering.
    if (PERIOD_DEFAULTS[name] !== undefined && args.length < 2) this.trackLen(PERIOD_DEFAULTS[name]);
    // pre0 : le récepteur DÉJÀ synthétisé (routage par-forme des noms partagés table/vec,
    // S3 — `t.where(m)` : tableVerb synthétise UNE fois puis délègue ici sans re-diagnostic)
    const diag0 = this.diagnostics.length; // rc3 F-5 rév. b-18 F-2 / c-4 F-2 : les SONDES émettent puis TRONQUENT diagnostics (8337/8518/6190/8718) — un compteur monotone comptait leurs FANTÔMES et taisait la borne sur des programmes légaux (F1 + silence éditeur). Le slice SURVIVANT ne compte que les vraies fautes.
    const vals: Synth[] = [];
    let alpha: Kind | null = null;
    let bad = false; // un contrôle de paramètre en échec poisonne le résultat (anti-cascade §3.2.5)
    let flexArity: 1 | 2 = 1; // c.3 M9 : l'arité RÉSOLUE d'une position [1, 2] (sortBy/topK) — 2 = comparateur
    let flexFv: FnVal | undefined; // c.3 M10 : la VALEUR-comparateur sondée (route probe) — la gate N_CMP_MAX épargne ce qui NORMALISE en clés (D-C3-bis)
    const required = sig.params.filter((p) => !p.opt).length;
    if (args.length < required || args.length > sig.params.length) {
      this.err('ErrArg', e, `« ${name} » attend ${required}${sig.params.length !== required ? `–${sig.params.length}` : ''} argument(s), reçu ${args.length}`);
      bad = true;
    }
    for (let i = 0; i < args.length && i < sig.params.length; i++) {
      const p = sig.params[i];
      const a = args[i];
      if (p.p === 'lambda') {
        const flexOut = typeof p.arity !== 'number' || (sig.accJoin === true && i === 2) ? { arity: 1 as 1 | 2, fv: undefined as FnVal | undefined } : undefined; // c.3 ; accJoin i=2 (rc1 F-4) : capturer le réducteur pour le check graine
        const lv = this.lambdaArg(a, p, vals, env, flexOut);
        if (flexOut !== undefined) { flexArity = flexOut.arity; flexFv = flexOut.fv; }
        // #8 pare-feu (T7-item8 §3c-1) : le CORPS d'une lambda de kernel qui livre du live()
        // dans l'accumulation/la fenêtre (fold/loop/vec.map/…) = la même faute que l'arg
        // direct (fail-closed — sinon `fold(x, n, (a, v) -> a + live(close))` lavait le taint).
        if (!lv.poison && lv.live) {
          return this.err('ErrFirewall', a, `le corps de la lambda de « ${name} » livre un signal live() (en formation) dans le kernel — ce serait le REPAINT (§3.2.5) ; tag le RÉSULTAT : live(${name}(…)) si le confirmé-jusqu'à-formante est voulu`);
        }
        // R77-Z2 : le RET d'un lambda d'appel est TOUJOURS figé par la famille (el de map/zip,
        // join de fold/scan/loop, clé de sortBy/topK, el d'update) — un pending y perdrait
        // son canal (mesure OU tag prix) en silence : mêmes gates que l'admission α
        if (!lv.poison && lv.kind.k !== 'bot') {
          const pendL = this.measPendingOf(lv);
          const ppL = pendL ? null : this.pxPendingOf(lv);
          if (pendL) { this.errMeasPending(a, pendL.lam); bad = true; }
          else if (ppL) { this.errPxPending(a, ppL); bad = true; }
        }
        vals.push(lv);
        continue;
      }
      const v = i === 0 && pre0 !== undefined ? pre0 : this.synthExpr(a.value, env); // pre0 : receveur déjà synthétisé (S1)
      vals.push(v);
      if (v.poison) continue;
      // #8 pare-feu (T7-item8 §3c-1) : AUCUN kernel nommé ne lit une valeur « en formation » —
      // TOUS les args de TOUS les kernels applySig, ZÉRO whitelist pointwise v1 (abs(live(x))
      // se réécrit live(abs(x))) ; un kernel lit l'historique ⇒ un arg live = REPAINT. AVANT
      // le shortcut bot (live(na) rejeté aussi — fail-closed).
      if (v.live) {
        return this.err('ErrFirewall', a, `un signal live() (en formation) ne peut pas entrer « ${name} » qui lit l'historique — ce serait le REPAINT (§3.2.5) ; tag le RÉSULTAT : live(${name}(…)) si le confirmé-jusqu'à-formante est voulu`);
      }
      if (v.kind.k === 'bot') {
        if (p.p === 'alpha') alpha = alpha ?? BOT; // ema(na, n) → ⊥ (na-preserving, A8)
        continue;
      }
      switch (p.p) {
        case 'alpha': {
          const pend = this.measPendingOf(v);
          const ppA = pend ? null : this.pxPendingOf(v); // R75-Z2 : jumeau prix taggé (ρ(α) quantity figerait le tag)
          if (pend) {
            this.errMeasPending(a, pend.lam); // A14 §4 : un pending n'entre dans aucune famille
            bad = true;
          } else if (ppA) {
            this.errPxPending(a, ppA);
            bad = true;
          } else if (leq(v.kind, QUANTITY) === false && !measOfKind(v.kind)) {
            // A14 §2 : l'admission α d'une mesure court sur l'axe DIMENSION (num ≤ quantity)
            // par-axe — les POINTS affines restent admissibles EN SYNTHÈSE (le tag est
            // PRÉSERVÉ sur ρ(α), jamais coercé) bien que ≤ les exclue du tier bare-num
            this.err('ErrArg', a, `« ${name} » attend un scalaire (α ≤ quantity) — reçu ${showKind(v.kind)}`);
            bad = true;
          } else {
            alpha = alpha ? join(alpha, v.kind) : v.kind;
          }
          break;
        }
        case 'count': {
          // R5-Z3 : le check de KIND de litNat, SANS borne de valeur ni trackLen (voir ParamSpec).
          // R25-Z6 : un lit·DÉCIMAL court-circuitait `k !== 'lit'` (motif partagé par les cases
          // sœurs count/dscale/litNat) — ICI : mort tardive au lowering (vif) et accept
          // SILENCIEUX (bind mort) ; la gate vit à l'INFER (doctrine), la ceinture topK du
          // lowering reste. `dscale` n'a PAS de gate équivalente : le CONST exigé de decFold
          // meurt déjà à l'infer (sondé vif+mort sur les 3 users) ; `cap` idem (pas de cv).
          if (isDecKind(v.kind)) {
            this.err('ErrArg', a, `« ${name} » attend un compteur entier — reçu ${showKind(v.kind)} : un décimal n’est pas un compteur (A11), convertir avec toFloat`);
            bad = true;
          } else if (v.kind.k !== 'lit' && leq(v.kind, NUM) === false) {
            this.err('ErrArg', a, `« ${name} » attend un compteur numérique — reçu ${showKind(v.kind)}`);
            bad = true;
          } else this.warnOrdinalStrip(a, v.kind, 'un compteur'); // A14-R8 §2 (miroir dscale)
          break;
        }
        case 'dscale': {
          // R14-Z6 : le check de KIND de litNat, SANS trackLen ni borne-longueur (cf. ParamSpec).
          if (v.kind.k !== 'lit' && leq(v.kind, NUM) === false) {
            this.err('ErrArg', a, `« ${name} » attend un scale décimal (entier 0..38) — reçu ${showKind(v.kind)}`);
            bad = true;
          } else this.warnOrdinalStrip(a, v.kind, 'un scale décimal'); // A14-R6 §2
          break;
        }
        case 'litNat': {
          const n = v.cvMax ?? v.cv;
          // R25-Z6 : un lit·DÉCIMAL court-circuitait `k !== 'lit'` ET la borne (pas de cv) —
          // les 18 builtins litNat acceptaient `sma(close, 3d)` à l'infer puis mouraient au
          // lowering (« ni const ni input », mensonger : 3d EST une const) ; en bind MORT le
          // programme compilait 0-diagnostic. Un décimal est une VALEUR par-run (A11), pas
          // une longueur. Couvre aussi le knob `input(3d)` (kind décimal const-foldé).
          if (isDecKind(v.kind)) {
            this.err('ErrArg', a, `« ${name} » attend une longueur entière — reçu ${showKind(v.kind)} : un décimal n’est pas une longueur (A11), convertir avec toFloat`);
            bad = true;
          // A14 : une longueur/période est un COMPTE nu — jamais une mesure (unit.m(14)
          // serait silencieusement lue 14 via le tier ≤lossy + son cv)
          } else if (measOfKind(v.kind)) {
            this.err('ErrDim', a, `« ${name} » attend une longueur NUE (un compte) — reçu ${showKind(v.kind)} (meas.value si le nombre est voulu)`);
            bad = true;
          } else if (n !== undefined && (n < 0 || n > this.nMax)) {
            this.err('ErrTotal', a, `longueur ${n} hors bornes (0..N_max=${this.nMax})`);
            bad = true;
          } else if (v.kind.k !== 'lit' && leq(v.kind, NUM) === false) {
            this.err('ErrArg', a, `« ${name} » attend une longueur numérique — reçu ${showKind(v.kind)}`);
            bad = true;
          }
          // N_max dynamique + P2.5 : un knob de longueur NON borné (pas de hi ⇒ n undefined) a pour
          // plafond RÉEL implicitLenHi(def, lo) — l'allocation wasm est `effHi ?? nMax` (resolveDag) et
          // effHi est TOUJOURS défini pour un slot de longueur post-P2.5 ; lenHiImplicit (posé au site
          // input) le miroite. Le fallback nMax ne reste que pour un litNat non-input non-const (rejeté
          // en aval par dag.periodArg — conservateur). Sans tracking, maxLen=0 laisserait le pack charger
          // au navigateur puis échouer à l'instanciation (le finding que le loader-gate promettait d'éviter).
          // CEIL (P3bis-A obs 2, pré-existant) : un hi déclaré FRACTIONNAIRE légal (`input(20, 5..200.5)`)
          // donnait maxLen=200.5 — or l'allocation réelle est ⌈hi⌉ (« allocate the range hi, arrondi
          // sup », resolveDag/buildLayout) ET manifest.ts exige un maxLen ENTIER (le pack se
          // construisait puis était INVALIDÉ au chargement). ⌈·⌉ aligne maxLen sur l'allocation.
          this.trackLen(Math.ceil(n ?? v.lenHiImplicit ?? this.nMax));
          break;
        }
        case 'off': {
          // S1 : offset const ≥ 0 (at de vec.slice) — patron `cap` sans >0 ni trackLen
          if (v.kind.k !== 'lit') {
            this.err('ErrArg', a, `« ${name} » attend un offset const-foldé (at:lit) — reçu ${showKind(v.kind)}`);
            bad = true;
            break;
          }
          const off = v.cvMax ?? v.cv;
          if (off === undefined || !Number.isInteger(off) || off < 0 || off > this.nMax) {
            this.err('ErrTotal', a, `offset invalide — entier 0 ≤ at ≤ N_max (${this.nMax}), const-foldé`);
            bad = true;
          }
          break; // PAS de trackLen (un offset n'alloue rien)
        }
        case 'cap': {
          if (v.kind.k !== 'lit') {
            this.err('ErrArg', a, `une capacité est un littéral const-foldé (n:lit, §3.2.3 [Window]/[VecFill]) — reçu ${showKind(v.kind)}`);
            bad = true;
            break;
          }
          const n = v.cvMax ?? v.cv;
          if (n === undefined) {
            this.err('ErrTotal', a, `« ${name} » alloue de la mémoire : capacité const-foldée exigée (un input doit porter une plage bornée lo..hi, §3.2.4c)`);
            bad = true;
          } else if (n <= 0 || !Number.isFinite(n) || !Number.isInteger(n)) {
            this.err('ErrTotal', a, 'capacité invalide — 0 < N ≤ N_max, entière et const-foldée (§3.2.3 [Window]/[VecFill])');
            bad = true;
          } else if (n > this.nMax) {
            this.err('ErrTotal', a, `capacité ${n} > N_max (${this.nMax}) — réduire la fenêtre ou découper le calcul (§3.2.7)`);
            bad = true;
          }
          this.trackLen(n);
          break;
        }
        case 'kind': {
          const t = leq(v.kind, p.kind);
          if (t === false) {
            if (!this.errPointAtBareNum(a, v, p.kind)) this.err('ErrArg', a, `« ${name} » attend ${showKind(p.kind)} — reçu ${showKind(v.kind)}`); // A14-R3 spec §2
            bad = true;
          } else if (t === 'lossy') this.warn('WarnLossy', a, `coercition avec perte vers ${showKind(p.kind)}${measOfKind(v.kind) ? ' — strip explicite via meas.value/meas.valueIn' : ''}`);
          break;
        }
        case 'ordIdx': {
          // R26-Z6 : voir ParamSpec — gate DEC-ONLY, miroir de la sœur READ v[i] (« ordinal
          // (num) », :1795). Le belt notBundle du lowering garde le reste du domaine ; ici on
          // tue le bind-mort/knob 0-diagnostic RUNNABLE d'un programme ill-typé.
          // R79-Z2 : le DEC-only n'était PAS le miroir complet — la sœur READ rejette TOUT
          // non-num (leq NUM) quand l'INDEX d'écriture (setAt/update) acceptait pendings
          // (les 2 canaux — la seule sortie kinds-only restante de l'invariant R78) ET
          // scalaires dimensionnés, 0-diagnostic RUNNABLE (le belt ne rejette pas : l'index
          // tronque, OOB = no-op). Miroir intégral : pendings nommés d'abord (pattern α),
          // clause dec inchangée, puis le prédicat leq-NUM EXACT du READ.
          const pendO = this.measPendingOf(v);
          const ppO = pendO ? null : this.pxPendingOf(v);
          if (pendO) {
            this.errMeasPending(a, pendO.lam);
            bad = true;
          } else if (ppO) {
            this.errPxPending(a, ppO);
            bad = true;
          } else if (isDecKind(v.kind)) {
            this.err('ErrArg', a, `l’indice d’un vec est ordinal (num) — reçu ${showKind(v.kind)} : un décimal n’est pas un indice (A11), convertir avec toFloat`);
            bad = true;
          } else if (leq(v.kind, NUM) === false) {
            this.err('ErrArg', a, `l’indice d’un vec est ordinal (num) — reçu ${showKind(v.kind)}`);
            bad = true;
          } else this.warnOrdinalStrip(a, v.kind, `l'indice d'un vec`); // A14-R8 §2 (miroir dscale — R6 s'était arrêté à dscale ; le mur pinné-dim ne couvre que les vecs à élément DIMENSIONNÉ, un vec sans-dim strippait muet)
          break;
        }
        case 'any': {
          // P1-a fns (R5 F-2) : le slot 'any' ne JOINT rien — le « filet générique »
          // (join → ⊤) ne s'y déclenche jamais : une valeur-FONCTION y passait MUETTE
          // (str(f)/fmt.num(f)/is_na(f)/vec.push(v, f)…) pendant que les frères refusaient.
          // La MÊME classe que la ceinture pending ci-dessous, le même remède : gate au slot.
          if (carriesFn(v) && !v.poison) {
            if (v.fnFields !== undefined) this.err('ErrArg', a, configRefusalMsg(v.fnFields, `« ${name} »`));
            else this.err('ErrArg', a, `« ${name} » : une valeur-FONCTION n'est pas une donnée (fns §7.2) — l'appliquer d'abord : f(…)`);
            // R8 F-2 : le refus POISONNE l'entrée de vals — les binds el/seed des lambdas
            // AVAL lisent priorArgs : sans le poison, le fallback el (source pas-un-vec)
            // liait le param en kind fn SANS .fn (I1 rompu) → sel sans valeur → TypeError
            // à l'apply (inferProgram ET analyze() levaient), et la cascade « lié à une
            // DONNÉE (fn) » auto-contradictoire parlait par-dessus la cause (anti-cascade).
            vals[vals.length - 1] = { ...v, poison: true };
            bad = true;
            break;
          }
          // R77-Z2 : « un pending n'entre dans AUCUNE famille » (A14 §4) valait pour α mais
          // JAMAIS pour les slots 'any' — toFloat/vec.fill/push/fold-seed/loop-seed (et même
          // is_na/str/norm) figeaient un pending (mesure OU prix taggé) en silence : les deux
          // canaux se lavaient par n'importe quel appel. Miroir exact du gate α.
          const pendY = this.measPendingOf(v);
          const ppY = pendY ? null : this.pxPendingOf(v);
          if (pendY) { this.errMeasPending(a, pendY.lam); bad = true; }
          else if (ppY) { this.errPxPending(a, ppY); bad = true; }
          break;
        }
      }
    }
    // A14 §6 : fmt.meas exige une MESURE (le rendu lit le tag — un nu n'a pas de symbole)
    if (name === 'meas' && vals[0] && !vals[0].poison && vals[0].kind.k !== 'bot' && !measOfKind(vals[0].kind)) {
      return this.err('ErrArg', e, `fmt.meas s'applique à une mesure (meas[u]) — reçu ${showKind(vals[0].kind)} (fmt.num pour un nombre nu)`);
    }
    const measHook = this.measMathHook(name, sig, alpha, vals, e);
    if (measHook === 'err') return synth(TOP, { poison: true }); // diagnostic déjà émis
    // R89-Z2 (ruling owner) + R98-Z2 : jumeau du gate d'identité MESURE (measMathHook) — la famille
    // d'ORDRE (min/max/clamp) EFFECTUE la comparaison `a<b?a:b`, donc gate [CmpOrd] COMPLET (actif +
    // dimension + affine point/delta + kind) comme cmpOrd/`>`, jamais l'élargissement silencieux du
    // join (min(BTC-USD, ETH-EUR) choisissait le mauvais élément ; min(high, high-low) rendait le
    // range mal-typé price — preuves FOO-JPY / point-vs-delta).
    if (this.orderAlphaMismatch(name, sig, vals, e)) return synth(TOP, { poison: true }); // diagnostic émis
    if (this.assetAtan2Mismatch(name, vals, e)) return synth(TOP, { poison: true }); // R90-Z2 : diagnostic émis
    // R114-Z2 : réducteurs HO à accumulateur (loop / vec.fold / vec.scan) — leur ret joignait
    // seed⊔corps au niveau KIND (`join` brut) : le point⊔delta same-actif s'effaçait en quantity
    // NU, droppant l'actif que joinBranches porte depuis R113 — le ± aval fuyait le cross-actif
    // (l'asymétrie que R40 documentait déjà). Délégation à joinBranches (UNE source de vérité) ;
    // les filets R40/R41 ci-dessous restent pour les AUTRES sigs à lambda. Même scope que R40 :
    // skip si un arg est déjà ⊤/diagnostiqué (bad).
    // T1 (T-K1, conformité item 4) : le `until` de loop rend un SIGNAL (état)->signal —
    // spec gelée §3.5. Gaté ICI (le seul sig accJoin à 4e lambda) : sans gate, un until
    // num serait avalé (le ret l'ignore) et le dag sélectionnerait sur un non-booléen.
    if (name === 'loop' && vals[3] !== undefined && !bad) {
      const uk = vals[3].kind;
      if (uk.k !== 'bot' && vals[3].poison !== true && leq(uk, SIGNAL) !== 'safe') {
        return this.err('ErrArg', e, `until de loop : (état) -> signal exigé (pré-test §3.5 — l'état au 1er until-vrai) — l'until rend ${showKind(uk)}`);
      }
    }
    // R12 phase-finale (finding MED sur consigné-1) : pow à exposant NÉGATIF const sur un
    // dim ASSET-taggé fabriquait le réciproque taggé qu'OQ-AC1 (MAJOR, item 28e) grave
    // IRREPRÉSENTABLE (« aucune arête lit÷price » — le jumeau 1.0/price est ErrDim) ; le
    // label P⁻ⁿ[asset] entrait dans la règle de rôle fx (aveugle à l'exposant) et deux
    // valeurs différentes portaient le MÊME label (facteur bu/be silencieux, 5 moteurs
    // d'accord). MÊME verdict que le jumeau ÷. Le ride pré-consigné-1 (1/price étiqueté
    // price[asset]) était l'autre mensonge — ErrDim est le seul verdict honnête.
    if (name === 'pow' && vals[0] !== undefined && vals[0].kind.k === 'dim' && vals[0].kind.asset !== undefined && !bad) {
      const kneg = vals[1]?.cv;
      if (kneg !== undefined && kneg < 0 && vals[1]?.poison !== true) {
        return this.err('ErrDim', e, `pow(price[actif], k < 0) fabriquerait un réciproque TAGGÉ — irreprésentable (OQ-AC1, même verdict que 1.0 ÷ price) ; passer par un ratio (a/b) ou effacer via math.log`);
      }
    }
    // b32-F-1/F-2 ≡ c18-F-1 : le gate RÉCEPTEUR au POST-PASS d'applySig — UNE vérité
    // pour les TROIS routes (qualifiée vec.where(…), UFCS v.where(…), forme NUE via la
    // délégation tableVerb) là où le dag n'a qu'UN point (vecElems). Posé APRÈS la
    // synthèse des args : leurs causes SURVIVENT (le gate v17 au point de délégation
    // faisait `return` AVANT applySig — 306 causes d'arguments avalées, 48 badges
    // pare-feu compris). topK couvert (l'asymétrie sortBy-gaté/topK-muet de v17 morte) ;
    // PAS de garde !bad : la cause du récepteur ET celles des args parlent ensemble
    // (zz8+récepteur = 2 causes) — SAUF si un arg refuse FATALEMENT en amont du
    // post-pass (firewall d'une lambda : SA cause parle seule, jamais l'inverse).
    // Ceinture d'ÉLÉMENTS du même site dag (b32-F-2) : les verbes du CONTRAT exigent des
    // éléments scalaires — map/fold gardent leurs éléments-bundle LÉGAUX (projection).
    if ((name === 'where' || name === 'sortBy' || name === 'topK' || name === 'slice') && vals[0] !== undefined
      && vecReceiverGateWillSpeak(vals[0])) { // b35-F-1 rév. b40-F-1 : la condition COMPLÈTE partagée (poison compris) — le skip du funnel lit LA MÊME (accord par construction)
      const rk = vals[0].kind;
      if (rk.k !== 'vec' && rk.k !== 'top' && rk.k !== 'bot') {
        // b32-F-5(i) : le remède nomme le REÇU — « projeter un champ » d'un Deque était
        // menteur (classe ST12) ; un container se convertit (toVec), un record se projette.
        const remede = rk.k === 'deque' || rk.k === 'map' || rk.k === 'set' || rk.k === 'tree'
          ? ' — un container se convertit d\'abord (toVec)' : ' — record/kernel = projeter un champ';
        return this.err('ErrArg', e, `vec.${name} attend un vec (littéral / window / map)${remede} (reçu ${showKind(rk)})`);
      }
      if (rk.k === 'vec' && isBundleKind(rk.el)) {
        // c19-F-2 rév. c21-F-6 : le message NOMME le reçu et le remède est JOUABLE par
        // sorte — record = projection ; VARIANT nommé (« CONTAINER/vec » était
        // trompeur : on ne « reste hors tranche » pas pareil — matcher d'abord) ; le
        // reste (vec/containers) hors tranche.
        const remEl = rk.el.k === 'record' ? ' — un vec de records se projette d\'abord (map(v, (r) -> r.champ))'
          : rk.el.k === 'variant' ? ' — un élément VARIANT reste hors tranche vec (matcher/projeter sa charge d\'abord)'
          : ' — un élément CONTAINER/vec reste hors tranche vec';
        return this.err('ErrArg', e, `vec.${name} : éléments SCALAIRES exigés dans la tranche (reçu vec<${showKind(rk.el)}>)${remEl}`);
      }
      if (rk.k === 'vec' && isDecKind(rk.el)) {
        return this.err('ErrArg', e, `vec.${name} sur des éléments décimaux — convertir avec toFloat (A11)`);
      }
    }
    // T6 (conformité items 7/22) : la CLÉ de vec.sortBy/topK n'admet PAS le trio
    // catégoriel A12 (string/dir/color — hors [CmpOrd]) : la route TABLE rejetait déjà
    // (rowKey §3.4) quand la route vec ACCEPTAIT (dossier T6 : un sortBy à clé string
    // passait l'infer puis mourait au lowering en unsup générique sans remède). Prédicat
    // DÉLIBÉRÉMENT plus étroit que cmpOrd plein : le tri numérique MIXTE (join quantity —
    // `[close, volume]`) est SCELLÉ légal (goldens D4 §6/§7 — la routine d'ordre épinglée
    // est totale sur f64+na). string : l'ordre est un fait de STRUCTURE (code-point,
    // i18n §5), jamais l'opérateur — le remède est Map/Set.
    // c15-F-5 (amende « les BUNDLES gardent leur unsup de lowering » vec §7 F2) : la clé
    // BUNDLE (record/vec/variant) porte désormais son refus NOMMÉ ICI — miroir du
    // notBundle de lowering (texte verbatim dag `la clé de tri`), l'éditeur ondule, la
    // prod ne reçoit plus un [ErrUnsupported] générique. Périmètre = les sites du CONTRAT
    // de la tranche c (clé sortBy/topK, prédicat where, funnel) ; les voisins S1
    // (mask/setAt/update/push/findIndex/zip/scan) GARDENT la ceinture de lowering
    // (territoire collections scellé — consigné daté NOTES, sonde v15p2/p1).
    if ((name === 'sortBy' || name === 'topK') && flexArity !== 2 && vals[0] !== undefined && !vecReceiverGateWillSpeak(vals[0]) && vals[1] !== undefined && !bad) { // b36-F-1 (rem1) rév. b41-F-2 ≡ c27-F-2 : « je parle ssi le gate ne parle pas » = la condition COMPLÈTE (kind-only laissait « personne ne parle » sur poison∧parlant — la même faute de clé avait 2 verdicts selon l'orthographe by/nue)
      const kk = vals[1].kind;
      if (vals[1].poison !== true && (kk.k === 'string' || kk.k === 'dir' || kk.k === 'color')) {
        const hint = kk.k === 'string' ? ' ; ordre string = épinglé code-point (i18n §5) : passer par Map/Set' : '';
        // round T6-R3 F2 : le span vise la LAMBDA-CLÉ (args[1]) comme la route table
        // (rowKey souligne `a`) — pas l'appel entier dont le récepteur est sain.
        return this.err('ErrDim', args[1] ?? e, `${name} : la clé est un scalaire ORDONNÉ ([CmpOrd]) — reçu ${showKind(kk)} (§3.4 ; dir/string/couleur n'ont pas d'ordre, A12)${hint}`);
      }
      if (vals[1].poison !== true && isBundleKind(kk)) {
        return this.err('ErrDim', args[1] ?? e, `vec.${name} : la clé de tri doit être SCALAIRE (un bundle record/vec/variant se projette d'abord : map(v, (r) -> r.champ))`);
      }
      // c16-F-2 : le SECOND bras du même notBundle — le DÉCIMAL (A11), muet hier (20
      // cellules catalogue compris) ; texte verbatim du lowering.
      if (vals[1].poison !== true && isDecKind(kk)) {
        return this.err('ErrDim', args[1] ?? e, `vec.${name} : la clé de tri décimal — convertir avec toFloat (A11)`);
      }
    }
    // c15-F-5 (même classe, même vague) : le PRÉDICAT de vec.where — l'autre site où la
    // FORME est le contrat de la tranche c. Miroir verbatim du notBundle de lowering
    // (les DEUX bras, c16-F-2) + le bras STRING (c16-F-3 : le dag refuse « string dans
    // le dataflow » sans remède — le refus nommé vit ici ; dir est un scalaire NUMÉRIQUE,
    // nz le teste : LÉGAL au dag [VAL], jamais refusé ici — pas de sur-refus).
    if (name === 'where' && vals[0] !== undefined && !vecReceiverGateWillSpeak(vals[0]) && vals[1] !== undefined && !bad) { // b36-F-1 (rem1) rév. b41-F-2 ≡ c27-F-2 : la condition COMPLÈTE (miroir 8c — grep vecReceiverGateWillSpeak fait foi)
      const pk = vals[1].kind;
      if (vals[1].poison !== true && isBundleKind(pk)) {
        return this.err('ErrDim', args[1] ?? e, `vec.where : le prédicat de la lambda doit être SCALAIRE (un bundle record/vec/variant se projette d'abord : map(v, (r) -> r.champ))`);
      }
      if (vals[1].poison !== true && isDecKind(pk)) {
        return this.err('ErrDim', args[1] ?? e, `vec.where : le prédicat de la lambda décimal — convertir avec toFloat (A11)`);
      }
      if (vals[1].poison !== true && pk.k === 'string') {
        return this.err('ErrDim', args[1] ?? e, `vec.where : le prédicat de la lambda rend string — un prédicat est un scalaire TESTÉ nz (vrai ⇔ ≠ 0 et non-na) ; une chaîne n'a pas de vérité (i18n §5) : comparer via Map/Set`);
      }
      // c17-F-5b (ligne de partage JUSTIFIÉE, pas héritée de T6) : dir ET color sont
      // LÉGAUX ici — tous deux des valeurs NUMÉRIQUES au dag (dir ∈ {−1,0,+1}, color =
      // scalaire packé), nz les teste (VAL aux 2 étages, prouvé) ; string n'a AUCUNE
      // valeur dans le dataflow (le dag meurt infra). Le trio T6 vaut pour l'ORDRE
      // (une clé de tri), pas pour la VÉRITÉ (un prédicat) — refuser color serait un
      // SUR-refus. Cellule contrôle FN-C3-21.
    }
    // ── P1-c c.3 (M8/M10) : la forme COMPARATEUR de sortBy/topK — vals[1] est le RÉSULTAT
    //    du comparateur appliqué à (élément, élément) synthétiques (la sonde du funnel).
    //    Admission = ⇐ dir ({−1, 0, +1} runtime ; l'arête lit ≤ dir laisse passer le corps
    //    littéral `if a < b then -1 …` — order.asc s'écrit EXACTEMENT ainsi) + na (⊥ :
    //    comparateur-na ⇒ flat au runtime, total). Le lattice ne PORTE pas la valeur d'un
    //    lit (kinds.ts : {k:'lit', repr}) — la valeur vit dans Synth.cv quand elle est
    //    const : un littéral SEUL hors {−1, 0, +1} est refusé par cv ; un join de branches
    //    perd cv et s'admet par le kind (les éléments élargis num ferment le trou `a - b`).
    //    LES DEUX pièges, MÊME famille de refus : booléen (Java) et différence numérique (C
    //    — sous la sémantique pinnée, a−b=5 ne swappe pas : le laisser passer serait un tri
    //    FAUX muet). M10 : la forme comparateur INLINE le corps par paire de Batcher —
    //    borne dédiée MESURÉE N_CMP_MAX (la forme clé garde VEC_SORT_MAX ; gate à l'infer,
    //    ceinture miroir au lowering — doctrine R25-Z6).
    if ((name === 'sortBy' || name === 'topK') && flexArity === 2 && vals[0] !== undefined && vals[1] !== undefined && !bad) {
      const cs = vals[1];
      if (cs.poison !== true && cs.kind.k !== 'bot') {
        const dirMsg = (variante: string): Synth =>
          this.err('ErrDim', args[1] ?? e, `${name} : un comparateur rend un dir (−1/0/+1 — order.asc/order.desc, fns §3) ; ${variante}`);
        if (cs.kind.k === 'signal') return dirMsg("un booléen ne dit pas l'ÉGALITÉ");
        if (leq(cs.kind, DIR) !== 'safe') return dirMsg(`une différence numérique n'est pas un dir (reçu ${showKind(cs.kind)})`);
        if (cs.cv !== undefined && !Number.isNaN(cs.cv) && cs.cv !== -1 && cs.cv !== 0 && cs.cv !== 1) {
          return dirMsg(`le littéral ${cs.cv} n'en est pas un`);
        }
      }
      // M10 : la borne ne frappe que le réseau INLINÉ — un comparateur qui NORMALISE en
      // clés (asc/desc/by/byDesc/then/reverse du catalogue, D-C3-bis) prend le réseau
      // partagé et garde VEC_SORT_MAX (sans ce miroir-lite de M6, la gate refusait
      // `order.by` à n=32 en lui conseillant… order.by — la loi FN-C3-10 l'a attrapé).
      if (vals[0].kind.k === 'vec' && vals[0].kind.n > N_CMP_MAX && !this.diagnostics.some((d, i) => i >= diag0 && d.severity === 'error') // rc3 F-5 : un argument déjà en FAUTE (survivante) ne déclenche pas la borne (anti-cascade — le remède citait order.by… au programme qui l'utilise)
        && !(flexFv !== undefined && this.cmpNormalizesToKeys(flexFv))) {
        return this.err('ErrTotal', args[1] ?? e, `${name} : forme comparateur ≤ ${N_CMP_MAX} éléments (le corps s'inline par paire du réseau) — au-delà, la forme CLÉ (réseau partagé) : order.by/le catalogue passent à l'échelle (reçu ${vals[0].kind.n})`);
      }
    }
    // b-19 (signalé → payé) : la borne SŒUR — VEC_SORT_MAX (formes CLÉ ET cmp-normalisé)
    // n'avait AUCUN gate à l'inférence : infer clean, dag refuse, ÉDITEUR MUET (la classe
    // b-18 F-2 exacte, pré-campagne). Le miroir du refus dag parle ici, nommé, pour les
    // DEUX formes (le réseau inliné a sa borne N_CMP_MAX plus stricte ci-dessus).
    if ((name === 'sortBy' || name === 'topK') && !bad && vals[0] !== undefined
      && vals[0].kind.k === 'vec' && vals[0].kind.n > VEC_SORT_MAX
      && !this.diagnostics.some((d, i) => i >= diag0 && d.severity === 'error')) {
      return this.err('ErrTotal', args[0] ?? e, `${name} : tri borné à ${VEC_SORT_MAX} éléments (réseau §4.6.3) — reçu ${vals[0].kind.n} ; agrège avant de trier, ou réduis la fenêtre à une CONSTANTE ≤ ${VEC_SORT_MAX} (le n d'une window triée doit rester constant)`);
    }
    if (sig.accJoin && !bad) {
      const seedS = vals[1], bodyS0 = vals[2];
      // rc1 F-4 + rc3 : graine agg contractuelle — helper unique aggSeedError (le détail y vit)
      if (vals[2]?.poison !== true) {
        const segg = this.aggSeedError(flexFv, seedS, name, args[1] ?? e);
        if (segg !== null) return segg;
      }
      if (seedS !== undefined && bodyS0 !== undefined && seedS.kind.k !== 'top' && bodyS0.kind.k !== 'top') {
        // A14-R27 : le corps fut typé au tour de params à acc=seed — si le join ÉLARGIT le
        // kind (lit→point), re-typer le pas à acc:=jb jusqu'à stabilité (point-fixe §3.2.9 C ;
        // le gate ± kernel tire alors sur point+point, Σλ=2).
        const lp = sig.params[2];
        const { jb, body: bodyS } = lp !== undefined && lp.p === 'lambda' && args[2] !== undefined
          ? this.foldAccFixpoint(seedS, bodyS0, (acc) => {
              const pv = vals.slice();
              pv[1] = acc;
              return this.lambdaArg(args[2], lp, pv, env);
            }, e, `le seed et le corps de « ${name} »`)
          : { jb: this.joinBranches(seedS, bodyS0, e, `le seed et le corps de « ${name} »`), body: bodyS0 };
        if (sig.joinRet) {
          // slot EL d'un vec (vec.scan) : un pending PORTÉ (carry affine R113) ne peut pas être
          // figé dans un Kind d'élément (R113b) — rejet franc par les messagers standard.
          const mp = this.measPendingOf(jb);
          if (mp) return this.errMeasPending(e, mp.lam);
          const pp = this.pxPendingOf(jb);
          if (pp) return this.errPxPending(e, pp);
          const n = vals[0]?.kind.k === 'vec' ? (vals[0].kind as { n: number }).n : 0;
          return synth(vec(jb.kind, n), jb.poison === true || bodyS.poison === true || vals.some((v) => v?.poison) ? { poison: true } : {});
        }
        // résultat SCALAIRE (loop / vec.fold) : le Synth joinBranches PORTE le carry — le ± aval
        // gate le cross-actif et accumule le same-actif, exactement comme (high+low).
        return (vals.some((v) => v?.poison) || bodyS.poison === true) && jb.poison !== true ? { ...jb, poison: true } : jb;
      }
    }
    // A14-R31 : slot VALEUR des verbes d'écriture vec — écrire ≡ CONSTRUIRE : miroir exact
    // du join d'élément du LITTÉRAL (:2661-2690) — adoption lit, widen linéaire scellé §2,
    // point-⊤ NOMMÉ (§1.4), feuilles structurelles R116 (erasedTaggedLeafOf). Le ret
    // verbatim rendait le vec du receveur en droppant le kind écrit : tag MENTEUR (°F
    // écrit dans un vec °C lu 212 au lieu de 100 ; m dans km ×1000 — 5 moteurs d'accord,
    // 0 diagnostic). Les frères gataient déjà (List/with/Deque.pushBack/Map.insert) ;
    // R79-Z2 n'avait fermé que le slot INDEX. Le widen px scalaire same-actif (:2682 du
    // littéral) n'est PAS répliqué ici — jambe A9, borderline au sceau (strictement
    // meilleur que le mistag : l'el widen honnêtement en quantity, miroir [close, volume]).
    // (carve-outs SOUVERAINS, précédent R7 / loi deux-tiers R26-Z6 : une valeur DÉCIMALE ou
    // STRUCTURÉE (bundle) reste infer-clean — la famille frontière-de-plan meurt au belt
    // notBundle du lowering ; le hook ne juge que le SCALAIRE×SCALAIRE, l'axe meas est
    // scalaire par nature)
    if (sig.elWrite !== undefined && !bad) {
      const recvS = vals[0], vS = vals[sig.elWrite];
      if (recvS !== undefined && vS !== undefined && recvS.kind.k === 'vec' && vS.kind.k !== 'top'
        && isScalar(vS.kind) && (recvS.kind.el.k === 'bot' || isScalar(recvS.kind.el))
        && !isDecKind(vS.kind) && !isDecKind(recvS.kind.el)) {
        const el0 = recvS.kind.el;
        // Contreseing owner R4 (2026-07-24) — AMENDEMENT du contrat R31 « écrire = joindre » :
        // le join dégradait SANS top sur l'axe meas discordant (join(price, meas[m]) =
        // quantity, join(ratio, meas[m]) = num — tag/dim perdus en silence ; sur vec dim le
        // mur measMathHook masquait par accident avec le message momentum MENTEUR). L'axe
        // MESURE se gate comme au ± : tag identique exigé ; le LIT adopte (miroir §1.4) ;
        // bot adopte (vec vide) ; les axes non-meas gardent STRICTEMENT le join d'origine.
        {
          const vm = measOfKind(vS.kind);
          const em = measOfKind(el0);
          const adopts = (k: Kind) => k.k === 'lit' || k.k === 'bot';
          if ((vm !== null || em !== null) && !(vm !== null && em !== null && measTagEq(vm, em))
            && !adopts(vS.kind) && !adopts(el0)) {
            return this.err('ErrDim', e, `${name} : la valeur écrite (${showKind(vS.kind)}) et l'élément (${showKind(el0)}) diffèrent sur l'axe MESURE — écrire = joindre (R31) : même tag exigé ; meas.value/valueIn pour dénuder, unit.X pour taguer`);
          }
        }
        const el2 = join(el0, vS.kind);
        if (el2.k === 'top' && el0.k !== 'top') {
          return this.err('ErrDim', e, `la valeur écrite par « ${name} » (${showKind(vS.kind)}) doit se joindre à l'élément du vec (${showKind(el0)}) — kinds incompatibles ; convertir (toUnit / meas.value)`);
        }
        // (la marche des feuilles R116 du littéral est INATTEIGNABLE ici : scalaire×scalaire
        // ne joint jamais structurel — les écritures structurées vivent au belt du lowering)
        return synth(vec(el2, recvS.kind.n), vals.some((v) => v?.poison) ? { poison: true } : {});
      }
    }
    // R17 : keltner est le SEUL noyau qui ride l'actif de α sur son centre (ema(x)) tout en
    // mélangeant une composante SOURCELESS — la bande vaut mult·smma(trueRange), donc le
    // high/low/close du CHART (dag.ts §keltner : « l'atr lit TOUJOURS le vrai H/L/C »). Le ±
    // entre les deux est un ± cross-actif dès que α porte un autre actif que le chart, ce que
    // le jumeau écrit à la main REFUSE déjà (`ema(A,10) + 2.0*atr(10)` → ErrDim). Mesuré : la
    // demi-bande vaut 8.000000 quel que soit le taux EUR/USD, sous un label price[BTC,EUR] —
    // deux réponses sous une seule étiquette, pilotées par un taux absent du programme (forme
    // exacte du finding R16 sur blackScholes). Le mono-chart (α non taggé) reste CLEAN : tous
    // les opérandes y sont chart-dérivés. bollinger/envelopes/stdErrorBands ne sont PAS
    // concernés — leur dispersion se calcule sur x, pas sur le chart.
    if (name === 'keltner' && alpha !== null && this.isAssetMismatch(alpha, PRICE)) {
      return this.err('ErrDim', e, `keltner : le centre suit ${showKind(alpha)} mais la bande vient de l'ATR du CHART (high/low/close) — ACTIFS/DEVISES distincts, exactement comme « ema(x, n) + mult × atr(n) » écrit à la main ; tracer keltner du chart, ou ramener la série dans la devise du chart via × fx`);
    }
    // R17 : `emadaptive(x, y)` mêle ses DEUX arguments dans un ± par barre. Les tags meas
    // identiques sont déjà exigés (A14-R20), mais l'axe ACTIF ne l'était pas : mesuré,
    // `emadaptive(BTC-USD.close, BTC-EUR.close)` vaut 6.2e17 au taux 0.9 et 2.3e17 au taux 0.8
    // sous le label `price[BTC,USD]`, quand l'`ema` de référence vaut 108 — deux réponses sous
    // une seule étiquette, pilotées par un taux absent du programme (forme de F1/R16 et de
    // keltner). Même prédicat SSOT que ±/cmpOrd/cmpEq. Le mono-actif — dont l'exemple
    // DOCUMENTÉ `emadaptive(close, close)` — reste CLEAN par construction.
    // (`math.pow` porte un trou VOISIN mais distinct sur son EXPOSANT, qui n'a aucune porte
    // dimensionnelle ; NON traité — R118 a scellé pow, sa porte demande un descripteur de
    // paramètre neuf. Consigné pour instruction au round suivant.)
    // R18 : `math.pow(base, exposant)` — le ride R118 (jamais joindre base⊔exposant) est
    // INTACT et délibéré, mais il fait rider l'ACTIF de la base sur un résultat que
    // l'exposant a piloté. Mesuré : `math.pow(BTC-USD.close, ETH-USD.close)` rend
    // `price[BTC,USD]` et vaut 15418.0 avec les données ETH ×1.0, puis 124.2 avec ×0.5 —
    // ×124 sous une seule étiquette mono-actif, pilotée par un taux ABSENT du programme.
    // C'est la CLASSE payée quatre fois (blackScholes R16, keltner et emadaptive R17), pas
    // de l'hygiène dimensionnelle : le jumeau ± est ErrDim, et même le jumeau × dégrade
    // honnêtement en dim[P²][⊤base,USD]. Le gate ne touche PAS au ride — il refuse le seul
    // cas où le ride ment. Atteignable : `math.pow(close, ema(close,20))` compile.
    if (name === 'pow' && vals[0] !== undefined && vals[1] !== undefined
      && this.isAssetMismatch(vals[0].kind, vals[1].kind)) {
      return this.err('ErrDim', e, `math.pow : la base suit ${showKind(vals[0].kind)} et l'exposant ${showKind(vals[1].kind)} — ACTIFS/DEVISES distincts ; le résultat porterait le seul tag de la base alors que l'exposant le pilote`);
    }
    if (name === 'emadaptive' && vals[0] !== undefined && vals[1] !== undefined
      && this.isAssetMismatch(vals[0].kind, vals[1].kind)) {
      return this.err('ErrDim', e, `emadaptive : les deux séries se mêlent dans un ± par barre — ${showKind(vals[0].kind)} vs ${showKind(vals[1].kind)} : ACTIFS/DEVISES distincts ; convertir via × fx`);
    }
    const rk = measHook ?? sig.ret(alpha, vals);
    // R40-Z6 : un ⊤ VIERGE du ret — le `join(seed ⊔ corps)` BRUT des réducteurs HO (fold/
    // loop/vec.fold ; scan/stateful passent par joinBranches qui DIAGNOSTIQUE — l'asymétrie
    // interne était le clincher) n'était JAMAIS émis comme erreur : les launderers
    // ({p:'any'} → kind fixe : str/is_na/is_some/norm) le blanchissaient en programme
    // 0-diagnostic RUNNABLE, et le filet WarnTop (top-level binds de kind top seulement)
    // était contourné. Si RIEN n'a été diagnostiqué (bad=false, aucun opérande ⊤/poison),
    // un ⊤ du ret est un MIX des entrées — on le NOMME (repr d'abord, générique ensuite,
    // miroir joinBranches).
    // Scope : les sigs À LAMBDA seulement (fold/loop/vec.fold — la surface du finding) ;
    // decimal.div/round gardent leurs gates PRÉCISES au decFold (« attend un décimal »,
    // « opérande na » R39 — mon 1er jet les pré-emptait en nommant de MAUVAISES paires).
    // Nommage : la paire MIX (repr) d'abord — les paires ⊤ accidentelles (window ⊔ seed)
    // ne sont jamais montrées ; générique SANS paire sinon.
    // S1 flux-collections : vec.scan enveloppe le join seed⊔corps dans un vec — le ⊤ (ou le
    // quantity R41) vierge du join doit rester diagnostiqué À TRAVERS l'enveloppe, sinon la
    // classe R40 (launderers 0-diagnostic RUNNABLE) renaît par vec(⊤, n). SCOPE (revue S1
    // R1, MAJOR) : le dé-enveloppement n'est fait QUE si la sig le DÉCLARE (joinRet —
    // vec.scan seul) ; sur un ret PASSTHROUGH (vec.update/topK : ret = args[0].kind), la
    // chasse aux paires nommait des opérandes hors-join (indice, compteur) ⇒ WarnBranchDim
    // FAUX et NOUVEAU sur un programme pré-S1 légal (classe R42-Z6).
    const rkJoin = sig.joinRet && rk.k === 'vec' ? (rk as { el: Kind }).el : rk;
    if (rkJoin.k === 'top' && !bad && sig.params.some((p) => p.p === 'lambda') && !vals.some((v) => v?.poison || v?.kind.k === 'top')) {
      for (let i = 0; i < vals.length; i++) {
        for (let j = i + 1; j < vals.length; j++) {
          const vi = vals[i], vj = vals[j];
          if (vi === undefined || vj === undefined || join(vi.kind, vj.kind).k !== 'top') continue;
          if (!this.isReprMismatch(vi.kind, vj.kind, { signal: true, dir: true })) continue;
          return this.err('ErrRepr', e, `les entrées de « ${name} » mélangent deux représentations (${showKind(vi.kind)} vs ${showKind(vj.kind)}) — conversion explicite requise`);
        }
      }
      return this.err('ErrDim', e, `les entrées de « ${name} » ont des kinds inconciliables (⊤) — le seed et le corps doivent se joindre`);
    }
    // R41-Z6 : l'AUTRE moitié de l'asymétrie R40 — l'EFFACEMENT de dimension (join(price,
    // volume) = QUANTITY, pas ⊤) n'émettait aucun WarnBranchDim chez fold/loop/vec.fold
    // (les sœurs joinBranches l'émettent au SITE du join, il survit au blanchiment) : le
    // WarnTop, seul filet, se blanchissait par str() ou un champ de record. Miroir de
    // joinBranches : warning (pas erreur — le programme reste légal), jamais si une entrée
    // était DÉJÀ quantity (passthrough, pas un effacement).
    // R42-Z6 : le guard passthrough vit DANS la boucle de paires (miroir joinBranches EXACT :
    // seuls les DEUX opérandes du join comptent) — testé sur tous les vals, une collection
    // scalaire-quantity (arg0, PAS un opérande de l'effacement) supprimait le warning légitime.
    if (rkJoin.k === 'quantity' && !bad && sig.params.some((p) => p.p === 'lambda')
      && !vals.some((v) => v?.poison || v?.kind.k === 'top')) {
      outer: for (let i = 0; i < vals.length; i++) {
        for (let j = i + 1; j < vals.length; j++) {
          const vi = vals[i], vj = vals[j];
          if (vi === undefined || vj === undefined || kindEq(vi.kind, QUANTITY) || kindEq(vj.kind, QUANTITY) || join(vi.kind, vj.kind).k !== 'quantity') continue;
          this.warn('WarnBranchDim', e, `les entrées de « ${name} » ont des dimensions différentes (${showKind(vi.kind)} vs ${showKind(vj.kind)}) — le résultat s’efface en quantity`);
          break outer;
        }
      }
    }
    const cvv = sig.cvOf?.(vals); // S1 : const STRUCTURELLE du résultat (vec.cap → N)
    return synth(rk, {
      ...(cvv !== undefined ? { cv: cvv } : {}),
      ...(bad || vals.some((v) => v?.poison) ? { poison: true } : {}),
      // un résultat VARIANT d'un réducteur HO hérite de la provenance na de ses entrées
      // (fold/loop/vec.fold — scan passe déjà par joinBranches) ; hors-variant : sans objet pour [Match]
      ...((rk.k === 'variant' || rk.k === 'record') && vals.some((v) => v?.maybeNa || v?.kind.k === 'bot') ? { maybeNa: true } : {}),
    });
  }

  /** A14 (units §2/§4) : les règles meas des familles de catalogue qui ne se lisent pas
   * dans la seule signature — rend un Kind (supplante sig.ret), 'err' (diagnostic émis),
   * ou null (chemin normal).
   *   • transcendantaux (log/exp/sin/cos/tan/atan/atan2) : forme NUE exigée — une mesure
   *     taggée = [ErrDim] ([Sub]-carve-out ; `log(meas[m] ÷ meas[m])` reste licite) ;
   *   • sqrt = map^½, pow(x, k const) = map^k — le résultat doit rester à exposants
   *     ENTIERS, sinon [ErrDim] (fractional-power, golden §7) ; map vide → ratio ;
   *   • famille α-PRÉSERVANTE multi-α (min/max) : tags meas ≠ entre positions α =
   *     [ErrDim] (le gate d'identité — jamais l'élargissement silencieux du join) ;
   *     une famille à sortie PINNÉE (correl) admet chaque α indépendamment. */
  /** R89-Z2 (ruling owner) + R98-Z2 : les α-slots d'un op d'ORDRE (min/max/clamp) EFFECTUENT la
   * comparaison `a<b?a:b` — ils doivent être 2-à-2 order-comparables EXACTEMENT comme `>` (cmpOrd).
   * R89 ne miroitait QUE l'axe ACTIF (isAssetMismatch ⊊ cmpOrd) : point-vs-delta (min(high, high-low)),
   * dimension (min(close, volume)) et kind (min(close, rsi)) FUYAIENT alors que `>` ET le canal MESURE
   * (measTagEq) les rejettent — le canal prix était le seul à laisser passer. R98 complète le miroir :
   * cmpOrd(a,b).k==='top' par paire α ⇒ [ErrDim], la « parité au bit près avec cmpOrd » que R89
   * revendiquait. Seuls les kinds AUTO-ordonnables (cmpOrd(k,k)≠⊤ : price/level/osc/num/lit) sont
   * comparés 2-à-2 ; le ⊤ scalaire (quantity — ex. price+price), bot, dir/color ADOPTENT (⊤ permissif :
   * un join-⊤ est INCONNU, pas un mismatch concret — sinon min(price, price+price) sur-gaté). Hors
   * ORDER_ALPHA : no-op (emadaptive/correl/kernels mono-α ne comparent pas leurs α entre eux).
   * Message asset-spécifique conservé pour la sous-classe dimension-égale-actif-≠. */
  /** R90-Z2 + R99-Z2 : atan2(y,x) ≡ atan(y/x) FUSIONNE une division — le système rejette DÉJÀ `atan(a/b)`
   * et `a/b` (gate ÷) pour un ratio interne indéfini ; atan2 l'acceptait, incohérent selon ses PROPRES
   * règles (fuite d'unité : ré-exprimer x dans une autre devise décale l'angle). Gate par la MÊME
   * discipline ÷ (divClass → TOP), PAS isAssetMismatch : le cross-rate same-quote (÷ = ratio) et
   * same-base (÷ = fx) restent LÉGAUX comme pour ÷. **R99 : divClass est le SEUL arbitre** — R90 ne
   * l'appliquait qu'au couple (dim,dim) et sautait les fx (kind `ratio`), laissant fuir
   * price[BTC,USD]÷fx[EUR/GBP] (miroir PARTIEL, classe R98) ; désormais parité ÷ complète (fx incluses).
   * atan2 est le SEUL binaire de TRANSCENDENTAL_BARE (log/exp/sin/cos/tan/atan sont unaires —
   * mono-actif, tag droppé en num, cohérent avec math.log(close)). */
  private assetAtan2Mismatch(name: string, vals: Synth[], e: { from: number; to: number }): boolean {
    if (name !== 'atan2') return false;
    const y = vals[0], x = vals[1];
    if (!y || !x || y.poison || x.poison) return false;
    // R99-Z2 : divClass est le SEUL arbitre — parité EXACTE avec ÷ PAR CONSTRUCTION (atan2 gate ssi ÷
    // gate). AVANT : le court-circuit `k !== 'dim'` sautait divClass quand x/y était une fx (kind `ratio`,
    // pas `dim`) ⇒ atan2(price[BTC,USD], fx[EUR/GBP]) ÉCHAPPAIT alors que price÷fx (quote USD ≠ num EUR)
    // rejette — miroir PARTIEL (classe R98). lit/num/osc/plain-ratio ADOPTENT (divClass ≠ top) ; SEULES la
    // fx cross-devise ET la (dim,dim) both-diff de R90 donnent top.
    if (divClass({ kind: y.kind }, { kind: x.kind }).k !== 'top') return false; // ÷ légal ⇒ atan2 légal
    this.err('ErrDim', e, `math.atan2(${showKind(y.kind)}, ${showKind(x.kind)}) ≡ atan(y/x) : le ratio interne est dimensionnellement indéfini (ACTIFS/DEVISES distincts) — convertir sur un même quote via × fx, ou meas.value`);
    return true;
  }

  /** R94-Z2 : un pending (mesure OU prix taggé, Σλ∉{0,1}) FIGÉ comme élément / valeur /
   * accumulateur d'un container dissout son tag — son kind `quantity` est MUET sur l'actif
   * (A9) ou l'échelle (A14). Miroir EXACT des gates R75 (vec/record) / R77 (Map/Set joinInto) /
   * joinBranches (scan/fold) : les surfaces Tree (S3) et Deque (S4), mergées APRÈS, ont leur
   * propre chemin `join` brut d'écriture d'élément sans ce gate. Rend l'erreur-synth (à
   * `return` directement) si `v` est un pending, sinon null. */
  private freezePendingErr(v: Synth, at: { from: number; to: number }): Synth | null {
    const pend = this.measPendingOf(v);
    if (pend) return this.errMeasPending(at, pend.lam);
    const pp = this.pxPendingOf(v);
    if (pp) return this.errPxPending(at, pp);
    return null;
  }

  private orderAlphaMismatch(name: string, sig: Sig, vals: Synth[], e: { from: number; to: number }): boolean {
    if (!ORDER_ALPHA.has(name)) return false;
    const ks: Kind[] = [];
    for (let i = 0; i < vals.length && i < sig.params.length; i++) {
      if (sig.params[i].p !== 'alpha') continue;
      const v = vals[i];
      if (!v || v.poison) continue;
      // n'entrent que les kinds AUTO-ordonnables (cmpOrd(k,k)≠⊤) : price/level/osc/num/lit sont
      // CONCRETS et comparés 2-à-2 ; quantity (⊤ scalaire — ex. price+price), bot, dir/color
      // ADOPTENT (⊤ permissif, doctrine R89) — cmpOrd les rejette contre TOUT, les inclure
      // sur-gaterait min(price, price+price) : le join-⊤ n'est pas un mismatch CONCRET, il est
      // INCONNU (l'optimiseur M4 l'exerce ; `min(quantity, quantity)` doit passer). R102-Z2 : un
      // pending NORMALISÉ Σλ∈{0,1} arrive ici DÉJÀ re-dérivé en dim concret (négSynth re-dérive
      // comme ×/÷ :3153 / ± :2944) — plus de quantity-taggé masqué (l'unary-minus = l'unique échappée).
      if (cmpOrd(v.kind, v.kind).k === 'top') continue;
      ks.push(v.kind);
    }
    for (let i = 0; i < ks.length; i++) {
      for (let j = i + 1; j < ks.length; j++) {
        if (cmpOrd(ks[i], ks[j]).k === 'top') {
          const assetOnly = this.isAssetMismatch(ks[i], ks[j]); // dimension égale, seuls (B,Q) diffèrent
          this.err('ErrDim', e, assetOnly
            ? `« ${name} » compare des scalaires d'ordre : ${showKind(ks[i])} et ${showKind(ks[j])} — dimension égale mais ACTIFS/DEVISES distincts (le gate [CmpOrd], comme > / ±) : combiner via un ratio (a/b) ou convertir la devise via × fx (si seules les DEVISES diffèrent)`
            : `« ${name} » compare des scalaires d'ordre : ${showKind(ks[i])} et ${showKind(ks[j])} — ordre indéfini (le gate [CmpOrd], comme >) : la comparaison n'existe que sur des scalaires de MÊME dimension, affine (point/delta) et kind`);
          return true;
        }
      }
    }
    return false;
  }

  private measMathHook(name: string, sig: Sig, alpha: Kind | null, vals: Synth[], e: { from: number; to: number }): Kind | 'err' | null {
    const anyTag = vals.some((v) => v && measOfKind(v.kind));
    if (!anyTag) return null;
    if (TRANSCENDENTAL_BARE.has(name)) {
      const v = vals.find((x) => x && measOfKind(x.kind))!;
      this.err('ErrDim', e, `math.${name}(${showKind(v.kind)}) : la porte transcendantale exige la forme pleinement NUE — meas.value/valueIn d'abord, ou full-cancellation (ex. log(meas[m] ÷ meas[m])) (units §2)`);
      return 'err';
    }
    // §4 : routage par-famille — le mur des familles pinnées DIMENSIONNELLES d'abord
    // (momentum/dpo/vwma/bollinger… ne voient jamais un meas), puis les exclusions de POINT.
    // PHASE-FINALE R4 puis CONTRESEING owner (2026-07-24) : l'exemption du mur est
    // STRUCTURELLE — un ret PASS-THROUGH (≡ args[0].kind par référence : sortBy/topK/where/
    // mask/setAt/update/push/pop/emadaptive…) ignore l'α-probe parce qu'il EST le kind du
    // receveur, pas parce que la famille pinne sa dimension : le mur y mentait (message
    // momentum triple-faux) en usurpant les gates propres (T6 trio pour les clés ; join
    // elWrite meas-axe pour les écritures — gaté ci-dessous ; ceinture « attend un vec »
    // pour mask ; prédicat lâche pré-existant pour where). Les familles VRAIMENT pinnées
    // construisent un kind NEUF (référence ≠) et gardent le mur.
    {
      const probe = (() => { try { return sig.ret(measNum(measTagOf('m')), vals); } catch { return TOP; } })();
      if (kindHasDim(probe) && probe !== vals[0]?.kind) {
        const v = vals.find((x) => x && measOfKind(x.kind))!;
        this.err('ErrDim', e, `« ${name} » est une famille à sortie PINNÉE dimensionnelle — elle ne voit jamais une mesure (${showKind(v.kind)}) ; quick-fix : les siblings α-typés (change/stdev/…) (units §4)`);
        return 'err';
      }
      if (MEAS_NONZERO_SEED.has(name)) {
        // A14-R1 : graine NON-NULLE (kdjs seed-50) — le 50 est lu dans l'unité de l'entrée, donc la
        // sortie ne covarie avec AUCUNE échelle (linéaire/delta/point) : toUnit(kdjs(xₘ),km) ≠ kdjs(x_km).
        // Distinct des carry-0 (iirhalf/fisherv, MEAS_POINT_SEED) qui covarient en linéaire. Gate AVANT
        // la branche point → attrape aussi la mesure LINÉAIRE que l'as-built croyait légale.
        const v = vals.find((x) => x && measOfKind(x.kind))!;
        this.err('ErrDim', e, `« ${name} » amorce sa récurrence sur une CONSTANTE non-nulle (50) hors-unité — la sortie ne covarie PAS avec l'unité pendant le transitoire (${showKind(v.kind)} : toUnit(${name}(xₘ), km) ≠ ${name}(x_km)) ; meas.value d'abord (units §4)`);
        return 'err';
      }
      const pointArg = vals.find((x) => x && measOfKind(x.kind)?.bit === 'point');
      if (pointArg) {
        if (MEAS_POINT_EXCLUDED.has(name)) {
          this.err('ErrDim', e, `« ${name} » sur un POINT affine (${showKind(pointArg.kind)}) : la famille divise par le NIVEAU — le zéro arbitraire de l'échelle fuirait (°C et °F divergeraient) ; quick-fix : change/delta d'abord, ou meas.valueIn (units §4)`);
          return 'err';
        }
        if (MEAS_SUM_CLASS.has(name)) {
          this.err('ErrDim', e, `« ${name} » sur des POINTS affines : une somme à poids libres reconstruit la Σλ=n que la règle [Affine] durcie interdit — sommer les DELTAS, ou prendre la moyenne (units §4)`);
          return 'err';
        }
        if (MEAS_ZERO_READERS.has(name)) {
          this.err('ErrDim', e, `« ${name} » sur un POINT affine lit le zéro arbitraire de l'échelle (units §4) — prendre le delta d'abord, ou meas.valueIn`);
          return 'err';
        }
        if (MEAS_POINT_SEED.has(name)) {
          this.err('ErrDim', e, `« ${name} » amorce sa récurrence sur une CONSTANTE dans l'échelle — un POINT affine divergerait entre °C et °F pendant le transitoire (units §4) ; prendre le delta d'abord, ou meas.valueIn`);
          return 'err';
        }
        if (name === 'clamp') {
          // §4 : clamp ride le gate [CmpOrd] — bornes au tag IDENTIQUE (lit admis, adopte)
          const bad = vals.slice(1, 3).find((x) => x && x.kind.k !== 'lit' && x.kind.k !== 'bot' &&
            !(measOfKind(x.kind) && measTagEq(measOfKind(x.kind)!, measOfKind(pointArg.kind)!)));
          if (bad) {
            this.err('ErrDim', e, `clamp : les bornes portent le tag IDENTIQUE à la valeur (gate [CmpOrd], units §4) — reçu ${showKind(bad.kind)}`);
            return 'err';
          }
        }
      }
    }
    if (name === 'sqrt' || name === 'pow') {
      if (name === 'pow' && measOfKind(vals[1]?.kind ?? TOP)) {
        this.err('ErrDim', e, `pow : l'exposant est un compte NU, jamais une mesure — meas.value d'abord (units §2)`);
        return 'err';
      }
      let tag = measOfKind(vals[0]?.kind ?? TOP);
      if (!tag) return null;
      // §4 : pow/sqrt = produit itéré — MÊME discipline d'opérande que ×/÷ (jamais un
      // bypass) : un POINT est refusé (pow(tempC(20),2) → [ErrDim]) sauf le K offset-0,
      // K-LINÉAIRE (pow(tempK(300),2) → meas[K²])
      if (tag.bit === 'point') {
        const leg = measProductLeg(tag);
        if (leg === 'point-blocked') {
          this.err('ErrDim', e, `${name} sur un POINT affine (${showKind(vals[0].kind)}) — un produit ne lit pas un point d'échelle (units §4) ; quick-fix meas.valueIn`);
          return 'err';
        }
        tag = leg;
      }
      let k: number;
      if (name === 'sqrt') k = 0.5;
      else {
        const kc = vals[1]?.cv;
        if (kc === undefined) {
          this.err('ErrDim', e, `pow sur une mesure exige un exposant CONSTANT (const-foldé) — la map d'unités est typée à la compilation (units §2)`);
          return 'err';
        }
        k = kc;
      }
      const scaled = measScaleTag(tag, k);
      if (!scaled) {
        this.err('ErrDim', e, `${name === 'sqrt' ? 'sqrt' : `pow(·, ${k})`} de ${showKind(vals[0].kind)} : exposant d'unité FRACTIONNAIRE ou hors borne de totalité — la grammaire de tag n'en a pas (units §2) ; quick-fix : sortir via meas.value/valueIn d'abord`);
        return 'err';
      }
      return scaled.tag ? measNum(scaled.tag) : RATIO;
    }
    // gate d'identité multi-α sur famille α-préservante
    const alphaTags: Array<MeasTag | null> = [];
    for (let i = 0; i < vals.length && i < sig.params.length; i++) {
      if (sig.params[i].p !== 'alpha') continue;
      const v = vals[i];
      if (!v || v.kind.k === 'lit' || v.kind.k === 'bot' || v.poison) continue; // le lit adopte
      alphaTags.push(measOfKind(v.kind));
    }
    if (alphaTags.length >= 2 && alphaTags.some((t) => t !== null)) {
      const same = alphaTags.every((t) => t !== null && measTagEq(t, alphaTags[0]!));
      if (!same) {
        const probe = sig.ret(measNum(measTagOf('m')), vals);
        const alphaPreserving = probe.k === 'num' && !!probe.meas;
        if (alphaPreserving) {
          this.err('ErrDim', e, `« ${name} » : les positions α exigent le tag d'unité IDENTIQUE (le gate [CmpOrd]/±) — toUnit pour convertir explicitement (units §4)`);
          return 'err';
        }
      }
    }
    return null;
  }

  /** [Lam]: a lambda argument checks ⇐ against the HO signature; params bound from the
   * signature's binds (which prior args feed them, element-of when el).
   * P1-c c.3 (M9) : `spec.arity` TABLEAU ([1, 2] — vec.sortBy/topK SEULS) = position
   * FLEXIBLE routée par l'ARITÉ DE LA VALEUR. Arité 1 ⇒ le chemin clé SCELLÉ, inchangé
   * octet pour octet (mêmes lignes, arité résolue 1). Arité 2 ⇒ comparateur : les DEUX
   * paramètres se lient à l'ÉLÉMENT (lit f64 ÉLARGI en num — un élément est une valeur
   * runtime pour le comparateur : sans l'élargissement, `(a, b) -> a - b` sur un vec
   * LITTÉRAL rendait `lit` et perçait l'admission dir M8 par l'arête lit ≤ dir — tri FAUX
   * muet, le piège C exactement). `flexOut.arity` rend l'arité résolue à applySig (gate
   * clé T6 vs admission dir M8). */
  private lambdaArg(a: Arg, spec: { arity: number | readonly number[]; binds: Array<{ arg: number; el?: boolean }> }, priorArgs: Synth[], env: Env, flexOut?: { arity: 1 | 2; fv?: FnVal }): Synth {
    const flex = typeof spec.arity !== 'number';
    // c.3 : hors flex, l'arité est le spec (comportement scellé) ; en flex, les chemins
    // NON-fonction (wrap `_`, adoption donnée) restent des CLÉS (arité 1) — seul un
    // verdict FN (sonde/Arrow) peut router 2.
    const arityNum = typeof spec.arity === 'number' ? spec.arity : 1;
    // c.3 : un APPEL-combinateur stdlib (`order.by(_.close)` — by/byDesc/then/reverse)
    // mentionnant `_` n'appartient PAS au wrap : ses `_` vivent dans SES arguments (lecture
    // D-B1 interne). Hier, le wrap l'avalait et refusait « rend une FONCTION » — aucun
    // programme accepté capturé (les 4 combinateurs rendent tous une fonction : le wrap
    // était TOUJOURS refusé) ; la sonde est donc libre de router le comparateur. Gate
    // structurel ÉTROIT (l'ordre wrap-d'abord D-B2 reste la loi partout ailleurs).
    const v = a.value;
    const cmpCall = this.stdlibFnArgCall(v, env) || this.userFnArgCall(v, env); // c.3 rév. c-5 F-4 + b-20 F-2 : combinateurs du prélude ET defs-Arrow utilisateur (jumeaux)
    if (v.kind !== 'Arrow') {
      // ── P1-a fns / R3 : une VALEUR-fonction en position HO — réf-de-def nue
      //    (`vec.map(v, band)`), liaison fn, if-fonction, appel-combinateur. LA SONDE
      //    (évaluation à restauration, filtrée par forme + gate `_`) route — le MÊME
      //    jugement que le dag (dagFnProbe) : l'exactitude est structurelle, là où le peek
      //    boolean sous-approximait (cinq findings payés R1/R2/R3). Une expression qui
      //    mentionne `_` appartient au wrap T8 (jamais sondée sous l'env externe — un
      //    corps `map(v, myDef(_))` y ferait un ErrUnbound parasite) ; une forme non
      //    fn-capable (binaire, littéral…) n'est jamais sondée (zéro surcoût commun).
      // R4 F-1 : le gate `_` ne vaut que si `_` est NON-LIÉ ici (sous un wrap T8 englobant,
      // `_` est un paramètre — une fn le capturant est légitime et se sonde) — miroir dag.
      // ST8 (statué owner 2026-07-27) : un `_` NU n'est JAMAIS sondé à une position
      // lambda — il est le placeholder, quel que soit le rail d'une liaison externe
      // c.3 : ‖ cmpCall — l'appel-combinateur stdlib se sonde même s'il mentionne `_`
      if (fnShapeCapable(v) && !isBareUnderscore(v) && (!(mentionsUnderscore(v) && env.lookup('_') === null) || cmpCall)) {
        const mark = this.diagnostics.length;
        const budget0 = this.expansionBudget; // R4 F-4 : la sonde JETÉE ne consomme pas la borne §3.2.7
        const fv = this.synthFnCapable(v, env);
        if (fv.kind.k === 'fn' && fv.fn !== undefined) {
          // c.3 M9 : en flex, l'ARITÉ DE LA VALEUR route (def/lam → params.length ;
          // sel → ses branches, qui doivent PARTAGER l'arité — refus nommé sinon, à la
          // place d'un échec profond illisible). Hors flex : le spec, inchangé.
          let arity = arityNum;
          let binds = spec.binds;
          if (flex) {
            // c3 F-4 rév. c-4 F-1/F-6 (ST13) : une feuille qui admet 1 ET 2 (def à DÉFAUTS)
            // est AMBIGUË à une position de tri — le routage silencieux DÉMOTAIT un
            // comparateur à défaut en clé (valeur fausse muette, pièges D-C3 éteints) :
            // REFUS nommé aux deux remèdes. Deux feuilles {1}/{2} = refus mixte inchangé ;
            // sinon 2 présent ⇒ comparateur (PRE-compat {3}/{2} : l'arité aval parle UNE
            // fois — c-4 F-6) ; sinon clé.
            const leaf: Array<Set<number>> = [];
            fnValLeafAritySets(fv.fn, leaf);
            if (leaf.some((st) => st.has(1) && st.has(2))) {
              return this.err('ErrArg', a, 'un def à paramètre PAR DÉFAUT est AMBIGU à une position de tri (clé d\'arité 1 ou comparateur d\'arité 2 ?) — lève l\'ambiguïté : order.by(f) pour trier par CLÉ, ou (a, b) -> f(a, b) pour le comparateur (fns §3)');
            }
            const has1 = leaf.some((st) => st.has(1)), has2 = leaf.some((st) => st.has(2));
            if (has1 && has2) {
              return this.err('ErrArg', a, 'les deux branches d\'un if-fonction de tri doivent partager l\'arité — clé (x) -> … ou comparateur (a, b) -> dir, jamais un mélange (fns §3)');
            }
            if (has2) { arity = 2; binds = [spec.binds[0], spec.binds[0]]; }
            if (flexOut !== undefined) { flexOut.arity = arity as 1 | 2; if (arity === 2) flexOut.fv = fv.fn; }
          }
          if (flexOut !== undefined && !flex) flexOut.fv = fv.fn; // rc1 F-4 : capture aux positions FIXES aussi (le check graine accJoin) — flex byte-identique
          const vals: Synth[] = [];
          let elExact: Synth | null = null; // c17-F-1 : l'élément NON-élargi, pour le funnel
          for (let i = 0; i < arity; i++) {
            const b = binds[i];
            const src = b ? priorArgs[b.arg] : undefined;
            // c19-F-1 rév. b34/b35 (b35-F-4 : commentaires réconciliés) : k0 = la
            // VÉRITÉ de la source, AUCUN ⊤ inventé nulle part — le fantôme du funnel
            // se traite à SON entrée (skip par le prédicat partagé
            // vecReceiverGateSpeaks), jamais en mentant sur l'élément (v19 ⊤ ici =
            // fuite dans 11 sigs ; v20 ⊤ dans elExact = « ⊤ * lit » sur clés
            // calculantes — les deux inversions sont mortes).
            const k0 = !src ? TOP : b?.el ? (src.kind.k === 'vec' ? src.kind.el : src.kind) : src.kind;
            // c.3 M8 : les paramètres d'un COMPARATEUR reçoivent l'élément ÉLARGI
            // (lit f64 → num) — un élément est une valeur RUNTIME pour le comparateur ;
            // sans l'élargissement, `a - b` sur vec littéral rendait `lit` ≤ dir (piège C
            // invisible). Le chemin clé (arité 1) garde le kind EXACT (byte-compat).
            const k = flex && arity === 2 && k0.k === 'lit' && k0.repr.r === 'f64' ? NUM : k0;
            // R7 F-5 : un paramètre lié à une source FN hérite sa valeur statique (I1 chez
            // TOUT producteur — sans quoi « lié à une DONNÉE (fn) », auto-contradictoire)
            const extra = { ...(src?.poison ? { poison: true } : {}), ...(b?.el !== true && src?.kind.k === 'fn' && src.fn !== undefined ? { fn: src.fn } : {}) } as Partial<Synth>;
            vals.push(synth(k, extra));
            // c17-F-1 : l'élargissement EFFACE la repr — toDecimal(num, k) ne porte plus
            // de decimal et isDecKind devenait aveugle au funnel (15 cellules catalogue
            // infer-muettes). Le funnel des CLÉS type sur l'élément EXACT (c'est SA
            // doctrine : « le miroir du chemin nu » — le chemin nu garde le kind exact) ;
            // l'élément élargi reste celui du CORPS-comparateur (piège C intact).
            // elExact = k0 PUR (b35-F-4 : voir le commentaire de k0 — aucun ⊤ inventé).
            if (i === 0) elExact = synth(k0, extra);
          }
          // c-1 HIGH-1 : un comparateur qui NORMALISE en clés (D-C3-bis) ne type PAS son
          // corps — typer asc(p(a), p(b)) refusait [ErrDim] les clés DIMENSIONNÉES
          // (12/15 clés courantes, `close*2 < close*2` = ErrDim opérateur) sur un dag
          // BYTE-IDENTIQUE à la forme nue. On type CHAQUE clé extraite sur l'élément
          // (le miroir du chemin nu, T6 catégoriel compris) et on rend dir.
          if (flex && arity === 2 && this.cmpNormalizesToKeys(fv.fn)) {
            // c19-F-1 rév. b34-F-1/c20-F-1 rév. b35-F-1/c21-F-1 (HIGH) : le funnel se
            // tait ssi LE GATE PARLERA — la condition PARTAGÉE vecReceiverGateWillSpeak
            // (v20 testait `!== 'vec'` seul : sur ⊥/⊤ PERSONNE ne parlait, un live()
            // de clé sur récepteur na COMPILAIT [210 sur-accepts] ; et sur vec<bundle>
            // le fantôme vivait encore [c21-F-2]). Sur ⊥/⊤ les clés se typent : leurs
            // fautes PROPRES (firewall, mesure) parlent comme à PRE. NB : le récepteur
            // est priorArgs[binds[0].arg] — vals[0] est l'ÉLÉMENT lié (mon 1er jet
            // testait l'élément : il sautait le funnel de TOUT vec scalaire).
            {
              // b35-signalé : SENTINELLE — le skip suppose que le récepteur des sigs
              // FLEX est l'arg 0 (vrai pour sortBy/topK, la liste fermée) ; 7 sigs du
              // fichier ont déjà des binds arg:1 — un futur sig flex qui dérogerait
              // ferait mentir recvS en silence.
              if (binds[0] !== undefined && binds[0].arg !== 0) throw new Error('sig FLEX à récepteur non-arg0 : étendre le skip du funnel (vecReceiverGateWillSpeak)');
              const recvS = binds[0] ? priorArgs[binds[0].arg] : undefined;
              // b40-F-1 ≡ c26-F-1 : la condition COMPLÈTE partagée vecReceiverGateWillSpeak
              // (v25 avait retiré la clause poison d'UN seul côté — « personne ne parle »
              // sur un récepteur poison à kind parlant, 48 cellules ≡ PRE perdues ; le
              // « 0/630 » de b-39 était mesuré sur un corpus SANS cette classe).
              if (recvS !== undefined && vecReceiverGateWillSpeak(recvS)) {
                // b36-F-3 (rem2) — v26bis : le CANAL poison-élément (1re tentative v26
                // de payer la dette c24-F-3) est RÉVERTÉ À MON PROPRE BANC : injecter
                // poison dans l'élément change la DÉRIVATION DE KINDS dans les
                // éliminateurs (le patron passthrough `if (r.poison) return r` —
                // Member/Index/if/ops-vec…) : kindIndex du corps de clé divergeait de
                // PRE sur 24/36 formes (hover MENTEUR — la classe c25-F-2, mesurée par
                // p7-forms). La claim « le poison est un flag, kinds exacts » était
                // FAUSSE. Retour à la troncature prouvée (le corps v23 — b41-F-3 :
                // v24 contenait remT2 et RÉ-ÉMETTAIT) sous la condition
                // COMPLÈTE v26 : les canaux FATAUX (live/mesure/prix/poison) se lisent
                // en silence, les causes de KIND restent tronquées — le gate parle
                // seul, le fantôme c21-F-2 reste mort. La dette (causes INDÉPENDANTES
                // de l'élément tronquées, oracle v23) est RE-CONSIGNÉE : le vrai
                // remède = un flag de provenance NEUF (elDep) propagé à CHAQUE join de
                // flags et lu à l'émission — une tranche de DESIGN à part entière
                // (plomberie transverse), au GO owner ; pas un hack de vague.
                const mk = this.diagnostics.length;
                let lv2 = false, po2 = false;
                const pend2: Array<() => void> = [];
                for (const kf2 of this.cmpKeysOf(fv.fn)) {
                  const ks2 = kf2 === null ? (elExact ?? vals[0]) : this.applyFn(kf2, [elExact ?? vals[0]], a, 'la clé du comparateur normalisé');
                  if (ks2.live === true) lv2 = true;
                  if (ks2.poison === true) po2 = true;
                  // b37-F-1 ≡ c23-F-1 : les QUATRE canaux fataux — mesure/prix
                  // pendants se RÉ-ÉMETTENT après la troncature (le funnel normal les
                  // teste au même rang ; les causes de KIND seules restent supprimées).
                  const pnd = this.measPendingOf(ks2);
                  const ppd = pnd ? null : this.pxPendingOf(ks2);
                  if (pnd) { pend2.push(() => { this.errMeasPending(a, pnd.lam); }); po2 = true; }
                  else if (ppd) { pend2.push(() => { this.errPxPending(a, ppd); }); po2 = true; }
                }
                this.diagnostics.length = mk; // les causes de KIND : le gate parle seul
                for (const f2 of pend2) f2();
                return synth(DIR, { ...(po2 ? { poison: true } : {}), ...(lv2 ? { live: true } : {}) });
              }
            }
            let kPoison = false;
            let kLive = false; // c-2 HIGH-1 : le Synth DIR synthétique AVALAIT live — le pare-feu #8 était franchi (repaint muet, badge #8.4 perdu)
            const keys = this.cmpKeysOf(fv.fn);
            const el0 = elExact ?? vals[0]; // c17-F-1 : les clés se typent sur l'élément EXACT (miroir du chemin nu)
            keys.forEach((kf, ki) => {
              const ks = kf === null ? el0 : this.applyFn(kf, [el0], a, 'la clé du comparateur normalisé');
              const nth = keys.length > 1 ? `la ${ki === 0 ? '1re' : `${ki + 1}e`} clé` : 'la clé'; // c-2 LOW-6 ; rc3 F-8 : « 1re » : deux clés fautives = deux messages (la dédup span+message masquait la 2e cause)
              if (ks.poison === true) { kPoison = true; return; }
              if (ks.live === true) kLive = true;
              // c-2 HIGH-2 : le gate pending-MESURE (R77-Z2 — « clé de sortBy/topK » est un site nommé) vaut aussi au chemin-clés
              const pend = this.measPendingOf(ks);
              const pp = pend ? null : this.pxPendingOf(ks);
              if (pend) { this.errMeasPending(a, pend.lam); kPoison = true; return; }
              if (pp) { this.errPxPending(a, pp); kPoison = true; return; }
              if (ks.kind.k === 'fn') { // by(by) : la « clé » extraite rend une FONCTION — jamais un ordre
                this.err('ErrDim', a, `${nth} du comparateur rend une FONCTION — une clé rend un scalaire ORDONNÉ ([CmpOrd], §3.4) ; l'appliquer d'abord : p(x)`);
                kPoison = true;
              } else if (ks.kind.k === 'string' || ks.kind.k === 'dir' || ks.kind.k === 'color') {
                const hint = ks.kind.k === 'string' ? ' ; ordre string = épinglé code-point (i18n §5) : passer par Map/Set' : '';
                this.err('ErrDim', a, `${nth} du comparateur est un scalaire ORDONNÉ ([CmpOrd]) — reçu ${showKind(ks.kind)} (§3.4 ; dir/string/couleur n'ont pas d'ordre, A12)${hint}`);
                kPoison = true;
              } else if (isBundleKind(ks.kind)) {
                // c15-F-5 : le funnel type SES clés (c-1 HIGH-1) — la SCALARITÉ en fait
                // partie, miroir du notBundle de lowering (order.by((x) -> {a: x}) restait
                // infer-clean quand le dag refusait). Même phrase-remède que le dag.
                // b30-F-2 : prédicat PARTAGÉ isBundleKind (les containers Map/Set/Deque/
                // Tree sont des records au dag — le même notBundle les refuse).
                this.err('ErrDim', a, `${nth} du comparateur doit être SCALAIRE (un bundle record/vec/variant se projette d'abord : map(v, (r) -> r.champ))`);
                kPoison = true;
              } else if (isDecKind(ks.kind)) {
                // c16-F-2 : le bras DÉCIMAL du même notBundle (A11) — patron du funnel
                // (le dag dit « la clé N de tri décimal » ; ici le style-comparateur des
                // 2 sœurs). c17-F-5a : « nth » est TOUJOURS féminin (la clé/la 1re clé)
                // — accord fixe + verbe, comme les sœurs.
                this.err('ErrDim', a, `${nth} du comparateur est décimale — convertir avec toFloat (A11)`);
                kPoison = true;
              }
            });
            return synth(DIR, { ...(kPoison ? { poison: true } : {}), ...(kLive ? { live: true } : {}) }); // live PORTÉ ⇒ le pare-feu aval (7466) re-tire
          }
          return this.hoBodyResult(this.applyFn(fv.fn, vals, a, `cette position (lambda ${arity} paramètre(s))`), a); // R4 F-3
        }
        // R16 F-2 : le poison d'une sonde-`_` n'est JAMAIS fatal — sous un `_` externe
        // de kind ≠, la sonde évaluait le corps avec le MAUVAIS `_` (gate R4 F-1 : lié ⇒
        // sondé) et son échec BLOQUAIT le wrap T8 qui re-lie `_` correctement : faux
        // refus au diagnostic MENSONGER (« record + lit » sans addition de record au
        // programme). Un corps-`_` poisonné RETOMBE sur le wrap (restauration ci-dessous) ;
        // un corps SANS `_` poisonné garde ses diagnostics réels (on n'évalue pas 2 fois).
        // c.3 : un appel-combinateur stdlib poisonné garde AUSSI ses causes (le wrap
        // l'avalerait en « rend une FONCTION » mensonger).
        if (fv.poison && (!mentionsUnderscore(v) || cmpCall)) return fv;
        if (!mentionsUnderscore(v)) {
          // R18 F-1 : ADOPTION à l'infer — le miroir exact de R14/R15 dag. Un corps
          // DONNÉE sans `_` : la sonde EST l'évaluation (le bind `_` du wrap serait
          // inutilisé, même env) — la re-synthèse du wrap DOUBLAIT chaque niveau
          // (2^profondeur : 5,5 s d'infer à d=20 sur données pures, gel de l'éditeur à
          // 21 s de frappe — le dag était plat depuis R12/R14). Diagnostics et budget
          // CONSERVÉS : ils sont réels (l'évaluation unique). Un corps-`_` garde la
          // sonde à écart + le wrap qui re-lie (consigné). c.3 : en flex, une DONNÉE
          // est une CLÉ (arité 1) — adoption inchangée.
          if (arityNum === 1) return this.hoBodyResult(fv, a);
          this.err('ErrArg', a, `cette position attend une lambda (${arityNum} paramètre(s)) -> corps`);
          return fv;
        }
        this.diagnostics.length = mark; // corps-`_` sondé donnée-propre : zéro trace, le wrap re-lie et évalue
        this.expansionBudget = budget0; // …et zéro décompte (R4 F-4 : sinon la borne « unique » mesurait la SYNTAXE)
      }
      // ── T8 : PLACEHOLDER `_` (§4.6.3) — en position de lambda MONO-ARG, une expression NUE
      //    est une lambda implicite de paramètre `_` : `vec.map(v, _ * 2)` ≡ `(x) -> x * 2`.
      //    Zéro grammaire neuve (`_` lexe déjà comme IDENT). Arité ≠ 1 : la lambda reste
      //    explicite (un `fold` a DEUX paramètres — aucune convention implicite raisonnable).
      //    c.3 : une position FLEX y est MONO-ARG (le wrap est une clé) — octets inchangés.
      if (arityNum === 1) {
        const inner = new Env(env);
        const b = spec.binds[0];
        const src = b ? priorArgs[b.arg] : undefined;
        // c19-F-1 NE s'applique PAS ici (bind du wrap `_`) : el-de-non-vec reste le
        // récepteur — le corps `_ > 0` sur un container garde son diagnostic
        // PRÉ-EXISTANT co-émis avec la vraie cause du gate (classe co-émission consignée,
        // consignée) ; ⊤ créerait le fantôme « ⊤ et lit » sur les récepteurs SCALAIRES.
        const k = !src ? TOP : b?.el ? (src.kind.k === 'vec' ? src.kind.el : src.kind) : src.kind;
        // R11 phase-finale (finding LOW) : le `_` hérite le poison comme le param explicite
        // (:7229) — sans quoi `_ + 1.0` sur source déjà diagnostiquée cascadait un ErrDim
        // parasite quand `(x) -> x + 1.0` se taisait (équivalence T8 cassée au diagnostic).
        inner.bind('_', synth(k, { ...(src?.poison ? { poison: true } : {}), ...(b?.el !== true && src?.kind.k === 'fn' && src.fn !== undefined ? { fn: src.fn } : {}) })); // R7 F-5 : hérite .fn (I1)
        return this.hoBodyResult(this.synthExpr(v, inner), a); // R4 F-3 : un corps-wrap qui rend une FONCTION est refusé nommé
      }
      const s = this.synthExpr(v, env);
      if (!s.poison) this.err('ErrArg', a, `cette position attend une lambda (${arityNum} paramètre(s)) -> corps`);
      return s;
    }
    const params: string[] = [];
    const lhs = v.lhs;
    if (lhs.kind === 'Ident') params.push(lhs.name);
    else if (lhs.kind === 'Paren') {
      for (const it of lhs.items) {
        // R2 F-6 / R8 F-4 : un item-RANGE est refusé NOMMÉ — la garde par l'arité seule
        // laissait passer un range ACCOMPAGNÉ du bon compte ((g..h, x) -> x droppait le
        // range en silence ; pré-P1-a refusait par le compte). L'item non-Ident nu reste
        // droppé (pré-existant consigné — le chemin wrap T8 est byte-compat).
        if (it.rangeTo !== null) {
          return this.err('ErrArg', a, 'paramètres de lambda : des identifiants nus — un item-range (a..b) n\'est pas un paramètre');
        }
        if (it.value.kind === 'Ident') params.push(it.value.name);
      }
    }
    // c.3 M9 : à une position FLEX, l'Arrow ÉCRITE route par SON compte de paramètres —
    // 1 = clé (chemin scellé, mêmes lignes, mêmes octets), 2 = comparateur (les deux
    // paramètres lient l'élément élargi). Un autre compte : refus nommé 1–2.
    let arity = arityNum;
    let binds = spec.binds;
    if (flex) {
      arity = params.length === 2 ? 2 : 1;
      if (flexOut !== undefined) flexOut.arity = arity as 1 | 2;
      if (arity === 2) binds = [spec.binds[0], spec.binds[0]];
      if (params.length !== 1 && params.length !== 2) {
        this.err('ErrArg', a, `cette lambda attend 1–2 paramètre(s) — clé (x) -> … ou comparateur (a, b) -> dir, reçu ${params.length}`);
      }
    } else if (params.length !== arity) {
      this.err('ErrArg', a, `cette lambda attend ${arity} paramètre(s), reçu ${params.length}`);
    }
    const inner = new Env(env);
    params.forEach((pname, i) => {
      const b = binds[i];
      const src = b ? priorArgs[b.arg] : undefined;
      // c19-F-1 NE s'applique PAS ici (params des lambdas ÉCRITES — cf. le bind du wrap
      // `_`) : ⊤ fabriquerait « ⊤ et lit » sur les récepteurs SCALAIRES ; le corps sur
      // un container garde son diagnostic pré-existant CO-ÉMIS avec la vraie cause.
      const k0 = !src ? TOP : b?.el ? (src.kind.k === 'vec' ? src.kind.el : src.kind) : src.kind;
      const k = flex && arity === 2 && k0.k === 'lit' && k0.repr.r === 'f64' ? NUM : k0; // c.3 M8 : élément élargi (cf. sonde)
      // Batch B bonus (borderline R10) : le param HÉRITE le poison de sa source — un seed
      // déjà diagnostiqué (ErrUnbound…) liait le param en ⊤ NU et le corps re-signalait
      // (« ⊤ + lit » parasite sur un programme déjà rejeté). Patron ANTI-CASCADE maison
      // (canvasCall) appliqué uniformément : la racine diagnostique, le corps se tait.
      inner.bind(pname, synth(k, { ...(src?.poison ? { poison: true } : {}), ...(b?.el !== true && src?.kind.k === 'fn' && src.fn !== undefined ? { fn: src.fn } : {}) })); // R7 F-5 : hérite .fn (I1)
    });
    return this.hoBodyResult(this.synthExpr(v.rhs, inner), a); // R4 F-3 : idem pour la lambda inline
  }

  /** R4 F-3 : le RÉSULTAT d'une position HO est une DONNÉE (clé/prédicat/accumulateur) —
   * un corps de sorte fn est refusé NOMMÉ (le miroir de l'unsup du dag ; where/findIndex/
   * update/sortBy ne joignent leur résultat à rien : rien d'autre ne l'attrapait). */
  private hoBodyResult(r: Synth, a: Arg): Synth {
    if (r.kind.k === 'fn' && !r.poison) {
      return this.err('ErrArg', a, `le corps de cette position rend une FONCTION — une clé/un prédicat est une DONNÉE ; l'appliquer d'abord : f(…) (fns §7.2)`);
    }
    return r;
  }

  /** user `def` call: typed per site (graph acyclic ⇒ [ErrTotalRec] on cycles). */
  /** S2 flux-collections (note §5) : applier des MÉTHODES container (receveur map/set).
   * Coercitions K/V par JOIN — le treillis concrétise la ⊥-forme de C.empty au premier site
   * DONNEUR (insert/add) ; règle ⊥-CRISPE (S0-R3 F3) : une op qui appellerait cellsOf sur un
   * composant encore ⊥ meurt ICI, enseignée — jamais une surprise de lowering. Une clé
   * INSÉRÉE re-passe la gate d'admissibilité §4 (la decl n'a pas vu les clés value-driven).
   * Sur receveur container, containerCall gagne MÊME sur un def homonyme (S0-R3 F6 — aucun
   * def pré-existant ne pouvait recevoir un container). */
  /** S3.1b : ctors DONNEURS Tree. `node` est VARIADIQUE — Tree.node(x, t1, t2, …) : un
   * vec-literal de kids à Ns ≠ serait ⊤ par N-RIGIDITÉ du treillis (transcription épinglée
   * du doc §3.5 sous-spécifié) ; cap dérivé 1+ΣNk ([ErrTotal] > nMax, patron union S2).
   * `unfold(seed, step, N)` : anamorphisme BFS borné — step lie S (kind du seed) et rend
   * record{value: κ, kids: vec(S', B)} avec join(S, S') total (les kid-seeds re-nourrissent
   * le pas). κ/value structurés LÉGAUX (stockage donneur, jamais une lecture). */
  private treeCtorCall(member: 'node' | 'unfold', args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    const bad = (code: 'ErrArg' | 'ErrDim' | 'ErrTotal', msg: string): Synth => this.err(code, e, msg);
    if (member === 'node') {
      if (args.length < 1) return bad('ErrArg', 'Tree.node attend (x, kid1, kid2, …) — la valeur racine puis 0..k sous-arbres en arguments SÉPARÉS');
      const xA = this.synthArgFw(`Tree.${member}`, args[0].value, args[0], env);
      { const g = this.freezePendingErr(xA, e); if (g !== null) return g; } // R94-Z2 : Tree.node ne fige pas un pending taggé
      let el: Kind = xA.poison === true ? BOT : xA.kind;
      let total = 1;
      let poison = xA.poison === true;
      for (let i = 1; i < args.length; i++) {
        const kA = this.synthArgFw(`Tree.${member}`, args[i].value, args[i], env);
        poison = poison || kA.poison === true;
        if (kA.poison === true || kA.kind.k === 'top') continue;
        if (kA.kind.k !== 'tree') {
          return bad('ErrArg', `kid ${i} de Tree.node : un Tree(κ, N) exigé — reçu ${showKind(kA.kind)} (les kids passent en arguments séparés : Tree.node(x, t1, t2))`);
        }
        total += kA.kind.n;
        const j = join(el, kA.kind.el);
        if (j.k === 'top' && el.k !== 'top') {
          return bad('ErrDim', `kid ${i} de Tree.node : élément ${showKind(kA.kind.el)} inconciliable avec ${showKind(el)}`);
        }
        // R117-Z2 : frère R113b — l'el joint des kids s'effacerait en quantity nu à actif commun.
        const erN = this.erasedTaggedLeafOf(el, kA.kind.el, j);
        if (erN !== null) {
          return bad('ErrDim', `kid ${i} de Tree.node : l'effacement de dimension (point⊔delta / D⊔D′) avec ${showKind(el)} perdrait l'actif commun — uniformiser la dimension (tout point OU tout delta)`);
        }
        el = j;
      }
      if (total > this.nMax) return bad('ErrTotal', `Tree.node : capacité dérivée 1+ΣNk = ${total} > N_max (${this.nMax})`);
      this.trackLen(total);
      return synth({ k: 'tree', el, n: total }, poison ? { poison: true } : {});
    }
    if (args.length !== 3) return bad('ErrArg', 'Tree.unfold attend (seed, (s) -> { value, kids }, N)');
    const sA = this.synthArgFw(`Tree.${member}`, args[0].value, args[0], env);
    { const g = this.freezePendingErr(sA, e); if (g !== null) return g; } // R94-Z2 : Tree.unfold seed ne fige pas un pending taggé (re-nourrit le pas)
    const nV = this.synthArgFw(`Tree.${member}`, args[2].value, args[2], env);
    const n = nV.cvMax ?? nV.cv;
    if (nV.kind.k !== 'lit' || n === undefined || !Number.isInteger(n) || n <= 0 || n > this.nMax) {
      return bad('ErrTotal', `N de Tree.unfold : entier CONST 0 < N ≤ ${this.nMax} exigé (§3.2.4c)`);
    }
    this.trackLen(n);
    // A14-R28 : le re-nourrissage kid-seeds→s fait de l'unfold un ACCUMULATEUR (anamorphisme
    // — la 15ᵉ route ; R27 n'avait exclu que les catamorphismes SANS seed). Typage
    // RÉCONCILIÉ : passe 0 au seed nu → si les kid-seeds ÉLARGISSENT (adoption seed-lit),
    // (a) montée meas-POINT ⇒ sonde anti-blanchiment (miroir foldAccFixpoint : le join
    // une-passe laissait Σλ=n au runtime — jumeaux °C/°F divergents Δ=(n−1)·offset, I7
    // d'accord sur la valeur fausse) ; (b) sinon la re-frappe au seed réconcilié EST le
    // typage honnête (l'el/value passe-0 était PÉRIMÉ : Tree(lit) sur des valeurs m
    // runtime = strip muet, puis lit+kg aval mélange les familles) — diags passe-0 jetés,
    // la passe 1 les ré-émet (zéro duplicat).
    const typeStep = (acc: Synth): Synth => this.lambdaArgFw(`Tree.${member}`, args[1], { arity: 1, binds: [{ arg: 0 }] }, [acc], env);
    const mark0 = this.diagnostics.length;
    let body = typeStep(sA);
    if (body.poison === true) return synth({ k: 'tree', el: TOP, n }, { poison: true });
    let bk = body.kind;
    if (bk.k !== 'record' || bk.fields.length !== 2 || bk.fields[0].name !== 'value' || bk.fields[1].name !== 'kids') {
      return bad('ErrArg', `le pas de Tree.unfold rend record{value, kids: vec(seed, B)} — reçu ${showKind(bk)} (forme ÉPINGLÉE, doc §3.5 sous-spécifié)`);
    }
    let kidsK = bk.fields[1].kind;
    if (kidsK.k !== 'vec') {
      return bad('ErrArg', `kids du pas de Tree.unfold : un vec(seed, B) exigé — reçu ${showKind(kidsK)}`);
    }
    if (sA.poison !== true && sA.kind.k !== 'top') {
      const j = join(sA.kind, kidsK.el);
      if (j.k === 'top') {
        return bad('ErrDim', `kid-seeds de Tree.unfold : ${showKind(kidsK.el)} inconciliable avec le seed ${showKind(sA.kind)} (ils re-nourrissent le pas)`);
      }
      // A14-R28b (balayage pilote, même surface) : le ⊔ ÉLARGIT les tags meas ≠ vers num
      // sans jamais rendre ⊤ — le garde ci-dessus reposait sur le chemin-widening (la
      // phrase scellée §2 « safety never rests on ⊔ » violée, classe R14/R20) :
      // unfold(m-seed, kids kg) admis, Tree(meas[m]) MENTEUR sur des valeurs kg au
      // runtime (valueIn cm = 100 d'un KILOGRAMME, I7 d'accord). Le re-nourrissage est
      // une décision d'ÉGALITÉ (le λ relira le kid-seed au kind du seed) — SSOT
      // measKeyGateOkDeep (R14/R20 : identité map+bit, lit adopte, one-sided gate,
      // récursif, 0 jambe asset — px/asset souverains) ; l'hétérogène VOULU s'écrit
      // toUnit / meas.value (doctrine union R17).
      if (!measKeyGateOkDeep(sA.kind, kidsK.el)) {
        return bad('ErrDim', `kid-seeds de Tree.unfold : ${showKind(kidsK.el)} re-nourrit un pas typé au seed ${showKind(sA.kind)} — identité de mesure exigée ([CmpEq]) ; convertir explicitement (toUnit / meas.value)`);
      }
      if (!kindEq(j, sA.kind) && this.measGainedDeepK(j, sA.kind, (k) => this.hasMeasAnyDeepK(k))) {
        // ADOPTION MEAS-GAGNANTE (le seed-lit prend un tag meas des kid-seeds) — le typage
        // passe-0 est périmé : re-frappe HONNÊTE au seed réconcilié (R28c), diags passe-0
        // jetés (la passe 1 les ré-émet — zéro duplicat). La re-frappe est AUSSI le gate
        // anti-blanchiment R28 : à s:=point, le pas Σ fige ses pendings Σλ=n EN CLAIR
        // (ErrDim kernel-parité — pas besoin de la sonde jetée de foldAccFixpoint : ici on
        // ne retourne jamais à la loi passe-0 sur l'axe meas). Portée A14 STRICTE : une
        // adoption px/asset (lit→price) garde la loi passe-0 byte-identique (el périmé
        // côté px = territoire A9, flaggé au sceau) — re-frapper y ferait parler la
        // ceinture WarnAffine des Σ-points prix.
        this.diagnostics.length = mark0;
        body = typeStep(synth(j));
        { const mp2 = this.measPendingOf(body); if (mp2) return this.errMeasPending(e, mp2.lam); }
        if (body.poison === true) return synth({ k: 'tree', el: TOP, n }, { poison: true });
        bk = body.kind;
        if (bk.k !== 'record' || bk.fields.length !== 2 || bk.fields[0].name !== 'value' || bk.fields[1].name !== 'kids') {
          return bad('ErrArg', `le pas de Tree.unfold rend record{value, kids: vec(seed, B)} — reçu ${showKind(bk)} (forme ÉPINGLÉE, doc §3.5 sous-spécifié)`);
        }
        kidsK = bk.fields[1].kind;
        if (kidsK.k !== 'vec') {
          return bad('ErrArg', `kids du pas de Tree.unfold : un vec(seed, B) exigé — reçu ${showKind(kidsK)}`);
        }
        // stabilité sur l'axe MEAS seul : les kid-seeds re-frappés gardent l'identité de
        // mesure réconciliée (une 2ᵉ montée n'est plus une adoption — le lit est
        // consommé) ; les jambes px/bare peuvent flotter (leur doctrine est ailleurs).
        const j2 = join(j, kidsK.el);
        if (j2.k === 'top' || !measKeyGateOkDeep(j, kidsK.el)) {
          return bad('ErrDim', `kid-seeds de Tree.unfold : le pas re-frappé au seed réconcilié ${showKind(j)} rend des kid-seeds ${showKind(kidsK.el)} — le re-nourrissage ne se stabilise pas (point-fixe §3.2.9 C) ; annoter le seed au kind final`);
        }
      }
    }
    return synth({ k: 'tree', el: bk.fields[0].kind, n }, sA.poison === true ? { poison: true } : {});
  }

  /** S3.1a : méthodes Tree — occupation (count via bit fc, isEmpty via rt, isFull via fh),
   * cap (const du kind, ⊥ légal), root (lecteur : handle num|na). MÊME règle ⊥-crispe que
   * containerCall (les lecteurs exigent la forme — le stride des offsets dépend de |G|) ;
   * les méthodes Map/Set sur un Tree = ErrArg nommé. */
  private treeCall(fname: string, recv: Synth, args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    const labErr = this.rejectLabeledArgs(fname, args);
    if (labErr !== null) return labErr; // D16 : la route container gagne sur un def homonyme (D7) — liaison positionnelle
    if (recv.poison === true) return { ...recv }; // #8 PURGE-2 anti-cascade : un récepteur DÉJÀ diagnostiqué (pare-feu live d'une donneuse amont, arg poison…) ne re-signale pas la leçon ⊥/forme — miroir du garde UFCS hors-container (1 faute = 1 message)
    { const g = this.liveGate(fname, recv, e); if (g !== null) return g; } // #8 PURGE F1 : ceinture récepteur (live(tree) direct — les entrées sont gatées par synthArgFw/lambdaArgFw)
    const ck = recv.kind as Extract<Kind, { k: 'tree' }>;
    const bad = (code: 'ErrArg' | 'ErrRepr' | 'ErrDim', msg: string): Synth => this.err(code, e, msg);
    const arity = (want: number, form: string): Synth | null =>
      (args.length === want ? null : bad('ErrArg', `« ${fname} » attend ${form} — reçu ${args.length} argument(s)`));
    const poisoned = (): boolean => recv.poison === true;
    const needForm = (): Synth | null => (ck.el.k === 'bot'
      ? bad('ErrArg', `« ${fname} » sur un Tree au kind encore ⊥ — construisez concret (Tree.node/Tree.unfold), le join du treillis fait le reste (§5)`)
      : null);
    const structuredEl = (k: Kind): boolean => k.k === 'variant' || k.k === 'record' || k.k === 'vec' || k.k === 'map' || k.k === 'set' || k.k === 'tree' || k.k === 'deque';
    switch (fname) {
      case 'cap': {
        const a = arity(0, '()'); if (a !== null) return a;
        return synth(LIT, { cv: ck.n, ...(poisoned() ? { poison: true } : {}) }); // const du KIND — jamais needForm (⊥ légal)
      }
      case 'count': case 'isEmpty': case 'isFull': {
        const a = arity(0, `() — l'occupation d'un Tree se lit sans argument`); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        return synth(fname === 'count' ? NUM : SIGNAL, poisoned() ? { poison: true } : {});
      }
      case 'root': {
        const a = arity(0, '()'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        return synth(NUM, poisoned() ? { poison: true } : {}); // handle num | na (règle 2)
      }
      // ── S3.2 : lecteurs hiérarchiques + écritures ──
      case 'children': {
        const a = arity(1, '(h)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        const hA = this.synthArgFw(fname, args[0].value, args[0], env);
        if (hA.poison !== true && structuredEl(hA.kind)) return bad('ErrArg', `le handle de ${fname} : SCALAIRE exigé — reçu ${showKind(hA.kind)}`); // sceau campagne R6
        if (hA.poison !== true) { // A14-R7 : miroir READ v[i]
          const om = this.ordinalArgGate(args[0], hA.kind, `le handle de ${fname}`);
          if (om !== null) return bad('ErrArg', om);
        }
        return synth(vec(NUM, ck.n), poisoned() || hA.poison === true ? { poison: true } : {}); // handles na-paddés
      }
      case 'parent': {
        const a = arity(1, '(h)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        const hA = this.synthArgFw(fname, args[0].value, args[0], env);
        if (hA.poison !== true && structuredEl(hA.kind)) return bad('ErrArg', `le handle de ${fname} : SCALAIRE exigé — reçu ${showKind(hA.kind)}`); // sceau campagne R6
        if (hA.poison !== true) { // A14-R7 : miroir READ v[i]
          const om = this.ordinalArgGate(args[0], hA.kind, `le handle de ${fname}`);
          if (om !== null) return bad('ErrArg', om);
        }
        return synth(NUM, poisoned() || hA.poison === true ? { poison: true } : {});
      }
      case 'depth': {
        const a = arity(0, '()'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        return synth(NUM, poisoned() ? { poison: true } : {});
      }
      case 'flatten': case 'toVec': {
        // S5.1 : tree.toVec ≡ flatten (pré-ordre — le pivot §4)
        const a = arity(0, '()'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        // structGate uniforme (S2 R6) : un κ STRUCTURÉ sortirait ses cellules NUES dans le
        // vec — tranche ENSEIGNÉE (pont : tree.map vers un scalaire d'abord). S4.0 : liste
        // UNIQUE structuredEl (l'énumération dupliquée avait dérivé — deque manquait)
        if (structuredEl(ck.el)) {
          return bad('ErrArg', `${fname} exposerait un élément STRUCTURÉ (${showKind(ck.el)}) hors du Tree — hors tranche S3 : projeter d'abord (tree.map vers un scalaire)`);
        }
        return synth(vec(ck.el, ck.n), poisoned() ? { poison: true } : {}); // pré-ordre, queue na
      }
      case 'insertChild': {
        const a = arity(2, '(parent, x)'); if (a !== null) return a;
        const hA = this.synthArgFw(fname, args[0].value, args[0], env);
        if (hA.poison !== true && structuredEl(hA.kind)) return bad('ErrArg', `le handle de ${fname} : SCALAIRE exigé — reçu ${showKind(hA.kind)}`);
        if (hA.poison !== true) { // A14-R7 : miroir READ v[i]
          const om = this.ordinalArgGate(args[0], hA.kind, `le handle de ${fname}`);
          if (om !== null) return bad('ErrArg', om);
        } // sceau campagne R6
        const xA = this.synthArgFw(fname, args[1].value, args[1], env);
        { const g = this.freezePendingErr(xA, e); if (g !== null) return g; } // R94-Z2 : insertChild ne fige pas un pending taggé
        // DONNEUSE (§5.2) : légale sur ⊥-forme — x concrétise l'élément par le join
        const j = xA.poison === true || xA.kind.k === 'bot' ? ck.el : join(ck.el, xA.kind);
        if (j.k === 'top' && ck.el.k !== 'top') {
          return bad('ErrDim', `valeur d'insertChild : ${showKind(xA.kind)} inconciliable avec ${showKind(ck.el)}`);
        }
        // R117-Z2 : frère R113b — la donneuse widen (R100) vaut pour le CROSS-actif (⊤base),
        // pas pour l'effacement pt⊔delta / D⊔D′ à base commune (dissolution, l'el sort par flatten).
        const erI = this.erasedTaggedLeafOf(ck.el, xA.kind, j);
        if (erI !== null) {
          return bad('ErrDim', `valeur d'insertChild : l'effacement de dimension (point⊔delta / D⊔D′) avec ${showKind(ck.el)} perdrait l'actif commun — uniformiser la dimension (tout point OU tout delta)`);
        }
        return synth(record([
          { name: 'tree', kind: { k: 'tree', el: j, n: ck.n } },
          { name: 'node', kind: NUM },
        ]), poisoned() || hA.poison === true || xA.poison === true ? { poison: true } : {});
      }
      case 'prune': {
        const a = arity(1, '(h)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        const hA = this.synthArgFw(fname, args[0].value, args[0], env);
        if (hA.poison !== true && structuredEl(hA.kind)) return bad('ErrArg', `le handle de ${fname} : SCALAIRE exigé — reçu ${showKind(hA.kind)}`); // sceau campagne R6
        if (hA.poison !== true) { // A14-R7 : miroir READ v[i]
          const om = this.ordinalArgGate(args[0], hA.kind, `le handle de ${fname}`);
          if (om !== null) return bad('ErrArg', om);
        }
        return synth({ k: 'tree', el: ck.el, n: ck.n }, poisoned() || hA.poison === true ? { poison: true } : {});
      }
      // ── S3.3 : map (valeurs, structure INTACTE) + fold/scanUp (catamorphisme) ──
      case 'map': {
        const a = arity(1, '((v) -> r)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        if (structuredEl(ck.el)) {
          return bad('ErrArg', `map exposerait un élément STRUCTURÉ (${showKind(ck.el)}) au bind de la lambda — hors tranche S3 (composer par un Tree de scalaires)`);
        }
        const body = this.lambdaArgFw(fname, args[0], { arity: 1, binds: [{ arg: 0 }] }, [synth(ck.el)], env);
        { const g = this.freezePendingErr(body, e); if (g !== null) return g; } // R94-Z2 : tree.map ne fige pas un pending taggé
        return synth({ k: 'tree', el: body.kind, n: ck.n }, poisoned() || body.poison === true ? { poison: true } : {});
      }
      case 'scanDown': {
        const a = arity(2, '(seed, (parentAcc, v) -> C)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        if (structuredEl(ck.el)) return bad('ErrArg', `scanDown exposerait un élément STRUCTURÉ (${showKind(ck.el)}) au bind — hors tranche S3`);
        const seed = this.synthArgFw(fname, args[0].value, args[0], env);
        const redSD = { arity: 1 as 1 | 2, fv: undefined as FnVal | undefined }; // rc3 F-1
        const { jb: joined } = this.foldAccFixpoint(seed, null, (acc) => this.lambdaArgFw(fname, args[1], { arity: 2, binds: [{ arg: 0 }, { arg: 1 }] }, [acc, synth(ck.el)], env, redSD), e, 'le seed et le pas du scanDown'); // C composite LÉGAL : le SEED est le template
        if (joined.poison !== true) { const sg = this.aggSeedError(redSD.fv, seed, fname, args[1] ?? e); if (sg !== null) return sg; } // rc3 F-1 ; c-4 F-5 : pas de cascade
        // R114-Z2 : le carry affine R113 (point⊔delta same-actif) ne peut PAS être figé dans le
        // slot EL (un Kind — R113b) : `el: joined.kind` droppait l'actif porté, le ± aval fuyait.
        // Rejet franc par les messagers standard ; cross-base (⊤base, sans carry) reste widen.
        const mpD = this.measPendingOf(joined); if (mpD) return this.errMeasPending(e, mpD.lam);
        const ppD = this.pxPendingOf(joined); if (ppD) return this.errPxPending(e, ppD);
        return synth({ k: 'tree', el: joined.kind, n: ck.n }, joined.poison === true || poisoned() ? { poison: true } : {});
      }
      case 'scanDownBatch': {
        const a = arity(2, '(seed, (parentAcc, v, kids) -> vec(C, B))'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        if (structuredEl(ck.el)) return bad('ErrArg', `scanDownBatch exposerait un élément STRUCTURÉ (${showKind(ck.el)}) au bind — hors tranche S3`);
        const seed = this.synthArgFw(fname, args[0].value, args[0], env);
        { const g = this.freezePendingErr(seed, e); if (g !== null) return g; } // R94-Z2 : scanDownBatch seed ne fige pas un pending taggé (join brut :j, pas joinBranches)
        const body = this.lambdaArgFw(fname, args[1], { arity: 3, binds: [{ arg: 0 }, { arg: 1 }, { arg: 2 }] }, [seed, synth(ck.el), synth(vec(ck.el, ck.n))], env);
        if (body.poison === true) return synth({ k: 'tree', el: TOP, n: ck.n }, { poison: true });
        if (body.kind.k !== 'vec') {
          return bad('ErrArg', `le pas de scanDownBatch rend un vec(C, B) — le LOT des C de tous les enfants (contrat scellé §3.5) ; reçu ${showKind(body.kind)}`);
        }
        // R114-Z2 : join KIND brut seed⊔el-du-lot (le commentaire R94 « join brut :j » nommait déjà
        // l'asymétrie) → délégation à joinBranches (portage/gates/messages uniformes) ; le slot EL
        // ne peut pas figer un pending porté (R113b) — rejet franc, cross-base reste widen.
        const { jb: jbB } = this.foldAccFixpoint(seed, synth(body.kind.el), (acc) => {
          // re-type du pas à acc élargi (A14-R27) — seul le bind 0 (parentAcc) dépend de l'acc ;
          // une casse de forme au re-type dégrade en ⊤-poison (la passe 0 a déjà messagé la forme).
          const b2 = this.lambdaArgFw(fname, args[1], { arity: 3, binds: [{ arg: 0 }, { arg: 1 }, { arg: 2 }] }, [acc, synth(ck.el), synth(vec(ck.el, ck.n))], env);
          return b2.poison !== true && b2.kind.k === 'vec' ? synth(b2.kind.el) : synth(TOP, { poison: true });
        }, e, 'le seed et les éléments du lot de scanDownBatch');
        if (jbB.poison === true) return synth({ k: 'tree', el: TOP, n: ck.n }, { poison: true });
        const mpB = this.measPendingOf(jbB); if (mpB) return this.errMeasPending(e, mpB.lam);
        const ppB = this.pxPendingOf(jbB); if (ppB) return this.errPxPending(e, ppB);
        return synth({ k: 'tree', el: jbB.kind, n: ck.n }, poisoned() ? { poison: true } : {});
      }
      case 'fold': case 'scanUp': {
        const a = arity(1, '((value, kidResults) -> R)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        if (structuredEl(ck.el)) {
          return bad('ErrArg', `${fname} exposerait un élément STRUCTURÉ (${showKind(ck.el)}) au bind de la lambda — hors tranche S3`);
        }
        // le bind kidResults dépend de R (le résultat MÊME de la lambda) : passe-SONDE
        // (diags CAPTURÉS-JETÉS, doctrine S2.5 pin i) avec kids = vec(⊥, N) → R1, puis
        // passe RÉELLE avec kids = vec(R1, N) — zéro diagnostic dupliqué, un seul rebond
        // (⊥ joint sous tout : R1 est déjà le kind du corps pour les catas réels)
        const savedD = this.diagnostics.splice(0);
        let probeR: Kind = BOT;
        try {
          probeR = this.lambdaArgFw(fname, args[0], { arity: 2, binds: [{ arg: 0 }, { arg: 1 }] }, [synth(ck.el), synth(vec(BOT, ck.n))], env).kind;
        } finally {
          this.diagnostics.length = 0;
          for (const d of savedD) this.diagnostics.push(d);
        }
        const body = this.lambdaArgFw(fname, args[0], { arity: 2, binds: [{ arg: 0 }, { arg: 1 }] }, [synth(ck.el), synth(vec(probeR, ck.n))], env);
        { const g = this.freezePendingErr(body, e); if (g !== null) return g; } // R94-Z2 : tree.fold/map ne fige pas un pending taggé
        const R = body.kind;
        if (structuredEl(R)) {
          return bad('ErrArg', `${fname} à résultat COMPOSITE (${showKind(R)}) — hors tranche v1 (les kidResults n'ont pas de template) : pont scanDown(seed, …), le seed porte la forme`);
        }
        const flags = poisoned() || body.poison === true ? { poison: true } : {};
        return fname === 'fold' ? synth(R, flags) : synth({ k: 'tree', el: R, n: ck.n }, flags);
      }
      default:
        return bad('ErrArg', `« ${fname} » n'est pas une méthode Tree — l'API §3.5 : root/count/isEmpty/isFull/cap (S3.1), puis children/parent/insertChild/prune/fold/map/flatten/depth/scanUp/scanDown/scanDownBatch (S3.2+)`);
    }
  }

  /** S4.3 : Deque.of(v) — compaction na-sautée du vec source (D-8) : hd=0, ln=count(v),
   *  N = cap(source), front→back = ordre source (§8 « vec → deque »). L'absence d'un vec
   *  (na scalaire, composite TOUT-na — note (c)) est SAUTÉE : la loi DENSE à l'entrée.
   *  El SCALAIRE v1 (structGate uniforme — pont v.map). El ⊥ (source [na] pur) : légal,
   *  le deque reste ⊥-forme (aucune valeur jamais vue — les lecteurs needForm). */
  private dequeOfCall(args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    if (args.length !== 1) return this.err('ErrArg', e, `Deque.of attend (v) — un vec source, reçu ${args.length} argument(s)`);
    const vA = this.synthArgFw('Deque.of', args[0].value, args[0], env);
    if (vA.poison === true || vA.kind.k === 'top') return { ...vA }; // anti-cascade
    const vB = this.bridgeOfKind(vA); // S5.4 : auto-pont container→toVec (§8)
    if (vB.kind.k !== 'vec') {
      return this.err('ErrArg', e, `Deque.of attend un vec ou un container — reçu ${showKind(vA.kind)} (§8 : le pivot toVec)`);
    }
    const vk2 = vB.kind as Extract<Kind, { k: 'vec' }>;
    const el = vk2.el;
    if (el.k === 'variant' || el.k === 'record' || el.k === 'vec' || el.k === 'map' || el.k === 'set' || el.k === 'tree' || el.k === 'deque') {
      return this.err('ErrArg', e, `Deque.of d'éléments STRUCTURÉS (${showKind(el)}) — hors tranche S4 : projeter d'abord (v.map vers un scalaire)`);
    }
    this.trackLen(vk2.n);
    return synth({ k: 'deque', el, n: vk2.n }); // poison déjà early-return (anti-cascade)
  }

  /** S5.2 : Set.of(v) / v.toSet() — depuis le pivot vec (§8) : l'élément devient une CLÉ
   *  (gate d'admissibilité §4, motifs nommés — miroir keyGate) ; cap = N source ; el ⊥
   *  ([na] pur) : la ⊥-forme reste (keyReject(⊥) passe). Les containers se projettent
   *  d'abord (c.toVec() — auto-pont S5.4). */
  private setOfCall(args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    if (args.length !== 1) return this.err('ErrArg', e, `Set.of attend (v) — un vec source, reçu ${args.length} argument(s)`);
    const vA = this.synthArgFw('Set.of', args[0].value, args[0], env);
    if (vA.poison === true || vA.kind.k === 'top') return { ...vA };
    const vB = this.bridgeOfKind(vA); // S5.4 : auto-pont container→toVec (§8)
    if (vB.kind.k !== 'vec') {
      return this.err('ErrArg', e, `Set.of attend un vec ou un container — reçu ${showKind(vA.kind)} (§8 : le pivot toVec)`);
    }
    return this.vecKeySetSynth('Set.of', vB, e);
  }

  private vecToSetCall(recv: Synth, args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    if (args.length !== 0) return this.err('ErrArg', e, `« toSet » attend () — reçu ${args.length} argument(s)`);
    { const g = this.liveGate('toSet', recv, e); if (g !== null) return g; } // #8 PURGE F1 : source vec live (List de live) → jamais dans un Set
    return this.vecKeySetSynth('toSet', recv, e);
  }

  /** S5.4 : auto-pont §8 — un arg CONTAINER se projette par le kind de SON toVec
   *  (Set→key, Map→record{key,val}, Tree/Deque→el) ; la validation continue sur le vec. */
  private bridgeOfKind(vA: Synth): Synth {
    const k = vA.kind;
    if (k.k === 'set') return { ...vA, kind: vec(k.key, k.n) };
    if (k.k === 'map') return { ...vA, kind: vec(record([{ name: 'key', kind: k.key }, { name: 'val', kind: k.val }]), k.n) };
    if (k.k === 'tree' || k.k === 'deque') return { ...vA, kind: vec(k.el, k.n) };
    return vA;
  }

  private vecKeySetSynth(what: string, vA: Synth, e: { from: number; to: number }): Synth {
    const vk = vA.kind as Extract<Kind, { k: 'vec' }>;
    const rej = vk.el.k === 'bot' ? null : keyReject(vk.el, showKind);
    if (rej !== null) {
      return this.err('ErrArg', e, `clé de « ${what} » inadmissible — ${rej.what} (${rej.motif === 'no-eq' ? "pas d'égalité décidable" : rej.motif === 'no-order' ? "pas d'ordre canonique SSOT" : 'représentation cachée'})`);
    }
    // tranche S2 des BALAYAGES : clé MONO-cellule (miroir fold/union kc==1 — les composites
    // ne sont admis qu'aux point-ops eqCellsNet/lexLessNet) ; variant nullaire (1 cellule tag) passe
    if (vk.el.k === 'record' || vk.el.k === 'vec') {
      return this.err('ErrArg', e, `${what} d'éléments COMPOSITES (${showKind(vk.el)}) — hors tranche (les balayages container sont mono-cellule, miroir fold/union S2) : porter un discriminant scalaire`);
    }
    this.trackLen(vk.n);
    return synth({ k: 'set', key: vk.el, n: vk.n }, vA.poison === true ? { poison: true } : {});
  }

  /** S5.3 : Map.of(pairs) — pairs = vec(record{key, val}, M) champs EXACTS (miroir entries,
   *  round-trip Map.of(m.toVec()) ≡ m) ; dedup DERNIÈRE-GAGNE (§8) ; kc = vc = 1 (tranche
   *  S2.3 entries). */
  private mapOfCall(args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    if (args.length !== 1) return this.err('ErrArg', e, `Map.of attend (pairs) — un vec de records {key, val}, reçu ${args.length} argument(s)`);
    const vA = this.synthArgFw('Map.of', args[0].value, args[0], env);
    if (vA.poison === true || vA.kind.k === 'top') return { ...vA };
    const vB = this.bridgeOfKind(vA); // S5.4 : Map.of(m) ≡ Map.of(m.toVec()) — round-trip direct
    if (vB.kind.k !== 'vec') {
      return this.err('ErrArg', e, `Map.of attend un vec de records {key, val} ou un Map — reçu ${showKind(vA.kind)} (§8 : m.toVec() rend cette forme)`);
    }
    const vk3 = vB.kind as Extract<Kind, { k: 'vec' }>;
    const el = vk3.el;
    if (el.k === 'bot') { this.trackLen(vk3.n); return synth({ k: 'map', key: BOT, val: BOT, n: vk3.n }); }
    if (el.k !== 'record' || el.fields.length !== 2 || el.fields[0].name !== 'key' || el.fields[1].name !== 'val') {
      return this.err('ErrArg', e, `Map.of : chaque paire est un record {key, val} EXACT — reçu ${showKind(el)} (miroir entries §8)`);
    }
    const K = el.fields[0].kind, V = el.fields[1].kind;
    const rej = K.k === 'bot' ? null : keyReject(K, showKind);
    if (rej !== null) {
      return this.err('ErrArg', e, `clé de « Map.of » inadmissible — ${rej.what} (${rej.motif === 'no-eq' ? "pas d'égalité décidable" : rej.motif === 'no-order' ? "pas d'ordre canonique SSOT" : 'représentation cachée'})`);
    }
    if (K.k === 'record' || K.k === 'vec') {
      return this.err('ErrArg', e, `Map.of à clé COMPOSITE (${showKind(K)}) — hors tranche (mono-cellule, miroir entries S2.3) : porter un discriminant scalaire`);
    }
    if (V.k === 'variant' || V.k === 'record' || V.k === 'vec' || V.k === 'map' || V.k === 'set' || V.k === 'tree' || V.k === 'deque') {
      return this.err('ErrArg', e, `Map.of à valeur COMPOSITE (${showKind(V)}) — hors tranche (mono-cellule, miroir entries S2.3)`);
    }
    this.trackLen(vk3.n);
    return synth({ k: 'map', key: K, val: V, n: vk3.n }); // poison déjà early-return (anti-cascade)
  }

  /** S5.3 : v.toMap(keyFn) — clés = keyFn(x) (admissibles, mono-cellule), valeurs = x. */
  private vecToMapCall(recv: Synth, args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    if (args.length !== 1) return this.err('ErrArg', e, `« toMap » attend ((x) -> clé) — reçu ${args.length} argument(s)`);
    { const g = this.liveGate('toMap', recv, e); if (g !== null) return g; } // #8 PURGE F1 : source vec live → jamais dans un Map
    const vk = recv.kind as Extract<Kind, { k: 'vec' }>;
    const body = this.lambdaArgFw('toMap', args[0], { arity: 1, binds: [{ arg: 0 }] }, [synth(vk.el)], env);
    { const g = this.freezePendingErr(body, e); if (g !== null) return g; } // R97-Z2 : la clé FRAÎCHE de keyFn ne fige pas un pending taggé (miroir Map.insert/tree.map — le seul vec→Map à lambda-clé, manqué par le sweep par-surface R94/R95)
    const K = body.kind;
    if (body.poison !== true && K.k !== 'bot') {
      const rej = keyReject(K, showKind);
      if (rej !== null) {
        return this.err('ErrArg', e, `clé de « toMap » inadmissible — ${rej.what} (${rej.motif === 'no-eq' ? "pas d'égalité décidable" : rej.motif === 'no-order' ? "pas d'ordre canonique SSOT" : 'représentation cachée'})`);
      }
      if (K.k === 'record' || K.k === 'vec') {
        return this.err('ErrArg', e, `toMap à clé COMPOSITE (${showKind(K)}) — hors tranche (mono-cellule) : porter un discriminant scalaire`);
      }
    }
    if (vk.el.k === 'variant' || vk.el.k === 'record' || vk.el.k === 'vec' || vk.el.k === 'map' || vk.el.k === 'set' || vk.el.k === 'tree' || vk.el.k === 'deque') {
      return this.err('ErrArg', e, `toMap d'éléments COMPOSITES (${showKind(vk.el)}) en valeur — hors tranche (mono-cellule, miroir entries S2.3)`);
    }
    this.trackLen(vk.n);
    return synth({ k: 'map', key: K, val: vk.el, n: vk.n }, recv.poison === true || body.poison === true ? { poison: true } : {});
  }

  /** S4 Deque(κ,N) — anneau D1 (plan S4-DEQUE-PLAN) : lecteurs O(1) sur ln@ (D-2), peek·at
   *  = gather modulaire (D-4). structGate uniforme R6 : peek/at EXPOSENT κ — el structuré =
   *  tranche ENSEIGNÉE (pont d.map, miroir tree.flatten). Doctrine (d) : le composite reste
   *  STOCKABLE (push/pop/count S4.2 — seule l'exposition nue est gatée). */
  private dequeCall(fname: string, recv: Synth, args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    const labErr = this.rejectLabeledArgs(fname, args);
    if (labErr !== null) return labErr; // D16 : la route container gagne sur un def homonyme (D7) — liaison positionnelle
    if (recv.poison === true) return { ...recv }; // #8 PURGE-2 anti-cascade DEQUE : miroir treeCall (1 faute = 1 message)
    { const g = this.liveGate(fname, recv, e); if (g !== null) return g; } // #8 PURGE F1 : ceinture récepteur (live(deque) direct)
    const ck = recv.kind as Extract<Kind, { k: 'deque' }>;
    const bad = (code: 'ErrArg' | 'ErrRepr' | 'ErrDim', msg: string): Synth => this.err(code, e, msg);
    const arity = (want: number, form: string): Synth | null =>
      (args.length === want ? null : bad('ErrArg', `« ${fname} » attend ${form} — reçu ${args.length} argument(s)`));
    const poisoned = (): boolean => recv.poison === true;
    const needForm = (): Synth | null => (ck.el.k === 'bot'
      ? bad('ErrArg', `« ${fname} » sur un Deque au kind encore ⊥ — construisez concret (pushBack/pushFront, Deque.of), le join du treillis fait le reste (§5)`)
      : null);
    const structuredEl = (k: Kind): boolean => k.k === 'variant' || k.k === 'record' || k.k === 'vec' || k.k === 'map' || k.k === 'set' || k.k === 'tree' || k.k === 'deque';
    const exposeGate = (): Synth | null => (structuredEl(ck.el)
      ? bad('ErrArg', `${fname} exposerait un élément STRUCTURÉ (${showKind(ck.el)}) hors du Deque — hors tranche S4 : projeter d'abord (d.map vers un scalaire)`)
      : null);
    switch (fname) {
      case 'cap': {
        const a = arity(0, '()'); if (a !== null) return a;
        return synth(LIT, { cv: ck.n, ...(poisoned() ? { poison: true } : {}) }); // const du KIND — jamais needForm (⊥ légal)
      }
      case 'count': case 'isEmpty': case 'isFull': {
        const a = arity(0, `() — l'occupation d'un Deque se lit sans argument (O(1) sur ln, D-2)`); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        return synth(fname === 'count' ? NUM : SIGNAL, poisoned() ? { poison: true } : {});
      }
      case 'peekFront': case 'peekBack': {
        const a = arity(0, '()'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        const g = exposeGate(); if (g !== null) return g;
        return synth(ck.el, poisoned() ? { poison: true } : {}); // κ|na (le na vit dans la valeur — spec §3.2)
      }
      case 'at': {
        const a = arity(1, '(i)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        const g = exposeGate(); if (g !== null) return g;
        const iA = this.synthArgFw(fname, args[0].value, args[0], env);
        // Sceau campagne R5 : l'indice est SCALAIRE (la seule position indice/clé du
        // sous-système qui manquait sa garde — un bundle forgeait un dag crashant les
        // 3 moteurs ; miroir vec.setAt / map.get)
        if (iA.poison !== true && structuredEl(iA.kind)) {
          return bad('ErrArg', `l'indice de at : SCALAIRE exigé — reçu ${showKind(iA.kind)}`);
        }
        if (iA.poison !== true) { // A14-R7 : miroir READ v[i] (point/dim gatent, meas warne)
          const om = this.ordinalArgGate(args[0], iA.kind, `l'indice de at`);
          if (om !== null) return bad('ErrArg', om);
        }
        return synth(ck.el, poisoned() || iA.poison === true ? { poison: true } : {}); // buf[(hd+i) mod N], i∉[0,ln) ⇒ na
      }
      // ── S4.2 : point-ops bi-bout — push* DONNEUSES (§5.2, miroir insertChild : légales
      //    sur ⊥-forme, x concrétise l'élément par le join) ; pop* = RETRAIT rendant le
      //    Deque raccourci (vide ⇒ inchangé silencieux — la valeur se lit par peek*, §3.2)
      case 'pushFront': case 'pushBack': {
        const a = arity(1, '(x)'); if (a !== null) return a;
        const xA = this.synthArgFw(fname, args[0].value, args[0], env);
        { const g = this.freezePendingErr(xA, e); if (g !== null) return g; } // R94-Z2 : push ne fige pas un pending taggé
        const j = xA.poison === true || xA.kind.k === 'bot' ? ck.el : join(ck.el, xA.kind);
        if (j.k === 'top' && ck.el.k !== 'top') {
          return bad('ErrDim', `valeur de ${fname} : ${showKind(xA.kind)} inconciliable avec ${showKind(ck.el)}`);
        }
        // R117-Z2 : frère R113b — l'el empilé s'effacerait en quantity nu à actif commun concret.
        const erP = this.erasedTaggedLeafOf(ck.el, xA.kind, j);
        if (erP !== null) {
          return bad('ErrDim', `valeur de ${fname} : l'effacement de dimension (point⊔delta / D⊔D′) avec ${showKind(ck.el)} perdrait l'actif commun — uniformiser la dimension (tout point OU tout delta)`);
        }
        return synth({ k: 'deque', el: j, n: ck.n }, poisoned() || xA.poison === true ? { poison: true } : {});
      }
      case 'popFront': case 'popBack': {
        const a = arity(0, '()'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        return synth({ k: 'deque', el: ck.el, n: ck.n }, poisoned() ? { poison: true } : {});
      }
      // ── S4.4 : balayages — fold (pli linéaire front→back, élément plié = κ, na-skip
      //    par VALEUR D-6), map (structure-PRÉSERVANTE in-place D-5 : hd/ln verbatim,
      //    vivant-na légal — R composite LIBRE, miroir tree.map), where (RETIRE les
      //    non-matchants + RE-COMPACTE hd'=0 — régime par-FACE §4, pred na = FAUX). ──
      case 'fold': {
        const a = arity(2, '(seed, (acc, x) -> acc)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        const g = exposeGate(); if (g !== null) return g; // le bind expose κ
        const seedA = this.synthArgFw(fname, args[0].value, args[0], env);
        { const g = this.freezePendingErr(seedA, e); if (g !== null) return g; } // R94-Z2 : deque.fold seed ne fige pas un pending taggé
        // R8 F-3 : le Synth RÉEL de seed/acc circule (miroir Map/Set/tree.fold, loi FN-R7-F5
        // étendue au 4e site) — reconstruit du KIND seul, un seed FN perdait .fn (I1 rompu) :
        // sel sans valeur → TypeError à l'apply, et l'auto-contradiction « lié à une DONNÉE
        // (fn) » à l'appel ; désormais la VRAIE faute parle (seed fn ⊔ pas donnée).
        const redDQ = { arity: 1 as 1 | 2, fv: undefined as FnVal | undefined }; // rc3 F-1 : capture au PRÉ-typage (le callback du fixpoint ne re-tourne qu'à l'élargissement)
        const body = this.lambdaArgFw(fname, args[1], { arity: 2, binds: [{ arg: 0 }, { arg: 1 }] }, [seedA, synth(ck.el)], env, redDQ);
        { const g = this.freezePendingErr(body, e); if (g !== null) return g; } // R94-Z2 : deque.fold pas ne fige pas un pending taggé
        if (body.poison !== true) { const sg = this.aggSeedError(redDQ.fv, seedA, fname, args[1] ?? e); if (sg !== null) return sg; } // rc3 F-1 ; c-4 F-5 : pas de cascade
        // R114-Z2 : le join seed⊔pas était un `join` KIND brut — le point⊔delta same-actif
        // s'effaçait en quantity NU (actif droppé, ± aval fuyait) ; délégation à joinBranches
        // (miroir Map/Set.fold), le Synth rendu PORTE le carry affine R113.
        const { jb } = this.foldAccFixpoint(seedA, body, (acc) => this.lambdaArgFw(fname, args[1], { arity: 2, binds: [{ arg: 0 }, { arg: 1 }] }, [acc, synth(ck.el)], env, redDQ), e, 'le seed et le pas du fold');
        if (jb.poison === true) return poisoned() ? { ...jb, poison: true } : jb;
        if (structuredEl(jb.kind)) {
          return bad('ErrArg', `fold à accumulateur COMPOSITE (${showKind(jb.kind)}) — hors tranche S4 : accumuler un scalaire`);
        }
        return poisoned() ? { ...jb, poison: true } : jb;
      }
      case 'map': {
        const a = arity(1, '((x) -> r)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        const g = exposeGate(); if (g !== null) return g;
        const body = this.lambdaArgFw(fname, args[0], { arity: 1, binds: [{ arg: 0 }] }, [synth(ck.el)], env);
        { const g = this.freezePendingErr(body, e); if (g !== null) return g; } // R94-Z2 : deque.map ne fige pas un pending taggé
        if (body.poison === true) return synth({ k: 'deque', el: TOP, n: ck.n }, { poison: true });
        return synth({ k: 'deque', el: body.kind, n: ck.n }, poisoned() ? { poison: true } : {});
      }
      case 'where': {
        const a = arity(1, '((x) -> pred)'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        const g = exposeGate(); if (g !== null) return g;
        const body = this.lambdaArgFw(fname, args[0], { arity: 1, binds: [{ arg: 0 }] }, [synth(ck.el)], env);
        // c16-F-5 : le miroir du belt de lowering (un pred bundle restait infer-clean/
        // dag-UNSUP — site de consommation du CATALOGUE, pred.above y vaut) ; textes
        // verbatim dag, chaque bras SA cause.
        if (body.poison !== true && isBundleKind(body.kind)) return bad('ErrArg', 'prédicat de where deque : SCALAIRE exigé (un bundle record/vec/variant se projette d\'abord)');
        if (body.poison !== true && isDecKind(body.kind)) return bad('ErrArg', 'prédicat de where deque : SCALAIRE exigé (décimal — convertir avec toFloat, A11)');
        // b31-F-2 ≡ c17-F-3 : le 3e BRAS (string) — même raison que vec.where (P4) : le
        // dag meurt « string dans le dataflow » sans remède, le refus nommé vit ici
        if (body.poison !== true && body.kind.k === 'string') return bad('ErrArg', 'prédicat de where deque : SCALAIRE exigé — une chaîne n\'a pas de vérité (i18n §5) : comparer via Map/Set');
        return synth({ k: 'deque', el: ck.el, n: ck.n }, poisoned() || body.poison === true ? { poison: true } : {});
      }
      case 'toVec': {
        // S5.1 : le pivot §4 — dé-rotation publique, vec canonique (préfixe dense + queue na)
        const a = arity(0, '()'); if (a !== null) return a;
        const nf = needForm(); if (nf !== null) return nf;
        const g = exposeGate(); if (g !== null) return g;
        return synth(vec(ck.el, ck.n), poisoned() ? { poison: true } : {});
      }
      default:
        return bad('ErrArg', `« ${fname} » n'est pas une méthode Deque — l'API §3.2 : pushFront/pushBack/popFront/popBack/peekFront/peekBack/at + count/isEmpty/isFull/cap + fold/map/where/toVec`);
    }
  }

  private containerCall(fname: string, recv: Synth, args: Arg[], e: { from: number; to: number }, env: Env): Synth {
    const labErr = this.rejectLabeledArgs(fname, args);
    if (labErr !== null) return labErr; // D16 : la route container gagne sur un def homonyme (D7) — liaison positionnelle
    if (recv.poison === true) return { ...recv }; // #8 PURGE-2 anti-cascade MAP/SET : miroir treeCall (1 faute = 1 message)
    { const g = this.liveGate(fname, recv, e); if (g !== null) return g; } // #8 PURGE F1 : ceinture récepteur (live(map/set) direct)
    const ck = recv.kind as Extract<Kind, { k: 'map' } | { k: 'set' }>;
    const isMap = ck.k === 'map';
    const fam = isMap ? 'Map' : 'Set';
    const bad = (code: 'ErrArg' | 'ErrRepr' | 'ErrDim', msg: string): Synth => this.err(code, e, msg);
    const arity = (want: number, form: string): Synth | null =>
      (args.length === want ? null : bad('ErrArg', `« ${fname} » attend ${form} — reçu ${args.length} argument(s)`));
    // ⊥-crispe : exige la forme ⟺ l'op appellera cellsOf sur ces composants
    const needForm = (...comps: Kind[]): Synth | null => (comps.some((c) => c.k === 'bot')
      ? bad('ErrArg', `« ${fname} » sur un ${fam} au kind encore ⊥ — donnez-lui une première écriture (${isMap ? 'insert' : 'add'}), le join du treillis concrétise la forme (§5)`)
      : null);
    // join d'un argument dans une composante : ⊤ ⇒ ErrRepr/ErrDim nommé ; effacement en
    // quantity ⇒ WarnBranchDim (miroir joinBranches) ; null = déjà diagnostiqué
    const joinInto = (what: string, comp: Kind, v: Synth): Kind | null => {
      if (v.poison || v.kind.k === 'bot') return comp;
      // A14 §4 + R77-Z2 : jamais un pending figé dans une composante de container — la
      // COUTURE UNIQUE du dispatch (clés/valeurs/défauts/lambda-rets d'insert/add/remove/
      // get/getOr/update passent tous ici) ; les deux canaux (mesure, prix taggé) gatés
      const pendJ = this.measPendingOf(v);
      if (pendJ) return this.errMeasPending(e, pendJ.lam), null;
      const ppJ = this.pxPendingOf(v);
      if (ppJ) return this.errPxPending(e, ppJ), null;
      const j = join(comp, v.kind);
      if (j.k === 'top' && comp.k !== 'top') {
        return bad(this.isReprMismatch(comp, v.kind, { signal: true, dir: true }) ? 'ErrRepr' : 'ErrDim',
          `${what} de « ${fname} » : ${showKind(v.kind)} est inconciliable avec ${showKind(comp)}`), null;
      }
      if (j.k === 'quantity' && comp.k !== 'quantity' && comp.k !== 'bot' && v.kind.k !== 'quantity' && !kindEq(comp, v.kind)) {
        this.warn('WarnBranchDim', e, `${what} de « ${fname} » : dimensions différentes (${showKind(comp)} vs ${showKind(v.kind)}) — la composante s'efface en quantity`);
      }
      // R117-Z2 : le frère de CONSTRUCTION D'ÉLÉMENT du garde R113b (List) — l'effacement
      // point⊔delta / D⊔D′ d'une composante à base COMMUNE concrète dissout le tag (une
      // composante est un Kind : elle ne peut pas porter le carry — R113b/R116) et le warn
      // ci-dessus ne gate rien. Frank-reject par le primitif partagé ; ⊤base = widen intact.
      const erJ = this.erasedTaggedLeafOf(comp, v.kind, j);
      if (erJ !== null) {
        return bad('ErrDim', `${what} de « ${fname} » : l'effacement de dimension (point⊔delta / D⊔D′) y perdrait l'actif commun — uniformiser la dimension (tout point OU tout delta), ou retirer les tags`), null;
      }
      return j;
    };
    const keyGate = (v: Synth): Synth | null => {
      if (v.poison || v.kind.k === 'bot' || v.kind.k === 'top') return null;
      const rej = keyReject(v.kind, showKind);
      return rej === null ? null : bad('ErrArg', `clé de « ${fname} » inadmissible — ${rej.what} (${rej.motif === 'no-eq' ? "pas d'égalité décidable" : rej.motif === 'no-order' ? "pas d'ordre canonique SSOT" : 'représentation cachée'})`);
    };
    const poisoned = (...vs: Synth[]): boolean => recv.poison === true || vs.some((v) => v.poison === true);
    // (revue S2 R6 F1, généralise R5) : un kind STRUCTURÉ (variant/record/vec/container)
    // exposé HORS du container — en ret de lecture ou en bind de lambda — sortirait ses
    // cellules NUES (le dag structurel R23 ne ressuscite pas la forme sans template) ⇒
    // tranche ENSEIGNÉE ici, uniforme, y compris les composites MONO-cellule qui passaient
    // les gates kc≠1 du dag. Seule la résurrection par TEMPLATE (getOr) reste légale.
    const structured = (k: Kind): boolean => k.k === 'variant' || k.k === 'record' || k.k === 'vec' || k.k === 'map' || k.k === 'set' || k.k === 'tree' || k.k === 'deque'; // S3-R3/S4.0 : Tree ET Deque SONT des containers (invariant structGate R6 uniforme, miroir structuredEl — leçon R3 appliquée PROACTIVEMENT)
    const structGate = (which: 'clé' | 'valeur', k: Kind): Synth | null => (structured(k)
      ? bad('ErrArg', `${fname} exposerait une ${which} STRUCTURÉE (${showKind(k)}) hors du container — hors tranche S2 : ${which === 'clé' ? 'sonder par has(k)/get(k), ou porter un discriminant num' : 'lire par getOr(k, défaut) — le défaut porte la FORME'}`)
      : null);
    switch (fname) {
      case 'insert': {
        if (!isMap) return bad('ErrArg', 'insert(k, v) est une méthode Map — un Set s\'écrit add(k)');
        const a = arity(2, '(clé, valeur)'); if (a !== null) return a;
        const kA = this.synthArgFw(fname, args[0].value, args[0], env), vA = this.synthArgFw(fname, args[1].value, args[1], env);
        const kg = keyGate(kA); if (kg !== null) return kg;
        const K = joinInto('la clé', ck.key, kA); if (K === null) return synth(TOP, { poison: true });
        const V = joinInto('la valeur', ck.val, vA); if (V === null) return synth(TOP, { poison: true });
        return synth({ k: 'map', key: K, val: V, n: ck.n }, poisoned(kA, vA) ? { poison: true } : {});
      }
      case 'add': {
        if (isMap) return bad('ErrArg', 'add(k) est une méthode Set — un Map s\'écrit insert(k, v)');
        const a = arity(1, '(clé)'); if (a !== null) return a;
        const kA = this.synthArgFw(fname, args[0].value, args[0], env);
        const kg = keyGate(kA); if (kg !== null) return kg;
        const K = joinInto('la clé', ck.key, kA); if (K === null) return synth(TOP, { poison: true });
        return synth({ k: 'set', key: K, n: ck.n }, poisoned(kA) ? { poison: true } : {});
      }
      case 'remove': {
        const a = arity(1, '(clé)'); if (a !== null) return a;
        const nf = isMap ? needForm(ck.key, ck.val) : needForm(ck.key); if (nf !== null) return nf;
        const kA = this.synthArgFw(fname, args[0].value, args[0], env);
        // R110-Z2 : remove DÉCIDE l'appartenance par ÉGALITÉ (∃ clé == query ⇒ la SUPPRIMER, dag :3035) et
        // MUTE le container — jumeau EXACT de diff({query}) qui gate (cmpEq, R96). `joinInto` (write-path)
        // ÉLARGIT l'actif (⊤base) sans gater : m[BTC].remove(ETH) supprimait EN SILENCE une clé BTC à f64
        // égal à ETH (le `BTC == ETH` insensé que le langage interdit partout ailleurs). Distinct de get/has
        // (LECTURE : container intact, garde le tag valeur R96) ET de add/insert (§5.2 GIVERS : le résultat
        // inclut légitimement la clé, ⊤base honnête, R100). Gate isAssetMismatch (miroir cmpEq/diff + write-
        // path floorKey R106) — R111 : le gate FOLD la relation ENTIÈRE `cmpEq` (dim + sorte + actif),
        // pas juste isAssetMismatch (asset⊊cmpEq, le trou R98 re-propagé). [Finding 2, ruling owner
        // « combiner gate, sélectionner non »] via cmpEqSelectGates : le durcissement ⊤-widen est LEVÉ ici
        // (un set/map HÉTÉROGÈNE ratifié R100 se VIDE comme il se LIT — jumeau exact de has/get) ; restent
        // gatés CONCRET-concret m[BTC].remove(ETH) (R110), absent≠taggé (R14), dim/sorte/repr/meas.
        // Guard ck.key='bot' : remove sur container VIDE = no-op vacuous, pas de gate.
        if (!kA.poison && kA.kind.k !== 'bot' && ck.key.k !== 'bot' && cmpEqSelectGates(ck.key, kA.kind)) {
          return bad('ErrDim', this.isAssetMismatch(ck.key, kA.kind)
            ? `remove : clé-requête ${showKind(kA.kind)} vs clé ${showKind(ck.key)} — dimension égale mais ACTIFS/DEVISES distincts : supprimer DÉCIDE l'appartenance par égalité ([CmpEq], comme diff/intersect) ; convertir la devise via × fx si seules les DEVISES diffèrent`
            : `remove : clé-requête ${showKind(kA.kind)} vs clé ${showKind(ck.key)} sans égalité décidable ([CmpEq]) — supprimer compare la clé entière (dimension/sorte incompatibles)`);
        }
        const K = joinInto('la clé', ck.key, kA); if (K === null) return synth(TOP, { poison: true });
        return synth(isMap ? { k: 'map', key: K, val: (ck as Extract<Kind, { k: 'map' }>).val, n: ck.n } : { k: 'set', key: K, n: ck.n }, poisoned(kA) ? { poison: true } : {});
      }
      case 'get': {
        if (!isMap) return bad('ErrArg', 'get(k) est une méthode Map — un Set se sonde avec has(k)');
        { const g = structGate('valeur', (ck as Extract<Kind, { k: 'map' }>).val); if (g !== null) return g; }
        const a = arity(1, '(clé)'); if (a !== null) return a;
        const nf = needForm(ck.key, (ck as Extract<Kind, { k: 'map' }>).val); if (nf !== null) return nf;
        const kA = this.synthArgFw(fname, args[0].value, args[0], env);
        // A14-R14 : get DÉCIDE l'appartenance par ÉGALITÉ ([CmpEq]) — l'axe MEAS gate comme
        // le scalaire == (measCmpGateOk : identité map+bit, lit adopte, one-sided gate) ;
        // la clé 3 km MATCHAIT l'entrée 3 m au runtime (lookup sur la valeur BRUTE = la
        // collision que §2 interdit : « safety never rests on the ⊔-widening path »).
        // L'axe ASSET reste benign-read (R96 SOUVERAIN — lecture, container intact).
        if (!kA.poison && kA.kind.k !== 'bot' && ck.key.k !== 'bot' && !measKeyGateOkDeep(ck.key, kA.kind)) {
          return bad('ErrDim', this.measKeyGateMsg('get', ck.key, kA.kind));
        }
        if (joinInto('la clé', ck.key, kA) === null) return synth(TOP, { poison: true });
        return synth((ck as Extract<Kind, { k: 'map' }>).val, { maybeNa: true, ...(poisoned(kA) ? { poison: true } : {}) });
      }
      case 'getOr': {
        if (!isMap) return bad('ErrArg', 'getOr(k, défaut) est une méthode Map');
        const a = arity(2, '(clé, défaut)'); if (a !== null) return a;
        const mv = ck as Extract<Kind, { k: 'map' }>;
        const nf = needForm(ck.key, mv.val); if (nf !== null) return nf;
        const kA = this.synthArgFw(fname, args[0].value, args[0], env), dA = this.synthArgFw(fname, args[1].value, args[1], env);
        if (!kA.poison && kA.kind.k !== 'bot' && ck.key.k !== 'bot' && !measKeyGateOkDeep(ck.key, kA.kind)) { // A14-R14 (miroir get)
          return bad('ErrDim', this.measKeyGateMsg('getOr', ck.key, kA.kind));
        }
        if (joinInto('la clé', ck.key, kA) === null) return synth(TOP, { poison: true });
        const R = joinInto('le défaut', mv.val, dA); if (R === null) return synth(TOP, { poison: true });
        return synth(R, { ...(dA.maybeNa ? { maybeNa: true } : {}), ...(poisoned(kA, dA) ? { poison: true } : {}) });
      }
      case 'update': {
        if (!isMap) return bad('ErrArg', 'update(k, f) est une méthode Map');
        const a = arity(2, '(clé, (v) -> v\')'); if (a !== null) return a;
        const mv = ck as Extract<Kind, { k: 'map' }>;
        // update est une op DONNEUSE (§5.2 : insert/add/push*/insertChild/UPDATE) — jamais
        // de ⊥-crispe : sur la ⊥-forme, K se concrétise par la clé et V par f(na) (le corps
        // typé sur ⊥ rejoint par join) — l'idiome COMPTEUR de la spec (fold + update) en vit.
        const kA = this.synthArgFw(fname, args[0].value, args[0], env);
        const kg = keyGate(kA); if (kg !== null) return kg;
        // R110-Z2 : update CIBLE une entrée existante par ÉGALITÉ de clé pour MUTER sa valeur (clé == query
        // ⇒ f(v), dag :3052) — son primaire est MODIFIER (l'idiome COMPTEUR §5.2), homogène par nature. Un
        // actif ≠ est une décision d'appartenance insensée : m[BTC].update(ETH, f) mutait EN SILENCE l'entry
        // BTC sur collision f64 (même classe que remove). Gate isAssetMismatch (miroir cmpEq/remove). NB :
        // insert/add (§5.2 givers, primaire = AJOUTER une clé — build hétérogène ratifié R100) restent widen.
        // R111 : gate la relation ENTIÈRE `cmpEq` (dim + sorte + actif), pas juste isAssetMismatch (asset⊊cmpEq,
        // trou R98). [Finding 2, ruling « combiner gate, sélectionner non »] via cmpEqSelectGates : le ⊤-widen
        // est LEVÉ (map HÉTÉROGÈNE ratifié R100 — jumeau de get) ; restent gatés CONCRET-concret (R110),
        // absent≠taggé (R14), dim/sorte/repr/meas. Guard ck.key='bot' : le 1er update sur Map.empty (démarrage
        // du compteur) concrétise la clé.
        if (!kA.poison && kA.kind.k !== 'bot' && ck.key.k !== 'bot' && cmpEqSelectGates(ck.key, kA.kind)) {
          return bad('ErrDim', this.isAssetMismatch(ck.key, kA.kind)
            ? `update : clé-requête ${showKind(kA.kind)} vs clé ${showKind(ck.key)} — dimension égale mais ACTIFS/DEVISES distincts : update cible une entrée par égalité ([CmpEq], comme remove/diff) ; convertir la devise via × fx si seules les DEVISES diffèrent`
            : `update : clé-requête ${showKind(kA.kind)} vs clé ${showKind(ck.key)} sans égalité décidable ([CmpEq]) — update cible une entrée par clé entière (dimension/sorte incompatibles)`);
        }
        const K = joinInto('la clé', ck.key, kA); if (K === null) return synth(TOP, { poison: true });
        { const g = structGate('valeur', mv.val); if (g !== null) return g; }
        // f : (v: V|na) -> V' — l'entry-API (§3.3) : f(na) s'évalue sur clé absente ; un
        // résultat na RETIRE la clé (la sonde [WarnNaUpdate] vit au lowering)
        const body = this.lambdaArgFw(fname, args[1], { arity: 1, binds: [{ arg: 0 }] }, [synth(mv.val)], env);
        { const g = structGate('valeur', body.kind); if (g !== null) return g; } // résultat structuré : la tranche dag update est vc=1 — enseigné ICI (couture fermée)
        const V = joinInto('le résultat de la lambda', mv.val, body); if (V === null) return synth(TOP, { poison: true });
        return synth({ k: 'map', key: K, val: V, n: ck.n }, poisoned(kA, body) ? { poison: true } : {});
      }
      case 'has': {
        const a = arity(1, '(clé)'); if (a !== null) return a;
        const nf = needForm(ck.key); if (nf !== null) return nf;
        const kA = this.synthArgFw(fname, args[0].value, args[0], env);
        if (!kA.poison && kA.kind.k !== 'bot' && ck.key.k !== 'bot' && !measKeyGateOkDeep(ck.key, kA.kind)) { // A14-R14 (miroir get — sert Map ET Set)
          return bad('ErrDim', this.measKeyGateMsg('has', ck.key, kA.kind));
        }
        if (joinInto('la clé', ck.key, kA) === null) return synth(TOP, { poison: true });
        return synth(SIGNAL, poisoned(kA) ? { poison: true } : {});
      }
      case 'count': case 'isEmpty': case 'isFull': {
        const a = arity(0, `() — l'occupation d'un ${fam} se lit sans argument`); if (a !== null) return a;
        const nf = needForm(ck.key); if (nf !== null) return nf; // le probe d'occupation lit le stride |K|
        return synth(fname === 'count' ? NUM : SIGNAL, poisoned() ? { poison: true } : {});
      }
      case 'cap': {
        const a = arity(0, '()'); if (a !== null) return a;
        return synth(LIT, { cv: ck.n, ...(poisoned() ? { poison: true } : {}) }); // const du KIND — jamais needForm (⊥ légal)
      }
      // ── S2.3 NavigableMap (§3.3) : bouts O(slot0), voisins, plages bornées ──
      case 'minKey': case 'maxKey': {
        // (revue S2 R5) : une clé VARIANT-nullaire s'écrit/se sonde nativement (insert/add/
        // has/get — le tag est la cellule), mais une lecture qui REND la clé sortirait un
        // tag NU sans sa forme (le dag est structurel, R23 : il ne peut pas la ressusciter)
        // ⇒ tranche S2 ENSEIGNÉE ici, jamais un unsup défensif de lowering.
        { const g = structGate('clé', ck.key); if (g !== null) return g; }
        const a = arity(0, '()'); if (a !== null) return a;
        const nf = needForm(ck.key); if (nf !== null) return nf;
        return synth(ck.key, { maybeNa: true, ...(poisoned() ? { poison: true } : {}) }); // → K|na
      }
      case 'floorKey': case 'ceilKey': {
        { const g = structGate('clé', ck.key); if (g !== null) return g; }
        const a = arity(1, '(clé)'); if (a !== null) return a;
        const nf = needForm(ck.key); if (nf !== null) return nf;
        const kA = this.synthArgFw(fname, args[0].value, args[0], env);
        // R106-Z2 : floorKey/ceilKey COMPARENT la clé-requête aux clés ORDONNÉES du container
        // ([CmpOrd] au lowering, dag :2900) — l'actif/devise doit être IDENTIQUE, comme > / min /
        // floorJoin. `joinInto` est le write-path (insert/get, R96) : il ÉLARGIT l'actif (join →
        // price[⊤base], jamais top) — correct pour l'ÉGALITÉ (get/has vacuous, R96) mais la requête
        // d'ORDRE fuyait le cross-devise (m[BTC].floorKey(ETH) rendait la plus grande clé BTC ≤ une
        // magnitude ETH, lowerée en dag). R111 : gate la relation d'ORDRE ENTIÈRE `cmpOrd` (dim + sorte +
        // affine + actif), pas juste isAssetMismatch (asset⊊cmpOrd, le trou R98 : floorKey(volume)/ceilKey(rsi)
        // fuyaient dim/sorte que `>` gate) — parité EXACTE avec > / floorJoin. Guard bot : container/requête ⊥.
        if (!kA.poison && kA.kind.k !== 'bot' && ck.key.k !== 'bot' && cmpOrd(ck.key, kA.kind).k === 'top') {
          return bad('ErrDim', this.isAssetMismatch(ck.key, kA.kind)
            ? `${fname} : requête d'ORDRE entre ${showKind(kA.kind)} et une clé ${showKind(ck.key)} — dimension égale mais ACTIFS/DEVISES distincts (le gate [CmpOrd], comme > / floorJoin) ; comparer via un ratio ou convertir la devise via × fx (si seules les DEVISES diffèrent)`
            : `${fname} : requête d'ORDRE entre ${showKind(kA.kind)} et une clé ${showKind(ck.key)} sans ordre décidable ([CmpOrd], comme > / floorJoin) — dimension/sorte incompatibles`);
        }
        if (joinInto('la clé', ck.key, kA) === null) return synth(TOP, { poison: true });
        return synth(ck.key, { maybeNa: true, ...(poisoned(kA) ? { poison: true } : {}) });
      }
      case 'range': case 'rangeDesc': {
        if (!isMap) return bad('ErrArg', `${fname}(lo, hi, k) est une méthode Map`);
        { const g = structGate('clé', ck.key); if (g !== null) return g; }
        { const g = structGate('valeur', (ck as Extract<Kind, { k: 'map' }>).val); if (g !== null) return g; }
        const a = arity(3, '(lo, hi, k:lit)'); if (a !== null) return a;
        const mv = ck as Extract<Kind, { k: 'map' }>;
        const nf = needForm(ck.key, mv.val); if (nf !== null) return nf;
        const lo = this.synthArgFw(fname, args[0].value, args[0], env), hi = this.synthArgFw(fname, args[1].value, args[1], env);
        // R106-Z2 : range/rangeDesc bornent par ORDRE (¬(key<lo) ∧ ¬(hi<key), dag :2935) — lo/hi doivent
        // être order-comparables à la clé. R111 : gate la relation d'ORDRE ENTIÈRE `cmpOrd` (dim + sorte +
        // affine + actif), pas juste isAssetMismatch (asset⊊cmpOrd, trou R98) — parité EXACTE avec > / floorJoin.
        for (const bnd of [lo, hi]) {
          if (!bnd.poison && bnd.kind.k !== 'bot' && ck.key.k !== 'bot' && cmpOrd(ck.key, bnd.kind).k === 'top') {
            return bad('ErrDim', this.isAssetMismatch(ck.key, bnd.kind)
              ? `${fname} : borne d'ORDRE ${showKind(bnd.kind)} vs clé ${showKind(ck.key)} — dimension égale mais ACTIFS/DEVISES distincts (le gate [CmpOrd], comme > / floorJoin) ; convertir la devise via × fx si seules les DEVISES diffèrent`
              : `${fname} : borne d'ORDRE ${showKind(bnd.kind)} vs clé ${showKind(ck.key)} sans ordre décidable ([CmpOrd], comme > / floorJoin) — dimension/sorte incompatibles`);
          }
        }
        if (joinInto('lo', ck.key, lo) === null || joinInto('hi', ck.key, hi) === null) return synth(TOP, { poison: true });
        const kS = this.synthArgFw(fname, args[2].value, args[2], env);
        const kv = kS.cvMax ?? kS.cv;
        if (kS.kind.k !== 'lit' || kv === undefined || !Number.isInteger(kv) || kv < 1 || kv > this.nMax) {
          return bad('ErrArg', `k de ${fname} : cap de résultat CONST exigé — entier 0 < k ≤ ${this.nMax} (la troncature aux k premières est VOULUE, §3.3)`);
        }
        this.trackLen(kv);
        return synth(vec(record([{ name: 'key', kind: ck.key }, { name: 'val', kind: mv.val }]), kv), poisoned(lo, hi, kS) ? { poison: true } : {});
      }
      // ── ponts 0-nœud (re-bundles) + fold (élément plié = record{key, val}, ordre M1) ──
      case 'keys': case 'values': case 'entries': case 'toVec': {
        // S5.1 : toVec = le pivot §4 — Set : ≡ keys ; Map : ≡ entries (mêmes gates)
        if (fname === 'keys' || fname === 'entries' || fname === 'toVec') { const g = structGate('clé', ck.key); if (g !== null) return g; }
        if (fname === 'values' || fname === 'entries' || (fname === 'toVec' && isMap)) { const g = isMap ? structGate('valeur', (ck as Extract<Kind, { k: 'map' }>).val) : null; if (g !== null) return g; }
        if (fname !== 'keys' && fname !== 'toVec' && !isMap) return bad('ErrArg', `${fname}() est une méthode Map — un Set se projette par keys()/toVec`);
        const a = arity(0, '()'); if (a !== null) return a;
        const nf = isMap ? needForm(ck.key, (ck as Extract<Kind, { k: 'map' }>).val) : needForm(ck.key);
        if (nf !== null) return nf;
        const el = fname === 'keys' || (fname === 'toVec' && !isMap) ? ck.key
          : fname === 'values' ? (ck as Extract<Kind, { k: 'map' }>).val
            : record([{ name: 'key', kind: ck.key }, { name: 'val', kind: (ck as Extract<Kind, { k: 'map' }>).val }]);
        return synth(vec(el, ck.n), poisoned() ? { poison: true } : {});
      }
      case 'fold': {
        { const g = structGate('clé', ck.key); if (g !== null) return g; }
        if (isMap) { const g = structGate('valeur', (ck as Extract<Kind, { k: 'map' }>).val); if (g !== null) return g; }
        const a = arity(2, '(seed, (acc, e) -> acc)'); if (a !== null) return a;
        const nf = isMap ? needForm(ck.key, (ck as Extract<Kind, { k: 'map' }>).val) : needForm(ck.key);
        if (nf !== null) return nf;
        const seed = this.synthArgFw(fname, args[0].value, args[0], env);
        const el = isMap
          ? record([{ name: 'key', kind: ck.key }, { name: 'val', kind: (ck as Extract<Kind, { k: 'map' }>).val }])
          : ck.key; // élément plié : record{key,val} pour Map, K pour Set (§4)
        const redMS = { arity: 1 as 1 | 2, fv: undefined as FnVal | undefined }; // rc3 F-1
        const { jb: jbMS } = this.foldAccFixpoint(seed, null, (acc) => this.lambdaArgFw(fname, args[1], { arity: 2, binds: [{ arg: 0 }, { arg: 1 }] }, [acc, synth(el)], env, redMS), e, `le seed et le pas du fold ${fam}`);
        if (jbMS.poison !== true) { const sg = this.aggSeedError(redMS.fv, seed, fname, args[1] ?? e); if (sg !== null) return sg; } // rc3 F-1 ; c-4 F-5 : pas de cascade
        return jbMS;
      }
      // ── S2.4 : balayages (where RETIRE, map = valeurs + purge) + algèbre Set ──
      case 'where': {
        { const g = structGate('clé', ck.key); if (g !== null) return g; }
        if (isMap) { const g = structGate('valeur', (ck as Extract<Kind, { k: 'map' }>).val); if (g !== null) return g; } // l'élément lié = record{key, val}
        const a = arity(1, '((e) -> signal)'); if (a !== null) return a;
        const nf = isMap ? needForm(ck.key, (ck as Extract<Kind, { k: 'map' }>).val) : needForm(ck.key);
        if (nf !== null) return nf;
        const el = isMap
          ? record([{ name: 'key', kind: ck.key }, { name: 'val', kind: (ck as Extract<Kind, { k: 'map' }>).val }])
          : ck.key;
        const body = this.lambdaArgFw(fname, args[0], { arity: 1, binds: [{ arg: 0 }] }, [synth(el)], env);
        // c16-F-5 : miroir du belt de lowering (Map/Set.where — même classe que deque)
        if (body.poison !== true && isBundleKind(body.kind)) return bad('ErrArg', 'prédicat de where : SCALAIRE exigé (un bundle record/vec/variant se projette d\'abord)');
        if (body.poison !== true && isDecKind(body.kind)) return bad('ErrArg', 'prédicat de where : SCALAIRE exigé (décimal — convertir avec toFloat, A11)');
        // b31-F-2 ≡ c17-F-3 : le 3e bras (string) — miroir de vec.where (P4)
        if (body.poison !== true && body.kind.k === 'string') return bad('ErrArg', 'prédicat de where : SCALAIRE exigé — une chaîne n\'a pas de vérité (i18n §5) : comparer via Map/Set');
        return synth(ck, poisoned(body) ? { poison: true } : {}); // RETIRE : cap inchangé, occupation runtime (§4 par-face)
      }
      case 'map': {
        const a = arity(1, '((v) -> v\')'); if (a !== null) return a;
        if (isMap) {
          const mv = ck as Extract<Kind, { k: 'map' }>;
          { const g = structGate('valeur', mv.val); if (g !== null) return g; }
          const nf = needForm(ck.key, mv.val); if (nf !== null) return nf;
          // transforme les VALEURS (jamais de re-clé) ; f(v) = na RETIRE la clé (loi purge §3.3)
          const body = this.lambdaArgFw(fname, args[0], { arity: 1, binds: [{ arg: 0 }] }, [synth(mv.val)], env);
          const V = joinInto('le résultat de la lambda', mv.val, body); if (V === null) return synth(TOP, { poison: true });
          return synth({ k: 'map', key: ck.key, val: V, n: ck.n }, poisoned(body) ? { poison: true } : {});
        }
        // Set.map = RE-CLÉE (map + re-dédup-tri — l'image peut rétrécir l'OCCUPATION, cap conservé §3.4)
        { const g = structGate('clé', ck.key); if (g !== null) return g; }
        const nf = needForm(ck.key); if (nf !== null) return nf;
        const body = this.lambdaArgFw(fname, args[0], { arity: 1, binds: [{ arg: 0 }] }, [synth(ck.key)], env);
        const kg = keyGate(body); if (kg !== null) return kg; // l'image doit rester une clé admissible
        const K = joinInto('la clé-image', ck.key, body); if (K === null) return synth(TOP, { poison: true });
        return synth({ k: 'set', key: K, n: ck.n }, poisoned(body) ? { poison: true } : {});
      }
      case 'union': case 'intersect': case 'diff': case 'subset': {
        if (isMap) return bad('ErrArg', `${fname} est l'algèbre Set (§3.4) — un Map se balaye par fold/where`);
        const a = arity(1, '(autre Set)'); if (a !== null) return a;
        const nf = needForm(ck.key); if (nf !== null) return nf;
        const oA = this.synthArgFw(fname, args[0].value, args[0], env);
        if (oA.kind.k !== 'set') {
          return oA.poison ? synth(TOP, { poison: true }) : bad('ErrArg', `${fname} attend un Set — reçu ${showKind(oA.kind)}`);
        }
        if (oA.kind.key.k === 'bot') return bad('ErrArg', `${fname} : l'autre Set est au kind encore ⊥ — donnez-lui une première écriture (add)`);
        // R96-Z2 : intersect/diff/subset décident l'APPARTENANCE par ÉGALITÉ d'élément — ils
        // gatent l'actif comme le jumeau TABLE intersect/except (:4105 cmpEq « jamais un vide
        // silencieux »), == (:2864) et join-key (:4448). `join` ci-dessous ÉLARGIT
        // (price[BTC,USD]⊔price[ETH,USD] = price[⊤,USD], JAMAIS top) et le ⊤ est ⊤-permissif
        // aval ⇒ Set[BTC].intersect(Set[ETH]) rendait un vide INSENSÉ silencieux (mélange
        // cross-actif accepté). union reste `join` (empilement/stack, widening ratifié).
        // [Finding 2, ruling « combiner gate, sélectionner non »] via cmpEqSelectGates : Set[BTC].intersect(Set[ETH])
        // (CONCRET-concret) gate toujours, mais un set HÉTÉROGÈNE ⊤base ratifié (R100) reste opérable —
        // sélectionner/masquer ne COMBINE pas d'actifs (distinct du join-key §3.6c qui fusionne les colonnes).
        // ⚖ RULING OWNER (2026-07-23) — UNION-DÉDUP = GATE sur l'axe MEAS : le dédup d'union
        // est une décision [CmpEq] (le ruling R109 « dédup=gate » des tables) et la preuve
        // MÉTAMORPHIQUE l'exigeait : {m2000,m500}∪{km2} = 3 vs le jumeau toUnit(km2,m) = 2,
        // 0 diagnostic — la maladie R14 sur l'op de merge. Gate meas-SEUL (measCmpGateOk :
        // identité map+bit, lit adopte, one-sided) — l'axe ASSET d'union garde son widen
        // R100 (le carve-out `fname !== 'union'` ci-dessous reste INTACT) ; add/insert
        // restent l'échappatoire de CONSTRUCTION (R109) ; l'union hétérogène VOULUE s'écrit
        // EXPLICITEMENT : convertir (toUnit) ou stripper (meas.value).
        if (fname === 'union' && !measKeyGateOkDeep(ck.key, oA.kind.key)) {
          return bad('ErrDim', `union : ${showKind(ck.key)} ∪ ${showKind(oA.kind.key)} — le DÉDUP d'union compare ([CmpEq]) : tags meas IDENTIQUES exigés — même famille : convertir via toUnit ; sinon : stripper via meas.value (units §2)`);
        }
        if (fname !== 'union' && cmpEqSelectGates(ck.key, oA.kind.key)) {
          return bad('ErrDim', `${fname} : ${showKind(ck.key)} vs ${showKind(oA.kind.key)} sans égalité décidable ([CmpEq] par actif/devise, §3.4) — l'appartenance exige des éléments comparables`);
        }
        // joindre les CLÉS (jamais les containers entiers : N peut différer, c'est légal ici)
        const KK = join(ck.key, oA.kind.key);
        if (KK.k === 'top') return bad('ErrRepr', `${fname} : clés inconciliables (${showKind(ck.key)} vs ${showKind(oA.kind.key)})`);
        // R117-Z2 : frère R113b — union EMPILE (widen ratifié R100 pour le cross-base ⊤) mais
        // l'effacement pt⊔delta / D⊔D′ à base COMMUNE concrète dissoudrait le tag des clés.
        const erK = this.erasedTaggedLeafOf(ck.key, oA.kind.key, KK);
        if (erK !== null) {
          return bad('ErrDim', `${fname} : l'empilement des clés efface la dimension (point⊔delta / D⊔D′) en perdant l'actif commun — uniformiser la dimension (tout point OU tout delta)`);
        }
        if (fname === 'subset') return synth(SIGNAL, poisoned(oA) ? { poison: true } : {});
        const nA = ck.n, nB = oA.kind.n;
        const rn = fname === 'union' ? nA + nB : fname === 'intersect' ? Math.min(nA, nB) : nA; // caps dérivés §3.4
        if (rn > this.nMax) return this.err('ErrTotal', e, `union : cap dérivé ${nA}+${nB} = ${rn} > N_max (${this.nMax}) — réduire les caps sources (§3.4)`);
        this.trackLen(rn);
        return synth({ k: 'set', key: KK, n: rn }, poisoned(oA) ? { poison: true } : {});
      }
      default:
        return bad('ErrArg', `« ${fname} » n'est pas une méthode ${fam} (S2 : insert/add/get/getOr/update/remove/has/count/isEmpty/isFull/cap/minKey/maxKey/floorKey/ceilKey/range/rangeDesc/keys/values/entries/fold/map/where/union/intersect/diff/subset)`);
    }
  }

  private userCall(def: DefStmt, args: Arg[], e: { from: number; to: number }, env: Env, pre0?: Synth): Synth {
    if (this.defStack.includes(def.name)) {
      return this.err('ErrTotalRec', e, `cycle d’appels de def via « ${def.name} » — la récursion passe par scan/loop bornés`);
    }
    // D14 (arité stricte) : AUCUN argument silencieusement avalé — la liaison reste GELÉE
    // (étiquettes d'abord, positionnels par index de param, §4.1.2), seule la NON-
    // consommation devient une erreur. 3 trous de la même famille fermés (miroir au dag,
    // ceinture) : étiquette inconnue, positionnel en surplus, positionnel ORPHELIN
    // (le param visé est déjà servi par une étiquette — l'arg ne nourrissait personne).
    const pnames = def.params.map((p) => p.name);
    const badLabel = args.find((a) => a.label !== null && !pnames.includes(a.label));
    if (badLabel) {
      return this.err('ErrArg', badLabel, `étiquette inconnue « ${badLabel.label} » de ${def.name} (paramètres : ${pnames.join(', ') || 'aucun'})`);
    }
    const dupLabel = args.find((a, i) => a.label !== null && args.some((b, j) => j < i && b.label === a.label));
    if (dupLabel) {
      return this.err('ErrArg', dupLabel, `étiquette « ${dupLabel.label} » répétée dans l'appel de ${def.name} — la liaison ne consomme que la première`);
    }
    const positional = args.filter((a) => !a.label);
    if (positional.length > def.params.length) {
      return this.err('ErrArg', positional[def.params.length], `« ${def.name} » attend ${def.params.length} argument(s) (${pnames.join(', ') || '—'}) — ${positional.length} positionnel(s) reçus`);
    }
    const orphan = positional.findIndex((_, i) => args.some((a) => a.label === pnames[i]));
    if (orphan >= 0) {
      return this.err('ErrArg', positional[orphan], `argument positionnel non consommé — « ${pnames[orphan]} » de ${def.name} est déjà lié par étiquette`);
    }
    const inner = new Env(null);
    def.params.forEach((p, i) => {
      const byLabel = args.find((a) => a.label === p.name);
      const pos = positional[i];
      const arg = byLabel ?? pos;
      if (arg) inner.bind(p.name, arg === args[0] && pre0 !== undefined ? pre0 : this.synthArgFnCapable(arg.value, env)); // pre0 : receveur déjà synthétisé (S1) ; P1-a fns : les args de def sont fn-capables (params-HOF §2.4) ; P1-b : `_`-libre s'y lit lam implicite (D-B1)
      else if (p.default_) inner.bind(p.name, this.synthExpr(p.default_, env));
      else inner.bind(p.name, this.err('ErrArg', e, `argument manquant « ${p.name} » de ${def.name}`));
    });
    return this.invokeDef(def, inner, e);
  }

  /** P1-a fns : le CŒUR d'instanciation d'un def — budget, piles ([ErrTotalRec]/A14), corps.
   * Extrait de userCall (byte-compat : mêmes messages, même ordre budget-après-liaison) pour
   * être partagé avec applyFn(def) — l'apply interne d'une réf-de-def passe par la MÊME
   * discipline close que l'appel nommé. */
  private invokeDef(def: DefStmt, inner: Env, e: { from: number; to: number }): Synth {
    if (--this.expansionBudget <= 0) {
      return this.err('ErrTotal', e, `budget d'expansion de defs épuisé (fan-out exponentiel) — découper le script (§3.2.7)`);
    }
    this.defStack.push(def.name);
    // A14 : le corps est re-synthétisé PAR SITE — la pile de sites (identité du CallExpr)
    // cadre les clés de fold meas (measKeyAt) ; l'abaissement pousse les MÊMES objets.
    this.measPath.push(this.measIdOf(e));
    const out = this.framedBody(def.body, e, inner); // P1-c c.2 (M3/M4) : cadre stdlib/user autour de synthFnCapable (R2 F-4 : la QUEUE d'un def est fn-capable)
    this.measPath.pop();
    this.defStack.pop();
    // P1-d.2 (b43-F-1 ≡ c29-F-4, refus nommé de SORTIE — borne v1 gravée) : un def ne
    // REND pas un record de config — le dag n'a pas de rail pour la face-fn d'un
    // RÉSULTAT d'appel (infer-clean/dag-UNSUP sinon). La config se lie au module (ou
    // en let/bloc) et se passe EN ARGUMENT (les clés composées traversent, D-D1).
    if (out.fnFields !== undefined && !out.poison) {
      return this.err('ErrArg', e, `un def ne rend pas un record de config (v1) — lier la config au module et la passer en argument, ou rendre les champs séparément (fns D-D1)`);
    }
    return out;
  }

  /** P1-c c.2 (M3/M4) : la synthèse d'un CORPS de fonction sous son CADRE de defs.
   * Un corps du PRÉLUDE (span décalé M4 — l'identité qui SURVIT à l'échappement des
   * fermetures : le corps-lambda de `order.by` s'applique hors de toute invocation du
   * def) se synthétise sous la map de ses SIBLINGS (M3, noms PLATS — `asc` dans le corps
   * de `by` ; jamais un def utilisateur : lexicalité de module) avec remap frontière
   * (M4) ; réciproquement, un corps UTILISATEUR (le callback p passé à `order.by`,
   * appliqué DEPUIS un corps stdlib) re-voit les defs du PROGRAMME. Chemin commun
   * (corps utilisateur, aucun cadre actif) : deux compares, zéro travail. */
  private framedBody(body: Expr, e: { from: number; to: number }, inner: Env): Synth {
    if (isStdlibSpan(body.from)) {
      const ent = stdlibEntryOfSpan(body.from);
      const sibs = ent === undefined ? undefined : stdlibNsDefsOf(ent.def);
      if (ent !== undefined && sibs !== undefined) {
        const saved = this.defs;
        const d0 = this.diagnostics.length;
        this.defs = new Map(sibs); // M3 — portée CLOSE : siblings + builtins, rien d'autre
        try {
          return this.synthFnCapable(body, inner);
        } finally {
          this.defs = saved;
          // M4 — remap frontière : tout diagnostic NÉ du corps À SPAN STDLIB est ré-ancré
          // au SITE d'appel et suffixé du nom qualifié ; un diagnostic à span UTILISATEUR
          // (corps de callback re-cadré, arg synthétisé en amont) n'est JAMAIS touché.
          // Cadres imbriqués : le site interne est lui-même à span stdlib — le cadre
          // englobant re-ancre au site réel en cumulant la provenance.
          for (let i = d0; i < this.diagnostics.length; i++) {
            const d = this.diagnostics[i];
            if (isStdlibSpan(d.from)) { d.from = e.from; d.to = e.to; d.message += ` (dans « ${ent.qualified} »)`; }
          }
        }
      }
    }
    if (this.defs === this.defsUser) return this.synthFnCapable(body, inner);
    const saved = this.defs;
    this.defs = this.defsUser;
    try { return this.synthFnCapable(body, inner); } finally { this.defs = saved; }
  }

  // ── P1-a : fonctions PREMIÈRE CLASSE à l'étage statique (DESIGN-flux-first-class-fns) ──

  /** La synthèse FN-CAPABLE — le chemin donnée PLUS la seule forme que synthExpr ne sait pas
   * rendre : la RÉF-DE-DEF NUE (§2.2, la lecture sémantique — le patron des ctors). Toute
   * autre forme-fonction RIDE déjà le Synth : Arrow (case 'Arrow' → FN), if-de-fonctions
   * (case 'If' → sel), appel-rendant-fn (userCall → le corps ride). Employée aux positions
   * fn-capables FERMÉES : RHS de bind/Let, branches d'if, args de def (params-HOF), valeur
   * lue par lambdaArg après peek. Les BUILTINS ne sont PAS des defs : `x = log` garde le
   * refus historique « il manque ses arguments » (protection typo intacte) ; un def nommé
   * comme un mot-clé UNSHADOWABLE ne se réfère pas (l'appel n'atteindrait jamais le def). */
  private synthFnCapable(e0: Expr, env: Env): Synth {
    const x = deparen(e0);
    if (x.kind === 'Ident' && env.lookup(x.name) === null) {
      const d = this.defs.get(x.name);
      if (d !== undefined && !UNSHADOWABLE_CALL_NAMES.has(x.name)) {
        return synth(FN, { fn: { fk: 'def', def: d } });
      }
    }
    return this.synthExpr(e0, env);
  }

  /** P1-b D-B1 : la lecture `_`-implicite aux positions d'ARGUMENT (def-args + applies).
   * Une expression qui mentionne `_` LIBRE se lit lam{params: ['_'], body} sous SNAPSHOT
   * — le miroir EXACT de l'Arrow écrite à la même position (byte-équivalence, lois b.2).
   * JAMAIS au bind (`x = _ + 1` reste ErrUnbound — typo-protection) ; JAMAIS aux
   * positions à spec (D-B2 : lambdaArg route le `_`-libre vers le WRAP legacy AVANT le
   * peek — les clés A14 du T8 ne bougent pas d'un octet).
   * Paiements b-1..b-6 : la LIBERTÉ honore les CINQ lieurs de `_` (Arrow ·
   * spec-lambda · let/bloc interne · motif-record de match · for-de-scène) ET le rail
   * defs gravé R19 F-1 (une position d'argument n'est PAS une position lambda : un
   * `def _` y est un nom ordinaire qui GAGNE — le capturer changeait la valeur en
   * silence, MED-2). */
  /** c8-F1 (protocole du fix) : LE k du scan `_` — UNE construction par étage, partagée
   * par la lecture d'argument ET le confinement du carve-out (l'accord gate⟺scan est
   * par CONSTRUCTION : même scan, mêmes callbacks). */
  private scanK(env: Env): Parameters<typeof mentionsUnderscoreFreeArg>[1] {
    return {
      hoIdx: (n) => HO_LAMBDA_ARG_INDICES.get(n),
      isApplyCallee: (n) => {
        // b-2 MED-2 : UNSHADOWABLE vaut AUSSI pour une LIAISON-fn homonyme — au callee,
        // le builtin gagne quand même (D-A6.2) : ses args restent territoire builtin (skip)
        if (UNSHADOWABLE_CALL_NAMES.has(n)) return false;
        const s = env.lookup(n);
        // c9-F1 : l'échelle du callee — une liaison-FN prend la main ; une liaison de
        // DONNÉES n'a pas rang : le DEF homonyme reste l'apply-callee (d9x(_ + 1) wrapé
        // vers le def, ≡ λ — hier la liaison données faisait descendre en donnée pure).
        if (s !== null && s.kind.k === 'fn') return true;
        return this.defs.has(n);
      },
      isNamespace: (n) => this.nsReceiverLive(n, env), // b-3 HIGH-1 : SHADOW-AWARE (la source unique D16-F1 — types ET env)
      labelAt: (qn, i) => OPT_ARG_NAMES[qn.split('.')[1] ?? '']?.[i], // b-9 F-1 : labels policés positionnels
      stdlibHoIdx: (ns, m) => (this.stdlibReceiver(ns, env) ? stdlibFnParamIdx(ns, m) : undefined), // b-18 F-1 : le prélude a SES positions-fn (dérivées de la source) — les positions DONNÉE composent vers l'extérieur (fn.id(_) + 1 ≡ jumeau def)
      defFnIdx: (n, argc) => this.defFnIdxOf(n, argc, env), // b-20 F-2 rév. c8-F1/c9 : per-position, rails = échelle du callee
      defParamNames: (n) => this.defs.get(n)?.params.map((p) => p.name), // b25-F-1 : la D14 du scan
    };
  }

  /** b-20 F-2 rév. b-21/b-22/c-8 : les positions-fn d'un DEF utilisateur à corps-Arrow —
   * rails complets (UNSHADOWABLE, liaison, CTOR b-21, count-1-arg c8-F3 côté gate) ;
   * dérivation SCOPE-AWARE + ctor-test (c-7/c8-F2). PER-POSITION : le scan skippe les
   * positions-fn et compose les données ; le GATE ajoute le CONFINEMENT (c8-F1 — la
   * borne toutes-appliquées b-21 était trop large : elle tuait scaled9(_ + 1, 10) ≡ λ). */
  private defFnIdxOf(n: string, argCount: number, env: Env): ReadonlySet<number> | undefined {
    // c9-F1 : les rails sont L'ÉCHELLE DU CALLEE (une seule vérité) — seule une liaison-FN
    // prend la main sur le def ; une liaison de DONNÉES n'a pas rang (le def exécute :
    // d9 = 3 + def d9 ⇒ d9(_ + 1, 10) ≡ d9((z) -> z + 1, 10) = 40, `_` ≡ λ re-tenue).
    // b30-F-1 ≡ c16-F-1 : le rail CTOR suit la DÉMOTION du TRIPLE (c15-F-6b a changé QUI
    // reçoit l'appel — le rail doit le dire aussi, sinon λ vit et `_` refuse : 156 paires
    // asymétriques). Miroir de dag.ctorDemotedByTriple ; à l'infer, env porte les 3 sortes
    // de liaison ET le poison d'un bind cassé. PIÈGE (mesuré b-30) : Env.lookup rend NULL,
    // jamais undefined — `!== undefined` démettrait TOUJOURS (FN-PB23 rougit).
    if (UNSHADOWABLE_CALL_NAMES.has(n) || env.lookup(n)?.kind.k === 'fn'
      || (this.ctors.has(n) && !(this.defs.has(n) && env.lookup(n) !== null))) return undefined;
    if (n === 'count' && argCount === 1) return undefined; // c9-F2 : le rail vit ICI (les 4 consommateurs — gate ET scan, les 2 étages)
    const d = this.defs.get(n);
    if (d === undefined || deparen(d.body).kind !== 'Arrow') return undefined;
    const ix = appliedParamIdxOf(d, (c) => this.ctors.has(c));
    return ix.size > 0 ? ix : undefined;
  }

  private synthArgFnCapable(e0: Expr, env: Env): Synth {
    if (env.lookup('_') === null && !this.defs.has('_') && !this.ctors.has('_') && mentionsUnderscoreFreeArg(e0, this.scanK(env) // b-7 MED-1 : le rail CTORS (résolu AVANT les defs — variant V9 { _ | … })
    )) {
      return synth(FN, { fn: { fk: 'lam', params: ['_'], body: e0, env: env.snapshot(), key: {} } });
    }
    return this.synthFnCapable(e0, env);
  }



  /** P1-a fns : l'apply à un SITE D'APPEL (callee-fn) — la liaison d'arguments du SITE.
   * Réf-de-def → userCall VERBATIM (mêmes messages D14). Lambda liable ≡ def local : la MÊME
   * résolution d'étiquettes (D14 : inconnue/répétée/surplus/orpheline — miroir byte-près).
   * If-fonction : liaison POSITIONNELLE seulement (les branches peuvent différer de
   * paramètres — une étiquette n'aurait pas UNE cible) ; refus nommé. */
  private applyFnCallSite(v: FnVal, name: string, e: Extract<Expr, { kind: 'Call' }>, env: Env): Synth {
    if (v.fk === 'def') return this.userCall(v.def, e.args, e, env);
    const args = e.args;
    if (v.fk === 'sel') {
      const lab = args.find((a) => a.label !== null);
      if (lab) return this.err('ErrArg', lab, `étiquette « ${lab.label} » sur un if-fonction (« ${name} ») — la liaison est positionnelle (les branches peuvent différer de paramètres)`);
      const vals = args.map((a) => this.synthArgFnCapable(a.value, env)); // P1-b D-B1 : position d'argument d'apply
      return this.applyFn(v, vals, e, `l'appel de « ${name} »`);
    }
    const pnames = v.params;
    const badLabel = args.find((a) => a.label !== null && !pnames.includes(a.label));
    if (badLabel) {
      return this.err('ErrArg', badLabel, `étiquette inconnue « ${badLabel.label} » de ${name} (paramètres : ${pnames.join(', ') || 'aucun'})`);
    }
    const dupLabel = args.find((a, i) => a.label !== null && args.some((b, j) => j < i && b.label === a.label));
    if (dupLabel) {
      return this.err('ErrArg', dupLabel, `étiquette « ${dupLabel.label} » répétée dans l'appel de ${name} — la liaison ne consomme que la première`);
    }
    const positional = args.filter((a) => !a.label);
    if (positional.length > pnames.length) {
      return this.err('ErrArg', positional[pnames.length], `« ${name} » attend ${pnames.length} argument(s) (${pnames.join(', ') || '—'}) — ${positional.length} positionnel(s) reçus`);
    }
    const orphan = positional.findIndex((_, i) => args.some((a) => a.label === pnames[i]));
    if (orphan >= 0) {
      return this.err('ErrArg', positional[orphan], `argument positionnel non consommé — « ${pnames[orphan]} » de ${name} est déjà lié par étiquette`);
    }
    const vals: Synth[] = [];
    for (let i = 0; i < pnames.length; i++) {
      const arg = args.find((a) => a.label === pnames[i]) ?? positional[i];
      if (arg === undefined) return this.err('ErrArg', e, `argument manquant « ${pnames[i]} » de ${name}`);
      vals.push(this.synthArgFnCapable(arg.value, env)); // P1-b D-B1 : position d'argument d'apply
    }
    return this.applyFn(v, vals, e, `l'appel de « ${name} »`);
  }

  /** L'APPLY d'une valeur-fonction à des arguments DÉJÀ synthétisés (protocole interne des
   * positions HO et du callee — liaison positionnelle). `sel` DISTRIBUE (la sélection est
   * runtime, les fonctions jamais — le dag émet un `select` de deux applies) ; `def` passe
   * par la MÊME instanciation close que l'appel nommé (invokeDef) ; `lam` vérifie le corps
   * sous l'ENV DE CAPTURE (lexicalité stricte — un nom absent à la capture reste non-lié,
   * même s'il existe au site d'apply). Occurs-check §7.1 : defStack (hérité) + lamStack
   * (identité = l'objet corps) — refuse omega/Y/auto-application, témoin nommé. */
  private applyFn(v: FnVal, vals: Synth[], e: { from: number; to: number }, what: string): Synth {
    // P1-d.4 (b45-F-2, borne v1 — LA LOI) rév. d.7 : une config se passe à un DEF
    // appelé par son NOM — le refus vaut aux routes qui passent ICI (jamais de compte
    // de routes : les REPRO des rounds font foi) ; le CURRY reste miroir-menteur
    // CONSIGNÉ daté (rail dag = GO) et le DEF-PREMIÈRE-CLASSE VIT (il ne passe pas par
    // ce site — route légale épinglée FN-CFG7). Fail-closed nommé ; élargissement = GO.
    for (const vi of vals) {
      if (vi.fnFields !== undefined && !vi.poison) {
        return this.err('ErrArg', e, `${what} : un record de config ne se passe pas à une valeur-fonction (v1) — le passer à un def appelé par son nom (fns D-D1)`);
      }
    }
    if (v.fk === 'sel') {
      const t = this.applyFn(v.t, vals, e, what);
      const f = this.applyFn(v.f, vals, e, what);
      // R3 F-2 : deux applies qui RENDENT fn ⇒ le sel se RECONSTRUIT (les combinateurs se
      // sélectionnent : `(if c then mkA else mkB)(1)` est une fonction) — le miroir EXACT
      // d'applyDagFnToVal côté dag ; le join (fn ⊔ fn = ⊤) refusait un programme que le
      // dag abaissait déjà correctement.
      if (t.kind.k === 'fn' && t.fn !== undefined && f.kind.k === 'fn' && f.fn !== undefined) {
        return synth(FN, { fn: { fk: 'sel', cond: v.cond, t: t.fn, f: f.fn }, ...(v.cond.live === true ? { live: true } : {}) });
      }
      const jb = this.joinBranches(t, f, e, `les deux branches du if-fonction (${what})`);
      // R7 F-1 : à cond CONST, le live ne ride que de la branche PRISE (le TYPE joint les
      // deux — les diagnostics du code mort restent — mais un live() en branche morte ne
      // badge plus le sink : dead code ⇒ jamais non-replayable). cond-na : aucune branche
      // ne vit au runtime — seul le live de la cond ride. Le canal DAG (hasLive) a été payé
      // R6 F-1 ; celui-ci est le canal ANN (sinkLive lit le Synth.live d'infer).
      const cvSel = v.cond.cv;
      if (!jb.poison && cvSel !== undefined) {
        const liveTaken = Number.isNaN(cvSel) ? false : (cvSel !== 0 ? t : f).live === true;
        return { ...jb, live: liveTaken || v.cond.live === true || undefined };
      }
      return v.cond.live === true && !jb.poison ? { ...jb, live: true } : jb;
    }
    if (v.fk === 'def') {
      if (this.defStack.includes(v.def.name)) {
        return this.err('ErrTotalRec', e, `récursion par VALEUR-fonction : « ${v.def.name} » se recevrait (transitivement) pendant sa propre instanciation (${what}) — jamais de récursion par valeurs-fonctions (fns §7.1) ; la récurrence passe par scan/loop bornés`);
      }
      const inner = new Env(null);
      const pnames = v.def.params.map((p) => p.name);
      if (vals.length > v.def.params.length) {
        return this.err('ErrArg', e, `${what} : « ${v.def.name} » attend ${v.def.params.length} paramètre(s) (${pnames.join(', ') || '—'}) — ${vals.length} fourni(s)`);
      }
      for (let i = 0; i < v.def.params.length; i++) {
        const p = v.def.params[i];
        if (i < vals.length) inner.bind(p.name, vals[i]);
        else if (p.default_) inner.bind(p.name, this.synthExpr(p.default_, inner)); // défauts = littéraux (grammaire) — env indifférent
        else return this.err('ErrArg', e, `${what} : argument manquant « ${p.name} » de ${v.def.name}`);
      }
      return this.invokeDef(v.def, inner, e);
    }
    // lam
    if (this.lamStack.includes(v.key)) {
      return this.err('ErrTotalRec', e, `récursion par VALEUR-fonction : cette lambda s'appliquerait pendant sa propre instanciation (auto-application — omega/Y, ${what}) — jamais de récursion par valeurs-fonctions (fns §7.1)`);
    }
    if (this.lamStack.length >= FN_LAM_DEPTH_MAX) {
      return this.err('ErrTotal', e, `profondeur d'instanciation de lambdas > ${FN_LAM_DEPTH_MAX} (${what}) — aplatir la composition (fns §7.4)`);
    }
    if (vals.length !== v.params.length) {
      return this.err('ErrArg', e, `${what} : cette fonction attend ${v.params.length} paramètre(s) — ${vals.length} fourni(s)`);
    }
    if (--this.expansionBudget <= 0) {
      return this.err('ErrTotal', e, `budget d'expansion de defs épuisé (fan-out exponentiel) — découper le script (§3.2.7)`);
    }
    const inner = new Env(v.env);
    v.params.forEach((p, i) => inner.bind(p, vals[i]));
    this.lamStack.push(v.key);
    // D-A7 : une lambda LIABLE pousse son SITE d'apply (clés de fold meas distinctes par
    // apply — deux applies d'une même lambda ne collisionnent jamais) ; une lambda INLINE
    // (chemin historique lambdaArg) ne pousse rien (byte-compat des clés A14). Miroir dag.
    if (v.inline !== true) this.measPath.push(this.measIdOf(e));
    try {
      const outL = this.framedBody(v.body, e, inner); // P1-c c.2 (M3/M4) : cadre stdlib/user (R2 F-4 : la QUEUE d'une lambda est fn-capable)
      // P1-d.2 (borne v1, miroir invokeDef) : une lambda ne rend pas une config.
      if (outL.fnFields !== undefined && !outL.poison) {
        return this.err('ErrArg', e, `une lambda ne rend pas un record de config (v1) — lier la config au module (fns D-D1)`);
      }
      return outL;
    } finally {
      if (v.inline !== true) this.measPath.pop();
      this.lamStack.pop();
    }
  }

  // ── match ([Match], §4.6.2) ────────────────────────────────────────────────

  /** F/β — Kind → descripteur d'espace de colonne du moteur d'utilité. Aux colonnes de
   * PROFONDEUR, maybe-na est FAUX par doctrine — le miroir exact de R9 au scrutinee : « le
   * maybeNa d'infer est une provenance STATIQUE, pas une garantie runtime ». La provenance
   * n'est pas trackée dans les kinds de charge, donc le gate de totalité crédite la
   * STRUCTURE ; le na de charge RÉSIDUEL propage sur la chaîne (défaut na), ou se fait
   * prendre par un bras `na` de profondeur — LÉGAL et effectif au runtime, non crédité
   * statiquement (la classe des gardes). La RACINE, elle, porte la provenance du Synth.
   * Un record n'est jamais na EN BLOC (le na ride PAR CHAMP, D4). */
  private colTyOf(k: Kind, maybeNa: boolean): ColTy {
    if (k.k === 'variant') {
      return { k: 'variant', ctors: k.ctors.map((c) => ({ name: c.name, args: c.payload.map((pk) => this.colTyOf(pk, false)) })), maybeNa };
    }
    if (k.k === 'record') return { k: 'record', fields: k.fields.map((f) => this.colTyOf(f.kind, false)) };
    if (isScalar(k)) return { k: 'scalar', maybeNa };
    return { k: 'open', maybeNa };
  }

  /** W — l'espace RUNTIME pour la REDONDANCE ([WarnDeadArm]) : maybe-na PARTOUT (racine ET
   * charges). L'exact complément de la doctrine R9 : le gate de TOTALITÉ ne crédite pas le
   * na résiduel (colTyOf, maybe-na faux en profondeur), la redondance ne PUNIT pas les bras
   * qui l'attrapent — un bras `na` de charge ou un `_` défensif n'est JAMAIS « mort ». */
  private colTyOfRuntime(k: Kind): ColTy {
    if (k.k === 'variant') {
      return { k: 'variant', ctors: k.ctors.map((c) => ({ name: c.name, args: c.payload.map((pk) => this.colTyOfRuntime(pk)) })), maybeNa: true };
    }
    if (k.k === 'record') return { k: 'record', fields: k.fields.map((f) => this.colTyOfRuntime(f.kind)) };
    if (isScalar(k)) return { k: 'scalar', maybeNa: true };
    return { k: 'open', maybeNa: true };
  }

  /** F/β — un motif de PROFONDEUR (charge de ctor) ou une alternative d'alternance : la MÊME
   * lecture sémantique qu'à la racine (§4.1.2 — un nom nu est un ctor s'il résout, sinon une
   * liaison), appliquée récursivement contre le KIND de la colonne. Émet ses erreurs, collecte
   * les liaisons dans `out` (l'appelant les COMMET — l'alternance compare d'abord), et rend la
   * ligne PNF du moteur — ou `null` si le motif est MORT (il ne matche aucune valeur : ctor
   * étranger, record sur non-record… — le bras ne produit alors aucune ligne, l'erreur parle).
   * `colK === null` = colonne inconnue (scrutinee bot/top, ctor parent non résolu) : les
   * liaisons prennent TOP et les ctors se résolvent au registre global (miroir du chemin plat).
   * `bindingAllowed = false` à la racine d'une ALTERNATIVE : une liaison (ou un record,
   * irréfutables) y rendrait les autres branches mortes — refus nommé, jamais du silence. */
  private deepPattern(p: Pattern, colK: Kind | null, live: boolean, out: Map<string, Synth>, bindingAllowed: boolean): Pat | null {
    const vkc = colK !== null && colK.k === 'variant' ? colK : null;
    if (p.tag === 'na') return NA_P; // l'HABITATION (colonne maybe-na) est jugée par le moteur
    if (p.tag === 'record') {
      if (!bindingAllowed) {
        this.err('ErrArg', p, 'alternance « | » : un motif record est IRRÉFUTABLE — il rendrait les autres branches mortes (il prend son propre bras)');
        return null;
      }
      if (colK === null || colK.k === 'top' || colK.k === 'bot') {
        for (const f of p.fields) out.set(f, synth(TOP, live ? { live: true } : {}));
        return WILD;
      }
      if (colK.k !== 'record') { this.err('ErrField', p, `destructuration d’un non-record (${showKind(colK)})`); return null; }
      for (const f of p.fields) {
        const fk = colK.fields.find((x) => x.name === f);
        if (fk === undefined) this.err('ErrField', p, `champ « ${f} » absent du record ${showKind(colK)}`);
        else out.set(f, synth(fk.kind, live ? { live: true } : {}));
      }
      return WILD; // irréfutable : des projections, aucun test — le na ride PAR CHAMP (D4)
    }
    if (p.tag === 'ctor') {
      if (colK !== null && isScalar(colK)) {
        this.err('ErrArg', p, `motif constructeur sur une charge ${showKind(colK)} — un scalaire se discrimine par na / liaison / « _ »`);
        return null;
      }
      // Q4b : la résolution EXACTE du qualifié vaut à CHAQUE profondeur (`W(In.A)`).
      const qualOk = p.qual === null || (vkc !== null && vkc.name === p.qual);
      const member = vkc !== null && qualOk ? vkc.ctors.find((x) => x.name === p.name) : undefined;
      // QUALIFIÉ-D'ABORD (F1), comme à la racine — les kinds de charge viennent du registre.
      const c = p.qual !== null ? this.ctors.get(`${p.qual}.${p.name}`)
        : ((vkc !== null && vkc.name ? this.ctors.get(`${vkc.name}.${p.name}`) : undefined) ?? this.ctors.get(p.name));
      if (vkc !== null && member === undefined) {
        this.err('ErrArg', p, `« ${p.qual !== null ? `${p.qual}.${p.name}` : p.name} » n’est pas un constructeur de ${showKind(vkc)}`);
        return null; // motif MORT : il ne matche aucune valeur de cette colonne
      }
      // F2 sur la forme qualifiée NUE, à cette profondeur aussi.
      if (p.bare && member !== undefined && member.payload.length > 0) {
        this.err('ErrArg', p, `« ${p.qual}.${p.name} » attend ${member.payload.length} charge(s) — écrire « ${p.qual}.${p.name}(${member.payload.map((_, i) => `x${i}`).join(', ')}) »`);
      }
      const payload = c?.payload ?? member?.payload ?? [];
      if ((member ?? c) !== undefined && p.args.length > payload.length) {
        this.err('ErrArg', p, `« ${p.name} » attend ${payload.length} charge(s) — motif à ${p.args.length} liaisons`);
      }
      const arity = member !== undefined ? member.payload.length : p.args.length;
      const argPats: Pat[] = arity === 0 ? [] : new Array<Pat>(arity).fill(WILD);
      let dead = false;
      for (let i = 0; i < Math.min(p.args.length, arity); i++) {
        const sub = this.deepPattern(p.args[i], payload[i] ?? null, live, out, true);
        if (sub === null) dead = true; else argPats[i] = sub;
      }
      return dead ? null : ctorP(p.name, argPats);
    }
    // ── nom NU : la lecture sémantique §4.1.2, à cette profondeur ──
    if (p.name === '_') {
      if (!bindingAllowed) {
        this.err('ErrArg', p, 'alternance « | » : « _ » est un ATTRAPE-TOUT — il rendrait les autres branches mortes (il prend son propre bras)');
        return null;
      }
      return WILD;
    }
    const member = vkc !== null ? vkc.ctors.find((x) => x.name === p.name) : undefined;
    if (member !== undefined) {
      // F2 : un ctor À CHARGE écrit nu n'est JAMAIS un attrape-tout silencieux
      if (member.payload.length > 0) {
        this.err('ErrArg', p, `« ${p.name} » attend ${member.payload.length} charge(s) — écrire « ${p.name}(${member.payload.map((_, i) => `x${i}`).join(', ')}) »`);
      }
      return ctorP(p.name, wilds(member.payload.length));
    }
    const globalC = this.ctors.get(p.name);
    // [R28] TOUTE arité (le filtre nullaire laissait un ctor ÉTRANGER À CHARGE devenir une
    // liaison irréfutable SILENCIEUSE : bras suivants morts + ErrTotalMatch supprimé)
    if (globalC !== undefined && (vkc !== null || (colK !== null && isScalar(colK)))) {
      this.err('ErrArg', p, vkc !== null
        ? `« ${p.name} » n’est pas un constructeur de ${showKind(vkc)}`
        : `« ${p.name} » résout comme un constructeur — une charge scalaire se discrimine par na / liaison / « _ » (renommer la liaison)`);
      return null; // bras MORT — jamais une liaison silencieuse d'un nom-ctor (§4.1.2)
    }
    if (!bindingAllowed) {
      this.err('ErrArg', p, `alternance « | » : « ${p.name} » est une LIAISON — elle rendrait les autres branches mortes (une liaison prend son propre bras)`);
      return null;
    }
    out.set(p.name, synth(colK ?? TOP, live ? { live: true } : {}));
    return WILD;
  }

  private match(e: Extract<Expr, { kind: 'Match' }>, env: Env): Synth {
    const scrut = this.synthExpr(e.scrutinee, env);
    if (scrut.poison) return scrut;
    // P1-a fns (§7.2) : une valeur-FONCTION ne se discrimine pas — pas de motifs sur les
    // fonctions (la sélection de fonctions passe par l'if-fonction ; palier 2 = variants).
    if (scrut.fnFields !== undefined) {
      return this.err('ErrArg', e, configRefusalMsg(scrut.fnFields, 'match')); // P1-d.2 : une config ne se discrimine pas par motifs (v1) — projeter d'abord
    }
    if (scrut.kind.k === 'fn') {
      return this.err('ErrArg', e, `match sur une valeur-FONCTION — une fonction ne se discrimine pas par motifs (fns §7.2) ; sélectionner par if-fonction, ou appliquer d'abord : f(…)`);
    }
    const vk = scrut.kind;
    // ── D4 : scrutinee RECORD = UN unique bras destructurant `{a, b} -> corps` (≡ let,
    //    §4.6.2) — un record se DÉCOMPOSE, il ne se discrimine pas (le na ride par champ
    //    dans le modèle bundle ; na/liaison/ctor sur un record = mal-formé). ──
    if (vk.k === 'record') {
      const arm = e.arms[0];
      const p0 = arm?.patterns[0];
      if (e.arms.length !== 1 || arm.patterns.length !== 1 || p0.tag !== 'record' || arm.guard !== null) {
        return this.err('ErrArg', e, `match sur un record = un unique bras destructurant { a, b } -> corps — reçu ${e.arms.length} bras`);
      }
      const inner = new Env(env);
      this.destructure(p0.fields, scrut, arm, inner);
      const bodyR = { ...this.synthExpr(arm.body, inner) }; // COPIE (cf. note bras ci-dessous)
      // #8 (extension fail-closed §3b) : un scrutinee « en formation » alimente le bras
      if (bodyR.fnFields !== undefined && bodyR.poison !== true) { // P1-d.3 (b44-F-4, fixB) : le jumeau fnFields du refus b-17 F-1 — LA LOI appliquée (un match ne REND pas une config)
        return this.err('ErrArg', e, configRefusalMsg(bodyR.fnFields, 'un match qui REND'));
      }
      if (bodyR.kind.k === 'fn' && bodyR.poison !== true) { // b-17 F-1 : même refus que le chemin scalaire/variant (ci-dessous)
        return this.err('ErrArg', e, `un match qui REND une FONCTION — la sélection de fonctions passe par l'if-fonction : if c then f else g (fns §2) ; le match discrimine des DONNÉES (§7.2)`);
      }
      return scrut.live && !bodyR.poison ? { ...bodyR, live: true } : bodyR;
    }
    // ── D4 : scrutinee SCALAIRE — l'éliminateur de na + liaison. na est une VALEUR : seul
    //    le motif `na` la discrimine ; une LIAISON (ou « _ ») matche AUSSI na. Motifs admis :
    //    na / liaison / « _ » ; l'exhaustivité exige un attrape-tout (les valeurs d'un
    //    scalaire ne s'énumèrent pas). Un bras na AVANT la liaison purge sa provenance na
    //    (l'équivalent typé de nz : `match x { na -> d; v -> v } ≡ nz(x, d)`). ──
    const scalar = isScalar(vk);
    if (!scalar && vk.k !== 'variant' && vk.k !== 'bot' && vk.k !== 'top') {
      return this.err('ErrArg', e.scrutinee, `match s’applique à un variant, un record ou un scalaire — ${showKind(vk)} se discrimine autrement (vec : indexation)`);
    }
    const rows: (readonly Pat[])[] = []; // les LIGNES de la matrice d'utilité (F, sceau α)
    const rowCtors = new Set<string>(); // les têtes ctor des lignes — départage émission 1 (absent EN BLOC) / témoin profond (β)
    // W (statué owner 2026-07-26) — [WarnDeadArm] : la tranche de lignes de CHAQUE bras
    // (compteurs avant/après — zéro churn des sites de push), pour juger la redondance.
    const armMeta: { start: number; end: number; guarded: boolean; from: number; to: number }[] = [];
    let naSeen = false; // un bras `na` NON GARDÉ déjà vu — le NARROWING des liaisons, pas le verdict
    let out: Synth | null = null;
    for (const arm of e.arms) {
      const rowsBefore = rows.length;
      const inner = new Env(env);
      // ── D (garde) + E (alternance) : la COUVERTURE, seule chose que ces deux formes
      //    changent à la totalité. Le verdict appartient au moteur d'utilité (usefulness.ts,
      //    l'autorité UNIQUE — ruling §3 du HANDOFF) ; cette marche ne fait que CONSTRUIRE
      //    ses lignes, sous deux règles conservatrices :
      //    • un bras GARDÉ n'apporte AUCUNE ligne. La garde n'est pas décidable
      //      statiquement, donc un `_ if g` seul laisse le match non exhaustif, et c'est
      //      voulu : sinon un match dont toutes les gardes sont fausses tomberait en bout
      //      de chaîne à l'exécution.
      //    • une ALTERNANCE apporte une ligne PAR branche (l'union) et ne lie rien (v1 :
      //      alternatives sans charge). Chaque alternative est validée séparément ci-dessous.
      const guarded = arm.guard !== null;
      const p = arm.patterns[0];
      if (arm.patterns.length > 1) {
        // ALTERNANCE (E — restriction v1 LEVÉE au sceau β) : chaque alternative est un MOTIF
        // complet, et les LIAISONS s'unifient par ÉGALITÉ — mêmes noms dans chaque branche,
        // kinds identiques (le join est différé, §6 Q4). `na` alterne toujours (il ne lie
        // rien : seulement avec des branches qui ne lient rien). Une alternative MORTE
        // (erreur émise par deepPattern) ne tue pas les autres. Les liaisons de la PREMIÈRE
        // branche vivante font foi ; le corps est typé UNE fois (kinds égaux prouvés).
        let ref: Map<string, Synth> | null = null;
        for (const q of arm.patterns) {
          if (scalar && q.tag !== 'na') {
            const nm = q.tag === 'ctor' || q.tag === 'bind' ? q.name : '';
            this.err('ErrArg', q, `alternance « | » : un match scalaire se discrimine par na / liaison / « _ » — « ${nm || '?'} » n’y est pas un motif`);
            continue;
          }
          const binds = new Map<string, Synth>();
          let row: Pat | null;
          if (q.tag === 'na') { if (!guarded) naSeen = true; row = NA_P; }
          else row = this.deepPattern(q, vk.k === 'variant' ? vk : null, !!scrut.live, binds, false);
          if (row === null) continue;
          if (ref === null) ref = binds;
          else {
            const a = [...ref.keys()].sort(); const b = [...binds.keys()].sort();
            const showSet = (s: string[]): string => (s.length ? `{ ${s.join(', ')} }` : '{ }');
            if (a.join(',') !== b.join(',')) {
              this.err('ErrArg', q, `alternance « | » : les alternatives lient des noms différents — ${showSet(a)} contre ${showSet(b)} (mêmes liaisons dans chaque branche, loi E)`);
            } else {
              for (const [bn, bs] of binds) {
                const rs = ref.get(bn);
                if (rs !== undefined && showKind(rs.kind) !== showKind(bs.kind)) {
                  this.err('ErrArg', q, `alternance « | » : la liaison « ${bn} » n’a pas le même kind dans chaque branche — ${showKind(rs.kind)} contre ${showKind(bs.kind)}`);
                }
              }
            }
          }
          if (!guarded) {
            rows.push(row === NA_P ? NA_ROW : [row]);
            if (row.p === 'ctor') rowCtors.add(row.name);
          }
        }
        if (ref !== null) for (const [bn, bs] of ref) inner.bind(bn, bs);
      } else if (p.tag === 'na') {
        if (!guarded) { naSeen = true; rows.push(NA_ROW); }
      } else if (p.tag === 'ctor') {
        if (scalar) {
          return this.err('ErrArg', arm, `motif constructeur sur un scrutinee ${showKind(vk)} — un match scalaire se discrimine par na / liaison / « _ »`);
        }
        // La ligne couvre le constructeur RAFFINÉ par ses sous-motifs (β : la charge est un
        // motif ; une liaison reste un wild) — un nom ÉTRANGER donne une ligne inerte (rien
        // dans Σ ne la spécialise), exactement le `covered.add` sans effet d'avant la bascule.
        // Q4b : un motif QUALIFIÉ (`T.A`) résout EXACTEMENT — le qualifieur doit être LE
        // variant scruté ; refusé, il ne produit AUCUNE ligne (un `U.A` rejeté ne doit pas
        // couvrir le `A` homonyme du scrutinee).
        const qualOk = p.qual === null || (vk.k === 'variant' && vk.name === p.qual);
        const memberC = vk.k === 'variant' && qualOk ? vk.ctors.find((x) => x.name === p.name) : undefined;
        // F1 (revue Z4) : QUALIFIÉ-D'ABORD par le variant scruté — un nom nu ne peut plus
        // résoudre vers le ctor d'un AUTRE variant (défense ; F1 interdit déjà le conflit).
        const c = p.qual !== null ? this.ctors.get(`${p.qual}.${p.name}`)
          : ((vk.k === 'variant' && vk.name ? this.ctors.get(`${vk.name}.${p.name}`) : undefined) ?? this.ctors.get(p.name));
        if (vk.k === 'variant' && memberC === undefined) {
          this.err('ErrArg', arm, `« ${p.qual !== null ? `${p.qual}.${p.name}` : p.name} » n’est pas un constructeur de ${showKind(vk)}`);
        }
        // F2 sur la forme QUALIFIÉE NUE (`T.At` sans parens, ctor à charges) — la lecture-
        // membre du nom nu, à l'identique : jamais un attrape-tout silencieux.
        if (p.bare && memberC !== undefined && memberC.payload.length > 0) {
          this.err('ErrArg', arm, `« ${p.qual}.${p.name} » attend ${memberC.payload.length} charge(s) — écrire « ${p.qual}.${p.name}(${memberC.payload.map((_, i) => `x${i}`).join(', ')}) »`);
        }
        // R6-Z4 : SUR-arité du motif (`W(i, j)` sur un ctor à 1 charge) — avant, les liaisons
        // en trop prenaient TOP en silence et le lowering unsupait le bras VIVANT (« charge 2
        // absente ») ⇒ divergence infer↔lowering ; un bras MORT compilait même le non-sens.
        // Symétrique du gate F2 (ctor à charges écrit NU). La SOUS-arité reste permissive
        // (destructuration partielle — le lowering l'abaisse, les deux côtés d'accord).
        if (c && p.args.length > c.payload.length) {
          this.err('ErrArg', arm, `« ${p.name} » attend ${c.payload.length} charge(s) — motif à ${p.args.length} liaisons`);
        }
        // #8 PURGE-2 (revue A) : la LIAISON de charge porte scrut.live — une EXTRACTION d'une
        // source formante reste formante. β : chaque charge est un MOTIF (deepPattern — la
        // lecture sémantique récursive) ; les kinds de colonne viennent du registre (c),
        // l'ARITÉ de la ligne vient du variant scruté (Σ du moteur), sous-arité = wilds.
        const dBinds = new Map<string, Synth>();
        const rowArity = memberC?.payload.length ?? 0;
        const argPats: Pat[] = rowArity === 0 ? [] : new Array<Pat>(rowArity).fill(WILD);
        let deadArm = false;
        for (let i = 0; i < p.args.length; i++) {
          const sub = this.deepPattern(p.args[i], c?.payload[i] ?? null, !!scrut.live, dBinds, true);
          if (sub === null) { deadArm = true; continue; }
          if (i < rowArity) argPats[i] = sub;
        }
        for (const [bn, bs] of dBinds) inner.bind(bn, bs);
        if (!guarded && !deadArm && qualOk) { rows.push([ctorP(p.name, argPats)]); rowCtors.add(p.name); }
      } else if (p.tag === 'record') {
        this.destructure(p.fields, scrut, arm, inner);
      } else {
        // bare ident: nullary-ctor tag if it resolves, else a binding (semantic reading, §4.1.2)
        const member = vk.k === 'variant' ? vk.ctors.find((x) => x.name === p.name) : undefined;
        const globalTag = (() => {
          const c = this.ctors.get(p.name);
          return c !== undefined; // [R28] TOUTE arité (miroir du site profond) — jamais une liaison silencieuse d'un nom-ctor
        })();
        if (p.name === '_') {
          if (!guarded) rows.push(WILD_ROW);
        } else if (member) {
          if (!guarded) { rows.push([ctorP(p.name, wilds(member.payload.length))]); rowCtors.add(p.name); }
          // F2 (revue Z4) : un constructeur À CHARGE du variant scruté écrit NU (`At ->` au lieu
          // de `At(d) ->`) — JAMAIS un attrape-tout silencieux (le match se croirait exhaustif
          // et rendrait toujours ce bras). Réclamer ses charges (lecture sémantique §4.1.2).
          if (member.payload.length > 0) {
            this.err('ErrArg', arm, `« ${p.name} » attend ${member.payload.length} charge(s) — écrire « ${p.name}(${member.payload.map((_, i) => `x${i}`).join(', ')}) »`);
          }
        } else if (globalTag && (vk.k === 'variant' || scalar)) {
          // foreign nullary ctor (variant) / tag sur scalaire : bras mort — jamais une
          // liaison SILENCIEUSE d'un nom qui résout comme constructeur (lecture sémantique §4.1.2)
          this.err('ErrArg', arm, vk.k === 'variant'
            ? `« ${p.name} » n'est pas un constructeur de ${showKind(vk)}`
            : `« ${p.name} » résout comme un constructeur — un match scalaire se discrimine par na / liaison / « _ » (renommer la liaison)`);
        } else {
          if (!guarded) rows.push(WILD_ROW); // une liaison couvre TOUT (na COMPRIS — na est une valeur)
          // D4 : la liaison d'un match scalaire EST la valeur du scrutinee (kind/cv/affine
          // conservés — référentiel) ; un bras na AVANT purge sa provenance na. COPIE ⇒
          // hors sourceSynths (le v lié est un résultat de sélection, pas la source-feuille).
          inner.bind(p.name, scalar
            ? { ...scrut, maybeNa: naSeen ? undefined : scrut.maybeNa, consumed: undefined }
            : synth(vk.k === 'variant' ? vk : TOP));
        }
      }
      // la GARDE se type APRÈS les liaisons du motif (elle les voit : `Some(v) if v > 0`) et
      // AVANT le corps. Elle est un SIGNAL, comme la condition d'un if — et comme elle, un
      // scrutinee/garde « en formation » teinte la sélection (le résultat en dépend barre-à-barre).
      const guardK = arm.guard !== null
        ? this.checkAgainst(arm.guard, inner, [SIGNAL], 'ErrArg', 'la garde d’un bras de match est un signal')
        : null;
      const bodyK = this.synthExpr(arm.body, inner);
      out = out === null ? { ...bodyK } : this.joinBranches(out, bodyK, arm, 'les bras du match'); // COPIE du 1er bras : match = nœud de SÉLECTION, pas la source-feuille de son bras — nouvel objet ⇒ hors sourceSynths (sinon input(match r {C->close}) fuyait)
      if (guardK?.live && !out.poison) out = { ...out, live: true };
      if (out.poison) return out;
      armMeta.push({ start: rowsBefore, end: rows.length, guarded, from: arm.from, to: arm.to });
    }
    // b-17 F-1 : un match qui REND une FONCTION — refus NOMMÉ à l'inférence. Le dag n'a
    // jamais su l'abaisser (Match ∉ FN_CAPABLE_SHAPES, ast.ts) et sa ceinture §7.2
    // accusait « refusée à l'inférence »… qui acceptait : la classe atteignait la PROD en
    // [ErrUnsupported] menteur (18/171 cellules d'audit, toutes match). La voie de
    // sélection de fonctions est le sel (if-fonction) — les DEUX étages refusent désormais.
    if (out !== null && out.fnFields !== undefined) { // P1-d.3 (b44-F-4, fixB) : le jumeau fnFields — chemin scalaire/variant
      return this.err('ErrArg', e, configRefusalMsg(out.fnFields, 'un match qui REND'));
    }
    if (out !== null && out.kind.k === 'fn') {
      return this.err('ErrArg', e, `un match qui REND une FONCTION — la sélection de fonctions passe par l'if-fonction : if c then f else g (fns §2) ; le match discrimine des DONNÉES (§7.2)`);
    }
    // ── TOTALITÉ — le VERDICT est au moteur d'utilité (usefulness.ts). Un bras GARDÉ n'a
    //    apporté aucune ligne : un match qui ne serait « couvert » que par des bras gardés est
    //    donc REJETÉ ici, exactement comme s'il lui manquait les bras. C'est la règle
    //    conservatrice standard, et la seule sûre : la garde est une expression de données,
    //    l'exhaustivité une propriété statique. Trois questions, DANS L'ORDRE historique, aux
    //    textes inchangés à l'octet (le golden de match-battery en fait foi) ; les charges en
    //    `openArgs` ne sont jamais consultées au sceau α (sous-motifs = wilds — β les typera).
    const guardedOnly = e.arms.length > 0 && e.arms.every((a) => a.guard !== null);
    const hint = guardedOnly ? ' (tous les bras sont GARDÉS — une garde ne couvre rien : ajouter un bras SANS garde)' : '';
    const rootTy: ColTy = vk.k === 'variant' ? this.colTyOf(vk, !!scrut.maybeNa)
      : scalar ? { k: 'scalar', maybeNa: !!scrut.maybeNa }
      : { k: 'open', maybeNa: !!scrut.maybeNa };
    if (vk.k === 'variant') {
      // Émission 1 — les ctors absents EN BLOC (aucune ligne à leur tête) : le message
      // historique, à l'octet. Un ctor PRÉSENT mais partiellement couvert (motifs profonds,
      // β) relève du TÉMOIN ci-dessous, jamais de cette liste — en plat les deux notions
      // coïncident (une ligne à tête c y couvre tout c), donc les octets ne bougent pas.
      const missing = vk.ctors.filter((c) => !rowCtors.has(c.name) && useful1(rootTy, rows, ctorP(c.name, wilds(c.payload.length)))).map((c) => c.name);
      if (missing.length) {
        return this.err('ErrTotalMatch', e, `match non exhaustif — constructeurs manquants : ${missing.join(', ')} (ajouter les bras ou un « _ »)${hint}`);
      }
      // Émission 1bis (β) — le TROU PROFOND : le témoin du moteur, calculé HORS na-racine
      // (le na du scrutinee appartient à l'émission 3, texte historique préservé).
      const deepW = nonExhaustiveWitness([this.colTyOf(vk, false)], rows);
      if (deepW !== null) {
        return this.err('ErrTotalMatch', e, `match non exhaustif — motif non couvert : « ${showPat(deepW[0])} » (ajouter les bras ou un « _ »)${hint}`);
      }
    }
    if (scalar && useful1(rootTy, rows, PLAIN_P)) {
      return this.err('ErrTotalMatch', e, `match scalaire non exhaustif — un bras attrape-tout (liaison « v -> » ou « _ ») est requis (le bras na ne couvre que na)${hint}`);
    }
    if (scrut.maybeNa && useful1(rootTy, rows, NA_P)) {
      return this.err('ErrTotalMatch', e, 'le scrutinee peut valoir na — ajouter un bras « na » (ou « _ »)');
    }
    // ── W (statué owner 2026-07-26) — [WarnDeadArm] : un bras (non gardé) dont AUCUNE ligne
    //    n'est utile contre les lignes qui le précèdent est JAMAIS ATTEINT. Jugé dans
    //    l'espace RUNTIME (colTyOfRuntime — maybe-na partout), le complément exact de R9 :
    //    ni un bras `na` résiduel ni un `_` défensif ne warnent. Un bras GARDÉ n'est jamais
    //    mort (la garde est une donnée). Émis seulement sur un match TOTAL (les émissions
    //    ci-dessus retournent) — le bruit n'aide pas un match déjà cassé. ──
    if (vk.k === 'variant' || scalar) {
      const rtTy: ColTy = vk.k === 'variant' ? this.colTyOfRuntime(vk) : { k: 'scalar', maybeNa: true };
      for (const am of armMeta) {
        if (am.guarded || am.start === am.end) continue;
        let alive = false;
        for (let i = am.start; i < am.end && !alive; i++) {
          alive = usefulness([rtTy], rows.slice(0, am.start), rows[i]) !== null;
        }
        if (!alive) {
          const shown = rows.slice(am.start, am.end).map((r) => showPat(r[0])).join(' | ');
          this.warn('WarnDeadArm', am, `motif JAMAIS ATTEINT — « ${shown} » est déjà couvert par les bras précédents`);
        }
      }
    }
    // #8 (extension fail-closed §3b) : le match SÉLECTIONNE par le scrutinee — un scrutinee
    // « en formation » rend le résultat formant barre-à-barre (sinon des bras const lavaient le taint)
    const outM = out ?? synth(BOT);
    return scrut.live && !outM.poison ? { ...outM, live: true } : outM;
  }
}

/** Run kind inference + type-level totality over a lowered program. `nMax` = plafond de validation
 * PAR-CIBLE (§3.2.7, N_max dynamique ; défaut navigateur `N_MAX`). N'affecte que l'ACCEPTATION, jamais
 * un octet calculé ⇒ déterminisme indépendant de la cible. */
export function inferProgram(prog: Program, nMax: number = N_MAX): InferResult {
  const inf = new Infer(nMax);
  try {
    return inf.run(prog);
  } catch (err) {
    if (err instanceof RangeError) {
      // totalité (F1) : profondeur pathologique → rejet NET, jamais un crash
      return {
        diagnostics: [{ code: 'ErrTotal', severity: 'error', message: '[ErrTotal] profondeur d’expression pathologique — découper le script (§3.2.7)', from: prog.from, to: prog.to }],
        summary: [],
        nodes: new Map(),
        maxLen: 0,
        measFolds: new Map(),
        measKeyOf: () => null,
        ctors: new Map(),
        variantSlots: new Map(),
      };
    }
    throw err;
  }
}
