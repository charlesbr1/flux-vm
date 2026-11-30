// src/flux/net/codec-csv.ts — N4 flux-net : les value-codecs `Csv`/`Tsv` (RFC 4180, §4.4).
//
// « L'échange tabulaire des dashboards » : cible vec(record{…}, N) — l'app déclare les
// colonnes+kinds (le kind EST le schéma, §4.1) ; liaison par EN-TÊTE VÉRIFIÉ (défaut : la
// 1ʳᵉ ligne porte les clés de fil, appariées byte-à-byte contre wireKey ?? nom — renommage
// §4.4 compris) ou POSITIONNELLE (meta '[]'.positional : pas d'en-tête, la cellule i
// nourrit le champ i — le même descripteur host-form que le mode array du Json). `Tsv` =
// la MÊME grammaire au délimiteur tabulation (même quoting, §4.4). Colonnes FEUILLES
// seulement (CSV est PLAT — gate au hash, validateWireSchema ; défense HorsFil ici).
//
// GRAMMAIRE FIXE (RFC 4180) + tolérances DOCUMENTÉES (déterministes, jamais data-dépendantes) :
//   • terminateurs : CRLF (canonique), LF ou CR seuls acceptés ; les lignes VIDES (zéro
//     octet entre terminateurs) sont SAUTÉES — jamais une ligne fantôme sur la queue CRLF
//     finale RFC ; une ligne à une seule cellule vide s'écrit `""` ;
//   • cellule quotée `"…"` : `""` = quote échappée ; délimiteur/CR/LF légaux DEDANS ; la
//     quote n'ouvre qu'EN TÊTE de cellule (RFC) ;
//   • TAB est du CONTENU légal en Csv (déviation RFC documentée — TEXTDATA l'exclut, l'usage
//     réel l'impose) ; en Tsv il EST le délimiteur ; les autres contrôles C0 nus (hors
//     CR/LF quotés) = contenu pourri (miroir « octet de contrôle nu » Json) ;
//   • nombres : le token STRICT RFC 8259 du Json sur la cellule ENTIÈRE (même grammaire
//     fixe, mêmes fast paths exacts — miroir de codec-json §nombres, prouvé
//     différentiellement contre les MÊMES oracles Number / parseDec+rescale ; JAMAIS de
//     trim : ` 42` est pourri) ; cellule vide NON quotée = idiome « absent » → na
//     SILENCIEUX (feuille non-string) ; vide QUOTÉE `""` = contenu vide délibéré → na +
//     diag sur une feuille numérique ; feuille string : '' dans les deux cas (l'idiome
//     universel — ⚠ une string na encodée re-décode '' : le CSV n'a pas de littéral null).
//
// CONTENU vs STRUCTUREL (doctrine N3) :
//   CONTENU (cellule → na + diag, la ligne et la trame SURVIVENT) : quote nue en cellule
//   non-quotée, octets après la quote fermante (resync VERBATIM au prochain délim/EOL —
//   les quotes ont perdu leur sens dans une cellule déjà pourrie), token numérique pourri,
//   UTF-8 invalide, contrôle nu, domaine osc/dir, cellule d'en-tête pourrie (colonne non
//   liée) ; STRUCTUREL (DecodeError, trame sautée §2.2) : quote non terminée (miroir
//   « string non terminée » Json — la fin de ligne devient indécidable), required cassé
//   (§189 : colonne absente de l'en-tête / cellule absente / na sur champ required), vue
//   périmée, schéma hors-porte (câblage).
//
// ⚠ DÉBORD DE LIGNES = TRONCATURE + diag (§4.4 l.167 : « caps lignes/colonnes déclarés
// (débord → troncature + diagnostic) ») — ASYMÉTRIE VOULUE avec le vec Json (débord → na) :
// ici la troncature est SPÉCIFIÉE et diagnostiquée (compte de lignes ignorées), les N
// premières lignes sont LIVRÉES. Les cellules surnuméraires d'une ligne (au-delà des
// colonnes liées/déclarées) : sautées + diag (troncature de colonnes, même clause).
//
// GARBAGE-LESS (architecture N3 reprise) : schéma précompilé (WeakMap par IDENTITÉ — même
// mine documentée que codec-json r4-(a) : jamais MUTER un WireSchema, en créer un),
// état aplati (buf/base/end/pos, une indirection par octet), appariement d'en-tête
// byte-à-byte (zéro string sur cellules propres), cellules string propres = VUES zéro-copie
// (arène N2), colMap en scratch module réutilisé, bitmask de colonnes vues (≤ 32 ; au-delà
// tampons du nœud compilé).
//
// ENCODE symétrique (§4.3) : octets DÉTERMINISTES (I7) — ordre du schéma, en-tête émis en
// mode en-tête (wireKeys), quoting MINIMAL (quote ssi délimiteur/quote/CR/LF dans la
// cellule), CRLF après CHAQUE ligne (RFC), na → cellule vide — EXCEPTION MONO-COLONNE
// (r4-F1) : la cellule unique vide/na s'écrit `""` (l'idiome ci-dessus), sinon la ligne
// VIDE serait sautée au re-décodage (perte de ligne silencieuse, porte required §189
// avalée avec) ; un na mono-colonne re-décode donc na + diag « vide quotée » (l'unique
// forme de fil), une string '' re-décode '' exactement —, ligne na → encErr (une ligne
// vide serait SAUTÉE au re-décodage — inexprimable), table POSITIONNELLE VIDE → encErr
// (r5-F1 : [] n'a aucune forme de fil positionnelle — 0 octet re-décode na ; le mode
// EN-TÊTE transporte [] : l'en-tête seul EST sa forme de fil), débord de cardinal →
// encErr (l'encode est STRICT : la troncature est une tolérance de DÉCODAGE, r5-F2 les
// mêmes portes des deux côtés), NaN/±Inf refusés, String(n)/toStringDec épinglés.

