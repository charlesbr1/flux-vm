// src/flux/net/schema.ts — N3 flux-net : le SCHÉMA DE FIL — « le kind EST le schéma » (§4.1).
//
// Un codec ne porte AUCUN schéma propre : sa cible est un Kind RÉEL du treillis
// (lang/kinds.ts — factorisation §4 : référencer le propriétaire, jamais re-spécifier).
// Ce module ajoute la MÉTADONNÉE HOST-FORM épinglée au hash que la spec place à côté du
// kind (§4.4 « Liaison POSITIONNELLE & renommage » ; §189 tolerant-reader/required ;
// A12 caps de feuille) : un arbre CLAIRSEMÉ `WireMeta` parallèle au kind — jamais un
// suffixe de champ, jamais un symbole de grammaire.
//
//   • `wireKey`    — renommage : champ-cible ↦ clé-de-fil (clés cryptiques {"E":…}).
//   • `positional` — liaison positionnelle : le record se lit d'un ARRAY (klines Binance),
//                    le slot i reçoit l'élément i.
//   • `required`   — §189 : un champ requis absent/cassé lève DecodeError(field, reason)
//                    (l'enveloppe §2.2), JAMAIS un na muet ; le défaut est TOLÉRANT (na).
//   • caps         — stringCapBytes / rawCapBytes (A12 : bornes de feuille déclarées).
//
// Les valeurs décodées (`WireValue`) suivent la discipline d'arène N2 : une feuille
// string/raw est d'abord une VUE zéro-copie (ByteView) ; `promoteValue` la possède au
// moment de survivre au tick (§4.2 — promotion au bord de livraison, N15).
//
// TOTALITÉ : validateWireSchema rend une liste de raisons (jamais un throw) ; les caps
// sont ASSAINIS ici (floor + clamp aux planchers/plafonds durs — nit r6 : un cap NaN/2.5
// ne doit jamais atteindre viewUtf8).

import type { Kind } from '../lang/kinds.ts';
import { showKind } from '../lang/kinds.ts';
import type { Dec } from '../lang/decimal.ts';
import { type ByteView, isFresh, promote, viewUtf8, isByteView } from './bytes.ts';
import { HARD_FRAME_CAP } from './framing.ts';

// ── la métadonnée host-form (épinglée au hash du script — STATIQUE, jamais runtime) ─────

export interface WireMeta {
  readonly required?: boolean;
  readonly wireKey?: string; // clé de fil si ≠ nom du champ (renommage §4.4)
  readonly positional?: boolean; // record lu d'un ARRAY positionnel (§4.4)
  readonly stringCapBytes?: number; // cap A12 d'une feuille string (défaut DEFAULT_STRING_CAP)
  readonly rawCapBytes?: number; // cap d'une feuille vec<u8> lue en bloc (Raw §4.4)
  readonly fields?: Readonly<Record<string, WireMeta>>; // sous-métas par champ (récursif)
}

export interface WireSchema {
  readonly kind: Kind;
  readonly meta?: WireMeta;
  /** Fenêtre de versions `accepts` (§4.4/§2.3) — const host-form ; CONSOMMÉE au connect
   * par la session (N11 : hors-fenêtre ⇒ bras SchemaMismatch), inerte au décodage. */
  readonly accepts?: { readonly lo: number; readonly hi: number };
}

export const DEFAULT_STRING_CAP = 64 * 1024; // A12 : une feuille string non-annotée reste bornée
export const DEFAULT_RAW_CAP = HARD_FRAME_CAP; // un Raw plein-cadre est légal (payload opaque)

/** Assainit un cap DÉCLARÉ (host-form) : entier, ≥ 1, ≤ plafond dur (nit r6 — fail-closed). */
export function sanitizeCap(cap: number | undefined, dflt: number): number {
  if (cap === undefined || Number.isNaN(cap) || cap < 1) return cap === undefined ? dflt : 1;
  return cap > HARD_FRAME_CAP ? HARD_FRAME_CAP : Math.floor(cap);
}

// ── valeurs décodées ────────────────────────────────────────────────────────────────────

/** na = null ; string/raw pré-promotion = ByteView ; POST-promotion une feuille string/raw
 * devient Uint8Array possédée (la string JS naît à la consommation — wireString) ; decimal
 * = Dec (A11, jamais un f64). */
export type WireValue =
  | null
  | number
  | boolean
  | string
  | ByteView
  | Uint8Array
  | Dec
  | readonly WireValue[]
  | { readonly [field: string]: WireValue };

export const isDec = (v: WireValue): v is Dec =>
  typeof v === 'object' && v !== null && 'unscaled' in v && typeof (v as Dec).unscaled === 'bigint';
