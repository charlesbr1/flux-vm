// src/flux/net/bytes.ts — N2 flux-net : vues d'octets ZÉRO-COPIE générationnées + promotion.
//
// La discipline A12 du plan net (DESIGN-flux-net.md §4.2) transposée à l'hôte TS : chaque
// frame reçue est décodée « dans l'arène par-tick » — ici, l'arène est le TAMPON DE LA FRAME
// elle-même (le chunk du transport, ou le carry du framer), et une feuille string/raw décodée
// est d'abord une VUE (offset+longueur) dans ce tampon, jamais une copie. Une vue qui doit
// SURVIVRE au tick (entrer dans un Model, un état de scan, un checkpoint) est PROMUE —
// copiée dans une mémoire possédée — sinon elle MEURT au tick suivant.
//
// Le danger exact de ce schéma est la vue pendante (« jamais laissée comme vue dans une
// arène réinitialisée », §4.2) : on le rend STRUCTURELLEMENT détectable en générationnant
// chaque vue — le patron ABA du slotmap (app-plane §5b, src/layout/slotmap.ts : un handle
// {slot,gen} périmé lit la tombstone, jamais le nouveau venu). Une `ByteView` porte le `gen`
// de son émetteur (`GenSource`) ; `isFresh` dit si elle est encore lisible ; toute lecture
// (utf8, copie) rend `null` sur une vue périmée — TOTAL, jamais un throw, jamais une lecture
// d'octets recyclés qui casserait le rejeu bit-à-bit.
//
// Déterminisme (I7-minded) : aucune horloge, aucun aléa ; l'UTF-8 est décodé en mode FATAL
// (octets invalides → null, jamais U+FFFD silencieux — table codecs §4.4 : « octets
// invalides→na ») ; la troncature à cap est à FRONTIÈRE DE SCALAIRE (A12).

/** MARQUE de vue (N3-r2 F-1) : le duck-typing ({buf,off,src,gen}) est RE-falsifiable par
 * le fil — un record de données promu porte exactement ces champs avec buf Uint8Array.
 * Un Symbol module-privé est INDÉCODABLE (le décodage ne produit que des clés string) et
 * survit au spread ({...v}) : l'identité de vue devient infalsifiable, SSOT ici. */
export const VIEW_BRAND: unique symbol = Symbol('flux-net.ByteView');

/** Vue zéro-copie dans le tampon d'un tick : [off, off+len) de `buf`, valide tant que
 * l'émetteur n'a pas ouvert le tick suivant (`gen`). */
export interface ByteView {
  readonly [VIEW_BRAND]: true;
  readonly buf: Uint8Array;
  readonly off: number;
  readonly len: number;
  readonly gen: number;
  readonly src: GenSource;
}

/** L'unique test d'identité de vue (consommé par schema.isView & co). */
export const isByteView = (v: unknown): v is ByteView =>
  typeof v === 'object' && v !== null && (v as { [VIEW_BRAND]?: true })[VIEW_BRAND] === true;

/** L'émetteur générationné (un framer, une arène) : `gen` avance à chaque tick. */
export interface GenSource { readonly gen: number }

/** Fabrique une vue au tick COURANT de `src`. RÉSERVÉ AUX ÉMETTEURS (framers, arènes) —
 * revue N2-r1 F3 : un consommateur qui re-fabrique une vue depuis les champs d'une vue
 * périmée (`emitView(v.src, v.buf, …)`) la RESSUSCITE au gen courant et lit des octets
 * recyclés. Côté consommateur, l'UNIQUE dérivation légale est `subView` (qui préserve la
 * génération d'origine) ; la promotion est la seule façon de faire survivre des octets. */
export function emitView(src: GenSource, buf: Uint8Array, off: number, len: number): ByteView {
  return { [VIEW_BRAND]: true, buf, off, len, gen: src.gen, src };
}

/** La vue est-elle encore du tick courant de son émetteur ? */
export const isFresh = (v: ByteView): boolean => v.src.gen === v.gen;

/** PROMOTION (§4.2) : copie possédée des octets — la seule façon légale de faire survivre
 * une feuille au tick. Vue périmée → null (l'arène a été réinitialisée : les octets ne sont
 * plus ceux du tick d'émission — les rendre serait un rejeu non-déterministe). */
export function promote(v: ByteView): Uint8Array | null {
  if (!isFresh(v)) return null;
  return v.buf.slice(v.off, v.off + v.len);
}

// ignoreBOM:true — le décodeur générique est FIDÈLE : U+FEFF est un scalaire comme un autre,
// où qu'il soit (revue N2-r1 F2 : stripper par-VUE fait diverger viewUtf8 de viewEqAscii sur
// une clé `\uFEFFprice`, et efface un FEFF de DONNÉE d'une feuille JSON — RFC 8259 §8.1 ne
// tolère le BOM qu'en tête de TEXTE). La tolérance BOM est un acte de niveau DOCUMENT :
// `stripLeadingBom` ci-dessous, appliqué par les codecs en tête de trame (N3 Json/Utf8/Csv).
const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Retire un BOM UTF-8 (EF BB BF) en TÊTE de la vue — l'acte de tolérance de niveau
 * DOCUMENT (tête de trame/texte, jamais par-feuille) ; ailleurs U+FEFF est préservé. */
export function stripLeadingBom(v: ByteView): ByteView {
  if (!isFresh(v)) return v; // r2-F1 : LIRE les octets d'une vue périmée biaiserait la MÉTADONNÉE
  if (v.len >= 3 && v.buf[v.off] === 0xef && v.buf[v.off + 1] === 0xbb && v.buf[v.off + 2] === 0xbf) {
    return subView(v, 3, v.len - 3);
  }
  return v;
}

