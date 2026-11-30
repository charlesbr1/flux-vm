// src/flux/net/grant.ts — N12 flux-net : le GRANT `net:open(scope, profil, budget)` (§7.1)
// — validation totale de `record GrantNet`, table transport⇒profil, couverture
// requête-vs-grant, machine de budget/quotas (fenêtres fixes déterministes), plafond hôte
// global + composition « resserrer-seulement », porte de consentement par-domaine, file
// offline idempotente.
//
// ── Ce que ce module EST (et n'est pas) ────────────────────────────────────────────────
// Le versant STATIQUE-et-COMPTABLE de la capacité réseau : ce qui se DÉCIDE d'un grant
// scellé au manifeste (validité, couverture d'une demande, consentement, quota restant)
// — purement, sur temps virtuel, zéro fd. L'INTERPOSITION vivante (forwarder M, enfants
// par connexion, révocation cascade, audit) vit dans net/membrane.ts (N12 aussi) ; les
// APPLIERS du catalogue `Govern` (§8.4 : SetQuota/SetEgress/SetBreaker/…) sont N14 — ce
// module leur fournit seulement la LOI DE COUCHES : plafond hôte ≥ budget par-grant ≥
// limite runtime (la gouvernance ne peut que RESSERRER, `tightenBudget` = min par champ).
//
// ── Les sept livrables ─────────────────────────────────────────────────────────────────
// 1. `buildGrantNet` — le miroir host-form INERTE de `record GrantNet` (§7.1) : scope
//    (allowlist DURE de clés de domaine — l'unité même du connect-src), profil
//    {Fetch|Stream|Source}, budget 6-champs TOUT-BORNÉ, trust (plafond Auth scellé §7.2),
//    schedule {Always|Window}, cache par-grant|null. TOTAL des deux côtés (doctrine N7 :
//    jamais un throw, jamais un scellage-malformé ; chaque discriminant clos fail-closed).
// 2. `profileOfTransport` — la table TENIR-vs-ÉCHANGER (§7.1) : le TRANSPORT tranche,
//    jamais la surface — Http ⇒ Fetch (échange borné) ; Ws/Wt/Sse/Poll ⇒ Stream (une
//    connexion TENUE, fût-elle unidirectionnelle : reconnexion/heartbeat/backpressure
//    sont des préoccupations de canal).
// 3. `coverage` — la couverture d'une DEMANDE par un grant : domaine ∈ scope (match
//    exact de clé), profil requis ⊆ profil accordé (Source COUVRE Fetch ET Stream — le
//    seam §7.3 backfille en Http et vit en Ws sous UN grant), désignation d'auth DANS le
//    plafond trust (jamais au-delà, jamais une autre clé), schedule qui autorise l'instant.
//    Rend {ok}|{ok:false, reasons} — le [ErrCapDenied] est compilation-side (élaborateur),
//    CE contrôle est la re-vérification runtime de l'hôte (défense en profondeur).
// 4. `makeBudget` — les compteurs de quota d'UN grant : fenêtres FIXES par époque-seconde
//    (floor(now/1000) — la sémantique honnête d'un « perSec » de QUOTA, déterministe O(1) ;
//    le lissage token-bucket est un PACER, N9/pace — autre outil, autre rôle) pour
//    bytesPerSec/msgPerSec ; cumulatif totalBytes ; concurrents maxConns/
//    maxConnsPerDomaine ; plafond maxPages consulté au DÉPART d'un dépliage (le plafond
//    DUR du dépliage lui-même est N9). Dépassement = { err: 'quota' } + compteur —
//    [ErrQuota] livré comme msg, jamais un crash (§7.1).
// 5. `makeHostCeiling` — le plafond GLOBAL toutes-apps (anti-DoS, on par défaut §7.1) :
//    même machine, portée hôte (conns/octets/s/msgs/s) — la plateforme survit sans app
//    de gouvernance. `tightenBudget(base, tighter)` = min champ-à-champ (null = inchangé).
// 6. `makeConsentGate` — la porte de consentement PAR-DOMAINE (§7.1/§8.4 Approve) : le
//    PREMIER egress vers un domaine consenti-au-manifeste déclenche UN prompt (reqId
//    séquentiel déterministe) ; pending ⇒ jamais une tempête de re-prompts (idempotent par
//    domaine ET par connKey) ; denied ⇒ état INERTE façon [ErrCapDenied] surfacé msg.
//    decide(reqId) idempotent, inconnu ⇒ compté-ignoré. Le manifeste reste un PLAFOND :
//    la porte ne consent jamais un domaine hors-scope.
// 7. `makeOfflineQueue` — la file de Cmd offline (§7.1 net:offline) : n'admet QUE les Cmd
//    porteurs d'un idempotencyKey (le rejeu est sûr §2.3) — un effet non-idempotent émis
//    hors-ligne ÉCHOUE immédiatement (refus NetErr(Refused)-shaped, jamais un rejeu à
//    risque de doublon) ; FIFO à cap déclaré, débordement = rejet + compté (jamais un
//    enfle silencieux) ; drain() à la reconnexion rend l'ordre d'émission.
//
// ── Invariants ─────────────────────────────────────────────────────────────────────────
// Totalité : 0 throw (chaque entrée gardée, chaque discriminant clos confronté à son set
// ENTIER) ; A12 : scope/domaines/refs cappés, files bornées, fenêtres O(1) ; I7 : aucun
// horloge/entropie lue — now injecté par appel, reqIds séquentiels, sorties = fonction
// pure de la séquence d'appels. Threat model : objet PLAT (getter/Proxy hors-modèle, N7).
//
// Réfs : DESIGN-flux-net.md §7.1 (GrantNet/profils/budget/plafond/consentement/offline),
// §7.2 (trust/Auth), §8.2 (split mécanisme/politique), §8.4 (Approve/DenyReq — le broker
// répond à CETTE porte) ; plan APP §3 (caps scellées au manifeste).

