// chart-ctl.test.mjs — ⑦(1b) `Chart(…)`: the write capability of `chartView`.
// Run: node --test src/flux/display/chart-ctl.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createChartCtl, CHART_CTL_DOORS, CHART_READ_DOORS, CHART_CTL_ERROR_CODES, CHART_CTL_MAX_PENDING,
  signatureOf, describeChartCtl, describeChartRead,
} from './chart-ctl.ts';
import { CHART_DOORS, CHART_DOOR_BY_NAME, CHART_EVENTS } from '../../core/chart-doors.generated.ts';

/** a chart stand-in that records what it was asked and answers what the test tells it to. */
const KNOWN = new Set(CHART_DOORS.map((d) => d.name));
function fakeChart(answers = {}) {
  const calls = [];
  return new Proxy({ calls }, {
    get(_t, prop) {
      if (prop === 'calls') return calls;
      if (typeof prop !== 'string') return undefined;
      if (!(prop in answers) && !KNOWN.has(prop)) return undefined;   // an unmounted door stays absent
      return (...args) => { calls.push({ door: prop, args }); return answers[prop]; };
    },
  });
}
const ctl = (chart) => createChartCtl(() => chart);

// ── the call, and what it must not touch ─────────────────────────────────────────────────────

test('a NAMED payload reaches the door in the door\'s own parameter order, untouched', async () => {
  const chart = fakeChart({ setDataLabels: { ok: true } });
  const pts = [{ x: 3, y: 1, text: 'spring' }];
  const r = await ctl(chart)('SetDataLabels', { points: pts, opts: { sizePx: 11 } });
  assert.deepEqual(r, { ok: true, value: null }, 'a verdict door\'s bare {ok:true} is normalised to the one success shape');
  assert.equal(chart.calls[0].door, 'setDataLabels', 'the constructor is the door name, verbatim');
  assert.equal(chart.calls[0].args[0], pts, 'the SAME array — nothing is copied or reshaped on the way in');
  assert.deepEqual(chart.calls[0].args[1], { sizePx: 11 });
});

test('one parameter is ANONYMOUS — and one means one DECLARED, not one supplied', async () => {
  const chart = fakeChart({ appendBars: undefined });
  await ctl(chart)('AppendBars', [{ t: 1, o: 1, h: 2, l: 0, c: 1 }]);
  assert.equal(chart.calls[0].args.length, 1);
  // setAsset(asset, tf?) declares TWO, so it is a record even when the timeframe is omitted. The
  // shorter rule — anonymous whenever one field is supplied — cannot tell a record PAYLOAD from a
  // field bag, and a crisp rule that is occasionally verbose beats a clever one occasionally wrong.
  const a = fakeChart({ setAsset: undefined });
  assert.equal((await ctl(a)('SetAsset', 'btc')).errors[0].code, 'bad-payload');
  await ctl(a)('SetAsset', { asset: 'btc' });
  assert.deepEqual(a.calls[0].args, ['btc']);
  // …even when the single payload IS a record: one payload has no sibling to be confused with
  const grid = fakeChart({ setHeatGrid: { ok: true } });
  const spec = { values: [1, 2], columns: 1, rows: 2 };
  await ctl(grid)('SetHeatGrid', spec);
  assert.equal(grid.calls[0].args[0], spec, 'the record IS the payload, not a bag of fields');
});

test('no parameter takes NO payload, and offering one is a refusal (a typo, not a courtesy)', async () => {
  const chart = fakeChart({ fitContent: undefined });
  assert.deepEqual(await ctl(chart)('FitContent'), { ok: true, value: null });
  const r = await ctl(chart)('FitContent', { start: 0 });
  assert.equal(r.errors[0].code, 'bad-payload');
});

test('a trailing optional stays ABSENT rather than becoming an undefined hole', async () => {
  const chart = fakeChart({ crosshairAtTime: undefined });
  await ctl(chart)('CrosshairAtTime', { time: 1700000000 });
  assert.equal(chart.calls[0].args.length, 1, 'the door sees one argument, not two with a hole');
  await ctl(chart)('CrosshairAtTime', { time: 1700000000, price: 42 });
  assert.deepEqual(chart.calls[1].args, [1700000000, 42]);
});

// ── the refusals, which are the DX ───────────────────────────────────────────────────────────

