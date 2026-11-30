// src/flux/lang/units.ts — A14 `meas[u]` : catalogue de symboles d'unités + algèbre de tag
// (DESIGN-flux-units.md, plan SCELLÉ ; amendement de kind gouverné, lang §3.2.8 A14).
//
// Ce module est la SOURCE UNIQUE de l'axe meas : le treillis (kinds.ts) lit les .tag,
// l'inférence (infer.ts) lit les .fold — jamais deux dérivations de la même règle.
//
// ROUTINE DE CONVERSION ÉPINGLÉE (§8.1① — rejoint det-math/decimal/canonical-na) :
//   • chaque symbole déclare un facteur RATIONNEL EXACT vers le canonique de sa famille
//     (composé en BigInt, réduit par gcd — jamais un flottant intermédiaire) ;
//   • le fold appliqué à une valeur est `y = (x·n + a) / d` en f64, ordre FIXE
//     (mul, add, div), en OMETTANT chaque étape neutre (n=1 / a=0 / d=1) — n, a, d
//     sont les images f64 correctly-rounded (Number(BigInt), demi-pair ECMA-262 —
//     DÉTERMINISTE cross-moteur) du rationnel réduit. Pour TOUTE conversion RÉALISTE
//     (facteurs power-1, et composites jusqu'à la puissance 3 : longueur/aire/volume —
//     `mi³` = 201168³ < 2^53) ils sont des ENTIERS EXACTS ⇒ le fold est EXACT. Aux
//     puissances ABSURDES (`mi⁴⁺`, `km⁶`, facteur > 2^53) `Number(BigInt)` arrondit :
//     le fold cède gracieusement à l'exactitude f64 — jamais un crash, jamais un
//     non-déterminisme (les DEUX moteurs relisent LE MÊME const arrondi).
//   • le fold s'abaisse en nœuds DAG const-arithmétiques ORDINAIRES ⇒ interpréteur ≡
//     WASM byte-identique PAR CONSTRUCTION, à TOUTE puissance (I7 tient inconditionnellement ;
//     l'arrondi éventuel est partagé, pas divergent).
//   Toute évolution du catalogue ou de la routine = bump FLUXC_VERSION (build-hash,
//   « pinned + versioned », units §3 / lang §8.1①).

// ── version du catalogue (jointe au manifeste ; le build-hash suit FLUXC_VERSION) ──

export const UNITS_CATALOGUE_VERSION = 'units-v1';

// ── rationnels exacts (BigInt, réduits, dénominateur > 0) ───────────────────

export interface Rat {
  n: bigint;
  d: bigint;
}

const bgcd = (a: bigint, b: bigint): bigint => {
  let x = a < 0n ? -a : a, y = b < 0n ? -b : b;
  while (y) { const t = x % y; x = y; y = t; }
  return x;
};

/** Borne de TOTALITÉ des exposants de map (§3.2.7-classe) : ratPow itère |e| fois — un
 * exposant non borné (parse `m⁹⁹⁹⁹⁹⁹⁹⁹⁹` ou pow(x, 1e15)) serait un DoS du compilateur.
 * 12 couvre tout composite physique réel (m⁴ max au catalogue, marges comprises). */
export const MEAS_EXP_MAX = 12;

export const rat = (n: bigint, d: bigint = 1n): Rat => {
  if (d === 0n) throw new Error('rationnel à dénominateur nul (catalogue invalide)');
  const s = d < 0n ? -1n : 1n;
  const g = bgcd(n, d) || 1n;
  return { n: (s * n) / g, d: (s * d) / g };
};
export const RAT1: Rat = rat(1n);
const ratMul = (a: Rat, b: Rat): Rat => rat(a.n * b.n, a.d * b.d);
const ratDiv = (a: Rat, b: Rat): Rat => {
  if (b.n === 0n) throw new Error('division rationnelle par zéro (catalogue invalide)');
  return rat(a.n * b.d, a.d * b.n);
};
const ratSub = (a: Rat, b: Rat): Rat => rat(a.n * b.d - b.n * a.d, a.d * b.d);
/** puissance ENTIÈRE (exposants de map, |e| petit) — négatif = réciproque. */
const ratPow = (a: Rat, e: number): Rat => {
  let acc = RAT1;
  const base = e < 0 ? ratDiv(RAT1, a) : a;
  for (let i = 0; i < Math.abs(e); i++) acc = ratMul(acc, base);
  return acc;
};
export const ratIsOne = (a: Rat): boolean => a.n === 1n && a.d === 1n;

// ── le fold valeur : y = (x·n + a) / d, f64, ordre fixe, étapes neutres omises ──

/** Image f64 du rationnel affine composé — les nœuds const que l'abaissement émet.
 * `n`/`a`/`d` sont correctly-rounded depuis le BigInt réduit (exacts < 2^53, tout le v1). */
export interface Fold {
  n: number; // multiplicateur (1 = neutre)
  a: number; // terme additif (0 = neutre ; affine seulement, §4)
  d: number; // diviseur (1 = neutre)
}

export const FOLD_ID: Fold = { n: 1, a: 0, d: 1 };
export const foldIsId = (f: Fold): boolean => f.n === 1 && f.a === 0 && f.d === 1;
const foldOfRat = (r: Rat): Fold => ({ n: Number(r.n), a: 0, d: Number(r.d) });

// ── catalogue v1 (tranche : famille longueur ; s'étend par étapes scellées) ──

