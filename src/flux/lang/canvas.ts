// src/flux/lang/canvas.ts — P3 étape T1 : les TABLES du plan CANVAS (§5) — source unique.
//
// Module PUR (imports : kinds + limits + types AST seulement — jamais infer/dag) : l'inférence
// (infer.ts) DRIVE ces tables pour le typage COMPLET du plan présentation — P3 remplace le
// « typé lâche, resserré en P3 » de P1 (HANDOFF-flux-P1-asbuilt) ; le lowering T2 (draw.ts)
// re-consommera les MÊMES tables (schémas de props, budgets) — zéro dérive possible.
//
// DESIGN (décisions T1) :
//   • Le set de primitives et le MODÈLE DE PROPS sont CLOS (lang §4.1.2, §5 « toutes le même
//     modèle de props ») — prop inconnue = ErrArg AU COMPILE (« erreurs qui ne font jamais
//     mal », §17) ; le sanitizer hôte re-vérifiera au décode (défense en profondeur, §10.1
//     display), jamais comme mécanisme primaire.
//   • Les ENUMS de valeur (blend, formes de wave, noms d'ease) sont des IDENT allowlistés AU
//     SITE (patron metaArg/input C28e : tranchés STRUCTURELLEMENT, jamais un lookup d'ident
//     libre) — 0 mot réservé neuf, 0 treillis.
//   • Générateurs CANVAS-only (§5 axe 2) : table SÉPARÉE de BUILTINS — les lire depuis
//     l'ANALYSE est [ErrFirewall] (§3.2.5), exactement comme HOST_REFS_CANVAS. `spring` MIGRE
//     ici depuis BUILTINS (accident de P1 : un signal d'animation per-frame n'a aucune
//     sémantique par-barre — l'analyse ne doit jamais le voir).
//   • Budgets de scène (§7.3 display) : const-foldés au compile — [ErrSceneBudget], jamais un
//     OOM au run. Caps HOST-FIXES (limits.ts). Le budget agrégé (produit des multiplicateurs
//     imbriqués repeat/for + pools spawn) se calcule ici, sur l'AST, avec les const-values
//     de l'inférence en oracle (callback — le module reste pur).
//   • v1 assume : rand()/rand(seed) TOUS DEUX canvas-only (le PRNG entier épinglé qui
//     légitimerait rand(seed) côté ANALYSE, §3.2.5, est un chantier séparé post-P3).

import type { Kind } from './kinds.ts';
import { NUM, TIME, BARSPAN, osc } from './kinds.ts';
import type { Stmt, Expr, BlockItem, UiChild, PrimStmt } from './ast.ts';
import { MAX_SCENE_OPS, MAX_SCENE_INSTANCES, SPAWN_POOL_CAP, PATH_CMDS_MAX, PATH_DATA_MAX_LEN, MAX_PLAN_STR_LEN, SCENE_GEN_ARGS_MAX, SCENE_CONST_ABS_MAX, SCENE_VALUE_DEPTH_MAX } from './limits.ts';

// ── générateurs & combinateurs CANVAS-only (§5 axe 2) ───────────────────────

/** Paramètre d'un générateur canvas : vérifié par l'inférence (les formes `waveKind`/`ease`
 * sont STRUCTURELLES — ident/call allowlisté au site, jamais synthétisé). T7.a a2 :
 * `'any'` (spring/hold/lerp de P1, non contraint) est REMPLACÉ par `'animable'` =
 * scalaire (dimensionné compris — spring(close) reste un bord d'état légal) ∪ color
 * (spring(up) : unsup PROPRE au lowering v1, réouverture colorMix T7.e) — LE prédicat
 * des bornes de tween (tweenSigSynth), source unique. Une string/vec/scène n'est
 * jamais animable. */
export interface CanvasParamSpec {
  p: 'scalar' | 'signal' | 'duration' | 'pair' | 'vec' | 'waveKind' | 'animable';
  opt?: boolean;
}
/** Retour : un Kind fixe, ou une projection des arguments — 'arg0' (κ(a0) : spring/hold),
 * 'el0' (élément du vec a0 : pick), 'join01' (join a0⊔a1 : lerp), 'pairJoin0' (join des deux
 * côtés de la paire a0 : sweep). Les retours-projection ne portent JAMAIS de const-value :
 * une valeur animée n'est pas const-foldable — `burst(hold(4, 2s))` reste non-const au budget
 * (B-F1 : au top-level d'ANALYSE, `repeat rand()` tombe d'abord sur le PARE-FEU — le site
 * atteignable de cette règle est un compte animé DANS un contexte canvas). */
export interface CanvasSig { params: CanvasParamSpec[]; ret: Kind | 'arg0' | 'el0' | 'join01' | 'pairJoin0' }

export const CANVAS_BUILTINS: Record<string, CanvasSig> = {
  // générateurs (§5 axe 2) — per-frame pur-temps (strate b, hors-oracle) sauf spring/hold
  // (bord d'état, strate a au BORD — la trajectoire reste cosmétique, display §2.2)
  sweep: { params: [{ p: 'pair' }, { p: 'duration' }], ret: 'pairJoin0' },
  wave: { params: [{ p: 'waveKind' }, { p: 'scalar' }, { p: 'duration' }], ret: NUM },
  spring: { params: [{ p: 'animable' }, { p: 'scalar', opt: true }], ret: 'arg0' },
  noise: { params: [{ p: 'scalar', opt: true }, { p: 'scalar', opt: true }], ret: NUM },
  ramp: { params: [{ p: 'duration', opt: true }], ret: osc(0, 1) },
  throb: { params: [{ p: 'scalar', opt: true }], ret: osc(0, 1) },
  // hasard (§5 axe 2) — v1 : NON-seedé ET seedé canvas-only (cf. en-tête)
  rand: { params: [{ p: 'scalar', opt: true }], ret: osc(0, 1) },
  pick: { params: [{ p: 'vec' }], ret: 'el0' },
  // combinateurs (§5 axe 2 « combine »)
  lerp: { params: [{ p: 'animable' }, { p: 'animable' }, { p: 'scalar' }], ret: 'join01' },
  since: { params: [{ p: 'signal' }], ret: BARSPAN },
  hold: { params: [{ p: 'animable' }, { p: 'duration' }], ret: 'arg0' },
  // temps réel (§5 axe 2) — non-replayable par essence
  now: { params: [], ret: TIME },
};
Object.setPrototypeOf(CANVAS_BUILTINS, null);
/** noms dérivés (anti-drift, patron HOST_REF_NAMES/KERNEL_LEN_SLOTS). */
export const CANVAS_BUILTIN_NAMES: readonly string[] = Object.keys(CANVAS_BUILTINS).sort();

// ── enums de valeur (allowlists hôte, tranchées AU SITE) ────────────────────

export const WAVE_KINDS: ReadonlySet<string> = new Set(['sin', 'tri', 'saw']);
/** modes de blend host-allowlistés (v1 — extension par la même ouverture A0). */
export const BLEND_MODES: ReadonlySet<string> = new Set(['normal', 'add', 'screen', 'multiply', 'overlay']);
/** courbes d'ease du catalogue host-vetté (display §3) : noms nus, ou formes appliquées
 * `outBack(s)` / `cubicBezier(a,b,c,d)` / `springCurve(k,d)` — args CONST (validés au site). */
export const EASE_NAMES: ReadonlySet<string> = new Set(['linear', 'inOutCubic', 'outBack', 'cubicBezier', 'springCurve']);
export const EASE_CALL_ARITY: Readonly<Record<string, number>> = { outBack: 1, cubicBezier: 4, springCurve: 2 };
/** tokens de COULEUR sémantiques (up/down/neutral — résolus par l'hôte au paint). */
export const COLOR_TOKENS: ReadonlySet<string> = new Set(['up', 'down', 'neutral']);
/** champs du record hôte `screen.*` (§4.5) — source unique infer (record) ⇄ validateur de
 * plan ⇄ packer (scene-pack scalarAt) ; l'ordre est celui du record U7/U8 gelé. */
export const SCREEN_FIELDS: readonly string[] = ['w', 'h', 'cx', 'cy', 'left', 'right', 'top', 'bottom'];
/** champs du record hôte `self.*` (état de présentation) — même source unique (les paths
 * `tween`/`set` du plan sont `self.<f>`, f ∈ cette liste). */
export const SELF_FIELDS: readonly string[] = ['opacity', 'x', 'y', 'glow'];

