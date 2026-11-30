// src/layout/hub-worker-main.ts — P7 S3 ancre (étape 2/6) : l'assemblage côté SharedWorker.
//
// Ce module NE contient AUCUNE logique : il câble les scellés (hub-core S1, hub-transport S3,
// hub-presence S3, S3bis) sur les seams injectés. AMBIENT-PURE BY INJECTION : le vrai worker
// entry (T-E, un fichier de ~10 lignes stampé par build.mjs) passe self.onconnect, l'IDB
// réelle, navigator.locks et un BroadcastChannel ; les témoins node passent des twins.
//
// Décisions d'assemblage épinglées :
//  · ONCONNECT AVANT BOOT : addConnection souscrit+bufferise immédiatement (la course de
//    boot async est la raison d'être du serveur transport — scellée) ; bind(core) au boot
//    flushe FIFO. Aucun hello n'est jamais perdu, même arrivé pendant l'ouverture d'IDB.
//  · LE FILET (b) EST CÂBLÉ ICI : bootHub reçoit createTombstoneWatcher(tombstoneHost) —
//    le hub pose ses waiters sur les tombstones des fenêtres helloées (présence scellée).
//  · SKEW À DEUX DÉCLENCHEURS (§13bis, design rulé) : le hello-trigger in-band est dans le
//    core scellé ; ICI on câble le déclencheur BUS — announce de NOTRE buildSeq au boot
//    (les vieux hubs nous entendent et drainent), écoute des annonces (un plus neuf nous
//    draine via noticeNewerBuild, strictement-plus-neuf, scellé S3bis).
//  · L'ÉPHÉMÈRE EST UNE STANCE, PAS UNE ERREUR : bootHub rend ephemeral:true quand le lock
//    writer est tenu ailleurs (chevauchement de deploy) — on sert quand même (durable gelé,
//    sûr par S3bis) ; la promotion est S3ter.
//  · ZÉRO timer, zéro entropie : tout signal est un événement (connect, message, annonce).

import type { LayoutState } from './layout-store.ts';
import type { DurableStore, WriterLockHost } from './db-writer.ts';
import { adoptDbWriter, WRITER_LOCK_NAME } from './db-writer.ts';
import type { IdleHost, BootedHub } from './hub-core.ts';
import { bootHub } from './hub-core.ts';
import { createHubServer, wrapBrowserPort } from './hub-transport.ts';
import type { BrowserPortLike, HubServer } from './hub-transport.ts';
import type { TombstoneHost } from './hub-presence.ts';
import { createTombstoneWatcher } from './hub-presence.ts';

export const WOS_BUS_BUILD = 'wos-bus:build';

/** the build-announce bus seam (BroadcastChannel('wos-bus:build') in the worker; a plain
 *  emitter twin in the witnesses). Payload: the announcing context's buildSeq (integer). */
export interface BuildBus {
  announce(buildSeq: number): void;
  /** subscribe to foreign announces; returns an unsubscribe. */
  onAnnounce(cb: (buildSeq: number) => void): () => void;
}

export interface HubWorkerEnv {
  /** SharedWorker onconnect seam: fires once per connecting window with its port. */
  onConnectPort(cb: (port: BrowserPortLike) => void): void;
  readonly store: DurableStore;
  readonly lockHost: WriterLockHost;
  /** the BLOCKING locks seam (net (b) waiters + le waiter de promotion S3ter) —
   *  createWebTombstoneHost(navigator.locks). En prod, lockHost et tombstoneHost sont le
   *  MÊME espace de noms (navigator.locks) : le waitAcquire('wos-db-writer') ne s'accorde
   *  qu'à la mort du writer tenant. Les twins des témoins simulent l'unification en tenant
   *  le nom des deux côtés. */
  readonly tombstoneHost: TombstoneHost;
  readonly buildSeq: number;
  readonly buildId: string;
  readonly initial: () => LayoutState;
  readonly idle: IdleHost;
  readonly bus: BuildBus;
  /** S3ter/terminaison (ruling sceau-ancre p3) : tue le REALM (self.close() à l'entrée
   *  réelle) — appelé à la supersession (drain, fence, fourche, cap). Fermer les ports ne
   *  suffirait pas : la dédupe d'URL re-connecterait le zombie vivant ; la mort du realm
   *  ferme les ports (net (a)), les fenêtres re-wire sur crédit-close, le respawn frais
   *  retente l'IDB (line++ → régression bi-clé). Optionnel : les témoins node passent un
   *  spy ; son absence dégrade vers l'ancien zombie-vivant (borné par les compteurs). */
  readonly terminate?: () => void;
  /** S3ter : borne du tail éphémère (défaut hub-core 4096) — voir HubCoreOptions. */
  readonly ephemeralTailCap?: number;
}