export interface SymbolDef {
  /** nom de CODE (position cible de toUnit/valueIn, constructeur unit.*, map `unit:`) — ASCII. */
  name: string;
  /** symbole d'AFFICHAGE (fmt.meas, diagnostics) — Unicode admis (°C…). */
  display: string;
  family: string;
  /** puissance de la famille de base (§2 « derived-unit symbols ») : L = length³, ha = length².
   * Les symboles canoniques sont TOUJOURS puissance 1. */
  power: number;
  /** facteur exact vers canonique^power (rationnel épinglé) : L → 1/1000 de m³, ha → 10⁴ m². */
  factor: Rat;
  /** température seulement (§4) : x_canonique = x·slope + offset (rationnels exacts). */
  affine?: { slope: Rat; offset: Rat };
}

interface FamilyDef {
  /** symbole canonique de la famille (cible d'unification de collision, §2) — puissance 1. */
  canonical: string;
  /** famille temps (§2) : rate-components ONLY — aucun constructeur, normalisation → s
   * INCONDITIONNELLE à la composition, net pur-temps fermé à toutes les entrées. */
  time?: boolean;
}

/** Familles du catalogue — canonique par famille (la cible de collision). */
const FAMILIES: Record<string, FamilyDef> = {
  length: { canonical: 'm' },
  mass: { canonical: 'g' },
  data: { canonical: 'B' },
  px: { canonical: 'px' },
  time: { canonical: 's', time: true },
  temperature: { canonical: 'K' },
};
Object.setPrototypeOf(FAMILIES, null);

const sym = (name: string, family: string, factor: Rat, opts: { display?: string; power?: number } = {}): SymbolDef =>
  ({ name, display: opts.display ?? name, family, power: opts.power ?? 1, factor });

/** Symboles du catalogue v1 — CLOS, épinglé, versionné (§3 : SI + imperial + data + px ;
 * L/ha en puissance-de-famille ; s/min/h = composantes de taux SEULEMENT). Clé = nom de code.
 * Facteurs = rationnels EXACTS définitionnels (in = 254/10⁴ m, lb = 45359237/10⁵ g). */
const SYMBOLS: Record<string, SymbolDef> = {
  // longueur (canon m) — SI + imperial
  mm: sym('mm', 'length', rat(1n, 1000n)),
  cm: sym('cm', 'length', rat(1n, 100n)),
  dm: sym('dm', 'length', rat(1n, 10n)),
  m: sym('m', 'length', RAT1),
  km: sym('km', 'length', rat(1000n)),
  // NOTE : nom de CODE `inch` — `in` est un token RÉSERVÉ de la grammaire (compréhensions
  // `for s in v`) : unit.in(5)/toUnit(x, in) ne PARSERAIENT pas. Le précédent nom≠affichage
  // (°C→C) s'applique : affichage « in », alias string « in » (DISPLAY_ALIAS). 0 grammaire.
  inch: sym('inch', 'length', rat(254n, 10000n), { display: 'in' }),
  ft: sym('ft', 'length', rat(3048n, 10000n)),
  yd: sym('yd', 'length', rat(9144n, 10000n)),
  mi: sym('mi', 'length', rat(1609344n, 1000n)),
  // aire / volume — puissances de longueur (§2 derived-unit symbols)
  ha: sym('ha', 'length', rat(10000n), { power: 2 }),
  L: sym('L', 'length', rat(1n, 1000n), { power: 3 }),
  dL: sym('dL', 'length', rat(1n, 10000n), { power: 3 }),
  cL: sym('cL', 'length', rat(1n, 100000n), { power: 3 }),
  mL: sym('mL', 'length', rat(1n, 1000000n), { power: 3 }),
  // masse (canon g) — SI + imperial (avoirdupois exact : lb ≜ 453.59237 g)
  mg: sym('mg', 'mass', rat(1n, 1000n)),
  g: sym('g', 'mass', RAT1),
  kg: sym('kg', 'mass', rat(1000n)),
  oz: sym('oz', 'mass', rat(45359237n, 1600000n)),
  lb: sym('lb', 'mass', rat(45359237n, 100000n)),
  // données (canon B) — préfixes décimaux ET binaires (§2)
  B: sym('B', 'data', RAT1),
  KB: sym('KB', 'data', rat(1000n)),
  MB: sym('MB', 'data', rat(1000000n)),
  GB: sym('GB', 'data', rat(1000000000n)),
  TB: sym('TB', 'data', rat(1000000000000n)),
  KiB: sym('KiB', 'data', rat(1024n)),
  MiB: sym('MiB', 'data', rat(1048576n)),
  GiB: sym('GiB', 'data', rat(1073741824n)),
  TiB: sym('TiB', 'data', rat(1099511627776n)),
  // écran (famille à part, sans facteur)
  px: sym('px', 'px', RAT1),
  // temps (canon s) — COMPOSANTES DE TAUX seulement (§2 : pas de constructeur, pont = A10)
  s: sym('s', 'time', RAT1),
  min: sym('min', 'time', rat(60n)),
  h: sym('h', 'time', rat(3600n)),
  // température (canon K, offset 0) — LA famille affine v1 (§4) : offsets DÉFINITIONNELS
  // exacts (°C : 273.15 = 5463/20 ; °F : slope 5/9, offset 45967/180). `factor` = la PENTE
  // (la règle delta/slopeⁿ des composites — un point n'entre jamais en composition, §4).
  K: { name: 'K', display: 'K', family: 'temperature', power: 1, factor: RAT1, affine: { slope: RAT1, offset: rat(0n) } },
  C: { name: 'C', display: '°C', family: 'temperature', power: 1, factor: RAT1, affine: { slope: RAT1, offset: rat(5463n, 20n) } },
  F: { name: 'F', display: '°F', family: 'temperature', power: 1, factor: rat(5n, 9n), affine: { slope: rat(5n, 9n), offset: rat(45967n, 180n) } },
};
Object.setPrototypeOf(SYMBOLS, null);