import type { Kind } from '../lang/kinds.ts';
import { parseDec, rescale, toStringDec, type Dec } from '../lang/decimal.ts';
import { parseTimeText, MAX_TIME_TEXT } from '../lang/time.ts';
import { type ByteView, isFresh, subView, viewUtf8 } from './bytes.ts';
import {
  type WireSchema, type WireValue, type WireDiag, type DecodeResult,
  sanitizeCap, DEFAULT_STRING_CAP, MAX_DIAGS, isDec, isView,
} from './schema.ts';
import type { EncodeResult } from './codec-json.ts';
import { sinkReset, sinkTake, put, putCp } from './sink.ts';

// ── compilation (une fois par WireSchema — jamais de travail de schéma par-frame) ────────

// (objet const — `enum` TS n'est pas de la syntaxe effaçable pour strip-types)
// exporté (N6 : codec-xmlfeed dérive isTime/les routes de feuille de la MÊME SSOT — jamais
// un classifieur RE-calculé qui dérive, r5-F1 : un dim·decimal·T·pt classait Dec ici mais
// Time là-bas faute de la précédence décimale). Le tag EST la SSOT de nature de feuille.
export const CTag = { Str: 0, F64: 1, Dec: 2, Sig: 3, Dir: 4, Osc: 5, Time: 6, HorsFil: 7 } as const;
type CTag = (typeof CTag)[keyof typeof CTag];

interface CCol {
  readonly name: string;
  readonly protoTrap: boolean; // r6-F-A : « __proto__ » — assignation via defineProperty
  readonly seg: string; // '.name' précompilé
  readonly keyBytes: Uint8Array; // wireKey ?? name (appariement d'en-tête byte-à-byte)
  readonly keyText: string; // la même clé en string ASCII (émission d'en-tête, diags)
  readonly tag: CTag;
  readonly decScale: number;
  readonly decPrecision: number | null;
  readonly oscLo: number;
  readonly oscHi: number;
  readonly stringCap: number;
  readonly required: boolean;
}

interface CCsv {
  readonly cols: CCol[];
  readonly positional: boolean;
  readonly n: number; // cardinal du vec — la borne de LIGNES (assaini, r5-F1)
  readonly rootRequired: boolean;
  readonly bigSeen: Uint8Array | null; // > 32 colonnes — vu-par-LIGNE
  readonly bigBound: Uint8Array | null; // > 32 colonnes — lié-par-EN-TÊTE (frame entière)
}

const ENC = new TextEncoder();
const COMPILED = new WeakMap<WireSchema, CCsv>();

/** La géométrie d'une FEUILLE compilée — consommée aussi par codec-url (encodeForm §2.3) :
 * le foyer N4 de la classification de feuille (tag opaque — leafDead teste le mort-sûr). */
export interface LeafSpec {
  readonly tag: number;
  readonly decScale: number;
  readonly decPrecision: number | null;
  readonly oscLo: number;
  readonly oscHi: number;
}

/** Classification de FEUILLE — miroir EXACT de codec-json compileNode (mêmes tests, même
 * ordre : decimal→sain?→Dec/HorsFil ; dim T1 pt→Time ; osc mort→HorsFil ; famille num→F64).
 * Tout non-feuille (record/vec/variant imbriqué — refusé au hash) → HorsFil mort-sûr. */
export function classifyLeaf(k: Kind): { tag: CTag; decScale: number; decPrecision: number | null; oscLo: number; oscHi: number } {
  const base = { decScale: 0, decPrecision: null as number | null, oscLo: -Infinity, oscHi: Infinity };
  switch (k.k) {
    case 'string': return { ...base, tag: CTag.Str };
    case 'signal': return { ...base, tag: CTag.Sig };
    case 'dir': return { ...base, tag: CTag.Dir };
    default:
      if ((k.k === 'dim' || k.k === 'lit') && k.repr.r === 'decimal') {
        const { scale, precision } = k.repr; // r7-F1 défense : paramètres hors A11 → mort-sûr
        const saneS = Number.isInteger(scale) && scale >= 0 && scale <= 38;
        const saneP = precision === null || (Number.isInteger(precision) && precision >= 0 && precision <= 38);
        if (!saneS || !saneP) return { ...base, tag: CTag.HorsFil };
        return { ...base, tag: CTag.Dec, decScale: scale, decPrecision: precision };
      }
      if (k.k === 'dim' && k.dim.T === 1 && k.dim.P === 0 && k.dim.V === 0 && k.dim.I === 0 && k.dim.rad === 0 && k.pt) {
        return { ...base, tag: CTag.Time };
      }
      if (k.k === 'osc') { // r7-F2 défense : domaine mort/NaN → HorsFil des DEUX côtés
        const dead = Number.isNaN(k.lo) || Number.isNaN(k.hi) || k.lo > k.hi || k.lo === Infinity || k.hi === -Infinity;
        if (dead) return { ...base, tag: CTag.HorsFil };
        return { ...base, tag: CTag.Osc, oscLo: k.lo, oscHi: k.hi };
      }
      if (k.k === 'num' || k.k === 'ratio' || k.k === 'quantity' || k.k === 'depth' || k.k === 'dim' || k.k === 'lit') {
        return { ...base, tag: CTag.F64 };
      }
      return { ...base, tag: CTag.HorsFil };
  }
}

