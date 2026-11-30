// src/flux/net/codec-json.ts — N3 flux-net : le value-codec `Json`, dirigé par le kind (§4).
//
// « Décoder n'est pas parser-puis-projeter : c'est REMPLIR les champs en place, en lisant
// les octets UNE fois, en sautant tout champ surnuméraire, en posant na sur tout champ
// absent ou incompatible » (§4.1). Chemin CHAUD du pilier — architecture garbage-less :
//
//   • SCHÉMA PRÉCOMPILÉ (WeakMap, une fois par WireSchema) : matchers de clés en OCTETS
//     (aucune string fabriquée pour apparier une clé — comparaison byte-à-byte contre les
//     keyBytes précompilées, wireKey §4.4 comprise), tag de feuille en ENUM (switch entier,
//     zéro inspection de kind par valeur), segments de chemin précalculés (le chemin ne
//     JOINT que sur diagnostic), caps assainis au compile (jamais par-frame).
//   • TAMPONS APLATIS : (buf, base, end) + pos LOCAL dans les boucles serrées — une seule
//     indirection par octet, jamais view.buf[view.off+pos] par octet.
//   • suivi de champs par BITMASK (≤ 32 champs ; au-delà : tampon d'octets du nœud compilé,
//     remis à zéro in situ) — jamais un Set par record par frame.
//   • FAST PATHS NUMÉRIQUES EXACTS, différentiellement prouvés (tests) :
//       f64 : ≤ 15 chiffres sans exposant → accumulation entière exacte (÷10^s correctement
//             arrondi = Number(str), une division d'exacts) ; sinon Number(token).
//       Dec : ≤ 15 chiffres sans exposant → entier + conformation half-even au scale déclaré
//             (mêmes maths que divHalfEven, sur exacts) ; SINON la routine ÉPINGLÉE A11
//             parseDec (lang/decimal.ts) reste l'AUTORITÉ et l'unique repli — jamais f64.
//   • STRINGS : fast-path ASCII-imprimable sans échappement → VUE zéro-copie (arène N2) ;
//     échappements/non-ASCII → scratch (validation stricte WHATWG, paires de surrogates) ;
//     contenu pourri (échappement/UTF-8/contrôle nu) = na + diag — la trame SURVIT ;
//     structurel (non terminé, \u tronqué en fin) = DecodeError. Caps A12 : troncature à
//     frontière de scalaire + diag.
//   • TOLERANT-READER (§189) : absent/null/incompatible → na + diag COMPTÉ (borné
//     MAX_DIAGS) ; REQUIRED cassé → DecodeError(field, reason), trame sautée (§2.2).
//   • VARIANT (mapping v1 clos) : payload 0 = "Ctor" ; 1 = {"Ctor": v} ; k = {"Ctor":[…]}.
//   • Clés dupliquées : DERNIER-GAGNE (JSON.parse, déterministe). Skip ITÉRATIF plafonné
//     (SKIP_DEPTH_CAP — le contenu sauté est du fil arbitraire, pas du schéma §186).
//   • time : nombre = époque ms ; string ISO = routines temps épinglées N6 → na + diag.
//
// ENCODE symétrique (§4.3) : octets DÉTERMINISTES (ordre du SCHÉMA, zéro espace, String(n)
// ECMA shortest round-trip, toStringDec canonique, NaN/±Inf refusés) via un ByteSink à
// scratch réutilisé — une seule copie finale possédée. La même valeur produit les mêmes
// octets partout (I7).

import type { Kind } from '../lang/kinds.ts';
import { parseDec, rescale, toStringDec, type Dec } from '../lang/decimal.ts';
import { parseTimeText, MAX_TIME_TEXT } from '../lang/time.ts';
import { type ByteView, viewUtf8, isFresh, subView } from './bytes.ts';
import {
  type WireSchema, type WireMeta, type WireValue, type WireDiag, type DecodeResult,
  sanitizeCap, DEFAULT_STRING_CAP, MAX_DIAGS, isDec, isView,
} from './schema.ts';

export const SKIP_DEPTH_CAP = 512;

// ── compilation du schéma (une fois — jamais de travail de schéma par-frame) ─────────────

// (objet const — `enum` TS n'est pas de la syntaxe effaçable pour strip-types)
const Tag = { Record: 0, Vec: 1, Variant: 2, String: 3, Signal: 4, Dir: 5, Time: 6, Dec: 7, F64: 8, HorsFil: 9, Osc: 10 } as const;
type Tag = (typeof Tag)[keyof typeof Tag];

interface CNode {
  readonly tag: Tag;
  readonly kind: Kind;
  // record
  readonly fields: CField[];
  readonly positional: boolean;
  bigSeen: Uint8Array | null; // > 32 champs — scratch du nœud, remis à zéro après usage
  // vec
  readonly el: CNode | null;
  readonly n: number;
  // variant
  readonly ctors: CCtor[];
  // feuilles
  readonly decScale: number;
  readonly decPrecision: number | null;
  readonly oscLo: number; // r4-F2 : bornes du treillis d'intervalle osc — opposées au fil
  readonly oscHi: number;
  readonly stringCap: number;
  readonly required: boolean; // porté par le champ/slot PORTEUR (racine : meta.required)
}
interface CField {
  readonly name: string;
  readonly protoTrap: boolean; // r6-F-A : name === '__proto__' — assignation via defineProperty
  readonly seg: string; // '.name' précompilé — poussé tel quel (zéro concat par visite)
  readonly keyBytes: Uint8Array; // wireKey ?? name en octets (l'appariement est byte-à-byte)
  readonly node: CNode;
  readonly bit: number;
}
interface CCtor {
  readonly name: string;
  readonly tagBytes: Uint8Array;
  readonly seg: string;
  readonly payloads: CNode[];
}

const ENC = new TextEncoder();
// ⚠ MINE DOCUMENTÉE (r4-(a)) : le cache est par IDENTITÉ d'objet — un WireSchema est de la
// host-form CONST « épinglée au hash » (§4.4, champs readonly) ; le MUTER après un premier
// décodage laisserait un compilé périmé SILENCIEUX. Ne jamais muter un schéma : en créer un.
const COMPILED = new WeakMap<WireSchema, CNode>();

function compile(schema: WireSchema): CNode {
  const hit = COMPILED.get(schema);
  if (hit !== undefined) return hit;
  const root = compileNode(schema.kind, schema.meta, schema.meta?.required === true);
  COMPILED.set(schema, root);
  return root;
}