// r2-F-1 : le duck-typing r1 restait falsifiable POST-promotion ({buf:Uint8Array,off,src,
// gen} est la sortie légitime de promoteValue sur un record de données !) — l'identité de
// vue est désormais la MARQUE Symbol posée à la source (bytes.VIEW_BRAND, indécodable du
// fil, préservée par spread) : infalsifiable par construction, promotion idempotente.
export const isView = (v: WireValue): v is ByteView => isByteView(v);

/** Diagnostic NON-fatal (feuille tolérée → na + compte, §4.1/§8.3 decodeErrors). BORNÉ. */
export interface WireDiag { readonly path: string; readonly reason: string }
export const MAX_DIAGS = 64;

export type DecodeResult =
  | { readonly ok: WireValue; readonly diags: readonly WireDiag[]; readonly diagsDropped: number }
  | { readonly err: { readonly field: string; readonly reason: string }; readonly diags: readonly WireDiag[]; readonly diagsDropped: number }; // → Recv.DecodeError (§2.2)

// ── validation du schéma (au hash — une fois, jamais par-frame) ─────────────────────────

const LEAF_OK = new Set(['dim', 'num', 'ratio', 'osc', 'signal', 'dir', 'string', 'lit', 'quantity', 'depth']);

/** Le set CLOS des value-codecs (§4.4) — SSOT du câblage codec↔kind : consommé par la
 * porte au hash ci-dessous, ré-exporté par codec.ts (le catalogue, qui en dépend déjà) ;
 * s'élargit par ÉTAPE nommée (N4 Csv/Tsv/Url ; N5 Cbor/MsgPack — cibles récursives
 * PLEINES comme Json, aucune porte de forme dédiée ; N6 XmlFeed), jamais dynamiquement
 * (A12 : pas de decode(motifRuntime)). */
export type ValueCodecKind = 'Json' | 'Utf8' | 'Raw' | 'Csv' | 'Tsv' | 'Url' | 'Cbor' | 'MsgPack' | 'XmlFeed';

/** Valide kind ⊗ meta — TOTAL, liste de raisons (vide = valide). Règles :
 * positional/fields/wireKey n'ont de sens que sur/dans un record ; wireKeys uniques par
 * niveau ; les kinds hors-fil (clock/ui/codec/sink/opaque/top/bot) sont REFUSÉS en cible
 * (§4.1 : un codec projette des OCTETS dans un kind de DONNÉES).
 * r4-F1 : `codec` optionnel CONFRONTE codec↔kind (« le codec atteste que les octets se
 * projettent dans CE kind ») : Utf8 exige une cible `string` ; Raw une cible `vec` d'octets
 * (le cardinal n EST la borne §4.1). Sans cette porte, un mismatch câblé host-side (N15)
 * traversait en silence. N4 : Csv/Tsv exigent vec(record{feuilles…}, N) — CSV est PLAT ;
 * Url exige la forme canonique record{scheme|host|port|path|query|fragment} (§4.4 l.168,
 * sous-ensemble projeté légal §4.1) SANS meta wireKey/positional (inopérantes sous Url —
 * le parseur remplit par composante canonique, jamais par clé de fil : les laisser
 * silencieusement inertes est la classe r6-F-B, refusées au hash). */
