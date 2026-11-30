// src/flux/display/draw-list.ts — P3 étape T3.a : le DRAW-LIST RUNTIME (matérialiseur +
// encodeur canonique `draw-list-v1`).
//
// Le ScenePlan du pack est un DESCRIPTEUR STATIQUE (template JCS, T2 — clarification §7.1
// du HANDOFF P3-canvas : il ne préjuge pas du format runtime). CE module est le format
// runtime : il matérialise le plan × les colonnes du sink 'feed' en un **draw-list
// ABSOLU f(Model)** (display §7.1/§7.4 [DiffAbsolute]) que (a) l'encodeur canonique
// sérialise pour l'oracle/goldens/rejeu, et (b) le renderer WebGPU (T3.b/c) projette en
// instances — les DEUX consommateurs lisent LA MÊME résolution (mêmes colonnes, mêmes
// règles na/IEEE ; evalScalarPV = l'évaluateur scalaire partagé des résidus). Le test
// de parité chemin-peint ≡ canonique arrive AVEC le chemin peint (T3.c — précision r1 :
// aujourd'hui l'encodeur lit les colonnes en ligne, il n'appelle pas evalScalarPV).
//
// ── L'ALGÈBRE DE RÉSOLUTION (les deux strates, display §2.2) ────────────────
// Chaque ScenePV du plan se RÉSOUT en un DrawPV :
//   • feuilles STRATE (a) n-INDÉPENDANTES — const / feed / bar.i±dx — et tout arbre
//     mod/neg CLOS sur elles : FOLDÉS. Un arbre à ≥ 1 feuille per-barre (feed/bar)
//     devient une COLONNE DÉRIVÉE (évaluation column-at-a-time, le patron datapath du
//     moteur : une boucle monomorphe par étape, CSE par clé canonique de sous-arbre —
//     deux occurrences de `close*2` partagent UNE colonne) ; un arbre tout-const se
//     folde en scalaire AU COMPILE.
//   • feuilles STRATE (a) n-DÉPENDANTES — chart.lastBar, bar.isLast (émis `gen isLast`
//     par le lowerer mais Model-déterminé : i === lastBar) : JAMAIS des colonnes — tout
//     arbre qui en porte reste un RÉSIDU STRUCTUREL scalaire, évaluable per-barre par
//     evalScalarPV (zéro octet, zéro recompute à l'advance — décision MESURÉE, § COÛT).
//   • feuilles STRATE (b) — screen.* / self.* / hover / gens cosmétiques — RÉSIDUS
//     STRUCTURELS à arguments résolus : le draw-list logique porte le SYMBOLE (§4.5
//     display — l'ancre screen est symbolique, byte-identique ; l'hôte résout au paint,
//     T5 anime).
//   • fmt.<f> — résidu structurel ÉPINGLÉ : le draw-list porte {fmt, args résolus} ;
//     `evalFmt` (LA routine épinglée v1, première implémentation runtime du catalogue
//     fmt de l'inférence) rend l'étiquette — encodeur (eager) et renderer (lazy,
//     barres visibles seules) passent par LA MÊME routine.
//
// ── DÉTERMINISME (statut d'oracle) ──────────────────────────────────────────
// Composition : plan (octets JCS scellés T2) × colonnes feed (byte-identiques I6/I7,
// maîtres f64 de readSinks) × CE module (arithmétique IEEE f64 pure : + − × / % où
// `%` TS ≡ det_fmod bit-à-bit, précédent dag.ts:226 ; AUCUN Math.*) ⇒ draw-list
// byte-identique interp ≡ wasm SANS nouvel oracle moteur. Encodage : JCS (clés triées,
// -0→0 — la discipline du pack/plan) ; les NON-FINIS des colonnes (na=NaN, ±Inf d'un
// /0 amont) s'encodent **null** — règle TOTALE épinglée de `draw-list-v1` (le paint
// saute une instance na, display §7.2).
//
// ── COÛT (mandat : chaque ns compte) ────────────────────────────────────────
// • matérialisation FULL : O(n × étapes) en boucles plates monomorphes (col⊕col,
//   col⊕const, const⊕col × 5 ops + ramp/neg) sur Float64Array ;
// • advance (barre live) : O(Δ) — queue [n₀, n) seule, TOUJOURS : le domaine de
//   fold-COLONNE est restreint aux feuilles n-INDÉPENDANTES {const, feed, bar} (une
//   étape est pointwise-en-i pure). Les feuilles n-DÉPENDANTES (lastBar, isLast) ne
//   foldent JAMAIS en colonne : tout arbre qui en porte reste un RÉSIDU scalaire
//   (evalScalarPV — isLast@i = i === lastBar, zéro octet, zéro recompute). DÉCISION
//   MESURÉE (bench T3.a) : la variante « colonne isLast + taint usesN recompute-plein »
//   coûtait 22 µs/TICK à 18 k barres — le résidu coûte 0 à l'advance et O(visible)
//   au paint ;
// • zéro-alloc steady : colonnes dérivées grow-only (capacité 2^k), advance ne
//   ré-alloue rien sous capacité (pinné par identité de buffer) ;
// • feeds ZÉRO-COPIE : cols[0..feeds) = les tableaux PASSÉS (vues readSinks P3.2),
//   re-liés à chaque advance (une croissance mémoire WASM invalide les vues) — jamais
//   copiés (pinné par identité).
//
// ── FRONTIÈRE & DÉFENSE (pré-T6) ────────────────────────────────────────────
// Le plan arrive VALIDÉ (openFluxPack → validateScenePlanShape — brief §6bis : ne pas
// re-valider la forme). Ce module re-vérifie FAIL-CLOSED ce que la forme ne porte pas :
// version, cohérence per/count, longueur des feeds ≥ n, re-compte d'instances ≤ caps.
// Le cap d'args gen/fmt (SCENE_GEN_ARGS_MAX) reste VALIDATEUR-SEUL par choix (la forme
// le porte déjà ; pas de re-check ici — asymétrie assumée, consignée r1). La POLITIQUE
// fine (allowlists tokens/gens, clamps de valeurs au paint) reste T6.
// CONTRAT DE PROPRIÉTÉ (r1) : le plan est GELÉ post-compile — events/pools/ambient et
// les cmds de path voyagent PAR RÉFÉRENCE dans le programme (zéro copie, symétrique du
// zéro-copie des feeds) ; les deux chemins réels le garantissent (pack : objet possédé
// frais de JSON.parse ; live-preview : plan re-bâti à chaque compile). Muter le plan
// après compile est un contrat rompu, pas un état défendu.
//
// HORS TRANCHE T3.a (consommé plus tard, jamais silencieux) : events/pools/ambient
// (T4/T5 — portés VERBATIM au draw-list, aucun état runtime ici), diff retenu (l'oracle
// porte l'ABSOLU, [DiffAbsolute] ; l'incrémental v1 = advance per-barre), text shaping/
// métrique (T3.b2 — la géométrie v1 ne dépend jamais des extents d'un texte, aucune
// surface [TextMetric]).
//
// Couche : display (T4) — importe lang/draw (types), lang/canvas (PathCmd), lang/limits.

import type { ScenePlan, ScenePV, SceneNode, SceneEvent, ScenePool, SceneAction, YAxis } from '../lang/draw.ts';
import type { PathCmd } from '../lang/canvas.ts';
import { MAX_SCENE_OPS, MAX_SCENE_INSTANCES, SCENE_VALUE_DEPTH_MAX } from '../lang/limits.ts';
import { extractSceneAnim, ephBatchAnimOK, EFFECT_CH, KCH } from './scene-anim.ts';
import type { NodeAnim } from './scene-anim.ts';

