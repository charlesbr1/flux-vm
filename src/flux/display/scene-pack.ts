// src/flux/display/scene-pack.ts — P3-T3.c : le PACKER scène → streams d'instances GPU.
//
// Consomme le DrawScene matérialisé (draw-list.ts) + une vue (fenêtre visible + affines
// data→px + rect du pane) et produit la LISTE DE DRAWS neutre que l'overlay (T3.c
// runtime) rejoue sur le renderer (drawSceneShapes/Segs/Tex/Mesh — T3.b). C'est LE
// second consommateur de la résolution du draw-list : mêmes colonnes, mêmes règles
// na/IEEE, evalScalarPV partagé — jamais une seconde arithmétique (le pin de parité
// encodeur ⇄ packer vit dans scene-pack.test).
//
// ── COÛT (le modèle §7.2, l'idiome DP-4) ────────────────────────────────────
// Classification PER-NODE en deux familles de stream :
//   • DATA-SPACE (coord space 'data', zéro ancre/screen/résidu-écran) : les instances
//     packent en COORDONNÉES DATA (x = barre, y = valeur) — le vp per-draw du kernel
//     projette. Un pan/zoom NE REPACKE PAS (uniform-only, streams re-servis en
//     upload 'skip') ; seul un changement de FENÊTRE hors marge ou une barre neuve
//     repacke. C'est la classe per-barre dominante (marqueurs sur séries).
//   • PX-SPACE (screen/neutral/ancres ±Npx/mixte) : résolu en px CONTRE le rect du
//     pane — repacké au changement de vue (petit ensemble : étiquettes, chrome).
// Per-barre : fenêtre [i0, i1) + when-filtre (0/na = skip) + na-skip sur les coords.
// Zéro-alloc steady : buffers par-draw grow-only (pow2), réutilisés entre packs.
//
// ── MAPPING PRIMS → KERNELS (décisions T3.b2 SOTA) ──────────────────────────
//   dot→shape0 · circle→shape0 stroke-only · ring→shape1 (param = rayon interne) ·
//   square/rect→shape2 (2-points : coin-à-coin → centre/demis) · triangle→shape3
//   (half = CIRCUMRADIUS — purge A-F1) · poly→shape4 (param = n) · backdrop→shape2
//   couvrant le rect · line→seg (2-points ; 1-point = ligne de NIVEAU pleine largeur
//   §15) · path→flatten adaptatif (stroke segs) + earClip au COMPILE (fill mesh,
//   caché par nœud) + contour auto 1 px self-colored (l'AA single-sample) ·
//   sparkline→décimation MIN-MAX par colonne px (le patron m4) → segs ·
//   text→run de glyphes via l'ATLAS HÔTE (interface — navigateur en prod, fake aux
//   tests) · image/svg→sceneTex via le RÉSOLVEUR D'ASSETS hôte (clé → texture, jamais
//   une string SVG). Les tokens de couleur (up/down/neutral…) → palette hôte.
//
// STRATE-B en T3 : gens à VALEUR DE BASE déterministe (throb/noise/rand/wave → 0 ;
// ramp → 1 ; hover → 0 ; sweep/tween → côté b [settle] ; spring/hold → leur argument),
// self.* → 0. T5 les anime (compositeur) ; T4 câble events/pools. La POLITIQUE fine
// (clamps, allowlists) = T6 — ici des clamps DÉFENSIFS documentés seulement.

import type { DrawScene, DrawPV, DrawNode } from './draw-list.ts';
import type { YAxis, YAxisScale } from '../lang/draw.ts';
import { evalScalarPV, evalFmt, drawPVPerBar, EPH_BATCH_PRIMS } from './draw-list.ts';
import { flattenPath, earClip, rgbaToLE } from './scene-geom.ts';
import { MAX_SCENE_INSTANCES, POLY_N_MAX } from '../lang/limits.ts';
import { detCos, detSin } from '../../indicators/lib/det-math.ts'; // tier det-math (lint) : rotations par la libm ÉPINGLÉE (≤1 ULP vs Math, cross-machine stable)
import { packSel, ANIM_CH, ANIM_EASE, KCH, resolvePre, ephBatchAnimOK, mixPaintProg, SEL_AUXBASE, SEL_WHENGATE, SEL_GATEDIR } from './scene-anim.ts';
import type { AnimProg, NodeAnim } from './scene-anim.ts';
import { oklabMix } from '../lang/color-value.ts'; // T7.e #8 — LA référence CPU du mix OKLab (photographie du repos / settle-rebake < 1 LSB du GPU)

// ── §1 — les interfaces HÔTE (navigateur en prod, fakes déterministes aux tests) ──

/** un glyphe posé dans l'atlas (texture R8 SDF pour le texte, RGBA pour l'emoji). */
export interface GlyphSlot {
  u0: number; v0: number; u1: number; v1: number;
  /** boîte du quad en px LOGIQUES à la taille demandée + avance du curseur. */
  w: number; h: number; dx: number; dy: number; advance: number;
  texture: unknown; // GPUTexture (opaque ici — la couche display est node-testable)
  /** 1 = page SDF (mode glyphe), 0 = page image (emoji couleur). */
  sdf: 0 | 1;
}
export interface SceneHosts {
  /** shape un CLUSTER (graphème) — l'hôte rastérise/bake à la demande (Canvas2D→edt8). */
  glyph(cluster: string, sizePx: number): GlyphSlot | null;
  /** OPTIONNEL : shape un RUN entier (kerning/ligatures/écritures complexes NATIFS —
   * un slot d'atlas par (texte, taille)). Le packer le préfère pour tout label qui
   * sort du set numérique CHAUD des fmt.* (chiffres réutilisés par-cluster). */
  run?(text: string, sizePx: number): GlyphSlot | null;
  /** résout une CLÉ d'asset (image/svg) vers une texture (null = pas encore chargé).
   * T5V.b — `ext` présent = source VIDÉO : le draw tex porte la clé, l'overlay résout
   * la texture EXTERNE per-frame via extFrame (texture peut être null : pur zéro-copie). */
  asset(key: string): { texture: unknown; w: number; h: number; ext?: string } | null;
  /** T5V.b (optionnel — hosts navigateur seulement) : la GPUExternalTexture COURANTE
   * d'une clé vidéo (import PAR APPEL, l'objet expire à la tâche) ou null (copy-path/
   * pas prêt) ; note TOUJOURS l'usage (le gating de visibilité vit dessus). */
  extFrame?(key: string): unknown;
  /** palette des tokens de couleur (up/down/neutral/accent/grid…) → u32 0xRRGGBBAA. */
  token(name: string): number;
}

export interface SceneViewBox {
  /** fenêtre de barres visible [i0, i1) (bornée [0, scene.n)) + marge déjà appliquée. */
  i0: number; i1: number;
  /** affines data→px : x = sx·barre + tx ; y = sy·valeur + ty (px LOGIQUES). */
  sx: number; tx: number; sy: number; ty: number;
  /** rect du pane en px logiques (résolution des ancres screen.* et du backdrop). */
  rect: { x: number; y: number; w: number; h: number };
  /** projecteur Y EXACT (mode LOG du chart — sy/ty n'y sont pas affines) : présent ⇒
   * le fast-path data-space est DÉSACTIVÉ (tout packe en px via ce projecteur) ;
   * absent ⇒ mode linéaire, l'affine sy·v+ty est exacte (pan/zoom sans repack). */
  yProject?: (value: number) => number;
  /** T7.b — projecteurs des AUTRES axes Y (multi-échelle §4.5) ; l'axe PRIX (yAxis absent
   * du coord) reste sur yProject/affine ci-dessus (byte-identique). ABSENTS ⇒ le coord de
   * cet axe est SKIPPÉ (null → instance omise, patron T6R.a) — jamais mis-projeté sur le
   * prix. `yVol` = la bande volume hôte (0→maxV) ; `yPane` résout l'ÉCHELLE (dérivée du
   * kind) vers une sous-pane physique et projette (null si aucune pane ne matche). */
  yVol?: (value: number) => number | null;
  yPane?: (value: number, scale: YAxisScale) => number | null;
  /** T7.b b3 (purge A-r1) — fingerprint du DOMAINE des axes non-prix (maxV volume + bandes
   * sous-panes) : le repack gate (overlay) le compare POUR une scène à axe non-prix — un
   * coord vol/pane est pixel-baké, il resterait périmé si la bande change sans que viewEq
   * (prix seul) le voie. viewEq l'IGNORE (prix-seul ne sur-repacke pas). Absent (vue de
   * test manuelle) = traité 0 au gate. */
  yAxisFp?: number;
}

// ── T4.b — l'ÉTAT DE PRÉSENTATION injecté au pack ──────────────────────────

/** la résolution des feuilles strate-b VIVANTES (self.* / hover) au contexte d'une
 * instance (op = nœud du plan, row = rangée/instance éphémère, bar = barre ; −1 =
 * statique). ABSENT = les bases T3 (self 0, hover 0) — un plan sans interaction
 * packe BYTE-IDENTIQUE à T3 (invariant de non-régression épinglé). */
export interface ScenePresentation {
  self(f: string, op: number, row: number, bar: number): number;
  hover(op: number, row: number, bar: number): 0 | 1;
}
export const PRES_BASE: ScenePresentation = { self: () => 0, hover: () => 0 };

/** les instances ÉPHÉMÈRES vivantes (pools/latches du runtime T4.b) + les effets
 * actifs — le pack ne connaît que les BARRES de naissance (le contexte per-barre
 * d'une instance est GELÉ à bornBar) ; l'état par-instance passe par `pres`. */
export interface EphemeralPack {
  /** instances vivantes du template RACINE `rootOp` (prim de pool / nœud d'action),
   * dans l'ordre des rangées (row = index d'instance). T5.c : `bornMs` = le t0 des
   * programmes d'animation per-instance (le fade-in d'un spawn part de SA naissance). */
  instancesOf(rootOp: number): ReadonlyArray<{ bar: number; bornMs?: number }>;
  /** effets de scène actifs — `flash` = voile plein-pane (colorPV brut du plan : le
   * PACK le résout, il a la palette hôte) ; T5.c : bounce/pulse/shake = programmes de
   * CANAL (bornMs/overMs = l'horloge, target = la cible résolue AU FIRE — l'overlay
   * les transporte en slots uniform, ruling ③ hit+pane). */
  effects(): ReadonlyArray<{ fx: string; colorPV: { p: string; v?: unknown; t?: string } | null; amp: number; bornMs?: number; overMs?: number; target?: unknown }>;
}

/** identité de PICK d'un draw (P3-T4.a — le picking opère sur les draws packés,
 * pick ≡ paint) : `op` = nœud du plan, `row` = rangée de repeat, `ib[j]` = barre de
 * l'instance j (−1 = statique). INVARIANT : ib.length === count, poussé EXACTEMENT
 * quand l'instance l'est (les skips na/when ne désalignent jamais) ; la sparkline
 * (identité de NŒUD, pas de barre) pousse −1 par segment. */
export interface SceneDrawId {
  op: number; row: number; ib: number[];
  /** T6R.c c2.a (ruling owner GO batch-pack) — identité PER-INSTANCE des draws
   * éphémères BATCHÉS : rows[j] = rangée de l'instance j (∥ ib ; length === count).
   * ABSENT = draw homogène (d.row, le monde existant). Présent ⟺ nœud éphémère
   * batché ⟺ alphaRoute FOLDÉE au pack (l'overlay ne re-sert JAMAIS l'alpha d'un
   * draw à rows[] — le servir doublerait l'opacité). */
  rows?: number[];
  /** c2.b — draws batchés ANIMÉS : offsets d'horloge per-instance (bornMs_j − t0RefMs,
   * ∥ rows) + la référence. L'overlay écrit slot.z=(now−t0RefMs)/ms, slot.w=1/ms ;
   * le kernel EphA calcule clock_j = slot.z − slot.w·t0s[j]. */
  t0s?: Float32Array;
  t0RefMs?: number;
  /** T6R.d d3 / T7.c #4 — le MODE de rot d'un draw seg (per-draw ; le PIVOT est désormais
   * PER-INSTANCE = i_anchor au stream) : 1 = contour de path (rot autour de i_anchor, MULTI-
   * ancre OK — borne de synchronie levée) ; absent/0 = milieu-du-segment (line/sparkline :
   * self-spin per-instance au VS). */
  segMode?: 0 | 1;
}

/** T5.c — un SLOT de programme d'animation attaché à un draw (le méta CPU ; l'overlay
 * per-frame en dérive l'uniform {sel, K, clock, stag} — DESIGN-flux-scene-anim §4/§5).
 * `k` est en unités de SLOT (slotScale du prop déjà appliqué) ; `unit` convertit au
 * RENDER (0 = px direct ; 1/2 = ×view.sx/sy SIGNÉ — les coords data restent
 * zoom-correctes sans repack) ; `pre` = ease CPU (cubicBezier/springCurve/outBack(s)) ;
 * `ref` = l'identité du gen au programme compilé (springs : bake/état par réf). */
export interface DrawAnimSlot {
  sel: number; k: number; unit: 0 | 1 | 2; ms: number;
  fin: boolean; settleZero: boolean; pre: ((t: number) => number) | null; ref: DrawPV;
  /** T7.j.1 — seed const d'un `rand(seed)` (méta CPU : l'overlay écrit ⌊ms⌋ ^ seed au
   * clock — le fil uniform ne change PAS) ; null = rand() nu / autres kinds. */
  seed: number | null;
  /** T7.j.1b — args CONST d'un `pick([...])` (méta CPU : l'overlay hash-sélectionne idx
   * per-frame [⌊nowMs⌋, le hash de rand] et écrit K = k·args[idx] — la valeur ne voyage
   * JAMAIS dans l'uniform GPU, genBase 0 inchangé) ; null = autres kinds. */
  pickArgs: readonly number[] | null;
}
export interface DrawAnim {
  slots: DrawAnimSlot[];
  /** pas d'horloge per-instance (columnProgress) : spread/max(1, count−1). */
  stag: number;
  /** T7.j.1 — stagger INTER-RANGS : pas d'horloge PER-DRAW des rangs d'un repeat staggé
   * (spread/(rows−1), rows = rangées du produit repeat) — l'overlay écrit le clock
   * biaisé `clock − rowStag·d.row` (rang 0 d'abord ; compose avec le col-stagger slot.w :
   * clock_i,row = (clock − rowStag·row) − stag·i — ZÉRO struct GPU, ZÉRO WGSL). 0 =
   * aucun rang à décaler (non-repeat, rangée unique, ÉPHÉMÈRE [t0 = bornMs per-instance,
   * la cadence de naissance EST le décalage], BATCHÉ [slot.w = msInv — différé-consigné,
   * le drop-compté existant]). */
  rowStag: number;
  /** T6R.d d4 — terme de BASE du canal alpha (animMeta.z = fa[14]) : const des
   * sweep/tween-sur-opacity (k·a) ; null = 0 au fil (rétro T5) ; spring-alpha :
   * null ici, l'overlay pose k·from RUNTIME per-frame. */
  alphaBase: number | null;
  /** t0 per-draw : bornMs de l'instance ÉPHÉMÈRE (attaché AU PACK — re-packé au spawn) ;
   * null = retenu (l'époque du plan, tenue par l'overlay). */
  t0Ms: number | null;
  /** programmes reconnus non transportables sur CE kernel/cap — comptés, jamais tus. */
  dropped: number;
  /** scratch uniform per-draw (16 floats — réécrit chaque frame par l'overlay). */
  f16: Float32Array;
  /** T7.e #8 — colorMix (shapes) : [B_fill, B_stroke] en u32 LE (rgbaToLE, opacité 1 —
   * le contrat p0.z/p0.w) ; null = aucun canal mix armé (le renderer laisse 0 —
   * byte-identique). Seule l'entrée du canal ARMÉ est lue par le kernel (sentinelle). */
  mixB: Uint32Array | null;
  /** T7.e (dernier volet) — bases aux packées unorm16 (fill = bits[0:16] | stroke = bits[16:32]<<16)
   * → animMeta.w en BIT-COPY (pokeU32 : le pattern peut être un NaN f32). Utilisé QUAND une jambe
   * porte à la fois un colorB (p0.z/w) ET une base : `sweep-du-t-de-mix` (base du t) et `fade(mix)`
   * (base de l'α). null = aucun (le renderer laisse animMeta.w à 0 — byte-identique, jamais lu sans
   * bit sel 13). Un bit 13 sur le slot correspondant aiguille le kernel vers CETTE base. */
  auxB: number | null;
  /** T7.f.3 — le P de l'affine-conteneur (canaux 12/13) : [P.x, P.y, flags 0, spare 0] en px,
   * STATIQUE per-draw → uniforme `parent` vec4 (écrit f32 direct AVANT le push — pas un motif
   * NaN, jamais pokeU32). P = le pivot `at` du GROUPE animé (mappé par les entrées de chaîne
   * STRICTEMENT extérieures — l'affine s'applique en DERNIER : P' = Outer(P), exact en 2D) OU
   * le centre propre de la feuille (xf'd, déjà chaîne-mappé) sans `at`. null = aucun canal
   * 12/13 armé (le renderer écrit 0 — byte-identique, le kernel rend l'identité). */
  parent: Float32Array | null;
}

/** un draw neutre — l'overlay le rejoue sur le renderer T3.b. `space:'data'` ⇒ le
 * vp per-draw [sx,tx,sy,ty] projette (pan/zoom sans repack) ; 'px' ⇒ vp identité.
 * T7.j.4 — `glow` : la BASE per-draw du halo (canal 14) = la valeur STATIQUE du prop
 * `glow` (scalarAt AVEC pk : un gen EN VOL bake à c = 0 — « peint = packé + K·c » ; au
 * settle/pack nu, la photographie genBase). Le renderer l'écrit dans u.parent.w (la lane
 * SPARE T7.f.3) ; absent (= 0/aucun glow) ⇒ la lane reste 0 = byte-identique. ÉVALUÉE AU
 * HOIST (i = −1, rangée du draw) : un glow per-barre/per-instance est hors-v1 (la lane
 * est per-draw — consigné, comme l'alphaRoute batchée). */
export type SceneDraw = SceneDrawId & { anim?: DrawAnim; glow?: number } & (
  | { k: 'shape'; shape: 0 | 1 | 2 | 3 | 4; space: 'data' | 'px'; data: Float32Array; count: number; alpha: number }
  | { k: 'seg'; space: 'data' | 'px'; data: Float32Array; count: number; alpha: number }
  | { k: 'mesh'; space: 'data' | 'px'; verts: Float32Array; vertCount: number; insts: Float32Array; count: number; alpha: number }
  | { k: 'tex'; mode: 0 | 1; texture: unknown; ext?: string; space: 'px'; data: Float32Array; count: number; alpha: number });

// ── §2 — outillage couleurs / scalaires ─────────────────────────────────────

/** plan u32 0xRRGGBBAA → unorm8x4 mémoire — S-E fold : UNE source (l'emitter moteur),
 * ré-exportée par le shim scene-geom (précédent edt8) ; re-export local conservé pour
 * les consommateurs flux existants de scene-pack. */
export { rgbaToLE } from './scene-geom.ts';

/** T7.e #9-out — bits u32 d'un f32. Le TERME DE BASE per-jambe d'un fade sweep/tween (k·a)
 * voyage dans p0.z/w EN BITS f32 (l'emplacement colorB #8, LIBRE quand la jambe fade — mix
 * XOR fade) ; le renderer les pose bit-exact (pokeU32) et le WGSL les relit `p0.z`/`p0.w` en
 * f32. Allocation FRAÎCHE par appel (fichier SANS état module-scope — T6R.a) : appelé au pack
 * d'un fade-OUT seul, jamais un chemin chaud. Miroir bit-exact de rgbaToLE côté couleur. */
export function f32bits(x: number): number {
  return new Uint32Array(new Float32Array([x]).buffer)[0];
}

/** T7.e (dernier volet) — DEUX bases per-jambe [0,1] packées unorm16 dans un u32 : fill = bits
 * [0:16], stroke = bits[16:32] (le WGSL relit `unpack2x16unorm` : .x = fill, .y = stroke). unorm16
 * sur [0,1] = < 1 LSB à la sortie 8-bit (byte-identique aux goldens). Sert `sweep-du-t-de-mix` (base
 * du facteur t) et `fade(mix)` (base de l'α) quand p0.z/w est déjà pris par le colorB du mix. Le
 * renderer pose ce u32 dans animMeta.w en BIT-COPY (pokeU32). null = base absente (quantifiée 0). */
