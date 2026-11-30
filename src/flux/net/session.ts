// src/flux/net/session.ts — N11 flux-net : le runtime de session par `connKey` — FSM
// Connecting/Ready/Resuming/Down/Revoked, backoff+jitter DÉTERMINISTE (PRNG injecté),
// heartbeat/watchdog, file d'envoi at-most-once, cycle de vie one-shot (retry/idempotence/
// annulation/reprise de download), throttle de progression, table NetErrClass.
//
// ── Ce que ce module EST (et n'est pas) ────────────────────────────────────────────────
// Les CŒURS DE DÉCISION PURS de la session réseau (§2.2/§2.3/§8.3 + plan APP §8c « conn
// Discord ») : tout ce que le driver (N15 host-browser) doit DÉCIDER — quand composer,
// avec quel délai, quand pinger, quand déclarer un timeout, quoi écrire/queuer/jeter,
// comment classer une issue, quel état de reprise rejouer (Sse Last-Event-ID, validateurs
// Poll, offset de download), quelle clé d'idempotence LATCHER — est décidé ICI, purement,
// sur temps VIRTUEL injecté et PRNG INJECTÉ (I7 : zéro Date/Math.random ; même idiome que
// les échéances N8 et la couture N10). Le driver ne fait qu'EXÉCUTER les actions rendues
// ({act:'dial'|'write'|'ping'|'close'|'abort'|'dispatch'|…}) et re-nourrir les événements.
// Il n'ouvre AUCUN socket, ne décode RIEN (codecs scellés N3-N6), ne compose AUCUN
// pipeline (N8) : machines par-instance, keyées `connKey` par l'appelant (N15).
//
// ── Les six livrables ──────────────────────────────────────────────────────────────────
// 1. `ErrClass` — la forme host de `variant NetErrClass` (§2.2, set CLOS) + `asErrClass`
//    (porte TOTALE fail-closed : tag hors-set/charge malformée ⇒ null, jamais un accept) +
//    `classifyHttpStatus` (429 ⇒ RateLimited(retryAfter), 401/403 ⇒ Unauthorized, sinon
//    Http(status)) — la CLASSE est host-autoritaire et byte-identique, on ne branche
//    JAMAIS sur une string de wording (I7).
// 2. `makeBackoff` — l'échéancier Backoff §2.3 : délai(r) = floor(min(max, base·factor^r)
//    · (1 − jitter·u)) clampé ≥ 0, u = PRNG injecté assaini [0,1) (NaN/hors-borne ⇒ 0 —
//    total, déterministe) ; multiplication ITÉRATIVE clampée à max (jamais Infinity) ;
//    `exhausted(r)` = r ≥ maxRetries. Bornes = MIROIR du sanitiseur N7 (CAPS).
// 3. `makeSession` — LA FSM par connKey (états télémétrie §8.3 : Idle(pré-start) →
//    Connecting → Ready ⇄ Resuming → Down | Revoked) :
//    • dial : `start` arme la composition (attempt 0) ; un échec (onFail/timeout de dial)
//      consomme une re-tentative — Unauthorized ⇒ Down IMMÉDIAT (« jamais une re-tentative
//      aveugle » §2.2) ; RateLimited(retryAfter) ⇒ le délai est PLANCHERÉ à retryAfter
//      (« pacer, jamais marteler ») ; épuisement ⇒ Down. Resuming ssi la session fut
//      Ready au moins une fois (reconnects++ à la ré-ouverture) ; retryIndex REMIS À 0 à
//      chaque Ready (le backoff est par-incident).
//    • heartbeat/watchdog : Ready arme un ping TRANSPORT toutes heartbeatMs (un seul ping
//      par tick — jamais une rafale de rattrapage) ; le watchdog d'inactivité (timeoutMs
//      sans onActivity) n'est armé QUE si heartbeat est posé (sans cadence attendue, un
//      feed calme serait tué à tort — timeoutMs seul borne le DIAL) ; timeout ≤ heartbeat
//      est REFUSÉ au make (le watchdog tuerait entre deux pings) ; le watchdog PRIME sur
//      le ping au même instant (jamais un ping sur un mort déclaré, r4).
//    • détection INTERNE vs EXTERNE (r4) : watchdog/timeout-de-dial FERMENT le fd s'il est
//      ouvert (action close) ET livrent le NetErr (action notify — sans elle, l'app gardait
//      un conn Ready pendant que la session tombait Down, fd orphelin, et la prémisse du
//      jet de file « l'app a déjà reçu NetErr » était fausse) ; un onFail EXTERNE n'émet
//      RIEN (le driver a constaté/livré lui-même) ; close n'est JAMAIS émis pour un fd
//      déjà mort — subRemoved/revoke ferment sur fdOpen PRÉCIS, pas sur la phase.
//    • file d'envoi AT-MOST-ONCE (§2.2) : Ready ⇒ write dans l'ordre ; Connecting/
//      Resuming/Idle ⇒ FIFO bornée (débordement = rejet+compté, fail-closed) FLUSHÉE à
//      Ready dans l'ordre ; Down/Revoked/subRemoved ⇒ jetée/drop OBSERVABLE (compteurs —
//      l'app a déjà reçu NetErr). Toute garantie plus forte est PROTOCOLAIRE (update).
//    • reprise : Sse lastEventId (graine spec puis onEventId, cap A12) + validateurs Poll
//      (ETag/Last-Modified via onValidators — le GET CONDITIONNEL host-side : un 304 ne
//      livre aucune frame) — rejoués dans CHAQUE action dial.
//    • `revoke` ⇒ Revoked (TERMINAL ≠ Down : jamais re-composé) ; `subRemoved` ⇒ dispose
//      (file jetée, close) — le retrait du Sub EST la fermeture déclarative.
//    • CONTRAT DE POMPE : après tout lot d'événements, appeler tick(now) puis
//      nextDeadline() (les dials/pings/timeouts dus sont émis par tick, jamais par les
//      événements eux-mêmes — actions uniformes, ré-entrance nulle).
// 4. `makeRequest` — le cycle de vie ONE-SHOT (§2.3) : retry sur STATUTS listés SEULS
//    (retry.codes/max — un échec TRANSPORT (Timeout/Dns/…) est TERMINAL pour un one-shot,
//    la politique grosse-maille vit dans le `conn` de l'app) ; espacement des re-tentatives
//    = le Backoff de la spec s'il est fourni (jumeau a1 de retry/pace), sinon délai 0 (le
//    token-bucket N9 cadence de toute façon) — Retry-After PLANCHER dans tous les cas ;
//    idempotencyKey LATCHÉE au start (contrat a1) : nom d'en-tête (Auto ⇒ Idempotency-Key,
//    Header(n) ⇒ n) + VALEUR générée UNE FOIS (fabrique injectée, déterministe en test) et
//    rejouée VERBATIM à chaque re-tentative — un hot-change de spec en vol ne re-clé
//    JAMAIS la requête en vol (comme l'URL) ; une valeur de fabrique invalide ⇒ TERMINAL
//    fail-loud (l'identité de dédup est NON-TRONQUABLE — doctrine N4) ; timeout PAR
//    TENTATIVE ⇒ NetErr(Timeout) terminal + abort ; `cancel` (Cmd NetCancel §2.3) ⇒
//    abort + NetErr(Closed(na), 'cancelled'), IDEMPOTENT sur inconnu/terminé ;
//    dest:File ⇒ `onPartial(offset)` tient l'offset host-connu MONOTONE et chaque
//    re-dispatch porte `rangeFrom` (reprise de download §2.3) — les octets ne transitent
//    jamais ici, seule la DÉCISION.
// 5. `makeProgressThrottle` — bords {sent,total} throttlés à progressEveryMs (≥ plancher
//    CAPS.PROGRESS_MIN_MS) : au plus un bord par fenêtre, régression de `sent` clampée+
//    comptée (monotone), `done()` FLUSH le dernier bord supprimé (le bord terminal n'est
//    jamais perdu).
// 6. Compteurs télémétrie — nourrissent ConnTelemetry §8.3 (errors/reconnects/timeouts +
//    file d'envoi) : COMPTÉS host-autoritaires, byte-identiques (jamais un taux wall).
//
// ── Invariants ─────────────────────────────────────────────────────────────────────────
// Totalité : 0 throw (chaque entrée gardée — desc fail-closed au make, événements
// malformés comptés+ignorés, la progression est garantie par les échéances) ; chaque
// discriminant clos confronté à son set ENTIER (asErrClass, tags de desc). Déterminisme
// I7 : aucune horloge/entropie lue — now par appel, PRNG injecté assaini ; sorties =
// fonction pure de la séquence d'appels. A12 : file d'envoi/ids/validateurs/clé idem
// cappés ; boucle de tick bornée (TICK_ITER_CAP) ; retries bornés (CAPS N7 miroir).
// Par-instance (multi-sessions). Threat model : objet PLAT (getter/Proxy piégé hors-modèle,
// N7) ; les CALLABLES injectés (prng/idemValue) sont du code PROPRE de l'engine N15 (jamais
// une recette d'app) — leurs RETOURS sont assainis/fail-loud, mais un callable qui THROW est
// hors-modèle (au même titre qu'un getter piégé ; les recettes d'APP, elles, sont enveloppées
// — runAggregate N10, next N9).
//
// Réfs : DESIGN-flux-net.md §2.2 (verbes, Recv, NetErrClass, at-most-once), §2.3 (NetSpec :
// reconnect/heartbeat/timeout/retry/idempotencyKey/dest/progressEveryMs/NetCancel), §8.3
// (ConnTelemetry.state + compteurs), §7.3 (auto-history à la reprise — le onGap N10 est
// déclenché par CETTE FSM au passage Resuming) ; plan APP §8c (patron conn Discord).

