// chart-binding.golden.test.mjs — ⑦(4) THE ACCEPTANCE GATE.
// Run: node --test src/flux/display/chart-binding.golden.test.mjs   (GOLDEN_UPDATE=1 to re-bless)
//
// The other batteries assert POINTS: this one photographs the whole observable surface. For every
// door family and every refusal either half of the membrane can produce, it records the call next
// to the exact value a `match` receives, and pins it as one artifact a reviewer reads top to
// bottom. The write half's rows are written as flux, because that syntax is settled; the read
// half's are the membrane call, because its flux constructor is not — see the golden's own
// `writtenAs` line, which says so rather than inventing one.
//
// The app-plane style the ⑦ plan named: value goldens, never pixels. Nothing here renders, nothing
// sleeps (rate shaping runs on a fake clock), and the LANGUAGE half of the same gate lives in
// `src/flux/lang/corpus/31-chart-binding.flux`, where the parser proves every one of these call
// sites is writable with no grammar change.
//
// Why a golden and not more assertions: a shape change — a second success form, a paraphrased
// refusal, a dropped `channel` — is invisible to a battery that never thought to look for it, and
// obvious as a diff. This file is the thing that would have caught "acceptances have two shapes"
// without anyone suspecting it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createChartCtl, CHART_CTL_ERROR_CODES, CHART_CTL_MAX_PENDING } from './chart-ctl.ts';
import { createChartRead, CHART_READ_ERROR_CODES } from './chart-read.ts';

const GOLDEN = path.join(import.meta.dirname, 'corpus', 'chart-binding-goldens.json');
const UPDATE = process.env.GOLDEN_UPDATE === '1';

/** a chart that answers whatever the case tells it to, and remembers what it was asked. */
function chartOf(answers) {
  const calls = [];
  const bus = new Map();
  const target = {
    subscribe(event, cb) {
      if (answers.__subscribeThrows) throw new Error('bus is gone');
      if (!bus.has(event)) bus.set(event, new Set());
      bus.get(event).add(cb);
      return () => { bus.get(event).delete(cb); };
    },
  };
  for (const [door, answer] of Object.entries(answers)) {
    if (door.startsWith('__')) continue;
    target[door] = (...args) => {
      calls.push({ door, args });
      if (typeof answer === 'function') return answer(...args);
      return answer;
    };
  }
  return { target, calls, emit: (e, p) => { for (const cb of [...(bus.get(e) ?? [])]) cb(p); } };
}

function fakeClock() {
  let t = 0;
  const timers = new Set();
  return {
    now: () => t,
    after(ms, fn) { const e = { at: t + ms, fn }; timers.add(e); return () => timers.delete(e); },
    advance(ms) {
      const to = t + ms;
      for (;;) {
        let next = null;
        for (const e of timers) if (e.at <= to && (next === null || e.at < next.at)) next = e;
        if (next === null) break;
        timers.delete(next); t = next.at; next.fn();
      }
      t = to;
    },
  };
}

/** the §9.6 refusal a real door makes — kept as ONE object so the golden shows it crossing whole. */
const DOOR_REFUSAL = {
  ok: false,
  errors: [{ channel: 'x', code: 'bad-index', message: 'x must be an integer bar index in [0, 600)', rows: [4, 9] }],
};

