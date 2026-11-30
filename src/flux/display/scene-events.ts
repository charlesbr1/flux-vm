// src/flux/display/scene-events.ts — P3-T4.a : le PICKING scène + le RUNTIME de dispatch
// des événements canvas (DESIGN-flux-scene-events.md — la table des 7 verbes gelés).
//
// ── PICKING : pick ≡ paint ──────────────────────────────────────────────────
// Le hit-test opère sur les SceneDraw PACKÉS (les octets mêmes du GPU), en px logiques,
// via le MÊME vp que le paint (space:'data' ⇒ cx = sx·x + tx, cy = sy·y + ty — la formule
// verbatim du vs WGSL) : jamais une seconde résolution de géométrie, zéro divergence
// pick/pixels possible. Les SDF sont ceux du fs (scene.wgsl.ts), recalculés en f64 —
// l'écart possible au bord est sous-ULP-f32, jamais visible à l'échelle du px.
//
//   frontière ÉPINGLÉE : hit ⇔ (fill.a > 0 ∧ d ≤ 0) ∨ (stroke.a > 0 ∧ sw > 0 ∧ |d| ≤ sw/2)
//   — la feather AA (±0,5 px) est EXCLUE. Invisible (alphas packés 0, opacité du nœud
//   déjà foldée dans les couleurs) = non pickable. Ordre = painter's INVERSÉ (draws du
//   dernier au premier, instances de la dernière à la première) — le pixel du dessus gagne.
//
// TIER det-math : zéro transcendantal — triangle/n-gon par DISTANCE AU POLYGONE CONVEXE
// (sommets via detCos/detSin, n ≤ POLY_N_MAX), Math.sqrt licite (IEEE-exact). Le repère
// local d'une instance tournée = R(−rot)·(px − centre) (le quad tourne, le fs garde le
// repère de la forme — l'inverse exact du vs).
//
// ── DISPATCH : la machine d'état pointeur (pure, injectable) ────────────────
// Le runtime ne touche AUCUN DOM : le mount lui forge les événements locaux (px logiques
// du pane) ; `process()` — appelé UNE fois par frame rAF coalescée — résout la machine
// (enter/exit du pane, hover d'instance, click-tap ≤ TAP_PX, drag capturé, move, wheel)
// en FIRES des événements DÉCLARÉS par le plan (events[] du DrawProgram). Ordre d'émission
// ÉPINGLÉ par frame : enter → exit → hover → move → drag → discrets (click/wheel, ordre
// d'arrivée). L'état de survol (per-instance) vit ici — T4.b le lit pour le pack.
//
// Arbitrage drag-prim vs pan-chart (idiome du repo — « claimed by a CAPTURE-phase
// pointerdown », chart/index.ts) : pointerDown() rend TRUE ssi la scène déclare ≥ 1
// `on drag` ET le down hit-teste une instance pickable — le mount stopPropagation
// alors (jamais preventDefault) ; tout autre press traverse intact.
//
// Couche : display (T4) — importe draw-list (types + résolution conteneur→feuilles
// T7.f.1)/scene-pack (types) + det-math (T2-lib).

import type { DrawProgram, DrawScene, DrawPV } from './draw-list.ts';
import { TAG_KERNELS, descendantPrimOps } from './draw-list.ts'; // T7.f.1 (#11) — résolution de cible conteneur→feuilles
import type { ScenePV } from '../lang/draw.ts';
import type { SceneDraw, SceneViewBox, ScenePresentation, EphemeralPack } from './scene-pack.ts';
import { SPAWN_POOL_CAP } from '../lang/limits.ts';
import { detCos, detSin } from '../../indicators/lib/det-math.ts';
import { easeFnByName } from './scene-anim.ts';
import { SCENE_SHAPE_INST_FLOATS, SCENE_SEG_INST_FLOATS, SCENE_MESH_INST_FLOATS } from '../../chart-3d/webgpu/pipeline-descriptors.ts';   // stride per-instance : source unique (le pick DÉRIVE du layout GPU)

/** seuil de TAP/drag en px logiques — la constante du pan-zoom widget (« Grab-drag pans
 * after a 4px threshold ») : nos click/drag et le pan du chart basculent au MÊME point. */
export const TAP_PX = 4;

// ── §1 — géométrie de pick (les SDF du fs, f64) ─────────────────────────────

/** distance signée à un POLYGONE CONVEXE (sommets ordonnés, winding-agnostique —
 * intérieur ⇔ le point est du même côté de toutes les arêtes) : min des distances
 * point-segment, signe par le test de côté. Exact pour triangle/n-gon réguliers. */
function sdConvexPoly(lx: number, ly: number, vx: readonly number[], vy: readonly number[]): number {
  const n = vx.length;
  let dMin = Infinity;
  let pos = false, neg = false;
  for (let k = 0; k < n; k++) {
    const x0 = vx[k], y0 = vy[k];
    const j = k + 1 === n ? 0 : k + 1;
    const ex = vx[j] - x0, ey = vy[j] - y0;
    const wx = lx - x0, wy = ly - y0;
    const cross = ex * wy - ey * wx;
    if (cross > 0) pos = true;
    else if (cross < 0) neg = true;
    const ll = ex * ex + ey * ey;
    const t = ll > 0 ? Math.max(0, Math.min(1, (wx * ex + wy * ey) / ll)) : 0;
    const qx = wx - ex * t, qy = wy - ey * t;
    const dd = Math.sqrt(qx * qx + qy * qy);
    if (dd < dMin) dMin = dd;
  }
  return pos && neg ? dMin : -dMin;
}

const SQRT3_2 = Math.sqrt(3) / 2;

/** SDF du kind de shape (verbatim fs SCENE_SHAPE — repère local, y-bas écran).
 * kind 3 (triangle équilatéral, pointe HAUT écran, circumradius hw) et kind 4 (n-gon
 * régulier, circumradius hw, sommet vers +y écran) passent par le polygone exact. */
export function sdShape(kind: 0 | 1 | 2 | 3 | 4, lx: number, ly: number, hw: number, hh: number, param: number): number {
  switch (kind) {
    case 0: return Math.sqrt(lx * lx + ly * ly) - hw; // disc
    case 1: { // annulus : max(|p|−r, inner−|p|)
      const r = Math.sqrt(lx * lx + ly * ly);
      return Math.max(r - hw, param - r);
    }
    case 2: { // round box (iq) — rad clampé comme au packer/fs
      const rad = Math.max(0, Math.min(param, Math.min(hw, hh)));
      const qx = Math.abs(lx) - hw + rad, qy = Math.abs(ly) - hh + rad;
      const mx = Math.max(qx, 0), my = Math.max(qy, 0);
      return Math.sqrt(mx * mx + my * my) + Math.min(Math.max(qx, qy), 0) - rad;
    }
    case 3: { // triangle équilatéral — circumradius hw, pointe HAUT (y-bas écran)
      const R = hw;
      return sdConvexPoly(lx, ly, [0, R * SQRT3_2, -R * SQRT3_2], [-R, R / 2, R / 2]);
    }
    case 4: { // n-gon régulier — circumradius hw, sommet vers +y écran (atan2(x,y)=0 du fs)
      const n = Math.max(3, Math.round(param));
      const vx: number[] = [], vy: number[] = [];
      const step = (2 * Math.PI) / n;
      for (let k = 0; k < n; k++) {
        const a = k * step;
        vx.push(hw * detSin(a));
        vy.push(hw * detCos(a));
      }
      return sdConvexPoly(lx, ly, vx, vy);
    }
  }
}

/** distance à un SEGMENT à caps ronds (capsule du fs SCENE_SEG) — dégénéré = disque. */
export function sdCapsule(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const ex = x1 - x0, ey = y1 - y0;
  const wx = px - x0, wy = py - y0;
  const ll = ex * ex + ey * ey;
  const t = ll > 0 ? Math.max(0, Math.min(1, (wx * ex + wy * ey) / ll)) : 0;
  const qx = wx - ex * t, qy = wy - ey * t;
  return Math.sqrt(qx * qx + qy * qy);
}