function compile(schema: WireSchema): CCsv | null {
  const hit = COMPILED.get(schema);
  if (hit !== undefined) return hit;
  const k = schema.kind;
  if (k.k !== 'vec' || k.el.k !== 'record') return null; // porte de câblage (miroir Utf8/Raw)
  if (k.el.fields.length === 0) return null; // r6-F1 : 0 colonne = aucune forme de fil (défense compile)
  const em = schema.meta?.fields?.['[]'];
  const cols = k.el.fields.map((f): CCol => {
    const fm = em?.fields?.[f.name];
    const key = fm?.wireKey ?? f.name;
    return {
      name: f.name,
      protoTrap: f.name === '__proto__',
      seg: '.' + f.name,
      keyBytes: ENC.encode(key),
      keyText: key,
      ...classifyLeaf(f.kind),
      stringCap: sanitizeCap(fm?.stringCapBytes, DEFAULT_STRING_CAP),
      required: fm?.required === true,
    };
  });
  const nn = Number.isInteger(k.n) && k.n >= 0 ? k.n : 0; // r5-F1 : n non-naturel → 0 fail-closed
  const cc: CCsv = {
    cols,
    positional: em?.positional === true,
    n: nn,
    rootRequired: schema.meta?.required === true,
    bigSeen: cols.length > 32 ? new Uint8Array(cols.length) : null,
    bigBound: cols.length > 32 ? new Uint8Array(cols.length) : null,
  };
  COMPILED.set(schema, cc);
  return cc;
}

// ── état de décodage (aplati — miroir D de codec-json) ──────────────────────────────────

interface D {
  buf: Uint8Array;
  base: number;
  end: number;
  pos: number; // ABSOLU
  view: ByteView;
  diags: WireDiag[];
  diagsDropped: number;
  err: { field: string; reason: string } | null;
  path: (string | number)[];
}

function pathOf(d: D): string {
  if (d.path.length === 0) return '$';
  let s = '$';
  for (const seg of d.path) s += typeof seg === 'number' ? `[${seg}]` : seg;
  return s;
}
function diag(d: D, reason: string): void {
  if (d.diags.length < MAX_DIAGS) d.diags.push({ path: pathOf(d), reason });
  else d.diagsDropped++;
}
function fail(d: D, reason: string): null {
  if (d.err === null) d.err = { field: pathOf(d), reason };
  return null;
}
function finish(d: D, v: WireValue): DecodeResult {
  if (d.err !== null) return { err: d.err, diags: d.diags, diagsDropped: d.diagsDropped };
  return { ok: v, diags: d.diags, diagsDropped: d.diagsDropped };
}

const leafView = (d: D, from: number, to: number): ByteView => subView(d.view, from - d.base, to - from);

function setField(out: Record<string, WireValue>, c: CCol, v: WireValue): void {
  if (c.protoTrap) Object.defineProperty(out, c.name, { value: v, enumerable: true, writable: true, configurable: true });
  else out[c.name] = v;
}

// ── scan de cellule (structurel — le jugement de contenu vit dans convertCell) ──────────
//
// Pose la géométrie module-locale : [cellFrom, cellTo) = le CONTENU (intérieur des quotes
// en cellule quotée), les drapeaux quoted/esc/high/ctl, et cellBad (0 = sain ; 1 = quote
// nue en cellule non-quotée ; 2 = octets après la quote fermante). d.pos ressort sur le
// délimiteur / CR / LF / fin (jamais consommés ici). false = STRUCTUREL (err posé).

let cellFrom = 0, cellTo = 0;
let cellQuoted = false, cellEsc = false, cellHigh = false, cellCtl = false;
let cellBad = 0;

function scanCell(d: D, delim: number): boolean {
  const { buf, end } = d;
  let p = d.pos;
  cellQuoted = false; cellEsc = false; cellHigh = false; cellCtl = false; cellBad = 0;
  if (p < end && buf[p] === 0x22) {
    cellQuoted = true;
    p++;
    const from = p;
    for (;;) {
      if (p >= end) { d.pos = p; fail(d, 'cellule quotée non terminée'); return false; }
      const b = buf[p];
      if (b === 0x22) {
        if (p + 1 < end && buf[p + 1] === 0x22) { cellEsc = true; p += 2; continue; }
        cellTo = p;
        p++;
        break;
      }
      if (b >= 0x80) cellHigh = true;
      else if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) cellCtl = true; // CR/LF/TAB légaux QUOTÉS
      p++;
    }
    cellFrom = from;
    if (p < end && buf[p] !== delim && buf[p] !== 0x0d && buf[p] !== 0x0a) {
      cellBad = 2; // RFC : après la quote fermante, seul délim/EOL — resync verbatim
      while (p < end && buf[p] !== delim && buf[p] !== 0x0d && buf[p] !== 0x0a) p++;
    }
    d.pos = p;
    return true;
  }
  const from = p;
  while (p < end) {
    const b = buf[p];
    if (b === delim || b === 0x0d || b === 0x0a) break;
    if (b === 0x22) cellBad = 1; // quote nue : n'ouvre qu'en tête de cellule (RFC) — contenu pourri
    else if (b >= 0x80) cellHigh = true;
    else if (b < 0x20 && b !== 0x09) cellCtl = true; // TAB contenu légal en Csv ; en Tsv c'est le délim (break)
    p++;
  }
  cellFrom = from;
  cellTo = p;
  d.pos = p;
  return true;
}

/** Consomme une suite de terminateurs de ligne (CRLF compté UN) — saute donc les lignes vides. */
function skipLineTerminators(d: D): void {
  const { buf, end } = d;
  let p = d.pos;
  while (p < end && (buf[p] === 0x0d || buf[p] === 0x0a)) {
    if (buf[p] === 0x0d && p + 1 < end && buf[p + 1] === 0x0a) p += 2;
    else p++;
  }
  d.pos = p;
}

// ── nombres : token strict RFC 8259 sur cellule ENTIÈRE — miroir codec-json §nombres ────
//
// Même grammaire, mêmes fast paths exacts (≤ 15 chiffres sans exposant → accumulation
// entière ; sinon Number / parseDec ÉPINGLÉ A11) — prouvés différentiellement contre les
// MÊMES oracles (codec-csv.test.mjs, lanes ≡ codec-json-diff). Le token doit consommer la
// cellule EN ENTIER (miroir decodeF64Wrapped : « le token doit consommer TOUT le contenu »).