async function ctlCases() {
  const out = [];
  const say = (call, answer, note) => out.push(note === undefined ? { call, answer } : { call, answer, note });

  // ── the three door families, accepted ──
  {
    const { target } = chartOf({ fitContent: undefined });
    say('Chart(FitContent)', await createChartCtl(() => target)('FitContent'), 'answers nothing → value is flux\'s na');
  }
  {
    const { target } = chartOf({ appendBars: undefined });
    say('Chart(AppendBars(bars))', await createChartCtl(() => target)('AppendBars', [{ t: 1, o: 1, h: 2, l: 0, c: 1 }]),
      'one DECLARED parameter → the payload is anonymous');
  }
  {
    const { target } = chartOf({ setDataLabels: { ok: true } });
    say('Chart(SetDataLabels(points: pts, opts: {sizePx: 11}))',
      await createChartCtl(() => target)('SetDataLabels', { points: [{ x: 3, y: 1, text: 'spring' }], opts: { sizePx: 11 } }),
      'a §9.6 verdict door: its bare {ok:true} is normalised to the ONE fulfilled shape');
  }
  {
    const { target } = chartOf({ setScaleMode: 'log' });
    say('Chart(SetScaleMode(mode))', await createChartCtl(() => target)('SetScaleMode', 'log'),
      'it writes AND answers — side is declared @ctl, the answer rides back in the same shape');
  }
  {
    const { target } = chartOf({ setAsset: Promise.resolve(undefined) });
    say('Chart(SetAsset(asset: "eth"))', await createChartCtl(() => target)('SetAsset', { asset: 'eth' }),
      'async, awaited; setAsset(asset, tf?) DECLARES two parameters so it is a record either way');
  }

  // ── a door's own refusal, verbatim ──
  {
    const { target } = chartOf({ setDataLabels: DOOR_REFUSAL });
    const answer = await createChartCtl(() => target)('SetDataLabels', { points: [{ x: 1e9, y: 1, text: 'x' }] });
    say('Chart(SetDataLabels(points: [{x: 1e9, …}]))', answer,
      'VERBATIM: the door\'s channel, code, message and sampled rows cross untouched — no translation layer');
    assert.equal(answer.errors[0], DOOR_REFUSAL.errors[0], 'the very same object, not a rebuilt one');
  }

  // ── every refusal the membrane itself can make ──
  const { target: t } = chartOf({ fitContent: undefined, setDataLabels: { ok: true }, setVisibleRange: { ok: true },
    undo: () => { throw new Error('the drawing store is gone'); } });
  const c = createChartCtl(() => t);
  say('Chart(SetDatalabels(points: pts))', await c('SetDatalabels', { points: [] }), 'unknown-command, with the name that was meant');
  say('Chart(Frobnicate)', await c('Frobnicate'), 'unknown-command, too far from anything to guess — silence beats a wrong hint');
  say('Chart(GetState)', await c('GetState'), 'not-a-command: it exists, and it lives on the OTHER capability');
  say('Chart(SetVisibleRange(0, 240))', await c('SetVisibleRange', [0, 240]), 'bad-payload: two parameters take a record, and it shows the line');
  say('Chart(FitContent(true))', await c('FitContent', true), 'bad-payload: a nullary constructor takes none');
  say('Chart(SetVisibleRange(start: 0))', await c('SetVisibleRange', { start: 0 }), 'missing-field, named');
  say('Chart(SetDataLabels(points: pts, optz: {}))', await c('SetDataLabels', { points: [], optz: {} }),
    'unknown-field — the mistyped label a positional call could never have caught');
  say('Chart(Undo)', await c('Undo'), 'door-threw: a door that breaks §9.6 by throwing is surfaced as a refusal, never as an exception');
  say('Chart(FitContent)  [no chart mounted]', await createChartCtl(() => null)('FitContent'), 'no-chart');
  {
    const { proxy, revoke } = Proxy.revocable({ fitContent() {} }, {});
    revoke();
    say('Chart(FitContent)  [chart DESTROYED — a revoked proxy]', await createChartCtl(() => proxy)('FitContent'),
      'no-chart: reaching a destroyed chart throws on EVERY access, and the membrane refuses rather than rejecting');
  }
  {
    let release;
    const { target } = chartOf({ setAsset: new Promise((r) => { release = r; }), fitContent: undefined });
    const q = createChartCtl(() => target);
    const held = [q('SetAsset', { asset: 'eth' })];
    while (held.length < CHART_CTL_MAX_PENDING) held.push(q('FitContent'));
    say('Chart(FitContent)  [1024 already waiting]', await q('FitContent'),
      'queue-full: the in-order queue is BOUNDED, and it refuses loudly rather than dropping');
    release(undefined);
    await Promise.all(held);
  }
  return out;
}

