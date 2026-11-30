// src/flux/lang/present.ts — P2 étape 4a : le registry D2 kind→présentation (spec §3.2.6).
//
// `registry := merge(reg(κ), opMeta(e))` : le KIND donne le défaut de présentation
// (mode/échelle/refLines/cssClass), l'OP racine du sink le raffine (rsi pose 30/70).
// Module PUR (aucune dépendance chart) : le host 4b le consomme pour fabriquer des
// entrées d'affichage ; l'éditeur pour la coloration sémantique (même vocabulaire, §3.2.6
// règle 5). TOTAL par construction : tout Kind reçoit une Presentation, jamais de throw
// (⊤/⊥/consommés → mode 'none' — l'inférence a déjà gaté [ErrPlot] en amont).

import type { AssetTag, Dim, Kind } from './kinds.ts';
import { isRealAssetTag, isSentinelComp } from './kinds.ts';
import { showMeasLabel, showMeasUnits } from './units.ts';

/** L'échelle Y d'une colonne (règle 1-2 §3.2.6). */
export type Scale =
  | { t: 'shared-price' } // overlay : l'axe prix partagé
  | { t: 'fixed'; lo: number; hi: number } // [lo,hi] fixe (osc borné, angle)
  | { t: 'sym0' } // ± symétrique autour de 0 (level, slope)
  | { t: 'around1' } // autour de 1 (ratio, multiplicatif)
  | { t: 'signed-auto' } // auto signé : [0,max] si la série est ≥0 (volume)
  | { t: 'zero-max' } // [0,max] (barspan — décompte)
  | { t: 'auto' } // auto-échelle (pv, num, dims composées A3, osc(-∞,∞) A5)
  | { t: 'none' }; // pas d'axe Y (marks/colorbars/consommés)

/** Le glyphe de rendu (§3.2.6 règle 6) — enum host-allowlisté ; `line` = défaut inféré du kind. */
export type GlyphStyle = 'line' | 'histogram' | 'columns' | 'stepline' | 'area' | 'circles' | 'cross';
export const GLYPH_STYLES: ReadonlySet<string> = new Set(['line', 'histogram', 'columns', 'stepline', 'area', 'circles', 'cross']);

/** Les overrides authorés du bloc de `plot`/`fill`/`mark` (§3.2.6 règle 6). Structure PLATE
 * (données pures, aucune dépendance AST) : `present-override.ts` la remplit depuis le bloc
 * générique, `applyOverride` la superpose au défaut inféré du kind — UNE seule source. */
export interface PresentOverride {
  /** placement forcé : `overlay` = axe prix partagé ; `pane` = pane séparé. */
  placement?: 'overlay' | 'pane';
  /** échelle forcée : `shared` = axe prix partagé ; `own` = axe propre (secondaire / pane). */
  scale?: 'own' | 'shared';
  title?: string;
  precision?: number;
  width?: number;
  offset?: number;
  glyph?: GlyphStyle;
  /** refLines authorées (un osc custom déclare ses 30/70/80) — fusionnées aux guides du kind. */
  guides?: number[];
}