function compileNode(k: Kind, m: WireMeta | undefined, required: boolean): CNode {
  const base = {
    kind: k, fields: [] as CField[], positional: false, bigSeen: null as Uint8Array | null,
    el: null as CNode | null, n: 0, ctors: [] as CCtor[],
    decScale: 0, decPrecision: null as number | null,
    oscLo: -Infinity, oscHi: Infinity,
    stringCap: sanitizeCap(m?.stringCapBytes, DEFAULT_STRING_CAP), required,
  };
  switch (k.k) {
    case 'record': {
      const fields = k.fields.map((f, i): CField => {
        const fm = m?.fields?.[f.name];
        return {
          name: f.name,
          protoTrap: f.name === '__proto__', // refusé au hash ; défense si appel non-validé
          seg: '.' + f.name,
          keyBytes: ENC.encode(fm?.wireKey ?? f.name),
          node: compileNode(f.kind, fm, fm?.required === true),
          bit: i,
        };
      });
      return { ...base, tag: Tag.Record, fields, positional: m?.positional === true, bigSeen: fields.length > 32 ? new Uint8Array(fields.length) : null };
    }
    case 'vec': {
      // r5-F1 défense : n non-naturel (refusé par validateWireSchema) → 0 fail-closed ici
      // aussi (out.length >= NaN serait toujours faux = canal débridé).
      const nn = Number.isInteger(k.n) && k.n >= 0 ? k.n : 0;
      return { ...base, tag: Tag.Vec, el: compileNode(k.el, m?.fields?.['[]'], false), n: nn };
    }
    case 'variant': {
      const ctors = k.ctors.map((c): CCtor => ({
        name: c.name,
        tagBytes: ENC.encode(c.name),
        seg: '.' + c.name,
        payloads: c.payload.map((p, i) => compileNode(p, m?.fields?.[`${c.name}#${i}`], false)),
      }));
      return { ...base, tag: Tag.Variant, ctors };
    }
    case 'string': return { ...base, tag: Tag.String };
    case 'signal': return { ...base, tag: Tag.Signal };
    case 'dir': return { ...base, tag: Tag.Dir };
    default:
      if ((k.k === 'dim' || k.k === 'lit') && k.repr.r === 'decimal') {
        // r7-F1 défense (refusé au hash) : paramètres hors A11 → nœud MORT-SÛR (HorsFil :
        // tout décode na+diag, tout encode encErr) — jamais un THROW ni un Dec hors-domaine.
        const { scale, precision } = k.repr;
        const saneS = Number.isInteger(scale) && scale >= 0 && scale <= 38;
        const saneP = precision === null || (Number.isInteger(precision) && precision >= 0 && precision <= 38);
        if (!saneS || !saneP) return { ...base, tag: Tag.HorsFil };
        return { ...base, tag: Tag.Dec, decScale: scale, decPrecision: precision };
      }
      if (k.k === 'dim' && k.dim.T === 1 && k.dim.P === 0 && k.dim.V === 0 && k.dim.I === 0 && k.dim.rad === 0 && k.pt) {
        return { ...base, tag: Tag.Time };
      }
      if (k.k === 'osc') {
        // r7-F2 défense : une borne NaN rendait le décode fail-closed (v>=NaN false) mais
        // l'ENCODE fail-open (v<NaN||v>NaN false → émis) — split r5-F2. Domaine mort/NaN
        // (refusé au hash) → HorsFil des DEUX côtés.
        const dead = Number.isNaN(k.lo) || Number.isNaN(k.hi) || k.lo > k.hi || k.lo === Infinity || k.hi === -Infinity;
        if (dead) return { ...base, tag: Tag.HorsFil };
        return { ...base, tag: Tag.Osc, oscLo: k.lo, oscHi: k.hi }; // r4-F2
      }
      if (k.k === 'num' || k.k === 'ratio' || k.k === 'quantity' || k.k === 'depth' || k.k === 'dim' || k.k === 'lit') {
        return { ...base, tag: Tag.F64 };
      }
      return { ...base, tag: Tag.HorsFil }; // refusé par validateWireSchema — défense totale
  }
}

// ── état de décodage (aplati — une indirection par octet) ───────────────────────────────

