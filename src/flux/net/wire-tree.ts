// src/flux/net/wire-tree.ts — N5 flux-net : l'ARBRE DE FIL compilé + les ENTONNOIRS DE
// FEUILLE partagés des codecs BINAIRES (Cbor N5, MsgPack N5, Protobuf later).
//
// POURQUOI un foyer : N4 a dupliqué le cœur numérique de codec-json dans codec-csv (fichier
// scellé oblige, épinglé par les MÊMES oracles). N5 ajoute DEUX codecs qui partagent la
// TOTALITÉ de la sémantique de kind — seul le GRAMMAIRE de format diffère. Les dupliquer
// deux fois de plus ouvrirait quatre copies dérivables ; ce module est donc LE foyer N5+ :
//   • l'arbre compilé (WNode/WField/WCtor — miroir ASSUMÉ et CITÉ de compileNode,
//     codec-json.ts SCELLÉ : mêmes tags, mêmes classifications, mêmes défenses r7-F1/r7-F2,
//     mêmes bitmask/bigSeen ≤32/>32) ;
//   • l'état de décodage aplati WD (buf/base/end/pos — une indirection par octet) + diags
//     bornés MAX_DIAGS + fail/finish (doctrine contenu→na+diag / structurel→DecodeError) ;
//   • les ENTONNOIRS DE FEUILLE : primitive de fil (bool, int exact, i/u64 bigint, float,
//     text-span, bytes) × tag de feuille → WireValue — le JUGEMENT DE CONTENU vit ICI, une
//     fois, pour tous les formats binaires.
//
// DOCTRINE DÉCIMALE BINAIRE (A11) : une cible decimal accepte un INT de fil (route entière
// EXACTE — number sûr ou bigint 64-bit, conformée au scale avec garde de precision) ou un
// TEXT de fil (le littéral — token strict RFC 8259, fast path exact ≤15 chiffres prouvé
// différentiellement + repli parseDec épinglé) ; un FLOAT de fil est REFUSÉ (na + diag —
// « nombre→decimal via routine A11, JAMAIS via f64 » §4.4). À l'encode, un Dec s'émet en
// TEXT item du littéral canonique toStringDec — la route TEXTE des deux côtés.
//
// 64-BIT : readU64be/readI64be (cursor) rendent un number EXACT ≤ 2^53, arrondi IEEE
// DÉTERMINISTE au-delà (≡ Number(BigInt) — I7) — suffisant pour les cibles f64. Les cibles
// EXACTES (Dec) reçoivent le bigint reconstruit des moitiés u32 par le format (le kind est
// connu AVANT la valeur — schema-directed §4.1) via leafFromBigInt.
//
// NaN/±Inf de fil → na + diag (le canal num de Flux est fini — miroir du refus d'encode
// Json) ; null ET undefined de fil → na SILENCIEUX (la classe « absence », §4.1) ; -0
// float préservé au décode (fidélité IEEE), mais l'ENCODE canonique émet tout number à
// valeur ENTIÈRE sûre en forme INT la plus courte (miroir String(5)='5' du canon texte ⇒
// -0 → int 0 : les codecs texte ET binaires effacent -0 à l'émission, cohérence I7).

import type { Kind } from '../lang/kinds.ts';
import { parseDec, rescale, toStringDec, type Dec } from '../lang/decimal.ts';
import { parseTimeText, MAX_TIME_TEXT } from '../lang/time.ts';
import { type ByteView, isFresh, subView, scalarBoundary, viewUtf8 } from './bytes.ts';
import {
  type WireSchema, type WireMeta, type WireValue, type WireDiag, type DecodeResult,
  sanitizeCap, DEFAULT_STRING_CAP, DEFAULT_RAW_CAP, MAX_DIAGS, isDec, isView,
} from './schema.ts';

// ── l'arbre compilé (miroir CITÉ de codec-json compileNode — N3 scellé) ─────────────────

// (objet const — `enum` TS n'est pas de la syntaxe effaçable pour strip-types)
export const WTag = { Record: 0, Vec: 1, Variant: 2, String: 3, Signal: 4, Dir: 5, Time: 6, Dec: 7, F64: 8, HorsFil: 9, Osc: 10 } as const;
export type WTag = (typeof WTag)[keyof typeof WTag];

