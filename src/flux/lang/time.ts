// src/flux/lang/time.ts — N6 flux-net : routines TEMPS ÉPINGLÉES (A10, tranche FIL).
//
// LE FOYER des parses calendaires bornés du plan net (§4.4 : « pubDate → time via
// parseTime épinglé (A10) » ; la classe parseDecimal/parseTime de lang §4.6.3 — « l'unique
// parse autorisé », grammaire FIXE → kind FIXE, jamais le parse arbitraire/regex exclu
// d'A12). TRANCHE N6 SEULEMENT : ISO-8601 (Atom/JSON) + RFC-822/2822 (RSS pubDate) →
// epoch **millisecondes** (la convention du Time de fil N3 : f64 exact ≤ 2^53). Les zones
// IANA, `period`, les accesseurs calendaires = le pilier LANG (A10 complet), PAS ici.
//
// DÉTERMINISME (A10 « jamais JS Date/Intl/Temporal ») : conversion civil→epoch par
// days-from-civil ENTIER (Howard Hinnant, grégorien proleptique) — la routine est LA
// référence partagée interpréteur≡WASM ; aucun état, aucune horloge, aucune table externe
// (les zones RFC-822 sont une table CLOSE du RFC lui-même, pas l'IANA).
//
// BORNES (hors-bornes/malformé → null — l'appelant pose na + diag, miroir A11) :
// année 1..9999 ; mois/jour validés (bissextiles exactes : %4 && (!%100 || %400)) ;
// h ≤ 23, min ≤ 59, s ≤ 59 — la seconde intercalaire :60 est REJETÉE (le modèle épinglé
// A10 « ignorées/smear » : hors grammaire du fil, documenté) ; fraction ISO tronquée à la
// MILLISECONDE (chiffres 4+ ignorés, documenté) ; heure ISO SANS offset = ambiguë → null
// (subset strict — un fil sérieux porte Z ou ±HH:MM) ; année RFC-822 à 2 chiffres :
// < 50 → 20xx, ≥ 50 → 19xx (RFC 2822 §4.3) ; 3 chiffres → +1900.
//
// parseTimeText = LA porte composite épinglée des codecs (ordre UNIQUE tous-codecs :
// ISO-8601 D'ABORD, RFC-822 ENSUITE) — consommée par codec-json decodeTime, wire-tree
// leafFromTextSpan(Time), codec-csv convertCell(Time), codec-xmlfeed (les sites
// « time-string N6 » pré-déclarés). Une string PUREMENT numérique n'est PAS un temps
// (l'epoch voyage en NOMBRE — grammaire calendaire seulement, documenté).

/** Borne ÉPINGLÉE du texte calendaire de fil (les grammaires ISO/RFC tiennent en < 40
 * octets — 64 large ; au-delà = jamais un temps, l'appelant ne matérialise RIEN). */
export const MAX_TIME_TEXT = 64;

const MS_DAY = 86400000;