test('a MISTYPED LABEL is caught and corrected — the reason payloads are records at all', async () => {
  // A positional call cannot tell `opts` from `optz`: it would silently drop the options and draw
  // labels at the default size, which is the worst kind of wrong because it looks deliberate.
  const r = await ctl(fakeChart())('SetDataLabels', { points: [], optz: { sizePx: 11 } });
  assert.equal(r.errors[0].code, 'unknown-field');
  assert.match(r.errors[0].message, /did you mean opts\?/);
});

test('a missing required field is named; a wrong payload shape is SHOWN how to write itself', async () => {
  const miss = await ctl(fakeChart())('SetVisibleRange', { start: 0 });
  assert.equal(miss.errors[0].code, 'missing-field');
  assert.match(miss.errors[0].message, /is missing end/);
  const shape = await ctl(fakeChart())('SetVisibleRange', [0, 240]);
  assert.equal(shape.errors[0].code, 'bad-payload');
  assert.match(shape.errors[0].message, /SetVisibleRange\(start: …, end: …\)/, 'the message is the line to type');
});

test('an unknown command is answered with the name the author meant', async () => {
  const set = ctl(fakeChart());
  const typo = await set('SetDataLabel', { points: [] });
  assert.equal(typo.errors[0].code, 'unknown-command');
  assert.match(typo.errors[0].message, /did you mean SetDataLabels\?/);
  const nonsense = await set('Zzzzzzzz');
  assert.equal(nonsense.errors[0].code, 'unknown-command');
  assert.doesNotMatch(nonsense.errors[0].message, /did you mean/, 'silence beats a confident wrong suggestion');
});

test('a chart:read door is refused, and told where it lives', async () => {
  const r = await ctl(fakeChart())('GetState');
  assert.equal(r.errors[0].code, 'not-a-command');
  assert.match(r.errors[0].message, /chart:read/);
});

test('no chart mounted, and a door that THREW, both refuse — neither escapes as an exception', async () => {
  const none = await createChartCtl(() => null)('FitContent');
  assert.equal(none.errors[0].code, 'no-chart');
  // [R32] `undefined` = un champ de classe pas encore initialisé (l'idiome le plus courant) :
  // refuse comme null — avant, TypeError synchrone à la lecture de propriété (rejouée)
  const undef = await createChartCtl(() => undefined)('FitContent');
  assert.equal(undef.errors[0].code, 'no-chart', 'resolve() -> undefined refuse, ne throw jamais');
  const thrower = createChartCtl(() => new Proxy({}, { get: () => () => { throw new Error('kaboom'); } }));
  const r = await thrower('FitContent');
  assert.equal(r.errors[0].code, 'door-threw', 'a door breaking §9.6 becomes a refusal, never a throw into an update');
  assert.match(r.errors[0].message, /kaboom/);
});

test('every refusal this module makes is one of its DECLARED codes', async () => {
  const calls = [
    ['Zzzz', undefined], ['GetState', undefined], ['FitContent', { x: 1 }],
    ['SetVisibleRange', { start: 0 }], ['SetDataLabels', { points: [], optz: 1 }],
    ['SetVisibleRange', [0, 1]],
  ];
  for (const [c, p] of calls) {
    const r = await createChartCtl(() => null)(c, p);
    assert.equal(r.ok, false);
    assert.ok(CHART_CTL_ERROR_CODES.includes(r.errors[0].code), `${r.errors[0].code} is declared`);
  }
});

// ── the contract that crosses the membrane ───────────────────────────────────────────────────

test('a refusal crosses back VERBATIM — codes, messages, channels, sampled rows, same objects', async () => {
  const refusal = { ok: false, errors: [
    { channel: 'x', code: 'bad-index', message: 'x must be an integer bar index in [0, 600)', rows: [4, 9] },
  ] };
  const chart = fakeChart({ setDataLabels: refusal });
  const r = await ctl(chart)('SetDataLabels', { points: [{ x: 1e9, y: 1, text: 'x' }] });
  assert.deepEqual(r, refusal);
  assert.equal(r.errors[0], refusal.errors[0], 'the very same error object — not a rebuilt one');
});