import { CAPS, type Reconnect, type Retry, type IdempotencyKey } from './spec.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 0. Bornes locales (A12) + garde-objets.
// ════════════════════════════════════════════════════════════════════════════════════════

export const SEND_QUEUE_CAP = 1024; //  file d'envoi par connKey (§2.2 « cap host-form »)
export const EVENT_ID_CAP = CAPS.FRAME_LEN; // Last-Event-ID Sse — MIROIR EXACT du gate scellé N7 (Sse.lastEventId ≤ FRAME_LEN, spec.ts §2.3) : la session n'étrécit JAMAIS le contrat scellé (r3 — une graine spec-valide doit toujours faire une session)
export const VALIDATOR_CAP = 1024; //   longueur d'un ETag / Last-Modified — valeurs d'ÉCHO de headers RUNTIME (pas des champs de spec : cap session-propre, aucun contrat N7 à refléter)
export const IDEM_KEY_CAP = 256; //     longueur d'une valeur Idempotency-Key
export const TICK_ITER_CAP = 256; //    garde de terminaison de la boucle de tick

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIntIn = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. NetErrClass (§2.2) — forme host + porte totale + classification HTTP.
// ════════════════════════════════════════════════════════════════════════════════════════

/** La forme host de `variant NetErrClass` (§2.2) — set CLOS, charges bornées. */
export type ErrClass =
  | { readonly k: 'RateLimited'; readonly retryAfterMs: number | null }
  | { readonly k: 'Unauthorized' }
  | { readonly k: 'Http'; readonly status: number }
  | { readonly k: 'Timeout' }
  | { readonly k: 'Dns' }
  | { readonly k: 'Tls' }
  | { readonly k: 'Cors' }
  | { readonly k: 'Refused' }
  | { readonly k: 'Closed'; readonly code: number | null };