/** Jours depuis l'époque Unix du civil (y,m,d) — grégorien proleptique (Hinnant, entier). */
function daysFromCivil(y: number, m: number, d: number): number {
  const yy = y - (m <= 2 ? 1 : 0);
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.trunc((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.trunc(yoe / 4) - Math.trunc(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

const isLeap = (y: number): boolean => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const MDAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const daysInMonth = (y: number, m: number): number => (m === 2 && isLeap(y) ? 29 : MDAYS[m - 1]);

/** (y,m,d,h,min,s,ms,offsetMin) civils VALIDÉS → epoch ms. null si champ hors-bornes. */
function civilToEpochMs(y: number, m: number, d: number, h: number, min: number, s: number, ms: number, offMin: number): number | null {
  if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1) return null;
  if (d > daysInMonth(y, m)) return null;
  if (h > 23 || min > 59 || s > 59) return null; // :60 intercalaire REJETÉE (modèle épinglé)
  return (daysFromCivil(y, m, d) * MS_DAY) + ((h * 60 + min) * 60 + s) * 1000 + ms - offMin * 60000;
}

const isDig = (c: number): boolean => c >= 0x30 && c <= 0x39;

/** n chiffres à s[i..] → valeur, ou -1. */
function digits(s: string, i: number, n: number): number {
  let v = 0;
  for (let k = 0; k < n; k++) {
    const c = s.charCodeAt(i + k);
    if (!isDig(c)) return -1;
    v = v * 10 + (c - 0x30);
  }
  return v;
}

/** ISO-8601 (subset épinglé) : YYYY-MM-DD([Tt ]hh:mm(:ss(.f+)?)? (Z|z|±HH(:MM|MM)?))? —
 * date seule = minuit UTC ; heure SANS offset → null (ambiguë). → epoch ms | null. */
export function parseIso8601(s: string): number | null {
  const L = s.length;
  if (L < 10) return null;
  const y = digits(s, 0, 4);
  if (y < 0 || s.charCodeAt(4) !== 0x2d) return null;
  const mo = digits(s, 5, 2);
  if (mo < 0 || s.charCodeAt(7) !== 0x2d) return null;
  const d = digits(s, 8, 2);
  if (d < 0) return null;
  if (L === 10) return civilToEpochMs(y, mo, d, 0, 0, 0, 0, 0); // date seule = minuit UTC
  let i = 10;
  const sep = s.charCodeAt(i);
  if (sep !== 0x54 && sep !== 0x74 && sep !== 0x20) return null; // T | t | espace
  i++;
  const h = digits(s, i, 2);
  if (h < 0 || s.charCodeAt(i + 2) !== 0x3a) return null;
  const mi = digits(s, i + 3, 2);
  if (mi < 0) return null;
  i += 5;
  let sec = 0;
  let ms = 0;
  if (i < L && s.charCodeAt(i) === 0x3a) {
    sec = digits(s, i + 1, 2);
    if (sec < 0) return null;
    i += 3;
    if (i < L && s.charCodeAt(i) === 0x2e) { // fraction : 1..9 chiffres, tronquée à la ms
      i++;
      const f0 = i;
      while (i < L && isDig(s.charCodeAt(i))) i++;
      const fn = i - f0;
      if (fn < 1 || fn > 9) return null;
      ms = fn >= 1 ? (s.charCodeAt(f0) - 0x30) * 100 : 0;
      if (fn >= 2) ms += (s.charCodeAt(f0 + 1) - 0x30) * 10;
      if (fn >= 3) ms += s.charCodeAt(f0 + 2) - 0x30;
    }
  }
  if (i >= L) return null; // heure sans offset : ambiguë → null (subset strict)
  const z = s.charCodeAt(i);
  let offMin = 0;
  if (z === 0x5a || z === 0x7a) { // Z | z
    if (i + 1 !== L) return null;
  } else if (z === 0x2b || z === 0x2d) { // ±HH(:MM|MM)?
    const oh = digits(s, i + 1, 2);
    if (oh < 0 || oh > 23) return null;
    let om = 0;
    let j = i + 3;
    if (j < L) {
      if (s.charCodeAt(j) === 0x3a) j++;
      om = digits(s, j, 2);
      if (om < 0 || om > 59) return null;
      j += 2;
    }
    if (j !== L) return null;
    offMin = (oh * 60 + om) * (z === 0x2b ? 1 : -1);
  } else return null;
  return civilToEpochMs(y, mo, d, h, mi, sec, ms, offMin);
}

// ── RFC-822/2822 (pubDate RSS) ──────────────────────────────────────────────────────────

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// La table CLOSE du RFC (2822 §4.3) — jamais l'IANA. Militaires 1-lettre : sémantique
// épinglée RFC 2822 (« SHOULD be considered -0000 ») → offset 0.
const ZONES = new Map<string, number>([
  ['GMT', 0], ['UT', 0], ['Z', 0],
  ['EST', -300], ['EDT', -240], ['CST', -360], ['CDT', -300],
  ['MST', -420], ['MDT', -360], ['PST', -480], ['PDT', -420],
]);

function skipSp(s: string, i: number): number {
  while (i < s.length && s.charCodeAt(i) === 0x20) i++;
  return i;
}

/** RFC-822/2822 : [Dow, ] D{1,2} Mon YYYY hh:mm(:ss)? ZONE — → epoch ms | null.
 * Année 2 chiffres : <50→20xx, ≥50→19xx ; 3 chiffres → +1900 (obs-year RFC 2822). */
export function parseRfc822(s: string): number | null {
  const L = s.length;
  let i = 0;
  // [Dow, ] — les 7 noms du RFC, jamais recoupé avec la date (les parseurs l'ignorent, épinglé)
  if (L >= 4 && DOW.includes(s.slice(0, 3)) && s.charCodeAt(3) === 0x2c) i = skipSp(s, 4);
  const d0 = i;
  while (i < L && isDig(s.charCodeAt(i))) i++;
  const dn = i - d0;
  if (dn < 1 || dn > 2) return null;
  const d = digits(s, d0, dn);
  i = skipSp(s, i);
  const mi3 = MON.indexOf(s.slice(i, i + 3));
  if (mi3 < 0) return null;
  i = skipSp(s, i + 3);
  const y0 = i;
  while (i < L && isDig(s.charCodeAt(i))) i++;
  const yn = i - y0;
  if (yn < 2 || yn > 4) return null;
  let y = digits(s, y0, yn);
  if (yn === 2) y += y < 50 ? 2000 : 1900;
  else if (yn === 3) y += 1900;
  i = skipSp(s, i);
  const h = digits(s, i, 2);
  if (h < 0 || s.charCodeAt(i + 2) !== 0x3a) return null;
  const mn = digits(s, i + 3, 2);
  if (mn < 0) return null;
  i += 5;
  let sec = 0;
  if (i < L && s.charCodeAt(i) === 0x3a) {
    sec = digits(s, i + 1, 2);
    if (sec < 0) return null;
    i += 3;
  }
  i = skipSp(s, i);
  if (i >= L) return null; // zone REQUISE
  let offMin: number | null = null;
  const zc = s.charCodeAt(i);
  if (zc === 0x2b || zc === 0x2d) { // ±HHMM
    const oh = digits(s, i + 1, 2);
    const om = digits(s, i + 3, 2);
    if (oh < 0 || om < 0 || oh > 23 || om > 59 || i + 5 !== L) return null;
    offMin = (oh * 60 + om) * (zc === 0x2b ? 1 : -1);
  } else {
    const zname = s.slice(i);
    const zv = ZONES.get(zname);
    if (zv !== undefined) offMin = zv;
    else if (zname.length === 1) { // militaire A-I K-Y (hors J) → -0000 épinglé RFC 2822
      const c = zname.charCodeAt(0);
      const up = c & ~0x20;
      if (up >= 0x41 && up <= 0x59 && up !== 0x4a) offMin = 0;
      else return null;
    } else return null;
  }
  return civilToEpochMs(y, mi3 + 1, d, h, mn, sec, 0, offMin);
}

/** LA porte composite épinglée des codecs (« time-string N6 ») — ordre UNIQUE :
 * ISO-8601 d'abord, RFC-822 ensuite. Une string purement numérique n'est PAS un temps. */
export function parseTimeText(s: string): number | null {
  const iso = parseIso8601(s);
  if (iso !== null) return iso;
  return parseRfc822(s);
}
