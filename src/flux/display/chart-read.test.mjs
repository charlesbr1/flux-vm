// chart-read.test.mjs — ⑦(2) `chart:read`: the observe half, and the live end of the stream binding.
// Run: node --test src/flux/display/chart-read.test.mjs
//
// Every timing assertion runs on a FAKE clock. Nothing here sleeps, so nothing here can be flaky —
// and that is not only hygiene: a throttle that read ambient time would be untestable for the same
// reason it would be unreplayable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createChartRead, CHART_READ_ERROR_CODES } from './chart-read.ts';
import { CHART_EVENTS, CHART_EVENT_BY_NAME } from '../../core/chart-doors.generated.ts';

const LEVEL = CHART_EVENTS.filter((e) => e.tempo === 'level').map((e) => e.name);
const EDGE = CHART_EVENTS.filter((e) => e.tempo === 'edge').map((e) => e.name);

/** a clock the test owns completely: time only moves when `advance` says so. */
function fakeClock() {
  let t = 0;
  const timers = new Set();
  return {
    now: () => t,
    after(ms, fn) {
      const e = { at: t + ms, fn };
      timers.add(e);
      return () => timers.delete(e);
    },
    advance(ms) {
      const to = t + ms;
      for (;;) {
        let next = null;
        for (const e of timers) if (e.at <= to && (next === null || e.at < next.at)) next = e;
        if (next === null) break;
        timers.delete(next);
        t = next.at;
        next.fn();
      }
      t = to;
    },
    get armed() { return timers.size; },
  };
}

/** a chart stand-in whose bus behaves like the engine's: subscribe returns its own unsubscribe. */
function fakeChart({ subscribeThrows = false } = {}) {
  const bus = new Map();
  return {
    subscribe(event, cb) {
      if (subscribeThrows) throw new Error('bus is gone');
      if (!bus.has(event)) bus.set(event, new Set());
      bus.get(event).add(cb);
      return () => { bus.get(event).delete(cb); };
    },
    emit(event, payload) { for (const cb of [...(bus.get(event) ?? [])]) cb(payload); },
    /** the raw callbacks — so a test can fire one AFTER close, which a well-behaved bus never would */
    raw(event) { return [...(bus.get(event) ?? [])]; },
    get listeners() { let n = 0; for (const s of bus.values()) n += s.size; return n; },
  };
}

const readOn = (chart, clock) => createChartRead(() => chart, clock);

// ── the vocabulary, and the silence it abolishes ─────────────────────────────────────────────

test('a MISTYPED event is refused with the name that was meant — the silence this lane exists to kill', () => {
  const r = readOn(fakeChart(), fakeClock()).observe('barsApended', () => {});
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, 'unknown-event');
  assert.match(r.errors[0].message, /barsAppended/, 'and it names the real one');
  // the shape before ⑦ was `subscribe(event: string)`: a typo bought a subscription that never
  // fired, which is the one failure a subscription cannot debug itself out of.
  const far = readOn(fakeChart(), fakeClock()).observe('totallyNotAnEvent', () => {});
  assert.equal(far.errors[0].code, 'unknown-event');
  assert.doesNotMatch(far.errors[0].message, /did you mean/, 'below the threshold it says nothing rather than guessing');
});

test('every event in the manifest is observable, and each delivers its payload BY IDENTITY', () => {
  const chart = fakeChart(), r = readOn(chart, fakeClock());
  const seen = [];
  const handles = CHART_EVENTS.map((e) => r.observe(e.name, (p) => seen.push([e.name, p])));
  assert.ok(handles.every((h) => h.ok), 'all 24 open');
  assert.equal(r.openCount, CHART_EVENTS.length);
  const payload = { start: 600, end: 603 };
  chart.emit(CHART_EVENTS[0].name, payload);
  assert.equal(seen.length, 1);
  assert.ok(Object.is(seen[0][1], payload), 'the very same object — the membrane forwards, it does not repackage');
  r.closeAll();
  assert.equal(r.openCount, 0);
  assert.equal(chart.listeners, 0, 'and the engine bus is left with nothing of ours on it');
});

// ── rate shaping ─────────────────────────────────────────────────────────────────────────────

