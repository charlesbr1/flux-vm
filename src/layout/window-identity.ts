// src/layout/window-identity.ts — P7 S4-3: URL-borne window identity (mother spec :540
// « ?role=satellite&ws=…&parent=…&handoff=<nonce> — l'identité dans l'URL, l'état récupéré du
// hub par nonce ; rien ne dépend d'opener »). `handoff` IS the identity: the ctxId minted by
// the parent, the state arrives keyed by it in the welcome (`satellites[W]` — the protocol's
// only state channel). F5 / session restore / bookmark all re-walk the same path with ZERO
// storage.
//
// ★ CORRECTION MESURÉE (sceau S4-4b) : ce fichier affirmait « nothing ever rewrites the URL ».
// C'est FAUX — `chart-boot` reflète l'asset/tf/type du chart dans la query à chaque changement
// (`chart-boot.ts:515` et `:523`), et S4-4b consomme le rider `pane` (`withoutPaneRider` plus
// bas). L'invariant RÉEL, celui qui porte, est plus fort et plus utile : **toute réécriture ÉDITE
// `location.search` en place, et PRÉSERVE donc les paramètres d'identité** — au premier chef
// `handoff` (le retirer détruirait l'identité) et `hub=1` (sans lui un F5 booterait en LEGACY).
// Une réécriture qui reconstruirait l'URL depuis une whitelist les perdrait : c'est la discipline
// de `satelliteUrl`, qui CONSTRUIT, et elle ne doit jamais contaminer ce qui ÉDITE.
//
// Contract decisions this module pins:
//  · ROLE-FIRST PRECEDENCE. No `role=satellite` ⇒ root, IMMEDIATELY — no locks touched, no
//    hub, no extra await. That is what makes N=1 parity true BY CONSTRUCTION (a storage-first
//    design would boot satellite in a tab that once hosted one), and the root claim carries
//    NO ctxId field, so a stray `handoff=` can never leak into a root identity: the type
//    proves the « root mints fresh » premise that keeps holdWindowTombstone's steal sound.
//  · S8 ACCORD. An EMPTY `handoff=` is ABSENT (⇒ malformed, never satellite): the twin doors
//    of the ctxId namespace refuse '' (isWindowCtxId), and this parser is the third leg of
//    that accord — the only place that would ever have minted ''.
//  · A PERSISTED ctxId IS NEVER STOLEN (design S4-3 (S3), measured on the sealed twin): a
//    steal would evict a LIVING original — the hub's death-waiter stays queued, the
//    original's net (b) is disarmed for life, the phantom detach fires at the thief's death.
//    Acquisition is tryAcquire (probe); contention yields a NON-stealing, cancelable wait.
//  · CONTENTION IS THE ARBITER, WAITING IS THE REPAIR. On F5 the hub's death-waiter holds the
//    name for one task (release inside a .then), so tryAcquire returns null TRANSIENTLY and
//    the adoption resolves by itself. No clock can tell that apart from a true twin, so this
//    module exposes no UX — S4-6 owns the stuck-twin screen and the « Vue indépendante »
//    escape (= cancel()).
//  · `ws`/`parent` ARE DECORATIVE. `ws` is a workspace NAME (mutated by rename-workspace,
//    legitimately 'constructor' — seal p4) and the satellite's workspace is DERIVED (the one
//    whose `satellites` has hasOwn(W)); `parent` is a historical hint (read by S4-5 only), so
//    an unreadable parent DEGRADES to null and never blocks a healthy identity (a bookmark
//    must work with its parent long dead).

import type { TombstoneHost, TombstoneLease } from './hub-presence.ts';
import { winTombstoneName } from './hub-presence.ts';
import { isWindowCtxId, isSafeId } from './hub-protocol.ts';

// ── The parse layer (pure, sync) ────────────────────────────────────────────────────────────────

export type MalformedReason = 'handoff-absent' | 'handoff-unsafe';

/** What the URL CLAIMS — before the lock arbitrates. Root carries no ctxId on purpose. */
export type WindowClaim =
  | { readonly t: 'root' }
  | { readonly t: 'satellite'; readonly ctxId: string; readonly parentCtxId: string | null;
      /** §13 S4-4b (E) — the pane this window was opened TO RECEIVE, or null. It is an INTENTION,
       *  never a state channel: the child materializes the whole `detach-pane` from the
       *  AUTHORITATIVE state it has just been served, so a stale or hostile value can only make
       *  the reducer refuse — never place a pane on a lie. Absent ≡ « opened with nothing to
       *  take » (a re-opened dormant window: its placement is already in the state). */
      readonly pane: string | null }
  | { readonly t: 'malformed'; readonly reason: MalformedReason };