const ERR_TAGS_NOPAYLOAD = new Set(['Unauthorized', 'Timeout', 'Dns', 'Tls', 'Cors', 'Refused']);

/** Porte TOTALE fail-closed : rend la classe NORMALISÉE (charges re-copiées) ou null si
 * malformée (tag hors du set CLOS, charge hors-borne) — jamais un accept partiel, jamais
 * un throw. Les machines coercent null ⇒ Closed(na)+compteur (jamais fail-open vers une
 * classe SPÉCIFIQUE comme Unauthorized). */
export function asErrClass(v: unknown): ErrClass | null {
  if (!isObj(v) || typeof v.k !== 'string') return null;
  const k = v.k;
  if (ERR_TAGS_NOPAYLOAD.has(k)) return { k } as ErrClass;
  if (k === 'RateLimited') {
    const r = (v as { retryAfterMs?: unknown }).retryAfterMs;
    if (r === null || isIntIn(r, 0, CAPS.DURATION_MS)) return { k: 'RateLimited', retryAfterMs: r as number | null };
    return null;
  }
  if (k === 'Http') {
    const s = (v as { status?: unknown }).status;
    if (isIntIn(s, 100, 599)) return { k: 'Http', status: s as number };
    return null;
  }
  if (k === 'Closed') {
    const c = (v as { code?: unknown }).code;
    if (c === null || isIntIn(c, 0, 65535)) return { k: 'Closed', code: c as number | null };
    return null;
  }
  return null; // tag hors set clos — fail-closed
}

/** Classification HTTP §2.2 : 429 ⇒ RateLimited(retryAfter host-parsé), 401/403 ⇒
 * Unauthorized (ré-authentifier, jamais re-tenter aveugle), sinon Http(status). Un statut
 * hors 100..599 ⇒ Closed(na) (driver malformé — fail-closed générique). */
