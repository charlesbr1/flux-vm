// src/layout/app-descriptor.ts — the AppDescriptor contract + the headless TEA fold (F5 · T1).
//
// The fourth foundation contract (DESIGN-foundation.md L155-156 · DESIGN-flux-app-plane §1):
// an app = `{ id, capabilities, init, update, view, subs, contributes? }` — NO base class
// (sibling of the other contract registries). The native-TS strict surface the Flux `app`
// block's descriptor converges on (the flux AST/kinds already exist — src/flux/lang/ast.ts;
// F5 builds the RUNTIME contract + fold, never the grammar).
//
// The TEA laws this module pins (§1-§2):
//  · `update(model, msg) → { model, cmds }` is PURE (no clock, no rand, no DOM, no live
//    series — the ambient enters BY `msg` via a Sub), TOTAL and DETERMINISTIC; the result is
//    the NAMED record `UpdateResult` — never a positional tuple (api-check-pinned).
//  · `cmds` is an ORDERED list of INERT effect descriptors — data, not actions. An async
//    effect WITH a result re-enters as a `msg` through the completion constructor the Cmd
//    CARRIES (`done`), so the `[msg]` journal stays the single source of truth (replay-exact:
//    `fold(init, [msg])` reconstructs the Model bit-for-bit). A result-bearing Cmd also
//    carries an app-supplied correlation EPOCH the host re-echoes verbatim — the arm compares
//    it to `ui.epoch` and drops a stale completion (§2 annulation).
//  · Cmd/Sub are CLOSED catalogues (discriminated unions — growth is a deliberate contract
//    edit, mirroring the flux-plane's closed sets; `{kind:'none'}` is the NoSub idiom that
//    keeps a conditional subscription well-typed).
//  · The Model partitions `doc` (business state, versioned by the journal/undo) from `ui`
//    (selection/draft/in-flight epochs — NEVER enters history): the partition is the sample
//    convention the 4-grain suite exercises; the slotmap (slotmap.ts) is the bounded
//    collection pattern for both.
//
// In F5: the contract types + the PURE fold (`foldApp`) + the step helper — the headless
// harness the 4-grain tests run on (step · trace · view · property, §2 L106-112: “0 new
// sort, 0 new firewall, 0 new mechanism” — a trace of `msg` IS the mock). DEFERRED: the
// capability MONITOR runtime (default-deny + host effect handlers), the live Sub drivers,
// journal time-travel/checkpoints/migrate, and the flux-layout-bridge (P-flux).

import type { VNode } from './vnode.ts';
import type { SlotId, ContributionKind } from './slots.ts';

/** A requested capability — `namespace:verb` (default-deny; the monitor lands at P-flux). */
export type CapRef = `${string}:${string}`;

/** `init` params — serializable scalars (the host-supplied launch record). */
export type AppParams = Readonly<Record<string, number | string | boolean>>;

// ── Cmd — outgoing effects as INERT data (closed catalogue) ───────────────────────────────────

/** A correlation epoch (a scalar off the `ui` sub-record — §2: re-echoed verbatim by the host). */
export type CmdEpoch = number | string;

export type Cmd<Msg> =
  /** re-enter `msg` after `ms` (the host owns the clock — update never reads one). */
  | { readonly kind: 'after'; readonly ms: number; readonly msg: Msg }
  /** fire-and-forget native feature (sfx / mascot / vibrate…) — a NAME + data, never a handle. */
  | { readonly kind: 'host-effect'; readonly name: string; readonly payload?: unknown }
  /** persist `payload` under `key`; the host applies `done(epoch, ok)` — epoch re-echoed. */
  | { readonly kind: 'persist-save'; readonly key: string; readonly payload: unknown; readonly epoch: CmdEpoch; readonly done: (epoch: CmdEpoch, ok: boolean) => Msg }
  /** load `key`; the host applies `done(epoch, payload)` (null payload = nothing stored). */
  | { readonly kind: 'persist-load'; readonly key: string; readonly epoch: CmdEpoch; readonly done: (epoch: CmdEpoch, payload: unknown) => Msg }
  /** host-journal time-travel (§2 first named exception — the host truncates + re-folds). */
  | { readonly kind: 'journal'; readonly action: 'undo-to-mark' | 'redo-to-mark' | 'jump-to-mark'; readonly mark?: number };

export const CMD_KINDS = Object.freeze(['after', 'host-effect', 'persist-save', 'persist-load', 'journal'] as const);
export type CmdKind = (typeof CMD_KINDS)[number];

// ── Sub — declarative inputs (closed catalogue; the ambient enters by the front door) ────────