test('★ throttle is LEADING and TRAILING: prompt on the first, never stale on the last', () => {
  const chart = fakeChart(), clock = fakeClock();
  const got = [];
  const h = readOn(chart, clock).observe(LEVEL[0], (p) => got.push([clock.now(), p]), { throttleMs: 100 });
  assert.equal(h.ok, true);

  chart.emit(LEVEL[0], 'a');
  assert.deepEqual(got, [[0, 'a']], 'the first delivery is IMMEDIATE — a rate shaper is not a delay');

  clock.advance(30); chart.emit(LEVEL[0], 'b');
  clock.advance(30); chart.emit(LEVEL[0], 'c');
  assert.equal(got.length, 1, 'nothing goes out inside the window');

  clock.advance(40);   // t = 100, the window closes
  assert.deepEqual(got[1], [100, 'c'], 'the window closes on the LATEST payload — b was superseded, not queued');

  // and a quiet period restores the leading edge
  clock.advance(500); chart.emit(LEVEL[0], 'd');
  assert.deepEqual(got[2], [600, 'd']);
  h.close();
});

test('throttle(100) delivers at most ten a second, exactly as the sealed sentence says', () => {
  const chart = fakeChart(), clock = fakeClock();
  const got = [];
  readOn(chart, clock).observe(LEVEL[0], () => got.push(clock.now()), { throttleMs: 100 });
  for (let i = 0; i < 1000; i++) { chart.emit(LEVEL[0], i); clock.advance(1); }   // 1 kHz, t = 0 … 1000
  // The sealed sentence is about a RATE, so that is what is asserted — not a headcount. A
  // leading-edge throttle fires at t=0 and every 100 ms after, so a naive `=== 10` is off by the
  // boundary: the run spans the CLOSED interval [0, 1000] and holds eleven deliveries.
  assert.deepEqual(got, [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
  for (let i = 1; i < got.length; i++) assert.ok(got[i] - got[i - 1] >= 100, 'no two are closer than the window');
  for (const start of got) {
    const inWindow = got.filter((t) => t >= start && t < start + 1000).length;
    assert.ok(inWindow <= 10, `${inWindow} deliveries inside the 1000 ms window opening at ${start}`);
  }
});

test('★ throttling an EDGE event is REFUSED — coalescing index ranges silently eats bars', () => {
  assert.ok(EDGE.length > 0 && LEVEL.length > 0, 'both tempos are populated — a classification with one value says nothing');
  const clock = fakeClock();
  for (const name of EDGE) {
    const r = readOn(fakeChart(), clock).observe(name, () => {}, { throttleMs: 100 });
    assert.equal(r.ok, false, `${name} is an edge`);
    assert.equal(r.errors[0].code, 'throttle-on-edge');
    assert.match(r.errors[0].message, new RegExp(name), 'the refusal names the event');
  }
  for (const name of LEVEL) {
    assert.equal(readOn(fakeChart(), clock).observe(name, () => {}, { throttleMs: 100 }).ok, true, `${name} is a level`);
  }
  // …and an edge is still perfectly observable UNTHROTTLED: the refusal is about dropping, not about
  // the event. `barsAppended` carries { start, end } — the case that decided the whole rule.
  const chart = fakeChart(), got = [];
  assert.equal(readOn(chart, clock).observe('barsAppended', (p) => got.push(p)).ok, true);
  assert.equal(CHART_EVENT_BY_NAME.get('barsAppended').tempo, 'edge');
  chart.emit('barsAppended', { start: 600, end: 601 });
  chart.emit('barsAppended', { start: 602, end: 602 });
  assert.deepEqual(got, [{ start: 600, end: 601 }, { start: 602, end: 602 }], 'both ranges arrived — none was collapsed');
});

test('a throttle that is not a count of milliseconds is refused, not coerced', () => {
  const r = readOn(fakeChart(), fakeClock());
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, '100']) {
    const out = r.observe(LEVEL[0], () => {}, { throttleMs: bad });
    assert.equal(out.ok, false, `${String(bad)} is refused`);
    assert.equal(out.errors[0].code, 'bad-throttle');
  }
  assert.equal(r.observe(LEVEL[0], () => {}, { throttleMs: 0 }).ok, true, '0 means "no shaping", and is legal');
});

// ── lifetime ─────────────────────────────────────────────────────────────────────────────────