test('an async door is awaited, and the fulfilled shape is ALWAYS the same one', async () => {
  let settled = false;
  const chart = fakeChart({ setAsset: new Promise((res) => setTimeout(() => { settled = true; res(undefined); }, 10)) });
  assert.deepEqual(await ctl(chart)('SetAsset', { asset: 'eth' }), { ok: true, value: null });
  assert.equal(settled, true, 'the promise settled before the caller saw ok');
  // a door that ANSWERS rides its value back in the same shape — `value: null` is flux's `na`
  assert.deepEqual(await ctl(fakeChart({ setScaleMode: 'log' }))('SetScaleMode', 'log'), { ok: true, value: 'log' });
});

// ── the LAW, and the naming decisions ────────────────────────────────────────────────────────

test('THE LAW — this module names not one door: the vocabulary is derived or it is nothing', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, 'chart-ctl.ts'), 'utf8');
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const named = CHART_DOORS.map((d) => d.name).filter((n) => new RegExp(`['"\`]${n}['"\`]`).test(code));
  assert.deepEqual(named, [], 'a door name is quoted in chart-ctl.ts — derive it, do not type it');
  const ctors = CHART_DOORS.map((d) => d.fluxName).filter((n) => new RegExp(`['"\`]${n}['"\`]`).test(code));
  assert.deepEqual(ctors, [], 'a constructor name is quoted too — those come from the manifest as well');
});

test('★ the constructor is the door name VERBATIM — no mapping for an author to learn', () => {
  for (const d of CHART_DOORS) {
    assert.equal(d.fluxName, d.name.charAt(0).toUpperCase() + d.name.slice(1), `${d.name}`);
  }
  // and the noun envelope is what makes that possible: 22 of the 45 commands carry a verb that is
  // not `set`, so a `SetChart(…)` envelope would have been wrong for half the surface — and fixing
  // the stutter it caused meant renaming every constructor, which is a mapping to maintain.
  const notSet = CHART_CTL_DOORS.filter((d) => !/^set/.test(d.name));
  assert.ok(notSet.length >= 20, `${notSet.length} commands carry a verb that is not "set"`);
  for (const d of notSet) assert.ok(!/^Set/.test(d.fluxName), `${d.fluxName} kept its own verb`);
});

test('★ side is DECLARED, not inferred from the return type', () => {
  // setScaleMode/setType/set3DRotation/addInstance/undo/timeScale all write AND answer a value.
  // Classifying by return type filed them as reads — a capability boundary decided by an accident
  // of signature. The .d.ts declares them @ctl and the generator refuses a door that stays silent.
  for (const name of ['setScaleMode', 'setType', 'set3DRotation', 'addInstance', 'undo', 'timeScale']) {
    const d = CHART_DOOR_BY_NAME.get(name);
    assert.equal(d.side, 'ctl', `${name} writes`);
    assert.equal(d.answers, 'value', `${name} also answers — the two facts are independent`);
  }
  for (const name of ['getState', 'canSetType', 'subscribe', 'isIntroPlaying', 'list3DZSources']) {
    assert.equal(CHART_DOOR_BY_NAME.get(name).side, 'read', `${name} only observes`);
  }
});

test('signatures: none, anonymous, or the door\'s own labels', () => {
  assert.equal(signatureOf(CHART_DOOR_BY_NAME.get('fitContent')), 'FitContent');
  assert.equal(signatureOf(CHART_DOOR_BY_NAME.get('appendBars')), 'AppendBars(bars)');
  assert.equal(signatureOf(CHART_DOOR_BY_NAME.get('setAsset')), 'SetAsset(asset, tf?)');
  assert.equal(signatureOf(CHART_DOOR_BY_NAME.get('setVisibleRange')), 'SetVisibleRange(start, end)');
});

