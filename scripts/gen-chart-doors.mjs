// gen-chart-doors.mjs — ⑦(1) THE TYPED DOOR MIRROR: derive the chart's door vocabulary from the
// ONE description both worlds are built from, and emit it as a tier-neutral manifest.
//
// The law this obeys (flux_def_precedence, and DESIGN-chart-types ⑦): a duplicated classification
// must have ONE source. flux's `SetChart` command vocabulary is the chart engine's door set, so a
// hand-written flux twin — a list of door names living in the flux tree — is FORBIDDEN: it would be
// correct on the day it was typed and wrong on the day a door was added. There is one description,
// `src/chart/chart-api.d.ts` (the sealed public surface the api-check already holds the
// implementation to), and both worlds read what this generator emits from it.
//
// WHY A GENERATED FILE AND NOT A RUNTIME PARSE: flux must know the vocabulary in node, in a worker,
// and in a browser with no TypeScript around; and the manifest has to be reviewable in a diff — a
// door appearing or changing shape is exactly the kind of thing a reviewer must see. The staleness
// question is answered by the gate (check-bundled-artifacts.mjs re-runs this in memory and compares
// bytes), not by trust.
//
// WHERE IT LANDS — src/core/ (T0, pure). The tier law says flux (T4) never ESM-imports chart (T3);
// it says nothing about both importing DOWNWARD from a dependency-free data module, which is the
// honest shape for a shared description. The RUNTIME call still crosses the sanctioned bridge
// (window.ChartPage / internalOf); only the vocabulary is shared, and a vocabulary is not a coupling.
//
// Run: node scripts/gen-chart-doors.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SOURCE = 'src/chart/chart-api.d.ts';
export const OUTFILE = 'src/core/chart-doors.generated.ts';

/** HOW a door answers — the §9.6 RESULT contract, read off the return type.
 *   · validated — SetTableResult: {ok:true} | {ok:false, errors[{code,message}]}, and a refusal
 *                 KEEPS the previous state. This is the contract flux mirrors verbatim.
 *   · command   — void: a mutation that cannot refuse.
 *   · value     — anything else: the door answers something.
 *  `Promise<T>` is the same door as `T`: asynchrony is HOW a door answers, never WHAT it is.
 *  NOTE what this is NOT: a read/write split. `setScaleMode` answers a value AND writes — the two
 *  questions are independent, and conflating them is how a capability boundary gets drawn wrong.
 *  The side lives in `side`, below. */
function familyOf(returns) {
  const settled = /^Promise<(.+)>$/.exec(returns.trim());
  const t = settled ? settled[1].trim() : returns.trim();
  if (t === 'SetTableResult') return 'verdict';   // {ok} | {ok:false, errors[]} — §9.6
  if (t === 'void') return 'nothing';
  return 'value';
}

/**
 * WHICH CAPABILITY a door lives under — `chart:ctl` (write) or `chart:read`. This is a SECURITY
 * boundary, so it is the one thing here that is never quietly guessed:
 *   · a getter shape (get… / is… / can… / list…) answering a value → read
 *   · void / Promise<void> / SetTableResult                    → ctl
 *   · anything else                                            → AMBIGUOUS, and the generator STOPS
 * The ambiguous set is real and small — `setScaleMode`, `setType`, `set3DRotation`, `addInstance`,
 * `undo`… all write AND answer. Inferring their side from a name prefix would be a naming
 * convention deciding who may mutate the chart; instead the .d.ts says so, with an `@ctl` or
 * `@read` tag in the door's own JSDoc, and a door that says nothing cannot ship. That is a
 * declaration a reviewer sees in the diff, not an inference that drifts.
 */
function sideOf(name, returns, jsdoc) {
  if (/@ctl\b/.test(jsdoc)) return 'ctl';
  if (/@read\b/.test(jsdoc)) return 'read';
  const settled = /^Promise<(.+)>$/.exec(returns.trim());
  const t = settled ? settled[1].trim() : returns.trim();
  if (t === 'void' || t === 'SetTableResult') return 'ctl';
  if (/^(get|is|can|list)[A-Z0-9]/.test(name)) return 'read';
  return null;
}

/** first sentence of the JSDoc immediately above the member, whitespace-collapsed (the vocabulary's
 *  human voice — flux surfaces it in completion and refusal messages). */