function packAux(fillBase: number | null, strokeBase: number | null): number {
  const q = (x: number | null): number => (x === null ? 0 : Math.max(0, Math.min(65535, Math.round(x * 65535))));
  return (q(fillBase) | (q(strokeBase) << 16)) >>> 0;
}

/** T5.c — BAKE OVERRIDE des programmes d'animation ACTIFS (bâti par packScene, THREADÉ
 * en PARAMÈTRE jusqu'aux résolveurs — T6R.a : plus AUCUN état module-scope dans ce
 * fichier, l'état meurt avec la pile [throw-safe par construction ; hypothèse racine de
 * la classe de flake {AN-12, AN-19}, r13-A T5.c]).
 * `bake` : un gen porteur d'un programme EN VOL bake à sa valeur c = 0 (fin → côté a ;
 * ramp/périodiques/hold → 0 ; spring → from runtime) — « peint = packé + K·c(clock) ».
 * Purge r3 T5.c (HIGH contamination) : le settle est PER-RANGÉE (éphémères = t0
 * per-instance — la première instance settlée ne force plus ses cadettes) : une entrée
 * porte les rangées settlées, qui tombent au genBase = LA loi du settle (pick exact
 * post-settle) pendant que les autres volent encore (côté a).
 * `alpha` (purge r3 T5.c, HIGH alpha-bake) : racines d'OPACITÉ animées EN VOL — le fold
 * couleurs se fait à 1 (le canal alpha est MULTIPLICATIF : animA = clamp(K·c) porte la
 * courbe, design §2/§5 — la route alphaOnly T4.c fait pareil). Valeur = rangées
 * settlées (elles re-foldent l'opacité NATURELLE = la loi du settle), null = aucune. */
interface PackAnim {
  bake: Map<DrawPV, number | { v: number; rows: ReadonlyMap<number, number> }>;
  alpha: Map<DrawPV, ReadonlyMap<number, number> | null> | null;
}

/** valeur de BASE déterministe des générateurs strate-b (T3 — T5 anime). */
function genBase(g: string, args: readonly number[]): number {
  switch (g) {
    case 'ramp': return 1; // settle 0→1
    case 'spring': case 'hold': return args[0] ?? 0; // bord d'état : l'argument
    // T5.a (fix ruling ④) : settle = côté b de la PAIR = args[0] (déjà réduit par le case
    // pair de scalarAt) — args[1] est la DURÉE : l'ancien `args[1] ?? args[0]` la rendait
    // (`size: sweep(6->24, 2s)` packait 2000) pendant que l'évaluateur d'ACTIONS
    // (scene-events:443) faisait, lui, le bon settle. Les deux chemins convergent ; la
    // courbe T5 (transport A) atterrit exactement ici à u ≥ 1 (settle-rebake).
    case 'sweep': case 'tween': return args[0] ?? 0;
    case 'lerp': { const [a, b, t] = args; return (a ?? 0) + ((b ?? 0) - (a ?? 0)) * (t ?? 0); }
    default: return 0; // throb/noise/rand/wave/hover/now/since/pick — base neutre
  }
}

// évaluation TOTALE d'un DrawPV scalaire au contexte (barre i, résidus strate-b via
// l'état de PRÉSENTATION [self/hover — bases T3 par défaut], screen.* résolus contre
// le rect) — le packer est le CHEMIN PEINT. `op` = nœud du plan (l'identité que
// self/hover consultent ; −1 = hors-nœud). `pk` = bake d'animation du pack courant
// (T6R.a : threadé, jamais module-scope). TOTAL-FINI : chaque sortie est un fini ou
// null — les feuilles provider (self/hover) et gen sont GATÉES (un provider ou une
// arithmétique hors-domaine rend na, jamais un NaN/±Inf vers les écritures GPU).
function scalarAt(v: DrawPV, scene: DrawScene, i: number, view: SceneViewBox, hosts: SceneHosts, row = 0, pres: ScenePresentation = PRES_BASE, op = -1, pk: PackAnim | null = null): number | null {
  switch (v.r) {
    case 'per': return scalarAt(v.vals[Math.min(row, v.vals.length - 1)], scene, i, view, hosts, row, pres, op, pk);
    case 'num': return v.v;
    case 'na': return null;
    case 'dur': return v.ms;
    case 'span': return v.bars;
    case 'color': return v.v;
    case 'screen': {
      const { x, y, w, h } = view.rect;
      switch (v.f) {
        case 'w': return w; case 'h': return h;
        case 'cx': return x + w / 2; case 'cy': return y + h / 2;
        case 'left': return x; case 'right': return x + w;
        case 'top': return y; case 'bottom': return y + h;
        default: return null; // inatteignable pour un plan validé (T6 : SCREEN_FIELDS clos) — na, total au paint
      }
    }
    case 'self': {
      const s = pres.self(v.f, op, row, i); // état de présentation (T4.b — base 0 absent)
      return Number.isFinite(s) ? s : null; // T6R.a : provider hors-domaine → na
    }
    case 'gen': {
      let out: number;
      if (v.g === 'hover' && v.args.length === 0) out = pres.hover(op, row, i); // per-instance (T4.b)
      else {
        const bake = pk?.bake.get(v); // T5.c — programme EN VOL : bake zéroé (rangée settlée → genBase, purge r3)
        if (bake !== undefined && (typeof bake === 'number' || !bake.rows.has(row))) {
          out = typeof bake === 'number' ? bake : bake.v;
        } else {
          const args = v.args.map((a) => scalarAt(a, scene, i, view, hosts, row, pres, op, pk) ?? 0);
          out = genBase(v.g, args);
        }
      }
      return Number.isFinite(out) ? out : null; // T6R.a : gen/provider hors-domaine (lerp aux bornes, hover forgé) → na
    }
    case 'mod': {
      const a = scalarAt(v.a, scene, i, view, hosts, row, pres, op, pk);
      const b = scalarAt(v.b, scene, i, view, hosts, row, pres, op, pk);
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
      const a = scalarAt(v.a, scene, i, view, hosts, row, pres, op, pk);
      return a === null ? null : -a;
    }
    case 'pair': {
      // T7.j.2 — NAISSANCE bare-pair : un sweep(a→b) implicite EN VOL bake côté a (pk.bake,
      // clé = LE PV pair [genRef du prog] — le miroir exact du case 'gen' ; rangée settlée
      // → chute au côté b, la loi du settle per-rangée). Pack NU / paire non-armée (segment,
      // peinture, non-const) : côté b — le settle historique, byte-identique au repos.
      const bake = pk?.bake.get(v);
      if (bake !== undefined && (typeof bake === 'number' || !bake.rows.has(row))) {
        const bv = typeof bake === 'number' ? bake : bake.v;
        return Number.isFinite(bv) ? bv : null; // total-fini (miroir case 'gen')
      }
      return scalarAt(v.b, scene, i, view, hosts, row, pres, op, pk); // settle = côté b (T5 anime a→b)
    }
    default:
      // col/bar/isLast/lastBar : strate-a pure — l'évaluateur PARTAGÉ (parité)
      return evalScalarPV(v, scene, i);
  }
}

/** T7.e #8 — opérande couleur d'un gen mix (color/token SEULS — la forme que
 * mixPaintProg gate) → u32 plan ; null = non-couleur (forge const-at-paint-root) :
 * totalité, JAMAIS un u32 garbage lu comme couleur. */
function mixOperandU32(v: DrawPV | undefined, hosts: SceneHosts): number | null {
  if (!v) return null;
  if (v.r === 'color') return v.v >>> 0;
  if (v.r === 'token') return hosts.token(v.t) >>> 0;
  return null;
}

/** couleur d'une prop paint (color/token/pair) → u32 plan 0xRRGGBBAA (null = absente). */
function paintAt(v: DrawPV | undefined, scene: DrawScene, i: number, view: SceneViewBox, hosts: SceneHosts, row = 0, pres: ScenePresentation = PRES_BASE, op = -1, pk: PackAnim | null = null): number | null {
  if (!v) return null;
  if (v.r === 'per') return paintAt(v.vals[Math.min(row, v.vals.length - 1)], scene, i, view, hosts, row, pres, op, pk);
  if (v.r === 'color') return v.v >>> 0;
  if (v.r === 'token') return hosts.token(v.t) >>> 0;
  if (v.r === 'pair') return paintAt(v.b, scene, i, view, hosts, row, pres, op, pk); // settle
  if (v.r === 'gen' && v.g === 'mix') {
    // T7.e #8 — gen de PEINTURE : A = la couleur BAKÉE (i_fill/i_stroke), B part à
    // l'uniforme p0.z/w (attache). LOI DU PEINT (miroir du canal scalaire) :
    //   · EN VOL (bake armé pk, rangée non settlée) → A EXACT (« peint = packé + mix(t) ») ;
    //   · rangée SETTLÉE ou pack NU → la PHOTOGRAPHIE du repos : fin non-settleZero
    //     ⇒ t = clamp01(K) (le c(1) du kernel) → oklabMix CPU (color-value — la
    //     référence ; pop GPU→CPU < 1 LSB, classe settles) ; périodiques/hold ⇒ t = 0 → A.
    //   · courbe NON reconnue (BASE — mixPaintProg null) : fold CPU au t scalaire
    //     (la sémantique const du lang — mix(A,B,0.5) forgé peint le fold) ; t na → A.
    // Totalité : A non-couleur → na (instance skippée, le trou existant) ; B non-couleur
    // → « pas de mix » (couleur A). Jamais un throw, jamais un garbage.
    // ⚠ SEG/MESH (canal mix KCH-droppé — hors v1 shapes) : le GPU ne mixe JAMAIS. En PROD les
    // 3 packScene threadent animCtx (scene-overlay) ⇒ le genRef droppé n'entre pas dans settled
    // ⇒ bake=0 ⇒ EN VOL rend A STABLE (aucun flicker). Un pack NU DIRECT (tests, ou un futur
    // renderer static-export SANS overlay) photographierait B pour une courbe FINIE ⇒ nu(B) ≠
    // armé(A) : piège LATENT consigné (relecteur A r1 Finding 2, LOW — registre T7 ; non shippable).
    const a = mixOperandU32(v.args[0], hosts);
    if (a === null) return null;
    const b = mixOperandU32(v.args[1], hosts);
    const prog = mixPaintProg('fill', v); // ch indifférent ici (kind/k/fin seuls — MÊME acceptation que l'extraction)
    if (prog) {
      const bake = pk?.bake.get(prog.genRef);
      if (bake !== undefined && (typeof bake === 'number' || !bake.rows.has(row))) return a; // EN VOL : côté a EXACT
      // T7.e (dernier volet) — settle = base + delta = clamp01(baseA + k) : pour un `sweep-du-t-de-mix`
      // (mix(a,b,sweep(0.2,0.8))) le t de repos est baseA(0,2) + k(0,6) = 0,8 (côté b) ; byte-id : baseA
      // null/0 (mix plein #8) ⇒ clamp01(k) INCHANGÉ (le settle plein t = clamp(K), miroir animMix c(1)).
      // dernier volet (arbitre owner) — baseA CLAMPÉE [0,1] AVANT la somme (MIROIR de l'aux GPU packAux/unorm16
      // qui clampe [0,65535]) : un mix-t FORGÉ hors-[0,1] (sweep(-0.2,0.8)) rend le MÊME t CPU↔GPU (fin du
      // settle-pop) ; baseA ∈ [0,1] (mix-t valide) ⇒ le clamp interne = identité ⇒ byte-identique (#8 intact).
      const tRest = prog.fin && !prog.settleZero ? Math.max(0, Math.min(1, Math.max(0, Math.min(1, prog.baseA ?? 0)) + prog.k)) : 0;
      if (tRest === 0 || b === null) return a;
      const mixed = oklabMix(a, b, tRest);
      return mixed === mixed ? mixed >>> 0 : a; // na-propagation d'oklabMix → A (total)
    }
    if (b === null) return a;
    const t = v.args[2] ? scalarAt(v.args[2], scene, i, view, hosts, row, pres, op, pk) : null;
    if (t === null || !(t > 0)) return a; // t na/≤0 : A EXACT (zéro aller-retour CPU)
    const mixed = oklabMix(a, b, Math.min(1, t));
    return mixed === mixed ? mixed >>> 0 : a;
  }
  if (v.r === 'gen' && v.g === 'fade') {
    // T7.e #9 — gen de PEINTURE `fade(A, courbe)` = withAlpha(A, courbe) : l'alpha
    // PROPRE de A est REMPLACÉ par la courbe, portée par les canaux per-jambe 10/11
    // (animAlphaLeg, défaut 1). LOI DU PEINT UNIFORME (≠ mix : pas de photographie
    // en-vol/settle) : alpha FORCÉ à 255 — le bake normal (rgbaToLE × opacAt) rend
    // i_fill.a = opacAt, le FS ×animAlphaLeg(courbe) compose opacAt·courbe = fade ×
    // opacité-draw. Le repos d'une finie K=1 (c(1) = 1 — le cas lang `fade(A, ramp())`)
    // y retombe EXACT (settle-refold byte-identique) ; un K<1 forgé (0.5·ramp()) pope
    // K→1 au settle solo — classe LATENTE consignée (même famille que le piège
    // nu≠armé du mix, registre T7). Canal droppé (KCH seg/mesh/tex, cap slots) : le
    // GPU joue ×1 ⇒ A@255 statique — total, jamais un flicker.
    // Totalité : A non-couleur (forge const-at-paint-root) → na (le trou existant) ;
    // courbe non reconnue (spring/amp/const forgé — fadePaintProg null, canal jamais
    // armé) → A@255 STATIQUE (fade(A, const) ne descend JAMAIS ici : le lang le fold en
    // withAlpha plan-données). Jamais un throw, jamais un garbage.
    // T7.e (dernier volet) — `fade(mix(...))` NICHÉ : A est un gen mix ⇒ la photo de A est
    // la PHOTOGRAPHIE du mix interne (récursion paintAt : côté a en vol / fold-settle au
    // repos), alpha forcé 255 (le canal fade pilote l'alpha). Le TRIPLE (fade d'un mix
    // partiel) atterrit ICI aussi (nestedFadeMix l'a filtré → base-compté) : couleur
    // mixée-settle @ alpha faded, STATIQUE mais compté. A hors-mix : mixOperandU32 (couleur).
    const inner = v.args[0];
    const a = (inner && inner.r === 'gen' && inner.g === 'mix')
      ? paintAt(inner, scene, i, view, hosts, row, pres, op, pk)
      : mixOperandU32(inner, hosts);
    return a === null ? null : (a | 0xff) >>> 0;
  }
  const s = scalarAt(v, scene, i, view, hosts, row, pres, op, pk); // colonne couleur (feed u32 en f64)
  return s === null ? null : s >>> 0;
}

// ── §3 — coordonnées : classification data/px + résolution ──────────────────

/** T7.c #2 — GARDE F3 des résolveurs fx-conteneur : une valeur f64 FINIE mais ≥ 3,4e38
 * (f32-max) devient ±Inf à l'écriture Float32. Pour une ÉCHELLE (multiplicative) ça fait
 * EXPLOSER la géométrie (flash plein écran) ; pour une rotation, cos/sin(Inf)=NaN. On
 * retombe à 0 : échelle 0 = collapse INVISIBLE (loi na→omise T6R.a) ; rotation 0 =
 * orientation de base. Total, prévisible, jamais d'Inf/NaN au buffer. Math.fround teste
 * la représentabilité f32 (fround(v) = ±Inf dès |v| dépasse ~3,4028e38 = f32-max). */
const f32z = (v: number): number => (Number.isFinite(Math.fround(v)) ? v : 0);

/** T7.k (registre #2, clôture de la fenêtre F3 côté COORDONNÉES) : un px f64 FINI mais
 * non-représentable f32 (|v| > ~3,4028e38) devenait ±Inf à l'écriture Float32 du stream —
 * sommet clippé GPU (bénin) mais Inf AU BUFFER. Décidé CPU désormais : fini-ET-f32 ou null
 * ⇒ l'instance est OMISE (loi T6R.a « composante morte → omise » — même issue visuelle que
 * le clip, déterministe, zéro Inf/NaN au buffer). Le VALIDATEUR ne peut PAS porter cette
 * borne (les valeurs viennent des FEEDS — data-driven, rien à voir à la compile) ⇒
 * l'assemblage est le seul point TOTAL. RULING owner 2026-07-24.
 * PERF (mandat) : le fast-path est UNE comparaison f64 (borne sûre < f32-max) — seuls les
 * bord/NaN/hors-borne paient le fround EXACT (représentabilité décidée par fround même). */
const F32_SAFE = 3.4028e38; // strictement < f32-max : en-deçà, représentable à coup sûr
const pxOrNull = (v: number): number | null => ((v < F32_SAFE && v > -F32_SAFE) || Number.isFinite(Math.fround(v)) ? v : null);
/** T7.k r1-B : plafond du loop d'émission sparkline — la décimation vise ≤ 1 émission par
 * colonne de px ; aucune vignette réelle n'excède un viewport (~8k px). Sans lui, une
 * largeur LÉGALE-énorme (1e8, f32-représentable) déroulerait 100 M d'itérations (DoS). */
const MAX_SPARK_PX = 8192;

interface CoordOut { x: number; y: number }

/** un PV de coordonnée est-il PUR-DATA (rideable par le vp GPU) ? */
function coordIsPureData(v: DrawPV | undefined): boolean {
  if (!v) return false;
  if (v.r !== 'coord') return false;
  if (v.space !== 'data') return false;
  // T7.b — un axe Y non-prix (volume/sous-pane) NE PEUT PAS rider l'affine PRIX du vp GPU :
  // il doit passer par componentPx (px-space, yVol/yPane). L'axe prix (yAxis absent) garde
  // le fast-path data-space (byte-identique). Sans ce garde, un coord volume serait
  // price-projeté au vertex shader (mis-render silencieux).
  if (v.yAxis !== undefined) return false;
  const pure = (c: DrawPV | null, top: boolean): boolean => {
    if (c === null) return true;
    switch (c.r) {
      case 'num': case 'na': case 'col': case 'bar': case 'lastBar': case 'isLast': return true;
      case 'mod': return pure(c.a, false) && pure(c.b, false);
      case 'neg': return pure(c.a, false);
      // per NICHÉ sous mod/neg : coordData.comp n'unwrap le per qu'au TOP-LEVEL et
      // evalScalarPV n'a pas de case per ⇒ pack-throw (A-r6-1, contrat « plan validé
      // ⇒ jamais un throw ») — on le route en PX, où componentPx/scalarAt récursent.
      case 'per': return top ? c.vals.every((r) => pure(r, false)) : false;
      default: return false; // anchor/screen/gen/pair… ⇒ px-space
    }
  };
  return pure(v.x, true) && pure(v.y, true);
}