test('the two halves partition the surface, and each describes itself from the one manifest', () => {
  const ctlNames = new Set(CHART_CTL_DOORS.map((d) => d.name));
  const readNames = new Set(CHART_READ_DOORS.map((d) => d.name));
  assert.equal([...ctlNames].filter((n) => readNames.has(n)).length, 0, 'no door is on both sides');
  assert.equal(ctlNames.size + readNames.size, CHART_DOORS.length, 'and every door is on one');
  const write = describeChartCtl(), read = describeChartRead();
  for (const d of CHART_CTL_DOORS) assert.ok(write.includes(`Chart(${signatureOf(d)})`), `${d.fluxName} is commandable`);
  for (const d of CHART_READ_DOORS) assert.ok(read.includes(signatureOf(d)), `${d.fluxName} is askable`);
  for (const e of CHART_EVENTS) {
    assert.ok(read.includes(e.name), `${e.name} is observable`);
    assert.ok(!write.includes(`Chart(${e.name})`), `${e.name} is not a command`);
    // …and the palette says which ones REFUSE `.throttle()` before an author tries. Pinned in pass
    // 1: nothing held this, so the marker could have stopped rendering and the only signal left
    // would have been a refusal an author could have foreseen.
    assert.equal(read.includes(`${e.name} [edge]`), e.tempo === 'edge', `${e.name} is marked iff it is an edge`);
  }
  assert.match(read, /\.throttle\(\) is refused/, 'and the legend explains what the marker means');
  for (const s of new Set(CHART_CTL_DOORS.map((d) => d.section))) assert.ok(write.includes(`── ${s} ──`), `the ${s} group is titled`);
});

// ── ⑦(2): the live lane — order, the bound, and what must never be copied ────────────────────

/** drain every queued microtask AND let one macrotask turn pass, so an assertion about "what has
 *  reached the chart by now" is about a settled state rather than a race with the scheduler. */
const drain = () => new Promise((r) => setTimeout(r, 0));

test('★ commands apply in the ORDER the program emitted them — a sync door cannot overtake an async one', async () => {
  // `cmds: [ Chart(SetAsset(…)), Chart(FitContent) ]` with an unserialized dispatcher fits the OLD
  // data: fitContent returns long before the asset load settles. This is the whole reason the
  // "rate-limit" question turned out to be an ORDER question.
  let release;
  const chart = fakeChart({
    setAsset: new Promise((r) => { release = r; }),
    fitContent: undefined,
    appendBars: undefined,
  });
  const c = ctl(chart);
  const inflight = [c('SetAsset', { asset: 'eth' }), c('FitContent'), c('AppendBars', [{ t: 1 }])];
  await drain();
  assert.deepEqual(chart.calls.map((x) => x.door), ['setAsset'],
    'the two synchronous doors are WAITING — they did not run past the load');
  release(undefined);
  const results = await Promise.all(inflight);
  assert.deepEqual(chart.calls.map((x) => x.door), ['setAsset', 'fitContent', 'appendBars'],
    'and they land in emission order once it settles');
  assert.ok(results.every((r) => r.ok), 'every one of them applied');
});

test('★ the order lives in ONE dispatcher — the scope of the guarantee, stated', async () => {
  // Review pass 2. The guarantee is per-dispatcher, and building one per command loses it entirely
  // and silently. That is the right SCOPE — "emission order" only means anything inside one
  // `update`, and serializing per CHART would make one island wait behind another island's asset
  // switch — but nothing said so, and nothing tripped if a refactor started building them per call.
  let release;
  const chart = fakeChart({ setAsset: new Promise((r) => { release = r; }), fitContent: undefined });
  const one = ctl(chart);
  one('SetAsset', { asset: 'eth' }); one('FitContent');
  await drain();
  assert.deepEqual(chart.calls.map((x) => x.door), ['setAsset'], 'ONE dispatcher: the fit waits');
  release(undefined);
  await drain();

  const per = fakeChart({ setAsset: new Promise(() => {}), fitContent: undefined });
  ctl(per)('SetAsset', { asset: 'eth' });
  ctl(per)('FitContent');
  await drain();
  assert.deepEqual(per.calls.map((x) => x.door), ['setAsset', 'fitContent'],
    'a dispatcher PER COMMAND has no shared queue, so the fit runs straight through — build one per island and keep it');
});

test('the in-order queue is BOUNDED, and overflowing REFUSES loudly — it never drops', async () => {
  let release;
  const chart = fakeChart({ setAsset: new Promise((r) => { release = r; }), fitContent: undefined });
  const c = ctl(chart);
  const queued = [c('SetAsset', { asset: 'eth' })];
  while (queued.length < CHART_CTL_MAX_PENDING) queued.push(c('FitContent'));
  const over = await c('FitContent');
  assert.equal(over.ok, false);
  assert.equal(over.errors[0].code, 'queue-full', 'a wedged door is visible, not silent');
  assert.match(over.errors[0].message, /not applied/, 'and the refusal says the command did NOT happen');
  release(undefined);
  const results = await Promise.all(queued);
  assert.ok(results.every((r) => r.ok), 'everything ACCEPTED was applied — the bound refuses at the door, never mid-queue');
  assert.equal(chart.calls.length, CHART_CTL_MAX_PENDING, 'exactly the accepted commands reached the chart');
  assert.equal((await c('FitContent')).ok, true, 'and it is a DEPTH, not a latch — it clears when the queue drains');
});