import { CAPS, type Auth, type Transport } from './spec.ts';
import { MAX_PAGES_CAP } from './paginate.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 0. Bornes locales (A12) + gardes.
// ════════════════════════════════════════════════════════════════════════════════════════

export const SCOPE_CAP = 64; //          domaines par grant
export const DOMAIN_LEN = 253; //        clé de domaine (borne DNS)
export const MAX_CONNS_CAP = 4096; //    budget.maxConns
export const MSG_PER_SEC_CAP = 1_000_000;
export const CONSENT_PENDING_CAP = 64; // demandes de consentement en attente — ≥ SCOPE_CAP PAR CONSTRUCTION (pending ⊆ domaines distincts ⊆ scope) : la garde de débordement ne vit que pour un desc FORGÉ hors-buildGrantNet (défense totalité, r1)
export const OFFLINE_QUEUE_CAP = 4096; // cap MAX déclarable de la file offline
export const WINDOW_MS = 1000; //        fenêtre fixe des quotas « perSec »

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isIntIn = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. GrantNet — miroir host-form + validation totale.
// ════════════════════════════════════════════════════════════════════════════════════════

export type Profile = 'Fetch' | 'Stream' | 'Source';

export interface GrantBudget {
  readonly bytesPerSec: number;
  readonly totalBytes: number;
  readonly maxConns: number;
  readonly maxConnsPerDomaine: number;
  readonly msgPerSec: number;
  readonly maxPages: number;
}

export type GrantSchedule = { readonly tag: 'Always' } | { readonly tag: 'Window'; readonly sinceMs: number; readonly toMs: number };

export interface GrantCache { readonly ttlMs: number; readonly maxBytes: number; readonly staleWhileRevalidate: boolean }

export interface GrantNetDesc {
  readonly scope: readonly string[]; //   clés de domaine allowlistées (connect-src)
  readonly profil: Profile;
  readonly budget: GrantBudget;
  readonly trust: Auth; //                PLAFOND scellé (§7.2)
  readonly schedule: GrantSchedule;
  readonly cache: GrantCache | null;
}

const PROFILES = new Set(['Fetch', 'Stream', 'Source']);
const AUTH_TAGS = new Set(['Public', 'TierA', 'TierB']);

/** Valide un GrantNet host-form (§7.1) — TOTAL fail-closed, scope dédupliqué REFUSÉ
 * (un manifeste ne liste pas deux fois le même domaine : dérive d'auteur, pas un droit). */
