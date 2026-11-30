// src/flux/net/codec-cbor.ts — N5 flux-net : le value-codec `Cbor` (RFC 8949, §4.4).
//
// « Binaire, garbage-less idéal : longueurs préfixées ⇒ allocation cible exacte » (§4.4
// l.163) : map→record (clés text appariées byte-à-byte contre wireKey ?? nom — clés
// non-text SAUTÉES en silence, classe champ-inconnu §4.1 ; dernier-gagne ; required §189),
// array→vec[n] (débord→na + drain, doctrine vec Json) et mode TUPLE positionnel (§4.4
// l.185 « Json/Cbor en mode tuple ») ; variant aux MÊMES formes de fil que Json (text
// "Ctor" = charge 0 ; map {"Ctor": v} = 1 ; map {"Ctor": [/*k*/]} ; {} → na r8-F2 ; clés
// additives drainées valeur GARDÉE r1-F3) — un SEUL modèle de fil pour tout le catalogue.
//
// LE SUBSET DÉTERMINISTE (RFC 8949 §4.2 en esprit — toute déviation est STRICTE et
// documentée) : longueurs DÉFINIES seulement — un item indéfini (bytes/text/array/map
// 31) ciblé → na + diag (le SAUT structurel le traverse, resync garanti) ; tags (major 6)
// → na + diag (hors subset v1 ; tag 4 decimal = candidat later) + saut de l'item couvert ;
// simple values ≠ bool/null/undefined → na + diag ; null ET undefined → na SILENCIEUX
// (classe absence §4.1) ; f16/f32/f64 acceptés (élargissement exact) ; NaN/±Inf → na +
// diag (canal num fini) ; ai 28-30 → STRUCTUREL (en-tête malformé RFC).
//
// EXACTITUDE 64-BIT : le kind cible est connu AVANT la valeur (schema-directed) — une
// cible decimal reçoit le BIGINT exact reconstruit des moitiés u32 (leafFromBigInt, garde
// precision A11) ; les cibles f64 reçoivent l'arrondi IEEE déterministe (≡ Number(BigInt),
// I7). Un float de fil vers decimal est REFUSÉ (A11 — wire-tree). Décimal à l'encode =
// text item du littéral toStringDec (la route TEXTE des deux côtés).
//
// SAUT ITÉRATIF (projection §4.1) : pile de crédits module-réutilisée (array(n) crédite n,
// map(n) 2n, tag 1, indéfini = sentinelle -1 fermée par break), profondeur ≤ 512 (miroir
// SKIP_DEPTH_CAP) — O(len) STRICT : chaque tour consomme ≥ 1 octet, un compte menteur
// (map 2^60) meurt sur « fin de trame » (structurel, verdict correct pour un fil hostile).
//
// ENCODE canonique (§4.3, I7) : formes d'ARGUMENT LES PLUS COURTES (RFC 8949 §4.2.1) ;
// nombre à valeur entière SÛRE → forme INT (miroir String(5)='5' du canon texte ⇒ -0 →
// int 0, cohérence inter-codecs) sinon f64 8 octets TOUJOURS (profil épinglé — jamais la
// recherche du plus court float) ; maps DÉFINIES en ordre du SCHÉMA (l'ordre canonique
// d'ICI est le schéma épinglé au hash, pas le tri bytewise §4.2.3 — documenté) ; na →
// null (0xf6 — na EST exprimable en binaire, aller-retour exact) ; vec(num,N) ← vue/u8 →
// bytes item borné min(n, rawCap) (les MÊMES portes que le décode, r5-F2) ; ← number[] →
// array (les deux formes de fil du même kind, dirigées par le TYPE de la valeur).
//
// PAS de tolérance BOM (binaire — miroir Raw) ; fraîcheur = openCursor (LA porte N5).