test('★ zero-copy: a live payload reaches the door BY IDENTITY — the three zeros on the tick path', async () => {
  // A producer hands AppendHeatColumns a full column every tick. A defensive copy in the membrane
  // would be a per-tick allocation of the entire payload on the one path where it hurts most, and
  // it is the kind of line that gets added later "for safety" — so it is pinned.
  const chart = fakeChart({ appendHeatColumns: { ok: true }, setDataLabels: { ok: true } });
  const c = ctl(chart);
  const col = new Float64Array(4096);
  await c('AppendHeatColumns', col);
  assert.ok(Object.is(chart.calls[0].args[0], col), 'the very same buffer crossed — nothing was copied');
  const points = [{ x: 0, y: 0, text: 'a' }], opts = { sizePx: 11 };
  await c('SetDataLabels', { points, opts });
  assert.ok(Object.is(chart.calls[1].args[0], points), 'a record is DESTRUCTURED; its values are not rebuilt');
  assert.ok(Object.is(chart.calls[1].args[1], opts));
});

test('★ a DESTROYED chart refuses — a revoked proxy throws on every access, and must not escape', async () => {
  // Review pass 1, and the twin of the [R32] finding above: that fix widened the null check to
  // `== null`, which covers a resolver ANSWERING undefined — but the door PROBE still sat outside
  // the guard, so a target whose property ACCESS throws rejected the promise instead of refusing.
  // A revoked proxy is what a defensive embedder hands back after destroy(), and every access on
  // one throws. The whole class is closed now, not the one instance.
  const { proxy, revoke } = Proxy.revocable({ fitContent() {} }, {});
  revoke();
  const r = await createChartCtl(() => proxy)('FitContent');
  assert.equal(r.ok, false, 'it refuses instead of rejecting');
  assert.equal(r.errors[0].code, 'no-chart');
  assert.match(r.errors[0].message, /revoked/, 'and the message names the real cause');
  const hostile = await createChartCtl(() => new Proxy({}, { get() { throw new Error('getter exploded'); } }))('FitContent');
  assert.equal(hostile.errors[0].code, 'no-chart');
  assert.match(hostile.errors[0].message, /getter exploded/);
});

test('a resolver that THROWS refuses like an absent chart, and names the real cause', async () => {
  // the resolver belongs to the EMBEDDER. If it throws we genuinely cannot tell whether a chart is
  // there, which is what no-chart means — but an embedder bug must not read as an empty pane.
  const r = await createChartCtl(() => { throw new Error('pane torn down mid-resolve'); })('FitContent');
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, 'no-chart');
  assert.match(r.errors[0].message, /pane torn down mid-resolve/);
});

test('[R33] — une LECTURE jetante (getter paresseux, façade Proxy, payload hostile) refuse, ne throw jamais', async () => {
  const lazy = { get fitContent() { throw new TypeError('lazy door'); } };
  const r1 = await createChartCtl(() => lazy)('FitContent');
  assert.equal(r1.errors[0].code, 'no-chart', 'getter jetant sur la cible → refus (avant : TypeError à travers la membrane)');
  const strict = new Proxy({}, { get: () => { throw new RangeError('facade strict'); } });
  const r2 = await createChartCtl(() => strict)('FitContent');
  assert.equal(r2.errors[0].code, 'no-chart', 'Proxy get jetant → refus');
  const chart = { setVisibleRange: (a, b) => { void a; void b; } };
  const evil = new Proxy({}, { ownKeys: () => { throw new RangeError('ownKeys'); }, getOwnPropertyDescriptor: () => { throw new RangeError('gopd'); } });
  const r3 = await createChartCtl(() => chart)('SetVisibleRange', evil);
  assert.equal(r3.errors[0].code, 'bad-payload', 'payload Proxy jetant → refus');
  // [R33] hasOwn : les champs HÉRITÉS ne nourrissent plus la porte (avant : [7, 9] servis)
  const r4 = await createChartCtl(() => chart)('SetVisibleRange', Object.create({ start: 7, end: 9 }));
  assert.equal(r4.errors[0].code, 'missing-field', 'payload prototype-only → missing-field (own-only)');
});

