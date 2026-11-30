// src/flux/net/codec.ts — N3+N4 flux-net : le CATALOGUE de value-codecs (set FERMÉ, §4.4).
//
// « Chaque codec est une routine hôte épinglée ; l'élargir, c'est ajouter une routine
// nommée + son golden — jamais exposer un moteur de motif au script » (§4.4). Ce module
// est l'unique porte d'entrée du décodage/encodage de trame : un constructeur NOMMÉ du
// catalogue ('Json' | 'Utf8' | 'Raw' depuis N3 ; 'Csv' | 'Tsv' | 'Url' depuis N4 ;
// 'Cbor' | 'MsgPack' depuis N5 ; 'XmlFeed' depuis N6), JAMAIS une valeur construite à l'exécution (A12 :
// pas de decode(motifRuntime)). Le TYPE du set vit dans schema.ts (SSOT — la porte au
// hash validateWireSchema le consomme) et est ré-exporté ici.
//
// Tolérance BOM : acte de niveau DOCUMENT (décision N2-r1) — appliqué ICI, en tête de
// trame, pour les codecs TEXTE (Json/Utf8 N3 ; Csv/Tsv/Url N4) ; JAMAIS pour les binaires
// (Raw N3, Cbor/MsgPack N5 — EF BB BF y est du fil significatif) ; jamais par-feuille.
//
// `Utf8` : trame → string (cap déclaré, troncature à frontière de scalaire A12, octets
// invalides → na §4.4). `Raw` : trame → vec<u8> borné, VUE zéro-copie (payload opaque à
// sous-décoder — le sous-décodage discriminé reste borné par l'acyclicité des kinds §186).
// `Csv`/`Tsv` : trame → vec(record{feuilles…}, N) (RFC 4180, codec-csv.ts). `Url` : trame
// → record canonique {scheme, host, port, path, query, fragment} (WHATWG-subset,
// codec-url.ts — qui exporte aussi resolveUrl et encodeForm §2.3, hors catalogue de trame).

import { type ByteView, stripLeadingBom, viewUtf8, promote, isByteView, isFresh } from './bytes.ts';
import { decodeJson, encodeJson, type EncodeResult } from './codec-json.ts';
import { decodeCsv, encodeCsv } from './codec-csv.ts';
import { decodeUrl, encodeUrl } from './codec-url.ts';
import { decodeCbor, encodeCbor } from './codec-cbor.ts';
import { decodeMsgPack, encodeMsgPack } from './codec-msgpack.ts';
import { decodeXmlFeed, encodeXmlFeed } from './codec-xmlfeed.ts';
import {
  type WireSchema, type DecodeResult, type WireValue, type ValueCodecKind,
  sanitizeCap, DEFAULT_STRING_CAP, DEFAULT_RAW_CAP,
} from './schema.ts';

/** Le set CLOS (SSOT : schema.ts) — s'élargit par ÉTAPE nommée, jamais dynamiquement. */
export type { ValueCodecKind } from './schema.ts';

