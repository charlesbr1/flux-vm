// src/flux/lang/decimal.ts — A11 : la ROUTINE ENTIÈRE ÉPINGLÉE du point-fixe `decimal`.
//
// UNE seule routine, versionnée, partagée : elle sert AUJOURD'HUI au const-fold du plan
// ANALYSE (T7a — les décimaux y sont des scalaires par-run, jamais des séries : « les 84
// kernels restent en f64 », A11) et sera DEMAIN la jambe interpréteur de la paire
// interp≡wasm du décimal RUNTIME (plan APP/money — la même routine, imposée aux deux côtés).
//
// PROPRIÉTÉS (A11, non négociables) :
//   • EXACT : entier scalé (BigInt), jamais le `Number` f64 du moteur JS.
//   • Propagation du scale : `+`/`−` ⇒ max(sa, sb) · `×` ⇒ sa + sb · `÷` = LE seul op
//     non-fermé ⇒ scale cible + arrondi EXPLICITES (`decimal.div(a, b, scale)`).
//   • Arrondi HALF-EVEN (ties-to-even) — le mode par défaut, déterministe.
//   • Dépassement de la PRÉCISION DÉCLARÉE ⇒ `null` (le caller en fait un `na` + diagnostic),
//     JAMAIS de wraparound/UB. Sans précision déclarée : borne i128 (A11 « défaut i128 sûr »).
//   • f64 → decimal : conversion EXACTE (un f64 est un rationnel dyadique : m·2^e) puis
//     arrondi half-even — jamais `toFixed` (qui arrondit les ties « vers le plus grand »).
//   • decimal → f64 : passage par la CHAÎNE décimale, dont le parse est correctement arrondi
//     par la spec (IEEE-754) — jamais `Number(unscaled) / 10**scale` (double arrondi).

/** valeur point-fixe exacte : `unscaled × 10^(−scale)`, bornée par `precision` (chiffres). */
export interface Dec {
  unscaled: bigint;
  scale: number;
  /** chiffres significatifs déclarés (A11) — null = borne implicite i128. */
  precision: number | null;
}

/** borne i128 signée (A11 : `decimal(scale)` seul ⇒ défaut i128 sûr). */
const I128_MAX = (1n << 127n) - 1n;

const pow10 = (n: number): bigint => 10n ** BigInt(n);

/** borne d'une valeur : 10^precision (déclarée) ou la borne i128. R23-Z6 : le DOMAINE de
 * l'axe precision est validé ICI — l'unique chokepoint (paramètres de rescale/divDec/
 * fromF64 ET champs de Decs forgés, quel que soit le chemin) : hors domaine ⇒ null au
 * caller, JAMAIS un throw (pow10 sur négatif/fractionnaire jetait RangeError — la seule
 * violation de l'en-tête ; le scale, lui, était validé aux 4 sites depuis R9/R10).
 * p ≤ 38 garantit 10^p−1 < I128_MAX : l'ordre des bornes VALEUR suit l'ordre du treillis
 * (tout p fini < null = TOP) et le join reste monotone (un p39 forgé offrait une borne
 * > i128 — « +0 » tuait une valeur vivante). */
function boundOf(precision: number | null): bigint | null {
  if (precision === null) return I128_MAX;
  if (!Number.isInteger(precision) || precision < 0 || precision > 38) return null;
  return pow10(precision) - 1n;
}

/** R24-pilote : domaine de l'axe SCALE — le miroir exact du R23-precision, sur l'AUTRE axe.
 * Les champs d'un Dec forgé alimentent pow10 AVANT guard (addDec/cmpDec/rescale/divDec) :
 * un scale fractionnaire/NaN JETAIT (BigInt(0.5) → RangeError), un négatif ENTIER
 * BLANCHISSAIT (addDec(s−5, s−3) émettait Dec{scale:−3} — guard ne validait que precision ;
 * toStringDec rendait « 101. »). okScale aux têtes qui consomment un scale d'entrée
 * pré-guard ; guard ferme la CLÔTURE : aucun Dec hors-domaine n'est JAMAIS émis, quel que
 * soit le chemin. Les fonctions à retour non-nullable (negDec/toStringDec/toF64/divHalfEven)
 * exigent des Decs bien formés — garanti machine par cette clôture pour tout Dec sorti de
 * la routine ; un Dec forgé passé DIRECTEMENT est hors contrat. */
const okScale = (s: number): boolean => Number.isInteger(s) && s >= 0 && s <= 38;

/** dépassement de la borne DÉCLARÉE ⇒ null (le caller émet `na` + diagnostic). */
function guard(d: Dec): Dec | null {
  // R24 : clôture de l'axe scale (miroir du R23-precision). Mutant ÉQUIVALENT assumé (M9,
  // verdict Z6-R24) : cette ligne est une ceinture redondante par construction — tous les
  // producteurs actuels head-checkent avant pow10 ; elle garde les chemins FUTURS (la
  // clôture est l'invariant, pas l'optimisation) et aucun pin ne peut la tuer aujourd'hui.
  if (!okScale(d.scale)) return null;
  const b = boundOf(d.precision);
  if (b === null) return null; // precision hors domaine (forge) — rejet propre, jamais un throw
  return d.unscaled > b || d.unscaled < -b ? null : d;
}

