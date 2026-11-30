// src/flux/net/codec-url.ts — N4 flux-net : le value-codec `Url` (WHATWG-subset, §4.4)
// + form-urlencode (encode du Body.Form, §2.3).
//
// « parse/build d'URL = grammaire FIXE (WHATWG-subset), percent-encode/decode bornés,
// normalisation + résolution relative contre une base ; le kind Url est une DONNÉE, jamais
// une autorité » (§4.4 l.168). Cible = la forme canonique record{ scheme, host, port,
// path: vec(string, S), query: vec(record{ k, v }, Q), fragment } — l'app peut déclarer
// un SOUS-ENSEMBLE de ces six champs (projection §4.1 : le kind dit exactement ce qui est
// voulu) ; tout champ hors-canon est refusé au hash (validateWireSchema, défense na ici).
//
// LE SUBSET (toute déviation WHATWG est STRICTE — moins d'entrées acceptées, jamais une
// sortie différente sur une entrée acceptée — et DOCUMENTÉE ici) :
//   • URLs HIÉRARCHIQUES seulement : `scheme://host[:port][/path][?query][#fragment]` —
//     une URL sans autorité (`mailto:`, `data:`, `g:h`) → na + diag (« non hiérarchique ») ;
//   • userinfo (`user:pass@`) REFUSÉ (na) — le plan net ne transporte jamais d'autorité
//     dans une donnée (allowlist §2.3), le laisser tomber en silence serait pire ;
//   • host ASCII seulement (IDNA/punycode hors subset → na), sans percent-encoding (na) ;
//     reg-name (minusculé) ou `[IPv6]` (classe de caractères hex/:/. minusculée, SANS
//     canonicalisation de zéros — déviation documentée) ; pas de parse numérique IPv4
//     (`0x7f.1` reste un label opaque — déviation documentée) ;
//   • ESPACE/CONTRÔLE nus intérieurs → pourri (WHATWG les %-encode en douce ; ici l'auteur
//     %-encode lui-même) ; le trim WHATWG des deux bouts (C0-or-space) est appliqué ;
//   • `\` NU dans un SEGMENT DE PATH → segment na (r2-F3 : WHATWG le traite en séparateur
//     `/` pour les schemes spéciaux — le garder en donnée produirait une SORTIE différente
//     sur une entrée acceptée ; une donnée backslash s'écrit %5C) ; en query/fragment `\`
//     reste une donnée verbatim (WHATWG n'y sépare pas — même donnée, seule la
//     sérialisation %5C diffère, plus stricte et idempotente) ;
//   • CAPS A12 par NATURE de composante (r2-F1/F2) : les composantes d'IDENTITÉ — scheme,
//     host, SEGMENT de path, k de paire — sont NON-TRONQUABLES : débord = na fail-closed
//     au décode + encErr à l'encode (une identité tronquée désignerait une AUTRE ressource ;
//     pire, une troncature peut FABRIQUER un dot-segment — le dot-removal court donc sur
//     les segments PLEINEMENT décodés, AVANT toute épreuve de cap : les points structurels
//     sont immunisés des bornes). Les composantes de DONNÉE — v de paire, fragment —
//     suivent la règle feuille A12 (troncature à frontière de scalaire + diag au décode ;
//     encode non cappé, précédent Json scellé). Les cardinaux S/Q sont gardés des DEUX
//     côtés (r5-F2) ;
//   • le record porte les composantes DÉCODÉES (données, pas du fil : percent-décodage
//     BORNÉ par les caps A12 déclarés, UTF-8 strict) — WHATWG préserve les %xx verbatim,
//     ici ils redeviennent des octets puis du texte (déviation VOULUE : « le kind Url est
//     une DONNÉE ») ; `+` = espace dans la QUERY seulement (jamais path/fragment) ;
//   • normalisation canonique : scheme/host minusculés ; port par défaut ÉLIDÉ (na) —
//     http/ws 80, https/wss 443, ftp 21 ; dot-segments retirés SUR SEGMENTS DÉCODÉS
//     (`%2e` EST un point, fidèle WHATWG) ; path racine (`/` ou absent) = [] ; query
//     absente = na, `?` seul = [] ; fragment absent = na, `#` seul = '' ;
//   • sérialisation canonique (encode) : %XX MAJUSCULES, %-encodage MINIMAL par ensembles
//     par-composante, espace → %20 (jamais `+` dans l'URL ; `+` décodé-espace est ré-émis
//     %20 — canon sans ambiguïté), `v: ''` → clé nue sans `=` (fidèle aux vecteurs RFC
//     3986 §5.4 : `?y` reste `?y`) SAUF quand k est vide aussi : `{k:'',v:''}` s'émet `=`
//     (sa forme de fil — r1-F1 : la clé-nue vide émettait zéro octet et la paire
//     DISPARAISSAIT au re-décodage), port par défaut élidé, segments `.`/`..` et le chemin
//     `['']` INEXPRIMABLES → encErr (ils re-parseraient différemment — fail-loud).
//
// CONTENU vs STRUCTUREL (doctrine N3) : l'identité structurelle (scheme, `//`, host, port)
// pourrie → l'URL ENTIÈRE na + diag (la trame survit — l'URL est le CONTENU d'une trame
// délimitée) ; une composante de DONNÉE pourrie (un %xx invalide dans UN segment, une
// paire de query illisible) → cette composante-là na + diag, le reste survit (un k de
// paire illisible → l'ÉLÉMENT na ; un v illisible → v na, l'élément survit — le k est
// l'IDENTITÉ de la paire, le v est sa donnée) ; débord de cardinal S/Q → composante na +
// diag (doctrine vec Json — PAS la troncature Csv, qui est une clause §4.4 spécifique) ;
// required cassé → DecodeError (§189) ; vue périmée / schéma hors-porte / base de
// résolution invalide (câblage app) → DecodeError.
//
// PROJECTION : les composantes NON déclarées sont sautées STRUCTURELLEMENT (jamais jugées
// en contenu — miroir du skipValue Json §4.1) ; l'identité structurelle est TOUJOURS
// validée (une trame Url doit ÊTRE une URL, même projetée sur {path}).
//
// resolveUrl (RFC 3986 §5.2, prouvé sur les vecteurs §5.4 + différentiel new URL()) :
// base = un record Url DÉCODÉ (câblage : scheme+host valides REQUIS → err sinon ; path/
// query absents = racine/na ; un path na EXPLICITE → err, résoudre sur de l'inconnu est
// un bug d'appelant) ; ref = du FIL (pourri → na). Le fragment de base n'est JAMAIS hérité.
//
// encodeForm (§2.3 Body.Form — encode SEUL, le décode `Form` est « later » §4.4) :
// record β ≥ 1 champ, feuilles seulement, sérialiseur application/x-www-form-urlencoded
// WHATWG (espace → `+`, ensemble *-._ alphanum, %XX majuscules), ordre du SCHÉMA,
// wireKey = la clé de formulaire (renommage §4.4), na → paire OMISE (le formulaire n'a
// pas de littéral null — documenté).