export interface Presentation {
  /** overlay ⟺ partage l'axe prix ; sinon pane ; signal→marks ; dir→colorbars ; canaux→none. */
  mode: 'overlay' | 'pane' | 'marks' | 'colorbars' | 'none';
  scale: Scale;
  /** lignes de référence horizontales (valeurs dans l'échelle de la colonne), triées. */
  refLines: number[];
  /** coloration sémantique : UN vocabulaire éditeur+chart (§3.2.6 règle 5, tokens.css). */
  cssClass: string;
  /** étiquette de dimension (A3 : « P²·V⁻¹ ») pour légende/a11y ; null si sans objet. */
  dimLabel: string | null;
  /** L'UNITÉ de l'axe Y, LUE au tag — `'km'`, `'m·s⁻¹'` ; null = aucune unité nommée (l'axe
   * reste celui du host). L'affichage LIT le tag, ne l'écrit jamais (pare-feu §6.5 pt 7).
   * `null` hors mesure ⇒ tout programme non-taggé reste byte-identique (I7, miroir du
   * fast-path `measFolds.size === 0` : empreinte nulle hors du cas taggé).
   *
   * DEUX PRODUCTEURS, un seul champ : **A14** `meas[u]` (units §6 — la map SANS le bit, cf.
   * `case 'num'`) et **A9** le tag d'actif (`assetUnit` — quote de `price`/`level`/`pv`, base
   * de `volume`, paire de `fx`, §6.5 pt 1/5). Liste ÉNUMÉRÉE, rien d'extrapolé : un `slope`
   * ou un `P²` composé n'a PAS d'unité nommée (`dimLabel` porte déjà la lentille dimensionnelle). */
  unit: string | null;
  /** unités INCOMPATIBLES sur un même axe. Invariant : `unitMixed ⇒ unit === null` (aucun
   * symbole honnête n'existe pour un axe mixte ; le libellé est affaire de rendu).
   *
   * Posé au JOINT des colonnes co-tracées (`sinkPresentation`, indicator.ts) — côté A14 c'est
   * le SEUL point de détection possible : un `⊔` de tags droppe l'annotation (num nu), donc
   * « there is no ⊤meas value to detect ; the warning lives at the PANE, not in the type »
   * (units §6). Côté A9 la source est PAR-COLONNE — une quote élargie `⊤quote` est, elle,
   * OBSERVABLE dans le kind (§6.5 pt 1/3) : `assetUnit` la pose, le joint la propage. */
  unitMixed: boolean;
  /** decimal(scale) A11 : décimales de formatage ; null = défaut du host (override `precision` supplante). */
  precision: number | null;
  /** glyphe de rendu (§3.2.6 règle 6) — `line` par défaut ; override `style` supplante. */
  glyph: GlyphStyle;
  /** titre authoré (override `title`) ; null = dérivé du label / kind. */
  title: string | null;
  /** épaisseur de trait authorée en px (override `width`) ; null = défaut du host. */
  width: number | null;
  /** décalage temporel authoré en barres, SIGNÉ (#8 : <0 = vers le passé, >0 = vers le futur —
   * dessin en espace x seulement, la valeur reste celle de sa barre : jamais non-causal) ; 0 = aucun. */
  offset: number;
  /** descripteur a11y FR inféré du kind (§3.2.6/§4.3) — la base de def.description. */
  a11y: string;
}

/** Raffinement par l'op racine du sink (règle 4 : refLines conventionnelles = opMeta, pas le kind). */
export interface OpMeta {
  refLines?: number[];
  /** A5 : bornes CONVENTIONNELLES non clampées (correl ±1, adx 0-100) — l'échelle devient
   * une CLAIM auto (pane auto + guides), jamais un axe fixe (seul clamp rend une borne réelle). */
  claim?: boolean;
}

/** opMeta des kernels de la tranche (extensible kernel par kernel avec le catalogue).
 * #7 : les COMPOSITIONS sont résolues par le stamp `SinkSpec.opNames` (opMetaOf — leur racine
 * est un bin/math, jamais un kernel du nom du builtin ; eom a même un kernel sma pour racine). */