export function validateWireSchema(s: WireSchema, codec?: ValueCodecKind): string[] {
  const out: string[] = [];
  if (codec === 'Utf8' && s.kind.k !== 'string') out.push(`$ : le codec Utf8 exige une cible string (reçu ${showKind(s.kind)})`);
  if (codec === 'Raw' && (s.kind.k !== 'vec' || s.kind.el.k !== 'num')) {
    // r5-F4 : « vec<u8>[N] » (§4.4) — el DOIT être num (byte-like) : c'est aussi ce qui
    // fait coïncider les deux sémantiques de n (octets Raw ≡ éléments Json ssi 1 él. = 1 octet).
    out.push(`$ : le codec Raw exige une cible vec(num, N) — octets bruts (reçu ${showKind(s.kind)})`);
  }
  if (codec === 'Csv' || codec === 'Tsv') {
    if (s.kind.k !== 'vec' || s.kind.el.k !== 'record') {
      out.push(`$ : le codec ${codec} exige une cible vec(record{…}, N) — lignes × colonnes (§4.4)`);
    } else {
      // r6-F1 : une ligne 0-colonne n'a AUCUNE forme de fil (0 octet → ligne vide SAUTÉE au
      // re-décodage — la classe zéro-octet r4/r5) : ≥ 1 colonne, miroir du « ≥ 1 champ » Form.
      if (s.kind.el.fields.length === 0) out.push(`$.[] : record de colonnes VIDE — ${codec} exige ≥ 1 colonne (une ligne 0-colonne n'a aucune forme de fil)`);
      for (const f of s.kind.el.fields) {
        if (!LEAF_OK.has(f.kind.k)) out.push(`$.[].${f.name} : colonne ${codec} non-feuille (${showKind(f.kind)}) — CSV est PLAT`);
      }
    }
  }
  if (codec === 'Url') urlShape(s.kind, s.meta, out);
  if (codec === 'XmlFeed') { // N6 : tête de feed (record) ou items (vec(record)), FEUILLES
    const el = s.kind.k === 'vec' && s.kind.el.k === 'record' ? s.kind.el
      : s.kind.k === 'record' ? s.kind : null;
    if (el === null) out.push(`$ : le codec XmlFeed exige record{…} (tête de feed) ou vec(record{…}, N) (items) — §4.4`);
    else {
      if (el.fields.length === 0) out.push(`$ : record de champs VIDE — XmlFeed exige ≥ 1 champ (classe r6-F1)`);
      for (const f of el.fields) {
        if (!LEAF_OK.has(f.kind.k)) out.push(`$.${s.kind.k === 'vec' ? '[].' : ''}${f.name} : champ XmlFeed non-feuille (${showKind(f.kind)}) — le feed est PLAT`);
      }
    }
  }
  walk(s.kind, s.meta, '$', out);
  if (s.accepts && !(Number.isInteger(s.accepts.lo) && Number.isInteger(s.accepts.hi) && s.accepts.lo <= s.accepts.hi)) {
    out.push(`$ : fenêtre accepts invalide (lo ≤ hi entiers requis)`);
  }
  return out;
}

