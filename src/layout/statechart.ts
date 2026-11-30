// src/layout/statechart.ts — the typed, table-pure statechart (P-LM wave 1 · T1).
//
// DESIGN-liquid-layout-engine §2bis: the house statechart the three LM machines run on (Matter
// per pane, Gesture global; the layout itself is a STORE, never a machine). Zero dependencies,
// FLAT machines only (`is()` is plain equality — no matches(path), no hierarchy, no history),
// and NO snapshot()/restore(): machine state is REBUILT from the store placement at hydration
// (`initialMatterState(placement)`, matter-state.ts) — the older handoff §3.1 shape that listed
// snapshot/restore is superseded by the 2026-07-06 spec rewrite, same precedence rule port.ts
// pins. Effects are DECLARED here (entry/exit data on states) and EXECUTED by effect-runtime.ts
// through the `executor` seam — this module never touches a DOM, a clock or a rAF.
//
// Semantics this module pins (SCXML run-to-completion, written down):
//  · RTC FIFO: a send() during a transition (from the executor — the zero-duration « Calme »
//    settle is the COMMON case — or from a subscriber) is queued and drained before control
//    returns; subscribers are notified AFTER the queue empties, once per change, with the FINAL
//    (state, context) — never an intermediate. Subscribers are pure VIEWS: a net-zero drain
//    (ends on the exact (state, context) last notified) does not notify at all; observing the
//    transitions themselves is the executor seam's job. A notification-time send() re-enters
//    the same drain and re-notifies. MAX_STEPS guards the drain against event feedback loops
//    (throw, never a hung tab).
//  · Every state carries an EXPLICIT wildcard '*' line — no implicit drop, ever. An event with
//    an exact line resolves THERE (an exact 'ignore' does NOT fall through to '*'); the
//    wildcard only catches event types the state does not name. `can(event)` is false on any
//    'ignore' resolution and on a failed guard — the chrome greys affordances off it (§2bis).
//  · A guard (`cond`) failing means the event is NOT taken this pass — no fallthrough chain
//    (a table wanting alternatives uses distinct events; guarded chains are complexity the
//    LM's machines never needed).
//  · Self-target = INTERNAL by default (assign runs, context may change, NO exit/entry, the
//    executor is not called — resource continuity §2bis is the point); `reenter: true` opts
//    into a full external self-transition (exit + entry re-fire).
//  · DYNAMIC targets: a line may compute its target (`targetOf`) but MUST declare the closed
//    `targets` list — the lint keeps reachability honest and the runtime throws on a resolution
//    outside the declaration. Needed where one event lands on a placement-dependent rest state
//    (matter's « settle immédiat » eviction); everything else stays static.
//  · The INITIAL entry step fires during createMachine ({kind:'initial'}, no event) — a settled
//    initial state declares no effects, so the rest state costs nothing (I-LM3). An executor
//    that forwards synchronous completions must buffer until its service binding is set
//    (effect-runtime does).
//  · A throwing guard/assign/targetOf/executor propagates to the send() caller: the queued
//    tail is SHED, the machine keeps its last COMMITTED (state, context), and stays usable —
//    the context-bus throw contract, mirrored.
//
// Table lints (data checks, run at createMachine — a table bug is a build bug, fail loud):
// wildcard present per state · every event named in ≥1 non-wildcard line somewhere (an explicit
// per-event 'ignore' IS a deliberate mention) · no unknown event keys / targets / guards ·
// dynamic lines declare ≥1 known target · requires has keys and its onViolate is actually
// handled by the state · every state reachable from initial · '*' is a reserved event type.
// Compile-time: `states` is TOTAL over S (adding a state forces its line), `events` is TOTAL
// over E['type'] (adding an event forces its catalogue row), assign/guard payloads narrow per
// event key — pinned in statechart.api-check.ts.

import type { ContextSnapshot } from './context-bus.ts';

// ── Events, effects, guards ───────────────────────────────────────────────────────────────────

/** A machine event: a discriminated union on `type`. Payloads ride the event value. */
export interface MachineEvent { readonly type: string }