/** résout une composante de coord en px (ancres : base data→projetée puis ±dxPx). */
function componentPx(v: DrawPV | null, axis: 'x' | 'y', scene: DrawScene, i: number, view: SceneViewBox, hosts: SceneHosts, space: 'data' | 'screen' | 'neutral', row = 0, pres: ScenePresentation = PRES_BASE, op = -1, pk: PackAnim | null = null, yAxis: YAxis | undefined = undefined): number | null {
  if (v === null) return axis === 'x' ? view.sx * scene.lastBar + view.tx : null; // x absent = barre live (comète)
  if (v.r === 'per') return componentPx(v.vals[Math.min(row, v.vals.length - 1)], axis, scene, i, view, hosts, space, row, pres, op, pk, yAxis);
  if (v.r === 'anchor') {
    const base = componentPx(v.base, axis, scene, i, view, hosts, space, row, pres, op, pk, yAxis);
    if (base === null) return null;
    const px = base + v.dxPx;
    return pxOrNull(px); // T6R.a débordement d'ancre → na ; T7.k : fini-ET-f32 (jamais un ±Inf au stream)
  }
  if (v.r === 'screen') { const s = scalarAt(v, scene, i, view, hosts, row, pres, op, pk); return s === null ? null : pxOrNull(s); } // T7.k CEINTURE (champs VIEW bornés par construction — inatteignable sans vue forgée, non-mutée)
  const raw = scalarAt(v, scene, i, view, hosts, row, pres, op, pk);
  if (raw === null) return null;
  if (space === 'data') {
    // T6R.a : l'affine sur un raw AUTEUR extrême déborde, et yProject est une fn HÔTE
    // (makePriceToY : log d'un prix ≤ 0 rend NaN) — fini-F64-ou-null. T7.k FERME la
    // fenêtre f32 résiduelle (finie-f64 ≥ 3,4e38 → ±Inf au store Float32) : pxOrNull
    // exige la représentabilité f32 — l'instance est omise au lieu d'écrire Inf.
    if (axis === 'x') { const px = view.sx * raw + view.tx; return pxOrNull(px); }
    // T7.b — routage de l'axe Y (multi-échelle §4.5) : yAxis absent ⇒ PRIX (yProject ??
    // affine — chemin T3, BYTE-IDENTIQUE) ; vol ⇒ bande volume hôte ; pane ⇒ sous-pane
    // matchée par son échelle. Projecteur absent OU pane non-matchée ⇒ null ⇒ instance
    // SKIPPÉE (jamais un mis-render sur le prix ; patron T6R.a « composante morte → omise »).
    const py = yAxis === undefined ? (view.yProject ? view.yProject(raw) : view.sy * raw + view.ty)
      : yAxis.a === 'vol' ? (view.yVol ? view.yVol(raw) : null)
      : (view.yPane ? view.yPane(raw, yAxis.s) : null);
    return py === null ? null : pxOrNull(py);
  }
  return pxOrNull(raw); // screen/neutral : px logiques directs — T7.k : fini-ET-f32-ou-null
}

function coordPx(v: DrawPV | undefined, scene: DrawScene, i: number, view: SceneViewBox, hosts: SceneHosts, row = 0, pres: ScenePresentation = PRES_BASE, op = -1, pk: PackAnim | null = null): CoordOut | null {
  if (!v || v.r !== 'coord') return null;
  const x = componentPx(v.x, 'x', scene, i, view, hosts, v.space, row, pres, op, pk);
  const y = componentPx(v.y, 'y', scene, i, view, hosts, v.space, row, pres, op, pk, v.yAxis); // T7.b — l'axe Y du coord route la projection
  return x === null || y === null ? null : { x, y };
}

/** coord DATA brute (streams data-space — le vp GPU projettera). */
function coordData(v: DrawPV | undefined, scene: DrawScene, i: number, row = 0): CoordOut | null {
  if (!v || v.r !== 'coord') return null;
  const comp = (c: DrawPV | null, live: boolean): number | null => {
    if (c === null) return live ? scene.lastBar : null;
    if (c.r === 'per') c = c.vals[Math.min(row, c.vals.length - 1)];
    const s = evalScalarPV(c, scene, i);
    // T7.k : le fast-path DATA stocke la valeur BRUTE au stream f32 (le vp GPU ride
    // l'affine) — même fenêtre f32 que le chemin px, même loi (omise, jamais ±Inf)
    return s === null ? null : pxOrNull(s);
  };
  const x = comp(v.x, true);
  const y = comp(v.y, false);
  return x === null || y === null ? null : { x, y };
}

// ── §4 — le pack par nœud ───────────────────────────────────────────────────

const SHAPE_OF: Readonly<Record<string, 0 | 1 | 2 | 3 | 4>> = Object.assign(Object.create(null), {
  dot: 0, circle: 0, ring: 1, square: 2, rect: 2, triangle: 3, poly: 4, backdrop: 2,
});

export interface NodePackState {
  /** géométrie de path tessellée UNE fois (cmds statiques par construction). */
  mesh?: { verts: Float32Array; vertCount: number; outline: number[][] } | null;
}

function pushShape(f: number[], u: Array<[number, number]>, x: number, y: number, hw: number, hh: number, rot: number, fill: number | null, stroke: number | null, sw: number, param: number, opacity: number, iAmp = 1): void {
  // T7.k r1-A : les PRODUITS taille×échelle (sizeAt gaté × gsI gaté — chacun f32-sûr SEUL)
  // débordent ENSEMBLE ⇒ collapse AU write, le funnel de TOUS les kernels shape (ib-safe :
  // le push a toujours lieu, loi F3fx « collapse ≠ skip ») ; positions gatées AMONT (xf/coord).
  hw = f32z(hw); hh = f32z(hh); rot = f32z(rot); sw = f32z(sw); param = f32z(param);
  const o = f.length;
  f.push(x, y, hw, hh, rot, 0, 0, sw, param, iAmp); // T7.d #10 — [9] = i_amp (amp:feed per-instance ; défaut 1 ⇒ anim byte-inerte hors bit sel 12)
  u.push([o + 5, fill === null ? 0 : rgbaToLE(fill, opacity)]);
  u.push([o + 6, stroke === null ? 0 : rgbaToLE(stroke, opacity)]);
}

/** packe la scène ENTIÈRE en draws neutres (ordre de document §7.1 — painter's order).
 * T4.b : `pres` = l'état de présentation (self/hover — absent : bases T3, byte-parité) ;
 * `eph` = les instances éphémères vivantes (pools/latches) — les templates éphémères
 * (prog.ephemeralOps) ne packent JAMAIS au retenu, et packent PER-INSTANCE (rangée =
 * instance, feuilles per-barre GELÉES à la barre de naissance) quand eph est fourni.
 * T4.c : `onlyOps` = repack PARTIEL (les nœuds listés seuls ; op −1 = le pseudo-op
 * des EFFETS) — l'overlay fusionne par buckets, ordre peintre préservé par op. */
/** contexte d'animation du pack (tenu par l'overlay) : rangées settlées par genRef
 * (rangée → t0 AU SETTLE — l'identité d'instance, purge r3 : le wrapper réconcilie
 * contre le pool) + états from des springs. */
export interface SceneAnimCtx {
  settled: Map<DrawPV, Map<number, number>>;
  springFrom: ReadonlyMap<DrawPV, number>;
  /** T6R.d d4 — les springs EN VOL (le fold-à-1 d'un spring-sur-opacity ne s'arme
   * qu'en vol : immobile, l'opacité NATURELLE (= to via bake from) reste peinte). */
  springLive: ReadonlySet<DrawPV>;
}

export function packScene(scene: DrawScene, view: SceneViewBox, hosts: SceneHosts, cache?: Map<number, NodePackState>, pres: ScenePresentation = PRES_BASE, eph?: EphemeralPack, onlyOps?: ReadonlySet<number>, animCtx?: SceneAnimCtx): SceneDraw[] {
  // T5.c — BAKE ZÉROÉ des programmes d'animation ACTIFS (« peint = packé + K·c ») :
  // fin → côté a (le départ) ; ramp/périodiques/hold → 0 ; spring → from RUNTIME
  // (animCtx.springFrom — l'overlay le tient au tick). Une RANGÉE settlée (animCtx.
  // settled) reste au genBase = la loi du settle (pick exact post-settle) ; les autres
  // rangées du même gen volent encore (purge r3 : per-rangée, éphémères indépendants).
  const anims = scene.prog.anim;
  let bakeMap: PackAnim['bake'] | null = null;
  let alphaPvs: PackAnim['alpha'] = null;
  // RÉCONCILIATION éphémère (purge r3) : une rangée settlée dont l'instance est morte
  // ou RE-NÉE (bornMs ≠ t0 du settle — respawn/latch re-armé/compaction de rangées)
  // n'est plus settlée : elle REJOUE sa courbe (bake côté a + slot re-attaché).
  if (animCtx && eph && animCtx.settled.size) {
    const nodes = scene.prog.nodes;
    for (let op = 0; op < anims.length; op++) {
      const na = anims[op];
      if (!na || !scene.prog.ephemeralOps.has(op)) continue;
      for (const pr of na.progs) {
        const rows = animCtx.settled.get(pr.genRef);
        if (!rows?.size) continue;
        const insts = eph.instancesOf(rootOpOf(nodes, op)) as ReadonlyArray<{ bornMs?: number } | undefined>;
        for (const [r, t0] of rows) {
          const inst = insts[r];
          if (!inst || (typeof inst.bornMs === 'number' && inst.bornMs !== t0)) rows.delete(r);
        }
        if (rows.size === 0) animCtx.settled.delete(pr.genRef);
      }
    }
  }
  // le bake zéroé ne s'ARME que piloté par l'overlay (animCtx) : un packScene NU
  // (tests, parité, pick direct) photographie le SETTLE (genBase) — l'ancien monde.
  // T6R.a : les maps sont LOCALES et threadées en paramètre (pk) — zéro module-scope,
  // throw-safe par construction (l'état meurt avec la pile, plus de try/finally).
  if (animCtx) for (let op = 0; op < anims.length; op++) {
    const na = anims[op];
    if (!na) continue;
    for (const pr of na.progs) {
      // T7.j.3 — un prog GATE (anim-de-when) n'est NI un bake NI un fold : son genRef vit
      // dans nd.when (jamais une prop — aucun scalarAt de prop ne le résout) et il ne doit
      // SURTOUT pas armer le fold alpha (l'opacité STATIQUE du nœud gaté reste foldée aux
      // couleurs — le gate multiplie 0/1 PAR-DESSUS ; armé, un `opacity: 0.8` aurait foldé
      // à 1 et le repos aurait peint 255). Jamais settlé (périodiques/vifs seuls).
      if (pr.gate !== undefined) continue;
      const rows = animCtx.settled.get(pr.genRef);
      let bake = 0;
      if (pr.needsRuntime) {
        const from = animCtx?.springFrom.get(pr.genRef);
        if (from === undefined) continue; // spring sans état runtime : genBase (cible) — immobile au 1er pack
        bake = from;
      } else if (pr.kind === 1 && (!pr.settleZero || pr.fromOp !== undefined)) { // fin (sweep/tween/ramp/bare-pair) : côté a
        // T7.f.3 — un prog HÉRITÉ fin (fromOp — settleZero repurposé « ne settle-marque
        // jamais », il TIENT c(u≥1)=1 au fil) bake son côté a AUSSI : le fold ROT du
        // conteneur transporté lit CE bake (groupFx, rCarried) — peint = k·a + K·c,
        // l'invariant additif (sweep(0,2→0,9) fold 0,2, le slot porte 0,7·c). ch13 : côté
        // a ≡ 0 (v1 exige a = 0) ; ch0 : le bake n'est jamais lu (fold skippé/pk-null) —
        // byte-inertes tous deux.
        const g = pr.genRef;
        if (g.r === 'pair') {
          // T7.j.2 — NAISSANCE bare-pair : genRef EST le PV pair (sweep implicite a→b) —
          // côté a EXACT, num | neg(num) : le MIROIR du constOf d'extraction (barePairProg
          // exige les DEUX côtés const — le 0 de repli est une défense inatteignable).
          bake = g.a.r === 'num' ? g.a.v : g.a.r === 'neg' && g.a.a.r === 'num' ? -g.a.a.v : 0;
        } else if (g.r === 'gen' && (g.g === 'sweep' || g.g === 'tween')) {
          const pa = g.args[0];
          bake = pa && pa.r === 'pair' && pa.a.r === 'num' ? pa.a.v : 0;
        } else bake = 0; // ramp : départ 0
      } // hold/périodiques : 0
      // alpha (purge r3) : le fold couleurs d'une opacité animée se fait à 1 — animA
      // = clamp(K·c) porte la courbe (multiplicatif) ; les rangées settlées re-foldent
      // l'opacité NATURELLE (le gen y tombe au genBase via bake.rows ci-dessous).
      if (pr.ch === ANIM_CH.alpha) {
        // d4 — un spring-alpha IMMOBILE n'arme PAS le fold (l'opacité naturelle = to
        // par le bake from est LA valeur — la folder à 1 peindrait 255 au repos)
        if (!(pr.needsRuntime && !animCtx.springLive.has(pr.genRef))) {
          // T7.f.2 — prog HÉRITÉ (fromOp) : l'armement vise LA PV opacity du CONTENEUR
          // (groupFx la skippe en vol — anti-double-compte), JAMAIS l'opacity propre de
          // la feuille (elle resterait foldée à 1 à tort pendant que le slot ne porte
          // QUE la courbe du conteneur). rows = settled du genRef CONTENEUR — null à
          // vie (le slot hérité ne settle-marque jamais : settleZero + hors-batch).
          const opv = scene.prog.nodes[pr.fromOp ?? op].props.opacity;
          if (opv) (alphaPvs ??= new Map()).set(opv, rows?.size ? rows : null);
        }
      }
      (bakeMap ??= new Map()).set(pr.genRef, rows?.size ? { v: bake, rows } : bake);
    }
  }
  const pk: PackAnim | null = bakeMap ? { bake: bakeMap, alpha: alphaPvs } : null;
  return packSceneInner(scene, view, hosts, cache, pres, eph, onlyOps, animCtx, pk);
}

/** racine du template éphémère (l'ancêtre top-level — pools = prims plates,
 * latches = groupe d'action + descendants) : l'identité des instances. */
/** T6R.c c2.a — fusionne les draws PER-RANGÉE consécutifs d'un nœud éphémère batchable
 * (un par instance, émis par les cases INTACTES) en draws count-N à identité
 * per-instance (rows[] ∥ ib[]). Groupes par signature (k, shape, space, alpha) —
 * seuls 'shape'/'seg' arrivent ici (prédicat ephBatch : streams homogènes stride
 * 9/6, data = CONCAT EXACTE des sources ⇒ parité octets par construction). Une
 * rangée SOLO (split-on-target) coupe le groupe et reste telle quelle ; l'ordre
 * peintre est préservé (consécutifs seuls). Un groupe de 1 est ANNOTÉ rows[]
 * (représentation uniforme — les consommateurs et c2.b ne branchent qu'une fois).
 * c2.b — `settledRows` (marques de settle per-rangée, réconciliées AVANT par le
 * wrapper) : la rangée settlée reçoit la SENTINELLE t0s[j] = −1 — ses octets sont
 * au genBase (bake.rows per-case), le kernel EphA rend le delta NEUTRE (animDelta 0,
 * animAlpha 1) au lieu de re-poser K·c(1) dessus (le double-comptage du batch mixte). */
function mergeEphRowDraws(draws: SceneDraw[], from: number, solo: ReadonlySet<number> | null, insts: ReadonlyArray<{ bar: number; bornMs?: number }>, settledRows: ReadonlySet<number> | null = null): void {
  if (draws.length - from < 1) return;
  const out: SceneDraw[] = [];
  let g: Array<SceneDraw & { data: Float32Array }> = [];
  const flush = (): void => {
    if (g.length === 0) return;
    const first = g[0];
    const t0Of = (row: number): number => insts[row]?.bornMs ?? 0;
    if (g.length === 1) {
      const rows: number[] = [];
      for (let q = 0; q < first.count; q++) rows.push(first.row);
      const ref1 = t0Of(first.row);
      out.push({ ...first, rows, t0s: Float32Array.from(rows, (r) => (settledRows?.has(r) ? -1 : 0)), t0RefMs: ref1 });
    } else {
      let total = 0;
      for (const d of g) total += d.data.length;
      const data = new Float32Array(total);
      const ib: number[] = [];
      const rows: number[] = [];
      let o = 0;
      let count = 0;
      for (const d of g) {
        data.set(d.data, o);
        o += d.data.length;
        ib.push(...d.ib);
        for (let q = 0; q < d.count; q++) rows.push(d.row);
        count += d.count;
      }
      let ref = Infinity;
      for (const r of rows) { const t = t0Of(r); if (t < ref) ref = t; }
      if (!Number.isFinite(ref)) ref = 0;
      // ref = min sur TOUTES les rangées (settlées comprises — leur t0 n'importe plus
      // [sentinelle] mais l'inclure garde ref stable et les offsets ≥ 0 par construction)
      const t0s = Float32Array.from(rows, (r) => (settledRows?.has(r) ? -1 : t0Of(r) - ref));
      out.push({ ...(first as SceneDraw & { k: 'shape' | 'seg'; data: Float32Array }), data, count, ib, rows, t0s, t0RefMs: ref } as SceneDraw); // cast : le spread d'UNION ne se re-narrow pas (seuls shape/seg entrent, garde du walk)
    }
    g = [];
  };
  for (let i = from; i < draws.length; i++) {
    const d = draws[i];
    if (solo?.has(d.row) || d.k === 'mesh' || d.k === 'tex') { flush(); out.push(d); continue; } // solo/inattendu : tel quel (défense — le prédicat n'émet que shape/seg)
    if (g.length > 0) {
      const f = g[0];
      const compat = f.k === d.k && f.space === d.space && f.alpha === d.alpha
        && (f.k !== 'shape' || d.k !== 'shape' || f.shape === d.shape);
      if (!compat) flush();
    }
    g.push(d as SceneDraw & { data: Float32Array });
  }
  flush();
  draws.length = from;
  for (const d of out) draws.push(d);
}

export function rootOpOf(nodes: readonly DrawNode[], op: number): number {
  let idx = op;
  let p = nodes[op].parent;
  while (p >= 0) { idx = p; p = nodes[p].parent; }
  return idx;
}

