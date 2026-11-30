// src/flux/lang/color-value.ts — la VALEUR runtime de la sorte `color` (§14b, DESIGN-flux-color.md).
//
// mix OKLab (étape C) : `detPow` = la MÊME routine det-math épinglée que l'interpréteur/WASM
// (`indicators/lib/det-math.ts`), de sorte que le const-fold TS ci-dessous et le SOUS-GRAPHE
// runtime (dag.ts, `math:pow` → import det_pow) produisent les MÊMES octets (gate I7).
//
// Une couleur = RGBA8 packé `0xRRGGBBAA` (R octet de poids fort, A de poids faible ; alpha DROIT),
// portée dans le dataflow comme un ENTIER f64 exact (u32 < 2³² < 2⁵³ ⇒ round-trip sans perte). Ce
// module est PUR + browser-safe : l'encodage épinglé (packing + constantes) est la SOURCE UNIQUE
// partagée par l'abaissement (const-fold), l'interpréteur et l'émetteur WASM ⇒ interp ≡ WASM à
// l'octet (gate I7). Aucun `<<`/`|` (int32 signé en JS : 0xDB<<24 deviendrait négatif) — arithmétique
// de MULTIPLICATION, qui garde un u32 dans un f64 positif exact.

import { detPow, detAtan2, detCos, detSin } from '../../indicators/lib/det-math.ts';

/** Packe des canaux RGBA8 (r,g,b,a ∈ 0..255) en `0xRRGGBBAA` (entier f64 exact, positif). */
export function packRGBA(r: number, g: number, b: number, a: number): number {
  return (r & 255) * 0x1000000 + (g & 255) * 0x10000 + (b & 255) * 0x100 + (a & 255);
}

/** Dépacke un canal (0=A poids faible … 3=R poids fort) d'un `0xRRGGBBAA` — hôte/tests. */
export function channel(color: number, i: 0 | 1 | 2 | 3): number {
  return Math.floor(color / [1, 0x100, 0x10000, 0x1000000][i]) & 255;
}

/** Les constantes sémantiques ÉPINGLÉES (versionnées comme det-math), alignées sur le thème du
 * CORPS de bougie (chart.css : up #1FB68D / down #DB4B68) ; neutral = gris de dir==0. Opaques.
 * Le host PEUT les remapper vers thème/palette CVD au rendu — l'analyse reste déterministe. */
export const COLOR_CONSTS: Readonly<Record<string, number>> = {
  up: 0x1fb68dff,
  down: 0xdb4b68ff,
  neutral: 0x7d8696ff,
};

/** true ssi l'ident nomme une constante couleur host (up/down/neutral). */
export function isColorConst(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(COLOR_CONSTS, name);
}

// ── construction (§14b étape B) ─────────────────────────────────────────────
// Ces fonctions sont le noyau d'encodage PARTAGÉ : l'abaissement les évalue à la COMPILE
// pour const-folder les ctors à arguments littéraux → un `const` (déterminisme trivial : les
// deux moteurs relisent le même const). La forme DYNAMIQUE (canaux calculés) = étape C
// (op runtime qui répliquera ces mêmes formules en WASM). `na` (NaN) PROPAGE partout (totalité).

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const TWO52 = 2 ** 52;
/** jumeau JS de f64.nearest (ties-to-EVEN) — le MÊME arrondi que `math:round` du sous-graphe et
 * du WASM (interp.ts roundTiesToEven), pour que const-fold TS ≡ op runtime à l'octet (gate I7). */
function roundTiesToEven(x: number): number {
  if (!Number.isFinite(x) || Math.abs(x) >= TWO52) return x;
  const r = x >= 0 ? (x + TWO52) - TWO52 : (x - TWO52) + TWO52;
  return r === 0 ? (x < 0 || Object.is(x, -0) ? -0 : 0) : r;
}
/** canal 8 bits : clamp [0,255] puis arrondi ties-to-even. NaN→NaN. */
export function clamp8(x: number): number {
  return x !== x ? NaN : roundTiesToEven(clamp(x, 0, 255));
}

/** rgb(r,g,b) : canaux ∈ [0,255], opaque. NaN sur un canal ⇒ na (couleur absente). */
export function rgb(r: number, g: number, b: number): number {
  if (r !== r || g !== g || b !== b) return NaN;
  return packRGBA(clamp8(r), clamp8(g), clamp8(b), 255);
}

/** rgba(r,g,b,a) : r,g,b ∈ [0,255], a ∈ [0,1]. NaN ⇒ na. */
export function rgba(r: number, g: number, b: number, a: number): number {
  if (r !== r || g !== g || b !== b || a !== a) return NaN;
  return packRGBA(clamp8(r), clamp8(g), clamp8(b), clamp8(clamp(a, 0, 1) * 255));
}

