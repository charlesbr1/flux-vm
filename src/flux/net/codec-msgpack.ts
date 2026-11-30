// src/flux/net/codec-msgpack.ts — N5 flux-net : le value-codec `MsgPack` (spec msgpack, §4.4).
//
// Le JUMEAU MsgPack de codec-cbor : MÊME sémantique de kind (le foyer wire-tree — arbre
// compilé, entonnoirs de feuille, doctrine décimale A11, required §189, tolerant-reader),
// seule la GRAMMAIRE d'octets diffère. map→record (clés str appariées byte-à-byte, clés
// non-str sautées en silence §4.1, dernier-gagne), array→vec[n] (débord→na + drain) et
// mode TUPLE positionnel, variant aux MÊMES formes de fil (str "Ctor" ; map {"Ctor": v} ;
// map {"Ctor": [..]} ; {} → na r8-F2 ; clés additives drainées valeur GARDÉE r1-F3).
//
// LE SUBSET (déviations STRICTES documentées) : ext/fixext (d4-d8, c7-c9) → na + diag
// (hors subset v1 — timestamps ext -1 = candidat N6 time) mais SAUT structurel garanti ;
// 0xc1 (never-used) → STRUCTUREL (en-tête malformé) ; nil → na SILENCIEUX ; bin → cible
// vec(num,N) en VUE zéro-copie bornée (miroir Raw) ; str = UTF-8 STRICT (fatal — la spec
// msgpack laisse le soin au décodeur : ici jamais U+FFFD muet) ; float32/64 acceptés,
// NaN/±Inf → na + diag ; u64/i64 : bigint EXACT vers les cibles decimal, arrondi IEEE
// déterministe (readU64be/readI64be, cursor) vers les cibles f64 — jamais un float vers
// decimal (A11).
//
// SAUT ITÉRATIF : pile de COMPTES pure (pas d'indéfini en msgpack — plus simple que CBOR),
// O(len) strict (chaque tour consomme ≥ 1 octet ; un compte menteur meurt sur fin de
// trame) ; profondeur ≤ 512 (miroir SKIP_DEPTH_CAP).
//
// ENCODE canonique (§4.3, I7) : formes LES PLUS COURTES de la spec (fixint/uint8-64 pour
// ≥ 0, negfixint/int8-64 pour < 0 ; fixstr/str8-16-32 ; fixarray/16/32 ; fixmap/16/32 ;
// bin8/16/32) ; nombre à valeur entière SÛRE → forme INT (⇒ -0 → int 0, cohérence
// inter-codecs) sinon float64 (0xcb) TOUJOURS ; maps en ordre du SCHÉMA ; na → nil (0xc0,
// aller-retour exact) ; Dec → str du littéral toStringDec (la route TEXTE) ; vec(num,N)
// ← vue/u8 → bin item borné min(n, rawCap) (mêmes portes que le décode, r5-F2).
//
// PAS de tolérance BOM (binaire) ; fraîcheur = openCursor (cursor.ts, le foyer N5).

import {
  type Cursor, openCursor, take, readU16be, readU32be, readU64be, readI64be, readF32be, readF64be, remaining,
} from './cursor.ts';
import { type ByteView, isFresh } from './bytes.ts';
import { type WireSchema, type WireValue, type DecodeResult, isDec, isView } from './schema.ts';
import type { EncodeResult } from './codec-json.ts';
import {
  type WD, type WNode, type WCtor, WTag, compileTree, mkWD,
  wdDiag, wdFail, wdFinish, wSetField,
  leafFromBool, leafFromInt, leafFromBigInt, leafFromFloat, leafFromTextSpan, bytesIntoNode,
  classifyEncLeaf, encK, encB, encN, encT, encErr, EncK,
} from './wire-tree.ts';
import { sinkReset, sinkTake, put, putBytes, putCp } from './sink.ts';

// ── tête d'item (module-locales — zéro alloc) ───────────────────────────────────────────
// Classes : la grammaire msgpack aplatie. Pour Int64/UInt64 la tête NE consomme PAS les
// octets : le point d'usage choisit la route (bigint exact via les moitiés u32 pour une
// cible decimal, readU64be/readI64be pour le reste) — le kind est connu AVANT la valeur.