/** T6R.d d1 — les KERNELS de chaque tag de prim (le miroir DÉCLARÉ des cases du pack
 * scene-pack §7 : dot..rect/backdrop → 'shape' ; line/sparkline → 'seg' ; text/image →
 * 'tex' ; path → fill 'mesh' + contour 'seg'). Sert la garde compile cible×kind des
 * effets (un canal EFFECT_CH transportable sur AUCUN kernel du nœud = plan rejeté).
 * Les conteneurs (group/repeat) n'y sont PAS (pas de kernel propre) — une CIBLE d'effet
 * conteneur se résout à ses feuilles prim descendantes (descendantPrimOps, T7.f.1 #11). */
export const TAG_KERNELS: Readonly<Record<string, ReadonlyArray<'shape' | 'seg' | 'tex' | 'mesh'>>> = {
  dot: ['shape'], circle: ['shape'], ring: ['shape'], square: ['shape'], triangle: ['shape'],
  poly: ['shape'], rect: ['shape'], backdrop: ['shape'],
  line: ['seg'], sparkline: ['seg'],
  text: ['tex'], image: ['tex'], svg: ['tex'], // svg : la MÊME case tex que image (purge streak-T6Rd-r1 B : l'omission traitait svg en conteneur — pulse-sur-svg passait la garde en silence)
  path: ['mesh', 'seg'],
};

/** T7.f.1 (#11) — les ops PRIM FEUILLES DESCENDANTES d'un conteneur : tout nœud à kernel
 * (TAG_KERNELS défini) dont la chaîne d'ancêtres `parent…` passe par containerOp — le
 * miroir AVAL de la marche d'ancêtres du fan-out T7.f.2/f.3 (scene-anim). Un conteneur
 * intermédiaire n'est JAMAIS émis (pas de draw à son op) ; ordre de document préservé.
 * La marche coupe sous containerOp : parent < enfant (frontière draw.ts:441 + la même
 * hypothèse « une passe suffit » de la clôture éphémère ci-dessous). Sert les DEUX seams
 * de la résolution conteneur→feuilles (T7.f.1) : keyOps runtime (scene-events — le match
 * overlay `d.op ∈ ops` frappe les feuilles) + garde compile cible×kind (ici).
 * Fermeture différé « eph-leaf target » (TEST-ONLY) : une feuille descendante ÉPHÉMÈRE
 * (pool prim / nœud latché / descendant-de-closure) est retournée/enregistrée à
 * l'identique d'une statique — ses draws d'instance portent op = op de la feuille
 * (jamais rootOpOf), donc `fxHits t.ops.includes(d.op)` arme chaque instance vive ;
 * non-spawnée ⇒ aucun draw ⇒ inerte (morte). Réalisable seulement via la racine
 * latch/closure (les pools exigent un prim top-level, rootOpOf). */
export function descendantPrimOps(containerOp: number, nodes: ReadonlyArray<DrawNode>): number[] {
  const out: number[] = [];
  for (let i = containerOp + 1; i < nodes.length; i++) {
    if (TAG_KERNELS[nodes[i].t] === undefined) continue; // conteneur intermédiaire — jamais une feuille
    for (let p = nodes[i].parent; p >= containerOp; p = nodes[p].parent) {
      if (p === containerOp) { out.push(nodes[i].op); break; }
    }
  }
  return out;
}

export const DRAW_LIST_VER = 'draw-list-v1';

// ── §1 — l'algèbre RÉSOLUE ──────────────────────────────────────────────────

/** une valeur RÉSOLUE du draw-list — feuilles strate (a) foldées, résidus strate (b)
 * symboliques. `col` référence scene.cols (feeds [0..feeds) puis dérivées, ordre de
 * première utilisation = ordre de document — déterministe). */
export type DrawPV =
  | { r: 'num'; v: number } // scalaire résolu FINI (na const → 'na')
  | { r: 'na' } // valeur absente (const null du plan, arbre foldé const-na)
  | { r: 'str'; v: string }
  | { r: 'color'; v: number } // u32 RGBA
  | { r: 'token'; t: string }
  | { r: 'dur'; ms: number }
  | { r: 'span'; bars: number }
  | { r: 'path'; cmds: PathCmd[] } // forme parsée verbatim (jamais une string)
  | { r: 'col'; c: number } // colonne per-barre (feed ou dérivée)
  | { r: 'bar'; dx: number } // x implicite : i + dx (jamais une colonne en position nue)
  | { r: 'isLast' } // per-barre Model-déterminé : i === lastBar (résidu — JAMAIS une colonne, § COÛT)
  | { r: 'lastBar' } // scalaire Model-déterminé : scene.lastBar (symbolique — advance ne mute pas le template)
  | { r: 'screen'; f: string } // ancre symbolique §4.5 (l'hôte résout au paint)
  | { r: 'self'; f: string } // état de présentation (strate b)
  | { r: 'gen'; g: string; args: DrawPV[] } // générateur cosmétique (strate b — T5 anime, T3 peint la base)
  | { r: 'fmt'; f: string; args: DrawPV[] } // étiquette épinglée (evalFmt — LA routine partagée)
  | { r: 'mod'; op: '+' | '-' | '*' | '/' | '%'; a: DrawPV; b: DrawPV } // arbre NON foldable (≥1 feuille strate-b, ou lastBar sans feuille per-barre)
  | { r: 'neg'; a: DrawPV }
  | { r: 'anchor'; base: DrawPV; dxPx: number } // ancre composite (dxPx = px LOGIQUES §4.5)
  | { r: 'coord'; x: DrawPV | null; y: DrawPV; space: 'data' | 'screen' | 'neutral'; yAxis?: YAxis } // yAxis absent ⇒ axe prix (§4.5, T7.b)
  | { r: 'pair'; a: DrawPV; b: DrawPV }
  | { r: 'per'; vals: DrawPV[] }; // par-instance (repeat)

export interface DrawNode {
  /** index du nœud source dans plan.nodes (= identité d'op, ordre de document §7.1). */
  op: number;
  t: string;
  parent: number;
  /** vrai ssi ≥ 1 feuille per-barre (col/bar/isLast) dans props/when/key — la classe
   * per-barre §7.2 (le renderer instancie sur les barres) ; dérivé, jamais stocké au plan. */
  perBar: boolean;
  key: DrawPV | null;
  when: DrawPV | null;
  count: number | null;
  props: Record<string, DrawPV>;
}

/** une étape du programme de colonnes (fold strate-a per-barre, column-at-a-time) —
 * POINTWISE-EN-i PURE par construction (domaine {const, feed, bar} : n-indépendant ⇒
 * l'advance est queue-seule, jamais un recompute). */
interface Step {
  kind: 'ramp' | 'neg' | 'bin';
  op: '+' | '-' | '*' | '/' | '%'; // bin seul
  /** opérandes : c ≥ 0 = colonne ; sinon la constante v. */
  aCol: number; aV: number;
  bCol: number; bV: number;
  dx: number; // ramp seul
  dst: number;
}

