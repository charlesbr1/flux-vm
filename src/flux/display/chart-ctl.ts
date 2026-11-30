// src/flux/display/chart-ctl.ts — ⑦(1b) `chart:ctl`: the WRITE capability of `chartView`,
// dispatched against the DERIVED door vocabulary.
//
// ── WHAT AN AUTHOR WRITES ────────────────────────────────────────────────────────────────────
//
//     update(m, msg) = match msg {
//       Loaded(pts) -> { model: m, cmds: [ Chart(SetDataLabels(points: pts, opts: { sizePx: 11 })) ] }
//       ZoomIn      -> { model: m, cmds: [ Chart(SetVisibleRange(start: 0, end: 240)) ] }
//       Pick(a)     -> { model: m, cmds: [ Chart(SetAsset(asset: a)) ] }
//       Live(bar)   -> { model: m, cmds: [ Chart(AppendBars([bar])) ] }
//       Oops        -> { model: m, cmds: [ Chart(Undo) ] }
//     }
//
// ── WHY `Chart(…)` AND NOT `SetChart(…)` ─────────────────────────────────────────────────────
//
// The sealed sibling settles it: `Journal(UndoToMark | RedoToMark | JumpToMark)` — a BARE SUBSYSTEM
// NOUN, with the verb in the constructor it carries. Not `SetJournal`. Measured against the actual
// surface, `SetChart` was wrong for 22 of the 45 write doors: `SetChart(Undo)`,
// `SetChart(FitContent)`, `SetChart(AppendBars(…))`, `SetChart(Destroy)` — "set chart undo" is not
// a sentence. A noun envelope is right for all 45 because it makes no claim about the verb.
//
// It also removes a rule. Under `SetChart`, `SetChart(SetDataLabels(…))` stuttered, so an earlier
// pass stripped the leading `set` from every constructor — fixing the stutter by inventing a
// mapping an author had to learn and a generator had to maintain. With a noun envelope the
// constructor is the DOOR NAME, verbatim: `Chart(SetDataLabels(…))`. Nothing renamed, nothing to
// look up, nothing to drift.
//
// CASING is flux's, and Java agrees: `Chart(…)` and `SetDataLabels(…)` are CONSTRUCTORS of values
// (Java would write `new Chart(new SetDataLabels(pts))`), not method calls — so they are
// Capitalized, exactly like every capability constructor in the sealed table (`Journal`, `PlaySfx`,
// `Persist`, `Fetch`, `OnSeries`, `After`, `NoSub`), while functions, view elements and kinds stay
// lowercase (`init`, `update`, `view`, `row`, `text`, `num`). A `cmds: [ … ]` entry is a value.
//
// ── PAYLOADS ARE NAMED, AND THE NAMES ARE THE DOOR'S OWN ─────────────────────────────────────
//
// flux variants take named payloads (`variant Tool { Select | Event(kind: num) | At(price) }`), so
// labelled arguments cost nothing and are not invented: the fields ARE the door's parameter names.
// Rename a parameter in chart-api.d.ts and the flux call site's label moves with it.
//   · no parameter  → `Chart(FitContent)`
//   · one parameter → anonymous, because a label would add nothing: `Chart(AppendBars(bars))`
//   · two or more   → a record: `Chart(SetVisibleRange(start: 0, end: 240))`
// ONE PARAMETER means one DECLARED parameter, not one required: `setAsset(asset, tf?)` has two, so
// it is written `Chart(SetAsset(asset: "btc"))` even when the timeframe is omitted. The alternative
// — anonymous whenever only one field is supplied — reads shorter and is genuinely ambiguous: a
// door whose single parameter is itself a record could not tell the payload from the field bag. A
// crisp rule that is occasionally verbose beats a clever one that is occasionally wrong. The
// converse holds too: a single declared parameter stays anonymous even when its VALUE is a record
// (`Chart(SetHeatGrid({ values, columns, rows }))`), because it has no sibling to be confused with.
//
// The record form is not sugar: it is the only form in which a MISTYPED LABEL can be caught. A
// positional call cannot tell `opts` from `optz`; this dispatcher refuses the unknown field and
// names the one that was meant.
//
// ── WHAT THIS VALIDATES, AND WHAT IT REFUSES TO ──────────────────────────────────────────────
//
// Only what the VOCABULARY knows: the constructor exists, it is a write constructor, and the
// payload carries the required fields and no others. Everything about the VALUES belongs to the
// door — the chart's doors are LOUD by construction (§9.6: {ok} | {ok:false, errors[{code,message}]},
// and a refusal KEEPS the previous state), so re-checking a row shape here would be the second
// validator this lane exists to abolish: right today, subtly wrong the first time a door tightens a
// rule. A door's refusal therefore crosses back VERBATIM — its codes, messages, channels and
// sampled rows, the very same objects. No translation layer.
//
// ── TIER ─────────────────────────────────────────────────────────────────────────────────────
//
// flux is T4 and never ESM-imports chart (T3). The VOCABULARY comes from T0 (pure data, importing
// nothing); the runtime handle arrives through the sanctioned bridge as an injected target. A
// vocabulary is not a coupling — a call is, and the call goes through the door the embedder handed
// us. No door name is typed in this file, and a test reads the source to keep it that way.
//
// ── ALWAYS ASYNC, ALWAYS ONE SHAPE ───────────────────────────────────────────────────────────
//
// Some doors settle later (`setAsset`/`setTimeframe` answer Promise<void>). A dispatcher that were
// synchronous for some constructors and asynchronous for others would make every caller branch on
// the one it is invoking. So: a Promise, always. And ONE fulfilled shape: `{ ok: true, value }`,
// with `value: null` where the door answers nothing — the `na` flux already speaks for absence.
// Note where verbatim stops: a REFUSAL crosses untouched, an ACCEPTANCE is normalised, because a
// verdict door's bare `{ok:true}` and a value door's answer would otherwise be two success shapes
// carrying the same information and forcing every flux `match` to handle the difference.
//
// ── ⑦(2): "RATE-LIMITED" IS AN ORDER, NOT A RATE ─────────────────────────────────────────────
//
// The capability table says `chart:ctl` is "delegated to the chart engine, rate-limited". ⑦(1b)
// left the number unchosen on purpose — a rate nobody measured is a policy nobody can defend — and
// the live/stream binding is where it becomes concrete. Measured against the actual surface:
//
//   · 43 of the 45 write doors settle SYNCHRONOUSLY. The two that do not are `setAsset` and
//     `setTimeframe` (both `Promise<void>`), and they are exactly the two whose in-flight window a
//     later command must not slip inside.
//   · Every write door ends in `scheduleRender()`. The engine ALREADY coalesces at the frame: two
//     writes in one tick do not paint twice. That is where the "rate" in the capability row lives —
//     one tier down, delegated, and already implemented, exactly as the row says.
//
// So the three candidate limiters are all wrong here:
//   · A RATE with refusals makes a CORRECT program fail as a function of machine speed, and
//     overloads §9.6's refusal ("your data was rejected") with "you were too fast".
//   · A COALESCE in the membrane is safe for idempotent setters and catastrophic for accumulators:
//     a dropped `AppendBars` is data loss, not a skipped frame. Telling the two apart would be a
//     THIRD classification of the door set, and the one-source-of-truth law forbids it.
//   · A FRAME LATCH is `scheduleRender` re-implemented one tier up — a second scheduler, and a
//     second answer to "when does a frame happen".
//
// What was genuinely missing is ORDER. `cmds: [ Chart(SetAsset(asset: "eth")), Chart(FitContent) ]`
// with an un-serialized dispatcher fits the OLD data, because `fitContent` returns before the asset
// load settles. So this dispatcher applies commands IN THE ORDER THE PROGRAM EMITTED THEM, each
// awaiting the previous. No wall clock is read anywhere, so a replay is exact.
//
// THE TRADE, stated: the chain is uniform, which means a synchronous door now settles one microtask
// after it is issued instead of during the call. The alternative — call synchronously while nothing
// is in flight, queue otherwise — keeps 43 doors immediate but makes the ordering guarantee
// STATE-DEPENDENT: it holds in a test where nothing is pending and silently stops holding in
// production behind an asset switch. A uniform rule that is one microtask slower beats a
// conditional one that is occasionally wrong.
//
// What the membrane does NOT decide is what an ill-timed command MEANS — an append arriving during
// an asset switch is the engine's business, answered by its own §9.6 verdict, and that verdict
// crosses back verbatim.