export interface WNode {
  readonly tag: WTag;
  readonly kind: Kind;
  readonly fields: WField[];
  readonly positional: boolean;
  bigSeen: Uint8Array | null; // > 32 champs — scratch du nœud, remis à zéro à l'usage
  readonly el: WNode | null;
  readonly n: number; // cardinal vec ASSAINI (r5-F1 : non-naturel → 0 fail-closed)
  readonly rawCap: number; // borne bytes-item d'un vec (min avec n à l'usage — miroir Raw)
  readonly ctors: WCtor[];
  readonly decScale: number;
  readonly decPrecision: number | null;
  readonly oscLo: number;
  readonly oscHi: number;
  readonly stringCap: number;
  readonly required: boolean;
}
export interface WField {
  readonly name: string;
  readonly protoTrap: boolean; // r6-F-A : « __proto__ » — defineProperty
  readonly seg: string;
  readonly keyBytes: Uint8Array; // wireKey ?? name — appariement byte-à-byte
  readonly node: WNode;
  readonly bit: number;
}
export interface WCtor {
  readonly name: string;
  readonly tagBytes: Uint8Array;
  readonly seg: string;
  readonly payloads: WNode[];
}

const ENC = new TextEncoder();
// ⚠ MÊME MINE que codec-json r4-(a) : cache par IDENTITÉ — ne jamais MUTER un WireSchema.
const COMPILED = new WeakMap<WireSchema, WNode>();

export function compileTree(schema: WireSchema): WNode {
  const hit = COMPILED.get(schema);
  if (hit !== undefined) return hit;
  const root = compileNode(schema.kind, schema.meta, schema.meta?.required === true);
  COMPILED.set(schema, root);
  return root;
}

function compileNode(k: Kind, m: WireMeta | undefined, required: boolean): WNode {
  const base = {
    kind: k, fields: [] as WField[], positional: false, bigSeen: null as Uint8Array | null,
    el: null as WNode | null, n: 0, rawCap: sanitizeCap(m?.rawCapBytes, DEFAULT_RAW_CAP),
    ctors: [] as WCtor[],
    decScale: 0, decPrecision: null as number | null,
    oscLo: -Infinity, oscHi: Infinity,
    stringCap: sanitizeCap(m?.stringCapBytes, DEFAULT_STRING_CAP), required,
  };
  switch (k.k) {
    case 'record': {
      const fields = k.fields.map((f, i): WField => {
        const fm = m?.fields?.[f.name];
        return {
          name: f.name,
          protoTrap: f.name === '__proto__',
          seg: '.' + f.name,
          keyBytes: ENC.encode(fm?.wireKey ?? f.name),
          node: compileNode(f.kind, fm, fm?.required === true),
          bit: i,
        };
      });
      return { ...base, tag: WTag.Record, fields, positional: m?.positional === true, bigSeen: fields.length > 32 ? new Uint8Array(fields.length) : null };
    }
    case 'vec': {
      const nn = Number.isInteger(k.n) && k.n >= 0 ? k.n : 0; // r5-F1 fail-closed
      return { ...base, tag: WTag.Vec, el: compileNode(k.el, m?.fields?.['[]'], false), n: nn };
    }
    case 'variant': {
      const ctors = k.ctors.map((c): WCtor => ({
        name: c.name,
        tagBytes: ENC.encode(c.name),
        seg: '.' + c.name,
        payloads: c.payload.map((p, i) => compileNode(p, m?.fields?.[`${c.name}#${i}`], false)),
      }));
      return { ...base, tag: WTag.Variant, ctors };
    }
    case 'string': return { ...base, tag: WTag.String };
    case 'signal': return { ...base, tag: WTag.Signal };
    case 'dir': return { ...base, tag: WTag.Dir };
    default:
      if ((k.k === 'dim' || k.k === 'lit') && k.repr.r === 'decimal') {
        const { scale, precision } = k.repr; // r7-F1 défense : hors-A11 → mort-sûr
        const saneS = Number.isInteger(scale) && scale >= 0 && scale <= 38;
        const saneP = precision === null || (Number.isInteger(precision) && precision >= 0 && precision <= 38);
        if (!saneS || !saneP) return { ...base, tag: WTag.HorsFil };
        return { ...base, tag: WTag.Dec, decScale: scale, decPrecision: precision };
      }
      if (k.k === 'dim' && k.dim.T === 1 && k.dim.P === 0 && k.dim.V === 0 && k.dim.I === 0 && k.dim.rad === 0 && k.pt) {
        return { ...base, tag: WTag.Time };
      }
      if (k.k === 'osc') { // r7-F2 défense : domaine mort/NaN → HorsFil des DEUX côtés
        const dead = Number.isNaN(k.lo) || Number.isNaN(k.hi) || k.lo > k.hi || k.lo === Infinity || k.hi === -Infinity;
        if (dead) return { ...base, tag: WTag.HorsFil };
        return { ...base, tag: WTag.Osc, oscLo: k.lo, oscHi: k.hi };
      }
      if (k.k === 'num' || k.k === 'ratio' || k.k === 'quantity' || k.k === 'depth' || k.k === 'dim' || k.k === 'lit') {
        return { ...base, tag: WTag.F64 };
      }
      return { ...base, tag: WTag.HorsFil };
  }
}

