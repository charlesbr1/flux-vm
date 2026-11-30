// src/flux/net/spec.ts — N7 flux-net : la DESCRIPTION DE CONNEXION INERTE (§2.3) +
// validation totale + classification Hot/Reopen par champ FEUILLE + réconciliation par
// `connKey` (le diff d'abonnements « façon Elm », §2.2).
//
// ── Ce que ce module EST (et n'est pas) ────────────────────────────────────────────────
// `NetSpec` (§2.3) est « LA description d'une connexion — un seul record ». Ce module en
// est le MIROIR HOST-FORM : une donnée INERTE (ocap — l'hôte seul tient le fd ; le script
// n'en tient qu'un descripteur, §3 « le schéma EST le kind »). Il ne CONNECTE rien (c'est la
// session N11) et n'exécute aucune contre-pression (c'est le pipeline N8) : il DÉCRIT,
// VALIDE, CLASSE et DIFFE. Trois livrables, tous purs/totaux/déterministes (I7) :
//
//   1. `buildNetSpec(input) → {ok:NetSpecDesc} | {err:[raisons]}` — le validateur TOTAL
//      (jamais un throw ; liste de raisons comme `validateWireSchema` N3). Il assainit tout
//      cap (totalité §), atteste codec↔schema via la porte SCELLÉE `validateWireSchema`, et
//      surtout VALIDE LE TEMPLATE D'URL (§2.3 `params`) : les `{var}` RFC 6570 Niveau-1 sont
//      CONFINÉS aux positions QUERY/VALEUR — l'autorité (schéma://hôte) reste donc LITTÉRALE,
//      d'où « pas de forge de destination » (la garantie de position, PAS le seul encodage).
//   2. `reconcileSpec(old,new) → Reconciliation` — à `connKey` CONSTANT : reconnecte ssi un
//      champ **Reopen** change, sinon applique **Hot** à chaud (§2.2). SSOT = `LEAF_TABLE` +
//      le walk structurel du transport (l'asymétrie `Ws.subscribe` AJOUT=Hot / RETRAIT=Reopen).
//   3. `reconcileSet(old,new) → SetDiff` — le diff d'abonnements keyé (start/stop/update),
//      clés en ordre TRIÉ (déterminisme) : « un `Sub` présent = connexion désirée, retiré =
//      fermée, le runtime diffant par `connKey` exactement comme Elm » (§2.2). N15 l'EXÉCUTE.
//
// ── La règle de classification Hot/Reopen — un SEUL principe (anti-dérive) ──────────────
// Un champ est **Hot** ssi l'appliquer à la connexion vivante est OBSERVABLEMENT ÉQUIVALENT
// à reconnecter ; sinon **Reopen**. Les deux listes EXPLICITES de §2.2 respectent ce principe :
//   Hot    = { back, heartbeat, timeout, pace, retry, progressEveryMs, Poll.interval
//              (timer ré-armé), Sse.lastEventId (graine), AJOUT d'une frame à Ws.subscribe }.
//   Reopen = { url, le CONSTRUCTEUR de protocol + ses champs d'identité (Ws.subprotocols,
//              Wt.poolMax, Http.*), auth, codec, schema, framing, accepts, params, range,
//              dest, RETRAIT d'une frame de Ws.subscribe }.
// Cinq feuilles que §2.2 NE cite dans AUCUNE liste, classées par le MÊME principe (résolution
// owner-déléguée 2026-07-17 — le raffinement : Hot = politique host-side d'actions FUTURES sans
// état accumulé ; Reopen = identité de connexion — transport/décodeur/destination/charge de
// requête/négocié-au-handshake) :
//   • `reconnect` (politique Backoff) → **Hot** : une politique host-side de RECONNEXION
//     FUTURE ; reconnecter pour installer « comment reconnecter » serait absurde, et la
//     nouvelle politique servirait au prochain échec dans les deux cas ⇒ équivalent.
//   • `maxBarsPerRequest` (plafond de page de backfill §7.3) → **Hot** : politique de requête
//     host-side pour des requêtes FUTURES (jumeau de `pace`/`retry`, déjà Hot).
//   • `idempotencyKey` → **Hot** : en-tête de retry-dedup PAR-REQUÊTE (§2.3, one-shot/mutation)
//     — INERTE sur tout type réconcilié persistant (un stream WS/SSE/Wt/Poll ne porte aucun
//     Idempotency-Key) ; sous paginate/backfill il ne régit que les requêtes FUTURES (N11
//     LATCHE la clé par requête EN VOL, comme l'URL). Reopen serait un drop OBSERVABLE d'une
//     connexion vive pour un champ à effet live nul — l'inverse du principe (jumeau de
//     `retry`/`pace`, PAS de `Http.*` : l'identité de charge de requête est range/method/body,
//     pas l'en-tête de dédup).
//   • Poll.dedupBy / Poll.kind → **Reopen** : dedupBy re-clé l'anneau de dédup host (état
//     accumulé périmé — hot-apply ≢ reconnexion), kind change le DÉCODEUR (jumeau de codec).
//
// ── Invariants portés ───────────────────────────────────────────────────────────────────
// • TOTALITÉ : 0 throw, tout cap ASSAINI (fail-closed), O(len) sur le template. Le validateur
//   RÉ-UTILISE `validateWireSchema` (SCELLÉ N3) — jamais de re-validation de kind divergente.
//   Le MODÈLE DE MENACE : tout input host-form OBJET-PLAT (JSON-désérialisable OU objet vivant
//   sans piège d'accès). buildNetSpec + reconcile ne throw/hang JAMAIS dessus — profondeur
//   (pile), CYCLE, ET PARTAGE de références (DAG « diamant » : profondeur finie, 2^d chemins)
//   sont bornés par un DOUBLE budget PROFONDEUR+VISITES (schemaTooComplex au build, deepEq au
//   reconcile), fail-safe (au-delà = « différent », jamais un changement manqué). Seul un objet
//   JS à getter `Symbol.toStringTag`/Proxy PIÉGÉ (throw sur accès de propriété) reste HORS
//   modèle — un attaquant in-realm throw depuis N'IMPORTE quel accès, indéfendable sans
//   envelopper chaque déréférence ; `show()` est néanmoins durci en défense.
// • A12 (arène/no-regex) : le scanner de template est un automate char-à-char, ZÉRO regex.
// • DÉTERMINISME (I7) : réconciliation = fonction pure de deux descripteurs ; les clés du set
//   sont TRIÉES avant diff ; aucun `Date.now`/`Math.random`.
// • SÉCURITÉ (« jamais une URL forgée » §2.3) : la contribution de N7 à la garantie est le
//   CONFINEMENT DE POSITION du `{var}` (autorité littérale). L'allowlist de domaine (N12) et
//   l'EXPANSION percent-encodée du template (N11/N13, via l'encodeur codec-url) sont AVAL —
//   documentées ici comme contrat, pas ré-implémentées.
// • FRONTIÈRES DE COUCHE : N7 valide la STRUCTURE + la SÛRETÉ d'un descripteur ; la
//   DISPONIBILITÉ runtime d'un transport/framing (wt/LenPrefixed = « later » §6.3) est gatée
//   par N15 (le moteur qui connecte vraiment) — le set de tags reste CLOS ici (§2.3), la
//   validation n'en police pas le périmètre v1.
//
// Réfs : DESIGN-flux-net.md §2.2 (Recv/connKey diff), §2.3 (Transport/NetSpec/params),
// §5.3 (BackPressure — descripteur ici, éviction en N8), §6.2 (presets), §7.2 (Auth).

import { kindEq } from '../lang/kinds.ts';
import { validateWireSchema, type WireSchema, type ValueCodecKind } from './schema.ts';
import { HARD_FRAME_CAP } from './framing.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. Les variants CLOS (§2.3) — tags par objet-const (un `const enum` ne passe pas
//    --experimental-strip-types ; patron `const … as const` + type, doctrine N5/N6).
// ════════════════════════════════════════════════════════════════════════════════════════

export const Method = { Get: 'Get', Post: 'Post', Put: 'Put', Patch: 'Patch', Delete: 'Delete', Head: 'Head' } as const;
export type MethodTag = typeof Method[keyof typeof Method];

export const CacheMode = { Default: 'Default', NoStore: 'NoStore', NoCache: 'NoCache', Reload: 'Reload' } as const;
export type CacheTag = typeof CacheMode[keyof typeof CacheMode];

