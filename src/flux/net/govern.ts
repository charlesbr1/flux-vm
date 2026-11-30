// src/flux/net/govern.ts — N14 flux-net : le plan de CONTRÔLE (§8.4) — catalogue `Govern`
// clos et inerte, garde anti-boucle de privilège PAR RÔLE, appliers (quota/rate/egress/
// shape/breaker/schedule/meter/approve), journal d'audit append-only.
//
// ── Ce que ce module EST ───────────────────────────────────────────────────────────────
// §8.2 : « L'HÔTE est l'unique POINT D'APPLICATION (data plane) ; l'app de gouvernance est
// la SOURCE DE POLITIQUE (control plane) — elle ne touche jamais un socket. » Ce module est
// la CHARNIÈRE : il valide une intention inerte, décide si elle a le droit d'exister, arme
// l'état de politique, et rend des EFFETS que l'hôte (seul détenteur des fd et des
// membranes) exécute. Aucun fd, aucun octet, aucune horloge ici — le temps est INJECTÉ.
//
// ── Les trois lois dures ───────────────────────────────────────────────────────────────
// 1. ANTI-BOUCLE DE PRIVILÈGE, PAR RÔLE (§8.4). « L'hôte refuse tout `Govern`
//    superviseur-émis ciblant le LM OU tout détenteur de `display:govern`/`net:govern` —
//    superviseur et LM sont exclus du périmètre de leur propre `KillSwitch`/`ForceQuit`. »
//    Deux raffinements que la lettre impose mais qu'une lecture rapide manque :
//    (a) La garde porte sur le PROPRIÉTAIRE RÉSOLU de la cible, pas sur l'argument
//        syntaxique. `ForceClose(connId)` ne nomme pas d'app — mais une connexion APPARTIENT
//        à une app : sans résolution connId→appId, un superviseur ferme les connexions du LM
//        une par une et contourne la garde en restant « dans la lettre ». On résout donc
//        CHAQUE bras vers son app propriétaire avant de juger.
//    (b) Un verbe GLOBAL (`KillSwitch`/`Resume`) ne se REFUSE pas — il s'applique AVEC
//        EXCLUSION : le design dit « exclus du PÉRIMÈTRE », pas « interdit ». Un coupe-circuit
//        que le privilégié pourrait annuler en le refusant ne protégerait personne ; un
//        coupe-circuit qui se tue lui-même ôterait à l'opérateur le moyen de le rouvrir.
//    Fail-closed partout : émetteur hors set ⇒ refus ; cible INCONNUE du registre ⇒ refus
//    (on ne peut pas PROUVER qu'elle n'est pas privilégiée — et §8.4 exige de toute façon
//    des identifiants EXISTANTS). Un geste UTILISATEUR (ocap racine, priorité 1) et un verbe
//    HÔTE ne sont pas bornés : gouverner le LM reste possible, jamais AUTO-émis.
// 2. LE MANIFESTE EST UN PLAFOND DUR (§7.1). « Couches : plafond hôte ≥ budget par-grant ≥
//    limite runtime de `net:govern` — la gouvernance ne peut que RESSERRER. » `SetQuota` ne
//    passe donc JAMAIS en écriture directe : il traverse `tightenBudget` (N12, min-seulement),
//    si bien qu'un quota « généreux » émis par un superviseur compromis ne peut pas ÉLARGIR
//    ce que le manifeste scellé a concédé. Idem `Approve` : il répond à la porte de
//    consentement N12 « toujours dans les bornes du scope scellé, jamais au-delà ».
// 3. TOUT EST JOURNALISÉ ET RÉVERSIBLE (§8.4). Le journal est APPEND-ONLY (seq strictement
//    croissant, débordement gravé en QUEUE — la leçon N12-r1 : un marqueur PRÉPENDU faisait
//    RÉGRESSER seq et déclenchait la fausse alarme des consommateurs anti-falsification), et
//    il enregistre les REFUS autant que les applications : une tentative d'escalade de
//    privilège est précisément ce qu'un audit existe pour retenir.
//
// ── Périmètre net / présentation ───────────────────────────────────────────────────────
// Le `variant Govern` est UN seul catalogue clos où la facette PRÉSENTATION (ForceRaise…
// SetKeepAlive, folder-ée du pilier affichage §6.4) coexiste avec la facette réseau. Ce
// module VALIDE, GARDE (la règle anti-boucle nomme `ForceQuit` explicitement) et AUDITE les
// 25 bras — mais n'APPLIQUE que les bras réseau : un bras de présentation ressort en
// `forward(display)` pour le plan d'affichage. Ne pas valider les bras display les ferait
// fail-OPEN chez nous ; en inventer la sémantique fabriquerait un contrat qui n'est pas le
// nôtre. La garde de privilège, elle, s'applique aux DEUX facettes — c'est le point.
//
// ── Ce que la garde de rôle ne couvre PAS (assumé, pas oublié) ─────────────────────────
// `SetRateLimit(domaine)` et `SetMeter(domaine)` sont DOMAINE-scopés : ils ne « ciblent »
// aucune app au sens §8.4, et un privilégié qui utiliserait ce domaine subit la politique
// comme tout le monde. C'est la lettre du design (la règle est app-ciblée) et le refuser
// casserait une politique globale légitime. Le résidu est NOMMÉ ici plutôt que masqué.
//
// ── Invariants ─────────────────────────────────────────────────────────────────────────
// Totalité : 0 throw sur toute entrée objet-plat, 0 action malformée appliquée (chaque bras
// confronté à son set ENTIER, chaque charge re-typée) ; A12 : caps partout, ZÉRO regex,
// journal borné ; I7 : temps INJECTÉ, fenêtres FIXES, itération ordonnée — et le temps ne
// coule JAMAIS en notre faveur (une horloge qui recule ne recharge aucun seau, n'ouvre aucun
// disjoncteur : `elapsed < 0` vaut 0).
//
// Réfs : DESIGN-flux-net.md §8.4 (catalogue/audit/réversibilité), §8.2 (split
// mécanisme/politique), §8.5 (le superviseur déclenche sur un ratio), §7.1 (plafond dur) ;
// N12 grant.ts (tightenBudget, scheduleAllows, ConsentGate) + membrane.ts (ForceClose/
// RevokeCap sont ses mécanismes) ; N14 telemetry.ts (la famille d'un champ déclencheur).

import { tightenBudget, scheduleAllows, MAX_CONNS_CAP, MSG_PER_SEC_CAP, type GrantBudget, type GrantSchedule } from './grant.ts';
import { familyOf, recordOf, type CountedPath } from './telemetry.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 0. Bornes locales (A12) + gardes.
// ════════════════════════════════════════════════════════════════════════════════════════

export const APP_ID_LEN = 256;
export const CONN_ID_LEN = 256;
export const DOMAIN_LEN = 253;
export const CAP_REF_LEN = 256;
export const UNIT_LEN = 64; //             unité d'un compteur de coût (SetMeter)
export const DETAIL_LEN = 1024; //         ligne de détail du journal — bornée elle aussi (r4)
export const TAG_LEN = 64; //              nom de bras — la SEULE chaîne attaquant-contrôlée
//                                          qui atteignait le journal SANS cap (r4) : borné en
//                                          COMPTE (AUDIT_CAP) ne borne pas la TAILLE
export const DURATION_CAP = 86_400_000; // 24 h — borne d'une fenêtre/réouverture
export const POLICY_CAP = 4096; //         entrées par table de politique (A12 — le modèle de menace est un superviseur COMPROMIS)
export const POLICY_ROOT_RESERVE = 1024; // r2-F5 : la RÉSERVE au-dessus de POLICY_CAP que
//                                          seul le geste RACINE peut entamer — un superviseur
//                                          compromis ne peut donc pas starver l'opérateur
export const AUDIT_CAP = 4096; //          journal borné (débordement gravé en QUEUE)
export const AUDIT_ROOT_RESERVE = 1024; // r18 : miroir d'AUDIT_CAP pour le rang RACINE — le
//                                          journal était la 9ᵉ ressource BORNÉE partagée et
//                                          la SEULE sans réserve (les 8 tables l'ont depuis r2)
export const RATE_CAP = 1_000_000; //      perSec / maxTps déclarables
export const BYTES_CAP = Number.MAX_SAFE_INTEGER;
export const WINDOW_MS = 1000; //          fenêtre FIXE des politiques « perSec » (miroir N12)

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNum0 = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
const isInt0 = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. Le catalogue clos (§8.4) — données INERTES validées, jamais du code.
// ════════════════════════════════════════════════════════════════════════════════════════

export type EgressMode = 'Allow' | 'Deny' | 'ProxyOnly';
export type KeepAlive = 'Allow' | 'Deny';

export type Govern =
  // — actions manuelles immédiates (membrane §8.1) —
  | { readonly tag: 'ForceClose'; readonly connId: string }
  | { readonly tag: 'RevokeCap'; readonly appId: string; readonly capRef: string }
  | { readonly tag: 'PauseApp'; readonly appId: string }
  | { readonly tag: 'ResumeApp'; readonly appId: string }
  | { readonly tag: 'KillSwitch' }
  | { readonly tag: 'Resume' }
  // — politique déclarative —
  | { readonly tag: 'SetQuota'; readonly appId: string; readonly quota: { readonly bytesPerSec: number; readonly totalBytes: number; readonly maxConns: number; readonly msgRate: number } }
  | { readonly tag: 'SetRateLimit'; readonly domaine: string; readonly perSec: number }
  | { readonly tag: 'SetEgress'; readonly appId: string; readonly domaine: string; readonly mode: EgressMode }
  | { readonly tag: 'SetShape'; readonly appId: string; readonly domaine: string; readonly shape: { readonly ceilBytesPerSec: number; readonly burstBytes: number } }
  | { readonly tag: 'SetBreaker'; readonly appId: string; readonly domaine: string; readonly breaker: { readonly errWindowMs: number; readonly errMax: number; readonly reopenAfterMs: number } }
  | { readonly tag: 'SetSchedule'; readonly appId: string; readonly domaine: string; readonly schedule: GrantSchedule }
  | { readonly tag: 'Approve'; readonly reqId: number }
  | { readonly tag: 'DenyReq'; readonly reqId: number }
  | { readonly tag: 'SetMeter'; readonly domaine: string; readonly meter: { readonly unit: string; readonly costPerUnit: number; readonly cap: number } }
  // — facette PRÉSENTATION (display §6.4) : validée + gardée + auditée ICI, appliquée là-bas —
  | { readonly tag: 'ForceRaise'; readonly appId: string }
  | { readonly tag: 'ForceFocus'; readonly appId: string }
  | { readonly tag: 'ForceMinimize'; readonly appId: string }
  | { readonly tag: 'ForceHide'; readonly appId: string }
  | { readonly tag: 'ForceQuit'; readonly appId: string }
  | { readonly tag: 'Relaunch'; readonly appId: string; readonly snap: number | null }
  | { readonly tag: 'Snapshot'; readonly appId: string }
  | { readonly tag: 'SetSceneBudget'; readonly appId: string; readonly scene: { readonly maxDrawOps: number; readonly maxInstances: number } }
  | { readonly tag: 'SetTickQuota'; readonly appId: string; readonly maxTps: number }
  | { readonly tag: 'SetKeepAlive'; readonly appId: string; readonly keepAlive: KeepAlive };