const MK = {
  Nil: 0, Bool: 1, Int: 2, U64: 3, I64: 4, F32: 5, F64: 6,
  Str: 7, Bin: 8, Arr: 9, Map: 10, Ext: 11,
} as const;
type MK = (typeof MK)[keyof typeof MK];

let mk: MK = MK.Nil;
let mNum = 0; // Int : la valeur exacte ; Str/Bin/Arr/Map : longueur/compte ; Ext : longueur du payload
let mBool = false;

function readHead(d: WD, c: Cursor): boolean {
  const b = take(c);
  if (b < 0) { wdFail(d, 'fin de trame inattendue'); return false; }
  if (b <= 0x7f) { mk = MK.Int; mNum = b; return true; } // positive fixint
  if (b >= 0xe0) { mk = MK.Int; mNum = b - 0x100; return true; } // negative fixint
  if (b >= 0x80 && b <= 0x8f) { mk = MK.Map; mNum = b & 0x0f; return true; }
  if (b >= 0x90 && b <= 0x9f) { mk = MK.Arr; mNum = b & 0x0f; return true; }
  if (b >= 0xa0 && b <= 0xbf) { mk = MK.Str; mNum = b & 0x1f; return true; }
  switch (b) {
    case 0xc0: mk = MK.Nil; return true;
    case 0xc1: wdFail(d, 'en-tête MsgPack malformé (0xc1 jamais utilisé)'); return false;
    case 0xc2: mk = MK.Bool; mBool = false; return true;
    case 0xc3: mk = MK.Bool; mBool = true; return true;
    case 0xc4: case 0xc5: case 0xc6: { // bin8/16/32
      const w = b === 0xc4 ? take(c) : b === 0xc5 ? readU16be(c) : readU32be(c);
      if (w === null || w < 0) { wdFail(d, 'fin de trame inattendue (longueur bin)'); return false; }
      mk = MK.Bin; mNum = w;
      return true;
    }
    case 0xc7: case 0xc8: case 0xc9: { // ext8/16/32 : longueur puis type s8 puis payload
      const w = b === 0xc7 ? take(c) : b === 0xc8 ? readU16be(c) : readU32be(c);
      if (w === null || w < 0) { wdFail(d, 'fin de trame inattendue (longueur ext)'); return false; }
      if (take(c) < 0) { wdFail(d, 'fin de trame inattendue (type ext)'); return false; }
      mk = MK.Ext; mNum = w;
      return true;
    }
    case 0xca: mk = MK.F32; return true; // octets lus par readF32be au point d'usage
    case 0xcb: mk = MK.F64; return true;
    case 0xcc: { const v = take(c); if (v < 0) { wdFail(d, 'fin de trame inattendue (u8)'); return false; } mk = MK.Int; mNum = v; return true; }
    case 0xcd: { const v = readU16be(c); if (v === null) { wdFail(d, 'fin de trame inattendue (u16)'); return false; } mk = MK.Int; mNum = v; return true; }
    case 0xce: { const v = readU32be(c); if (v === null) { wdFail(d, 'fin de trame inattendue (u32)'); return false; } mk = MK.Int; mNum = v; return true; }
    case 0xcf: mk = MK.U64; return true; // point d'usage : bigint exact ou readU64be
    case 0xd0: { const v = take(c); if (v < 0) { wdFail(d, 'fin de trame inattendue (i8)'); return false; } mk = MK.Int; mNum = v >= 0x80 ? v - 0x100 : v; return true; }
    case 0xd1: { const v = readU16be(c); if (v === null) { wdFail(d, 'fin de trame inattendue (i16)'); return false; } mk = MK.Int; mNum = v >= 0x8000 ? v - 0x10000 : v; return true; }
    case 0xd2: { const v = readU32be(c); if (v === null) { wdFail(d, 'fin de trame inattendue (i32)'); return false; } mk = MK.Int; mNum = v >= 0x80000000 ? v - 0x100000000 : v; return true; }
    case 0xd3: mk = MK.I64; return true;
    case 0xd4: case 0xd5: case 0xd6: case 0xd7: case 0xd8: { // fixext 1/2/4/8/16 : type s8 puis payload
      if (take(c) < 0) { wdFail(d, 'fin de trame inattendue (type fixext)'); return false; }
      mk = MK.Ext; mNum = 1 << (b - 0xd4);
      return true;
    }
    case 0xd9: case 0xda: case 0xdb: { // str8/16/32
      const w = b === 0xd9 ? take(c) : b === 0xda ? readU16be(c) : readU32be(c);
      if (w === null || w < 0) { wdFail(d, 'fin de trame inattendue (longueur str)'); return false; }
      mk = MK.Str; mNum = w;
      return true;
    }
    case 0xdc: case 0xdd: { // array16/32
      const w = b === 0xdc ? readU16be(c) : readU32be(c);
      if (w === null) { wdFail(d, 'fin de trame inattendue (compte array)'); return false; }
      mk = MK.Arr; mNum = w;
      return true;
    }
    default: { // 0xde/0xdf : map16/32
      const w = b === 0xde ? readU16be(c) : readU32be(c);
      if (w === null) { wdFail(d, 'fin de trame inattendue (compte map)'); return false; }
      mk = MK.Map; mNum = w;
      return true;
    }
  }
}