test('★ nothing is delivered after close — not even by a bus that fires late', () => {
  const chart = fakeChart(), clock = fakeClock();
  const got = [];
  const h = readOn(chart, clock).observe(LEVEL[0], (p) => got.push(p));
  const [cb] = chart.raw(LEVEL[0]);          // the raw callback, kept past its own close
  h.close();
  chart.emit(LEVEL[0], 'x');
  cb('y');                                    // a bus that fires after unsubscribe — the guard, not the bookkeeping
  assert.deepEqual(got, [], 'a callback that outlives its island is a use-after-free wearing a subscription');
  h.close();                                  // idempotent
  assert.equal(chart.listeners, 0);
});

test('closing while a window is open cancels it — the trailing delivery never arrives', () => {
  const chart = fakeChart(), clock = fakeClock();
  const got = [];
  const h = readOn(chart, clock).observe(LEVEL[0], (p) => got.push(p), { throttleMs: 100 });
  chart.emit(LEVEL[0], 'a');                  // leading
  clock.advance(10); chart.emit(LEVEL[0], 'b');  // held, timer armed
  assert.equal(clock.armed, 1, 'a window is open');
  h.close();
  assert.equal(clock.armed, 0, 'and closing DISARMS it rather than letting it fire into nothing');
  clock.advance(1000);
  assert.deepEqual(got, ['a']);
});

test('subscriptions are independent, and closeAll releases every one of them', () => {
  const chart = fakeChart(), clock = fakeClock(), r = readOn(chart, clock);
  const a = [], b = [];
  const ha = r.observe(LEVEL[0], (p) => a.push(p));
  r.observe(LEVEL[0], (p) => b.push(p), { throttleMs: 100 });
  assert.equal(r.openCount, 2, 'the same event twice is two subscriptions — no dedup policy invented');
  chart.emit(LEVEL[0], 1);
  assert.deepEqual([a, b], [[1], [1]]);
  ha.close();
  assert.equal(r.openCount, 1, 'closing one does not disturb the other');
  clock.advance(200); chart.emit(LEVEL[0], 2);
  assert.deepEqual([a, b], [[1], [1, 2]]);
  r.closeAll();
  assert.equal(r.openCount, 0);
  assert.equal(chart.listeners, 0);
  ha.close();                                  // a second close after closeAll must not under-count
  assert.equal(r.openCount, 0);
});

// ── refusals ─────────────────────────────────────────────────────────────────────────────────

test('an absent chart, a throwing resolver and a throwing bus all REFUSE — none escapes as an exception', () => {
  const clock = fakeClock();
  const gone = createChartRead(() => null, clock).observe(LEVEL[0], () => {});
  assert.equal(gone.errors[0].code, 'no-chart');
  const threw = createChartRead(() => { throw new Error('pane torn down'); }, clock).observe(LEVEL[0], () => {});
  assert.equal(threw.errors[0].code, 'no-chart');
  assert.match(threw.errors[0].message, /pane torn down/, 'an embedder bug does not read as an empty pane');
  const bad = readOn(fakeChart({ subscribeThrows: true }), clock).observe(LEVEL[0], () => {});
  assert.equal(bad.errors[0].code, 'subscribe-threw');
  // a target that exists but has no bus at all is still "no chart to observe"
  assert.equal(createChartRead(() => ({}), clock).observe(LEVEL[0], () => {}).errors[0].code, 'no-chart');
});

test('★ a DESTROYED chart refuses — a revoked proxy throws on every access, and must not escape', () => {
  // Review pass 1. The guard covered a resolver that throws and a resolver answering null/undefined,
  // but the door PROBE sat outside it — so a target whose property ACCESS throws escaped as a
  // synchronous exception, breaking this half's one promise at precisely the moment a pane is torn
  // down. A revoked proxy is not exotic: it is what a defensive embedder hands back after destroy().
  const { proxy, revoke } = Proxy.revocable({ subscribe() { return () => {}; } }, {});
  revoke();
  const r = createChartRead(() => proxy, fakeClock()).observe(LEVEL[0], () => {});
  assert.equal(r.ok, false, 'it refuses instead of throwing');
  assert.equal(r.errors[0].code, 'no-chart');
  assert.match(r.errors[0].message, /revoked/, 'and the message names the real cause');
  // the same for any hostile getter, which is the general class the revoked proxy is one case of
  const hostile = new Proxy({}, { get() { throw new Error('getter exploded'); } });
  const h = createChartRead(() => hostile, fakeClock()).observe(LEVEL[0], () => {});
  assert.equal(h.errors[0].code, 'no-chart');
  assert.match(h.errors[0].message, /getter exploded/);
});