function rawJsdoc(member, text) {
  const ranges = ts.getLeadingCommentRanges(text, member.pos) || [];
  return ranges.map((r) => text.slice(r.pos, r.end)).filter((c) => c.startsWith('/**')).pop() || '';
}

function docOf(member, text) {
  const jsdoc = rawJsdoc(member, text);
  if (!jsdoc) return '';
  const body = jsdoc.replace(/^\/\*\*/, '').replace(/@(ctl|read)\b/g, '').replace(/\*\/$/, '').split('\n')
    .map((l) => l.replace(/^\s*\*ic?\s?/, '').replace(/^\s*\*\s?/, '').trim()).join(' ').replace(/\s+/g, ' ').trim();
  const stop = body.search(/\.\s/);
  return (stop > 0 ? body.slice(0, stop + 1) : body).trim();
}

/** the `// ── name ──` banner the .d.ts already groups its doors under. It is REAL structure the
 *  author wrote, not a classification invented here — and it is what gives flux a family for a
 *  door whose JSDoc is missing (34 of them are, today: the vocabulary carries their section so a
 *  bare name never reaches completion with nothing at all attached to it). */
function sectionAt(text, pos) {
  const before = text.slice(0, pos);
  const m = [...before.matchAll(/\/\/\s*──\s*(.+?)\s*──/g)].pop();
  return m ? m[1] : '';
}

/**
 * The name a FLUX author writes. The sealed sibling settles both the shape and the casing:
 * `Journal(UndoToMark | RedoToMark | JumpToMark)` — a BARE SUBSYSTEM NOUN carrying one constructor
 * that holds the verb. So the envelope is `Chart(…)` and the constructor is the door itself,
 * PascalCased and otherwise VERBATIM: `Chart(SetDataLabels(…))`, `Chart(AppendBars(…))`,
 * `Chart(Undo)`.
 *
 * Verbatim is the point. An earlier pass stripped a leading `set` because `SetChart(SetDataLabels(…))`
 * stutters — but that was fixing the wrong end: 22 of the 45 write doors are not `set` anything
 * (`appendBars`, `undo`, `fitContent`, `destroy`, `resize`…), so the envelope's verb was simply
 * wrong for half the surface, and stripping added a mapping an author had to learn. A noun envelope
 * removes both problems at once: nothing stutters, nothing is renamed, and there is no rule.
 *
 * Casing follows flux, not Java: every capability constructor in the sealed table is Capitalized
 * (`Journal`, `PlaySfx`, `Persist`, `Fetch`, `OnSeries`, `After`, `NoSub`) while functions, view
 * elements and kinds are lowercase (`init`, `update`, `view`, `row`, `text`, `num`). A command in
 * `cmds: [ … ]` is a CONSTRUCTOR of a value, not a function call.
 */
function fluxNameOf(name) {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function extractEvents(text) {
  const start = text.indexOf('export type ChartEvent =');
  if (start < 0) throw new Error('gen-chart-doors: no `export type ChartEvent` — the event description moved');
  // the union's LAST arm carries its `;` BEFORE the trailing comment, so slicing at the first
  // semicolon would drop that arm's sentence. Take the whole declaration line-wise instead and
  // stop at the line that closes it.
  const lines = text.slice(start).split('\n');
  const body = [];
  for (const line of lines) {
    body.push(line);
    if (/;\s*(\/\/.*)?$/.test(line) && body.length > 1) break;
  }
  const out = [];
  for (const line of body) {
    const m = /^\s*\|\s*'([^']+)'\s*;?\s*(?:\/\/\s*(.*))?$/.exec(line);
    if (m === null) continue;
    const comment = (m[2] || '').trim();
    // TEMPO is DECLARED, never guessed — the same reasoning as `side` above. A subscriber that
    // rate-shapes an event must drop intermediate deliveries, and whether that is lossless is a
    // fact about the EVENT (`barsAppended` carries index RANGES that no later delivery restores),
    // which no name or payload type carries. An arm that does not say gets a build failure rather
    // than a silent default: the wrong default here eats data at 60 Hz and looks like nothing.
    const t = /^@(level|edge)\b\s*(.*)$/.exec(comment);
    if (t === null) {
      throw new Error(`gen-chart-doors: event "${m[1]}" does not declare its tempo. Prefix its comment with \`@level\` (the latest delivery alone reconstructs what a consumer needs — safe to throttle) or \`@edge\` (each delivery carries a distinct occurrence, or is a barrier — dropping one loses information).`);
    }
    out.push({ name: m[1], tempo: t[1], doc: t[2].trim() });
  }
  if (out.length === 0) throw new Error('gen-chart-doors: the ChartEvent union parsed empty');
  return out;
}