let nTokStart = 0, nTokEnd = 0, nDigits = 0, nFracLen = 0, nHasExp = false, nNeg = false;
const POW10 = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15];

function scanNumSpan(buf: Uint8Array, from: number, to: number): boolean {
  let p = from;
  nTokStart = p;
  nNeg = p < to && buf[p] === 0x2d;
  if (nNeg) p++;
  const d0 = p < to ? buf[p] : -1;
  let digits = 0;
  if (d0 === 0x30) { p++; digits = 1; } // 0 jamais suivi d'un chiffre (01 interdit)
  else if (d0 >= 0x31 && d0 <= 0x39) { do { p++; digits++; } while (p < to && buf[p] >= 0x30 && buf[p] <= 0x39); }
  else return false;
  let fracLen = 0;
  if (p < to && buf[p] === 0x2e) {
    p++;
    if (p >= to || buf[p] < 0x30 || buf[p] > 0x39) return false;
    do { p++; fracLen++; digits++; } while (p < to && buf[p] >= 0x30 && buf[p] <= 0x39);
  }
  let hasExp = false;
  if (p < to && (buf[p] === 0x65 || buf[p] === 0x45)) {
    hasExp = true;
    p++;
    if (p < to && (buf[p] === 0x2b || buf[p] === 0x2d)) p++;
    if (p >= to || buf[p] < 0x30 || buf[p] > 0x39) return false;
    do { p++; } while (p < to && buf[p] >= 0x30 && buf[p] <= 0x39);
  }
  if (p !== to) return false; // la cellule ENTIÈRE est le token — jamais de trim, jamais de queue
  nTokEnd = p;
  nDigits = digits;
  nFracLen = fracLen;
  nHasExp = hasExp;
  return true;
}

function intExact(buf: Uint8Array): number {
  let v = 0;
  for (let p = nTokStart + (nNeg ? 1 : 0); p < nTokEnd; p++) {
    const b = buf[p];
    if (b === 0x2e) continue;
    v = v * 10 + (b - 0x30);
  }
  return nNeg ? -v : v;
}

function tokenString(buf: Uint8Array): string {
  let s = '';
  for (let p = nTokStart; p < nTokEnd; p++) s += String.fromCharCode(buf[p]);
  return s;
}

// half-even sur exacts — mêmes maths que divHalfEven (lang/decimal.ts), miroir codec-json.
function halfEvenDiv(u: number, p: number): number {
  const t = Math.trunc(u / p);
  const r = u - t * p;
  const a2 = Math.abs(r) * 2;
  if (a2 > p || (a2 === p && (t % 2 !== 0))) return r >= 0 ? t + 1 : t - 1;
  return t;
}

function cellF64(d: D, from: number, to: number): number | null {
  if (!scanNumSpan(d.buf, from, to)) { diag(d, 'nombre attendu'); return null; }
  if (!nHasExp && nDigits <= 15) return intExact(d.buf) / POW10[nFracLen];
  const v = Number(tokenString(d.buf));
  if (!Number.isFinite(v)) { diag(d, 'nombre hors domaine f64'); return null; }
  return v;
}

/** MIROIR EXACT de mkDecChecked (codec-json) : |unscaled| ≤ 10^p − 1 (r1-F5). */
function mkDec(d: D, unscaledNum: number, scale: number, c: CCol): WireValue {
  const p = c.decPrecision;
  if (p !== null && p < POW10.length && Math.abs(unscaledNum) > POW10[p] - 1) {
    diag(d, 'decimal-overflow (precision A11)');
    return null;
  }
  return { unscaled: BigInt(unscaledNum), scale, precision: c.decPrecision } as Dec;
}

function cellDec(d: D, c: CCol, from: number, to: number): WireValue {
  if (!scanNumSpan(d.buf, from, to)) { diag(d, 'decimal attendu'); return null; }
  if (!nHasExp && nDigits <= 15) {
    const iv = intExact(d.buf);
    const ds = c.decScale;
    if (nFracLen === ds) return mkDec(d, iv, ds, c);
    if (nFracLen < ds) {
      const up = iv * POW10[ds - nFracLen];
      if (Number.isSafeInteger(up)) return mkDec(d, up, ds, c);
    } else if (nFracLen - ds < POW10.length) {
      return mkDec(d, halfEvenDiv(iv, POW10[nFracLen - ds]), ds, c);
    }
  }
  const dec = parseDec(tokenString(d.buf) + 'd'); // LA routine épinglée A11 — jamais via f64
  if (dec === null) { diag(d, 'decimal hors domaine A11'); return null; }
  const scaled = rescale(dec, c.decScale, c.decPrecision);
  if (scaled === null) { diag(d, 'decimal-overflow (precision A11)'); return null; }
  return scaled;
}

// ── build de cellule string (chemin lent : "" échappées / non-ASCII) ────────────────────
//
// Miroir de buildString (codec-json) : validation UTF-8 STRICTE (plages WHATWG), cap en
// octets UTF-8 de SORTIE à frontière de scalaire (A12), contenu pourri → null (na + diag).
// Ici les seuls « échappements » sont les paires `""` (cellules quotées).