export const OP_META: Record<string, OpMeta> = {
  // Clés = le nom qui DÉSIGNE l'opération (H-b.5) : nu pour un builtin, QUALIFIÉ `ns.f` pour un
  // membre de namespace — c'est le stamp que pose `opStampOf`. Le lookup est EXACT, sans repli
  // sur le nom nu : un repli rouvrirait l'ambiguïté qu'on ferme (`vec.count` réhériterait d'un
  // futur `OP_META.count`, alors que `count` nu est un AUTRE builtin). Conséquence assumée : si
  // un nom du PRÉLUDE PLAT math (round/sqrt/log…) gagnait un méta, `math.round` demanderait sa
  // propre entrée. Le mode de défaillance est « méta ABSENT » (repli sur le défaut du kind),
  // jamais « méta FAUX » — et OP_META sert des ref-lines d'INDICATEURS, pas de scalaires math.
  rsi: { refLines: [30, 70] },
  cci: { refLines: [-100, 100] }, // zones ±100 « étirées » (convention CCI, ≡ natif registry.ts) ; fusionnées à la ligne 0 de l'osc centré
  eom: { refLines: [0] }, // composition (dim P²·V⁻¹, pane auto) — l'équilibre facilité/difficulté se lit au zéro
  accumulativeSwingIndex: { refLines: [0] }, // composition (num cumulé, pane auto) — le signe porte le biais directionnel
  connorsRsi: { refLines: [10, 90] }, // composition (§9) — bandes extrêmes 10/90 signature (≡ natif registry band(10)/band(90) ; sans l'entrée, le repli kind donnait la médiane [50] seule — revue B)
  // #14b H-b : les trois seuils WCAG 2.x, en guides de pane — l'auteur VOIT si sa palette
  // passe, au lieu de le déduire. 3 = AA texte large ET contraste non-textuel/UI (1.4.11) ·
  // 4.5 = AA texte normal (1.4.3) · 7 = AAA texte normal (1.4.6). Pas de `claim` : il ne mord
  // que sur une échelle `fixed` (presentationFor) et le kind num est en auto — un drapeau
  // inerte ne s'écrit pas. `color.relLuminance` n'a PAS d'entrée : aucun seuil conventionnel
  // sur une luminance relative, et inventer 0.5 serait du folklore.
  'color.contrast': { refLines: [3, 4.5, 7] },
};

const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
const sup = (n: number): string => String(n).split('').map((c) => SUP[c] ?? c).join('');

/** Étiquette d'exposants d'une dimension composée (A3 : eom = « P²·V⁻¹ »). */
export function dimLabel(dim: Dim): string {
  const parts: string[] = [];
  for (const g of ['P', 'V', 'T', 'I', 'rad'] as const) {
    const e = dim[g];
    if (e === 0) continue;
    parts.push(e === 1 ? g : g + sup(e));
  }
  return parts.join('·') || '∅';
}

const P = (mode: Presentation['mode'], scale: Scale, refLines: number[], cssClass: string, dl: string | null = null, precision: number | null = null, a11y = ''): Presentation =>
  ({ mode, scale, refLines, cssClass, dimLabel: dl, precision, a11y, glyph: 'line', title: null, width: null, offset: 0, unit: null, unitMixed: false });

const NONE = (cssClass: string): Presentation => P('none', { t: 'none' }, [], cssClass);

/** union triée dédupliquée — le merge refLines kind-défaut ∪ opMeta (« (lo+hi)/2 + raffiné »). */
const mergeRefs = (a: number[], b: number[]): number[] =>
  [...new Set([...a, ...b])].filter((x) => Number.isFinite(x)).sort((x, y) => x - y);

/** U-D1.b — l'UNITÉ d'axe lue au tag d'ACTIF (A9, display §6.5). `comp` dit QUELLE composante
 * porte l'unité : la QUOTE là où la dimension porte le facteur P (price/level/pv/money — « la
 * devise est l'UNITÉ de l'espace prix »), la BASE pour un volume (« un décompte de base, jamais
 * une devise », pt 1).
 *
 * Deux gardes, toutes deux load-bearing :
 * - **sentinelle** (`#baseccy`/`#primary` = l'actif/devise IMPLICITE du chart) ⇒ AUCUNE unité :
 *   un programme mono-actif ne gagne pas d'étiquette et reste byte-identique (I7). Un tag
 *   ABSENT (le primaire implicite) suit la même voie.
 * - **⊤ (composante null)** ⇒ élargissement : « unité mixte » (pt 1/3) — mais SEULEMENT sur un
 *   tag d'actif RÉEL ; un tag tout-⊤/sentinelle est un FRAGMENT de l'implicite (R71), pas un
 *   co-tracé multi-devises. Les deux prédicats viennent de kinds.ts (propriétaire A9), jamais
 *   re-dérivés ici. */