/** hsl(h,s,l[,a]) : h ∈ [0,360) (wrap), s,l ∈ [0,1], a ∈ [0,1]. Piecewise-linéaire (0 transcendantal). */
export function hsl(h: number, s: number, l: number, a = 1): number {
  if (h !== h || s !== s || l !== l || a !== a) return NaN;
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 1), ll = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;
  let r = 0, g = 0, b = 0;
  if (hh < 60) { r = c; g = x; } else if (hh < 120) { r = x; g = c; } else if (hh < 180) { g = c; b = x; } else if (hh < 240) { g = x; b = c; } else if (hh < 300) { r = x; b = c; } else { r = c; b = x; }
  return packRGBA(clamp8((r + m) * 255), clamp8((g + m) * 255), clamp8((b + m) * 255), clamp8(clamp(a, 0, 1) * 255));
}

/** hex("#rgb"/"#rgba"/"#rrggbb"/"#rrggbbaa") → u32 ; syntaxe invalide ⇒ na (total, jamais un throw). */
export function hex(s: string): number {
  const m = /^#([0-9a-fA-F]+)$/.exec(typeof s === 'string' ? s.trim() : '');
  if (!m) return NaN;
  const h = m[1];
  const dup = (c: string): string => c + c;
  let r: string, g: string, b: string, a = 'ff';
  if (h.length === 3) { r = dup(h[0]); g = dup(h[1]); b = dup(h[2]); } else if (h.length === 4) { r = dup(h[0]); g = dup(h[1]); b = dup(h[2]); a = dup(h[3]); } else if (h.length === 6) { r = h.slice(0, 2); g = h.slice(2, 4); b = h.slice(4, 6); } else if (h.length === 8) { r = h.slice(0, 2); g = h.slice(2, 4); b = h.slice(4, 6); a = h.slice(6, 8); } else return NaN;
  return packRGBA(parseInt(r, 16), parseInt(g, 16), parseInt(b, 16), parseInt(a, 16));
}

/** withAlpha(c, a) : remplace le canal alpha (a ∈ [0,1]). na sur c ou a ⇒ na. `fade` = alias (§3). */
export function withAlpha(c: number, a: number): number {
  if (c !== c || a !== a) return NaN;
  return packRGBA(channel(c, 3), channel(c, 2), channel(c, 1), clamp8(clamp(a, 0, 1) * 255));
}

/** ajuste la clarté OKLab (L += dL, clampée [0,1]) — cœur PERCEPTUEL de lighten/darken (§3/§4).
 * Réutilise le pipeline OKLab de `oklabMix` (sRGB↔linéaire gamma exact, matrices Ottosson). Alpha préservé. */
function adjustL(c: number, dL: number): number {
  const lab = linearToOklab(srgbToLinear(channel(c, 3) / 255), srgbToLinear(channel(c, 2) / 255), srgbToLinear(channel(c, 1) / 255));
  const lin = oklabToLinear(clamp(lab[0] + dL, 0, 1), lab[1], lab[2]);
  return packRGBA(clamp8(linearToSrgb(lin[0]) * 255), clamp8(linearToSrgb(lin[1]) * 255), clamp8(linearToSrgb(lin[2]) * 255), channel(c, 0));
}
/** lighten(c, amt) : ÉCLAIRCIT de `amt` en OKLab (perceptuel, pas un lerp sRGB). na sur c/amt ⇒ na. */
export function lighten(c: number, amt: number): number {
  return c !== c || amt !== amt ? NaN : adjustL(c, amt);
}
/** darken(c, amt) : ASSOMBRIT de `amt` en OKLab. na ⇒ na. */
export function darken(c: number, amt: number): number {
  return c !== c || amt !== amt ? NaN : adjustL(c, -amt);
}

/** dir/signal → u32 sémantique (constantes ÉPINGLÉES ; la décision par-barre reste déterministe,
 * le host pourra remapper thème/CVD). dir : +→up, 0→neutral, −→down ; signal : true→up, false→down ;
 * na → 0 (transparent). Extrait pour être TESTÉ directement — `dir` n'est pas encore produisible
 * dans la tranche (aucun kernel DIR), donc son mapping se prouve ici, pas end-to-end. */
export function semanticColorU32(v: number, kind: 'dir' | 'signal'): number {
  if (v !== v) return 0;
  return kind === 'dir'
    ? (v > 0 ? COLOR_CONSTS.up : v < 0 ? COLOR_CONSTS.down : COLOR_CONSTS.neutral)
    : (v !== 0 ? COLOR_CONSTS.up : COLOR_CONSTS.down);
}

