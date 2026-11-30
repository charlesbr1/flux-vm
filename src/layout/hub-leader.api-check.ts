// src/layout/hub-leader.api-check.ts — compile-only consumer PINNING the P7 S3 leader seam.
// Never bundled or run. Freezes: the election verbs over the presence lock seam, the
// caller-counted steal intake, and the constants.

import { createLeaderElect, DEFAULT_STEAL_AFTER, WOS_LEADER_NAME } from './hub-leader.ts';
import type { LeaderElect, LeaderElectOptions } from './hub-leader.ts';
import type { TombstoneHost } from './hub-presence.ts';

declare const host: TombstoneHost;

const opts: LeaderElectOptions = {
  host,
  name: 'wos-leader-test',
  stealAfter: 3,
  onElected: () => {},
  onDeposed: () => {},
};
const le: LeaderElect = createLeaderElect(opts);
le.candidate();
le.recandidate();
le.reportMissed();
le.reportMissed('leader-ctx-1');                     // accusation-scoped intake (seal leader-p1)
const reigning: boolean = le.isLeader();
void reigning;
le.resign();
le.dispose();

const minimal: LeaderElect = createLeaderElect({ host, onElected: () => {}, onDeposed: () => {} });
minimal.dispose();

const n: string = WOS_LEADER_NAME;
const k: number = DEFAULT_STEAL_AFTER;
void n; void k;
