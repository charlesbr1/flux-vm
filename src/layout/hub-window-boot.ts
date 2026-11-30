// src/layout/hub-window-boot.ts — P7 S3 ancre (étape 3/6) : l'assemblage côté fenêtre.
//
// Câble les scellés (hub-client S2, hub-transport, hub-presence, hub-leader) sur les seams
// injectés. AMBIENT-PURE BY INJECTION : la page réelle passe navigator.locks (via
// createWebTombstoneHost), une fabrique de port SharedWorker, document.visibilityState et
// les événements Page-Lifecycle ; les témoins node passent des twins et de vrais
// MessageChannels.
//
// Décisions d'assemblage épinglées :
//  · LA LOI HOLD-AVANT-HELLO est appliquée ICI, structurellement : le tombstone est AWAITÉ
//    avant toute création de port. Un waiter hub sur un nom jamais réclamé serait accordé
//    de suite (mort fantôme) — la loi du module présence, câblée une fois pour toutes.
//  · RECONNEXION = POLITIQUE, et la voici : close du port → reconnecter IMMÉDIATEMENT via
//    une nouvelle fabrique de port (la plateforme-keeper respawne le SharedWorker, il
//    réhydrate d'IDB, le welcome bi-clé S3bis fait converger le ring). needs-reconnect
//    (superseded) → reconnecter SEULEMENT si !staleBuild() : un vieux build ne peut PAS
//    suivre son successeur (URL versionnée différente) — sa bannière stale est le chemin
//    produit ; reconnecter en boucle re-drainerait sans fin.
//  · PAGE-LIFECYCLE → VERBES LEADER (ligne 504) : visibilitychange publie la visibilité
//    (setVisible) ET re-candidate quand on devient CACHÉ en attente (préférence-visible) ;
//    freeze → resign ; resume → candidate. Les singletons (onElected/onDeposed) sont
//    injectés — no-ops jusqu'à S4 (placement Window-Management, premier consommateur réel).
//  · L'ANNONCE DE BUILD part au boot (déclencheur bus du skew — les vieux hubs drainent).
//  · ZÉRO timer : chaque reconnexion est déclenchée par un événement (close, superseded).

import type { LayoutState } from './layout-store.ts';
import { isDurableRev } from './hub-protocol.ts';   // [R41] F5 : le juge unique des scalaires de fil — la lecture défensive d'ici jugeait isInteger
import { createHubClient } from './hub-client.ts';
import type { HubClient, HubClientChange, HubClientEvent } from './hub-client.ts';
import { connectClient } from './hub-transport.ts';
import type { ClientTransport, WirePort } from './hub-transport.ts';
import type { TombstoneHost, TombstoneLease } from './hub-presence.ts';
import { holdWindowTombstone } from './hub-presence.ts';
import { createLeaderElect } from './hub-leader.ts';
import type { LeaderElect } from './hub-leader.ts';
import type { BuildBus } from './hub-worker-main.ts';

export interface HubWindowEnv {
  readonly ctxId: string;
  readonly buildSeq: number;
  readonly buildId: string;
  readonly initial: () => LayoutState;
  /** the BLOCKING locks seam — createWebTombstoneHost(navigator.locks) on the page. */
  readonly tombstoneHost: TombstoneHost;
  /** §13 S4-3 — an ALREADY-HELD tombstone lease (the URL-satellite path: resolveWindowClaim
   *  tryAcquired it, NON-stealing — a persisted ctxId must never steal, design (S3)).
   *  OWNERSHIP TRANSFERS: dispose() releases it like an internal hold. Absent ⇒ the internal
   *  steal-acquire runs unchanged (root path, byte-identical; sound because root ctxIds are
   *  minted fresh per boot). `??` below is deliberate and NOT the p8 trap: undefined means
   *  « not provided » (default = hold internally), never a masked legal value. */
  readonly tombstone?: TombstoneLease;
  /** port factory: new SharedWorker(versionedUrl).port → wrapBrowserPort (started). Called
   *  again on every reconnection (the platform dedupes to the live worker or respawns it). */
  connectWorker(): WirePort;
  /** document.visibilityState === 'visible' at call time. */
  visible(): boolean;
  /** Page-Lifecycle seams; each returns an unsubscribe. */
  onVisibilityChange(cb: () => void): () => void;
  onFreeze(cb: () => void): () => void;
  onResume(cb: () => void): () => void;
  readonly bus: BuildBus;
  readonly onChange: (change: HubClientChange) => void;
  readonly onEvent?: (ev: HubClientEvent) => void;
  /** leader singleton mounts — no-ops until S4 wires Window-Management placement. */
  readonly onElected?: () => void;
  readonly onDeposed?: () => void;
  readonly stealAfter?: number;
}