export interface DrawProgram {
  planVer: string;
  feeds: number;
  /** colonnes totales (feeds + dérivées) ; étapes en ordre topologique (dst croissant). */
  colCount: number;
  steps: Step[];
  nodes: DrawNode[];
  /** events/pools/ambient VERBATIM (T4/T5 — le draw-list les porte, T3 ne les évalue pas). */
  events: SceneEvent[];
  pools: ScenePool[];
  ambient: SceneAction[];
  budgets: { ops: number; instances: number };
  /** re-compte défensif : Σ (count ?? 1) des nœuds template (pré-T6, fail-closed aux caps). */
  templateInstances: number;
  /** T4.b — les TEMPLATES ÉPHÉMÈRES (prims de pool + nœuds d'action {a:'nodes'} +
   * leurs DESCENDANTS) : JAMAIS dessinés au pack retenu (le gap T3 « la prim de pool
   * se dessinait statiquement » fermé) — ils ne vivent que comme instances du runtime
   * d'événements. Dérivé du plan (pools[].prim + actions nodes, clôture par parent). */
  ephemeralOps: ReadonlySet<number>;
  /** T6R.c c2 — les nœuds éphémères BATCHABLES (prim à stream homogène EPH_BATCH_PRIMS
   * × anim fin-pure ephBatchAnimOK) : LA source unique du prédicat de batch, calculée
   * UNE fois au compile. Consommée par (1) la dé-classification alphaOnly ci-dessous,
   * (2) le site ephBatch du pack, (3) la loi du settle de l'overlay (une rangée
   * splittée solo-on-target d'un nœud batchable ne pose PAS de marques per-slot —
   * le settle batché la rattrape au re-batch, jamais de marques PARTIELLES). */
  ephBatchOps: ReadonlySet<number>;
  /** T4.c — dépendances d'ÉTAT DE PRÉSENTATION par nœud (les 3 classes §7.2, dérivées
   * au compile — le runtime sale un SCOPE, l'overlay ne repacke que l'intersection) :
   * `hover`/`self` = le nœud lit ces feuilles (via ses props/when/key OU un ANCÊTRE
   * conteneur — l'héritage groupFx) ; `alphaOnly` = LA seule lecture d'état est
   * `opacity: self.opacity` NUE au niveau nœud (routable sur l'uniforme alphaMul du
   * draw — mathématiquement ≡ au fold premult, re-upload ZÉRO au changement). */
  stateDeps: Array<{ hover: boolean; selfFields: readonly string[]; alphaOnly: boolean }>;
  /** T5.a — programmes d'ANIMATION par nœud (patron stateDeps : dérivés au compile,
   * jamais stockés au plan) : quartet compositeur {alpha, half, x/y, rot, segW} + spread
   * de stagger hérité + compteur des props temporelles restées à BASE (jamais tues).
   * null = nœud sans temporalité. Le pack (T5.c) mappe canal→slot par kernel. */
  anim: Array<NodeAnim | null>;
}

/** feuilles d'état d'un DrawPV (hover/self) — la classification T4.c, au CHAMP près
 * (un set self.x ne repacke jamais un nœud qui ne lit que self.opacity). */
function pvStateDeps(v: DrawPV, acc: { hover: boolean; self: Set<string> }): void {
  switch (v.r) {
    case 'self': acc.self.add(v.f); return;
    case 'gen':
      if (v.g === 'hover' && v.args.length === 0) acc.hover = true;
      for (const a of v.args) pvStateDeps(a, acc);
      return;
    case 'fmt': for (const a of v.args) pvStateDeps(a, acc); return;
    case 'mod': pvStateDeps(v.a, acc); pvStateDeps(v.b, acc); return;
    case 'neg': pvStateDeps(v.a, acc); return;
    case 'anchor': pvStateDeps(v.base, acc); return;
    case 'coord': if (v.x) pvStateDeps(v.x, acc); pvStateDeps(v.y, acc); return;
    case 'pair': pvStateDeps(v.a, acc); pvStateDeps(v.b, acc); return;
    case 'per': for (const el of v.vals) pvStateDeps(el, acc); return;
    default: return;
  }
}

/** une colonne feed ACCEPTÉE en entrée — le chemin ORACLE passe les MAÎTRES f64
 * (readSinks — tests/goldens/rejeu) ; le chemin PAINT passe les colonnes DISPLAY
 * f32/u32 (toDisplaySinks — LA couture sink-f32 du repo : le chart lui-même peint
 * en f32, I6 byte-comparable ; u32 = les colonnes couleur). ZÉRO-COPIE dans les
 * deux cas (doctrine P3.2) — les dérivées restent calculées en f64. */
export type FeedCol = Float64Array | Float32Array | Uint32Array;

export interface DrawScene {
  prog: DrawProgram;
  /** barres matérialisées (les colonnes portent [0, n)). */
  n: number;
  /** n − 1 (−1 à n=0) — LA résolution de chart.lastBar / bar.isLast. */
  lastBar: number;
  /** [0..feeds) = les tableaux feed PASSÉS (zéro-copie — f64 maîtres OU f32/u32
   * display, cf. FeedCol), puis les dérivées (Float64Array grow-only). */
  cols: Array<FeedCol>;
}

// ── §2 — la compilation (résolution + fold CSE) ─────────────────────────────

// (catalogue des NOMS fmt : CLOS depuis T6 — SCENE_FMT_NAMES au validateur/producteur ;
//  le typage plein des args reste T7. evalFmt reste TOTALE : inconnu → 'na', jamais un throw.)

class DrawListError extends Error {
  constructor(m: string) { super(`draw-list : ${m}`); this.name = 'DrawListError'; }
}

/** clé canonique d'un sous-arbre foldable (CSE) — structurelle, jamais ambiguë :
 * `F<col>` feed, `B<dx>` ramp, `#<v>` const, `(op a b)`, `(~ a)`. */
type FoldKey = string;

/** un opérande de fold : colonne ou constante. */
type Operand = { c: number } | { v: number };

class Compiler {
  readonly steps: Step[] = [];
  private readonly cse = new Map<FoldKey, number>();
  private colNext: number;
  constructor(feeds: number) { this.colNext = feeds; }

  /** résout un ScenePV (validé) en DrawPV, en foldant le domaine strate (a). */
  resolve(pv: ScenePV, depth: number): DrawPV {
    if (depth > SCENE_VALUE_DEPTH_MAX) throw new DrawListError('valeur trop profonde (défense — le validateur borne déjà)');
    switch (pv.p) {
      case 'const': return pv.v === null ? { r: 'na' } : { r: 'num', v: pv.v };
      case 'str': return { r: 'str', v: pv.v };
      case 'color': return { r: 'color', v: pv.v };
      case 'token': return { r: 'token', t: pv.t };
      case 'dur': return { r: 'dur', ms: pv.ms };
      case 'span': return { r: 'span', bars: pv.bars };
      case 'screen': return { r: 'screen', f: pv.f };
      case 'self': return { r: 'self', f: pv.f };
      case 'bar': return { r: 'bar', dx: pv.dx };
      case 'lastBar': return { r: 'lastBar' };
      case 'feed': return { r: 'col', c: pv.col };
      case 'path': return { r: 'path', cmds: pv.cmds };
      case 'anchor': return { r: 'anchor', base: this.resolve(pv.base, depth + 1), dxPx: pv.dxPx };
      case 'coord': return {
        r: 'coord',
        x: pv.x === null ? null : this.resolve(pv.x, depth + 1),
        y: this.resolve(pv.y, depth + 1),
        space: pv.space,
        // T7.b — yAxis (statique, sans enfant PV) copié VERBATIM, spread conditionnel :
        // absent pour l'axe prix ⇒ DrawPV byte-identique au parent (invariant b2).
        ...(pv.yAxis ? { yAxis: pv.yAxis } : {}),
      };
      case 'pair': return { r: 'pair', a: this.resolve(pv.a, depth + 1), b: this.resolve(pv.b, depth + 1) };
      case 'per': return { r: 'per', vals: pv.vals.map((v) => this.resolve(v, depth + 1)) };
      case 'fmt':
        // le NOM est CLOS depuis T6 (SCENE_FMT_NAMES au validateur — un plan chargé ne porte
        // plus de nom hors catalogue ; typage plein des args = T7). evalFmt reste TOTALE.
        return { r: 'fmt', f: pv.f, args: pv.args.map((a) => this.resolve(a, depth + 1)) };
      case 'gen':
        // bar.isLast : émis `gen isLast` par le lowerer mais Model-déterminé (strate a).
        if (pv.g === 'isLast' && pv.args.length === 0) return { r: 'isLast' };
        return { r: 'gen', g: pv.g, args: pv.args.map((a) => this.resolve(a, depth + 1)) };
      case 'mod': case 'neg':
        return this.foldOrResidue(pv, depth);
    }
  }

