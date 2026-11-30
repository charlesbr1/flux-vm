// src/flux/net/paginate.ts — N9 flux-net : la PAGINATION comme dépliage HOST-PILOTÉ et BORNÉ
// (§5.2) + le header `Link` RFC 8288 (champ RÉSERVÉ `links`) + le batch JSON-RPC id-match +
// le pacing token-bucket (« pacer, pas erreurer »).
//
// ── Ce que ce module EST (et n'est pas) ────────────────────────────────────────────────
// Les MACHINES PURES de la pagination — « l'hôte tient la boucle, applique à chaque page la
// continuation `next` — pure et totale — fournie par l'auteur » (§5.2). Il n'émet AUCUNE
// requête (recomposer un Cursor en requête réelle = N11/N15, sous allowlist N12) et ne
// décode rien (codecs N3-N6) : il DÉCIDE (More/Done), BORNE (maxPages dur — « plafond
// garantissant la terminaison même si l'API renvoie un curseur à l'infini, le piège classique
// de JS »), AUGMENTE (le champ host-form réservé `links`), CORRÈLE (batch id-match) et CADENCE
// (pace). Tout est par-instance, temps INJECTÉ (I7 — zéro Date.now), total (0 throw).
//
// ── Les quatre livrables ───────────────────────────────────────────────────────────────
// 1. `parseLinkHeader` — RFC 8288 SUBSET épinglé, automate char-à-char A12 (ZÉRO regex),
//    caps durs : seules les relations `next`/`prev` sont retenues (§5.2 : « le SEUL en-tête
//    exposé » — jamais la soupe d'en-têtes) ; premier-gagne par relation ; rel
//    case-insensitive ; quoted-string + token ; liens/params surnuméraires SAUTÉS bornés.
// 2. `makePaginate` — le dépliage borné : `onPage(pageDécodée, linkHeader)` compte, AUGMENTE
//    la page du champ RÉSERVÉ `links: {next: Cursor|na, prev: Cursor|na}` (une page qui
//    déclare elle-même `links` = la classe [ErrField] — gate au SCHÉMA (`validatePageSchema`)
//    ET au runtime, fail-closed), applique `next` (recette PURE host-form) et rend la
//    DÉCISION : {request(cursor)} | {done(next-done|max-pages)} | {err}. Bornes : maxPages
//    ATTEINT ⇒ done SANS appeler `next` (le plafond est HÔTE, jamais négocié) ; recette qui
//    lève/décision malformée ⇒ err + session morte (fail-closed observable) ; PROVENANCE des
//    curseurs-lien : un `More({tag:'link'})` n'est accepté QUE s'il porte une url ISSUE par
//    CETTE session (les next/prev de la DERNIÈRE page — « le script ne voit jamais d'URL »,
//    la forge est structurellement rejetée) ; un curseur-app est un record BORNÉ (budget de
//    marche — « Cursor est un record borné » §5.2).
// 3. `makeBatch` — le JSON-RPC batch (§5.2/§6 ④ id-match) : « un vec(Request, N) const part
//    en un POST, les réponses corrélées par id reviennent dans un vec(Response, N) — pas une
//    liste qui enfle ». Slotmap in-flight id→slot ; ids DUPLIQUÉS au départ = err (la
//    corrélation exige l'unicité) ; N > cap = la classe [ErrInflight] (table in-flight
//    pleine) ; réponse à id inconnu = comptée+ignorée (tolérance) ; réponse DUPLIQUÉE =
//    premier-gagne + comptée ; résultat = vec en ORDRE DE REQUÊTE, na aux trous (total).
// 4. `makePace` — le token-bucket déterministe façon ccxt (§5.2 « pacer, pas erreurer ») :
//    état = prochaine disponibilité ; `ask(nowMs, weight)` → {ok, nextAtMs} — une requête de
//    poids w RÉSERVE w·minInterval ; `retryAfter(nowMs, ms)` — le Backoff HONORE le
//    Retry-After d'un 429 (§2.2 RateLimited) en repoussant la disponibilité. Temps injecté,
//    monotone (régression clampée), total.
//
// ── Doctrine reprise (N7/N8) ───────────────────────────────────────────────────────────
// Totalité DES DEUX CÔTÉS : constructeurs à raisons (jamais un throw), CHAQUE entrée runtime
// gardée (une recette qui lève = err fail-closed compté, jamais un crash) ; caps durs
// fail-closed ; état par-instance ; déterminisme I7 (temps injecté, aucune source d'entropie) ;
// A12 zéro regex, O(len) ; le régime PULL (§5.2) n'a PAS de machine ici — chaque page pull est
// re-demandée par l'app (un `request` one-shot portant le curseur ré-échoté : la plomberie est
// le MÊME `links`/Cursor, la boucle appartient à l'app — documenté, pas un différé).
//
// Réfs : DESIGN-flux-net.md §5.2 (pagination/links/batch/pace), §2.2 (Recv/RateLimited),
// §2.3 (pace/maxBarsPerRequest descripteurs N7), §6 ④ (id-match) ; RFC 8288 §3 (Link).