/** ctors couleur à arguments NUMÉRIQUES (const-foldés étape B ; op runtime étape C). */
export const COLOR_NUM_CTORS: Readonly<Record<string, (args: number[]) => number>> = {
  rgb: (a) => rgb(a[0], a[1], a[2]),
  rgba: (a) => rgba(a[0], a[1], a[2], a[3]),
  hsl: (a) => hsl(a[0], a[1], a[2], a[3] ?? 1),
  hsla: (a) => hsl(a[0], a[1], a[2], a[3]),
  withAlpha: (a) => withAlpha(a[0], a[1]),
  fade: (a) => withAlpha(a[0], a[1]), // §3 : alias de withAlpha (remplace l'alpha)
  lighten: (a) => lighten(a[0], a[1]),
  darken: (a) => darken(a[0], a[1]),
};

// ── mix OKLab (étape C) — interpolation PERCEPTUELLE (DESIGN-flux-color §4) ─────
// Constantes standard Ottosson 2020 (identiques au sous-graphe dag). `pow` routé det-math.
// sRGB↔linear = gamma exact (piecewise) ; cbrt = pow^⅓ IMPAIR (totalité hors-gamut).

/** sRGB [0,1] → linéaire (gamma-décode). */
function srgbToLinear(c: number): number { return c <= 0.04045 ? c / 12.92 : detPow((c + 0.055) / 1.055, 2.4); }
/** linéaire → sRGB [0,1] (gamma-encode). */
function linearToSrgb(c: number): number { return c <= 0.0031308 ? 12.92 * c : 1.055 * detPow(c, 1 / 2.4) - 0.055; }
/** racine cubique IMPAIRE (cbrt(−x)=−cbrt(x)) — LMS peut être légèrement négatif hors-gamut. */
function cbrt(x: number): number { return x < 0 ? -detPow(-x, 1 / 3) : detPow(x, 1 / 3); }

/** OKLab-mix de deux couleurs u32 par `t∈[0,1]` (RGB en OKLab ; alpha lerp linéaire). na→na. */
export function oklabMix(ca: number, cb: number, t: number): number {
  if (ca !== ca || cb !== cb || t !== t) return NaN;
  const tt = clamp(t, 0, 1);
  // dépack + normalise [0,1] + gamma-décode → linéaire
  const ar = srgbToLinear(channel(ca, 3) / 255), ag = srgbToLinear(channel(ca, 2) / 255), ab = srgbToLinear(channel(ca, 1) / 255);
  const br = srgbToLinear(channel(cb, 3) / 255), bg = srgbToLinear(channel(cb, 2) / 255), bb = srgbToLinear(channel(cb, 1) / 255);
  // linéaire → OKLab (matrice LMS + cbrt + matrice) pour chaque couleur
  const A = linearToOklab(ar, ag, ab), B = linearToOklab(br, bg, bb);
  // lerp dans OKLab
  const L = A[0] + tt * (B[0] - A[0]), a = A[1] + tt * (B[1] - A[1]), b = A[2] + tt * (B[2] - A[2]);
  // OKLab → linéaire → sRGB → octets, + alpha lerp linéaire
  const lin = oklabToLinear(L, a, b);
  const alpha = clamp8(channel(ca, 0) + tt * (channel(cb, 0) - channel(ca, 0)));
  return packRGBA(clamp8(linearToSrgb(lin[0]) * 255), clamp8(linearToSrgb(lin[1]) * 255), clamp8(linearToSrgb(lin[2]) * 255), alpha);
}

// ── H-b (§9) : le lot COULEUR GÉNÉRALISTE — WCAG + algèbre de compositing ──────
// Vit sous le NAMESPACE `color.*` (jamais des builtins plats) : `screen` nu est déjà
// [ErrFirewall] (signal de présentation), `over` est un mot-clé contextuel de la grammaire,
// et `contrast`/`over` sont des noms de `def` utilisateur légaux. `color.f(…)` PARSE déjà
// (MemberExpr) ⇒ zéro réouverture de la grammaire gelée. Ces fonctions sont les JUMEAUX
// const-fold : le sous-graphe dag les MIROITE à l'octet (gate I7).