/** alias d'affichage → nom de code (les strings `unit:"°C"` du design résolvent en C). */
const DISPLAY_ALIAS: Record<string, string> = { '°C': 'C', '°F': 'F', in: 'inch' };
Object.setPrototypeOf(DISPLAY_ALIAS, null);

/** Constructeurs affines duaux (§4) : `unit.tempC(20)` → point, `unit.tempCDelta(5)` → delta.
 * Les symboles affines n'ont PAS de constructeur nu (unit.C serait bitless — illégal standalone). */
export const AFFINE_CTORS: Record<string, { sym: string; bit: MeasBit }> = {
  tempK: { sym: 'K', bit: 'point' },
  tempKDelta: { sym: 'K', bit: 'delta' },
  tempC: { sym: 'C', bit: 'point' },
  tempCDelta: { sym: 'C', bit: 'delta' },
  tempF: { sym: 'F', bit: 'point' },
  tempFDelta: { sym: 'F', bit: 'delta' },
};
Object.setPrototypeOf(AFFINE_CTORS, null);

export const unitSymbol = (name: string): SymbolDef | null => SYMBOLS[name] ?? null;
export const UNIT_SYMBOL_NAMES: readonly string[] = Object.freeze(Object.keys(SYMBOLS).sort());

/** La SURFACE du langage apportée par A14 (noms que l'utilisateur TAPE) — consommée par le
 * LINT closed-pack du writer (P4-A F2, anti-drift : dérivée, jamais énumérée à la main).
 * Symboles (cibles toUnit/valueIn) + constructeurs affines + espaces/verbes/sorties. */
export const UNIT_SURFACE_NAMES: readonly string[] = Object.freeze([
  ...Object.keys(SYMBOLS), 'unit', 'meas', 'toUnit', 'value', 'valueIn',
].sort());
export const isTimeFamily = (family: string): boolean => !!FAMILIES[family]?.time;

// ── le tag meas — map symbole→exposant canonique-triée + bit affine (§2/§4) ──

/** Bit affine (§4) : les unités linéaires sont bit-dégénérées (absent). Un composite
 * (|map| ≠ 1 ou exposant ≠ 1) est TOUJOURS bitless (delta-derived, §4). */
export type MeasBit = 'point' | 'delta';

export interface MeasTag {
  /** exposants par symbole, triés par nom de code, exposants ≠ 0. */
  units: ReadonlyArray<{ sym: string; exp: number }>;
  /** bit point|delta — UNIQUEMENT sur un symbole affine standalone puissance 1 (§4). */
  bit?: MeasBit;
}

export const measTagOf = (sym: string, bit?: MeasBit): MeasTag =>
  ({ units: [{ sym, exp: 1 }], ...(bit ? { bit } : {}) });

/** La jambe temps du pont A10 (§2, les arêtes temps) : une `duration` MACHINE entre en
 * ×/÷ comme la map exacte {s:1} — dans la tranche P2 une durée VAUT des secondes f64
 * (time−time), le facteur de jambe est donc 1 ; le backing int64-ns (quantize half-even,
 * hors-portée→na) arrive avec le moteur A10 et ne changera que le facteur épinglé ici. */
export const SECONDS_LEG: MeasTag = { units: [{ sym: 's', exp: 1 }] };

export function measTagEq(a: MeasTag, b: MeasTag): boolean {
  if ((a.bit ?? null) !== (b.bit ?? null)) return false;
  return measScaleEq(a, b);
}

/** égalité de la MAP seule (l'échelle), bit ignoré — le gate de map de `±` (le bit suit
 * ensuite les arêtes [Add], §4). */
export function measScaleEq(a: MeasTag, b: MeasTag): boolean {
  if (a.units.length !== b.units.length) return false;
  return a.units.every((u, i) => u.sym === b.units[i].sym && u.exp === b.units[i].exp);
}

/** tag = un symbole AFFINE standalone puissance 1 (le seul porteur licite d'un bit, §4). */
export const isAffineStandalone = (t: MeasTag): boolean =>
  t.units.length === 1 && t.units[0].exp === 1 && !!SYMBOLS[t.units[0].sym]?.affine;

/** Le dispatch point des produits (§4, PRÉ-EMPTE les génériques) : un POINT n'entre jamais
 * en ×/÷ — SAUF le canonique K offset-0, admis K-LINÉAIRE (bit strippé ; un résultat
 * standalone re-entre `delta` par la règle de sortie de composite). */
export function measProductLeg(t: MeasTag): MeasTag | 'point-blocked' {
  if (t.bit !== 'point') return t;
  const def = SYMBOLS[t.units[0]?.sym];
  if (def?.affine && def.affine.offset.n === 0n) return { units: t.units };
  return 'point-blocked';
}