export const DedupField = { Id: 'Id', Guid: 'Guid', Link: 'Link', Hash: 'Hash' } as const;
export type FieldTag = typeof DedupField[keyof typeof DedupField];

export const FeedKind = { RssAtom: 'RssAtom', JsonFeed: 'JsonFeed' } as const;
export type FeedKindTag = typeof FeedKind[keyof typeof FeedKind];

export const ParamKind = { string: 'string', num: 'num', decimal: 'decimal', time: 'time' } as const;
export type ParamType = typeof ParamKind[keyof typeof ParamKind];

/** Redirect (§2.3) — `FollowAll` porte un plafond de sauts const. */
export type Redirect =
  | { readonly tag: 'FollowSameOrigin' }
  | { readonly tag: 'FollowAll'; readonly max: number }
  | { readonly tag: 'Manual' };

/** Body (§2.3) — Json/Form portent le KIND applicatif β (record ≥1 champ, sérialisé au
 * site) ; Bytes le CAP `BMAX` ; Text un littéral ; Multipart des parts (fichier par HANDLE,
 * ses octets ne transitent jamais par le script). */
export type PartValue =
  | { readonly tag: 'Text'; readonly text: string }
  | { readonly tag: 'File'; readonly handle: string };
export interface Part { readonly field: string; readonly value: PartValue }
export type Body =
  | { readonly tag: 'Empty' }
  | { readonly tag: 'Json'; readonly schema: WireSchema }
  | { readonly tag: 'Form'; readonly schema: WireSchema }
  | { readonly tag: 'Bytes'; readonly max: number }
  | { readonly tag: 'Text'; readonly text: string }
  | { readonly tag: 'Multipart'; readonly parts: readonly Part[] };

/** Transport (§2.3) — set CLOS et non négociable (le navigateur n'expose aucun socket TCP/UDP
 * brut). Les champs internes portent CHACUN leur classe Hot/Reopen (cf. `LEAF_TABLE` + walk). */
export type Transport =
  | { readonly tag: 'Http'; readonly method: MethodTag; readonly body: Body; readonly follow: Redirect; readonly cache: CacheTag }
  | { readonly tag: 'Ws'; readonly subprotocols: readonly string[]; readonly subscribe: readonly string[] }
  | { readonly tag: 'Wt'; readonly poolMax: number }
  | { readonly tag: 'Sse'; readonly lastEventId: string }
  | { readonly tag: 'Poll'; readonly interval: number; readonly dedupBy: FieldTag; readonly kind: FeedKindTag };

/** Auth (§7.2) — DÉSIGNE une clé/handle DANS le `trust` scellé au manifeste (jamais le
 * secret). L'injection réelle (requête/handshake) est N13 ; ici, un pur descripteur. */
export type Auth =
  | { readonly tag: 'Public' }
  | { readonly tag: 'TierA'; readonly keyRef: string }
  | { readonly tag: 'TierB'; readonly oauthScope: string };

/** Reconnect (§2.3) — Backoff exponentiel borné + jitter, ou NoReconnect (one-shot). */
export type Reconnect =
  | { readonly tag: 'Backoff'; readonly base: number; readonly max: number; readonly factor: number; readonly jitter: number; readonly maxRetries: number }
  | { readonly tag: 'NoReconnect' };

/** Framing (§2.3/§4.4) — ③ découpe en messages. Le set est CLOS (5 membres) ; `LenPrefixed`
 * porte une largeur. LenPrefixed/Chunked sont « later » (§6.3) — leur DISPONIBILITÉ runtime
 * est gatée par N15, N7 en valide seulement la STRUCTURE (largeur ≥ 1). */
export type Framing =
  | { readonly tag: 'Whole' }
  | { readonly tag: 'Lines' }
  | { readonly tag: 'LenPrefixed'; readonly width: number }
  | { readonly tag: 'WsFrames' }
  | { readonly tag: 'Chunked' };

/** BackPressure (§5.3) — DESCRIPTEUR inerte (les 5 politiques). L'ÉVICTION (slotmap à
 * tombstones) est N8 ; ici, la politique + son cap borné. `Sample` porte l'intervalle de
 * l'horloge-barre en ms (`tfMs`) — la liaison au kind `tf` de l'ANALYSE est lang-side. */
export type BackPressure =
  | { readonly tag: 'Latest'; readonly n: number }
  | { readonly tag: 'DropOldest'; readonly n: number }
  | { readonly tag: 'DropNewest'; readonly n: number }
  | { readonly tag: 'Sample'; readonly tfMs: number }
  | { readonly tag: 'Block'; readonly cap: number };

/** idempotencyKey (§2.3) — rejouer un POST/mutation SANS doublon. */
export type IdempotencyKey =
  | { readonly tag: 'Auto' }
  | { readonly tag: 'Header'; readonly name: string };

/** dest (§2.3) — destination du CORPS : décodé en κ (Value) ou streamé vers un handle (File). */
export type Dest = { readonly tag: 'Value' } | { readonly tag: 'File' };

export interface Retry { readonly codes: readonly number[]; readonly max: number }
export interface Pace { readonly minInterval: number; readonly weight: number }
export interface Accepts { readonly lo: number; readonly hi: number }
export interface RangeReq { readonly from: number; readonly to: number }
export type Params = Readonly<Record<string, ParamType>>;

/** Les champs d'un `NetSpec` (§2.3) — `na` = `null` (jamais `undefined` : un champ ABSENT et
 * un champ `na` sont le même « optionnel non fourni », un seul encodage total). */
export interface NetSpecFields {
  readonly url: string;
  readonly protocol: Transport;
  readonly codec: ValueCodecKind;
  readonly schema: WireSchema | null;
  readonly framing: Framing | null;
  readonly auth: Auth | null;
  readonly reconnect: Reconnect | null;
  readonly heartbeat: number | null;
  readonly timeout: number | null;
  readonly retry: Retry | null;
  readonly idempotencyKey: IdempotencyKey | null;
  readonly pace: Pace | null;
  readonly back: BackPressure | null;
  readonly accepts: Accepts | null;
  readonly maxBarsPerRequest: number | null;
  readonly params: Params | null;
  readonly range: RangeReq | null;
  readonly dest: Dest | null;
  readonly progressEveryMs: number | null;
}

/** L'entrée du validateur (pré-validation) = les champs bruts. */
export type NetSpecInput = NetSpecFields;

// Marque NOMINALE (phantom, zéro coût runtime) : `reconcileSpec`/`reconcileSet` n'acceptent
// qu'un descripteur SORTI de `buildNetSpec` (caps assainis, template sûr). Jamais un champ réel.
declare const SPEC_OK: unique symbol;
/** Un `NetSpec` VALIDÉ + SCELLÉ (§2.3 « un descripteur ») — inerte, comparable, diffable. */
export type NetSpecDesc = NetSpecFields & { readonly [SPEC_OK]: true };

export type SpecResult =
  | { readonly ok: NetSpecDesc }
  | { readonly err: readonly string[] }; // liste NON-vide de raisons

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. Caps host-form (§ totalité — « tout cap explicite »). Bornes DURES, fail-closed.
// ════════════════════════════════════════════════════════════════════════════════════════

export const CAPS = {
  URL_LEN: 4096, //           longueur max d'un template d'url
  VARNAME_LEN: 128, //        longueur max d'un nom de {var}
  VARS: 32, //                nombre max de {var} distincts / champs params
  SUBPROTOCOLS: 16, //        Ws.subprotocols — nb de sous-protocoles négociés
  SUBPROTOCOL_LEN: 128, //    longueur d'un token de sous-protocole
  SUBSCRIBE: 256, //          Ws.subscribe — nb de frames d'ouverture
  FRAME_LEN: 64 * 1024, //    longueur d'une frame d'ouverture / d'un texte de body
  POOL_MAX: 64, //            Wt.poolMax — cardinal de sous-flux poolés
  RETRY_CODES: 32, //         retry.codes — nb de statuts re-tentables
  RETRY_MAX: 16, //           retry.max — nb de re-tentatives d'une requête
  BACKOFF_RETRIES: 64, //     reconnect.maxRetries
  BACKOFF_FACTOR: 60, //      reconnect.factor (≥ 1) — plafond anti-explosion
  BACKOFF_JITTER: 60, //      reconnect.jitter (≥ 0)
  MULTIPART_PARTS: 64, //     Body.Multipart.parts
  PART_FIELD_LEN: 256, //     nom de champ d'une part
  FILE_HANDLE_LEN: 512, //    handle file:* d'une part File
  MAX_BARS: 100_000, //       maxBarsPerRequest — plafond de barres/page (§7.3)
  DURATION_MS: 86_400_000, // timeout/heartbeat/interval/backoff/minInterval — 1 jour
  PROGRESS_MIN_MS: 20, //     plancher de throttle de progression (§2.3)
  PACE_WEIGHT: 1_000_000, //  pace.weight — poids de token-bucket
  ACCEPTS_HI: 0x7fff_ffff, // borne haute d'une version de schéma
  AUTH_REF_LEN: 256, //       keyRef / oauthScope / Header name
  BP_N: 1 << 20, //           file de contre-pression (§5.3) — cardinal const
} as const;