  /** mod/neg : folde si l'arbre est CLOS sur le domaine strate (a) — colonne dérivée si
   * ≥ 1 feuille per-barre, scalaire si tout-const, résidu si lastBar-seul (petit arbre
   * scalaire consommateur-évalué) ou si ≥ 1 feuille strate (b). */
  private foldOrResidue(pv: ScenePV & ({ p: 'mod' } | { p: 'neg' }), depth: number): DrawPV {
    const probe = this.probeFoldable(pv, depth);
    if (probe === 'const') {
      const v = this.evalConst(pv);
      return Number.isFinite(v) ? { r: 'num', v } : { r: 'na' }; // na/±Inf const → na (règle totale)
    }
    if (probe === 'perBar') {
      // per-barre n-INDÉPENDANT : colonne dérivée (CSE)
      return { r: 'col', c: this.foldToCol(pv, depth) };
    }
    // 'residue' — arbre à feuille n-dépendante (lastBar/isLast : décision MESURÉE, cf.
    // en-tête COÛT) ou strate (b) : structure préservée, SOUS-arbres résolus (un fold
    // partiel imbriqué foldable ⇒ col via resolve). Un résidu strate-a pur (col/bar/
    // isLast/lastBar/const) reste évaluable per-barre par evalScalarPV.
    if (pv.p === 'neg') return { r: 'neg', a: this.resolve(pv.a, depth + 1) };
    return { r: 'mod', op: pv.op, a: this.resolve(pv.a, depth + 1), b: this.resolve(pv.b, depth + 1) };
  }

  /** classe un arbre : 'const' (tout const, foldé au compile), 'perBar' (≥1 feed/bar,
   * feuilles ⊆ {const, feed, bar} — n-indépendant ⇒ colonne, advance queue-seule),
   * 'residue' (feuille lastBar/isLast [n-dépendante] ou strate (b) — structure). */
  private probeFoldable(pv: ScenePV, depth: number): 'const' | 'perBar' | 'residue' {
    if (depth > SCENE_VALUE_DEPTH_MAX) throw new DrawListError('valeur trop profonde (défense)');
    switch (pv.p) {
      case 'const': return 'const'; // na const participe au fold (NaN IEEE)
      case 'feed': case 'bar': return 'perBar';
      case 'mod': {
        const a = this.probeFoldable(pv.a, depth + 1), b = this.probeFoldable(pv.b, depth + 1);
        if (a === 'residue' || b === 'residue') return 'residue';
        if (a === 'perBar' || b === 'perBar') return 'perBar';
        return 'const';
      }
      case 'neg': return this.probeFoldable(pv.a, depth + 1);
      default: return 'residue'; // lastBar, gen (isLast compris), screen, self, fmt, …
    }
  }

  /** évalue un arbre tout-const (IEEE f64, % ≡ det_fmod). */
  private evalConst(pv: ScenePV): number {
    if (pv.p === 'const') return pv.v === null ? NaN : pv.v;
    if (pv.p === 'neg') return -this.evalConst(pv.a);
    if (pv.p === 'mod') {
      const a = this.evalConst(pv.a), b = this.evalConst(pv.b);
      const op = pv.op;
      if (op === '+') return a + b;
      if (op === '-') return a - b;
      if (op === '*') return a * b;
      if (op === '/') return a / b;
      return a % b;
    }
    throw new DrawListError('fold const : feuille inattendue'); // inatteignable (probeFoldable a classé const)
  }

  /** folde un arbre per-barre (n-indépendant) en colonne dérivée (CSE par clé canonique). */
  private foldToCol(pv: ScenePV, depth: number): number {
    const key = this.foldKey(pv);
    const hit = this.cse.get(key);
    if (hit !== undefined) return hit;
    let col: number;
    switch (pv.p) {
      case 'feed': col = pv.col; break;
      case 'bar': {
        col = this.colNext++;
        this.steps.push({ kind: 'ramp', op: '+', aCol: -1, aV: 0, bCol: -1, bV: 0, dx: pv.dx, dst: col });
        break;
      }
      case 'neg': {
        const a = this.operand(pv.a, depth + 1);
        // INVARIANT : neg(const) est classé 'const' par probe ⇒ jamais foldToCol —
        // l'opérande d'un neg-colonne est TOUJOURS une colonne (bras const inexistant)
        if (!('c' in a)) throw new DrawListError('fold neg : opérande const (foldé au compile — inatteignable)');
        col = this.colNext++;
        this.steps.push({ kind: 'neg', op: '+', aCol: a.c, aV: 0, bCol: -1, bV: 0, dx: 0, dst: col });
        break;
      }
      case 'mod': {
        const a = this.operand(pv.a, depth + 1), b = this.operand(pv.b, depth + 1);
        // INVARIANT : const⊕const est classé 'const' par probe ⇒ ≥ 1 côté colonne ici
        if (!('c' in a) && !('c' in b)) throw new DrawListError('fold bin : deux opérandes const (foldé au compile — inatteignable)');
        col = this.colNext++;
        this.steps.push({
          kind: 'bin', op: pv.op,
          aCol: 'c' in a ? a.c : -1, aV: 'c' in a ? 0 : a.v,
          bCol: 'c' in b ? b.c : -1, bV: 'c' in b ? 0 : b.v,
          dx: 0, dst: col,
        });
        break;
      }
      default: throw new DrawListError('fold per-barre : feuille inattendue'); // inatteignable (probe)
    }
    this.cse.set(key, col);
    return col;
  }

  /** opérande d'une étape : constante (sous-arbre const foldé) ou colonne (sous-fold). */
  private operand(pv: ScenePV, depth: number): Operand {
    switch (pv.p) {
      case 'const': return { v: pv.v === null ? NaN : pv.v };
      case 'feed': return { c: pv.col };
      default: {
        const cls = this.probeFoldable(pv, depth);
        if (cls === 'const') return { v: this.evalConst(pv) };
        return { c: this.foldToCol(pv, depth) }; // perBar (residue impossible : l'arbre englobant est classé perBar)
      }
    }
  }

  private foldKey(pv: ScenePV): FoldKey {
    switch (pv.p) {
      case 'const': return `#${pv.v === null ? 'na' : pv.v}`;
      case 'feed': return `F${pv.col}`;
      case 'bar': return `B${pv.dx}`;
      case 'neg': return `(~ ${this.foldKey(pv.a)})`;
      case 'mod': return `(${pv.op} ${this.foldKey(pv.a)} ${this.foldKey(pv.b)})`;
      default: throw new DrawListError('clé de fold : feuille inattendue'); // inatteignable
    }
  }
}

/** T6R.c c2.a — prims à STREAM HOMOGÈNE batchables per-instance au pack (shapes/rect →
 * 'shape' stride 9, line → 'seg' stride 6). SOURCE UNIQUE du prédicat de batch :
 * le merge (scene-pack) ET la dé-classification alphaOnly (compile, ci-dessous) le
 * partagent — un drift ferait diverger la route overlay du fold pack. */
export const EPH_BATCH_PRIMS: ReadonlySet<string> = new Set(['dot', 'circle', 'ring', 'square', 'triangle', 'poly', 'rect', 'line']);