/** A named, PURE guard — reads the transient machine context and the ambient snapshot. */
export type Guard<E extends MachineEvent, C> = (ctx: Readonly<C>, ev: E, ambient: ContextSnapshot) => boolean;

// ── Transition lines (the table is DATA) ──────────────────────────────────────────────────────

/** A static-target transition line. The `never` fields make the Static/Dynamic union
 *  EXCLUSIVE (§2bis « union discriminée au centre ») — a line mixing `target` with
 *  `targetOf`/`targets` would silently dead-code the resolver otherwise. */
export interface StaticTransition<S extends string, Ev extends MachineEvent, C> {
  readonly target: S;
  readonly targetOf?: never;
  readonly targets?: never;
  /** named guard (lintable data); a failing guard means « not taken », never a fallthrough. */
  readonly cond?: string;
  /** pure transient-context update (§2bis: interaction transients ONLY live here). */
  readonly assign?: (ctx: Readonly<C>, ev: Ev) => C;
  /** self-target only: force a full external transition (exit + entry re-fire). */
  readonly reenter?: boolean;
}

/** A dynamic-target line: computes the target among a DECLARED closed list (lint-honest). */
export interface DynamicTransition<S extends string, Ev extends MachineEvent, C> {
  readonly targetOf: (ctx: Readonly<C>, ev: Ev) => S;
  /** the closed target set — resolution outside it is a deterministic throw. */
  readonly targets: readonly S[];
  readonly target?: never;
  readonly cond?: string;
  readonly assign?: (ctx: Readonly<C>, ev: Ev) => C;
  readonly reenter?: boolean;
}

export type TransitionLine<S extends string, Ev extends MachineEvent, C> =
  | StaticTransition<S, Ev, C>
  | DynamicTransition<S, Ev, C>
  | 'ignore';

/**
 * The per-state event table: optional exact lines (payload-NARROWED per event key) + the
 * REQUIRED explicit wildcard. '*' is a reserved event type (linted).
 */
export type TransitionTable<S extends string, E extends MachineEvent, C> =
  { readonly [K in E['type']]?: TransitionLine<S, Extract<E, { type: K }>, C> } &
  { readonly '*': TransitionLine<S, E, C> };

// ── States & machine definition ───────────────────────────────────────────────────────────────

/**
 * A reactive-guard declaration (§2bis « guards réactifs + éviction »): while IN this state the
 * effect-runtime subscribes `keys` on the context-bus, evaluates `pred` at entry AND on every
 * key change, and auto-sends `onViolate` when it turns false. A rest state declares none —
 * zero cost at rest.
 */
export interface RequiresDecl<E extends MachineEvent> {
  readonly keys: readonly string[];
  readonly pred: (ambient: ContextSnapshot) => boolean;
  readonly onViolate: E;
}

export interface StateDef<S extends string, E extends MachineEvent, C, Fx> {
  readonly on: TransitionTable<S, E, C>;
  /** effect DECLARATIONS armed at entry (executed by effect-runtime, abortable per entry). */
  readonly entry?: readonly Fx[];
  /** effect declarations run at exit (synchronous teardown; the entry abort is the runtime's). */
  readonly exit?: readonly Fx[];
  readonly requires?: RequiresDecl<E>;
}

export interface MachineDef<S extends string, E extends MachineEvent, C, Fx> {
  readonly id: string;
  readonly initial: S;
  /** the transient-interaction context seed (§2bis: DURABLE→store, AMBIENT→bus, never here). */
  readonly context: C;
  /** TOTAL over S — adding a state forces its table row at compile time. */
  readonly states: { readonly [K in S]: StateDef<S, E, C, Fx> };
  /** named pure guards, referenced by `cond` (the table stays serializable data). */
  readonly guards?: Readonly<Record<string, Guard<E, C>>>;
  /** the event catalogue — TOTAL over E['type']: the lint's runtime view of the erased union. */
  readonly events: { readonly [K in E['type']]: true };
}

// ── The executor seam (effect-runtime consumes this) ──────────────────────────────────────────