/** division entière à arrondi HALF-EVEN (ties-to-even) — la primitive de tous les arrondis. */
export function divHalfEven(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new Error('decimal : division par zéro (le caller doit gater)');
  const neg = (num < 0n) !== (den < 0n);
  const n = num < 0n ? -num : num;
  const d = den < 0n ? -den : den;
  const q = n / d;
  const r = n % d;
  const twice = r * 2n;
  let up = false;
  if (twice > d) up = true;
  else if (twice === d) up = (q & 1n) === 1n; // TIE : on monte vers le PAIR
  const mag = up ? q + 1n : q;
  return neg ? -mag : mag;
}

/** re-échelonne vers `scale` (montée exacte, descente half-even). */
export function rescale(d: Dec, scale: number, precision: number | null = d.precision): Dec | null {
  if (!okScale(d.scale)) return null; // R24 : pow10 pré-guard (champ forgé)
  if (!Number.isInteger(scale) || scale < 0 || scale > 38) return null;
  let u: bigint;
  if (scale >= d.scale) u = d.unscaled * pow10(scale - d.scale);
  else u = divHalfEven(d.unscaled, pow10(d.scale - scale));
  return guard({ unscaled: u, scale, precision });
}

/** parse un littéral DEC (`1.50d`, `-0.005d`, `1.5e3d`) — scale = décimales écrites − exposant.
 * La sci-notation est SPÉCIFIÉE (infer pinne `1.5e3d → decimal(0)` = 1500, `15e-2d →
 * decimal(2)` = 0.15) : un exposant POSITIF absorbe les décimales puis dénormalise EXACTEMENT
 * en entier (×10^k, scale 0) ; un exposant NÉGATIF ajoute des décimales. */
export function parseDec(raw: string): Dec | null {
  // R11-Z6 : partie entière OPTIONNELLE — le lexer produit le POINT-DE-TÊTE (`.5d`, `.5e3d`)
  // et la regex-scale d'infer l'admet ((?:\d+)?) ; l'exiger ici tuait des littéraux VALIDES
  // en faux « hors domaine ». Garde : au moins UN chiffre (entier ou frac).
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?d$/i.exec(raw.trim());
  if (!m) return null;
  const sign = m[1] === '-' ? -1n : 1n;
  const int = m[2];
  const frac = m[3] ?? '';
  if (int === '' && frac === '') return null;
  const exp = m[4] === undefined ? 0 : Number(m[4]);
  let scale = frac.length - exp;
  let unscaled = sign * BigInt(int + frac);
  if (scale < 0) {
    // R10-Z6 : dénormalisation exacte — borne AVANT de construire le BigInt (10^39 > i128 :
    // même 1×10^39 déborde ; un exposant géant ne doit pas fabriquer un géant transitoire).
    if (-scale > 39) return null;
    unscaled *= pow10(-scale);
    scale = 0;
  }
  // R9-Z6 : le SEUL site de construction sans la borne A11 « 0 ≤ s ≤ 38 » (rescale/divDec/
  // fromF64/round/div la posent tous) — un littéral à 39 décimales (écrites ou via exposant
  // NÉGATIF) fabriquait un scale hors domaine (valeur pliée correcte aujourd'hui, risque
  // latent T7b multi-limb).
  if (scale > 38) return null;
  return guard({ unscaled, scale, precision: null });
}

/** R22-Z6 : JOIN de l'axe precision — MIROIR EXACT de numReprJoin (kinds.ts) : `null` = borne
 *  i128 = TOP de l'axe, donc null ⊔ p = null (élargit). L'ancien `a ?? b` SÉLECTIONNAIT le
 *  fini (rétrécissait null+p3 → p3 ⇒ overflow-rejet d'une valeur que le KIND accepte) —
 *  mirror-break repr↔valeur, latent T7b (en T7a toute valeur du langage a precision:null). */
function joinPrecision(a: Dec, b: Dec): number | null {
  return a.precision === null || b.precision === null ? null : Math.max(a.precision, b.precision);
}

/** somme/différence — scale résultat = MAX des deux (A11). */
export function addDec(a: Dec, b: Dec, sub = false): Dec | null {
  if (!okScale(a.scale) || !okScale(b.scale)) return null; // R24 : pow10 pré-guard (champs forgés)
  const scale = Math.max(a.scale, b.scale);
  const ua = a.unscaled * pow10(scale - a.scale);
  const ub = b.unscaled * pow10(scale - b.scale);
  return guard({ unscaled: sub ? ua - ub : ua + ub, scale, precision: joinPrecision(a, b) });
}