/** vrai ssi le DrawPV contient ≥ 1 feuille per-barre (col/bar/isLast) — la classe §7.2. */
export function drawPVPerBar(v: DrawPV): boolean {
  switch (v.r) {
    case 'col': case 'bar': case 'isLast': return true;
    case 'anchor': return drawPVPerBar(v.base);
    case 'coord': return (v.x !== null && drawPVPerBar(v.x)) || drawPVPerBar(v.y);
    case 'pair': return drawPVPerBar(v.a) || drawPVPerBar(v.b);
    case 'mod': return drawPVPerBar(v.a) || drawPVPerBar(v.b);
    case 'neg': return drawPVPerBar(v.a);
    case 'per': return v.vals.some(drawPVPerBar);
    case 'gen': case 'fmt': return v.args.some(drawPVPerBar);
    default: return false;
  }
}

/** T7.b b3b — vrai ssi le DrawPV porte ≥ 1 coord d'axe SOUS-PANE (yAxis {a:'pane'}) : le
 * signal d'extension du clip (rendu SOUS le plot prix). volume (yAxis {a:'vol'}) N'Y compte
 * PAS — sa bande vit dans le rect prix (aucune extension). Coord au top / paire (segment) /
 * per (repeat) ; l'axe vit sur le coord, pas sous mod/neg (interdit par le validateur). */
export function drawPVUsesSubPane(v: DrawPV): boolean {
  switch (v.r) {
    case 'coord': return v.yAxis?.a === 'pane';
    case 'pair': return drawPVUsesSubPane(v.a) || drawPVUsesSubPane(v.b);
    case 'per': return v.vals.some(drawPVUsesSubPane);
    default: return false;
  }
}

/** T7.b b3b — vrai ssi le PROGRAMME porte ≥ 1 coord d'axe sous-pane dans ses nœuds (le
 * signal d'extension du clip, calculé 1× au compile). Les coords vivent en position `at`
 * des props ; pools/events sont un edge (ephemerals sur sous-pane) documenté-clippé v1. */
export function programUsesSubPane(prog: DrawProgram): boolean {
  return prog.nodes.some((nd) => { for (const k in nd.props) if (drawPVUsesSubPane(nd.props[k])) return true; return false; });
}

/** T7.b b3 (purge A-r1) — vrai ssi le DrawPV porte ≥ 1 coord d'axe NON-PRIX (vol OU pane) :
 * ces coords sont PIXEL-BAKÉS et dépendent du domaine hôte (maxV / bande de pane) ⇒ le repack
 * gate doit les RE-PROJETER quand le domaine change (comparaison du fingerprint yAxisFp),
 * sans quoi ils restent périmés (viewEq = prix seul ne le voit pas ; A-r1 MEDIUM). */
export function drawPVUsesNonPriceAxis(v: DrawPV): boolean {
  switch (v.r) {
    case 'coord': return v.yAxis !== undefined;
    case 'pair': return drawPVUsesNonPriceAxis(v.a) || drawPVUsesNonPriceAxis(v.b);
    case 'per': return v.vals.some(drawPVUsesNonPriceAxis);
    default: return false;
  }
}
export function programUsesNonPriceAxis(prog: DrawProgram): boolean {
  return prog.nodes.some((nd) => { for (const k in nd.props) if (drawPVUsesNonPriceAxis(nd.props[k])) return true; return false; });
}

/** compile un ScenePlan VALIDÉ en programme de matérialisation. Fail-closed (throw) sur
 * les incohérences que la validation de forme ne porte pas (défense pré-T6). */