export interface HubWindow {
  readonly client: HubClient;
  readonly leader: LeaderElect;
  /** reconnections taken so far (introspection for witnesses/telemetry). */
  reconnects(): number;
  dispose(): void;
}

/** Boot this window as a hub client — resolves once the tombstone is HELD and the first
 *  transport is wired (the welcome round-trip then hydrates asynchronously). */
export async function bootHubWindow(env: HubWindowEnv): Promise<HubWindow> {
  // THE LAW: hold BEFORE hello — awaited before any port exists. A provided lease (S4-3
  // satellite) satisfies the law at the caller: the resolver held it before boot was called.
  const tombstone: TombstoneLease | null = env.tombstone ?? await holdWindowTombstone(env.tombstoneHost, env.ctxId);

  let disposed = false;
  let transport: ClientTransport | null = null;
  let livePort: WirePort | null = null;
  let reconnects = 0;
  // sceau p3+p4 : « LE PROGRÈS = LA FRAME WELCOME ». Deux compteurs, remis à zéro ENSEMBLE
  // à chaque frame welcome vue (interception du seam plus bas) :
  //  · unwelcomedWires — wires consécutifs sans welcome, famille NEEDS-RECONNECT (hub
  //    fencé-VIVANT byBuildSeq=0 : il ne périme personne, stale ne latch pas, l'URL fixe
  //    redonne le même zombie) : au 2e wire muet on s'arrête.
  //  · muteCloseRetries — reconnexions CLOSE accordées depuis le dernier welcome (sceau p4 :
  //    le close change d'interlocuteur — realm mort, le prochain wire atteint un respawn
  //    neuf — donc il RÉ-ARME la borne nr… mais UNE seule fois par époque welcomée, sinon un
  //    crash-loop au boot du worker — chaque respawn meurt AVANT de welcomer — re-armait en
  //    boucle : storm de new SharedWorker sans fin, sonde p4 : 51 spawns/50 ticks).
  // Derrière les bornes : offline-first (dispatch local vivant, ring retenu), le reload
  // retentera. Signal lu AU FIL — zéro rider sur les scellés, zéro proxy menteur (un roster
  // étranger n'est pas MON welcome ; la frame welcome est la vérité du fil, le client la
  // re-door-valide derrière pour l'hydratation).
  let unwelcomedWires = 0;
  let muteCloseRetries = 0;
  // sceau S3ter p1 : « LE PROGRÈS ULTIME = LA WATERMARK DURABLE ». La terminaison rend
  // chaque re-wire GAGNANT (respawn frais qui welcome) — un welcome ne prouve donc plus
  // rien : un respawn dont l'append IDB est cassé de façon persistante (writeMeta passe,
  // appendLog échoue — quota sur gros record, log corrompu) welcome PUIS re-fence à chaque
  // cycle (sonde : line 18→101 en 300 ticks, régression bi-clé de TOUTES les fenêtres par
  // cycle). fruitlessFences compte les needs-reconnect SANS progrès durable depuis ; seul
  // un durableRev/revD qui AVANCE (welcome initial inclus : lastDurableSeen=-1) le remet.
  // Au-delà de FRUITLESS_MAX, les DEUX hooks refusent : offline-first derrière, reload
  // retente — « la défense de dernier ressort » promise par le design est restaurée.
  let fruitlessFences = 0;
  let lastDurableSeen = -1;
  const FRUITLESS_MAX = 2;

  const client = createHubClient({
    ctxId: env.ctxId,
    buildSeq: env.buildSeq,
    buildId: env.buildId,
    initial: env.initial,
    visible: env.visible(),
    onChange: env.onChange,
    onEvent: (ev) => {
      // superseded: follow the successor ONLY when it is OUR build's hub that died/drained —
      // a stale build cannot follow (versioned URL) and must sit behind its banner. Le
      // superseded porte désormais byBuildSeq (rider p1) : une fenêtre drainée par un build
      // PLUS NEUF est stale À CE MOMENT — le garde coupe la boucle re-wire→re-superseded.
      if (ev.type === 'needs-reconnect' && !disposed && !client.staleBuild()) {
        // sceau S3ter p1 : chaque nr sans progrès durable depuis consomme la borne fruitless
        // — le cycle welcome-then-fence (respawn à l'append cassé) s'arrête au 3e nr.
        fruitlessFences += 1;
        if (fruitlessFences <= FRUITLESS_MAX && wire()) reconnects += 1;
      }
      env.onEvent?.(ev);
    },
  });

  // l'interception welcome (sceau p3) — le seam que connectClient consomme ; tout le reste
  // passe verbatim (les méthodes du client sont des closures, pas de this).
  const seam = {
    connect: client.connect,
    handleMessage: (msg: unknown): void => {
      if (typeof msg === 'object' && msg !== null) {
        const t = (msg as { t?: unknown }).t;
        if (t === 'welcome') {
          unwelcomedWires = 0;
          muteCloseRetries = 0;                      // une époque welcomée re-crédite le close (p4)
          // sceau S3ter p2 : le durable RÉGRESSE légitimement au reboot de ligne (§13bis —
          // éviction IDB, l'événement même que la ligne-epoch existe pour survivre). Le
          // plafond est PAR-LIGNE-SERVIE : un welcome plus bas l'ABAISSE — sans ré-armer
          // (abaisser n'est pas un progrès : le reset exige toujours d > plafond). Le
          // welcome-then-fence persistant re-sert le MÊME durableRev ⇒ plancher stable,
          // borne intacte ; une ligne rewound-mais-progressante ré-arme au premier avance.
          const dw = (msg as { durableRev?: unknown }).durableRev;
          if (isDurableRev(dw) && dw < lastDurableSeen) lastDurableSeen = dw;   // [R41] F5 : même juge que le client derrière
        }
        // sceau S3ter p1 : le PROGRÈS DURABLE — welcome.durableRev (premier welcome inclus :
        // lastDurableSeen part à -1) ou frame durable.revD qui AVANCE — est le SEUL reset de
        // fruitlessFences. Un respawn welcome-then-fence re-sert le MÊME durableRev : pas de
        // progrès, la borne tient. (Lecture défensive — le client re-door-valide derrière.)
        const d = t === 'welcome' ? (msg as { durableRev?: unknown }).durableRev
          : t === 'durable' ? (msg as { revD?: unknown }).revD : undefined;
        if (isDurableRev(d) && d > lastDurableSeen) {   // [R41] F5 : un revD forgé à 2^53 posait un plafond que nul progrès réel ne dépasse — fruitlessFences ne se ré-armait plus jamais, la fenêtre cessait de se reconnecter À VIE sur une frame
          lastDurableSeen = d;
          fruitlessFences = 0;
        }
      }
      client.handleMessage(msg);
    },
    disconnected: client.disconnected,
  };

  /** wire (or re-wire) the transport; false = refusé (disposed / stale / hub muet borné). */
  const wire = (): boolean => {
    // STALE = TERMINAL (bannière, §13bis no-follow) : une fenêtre périmée ne re-wire JAMAIS
    // — ni sur needs-reconnect ni sur close (son code est vieux ; son successeur a sa propre
    // URL versionnée). Garde structurel ICI, en ceinture des gardes des deux hooks.
    if (disposed || client.staleBuild()) return false;
    // sceau p3 : borne « hub muet » — 2 = le wire courant sans welcome + UN retry. Le welcome
    // ré-arme (unwelcomedWires=0 à la frame) : les reconnexions GAGNANTES (KING : mort →
    // respawn → welcome, à chaque cycle) ne consomment jamais la borne.
    if (unwelcomedWires >= 2) return false;
    unwelcomedWires += 1;
    transport?.dispose();
    livePort?.close?.();                             // rider p1 : sans close, chaque re-wire FUIT un port (Conn zombie au worker)
    livePort = env.connectWorker();
    transport = connectClient(seam, livePort, {
      onClose: () => {                               // hub death seen from the window (net a)
        if (disposed || client.staleBuild()) return;
        // sceau p3+p4 : le CLOSE change d'interlocuteur (realm mort ⇒ le prochain wire
        // atteint un respawn NEUF, pas le zombie que la borne nr vise) — il ré-arme DONC la
        // borne nr, mais sur CRÉDIT : une seule reconnexion close par époque welcomée. Un
        // realm sain mort (KING — même après un épisode fencing qui a brûlé la borne nr)
        // reconnecte ; un churn de respawns qui meurent AVANT de welcomer s'arrête au 2e
        // close muet au lieu de stormer. La politique scellée « close → reconnecter
        // immédiatement » reste vraie pour toute mort d'époque welcomée.
        if (muteCloseRetries >= 1) return;
        if (fruitlessFences > FRUITLESS_MAX) return; // sceau S3ter p1 : les fences ont épuisé la borne — le crédit-close ne rouvre pas le cycle par l'autre porte
        muteCloseRetries += 1;
        unwelcomedWires = 0;
        if (wire()) reconnects += 1;                 // the platform-keeper respawns; §13bis
      },
    });
    return true;
  };

  const leader = createLeaderElect({
    host: env.tombstoneHost,
    stealAfter: env.stealAfter,
    // S4-1 : le leader S'ANNONCE — claim AVANT le hook app (l'annonce précède le travail du
    // leader : un onElected qui dispatche voit son claim déjà émis, FIFO du port) ; élu
    // OFFLINE, le latch du client ré-émet au prochain welcome (zéro frame perdue). La
    // dépose ne frame pas (le successeur claimera ; le detach efface de toute façon).
    onElected: () => { client.claimLeader(); env.onElected?.(); },
    onDeposed: () => { client.resignLeader(); env.onDeposed?.(); },
  });

  const offVis = env.onVisibilityChange(() => {
    const v = env.visible();
    client.setVisible(v);                            // presence truth (change-only, sealed)
    if (!v) leader.recandidate();                    // hidden while pending → queue BACK
  });
  const offFreeze = env.onFreeze(() => { leader.resign(); });
  const offResume = env.onResume(() => { leader.candidate(); });

  // seal S4-3 p4 MED: a FAILED hold never wires. holdWindowTombstone can resolve null (web
  // adapter: request rejected pre-grant — prerendering document, opaque origin); helloing
  // without the hold would land the hub's death-waiter on a never-held name ⇒ granted at
  // once ⇒ phantom detach at roster time, then a silent write-dead window. Hold-before-hello
  // means NO hold ⇒ NO hello: offline-first (the local model lives, a reload retries), and
  // no re-wire can fire either — every reconnection trigger is transport-born.
  if (tombstone !== null) wire();                    // subscribe+start+hello (transport sealed)
  leader.candidate();
  env.bus.announce(env.buildSeq);                    // skew: old hubs hear us and drain

  return {
    client,
    leader,
    reconnects: () => reconnects,
    dispose() {
      if (disposed) return;
      disposed = true;
      offVis(); offFreeze(); offResume();
      leader.dispose();
      transport?.dispose();
      livePort?.close?.();                           // rider p1 : le port aussi — dispose ne le ferme pas (contrat transport)
      client.dispose();
      tombstone?.release();                          // dispose-only — NEVER pagehide/freeze (S4-3 (h): bfcache keeps the hold; the S4-5 goodbye is a FRAME)
    },
  };
}