/** Parse the document URL into a role claim. Total: an unreadable URL asserts no role and
 *  boots root — exactly today's behavior, where nothing reads `role` at all. */
export function parseWindowClaim(url: string): WindowClaim {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return { t: 'root' };
  }
  if (params.get('role') !== 'satellite') return { t: 'root' };  // role-first precedence
  const handoff = params.get('handoff');
  if (handoff === null || handoff === '') return { t: 'malformed', reason: 'handoff-absent' };
  if (!isWindowCtxId(handoff)) return { t: 'malformed', reason: 'handoff-unsafe' };
  const parent = params.get('parent');
  // `pane` goes through the SAME id judge the wire uses (`isSafeId`), and an unreadable value
  // degrades to null — « nothing to take » — rather than malforming the whole claim: the window's
  // IDENTITY must not hinge on a decorative rider.
  const pane = params.get('pane');
  return {
    t: 'satellite', ctxId: handoff, parentCtxId: isWindowCtxId(parent) ? parent : null,
    pane: pane !== null && pane !== '' && isSafeId(pane) ? pane : null,
  };
}

// ── The resolve layer (locks) ───────────────────────────────────────────────────────────────────

export type WindowIdentity =
  | { readonly kind: 'root' }
  | { readonly kind: 'satellite'; readonly ctxId: string; readonly parentCtxId: string | null;
      readonly tombstone: TombstoneLease }
  | { readonly kind: 'contended'; readonly ctxId: string; readonly parentCtxId: string | null;
      readonly adopt: Promise<TombstoneLease | null>; readonly cancel: () => void }
  | { readonly kind: 'malformed'; readonly reason: MalformedReason };

/** Arbitrate a claim against the tombstone namespace. Root and malformed NEVER touch the
 *  host (N=1 parity is spy-measurable); a satellite claim probes with tryAcquire — held ⇒
 *  `contended`, whose adoption waiter is posted AT ONCE (real arrival order, FIFO), never
 *  steals, and cancel() retracts it (adopt resolves null, the name stays takeable). */
export function resolveWindowClaim(claim: WindowClaim, host: TombstoneHost): Promise<WindowIdentity> {
  if (claim.t === 'root') return Promise.resolve({ kind: 'root' });
  if (claim.t === 'malformed') return Promise.resolve({ kind: 'malformed', reason: claim.reason });
  const name = winTombstoneName(claim.ctxId);
  return host.tryAcquire(name).then((lease): WindowIdentity => {
    if (lease !== null) {
      return { kind: 'satellite', ctxId: claim.ctxId, parentCtxId: claim.parentCtxId, tombstone: lease };
    }
    // CANCEL IS GRANT-SAFE (seal S4-3 pass-1, MEASURED): the original can release while our
    // waiter is queued — the grant fires, and a later cancel() found abort() ignored
    // post-grant, leaving a lease NOBODY owns: the name stayed held FOREVER (probe:
    // adopt=LEASE, re-acquirable=false) — window W permanently unadoptable. Same cure as
    // watchWindowTombstone: a grant racing the cancel is handed straight back. THE CONTRACT:
    // cancel() is a DEFINITIVE renunciation — after it, adopt yields null or an already-dead
    // lease (never consume adopt after cancel; never cancel after consuming adopt — the
    // release would fire under a live boot).
    const ctl = new AbortController();
    let cancelled = false;
    let granted: TombstoneLease | null = null;
    return {
      kind: 'contended',
      ctxId: claim.ctxId,
      parentCtxId: claim.parentCtxId,
      adopt: host.waitAcquire(name, { signal: ctl.signal }).then((l) => {
        if (cancelled) { l?.release(); return null; }   // the grant raced the cancel — hand it back
        granted = l;
        return l;
      }),
      cancel: () => {
        cancelled = true;
        ctl.abort();                                    // pre-grant: retracts the queued waiter
        granted?.release();                             // post-grant: hands the name back
        granted = null;
      },
    };
  });
}

/** The one-call form of the design chain: parse, then arbitrate. */
export const resolveWindowIdentity = (url: string, host: TombstoneHost): Promise<WindowIdentity> =>
  resolveWindowClaim(parseWindowClaim(url), host);

