// src/flux/display/scene-anim.ts — P3-T5.a : le CONTRAT d'animation de la scène retenue.
//
// Module PUR (zéro GPU, zéro DOM — node-testable seul) : ① les CONSTANTES partagées du
// transport (canaux/kinds/eases, encodage `sel` des slots uniform, défauts) — la source
// UNIQUE T5.a ⇄ T5.b (kernels) ⇄ T5.c (couture) ; ② les COURBES DE RÉFÉRENCE
// (`curveValue` — le miroir CPU exact de ce que le WGSL évalue : la parité shader se
// juge contre LUI) ; ③ l'EXTRACTION au compile (`extractSceneAnim` — le patron
// stateDeps T4.c : dérivée PAR NŒUD du programme compilé, jamais stockée au plan).
//
// ── L'INVARIANT CENTRAL (DESIGN-flux-scene-anim.md §2) ─────────────────────────
// Toute courbe est NORMALISÉE : les finies ont c(0) = 0 et c(u ≥ 1) = 1 EXACT (la loi
// du settle byte-exact — le précédent reveal « ease(1) = 1 ») ; les périodiques sont
// bornées (throb ∈ [0,1], wave/noise ∈ [−1,1]) ; les transitoires d'EFFET (bounce/
// pulse/shake) et `hold` retombent à 0 (le repos EST le settle — jamais de re-bake).
// Peint = packé(bake zéroé) + K·c(clock_i) — le delta est ADDITIF et DRAW-UNIFORME
// (K const au plan), donc il commute avec le per-barre/per-instance packé ; l'alpha
// seul est MULTIPLICATIF (bake couleurs à opacité 1, canal alphaMul).
//
// ── STRATE (display §2.2) ────────────────────────────────────────────────────
// Les VALEURS de courbe sont strate-b (cosmétique, HORS-oracle) : les eases du module
// sont LOCALES en forme fermée (dont easeOutBack — copie EXACTE de l'EASE chart-3d :
// l'import tirait la chaîne intro-reveal dans le bundle navigateur, purge r2-A) ; la
// référence shader (`curveValue`) route ses transcendantaux par la libm ÉPINGLÉE
// (detSin/detCos/detExp) parce qu'elle sert de PIN numérique aux tests (brackets
// stables cross-machine) — jamais un byte-pin de courbe.

import type { DrawNode, DrawPV } from './draw-list.ts';
import { detSin, detCos, detExp } from '../../indicators/lib/det-math.ts';

/** outBack (s = 1.70158) — la formule EXACTE de chart-3d/intro-reveal/reveal-instances
 * EASE.outBack, COPIÉE : l'import tirait la chaîne intro-reveal ENTIÈRE (fold-step…)
 * dans le bundle NAVIGATEUR de flux-panel et cassait le chargement e2e (trouvé au spec
 * headed T5 — le hover T4.d scellé échouait aussi). 3 lignes de maths pures > un graphe
 * de modules privé du chart dans le bundle flux. */
function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const v = t - 1;
  return 1 + c3 * v * v * v + c1 * v * v;
}

// ── §1 — le vocabulaire du transport (source unique) ─────────────────────────

/** slots de programme simultanés par draw (uniforms a0/a1/a2 — cap T5.b §4). */
export const ANIM_SLOTS = 3;

/** canaux LOGIQUES (l'extraction parle prop ; le PACK mappe canal→slot par kernel
 * et droppe l'inmappable en le comptant — tex n'a pas de half animable, seg n'a pas
 * de rot). `alpha` est multiplicatif ; les géométriques = deltas additifs ; T7.e #8 :
 * mixFill/mixStroke = la 3e CLASSE (facteur de MÉLANGE t ∈ [0,1] — WGSL animMix,
 * sentinelle −1 = pas de mix ⇒ i_fill/i_stroke bit-exacts, non-mix byte-identique).
 * T7.e #9 : alphaFillLeg/alphaStrokeLeg = alpha PER-JAMBE (fade — WGSL animAlphaLeg) :
 * MULTIPLICATIFS comme ch0 mais par jambe, DÉFAUT 1 (aucun slot ⇒ ×1 ⇒ non-fade
 * byte-identique — pas la sentinelle −1 : le facteur module fillA/strokeA AVANT le
 * composite, l'opacité-draw partagée ch0 reste sur le COMPOSITE [preuve compositing]).
 * T7.f.3 : containerRot/containerScale = l'affine-VS de CONTENEUR autour de P (WGSL
 * containerAffine — pxpoint' = P + R(θ)·S(s)·(pxpoint − P), P = u.parent.xy) : θ = somme
 * ADDITIVE des ch12 (défaut 0 — le miroir rotI), s = produit MULTIPLICATIF des ch13
 * (défaut 1 — le miroir scaleI). Canaux = bits 0-3 de sel (12-15 étaient LIBRES) —
 * DISTINCTS des BITS ampFed (bit 12 = 4096) / SEL_AUXBASE (bit 13 = 8192).
 * T7.j.4 : glow = le HALO lumineux (WGSL glowAmount/glowHalo — canal 14, les 4 kernels) :
 * g = base per-draw (u.parent.w, la lane spare T7.f.3 — la valeur STATIQUE du prop `glow`
 * packée) + Σ ADDITIVE des ch14 (animDelta — le patron half/rot), clampé ≥ 0 au kernel.
 * ch14 = le CANAL (bits 0-3) — DISTINCT des bits sel 14/15 (SEL_WHENGATE/SEL_GATEDIR,
 * posés sur des slots ch0). ch15 reste LIBRE.
 * T7.j.4-text : ch13 est RÉUTILISÉ par le size-de-FEUILLE d'un text (textSizeProg — le MIX
 * affine-vol + settle-rebake) : P = l'ancre du texte, facteur s(t) = size(t)/M avec base
 * a/M en animMeta.w.x (bit SEL_AUXBASE — la 1re base d'un canal affine ; un ch13 de
 * CONTENEUR n'a JAMAIS de base, bit 13 unset ⇒ byte-identique). */
export const ANIM_CH = Object.freeze({
  alpha: 0, half: 1, halfX: 2, halfY: 3, x: 4, y: 5, rot: 6, segW: 7, mixFill: 8, mixStroke: 9, alphaFillLeg: 10, alphaStrokeLeg: 11, containerRot: 12, containerScale: 13, glow: 14,
} as const);

/** T7.j.4 — rayon du halo en px (constante v1 — pas de canal rayon, MAX perf) : la chute
 * exp(−d/GLOW_PX) du WGSL glowHalo. MIROIR du littéral scene.wgsl (pin structurel). */
export const GLOW_PX = 6;
/** T7.j.4 — SUPPORT FINI du halo (px) = l'expansion CONDITIONNELLE du quad (shape/seg,
 * `select(0, GLOW_EXT, g > 0)` — un draw sans glow ne paie ZÉRO fill-rate) ET le zéro
 * EXACT de la fenêtre w² du halo (jamais un bord de quad visible : exp seul vaudrait
 * encore 5 % à 3·GLOW_PX). MIROIR du littéral scene.wgsl. */
export const GLOW_EXT = 18;

/** ADMISSION canal→kernel — SOURCE UNIQUE (purge r6-A : le pack [attachAnim] ET
 * l'overlay [slots d'effet writeFa16] la partagent ; le VS de chaque kernel en est le
 * MIROIR EXACT — scene.wgsl). mesh SANS rot (purge r5-A : le contour auto 1 px d'un
 * path est un draw SEG sans canal rot — le fill tournerait sans son contour) ni half
 * (sommets tessellés figés, même raison) ; tex sans half (glyphes figés — kerning). */
export const KCH: Record<string, ReadonlySet<number>> = {
  shape: new Set([0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14]), // T7.e #8/#9 (SHAPES fill+stroke) + T7EK (seg/mesh/tex) — mixFill(8)/mixStroke(9) + alphaFillLeg(10)/alphaStrokeLeg(11) : la 3e classe (mix) + l'alpha per-jambe (fade) ; les 4 kernels de peinture sont désormais couverts (chacun hérite du leg de son prop — fill→8/10, color/stroke→9/11) ; T7.f.3 — containerRot(12)/containerScale(13) : l'affine-conteneur enveloppe out.pos dans CHAQUE kernel (containerAffine, insertion identique aux 4 VS) ; T7.j.4 — glow(14) : le halo (glowAmount/glowHalo, les 4 kernels)
  seg: new Set([0, 4, 5, 6, 7, 9, 11, 12, 13, 14]),   // T6R.d d3 — rot(6) ROUVERT : autour de l'ancre uniforme (path mono-ancre) ou du milieu du segment (line/sparkline) ; la borne multi-ancres vit à l'attache pack ; T7EK #8/#9 — mixStroke(9)/alphaStrokeLeg(11) : le mix/fade d'un color/stroke de line/contour (leg stroke → p0.w) ; T7.f.3 — 12/13 (l'attache borne le mode centre-feuille au contour segMode 1 — un seg self-spin n'a pas d'ancre statique) ; T7.j.4 — glow(14)
  tex: new Set([0, 4, 5, 6, 9, 11, 12, 13, 14]),       // T7EK #8/#9 — mixStroke(9)/alphaStrokeLeg(11) : le mix/fade d'un color de glyphe/image (leg stroke → p0.w) ; T7.f.3 — 12/13 : le tex porte rotate/scale de conteneur (rotT = rotI / size × scaleI au pack statique — l'affine est la levée VS du même fold) ; T7.j.4 — glow(14) : halo texte borné par la rampe SDF de l'atlas (fenêtre sd — voir le FS tex) ; T7.j.4-text — 13 porte AUSSI le size-de-feuille d'un text (textSizeProg : bake-max + base aux — le ch1/half reste EXCLU : un size hors-pattern droppe-compte ici comme avant)
  mesh: new Set([0, 4, 5, 6, 8, 10, 12, 13, 14]),     // d3 — rot(6) rouvert (purge r5-A levée : le contour tourne désormais, la double-image est morte) ; T7EK #8/#9 — mixFill(8)/alphaFillLeg(10) : le mix/fade d'un fill de path (leg fill → p0.z) ; T7.f.3 — 12/13 : fill + contour partagent le MÊME P (l'ancre) ⇒ SYNC ; T7.j.4 — glow(14) : BOOST intérieur (le halo EXTÉRIEUR d'un path vit sur son contour seg auto — même op, même glow)
};

/** formes de courbe (miroir WGSL) : `fin` = transition finie easée (ramp/sweep/tween) ;
 * throb/sin/tri/saw/noise = périodiques ; spring = amortie analytique (settle 1) ;
 * hold = créneau (settle 0) ; bounce/pulse/shake = transitoires d'effet (settle 0).
 * T7.j.1 — SIGNAUX VIFS (LIVE_GENS, jamais de settle — needsFrames permanent) :
 * `now` = IDENTITÉ raw-clock (c = clock ; le CPU écrit slot.z = secondes écoulées,
 * wrappées NOW_WRAP — `rot: now()·rate` = spin continu) ; `rand` = HASH-FLICKER
 * (c = (hash(⌊clock⌋)+1)/2 ∈ [0,1] ; le CPU écrit slot.z = ms écoulées BRUTES ⇒
 * nouvelle valeur chaque frame, synchronisée sur les instances du draw — v1) ;
 * T7.j.1b : `pick` = CONST 1 (c = 1, clock/ease INERTES — la sélection discrète vit
 * côté CPU : l'overlay hash-choisit idx per-frame et écrit K = k·args[idx], delta =
 * K·1 = la valeur ; le slot n'a pas de place pour N valeurs — le SEUL écart au
 * contrat « K const au plan », consigné design j.1). */
export const ANIM_KIND = Object.freeze({
  none: 0, fin: 1, throb: 2, sin: 3, tri: 4, saw: 5, spring: 6, hold: 7, noise: 8,
  bounce: 9, pulse: 10, shake: 11, now: 12, rand: 13, pick: 14,
} as const);

/** eases ÉVALUÉES IN-SHADER (formes fermées) — tout le reste (cubicBezier/springCurve/
 * outBack(s≠défaut)) passe PRÉ-EASÉ : le CPU écrit le progress déjà easé dans l'uniform
 * (exact, draw-uniforme ; le stagger est INERTE pour ces formes — consigné §3 design). */
export const ANIM_EASE = Object.freeze({ linear: 0, smooth: 1, inOutCubic: 2, outBack: 3, pre: 15 } as const);