/** Règle de re-entry de sortie de composite (§4, « le bit à la SORTIE ») : un résultat qui
 * nette à un symbole affine standalone puissance 1 re-entre au monde à-bit-obligatoire en
 * DELTA — la seule lecture structurellement saine (un composite n'a pas de mémoire de bit,
 * et aucun POINT ne survit à l'entrée d'un produit). */
const finishComposedUnits = (units: Array<{ sym: string; exp: number }>): MeasTag => {
  const t: MeasTag = { units };
  return isAffineStandalone(t) ? { units, bit: 'delta' } : t;
};

const SUP = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'] as const;
const supExp = (e: number): string => {
  if (e === 1) return '';
  const s = String(Math.abs(e)).split('').map((c) => SUP[Number(c)]).join('');
  return (e < 0 ? '⁻' : '') + s;
};

// ── noms COMPOSÉS d'affichage (§6) — une re-épellation EXACTE, jamais un re-calibrage ──

/** Clé d'identité d'une map d'exposants : `sym^exp` joints, dans l'ordre de la map (triée par
 * nom de code — l'invariant d'IDENTITÉ de `MeasTag`). Un tag forgé non trié ne matchera aucune
 * entrée et retombera sur le rendu littéral : dégradation TOTALE, jamais une fausse étiquette. */
const compositeKey = (units: MeasTag['units']): string => {
  let k = '';
  for (const u of units) k += (k === '' ? '' : '·') + u.sym + '^' + u.exp;
  return k;
};

/**
 * Unités SI DÉRIVÉES à nom spécial, pour l'AFFICHAGE seul.
 *
 * **La propriété porteuse : la clé porte les SYMBOLES eux-mêmes, pas leurs familles.** Donc
 * `kg·m·s⁻²` rend « N » tandis que `g·m·s⁻²` — un MILLI-newton — reste littéral. Un alias qui
 * matcherait à la famille près afficherait une valeur fausse d'un facteur 1000 ; la clé
 * symbole-exacte rend cette faute **structurellement impossible**, pas seulement testée.
 *
 * **0 symbole neuf au catalogue** (rien à construire, rien à convertir, aucune cible `toUnit`),
 * 0 sorte, 0 algèbre : `measTagEq` / `toUnit` / les gates `±` ne voient JAMAIS ces noms — ils ne
 * comparent que des maps. C'est purement l'étage de RENDU. Et comme `showMeasTag` délègue ici,
 * un alias atteint d'un coup l'étiquette d'axe, le descripteur a11y, `fmt.meas` et les
 * diagnostics : UN seul point de vérité (le bénéfice de la factorisation U-D1).
 *
 * **Périmètre** = les dérivées SI ATTEIGNABLES depuis nos familles {longueur, masse, temps} —
 * chacune vérifiée productible par l'algèbre réelle (test bout-en-bout). Sont exclus :
 * - **`Hz` (s⁻¹) définitivement** — une map nette PUR-TEMPS est `[ErrDim]` (§2, le mur du
 *   second-domicile) : `meas[s⁻¹]` ne peut pas exister, l'inscrire serait du code MORT ;
 * - les dérivées à générateur absent (V, Ω, lm… — courant/lumière ne sont pas des familles) ;
 * - un alias à UN seul symbole — ce serait un doublon du catalogue (d'où le fast-path ci-dessous).
 *
 * **Couple (N·m) partage la map de `J`** : le SI les distingue par CONVENTION d'usage, pas par
 * dimension — aucun système de types ne peut les séparer ici. On rend « J », le défaut
 * conventionnel ; qui veut un couple lit la map. Frontière NOMMÉE, pas un oubli.
 */
export const MEAS_COMPOSITE_NAMES: Readonly<Record<string, string>> = (() => {
  const t: Record<string, string> = {
    'kg^1·m^1·s^-2': 'N',   // force
    'kg^1·m^2·s^-2': 'J',   // énergie / travail (≡ couple N·m, cf. supra)
    'kg^1·m^2·s^-3': 'W',   // puissance
    'kg^1·m^-1·s^-2': 'Pa', // pression
  };
  Object.setPrototypeOf(t, null); // patron SYMBOLS/FAMILIES : jamais un hit sur `constructor`
  return Object.freeze(t);        // EXPORTÉE ⇒ gelée (patron UNIT_SYMBOL_NAMES) : sous pare-feu
})();                             // de déterminisme, une table de rendu mutable déplacerait des
                                  // octets de goldens/manifeste depuis n'importe quel import.

/** La map LITTÉRALE, symbole par symbole : `m`, `km·h⁻¹`, `kg·m·s⁻²` — numérateur avant
 * dénominateur (la map reste triée-par-nom pour l'IDENTITÉ). JAMAIS d'alias SI : c'est la
 * forme qui montre de quoi une unité est FAITE. Le propriétaire unique du rendu de map. */
function literalUnits(t: MeasTag): string {
  const shown = [...t.units].sort((a, b) =>
    a.exp > 0 !== b.exp > 0 ? (a.exp > 0 ? -1 : 1) : a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0);
  return shown.map((u) => `${SYMBOLS[u.sym]?.display ?? u.sym}${supExp(u.exp)}`).join('·');
}