import { CHART_DOORS, CHART_EVENTS, type ChartDoor } from '../../core/chart-doors.generated.ts';
import { type ChartRefusal, type ChartTarget, refuseWith, nearest, describeForRefusal, thrownText } from './chart-membrane.ts';

export type { ChartRefusal, ChartTarget };

/** What a `Chart(…)` command answers. ONE fulfilled shape, always — see the header. */
export type ChartCtlResult =
  | { ok: true; value: unknown }
  | { ok: false; errors: readonly ChartRefusal[] };

/** Every refusal THIS module can produce. A door's own codes are its business and are never listed
 *  here — these seven are the membrane's, enumerable so a caller can tell "my call was malformed"
 *  from "my data was rejected" without knowing every door's vocabulary. */
export const CHART_CTL_ERROR_CODES = Object.freeze([
  'unknown-command',   // no constructor by that name
  'not-a-command',     // it exists, but it observes — chart:read, not chart:ctl
  'bad-payload',       // the payload's SHAPE is wrong for this constructor's arity
  'missing-field',     // a required field was not supplied
  'unknown-field',     // a field the constructor does not take (a mistyped label)
  'no-chart',          // no chart is mounted to answer
  'door-threw',        // the door broke §9.6 by throwing; surfaced as a refusal
  'queue-full',        // ⑦(2): a door has been in flight long enough to back the in-order queue up
] as const);
export type ChartCtlErrorCode = (typeof CHART_CTL_ERROR_CODES)[number];

