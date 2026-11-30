// src/flux/net/auth.ts — N13 flux-net : l'auth deux-tiers (§7.2) — résolution de
// désignation SOUS le plafond trust, PLAN d'injection (requête/handshake SEULS), strip de
// redirection cross-origin, credentials-omit, résolution de clé d'url allowlistée +
// expansion RFC 6570 NIVEAU 1 des `params` (types épinglés, encodeur pour-cent propre).
//
// ── Ce que ce module EST (et n'est pas) ────────────────────────────────────────────────
// Les DÉCISIONS pures de l'auth réseau : QUOI injecter, OÙ, et ce qu'une redirection
// emporte. Le SECRET, lui, n'existe nulle part ici — STRUCTURELLEMENT : (a) le coffre
// injecté est une interface de PRÉSENCE seule ({hasKey, hasOauth} → booléens — jamais des
// octets de clé, jamais un jeton) ; (b) le plan d'injection rendu ne porte que des RÉFS
// (keyRef/oauthScope) que le DRIVER (N15) matérialise au franchissement du fd qu'il tient
// seul (signe/attache l'en-tête — le WASM ne voit ni la clé ni l'en-tête forgé, §7.2) ;
// (c) l'auth n'apparaît donc dans aucun Cmd, aucun msg, aucun journal (replay exact,
// exfiltration impossible). Les cérémonies passkey/session BYO sont host-services §5
// (hors N13) ; les APPLIERS Govern sont N14.
//
// ── Les six livrables ──────────────────────────────────────────────────────────────────
// 1. `resolveAuth(trust, designation, vault)` — la résolution deux-tiers : la désignation
//    du NetSpec ne fait que DÉSIGNER dans le plafond trust scellé (même MODE, même RÉF —
//    la loi de couverture N12 re-appliquée à NOTRE bord) ; le coffre atteste la PRÉSENCE
//    de la réf (une réf hors-allowlist échoue à la résolution, parallèle emit-Cap) ;
//    rend un PLAN : {mode:'none'} | {mode:'header', tier:'A'|'B', ref} | {err}.
//    Public ⇒ AUCUNE clé (l'app annonce « aucune autorité de clé ») ; désignation null ⇒
//    none sous tout plafond.
// 2. `injectionPoint(transportTag)` — OÙ le plan s'attache : Http et Poll ⇒ chaque REQUÊTE
//    (Poll ré-émet un GET conditionnel par tick — rien à handshaker, r7) ; Ws/Wt/Sse ⇒ le
//    HANDSHAKE seul — JAMAIS une frame applicative (§2.3 : les frames partent verbatim ;
//    l'auth in-frame passe par un jeton renvoyé-en-réponse via update/sink.send, hors de
//    ce module).
// 3. `redirectDecision(policy, fromOrigin, toOrigin, hops, injectionLive)` — §7.2(a) :
//    l'injection est SCOPÉE à l'ORIGINE résolue (schéma+hôte+port, RFC 6454 — PAS le seul
//    domaine : un downgrade https→http ou un saut de PORT sur le même hôte est CROSS) —
//    une redirection cross-origine repart SANS les en-têtes injectés (patron fetch :
//    Authorization strippé au changement d'ORIGINE), MÊME vers un autre domaine allowlisté
//    (re-porter une autorité = couverture + résolution PROPRES de la cible) ; politiques
//    N7 : FollowSameOrigin (cross ⇒ ne suit PAS), FollowAll(max) (suit jusqu'à max,
//    STRIPPÉ en cross), Manual (ne suit jamais — le 3xx surface). keepInjection ⇔
//    injectionLive ∧ follow ∧ même-origine — le strip est MONOTONE sur la chaîne (r6 :
//    l'autorité retirée n'est JAMAIS ré-attachée, ni au hop suivant chez l'intrus ni au
//    retour ; le driver REPLIE le keepInjection précédent dans `injectionLive`).
//    CONTRAT : N15 passe des origines CANONIQUES sérialisées — ce module compare
//    byte-égal et ne parse JAMAIS une url (A12).
// 4. `CREDENTIALS_MODE = 'omit'` — §7.2(b) : AUCUN credential ambiant (ni cookie ni auth
//    navigateur — l'autorité d'une connexion est UNIQUEMENT celle que l'hôte injecte
//    depuis le trust scellé, sinon confused-deputy/CSRF). Caveat plateforme documenté :
//    le handshake WebSocket navigateur porte les cookies de l'origine cible (l'API
//    standard ne les omet pas) — mitigé par l'allowlist (endpoints d'API sans cookie).
// 5. `resolveUrlKey(key, allowlist)` — `url` est une CLÉ allowlistée que l'hôte résout
//    (jamais une URL forgée) : clé inconnue ⇒ err fail-closed. Le domaine de la clé est
//    CELUI du champ `url` scellé N7 (1..URL_LEN — N7 exige le template ABSOLU, jamais un
//    symbole) : tout ce que N7 scelle est résolvable ici (cohérence inter-modules, r5).
// 6. `resolveParams(template, decl, values)` — l'expansion RFC 6570 NIVEAU 1 : chaque
//    `{var}` remplacé par sa valeur TYPÉE (string cap A12 ; num fini canonique ; decimal
//    via toStringDec ÉPINGLÉ A11 sous DOUBLE gate scale 0..38 + |unscaled| ≤ i128 — jamais
//    un collapse f64, jamais un bigint forgé stringifié ; time = entier ms époque ≥ 0),
//    POUR-CENT-ENCODÉE par NOTRE encodeur épinglé (RFC 3986 : unreserved [A-Za-z0-9._~-]
//    passent, TOUT le reste %XX MAJUSCULE octet-par-octet UTF-8 — encodeURIComponent
//    laisserait passer ! ' ( ) * , des sub-delims que le NIVEAU 1 encode) ; bijection
//    VALEURS⟺déclaration re-vérifiée ([ErrArg] les deux sens RÉELLEMENT : valeur sans site
//    ET champ déclaré sans site — r9 ; N7 a vérifié template⟺déclaration au hash contre
//    l'url de la SPEC, nous re-gardons ce bord parce que le template vient de l'allowlist) ;
//    défense-en-profondeur : un `{var}` HORS position query/VALEUR (hôte/chemin/CLÉ de
//    query/FRAGMENT — template FORGÉ hors-buildNetSpec) ⇒ err, et le NOM doit être
//    Niveau-1 strict (mirror FIN du confinement N7, machine d'états au fil du walk) ;
//    l'url RÉSOLUE est cappée URL_LEN INCRÉMENTALEMENT (le cap coupe PENDANT l'expansion —
//    jamais un transitoire non borné, A12).
//
// ── Invariants ─────────────────────────────────────────────────────────────────────────
// Totalité : 0 throw (chaque entrée gardée, chaque discriminant clos confronté à son set
// ENTIER, fail-closed) ; A12 : caps partout (clés/refs/valeurs/url résolue), ZÉRO regex,
// encodage octet-par-octet borné ; I7 : déterminisme byte-exact (TextEncoder UTF-8 épinglé,
// aucune horloge/entropie) ; AUCUN octet de secret ne transite (interfaces de présence).
// Threat model : objet PLAT (getter/Proxy hors-modèle, N7) ; le coffre est du code PROPRE
// de l'engine (retours assainis — un booléen non-booléen vaut false, fail-closed).
//
// Réfs : DESIGN-flux-net.md §7.2 (deux-tiers/injection/redirections/credentials), §2.3
// (params RFC 6570 L1, url clé allowlistée, frames verbatim), §7.1 (trust plafond) ;
// N7 spec.ts (scanner de template — confinement query/valeur au BUILD) ; N12 grant.ts
// (couverture — la même loi même-mode-même-réf).