test('★ a subscription with NO SINK is refused — it could only ever look like an event that never fires', () => {
  const r = readOn(fakeChart(), fakeClock());
  for (const bad of [undefined, null, 'notAFunction', 42, {}]) {
    const out = r.observe(LEVEL[0], bad);
    assert.equal(out.ok, false, `${String(bad)} is not a sink`);
    assert.equal(out.errors[0].code, 'bad-deliver');
  }
  assert.equal(r.openCount, 0, 'and none of them left a live subscription behind');
});

test('★ COMPOSITION: both halves over one chart, across a destroy — and the asymmetry that leaves', () => {
  // Review pass 3. Nothing exercised the two capabilities together over a lifecycle, and doing so
  // is what surfaced the hole: the event vocabulary has NO lifecycle end (no destroyed/disposed/
  // unmount), so a chart can die while the island lives and every subscription stays "healthy"
  // while delivering nothing. Commands say `no-chart` at once; subscriptions just go quiet.
  const clock = fakeClock();
  const chart = fakeChart();
  let alive = true;
  const resolve = () => (alive ? chart : null);
  const read = createChartRead(resolve, clock);
  const got = [];
  read.observe(LEVEL[0], (p) => got.push(p));
  read.observe(LEVEL[1], (p) => got.push(p));
  chart.emit(LEVEL[0], 'before');
  assert.deepEqual(got, ['before']);

  alive = false;                                    // the pane unmounted; the island did not
  assert.equal(read.observe(LEVEL[0], () => {}).errors[0].code, 'no-chart', 'a NEW subscription refuses');
  assert.equal(read.openCount, 2, 'the OPEN ones survive — nothing told the membrane, and nothing could');
  assert.equal(chart.listeners, 2, 'they are still on the bus this chart used to own');

  read.closeAll();                                  // the embedder's contract, and the only signal there is
  assert.equal(read.openCount, 0);
  assert.equal(chart.listeners, 0, 'closeAll is what releases them — verify no chart-side event is invented for it');
  assert.equal(createChartRead(() => chart, clock).observe(LEVEL[0], () => {}).ok, true, 'and a fresh source works');
});

test('every refusal this module makes is one of its DECLARED codes', () => {
  const clock = fakeClock();
  const attempts = [
    [() => fakeChart(), 'nope', {}],
    [() => fakeChart(), LEVEL[0], { throttleMs: -5 }],
    [() => fakeChart(), EDGE[0], { throttleMs: 10 }],
    [() => null, LEVEL[0], {}],
    [() => undefined, LEVEL[0], {}], // [R32] champ non initialisé : refuse, ne throw jamais (rejouée)
    [() => fakeChart({ subscribeThrows: true }), LEVEL[0], {}],
    [() => new Proxy({}, { get() { throw new Error('gone'); } }), LEVEL[0], {}],   // pass 1: a destroyed chart
  ];
  for (const [resolve, event, opts] of attempts) {
    const r = createChartRead(resolve, clock).observe(event, () => {}, opts);
    assert.equal(r.ok, false);
    assert.equal(r.errors.length, 1, 'one refusal, one error — the membrane never adds a second thing it guessed');
    assert.ok(CHART_READ_ERROR_CODES.includes(r.errors[0].code), `${r.errors[0].code} is declared`);
  }
});

// ── the LAW ──────────────────────────────────────────────────────────────────────────────────

test('THE LAW — this module names not one event: the vocabulary is derived or it is nothing', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, 'chart-read.ts'), 'utf8');
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const named = CHART_EVENTS.map((e) => e.name).filter((n) => new RegExp(`['"\`]${n}['"\`]`).test(code));
  assert.deepEqual(named, [], 'an event name is quoted in chart-read.ts — derive it, do not type it');
});

test('[R33] — miroir read : la lecture de subscribe jetante refuse en SYNCHRONE, ne throw jamais', () => {
  const clock = fakeClock();
  const lazy = { get subscribe() { throw new TypeError('lazy door'); } };
  const island = createChartRead(() => lazy, clock);
  const r = island.observe('ready', () => {});
  assert.equal(r.ok, false, 'refus');
  assert.equal(r.errors[0].code, 'no-chart', 'getter jetant → no-chart nommé (avant : TypeError synchrone, le câblage de l\'îlot mourait)');
});