function assetUnit(tag: AssetTag | undefined, comp: 'quote' | 'base'): { unit: string | null; unitMixed: boolean } {
  if (!tag) return { unit: null, unitMixed: false }; // primaire implicite du chart
  const c = comp === 'quote' ? tag.quote : tag.base;
  if (c === null) return { unit: null, unitMixed: isRealAssetTag(tag) }; // ⊤ : mixte ssi actif RÉEL
  return isSentinelComp(c) ? { unit: null, unitMixed: false } : { unit: c, unitMixed: false };
}

/** La ligne de dim nommée de la table §3.2.6 (une paire exposants→présentation exacte). */
function dimPresentation(kind: Kind & { k: 'dim' }): Presentation {
  const d = kind.dim;
  const one = (g: keyof Dim) => (['P', 'V', 'T', 'I', 'rad'] as const).every((x) => d[x] === (x === g ? 1 : 0));
  const prec = kind.repr.r === 'decimal' ? kind.repr.scale : null; // A11 : decimal SUIT sa dimension
  if (one('P')) {
    // U-D1.b : `price[B,Q]`/`level[B,Q]` — la QUOTE est l'unité de l'axe des prix (§6.5 pt 1).
    return { ...(kind.pt
      ? P('overlay', { t: 'shared-price' }, [], 'flux-price', null, prec, 'série de prix, tracée sur l’axe des prix partagé') // price
      : P('pane', { t: 'sym0' }, [0], 'flux-level', null, prec, 'écart de prix, pane centré sur zéro')), // level (centré 0)
    ...assetUnit(kind.asset, 'quote') };
  }
  // U-D1.b : `volume[B]` s'étiquette en BASE (coins/actions) — JAMAIS en devise (§6.5 pt 1).
  if (one('V')) return { ...P('pane', { t: 'signed-auto' }, [0], 'flux-volume', null, prec, 'volume, échelle signée'), ...assetUnit(kind.asset, 'base') };
  if (one('T')) return NONE('flux-time'); // time/duration/period : axe x / annotation, pas une série Y
  if (one('I')) {
    return kind.pt
      ? NONE('flux-barindex') // barindex : axe x ordinal / ancrage, jamais une série
      : P('pane', { t: 'zero-max' }, [0], 'flux-barspan', null, prec, 'décompte de barres'); // barspan (décompte)
  }
  // angle : le SEUL producteur du catalogue est chopZone = angle@deg (A8/§558 — atan·180/π, borné ±90°).
  // Présentation = la demi-rotation de la table §3.2.6 exprimée en DEGRÉS ([−π,π] ≡ [−180°,180°]) — l'échelle
  // radian clipperait ~93 % du signal chopZone aux rails. Le TAG d'unité @deg|@rad d'A8 (axe de treillis,
  // miroir de trepr/period) reste une tranche à part : il ne devient OBSERVABLE qu'avec un 2ᵉ producteur
  // d'unité — @rad n'en a aucun aujourd'hui.
  if (one('rad')) return P('pane', { t: 'fixed', lo: -180, hi: 180 }, [0], 'flux-angle', null, prec, 'angle en degrés, de −180° à 180°');
  // U-D1.b : `pv[Q]` / `money[Q] ≡ decimal pv[Q]` — la base est DROPPÉE au ×, la quote SURVIT
  // comme unité (§6.5 pt 1 ; asset-currency §3.2 : « un montant en devise, base-agnostique »).
  if (d.P === 1 && d.V === 1 && d.T === 0 && d.I === 0 && d.rad === 0) return { ...P('pane', { t: 'auto' }, [0], 'flux-pv', null, prec, 'flux prix-volume, centré sur zéro'), ...assetUnit(kind.asset, 'quote') };
  if (d.P === 1 && d.I === -1 && d.V === 0 && d.T === 0 && d.rad === 0) return P('pane', { t: 'sym0' }, [0], 'flux-slope', null, prec, 'pente (prix par barre), centrée sur zéro');
  // A3 : dimension composée NON-nommée = PLOTTABLE — pane auto, étiquetée par ses exposants.
  return P('pane', { t: 'auto' }, [], 'flux-dim', dimLabel(d), prec, `grandeur ${dimLabel(d)}, échelle automatique`);
}