/** La MAP d'unités pour une ÉTIQUETTE : `m`, `km·h⁻¹`, `°C`, et le nom SI dérivé quand la map
 * en est un (`N`, `J`…) — SANS le bit `point|delta` (design §2/§4).
 *
 * C'est l'ÉTIQUETTE D'AXE du consommateur d'affichage (§6, display §6.5) et l'argument épinglé
 * de `fmt.meas` : le bit est un fait de TYPE, pas une unité — l'axe d'un relevé °C et celui
 * d'un écart °C portent tous deux « °C » (l'unité d'une différence en Celsius EST le degré
 * Celsius ; « Δ » nomme la grandeur, pas l'unité).
 *
 * **Étiquette ≠ diagnostic.** Ici on nomme ce que le lecteur REGARDE (« N ») ; un diagnostic,
 * lui, doit montrer ce qu'il faut CHANGER — voir `showMeasTag`, littéral par contrat. */
export function showMeasUnits(t: MeasTag): string {
  // Nom SI dérivé (§6) quand la map en EST un, à l'exposant et au symbole près. Le garde
  // `>= 2` est un fast-path : aucun alias n'a moins de 2 symboles (ce serait un doublon du
  // catalogue), donc un tag simple (`km`, `°C`) ne construit jamais de clé. Il est ÉQUIVALENT
  // par construction — pas de mutant pour lui, ce serait un équivalent au catalogue.
  if (t.units.length >= 2) {
    const named = MEAS_COMPOSITE_NAMES[compositeKey(t.units)];
    if (named !== undefined) return named;
  }
  return literalUnits(t);
}

/** Rendu d'ÉTIQUETTE complet = la map d'étiquette (alias SI compris) + le bit `point|delta` :
 * « km », « °C·point », « N ». C'est ce que lit le descripteur a11y — un lecteur d'écran
 * gagne « mesure en N » plutôt que « kilogramme mètre seconde puissance moins deux ».
 * (Un alias n'a jamais de bit : il a ≥ 2 symboles, le bit exige un affine STANDALONE, §4.) */
export function showMeasLabel(t: MeasTag): string {
  const map = showMeasUnits(t);
  return t.bit ? `${map}·${t.bit}` : map;
}

/** Rendu DIAGNOSTIC du tag : `m`, `km·h⁻¹`, `°C·point`, `kg·m·s⁻²` (design §2/§4) = la map
 * LITTÉRALE + le bit. **Jamais d'alias SI, par contrat.**
 *
 * Un message d'erreur explique un DÉSACCORD ou propose une CONVERSION : les deux exigent la
 * forme littérale. « meas[N] + meas[g·m·s⁻²] » cacherait que seul le symbole de masse diffère
 * — le message masquerait exactement ce qu'il est censé montrer ; et `toUnit(_, N)` ne serait
 * pas actionnable (N n'est pas un symbole du catalogue, donc pas une cible de conversion).
 * `showKind` passe par ici, donc tout diagnostic qui affiche un kind hérite du littéral. */
export function showMeasTag(t: MeasTag): string {
  const map = literalUnits(t);
  return t.bit ? `${map}·${t.bit}` : map;
}

// ── l'algèbre de composition ×/÷ (§2) — tag résultat + folds par-opérande ──

/** Résultat d'une composition ×/÷ : le tag (null = full-cancellation → `ratio`, §2) +
 * le fold PAR-OPÉRANDE (chaque symbole non-canonique d'une famille EN COLLISION est
 * converti au canonique SUR SON OPÉRANDE avant l'op — « the same fold toUnit uses »). */
export interface MeasMulResult {
  tag: MeasTag | null;
  foldL: Fold;
  foldR: Fold;
  /** les MÊMES folds en rationnels EXACTS (BigInt) — la forme fusionnée des ×/÷ (infer)
   * fait ses produits n·d en BigInt puis convertit UNE fois (correctly-rounded), jamais
   * un double-arrondi même sur les facteurs extrêmes (mi³, TiB²…). */
  ratL: Rat;
  ratR: Rat;
}

/** exposants d'un opérande, signés par le côté de la barre de fraction. */
type ExpMap = Map<string, number>;
const expMapOf = (t: MeasTag | null, sign: 1 | -1): ExpMap => {
  const m: ExpMap = new Map();
  if (t) for (const u of t.units) m.set(u.sym, sign * u.exp);
  return m;
};

const sortedUnits = (m: ExpMap): Array<{ sym: string; exp: number }> =>
  [...m.entries()]
    .filter(([, e]) => e !== 0)
    .map(([s, exp]) => ({ sym: s, exp }))
    .sort((x, y) => (x.sym < y.sym ? -1 : x.sym > y.sym ? 1 : 0));

/** Compose deux tags par `×` (invert=false) ou `÷` (invert=true) — units §2 :
 * collision cross-symbole d'UNE famille (de part et d'autre de la barre, toutes
 * puissances, symboles dérivés L/ha compris — L^e → m^3e) ⇒ unification au CANONIQUE
 * de la famille, facteurs exacts foldés par-opérande ; la famille TEMPS normalise → s
 * INCONDITIONNELLEMENT dès que les DEUX maps sont non-vides (« every time power
 * normalizes to s before netting », les arêtes temps §2 — jamais un h/min échoué) ;
 * cancellation TOTALE ⇒ tag null (→ `ratio`) ; même-symbole compose directement (fold
 * neutre) ; co-opérande à map vide ⇒ le tag ride INCHANGÉ. Le bit n'entre JAMAIS ici
 * (le dispatch point des produits affines, §4, est fait par l'appelant AVANT). */