/** relLuminance(c) : luminance relative WCAG 2.x ∈ [0,1] — `0.2126·R + 0.7152·G + 0.0722·B`
 * sur les canaux LINÉARISÉS. Alpha IGNORÉ (WCAG définit le contraste sur des couleurs
 * opaques). na ⇒ na — la garde est LOAD-BEARING : `channel()` masque en `& 255`, qui rend 0
 * sur NaN (un na deviendrait du noir), là où le sous-graphe dag propage NaN naturellement.
 *
 * SEUIL : on réutilise `srgbToLinear` (0.04045, spec sRGB) là où WCAG écrit 0.03928. Les deux
 * sont ÉQUIVALENTS sur toute entrée 8 bits — il faudrait un entier k avec 10,016 < k ≤ 10,31
 * (0.03928·255 et 0.04045·255) et il n'en existe pas. Source unique avec l'étape C, donc ;
 * le mutant « 0.04045 → 0.03928 » est ÉQUIVALENT et n'entre PAS au catalogue. */
export function relLuminance(c: number): number {
  if (c !== c) return NaN;
  return 0.2126 * srgbToLinear(channel(c, 3) / 255)
    + 0.7152 * srgbToLinear(channel(c, 2) / 255)
    + 0.0722 * srgbToLinear(channel(c, 1) / 255);
}

/** contrast(a,b) : ratio de contraste WCAG ∈ [1,21], symétrique — `(Lhi+0.05)/(Llo+0.05)`.
 * Les auteurs valident leur palette À LA COMPILE (a11y, display §10.3).
 *
 * TOTALITÉ — la forme retenue est la PAIRE de ternaires sur UNE comparaison partagée : chaque
 * branche conserve l'UN des deux opérandes, donc `La` na (cond faux ⇒ lo = La) comme `Lb` na
 * (cond faux ⇒ hi = Lb) ressortent en na. C'est le SOUS-GRAPHE dag qui l'EXIGE : là-bas
 * `math:max`/`math:min` ABSORBENT na (A8 gelé, `max(x, na) → x`, dag.ts naC) et un select sur
 * cmp seul ne suffirait pas (toute comparaison à NaN est fausse). Ici en TS, `Math.max`/`min`
 * PROPAGENT NaN : les employer serait équivalent — consigné, et c'est pourquoi ce mutant-là
 * n'est PAS au catalogue. On garde le ternaire pour que les DEUX étages aient la même forme,
 * qui est ce qui rend leur byte-identité lisible. */
export function contrast(a: number, b: number): number {
  const La = relLuminance(a), Lb = relLuminance(b);
  const hi = La > Lb ? La : Lb, lo = La > Lb ? Lb : La;
  return (hi + 0.05) / (lo + 0.05);
}

// ── algèbre de COMPOSITING (H-b, moitié 4) ───────────────────────────────────
// UNE seule loi pour les quatre membres : la forme W3C « Compositing and Blending », en
// alpha DROIT et en espace sRGB (convention CSS/canvas et blend GPU de l'hôte — `mix` reste
// le SEUL opérateur perceptuel, en OKLab). `over` n'est pas un cas à part : c'est cette loi
// au blend `normal`. Deux propriétés en découlent, et elles sont TESTÉES, pas promises :
//   • B(Cb,Cs) = Cs redonne EXACTEMENT le source-over de Porter-Duff ;
//   • deux opaques (αs = αb = 1) donnent EXACTEMENT B(Cb,Cs) — les blends « classiques »
//     sont le cas dégénéré de cette loi, pas une approximation d'à-côté.
// Aucun transcendantal ici : + − × ÷ et comparaisons. `a` = SOURCE (dessus), `b` = FOND.

/** blend séparable : `(Cb, Cs) → C`, canaux normalisés [0,1]. */
type Blend = (cb: number, cs: number) => number;

/** la loi de composition W3C. `αo = 0` (⇔ les deux entrées transparentes, seul cas possible
 * puisque αo ∈ [0,1]) ⇒ `0x00000000` : le résultat est une couleur TRANSPARENTE, pas une
 * couleur ABSENTE — décision épinglée par test.
 *
 * ÉTAT EXACT des deux gardes de ce corps :
 *  • `if (a !== a || b !== b) return NaN` est LOAD-BEARING — `channel()` masque en `& 255`,
 *    qui rend 0 sur NaN, donc sans elle un na deviendrait du noir.
 *  • `if (ao <= 0) return 0` est, ICI, ÉQUIVALENT : 0/0 donne NaN, `clamp8` le laisse passer,
 *    et `packRGBA` le remasque en 0 — même valeur par un autre chemin (constaté par mutation,
 *    donc non catalogué comme tel). On la garde quand même pour deux raisons : le SOUS-GRAPHE
 *    dag, lui, en a BESOIN (son `pack` est arithmétique et propagerait le NaN), et s'appuyer
 *    sur le masquage implicite de `packRGBA` serait un couplage muet. Ce qui EST pinné par
 *    mutant, c'est la DÉCISION : transparent, et non `na`. */