// ── catalogues CLOS du plan retenu (sanitizer T6 — producteur ⇄ validateur) ──

/** noms `{p:'token'}` légaux au plan : couleurs sémantiques ∪ waveKind ∪ eases NUS ∪ blend
 * (chaque source reste l'allowlist tranchée à SON site — l'union est la frontière du plan). */
export const SCENE_TOKEN_NAMES: ReadonlySet<string> = new Set([...COLOR_TOKENS, ...WAVE_KINDS, ...EASE_NAMES, ...BLEND_MODES]);
/** noms `{p:'gen'}` légaux : builtins canvas ∪ eases APPLIQUÉS (`cubicBezier(…)`) ∪ les
 * 3 formes spéciales du lowering (`hover` signal nu, `bar.isLast`, `tween` = TweenSig)
 * ∪ les waveKinds (T5.a : le token intrinsèque de `wave(sin|tri|saw, …)` se ré-encode en
 * gen-0-arg au producteur — le patron EXACT de l'ease nue de tween ; un token dans les
 * args d'un gen est REFUSÉ à la frontière [V0] et rendrait na au pack de toute façon
 * [totalité T6R.a] ; genBase(gen-0-arg) = 0, TOTAL — T5 lit le nom)
 * ∪ les gens de PEINTURE `mix`/`fade` (T7.e #8 : `mix(A, B, courbe)` / `fade(c, courbe)`
 * ANIMÉS — kernels d'analyse quand t est const/donnée [dag, fold/colonne], gens de plan
 * quand t est cosmétique ; leurs slots couleur portent la classe 'paint', EXCEPTION au
 * contexte scalaire V0 — voir SCENE_GEN_SCHEMA). */
export const SCENE_GEN_NAMES: ReadonlySet<string> = new Set([...CANVAS_BUILTIN_NAMES, ...EASE_NAMES, ...WAVE_KINDS, 'hover', 'isLast', 'tween', 'mix', 'fade']);
/** noms `{p:'fmt'}` légaux : LE catalogue épinglé (evalFmt, draw-list §5). Refermé T6 —
 * « noms ouverts » (as-built fmt.p2) était le choix T3.a documenté ; ruling owner 2026-07-16 :
 * un nom hors catalogue = diag au producteur, forge au validateur (fmt.num(x, 2) couvre p2).
 *
 * **PORTÉE DE LA FERMETURE (contreseing owner 2026-07-25)** : le catalogue est fermé aux noms
 * ARBITRAIRES/ouverts — il reste **extensible par AMENDEMENT GOUVERNÉ**. Ce que le ruling
 * achète est le MIROIR EXACT producteur ⇄ validateur, pas l'immobilité : un nom neuf n'entre
 * qu'accompagné de (1) son schéma d'args en forme ÉMISE (SCENE_FMT_SCHEMA), (2) son
 * implémentation dans `evalFmt`, (3) le pin anti-dérive qui rive les deux tables (« M7 fmt »,
 * draw-list.test), (4) ses mutants. `meas` (U-D1.d, units §6) est entré par cette porte. */
export const SCENE_FMT_NAMES: ReadonlySet<string> = new Set(['num', 'price', 'pct', 'time', 'cat', 'meas']);

/** T7.a a2 (typage plein des args) — SCHÉMAS des descripteurs gen/fmt en FORME ÉMISE
 * (jamais la syntaxe de surface : le waveKind voyage en gen-0-arg, le pick se déroule,
 * l'ease nue de tween se ré-encode). Arité + classe PAR SLOT — source unique
 * validateur ⇄ producteur ⇄ tests ; la COMPLÉTUDE (SCENE_GEN_NAMES ≡ clés du schéma,
 * idem fmt) est pinnée in-suite (patron TAG_KERNELS : un nom FUTUR sans schéma ne
 * ré-ouvre jamais le trou). Slots :
 *   'scalar'   — contexte scalaire V0 (pvScalarViolation) SANS pair (les pairs sont des
 *                slots EXPLICITES) ; per/mod/gen descendent, color-valeur admise ;
 *   'durlike'  — {p:'dur'|'span'} OU scalaire abaissé (durée knob-pilotée = feed) —
 *                jamais une pair ;
 *   'pair'     — {p:'pair'} (bornes a -> b de sweep/tween) ;
 *   'const'    — {p:'const'} non-null (params d'ease appliquée — l'hôte valide
 *                monotonie/settle, display §3 ; magnitude déjà bornée T7.a a1) ;
 *   'easegen'  — {p:'gen', g ∈ EASE_NAMES} (l'arité/const du CORPS = le schéma de
 *                l'ease elle-même, vérifié par la récursion du validateur) ;
 *   'wavegen'  — {p:'gen', g ∈ WAVE_KINDS} (sin/tri/saw ré-encodés gen-0, T5.a) ;
 *   'str'      — {p:'str'} exigé (motif de fmt.time) ;
 *   'strOrScalar' — str-racine OU scalaire (cat variadique — la règle V0 fmt couvre) ;
 *   'paint'    — COULEUR (pvPaintViolation : token/color admis, pair/per descendent,
 *                le reste au contexte scalaire — colonne couleur u32/const comprises) :
 *                les slots A/B des gens de PEINTURE mix/fade (T7.e) — l'EXCEPTION au
 *                contexte scalaire V0, portée par le schéma (validateur ⇄ producteur
 *                paintGenGuard, draw.ts).
 * `lens` : arités admises EXACTES. Eases : {0} nues linear/inOutCubic ; appliquées
 * outBack {0,1} / cubicBezier {0,4} / springCurve {0,2} — le 0 y est REQUIS : le
 * ré-encodage de l'ease NUE de tween (draw.ts easePV → gen-0-arg, pin T7F V0 SCELLÉ)
 * émet la forme 0-arg pour TOUTE ease, y compris à paramètres (source infer-DIRTY —
 * easeArg exige l'application — mais le validateur miroite l'ÉMISSION du lowering,
 * jamais la légalité infer : genBase(gen-0) = 0 TOTAL, l'extraction lit le nom).
 * Sinon min..max (max = slots.length sans `rest`). */
export type GenSlot = 'scalar' | 'durlike' | 'pair' | 'const' | 'easegen' | 'wavegen' | 'str' | 'strOrScalar' | 'paint';
export interface GenSchema { lens?: readonly number[]; min?: number; max?: number; slots: readonly GenSlot[]; rest?: GenSlot }
export const SCENE_GEN_SCHEMA: Readonly<Record<string, GenSchema>> = Object.assign(Object.create(null), {
  sweep: { min: 2, max: 2, slots: ['pair', 'durlike'] },
  wave: { min: 3, max: 3, slots: ['wavegen', 'scalar', 'durlike'] },
  spring: { min: 1, max: 2, slots: ['scalar', 'scalar'] },
  noise: { min: 0, max: 2, slots: ['scalar', 'scalar'] },
  ramp: { min: 0, max: 1, slots: ['durlike'] },
  throb: { min: 0, max: 1, slots: ['scalar'] },
  rand: { min: 0, max: 1, slots: ['scalar'] },
  pick: { min: 0, max: SCENE_GEN_ARGS_MAX, slots: [], rest: 'scalar' },
  lerp: { min: 3, max: 3, slots: ['scalar', 'scalar', 'scalar'] },
  since: { min: 1, max: 1, slots: ['scalar'] },
  hold: { min: 2, max: 2, slots: ['scalar', 'durlike'] },
  now: { min: 0, max: 0, slots: [] },
  tween: { min: 1, max: 3, slots: ['pair', 'durlike', 'easegen'] },
  hover: { min: 0, max: 0, slots: [] },
  isLast: { min: 0, max: 0, slots: [] },
  // gens de PEINTURE (T7.e #8) : mix(A, B, t) / fade(c, t) ANIMÉS — A/B/c couleur
  // (slot 'paint'), t = la courbe (slot 'scalar', gen temporel throb/wave/ramp/…)
  mix: { min: 3, max: 3, slots: ['paint', 'paint', 'scalar'] },
  fade: { min: 2, max: 2, slots: ['paint', 'scalar'] },
  linear: { lens: [0], slots: [] },
  inOutCubic: { lens: [0], slots: [] },
  outBack: { lens: [0, 1], slots: ['const'] },
  cubicBezier: { lens: [0, 4], slots: ['const', 'const', 'const', 'const'] },
  springCurve: { lens: [0, 2], slots: ['const', 'const'] },
  sin: { lens: [0], slots: [] },
  tri: { lens: [0], slots: [] },
  saw: { lens: [0], slots: [] },
} satisfies Record<string, GenSchema>);
/** schémas fmt (arités d'evalFmt épinglées — num 1..2, price/pct 1, time 1..2 à motif
 * STRING strict [le scalaire-ignoré d'evalFmt reste total en face], cat variadique).
 * NB evalFmt.time gate déjà l'époque à ±8,64e15 (Date) — la MÊME borne que
 * SCENE_CONST_ABS_MAX (a1), cohérence non fortuite. */