interface D {
  buf: Uint8Array;
  base: number; // = view.off
  end: number; // = view.off + view.len
  pos: number; // ABSOLU dans buf (base ≤ pos ≤ end)
  view: ByteView; // la vue mère (fabrique des sous-vues de feuilles)
  diags: WireDiag[];
  diagsDropped: number;
  err: { field: string; reason: string } | null;
  path: (string | number)[]; // segments précompilés / indices — joints SEULEMENT sur diag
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

const isWs = (b: number): boolean => b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d;
function skipWs(d: D): void {
  let p = d.pos;
  const { buf, end } = d;
  while (p < end && isWs(buf[p])) p++;
  d.pos = p;
}
const isDigit = (b: number): boolean => b >= 0x30 && b <= 0x39;

/** Sous-vue de feuille [from, to) (offsets ABSOLUS) — 1 alloc par feuille GARDÉE seulement ;
 * via subView : la MARQUE de vue (r2-F-1) et la génération sont préservées à la source. */
const leafView = (d: D, from: number, to: number): ByteView =>
  subView(d.view, from - d.base, to - from);

/** Pose un champ décodé — r6-F-A : un nom `__proto__` passe par defineProperty (propriété
 * PROPRE, jamais l'accesseur d'Object.prototype que le fil contrôlerait). */
function setField(out: Record<string, WireValue>, f: CField, v: WireValue): void {
  if (f.protoTrap) Object.defineProperty(out, f.name, { value: v, enumerable: true, writable: true, configurable: true });
  else out[f.name] = v;
}

// ── entrée ───────────────────────────────────────────────────────────────────────────────

export function decodeJson(schema: WireSchema, view: ByteView): DecodeResult {
  if (!isFresh(view)) {
    return { err: { field: '$', reason: 'vue périmée (tick clos avant décodage)' }, diags: [], diagsDropped: 0 };
  }
  const root = compile(schema);
  const d: D = {
    buf: view.buf, base: view.off, end: view.off + view.len, pos: view.off, view,
    diags: [], diagsDropped: 0, err: null, path: [],
  };
  skipWs(d);
  if (d.pos >= d.end) {
    // trame vide : na tolérant (ligne blanche NDJSON) ; required racine → err
    if (root.required) fail(d, 'trame vide sur cible required');
    return finish(d, null);
  }
  const v = decodeNode(d, root);
  skipWs(d);
  if (d.err === null && d.pos < d.end) fail(d, 'octets après la valeur racine (trailing)');
  if (d.err === null && root.required && v === null) fail(d, 'required : valeur racine na');
  return finish(d, v);
}

function finish(d: D, v: WireValue): DecodeResult {
  if (d.err !== null) return { err: d.err, diags: d.diags, diagsDropped: d.diagsDropped };
  return { ok: v, diags: d.diags, diagsDropped: d.diagsDropped };
}

// ── dispatch compilé ─────────────────────────────────────────────────────────────────────

function decodeNode(d: D, n: CNode): WireValue {
  if (d.err !== null) return null;
  skipWs(d);
  const b = d.pos < d.end ? d.buf[d.pos] : -1;
  if (b === -1) { fail(d, 'fin de trame inattendue'); return null; }
  if (b === 0x6e) return eatLiteral(d, 'null') ? null : null; // null → na (tout kind)
  switch (n.tag) {
    case Tag.Record: return n.positional ? decodeRecordPositional(d, n) : decodeRecordObject(d, n);
    case Tag.Vec: return decodeVec(d, n);
    case Tag.Variant: return decodeVariant(d, n);
    case Tag.String: return decodeStringLeaf(d, n);
    case Tag.Signal: return decodeSignal(d, b);
    case Tag.Dir: return decodeDir(d, b);
    case Tag.Time: return decodeTime(d, b);
    case Tag.Dec: return decodeDecimal(d, n, b);
    case Tag.F64: return decodeF64(d, b);
    case Tag.Osc: { // r4-F2 : miroir de decodeDir — l'intervalle du treillis s'oppose au fil
      const v = decodeF64(d, b);
      if (v === null) return null;
      if (v >= n.oscLo && v <= n.oscHi) return v;
      diag(d, `osc hors domaine [${n.oscLo},${n.oscHi}]`);
      return null;
    }
    case Tag.HorsFil: diag(d, 'kind hors-fil au décodage'); skipValue(d); return null;
  }
}

function eatLiteral(d: D, lit: string): boolean {
  const { buf, end } = d;
  let p = d.pos;
  for (let i = 0; i < lit.length; i++, p++) {
    if (p >= end || buf[p] !== lit.charCodeAt(i)) { fail(d, `littéral malformé (attendu ${lit})`); return false; }
  }
  d.pos = p;
  return true;
}

function decodeSignal(d: D, b: number): WireValue {
  if (b === 0x74) return eatLiteral(d, 'true') ? true : null;
  if (b === 0x66) return eatLiteral(d, 'false') ? false : null;
  diag(d, 'signal attendu (true/false)');
  skipValue(d);
  return null;
}

function decodeDir(d: D, b: number): WireValue {
  const v = decodeF64(d, b);
  if (v === null) return null;
  if (v === -1 || v === 0 || v === 1) return v;
  diag(d, 'dir hors domaine {-1,0,1}');
  return null;
}

function decodeTime(d: D, b: number): WireValue {
  if (b === 0x22) { // time-string : LA routine épinglée N6 (lang/time.ts — câblage du point
    const from = scanString(d); // pré-déclaré « na en attendant », ordre unique ISO→RFC-822)
    if (from < 0) return null;
    if (strEndAbs - from > MAX_TIME_TEXT) { diag(d, 'time-string invalide (ISO-8601 / RFC-822)'); return null; }
    let txt: string | null;
    if (!strHadEscapeOrHigh) {
      let t = '';
      for (let p = from; p < strEndAbs; p++) t += String.fromCharCode(d.buf[p]);
      txt = t;
    } else { // échappements RFC-légaux ("2017\u002D…") : construits puis jugés
      const built = buildString(d, from, strEndAbs, MAX_TIME_TEXT);
      txt = typeof built === 'string' ? built : null;
    }
    const ms = txt === null ? null : parseTimeText(txt);
    if (ms === null) { diag(d, 'time-string invalide (ISO-8601 / RFC-822)'); return null; }
    return ms;
  }
  return decodeF64(d, b); // époque ms — f64 exact pour tout entier ≤ 2^53
}

// ── nombres : token strict RFC 8259 + fast paths exacts ─────────────────────────────────
//
// numScan pose dans d.num* la géométrie du token : [tokStart, tokEnd), intDigits,
// fracDigits, hasExp — le fast path lit les CHIFFRES directement (aucune string) quand
// digits ≤ 15 et sans exposant ; sinon repli sur la voie string (Number / parseDec).

let numTokStart = 0, numTokEnd = 0, numDigits = 0, numFracLen = 0, numHasExp = false, numNeg = false;

/** Scanne un token numérique STRICT à d.pos — true = token posé ; false = STRUCTUREL (fail). */
function numScan(d: D): boolean {
  const { buf, end } = d;
  let p = d.pos;
  numTokStart = p;
  numNeg = p < end && buf[p] === 0x2d;
  if (numNeg) p++;
  const d0 = p < end ? buf[p] : -1;
  let digits = 0;
  if (d0 === 0x30) { p++; digits = 1; } // 0 : jamais suivi d'un chiffre (01 interdit)
  else if (d0 >= 0x31 && d0 <= 0x39) { do { p++; digits++; } while (p < end && isDigit(buf[p])); }
  else { fail(d, 'nombre malformé'); return false; }
  let fracLen = 0;
  if (p < end && buf[p] === 0x2e) {
    p++;
    if (p >= end || !isDigit(buf[p])) { fail(d, 'nombre malformé (frac vide)'); return false; }
    do { p++; fracLen++; digits++; } while (p < end && isDigit(buf[p]));
  }
  let hasExp = false;
  if (p < end && (buf[p] === 0x65 || buf[p] === 0x45)) {
    hasExp = true;
    p++;
    if (p < end && (buf[p] === 0x2b || buf[p] === 0x2d)) p++;
    if (p >= end || !isDigit(buf[p])) { fail(d, 'nombre malformé (exposant vide)'); return false; }
    do { p++; } while (p < end && isDigit(buf[p]));
  }
  numTokEnd = p;
  numDigits = digits;
  numFracLen = fracLen;
  numHasExp = hasExp;
  d.pos = p;
  return true;
}

/** Accumule les chiffres [numTokStart..numTokEnd) en ENTIER exact (appelé ssi digits ≤ 15). */
function numIntExact(d: D): number {
  const { buf } = d;
  let v = 0;
  for (let p = numTokStart + (numNeg ? 1 : 0); p < numTokEnd; p++) {
    const b = buf[p];
    if (b === 0x2e) continue;
    v = v * 10 + (b - 0x30);
  }
  return numNeg ? -v : v;
}

const POW10 = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15];

function tokenString(d: D): string {
  let s = '';
  for (let p = numTokStart; p < numTokEnd; p++) s += String.fromCharCode(d.buf[p]);
  return s;
}

function decodeF64(d: D, b: number): number | null {
  if (b === 0x22) return decodeF64Wrapped(d); // "0.016" — prix quotés
  if (b !== 0x2d && !isDigit(b)) { diag(d, 'nombre attendu'); skipValue(d); return null; }
  if (!numScan(d)) return null;
  if (!numHasExp && numDigits <= 15) {
    // exact : int/10^frac — une division d'exacts, correctement arrondie ≡ Number(token)
    // (prouvé différentiellement — codec-json.test.mjs). Couvre timestamps/qtys/prix.
    return numIntExact(d) / POW10[numFracLen];
  }
  const v = Number(tokenString(d));
  if (!Number.isFinite(v)) { diag(d, 'nombre hors domaine f64'); return null; }
  return v;
}