test('[R37] — le VERDICT est une donnée d\'embedder : getter ok / trap has jetants → REFUS door-threw, jamais une évasion, sync ET async', async () => {
  // Mesuré pré-fix : le try s'arrêtait à l'appel de porte — `'ok' in out` (un trap has) et
  // `verdict.ok` (un getter) se lisaient DEHORS ; un verdict jetant s'échappait en exception
  // crue, et le vecteur proxy-révoqué du fix ⑦ n'était contenu que par accident (la sonde
  // thenable trébuchait la première, dans le try).
  const gOk = { fitContent: () => ({ get ok() { throw new TypeError('verdict getter exploded'); } }) };
  const r1 = await createChartCtl(() => gOk)('FitContent');
  assert.equal(r1.ok, false);
  assert.equal(r1.errors[0].code, 'door-threw', 'getter ok jetant → refus en VALEUR');
  assert.match(r1.errors[0].message, /verdict/, 'le message nomme la lecture du verdict');
  const hHas = { fitContent: () => new Proxy({}, { has: () => { throw new RangeError('has trap exploded'); } }) };
  const r2 = await createChartCtl(() => hHas)('FitContent');
  assert.equal(r2.errors[0].code, 'door-threw', 'trap has jetant (l\'opérateur in) → refus en VALEUR');
  const aOk = { fitContent: async () => ({ get ok() { throw new TypeError('async ok getter'); } }) };
  const r3 = await createChartCtl(() => aOk)('FitContent');
  assert.equal(r3.errors[0].code, 'door-threw', 'la voie ASYNC passe par la même lecture gardée');
  // contrôles : un verdict sain traverse VERBATIM dans les deux sens
  assert.deepEqual(await createChartCtl(() => ({ fitContent: () => ({ ok: true }) }))('FitContent'), { ok: true, value: null });
  const ref = await createChartCtl(() => ({ fitContent: () => ({ ok: false, errors: [{ code: 'x', message: 'y' }] }) }))('FitContent');
  assert.equal(ref.errors[0].code, 'x', 'un refus de porte reste verbatim');
});

test('[R37] — un message de refus DÉCRIT, n\'évalue jamais : commande hostile → refus en VALEUR aux DEUX sites (unknown-command, queue-full sync)', async () => {
  // Mesuré pré-fix : `${String(command)}` évaluait le toPrimitive de la valeur refusée —
  // unknown-command REJETAIT la promesse, et queue-full (construit AVANT toute promesse)
  // jetait en SYNCHRONE, cassant « So: a Promise, always ».
  const hostile = { [Symbol.toPrimitive]() { throw new TypeError('BOOM'); } };
  const r1 = await createChartCtl(() => ({}))(hostile);
  assert.equal(r1.ok, false);
  assert.equal(r1.errors[0].code, 'unknown-command');
  assert.match(r1.errors[0].message, /a object/, 'décrit par typeof, jamais évalué');
  // queue-full : saturer le dispatcher sur une porte qui ne répond pas, puis déborder AVEC l'hostile
  let release;
  const gate = new Promise((res) => { release = res; });
  const c = createChartCtl(() => ({ fitContent: () => gate }));
  const queued = [];
  for (let i = 0; i < CHART_CTL_MAX_PENDING; i++) queued.push(c('FitContent'));
  let overflow;
  assert.doesNotThrow(() => { overflow = c(hostile); }, 'le site SYNCHRONE ne jette plus');
  const rOver = await overflow;
  assert.equal(rOver.errors[0].code, 'queue-full');
  assert.match(rOver.errors[0].message, /a object/);
  release({ ok: true });
  await Promise.all(queued);
});

/** [R38] les vecteurs qui échappaient à thrownText : instanceof MARCHE le prototype (un proxy
 *  révoqué y jette), `.message` est une LECTURE (getter jetant), et un message non-string
 *  faisait jeter le template literal du SITE D'APPEL — le commentaire [R37] nommait le piège
 *  sans le fermer. */
