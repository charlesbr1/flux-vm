// src/flux/net/codec-xmlfeed.ts — N6 flux-net : le value-codec `XmlFeed` (RSS/Atom, §4.4).
//
// « SOUS-ENSEMBLE XML CIBLÉ : item/entry/title/link/pubDate/content → record ; pubDate →
// time via parseTime épinglé (A10) ; AUCUN XPath, AUCUNE entité externe, AUCUNE DTD »
// (§4.4 l.165). La liste l.165 est le CAS D'USAGE, pas un binding codé en dur : la liaison
// est le QNAME INTÉGRAL d'élément enfant = wireKey ?? nom de champ (« le kind EST le
// schéma » §4.1 — les préfixes font partie de la clé, ex. wireKey 'content:encoded' ;
// AUCUN traitement d'espace de noms, subset documenté).
//
// CIBLES (gate au hash, défense compile mort-sûre) :
//   • `vec(record{feuilles…}, N)` — LES ITEMS : chemins FIXES rss>channel>item (RSS 2.0)
//     et feed>entry (Atom), jamais un XPath ; items > n → na + drain (doctrine vec Json —
//     PAS la troncature Csv, aucune clause spec ici) ;
//   • `record{feuilles…}` — LA TÊTE de feed : les enfants directs de channel/feed
//     (title/link/pubDate du canal), les item/entry y sont des enfants inconnus (sautés).
//
// FEUILLES (les entonnoirs de csv — classifyLeaf/LeafSpec, foyer N4) : time → parseTimeText
// (routine épinglée N6, ISO→RFC-822) ; string → texte de l'élément (entités : les 5
// nommées &amp;&lt;&gt;&quot;&apos; + numériques &#N;/&#xH; BORNÉES, scalaires valides
// seulement ; CDATA ; caps A12 en octets de sortie, troncature à frontière de scalaire) ;
// num-famille → token strict RFC 8259. Pour les feuilles NON-string, le texte est TRIMÉ
// aux bords (le pretty-printing XML entoure ‹pubDate› de blancs — documenté) ; une string
// reste VERBATIM (fidélité). Élément lié VIDE avec attribut `href` → le texte EST le href
// (l'idiome Atom <link href="…"/> — le SEUL attribut lu du subset). Élément lié DUPLIQUÉ →
// dernier-gagne (miroir Json). CONTENU MIXTE dans une feuille liée (un élément enfant DANS
// <title>) → champ na + diag (hors subset — le type=html d'Atom voyage ÉCHAPPÉ, lui passe).
//
// CONTENU vs STRUCTUREL (doctrine N3/N4) :
//   CONTENU (composante na + diag, la trame survit) : <!DOCTYPE (vecteur d'entités —
//   JAMAIS parsé) → racine na ; déclaration <?xml encoding≠UTF-8?> → racine na ; racine ni
//   rss ni feed → racine na ; entité inconnue/numérique hors-scalaire → champ na ; contenu
//   mixte dans une feuille → champ na ; time/num pourri → champ na ;
//   STRUCTUREL (DecodeError) : tag jamais fermé / fermeture dépareillée / attribut sans
//   quote / CDATA-commentaire-PI non terminés / '<' orphelin — le DOCUMENT est cassé,
//   aucune fin d'élément n'est décidable (miroir « string non terminée ») ; vue périmée ;
//   schéma hors-porte (câblage) ; required §189 (champ lié absent de l'item/na).
//
// SAUT : sous-arbres inconnus sautés ITÉRATIVEMENT (compteur de profondeur, cap 512 —
// miroir SKIP_DEPTH_CAP), PI/commentaires/CDATA sautés structurellement — O(len) STRICT.
//
// ENCODE : encErr DOCUMENTÉ — « XmlFeed : codec d'ENTRÉE » (un feed RSS/Atom se LIT ; le
// précédent INVERSE de Form §4.4, encode-only). JAMAIS une émission lossy : refus loud.

import { parseTimeText, MAX_TIME_TEXT } from '../lang/time.ts';
import { parseDec, rescale } from '../lang/decimal.ts';
import { type ByteView, isFresh, scalarBoundary } from './bytes.ts';
import {
  type WireSchema, type WireValue, type WireDiag, type DecodeResult,
  sanitizeCap, DEFAULT_STRING_CAP, MAX_DIAGS,
} from './schema.ts';
import type { EncodeResult } from './codec-json.ts';
import { classifyLeaf, CTag, type LeafSpec } from './codec-csv.ts';

// ── compilation (une fois par WireSchema — WeakMap par identité, mine r4-(a)) ───────────

interface XCol extends LeafSpec {
  readonly name: string;
  readonly protoTrap: boolean;
  readonly seg: string;
  readonly keyBytes: Uint8Array; // QName intégral (wireKey ?? nom)
  readonly stringCap: number;
  readonly required: boolean;
  readonly isString: boolean;
  readonly isTime: boolean;
}

interface CXml {
  readonly items: boolean; // true = vec(record) (les items) ; false = record (tête de feed)
  readonly cols: XCol[];
  readonly n: number; // cardinal du vec (assaini r5-F1)
  readonly rootRequired: boolean;
  readonly bigSeen: Uint8Array | null;
}

const ENC = new TextEncoder();
const COMPILED = new WeakMap<WireSchema, CXml>();