/** Schémas d'url AUTORISÉS par transport (réalité navigateur §6.3). */
const SCHEMES: Readonly<Record<Transport['tag'], readonly string[]>> = {
  Http: ['http', 'https'],
  Sse: ['http', 'https'],
  Poll: ['http', 'https'],
  Ws: ['ws', 'wss'],
  Wt: ['https'],
};

// ── prédicats de validation totaux (aucun throw, aucun regex) ───────────────────────────

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isArr = Array.isArray;
/** Stringifieur TOTAL pour les messages : `String(Object.create(null))` throw (pas de
 * `toString` hérité) — un objet à prototype nul est un motif host courant (posture
 * anti-injection). `Object.prototype.toString.call` couvre ce cas mais peut LUI-MÊME throw sur
 * un getter `Symbol.toStringTag` piégé / Proxy (objet VIVANT hostile, hors du modèle donnée-
 * plate — r4) : double try + repli littéral ⇒ show ne throw JAMAIS. */
const show = (v: unknown): string => {
  try { return String(v); } catch { /* getter/prototype piégé — repli */ }
  try { return Object.prototype.toString.call(v); } catch { return '<?>'; }
};
/** Une DURÉE ms : entier fini dans [0, cap]. */
const badDuration = (n: number, cap: number): boolean => !isInt(n) || n < 0 || n > cap;

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. Le scanner de template d'URL (§2.3 `params`) — automate char-à-char, A12 no-regex.
//    SÉCURITÉ : un `{var}` n'est légal QU'EN position QUERY/VALEUR ⇒ schéma/autorité/chemin
//    restent LITTÉRAUX ⇒ la destination d'egress est FIXE au build (pas de forge).
// ════════════════════════════════════════════════════════════════════════════════════════

// Composants d'un URI (RFC 3986) — l'automate traverse : schéma → «//» → autorité → chemin
// → (clé query) ⇄ (valeur query) → fragment. Un `{` n'est toléré qu'en VALEUR de query.
const C = { Scheme: 0, Authority: 1, Path: 2, QueryKey: 3, QueryVal: 4, Fragment: 5 } as const;

interface UrlScan { readonly scheme: string; readonly host: string; readonly vars: readonly string[]; readonly errs: readonly string[] }

const isAlpha = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isDigit = (c: number): boolean => c >= 48 && c <= 57;
// schéma RFC 3986 : ALPHA *( ALPHA / DIGIT / "+" / "-" / "." ) — 1er char ALPHA
const isSchemeChar = (c: number, first: boolean): boolean =>
  first ? isAlpha(c) : isAlpha(c) || isDigit(c) || c === 0x2b /*+*/ || c === 0x2d /*-*/ || c === 0x2e /*.*/;

/** Valide un nom de var Niveau-1 : `varname = varchar *("." varchar)`, varchar = ALPHA/DIGIT/
 * "_". REJETTE opérateurs (`+#./;?&=`), modificateurs (`:` préfixe, `*` explosion), listes
 * (`,`), pct-encodé — « expansion simple `{var}` » (§2.3). Sans regex (A12). */
function parseLevel1Var(inner: string): { readonly name: string } | { readonly err: string } {
  if (inner.length === 0) return { err: 'nom de variable vide' };
  if (inner.length > CAPS.VARNAME_LEN) return { err: `nom de variable > cap (${CAPS.VARNAME_LEN})` };
  let prevDot = true; // « après un point » — l'état initial rejette un point de tête
  for (let j = 0; j < inner.length; j++) {
    const c = inner.charCodeAt(j);
    if (isAlpha(c) || isDigit(c) || c === 0x5f /*_*/) { prevDot = false; continue; }
    if (c === 0x2e /*.*/) {
      if (prevDot) return { err: 'point invalide (de tête ou double)' };
      prevDot = true;
      continue;
    }
    return { err: `caractère '${inner[j]}' interdit (Niveau 1 : {var} simple, sans opérateur/modificateur/liste)` };
  }
  if (prevDot) return { err: 'point de queue invalide' };
  return { name: inner };
}

/** Traverse le template, collecte les `{var}` en VALEUR de query, refuse tout `{` ailleurs,
 * extrait schéma + hôte (littéraux). TOTAL, O(len). */
function scanUrlTemplate(url: string): UrlScan {
  const errs: string[] = [];
  const vars: string[] = [];
  if (url.length === 0) return { scheme: '', host: '', vars, errs: ['url vide'] };
  if (url.length > CAPS.URL_LEN) return { scheme: '', host: '', vars, errs: [`url > cap (${CAPS.URL_LEN})`] };

  let comp: number = C.Scheme;
  let scheme = '';
  let host = '';
  let i = 0;
  const n = url.length;

  while (i < n) {
    const ch = url.charCodeAt(i);

    if (ch === 0x7b /*{*/) {
      const close = url.indexOf('}', i + 1);
      if (close < 0) { errs.push(`variable de template non terminée à l'offset ${i}`); break; }
      if (comp !== C.QueryVal) {
        errs.push(`variable de template en position interdite à l'offset ${i} — confinée à QUERY/VALEUR (§2.3 : autorité/chemin/clé/fragment restent littéraux)`);
      } else {
        const v = parseLevel1Var(url.slice(i + 1, close));
        if ('err' in v) errs.push(`variable {${url.slice(i + 1, close)}} : ${v.err}`);
        else vars.push(v.name);
      }
      i = close + 1;
      continue;
    }

    switch (comp) {
      case C.Scheme:
        if (ch === 0x3a /*:*/) {
          if (scheme.length === 0) errs.push('schéma vide');
          if (url.charCodeAt(i + 1) === 0x2f && url.charCodeAt(i + 2) === 0x2f) { comp = C.Authority; i += 3; continue; }
          errs.push('url non absolue (« schéma:// » requis — jamais une url forgée §2.3)');
          return { scheme, host, vars, errs };
        }
        if (isSchemeChar(ch, scheme.length === 0)) { scheme += url[i]; i++; continue; }
        errs.push(`caractère de schéma invalide '${url[i]}' — url non absolue`);
        return { scheme, host, vars, errs };
      case C.Authority:
        if (ch === 0x2f /*/*/) { comp = C.Path; i++; continue; }
        if (ch === 0x3f /*?*/) { comp = C.QueryKey; i++; continue; }
        if (ch === 0x23 /*#*/) { comp = C.Fragment; i++; continue; }
        if (ch <= 0x20 /*ctrl/space*/) errs.push("caractère de contrôle/espace dans l'autorité");
        host += url[i]; i++; continue;
      case C.Path:
        if (ch === 0x3f) { comp = C.QueryKey; i++; continue; }
        if (ch === 0x23) { comp = C.Fragment; i++; continue; }
        i++; continue;
      case C.QueryKey:
        if (ch === 0x3d /*=*/) { comp = C.QueryVal; i++; continue; }
        if (ch === 0x26 /*&*/) { comp = C.QueryKey; i++; continue; } // paire sans valeur → paire suivante
        if (ch === 0x23) { comp = C.Fragment; i++; continue; }
        i++; continue;
      case C.QueryVal:
        if (ch === 0x26) { comp = C.QueryKey; i++; continue; }
        if (ch === 0x23) { comp = C.Fragment; i++; continue; }
        i++; continue;
      default: // Fragment
        i++; continue;
    }
  }

  if (comp === C.Scheme) errs.push('url non absolue (« schéma:// » requis)');
  else if (host.length === 0) errs.push('hôte manquant');
  return { scheme: scheme.toLowerCase(), host, vars, errs };
}