/** f64 string-wrappé : le CONTENU doit être un token strict — vérifié byte-à-byte in situ
 * (jamais de regex, jamais de string sur le chemin heureux). */
function decodeF64Wrapped(d: D): number | null {
  const s = scanString(d);
  if (s < 0) return null;
  const e = strEndAbs;
  if (strHadEscapeOrHigh) { diag(d, 'nombre string-wrappé malformé'); return null; }
  const save = { pos: d.pos, err: d.err };
  d.pos = s;
  const savedEnd = d.end;
  d.end = e; // le token doit consommer TOUT le contenu de la string
  const okTok = s < e && numScan(d) && d.pos === e;
  const wasErr = d.err;
  d.end = savedEnd;
  d.pos = save.pos;
  if (!okTok) {
    d.err = save.err; // un token pourri DANS une string est du CONTENU (na), pas structurel
    diag(d, 'nombre string-wrappé malformé');
    return null;
  }
  d.err = wasErr;
  if (!numHasExp && numDigits <= 15) return numIntExact(d) / POW10[numFracLen];
  const v = Number(tokenString(d));
  if (!Number.isFinite(v)) { diag(d, 'nombre hors domaine f64'); return null; }
  return v;
}

// half-even sur exacts — mêmes maths que divHalfEven (lang/decimal.ts), différentiellement
// prouvé contre parseDec+rescale (tests). u, p exacts (≤ 2^53) ⇒ trunc/rem exacts.
function halfEvenDiv(u: number, p: number): number {
  const t = Math.trunc(u / p);
  const r = u - t * p;
  const a2 = Math.abs(r) * 2;
  if (a2 > p || (a2 === p && (t % 2 !== 0))) return r >= 0 ? t + 1 : t - 1;
  return t;
}

function decodeDecimal(d: D, n: CNode, b: number): WireValue {
  if (b === 0x22) {
    const s = scanString(d);
    if (s < 0) return null;
    if (strHadEscapeOrHigh) { diag(d, 'decimal string-wrappé malformé'); return null; }
    const save = { pos: d.pos, err: d.err };
    d.pos = s;
    const savedEnd = d.end;
    d.end = strEndAbs;
    const okTok = s < strEndAbs && numScan(d) && d.pos === strEndAbs;
    const wasErr = d.err;
    d.end = savedEnd;
    d.pos = save.pos;
    if (!okTok) { d.err = save.err; diag(d, 'decimal string-wrappé malformé'); return null; }
    d.err = wasErr;
  } else {
    if (b !== 0x2d && !isDigit(b)) { diag(d, 'decimal attendu'); skipValue(d); return null; }
    if (!numScan(d)) return null;
  }
  // fast path exact (≤ 15 chiffres, pas d'exposant) — conformation half-even au scale déclaré
  if (!numHasExp && numDigits <= 15) {
    const iv = numIntExact(d); // valeur entière du token, scale = numFracLen
    const ds = n.decScale;
    if (numFracLen === ds) return mkDecChecked(d, iv, ds, n);
    if (numFracLen < ds) {
      const up = iv * POW10[ds - numFracLen];
      if (Number.isSafeInteger(up)) return mkDecChecked(d, up, ds, n);
    } else if (numFracLen - ds < POW10.length) {
      return mkDecChecked(d, halfEvenDiv(iv, POW10[numFracLen - ds]), ds, n);
    }
  }
  // repli : LA routine épinglée A11, verbatim (suffixe d du littéral) — jamais via f64
  const dec = parseDec(tokenString(d) + 'd');
  if (dec === null) { diag(d, 'decimal hors domaine A11'); return null; }
  const scaled = rescale(dec, n.decScale, n.decPrecision);
  if (scaled === null) { diag(d, 'decimal-overflow (precision A11)'); return null; }
  return scaled;
}

/** Construit le Dec conformé + garde de precision — MIROIR EXACT de guard (decimal.ts) :
 * |unscaled| ≤ 10^p − 1 (r1-F5 : compter des « chiffres » divergeait à p=0, où seul 0
 * passe — 0 a zéro chiffre significatif au sens de la borne, pas un). p ≥ 16 : tout
 * |u| ≤ MAX_SAFE < 10^16 passe (la table POW10 s'arrête à 15, la borne est au-delà). */
function mkDecChecked(d: D, unscaledNum: number, scale: number, n: CNode): WireValue {
  const p = n.decPrecision;
  if (p !== null && p < POW10.length && Math.abs(unscaledNum) > POW10[p] - 1) {
    diag(d, 'decimal-overflow (precision A11)');
    return null;
  }
  return { unscaled: BigInt(unscaledNum), scale, precision: n.decPrecision } as Dec;
}

// ── strings : scan structurel + build ───────────────────────────────────────────────────
//
// scanString : consomme le token COMPLET (quotes comprises) — rend l'offset ABSOLU du
// contenu (ou -1 structurel, fail posé) ; pose strEndAbs (fin de contenu, absolue) et
// strHadEscapeOrHigh (backslash / ≥0x80 / contrôle nu vus) — le chemin heureux (ASCII
// imprimable pur) ne fait AUCUNE alloc et une seule passe.

let strEndAbs = 0;
let strHadEscapeOrHigh = false;

function scanString(d: D): number {
  const { buf, end } = d;
  let p = d.pos;
  if (p >= end || buf[p] !== 0x22) { fail(d, 'string attendue'); return -1; }
  p++;
  const start = p;
  let dirty = false;
  for (;;) {
    if (p >= end) { d.pos = p; fail(d, 'string non terminée'); return -1; }
    const b = buf[p];
    if (b === 0x22) { strEndAbs = p; d.pos = p + 1; strHadEscapeOrHigh = dirty; return start; }
    if (b === 0x5c) {
      dirty = true;
      p++;
      if (p >= end) { d.pos = p; fail(d, 'échappement non terminé'); return -1; }
      if (buf[p] === 0x75) {
        if (p + 4 >= end) { d.pos = end; fail(d, 'échappement \\u tronqué'); return -1; }
        p += 4;
      }
      p++;
      continue;
    }
    if (b >= 0x80 || b < 0x20) dirty = true; // contenu à juger au build (na possible), structure intacte
    p++;
  }
}

function decodeStringLeaf(d: D, n: CNode): WireValue {
  if (d.pos >= d.end || d.buf[d.pos] !== 0x22) { // r1-F1 : non-string DÉLIMITÉ = contenu → na+diag
    diag(d, 'string attendue');
    skipValue(d);
    return null;
  }
  const start = scanString(d);
  if (start < 0) return null;
  const cap = n.stringCap;
  if (!strHadEscapeOrHigh) {
    const len = strEndAbs - start;
    if (len <= cap) return len === 0 ? '' : leafView(d, start, strEndAbs); // vue zéro-copie
    diag(d, `string tronquée au cap (${cap})`);
    return leafView(d, start, start + cap); // ASCII : toute coupe est frontière de scalaire
  }
  return buildString(d, start, strEndAbs, cap);
}