/** un hit de picking — l'identité complète (draw, instance, nœud du plan, rangée, barre). */
export interface PickHit {
  draw: number;
  inst: number;
  op: number;
  row: number;
  bar: number;
}

/** alpha (0..255) du u32 LE packé (0xAABBGGRR — l'octet haut est l'alpha, rgbaToLE). */
const leAlpha = (u: number): number => (u >>> 24) & 255;

/** projette une composante d'instance vers le px logique selon l'espace du draw. */
const vpX = (space: 'data' | 'px', view: SceneViewBox, x: number): number => (space === 'data' ? view.sx * x + view.tx : x);
const vpY = (space: 'data' | 'px', view: SceneViewBox, y: number): number => (space === 'data' ? view.sy * y + view.ty : y);

/** vue u32 des couleurs d'un stream — hissée PAR DRAW (leçon bench T4.a : la créer
 * par instance testée = ~500 allocations/pick, GC-dominé — HIT mesuré PLUS LENT que
 * le scan complet ; hissée, le test d'instance est de l'arithmétique pure). */
const u32Of = (f: Float32Array): Uint32Array => new Uint32Array(f.buffer, f.byteOffset, f.length);

/** hit-test d'UNE instance d'un draw, vue u32 fournie (le chemin chaud de pickScene). */
function hitInstance(d: SceneDraw, u32: Uint32Array, j: number, view: SceneViewBox, px: number, py: number): boolean {
  if (d.k === 'shape') {
    const o = j * SCENE_SHAPE_INST_FLOATS; // T7.d #10 : stride shape 9→10 (+i_amp @loc8 ; le pick ignore i_amp — teste le SDF/couleur comme avant)
    const f = d.data;
    const fillA = leAlpha(u32[o + 5]);
    const strokeA = leAlpha(u32[o + 6]);
    if (fillA === 0 && strokeA === 0) return false;
    const cx = vpX(d.space, view, f[o]);
    const cy = vpY(d.space, view, f[o + 1]);
    const hw = f[o + 2], hh = f[o + 3], rot = f[o + 4];
    const sw = f[o + 7], param = f[o + 8];
    let lx = px - cx, ly = py - cy;
    // rejet grossier AVANT rotation/SDF : l'instance vit dans le disque de rayon
    // ⌀ = √(hw²+hh²) + sw/2 (la rotation préserve la norme) — le scan complet (miss)
    // devient ~une comparaison par instance
    const reach = Math.sqrt(hw * hw + hh * hh) + sw / 2;
    if (lx * lx + ly * ly > reach * reach) return false;
    if (rot !== 0) {
      const c = detCos(rot), s = detSin(rot);
      const rx2 = c * lx + s * ly;
      ly = -s * lx + c * ly;
      lx = rx2;
    }
    const sd = sdShape(d.shape, lx, ly, hw, hh, param);
    if (fillA > 0 && sd <= 0) return true;
    return strokeA > 0 && sw > 0 && Math.abs(sd) <= sw / 2;
  }
  if (d.k === 'seg') {
    const o = j * SCENE_SEG_INST_FLOATS; // T7.c #4 : stride seg 6→8 (+i_anchor per-instance ; le pick teste le SEGMENT, ignore i_anchor/rot-animé comme avant)
    const f = d.data;
    if (leAlpha(u32[o + 5]) === 0) return false;
    const x0 = vpX(d.space, view, f[o]), y0 = vpY(d.space, view, f[o + 1]);
    const x1 = vpX(d.space, view, f[o + 2]), y1 = vpY(d.space, view, f[o + 3]);
    return sdCapsule(px, py, x0, y0, x1, y1) <= f[o + 4] / 2;
  }
  if (d.k === 'mesh') {
    const o = j * SCENE_MESH_INST_FLOATS; // T7.c #3 : stride mesh 4→5 (+i_scale au slot [4])
    const fi = d.insts;
    if (leAlpha(u32[o + 3]) === 0) return false;
    const sc = fi[o + 4]; // i_scale per-ancre — les verts sont à l'UNITÉ, on ramène le point local à l'unité
    if (sc === 0) return false; // T7.c #3 — BACKSTOP défensif INATTEIGNABLE : le pack OMET déjà toute ancre à échelle f32-nulle (skip Math.fround(sb)===0) ⇒ aucune instance sc=0 n'est packée. Gardé car SI une y arrivait, sans lui lx/=0→NaN et point-dans-triangle rendrait TRUE (spurious HIT) — jamais un « même résultat »
    const ax = vpX(d.space, view, fi[o]), ay = vpY(d.space, view, fi[o + 1]);
    const rot = fi[o + 2];
    let lx = px - ax, ly = py - ay;
    if (rot !== 0) {
      const c = detCos(rot), s = detSin(rot);
      const rx2 = c * lx + s * ly;
      ly = -s * lx + c * ly;
      lx = rx2;
    }
    if (sc !== 1) { lx /= sc; ly /= sc; } // ramène à l'échelle unité des verts (sc < 0 = miroir, géré)
    // point-dans-triangles (verts LOCAUX px, triplets) — même-signe des 3 côtés
    const v = d.verts;
    for (let t = 0; t + 5 < v.length; t += 6) {
      const x1 = v[t], y1 = v[t + 1], x2 = v[t + 2], y2 = v[t + 3], x3 = v[t + 4], y3 = v[t + 5];
      const c1 = (x2 - x1) * (ly - y1) - (y2 - y1) * (lx - x1);
      const c2 = (x3 - x2) * (ly - y2) - (y3 - y2) * (lx - x2);
      const c3 = (x1 - x3) * (ly - y3) - (y1 - y3) * (lx - x3);
      if (!((c1 > 0 || c2 > 0 || c3 > 0) && (c1 < 0 || c2 < 0 || c3 < 0))) return true;
    }
    return false;
  }
  // tex : boîte tournée |local| ≤ half (le quad du glyphe/de l'image — kickoff « quad AABB »)
  const o = j * 10;
  const f = d.data;
  if (leAlpha(u32[o + 9]) === 0) return false;
  const cx = vpX(d.space, view, f[o]), cy = vpY(d.space, view, f[o + 1]);
  const hw = f[o + 2], hh = f[o + 3], rot = f[o + 4];
  let lx = px - cx, ly = py - cy;
  if (rot !== 0) {
    const c = detCos(rot), s = detSin(rot);
    const rx2 = c * lx + s * ly;
    ly = -s * lx + c * ly;
    lx = rx2;
  }
  return Math.abs(lx) <= hw && Math.abs(ly) <= hh;
}

/** le stream porteur des COULEURS du draw (mesh : les instances, pas les verts). */
const colorStream = (d: SceneDraw): Float32Array => (d.k === 'mesh' ? d.insts : d.data);

/** hit-test d'UNE instance d'un draw (px logiques). Exporté pour les matrices de test —
 * le chemin chaud (pickScene) hisse la vue u32 par draw. */
export function hitDrawInstance(d: SceneDraw, j: number, view: SceneViewBox, px: number, py: number): boolean {
  return hitInstance(d, u32Of(colorStream(d)), j, view, px, py);
}

/** hit TOPMOST sur la scène packée — painter's order inversé (dernier draw, dernière
 * instance d'abord). null = rien sous le pointeur. Les draws d'OVERLAY (op < 0 —
 * le voile flash T4.b) ne pickent JAMAIS (un effet ne capture pas le pointeur). */
export function pickScene(draws: readonly SceneDraw[], view: SceneViewBox, px: number, py: number): PickHit | null {
  for (let di = draws.length - 1; di >= 0; di--) {
    const d = draws[di];
    if (d.op < 0) continue;
    const u32 = u32Of(colorStream(d));
    for (let j = d.count - 1; j >= 0; j--) {
      if (hitInstance(d, u32, j, view, px, py)) {
        return { draw: di, inst: j, op: d.op, row: d.rows ? d.rows[j] ?? d.row : d.row, bar: d.ib[j] ?? -1 }; // c2.a : rows[] = rangée de L'INSTANCE frappée (draw batché)
      }
    }
  }
  return null;
}