export function extractDoors(text) {
  const sf = ts.createSourceFile(SOURCE, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  let iface = null;
  sf.forEachChild((n) => { if (ts.isInterfaceDeclaration(n) && n.name.text === 'ChartApi') iface = n; });
  if (iface === null) throw new Error(`${SOURCE}: no \`interface ChartApi\` — the door description moved`);
  const doors = [];
  for (const m of iface.members) {
    if (!ts.isMethodSignature(m) || !ts.isIdentifier(m.name)) continue;   // properties are not doors
    const params = m.parameters.map((p) => ({
      name: ts.isIdentifier(p.name) ? p.name.text : p.name.getText(sf),
      type: p.type ? p.type.getText(sf).replace(/\s+/g, ' ') : 'unknown',
      optional: p.questionToken !== undefined || p.initializer !== undefined,
    }));
    const returns = m.type ? m.type.getText(sf).replace(/\s+/g, ' ') : 'void';
    const side = sideOf(m.name.text, returns, rawJsdoc(m, text));
    if (side === null) {
      throw new Error(`gen-chart-doors: "${m.name.text}" returns ${returns} and is neither a getter shape nor void — it both writes and answers, so its CAPABILITY cannot be inferred. Tag its JSDoc \`@ctl\` (it mutates: chart:ctl) or \`@read\` (it only observes: chart:read).`);
    }
    doors.push({
      side,
      name: m.name.text,
      params,
      required: params.filter((p) => !p.optional).map((p) => p.name),
      returns,
      answers: familyOf(returns),
      section: sectionAt(text, m.name.getStart(sf)),   // the member's OWN start — m.pos sits before the banner for the first member of a section
      fluxName: fluxNameOf(m.name.text),
      doc: docOf(m, text),
    });
  }
  // Verbatim names cannot collide (door names are unique), but the check stays: it is cheap, and it
  // is the thing that would catch a future rule change that reintroduced a mapping.
  const seen = new Map();
  for (const d of doors) {
    const prev = seen.get(d.fluxName);
    if (prev !== undefined) throw new Error(`gen-chart-doors: doors "${prev}" and "${d.name}" both map to the flux constructor "${d.fluxName}"`);
    seen.set(d.fluxName, d.name);
  }
  doors.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));   // deterministic emission
  return doors;
}