/** Valide le template d'url + son `params` : confinement de position (scan), bijection
 * `{var}` ⟺ champ params ([ErrArg] réciproque §2.3), types de params clos, schéma↔transport.
 * TOTAL — renvoie la liste des raisons (vide = valide). */
export function validateUrlTemplate(url: string, params: Params | null, transport: Transport['tag']): string[] {
  const scan = scanUrlTemplate(url);
  const out: string[] = [...scan.errs];

  // schéma ↔ transport (réalité navigateur §6.3) — SCHEMES[transport] gardé (un tag hors-set
  // rendrait `undefined.includes` ⇒ throw ; totalité r1 : l'appartenance du tag est validée
  // par buildNetSpec, ici on ne fait que NE PAS planter sur un tag inconnu).
  const allowed = SCHEMES[transport];
  if (allowed !== undefined && scan.scheme.length > 0 && !allowed.includes(scan.scheme)) {
    out.push(`schéma '${scan.scheme}' incompatible avec le transport ${transport} (attendu ${allowed.join('|')})`);
  }

  // bijection {var} ⟺ params (SET de vars : une var peut apparaître plusieurs fois). `params`
  // non-Record (undefined/42/[]/…) ⇒ TRAITÉ comme AUCUN champ (0 throw : `Object.keys(undefined)`
  // planterait — r3) ; buildNetSpec pose en plus la raison fail-closed « params : record attendu ».
  const varSet = new Set(scan.vars);
  const po = isObj(params) ? params : null;
  const fields = po === null ? [] : Object.keys(po);
  if (varSet.size > CAPS.VARS) out.push(`trop de variables de template (${varSet.size} > ${CAPS.VARS})`);
  if (fields.length > CAPS.VARS) out.push(`trop de champs params (${fields.length} > ${CAPS.VARS})`);
  for (const v of varSet) {
    if (po === null || !Object.prototype.hasOwnProperty.call(po, v)) {
      out.push(`variable {${v}} sans champ params correspondant`);
    }
  }
  for (const f of fields) {
    if (!varSet.has(f)) out.push(`champ params '${f}' inutilisé par le template ([ErrArg] réciproque §2.3)`);
    const t = po![f];
    if (t !== ParamKind.string && t !== ParamKind.num && t !== ParamKind.decimal && t !== ParamKind.time) {
      out.push(`champ params '${f}' : type '${show(t)}' hors du set clos (string|num|decimal|time)`);
    }
  }
  return out;
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Le validateur TOTAL — `buildNetSpec`. Collecte TOUTES les raisons (jamais fail-fast,
//    jamais un throw) ; renvoie le descripteur scellé si aucune.
// ════════════════════════════════════════════════════════════════════════════════════════

const CODECS: readonly ValueCodecKind[] = ['Json', 'Utf8', 'Raw', 'Csv', 'Tsv', 'Url', 'Cbor', 'MsgPack', 'XmlFeed'];

// ── gardes de FORME (r2 : un input host-form dé-sérialisé/corrompu n'est fiable NI en structure
// NI en discriminant ; buildNetSpec ne DOIT jamais throw ET ne DOIT jamais sceller un spec
// hors-forme — fail-closed sur CHAQUE discriminant clos, pas seulement codec/tag). isObj/isStr/
// isArr/show sont définis en tête (utilisés dès validateUrlTemplate).
/** v est-il un objet à `tag` string dans le set clos ? (fail-closed sur les variants imbriqués). */
const tagOk = (v: unknown, set: readonly string[]): boolean => isObj(v) && typeof v.tag === 'string' && set.includes(v.tag);

// Complexité MAX d'un schéma (r4b+r5) : un WireSchema host-forgé PROFOND (record imbriqué,
// JSON-constructible), CYCLIQUE, ou à PARTAGE de références (DAG « diamant » : profondeur finie
// mais 2^d chemins) SCELLE puis fait DÉBORDER/HANG les traversées NUES en aval —
// validateWireSchema (N3, build), kindEq (N1, égalité) et deepEq(meta) (reconcile) n'ont ni
// borne de pile ni mémo. On BORNE la complexité AU BUILD par un DFS générique à DOUBLE budget :
// PROFONDEUR (borne la pile) + VISITES (borne le TEMPS — un DAG partagé épuise le budget de
// visites car re-marché par chemin, faute de mémo ; un cycle aussi). Un descripteur scellé
// porte donc un schéma de coût de traversée ≤ VISITS ⇒ TOUT l'aval (validateWireSchema, kindEq,
// deepEq(meta)) est borné. Bornes >> schéma légitime (≤ ~100 nœuds, ≤ ~20 profond), << hang/débord.
const SCHEMA_MAX_DEPTH = 256;
const SCHEMA_MAX_VISITS = 100_000;
export function schemaTooComplex(schema: WireSchema): boolean { // export N8 : le stage decode de pipeline.ts RÉUTILISE la porte SSOT (anti-duplication) — additif, aucune sémantique changée
  const budget = { n: SCHEMA_MAX_VISITS };
  const walk = (v: unknown, depth: number): boolean => {
    if (depth > SCHEMA_MAX_DEPTH || --budget.n < 0) return true;
    if (isArr(v)) { for (const e of v) if (walk(e, depth + 1)) return true; return false; }
    if (!isObj(v)) return false;
    for (const key in v) if (Object.prototype.hasOwnProperty.call(v, key) && walk((v as Record<string, unknown>)[key], depth + 1)) return true;
    return false;
  };
  return walk(schema, 0);
}

// Sets CLOS des discriminants (§2.3) — dérivés des objets-const (SSOT, pas de dérive) pour les
// enums-string ; explicites pour les tags de variant (pas d'objet-const runtime).
const METHODS: readonly string[] = Object.values(Method);
const CACHES: readonly string[] = Object.values(CacheMode);
const FIELDS: readonly string[] = Object.values(DedupField);
const FEEDKINDS: readonly string[] = Object.values(FeedKind);
const BODIES = ['Empty', 'Json', 'Form', 'Bytes', 'Text', 'Multipart'];
const PARTVALS = ['Text', 'File'];
const REDIRECTS = ['FollowSameOrigin', 'FollowAll', 'Manual'];
const FRAMINGS = ['Whole', 'Lines', 'LenPrefixed', 'WsFrames', 'Chunked'];
const AUTHS = ['Public', 'TierA', 'TierB'];
const RECONNECTS = ['Backoff', 'NoReconnect'];
const IDEMS = ['Auto', 'Header'];
const BACKS = ['Latest', 'DropOldest', 'DropNewest', 'Sample', 'Block'];
const DESTS = ['Value', 'File'];

function validateBody(b: Body, out: string[], where: string): void {
  if (!tagOk(b, BODIES)) { out.push(`${where} : corps hors set clos (Empty|Json|Form|Bytes|Text|Multipart)`); return; }
  switch (b.tag) {
    case 'Empty': return;
    case 'Json':
    case 'Form': {
      if (!isObj(b.schema) || !isObj((b.schema as WireSchema).kind) || typeof (b.schema as WireSchema).kind.k !== 'string') {
        out.push(`${where}.${b.tag}.schema : WireSchema attendu (kind présent)`); return;
      }
      if (schemaTooComplex(b.schema as WireSchema)) { out.push(`${where}.${b.tag}.schema : schéma trop complexe (profondeur/partage — cap ${SCHEMA_MAX_DEPTH}/${SCHEMA_MAX_VISITS})`); return; }
      // validateWireSchema (porte SCELLÉE N3) présuppose un kind structurellement COMPLET
      // (contrat : le kind vient de l'élaborateur) ; un kind host-forgé incomplet ({k:'record'}
      // sans `fields`) le fait throw — enrobé pour rester TOTAL sans dupliquer la grammaire de
      // Kind (anti-dérive r3). La borne record≥1 est DANS le try (même précondition).
      try {
        for (const r of validateWireSchema(b.schema)) out.push(`${where}.${b.tag}.schema : ${r}`);
        if (b.schema.kind.k !== 'record' || b.schema.kind.fields.length === 0) out.push(`${where}.${b.tag} : le corps applicatif β doit être un record ≥ 1 champ (§2.3)`);
      } catch { out.push(`${where}.${b.tag}.schema : kind structurellement malformé`); }
      return;
    }
    case 'Bytes':
      if (badDuration(b.max, HARD_FRAME_CAP)) out.push(`${where}.Bytes.max invalide (0..${HARD_FRAME_CAP})`);
      return;
    case 'Text':
      if (!isStr(b.text) || b.text.length > CAPS.FRAME_LEN) out.push(`${where}.Text : chaîne ≤ cap (${CAPS.FRAME_LEN})`);
      return;
    case 'Multipart': {
      if (!isArr(b.parts)) { out.push(`${where}.Multipart.parts : liste attendue`); return; }
      if (b.parts.length > CAPS.MULTIPART_PARTS) out.push(`${where}.Multipart : trop de parts (${b.parts.length} > ${CAPS.MULTIPART_PARTS})`);
      for (let k = 0; k < b.parts.length; k++) {
        const p = b.parts[k];
        if (!isObj(p) || !isStr(p.field)) { out.push(`${where}.Multipart[${k}] : part malformée (field string requis)`); continue; }
        if (p.field.length === 0 || p.field.length > CAPS.PART_FIELD_LEN) out.push(`${where}.Multipart[${k}].field : nom vide ou > cap (${CAPS.PART_FIELD_LEN})`);
        const pv = p.value as { tag?: unknown; text?: unknown; handle?: unknown };
        if (!tagOk(pv, PARTVALS)) out.push(`${where}.Multipart[${k}].value : Text|File attendu`);
        else if (pv.tag === 'Text') { if (!isStr(pv.text) || pv.text.length > CAPS.FRAME_LEN) out.push(`${where}.Multipart[${k}].Text : chaîne ≤ cap (${CAPS.FRAME_LEN})`); }
        else if (!isStr(pv.handle) || pv.handle.length === 0 || pv.handle.length > CAPS.FILE_HANDLE_LEN) out.push(`${where}.Multipart[${k}].File.handle : vide ou > cap (${CAPS.FILE_HANDLE_LEN})`);
      }
      return;
    }
  }
}

/** Valide un transport à tag CONNU (garanti par buildNetSpec) — mais champs internes NON
 * fiables : chaque accès gardé (0 throw), chaque enum-string/variant confronté à son set clos. */
function validateTransport(t: Transport, out: string[]): void {
  switch (t.tag) {
    case 'Http':
      if (!METHODS.includes(t.method)) out.push(`protocol.Http.method '${show(t.method)}' hors set clos`);
      if (!isObj(t.body)) out.push('protocol.Http.body : corps attendu'); else validateBody(t.body, out, 'protocol.Http.body');
      if (!tagOk(t.follow, REDIRECTS)) out.push('protocol.Http.follow : redirection hors set clos (FollowSameOrigin|FollowAll|Manual)');
      else if (t.follow.tag === 'FollowAll' && (!isInt(t.follow.max) || t.follow.max < 0 || t.follow.max > 32)) out.push('protocol.Http.follow.FollowAll.max invalide (0..32)');
      if (!CACHES.includes(t.cache)) out.push(`protocol.Http.cache '${show(t.cache)}' hors set clos`);
      return;
    case 'Ws':
      if (!isArr(t.subprotocols)) out.push('protocol.Ws.subprotocols : liste attendue');
      else {
        if (t.subprotocols.length > CAPS.SUBPROTOCOLS) out.push(`protocol.Ws.subprotocols : trop (${t.subprotocols.length} > ${CAPS.SUBPROTOCOLS})`);
        for (const sp of t.subprotocols) if (!isStr(sp) || sp.length === 0 || sp.length > CAPS.SUBPROTOCOL_LEN) out.push(`protocol.Ws.subprotocols : token non-string/vide/> cap (${CAPS.SUBPROTOCOL_LEN})`);
      }
      if (!isArr(t.subscribe)) out.push('protocol.Ws.subscribe : liste attendue');
      else {
        if (t.subscribe.length > CAPS.SUBSCRIBE) out.push(`protocol.Ws.subscribe : trop de frames (${t.subscribe.length} > ${CAPS.SUBSCRIBE})`);
        for (const f of t.subscribe) if (!isStr(f) || f.length > CAPS.FRAME_LEN) out.push(`protocol.Ws.subscribe : frame non-string ou > cap (${CAPS.FRAME_LEN})`);
      }
      return;
    case 'Wt':
      if (!isInt(t.poolMax) || t.poolMax < 1 || t.poolMax > CAPS.POOL_MAX) out.push(`protocol.Wt.poolMax invalide (1..${CAPS.POOL_MAX})`);
      return;
    case 'Sse':
      if (!isStr(t.lastEventId) || t.lastEventId.length > CAPS.FRAME_LEN) out.push(`protocol.Sse.lastEventId : chaîne ≤ cap (${CAPS.FRAME_LEN})`);
      return;
    case 'Poll':
      if (badDuration(t.interval, CAPS.DURATION_MS)) out.push(`protocol.Poll.interval invalide (0..${CAPS.DURATION_MS} ms)`);
      if (!FIELDS.includes(t.dedupBy)) out.push(`protocol.Poll.dedupBy '${show(t.dedupBy)}' hors set clos`);
      if (!FEEDKINDS.includes(t.kind)) out.push(`protocol.Poll.kind '${show(t.kind)}' hors set clos`);
      return;
  }
}

function validateBackPressure(b: BackPressure, out: string[]): void {
  if (!tagOk(b, BACKS)) { out.push('back : politique hors set clos (Latest|DropOldest|DropNewest|Sample|Block)'); return; }
  switch (b.tag) {
    case 'Latest':
    case 'DropOldest':
    case 'DropNewest':
      if (!isInt(b.n) || b.n < 1 || b.n > CAPS.BP_N) out.push(`back.${b.tag}.n invalide (1..${CAPS.BP_N})`);
      return;
    case 'Sample':
      if (!isInt(b.tfMs) || b.tfMs < 1 || b.tfMs > CAPS.DURATION_MS) out.push(`back.Sample.tfMs invalide (1..${CAPS.DURATION_MS} ms)`);
      return;
    case 'Block':
      if (!isInt(b.cap) || b.cap < 1 || b.cap > CAPS.BP_N) out.push(`back.Block.cap invalide (1..${CAPS.BP_N})`);
      return;
  }
}

/** Le validateur TOTAL (§2.3) : caps assainis, template sûr, codec↔schema attesté. */
export function buildNetSpec(input: NetSpecInput): SpecResult {
  // l'input LUI-MÊME peut être non-objet (r5 : `null`/`undefined` JSON-désérialisables, ou un
  // primitif/array) — gardé AVANT tout accès de champ (l'invariant « chaque accès gardé »
  // commence à l'input top-level, sinon `input.codec` throw sur null).
  if (!isObj(input)) return { err: [`spec : objet NetSpec attendu (reçu ${show(input)})`] };
  const e: string[] = [];

  // discriminants + structure de base — TOTAL (0 throw), fail-closed (§2.3). Un input host-form
  // dé-sérialisé/corrompu porte des tags/champs arbitraires : chaque accès est GARDÉ.
  if (!CODECS.includes(input.codec)) e.push(`codec '${show(input.codec)}' hors du catalogue clos (§4.4)`);
  if (!isStr(input.url)) e.push('url : chaîne attendue');
  const ptag = isObj(input.protocol) && typeof input.protocol.tag === 'string' ? input.protocol.tag : '';
  if (!Object.prototype.hasOwnProperty.call(SCHEMES, ptag)) e.push(`protocol '${ptag === '' ? '(absent/malformé)' : ptag}' hors du set clos (Http|Ws|Wt|Sse|Poll)`);
  else validateTransport(input.protocol, e); // tag connu ⇒ champs internes gardés dans validateTransport

  // url + template + params (SÉCURITÉ) — seulement si url est une chaîne ; ptag inconnu ⇒ le
  // check schéma↔transport est sauté sans throw (SCHEMES gardé, r1), la structure reste scannée
  if (isStr(input.url)) for (const r of validateUrlTemplate(input.url, input.params, ptag as Transport['tag'])) e.push(r);

  // schema : porte SCELLÉE codec↔kind (§4.1). validateWireSchema présuppose un kind COMPLET
  // (contrat N3) ; un kind host-forgé incomplet le fait throw ⇒ enrobé (TOTAL, sans dupliquer
  // la grammaire de Kind — r3). `params` doit être null/absent ou un Record (fail-closed r3).
  if (input.schema != null) {
    if (!isObj(input.schema) || !isObj((input.schema as WireSchema).kind) || typeof (input.schema as WireSchema).kind.k !== 'string') e.push('schema : WireSchema attendu (kind présent)');
    else if (schemaTooComplex(input.schema as WireSchema)) e.push(`schema : trop complexe (profondeur/partage — cap ${SCHEMA_MAX_DEPTH}/${SCHEMA_MAX_VISITS})`);
    else try { for (const r of validateWireSchema(input.schema, CODECS.includes(input.codec) ? input.codec : undefined)) e.push(`schema : ${r}`); } catch { e.push('schema : kind structurellement malformé'); }
  }
  if (input.params != null && !isObj(input.params)) e.push('params : record attendu (§2.3)');

  // optionnels — `!= null` (na = null ; un `undefined` corrompu = absent, jamais un throw) ;
  // chaque variant imbriqué confronté à son set clos (fail-closed), chaque feuille gardée.
  if (input.framing != null) {
    if (!tagOk(input.framing, FRAMINGS)) e.push('framing : cadrage hors set clos (Whole|Lines|LenPrefixed|WsFrames|Chunked)');
    else if (input.framing.tag === 'LenPrefixed' && (!isInt(input.framing.width) || input.framing.width < 1 || input.framing.width > 8)) e.push('framing.LenPrefixed.width invalide (1..8 octets)');
  }
  if (input.auth != null) {
    if (!tagOk(input.auth, AUTHS)) e.push('auth : tier hors set clos (Public|TierA|TierB)');
    else if (input.auth.tag === 'TierA' && (!isStr(input.auth.keyRef) || input.auth.keyRef.length === 0 || input.auth.keyRef.length > CAPS.AUTH_REF_LEN)) e.push(`auth.TierA.keyRef : vide ou > cap (${CAPS.AUTH_REF_LEN})`);
    else if (input.auth.tag === 'TierB' && (!isStr(input.auth.oauthScope) || input.auth.oauthScope.length === 0 || input.auth.oauthScope.length > CAPS.AUTH_REF_LEN)) e.push(`auth.TierB.oauthScope : vide ou > cap (${CAPS.AUTH_REF_LEN})`);
  }
  if (input.reconnect != null) {
    if (!tagOk(input.reconnect, RECONNECTS)) e.push('reconnect : politique hors set clos (Backoff|NoReconnect)');
    else if (input.reconnect.tag === 'Backoff') {
      const b = input.reconnect;
      if (badDuration(b.base, CAPS.DURATION_MS)) e.push('reconnect.base invalide');
      if (badDuration(b.max, CAPS.DURATION_MS)) e.push('reconnect.max invalide');
      if (isInt(b.base) && isInt(b.max) && b.base > b.max) e.push('reconnect : base > max');
      if (typeof b.factor !== 'number' || !Number.isFinite(b.factor) || b.factor < 1 || b.factor > CAPS.BACKOFF_FACTOR) e.push(`reconnect.factor invalide (1..${CAPS.BACKOFF_FACTOR})`);
      if (typeof b.jitter !== 'number' || !Number.isFinite(b.jitter) || b.jitter < 0 || b.jitter > CAPS.BACKOFF_JITTER) e.push(`reconnect.jitter invalide (0..${CAPS.BACKOFF_JITTER})`);
      if (!isInt(b.maxRetries) || b.maxRetries < 0 || b.maxRetries > CAPS.BACKOFF_RETRIES) e.push(`reconnect.maxRetries invalide (0..${CAPS.BACKOFF_RETRIES})`);
    }
  }
  if (input.heartbeat != null && badDuration(input.heartbeat, CAPS.DURATION_MS)) e.push('heartbeat invalide (0..1j ms)');
  if (input.timeout != null && badDuration(input.timeout, CAPS.DURATION_MS)) e.push('timeout invalide (0..1j ms)');
  if (input.retry != null) {
    if (!isArr(input.retry.codes)) e.push('retry.codes : liste attendue');
    else {
      if (input.retry.codes.length > CAPS.RETRY_CODES) e.push(`retry.codes : trop (${input.retry.codes.length} > ${CAPS.RETRY_CODES})`);
      for (const c of input.retry.codes) if (!isInt(c) || c < 100 || c > 599) e.push(`retry.codes : statut '${show(c)}' hors 100..599`);
    }
    if (!isInt(input.retry.max) || input.retry.max < 0 || input.retry.max > CAPS.RETRY_MAX) e.push(`retry.max invalide (0..${CAPS.RETRY_MAX})`);
  }
  if (input.idempotencyKey != null) {
    if (!tagOk(input.idempotencyKey, IDEMS)) e.push('idempotencyKey : hors set clos (Auto|Header)');
    else if (input.idempotencyKey.tag === 'Header' && (!isStr(input.idempotencyKey.name) || input.idempotencyKey.name.length === 0 || input.idempotencyKey.name.length > CAPS.AUTH_REF_LEN)) e.push('idempotencyKey.Header.name : vide ou > cap');
  }
  if (input.pace != null) {
    if (badDuration(input.pace.minInterval, CAPS.DURATION_MS)) e.push('pace.minInterval invalide (0..1j ms)');
    if (!isInt(input.pace.weight) || input.pace.weight < 1 || input.pace.weight > CAPS.PACE_WEIGHT) e.push(`pace.weight invalide (1..${CAPS.PACE_WEIGHT})`);
  }
  if (input.back != null) validateBackPressure(input.back, e);
  if (input.accepts != null) {
    if (!isInt(input.accepts.lo) || input.accepts.lo < 0 || input.accepts.lo > CAPS.ACCEPTS_HI) e.push('accepts.lo invalide');
    if (!isInt(input.accepts.hi) || input.accepts.hi < 0 || input.accepts.hi > CAPS.ACCEPTS_HI) e.push('accepts.hi invalide');
    if (isInt(input.accepts.lo) && isInt(input.accepts.hi) && input.accepts.lo > input.accepts.hi) e.push('accepts : lo > hi');
  }
  if (input.maxBarsPerRequest != null && (!isInt(input.maxBarsPerRequest) || input.maxBarsPerRequest < 1 || input.maxBarsPerRequest > CAPS.MAX_BARS)) e.push(`maxBarsPerRequest invalide (1..${CAPS.MAX_BARS})`);
  if (input.range != null) {
    if (!isInt(input.range.from) || input.range.from < 0 || input.range.from > Number.MAX_SAFE_INTEGER) e.push('range.from invalide (entier ≥ 0)');
    if (!isInt(input.range.to) || input.range.to < 0 || input.range.to > Number.MAX_SAFE_INTEGER) e.push('range.to invalide (entier ≥ 0)');
    if (isInt(input.range.from) && isInt(input.range.to) && input.range.from > input.range.to) e.push('range : from > to');
  }
  if (input.dest != null && !tagOk(input.dest, DESTS)) e.push('dest : hors set clos (Value|File)');
  if (input.progressEveryMs != null && (!isInt(input.progressEveryMs) || input.progressEveryMs < CAPS.PROGRESS_MIN_MS || input.progressEveryMs > CAPS.DURATION_MS)) e.push(`progressEveryMs invalide (${CAPS.PROGRESS_MIN_MS}..1j ms)`);

  if (e.length > 0) return { err: e };
  return { ok: input as unknown as NetSpecDesc };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. Égalité totale (déterministe) — deepEq (données pures) ; schemaEq (kind via kindEq).
//    ⚠ Un `Kind`/`WireSchema` n'atteint JAMAIS deepEq — seuls `schema` et le β d'un Body en
//    portent, tous deux routés par schemaEq. deepEq ne voit que des données plates.
// ════════════════════════════════════════════════════════════════════════════════════════

// Borne de récursion (r4) : `buildNetSpec` ne DÉPOUILLE pas les champs extra de l'input (il
// valide les champs CONNUS et scelle tel quel — il reste total car il ne récurse pas dans
// l'inconnu) ; un champ à valeur-objet peut donc porter une propriété EXTRA arbitrairement
// PROFONDE (donnée plate JSON-constructible) ou CYCLIQUE (objet host vivant), que deepEq
// traverserait jusqu'au débordement de pile ⇒ reconcile NON total. Une donnée de spec réelle
// est peu profonde (≤ ~30 même pour un meta de schéma imbriqué) ; au-delà de la borne = junk/
// cycle/DAG host-forgé ⇒ « différent » (FAIL-SAFE : au pire un reopen inutile, JAMAIS un
// changement manqué). DOUBLE budget (r5, comme schemaTooComplex) : PROFONDEUR (borne la pile,
// termine sur cycle sans WeakSet) + VISITES (borne le TEMPS — un champ EXTRA à PARTAGE de
// références (DAG « diamant », profondeur finie mais 2^d chemins) épuiserait sinon la sonde).
// Bornes >> comparaison légitime (≤ ~1000 nœuds : Multipart 64 parts, params 32 champs, meta
// scellé ≤ SCHEMA_MAX_VISITS), << hang/débord.
const DEEPEQ_MAX_DEPTH = 512;
const DEEPEQ_MAX_VISITS = 100_000;
function deepEq(a: unknown, b: unknown, depth = 0, budget: { n: number } = { n: DEEPEQ_MAX_VISITS }): boolean {
  if (a === b) return true;
  if (depth >= DEEPEQ_MAX_DEPTH || --budget.n < 0) return false; // profondeur/cycle/DAG pathologique → non-égal (fail-safe, terminant)
  if (typeof a === 'number' && typeof b === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  const aArr = Array.isArray(a), bArr = Array.isArray(b);
  if (aArr !== bArr) return false;
  if (aArr && bArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEq(a[i], b[i], depth + 1, budget)) return false;
    return true;
  }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
  const ak = Object.keys(ao), bk = Object.keys(bo);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    if (!Object.prototype.hasOwnProperty.call(bo, k)) return false;
    if (!deepEq(ao[k], bo[k], depth + 1, budget)) return false;
  }
  return true;
}

/** Égalité de schéma : kind par `kindEq` STRUCTUREL (kinds.ts — récursif sur charges de
 * variant, champs de record, el/n de vec) + meta/accepts en données plates. ⚠ JAMAIS
 * `showKind` (un pretty-printer de DIAGNOSTIC : un `variant` nommé n'y montre que son nom, un
 * anonyme que ses noms de ctor — charges ignorées ⇒ FAUX POSITIF ⇒ changement de schéma
 * MANQUÉ ⇒ décodage périmé silencieux ; revue r1). Un faux NÉGATIF de kindEq serait au pire
 * un reopen inutile (sûr) ; kindEq n'en produit pas (il EST l'égalité du treillis). */
function schemaEq(a: WireSchema | null, b: WireSchema | null): boolean {
  if (a === null || b === null) return a === b;
  return kindEq(a.kind, b.kind) && deepEq(a.meta ?? null, b.meta ?? null) && deepEq(a.accepts ?? null, b.accepts ?? null);
}

function bodyEq(a: Body, b: Body): boolean {
  if (a.tag !== b.tag) return false;
  if (a.tag === 'Json' || a.tag === 'Form') return schemaEq(a.schema, (b as { schema: WireSchema }).schema);
  return deepEq(a, b); // Empty/Bytes/Text/Multipart : données plates (aucun kind)
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 6. Classification Hot/Reopen — la SSOT `LEAF_TABLE` (feuilles TOP-LEVEL) + le walk
//    structurel du transport (l'asymétrie Ws.subscribe). Réf principe : tête de module.
// ════════════════════════════════════════════════════════════════════════════════════════

export type LeafClass = 'hot' | 'reopen';

interface LeafSpec {
  readonly name: string;
  readonly cls: LeafClass;
  readonly eq: (a: NetSpecFields, b: NetSpecFields) => boolean;
}

/** LES feuilles top-level classées (hors `protocol`, structurel). ORDRE = ordre de report
 * des raisons (déterministe). C'est L'UNIQUE table — reconcileSpec l'itère, les tests
 * l'assertent : aucun prédicat de feuille recalculé à la main ne peut dériver. */
export const LEAF_TABLE: readonly LeafSpec[] = [
  { name: 'url', cls: 'reopen', eq: (a, b) => a.url === b.url },
  { name: 'codec', cls: 'reopen', eq: (a, b) => a.codec === b.codec },
  { name: 'schema', cls: 'reopen', eq: (a, b) => schemaEq(a.schema, b.schema) },
  { name: 'framing', cls: 'reopen', eq: (a, b) => deepEq(a.framing, b.framing) },
  { name: 'auth', cls: 'reopen', eq: (a, b) => deepEq(a.auth, b.auth) },
  { name: 'accepts', cls: 'reopen', eq: (a, b) => deepEq(a.accepts, b.accepts) },
  { name: 'params', cls: 'reopen', eq: (a, b) => deepEq(a.params, b.params) },
  { name: 'range', cls: 'reopen', eq: (a, b) => deepEq(a.range, b.range) },
  { name: 'dest', cls: 'reopen', eq: (a, b) => deepEq(a.dest, b.dest) },
  { name: 'heartbeat', cls: 'hot', eq: (a, b) => a.heartbeat === b.heartbeat },
  { name: 'timeout', cls: 'hot', eq: (a, b) => a.timeout === b.timeout },
  { name: 'back', cls: 'hot', eq: (a, b) => deepEq(a.back, b.back) },
  { name: 'pace', cls: 'hot', eq: (a, b) => deepEq(a.pace, b.pace) },
  { name: 'retry', cls: 'hot', eq: (a, b) => deepEq(a.retry, b.retry) },
  { name: 'idempotencyKey', cls: 'hot', eq: (a, b) => deepEq(a.idempotencyKey, b.idempotencyKey) }, // INERTE au type réconcilié (one-shot/backfill seul) ⇒ Hot (no-op) ; Reopen = drop spurious pour un changement sans effet live
  { name: 'reconnect', cls: 'hot', eq: (a, b) => deepEq(a.reconnect, b.reconnect) },
  { name: 'maxBarsPerRequest', cls: 'hot', eq: (a, b) => a.maxBarsPerRequest === b.maxBarsPerRequest },
  { name: 'progressEveryMs', cls: 'hot', eq: (a, b) => a.progressEveryMs === b.progressEveryMs },
];

/** Une modification à appliquer À CHAUD (§2.2) — N11 relit la nouvelle valeur du descripteur ;
 * pour `ws.subscribe`, les frames AJOUTÉES partent VERBATIM (elle seule porte une charge). */
export type SimpleHotLeaf =
  | 'heartbeat' | 'timeout' | 'back' | 'pace' | 'retry' | 'reconnect' | 'maxBarsPerRequest'
  | 'idempotencyKey' | 'progressEveryMs' | 'protocol.Poll.interval' | 'protocol.Sse.lastEventId';
export type HotChange =
  | { readonly leaf: SimpleHotLeaf }
  | { readonly leaf: 'protocol.Ws.subscribe'; readonly addedFrames: readonly string[] };

export type Reconciliation =
  | { readonly kind: 'nochange' }
  | { readonly kind: 'hot'; readonly changes: readonly HotChange[] }
  | { readonly kind: 'reopen'; readonly reasons: readonly string[] }; // feuilles Reopen qui diffèrent

/** Diffe le transport à TAG CONSTANT (le changement de tag = Reopen, traité en amont). Empile
 * ses raisons Reopen dans `reopen`, ses changements Hot dans `hot`. L'asymétrie subscribe est
 * ICI : new = old + suffixe ⇒ Hot(suffixe) ; tout autre changement (retrait/réordonnancement/
 * modification en place) ⇒ Reopen. */
function diffTransport(o: Transport, m: Transport, reopen: string[], hot: HotChange[]): void {
  // o.tag === m.tag garanti par l'appelant
  if (o.tag === 'Http' && m.tag === 'Http') {
    if (o.method !== m.method) reopen.push('protocol.Http.method');
    if (!bodyEq(o.body, m.body)) reopen.push('protocol.Http.body');
    if (!deepEq(o.follow, m.follow)) reopen.push('protocol.Http.follow');
    if (o.cache !== m.cache) reopen.push('protocol.Http.cache');
  } else if (o.tag === 'Ws' && m.tag === 'Ws') {
    if (!deepEq(o.subprotocols, m.subprotocols)) reopen.push('protocol.Ws.subprotocols');
    if (!deepEq(o.subscribe, m.subscribe)) {
      const added = appendOnlySuffix(o.subscribe, m.subscribe);
      if (added !== null) hot.push({ leaf: 'protocol.Ws.subscribe', addedFrames: added });
      else reopen.push('protocol.Ws.subscribe'); // retrait/réordonnancement/modif ⇒ reconnexion propre
    }
  } else if (o.tag === 'Wt' && m.tag === 'Wt') {
    if (o.poolMax !== m.poolMax) reopen.push('protocol.Wt.poolMax');
  } else if (o.tag === 'Sse' && m.tag === 'Sse') {
    if (o.lastEventId !== m.lastEventId) hot.push({ leaf: 'protocol.Sse.lastEventId' });
  } else if (o.tag === 'Poll' && m.tag === 'Poll') {
    if (o.interval !== m.interval) hot.push({ leaf: 'protocol.Poll.interval' });
    if (o.dedupBy !== m.dedupBy) reopen.push('protocol.Poll.dedupBy');
    if (o.kind !== m.kind) reopen.push('protocol.Poll.kind');
  }
}

/** `new` est-il `old` + un suffixe de frames ajoutées (old PRÉFIXE de new) ? Renvoie le
 * suffixe (possiblement vide impossible ici — appelé sur old≠new) ou null (pas un ajout pur). */
function appendOnlySuffix(oldF: readonly string[], newF: readonly string[]): readonly string[] | null {
  if (newF.length <= oldF.length) return null; // égal exclu (old≠new), plus court = retrait
  for (let i = 0; i < oldF.length; i++) if (oldF[i] !== newF[i]) return null; // modif en place d'une frame existante
  return newF.slice(oldF.length);
}

/** À `connKey` CONSTANT : reconnecte ssi un champ Reopen change, sinon applique à chaud
 * (§2.2). Fonction PURE de deux descripteurs. Précédence : Reopen l'emporte (une reconnexion
 * ré-applique de toute façon les changements Hot). */
export function reconcileSpec(old: NetSpecDesc, next: NetSpecDesc): Reconciliation {
  const reopen: string[] = [];
  const hot: HotChange[] = [];

  for (const leaf of LEAF_TABLE) {
    if (leaf.eq(old, next)) continue;
    if (leaf.cls === 'reopen') reopen.push(leaf.name);
    else hot.push({ leaf: leaf.name as SimpleHotLeaf });
  }

  // protocol : le CONSTRUCTEUR (tag) change ⇒ Reopen ; sinon walk structurel des champs internes
  if (old.protocol.tag !== next.protocol.tag) reopen.push('protocol');
  else diffTransport(old.protocol, next.protocol, reopen, hot);

  if (reopen.length > 0) return { kind: 'reopen', reasons: reopen };
  if (hot.length > 0) return { kind: 'hot', changes: hot };
  return { kind: 'nochange' };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 7. Réconciliation d'ensemble (§2.2 « le runtime diffant par connKey, exactement comme Elm »).
//    PUR + DÉTERMINISTE (clés TRIÉES). N15 l'EXÉCUTE (crée/tue les sessions).
// ════════════════════════════════════════════════════════════════════════════════════════

export interface SetDiff {
  readonly start: readonly { readonly key: string; readonly desc: NetSpecDesc }[]; // clés NOUVELLES
  readonly stop: readonly string[]; //                                                clés RETIRÉES
  readonly update: readonly { readonly key: string; readonly rec: Reconciliation }[]; // clés PARTAGÉES qui CHANGENT (hot|reopen)
}

/** Diffe deux ensembles d'abonnements keyés par `connKey`. `start` = présent dans `next` seul ;
 * `stop` = présent dans `old` seul ; `update` = partagé ET actionnable (nochange OMIS — N15 ne
 * touche pas ce qui n'a pas changé). Toutes les listes en ordre de clé TRIÉ (I7). */
export function reconcileSet(old: ReadonlyMap<string, NetSpecDesc>, next: ReadonlyMap<string, NetSpecDesc>): SetDiff {
  const start: { key: string; desc: NetSpecDesc }[] = [];
  const stop: string[] = [];
  const update: { key: string; rec: Reconciliation }[] = [];

  for (const key of [...next.keys()].sort()) {
    const o = old.get(key);
    if (o === undefined) start.push({ key, desc: next.get(key)! });
    else {
      const rec = reconcileSpec(o, next.get(key)!);
      if (rec.kind !== 'nochange') update.push({ key, rec });
    }
  }
  for (const key of [...old.keys()].sort()) if (!next.has(key)) stop.push(key);

  return { start, stop, update };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 8. Presets (§6.2) — le cas commun en une ligne, host-form. Chacun rend un NetSpecInput
//    (choix SÛRS : borné, reconnectant, garbage-less) ; l'appelant SCELLE par buildNetSpec.
//    (La sucre `def`/`with` en .flux est BLOQUÉE-TEA ; la SÉMANTIQUE des défauts est ici.)
// ════════════════════════════════════════════════════════════════════════════════════════

// Constructeurs de variants (miroir `Http({...})` de la spec) — pour presets ET tests.
export const Http = (r: { method: MethodTag; body: Body; follow: Redirect; cache: CacheTag }): Transport => ({ tag: 'Http', ...r });
export const Ws = (r: { subprotocols: readonly string[]; subscribe: readonly string[] }): Transport => ({ tag: 'Ws', ...r });
export const Wt = (r: { poolMax: number }): Transport => ({ tag: 'Wt', ...r });
export const Sse = (r: { lastEventId: string }): Transport => ({ tag: 'Sse', ...r });
export const Poll = (r: { interval: number; dedupBy: FieldTag; kind: FeedKindTag }): Transport => ({ tag: 'Poll', ...r });

/** Fusion « with » (§6.2) — patch shallow sur une base (surcharge de champ déclaré). */
export function withSpec(base: NetSpecInput, patch: Partial<NetSpecInput>): NetSpecInput {
  return { ...base, ...patch };
}

/** base interne = un NetSpec COMPLET, optionnels à `na` (§6.2). */
export function net(url: string, protocol: Transport): NetSpecInput {
  return {
    url, protocol, codec: 'Json', timeout: 10_000,
    schema: null, framing: null, auth: null, reconnect: null, heartbeat: null,
    retry: null, idempotencyKey: null, pace: null, back: null, accepts: null,
    maxBarsPerRequest: null, params: null, range: null, dest: null, progressEveryMs: null,
  };
}

export function rest(url: string): NetSpecInput {
  return withSpec(net(url, Http({ method: Method.Get, body: { tag: 'Empty' }, follow: { tag: 'FollowSameOrigin' }, cache: CacheMode.Default })),
    { retry: { codes: [502, 503, 504], max: 3 } });
}

/** POST n'hérite PAS du retry 5xx de rest (une mutation rejouée = doublon) — retry explicite
 * + idempotencyKey requis (§2.3). β = le KIND du corps applicatif (record ≥ 1 champ). */
export function post(url: string, body: WireSchema): NetSpecInput {
  return withSpec(rest(url),
    { protocol: Http({ method: Method.Post, body: { tag: 'Json', schema: body }, follow: { tag: 'FollowSameOrigin' }, cache: CacheMode.NoStore }), retry: null });
}

export function ws(url: string): NetSpecInput {
  return withSpec(net(url, Ws({ subprotocols: [], subscribe: [] })),
    { reconnect: { tag: 'Backoff', base: 500, max: 30_000, factor: 2, jitter: 1, maxRetries: 8 }, heartbeat: 20_000, back: { tag: 'Latest', n: 256 } });
}

export function sse(url: string): NetSpecInput {
  return withSpec(net(url, Sse({ lastEventId: '' })), { back: { tag: 'Latest', n: 256 } });
}

export function rss(url: string, interval: number): NetSpecInput {
  return withSpec(net(url, Poll({ interval, dedupBy: DedupField.Id, kind: FeedKind.RssAtom })),
    { codec: 'XmlFeed', back: { tag: 'Latest', n: 64 } });
}

export function jsonfeed(url: string, interval: number): NetSpecInput {
  return withSpec(rss(url, interval),
    { protocol: Poll({ interval, dedupBy: DedupField.Id, kind: FeedKind.JsonFeed }), codec: 'Json' });
}

/** enveloppe JSON-RPC : POST + codec Json ; β = le KIND du corps { jsonrpc, method, params, id }
 * (l'appelant fournit le schéma complet — le littéral `{jsonrpc:"2.0"}` est une liaison de
 * valeur RUNTIME, hors de l'inerte). */
export function rpc(url: string, body: WireSchema): NetSpecInput {
  return withSpec(post(url, body), { codec: 'Json' });
}

export function wt(url: string): NetSpecInput {
  return withSpec(net(url, Wt({ poolMax: 4 })), { codec: 'Cbor', back: { tag: 'Latest', n: 256 } });
}