function compile(schema: WireSchema): CXml | null {
  const hit = COMPILED.get(schema);
  if (hit !== undefined) return hit;
  const k = schema.kind;
  let items: boolean;
  let rec: Extract<typeof k, { k: 'record' }> | null = null;
  let n = 0;
  let em = schema.meta;
  if (k.k === 'vec' && k.el.k === 'record') {
    items = true;
    rec = k.el as Extract<typeof k, { k: 'record' }>;
    n = Number.isInteger(k.n) && k.n >= 0 ? k.n : 0;
    em = schema.meta?.fields?.['[]'];
  } else if (k.k === 'record') {
    items = false;
    rec = k as Extract<typeof k, { k: 'record' }>;
  } else return null;
  if (rec.fields.length === 0) return null; // classe r6-F1 : 0 champ = aucune forme
  const cols = rec.fields.map((f): XCol => {
    const fm = em?.fields?.[f.name];
    const key = fm?.wireKey ?? f.name;
    const spec = classifyLeaf(f.kind);
    return {
      ...spec,
      name: f.name,
      protoTrap: f.name === '__proto__',
      seg: '.' + f.name,
      keyBytes: ENC.encode(key),
      stringCap: sanitizeCap(fm?.stringCapBytes, DEFAULT_STRING_CAP),
      required: fm?.required === true,
      isString: f.kind.k === 'string',
      isTime: spec.tag === CTag.Time, // r5-F1 : la SSOT classifyLeaf (précédence décimale incluse) — jamais un recalcul divergent
    };
  });
  const cc: CXml = {
    items, cols, n,
    rootRequired: schema.meta?.required === true,
    bigSeen: cols.length > 32 ? new Uint8Array(cols.length) : null,
  };
  COMPILED.set(schema, cc);
  return cc;
}

// ── état de décodage (aplati — patron texte N3/N4) ──────────────────────────────────────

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