/** Décode la vue en string UTF-8 (une string JS est possédée par nature ⇒ ceci EST une
 * promotion). FIDÈLE : U+FEFF préservé où qu'il soit (tolérance BOM = stripLeadingBom, acte
 * document). Octets invalides (séquence malformée, overlong, surrogate CESU) → null ;
 * vue périmée → null. `capBytes` optionnel : tronque à ≤ capBytes octets, reculé à la
 * FRONTIÈRE DE SCALAIRE UTF-8 la plus proche (A12 — jamais un scalaire coupé en deux). */
export function viewUtf8(v: ByteView, capBytes?: number): string | null {
  if (!isFresh(v)) return null;
  let len = v.len;
  if (capBytes !== undefined && capBytes < len) {
    len = scalarBoundary(v.buf, v.off, capBytes < 0 ? 0 : capBytes);
  }
  try {
    return UTF8_FATAL.decode(v.buf.subarray(v.off, v.off + len));
  } catch {
    return null; // séquence invalide → na (§4.4), jamais U+FFFD muet
  }
}

/** La queue tronquée [lead, lead+1+back) est-elle le PRÉFIXE d'un scalaire UTF-8 valide
 * (table WHATWG des 2ᵉ octets) ? r4-F1 : n'éjecter QUE dans ce cas — éjecter une queue
 * JAMAIS-valide (lead C0/C1/F5+, ou 2ᵉ octet hors plage : ED A0 surrogate, E0 80 overlong,
 * F0 80 overlong, F4 90 hors-Unicode) blanchirait de la corruption SITUÉE DANS le préfixe
 * demandé — le verdict redeviendrait cap-dépendant (la classe r3/r4, fermée ici en entier).
 * `c1` = 2ᵉ octet de la queue, ou -1 si la coupe tombe juste après le lead. */
function utf8PrefixPlausible(lead: number, c1: number): boolean {
  if (lead >= 0xc2 && lead <= 0xdf) return true; // 2-octets : c1 absent par construction (have=need sinon)
  if (lead === 0xe0) return c1 < 0 || (c1 >= 0xa0 && c1 <= 0xbf);
  if (lead === 0xed) return c1 < 0 || (c1 >= 0x80 && c1 <= 0x9f); // au-delà : moitié de surrogate
  if (lead >= 0xe1 && lead <= 0xef) return c1 < 0 || (c1 >= 0x80 && c1 <= 0xbf);
  if (lead === 0xf0) return c1 < 0 || (c1 >= 0x90 && c1 <= 0xbf);
  if (lead >= 0xf1 && lead <= 0xf3) return c1 < 0 || (c1 >= 0x80 && c1 <= 0xbf);
  if (lead === 0xf4) return c1 < 0 || (c1 >= 0x80 && c1 <= 0x8f); // au-delà : > U+10FFFF
  return false; // C0/C1 (overlong), F5..FF (hors Unicode) : jamais un lead valide
}

/** Recule `len` jusqu'à la frontière de scalaire UTF-8 : si buf[off+len] est un octet de
 * CONTINUATION (10xxxxxx), le scalaire à cheval est retiré en entier (≤ 3 reculs) — mais
 * SEULEMENT si la queue est un préfixe PLAUSIBLE de scalaire valide (utf8PrefixPlausible) ;
 * toute queue jamais-valide est GARDÉE pour que le décodeur fatal rende null (r3-F2/r4-F1 :
 * l'invariant est « octets invalides DANS le préfixe demandé ⇒ null à tout cap »). */
export function scalarBoundary(buf: Uint8Array, off: number, len: number): number {
  if (len <= 0) return 0;
  let end = off + len;
  // r5-F1 : AUCUN early-return sur l'octet d'APRÈS la coupe — il est HORS du préfixe demandé
  // et le consulter rendait le verdict NON-LOCAL (F0 90|C0… jugé null vs F0 90|80… jugé '' :
  // même préfixe, verdicts opposés sur un octet extérieur). Le walk-back ci-dessous lit
  // EXCLUSIVEMENT des octets ≤ la coupe et couvre seul le cas « déjà sur frontière »
  // (scalaire complet ⇒ have ≥ need ⇒ len) — l'early-return n'avait aucun autre effet
  // sémantique que le mauvais (prouvé par mutant if(false) : 23/23 verts + doctrine tenue).
  let back = 0;
  while (back < 3 && end - 1 - back >= off && (buf[end - 1 - back] & 0xc0) === 0x80) back++;
  const lead = end - 1 - back;
  // que des continuations (séquence invalide) : GARDER les octets (r3-F2) — le fatal juge.
  if (lead < off) return len;
  const b = buf[lead];
  const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
  const have = back + 1;
  if (have >= need) return len; // la coupe coïncide avec une fin de scalaire
  // queue incomplète : éjectée SEULEMENT si véritablement tronquée-valide (r4-F1)
  return utf8PrefixPlausible(b, back >= 1 ? buf[lead + 1] : -1) ? lead - off : len;
}

/** Égalité octets-à-octets d'une vue avec un littéral ASCII (clé JSON, nom de champ). */
export function viewEqAscii(v: ByteView, s: string): boolean {
  if (!isFresh(v) || v.len !== s.length) return false;
  for (let i = 0; i < v.len; i++) if (v.buf[v.off + i] !== s.charCodeAt(i)) return false;
  return true;
}

/** Sous-vue [from, from+len) RELATIVE à `v` — même tampon, même génération, zéro copie. */
export function subView(v: ByteView, from: number, len: number): ByteView {
  const f = from < 0 ? 0 : from > v.len ? v.len : from;
  const l = len < 0 ? 0 : f + len > v.len ? v.len - f : len;
  return { [VIEW_BRAND]: true, buf: v.buf, off: v.off + f, len: l, gen: v.gen, src: v.src };
}