/** Un scalaire UTF-8 strict — rend (cp << 3) | nOctets, ou -1 (miroir codec-json). */
function utf8Scalar(buf: Uint8Array, i: number, end: number): number {
  const b0 = buf[i];
  if (b0 >= 0xc2 && b0 <= 0xdf) {
    if (i + 1 >= end) return -1;
    const b1 = buf[i + 1];
    if ((b1 & 0xc0) !== 0x80) return -1;
    return ((((b0 & 0x1f) << 6) | (b1 & 0x3f)) << 3) | 2;
  }
  if (b0 >= 0xe0 && b0 <= 0xef) {
    if (i + 2 >= end) return -1;
    const b1 = buf[i + 1], b2 = buf[i + 2];
    if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return -1;
    if (b0 === 0xe0 && b1 < 0xa0) return -1;
    if (b0 === 0xed && b1 > 0x9f) return -1;
    return ((((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)) << 3) | 3;
  }
  if (b0 >= 0xf0 && b0 <= 0xf4) {
    if (i + 3 >= end) return -1;
    const b1 = buf[i + 1], b2 = buf[i + 2], b3 = buf[i + 3];
    if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) return -1;
    if (b0 === 0xf0 && b1 < 0x90) return -1;
    if (b0 === 0xf4 && b1 > 0x8f) return -1;
    return ((((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) << 3) | 4;
  }
  return -1;
}

function buildCell(d: D, from: number, to: number, cap: number): WireValue {
  const { buf } = d;
  let out = '';
  let outBytes = 0;
  let truncated = false;
  let i = from;
  while (i < to) {
    const b = buf[i];
    let cp: number;
    if (b === 0x22) {
      // dans une cellule quotée, une quote du CONTENU est toujours une paire "" (le scan
      // le garantit) — défense totale si appelé hors-contrat : quote seule = pourri
      if (i + 1 < to && buf[i + 1] === 0x22) { cp = 0x22; i += 2; }
      else { diag(d, 'quote nue dans une cellule'); return null; }
    } else if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) {
      diag(d, 'octet de contrôle nu dans une cellule');
      return null;
    } else if (b < 0x80) {
      cp = b;
      i++;
    } else {
      const sc = utf8Scalar(buf, i, to);
      if (sc < 0) { diag(d, 'octets UTF-8 invalides dans une cellule'); return null; }
      cp = sc >> 3;
      i += sc & 7;
    }
    const nb = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (outBytes + nb > cap) { truncated = true; break; }
    out += String.fromCodePoint(cp);
    outBytes += nb;
  }
  if (truncated) diag(d, `string tronquée au cap (${cap})`);
  return out;
}

// ── conversion cellule → feuille (le jugement de CONTENU — na + diag, la ligne survit) ──

function convertCell(d: D, c: CCol): WireValue {
  if (cellBad !== 0) {
    diag(d, cellBad === 1 ? 'quote nue en cellule non-quotée' : 'contenu après la quote fermante');
    return null;
  }
  const from = cellFrom, to = cellTo;
  const len = to - from;
  if (c.tag === CTag.Str) {
    if (cellCtl) { diag(d, 'octet de contrôle nu dans une cellule'); return null; }
    if (!cellEsc && !cellHigh) {
      if (len <= c.stringCap) return len === 0 ? '' : leafView(d, from, to); // vue zéro-copie
      diag(d, `string tronquée au cap (${c.stringCap})`);
      return leafView(d, from, from + c.stringCap); // contenu ASCII : toute coupe est frontière
    }
    return buildCell(d, from, to, c.stringCap);
  }
  // feuilles non-string : cellule vide NON quotée = « absent » → na SILENCIEUX (idiome CSV,
  // le pendant du champ absent Json §4.1) ; vide QUOTÉE = contenu délibéré → na + diag.
  if (len === 0 && !cellQuoted) return null;
  if (cellEsc || cellHigh || cellCtl) {
    // une quote/du non-ASCII/un contrôle n'appartient à AUCUN token de feuille non-string
    diag(d, c.tag === CTag.Dec ? 'decimal attendu' : c.tag === CTag.Sig ? 'signal attendu (true/false)' : 'nombre attendu');
    return null;
  }
  switch (c.tag) {
    case CTag.F64: return cellF64(d, from, to);
    case CTag.Dec: return cellDec(d, c, from, to);
    case CTag.Sig: {
      const { buf } = d;
      if (len === 4 && buf[from] === 0x74 && buf[from + 1] === 0x72 && buf[from + 2] === 0x75 && buf[from + 3] === 0x65) return true;
      if (len === 5 && buf[from] === 0x66 && buf[from + 1] === 0x61 && buf[from + 2] === 0x6c && buf[from + 3] === 0x73 && buf[from + 4] === 0x65) return false;
      diag(d, 'signal attendu (true/false)');
      return null;
    }
    case CTag.Dir: {
      const v = cellF64(d, from, to);
      if (v === null) return null;
      if (v === -1 || v === 0 || v === 1) return v;
      diag(d, 'dir hors domaine {-1,0,1}');
      return null;
    }
    case CTag.Osc: {
      const v = cellF64(d, from, to);
      if (v === null) return null;
      if (v >= c.oscLo && v <= c.oscHi) return v;
      diag(d, `osc hors domaine [${c.oscLo},${c.oscHi}]`);
      return null;
    }
    case CTag.Time: {
      if (scanNumSpan(d.buf, from, to)) { // époque ms numérique (chemin inchangé)
        if (!nHasExp && nDigits <= 15) return intExact(d.buf) / POW10[nFracLen];
        const v = Number(tokenString(d.buf));
        if (!Number.isFinite(v)) { diag(d, 'nombre hors domaine f64'); return null; }
        return v;
      }
      // time-string : LA routine épinglée N6 (câblage du point pré-déclaré ; ISO→RFC-822)
      if (len > MAX_TIME_TEXT) { diag(d, 'time-string invalide (ISO-8601 / RFC-822)'); return null; }
      let t = '';
      for (let i = from; i < to; i++) t += String.fromCharCode(d.buf[i]);
      const ms = parseTimeText(t);
      if (ms === null) { diag(d, 'time-string invalide (ISO-8601 / RFC-822)'); return null; }
      return ms;
    }
    default:
      diag(d, 'kind hors-fil au décodage'); // HorsFil — refusé au hash, défense totale
      return null;
  }
}

// ── en-tête : liaison colonne → champ (byte-à-byte, wireKey §4.4) ────────────────────────

let colMap = new Int32Array(64); // scratch module (croît, jamais rétréci) — colonne i → champ, -1 non liée

function matchHeaderBytes(d: D, cols: CCol[], from: number, to: number): number {
  const { buf } = d;
  const len = to - from;
  outer: for (let f = 0; f < cols.length; f++) {
    const kb = cols[f].keyBytes;
    if (kb.length !== len) continue;
    for (let i = 0; i < len; i++) if (kb[i] !== buf[from + i]) continue outer;
    return f;
  }
  return -1;
}

function matchHeaderString(cols: CCol[], key: string): number {
  for (let f = 0; f < cols.length; f++) {
    const kb = cols[f].keyBytes;
    if (kb.length !== key.length) continue; // clés ASCII (hash) : octets = unités UTF-16
    let eq = true;
    for (let i = 0; i < kb.length; i++) if (kb[i] !== key.charCodeAt(i)) { eq = false; break; }
    if (eq) return f;
  }
  return -1;
}

/** Parse la ligne d'en-tête, remplit colMap[0..width) ; rend width, ou -1 (STRUCTUREL).
 * Liaison DERNIER-GAGNE sur en-tête dupliqué (déterministe — miroir clés dupliquées Json). */
function parseHeader(d: D, cc: CCsv, delim: number): number {
  let width = 0;
  for (;;) {
    if (!scanCell(d, delim)) return -1;
    if (width >= colMap.length) {
      const next = new Int32Array(colMap.length * 2);
      next.set(colMap);
      colMap = next;
    }
    let fi = -1;
    if (cellBad !== 0 || cellCtl) {
      diag(d, `en-tête : cellule ${width} pourrie (colonne non liée)`);
    } else if (!cellEsc && !cellHigh) {
      fi = matchHeaderBytes(d, cc.cols, cellFrom, cellTo);
    } else {
      const key = buildCell(d, cellFrom, cellTo, DEFAULT_STRING_CAP);
      fi = typeof key === 'string' ? matchHeaderString(cc.cols, key) : -1;
    }
    colMap[width] = fi;
    width++;
    const b = d.pos < d.end ? d.buf[d.pos] : -1;
    if (b === delim) { d.pos++; continue; }
    break; // CR / LF / fin — consommés par skipLineTerminators
  }
  return width;
}

// ── comptage structurel des lignes tronquées (diagnostic de débord, §4.4 l.167) ─────────
//
// Automate quote-bascule TOTAL et O(len) : les CR/LF quotés ne comptent pas une ligne. Sous
// contenu pourri (quote nue) le compte est approximatif — il n'alimente qu'un diagnostic,
// jamais une valeur. Une quote non terminée dans la QUEUE tronquée ne fait PAS échouer la
// trame : les N lignes livrées sont valides, la queue est au-delà de la borne déclarée.

function countRemainingLines(d: D): number {
  const { buf, end } = d;
  let p = d.pos;
  let k = 0;
  for (;;) {
    while (p < end && (buf[p] === 0x0d || buf[p] === 0x0a)) {
      if (buf[p] === 0x0d && p + 1 < end && buf[p + 1] === 0x0a) p += 2;
      else p++;
    }
    if (p >= end) break;
    k++;
    let inQuote = false;
    while (p < end) {
      const b = buf[p];
      if (inQuote) {
        if (b === 0x22) {
          if (p + 1 < end && buf[p + 1] === 0x22) { p += 2; continue; }
          inQuote = false;
        }
        p++;
      } else if (b === 0x22) { inQuote = true; p++; }
      else if (b === 0x0d || b === 0x0a) break;
      else p++;
    }
  }
  d.pos = p;
  return k;
}

// ── décodage ─────────────────────────────────────────────────────────────────────────────

export function decodeCsv(schema: WireSchema, view: ByteView, delim: number): DecodeResult {
  const name = delim === 0x09 ? 'Tsv' : 'Csv';
  if (!isFresh(view)) {
    return { err: { field: '$', reason: 'vue périmée (tick clos avant décodage)' }, diags: [], diagsDropped: 0 };
  }
  const cc = compile(schema);
  if (cc === null) { // r4-F1 : le codec ATTESTE la projection dans CE kind (porte de câblage)
    return { err: { field: '$', reason: `schéma ${name} : cible vec(record{…}, N) exigée` }, diags: [], diagsDropped: 0 };
  }
  const d: D = {
    buf: view.buf, base: view.off, end: view.off + view.len, pos: view.off, view,
    diags: [], diagsDropped: 0, err: null, path: [],
  };
  skipLineTerminators(d);
  if (d.pos >= d.end) {
    // trame sans AUCUNE ligne : na tolérant (miroir « trame vide » Json) ; required → err
    if (cc.rootRequired) fail(d, 'trame vide sur cible required');
    return finish(d, null);
  }
  // liaison des colonnes : en-tête vérifié (défaut) ou positionnelle (meta '[]'.positional)
  let width = cc.cols.length;
  let boundMask = 0;
  const bigBound = cc.bigBound;
  if (bigBound !== null) bigBound.fill(0);
  if (cc.positional) {
    if (bigBound !== null) bigBound.fill(1);
    else boundMask = cc.cols.length >= 32 ? -1 : (1 << cc.cols.length) - 1;
  } else {
    width = parseHeader(d, cc, delim);
    if (width < 0) return finish(d, null);
    for (let i = 0; i < width; i++) {
      const fi = colMap[i];
      if (fi < 0) continue; // colonne inconnue : cellules sautées en silence (§4.1 projection)
      if (bigBound !== null) bigBound[fi] = 1;
      else boundMask |= 1 << fi;
    }
    for (let fi = 0; fi < cc.cols.length; fi++) {
      const bound = bigBound !== null ? bigBound[fi] === 1 : (boundMask & (1 << fi)) !== 0;
      if (bound) continue;
      const c = cc.cols[fi];
      if (c.required) { d.path.push(c.seg); fail(d, 'required : colonne absente de l\'en-tête'); d.path.pop(); return finish(d, null); }
      diag(d, `colonne « ${c.keyText} » absente de l'en-tête → na`); // UNE diag, jamais par-ligne
    }
  }
  const out: WireValue[] = [];
  for (;;) {
    skipLineTerminators(d);
    if (d.pos >= d.end) break;
    if (out.length >= cc.n) {
      const k = countRemainingLines(d); // §4.4 l.167 : TRONCATURE + diagnostic (≠ vec Json → na)
      diag(d, `vec déborde le cardinal ${cc.n} → troncature (${k} ligne(s) ignorée(s))`);
      break;
    }
    d.path.push(out.length);
    const row = decodeRow(d, cc, delim, width, boundMask);
    d.path.pop();
    if (d.err !== null) return finish(d, null);
    out.push(row);
  }
  return finish(d, out);
}

function decodeRow(d: D, cc: CCsv, delim: number, width: number, boundMask: number): WireValue {
  const cols = cc.cols;
  const big = cc.bigSeen;
  if (big !== null) big.fill(0);
  let seenMask = 0;
  const rec: Record<string, WireValue> = {};
  let ci = 0;
  for (;;) {
    if (!scanCell(d, delim)) return null;
    const fi = cc.positional
      ? (ci < cols.length ? ci : -1)
      : (ci < width ? colMap[ci] : -2);
    if (fi >= 0) {
      const c = cols[fi];
      d.path.push(c.seg);
      const v = convertCell(d, c);
      if (v === null && c.required) { fail(d, 'required : cellule na/incompatible'); d.path.pop(); return null; }
      d.path.pop();
      setField(rec, c, v); // en-tête dupliqué : dernier-gagne (déterministe, miroir Json)
      if (big !== null) big[fi] = 1;
      else seenMask |= 1 << fi;
    } else if (fi === -1 && cc.positional && ci === cols.length) {
      diag(d, 'cellules surnuméraires (sautées)'); // troncature de colonnes §4.4 — une diag par ligne
    } else if (fi === -2 && ci === width) {
      diag(d, 'cellules au-delà de l\'en-tête (sautées)');
    }
    const b = d.pos < d.end ? d.buf[d.pos] : -1;
    if (b === delim) { d.pos++; ci++; continue; }
    break; // CR / LF / fin de trame
  }
  for (let fi = 0; fi < cols.length; fi++) {
    const seen = big !== null ? big[fi] === 1 : (seenMask & (1 << fi)) !== 0;
    if (seen) continue;
    const c = cols[fi];
    const bound = cc.positional ? true : (cc.bigBound !== null ? cc.bigBound[fi] === 1 : (boundMask & (1 << fi)) !== 0);
    if (bound && c.required) {
      // ligne trop courte sur colonne required — structurel §189 (la colonne absente de
      // l'en-tête a déjà fail plus tôt ; ici c'est la CELLULE qui manque)
      d.path.push(c.seg);
      fail(d, cc.positional ? 'required : position absente' : 'required : cellule absente');
      d.path.pop();
      return null;
    }
    setField(rec, c, null); // absent → na déterministe (§4.1)
  }
  return rec;
}

// ── ENCODE symétrique (§4.3 — octets déterministes I7, quoting minimal RFC 4180) ────────

function needsQuote(s: string, delim: number): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === delim || c === 0x22 || c === 0x0a || c === 0x0d) return true;
  }
  return false;
}

