// src/layout/hub-protocol.ts — P7 S1: the hub wire contract (§13bis).
//
// The message set crossing the SharedWorker boundary. Plain structured-clone-safe data, no
// functions, no Dates — every payload must survive postMessage AND the IDB journal verbatim.
//
// Contract decisions this module pins:
//  · SEVEN MESSAGES TOTAL. Client→hub: hello, submit. Hub→client: welcome, commit, durable,
//    reject, superseded. There is NO 'resubmit' type — §13bis re-submission after a rev
//    regression is ordinary submits under fresh revs, so the protocol never grows a second
//    command path.
//  · THE COMMIT BROADCAST IS THE ACK. A submit that applies is answered by the same 'commit'
//    every other window receives, carrying {srcCtxId, seq} so the submitter matches its
//    in-flight entry — one totally-ordered stream serves ack and fan-out (no separate ack
//    channel to race against it).
//  · STATE CROSSES IN 'welcome' ONLY (hydration). Per commit, only the COMMAND crosses; each
//    side folds the same pure reducer (bit-identity is the §13bis rebase foundation) — the
//    structural 0-copy: the state never rides the hot path.
//  · THE DOOR IS A TOTAL OUTER-TYPE CHECK OF THE CLOSED UNION (seal p2 CRITICAL). The hub's
//    reducer was written for TRUSTED local dispatch: its exhaustiveness default passes an
//    unknown kind THROUGH (the command object becomes the state), and payload-blind kinds
//    apply undefined silently — so `x is LayoutCommand` must be TRUE, not aspirational.
//    isCommandShaped validates kind ∈ the closed set + every field at its declared
//    primitive/container type (finite numbers, literal enums, recursive batch/split-tree
//    with depth caps). SEMANTIC truth — ids exist, topology holds — stays layout-store's
//    tryApplyCommand, backed by the hub's lintLayout gate for layout-carrying kinds.
//  · THE DOOR IS PROTOTYPE-PROOF (seal p3 CRITICAL/MED). Wire strings index plain objects on
//    both sides of the seam: the kind → CMD_DOOR lookup goes through Object.hasOwn (an
//    inherited 'constructor'/'toString' kind must refuse, not resolve to Object.prototype
//    members — truthy garbage or a bare-call throw), and every RECORD-INDEXING ENTITY ID
//    (pane/cell/slot ids, tree/member ids) refuses Object.prototype member names outright:
//    `panes[id] === undefined` existence guards in the sealed reducer LIE for
//    absent-but-inherited keys ('__proto__', 'toString', …), and the lint oracle is blind
//    the same way. Record KEYS in payloads get the same rule. Legitimate ids are
//    dispatch-minted ('pane:x', 'cell:y') and never collide with the reserved set.
//    WORKSPACE NAMES stay plain strings (seal p4): they live in an array compared by ===,
//    never index a Record — a user naming a workspace 'constructor' is legitimate §14.
//  · buildSeq ORDERS BUILDS (§13bis version-skew): a monotonically increasing build number
//    injected at assembly; buildId stays an opaque display string. 'newer client' is a
//    buildSeq comparison, never a string parse.

import type { LayoutCommand, LayoutState } from './layout-store.ts';

export const HUB_PROTOCOL_VERSION = 1;

// ── Client → hub ──────────────────────────────────────────────────────────────────────────────

/** Port handshake — sent once per connection, before anything else. */
export interface ClientHello {
  readonly t: 'hello';
  readonly v: number;                    // HUB_PROTOCOL_VERSION spoken by the client
  readonly ctxId: string;                // §13bis ctx identity (client-minted; uniqueness is S3 presence's business)
  readonly buildSeq: number;             // monotonic build number (version-skew ordering)
  readonly buildId: string;              // opaque display label for the build
  readonly lastSeenRev: number;          // highest hub rev this ctx ever saw (0 = fresh) — the client compares against welcome.rev (§13bis regression)
}

/** One command submission. seq is client-local monotonic — echoed in commit/reject. */
export interface ClientSubmit {
  readonly t: 'submit';
  readonly seq: number;
  readonly cmd: LayoutCommand;
}

/** Ephemeral §13bis presence publication (S3 rider) — sent post-welcome when local visibility
 *  differs from the hub's attach-default (true), then on every flip. Never persisted. */
export interface ClientPresence {
  readonly t: 'presence';
  readonly visible: boolean;
}

/** S4-1 : le leader S'ANNONCE — l'élection Web Locks vit côté fenêtres (hub-leader
 *  scellé) ; le hub REFLÈTE, il n'arbitre pas. Émis à l'élection et ré-émis à chaque
 *  welcome tant que la fenêtre se sait leader (reconnect-safe). Pas de désannonce en
 *  frame : l'effacement = detach (funnel existant) ou écrasement par le claim suivant. */
export interface ClientLeaderClaim { readonly t: 'leader-claim'; }