export function compileDrawProgram(plan: ScenePlan): DrawProgram {
  if (plan.v !== 'scene-plan-v1') throw new DrawListError(`version de plan « ${plan.v} » inconnue`);
  if (plan.nodes.length > MAX_SCENE_OPS) throw new DrawListError(`${plan.nodes.length} nœuds > ${MAX_SCENE_OPS}`);
  const c = new Compiler(plan.feeds);
  const nodes: DrawNode[] = [];
  let templateInstances = 0;
  // cohérence per/repeat (AMENDEMENT T3.c — la couture réelle a montré que le check
  // initial « per exige count SUR LE nœud » visait une forme que le producteur n'émet
  // JAMAIS : l'as-built T2 met le count sur l'ANCÊTRE repeat et niche les per À TOUTE
  // position de valeur [coord.y, args…] — la classe « vérifier au branchement réel »
  // de T2.b/B16) : l'invariant VRAI = per.vals.length === PRODUIT des counts des
  // repeat ancêtres (row-major) ; un per HORS repeat = forge, fail-closed.
  const rowsOf = (idx: number): number => {
    // V2-r1 (HIGH A-r1) : les rangées des props PROPRES d'un repeat incluent SON count
    // — miroir EXACT du modèle du validateur (draw.ts, boucle nodes : m = mult[parent] ×
    // count — réf symbolique, B-r3) et du producteur (per à vals ≡ count). Avant V2 aucun
    // per ne vivait sur les props d'un repeat (props:{} toujours) : la divergence
    // ancêtres-seuls était latente ; V2 l'ouvrait ⇒ un plan LÉGAL auto-certifié jetait
    // ici (« per hors repeat »). Le packer lit ce per à row=0 (rangée-0, consigné).
    const self = plan.nodes[idx];
    let rows = self.t === 'repeat' && self.count !== null ? self.count : 1;
    let p = self.parent;
    while (p >= 0) {
      const g = plan.nodes[p];
      if (g.t === 'repeat' && g.count !== null) rows *= g.count;
      p = g.parent;
    }
    return rows;
  };
  const checkPer = (v: ScenePV, rows: number, where: string): void => {
    switch (v.p) {
      case 'per':
        if (rows <= 1) throw new DrawListError(`${where} : per hors repeat (forge)`);
        if (v.vals.length !== rows) throw new DrawListError(`${where} : per ${v.vals.length} vals ≠ rangées de repeat ${rows}`);
        for (const el of v.vals) checkPer(el, rows, where);
        return;
      case 'anchor': checkPer(v.base, rows, where); return;
      case 'coord': if (v.x) checkPer(v.x, rows, where); checkPer(v.y, rows, where); return;
      case 'pair': checkPer(v.a, rows, where); checkPer(v.b, rows, where); return;
      case 'mod': checkPer(v.a, rows, where); checkPer(v.b, rows, where); return;
      case 'neg': checkPer(v.a, rows, where); return;
      case 'gen': case 'fmt': for (const a of v.args) checkPer(a, rows, where); return;
      default: return;
    }
  };
  for (let i = 0; i < plan.nodes.length; i++) {
    const sn: SceneNode = plan.nodes[i];
    const count = sn.count;
    const rows = rowsOf(i);
    const props: Record<string, DrawPV> = Object.create(null) as Record<string, DrawPV>;
    // itération en ordre de clé TRIÉ (le comparateur JCS — code-unit) : l'allocation des
    // colonnes dérivées devient indépendante de l'ordre d'INSERTION du plan source (objet
    // du lowerer en live-preview vs JSON.parse des octets JCS du pack : MÊME draw-list).
    for (const k of Object.keys(sn.props).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const v = sn.props[k];
      checkPer(v, rows, `nodes[${i}].props.${k}`);
      props[k] = c.resolve(v, 0);
    }
    if (sn.key) checkPer(sn.key, rows, `nodes[${i}].key`);
    if (sn.when) checkPer(sn.when, rows, `nodes[${i}].when`);
    const key = sn.key === null ? null : c.resolve(sn.key, 0);
    const when = sn.when === null ? null : c.resolve(sn.when, 0);
    const perBar =
      Object.values(props).some(drawPVPerBar) ||
      (key !== null && drawPVPerBar(key)) ||
      (when !== null && drawPVPerBar(when));
    templateInstances += count ?? 1;
    nodes.push({ op: i, t: sn.t, parent: sn.parent, perBar, key, when, count, props });
  }
  if (templateInstances > MAX_SCENE_INSTANCES) {
    throw new DrawListError(`${templateInstances} instances template > ${MAX_SCENE_INSTANCES}`);
  }
  // templates éphémères (T4.b) : racines = prims de pool + cibles {a:'nodes'} (events
  // ET ambient) ; clôture DESCENDANTE par parent (un group d'action inclut ses enfants).
  const ephemeralOps = new Set<number>();
  for (const p of plan.pools) ephemeralOps.add(p.prim);
  const addNodesOf = (a: SceneAction): void => { if (a.a === 'nodes') for (const nIdx of a.nodes) ephemeralOps.add(nIdx); };
  for (const ev of plan.events) for (const a of ev.do) addNodesOf(a);
  for (const a of plan.ambient) addNodesOf(a);
  // T6R.d d1 — GARDE cible×kind des effets (fail-closed, jamais silencieux) : un effet
  // à cible STATIQUE (key) dont le canal (EFFECT_CH) n'est transportable sur AUCUN
  // kernel du nœud visé est un plan REJETÉ au compile (le drop runtime r6-A « slot
  // libéré » ne couvre plus que les cibles DYNAMIQUES — hit au fire, pane, scene).
  // Une key INCONNUE est rejetée pareil (un typo = un effet mort silencieux sinon).
  // T7.f.1 (#11) — une cible CONTENEUR (group/repeat, pas de kernel propre) se RÉSOUT à
  // ses prims FEUILLES DESCENDANTES : la garde juge les feuilles (≥1 kernel supporte le
  // canal ⇒ OK — le runtime arme celles-là via keyOps, KCH droppe les hors-support
  // per-draw [overlay r6-A] ; AUCUNE ne supporte ⇒ rejet, comme un prim direct). Un
  // conteneur VIDE (0 prim descendant) reste SKIPPÉ-consigné — cible bénigne, keyOps ne
  // résout AUCUN op au fire (non-régression : le monde d'avant #11, jamais une erreur).
  for (const a of [...plan.events.flatMap((ev) => ev.do), ...plan.ambient]) {
    if (a.a !== 'effect' || a.fx === 'flash') continue;
    const ch = EFFECT_CH[a.fx as keyof typeof EFFECT_CH];
    if (ch === undefined) continue; // fx inconnu : borné ailleurs (frontière/runtime)
    const tg = a.target;
    if (!tg || tg.p !== 'str') continue; // cible dynamique (hit/pane/scene) : r6-A reste la défense
    const targets = nodes.filter((nd) => nd.key && nd.key.r === 'str' && nd.key.v === tg.v);
    if (targets.length === 0) {
      throw new DrawListError(`effet '${a.fx}' : cible '${tg.v}' inconnue (aucun nœud à cette key)`);
    }
    const judged = targets.flatMap((nd) =>
      TAG_KERNELS[nd.t] !== undefined ? [nd] : descendantPrimOps(nd.op, nodes).map((op) => nodes[op]));
    if (judged.length === 0) continue; // conteneur(s) VIDE(s) seul(s) : skippé-consigné (T7.f.1 — bénin)
    const ok = judged.some((nd) => TAG_KERNELS[nd.t]!.some((k) => KCH[k].has(ch)));
    if (!ok) {
      const tags = [...new Set(judged.map((nd) => nd.t))].join('/');
      throw new DrawListError(`effet '${a.fx}' sur '${tg.v}' (${tags}) : canal hors-kernel — cible×kind invalide (KCH)`);
    }
  }
  for (let i = 0; i < plan.nodes.length; i++) {
    if (plan.nodes[i].parent >= 0 && ephemeralOps.has(plan.nodes[i].parent)) ephemeralOps.add(i); // parents < i : une passe suffit
  }
  // T4.c — dépendances d'état par nœud (classes §7.2). PROPRE : un enfant hérite des
  // deps de ses ANCÊTRES conteneurs (groupFx lit opacity/rotate/scale/at du parent au
  // pack) ; alphaOnly = l'unique lecture d'état du nœud (héritage compris) est
  // `opacity: {r:'self', f:'opacity'}` nue au niveau nœud.
  const stateDeps: DrawProgram['stateDeps'] = [];
  const ownDeps = nodes.map((nd) => {
    const acc = { hover: false, self: new Set<string>() };
    for (const v of Object.values(nd.props)) pvStateDeps(v, acc);
    if (nd.key) pvStateDeps(nd.key, acc);
    if (nd.when) pvStateDeps(nd.when, acc);
    const op = nd.props.opacity;
    const opacityIsBareSelfOpacity = op !== undefined && op.r === 'self' && op.f === 'opacity';
    // alphaOnly ssi : opacité = self.opacity NUE, et AUCUNE autre lecture d'état
    const others = { hover: false, self: new Set<string>() };
    for (const [k, v] of Object.entries(nd.props)) { if (k !== 'opacity') pvStateDeps(v, others); }
    if (nd.key) pvStateDeps(nd.key, others);
    if (nd.when) pvStateDeps(nd.when, others);
    return { acc, alphaOnly: opacityIsBareSelfOpacity && !others.hover && others.self.size === 0 };
  });
  for (let i = 0; i < nodes.length; i++) {
    let hover = ownDeps[i].acc.hover;
    const selfF = new Set(ownDeps[i].acc.self);
    let alphaOnly = ownDeps[i].alphaOnly;
    let p = nodes[i].parent;
    while (p >= 0) {
      if (ownDeps[p].acc.hover) hover = true;
      if (ownDeps[p].acc.self.size) { for (const f of ownDeps[p].acc.self) selfF.add(f); alphaOnly = false; } // l'état d'un ancêtre passe par groupFx (couleurs) — jamais routable alpha
      p = nodes[p].parent;
    }
    stateDeps.push({ hover, selfFields: [...selfF].sort(), alphaOnly });
  }
  const anim = extractSceneAnim(nodes);
  // T6R.c c2.a — SOURCE UNIQUE de la route alpha × batch : un nœud ÉPHÉMÈRE BATCHABLE
  // (prim à stream homogène, sans programme d'animation — le prédicat EXACT du merge
  // scene-pack, EPH_BATCH_PRIMS partagé) perd la route alphaOnly À LA COMPILE :
  // l'uniforme alphaMul per-draw ne peut pas porter N opacités — l'opacité se FOLD
  // per-instance aux couleurs, et l'overlay route un set self.opacity vers le REPACK
  // (le chemin in-place resterait GELÉ sur un draw batché — le trou attrapé par IV-14).
  // c2.b/c2.c : le prédicat COMPLET du batch éphémère, calculé UNE fois — LA source
  // unique (dé-classification ci-dessous, site ephBatch du pack, loi du settle overlay).
  const ephBatchOps = new Set<number>();
  for (const i of ephemeralOps) {
    if (EPH_BATCH_PRIMS.has(nodes[i].t) && ephBatchAnimOK(anim[i])) ephBatchOps.add(i);
  }
  for (let i = 0; i < nodes.length; i++) {
    if (!stateDeps[i].alphaOnly) continue;
    // c2.b : la borne anim du batch DEVIENT ephBatchAnimOK (les courbes finies pures
    // batchent — l'horloge per-instance voyage en t0s ; spring/hold/périodiques/pre
    // restent solo per-row, leur route alphaOnly INTACTE).
    if (ephBatchOps.has(i)) {
      stateDeps[i] = { ...stateDeps[i], alphaOnly: false };
    }
  }
  return {
    planVer: plan.v,
    feeds: plan.feeds,
    colCount: plan.feeds + c.steps.length,
    steps: c.steps,
    nodes,
    events: plan.events,
    pools: plan.pools,
    ambient: plan.ambient,
    budgets: plan.budgets,
    templateInstances,
    ephemeralOps,
    ephBatchOps,
    stateDeps,
    anim,
  };
}