/** One committed transition, in drain order. Internal self-transitions never reach it. */
export interface TransitionStep<S extends string, E extends MachineEvent, Fx> {
  readonly from: S;
  readonly to: S;
  /** null on the initial entry step. */
  readonly event: E | null;
  readonly exit: readonly Fx[];
  readonly entry: readonly Fx[];
  readonly kind: 'initial' | 'external';
}

export interface MachineIO<S extends string, E extends MachineEvent, C, Fx> {
  /** ambient snapshot provider for guards + can() — defaults to the empty snapshot. */
  readonly ambient?: () => ContextSnapshot;
  /** called IN ORDER during the RTC drain, once per committed external transition. */
  readonly executor?: (step: TransitionStep<S, E, Fx>) => void;
}

// ── Service ───────────────────────────────────────────────────────────────────────────────────

export interface MachineService<S extends string, E extends MachineEvent, C> {
  readonly id: string;
  state(): S;
  context(): Readonly<C>;
  send(ev: E): void;
  /** would `ev` be taken right now? false on ignore lines and failed guards (§2bis affordances). */
  can(ev: E): boolean;
  /** flat equality — the machines are flat by design. */
  is(s: S): boolean;
  /** notified once per drain with the FINAL (state, context); only on actual change. */
  subscribe(cb: (state: S, context: Readonly<C>) => void): () => void;
}

/** Exhaustiveness helper for reducers over machine states/events (§2bis). */
export function assertNever(x: never): never {
  throw new Error(`assertNever: unexpected value ${String(x)}`);
}

// ── Lint (data checks over the table — run at createMachine, callable standalone in tests) ────

// The lint walks the def as plain data; the one widening view (same class as the reconciler's
// table access) keeps the generic surface strict while the walk stays untyped-by-choice.
interface AnyLine { readonly target?: string; readonly targetOf?: unknown; readonly targets?: readonly string[]; readonly cond?: string }
interface AnyState {
  readonly on: Readonly<Record<string, AnyLine | 'ignore' | undefined>>;
  readonly requires?: { readonly keys: readonly string[]; readonly onViolate: MachineEvent };
}
interface AnyDef {
  readonly id: string;
  readonly initial: string;
  readonly states: Readonly<Record<string, AnyState>>;
  readonly guards?: Readonly<Record<string, unknown>>;
  readonly events: Readonly<Record<string, true>>;
}