function composite(a: number, b: number, blend: Blend): number {
  if (a !== a || b !== b) return NaN;
  const as = channel(a, 0) / 255, ab = channel(b, 0) / 255;
  const ao = as + ab * (1 - as);
  if (ao <= 0) return 0;
  // Les trois canaux sont DÉROULÉS plutôt que confiés à une fermeture `ch(i)` : une fermeture
  // par appel, c'est une allocation par couleur composée (three-zeros). ATTENTION — l'ordre des
  // produits est reproduit VERBATIM : factoriser `(1−ab)·as` en poids invariant réassocierait
  // le flottant ((x·y)·z ≠ x·(y·z)) et casserait le byte-lock avec le sous-graphe dag.
  const sR = channel(a, 3) / 255, bR = channel(b, 3) / 255;
  const sG = channel(a, 2) / 255, bG = channel(b, 2) / 255;
  const sB = channel(a, 1) / 255, bB = channel(b, 1) / 255;
  const R = ((1 - ab) * sR * as + (1 - as) * bR * ab + as * ab * blend(bR, sR)) / ao;
  const G = ((1 - ab) * sG * as + (1 - as) * bG * ab + as * ab * blend(bG, sG)) / ao;
  const B = ((1 - ab) * sB * as + (1 - as) * bB * ab + as * ab * blend(bB, sB)) / ao;
  return packRGBA(clamp8(R * 255), clamp8(G * 255), clamp8(B * 255), clamp8(ao * 255));
}

/** les blends séparables du lot (§9 H-b), formes W3C « Compositing and Blending ».
 * `normal` = `over`. `overlay(Cb,Cs) = hardLight(Cs,Cb)` — noter l'INVERSION des rôles :
 * c'est le FOND qui choisit la branche, pas la source (l'erreur classique). */
export const BLENDS: Readonly<Record<string, Blend>> = {
  normal: (_cb, cs) => cs,
  multiply: (cb, cs) => cb * cs,
  screen: (cb, cs) => cb + cs - cb * cs,
  overlay: (cb, cs) => (cb <= 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs)),
};
Object.setPrototypeOf(BLENDS, null); // même raison que COLOR_NS_FNS (lookup par nom de membre)

/** over(a, b) : `a` PAR-DESSUS `b` (Porter-Duff source-over, alpha droit). */
export function over(a: number, b: number): number {
  return composite(a, b, BLENDS.normal);
}
/** multiply(a, b) : produit par canal — ASSOMBRIT (le blanc est neutre, le noir absorbe). */
export function multiply(a: number, b: number): number {
  return composite(a, b, BLENDS.multiply);
}
/** screen(a, b) : produit des complémentaires — ÉCLAIRCIT (le noir est neutre, le blanc sature). */
export function screen(a: number, b: number): number {
  return composite(a, b, BLENDS.screen);
}
/** overlay(a, b) : multiply là où le FOND est sombre, screen là où il est clair (contraste). */
export function overlay(a: number, b: number): number {
  return composite(a, b, BLENDS.overlay);
}

// ── OKLCH (H-a.1) — la forme POLAIRE d'OKLab : teinte et chroma manipulables ─────
// `mix` (étape C) reste l'interpolation OKLab CARTÉSIENNE et ne bouge pas — `mixHue` est son
// frère polaire, pas une version corrigée. Degrés (comme `hsl` et comme CSS `oklch()`).
// `sqrt` NATIF : IEEE-exact et correctement arrondi par la spec, donc non banni par le lint
// det-math — le router vers `detPow(·, 0.5)` perdrait cette exactitude pour rien.

export const DEG = 180 / Math.PI, RAD = Math.PI / 180; // partagés avec le SOUS-GRAPHE dag (byte-identité)
/** sous ce chroma, une couleur est ACHROMATIQUE et sa teinte n'a pas de sens (atan2(0,0) rend
 * une valeur arbitraire). Épinglé BIEN sous le pas 8 bits — deux octets voisins d'un canal
 * donnent ~1e-3 de chroma — donc ce seuil n'attrape que le gris exact et le bruit de calcul. */
export const CHROMA_EPS = 1e-6; // partagé avec le SOUS-GRAPHE dag (le seuil doit être LE même)

/** la couleur `c` (u32) → OKLCH `[L, C, h°]` ; l'alpha reste `channel(c, 0)`.
 * `sqrt` NATIF : correctement arrondi par la spec IEEE (et non banni par le lint det-math,
 * contrairement à `pow`/`cbrt`/`hypot`) — le router vers `detPow(·, ½)` perdrait l'exactitude. */