export type ClientMsg = ClientHello | ClientSubmit | ClientPresence | ClientLeaderClaim;

// ── Hub → client ──────────────────────────────────────────────────────────────────────────────

/** The hello response: the hydration snapshot + both watermarks. */
export interface HubWelcome {
  readonly t: 'welcome';
  readonly v: number;
  /** the §13bis history-line epoch (S3bis, Raft-term style): bumped at every writer boot.
   *  rev is meaningless ACROSS lines — the client's regression compare keys on BOTH. Only
   *  welcome carries it: a port is line-stable (changing lines = hub death = reconnect). */
  readonly line: number;
  readonly rev: number;
  readonly durableRev: number;
  readonly buildSeq: number;             // the hub's build — an older client shows the §13bis banner (S2)
  readonly state: LayoutState;
}

/** An applied command, broadcast to every window — the submitter's ack included. */
export interface HubCommit {
  readonly t: 'commit';
  readonly rev: number;
  readonly cmd: LayoutCommand;
  readonly srcCtxId: string;
  readonly seq: number;
}

/** The §13bis durability watermark — in-flight rings purge ≤ revD. */
export interface HubDurable {
  readonly t: 'durable';
  readonly revD: number;
}

/** A refused submit — to the submitter only. rev = the hub's current rev (resync aid). */
export interface HubReject {
  readonly t: 'reject';
  readonly seq: number;
  readonly rev: number;
  readonly reason: string;
}

/** The hub is done (§13bis soft-drain or fail-stop) — clients follow the successor.
 *  `byBuildSeq` (rider ancre, sceau p1) : le seq du build DRAINANT — l'information qui
 *  manquait au client pour appliquer SA règle stale existante (byBuildSeq > mien ⇒ je suis
 *  périmé ⇒ bannière + no-follow, la boucle de reconnexion vers un hub drainé meurt).
 *  Lecture DÉFENSIVE côté client (un hub down-level n'émet pas le champ → needs-reconnect
 *  nu, comportement antérieur). */
export interface HubSuperseded {
  readonly t: 'superseded';
  readonly byBuildSeq: number;
}

/** One live window in the authoritative roster (S3 rider). */
export interface RosterEntry {
  readonly ctxId: string;
  readonly visible: boolean;
}

/** The §13bis authoritative roster — EPHEMERAL (never journaled), rebroadcast on change only
 *  (HELLO — not mere attach —, detach of a helloed window, visibility flip). A dead window
 *  must never persist anywhere. */
export interface HubRoster {
  readonly t: 'roster';
  readonly wins: readonly RosterEntry[];
  /** S4-1 : la CLÉ D'ACCUSATION de reportMissed — le ctxId du leader annoncé, null quand
   *  aucun (jamais claimé, ou leader détaché — le funnel efface). Les clients down-level
   *  ignorent le champ (structural) ; les clients neufs lisent défensivement. */
  readonly leader: string | null;
}

export type HubMsg = HubWelcome | HubCommit | HubDurable | HubReject | HubSuperseded | HubRoster;

/** Hard door bound on roster width — beyond this is garbage, not scale (same-origin windows). */
export const ROSTER_CAP = 256;