import { CAPS, type Auth, type Redirect, type ParamType } from './spec.ts';
import { type Dec, toStringDec } from '../lang/decimal.ts';
import { isDec, type WireValue } from './schema.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 0. Bornes locales (A12) + gardes.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Domaine d'une CLÉ d'url allowlistée = le domaine du champ `url` SCELLÉ par N7 (r5) :
 * N7 exige que ce champ soit le TEMPLATE ABSOLU lui-même (scanUrlTemplate refuse toute clé
 * symbolique — « url non absolue »), et le scelle en 1..CAPS.URL_LEN ; la clé résolue ICI
 * est donc ce même champ. Un cap PLUS PETIT rendait irrésolvable une spec sceau-légale
 * (280 chars : scellée par N7, refusée ici) — incohérence inter-modules qui forçait N15 à
 * inventer une politique. Une clé symbolique courte reste légale (sous-ensemble). */
export const URL_KEY_LEN = CAPS.URL_LEN;
export const PARAM_VALUE_LEN = 2048; // longueur d'une valeur string de {var}
export const CREDENTIALS_MODE = 'omit' as const; // §7.2(b) — jamais un credential ambiant

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const AUTH_TAGS = new Set(['Public', 'TierA', 'TierB']);

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. Résolution deux-tiers.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Le coffre INJECTÉ (code propre de l'engine N15) — PRÉSENCE seule, jamais des octets :
 * le module ne peut structurellement pas voir un secret. */
export interface Vault {
  hasKey(keyRef: string): boolean; //     Tier A — clé non-custodiale côté appareil
  hasOauth(oauthScope: string): boolean; // Tier B — handle OAuth médié host-détenu
}

/** Le PLAN d'injection — des RÉFS seules ; le driver matérialise au fd (§7.2). */
export type InjectionPlan =
  | { readonly mode: 'none' } //                                            Tier 0 / pas de désignation
  | { readonly mode: 'header'; readonly tier: 'A'; readonly keyRef: string }
  | { readonly mode: 'header'; readonly tier: 'B'; readonly oauthScope: string };

/** Résout une désignation SOUS le plafond trust : même MODE, même RÉF (la loi N12), et le
 * coffre doit ATTESTER la réf (résolution allowlist — une réf inconnue échoue, parallèle
 * emit-Cap §7.2). TOTAL fail-closed : trust/désignation malformés ⇒ err, jamais un plan
 * au-dessus du plafond. */
export function resolveAuth(trust: unknown, designation: unknown, vault: Vault): { ok: InjectionPlan } | { err: readonly string[] } {
  if (!isObj(vault) || typeof vault.hasKey !== 'function' || typeof vault.hasOauth !== 'function') return { err: ['auth : coffre injecté {hasKey, hasOauth} requis'] };
  if (!isObj(trust) || typeof trust.tag !== 'string' || !AUTH_TAGS.has(trust.tag)) return { err: ['auth : trust — plafond malformé (Public|TierA|TierB attendu, fail-closed)'] };
  const d = designation ?? null;
  if (d === null) return { ok: { mode: 'none' } }; //  aucune désignation : légal sous tout plafond
  if (!isObj(d) || typeof d.tag !== 'string' || !AUTH_TAGS.has(d.tag)) return { err: ['auth : désignation malformée (fail-closed)'] };
  if (d.tag !== trust.tag) return { err: [`auth : désignation ${d.tag} hors du plafond trust ${trust.tag}`] };
  if (d.tag === 'Public') return { ok: { mode: 'none' } }; // Public = « aucune autorité de clé » — rien à injecter
  if (d.tag === 'TierA') {
    const ref = (d as { keyRef?: unknown }).keyRef;
    const ceil = (trust as { keyRef?: unknown }).keyRef;
    if (!isStr(ref, CAPS.AUTH_REF_LEN)) return { err: ['auth : TierA — keyRef string 1..256 attendue'] };
    if (ref !== ceil) return { err: ['auth : TierA — keyRef ≠ celle du trust scellé (jamais une autre clé)'] };
    if (vault.hasKey(ref) !== true) return { err: [`auth : keyRef '${ref}' non résolue par le coffre (allowlist)`] }; // !== true : retour non-booléen = false (fail-closed)
    return { ok: { mode: 'header', tier: 'A', keyRef: ref } };
  }
  const scope = (d as { oauthScope?: unknown }).oauthScope;
  const ceil = (trust as { oauthScope?: unknown }).oauthScope;
  if (!isStr(scope, CAPS.AUTH_REF_LEN)) return { err: ['auth : TierB — oauthScope string 1..256 attendue'] };
  if (scope !== ceil) return { err: ['auth : TierB — oauthScope ≠ celui du trust scellé (le scope est figé au manifeste)'] };
  if (vault.hasOauth(scope) !== true) return { err: [`auth : handle OAuth '${scope}' non résolu par le coffre`] };
  return { ok: { mode: 'header', tier: 'B', oauthScope: scope } };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. Point d'injection (jamais in-frame).
// ════════════════════════════════════════════════════════════════════════════════════════

/** OÙ le plan s'attache (§7.2 : « à chaque REQUÊTE (HTTP) ou au HANDSHAKE de connexion
 * (WS/stream) ») : Http et **Poll** = chaque requête ; Ws/Wt/Sse = le HANDSHAKE seul (les
 * frames partent VERBATIM §2.3 — l'auth in-frame n'existe pas ici). Tag hors set ⇒ null
 * (fail-closed, jamais un point deviné).
 *
 * Poll est le SEUL transport où « par-connexion » ≠ « par-requête » (r7) : ce n'est pas
 * une connexion tenue mais un GET CONDITIONNEL RÉ-ÉMIS à chaque tick d'horloge (§2.3 —
 * ETag/If-None-Match ; schémas http|https). Le classer 'handshake' n'injectait qu'au
 * PREMIER GET et laissait les cycles 2..N nus (401 au tick suivant sur un feed privé).
 * 'request' est correct dans les DEUX lectures : un long-poll tenu reçoit lui aussi son
 * porteur au moment de la requête. Le profil de BUDGET reste Stream (grant.ts) — c'est un
 * autre axe : la forme de LIVRAISON, pas la durée de vie sur le fil. */
export function injectionPoint(transportTag: unknown): 'request' | 'handshake' | null {
  if (transportTag === 'Http' || transportTag === 'Poll') return 'request';
  if (transportTag === 'Ws' || transportTag === 'Wt' || transportTag === 'Sse') return 'handshake';
  return null;
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. Redirections — le confinement de l'injection.
// ════════════════════════════════════════════════════════════════════════════════════════

export const ORIGIN_LEN = 512; // origine sérialisée « schéma://hôte[:port] » — schéma ≤ 64 + hôte ≤ 253 + port ≤ 5, marge A12

/** Plafond DUR de redirections, TOUTES politiques confondues (r7) — mirror du domaine que
 * N7 scelle pour la politique la plus permissive (`FollowAll.max` ∈ 0..32, spec.ts). Il
 * existe parce que `FollowSameOrigin` — le DÉFAUT §6.2 — ne porte AUCUN max : un serveur
 * allowlisté répondant « 302 → lui-même » faisait tourner le driver indéfiniment, en
 * ré-attachant le porteur à chaque hop. « Aucun défaut n'est non borné » (§6.2) : la
 * terminaison ne dépend plus de la politique, exactement comme MAX_PAGES_CAP borne le
 * dépliage N9 même sous un curseur infini. */
export const REDIRECT_HOPS_MAX = 32;

/** Garde de FORME d'une origine sérialisée : « schéma://hôte[:port] », non vide des DEUX
 * côtés du « :// ». PAS un parseur (A12 — ce module ne décompose jamais une url) : la garde
 * existe pour qu'un appelant qui passerait encore des DOMAINES nus (l'ancienne convention
 * r1) échoue BRUYAMMENT au lieu de réintroduire silencieusement la fuite même-hôte-schéma≠
 * (deux domaines nus égaux masqueraient un downgrade). */
const isOrigin = (v: unknown): v is string => {
  if (typeof v !== 'string' || v.length === 0 || v.length > ORIGIN_LEN) return false;
  const sep = v.indexOf('://');
  return sep >= 1 && sep + 3 < v.length;
};

export interface RedirectVerdict {
  readonly follow: boolean;
  /** vrai SSI l'injection est ENCORE VIVE ∧ follow ∧ même-ORIGINE (schéma+hôte+port
   * byte-égaux) — une redirection cross-origine repart TOUJOURS sans les en-têtes injectés
   * (§7.2(a), patron fetch), même vers un domaine allowlisté, même en downgrade https→http
   * sur le MÊME hôte ; et le strip est MONOTONE sur la chaîne (r6) : une fois retirée,
   * l'autorité n'est JAMAIS ré-attachée — ni au hop suivant sur l'origine intruse, ni au
   * retour sur l'origine d'départ (fetch MUTE la requête : l'en-tête est supprimé, pas
   * suspendu). Ré-porter une autorité exige une couverture + une résolution PROPRES. */
  readonly keepInjection: boolean;
  readonly reason: string | null;
}

/** Décide suivre/strip pour UNE redirection de la CHAÎNE. L'état de chaîne est passé
 * EXPLICITEMENT (le module reste pur/sans mémoire, I7) : `hops` = redirections déjà
 * suivies, `injectionLive` = l'autorité est-elle ENCORE attachée (vrai au premier hop ;
 * ensuite le `keepInjection` du hop précédent — le driver le REPLIE, il ne le recalcule
 * pas). CONTRAT (N15, r1-F1) : fromOrigin/toOrigin sont des ORIGINES CANONIQUES
 * sérialisées (RFC 6454 : schéma minuscule + hôte minuscule + « : » port si non-défaut)
 * que le DRIVER calcule au bord — ce module les compare BYTE-ÉGALES et ne parse JAMAIS
 * une url (A12 : zéro regex, zéro décomposition) ; schéma OU port ≠ ⇒ cross ⇒ strip (le
 * porteur ne part jamais en clair). MONOTONIE (r6) : keepInjection ⇒ injectionLive — un
 * strip est DÉFINITIF sur la chaîne (fetch supprime l'en-tête de la requête ; il n'est
 * ré-ajouté ni au hop suivant chez l'intrus, ni au retour sur l'origine d'origine).
 * Politique N7 (§2.3 Redirect) : FollowSameOrigin (cross ⇒ ne suit pas — surface au
 * demandeur), FollowAll(max) (suit ≤ max, strippé en cross), Manual (ne suit jamais).
 * TOTAL : politique/origines/état malformés ⇒ ne-suit-pas (fail-closed). */
export function redirectDecision(policy: unknown, fromOrigin: unknown, toOrigin: unknown, hops: unknown, injectionLive: unknown): RedirectVerdict {
  const no = (reason: string): RedirectVerdict => ({ follow: false, keepInjection: false, reason });
  if (!isOrigin(fromOrigin) || !isOrigin(toOrigin)) return no('origine malformée (« schéma://hôte[:port] » attendu — jamais un domaine nu, fail-closed)');
  if (typeof hops !== 'number' || !Number.isInteger(hops) || hops < 0) return no('hops malformé (fail-closed)');
  if (typeof injectionLive !== 'boolean') return no('injectionLive booléen requis (état de chaîne : le keepInjection du hop précédent — fail-closed)');
  if (hops >= REDIRECT_HOPS_MAX) return no(`plafond DUR de redirections atteint (${REDIRECT_HOPS_MAX}) — AUCUNE politique n'est non bornée (§6.2, r7)`); // avant le branchement : vaut aussi pour FollowSameOrigin, qui ne porte pas de max
  if (!isObj(policy) || typeof policy.tag !== 'string') return no('politique malformée (fail-closed)');
  const same = fromOrigin === toOrigin; // byte-égalité d'origines CANONIQUES — schéma OU port ≠ ⇒ cross
  const keep = injectionLive && same; //  MONOTONE : jamais une ré-attache (r6)
  const why = keep ? null
    : !injectionLive ? 'injection DÉJÀ strippée en amont — le strip est monotone sur la chaîne (jamais ré-attachée §7.2)'
    : 'cross-origine : en-têtes injectés STRIPPÉS (§7.2)';
  if (policy.tag === 'Manual') return no('Manual : le 3xx surface au demandeur (jamais suivi)');
  if (policy.tag === 'FollowSameOrigin') {
    if (!same) return no('FollowSameOrigin : redirection cross-origine non suivie');
    return { follow: true, keepInjection: keep, reason: why };
  }
  if (policy.tag === 'FollowAll') {
    const max = (policy as { max?: unknown }).max;
    if (typeof max !== 'number' || !Number.isInteger(max) || max < 0 || max > REDIRECT_HOPS_MAX) return no(`FollowAll.max hors du domaine scellé N7 (0..${REDIRECT_HOPS_MAX}) — fail-closed`); // r7 : le mirror reprend les DEUX moitiés du domaine
    if (hops >= max) return no(`FollowAll : plafond de redirections atteint (${max})`);
    return { follow: true, keepInjection: keep, reason: why };
  }
  return no('politique hors set clos (fail-closed)'); // tag inconnu — jamais suivi
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Clé d'url allowlistée.
// ════════════════════════════════════════════════════════════════════════════════════════

/** `url` est une CLÉ que l'hôte résout depuis son allowlist (jamais une URL forgée §2.2).
 * Allowlist = record host-form clé → template ; clé inconnue/malformée ⇒ err fail-closed. */
export function resolveUrlKey(key: unknown, allowlist: unknown): { ok: string } | { err: readonly string[] } {
  if (!isStr(key, URL_KEY_LEN)) return { err: [`urlKey : clé string 1..${URL_KEY_LEN} attendue (le domaine du champ url scellé N7)`] };
  if (!isObj(allowlist)) return { err: ['urlKey : allowlist record attendue'] };
  if (!Object.hasOwn(allowlist, key)) return { err: [`urlKey : clé '${key}' hors allowlist (jamais une destination forgée)`] }; // hasOwn — jamais l'accesseur prototype (doctrine N4)
  const t = (allowlist as Record<string, unknown>)[key];
  if (!isStr(t, CAPS.URL_LEN)) return { err: [`urlKey : template de '${key}' malformé (string 1..${CAPS.URL_LEN} attendue)`] };
  return { ok: t };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. Expansion RFC 6570 NIVEAU 1 des params.
// ════════════════════════════════════════════════════════════════════════════════════════

const HEX = '0123456789ABCDEF';
const utf8 = new TextEncoder(); // encodage UTF-8 épinglé ECMA-262 (I7 — byte-exact cross-process)

/** Pour-cent-encodage ÉPINGLÉ (RFC 3986) : unreserved [A-Za-z0-9._~-] passent, TOUT le
 * reste %XX MAJUSCULE octet-par-octet UTF-8 — le NIVEAU 1 encode aussi les sub-delims
 * (! ' ( ) * …) qu'encodeURIComponent laisserait nus. Zéro regex, O(len). */
export function pctEncode(s: string): string {
  let out = '';
  const bytes = utf8.encode(s);
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    const isUnreserved =
      (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39) ||
      b === 0x2d || b === 0x2e || b === 0x5f || b === 0x7e; // - . _ ~
    if (isUnreserved) out += String.fromCharCode(b);
    else out += '%' + HEX[(b >> 4) & 0xf] + HEX[b & 0xf];
  }
  return out;
}

/** Borne i128 signée — mirror de l'autorité A11 (decimal.ts:29/67, non exportée du L0) :
 * le domaine d'une valeur est |unscaled| ≤ I128_MAX (garde SYMÉTRIQUE, la même loi que
 * `guard`). Comparer un bigint géant à cette borne est O(1) pratique (longueur d'abord). */
const I128_MAX = (1n << 127n) - 1n;

/** Formate UNE valeur typée (types §2.3 : string|num|decimal|time) — routines ÉPINGLÉES
 * (String(num) canonique fini ; toStringDec A11 avec gates de SCALE (0..38, N10-r8) ET de
 * VALEUR (|unscaled| ≤ i128, r2) — un Dec forgé ne touche JAMAIS toStringDec, ni par le
 * scale ni par un bigint à N chiffres dont la stringification serait le transitoire non
 * borné que l'A12 interdit (le string est cappé AVANT encodage ; le decimal l'est ici :
 * sortie ≤ ~41 chars) ; time = entier ms ≥ 0). null si invalide. */
function formatParam(ty: ParamType, v: unknown): string | null {
  if (ty === 'string') return typeof v === 'string' && v.length <= PARAM_VALUE_LEN ? v : null;
  if (ty === 'num') return typeof v === 'number' && Number.isFinite(v) ? String(v) : null;
  if (ty === 'decimal') {
    if (!isDec(v as WireValue)) return null;
    const d = v as Dec;
    if (!Number.isInteger(d.scale) || d.scale < 0 || d.scale > 38) return null; // gate A11 scale (N10-r8)
    if (d.unscaled > I128_MAX || d.unscaled < -I128_MAX) return null; //          gate A11 valeur (r2 — mirror guard decimal.ts:67)
    return toStringDec(d);
  }
  if (ty === 'time') return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
  return null; // type hors set clos — fail-closed
}

/** États de POSITION du walk (r1-F2) — mirror FIN du confinement N7 (scanUrlTemplate,
 * spec.ts) : `{var}` LÉGAL en VALEUR de query SEULE. Before couvre schéma/autorité/chemin
 * (N7 y refuse tout `{` — nous aussi, sans re-valider la FORME que N7 a validée au build).
 * Transitions = celles de N7 : `?`→QueryKey, `=`→QueryVal, `&`→QueryKey, `#`→Fragment
 * (absorbant — un « ? » DANS le fragment reste du fragment). */
const CP = { Before: 0, QueryKey: 1, QueryVal: 2, Fragment: 3 } as const;

/** Nom Niveau-1 (r1-F2) : `varname = varchar *("." varchar)`, varchar = ALPHA/DIGIT/"_" —
 * mirror de parseLevel1Var (N7 spec.ts) : pas de point de tête/queue/double, pas
 * d'opérateur/modificateur/liste. Sans regex, O(len), cap VARNAME_LEN. */
const isLevel1Name = (s: string): boolean => {
  if (s.length === 0 || s.length > CAPS.VARNAME_LEN) return false;
  let prevDot = true; // l'état initial rejette un point de tête
  for (let j = 0; j < s.length; j++) {
    const c = s.charCodeAt(j);
    if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x5f /*_*/) { prevDot = false; continue; }
    if (c === 0x2e /*.*/) { if (prevDot) return false; prevDot = true; continue; }
    return false;
  }
  return !prevDot; // rejette un point de queue
};

/** Expanse le template L1 avec les valeurs typées. Re-vérifie à CE bord : (a) bijection
 * VALEURS⟺déclaration ([ErrArg] les deux sens) ; (b) position — un `{var}` HORS
 * query/VALEUR (hôte/chemin/CLÉ de query/FRAGMENT) = template FORGÉ (machine d'états
 * mirror du confinement N7) + nom Niveau-1 strict ; (c) l'url RÉSOLUE ≤ URL_LEN vérifié
 * INCRÉMENTALEMENT (r1-F3 — le cap coupe PENDANT l'expansion : un template à var répétée
 * ne matérialise jamais un transitoire non borné). TOTAL. */
export function resolveParams(template: unknown, decl: unknown, values: unknown): { ok: string } | { err: readonly string[] } {
  const e: string[] = [];
  if (!isStr(template, CAPS.URL_LEN)) return { err: ['params : template string 1..4096 attendu'] };
  const dIn = decl ?? null;
  const vIn = values ?? null;
  if (dIn !== null && !isObj(dIn)) return { err: ['params : déclaration record|null attendue'] };
  if (vIn !== null && !isObj(vIn)) return { err: ['params : valeurs record|null attendues'] };
  const d = (dIn ?? {}) as Record<string, unknown>;
  const v = (vIn ?? {}) as Record<string, unknown>;
  let out = '';
  const seen = new Set<string>();
  let comp: number = CP.Before; // position courante — le confinement N7 re-gardé AU FIL du walk
  let i = 0;
  while (i < template.length) {
    const ch = template.charCodeAt(i);
    if (ch === 0x7b) { // '{'
      if (comp !== CP.QueryVal) { e.push('params : {var} hors position query/VALEUR — autorité/chemin/clé/fragment restent littéraux (template forgé, le confinement N7 re-gardé)'); break; }
      const end = template.indexOf('}', i + 1);
      if (end < 0) { e.push('params : « { » sans « } » (template malformé)'); break; }
      const name = template.slice(i + 1, end);
      if (!isLevel1Name(name)) { e.push('params : nom de {var} hors Niveau 1 (ALPHA/DIGIT/_ et « . » séparateur — jamais un opérateur/modificateur)'); break; }
      if (!Object.hasOwn(d, name)) { e.push(`params : {${name}} sans champ déclaré ([ErrArg])`); break; } // hasOwn aux 2 sites — jamais l'accesseur prototype (doctrine N4, r9)
      if (!Object.hasOwn(v, name)) { e.push(`params : valeur manquante pour {${name}} ([ErrArg])`); break; }
      const ty = d[name];
      if (typeof ty !== 'string' || (ty !== 'string' && ty !== 'num' && ty !== 'decimal' && ty !== 'time')) { e.push(`params : type déclaré de {${name}} hors set clos`); break; }
      const f = formatParam(ty as ParamType, v[name]);
      if (f === null) { e.push(`params : valeur de {${name}} invalide pour le type ${ty}`); break; }
      seen.add(name);
      out += pctEncode(f);
      if (out.length > CAPS.URL_LEN) { e.push(`params : url résolue > ${CAPS.URL_LEN} PENDANT l'expansion (A12 — cap incrémental, jamais un transitoire non borné)`); break; }
      i = end + 1; // comp reste QueryVal — la valeur expansée OCCUPE la position valeur
      continue;
    }
    if (comp === CP.Before) { if (ch === 0x3f /*?*/) comp = CP.QueryKey; else if (ch === 0x23 /*#*/) comp = CP.Fragment; }
    else if (comp === CP.QueryKey) { if (ch === 0x3d /*=*/) comp = CP.QueryVal; else if (ch === 0x23) comp = CP.Fragment; }
    else if (comp === CP.QueryVal) { if (ch === 0x26 /*&*/) comp = CP.QueryKey; else if (ch === 0x23) comp = CP.Fragment; }
    out += template[i];
    i++;
  }
  if (e.length === 0) {
    // Bijection aux DEUX sens (r9), une boucle par sens — sans recouvrement : la première
    // décide l'appartenance à la DÉCLARATION, la seconde l'EXPANSION effective (`seen` ⊆
    // clés déclarées par construction — on n'y ajoute qu'après le hasOwn(d) de la boucle —
    // donc « déclaré ∧ non vu » est exactement le second sens, et le disjoint hasOwn qui
    // trainait dans la première boucle était MORT).
    for (const k of Object.keys(v)) if (!Object.hasOwn(d, k)) { e.push(`params : valeur '${k}' sans champ déclaré ([ErrArg])`); break; } //           valeurs → déclaration
    if (e.length === 0) for (const k of Object.keys(d)) if (!seen.has(k)) { e.push(`params : champ déclaré '${k}' sans {var} au template ([ErrArg] réciproque §2.3)`); break; } // déclaration → template : le sens que N7 scelle au BUILD contre l'url de la SPEC, re-gardé ici parce que le template vient de l'ALLOWLIST hôte — un template qui SUPPRIME un site (`{sig}`…) escamotait le champ EN SILENCE
    if (out.length > CAPS.URL_LEN) e.push(`params : url résolue > ${CAPS.URL_LEN} (A12 — l'expansion ne déborde jamais)`);
  }
  return e.length === 0 ? { ok: out } : { err: e };
}