function toLch(c: number): [number, number, number] {
  const lab = linearToOklab(srgbToLinear(channel(c, 3) / 255), srgbToLinear(channel(c, 2) / 255), srgbToLinear(channel(c, 1) / 255)), a = lab[1], b = lab[2];
  return [lab[0], Math.sqrt(a * a + b * b), ((detAtan2(b, a) * DEG) % 360 + 360) % 360];
}
/** OKLCH + alpha → u32, canaux clampés au gamut (comme `mix`/`lighten`). 0 alloc. */
function fromLch(L: number, C: number, h: number, alpha: number): number {
  const r = h * RAD;
  const lin = oklabToLinear(L, C * detCos(r), C * detSin(r));
  return packRGBA(clamp8(linearToSrgb(lin[0]) * 255), clamp8(linearToSrgb(lin[1]) * 255), clamp8(linearToSrgb(lin[2]) * 255), alpha);
}

/** oklch(L, C, h) : constructeur PERCEPTUEL. L ∈ [0,1] clampé, C ≥ 0 clampé, h en degrés
 * (wrap). Opaque. na sur un argument ⇒ na. */
export function oklch(L: number, C: number, h: number): number {
  if (L !== L || C !== C || h !== h) return NaN;
  return fromLch(clamp(L, 0, 1), C < 0 ? 0 : C, (h % 360 + 360) % 360, 255);
}
/** withHue(c, h) : remplace la TEINTE, garde L, C et alpha. Une couleur ACHROMATIQUE reste
 * inchangée — sans chroma à orienter, poser une teinte ne colore rien (poser du chroma, c'est
 * `withChroma`).
 *
 * ÉTAT EXACT (mesuré) : cette garde est ÉQUIVALENTE — l'aller-retour OKLCH à C = 0 est exact sur
 * les 256 gris, et un chroma de 9e-7 ne déplace aucun octet, donc la loi découle de C ≈ 0 et non
 * de la garde. On la garde comme chemin RAPIDE (elle évite un aller-retour transcendantal
 * complet) et comme énoncé explicite ; son mutant est consigné, pas catalogué. */
export function withHue(c: number, h: number): number {
  if (c !== c || h !== h) return NaN;
  const lch = toLch(c);
  return lch[1] < CHROMA_EPS ? c : fromLch(lch[0], lch[1], (h % 360 + 360) % 360, channel(c, 0));
}
/** withChroma(c, ch) : remplace le CHROMA (saturation perceptuelle), garde L, h et alpha. */
export function withChroma(c: number, ch: number): number {
  if (c !== c || ch !== ch) return NaN;
  const lch = toLch(c);
  return fromLch(lch[0], ch < 0 ? 0 : ch, lch[2], channel(c, 0));
}
/** withLightness(c, l) : POSE la clarté OKLab (≠ lighten/darken, qui la DÉCALENT).
 *
 * GAMUT — à savoir, et MESURÉ : la cible OKLCH (clarté imposée, chroma CONSERVÉ) sort souvent
 * du gamut sRGB. La tranche clampe alors PAR CANAL, comme `mix`/`lighten` depuis l'étape C —
 * jamais de projection de gamut, qui est une politique de RENDU (et qui, dans le sous-graphe,
 * demanderait une bissection DÉROULÉE de ~500 nœuds). Conséquence à ne pas ignorer : les trois
 * `withX` sont idempotents à 1 LSB près TANT QUE le résultat entre dans le gamut, et lossy
 * au-delà (jusqu'à ~36 LSB à la ré-application) — les deux régimes sont pinnés par test. Poser
 * `l = 0` sur une couleur saturée donne donc un quasi-noir TEINTÉ, pas 0x000000. */
export function withLightness(c: number, l: number): number {
  if (c !== c || l !== l) return NaN;
  const lch = toLch(c);
  return fromLch(clamp(l, 0, 1), lch[1], lch[2], channel(c, 0));
}
/** mixHue(a, b, t) : interpolation HUE-TRUE — la teinte suit l'ARC LE PLUS COURT de la roue
 * (350° → 10° passe par 0°, jamais par 180° : convention CSS Color 4 « shorter hue »).
 * Une entrée ACHROMATIQUE EMPRUNTE la teinte de l'autre (sinon le mix partirait vers une
 * teinte arbitraire) ; alpha lerp linéaire, comme `mix`. na ⇒ na. */