// ── Door guards ───────────────────────────────────────────────────────────────────────────────
// Total outer-type validation of the closed command union: everything that passes either
// applies MEANINGFULLY or is refused/thrown LOUDLY by the reducer — nothing garbage can slip
// into the journal or the broadcast stream (seal p2 CRITICAL). Inputs are structured-clone
// output (plain data, no getters), so plain property reads are safe; INDEXING by wire strings
// is not, hence hasOwn + the reserved-id set (seal p3).

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isStr = (x: unknown): x is string => typeof x === 'string';
const isBool = (x: unknown): x is boolean => typeof x === 'boolean';
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
// seal p37 HIGH (measured): a branch weight is a RATIO (normalizeTree brings the sum to 1)
// — unbounded magnitude has NO legitimate producer, and the TYPE-only judge let ONE frame
// (batch[set-branch-weights[MAX,MAX], sash]) make the SERVED authoritative state door-FALSE
// (weights [Infinity, 0]): every fresh window refused welcome.state FOREVER — silent
// hydration deadlock, zero event, zero bound (400 ticks measured), and the reader fold is
// door-false too so the poison survives reboot, where repair DESTROYS the user layout
// (cells [main,b] -> [main]). The non-adversarial half: replace-layout (the recorded UNDO)
// carrying [MAX,MAX] passes wire AND hub lint gates; one ORDINARY sash tips it. Bounding
// the SUM was measured leaky (one residue: reducer rescaling rounds above MAX); bounding
// transferWeight alone left 23 violations via gutter-with-pane. The MAGNITUDE bound at the
// judge — one law, two sites (tree :274, wire :358) — measured 0 violations across 68 389
// applied commands; 1e12 keeps any ROSTER_CAP-wide sum finite with 40 bits of headroom.
const isWeight = (v: unknown): v is number => isNum(v) && Math.abs(v as number) <= 1e12;
// seal p38 HIGH (measured): the per-VALUE bound does not survive the reducer's ARITHMETIC —
// sash CONCENTRATES a branch's sum into one child (transferWeight: a.weight + moved), so two
// at-the-bound weights make 2×bound: a door-TRUE, lint-CLEAN state + ONE ordinary drag
// (delta 1e-9 suffices) served door-FALSE — p37's exact damage one magnitude lower (231
// escapes / 3970 fuzzed commands). The law moves to the branch SUM (sash is sum-invariant,
// so a sum the judges admitted can never grow past the cap), and the WIRE only installs
// CAP/2 — headroom for repeated-rescaling rounding (measured 0 escapes / 95 003).
const WEIGHT_SUM_CAP = 1e12;
// seal p39 HIGH+MED (measured): TWO regimes, three admission sites, one slack.
// (1) ADMISSION vs SERVICE — p38's wire law (CAP/2) was only on set-branch-weights;
// replace-layout and add-workspace went through the TREE judge (CAP, no margin), and float
// sash is NOT sum-invariant (~1 ulp of the sum per gesture, 1e-4 at 1e12): a Σ=CAP-exact
// install + ONE ordinary drag served door-FALSE (measured 6412/40000 escapes; 0/120000
// from CAP/2). Every INSTALLING path now admits at most half the service cap.
// (2) The INVERSION SLACK — invertCommand('sash') re-installs the STATE's weights, and an
// admitted state drifts by ulps: a strict CAP/2 admission would reject the recorded UNDO
// after drift (the p15 not-closed-under-inversion damage, one storey lower). +1e6 covers
// ~1e10 drift gestures while keeping half the service headroom intact.
const WEIGHT_ADMIT_CAP = WEIGHT_SUM_CAP / 2 + 1e6;
const isWeightVector = (v: unknown): v is number[] =>
  isArrOf(v, isWeight) && (v as number[]).reduce((s, w) => s + Math.abs(w), 0) <= WEIGHT_ADMIT_CAP;
/** p39: the ADMISSION walk for tree-carrying commands (structure is isWorkspace's job —
 *  this only sums; a non-branch or malformed node is someone else's refusal). */
// seal p40 HIGH (measured): the p39 admission only walked the ROOT tree —
// layout.satellites[*].splitTree was judged by the SERVICE cap alone (no margin): a
// Σ=CAP-exact satellite install + ONE ordinary close-cell (the closeLeaf graft is not
// Σ-invariant, +2.44e-4 measured) served door-FALSE — hydration deadlock AND the detached
// window DESTROYED at the next boot repair (375 door-false states / 33 409 ordinary
// commands; root-path control: 0/46 620 from ADMIT_CAP). The p15 law: the admission is at
// least as wide as the refusal ON EVERY AXIS.
const layoutSumsAdmissible = (l: unknown): boolean => {
  if (!isObj(l)) return true;
  if (!treeSumsAdmissible(l['splitTree'])) return false;
  const sats = l['satellites'];
  if (!isObj(sats)) return true;
  for (const k of Object.keys(sats)) {
    const s = (sats as Record<string, unknown>)[k];
    if (isObj(s) && !treeSumsAdmissible(s['splitTree'])) return false;
  }
  return true;
};
const treeSumsAdmissible = (t: unknown): boolean => {
  if (!isObj(t)) return true;
  const stack: unknown[] = [(t as { root?: unknown })['root']];
  let visited = 0;
  while (stack.length > 0) {
    if (++visited > TREE_NODE_BUDGET) return false;
    const x = stack.pop();
    if (!isObj(x) || x['kind'] !== 'branch') continue;
    const children = x['children'];
    if (!Array.isArray(children)) continue;
    let wsum = 0;
    for (const c of children) {
      if (!isObj(c)) continue;
      const w = c['weight'];
      if (typeof w === 'number') wsum += Math.abs(w);
      stack.push(c['node']);
    }
    if (wsum > WEIGHT_ADMIT_CAP) return false;
  }
  return true;
};
/** [R39/R40/R41] LE juge unique d'un scalaire rev/ligne/seq/compteur venu du DISQUE ou du
 *  FIL : un uint SÛR. Né au R39 (deux portes divergeaient — snapshot isInteger vs record
 *  isSafeInteger : {rev:1e21} gelait le curseur et le writer écrivait ce que sa propre
 *  porte classerait pourri), déménagé ICI au R40 pour que le CLIENT le partage (la porte
 *  welcome disait encore isInteger — la même divergence, côté fil). [R41] F5 : le juge
 *  PRIMAL des shapes (isUint) re-formulait la même loi SANS isSafeInteger — un
 *  submit.seq/commit.rev à 2^53 traversait toutes les portes du fil et gelait le curseur
 *  client en silence (rev+1===rev : commits acceptés au même rev, zéro desync). isUint
 *  DEVIENT cet unique juge — l'alias rend la dérive impossible, pas seulement improbable. */