import { type ByteView, isFresh, scalarBoundary } from './bytes.ts';
import {
  type WireSchema, type WireValue, type WireDiag, type DecodeResult,
  sanitizeCap, DEFAULT_STRING_CAP, MAX_DIAGS, wireString, isDec, isView,
} from './schema.ts';
import type { EncodeResult } from './codec-json.ts';
import { classifyLeaf, leafToText, leafDead, type LeafSpec } from './codec-csv.ts';
import { sinkReset, sinkTake, put } from './sink.ts';

// ── compilation (une fois par WireSchema) ────────────────────────────────────────────────

// (objet const — `enum` TS n'est pas de la syntaxe effaçable pour strip-types)
const UComp = { Scheme: 0, Host: 1, Port: 2, Path: 3, Query: 4, Fragment: 5, Dead: 6 } as const;
type UComp = (typeof UComp)[keyof typeof UComp];

interface CComp { readonly stringCap: number; readonly required: boolean }
interface CUField { readonly name: string; readonly comp: UComp; readonly protoTrap: boolean; readonly seg: string }

interface CUrl {
  readonly fields: CUField[];
  readonly scheme: CComp | null; // null = non déclarée (projection)
  readonly host: CComp | null;
  readonly port: { readonly required: boolean } | null;
  readonly path: { readonly n: number; readonly elCap: number; readonly required: boolean } | null;
  readonly query: {
    readonly n: number; readonly kCap: number; readonly vCap: number;
    readonly kRequired: boolean; readonly vRequired: boolean; readonly required: boolean;
  } | null;
  readonly fragment: CComp | null;
  readonly rootRequired: boolean;
}

const COMPILED = new WeakMap<WireSchema, CUrl>();

function compile(schema: WireSchema): CUrl | null {
  const hit = COMPILED.get(schema);
  if (hit !== undefined) return hit;
  const k = schema.kind;
  if (k.k !== 'record') return null; // porte de câblage (miroir Utf8/Raw)
  const m = schema.meta;
  const fields: CUField[] = [];
  let scheme: CUrl['scheme'] = null, host: CUrl['host'] = null, port: CUrl['port'] = null;
  let path: CUrl['path'] = null, query: CUrl['query'] = null, fragment: CUrl['fragment'] = null;
  for (const f of k.fields) {
    const fm = m?.fields?.[f.name];
    const comp = ((): UComp => {
      switch (f.name) {
        case 'scheme': if (f.kind.k !== 'string') return UComp.Dead;
          scheme = { stringCap: sanitizeCap(fm?.stringCapBytes, DEFAULT_STRING_CAP), required: fm?.required === true };
          return UComp.Scheme;
        case 'host': if (f.kind.k !== 'string') return UComp.Dead;
          host = { stringCap: sanitizeCap(fm?.stringCapBytes, DEFAULT_STRING_CAP), required: fm?.required === true };
          return UComp.Host;
        case 'port': if (f.kind.k !== 'num') return UComp.Dead;
          port = { required: fm?.required === true };
          return UComp.Port;
        case 'path': {
          if (f.kind.k !== 'vec' || f.kind.el.k !== 'string') return UComp.Dead;
          const nn = Number.isInteger(f.kind.n) && f.kind.n >= 0 ? f.kind.n : 0; // r5-F1 fail-closed
          path = { n: nn, elCap: sanitizeCap(fm?.fields?.['[]']?.stringCapBytes, DEFAULT_STRING_CAP), required: fm?.required === true };
          return UComp.Path;
        }
        case 'query': {
          const el = f.kind.k === 'vec' ? f.kind.el : null;
          const okEl = el !== null && el.k === 'record' && el.fields.length === 2
            && el.fields.every((g) => (g.name === 'k' || g.name === 'v') && g.kind.k === 'string')
            && el.fields[0].name !== el.fields[1].name;
          if (f.kind.k !== 'vec' || !okEl) return UComp.Dead;
          const nn = Number.isInteger(f.kind.n) && f.kind.n >= 0 ? f.kind.n : 0;
          const em = fm?.fields?.['[]'];
          query = {
            n: nn,
            kCap: sanitizeCap(em?.fields?.k?.stringCapBytes, DEFAULT_STRING_CAP),
            vCap: sanitizeCap(em?.fields?.v?.stringCapBytes, DEFAULT_STRING_CAP),
            kRequired: em?.fields?.k?.required === true,
            vRequired: em?.fields?.v?.required === true,
            required: fm?.required === true,
          };
          return UComp.Query;
        }
        case 'fragment': if (f.kind.k !== 'string') return UComp.Dead;
          fragment = { stringCap: sanitizeCap(fm?.stringCapBytes, DEFAULT_STRING_CAP), required: fm?.required === true };
          return UComp.Fragment;
        default: return UComp.Dead; // hors-canon — refusé au hash, défense na + diag ici
      }
    })();
    fields.push({ name: f.name, comp, protoTrap: f.name === '__proto__', seg: '.' + f.name });
  }
  const cu: CUrl = { fields, scheme, host, port, path, query, fragment, rootRequired: m?.required === true };
  COMPILED.set(schema, cu);
  return cu;
}

// ── état de décodage (miroir D de codec-csv/json) ───────────────────────────────────────