// ── contexte de décodage (diags/err/chemin — la POSITION vit dans le Cursor N5) ─────────
//
// Les codecs binaires consomment cursor.ts (le foyer pré-déclaré r9-N3/N4 : openCursor =
// la porte de fraîcheur, readU16be/U32be/F64be/… = les lecteurs) ; WD ne porte donc PAS de
// position — seulement le contexte de jugement (spans absolus [from,to) pour les feuilles).

export interface WD {
  buf: Uint8Array;
  base: number; // = view.off (les spans des entonnoirs sont ABSOLUS)
  end: number; // = view.off + view.len
  view: ByteView;
  diags: WireDiag[];
  diagsDropped: number;
  err: { field: string; reason: string } | null;
  path: (string | number)[];
}

export function mkWD(view: ByteView): WD {
  return {
    buf: view.buf, base: view.off, end: view.off + view.len, view,
    diags: [], diagsDropped: 0, err: null, path: [],
  };
}

export function wdPathOf(d: WD): string {
  if (d.path.length === 0) return '$';
  let s = '$';
  for (const seg of d.path) s += typeof seg === 'number' ? `[${seg}]` : seg;
  return s;
}
export function wdDiag(d: WD, reason: string): void {
  if (d.diags.length < MAX_DIAGS) d.diags.push({ path: wdPathOf(d), reason });
  else d.diagsDropped++;
}
export function wdFail(d: WD, reason: string): null {
  if (d.err === null) d.err = { field: wdPathOf(d), reason };
  return null;
}
export function wdFinish(d: WD, v: WireValue): DecodeResult {
  if (d.err !== null) return { err: d.err, diags: d.diags, diagsDropped: d.diagsDropped };
  return { ok: v, diags: d.diags, diagsDropped: d.diagsDropped };
}

export const wLeafView = (d: WD, from: number, to: number): ByteView => subView(d.view, from - d.base, to - from);

export function wSetField(out: Record<string, WireValue>, f: WField, v: WireValue): void {
  if (f.protoTrap) Object.defineProperty(out, f.name, { value: v, enumerable: true, writable: true, configurable: true });
  else out[f.name] = v;
}

// ── cœur numérique TEXTE (3ᵉ miroir CITÉ de codec-json §nombres — mêmes oracles) ────────
//
// Token STRICT RFC 8259 sur un span ENTIER + fast paths exacts (≤ 15 chiffres sans
// exposant) prouvés différentiellement contre Number / parseDec+rescale (tests N5, mêmes
// lanes que codec-json-diff/codec-csv). Le repli decimal est parseDec ÉPINGLÉ (A11).

let nTokStart = 0, nTokEnd = 0, nDigits = 0, nFracLen = 0, nHasExp = false, nNeg = false;
const POW10 = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15];