export const isDurableRev = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isUint = isDurableRev;                         // [R41] F5 : un seul juge, zéro re-formulation
const isNullOr = (x: unknown, f: (y: unknown) => boolean): boolean => x === null || f(x);
/** An OPTIONAL member: absent, or judged. Distinct from `isNullOr` on purpose — a nullable
 *  rider would give the same intent TWO wire spellings (absent and null), and the two would
 *  journal one gesture as two different byte strings. */
const isOptional = (x: unknown, f: (y: unknown) => boolean): boolean => x === undefined || f(x);
const isArrOf = (x: unknown, f: (y: unknown) => boolean): boolean => Array.isArray(x) && x.every(f);

/** Object.prototype member names — RESERVED: as entity ids they turn every
 *  `rec[id] === undefined` existence guard into a lie (absent-but-inherited). */
const RESERVED_IDS: ReadonlySet<string> = new Set(Object.getOwnPropertyNames(Object.prototype));
/** entity id (pane/cell/slot/workspace/tree ids): a string OUTSIDE the reserved set.
 *  EXPORTED (R29-F2, ruling owner 2026-07-26): the boot repair rescues ONLY door-safe ids —
 *  an id the door refuses is noise, never a pane (re-minting it re-poisons the lane). */
export const isSafeId = (x: unknown): x is string => typeof x === 'string' && !RESERVED_IDS.has(x);
/** window ctx ids — the S8 ACCORD (design S4-3, seal S4-2 p25): ONE predicate for every door
 *  of the ctxId namespace (detach-pane.toWindow · close-window.ctxId · satellites keys · the
 *  S4-3 URL parser's handoff), so the twins cannot drift apart. Measured before this: the
 *  command door accepted toWindow '' (the reducer applied it, lint was blind, hydration
 *  passed) while isClientHello refuses ctxId '' — a satellites[''] entry is a window NO
 *  client can ever adopt, and S4-3 is the slice whose URL (?handoff= empty) would mint
 *  exactly ''. 'root' is lens-RESERVED (a forged entry aliases the main window). NOTE:
 *  isClientHello stays a strict SUPERSET by design ('root' as a LIVE client identity is
 *  inert — no satellites['root'] can exist for it to alias — and tightening the hello could
 *  only refuse, never protect). */
export const isWindowCtxId = (x: unknown): x is string =>
  typeof x === 'string' && x.length > 0 && x !== 'root' && !RESERVED_IDS.has(x);
/** wire Records: a PLAIN object (an array is `typeof 'object'` too and its indices pass any
 *  key check — seal p7: `slots: [[entry]]` must refuse, the schema says Record), values
 *  validated AND keys kept outside the reserved set. */
const isRecordOf = (x: unknown, f: (y: unknown) => boolean): boolean =>
  isObj(x) && !Array.isArray(x) && Object.keys(x).every((k) => !RESERVED_IDS.has(k)) && Object.values(x).every(f);

const isRect = (x: unknown): boolean => isObj(x) && isNum(x['x']) && isNum(x['y']) && isNum(x['w']) && isNum(x['h']);
const isPaneRecord = (x: unknown): boolean =>
  isObj(x) && isStr(x['type']) && isStr(x['contentRef']) && isNullOr(x['linkGroup'], isStr) && isBool(x['alwaysSolid']);
const isSlotContribution = (x: unknown): boolean =>
  isObj(x) && isStr(x['uid']) && isStr(x['item']) && isNullOr(x['options'], (o) => isRecordOf(o, () => true));
export const isFloatPlacement = (x: unknown): boolean =>
  isObj(x) && isSafeId(x['id']) && isNum(x['x']) && isNum(x['y']) && isNum(x['w']) && isNum(x['h']) && isNum(x['z']) && isBool(x['pinned']);
const isSpatialAnchor = (x: unknown): boolean =>
  isObj(x) && ((x['kind'] === 'viewport' && isNum(x['cellFracX']) && isNum(x['cellFracY']))
    || (x['kind'] === 'chart' && isNum(x['bar']) && isNum(x['price'])));
/** Omit<SpatialPlacement,'id'> — the pose the lift/update commands carry. */
const isSpatialPose = (x: unknown): boolean =>
  isObj(x) && (x['anchorMode'] === 'viewport' || x['anchorMode'] === 'chart')
  && isNum(x['zNorm']) && isBool(x['billboard']) && isBool(x['keepAliveIfCulled']) && isSpatialAnchor(x['anchor']);
export const isSpatialPlacement = (x: unknown): boolean => isSpatialPose(x) && isSafeId((x as Record<string, unknown>)['id']);
export const isStashEntry = (x: unknown): boolean =>
  isObj(x) && isSafeId(x['id']) && isNullOr(x['lastRect'], isRect) && isNullOr(x['thumbRef'], isStr)
  && (x['lastCellByTemplate'] === undefined || isRecordOf(x['lastCellByTemplate'], isSafeId));