interface D {
  buf: Uint8Array;
  base: number;
  end: number;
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
function diagAt(d: D, seg: string, reason: string): void {
  d.path.push(seg);
  diag(d, reason);
  d.path.pop();
}
function fail(d: D, reason: string): null {
  if (d.err === null) d.err = { field: pathOf(d), reason };
  return null;
}
function finish(d: D, v: WireValue): DecodeResult {
  if (d.err !== null) return { err: d.err, diags: d.diags, diagsDropped: d.diagsDropped };
  return { ok: v, diags: d.diags, diagsDropped: d.diagsDropped };
}

// ── classes de caractères (grammaire FIXE) ──────────────────────────────────────────────

const isAlpha = (b: number): boolean => ((b | 0x20) >= 0x61 && (b | 0x20) <= 0x7a);
const isDigitB = (b: number): boolean => b >= 0x30 && b <= 0x39;
const schemeChar = (b: number): boolean => isAlpha(b) || isDigitB(b) || b === 0x2b || b === 0x2d || b === 0x2e;
const hexVal = (b: number): number =>
  b >= 0x30 && b <= 0x39 ? b - 0x30 : b >= 0x61 && b <= 0x66 ? b - 0x57 : b >= 0x41 && b <= 0x46 ? b - 0x37 : -1;
const ipv6Char = (b: number): boolean => hexVal(b) >= 0 || b === 0x3a || b === 0x2e;

/** Ports par défaut (élidés à la forme canonique — WHATWG). Map : jamais l'accès prototype. */
const DEFAULT_PORT = new Map<string, number>([['http', 80], ['ws', 80], ['https', 443], ['wss', 443], ['ftp', 21]]);

/** Code points de host interdits (liste WHATWG « forbidden host code point », `:` exclu —
 * il splitte le port avant). % refusé aussi (le percent-host déclenche l'IDNA, hors subset). */
const hostForbidden = (b: number): boolean =>
  b === 0x23 || b === 0x2f || b === 0x3c || b === 0x3e || b === 0x3f || b === 0x40 ||
  b === 0x5b || b === 0x5c || b === 0x5d || b === 0x5e || b === 0x7c;

function lowerSpan(buf: Uint8Array, from: number, to: number): string {
  let s = '';
  for (let i = from; i < to; i++) {
    const b = buf[i];
    s += String.fromCharCode(b >= 0x41 && b <= 0x5a ? b + 0x20 : b);
  }
  return s;
}

// ── percent-décodage BORNÉ (A12) ─────────────────────────────────────────────────────────

const UTF8F = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
let pctScratch = new Uint8Array(256);
let compTruncated = false;
let compBytes = 0; // octets DÉCODÉS avant cap (r2-F1 : l'épreuve d'identité se fait sur le PLEIN)
let compReason = '';

/** Décode une composante [from,to) : %xx → octet, `+` → espace (query seule), octet nu
 * ≤ 0x20 / 0x7f → pourri (l'auteur %-encode), puis UTF-8 STRICT sous cap à frontière de
 * scalaire (A12). null = pourri (compReason posée) ; compTruncated = cap atteint ;
 * compBytes = longueur décodée AVANT cap (l'épreuve non-tronquable des identités). */
function decodeComp(buf: Uint8Array, from: number, to: number, cap: number, plusSpace: boolean): string | null {
  compTruncated = false;
  compBytes = 0;
  const need = to - from;
  if (need > pctScratch.length) pctScratch = new Uint8Array(Math.max(pctScratch.length * 2, need));
  let w = 0;
  let i = from;
  while (i < to) {
    const b = buf[i];
    if (b === 0x25) {
      if (i + 2 >= to) { compReason = 'percent-encoding tronqué'; return null; }
      const h = hexVal(buf[i + 1]), l = hexVal(buf[i + 2]);
      if (h < 0 || l < 0) { compReason = 'percent-encoding invalide'; return null; }
      pctScratch[w++] = (h << 4) | l;
      i += 3;
      continue;
    }
    if (b === 0x2b && plusSpace) { pctScratch[w++] = 0x20; i++; continue; }
    if (b <= 0x20 || b === 0x7f) { compReason = 'caractère nu interdit (espace/contrôle — %-encoder)'; return null; }
    pctScratch[w++] = b;
    i++;
  }
  compBytes = w;
  let len = w;
  if (len > cap) { len = scalarBoundary(pctScratch, 0, cap); compTruncated = true; }
  try {
    return UTF8F.decode(pctScratch.subarray(0, len));
  } catch {
    compReason = 'octets UTF-8 invalides (après percent-décodage)';
    return null;
  }
}

/** Longueur UTF-8 en octets d'une string JS (0 alloc — l'épreuve de cap des identités). */
function utf8Len(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const cp = s.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

// ── composantes parsées (module-locales, consommées par assemble — non-réentrant) ───────

let uScheme: WireValue = null;
let uHost: WireValue = null;
let uPort: WireValue = null;
let uPath: WireValue = null;
let uQuery: WireValue = null;
let uFragment: WireValue = null;

function resetU(): void {
  uScheme = null; uHost = null; uPort = null; uPath = null; uQuery = null; uFragment = null;
}

// ── parse : identité structurelle (scheme, //, host, port) — pourri ⇒ URL entière na ────

/** Rend l'offset après l'autorité, ou -1 (pourri, diag posée). Pose uHost/uPort. */
function parseAuthority(d: D, cu: CUrl, scheme: string, p: number, e: number): number {
  const { buf } = d;
  let q = p;
  while (q < e && buf[q] !== 0x2f && buf[q] !== 0x3f && buf[q] !== 0x23) q++;
  for (let i = p; i < q; i++) {
    if (buf[i] === 0x40) { diag(d, 'userinfo non supporté (subset)'); return -1; }
  }
  if (p === q) { diag(d, 'host vide'); return -1; }
  let hostEnd = q;
  let portFrom = -1;
  if (buf[p] === 0x5b) { // [IPv6] — classe de caractères, minusculé, SANS canon de zéros
    let br = p + 1;
    while (br < q && buf[br] !== 0x5d) br++;
    if (br >= q) { diag(d, 'host IPv6 non terminé (])'); return -1; }
    if (br === p + 1) { diag(d, 'host IPv6 vide'); return -1; }
    for (let i = p + 1; i < br; i++) {
      if (!ipv6Char(buf[i])) { diag(d, 'host IPv6 : caractère hors classe (hex/:/.)'); return -1; }
    }
    hostEnd = br + 1;
    if (hostEnd < q) {
      if (buf[hostEnd] !== 0x3a) { diag(d, 'host invalide (octets après ])'); return -1; }
      portFrom = hostEnd + 1;
    }
  } else {
    let c = p;
    while (c < hostEnd && buf[c] !== 0x3a) c++;
    if (c < hostEnd) { portFrom = c + 1; hostEnd = c; }
    if (p === hostEnd) { diag(d, 'host vide'); return -1; }
    for (let i = p; i < hostEnd; i++) {
      const b = buf[i];
      if (b >= 0x80) { diag(d, 'host non-ASCII (IDNA hors subset)'); return -1; }
      if (b === 0x25) { diag(d, 'percent-encoding dans le host (hors subset)'); return -1; }
      if (b <= 0x20 || b === 0x7f || hostForbidden(b)) { diag(d, 'host : caractère interdit'); return -1; }
    }
  }
  const hostLen = hostEnd - p;
  if (cu.host !== null && hostLen > cu.host.stringCap) {
    diag(d, `host déborde le cap (${cu.host.stringCap}) — identité non tronquable`);
    return -1;
  }
  uHost = lowerSpan(buf, p, hostEnd);
  if (portFrom >= 0 && portFrom < q) {
    let v = 0;
    for (let i = portFrom; i < q; i++) {
      const b = buf[i];
      if (!isDigitB(b)) { diag(d, 'port invalide'); return -1; }
      v = v * 10 + (b - 0x30);
      if (v > 65535) { diag(d, 'port hors domaine (0..65535)'); return -1; }
    }
    uPort = DEFAULT_PORT.get(scheme) === v ? null : v; // élision canonique du port par défaut
  }
  return q;
}

/** Parse une URL ABSOLUE [s,e) — true = identité structurelle valide (uScheme/uHost/uPort
 * posés, path/query/fragment délégués à parseRest) ; false = URL entière pourrie. */
function parseAbsolute(d: D, cu: CUrl, s: number, e: number): boolean {
  resetU();
  const { buf } = d;
  let p = s;
  if (p >= e || !isAlpha(buf[p])) { diag(d, 'scheme absent ou malformé'); return false; }
  p++;
  while (p < e && schemeChar(buf[p])) p++;
  if (p >= e || buf[p] !== 0x3a) { diag(d, 'scheme absent ou malformé'); return false; }
  const scheme = lowerSpan(buf, s, p);
  if (cu.scheme !== null && scheme.length > cu.scheme.stringCap) {
    diag(d, `scheme déborde le cap (${cu.scheme.stringCap}) — identité non tronquable`);
    return false;
  }
  p++;
  if (!(p + 1 < e && buf[p] === 0x2f && buf[p + 1] === 0x2f)) {
    diag(d, 'URL non hiérarchique (subset : scheme://…)');
    return false;
  }
  p += 2;
  p = parseAuthority(d, cu, scheme, p, e);
  if (p < 0) return false;
  uScheme = scheme;
  parseRest(d, cu, p, e);
  return true;
}

// ── parse : composantes de DONNÉE (path/query/fragment) — pourri par-composante ─────────

/** Un segment PLEINEMENT décodé + sa longueur décodée en octets + sa position DE FIL —
 * l'épreuve de cap vient APRÈS dot-removal (r2-F1 : une troncature ne doit jamais
 * fabriquer/détruire un point). r3-F1 : TOUS les diags de path indexent la position de
 * FIL `wi` (pré-dot-removal — là où le problème est dans la trame) ; la valeur livrée et
 * le diag peuvent différer d'index quand des dot-segments replient le chemin (documenté). */
interface Seg { readonly s: string | null; readonly b: number; readonly wi: number }

/** Découpe [from,to) sur '/' et décode chaque segment EN PLEIN (cap ≥ brut ⇒ jamais
 * tronqué ici). Backslash nu → segment na (r2-F3 : séparateur WHATWG, donnée = %5C). */
function splitSegs(d: D, from: number, to: number): Seg[] {
  const { buf } = d;
  const segs: Seg[] = [];
  let segStart = from;
  for (let i = from; i <= to; i++) {
    if (i === to || buf[i] === 0x2f) {
      let bs = false;
      for (let j = segStart; j < i; j++) {
        if (buf[j] === 0x5c) { bs = true; break; }
      }
      if (bs) {
        diagAt(d, `.path[${segs.length}]`, 'backslash nu dans un segment (séparateur WHATWG) — une donnée s\'écrit %5C');
        segs.push({ s: null, b: 0, wi: segs.length });
      } else {
        const sv = decodeComp(buf, segStart, i, i - segStart + 1, false);
        if (sv === null) { diagAt(d, `.path[${segs.length}]`, compReason); segs.push({ s: null, b: 0, wi: segs.length }); }
        else segs.push({ s: sv, b: compBytes, wi: segs.length });
      }
      segStart = i + 1;
    }
  }
  return segs;
}

const SEG_EMPTY: Seg = { s: '', b: 0, wi: -1 }; // le slash terminal ne diagnostique jamais

/** remove_dot_segments (RFC 3986 §5.2.4) sur segments PLEINEMENT décodés (`%2e` EST un
 * point — WHATWG ; r2-F1 : AVANT toute épreuve de cap — les points structurels sont
 * immunisés des bornes), avec la règle du dernier segment (`.`/`..` en fin → slash). */
function dotRemove(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i].s;
    const last = i === segs.length - 1;
    if (s === '.') { if (last) out.push(SEG_EMPTY); continue; }
    if (s === '..') { if (out.length > 0) out.pop(); if (last) out.push(SEG_EMPTY); continue; }
    out.push(segs[i]);
  }
  return out;
}