/**
 * La table §3.2.6, kind par kind. `opMeta` = le raffinement de l'op racine du sink
 * (résolu par le caller depuis OP_META — règle 4). Total, jamais de throw.
 */
export function presentationFor(kind: Kind | undefined, opMeta?: OpMeta): Presentation {
  let base = basePresentation(kind);
  // A5 : une borne conventionnelle (claim) n'est PAS un axe fixe — auto-échelle, les bornes
  // rejoignent les guides (l'utilisateur les VOIT sans que l'axe soit menotté).
  if (opMeta?.claim && base.mode === 'pane' && base.scale.t === 'fixed') {
    base = { ...base, scale: { t: 'auto' }, refLines: mergeRefs(base.refLines, [base.scale.lo, base.scale.hi]) };
  }
  if (opMeta?.refLines?.length && base.mode === 'pane') {
    return { ...base, refLines: mergeRefs(base.refLines, opMeta.refLines) };
  }
  return base;
}

function basePresentation(kind: Kind | undefined): Presentation {
  if (!kind) return P('pane', { t: 'auto' }, [], 'flux-num'); // colonne non-annotée : fallback num
  switch (kind.k) {
    case 'dim':
      return dimPresentation(kind);
    case 'osc': {
      const loF = Number.isFinite(kind.lo), hiF = Number.isFinite(kind.hi);
      if (loF && hiF) return P('pane', { t: 'fixed', lo: kind.lo, hi: kind.hi }, [(kind.lo + kind.hi) / 2], 'flux-osc', null, null, `oscillateur borné de ${kind.lo} à ${kind.hi}`);
      // A4/A5 : borne(s) infinie(s) = claim auto-échelle ; refLine = 0 (centré 0) ou la borne finie.
      // DOUBLEMENT non-borné (OSC_FULL : cci/roc/trix/fisher/kst/tsi/smiErgodic/rvi/coppock…) =
      // oscillateur CENTRÉ ZÉRO → sym0 (paneScale auto-absmax, ± symétrique) ≡ le natif registry
      // (décision owner 2026-07-09 — l'auto-minmax décentrait le zéro). SEMI-borné (osc(0,∞)
      // ulcerIndex…) : pas centré → auto inchangé.
      if (!loF && !hiF) return P('pane', { t: 'sym0' }, [0], 'flux-osc', null, null, 'oscillateur centré sur zéro, échelle symétrique');
      const ref = loF ? kind.lo : kind.hi;
      return P('pane', { t: 'auto' }, [ref], 'flux-osc', null, null, 'oscillateur à borne ouverte, échelle automatique');
    }
    case 'ratio': {
      const base = P('pane', { t: 'around1' }, [1], 'flux-ratio', null, null, 'rapport multiplicatif, autour de 1');
      // U-D1.b : `fx[Q1/Q2]` s'étiquette comme un TAUX — « USD/EUR », jamais comme un prix
      // (§6.5 pt 5 ; la paire est ORDONNÉE, directionnelle). Une composante sentinelle nomme
      // la devise IMPLICITE du chart, pas une paire réelle ⇒ aucune étiquette (garde I7).
      if (kind.fx && !isSentinelComp(kind.fx.num) && !isSentinelComp(kind.fx.den)) {
        return { ...base, unit: `${kind.fx.num}/${kind.fx.den}` };
      }
      return base;
    }
    case 'signal':
      return P('marks', { t: 'none' }, [], 'flux-signal', null, null, 'marqueurs d’événements'); // mark/fill/colorbars — jamais une ligne
    case 'dir':
      return P('colorbars', { t: 'none' }, [], 'flux-dir', null, null, 'direction discrète (−1, 0, +1)'); // discret {-1,0,+1}, jamais une ligne
    case 'num':
      // A14 (units §6) : l'étiquetage du pane LIT le tag meas (le précédent identité-
      // d'instrument, display §6.5, étendu) — le mode/l'échelle restent le fallback num.
      // `unit` = la map SANS le bit (l'axe d'un relevé °C et celui d'un écart °C portent tous
      // deux « °C ») ; l'a11y, elle, garde le bit — c'est un descripteur de TYPE.
      // a11y = rendu d'ÉTIQUETTE (`showMeasLabel` : alias SI + bit) — « mesure en N » vaut mieux
      // qu'une map épelée pour un lecteur d'écran. Le rendu DIAGNOSTIC (littéral) est ailleurs.
      if (kind.meas) return { ...P('pane', { t: 'auto' }, [], 'flux-num', null, null, `mesure en ${showMeasLabel(kind.meas)}, échelle automatique`), unit: showMeasUnits(kind.meas) };
      return P('pane', { t: 'auto' }, [], 'flux-num', null, null, 'valeur sans dimension, échelle automatique');
    case 'quantity':
      return P('pane', { t: 'auto' }, [], 'flux-num', null, null, 'valeur à dimension effacée, échelle automatique'); // fallback VISIBLE : l'utilisateur voit l'effacement
    case 'lit':
      // presentable(lit)=true (issue #5) : constante tracée en pane auto ; decimal → precision A11.
      return P('pane', { t: 'auto' }, [], 'flux-num', null, kind.repr.r === 'decimal' ? kind.repr.scale : null, 'constante, échelle automatique');
    case 'vec': {
      const el = basePresentation(kind.el); // « hérite κ » (réduit/indexé) — la représentation (VP) = P3
      return { ...el, cssClass: 'flux-vec' };
    }
    // NOTE cssClass (choix actés vs la lettre de la table, tous inertes au rendu) : un champ de
    // record éclaté porte la classe de SON kind (flux-price…) — plus sémantique que flux-rec-<f>
    // et cohérent avec le natif (bollinger partage boll-band) ; decimal suit sa dimension (la
    // colonne cssClass de la table dit flux-decimal mais son mode dit « suit sa dimension » —
    // la dimension gagne, precision porte le reste) ; les consommés émettent flux-<k> (mode none,
    // jamais rendus — la classe n'existe que pour l'éditeur §10.1).
    case 'record':
      // le lowering ÉCLATE les records au sink (dag.ts Plot) — une colonne record ne devrait
      // jamais atteindre la présentation ; fallback total défensif (jamais de throw).
      return P('pane', { t: 'auto' }, [], 'flux-num');
    case 'depth': // canal z (3D) — consommé
    case 'color': // consommé (fill/colorbars)
    case 'clock': // = l'axe x, consommé par @
    case 'string': // consommé (label/alert/fmt)
    case 'ui':
    case 'fn': // P1-a fns : sorte statique consommée, jamais rendue (gate [Plot] en amont)
    case 'variant':
    case 'map': // S2 containers : représentation cachée, jamais rendus (presentable=false
    case 'set': //   gate [Plot] en amont ; total-défensif ici, patron variant)
    case 'tree': // S3 : même doctrine (hiérarchique, représentation cachée)
    case 'deque': // S4 : même doctrine (anneau, représentation cachée)
    case 'opaque':
    case 'codec': // consommé (éliminateur dédié, net §3) — jamais rendu, comme clock
    case 'sink':
    case 'top':
    case 'bot':
      return NONE('flux-' + kind.k);
  }
}