/** Émet une cellule : quoting MINIMAL (quote ssi délim/quote/CR/LF), `""` doublées,
 * UTF-8 émis scalaire par scalaire (orphelin de surrogate → U+FFFD, miroir encString). */
function emitCell(s: string, delim: number, force = false): void {
  if (!force && !needsQuote(s, delim)) {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) { put(c); continue; }
      const cp = s.codePointAt(i) as number;
      if (cp > 0xffff) i++;
      putCp(cp);
    }
    return;
  }
  put(0x22);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x22) { put(0x22); put(0x22); continue; }
    if (c < 0x80) { put(c); continue; }
    const cp = s.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    putCp(cp);
  }
  put(0x22);
}

/** Feuille → texte de cellule, ou null si na (cellule vide), ou pose l'erreur d'encodage
 * (retour string dans encErrBox — mêmes portes kind↔valeur que le décode, r5-F2). */
let encErrBox: string | null = null;

function cellText(c: LeafSpec, v: WireValue, path: string): string | null {
  encErrBox = null;
  if (v === null) return null; // na → cellule vide (⚠ une string na re-décode '')
  switch (c.tag) {
    case CTag.Str: {
      if (typeof v === 'string') return v;
      if (isView(v)) {
        if (!isFresh(v)) { encErrBox = `${path} : vue périmée à l'encodage`; return null; }
        const s = viewUtf8(v);
        if (s === null) { encErrBox = `${path} : vue non-UTF-8 à l'encodage`; return null; }
        return s;
      }
      if (v instanceof Uint8Array) {
        try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(v); }
        catch { encErrBox = `${path} : octets non-UTF-8 à l'encodage`; return null; }
      }
      encErrBox = `${path} : string attendue`;
      return null;
    }
    case CTag.Sig:
      if (typeof v !== 'boolean') { encErrBox = `${path} : signal attendu`; return null; }
      return v ? 'true' : 'false';
    case CTag.Dec:
      if (!isDec(v)) { encErrBox = `${path} : Dec attendu (decimal A11 — jamais un f64)`; return null; }
      return toStringDec(v as Dec);
    case CTag.Dir:
      if (typeof v !== 'number' || (v !== -1 && v !== 0 && v !== 1)) { encErrBox = `${path} : dir hors domaine`; return null; }
      return String(v);
    case CTag.Osc:
      if (typeof v !== 'number') { encErrBox = `${path} : nombre attendu`; return null; }
      if (!Number.isFinite(v)) { encErrBox = `${path} : NaN/±Inf inexprimable`; return null; }
      if (v < c.oscLo || v > c.oscHi) { encErrBox = `${path} : osc hors domaine [${c.oscLo},${c.oscHi}]`; return null; }
      return String(v);
    case CTag.Time:
    case CTag.F64:
      if (typeof v !== 'number') { encErrBox = `${path} : nombre attendu`; return null; }
      if (!Number.isFinite(v)) { encErrBox = `${path} : NaN/±Inf inexprimable`; return null; }
      return String(v); // ECMA shortest round-trip — déterministe (I7)
    default:
      encErrBox = `${path} : kind hors-fil à l'encodage`;
      return null;
  }
}