/** Les moitiés u32 d'un 64-bit dont la TÊTE est posée (mk U64/I64) — la route bigint
 * EXACTE des cibles decimal. null = fin de trame (fail posé). */
function take64(d: WD, c: Cursor): bigint | null {
  const hi = readU32be(c);
  const lo = readU32be(c);
  if (hi === null || lo === null) { wdFail(d, 'fin de trame inattendue (64-bit)'); return null; }
  return (BigInt(hi) << 32n) | BigInt(lo);
}

// ── saut itératif borné (pile de comptes pure — pas d'indéfini en msgpack) ──────────────

const skipStack: number[] = [];

function skipItem(d: WD, c: Cursor): boolean {
  skipStack.length = 0;
  skipStack.push(1);
  while (skipStack.length > 0) {
    const top = skipStack[skipStack.length - 1];
    if (top === 0) { skipStack.pop(); continue; }
    if (!readHead(d, c)) return false;
    skipStack[skipStack.length - 1] = top - 1;
    switch (mk) {
      case MK.Str: case MK.Bin: case MK.Ext:
        if (mNum > remaining(c)) { wdFail(d, 'fin de trame inattendue (longueur préfixée)'); return false; }
        c.pos += mNum;
        break;
      case MK.Arr:
        if (mNum > 0) skipStack.push(mNum);
        break;
      case MK.Map:
        if (mNum > 0) skipStack.push(mNum * 2);
        break;
      case MK.U64: case MK.I64:
        if (take64(d, c) === null) return false;
        break;
      case MK.F32:
        if (readF32be(c) === null) { wdFail(d, 'fin de trame inattendue (f32)'); return false; }
        break;
      case MK.F64:
        if (readF64be(c) === null) { wdFail(d, 'fin de trame inattendue (f64)'); return false; }
        break;
      default: break; // Nil/Bool/Int : déjà consommés
    }
    if (skipStack.length > 512) { wdFail(d, 'imbrication > 512 dans du contenu sauté'); return false; }
  }
  return true;
}

function drainItems(d: WD, c: Cursor, count: number): boolean {
  for (let i = 0; i < count; i++) {
    if (!skipItem(d, c)) return false;
  }
  return true;
}

function drainPairs(d: WD, c: Cursor, count: number): boolean {
  for (let i = 0; i < count; i++) {
    if (!skipItem(d, c) || !skipItem(d, c)) return false;
  }
  return true;
}

// ── appariements byte-à-byte ────────────────────────────────────────────────────────────