/**
 * Règle 2 §3.2.6 : co-tracé même pane ⇒ échelle = ⊔ des bornes.
 * fixed⊔fixed = enveloppe ; X⊔X = X ; sinon auto (le join dégénéré reste total).
 */
export function scaleJoin(a: Scale, b: Scale): Scale {
  if (a.t === 'none') return b;
  if (b.t === 'none') return a;
  if (a.t === 'fixed' && b.t === 'fixed') return { t: 'fixed', lo: Math.min(a.lo, b.lo), hi: Math.max(a.hi, b.hi) };
  if (a.t === b.t) return a;
  return { t: 'auto' };
}

/**
 * Superpose les overrides authorés (§3.2.6 règle 6) au défaut inféré du kind. L'intention
 * explicite supplante le défaut, et le kind rend l'override INTELLIGENT : forcer un `level`/
 * `osc` en overlay lui garde SA PROPRE échelle (axe secondaire — une échelle de prix partagée
 * le rendrait invisible) ; un `price` en `pane` devient une ligne auto-échelle. `scale: shared`
 * sur une série non-prix ⇒ `warnScale` (le caller émet [WarnScale] ; la spec en nomme le cas
 * canonique `level`, mais l'invisibilité est identique pour osc/ratio/volume). Placement/échelle
 * ne s'appliquent qu'aux séries traçables (overlay/pane) — un signal (marks) ne devient pas une
 * ligne. Total, jamais de throw. */
