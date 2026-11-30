// src/flux/net/membrane.ts — N12 flux-net : la MEMBRANE révocable `M` (§8.1) — le
// forwarder ocap (Redell/Miller) interposé entre la demande du script et la ressource
// réelle : vérifie le scope, résout le consentement, débite les budgets (grant + plafond
// hôte, two-phase atomique), estampille la télémétrie, journalise l'audit APPEND-ONLY —
// puis TRANSMET. Révoquer = laisser tomber M (cascade : tous les enfants fermés, tout
// avenir refusé, rien à conserver script-side).
//
// ── Ce que ce module EST (et n'est pas) ────────────────────────────────────────────────
// Le POINT D'APPLICATION unique (§8.2, data plane) rendu pur : chaque ouverture, chaque
// transit d'octets/messages passe par ICI — décision + comptage, zéro fd (l'hôte exécute :
// open rend un verdict, revoke rend la LISTE des connIds à fermer). La FSM de session est
// N11 (l'engine N15 compose : membrane.open PUIS makeSession) ; les APPLIERS du catalogue
// Govern (§8.4) sont N14 — ForceClose(connId) et RevokeCap ont ici leur MÉCANISME
// (closeConn / revoke), N14 y branchera la politique.
//
// ── Les cinq livrables ─────────────────────────────────────────────────────────────────
// 1. `makeMembrane(grant, opts)` — UNE membrane par (app, grant), table d'ENFANTS par
//    connexion (sous-forwarders keyés connId — le dual réseau du contribute→Disposable,
//    §8.1) ; opts.hostCeiling = le plafond global partagé (§7.1 — la même instance est
//    passée à TOUTES les membranes de l'hôte).
// 2. `open(connId, domaine, auth, transportTag, now)` — le chemin d'autorité COMPLET,
//    dans l'ordre : révoquée ? ([ErrCapRevoked]) → couverture (scope/profil/trust/
//    schedule, grant.ts §7.1) → consentement par-domaine (ask/pending/denied — le prompt
//    surface UNE fois) → quotas TWO-PHASE (peek grant ET peek hôte, puis commit des deux —
//    jamais un débit à rembourser) → enfant créé + audit. Un connId dupliqué = malformé
//    (jamais deux enfants sous une clé).
// 3. `transitBytes`/`transitMsg` — chaque transit débite (grant + hôte, two-phase) et
//    estampille l'enfant (bytesIn/bytesOut/msgs CUMULÉS host-autoritaires §8.3 — la
//    famille COMPTÉE seule, jamais un taux wall) ; dépassement = { err: 'quota' }
//    ([ErrQuota] livré msg, la connexion SURVIT — c'est un refus de transit, pas une mort).
// 4. `closeConn` (mécanisme de ForceClose §8.4 : drop d'UN sous-forwarder — observable,
//    le gouverné repasse Down et PEUT re-tenter) et `revoke` (mécanisme de RevokeCap :
//    DROP DE M — (a) chaque enfant fermé (la liste rendue à l'hôte qui tient les fd),
//    (b) tout open futur refusé, (c) rien n'a jamais été tenu par le script). Idempotents.
// 5. Audit APPEND-ONLY (§8.4) : chaque décision/transit-refusé/révocation = une entrée
//    {seq, tsMs, kind, …} à seq STRICTEMENT croissant — un contrôle n'écrit jamais
//    l'histoire, il l'ÉTEND ; tampon borné (A12) drainé par l'hôte, débordement = entrée
//    synthétique 'auditOverflow' en QUEUE du drain suivant (les entrées perdues sont les
//    plus récentes — la queue est l'endroit honnête, et le seq du flux drainé reste
//    strictement croissant, r1 ; l'audit ne ment JAMAIS en silence).
//    Les transits ACCEPTÉS ne journalisent pas un-à-un (volume) — ils sont dans les
//    compteurs cumulés ; les événements DISCRETS (open/close/refus/révocation) si.
//
// ── Invariants ─────────────────────────────────────────────────────────────────────────
// Totalité : 0 throw (entrées gardées, verdicts typés) ; A12 : enfants ≤ maxConns du
// budget (borné par construction), audit borné, ids cappés ; I7 : now injecté, seq
// séquentiel, itérations déterministes (Map insertion-order) ; conservation : chaque
// open accepté a exactement UNE fermeture (closeConn/revoke) — les débits conns des DEUX
// étages sont relâchés à la fermeture. Threat model : objet PLAT (N7).
//
// Réfs : DESIGN-flux-net.md §8.1 (membrane/forwarder/révocation), §8.2 (point
// d'application unique), §8.3 (famille comptée), §8.4 (ForceClose/RevokeCap/audit
// immuable), §7.1 (couches de plafonds) ; plan APP §4 pt 2 (contribute→Disposable).