export function render(doors, events) {
  const j = (v) => JSON.stringify(v);
  const rows = doors.map((d) => {
    const ps = d.params.map((p) => `{ name: ${j(p.name)}, type: ${j(p.type)}, optional: ${p.optional} }`).join(', ');
    return `  { name: ${j(d.name)}, fluxName: ${j(d.fluxName)}, side: ${j(d.side)}, answers: ${j(d.answers)}, section: ${j(d.section)},\n` +
           `    required: [${d.required.map(j).join(', ')}], returns: ${j(d.returns)},\n` +
           `    params: [${ps}],\n` +
           `    doc: ${j(d.doc)} },`;
  }).join('\n');
  return `// GENERATED by scripts/gen-chart-doors.mjs from ${SOURCE} — DO NOT EDIT.
//
// ⑦(1) the typed DOOR MIRROR: the chart engine's public door set, as data, at T0 so both the engine
// (T3) and flux (T4) read the SAME description instead of keeping two lists in step. A door added,
// renamed or re-shaped in ${SOURCE} appears here on the next generate — and \`npm run check\`
// fails while it has not, so the two can never disagree in a commit.
//
// \`family\` is read off the RETURN TYPE, never off a name list (a name list would be the second
// classification this file exists to abolish):
//   · verdict — answers SetTableResult: {ok:true} | {ok:false, errors[{code,message}]}, and a
//               refusal KEEPS the previous state. This is the §9.6 contract flux mirrors verbatim.
//   · nothing — returns void.
//   · value   — answers something.
//
// \`side\` is the CAPABILITY, and it is a different question: chart:ctl writes, chart:read observes.
// setScaleMode answers a value AND writes — conflating the two is how a security boundary gets
// drawn wrong, so a door that both writes and answers must DECLARE its side in the .d.ts.
//
// \`fluxName\` is what an author writes inside \`Chart(…)\` — the door name, PascalCased, verbatim.

/** One door of the chart's public surface. */
export interface ChartDoorParam { readonly name: string; readonly type: string; readonly optional: boolean }
export interface ChartDoor {
  readonly name: string;
  /** HOW it answers. NOT a read/write split (see \`side\`):
   *   · verdict — SetTableResult: {ok} | {ok:false, errors[…]}, a refusal KEEPS the state (§9.6)
   *   · nothing — void
   *   · value   — it answers something */
  readonly answers: 'verdict' | 'nothing' | 'value';
  /** WHICH capability it lives under: \`chart:ctl\` writes, \`chart:read\` observes. Inferred where
   *  the shape is unambiguous, DECLARED (\`@ctl\`/\`@read\`) where it is not — a door that both
   *  writes and answers cannot ship without saying which side it is on. */
  readonly side: 'ctl' | 'read';
  /** the \`// ── … ──\` banner the door sits under in the .d.ts — the author's OWN grouping,
   *  carried through so a door whose JSDoc is missing still reaches flux with a family name. */
  readonly section: string;
  /** what a FLUX author writes: the constructor inside \`Chart(…)\`. The door name VERBATIM,
   *  PascalCased — \`setDataLabels\` is \`Chart(SetDataLabels(…))\`. No mapping to learn. */
  readonly fluxName: string;
  /** the NAMES of the parameters a caller must supply, in order. Names rather than a count so a
   *  refusal can say WHICH field is missing, which is the whole reason payloads are records. */
  readonly required: readonly string[];
  readonly returns: string;
  readonly params: readonly ChartDoorParam[];
  readonly doc: string;
}

export const CHART_DOORS: readonly ChartDoor[] = Object.freeze([
${rows}
]);

/** name → door, for the O(1) lookup a command dispatcher wants. */
export const CHART_DOOR_BY_NAME: ReadonlyMap<string, ChartDoor> =
  new Map(CHART_DOORS.map((d) => [d.name, d]));

/** One event the chart emits — the READ vocabulary, from the same one description. */
export interface ChartEventSpec {
  readonly name: string;
  /** Whether an INTERMEDIATE delivery may be dropped — which is what decides whether this event can
   *  be rate-shaped at all:
   *   · level — the LATEST delivery alone reconstructs what a consumer needs, so \`.throttle(ms)\`
   *             is lossless: it coalesces to the newest payload.
   *   · edge  — each delivery carries a distinct occurrence (\`barsAppended\` carries an index
   *             RANGE), or is a barrier whose value is arriving *before* something else. Dropping
   *             one loses information no later delivery restores, so throttling it is REFUSED. */
  readonly tempo: 'level' | 'edge';
  readonly doc: string;
}

export const CHART_EVENTS: readonly ChartEventSpec[] = Object.freeze([
${events.map((e) => `  { name: ${j(e.name)}, tempo: ${j(e.tempo)}, doc: ${j(e.doc)} },`).join('\n')}
]);

/** name → event, for the O(1) lookup a subscription source wants — and the membership test that
 *  turns a mistyped event name into a refusal instead of a subscription that never fires. */
export const CHART_EVENT_BY_NAME: ReadonlyMap<string, ChartEventSpec> =
  new Map(CHART_EVENTS.map((e) => [e.name, e]));
`;
}

export function produce() {
  const text = fs.readFileSync(path.join(ROOT, SOURCE), 'utf8');
  return Buffer.from(render(extractDoors(text), extractEvents(text)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = produce();
  fs.writeFileSync(path.join(ROOT, OUTFILE), out);
  const text = fs.readFileSync(path.join(ROOT, SOURCE), 'utf8');
  console.log(`✓ ${OUTFILE}: ${extractDoors(text).length} doors + ${extractEvents(text).length} events derived from ${SOURCE}`);
}