export function mixHue(ca: number, cb: number, t: number): number {
  if (ca !== ca || cb !== cb || t !== t) return NaN;
  const tt = clamp(t, 0, 1);
  const A = toLch(ca), B = toLch(cb);
  const La = A[0], Ca = A[1], ha = A[2], Lb = B[0], Cb = B[1], hb = B[2];
  const aa = channel(ca, 0), ab = channel(cb, 0);
  // achromatie : la teinte absente emprunte celle de l'autre (CSS Color 4)
  const h1 = Ca < CHROMA_EPS ? hb : ha, h2 = Cb < CHROMA_EPS ? ha : hb;
  const dh = ((h2 - h1 + 540) % 360) - 180; // arc SIGNÉ le plus court ∈ (−180, 180]
  const h = (h1 + tt * dh) % 360;
  return fromLch(La + tt * (Lb - La), Ca + tt * (Cb - Ca), (h + 360) % 360, clamp8(aa + tt * (ab - aa)));
}

// ── ÉCHELLES de couleur (H-a.2) — seq / div / cat / quantize ────────────────────
// Ces membres portent le DOMAINE, et c'est leur seule raison d'exister : un `seq(t, a, b)` à
// `t ∈ [0,1]` serait `mixHue(a, b, t)` sous un second nom. L'auteur, lui, a une valeur BRUTE
// (un RSI, un écart) — normaliser puis clamper est exactement ce qu'on rate à la main.
// Aucune table de schéma nommé (« viridis ») : l'intérêt de ces schémas est d'être
// perceptuellement uniformes, ce qu'OKLCH donne PAR CONSTRUCTION. On génère, on ne stocke pas.

/** `(v − lo) / (hi − lo)` clampé [0,1], TOTAL : un domaine dégénéré (`hi == lo`) rend 0 au lieu
 * de ±∞. Un domaine INVERSÉ (`hi < lo`) est légal — c'est la façon normale de retourner une
 * échelle. Facteur partagé par `seq` et `quantize`. */
function norm01(v: number, lo: number, hi: number): number {
  const d = hi - lo;
  return d === 0 ? 0 : clamp((v - lo) / d, 0, 1);
}

/** seq(v, lo, hi, a, b) : rampe SÉQUENTIELLE hue-true de `a` à `b` sur le domaine [lo, hi]. */
export function seq(v: number, lo: number, hi: number, a: number, b: number): number {
  if (v !== v || lo !== lo || hi !== hi) return NaN;
  return mixHue(a, b, norm01(v, lo, hi));
}

/** le NEUTRE dérivé d'une paire d'extrêmes : l'achromatique à leur clarté MOYENNE. Dérivé et
 * non inventé — aucune constante magique, symétrie par construction, et l'échelle ne se couple
 * pas au thème. */
function midOf(a: number, b: number): number {
  const A = toLch(a), B = toLch(b);
  return oklch((A[0] + B[0]) / 2, 0, 0);
}

/** div(v, mid, span, a, b) : rampe DIVERGENTE autour de `mid`, bras `±span`, passant par le
 * neutre dérivé. `span == 0` ⇒ tout retombe sur le neutre (total, jamais ±∞). */
export function div(v: number, mid: number, span: number, a: number, b: number): number {
  if (v !== v || mid !== mid || span !== span || a !== a || b !== b) return NaN;
  const s = span === 0 ? 0 : clamp((v - mid) / span, -1, 1);
  const m = midOf(a, b);
  return s <= 0 ? mixHue(a, m, 1 + s) : mixHue(m, b, s);
}

/** cat(i, n, base) : `n` teintes réparties UNIFORMÉMENT sur la roue OKLCH depuis celle de
 * `base`, à SA clarté et SON chroma. `i` wrappe modulo `n` — tout indice est légal, y compris
 * négatif (un `na` sur un indice hors bornes serait une trappe dans un canal par-barre).
 * ÉTAT EXACT : le RE-wrap `((i%k)+k)%k` est aujourd'hui ÉQUIVALENT au simple `i%k` (mesuré,
 * 930 cas, 0 différence) — les deux indices diffèrent d'un multiple de `k`, donc la teinte
 * d'un multiple de 360°. Il reste écrit parce qu'il redevient load-bearing dès que
 * l'espacement cesse d'être exactement `360/k` ; son mutant est consigné, pas catalogué.
 * C'est la construction PRINCIPIELLE, pas un schéma peaufiné à la main façon Tableau10. */
export function cat(i: number, n: number, base: number): number {
  if (i !== i || n !== n || base !== base) return NaN;
  const k = n < 1 ? 1 : Math.floor(n);
  const idx = ((Math.floor(i) % k) + k) % k;
  const lch = toLch(base);
  return idx === 0 ? base : withHue(base, lch[2] + idx * (360 / k));
}