/** Chemin lent : échappements + non-ASCII + contrôles — construit la string (la validation
 * impose le décodage, on GARDE le résultat). Contenu pourri → na + diag (JAMAIS fatal :
 * le token est délimité). Cap en octets UTF-8 de SORTIE, frontière de scalaire (A12). */
function buildString(d: D, from: number, to: number, cap: number): WireValue {
  const { buf } = d;
  let out = '';
  let outBytes = 0;
  let truncated = false;
  let i = from;
  while (i < to) {
    const b = buf[i];
    let cp: number;
    if (b === 0x5c) {
      const e = buf[i + 1];
      i += 2;
      switch (e) {
        case 0x22: cp = 0x22; break;
        case 0x5c: cp = 0x5c; break;
        case 0x2f: cp = 0x2f; break;
        case 0x62: cp = 0x08; break;
        case 0x66: cp = 0x0c; break;
        case 0x6e: cp = 0x0a; break;
        case 0x72: cp = 0x0d; break;
        case 0x74: cp = 0x09; break;
        case 0x75: {
          const h = hex4(buf, i, to);
          if (h < 0) { diag(d, 'échappement \\u invalide'); return null; }
          i += 4;
          if (h >= 0xd800 && h <= 0xdbff) {
            if (i + 5 < to && buf[i] === 0x5c && buf[i + 1] === 0x75) {
              const lo = hex4(buf, i + 2, to);
              if (lo >= 0xdc00 && lo <= 0xdfff) { i += 6; cp = 0x10000 + ((h - 0xd800) << 10) + (lo - 0xdc00); break; }
            }
            diag(d, 'surrogate haut orphelin (\\uD800-\\uDBFF sans bas)');
            return null;
          }
          if (h >= 0xdc00 && h <= 0xdfff) { diag(d, 'surrogate bas orphelin'); return null; }
          cp = h;
          break;
        }
        default: diag(d, 'échappement inconnu'); return null;
      }
    } else if (b < 0x20) {
      diag(d, 'octet de contrôle nu dans une string'); // RFC-invalide : contenu → na
      return null;
    } else if (b < 0x80) {
      cp = b;
      i++;
    } else {
      const sc = decodeUtf8Scalar(buf, i, to);
      if (sc < 0) { diag(d, 'octets UTF-8 invalides dans une string'); return null; }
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

function hex4(buf: Uint8Array, at: number, end: number): number {
  if (at + 4 > end) return -1;
  let n = 0;
  for (let i = 0; i < 4; i++) {
    const b = buf[at + i];
    const x = b >= 0x30 && b <= 0x39 ? b - 0x30 : b >= 0x61 && b <= 0x66 ? b - 0x57 : b >= 0x41 && b <= 0x46 ? b - 0x37 : -1;
    if (x < 0) return -1;
    n = (n << 4) | x;
  }
  return n;
}

/** Un scalaire UTF-8 strict (plages WHATWG) — rend (cp << 3) | nOctets, ou -1. */
function decodeUtf8Scalar(buf: Uint8Array, i: number, end: number): number {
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

/** Construit une string de CLÉ depuis le token scanné (chemin lent seulement). */
function buildKey(d: D, from: number, to: number): string | null {
  const s = buildString(d, from, to, DEFAULT_STRING_CAP);
  return typeof s === 'string' ? s : null;
}

// ── composites ──────────────────────────────────────────────────────────────────────────

/** Apparie la clé scannée [from,to) contre les keyBytes précompilées — byte-à-byte, AUCUNE
 * string fabriquée pour les clés propres (le cas dominant). -1 = aucune. */
function matchKeyBytes(d: D, n: CNode, from: number, to: number): number {
  const { buf } = d;
  const len = to - from;
  const fields = n.fields;
  outer: for (let f = 0; f < fields.length; f++) {
    const kb = fields[f].keyBytes;
    if (kb.length !== len) continue;
    for (let i = 0; i < len; i++) if (kb[i] !== buf[from + i]) continue outer;
    return f;
  }
  return -1;
}

function matchKeyString(n: CNode, key: string): number {
  for (let f = 0; f < n.fields.length; f++) {
    const kb = n.fields[f].keyBytes;
    if (kb.length !== key.length) continue; // clés ASCII : longueur octets = longueur UTF-16
    let eq = true;
    for (let i = 0; i < kb.length; i++) if (kb[i] !== key.charCodeAt(i)) { eq = false; break; }
    if (eq) return f;
  }
  return -1;
}

function decodeRecordObject(d: D, n: CNode): WireValue {
  if (d.buf[d.pos] !== 0x7b) { diag(d, 'objet attendu'); skipValue(d); return null; }
  d.pos++;
  let seenMask = 0;
  const big = n.bigSeen;
  if (big !== null) big.fill(0);
  const out: Record<string, WireValue> = {};
  skipWs(d);
  if (d.pos < d.end && d.buf[d.pos] === 0x7d) { d.pos++; }
  else {
    for (;;) {
      skipWs(d);
      const kFrom = scanString(d);
      if (kFrom < 0) return null;
      const kTo = strEndAbs;
      const kDirty = strHadEscapeOrHigh;
      skipWs(d);
      if (d.pos >= d.end || d.buf[d.pos] !== 0x3a) { fail(d, '“:” attendu'); return null; }
      d.pos++;
      let fi: number;
      if (!kDirty) fi = matchKeyBytes(d, n, kFrom, kTo);
      else {
        const key = buildKey(d, kFrom, kTo); // clé au contenu pourri → non appariée (skip)
        fi = key === null ? -1 : matchKeyString(n, key);
        if (d.err !== null) return null;
      }
      if (fi >= 0) {
        const f = n.fields[fi];
        d.path.push(f.seg);
        const v = decodeNode(d, f.node);
        if (d.err !== null) { d.path.pop(); return null; }
        if (v === null && f.node.required) { fail(d, 'required : champ na/incompatible'); d.path.pop(); return null; }
        d.path.pop();
        setField(out, f, v); // dernier-gagne (JSON.parse, déterministe)
        if (big !== null) big[fi] = 1;
        else seenMask |= 1 << fi;
      } else {
        skipValue(d); // projection §4.1 : champ non déclaré sauté sans alloc
        if (d.err !== null) return null;
      }
      skipWs(d);
      const c = d.pos < d.end ? d.buf[d.pos] : -1;
      if (c === 0x2c) { d.pos++; continue; }
      if (c === 0x7d) { d.pos++; break; }
      fail(d, '“,” ou “}” attendu');
      return null;
    }
  }
  for (let fi = 0; fi < n.fields.length; fi++) {
    const seen = big !== null ? big[fi] === 1 : (seenMask & (1 << fi)) !== 0;
    if (seen) continue;
    const f = n.fields[fi];
    if (f.node.required) { d.path.push(f.seg); fail(d, 'required : champ absent'); d.path.pop(); return null; }
    setField(out, f, null); // absent → na déterministe (§4.1)
  }
  return out;
}

function decodeRecordPositional(d: D, n: CNode): WireValue {
  if (d.buf[d.pos] !== 0x5b) { diag(d, 'array positionnel attendu'); skipValue(d); return null; }
  d.pos++;
  const out: Record<string, WireValue> = {};
  let i = 0;
  skipWs(d);
  if (d.pos < d.end && d.buf[d.pos] === 0x5d) { d.pos++; }
  else {
    for (;;) {
      if (i < n.fields.length) {
        const f = n.fields[i];
        d.path.push(i);
        const v = decodeNode(d, f.node);
        if (d.err !== null) { d.path.pop(); return null; }
        if (v === null && f.node.required) { fail(d, 'required : position na/incompatible'); d.path.pop(); return null; }
        d.path.pop();
        setField(out, f, v);
      } else {
        if (i === n.fields.length) diag(d, 'éléments positionnels surnuméraires (sautés)');
        skipValue(d);
        if (d.err !== null) return null;
      }
      i++;
      skipWs(d);
      const c = d.pos < d.end ? d.buf[d.pos] : -1;
      if (c === 0x2c) { d.pos++; skipWs(d); continue; }
      if (c === 0x5d) { d.pos++; break; }
      fail(d, '“,” ou “]” attendu');
      return null;
    }
  }
  for (; i < n.fields.length; i++) {
    const f = n.fields[i];
    if (f.node.required) { d.path.push(i); fail(d, 'required : position absente'); d.path.pop(); return null; }
    setField(out, f, null);
  }
  return out;
}

function decodeVec(d: D, n: CNode): WireValue {
  if (d.buf[d.pos] !== 0x5b) { diag(d, 'array attendu'); skipValue(d); return null; }
  d.pos++;
  const el = n.el as CNode;
  const out: WireValue[] = [];
  skipWs(d);
  if (d.pos < d.end && d.buf[d.pos] === 0x5d) { d.pos++; return out; }
  for (;;) {
    if (out.length >= n.n) {
      diag(d, `vec déborde le cardinal ${n.n} → na`); // JAMAIS de troncature silencieuse (§4.4)
      for (;;) { // resync : consomme le reste de l'array proprement
        skipValue(d);
        if (d.err !== null) return null;
        skipWs(d);
        const c = d.pos < d.end ? d.buf[d.pos] : -1;
        if (c === 0x2c) { d.pos++; skipWs(d); continue; }
        if (c === 0x5d) { d.pos++; return null; }
        fail(d, '“,” ou “]” attendu');
        return null;
      }
    }
    d.path.push(out.length);
    const v = decodeNode(d, el);
    d.path.pop();
    if (d.err !== null) return null;
    out.push(v);
    skipWs(d);
    const c = d.pos < d.end ? d.buf[d.pos] : -1;
    if (c === 0x2c) { d.pos++; skipWs(d); continue; }
    if (c === 0x5d) { d.pos++; break; }
    fail(d, '“,” ou “]” attendu');
    return null;
  }
  return out;
}

function matchCtor(d: D, n: CNode, from: number, to: number): CCtor | null {
  const { buf } = d;
  const len = to - from;
  outer: for (const c of n.ctors) {
    if (c.tagBytes.length !== len) continue;
    for (let i = 0; i < len; i++) if (c.tagBytes[i] !== buf[from + i]) continue outer;
    return c;
  }
  return null;
}

function matchCtorString(n: CNode, tag: string): CCtor | null {
  for (const c of n.ctors) {
    if (c.tagBytes.length !== tag.length) continue; // tags ASCII (validés au hash, r1-F4)
    let eq = true;
    for (let i = 0; i < c.tagBytes.length; i++) if (c.tagBytes[i] !== tag.charCodeAt(i)) { eq = false; break; }
    if (eq) return c;
  }
  return null;
}

function decodeVariant(d: D, n: CNode): WireValue {
  const b = d.buf[d.pos];
  if (b === 0x22) { // "Ctor" — payload 0
    const from = scanString(d);
    if (from < 0) return null;
    // r1-F7 : un tag ÉCHAPPÉ RFC-valide ("M\u006fre") s'apparie comme une clé de record
    const ctor = strHadEscapeOrHigh
      ? (() => { const t = buildKey(d, from, strEndAbs); return t === null ? null : matchCtorString(n, t); })()
      : matchCtor(d, n, from, strEndAbs);
    if (d.err !== null) return null;
    if (ctor === null) { diag(d, 'ctor inconnu'); return null; }
    if (ctor.payloads.length !== 0) { diag(d, `ctor « ${ctor.name} » attend ${ctor.payloads.length} charge(s)`); return null; }
    return { tag: ctor.name, payload: [] };
  }
  if (b !== 0x7b) { diag(d, 'variant attendu ("Ctor" ou {"Ctor": …})'); skipValue(d); return null; }
  d.pos++;
  skipWs(d);
  if (d.pos < d.end && d.buf[d.pos] === 0x7d) { // r8-F2 : {} = contenu DÉLIMITÉ (l'idiome
    d.pos++; // « rien ») — na+diag, jamais un fail qui tue les champs frères (§4.1)
    diag(d, 'variant vide ({})');
    return null;
  }
  const from = scanString(d);
  if (from < 0) return null;
  const to = strEndAbs;
  const dirty = strHadEscapeOrHigh;
  skipWs(d);
  if (d.pos >= d.end || d.buf[d.pos] !== 0x3a) { fail(d, '“:” attendu'); return null; }
  d.pos++;
  let ctor: CCtor | null;
  if (!dirty) ctor = matchCtor(d, n, from, to);
  else { // r1-F7 : clé de tag échappée — construite puis appariée (comme les clés de record)
    const t = buildKey(d, from, to);
    if (d.err !== null) return null;
    ctor = t === null ? null : matchCtorString(n, t);
  }
  if (ctor === null || ctor.payloads.length === 0) {
    // inconnu / illisible / arité incompatible avec la forme objet : charge sautée,
    // objet REFERMÉ (paires additives drainées — le curseur ressort proprement), na + diag
    skipValue(d);
    if (d.err !== null) return null;
    if (!drainObjectPairs(d)) return null;
    diag(d, ctor === null ? 'ctor inconnu ou tag illisible' : `ctor « ${ctor.name} » : payload 0 s'écrit "Ctor" nu`);
    return null;
  }
  let payload: WireValue[];
  d.path.push(ctor.seg);
  if (ctor.payloads.length === 1) {
    payload = [decodeNode(d, ctor.payloads[0])];
    if (d.err !== null) { d.path.pop(); return null; }
  } else {
    skipWs(d);
    if (d.pos >= d.end || d.buf[d.pos] !== 0x5b) {
      d.path.pop();
      skipValue(d); // arité k : array attendu — contenu autre : sauté, PAIRES ADDITIVES
      if (d.err !== null) return null; // drainées (r2-F-2 : miroir des 3 autres sorties), na
      if (!drainObjectPairs(d)) return null;
      diag(d, `charge de « ${ctor.name} » : array de ${ctor.payloads.length} attendu`);
      return null;
    }
    d.pos++;
    payload = [];
    let arity = false; // arité du fil ≠ arité du ctor — CONTENU (l'array est délimité) → na
    for (let i = 0; i < ctor.payloads.length; i++) {
      skipWs(d);
      if (d.pos < d.end && d.buf[d.pos] === 0x5d && i < ctor.payloads.length) { arity = true; break; } // trop COURT
      d.path.push(i);
      payload.push(decodeNode(d, ctor.payloads[i]));
      d.path.pop();
      if (d.err !== null) { d.path.pop(); return null; } // structurel DANS une charge : fatal
      skipWs(d);
      if (i < ctor.payloads.length - 1) {
        if (d.pos < d.end && d.buf[d.pos] === 0x2c) {
          d.pos++;
          skipWs(d);
          // r2-F-4 : ',]' est STRUCTUREL ici aussi — sinon le verdict de la virgule
          // terminale dépendait de l'arité (avalée comme séparateur d'un élément court)
          if (d.pos < d.end && d.buf[d.pos] === 0x5d) { fail(d, 'virgule terminale'); d.path.pop(); return null; }
        } else { arity = true; break; }
      }
    }
    if (!arity) {
      skipWs(d);
      if (d.pos < d.end && d.buf[d.pos] === 0x5d) d.pos++;
      else arity = true; // trop LONG
    }
    if (arity) {
      if (!drainArrayTail(d)) { d.path.pop(); return null; }
      d.path.pop();
      if (!drainObjectPairs(d)) return null;
      diag(d, `arité de charge de « ${ctor.name} » (${ctor.payloads.length} attendue)`);
      return null;
    }
  }
  d.path.pop();
  // r1-F3 : des clés ADDITIVES à côté du tag sont du §189 (« les changements additifs
  // passent en silence ») — la PREMIÈRE clé est le tag, les suivantes sont drainées, la
  // valeur est GARDÉE (une seule diag d'observabilité) — jamais une DecodeError.
  skipWs(d);
  if (d.pos < d.end && d.buf[d.pos] === 0x2c) {
    if (!drainObjectPairs(d)) return null;
    diag(d, `variant « ${ctor.name} » : clés additives à côté du tag (ignorées)`);
    return { tag: ctor.name, payload };
  }
  if (d.pos >= d.end || d.buf[d.pos] !== 0x7d) { fail(d, '“}” attendu (variant)'); return null; }
  d.pos++;
  return { tag: ctor.name, payload };
}

/** Draine la FIN d'un array dont on est à l'intérieur (positionné sur ']' , ',' ou un
 * début d'élément) — jusqu'au ']' consommé. false = structurel (fail posé).
 * r1-F6 : la virgule TERMINALE (',]') est STRUCTURELLE partout (RFC 8259, comme vec). */
function drainArrayTail(d: D): boolean {
  for (;;) {
    skipWs(d);
    const c = d.pos < d.end ? d.buf[d.pos] : -1;
    if (c === 0x5d) { d.pos++; return true; }
    if (c === 0x2c) {
      d.pos++;
      skipWs(d);
      if (d.pos < d.end && d.buf[d.pos] === 0x5d) { fail(d, 'virgule terminale'); return false; }
      continue;
    }
    if (c === -1) { fail(d, '“]” attendu (charge de variant)'); return false; }
    skipValue(d);
    if (d.err !== null) return false;
  }
}

/** Draine les PAIRES restantes d'un objet dont on est à l'intérieur (positionné sur ','
 * ou '}') — clés additives sautées structurellement, '}' consommé. false = structurel. */
function drainObjectPairs(d: D): boolean {
  for (;;) {
    skipWs(d);
    const c = d.pos < d.end ? d.buf[d.pos] : -1;
    if (c === 0x7d) { d.pos++; return true; }
    if (c !== 0x2c) { fail(d, '“,” ou “}” attendu (variant)'); return false; }
    d.pos++;
    skipWs(d);
    if (scanString(d) < 0) return false;
    skipWs(d);
    if (d.pos >= d.end || d.buf[d.pos] !== 0x3a) { fail(d, '“:” attendu'); return false; }
    d.pos++;
    skipValue(d);
    if (d.err !== null) return false;
  }
}

// ── skip itératif borné (projection §4.1) ───────────────────────────────────────────────

function skipValue(d: D): void {
  if (d.err !== null) return;
  skipWs(d);
  let depth = 0;
  do {
    const b = d.pos < d.end ? d.buf[d.pos] : -1;
    if (b === -1) { fail(d, 'fin de trame en plein skip'); return; }
    if (b === 0x7b || b === 0x5b) {
      if (++depth > SKIP_DEPTH_CAP) { fail(d, `imbrication > ${SKIP_DEPTH_CAP} dans du contenu sauté`); return; }
      d.pos++;
    } else if (b === 0x7d || b === 0x5d) {
      if (depth === 0) { fail(d, 'fermeture inattendue'); return; }
      depth--;
      d.pos++;
    } else if (b === 0x22) {
      if (scanString(d) < 0) return;
    } else if (b === 0x2c || b === 0x3a) {
      if (depth === 0) { fail(d, 'séparateur inattendu'); return; }
      d.pos++;
    } else if (isWs(b)) {
      d.pos++;
    } else if (b === 0x74) { if (!eatLiteral(d, 'true')) return; }
    else if (b === 0x66) { if (!eatLiteral(d, 'false')) return; }
    else if (b === 0x6e) { if (!eatLiteral(d, 'null')) return; }
    else if (b === 0x2d || isDigit(b)) { if (!numScan(d)) return; }
    else { fail(d, 'octet inattendu dans du contenu sauté'); return; }
  } while (depth > 0);
}

// ── ENCODE (§4.3 — symétrique, octets déterministes, ByteSink réutilisé) ────────────────

export type EncodeResult = { readonly bytes: Uint8Array } | { readonly encErr: string };

let sink = new Uint8Array(4096);
let sinkLen = 0;
function sinkEnsure(n: number): void {
  if (sinkLen + n <= sink.length) return;
  const next = new Uint8Array(Math.max(sink.length * 2, sinkLen + n));
  next.set(sink.subarray(0, sinkLen));
  sink = next;
}
function put(b: number): void { sinkEnsure(1); sink[sinkLen++] = b; }
function putAscii(s: string): void {
  sinkEnsure(s.length);
  for (let i = 0; i < s.length; i++) sink[sinkLen++] = s.charCodeAt(i);
}

export function encodeJson(schema: WireSchema, value: WireValue): EncodeResult {
  const root = compile(schema);
  sinkLen = 0;
  const err = enc(root, value, '$');
  if (err !== null) return { encErr: err };
  return { bytes: sink.slice(0, sinkLen) }; // copie finale possédée — la seule
}

function enc(n: CNode, v: WireValue, path: string): string | null {
  if (v === null) { putAscii('null'); return null; }
  switch (n.tag) {
    case Tag.Record: {
      const rec = typeof v === 'object' && !Array.isArray(v) && !isDec(v) && !isView(v) && !(v instanceof Uint8Array) ? v as Record<string, WireValue> : null;
      if (rec === null) return `${path} : record attendu à l'encodage`;
      if (n.positional) {
        put(0x5b);
        for (let i = 0; i < n.fields.length; i++) {
          if (i > 0) put(0x2c);
          const fv = Object.hasOwn(rec, n.fields[i].name) ? rec[n.fields[i].name] : null; // r6-F-A
          const e = enc(n.fields[i].node, fv ?? null, path + '[' + i + ']');
          if (e !== null) return e;
        }
        put(0x5d);
        return null;
      }
      put(0x7b);
      for (let i = 0; i < n.fields.length; i++) {
        const f = n.fields[i];
        if (i > 0) put(0x2c);
        put(0x22);
        sinkEnsure(f.keyBytes.length);
        sink.set(f.keyBytes, sinkLen);
        sinkLen += f.keyBytes.length;
        put(0x22);
        put(0x3a);
        const fv = Object.hasOwn(rec, f.name) ? rec[f.name] : null; // r6-F-A : jamais une lecture à travers le prototype
        const e = enc(f.node, fv ?? null, path + f.seg);
        if (e !== null) return e;
      }
      put(0x7d);
      return null;
    }
    case Tag.Vec: {
      if (!Array.isArray(v)) return `${path} : vec attendu à l'encodage`;
      if (v.length > n.n) return `${path} : vec de ${v.length} > cardinal ${n.n}`;
      put(0x5b);
      for (let i = 0; i < v.length; i++) {
        if (i > 0) put(0x2c);
        const e = enc(n.el as CNode, v[i], path + '[' + i + ']');
        if (e !== null) return e;
      }
      put(0x5d);
      return null;
    }
    case Tag.Variant: {
      const tv = typeof v === 'object' && !Array.isArray(v) && 'tag' in (v as object) ? v as { tag: string; payload: WireValue[] } : null;
      if (tv === null) return `${path} : variant attendu à l'encodage`;
      const ctor = n.ctors.find((c) => c.name === tv.tag);
      if (ctor === undefined) return `${path} : ctor inconnu « ${tv.tag} »`;
      if ((tv.payload?.length ?? 0) !== ctor.payloads.length) return `${path} : arité de charge de « ${tv.tag} »`;
      if (ctor.payloads.length === 0) { encString(tv.tag); return null; }
      put(0x7b);
      encString(tv.tag);
      put(0x3a);
      if (ctor.payloads.length === 1) {
        const e = enc(ctor.payloads[0], tv.payload[0], path + ctor.seg);
        if (e !== null) return e;
      } else {
        put(0x5b);
        for (let i = 0; i < ctor.payloads.length; i++) {
          if (i > 0) put(0x2c);
          const e = enc(ctor.payloads[i], tv.payload[i], path + ctor.seg + '[' + i + ']');
          if (e !== null) return e;
        }
        put(0x5d);
      }
      put(0x7d);
      return null;
    }
    case Tag.Signal:
      if (typeof v !== 'boolean') return `${path} : signal attendu`;
      putAscii(v ? 'true' : 'false');
      return null;
    case Tag.String: {
      if (typeof v === 'string') { encString(v); return null; }
      if (isView(v)) {
        if (!isFresh(v)) return `${path} : vue périmée à l'encodage`;
        const s = viewUtf8(v);
        if (s === null) return `${path} : vue non-UTF-8 à l'encodage`;
        encString(s);
        return null;
      }
      if (v instanceof Uint8Array) {
        try { encString(new TextDecoder('utf-8', { fatal: true }).decode(v)); return null; }
        catch { return `${path} : octets non-UTF-8 à l'encodage`; }
      }
      return `${path} : string attendue`;
    }
    case Tag.Dec:
      if (!isDec(v)) return `${path} : Dec attendu (decimal A11 — jamais un f64)`;
      putAscii(toStringDec(v as Dec)); // canonique épinglé
      return null;
    case Tag.Dir:
      if (typeof v !== 'number' || (v !== -1 && v !== 0 && v !== 1)) return `${path} : dir hors domaine`;
      putAscii(String(v));
      return null;
    case Tag.Osc:
      if (typeof v !== 'number') return `${path} : nombre attendu`;
      if (!Number.isFinite(v)) return `${path} : NaN/±Inf inexprimable en JSON`;
      if (v < n.oscLo || v > n.oscHi) return `${path} : osc hors domaine [${n.oscLo},${n.oscHi}]`;
      putAscii(String(v));
      return null;
    case Tag.Time:
    case Tag.F64:
      if (typeof v !== 'number') return `${path} : nombre attendu`;
      if (!Number.isFinite(v)) return `${path} : NaN/±Inf inexprimable en JSON`;
      putAscii(String(v)); // ECMA shortest round-trip — déterministe
      return null;
    case Tag.HorsFil:
      return `${path} : kind hors-fil à l'encodage`;
  }
}

function encString(s: string): void {
  put(0x22);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x22) { put(0x5c); put(0x22); continue; }
    if (c === 0x5c) { put(0x5c); put(0x5c); continue; }
    if (c < 0x20) {
      switch (c) {
        case 0x08: put(0x5c); put(0x62); continue;
        case 0x09: put(0x5c); put(0x74); continue;
        case 0x0a: put(0x5c); put(0x6e); continue;
        case 0x0c: put(0x5c); put(0x66); continue;
        case 0x0d: put(0x5c); put(0x72); continue;
        default: putAscii('\\u' + c.toString(16).padStart(4, '0')); continue;
      }
    }
    if (c < 0x80) { put(c); continue; }
    const cp = s.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    if (cp >= 0xd800 && cp <= 0xdfff) { putAscii('\\ufffd'); continue; } // orphelin : jamais d'UTF-8 invalide émis
    if (cp < 0x800) { put(0xc0 | (cp >> 6)); put(0x80 | (cp & 0x3f)); continue; }
    if (cp < 0x10000) { put(0xe0 | (cp >> 12)); put(0x80 | ((cp >> 6) & 0x3f)); put(0x80 | (cp & 0x3f)); continue; }
    put(0xf0 | (cp >> 18)); put(0x80 | ((cp >> 12) & 0x3f)); put(0x80 | ((cp >> 6) & 0x3f)); put(0x80 | (cp & 0x3f));
  }
  put(0x22);
}