// ── §3 — la matérialisation (full + advance O(Δ), zéro-alloc steady) ────────

function runStep(s: Step, cols: Array<FeedCol>, i0: number, i1: number): void {
  const out = cols[s.dst];
  switch (s.kind) {
    case 'ramp': { const out64 = out as Float64Array; const dx = s.dx; for (let i = i0; i < i1; i++) out64[i] = i + dx; return; }
    case 'neg': { const a = cols[s.aCol]; for (let i = i0; i < i1; i++) out[i] = -a[i]; return; } // aCol ≥ 0 par invariant compile
    case 'bin': {
      // par invariant compile (fold bin) : ≥ 1 côté colonne — le bras const⊕const
      // n'existe PAS (tout-const est foldé scalaire au compile, jamais une étape)
      const aC = s.aCol >= 0 ? cols[s.aCol] : null;
      const bC = s.bCol >= 0 ? cols[s.bCol] : null;
      const aV = s.aV;
      const bV = s.bV;
      switch (s.op) {
        case '+':
          if (aC && bC) for (let i = i0; i < i1; i++) out[i] = aC[i] + bC[i];
          else if (aC) for (let i = i0; i < i1; i++) out[i] = aC[i] + bV;
          else if (bC) for (let i = i0; i < i1; i++) out[i] = aV + bC[i];
          return;
        case '-':
          if (aC && bC) for (let i = i0; i < i1; i++) out[i] = aC[i] - bC[i];
          else if (aC) for (let i = i0; i < i1; i++) out[i] = aC[i] - bV;
          else if (bC) for (let i = i0; i < i1; i++) out[i] = aV - bC[i];
          return;
        case '*':
          if (aC && bC) for (let i = i0; i < i1; i++) out[i] = aC[i] * bC[i];
          else if (aC) for (let i = i0; i < i1; i++) out[i] = aC[i] * bV;
          else if (bC) for (let i = i0; i < i1; i++) out[i] = aV * bC[i];
          return;
        case '/':
          if (aC && bC) for (let i = i0; i < i1; i++) out[i] = aC[i] / bC[i];
          else if (aC) for (let i = i0; i < i1; i++) out[i] = aC[i] / bV;
          else if (bC) for (let i = i0; i < i1; i++) out[i] = aV / bC[i];
          return;
        case '%': // ≡ det_fmod bit-à-bit (précédent dag.ts:226)
          if (aC && bC) for (let i = i0; i < i1; i++) out[i] = aC[i] % bC[i];
          else if (aC) for (let i = i0; i < i1; i++) out[i] = aC[i] % bV;
          else if (bC) for (let i = i0; i < i1; i++) out[i] = aV % bC[i];
          return;
      }
    }
  }
}

function checkFeeds(prog: DrawProgram, feeds: readonly FeedCol[], n: number): void {
  if (feeds.length !== prog.feeds) throw new DrawListError(`${feeds.length} colonnes feed ≠ plan.feeds (${prog.feeds})`);
  for (let k = 0; k < feeds.length; k++) {
    if (feeds[k].length < n) throw new DrawListError(`feed[${k}] : ${feeds[k].length} barres < n (${n})`);
  }
}

function growPow2(len: number): number {
  let cap = 8;
  while (cap < len) cap *= 2;
  return cap;
}

/** matérialise le plan compilé sur n barres. `feeds` = les colonnes MAÎTRES f64 du sink
 * 'feed' (readSinks — vues zéro-copie, JAMAIS copiées : cols[0..feeds) = ces tableaux). */
export function materializeDrawScene(prog: DrawProgram, feeds: readonly FeedCol[], n: number): DrawScene {
  if (!Number.isInteger(n) || n < 0) throw new DrawListError(`n invalide (${n})`);
  checkFeeds(prog, feeds, n);
  const cols: Array<FeedCol> = new Array(prog.colCount) as Array<FeedCol>;
  for (let k = 0; k < prog.feeds; k++) cols[k] = feeds[k];
  for (const s of prog.steps) cols[s.dst] = new Float64Array(growPow2(n));
  for (const s of prog.steps) runStep(s, cols, 0, n);
  return { prog, n, lastBar: n - 1, cols };
}

/** avance la scène à n2 barres (n2 ≥ n) : queue [n, n2) SEULE — toute étape est
 * pointwise-en-i n-indépendante par construction (le domaine de fold exclut lastBar/
 * isLast — décision mesurée, cf. en-tête COÛT). Les feeds sont RE-LIÉS (une croissance
 * de mémoire WASM invalide les vues readSinks) — jamais copiés. Zéro allocation sous
 * capacité (grow-only 2^k). */
export function advanceDrawScene(scene: DrawScene, feeds: readonly FeedCol[], n2: number): void {
  const prog = scene.prog;
  if (!Number.isInteger(n2) || n2 < scene.n) throw new DrawListError(`advance : n2 (${n2}) < n (${scene.n})`);
  checkFeeds(prog, feeds, n2);
  const cols = scene.cols;
  for (let k = 0; k < prog.feeds; k++) cols[k] = feeds[k];
  const n0 = scene.n;
  for (const s of prog.steps) {
    let col = cols[s.dst];
    if (col.length < n2) {
      const grown = new Float64Array(growPow2(n2));
      grown.set(col);
      cols[s.dst] = grown;
      col = grown;
    }
    runStep(s, cols, n0, n2);
  }
  scene.n = n2;
  scene.lastBar = n2 - 1;
}

// ── §4 — l'évaluation scalaire partagée (résidus lastBar, encodeur ⇄ renderer) ──

/** évalue un DrawPV SCALAIRE strate (a) contre la scène (num/na/lastBar/col@i/bar@i/
 * isLast@i, mod/neg clos dessus). TOTALE (T6R.a, registre §6ter items 1+3) : `i` = barre
 * (−1 = contexte statique : col/bar/isLast y rendent na — la frontière staticPosPV
 * producteur⇄validateur reste la ligne AVANT, ceci est la défense en profondeur) ; un
 * résidu de classe non scalaire (strate b / forge) rend na aussi — le paint ne throw
 * JAMAIS, na = mort-visible via LA règle totale na/±Inf → null (draw-list-v1).
 * Consommé par l'encodeur (eager) et le renderer (lazy) — UNE arithmétique. */
export function evalScalarPV(v: DrawPV, scene: DrawScene, i: number): number | null {
  const raw = evalScalarRaw(v, scene, i);
  return Number.isFinite(raw) ? raw : null;
}

function evalScalarRaw(v: DrawPV, scene: DrawScene, i: number): number {
  switch (v.r) {
    case 'num': return v.v;
    case 'na': return NaN;
    case 'lastBar': return scene.lastBar;
    case 'col': {
      if (i < 0) return NaN; // contexte statique — na (T6R.a)
      const col = scene.cols[v.c];
      return col === undefined ? NaN : col[i]; // col forgé hors-plage → na (i hors-borne : undefined → non-fini → null)
    }
    case 'bar':
      if (i < 0) return NaN; // contexte statique — na (T6R.a)
      return i + v.dx;
    case 'isLast':
      if (i < 0) return NaN; // contexte statique — na (T6R.a)
      return i === scene.lastBar ? 1 : 0;
    case 'neg': return -evalScalarRaw(v.a, scene, i);
    case 'mod': {
      const a = evalScalarRaw(v.a, scene, i), b = evalScalarRaw(v.b, scene, i);
      const op = v.op;
      if (op === '+') return a + b;
      if (op === '-') return a - b;
      if (op === '*') return a * b;
      if (op === '/') return a / b;
      return a % b; // % ≡ det_fmod (précédent dag.ts:226)
    }
    default: return NaN; // classe non scalaire (strate b / forge de classe) — na, total au paint (T6R.a)
  }
}