const isWs = (b: number): boolean => b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d;
const isNameStart = (b: number): boolean =>
  (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || b === 0x5f || b === 0x3a || b >= 0x80;
const isNameChar = (b: number): boolean =>
  isNameStart(b) || (b >= 0x30 && b <= 0x39) || b === 0x2d || b === 0x2e;

function skipWs(d: D): void {
  while (d.pos < d.end && isWs(d.buf[d.pos])) d.pos++;
}

// ── lexèmes de balise (module-locales — zéro alloc) ─────────────────────────────────────
//
// readTagOpen pose : tagFrom/tagTo (le QName), tagSelfClose, tagHrefFrom/To (l'attribut
// href s'il existe — le SEUL lu du subset ; -1 sinon). Les autres attributs sont scannés
// structurellement (quotes obligatoires — sans quote = STRUCTUREL).

let tagFrom = 0, tagTo = 0;
let tagSelfClose = false;
let tagHrefFrom = -1, tagHrefTo = -1;

/** À d.pos sur '<' + nom : consomme la balise OUVRANTE complète. false = structurel. */
function readTagOpen(d: D): boolean {
  const { buf, end } = d;
  let p = d.pos + 1; // après '<'
  tagFrom = p;
  if (p >= end || !isNameStart(buf[p])) { fail(d, 'nom d\'élément attendu'); return false; }
  while (p < end && isNameChar(buf[p])) p++;
  tagTo = p;
  tagSelfClose = false;
  tagHrefFrom = -1;
  for (;;) {
    while (p < end && isWs(buf[p])) p++;
    if (p >= end) { fail(d, 'balise non terminée'); return false; }
    const b = buf[p];
    if (b === 0x3e) { d.pos = p + 1; return true; } // >
    if (b === 0x2f) { // '/>'
      if (p + 1 >= end || buf[p + 1] !== 0x3e) { fail(d, 'balise non terminée (/…)'); return false; }
      tagSelfClose = true;
      d.pos = p + 2;
      return true;
    }
    if (!isNameStart(b)) { fail(d, 'attribut malformé'); return false; }
    const aFrom = p;
    while (p < end && isNameChar(buf[p])) p++;
    const aTo = p;
    while (p < end && isWs(buf[p])) p++;
    if (p >= end || buf[p] !== 0x3d) { fail(d, 'attribut sans « = »'); return false; }
    p++;
    while (p < end && isWs(buf[p])) p++;
    if (p >= end || (buf[p] !== 0x22 && buf[p] !== 0x27)) { fail(d, 'valeur d\'attribut sans quote'); return false; }
    const q = buf[p];
    p++;
    const vFrom = p;
    while (p < end && buf[p] !== q) {
      if (buf[p] === 0x3c) { fail(d, '« < » nu dans une valeur d\'attribut'); return false; }
      p++;
    }
    if (p >= end) { fail(d, 'valeur d\'attribut non terminée'); return false; }
    // href (l'idiome Atom link) — QName EXACT 'href', insensible à rien (subset strict)
    if (aTo - aFrom === 4 && buf[aFrom] === 0x68 && buf[aFrom + 1] === 0x72 && buf[aFrom + 2] === 0x65 && buf[aFrom + 3] === 0x66) {
      tagHrefFrom = vFrom;
      tagHrefTo = p;
    }
    p++;
  }
}

/** À d.pos sur '</' : consomme la fermeture et vérifie le QName [from,to). */
function readTagClose(d: D, from: number, to: number): boolean {
  const { buf, end } = d;
  let p = d.pos + 2;
  const len = to - from;
  for (let i = 0; i < len; i++, p++) {
    if (p >= end || buf[p] !== buf[from + i]) { fail(d, 'fermeture dépareillée'); return false; }
  }
  while (p < end && isWs(buf[p])) p++;
  if (p >= end || buf[p] !== 0x3e) { fail(d, 'fermeture dépareillée'); return false; }
  d.pos = p + 1;
  return true;
}

/** Saute <!-- … --> / <![CDATA[ … ]]> / <? … ?> — d.pos sur '<'. 1 = sauté, 0 = pas un
 * spécial (d.pos inchangé), -1 = structurel. */
function skipSpecial(d: D): number {
  const { buf, end } = d;
  const p = d.pos;
  if (p + 1 >= end) return 0;
  if (buf[p + 1] === 0x3f) { // <? … ?>
    let q = p + 2;
    while (q + 1 < end && !(buf[q] === 0x3f && buf[q + 1] === 0x3e)) q++;
    if (q + 1 >= end) { fail(d, 'PI non terminée'); return -1; }
    d.pos = q + 2;
    return 1;
  }
  if (buf[p + 1] === 0x21) {
    if (p + 3 < end && buf[p + 2] === 0x2d && buf[p + 3] === 0x2d) { // <!--
      let q = p + 4;
      while (q + 2 < end && !(buf[q] === 0x2d && buf[q + 1] === 0x2d && buf[q + 2] === 0x3e)) q++;
      if (q + 2 >= end) { fail(d, 'commentaire non terminé'); return -1; }
      d.pos = q + 3;
      return 1;
    }
    if (p + 8 < end && buf[p + 2] === 0x5b && buf[p + 3] === 0x43 && buf[p + 4] === 0x44
      && buf[p + 5] === 0x41 && buf[p + 6] === 0x54 && buf[p + 7] === 0x41 && buf[p + 8] === 0x5b) { // <![CDATA[
      let q = p + 9;
      while (q + 2 < end && !(buf[q] === 0x5d && buf[q + 1] === 0x5d && buf[q + 2] === 0x3e)) q++;
      if (q + 2 >= end) { fail(d, 'CDATA non terminé'); return -1; }
      d.pos = q + 3;
      return 1;
    }
    return 0; // <!DOCTYPE et co : jugés par l'appelant
  }
  return 0;
}

/** Saute un SOUS-ARBRE complet dont la balise ouvrante vient d'être lue (non self-close).
 * Itératif, profondeur ≤ 512 (miroir SKIP_DEPTH_CAP). false = structurel. */
function skipSubtree(d: D): boolean {
  const { buf, end } = d;
  let depth = 1;
  while (depth > 0) {
    while (d.pos < end && buf[d.pos] !== 0x3c) d.pos++;
    if (d.pos >= end) { fail(d, 'fin de trame dans un sous-arbre sauté'); return false; }
    if (d.pos + 1 < end && buf[d.pos + 1] === 0x2f) { // '</…>'
      let p = d.pos + 2;
      while (p < end && buf[p] !== 0x3e) p++;
      if (p >= end) { fail(d, 'fermeture non terminée'); return false; }
      d.pos = p + 1;
      depth--;
      continue;
    }
    const sp = skipSpecial(d);
    if (sp === -1) return false;
    if (sp === 1) continue;
    if (d.pos + 1 < end && !isNameStart(buf[d.pos + 1])) { fail(d, '« < » orphelin'); return false; }
    if (!readTagOpen(d)) return false;
    if (!tagSelfClose) {
      depth++;
      if (depth > 512) { fail(d, 'imbrication > 512 dans du contenu sauté'); return false; }
    }
  }
  return true;
}

// ── texte d'élément : entités + CDATA + caps A12 ────────────────────────────────────────
//
// collectText lit le CONTENU d'un élément lié (après sa balise ouvrante) jusqu'à SA
// fermeture — texte + entités décodées + CDATA concaténés. Un élément ENFANT → contenu
// MIXTE (hors subset) : pose xtMixed, saute le sous-arbre, continue (le champ sera na).
// Rend la STRING décodée (cap A12 en octets de sortie, frontière de scalaire) ou null
// (structurel — fail posé). xtTruncated/xtBadEntity posés pour les diags de l'appelant.

let xtMixed = false;
let xtTruncated = false;
let xtBadEntity = false;

const scratchText: number[] = []; // octets UTF-8 de sortie (réutilisé — module scratch)

// r1-F2 : borne de MÉMOIRE d'accumulation. buildString/buildCell (scellés) capent PENDANT
// la collecte ; XmlFeed collectait O(trame) puis capait — ×16 d'amplification (number[]).
// capByte plafonne à xtCap+4 (max scalaire = 4 : la dernière frontière tient dans le slack),
// decodeScratch trime ensuite à xtCap sur frontière de scalaire (+ pose xtTruncated/diag).
let xtCap = DEFAULT_STRING_CAP;

function capByte(b: number): void {
  if (scratchText.length < xtCap + 4) scratchText.push(b);
}

// r1-F1' (durcissement d'observation) : un CONTRÔLE C0 nu (hors #x9/#xA/#xD) est illégal
// en XML 1.0 (production Char) et un risque d'injection NUL — refusé sur TOUS les chemins
// (brut, CDATA, href, entité numérique) → xtBadEntity (leaf na). r2-F1 : le critère de la
// voie ENTITÉ est EXACTEMENT celui de la voie BRUTE (contrôle C0 nu + surrogate) — pas la
// production Char pleine : les NON-CARACTÈRES (U+FFFE/FFFF/U+FDD0…) passent des DEUX côtés,
// comme dans les codecs scellés Json/Csv (aucun risque d'injection, cohérence entité↔brut).
const entityOk = (cp: number): boolean =>
  !(cp >= 0xd800 && cp <= 0xdfff) && !(cp < 0x20 && cp !== 0x09 && cp !== 0x0a && cp !== 0x0d);

function pushCp(cp: number): void {
  if (cp < 0x80) capByte(cp);
  else if (cp < 0x800) { capByte(0xc0 | (cp >> 6)); capByte(0x80 | (cp & 0x3f)); }
  else if (cp < 0x10000) { capByte(0xe0 | (cp >> 12)); capByte(0x80 | ((cp >> 6) & 0x3f)); capByte(0x80 | (cp & 0x3f)); }
  else { capByte(0xf0 | (cp >> 18)); capByte(0x80 | ((cp >> 12) & 0x3f)); capByte(0x80 | ((cp >> 6) & 0x3f)); capByte(0x80 | (cp & 0x3f)); }
}

/** Décode une entité à d.pos (sur '&') → cp poussé, ou xtBadEntity. false = structurel
 * (« & » jamais fermé avant '<'/fin — borne 12 octets, la plus longue légale = &#1114111;). */
function readEntity(d: D): boolean {
  const { buf, end } = d;
  const amp = d.pos;
  let p = amp + 1;
  const lim = Math.min(end, amp + 12);
  while (p < lim && buf[p] !== 0x3b && buf[p] !== 0x3c && buf[p] !== 0x26) p++;
  if (p >= lim || buf[p] !== 0x3b) { // pas de ';' à portée : contenu pourri (pas structurel —
    xtBadEntity = true; // le texte reste délimité par la balise) ; on avance d'un octet
    d.pos = amp + 1;
    return true;
  }
  const from = amp + 1;
  const len = p - from;
  let cp = -1;
  if (len >= 2 && buf[from] === 0x23) { // numérique
    let v = 0;
    let ok = true;
    if (buf[from + 1] === 0x78 || buf[from + 1] === 0x58) { // hex
      if (len < 3) ok = false;
      for (let i = from + 2; ok && i < p; i++) {
        const b = buf[i];
        const x = b >= 0x30 && b <= 0x39 ? b - 0x30 : b >= 0x61 && b <= 0x66 ? b - 0x57 : b >= 0x41 && b <= 0x46 ? b - 0x37 : -1;
        if (x < 0) ok = false;
        else v = v * 16 + x;
        if (v > 0x10ffff) ok = false;
      }
    } else {
      for (let i = from + 1; ok && i < p; i++) {
        const b = buf[i];
        if (b < 0x30 || b > 0x39) ok = false;
        else v = v * 10 + (b - 0x30);
        if (v > 0x10ffff) ok = false;
      }
    }
    if (ok && v >= 0 && entityOk(v)) cp = v; // r1-F1'/r2-F1 : contrôle nu + surrogate refusés (= voie brute)
  } else if (len === 3 && buf[from] === 0x61 && buf[from + 1] === 0x6d && buf[from + 2] === 0x70) cp = 0x26; // amp
  else if (len === 2 && buf[from] === 0x6c && buf[from + 1] === 0x74) cp = 0x3c; // lt
  else if (len === 2 && buf[from] === 0x67 && buf[from + 1] === 0x74) cp = 0x3e; // gt
  else if (len === 4 && buf[from] === 0x71 && buf[from + 1] === 0x75 && buf[from + 2] === 0x6f && buf[from + 3] === 0x74) cp = 0x22; // quot
  else if (len === 4 && buf[from] === 0x61 && buf[from + 1] === 0x70 && buf[from + 2] === 0x6f && buf[from + 3] === 0x73) cp = 0x27; // apos
  if (cp < 0) {
    xtBadEntity = true; // entité inconnue / hors-scalaire → contenu pourri
    d.pos = p + 1;
    return true;
  }
  pushCp(cp);
  d.pos = p + 1;
  return true;
}

/** Contenu d'un élément lié [balise ouvrante déjà lue] → string décodée (na-décisions via
 * xt*), curseur APRÈS la fermeture. null = STRUCTUREL. */
function collectText(d: D, nameFrom: number, nameTo: number): string | null {
  const { buf, end } = d;
  xtMixed = false;
  xtTruncated = false;
  xtBadEntity = false;
  scratchText.length = 0;
  for (;;) {
    const b = d.pos < end ? buf[d.pos] : -1;
    if (b === -1) { fail(d, 'élément non fermé'); return null; }
    if (b === 0x3c) {
      if (d.pos + 1 < end && buf[d.pos + 1] === 0x2f) { // la fermeture
        if (!readTagClose(d, nameFrom, nameTo)) return null;
        break;
      }
      const before = d.pos;
      const sp = skipSpecial(d);
      if (sp === -1) return null;
      if (sp === 1) {
        // CDATA : son contenu est du TEXTE verbatim — le ré-extraire
        if (buf[before + 1] === 0x21 && before + 8 < end && buf[before + 2] === 0x5b) {
          for (let i = before + 9; i < d.pos - 3; i++) {
            const cb = buf[i];
            if (cb < 0x20 && cb !== 0x09 && cb !== 0x0a && cb !== 0x0d) xtBadEntity = true; // contrôle nu illégal XML
            capByte(cb);
          }
        }
        continue;
      }
      // un élément ENFANT dans une feuille liée : contenu MIXTE hors subset → na (sauté)
      if (d.pos + 1 < end && !isNameStart(buf[d.pos + 1])) { fail(d, '« < » orphelin'); return null; }
      const saveFrom = tagFrom, saveTo = tagTo, saveSelf = tagSelfClose;
      if (!readTagOpen(d)) return null;
      xtMixed = true;
      if (!tagSelfClose && !skipSubtree(d)) return null;
      tagFrom = saveFrom; tagTo = saveTo; tagSelfClose = saveSelf;
      continue;
    }
    if (b === 0x26) { // entité
      if (!readEntity(d)) return null;
      continue;
    }
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) xtBadEntity = true; // r1-F1' contrôle nu illégal XML
    capByte(b);
    d.pos++;
  }
  // caps A12 (octets de SORTIE, frontière de scalaire) + validation UTF-8 stricte
  return decodeScratch(d, Uint8Array.from(scratchText));
}