export const SCENE_FMT_SCHEMA: Readonly<Record<string, GenSchema>> = Object.assign(Object.create(null), {
  num: { min: 1, max: 2, slots: ['scalar', 'scalar'] },
  price: { min: 1, max: 1, slots: ['scalar'] },
  pct: { min: 1, max: 1, slots: ['scalar'] },
  time: { min: 1, max: 2, slots: ['scalar', 'str'] },
  cat: { min: 0, max: SCENE_GEN_ARGS_MAX, slots: [], rest: 'strOrScalar' },
  // U-D1.d : `fmt.meas(x)` — l'auteur écrit UN argument ; le producteur MATÉRIALISE le
  // symbole d'unité (un fait de TYPE, jamais une valeur) en 2ᵉ arg string ÉPINGLÉ, exactement
  // la forme de `time` dont le motif est aussi une constante de compilation. Le schéma décrit
  // donc la forme ENCODÉE (1..2) — le validateur de plan en reste le miroir exact.
  meas: { min: 1, max: 2, slots: ['scalar', 'str'] },
} satisfies Record<string, GenSchema>);

/** violation d'un SCHÉMA d'args (arité puis classe par slot) — null si conforme. LE
 * vérificateur UNIQUE : le validateur de plan (forge) ET le garde producteur genGuard
 * (source infer-dirty — lowerToDag rend le dag malgré l'erreur) consomment CETTE
 * fonction : l'émission est schéma-vraie ou refusée PROPRE, le validateur en est le
 * miroir exact, l'auto-check reste impossible (leçon finding B). Total sur forme
 * inconnue (frontière non fiable). */
export function genSchemaViolation(sch: GenSchema, args: readonly unknown[]): string | null {
  if (sch.lens ? !sch.lens.includes(args.length) : args.length < (sch.min ?? 0) || args.length > (sch.max ?? sch.slots.length)) {
    return `arité ${args.length} hors schéma (${sch.lens ? sch.lens.join('/') : `${sch.min ?? 0}..${sch.max ?? sch.slots.length}`})`;
  }
  for (let i = 0; i < args.length; i++) {
    const slot = sch.slots[i] ?? sch.rest;
    const a = args[i] as Record<string, unknown> | null;
    const tag = a === null || typeof a !== 'object' || Array.isArray(a) ? undefined : (a as { p?: unknown }).p;
    const bad = slot === 'pair' ? tag !== 'pair'
      : slot === 'const' ? tag !== 'const' || (a as { v?: unknown }).v === null
      : slot === 'easegen' ? tag !== 'gen' || !EASE_NAMES.has(String((a as { g?: unknown }).g))
      : slot === 'wavegen' ? tag !== 'gen' || !WAVE_KINDS.has(String((a as { g?: unknown }).g))
      : slot === 'str' ? tag !== 'str'
      : slot === 'paint' ? pvPaintViolation(a) !== null // T7.e — slot couleur des gens de peinture (fn hoistée)
      : slot === 'scalar' || slot === 'durlike' ? tag === 'pair'
      : false; // 'strOrScalar' (cat) : la règle V0 fmt couvre déjà str-racine/scalaire
    if (bad) return `arg ${i} hors slot ${String(slot)}`;
  }
  return null;
}

/** T6 (purge A round 1) — positions de props évaluées STATIQUEMENT par le packer (i=−1,
 * scene-pack.ts) : une feuille per-barre (feed/bar/gen-isLast) y rend na au paint
 * (totalité T6R.a — le crash « col en contexte statique » est mort, mais la valeur serait
 * MORTE-INVISIBLE : la table garde l'unsup PROPRE au producteur). Table RIVÉE aux sites
 * du packer, ROUVERTE POSITION PAR POSITION par T6R.b quand le packer résout
 * per-instance :
 *   · b1 (fait) : `opacity` de TOUTE prim = per-instance (opacAt — la barre de
 *     l'instance ; l'ANCRE pour path ; la barre LIVE pour les prims MONO-instance
 *     backdrop/sparkline, ruling B' 2026-07-17 — stable au scroll, jamais la fenêtre).
 *   · b2 (fait) : COULEURS — text color/fill (per-instance, per-prop), path
 *     fill/stroke/color (PAR ANCRE, trous na ⇒ instance skippée ib-alignée),
 *     backdrop fill/color et sparkline stroke/color (contexte LIVE B' — l'aurore §15
 *     revit).
 *   · b3 (fait) : TAILLES — text size (per-instance ; pression atlas → éviction
 *     T6R.c), path width (PAR ANCRE, largeur déclarée), sparkline w/h/width
 *     (contexte LIVE B').
 *   · b4 (fait) : FX DE CONTENEUR — opacity/rotate/scale de group/repeat
 *     per-instance (fxDyn : part statique hissée + résolveurs per-barre ; descendant
 *     STATIQUE ⇒ barre LIVE, extension B' — le « master dimmer » agit sur les
 *     enfants const ; géométrie de path sous scale per-barre = node-level à
 *     lastBar, per-ancre → registre T7).
 * RESTENT statiques (v1 GRAVÉ) : `at` de conteneur (pivot) et de sparkline,
 * `rotate` de path, `stagger` (méta const de cadence). Consommée par le producteur
 * (unsup propre, doctrine limite-moteur-v1) ET le validateur (un plan forgé porte
 * ce qu'il veut). */
// `stagger` (T5.a) : la cadence per-instance est un MÉTA de conteneur lu par l'extraction
// d'animation au compile (scene-anim, const-only) — jamais une valeur per-barre.
const CONTAINER_STATIC_PROPS: readonly string[] = ['at', 'stagger'];
export const SCENE_STATIC_PROPS: Readonly<Record<string, readonly string[]>> = Object.assign(Object.create(null), {
  group: CONTAINER_STATIC_PROPS,
  repeat: CONTAINER_STATIC_PROPS,
  backdrop: [],
  path: ['rotate'],
  sparkline: ['at'],
  text: [],
});
/** plus AUCUNE position statique universelle : `opacity` (l'ex-universel) est rouverte
 * per-instance depuis T6R.b b1 — la liste vide reste le fallback des tags hors table. */
const UNIVERSAL_STATIC_PROPS: readonly string[] = [];
export const sceneStaticProps = (tag: string): readonly string[] =>
  SCENE_STATIC_PROPS[tag] ?? UNIVERSAL_STATIC_PROPS;

/** feuille PER-BARRE d'un PV de plan retenu — miroir EXACT de drawPVPerBar (draw-list.ts,
 * réf SYMBOLIQUE — la vérité côté DrawPV) : {p:'feed'} (colonne du run), {p:'bar'} (index
 * de barre) et {p:'gen', g:'isLast'} (bar.isLast — draw.ts n'émet ce gen que là, résolu
 * {r:'isLast'} qui rend na à i<0 comme col/bar depuis T6R.a ; 3e feuille trouvée au
 * 2-streak round 2, finding A-r2).
 * `lastBar`/`screen`/`self` se lisent SANS i (statiques-sûrs), un `per` est par-RANGÉE
 * (ses vals peuvent, elles, porter du per-barre — le walk descend). NB le bras `fmt`
 * (case partagé avec gen) = CEINTURE non-mordable BI-couche (sceau V1 r5/r6 ; comptes
 * re-basés T6R.b — la table rétrécit position par position) : un fmt(feed) forgé aux
 * positions statiques RESTANTES est rejeté par la règle classe-valeur (positions
 * scalaires/paint) ou toléré-total par le skip racine-non-coord de coordPx (positions
 * `at`) — zéro admission crashable, prouvé suite-entière. Même prédicat
 * producteur ⇄ validateur (anti-drift, patron planStrViolation). À n'appeler que sur un
 * PV shape-validé (pv() du validateur / sortie du lowerer) — le walk suit la grammaire,
 * profondeur déjà bornée en amont (SCENE_VALUE_DEPTH_MAX). */