// ── §2 — le runtime de dispatch ─────────────────────────────────────────────

/** un FIRE : l'événement déclaré `ev` (index dans prog.events) est déclenché, avec ses
 * graines de PRÉSENTATION (px logiques du pane ; drag porte le delta cumulé depuis le
 * down et l'instance SAISIE au down). Les actions (T4.b) consomment. */
export interface SceneFire {
  ev: number;
  name: string;
  x: number;
  y: number;
  hit: PickHit | null;
  dx?: number;
  dy?: number;
}

export interface SceneDragState {
  hit: PickHit;
  startX: number;
  startY: number;
  x: number;
  y: number;
}

export interface SceneEventRuntime {
  /** (re)câble le programme (null = éteint — l'état pointeur/hover est REMIS À ZÉRO). */
  setProgram(prog: DrawProgram | null): void;
  /** la scène déclare-t-elle ≥ 1 `on drag` (le mount consulte pour l'arbitrage) ? */
  wantsDrag(): boolean;
  /** pointerdown au pane — rend TRUE ssi le press est CLAIMÉ (on drag déclaré ET une
   * instance pickable sous le down) : le mount stopPropagation alors. */
  pointerDown(x: number, y: number): boolean;
  pointerMove(x: number, y: number): void;
  pointerUp(x: number, y: number): void;
  pointerCancel(): void;
  pointerLeave(): void;
  wheel(x: number, y: number, dy: number): void;
  /** résout la machine d'état pour CETTE frame (appel coalescé rAF) → fires des
   * événements déclarés, dans l'ordre épinglé enter→exit→hover→move→drag→discrets,
   * PUIS applique leurs actions (T4.b — pools/latches/self/effets, TTL purgés,
   * cadences every-ms, ambient au premier process). `nowMs` = l'horloge rAF de
   * PRÉSENTATION (injectée — jamais un wall-clock interne, testable). */
  process(nowMs?: number): SceneFire[];
  /** l'instance actuellement survolée (per-instance — le pack la lit via presentation()). */
  hovered(): PickHit | null;
  dragging(): SceneDragState | null;
  // ── T4.b — actions/pools/self ──
  /** les DONNÉES ont bougé (advance OU re-matérialisation même-plan) : bords `cond`
   * (0/na→≠0 à la dernière barre) + cadences `every(N bars)` + TTL en barres. Les
   * fires data sont QUEUÉS et appliqués au prochain process(). Init sans rafale
   * (le chargement pose les bases d'arête sans firer — table §1). */
  dataChanged(scene: DrawScene): void;
  /** l'état de présentation pour le PACK (self scène/instance + hover per-instance). */
  presentation(): ScenePresentation;
  /** les instances éphémères vivantes + effets actifs pour le PACK. */
  ephemerals(): EphemeralPack;
  /** TRUE une fois si l'état de présentation a changé depuis la dernière lecture
   * (drain COMPLET — la variante granulaire est consumeDirtyScope). */
  consumePresDirty(): boolean;
  /** T4.c — le SCOPE de saleté (drainé) : null = propre ; sinon les champs self
   * touchés, le hover changé, les éphémères et les effets. L'overlay ne repacke que
   * l'intersection avec les stateDeps du programme (classes §7.2). */
  consumeDirtyScope(): { self: ReadonlySet<'opacity' | 'x' | 'y' | 'glow'> | null; hover: boolean; eph: boolean; fx: boolean; fxOps: ReadonlySet<number> | null } | null;
  /** T4.c — la boucle rAF doit-elle tourner SANS input (TTL wall vivant, effet actif,
   * rate armé, cadence every-ms) ? La discipline d'énergie du mount. */
  needsFrames(): boolean;
  /** T5.c — le nowMs du dernier process (l'horloge du compositeur : le mount appelle
   * processInput(ts) AVANT render, contrat T4.a — null = jamais battu). */
  lastNow(): number | null;
  /** diagnostics : spawns droppés au plein (drop-NOUVEAU, ruling ②), effets droppés,
   * fires appliqués. */
  counters(): { spawnDropped: number; effectDropped: number; fires: number };
}

/** une instance ÉPHÉMÈRE (slot de ring de pool / latch) — objets PRÉ-ALLOUÉS mutés en
 * place (zéro alloc steady) ; `bar` = barre de NAISSANCE (le contexte per-barre gelé) ;
 * x/y/opacity/glow = le self de L'INSTANCE (x/y semés au pointeur du fire pointeur,
 * sinon instantané du store scène). */
interface EphInst {
  alive: boolean;
  bornMs: number;
  ttlMs: number; // −1 = sans TTL wall
  ttlBars: number; // −1 = sans TTL barres
  bar: number;
  x: number; y: number; opacity: number; glow: number;
}
const mkInst = (): EphInst => ({ alive: false, bornMs: 0, ttlMs: -1, ttlBars: -1, bar: -1, x: 0, y: 0, opacity: 0, glow: 0 });

/** cible RÉSOLUE AU FIRE d'un effet (ruling T5 ③) : key explicite → ops du plan ;
 * absent : shake → pane entier, pointeur → l'instance frappée, sans pointeur → scène.
 * flash = voile (null — jamais un canal). */
export type EffectTarget =
  | { t: 'ops'; ops: readonly number[] }
  | { t: 'inst'; op: number; row: number; bar: number }
  | { t: 'scene' }
  | { t: 'pane' };
interface ActiveEffect { alive: boolean; fx: string; colorPV: ScenePV | null; amp: number; overMs: number; bornMs: number; target: EffectTarget | null }
const EFFECT_CAP = 16; // borné comme les pools — plein ⇒ drop-NOUVEAU + diag (ruling ②)

const SELF_FIELDS = ['opacity', 'x', 'y', 'glow'] as const;
type SelfField = (typeof SELF_FIELDS)[number];

/** fabrique le runtime — `current` fournit les draws/vue/scène COURANTS (ce qui est à
 * l'écran : l'overlay packe, le runtime picke ; la scène sert aux valeurs d'action
 * data-dépendantes, évaluées à la DERNIÈRE barre au moment du fire). */