/** The `chart:ctl` doors — what `Chart(…)` may carry. The split is the door's DECLARED side, not a
 *  guess from its return type: several doors both write and answer (`setScaleMode` returns the
 *  applied mode), and letting a return type decide who may mutate the chart is how a capability
 *  boundary gets drawn wrong. Anything on `chart:read` is absent BY CONSTRUCTION. */
export const CHART_CTL_DOORS: readonly ChartDoor[] = CHART_DOORS.filter((d) => d.side === 'ctl');
/** The `chart:read` doors — what a program may ask without holding write power. */
export const CHART_READ_DOORS: readonly ChartDoor[] = CHART_DOORS.filter((d) => d.side === 'read');

const BY_CTOR: ReadonlyMap<string, ChartDoor> = new Map(CHART_CTL_DOORS.map((d) => [d.fluxName, d]));
const READ_BY_CTOR: ReadonlyMap<string, ChartDoor> = new Map(CHART_READ_DOORS.map((d) => [d.fluxName, d]));

const refuse = (code: ChartCtlErrorCode, message: string): ChartCtlResult => refuseWith(code, message);

/** How a constructor is written at a flux call site — the line an editor shows and a refusal quotes. */
export function signatureOf(d: ChartDoor): string {
  if (d.params.length === 0) return d.fluxName;
  if (d.params.length === 1) return `${d.fluxName}(${d.params[0].optional ? `${d.params[0].name}?` : d.params[0].name})`;
  return `${d.fluxName}(${d.params.map((p) => `${p.name}${p.optional ? '?' : ''}`).join(', ')})`;
}

/** payload → the door's positional arguments, or a refusal naming exactly what is wrong.
 *
 *  ZERO-COPY: every value the caller supplied reaches the door BY IDENTITY. A live producer hands
 *  `AppendHeatColumns` a 4096-value column at tick rate; a defensive copy here would be a per-tick
 *  allocation of the whole payload, on the one path where the three zeros bite hardest. What this
 *  function builds is the argument LIST — never the arguments. A test pins it with `Object.is`. */