test('[R34] — un opts hostile (getter/Proxy jetant) REFUSE en synchrone, ne throw jamais (la ligne-suivante du fix R33, côté read)', () => {
  const clock = fakeClock();
  const r1 = createChartRead(() => fakeChart(), clock).observe(LEVEL[0], () => {}, { get throttleMs() { throw new Error('boom-getter'); } });
  assert.equal(r1.ok, false); assert.equal(r1.errors[0].code, 'bad-throttle');
  const r2 = createChartRead(() => fakeChart(), clock).observe(LEVEL[0], () => {}, new Proxy({}, { get() { throw new Error('boom-proxy'); } }));
  assert.equal(r2.ok, false); assert.equal(r2.errors[0].code, 'bad-throttle');
});

test('[R35] — deliver non-fonction : REFUS immédiat (bad-deliver), jamais différé au premier fire', () => {
  const clock = fakeClock(); const chart = fakeChart();
  const r = createChartRead(() => chart, clock).observe(LEVEL[0], null);
  assert.equal(r.ok, false); assert.equal(r.errors[0].code, 'bad-deliver');
  const island = createChartRead(() => chart, clock);
  const got = [];
  assert.equal(island.observe(LEVEL[0], (p) => got.push(p)).ok, true, 'un deliver légal passe');
  chart.emit(LEVEL[0], 'x');
  assert.deepEqual(got, ['x'], 'et livre — la porte discrimine sur deliver seul');
});

test('[R37] — miroir read : event/throttle hostiles → refus en VALEUR synchrone (décrits par typeof), jamais un throw ; -1 et les strings restent verbatim', () => {
  // Mesuré pré-fix : String(event) / String(throttleMs) évaluaient le toPrimitive de la
  // valeur refusée — trois jets SYNCHRONES hors d'observe(), sur le chemin du REFUS même.
  // bad-deliver était immun : son message parle typeof — la forme que ces sites n'avaient pas.
  const clock = fakeClock();
  const hostile = { [Symbol.toPrimitive]() { throw new TypeError('BOOM'); } };
  const r1 = readOn(fakeChart(), clock).observe(hostile, () => {});
  assert.equal(r1.ok, false);
  assert.equal(r1.errors[0].code, 'unknown-event');
  assert.match(r1.errors[0].message, /a object/);
  const r2 = readOn(fakeChart(), clock).observe(LEVEL[0], () => {}, { throttleMs: hostile });
  assert.equal(r2.errors[0].code, 'bad-throttle');
  assert.match(r2.errors[0].message, /a object/);
  const r3 = readOn(fakeChart(), clock).observe(LEVEL[0], () => {}, { throttleMs: Object.create(null) });
  assert.equal(r3.errors[0].code, 'bad-throttle', 'Object.create(null) : pas de toString du tout — décrit quand même');
  // contrôles verbatim : un nombre fini et une string traversent tels quels
  assert.match(readOn(fakeChart(), clock).observe(LEVEL[0], () => {}, { throttleMs: -1 }).errors[0].message, /-1/);
  assert.match(readOn(fakeChart(), clock).observe('nosuchevent', () => {}).errors[0].message, /nosuchevent/);
});

test('[R37] — le TRAILING d\'un throttle CONTIENT un deliver jetant (le miroir de l\'emitter qui protège le leading) ; l\'abonnement survit', () => {
  // Mesuré pré-fix : le leading traverse l'emitter du chart (state.ts enveloppe chaque cb
  // d'un try) mais le trailing coalescé part du callback du CLOCK — un deliver jetant
  // explosait dans la plomberie du timer de l'hôte.
  const clock = fakeClock();
  const chart = fakeChart();
  let calls = 0;
  const sink = () => { calls++; if (calls === 2) throw new Error('sink exploded on the TRAILING edge'); };
  const sub = readOn(chart, clock).observe(LEVEL[0], sink, { throttleMs: 100 });
  assert.equal(sub.ok, true);
  chart.emit(LEVEL[0], 'a');                       // leading : passe (calls=1)
  chart.emit(LEVEL[0], 'b');                       // dans la fenêtre : retenu
  assert.doesNotThrow(() => clock.advance(100), 'le trailing jette dans le deliver — CONTENU, le timer ne propage pas');
  assert.equal(calls, 2, 'la livraison trailing a bien eu lieu (le confinement ne la vole pas)');
  chart.emit(LEVEL[0], 'c');                       // le trailing a RÉ-ARMÉ la fenêtre : retenu
  clock.advance(100);                              // …et livré au trailing suivant
  assert.equal(calls, 3, 'l\'abonnement a survécu au jet — la machine à états est intacte');
  sub.close();
  assert.equal(chart.listeners, 0);
});

