// chart-doors.test.mjs — ⑦(1) the DOOR MIRROR's contract.
// Run: node --test src/core/chart-doors.test.mjs
//
// The manifest is generated, and `npm run check` already proves the committed bytes match a fresh
// derivation. What that gate CANNOT say is whether the derivation means the right thing, so this
// battery holds the semantics — and its completeness check parses `chart-api.d.ts` INDEPENDENTLY
// (a different reader, a different failure mode) rather than re-running the generator and agreeing
// with itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CHART_DOORS, CHART_DOOR_BY_NAME, CHART_EVENTS } from './chart-doors.generated.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const CHART_API_SOURCE = process.env.CHART_API_SOURCE;
const DTS = fs.readFileSync(path.join(ROOT, 'src/chart/chart-api.d.ts'), 'utf8');

/** An INDEPENDENT read of the interface body: slice `export interface ChartApi {` → the first
 *  column-0 `}`, then take every member line that opens a call signature. Deliberately naive —
 *  it agrees with the generator only if both are right about the same file. */
function membersByHand() {
  const start = DTS.indexOf('export interface ChartApi {');
  assert.ok(start > 0, 'the interface is where the generator says it is');
  const end = DTS.indexOf('\n}', start);
  const body = DTS.slice(start, end);
  const names = new Set();
  for (const line of body.split('\n')) {
    const m = /^ {2}([A-Za-z_]\w*)\s*(?:<[^>]*>)?\(/.exec(line);
    if (m) names.add(m[1]);
  }
  return names;
}

test('completeness: every ChartApi method is a door, and nothing else is', () => {
  const byHand = membersByHand();
  const derived = new Set(CHART_DOORS.map((d) => d.name));
  assert.ok(byHand.size > 40, `the hand parse found ${byHand.size} members — it should see the whole surface`);
  assert.deepEqual([...derived].sort(), [...byHand].sort());
});

test('answers is HOW a door answers, read off the RETURN TYPE — never off a name list', () => {
  for (const d of CHART_DOORS) {
    const t = (/^Promise<(.+)>$/.exec(d.returns) || [null, d.returns])[1].trim();
    const expected = t === 'SetTableResult' ? 'verdict' : t === 'void' ? 'nothing' : 'value';
    assert.equal(d.answers, expected, `${d.name} returns ${d.returns}`);
  }
  // ★ a Promise is the same door as what it settles to — asynchrony is HOW a door answers, never
  // WHAT it is. setAsset/setTimeframe filed as queries until this held.
  assert.equal(CHART_DOOR_BY_NAME.get('setAsset').answers, 'nothing');
  assert.equal(CHART_DOOR_BY_NAME.get('setTimeframe').answers, 'nothing');
  // …and all three families are actually populated (a classification that only ever answers one
  // value would pass the rule above while saying nothing)
  const fams = new Set(CHART_DOORS.map((d) => d.answers));
  assert.deepEqual([...fams].sort(), ['nothing', 'value', 'verdict']);
});

test('★ side is a SEPARATE question from family — and it is a capability, so it is declared', () => {
  // Found by the SetChart battery: classifying the read/write split by return type filed
  // setScaleMode, setType, set3DRotation, addInstance and undo as reads because they answer a
  // value. They mutate. A capability boundary decided by an accident of signature is a security
  // boundary decided by an accident of signature, so the ambiguous ones carry an explicit @ctl /
  // @read in their own JSDoc and the generator REFUSES to emit a door that is silent about it.
  for (const d of CHART_DOORS) assert.ok(d.side === 'ctl' || d.side === 'read', `${d.name} has a side`);
  for (const name of ['setScaleMode', 'setType', 'set3DRotation', 'addInstance', 'undo', 'timeScale']) {
    const d = CHART_DOOR_BY_NAME.get(name);
    assert.equal(d.side, 'ctl', `${name} writes`);
    assert.equal(d.answers, 'value', `${name} also answers — the two facts are independent`);
  }
  for (const name of ['getState', 'canSetType', 'subscribe', 'isIntroPlaying', 'list3DZSources']) {
    assert.equal(CHART_DOOR_BY_NAME.get(name).side, 'read', `${name} only observes`);
  }
  // every void / SetTableResult door is a write, with no tag needed — the inference covers the 90%
  for (const d of CHART_DOORS) {
    const t = (/^Promise<(.+)>$/.exec(d.returns) || [null, d.returns])[1].trim();
    if (t === 'void' || t === 'SetTableResult') assert.equal(d.side, 'ctl', `${d.name}`);
  }
});

test('the §9.6 LOUD doors answer a VERDICT — the contract flux mirrors verbatim', () => {
  const validated = new Set(CHART_DOORS.filter((d) => d.answers === 'verdict').map((d) => d.name));
  for (const name of ['setTable', 'setBoxes', 'updateLastBox', 'setOverlayMarkers', 'setDataLabels',
                      'setHeatGrid', 'appendHeatColumns', 'updateHeatColumn']) {
    assert.ok(validated.has(name), `${name} answers {ok}|{ok:false,errors[]}`);
    assert.equal(CHART_DOOR_BY_NAME.get(name).returns, 'SetTableResult');
  }
});

test('shape: params carry names, printed types and optionality; `required` is the caller\'s arity', () => {
  const dl = CHART_DOOR_BY_NAME.get('setDataLabels');
  assert.equal(dl.params.length, 2);
  assert.equal(dl.params[0].name, 'points');
  assert.equal(dl.params[0].optional, false);
  assert.equal(dl.params[1].name, 'opts');
  assert.equal(dl.params[1].optional, true);
  assert.deepEqual(dl.required, ['points'], 'the NAMES of the required fields, so a refusal can name one');
  assert.match(dl.params[1].type, /sizePx/, 'the printed type is the .d.ts text, not a widened stand-in');
  // a door with no parameters at all still reports an arity
  assert.deepEqual(CHART_DOOR_BY_NAME.get('fitContent').required, []);
});

test('the index covers every door exactly once, and emission is deterministic', () => {
  assert.equal(CHART_DOOR_BY_NAME.size, CHART_DOORS.length, 'no duplicate names collapsed the map');
  for (const d of CHART_DOORS) assert.equal(CHART_DOOR_BY_NAME.get(d.name), d);
  const names = CHART_DOORS.map((d) => d.name);
  assert.deepEqual(names, [...names].sort(), 'sorted by name — a re-generate produces the same bytes');
});

test('every door carries its human voice — the doc flux surfaces in completion and refusals', () => {
  // This started RED: 30 of the 65 doors had no JSDoc at all (the viewport, 3D, drawing-tool and
  // undo groups sat under a section banner with nothing per door), so flux would have offered a
  // third of the chart's surface as bare names. They are written now, and the assertion is the
  // strong one rather than a tolerance — a door added without a sentence fails here.
  const mute = CHART_DOORS.filter((d) => d.doc.length === 0).map((d) => d.name);
  assert.deepEqual(mute, [], 'a door with no JSDoc reaches flux as a name with no meaning');
  for (const d of CHART_DOORS) {
    assert.ok(!d.doc.includes('*/'), `${d.name}: the comment terminator leaked into the doc`);
    assert.ok(!/\n/.test(d.doc), `${d.name}: the doc is one collapsed line`);
    assert.ok(d.section.length > 0, `${d.name}: every door sits under a section banner`);
    assert.ok(!/@(ctl|read)\b/.test(d.doc), `${d.name}: the capability tag is metadata, not prose the author reads`);
  }
});

// ── the READ vocabulary: the events ──────────────────────────────────────────────────────────

/** every `emit('…')` the chart instance's own sources make — the ENGINE's truth, read from the
 *  engine rather than from the description that is supposed to mirror it. */
function emittedByHand(sourceRoot) {
  const dirs = ['src/chart', 'src/chart-3d'];
  const names = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(sourceRoot, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { walk(rel); continue; }
      if (!e.name.endsWith('.ts') || e.name.endsWith('.d.ts')) continue;
      const src = fs.readFileSync(path.join(sourceRoot, rel), 'utf8');
      for (const m of src.matchAll(/\bemit\(\s*'([A-Za-z0-9]+)'/g)) names.add(m[1]);
    }
  };
  for (const d of dirs) walk(d);
  return names;
}

test('events: the ChartEvent union IS what the engine emits — both directions', {
  skip: CHART_API_SOURCE ? false : 'Set CHART_API_SOURCE to a local chart-api checkout to cross-check the engine.',
}, () => {
  // The shape this replaced was `subscribe(event: string)` plus a comment naming eight events
  // while the engine emitted twenty-four: sixteen reachable, undocumented, and a mistyped name
  // bought silence forever. The union is the description now, and this holds it to the emitter.
  const emitted = emittedByHand(path.resolve(CHART_API_SOURCE));
  const declared = new Set(CHART_EVENTS.map((e) => e.name));
  assert.ok(emitted.size > 15, `the source scan found ${emitted.size} emit sites — it should see the whole bus`);
  const undeclared = [...emitted].filter((n) => !declared.has(n)).sort();
  assert.deepEqual(undeclared, [], 'the engine emits an event the ChartEvent union does not name');
  const unemitted = [...declared].filter((n) => !emitted.has(n)).sort();
  assert.deepEqual(unemitted, [], 'the union names an event nothing emits — a subscriber would wait forever');
});

test('events: each one carries the sentence a subscriber needs, and the order is the .d.ts\'s', () => {
  for (const e of CHART_EVENTS) {
    assert.ok(e.doc.length > 0, `${e.name} has no description`);
    assert.ok(!/\n/.test(e.doc));
    // Review pass 2 — the TWIN of the `@ctl`/`@read` assertion on doors, which was missing here:
    // the tempo is metadata the generator strips, not prose a subscriber reads.
    assert.ok(!/@(level|edge)\b/.test(e.doc), `${e.name}: the tempo tag leaked into the doc`);
    assert.ok(e.tempo === 'level' || e.tempo === 'edge', `${e.name} declares a tempo`);
  }
  // …and the classification actually discriminates. A tempo that only ever answered one value
  // would satisfy every assertion above while saying nothing, and `.throttle()` would then be
  // either universally refused or universally lossy.
  const tempos = new Set(CHART_EVENTS.map((e) => e.tempo));
  assert.deepEqual([...tempos].sort(), ['edge', 'level']);
  // the case that decided the rule: an index RANGE cannot be coalesced
  assert.equal(CHART_EVENTS.find((e) => e.name === 'barsAppended').tempo, 'edge');
  assert.equal(CHART_EVENTS.find((e) => e.name === 'crosshairMove').tempo, 'level');
  const names = CHART_EVENTS.map((e) => e.name);
  assert.equal(new Set(names).size, names.length, 'no duplicate event names');
  assert.equal(names[0], 'ready', 'declaration order is preserved (grouped by concern, not sorted)');
});