const UTF8F = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function decodeScratch(d: D, bytes: Uint8Array): string | null {
  let len = bytes.length;
  // le cap est appliqué par l'APPELANT via xtCap (posé avant l'appel)
  if (len > xtCap) {
    len = scalarBoundary(bytes, 0, xtCap);
    xtTruncated = true;
  }
  try {
    return UTF8F.decode(bytes.subarray(0, len));
  } catch {
    xtBadEntity = true; // octets UTF-8 pourris du fil (texte brut invalide)
    return '';
  }
}

// ── conversion feuille (les entonnoirs csv + parseTimeText) ─────────────────────────────

function numFromText(d: D, c: XCol, t: string): WireValue {
  // token strict RFC 8259 sur la STRING décodée — via les octets (miroir cellule csv)
  const b = ENC.encode(t);
  return numFromBytes(d, c, b, 0, b.length);
}

// mini-miroir du cœur numérique (scan sur bytes — cité N4 : mêmes oracles)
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
  if (p !== to) return false;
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

function halfEvenDiv(u: number, p: number): number {
  const t = Math.trunc(u / p);
  const r = u - t * p;
  const a2 = Math.abs(r) * 2;
  if (a2 > p || (a2 === p && (t % 2 !== 0))) return r >= 0 ? t + 1 : t - 1;
  return t;
}