function packSceneInner(scene: DrawScene, view: SceneViewBox, hosts: SceneHosts, cache: Map<number, NodePackState> | undefined, pres: ScenePresentation, eph: EphemeralPack | undefined, onlyOps: ReadonlySet<number> | undefined, animCtx: SceneAnimCtx | undefined, pk: PackAnim | null): SceneDraw[] {
  const draws: SceneDraw[] = [];
  const nodeCache = cache ?? new Map<number, NodePackState>();
  const { nodes } = scene.prog;
  const ephOps = scene.prog.ephemeralOps;

  // héritage de GROUPE : opacity (×) et rotate (+, composition PER-CHILD — le corpus
  // scellé exerce group rotate ; sans `at` de groupe la rotation-autour-d'ancre n'est
  // pas définie ⇒ chaque enfant tourne SA géométrie sur SON ancre — sémantique
  // consignée, à ratifier T7 ; `stagger` = T5 animation, méta const). Les paths
  // tournent leur géométrie LOCALE autour de l'ancre (exact) ; les segs 1/2-points ne
  // portent pas de rotation propre.
  // T6R.b b4 — fx de conteneur PER-BARRE : une prop opacity/rotate/scale d'ancêtre à
  // feuille per-barre SORT du fold statique (part NEUTRE ici) et se résout
  // PER-INSTANCE (fxOpacityAt/rotI/scaleI — contexte i de l'instance ; i=−1
  // [descendant statique] ⇒ barre LIVE, extension B' : le « master dimmer » agit
  // aussi sur les enfants const). Le pivot (`at`) RESTE statique (table) ; les per de
  // conteneur restent à rangée 0 (loi consignée draw-list:434). Un plan sans fx
  // per-barre garde dyn=null et le chemin hoisté à l'octet près.
  interface GroupXf { pivot: CoordOut | null; rot: number; scale: number; rotPV?: DrawPV; scPV?: DrawPV; op?: number }
  interface FxDynEntry { p: number; pv: DrawPV }
  interface FxDyn { o: FxDynEntry[]; r: FxDynEntry[]; s: FxDynEntry[] }
  // T7.f.3 — les conteneurs dont rotate/scale est TRANSPORTÉ par ≥ 1 feuille (progs hérités
  // fromOp ch12/13 — l'extraction ne pousse que les acceptés) : le SPLIT du fold groupFx se
  // décide dessus en O(1) (jamais un pvHasTimeGen per-ancêtre — un plan sans conteneur animé
  // garde les sets null, zéro coût). Un rotate/scale time-gen HORS-pattern n'y est jamais
  // (non transporté nulle part) ⇒ il garde le chemin pk actuel (= genBase, byte-identique).
  let armedContRot: Set<number> | null = null;
  let armedContScale: Set<number> | null = null;
  for (const naA of scene.prog.anim) {
    if (!naA) continue;
    for (const pr of naA.progs) {
      if (pr.fromOp === undefined) continue;
      if (pr.ch === ANIM_CH.containerRot) (armedContRot ??= new Set()).add(pr.fromOp);
      else if (pr.ch === ANIM_CH.containerScale) (armedContScale ??= new Set()).add(pr.fromOp);
    }
  }
  // purge r1 F1 — `uncarry` : re-fold NOT-CARRIED forcé (2e passe du nœud, voir le retry de
  // l'attache-miroir en fin de boucle) : les ch12/13 acceptés à l'extraction re-foldent le
  // genBASE (le chemin refusé EXACT) parce que l'attache DROPPERAIT leur slot sur chaque draw.
  const groupFx = (nd: DrawNode, uncarry: boolean): { opacity: number; rotate: number; scale: number; chain: GroupXf[]; dyn: FxDyn | null; parentP: CoordOut | null; parentLeaf: boolean; carried: boolean } => {
    let o = 1;
    let rot = 0;
    let sc = 1;
    let dyn: FxDyn | null = null;
    const chain: GroupXf[] = []; // du PLUS PROCHE ancêtre vers la racine (application inner→outer)
    // T7.f.3 — le P de l'affine-conteneur transportée par CETTE feuille : mode PIVOT (le
    // groupe animé a un `at`) ⇒ parentP = son pivot px, mappé APRÈS la marche par les entrées
    // de chaîne STRICTEMENT extérieures (parentChainFrom — l'affine GPU s'applique en DERNIER,
    // donc P doit vivre en px FINAL : R(θ)@Outer(P) ∘ Outer ≡ Outer ∘ R(θ)@P, la commutation
    // 2D rot⊗scale-uniforme) ; mode CENTRE-FEUILLE (pas d'`at`, ou repeat) ⇒ parentLeaf : le
    // P est capturé au xf du pack (l'ancre xf'd — déjà chaîne-mappée). L'extraction garantit
    // UNE clé-P par feuille (borne v1) ⇒ le premier ancêtre transporté suffit.
    let parentP: CoordOut | null = null;
    let parentLeaf = false;
    let parentChainFrom = -1;
    let carried = false; // purge r1 F1 — « ≥ 1 slot ch12/13 supposé transporté » (le déclencheur du retry)
    const leafProgs = (armedContRot !== null || armedContScale !== null) ? scene.prog.anim[nd.op]?.progs : undefined;
    let p = nd.parent;
    while (p >= 0) {
      const g = nodes[p];
      const oDyn = g.props.opacity !== undefined && g.perBar && drawPVPerBar(g.props.opacity);
      const rDyn = g.props.rotate !== undefined && g.perBar && drawPVPerBar(g.props.rotate);
      const sDyn = g.props.scale !== undefined && g.perBar && drawPVPerBar(g.props.scale);
      if (oDyn) (dyn ??= { o: [], r: [], s: [] }).o.push({ p, pv: g.props.opacity! });
      else {
        // T7.f.2 — ANTI-DOUBLE-COMPTE : une opacity de conteneur TRANSPORTÉE par CETTE
        // feuille (un prog hérité fromOp === p dans ses progs) et ARMÉE (pk.alpha sous LA
        // PV du conteneur — le miroir d'opacityOf) ne fold PLUS : le slot ch0 porte la
        // courbe (folder le repos la compterait 2× : fold statique × clamp(base + K·c)).
        // PURGE r2 (skip SURVIVAL-AWARE) : « fromOp ∈ progs » ⟺ « le slot hérité EST émis
        // sur chaque draw de la feuille » — l'extraction PRÉPEND les hérités et les cappe
        // à 3 (scene-anim, décision owner « group opacity WINS the cap ») ; un hérité
        // présent dans progs est ch0 (transportable sur CHAQUE kernel — KCH), jamais
        // settle-marqué (settleZero + hors-batch), hors rotDesync, et devance tout prog
        // PROPRE au cap-3 de l'attache ⇒ il obtient TOUJOURS son slot. Le skip n'est donc
        // JAMAIS décidé pour un hérité droppé (le bug r2 : skip pré-cap ⇒ feuille riche
        // PLEINE pendant que ses sœurs fondaient — l'excédent est désormais refusé à
        // l'extraction, fromOp ∉ progs, et re-folde son genBASE ci-dessous).
        // rows reste null à vie (le slot hérité ne settle-marque jamais — settleZero : il
        // TIENT c(u ≥ 1) = 1 = le settle au fil) ; `!rows?.has(0)` = le miroir défensif
        // d'opacityOf. Pack NU (pk null — tests/pick/parité) : fold genBase = la
        // photographie du settle, l'ancien monde EXACT. Une feuille dont l'héritage est
        // REFUSÉ (stagger/base/cap-hérités — drop compté à l'extraction, fromOp ∉ progs)
        // RE-FOLD le genBASE aussi (jamais un trou silencieux). Un per-barre feed n'entre
        // pas ici (oDyn ci-dessus) et n'est jamais time-gen-transportable (matchTimeTerm
        // exige K const) : les deux gardes ne se chevauchent pas.
        let skip = false;
        let refusedArmed = false;
        const opv = g.props.opacity;
        if (opv !== undefined && pk?.alpha) {
          const rows = pk.alpha.get(opv);
          if (rows !== undefined) {
            // T7.f.2 FIX (purge A r1 HIGH) : opacity conteneur ARMÉE (pk.alpha) mais REFUSÉE par
            // CETTE feuille (skip restera false — stagger/base/cap-hérités r2 : fromOp ∉ progs)
            // → le fold ci-dessous doit lire le genBASE (pk=null = photo du settle), PAS le bake
            // armé (0 via settleZero, empoisonné par le frère ACCEPTANT — la feuille refusante
            // serait packée alpha 0, invisible). Purge r2 : le résidu ≥4-nichés (cap-hérités)
            // prend CE chemin aussi — fold genBase = le settle du groupe (uniforme au repos),
            // JAMAIS plein.
            refusedArmed = true;
            if (!rows?.has(0)) skip = scene.prog.anim[nd.op]?.progs.some((pr) => pr.fromOp === p) === true;
          }
        }
        if (!skip) {
          // Byte-id : sans opacity conteneur time-gen, pk.alpha ne contient jamais opv (l'armement
          // clef nodes[fromOp ?? op].props.opacity — un prog PROPRE clef la PV de SA feuille, jamais
          // celle d'un ancêtre) ⇒ refusedArmed=false ⇒ fold ACTUEL (pk) inchangé. Rangée 0 settlée :
          // scalarAt(pk) tombait DÉJÀ au genBase (bake.rows) ⇒ pk=null y est byte-équivalent.
          const op = opv ? scalarAt(opv, scene, -1, view, hosts, 0, pres, p, refusedArmed ? null : pk) : null;
          if (op !== null && op !== undefined) o *= Math.max(0, Math.min(1, op));
        }
      }
      // T7.f.3 — SPLIT time-gen du rotate/scale (miroir du skip opacity ci-dessus, adapté aux
      // lois additive/multiplicative) : rArm/sArm = « transporté par ≥ 1 feuille » (les sets
      // armés — un time-gen hors-pattern n'y est jamais et garde le chemin pk actuel).
      //   · TRANSPORTÉ par CETTE feuille (rCarried/sCarried — fromOp ∈ progs, le même
      //     invariant de survie que f.2 : prépendé + cap-survie ⇒ le slot est toujours émis) :
      //     ROT fold scalarAt(pv, pk) = le bake ZÉROÉ du gen (fin → côté a, périodiques → 0 ;
      //     packScene arme le genRef hérité) — le RÉSIDU statique fold, le slot ch12 ajoute
      //     K·c : peint = foldé + K·c, l'invariant additif. SCALE fold NEUTRALISÉ à 1 (armé
      //     seul — pk ≠ null : un canal multiplicatif ne fold pas un bake zéroé [sizes × 0 =
      //     collapse] ; le facteur K·c vit ENTIER au slot ch13, et containerScaleProg garantit
      //     PV ≡ K·c [strict P1/P3, sweep a=0]). Pack NU (pk null) : les deux retombent au
      //     genBase = la photographie du settle (la loi f.2).
      //   · ARMÉ mais REFUSÉ par cette feuille (stagger/cap/borne-P — fromOp ∉ progs) :
      //     fold scalarAt(pv, null) = genBase (le miroir refusedArmed f.2 : jamais le bake
      //     zéroé empoisonné par le frère acceptant).
      //   · NON armé : scalarAt(pv, pk) EXACT — l'octet actuel (byte-inertie du volet).
      const rPV = g.props.rotate;
      const sPV = g.props.scale;
      const rArm = rPV !== undefined && !rDyn && armedContRot !== null && armedContRot.has(p);
      const sArm = sPV !== undefined && !sDyn && armedContScale !== null && armedContScale.has(p);
      // purge r1 F1 — `!uncarry` : la 2e passe force NOT-CARRIED (fold genBase, chemin refusé
      // EXACT) quand l'attache aurait DROPPÉ le slot sur CHAQUE draw (P inutilisable — poison/
      // pivot-mort/seg self-spin/P-résidu F2) : le fold bake/neutre resterait SANS compensation
      // (rayon divisé, orientation bake — le bug byte-prouvé r1). Retry en fin de boucle nœud.
      const rCarried = !uncarry && rArm && leafProgs !== undefined && leafProgs.some((pr) => pr.fromOp === p && pr.ch === ANIM_CH.containerRot);
      const sCarried = !uncarry && sArm && leafProgs !== undefined && leafProgs.some((pr) => pr.fromOp === p && pr.ch === ANIM_CH.containerScale);
      if (rCarried || sCarried) carried = true;
      const gr = rDyn ? 0 : (rPV ? scalarAt(rPV, scene, -1, view, hosts, 0, pres, p, rArm && !rCarried ? null : pk) : null) ?? 0;
      const gs = sCarried && pk ? 1 : sDyn ? 1 : (sPV ? scalarAt(sPV, scene, -1, view, hosts, 0, pres, p, sArm && !sCarried ? null : pk) : null) ?? 1;
      if (rDyn) (dyn ??= { o: [], r: [], s: [] }).r.push({ p, pv: g.props.rotate! });
      if (sDyn) (dyn ??= { o: [], r: [], s: [] }).s.push({ p, pv: g.props.scale! });
      const pivot = g.props.at ? coordPx(g.props.at, scene, -1, view, hosts, 0, pres, p, pk) : null;
      // T7.f.3 — le P du transporté : PIVOT (group + `at` — la clé de l'extraction) ⇒ le
      // pivot px, mappé post-marche par les entrées OUTER (parentChainFrom = les entrées
      // poussées À PARTIR d'ici ; la sienne est un point fixe exact — dx = dy = 0) ;
      // sinon CENTRE-FEUILLE (repeat compris — sa chain n'a jamais porté de position).
      if ((rCarried || sCarried) && parentP === null && !parentLeaf) {
        if (g.t === 'group' && pivot) { parentP = { x: pivot.x, y: pivot.y }; parentChainFrom = chain.length; }
        else parentLeaf = true;
      }
      if (g.t === 'group' && (gr !== 0 || gs !== 1 || rDyn || sDyn || pivot)) {
        const e: GroupXf = { pivot, rot: gr, scale: gs };
        if (rDyn) { e.rotPV = g.props.rotate; e.op = p; }
        if (sDyn) { e.scPV = g.props.scale; e.op = p; }
        chain.push(e);
      }
      rot += gr;
      sc = f32z(sc * gs); // T7.k : le produit de chaîne déborde même à entrées f32-sûres — belt au compose
      p = g.parent;
    }
    // T7.f.3 — P en px FINAL : les entrées de chaîne EXTÉRIEURES au groupe transporté mappent
    // le pivot. xfPoint applique inner→outer : P vit au niveau du transporté ⇒ seules les
    // entrées d'index ≥ parentChainFrom le touchent (la sienne = point fixe, dx = dy = 0).
    // purge r1 F2 — une entrée PER-BARRE (rotPV/scPV) ne peut mapper P qu'à son RÉSIDU
    // statique 0/1 pendant que xfPoint mappe les POSITIONS à sa valeur DYNAMIQUE (:ctx) :
    // P divergerait des feuilles ⇒ orbite autour d'un centre DÉPLACÉ — un P FAUX silencieux,
    // contre le principe « drop-compté, JAMAIS un P faux » (poison/multi-pivot/stagger).
    // ⇒ DROP : parentP null (affParent jamais posé → l'attache droppe-COMPTE les ch12/13,
    // et le retry F1 re-folde le genBase). Point-fixe EXACT (P == pivot) exempté : dx=dy=0,
    // l'entrée dynamique fixe P quelle que soit sa valeur au rendu.
    if (parentP !== null) {
      let ppx = parentP.x, ppy = parentP.y;
      let pDrop = false;
      for (let j = parentChainFrom; j < chain.length; j++) {
        const g = chain[j];
        if (!g.pivot) continue;
        if ((g.rotPV !== undefined || g.scPV !== undefined) && (ppx !== g.pivot.x || ppy !== g.pivot.y)) { pDrop = true; break; }
        const dx = (ppx - g.pivot.x) * g.scale;
        const dy = (ppy - g.pivot.y) * g.scale;
        const cr = detCos(g.rot), sr = detSin(g.rot);
        ppx = g.pivot.x + cr * dx - sr * dy;
        ppy = g.pivot.y + sr * dx + cr * dy;
      }
      parentP = pDrop ? null : { x: ppx, y: ppy };
    }
    return { opacity: o, rotate: rot, scale: sc, chain, dyn, parentP, parentLeaf, carried };
  };
  /** transforme un point px par la chaîne de groupes (sémantique scene-graph standard :
   * p' = pivot + R·S·(p − pivot) par groupe, inner→outer ; pivot ABSENT ⇒ rotate/scale
   * per-child — la position ne bouge pas, seules taille/rotation propres composent).
   * b4 : une entrée à rotPV/scPV (fx per-barre) se résout AU CONTEXTE ctx (déjà
   * B'-normalisé par l'appelant ; rangée 0 — loi des per de conteneur) ; na ⇒ neutre
   * (rot 0 / scale 1) ; zéro alloc, lecture au travers. */
  // T7.a a3 : ordre inner→outer RATIFIÉ (pin IV-group-nesting-at, P13c — pivots
  // imbriqués : (100,220) inner-d'abord vs (80,240) si l'ordre s'inversait).
  const xfPoint = (chain: GroupXf[], x: number, y: number, ctx: number): CoordOut => {
    for (const g of chain) {
      if (!g.pivot) continue;
      const rotV = g.rotPV ? (scalarAt(g.rotPV, scene, ctx, view, hosts, 0, pres, g.op!, pk) ?? 0) : g.rot;
      const scV = g.scPV ? (scalarAt(g.scPV, scene, ctx, view, hosts, 0, pres, g.op!, pk) ?? 1) : g.scale;
      const dx = (x - g.pivot.x) * scV;
      const dy = (y - g.pivot.y) * scV;
      const cr = detCos(rotV), sr = detSin(rotV);
      x = g.pivot.x + cr * dx - sr * dy;
      y = g.pivot.y + sr * dx + cr * dy;
    }
    return { x, y };
  };

  const finishFloats = (f: number[], u: Array<[number, number]>): Float32Array => {
    const arr = new Float32Array(f);
    const uv = new Uint32Array(arr.buffer);
    for (const [idx, val] of u) uv[idx] = val >>> 0;
    return arr;
  };

  const repeatRows = (nd: DrawNode): number => {
    let rows = 1;
    let p = nd.parent;
    while (p >= 0) {
      const g = nodes[p];
      if (g.t === 'repeat' && g.count !== null) rows *= g.count; // count 0 COMPTE (0 rangée — l'invariant per ≡ produit, draw-list:393 fait pareil)
      p = g.parent;
    }
    return Math.min(rows, MAX_SCENE_INSTANCES); // défense en profondeur (T6R.c : la frontière re-compte les budgets — l'airbag d'un plan FORGÉ, silencieux accepté car inatteignable-validé)
  };

  // T7.f.3 — le P de l'affine-conteneur par nœud (op → {P vec4, mode centre-feuille} ; null =
  // REFUS pack-time [centre-feuille non-uniforme/poison, ou pivot introuvable] ⇒ l'attache
  // droppe-compte les ch12/13 de ce nœud — jamais un P faux silencieux). Rempli au fil de la
  // boucle des nœuds, consommé par l'attache (post-passe). Vide pour un plan sans conteneur animé.
  const affParent = new Map<number, { p: Float32Array; leaf: boolean } | null>();
  // T7.f.3 — la borne SEG SELF-SPIN du mode centre-feuille (segMode ≠ 1 : line/sparkline —
  // leur fold statique n'a JAMAIS eu d'ancre-rotate ; le contour de path [mode 1] passe) :
  // SOURCE UNIQUE, consommée par l'attache ET par le prédicat-miroir du retry F1 (purge r1 —
  // deux copies divergeraient : le retry rendrait l'une des deux morte-silencieuse).
  const affSegSpin = (ap: { leaf: boolean }, d: SceneDraw): boolean => ap.leaf && d.k === 'seg' && d.segMode !== 1;
  // purge r1 F1 — nœuds re-packés NOT-CARRIED (≤ 1 retry chacun) : un slot ch12/13 supposé
  // transporté que l'attache DROPPERAIT sur CHAQUE draw re-folde le genBase (voir fin de boucle).
  let uncarried: Set<number> | null = null;

  for (let ndi = 0; ndi < nodes.length; ndi++) {
    const nd = nodes[ndi];
    if (nd.t === 'group' || nd.t === 'repeat') continue; // conteneurs : effets hérités, rangées expansées aux prims
    if (onlyOps && !onlyOps.has(nd.op)) continue; // repack PARTIEL (T4.c)
    // T4.b — templates ÉPHÉMÈRES : jamais au pack retenu (le gap T3 fermé) ; avec un
    // runtime (eph), ils packent PER-INSTANCE : rangée = instance vivante, feuilles
    // per-barre GELÉES à la barre de naissance (le contexte data du fire).
    const isEph = ephOps.has(nd.op);
    let ephInsts: ReadonlyArray<{ bar: number }> | null = null;
    if (isEph) {
      if (!eph) continue;
      ephInsts = eph.instancesOf(rootOpOf(nodes, nd.op));
      if (ephInsts.length === 0) continue;
    }
    // T6R.c c2.a — BATCH AU PACK des ÉPHÉMÈRES (ruling owner GO-B, la fondation) :
    // les draws per-rangée d'un nœud éphémère à STREAM HOMOGÈNE (shapes/rect →
    // 'shape', line → 'seg') et SANS programme d'animation (c2.b lèvera cette borne
    // avec l'horloge per-instance) sont FUSIONNÉS en post-passe (mergeEphRowDraws :
    // 1 draw count-N, rows[] ∥ ib[]). Une rangée CIBLÉE par un effet inst reste SOLO
    // (split-on-target — la limite v1 « une cible par draw » reste triviale : deux
    // effets sur deux instances d'un pool animent TOUS LES DEUX, zéro régression).
    // c2.b : la borne « zéro-anim » TOMBE pour les courbes FINIES pures — l'horloge
    // per-instance voyage en t0s (kernels EphA), l'attache anim (post-passe) pose
    // t0RefMs sur les draws à rows[]. spring/hold/périodiques/pre restent per-row
    // (le monde solo T5, exact). c2.c : prog.ephBatchOps = LA source unique du
    // prédicat (calculée au compile — dé-classification, pack, settle overlay).
    const ephBatch = isEph && ephInsts !== null && scene.prog.ephBatchOps.has(nd.op);
    let soloRows: Set<number> | null = null;
    if (ephBatch && eph) {
      for (const e of eph.effects()) {
        const t = e.target as { t?: string; op?: number; row?: number } | undefined;
        if (t && t.t === 'inst' && t.op === nd.op && typeof t.row === 'number') (soloRows ??= new Set()).add(t.row);
      }
    }
    const drawsMark = draws.length;
    const fx = groupFx(nd, uncarried !== null && uncarried.has(nd.op));
    // l'opacité se RÉ-ÉVALUE PAR RANGÉE dans la boucle (purge r1 T4.c — A/B convergents :
    // le hoist row=0 gelait l'opacité de TOUTES les instances éphémères sur served[0],
    // et un `per` d'opacity dans un repeat peignait toutes les rangées comme la première ;
    // même règle de rangée-courante que paint/sizeAt).
    const opacityOf = (r: number, i = -1): number => {
      const pv = nd.props.opacity;
      if (!pv) return 1;
      // purge r3 T5.c (HIGH alpha-bake) : opacité ANIMÉE en vol → couleurs foldées à 1
      // (le canal alpha est MULTIPLICATIF — animA = clamp(K·c) porte la courbe ; la
      // route alphaOnly T4.c fait pareil). Une rangée SETTLÉE re-folde l'opacité
      // naturelle (son gen tombe au genBase = la loi du settle — continuité exacte).
      if (pk?.alpha) {
        const rows = pk.alpha.get(pv);
        if (rows !== undefined && !rows?.has(r)) return 1;
      }
      return scalarAt(pv, scene, i, view, hosts, r, pres, nd.op, pk) ?? 1;
    };
    // T6R.b — classification PER-PROP de la réouverture per-barre (1×/nœud, gated
    // nd.perBar : un plan statique ne paie RIEN et garde les hoists à l'octet près).
    // perB(pv) ⇒ la prop se résout PAR INSTANCE (contexte i = barre de l'instance ;
    // eph : bornBar via bars ; mono backdrop/sparkline : barre LIVE, ruling B') ;
    // sinon le hoist au contexte −1 EXACT (parité provider self/hover — l'arg bar ne
    // bouge JAMAIS pour un PV sans feuille per-barre). alphaRoute×per-barre et
    // pk.alpha×per-barre sont INATTEIGNABLES (self.opacity nue = zéro feuille ;
    // alpha armé ⇒ gen|const·gen, matchTimeTerm exige K const — pins T6RB).
    const perB = (pv: DrawPV | undefined): boolean => pv !== undefined && nd.perBar && drawPVPerBar(pv);
    const opPB = perB(nd.props.opacity);
    const opacityRaw = opacityOf(0) * fx.opacity;
    // T4.c — ROUTE ALPHA (classe UNIFORM-ONLY §7.2) : quand l'UNIQUE lecture d'état du
    // nœud est `opacity: self.opacity` nue (stateDeps.alphaOnly), l'opacité sort par
    // l'UNIFORME alphaMul du draw (réécrit chaque frame par le renderer — un changement
    // ne repacke RIEN) au lieu du fold dans les couleurs. Mathématiquement ≡ (les deux
    // multiplient le premult) ; la classification est STATIQUE ⇒ la parité entre
    // variantes de pres tient (pres absent ≡ base ≡ vierge : mêmes octets).
    // c2.a : alphaRoute FOLDÉE pour un nœud éphémère batché — l'opacité per-instance
    // voyage dans les COULEURS (le chemin par défaut ; l'uniforme alphaMul per-draw ne
    // peut pas porter N valeurs) ; un set self.opacity repacke l'op, bon marché batché.
    // Le fold ici ⟺ le skip overlay (contrat rows[], voir SceneDrawId).
    const alphaRoute = scene.prog.stateDeps[nd.op]?.alphaOnly === true && !ephBatch;
    let opacity = alphaRoute ? fx.opacity : opacityRaw;
    const groupRot = f32z(fx.rotate); // T7.c #2 — la part CONTENEUR statique gardée UNE fois (couvre les usages directs ET les early-return de rotI/scaleI)
    const groupScale = f32z(fx.scale);
    // T6R.b b4 — résolveurs per-instance des fx DYNAMIQUES de conteneur (fxDyn null =
    // plan sans fx per-barre : rotI/scaleI RENDENT les constantes hissées, zéro éval).
    // Contexte B'-normalisé : une instance statique (i=−1) lit la barre LIVE.
    const fxDyn = fx.dyn;
    const dynO = fxDyn !== null && fxDyn.o.length > 0;
    const dynR = fxDyn !== null && fxDyn.r.length > 0;
    const dynS = fxDyn !== null && fxDyn.s.length > 0;
    const fxCtx = (i: number): number => (i >= 0 ? i : scene.lastBar);
    const fxOpacityAt = (i: number): number => {
      let o = fx.opacity;
      const ctx = fxCtx(i);
      for (const d of fxDyn!.o) {
        const v = scalarAt(d.pv, scene, ctx, view, hosts, 0, pres, d.p, pk);
        if (v !== null) o *= Math.max(0, Math.min(1, v)); // na ⇒ facteur SAUTÉ (neutre — même loi que le fold statique)
      }
      return o;
    };
    const rotI = (i: number): number => {
      if (!dynR) return groupRot;
      let r = fx.rotate;
      const ctx = fxCtx(i);
      for (const d of fxDyn!.r) r += scalarAt(d.pv, scene, ctx, view, hosts, 0, pres, d.p, pk) ?? 0;
      return f32z(r); // T7.c #2 — la somme dynamique per-instance peut déborder même si groupRot est fini

    };
    const scaleI = (i: number): number => {
      if (!dynS) return groupScale;
      let s = fx.scale;
      const ctx = fxCtx(i);
      for (const d of fxDyn!.s) s *= scalarAt(d.pv, scene, ctx, view, hosts, 0, pres, d.p, pk) ?? 1;
      return f32z(s); // T7.c #2 — le produit dynamique per-instance peut déborder (×) même si groupScale est fini

    };
    // T7.j.4-text — le prog size→ch13 d'un nœud TEXT (sizeBake = M = max(a,b), extraction
    // textSizeProg) : arme la CAPTURE d'ancre ci-dessous (P = l'ancre du run — le pivot du
    // scale-affine, le patron centre-feuille) et le BAKE-MAX du case text (glyphes cuits à
    // M en vol ⇒ s(t) = size(t)/M ≤ 1 : MINIFY, net les 2 sens). tsUn = retry NOT-CARRIED
    // (2e passe : P inutilisable — bake normal côté a, drop-compté à l'attache). tsFly :
    // en vol pour CETTE rangée (armé ∧ non-settlée — settlée/NU : sizeAt → genBase = la
    // taille finale NATIVE, le settle-rebake existant ; le miroir du case 'gen' de scalarAt).
    const tsProg = scene.prog.anim[nd.op]?.progs.find((pr) => pr.sizeBake !== undefined) ?? null;
    const tsUn = tsProg !== null && uncarried !== null && uncarried.has(nd.op);
    const tsBake = tsProg !== null && !tsUn ? pk?.bake.get(tsProg.genRef) : undefined;
    const tsFly = (r: number): boolean => tsBake !== undefined && (typeof tsBake === 'number' || !tsBake.rows.has(r));
    let tsMaxUsed = false;
    // T7.f.3 — mode CENTRE-FEUILLE : P = l'ancre xf'd de la feuille, capturée AU xf (chaque
    // case y passe son/ses points) — UNIFORME exigé (un P per-draw ne peut porter qu'UN centre) :
    // la 2e valeur DISTINCTE poisonne (affLn 2) ⇒ drop-compté à l'attache (pair-prims [2 points],
    // per-barre multi-instances, paths multi-ancres, rangées de repeat divergentes — consigné v1 ;
    // le fold statique de ces prims n'avait pas non plus d'ancre-pivot). !affLeaf ⇒ xf INTACT
    // (zéro coût, byte-identique). T7.j.4-text : un prog size-texte arme la MÊME capture
    // (P = l'ancre du run — même uniformité, même poison, même finalize).
    const affLeaf = fx.parentLeaf || tsProg !== null;
    let affLx = 0, affLy = 0, affLn = 0; // 0 = aucune capture, 1 = uniforme, 2 = poison
    // T7.k r1-A : la chaîne pivot + R·S compose des PRODUITS — deux opérandes f32-sûrs
    // débordent ENSEMBLE (scale 1e20 × delta 1e20) ⇒ le POINT de sortie est gaté ici, le
    // SEUL funnel des 8 sites : position non-f32 → null → instance OMISE par l'appelant
    // (une position n'a pas de collapse neutre — 0,0 téléporterait au coin).
    const xfBase = (pt: CoordOut, i: number): CoordOut | null => {
      if (!fx.chain.length) return pt;
      const q = xfPoint(fx.chain, pt.x, pt.y, fxCtx(i));
      return pxOrNull(q.x) === null || pxOrNull(q.y) === null ? null : q;
    };
    const xf = !affLeaf ? xfBase : (pt: CoordOut, i: number): CoordOut | null => {
      const r = xfBase(pt, i);
      if (r === null) { affLn = 2; return null; } // T7.k : feuille droppée ⇒ capture POISON (doctrine « jamais un P faux » — fail-closed)
      if (affLn === 0) { affLx = r.x; affLy = r.y; affLn = 1; }
      else if (affLn === 1 && (r.x !== affLx || r.y !== affLy)) affLn = 2;
      return r;
    };
    const hasPivot = fx.chain.some((g) => g.pivot !== null);
    let alphaDraw = alphaRoute
      ? Math.max(0, Math.min(1, opacityOf(0)))
      : 1; // sinon : l'alpha voyage dans les couleurs (opacité foldée) — alphaMul reste le hook T5
    const at = nd.props.at;
    // un PIVOT ancêtre transforme les POSITIONS ⇒ px obligatoire (l'affine vp ne porte
    // pas un pivot) ; rotate/scale sans pivot ne touchent pas les positions (data OK).
    // T7.f.3 : une affine-conteneur CENTRE-FEUILLE force px AUSSI (P est baké en px —
    // un stream data-space re-projetté au pan laisserait P périmé, la feuille ORBITERAIT
    // un point mort ; même loi/coût que hasPivot, qui couvre déjà le mode pivot).
    const pureData = !view.yProject && !hasPivot && !affLeaf && coordIsPureData(at);
    const rows = ephInsts ? ephInsts.length : repeatRows(nd);
    let row = 0; // rangée COURANTE (repeat OU instance éphémère — les fermetures la lisent)

    // T7.d #10 — amp:feed : le nœud porte-t-il une anim `wave` à amplitude-COLONNE ? Le PREMIER
    // prog ampFeed fixe LA colonne du draw (un seul i_amp per-instance ; un 2e ref DISTINCT est
    // droppé-compté à l'attache, registre). ampProg null (cas dominant) ⇒ ampAt = 1 CONSTANT — zéro
    // scalarAt, i_amp byte-inerte (le kernel gate le canal amp par le bit sel 12 ; select(1,·,0)=1).
    const ampProg = scene.prog.anim[nd.op]?.progs.find((p) => p.ampFeed === true && p.ampRef !== undefined) ?? null;
    // T7.j.3 — nœud « when-alpha-gaté » : l'extraction a émis un prog GATE (AnimProg.gate —
    // un when de feuille PUR forme-signe « gen cmp const ») ⇒ le hide pack-time est SKIPPÉ
    // (le nœud PACKE avec sa base alpha normale ; la visibilité 0/1 vit per-frame au kernel,
    // animAlpha bit sel 14 — zéro repack). Un when piloté-DONNÉES ou COMPOSÉ n'a jamais de
    // prog gate ⇒ scalarAt hide comme aujourd'hui, byte-identique. Le drapeau EST « un prog
    // gate ∈ progs » (source unique — un gate refusé au cap d'extraction n'y est pas).
    const whenGated = nd.when !== null && (scene.prog.anim[nd.op]?.progs.some((p) => p.gate !== undefined) ?? false);
    const ampAt = (i: number): number => {
      if (!ampProg) return 1;
      const v = scalarAt(ampProg.ampRef!, scene, i, view, hosts, row, pres, nd.op, pk);
      // garde finitude (miroir f32z T7.a/k) : amp na/±Inf/débordant f32 → 1 (sûr — jamais un NaN/Inf au buffer)
      return v !== null && Number.isFinite(Math.fround(v)) ? v : 1;
    };

    const sizeAt = (name: string, i: number, dflt: number): number => {
      const v = nd.props[name];
      if (!v) return dflt;
      const s = scalarAt(v, scene, i, view, hosts, row, pres, nd.op, pk);
      // T7.k : fenêtre f32 des TAILLES/ROT (le funnel UNIQUE des props scalaires) — une
      // valeur finie-f64 non-représentable f32 casterait ±Inf au stream ; loi COLLAPSE
      // T7.c (f32z → 0 : taille invisible, rot orientation de base), count/ib INTACTS
      return s === null ? dflt : f32z(s);
    };
    // paint/text lisent la rangée COURANTE par closure (même règle que sizeAt — un per
    // sur fill/color/content dans un repeat est PAR-RANGÉE ; row=0 en dur peindrait
    // toutes les rangées comme la première)
    const paint = (pv: DrawPV | undefined, i: number): number | null => paintAt(pv, scene, i, view, hosts, row, pres, nd.op, pk);
    const text = (pv: DrawPV, i: number): string | null => textAt(pv, scene, i, view, hosts, row, pres, nd.op, pk);
    // opacité EFFECTIVE d'une instance (T6R.b b1/b4) : per-barre (nœud OU conteneur) →
    // résolue à SA barre ; sinon le hoist per-rangée (identique T6R.a — zéro éval
    // ajoutée au chemin statique). opacNode = la part NŒUD hissée per-rangée (1 sous
    // alphaRoute — le self voyage par alphaDraw, le fold couleurs ne porte que les fx).
    let opacNode = alphaRoute ? 1 : opacityOf(0);
    const opacAt = (i: number): number => {
      if (dynO) return (opPB ? opacityOf(row, i) : opacNode) * fxOpacityAt(i);
      return opPB ? opacityOf(row, i) * fx.opacity : opacity;
    };
    // chemins CHAUDS : les cases gardent les appels dynamiques derrière ces booléens
    // (`opDyn ? opacAt(i) : opacity`) — un plan statique lit les LOCAUX hissés, zéro
    // appel par instance (le claim Δ≈0 du bench t6rb, mesuré : les closures nues
    // coûtaient +24 % sur pack600static).
    const opDyn = opPB || dynO;

    for (row = 0; row < rows; row++) {
    if (row > 0) { // rangée > 0 : l'opacité suit LA rangée (éphémères per-instance ; per de repeat)
      opacity = alphaRoute ? fx.opacity : opacityOf(row) * fx.opacity;
      opacNode = alphaRoute ? 1 : opacityOf(row);
      alphaDraw = alphaRoute ? Math.max(0, Math.min(1, opacityOf(row))) : 1;
    }
    const bars: number[] = [];
    if (ephInsts) {
      // instance éphémère : UNE barre (bornBar) — le when s'évalue à ce contexte
      const bi = ephInsts[row].bar;
      if (nd.when && !whenGated) { // T7.j.3 — gaté : packé, le kernel gate (les 4 sites)
        const w = scalarAt(nd.when, scene, bi, view, hosts, row, pres, nd.op, pk);
        if (w === null || w === 0) continue;
      }
      bars.push(bi);
    } else if (nd.perBar && (nd.t === 'backdrop' || nd.t === 'sparkline')) {
      // B' (ruling owner 2026-07-17) — prim MONO-instance (UN visuel, sa case n'instancie
      // pas sur bars) : les feuilles per-barre (props rouvertes ET when) s'évaluent à la
      // barre LIVE — stable au scroll par construction (le legacy « présence si ≥1 barre
      // VISIBLE matche le when » strobait au pan). Un when SANS feuille per-barre garde
      // le contexte −1 (parité provider self/hover : l'arg bar ne bouge pas) ; n=0 ⇒
      // lastBar=−1 ⇒ na ⇒ défauts (total). Le content de sparkline reste fenêtre-décimé.
      if (nd.when && !whenGated) {
        const w = scalarAt(nd.when, scene, drawPVPerBar(nd.when) ? scene.lastBar : -1, view, hosts, row, pres, nd.op, pk);
        if (w === null || w === 0) continue;
      }
      bars.push(scene.lastBar);
    } else if (nd.perBar) {
      const i0 = Math.max(0, view.i0);
      const i1 = Math.min(scene.n, view.i1);
      for (let i = i0; i < i1; i++) {
        if (nd.when && !whenGated) {
          const w = scalarAt(nd.when, scene, i, view, hosts, row, pres, nd.op, pk);
          if (w === null || w === 0) continue;
        }
        bars.push(i);
      }
      if (bars.length > MAX_SCENE_INSTANCES) bars.length = MAX_SCENE_INSTANCES; // défense en profondeur (T6R.c — même airbag que repeatRows)
    } else {
      if (nd.when && !whenGated) {
        const w = scalarAt(nd.when, scene, -1, view, hosts, row, pres, nd.op, pk);
        if (w === null || w === 0) continue; // cette RANGÉE seulement (when per-row légal)
      }
      bars.push(-1);
    }
    if (bars.length === 0) continue;

    switch (nd.t) {
      case 'dot': case 'circle': case 'ring': case 'square': case 'triangle': case 'poly': {
        const shape = SHAPE_OF[nd.t];
        const f: number[] = [];
        const u: Array<[number, number]> = [];
        const ib: number[] = [];
        // T7.a a3 (ceinture n-gons, HISSÉE — patron T6R.b « ternaires par-site ») : le n
        // LÉGAL est const-int post-ratification ⇒ round+clamp UNE fois par nœud (zéro
        // coût per-instance, ~3,3 ns/inst mesurés au banc sinon) ; un n forgé NON-const
        // (per/feed) retombe sur la ceinture par-instance (défense, classe DG-guard4).
        const nPV = nd.t === 'poly' ? nd.props.n : undefined;
        const polyNHoist = nd.t === 'poly' && (nPV === undefined || nPV.r === 'num')
          ? Math.min(POLY_N_MAX, Math.max(3, Math.round(nPV === undefined || !Number.isFinite((nPV as { v: number }).v) ? 5 : (nPV as { v: number }).v)))
          : null;
        for (const i of bars) {
          const c0 = pureData ? coordData(at, scene, i, row) : coordPx(at, scene, i, view, hosts, row, pres, nd.op, pk);
          if (!c0) continue;
          const c = pureData ? c0 : xf(c0, i);
          if (!c) continue; // T7.k : position transformée débordée ⇒ instance omise
          const gsI = dynS ? scaleI(i) : groupScale; // b4 : échelle EFFECTIVE de l'instance (locale hissée si statique)
          const r = sizeAt('r', i, sizeAt('size', i, 4)) * gsI;
          const hw = nd.t === 'square' ? (sizeAt('size', i, 8) / 2) * gsI : r;
          const hh = nd.t === 'square' ? (sizeAt('size', i, 8) / 2) * gsI : r;
          const rot = sizeAt('rotate', i, 0) + (dynR ? rotI(i) : groupRot);
          const fill = nd.t === 'circle' ? paint(nd.props.fill, i) : (paint(nd.props.fill, i) ?? paint(nd.props.color, i));
          const strokeC = paint(nd.props.stroke, i) ?? (nd.t === 'circle' ? paint(nd.props.color, i) : null);
          const sw = sizeAt('width', i, nd.t === 'circle' ? 1.5 : 0) * gsI;
          const param = nd.t === 'ring' ? Math.max(0, r - sizeAt('width', i, r * 0.35) * gsI) : nd.t === 'poly' ? (polyNHoist ?? Math.min(POLY_N_MAX, Math.max(3, Math.round(sizeAt('n', i, 5))))) : 0;
          pushShape(f, u, c.x, c.y, hw, hh, rot, fill, strokeC, strokeC === null ? 0 : sw, param, opDyn ? opacAt(i) : opacity, ampAt(i)); // T7.d #10 : i_amp per-instance (amp:feed sur shape ; 1 hors feed)
          ib.push(i);
        }
        if (f.length) draws.push({ k: 'shape', shape, space: pureData ? 'data' : 'px', data: finishFloats(f, u), count: f.length / 10, alpha: alphaDraw, op: nd.op, row, ib });
        break;
      }
      case 'rect': {
        const f: number[] = [];
        const u: Array<[number, number]> = [];
        const ib: number[] = [];
        for (const i of bars) {
          // 2-points (pair de coords) = boîte coin-à-coin ; 1-point = centre + w/h
          let cx: number, cy: number, hw: number, hh: number;
          if (at && at.r === 'pair') {
            const a0 = coordPx(at.a, scene, i, view, hosts, row, pres, nd.op, pk);
            const b0 = coordPx(at.b, scene, i, view, hosts, row, pres, nd.op, pk);
            if (!a0 || !b0) continue;
            const a = xf(a0, i), b = xf(b0, i);
            if (!a || !b) continue; // T7.k : position transformée débordée ⇒ instance omise
            cx = (a.x + b.x) / 2; cy = (a.y + b.y) / 2;
            hw = Math.abs(b.x - a.x) / 2; hh = Math.abs(b.y - a.y) / 2;
          } else {
            const c0 = coordPx(at, scene, i, view, hosts, row, pres, nd.op, pk);
            if (!c0) continue;
            const c = xf(c0, i);
            if (!c) continue; // T7.k
            cx = c.x; cy = c.y;
            const gsI = dynS ? scaleI(i) : groupScale;
            hw = (sizeAt('w', i, 8) / 2) * gsI; hh = (sizeAt('h', i, 8) / 2) * gsI;
          }
          pushShape(f, u, cx, cy, hw, hh, sizeAt('rotate', i, 0) + (dynR ? rotI(i) : groupRot),
            paint(nd.props.fill, i) ?? paint(nd.props.color, i),
            paint(nd.props.stroke, i), sizeAt('width', i, 0), sizeAt('radius', i, 0), opDyn ? opacAt(i) : opacity, ampAt(i)); // T7.d #10 : i_amp per-instance (amp:feed sur rect ; 1 hors feed)
          ib.push(i);
        }
        if (f.length) draws.push({ k: 'shape', shape: 2, space: 'px', data: finishFloats(f, u), count: f.length / 10, alpha: alphaDraw, op: nd.op, row, ib });
        break;
      }
      case 'backdrop': {
        const { x, y, w, h } = view.rect;
        const ei = bars[0]; // B' : lastBar si per-barre (branche mono), −1 sinon — parité exacte
        const f: number[] = [];
        const u: Array<[number, number]> = [];
        // T6R.b b2 — teinte PER-BARRE du fond (l'aurore §15) : per-prop au contexte
        // LIVE (B') ; un côté statique garde −1 (parité provider) ; na ⇒ chaîne ??.
        const fill = paint(nd.props.fill, perB(nd.props.fill) ? ei : -1) ?? paint(nd.props.color, perB(nd.props.color) ? ei : -1);
        if (fill !== null) pushShape(f, u, x + w / 2, y + h / 2, w / 2, h / 2, 0, fill, null, 0, 0, opacAt(ei));
        if (f.length) draws.push({ k: 'shape', shape: 2, space: 'px', data: finishFloats(f, u), count: 1, alpha: alphaDraw, op: nd.op, row, ib: [-1] });
        break;
      }
      case 'line': {
        const f: number[] = [];
        const u: Array<[number, number]> = [];
        const ib: number[] = [];
        for (const i of bars) {
          let x0: number, y0: number, x1: number, y1: number;
          if (at && at.r === 'pair') {
            const a0 = coordPx(at.a, scene, i, view, hosts, row, pres, nd.op, pk);
            const b0 = coordPx(at.b, scene, i, view, hosts, row, pres, nd.op, pk);
            if (!a0 || !b0) continue;
            const a = xf(a0, i), b = xf(b0, i);
            if (!a || !b) continue; // T7.k
            x0 = a.x; y0 = a.y; x1 = b.x; y1 = b.y;
          } else {
            const c0 = coordPx(at, scene, i, view, hosts, row, pres, nd.op, pk);
            if (!c0) continue;
            const c = xf(c0, i);
            if (!c) continue; // T7.k
            x0 = view.rect.x; x1 = view.rect.x + view.rect.w; y0 = y1 = c.y; // ligne de NIVEAU §15 (pivot : le y suit)
          }
          const o = f.length;
          f.push(x0, y0, x1, y1, f32z(sizeAt('width', i, 1.5) * (dynS ? scaleI(i) : groupScale)), 0, 0, 0, ampAt(i)); // T7.k : produit width×échelle collapsé au write // T7.c #4 : +i_anchor (0,0 — self-spin mode 0) ; T7.d #10 : +i_amp per-instance (amp:feed ; 1 hors feed)
          const col = paint(nd.props.stroke, i) ?? paint(nd.props.color, i) ?? hosts.token('neutral');
          u.push([o + 5, rgbaToLE(col, opDyn ? opacAt(i) : opacity)]);
          ib.push(i);
        }
        if (f.length) draws.push({ k: 'seg', space: 'px', data: finishFloats(f, u), count: f.length / 9, alpha: alphaDraw, op: nd.op, row, ib });
        break;
      }
      case 'path': {
        const d = nd.props.d;
        if (!d || d.r !== 'path') break;
        // T7.c #3 — échelle du path PER-ANCRE (registre §6sexies drainé) : le mesh est tessellé
        // à l'UNITÉ (sommets scale-INDÉPENDANTS) ; le slot i_scale les scale au GPU PAR ANCRE et
        // le contour seg ×scaleI(b) au pack ⇒ fill+contour SYNC (la désync historique qui refusait
        // le scale in-shader est LEVÉE). La tolérance suit la PLUS GRANDE échelle des ancres
        // (qualité constante à l'écran au plus gros ; |·| pour les miroirs).
        let maxScale = Math.abs(groupScale);
        if (dynS) { maxScale = 0; for (const i of bars) { const s = Math.abs(scaleI(i)); if (s > maxScale) maxScale = s; } }
        let st = maxScale === 1 ? nodeCache.get(nd.op) : undefined; // unité ⇒ cacheable par nœud (le bake gsPath est SUPPRIMÉ)
        if (!st) {
          const subs = flattenPath(d.cmds, 0.25 / Math.max(1e-3, maxScale)); // sommets à l'UNITÉ (aucun *= : l'échelle vit au slot i_scale + au contour)
          // dédup du sommet TERMINAL coïncident (r3 A-INFO : un tracé fermé revenant sur
          // son M produit premier==dernier ⇒ 1 triangle dégénéré d'aire nulle — bénin
          // mais impoli ; on le retire, aire inchangée)
          for (const sub of subs) {
            const m = sub.pts.length;
            if (sub.closed && m >= 4 && sub.pts[0] === sub.pts[m - 2] && sub.pts[1] === sub.pts[m - 1]) sub.pts.length = m - 2;
          }
          const closed = subs.filter((s) => s.closed && s.pts.length >= 6);
          let verts: number[] = [];
          for (const s of closed) {
            const tris = earClip(s.pts);
            for (const ix of tris) verts.push(s.pts[ix * 2], s.pts[ix * 2 + 1]);
          }
          st = { mesh: verts.length ? { verts: new Float32Array(verts), vertCount: verts.length / 2, outline: subs.map((s) => s.pts) } : { verts: new Float32Array(0), vertCount: 0, outline: subs.map((s) => s.pts) } };
          if (maxScale === 1) nodeCache.set(nd.op, st); // cache keyé par nœud (sommets unité) ; maxScale ≠ 1 = re-tessellé au pack (comme avant)
        }
        // T6R.b b2 — couleurs PER-BARRE au path : résolues PAR ANCRE, per-prop (un côté
        // statique garde son hoist −1 — parité provider) ; un trou na d'ancre SKIPPE
        // l'instance de CE draw (mesh/contour indépendants) sans désaligner ib (loi
        // per-ib T5). Statique intégral ⇒ mêmes valeurs à chaque ancre (parité T6R.a).
        const pfPB = perB(nd.props.fill);
        const psPB = perB(nd.props.stroke);
        const pcPB = perB(nd.props.color);
        const fill0 = pfPB ? null : paint(nd.props.fill, -1);
        const stroke0 = psPB ? null : paint(nd.props.stroke, -1);
        const color0 = pcPB ? null : paint(nd.props.color, -1);
        const fillAt = (b: number): number | null => (pfPB ? paint(nd.props.fill, b) : fill0);
        const strokeAt = (b: number): number | null => (psPB ? paint(nd.props.stroke, b) : stroke0) ?? (pcPB ? paint(nd.props.color, b) : color0);
        // b4 — rotation du path per-ANCRE : la part PROPRE (path.rotate, statique v1)
        // reste hissée ; la part CONTENEUR per-barre suit l'ancre (slot rot du mesh,
        // cos/sin per-ancre au contour).
        const pathRotOwn = nd.props.rotate ? scalarAt(nd.props.rotate, scene, -1, view, hosts, row, pres, nd.op, pk) ?? 0 : 0;
        // T7.k r3-A2 : pathRotOwn passe par scalarAt (HORS funnel sizeAt) et la SOMME avec
        // groupRot/rotI déborde à opérandes f32-sûrs — collapse aux composeurs (miroir image)
        const pathRot = f32z(pathRotOwn + groupRot);
        const pathRotAt = (b: number): number => (dynR ? f32z(pathRotOwn + rotI(b)) : pathRot);
        const sbAt = (b: number): number => (dynS ? scaleI(b) : groupScale); // T7.c #3 — échelle per-ancre (fill : slot i_scale ; contour : ×sb au pack ⇒ SYNC)
        const anchors: CoordOut[] = [];
        const anchorBars: number[] = []; // barre de chaque ancre (identité de pick — aligné aux skips)
        for (const i of bars) {
          const c = coordPx(at, scene, i, view, hosts, row, pres, nd.op, pk);
          const cx2 = c ? xf(c, i) : null;
          if (cx2) { anchors.push(cx2); anchorBars.push(i); } // T7.k : ancre débordée droppée (pick aligné aux skips)
        }
        if (!anchors.length) break;
        // T6R.d d2 — SPLIT-ON-TARGET per-barre (le patron c2.a généralisé aux paths
        // RETENUS) : la barre visée par un effet inst SORT en draws MONO-barre dédiés
        // (fill + contour) — la mécanique r6-A (mono-barre = draw entier non-gaté)
        // applique l'effet aux DEUX kernels SYNC : l'offset fill/contour est mort.
        // La matérialisation/résorption vit au scope fxOps (pose ET expiration).
        let soloBars: Set<number> | null = null;
        if (eph) {
          for (const e of eph.effects()) {
            const t = e.target as { t?: string; op?: number; bar?: number } | undefined;
            if (t && t.t === 'inst' && t.op === nd.op && typeof t.bar === 'number') (soloBars ??= new Set()).add(t.bar);
          }
        }
        const soloFill = soloBars ? new Map<number, { fi: number[]; u: Array<[number, number]>; ibF: number[] }>() : null;
        if ((pfPB || fill0 !== null) && st.mesh && st.mesh.vertCount) {
          const fi: number[] = [];
          const u: Array<[number, number]> = [];
          const ibF: number[] = [];
          for (let ai = 0; ai < anchors.length; ai++) { // indexé : opacité/couleur per-barre suivent l'ANCRE (b1/b2)
            const b = anchorBars[ai];
            const fillI = fillAt(b);
            if (fillI === null) continue; // trou na à CETTE ancre : instance de mesh skippée (ib suit)
            const sb = sbAt(b);
            if (Math.fround(sb) === 0) continue; // T7.c #3 — échelle qui S'ÉCRASE à 0 en f32 (0 exact, overflow→0 via f32z, denormal→0) = collapse INVISIBLE ⇒ instance OMISE (fill ET contour) ; skip ⟺ le RENDU f32 est nul (cohérent avec le buffer)
            const c = anchors[ai];
            let dst = { fi, u, ibF };
            if (soloBars?.has(b)) { // d2 — la barre visée sort MONO-barre
              let sd = soloFill!.get(b);
              if (!sd) { sd = { fi: [], u: [], ibF: [] }; soloFill!.set(b, sd); }
              dst = sd;
            }
            const o = dst.fi.length;
            dst.fi.push(c.x, c.y, pathRotAt(b), 0, sb); // T7.c #3 : [4]=i_scale per-ancre (le tint patché reste [3])
            dst.u.push([o + 3, rgbaToLE(fillI, opacAt(b))]);
            dst.ibF.push(b);
          }
          if (fi.length) draws.push({ k: 'mesh', space: 'px', verts: st.mesh.verts, vertCount: st.mesh.vertCount, insts: finishFloats(fi, u), count: ibF.length, alpha: alphaDraw, op: nd.op, row, ib: ibF });
          if (soloFill) for (const sd of soloFill.values()) {
            if (sd.fi.length) draws.push({ k: 'mesh', space: 'px', verts: st.mesh.verts, vertCount: st.mesh.vertCount, insts: finishFloats(sd.fi, sd.u), count: sd.ibF.length, alpha: alphaDraw, op: nd.op, row, ib: sd.ibF });
          }
        }
        // contour : stroke déclaré, OU auto 1 px self-colored (l'AA des bords du fill) —
        // couleur ET largeur décidées PAR ANCRE (loi valeur b2 : un stroke na à une ancre
        // y retombe sur le fill, largeur auto 1 ; ni l'un ni l'autre ⇒ pas de contour LÀ)
        if (st.mesh && (pfPB || psPB || pcPB || stroke0 !== null || color0 !== null || fill0 !== null)) {
          // b3 — largeur DÉCLARÉE per-barre : résolue PAR ANCRE (na ⇒ défaut 1.5) ;
          // statique ⇒ hoist −1 exact (parité).
          const pwPB = perB(nd.props.width);
          const swDecl0 = pwPB ? 0 : sizeAt('width', -1, 1.5);
          const f: number[] = [];
          const u: Array<[number, number]> = [];
          const ib: number[] = [];
          const cr0 = detCos(pathRot), sr0 = detSin(pathRot);
          const sbStatic = dynS ? 1 : groupScale; // T7.c #3 — l'échelle STATIQUE du contour, foldée dans crC/srC (× sb per-ancre si dynR||dynS)
          let crC = cr0 * sbStatic, srC = sr0 * sbStatic; // b4 : capture MUTABLE — cos/sin (× échelle) re-résolus PAR ANCRE si rot/scale per-barre
          const rx = (x: number, y: number) => crC * x - srC * y;
          const ry = (x: number, y: number) => srC * x + crC * y;
          const soloSeg = soloBars ? new Map<number, { f: number[]; u: Array<[number, number]>; ib: number[] }>() : null; // T7.c #4 : ax/ay retirés (l'ancre est per-instance i_anchor au stream)
          for (let ai = 0; ai < anchors.length; ai++) {
            const b = anchorBars[ai];
            const strokeI = strokeAt(b);
            const outlineI = strokeI ?? fillAt(b);
            if (outlineI === null) continue;
            const sb = sbAt(b);
            if (Math.fround(sb) === 0) continue; // T7.c #3 — échelle f32-nulle = contour OMIS (sync fill : collapse invisible, jamais de dot dégénéré, denormal-underflow compris)
            if (dynR || dynS) { const rotA = pathRotAt(b); crC = detCos(rotA) * sb; srC = detSin(rotA) * sb; } // T7.c #3 : rot ET/OU échelle per-ancre foldés dans crC/srC
            const sw = strokeI !== null ? f32z(pwPB ? sizeAt('width', b, 1.5) : swDecl0) : 1; // T7.k r3-B : le width de contour écrit AU stream — double-gate (la subsomption sizeat devient vraie)
            const c = anchors[ai];
            let dstF = f, dstU = u, dstIb = ib;
            if (soloBars?.has(b)) { // d2 — le contour de la barre visée sort MONO-barre (avec SON ancre d3)
              let sd = soloSeg!.get(b);
              if (!sd) { sd = { f: [], u: [], ib: [] }; soloSeg!.set(b, sd); }
              dstF = sd.f; dstU = sd.u; dstIb = sd.ib;
            }
            for (const pts of st.mesh.outline) {
              for (let p = 0; p + 3 < pts.length; p += 2) {
                const vx0 = c.x + rx(pts[p], pts[p + 1]), vy0 = c.y + ry(pts[p], pts[p + 1]);
                const vx1 = c.x + rx(pts[p + 2], pts[p + 3]), vy1 = c.y + ry(pts[p + 2], pts[p + 3]);
                // T7.k r2-A : le VERTEX COMPOSÉ (ancre gatée + pt·échelle gatée — la SOMME déborde) :
                // segment SAUTÉ (loi des trous per-ancre, ib aligné), jamais un ±Inf au stream
                if (pxOrNull(vx0) === null || pxOrNull(vy0) === null || pxOrNull(vx1) === null || pxOrNull(vy1) === null) continue;
                const o = dstF.length;
                dstF.push(vx0, vy0, vx1, vy1, sw, 0, c.x, c.y, 1); // T7.c #4 : +i_anchor = l'ancre du path (pivot du rot animé per-instance) ; T7.d #10 : i_amp=1 (amp:feed NON honoré sur path — le fill mesh ne porte pas i_amp ⇒ SYNC à amp 1, registre)
                dstU.push([o + 5, rgbaToLE(outlineI, opacAt(b))]);
                dstIb.push(b);
              }
              // fermeture des sous-tracés clos (même gate vertex-composé T7.k r2-A)
              const cx0 = c.x + rx(pts[pts.length - 2], pts[pts.length - 1]), cy0 = c.y + ry(pts[pts.length - 2], pts[pts.length - 1]);
              const cx1 = c.x + rx(pts[0], pts[1]), cy1 = c.y + ry(pts[0], pts[1]);
              if (pxOrNull(cx0) !== null && pxOrNull(cy0) !== null && pxOrNull(cx1) !== null && pxOrNull(cy1) !== null) {
              const o2 = dstF.length;
              dstF.push(cx0, cy0, cx1, cy1, sw, 0, c.x, c.y, 1); // T7.c #4 : +i_anchor = l'ancre (fermeture) ; T7.d #10 : i_amp=1 (path : voir ci-dessus)
              dstU.push([o2 + 5, rgbaToLE(outlineI, opacAt(b))]);
              dstIb.push(b);
              }
            }
          }
          if (f.length) {
            const dSeg: SceneDraw & { k: 'seg' } = { k: 'seg', space: 'px', data: finishFloats(f, u), count: f.length / 9, alpha: alphaDraw, op: nd.op, row, ib };
            // d3 — l'ANCRE du rot animé : MONO-ancre seulement (la même que l'i_pos du
            // fill — les deux kernels tournent SYNC). Multi-ancres : pas d'anchor ⇒ la
            // borne de synchronie de l'attache droppe rot aux DEUX draws de l'op.
            dSeg.segMode = 1; // T7.c #4 : contour = mode 1 pour TOUTES les ancres (mono ET multi) — le pivot i_anchor est per-instance ⇒ borne mono-ancre levée
            draws.push(dSeg);
          }
          if (soloSeg) for (const sd of soloSeg.values()) {
            if (sd.f.length) draws.push({ k: 'seg', space: 'px', data: finishFloats(sd.f, sd.u), count: sd.f.length / 9, alpha: alphaDraw, op: nd.op, row, ib: sd.ib, segMode: 1 }); // T7.c #4 : solo contour = mode 1 (i_anchor per-instance dans sd.f)
          }
        }
        break;
      }
      case 'sparkline': {
        // contenu = colonne (série) — fenêtre du nœud = boîte w×h à l'ancre ; décimation
        // MIN-MAX par colonne de px (le patron m4 : ≤ 2 points/px, anti-alias ET perf)
        const content = nd.props.content;
        const ei = bars[0]; // B' : lastBar si per-barre (branche mono), −1 sinon — le content, lui, reste fenêtre-décimé
        const c00 = coordPx(at, scene, -1, view, hosts, row, pres, nd.op, pk);
        if (!content || !c00) break;
        const c0 = xf(c00, ei);
        if (!c0) break; // T7.k : position transformée débordée ⇒ vignette omise
        // b3/b4 — boîte PER-BARRE de la vignette : per-prop au contexte LIVE (B') ;
        // l'échelle de conteneur per-barre suit le MÊME contexte (mono-instance).
        const w = f32z(sizeAt('w', perB(nd.props.w) ? ei : -1, 60) * scaleI(ei)); // T7.k : produits collapsés
        const h = f32z(sizeAt('h', perB(nd.props.h) ? ei : -1, 20) * scaleI(ei));
        const i0 = Math.max(0, view.i0);
        const i1 = Math.min(scene.n, view.i1);
        if (i1 - i0 < 2) break;
        let lo = Infinity, hi = -Infinity;
        const val = (i: number): number | null => scalarAt(content, scene, i, view, hosts, row, pres, nd.op, pk);
        for (let i = i0; i < i1; i++) { const v = val(i); if (v !== null) { if (v < lo) lo = v; if (v > hi) hi = v; } }
        if (!(hi > lo)) break;
        const px = Math.max(2, Math.min(Math.round(w), MAX_SPARK_PX)); // T7.k r1-B : le loop d'émission est borné (une vignette plus large que tout viewport n'émet pas plus — plafond DoS)
        const step = (i1 - i0) / px;
        const xAt = (t: number) => c0.x - w / 2 + t * w;
        const yAt = (v: number) => c0.y + h / 2 - ((v - lo) / (hi - lo)) * h;
        // T6R.b b2/b3 — teinte et largeur PER-BARRE de la vignette : per-prop, contexte LIVE (B').
        const col = paint(nd.props.stroke, perB(nd.props.stroke) ? ei : -1) ?? paint(nd.props.color, perB(nd.props.color) ? ei : -1) ?? hosts.token('neutral');
        const sw = f32z(sizeAt('width', perB(nd.props.width) ? ei : -1, 1) * scaleI(ei)); // T7.k
        const opE = opDyn ? opacAt(ei) : opacity; // hissée : UNE résolution pour tous les segs
        const f: number[] = [];
        const u: Array<[number, number]> = [];
        const ib: number[] = []; // identité de NŒUD (pas de barre par segment — décimation)
        let prevX: number | null = null, prevY = 0;
        for (let p = 0; p < px; p++) {
          const a = i0 + Math.floor(p * step);
          const b = Math.min(i1, i0 + Math.max(1, Math.floor((p + 1) * step)));
          let mn = Infinity, mx = -Infinity, last: number | null = null;
          for (let i = a; i < b; i++) { const v = val(i); if (v !== null) { if (v < mn) mn = v; if (v > mx) mx = v; last = v; } }
          if (last === null) continue;
          const x = xAt((p + 0.5) / px);
          if (pxOrNull(x) === null) { prevX = null; continue; } // T7.k r2-B : somme de position débordée ⇒ point sauté, connecteur ré-ancré
          if (mx > mn) { // barre verticale min-max du bin
            const ymn = yAt(mn), ymx = yAt(mx);
            if (pxOrNull(ymn) !== null && pxOrNull(ymx) !== null) {
            const o = f.length;
            f.push(x, ymn, x, ymx, sw, 0, 0, 0, 1); // T7.c #4 : +i_anchor (0,0 — self-spin) ; T7.d #10 : i_amp=1 (sparkline décimée = pas d'identité per-barre ⇒ amp:feed non honoré)
            u.push([o + 5, rgbaToLE(col, opE)]);
            ib.push(-1);
            }
          }
          const y = yAt(last);
          if (pxOrNull(y) === null) { prevX = null; continue; } // T7.k r2-B
          if (prevX !== null) {
            const o = f.length;
            f.push(prevX, prevY, x, y, sw, 0, 0, 0, 1); // T7.c #4 : +i_anchor (0,0 — self-spin) ; T7.d #10 : i_amp=1 (sparkline : voir ci-dessus)
            u.push([o + 5, rgbaToLE(col, opE)]);
            ib.push(-1);
          }
          prevX = x; prevY = y;
        }
        if (f.length) draws.push({ k: 'seg', space: 'px', data: finishFloats(f, u), count: f.length / 9, alpha: alphaDraw, op: nd.op, row, ib });
        break;
      }
      case 'text': {
        const content = nd.props.content;
        if (!content) break;
        // T6R.b b2/b3 — couleur ET taille PER-BARRE du texte : per-prop (le côté
        // statique garde −1 — parité provider) ; hoists conservés si tout statique.
        // Taille per-instance ⇒ slots d'atlas par (cluster|run, taille) multipliés —
        // pression consignée, l'éviction est le domaine T6R.c.
        const tsPB = perB(nd.props.size);
        const size0 = tsPB || dynS ? 0 : f32z(sizeAt('size', -1, 12) * groupScale); // T7.k r2-A : produit taille-texte collapsé
        const tcPB = perB(nd.props.color);
        const tfPB = perB(nd.props.fill);
        const colHoist = tcPB || tfPB ? 0 : (paint(nd.props.color, -1) ?? paint(nd.props.fill, -1) ?? hosts.token('neutral'));
        for (const i of bars) {
          let size = tsPB || dynS ? f32z(sizeAt('size', tsPB ? i : -1, 12) * scaleI(i)) : size0; // T7.k r2-A
          // T7.j.4-text — EN VOL : cuire les glyphes à M (bake-max — la PLUS GRANDE taille
          // de la trajectoire) : le slot ch13 rend s(t) = size(t)/M ≤ 1 (minify — net les
          // 2 sens, l'agrandissement flouterait) ; settlée/NU/retry : le sizeAt ci-dessus
          // (genBase = taille finale NATIVE au repos — le settle-rebake existant).
          if (tsProg !== null && !tsUn && tsFly(row)) { size = f32z(tsProg.sizeBake! * (dynS ? scaleI(i) : groupScale)); tsMaxUsed = true; } // T7.k r2-A
          const colU32 = tcPB || tfPB
            ? (paint(nd.props.color, tcPB ? i : -1) ?? paint(nd.props.fill, tfPB ? i : -1) ?? hosts.token('neutral'))
            : colHoist;
          const cT = coordPx(at, scene, i, view, hosts, row, pres, nd.op, pk);
          if (!cT) continue;
          const c = xf(cT, i);
          if (!c) continue; // T7.k
          const label = text(content, i);
          if (!label) continue;
          const opI = opDyn ? opacAt(i) : opacity; // hissée : UNE résolution par instance (les clusters partagent)
          const rotT = dynR ? rotI(i) : groupRot;
          // KERNING PAR-RUN : un label NON purement numérique passe en UN slot d'atlas
          // (shaping natif complet — kerning inter-clusters, ligatures, écritures
          // complexes) quand l'hôte l'offre ; le set chaud des fmt.* (chiffres —
          // réutilisation massive par-cluster) garde le chemin cluster.
          if (hosts.run && !/^[0-9.,%+\-\s]*$/.test(label)) {
            const rg = hosts.run(label, size);
            if (rg) {
              const f: number[] = [];
              const u: Array<[number, number]> = [];
              // T7.c #1 — le run tournait autour de SON centre-boîte ; on le fait pivoter
              // autour de l'ANCRE c (parité EXACTE avec le cluster) : l'offset de boîte est
              // tourné par R(rotT). rotT=0 ⇒ crR=1/srR=0 ⇒ BYTE-IDENTIQUE (c + offset inchangé).
              const rlx = rg.dx + rg.w / 2, rly = rg.dy + rg.h / 2;
              const crR = rotT ? detCos(rotT) : 1, srR = rotT ? detSin(rotT) : 0;
              const rgx = c.x + crR * rlx - srR * rly, rgy = c.y + srR * rlx + crR * rly;
              if (pxOrNull(rgx) === null || pxOrNull(rgy) === null) continue; // T7.k r3-A1 : position de run composée débordée ⇒ label sauté
              f.push(rgx, rgy, f32z(rg.w / 2), f32z(rg.h / 2), rotT, rg.u0, rg.v0, rg.u1, rg.v1, 0); // T7.k r3 : boîte collapsée (bande fine position-passe/boîte-déborde)
              u.push([9, rgbaToLE(colU32, opI)]);
              draws.push({ k: 'tex', mode: rg.sdf, texture: rg.texture, space: 'px', data: finishFloats(f, u), count: 1, alpha: alphaDraw, op: nd.op, row, ib: [i] });
              continue;
            }
          }
          // run de glyphes : clusters → quads (par page de texture : batch par texture).
          // T7.c #1 — ROTATION du chemin cluster (labels NUMÉRIQUES fmt.* — le set chaud) :
          // il poussait rot=0 (le run tournait, pas lui). On tourne les AVANCES DE PLUME
          // autour de l'ANCRE c : centre = c + R(rotT)·(offset local) ET quad = rotT (le label
          // tourne en bloc rigide) — MÊME pivot (l'ancre) que le run corrigé ci-dessus.
          // rotT=0 ⇒ crT=1/srT=0 ⇒ BYTE-IDENTIQUE AU STORE f32 (le regroupement penX-local
          // diffère de ≤1 ULP f64, effacé au downcast Float32). detCos/detSin = déterministe.
          const byTex = new Map<unknown, { f: number[]; u: Array<[number, number]>; ib: number[]; sdf: 0 | 1 }>();
          const crT = rotT ? detCos(rotT) : 1, srT = rotT ? detSin(rotT) : 0;
          let penX = 0; // avance LOCALE depuis l'ancre (baseline non-tournée)
          for (const cluster of splitClusters(label)) {
            const gl = hosts.glyph(cluster, size);
            if (!gl) { penX += size * 0.5; continue; } // glyphe indisponible : avance neutre
            let bucket = byTex.get(gl.texture);
            if (!bucket) { bucket = { f: [], u: [], ib: [], sdf: gl.sdf }; byTex.set(gl.texture, bucket); }
            const o = bucket.f.length;
            const lx = penX + gl.dx + gl.w / 2, ly = gl.dy; // offsets locaux : le long de la baseline, perpendiculaire
            const glx = c.x + crT * lx - srT * ly, gly = c.y + srT * lx + crT * ly;
            // T7.k r3-A1 : penX ACCUMULE advance ∝ taille (somme inter-clusters non-gatée —
            // une taille LÉGALE déborde au 3e glyphe) ⇒ glyphe sauté au write (penX monotone
            // = troncature au bord, jamais un ±Inf au stream)
            if (pxOrNull(glx) !== null && pxOrNull(gly) !== null) {
            bucket.f.push(glx, gly, f32z(gl.w / 2), f32z(gl.h / 2), rotT, gl.u0, gl.v0, gl.u1, gl.v1, 0); // T7.k r3 : boîte collapsée
            bucket.u.push([o + 9, rgbaToLE(colU32, opI)]);
            bucket.ib.push(i);
            }
            penX += gl.advance;
          }
          for (const [texture, b] of byTex) {
            draws.push({ k: 'tex', mode: b.sdf, texture, space: 'px', data: finishFloats(b.f, b.u), count: b.f.length / 10, alpha: alphaDraw, op: nd.op, row, ib: b.ib });
          }
        }
        break;
      }
      case 'image': case 'svg': {
        const content = nd.props.content;
        if (!content || content.r !== 'str') break; // clé d'asset SEULEMENT (jamais du SVG inline)
        const asset = hosts.asset(content.v);
        if (!asset) break; // pas chargé : rien (l'hôte re-packera au chargement)
        for (const i of bars) {
          const cI = coordPx(at, scene, i, view, hosts, row, pres, nd.op, pk);
          if (!cI) continue;
          const c = xf(cI, i);
          if (!c) continue; // T7.k
          const gsI = dynS ? scaleI(i) : groupScale;
          const w = f32z(sizeAt('w', i, asset.w) * gsI); // T7.k : produits collapsés au write
          const h = f32z(sizeAt('h', i, asset.h) * gsI);
          const f: number[] = [];
          const u: Array<[number, number]> = [];
          f.push(c.x, c.y, w / 2, h / 2, f32z(sizeAt('rotate', i, 0) + (dynR ? rotI(i) : groupRot)), 0, 0, 1, 1, 0); // T7.k r2-A : somme rotate collapsée (writer propre, hors pushShape)
          u.push([9, rgbaToLE(paint(nd.props.color, i) ?? 0xffffffff, opDyn ? opacAt(i) : opacity)]);
          const dr: SceneDraw & { k: 'tex' } = { k: 'tex', mode: 0, texture: asset.texture, space: 'px', data: finishFloats(f, u), count: 1, alpha: alphaDraw, op: nd.op, row, ib: [i] };
          if (asset.ext != null) dr.ext = asset.ext;   // T5V.b — draw VIDÉO : l'overlay résout la texture externe PER-FRAME (clé conditionnelle : jamais un ext:undefined dans les draws image)
          draws.push(dr);
        }
        break;
      }
      default: break; // prims d'action (spawn/effect…) : T4/T5 — jamais dessinés ici
    }
    } // rows
    if (ephBatch) {
      // c2.b — rangées settlées pour tous les progs MARQUÉS du nœud : elles reçoivent
      // la sentinelle t0s = −1 au merge. Un ref SANS AUCUNE marque est IGNORÉ (purge
      // streak-c2-r1 A HIGH : un prog jamais transporté [droppé au cap 3 slots ou
      // canal hors-kernel] n'a JAMAIS de marques — l'ancien break empoisonnait
      // l'intersection À VIE ⇒ jamais de sentinelle ⇒ les rangées settlées recevaient
      // K·c(1) sur du genBase = DOUBLE. Un ref non-écrit ne joue pas au kernel : il
      // ne compte NI pour la sentinelle NI pour le double). La cohérence « marques
      // ensemble » est garantie par la loi du settle batchée (maturité = MAX ms) ET
      // par le solo-splitté qui ne marque plus (purge A MEDIUM, overlay).
      // Réconciliation respawn/re-arm déjà passée (wrapper) — les marques sont valides.
      let settledRows: Set<number> | null = null;
      const naB = animCtx ? scene.prog.anim[nd.op] : null;
      if (naB && naB.progs.length > 0 && animCtx) {
        for (const pr of naB.progs) {
          const marks = animCtx.settled.get(pr.genRef);
          if (!marks?.size) continue;
          if (settledRows === null) settledRows = new Set(marks.keys());
          else { for (const r of settledRows) if (!marks.has(r)) settledRows.delete(r); }
          if (settledRows.size === 0) { settledRows = null; break; }
        }
      }
      mergeEphRowDraws(draws, drawsMark, soloRows, ephInsts as ReadonlyArray<{ bar: number; bornMs?: number }>, settledRows);
    }
    // T7.f.3 — finalise le P de CE nœud (consommé à l'attache) : PIVOT ⇒ fx.parentP (le
    // pivot px chaîne-mappé, per-nœud) ; CENTRE-FEUILLE ⇒ l'ancre capturée SI uniforme
    // (affLn 1) — poison/vide ⇒ null = refus (drop-compté à l'attache). f32z : jamais un
    // ±Inf/NaN au buffer uniforme (la garde F3 des résolveurs fx).
    if (fx.parentP !== null) {
      affParent.set(nd.op, { p: Float32Array.of(f32z(fx.parentP.x), f32z(fx.parentP.y), 0, 0), leaf: false });
    } else if (affLeaf) {
      affParent.set(nd.op, affLn === 1 ? { p: Float32Array.of(f32z(affLx), f32z(affLy), 0, 0), leaf: true } : null);
    }
    // T7.f.3 purge r1 F1 (MEDIUM/HIGH, byte-prouvé A) — RETRY NOT-CARRIED : un slot ch12/13
    // ACCEPTÉ à l'extraction (fold bake/neutre — le slot est supposé porter l'anim) mais que
    // l'attache DROPPERAIT sur CHAQUE draw du nœud (le prédicat MIROIR exact de l'attache :
    // P absent/null [poison centre-feuille, pivot mort, P-résidu per-barre F2] ou seg
    // self-spin [ap.leaf ⊗ segMode ≠ 1]) rendrait au bake (rotate)/neutre 1 (scale : rayon
    // DIVISÉ) SANS slot compensateur. Re-pack du nœud en NOT-CARRIED : fold genBase + zéro P
    // ⇒ la feuille devient IDENTIQUE au refusé (même fold, même espace/classification, drop
    // COMPTÉ à l'attache — affParent effacé ⇒ chaque ch12/13 droppe au même endroit qu'avant).
    // La P-utilisabilité est DATA-DÉPENDANTE (affLn se découvre en packant : 2 barres
    // coïncidentes = P uniforme ACCEPTÉ) ⇒ indécidable avant le pack — d'où le retry post-pack,
    // ≤ 1 par nœud (uncarried ; la 2e passe a carried = false par construction). Un plan sans
    // conteneur animé ne paie RIEN (carried false). Si UN draw émet le slot (mixte —
    // inatteignable aujourd'hui : seg mode 0 ⇒ nœud tout-seg), le fold carried reste (jamais
    // de double-compte sur le draw émetteur).
    if (fx.carried && draws.length > drawsMark && !(uncarried !== null && uncarried.has(nd.op))) {
      const ap = affParent.get(nd.op) ?? null;
      let allDrop = true;
      for (let di = drawsMark; di < draws.length; di++) {
        const d = draws[di];
        if (ap !== null && !affSegSpin(ap, d)) { allDrop = false; break; }
      }
      if (allDrop) {
        (uncarried ??= new Set()).add(nd.op);
        affParent.delete(nd.op);
        draws.length = drawsMark;
        ndi--;
        continue;
      }
    }
    // T7.j.4-text — RETRY (le patron F1, prédicat-miroir tex) : bake-max APPLIQUÉ mais P
    // inutilisable (ancre NON-uniforme — texte per-barre/rangées divergentes ⇒ affParent
    // null/absent) : l'attache dropperait le slot ch13 sur CHAQUE draw tex — les glyphes
    // resteraient cuits à M SANS compensation (trop grands, figés). Re-pack NOT-CARRIED :
    // bake normal (côté a — le monde d'avant-volet EXACT) + drop-compté à l'attache
    // (affParent null). ≤ 1 retry par nœud (uncarried) ; disjoint du retry F1 (la borne
    // compose d'extraction interdit conteneur-affine ⊗ size-texte sur la même feuille).
    if (tsMaxUsed && (affParent.get(nd.op) ?? null) === null && !(uncarried !== null && uncarried.has(nd.op))) {
      (uncarried ??= new Set()).add(nd.op);
      affParent.delete(nd.op);
      draws.length = drawsMark;
      ndi--;
      continue;
    }
  }
  // T4.b — effets de scène actifs : `flash` = voile plein-pane (op −1 = NON pickable,
  // convention overlay — pickScene saute op < 0). L'intensité de base = 0,25 × amp
  // (la COURBE de decay = T5) ; la présence/absence est le fait T4 (e2e screenshot).
  if (eph && (!onlyOps || onlyOps.has(-1))) {
    for (const fxe of eph.effects()) {
      if (fxe.fx !== 'flash') continue; // bounce/pulse/shake : trackés, transform = T5
      const pv = fxe.colorPV;
      const color = pv && pv.p === 'color' && typeof pv.v === 'number' ? pv.v >>> 0
        : pv && pv.p === 'token' && typeof pv.t === 'string' ? hosts.token(pv.t) >>> 0
        : hosts.token('accent') >>> 0; // défaut : l'accent de la palette hôte
      const { x, y, w, h } = view.rect;
      const f: number[] = [];
      const u: Array<[number, number]> = [];
      pushShape(f, u, x + w / 2, y + h / 2, w / 2, h / 2, 0, color, null, 0, 0, Math.max(0, Math.min(1, 0.25 * fxe.amp)));
      draws.push({ k: 'shape', shape: 2, space: 'px', data: finishFloats(f, u), count: 1, alpha: 1, op: -1, row: 0, ib: [-1] });
    }
  }
  // ── T5.c — ATTACHE les programmes d'animation aux draws émis (post-passe : le
  // mapping canal→kernel + le cap 3 slots + la conversion d'unités au RENDER). Les
  // draws éphémères portent leur t0 = bornMs de L'INSTANCE (re-packés au spawn — le
  // clock per-draw reste stable entre packs) ; les retenus = t0 null (époque overlay).
  const anims2 = scene.prog.anim;
  // admission canal→kernel : SOURCE UNIQUE scene-anim.KCH (purge r6-A — l'overlay
  // filtre les slots d'EFFET avec la MÊME table ; purge r5-A : mesh sans rot — le
  // contour auto seg d'un path ne tournerait pas [double-image], x/y restent aux
  // deux kernels = translate SYNC ; le VS de chaque kernel = miroir exact).
  // l'échelle prop→slot DÉPEND DU TAG (trouvé à la sonde AN-1) : pour square/rect,
  // size/w/h = étendue PLEINE → half = ÷2 ; pour dot/circle/ring/triangle/poly, size
  // est le RAYON (hw = r — scene-pack:546 `sizeAt('r', sizeAt('size'))`) → ×1.
  const scaleOf = (tag: string, prop: string): number =>
    prop === 'w' || prop === 'h' ? 0.5 : prop === 'size' && (tag === 'square' || tag === 'rect') ? 0.5 : 1;
  // T6R.d d3 / T7.c #4 — la BORNE DE SYNCHRONIE du rot animé (loi AN-15) est LEVÉE pour le cas
  // UNIFORME : le kernel seg porte un pivot PER-INSTANCE (i_anchor), un path multi-ancres tourne
  // chaque contour autour de SON ancre en SYNC avec le fill mesh (per-ancre via i_pos). MAIS un
  // CONTOUR de path (multi-segments : N arêtes par ancre) dont la PHASE du rot est per-instance —
  // stagger (spread>0) OU contour batché (a_t0) — voit ses N arêtes tourner de dRot DIVERGENTS
  // (stag = spread/(segs×ancres−1) ≠ la phase du fill/des voisines) ⇒ le contour se DÉCHIRE à
  // chaque sommet partagé (relecture A r1+r2 : c'est une propriété du CONTOUR — stroke-seul et
  // open [sans mesh] déchirent aussi). On GARDE le drop du rot pour un path À CONTOUR dans CE cas
  // (v1 : stagger/batch ⊗ rot ⊗ path-à-contour = pas de rot ; sans stagger/batch, rot per-ancre OK).
  const rotDesync = new Set<number>();
  {
    const hasContour = new Set<number>(), hasBatchedSeg = new Set<number>();
    for (const d of draws) {
      if (d.op < 0 || scene.prog.nodes[d.op].t !== 'path') continue;
      if (d.k === 'seg' && d.segMode === 1) hasContour.add(d.op); // le CONTOUR (segMode 1) — rempli OU stroke-seul OU open
      if (d.k === 'seg' && d.rows) hasBatchedSeg.add(d.op);
    }
    for (const op of hasContour) { const na = anims2[op]; if (na && ((na.spread ?? 0) > 0 || hasBatchedSeg.has(op))) rotDesync.add(op); }
  }
  for (const d of draws) {
    if (d.op < 0) continue;
    // T7.j.4 — GLOW : la BASE per-draw du halo (→ u.parent.w au kernel, la lane spare
    // T7.f.3). scalarAt AVEC pk : un gen glow EN VOL bake à c = 0 (fin → côté a,
    // périodiques → 0 — « peint = packé + K·c ») ; settlé/pack NU : la photographie
    // genBase (le settle-rebake réécrit la base, la loi additive de half/rot). Contexte
    // HOISTÉ (i = −1, rangée du draw) — per-barre/per-instance hors-v1 (lane per-draw,
    // consigné). Posé SEULEMENT > 0 (0/na/absent ⇒ undefined ⇒ le renderer laisse la
    // lane à 0 — byte-identique) ; clamp ≥ 0 (jamais un halo négatif) + f32z (jamais un
    // NaN/±Inf au buffer). AVANT le gate anim : un glow STATIQUE (zéro slot) peint aussi.
    const gpv = nodes[d.op].props.glow;
    if (gpv !== undefined) {
      const gv = scalarAt(gpv, scene, -1, view, hosts, d.row, pres, d.op, pk);
      if (gv !== null && gv > 0) d.glow = f32z(gv);
    }
    const na = anims2[d.op];
    if (!na || (na.progs.length === 0 && na.spread === 0)) continue;
    const okCh = KCH[d.k];
    const slots: DrawAnimSlot[] = [];
    let dropped = na.dropped;
    let alphaBase: number | null = null;
    let parentVec: Float32Array | null = null; // T7.f.3 — le P de l'affine-conteneur (posé au 1er slot ch12/13 émis ; null = uniforme `parent` à 0, kernel identité)
    let mixB: Uint32Array | null = null; // T7.e #8 — B per-draw des canaux mix ([fill, stroke] u32 LE → p0.z/w)
    // T7.e (dernier volet) — l'aux base (animMeta.w) est décidée en POST-passe : le pack doit
    // connaître le colorB FINAL de CHAQUE jambe avant de router les bases (un fade sur une jambe
    // MIXÉE va à l'aux car p0.z/w est pris ; un fade SANS mix garde p0.z/w). legColorB note les
    // jambes à colorB, pendingBase collecte les bases (slot + leg), résolues après la boucle.
    const legColorB = { fill: false, stroke: false };
    let fillBase: number | null = null, strokeBase: number | null = null;
    const pendingBase: { slot: DrawAnimSlot; leg: 'fill' | 'stroke'; base: number; baseA: number | null; isFade: boolean }[] = [];
    // T7.d #10 — amp:feed : LA colonne amp du draw = le PREMIER prog ampFeed (MIROIR de l'émission
    // ampProg — même `find` sur le même NodeAnim ⇒ le bit sel s'aligne au i_amp packé). Un seul i_amp
    // per-instance ⇒ le bit 12 n'est armé QUE pour les progs partageant cette colonne ; un 2e ref
    // DISTINCT est droppé-compté (il joue à amp 1, K amp-libre — v1 : une colonne amp par draw, registre).
    const ampRef0 = na.progs.find((p) => p.ampFeed === true && p.ampRef !== undefined)?.ampRef ?? null;
    // c2.c (purge streak-r1 A) : rang de transport FIGÉ des draws batchés — un ref
    // settled skippé OCCUPE sa place au cap 3 : jamais de PROMOTION d'un 4e prog
    // quand les premiers s'éteignent. La population des slots d'un nœud batché est
    // STATIQUE À VIE (les 3 premiers transportables) ⇒ l'ensemble des refs MARQUÉS
    // est stable ⇒ l'intersection sentinelle ne vacille jamais (le 4e, jamais écrit,
    // n'a jamais de marques et reste ignoré). Solo : comportement historique intact.
    let slotRank = 0;
    for (const pr of na.progs) {
      // settlé (réconcilié au wrapper) : bake normal, plus de slot — solo : LA rangée
      // du draw ; c2.b batché (rows[]) : TOUTES ses rangées (le slot vit tant qu'UNE
      // vole, les settlées sont neutralisées par la sentinelle t0s = −1 au kernel)
      const marks = animCtx?.settled.get(pr.genRef);
      if (marks && (d.rows ? d.rows.every((r) => marks.has(r)) : marks.has(d.row))) {
        if (d.rows && okCh.has(pr.ch) && slotRank < 3) slotRank++; // la place reste consommée (batché)
        continue;
      }
      if (!okCh.has(pr.ch)) { dropped++; continue; } // canal non transportable sur CE kernel
      if (pr.ch === ANIM_CH.rot && (d.k === 'seg' || d.k === 'mesh') && rotDesync.has(d.op)) { dropped++; continue; } // T7.c #4 — path REMPLI à phase de rot PER-INSTANCE (stagger/batch) : fill/contour désync ⇒ drop (v1, relecture A r1)
      if ((d.rows ? slotRank : slots.length) >= 3) { dropped++; continue; } // cap uniforme (compté, jamais silencieux) — purge r2 : un prog HÉRITÉ (fromOp) n'atteint JAMAIS ce cap (prépendé + cappé-3 à l'extraction, ch0 transportable partout) ; seuls des progs PROPRES droppent ici sous un héritage (« group opacity wins the cap », owner)
      // T7.f.3 — ch12/13 : le slot n'est émis QUE si le P du nœud EXISTE (affParent — null/absent
      // = centre-feuille non-uniforme [poison] ou pivot mort ⇒ drop-compté, JAMAIS un P faux) ;
      // et le mode CENTRE-FEUILLE refuse un seg self-spin (segMode ≠ 1 : line/sparkline — leur
      // fold statique n'a jamais eu d'ancre-rotate ; le contour de path [mode 1, P = l'ancre du
      // mesh jumeau] passe ⇒ fill + contour SYNC). Le mode PIVOT passe sur TOUS les kernels.
      // Placé APRÈS le cap : parentVec n'est posé QUE si le slot est réellement émis (aucun
      // continue ch12/13-atteignable ne reste en aval) — parent ⟺ slot armé, byte-propre.
      if (pr.ch === ANIM_CH.containerRot || pr.ch === ANIM_CH.containerScale) {
        const ap = affParent.get(d.op);
        if (ap === undefined || ap === null) { dropped++; continue; }
        if (affSegSpin(ap, d)) { dropped++; continue; } // borne partagée avec le retry F1 (source unique — après le retry, ce site reste la défense du cas mixte inatteignable)
        parentVec = ap.p;
      }
      const unit: 0 | 1 | 2 = pr.dataUnit; // l'espace de la COORD SOURCE (une coord data animée route px au pack mais son K reste en unités données)
      if (pr.ch === ANIM_CH.alpha && pr.baseA !== null) alphaBase = pr.baseA; // d4 (≤1 slot alpha par draw — une prop opacity, un pattern)
      const ampBit = pr.ampFeed === true && pr.ampRef?.r === 'col' && ampRef0?.r === 'col' && pr.ampRef.c === ampRef0.c; // T7.d #10 (fix relecteur A r1) : armer SSI MÊME colonne (index c), PAS l'identité d'objet — le compilateur forge un {r:'col'} FRAIS par occurrence feed (draw-list) ⇒ `=== ampRef0` était MORT (2e prog jamais armé). Comparer c fait qu'UNE colonne sur PLUSIEURS canaux d'un draw arme TOUS (tous ×i_amp partagé)
      if (pr.ampFeed === true && !ampBit) dropped++; // T7.d #10 — une 2e colonne DISTINCTE (c ≠) : hors de l'unique i_amp ⇒ non armée (joue amp 1), comptée
      // T7.e #8 (purge r1+r2 relecteur A) + #9 : le LEG d'un `color` mix/fade suit le baking du
      // kernel — `fill = paint(fill) ?? paint(color)` (non-circle → color→FILL) ; circle
      // `stroke = paint(stroke) ?? paint(color)` (color→STROKE). Le `??` = PRÉCÉDENCE DE PRÉSENCE :
      // `color` ne bake dans une jambe QUE si la peinture EXPLICITE de cette jambe est ABSENTE.
      // L'extraction route color→stroke-leg par défaut (kernel-aveugle : mix→9, fade→11) ;
      // le PACK, qui connaît nd.t + nd.props, RÉSOUT le leg (`legCh`) pour les DEUX familles —
      // les 4 canaux de peinture = fill-leg {8, 10} / stroke-leg {9, 11} :
      //   · jambe explicite PRÉSENTE ⇒ `color` bake NULLE PART ⇒ mix/fade DROPPÉ-COMPTÉ (r2 : sinon
      //     il détournait un fill:mix voisin sur SA courbe, ou hijackait un fill statique — faux EN VOL) ;
      //   · sinon ⇒ armé sur la jambe du baking (non-circle→fill-leg, circle→stroke-leg ; r1 : un
      //     `dot {color: mix}` SOLO armait i_stroke=0 et le fill restait A STATIQUE, dropped=0 muet).
      let legCh = pr.ch;
      if (pr.prop === 'color' && d.k === 'shape') {
        const nt = nodes[d.op].t;
        const legTaken = nt === 'circle' ? nodes[d.op].props.stroke !== undefined : nodes[d.op].props.fill !== undefined;
        if (legTaken) { dropped++; continue; } // color bake NULLE PART (la jambe explicite gagne le ??)
        if (nt !== 'circle') legCh = pr.ch === ANIM_CH.mixStroke ? ANIM_CH.mixFill : ANIM_CH.alphaFillLeg; // 9→8 (mix) / 11→10 (fade) ; circle garde le stroke-leg de l'extraction
      }
      if (legCh === ANIM_CH.mixFill || legCh === ANIM_CH.mixStroke) {
        // T7.e #8 — la couleur B du canal mix, résolue PER-DRAW (palette hôte) → u32 LE
        // à opacité 1 (rgbaToLE(·, 1) — le contrat p0.z/w ; A voyage déjà dans i_fill/
        // i_stroke, bake normal). Défense en profondeur : mixPaintProg gate la FORME
        // (color/token) à l'extraction — un mixB imprévu droppe COMPTÉ, jamais un
        // slot armé sur un u32 garbage. LEG = legCh (le `color` suit le baking, ci-dessus).
        const bu = pr.mixB !== undefined ? mixOperandU32(pr.mixB, hosts) : null;
        if (bu === null) { dropped++; continue; }
        (mixB ??= new Uint32Array(2))[legCh === ANIM_CH.mixFill ? 0 : 1] = rgbaToLE(bu, 1);
        legColorB[legCh === ANIM_CH.mixFill ? 'fill' : 'stroke'] = true; // T7.e (dernier volet) — la jambe porte un colorB (p0.z/w PRIS ⇒ un fade sur elle ira à l'aux)
      }
      slots.push({
        sel: packSel(legCh, pr.kind, pr.ease, ampBit) // legCh = pr.ch hors `color` mix/fade ; le `color` suit le baking (Finding 1)
          + (pr.gate === undefined ? 0 : SEL_WHENGATE + (pr.gate === '>' ? SEL_GATEDIR : 0)), // T7.j.3 — bits 14/15 du when-alpha-gate (source unique AnimProg.gate ; K ci-dessous = le seuil normalisé, scaleOf('when') = 1)
        k: pr.k * scaleOf(nodes[d.op].t, pr.prop),
        unit,
        ms: pr.ms,
        fin: pr.fin,
        settleZero: pr.settleZero,
        pre: pr.ease === ANIM_EASE.pre ? resolvePre(pr.easeName, pr.easeArgs) : null,
        ref: pr.genRef,
        seed: pr.seed ?? null, // T7.j.1 — rand(seed) : ⊕ au clock à l'overlay
        pickArgs: pr.pickArgs ?? null, // T7.j.1b — pick : les args const voyagent CPU-side (jamais l'uniform GPU)
      });
      if (d.rows) slotRank++;
      // T7.e (dernier volet) — PENDING de la base aux (résolue en POST-passe : elle connaît le
      // colorB FINAL de chaque jambe, AUCUNE dépendance d'ordre). Enregistré pour TOUT prog fade
      // (10/11 — MÊME base 0 : le bit 13 doit être aiguillé loin du colorB si la jambe MIXE) ET
      // TOUT mix PARTIEL (8/9, baseA ≠ 0 — le t-base d'un sweep-du-t-de-mix ; le mix PLEIN #8
      // reste base 0 sans aux). Le colorB du mix reste écrit dans mixB[] ci-dessus, INCHANGÉ.
      const isFadeCh = legCh === ANIM_CH.alphaFillLeg || legCh === ANIM_CH.alphaStrokeLeg;
      const isMixCh = legCh === ANIM_CH.mixFill || legCh === ANIM_CH.mixStroke;
      // T7.j.4-text — le ch13 size-texte à base ≠ 0 (sizeBake — s(t) = a/M + (K/M)·c) route
      // sa base vers l'aux lane FILL (animMeta.w.x — LIBRE sur tex : KCH.tex n'a ni ch8 ni
      // ch10, jamais de contention avec le stroke-leg .y d'un color mix/fade). Base 0
      // (naissance 0→b) : bit 13 unset ⇒ base 0.0 au kernel — byte-min, rien d'écrit.
      if (isFadeCh || ((isMixCh || pr.sizeBake !== undefined) && pr.baseA !== null && pr.baseA !== 0)) {
        pendingBase.push({ slot: slots[slots.length - 1], leg: (legCh === ANIM_CH.mixFill || legCh === ANIM_CH.alphaFillLeg || pr.sizeBake !== undefined) ? 'fill' : 'stroke', base: pr.baseA ?? 0, baseA: pr.baseA, isFade: isFadeCh });
      }
    }
    // T7.e (dernier volet) — POST-passe base aux : chaque jambe connaît maintenant son colorB
    // FINAL (legColorB). Un mix PARTIEL prend TOUJOURS l'aux (son colorB occupe déjà p0.z/w) ;
    // un fade prend l'aux SSI sa jambe MIXE (fade(mix)), sinon il garde le chemin #9-out p0.z/w
    // (fade-out en bits f32) ou rien (fade-in base 0). auxB reste null sauf si une base a été
    // routée en aux ⇒ animMeta.w JAMAIS poké pour les cas #8/#9/kernels (bit 13 unset partout
    // ailleurs) ⇒ BYTE-IDENTIQUE. Post-filtre nestedFadeMix, une jambe n'a jamais 2 bases.
    for (const pb of pendingBase) {
      const useAux = pb.isFade ? legColorB[pb.leg] : true; // mix partiel ⇒ toujours aux (colorB pris) ; fade ⇒ aux SSI la jambe mixe
      if (useAux) {
        if (pb.leg === 'fill') fillBase = pb.base; else strokeBase = pb.base;
        pb.slot.sel |= SEL_AUXBASE; // bit 13 sur CE slot : le kernel lit la base dans animMeta.w
      } else if (pb.baseA !== null) {
        (mixB ??= new Uint32Array(2))[pb.leg === 'fill' ? 0 : 1] = f32bits(pb.base); // #9-out INCHANGÉ (fade-out SANS mix → p0.z/w en bits f32)
      }
      // fade-in SANS mix (baseA null ∧ useAux false) : rien écrit ⇒ p0.z/w = 0, bit 13 unset = #9 IDENTIQUE
    }
    const auxB = (fillBase !== null || strokeBase !== null) ? packAux(fillBase, strokeBase) : null;
    if (slots.length === 0 && na.spread === 0 && dropped === na.dropped) continue;
    let t0: number | null = null;
    if (d.rows && d.t0RefMs !== undefined) {
      t0 = d.t0RefMs; // c2.b — batché : la référence du batch (les offsets voyagent en t0s)
    } else if (ephOps.has(d.op) && eph) {
      const root = rootOpOf(nodes, d.op);
      const inst = eph.instancesOf(root)[d.row] as { bornMs?: number } | undefined;
      if (inst && typeof inst.bornMs === 'number') t0 = inst.bornMs;
    }
    // c2.b — draw batché (rows[]) : slot.w transporte msInv (l'horloge per-instance
    // du kernel EphA), le stagger est SACRIFIÉ — dropped compté, jamais silencieux
    // (il était déjà INERTE sur les draws per-instance count-1 : f32(i) = 0).
    let stag = 0;
    let rowStag = 0;
    if (na.spread > 0) {
      if (d.rows) dropped++;
      else {
        stag = na.spread / Math.max(1, d.count - 1);
        // T7.j.1 — stagger INTER-RANGS : les rangs de repeat sont des draws SÉPARÉS à
        // la MÊME époque — le spread les cadence AUSSI (biais d'horloge per-draw à
        // l'overlay, rang 0 d'abord). Éphémères EXCLUS — DÉFENSE-pure : d.row d'un éph
        // = index d'INSTANCE (t0 déjà per-instance via bornMs), que repeatRows(nd)
        // biaiserait à FAUX ; inatteignable AUJOURD'HUI (pools = prim top-level ⇒
        // spread 0 ; latch = rangée 0 unique ; repeatRows d'un dot latché sous group
        // = 1) — gardée contre un nesting futur, coût nul.
        if (!ephOps.has(d.op)) {
          const nRows = repeatRows(nodes[d.op]);
          if (nRows > 1) rowStag = na.spread / (nRows - 1);
        }
      }
    }
    d.anim = {
      slots,
      stag,
      rowStag,
      alphaBase,
      t0Ms: t0,
      dropped,
      f16: new Float32Array(16),
      mixB,
      auxB,
      parent: parentVec,
    };
  }
  return draws;
}