const isBranchPath = (x: unknown): boolean => isArrOf(x, isNum);

/** detach-pane's materialized origin (flat union — no recursion to bound). */
const isDetachedFrom = (x: unknown): boolean =>
  isObj(x) && (
    (x['kind'] === 'cell' && isSafeId(x['cellId']) && isUint(x['index']) && isBool(x['wasActive']))
    || (x['kind'] === 'float' && isRect(x['rect']) && isNum(x['z']) && isBool(x['pinned']))
    || (x['kind'] === 'spatial' && isSpatialPose(x['placement']))
  );

/** redock-pane's root arrival (float with array index, or targeted dock).
 *  THE INDEX IS A UINT, like isDetachedFrom's (seal p15): the door must be CLOSED UNDER
 *  INVERSION, because §13bis re-submits every inverse as an ORDINARY command over the same
 *  wire. redock's inverse is the ONLY one that materializes its `from` from the COMMAND
 *  (graved (g): « zéro lecture post-état ») instead of from the state, so a fractional index
 *  the loose twin accepted rode straight into `from.index` — which isDetachedFrom REFUSES.
 *  Measured: the forward passed the door, applied, linted clean, and its inverse was rejected
 *  as 'malformed' at the hub — a gesture that cannot be undone across the wire while the
 *  local model has already moved the entry to the redo lane. */
const isRedockTarget = (x: unknown): boolean =>
  isObj(x) && (
    (x['kind'] === 'float' && isRect(x['rect']) && isNum(x['z']) && isBool(x['pinned']) && isNullOr(x['index'], isUint))
    || (x['kind'] === 'cell' && isSafeId(x['toCellId']) && isNullOr(x['index'], isUint) && isBool(x['makeActive']))
  );

/** split-tree nodes — ONE iterative walk for BOTH doors (command and state), doubly
 *  bounded (seals S2-p7/p10/p12/p13): a NODE BUDGET (pops) + a FRONTIER bound (stack size).
 *  History: the command door once used a recursive DEPTH cap (32) while the state door
 *  walked iteratively — but the depth cap bounds DEPTH, never WORK under shared subtrees,
 *  so a forged shared-node diamond DAG carried by a `replace-layout`/`add-workspace`
 *  command exploded 2^height (seal p13 HIGH), wedging both the S2 client's commit door and
 *  the S1 hub's submit door. An explicit stack has NO recursion frame to blow, so the depth
 *  cap was pure liability: it ALSO wrongly refused a legitimately deep workspace an undo
 *  could replace-layout (seal p7). The budget/frontier bound the WORK on everything —
 *  cycles, diamonds, giants — and the pure reducer, which emits only O(#cells) real trees
 *  of any depth, always passes. The door must TERMINATE, never wedge, on every wire frame. */
const TREE_NODE_BUDGET = 100_000;
const isSplitNode = (root: unknown): boolean => {
  const stack: unknown[] = [root];
  let visited = 0;
  while (stack.length > 0) {
    if (++visited > TREE_NODE_BUDGET) return false;         // cycle / DAG blow-up / absurd size
    const x = stack.pop();
    if (!isObj(x)) return false;
    if (x['kind'] === 'leaf') {
      const group = x['group'];
      if (!(isSafeId(x['id']) && isObj(group) && isArrOf(group['members'], isSafeId) && isSafeId(group['active']))) return false;
      continue;
    }
    if (x['kind'] === 'branch') {
      const children = x['children'];
      if (!Array.isArray(children)) return false;
      let wsum = 0;                                // p38: the SUM law — see WEIGHT_SUM_CAP
      for (const c of children) {
        if (!isObj(c) || !isWeight(c['weight'])) return false;   // p37: MAGNITUDE-bounded — see isWeight
        wsum += Math.abs(c['weight'] as number);
        stack.push(c['node']);
      }
      if (wsum > WEIGHT_SUM_CAP) return false;     // p38: a branch sum past the cap is rot, never served
      if (stack.length > TREE_NODE_BUDGET) return false;     // a high-fanout cycle OOMs the frontier before the pop budget fires
      continue;
    }
    return false;
  }
  return true;
};
const isSplitTree = (x: unknown): boolean =>
  isObj(x) && (x['rootOrientation'] === 'row' || x['rootOrientation'] === 'column')
  && isSplitNode(x['root']);

/** SatelliteState (§13 S4-2): a detached window's own surface — splitTree null is LEGAL
 *  (floats-only window), contrary to the root.
 *  EXPORTED (R29-F2, ruling owner 2026-07-26): this IS the boot repair's keep-predicate —
 *  « THE REPAIR MUST BE AT LEAST AS WIDE AS THE DOOR'S REFUSAL » holds by construction when
 *  the repair and the door share ONE predicate (measured before: element rot in a kept entry
 *  was SERVED, every window refused hydration forever, and the state was a FIXED POINT of
 *  normalize — the p1c chain on the VALUE axis, 8 routes). */