export function buildGrantNet(input: unknown): { ok: GrantNetDesc } | { err: readonly string[] } {
  const e: string[] = [];
  if (!isObj(input)) return { err: ['grant : record attendu (§7.1)'] };
  const g = input as Record<string, unknown>;
  const scope: string[] = [];
  if (!Array.isArray(g.scope) || g.scope.length === 0 || g.scope.length > SCOPE_CAP) e.push(`grant.scope : vec(Domaine, 1..${SCOPE_CAP}) attendu`);
  else {
    const seen = new Set<string>();
    for (const d of g.scope) {
      if (!isStr(d, DOMAIN_LEN)) { e.push('grant.scope : clé de domaine string 1..253 attendue'); continue; }
      if (seen.has(d)) { e.push(`grant.scope : domaine '${d}' dupliqué`); continue; }
      seen.add(d);
      scope.push(d);
    }
  }
  if (typeof g.profil !== 'string' || !PROFILES.has(g.profil)) e.push('grant.profil : Fetch|Stream|Source attendu (set clos)');
  const b = g.budget;
  let budget: GrantBudget | null = null;
  if (!isObj(b)) e.push('grant.budget : record 6-champs attendu (tout borné, totalité)');
  else {
    const bb = b as Record<string, unknown>;
    if (!isIntIn(bb.bytesPerSec, 0, Number.MAX_SAFE_INTEGER)) e.push('grant.budget.bytesPerSec : entier ≥ 0 attendu');
    if (!isIntIn(bb.totalBytes, 0, Number.MAX_SAFE_INTEGER)) e.push('grant.budget.totalBytes : entier ≥ 0 attendu');
    if (!isIntIn(bb.maxConns, 0, MAX_CONNS_CAP)) e.push(`grant.budget.maxConns : entier 0..${MAX_CONNS_CAP} attendu`);
    if (!isIntIn(bb.maxConnsPerDomaine, 0, MAX_CONNS_CAP)) e.push(`grant.budget.maxConnsPerDomaine : entier 0..${MAX_CONNS_CAP} attendu`);
    else if (isIntIn(bb.maxConns, 0, MAX_CONNS_CAP) && (bb.maxConnsPerDomaine as number) > (bb.maxConns as number)) e.push('grant.budget : maxConnsPerDomaine > maxConns (incohérent)');
    if (!isIntIn(bb.msgPerSec, 0, MSG_PER_SEC_CAP)) e.push(`grant.budget.msgPerSec : entier 0..${MSG_PER_SEC_CAP} attendu`);
    if (!isIntIn(bb.maxPages, 0, MAX_PAGES_CAP)) e.push(`grant.budget.maxPages : entier 0..${MAX_PAGES_CAP} attendu (miroir N9)`);
    if (e.length === 0) budget = { bytesPerSec: bb.bytesPerSec as number, totalBytes: bb.totalBytes as number, maxConns: bb.maxConns as number, maxConnsPerDomaine: bb.maxConnsPerDomaine as number, msgPerSec: bb.msgPerSec as number, maxPages: bb.maxPages as number };
  }
  const t = g.trust;
  let trust: Auth | null = null;
  if (!isObj(t) || typeof t.tag !== 'string' || !AUTH_TAGS.has(t.tag)) e.push('grant.trust : Public|TierA(keyRef)|TierB(oauthScope) attendu (set clos)');
  else if (t.tag === 'TierA') {
    if (!isStr((t as { keyRef?: unknown }).keyRef, CAPS.AUTH_REF_LEN)) e.push('grant.trust.keyRef : string 1..256 attendue');
    else trust = { tag: 'TierA', keyRef: (t as { keyRef: string }).keyRef };
  } else if (t.tag === 'TierB') {
    if (!isStr((t as { oauthScope?: unknown }).oauthScope, CAPS.AUTH_REF_LEN)) e.push('grant.trust.oauthScope : string 1..256 attendue');
    else trust = { tag: 'TierB', oauthScope: (t as { oauthScope: string }).oauthScope };
  } else trust = { tag: 'Public' };
  const s = g.schedule;
  let schedule: GrantSchedule | null = null;
  if (!isObj(s) || (s.tag !== 'Always' && s.tag !== 'Window')) e.push('grant.schedule : Always|Window(since,to) attendu (set clos)');
  else if (s.tag === 'Window') {
    const since = (s as { sinceMs?: unknown }).sinceMs;
    const to = (s as { toMs?: unknown }).toMs;
    if (!isIntIn(since, 0, Number.MAX_SAFE_INTEGER) || !isIntIn(to, 0, Number.MAX_SAFE_INTEGER) || (since as number) >= (to as number)) e.push('grant.schedule.Window : entiers 0 ≤ since < to attendus');
    else schedule = { tag: 'Window', sinceMs: since as number, toMs: to as number };
  } else schedule = { tag: 'Always' };
  const cIn = g.cache ?? null;
  let cache: GrantCache | null = null;
  if (cIn !== null) {
    if (!isObj(cIn)) e.push('grant.cache : record{ttlMs, maxBytes, staleWhileRevalidate}|null attendu');
    else {
      const cc = cIn as Record<string, unknown>;
      if (!isIntIn(cc.ttlMs, 0, CAPS.DURATION_MS)) e.push('grant.cache.ttlMs : entier 0..DURATION_MS attendu');
      if (!isIntIn(cc.maxBytes, 0, Number.MAX_SAFE_INTEGER)) e.push('grant.cache.maxBytes : entier ≥ 0 attendu');
      if (typeof cc.staleWhileRevalidate !== 'boolean') e.push('grant.cache.staleWhileRevalidate : booléen attendu');
      if (e.length === 0) cache = { ttlMs: cc.ttlMs as number, maxBytes: cc.maxBytes as number, staleWhileRevalidate: cc.staleWhileRevalidate as boolean };
    }
  }
  if (e.length > 0) return { err: e };
  return { ok: { scope, profil: g.profil as Profile, budget: budget as GrantBudget, trust: trust as Auth, schedule: schedule as GrantSchedule, cache } };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. Transport ⇒ profil (tenir-vs-échanger, §7.1).
// ════════════════════════════════════════════════════════════════════════════════════════

/** Le TRANSPORT tranche : Http = échange borné (Fetch) ; Ws/Wt/Sse/Poll = connexion TENUE
 * (Stream — même unidirectionnelle : reconnexion/heartbeat/backpressure = canal). Tag
 * inconnu ⇒ null (fail-closed — jamais un profil deviné). */
export function profileOfTransport(tag: unknown): Exclude<Profile, 'Source'> | null {
  if (tag === 'Http') return 'Fetch';
  if (tag === 'Ws' || tag === 'Wt' || tag === 'Sse' || tag === 'Poll') return 'Stream';
  return null;
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. Couverture requête-vs-grant.
// ════════════════════════════════════════════════════════════════════════════════════════

export interface CoverageReq {
  readonly domaine: string; //           clé de domaine résolue par l'hôte
  readonly transportTag: Transport['tag'] | string;
  readonly auth: Auth | null; //         la DÉSIGNATION du NetSpec (§2.3) — null = aucune
  readonly nowMs: number; //             l'instant (schedule)
}

/** Un grant couvre-t-il cette demande ? — domaine ∈ scope (match EXACT de clé), profil
 * requis ⊆ accordé (Source couvre Fetch ET Stream — un seam §7.3 backfille en Http et vit
 * en Ws sous UN grant), auth DANS le plafond trust (même mode, MÊME réf — jamais une
 * autre clé, jamais au-delà ; null = pas de désignation, toujours dans le plafond),
 * schedule qui autorise l'instant. TOTAL : entrée malformée ⇒ raison, jamais un throw. */
export function coverage(grant: GrantNetDesc, req: CoverageReq): { readonly ok: true } | { readonly ok: false; readonly reasons: readonly string[] } {
  const r: string[] = [];
  if (!isObj(grant) || !Array.isArray(grant.scope) || !isObj(req)) return { ok: false, reasons: ['couverture : grant/req malformés'] };
  if (!isStr(req.domaine, DOMAIN_LEN) || !grant.scope.includes(req.domaine)) r.push(`domaine hors scope ([ErrCapDenied]) : '${typeof req.domaine === 'string' ? req.domaine : '?'}'`);
  const need = profileOfTransport(req.transportTag);
  if (need === null) r.push('transport hors set clos');
  else if (grant.profil !== 'Source' && grant.profil !== need) r.push(`profil ${need} requis, ${grant.profil} accordé`);
  const a = req.auth ?? null;
  if (a !== null) {
    const gt = (grant as { trust?: unknown }).trust; // r2 : le SEUL champ du grant déréférencé ici — gardé (un grant forgé trust:null jetait un TypeError HORS du point d'application §8.2)
    if (!isObj(a) || typeof a.tag !== 'string' || !AUTH_TAGS.has(a.tag)) r.push('auth : désignation malformée');
    else if (!isObj(gt) || typeof gt.tag !== 'string') r.push('trust : plafond malformé (grant forgé — fail-closed)');
    else if (a.tag !== gt.tag) r.push(`auth ${a.tag} hors du plafond trust ${gt.tag}`);
    // N13-r1-F4 (amendement post-sceau, finding aval prouvé) : la réf de la DÉSIGNATION est
    // gardée isStr AVANT le ≠ — la MÊME loi que resolveAuth (auth.ts N13) des deux côtés :
    // un desc forgé {tag:'TierA'} (keyRef undefined) face à un grant forgé sans keyRef
    // comparait undefined === undefined ⇒ « couvert » alors que la résolution le rejette.
    else if (a.tag === 'TierA' && (!isStr((a as { keyRef?: unknown }).keyRef, CAPS.AUTH_REF_LEN) || (a as { keyRef?: unknown }).keyRef !== (gt as { keyRef?: unknown }).keyRef)) r.push('auth TierA : keyRef absente/malformée ou ≠ celle du trust scellé');
    else if (a.tag === 'TierB' && (!isStr((a as { oauthScope?: unknown }).oauthScope, CAPS.AUTH_REF_LEN) || (a as { oauthScope?: unknown }).oauthScope !== (gt as { oauthScope?: unknown }).oauthScope)) r.push('auth TierB : oauthScope absent/malformé ou ≠ celui du trust scellé');
  }
  if (!scheduleAllows(grant.schedule, req.nowMs)) r.push('schedule : hors fenêtre horaire');
  return r.length === 0 ? { ok: true } : { ok: false, reasons: r };
}

/** Always ⇒ oui ; Window ⇒ since ≤ now < to ; malformé/now non-fini ⇒ non (fail-closed —
 * r3 : les BORNES sont re-typées aussi, une Window forgée à bornes string coerçait vrai). */
export function scheduleAllows(s: GrantSchedule, nowMs: number): boolean {
  if (!isFin(nowMs) || !isObj(s)) return false;
  if (s.tag === 'Always') return true;
  if (s.tag === 'Window') return isFin(s.sinceMs) && isFin(s.toMs) && nowMs >= s.sinceMs && nowMs < s.toMs;
  return false;
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Budget — compteurs de quota (fenêtres fixes déterministes).
// ════════════════════════════════════════════════════════════════════════════════════════

export type QuotaVerdict = { readonly ok: true } | { readonly ok: false; readonly quota: string };

export interface BudgetMachine {
  /** Ouvre une connexion (débit maxConns + maxConnsPerDomaine). */
  connOpened(domaine: string, nowMs: number): QuotaVerdict;
  connClosed(domaine: string): void;
  /** n octets transitent (fenêtre bytesPerSec + cumul totalBytes). */
  bytes(n: number, nowMs: number): QuotaVerdict;
  /** un message livré (fenêtre msgPerSec). */
  msg(nowMs: number): QuotaVerdict;
  /** PEEKS sans débit (la membrane vérifie DEUX étages — grant + plafond hôte — puis
   * committe les deux : two-phase atomique dans l'appel, jamais un remboursement). */
  wouldOpen(domaine: string): boolean;
  wouldBytes(n: number, nowMs: number): boolean;
  wouldMsg(nowMs: number): boolean;
  /** un dépliage de n pages peut-il PARTIR ? (plafond de grant — le plafond DUR est N9). */
  pagesAllowed(n: number): boolean;
  /** budgetUse §8.3 COMPLET {bytesPct, connsPct, msgPct} (+ cumuls bruts) — msgPct est
   * relatif à la fenêtre COURANTE (now injecté : fenêtre tournée ⇒ 0) ; budget 0 ⇒ 1
   * (100 % consommé) ; now non-fini ⇒ msgPct 1 (fail-closed conservateur, r1). */
  usage(nowMs: number): { readonly totalBytes: number; readonly conns: number; readonly bytesPct: number; readonly connsPct: number; readonly msgPct: number };
  counters(): { readonly quotaDenied: number; readonly malformed: number };
}

/** Fenêtres FIXES par époque-seconde (floor(now/1000)) : la sémantique HONNÊTE d'un quota
 * « perSec » — déterministe, O(1) d'état (le token-bucket lisse, il ne plafonne pas ; le
 * lissage est pace N9 / SetShape N14). Un champ à 0 = INTERDIT (0 conn, 0 octet…) — le
 * budget est un droit POSITIF explicite (§7.1 « tout borné »). */
export function makeBudget(b: GrantBudget): { ok: BudgetMachine } | { err: readonly string[] } {
  if (!isObj(b) || !isIntIn(b.bytesPerSec, 0, Number.MAX_SAFE_INTEGER) || !isIntIn(b.totalBytes, 0, Number.MAX_SAFE_INTEGER) || !isIntIn(b.maxConns, 0, MAX_CONNS_CAP) || !isIntIn(b.maxConnsPerDomaine, 0, MAX_CONNS_CAP) || !isIntIn(b.msgPerSec, 0, MSG_PER_SEC_CAP) || !isIntIn(b.maxPages, 0, MAX_PAGES_CAP)) {
    return { err: ['budget : 6 champs entiers bornés attendus (buildGrantNet les valide)'] };
  }
  let total = 0;
  let conns = 0;
  const perDomaine = new Map<string, number>();
  let winB = -1; //  époque de la fenêtre octets
  let inWinB = 0;
  let winM = -1;
  let inWinM = 0;
  const c = { quotaDenied: 0, malformed: 0 };
  const epoch = (now: number): number => Math.floor(now / WINDOW_MS);
  return {
    ok: {
      connOpened(domaine, now) {
        if (!isStr(domaine, DOMAIN_LEN) || !isFin(now)) { c.malformed++; return { ok: false, quota: 'entrée malformée' }; }
        if (conns >= b.maxConns) { c.quotaDenied++; return { ok: false, quota: `maxConns (${b.maxConns}) atteint ([ErrQuota])` }; }
        const d = perDomaine.get(domaine) ?? 0;
        if (d >= b.maxConnsPerDomaine) { c.quotaDenied++; return { ok: false, quota: `maxConnsPerDomaine (${b.maxConnsPerDomaine}) atteint pour '${domaine}' ([ErrQuota])` }; }
        conns++;
        perDomaine.set(domaine, d + 1);
        return { ok: true };
      },
      connClosed(domaine) {
        if (!isStr(domaine, DOMAIN_LEN)) { c.malformed++; return; }
        const d = perDomaine.get(domaine) ?? 0;
        if (d <= 0 || conns <= 0) { c.malformed++; return; } // fermeture sans ouverture : compté, jamais négatif
        if (d === 1) perDomaine.delete(domaine); else perDomaine.set(domaine, d - 1);
        conns--;
      },
      bytes(n, now) {
        if (!isIntIn(n, 0, Number.MAX_SAFE_INTEGER) || !isFin(now)) { c.malformed++; return { ok: false, quota: 'entrée malformée' }; }
        const ep = epoch(now);
        if (ep !== winB) { winB = ep; inWinB = 0; }
        if (total + n > b.totalBytes) { c.quotaDenied++; return { ok: false, quota: `totalBytes (${b.totalBytes}) dépassé ([ErrQuota])` }; }
        if (inWinB + n > b.bytesPerSec) { c.quotaDenied++; return { ok: false, quota: `bytesPerSec (${b.bytesPerSec}) dépassé ([ErrQuota])` }; }
        total += n;
        inWinB += n;
        return { ok: true };
      },
      msg(now) {
        if (!isFin(now)) { c.malformed++; return { ok: false, quota: 'entrée malformée' }; }
        const ep = epoch(now);
        if (ep !== winM) { winM = ep; inWinM = 0; }
        if (inWinM + 1 > b.msgPerSec) { c.quotaDenied++; return { ok: false, quota: `msgPerSec (${b.msgPerSec}) dépassé ([ErrQuota])` }; }
        inWinM++;
        return { ok: true };
      },
      wouldOpen(domaine) {
        if (!isStr(domaine, DOMAIN_LEN)) return false;
        return conns < b.maxConns && (perDomaine.get(domaine) ?? 0) < b.maxConnsPerDomaine;
      },
      wouldBytes(n, now) {
        if (!isIntIn(n, 0, Number.MAX_SAFE_INTEGER) || !isFin(now)) return false;
        const eff = epoch(now) !== winB ? 0 : inWinB; // la fenêtre TOURNERAIT au commit — le peek la voit vide
        return total + n <= b.totalBytes && eff + n <= b.bytesPerSec;
      },
      wouldMsg(now) {
        if (!isFin(now)) return false;
        const eff = epoch(now) !== winM ? 0 : inWinM;
        return eff + 1 <= b.msgPerSec;
      },
      pagesAllowed(n) { return isIntIn(n, 0, MAX_PAGES_CAP) && n <= b.maxPages; },
      usage(now) {
        const msgEff = !isFin(now) ? null : epoch(now) !== winM ? 0 : inWinM; // fenêtre tournée ⇒ 0 ; now malformé ⇒ conservateur
        return {
          totalBytes: total, conns,
          bytesPct: b.totalBytes === 0 ? 1 : total / b.totalBytes, //   §8.5 : déclencher sur budgetUse.bytesPct
          connsPct: b.maxConns === 0 ? 1 : conns / b.maxConns,
          msgPct: b.msgPerSec === 0 || msgEff === null ? 1 : msgEff / b.msgPerSec, // §8.3 budgetUse.msgPct (r1)
        };
      },
      counters() { return { ...c }; },
    },
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. Plafond hôte global + loi de couches.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Le plafond GLOBAL toutes-apps (§7.1, on par défaut — anti-DoS indépendant de la
 * gouvernance). Même machine que le budget, portée hôte : conns totales + octets/s +
 * msgs/s (totalBytes = ∞ : un hôte ne « s'épuise » pas en cumul, il régule le débit —
 * les 3 autres champs de grant n'ont pas de sens ici et valent leurs neutres). */
export function makeHostCeiling(h: { readonly maxConns: number; readonly bytesPerSec: number; readonly msgPerSec: number }): { ok: BudgetMachine } | { err: readonly string[] } {
  if (!isObj(h) || !isIntIn(h.maxConns, 0, MAX_CONNS_CAP) || !isIntIn(h.bytesPerSec, 0, Number.MAX_SAFE_INTEGER) || !isIntIn(h.msgPerSec, 0, MSG_PER_SEC_CAP)) {
    return { err: ['plafond hôte : {maxConns, bytesPerSec, msgPerSec} entiers bornés attendus'] };
  }
  return makeBudget({ bytesPerSec: h.bytesPerSec, totalBytes: Number.MAX_SAFE_INTEGER, maxConns: h.maxConns, maxConnsPerDomaine: h.maxConns, msgPerSec: h.msgPerSec, maxPages: MAX_PAGES_CAP });
}

/** La LOI DE COUCHES (§7.1) : plafond hôte ≥ budget par-grant ≥ limite runtime — la
 * gouvernance ne peut que RESSERRER. min champ-à-champ ; un champ null/malformé du
 * resserrement laisse la base (jamais un élargissement, fail-closed par construction). */
export function tightenBudget(base: GrantBudget, tighter: Partial<Record<keyof GrantBudget, number>> | null): GrantBudget {
  if (!isObj(base)) return { bytesPerSec: 0, totalBytes: 0, maxConns: 0, maxConnsPerDomaine: 0, msgPerSec: 0, maxPages: 0 };
  if (!isObj(tighter)) return base;
  const pick = (k: keyof GrantBudget, cap: number): number => {
    const t = (tighter as Record<string, unknown>)[k];
    const bv = base[k];
    if (!isIntIn(bv, 0, Number.MAX_SAFE_INTEGER)) return 0;
    if (!isIntIn(t, 0, cap)) return bv;
    return Math.min(bv, t as number);
  };
  const maxConns = pick('maxConns', MAX_CONNS_CAP);
  return {
    bytesPerSec: pick('bytesPerSec', Number.MAX_SAFE_INTEGER),
    totalBytes: pick('totalBytes', Number.MAX_SAFE_INTEGER),
    maxConns,
    // cohérence POST-min (r1) : resserrer maxConns seul ne doit pas laisser un
    // perDomaine > maxConns (l'invariant de buildGrantNet tient à travers la loi de couches)
    maxConnsPerDomaine: Math.min(pick('maxConnsPerDomaine', MAX_CONNS_CAP), maxConns),
    msgPerSec: pick('msgPerSec', MSG_PER_SEC_CAP),
    maxPages: pick('maxPages', MAX_PAGES_CAP),
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 6. Porte de consentement par-domaine.
// ════════════════════════════════════════════════════════════════════════════════════════

export type ConsentVerdict =
  | { readonly k: 'allowed' }
  | { readonly k: 'ask'; readonly reqId: number } //     PREMIER egress : UN prompt (une fois)
  | { readonly k: 'pending'; readonly reqId: number } // déjà demandé — JAMAIS une tempête
  | { readonly k: 'denied' } //                          état inerte façon [ErrCapDenied]
  | { readonly k: 'outOfScope' }; //                     le manifeste est un PLAFOND

export interface ConsentGate {
  /** Un connKey veut son PREMIER egress vers `domaine` — résout le consentement. */
  resolve(domaine: string, nowMs: number): ConsentVerdict;
  /** La décision (user prompt ou superviseur Approve/DenyReq §8.4). Idempotente ;
   * reqId inconnu/déjà tranché ⇒ ignoré+compté. */
  decide(reqId: number, allow: boolean): void;
  pendingRequests(): readonly { readonly reqId: number; readonly domaine: string }[];
  counters(): { readonly prompts: number; readonly allowed: number; readonly denied: number; readonly ignoredDecisions: number; readonly malformed: number };
}

export function makeConsentGate(grant: GrantNetDesc): { ok: ConsentGate } | { err: readonly string[] } {
  if (!isObj(grant) || !Array.isArray(grant.scope)) return { err: ['consentement : GrantNetDesc attendu'] };
  const scope = new Set(grant.scope.filter((d): d is string => isStr(d, DOMAIN_LEN)));
  // état par domaine : absent = jamais demandé ; {reqId} = pending ; true = allowed ; false = denied
  const state = new Map<string, number | boolean>();
  const byReq = new Map<number, string>();
  let nextReq = 1; //  séquentiel déterministe (I7)
  const c = { prompts: 0, allowed: 0, denied: 0, ignoredDecisions: 0, malformed: 0 };
  return {
    ok: {
      resolve(domaine, now) {
        if (!isStr(domaine, DOMAIN_LEN) || !isFin(now)) { c.malformed++; return { k: 'outOfScope' }; }
        if (!scope.has(domaine)) return { k: 'outOfScope' }; //  le scope scellé est un plafond dur
        const s = state.get(domaine);
        if (s === true) return { k: 'allowed' };
        if (s === false) return { k: 'denied' };
        if (typeof s === 'number') return { k: 'pending', reqId: s };
        if (byReq.size >= CONSENT_PENDING_CAP) { c.malformed++; return { k: 'denied' } } // débordement : fail-closed (jamais un enfle)
        const reqId = nextReq++;
        state.set(domaine, reqId);
        byReq.set(reqId, domaine);
        c.prompts++;
        return { k: 'ask', reqId };
      },
      decide(reqId, allow) {
        if (!isIntIn(reqId, 1, Number.MAX_SAFE_INTEGER) || typeof allow !== 'boolean') { c.malformed++; return; }
        const domaine = byReq.get(reqId);
        if (domaine === undefined) { c.ignoredDecisions++; return; } // inconnu/déjà tranché : idempotent
        byReq.delete(reqId);
        state.set(domaine, allow);
        if (allow) c.allowed++; else c.denied++;
      },
      pendingRequests() {
        const out: { reqId: number; domaine: string }[] = [];
        for (const [reqId, domaine] of byReq) out.push({ reqId, domaine }); // ordre d'insertion = ordre de reqId (déterministe)
        return out;
      },
      counters() { return { ...c }; },
    },
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 7. File de Cmd offline (idempotents SEULS).
// ════════════════════════════════════════════════════════════════════════════════════════

export type OfflineVerdict =
  | { readonly k: 'queued' }
  | { readonly k: 'refusedNonIdempotent' } // échec IMMÉDIAT NetErr(Refused)-shaped (§7.1)
  | { readonly k: 'rejectedOverflow' }; //    cap atteint : rejet + msg (jamais un enfle)

export interface OfflineQueue {
  enqueue(cmd: unknown, idemKey: unknown): OfflineVerdict;
  /** À la reconnexion : rend la file dans l'ORDRE d'émission (rejouée sous idempotencyKey)
   * et la vide. */
  drain(): readonly { readonly cmd: unknown; readonly idemKey: string }[];
  pending(): number;
  counters(): { readonly queued: number; readonly refusedNonIdempotent: number; readonly rejectedOverflow: number; readonly drained: number };
}

export function makeOfflineQueue(cap: number): { ok: OfflineQueue } | { err: readonly string[] } {
  if (!isIntIn(cap, 1, OFFLINE_QUEUE_CAP)) return { err: [`file offline : cap entier 1..${OFFLINE_QUEUE_CAP} attendu`] };
  const q: { cmd: unknown; idemKey: string }[] = [];
  const c = { queued: 0, refusedNonIdempotent: 0, rejectedOverflow: 0, drained: 0 };
  return {
    ok: {
      enqueue(cmd, idemKey) {
        // la file n'admet QUE les Cmd porteurs d'une clé d'idempotence (rejeu sûr §2.3) —
        // un effet non-idempotent émis hors-ligne échoue IMMÉDIATEMENT, jamais un rejeu à doublon
        if (!isStr(idemKey, 256)) { c.refusedNonIdempotent++; return { k: 'refusedNonIdempotent' }; }
        if (q.length >= cap) { c.rejectedOverflow++; return { k: 'rejectedOverflow' }; }
        q.push({ cmd, idemKey });
        c.queued++;
        return { k: 'queued' };
      },
      drain() {
        const out = q.slice();
        c.drained += q.length;
        q.length = 0;
        return out;
      },
      pending() { return q.length; },
      counters() { return { ...c }; },
    },
  };
}