function walk(k: Kind, m: WireMeta | undefined, path: string, out: string[]): void {
  switch (k.k) {
    case 'record': {
      const names = new Set(k.fields.map((f) => f.name));
      const wireKeys = new Set<string>();
      for (const f of k.fields) {
        // r6-F-A : `__proto__` en nom de champ/ctor = la seule clé-ACCESSEUR d'Object.prototype
        // — l'assigner POLLUE le prototype de la valeur livrée (fil-contrôlé), la lire à
        // l'encode FABRIQUE un champ jamais écrit. Refusé au hash (+ défense au compile).
        if (f.name === '__proto__') out.push(`${path} : nom de champ « __proto__ » interdit (accesseur prototype)`);
        const fm = m?.fields?.[f.name];
        const key = fm?.wireKey ?? f.name;
        if (wireKeys.has(key)) out.push(`${path}.${f.name} : wireKey « ${key} » dupliquée à ce niveau`);
        // r1-F4 + r2-F-3 : l'appariement est byte-à-byte ASCII et l'ENCODE émet les
        // keyBytes BRUTS — refusés AU HASH : non-ASCII (inappariable), quote/backslash/
        // contrôles (l'émission brute produirait du JSON invalide ou une clé divergente).
        for (let i = 0; i < key.length; i++) {
          const c = key.charCodeAt(i);
          if (c >= 0x80 || c === 0x22 || c === 0x5c || c < 0x20) {
            out.push(`${path}.${f.name} : wireKey « ${key} » illégale (ASCII imprimable sans " ni \\ requis — émission brute)`);
            break;
          }
        }
        wireKeys.add(key);
        walk(f.kind, fm, `${path}.${f.name}`, out);
      }
      if (m?.fields) {
        for (const name of Object.keys(m.fields)) {
          if (!names.has(name)) out.push(`${path} : meta pour champ inconnu « ${name} »`);
        }
      }
      return;
    }
    case 'vec': {
      // r5-F1 : le cardinal devient une BORNE DE FIL — un n non-naturel (NaN/négatif/
      // fractionnaire) débriderait le canal (out.length >= NaN toujours faux) : refusé.
      if (!Number.isInteger(k.n) || k.n < 0) out.push(`${path} : cardinal de vec non-naturel (${k.n})`);
      // convention meta : la sous-méta d'élément vit sous la clé '[]' ; celle du payload i
      // d'un ctor de variant sous 'Ctor#i' (arbres clairsemés, épinglés au hash).
      // r6-F-B : les clés de méta INCONNUES à ce niveau sont refusées (une typo '0'/'el'
      // rendrait la borne A12 voulue silencieusement inerte — le record refuse déjà).
      if (m?.positional) out.push(`${path} : positional sur un vec (non-record)`);
      if (m?.fields) {
        for (const mk of Object.keys(m.fields)) {
          if (mk !== '[]') out.push(`${path} : meta pour clé inconnue « ${mk} » (seul '[]' est légal sur un vec)`);
        }
      }
      if (m?.fields?.['[]']?.required) out.push(`${path}[] : required sur un ÉLÉMENT de vec est inerte (la présence d'élément est structurelle)`);
      if (k.el.k === 'record' || k.el.k === 'variant' || k.el.k === 'vec' || LEAF_OK.has(k.el.k)) {
        walk(k.el, m?.fields?.['[]'], `${path}[]`, out);
        return;
      }
      out.push(`${path} : élément de vec indécodable (${showKind(k.el)})`);
      return;
    }
    case 'variant': {
      if (m?.positional) out.push(`${path} : positional sur un variant (non-record)`);
      // r8-F1 : 0 ctors = canal structurellement MORT (le patron osc-sans-fini r6-F-C) ;
      // ctors DUPLIQUÉS = 2ᵉ bras inatteignable au décode + encode refusé (split silencieux
      // — le tag EST la clé de fil : même règle que la wireKey dupliquée du record).
      if (k.ctors.length === 0) out.push(`${path} : variant sans ctor (canal mort)`);
      const seenCtors = new Set<string>();
      const legal = new Set<string>();
      for (const c of k.ctors) {
        if (seenCtors.has(c.name)) out.push(`${path} : ctor « ${c.name} » dupliqué (bras inatteignable)`);
        seenCtors.add(c.name);
        if (c.name === '__proto__') out.push(`${path} : nom de ctor « __proto__ » interdit`); // r6-F-A
        for (let i = 0; i < c.name.length; i++) {
          if (c.name.charCodeAt(i) >= 0x80) { out.push(`${path}.${c.name} : nom de ctor non-ASCII (tag de fil byte-à-byte)`); break; }
        }
        c.payload.forEach((p, i) => {
          legal.add(`${c.name}#${i}`);
          if (m?.fields?.[`${c.name}#${i}`]?.required) out.push(`${path}.${c.name}#${i} : required sur une CHARGE de variant est inerte (l'arité est structurelle)`);
          walk(p, m?.fields?.[`${c.name}#${i}`], `${path}.${c.name}#${i}`, out);
        });
      }
      if (m?.fields) { // r6-F-B : typo de clé ('More#7', 'Mor#0') = méta silencieusement inerte
        for (const mk of Object.keys(m.fields)) {
          if (!legal.has(mk)) out.push(`${path} : meta pour clé inconnue « ${mk} » (forme légale : Ctor#i d'un ctor existant)`);
        }
      }
      return;
    }
    case 'osc': {
      // r5-F1 + r6-F-C : un domaine inversé/NaN OU sans aucun fini ([-∞,-∞], [+∞,+∞]) =
      // canal structurellement MORT (tout décode na, tout encode encErr) — refusé au hash.
      if (Number.isNaN(k.lo) || Number.isNaN(k.hi) || k.lo > k.hi || k.lo === Infinity || k.hi === -Infinity) {
        out.push(`${path} : domaine osc invalide/mort [${k.lo},${k.hi}]`);
      }
      if (m?.positional) out.push(`${path} : positional sur un non-record`);
      if (m?.fields) out.push(`${path} : meta.fields sur une feuille`);
      return;
    }
    default: {
      // r7-F1 : les paramètres DECIMAL sont la dernière repr non-assainie — un scale 2.5
      // traversait le hash puis THROWait au fast-path (POW10[0.5] → BigInt(NaN)) ; un scale
      // négatif livrait un Dec hors-domaine A11 que toStringDec ré-émettait en JSON
      // malformé (« 1. »). Bornes = celles d'okScale/A11 : entiers 0..38.
      if ((k.k === 'dim' || k.k === 'lit') && k.repr.r === 'decimal') {
        const { scale, precision } = k.repr;
        if (!Number.isInteger(scale) || scale < 0 || scale > 38) out.push(`${path} : scale decimal hors domaine A11 (${scale})`);
        if (precision !== null && (!Number.isInteger(precision) || precision < 0 || precision > 38)) {
          out.push(`${path} : precision decimal hors domaine A11 (${precision})`);
        }
      }
      if (!LEAF_OK.has(k.k)) {
        out.push(`${path} : kind hors-fil (${showKind(k)}) — un codec ne projette que des DONNÉES (§4.1)`);
      }
      if (m?.positional) out.push(`${path} : positional sur un non-record`);
      if (m?.fields) out.push(`${path} : meta.fields sur une feuille`); // record/vec/variant ont leurs cases
      return;
    }
  }
}