function numFromBytes(d: D, c: XCol, buf: Uint8Array, from: number, to: number): WireValue {
  // signal / dir / osc / f64 / dec / time — miroir convertCell csv sur la string décodée
  switch (c.tag) {
    case CTag.Sig: { // signal (miroir cellule csv)
      if (to - from === 4 && buf[from] === 0x74 && buf[from + 1] === 0x72 && buf[from + 2] === 0x75 && buf[from + 3] === 0x65) return true;
      if (to - from === 5 && buf[from] === 0x66 && buf[from + 1] === 0x61 && buf[from + 2] === 0x6c && buf[from + 3] === 0x73 && buf[from + 4] === 0x65) return false;
      diag(d, 'signal attendu (true/false)');
      return null;
    }
    case CTag.Dec: { // decimal A11
      if (!scanNumSpan(buf, from, to)) { diag(d, 'decimal attendu'); return null; }
      if (!nHasExp && nDigits <= 15) {
        const iv = intExact(buf);
        const ds = c.decScale;
        if (nFracLen === ds) return mkDec(d, iv, c);
        if (nFracLen < ds) {
          const up = iv * POW10[ds - nFracLen];
          if (Number.isSafeInteger(up)) return mkDec(d, up, c);
        } else if (nFracLen - ds < POW10.length) {
          return mkDec(d, halfEvenDiv(iv, POW10[nFracLen - ds]), c);
        }
      }
      const dec = parseDec(tokenString(buf) + 'd');
      if (dec === null) { diag(d, 'decimal hors domaine A11'); return null; }
      const scaled = rescale(dec, c.decScale, c.decPrecision);
      if (scaled === null) { diag(d, 'decimal-overflow (precision A11)'); return null; }
      return scaled;
    }
    default: { // F64 / Dir / Osc (tags 1/4/5) — HorsFil est intercepté par l'appelant
      if (!scanNumSpan(buf, from, to)) { diag(d, 'nombre attendu'); return null; }
      let v: number;
      if (!nHasExp && nDigits <= 15) v = intExact(buf) / POW10[nFracLen];
      else {
        v = Number(tokenString(buf));
        if (!Number.isFinite(v)) { diag(d, 'nombre hors domaine f64'); return null; }
      }
      if (c.tag === CTag.Dir) {
        if (v === -1 || v === 0 || v === 1) return v;
        diag(d, 'dir hors domaine {-1,0,1}');
        return null;
      }
      if (c.tag === CTag.Osc) {
        if (v >= c.oscLo && v <= c.oscHi) return v;
        diag(d, `osc hors domaine [${c.oscLo},${c.oscHi}]`);
        return null;
      }
      return v;
    }
  }
}

function mkDec(d: D, unscaledNum: number, c: XCol): WireValue {
  const p = c.decPrecision;
  if (p !== null && p < POW10.length && Math.abs(unscaledNum) > POW10[p] - 1) {
    diag(d, 'decimal-overflow (precision A11)');
    return null;
  }
  return { unscaled: BigInt(unscaledNum), scale: c.decScale, precision: c.decPrecision } as WireValue;
}

const trimWs = (s: string): string => {
  let a = 0, b = s.length;
  while (a < b && (s.charCodeAt(a) === 0x20 || s.charCodeAt(a) === 0x09 || s.charCodeAt(a) === 0x0a || s.charCodeAt(a) === 0x0d)) a++;
  while (b > a && (s.charCodeAt(b - 1) === 0x20 || s.charCodeAt(b - 1) === 0x09 || s.charCodeAt(b - 1) === 0x0a || s.charCodeAt(b - 1) === 0x0d)) b--;
  return a === 0 && b === s.length ? s : s.slice(a, b);
};

/** Convertit le texte collecté (ou href) d'un élément lié — na + diag sur pourri. */
function convertLeaf(d: D, c: XCol, text: string): WireValue {
  if (xtMixed) { diag(d, 'contenu mixte dans une feuille liée (hors subset)'); return null; }
  if (xtBadEntity) { diag(d, 'entité inconnue/hors-scalaire ou texte UTF-8 pourri'); return null; }
  if (c.isString) {
    if (xtTruncated) diag(d, `string tronquée au cap (${c.stringCap})`);
    return text; // VERBATIM (fidélité — pas de trim sur une string)
  }
  const t = trimWs(text); // pretty-printing XML : blancs de bord tolérés sur les non-string
  if (c.isTime) {
    if (t.length === 0) return null; // élément vide = absent → na silencieux
    // époque numérique OU time-string (parseTimeText — la routine épinglée N6)
    const b = ENC.encode(t);
    if (scanNumSpan(b, 0, b.length)) {
      if (!nHasExp && nDigits <= 15) return intExact(b) / POW10[nFracLen];
      const v = Number(tokenString(b));
      if (!Number.isFinite(v)) { diag(d, 'nombre hors domaine f64'); return null; }
      return v;
    }
    if (t.length > MAX_TIME_TEXT) { diag(d, 'time-string invalide (ISO-8601 / RFC-822)'); return null; }
    const ms = parseTimeText(t);
    if (ms === null) { diag(d, 'time-string invalide (ISO-8601 / RFC-822)'); return null; }
    return ms;
  }
  if (c.tag === CTag.HorsFil) { diag(d, 'kind hors-fil au décodage'); return null; } // HorsFil (défense)
  if (t.length === 0) return null; // vide = absent → na silencieux (miroir cellule csv vide)
  return numFromText(d, c, t);
}

// ── parcours du feed ────────────────────────────────────────────────────────────────────

function matchCol(d: D, cc: CXml, from: number, to: number): number {
  const { buf } = d;
  const len = to - from;
  outer: for (let i = 0; i < cc.cols.length; i++) {
    const kb = cc.cols[i].keyBytes;
    if (kb.length !== len) continue;
    for (let k = 0; k < len; k++) if (kb[k] !== buf[from + k]) continue outer;
    return i;
  }
  return -1;
}