const hostileThrowables = () => {
  class BoomError extends Error { get message() { throw new RangeError('subclass getter'); } }
  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  revoke();
  return [
    ['sous-classe d\'Error à getter message jetant', new BoomError()],
    ['héritier nu d\'Error.prototype, getter jetant', Object.create(Error.prototype, { message: { get() { throw new RangeError('heir getter'); } } })],
    ['proxy RÉVOQUÉ (instanceof jette lui-même)', revoked],
    ['proxy dont get(message) jette', new Proxy({}, { get() { throw new TypeError('trap'); } })],
    ['vraie Error au message Symbol (le template du site d\'appel jetait)', Object.assign(new Error(), { message: Symbol('boom') })],
  ];
};

test('[R38] — thrownText est TOTAL : les 4 voix ctl refusent en VALEUR sur tout jeté hostile — jamais une évasion, jamais un message non-string', async () => {
  for (const [label, V] of hostileThrowables()) {
    const voices = [
      ['no-chart', () => createChartCtl(() => { throw V; })('FitContent')],
      ['door-threw', () => createChartCtl(() => ({ fitContent: () => { throw V; } }))('FitContent')],
      ['door-threw', () => createChartCtl(() => ({ fitContent: () => ({ get ok() { throw V; } }) }))('FitContent')],
      ['bad-payload', () => createChartCtl(() => ({ setVisibleRange: () => {} }))('SetVisibleRange', new Proxy({}, { ownKeys() { throw V; }, getOwnPropertyDescriptor() { throw V; } }))],
    ];
    for (const [code, run] of voices) {
      const r = await run();                         // RÉSOUT — pré-fix : la promesse REJETAIT
      assert.equal(r.ok, false, `${label} / ${code} : refus en VALEUR`);
      assert.equal(r.errors[0].code, code, `${label} : la voix nomme son site`);
      assert.equal(typeof r.errors[0].message, 'string', `${label} : le message est une STRING — le template de l'appelant ne peut plus jeter`);
    }
  }
  // et le message CROSS-REALM est récupéré (pré-fix : « a object », l'information perdue)
  const x = await createChartCtl(() => { throw { message: 'cross-realm boom' }; })('FitContent');
  assert.match(x.errors[0].message, /cross-realm boom/, 'un message string se lit SANS instanceof');
});

test('[R38] — le refus traverse VERBATIM seulement s\'il a la FORME qu\'il annonce : errors absent/pourri/jetant → refus NOMMÉ, errors[0].code toujours lisible', async () => {
  // Mesuré pré-fix : {ok:false} nu, errors:'boom', [null], un getter errors JETANT, un objet
  // à prototype nul — tous traversaient sous le TYPE `{ok:false; errors: readonly
  // ChartRefusal[]}`, et la PREMIÈRE lecture de errors[0].code jetait chez le consommateur
  // (une porte d'un seul côté, la classe [R30]).
  const rots = [
    ['{ok:false} nu', { ok: false }],
    ['errors est une string', { ok: false, errors: 'boom' }],
    ['errors est vide', { ok: false, errors: [] }],
    ['errors: [null]', { ok: false, errors: [null] }],
    ['errors: [{code sans message}]', { ok: false, errors: [{ code: 'x' }] }],
    ['getter errors jetant', { ok: false, get errors() { throw new TypeError('errors getter'); } }],
    ['objet à prototype nul', Object.assign(Object.create(null), { ok: false })],
  ];
  for (const [label, verdict] of rots) {
    const r = await createChartCtl(() => ({ fitContent: () => verdict }))('FitContent');
    assert.equal(r.ok, false, label);
    assert.equal(r.errors[0].code, 'door-threw', `${label} : le refus illisible est NOMMÉ, jamais deviné`);
    assert.match(r.errors[0].message, /readable reason|threw/, `${label} : et il dit pourquoi`);
  }
  // contrôle : un refus BIEN FORMÉ traverse verbatim — la porte exige la forme, ne réécrit pas
  const ok = await createChartCtl(() => ({ fitContent: () => ({ ok: false, errors: [{ code: 'custom', message: 'because' }] }) }))('FitContent');
  assert.equal(ok.errors[0].code, 'custom', 'la porte ne s\'approprie pas un refus lisible');
});