export function measCompose(a: MeasTag | null, b: MeasTag | null, invert: boolean): MeasMulResult {
  // GARDE D'ENTRÉE anti-DoS (le point d'étranglement UNIQUE, §3.2.7-classe) : foldOne
  // appelle `ratPow(factor, exp)` qui itère |exp| fois — un tag d'entrée à exposant non
  // borné (parse `km⁹⁹⁹⁹⁹⁹·m`, une collision force le ratPow) pendrait le compilateur. On
  // refuse AVANT tout ratPow. L'invariant « tout tag vivant a |exp| ≤ MEAS_EXP_MAX » rend
  // ceci défensif pour les producteurs internes, mais LOAD-BEARING pour l'entrée utilisateur.
  for (const t of [a, b]) {
    if (t) for (const u of t.units) if (Math.abs(u.exp) > MEAS_EXP_MAX) {
      return { tag: EXP_OVERFLOW_TAG, foldL: FOLD_ID, foldR: FOLD_ID, ratL: RAT1, ratR: RAT1 };
    }
  }
  const ea = expMapOf(a, 1);
  const eb = expMapOf(b, invert ? -1 : 1);
  const bothMaps = ea.size > 0 && eb.size > 0;
  // familles en collision = ≥ 2 symboles DISTINCTS d'une même famille, tous opérandes confondus
  const famSyms = new Map<string, Set<string>>();
  for (const m of [ea, eb]) {
    for (const s of m.keys()) {
      const f = SYMBOLS[s].family;
      const set = famSyms.get(f) ?? new Set<string>();
      set.add(s);
      famSyms.set(f, set);
    }
  }
  const colliding = new Set<string>();
  for (const [fam, syms] of famSyms) {
    if (syms.size >= 2 || (bothMaps && isTimeFamily(fam))) colliding.add(fam);
  }
  // fold par-opérande : convertir chaque symbole non-canonique d'une famille en collision
  // (facteur^exposant-DE-L'OPÉRANDE, signe du tag — le côté ÷ inverse l'exposant de MAP,
  // jamais le fold de l'opérande, qui convertit sa valeur AVANT l'op)
  const foldOne = (t: MeasTag | null): { fold: Rat; out: ExpMap } => {
    const out: ExpMap = new Map();
    let fold = RAT1;
    if (t) {
      for (const u of t.units) {
        const def = SYMBOLS[u.sym];
        const canon = FAMILIES[def.family].canonical;
        if (colliding.has(def.family) && u.sym !== canon) {
          fold = ratMul(fold, ratPow(def.factor, u.exp));
          out.set(canon, (out.get(canon) ?? 0) + u.exp * def.power);
        } else {
          out.set(u.sym, (out.get(u.sym) ?? 0) + u.exp);
        }
      }
    }
    return { fold, out };
  };
  const fa = foldOne(a);
  const fb = foldOne(b);
  // map résultat = somme (×) / différence (÷) des exposants unifiés
  const res: ExpMap = new Map(fa.out);
  for (const [s, e] of fb.out) res.set(s, (res.get(s) ?? 0) + (invert ? -e : e));
  const units = sortedUnits(res);
  // borne de totalité au RÉSULTAT (§3.2.7-classe) : des compositions répétées (m¹²×m¹²…)
  // ne font jamais croître un exposant hors borne — l'appelant (measResultKind) rend ⊤
  for (const u of units) {
    if (Math.abs(u.exp) > MEAS_EXP_MAX) {
      return { tag: EXP_OVERFLOW_TAG, foldL: FOLD_ID, foldR: FOLD_ID, ratL: RAT1, ratR: RAT1 };
    }
  }
  return {
    tag: units.length ? finishComposedUnits(units) : null,
    foldL: foldOfRat(fa.fold),
    foldR: foldOfRat(fb.fold),
    ratL: fa.fold,
    ratR: fb.fold,
  };
}

/** sentinelle interne : un exposant composé hors borne — measResultKind (kinds) la mappe
 * sur ⊤ [ErrDim] ; jamais présentée comme un tag réel. */
export const EXP_OVERFLOW_TAG: MeasTag = { units: [] };
export const isExpOverflow = (t: MeasTag | null): boolean => t === EXP_OVERFLOW_TAG;

/** Test pur-temps du pont (§2, les arêtes temps) : lit la map RÉDUITE au canonique par
 * famille (chaque symbole → famille^(exp·power)) — un ratio même-famille collapse, seul
 * un net temps survit. Rend l'exposant temps net si la map réduite est PUREMENT temps
 * (net {s:+1} → `duration`, net ≠ +1 → [ErrDim] chez l'appelant) ; null sinon. */
export function measPureTimeNet(t: MeasTag): number | null {
  const byFam = new Map<string, number>();
  for (const u of t.units) {
    const def = SYMBOLS[u.sym];
    byFam.set(def.family, (byFam.get(def.family) ?? 0) + u.exp * def.power);
  }
  let timeNet = 0;
  for (const [fam, e] of byFam) {
    if (e === 0) continue;
    if (isTimeFamily(fam)) timeNet = e;
    else return null; // une famille non-temps survit → pas un net pur-temps
  }
  return timeNet !== 0 ? timeNet : null;
}

// ── toUnit (§3) — conversion explicite, même-famille par symbole ────────────

export interface ToUnitResult {
  tag: MeasTag;
  fold: Fold;
}