/** Enveloppe FROIDE de cellText pour les consommateurs externes (encodeForm, codec-url) —
 * le chemin chaud CSV garde la boîte module-locale (zéro objet par cellule). */
export function leafToText(spec: LeafSpec, v: WireValue, path: string): { readonly ok: string | null } | { readonly err: string } {
  const t = cellText(spec, v, path);
  return encErrBox !== null ? { err: encErrBox } : { ok: t };
}

/** Le nœud est-il mort-sûr (HorsFil — non-feuille ou paramètres hors-domaine) ? */
export const leafDead = (spec: LeafSpec): boolean => spec.tag === CTag.HorsFil;

export function encodeCsv(schema: WireSchema, value: WireValue, delim: number): EncodeResult {
  const name = delim === 0x09 ? 'Tsv' : 'Csv';
  const cc = compile(schema);
  if (cc === null) return { encErr: `$ : schéma ${name} : cible vec(record{…}, N) exigée` };
  if (!Array.isArray(value)) return { encErr: '$ : vec attendu à l\'encodage' };
  if (value.length > cc.n) return { encErr: `$ : vec de ${value.length} > cardinal ${cc.n}` }; // encode STRICT
  if (cc.positional && value.length === 0) {
    // r5-F1 : la table positionnelle VIDE n'a AUCUNE forme de fil (0 octet re-décoderait na,
    // et DecodeError sous required racine — split-brain r5-F2, 3ᵉ membre de la classe
    // r1-F1/r4-F1) → encErr fail-loud ; le mode EN-TÊTE transporte [] (l'en-tête EST sa forme).
    return { encErr: '$ : table positionnelle vide inexprimable (0 octet re-décoderait na) — le mode en-tête transporte []' };
  }
  sinkReset();
  if (!cc.positional) {
    for (let i = 0; i < cc.cols.length; i++) {
      if (i > 0) put(delim);
      const kt = cc.cols[i].keyText;
      // r4-F1 (même classe) : un en-tête mono-colonne à wireKey vide serait une ligne vide
      // sautée — la 1ʳᵉ ligne de DONNÉES deviendrait l'en-tête. `""` s'apparie à la clé vide.
      if (cc.cols.length === 1 && kt === '') { put(0x22); put(0x22); }
      else emitCell(kt, delim); // une wireKey peut porter le délimiteur → quoting uniforme
    }
    put(0x0d);
    put(0x0a);
  }
  for (let r = 0; r < value.length; r++) {
    const row = value[r];
    const rec = typeof row === 'object' && row !== null && !Array.isArray(row) && !isDec(row) && !isView(row) && !(row instanceof Uint8Array)
      ? row as Record<string, WireValue> : null;
    if (rec === null) {
      return { encErr: row === null
        ? `$[${r}] : ligne na inexprimable en CSV (une ligne vide serait sautée au décodage)`
        : `$[${r}] : record attendu à l'encodage` };
    }
    for (let i = 0; i < cc.cols.length; i++) {
      const c = cc.cols[i];
      if (i > 0) put(delim);
      const fv = Object.hasOwn(rec, c.name) ? rec[c.name] : null; // r6-F-A : jamais à travers le prototype
      const text = cellText(c, fv ?? null, `$[${r}]${c.seg}`);
      if (encErrBox !== null) return { encErr: encErrBox };
      // r4-F1 : une ligne MONO-COLONNE dont l'unique cellule émettrait zéro octet ('' ou na)
      // s'écrit `""` (l'idiome RFC de l'en-tête l.14) — une ligne VIDE serait SAUTÉE au
      // re-décodage : perte de ligne SILENCIEUSE (et la porte required §189 avalée avec).
      // Un na mono-colonne re-décode donc na + diag « vide quotée » (l'unique forme de fil) ;
      // une string '' re-décode '' exactement. Multi-colonnes : les délimiteurs gardent la
      // ligne non-vide, cellules nues inchangées.
      if (cc.cols.length === 1 && (text === null || text === '')) { put(0x22); put(0x22); }
      else if (text !== null) {
        // r6-F2 : en POSITIONNEL, la cellule (0,0) EST la tête de trame — une donnée
        // débutant par U+FEFF y serait mangée par stripLeadingBom (acte document, codec.ts)
        // au re-décodage. Quoting FORCÉ : la trame débute alors par `"`, le strip ne mord
        // plus (miroir de la défense `""` r4-F1). En-tête : wireKeys ASCII ⇒ immunisé.
        const force = cc.positional && r === 0 && i === 0 && text.charCodeAt(0) === 0xfeff;
        emitCell(text, delim, force);
      }
    }
    put(0x0d);
    put(0x0a); // CRLF après CHAQUE ligne (RFC 4180)
  }
  return { bytes: sinkTake() };
}
