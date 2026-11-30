// src/flux/net/cursor.ts — N3 flux-net : le CURSEUR D'OCTETS (reporté de N2, décision r4-F2).
//
// Le parcours d'octets GÉNÉRIQUE gardé par la fraîcheur (§4.1 « en lisant les octets une
// seule fois ») — réconciliation r9-N3 (doc-only, actée en N4) : les scanners TEXTE chauds
// (Json N3, Csv/Tsv/Url N4) tiennent leur état APLATI PRIVÉ (buf/base/end/pos — une
// indirection par octet) par design perf et ne consomment PAS ce curseur ; ce module est
// le FOYER des lecteurs binaires N5 (Cbor/MsgPack : readU8/U16be/U32be/F64be ci-dessous,
// +U64be/I64be/F32be pré-déclarés additifs) et de tout scanner froid futur — la porte de
// fraîcheur (openCursor) reste l'unique entrée légale d'un parcours hors-arène.
//
// Contrats : TOTAL (jamais de throw — OOB rend -1/null et ne bouge pas) ; ZÉRO-COPIE (les
// tokens sortent en subView, la promotion reste l'acte du consommateur) ; FRAÎCHEUR gardée
// À LA CONSTRUCTION (un curseur ne s'ouvre que sur une vue fraîche — openCursor rend null
// sinon ; pendant le tick la vue reste fraîche par contrat framer N2 : le framer ne bouge
// qu'au push suivant).

import { type ByteView, isFresh, subView } from './bytes.ts';

export interface Cursor {
  readonly view: ByteView;
  pos: number; // offset RELATIF à la vue (0..view.len)
}

/** Ouvre un curseur sur une vue FRAÎCHE — null sur vue périmée (jamais lire du recyclé). */
export function openCursor(view: ByteView): Cursor | null {
  if (!isFresh(view)) return null;
  return { view, pos: 0 };
}

export const atEnd = (c: Cursor): boolean => c.pos >= c.view.len;
export const remaining = (c: Cursor): number => c.view.len - c.pos;

/** L'octet courant, ou -1 à la fin (total). */
export const peek = (c: Cursor): number => (c.pos < c.view.len ? c.view.buf[c.view.off + c.pos] : -1);
export const peekAt = (c: Cursor, ahead: number): number =>
  (c.pos + ahead < c.view.len && c.pos + ahead >= 0 ? c.view.buf[c.view.off + c.pos + ahead] : -1);

/** Consomme et rend l'octet courant, ou -1 à la fin (total, ne bouge pas alors). */
export function take(c: Cursor): number {
  if (c.pos >= c.view.len) return -1;
  return c.view.buf[c.view.off + c.pos++];
}

/** Consomme `b` s'il est l'octet courant — true ssi consommé. */
export function eat(c: Cursor, b: number): boolean {
  if (peek(c) !== b) return false;
  c.pos++;
  return true;
}

/** Tranche [from, c.pos) en vue zéro-copie (même génération que la vue mère). */
export const sliceFrom = (c: Cursor, from: number): ByteView => subView(c.view, from, c.pos - from);

// ── lecteurs binaires réseau (big-endian) — consommés par Cbor/MsgPack (N5) ─────────────
// Tous TOTAUX : null si moins d'octets que demandé (le curseur ne bouge pas alors).

export function readU8(c: Cursor): number | null {
  return c.pos + 1 <= c.view.len ? c.view.buf[c.view.off + c.pos++] : null;
}
export function readU16be(c: Cursor): number | null {
  if (c.pos + 2 > c.view.len) return null;
  const o = c.view.off + c.pos;
  c.pos += 2;
  return (c.view.buf[o] << 8) | c.view.buf[o + 1];
}
export function readU32be(c: Cursor): number | null {
  if (c.pos + 4 > c.view.len) return null;
  const o = c.view.off + c.pos;
  c.pos += 4;
  return ((c.view.buf[o] << 24) | (c.view.buf[o + 1] << 16) | (c.view.buf[o + 2] << 8) | c.view.buf[o + 3]) >>> 0;
}
const F64_SCRATCH = new DataView(new ArrayBuffer(8));
export function readF64be(c: Cursor): number | null {
  if (c.pos + 8 > c.view.len) return null;
  const o = c.view.off + c.pos;
  for (let i = 0; i < 8; i++) F64_SCRATCH.setUint8(i, c.view.buf[o + i]);
  c.pos += 8;
  return F64_SCRATCH.getFloat64(0, false);
}

// ── lecteurs 64-bit / f32 / f16 (N5 Cbor/MsgPack — la croissance ADDITIVE pré-déclarée) ──

/** u64 big-endian → number : EXACT ≤ 2^53−1, au-delà arrondi IEEE DÉTERMINISTE
 * (≡ Number(BigInt)). Une cible EXACTE (decimal A11) lit les moitiés u32 elle-même —
 * jamais via ce lecteur (le kind cible est connu AVANT la valeur, schema-directed §4.1). */
export function readU64be(c: Cursor): number | null {
  if (c.pos + 8 > c.view.len) return null;
  const hi = readU32be(c) as number;
  const lo = readU32be(c) as number;
  if (hi < 0x200000) return hi * 0x100000000 + lo; // < 2^53 : produit exact
  return Number((BigInt(hi) << 32n) | BigInt(lo)); // arrondi IEEE épinglé (I7)
}

/** i64 big-endian (complément à deux) → number : même contrat d'exactitude que readU64be. */
export function readI64be(c: Cursor): number | null {
  if (c.pos + 8 > c.view.len) return null;
  const hi = readU32be(c) as number;
  const lo = readU32be(c) as number;
  if (hi < 0x200000) return hi * 0x100000000 + lo; // positif exact
  if (hi >= 0xffe00000) { // négatif de petite amplitude : exact aussi
    const v = (hi - 0x100000000) * 0x100000000 + lo;
    if (v >= -0x20000000000000) return v;
  }
  return Number(BigInt.asIntN(64, (BigInt(hi) << 32n) | BigInt(lo)));
}

export function readF32be(c: Cursor): number | null {
  if (c.pos + 4 > c.view.len) return null;
  const o = c.view.off + c.pos;
  for (let i = 0; i < 4; i++) F64_SCRATCH.setUint8(i, c.view.buf[o + i]);
  c.pos += 4;
  return F64_SCRATCH.getFloat32(0, false);
}

/** f16 big-endian (IEEE 754 binary16 — CBOR major 7/25). Décodage exact par élargissement. */
export function readF16be(c: Cursor): number | null {
  if (c.pos + 2 > c.view.len) return null;
  const o = c.view.off + c.pos;
  const h = (c.view.buf[o] << 8) | c.view.buf[o + 1];
  c.pos += 2;
  const sign = h & 0x8000 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sign * frac / 0x1000000; // subnormal (et ±0)
  if (exp === 31) return frac !== 0 ? NaN : sign * Infinity;
  // Scaling by these powers of two is exact in binary64. The shifts are in [0, 24].
  const mantissa = sign * (1024 + frac);
  return exp <= 25 ? mantissa / (1 << (25 - exp)) : mantissa * (1 << (exp - 25));
}