export function decodeFrame(codec: ValueCodecKind, schema: WireSchema, view: ByteView): DecodeResult {
  switch (codec) {
    case 'Json':
      return decodeJson(schema, stripLeadingBom(view));
    case 'Csv':
      return decodeCsv(schema, stripLeadingBom(view), 0x2c);
    case 'Tsv':
      return decodeCsv(schema, stripLeadingBom(view), 0x09);
    case 'Url':
      return decodeUrl(schema, stripLeadingBom(view));
    case 'Cbor':
      return decodeCbor(schema, view); // binaire — jamais de strip BOM
    case 'MsgPack':
      return decodeMsgPack(schema, view);
    case 'XmlFeed':
      return decodeXmlFeed(schema, stripLeadingBom(view)); // texte — BOM document strippé
    case 'Utf8': {
      if (schema.kind.k !== 'string') { // r4-F1 : le codec ATTESTE la projection dans CE kind
        return { err: { field: '$', reason: 'schéma Utf8 : cible string exigée' }, diags: [], diagsDropped: 0 };
      }
      if (!isFresh(view)) { // r5-F3 : bug de tick-discipline = err de CÂBLAGE (miroir Json),
        return { err: { field: '$', reason: 'vue périmée (tick clos avant décodage)' }, diags: [], diagsDropped: 0 };
      } // jamais « octets UTF-8 invalides » (accusation du fil pour un bug hôte)
      const v = stripLeadingBom(view);
      const cap = sanitizeCap(schema.meta?.stringCapBytes, DEFAULT_STRING_CAP);
      const truncated = v.len > cap;
      const s = viewUtf8(v, truncated ? cap : undefined);
      if (s === null) {
        const reason = 'octets UTF-8 invalides';
        return schema.meta?.required
          ? { err: { field: '$', reason }, diags: [], diagsDropped: 0 }
          : { ok: null, diags: [{ path: '$', reason }], diagsDropped: 0 };
      }
      return { ok: s, diags: truncated ? [{ path: '$', reason: `string tronquée au cap (${cap})` }] : [], diagsDropped: 0 };
    }
    case 'Raw': {
      if (schema.kind.k !== 'vec' || schema.kind.el.k !== 'num') { // r4-F1 + r5-F4 : vec(num,N)
        return { err: { field: '$', reason: 'schéma Raw : cible vec(num, N) exigée (octets bruts)' }, diags: [], diagsDropped: 0 };
      }
      if (!isFresh(view)) { // r5-F3 : relivrer une vue périmée comme valeur = octets recyclés
        return { err: { field: '$', reason: 'vue périmée (tick clos avant décodage)' }, diags: [], diagsDropped: 0 };
      }
      // la CIBLE est la borne (§4.1) : cap effectif = min(cardinal n ASSAINI, rawCapBytes)
      // (r5-F1 : un n NaN injecté dans min() débridait la borne — 0 fail-closed)
      const nSane = Number.isInteger(schema.kind.n) && schema.kind.n >= 0 ? schema.kind.n : 0;
      const cap = Math.min(nSane, sanitizeCap(schema.meta?.rawCapBytes, DEFAULT_RAW_CAP));
      if (view.len > cap) {
        const reason = `Raw déborde le cap (${view.len} > ${cap})`;
        return schema.meta?.required
          ? { err: { field: '$', reason }, diags: [], diagsDropped: 0 }
          : { ok: null, diags: [{ path: '$', reason }], diagsDropped: 0 };
      }
      return { ok: view, diags: [], diagsDropped: 0 }; // vue zéro-copie — promotion au bord (§4.2)
    }
  }
}

/** Encode symétrique (§4.3) — `Utf8` : string → octets UTF-8 ; `Raw` : copie bornée ;
 * `Json`/`Csv`/`Tsv`/`Url` : routines dédiées. Octets déterministes partout (I7).
 * r5-F2 : les MÊMES portes codec↔kind et la MÊME borne n qu'au décodage — un producteur ne
 * peut pas émettre ce que le consommateur du même schéma refuserait (split-brain fermé). */
export function encodeFrame(codec: ValueCodecKind, schema: WireSchema, value: WireValue): EncodeResult {
  switch (codec) {
    case 'Json':
      return encodeJson(schema, value);
    case 'Csv':
      return encodeCsv(schema, value, 0x2c);
    case 'Tsv':
      return encodeCsv(schema, value, 0x09);
    case 'Url':
      return encodeUrl(schema, value);
    case 'Cbor':
      return encodeCbor(schema, value);
    case 'MsgPack':
      return encodeMsgPack(schema, value);
    case 'XmlFeed':
      return encodeXmlFeed(schema, value); // encErr documenté : codec d'ENTRÉE
    case 'Utf8': {
      if (schema.kind.k !== 'string') return { encErr: '$ : schéma Utf8 : cible string exigée' };
      if (typeof value !== 'string') return { encErr: '$ : Utf8 encode une string' };
      return { bytes: new TextEncoder().encode(value) };
    }
    case 'Raw': {
      if (schema.kind.k !== 'vec' || schema.kind.el.k !== 'num') return { encErr: '$ : schéma Raw : cible vec(num, N) exigée' };
      const nSane = Number.isInteger(schema.kind.n) && schema.kind.n >= 0 ? schema.kind.n : 0;
      const cap = Math.min(nSane, sanitizeCap(schema.meta?.rawCapBytes, DEFAULT_RAW_CAP));
      if (value instanceof Uint8Array) {
        // r4-(b) : COPIE possédée — aliaser l'entrée exposait un envoi différé (N15) à la
        // mutation de l'appelant (octets changés sous le Cmd inerte, péril I7) ; Json/Utf8
        // rendent déjà du possédé, Raw s'aligne.
        return value.length > cap ? { encErr: `$ : Raw déborde le cap (${value.length} > ${cap})` } : { bytes: value.slice() };
      }
      if (isByteView(value)) { // r3 : le DERNIER site duck-typé ({buf,gen} throwait sur un
        const v = value as ByteView; // record de données) — la MARQUE est le seul juge
        if (v.len > cap) return { encErr: `$ : Raw déborde le cap (${v.len} > ${cap})` };
        const bytes = promote(v);
        return bytes === null ? { encErr: '$ : vue périmée à l\'encodage Raw' } : { bytes };
      }
      return { encErr: '$ : Raw encode des octets' };
    }
  }
}
