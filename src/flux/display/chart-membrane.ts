// src/flux/display/chart-membrane.ts — what BOTH halves of the chart membrane share.
//
// `chart:ctl` (chart-ctl.ts) writes and `chart:read` (chart-read.ts) observes. They are separate
// capabilities on purpose — holding one must not imply the other — but they refuse in the SAME
// shape, against the SAME target handle, with the SAME did-you-mean. Those three things live here
// rather than in one half, because a shared atom named after one of its two users is the first step
// of the drift the whole lane exists to prevent (`describeChartCtl` / `describeChartRead` split for
// the same reason: name a thing for what it is, not for whoever reached it first).
//
// Nothing here knows a door name or an event name. The vocabulary is derived; this is the plumbing.

/** The §9.6 refusal atom — the shape that crosses the membrane unchanged. A door's own errors carry
 *  more (a channel, sampled rows); those extra fields ride along untouched. */
export interface ChartRefusal { readonly code: string; readonly message: string; readonly channel?: string }

/** What the embedder hands us: the live chart, or null when no chart is mounted. Indexed access
 *  only — neither half ever names a door, and a test reads their sources to keep it that way. */
export type ChartTarget = Readonly<Record<string, unknown>> | null;

/**
 * One refusal, one error — the membrane never reports a second thing it guessed at.
 *
 * Deliberately NOT generic over the code. It carried a `<C extends string>` parameter that
 * constrained nothing (the code lands in `ChartRefusal` as a plain string, so an undeclared code
 * compiled just fine) while reading like it enforced something — the worst kind of type, one that
 * buys confidence it does not pay for. Enforcement belongs where the vocabulary is known: each
 * half's own `refuse` wrapper is typed to its own frozen code list, and that is what actually
 * rejects a code nobody declared.
 */
export const refuseWith = (code: string, message: string): { ok: false; errors: readonly ChartRefusal[] } =>
  ({ ok: false, errors: [{ code, message }] });

/** [R37] TOTAL description of a value for a refusal message: a string passes verbatim, a
 *  finite number prints, everything else is named by typeof — NEVER evaluated. `${v}` and
 *  String(v) run the value's own toPrimitive, so a refusal that stringifies what it refuses
 *  throws exactly on the hostile inputs it exists to refuse (measured: three SYNCHRONOUS
 *  escapes out of the membrane's own message construction — "So: a Promise, always" broken
 *  at its own refusal sites; the bad-deliver entry was immune because it already spoke
 *  typeof). typeof and Number.isFinite are the reads that are total over every value. */
export const describeForRefusal = (v: unknown): string =>
  typeof v === 'string' ? v
    : typeof v === 'number' && Number.isFinite(v) ? String(v)
      : v === null ? 'null' : `a ${typeof v}`;

/** [R37] what a CATCH reports: an Error's message, else the total description — the
 *  `String(e)` half of the same law. A hostile THROWN value re-throws inside the catch,
 *  which is the escape the catch existed to prevent, one level down.
 *  [R38] …and the note above NAMED that escape while the code still had it: `e instanceof Error`
 *  runs a prototype walk a REVOKED PROXY answers by throwing, and `e.message` is a property
 *  READ — an Error subclass (or anything on Error.prototype) with a throwing/`Symbol`-valued
 *  `message` escaped through all SEVEN refusal voices (a rejected promise on the ctl side,
 *  a SYNCHRONOUS throw out of `observe()` on the read side — the very class [R33]/[R34] paid).
 *  Total by construction: every read is inside the try, and the result is re-described so a
 *  non-string `message` can never reach the caller's template literal. */
export const thrownText = (e: unknown): string => {
  try {
    if (typeof e === 'object' && e !== null) {
      const m: unknown = (e as { message?: unknown }).message;
      if (typeof m === 'string') return m;           // a string message, or nothing: never a coercion
    }
  } catch { /* a hostile getter: fall through to the total description */ }
  return describeForRefusal(e);
};

/**
 * Closest name by longest-common-subsequence ratio, case-insensitive. Below 0.7 it says nothing:
 * silence beats a confident wrong suggestion.
 *
 * Only possible BECAUSE both vocabularies are derived — a hand-written twin could offer a name the
 * engine no longer has, which is worse than offering none.
 */
export function nearest(needle: string, hay: readonly string[]): string | null {
  const lower = needle.toLowerCase();
  let best: string | null = null, bestScore = 0;
  for (const candidate of hay) {
    const c = candidate.toLowerCase();
    let i = 0, j = 0, hits = 0;
    while (i < lower.length && j < c.length) { if (lower[i] === c[j]) { hits++; i++; } j++; }
    const score = hits / Math.max(lower.length, c.length);
    if (score > bestScore) { bestScore = score; best = candidate; }
  }
  return bestScore >= 0.7 ? best : null;
}