function argsFor(d: ChartDoor, payload: unknown): unknown[] | ChartCtlResult {
  if (d.params.length === 0) {
    if (payload !== undefined) return refuse('bad-payload', `Chart: ${d.fluxName} takes no payload`);
    return [];
  }
  if (d.params.length === 1) {
    if (payload === undefined && d.required.length > 0) return refuse('missing-field', `Chart: ${signatureOf(d)} needs its payload`);
    return payload === undefined ? [] : [payload];
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return refuse('bad-payload', `Chart: ${signatureOf(d)} takes a record — write ${d.fluxName}(${d.params.map((p) => `${p.name}: …`).join(', ')})`);
  }
  const rec = payload as Record<string, unknown>;
  const known = d.params.map((p) => p.name);
  for (const field of Object.keys(rec)) {
    if (known.includes(field)) continue;
    const hint = nearest(field, known);
    return refuse('unknown-field', `Chart: ${d.fluxName} has no field ${field}${hint !== null ? ` — did you mean ${hint}?` : ` (it takes ${known.join(', ')})`}`);
  }
  for (const name of d.required) {
    // [R33] hasOwn, jamais `in` : la chaîne de prototypes servait des champs HÉRITÉS à la
    // porte (Object.create({start,end}) passait unknown-field — own-only — puis nourrissait
    // la porte de valeurs héritées). Les trois lectures (keys/required/collect) voient OWN.
    if (!Object.hasOwn(rec, name)) return refuse('missing-field', `Chart: ${signatureOf(d)} is missing ${name}`);
  }
  // trailing optionals stay ABSENT rather than becoming `undefined` holes: a door that distinguishes
  // "not supplied" from "supplied as nothing" keeps that distinction.
  const args: unknown[] = [];
  for (let i = d.params.length - 1; i >= 0; i--) {
    const p = d.params[i];
    if (args.length === 0 && !Object.hasOwn(rec, p.name)) continue;
    args.unshift(rec[p.name]);
  }
  return args;
}

/**
 * How many commands may wait behind an in-flight door before the membrane refuses.
 *
 * This is a RESOURCE bound, not a rate: reaching it means a door has not settled while a thousand
 * commands piled up behind it, which at any believable emission rate is a wedged door rather than a
 * busy program (an asset switch settles in ~100 ms; a 60 Hz producer emits six commands in that
 * window). The overflow is a LOUD refusal rather than a silent drop, because a program that is
 * losing commands must be able to see it — and the refusal, like every delivery, is journaled, so a
 * replay reproduces exactly what happened rather than re-deriving what would happen.
 */
export const CHART_CTL_MAX_PENDING = 1024;

/**
 * Build the `Chart(…)` dispatcher over a chart the embedder resolves lazily — panes mount and
 * unmount, and a command arriving between the two must refuse, never throw.
 *
 * Commands apply IN EMISSION ORDER (see the ⑦(2) note in the header): each awaits the one before
 * it, so a synchronous `FitContent` cannot overtake an in-flight `SetAsset` and fit data that is
 * about to be replaced.
 *
 * ⚠ ONE DISPATCHER PER ISLAND, AND KEEP IT. The order lives in this closure, so calling
 * `createChartCtl` per command gives no ordering whatsoever — measured, and silently: the two
 * commands simply both run. That is the correct SCOPE rather than a limitation, because "emission
 * order" is only meaningful within one `update`: serializing per CHART instead would make one
 * island's commands wait behind another island's slow asset switch, which no program asked for.
 * A dispatcher IS the island's window onto the chart; build it with the island, drop it with the
 * island.
 */