/** Les bras de la facette PRÉSENTATION — SSOT (doctrine N7 : une table, pas un prédicat qui
 * dérive). Sert au routage `forward(display)` ET à la garde de rôle, qui couvre les DEUX
 * facettes (`ForceQuit` est nommément visé par §8.4). */
const PRESENTATION_ARMS = new Set<string>([
  'ForceRaise', 'ForceFocus', 'ForceMinimize', 'ForceHide', 'ForceQuit',
  'Relaunch', 'Snapshot', 'SetSceneBudget', 'SetTickQuota', 'SetKeepAlive',
]);

const EGRESS_MODES = new Set<string>(['Allow', 'Deny', 'ProxyOnly']);

/** Valide une action host-form : chaque bras confronté au set CLOS, chaque charge re-typée.
 * TOTAL — 0 throw, et jamais une action malformée scellée. */
export function validateGovern(input: unknown): { ok: Govern } | { err: readonly string[] } {
  if (!isObj(input) || typeof input.tag !== 'string') return { err: ['govern : action {tag, …} attendue'] };
  if ((input.tag as string).length > TAG_LEN) return { err: [`govern : nom de bras > ${TAG_LEN} (hors catalogue clos — un tag non borné gonflait le journal)`] };
  const a = input as Record<string, unknown>;
  const t = a.tag as string;
  const app = () => (isStr(a.appId, APP_ID_LEN) ? null : `govern ${t} : appId string 1..${APP_ID_LEN} attendu`);
  const dom = () => (isStr(a.domaine, DOMAIN_LEN) ? null : `govern ${t} : domaine string 1..${DOMAIN_LEN} attendu`);
  const bad = (m: string | null): { err: readonly string[] } | null => (m === null ? null : { err: [m] });
  switch (t) {
    case 'KillSwitch': case 'Resume':
      return { ok: { tag: t } as Govern };
    case 'ForceClose':
      if (!isStr(a.connId, CONN_ID_LEN)) return { err: [`govern ForceClose : connId string 1..${CONN_ID_LEN} attendu`] };
      return { ok: { tag: 'ForceClose', connId: a.connId } };
    case 'RevokeCap': {
      const e = bad(app()); if (e) return e;
      if (!isStr(a.capRef, CAP_REF_LEN)) return { err: [`govern RevokeCap : capRef string 1..${CAP_REF_LEN} attendu`] };
      return { ok: { tag: 'RevokeCap', appId: a.appId as string, capRef: a.capRef } };
    }
    case 'PauseApp': case 'ResumeApp': case 'ForceRaise': case 'ForceFocus':
    case 'ForceMinimize': case 'ForceHide': case 'ForceQuit': case 'Snapshot': {
      const e = bad(app()); if (e) return e;
      return { ok: { tag: t, appId: a.appId as string } as Govern };
    }
    case 'SetQuota': {
      const e = bad(app()); if (e) return e;
      const q = a.quota;
      if (!isObj(q)) return { err: ['govern SetQuota : record {bytesPerSec, totalBytes, maxConns, msgRate} attendu'] };
      // r1-F3 : ENTIERS — le DOMAINE de `tightenBudget` (N12, isIntIn) est celui-ci. Avec
      // `isNum0`, un 100.5 était accepté, audité « applied »… et SILENCIEUSEMENT écarté par
      // tightenBudget : le superviseur lisait une politique appliquée là où l'app gardait
      // son budget scellé entier. Deux domaines qui se touchent doivent COÏNCIDER.
      // r14 : les bornes HAUTES sont celles de `tightenBudget` LUI-MÊME — IMPORTÉES, jamais
      // reproduites. r1 avait fait coïncider la FORME (entier), pas le DOMAINE : `maxConns`
      // était borné à `RATE_CAP` (1e6) quand `tightenBudget` n'accepte un resserrement que
      // dans 0..`MAX_CONNS_CAP` (4096) et ÉCARTE silencieusement tout ce qui dépasse. Un
      // `maxConns: 1_000_000` était donc audité « applied … maxConns=1000000 » pour un effet
      // NUL — la classe r1-F3 exacte (« audité applied, effet nul »), sur le champ FRÈRE que
      // le correctif d'alors n'avait pas couvert. `msgRate` passe par `MSG_PER_SEC_CAP` par la
      // même voie : sa coïncidence avec `RATE_CAP` était ACCIDENTELLE (deux notions qui
      // partagent une valeur), elle est désormais STRUCTURELLE — si N12 bouge, on bouge.
      if (!isInt0(q.bytesPerSec, BYTES_CAP) || !isInt0(q.totalBytes, BYTES_CAP) || !isInt0(q.maxConns, MAX_CONNS_CAP) || !isInt0(q.msgRate, MSG_PER_SEC_CAP)) {
        return { err: [`govern SetQuota : bytesPerSec/totalBytes ENTIERS 0..${BYTES_CAP}, maxConns 0..${MAX_CONNS_CAP}, msgRate 0..${MSG_PER_SEC_CAP} attendus (le domaine EXACT de tightenBudget N12 — hors domaine, le resserrement est écarté EN SILENCE)`] };
      }
      return { ok: { tag: 'SetQuota', appId: a.appId as string, quota: { bytesPerSec: q.bytesPerSec, totalBytes: q.totalBytes, maxConns: q.maxConns, msgRate: q.msgRate } } };
    }
    case 'SetRateLimit': {
      const e = bad(dom()); if (e) return e;
      // r5 : ENTIER — le compteur de fenêtre l'est, donc `n >= perSec` arrondissait au
      // SUPÉRIEUR : un perSec de 0,1 laissait passer 1 requête/s, dix fois la limite
      // DÉCLARÉE, et audité « applied ». Deux domaines qui se touchent doivent COÏNCIDER.
      if (!isInt0(a.perSec, RATE_CAP)) return { err: [`govern SetRateLimit : perSec ENTIER 0..${RATE_CAP} attendu (le compteur de fenêtre est entier)`] };
      return { ok: { tag: 'SetRateLimit', domaine: a.domaine as string, perSec: a.perSec } };
    }
    case 'SetEgress': {
      const e = bad(app()) ?? bad(dom()); if (e) return e;
      if (typeof a.mode !== 'string' || !EGRESS_MODES.has(a.mode)) return { err: ['govern SetEgress : mode hors set clos (Allow|Deny|ProxyOnly)'] };
      return { ok: { tag: 'SetEgress', appId: a.appId as string, domaine: a.domaine as string, mode: a.mode as EgressMode } };
    }
    case 'SetShape': {
      const e = bad(app()) ?? bad(dom()); if (e) return e;
      const s = a.shape;
      if (!isObj(s) || !isNum0(s.ceilBytesPerSec, BYTES_CAP) || !isNum0(s.burstBytes, BYTES_CAP)) {
        return { err: ['govern SetShape : record {ceilBytesPerSec, burstBytes} finis ≥ 0 attendu'] };
      }
      return { ok: { tag: 'SetShape', appId: a.appId as string, domaine: a.domaine as string, shape: { ceilBytesPerSec: s.ceilBytesPerSec, burstBytes: s.burstBytes } } };
    }
    case 'SetBreaker': {
      const e = bad(app()) ?? bad(dom()); if (e) return e;
      const b = a.breaker;
      if (!isObj(b) || !isInt0(b.errWindowMs, DURATION_CAP) || (b.errWindowMs as number) < 1 || !isInt0(b.errMax, RATE_CAP) || !isInt0(b.reopenAfterMs, DURATION_CAP)) {
        return { err: [`govern SetBreaker : {errWindowMs 1..${DURATION_CAP}, errMax ≥ 0, reopenAfterMs 0..${DURATION_CAP}} attendu`] };
      }
      return { ok: { tag: 'SetBreaker', appId: a.appId as string, domaine: a.domaine as string, breaker: { errWindowMs: b.errWindowMs, errMax: b.errMax, reopenAfterMs: b.reopenAfterMs } } };
    }
    case 'SetSchedule': {
      const e = bad(app()) ?? bad(dom()); if (e) return e;
      const s = a.schedule;
      if (!isObj(s) || (s.tag !== 'Always' && s.tag !== 'Window')) return { err: ['govern SetSchedule : Always|Window(since,to) attendu (set clos)'] };
      if (s.tag === 'Window') {
        if (!isFin(s.sinceMs) || !isFin(s.toMs) || (s.sinceMs as number) >= (s.toMs as number)) return { err: ['govern SetSchedule : Window sinceMs < toMs finis attendus'] };
        return { ok: { tag: 'SetSchedule', appId: a.appId as string, domaine: a.domaine as string, schedule: { tag: 'Window', sinceMs: s.sinceMs, toMs: s.toMs } } };
      }
      return { ok: { tag: 'SetSchedule', appId: a.appId as string, domaine: a.domaine as string, schedule: { tag: 'Always' } } };
    }
    case 'Approve': case 'DenyReq':
      // r1-F9 : le domaine des reqId ÉMIS par la porte scellée N12 commence à 1 (`nextReq`)
      // — accepter 0 journalisait « applied » une décision que la porte comptait `malformed`.
      if (!isInt0(a.reqId, Number.MAX_SAFE_INTEGER) || (a.reqId as number) < 1) return { err: [`govern ${t} : reqId entier ≥ 1 attendu (le domaine émis par la porte N12)`] };
      return { ok: { tag: t, reqId: a.reqId } as Govern };
    case 'SetMeter': {
      const e = bad(dom()); if (e) return e;
      const m = a.meter;
      if (!isObj(m) || !isStr(m.unit, UNIT_LEN) || !isNum0(m.costPerUnit, BYTES_CAP) || !isNum0(m.cap, BYTES_CAP)) {
        return { err: ['govern SetMeter : record {unit string, costPerUnit ≥ 0, cap ≥ 0} attendu'] };
      }
      return { ok: { tag: 'SetMeter', domaine: a.domaine as string, meter: { unit: m.unit, costPerUnit: m.costPerUnit, cap: m.cap } } };
    }
    case 'Relaunch': {
      const e = bad(app()); if (e) return e;
      const sn = a.snap ?? null; //  `na` ⇒ depuis init ; num ⇒ restore d'un snapshot
      if (sn !== null && !isInt0(sn, Number.MAX_SAFE_INTEGER)) return { err: ['govern Relaunch : snap entier ≥ 0 | na attendu'] };
      return { ok: { tag: 'Relaunch', appId: a.appId as string, snap: sn as number | null } };
    }
    case 'SetSceneBudget': {
      const e = bad(app()); if (e) return e;
      const s = a.scene;
      if (!isObj(s) || !isInt0(s.maxDrawOps, Number.MAX_SAFE_INTEGER) || !isInt0(s.maxInstances, Number.MAX_SAFE_INTEGER)) {
        return { err: ['govern SetSceneBudget : record {maxDrawOps, maxInstances} entiers ≥ 0 attendu'] };
      }
      return { ok: { tag: 'SetSceneBudget', appId: a.appId as string, scene: { maxDrawOps: s.maxDrawOps, maxInstances: s.maxInstances } } };
    }
    case 'SetTickQuota': {
      const e = bad(app()); if (e) return e;
      if (!isNum0(a.maxTps, RATE_CAP)) return { err: [`govern SetTickQuota : maxTps fini 0..${RATE_CAP} attendu`] };
      return { ok: { tag: 'SetTickQuota', appId: a.appId as string, maxTps: a.maxTps } };
    }
    case 'SetKeepAlive': {
      const e = bad(app()); if (e) return e;
      if (a.keepAlive !== 'Allow' && a.keepAlive !== 'Deny') return { err: ['govern SetKeepAlive : Allow|Deny attendu (set clos)'] };
      return { ok: { tag: 'SetKeepAlive', appId: a.appId as string, keepAlive: a.keepAlive } };
    }
    default:
      return { err: [`govern : bras '${t}' hors du catalogue clos (fail-closed)`] };
  }
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. La garde anti-boucle de privilège — PAR RÔLE, sur le propriétaire RÉSOLU.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Le collaborateur de consentement (r5). Ce n'est PAS une `ConsentGate` N12 : une porte
 * est scopée à UN grant, donc à UNE app, et elle numérote ses `reqId` à partir de 1 —
 * deux apps émettent donc le MÊME reqId 1. Un gouverneur qui tient une seule porte
 * appliquait la décision destinée à B sur la porte de A (vérifié), et un `reqId` qui ne
 * nomme aucune app échappait à la garde de rôle exactement comme `ForceClose(connId)`
 * avant r1 : un superviseur refusé sur SetEgress/ForceClose/RevokeCap vers le LM obtenait
 * le MÊME effet par `DenyReq`. L'hôte, lui, tient TOUTES les membranes : c'est donc lui
 * qui résout `reqId → app` et applique — §8.2 « l'hôte est l'unique point d'application ».
 * `decide` rend VRAI si la porte a réellement pris la décision : une décision IGNORÉE
 * (reqId inconnu ou déjà tranché) ne doit pas être auditée « applied » (§8.4). */
export interface ConsentRouter {
  ownerOf(reqId: number): string | null;
  decide(reqId: number, allow: boolean): boolean;
}

export type Emitter = 'user' | 'supervisor' | 'host';
const EMITTERS = new Set<string>(['user', 'supervisor', 'host']);

/** Les capacités qui font d'une app une PRIVILÉGIÉE au sens §8.4. */
export const PRIVILEGED_CAPS: readonly string[] = Object.freeze(['net:govern', 'display:govern']);

export interface RoleRegistry {
  /** Les apps CONNUES : `Govern` n'accepte que des identifiants EXISTANTS (§8.4). */
  isApp(appId: string): boolean;
  /** L'app est-elle le LM (`layoutManager{}`, display §6.4) ? */
  isLayoutManager(appId: string): boolean;
  /** Les capacités de l'app (pour y chercher `net:govern`/`display:govern`). */
  capsOf(appId: string): readonly string[];
  /** Le propriétaire d'une connexion — SANS lui, `ForceClose(connId)` contournerait la
   * garde en fermant les connexions d'un privilégié une par une. */
  appOfConn(connId: string): string | null;
  /** Toutes les apps connues — sert à calculer le PÉRIMÈTRE EXCLU d'un verbe global. */
  allApps(): readonly string[];
  /** Ce domaine EXISTE-t-il — c.-à-d. est-il une clé de l'allowlist (le scope d'un grant
   * scellé, §7.1) ? §8.4 exige des identifiants existants pour les TROIS sortes —
   * « appId/domaine/connId existants » — et `domaine` était la seule non vérifiée : une
   * COQUILLE armait la politique sur un domaine fantôme, était auditée « applied », et
   * laissait l'app NON gouvernée sur son vrai domaine. Fail-OPEN pour cinq des six bras
   * domaine-portants (rate/shape/breaker/schedule/meter autorisent par défaut). */
  isDomain(domaine: string): boolean;
}

/** Le `domaine` que porte une action, ou null si elle n'en porte pas (r10). SSOT du même
 * ordre que PRESENTATION_ARMS : un bras domaine-portant ajouté sans entrée ici échapperait
 * à la vérification d'existence. */
function domaineOf(a: Govern): { readonly porte: false } | { readonly porte: true; readonly domaine: unknown } {
  switch (a.tag) {
    case 'SetRateLimit': case 'SetMeter': case 'SetEgress':
    case 'SetShape': case 'SetBreaker': case 'SetSchedule':
      // r11 : retour DISCRIMINÉ — rendre la valeur brute faisait de `null` à la fois le
      // sentinelle « ce bras ne porte pas de domaine » et une VALEUR possible, si bien
      // qu'un `domaine: null` sautait la vérification d'existence au point d'entrée
      // PUBLIC (submit était protégé par validateGovern en amont, pas la garde publique).
      return { porte: true, domaine: (a as { domaine: unknown }).domaine };
    default: return { porte: false };
  }
}

/** Le propriétaire RÉSOLU de la cible d'une action, ou `null` si l'action est GLOBALE
 * (KillSwitch/Resume) ou DOMAINE-scopée (SetRateLimit/SetMeter) ou sans cible d'app
 * (Approve/DenyReq — la porte de consentement est scopée au grant, pas à une app tierce). */
function targetOf(a: Govern, reg: RoleRegistry, router: ConsentRouter | null): { readonly kind: 'app'; readonly appId: string } | { readonly kind: 'global' } | { readonly kind: 'none' } | { readonly kind: 'unresolved'; readonly what: string } {
  switch (a.tag) {
    case 'KillSwitch': case 'Resume': return { kind: 'global' };
    case 'SetRateLimit': case 'SetMeter': return { kind: 'none' };
    case 'Approve': case 'DenyReq': {
      // r5 : une demande de consentement APPARTIENT à un grant, et un grant à une app —
      // la résoudre est ce qui empêche ce bras d'être la porte dérobée de la garde.
      if (!isInt0(a.reqId, Number.MAX_SAFE_INTEGER) || a.reqId < 1) return { kind: 'unresolved', what: `reqId ${et(a.reqId)}` };
      const owner = router === null ? null : router.ownerOf(a.reqId);
      return isStr(owner, APP_ID_LEN) ? { kind: 'app', appId: owner } : { kind: 'unresolved', what: `reqId ${et(a.reqId)}` };
    }
    case 'ForceClose': {
      // r13 : l'identifiant est re-typé AVANT d'être remis au collaborateur — le lui
      // passer brut faisait porter à SON code la totalité que ce module promet (un registre
      // à lookup objet jette sur une clé null-prototype), et un collaborateur ne peut pas
      // être tenu de gérer ce que le module n'a pas validé.
      if (!isStr(a.connId, CONN_ID_LEN)) return { kind: 'unresolved', what: `connId ${et(a.connId)}` };
      const owner = reg.appOfConn(a.connId); //  la RÉSOLUTION qui ferme le contournement
      // r1-F1 : une connexion dont le PROPRIÉTAIRE ne se résout pas est une cible dont on
      // ne peut PAS RÉFUTER le privilège — `unresolved`, jamais `none`. C'était le seul
      // retour de registre hors-contrat qui RELÂCHAIT la garde (tous les autres la
      // resserrent), et donc le contournement même que ce résolveur existe pour fermer.
      // r6 : `isStr(…, APP_ID_LEN)` comme partout ailleurs — la réponse d'un collaborateur
      // atterrit dans le journal, et un `target` non borné rendait la ligne d'audit
      // illimitée malgré les caps r4 sur tag/detail.
      return isStr(owner, APP_ID_LEN) ? { kind: 'app', appId: owner } : { kind: 'unresolved', what: `connId '${et(a.connId)}'` };
    }
    default: {
      // r13 : l'identifiant est RE-TYPÉ ici comme il l'est déjà pour `connId`, `reqId` et
      // `domaine` — sinon un appId non-string arrivait brut à `reg.isApp`, et un registre
      // permissif le laissait passer en `allow`. (`submit` est couvert par validateGovern
      // en amont ; c'est la garde PUBLIQUE qui recevait le brut : le même site frère
      // oublié, encore.)
      const id = (a as { appId?: unknown }).appId;
      return isStr(id, APP_ID_LEN) ? { kind: 'app', appId: id } : { kind: 'unresolved', what: `appId ${et(id)}` };
    }
  }
}

/** Privilège PROUVÉ (r6) — la polarité inverse d'`isPrivileged` : ne rend vrai que si le
 * registre l'atteste EN CONTRAT. Sert au PÉRIMÈTRE d'exemption, où « je ne sais pas » doit
 * valoir « pas exempté » (donc tué), alors que dans la garde il vaut « privilégié » (donc
 * refusé). Les deux lectures sont fail-closed — chacune du bon côté. */
function provablyPrivileged(appId: string, reg: RoleRegistry): boolean {
  if (reg.isLayoutManager(appId) === true) return true;
  const caps = reg.capsOf(appId);
  if (!Array.isArray(caps)) return false; //  inclassable ⇒ PAS exempté (ici, doute = tué)
  for (const c of caps) if (PRIVILEGED_CAPS.includes(c as string)) return true;
  return false;
}

/** Cette app est-elle PRIVILÉGIÉE (LM ou détentrice d'une capacité de gouvernance) ?
 * TOTAL : un registre qui répond hors-contrat vaut PRIVILÉGIÉ (fail-closed — on ne relâche
 * jamais la garde sur un doute).
 * r22 : ce bloc était empilé AU-DESSUS de `provablyPrivileged`, dont la polarité est
 * l'INVERSE (`!Array.isArray(caps) ⇒ false`, « inclassable ⇒ PAS exempté »). Le lecteur qui
 * le prenait pour son contrat en concluait qu'une app inclassable est EXEMPTÉE d'un
 * KillSwitch superviseur — fail-OUVERT — quand `killed()` la déclare TUÉE ; et le
 * « nettoyage » qui suit de croire les deux prédicats équivalents rouvre r7 verbatim. C'est
 * la polarité qui a coûté DEUX findings (r6 puis r7) : son commentaire vit désormais sur
 * la fonction qu'il décrit. */
function isPrivileged(appId: string, reg: RoleRegistry): boolean {
  if (reg.isLayoutManager(appId) !== false) return true; //  !== false : un retour non-booléen vaut privilégié
  const caps = reg.capsOf(appId);
  if (!Array.isArray(caps)) return true; //                  hors-contrat ⇒ privilégié
  for (const c of caps) if (PRIVILEGED_CAPS.includes(c as string)) return true;
  return false;
}

export type RoleVerdict =
  | { readonly k: 'allow' }
  /** Verbe GLOBAL émis par le superviseur : il s'applique, mais les privilégiés sont hors
   * de son PÉRIMÈTRE (§8.4) — la liste est rendue à l'hôte, qui les épargne. */
  | { readonly k: 'allowExcept'; readonly excluded: readonly string[] }
  | { readonly k: 'refuse'; readonly reason: string };

/** La garde §8.4. Seul l'émetteur `supervisor` est borné : un geste UTILISATEUR (ocap
 * racine) et un verbe HÔTE gouvernent le LM et le superviseur — jamais AUTO-émis. */
export function roleGuard(emitter: unknown, action: Govern, reg: RoleRegistry, router?: ConsentRouter | null): RoleVerdict {
  if (!isRegistry(reg)) return { k: 'refuse', reason: 'registre de rôles incomplet — fail-closed (aucun privilège ne peut être RÉFUTÉ sans lui)' };
  if (!isObj(action) || typeof (action as { tag?: unknown }).tag !== 'string') return { k: 'refuse', reason: 'action malformée — fail-closed' };
  // r8 : la garde PUBLIQUE vérifie le routeur comme le constructeur le fait (r1-F2 :
  // « jamais un throw différé ») — le correctif n'avait été posé que sur UN des deux points
  // d'entrée publics qui l'acceptent, et l'autre échouait par EXCEPTION au lieu d'un refus.
  const rt = router ?? null;
  if (rt !== null && (!isObj(rt) || typeof rt.ownerOf !== 'function' || typeof rt.decide !== 'function')) {
    return { k: 'refuse', reason: 'routeur de consentement incomplet ({ownerOf, decide} requis) — fail-closed' };
  }
  // r14 : le TROISIÈME site de la classe r2-F4 — un collaborateur qui JETTE. `submit` (r2-F4)
  // puis `killed()` (r6-F7) l'absorbaient chacun ; la garde PUBLIQUE, elle, laissait
  // l'exception traverser ses SEPT points d'appel (les six méthodes du registre + `ownerOf`),
  // sur le point d'entrée MÊME de l'anti-escalade. §8.4 y exige un refus TYPÉ : un throw ne
  // RÉFUTE aucun privilège, et l'hôte qui interroge la garde avant d'agir recevait une
  // exception là où le module promet « fail-closed partout ». Le patron « un site sur N »,
  // encore — et sur cette fonction précise, déjà : r8 y avait ajouté la vérification du
  // routeur que le constructeur faisait seul.
  try {
    return roleGuardOn(emitter, action, reg, rt, targetOf(action, reg, rt));
  } catch {
    return { k: 'refuse', reason: 'govern : collaborateur injecté défaillant (throw) — garde fail-closed (§8.4 : un privilège non RÉFUTABLE vaut refus)' };
  }
}

/** Étiquette BORNÉE d'un identifiant pour un message de refus (r12). `submit` tronque au
 * journal, mais la garde PUBLIQUE rend sa raison à l'APPELANT : un connId/appId/reqId de
 * 2 Mo y produisait une chaîne de 2 Mo. r11 avait posé cette borne pour `domaine` sur ce
 * même chemin — les trois identifiants frères y étaient restés bruts (le patron « un site
 * sur N », encore). */
const et = (v: unknown): string => {
  // TOTALE (r13) : `String(v)` JETTE sur un objet plat sans `toString` — `Object.create(null)`
  // ou un `{"toString": null}` sorti d'un JSON.parse. Ce sont des données PLATES, pas des
  // accesseurs piégés : le modèle de menace de la campagne les met DANS le périmètre, et
  // l'en-tête promet « 0 throw sur toute entrée objet-plat ». La garde publique renvoyait
  // donc une EXCEPTION au lieu d'un refus — sur le point d'entrée même de l'anti-escalade,
  // laissant la décision ni refusée ni auditable (la classe payée en r8 sur ce même
  // chemin). Aucune coercition d'objet ici : seuls les scalaires ont une étiquette.
  if (typeof v === 'string') return v.length <= APP_ID_LEN ? v : `${v.slice(0, APP_ID_LEN)}…`;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  return '(non-scalaire)';
};

/** La garde sur une cible DÉJÀ RÉSOLUE (r6). `submit` résout UNE FOIS et partage : la
 * double évaluation faisait interroger le collaborateur deux fois, si bien que la garde
 * jugeait la PREMIÈRE réponse et que le journal imputait l'action à la SECONDE — un
 * ForceClose autorisé sur une app ordinaire s'inscrivait « appliqué contre le LM », et
 * réciproquement un refus pouvait viser une app jamais jugée. C'est la classe exacte du
 * défaut de double lecture payé en r4 sur buildSnapshot, ici entre garde et journal. */
function roleGuardOn(emitter: unknown, action: Govern, reg: RoleRegistry, router: ConsentRouter | null, tgt: ReturnType<typeof targetOf>): RoleVerdict {
  if (typeof emitter !== 'string' || !EMITTERS.has(emitter)) return { k: 'refuse', reason: 'émetteur hors set clos (user|supervisor|host) — fail-closed' };
  // §8.4 exige des identifiants EXISTANTS — de TOUT émetteur : une cible qui ne se résout
  // pas n'est pas gouvernable, et son non-privilège n'est pas réfutable (r1-F1).
  if ((action.tag === 'Approve' || action.tag === 'DenyReq') && (router === undefined || router === null)) {
    // r6 : deux fautes DISTINCTES ne doivent pas se confondre en un message qui affirme la
    // première — « ce reqId ne nomme rien » ≠ « ce déploiement n'a injecté aucun routeur ».
    return { k: 'refuse', reason: 'govern : aucun routeur de consentement injecté — décision non routable (faute de déploiement, pas un reqId inconnu)' };
  }
  if (tgt.kind === 'unresolved') return { k: 'refuse', reason: `${tgt.what} sans propriétaire résolu (§8.4 : identifiants EXISTANTS — fail-closed)` };
  // …et `domaine` est le TROISIÈME identifiant que §8.4 nomme (r10) : une politique armée
  // sur une COQUILLE était auditée « applied » et laissait l'app NON gouvernée sur son VRAI
  // domaine — « audité applied, effet nul », et fail-OPEN pour cinq des six bras
  // domaine-portants (rate/shape/breaker/schedule/meter autorisent en l'absence de règle).
  const dom = domaineOf(action);
  if (dom.porte && (!isStr(dom.domaine, DOMAIN_LEN) || reg.isDomain(dom.domaine) !== true)) {
    return { k: 'refuse', reason: `domaine ${isStr(dom.domaine, DOMAIN_LEN) ? `'${dom.domaine}'` : 'malformé'} hors allowlist (§8.4 : identifiants EXISTANTS — fail-closed)` };
  }
  if (emitter !== 'supervisor') {
    // user / host : non bornés — mais un verbe global reste global (aucune exclusion)
    if (tgt.kind === 'app' && reg.isApp(tgt.appId) !== true) return { k: 'refuse', reason: `cible '${et(tgt.appId)}' inconnue du registre (§8.4 : identifiants EXISTANTS)` };
    return { k: 'allow' };
  }
  if (tgt.kind === 'global') {
    // (b) le coupe-circuit s'applique AVEC EXCLUSION, il ne se refuse pas
    return { k: 'allowExcept', excluded: privilegedApps(reg) };
  }
  if (tgt.kind === 'none') return { k: 'allow' };
  if (reg.isApp(tgt.appId) !== true) return { k: 'refuse', reason: `cible '${et(tgt.appId)}' inconnue du registre (§8.4 : identifiants EXISTANTS — fail-closed)` };
  if (isPrivileged(tgt.appId, reg)) {
    return { k: 'refuse', reason: `anti-boucle de privilège (§8.4) : un Govern superviseur-émis ne cible ni le LM ni un détenteur de net:govern/display:govern — '${et(tgt.appId)}' l'est (geste UTILISATEUR ou verbe hôte requis)` };
  }
  return { k: 'allow' };
}

/** La liste ORDONNÉE (I7) des apps privilégiées connues du registre — le périmètre EXCLU
 * d'un verbe global superviseur-émis. */
function privilegedApps(reg: RoleRegistry): readonly string[] {
  const all = reg.allApps();
  if (!Array.isArray(all)) return Object.freeze([]);
  const out: string[] = [];
  // r7 : `provablyPrivileged` — le MÊME prédicat que `killed()`. Avec `isPrivileged`
  // (doute ⇒ privilégié) les deux moitiés de la MÊME décision se contredisaient, et celle
  // que l'HÔTE EXÉCUTE était la fail-OPEN : un registre dont `isLayoutManager` est un
  // simple lookup Map (⇒ undefined hors LM) faisait EXEMPTER toutes les apps du
  // coupe-circuit global, fd compris, pendant que `killed()` les déclarait tuées. r6 n'avait
  // corrigé qu'UN des deux sites : la contradiction avait changé de sens, pas disparu.
  for (const id of all) if (isStr(id, APP_ID_LEN) && provablyPrivileged(id, reg)) out.push(id);
  out.sort(); //  ordre déterministe — jamais celui d'une table de hachage
  return Object.freeze(out);
}

/** Garde de FORME du registre : les 6 méthodes exigées AU CONSTRUCTEUR, jamais un throw
 * différé au premier `Govern` (la leçon N12-r2 sur le plafond hôte PARTIEL). */
function isRegistry(r: unknown): r is RoleRegistry {
  return isObj(r) && typeof r.isApp === 'function' && typeof r.isLayoutManager === 'function'
    && typeof r.capsOf === 'function' && typeof r.appOfConn === 'function' && typeof r.allApps === 'function'
    && typeof r.isDomain === 'function';
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. Les appliers — l'état de politique armé, interrogé par l'hôte au point d'application.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Ce que l'HÔTE doit exécuter (il tient les fd et les membranes) — descriptions INERTES,
 * jamais un appel : le module décide, l'hôte agit (§8.2). */
export type GovernEffect =
  | { readonly k: 'closeConn'; readonly connId: string }
  | { readonly k: 'revokeCap'; readonly appId: string; readonly capRef: string }
  | { readonly k: 'pauseApp'; readonly appId: string }
  | { readonly k: 'resumeApp'; readonly appId: string }
  /** Coupe-circuit global : fermer TOUT sauf le périmètre exclu (§8.4). */
  | { readonly k: 'killAll'; readonly except: readonly string[] }
  | { readonly k: 'resumeAll' }
  /** §8.4 : « une borne Pause/Resume est JOURNALISÉE dans le [msg] de l'app gouvernée (le
   * re-pli reproduit la coupure de façon déterministe) » — sans quoi suspendre la livraison
   * casserait l'invariant « re-plier [msg] reconstruit le Model bit-à-bit ». */
  | { readonly k: 'journalBound'; readonly appId: string; readonly bound: 'Pause' | 'Resume' | 'CapRevoked' }
  | { readonly k: 'consentDecided'; readonly reqId: number; readonly allow: boolean };

export type GovernOutcome =
  | { readonly k: 'applied'; readonly effects: readonly GovernEffect[] }
  /** Bras de la facette PRÉSENTATION : validé, gardé et AUDITÉ ici — appliqué par le plan
   * d'affichage (display §6.4), dont ce module n'invente pas la sémantique. */
  | { readonly k: 'forward'; readonly plane: 'display'; readonly action: Govern }
  | { readonly k: 'refused'; readonly reason: string };

export interface Governor {
  /** Le chemin COMPLET d'une intention : validation → garde de rôle → application →
   * audit. Un refus est audité comme une application (une tentative d'escalade est
   * précisément ce qu'un journal retient). */
  submit(emitter: unknown, action: unknown, nowMs: unknown): GovernOutcome;
  // — les interrogations du POINT D'APPLICATION (l'hôte, à chaque franchissement) —
  /** Pare-feu d'egress §8.4 : DEFAULT-DENY par-app par-domaine. */
  egressMode(appId: string, domaine: string): EgressMode;
  /** Le budget RESSERRÉ d'une app : `tightenBudget` (N12) contre le manifeste scellé — la
   * gouvernance ne peut que RÉTRÉCIR (§7.1). Aucune politique ⇒ le manifeste tel quel. */
  effectiveBudget(appId: string, sealed: GrantBudget): GrantBudget;
  /** Le lissage §8.4 (seau à jetons) : n octets peuvent-ils PARTIR maintenant ? DÉBITE. */
  shapeAllows(appId: string, domaine: string, n: number, nowMs: number): boolean;
  /** PEEKS sans débit — la doctrine N12 (« la membrane vérifie les étages PUIS committe :
   * two-phase atomique, jamais un remboursement ») étendue aux TROIS étages que N14 ajoute
   * au même point de transit. Sans eux, un transit refusé par l'un avait déjà brûlé les
   * autres : le compteur de COÛT facturait des octets jamais partis et pouvait déclencher
   * son disjoncteur sur un transit qui n'a pas eu lieu. L'hôte PEEK les trois, puis commit. */
  wouldShape(appId: string, domaine: string, n: number, nowMs: number): boolean;
  wouldRate(domaine: string, nowMs: number): boolean;
  wouldMeter(domaine: string, units: number): boolean;
  /** Le throttle par-domaine (fenêtre FIXE, la sémantique honnête d'un « perSec »). */
  rateAllows(domaine: string, nowMs: number): boolean;
  /** Le disjoncteur : ouvert ⇒ refus jusqu'à `reopenAfter`. */
  breakerAllows(appId: string, domaine: string, nowMs: number): boolean;
  /** Signale un incident au disjoncteur (l'hôte l'appelle sur NetErr). */
  breakerRecordError(appId: string, domaine: string, nowMs: number): void;
  /** La politique horaire §8.4. */
  scheduleAllowsAt(appId: string, domaine: string, nowMs: number): boolean;
  /** Comptabilité de coût : consommer n unités — `cap` atteint ⇒ disjoncteur de COÛT. */
  meterCharge(domaine: string, units: number): boolean;
  meterState(domaine: string): { readonly unit: string; readonly spent: number; readonly cap: number } | null;
  /** Le coupe-circuit global est-il armé pour cette app (§8.4 : default-deny total) ? */
  killed(appId: string): boolean;
  paused(appId: string): boolean;
  /** Un déclencheur de politique ne lit qu'un champ CLASSÉ (§8.3/§8.5) — la porte est celle
   * de telemetry.ts, pas une seconde table. */
  triggerFieldOk(path: unknown): path is CountedPath;
  /** …et QUEL record le fournit (r11). Un chemin de `PaneTelemetry` est CLASSÉ — §8.3 le
   * dit et nomme `drawOps > plafond` comme déclencheur canonique — mais aucun instantané
   * de CONNEXION ne le porte : sans cette réponse, un opérateur armait un déclencheur
   * définitivement inerte. Le plan d'affichage fournit les instantanés de pane ; ce module
   * ne les construit pas (il n'invente pas la sémantique display, §8.2), il dit seulement
   * où les chercher. `null` = chemin hors table. */
  triggerFieldRecord(path: unknown): 'conn' | 'pane' | null;
  drainAudit(): readonly GovernAudit[];
  counters(): { readonly submitted: number; readonly applied: number; readonly refused: number; readonly forwarded: number; readonly malformed: number };
}

export type GovernAudit = {
  readonly seq: number; //   STRICTEMENT croissant — append-only, jamais réécrit
  readonly tsMs: number; //  horodatage hôte-autoritatif (le now INJECTÉ)
  readonly emitter: Emitter | 'invalide';
  readonly tag: string;
  readonly verdict: 'applied' | 'forward' | 'refused';
  readonly target: string | null;
  readonly detail: string | null;
};

/** Fenêtre FIXE par époque-seconde — la sémantique HONNÊTE d'un quota « perSec »
 * (miroir N12 : le token-bucket lisse, il ne plafonne pas). */
const windowOf = (nowMs: number): number => Math.floor(nowMs / WINDOW_MS);

/** Le RANG d'autorité d'un émetteur (§8.4 : le geste utilisateur est « ocap racine,
 * PRIORITÉ 1 »). Sert à deux lois : une autorité inférieure ne LÈVE pas le coupe-circuit
 * d'une supérieure (r2-F1), et la table de politique garde une RÉSERVE que le superviseur
 * ne peut pas épuiser (r2-F5). */
const emitterRank = (e: Emitter): number => (e === 'supervisor' ? 1 : 2); // user/host = racine

/** L'OBJET et les VALEURS d'une action, pour le journal (§8.4 : « qui a fermé/révoqué/
 * plafonné QUOI, quand, QUELS VOLUMES »). Déterministe et borné : chaque champ vient d'une
 * charge DÉJÀ validée et cappée, donc la ligne d'audit l'est aussi. */
function describe(a: Govern): string {
  switch (a.tag) {
    case 'ForceClose': return `connId=${a.connId}`;
    case 'RevokeCap': return `appId=${a.appId} capRef=${a.capRef}`;
    case 'PauseApp': case 'ResumeApp': return `appId=${a.appId}`;
    case 'KillSwitch': case 'Resume': return 'portée=globale';
    case 'SetQuota': return `appId=${a.appId} bytesPerSec=${a.quota.bytesPerSec} totalBytes=${a.quota.totalBytes} maxConns=${a.quota.maxConns} msgRate=${a.quota.msgRate}`;
    case 'SetRateLimit': return `domaine=${a.domaine} perSec=${a.perSec}`;
    case 'SetEgress': return `appId=${a.appId} domaine=${a.domaine} mode=${a.mode}`;
    case 'SetShape': return `appId=${a.appId} domaine=${a.domaine} ceilBytesPerSec=${a.shape.ceilBytesPerSec} burstBytes=${a.shape.burstBytes}`;
    case 'SetBreaker': return `appId=${a.appId} domaine=${a.domaine} errWindowMs=${a.breaker.errWindowMs} errMax=${a.breaker.errMax} reopenAfterMs=${a.breaker.reopenAfterMs}`;
    case 'SetSchedule': return a.schedule.tag === 'Window' ? `appId=${a.appId} domaine=${a.domaine} fenêtre=[${a.schedule.sinceMs},${a.schedule.toMs})` : `appId=${a.appId} domaine=${a.domaine} horaire=Always`;
    case 'Approve': case 'DenyReq': return `reqId=${a.reqId}`;
    case 'SetMeter': return `domaine=${a.domaine} unit=${a.meter.unit} costPerUnit=${a.meter.costPerUnit} cap=${a.meter.cap}`;
    case 'Relaunch': return `appId=${a.appId} snap=${a.snap === null ? 'na' : a.snap}`;
    case 'SetSceneBudget': return `appId=${a.appId} maxDrawOps=${a.scene.maxDrawOps} maxInstances=${a.scene.maxInstances}`;
    case 'SetTickQuota': return `appId=${a.appId} maxTps=${a.maxTps}`;
    case 'SetKeepAlive': return `appId=${a.appId} keepAlive=${a.keepAlive}`;
    default: return `appId=${(a as { appId?: string }).appId ?? '?'}`; // bras présentation app-ciblés
  }
}

export function makeGovernor(reg: unknown, opts?: { readonly consent?: ConsentRouter | null }): { ok: Governor } | { err: readonly string[] } {
  if (!isRegistry(reg)) return { err: ['govern : registre {isApp, isLayoutManager, capsOf, appOfConn, allApps, isDomain} requis'] };
  // r1-F2 : la porte injectée est vérifiée AU CONSTRUCTEUR (la leçon N12-r2 : jamais un
  // throw différé au premier Govern). Sans cette garde, un `{consent:{}}` passait la
  // construction puis JETAIT dans submit — et l'action n'était alors ni appliquée, ni
  // refusée, ni AUDITÉE : une décision s'évaporait du journal, qui est une primitive de
  // sécurité (§8.4 « tout est journalisé »).
  const cg = opts !== undefined && isObj(opts) ? opts.consent : undefined;
  if (cg !== undefined && cg !== null && (!isObj(cg) || typeof cg.decide !== 'function' || typeof cg.ownerOf !== 'function')) {
    return { err: ['govern : routeur de consentement invalide ({ownerOf, decide} requis) — jamais un throw différé'] };
  }
  const consent = cg !== undefined && cg !== null && isObj(cg) ? (cg as unknown as ConsentRouter) : null;

  const quotas = new Map<string, { bytesPerSec: number; totalBytes: number; maxConns: number; msgPerSec: number }>();
  const egress = new Map<string, EgressMode>(); //                    key2(appId, domaine)
  const shapes = new Map<string, { ceil: number; burst: number; tokens: number; lastMs: number }>();
  const rates = new Map<string, { win: number; n: number; perSec: number }>();
  // r19 : `lastMs` — l'horloge MAX vue par ce disjoncteur, l'idiome du lisseur transplanté.
  // L'instant d'OUVERTURE était le `nowMs` BRUT, seul instant hôte STOCKÉ sans clamp du
  // module ; ouvert à un instant RECULÉ, il purgeait sa propre coupure (voir plus bas).
  const breakers = new Map<string, { errWindowMs: number; errMax: number; reopenAfterMs: number; win: number; errs: number; openedAtMs: number | null; lastMs: number }>();
  const schedules = new Map<string, GrantSchedule>();
  const meters = new Map<string, { unit: string; costPerUnit: number; cap: number; spent: number }>();
  const pausedApps = new Map<string, number>(); // appId → rang d'armement (r4 : c'était un Set
  //   NON borné et SANS rang — un ResumeApp superviseur levait la pause de l'opérateur, le
  //   reliquat de r3-F2 que mon propre correctif avait laissé ouvert)
  let killAllArmed = false;
  let killExcept: readonly string[] = Object.freeze([]);
  /** QUI a armé le coupe-circuit — un émetteur de rang INFÉRIEUR ne le lève pas (r2-F1). */
  let armedBy: Emitter | null = null;

  const audit: GovernAudit[] = [];
  let seq = 0, overflowed = 0;
  const c = { submitted: 0, applied: 0, refused: 0, forwarded: 0, malformed: 0 };

  /** Clé de couple (app, domaine) — INJECTIVE par PRÉFIXE DE LONGUEUR. `isStr` borne la
   * LONGUEUR, pas l'ALPHABET : un séparateur seul est falsifiable (`key2('a b','c')` et
   * `key2('a','b c')` collisionneraient — une politique d'egress armée pour UNE app
   * s'appliquerait à une AUTRE). Le préfixe ferme la classe quel que soit l'alphabet, sans
   * parier qu'un octet est absent des identifiants (discipline N10-r8). */
  const key2 = (a: string, b: string): string => `${a.length}:${a}|${b}`;

  /** Le journal est borné en COMPTE **et** en TAILLE (r4). Un tag rejeté par le catalogue
   * atteint quand même cette ligne (on journalise les REFUS) : sans troncature, une action
   * malformée à tag de 2 Mo gravait 4 Mo par entrée — « journal borné » ne veut rien dire
   * si une seule ligne n'a pas de plafond. Le tag ET le détail sont donc tronqués ici, au
   * SEUL point d'écriture du journal. */
  const clip = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max)}…`);
  const log = (tsMs: number, emitter: Emitter | 'invalide', tag: string, verdict: 'applied' | 'forward' | 'refused', target: string | null, detail: string | null): void => {
    // r18 : le journal a lui aussi une RÉSERVE que seul le rang RACINE entame. C'est la
    // classe r2-F5 — « un plafond COMMUN rend l'attaquant capable de PRÉ-SATURER puis de
    // refuser le geste RACINE, la réponse même que §8.4 lui réserve » — sur le site frère
    // que le balayage d'alors n'avait pas couvert : `mayWrite` protégeait les 8 tables de
    // politique, `log` gardait un plafond nu. Un superviseur compromis émettait donc
    // AUDIT_CAP actions (ses propres tentatives d'escalade REFUSÉES suffisent, et des
    // SetEgress APPLIQUÉS sur UNE SEULE clé le font sans rien saturer ni rien de suspect),
    // après quoi l'opérateur armait le mode avion, révoquait la capacité du superviseur,
    // fermait, mettait en pause et coupait l'egress — les cinq s'APPLIQUAIENT pour de vrai,
    // et PAS UNE ligne n'atteignait l'auditeur. Le journal est une primitive de SÉCURITÉ
    // (§8.4 « tout est journalisé », doctrine r1-F2 « une décision s'évaporait du journal ») :
    // celui qui subit une escalade doit pouvoir prouver ce qu'il a fait pour y répondre.
    // Drop-NEWEST reste la politique — jeter le plus ancien casserait l'append-only et
    // ferait RÉGRESSER seq (leçon N12-r1) ; c'est la BORNE qui devient rangée, pas l'ordre.
    // Le rang vient d'`emitterRank`, la SSOT d'autorité déjà lue par `mayWrite` — jamais un
    // second test « est-ce la racine ? » qui pourrait diverger d'elle.
    const limite = emitter !== 'invalide' && emitterRank(emitter) > 1 ? AUDIT_CAP + AUDIT_ROOT_RESERVE : AUDIT_CAP;
    if (audit.length >= limite) { overflowed++; return; } // débordement gravé en QUEUE au drain (N12-r1)
    audit.push({ seq: seq++, tsMs, emitter, tag: clip(tag, TAG_LEN), verdict, target, detail: detail === null ? null : clip(detail, DETAIL_LEN) });
  };

  /** r1-F6 : toute table de politique est BORNÉE (A12 « caps partout ») — le modèle de
   * menace du module est un superviseur COMPROMIS, précisément celui qui armerait 200 000
   * domaines. Débordement ⇒ refus TYPÉ, jamais un enfle silencieux.
   * r2-F5 : mais un plafond COMMUN rendait ce même attaquant capable de PRÉ-SATURER la
   * table et de refuser ensuite le geste RACINE — la réponse même que §8.4 réserve à un
   * superviseur compromis (« ocap racine, PRIORITÉ 1 »), et un refus fail-OPEN pour les
   * tables qui autorisent par défaut. Le superviseur est donc plafonné à POLICY_CAP tandis
   * que la racine dispose d'une RÉSERVE au-dessus : bornée pour tous, jamais starvable par
   * le rang inférieur. Ré-armer une clé DÉJÀ présente reste toujours possible (sinon une
   * politique deviendrait irrévocable à saturation — l'inverse de « réversible » §8.4). */
  /** Le RANG qui a armé chaque entrée de politique (r3). Sans lui, la réserve r2-F5
   * garantissait l'ARMEMENT mais pas sa PERSISTANCE : le superviseur ré-armait la clé
   * que l'opérateur venait de poser (`m.has(k)` autorisait l'écrasement sans regarder QUI),
   * et la politique racine était effacée par le rang inférieur — sur `SetQuota` la suite
   * ÉLARGISSAIT même le budget effectif (100 → 1000). Une réserve qui protège l'écriture
   * mais pas l'écrit ne protège de rien contre l'attaquant qu'elle vise. */
  const armedRank = new Map<string, number>();
  const rankKey = (t: string, k: string): string => `${t.length}:${t}|${k}`;

  /** Peut-on ÉCRIRE cette entrée ? (a) la place — plafond A12, avec la RÉSERVE que seule la
   * racine entame ; (b) le RANG — on n'écrase jamais l'armement d'une autorité supérieure
   * (§8.4 : le geste utilisateur est « ocap racine, PRIORITÉ 1 »). */
  const mayWrite = (m: Map<string, unknown>, table: string, k: string, em: Emitter): 'ok' | 'plein' | 'rang' => {
    const rk = rankKey(table, k);
    const pose = armedRank.get(rk);
    if (pose !== undefined && emitterRank(em) < pose) return 'rang';
    if (!m.has(k)) {
      const limite = emitterRank(em) > 1 ? POLICY_CAP + POLICY_ROOT_RESERVE : POLICY_CAP;
      if (m.size >= limite) return 'plein';
    }
    armedRank.set(rk, emitterRank(em));
    return 'ok';
  };
  const refusWrite = (v: 'plein' | 'rang', quoi: string): GovernOutcome => (v === 'plein'
    ? { k: 'refused', reason: `govern : table ${quoi} saturée (${POLICY_CAP}) — refus typé, jamais un enfle` }
    : { k: 'refused', reason: `govern : politique ${quoi} armée par une autorité SUPÉRIEURE — un rang inférieur ne l'écrase pas (§8.4 : le geste racine est priorité 1)` });

  // `em` est ici un émetteur VALIDÉ : roleGuard a déjà refusé tout ce qui sort du set clos.
  const apply = (a: Govern, excluded: readonly string[], nowMs: number, em: Emitter): GovernOutcome => {
    // r1-F7 : le routage de la facette présentation lit la TABLE SSOT, il ne DÉRIVE plus par
    // fall-through — sinon un bras RÉSEAU ajouté au catalogue mais oublié dans `apply`
    // partait silencieusement vers le plan d'affichage au lieu d'être appliqué ici.
    if (PRESENTATION_ARMS.has(a.tag)) return { k: 'forward', plane: 'display', action: a };
    switch (a.tag) {
      case 'ForceClose': return { k: 'applied', effects: [{ k: 'closeConn', connId: a.connId }] };
      case 'RevokeCap':
        // §8.4 : « une révocation RevokeCap … journalise la borne CapRevoked dans le
        // gouverné » — EXACTEMENT comme la borne Pause/Resume. Sans elle, un re-fold du
        // [msg] recréerait la membrane au scope du manifeste NON révoqué et un Cmd
        // post-révocation réussirait : divergence silencieuse, que le plan APP interdit.
        // Le bras `Revoked` de Recv ne suffit pas — il ne passe que si le Sub est encore là.
        return { k: 'applied', effects: [{ k: 'journalBound', appId: a.appId, bound: 'CapRevoked' }, { k: 'revokeCap', appId: a.appId, capRef: a.capRef }] };
      case 'PauseApp': {
        const w = mayWrite(pausedApps, 'pausedApps', a.appId, em);
        if (w !== 'ok') return refusWrite(w, 'de pauses');
        pausedApps.set(a.appId, emitterRank(em));
        // la BORNE journalisée d'abord : le re-pli de l'app gouvernée doit reproduire la coupure
        return { k: 'applied', effects: [{ k: 'journalBound', appId: a.appId, bound: 'Pause' }, { k: 'pauseApp', appId: a.appId }] };
      }
      case 'ResumeApp': {
        const pose = pausedApps.get(a.appId);
        if (pose !== undefined && emitterRank(em) < pose) return refusWrite('rang', 'de pauses');
        pausedApps.delete(a.appId);
        // r5 : effacer AUSSI le rang — `pausedApps` est la seule table qui SUPPRIME, et
        // l'oubli laissait un FANTÔME qui barrait toute pause de rang inférieur après une
        // paire pourtant « réversible » (§8.4), en faisant croître `armedRank` sans borne.
        armedRank.delete(rankKey('pausedApps', a.appId));
        return { k: 'applied', effects: [{ k: 'journalBound', appId: a.appId, bound: 'Resume' }, { k: 'resumeApp', appId: a.appId }] };
      }
      case 'KillSwitch': {
        // r2-F1 : le PÉRIMÈTRE se RESSERRE, il ne se remplace pas. Écrasé, il faisait du
        // verbe le plus restrictif du catalogue l'ÉCHAPPATOIRE de la garde anti-boucle :
        // sur un coupe-circuit RACINE (except=[]), un superviseur compromis émettait son
        // propre KillSwitch et s'en excluait — lui, le LM et le gouverneur d'affichage
        // repassaient « non tués ». §8.4 dit « exclus du périmètre de LEUR PROPRE
        // KillSwitch », pas de celui de l'opérateur : l'intersection le grave.
        // r4 : l'intersection était INCONDITIONNELLE, y compris contre SON PROPRE périmètre —
        // un LM (ou un détenteur de display:govern) enregistré APRÈS le premier armement se
        // retrouvait TUÉ au second, alors que §8.4 l'exclut de son PROPRE KillSwitch. On ne
        // rétrécit donc que contre un rang STRICTEMENT supérieur ; à rang égal on RECALCULE.
        const plusHaut = killAllArmed && armedBy !== null && emitterRank(armedBy) > emitterRank(em);
        killExcept = plusHaut ? Object.freeze(excluded.filter((a) => killExcept.includes(a))) : excluded;
        killAllArmed = true;
        if (armedBy === null || emitterRank(em) > emitterRank(armedBy)) armedBy = em; // la provenance la plus FORTE tient
        return { k: 'applied', effects: [{ k: 'killAll', except: killExcept }] };
      }
      case 'Resume':
        // …et on ne LÈVE pas une autorité supérieure : un superviseur ne peut pas annuler
        // le mode avion de l'opérateur (§8.4 : le geste utilisateur est PRIORITÉ 1).
        if (killAllArmed && armedBy !== null && emitterRank(em) < emitterRank(armedBy)) {
          return { k: 'refused', reason: `govern : coupe-circuit armé par '${armedBy}' — un '${em}' ne le lève pas (§8.4 : le geste racine est priorité 1)` };
        }
        killAllArmed = false; killExcept = Object.freeze([]); armedBy = null;
        return { k: 'applied', effects: [{ k: 'resumeAll' }] };
      case 'SetQuota':
        { const w = mayWrite(quotas, 'quotas', a.appId, em); if (w !== 'ok') return refusWrite(w, "de quotas"); }
        quotas.set(a.appId, { bytesPerSec: a.quota.bytesPerSec, totalBytes: a.quota.totalBytes, maxConns: a.quota.maxConns, msgPerSec: a.quota.msgRate });
        return { k: 'applied', effects: [] };
      case 'SetRateLimit':
        { const w = mayWrite(rates, 'rates', a.domaine, em); if (w !== 'ok') return refusWrite(w, "de throttles"); }
        rates.set(a.domaine, { win: windowOf(nowMs), n: 0, perSec: a.perSec });
        return { k: 'applied', effects: [] };
      case 'SetEgress':
        { const w = mayWrite(egress, 'egress', key2(a.appId, a.domaine), em); if (w !== 'ok') return refusWrite(w, "d'egress"); }
        egress.set(key2(a.appId, a.domaine), a.mode);
        return { k: 'applied', effects: [] };
      case 'SetShape':
        // le seau démarre PLEIN de sa rafale (un lissage ne punit pas la première requête)
        { const w = mayWrite(shapes, 'shapes', key2(a.appId, a.domaine), em); if (w !== 'ok') return refusWrite(w, "de lissage"); }
        shapes.set(key2(a.appId, a.domaine), { ceil: a.shape.ceilBytesPerSec, burst: a.shape.burstBytes, tokens: a.shape.burstBytes, lastMs: nowMs });
        return { k: 'applied', effects: [] };
      case 'SetBreaker':
        { const w = mayWrite(breakers, 'breakers', key2(a.appId, a.domaine), em); if (w !== 'ok') return refusWrite(w, "de disjoncteurs"); }
        breakers.set(key2(a.appId, a.domaine), { errWindowMs: a.breaker.errWindowMs, errMax: a.breaker.errMax, reopenAfterMs: a.breaker.reopenAfterMs, win: Math.floor(nowMs / a.breaker.errWindowMs), errs: 0, openedAtMs: null, lastMs: nowMs });
        return { k: 'applied', effects: [] };
      case 'SetSchedule':
        { const w = mayWrite(schedules, 'schedules', key2(a.appId, a.domaine), em); if (w !== 'ok') return refusWrite(w, "d'horaires"); }
        schedules.set(key2(a.appId, a.domaine), a.schedule);
        return { k: 'applied', effects: [] };
      case 'SetMeter':
        { const w = mayWrite(meters, 'meters', a.domaine, em); if (w !== 'ok') return refusWrite(w, "de compteurs de coût"); }
        meters.set(a.domaine, { unit: a.meter.unit, costPerUnit: a.meter.costPerUnit, cap: a.meter.cap, spent: 0 });
        return { k: 'applied', effects: [] };
      case 'Approve': case 'DenyReq': {
        const allow = a.tag === 'Approve';
        // §8.4 : la décision RÉPOND à la porte de consentement N12 — « toujours dans les
        // bornes du scope scellé, jamais au-delà » (la porte re-vérifie le scope elle-même).
        // r5 : et on AUDITE ce qui a eu lieu — une décision que la porte IGNORE (reqId
        // inconnu ou déjà tranché) n'est pas une application.
        if (consent === null || consent.decide(a.reqId, allow) !== true) return { k: 'refused', reason: `govern : décision sur reqId ${a.reqId} IGNORÉE par la porte (inconnue ou déjà tranchée)` };
        return { k: 'applied', effects: [{ k: 'consentDecided', reqId: a.reqId, allow }] };
      }
      default:
        // Inatteignable tant que PRESENTATION_ARMS et ce switch couvrent le catalogue : un
        // bras RÉSEAU oublié ici échoue CLOS (jamais un forward silencieux hors-plan).
        return { k: 'refused', reason: `govern : bras '${(a as { tag: string }).tag}' non appliqué — SSOT désynchronisée (fail-closed)` };
    }
  };

  return {
    ok: {
      submit(emitter: unknown, action: unknown, nowMs: unknown): GovernOutcome {
        c.submitted++;
        const ts = isFin(nowMs) ? (nowMs as number) : 0; // un now malformé n'empêche JAMAIS
        //                                                 l'audit (primitive de sécurité, N12-r2)
        const v = validateGovern(action);
        if ('err' in v) {
          c.malformed++; c.refused++;
          log(ts, EMITTERS.has(emitter as string) ? (emitter as Emitter) : 'invalide', typeof (action as { tag?: unknown })?.tag === 'string' ? String((action as { tag: string }).tag) : '?', 'refused', null, v.err[0]);
          return { k: 'refused', reason: v.err[0] };
        }
        const a = v.ok;
        if (!isFin(nowMs)) {
          c.refused++;
          log(ts, EMITTERS.has(emitter as string) ? (emitter as Emitter) : 'invalide', a.tag, 'refused', null, 'nowMs non fini (fail-closed)');
          return { k: 'refused', reason: 'govern : nowMs fini requis (fail-closed)' };
        }
        const em = EMITTERS.has(emitter as string) ? (emitter as Emitter) : 'invalide';
        // r2-F4 : le journal est TOTAL. Les DEUX collaborateurs injectés (registre, porte de
        // consentement) sont appelés ici — un throw de l'un d'eux faisait s'évaporer la
        // décision (ni appliquée, ni refusée, ni AUDITÉE) alors que §8.4 en fait une loi
        // SANS exception. Le module modélisait déjà tout RETOUR hors-contrat ; le throw
        // était le dernier comportement non modélisé, et le seul qui casse le journal.
        let out: GovernOutcome;
        let tname: string | null = null;
        try {
          const tgt = targetOf(a, reg, consent); //  UNE seule résolution (r6)
          const g = roleGuardOn(emitter, a, reg, consent, tgt);
          tname = tgt.kind === 'app' ? tgt.appId : null;
          if (g.k === 'refuse') {
            c.refused++;
            log(ts, em, a.tag, 'refused', tname, g.reason);
            return { k: 'refused', reason: g.reason };
          }
          const excluded = g.k === 'allowExcept' ? g.excluded : Object.freeze([]);
          out = apply(a, excluded, nowMs as number, em as Emitter);
          // r5 : SEUL KillSwitch porte un périmètre. r8 : et c'est le périmètre APPLIQUÉ —
          // `out.effects` — qu'on grave, jamais celui DEMANDÉ : sur le chemin d'INTERSECTION
          // (superviseur ré-armant par-dessus un coupe-circuit racine) le périmètre retenu
          // est vide, et journaliser la demande faisait lire à un auditeur que le LM, le
          // superviseur et le gouverneur d'affichage avaient survécu au mode avion — alors
          // que `killed()` dit le contraire. C'est la classe r2-F2 (« le verdict journalisé
          // est CELUI QUI A EU LIEU ») sur le chemin même que la règle anti-boucle existe
          // pour attraper.
          if (out.k === 'applied' && a.tag === 'KillSwitch') {
            const applique = out.effects[0]?.k === 'killAll' ? out.effects[0].except : excluded;
            c.applied++;
            log(ts, em, a.tag, 'applied', tname, applique.length > 0 ? `${describe(a)} ; périmètre exclu : ${applique.join(',')}` : `${describe(a)} ; périmètre exclu : AUCUN`);
            return out;
          }
        } catch {
          c.refused++;
          log(ts, em, a.tag, 'refused', tname, 'collaborateur injecté défaillant (throw) — décision NON appliquée, journalisée');
          return { k: 'refused', reason: 'govern : collaborateur injecté défaillant — action non appliquée (fail-closed)' };
        }
        // r2-F2 : le verdict journalisé est CELUI QUI A EU LIEU. Le refus que `apply` peut
        // rendre (saturation de table, SSOT désynchronisée — tous deux nés en r1) était
        // gravé « applied » : exactement le mode d'échec de r1-F3 (« audité applied, effet
        // nul ») ré-introduit un étage plus haut, dans le registre censé faire foi.
        // r3 : l'objet et les VOLUMES sont gravés sur CE chemin aussi — §8.4 exige « plafonné
        // QUOI, quels VOLUMES », et il définit lui-même SetSceneBudget/SetTickQuota comme
        // « = SetQuota sur les budgets de scène / sur la cadence OnTick » ; un `detail`
        // constant rendait un plafond de scène à 1 indistinguable d'un plafond à 9e15.
        if (out.k === 'forward') { c.forwarded++; log(ts, em, a.tag, 'forward', tname, `${describe(a)} ; facette présentation (display §6.4)`); }
        else if (out.k === 'refused') { c.refused++; log(ts, em, a.tag, 'refused', tname, out.reason); }
        else {
          c.applied++;
          // r2-F6 : §8.4 exige « QUI a fermé/révoqué/plafonné QUOI, QUAND, QUELS VOLUMES ».
          // Sans l'objet ni les valeurs, deux ForceClose de connexions différentes étaient
          // des entrées BYTE-IDENTIQUES : un auditeur ne pouvait reconstituer ni ce qui
          // avait été fermé, ni à quel plafond une app avait été soumise.
          log(ts, em, a.tag, 'applied', tname, describe(a));
        }
        return out;
      },

      egressMode(appId: string, domaine: string): EgressMode {
        if (!isStr(appId, APP_ID_LEN) || !isStr(domaine, DOMAIN_LEN)) return 'Deny'; // fail-closed
        const m = egress.get(key2(appId, domaine));
        return m === undefined ? 'Deny' : m; //  DEFAULT-DENY par-app par-domaine (§8.4)
      },

      effectiveBudget(appId: string, sealed: GrantBudget): GrantBudget {
        const q = isStr(appId, APP_ID_LEN) ? quotas.get(appId) : undefined;
        // tightenBudget (N12) est MIN-SEULEMENT : un SetQuota « généreux » ne peut pas
        // élargir le manifeste scellé (§7.1 — la gouvernance ne fait que RESSERRER).
        return tightenBudget(sealed, q === undefined ? null : q);
      },

      shapeAllows(appId: string, domaine: string, n: number, nowMs: number): boolean {
        if (!isStr(appId, APP_ID_LEN) || !isStr(domaine, DOMAIN_LEN) || !isNum0(n, BYTES_CAP) || !isFin(nowMs)) return false;
        const s = shapes.get(key2(appId, domaine));
        if (s === undefined) return true; //   aucun lissage armé ⇒ pas de shaper (≠ egress)
        // Le temps ne coule JAMAIS en notre faveur : une horloge qui RECULE ne recharge rien
        // (sinon un now rembobiné minterait des jetons à volonté).
        const dt = nowMs > s.lastMs ? nowMs - s.lastMs : 0;
        s.tokens = Math.min(s.burst, s.tokens + (dt * s.ceil) / 1000);
        s.lastMs = nowMs > s.lastMs ? nowMs : s.lastMs;
        if (n > s.tokens) return false;
        s.tokens -= n;
        return true;
      },

      wouldShape(appId: string, domaine: string, n: number, nowMs: number): boolean {
        if (!isStr(appId, APP_ID_LEN) || !isStr(domaine, DOMAIN_LEN) || !isNum0(n, BYTES_CAP) || !isFin(nowMs)) return false;
        const s = shapes.get(key2(appId, domaine));
        if (s === undefined) return true;
        const dt = nowMs > s.lastMs ? nowMs - s.lastMs : 0; //  même loi de recul que le commit
        return n <= Math.min(s.burst, s.tokens + (dt * s.ceil) / 1000);
      },

      wouldRate(domaine: string, nowMs: number): boolean {
        if (!isStr(domaine, DOMAIN_LEN) || !isFin(nowMs)) return false;
        const r = rates.get(domaine);
        if (r === undefined) return true;
        const w = windowOf(nowMs);
        return w > r.win ? r.perSec > 0 : r.n < r.perSec; //  fenêtre tournée ⇒ compteur remis
      },

      wouldMeter(domaine: string, units: number): boolean {
        if (!isStr(domaine, DOMAIN_LEN) || !isNum0(units, BYTES_CAP)) return false;
        const m = meters.get(domaine);
        if (m === undefined) return true;
        const next = m.spent + units * m.costPerUnit;
        return Number.isFinite(next) && next <= m.cap;
      },

      rateAllows(domaine: string, nowMs: number): boolean {
        if (!isStr(domaine, DOMAIN_LEN) || !isFin(nowMs)) return false;
        const r = rates.get(domaine);
        if (r === undefined) return true; //   aucun throttle armé
        const w = windowOf(nowMs);
        // r4 : `!==` remettait à zéro sur un recul d'horloge — 100 appels alternant entre
        // deux instants passaient TOUS sous un perSec de 1. Le temps ne coule jamais en
        // notre faveur : seule une fenêtre qui AVANCE remet le compteur.
        if (w > r.win) { r.win = w; r.n = 0; }
        if (r.n >= r.perSec) return false;
        r.n++;
        return true;
      },

      breakerAllows(appId: string, domaine: string, nowMs: number): boolean {
        if (!isStr(appId, APP_ID_LEN) || !isStr(domaine, DOMAIN_LEN) || !isFin(nowMs)) return false;
        const b = breakers.get(key2(appId, domaine));
        if (b === undefined) return true;
        b.lastMs = nowMs > b.lastMs ? nowMs : b.lastMs; //  l'horloge MAX vue (r19)
        if (b.openedAtMs === null) return true;
        // réouverture : seul un temps qui AVANCE referme le disjoncteur — et le test porte
        // sur le `nowMs` BRUT, pas sur `lastMs` : sous un recul, comparer au MAX ré-ouvrirait
        // PLUS TÔT, exactement le sens que la loi « le temps ne coule jamais en notre
        // faveur » interdit. Le clamp sert là où il RALLONGE (l'ouverture), pas ici.
        if (nowMs >= b.openedAtMs + b.reopenAfterMs) { b.openedAtMs = null; b.errs = 0; b.win = Math.floor(nowMs / b.errWindowMs); return true; }
        return false;
      },

      breakerRecordError(appId: string, domaine: string, nowMs: number): void {
        if (!isStr(appId, APP_ID_LEN) || !isStr(domaine, DOMAIN_LEN) || !isFin(nowMs)) return;
        const b = breakers.get(key2(appId, domaine));
        if (b === undefined || b.openedAtMs !== null) return; // déjà ouvert : rien à compter
        b.lastMs = nowMs > b.lastMs ? nowMs : b.lastMs; //  l'horloge MAX vue (r19)
        const w = Math.floor(nowMs / b.errWindowMs);
        if (w > b.win) { b.win = w; b.errs = 0; } //  fenêtre FIXE d'erreurs — AVANCE seulement (r4 : sous recul, le disjoncteur ne s'ouvrait JAMAIS)
        b.errs++;
        // r19 : on ouvre à l'instant MAX VU PAR CE DISJONCTEUR, jamais au `nowMs` brut.
        // §8.4 : « l'hôte ouvre automatiquement sur tempête de reco, REFUSE, puis ré-ouvre
        // APRÈS `reopenAfter` ». Le défaut est ÉTROIT et il faut le nommer exactement : une
        // erreur légitimement ANCIENNE (survenue il y a plus de `reopenAfter`) DOIT laisser
        // le disjoncteur refermé — ce n'est pas le cas visé. Le cas visé est la NON-MONOTONIE
        // relative à ce que ce disjoncteur a DÉJÀ OBSERVÉ : un transit passe à T, puis
        // l'horloge recule et la tempête est estampillée T − Δ. `openedAtMs = T − Δ` rendait
        // alors la coupure effective `reopenAfter − Δ`, plancher ZÉRO — mesuré : le
        // disjoncteur s'ouvrait, s'auditait armé, et n'a refusé PAS UN transit, même à T+1,
        // juste après la tempête. Fail-OUVERT. Le clamp fait courir la coupure depuis T.
        // C'est le site FRÈRE de r4, qui avait payé les INDICES DE FENÊTRE (`r.win`, `b.win`)
        // — mode d'échec inverse, « le disjoncteur ne s'ouvre JAMAIS ». Des cinq instants hôte
        // que ce module STOCKE, `openedAtMs` était le seul dont la RÉGRESSION relâchait une
        // garde : `shapes.lastMs` et `breakers.lastMs` sont clampés, `rates.win` et
        // `breakers.win` n'avancent que, et `audit[].tsMs` ne pilote AUCUNE décision (le
        // journal s'ordonne par `seq`). Formulation resserrée en r24 : deux relecteurs
        // indépendants ont dû raisonner autour du « le SEUL » d'origine — c'est le coût des
        // superlatifs que r22 a documenté.
        // NB : une horloge qui recule VRAIMENT (tempête en haut, transit en bas) RALLONGE la
        // coupure — le temps ne coule jamais en notre faveur, dans les deux sens.
        if (b.errs > b.errMax) b.openedAtMs = b.lastMs; //  AUTO-OPEN sur tempête (§8.4)
      },

      scheduleAllowsAt(appId: string, domaine: string, nowMs: number): boolean {
        if (!isStr(appId, APP_ID_LEN) || !isStr(domaine, DOMAIN_LEN) || !isFin(nowMs)) return false;
        const s = schedules.get(key2(appId, domaine));
        if (s === undefined) return true; //   aucune politique horaire armée
        return scheduleAllows(s, nowMs); //     la MÊME routine que N12 (jamais un jumeau)
      },

      meterCharge(domaine: string, units: number): boolean {
        if (!isStr(domaine, DOMAIN_LEN) || !isNum0(units, BYTES_CAP)) return false;
        const m = meters.get(domaine);
        if (m === undefined) return true; //   aucun compteur armé
        const cost = units * m.costPerUnit;
        if (!Number.isFinite(cost)) return false; //  A12 : un débordement REFUSE, jamais un silence
        const next = m.spent + cost;
        if (!Number.isFinite(next) || next > m.cap) return false; //  cap atteint ⇒ disjoncteur de COÛT
        m.spent = next;
        return true;
      },

      meterState(domaine: string) {
        const m = isStr(domaine, DOMAIN_LEN) ? meters.get(domaine) : undefined;
        return m === undefined ? null : { unit: m.unit, spent: m.spent, cap: m.cap };
      },

      killed(appId: string): boolean {
        if (!killAllArmed) return false;
        if (!isStr(appId, APP_ID_LEN)) return true; //  fail-closed sous coupe-circuit
        // r5 : le périmètre d'un coupe-circuit SUPERVISEUR-émis est réévalué À LA QUESTION.
        // Figé à l'armement, il déclarait « tué » un LM (ou un détenteur de display:govern)
        // enregistré APRÈS — r4 n'avait corrigé que le cas du SECOND armement, alors que
        // §8.4 exclut ces rôles sans condition d'ordre d'enregistrement. Un coupe-circuit
        // RACINE, lui, garde son périmètre littéral : la racine gouverne tout le monde.
        // r6 : l'exemption exige une preuve POSITIVE de privilège. `isPrivileged` biaise
        // hors-contrat vers TRUE — fail-CLOSED pour la garde (refuser), mais fail-OPEN ici
        // (exempter) : un appId que le registre ne sait pas classer était rendu « non tué »
        // sous un coupe-circuit GLOBAL, en contradiction avec l'effet killAll{except} que
        // l'hôte avait déjà exécuté. Le même prédicat ne peut pas servir les deux polarités.
        // Et l'exemption est purement LIVE : l'union avec la liste d'armement la rendait
        // ADD-ONLY, si bien qu'une app AYANT PERDU son privilège la gardait pour toujours.
        if (armedBy === 'supervisor') { try { return !provablyPrivileged(appId, reg); } catch { return true; } } // TUÉ sauf privilège PROUVÉ
        return !killExcept.includes(appId);
      },

      paused: (appId: string): boolean => isStr(appId, APP_ID_LEN) && pausedApps.has(appId),

      triggerFieldOk(path: unknown): path is CountedPath {
        return familyOf(path) === 'counted'; //  la porte de telemetry.ts, pas une 2e table
      },

      triggerFieldRecord: (path: unknown) => recordOf(path),

      drainAudit(): readonly GovernAudit[] {
        const out = audit.splice(0, audit.length);
        if (overflowed > 0) {
          // marqueur en QUEUE — là où la perte a chronologiquement eu lieu (N12-r1 : prépendu,
          // il faisait RÉGRESSER seq et déclenchait la fausse alarme anti-falsification)
          out.push({ seq: seq++, tsMs: out.length > 0 ? out[out.length - 1].tsMs : 0, emitter: 'invalide', tag: 'auditOverflow', verdict: 'refused', target: null, detail: `${overflowed} entrée(s) perdue(s) — journal saturé` });
          overflowed = 0;
        }
        return Object.freeze(out);
      },

      counters: () => ({ ...c }),
    },
  };
}