export function pvHasPerBarLeaf(v: unknown): boolean {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const p = v as Record<string, unknown>;
  switch (p.p) {
    case 'feed': case 'bar': return true;
    case 'anchor': return pvHasPerBarLeaf(p.base);
    case 'neg': return pvHasPerBarLeaf(p.a);
    case 'mod': case 'pair': return pvHasPerBarLeaf(p.a) || pvHasPerBarLeaf(p.b);
    case 'coord': return (p.x !== null && pvHasPerBarLeaf(p.x)) || pvHasPerBarLeaf(p.y);
    case 'gen': case 'fmt':
      if (p.g === 'isLast') return true; // bar.isLast = feuille per-barre (voir docstring)
      return Array.isArray(p.args) && (p.args as unknown[]).some((a) => pvHasPerBarLeaf(a));
    case 'per': return Array.isArray(p.vals) && (p.vals as unknown[]).some((a) => pvHasPerBarLeaf(a));
    default: return false; // const/str/color/token/dur/span/screen/self/lastBar/path
  }
}

/** T7.a — LE walker de magnitude UNIFIÉ (purge r1' : remplace les DEUX walkers
 * pire-cas). Un sous-arbre PUR-CONST a une éval EXACTE (ce sont des consts) : on
 * l'évalue signée, ÷ et % COMPRIS — le « résidu ÷ » du premier jet était RÉFUTÉ
 * (A-r1' : mod{÷, 1, 1e-300} = 1e300 FINI compté 1, validé, NaN à xfPoint sous
 * pivot) ; l'éval exacte le compte 1e300 → rejet, et ÷0 pur → ±Inf → rejet. Retourne
 * le max de |éval| sur TOUT sous-arbre pur rencontré (un pur niché sous racine mixte
 * compte) ; les formes impures/inconnues propagent NaN sans marquer. Sert la clôture
 * UNIFORME (racine de chaque pv, ≤ SCENE_CONST_ABS_MAX) ET le fold de chaîne de scale
 * (validateur ⇄ finish, max(1,·) côté appelant). Résidu restant, consigné : les arbres
 * MIXTES à feuilles runtime (feed/screen/self) = classe GIGO/F3 (T7.c). Module-scope
 * dé-closuré (INFO perf A-r1' : le double-walk à closures coûtait +25-46 % au banc
 * frontière). Total sur forme inconnue (frontière non fiable). */
export function pvConstWorstAbs(v: unknown): number {
  const acc = { w: 0 };
  pvConstEval(v, acc, 0);
  return acc.w;
}
function pvcNum(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : NaN;
}
/** cap de PROFONDEUR propre (purge r1''-F2, INFO A'' défensif) : le walker court à la
 * racine AVANT la borne de profondeur de pv() — un arbre forgé ~5000 de profond faisait
 * exploser la pile (RangeError non catché en appel standalone ; masqué en prod par la
 * canonicité jcs try/catchée du loader, fail-closed). Au-delà du cap : marque Infinity
 * (⇒ rejet magnitude, fail-closed total) — les arbres LÉGAUX ≤ 32 ne le voient jamais. */
const PVC_DEPTH_CAP = SCENE_VALUE_DEPTH_MAX + 8;
function pvConstEval(x: unknown, acc: { w: number }, d: number): number {
  if (d > PVC_DEPTH_CAP) { acc.w = Infinity; return NaN; }
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return NaN;
  const p = x as Record<string, unknown>;
  switch (p.p) {
    case 'const': return p.v === null ? NaN : pvcMark(pvcNum(p.v), acc);
    case 'dur': return pvcMark(pvcNum(p.ms), acc);
    case 'span': return pvcMark(pvcNum(p.bars), acc);
    case 'neg': return pvcMark(-pvConstEval(p.a, acc, d + 1), acc);
    case 'mod': {
      const a = pvConstEval(p.a, acc, d + 1);
      const b = pvConstEval(p.b, acc, d + 1);
      const e = p.op === '*' ? a * b
        : p.op === '+' ? a + b : p.op === '-' ? a - b
        : p.op === '/' ? a / b
        : a % b;
      return pvcMark(e, acc); // NaN si un côté impur (propagation) ; ±Inf pur → marqué Infinity → rejet
    }
    default: {
      // conteneurs/formes (pair/coord/anchor/per/gen/fmt/…) : jamais une VALEUR pure —
      // le walk DESCEND (leurs sous-arbres purs comptent) ; dxPx d'ancre = magnitude
      // propre ; les coords de PATH (nombres bruts cmds[].xs) sont bornées à LEUR case
      // (validateur) et au parse (producteur) — pas ici (purge r1''-F1)
      for (const k of ['a', 'b', 'x', 'y', 'base'] as const) if (p[k] !== undefined && p[k] !== null) pvConstEval(p[k], acc, d + 1);
      if (Array.isArray(p.args)) for (const c of p.args as unknown[]) pvConstEval(c, acc, d + 1);
      if (Array.isArray(p.vals)) for (const c of p.vals as unknown[]) pvConstEval(c, acc, d + 1);
      if (p.p === 'anchor') pvcMark(pvcNum(p.dxPx), acc);
      return NaN;
    }
  }
}
function pvcMark(e: number, acc: { w: number }): number {
  if (!Number.isNaN(e)) {
    const a = Math.abs(e);
    if (a > acc.w) acc.w = a;
  }
  return e;
}

/** V0 (T7-frontière, lot classe-valeur) — violation du CONTEXTE SCALAIRE d'un PV de plan :
 * le packer évalue les args de gen UNIFORMÉMENT en scalaire (genBase —
 * `args.map(scalarAt)`, scene-pack) et scalarAt délègue ses résidus au bras partagé
 * (evalScalarRaw, draw-list — réfs SYMBOLIQUES) qui rend na TOTAL depuis T6R.a (le
 * throw « résidu non scalaire » historique est MORT) sur : str/token/fmt/coord/path/
 * anchor — la classe reste refusée ICI, à la frontière.
 * Constructeurs scalaires-SÛRS (scalarAt les résout tous) :
 * const/feed/bar/lastBar/screen/self/dur/span/color ; mod/neg/per/pair/gen DESCENDENT
 * (les args d'un gen imbriqué sont eux-mêmes un contexte scalaire). Retourne le tag
 * fautif (pour le message) ou null. Même prédicat producteur ⇄ validateur (patron
 * planStrViolation/pvHasPerBarLeaf) ; à n'appeler que sur un PV shape-validé
 * (profondeur déjà bornée). V1 (classe-valeur complète) réutilise CE walker pour les
 * racines des positions scalaires. NB `coord` dans l'ensemble interdit = CEINTURE
 * équivalente au validateur (l'amont coordOk:false rejette déjà toute coord imbriquée
 * — raison différente) : gardée pour l'indépendance du prédicat (producteur/V1),
 * documentée non-mordable côté validateur (classe DG-guard4, A-r1 V0 INFO). */
export function pvScalarViolation(v: unknown): string | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const p = v as Record<string, unknown>;
  switch (p.p) {
    case 'str': case 'token': case 'fmt': case 'coord': case 'path': case 'anchor':
      return p.p as string;
    case 'neg': return pvScalarViolation(p.a);
    case 'mod': case 'pair': return pvScalarViolation(p.a) ?? pvScalarViolation(p.b);
    case 'gen': {
      if (!Array.isArray(p.args)) return null;
      for (const a of p.args as unknown[]) { const w = pvScalarViolation(a); if (w !== null) return w; }
      return null;
    }
    case 'per': {
      if (!Array.isArray(p.vals)) return null;
      for (const a of p.vals as unknown[]) { const w = pvScalarViolation(a); if (w !== null) return w; }
      return null;
    }
    default: return null; // const/feed/bar/lastBar/screen/self/dur/span/color
  }
}

/** V1 (T7-frontière, classe-valeur des RACINES) — violation de classe PAINT d'un PV :
 * paintAt (scene-pack, réf symbolique) admet color/token à toute profondeur atteignable par SA
 * récursion (per → paint, pair → paint) ; tout le reste part à scalarAt. Forge-seule
 * (l'infer rejette tout chemin légal vers une racine mal classée — prouvé V0-r2).
 * T7.e — un gen de PEINTURE (schéma à slots 'paint' : mix/fade animés) est une VALEUR
 * paint : ses slots couleur récursent paint, son slot courbe reste le contexte scalaire
 * V0 — même prédicat racine de prop ⇄ slot de schéma ⇄ garde producteur (paintGenGuard,
 * draw.ts). Les gens SANS slot paint (throb/…) gardent le bras scalaire historique. */