export function createChartCtl(resolve: () => ChartTarget) {
  /** the tail of the in-order chain. It carries no value and can never reject — a poisoned tail
   *  would strand every later command, so both settlements collapse to `undefined`. */
  let tail: Promise<void> = Promise.resolve();
  let pending = 0;

  async function apply(command: string, payload?: unknown): Promise<ChartCtlResult> {
    const spec = typeof command === 'string' ? BY_CTOR.get(command) : undefined;
    if (spec === undefined) {
      const observed = typeof command === 'string' ? READ_BY_CTOR.get(command) : undefined;
      if (observed !== undefined) {
        return refuse('not-a-command', `Chart: ${command} observes (${observed.name} answers ${observed.returns}) — it lives on chart:read, not chart:ctl`);
      }
      const hint = typeof command === 'string' ? nearest(command, [...BY_CTOR.keys()]) : null;
      return refuse('unknown-command', `Chart: no command named ${describeForRefusal(command)}${hint !== null ? ` — did you mean ${hint}?` : ''}`);
    }
    let args: unknown[] | ChartCtlResult;
    try {
      args = argsFor(spec, payload);
    } catch (e) {
      // [R33] un payload hostile (Proxy ownKeys/has/get jetant, getter jetant) est le même
      // bug d'appelant que la cible jetante — refuse, nomme, jamais un throw vers un update.
      return refuse('bad-payload', `Chart: reading the payload for ${spec.fluxName} threw — ${thrownText(e)}`);
    }
    if (!Array.isArray(args)) return args;
    // REACHING the embedder's object is fallible, and the [R32] note below found the first case of
    // it: `undefined` threw on property access because the guard only covered `=== null`. That is
    // one instance of a wider class — ANY access can throw, and a destroyed chart is commonly a
    // REVOKED PROXY, on which every access does. So the resolver call and the door probe now share
    // ONE guard, closing the class rather than the instance: outside it, this module broke its one
    // promise ("a refusal is a value the update sees, never an exception") at exactly the moment a
    // pane is torn down, which is when it is needed most.
    // [R32] `== null` stays: `undefined` is the commonest "not mounted yet" (an uninitialised class
    // field) and must refuse like null rather than reach further.
    // The receiver rides along with the captured function (`.call(target, …)`): a door is a method,
    // and calling it bare would silently change what `this` is on a surface this module does not own.
    // [R33] the DOOR READ is inside the guard too: a lazy getter, or a strict Proxy façade that
    // throws on access, is the embedder's bug carried by the target — the same law as a throwing
    // resolver. The door is captured ONCE here rather than re-read at the call: a second read of a
    // hostile property would report `door-threw` for a door that never ran.
    let target: ChartTarget = null;
    let door: unknown;
    try {
      target = resolve();
      door = target == null ? undefined : target[spec.name];
    } catch (e) {
      // the resolver and the target are the EMBEDDER's, not a door's. If reaching either throws we
      // cannot tell whether a chart exists, which is what `no-chart` means — but the message names
      // the real cause so an embedder's bug does not read as an absent pane.
      return refuse('no-chart', `Chart: reaching the chart for ${spec.fluxName} threw — ${thrownText(e)}`);
    }
    if (typeof door !== 'function') {
      return refuse('no-chart', `Chart: no chart is mounted to answer ${spec.fluxName}`);
    }
    let out: unknown;
    try {
      out = (door as (...a: readonly unknown[]) => unknown).call(target, ...args);
      if (out !== null && typeof out === 'object' && typeof (out as { then?: unknown }).then === 'function') {
        out = await (out as Promise<unknown>);
      }
    } catch (e) {
      // A door that THREW broke its own contract (§9.6 says refuse, never throw). Surfacing it as a
      // refusal keeps the promise flux relies on — an exception has nowhere to go inside an update.
      return refuse('door-threw', `Chart: ${spec.fluxName} threw — ${thrownText(e)}`);
    }
    // VERBATIM applies to the REFUSAL — its codes, messages, channels and sampled rows are the
    // door's and must not be paraphrased. An ACCEPTANCE is normalised instead: a verdict door
    // answers a bare `{ok:true}` while a value door answers something, and two success shapes would
    // make every flux `match` handle a distinction that carries no information. One shape, always,
    // with `value: null` — the `na` flux already speaks for absence.
    // [R37] the VERDICT is embedder data too (measured): `'ok' in out` (a `has` trap) and
    // `verdict.ok` (a getter) were the two reads left OUTSIDE the try — a throwing verdict
    // escaped as a raw exception, and the revoked-proxy vector of the fresh ⑦ fix was
    // contained only INCIDENTALLY (the thenable probe inside the try tripped first). Same
    // law as the door read: capture under the guard, once.
    // [R38] …et `errors` était l'autre moitié laissée dehors : le refus traverse VERBATIM sous le
    // TYPE `{ok:false; errors: readonly ChartRefusal[]}` alors que rien ne l'avait vérifié —
    // `{ok:false}` nu, `errors:'boom'`, `[null]`, un getter `errors` JETANT, un objet à prototype
    // nul : tous traversaient, et la première lecture de `errors[0].code` jetait chez le
    // consommateur (une porte d'un seul côté — la classe [R30]). Verbatim ne veut pas dire non
    // vérifié : on garde les champs de la porte tels quels et on exige la FORME qu'on annonce ;
    // une porte qui refuse sans dire pourquoi est nommée, pas devinée.
    try {
      if (out !== null && typeof out === 'object' && 'ok' in (out as object)) {
        const okv = (out as { ok: unknown }).ok;
        if (okv) return { ok: true, value: null };
        const errs: unknown = (out as { errors?: unknown }).errors;
        const shaped = Array.isArray(errs) && errs.length > 0
          && errs.every((x) => x !== null && typeof x === 'object'
            && typeof (x as { code?: unknown }).code === 'string' && typeof (x as { message?: unknown }).message === 'string');
        if (shaped) return out as ChartCtlResult;
        return refuse('door-threw', `Chart: ${spec.fluxName} refused without a readable reason — a refusal carries errors: [{ code, message }]`);
      }
    } catch (e) {
      return refuse('door-threw', `Chart: reading the verdict of ${spec.fluxName} threw — ${thrownText(e)}`);
    }
    return { ok: true, value: out === undefined ? null : out };
  }

  return function chart(command: string, payload?: unknown): Promise<ChartCtlResult> {
    if (pending >= CHART_CTL_MAX_PENDING) {
      return Promise.resolve(refuse('queue-full',
        `Chart: ${CHART_CTL_MAX_PENDING} commands are already waiting on a door that has not answered — ${describeForRefusal(command)} was not applied`));
    }
    pending++;
    const run = tail.then(async () => {
      try { return await apply(command, payload); } finally { pending--; }
    });
    tail = run.then(() => undefined, () => undefined);
    return run;
  };
}