export function createSceneEventRuntime(
  current: () => { draws: readonly SceneDraw[]; view: SceneViewBox | null; scene?: DrawScene | null },
): SceneEventRuntime {
  let prog: DrawProgram | null = null;
  /** indices des events déclarés par verbe hôte (résolu au setProgram — dispatch O(1)). */
  let byName = new Map<string, number[]>();
  let hasDrag = false;

  // état pointeur (px logiques du pane) — les bords enter/exit sont résolus en NET
  // par frame au process (prevInside vs inside : un flick sortie+rentrée coalescé
  // dans une frame n'émet RIEN — la même règle de coalescence que move)
  let inside = false;
  let prevInside = false;
  let lastX = NaN, lastY = NaN;
  let lastInX = NaN, lastInY = NaN; // dernier point DANS le pane (la charge d'exit)
  let moved = false;
  let hovered: PickHit | null = null;
  // press en cours : le down (coords + hit au down + claim) ; drag actif au-delà du seuil
  let down: { x: number; y: number; hit: PickHit | null; claim: boolean } | null = null;
  let drag: SceneDragState | null = null;
  let dragMoved = false;
  const discrete: Array<{ name: 'click' | 'wheel'; x: number; y: number }> = [];

  // ── T4.b — l'état d'ACTIONS ───────────────────────────────────────────────
  // store self de PORTÉE SCÈNE (bases T3 = 0 — set/tween écrivent, le pack lit)
  const selfStore: Record<SelfField, number> = { opacity: 0, x: 0, y: 0, glow: 0 };
  /** trace des tween par champ (T4 = settle-à-`to` immédiat ; T5 interpolera). */
  const tweens: Record<SelfField, { from: number | null; to: number; overMs: number; ease: string | null; bornMs: number } | null> =
    { opacity: null, x: null, y: null, glow: null };
  let pools: Array<{ prim: number; ring: EphInst[]; served: EphInst[]; rate: ScenePV | null; rateArmed: boolean; rateAcc: number; lifeMs: number; lifeBars: number }> = [];
  let poolByRoot = new Map<number, number>();
  let latches: Array<{ op: number; inst: EphInst; lifeMs: number; lifeBars: number; served: EphInst[] }> = [];
  let latchByRoot = new Map<number, number>();
  /** racine éphémère de chaque op descendant (le pack et le pres résolvent par elle). */
  let rootOf = new Map<number, number>();
  /** T5.c — keys STRING du plan → ops (la résolution de cible d'effet, bâtie au
   * setProgram). T7.f.1 (#11) : une clé de CONTENEUR porte les ops de ses feuilles PRIM
   * descendantes (un conteneur n'a aucun draw — son op ne matcherait jamais un `d.op`). */
  let keyOps = new Map<string, number[]>();
  const effects: ActiveEffect[] = Array.from({ length: EFFECT_CAP }, () => ({ alive: false, fx: '', colorPV: null, amp: 1, overMs: 300, bornMs: 0, target: null }));
  const servedEffects: Array<{ fx: string; colorPV: ScenePV | null; amp: number; bornMs: number; overMs: number; target: EffectTarget | null }> = [];
  // T4.c — saleté GRANULAIRE (les classes §7.2 : l'overlay ne repacke que le scope) :
  // champs self touchés · hover changé · éphémères (spawn/expiry) · effets. presDirty
  // reste l'OR de compat (tests/drain).
  const dirtySelf = new Set<SelfField>();
  let dirtyHover = false;
  let dirtyEph = false;
  let dirtyFx = false;
  // T6R.d d2 — les OPS visés par un effet INST (pose ET expiration) : le repack CIBLÉ
  // qui matérialise/résorbe le split-on-target (retenus per-barre ET éphémères — le
  // canal remplace le dirtyEph sur-large de c2.c : un op au lieu de tous).
  let dirtyFxOps = new Set<number>();
  let presDirty = false;
  let ambientPending = false;
  // bords data (cond) + cadences (every bars/ms) par event déclaré
  let condPrev: Array<number | null> = [];
  let barsAcc: number[] = [];
  let everyMsLast: Array<number | null> = [];
  let lastN = 0;
  const dataFires: number[] = []; // events data (cond/every-bars) à appliquer au prochain process
  let lastNowMs: number | null = null;
  let nSpawnDropped = 0, nEffectDropped = 0, nFires = 0;
  // T6R.c c1 — demandes de spawn TRONQUÉES avant tentative (n > ring : le surplus
  // aurait TOUS droppé — compté ICI, la boucle ne tente que ring.length slots).
  // Total mort-visible du budget : dropped (tentatives ring-plein) + truncated.
  let nSpawnTruncated = 0;

  /** durée de vie du template (props.life — dur ms / span barres ; absent = persistant). */
  const lifeOf = (nd: { props: Record<string, DrawPV> } | undefined): { ms: number; bars: number } => {
    const l = nd?.props.life;
    if (!l) return { ms: -1, bars: -1 };
    if (l.r === 'dur') return { ms: l.ms, bars: -1 };
    if (l.r === 'span') return { ms: -1, bars: l.bars };
    return { ms: -1, bars: -1 };
  };

  /** évalue une VALEUR d'action (ScenePV du plan) au contexte du fire : dernière barre
   * de la scène courante, self du store, screen contre la vue. TOTALE — na/inconnu →
   * null (l'action s'abstient, jamais un throw). Strate-b aux BASES T3 (T5 anime). */
  const evalActionPV = (v: ScenePV): number | null => {
    switch (v.p) {
      case 'const': return v.v;
      case 'color': return v.v;
      case 'dur': return v.ms;
      case 'span': return v.bars;
      case 'feed': {
        const sc = current().scene;
        if (!sc || sc.n === 0 || v.col >= sc.cols.length) return null;
        const x = sc.cols[v.col][sc.n - 1];
        return Number.isFinite(x) ? x : null;
      }
      case 'bar': {
        const sc = current().scene;
        return sc && sc.n > 0 ? sc.n - 1 + v.dx : null;
      }
      case 'lastBar': {
        const sc = current().scene;
        return sc ? sc.lastBar : null;
      }
      case 'screen': {
        const view = current().view;
        if (!view) return null;
        const { x, y, w, h } = view.rect;
        switch (v.f) {
          case 'w': return w; case 'h': return h;
          case 'cx': return x + w / 2; case 'cy': return y + h / 2;
          case 'left': return x; case 'right': return x + w;
          case 'top': return y; case 'bottom': return y + h;
          default: return null;
        }
      }
      case 'self': return (SELF_FIELDS as readonly string[]).includes(v.f) ? selfStore[v.f as SelfField] : null;
      case 'anchor': {
        const b = evalActionPV(v.base);
        if (b === null) return null;
        const out = b + v.dxPx;
        return Number.isFinite(out) ? out : null; // T6R.a : débordement → na (l'action s'abstient — total-fini)
      }
      case 'gen': {
        if (v.g === 'hover' && v.args.length === 0) return hovered ? 1 : 0; // hover SCÈNE (hors nœud — table §3 du design)
        if (v.g === 'isLast' && v.args.length === 0) return 1; // au fire, la dernière barre EST la dernière
        if (v.g === 'ramp') return 1;
        if (v.g === 'spring' || v.g === 'hold') return v.args[0] ? evalActionPV(v.args[0]) : null;
        if (v.g === 'sweep' || v.g === 'tween') { const a0 = v.args[0]; return a0 ? evalActionPV(a0) : null; } // pair → settle b (via case pair)
        if (v.g === 'lerp') {
          const a = evalActionPV(v.args[0] ?? { p: 'const', v: null });
          const b = evalActionPV(v.args[1] ?? { p: 'const', v: null });
          const t = evalActionPV(v.args[2] ?? { p: 'const', v: null });
          if (a === null || b === null || t === null) return null;
          const out = a + (b - a) * t;
          // T6R.a : le frère `mod` gate déjà — lerp violait « evalActionPV TOTAL » : sur des
          // feeds finis EXTRÊMES, (b−a) déborde ±Inf et ·t=0 rend NaN → le store self se
          // NaN-isait (puis d.alpha GPU). na s'abstient — LA loi du set/tween.
          return Number.isFinite(out) ? out : null;
        }
        return 0; // throb/noise/rand/wave/since/now/pick — base neutre T3
      }
      case 'mod': {
        const a = evalActionPV(v.a);
        const b = evalActionPV(v.b);
        const x = a === null ? NaN : a;
        const y = b === null ? NaN : b;
        let out: number;
        if (v.op === '+') out = x + y;
        else if (v.op === '-') out = x - y;
        else if (v.op === '*') out = x * y;
        else if (v.op === '/') out = x / y;
        else out = x % y;
        return Number.isFinite(out) ? out : null;
      }
      case 'neg': {
        const a = evalActionPV(v.a);
        return a === null ? null : -a;
      }
      case 'pair': return evalActionPV(v.b); // settle = côté b (doctrine T3, T5 anime)
      case 'per': return v.vals.length ? evalActionPV(v.vals[0]) : null; // actions top-level : pas de rangée
      default: return null; // str/token/path/coord/fmt — non-scalaires : l'action s'abstient
    }
  };

  const spawnInto = (poolIdx: number, n: number, seedX: number, seedY: number, seeded: boolean, nowMs: number): void => {
    const pl = pools[poolIdx];
    if (!pl) return;
    // T6R.c c1 — BUDGET EN VIGUEUR (borne CPU) : un burst/rate FORGÉ ou légal-extrême
    // demandait O(n·cap) (scan du ring PAR demande, même quand tout droppe) ; au-delà
    // de ring.length demandes le surplus aurait TOUS droppé ⇒ compté (truncated) puis
    // tronqué — pire cas O(cap²), le compte total reste EXACT (ruling ② : jamais tu).
    if (!(n > 0)) return; // 0/négatif forgé : rien (total)
    if (n > pl.ring.length) { nSpawnTruncated += n - pl.ring.length; n = pl.ring.length; }
    const sc = current().scene;
    const bar = sc && sc.n > 0 ? sc.n - 1 : -1;
    for (let k = 0; k < n; k++) {
      let slot: EphInst | null = null;
      for (const inst of pl.ring) { if (!inst.alive) { slot = inst; break; } }
      if (!slot) { nSpawnDropped++; continue; } // PLEIN ⇒ drop-NOUVEAU + diag (ruling ②)
      slot.alive = true;
      slot.bornMs = nowMs;
      slot.ttlMs = pl.lifeMs;
      slot.ttlBars = pl.lifeBars;
      slot.bar = bar;
      slot.x = seeded ? seedX : selfStore.x;
      slot.y = seeded ? seedY : selfStore.y;
      slot.opacity = selfStore.opacity;
      slot.glow = selfStore.glow;
      dirtyEph = true;
      presDirty = true;
    }
  };

  const applyAction = (a: DrawProgram['events'][number]['do'][number], seedX: number, seedY: number, seeded: boolean, nowMs: number, hit: PickHit | null = null): void => {
    switch (a.a) {
      case 'pool': {
        const pl = pools[a.pool];
        if (!pl) return;
        const md = prog!.pools[a.pool].mode;
        if (md.m === 'spawn') spawnInto(a.pool, 1, seedX, seedY, seeded, nowMs);
        else if (md.m === 'burst') spawnInto(a.pool, md.n, seedX, seedY, seeded, nowMs);
        else pl.rateArmed = true; // rate : ARME l'émetteur continu (idempotent — accumulé au process)
        return;
      }
      case 'nodes': {
        for (const op of a.nodes) {
          const li = latchByRoot.get(op);
          if (li === undefined) continue;
          const l = latches[li];
          const sc = current().scene;
          l.inst.alive = true; // LATCH singleton : le re-fire RÉARME (bornMs/TTL repartent)
          l.inst.bornMs = nowMs;
          l.inst.ttlMs = l.lifeMs;
          l.inst.ttlBars = l.lifeBars;
          l.inst.bar = sc && sc.n > 0 ? sc.n - 1 : -1;
          l.inst.x = seeded ? seedX : selfStore.x;
          l.inst.y = seeded ? seedY : selfStore.y;
          l.inst.opacity = selfStore.opacity;
          l.inst.glow = selfStore.glow;
          dirtyEph = true;
          presDirty = true;
        }
        return;
      }
      case 'set': {
        const f = a.path.startsWith('self.') ? a.path.slice(5) : a.path;
        if (!(SELF_FIELDS as readonly string[]).includes(f)) return;
        const val = evalActionPV(a.v);
        if (val === null) return; // na : l'action s'abstient (consigné)
        selfStore[f as SelfField] = val;
        // purge r8-A (LOW) : le set IMPÉRATIF tue le tween en vol — sinon le provider
        // masquait le set jusqu'au settle puis SNAPPAIT (hover-tween + exit-set : le
        // glow continuait de monter). La sémantique T4 (set = autorité immédiate)
        // restaurée ; un nouveau tween écrase déjà l'ancien — symétrie rétablie.
        tweens[f as SelfField] = null;
        dirtySelf.add(f as SelfField);
        presDirty = true;
        return;
      }
      case 'tween': {
        const f = a.path.startsWith('self.') ? a.path.slice(5) : a.path;
        if (!(SELF_FIELDS as readonly string[]).includes(f)) return;
        const to = evalActionPV(a.to);
        if (to === null) return;
        const overMs = a.over ? evalActionPV(a.over) ?? 300 : 300;
        selfStore[f as SelfField] = to; // T4 = SETTLE immédiat (la pair→b de T3) ; T5 interpole
        tweens[f as SelfField] = { from: evalActionPV(a.from), to, overMs, ease: a.ease && a.ease.p === 'token' ? a.ease.t : null, bornMs: nowMs };
        dirtySelf.add(f as SelfField);
        presDirty = true;
        return;
      }
      case 'effect': {
        let slot: ActiveEffect | null = null;
        for (const e of effects) { if (!e.alive) { slot = e; break; } }
        if (!slot) { nEffectDropped++; return; } // plein ⇒ drop-NOUVEAU + diag (même politique ②)
        slot.alive = true;
        slot.fx = a.fx;
        slot.colorPV = a.props.color ?? null;
        slot.amp = a.props.amp ? evalActionPV(a.props.amp) ?? 1 : 1;
        slot.overMs = a.props.over ? evalActionPV(a.props.over) ?? 300 : 300;
        slot.bornMs = nowMs;
        // T5.c (ruling ③) — la CIBLE se résout AU FIRE : key → ops du plan (monde clos,
        // vérifié au compile — un plan legacy sans la key = abstention runtime) ; absente :
        // shake = pane, pointeur = l'instance frappée, sans pointeur = scène. flash = voile.
        slot.target = a.fx === 'flash' ? null
          : a.target && a.target.p === 'str' ? { t: 'ops', ops: keyOps.get(a.target.v) ?? [] }
          : a.fx === 'shake' ? { t: 'pane' }
          : hit ? { t: 'inst', op: hit.op, row: hit.row, bar: hit.bar }
          : { t: 'scene' };
        if (slot.target && slot.target.t === 'inst') dirtyFxOps.add(slot.target.op); // d2 — le split se matérialise au repack de l'op visé
        dirtyFx = true;
        presDirty = true;
        return;
      }
    }
  };

  // purge WALL-seule (autorité unique : le TTL en BARRES tombe au dataChanged — le
  // temps-données n'avance que là ; la double-jambe initiale masquait les mutants de
  // chaque côté par redondance — simplification du triage sweep T4.b).
  const purgeTtl = (nowMs: number): void => {
    const purgeInst = (inst: EphInst): void => {
      if (inst.alive && inst.ttlMs >= 0 && nowMs - inst.bornMs >= inst.ttlMs) {
        inst.alive = false;
        dirtyEph = true;
        presDirty = true;
      }
    };
    for (const pl of pools) for (const inst of pl.ring) purgeInst(inst);
    for (const l of latches) purgeInst(l.inst);
    for (const e of effects) {
      if (e.alive && nowMs - e.bornMs >= e.overMs) {
        e.alive = false; dirtyFx = true; presDirty = true;
        // c2.c volet résorption, RE-CIBLÉ d2 : une cible INST expirée sale L'OP VISÉ
        // (fxOps — le repack ciblé résorbe le split : l'éphémère re-batche et la loi
        // du settle batchée le rattrape ; le path retenu re-groupe ses barres). Le
        // dirtyEph complet de c2.c était sur-large (le LOW du scellant r3 fermé).
        if (e.target && e.target.t === 'inst') dirtyFxOps.add(e.target.op);
      }
    }
  };

  const inPane = (x: number, y: number): boolean => {
    const { view } = current();
    if (!view) return false;
    const r = view.rect;
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  };

  const pickAt = (x: number, y: number): PickHit | null => {
    const { draws, view } = current();
    if (!view || draws.length === 0) return null;
    return pickScene(draws, view, x, y);
  };

  const track = (x: number, y: number): void => {
    inside = inPane(x, y);
    if (inside) { lastInX = x; lastInY = y; }
    if (x !== lastX || y !== lastY) moved = true;
    lastX = x; lastY = y;
  };

  const endPress = (): void => { down = null; drag = null; dragMoved = false; };

  const reset = (): void => {
    inside = false; prevInside = false; lastX = NaN; lastY = NaN; lastInX = NaN; lastInY = NaN;
    moved = false; hovered = null; discrete.length = 0;
    endPress();
  };

  return {
    setProgram(p) {
      prog = p;
      byName = new Map();
      hasDrag = false;
      // T4.b — l'état d'actions se REBÂTIT au programme (plan neuf = monde neuf)
      pools = [];
      poolByRoot = new Map();
      latches = [];
      latchByRoot = new Map();
      rootOf = new Map();
      keyOps = new Map();
      if (p) for (let op = 0; op < p.nodes.length; op++) {
        const k = p.nodes[op].key;
        if (k && k.r === 'str') {
          const arr = keyOps.get(k.v) ?? [];
          // T7.f.1 (#11) — une clé de CONTENEUR (group/repeat : TAG_KERNELS indéfini,
          // aucun draw ne porte son op) résout vers ses ops PRIM feuilles descendantes :
          // le match overlay `d.op ∈ ops` (fxHits) frappe les feuilles — un repeat ciblé
          // = TOUTES ses instances (granularité per-draw, v1). Un prim à clé reste son
          // propre op (INCHANGÉ). Conteneur vide ⇒ zéro op (fire à vide, bénin — le
          // miroir exact du skip-consigné de la garde compile).
          if (TAG_KERNELS[p.nodes[op].t] === undefined) { for (const leaf of descendantPrimOps(op, p.nodes)) arr.push(leaf); }
          else arr.push(op);
          keyOps.set(k.v, arr);
        }
      }
      selfStore.opacity = 0; selfStore.x = 0; selfStore.y = 0; selfStore.glow = 0;
      tweens.opacity = null; tweens.x = null; tweens.y = null; tweens.glow = null;
      for (const e of effects) e.alive = false;
      condPrev = [];
      barsAcc = [];
      everyMsLast = [];
      lastN = 0;
      dataFires.length = 0;
      lastNowMs = null;
      ambientPending = p !== null;
      dirtySelf.clear();
      dirtyHover = false;
      dirtyEph = false;
      dirtyFx = false;
      presDirty = true;
      if (p) {
        for (let i = 0; i < p.events.length; i++) {
          const on = p.events[i].on;
          condPrev.push(null);
          barsAcc.push(0);
          everyMsLast.push(null);
          if (on.e !== 'host') continue;
          const list = byName.get(on.name);
          if (list) list.push(i);
          else byName.set(on.name, [i]);
          if (on.name === 'drag') hasDrag = true;
        }
        for (let k = 0; k < p.pools.length; k++) {
          const pl = p.pools[k];
          const cap = Math.max(1, Math.min(pl.cap, SPAWN_POOL_CAP));
          pools.push({
            prim: pl.prim,
            ring: Array.from({ length: cap }, mkInst),
            served: [],
            rate: pl.mode.m === 'rate' ? pl.mode.r : null,
            rateArmed: false,
            rateAcc: 0,
            lifeMs: lifeOf(p.nodes[pl.prim]).ms,
            lifeBars: lifeOf(p.nodes[pl.prim]).bars,
          });
          poolByRoot.set(pl.prim, k);
        }
        const latchRoots = new Set<number>();
        const addRoots = (a: DrawProgram['ambient'][number]): void => { if (a.a === 'nodes') for (const op of a.nodes) latchRoots.add(op); };
        for (const ev of p.events) for (const a of ev.do) addRoots(a);
        for (const a of p.ambient) addRoots(a);
        for (const op of latchRoots) {
          latchByRoot.set(op, latches.length);
          latches.push({ op, inst: mkInst(), lifeMs: lifeOf(p.nodes[op]).ms, lifeBars: lifeOf(p.nodes[op]).bars, served: [] });
        }
        // racine éphémère de CHAQUE op du set (descendants → leur ancêtre top-level)
        for (const op of p.ephemeralOps) {
          let idx = op;
          let par = p.nodes[idx]?.parent ?? -1;
          while (par >= 0) { idx = par; par = p.nodes[idx]?.parent ?? -1; }
          rootOf.set(op, idx);
        }
      }
      reset();
    },
    wantsDrag() { return hasDrag; },
    pointerDown(x, y) {
      track(x, y);
      if (!inside) { endPress(); return false; }
      const hit = pickAt(x, y);
      const claim = hasDrag && hit !== null;
      down = { x, y, hit, claim };
      drag = null;
      dragMoved = false;
      return claim;
    },
    pointerMove(x, y) {
      track(x, y);
      if (down && down.claim && !drag) {
        const ddx = x - down.x, ddy = y - down.y;
        if (ddx * ddx + ddy * ddy >= TAP_PX * TAP_PX && down.hit) {
          drag = { hit: down.hit, startX: down.x, startY: down.y, x, y };
          dragMoved = true;
        }
      } else if (drag) {
        drag.x = x; drag.y = y;
        dragMoved = true;
      }
    },
    pointerUp(x, y) {
      track(x, y);
      if (down && !drag && inside) {
        const ddx = x - down.x, ddy = y - down.y;
        if (ddx * ddx + ddy * ddy < TAP_PX * TAP_PX) discrete.push({ name: 'click', x, y });
      }
      endPress();
    },
    // cancel ≡ leave pour la SORTIE (purge r2, A-LOW-1 : un pointercancel tactile —
    // scroll/palm — au-dessus d'une instance laissait hover/inside figés, `on exit`
    // jamais tiré ; la table §1 lie exit à « pointercancel/leave ») ; le hover → null
    // est porté par le disjoint `!inside` du process, pas par un move-fantôme
    // (A-LOW-2 : le `moved = true` vestigial émettait un move aux coords identiques).
    pointerCancel() {
      inside = false;
      endPress();
    },
    pointerLeave() {
      inside = false;
      endPress();
    },
    wheel(x, y, dy) {
      void dy; // v1 : le fire ne porte pas le delta (graines px seules) — observationnel
      track(x, y);
      if (inside) discrete.push({ name: 'wheel', x, y });
    },
    process(nowMs = 0) {
      const fires: SceneFire[] = [];
      if (!prog) { // éteint : purge silencieuse (l'état pointeur continue de vivre)
        prevInside = inside; discrete.length = 0; moved = false;
        hovered = null;
        return fires;
      }
      const dtMs = lastNowMs === null ? 0 : Math.max(0, nowMs - lastNowMs);
      lastNowMs = nowMs;
      // T5.c — un tween VIF interpole per-frame : le champ se sale à CHAQUE frame (la
      // route alpha / le repack sélectif T4.c transportent la valeur du provider).
      for (const f of SELF_FIELDS) {
        const tw = tweens[f];
        if (tw && tw.from !== null && tw.overMs > 0 && (nowMs - tw.bornMs) / tw.overMs < 1) {
          dirtySelf.add(f);
          presDirty = true;
        }
      }
      const emit = (name: string, x: number, y: number, hit: PickHit | null, dx?: number, dy?: number): void => {
        const list = byName.get(name);
        if (!list) return;
        for (const ev of list) fires.push({ ev, name, x, y, hit, ...(dx !== undefined ? { dx, dy } : {}) });
      };
      // 1) enter / exit — bords NETS par frame (prevInside vs inside : un flick
      // sortie+rentrée coalescé n'émet RIEN, la même règle que move ; l'exit porte
      // le DERNIER point dans le pane). Purge r1 (review A LOW-2).
      if (inside !== prevInside) {
        if (inside) emit('enter', lastX, lastY, null);
        else emit('exit', lastInX, lastInY, null);
        prevInside = inside;
      }
      // 2) hover (la machine tourne même sans event déclaré — T4.b lit l'état).
      // Identité de survol = l'instance LOGIQUE (op, row, bar) — jamais draw/inst
      // (identités INTERNES : le mesh et le contour d'un même path sont deux draws
      // de la même prim — passer de l'un à l'autre n'est pas un changement de survol).
      if (moved || !inside) {
        const h = inside ? pickAt(lastX, lastY) : null;
        const changed = (h === null) !== (hovered === null)
          || (h !== null && hovered !== null && (h.op !== hovered.op || h.row !== hovered.row || h.bar !== hovered.bar));
        if (changed) {
          hovered = h;
          dirtyHover = true; // le pack des nœuds hover-dépendants doit suivre (scope T4.c)
          presDirty = true;
          if (h) emit('hover', lastX, lastY, h); // prim→vide ne fire pas (table §1)
        }
      }
      // 3) move (dans le pane, coalescé — un fire par frame au plus)
      if (moved && inside) emit('move', lastX, lastY, hovered);
      // 4) drag (capturé — un fire par frame de déplacement)
      if (drag && dragMoved) {
        emit('drag', drag.x, drag.y, drag.hit, drag.x - drag.startX, drag.y - drag.startY);
        dragMoved = false;
      }
      moved = false;
      // 5) discrets (click / wheel — ordre d'arrivée)
      for (const dsc of discrete) emit(dsc.name, dsc.x, dsc.y, dsc.name === 'click' ? pickAt(dsc.x, dsc.y) : hovered);
      discrete.length = 0;
      // ── T4.b — la vie des actions ──────────────────────────────────────────
      // 6) cadences every(D ms) — l'horloge rAF de PRÉSENTATION (approx ~ tolère la
      // coalescence : UN fire par frame de rattrapage, la base saute à now)
      for (let i = 0; i < prog.events.length; i++) {
        const on = prog.events[i].on;
        if (on.e !== 'every' || on.ms === undefined) continue;
        const last = everyMsLast[i];
        if (last === null) { everyMsLast[i] = nowMs; continue; } // base posée au premier process, sans fire
        if (nowMs - last >= on.ms) {
          fires.push({ ev: i, name: 'every', x: lastX, y: lastY, hit: null });
          everyMsLast[i] = on.approx ? nowMs : last + Math.floor((nowMs - last) / on.ms) * on.ms;
        }
      }
      // 7) fires DATA queués (cond / every-bars — dataChanged les a détectés)
      for (const ev of dataFires) fires.push({ ev, name: 'data', x: lastX, y: lastY, hit: null });
      dataFires.length = 0;
      // 8) ambient au PREMIER process (set/tween une fois, spawn/burst une fois,
      // rate = armé continu) — jamais re-déclenché par un re-feed même-plan
      if (ambientPending) {
        ambientPending = false;
        for (const a of prog.ambient) applyAction(a, lastX, lastY, false, nowMs, null);
      }
      // 9) émetteurs rate ARMÉS (accumulateur — clampé par le ring, drop-NOUVEAU au plein)
      for (let k = 0; k < pools.length; k++) {
        const pl = pools[k];
        if (!pl.rateArmed || !pl.rate || dtMs <= 0) continue;
        const r = evalActionPV(pl.rate);
        if (r === null || r <= 0) continue;
        pl.rateAcc += (r * dtMs) / 1000;
        // T6R.c c1 — LA LOI DU DÉBIT : le rate est un débit borné par le ring PAR
        // FRAME, jamais une dette. Un r extrême (colonne 1e300 finie-légale) ou un
        // produit r·dt débordé (+Inf absorbé par le >) ne programme qu'une sonnerie
        // pleine ; le carry post-émission reste < 1. (r n'est jamais NaN : evalActionPV
        // est total-FINI [T6R.a] et r ≤ 0 sort au guard.) Divergence burst consignée :
        // burst = un COMPTE (surplus compté truncated), rate = un DÉBIT (surplus ni dû
        // ni compté — seuls les atterrissages ring-plein comptent au drop).
        if (pl.rateAcc > pl.ring.length) pl.rateAcc = pl.ring.length;
        const emitN = Math.floor(pl.rateAcc);
        if (emitN > 0) {
          pl.rateAcc -= emitN;
          spawnInto(k, emitN, lastX, lastY, inside, nowMs);
        }
      }
      // 10) applique les ACTIONS des fires (pointeur = graine quand le fire en a un)
      for (const f of fires) {
        nFires++;
        const seeded = f.name === 'click' || f.name === 'hover' || f.name === 'move' || f.name === 'drag' || f.name === 'enter' || f.name === 'exit' || f.name === 'wheel';
        for (const a of prog.events[f.ev].do) applyAction(a, f.x, f.y, seeded && Number.isFinite(f.x), nowMs, f.hit);
      }
      // 11) TTL (wall — les TTL en barres tombent au dataChanged)
      purgeTtl(nowMs);
      return fires;
    },
    hovered() { return hovered; },
    dragging() { return drag; },
    dataChanged(scene) {
      if (!prog) return;
      const n = scene.n;
      const grew = lastN > 0 ? n - lastN : 0; // le CHARGEMENT pose la base sans compter
      for (let i = 0; i < prog.events.length; i++) {
        const on = prog.events[i].on;
        if (on.e === 'every' && on.bars !== undefined) {
          if (grew > 0) {
            barsAcc[i] += grew;
            while (barsAcc[i] >= on.bars) {
              barsAcc[i] -= on.bars;
              dataFires.push(i);
            }
          }
        } else if (on.e === 'cond') {
          // bord LIVE : la valeur DERNIÈRE-BARRE passe 0/na → ≠0 (l'état d'arête
          // survit au re-feed même-plan ; le chargement initial ne fire JAMAIS)
          let v: number | null = null;
          if (n > 0 && on.on.p === 'feed' && on.on.col < scene.cols.length) {
            const raw = scene.cols[on.on.col][n - 1];
            v = Number.isFinite(raw) ? raw : null;
          } else if (n > 0) {
            v = evalActionPV(on.on);
          }
          const prev = condPrev[i]; // null = jamais vu (chargement : base posée SANS fire)
          const is = v !== null && v !== 0;
          if (prev !== null && prev === 0 && is) dataFires.push(i);
          condPrev[i] = v === null || v === 0 ? 0 : 1; // na ≡ 0 (bord re-armable) ; ≠0 normalisé
        }
      }
      lastN = n;
      // TTL en BARRES (le temps-données avance ici)
      const lastBar = n - 1;
      for (const pl of pools) for (const inst of pl.ring) {
        if (inst.alive && inst.ttlBars >= 0 && inst.bar >= 0 && lastBar - inst.bar >= inst.ttlBars) { inst.alive = false; dirtyEph = true; presDirty = true; }
      }
      for (const l of latches) {
        const inst = l.inst;
        if (inst.alive && inst.ttlBars >= 0 && inst.bar >= 0 && lastBar - inst.bar >= inst.ttlBars) { inst.alive = false; dirtyEph = true; presDirty = true; }
      }
    },
    presentation() {
      return {
        self: (f, op, row, _bar) => {
          const root = rootOf.get(op);
          if (root !== undefined) {
            const pi = poolByRoot.get(root);
            if (pi !== undefined) {
              const inst = pools[pi].served[row];
              if (inst) return (SELF_FIELDS as readonly string[]).includes(f) ? inst[f as SelfField] : 0;
            }
            const li = latchByRoot.get(root);
            if (li !== undefined) {
              const inst = latches[li].inst;
              return (SELF_FIELDS as readonly string[]).includes(f) ? inst[f as SelfField] : 0;
            }
          }
          if (!(SELF_FIELDS as readonly string[]).includes(f)) return 0;
          // T5.c — la trace 4 slots S'INTERPOLE (transport B) : u < 1 ⇒ from + (to−from)·ease(u)
          // (from na = settle immédiat T4 ; over absent = set-like). Le settle reste l'AUTORITÉ
          // (le store porte `to` depuis le fire — à u ≥ 1 on rend le store, byte-exact).
          const tw = tweens[f as SelfField];
          if (tw && tw.from !== null && tw.overMs > 0 && lastNowMs !== null) {
            const u = (lastNowMs - tw.bornMs) / tw.overMs;
            if (u < 1) {
              const v = tw.from + (tw.to - tw.from) * easeFnByName(tw.ease)(u <= 0 ? 0 : u);
              // T6R.a purge r2 (A-F1 MEDIUM) : des from/to finis-extrêmes LÉGAUX débordent
              // l'interpolation ((to−from) → ±Inf, ·0 → NaN) — le vol s'ABSTIENT alors et
              // rend le store (= `to`, l'AUTORITÉ du settle T4) : le provider ne rend
              // JAMAIS un non-fini (les ceintures scalarAt/overlay redeviennent 2e ligne).
              if (Number.isFinite(v)) return v;
            }
          }
          return selfStore[f as SelfField];
        },
        // hover per-instance : PAR-BARRE pour les instances per-barre (la barre
        // survolée via N'IMPORTE quelle prim — le patron tooltip `when: hover`, sans
        // poule-et-œuf : un nœud invisible n'est jamais survolable par lui-même) ;
        // par-NŒUD pour les statiques (bar −1 : sa propre géométrie). Consigné §3.
        hover: (op, row, bar) => {
          if (hovered === null) return 0;
          if (bar >= 0) return hovered.bar === bar ? 1 : 0;
          return hovered.op === op && hovered.row === row ? 1 : 0;
        },
      };
    },
    ephemerals() {
      return {
        instancesOf: (rootOp) => {
          const pi = poolByRoot.get(rootOp);
          if (pi !== undefined) {
            const pl = pools[pi];
            pl.served.length = 0;
            for (const inst of pl.ring) if (inst.alive) pl.served.push(inst);
            return pl.served;
          }
          const li = latchByRoot.get(rootOp);
          if (li !== undefined) {
            const l = latches[li];
            l.served.length = 0;
            if (l.inst.alive) l.served.push(l.inst);
            return l.served;
          }
          return [];
        },
        effects: () => {
          servedEffects.length = 0;
          for (const e of effects) if (e.alive) servedEffects.push({ fx: e.fx, colorPV: e.colorPV, amp: e.amp, bornMs: e.bornMs, overMs: e.overMs, target: e.target });
          return servedEffects;
        },
      };
    },
    consumePresDirty() {
      const d = presDirty;
      presDirty = false;
      dirtySelf.clear(); dirtyHover = false; dirtyEph = false; dirtyFx = false;
      return d;
    },
    consumeDirtyScope() {
      if (!presDirty) return null;
      const scope = {
        self: dirtySelf.size ? new Set(dirtySelf) : null,
        hover: dirtyHover,
        eph: dirtyEph,
        fx: dirtyFx,
        fxOps: dirtyFxOps.size ? dirtyFxOps : null, // d2 — les ops du split-on-target (pose/expiration d'effet inst)
      };
      if (dirtyFxOps.size) dirtyFxOps = new Set();
      presDirty = false;
      dirtySelf.clear(); dirtyHover = false; dirtyEph = false; dirtyFx = false;
      return scope;
    },
    lastNow() { return lastNowMs; },
    needsFrames() {
      // T5.c — un tween VIF entretient la boucle (il interpole per-frame)
      if (lastNowMs !== null) {
        for (const f of SELF_FIELDS as readonly SelfField[]) {
          const tw = tweens[f];
          if (tw && tw.from !== null && tw.overMs > 0 && (lastNowMs - tw.bornMs) / tw.overMs < 1) return true;
        }
      }
      // la boucle rAF ne tourne QUE si quelque chose doit expirer/émettre SANS input :
      // TTL wall vivant · effet actif · émetteur rate ARMÉ (conservateur : r non testé — un rate const-0 armé entretient la boucle) ·
      // cadence every-ms déclarée. (TTL-barres/latches persistants = pilotés données.)
      if (!prog) return false;
      for (const e of effects) if (e.alive) return true;
      for (const pl of pools) {
        if (pl.rateArmed && pl.rate) return true;
        for (const inst of pl.ring) if (inst.alive && inst.ttlMs >= 0) return true;
      }
      for (const l of latches) if (l.inst.alive && l.inst.ttlMs >= 0) return true;
      for (const ev of prog.events) if (ev.on.e === 'every' && ev.on.ms !== undefined) return true;
      return false;
    },
    counters() { return { spawnDropped: nSpawnDropped, spawnTruncated: nSpawnTruncated, effectDropped: nEffectDropped, fires: nFires }; },
  };
}