/** dot-removal → collapse racine → cap d'IDENTITÉ par segment (na fail-closed, JAMAIS
 * tronqué — r2-F1) → cardinal S (na, doctrine vec Json — ≠ troncature Csv l.167). */
function finishPath(d: D, cu: CUrl, raw: Seg[]): WireValue {
  const dotted = dotRemove(raw);
  if (dotted.length === 1 && dotted[0].s === '') return []; // '/' canonique = racine = []
  const elCap = cu.path === null ? DEFAULT_STRING_CAP : cu.path.elCap;
  const out: WireValue[] = [];
  for (let i = 0; i < dotted.length; i++) {
    const g = dotted[i];
    if (g.s !== null && g.b > elCap) {
      // r3-F1 : index de FIL (wi) — la MÊME convention que les diags de splitSegs
      diagAt(d, `.path[${g.wi}]`, `segment déborde le cap (${elCap}) — identité non tronquable`);
      out.push(null);
    } else out.push(g.s);
  }
  if (cu.path !== null && out.length > cu.path.n) {
    diagAt(d, '.path', `path déborde le cardinal ${cu.path.n} → na`);
    return null;
  }
  return out;
}

/** Segments d'un span de path COMMENÇANT par '/' — plein décodage, dots, caps d'identité. */
function parsePath(d: D, cu: CUrl, from: number, to: number): WireValue {
  return finishPath(d, cu, splitSegs(d, from + 1, to));
}

/** Paires k=v d'un span de query (sans le '?') — `+` = espace, paires vides sautées,
 * k pourri → ÉLÉMENT na ; v pourri → v na (l'élément survit) ; required k/v → fail. */
function parseQuery(d: D, cu: CUrl, from: number, to: number): WireValue {
  const { buf } = d;
  const q = cu.query;
  const kCap = q === null ? DEFAULT_STRING_CAP : q.kCap;
  const vCap = q === null ? DEFAULT_STRING_CAP : q.vCap;
  const pairs: WireValue[] = [];
  let a = from;
  while (a <= to) {
    let b = a;
    while (b < to && buf[b] !== 0x26) b++;
    if (b > a) { // les spans vides (`&&`, `?&`) sont sautés (WHATWG urlencoded)
      if (q !== null && pairs.length >= q.n) {
        diagAt(d, '.query', `query déborde le cardinal ${q.n} → na`);
        return null;
      }
      let eq = a;
      while (eq < b && buf[eq] !== 0x3d) eq++;
      const kv = decodeComp(buf, a, eq, eq - a + 1, true); // PLEIN — l'identité ne se tronque pas
      let pair: WireValue;
      if (kv === null) {
        diagAt(d, `.query[${pairs.length}]`, `k : ${compReason}`);
        pair = null; // k illisible = l'IDENTITÉ de la paire → élément na
      } else if (compBytes > kCap) {
        // r2-F1/F2 : une clé tronquée serait un AUTRE paramètre — na fail-closed, jamais tronquée
        diagAt(d, `.query[${pairs.length}]`, `k déborde le cap (${kCap}) — identité non tronquable`);
        pair = null;
      } else {
        let vv: WireValue = '';
        if (eq < b) {
          const dv = decodeComp(buf, eq + 1, b, vCap, true);
          if (dv === null) { diagAt(d, `.query[${pairs.length}]`, `v : ${compReason}`); vv = null; }
          else {
            if (compTruncated) diagAt(d, `.query[${pairs.length}]`, `v tronqué au cap (${vCap})`);
            vv = dv;
          }
        }
        pair = { k: kv, v: vv };
      }
      if (q !== null) { // required sur k/v (§189) — structurel, miroir record-dans-vec Json
        const pk = pair === null ? null : (pair as { k: WireValue }).k;
        const pv = pair === null ? null : (pair as { v: WireValue }).v;
        if (q.kRequired && pk === null) { d.path.push('.query', pairs.length, '.k'); fail(d, 'required : composante na'); d.path.pop(); d.path.pop(); d.path.pop(); return null; }
        if (q.vRequired && pv === null) { d.path.push('.query', pairs.length, '.v'); fail(d, 'required : composante na'); d.path.pop(); d.path.pop(); d.path.pop(); return null; }
      }
      pairs.push(pair);
    }
    a = b + 1;
  }
  return pairs;
}

/** path/query/fragment depuis p (positionné après l'autorité). Composantes NON déclarées :
 * sautées STRUCTURELLEMENT (projection §4.1 — jamais jugées en contenu). */