const nameIs = (d: D, from: number, to: number, s: string): boolean => {
  if (to - from !== s.length) return false;
  for (let i = 0; i < s.length; i++) if (d.buf[from + i] !== s.charCodeAt(i)) return false;
  return true;
};

function setField(out: Record<string, WireValue>, c: XCol, v: WireValue): void {
  if (c.protoTrap) Object.defineProperty(out, c.name, { value: v, enumerable: true, writable: true, configurable: true });
  else out[c.name] = v;
}

/** Décode l'attribut href (tagHrefFrom/To) en feuille — l'idiome Atom <link href>. Le
 * href voyage entre quotes (readTagOpen l'a scanné) : entités décodées, contrôles nus
 * refusés (isXmlChar), cap A12. readEntity ne rend jamais false (structurel impossible ici :
 * le span est déjà délimité). Partagé self-close ⟷ paire-vide (r2-F2). */
function hrefLeaf(d: D, c: XCol): WireValue {
  xtMixed = false; xtTruncated = false; xtBadEntity = false;
  scratchText.length = 0;
  // r6-F1 : POSER le cap AVANT la boucle — capByte lit le global xtCap, et la voie
  // self-close appelait hrefLeaf sans l'avoir posé → le href était borné au cap d'un CHAMP
  // VOISIN (résidu inter-appel) : troncature silencieuse + non-déterministe (I7), self-close
  // ≢ paire-vide. hrefLeaf possède désormais son cap (les deux voies convergent).
  xtCap = c.stringCap;
  const saveP = d.pos;
  d.pos = tagHrefFrom;
  while (d.pos < tagHrefTo) {
    if (d.buf[d.pos] === 0x26) readEntity(d);
    else { const hb = d.buf[d.pos]; if (hb < 0x20 && hb !== 0x09 && hb !== 0x0a && hb !== 0x0d) xtBadEntity = true; capByte(hb); d.pos++; }
  }
  d.pos = saveP;
  const txt = decodeScratch(d, Uint8Array.from(scratchText));
  return txt === null ? null : convertLeaf(d, c, txt);
}

/** Décode les enfants d'un conteneur [balise ouvrante lue] en RECORD lié — s'arrête à la
 * fermeture du conteneur. itemName : en mode tête-de-feed, les item/entry sont des enfants
 * INCONNUS (sautés). null = structurel. */
function decodeBoundRecord(d: D, cc: CXml, openFrom: number, openTo: number): WireValue {
  const { buf, end } = d;
  const out: Record<string, WireValue> = {};
  let seenMask = 0;
  const big = cc.bigSeen;
  if (big !== null) big.fill(0);
  for (;;) {
    // texte inter-éléments : blancs tolérés ; texte NON blanc = contenu mixte du conteneur
    while (d.pos < end && buf[d.pos] !== 0x3c) {
      if (!isWs(buf[d.pos]) && buf[d.pos] !== 0x26) d.pos++; // texte libre du conteneur : ignoré (subset)
      else d.pos++;
    }
    if (d.pos >= end) { fail(d, 'conteneur non fermé'); return null; }
    if (d.pos + 1 < end && buf[d.pos + 1] === 0x2f) {
      if (!readTagClose(d, openFrom, openTo)) return null;
      break;
    }
    const sp = skipSpecial(d);
    if (sp === -1) return null;
    if (sp === 1) continue;
    if (d.pos + 1 < end && !isNameStart(buf[d.pos + 1])) { fail(d, '« < » orphelin'); return null; }
    if (!readTagOpen(d)) return null;
    const ci = matchCol(d, cc, tagFrom, tagTo);
    if (ci < 0) { // enfant inconnu (item/entry en mode tête compris) : sauté (§4.1)
      if (!tagSelfClose && !skipSubtree(d)) return null;
      continue;
    }
    const c = cc.cols[ci];
    d.path.push(c.seg);
    let v: WireValue;
    if (tagSelfClose) {
      // r4-F1 : self-close ≡ paire-vide au niveau FEUILLE aussi — un href prime (Atom link),
      // sinon TEXTE VIDE via convertLeaf('') (string → '', time/num → na), JAMAIS un null SEC
      // qui divergerait de `<title></title>` et ferait basculer le verdict required §189 d'une
      // string entre deux écritures XML-identiques (le 3ᵉ niveau de la classe r2-F2/r3-F1).
      if (tagHrefFrom >= 0) v = hrefLeaf(d, c);
      else { xtMixed = false; xtTruncated = false; xtBadEntity = false; v = convertLeaf(d, c, ''); }
    } else {
      const nf = tagFrom, nt = tagTo;
      const hrefF = tagHrefFrom, hrefT = tagHrefTo;
      xtCap = c.stringCap;
      const txt = collectText(d, nf, nt);
      if (txt === null) { d.path.pop(); return null; }
      // r2-F2 : un élément lié PAIRÉ mais VIDE (`<link href="x"></link>` — l'autre
      // sérialisation XML-conforme de l'élément vide) lit AUSSI le href (« élément vide →
      // href » : le self-close n'est qu'UNE écriture) ; contenu mixte / texte → non.
      if (txt === '' && !xtMixed && hrefF >= 0) { tagHrefFrom = hrefF; tagHrefTo = hrefT; v = hrefLeaf(d, c); }
      else v = convertLeaf(d, c, txt);
    }
    if (v === null && c.required) { fail(d, 'required : élément na/incompatible'); d.path.pop(); return null; }
    d.path.pop();
    setField(out, c, v); // dupliqué → dernier-gagne (miroir Json)
    if (big !== null) big[ci] = 1;
    else seenMask |= 1 << ci;
  }
  for (let ci = 0; ci < cc.cols.length; ci++) {
    const seen = big !== null ? big[ci] === 1 : (seenMask & (1 << ci)) !== 0;
    if (seen) continue;
    const c = cc.cols[ci];
    if (c.required) { d.path.push(c.seg); fail(d, 'required : élément absent'); d.path.pop(); return null; }
    setField(out, c, null);
  }
  return out;
}