export interface HubWorker {
  /** resolves when the core is booted and bound (buffered hellos flushed). */
  readonly ready: Promise<BootedHub>;
  readonly server: HubServer;
  dispose(): void;
}

export function startHubWorker(env: HubWorkerEnv): HubWorker {
  const server = createHubServer();
  env.onConnectPort((port) => server.addConnection(wrapBrowserPort(port)));   // BEFORE boot — buffering

  let offBus: () => void = () => {};
  let booted: BootedHub | null = null;
  let disposed = false;
  let offPromotion: () => void = () => {};

  const ready = bootHub({
    store: env.store,
    lockHost: env.lockHost,
    initial: env.initial,
    buildSeq: env.buildSeq,
    buildId: env.buildId,
    idle: env.idle,
    tombstones: createTombstoneWatcher(env.tombstoneHost),
    ephemeralTailCap: env.ephemeralTailCap,
    // S3ter/terminaison : à la supersession (drain, fence, fourche, cap), le realm n'a plus
    // de raison de vivre — la frame superseded est déjà broadcastée (ordre pinné dans
    // supersede()), on coupe le serveur puis on tue le realm ; la plateforme fermera les
    // ports (net (a)) et respawnera FRAIS au prochain connect.
    onSuperseded: () => { server.dispose(); env.terminate?.(); },
  }).then((b) => {
    if (disposed) { b.core.dispose(); return b; }    // torn down during boot — never bind
    booted = b;
    server.bind(b.core);                             // flush the boot-window backlog, FIFO
    // skew, bus leg: hear newer builds (drain) and announce ourselves (drain the old ones)
    offBus = env.bus.onAnnounce((seq) => { b.core.noticeNewerBuild(seq); });
    env.bus.announce(env.buildSeq);
    // ── S3ter — LE WAITER DE PROMOTION : la stance éphémère n'est plus un état terminal.
    // waitAcquire bloquant (zéro polling) sur le lock writer ; au grant : adoption sous
    // lease (adoptDbWriter relit le prédicat d'inchangé) → promotion invisible (journal-
    // forward même ligne) OU fourche → auto-supersede fail-stop (le respawn line++ fera
    // la régression bi-clé). Annulé au dispose (signal).
    if (b.ephemeral && b.ephemeralBase !== null) {
      const base = b.ephemeralBase;
      const ac = new AbortController();
      offPromotion = () => { ac.abort(); };
      void env.tombstoneHost.waitAcquire(WRITER_LOCK_NAME, { signal: ac.signal }).then(async (lease) => {
        if (lease === null) return;                  // annulé (dispose) — rien tenu
        if (disposed || b.core.superseded()) { lease.release(); return; }
        // seal p27 MED (measured): BURNING REVS IS ONLY LEGAL ON A FRESH LINE. On a torn
        // fold (durableRev() = the APPLIED point p26 < base.durableRev = the disk max) a
        // same-line adoption let promote() compact state@applied AT durableMax: the revs in
        // (applied, durableMax] were burned FROM DISK with the line unbumped, then the first
        // 'durable' purged them from every ring of the recovery channel -- both axes of the
        // client regression detector blind (same line, rev never receding): erasure with
        // superseded=false, zero banner (measured: g4,g5,g6 lost for good -- the writer twin
        // burns the SAME way but openDbWriter bumped the line first, so the bi-key
        // regression re-pends every ring). Fork fail-stop instead: the respawn opens a
        // FRESH line, db-writer.boot repairs (legal burn), the rings re-pend -- measured
        // 6/6 floats recovered.
        if (b.core.durableRev() !== base.durableRev) { lease.release(); b.core.noticeForked(); return; }
        let adopted: Awaited<ReturnType<typeof adoptDbWriter>>;
        try {
          adopted = await adoptDbWriter({ store: env.store, lease, expectLine: base.line, expectDurableRev: base.durableRev, expectWrites: base.writes, expectSnapRev: base.snapRev, expectSnapSeq: base.snapSeq });   // [R44] F2 : le 5e axe
        } catch {
          b.core.noticeForked();                     // relecture morte : draine fail-stop — le respawn retentera l'IDB
          return;                                    // (le lease est relâché par adoptDbWriter avant le throw)
        }
        if ('forked' in adopted) { b.core.noticeForked(); return; }   // lease relâché par adoptDbWriter
        if (disposed || b.core.superseded()) { adopted.writer.dispose(); return; }
        b.core.promote(adopted.writer);
      });
    }
    return b;
  });

  return {
    ready,
    server,
    dispose() {
      if (disposed) return;
      disposed = true;
      offPromotion();
      offBus();
      server.dispose();
      booted?.core.dispose();
    },
  };
}