/** N4 — forme canonique Url (§4.4 l.168) : record dont CHAQUE champ déclaré est l'une des
 * six composantes, à la forme exacte (projection sur un sous-ensemble légale, §4.1) ;
 * champ hors-canon refusé. Meta wireKey/positional refusées à TOUT niveau (inopérantes). */
function urlShape(k: Kind, m: WireMeta | undefined, out: string[]): void {
  if (k.k !== 'record') {
    out.push(`$ : le codec Url exige une cible record (composantes canoniques §4.4 — reçu ${showKind(k)})`);
    return;
  }
  for (const f of k.fields) {
    switch (f.name) {
      case 'scheme': case 'host': case 'fragment':
        if (f.kind.k !== 'string') out.push(`$.${f.name} : string exigée (forme canonique Url)`);
        break;
      case 'port':
        if (f.kind.k !== 'num') out.push(`$.port : num exigé (forme canonique Url)`);
        break;
      case 'path':
        if (f.kind.k !== 'vec' || f.kind.el.k !== 'string') out.push(`$.path : vec(string, S) exigé (forme canonique Url)`);
        break;
      case 'query': {
        const el = f.kind.k === 'vec' ? f.kind.el : null;
        const ok = el !== null && el.k === 'record' && el.fields.length === 2
          && el.fields.every((g) => (g.name === 'k' || g.name === 'v') && g.kind.k === 'string')
          && el.fields[0].name !== el.fields[1].name;
        if (!ok) out.push(`$.query : vec(record{ k: string ; v: string }, Q) exigé (forme canonique Url)`);
        break;
      }
      default:
        out.push(`$.${f.name} : champ hors forme canonique Url (scheme|host|port|path|query|fragment)`);
    }
  }
  urlMetaInert(m, '$', out);
}

/** r6-F-B fail-closed : une méta silencieusement inerte est refusée — sous Url, wireKey et
 * positional ne pilotent RIEN (le parseur remplit par composante canonique). */
function urlMetaInert(m: WireMeta | undefined, path: string, out: string[]): void {
  if (m === undefined) return;
  if (m.wireKey !== undefined) out.push(`${path} : wireKey inopérante sous le codec Url`);
  if (m.positional) out.push(`${path} : positional inopérant sous le codec Url`);
  if (m.fields) {
    for (const [k2, v2] of Object.entries(m.fields)) urlMetaInert(v2, `${path}.${k2}`, out);
  }
}

// ── promotion (§4.2 : « une feuille qui survit au tick est promue hors-arène ») ─────────

/** Copie possédée PROFONDE de toute vue restante — à appeler au bord de livraison (le msg
 * entre dans un Model / un état de scan / un checkpoint). Une vue PÉRIMÉE rencontrée ici
 * est un bug d'appelant (promotion après le tick) : elle devient na + le compte `stale`
 * l'expose — total, jamais un throw, jamais des octets recyclés. */
export function promoteValue(v: WireValue): { value: WireValue; stale: number } {
  let stale = 0;
  const go = (x: WireValue): WireValue => {
    if (x === null || typeof x !== 'object') return x;
    if (x instanceof Uint8Array) return x; // déjà possédée
    if (isDec(x)) return x;
    if (isView(x)) {
      if (!isFresh(x)) { stale++; return null; }
      // une vue de feuille string a déjà été validée UTF-8 au décodage ; on possède les
      // OCTETS (la forme string naît à la consommation — wireString) : copie unique.
      const owned = promote(x);
      return owned === null ? (stale++, null) : owned as unknown as WireValue;
    }
    if (Array.isArray(x)) return (x as readonly WireValue[]).map(go);
    const out: Record<string, WireValue> = {};
    for (const [k2, v2] of Object.entries(x as Record<string, WireValue>)) {
      if (k2 === '__proto__') Object.defineProperty(out, k2, { value: go(v2), enumerable: true, writable: true, configurable: true });
      else out[k2] = go(v2); // r6-F-A défense : jamais l'accesseur prototype
    }
    return out;
  };
  const value = go(v);
  return { value, stale };
}

/** Lit une feuille string décodée : string déjà promue, vue fraîche (décodée UTF-8-valide
 * au scan — le décode ici ne peut échouer que sur péremption), ou Uint8Array promue. */
export function wireString(v: WireValue): string | null {
  if (typeof v === 'string') return v;
  if (v !== null && typeof v === 'object' && isView(v)) return viewUtf8(v);
  if (v instanceof Uint8Array) {
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(v); } catch { return null; }
  }
  return null;
}