import { type Auth } from './spec.ts';
import {
  type GrantNetDesc, type BudgetMachine, type QuotaVerdict, coverage, makeBudget, makeConsentGate,
  type ConsentGate, DOMAIN_LEN,
} from './grant.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 0. Bornes locales (A12).
// ════════════════════════════════════════════════════════════════════════════════════════

export const CONN_ID_LEN = 256;
export const AUDIT_BUF_CAP = 4096;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isIntIn = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. Verdicts + formes.
// ════════════════════════════════════════════════════════════════════════════════════════

export type OpenVerdict =
  | { readonly k: 'ok' }
  | { readonly k: 'revoked' } //                                       [ErrCapRevoked]
  | { readonly k: 'denied'; readonly reasons: readonly string[] } //   [ErrCapDenied] (couverture)
  | { readonly k: 'consentAsk'; readonly reqId: number } //            PREMIER egress : prompt émis
  | { readonly k: 'consentPending'; readonly reqId: number }
  | { readonly k: 'consentDenied' } //                                 inerte, jamais re-prompté
  | { readonly k: 'quota'; readonly reason: string } //                [ErrQuota]
  | { readonly k: 'malformed'; readonly reason: string };

export type TransitVerdict = { readonly k: 'ok' } | { readonly k: 'revoked' } | { readonly k: 'quota'; readonly reason: string } | { readonly k: 'malformed' };

export interface ConnView {
  readonly connId: string;
  readonly domaine: string;
  readonly bytesIn: number; //   CUMULÉS host-autoritaires (§8.3, famille comptée)
  readonly bytesOut: number;
  readonly msgs: number;
  readonly openedAtMs: number;
}

export type AuditEntry = {
  readonly seq: number; //       STRICTEMENT croissant — append-only, jamais réécrit
  readonly tsMs: number; //      horodatage hôte-autoritatif (le now injecté)
  readonly kind: 'open' | 'openDenied' | 'openQuota' | 'consentAsked' | 'transitDenied' | 'close' | 'revoke' | 'auditOverflow';
  readonly connId: string | null;
  readonly domaine: string | null;
  readonly detail: string | null;
};