function parseRest(d: D, cu: CUrl, p: number, e: number): void {
  const { buf } = d;
  uPath = [];
  if (p < e && buf[p] === 0x2f) {
    const p0 = p;
    while (p < e && buf[p] !== 0x3f && buf[p] !== 0x23) p++;
    if (cu.path !== null) uPath = parsePath(d, cu, p0, p);
  } else if (p < e && buf[p] !== 0x3f && buf[p] !== 0x23) {
    // impossible par construction (l'autorité s'arrête sur / ? # ou fin) — défense totale
    while (p < e && buf[p] !== 0x3f && buf[p] !== 0x23) p++;
  }
  uQuery = null;
  if (p < e && buf[p] === 0x3f) {
    p++;
    const q0 = p;
    while (p < e && buf[p] !== 0x23) p++;
    if (cu.query !== null) uQuery = parseQuery(d, cu, q0, p);
  }
  uFragment = null;
  if (p < e && buf[p] === 0x23) {
    if (cu.fragment !== null) {
      const f = decodeComp(buf, p + 1, e, cu.fragment.stringCap, false);
      if (f === null) diagAt(d, '.fragment', compReason);
      else {
        if (compTruncated) diagAt(d, '.fragment', `fragment tronqué au cap (${cu.fragment.stringCap})`);
        uFragment = f;
      }
    }
  }
}

// ── assemblage : projection + required (§189) ───────────────────────────────────────────

function assemble(d: D, cu: CUrl): WireValue {
  const rec: Record<string, WireValue> = {};
  for (const f of cu.fields) {
    let v: WireValue = null;
    switch (f.comp) {
      case UComp.Scheme: v = uScheme; break;
      case UComp.Host: v = uHost; break;
      case UComp.Port: v = uPort; break;
      case UComp.Path: v = uPath; break;
      case UComp.Query: v = uQuery; break;
      case UComp.Fragment: v = uFragment; break;
      default: diagAt(d, f.seg, 'champ hors forme canonique Url — na'); break; // refusé au hash
    }
    if (f.protoTrap) Object.defineProperty(rec, f.name, { value: v, enumerable: true, writable: true, configurable: true });
    else rec[f.name] = v;
  }
  for (const f of cu.fields) {
    const req = f.comp === UComp.Scheme ? cu.scheme?.required
      : f.comp === UComp.Host ? cu.host?.required
      : f.comp === UComp.Port ? cu.port?.required
      : f.comp === UComp.Path ? cu.path?.required
      : f.comp === UComp.Query ? cu.query?.required
      : f.comp === UComp.Fragment ? cu.fragment?.required
      : false;
    const cur = Object.hasOwn(rec, f.name) ? rec[f.name] : null;
    if (req === true && cur === null) {
      d.path.push(f.seg);
      fail(d, 'required : composante na/absente');
      d.path.pop();
      return null;
    }
  }
  return rec;
}

// ── décodage : une trame = UNE URL absolue ──────────────────────────────────────────────

export function decodeUrl(schema: WireSchema, view: ByteView): DecodeResult {
  if (!isFresh(view)) {
    return { err: { field: '$', reason: 'vue périmée (tick clos avant décodage)' }, diags: [], diagsDropped: 0 };
  }
  const cu = compile(schema);
  if (cu === null) { // r4-F1 : le codec ATTESTE la projection dans CE kind
    return { err: { field: '$', reason: 'schéma Url : cible record canonique (§4.4) exigée' }, diags: [], diagsDropped: 0 };
  }
  const d: D = {
    buf: view.buf, base: view.off, end: view.off + view.len, view,
    diags: [], diagsDropped: 0, err: null, path: [],
  };
  let s = d.base, e = d.end;
  while (s < e && d.buf[s] <= 0x20) s++; // trim WHATWG (C0-or-space, deux bouts)
  while (e > s && d.buf[e - 1] <= 0x20) e--;
  if (s >= e) {
    if (cu.rootRequired) fail(d, 'trame vide sur cible required');
    return finish(d, null);
  }
  const okp = parseAbsolute(d, cu, s, e);
  const v = okp && d.err === null ? assemble(d, cu) : null;
  if (d.err === null && cu.rootRequired && v === null) fail(d, 'required : valeur racine na');
  return finish(d, v);
}

// ── résolution relative (RFC 3986 §5.2 — base = câblage, ref = fil) ─────────────────────

let uErrBox: string | null = null;

/** string | ByteView fraîche | Uint8Array → string (wireString) ; null = illisible. */
function baseStr(v: WireValue): string | null {
  if (v === null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && (isView(v) || v instanceof Uint8Array)) return wireString(v);
  return null;
}

function validSchemeText(s: string): boolean {
  if (s.length === 0 || !isAlpha(s.charCodeAt(0))) return false;
  for (let i = 1; i < s.length; i++) if (!schemeChar(s.charCodeAt(i))) return false;
  return true;
}

function validHostText(s: string): boolean {
  if (s.length === 0) return false;
  if (s.charCodeAt(0) === 0x5b) { // [IPv6]
    if (s.length < 3 || s.charCodeAt(s.length - 1) !== 0x5d) return false;
    for (let i = 1; i < s.length - 1; i++) if (!ipv6Char(s.charCodeAt(i))) return false;
    return true;
  }
  for (let i = 0; i < s.length; i++) {
    const b = s.charCodeAt(i);
    if (b >= 0x80 || b === 0x25 || b <= 0x20 || b === 0x7f || b === 0x3a || hostForbidden(b)) return false;
  }
  return true;
}