/** produit — scale résultat = SOMME des deux (A11). */
export function mulDec(a: Dec, b: Dec): Dec | null {
  // R24 : head-check AUSSI ici — la SOMME d'un scale forgé négatif et d'un légal peut
  // retomber DANS le domaine (−1 + 2 = 1) : guard voyait un résultat bien formé et
  // blanchissait une valeur mensongère (attrapé par la matrice de clôture).
  if (!okScale(a.scale) || !okScale(b.scale)) return null;
  // R10-Z6 : borne A11 « 0 ≤ s ≤ 38 » sur le scale RÉSULTAT (le dernier site sans elle —
  // rescale/divDec/parseDec la posent) : s20 × s20 fabriquait un Dec scale 40 hors domaine.
  if (a.scale + b.scale > 38) return null;
  return guard({ unscaled: a.unscaled * b.unscaled, scale: a.scale + b.scale, precision: joinPrecision(a, b) });
}

export function negDec(a: Dec): Dec {
  return { unscaled: -a.unscaled, scale: a.scale, precision: a.precision };
}

/** division — LE seul op NON-FERMÉ : scale cible + arrondi half-even EXPLICITES (A11).
 *  Diviseur nul ⇒ null (le caller émet `na` + diagnostic — jamais ±∞, jamais un throw). */
export function divDec(a: Dec, b: Dec, scale: number, precision?: number | null): Dec | null {
  if (!okScale(a.scale) || !okScale(b.scale)) return null; // R24 : pow10 pré-guard (champs forgés)
  if (b.unscaled === 0n) return null;
  if (!Number.isInteger(scale) || scale < 0 || scale > 38) return null;
  // a/b = (ua·10^−sa) / (ub·10^−sb) ; à l'échelle cible : u = (ua · 10^(scale − sa + sb)) / ub
  const shift = scale - a.scale + b.scale;
  const num = shift >= 0 ? a.unscaled * pow10(shift) : a.unscaled;
  const den = shift >= 0 ? b.unscaled : b.unscaled * pow10(-shift);
  // R23-Z6 : `undefined` = défaut (join) ; `null` EXPLICITE = « je déclare i128 » — le ??
  // rendait les deux indistinguables (asymétrique de rescale, où null explicite marche).
  const p = precision === undefined ? joinPrecision(a, b) : precision;
  return guard({ unscaled: divHalfEven(num, den), scale, precision: p });
}

/** comparaison EXACTE (scales alignés) : −1 / 0 / +1 ; NaN sur Dec forgé (« pas de
 *  comparaison » — jamais un throw, le retour number n'a pas de null). */
export function cmpDec(a: Dec, b: Dec): number {
  if (!okScale(a.scale) || !okScale(b.scale)) return Number.NaN; // R24 : pow10 pré-guard
  const scale = Math.max(a.scale, b.scale);
  const ua = a.unscaled * pow10(scale - a.scale);
  const ub = b.unscaled * pow10(scale - b.scale);
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

/** f64 → decimal(scale) : EXACT puis half-even. Un f64 fini est un rationnel dyadique
 *  `m·2^e` — on divise `m·2^e·10^scale` par 1 en BigInt exact (jamais `toFixed`, dont les
 *  ties montent « vers le plus grand » au lieu du pair). Non-fini ⇒ null. */
export function fromF64(x: number, scale: number, precision: number | null = null): Dec | null {
  if (!Number.isFinite(x) || !Number.isInteger(scale) || scale < 0 || scale > 38) return null;
  if (x === 0) return guard({ unscaled: 0n, scale, precision });
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const bits = buf.getBigUint64(0);
  const sign = (bits >> 63n) === 1n ? -1n : 1n;
  const exp = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & 0xfffffffffffffn;
  // valeur = m · 2^e (dénormaux compris)
  const m = exp === 0 ? frac : frac | (1n << 52n);
  const e = (exp === 0 ? -1074 : exp - 1075);
  // u = round_half_even( sign·m · 2^e · 10^scale )
  const tenS = pow10(scale);
  let num = sign * m * tenS;
  let den = 1n;
  if (e >= 0) num *= 1n << BigInt(e);
  else den = 1n << BigInt(-e);
  return guard({ unscaled: divHalfEven(num, den), scale, precision });
}

/** decimal → f64 : par la CHAÎNE décimale exacte (le parse d'un littéral décimal est
 *  CORRECTEMENT ARRONDI par la spec ⇒ le f64 le plus proche, sans double arrondi). */
export function toF64(d: Dec): number {
  return Number(toStringDec(d));
}

/** représentation décimale EXACTE (la forme canonique — sert au toF64 et aux diagnostics). */
export function toStringDec(d: Dec): string {
  const neg = d.unscaled < 0n;
  const digits = (neg ? -d.unscaled : d.unscaled).toString();
  if (d.scale === 0) return (neg ? '-' : '') + digits;
  const pad = digits.padStart(d.scale + 1, '0');
  const int = pad.slice(0, pad.length - d.scale);
  const frac = pad.slice(pad.length - d.scale);
  return `${neg ? '-' : ''}${int}.${frac}`;
}