// ── §3 — la couture d'entrée (listeners — extraite PURE pour le test 0-listener) ──

/** la surface minimale d'un élément écoutable (l'élément réel au mount, un fake au test). */
export interface InputTargetLike {
  addEventListener(type: string, cb: (e: never) => void, opts?: unknown): void;
  removeEventListener(type: string, cb: (e: never) => void, opts?: unknown): void;
}

export interface SceneInputSink {
  down(x: number, y: number): boolean;
  move(x: number, y: number): void;
  up(x: number, y: number): void;
  cancel(): void;
  leave(): void;
  wheel(x: number, y: number, dy: number): void;
}

interface PointerLikeEvent {
  clientX: number;
  clientY: number;
  deltaY?: number;
  isPrimary?: boolean;
  stopPropagation(): void;
}

/** câble l'entrée scène sur le conteneur du chart. `toLocal` = clientX/Y → px logiques
 * du pane (null = pas prêt : événement ignoré). Le down est écouté en phase CAPTURE :
 * si le sink CLAIME (drag armé sur une instance), stopPropagation — le pan-zoom du chart
 * (bubble) ne voit jamais le press (idiome sprite-arcade, chart/index.ts) ; JAMAIS de
 * preventDefault (wheel/move passifs — le zoom du chart reste intact). Pendant un press
 * claimé, move/up temporaires sur WINDOW (le patron pan-zoom : la capture survit à la
 * sortie de l'élément). Rend le dispose — retire TOUT (pin 0-listener). */