function matchField(d: WD, n: WNode, from: number, to: number): number {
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

function matchCtor(d: WD, n: WNode, from: number, to: number): WCtor | null {
  const { buf } = d;
  const len = to - from;
  outer: for (const ct of n.ctors) {
    if (ct.tagBytes.length !== len) continue;
    for (let i = 0; i < len; i++) if (ct.tagBytes[i] !== buf[from + i]) continue outer;
    return ct;
  }
  return null;
}

// ── décodage dirigé par le kind ─────────────────────────────────────────────────────────

function takeSpan(d: WD, c: Cursor): number {
  if (mNum > remaining(c)) { wdFail(d, 'fin de trame inattendue (longueur préfixée)'); return -1; }
  const from = c.view.off + c.pos;
  c.pos += mNum;
  return from;
}

function decodeItem(d: WD, c: Cursor, n: WNode): WireValue {
  if (d.err !== null) return null;
  if (!readHead(d, c)) return null;
  return decodeBody(d, c, n);
}

function decodeBody(d: WD, c: Cursor, n: WNode): WireValue {
  switch (mk) {
    case MK.Nil: return null; // nil → na silencieux (classe absence §4.1)
    case MK.Bool: return leafFromBool(d, n, mBool);
    case MK.Int: return leafFromInt(d, n, mNum);
    case MK.U64: {
      if (n.tag === WTag.Dec) { // route bigint EXACTE (A11)
        const big = take64(d, c);
        return big === null ? null : leafFromBigInt(d, n, big);
      }
      const v = readU64be(c); // arrondi IEEE déterministe (cursor)
      if (v === null) { wdFail(d, 'fin de trame inattendue (u64)'); return null; }
      return leafU64(d, n, v);
    }
    case MK.I64: {
      if (n.tag === WTag.Dec) {
        const big = take64(d, c);
        return big === null ? null : leafFromBigInt(d, n, BigInt.asIntN(64, big));
      }
      const v = readI64be(c);
      if (v === null) { wdFail(d, 'fin de trame inattendue (i64)'); return null; }
      return leafU64(d, n, v);
    }
    case MK.F32: {
      const f = readF32be(c);
      if (f === null) { wdFail(d, 'fin de trame inattendue (f32)'); return null; }
      return leafFromFloat(d, n, f);
    }
    case MK.F64: {
      const f = readF64be(c);
      if (f === null) { wdFail(d, 'fin de trame inattendue (f64)'); return null; }
      return leafFromFloat(d, n, f);
    }
    case MK.Str: {
      const from = takeSpan(d, c);
      if (from < 0) return null;
      if (n.tag === WTag.Variant) return variantFromTag(d, n, from, from + mNum);
      if (n.tag === WTag.Record) { wdDiag(d, n.positional ? 'array positionnel attendu' : 'objet attendu'); return null; }
      if (n.tag === WTag.Vec) { wdDiag(d, 'array attendu'); return null; }
      return leafFromTextSpan(d, n, from, from + mNum);
    }
    case MK.Bin: {
      const from = takeSpan(d, c);
      if (from < 0) return null;
      return bytesIntoNode(d, n, from, from + mNum);
    }
    case MK.Arr: {
      if (n.tag === WTag.Vec) return decodeVec(d, c, n);
      if (n.tag === WTag.Record && n.positional) return decodeTuple(d, c, n);
      wdDiag(d, n.tag === WTag.Record ? 'objet attendu' : n.tag === WTag.Variant ? 'variant attendu ("Ctor" ou {"Ctor": …})' : 'nombre attendu');
      return drainItems(d, c, mNum) ? null : null;
    }
    case MK.Map: {
      if (n.tag === WTag.Record && !n.positional) return decodeRecordMap(d, c, n);
      if (n.tag === WTag.Variant) return decodeVariantMap(d, c, n);
      wdDiag(d, n.tag === WTag.Record ? 'array positionnel attendu' : 'incompatible (map de fil)');
      return drainPairs(d, c, mNum) ? null : null;
    }
    default: { // Ext
      wdDiag(d, 'ext MsgPack (hors subset)');
      if (mNum > remaining(c)) { wdFail(d, 'fin de trame inattendue (longueur ext)'); return null; }
      c.pos += mNum;
      return null;
    }
  }
}

/** 64-bit arrondi (cibles non-Dec) — les mêmes portes de domaine que leafFromInt, mais un
 * arrondi > 2^53 peut sortir de l'intégrité : leafFromFloat porte les portes finies. */
function leafU64(d: WD, n: WNode, v: number): WireValue {
  if (Number.isSafeInteger(v)) return leafFromInt(d, n, v);
  return leafFromFloat(d, n, v); // hors-sûr : les portes float (finitude/domaines)
}

function decodeVec(d: WD, c: Cursor, n: WNode): WireValue {
  const el = n.el as WNode;
  const count = mNum;
  const out: WireValue[] = [];
  for (let i = 0; i < count; i++) {
    if (out.length >= n.n) {
      wdDiag(d, `vec déborde le cardinal ${n.n} → na`);
      return drainItems(d, c, count - i) ? null : null;
    }
    d.path.push(i);
    const v = decodeItem(d, c, el);
    d.path.pop();
    if (d.err !== null) return null;
    out.push(v);
  }
  return out;
}

function decodeTuple(d: WD, c: Cursor, n: WNode): WireValue {
  const count = mNum;
  const out: Record<string, WireValue> = {};
  let i = 0;
  for (; i < count; i++) {
    if (i < n.fields.length) {
      const f = n.fields[i];
      d.path.push(i);
      const v = decodeItem(d, c, f.node);
      if (d.err !== null) { d.path.pop(); return null; }
      if (v === null && f.node.required) { wdFail(d, 'required : position na/incompatible'); d.path.pop(); return null; }
      d.path.pop();
      wSetField(out, f, v);
    } else {
      if (i === n.fields.length) wdDiag(d, 'éléments positionnels surnuméraires (sautés)');
      if (!skipItem(d, c)) return null;
    }
  }
  for (; i < n.fields.length; i++) {
    const f = n.fields[i];
    if (f.node.required) { d.path.push(i); wdFail(d, 'required : position absente'); d.path.pop(); return null; }
    wSetField(out, f, null);
  }
  return out;
}

function decodeRecordMap(d: WD, c: Cursor, n: WNode): WireValue {
  const pairs = mNum;
  let seenMask = 0;
  const big = n.bigSeen;
  if (big !== null) big.fill(0);
  const out: Record<string, WireValue> = {};
  for (let i = 0; i < pairs; i++) {
    if (!readHead(d, c)) return null;
    let fi = -1;
    if (mk === MK.Str) {
      const from = takeSpan(d, c);
      if (from < 0) return null;
      fi = matchField(d, n, from, from + mNum);
    } else { // clé non-str : paire sautée en silence (classe champ-inconnu §4.1)
      if (!skipHeadedBody(d, c)) return null;
      if (!skipItem(d, c)) return null;
      continue;
    }
    if (fi >= 0) {
      const f = n.fields[fi];
      d.path.push(f.seg);
      const v = decodeItem(d, c, f.node);
      if (d.err !== null) { d.path.pop(); return null; }
      if (v === null && f.node.required) { wdFail(d, 'required : champ na/incompatible'); d.path.pop(); return null; }
      d.path.pop();
      wSetField(out, f, v);
      if (big !== null) big[fi] = 1;
      else seenMask |= 1 << fi;
    } else {
      if (!skipItem(d, c)) return null;
    }
  }
  for (let fi = 0; fi < n.fields.length; fi++) {
    const seen = big !== null ? big[fi] === 1 : (seenMask & (1 << fi)) !== 0;
    if (seen) continue;
    const f = n.fields[fi];
    if (f.node.required) { d.path.push(f.seg); wdFail(d, 'required : champ absent'); d.path.pop(); return null; }
    wSetField(out, f, null);
  }
  return out;
}

/** Saute le CORPS de l'item dont la tête est posée (module-locales mk/mNum). */
function skipHeadedBody(d: WD, c: Cursor): boolean {
  switch (mk) {
    case MK.Str: case MK.Bin: case MK.Ext:
      if (mNum > remaining(c)) { wdFail(d, 'fin de trame inattendue (longueur préfixée)'); return false; }
      c.pos += mNum;
      return true;
    case MK.Arr: return drainItems(d, c, mNum);
    case MK.Map: return drainPairs(d, c, mNum);
    case MK.U64: case MK.I64: return take64(d, c) !== null;
    case MK.F32:
      if (readF32be(c) === null) { wdFail(d, 'fin de trame inattendue (f32)'); return false; }
      return true;
    case MK.F64:
      if (readF64be(c) === null) { wdFail(d, 'fin de trame inattendue (f64)'); return false; }
      return true;
    default: return true; // Nil/Bool/Int : déjà consommés
  }
}

function variantFromTag(d: WD, n: WNode, from: number, to: number): WireValue {
  const ctor = matchCtor(d, n, from, to);
  if (ctor === null) { wdDiag(d, 'ctor inconnu'); return null; }
  if (ctor.payloads.length !== 0) { wdDiag(d, `ctor « ${ctor.name} » attend ${ctor.payloads.length} charge(s)`); return null; }
  return { tag: ctor.name, payload: [] };
}

function decodeVariantMap(d: WD, c: Cursor, n: WNode): WireValue {
  const pairs = mNum;
  if (pairs === 0) {
    wdDiag(d, 'variant vide ({})'); // r8-F2 miroir
    return null;
  }
  if (!readHead(d, c)) return null;
  let ctor: WCtor | null = null;
  if (mk === MK.Str) {
    const from = takeSpan(d, c);
    if (from < 0) return null;
    ctor = matchCtor(d, n, from, from + mNum);
  } else {
    if (!skipHeadedBody(d, c)) return null;
  }
  if (ctor === null || ctor.payloads.length === 0) {
    if (!skipItem(d, c)) return null;
    if (!drainPairs(d, c, pairs - 1)) return null;
    wdDiag(d, ctor === null ? 'ctor inconnu ou tag illisible' : `ctor « ${ctor.name} » : payload 0 s'écrit "Ctor" nu`);
    return null;
  }
  let payload: WireValue[];
  d.path.push(ctor.seg);
  if (ctor.payloads.length === 1) {
    payload = [decodeItem(d, c, ctor.payloads[0])];
    if (d.err !== null) { d.path.pop(); return null; }
  } else {
    if (!readHead(d, c)) { d.path.pop(); return null; }
    if (mk !== MK.Arr) {
      d.path.pop();
      if (!skipHeadedBody(d, c)) return null;
      if (!drainPairs(d, c, pairs - 1)) return null;
      wdDiag(d, `charge de « ${ctor.name} » : array de ${ctor.payloads.length} attendu`);
      return null;
    }
    const count = mNum;
    if (count !== ctor.payloads.length) {
      if (!drainItems(d, c, count)) { d.path.pop(); return null; }
      d.path.pop();
      if (!drainPairs(d, c, pairs - 1)) return null;
      wdDiag(d, `arité de charge de « ${ctor.name} » (${ctor.payloads.length} attendue)`);
      return null;
    }
    payload = [];
    for (let i = 0; i < count; i++) {
      d.path.push(i);
      payload.push(decodeItem(d, c, ctor.payloads[i]));
      d.path.pop();
      if (d.err !== null) { d.path.pop(); return null; }
    }
  }
  d.path.pop();
  if (pairs > 1) { // r1-F3 miroir : additives drainées, valeur GARDÉE
    if (!drainPairs(d, c, pairs - 1)) return null;
    wdDiag(d, `variant « ${ctor.name} » : clés additives à côté du tag (ignorées)`);
  }
  return { tag: ctor.name, payload };
}

// ── entrée ──────────────────────────────────────────────────────────────────────────────

export function decodeMsgPack(schema: WireSchema, view: ByteView): DecodeResult {
  const c = openCursor(view);
  if (c === null) {
    return { err: { field: '$', reason: 'vue périmée (tick clos avant décodage)' }, diags: [], diagsDropped: 0 };
  }
  const root = compileTree(schema);
  const d = mkWD(view);
  if (view.len === 0) {
    if (root.required) wdFail(d, 'trame vide sur cible required');
    return wdFinish(d, null);
  }
  const v = decodeItem(d, c, root);
  if (d.err === null && c.pos < view.len) wdFail(d, 'octets après la valeur racine (trailing)');
  if (d.err === null && root.required && v === null) wdFail(d, 'required : valeur racine na');
  return wdFinish(d, v);
}

// ── ENCODE canonique (formes les plus courtes de la spec, ordre du schéma, I7) ──────────

const FB = new DataView(new ArrayBuffer(8));

function putU16(v: number): void { put((v >>> 8) & 0xff); put(v & 0xff); }
function putU32(v: number): void { put((v >>> 24) & 0xff); put((v >>> 16) & 0xff); put((v >>> 8) & 0xff); put(v & 0xff); }
function putU64(v: number): void { // v entier sûr ≥ 0
  const hi = Math.floor(v / 0x100000000);
  putU32(hi);
  putU32(v % 0x100000000);
}

function emitInt(v: number): void {
  if (v >= 0) {
    if (v <= 0x7f) { put(v); return; }
    if (v <= 0xff) { put(0xcc); put(v); return; }
    if (v <= 0xffff) { put(0xcd); putU16(v); return; }
    if (v <= 0xffffffff) { put(0xce); putU32(v); return; }
    put(0xcf); putU64(v); // ≤ 2^53 (classifyEncLeaf ne choisit Int que sûr)
    return;
  }
  if (v >= -32) { put(0x100 + v); return; }
  if (v >= -0x80) { put(0xd0); put(v + 0x100); return; }
  if (v >= -0x8000) { put(0xd1); putU16(v + 0x10000); return; }
  if (v >= -0x80000000) { put(0xd2); putU32(v + 0x100000000); return; }
  put(0xd3); // i64 : complément à deux des moitiés
  const big = BigInt.asUintN(64, BigInt(v));
  putU32(Number(big >> 32n));
  putU32(Number(big & 0xffffffffn));
}

function utf8LenOf(s: string): number {
  let nb = 0;
  for (let i = 0; i < s.length; i++) {
    const cp = s.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    nb += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return nb;
}

function emitStrHead(nb: number): void {
  if (nb <= 31) { put(0xa0 | nb); return; }
  if (nb <= 0xff) { put(0xd9); put(nb); return; }
  if (nb <= 0xffff) { put(0xda); putU16(nb); return; }
  put(0xdb); putU32(nb);
}

function emitText(s: string): void {
  emitStrHead(utf8LenOf(s));
  for (let i = 0; i < s.length; i++) {
    const cp = s.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    putCp(cp);
  }
}

function emitArrHead(n: number): void {
  if (n <= 15) { put(0x90 | n); return; }
  if (n <= 0xffff) { put(0xdc); putU16(n); return; }
  put(0xdd); putU32(n);
}

function emitMapHead(n: number): void {
  if (n <= 15) { put(0x80 | n); return; }
  if (n <= 0xffff) { put(0xde); putU16(n); return; }
  put(0xdf); putU32(n);
}

function emitBinHead(nb: number): void {
  if (nb <= 0xff) { put(0xc4); put(nb); return; }
  if (nb <= 0xffff) { put(0xc5); putU16(nb); return; }
  put(0xc6); putU32(nb);
}

function encItem(n: WNode, v: WireValue, path: string): string | null {
  if (v === null) { put(0xc0); return null; } // na = nil (aller-retour exact)
  switch (n.tag) {
    case WTag.Record: {
      const rec = typeof v === 'object' && !Array.isArray(v) && !isDec(v) && !isView(v) && !(v instanceof Uint8Array)
        ? v as Record<string, WireValue> : null;
      if (rec === null) return `${path} : record attendu à l'encodage`;
      if (n.positional) {
        emitArrHead(n.fields.length);
        for (let i = 0; i < n.fields.length; i++) {
          const fv = Object.hasOwn(rec, n.fields[i].name) ? rec[n.fields[i].name] ?? null : null;
          const e = encItem(n.fields[i].node, fv, path + '[' + i + ']');
          if (e !== null) return e;
        }
        return null;
      }
      emitMapHead(n.fields.length);
      for (const f of n.fields) {
        emitStrHead(f.keyBytes.length);
        putBytes(f.keyBytes);
        const fv = Object.hasOwn(rec, f.name) ? rec[f.name] ?? null : null; // r6-F-A
        const e = encItem(f.node, fv, path + f.seg);
        if (e !== null) return e;
      }
      return null;
    }
    case WTag.Vec: {
      if (Array.isArray(v)) {
        if (v.length > n.n) return `${path} : vec de ${v.length} > cardinal ${n.n}`;
        emitArrHead(v.length);
        for (let i = 0; i < v.length; i++) {
          const e = encItem(n.el as WNode, v[i], path + '[' + i + ']');
          if (e !== null) return e;
        }
        return null;
      }
      const elNum = (n.el as WNode).tag === WTag.F64 && (n.el as WNode).kind.k === 'num';
      if (isView(v)) {
        if (!elNum) return `${path} : vec attendu à l'encodage`;
        if (!isFresh(v)) return `${path} : vue périmée à l'encodage`;
        const cap = Math.min(n.n, n.rawCap);
        if (v.len > cap) return `${path} : bytes débordent le cap (${v.len} > ${cap})`;
        emitBinHead(v.len);
        putBytes(v.buf.subarray(v.off, v.off + v.len));
        return null;
      }
      if (v instanceof Uint8Array) {
        if (!elNum) return `${path} : vec attendu à l'encodage`;
        const cap = Math.min(n.n, n.rawCap);
        if (v.length > cap) return `${path} : bytes débordent le cap (${v.length} > ${cap})`;
        emitBinHead(v.length);
        putBytes(v);
        return null;
      }
      return `${path} : vec attendu à l'encodage`;
    }
    case WTag.Variant: {
      const tv = typeof v === 'object' && !Array.isArray(v) && 'tag' in (v as object) ? v as { tag: string; payload: WireValue[] } : null;
      if (tv === null) return `${path} : variant attendu à l'encodage`;
      const ctor = n.ctors.find((ct) => ct.name === tv.tag);
      if (ctor === undefined) return `${path} : ctor inconnu « ${tv.tag} »`;
      if ((tv.payload?.length ?? 0) !== ctor.payloads.length) return `${path} : arité de charge de « ${tv.tag} »`;
      if (ctor.payloads.length === 0) {
        emitStrHead(ctor.tagBytes.length);
        putBytes(ctor.tagBytes);
        return null;
      }
      emitMapHead(1);
      emitStrHead(ctor.tagBytes.length);
      putBytes(ctor.tagBytes);
      if (ctor.payloads.length === 1) {
        return encItem(ctor.payloads[0], tv.payload[0], path + ctor.seg);
      }
      emitArrHead(ctor.payloads.length);
      for (let i = 0; i < ctor.payloads.length; i++) {
        const e = encItem(ctor.payloads[i], tv.payload[i], path + ctor.seg + '[' + i + ']');
        if (e !== null) return e;
      }
      return null;
    }
    default: {
      classifyEncLeaf(n, v, path);
      switch (encK) {
        case EncK.Null: put(0xc0); return null;
        case EncK.Bool: put(encB ? 0xc3 : 0xc2); return null;
        case EncK.Int: emitInt(encN); return null;
        case EncK.Float:
          put(0xcb);
          FB.setFloat64(0, encN, false);
          for (let i = 0; i < 8; i++) put(FB.getUint8(i));
          return null;
        case EncK.Text: emitText(encT); return null;
        default: return encErr;
      }
    }
  }
}

export function encodeMsgPack(schema: WireSchema, value: WireValue): EncodeResult {
  const root = compileTree(schema);
  sinkReset();
  const err = encItem(root, value, '$');
  if (err !== null) return { encErr: err };
  return { bytes: sinkTake() };
}