/** Lint the table as data. Returns violations (empty = clean); createMachine throws on any. */
export function lintMachine<S extends string, E extends MachineEvent, C, Fx>(def: MachineDef<S, E, C, Fx>): string[] {
  const d = def as unknown as AnyDef;
  const out: string[] = [];
  const stateIds = Object.keys(d.states);
  const eventTypes = Object.keys(d.events);

  if (eventTypes.includes('*')) out.push(`event type '*' is reserved for the wildcard line`);
  if (!stateIds.includes(d.initial)) out.push(`initial state '${d.initial}' is not in states`);

  const mentioned = new Set<string>();
  for (const sid of stateIds) {
    const sd = d.states[sid];
    if (sd.on['*'] === undefined) out.push(`state '${sid}' is missing its explicit wildcard '*' line`);
    for (const [key, line] of Object.entries(sd.on)) {
      if (key !== '*') {
        if (!eventTypes.includes(key)) out.push(`state '${sid}' handles unknown event '${key}' (not in the events catalogue)`);
        // An `EVENT: undefined` key compiles (optional mapped prop) but is NOT a mention — it
        // is the residue of a conditional line, i.e. exactly the implicit drop the rule exists
        // to forbid. Flag it on its own AND keep it out of the coverage rule.
        if (line !== undefined) mentioned.add(key);
        else out.push(`state '${sid}' → '${key}': line is undefined — remove the key or write an explicit 'ignore'`);
      }
      if (line === undefined || line === 'ignore') continue;
      // MIRROR the runtime discriminant (isDynamicLine: targetOf wins) — a lint that classified
      // by `target` would validate a mixed line as static and never check the `targets` the
      // runtime actually navigates by. Mixing is inexpressible in typed .ts (never fields);
      // dynamically-built tables are exactly what this data lint exists to guard.
      if (line.targetOf !== undefined) {
        if (line.target !== undefined) out.push(`state '${sid}' → '${key}': line mixes 'target' with 'targetOf' — the union is exclusive`);
        const targets = line.targets ?? [];
        if (targets.length === 0) out.push(`state '${sid}' → '${key}': dynamic line declares no targets`);
        for (const t of targets) if (!stateIds.includes(t)) out.push(`state '${sid}' → '${key}': unknown declared target '${t}'`);
      } else if (line.target !== undefined) {
        if (!stateIds.includes(line.target)) out.push(`state '${sid}' → '${key}': unknown target '${line.target}'`);
      } else {
        out.push(`state '${sid}' → '${key}': line has neither 'target' nor 'targetOf'`);
      }
      if (line.cond !== undefined && (d.guards === undefined || !(line.cond in d.guards))) {
        out.push(`state '${sid}' → '${key}': unknown guard '${line.cond}'`);
      }
    }
    const req = sd.requires;
    if (req) {
      if (req.keys.length === 0) out.push(`state '${sid}': requires with empty keys never re-evaluates`);
      if (!eventTypes.includes(req.onViolate.type)) {
        out.push(`state '${sid}': onViolate '${req.onViolate.type}' is not in the events catalogue`);
      } else {
        const line = sd.on[req.onViolate.type] ?? sd.on['*'];
        if (line === undefined || line === 'ignore') {
          out.push(`state '${sid}': onViolate '${req.onViolate.type}' is ignored by this state — the eviction would do nothing`);
        }
      }
    }
  }
  for (const evType of eventTypes) {
    if (!mentioned.has(evType)) out.push(`event '${evType}' never appears in a non-wildcard line (name it, even as an explicit 'ignore')`);
  }

  // Reachability from initial (dynamic lines contribute their DECLARED targets).
  const reachable = new Set<string>([d.initial]);
  const frontier = [d.initial];
  while (frontier.length > 0) {
    const sid = frontier.pop();
    if (sid === undefined) break;
    const sd = d.states[sid];
    if (sd === undefined) continue;
    for (const line of Object.values(sd.on)) {
      if (line === undefined || line === 'ignore') continue;
      // Same discriminant as the runtime: a dynamic line contributes its DECLARED targets.
      const targets = line.targetOf !== undefined ? (line.targets ?? [])
        : line.target !== undefined ? [line.target] : [];
      for (const t of targets) {
        if (!reachable.has(t)) { reachable.add(t); frontier.push(t); }
      }
    }
  }
  for (const sid of stateIds) {
    if (!reachable.has(sid)) out.push(`state '${sid}' is unreachable from initial '${d.initial}'`);
  }
  return out;
}

// ── The engine ────────────────────────────────────────────────────────────────────────────────

const EMPTY_SNAPSHOT: ContextSnapshot = Object.freeze({});
const EMPTY_FX: readonly never[] = Object.freeze([]);

// The union is EXCLUSIVE at the type level (never fields); this runtime discriminant mirrors
// it — presence of `targetOf` IS the dynamic arm (the `never` typing makes mixing inexpressible).
function isDynamicLine<S extends string, E extends MachineEvent, C>(
  l: StaticTransition<S, E, C> | DynamicTransition<S, E, C>,
): l is DynamicTransition<S, E, C> {
  return (l as { targetOf?: unknown }).targetOf !== undefined;
}

// A drain longer than this is an event feedback loop, not a cascade — throw, never hang.
const MAX_STEPS = 10_000;

/** Create a machine service. Lints the table (throws on violations), fires the initial entry
 *  step through the executor, then runs sends through the RTC drain (see the header). */