// ── the two halves, described from the one manifest ──────────────────────────────────────────

const listing = (rows: readonly (readonly [string, string])[]): string[] => {
  const w = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(w)}   ${right}`);
};

/**
 * `chart:ctl` as a reader sees it — every `Chart(…)` command, grouped by the .d.ts's own section
 * banners. The editor palette and the reference page both render this, from the one description, so
 * neither can drift from the other or from the engine.
 *
 * Named for the CAPABILITY it describes, not for "the chart": the manifest carries 65 doors and
 * only 45 are commands. A `describeChart` would have claimed the whole surface while showing two
 * thirds of it, and left the read half to name itself around a borrowed word.
 */
export function describeChartCtl(): string {
  const bySection = new Map<string, ChartDoor[]>();
  for (const d of CHART_CTL_DOORS) {
    const g = bySection.get(d.section);
    if (g) g.push(d); else bySection.set(d.section, [d]);
  }
  const w = Math.max(...CHART_CTL_DOORS.map((d) => signatureOf(d).length + 7));   // + "Chart()"
  const out: string[] = [];
  for (const [section, doors] of bySection) {
    out.push(`── ${section} ──`);
    for (const d of doors) out.push(`  ${`Chart(${signatureOf(d)})`.padEnd(w)}   ${d.doc}`);
  }
  return out.join('\n');
}

/**
 * `chart:read` as a reader sees it: what may be ASKED, and what may be OBSERVED. The events half is
 * the one that used to be a comment naming eight of twenty-four — a subscriber who mistyped a name
 * got silence, which is the one failure a subscription cannot debug itself out of.
 */
export function describeChartRead(): string {
  return [
    '── ask ──',
    ...listing(CHART_READ_DOORS.map((d) => [signatureOf(d), d.doc] as const)),
    '── observe ──   ([edge] = every delivery is distinct, so .throttle() is refused)',
    ...listing(CHART_EVENTS.map((e) => [`${e.name}${e.tempo === 'edge' ? ' [edge]' : ''}`, e.doc] as const)),
  ].join('\n');
}