export function pvPaintViolation(v: unknown): string | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const p = v as Record<string, unknown>;
  switch (p.p) {
    case 'color': case 'token': return null;
    case 'pair': return pvPaintViolation(p.a) ?? pvPaintViolation(p.b);
    case 'per': {
      if (!Array.isArray(p.vals)) return null;
      for (const a of p.vals as unknown[]) { const w = pvPaintViolation(a); if (w !== null) return w; }
      return null;
    }
    case 'gen': {
      const sch = typeof p.g === 'string' ? SCENE_GEN_SCHEMA[p.g] : undefined;
      if (sch === undefined || !sch.slots.includes('paint')) return pvScalarViolation(v); // gens scalaires : bras historique
      if (!Array.isArray(p.args)) return null; // forme inconnue : total (l'arité vit au schéma)
      const args = p.args as unknown[];
      for (let i = 0; i < args.length; i++) {
        const w = (sch.slots[i] ?? sch.rest) === 'paint' ? pvPaintViolation(args[i]) : pvScalarViolation(args[i]);
        if (w !== null) return w;
      }
      return null;
    }
    default: return pvScalarViolation(v); // colonne couleur (feed u32), const NA, …
  }
}

/** V1 — violation de classe CONTENT : textAt (scene-pack, réf symbolique) admet str/fmt à la RACINE
 * (les args de fmt sont déjà réglés par la règle V0-r1) et récurse content sous per ;
 * tout le reste part à scalarAt (pair compris — pas de case pair à textAt). */
export function pvContentViolation(v: unknown): string | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const p = v as Record<string, unknown>;
  switch (p.p) {
    case 'str': case 'fmt': return null;
    case 'per': {
      if (!Array.isArray(p.vals)) return null;
      for (const a of p.vals as unknown[]) { const w = pvContentViolation(a); if (w !== null) return w; }
      return null;
    }
    default: return pvScalarViolation(v);
  }
}

/** V1 — violation de classe COORD : coordPx (scene-pack, réf symbolique) SKIP toute racine non-coord
 * (total — garbage toléré v1, pas un crash) ; les COMPOSANTES x/y passent componentPx
 * (per → composante, anchor → base composante, screen direct, le reste scalaire) ; la
 * PAIRE (segment line/rect) récurse coord des deux côtés. */
export function pvCoordViolation(v: unknown): string | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const p = v as Record<string, unknown>;
  if (p.p === 'pair') return pvCoordViolation(p.a) ?? pvCoordViolation(p.b);
  if (p.p !== 'coord') return null;
  const comp = (c: unknown): string | null => {
    if (c === null || typeof c !== 'object' || Array.isArray(c)) return null;
    const q = c as Record<string, unknown>;
    if (q.p === 'anchor') return comp(q.base);
    if (q.p === 'per') {
      if (!Array.isArray(q.vals)) return null;
      for (const a of q.vals as unknown[]) { const w = comp(a); if (w !== null) return w; }
      return null;
    }
    return pvScalarViolation(c);
  };
  return comp(p.x) ?? comp(p.y);
}

/** T6 — les CLASSES DE CARACTÈRES hostiles, SANS la longueur. UNE passe O(n), zéro
 * transformation : la frontière VALIDE, elle ne réécrit jamais (un strip produirait un plan
 * ≠ son propre encodage JCS embarqué).
 *
 * ⚠ SÉPARÉ de la longueur parce que les deux politiques n'ont pas la même PORTÉE : les
 * classes sont UNIVERSELLES (le crible d'infer `astScan` les exige de TOUT texte authoré,
 * quelle que soit la production), la longueur est propre à chaque production (string de plan :
 * MAX_PLAN_STR_LEN, cf. planStrViolation ; donnée de path `d:` : légitimement bien plus).
 * Les confondre rejetait un path parfaitement légal.
 *
 * Rejetés :
 *   • contrôles C0/C1 — pour un plan, LES BLANCS COMPRIS (\n compris : v1 single-line,
 *     multi-ligne = T7 [TextMetric] ; \x00 est illégal en XML/SVG, le chemin texte 2D). La
 *     variante `wspOK` de charViolation, elle, les admet — c'est tout l'écart plan ⇄ authoré ;
 *   • contrôles BIDI explicites (trojan-source CVE-2021-42574, liste rustc : overrides
 *     U+202A-202E, isolates U+2066-2069, marks U+200E/200F, ALM U+061C) — le RTL NATUREL
 *     passe (l'algo bidi Unicode gère le texte naturel ; seuls les ordres FORCÉS — l'attaque
 *     de spoofing visuel d'un prix — les requièrent) ; ZWJ/ZWNJ/sélecteurs restent admis
 *     (emoji composés, arabe) ;
 *   • surrogates ISOLÉS (UTF-16 mal formé : TextEncoder → U+FFFD ⇒ encode∘decode ≠ id,
 *     la canonicité JCS golden ≡ octet embarqué casserait — le pendant string du
 *     « non-finis interdits » des nombres).
 * Retourne null si la string est saine, sinon la RAISON (pour bad()/diag — même prédicat
 * producteur ⇄ validateur, anti-drift). Pas de NFC : normaliser à la frontière serait une
 * transformation (si l'i18n l'exige un jour, c'est une règle PRODUCTEUR à la compile). */
function charViolation(s: string, wspOK: boolean): string | null {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (wspOK && (c === 0x09 || c === 0x0a || c === 0x0d)) continue; // les blancs — voir authoredCharViolation
    if (c <= 0x1f || (c >= 0x7f && c <= 0x9f)) return `caractère de contrôle U+${c.toString(16).toUpperCase().padStart(4, '0')}`;
    if (c === 0x061c || c === 0x200e || c === 0x200f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) {
      return `contrôle bidi U+${c.toString(16).toUpperCase().padStart(4, '0')} (trojan-source)`;
    }
    if (c >= 0xd800 && c <= 0xdbff) {
      const lo = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (lo < 0xdc00 || lo > 0xdfff) return 'surrogate isolé (UTF-16 mal formé)';
      i++; // paire valide — consomme la basse
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return 'surrogate isolé (UTF-16 mal formé)';
    }
  }
  return null;
}

/** Les classes hostiles pour du TEXTE AUTHORÉ (le crible d'infer) : les mêmes SAUF LES BLANCS.
 *  TAB (U+0009), LF (U+000A) et CR (U+000D) ne sont pas des vecteurs de spoofing — ce sont des
 *  BLANCS, et ce sont exactement les trois que saute `parsePathData` (`skip()`, même fichier),
 *  c'est-à-dire la classe `wsp` de la grammaire SVG des données de path : un
 *  `d: "M0 0<TAB>L10 10"` — ou avec un CR — est du SVG valide, et le refuser au nom de la
 *  canonicité du PLAN, qui ne s'applique pas ici, serait un faux positif sur du légal.
 *  ⚠ LES TROIS SONT ATTEIGNABLES, donc les trois jambes sont PORTEUSES — aucune n'est décorative.
 *  TAB et CR entrent en brut ; le LF entre par CONTINUATION DE LIGNE : le scanner saute le
 *  caractère qui suit un antislash AVANT de tester la fin de ligne, donc `"a\<LF>b"` compile et
 *  porte un vrai U+000A (épinglé par infer.test.mjs). Un LF SANS antislash, lui, termine
 *  l'instruction (ErrParse) — ce qui rend le cas facile à croire inatteignable si on ne mesure
 *  que celui-là. Retirer la jambe LF ferait donc rejeter un programme qui compile aujourd'hui.
 *  ⚠ et n'exempter que TAB serait arbitraire : c'est exactement comme ça qu'on a produit le faux
 *  positif sur CR.
 *  Deux préoccupations, deux prédicats ; les classes de SPOOFING (bidi) et d'ENCODAGE (surrogates
 *  isolés) restent IDENTIQUES de part et d'autre — seule diverge la raison qui n'est pas la nôtre. */
export const authoredCharViolation = (s: string): string | null => charViolation(s, true);

/** Le prédicat des STRINGS DE PLAN = la LONGUEUR propre au plan (borne le JCS ; aucun libellé
 *  légitime n'approche MAX_PLAN_STR_LEN), PUIS les classes du plan — BLANCS COMPRIS, parce que le
 *  plan est mono-ligne et canonique-JCS. C'est une raison de CANONICITÉ, pas de sûreté
 *  d'affichage : c'est exactement là que ce prédicat diverge d'`authoredCharViolation`. */