export function resolveUrl(schema: WireSchema, base: WireValue, ref: ByteView): DecodeResult {
  if (!isFresh(ref)) {
    return { err: { field: '$', reason: 'vue périmée (ref) — tick clos avant résolution' }, diags: [], diagsDropped: 0 };
  }
  const cu = compile(schema);
  if (cu === null) {
    return { err: { field: '$', reason: 'schéma Url : cible record canonique (§4.4) exigée' }, diags: [], diagsDropped: 0 };
  }
  const d: D = {
    buf: ref.buf, base: ref.off, end: ref.off + ref.len, view: ref,
    diags: [], diagsDropped: 0, err: null, path: [],
  };
  // — la BASE est du CÂBLAGE (fournie par l'app) : invalide ⇒ err, jamais na (doctrine N3)
  const brec = typeof base === 'object' && base !== null && !Array.isArray(base) && !isDec(base) && !isView(base) && !(base instanceof Uint8Array)
    ? base as Record<string, WireValue> : null;
  if (brec === null) { fail(d, 'base Url : record attendu'); return finish(d, null); }
  const bScheme0 = Object.hasOwn(brec, 'scheme') ? baseStr(brec.scheme) : null;
  const bHost0 = Object.hasOwn(brec, 'host') ? baseStr(brec.host) : null;
  if (bScheme0 === null || bHost0 === null) { fail(d, 'base insuffisante (scheme+host lisibles requis)'); return finish(d, null); }
  const bScheme = bScheme0.toLowerCase();
  const bHost = bHost0.toLowerCase();
  if (!validSchemeText(bScheme) || !validHostText(bHost)) { fail(d, 'base invalide (scheme/host hors grammaire)'); return finish(d, null); }
  // r3-F2 : les branches PASSTHROUGH (ref ''/#/?) copient la base — elle ne doit donc
  // JAMAIS porter ce que decodeUrl(même schéma) n'aurait pu produire (dot-segments, [''],
  // identités sur-cap, cardinaux débordés : r5-F2 tiendrait sinon par le câblage). Les na
  // de paires/segments... : un decode PEUT les produire — mais un path na → err déjà.
  if (cu.scheme !== null && bScheme.length > cu.scheme.stringCap) { fail(d, 'base : scheme hors cap du schéma'); return finish(d, null); }
  if (cu.host !== null && bHost.length > cu.host.stringCap) { fail(d, 'base : host hors cap du schéma'); return finish(d, null); }
  let bPort: number | null = null;
  if (Object.hasOwn(brec, 'port') && brec.port !== null) {
    const p = brec.port;
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 0 || p > 65535) { fail(d, 'base : port invalide'); return finish(d, null); }
    bPort = DEFAULT_PORT.get(bScheme) === p ? null : p;
  }
  let bPath: Seg[] = [];
  if (Object.hasOwn(brec, 'path')) {
    if (brec.path === null) { fail(d, 'base : path na (résoudre sur de l\'inconnu est un bug d\'appelant)'); return finish(d, null); }
    if (!Array.isArray(brec.path)) { fail(d, 'base : path : vec(string) attendu'); return finish(d, null); }
    const segs: Seg[] = [];
    for (let i = 0; i < brec.path.length; i++) {
      const sv = baseStr(brec.path[i]);
      if (sv === null) { fail(d, `base : path[${i}] illisible`); return finish(d, null); }
      if (sv === '.' || sv === '..') { fail(d, `base : path[${i}] non canonique (dot-segment) — une base sort de decodeUrl/resolveUrl`); return finish(d, null); }
      const bb = utf8Len(sv);
      if (cu.path !== null && bb > cu.path.elCap) { fail(d, `base : path[${i}] hors cap du schéma`); return finish(d, null); }
      segs.push({ s: sv, b: bb, wi: i });
    }
    if (segs.length === 1 && segs[0].s === '') { fail(d, 'base : path [\'\'] non canonique (la racine s\'écrit [])'); return finish(d, null); }
    if (cu.path !== null && segs.length > cu.path.n) { fail(d, 'base : path déborde le cardinal du schéma'); return finish(d, null); }
    bPath = segs;
  }
  let bQuery: WireValue = null;
  if (Object.hasOwn(brec, 'query') && brec.query !== null) {
    if (!Array.isArray(brec.query)) { fail(d, 'base : query : vec(record{k,v}) attendu'); return finish(d, null); }
    const pairs: WireValue[] = [];
    for (let i = 0; i < brec.query.length; i++) {
      const el = brec.query[i];
      if (el === null) { pairs.push(null); continue; } // paire na de la base — préservée telle quelle
      const erec = typeof el === 'object' && !Array.isArray(el) && !isDec(el) && !isView(el) && !(el instanceof Uint8Array)
        ? el as Record<string, WireValue> : null;
      if (erec === null) { fail(d, `base : query[${i}] : record{k,v} attendu`); return finish(d, null); }
      const kk = Object.hasOwn(erec, 'k') ? baseStr(erec.k) : null;
      if (kk === null) { fail(d, `base : query[${i}].k illisible`); return finish(d, null); }
      const rawV = Object.hasOwn(erec, 'v') ? erec.v : null;
      const vv = rawV === null ? null : baseStr(rawV);
      if (rawV !== null && vv === null) { fail(d, `base : query[${i}].v illisible`); return finish(d, null); }
      if (cu.query !== null && utf8Len(kk) > cu.query.kCap) { fail(d, `base : query[${i}].k hors cap du schéma`); return finish(d, null); }
      pairs.push({ k: kk, v: vv });
    }
    if (cu.query !== null && pairs.length > cu.query.n) { fail(d, 'base : query déborde le cardinal du schéma'); return finish(d, null); }
    bQuery = pairs;
  }
  // — le REF est du FIL : pourri ⇒ na (contenu)
  const { buf } = d;
  let s = d.base, e = d.end;
  while (s < e && buf[s] <= 0x20) s++;
  while (e > s && buf[e - 1] <= 0x20) e--;
  let ok = true;
  if (s >= e) { // ref vide : la base moins le fragment (RFC 5.2.2)
    resetU();
    uScheme = bScheme; uHost = bHost; uPort = bPort; uPath = bPath.map((g) => g.s); uQuery = bQuery;
  } else if (buf[s] === 0x23) { // '#f' : tout de la base + fragment du ref
    resetU();
    uScheme = bScheme; uHost = bHost; uPort = bPort; uPath = bPath.map((g) => g.s); uQuery = bQuery;
    if (cu.fragment !== null) {
      const f = decodeComp(buf, s + 1, e, cu.fragment.stringCap, false);
      if (f === null) diagAt(d, '.fragment', compReason);
      else {
        if (compTruncated) diagAt(d, '.fragment', `fragment tronqué au cap (${cu.fragment.stringCap})`);
        uFragment = f;
      }
    }
  } else if (buf[s] === 0x3f) { // '?q' : path de la base, query+fragment du ref
    resetU();
    uScheme = bScheme; uHost = bHost; uPort = bPort; uPath = bPath.map((g) => g.s);
    let p = s + 1;
    const q0 = p;
    while (p < e && buf[p] !== 0x23) p++;
    if (cu.query !== null) uQuery = parseQuery(d, cu, q0, p);
    if (p < e && cu.fragment !== null) {
      const f = decodeComp(buf, p + 1, e, cu.fragment.stringCap, false);
      if (f === null) diagAt(d, '.fragment', compReason);
      else {
        if (compTruncated) diagAt(d, '.fragment', `fragment tronqué au cap (${cu.fragment.stringCap})`);
        uFragment = f;
      }
    }
  } else if (s + 1 < e && buf[s] === 0x2f && buf[s + 1] === 0x2f) { // '//h…' : scheme de la base
    resetU();
    const p = parseAuthority(d, cu, bScheme, s + 2, e);
    if (p < 0) ok = false;
    else { uScheme = bScheme; parseRest(d, cu, p, e); }
  } else {
    // scheme absolu ? (alpha puis schemeChar* puis ':' AVANT tout / ? #)
    let sc = -1;
    if (isAlpha(buf[s])) {
      let p = s + 1;
      while (p < e && schemeChar(buf[p])) p++;
      if (p < e && buf[p] === 0x3a) sc = p;
    }
    if (sc >= 0) {
      ok = parseAbsolute(d, cu, s, e); // subset : « g:h » non hiérarchique → na (documenté)
    } else { // chemin relatif ou absolu : merge RFC 5.2.3 + dot-removal
      resetU();
      uScheme = bScheme; uHost = bHost; uPort = bPort;
      let hash = s;
      while (hash < e && buf[hash] !== 0x23) hash++;
      let qm = s;
      while (qm < hash && buf[qm] !== 0x3f) qm++;
      const pathEnd = qm < hash ? qm : hash;
      if (cu.path !== null) {
        if (buf[s] === 0x2f) { // path absolu : remplace
          uPath = parsePath(d, cu, s, pathEnd);
        } else { // merge RFC 5.2.3 — MÊME pipeline que decodeUrl (r2-F1/F3 : plein décodage,
          const refSegs = splitSegs(d, s, pathEnd); // dots AVANT caps, backslash refusé)
          const merged = bPath.slice(0, bPath.length > 0 ? bPath.length - 1 : 0).concat(refSegs)
            .map((g, i): Seg => ({ s: g.s, b: g.b, wi: i })); // r3-F1 : positions du chemin FUSIONNÉ
          uPath = finishPath(d, cu, merged);
        }
      } else uPath = [];
      uQuery = null; // R.path non vide ⇒ T.query = R.query (définie ou PAS — jamais la base)
      if (qm < hash && cu.query !== null) uQuery = parseQuery(d, cu, qm + 1, hash);
      uFragment = null;
      if (hash < e && cu.fragment !== null) {
        const f = decodeComp(buf, hash + 1, e, cu.fragment.stringCap, false);
        if (f === null) diagAt(d, '.fragment', compReason);
        else {
          if (compTruncated) diagAt(d, '.fragment', `fragment tronqué au cap (${cu.fragment.stringCap})`);
          uFragment = f;
        }
      }
    }
  }
  const v = ok && d.err === null ? assemble(d, cu) : null;
  if (d.err === null && cu.rootRequired && v === null) fail(d, 'required : valeur racine na');
  return finish(d, v);
}