/** encodage du sélecteur de slot (f32 exact ≤ 2^24) : ease·256 + kind·16 + canal, + bit 12
 * (4096) = « amp-fed » (T7.d #10). Les canaux tiennent bits 0-3, kind 4-7, ease 8-11, amp-fed
 * bit 12 — DISJOINTS : le kernel LIT l'ease masquée à `(sel>>8u)&15u` (le bit 12 ne la corrompt
 * plus). ampFed arme le canal i_amp per-instance (multiplicatif) dans animDelta/animAlpha. */
export function packSel(ch: number, kind: number, ease: number, ampFed = false): number {
  return ease * 256 + kind * 16 + ch + (ampFed ? 4096 : 0);
}

/** T7.e (dernier volet) — bit sel 13 (après ampFed bit 12) : « base-en-aux ». Posé sur un
 * slot APRÈS le pack (`slot.sel |= SEL_AUXBASE` — décision POST-hoc, JAMAIS via packSel) quand
 * le TERME DE BASE du canal doit être lu de `animMeta.w` (deux bases unorm16 packées, .x = fill
 * / .y = stroke) au lieu de p0.z/w. Deux bords l'exigent, tous deux parce que p0.z/w porte déjà
 * un colorB de mix : (1) `sweep-du-t-de-mix` (mix PARTIEL — la base du facteur t) ; (2) `fade(mix)`
 * (la base de l'alpha per-jambe pendant que la jambe MIXE). UNSET (défaut) = comportement EXACT
 * d'avant : animMix base 0 (`clamp(K·c)`), animAlphaLeg base p0.z/w (#9-out) — byte-identique.
 * Source unique, pinnée en test ; disjoint des bits ch(0-3)/kind(4-7)/ease(8-11)/ampFed(12). */
export const SEL_AUXBASE = 8192;

/** T7.j.3 — bits sel du WHEN-ALPHA-GATE (après AUXBASE bit 13) : bit 14 (16384) = « gate » —
 * le slot ch0 n'est PLUS un transport `clamp(base + K·c)` mais un GATE multiplicatif 0/1 :
 * `m ×= (animCurve cmp_dir K) ? 1 : 0` (animAlpha, branche dédiée — le terme de base
 * animMeta.z et iAmp sont IGNORÉS : un gate est 0/1 pur) ; bit 15 (32768) = la DIRECTION
 * (SET = `>` [visible quand curve > K], UNSET = `<`). K (slot.y) = le SEUIL NORMALISÉ
 * (seuil/gain-du-gen — whenGateProg), jamais une amplitude. Posés à l'ATTACHE (scene-pack,
 * packSel + ces bits — la décision est portée par `AnimProg.gate`, source unique de
 * l'extraction). Disjoints de ch(0-3)/kind(4-7)/ease(8-11)/ampFed(12)/AUXBASE(13) — sel
 * max 65535 < 2^24 (f32-exact) ; les kernels masquent (&15u) : les bits hauts ne corrompent
 * ni ch ni kind ni ease. ⚠ ch14 (le CANAL 14, bits 0-3) = glow (T7.j.4) — DISTINCT de ces
 * bits sel 14/15 (le gate vit sur des slots ch0 + bits HAUTS ; un slot glow porte ch14 aux
 * bits 0-3 et JAMAIS les bits 14/15 : aucune collision). ch15 reste LIBRE. */
export const SEL_WHENGATE = 16384;
export const SEL_GATEDIR = 32768;

// défauts du contrat (design §3) — période/durée en ms, spreads sans dimension
export const RAMP_MS = 300;
export const THROB_S = 1.2; // throb(x) : x = période en SECONDES (scalaire sans dimension)
export const SPRING_MS = 800; // durée de settle à k = 1 (durMs = SPRING_MS / k)
// enveloppe e^(−8u) × cos(4πu) : premier dépassement ≈ 16,4 % (pic ANALYTIQUE à
// u* = 0,2049, tan 4πu* = −8/4π — l'enveloppe décale le max avant cos = −1), le second
// ≈ 0,25 % (imperceptible) — le feel pro (iOS/react-spring), jamais le rebond
// clownesque (DECAY 6/OSC 2,5 donnait 32 % — mesuré au test A4, recalé au contrat).
export const SPRING_DECAY = 8;
export const SPRING_OSC = 2;
export const NOISE_MS = 1000; // période de treillis à v = 1 (durMs = NOISE_MS / v)
export const NOISE_WRAP = 256; // le CPU enroule φ à 256 cellules (continuité f32 shader)
/** T7.j.1 — période de wrap du clock `now` (SECONDES) : le CPU enroule elapsed_sec au
 * patron NOISE_WRAP (continuité f32 — au sommet, le pas f32 ≈ 0,5 ms ≪ une frame) ;
 * le wrap = un saut d'1 frame par période (~68 min), consigné au design j.1. */
export const NOW_WRAP = 4096;
export const STAGGER_SPREAD = 0.55; // spread par défaut (la constante des presets reveal)
export const STAGGER_MAX = 0.9; // clamp d'un stagger scalaire (1−spread > 0, columnProgress)

// effets (design §6) — courbes transitoires + gains px
export const BOUNCE_PX = 10;
export const PULSE_PX = 3;
export const SHAKE_PX = 6;
export const SHAKE_CYC = 4;
export const EFFECT_KIND = Object.freeze({
  bounce: ANIM_KIND.bounce, pulse: ANIM_KIND.pulse, shake: ANIM_KIND.shake,
} as const);
/** canal d'application des effets : bounce = y (−K : vers le haut d'abord), pulse =
 * half (les deux demi-étendues), shake = x. flash reste le voile T4.b (zéro canal). */
export const EFFECT_CH = Object.freeze({
  bounce: ANIM_CH.y, pulse: ANIM_CH.half, shake: ANIM_CH.x,
} as const);

// ── §2 — courbes de référence (le miroir du WGSL) ────────────────────────────

const TAU = 6.283185307179586;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const frac = (x: number): number => x - Math.floor(x);

/** inOutCubic (catalogue flux — absent de la table chart-3d, forme fermée standard).
 * Cube MANUEL : Math.pow est un transcendantal BANNI du tier det-math (tout src/flux/ —
 * finding A HIGH r1 : le module clamait detSin/detCos/detExp et portait un pow ; npm run
 * check échouait — la leçon T3.d « seul check porte lint:det-math » re-jouée). */
export function inOutCubic(t: number): number {
  if (t < 0.5) return 4 * t * t * t;
  const p = -2 * t + 2;
  return 1 - (p * p * p) / 2;
}

/** cubicBezier(x1,y1,x2,y2) CSS : y(t) où x(u) = t — résolution Newton (8 itérations,
 * repli bissection) sur le Bézier unité (0,0)-(x1,y1)-(x2,y2)-(1,1). Args CONST par
 * l'inférence ; PRÉ-EASÉ CPU seulement (jamais in-shader). */
export function cubicBezier01(x1: number, y1: number, x2: number, y2: number, t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const ax = (p1: number, p2: number): number => 3 * p1 - 3 * p2 + 1; // coeff u³ (b3 = 1)
  const sample = (p1: number, p2: number, u: number): number => (((ax(p1, p2) * u + (3 * p2 - 6 * p1)) * u + 3 * p1) * u);
  const deriv = (p1: number, p2: number, u: number): number => (3 * ax(p1, p2) * u * u + 2 * (3 * p2 - 6 * p1) * u + 3 * p1);
  let u = t;
  for (let i = 0; i < 8; i++) {
    const x = sample(x1, x2, u) - t;
    const d = deriv(x1, x2, u);
    if (Math.abs(x) < 1e-7) break;
    if (Math.abs(d) < 1e-6) break; // dérivée plate → bissection ci-dessous
    u = u - x / d;
  }
  if (!(u >= 0 && u <= 1) || Math.abs(sample(x1, x2, u) - t) > 1e-4) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) {
      u = (lo + hi) / 2;
      if (sample(x1, x2, u) < t) lo = u; else hi = u;
    }
  }
  return sample(y1, y2, u);
}

/** springCurve(k, d) en EASE nommée (forme appliquée du catalogue) : l'amortie
 * analytique normalisée — k module la décroissance, d les oscillations. */
export function springCurveEase(k: number, d: number, t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const kk = Number.isFinite(k) && k > 0 ? k : 1;
  const dd = Number.isFinite(d) && d > 0 ? d : SPRING_OSC;
  return 1 - detExp(-SPRING_DECAY * kk * t) * detCos(TAU * dd * t);
}

/** hash entier → [−1, 1] (mulberry-mix, zéro transcendantal — la maison : déterministe,
 * jamais Math.random). Sert le value-noise 1D. Le seed est pré-mélangé par la constante
 * dorée : sans lui, hash(0) = −1 EXACT (mix de zéro dégénéré) et toute courbe noise
 * démarrait épinglée à −K à la naissance (trouvé à la dérivation des pins du sweep). */