/** `toUnit(x: meas[u], target)` : re-cible CHAQUE symbole de la famille de `target`
 * vers `target` — exposant cible k = e·power(source)/power(target), qui doit rester
 * ENTIER (m³→L : k=1 ×1000 ; km²→ha : ×100 ; m²→L : fractionnaire → refus) ; facteur
 * exact = factor(source)^e / factor(target)^k ; les autres familles inchangées.
 * 'cross' = aucun symbole de la famille de target dans la map (→ [ErrArg], §3) ;
 * 'frac' = exposant cible fractionnaire (la grammaire de tag n'en a pas, §2) ;
 * 'overflow' = exposant cible hors borne de totalité (L⁵→m¹⁵ : k > MEAS_EXP_MAX ; §2) —
 * l'INVARIANT « tout tag vivant a |exp| ≤ MEAS_EXP_MAX » tient au passage cross-symbole
 * (la conversion vers le canonique multiplie l'exposant par le rapport de puissances).
 * LINÉAIRE (tranche) : le dual affine par le bit (§4) arrive avec la température. */
export function measToUnit(t: MeasTag, targetSym: string): ToUnitResult | 'cross' | 'frac' | 'overflow' {
  const target = SYMBOLS[targetSym];
  if (!target) return 'cross';
  // §4 : `toUnit` est DUAL par le bit — sur un POINT il applique la carte affine COMPOSÉE
  // en UNE application rationnelle exacte y=(x·n+a)/d (77 °F → 25 °C EXACT, jamais le bruit
  // du transit canonique-K, §3/§8 Q5) ; point-preserving. Sur un delta (et les composites,
  // slopeⁿ) : le chemin générique pente-seule ci-dessous.
  if (t.bit === 'point' && isAffineStandalone(t)) {
    const src = SYMBOLS[t.units[0].sym];
    if (!target.affine || target.family !== src.family) return 'cross';
    // x_canon = x·sf + of ; cible : y = (x_canon − ot)/st ⇒ y = x·(sf/st) + (of−ot)/st
    const slope = ratDiv(src.affine!.slope, target.affine.slope);
    const off = ratDiv(ratSub(src.affine!.offset, target.affine.offset), target.affine.slope);
    // sur dénominateur COMMUN, réduit — une seule division au fold (exactitude, §3)
    let N = slope.n * off.d, A = off.n * slope.d, D = slope.d * off.d;
    const g = bgcd(bgcd(N, A), D) || 1n;
    N /= g; A /= g; D /= g;
    return {
      tag: { units: [{ sym: targetSym, exp: 1 }], bit: 'point' },
      fold: { n: Number(N), a: Number(A), d: Number(D) },
    };
  }
  let touched = false;
  let fold = RAT1;
  const merged = new Map<string, number>();
  for (const u of t.units) {
    const def = SYMBOLS[u.sym];
    if (def.family === target.family) {
      touched = true;
      const k = (u.exp * def.power) / target.power;
      if (!Number.isInteger(k)) return 'frac';
      // borne AVANT ratPow (finding pass-2) : k = e·pₛ/pₜ peut dépasser MEAS_EXP_MAX même
      // quand la source respecte l'invariant (L⁵ → m¹⁵) — refuser garde l'invariant TOTAL
      // et évite la boucle ratPow(·, k) inutile
      if (Math.abs(k) > MEAS_EXP_MAX) return 'overflow';
      if (u.sym !== targetSym) {
        fold = ratMul(fold, ratDiv(ratPow(def.factor, u.exp), ratPow(target.factor, k)));
      }
      merged.set(targetSym, (merged.get(targetSym) ?? 0) + k);
    } else {
      merged.set(u.sym, (merged.get(u.sym) ?? 0) + u.exp);
    }
  }
  if (!touched) return 'cross';
  const units = sortedUnits(merged);
  if (!units.length) return 'cross'; // ne peut pas arriver (touched ⇒ target présent) — garde
  return { tag: { units, ...(t.bit ? { bit: t.bit } : {}) }, fold: foldOfRat(fold) };
}

// ── l'entrée `unit:` (§3) — parse de map déclarée + canonicalisation de decode ──

export type ParsedUnitMap = { tag: MeasTag; fold: Fold } | { err: string };

const SUPER_DIGITS: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
Object.setPrototypeOf(SUPER_DIGITS, null);

/** Parse la valeur du meta-head `unit:"…"` (codec/inputs — units §3) : symboles du
 * catalogue séparés par `·`, exposants en EXPOSANT Unicode (`km·m⁻¹`), tokens de bit
 * `·point`/`·delta` (§4 — sur famille affine STANDALONE seulement). Puis la MÊME règle
 * de collision que l'algèbre (unification au canonique, fold exact sur la valeur
 * décodée) et les REJETS d'entrée : map nette DIMENSIONLESS (un ratio est `ratio`/`osc`,
 * jamais un meas échoué) et map nette PUR-TEMPS (rate-components only — le même prédicat
 * que l'algèbre ferme le mur à l'entrée). */