// ── ENCODE symétrique : sérialisation canonique (I7 — mêmes octets partout) ─────────────

const HEXU = '0123456789ABCDEF';

function putPct(b: number): void {
  put(0x25);
  put(HEXU.charCodeAt(b >> 4));
  put(HEXU.charCodeAt(b & 0x0f));
}

const unreserved = (b: number): boolean =>
  (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39) ||
  b === 0x2d || b === 0x2e || b === 0x5f || b === 0x7e;

function mkSafe(extra: string): Set<number> {
  const s = new Set<number>();
  for (let i = 0; i < extra.length; i++) s.add(extra.charCodeAt(i));
  return s;
}
// ensembles par-composante (pchar RFC 3986, moins les délimiteurs AMBIGUS de chaque position)
const SEG_SAFE = mkSafe("!$&'()*+,;=:@");
const QK_SAFE = mkSafe("!$'()*,;:@/?"); // sans & = + % #
const QV_SAFE = mkSafe("!$'()*,;:@/?="); // '=' légal dans un v (le split est au PREMIER '=')
const FRAG_SAFE = mkSafe("!$&'()*+,;=:@/?");

/** Émet `s` %-encodée : octets UTF-8, sûrs → bruts, sinon %XX MAJUSCULES (espace → %20 —
 * jamais `+` dans l'URL, le canon sans ambiguïté ; orphelin de surrogate → U+FFFD). */
function putEnc(s: string, safe: Set<number>): void {
  for (let i = 0; i < s.length; i++) {
    let cp = s.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) {
      if (unreserved(cp) || safe.has(cp)) put(cp);
      else putPct(cp);
    } else if (cp < 0x800) {
      putPct(0xc0 | (cp >> 6)); putPct(0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      putPct(0xe0 | (cp >> 12)); putPct(0x80 | ((cp >> 6) & 0x3f)); putPct(0x80 | (cp & 0x3f));
    } else {
      putPct(0xf0 | (cp >> 18)); putPct(0x80 | ((cp >> 12) & 0x3f)); putPct(0x80 | ((cp >> 6) & 0x3f)); putPct(0x80 | (cp & 0x3f));
    }
  }
}

function encStr(v: WireValue, path: string, what: string): string | null {
  uErrBox = null;
  if (typeof v === 'string') return v;
  if (v !== null && typeof v === 'object' && isView(v)) {
    const s = isFresh(v) ? wireString(v) : null;
    uErrBox = s === null ? `${path} : ${what} : vue périmée ou non-UTF-8 à l'encodage` : null;
    return s;
  }
  if (v instanceof Uint8Array) {
    const s = wireString(v);
    uErrBox = s === null ? `${path} : ${what} : octets non-UTF-8 à l'encodage` : null;
    return s;
  }
  uErrBox = `${path} : ${what} : string attendue`;
  return null;
}