export function planStrViolation(s: string): string | null {
  if (s.length > MAX_PLAN_STR_LEN) return `longueur ${s.length} > ${MAX_PLAN_STR_LEN}`;
  return charViolation(s, false);
}

// ── schémas de props (le modèle CLOS de §4.1/§5) ────────────────────────────

/** Classe de vérification d'une prop — l'inférence implémente chaque classe :
 *  'coord'    at: — le vérificateur de coordonnée (§4.5 : kind→axe, espaces, ancre ±Npx const)
 *  'scalar'   taille/style : scalaire SANS dimension (lit/num/ratio/osc, ou tween-signal)
 *  'paint'    couleur : kind color (tokens up/down/neutral, rgb/hex/mix…) — jamais une string
 *  'blend'    enum BLEND_MODES (ident structurel)
 *  'lifespan' durée de vie : duration (2s) ou barspan (200 bars)
 *  'depthz'   z: tout SCALAIRE (auto-normalisé §3.2.4d ; depth shunte) — dims admises
 *  'content'  contenu textuel : string
 *  'keyid'    identité de diff (§4.6 display) : scalaire ou string
 *  'geomN'    poly n: — compte de sommets CONST (entier 3..POLY_N_MAX ; T2/A0, owner GO)
 *  'pathData' path d: — LITTÉRAL string du sous-ensemble clos M/L/Q/C/Z (parsePathData ;
 *             jamais une string calculée — la surface d'injection est fermée PAR CONSTRUCTION,
 *             le plan retenu ne porte que la forme PARSÉE ; sanitizer T6 = défense finale) */
export type PropClass = 'coord' | 'scalar' | 'paint' | 'blend' | 'lifespan' | 'depthz' | 'content' | 'keyid' | 'geomN' | 'pathData';
export interface PropSpec {
  t: PropClass;
  /** la prop accepte une PAIRE `a -> b` (animable : `r: 6 -> 24`). */
  pairable?: boolean;
  /** la prop peut se poser en DRAPEAU nu (sans valeur) : `stagger`. */
  flag?: boolean;
}

const SCAL = (pairable = true): PropSpec => ({ t: 'scalar', pairable });
const PAINT: PropSpec = { t: 'paint', pairable: true };

/** le modèle de props PARTAGÉ des primitives (§5 : « toutes le même modèle de props ») +
 * les additifs gelés du pilier display (`paintOrder` §4.5, `key` §4.6). */
export const PRIM_PROPS: Readonly<Record<string, PropSpec>> = Object.assign(Object.create(null), {
  at: { t: 'coord' } as PropSpec,
  size: SCAL(), r: SCAL(), w: SCAL(), h: SCAL(),
  rotate: SCAL(), width: SCAL(), opacity: SCAL(), glow: SCAL(),
  trail: SCAL(false),
  fill: PAINT, stroke: PAINT, color: PAINT,
  blend: { t: 'blend' } as PropSpec,
  z: { t: 'depthz' } as PropSpec,
  life: { t: 'lifespan' } as PropSpec,
  paintOrder: SCAL(false),
  key: { t: 'keyid' } as PropSpec,
});

/** props des CONTENEURS de composition (`group{}` : transform/blend/clip, §5 axe 4). */
export const GROUP_PROPS: Readonly<Record<string, PropSpec>> = Object.assign(Object.create(null), {
  at: { t: 'coord' } as PropSpec,
  rotate: SCAL(), scale: SCAL(), opacity: SCAL(),
  blend: { t: 'blend' } as PropSpec,
  stagger: { t: 'scalar', flag: true } as PropSpec,
  clip: { t: 'scalar', flag: true } as PropSpec,
});

/** props des CONTENEURS d'instancing (`repeat n as k {}`) — V2 (lot T7-frontière,
 * ruling owner) : le TRIO fx {opacity, rotate, scale} ⊂ GROUP_PROPS — le packer les
 * honore déjà pour TOUT parent (groupFx, scene-pack — accumule o/rot/sc sans
 * distinction de tag ; réf SYMBOLIQUE, les numéros de ligne pourrissent [leçon
 * A-LOW-3, re-vécue B-r1 V2]) ; `at` (pivot) reste GROUP-seul (la chaîne de pivots ne pousse
 * que les groups — un repeat.at serait lu-mais-ignoré), blend/clip = group-seuls
 * (T5) ; `stagger` HONORÉ À L'UNION T5-CORE (2026-07-17) : le contrat d'animation
 * cadence les INSTANCES d'un repeat staggé — stag = spread/(count−1), settle à la
 * DERNIÈRE instance (AN-6/AN-10 scene-anim-runtime ; rangées partagent l'époque v1). Remplace le SILENT-DROP as-built (consigné T6 purge A, sonde P5) :
 * trio honoré, autres clés GROUP = unsup net au producteur, clé hors modèle au
 * validateur. */
export const REPEAT_PROPS: Readonly<Record<string, PropSpec>> = Object.assign(Object.create(null), {
  rotate: SCAL(), scale: SCAL(), opacity: SCAL(),
  stagger: { t: 'scalar', flag: true } as PropSpec, // union T5-CORE : cadence des instances (AN-6)
});

/** props des EFFETS (`flash`/`bounce`/`pulse`/`shake` : style du coup). */
export const EFFECT_PROPS: Readonly<Record<string, PropSpec>> = Object.assign(Object.create(null), {
  color: PAINT,
  over: { t: 'lifespan' } as PropSpec,
  amp: SCAL(),
});

/** le set FERMÉ des primitives de scène libre (lang §5 / display §4.1, gelé — `column` est un
 * glyphe de Représentation, hors vocabulaire de scène). Source unique typage ⇄ lowering ⇄
 * validation de plan (draw.ts). */
export const SCENE_PRIMS: readonly string[] = [
  'dot', 'circle', 'ring', 'rect', 'square', 'triangle', 'poly', 'line', 'path',
  'text', 'image', 'svg', 'sparkline', 'backdrop',
];

/** primitives à CONTENU (grammaire contentPrim) — le contenu se donne en POSITION
 * (`text "hi"`) ou par la prop `content:` (display §4.3), jamais les deux. */
export const CONTENT_PRIMS: ReadonlySet<string> = new Set(['text', 'image', 'svg', 'sparkline']);

/** primitives à GÉOMÉTRIE 2-POINTS : leur `at` accepte la PAIRE `(x1,y1) -> (x2,y2)` —
 * segment (line : trendline/S-R) ou boîte coin-à-coin (rect : « boîte de position » §15).
 * La forme 1-point reste légale (line mono-ancre = ligne de niveau/verticale). `poly`/`path`
 * multi-points = décision T2/A0 (aucune forme design-gelée — consigné au sceau T1). */
export const SEGMENT_PRIMS: ReadonlySet<string> = new Set(['line', 'rect']);

/** primitives à GÉOMÉTRIE PROPRE (T2/A0, owner GO « implémenter les 2, prêts pour T6 ») :
 * `poly n:` (polygone régulier à n sommets const) et `path d:` (tracé M/L/Q/C/Z clos). */
export const GEOM_PRIMS: ReadonlySet<string> = new Set(['poly', 'path']);

/** table de props d'une primitive donnée (contentPrims : + `content` ; segmentPrims :
 * `at` pairable ; geomPrims : + `n:`/`d:`). */
export function propsForPrim(prim: string): Readonly<Record<string, PropSpec>> {
  if (!CONTENT_PRIMS.has(prim) && !SEGMENT_PRIMS.has(prim) && !GEOM_PRIMS.has(prim)) return PRIM_PROPS;
  const t: Record<string, PropSpec> = Object.assign(Object.create(null), PRIM_PROPS);
  if (CONTENT_PRIMS.has(prim)) t.content = { t: prim === 'sparkline' ? 'depthz' : 'content' }; // sparkline : une SÉRIE scalaire ; text/image/svg : string
  if (SEGMENT_PRIMS.has(prim)) t.at = { t: 'coord', pairable: true };
  if (prim === 'poly') t.n = { t: 'geomN' } as PropSpec;
  if (prim === 'path') t.d = { t: 'pathData' } as PropSpec;
  // rebase T4×T6 : le packer T3 consomme `radius` sur rect (le param du round-box,
  // scene-pack sizeAt('radius') — clampé au fs/pick à min(hw,hh), pins SE-P22 stadiums) ;
  // le corpus du snapshot T6 n'avait aucun rect-radius ⇒ l'allowlist l'avait perdu.
  if (prim === 'rect') t.radius = SCAL();
  return t;
}