export function classifyHttpStatus(status: number, retryAfterMs: number | null): ErrClass {
  if (!isIntIn(status, 100, 599)) return { k: 'Closed', code: null };
  if (status === 429) return { k: 'RateLimited', retryAfterMs: retryAfterMs !== null && isIntIn(retryAfterMs, 0, CAPS.DURATION_MS) ? retryAfterMs : null };
  if (status === 401 || status === 403) return { k: 'Unauthorized' };
  return { k: 'Http', status };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. Backoff + jitter déterministe (§2.3) — PRNG injecté.
// ════════════════════════════════════════════════════════════════════════════════════════

export interface Backoff {
  /** Délai (ms entier ≥ 0) AVANT la re-tentative d'index r (0-based). */
  delayMs(r: number): number;
  /** r ≥ maxRetries ⇒ épuisé (⇒ Down). */
  exhausted(r: number): boolean;
}

/** Fabrique l'échéancier : délai(r) = floor(min(max, base·factor^r) · (1 − jitter·u)),
 * clampé ≥ 0 ; u = prng() ASSAINI dans [0,1) (NaN/±∞/hors-borne ⇒ 0 — total, I7). La
 * puissance est une multiplication ITÉRATIVE clampée à `max` (early-exit — jamais un
 * Infinity, r borné par maxRetries ≤ CAPS.BACKOFF_RETRIES). Bornes des champs = MIROIR du
 * sanitiseur N7 (le desc arrive de buildNetSpec, on re-garde fail-closed à NOTRE bord). */
export function makeBackoff(rec: unknown, prng: () => number): { ok: Backoff } | { err: readonly string[] } {
  const e: string[] = [];
  if (typeof prng !== 'function') return { err: ['backoff : prng injecté requis (fonction)'] };
  if (!isObj(rec) || rec.tag !== 'Backoff') return { err: ['backoff : {tag: Backoff, base, max, factor, jitter, maxRetries} attendu'] };
  const b = rec as { base?: unknown; max?: unknown; factor?: unknown; jitter?: unknown; maxRetries?: unknown };
  if (!isIntIn(b.base, 0, CAPS.DURATION_MS)) e.push('backoff.base : entier 0..DURATION_MS attendu');
  if (!isIntIn(b.max, 0, CAPS.DURATION_MS)) e.push('backoff.max : entier 0..DURATION_MS attendu');
  if (e.length === 0 && (b.max as number) < (b.base as number)) e.push('backoff.max < base');
  if (!isFin(b.factor) || (b.factor as number) < 1 || (b.factor as number) > CAPS.BACKOFF_FACTOR) e.push(`backoff.factor : 1..${CAPS.BACKOFF_FACTOR} attendu`);
  if (!isFin(b.jitter) || (b.jitter as number) < 0 || (b.jitter as number) > CAPS.BACKOFF_JITTER) e.push(`backoff.jitter : 0..${CAPS.BACKOFF_JITTER} attendu`);
  if (!isIntIn(b.maxRetries, 0, CAPS.BACKOFF_RETRIES)) e.push(`backoff.maxRetries : entier 0..${CAPS.BACKOFF_RETRIES} attendu`);
  if (e.length > 0) return { err: e };
  const base = b.base as number, max = b.max as number, factor = b.factor as number, jitter = b.jitter as number, maxRetries = b.maxRetries as number;
  const u01 = (): number => { const u = prng(); return typeof u === 'number' && Number.isFinite(u) && u >= 0 && u < 1 ? u : 0; };
  return {
    ok: {
      delayMs(r: number): number {
        const n = isIntIn(r, 0, CAPS.BACKOFF_RETRIES) ? r : 0; // garde : index hors-borne ⇒ base (fail-closed doux)
        let d = base;
        for (let i = 0; i < n && d < max; i++) d = Math.min(max, d * factor);
        const jittered = Math.floor(d * (1 - jitter * u01()));
        return jittered > 0 ? jittered : 0;
      },
      exhausted(r: number): boolean { return !isIntIn(r, 0, CAPS.BACKOFF_RETRIES) || r >= maxRetries; },
    },
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. La FSM de session par connKey.
// ════════════════════════════════════════════════════════════════════════════════════════

/** États télémétrie §8.3 (+ Idle pré-start, jamais surfacé : l'engine start immédiatement). */
export type SessionState = 'Idle' | 'Connecting' | 'Ready' | 'Resuming' | 'Down' | 'Revoked';

export type SessionAction =
  | { readonly act: 'dial'; readonly attempt: number; readonly lastEventId: string | null; readonly etag: string | null; readonly lastModified: string | null }
  | { readonly act: 'write'; readonly value: unknown }
  | { readonly act: 'ping' }
  | { readonly act: 'close' }
  /** Échec détecté EN INTERNE (watchdog d'inactivité, timeout de dial) : le driver n'en sait
   * rien — il doit LIVRER le bras Recv::NetErr(cls) à l'app (r4 : sans lui, l'app gardait un
   * conn Ready pendant que la session tombait Down, et la prémisse du jet de file « l'app a
   * déjà reçu NetErr » était fausse sur ce chemin). Les échecs EXTERNES (onFail) ne le
   * portent pas : c'est le driver qui les a constatés/livrés. */
  | { readonly act: 'notify'; readonly cls: ErrClass }
  | { readonly act: 'revokedNotify'; readonly capRef: string };

export interface SessionCounters {
  readonly reconnects: number; //          ré-ouvertures (open depuis Resuming) — §8.3
  readonly errors: number; //              échecs classés reçus (onFail + timeouts internes)
  readonly timeouts: number; //            watchdog d'inactivité déclenché (Ready)
  readonly dialTimeouts: number; //        composition sans onOpen dans timeoutMs
  readonly heartbeatsSent: number; //      pings de transport émis
  readonly writes: number; //              écritures directes (Ready)
  readonly sendQueued: number; //          envois bufferisés (Connecting/Resuming/Idle)
  readonly sendFlushed: number; //         envois flushés à l'ouverture (dans l'ordre)
  readonly sendRejectedOverflow: number; // file pleine — rejet fail-closed (§2.2)
  readonly sendDroppedClosed: number; //   send sous Down/Revoked/disposed — no-op observable
  readonly sendDiscarded: number; //       file JETÉE (passage Down/Revoked/subRemoved)
  readonly eventIdRejected: number; //     Last-Event-ID malformé/trop long (A12)
  readonly validatorRejected: number; //   ETag/Last-Modified malformé/trop long (A12)
  readonly ignoredEvents: number; //       événement hors-phase / now non-fini (compté, jamais un throw)
  readonly malformedErrClass: number; //   classe d'erreur malformée coercée Closed(na)
}

export interface SessionDesc {
  readonly reconnect: Reconnect | null; //   null ⇒ NoReconnect (un échec ⇒ Down)
  readonly heartbeatMs: number | null; //    ping de TRANSPORT (jamais une frame applicative)
  readonly timeoutMs: number | null; //      dial toujours ; watchdog Ready SSI heartbeat posé
  readonly sseSeedEventId: string | null; // graine Sse.lastEventId (§2.3)
  readonly conditionalGet: boolean; //       Poll : tenir ETag/Last-Modified (§2.3 — 304 ⇒ 0 frame)
  readonly sendQueueCap?: number; //         défaut SEND_QUEUE_CAP
}

export interface SessionMachine {
  start(nowMs: number): readonly SessionAction[];
  onOpen(nowMs: number): readonly SessionAction[];
  /** Échec de transport/dial classé (le driver classifie ; malformé ⇒ Closed(na)+compté). */
  onFail(nowMs: number, cls: unknown): readonly SessionAction[];
  /** Activité entrante (frame/pong) — nourrit le watchdog. */
  onActivity(nowMs: number): void;
  onEventId(id: unknown): void;
  onValidators(etag: unknown, lastModified: unknown): void;
  send(value: unknown, nowMs: number): readonly SessionAction[];
  tick(nowMs: number): readonly SessionAction[];
  nextDeadline(): number | null;
  subRemoved(nowMs: number): readonly SessionAction[];
  revoke(nowMs: number, capRef: string): readonly SessionAction[];
  state(): SessionState;
  resume(): { readonly lastEventId: string | null; readonly etag: string | null; readonly lastModified: string | null };
  pending(): { readonly queued: number };
  counters(): SessionCounters;
}

export function makeSession(desc: unknown, opts: { readonly prng: () => number }): { ok: SessionMachine } | { err: readonly string[] } {
  const e: string[] = [];
  if (!isObj(opts) || typeof opts.prng !== 'function') return { err: ['session : opts.prng injecté requis (I7)'] };
  if (!isObj(desc)) return { err: ['session : desc — record attendu'] };
  const d = desc as Partial<SessionDesc> & Record<string, unknown>;
  let backoff: Backoff | null = null;
  if (d.reconnect !== null && d.reconnect !== undefined) {
    if (!isObj(d.reconnect) || (d.reconnect.tag !== 'Backoff' && d.reconnect.tag !== 'NoReconnect')) e.push('session.reconnect : Backoff|NoReconnect|null attendu');
    else if (d.reconnect.tag === 'Backoff') {
      const r = makeBackoff(d.reconnect, opts.prng);
      if ('err' in r) e.push(...r.err); else backoff = r.ok;
    }
  }
  const hb = d.heartbeatMs ?? null;
  const to = d.timeoutMs ?? null;
  if (hb !== null && !isIntIn(hb, 1, CAPS.DURATION_MS)) e.push('session.heartbeatMs : entier 1..DURATION_MS|null attendu');
  if (to !== null && !isIntIn(to, 1, CAPS.DURATION_MS)) e.push('session.timeoutMs : entier 1..DURATION_MS|null attendu');
  if (hb !== null && to !== null && to <= hb) e.push('session : timeout ≤ heartbeat — le watchdog tuerait entre deux pings (refusé)');
  const seed = d.sseSeedEventId ?? null;
  if (seed !== null && (typeof seed !== 'string' || seed.length > EVENT_ID_CAP)) e.push(`session.sseSeedEventId : string ≤ ${EVENT_ID_CAP}|null attendue`);
  if (typeof d.conditionalGet !== 'boolean') e.push('session.conditionalGet : booléen attendu');
  const qcap = d.sendQueueCap ?? SEND_QUEUE_CAP;
  if (!isIntIn(qcap, 1, SEND_QUEUE_CAP)) e.push(`session.sendQueueCap : entier 1..${SEND_QUEUE_CAP} attendu`);
  if (e.length > 0) return { err: e };
  const condGet = d.conditionalGet as boolean;

  let phase: SessionState = 'Idle';
  let disposed = false;
  let everReady = false;
  // fd PRÉCISÉMENT ouvert côté driver (r4) : vrai dès l'émission d'un dial (tentative en
  // vol) jusqu'à : un onFail EXTERNE (le driver a constaté la mort — il tient/ferme le fd
  // lui-même), OU une détection INTERNE (watchdog/dial-timeout — LÀ on émet close), OU
  // subRemoved/revoke (close ssi fd encore ouvert — jamais un close pour un fd déjà mort).
  let fdOpen = false;
  let retryIndex = 0; //          index de la PROCHAINE re-tentative (remis à 0 à chaque Ready)
  let dialAt: number | null = null; //       échéance : composer maintenant
  let dialDeadline: number | null = null; // échéance : dial sans onOpen ⇒ timeout
  let nextPingAt: number | null = null;
  let lastActivity = 0;
  let lastEventId: string | null = seed;
  let etag: string | null = null;
  let lastModified: string | null = null;
  const queue: unknown[] = [];
  const c = {
    reconnects: 0, errors: 0, timeouts: 0, dialTimeouts: 0, heartbeatsSent: 0, writes: 0,
    sendQueued: 0, sendFlushed: 0, sendRejectedOverflow: 0, sendDroppedClosed: 0, sendDiscarded: 0,
    eventIdRejected: 0, validatorRejected: 0, ignoredEvents: 0, malformedErrClass: 0,
  };

  const dialAction = (): SessionAction => ({ act: 'dial', attempt: retryIndex, lastEventId, etag, lastModified });
  const discardQueue = (): void => { c.sendDiscarded += queue.length; queue.length = 0; };
  /** Décide l'issue d'un échec classé (dial OU vif) : Unauthorized ⇒ Down ; sinon
   * re-tentative backoff (plancher Retry-After) ou Down si épuisé/NoReconnect. */
  const failDecide = (now: number, cls: ErrClass): void => {
    c.errors++;
    dialDeadline = null; nextPingAt = null;
    if (cls.k === 'Unauthorized' || backoff === null || backoff.exhausted(retryIndex)) { phase = 'Down'; dialAt = null; discardQueue(); return; }
    let delay = backoff.delayMs(retryIndex);
    if (cls.k === 'RateLimited' && cls.retryAfterMs !== null && cls.retryAfterMs > delay) delay = cls.retryAfterMs;
    retryIndex++;
    dialAt = now + delay;
    phase = everReady ? 'Resuming' : 'Connecting';
  };

  return {
    ok: {
      start(now) {
        if (!isFin(now) || phase !== 'Idle' || disposed) { c.ignoredEvents++; return []; }
        phase = 'Connecting';
        dialDeadline = to !== null ? now + to : null;
        fdOpen = true; // la tentative de composition est en vol côté driver
        return [dialAction()];
      },
      onOpen(now) {
        if (!isFin(now) || (phase !== 'Connecting' && phase !== 'Resuming')) { c.ignoredEvents++; return []; }
        if (phase === 'Resuming') c.reconnects++;
        phase = 'Ready';
        everReady = true;
        retryIndex = 0; //         le backoff est PAR-INCIDENT
        dialAt = null; dialDeadline = null;
        lastActivity = now;
        nextPingAt = hb !== null ? now + hb : null;
        const out: SessionAction[] = [];
        for (const v of queue) { out.push({ act: 'write', value: v }); c.sendFlushed++; } // FIFO, ordre d'émission (§2.2)
        queue.length = 0;
        return out;
      },
      onFail(now, cls) {
        if (!isFin(now) || phase === 'Idle' || phase === 'Down' || phase === 'Revoked' || disposed) { c.ignoredEvents++; return []; }
        let k = asErrClass(cls);
        if (k === null) { c.malformedErrClass++; k = { k: 'Closed', code: null }; } // jamais fail-open vers une classe spécifique
        fdOpen = false; // échec EXTERNE : le driver a constaté la mort (et livre le NetErr lui-même)
        failDecide(now, k);
        return [];
      },
      onActivity(now) {
        if (!isFin(now) || phase !== 'Ready') { c.ignoredEvents++; return; }
        lastActivity = now;
      },
      onEventId(id) {
        if (typeof id !== 'string' || id.length > EVENT_ID_CAP) { c.eventIdRejected++; return; } // identité NON-tronquable
        lastEventId = id;
      },
      onValidators(et, lm) {
        if (!condGet) { c.ignoredEvents++; return; }
        if (et === null || (typeof et === 'string' && et.length <= VALIDATOR_CAP)) etag = et as string | null; else c.validatorRejected++;
        if (lm === null || (typeof lm === 'string' && lm.length <= VALIDATOR_CAP)) lastModified = lm as string | null; else c.validatorRejected++;
      },
      send(v, now) {
        if (!isFin(now)) { c.ignoredEvents++; return []; }
        if (disposed || phase === 'Down' || phase === 'Revoked') { c.sendDroppedClosed++; return []; } // no-op fail-closed OBSERVABLE
        if (phase === 'Ready') { c.writes++; return [{ act: 'write', value: v }]; }
        if (queue.length >= qcap) { c.sendRejectedOverflow++; return []; } //                 débordement = rejet + compté
        queue.push(v); c.sendQueued++;
        return [];
      },
      tick(now) {
        if (!isFin(now) || disposed) { if (!isFin(now)) c.ignoredEvents++; return []; }
        const out: SessionAction[] = [];
        // détection INTERNE (r4) : le driver ne sait rien — fermer le fd s'il est ouvert et
        // LIVRER le NetErr (action notify), PUIS décider (backoff/Down). Les échecs externes
        // (onFail) n'émettent rien : le driver les a constatés/livrés lui-même.
        const internalFail = (): void => {
          if (fdOpen) { out.push({ act: 'close' }); fdOpen = false; }
          out.push({ act: 'notify', cls: { k: 'Timeout' } });
          failDecide(now, { k: 'Timeout' });
        };
        for (let i = 0; i < TICK_ITER_CAP; i++) {
          if ((phase === 'Connecting' || phase === 'Resuming') && dialAt !== null && now >= dialAt) {
            dialAt = null;
            dialDeadline = to !== null ? now + to : null;
            fdOpen = true; //      la nouvelle tentative part côté driver
            out.push(dialAction());
            continue;
          }
          if ((phase === 'Connecting' || phase === 'Resuming') && dialDeadline !== null && now >= dialDeadline) {
            dialDeadline = null;
            c.dialTimeouts++;
            internalFail();
            continue; //           un délai 0 peut ré-armer dialAt=now — traité au tour suivant (borné)
          }
          // watchdog AVANT ping (r4) : un watchdog dû = connexion déclarée morte — un ping
          // au même instant serait un écrit sur un mort (ordre déterministe, priorité saine)
          if (phase === 'Ready' && hb !== null && to !== null && now - lastActivity >= to) {
            c.timeouts++;
            internalFail();
            continue;
          }
          if (phase === 'Ready' && nextPingAt !== null && now >= nextPingAt) {
            nextPingAt = now + (hb as number); //  UN ping, jamais une rafale de rattrapage
            c.heartbeatsSent++;
            out.push({ act: 'ping' });
            continue;
          }
          break;
        }
        return out;
      },
      nextDeadline() {
        if (disposed || phase === 'Down' || phase === 'Revoked' || phase === 'Idle') return null;
        let m: number | null = null;
        const cand = (x: number | null): void => { if (x !== null && (m === null || x < m)) m = x; };
        cand(dialAt); cand(dialDeadline); cand(nextPingAt);
        if (phase === 'Ready' && hb !== null && to !== null) cand(lastActivity + to);
        return m;
      },
      subRemoved(now) {
        if (!isFin(now) || disposed) { c.ignoredEvents++; return []; }
        const hadFd = fdOpen; // r4 : close ssi un fd est RÉELLEMENT ouvert (jamais un close
        //                       pour un fd que l'onFail externe a déjà constaté mort)
        fdOpen = false;
        discardQueue();
        phase = 'Down';
        disposed = true;
        dialAt = null; dialDeadline = null; nextPingAt = null;
        return hadFd ? [{ act: 'close' }] : [];
      },
      revoke(now, capRef) {
        if (!isFin(now) || disposed || phase === 'Revoked') { c.ignoredEvents++; return []; }
        const hadFd = fdOpen; // r4 : même précision que subRemoved
        fdOpen = false;
        discardQueue();
        phase = 'Revoked'; //      TERMINAL ≠ Down : jamais re-composé (§2.2 Revoked)
        disposed = true; //        r1 : Revoked EST une disposition — le subRemoved qui SUIT
        //                         (l'app retire son Sub en réaction au bras Revoked, §2.2)
        //                         ne doit JAMAIS rétrograder l'état télémétrie en Down re-tentable
        dialAt = null; dialDeadline = null; nextPingAt = null;
        const ref = typeof capRef === 'string' && capRef.length <= 256 ? capRef : '';
        const out: SessionAction[] = hadFd ? [{ act: 'close' }] : [];
        out.push({ act: 'revokedNotify', capRef: ref });
        return out;
      },
      state() { return phase; },
      resume() { return { lastEventId, etag, lastModified }; },
      pending() { return { queued: queue.length }; },
      counters() { return { ...c }; },
    },
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Cycle de vie one-shot — makeRequest (§2.3).
// ════════════════════════════════════════════════════════════════════════════════════════

export type RequestState = 'Idle' | 'InFlight' | 'RetryWait' | 'Done' | 'Cancelled';

export type RequestAction =
  | { readonly act: 'dispatch'; readonly attempt: number; readonly idemName: string | null; readonly idemValue: string | null; readonly rangeFrom: number | null }
  | { readonly act: 'abort' };

export type RequestOutcome =
  | { readonly k: 'ok' } //                              2xx — le décodage vit ailleurs (codecs)
  | { readonly k: 'err'; readonly cls: ErrClass; readonly reason: string };

export interface RequestCounters {
  readonly dispatches: number;
  readonly retriesScheduled: number;
  readonly ignoredEvents: number;
  readonly cancelIgnored: number; //   NetCancel idempotent sur inconnu/terminé (§2.3)
  readonly malformedErrClass: number;
}

export interface RequestDesc {
  readonly retry: Retry | null; //             re-tente sur STATUTS listés SEULS (§2.3)
  readonly retryBackoff: Reconnect | null; //  espacement (jumeau a1) ; null ⇒ délai 0 (pace N9 cadence)
  readonly timeoutMs: number | null; //        PAR TENTATIVE
  readonly idempotency: IdempotencyKey | null;
  readonly dest: 'Value' | 'File';
}

export interface RequestMachine {
  start(nowMs: number): readonly RequestAction[];
  onResponse(nowMs: number, status: number, retryAfterMs: number | null): readonly RequestAction[];
  onNetFail(nowMs: number, cls: unknown): readonly RequestAction[];
  /** dest:File — offset host-connu du handle partiel (reprise §2.3) ; monotone. */
  onPartial(nowMs: number, offsetBytes: number): void;
  cancel(nowMs: number): readonly RequestAction[];
  tick(nowMs: number): readonly RequestAction[];
  nextDeadline(): number | null;
  state(): RequestState;
  result(): RequestOutcome | null;
  counters(): RequestCounters;
}

export function makeRequest(
  desc: unknown,
  opts: { readonly prng?: () => number; readonly idemValue?: () => string },
): { ok: RequestMachine } | { err: readonly string[] } {
  const e: string[] = [];
  if (!isObj(desc)) return { err: ['request : desc — record attendu'] };
  const d = desc as Partial<RequestDesc> & Record<string, unknown>;
  const retry = d.retry ?? null;
  if (retry !== null) {
    if (!isObj(retry) || !Array.isArray((retry as { codes?: unknown }).codes) || !isIntIn((retry as { max?: unknown }).max, 0, CAPS.RETRY_MAX)) e.push('request.retry : {codes: vec(num), max: 0..16}|null attendu');
    else {
      if ((retry.codes as unknown[]).length > CAPS.RETRY_CODES) e.push(`request.retry.codes : trop (> ${CAPS.RETRY_CODES})`);
      for (const s of retry.codes as unknown[]) if (!isIntIn(s, 100, 599)) e.push('request.retry.codes : statut hors 100..599');
    }
  }
  let backoff: Backoff | null = null;
  const rb = d.retryBackoff ?? null;
  if (rb !== null) {
    if (!isObj(rb) || (rb.tag !== 'Backoff' && rb.tag !== 'NoReconnect')) e.push('request.retryBackoff : Backoff|NoReconnect|null attendu');
    else if (rb.tag === 'Backoff') {
      const prng = isObj(opts) && typeof opts.prng === 'function' ? opts.prng : null;
      if (prng === null) e.push('request : opts.prng requis avec retryBackoff (I7)');
      else { const r = makeBackoff(rb, prng); if ('err' in r) e.push(...r.err); else backoff = r.ok; }
    }
  }
  const to = d.timeoutMs ?? null;
  if (to !== null && !isIntIn(to, 1, CAPS.DURATION_MS)) e.push('request.timeoutMs : entier 1..DURATION_MS|null attendu');
  const idem = d.idempotency ?? null;
  if (idem !== null && (!isObj(idem) || (idem.tag !== 'Auto' && idem.tag !== 'Header') || (idem.tag === 'Header' && (typeof (idem as { name?: unknown }).name !== 'string' || ((idem as { name: string }).name.length === 0 || (idem as { name: string }).name.length > CAPS.AUTH_REF_LEN))))) e.push('request.idempotency : Auto|Header(nom 1..256)|null attendu');
  if (idem !== null && (!isObj(opts) || typeof opts.idemValue !== 'function')) e.push('request : opts.idemValue (fabrique de clé injectée) requis avec idempotency');
  if (d.dest !== 'Value' && d.dest !== 'File') e.push("request.dest : 'Value'|'File' attendu");
  if (e.length > 0) return { err: e };

  let phase: RequestState = 'Idle';
  let attempt = 0; //         nombre de dispatches déjà émis
  let deadline: number | null = null; // timeout PAR TENTATIVE (InFlight)
  let retryAt: number | null = null; //  échéance de re-dispatch (RetryWait)
  let outcome: RequestOutcome | null = null;
  let idemName: string | null = null;
  let idemVal: string | null = null;
  let resumeOffset: number | null = null;
  const isFile = d.dest === 'File';
  const c = { dispatches: 0, retriesScheduled: 0, ignoredEvents: 0, cancelIgnored: 0, malformedErrClass: 0 };

  const dispatch = (now: number): RequestAction => {
    attempt++;
    c.dispatches++;
    deadline = to !== null ? now + to : null;
    phase = 'InFlight';
    return { act: 'dispatch', attempt: attempt - 1, idemName, idemValue: idemVal, rangeFrom: isFile ? resumeOffset : null };
  };
  const terminal = (out: RequestOutcome): void => { outcome = out; phase = 'Done'; deadline = null; retryAt = null; };

  return {
    ok: {
      start(now) {
        if (!isFin(now) || phase !== 'Idle') { c.ignoredEvents++; return []; }
        if (idem !== null) {
          // LATCH a1 : nom + VALEUR figés ICI, rejoués VERBATIM à chaque re-tentative — un
          // hot-change de spec en vol ne re-clé jamais la requête en vol (comme l'URL).
          idemName = idem.tag === 'Auto' ? 'Idempotency-Key' : (idem as { name: string }).name;
          const v = (opts as { idemValue: () => string }).idemValue();
          if (typeof v !== 'string' || v.length === 0 || v.length > IDEM_KEY_CAP) {
            // identité de dédup NON-TRONQUABLE (doctrine N4) : fabrique invalide ⇒ TERMINAL fail-loud
            terminal({ k: 'err', cls: { k: 'Closed', code: null }, reason: 'idempotency: fabrique de clé invalide' });
            return [];
          }
          idemVal = v;
        }
        return [dispatch(now)];
      },
      onResponse(now, status, retryAfterMs) {
        if (!isFin(now) || phase !== 'InFlight') { c.ignoredEvents++; return []; }
        if (!isIntIn(status, 100, 599)) { c.ignoredEvents++; return []; } // driver malformé — le timeout garantit la progression
        deadline = null;
        if (status >= 200 && status < 300) { terminal({ k: 'ok' }); return []; }
        const retriesDone = attempt - 1;
        const wantRetry = retry !== null && (retry.codes as readonly number[]).includes(status) && retriesDone < (retry as Retry).max;
        if (!wantRetry) { terminal({ k: 'err', cls: classifyHttpStatus(status, retryAfterMs), reason: `http ${status}` }); return []; }
        let delay = backoff !== null ? backoff.delayMs(retriesDone) : 0;
        const ra = retryAfterMs !== null && isIntIn(retryAfterMs, 0, CAPS.DURATION_MS) ? retryAfterMs : null;
        if (ra !== null && ra > delay) delay = ra; // Retry-After PLANCHER (jamais marteler) — tout statut
        retryAt = now + delay;
        phase = 'RetryWait';
        c.retriesScheduled++;
        return [];
      },
      onNetFail(now, cls) {
        if (!isFin(now) || phase !== 'InFlight') { c.ignoredEvents++; return []; }
        let k = asErrClass(cls);
        if (k === null) { c.malformedErrClass++; k = { k: 'Closed', code: null }; }
        terminal({ k: 'err', cls: k, reason: 'transport' }); // un échec TRANSPORT est TERMINAL pour un one-shot (§2.3 : retry = statuts)
        return [];
      },
      onPartial(now, offsetBytes) {
        if (!isFin(now) || !isFile || (phase !== 'InFlight' && phase !== 'RetryWait')) { c.ignoredEvents++; return; }
        if (!isIntIn(offsetBytes, 0, Number.MAX_SAFE_INTEGER)) { c.ignoredEvents++; return; }
        if (resumeOffset === null || offsetBytes > resumeOffset) resumeOffset = offsetBytes; // MONOTONE
      },
      cancel(now) {
        if (!isFin(now) || phase === 'Done' || phase === 'Cancelled' || phase === 'Idle') { c.cancelIgnored++; return []; } // idempotent (§2.3)
        const wasInFlight = phase === 'InFlight';
        outcome = { k: 'err', cls: { k: 'Closed', code: null }, reason: 'cancelled' }; // NetErr(Closed(na), 'cancelled') §2.3
        phase = 'Cancelled';
        deadline = null; retryAt = null;
        return wasInFlight ? [{ act: 'abort' }] : [];
      },
      tick(now) {
        if (!isFin(now)) { c.ignoredEvents++; return []; }
        if (phase === 'RetryWait' && retryAt !== null && now >= retryAt) {
          retryAt = null;
          return [dispatch(now)];
        }
        if (phase === 'InFlight' && deadline !== null && now >= deadline) {
          terminal({ k: 'err', cls: { k: 'Timeout' }, reason: 'timeout' }); // pas un statut ⇒ terminal (§2.3)
          return [{ act: 'abort' }];
        }
        return [];
      },
      nextDeadline() {
        if (phase === 'InFlight') return deadline;
        if (phase === 'RetryWait') return retryAt;
        return null;
      },
      state() { return phase; },
      result() { return outcome; },
      counters() { return { ...c }; },
    },
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. Throttle de progression (§2.3 progressEveryMs).
// ════════════════════════════════════════════════════════════════════════════════════════

export interface ProgressEdge { readonly sent: number; readonly total: number | null }

export interface ProgressThrottle {
  /** Un échantillon {sent,total} — rend le bord à ÉMETTRE ou null (supprimé). */
  feed(nowMs: number, sent: number, total: number | null): ProgressEdge | null;
  /** Fin de transfert : FLUSH le dernier bord supprimé (jamais un bord terminal perdu). */
  done(nowMs: number): ProgressEdge | null;
  counters(): { readonly emitted: number; readonly suppressed: number; readonly regressions: number; readonly ignored: number };
}

export function makeProgressThrottle(everyMs: number): { ok: ProgressThrottle } | { err: readonly string[] } {
  if (!isIntIn(everyMs, CAPS.PROGRESS_MIN_MS, CAPS.DURATION_MS)) return { err: [`progress : everyMs entier ${CAPS.PROGRESS_MIN_MS}..DURATION_MS attendu`] };
  let lastEmitAt: number | null = null;
  let lastSent = 0;
  let pendingDirty = false;
  let pending: ProgressEdge | null = null;
  const c = { emitted: 0, suppressed: 0, regressions: 0, ignored: 0 };
  return {
    ok: {
      feed(now, sent, total) {
        if (!isFin(now) || !isFin(sent) || sent < 0 || (total !== null && (!isFin(total) || total < 0))) { c.ignored++; return null; }
        let s = sent;
        if (s < lastSent) { c.regressions++; s = lastSent; } // MONOTONE (clampé + compté)
        lastSent = s;
        const edge: ProgressEdge = { sent: s, total };
        if (lastEmitAt === null || now - lastEmitAt >= everyMs) {
          lastEmitAt = now;
          pendingDirty = false; pending = null;
          c.emitted++;
          return edge;
        }
        pendingDirty = true; pending = edge;
        c.suppressed++;
        return null;
      },
      done(now) {
        if (!isFin(now)) { c.ignored++; return null; }
        if (!pendingDirty || pending === null) return null;
        pendingDirty = false;
        const out = pending;
        pending = null;
        lastEmitAt = now;
        c.emitted++;
        return out;
      },
      counters() { return { ...c }; },
    },
  };
}