/** quantize(v, lo, hi, n) : snappe `v` au CENTRE de sa bande parmi `n`, DANS le domaine
 * d'origine — donc composable tel quel (`seq(quantize(v, 0, 100, 5), 0, 100, a, b)`). */
export function quantize(v: number, lo: number, hi: number, n: number): number {
  if (v !== v || lo !== lo || hi !== hi || n !== n) return NaN;
  const k = n < 1 ? 1 : Math.floor(n);
  const t = norm01(v, lo, hi);
  const band = Math.min(k - 1, Math.floor(t * k)); // t == 1 tomberait sur la bande k (hors)
  return lo + (hi - lo) * ((band + 0.5) / k);
}

/** membres `color.*` à jumeau NUMÉRIQUE (const-foldés ; sous-graphe dag sinon) — LA source
 * unique du const-fold, patron exact de COLOR_NUM_CTORS. */
export const COLOR_NS_FNS: Readonly<Record<string, (args: number[]) => number>> = {
  relLuminance: (a) => relLuminance(a[0]),
  contrast: (a) => contrast(a[0], a[1]),
  over: (a) => over(a[0], a[1]),
  multiply: (a) => multiply(a[0], a[1]),
  screen: (a) => screen(a[0], a[1]),
  overlay: (a) => overlay(a[0], a[1]),
  oklch: (a) => oklch(a[0], a[1], a[2]),
  withHue: (a) => withHue(a[0], a[1]),
  withChroma: (a) => withChroma(a[0], a[1]),
  withLightness: (a) => withLightness(a[0], a[1]),
  mixHue: (a) => mixHue(a[0], a[1], a[2]),
  seq: (a) => seq(a[0], a[1], a[2], a[3], a[4]),
  div: (a) => div(a[0], a[1], a[2], a[3], a[4]),
  cat: (a) => cat(a[0], a[1], a[2]),
  quantize: (a) => quantize(a[0], a[1], a[2], a[3]),
};
// ANTI-PROTOTYPE (convention du dépôt, cf. BUILTINS/NAMESPACES) : la table est lookupée par
// nom SOURCE (`color.<field>`). ÉTAT EXACT : l'infer rejette `color.constructor(…)` AVANT le
// dag (« color.constructor est inconnu »), donc le prototype null — comme le
// `hasOwnProperty` du site d'appel — est une DÉFENSE EN PROFONDEUR, pas une garde
// actuellement franchissable. On la pose quand même parce que la table est publique et que
// tout futur consommateur qui la lirait sans passer par l'infer hériterait du piège.
Object.setPrototypeOf(COLOR_NS_FNS, null);

// ── ALLOCATION : pourquoi ces conversions rendent un TUPLE, et non un registre ───
// Tentation naturelle (« les trois zéros » de CLAUDE.md) : faire écrire ces fonctions dans un
// Float64Array de module pour supprimer le tuple, puisque `oklabMix` est appelé PAR INSTANCE
// par le générateur de peinture de `scene-pack`. MESURÉ, et c'est l'inverse :
//   · en octets, aucune différence — V8 SCALAR-REMPLACE le tuple, qui n'échappe pas
//     (0,4 o/appel mesuré, du bruit de GC) ;
//   · en débit, le registre est ~6,5 % PLUS LENT (229 vs 215 ns/appel, N=3M, best-of-5) :
//     le tableau de module, lui, ÉCHAPPE — V8 ne peut plus l'éliminer et paie le trafic
//     mémoire que les locales scalaires évitaient.
// Deuxième tentative, même verdict : FACTORISER le dépack (`toOklab(c)` partagé par adjustL /
// oklabMix / toLch) coûte ~6 % de plus (226 vs 213 ns/appel, 3 tours ALTERNÉS) — V8 n'inline pas
// cette frame dans la boucle chaude. Le dépack reste donc écrit sur place aux trois sites ; ce
// qui est factorisé, ce sont les MATRICES Ottosson (linearToOklab/oklabToLinear), c'est-à-dire
// la partie où une divergence serait un BUG, pas trois appels identiques.
// Donc : tuple non-échappant = déjà 0 alloc en pratique ET plus rapide. Ne pas « optimiser »
// ceci en registre partagé ni en helper de dépack — c'est mesuré, pas supposé. (Ce qui A payé,
// au même endroit : dérouler la fermeture par-canal de `composite`, ~40 % — voir son commentaire.)
function linearToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
function oklabToLinear(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b, m_ = L - 0.1055613458 * a - 0.0638541728 * b, s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
}