/** The PRODUCTION boot chain (S2), lifted out of chart-boot so it is node-attestable (seal
 *  S4-3 pass-2 LOW: the wiring carried the slice's central law with NO executable gate —
 *  dropping the lease hand-off or the URL ctxId survived the whole suite AND tsc; only its
 *  assembly-test twin was gated, so a drift between them was invisible).
 *
 *  Returns `null` SYNCHRONOUSLY — a literal null, not a promise — when the URL claims no
 *  satellite: the root path adds ZERO awaits and never even CONSTRUCTS the lock host (the
 *  factory is not called), which is N=1 parity by the letter. A satellite claim returns the
 *  async arbitration: satellite ⇒ {ctxId, tombstone (ownership transfers to boot)};
 *  contended ⇒ await adopt (the lock IS the arbiter — F5 resolves in one task; the true-twin
 *  wait screen is S4-6's named charge); malformed stays null via the parse (fresh root, the
 *  pre-S4-3 behavior of any broken URL — no persisted identity claimed, no theft possible).
 *  A null adoption (canceled — no producer in S4-3) degrades to fresh root, defensively. */
export function resolveBootIdentity(
  href: string,
  hostFactory: () => TombstoneHost,
): Promise<{ readonly ctxId: string; readonly tombstone: TombstoneLease } | null> | null {
  const claim = parseWindowClaim(href);
  if (claim.t !== 'satellite') return null;
  return resolveWindowClaim(claim, hostFactory()).then(async (resolved) => {
    if (resolved.kind === 'satellite') return { ctxId: resolved.ctxId, tombstone: resolved.tombstone };
    if (resolved.kind === 'contended') {
      const adopted = await resolved.adopt;
      if (adopted !== null) return { ctxId: resolved.ctxId, tombstone: adopted };
    }
    return null;
  });
}

// ── The opener side ─────────────────────────────────────────────────────────────────────────────

/** Build the child window's URL from the parent's — STRICT WHITELIST, never inherited query:
 *  `hub=1` is REQUIRED (hub mode is opt-in at chart-boot; without it the child boots LEGACY
 *  on localStorage), `b=` is FORBIDDEN (a fresh document driving a worker of an old build
 *  would resurrect a realm the drain just finished — the child takes ITS OWN build and skew
 *  converges through the sealed machinery), and no other parent param can ride along. The
 *  fragment is dropped. `ws`/`parent` are written for :540 conformance and are decorative
 *  (see the module header). */
export function satelliteUrl(
  baseUrl: string,
  o: { readonly wsName: string; readonly parentCtxId: string; readonly ctxId: string;
       /** §13 S4-4b (E) — the pane the child must take. Omitted ⇒ no rider on the URL. */
       readonly pane?: string },
): string {
  const u = new URL(baseUrl);
  u.search = '';
  u.hash = '';
  u.searchParams.set('hub', '1');
  u.searchParams.set('role', 'satellite');
  u.searchParams.set('ws', o.wsName);
  u.searchParams.set('parent', o.parentCtxId);
  u.searchParams.set('handoff', o.ctxId);
  if (o.pane !== undefined) u.searchParams.set('pane', o.pane);
  return u.toString();
}

/** §13 S4-4b (E) — CONSOMMER le rider `pane`. Le module qui le POSE est celui qui le RETIRE.
 *
 *  Le rider est une INTENTION (« j'ai été ouverte POUR prendre P »), vraie exactement UNE fois :
 *  à l'ouverture. Laissé sur l'URL il devient un ORDRE PERMANENT qui re-tire à chaque boot, et la
 *  séquence fautive est entièrement légale : détacher P vers cette fenêtre, le REDOCKER
 *  délibérément vers la principale (l'entrée disparaît, bannière « n'a plus de contenu »), puis
 *  recharger — `detachOnArrivalCommand` voit `home: 'root' ≠ moi` et RE-VOLE P. Idem si P est
 *  parti dans une AUTRE fenêtre entre-temps. Le garde d'idempotence du F5 ne couvre que la
 *  cellule « P est DÉJÀ à moi » ; celle-ci est son voisine.
 *
 *  C'est une ÉDITION, pas une construction — voir l'en-tête du module : on préserve TOUT le
 *  reste (`hub=1` en premier, sans quoi le rechargement bascule en legacy, puis
 *  `role`/`handoff`/`parent`/`ws` et les paramètres que le chart reflète), fragment inclus.
 *
 *  ★ ARBITRAGE, écrit pour qu'une passe ne le re-tranche pas : PAS de retry. Un drop au rebase et
 *  un retour DÉLIBÉRÉ du pane sont INDISCERNABLES depuis l'URL ; le geste de l'utilisateur doit
 *  gagner, et un drop se VOIT (fenêtre vide + bannière, et le geste reste dans le menu de la
 *  principale). Rendre `href` INCHANGÉ quand il n'y a rien à consommer laisse l'appelant décider
 *  de ne pas écrire du tout. */
export function withoutPaneRider(href: string): string {
  const u = new URL(href);
  if (!u.searchParams.has('pane')) return href;
  u.searchParams.delete('pane');
  return u.toString();
}