export function encodeUrl(schema: WireSchema, value: WireValue): EncodeResult {
  const cu = compile(schema);
  if (cu === null) return { encErr: '$ : schéma Url : cible record canonique (§4.4) exigée' };
  if (value === null) return { encErr: '$ : record Url attendu (na inexprimable — l\'URL n\'a pas de littéral null)' };
  const rec = typeof value === 'object' && !Array.isArray(value) && !isDec(value) && !isView(value) && !(value instanceof Uint8Array)
    ? value as Record<string, WireValue> : null;
  if (rec === null) return { encErr: '$ : record Url attendu à l\'encodage' };
  const read = (name: string): WireValue => (Object.hasOwn(rec, name) ? rec[name] ?? null : null);
  // scheme + host : l'IDENTITÉ — requis, validés, minusculés (canonicalisation bidirectionnelle)
  if (cu.scheme === null || cu.host === null) return { encErr: '$ : scheme+host doivent être DÉCLARÉS pour encoder une Url' };
  const sv = read('scheme');
  if (sv === null) return { encErr: '$.scheme : requis à l\'encodage (na)' };
  const s0 = encStr(sv, '$.scheme', 'scheme');
  if (s0 === null) return { encErr: uErrBox as string };
  const scheme = s0.toLowerCase();
  if (!validSchemeText(scheme)) return { encErr: '$.scheme : hors grammaire ([a-z][a-z0-9+.-]*)' };
  if (scheme.length > cu.scheme.stringCap) { // r2-F2 : la porte du décode, côté producteur
    return { encErr: `$.scheme : déborde le cap (${cu.scheme.stringCap}) — identité non tronquable` };
  }
  const hv = read('host');
  if (hv === null) return { encErr: '$.host : requis à l\'encodage (na)' };
  const h0 = encStr(hv, '$.host', 'host');
  if (h0 === null) return { encErr: uErrBox as string };
  const host = h0.toLowerCase();
  if (!validHostText(host)) return { encErr: '$.host : hors grammaire (reg-name ASCII ou [IPv6])' };
  if (host.length > cu.host.stringCap) { // r2-F2 : miroir du « identité non tronquable » décode
    return { encErr: `$.host : déborde le cap (${cu.host.stringCap}) — identité non tronquable` };
  }
  sinkReset();
  putEnc(scheme, SEG_SAFE); // grammaire ASCII sûre — putEnc n'y touche pas (déterminisme)
  put(0x3a); put(0x2f); put(0x2f);
  for (let i = 0; i < host.length; i++) put(host.charCodeAt(i)); // charset validé ASCII
  const pv = cu.port !== null ? read('port') : null;
  if (pv !== null) {
    if (typeof pv !== 'number' || !Number.isInteger(pv) || pv < 0 || pv > 65535) {
      return { encErr: '$.port : entier 0..65535 attendu' };
    }
    if (DEFAULT_PORT.get(scheme) !== pv) { // élision canonique
      put(0x3a);
      putEnc(String(pv), SEG_SAFE);
    }
  }
  const pathV = cu.path !== null ? read('path') : null;
  if (cu.path !== null && Object.hasOwn(rec, 'path') && rec.path === null) {
    return { encErr: '$.path : na inexprimable (la racine s\'écrit [])' };
  }
  if (pathV === null) put(0x2f); // path non déclaré/absent → racine canonique
  else {
    if (!Array.isArray(pathV)) return { encErr: '$.path : vec(string) attendu' };
    if (pathV.length > (cu.path as { n: number }).n) return { encErr: `$.path : vec de ${pathV.length} > cardinal ${(cu.path as { n: number }).n}` };
    if (pathV.length === 0) put(0x2f);
    else if (pathV.length === 1 && pathV[0] === '') return { encErr: '$.path : chemin [\'\'] ambigu (la racine s\'écrit [])' };
    else {
      for (let i = 0; i < pathV.length; i++) {
        const seg = encStr(pathV[i], `$.path[${i}]`, 'segment');
        if (seg === null) return { encErr: uErrBox ?? `$.path[${i}] : segment na inexprimable` };
        if (seg === '.' || seg === '..') return { encErr: `$.path[${i}] : segment point non représentable (re-parserait en dot-segment)` };
        if (utf8Len(seg) > (cu.path as { elCap: number }).elCap) { // r2-F1/F2
          return { encErr: `$.path[${i}] : segment déborde le cap (${(cu.path as { elCap: number }).elCap}) — identité non tronquable` };
        }
        put(0x2f);
        putEnc(seg, SEG_SAFE);
      }
    }
  }
  const qv = cu.query !== null ? read('query') : null;
  if (cu.query !== null && Object.hasOwn(rec, 'query') && rec.query !== null) {
    if (!Array.isArray(qv)) return { encErr: '$.query : vec(record{k,v}) attendu' };
    const qcfg = cu.query as { n: number; kCap: number };
    if (qv.length > qcfg.n) return { encErr: `$.query : vec de ${qv.length} > cardinal ${qcfg.n}` }; // r2-F2
    put(0x3f);
    for (let i = 0; i < qv.length; i++) {
      const el = qv[i];
      if (el === null) return { encErr: `$.query[${i}] : paire na inexprimable` };
      const erec = typeof el === 'object' && !Array.isArray(el) && !isDec(el) && !isView(el) && !(el instanceof Uint8Array)
        ? el as Record<string, WireValue> : null;
      if (erec === null) return { encErr: `$.query[${i}] : record{k,v} attendu` };
      const kk = encStr(Object.hasOwn(erec, 'k') ? erec.k ?? null : null, `$.query[${i}].k`, 'k');
      if (kk === null) return { encErr: uErrBox ?? `$.query[${i}].k : na inexprimable` };
      if (utf8Len(kk) > qcfg.kCap) return { encErr: `$.query[${i}].k : déborde le cap (${qcfg.kCap}) — identité non tronquable` }; // r2-F2
      const rawV = Object.hasOwn(erec, 'v') ? erec.v ?? null : null;
      if (i > 0) put(0x26);
      putEnc(kk, QK_SAFE);
      if (rawV === null) return { encErr: `$.query[${i}].v : na inexprimable ('' s'écrit sans '=')` };
      const vvs = encStr(rawV, `$.query[${i}].v`, 'v');
      if (vvs === null) return { encErr: uErrBox as string };
      if (vvs !== '' || kk === '') { // v:'' → clé nue (canon §5.4 : `?y` reste `?y`) — SAUF
        put(0x3d); // k vide : `=` émis (r1-F1 : la paire {k:'',v:''} émettait ZÉRO octet, le
        putEnc(vvs, QV_SAFE); // span vide disparaissait au re-décodage — symétrie r5-F2 rompue)
      }
    }
  }
  const fv = cu.fragment !== null ? read('fragment') : null;
  if (fv !== null) {
    const fs = encStr(fv, '$.fragment', 'fragment');
    if (fs === null) return { encErr: uErrBox as string };
    put(0x23);
    putEnc(fs, FRAG_SAFE);
  }
  return { bytes: sinkTake() };
}

// ── form-urlencode : encode du Body.Form (§2.3) — sérialiseur WHATWG urlencoded ─────────

interface CFormCol { readonly name: string; readonly keyText: string; readonly spec: LeafSpec; readonly seg: string }
const FORM_COMPILED = new WeakMap<WireSchema, CFormCol[] | null>();

function compileForm(schema: WireSchema): CFormCol[] | null {
  const hit = FORM_COMPILED.get(schema);
  if (hit !== undefined) return hit;
  const k = schema.kind;
  let cols: CFormCol[] | null = null;
  if (k.k === 'record' && k.fields.length >= 1) { // « β = record applicatif (≥ 1 champ) » (§2.3)
    cols = k.fields.map((f): CFormCol => ({
      name: f.name,
      keyText: schema.meta?.fields?.[f.name]?.wireKey ?? f.name, // la clé de FORMULAIRE (renommage §4.4)
      spec: classifyLeaf(f.kind),
      seg: '.' + f.name,
    }));
  }
  FORM_COMPILED.set(schema, cols);
  return cols;
}

/** Octet sûr du sérialiseur application/x-www-form-urlencoded WHATWG : alphanum * - . _ */
const formSafe = (b: number): boolean =>
  (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39) ||
  b === 0x2a || b === 0x2d || b === 0x2e || b === 0x5f;

function putFormEnc(s: string): void {
  for (let i = 0; i < s.length; i++) {
    let cp = s.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) {
      if (formSafe(cp)) put(cp);
      else if (cp === 0x20) put(0x2b); // espace → '+' (WHATWG urlencoded)
      else putPct(cp);
    } else if (cp < 0x800) {
      putPct(0xc0 | (cp >> 6)); putPct(0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      putPct(0xe0 | (cp >> 12)); putPct(0x80 | ((cp >> 6) & 0x3f)); putPct(0x80 | (cp & 0x3f));
    } else {
      putPct(0xf0 | (cp >> 18)); putPct(0x80 | ((cp >> 12) & 0x3f)); putPct(0x80 | ((cp >> 6) & 0x3f)); putPct(0x80 | (cp & 0x3f));
    }
  }
}

export function encodeForm(schema: WireSchema, value: WireValue): EncodeResult {
  const cols = compileForm(schema);
  if (cols === null) return { encErr: '$ : Body.Form : record applicatif (≥ 1 champ) exigé (§2.3)' };
  const rec = typeof value === 'object' && value !== null && !Array.isArray(value) && !isDec(value) && !isView(value) && !(value instanceof Uint8Array)
    ? value as Record<string, WireValue> : null;
  if (rec === null) return { encErr: '$ : record attendu à l\'encodage Form' };
  for (const c of cols) {
    if (leafDead(c.spec)) return { encErr: `$${c.seg} : champ Form non-feuille/hors-fil (le formulaire est PLAT)` };
  }
  sinkReset();
  let emitted = 0;
  for (const c of cols) { // ordre du SCHÉMA (I7 — jamais l'ordre d'itération de l'objet)
    const fv = Object.hasOwn(rec, c.name) ? rec[c.name] ?? null : null; // r6-F-A
    if (fv === null) continue; // na → paire OMISE (pas de littéral null en urlencoded)
    const r = leafToText(c.spec, fv, '$' + c.seg);
    if ('err' in r) return { encErr: r.err };
    if (r.ok === null) continue;
    if (emitted > 0) put(0x26);
    putFormEnc(c.keyText);
    put(0x3d);
    putFormEnc(r.ok);
    emitted++;
  }
  return { bytes: sinkTake() };
}