export const isSatelliteState = (x: unknown): boolean =>
  isObj(x)
  && (x['splitTree'] === null || isSplitTree(x['splitTree']))
  && isArrOf(x['floats'], isFloatPlacement)
  && isArrOf(x['spatial'], isSpatialPlacement)
  && isNullOr(x['focused'], isSafeId);

/** the satellites record rider — absent ≡ {} (never written empty); every key must pass the
 *  ONE ctx-namespace gate (isWindowCtxId): '' is unadoptable by any hello (S8 accord), 'root'
 *  would alias the main window, reserved names poison existence guards. */
const isSatellites = (x: unknown): boolean =>
  x === undefined || (isRecordOf(x, isSatelliteState) && Object.keys(x as object).every(isWindowCtxId));

const isWorkspace = (x: unknown): boolean =>
  isObj(x)
  && isRecordOf(x['slots'], (v) => isArrOf(v, isSlotContribution))
  && (x['slotFlow'] === undefined || isRecordOf(x['slotFlow'], (v) => v === 'grow' || v === 'scroll'))
  && isRecordOf(x['panes'], isPaneRecord)
  && isArrOf(x['floats'], isFloatPlacement)
  && isArrOf(x['spatial'], isSpatialPlacement)
  && isSplitTree(x['splitTree'])
  && isNullOr(x['activeTemplateId'], isStr)
  && isArrOf(x['stash'], isStashEntry)
  && isNullOr(x['maximized'], isSafeId)
  && isNullOr(x['focused'], isSafeId)
  && isSatellites(x['satellites']);

/** batch nesting cap — a legitimate dispatch never nests deeper (the drop composer emits ≤ 2). */
const BATCH_DEPTH_CAP = 8;