import { type WireValue } from './schema.ts';
import { CAPS } from './spec.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. parseLinkHeader — RFC 8288 subset épinglé (A12 : automate, zéro regex, caps durs).
// ════════════════════════════════════════════════════════════════════════════════════════

export const LINK_HEADER_CAP = 8192; //  taille max du header (au-delà : null/null, fail-closed)
export const LINK_URL_CAP = 4096; //     taille max d'une url-référence (miroir CAPS.URL_LEN)
const MAX_LINKS = 64; //                 liens scannés au plus (au-delà : ignorés)

/** Parse un header `Link` (RFC 8288 §3) et n'expose QUE next/prev (§5.2 — le seul en-tête).
 * Grammaire subset : `#( "<" URI-Reference ">" *( OWS ";" OWS param ) )` avec
 * `param = token [ "=" ( token / quoted-string ) ]` ; `rel` case-insensitive, sa VALEUR
 * découpée en mots (rel="next page" contient next) ; premier-gagne par relation ; un lien
 * sans rel est ignoré ; malformé ⇒ le lien courant est abandonné et le scan reprend au
 * prochain `,` HORS guillemets (tolérance bornée, jamais un throw). TOTAL, O(len). */
export function parseLinkHeader(header: string): { next: string | null; prev: string | null } {
  let next: string | null = null, prev: string | null = null;
  if (typeof header !== 'string' || header.length === 0 || header.length > LINK_HEADER_CAP) return { next, prev };
  const n = header.length;
  let i = 0, links = 0;

  const skipOws = (): void => { while (i < n) { const c = header.charCodeAt(i); if (c === 0x20 || c === 0x09) i++; else break; } };
  // saute jusqu'au prochain ',' HORS quoted-string (resynchronisation après malformé)
  const resync = (): void => {
    let q = false;
    while (i < n) {
      const c = header.charCodeAt(i);
      if (q) { if (c === 0x5c /*\\*/ && i + 1 < n) i++; else if (c === 0x22 /*"*/) q = false; }
      else if (c === 0x22) q = true;
      else if (c === 0x2c /*,*/) { i++; return; }
      i++;
    }
  };

  while (i < n && links < MAX_LINKS) {
    skipOws();
    if (i >= n) break;
    if (header.charCodeAt(i) === 0x2c) { i++; continue; } // élément vide de liste
    if (header.charCodeAt(i) !== 0x3c /*<*/) { resync(); continue; }
    i++;
    const uStart = i;
    while (i < n && header.charCodeAt(i) !== 0x3e /*>*/) i++;
    if (i >= n) break; // '<' non fermé : fin
    const url = header.slice(uStart, i);
    i++; // '>'
    links++;
    let isNext = false, isPrev = false;
    // params : *( OWS ";" OWS token [ "=" valeur ] )
    for (;;) {
      skipOws();
      if (i >= n || header.charCodeAt(i) !== 0x3b /*;*/) break;
      i++;
      skipOws();
      const pStart = i;
      while (i < n) { const c = header.charCodeAt(i); if (c === 0x3d || c === 0x3b || c === 0x2c || c === 0x20 || c === 0x09) break; i++; }
      const pname = header.slice(pStart, i).toLowerCase();
      skipOws();
      let pval = '';
      if (i < n && header.charCodeAt(i) === 0x3d /*=*/) {
        i++;
        skipOws();
        if (i < n && header.charCodeAt(i) === 0x22 /*"*/) { // quoted-string
          i++;
          const vParts: string[] = [];
          while (i < n) {
            const c = header.charCodeAt(i);
            if (c === 0x5c && i + 1 < n) { vParts.push(header[i + 1]); i += 2; continue; }
            if (c === 0x22) break;
            vParts.push(header[i]); i++;
          }
          if (i < n) i++; // '"' fermant (sinon : fin — valeur tronquée tolérée)
          pval = vParts.join('');
        } else { // token
          const vStart = i;
          while (i < n) { const c = header.charCodeAt(i); if (c === 0x3b || c === 0x2c || c === 0x20 || c === 0x09) break; i++; }
          pval = header.slice(vStart, i);
        }
      }
      if (pname === 'rel') {
        // valeur = liste de types de relation séparés par espaces (RFC 8288 §3.3)
        for (const w of pval.toLowerCase().split(' ')) {
          if (w === 'next') isNext = true;
          else if (w === 'prev' || w === 'previous') isPrev = true;
        }
      }
    }
    const okUrl = url.length > 0 && url.length <= LINK_URL_CAP;
    if (okUrl && isNext && next === null) next = url; // premier-gagne par relation
    if (okUrl && isPrev && prev === null) prev = url;
    skipOws();
    if (i < n && header.charCodeAt(i) === 0x2c) { i++; continue; }
    if (i < n) resync(); // séparateur inattendu : resynchronise
  }
  return { next, prev };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. Le dépliage borné — Cursor, next, makePaginate.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Curseur OPAQUE (§5.2 « le script ne voit jamais d'URL ») : `link` = émis par l'HÔTE depuis
 * le header Link (provenance vérifiée à More) ; `app` = record BORNÉ bâti par l'app depuis la
 * charge de page (offset/token/since — la recompose en requête = N11 sous allowlist N12). */
export type Cursor =
  | { readonly tag: 'link'; readonly url: string }
  | { readonly tag: 'app'; readonly value: WireValue };

export type NextDecision = { readonly tag: 'More'; readonly cursor: Cursor } | { readonly tag: 'Done' };
/** La continuation PURE/TOTALE de l'auteur (§5.2) — host-form (comme les recettes N8). */
export type NextRecipe = (page: WireValue) => NextDecision;

export const MAX_PAGES_CAP = 100_000; //   plafond dur du plafond (maxPages const-foldé)
export const CURSOR_APP_VISITS = 4096; //  budget de marche d'un curseur-app (« record borné »)
export const CURSOR_APP_DEPTH = 64;

/** La classe [ErrField] au SCHÉMA (§5.2) : un record de page qui déclare lui-même `links`.
 * TOTAL — raisons (l'appelant N15 la joint à validateWireSchema au hash). */
export function validatePageSchema(kind: unknown): string[] {
  const k = kind as { k?: unknown; fields?: unknown };
  if (typeof k !== 'object' || k === null || k.k !== 'record' || !Array.isArray(k.fields)) return []; // hors-forme : les autres portes s'en chargent
  for (const f of k.fields) {
    if (typeof f === 'object' && f !== null && (f as { name?: unknown }).name === 'links') {
      return ['page : le champ « links » est RÉSERVÉ host-form (RFC 8288, §5.2) — [ErrField]'];
    }
  }
  return [];
}

/** Curseur-app BORNÉ (§5.2) : marche à double budget (profondeur+visites — doctrine N7),
 * feuilles plates seulement. Total, termine sur cycle/DAG (budget). */
function cursorTooComplex(v: unknown): boolean {
  const budget = { n: CURSOR_APP_VISITS };
  const walk = (x: unknown, depth: number): boolean => {
    if (depth > CURSOR_APP_DEPTH || --budget.n < 0) return true;
    if (x === null || typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean') return false;
    if (typeof x !== 'object') return true; // fonction/symbol/bigint nu : pas une donnée de curseur
    if (Array.isArray(x)) { for (const e of x) if (walk(e, depth + 1)) return true; return false; }
    for (const key in x) if (Object.prototype.hasOwnProperty.call(x, key) && walk((x as Record<string, unknown>)[key], depth + 1)) return true;
    return false;
  };
  return walk(v, 0);
}

export type PaginateStep =
  | { readonly tag: 'request'; readonly cursor: Cursor; readonly page: WireValue }
  | { readonly tag: 'done'; readonly reason: 'next-done' | 'max-pages'; readonly page: WireValue }
  | { readonly tag: 'err'; readonly reason: string }; //  session MORTE (fail-closed observable)

export interface PaginateSession {
  /** Une page DÉCODÉE arrive (+ le header Link brut, na = null). Augmente du champ réservé
   * `links`, applique `next` (sauf plafond atteint), rend la décision. Après `done`/`err`,
   * toute page ultérieure rend `err` (session close — l'hôte a cessé de demander). */
  onPage(decoded: WireValue, linkHeader: string | null): PaginateStep;
  pages(): number;
  isDone(): boolean;
}

export function makePaginate(next: NextRecipe, maxPages: number): { ok: PaginateSession } | { err: readonly string[] } {
  const e: string[] = [];
  if (typeof next !== 'function') e.push('next : recette (fonction pure) attendue');
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_PAGES_CAP) e.push(`maxPages invalide (1..${MAX_PAGES_CAP} — const-foldé, sinon [ErrState] §5.2)`);
  if (e.length > 0) return { err: e };

  let count = 0;
  let closed = false;
  let issuedNext: string | null = null; // provenance : les SEULES urls-lien acceptables à More
  let issuedPrev: string | null = null;

  const die = (reason: string): PaginateStep => { closed = true; return { tag: 'err', reason }; };

  return {
    ok: {
      onPage(decoded, linkHeader) {
        if (closed) return { tag: 'err', reason: 'session close (done/err déjà rendu)' };
        // la page DOIT être un record (objet plat) pour porter `links` (§5.2 : « le record de
        // page déclaré par l'app … augmenté du champ host-form réservé »)
        if (decoded === null || typeof decoded !== 'object' || Array.isArray(decoded)) {
          return die('page : record attendu (le kind de page est un record §5.2)');
        }
        if (Object.prototype.hasOwnProperty.call(decoded, 'links')) {
          return die('page : champ « links » présent dans la CHARGE — nom réservé host-form ([ErrField] §5.2, gate schéma contournée)');
        }
        const lh = linkHeader === null ? { next: null, prev: null } : parseLinkHeader(linkHeader);
        issuedNext = lh.next; issuedPrev = lh.prev;
        const links = {
          next: lh.next === null ? null : ({ tag: 'link', url: lh.next } as const),
          prev: lh.prev === null ? null : ({ tag: 'link', url: lh.prev } as const),
        };
        const page = { ...(decoded as Record<string, WireValue>), links } as unknown as WireValue;
        count++;

        if (count >= maxPages) { closed = true; return { tag: 'done', reason: 'max-pages', page }; } // plafond HÔTE : next PAS consulté

        let d: NextDecision;
        try { d = next(page); } catch { return die('next : la recette a levé (contrat pure/totale violé)'); }
        if (d === null || typeof d !== 'object') return die('next : décision malformée (More(Cursor)|Done attendu)');
        if (d.tag === 'Done') { closed = true; return { tag: 'done', reason: 'next-done', page }; }
        if (d.tag !== 'More') return die('next : décision malformée (tag hors More|Done)');
        const cur = d.cursor as Cursor;
        if (cur === null || typeof cur !== 'object') return die('More : curseur malformé');
        if (cur.tag === 'link') {
          // PROVENANCE : uniquement une url ISSUE par cette session sur CETTE page (forge rejetée)
          if (typeof cur.url !== 'string' || (cur.url !== issuedNext && cur.url !== issuedPrev)) {
            return die('More : curseur-lien de provenance inconnue (seuls les links de la page courante sont valides — jamais une url forgée §5.2)');
          }
        } else if (cur.tag === 'app') {
          if (cursorTooComplex(cur.value)) return die(`More : curseur-app trop complexe (record borné §5.2 — caps ${CURSOR_APP_DEPTH}/${CURSOR_APP_VISITS})`);
        } else {
          return die('More : curseur hors set clos (link|app)');
        }
        return { tag: 'request', cursor: cur, page };
      },
      pages() { return count; },
      isDone() { return closed; },
    },
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. Le batch JSON-RPC id-match (§5.2/§6 ④) — slotmap in-flight, [ErrInflight].
// ════════════════════════════════════════════════════════════════════════════════════════

export const BATCH_CAP = 1024; // cardinal max d'un batch (vec(Request, N) const — table in-flight)

export interface BatchSession {
  /** Corrèle une réponse à son id. `slot` = posée ; `dup` = id déjà répondu (premier-gagne,
   * comptée) ; `unknown` = id hors batch (comptée, ignorée — tolérance §189-esque). */
  onResponse(id: string | number, value: WireValue): { readonly tag: 'slot'; readonly slot: number } | { readonly tag: 'dup' } | { readonly tag: 'unknown' };
  isComplete(): boolean;
  /** Le vec(Response, N) en ORDRE DE REQUÊTE — na (null) aux ids sans réponse (total). */
  result(): readonly WireValue[];
  counters(): { readonly dups: number; readonly unknowns: number; readonly filled: number };
}

/** Ouvre un batch sur les ids du vec(Request, N). Ids DUPLIQUÉS ⇒ err (la corrélation exige
 * l'unicité) ; N hors 1..BATCH_CAP ⇒ la classe [ErrInflight] (table in-flight pleine). */
export function makeBatch(ids: readonly (string | number)[]): { ok: BatchSession } | { err: readonly string[] } {
  const e: string[] = [];
  if (!Array.isArray(ids)) return { err: ['ids : liste attendue'] };
  if (ids.length < 1 || ids.length > BATCH_CAP) e.push(`batch : cardinal hors 1..${BATCH_CAP} ([ErrInflight] — table in-flight bornée §5.2)`);
  const slots = new Map<string, number>(); // clé canonique "s:"/"n:" — jamais de collision '1' vs 1
  for (let i = 0; i < ids.length && i <= BATCH_CAP; i++) {
    const id = ids[i];
    if (typeof id !== 'string' && (typeof id !== 'number' || !Number.isFinite(id))) { e.push(`batch : id[${i}] invalide (string | num fini — JSON-RPC)`); continue; }
    const key = typeof id === 'string' ? 's:' + id : 'n:' + String(id);
    if (slots.has(key)) e.push(`batch : id dupliqué au départ (${String(id)}) — l'id-match exige l'unicité`);
    else slots.set(key, i);
  }
  if (e.length > 0) return { err: e };

  const values: WireValue[] = new Array(ids.length).fill(null);
  const seen: boolean[] = new Array(ids.length).fill(false);
  let filled = 0, dups = 0, unknowns = 0;

  return {
    ok: {
      onResponse(id, value) {
        const key = typeof id === 'string' ? 's:' + id : typeof id === 'number' && Number.isFinite(id) ? 'n:' + String(id) : null;
        const slot = key === null ? undefined : slots.get(key);
        if (slot === undefined) { unknowns++; return { tag: 'unknown' }; }
        if (seen[slot]) { dups++; return { tag: 'dup' }; } // premier-gagne
        seen[slot] = true;
        values[slot] = value;
        filled++;
        return { tag: 'slot', slot };
      },
      isComplete() { return filled === ids.length; },
      result() { return values.slice(); },
      counters() { return { dups, unknowns, filled }; },
    },
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Le pacer token-bucket (§5.2 « pacer, pas erreurer », façon ccxt) + Retry-After (§2.2).
// ════════════════════════════════════════════════════════════════════════════════════════

export const PACE_WEIGHT_CAP = CAPS.PACE_WEIGHT; // SSOT N7 (Pace.weight 1..1e6)

export interface Pacer {
  /** Une requête de poids w demande le droit de partir à `nowMs`. `ok:true` ⇒ elle part, et
   * RÉSERVE w·minInterval (la prochaine dispo recule) ; `ok:false` ⇒ la re-demander à
   * `nextAtMs` (l'hôte re-planifie — jamais une erreur). Temps monotone (régression clampée). */
  ask(nowMs: number, weight?: number): { readonly ok: boolean; readonly nextAtMs: number };
  /** Un 429 est arrivé : HONORE le Retry-After (§2.2 RateLimited) — la dispo est repoussée à
   * AU MOINS nowMs+retryAfterMs (jamais avancée). */
  retryAfter(nowMs: number, retryAfterMs: number): void;
  nextFreeAt(): number;
}

export function makePace(minIntervalMs: number): { ok: Pacer } | { err: readonly string[] } {
  if (!Number.isInteger(minIntervalMs) || minIntervalMs < 0 || minIntervalMs > CAPS.DURATION_MS) {
    return { err: [`minInterval invalide (0..${CAPS.DURATION_MS} ms — descripteur N7 pace)`] };
  }
  let freeAt = -Infinity; // prochaine disponibilité (temps virtuel)
  let last = -Infinity; //   monotonie

  return {
    ok: {
      ask(nowMs, weight = 1) {
        const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? Math.max(nowMs, last) : last; // clamp régression/NaN
        last = now;
        const w = Number.isInteger(weight) && weight >= 1 && weight <= PACE_WEIGHT_CAP ? weight : 1; // poids hors-borne : 1 (fail-safe, jamais un débridage)
        if (now >= freeAt) {
          freeAt = Math.max(now, freeAt === -Infinity ? now : freeAt) + w * minIntervalMs;
          return { ok: true, nextAtMs: freeAt };
        }
        return { ok: false, nextAtMs: freeAt };
      },
      retryAfter(nowMs, retryAfterMs) {
        const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? Math.max(nowMs, last) : last;
        last = now;
        const ra = typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? Math.min(retryAfterMs, CAPS.DURATION_MS) : 0;
        const until = now + ra;
        if (until > freeAt) freeAt = until; // jamais avancée (« pacer, jamais marteler »)
      },
      nextFreeAt() { return freeAt; },
    },
  };
}