export function wireSceneInput(
  el: InputTargetLike,
  win: InputTargetLike,
  toLocal: (clientX: number, clientY: number) => { x: number; y: number } | null,
  sink: SceneInputSink,
  schedule: () => void,
): () => void {
  let winWired = false;

  const onWinMove = (e: never): void => {
    const ev = e as PointerLikeEvent;
    const p = toLocal(ev.clientX, ev.clientY);
    if (!p) return;
    sink.move(p.x, p.y);
    schedule();
  };
  const onWinUp = (e: never): void => {
    const ev = e as PointerLikeEvent;
    unwireWin();
    const p = toLocal(ev.clientX, ev.clientY);
    if (p) sink.up(p.x, p.y);
    else sink.cancel();
    schedule();
  };
  const wireWin = (): void => {
    if (winWired) return;
    winWired = true;
    win.addEventListener('pointermove', onWinMove);
    win.addEventListener('pointerup', onWinUp);
    win.addEventListener('pointercancel', onWinUp);
  };
  const unwireWin = (): void => {
    if (!winWired) return;
    winWired = false;
    win.removeEventListener('pointermove', onWinMove);
    win.removeEventListener('pointerup', onWinUp);
    win.removeEventListener('pointercancel', onWinUp);
  };

  const onDown = (e: never): void => {
    const ev = e as PointerLikeEvent;
    if (ev.isPrimary === false) return; // mono-pointeur v1 (consigné)
    const p = toLocal(ev.clientX, ev.clientY);
    if (!p) return;
    if (sink.down(p.x, p.y)) {
      ev.stopPropagation(); // press claimé : le pan du chart ne le voit pas
      wireWin(); // la capture survit à la sortie de l'élément (patron pan-zoom)
    }
    schedule();
  };
  const onMove = (e: never): void => {
    if (winWired) return; // le press claimé est déjà suivi au window (pas de doublon)
    onWinMove(e);
  };
  const onUp = (e: never): void => {
    if (winWired) return; // idem
    const ev = e as PointerLikeEvent;
    const p = toLocal(ev.clientX, ev.clientY);
    if (!p) return;
    sink.up(p.x, p.y);
    schedule();
  };
  const onCancel = (): void => { if (!winWired) { sink.cancel(); schedule(); } };
  const onLeave = (): void => { if (!winWired) { sink.leave(); schedule(); } };
  const onWheel = (e: never): void => {
    const ev = e as PointerLikeEvent;
    const p = toLocal(ev.clientX, ev.clientY);
    if (!p) return;
    sink.wheel(p.x, p.y, ev.deltaY ?? 0);
    schedule();
  };

  el.addEventListener('pointerdown', onDown, { capture: true });
  el.addEventListener('pointermove', onMove, { passive: true });
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onCancel);
  el.addEventListener('pointerleave', onLeave);
  el.addEventListener('wheel', onWheel, { passive: true });

  return () => {
    unwireWin();
    el.removeEventListener('pointerdown', onDown, { capture: true });
    el.removeEventListener('pointermove', onMove, { passive: true });
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onCancel);
    el.removeEventListener('pointerleave', onLeave);
    el.removeEventListener('wheel', onWheel, { passive: true });
  };
}