/** per-kind payload doors — one entry per member of the CLOSED LayoutCommand union. */
const CMD_DOOR: Readonly<Record<string, (c: Record<string, unknown>, depth: number) => boolean>> = {
  'batch': (c, depth) => depth > 0 && isArrOf(c['commands'], (k) => shapedAt(k, depth - 1)),
  'split-with-pane': (c) => isSafeId(c['targetCellId'])
    && (c['direction'] === 'north' || c['direction'] === 'south' || c['direction'] === 'east' || c['direction'] === 'west')
    && isSafeId(c['newCellId']) && isSafeId(c['paneId']) && isNullOr(c['paneRecord'], isPaneRecord),
  'gutter-with-pane': (c) => isBranchPath(c['branchPath']) && isUint(c['index'])
    && isSafeId(c['newCellId']) && isSafeId(c['paneId']) && isNullOr(c['paneRecord'], isPaneRecord),
  'wrap-root-with-pane': (c) => (c['side'] === 'start' || c['side'] === 'end')
    && isSafeId(c['newCellId']) && isSafeId(c['paneId']) && isNullOr(c['paneRecord'], isPaneRecord),
  'dock-as-tab': (c) => isSafeId(c['paneId']) && isSafeId(c['toCellId']) && isNullOr(c['index'], isUint)
    && isBool(c['makeActive']) && isNullOr(c['paneRecord'], isPaneRecord),
  // §13 S4-4 (B) — the `home?` rider: the ARRIVAL SURFACE. ABSENT ≡ root (every pre-S4-4 frame
  // passes unchanged, byte parity mechanically); present ⇒ the SAME ctx-namespace gate the
  // window commands use (isWindowCtxId — non-empty, not 'root', outside the reserved set), so
  // an explicit 'root' is refused HERE as the reducer refuses it on local dispatch: one intent,
  // one encoding, one journal byte string. `isOptional` and not `isNullOr` — a `home: null`
  // would be a SECOND spelling of « root ».
  'float-pane': (c) => isSafeId(c['paneId']) && isRect(c['rect']) && isNum(c['z']) && isBool(c['pinned'])
    && isNullOr(c['paneRecord'], isPaneRecord) && isNullOr(c['index'], isUint) && isOptional(c['home'], isWindowCtxId),
  'lift-spatial': (c) => isSafeId(c['paneId']) && isSpatialPose(c['placement'])
    && isNullOr(c['paneRecord'], isPaneRecord) && isNullOr(c['index'], isUint) && isOptional(c['home'], isWindowCtxId),
  'stash-pane': (c) => isSafeId(c['paneId']) && isNullOr(c['lastRect'], isRect) && isNullOr(c['index'], isUint),
  // §13 S4-2 window commands. `toWindow`/`ctxId` go through the ONE ctx-namespace gate
  // (isWindowCtxId — the S8 accord: non-empty, not 'root', outside the reserved set).
  'detach-pane': (c) => isSafeId(c['paneId']) && isWindowCtxId(c['toWindow'])
    && isRect(c['rect']) && isNum(c['z']) && isNullOr(c['index'], isUint) && isDetachedFrom(c['from']),
  'redock-pane': (c) => isSafeId(c['paneId']) && isRedockTarget(c['to']),
  // §13 S4-4 (C) — la NAISSANCE de l'arbre d'une fenêtre : trois ids, aucune charge verbatim.
  'seed-window-cell': (c) => isWindowCtxId(c['toWindow']) && isSafeId(c['cellId']) && isSafeId(c['paneId']),
  'close-window': (c) => isWindowCtxId(c['ctxId'])
    && (c['panes'] === 'refloat' || c['panes'] === 'stash') && isSatelliteState(c['closed']),
  'close-pane': (c) => isSafeId(c['paneId']),
  'close-cell': (c) => isSafeId(c['cellId']),
  'move-tab': (c) => isSafeId(c['paneId']) && isSafeId(c['toCellId']) && isNullOr(c['index'], isUint) && isBool(c['makeActive']),
  'set-active-tab': (c) => isSafeId(c['cellId']) && isSafeId(c['paneId']),
  'move-float': (c) => isSafeId(c['paneId']) && isRect(c['rect']),
  'set-float-z': (c) => isSafeId(c['paneId']) && isNum(c['z']),
  'pin-float': (c) => isSafeId(c['paneId']) && isBool(c['pinned']),
  'update-spatial': (c) => isSafeId(c['paneId']) && isSpatialPose(c['placement']),
  // §13 S4-4 (D) — le rider `home` : QUEL arbre le branchPath positionnel parcourt.
  'sash': (c) => isBranchPath(c['branchPath']) && isNum(c['seam']) && isNum(c['deltaFraction']) && isOptional(c['home'], isWindowCtxId),
  'set-branch-weights': (c) => isBranchPath(c['branchPath']) && isWeightVector(c['weights']) && isOptional(c['home'], isWindowCtxId),   // p37+p38: the wire installs only CAP/2 — sum-invariant sash can never overflow the tree judge
  'set-pane-meta': (c) => isSafeId(c['paneId']) && isNullOr(c['linkGroup'], isStr) && isBool(c['alwaysSolid'])
    && (c['contentRef'] === undefined || isStr(c['contentRef'])),
  'set-maximized': (c) => isNullOr(c['paneId'], isSafeId),
  // §13 S4-4b — le rider `home` sur le focus : il ne PORTE que pour le CLEAR (`paneId: null`),
  // qui ne nomme aucun pane à router. `isOptional` et non `isNullOr`, comme ses frères (B)/(D) :
  // un `home: null` serait une seconde encodage de « la racine », donc deux chaînes d'octets pour
  // un même geste au journal.
  'set-focused': (c) => isNullOr(c['paneId'], isSafeId) && isOptional(c['home'], isWindowCtxId),
  'set-slot-entries': (c) => isSafeId(c['slotId']) && isArrOf(c['entries'], isSlotContribution),
  'set-slot-flow': (c) => isSafeId(c['slotId']) && (c['mode'] === null || c['mode'] === 'grow' || c['mode'] === 'scroll'),
  // workspace NAMES are array-values compared by === (never Record keys) — §14 allows any
  // string, so plain isStr: a user naming a workspace 'constructor' is legitimate (seal p4).
  'add-workspace': (c) => isStr(c['name']) && isWorkspace(c['layout']) && layoutSumsAdmissible(c['layout']) && isBool(c['makeActive']) && isNullOr(c['index'], isUint),   // p39+p40: 2nd install site — root AND satellites
  'remove-workspace': (c) => isStr(c['name']),
  'rename-workspace': (c) => isStr(c['from']) && isStr(c['to']),
  'switch-workspace': (c) => isStr(c['name']),
  'set-thumb': (c) => isStr(c['name']) && isNullOr(c['thumbRef'], isStr),
  'replace-layout': (c) => isWorkspace(c['layout']) && layoutSumsAdmissible(c['layout']),   // p39+p40: 3rd install site — the recorded UNDO, root AND satellites
};

const shapedAt = (x: unknown, depth: number): boolean => {
  if (!isObj(x) || !isStr(x['kind'])) return false;
  const scope = x['scope'];
  if (!isObj(scope) || typeof scope['structural'] !== 'boolean' || !isArrOf(scope['paneIds'], isSafeId)) return false;
  // hasOwn, NOT a bare index (seal p3 CRITICAL): an inherited kind ('constructor',
  // 'toString', 'valueOf', …) must refuse — the bare lookup resolves Object.prototype
  // members into truthy garbage or a bare-call throw.
  if (!Object.hasOwn(CMD_DOOR, x['kind'])) return false;
  return CMD_DOOR[x['kind']](x, depth);
};

/** TOTAL command validation at the wire (outer types + literal enums + closed kind set +
 *  prototype-proof lookups and ids). Semantics — ids exist, topology holds — stay
 *  tryApplyCommand's, backed by the hub's lint gate: one judge, no drift. */
export function isCommandShaped(x: unknown): x is LayoutCommand {
  return shapedAt(x, BATCH_DEPTH_CAP);
}