export function decodeXmlFeed(schema: WireSchema, view: ByteView): DecodeResult {
  if (!isFresh(view)) {
    return { err: { field: '$', reason: 'vue périmée (tick clos avant décodage)' }, diags: [], diagsDropped: 0 };
  }
  const cc = compile(schema);
  if (cc === null) {
    return { err: { field: '$', reason: 'schéma XmlFeed : cible record{feuilles…} ou vec(record{feuilles…}, N) exigée (≥ 1 champ)' }, diags: [], diagsDropped: 0 };
  }
  const d: D = {
    buf: view.buf, base: view.off, end: view.off + view.len, pos: view.off, view,
    diags: [], diagsDropped: 0, err: null, path: [],
  };
  skipWs(d);
  if (d.pos >= d.end) {
    if (cc.rootRequired) fail(d, 'trame vide sur cible required');
    return finish(d, null);
  }
  // prologue : <?xml …?> (encoding ≠ UTF-8 → na), <!DOCTYPE → na (DTD jamais parsée)
  for (;;) {
    skipWs(d);
    if (d.pos >= d.end) { fail(d, 'document sans élément racine'); return finish(d, null); }
    if (d.buf[d.pos] !== 0x3c) { fail(d, 'texte hors élément racine'); return finish(d, null); }
    const b1 = d.pos + 1 < d.end ? d.buf[d.pos + 1] : -1;
    if (b1 === 0x3f) { // <?xml … encoding="…" ?>
      const from = d.pos;
      const sp = skipSpecial(d);
      if (sp === -1) return finish(d, null);
      if (badEncoding(d, from, d.pos)) {
        diag(d, 'déclaration encoding ≠ UTF-8 (hors subset)');
        return finishNa(d, cc);
      }
      continue;
    }
    if (b1 === 0x21) {
      // r1-F1 : décider par le RETOUR de skipSpecial (jamais par un seul tiret — « <!- »
      // renvoyait 0 sans avancer → boucle infinie). 1 = commentaire consommé ; 0 =
      // <!DOCTYPE ou <!… non-commentaire → na (DTD jamais parsée) ; -1 = structurel.
      const sp = skipSpecial(d);
      if (sp === -1) return finish(d, null);
      if (sp === 1) continue;
      diag(d, 'DOCTYPE/DTD (hors subset — jamais parsé)');
      return finishNa(d, cc);
    }
    break; // l'élément racine
  }
  if (!readTagOpen(d)) return finish(d, null);
  const isRss = nameIs(d, tagFrom, tagTo, 'rss');
  const isFeed = nameIs(d, tagFrom, tagTo, 'feed');
  if (!isRss && !isFeed) {
    diag(d, 'racine ni <rss> ni <feed> (hors subset)');
    return finishNa(d, cc);
  }
  if (tagSelfClose) {
    if (isRss) { diag(d, 'feed vide (racine auto-fermée — aucun canal)'); return finishNa(d, cc); } // <rss/> sans channel
    return finishEmptyContainer(d, cc, false); // r3-F1 : <feed/> Atom = conteneur vide ≡ <feed></feed>
  }
  const rootFrom = tagFrom, rootTo = tagTo;
  let container = { from: rootFrom, to: rootTo }; // Atom : feed EST le conteneur
  if (isRss) { // RSS : descendre dans <channel>
    const ch = descendTo(d, 'channel', rootFrom, rootTo);
    if (ch === null) return finish(d, null); // structurel
    if (ch === false) { diag(d, '<channel> absent (hors subset)'); return finishNa(d, cc); }
    if (ch === 'empty') return finishEmptyContainer(d, cc, true); // r3-F1 : <channel/> ≡ <channel></channel>
    container = { from: tagFrom, to: tagTo };
  }
  let v: WireValue;
  if (!cc.items) {
    v = decodeBoundRecord(d, cc, container.from, container.to);
    if (d.err !== null) return finish(d, null);
    // le reste du document (fermetures de rss…) : sauté structurellement
    if (!drainToEnd(d, isRss)) return finish(d, null);
  } else {
    v = decodeItems(d, cc, container.from, container.to, isRss);
    if (d.err !== null) return finish(d, null);
  }
  if (d.err === null && cc.rootRequired && v === null) fail(d, 'required : valeur racine na');
  return finish(d, v);
}

/** Racine na uniforme (URL pourri-style) : required → err. */
function finishNa(d: D, cc: CXml): DecodeResult {
  if (cc.rootRequired) fail(d, 'required : valeur racine na');
  return finish(d, null);
}

/** Record d'un élément VIDE (self-close ou paire-vide) : tous les champs na, required §189
 * TIRE (r3-F1 : un `<item/>` doit être un enregistrement tous-na comme `<item></item>` — le
 * self-close n'est qu'UNE écriture ; sinon required serait CONTOURNABLE en auto-fermant). */
function emptyBoundRecord(d: D, cc: CXml): WireValue {
  const out: Record<string, WireValue> = {};
  for (let ci = 0; ci < cc.cols.length; ci++) {
    const c = cc.cols[ci];
    if (c.required) { d.path.push(c.seg); fail(d, 'required : élément absent'); d.path.pop(); return null; }
    setField(out, c, null);
  }
  return out;
}

/** Conteneur VIDE (channel/feed self-close) : [] en mode items, tête all-na en mode record —
 * miroir de `<channel></channel>` / `<feed></feed>` (r3-F1 : self-close ≡ paire-vide). */
function finishEmptyContainer(d: D, cc: CXml, isRss: boolean): DecodeResult {
  const v = cc.items ? [] : emptyBoundRecord(d, cc);
  if (d.err !== null) return finish(d, null);
  if (!drainToEnd(d, isRss)) return finish(d, null);
  if (cc.rootRequired && v === null) fail(d, 'required : valeur racine na');
  return finish(d, v);
}