function readCases() {
  const out = [];
  const say = (call, answer, note) => out.push(note === undefined ? { call, answer } : { call, answer, note });
  const clock = fakeClock();

  // ── deliveries ──
  {
    const { target, emit } = chartOf({});
    const got = [];
    const h = createChartRead(() => target, clock).observe('viewportChange', (p) => got.push(p));
    emit('viewportChange', { start: 0, end: 240 });
    emit('viewportChange', { start: 1, end: 241 });
    h.close();
    say('observe("viewportChange")', { opened: true, delivered: got }, 'unshaped: every edge crosses, payload by identity');
  }
  {
    const { target, emit } = chartOf({});
    const at = [];
    const h = createChartRead(() => target, clock).observe('crosshairMove', () => at.push(clock.now()), { throttleMs: 100 });
    const t0 = clock.now();
    for (let i = 0; i < 250; i++) { emit('crosshairMove', { bar: i }); clock.advance(1); }
    h.close();
    say('observe("crosshairMove", {throttleMs: 100})',
      { opened: true, deliveredAtMsFromStart: at.map((t) => t - t0) },
      'a @level event: leading edge immediately, then the window\'s LATEST payload every 100 ms');
  }
  {
    const { target, emit } = chartOf({});
    const got = [];
    const h = createChartRead(() => target, clock).observe('barsAppended', (p) => got.push(p));
    emit('barsAppended', { start: 600, end: 601 });
    emit('barsAppended', { start: 602, end: 602 });
    h.close();
    say('observe("barsAppended")', { opened: true, delivered: got },
      'an @edge event unshaped: both index ranges arrive, none collapsed');
  }

  // ── every refusal this half can make ──
  const { target } = chartOf({});
  const r = createChartRead(() => target, clock);
  say('observe("barsAppended", {throttleMs: 100})', r.observe('barsAppended', () => {}, { throttleMs: 100 }),
    'throttle-on-edge: coalescing index RANGES eats bars, so it is refused instead of done quietly');
  say('observe("barsApended")', r.observe('barsApended', () => {}), 'unknown-event, with the name that was meant');
  say('observe("nothingLikeThis")', r.observe('nothingLikeThis', () => {}), 'unknown-event, too far to guess');
  say('observe("rendered", {throttleMs: -1})', r.observe('rendered', () => {}, { throttleMs: -1 }), 'bad-throttle: refused, never coerced');
  say('observe("rendered", null)', r.observe('rendered', null), 'bad-deliver: gated at observe, never deferred to the first fire'); // [R35]
  say('observe("rendered")  [no chart mounted]', createChartRead(() => null, clock).observe('rendered', () => {}), 'no-chart');
  say('observe("rendered", deliver: na)', r.observe('rendered', undefined),
    'bad-deliver: a subscription with no sink could only ever look like an event that never fires');
  say('observe("rendered")  [chart DESTROYED — a revoked proxy]',
    createChartRead(() => { const { proxy, revoke } = Proxy.revocable({ subscribe() { return () => {}; } }, {}); revoke(); return proxy; }, clock)
      .observe('rendered', () => {}),
    'no-chart: every property access on a revoked proxy throws — it refuses rather than escaping');
  say('observe("rendered")  [bus throws]',
    createChartRead(() => chartOf({ __subscribeThrows: true }).target, clock).observe('rendered', () => {}), 'subscribe-threw');
  return out;
}

test('⑦(4) the acceptance gate — every family and every refusal, as a flux match sees them', async () => {
  const ctl = await ctlCases();
  const read = readCases();
  const rendered = JSON.stringify({
    note: 'GENERATED by chart-binding.golden.test.mjs — GOLDEN_UPDATE=1 to re-bless, after AUDITING the diff.',
    'chart:ctl': {
      writtenAs: 'flux, settled: `cmds: [ Chart(<DoorName>(<the door\'s own parameter names>)) ]`',
      cases: ctl,
    },
    'chart:read': {
      // deliberately NOT written as a flux constructor. The sealed catalogue names six chart
      // subscriptions for twenty-four events, the names do not correspond, and OnChartClick has no
      // backing event at all — so the sealed→engine mapping is a classification neither side can
      // derive, and it belongs to the app-plane runtime that owns the catalogue. Until it exists,
      // these rows show the SOURCE call, which is the thing this tier actually settles.
      writtenAs: 'the membrane call — the flux constructor for this half is the app-plane runtime\'s to choose',
      cases: read,
    },
  }, null, 1) + '\n';

  if (UPDATE) fs.writeFileSync(GOLDEN, rendered);
  // a golden that regenerates itself when missing is a tautology, not a gate — the same [R22] rule
  // the flux corpus applies.
  assert.ok(fs.existsSync(GOLDEN), `golden ABSENT — GOLDEN_UPDATE=1 to (re)create it`);
  assert.equal(rendered, fs.readFileSync(GOLDEN, 'utf8'), 'the observable surface moved (GOLDEN_UPDATE=1 after review)');
});

test('the gate COVERS the surface: every declared refusal code appears, and every acceptance is one shape', async () => {
  // A golden proves nothing about what it forgot to include, so completeness is asserted rather
  // than eyeballed — against the DECLARED code lists, so a new code cannot ship ungoldened.
  const ctl = await ctlCases(), read = readCases();
  const seen = new Set();
  for (const row of [...ctl, ...read]) if (row.answer.ok === false) for (const e of row.answer.errors) seen.add(e.code);
  for (const code of CHART_CTL_ERROR_CODES) assert.ok(seen.has(code), `${code} has no golden case`);
  for (const code of CHART_READ_ERROR_CODES) assert.ok(seen.has(code), `${code} has no golden case`);

  const shapes = new Set(ctl.filter((r) => r.answer.ok === true).map((r) => JSON.stringify(Object.keys(r.answer).sort())));
  assert.deepEqual([...shapes], ['["ok","value"]'], 'ONE fulfilled shape — a verdict door and a value door answer alike');
  assert.ok(ctl.some((r) => r.answer.ok === true && r.answer.value === null), 'and `na` is how a command that answers nothing says so');
  assert.ok(ctl.some((r) => r.answer.ok === true && r.answer.value !== null), 'while a door that answers rides its value back');
});