/** [R37] the REPLAY door's judge: is this kind a member of the CLOSED command union — does
 *  TODAY's reducer define an effect for it at all? The full wire shape (isCommandShaped)
 *  tightens across builds; the journal holds what PAST builds accepted, so replay doors on
 *  interpretability alone and lets tryApplyCommand's own totality (refuse, or the folds'
 *  throw-belt) judge the payload. Derived from CMD_DOOR — the same closed set, no drift.
 *  hasOwn: a kind named 'toString' must not answer for the prototype.
 *  [R38] RECURSIVE, because `batch` is the form the drop composer itself emits: judging only
 *  the TOP kind let `batch[ foreign-kind ]` read as interpretable — the batch arm recurses
 *  applyToWs, whose total `default:` REFUSES, so the fold saw a contiguous no-op and the
 *  healthy tail applied over an effect that never happened (measured: a state no build ever
 *  produced, then COMPACTED canonical — the p11 defect intact one nesting level down, both
 *  folds). A batch is ATOMIC: one uninterpretable member makes the whole record a hole.
 *  Depth-capped like the wire door — beyond the cap, uninterpretable by construction. */
export const isKnownCommandKind = (k: unknown): boolean => typeof k === 'string' && Object.hasOwn(CMD_DOOR, k);

export const isInterpretableCommand = (x: unknown, depth: number = BATCH_DEPTH_CAP): boolean => {
  if (!isObj(x) || !isKnownCommandKind(x['kind'])) return false;
  if (x['kind'] !== 'batch') return true;
  if (depth <= 0) return false;
  const members = x['commands'];
  return Array.isArray(members) && members.every((m) => isInterpretableCommand(m, depth - 1));
};

/** LayoutState at the wire (S2 rider, sealed under the S2 passes): the CLIENT-side twin of
 *  the command door — welcome.state must be shape-true before it becomes canonical (the
 *  reducer's exhaustiveness default would otherwise let garbage BECOME the rendered state,
 *  and hydration is the one moment state crosses the wire). Same judge, same depth. */
export function isLayoutStateShaped(x: unknown): x is LayoutState {
  return isObj(x) && isUint(x['version']) && isStr(x['activeWorkspace'])
    && isArrOf(x['workspaces'], (w) => isObj(w) && isStr(w['name']) && isNullOr(w['thumbRef'], isStr) && isWorkspace(w['layout']));
}

export function isClientHello(x: unknown): x is ClientHello {
  return isObj(x) && x['t'] === 'hello'
    && isUint(x['v'])
    // isSafeId, not bare isStr (seal presence-p1 MED): ctxId flows into the roster whose
    // CLIENT door requires isSafeId — an inherited-name ctxId ('toString', '__proto__', …)
    // accepted here would poison every roster frame into a global silent drop. Twin doors
    // must agree; the ingress is where a reserved id dies.
    && isSafeId(x['ctxId']) && x['ctxId'].length > 0
    && isUint(x['buildSeq'])
    && isStr(x['buildId'])
    && isUint(x['lastSeenRev']);
}

export function isClientSubmit(x: unknown): x is ClientSubmit {
  return isObj(x) && x['t'] === 'submit' && isUint(x['seq']) && isCommandShaped(x['cmd']);
}

export function isClientPresence(x: unknown): x is ClientPresence {
  return isObj(x) && x['t'] === 'presence' && isBool(x['visible']);
}

export function isClientMsg(x: unknown): x is ClientMsg {
  // The arm list is HAND-DERIVED from the union — the exact drift that silently dropped
  // 'leader-claim' (latent S4-1 №2, paid S4-3). CLIENT_MSG_COVERAGE in the api-check is the
  // compile-time twin: extending ClientMsg breaks the build next to this door.
  return isClientHello(x) || isClientSubmit(x) || isClientPresence(x) || isClientLeaderClaim(x);
}

/** Roster door (S3 rider — client-side twin discipline, memory checklist §7): bounded array,
 *  prototype-safe ctx ids, strict booleans. Extra fields ride (structural), garbage refuses.
 *  S4-1 : `leader` — absent (hub down-level) / null / safe id passent ; le reste refuse. */
export function isHubRoster(x: unknown): x is HubRoster {
  if (!isObj(x) || x['t'] !== 'roster') return false;
  const wins = x['wins'];
  if (!Array.isArray(wins) || wins.length > ROSTER_CAP) return false;
  for (const w of wins) {
    if (!isObj(w) || !isSafeId(w['ctxId']) || !isBool(w['visible'])) return false;
  }
  const leader = x['leader'];
  if (leader !== undefined && leader !== null && !isSafeId(leader)) return false;
  return true;
}

/** S4-1 door : un claim est la frame nue {t} — l'identité est celle du port helloed. */
export function isClientLeaderClaim(x: unknown): x is ClientLeaderClaim {
  return isObj(x) && x['t'] === 'leader-claim';
}