export function createMachine<S extends string, E extends MachineEvent, C, Fx>(
  def: MachineDef<S, E, C, Fx>,
  io: MachineIO<S, E, C, Fx> = {},
): MachineService<S, E, C> {
  const violations = lintMachine(def);
  if (violations.length > 0) {
    throw new Error(`statechart(${def.id}): invalid table —\n  ${violations.join('\n  ')}`);
  }
  const ambient = io.ambient ?? ((): ContextSnapshot => EMPTY_SNAPSHOT);

  let state: S = def.initial;
  let context: C = def.context;
  const subs = new Set<(s: S, c: Readonly<C>) => void>();
  const queue: E[] = [];
  let cursor = 0;
  let draining = false;
  let lastNotifiedState: S = state;
  let lastNotifiedContext: C = context;

  // The table is DATA keyed by event-type strings; indexing a mapped type by a runtime string
  // needs this one widening view (the lint + compile totality keep it honest).
  const lineFor = (sd: StateDef<S, E, C, Fx>, evType: string): TransitionLine<S, E, C> => {
    const exact = (sd.on as Readonly<Record<string, TransitionLine<S, E, C> | undefined>>)[evType];
    return exact ?? sd.on['*'];
  };

  const guardPasses = (line: StaticTransition<S, E, C> | DynamicTransition<S, E, C>, ev: E): boolean => {
    if (line.cond === undefined) return true;
    const guard = def.guards?.[line.cond];
    return guard !== undefined && guard(context, ev, ambient());
  };

  /** Apply one event; returns true when a transition (external OR internal) was taken. */
  const processEvent = (ev: E): boolean => {
    const line = lineFor(def.states[state], ev.type);
    if (line === 'ignore') return false;
    if (!guardPasses(line, ev)) return false;

    let target: S;
    if (isDynamicLine(line)) {
      target = line.targetOf(context, ev);
      if (!line.targets.includes(target)) {
        throw new Error(`statechart(${def.id}): targetOf resolved '${target}' outside the declared targets of state '${state}'`);
      }
    } else {
      target = line.target;
    }
    const nextContext = line.assign ? line.assign(context, ev) : context;

    if (target === state && line.reenter !== true) {
      context = nextContext;                       // INTERNAL: no exit/entry, no executor
      return true;
    }
    const from = state;
    context = nextContext;                         // commit BEFORE the executor (entry effects
    state = target;                                // read the fresh state/context)
    io.executor?.({
      from, to: target, event: ev,
      exit: def.states[from].exit ?? EMPTY_FX,
      entry: def.states[target].entry ?? EMPTY_FX,
      kind: 'external',
    });
    return true;
  };

  const notifyIfChanged = (): boolean => {
    if (state === lastNotifiedState && Object.is(context, lastNotifiedContext)) return false;
    lastNotifiedState = state;
    lastNotifiedContext = context;
    const s = state;
    const c = context;
    for (const cb of [...subs]) cb(s, c);
    return true;
  };

  const drain = (): void => {
    draining = true;
    let steps = 0;
    try {
      for (;;) {
        while (cursor < queue.length) {
          if (++steps > MAX_STEPS) throw new Error(`statechart(${def.id}): RTC drain exceeded ${MAX_STEPS} steps — event feedback loop`);
          const ev = queue[cursor];
          cursor += 1;
          processEvent(ev);
        }
        if (!notifyIfChanged()) break;             // quiescent: nothing changed since last notify
        if (cursor >= queue.length) break;         // notified; subscribers queued nothing
      }
    } finally {
      queue.length = 0;                            // on throw: shed the tail, keep the committed state
      cursor = 0;
      draining = false;
    }
  };

  // The initial entry step (§2bis: a settled initial state declares no effects ⇒ 0 cost).
  io.executor?.({
    from: def.initial, to: def.initial, event: null,
    exit: EMPTY_FX,
    entry: def.states[def.initial].entry ?? EMPTY_FX,
    kind: 'initial',
  });

  return {
    id: def.id,
    state: () => state,
    context: () => context,
    is: (s) => state === s,
    send(ev) {
      queue.push(ev);
      if (!draining) drain();
    },
    can(ev) {
      const line = lineFor(def.states[state], ev.type);
      if (line === 'ignore') return false;
      return guardPasses(line, ev);
    },
    subscribe(cb) {
      subs.add(cb);
      return () => { subs.delete(cb); };
    },
  };
}