function scanNumSpan(buf: Uint8Array, from: number, to: number): boolean {
  let p = from;
  nTokStart = p;
  nNeg = p < to && buf[p] === 0x2d;
  if (nNeg) p++;
  const d0 = p < to ? buf[p] : -1;
  let digits = 0;
  if (d0 === 0x30) { p++; digits = 1; }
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
  if (p !== to) return false; // le span ENTIER est le token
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

/** MIROIR EXACT de mkDecChecked (codec-json r1-F5) : |unscaled| ≤ 10^p − 1. */
function mkDecNum(d: WD, unscaledNum: number, n: WNode): WireValue {
  const p = n.decPrecision;
  if (p !== null && p < POW10.length && Math.abs(unscaledNum) > POW10[p] - 1) {
    wdDiag(d, 'decimal-overflow (precision A11)');
    return null;
  }
  return { unscaled: BigInt(unscaledNum), scale: n.decScale, precision: n.decPrecision } as Dec;
}

/** Garde de precision en BIGINT (route 64-bit exacte) — même borne que mkDecChecked. */
function mkDecBig(d: WD, unscaled: bigint, n: WNode): WireValue {
  const p = n.decPrecision;
  if (p !== null) {
    const lim = 10n ** BigInt(p) - 1n;
    if ((unscaled < 0n ? -unscaled : unscaled) > lim) {
      wdDiag(d, 'decimal-overflow (precision A11)');
      return null;
    }
  }
  return { unscaled, scale: n.decScale, precision: n.decPrecision } as Dec;
}

// ── ENTONNOIRS DE FEUILLE (décode) — primitive de fil × tag → WireValue ─────────────────

/** Cible COMPOSITE/HorsFil nourrie d'une primitive de fil — le message de forme du miroir
 * Json (« objet attendu », « array attendu »…) ; sinon le message de feuille fourni. */
function shapeMiss(d: WD, n: WNode, leafMsg: string): null {
  switch (n.tag) {
    case WTag.Record: wdDiag(d, n.positional ? 'array positionnel attendu' : 'objet attendu'); return null;
    case WTag.Vec: wdDiag(d, 'array attendu'); return null;
    case WTag.Variant: wdDiag(d, 'variant attendu ("Ctor" ou {"Ctor": …})'); return null;
    case WTag.HorsFil: wdDiag(d, 'kind hors-fil au décodage'); return null;
    default: wdDiag(d, leafMsg); return null;
  }
}

export function leafFromBool(d: WD, n: WNode, b: boolean): WireValue {
  if (n.tag === WTag.Signal) return b;
  if (n.tag === WTag.String) { wdDiag(d, 'string attendue'); return null; }
  if (n.tag === WTag.Dec) { wdDiag(d, 'decimal attendu'); return null; }
  return shapeMiss(d, n, 'nombre attendu');
}

/** Int de fil EXACT (|v| ≤ 2^53−1 garanti par l'appelant). */
export function leafFromInt(d: WD, n: WNode, v: number): WireValue {
  switch (n.tag) {
    case WTag.F64: case WTag.Time: return v;
    case WTag.Dir:
      if (v === -1 || v === 0 || v === 1) return v;
      wdDiag(d, 'dir hors domaine {-1,0,1}');
      return null;
    case WTag.Osc:
      if (v >= n.oscLo && v <= n.oscHi) return v;
      wdDiag(d, `osc hors domaine [${n.oscLo},${n.oscHi}]`);
      return null;
    case WTag.Dec: { // route entière EXACTE : unscaled = v·10^s, garde precision
      const s = n.decScale;
      if (s < POW10.length) {
        const up = v * POW10[s];
        if (Number.isSafeInteger(up)) return mkDecNum(d, up, n);
      }
      return mkDecBig(d, BigInt(v) * 10n ** BigInt(n.decScale), n);
    }
    case WTag.Signal: wdDiag(d, 'signal attendu (true/false)'); return null;
    case WTag.String: wdDiag(d, 'string attendue'); return null;
    default: return shapeMiss(d, n, 'nombre attendu');
  }
}

/** Int de fil 64-bit EXACT (bigint) — la route des cibles exactes ; les cibles f64
 * reçoivent Number(big) (arrondi IEEE déterministe, I7). */
export function leafFromBigInt(d: WD, n: WNode, big: bigint): WireValue {
  if (n.tag === WTag.Dec) return mkDecBig(d, big * 10n ** BigInt(n.decScale), n);
  return leafFromInt(d, n, Number(big)); // arrondi déterministe puis les mêmes portes
}

/** Float de fil (f16/f32/f64). Une cible Dec REFUSE (A11 — route texte/int seulement). */
export function leafFromFloat(d: WD, n: WNode, v: number): WireValue {
  if (n.tag === WTag.Dec) { wdDiag(d, 'decimal via f64 interdit (A11 — route texte/int)'); return null; }
  if (n.tag === WTag.Signal) { wdDiag(d, 'signal attendu (true/false)'); return null; }
  if (n.tag === WTag.String) { wdDiag(d, 'string attendue'); return null; }
  if (n.tag !== WTag.F64 && n.tag !== WTag.Time && n.tag !== WTag.Dir && n.tag !== WTag.Osc) {
    return shapeMiss(d, n, 'nombre attendu');
  }
  if (!Number.isFinite(v)) { wdDiag(d, 'NaN/±Inf hors domaine (canal num fini)'); return null; }
  if (n.tag === WTag.Dir) {
    if (v === -1 || v === 0 || v === 1) return v;
    wdDiag(d, 'dir hors domaine {-1,0,1}');
    return null;
  }
  if (n.tag === WTag.Osc) {
    if (v >= n.oscLo && v <= n.oscHi) return v;
    wdDiag(d, `osc hors domaine [${n.oscLo},${n.oscHi}]`);
    return null;
  }
  return v; // F64 / Time
}

const UTF8F = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Text de fil [from,to) → feuille. String : vue zéro-copie si ASCII pur ≤ cap (les
 * contrôles nus sont LÉGAUX en binaire — pas de règle RFC 8259 ici), sinon décodage strict
 * WHATWG (cap à frontière de scalaire A12) ; num/Dec : le token STRICT sur le span ENTIER
 * (l'idiome « prix quotés » voyage aussi en binaire) ; Time-texte : routine N6 → na nommé. */
export function leafFromTextSpan(d: WD, n: WNode, from: number, to: number): WireValue {
  const { buf } = d;
  switch (n.tag) {
    case WTag.String: {
      let ascii = true;
      for (let i = from; i < to; i++) {
        if (buf[i] >= 0x80) { ascii = false; break; }
      }
      const len = to - from;
      const cap = n.stringCap;
      if (ascii) {
        if (len <= cap) return len === 0 ? '' : wLeafView(d, from, to);
        wdDiag(d, `string tronquée au cap (${cap})`);
        return wLeafView(d, from, from + cap); // ASCII : toute coupe est frontière
      }
      let end = to;
      let truncated = false;
      if (len > cap) {
        end = from + scalarBoundary(buf, from, cap);
        truncated = true;
      }
      try {
        const s = UTF8F.decode(buf.subarray(from, end));
        if (truncated) wdDiag(d, `string tronquée au cap (${cap})`);
        return s;
      } catch {
        wdDiag(d, 'octets UTF-8 invalides dans un text');
        return null;
      }
    }
    case WTag.Dec: {
      if (!scanNumSpan(buf, from, to)) { wdDiag(d, 'decimal string-wrappé malformé'); return null; }
      if (!nHasExp && nDigits <= 15) {
        const iv = intExact(buf);
        const ds = n.decScale;
        if (nFracLen === ds) return mkDecNum(d, iv, n);
        if (nFracLen < ds) {
          const up = iv * POW10[ds - nFracLen];
          if (Number.isSafeInteger(up)) return mkDecNum(d, up, n);
        } else if (nFracLen - ds < POW10.length) {
          return mkDecNum(d, halfEvenDiv(iv, POW10[nFracLen - ds]), n);
        }
      }
      const dec = parseDec(tokenString(buf) + 'd'); // LA routine épinglée A11
      if (dec === null) { wdDiag(d, 'decimal hors domaine A11'); return null; }
      const scaled = rescale(dec, n.decScale, n.decPrecision);
      if (scaled === null) { wdDiag(d, 'decimal-overflow (precision A11)'); return null; }
      return scaled;
    }
    case WTag.F64: case WTag.Dir: case WTag.Osc: {
      if (!scanNumSpan(buf, from, to)) { wdDiag(d, 'nombre string-wrappé malformé'); return null; }
      let v: number;
      if (!nHasExp && nDigits <= 15) v = intExact(buf) / POW10[nFracLen];
      else {
        v = Number(tokenString(buf));
        if (!Number.isFinite(v)) { wdDiag(d, 'nombre hors domaine f64'); return null; }
      }
      if (n.tag === WTag.Dir) {
        if (v === -1 || v === 0 || v === 1) return v;
        wdDiag(d, 'dir hors domaine {-1,0,1}');
        return null;
      }
      if (n.tag === WTag.Osc) {
        if (v >= n.oscLo && v <= n.oscHi) return v;
        wdDiag(d, `osc hors domaine [${n.oscLo},${n.oscHi}]`);
        return null;
      }
      return v;
    }
    case WTag.Time: {
      // time-string : LA routine épinglée N6 (câblage du point pré-déclaré ; ISO→RFC-822)
      if (to - from > MAX_TIME_TEXT) { wdDiag(d, 'time-string invalide (ISO-8601 / RFC-822)'); return null; }
      let t = '';
      for (let i = from; i < to; i++) t += String.fromCharCode(buf[i]); // ASCII calendaire (haut → parse null)
      const ms = parseTimeText(t);
      if (ms === null) { wdDiag(d, 'time-string invalide (ISO-8601 / RFC-822)'); return null; }
      return ms;
    }
    case WTag.Signal: wdDiag(d, 'signal attendu (true/false)'); return null;
    default: return shapeMiss(d, n, 'kind hors-fil au décodage');
  }
}

/** Bytes de fil [from,to) → cible vec(num, N) : VUE zéro-copie bornée min(n, rawCap) —
 * la MÊME borne que Raw (r5-F4 : 1 élément = 1 octet). Autre cible → na + diag. */
export function bytesIntoNode(d: WD, n: WNode, from: number, to: number): WireValue {
  if (n.tag === WTag.Vec && (n.el as WNode).tag === WTag.F64 && (n.el as WNode).kind.k === 'num') {
    const cap = Math.min(n.n, n.rawCap);
    const len = to - from;
    if (len > cap) {
      wdDiag(d, `bytes débordent le cap (${len} > ${cap})`);
      return null;
    }
    return wLeafView(d, from, to);
  }
  if (n.tag === WTag.String) { wdDiag(d, 'string attendue (bytes de fil — cible text exigée)'); return null; }
  return shapeMiss(d, n, 'bytes de fil inattendus pour ce kind');
}

// ── classification d'ENCODE partagée (les portes de valeur ; l'émission reste au format) ─
//
// Boîtes module-locales (zéro alloc par feuille — patron codec-csv). Le format lit encK
// puis émet la forme la plus courte. `Int` n'est choisi que pour les entiers SÛRS
// (Number.isSafeInteger) — au-delà, forme FLOAT (documenté ; miroir du canon texte).

export const EncK = { Null: 0, Bool: 1, Int: 2, Float: 3, Text: 4, Bytes: 5, Err: 6 } as const;
export type EncK = (typeof EncK)[keyof typeof EncK];

export let encK: EncK = EncK.Null;
export let encB = false;
export let encN = 0;
export let encT = '';
export let encErr = '';

/** Classifie une FEUILLE à l'encode — pose les boîtes. Miroir des portes de codec-json
 * (mêmes messages, mêmes domaines, mêmes acceptations string/vue/u8). */
export function classifyEncLeaf(n: WNode, v: WireValue, path: string): void {
  encK = EncK.Err;
  encErr = '';
  if (v === null) { encK = EncK.Null; return; }
  switch (n.tag) {
    case WTag.Signal:
      if (typeof v !== 'boolean') { encErr = `${path} : signal attendu`; return; }
      encB = v;
      encK = EncK.Bool;
      return;
    case WTag.String: {
      if (typeof v === 'string') { encT = v; encK = EncK.Text; return; }
      if (isView(v)) {
        if (!isFresh(v)) { encErr = `${path} : vue périmée à l'encodage`; return; }
        const s = viewUtf8(v);
        if (s === null) { encErr = `${path} : vue non-UTF-8 à l'encodage`; return; }
        encT = s;
        encK = EncK.Text;
        return;
      }
      if (v instanceof Uint8Array) {
        try { encT = UTF8F.decode(v); encK = EncK.Text; return; }
        catch { encErr = `${path} : octets non-UTF-8 à l'encodage`; return; }
      }
      encErr = `${path} : string attendue`;
      return;
    }
    case WTag.Dec:
      if (!isDec(v)) { encErr = `${path} : Dec attendu (decimal A11 — jamais un f64)`; return; }
      encT = toStringDec(v as Dec); // la route TEXTE canonique — jamais un float de fil
      encK = EncK.Text;
      return;
    case WTag.Dir:
      if (typeof v !== 'number' || (v !== -1 && v !== 0 && v !== 1)) { encErr = `${path} : dir hors domaine`; return; }
      encN = v;
      encK = EncK.Int;
      return;
    case WTag.Osc:
      if (typeof v !== 'number') { encErr = `${path} : nombre attendu`; return; }
      if (!Number.isFinite(v)) { encErr = `${path} : NaN/±Inf inexprimable`; return; }
      if (v < n.oscLo || v > n.oscHi) { encErr = `${path} : osc hors domaine [${n.oscLo},${n.oscHi}]`; return; }
      encN = v;
      encK = Number.isSafeInteger(v) ? EncK.Int : EncK.Float;
      return;
    case WTag.Time:
    case WTag.F64:
      if (typeof v !== 'number') { encErr = `${path} : nombre attendu`; return; }
      if (!Number.isFinite(v)) { encErr = `${path} : NaN/±Inf inexprimable`; return; }
      encN = v;
      encK = Number.isSafeInteger(v) ? EncK.Int : EncK.Float; // -0 : isSafeInteger(-0)=true → int 0 (canon)
      return;
    default:
      encErr = `${path} : kind hors-fil à l'encodage`;
      return;
  }
}