export function parseUnitMap(spec: string): ParsedUnitMap {
  if (!spec.length) return { err: 'map d’unités vide' };
  const toks = spec.split('·');
  const exps = new Map<string, number>();
  let bit: MeasBit | null = null;
  for (const tok of toks) {
    if (tok === 'point' || tok === 'delta') {
      if (bit) return { err: `token de bit répété « ·${tok} »` };
      bit = tok;
      continue;
    }
    let i = tok.length;
    while (i > 0 && SUPER_DIGITS[tok[i - 1]] !== undefined) i--;
    const name = tok.slice(0, i);
    const expStr = [...tok.slice(i)].map((c) => SUPER_DIGITS[c]).join('');
    if (!name.length) return { err: `symbole vide dans « ${spec} »` };
    // alias d'affichage admis (`unit:"°C"` du design §3 — résout au nom de code C)
    const codeName = SYMBOLS[name] ? name : DISPLAY_ALIAS[name];
    const def = codeName ? SYMBOLS[codeName] : undefined;
    if (!def || !codeName) return { err: `symbole inconnu « ${name} » — catalogue ${UNITS_CATALOGUE_VERSION} clos` };
    const exp = expStr.length ? Number(expStr) : 1;
    if (!Number.isInteger(exp) || expStr === '-') return { err: `exposant invalide sur « ${tok} »` };
    // pas de borne ICI : la garde D'ENTRÉE de measCompose (ci-dessous, appelée par cette
    // fonction) est le point d'étranglement anti-DoS UNIQUE — un exp cumulé/simple hors
    // borne y est capté (EXP_OVERFLOW → err « canonicalisé hors borne »), jamais un ratPow.
    // `Number('9'×1000)` = Infinity → déjà rejeté par isInteger ci-dessus.
    exps.set(codeName, (exps.get(codeName) ?? 0) + exp);
  }
  const declared = sortedUnits(exps);
  if (!declared.length && !bit) return { err: 'map d’unités vide' };
  // le bit : symbole affine STANDALONE puissance 1 seulement (§4) — aucune famille affine
  // au catalogue ⇒ tout token de bit est aujourd'hui mal placé ([ErrInput]) ; la famille
  // température (§4) activera le cas licite.
  if (bit) {
    const one = declared.length === 1 && declared[0].exp === 1 ? SYMBOLS[declared[0].sym] : null;
    if (!one || !one.affine) {
      return { err: `token « ·${bit} » mal placé — le bit ne se déclare que sur un symbole AFFINE standalone (§4) ; les composites sont bitless` };
    }
  }
  // canonicalisation de decode = LA règle de collision de l'algèbre (fold exact sur la valeur)
  const canon = measCompose({ units: declared }, null, false);
  if (!canon.tag) return { err: `« ${spec} » nette DIMENSIONLESS — un ratio/oscillateur entre comme ratio/osc, jamais un meas échoué (units §3)` };
  if (isExpOverflow(canon.tag)) return { err: `« ${spec} » : exposant canonicalisé hors borne (|e| > ${MEAS_EXP_MAX}, ex. L¹² → m³⁶) — borne de totalité (§2)` };
  const pt = measPureTimeNet(canon.tag);
  if (pt !== null) return { err: `« ${spec} » nette PUR-TEMPS — les symboles temps sont des composantes de taux seulement, une durée vit chez A10 (units §2/§3)` };
  // le bit à l'ENTRÉE (§3/§4) : symbole affine NU = POINT (une lecture sur l'échelle — le
  // cas weather-feed) ; `·delta` déclare delta ; `·point` légal-redondant. Le bit résolu ici
  // SUPPLANTE le delta de re-entry que la canonicalisation attache (règle de SORTIE de
  // composite — une map DÉCLARÉE n'est pas une sortie de composite).
  const mapOnly: MeasTag = { units: canon.tag.units };
  const tag = isAffineStandalone(mapOnly) ? { units: canon.tag.units, bit: bit ?? ('point' as MeasBit) } : mapOnly;
  return { tag, fold: canon.foldL };
}

// ── sqrt / pow — scaling ENTIER de la map d'exposants (§2) ──────────────────

/** Scale la map par `k` (sqrt = ½, pow(x,n) = n) — null si un exposant scalé n'est pas
 * ENTIER (la grammaire de tag §2 n'a pas d'exposant fractionnaire → [ErrDim], quick-fix
 * meas.value/valueIn) ; map vide (k=0, ou cancellation) = dimensionless → l'appelant rend
 * `ratio`. AUCUN fold : un tag ne porte jamais deux symboles d'une même famille (invariant
 * de composition), donc aucun facteur ne bouge. */
export function measScaleTag(t: MeasTag, k: number): { tag: MeasTag | null } | null {
  const units: Array<{ sym: string; exp: number }> = [];
  for (const u of t.units) {
    const e = u.exp * k;
    if (!Number.isInteger(e)) return null;
    if (Math.abs(e) > MEAS_EXP_MAX) return null; // borne de totalité (pow(x, 1e15) = DoS sinon)
    if (e !== 0) units.push({ sym: u.sym, exp: e });
  }
  // re-entry §4 : sqrt(meas[°C²]) → meas[°C·delta] (map par le halving, bit par la règle
  // de sortie — la per-entry δ-pin de stdev, compute §3.5, énonce le même résultat)
  return { tag: units.length ? finishComposedUnits(units) : null };
}

// ── ± / comparaisons : le gate d'identité (§2, discipline A9) ────────────────

/** `±`/compare exigent l'IDENTITÉ du tag sur chaque axe (map ET bit) — la sûreté ne
 * repose jamais sur le join. `lit` adopte le tag (arête scellée lit±x→x) — géré par
 * l'appelant (kinds.ts), qui ne voit ici que deux tags concrets. */
export const measAddOk = (a: MeasTag, b: MeasTag): boolean => measTagEq(a, b);

// exposé pour l'affine (§4, étapes suivantes) : offset exact d'un delta d'échelle
export const ratOps = { rat, ratMul, ratDiv, ratSub, ratPow, ratIsOne, foldOfRat };