/** Cherche l'enfant direct <name> du conteneur courant. true = trouvé (balise lue),
 * false = absent (fermeture du conteneur atteinte), null = structurel. */
function descendTo(d: D, name: string, contFrom: number, contTo: number): boolean | 'empty' | null {
  const { buf, end } = d;
  for (;;) {
    while (d.pos < end && buf[d.pos] !== 0x3c) d.pos++;
    if (d.pos >= end) { fail(d, 'conteneur non fermé'); return null; }
    if (d.pos + 1 < end && buf[d.pos + 1] === 0x2f) {
      if (!readTagClose(d, contFrom, contTo)) return null;
      return false;
    }
    const sp = skipSpecial(d);
    if (sp === -1) return null;
    if (sp === 1) continue;
    if (d.pos + 1 < end && !isNameStart(buf[d.pos + 1])) { fail(d, '« < » orphelin'); return null; }
    if (!readTagOpen(d)) return null;
    if (nameIs(d, tagFrom, tagTo, name)) return tagSelfClose ? 'empty' : true; // r3-F1 : self-close = conteneur vide
    if (!tagSelfClose && !skipSubtree(d)) return null;
  }
}

/** Les items du conteneur : <item> (RSS) / <entry> (Atom) — débord → na + drain. */
function decodeItems(d: D, cc: CXml, contFrom: number, contTo: number, isRss: boolean): WireValue {
  const { buf, end } = d;
  const itemName = isRss ? 'item' : 'entry';
  const out: WireValue[] = [];
  let overflow = false;
  for (;;) {
    while (d.pos < end && buf[d.pos] !== 0x3c) d.pos++;
    if (d.pos >= end) { fail(d, 'conteneur non fermé'); return null; }
    if (d.pos + 1 < end && buf[d.pos + 1] === 0x2f) {
      if (!readTagClose(d, contFrom, contTo)) return null;
      break;
    }
    const sp = skipSpecial(d);
    if (sp === -1) return null;
    if (sp === 1) continue;
    if (d.pos + 1 < end && !isNameStart(buf[d.pos + 1])) { fail(d, '« < » orphelin'); return null; }
    if (!readTagOpen(d)) return null;
    if (nameIs(d, tagFrom, tagTo, itemName)) {
      if (out.length >= cc.n) {
        if (!overflow) {
          diag(d, `vec déborde le cardinal ${cc.n} → na`); // JAMAIS de troncature silencieuse
          overflow = true;
        }
        if (!tagSelfClose && !skipSubtree(d)) return null; // r3-F1 : self-close = rien à sauter
        continue;
      }
      const nf = tagFrom, nt = tagTo;
      d.path.push(out.length);
      // r3-F1 : `<item/>` ≡ `<item></item>` — enregistrement tous-na (required §189 tire)
      const item = tagSelfClose ? emptyBoundRecord(d, cc) : decodeBoundRecord(d, cc, nf, nt);
      d.path.pop();
      if (d.err !== null) return null;
      out.push(item);
      continue;
    }
    if (!tagSelfClose && !skipSubtree(d)) return null;
  }
  if (!drainToEnd(d, isRss)) return null;
  return overflow ? null : out;
}

/** Après le conteneur : consommer la fermeture de <rss> (Atom : rien) + blancs de queue. */
function drainToEnd(d: D, isRss: boolean): boolean {
  const { buf, end } = d;
  if (isRss) {
    skipWs(d);
    if (d.pos + 1 < end && buf[d.pos] === 0x3c && buf[d.pos + 1] === 0x2f) {
      let p = d.pos + 2;
      while (p < end && buf[p] !== 0x3e) p++;
      if (p >= end) { fail(d, 'fermeture non terminée'); return false; }
      d.pos = p + 1;
    } else if (d.pos < end) { fail(d, 'fermeture de <rss> attendue'); return false; }
  }
  skipWs(d);
  if (d.pos < d.end) { fail(d, 'octets après le document (trailing)'); return false; }
  return true;
}

/** La déclaration <?xml …?> [from,to) porte-t-elle un encoding ≠ UTF-8 ? (scan ASCII nu —
 * la valeur est entre quotes ; utf-8/UTF-8 acceptés, tout autre → hors subset). */
function badEncoding(d: D, from: number, to: number): boolean {
  const { buf } = d;
  const needle = 'encoding';
  for (let i = from; i + needle.length < to; i++) {
    let hit = true;
    for (let k = 0; k < needle.length; k++) {
      if (buf[i + k] !== needle.charCodeAt(k)) { hit = false; break; }
    }
    if (!hit) continue;
    let p = i + needle.length;
    while (p < to && (isWs(buf[p]) || buf[p] === 0x3d)) p++;
    if (p >= to || (buf[p] !== 0x22 && buf[p] !== 0x27)) continue; // r3-F2 : un « encoding » leurre (dans version=…) ne doit pas abandonner le scan : un « encoding » leurre (dans version=…) ne doit pas abandonner le scan
    const q = buf[p];
    p++;
    const v0 = p;
    while (p < to && buf[p] !== q) p++;
    const val = [];
    for (let k = v0; k < p; k++) val.push(buf[k] >= 0x41 && buf[k] <= 0x5a ? buf[k] + 0x20 : buf[k]);
    const s = String.fromCharCode(...val);
    return s !== 'utf-8';
  }
  return false;
}

/** ENCODE : XmlFeed est un codec d'ENTRÉE (un feed RSS/Atom se LIT — §4.4) ; refus LOUD,
 * jamais une émission lossy. Le précédent INVERSE de `Form` (encode-only). */
export function encodeXmlFeed(_schema: WireSchema, _value: WireValue): EncodeResult {
  return { encErr: '$ : XmlFeed : codec d\'ENTRÉE (un feed RSS/Atom ne s\'émet pas — §4.4)' };
}