import {
  type Cursor, openCursor, take, readU16be, readU32be, readF16be, readF32be, readF64be, remaining,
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

let hMajor = 0, hAi = 0, hNum = 0, hHi = 0, hLo = 0;
let hExact = true, hIndef = false;

/** Consomme une tête + son argument UINT. false = STRUCTUREL (fail posé). Pour major 7,
 * ai 25/26/27 (floats) l'argument n'est PAS consommé ici — le point d'usage lit via les
 * lecteurs cursor readF16be/readF32be/readF64be (le foyer N5 pré-déclaré). */
function readHead(d: WD, c: Cursor): boolean {
  const b = take(c);
  if (b < 0) { wdFail(d, 'fin de trame inattendue'); return false; }
  hMajor = b >>> 5;
  hAi = b & 31;
  hIndef = false;
  hHi = 0;
  hExact = true;
  if (hAi < 24) { hNum = hAi; hLo = hAi; return true; }
  if (hAi === 24) {
    const v = take(c);
    if (v < 0) { wdFail(d, 'fin de trame inattendue (arg u8)'); return false; }
    hNum = v; hLo = v;
    return true;
  }
  if (hAi === 25) {
    if (hMajor === 7) return true; // f16 : octets lus par readF16be (cursor) au point d'usage
    const v = readU16be(c);
    if (v === null) { wdFail(d, 'fin de trame inattendue (arg u16)'); return false; }
    hNum = v; hLo = v;
    return true;
  }
  if (hAi === 26) {
    if (hMajor === 7) return true; // f32 : readF32be
    const v = readU32be(c);
    if (v === null) { wdFail(d, 'fin de trame inattendue (arg u32)'); return false; }
    hNum = v; hLo = v;
    return true;
  }
  if (hAi === 27) {
    if (hMajor === 7) return true; // f64 : readF64be
    const hi = readU32be(c);
    const lo = readU32be(c);
    if (hi === null || lo === null) { wdFail(d, 'fin de trame inattendue (arg u64)'); return false; }
    hHi = hi; hLo = lo;
    hExact = hi < 0x200000;
    hNum = hExact ? hi * 0x100000000 + lo : Number((BigInt(hi) << 32n) | BigInt(lo));
    return true;
  }
  if (hAi === 31) {
    if (hMajor === 0 || hMajor === 1 || hMajor === 6) { wdFail(d, 'ai 31 illégal (major 0/1/6)'); return false; }
    hIndef = true;
    hNum = 0;
    return true;
  }
  wdFail(d, 'en-tête CBOR malformé (ai 28-30 réservés)');
  return false;
}

const FB = new DataView(new ArrayBuffer(8)); // scratch d'ENCODE (émission f64)

// ── saut itératif borné (projection §4.1 — pile de crédits, sentinelle -1 = indéfini) ───

const skipStack: number[] = [];

/** Saute UN item complet (tête + corps, indéfinis compris). false = structurel. */
function skipItem(d: WD, c: Cursor): boolean {
  skipStack.length = 0;
  skipStack.push(1);
  return skipRun(d, c);
}

function skipRun(d: WD, c: Cursor): boolean {
  while (skipStack.length > 0) {
    const top = skipStack[skipStack.length - 1];
    if (top === 0) { skipStack.pop(); continue; }
    if (!readHead(d, c)) return false;
    if (hMajor === 7 && hAi === 31) { // break
      if (top === -1) { skipStack.pop(); continue; }
      wdFail(d, 'break inattendu (hors indéfini)');
      return false;
    }
    if (top > 0) skipStack[skipStack.length - 1] = top - 1;
    switch (hMajor) {
      case 2: case 3:
        if (hIndef) skipStack.push(-1); // chunks définis puis break
        else {
          if (!hExact || hNum > remaining(c)) { wdFail(d, 'fin de trame inattendue (longueur préfixée)'); return false; }
          c.pos += hNum;
        }
        break;
      case 4:
        if (hIndef) skipStack.push(-1);
        else if (hNum > 0) skipStack.push(hNum);
        break;
      case 5:
        if (hIndef) skipStack.push(-1);
        else if (hNum > 0) skipStack.push(hNum * 2); // > 2^53 : total par épuisement de trame
        break;
      case 6:
        skipStack.push(1);
        break;
      case 7:
        if (hAi === 25) { if (readF16be(c) === null) { wdFail(d, 'fin de trame inattendue (f16)'); return false; } }
        else if (hAi === 26) { if (readF32be(c) === null) { wdFail(d, 'fin de trame inattendue (f32)'); return false; } }
        else if (hAi === 27) { if (readF64be(c) === null) { wdFail(d, 'fin de trame inattendue (f64)'); return false; } }
        break;
      default: break; // 0/1 : arg déjà consommé
    }
    if (skipStack.length > 512) { wdFail(d, 'imbrication > 512 dans du contenu sauté'); return false; }
  }
  return true;
}

// ── appariements byte-à-byte (clés de map, tags de variant — miroir codec-json) ─────────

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

/** Lit le span d'un item text/bytes DÉFINI dont la tête est posée — rend from ABSOLU, -1
 * structurel (longueur au-delà de la trame). */
function takeSpan(d: WD, c: Cursor): number {
  if (!hExact || hNum > remaining(c)) { wdFail(d, 'fin de trame inattendue (longueur préfixée)'); return -1; }
  const from = c.view.off + c.pos;
  c.pos += hNum;
  return from;
}

function decodeItem(d: WD, c: Cursor, n: WNode): WireValue {
  if (d.err !== null) return null;
  if (!readHead(d, c)) return null;
  return decodeBody(d, c, n);
}

/** Décode l'item dont la TÊTE est déjà posée (module-locales h*). */
function decodeBody(d: WD, c: Cursor, n: WNode): WireValue {
  switch (hMajor) {
    case 0:
      return hExact ? leafFromInt(d, n, hNum) : leafFromBigInt(d, n, (BigInt(hHi) << 32n) | BigInt(hLo));
    case 1:
      if (hExact) return leafFromInt(d, n, -1 - hNum); // ≤ 2^53−1 ⇒ -1-x ≥ -2^53 exact
      return leafFromBigInt(d, n, -1n - ((BigInt(hHi) << 32n) | BigInt(hLo)));
    case 2: { // bytes
      if (hIndef) { wdDiag(d, 'bytes indéfinis (hors subset déterministe)'); return skipOpenIndef(d, c) ? null : null; }
      const from = takeSpan(d, c);
      if (from < 0) return null;
      return bytesIntoNode(d, n, from, from + hNum);
    }
    case 3: { // text
      if (hIndef) { wdDiag(d, 'text indéfini (hors subset déterministe)'); return skipOpenIndef(d, c) ? null : null; }
      const from = takeSpan(d, c);
      if (from < 0) return null;
      if (n.tag === WTag.Variant) return variantFromTag(d, n, from, from + hNum); // "Ctor" nu
      if (n.tag === WTag.Record) { wdDiag(d, 'objet attendu'); return null; }
      if (n.tag === WTag.Vec) { wdDiag(d, 'array attendu'); return null; }
      return leafFromTextSpan(d, n, from, from + hNum);
    }
    case 4: { // array
      if (hIndef) { wdDiag(d, 'array indéfini (hors subset déterministe)'); return skipOpenIndef(d, c) ? null : null; }
      if (n.tag === WTag.Vec) return decodeVec(d, c, n);
      if (n.tag === WTag.Record && n.positional) return decodeTuple(d, c, n);
      wdDiag(d, n.tag === WTag.Record ? 'objet attendu' : n.tag === WTag.Variant ? 'variant attendu ("Ctor" ou {"Ctor": …})' : 'nombre attendu');
      return drainItems(d, c, hNum) ? null : null;
    }
    case 5: { // map
      if (hIndef) { wdDiag(d, 'map indéfinie (hors subset déterministe)'); return skipOpenIndef(d, c) ? null : null; }
      if (n.tag === WTag.Record && !n.positional) return decodeRecordMap(d, c, n);
      if (n.tag === WTag.Variant) return decodeVariantMap(d, c, n);
      wdDiag(d, n.tag === WTag.Record ? 'array positionnel attendu' : 'incompatible (map de fil)');
      return drainPairs(d, c, hNum) ? null : null;
    }
    case 6: { // tag — hors subset v1 (tag 4 decimal = candidat later)
      wdDiag(d, `tag CBOR ${hNum} (hors subset)`);
      return skipItem(d, c) ? null : null; // l'item couvert
    }
    default: { // 7
      switch (hAi) {
        case 20: return leafFromBool(d, n, false);
        case 21: return leafFromBool(d, n, true);
        case 22: return null; // null → na silencieux
        case 23: return null; // undefined → na silencieux (classe absence)
        case 25: {
          const f = readF16be(c);
          if (f === null) { wdFail(d, 'fin de trame inattendue (f16)'); return null; }
          return leafFromFloat(d, n, f);
        }
        case 26: {
          const f = readF32be(c);
          if (f === null) { wdFail(d, 'fin de trame inattendue (f32)'); return null; }
          return leafFromFloat(d, n, f);
        }
        case 27: {
          const f = readF64be(c);
          if (f === null) { wdFail(d, 'fin de trame inattendue (f64)'); return null; }
          return leafFromFloat(d, n, f);
        }
        case 31: wdFail(d, 'break inattendu (hors indéfini)'); return null;
        default:
          wdDiag(d, `simple value ${hNum} (hors subset)`);
          return null;
      }
    }
  }
}

/** Saute le CORPS d'un container indéfini dont la tête vient d'être lue. */
function skipOpenIndef(d: WD, c: Cursor): boolean {
  skipStack.length = 0;
  skipStack.push(-1);
  return skipRun(d, c);
}

/** Saute le CORPS de l'item dont la TÊTE est posée (h*) — LE point unique des positions
 * clé/tag/charge non conformes (r1-F1 : les cascades inline dupliquées oubliaient les
 * floats major 7 DIFFÉRÉS par readHead → 2/4/8 octets fantômes, trame désalignée sur une
 * clé flottante LÉGALE RFC 8949 §3.1 ; miroir du skipHeadedBody du jumeau MsgPack). */
function skipHeadedBody(d: WD, c: Cursor): boolean {
  if (hMajor === 7 && hAi === 31) { wdFail(d, 'break inattendu (hors indéfini)'); return false; }
  if (hIndef) return skipOpenIndef(d, c);
  switch (hMajor) {
    case 2: case 3: return takeSpan(d, c) >= 0;
    case 4: return drainItems(d, c, hNum);
    case 5: return drainPairs(d, c, hNum);
    case 6: return skipItem(d, c);
    case 7:
      if (hAi === 25) { if (readF16be(c) === null) { wdFail(d, 'fin de trame inattendue (f16)'); return false; } return true; }
      if (hAi === 26) { if (readF32be(c) === null) { wdFail(d, 'fin de trame inattendue (f32)'); return false; } return true; }
      if (hAi === 27) { if (readF64be(c) === null) { wdFail(d, 'fin de trame inattendue (f64)'); return false; } return true; }
      return true; // bool/null/undefined/simple : consommés par readHead
    default: return true; // 0/1 : arg consommé par readHead
  }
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

function decodeVec(d: WD, c: Cursor, n: WNode): WireValue {
  const el = n.el as WNode;
  const count = hNum;
  const out: WireValue[] = [];
  for (let i = 0; i < count; i++) {
    if (out.length >= n.n) {
      wdDiag(d, `vec déborde le cardinal ${n.n} → na`); // JAMAIS de troncature silencieuse (§4.4)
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
  const count = hNum;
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
  const pairs = hNum;
  let seenMask = 0;
  const big = n.bigSeen;
  if (big !== null) big.fill(0);
  const out: Record<string, WireValue> = {};
  for (let i = 0; i < pairs; i++) {
    if (!readHead(d, c)) return null;
    let fi = -1;
    if (hMajor === 3 && !hIndef) {
      const from = takeSpan(d, c);
      if (from < 0) return null;
      fi = matchField(d, n, from, from + hNum);
    } else {
      // clé non-text (int/float/bytes… — CBOR-RPC) ou indéfinie : paire SAUTÉE en silence
      // (classe champ-inconnu §4.1 — les wireKeys sont des strings, rien d'autre n'apparie)
      if (!skipHeadedBody(d, c)) return null; // r1-F1 : le point UNIQUE (floats compris)
      if (!skipItem(d, c)) return null; // la valeur de la paire
      continue;
    }
    if (fi >= 0) {
      const f = n.fields[fi];
      d.path.push(f.seg);
      const v = decodeItem(d, c, f.node);
      if (d.err !== null) { d.path.pop(); return null; }
      if (v === null && f.node.required) { wdFail(d, 'required : champ na/incompatible'); d.path.pop(); return null; }
      d.path.pop();
      wSetField(out, f, v); // dernier-gagne (miroir Json)
      if (big !== null) big[fi] = 1;
      else seenMask |= 1 << fi;
    } else {
      if (!skipItem(d, c)) return null; // clé text inconnue → valeur sautée (§4.1)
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

function variantFromTag(d: WD, n: WNode, from: number, to: number): WireValue {
  const ctor = matchCtor(d, n, from, to);
  if (ctor === null) { wdDiag(d, 'ctor inconnu'); return null; }
  if (ctor.payloads.length !== 0) { wdDiag(d, `ctor « ${ctor.name} » attend ${ctor.payloads.length} charge(s)`); return null; }
  return { tag: ctor.name, payload: [] };
}

function decodeVariantMap(d: WD, c: Cursor, n: WNode): WireValue {
  const pairs = hNum;
  if (pairs === 0) { // {} = l'idiome « rien » — na + diag, jamais un fail (r8-F2 miroir)
    wdDiag(d, 'variant vide ({})');
    return null;
  }
  if (!readHead(d, c)) return null;
  let ctor: WCtor | null = null;
  if (hMajor === 3 && !hIndef) {
    const from = takeSpan(d, c);
    if (from < 0) return null;
    ctor = matchCtor(d, n, from, from + hNum);
  } else { // tag illisible (non-text) : consommer la clé structurellement (r1-F1 : floats compris)
    if (!skipHeadedBody(d, c)) return null;
  }
  if (ctor === null || ctor.payloads.length === 0) {
    // inconnu / illisible / arité incompatible avec la forme map : charge sautée, paires
    // additives drainées — na + diag (miroir Json)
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
    if (hMajor !== 4 || hIndef) { // charge k : array DÉFINI attendu — autre : sauté, na
      d.path.pop();
      if (!skipHeadedBody(d, c)) return null; // r1-F1 : le point unique (floats compris)
      if (!drainPairs(d, c, pairs - 1)) return null;
      wdDiag(d, `charge de « ${ctor.name} » : array de ${ctor.payloads.length} attendu`);
      return null;
    }
    const count = hNum;
    if (count !== ctor.payloads.length) { // arité du fil ≠ arité du ctor — CONTENU → na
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
  if (pairs > 1) { // clés ADDITIVES à côté du tag : drainées, valeur GARDÉE (r1-F3 miroir)
    if (!drainPairs(d, c, pairs - 1)) return null;
    wdDiag(d, `variant « ${ctor.name} » : clés additives à côté du tag (ignorées)`);
  }
  return { tag: ctor.name, payload };
}

// ── entrée ──────────────────────────────────────────────────────────────────────────────

export function decodeCbor(schema: WireSchema, view: ByteView): DecodeResult {
  const c = openCursor(view); // LA porte de fraîcheur N5 (cursor.ts)
  if (c === null) {
    return { err: { field: '$', reason: 'vue périmée (tick clos avant décodage)' }, diags: [], diagsDropped: 0 };
  }
  const root = compileTree(schema);
  const d = mkWD(view);
  if (view.len === 0) { // trame vide : na tolérant (miroir Json) ; required racine → err
    if (root.required) wdFail(d, 'trame vide sur cible required');
    return wdFinish(d, null);
  }
  const v = decodeItem(d, c, root);
  if (d.err === null && c.pos < view.len) wdFail(d, 'octets après la valeur racine (trailing)');
  if (d.err === null && root.required && v === null) wdFail(d, 'required : valeur racine na');
  return wdFinish(d, v);
}

// ── ENCODE canonique (formes les plus courtes, ordre du schéma, I7) ─────────────────────

function emitHead(major: number, arg: number): void {
  const m = major << 5;
  if (arg < 24) { put(m | arg); return; }
  if (arg <= 0xff) { put(m | 24); put(arg); return; }
  if (arg <= 0xffff) { put(m | 25); put(arg >>> 8); put(arg & 0xff); return; }
  if (arg <= 0xffffffff) {
    put(m | 26);
    put((arg >>> 24) & 0xff); put((arg >>> 16) & 0xff); put((arg >>> 8) & 0xff); put(arg & 0xff);
    return;
  }
  const hi = Math.floor(arg / 0x100000000);
  const lo = arg % 0x100000000;
  put(m | 27);
  put((hi >>> 24) & 0xff); put((hi >>> 16) & 0xff); put((hi >>> 8) & 0xff); put(hi & 0xff);
  put((lo >>> 24) & 0xff); put((lo >>> 16) & 0xff); put((lo >>> 8) & 0xff); put(lo & 0xff);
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

function emitText(s: string): void {
  emitHead(3, utf8LenOf(s));
  for (let i = 0; i < s.length; i++) {
    const cp = s.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    putCp(cp); // orphelin de surrogate → U+FFFD (utf8LenOf compte 3 pour un orphelin ✔ même règle)
  }
}

function emitF64(v: number): void {
  put(0xfb);
  FB.setFloat64(0, v, false);
  for (let i = 0; i < 8; i++) put(FB.getUint8(i));
}

function encItem(n: WNode, v: WireValue, path: string): string | null {
  if (v === null) { put(0xf6); return null; } // na EST exprimable (aller-retour exact)
  switch (n.tag) {
    case WTag.Record: {
      const rec = typeof v === 'object' && !Array.isArray(v) && !isDec(v) && !isView(v) && !(v instanceof Uint8Array)
        ? v as Record<string, WireValue> : null;
      if (rec === null) return `${path} : record attendu à l'encodage`;
      if (n.positional) {
        emitHead(4, n.fields.length);
        for (let i = 0; i < n.fields.length; i++) {
          const fv = Object.hasOwn(rec, n.fields[i].name) ? rec[n.fields[i].name] ?? null : null;
          const e = encItem(n.fields[i].node, fv, path + '[' + i + ']');
          if (e !== null) return e;
        }
        return null;
      }
      emitHead(5, n.fields.length);
      for (const f of n.fields) {
        emitHead(3, f.keyBytes.length);
        putBytes(f.keyBytes);
        const fv = Object.hasOwn(rec, f.name) ? rec[f.name] ?? null : null; // r6-F-A : jamais via le prototype
        const e = encItem(f.node, fv, path + f.seg);
        if (e !== null) return e;
      }
      return null;
    }
    case WTag.Vec: {
      if (Array.isArray(v)) {
        if (v.length > n.n) return `${path} : vec de ${v.length} > cardinal ${n.n}`;
        emitHead(4, v.length);
        for (let i = 0; i < v.length; i++) {
          const e = encItem(n.el as WNode, v[i], path + '[' + i + ']');
          if (e !== null) return e;
        }
        return null;
      }
      // vec(num,N) ← vue/u8 : bytes item — les MÊMES portes que bytesIntoNode (r5-F2)
      const elNum = (n.el as WNode).tag === WTag.F64 && (n.el as WNode).kind.k === 'num';
      if (isView(v)) {
        if (!elNum) return `${path} : vec attendu à l'encodage`;
        if (!isFresh(v)) return `${path} : vue périmée à l'encodage`;
        const cap = Math.min(n.n, n.rawCap);
        if (v.len > cap) return `${path} : bytes débordent le cap (${v.len} > ${cap})`;
        emitHead(2, v.len);
        putBytes(v.buf.subarray(v.off, v.off + v.len));
        return null;
      }
      if (v instanceof Uint8Array) {
        if (!elNum) return `${path} : vec attendu à l'encodage`;
        const cap = Math.min(n.n, n.rawCap);
        if (v.length > cap) return `${path} : bytes débordent le cap (${v.length} > ${cap})`;
        emitHead(2, v.length);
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
        emitHead(3, ctor.tagBytes.length);
        putBytes(ctor.tagBytes);
        return null;
      }
      emitHead(5, 1);
      emitHead(3, ctor.tagBytes.length);
      putBytes(ctor.tagBytes);
      if (ctor.payloads.length === 1) {
        const e = encItem(ctor.payloads[0], tv.payload[0], path + ctor.seg);
        if (e !== null) return e;
        return null;
      }
      emitHead(4, ctor.payloads.length);
      for (let i = 0; i < ctor.payloads.length; i++) {
        const e = encItem(ctor.payloads[i], tv.payload[i], path + ctor.seg + '[' + i + ']');
        if (e !== null) return e;
      }
      return null;
    }
    default: {
      classifyEncLeaf(n, v, path);
      switch (encK) {
        case EncK.Null: put(0xf6); return null;
        case EncK.Bool: put(encB ? 0xf5 : 0xf4); return null;
        case EncK.Int:
          if (encN >= 0) emitHead(0, encN);
          else emitHead(1, -1 - encN);
          return null;
        case EncK.Float: emitF64(encN); return null;
        case EncK.Text: emitText(encT); return null;
        default: return encErr;
      }
    }
  }
}

export function encodeCbor(schema: WireSchema, value: WireValue): EncodeResult {
  const root = compileTree(schema);
  sinkReset();
  const err = encItem(root, value, '$');
  if (err !== null) return { encErr: err };
  return { bytes: sinkTake() };
}