/** [R38] les vecteurs qui échappaient à thrownText — voir chart-ctl.test.mjs (même loi, les
 *  voix SYNC de ce côté-ci : un observe() qui JETTE au lieu de refuser, la classe [R33]/[R34]). */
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

test('[R38] — thrownText est TOTAL : les 3 voix SYNC de read refusent en VALEUR sur tout jeté hostile — observe() ne jette JAMAIS', () => {
  const clock = fakeClock();
  for (const [label, V] of hostileThrowables()) {
    const throwingBus = fakeChart();
    throwingBus.subscribe = () => { throw V; };
    const r1 = readOn(throwingBus, clock).observe(LEVEL[0], () => {});
    assert.equal(r1.ok, false, label);
    assert.equal(r1.errors[0].code, 'subscribe-threw', `${label} : la voix subscribe`);
    assert.equal(typeof r1.errors[0].message, 'string', `${label} : message STRING, le template de l'appelant ne peut plus jeter`);
    const r2 = createChartRead(() => { throw V; }, clock).observe(LEVEL[0], () => {});
    assert.equal(r2.errors[0].code, 'no-chart', `${label} : la voix resolve`);
    assert.equal(typeof r2.errors[0].message, 'string', label);
    const r3 = readOn(fakeChart(), clock).observe(LEVEL[0], () => {}, { get throttleMs() { throw V; } });
    assert.equal(r3.errors[0].code, 'bad-throttle', `${label} : la voix options`);
    assert.equal(typeof r3.errors[0].message, 'string', label);
  }
});

test('[R38] — clock est une couture INJECTÉE, aussi faillible que deliver : now()/after() jetants sont CONTENUS aux deux bords — jamais dans la plomberie de l\'hôte', () => {
  // Mesuré pré-fix : `lastAt = clock.now()` dans le callback du timer était la DERNIÈRE
  // lecture d'hôte nue — un clock jetant explosait dans le timer de l'hôte, la classe
  // exacte que la note [R37] disait fermée. Le corps façonné est total, sans dépendre de
  // la discipline de l'émetteur voisin pour NOTRE couture.
  const chart = fakeChart();
  const base = fakeClock();
  let dead = false;
  const clock = { now: () => { if (dead) throw new Error('clock dead'); return base.now(); }, after: (ms, fn) => base.after(ms, fn), advance: (ms) => base.advance(ms) };
  const got = [];
  const h = createChartRead(() => chart, clock).observe(LEVEL[0], (p) => got.push(p), { throttleMs: 100 });
  assert.equal(h.ok, true);
  dead = true;
  assert.doesNotThrow(() => chart.emit(LEVEL[0], 'a'), 'un clock mort fait TAIRE le façonnage — jamais exploser l\'émetteur');
  assert.deepEqual(got, [], 'la livraison est silencée, pas corrompue');
  dead = false;
  chart.emit(LEVEL[0], 'b');
  assert.deepEqual(got, ['b'], 'le clock revenu, l\'îlot vit toujours — pas d\'état déchiré');
  chart.emit(LEVEL[0], 'c');                       // dans la fenêtre : retenu, timer armé
  dead = true;
  assert.doesNotThrow(() => clock.advance(100), 'le trailing au clock mort est CONTENU — la moitié [R37] restante');
  assert.deepEqual(got, ['b'], 'la livraison trailing est silencée');
  // …et un after() jetant à l'ARMEMENT est contenu par le même try
  const chart2 = fakeChart();
  const base2 = fakeClock();
  const clock2 = { now: () => base2.now(), after: () => { throw new Error('after dead'); } };
  const got2 = [];
  createChartRead(() => chart2, clock2).observe(LEVEL[0], (p) => got2.push(p), { throttleMs: 100 });
  chart2.emit(LEVEL[0], 'x');                      // leading : servi sans timer
  assert.doesNotThrow(() => chart2.emit(LEVEL[0], 'y'), 'armer le trailing sur un after() jetant est CONTENU');
  assert.deepEqual(got2, ['x'], 'le bord leading a servi ; l\'armement mort silence, ne casse pas');
});