/** contenu textuel d'un nœud text au contexte (str const, fmt épinglé, colonne via fmt). */
function textAt(v: DrawPV, scene: DrawScene, i: number, view: SceneViewBox, hosts: SceneHosts, row = 0, pres: ScenePresentation = PRES_BASE, op = -1, pk: PackAnim | null = null): string | null {
  if (v.r === 'per') return textAt(v.vals[Math.min(row, v.vals.length - 1)], scene, i, view, hosts, row, pres, op, pk);
  if (v.r === 'str') return v.v;
  if (v.r === 'fmt') {
    const args = v.args.map((a) => (a.r === 'str' ? a.v : scalarAt(a, scene, i, view, hosts, row, pres, op, pk)));
    return evalFmt(v.f, args); // TOTALE (draw-list) — jamais un throw au paint
  }
  const s = scalarAt(v, scene, i, view, hosts, row, pres, op, pk);
  return s === null ? 'na' : String(s);
}

/** clusters de graphèmes (Intl.Segmenter si dispo — sinon code points ; les étiquettes
 * de chart sont ASCII/latin dans le cas chaud, le fallback est sûr). */
function splitClusters(s: string): string[] {
  const Seg = (globalThis as { Intl?: { Segmenter?: new (loc?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } } }).Intl?.Segmenter;
  if (Seg) {
    const out: string[] = [];
    for (const g of new Seg(undefined, { granularity: 'grapheme' }).segment(s)) out.push(g.segment);
    return out;
  }
  return Array.from(s);
}