// ── §5 — fmt.* : LA routine d'étiquette épinglée v1 ─────────────────────────
//
// PREMIÈRE implémentation runtime du catalogue fmt de l'inférence (infer.ts NAMESPACES.fmt
// — jusqu'ici typé sans évaluateur : le plan d'ANALYSE ne calcule jamais de string).
// ÉPINGLÉE v1 (statut A12/fmt.* du design — versionnée avec DRAW_LIST_VER, toute
// évolution = bump) : déterministe cross-plateforme par construction — uniquement des
// routines spec-ECMA (Number::toString shortest round-trip, toFixed, getters Date UTC),
// AUCUNE locale, AUCUN Intl. na/±Inf → 'na' (miroir de la règle totale des colonnes).
//   num(v, digits?) : digits absent → décimal shortest round-trip ; digits d (entier
//                     0..20, clampé) → toFixed(d). -0 → '0'.
//   price(v)        : toFixed(2) (v1 — la précision par-instrument est un raffinement T6+).
//   pct(v)          : v RATIO → (v×100).toFixed(1) + '%'.
//   time(v, pat?)   : v epoch MS UTC ; motif par défaut 'YYYY-MM-DD HH:mm' ; jetons
//                     YYYY/MM/DD/HH/mm/ss (littéraux hors-jeton verbatim).
//   cat(…parts)     : concaténation — nombres par la règle num-shortest, strings verbatim.
//   <inconnu>(…)    : TOTALE, jamais un throw au paint — rendu 'na' (mort-visible). Depuis
//                     T6 le catalogue est CLOS (SCENE_FMT_NAMES : validateur + producteur) —
//                     ce bras est inatteignable pour un plan validé ; le typage plein = T7.

function fmtShortest(v: number): string {
  if (!Number.isFinite(v)) return 'na';
  if (Object.is(v, -0)) return '0';
  return String(v);
}

function pad2(v: number): string { return v < 10 ? `0${v}` : String(v); }

/** évalue une étiquette fmt.<f> épinglée sur des arguments RÉSOLUS (number|string|null). */
export function evalFmt(f: string, args: ReadonlyArray<number | string | null>): string {
  const numArg = (k: number): number | null => {
    const a = args[k];
    return typeof a === 'number' && Number.isFinite(a) ? a : null;
  };
  switch (f) {
    case 'num': {
      const v = numArg(0);
      if (v === null) return 'na';
      const d = numArg(1);
      if (d === null) return fmtShortest(v);
      const dd = Math.min(20, Math.max(0, Math.trunc(d)));
      return v.toFixed(dd);
    }
    case 'price': {
      const v = numArg(0);
      return v === null ? 'na' : v.toFixed(2);
    }
    case 'pct': {
      const v = numArg(0);
      return v === null ? 'na' : `${(v * 100).toFixed(1)}%`;
    }
    // U-D1.d (units §6) : valeur + symbole d'unité, espacement SI (une espace — le précédent
    // `fmtVolCompact` « 1,2 M » du même moteur de rendu). Le symbole arrive ÉPINGLÉ du plan
    // (matérialisé du tag à la compile, draw.ts) : `evalFmt` ne connaît AUCUN système de kinds.
    // TOTALE comme ses voisines : valeur non finie → 'na' ; symbole absent ou non-string
    // (plan forgé, ou tag indisponible à la compile) → la valeur NUE, jamais un throw.
    case 'meas': {
      const v = numArg(0);
      if (v === null) return 'na';
      const sym = typeof args[1] === 'string' ? (args[1] as string) : '';
      return sym ? `${fmtShortest(v)} ${sym}` : fmtShortest(v);
    }
    case 'time': {
      const v = numArg(0);
      if (v === null) return 'na';
      const pat = typeof args[1] === 'string' ? (args[1] as string) : 'YYYY-MM-DD HH:mm';
      const d = new Date(v);
      if (!Number.isFinite(d.getTime())) return 'na'; // epoch hors bornes Date (±8.64e15)
      return pat
        .replace(/YYYY/g, String(d.getUTCFullYear()).padStart(4, '0'))
        .replace(/MM/g, pad2(d.getUTCMonth() + 1))
        .replace(/DD/g, pad2(d.getUTCDate()))
        .replace(/HH/g, pad2(d.getUTCHours()))
        .replace(/mm/g, pad2(d.getUTCMinutes()))
        .replace(/ss/g, pad2(d.getUTCSeconds()));
    }
    case 'cat': {
      let out = '';
      for (const a of args) {
        if (typeof a === 'string') out += a;
        else if (typeof a === 'number') out += fmtShortest(a);
        else out += 'na';
      }
      return out;
    }
    default:
      // T6 : le catalogue fmt est CLOS au validateur (SCENE_FMT_NAMES) — un nom inconnu ne
      // franchit plus la frontière du plan. La routine reste TOTALE (jamais un throw au
      // paint) mais le rendu est na, plus le cat-neutre ouvert de l'as-built T2 (fmt.p2).
      return 'na';
  }
}

// ── §6 — l'encodeur canonique (JCS — la discipline du plan/pack) ────────────

/** JCS local (miroir de draw.ts/manifest.ts — un test épingle l'équivalence tri-couches) :
 * clés triées, -0→0, non-finis INTERDITS (les colonnes passent par null AVANT). */
function jcs(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    const n = value as number;
    if (!Number.isFinite(n)) throw new DrawListError('encodeur : nombre non fini (na = null en amont)');
    return Object.is(n, -0) ? '0' : String(n);
  }
  if (t === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(jcs).join(',') + ']';
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + jcs(obj[k])).join(',') + '}';
  }
  throw new DrawListError(`encodeur : valeur non sérialisable (${t})`);
}

/** LA forme canonique du draw-list ABSOLU f(Model) — l'artefact d'oracle/goldens/rejeu
 * (display §7.1 : encodage épinglé + versionné ; §7.4 [DiffAbsolute] : l'oracle porte
 * l'absolu, jamais la séquence de diffs). Colonnes : chaque cellule finie s'émet nombre,
 * na/±Inf s'émet null (règle totale). Les nœuds portent leurs DrawPV résolus (résidus
 * strate-b SYMBOLIQUES — §4.5) ; events/pools/ambient verbatim (T4/T5) ; hors chemin
 * chaud (tests/rejeu — le renderer consomme scene directement). */
export function encodeDrawList(scene: DrawScene): string {
  const { prog, n } = scene;
  const cols: Array<Array<number | null>> = new Array(prog.colCount) as Array<Array<number | null>>;
  for (let k = 0; k < prog.colCount; k++) {
    const src = scene.cols[k];
    const out = new Array<number | null>(n);
    for (let i = 0; i < n; i++) {
      const v = src[i];
      out[i] = Number.isFinite(v) ? v : null;
    }
    cols[k] = out;
  }
  return jcs({
    v: DRAW_LIST_VER,
    plan: prog.planVer,
    n,
    lastBar: scene.lastBar,
    feeds: prog.feeds,
    budgets: prog.budgets,
    nodes: prog.nodes,
    events: prog.events,
    pools: prog.pools,
    ambient: prog.ambient,
    cols,
  });
}