export interface Membrane {
  open(connId: string, domaine: string, auth: Auth | null, transportTag: string, nowMs: number): OpenVerdict;
  transitBytes(connId: string, dir: 'in' | 'out', n: number, nowMs: number): TransitVerdict;
  transitMsg(connId: string, nowMs: number): TransitVerdict;
  /** Mécanisme de ForceClose (§8.4) : drop d'UN sous-forwarder. Inconnu ⇒ ignoré+compté. */
  closeConn(connId: string, nowMs: number): void;
  /** Mécanisme de RevokeCap (§8.1/§8.4) : DROP DE M — rend les connIds que l'hôte doit
   * fermer (il tient les fd) ; idempotent (2e appel ⇒ []). */
  revoke(nowMs: number): readonly string[];
  /** La décision de consentement (user prompt / superviseur §8.4) — délègue à la porte. */
  consentDecide(reqId: number, allow: boolean): void;
  revoked(): boolean;
  conn(connId: string): ConnView | null;
  conns(): readonly ConnView[];
  /** Draine l'audit accumulé (append-only : seq STRICTEMENT croissant sur tout le flux
   * drainé, à travers les drains ; débordement ⇒ entrée synthétique 'auditOverflow' en
   * QUEUE du drain suivant — là où la perte a chronologiquement eu lieu, r1). */
  drainAudit(): readonly AuditEntry[];
  budget(): BudgetMachine;
  gate(): ConsentGate;
  counters(): {
    readonly opens: number; readonly opensDenied: number; readonly opensQuota: number;
    readonly opensRevoked: number; readonly transits: number; readonly transitsDenied: number;
    readonly closes: number; readonly ignoredEvents: number; readonly malformed: number;
    readonly auditDropped: number;
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. makeMembrane.
// ════════════════════════════════════════════════════════════════════════════════════════

export function makeMembrane(grant: GrantNetDesc, opts?: { readonly hostCeiling?: BudgetMachine }): { ok: Membrane } | { err: readonly string[] } {
  if (!isObj(grant) || !Array.isArray((grant as { scope?: unknown }).scope)) return { err: ['membrane : GrantNetDesc attendu (buildGrantNet)'] };
  const bud = makeBudget(grant.budget);
  if ('err' in bud) return { err: bud.err };
  const gateR = makeConsentGate(grant);
  if ('err' in gateR) return { err: gateR.err };
  const budget = bud.ok;
  const gate = gateR.ok;
  const host = opts?.hostCeiling ?? null;
  // r2 : les SEPT méthodes consommées sont exigées (un objet partiel passait la porte puis
  // jetait au premier open/transit — 0-throw différé) — la porte du constructeur est COMPLÈTE
  const HOST_METHODS = ['wouldOpen', 'connOpened', 'connClosed', 'wouldBytes', 'bytes', 'wouldMsg', 'msg'] as const;
  if (host !== null && (!isObj(host) || HOST_METHODS.some((m) => typeof (host as Record<string, unknown>)[m] !== 'function'))) return { err: ['membrane : opts.hostCeiling — BudgetMachine COMPLET attendu (7 méthodes)'] };

  const children = new Map<string, { domaine: string; bytesIn: number; bytesOut: number; msgs: number; openedAtMs: number }>();
  let isRevoked = false;
  let seq = 1;
  const audit: AuditEntry[] = [];
  const c = { opens: 0, opensDenied: 0, opensQuota: 0, opensRevoked: 0, transits: 0, transitsDenied: 0, closes: 0, ignoredEvents: 0, malformed: 0, auditDropped: 0 };

  const log = (tsMs: number, kind: AuditEntry['kind'], connId: string | null, domaine: string | null, detail: string | null): void => {
    if (audit.length >= AUDIT_BUF_CAP) { c.auditDropped++; return; } // jamais silencieux : marqueur au drain
    audit.push({ seq: seq++, tsMs, kind, connId, domaine, detail });
  };
  const view = (connId: string, ch: { domaine: string; bytesIn: number; bytesOut: number; msgs: number; openedAtMs: number }): ConnView =>
    ({ connId, domaine: ch.domaine, bytesIn: ch.bytesIn, bytesOut: ch.bytesOut, msgs: ch.msgs, openedAtMs: ch.openedAtMs });

  return {
    ok: {
      open(connId, domaine, auth, transportTag, now) {
        if (!isStr(connId, CONN_ID_LEN) || !isStr(domaine, DOMAIN_LEN) || !isFin(now)) { c.malformed++; return { k: 'malformed', reason: 'connId/domaine/now' }; }
        if (isRevoked) { c.opensRevoked++; return { k: 'revoked' }; } //  (b) tout avenir refusé — [ErrCapRevoked]
        if (children.has(connId)) { c.malformed++; return { k: 'malformed', reason: `connId '${connId}' déjà ouvert` }; }
        const cov = coverage(grant, { domaine, transportTag, auth: auth ?? null, nowMs: now });
        if (!cov.ok) { c.opensDenied++; log(now, 'openDenied', connId, domaine, cov.reasons.join(' ; ')); return { k: 'denied', reasons: cov.reasons }; }
        const consent = gate.resolve(domaine, now);
        if (consent.k === 'ask') { log(now, 'consentAsked', connId, domaine, `reqId ${consent.reqId}`); return { k: 'consentAsk', reqId: consent.reqId }; }
        if (consent.k === 'pending') return { k: 'consentPending', reqId: consent.reqId }; //  jamais une tempête de prompts
        if (consent.k === 'denied') return { k: 'consentDenied' };
        if (consent.k === 'outOfScope') { c.opensDenied++; log(now, 'openDenied', connId, domaine, 'consentement hors-scope'); return { k: 'denied', reasons: ['domaine hors scope'] }; }
        // quotas TWO-PHASE : peek des DEUX étages, puis commit des deux (jamais un remboursement)
        if (!budget.wouldOpen(domaine)) { c.opensQuota++; const v = budget.connOpened(domaine, now) as Exclude<QuotaVerdict, { ok: true }>; log(now, 'openQuota', connId, domaine, v.quota); return { k: 'quota', reason: v.quota }; }
        if (host !== null && !host.wouldOpen(domaine)) { c.opensQuota++; log(now, 'openQuota', connId, domaine, 'plafond hôte global (conns)'); return { k: 'quota', reason: 'plafond hôte global (maxConns) atteint ([ErrQuota])' }; }
        budget.connOpened(domaine, now);
        if (host !== null) host.connOpened(domaine, now);
        children.set(connId, { domaine, bytesIn: 0, bytesOut: 0, msgs: 0, openedAtMs: now });
        c.opens++;
        log(now, 'open', connId, domaine, null);
        return { k: 'ok' };
      },
      transitBytes(connId, dir, n, now) {
        if (!isStr(connId, CONN_ID_LEN) || (dir !== 'in' && dir !== 'out') || !isIntIn(n, 0, Number.MAX_SAFE_INTEGER) || !isFin(now)) { c.malformed++; return { k: 'malformed' }; }
        if (isRevoked) return { k: 'revoked' };
        const ch = children.get(connId);
        if (ch === undefined) { c.malformed++; return { k: 'malformed' }; }
        if (!budget.wouldBytes(n, now)) { c.transitsDenied++; const v = budget.bytes(n, now) as Exclude<QuotaVerdict, { ok: true }>; log(now, 'transitDenied', connId, ch.domaine, v.quota); return { k: 'quota', reason: v.quota }; }
        if (host !== null && !host.wouldBytes(n, now)) { c.transitsDenied++; log(now, 'transitDenied', connId, ch.domaine, 'plafond hôte global (octets/s)'); return { k: 'quota', reason: 'plafond hôte global (bytesPerSec) dépassé ([ErrQuota])' }; }
        budget.bytes(n, now);
        if (host !== null) host.bytes(n, now);
        if (dir === 'in') ch.bytesIn += n; else ch.bytesOut += n;
        c.transits++;
        return { k: 'ok' };
      },
      transitMsg(connId, now) {
        if (!isStr(connId, CONN_ID_LEN) || !isFin(now)) { c.malformed++; return { k: 'malformed' }; }
        if (isRevoked) return { k: 'revoked' };
        const ch = children.get(connId);
        if (ch === undefined) { c.malformed++; return { k: 'malformed' }; }
        if (!budget.wouldMsg(now)) { c.transitsDenied++; const v = budget.msg(now) as Exclude<QuotaVerdict, { ok: true }>; log(now, 'transitDenied', connId, ch.domaine, v.quota); return { k: 'quota', reason: v.quota }; }
        if (host !== null && !host.wouldMsg(now)) { c.transitsDenied++; log(now, 'transitDenied', connId, ch.domaine, 'plafond hôte global (msgs/s)'); return { k: 'quota', reason: 'plafond hôte global (msgPerSec) dépassé ([ErrQuota])' }; }
        budget.msg(now);
        if (host !== null) host.msg(now);
        ch.msgs++;
        c.transits++;
        return { k: 'ok' };
      },
      closeConn(connId, now) {
        // r2 : close/revoke sont des primitives de NETTOYAGE/SÉCURITÉ — un `now` malformé
        // est COMPTÉ mais n'empêche JAMAIS l'action (l'inverse d'open/transit, où refuser
        // est la direction sûre) ; le timestamp ne nourrit que l'audit (0 = inconnu).
        if (!isStr(connId, CONN_ID_LEN)) { c.malformed++; return; }
        const ts = isFin(now) ? now : (c.malformed++, 0);
        const ch = children.get(connId);
        if (ch === undefined) { c.ignoredEvents++; return; } //  idempotent (déjà fermé/inconnu)
        children.delete(connId);
        budget.connClosed(ch.domaine); //   les DEUX étages relâchent le débit de conn
        if (host !== null) host.connClosed(ch.domaine);
        c.closes++;
        log(ts, 'close', connId, ch.domaine, null);
      },
      revoke(now) {
        const ts = isFin(now) ? now : (c.malformed++, 0); // r2 : une RÉVOCATION s'exécute TOUJOURS (§8.1) — jamais bloquée par un timestamp
        if (isRevoked) { c.ignoredEvents++; return []; } //  idempotent
        isRevoked = true;
        const ids: string[] = [];
        for (const [connId, ch] of children) { //  (a) CASCADE : chaque enfant fermé (l'hôte tient les fd)
          ids.push(connId);
          budget.connClosed(ch.domaine);
          if (host !== null) host.connClosed(ch.domaine);
          c.closes++;
        }
        children.clear();
        log(ts, 'revoke', null, null, `${ids.length} connexion(s) fermée(s)`);
        return ids;
      },
      consentDecide(reqId, allow) { gate.decide(reqId, allow); },
      revoked() { return isRevoked; },
      conn(connId) {
        if (!isStr(connId, CONN_ID_LEN)) return null;
        const ch = children.get(connId);
        return ch === undefined ? null : view(connId, ch);
      },
      conns() {
        const out: ConnView[] = [];
        for (const [connId, ch] of children) out.push(view(connId, ch)); // insertion-order : déterministe
        return out;
      },
      drainAudit() {
        const out: AuditEntry[] = [...audit];
        if (c.auditDropped > 0) { //  l'audit ne ment jamais en silence : le trou est GRAVÉ
          // EN QUEUE (r1) : la perte a eu lieu APRÈS le remplissage du tampon — les entrées
          // perdues sont les plus RÉCENTES ; la queue est l'endroit chronologiquement honnête
          // ET le seq (alloué au drain) reste STRICTEMENT croissant sur tout le flux drainé.
          const lastTs = audit.length > 0 ? audit[audit.length - 1].tsMs : 0; // dropped>0 ⇒ tampon plein ⇒ non-vide (fallback sûr)
          out.push({ seq: seq++, tsMs: lastTs, kind: 'auditOverflow', connId: null, domaine: null, detail: `${c.auditDropped} entrée(s) perdue(s) après seq ${seq - 2}` });
          c.auditDropped = 0;
        }
        audit.length = 0;
        return out;
      },
      budget() { return budget; },
      gate() { return gate; },
      counters() { return { ...c }; },
    },
  };
}