// ── path d: — le sous-ensemble CLOS de tracé (T2/A0 ; consommé T6 par le sanitizer) ──

/** une commande de tracé PARSÉE — la SEULE forme qui voyage (plan retenu, pack, hôte) :
 * la string d'auteur est consommée ICI et ne franchit jamais cette frontière. */
export interface PathCmd { c: 'M' | 'L' | 'Q' | 'C' | 'Z'; xs: number[] }
const PATH_ARITY: Readonly<Record<PathCmd['c'], number>> = { M: 2, L: 2, Q: 4, C: 6, Z: 0 };

/** Parse le LITTÉRAL `d:` vers la forme close (commandes ABSOLUES M/L/Q/C/Z, nombres décimaux
 * finis sans exposant, séparateurs espace/virgule, ≤ PATH_CMDS_MAX commandes, 1ʳᵉ = M).
 * Source unique typage (infer refuse le littéral malformé) ⇄ lowering (draw encode les
 * commandes) ⇄ load (le validateur de plan re-vérifie la même forme). Total : jamais de throw. */
export function parsePathData(raw: string): { cmds: PathCmd[] } | { error: string } {
  if (raw.length > PATH_DATA_MAX_LEN) return { error: `d: ${raw.length} unités > ${PATH_DATA_MAX_LEN} (borne host-fixe)` };
  const cmds: PathCmd[] = [];
  let i = 0;
  const skip = () => { while (i < raw.length && (raw[i] === ' ' || raw[i] === ',' || raw[i] === '\t' || raw[i] === '\n' || raw[i] === '\r')) i++; };
  const num = (): number | null => {
    skip();
    const m = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)/.exec(raw.slice(i));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]); // syntaxe close ⇒ toujours fini
  };
  skip();
  while (i < raw.length) {
    const c = raw[i] as PathCmd['c'];
    const arity = PATH_ARITY[c];
    if (arity === undefined) return { error: `d: commande « ${raw[i]} » hors sous-ensemble (M/L/Q/C/Z absolues seulement)` };
    if (cmds.length === 0 && c !== 'M') return { error: 'd: un tracé commence par M x y' };
    i++;
    const xs: number[] = [];
    for (let k = 0; k < arity; k++) {
      const v = num();
      if (v === null) return { error: `d: ${c} attend ${arity} nombre(s) — forme close [+-]?ddd(.ddd)?, jamais d'exposant` };
      // T7.a purge r1''-F1 (A'' HIGH) : les coords de path sont des nombres BRUTS
      // hors-PV — LA seule route de magnitude non bornée (une coord à ~300 chiffres
      // est parseable ⇒ 1e300 fini ⇒ ×gsPath = Inf ⇒ contour cos·Inf−sin·Inf = NaN
      // au buffer de sommets sur plan VALIDÉ, surface LÉGALE). Borne au CHOKE
      // source-unique (typage ⇄ lowering ⇄ [miroir au case path du validateur]).
      if (Math.abs(v) > SCENE_CONST_ABS_MAX) return { error: `d: coordonnée ${v} hors gamme du plan (±${SCENE_CONST_ABS_MAX} — magnitude T7.a)` };
      xs.push(v);
    }
    cmds.push({ c, xs });
    if (cmds.length > PATH_CMDS_MAX) return { error: `d: plus de ${PATH_CMDS_MAX} commandes (borne host-fixe)` };
    skip();
  }
  if (cmds.length === 0) return { error: 'd: tracé vide' };
  return { cmds };
}

// ── littéraux de durée/span (source unique typage ⇄ lowering — purge A-F2 r3) ──

/** valeur ms d'un LITTÉRAL de durée (`2s`/`300ms`) — null si la forme ne se lit pas.
 * Une seule lecture du raw pour l'inférence (check de valeur d'every/over/life) ET le
 * lowering (encodage {ms} du plan) : zéro dérive possible. Purge A-F1 r4 : la mantisse
 * couvre la MÊME grammaire numérique que le lexer (point-de-tête `.5s`, exposant `1e3ms`,
 * `5e-1s` — tokens.ts accepte tout cela comme raw d'un Dur) — dé-suffixer puis Number(),
 * jamais une regex de chiffres qui re-crée la dérive dans le fallback. */
export function litDurMs(raw: string): number | null {
  // T4 (item 14) : m/h alignés sur la grammaire @clock (l'alternance essaie `ms` AVANT `m`)
  const m = /^(.+?)(ms|s|m|h)$/.exec(raw);
  if (!m) return null;
  // purge B-F1 r5 : la finitude se juge sur le PRODUIT (mantisse finie × 1000 peut
  // déborder — 1E308s → Infinity passait l'inférence et retombait sur l'auto-check)
  const ms = Number(m[1]) * (m[2] === 's' ? 1000 : m[2] === 'm' ? 60_000 : m[2] === 'h' ? 3_600_000 : 1);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}