export function applyOverride(base: Presentation, ov: PresentOverride | undefined): { pres: Presentation; warnScale: boolean } {
  if (!ov) return { pres: base, warnScale: false };
  let pres = base;
  let warnScale = false;
  if (base.mode === 'overlay' || base.mode === 'pane') {
    let mode: Presentation['mode'] = base.mode;
    let scale: Scale = base.scale;
    if (ov.placement === 'overlay') mode = 'overlay';
    else if (ov.placement === 'pane') mode = 'pane';
    if (ov.scale === 'shared') {
      if (scale.t !== 'shared-price') warnScale = true; // partager l'axe prix rend une série non-prix invisible
      scale = { t: 'shared-price' };
      if (ov.placement !== 'pane') mode = 'overlay'; // l'axe prix partagé ⇒ sur la chart prix
    } else if (ov.scale === 'own' && scale.t === 'shared-price') {
      scale = { t: 'auto' }; // un price forcé à son propre axe
    }
    if (mode === 'pane' && scale.t === 'shared-price') scale = { t: 'auto' }; // un price en pane = ligne auto-échelle
    pres = { ...pres, mode, scale };
    // U-D1 : une série FORCÉE sur un axe qui n'est pas le sien cesse de l'ÉTIQUETER — sinon
    // `plot unit.km(x) { scale: shared }` ferait lire « km » à l'axe des PRIX. La condition est
    // exactement celle de warnScale (échelle naturelle ≠ shared-price) : un `price`, lui, EST
    // shared-price par nature et garde son unité (sa quote EST l'unité de cet axe, §6.5 pt 1).
    if (warnScale) pres = { ...pres, unit: null };
  }
  if (ov.guides && ov.guides.length) pres = { ...pres, refLines: mergeRefs(pres.refLines, ov.guides) };
  if (ov.glyph) pres = { ...pres, glyph: ov.glyph };
  if (ov.title != null) pres = { ...pres, title: ov.title };
  if (ov.precision != null) pres = { ...pres, precision: ov.precision };
  if (ov.width != null) pres = { ...pres, width: ov.width };
  if (ov.offset != null) pres = { ...pres, offset: ov.offset };
  return { pres, warnScale };
}