export function noiseHash(i: number): number {
  let x = (i | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  x ^= x >>> 15;
  return ((x >>> 0) / 4294967296) * 2 - 1;
}

/** value-noise 1D : treillis 1 cellule/période, lissage smoothstep, ∈ [−1, 1].
 * `t` = φ en CELLULES (le CPU l'enroule à NOISE_WRAP avant l'uniform — continuité f32). */
export function valueNoise(t: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const s = f * f * (3 - 2 * f);
  const a = noiseHash(i);
  const b = noiseHash(i + 1);
  return a + (b - a) * s;
}

/** ease par NOM du catalogue flux (EASE_NAMES — les tokens d'ACTION sont des noms NUS) :
 * linear/inOutCubic/outBack exacts, cubicBezier = le défaut CSS (.25,.1,.25,1),
 * springCurve = (k 1, d 2). null/inconnu = smooth (le défaut du design §3). T5.c :
 * l'interpolation des tween (provider) passe ICI — resolveEase de chart-3d ne connaît
 * pas les noms flux (inOutCubic/cubicBezier/springCurve → il retomberait sur smooth
 * en SILENCE). */
export function easeFnByName(name: string | null): (t: number) => number {
  switch (name) {
    case 'linear': return (t) => t;
    case 'inOutCubic': return inOutCubic;
    case 'outBack': return easeOutBack;
    case 'cubicBezier': return (t) => cubicBezier01(0.25, 0.1, 0.25, 1, t);
    case 'springCurve': return (t) => springCurveEase(1, SPRING_OSC, t);
    default: return (t) => t * t * (3 - 2 * t); // smooth
  }
}

/** résout la fonction d'ease PRÉ-EASÉE d'un programme (ANIM_EASE.pre) : les formes
 * appliquées à args const (cubicBezier(a,b,c,d) / springCurve(k,d) / outBack(s)) —
 * le CPU écrit le progress DÉJÀ easé dans l'uniform (draw-uniforme exact ; stagger
 * inerte pour ces formes, consigné §3). null = pas de pre (ease in-shader). */
export function resolvePre(name: string | null, args: readonly number[]): ((t: number) => number) | null {
  if (!name) return null;
  if (name === 'cubicBezier' && args.length === 4) return (t) => cubicBezier01(args[0], args[1], args[2], args[3], t);
  if (name === 'springCurve') return (t) => springCurveEase(args[0] ?? 1, args[1] ?? SPRING_OSC, t);
  if (name === 'outBack' && args.length >= 1) {
    const s0 = args[0];
    return (t) => { const c3 = s0 + 1; const v = t - 1; return 1 + c3 * v * v * v + s0 * v * v; };
  }
  return easeFnByName(name);
}

/** ease IN-SHADER par code (miroir WGSL exact) — `pre`/inconnu = identité (le progress
 * arrive déjà easé). outBack = le s par défaut 1.70158 (s custom ⇒ pré-easé). */
export function easeApply(ease: number, u: number): number {
  switch (ease) {
    case ANIM_EASE.linear: return u;
    case ANIM_EASE.smooth: return u * u * (3 - 2 * u);
    case ANIM_EASE.inOutCubic: return inOutCubic(u);
    case ANIM_EASE.outBack: return easeOutBack(u);
    default: return u;
  }
}

/** LA référence de courbe (parité shader T5.b — mêmes formules, mêmes constantes).
 * `clock` = u (finies/transitoires, le CPU clampe ≥ 0) ou φ (périodiques, ∈ [0, wrap)).
 * Finies : c(u ≥ 1) = 1 EXACT ; transitoires (hold/bounce/pulse/shake) : c(u ≥ 1) = 0. */
export function curveValue(kind: number, ease: number, clock: number): number {
  switch (kind) {
    case ANIM_KIND.fin: {
      if (ease === ANIM_EASE.pre) return clock; // T7.d #6 — pre : miroir EXACT du shader (return clock non-clampé) ; le CPU a déjà pré-easé (overshoot springCurve / anticipation bezier), le TEMPS d'entrée est clampé [0,1] à l'overlay, pas la valeur
      const u = clamp01(clock);
      if (u <= 0) return 0; // départ EXACT (outBack(0) rend ε flottant — le bake packé au spawn)
      return u >= 1 ? 1 : easeApply(ease, u);
    }
    case ANIM_KIND.throb: return (1 - detCos(TAU * frac(clock))) / 2;
    case ANIM_KIND.sin: return detSin(TAU * frac(clock));
    case ANIM_KIND.tri: return 1 - 4 * Math.abs(frac(clock + 0.25) - 0.5);
    case ANIM_KIND.saw: return 2 * frac(clock) - 1;
    case ANIM_KIND.spring: {
      if (clock >= 1) return 1; // settle EXACT (la loi §2)
      const u = clock < 0 ? 0 : clock;
      return 1 - detExp(-SPRING_DECAY * u) * detCos(TAU * SPRING_OSC * u);
    }
    case ANIM_KIND.hold: return clock >= 0 && clock <= 1 ? 1 : 0;
    case ANIM_KIND.noise: return valueNoise(clock);
    case ANIM_KIND.bounce: {
      const u = clamp01(clock);
      return u >= 1 ? 0 : (1 - u) * detSin(3 * Math.PI * u);
    }
    case ANIM_KIND.pulse: {
      const u = clamp01(clock);
      return u >= 1 ? 0 : (1 - u) * detSin(Math.PI * u);
    }
    case ANIM_KIND.shake: {
      const u = clamp01(clock);
      return u >= 1 ? 0 : (1 - u) * detSin(TAU * SHAKE_CYC * u);
    }
    // T7.j.1 — signaux VIFS (miroir WGSL exact) : `now` = identité (le clock EST la
    // valeur — secondes écoulées, K = taux) ; `rand` = hash-flicker ∈ [0,1] (le clock
    // porte les ms écoulées [⊕ seed CPU] — noiseHash ≡ animHash bit-à-bit ; NB : le
    // wrap i32 de `|0` ≡ i32() WGSL sur tout le domaine atteignable — clock < 2^31).
    case ANIM_KIND.now: return clock;
    case ANIM_KIND.rand: return (noiseHash(Math.floor(clock)) + 1) * 0.5;
    // T7.j.1b — pick : CONST 1 (miroir WGSL kind==14u) — la SÉLECTION vit côté CPU
    // (l'overlay réécrit K = k·args[idx] chaque frame, hash ⌊nowMs⌋) ; la courbe est
    // l'identité du transport : delta = K·1 = la valeur, quels que soient clock/ease.
    case ANIM_KIND.pick: return 1;
    default: return 0;
  }
}

// ── §3 — extraction au compile (patron stateDeps T4.c) ───────────────────────

/** les générateurs TEMPORELS (strate-b animée T5) — courbes BORNÉES/FINIES du contrat
 * §2 (settle/périodicité) ; hover/isLast/eases-args/lerp/since n'en sont PAS (état,
 * combinateurs — registre). T7.j.1 : now/rand/pick non plus — ce sont des LIVE_GENS
 * (set SÉPARÉ ci-dessous : TIME_GENS reste la famille normalisée à 8, pinnée B9). */
export const TIME_GENS: ReadonlySet<string> = new Set(['ramp', 'throb', 'wave', 'sweep', 'tween', 'spring', 'hold', 'noise']);

/** T7.j.1 — les SIGNAUX VIFS : valeur qui TOURNE tant que le draw vit (jamais de settle,
 * needsFrames permanent, genBase 0 — repos/replay/oracle voient 0, la valeur vive
 * n'existe QUE dans le compositeur per-frame). Set SÉPARÉ de TIME_GENS (courbes
 * bornées/finies — leur loi de settle §2 ne s'applique pas ici) ; l'extraction
 * (pvHasTimeGen/matchTimeTerm) traite l'UNION. `pick` (T7.j.1b — le drop-compté j.1a
 * est LEVÉ) = CPU per-frame value-write : progOf l'extrait comme now/rand (pickArgs
 * const capturés), l'overlay écrit K = k·args[idx] chaque frame (kind const 1). */
export const LIVE_GENS: ReadonlySet<string> = new Set(['now', 'rand', 'pick']);

/** un programme extrait — prop-level (le pack mappe canal→slot kernel en T5.c). */
export interface AnimProg {
  /** prop porteuse ('opacity', 'size', …) ; composantes de coord = '@x' / '@y'. */
  prop: string;
  /** canal LOGIQUE (ANIM_CH). */
  ch: number;
  /** forme de courbe (ANIM_KIND — jamais none). */
  kind: number;
  /** ease in-shader (ANIM_EASE) ; `pre` ⇒ le CPU pré-ease via easeName/easeArgs. */
  ease: number;
  easeName: string | null;
  easeArgs: readonly number[];
  /** gain draw-uniforme K (unités de PROP — le pack convertit vers le slot). Pour
   * `spring`, K = multiplicateur d'auteur (le (to−from) runtime s'y multiplie T5.c). */
  k: number;
  /** durée (finies/transitoires) ou période (périodiques), en ms. */
  ms: number;
  /** finie (settle-rebake à u ≥ 1 — sauf settleZero : le repos EST le bake zéroé). */
  fin: boolean;
  /** la courbe retombe à 0 (hold) : pas de re-bake au settle, le programme meurt. */
  settleZero: boolean;
  /** spring : bake/K résolus au runtime (from = valeur affichée précédente, au tick). */
  needsRuntime: boolean;
  /** T6R.d d4 — terme de BASE du canal ALPHA (animA = clamp(base + K·c), animMeta.z) :
   * sweep/tween sur opacity ⇒ k·a (const) ; spring ⇒ null (base = k·from RUNTIME,
   * l'overlay la pose per-frame) ; tout autre canal/forme ⇒ null (défaut 0 au fil —
   * rétro-compatible : clamp(0 + K·c) ≡ le transport T5). */
  baseA: number | null;
  /** unité du K pour les composantes de COORD (1 = ×view.sx, 2 = ×view.sy — l'espace
   * de la COORD SOURCE : une coord data animée route en PX au pack [gen ⇒ jamais
   * pure-data] mais son K reste en unités DONNÉES ; 0 = px direct). */
  dataUnit: 0 | 1 | 2;
  /** identité du sous-arbre gen dans la prop (le pack bake CE nœud à sa valeur zéro). */
  genRef: DrawPV;
  /** T7.d #10 — amp:feed (v1 = `wave` SEULE) : l'amplitude vient d'une COLONNE per-instance
   * (`{r:'col'}`, feed/dérivée) et non d'un scalaire const. K reste amp-LIBRE : l'amplitude
   * chevauche `i_amp` au kernel (MULTIPLICATIVE dans animDelta, gate bit sel 12), le pack
   * résout ampRef per-instance (scalarAt) au stream shape/seg + arme le bit via packSel.
   * Absent (défaut) = amplitude repliée dans K (chemin const historique). */
  ampFeed?: boolean;
  ampRef?: DrawPV;
  /** T7.j.1 — seed CONST d'un `rand(seed)` : le CPU l'⊕ au clock à l'écriture per-frame
   * (`⌊elapsed_ms⌋ ^ seed` — séquences décorrélées par seed, ZÉRO lane uniform neuve ;
   * le WGSL reste seed-aveugle : hash(⌊clock⌋)). Absent = rand() nu (clock = ms brutes). */
  seed?: number;
  /** T7.j.1b — args CONST d'un `pick([...])` (déroulés par le canvas en scalaires) : le
   * transport est un CPU per-frame value-write — l'overlay hash-sélectionne idx (⌊nowMs⌋,
   * le hash de rand) et écrit K = k·args[idx] au slot (animCurve(pick) = 1 const ⇒ delta
   * = la valeur − genBase 0 : la valeur vive n'existe QUE dans le compositeur ; jamais
   * l'uniform). Toujours NON-VIDE (progOf refuse N = 0 et tout arg non-const — compté). */
  pickArgs?: readonly number[];
  /** T7.e #8 — colorMix (canaux mixFill/mixStroke) : l'opérande B du gen mix (color/
   * token — la FORME est gatée par mixPaintProg, miroir ampRef). Le pack le résout
   * per-draw (palette hôte) → uniforme p0.z/p0.w ; A reste la couleur bakée i_fill/
   * i_stroke (le paint résout le gen mix à A — aucun float d'instance neuf). */
  mixB?: DrawPV;
  /** T7.f.2 (#7 opacity) — origine-CONTENEUR (fan-out ch0) : index du group/repeat ancêtre
   * dont l'opacity time-gen est TRANSPORTÉE par ce prog (hérité par la feuille — canal alpha
   * SEUL). Le pack redirige l'armement du fold (pk.alpha) vers LA PV opacity du CONTENEUR via
   * cet index (jamais l'opacity propre de la feuille) et groupFx skippe son fold en vol
   * (anti-double-compte). Absent = prog propre (le monde existant, byte-identique).
   * T7.f.3 : porté AUSSI par les canaux 12/13 (rotate/scale de conteneur — affine-VS) : le
   * pack en dérive P (pivot `at` du groupe fromOp, ou centre-feuille) et le SPLIT du fold
   * groupFx (rot transporté ⇒ fold au bake pk [résidu statique/côté a] ; scale transporté ⇒
   * fold neutralisé 1 — le facteur vit ENTIER au slot ; refusé ⇒ re-fold genBase). */
  fromOp?: number;
  /** T7.j.3 — anim-de-when : direction du GATE alpha 0/1 (`'>'` = visible quand curve > K,
   * `'<'` = visible quand curve < K ; K = prog.k = le SEUIL NORMALISÉ [seuil/gain-du-gen],
   * jamais une amplitude). Présent ⟺ ce prog est LE gate d'un `when` pur « gen cmp const »
   * (la forme-signe mod '-' — whenGateProg) : le pack SAUTE le hide pack-time (whenGated),
   * pose les bits sel 14/15 (SEL_WHENGATE/SEL_GATEDIR) à l'attache et n'arme NI bake NI
   * fold alpha (le when n'est pas une prop — packScene skippe l'armement). Absent (défaut)
   * = transport normal (le monde existant, byte-identique). */
  gate?: '>' | '<';
  /** T7.j.4-text — le MIX size-de-texte (la 7e vive) : présent ⟺ ce prog ch13 est le
   * scale-affine de FEUILLE d'un nœud text piloté par sa prop `size` (jamais un conteneur
   * — fromOp reste absent). Valeur = M = la PLUS GRANDE taille de la trajectoire en px
   * (bake-max : max(a, b) d'une finie) — le pack CUIT les glyphes à M en vol ⇒
   * s(t) = size(t)/M ≤ 1 : MINIFICATION (un SDF minifié est NET dans les 2 directions ;
   * l'agrandissement floute). k et baseA sont déjà NORMALISÉS par M à l'extraction
   * (k = K/M, baseA = a/M ∈ [0,1] — unorm16-représentable) : le slot rend
   * s(t) = baseA + k·c EXACT ; la base route vers animMeta.w (lane FILL .x, LIBRE sur
   * tex : KCH.tex n'a ni ch8 ni ch10) via SEL_AUXBASE à l'attache. Au settle (u ≥ 1) le
   * settle-rebake EXISTANT recuit à la taille finale NATIVE (slot éteint, parent absent —
   * byte-id à un texte statique à la taille finale). Absent = le monde existant. */
  sizeBake?: number;
}

export interface NodeAnim {
  progs: AnimProg[];
  /** props porteuses d'un gen temporel SANS programme extrait (pattern non reconnu,
   * K per-instance, opacité hors P1/P3…) — restées à BASE, comptées jamais tues. */
  dropped: number;
  /** spread de stagger hérité (0 = aucun) — l'horloge per-instance de columnProgress. */
  spread: number;
}

/** T6R.c c2.b — volet ANIM du prédicat de batch éphémère (SOURCE UNIQUE : la
 * dé-classification alphaOnly du compile [draw-list] et le merge du pack [scene-pack]
 * jugent au MÊME endroit). Un nœud éphémère batché porte son horloge per-instance
 * au kernel (a_t0, variantes EphA) : seules les courbes FINIES pures y sont
 * transportables — `kind === fin` exclut d'un trait spring (état runtime per-genRef,
 * pas per-rangée), hold (settleZero : pas de marque de settle) et les périodiques
 * (le wrap CPU de φ est per-draw, impossible per-instance) ; `ease !== pre` exclut
 * le pré-ease CPU (scalaire per-draw, inapplicable à N horloges). Les nœuds refusés
 * restent per-row (le monde solo T5 — exact, juste pas batché).
 * T7.f.2 : un prog HÉRITÉ (fromOp — opacity de conteneur) refuse AUSSI le batch : la voie
 * batchée settle-marque ses refs SANS consulter settleZero (scene-overlay, batchRefs) — or le
 * slot hérité ne doit JAMAIS settle-marquer (il TIENT c(u ≥ 1) = 1 au fil = le settle exact,
 * et groupFx skippe son fold tant qu'il est armé). Solo, chaque instance fade depuis SA
 * naissance (t0 = bornMs) — exact, juste pas batché (le refus établi de ce prédicat). */
export const ephBatchAnimOK = (na: NodeAnim | null | undefined): boolean =>
  na == null || na.progs.every((pr) => pr.kind === ANIM_KIND.fin && pr.ease !== ANIM_EASE.pre && pr.fromOp === undefined);

const isNum = (v: DrawPV): v is { r: 'num'; v: number } => v.r === 'num';

/** valeur const d'un PV scalaire simple (num / neg(num)) — null sinon. */
function constOf(v: DrawPV): number | null {
  if (isNum(v)) return v.v;
  if (v.r === 'neg' && isNum(v.a)) return -v.a.v;
  return null;
}

/** durée const en ms d'un PV (dur seul — les Span/bars ne cadencent pas la strate-b). */
function durOf(v: DrawPV | undefined): number | null {
  return v && v.r === 'dur' && Number.isFinite(v.ms) && v.ms > 0 ? v.ms : null;
}

/** le sous-arbre porte-t-il une feuille de gen TEMPOREL ou VIF ? (time-free = faux
 * partout). T7.j.1 : l'UNION TIME_GENS ∪ LIVE_GENS — now/rand/pick sont extraits en
 * progs vifs par le MÊME pipeline (matchTimeTerm/progOf). */
export function pvHasTimeGen(v: DrawPV): boolean {
  switch (v.r) {
    case 'gen': return TIME_GENS.has(v.g) || LIVE_GENS.has(v.g) || v.args.some(pvHasTimeGen);
    case 'fmt': return v.args.some(pvHasTimeGen);
    case 'mod': case 'pair': return pvHasTimeGen(v.a) || pvHasTimeGen(v.b);
    case 'neg': return pvHasTimeGen(v.a);
    case 'anchor': return pvHasTimeGen(v.base);
    case 'coord': return (v.x !== null && pvHasTimeGen(v.x)) || pvHasTimeGen(v.y);
    case 'per': return v.vals.some(pvHasTimeGen);
    default: return false;
  }
}

/** motif reconnu : le gen temporel + le gain K du chemin (design §5 — P1 gen nu ;
 * P2 A ± G [A time-free, per-barre légal] ; P3 K·G [K const] ; P4 A ± K·G ; neg ;
 * anchor transparent). null = pattern hors v1 (⇒ BASE). */
function matchTimeTerm(v: DrawPV, depth = 0): { gen: DrawPV & { r: 'gen' }; k: number } | null {
  if (depth > 32) return null;
  switch (v.r) {
    case 'gen':
      if (!TIME_GENS.has(v.g) && !LIVE_GENS.has(v.g)) return null; // T7.j.1 : les vifs matchent aussi (même pattern K·G)
      if (v.args.some(pvHasTimeGen)) return null; // gen(gen temporel) niché = hors v1
      return { gen: v, k: 1 };
    case 'neg': {
      const m = matchTimeTerm(v.a, depth + 1);
      return m ? { gen: m.gen, k: -m.k } : null;
    }
    case 'anchor': return matchTimeTerm(v.base, depth + 1); // ±Npx const : transparent
    case 'mod': {
      if (v.op === '+' || v.op === '-') {
        const aT = pvHasTimeGen(v.a);
        const bT = pvHasTimeGen(v.b);
        if (aT === bT) return null; // deux gens (ou zéro) = hors v1
        const m = matchTimeTerm(aT ? v.a : v.b, depth + 1);
        if (!m) return null;
        const sign = v.op === '-' && bT ? -1 : 1; // A − G inverse ; G − A garde le signe de G
        return { gen: m.gen, k: m.k * sign };
      }
      if (v.op === '*') {
        const aC = constOf(v.a);
        const bC = constOf(v.b);
        if (aC !== null && pvHasTimeGen(v.b)) {
          const m = matchTimeTerm(v.b, depth + 1);
          return m ? { gen: m.gen, k: m.k * aC } : null;
        }
        if (bC !== null && pvHasTimeGen(v.a)) {
          const m = matchTimeTerm(v.a, depth + 1);
          return m ? { gen: m.gen, k: m.k * bC } : null;
        }
        return null;
      }
      return null; // / et % : hors v1
    }
    default: return null;
  }
}

/** l'ease d'un tween-gen ({p:'gen'} 0-arg ou appliquée à args const — l'encodage V0). */
function easeOf(v: DrawPV | undefined): { ease: number; name: string | null; args: number[] } {
  if (!v || v.r !== 'gen') return { ease: ANIM_EASE.smooth, name: null, args: [] };
  const args = v.args.map(constOf);
  if (args.some((x) => x === null)) return { ease: ANIM_EASE.pre, name: v.g, args: [] };
  const nums = args as number[];
  if (nums.length === 0) {
    if (v.g === 'linear') return { ease: ANIM_EASE.linear, name: null, args: [] };
    if (v.g === 'inOutCubic') return { ease: ANIM_EASE.inOutCubic, name: null, args: [] };
    if (v.g === 'outBack') return { ease: ANIM_EASE.outBack, name: null, args: [] };
  }
  return { ease: ANIM_EASE.pre, name: v.g, args: nums }; // cubicBezier/springCurve/outBack(s)
}

/** programme d'un gen temporel reconnu (K composé du chemin) — null = args hors v1
 * (pair non-const, amp feed…) ⇒ BASE. */
function progOf(prop: string, ch: number, gen: DrawPV & { r: 'gen' }, k: number): AnimProg | null {
  const base = { prop, ch, easeName: null as string | null, easeArgs: [] as number[], settleZero: false, needsRuntime: false, dataUnit: 0 as 0 | 1 | 2, baseA: null as number | null, genRef: gen as DrawPV };
  switch (gen.g) {
    case 'ramp': {
      const ms = durOf(gen.args[0]) ?? RAMP_MS;
      return { ...base, kind: ANIM_KIND.fin, ease: ANIM_EASE.linear, k, ms, fin: true };
    }
    case 'sweep': case 'tween': {
      const pair = gen.args[0];
      if (!pair || pair.r !== 'pair') return null;
      const a = constOf(pair.a);
      const b = constOf(pair.b);
      if (a === null || b === null) return null; // pair de feeds = per-instance (registre)
      const ms = durOf(gen.args[1]) ?? RAMP_MS;
      const ez = gen.g === 'tween' ? easeOf(gen.args[2]) : { ease: ANIM_EASE.smooth, name: null, args: [] as number[] };
      // d4 — canal ALPHA : le départ a voyage en TERME DE BASE (animMeta.z) : animA =
      // clamp(k·a + k·(b−a)·c) — à u=1 exactement k·b (la continuité du settle-refold).
      // T7.e (dernier volet) — canaux MIX (8/9) : le facteur t d'un `sweep-du-t-de-mix` porte
      // AUSSI une base k·a (mix(a,b,sweep(0.2,0.8)) : t va de 0,2 à 0,8, pas 0→0,6). BYTE-ID :
      // ramp/throb/wave ne descendent pas dans ce case sweep/tween ; sweep(0→1) donne k·0 = 0
      // (pas d'aux), le pack ne pose la base aux QUE si baseA ≠ 0 (voir SEL_AUXBASE).
      return { ...base, kind: ANIM_KIND.fin, ease: ez.ease, easeName: ez.name, easeArgs: ez.args, k: k * (b - a), ms, fin: true, baseA: (ch === ANIM_CH.alpha || ch === ANIM_CH.alphaFillLeg || ch === ANIM_CH.alphaStrokeLeg || ch === ANIM_CH.mixFill || ch === ANIM_CH.mixStroke) ? k * a : null };
    }
    case 'throb': {
      const secs = gen.args[0] ? constOf(gen.args[0]) : null;
      const ms = secs !== null && secs > 0 ? secs * 1000 : THROB_S * 1000;
      return { ...base, kind: ANIM_KIND.throb, ease: ANIM_EASE.linear, k, ms, fin: false };
    }
    case 'wave': {
      const kindArg = gen.args[0];
      if (!kindArg || kindArg.r !== 'gen') return null; // la ré-encodée T5.a (token = legacy forgé)
      const wk = kindArg.g === 'sin' ? ANIM_KIND.sin : kindArg.g === 'tri' ? ANIM_KIND.tri : kindArg.g === 'saw' ? ANIM_KIND.saw : null;
      if (wk === null) return null;
      const ms = durOf(gen.args[2]);
      if (ms === null) return null;
      const ampArg = gen.args[1];
      const ampC = ampArg ? constOf(ampArg) : null;
      if (ampC !== null) return { ...base, kind: wk, ease: ANIM_EASE.linear, k: k * ampC, ms, fin: false }; // amplitude CONST repliée dans K (chemin historique)
      // T7.d #10 — amp:feed (v1 = `wave` SEULE ; throb/spring/tween = registre, K rejoint matchTimeTerm) :
      // l'amplitude est une COLONNE per-instance ({r:'col'} — feed ou dérivée). K reste amp-LIBRE (l'amplitude
      // chevauche i_amp au kernel, gate bit sel 12) ; ampRef porte la colonne, le pack la résout per-instance
      // (scalarAt) au stream shape/seg. Un amp ni const ni colonne (mod/pair/provider…) = hors v1 ⇒ BASE.
      if (ampArg && ampArg.r === 'col') return { ...base, kind: wk, ease: ANIM_EASE.linear, k, ms, fin: false, ampFeed: true, ampRef: ampArg };
      return null;
    }
    case 'spring': {
      const stiff = gen.args[1] ? constOf(gen.args[1]) : null;
      const ms = stiff !== null && stiff > 0 ? SPRING_MS / stiff : SPRING_MS;
      return { ...base, kind: ANIM_KIND.spring, ease: ANIM_EASE.linear, k, ms, fin: true, needsRuntime: true };
    }
    case 'hold': {
      const v = constOf(gen.args[0] ?? { r: 'na' });
      const ms = durOf(gen.args[1]);
      if (v === null || ms === null) return null; // hold(feed/couleur) = base (registre)
      return { ...base, kind: ANIM_KIND.hold, ease: ANIM_EASE.linear, k: k * v, ms, fin: true, settleZero: true };
    }
    case 'noise': {
      const s = gen.args[0] ? constOf(gen.args[0]) : 1;
      const vel = gen.args[1] ? constOf(gen.args[1]) : 1;
      if (s === null || vel === null || !(vel > 0)) return null;
      return { ...base, kind: ANIM_KIND.noise, ease: ANIM_EASE.linear, k: k * s, ms: NOISE_MS / vel, fin: false };
    }
    // T7.j.1 — signaux VIFS (LIVE_GENS) : jamais finis (fin false ⇒ jamais de settle,
    // needsFrames permanent via animLive), ms = 0 (aucune période — l'overlay dérive le
    // clock par KIND : now = secondes wrappées NOW_WRAP, rand = ms brutes [⊕ seed],
    // pick = clock 0 inerte [la sélection vit dans K]).
    // genBase(now/rand/pick) RESTE 0 (défaut scene-pack) — repos/replay/oracle inchangés.
    case 'now': return { ...base, kind: ANIM_KIND.now, ease: ANIM_EASE.linear, k, ms: 0, fin: false };
    case 'rand': {
      const seedArg = gen.args[0];
      const seed = seedArg !== undefined ? constOf(seedArg) : null;
      if (seedArg !== undefined && seed === null) return null; // seed non-const (feed/gen…) : hors v1 ⇒ BASE compté
      const p: AnimProg = { ...base, kind: ANIM_KIND.rand, ease: ANIM_EASE.linear, k, ms: 0, fin: false };
      if (seed !== null) p.seed = seed | 0; // i32 (le ^ CPU et le hash WGSL vivent en i32)
      return p;
    }
    case 'pick': {
      // T7.j.1b — pick([...]) : sélection DISCRÈTE per-frame parmi N args const (déroulés
      // canvas rest-scalar). Ne rentre PAS dans K·c(clock) pour N > 2 (le slot n'a pas de
      // place pour le tableau des valeurs) ⇒ CPU per-frame value-write : kind pick rend 1
      // (const), l'overlay écrit K = k·args[idx] chaque frame (hash ⌊nowMs⌋ — flicker
      // synchronisé v1, pas de rate ; per-instance/cadencé/per-prog = registre). Args
      // const SEULS (bornes v1) : un arg feed/dynamique (`pick([close, open])` — per-
      // barre×per-frame, registre) ou N = 0 (schéma min 0 — rien à sélectionner) ⇒ BASE
      // compté, jamais silencieux (le drop-compté d'avant j.1b pour ces formes).
      if (gen.args.length === 0) return null;
      const vals: number[] = [];
      for (const a of gen.args) {
        const c = constOf(a);
        if (c === null) return null; // arg non-const : hors v1 ⇒ BASE compté
        vals.push(c);
      }
      return { ...base, kind: ANIM_KIND.pick, ease: ANIM_EASE.linear, k, ms: 0, fin: false, pickArgs: vals };
    }
    default: return null;
  }
}

/** canal logique d'une prop scalaire animable (v1 — design §4/§5) ; null = prop sans
 * canal (paint/content/z/life/blend/key/when : jamais animée par le quartet). */
function chOfProp(prop: string): number | null {
  switch (prop) {
    case 'opacity': return ANIM_CH.alpha;
    case 'size': case 'r': return ANIM_CH.half;
    case 'w': return ANIM_CH.halfX;
    case 'h': return ANIM_CH.halfY;
    case 'rotate': return ANIM_CH.rot;
    case 'width': return ANIM_CH.segW;
    case 'glow': return ANIM_CH.glow; // T7.j.4 — le champ INERTE devient LE driver du halo (canal 14 : `glow: 0.5` = base packée parent.w ; `glow: throb()` = halo pulsé — P1-P4 additifs, le patron half/rot)
    default: return null;
  }
}

/** T7.e #8 — programme d'un gen de PEINTURE `mix(A, B, courbe)` sur fill/stroke/color
 * (canaux mixFill 8 / mixStroke 9 — `color` = stroke-like). SOURCE UNIQUE de
 * l'ACCEPTATION : l'extraction (ci-dessous) ET le pack (scene-pack, la photographie du
 * repos du paint) appellent CE prédicat — jamais deux jugements qui divergent.
 * null = « pas de mix » (BASE) :
 *   · A ou B pas une COULEUR de forme (color/token) — forge admise au validateur
 *     (const-at-paint-root) : totalité, jamais un u32 garbage lu comme couleur ;
 *   · courbe sans gen temporel (t const/donnée : la couleur FOLD — jamais un canal) ;
 *   · courbe hors-pattern v1 (matchTimeTerm/progOf null) ;
 *   · spring (needsRuntime : K = (to−from) scalaire runtime, pas un facteur [0,1]) et
 *     amp:feed (i_amp per-instance — animMix est per-draw) : hors v1 mix → BASE compté. */
export function mixPaintProg(prop: string, v: DrawPV): AnimProg | null {
  if (v.r !== 'gen' || v.g !== 'mix') return null;
  const a = v.args[0];
  const b = v.args[1];
  const curve = v.args[2];
  const isColor = (c: DrawPV | undefined): boolean => c !== undefined && (c.r === 'color' || c.r === 'token');
  if (!isColor(a) || !isColor(b)) return null;
  if (!curve || !pvHasTimeGen(curve)) return null;
  const m = matchTimeTerm(curve);
  if (!m) return null;
  const ch = prop === 'fill' ? ANIM_CH.mixFill : ANIM_CH.mixStroke;
  const p = progOf(prop, ch, m.gen, m.k);
  if (!p || p.needsRuntime || p.ampFeed === true) return null;
  p.mixB = b;
  return p;
}

/** T7.e #9 — programme d'un gen de PEINTURE `fade(A, courbe)` sur fill/stroke/color
 * (canaux alphaFillLeg 10 / alphaStrokeLeg 11 — `color` = stroke-like, le PACK résout
 * le leg au baking comme le mix). MIROIR de mixPaintProg (SOURCE UNIQUE d'acceptation —
 * l'extraction seule l'appelle : le paint n'a AUCUNE photographie à en dériver, la loi
 * paintAt du fade est UNIFORME A@255). null = « pas de fade » (BASE) :
 *   · A pas une COULEUR de forme (color/token) — totalité (paintAt rend na) ;
 *   · courbe sans gen temporel (fade(A, const) ne descend JAMAIS ici : le lang le fold
 *     en withAlpha plan-données) ou hors-pattern v1 (matchTimeTerm/progOf null) ;
 *   · spring (needsRuntime) et amp:feed (i_amp per-instance — animAlphaLeg est
 *     per-draw) : hors v1 fade → BASE compté.
 * #9-out : sweep/tween SONT admis (fade-OUT `sweep(1 → 0)`, toute paire α → β). Le canal
 * per-jambe porte désormais un TERME DE BASE k·a (progOf, baseA étendu aux canaux 10/11) :
 * comme une jambe est mix XOR fade, l'emplacement colorB #8 (p0.z fill / p0.w stroke) est
 * LIBRE quand elle fade et transporte la base en BITS f32 (scene-pack : mixB = f32bits(base)
 * SSI baseA ≠ null — le fade-in base-0 ne touche RIEN, byte-identique). WGSL animAlphaLeg :
 * clamp(base + K·c) — à u=1 exactement k·b (la continuité du settle-refold, miroir de ch0). */
/** T7.e (dernier volet) — le CŒUR courbe→prog d'un fade, EXTRAIT de fadePaintProg (le bloc
 * pvHasTimeGen/matchTimeTerm/progOf/rejet-runtime) SANS le gate `isColor(A)`. Réutilisé tel
 * quel par fadePaintProg (fade PLAIN) ET nestedFadeMix (le fade d'un fade(mix), dont l'opérande
 * A est un gen mix — pas une couleur). ch = alphaFillLeg (fill) / alphaStrokeLeg (color/stroke). */
function fadeCurveProg(prop: string, curve: DrawPV | undefined): AnimProg | null {
  if (!curve || !pvHasTimeGen(curve)) return null;
  const m = matchTimeTerm(curve);
  if (!m) return null;
  const ch = prop === 'fill' ? ANIM_CH.alphaFillLeg : ANIM_CH.alphaStrokeLeg;
  const p = progOf(prop, ch, m.gen, m.k);
  if (!p || p.needsRuntime || p.ampFeed === true) return null; // #9-out : sweep/tween admis (base per-jambe portée par p0.z/w) ; spring/amp:feed restent hors v1
  return p;
}

export function fadePaintProg(prop: string, v: DrawPV): AnimProg | null {
  if (v.r !== 'gen' || v.g !== 'fade') return null;
  const isColor = (c: DrawPV | undefined): boolean => c !== undefined && (c.r === 'color' || c.r === 'token');
  if (!isColor(v.args[0])) return null; // fade PLAIN : A est une COULEUR de forme (le fade(mix(...)) passe, lui, par nestedFadeMix)
  return fadeCurveProg(prop, v.args[1]); // comportement IDENTIQUE au fade plain (le refactor est pur)
}

/** T7.e (dernier volet) — `fade(mix(A, B, courbe_t), courbe_α)` NICHÉ : une peinture qui MIXE la
 * couleur ET FADE l'alpha (fill: fade(mix(up, down, throb()), ramp())). DEUX progs sur la MÊME
 * jambe : le mix (ch 8/9, colorB → p0.z/w, baseA = t-base) + le fade (ch 10/11, baseA = α-base).
 * Le pack redirige la base du FADE vers animMeta.w (bit SEL_AUXBASE) car p0.z/w tient le colorB.
 *
 * FILTRE DU TRIPLE (dégradation gracieuse COMPTÉE, jamais silencieuse) : `fade(mix(a, b, sweep(0.2,
 * 0.8)), ramp())` exigerait DEUX bases sur UNE jambe (le t-base du mix PARTIEL ET l'α-base du fade)
 * — impossible dans une seule moitié d'animMeta.w. On le REJETTE (mix interne partiel ⇒ null) : le
 * tout retombe en amont (le dispatch) au chemin BASE-compté (paintAt photographie la couleur
 * mixée-settle @ alpha faded, drop.n++). Post-filtre, une jambe n'a JAMAIS 2 bases ⇒ le pack n'a
 * AUCUNE logique de contention. Rend donc le mix PLEIN (baseA 0/null) ⊗ fade UNIQUEMENT. */
export function nestedFadeMix(prop: string, v: DrawPV): { mix: AnimProg; fade: AnimProg } | null {
  if (v.r !== 'gen' || v.g !== 'fade') return null;
  const inner = v.args[0];
  if (!inner || inner.r !== 'gen' || inner.g !== 'mix') return null; // seul fade(mix(...))
  const mix = mixPaintProg(prop, inner); // ch 8/9, mixB = B interne, baseA = t-base (progOf sweep/tween)
  if (!mix) return null; // mix interne inacceptable (forme hors v1) ⇒ base-compté en amont
  if (mix.baseA !== null && mix.baseA !== 0) return null; // TRIPLE (mix PARTIEL) ⇒ base-compté (voir doc)
  const fade = fadeCurveProg(prop, v.args[1]); // ch 10/11, baseA = α-base
  if (!fade) return null;
  return { mix, fade };
}

/** extrait le programme d'UNE prop (ou composante de coord) — met à jour dropped. */
function extractProp(prop: string, ch: number, v: DrawPV, out: AnimProg[], drop: { n: number }, alphaStrict: boolean, dataUnit: 0 | 1 | 2 = 0): void {
  if (!pvHasTimeGen(v)) return;
  const m = matchTimeTerm(v);
  if (!m) { drop.n++; return; }
  // opacité : P1/P3 SEULS (le canal est MULTIPLICATIF — un additif A ± G n'a pas de
  // forme uniforme quand A est per-instance foldé aux couleurs ; design §5)
  if (alphaStrict) {
    const root = v.r === 'gen' ? v : v.r === 'mod' && v.op === '*' ? v : null;
    if (!root) { drop.n++; return; }
    // T6R.d d4 (lève le refus B10 de la purge r3 T5.c) : le transport alpha porte
    // désormais un TERME DE BASE (animA = clamp(animMeta.z + K·c) — scene.wgsl) :
    // sweep/tween a→b ⇒ base k·a const ; spring ⇒ base k·from RUNTIME (overlay).
    // Le reste d'alphaStrict (racine gen | const·gen — P1/P3) reste la loi.
  }
  const p = progOf(prop, ch, m.gen, m.k);
  if (!p) { drop.n++; return; }
  p.dataUnit = dataUnit;
  out.push(p);
}

/** T7.j.2 — NAISSANCE bare-pair : une paire NUE `r: 6->24` ({r:'pair'} DIRECT comme valeur
 * de prop, SANS gen enveloppant) sur un canal PROP-ANIMABLE SCALAIRE émet un programme
 * sweep(a→b) IMPLICITE (kind fin, ease smooth, durée RAMP_MS — les défauts EXACTS du sweep
 * authoré sans dur/ease) au lieu de dropper à BASE : l'entrée à la première apparition.
 * genRef = LE PV pair lui-même — la machinerie sweep EXISTANTE fait le reste : le pack EN
 * VOL bake côté a (pk.bake, case 'pair' de scalarAt — LE byte-flip du volet), le slot fin
 * porte K = b−a, au settle → rebake côté b (case 'pair' historique : byte-identique au
 * repos post-settle ; l'évaluateur d'actions scene-events:506 settle b AUSSI — convergent).
 * Direction a→b PRÉSERVÉE (draw.test « la pair nue garde sa direction »). SCOPE (borne
 * owner) : le CALLER discrimine par canal (chOfProp non-null — r/size/w/h/opacity/rotate/
 * width) ⇒ les segments 2-points (`at: p0->p1`), les paires de PEINTURE (fill/stroke/color
 * — le `->` de colorMix) et `per` restent BASE, INCHANGÉS. Ici : a ET b const SEULS
 * (constOf — num/neg(num)) ; un côté porteur de temps ou non-const (feed/col/mod…) rend
 * null ⇒ le chemin BASE existant (compté ssi porteur de temps — registre). baseA : canal
 * ALPHA seul (a — le miroir progOf sweep/tween à k = 1 ; les canaux paint 8-11 sont
 * INATTEIGNABLES ici, chOfProp ne les rend jamais). Opacité : équivalent P1 (la paire est
 * LA racine — colors foldées à 1 en vol, animA = clamp(a + (b−a)·c), la loi d4). */
function barePairProg(prop: string, ch: number, v: DrawPV & { r: 'pair' }): AnimProg | null {
  const a = constOf(v.a);
  const b = constOf(v.b);
  // constOf non-null (num | neg(num)) ⟹ le côté est time-free : le gate const SUBSUME le
  // gate time-gen (un gen/mod n'est jamais const) — côté feed/col/time-gen ⇒ null ⇒ BASE
  // (compté au caller ssi porteur de temps — le drop existant, registre).
  if (a === null || b === null) return null;
  return {
    prop, ch, kind: ANIM_KIND.fin, ease: ANIM_EASE.smooth, easeName: null, easeArgs: [],
    k: b - a, ms: RAMP_MS, fin: true, settleZero: false, needsRuntime: false,
    dataUnit: 0, baseA: ch === ANIM_CH.alpha ? a : null, genRef: v,
  };
}

/** T7.j.4-text — le prog d'une anim de `size` sur un nœud TEXT : routée vers le
 * scale-affine ch13 (containerAffine — le VS scale les quads de glyphes EN BLOC autour
 * de P = l'ANCRE du texte, positions ET tailles ensemble ⇒ kerning intact) au lieu du
 * ch1 que KCH.tex refuse (glyphes figés — l'ancien monde drop-comptait). LE MIX owner :
 * bake à M = max(a, b) (minify au vol — net les 2 sens) + settle-rebake NATIF au repos.
 * V1 = FINIES pures à bornes CONST de racine P1/P3 (sweep/tween/ramp — la paire nue
 * T7.j.2 via le caller) : bakeVal = m.k·a est const à l'extraction ⇒ M, k = K/M et
 * baseA = a/M se normalisent ICI (le slot rend s(t) = baseA + k·c = size(t)/M EXACT —
 * la base voyage en animMeta.w.x, bit SEL_AUXBASE posé à l'attache).
 * null ⇒ le caller retombe au monde d'avant EXACT (prog ch1 → drop-compté à l'attache,
 * jamais silencieux) :
 *   · P2/P4 (A ± G — bakeVal non-const à l'extraction : le résidu vit au pack) ;
 *   · spring (needsRuntime — base runtime per-frame sans lane), hold (settleZero — pas
 *     de settle), périodiques (jamais de settle — le « repos » du MIX n'existe pas),
 *     vifs (now non-borné), amp:feed (containerAffine ne lit pas i_amp) : le gate
 *     `kind === fin` les couvre TOUS d'un trait ;
 *   · bornes NÉGATIVES (a < 0 ou b < 0 : un s < 0 miroirerait les glyphes) ou
 *     trajectoire dégénérée/non-finie (M ≤ 0, ±Inf). */
function textSizeProg(v: DrawPV): AnimProg | null {
  let p: AnimProg | null;
  let bakeVal: number | null;
  if (v.r === 'pair') {
    p = barePairProg('size', ANIM_CH.containerScale, v); // la naissance T7.j.2, routée ch13 (baseA reste null — canal ≠ alpha)
    bakeVal = p === null ? null : constOf(v.a);
  } else {
    if (!pvHasTimeGen(v)) return null;
    if (!(v.r === 'gen' || (v.r === 'mod' && v.op === '*'))) return null; // P1/P3 seuls — bakeVal const extractible
    const m = matchTimeTerm(v);
    if (!m) return null;
    p = progOf('size', ANIM_CH.containerScale, m.gen, m.k);
    if (p === null || p.kind !== ANIM_KIND.fin) return null; // finies pures (ramp/sweep/tween)
    if (m.gen.g === 'sweep' || m.gen.g === 'tween') {
      const pair = m.gen.args[0];
      const a0 = pair !== undefined && pair.r === 'pair' ? constOf(pair.a) : null;
      bakeVal = a0 === null ? null : m.k * a0; // côté a AU NIVEAU PV (P3 : k_path·a — le miroir du bake pack)
    } else bakeVal = 0; // ramp : départ 0
  }
  if (p === null || bakeVal === null || !(bakeVal >= 0) || !(bakeVal + p.k >= 0)) return null;
  const M = bakeVal + Math.max(0, p.k); // = max(a, b) — la PLUS GRANDE taille de la trajectoire (bake-max)
  if (!(M > 0) || !Number.isFinite(M)) return null; // dégénérée (0→0) / non-finie
  p.k /= M;
  p.baseA = bakeVal / M; // ∈ [0,1] par construction (0 ≤ a ≤ M)
  p.sizeBake = M;
  return p;
}

/** spread de stagger d'un nœud group/repeat (props.stagger — drapeau 1 = défaut ;
 * scalaire const = spread custom clampé). null = pas de stagger. `dropped` : un stagger
 * NON-CONST (throb()… — cosmétique, donc pas bloqué par la table statique qui ne vise
 * que le per-barre) est IGNORÉ mais COMPTÉ (INFO A r1 : jamais un silencieux). */
function staggerOf(nd: DrawNode, drop: { n: number }): number | null {
  const s = nd.props.stagger;
  if (!s) return null;
  const c = constOf(s);
  if (c === null) { drop.n++; return null; } // non-const : ignoré-compté (la cadence est un méta const)
  if (c === 1) return STAGGER_SPREAD; // le drapeau nu (lowering : const 1)
  return c > 0 ? Math.min(c, STAGGER_MAX) : null;
}

/** T7.f.2 (#7 opacity) — le prog d'une opacity de CONTENEUR transportable par fan-out ch0 :
 * hérité par CHAQUE feuille descendante, il module l'alpha du groupe ENTIER au kernel
 * (`animAlpha` compose déjà N slots ch0 multiplicativement : feuille × conteneur(s) —
 * ZÉRO extension struct/WGSL). MÊME chemin que l'opacity d'une feuille : alphaStrict
 * (P1 gen nu | P3 const·gen — le canal est MULTIPLICATIF) + matchTimeTerm + progOf(ch 0).
 * REFUS (null ⇒ le conteneur reste drop-compté + foldé genBase — l'ancien monde exact) :
 *   · spring (needsRuntime) : état runtime per-genRef PARTAGÉ par N feuilles + base fa[14]
 *     RUNTIME per-frame (scene-overlay:477) qui polluerait le terme de base PARTAGÉ
 *     animMeta.z des autres slots ch0 du draw ;
 *   · amp:feed : l'unique colonne i_amp d'un draw (ampRef0) serait détournée par un
 *     ampRef hérité — hors v1 (registre).
 * settleZero = true : le slot hérité ne settle-marque JAMAIS (scene-overlay:510) — une
 * finie TIENT c(u ≥ 1) = 1 EXACT au fil ⇒ clamp(baseA + K·1) = k·b pour toujours (LE
 * settle, sans re-fold groupFx ni bookkeeping per-rangée cross-feuilles) ; les périodiques
 * ne settlent pas. Le pack NU (pas d'animCtx) fold genBase via groupFx — nu ≡ photographie
 * du settle, la loi existante. */
function containerOpacityProg(v: DrawPV): AnimProg | null {
  if (!pvHasTimeGen(v)) return null;
  if (!(v.r === 'gen' || (v.r === 'mod' && v.op === '*'))) return null; // alphaStrict — le miroir extractProp ch0 (P1/P3 seuls)
  const m = matchTimeTerm(v);
  if (!m) return null;
  const p = progOf('opacity', ANIM_CH.alpha, m.gen, m.k);
  if (!p || p.needsRuntime || p.ampFeed === true) return null;
  p.settleZero = true;
  return p;
}

/** T7.f.3 (#7 rotate) — le prog d'un rotate de CONTENEUR transportable par l'affine-VS
 * (canal 12, ADDITIF : θ = Σ K·c au kernel — le miroir de la loi rotI). P1-P4 ADMIS
 * (canal additif — le residu STATIQUE d'un P2/P4 et le côté a d'un sweep/tween FOLDENT
 * via le bake pk armé de groupFx [scalarAt évalue le gen à son zéro : fin → côté a,
 * périodiques → 0] : peint = foldé(bake) + K·c, l'invariant du transport). REFUS (null ⇒
 * drop-compté, l'ancien monde exact — miroir containerOpacityProg) : spring (needsRuntime
 * — état runtime per-genRef partagé par N feuilles) ; amp:feed (l'unique i_amp du draw
 * serait détourné — et containerAffine ne lit pas iAmp). settleZero = true : le slot
 * hérité ne settle-marque JAMAIS (une finie TIENT c(u ≥ 1) = 1 au fil = LE settle —
 * θ = K pour toujours, le fold reste au bake ; miroir exact f.2). */
function containerRotProg(v: DrawPV): AnimProg | null {
  if (!pvHasTimeGen(v)) return null;
  const m = matchTimeTerm(v);
  if (!m) return null;
  const p = progOf('rotate', ANIM_CH.containerRot, m.gen, m.k);
  if (!p || p.needsRuntime || p.ampFeed === true) return null;
  p.settleZero = true;
  return p;
}

/** T7.f.3 (#7 scale) — le prog d'un scale de CONTENEUR transportable par l'affine-VS
 * (canal 13, MULTIPLICATIF : s = Π (K·c) au kernel — le miroir de la loi scaleI). Le
 * fold groupFx du transporté est NEUTRALISÉ à 1 (un canal multiplicatif ne peut pas
 * folder le bake zéroé : sizes × 0 = collapse) ⇒ le facteur GPU doit valoir la PV
 * ENTIÈRE = K·c(t) EXACT, sans terme de base. D'où le STRICT (le miroir alphaStrict,
 * même raison multiplicative) : racine gen | const·gen (P1/P3) SEULS, et sweep/tween
 * REFUSÉS si le côté a ≠ 0 (leur valeur a + (b−a)·c exigerait une base per-slot — pas
 * de lane en v1 [parent.zw reste flags/spare] ; sweep(0→b) passe : K·c = b·c EXACT).
 * spring/amp:feed refusés (miroir). settleZero = true (le settle au fil : s = K). */
function containerScaleProg(v: DrawPV): AnimProg | null {
  if (!pvHasTimeGen(v)) return null;
  if (!(v.r === 'gen' || (v.r === 'mod' && v.op === '*'))) return null; // strict multiplicatif (P1/P3) — un P2/P4 additif ne se produit pas en facteurs
  const m = matchTimeTerm(v);
  if (!m) return null;
  if (m.gen.g === 'sweep' || m.gen.g === 'tween') {
    const pair = m.gen.args[0];
    const a = pair && pair.r === 'pair' ? constOf(pair.a) : null;
    if (a !== 0) return null; // côté a ≠ 0 (ou non-const) : facteur ≠ K·c ⇒ hors v1 (compté)
  }
  const p = progOf('scale', ANIM_CH.containerScale, m.gen, m.k);
  if (!p || p.needsRuntime || p.ampFeed === true) return null;
  p.settleZero = true;
  return p;
}

/** T7.j.3 — anim-de-when : le prog ALPHA-GATE d'un `when` pur « gen cmp const ». La COMPARAISON
 * n'a AUCUN shape PV (mod op ∈ {+,−,×,÷,%} — le validateur de plan rejette tout autre op ; le
 * lang unsup `>` strate-b et l'infer exige un SIGNAL en position when) : LA forme représentable
 * au plan est la FORME-SIGNE arithmétique `mod('-')` — `gen − K` ⟺ `gen > K` (visible quand la
 * courbe dépasse K), `K − gen` ⟺ `gen < K`. Un côté = UN gen temporel/vif NU (args time-free),
 * l'autre = const (num | neg(num)). Le gain PROPRE du gen (amp de wave / s de noise, plié dans
 * k par progOf) se NORMALISE dans le seuil : valeur = k·c ⇒ (k·c cmp T) ⟺ (c cmp' T/k), la
 * direction FLIPPE si k < 0 (k = 0 : prédicat constant dégénéré ⇒ null). Le slot porte K = T/k
 * (un SEUIL, jamais une amplitude — le pack n'y applique ni scaleOf ni unité) + kind/ease du
 * gen ; needsFrames = celui du gen (périodique/vif ⇒ permanent). Le nœud gaté reste PACKÉ
 * (base alpha normale — l'armement du fold est SKIPPÉ au pack) et PICKABLE en phase éteinte
 * (repos = géométrie, la doctrine existante — consigné).
 * BORNES v1 (null ⇒ drop-compté au caller — l'ancien monde exact, pack-time genBase) :
 *   · gens PÉRIODIQUES/VIFS seuls (throb/wave/noise/now/rand — le blink permanent, zéro
 *     settle) ; les FINIS (ramp/sweep/tween — fin), spring (needsRuntime), hold (fin +
 *     settleZero), pick (l'overlay RÉÉCRIT K per-frame — il écraserait le seuil) et amp:feed
 *     = REFUSÉS (registre : le gate d'une finie exigerait la vie settle/refold du when) ;
 *   · composé (data ⊗ gen : `close − throb()` — la part DONNÉES ne doit jamais se perdre),
 *     gen-vs-gen, K·gen (côté non-nu), gen NU sans seuil, `+` (la forme canonique est le
 *     moins), toute autre forme = null (drop-compté INCHANGÉ) ;
 *   · `>=`/`<=` : indistinguables de `>`/`<` (la forme-signe n'a pas d'égalité ; frontière de
 *     mesure nulle sur courbe continue — collapse consigné) ;
 *   · when de CONTENEUR (fan-out) = consigné v1 (le caller ne gate que les feuilles). */
export function whenGateProg(v: DrawPV): AnimProg | null {
  if (v.r !== 'mod' || v.op !== '-') return null;
  const pureGen = (s: DrawPV): (DrawPV & { r: 'gen' }) | null =>
    s.r === 'gen' && (TIME_GENS.has(s.g) || LIVE_GENS.has(s.g)) && !s.args.some(pvHasTimeGen) ? s : null;
  const gA = pureGen(v.a);
  const gB = pureGen(v.b);
  if ((gA === null) === (gB === null)) return null; // gen-vs-gen ou aucun côté gen-nu : hors v1
  const thr = constOf(gA !== null ? v.b : v.a);
  if (thr === null) return null; // seuil non-const (composé data ⊗ gen…) : drop — la part data ne se perd jamais
  const p = progOf('when', ANIM_CH.alpha, (gA ?? gB)!, 1);
  if (!p || p.fin || p.needsRuntime || p.ampFeed === true || p.kind === ANIM_KIND.pick || p.k === 0) return null;
  p.gate = (p.k > 0) === (gA !== null) ? '>' : '<'; // gen − K ⟺ '>' ; K − gen ⟺ '<' ; le signe du gain flippe
  p.k = thr / p.k; // le seuil NORMALISÉ (valeur = k·c : k·c cmp T ⟺ c cmp' T/k)
  return p;
}

/** L'EXTRACTION (patron stateDeps) : un NodeAnim par nœud (null = rien d'animé).
 * TOTALE — jamais un throw ; tout inconnu/hors-pattern = BASE compté. */
export function extractSceneAnim(nodes: readonly DrawNode[]): Array<NodeAnim | null> {
  // spread hérité : le PLUS PROCHE ancêtre group/repeat staggé (v1 — le niché gagne)
  const spread: number[] = [];
  const staggerDrop: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    const sdrop = { n: 0 };
    const own = (nd.t === 'group' || nd.t === 'repeat') ? staggerOf(nd, sdrop) : null;
    staggerDrop.push(sdrop.n);
    spread.push(own ?? (nd.parent >= 0 ? spread[nd.parent] : 0));
  }
  const out: Array<NodeAnim | null> = [];
  // T7.f.2 — mémo PAR CONTENEUR du prog d'opacity transportable (une extraction par
  // conteneur ; le MÊME objet AnimProg est poussé à chaque feuille descendante — le
  // genRef partagé EST l'identité settle/bake, et fromOp l'index du conteneur).
  const contOp: Array<AnimProg | null | undefined> = new Array(nodes.length);
  const contOpOf = (a: number): AnimProg | null => {
    let p = contOp[a];
    if (p === undefined) {
      const v = nodes[a].props.opacity;
      p = v !== undefined ? containerOpacityProg(v) : null;
      if (p) p.fromOp = a;
      contOp[a] = p;
    }
    return p;
  };
  // T7.f.3 — mémos JUMEAUX pour rotate (ch12) / scale (ch13) de conteneur (même patron :
  // une extraction par conteneur, LE MÊME AnimProg poussé à chaque feuille descendante —
  // genRef partagé = identité settle/bake, fromOp = l'index du conteneur ⇒ le pack en
  // dérive P [pivot `at` ou centre-feuille] et le split du fold groupFx).
  const contRot: Array<AnimProg | null | undefined> = new Array(nodes.length);
  const contRotOf = (a: number): AnimProg | null => {
    let p = contRot[a];
    if (p === undefined) {
      const v = nodes[a].props.rotate;
      p = v !== undefined ? containerRotProg(v) : null;
      if (p) p.fromOp = a;
      contRot[a] = p;
    }
    return p;
  };
  const contScale: Array<AnimProg | null | undefined> = new Array(nodes.length);
  const contScaleOf = (a: number): AnimProg | null => {
    let p = contScale[a];
    if (p === undefined) {
      const v = nodes[a].props.scale;
      p = v !== undefined ? containerScaleProg(v) : null;
      if (p) p.fromOp = a;
      contScale[a] = p;
    }
    return p;
  };
  // T7.f.2 (purge r1 finding 2) — conteneur VIDE : une opacity transportable qui n'atteint
  // AUCUNE feuille descendante (zéro prim sous le conteneur) n'est ni armée ni refusée-
  // comptée par une feuille — son drop est RESTAURÉ au conteneur (l'ancien monde comptait
  // TOUT porteur de temps de conteneur ; jamais silencieux). Les conteneurs NON-vides sont
  // couverts feuille-par-feuille (transporté OU refusé-compté au fan-out ci-dessous).
  // Lazy : bâti au premier conteneur transportable — zéro coût pour un plan sans.
  let leafUnder: Uint8Array | null = null;
  const hasLeafUnder = (a: number): boolean => {
    if (leafUnder === null) {
      leafUnder = new Uint8Array(nodes.length);
      for (let j = 0; j < nodes.length; j++) {
        if (nodes[j].t === 'group' || nodes[j].t === 'repeat') continue;
        for (let q = nodes[j].parent; q >= 0 && leafUnder[q] === 0; q = nodes[q].parent) leafUnder[q] = 1;
      }
    }
    return leafUnder[a] === 1;
  };
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    const progs: AnimProg[] = [];
    const drop = { n: staggerDrop[i] };
    // purge r3 T5.c (classe alpha-bake) : les CONTENEURS (group/repeat) n'ont AUCUN
    // transport (pas de draw — attachAnim ne les attache jamais) : un prog extrait ici
    // armerait un bake divergent du repos SANS jamais settler (un `group{opacity:
    // ramp()}` armé packait 0 pour toujours vs genBase 1 au pack nu). Leurs gens
    // restent au genBase (repos, armé ≡ nu) ; porteurs de temps COMPTÉS. Registre :
    // anim de prop de groupe (rotate/scale/@pivot) = T7.f.3+. T7.f.2 : l'OPACITY
    // time-gen TRANSPORTABLE sort de ce drop — elle est héritée par les feuilles
    // (fan-out ch0, ci-dessous) : ni armée ici (pas de draw), ni drop-comptée ;
    // une opacity time-gen HORS-pattern (P2/P4, spring, amp:feed…) reste comptée.
    const isContainer = nd.t === 'group' || nd.t === 'repeat';
    for (const [prop, v] of Object.entries(nd.props)) {
      if (prop === 'stagger') continue; // méta de cadence, jamais un canal
      if (isContainer) {
        if (prop === 'opacity' && contOpOf(i) !== null) { // T7.f.2 — transportée (fan-out ch0)
          if (!hasLeafUnder(i)) drop.n++; // purge finding 2 — transportée à ZÉRO feuille (conteneur vide) : COMPTÉE
          continue;
        }
        // T7.f.3 — rotate/scale time-gen TRANSPORTABLES sortent du drop (affine-VS ch12/13,
        // héritées par les feuilles ci-dessous) ; même loi conteneur-vide (compté au porteur).
        // Un rotate/scale HORS-pattern (spring, amp:feed, sweep-scale a≠0…) reste compté.
        if (prop === 'rotate' && contRotOf(i) !== null) {
          if (!hasLeafUnder(i)) drop.n++;
          continue;
        }
        if (prop === 'scale' && contScaleOf(i) !== null) {
          if (!hasLeafUnder(i)) drop.n++;
          continue;
        }
        if (pvHasTimeGen(v)) drop.n++;
        continue;
      }
      if (v.r === 'coord') {
        const du = v.space === 'data';
        if (v.x !== null) extractProp('@x', ANIM_CH.x, v.x, progs, drop, false, du ? 1 : 0);
        extractProp('@y', ANIM_CH.y, v.y, progs, drop, false, du ? 2 : 0);
        continue;
      }
      if (v.r === 'pair' || v.r === 'per') { // segments 2-points / per-rangée : v1 = base
        // T7.j.2 — NAISSANCE : une paire NUE sur canal prop-animable SCALAIRE (chOfProp
        // non-null — `at` [segment 2-points] et fill/stroke/color [peinture, le `->` de
        // colorMix] rendent null ⇒ BASE inchangé ; `per` jamais armé) devient un sweep(a→b)
        // implicite — l'entrée à la naissance. Tout le reste = le monde d'avant (BASE,
        // compté ssi porteur de temps : time-gen dans a/b = registre).
        if (v.r === 'pair') {
          const ch = chOfProp(prop);
          if (ch !== null) {
            // T7.j.4-text — la NAISSANCE de taille d'un TEXTE route ch13 (textSizeProg :
            // bake-max + base aux — KCH.tex refuse ch1) ; refusée (bornes) ou STAGGÉE
            // (phase per-glyphe ⇒ le run se déchirerait — miroir f.3) ⇒ la paire nue ch1
            // d'avant (drop-compté à l'attache, jamais silencieux).
            if (nd.t === 'text' && prop === 'size' && spread[i] === 0) {
              const pT = textSizeProg(v);
              if (pT) { progs.push(pT); continue; }
            }
            const p = barePairProg(prop, ch, v);
            if (p) { progs.push(p); continue; }
          }
        }
        if (pvHasTimeGen(v)) drop.n++;
        continue;
      }
      // T7.e #8/#9 — PEINTURE : un gen `mix(A, B, courbe)` arme le canal mixFill/
      // mixStroke (mixPaintProg = LA source d'acceptation, partagée avec le pack) ;
      // un gen `fade(A, courbe)` arme le canal alphaFillLeg/alphaStrokeLeg
      // (fadePaintProg — #9) ; un `fade(mix(...), courbe)` NICHÉ arme les DEUX canaux
      // de la même jambe (nestedFadeMix — dernier volet : mix ch 8/9 + fade ch 10/11) ;
      // tout autre porteur de temps de peinture (mix/fade refusé, TRIPLE fade(mix
      // PARTIEL)…) reste BASE compté (le chemin historique — nestedFadeMix rend null).
      if (prop === 'fill' || prop === 'stroke' || prop === 'color') {
        const nested = nestedFadeMix(prop, v);
        if (nested) { progs.push(nested.mix, nested.fade); continue; }
        const mp = mixPaintProg(prop, v) ?? fadePaintProg(prop, v);
        if (mp) { progs.push(mp); continue; }
        if (pvHasTimeGen(v)) drop.n++;
        continue;
      }
      const ch = chOfProp(prop);
      if (ch === null) {
        if (pvHasTimeGen(v)) drop.n++; // paint/content/… porteur de temps = base compté
        continue;
      }
      // T7.j.4-text — une anim de `size` sur un TEXT route ch13 (scale-affine autour de
      // l'ancre, bake-max — la 7e vive : KCH.tex refuse ch1, les glyphes sont figés) ;
      // refusée (P2/P4, spring/hold/périodiques/vifs, bornes négatives) ou STAGGÉE (phase
      // per-glyphe — miroir f.3) ⇒ le monde d'avant EXACT (extractProp ch1 → drop-compté
      // à l'attache).
      if (nd.t === 'text' && prop === 'size' && spread[i] === 0 && pvHasTimeGen(v)) {
        const pT = textSizeProg(v);
        if (pT) { progs.push(pT); continue; }
      }
      extractProp(prop, ch, v, progs, drop, ch === ANIM_CH.alpha);
    }
    // T7.j.3 — anim-de-when (alpha-gate GPU) : un `when` de FEUILLE pur « gen cmp const »
    // (la forme-signe mod '-' — whenGateProg, LA seule comparaison représentable au plan)
    // émet un prog GATE ch0 (kind/ease du gen, K = seuil normalisé, dir → bits sel 14/15) :
    // le nœud reste PACKÉ (le pack skippe son hide — whenGated) et l'alpha est gaté 0/1
    // per-frame au kernel (animAlpha — zéro repack). LE SPLIT : un when piloté-DONNÉES
    // (sans time-gen) ne passe JAMAIS ici (pack-time INCHANGÉ) ; un COMPOSÉ (data ⊗ gen,
    // gen-vs-gen), une forme non-signe (gen nu, K·gen, +) ou un gen hors-v1 (fin/spring/
    // hold/pick/amp:feed) = drop-compté INCHANGÉ (registre) ; when de CONTENEUR = consigné
    // v1 (feuilles d'abord — fan-out T7.f.2 possible plus tard). key : hors-scope, compté.
    let gateProg: AnimProg | null = null;
    if (nd.when && pvHasTimeGen(nd.when)) {
      gateProg = isContainer ? null : whenGateProg(nd.when);
      if (gateProg === null) drop.n++;
    }
    if (nd.key && pvHasTimeGen(nd.key)) drop.n++;
    // T7.f.2 (#7 opacity) — HÉRITAGE fan-out ch0 : chaque ancêtre group/repeat à opacity
    // time-gen transportable pousse SON prog ch0 dans les progs de CETTE feuille (animAlpha
    // multiplie feuille × conteneur(s) au kernel ; nesting = un prog par ancêtre, ordre
    // proche→racine).
    // PURGE r2 (A MEDIUM — décision owner « GROUP OPACITY WINS THE CAP ») : les hérités
    // sont PRÉPENDÉS (avant les progs PROPRES) et cappés à 3 ICI MÊME :
    //   · PRÉPEND — le cap-3 de l'attache (scene-pack) garde les 3 PREMIERS transportables ;
    //     un hérité APPENDU après ≥3 anims propres était droppé par le cap PENDANT que le
    //     skip de groupFx (décidé sur fromOp ∈ progs, PRE-cap) supprimait le fold
    //     compensateur ⇒ la feuille riche restait PLEINE quand ses sœurs fondaient.
    //     Prépendé, l'hérité GAGNE le cap : le fondu du groupe atteint CHAQUE feuille, la
    //     feuille trop riche droppe une de SES anims (la perte cap-3 bénigne pré-déclarée,
    //     comptée à l'attache).
    //   · CAP-3 DES HÉRITÉS (résidu ≥ 4 conteneurs-à-opacity nichés) — un 4e hérité ne
    //     peut JAMAIS obtenir de slot : les 3 prépendés avant lui sont ch0 (transportable
    //     sur CHAQUE kernel — KCH), jamais settle-marqués (settleZero + hors-batch), hors
    //     rotDesync ⇒ ils occupent TOUJOURS les 3 places. Il est donc refusé-COMPTÉ ICI,
    //     jamais poussé : « fromOp ∈ progs » ⟺ « le slot hérité SURVIT » (l'invariant que
    //     le skip de groupFx consomme) et le refusé RE-FOLD son genBASE au pack (le settle
    //     du groupe, uniforme au repos) — JAMAIS le skip-plein d'avant.
    // Gates PER-FEUILLE (drop-comptés, jamais silencieux — la feuille refusée RE-FOLD le
    // repos genBase au pack, l'ancien monde) :
    //   · PHASE UNIFORME (stag = 0) : slot.w = an.stag est PER-DRAW (l'overlay le pose sur
    //     TOUS les slots — scene-overlay:530) ; sous un stagger hérité (spread > 0) le fondu
    //     du groupe se désynchroniserait per-instance. v1 : stagger ⊗ opacity-conteneur =
    //     drop compté (le précédent rotDesync T7.c #4). spread === 0 ⟹ an.stag = 0 ⟹ le
    //     groupe fond ENSEMBLE (le stagger reste la cadence de naissance, séparée).
    //   · BASE PARTAGÉE (animMeta.z = fa[14], UN scalaire per-draw appliqué à CHAQUE slot
    //     ch0 par animAlpha — scene.wgsl:144) : un slot ch0 voisin d'une base ≠ 0 lirait la
    //     base de l'autre. v1 : un ch0 À BASE (sweep/tween a ≠ 0 hérité ; propre sweep/
    //     tween a ≠ 0 ou spring-alpha [base runtime fa[14], scene-overlay:477]) doit être
    //     SEUL sur le draw — sinon l'HÉRITÉ est drop-compté (l'opacity PROPRE de la
    //     feuille ne se dégrade jamais).
    if (!isContainer && nd.parent >= 0) {
      let ownA = 0;
      let ownABase = false;
      for (const pr of progs) if (pr.ch === ANIM_CH.alpha) { ownA++; if (pr.needsRuntime || (pr.baseA !== null && pr.baseA !== 0)) ownABase = true; }
      let nCand = 0;
      for (let a = nd.parent; a >= 0; a = nodes[a].parent) if (contOpOf(a) !== null) nCand++;
      let inh: AnimProg[] | null = null; // purge r2 — les hérités ACCEPTÉS (ordre proche→racine), prépendés après la marche
      if (nCand > 0) for (let a = nd.parent; a >= 0; a = nodes[a].parent) {
        const c = contOpOf(a);
        if (c === null) continue;
        if (spread[i] > 0) { drop.n++; continue; } // stagger ⊗ opacity-conteneur (phase per-instance impossible per-draw)
        const cBase = c.baseA !== null && c.baseA !== 0;
        if (ownABase || (cBase && (ownA > 0 || nCand > 1))) { drop.n++; continue; } // base animMeta.z partagée (≤ 1 ch0-à-base, et SEUL)
        if (inh !== null && inh.length >= 3) { drop.n++; continue; } // purge r2 (cap-survie) — un 4e hérité n'aurait JAMAIS de slot (les 3 prépendés le devancent partout) : refusé-COMPTÉ, groupFx re-folde son genBase — jamais le skip-plein
        (inh ??= []).push(c);
      }
      // T7.f.3 — HÉRITAGE ch12/13 (rotate/scale de conteneur → affine-VS autour de P).
      // MÊMES gates per-feuille que f.2 (drop-comptés, jamais silencieux) : PHASE UNIFORME
      // (stag = 0 per-draw — un stagger hérité désynchroniserait le spin per-instance) + le
      // CAP-3 PARTAGÉ des hérités (l'opacity gagne d'abord — l'extension du « group wins the
      // cap » owner ; puis rot/scale proche→racine : au-delà, refusé-compté ⇒ re-fold genBase).
      // BORNE v1 (UNE affine-P dynamique par feuille — `parent` porte 1 P) : le PREMIER
      // ancêtre rot/scale accepté FIXE la clé-P — l'op du GROUPE s'il a un `at` (pivot px
      // partagé), −1 sinon (centre propre de la feuille). Les suivants n'entrent que sur la
      // MÊME clé : les no-pivot nichés COMPOSENT (même P effectif = le centre feuille — θ
      // somme ch12, s produit ch13) ; un 2e ancêtre PIVOTÉ (un autre `at` — l'égalité de
      // valeur est incomparable au compile) ou un mix pivot⊗no-pivot ⇒ drop-compté (le plus
      // proche gagne ; l'autre re-folde son genBase au pack = la photographie statique).
      // L'`at` d'un REPEAT n'est PAS un pivot de position (le fold statique n'en a jamais
      // eu — la chain xfPoint est group-seule) ⇒ clé −1 (chaque feuille sur son centre).
      let pKey: number | null = null;
      for (let a = nd.parent; a >= 0; a = nodes[a].parent) {
        const cr = contRotOf(a);
        const cs = contScaleOf(a);
        if (cr === null && cs === null) continue;
        const n2 = (cr !== null ? 1 : 0) + (cs !== null ? 1 : 0);
        if (spread[i] > 0) { drop.n += n2; continue; } // stagger ⊗ affine-conteneur (phase per-instance impossible per-draw)
        const key = nodes[a].t === 'group' && nodes[a].props.at !== undefined ? a : -1;
        if (pKey === null) pKey = key;
        else if (key !== pKey) { drop.n += n2; continue; } // borne v1 — une seule P dynamique par feuille (consignée, comptée)
        for (const c of [cr, cs]) {
          if (c === null) continue;
          if (inh !== null && inh.length >= 3) { drop.n++; continue; } // cap-survie PARTAGÉ (miroir purge r2 — le refusé re-folde son genBase)
          (inh ??= []).push(c);
        }
      }
      if (inh !== null) progs.unshift(...inh); // purge r2 (owner) — « group opacity WINS the cap » : prépendés, les hérités gagnent le cap-3 de l'attache ; l'excédent PROPRE droppe (compté), le fondu du groupe atteint chaque feuille
    }
    // T7.j.3 — le GATE se pose en TÊTE ABSOLUE (devant les hérités) : contrat de VISIBILITÉ —
    // s'il perdait le cap-3 de l'attache, le nœud resterait allumé EN IGNORANT son when (pire
    // que l'ancien monde). Prépendé, son slot survit TOUJOURS (ch0 transportable sur chaque
    // kernel — KCH ; jamais settle-marqué [périodiques/vifs seuls] ; hors rotDesync) ; un
    // excédent PROPRE droppe compté à l'attache (la classe établie). REFUS (drop-compté, le
    // nœud garde le pack-time d'aujourd'hui — « un prog gate ∈ progs » EST le drapeau que le
    // pack lit) : ≥ 3 hérités déjà prépendés — gate + 3 hérités feraient perdre un slot à un
    // hérité PENDANT que groupFx skippe son fold (l'invariant purge-r2 « fromOp ∈ progs ⟺ le
    // slot survit » cassé — la feuille resterait pleine quand ses sœurs fondent) ; pathologique
    // (3 conteneurs animés nichés ⊗ time-when), compté jamais silencieux.
    if (gateProg !== null) {
      let nInh = 0;
      for (const pr of progs) if (pr.fromOp !== undefined) nInh++;
      if (nInh >= 3) drop.n++;
      else progs.unshift(gateProg);
    }
    // T7.j.4-text — SURVIE du slot size-texte (post-prépends) : le ch13 de feuille DOIT
    // obtenir son slot à l'attache — un bake-max SANS slot compensateur laisserait les
    // glyphes cuits à M (trop grands, figés). Refus (drop-compté ⇒ le nœud reste au
    // genBASE = la photographie du settle, la classe f.2/f.3 du refusé) :
    //   · index ≥ 3 post-prépends (gate/hérités/anims propres avant lui — le cap-3 de
    //     l'attache le dropperait PENDANT que le case text cuirait à M) ;
    //   · borne v1 compose : un affine-CONTENEUR hérité (ch12/13 fromOp) sur la même
    //     feuille — u.parent ne porte qu'UN P (le pivot hérité ≠ l'ancre du texte ;
    //     composer = registre, consigné).
    if (progs.length > 1) {
      const tsIdx = progs.findIndex((pr) => pr.sizeBake !== undefined);
      if (tsIdx >= 0 && (tsIdx >= 3 || progs.some((pr) => pr.fromOp !== undefined && (pr.ch === ANIM_CH.containerRot || pr.ch === ANIM_CH.containerScale)))) {
        progs.splice(tsIdx, 1);
        drop.n++;
      }
    }
    const sp = spread[i];
    out.push(progs.length || drop.n || sp > 0 ? { progs, dropped: drop.n, spread: sp } : null);
  }
  return out;
}