export type Sub<Msg> =
  | { readonly kind: 'tick'; readonly everyMs: number; readonly make: (t: number) => Msg }
  | { readonly kind: 'frame'; readonly make: (t: number) => Msg }
  | { readonly kind: 'chart-click'; readonly make: (bar: number, price: number) => Msg }
  | { readonly kind: 'hover'; readonly make: (bar: number, price: number) => Msg }
  /** APP reads ANALYSE — read-only, the §5 firewall's one sanctioned direction. */
  | { readonly kind: 'series'; readonly key: string; readonly make: (values: readonly number[]) => Msg }
  /** SEEDED randomness (anti-cheat: the seed is data, the PRNG is host-pinned). */
  | { readonly kind: 'rand'; readonly seed: number; readonly make: (value: number) => Msg }
  /** a heavy host-precomputed outcome pushed as a msg (the §6 voie (ii) — kernels stay native). */
  | { readonly kind: 'reveal'; readonly make: (outcome: unknown) => Msg }
  /** NoSub — “no subscription this frame”: keeps `cond ? sub : NONE` well-typed. */
  | { readonly kind: 'none' };

export const SUB_KINDS = Object.freeze(['tick', 'frame', 'chart-click', 'hover', 'series', 'rand', 'reveal', 'none'] as const);
export type SubKind = (typeof SUB_KINDS)[number];

/** The NoSub singleton. */
export const NO_SUB: Sub<never> = Object.freeze({ kind: 'none' } as const);

// ── The descriptor ────────────────────────────────────────────────────────────────────────────

/** `update`'s NAMED result record — never a positional tuple (§1 pt 2, api-check-pinned). */
export interface UpdateResult<Model, Msg> {
  readonly model: Model;
  readonly cmds: readonly Cmd<Msg>[];
}

/** A manifest row: which region this app contributes to (realized through the WS-4a slot API). */
export interface ContributesSpec {
  readonly slot: SlotId;
  readonly kind: ContributionKind;
}

/**
 * The app contract (§1). `Model` is the app's bounded state record (doc/ui partition by
 * convention); `Msg` its closed message union. The display TITLE is host-held (never
 * authored here — like the manifest).
 */
export interface AppDescriptor<Model, Msg, P extends AppParams = AppParams> {
  readonly id: string;
  readonly capabilities: readonly CapRef[];
  /** the initial Model — pure. */
  init(params: P): Model;
  /** the reducer — PURE + TOTAL + DETERMINISTIC; see the module header laws. */
  update(model: Model, msg: Msg): UpdateResult<Model, Msg>;
  /** the declarative view — a UiTree (WS-2 vnodes), null = renders nothing. NEVER raw DOM. */
  view(model: Model): VNode | null;
  /** declarative inputs, recomputed per Model (Elm-style). */
  subs(model: Model): readonly Sub<Msg>[];
  readonly contributes?: readonly ContributesSpec[];
}

// ── The headless fold (the replay/test harness — grains (i)/(ii)/(iv)) ───────────────────────

/**
 * Step an app once — grain (i)'s subject. Named for symmetry with foldApp; the `cmds` in the
 * result are INERT data (asserting them requires NO mock — the descriptor IS the assertion).
 */
export function stepApp<Model, Msg, P extends AppParams>(desc: AppDescriptor<Model, Msg, P>, model: Model, msg: Msg): UpdateResult<Model, Msg> {
  return desc.update(model, msg);
}

/**
 * The PURE fold `(init, [msg]) → Model` — the replay harness IS the test harness (grain (ii):
 * the journal reifies every event as a `msg`, so a literal `[msg]` is the complete, typed
 * “mock”). Cmds are LOGGED, never executed (inert by construction — the host's effect loop is
 * the deferred P-flux shell). `onModel` lets grain (iv) assert a pure invariant on EVERY
 * intermediate Model (a shrunk counterexample is a trace-golden).
 */
export function foldApp<Model, Msg, P extends AppParams>(
  desc: AppDescriptor<Model, Msg, P>,
  params: P,
  msgs: readonly Msg[],
  onModel?: (model: Model, index: number) => void,
): { model: Model; cmdLog: readonly (readonly Cmd<Msg>[])[] } {
  let model = desc.init(params);
  if (onModel) onModel(model, -1);
  const cmdLog: (readonly Cmd<Msg>[])[] = [];
  msgs.forEach((msg, i) => {
    const r = desc.update(model, msg);
    model = r.model;
    cmdLog.push(r.cmds);
    if (onModel) onModel(model, i);
  });
  return { model, cmdLog };
}
