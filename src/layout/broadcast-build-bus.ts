// src/layout/broadcast-build-bus.ts — P7 ancre (étape 6) : l'adaptateur BuildBus réel.
//
// Adapte un BroadcastChannel (même API en realm fenêtre ET worker) au seam BuildBus de
// hub-worker-main. DOM-free par typage structurel (T3-pur, node-testable avec un twin
// émetteur) ; PORTE AU FIL : une annonce étrangère n'est transmise que si le payload est un
// number — les consommateurs (noticeNewerBuild, scellé S3bis) re-gardent l'entier
// strictement-plus-neuf, mais le bus ne laisse pas un payload arbitraire traverser typé.
//
// NOTE plateforme (sémantique voulue, pas un défaut) : BroadcastChannel ne se re-livre
// JAMAIS ses propres posts — announce() n'échoie pas dans notre propre onAnnounce ; on
// annonce aux AUTRES contextes (les vieux hubs nous entendent et drainent).

import type { BuildBus } from './hub-worker-main.ts';

/** the structural subset of BroadcastChannel both realms provide. */
export interface BroadcastChannelLike {
  postMessage(data: unknown): void;
  addEventListener(type: string, listener: (ev: unknown) => void): void;
  removeEventListener(type: string, listener: (ev: unknown) => void): void;
}

export function createBroadcastBuildBus(channel: BroadcastChannelLike): BuildBus {
  return {
    announce(buildSeq) { channel.postMessage(buildSeq); },
    onAnnounce(cb) {
      const l = (ev: unknown): void => {
        const d = (ev as { data?: unknown }).data;
        if (typeof d === 'number') cb(d);
      };
      channel.addEventListener('message', l);
      return () => channel.removeEventListener('message', l);
    },
  };
}