/** valeur en barres d'un LITTÉRAL de span (`200 bars`) — null si la forme ne se lit pas. */
export function litSpanBars(raw: string): number | null {
  const m = /^(.+?)\s*bars?$/.exec(raw);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

/** valeur d'un LITTÉRAL px (`8px`/`1e3px`/`.5px`) — null si dépassement f64 (le lexer
 * accepte mantisse point-de-tête et exposant : MÊME grammaire numérique que litDurMs,
 * purge A-F1 r6 — la regex chiffres-de-tête JETAIT l'exposant : high + 1e3px encodait
 * dxPx 1). Non-signé par construction (le signe vient de l'opérateur de l'ancre). */
export function litPxValue(raw: string): number | null {
  const v = Number(raw.slice(0, -2));
  return Number.isFinite(v) && v >= 0 ? v : null;
}

// ── ancre composite `dataExpr ± Npx` (§4.5 — constructeur de coordonnée) ────

/** Décompose une composante de coordonnée en (base, décalage px SIGNÉ) — la forme gelée
 * `dataSignal + Npx` / `dataSignal - Npx` (§4.5 : « un constructeur de coordonnée à deux
 * composantes, PAS une addition arithmétique inter-sorte » ; Npx = LITTÉRAL const). Tranché
 * STRUCTURELLEMENT (le typage n'y voit jamais une addition [ErrDim]). Retours :
 * `{ base, dxPx }` (dxPx=0 si pas d'ancre) · `'double'` = deux décalages chaînés (illégal).
 * Source UNIQUE typage (infer T1) ⇄ lowering (draw T2). */
export function splitAnchor(e: Expr): { base: Expr; dxPx: number } | 'double' {
  if (e.kind === 'Binary' && (e.op === '+' || e.op === '-') && e.rhs.kind === 'Px') {
    const inner = e.lhs;
    if (inner.kind === 'Binary' && (inner.op === '+' || inner.op === '-') && inner.rhs.kind === 'Px') return 'double';
    const px = litPxValue(e.rhs.raw) ?? NaN; // NaN = illisible (dépassement) — l'inférence et le lowering gardent
    return { base: inner, dxPx: e.op === '-' ? -px : px };
  }
  return { base: e, dxPx: 0 };
}

// ── provenance d'ÉCRAN d'une composante de coordonnée (purge A-F1 round 1) ──

/** VRAI ssi l'expression CONTIENT une feuille `screen.<champ>` — la provenance d'espace
 * se propage à travers TOUTE arithmétique pure (`screen.w * 0.5` = le « % de viewport »
 * idiomatique RESTE de l'espace écran ; sans cette propagation, le membre nu était détecté
 * mais `screen.w * 0.5` passait en neutre et le mélange d'espaces §4.5 ne se voyait plus —
 * A-F1). Marche générique sur l'arbre (l'AST est un arbre de données pur) ; l'appelant
 * (infer) gère le SHADOWING (un bind local `screen` neutralise la table hôte).
 *
 * LIMITE v1 CONNUE (épinglée in-suite) : la marche est SYNTAXIQUE — un ALIAS du record
 * (`s = screen` dans un contexte canvas) ou une route par def (`def sw() = screen.w`)
 * échappent au taint (la valeur, elle, porte la provenance — c'est un taint de NIVEAU
 * SYNTH, la machinerie STRATA de T2). Doctrine assumée, même que le budget : le typage
 * vérifie la FORME du template au proxy AST ; le lowering T2 RE-VÉRIFIE post-inline
 * exactement (les feuilles screen sont explicites dans l'AST inliné du classifieur de
 * strates — §3.2.7, maxNodes-au-DAG). Le sanitizer hôte §10.1 re-vérifie au décode
 * (défense en profondeur). */
export function hasScreenLeaf(e: Expr): boolean {
  if (e === null || typeof e !== 'object') return false;
  const n = e as unknown as Record<string, unknown> & { kind?: string; receiver?: { kind?: string; name?: string } };
  if (n.kind === 'Member' && n.receiver && n.receiver.kind === 'Ident' && n.receiver.name === 'screen') return true;
  for (const k of Object.keys(n)) {
    const v = n[k];
    if (Array.isArray(v)) {
      for (const it of v) if (it && typeof it === 'object' && hasScreenLeaf(it as Expr)) return true;
    } else if (v && typeof v === 'object' && hasScreenLeaf(v as Expr)) {
      return true;
    }
  }
  return false;
}

// ── budget de scène agrégé (§7.3 display — const-foldé, [ErrSceneBudget]) ───

export interface SceneBudget {
  /** nœuds de template (ops de draw-list). */
  ops: number;
  /** instances pire-cas (Σ sur les feuilles du Π des multiplicateurs repeat/for + pools). */
  instances: number;
  /** premier site NON-BORNABLE rencontré (compte non-const, collection non-vec) — null si calculable. */
  unbounded: { from: number; to: number; what: string } | null;
  /** premier site de DÉPASSEMENT (ops ou instances au-delà des caps) — null si dans budget. */
  exceeded: { from: number; to: number; what: string } | null;
}

/** Oracles fournis par l'appelant (l'inférence — nodeAnn) : const-value d'une expr de compte,
 * et cardinal d'une collection (kind vec). Le module reste PUR. */
export interface BudgetOracles {
  cvOf(e: Expr): number | undefined;
  vecLenOf(e: Expr): number | undefined;
}

/** Compte ops + instances des statements CANVAS top-level (les statements non-canvas et les
 * enfants de VUE uiElement — plan APP post-v1 — sont ignorés : ils ne produisent pas d'op de
 * scène v1). S'arrête au premier unbounded/exceeded (anti-cascade : 1 faute = 1 message). */
export function sceneBudget(stmts: readonly Stmt[], o: BudgetOracles): SceneBudget {
  const b: SceneBudget = { ops: 0, instances: 0, unbounded: null, exceeded: null };
  for (const s of stmts) walkStmt(s, 1, b, o);
  if (!b.exceeded && b.ops > MAX_SCENE_OPS) b.exceeded = { from: stmts[0]?.from ?? 0, to: stmts[0]?.to ?? 0, what: `scène de ${b.ops} ops > budget (${MAX_SCENE_OPS})` };
  return b;
}

/** Budget d'une SCÈNE-VALEUR `scene{ uiChild* }` (purge A-F2 round 1) : une valeur de scène
 * se budgète À SA SYNTHÈSE — donc par SITE D'APPEL pour un corps de def (doctrine [Def] :
 * un def jamais appelé est du code mort, non vérifié). Complémentaire de l'agrégat top-level
 * (qui ne voit pas l'intérieur des valeurs) : l'intérieur ≤ caps ici, le MULTIPLICATEUR d'un
 * splice `for … -> s()` se compte côté walkChild 'expr' (mult). */
export function sceneValueBudget(children: readonly UiChild[], o: BudgetOracles): SceneBudget {
  const b: SceneBudget = { ops: 0, instances: 0, unbounded: null, exceeded: null };
  for (const c of children) walkChild(c, 1, b, o);
  if (!b.exceeded && b.ops > MAX_SCENE_OPS) {
    const at = children[0];
    const span = at ? (at.tag === 'expr' ? at.expr : at.tag === 'prim' ? at.prim : at.tag === 'for' ? at.stmt : at.tag === 'element' ? at.el : at.cond) : { from: 0, to: 0 };
    b.exceeded = { from: span.from ?? 0, to: span.to ?? 0, what: `scène de ${b.ops} ops > budget (${MAX_SCENE_OPS})` };
  }
  return b;
}

function addLeaf(span: { from: number; to: number }, mult: number, b: SceneBudget): void {
  b.ops += 1;
  b.instances += mult;
  if (!b.exceeded && b.instances > MAX_SCENE_INSTANCES) {
    b.exceeded = { from: span.from, to: span.to, what: `${b.instances} instances > budget (${MAX_SCENE_INSTANCES})` };
  }
}

function walkPrim(p: PrimStmt, mult: number, b: SceneBudget, o: BudgetOracles): void {
  addLeaf(p, mult, b);
}

function walkItems(items: readonly BlockItem[] | null, mult: number, b: SceneBudget, o: BudgetOracles): void {
  if (!items) return;
  for (const it of items) if (it.tag === 'stmt') walkStmt(it.stmt, mult, b, o);
}

/** un enfant qui DESSINE (plan CANVAS) — par opposition à un enfant de VUE (plan APP,
 * post-v1). Source unique : le budget de scène ET l'inférence posent la même question
 * (« ce `for` exige-t-il une collection BORNÉE ? ») et doivent y répondre pareil. */
export const isCanvasChild = (c: UiChild): boolean =>
  // [R23-F7] RÉCURSIF : un `for` imbriqué portant une prim EST un enfant canvas — sans la
  // descente, imbriquer une boucle hors budget dans une autre boucle EFFAÇAIT le
  // diagnostic ErrSceneBudget (garde non monotone : + de travail = - d'erreur)
  c.tag === 'prim' || (c.tag === 'when' && isCanvasChild(c.child)) || (c.tag === 'for' && c.stmt.children.some(isCanvasChild));

function walkChild(c: UiChild, mult: number, b: SceneBudget, o: BudgetOracles): void {
  switch (c.tag) {
    case 'prim': walkPrim(c.prim, mult, b, o); return;
    case 'when': walkChild(c.child, mult, b, o); return; // pire-cas : le when émet
    case 'for': walkStmt(c.stmt, mult, b, o); return;
    case 'element': return; // conteneur de VUE (plan APP, post-v1) — hors scène v1
    // enfant-valeur (scène splicée par def) : compte le MULTIPLICATEUR (purge A-F2 — un
    // `for … in <5000> -> s()` porte 5000 instances même si l'intérieur de s() n'est pas
    // visible ici) ; l'INTÉRIEUR se budgète à la synthèse de la scène-valeur elle-même
    // (sceneValueBudget, par site d'appel) ; le lowering T2 RE-COMPTE exactement post-inline
    // (l'autorité du budget = le template abaissé, doctrine maxNodes-au-DAG §3.2.7)
    case 'expr': addLeaf(c.expr, mult, b); return;
  }
}

function walkStmt(s: Stmt, mult: number, b: SceneBudget, o: BudgetOracles): void {
  if (b.unbounded || b.exceeded) return;
  switch (s.kind) {
    case 'Prim': walkPrim(s, mult, b, o); return;
    case 'Group': b.ops += 1; walkItems(s.body, mult, b, o); return;
    case 'Repeat': {
      const n = o.cvOf(s.count);
      if (n === undefined || !Number.isInteger(n) || n < 0) {
        b.unbounded = { from: s.count.from, to: s.count.to, what: 'repeat : compte non const-foldé' };
        return;
      }
      b.ops += 1;
      walkItems(s.body, mult * n, b, o);
      return;
    }
    case 'For': {
      const n = o.vecLenOf(s.coll);
      if (n === undefined) {
        // enfant de VUE (element/expr) = plan APP, hors budget de scène v1 ; enfant CANVAS ⇒ non-bornable
        // (S2 : la forme à accolades porte PLUSIEURS enfants — un SEUL enfant canvas suffit à exiger la borne)
        if (s.children.some(isCanvasChild)) {
          b.unbounded = { from: s.coll.from, to: s.coll.to, what: 'for : collection non bornée (vec/window requis)' };
        }
        return;
      }
      b.ops += 1;
      for (const c of s.children) walkChild(c, mult * n, b, o);
      return;
    }
    case 'Spawn': {
      // pool plafonné HOST-FIXE (§7.3 : c'est le plafond const qui entre au budget, jamais
      // le compte data-dépendant émis — clampé au run)
      b.ops += 1;
      walkPrim(s.prim, mult * SPAWN_POOL_CAP, b, o);
      return;
    }
    case 'On': {
      if (s.action.tag === 'stmt') walkStmt(s.action.stmt, mult, b, o);
      else walkItems(s.action.items, mult, b, o);
      return;
    }
    default:
      return; // bind/plot/tween/set/effect/morph/… : zéro op de template
  }
}
