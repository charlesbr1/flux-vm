// src/flux/lang/opt-merge.test.mjs — M2a : le CSE INTER-SCRIPTS (mergeDags, §7.1 T2).
// LA GARANTIE : chaque script co-actif est BYTE-IDENTIQUE à son exécution solo — la
// relation métamorphique « co-actif ≡ solo » est assertée bit-à-bit ici (interp), par
// tranche de sinks ; l'oracle du merged est PAR SCRIPT (jamais interp(merged) en prod).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { mergeDags, optimizeDag } from './opt.ts';
import { validateDagShape } from './dag-validate.ts';
import { MAX_NODES, N_ACTIVE_MAX, N_MAX_SERVER } from './limits.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe invalide : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  return res.dag;
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
function mkHostile(n, seed) {
  const rnd = mulberry(seed);
  const close = new Float64Array(n), open = new Float64Array(n);
  const high = new Float64Array(n), low = new Float64Array(n);
  const volume = new Float64Array(n), time = new Float64Array(n);
  let p = 320;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.03));
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 60 + rnd() * 940; time[i] = 1700000000 + i * 120;
    const r = rnd();
    if (i > 5 && r < 0.05) close[i] = NaN;
    else if (i > 5 && r < 0.07) close[i] = i % 2 ? Infinity : -Infinity;
    else if (i > 5 && r < 0.09) close[i] = -0;
  }
  return { time, open, high, low, close, volume };
}

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);

/** LA relation M2a : pour chaque script i, interp(solo_i) ≡ SA tranche de sinks du merged,
 * bit-à-bit — réglages par script traduits via scripts[i].remap. */
function assertCoactiveEqualsSolo(dags, merged, scripts, data, inputsPerScript, nMax) {
  // union des réglages traduits en ids GLOBAUX (les inputs ne sont jamais consés ⇒ 0 collision)
  const globalInputs = new Map();
  for (let i = 0; i < dags.length; i++) {
    for (const [id, v] of inputsPerScript?.[i] ?? []) {
      const gid = scripts[i].remap.get(id);
      assert.notEqual(gid, undefined, `script ${i} : knob ${id} présent dans le merged`);
      globalInputs.set(gid, v);
    }
  }
  const mr = runDag(merged, data, globalInputs, nMax);
  assert.ok(mr.ok, mr.ok ? '' : mr.error);
  // jambe LIVE : le merged avance barre-à-barre (tous les scripts tiquent ensemble) et
  // chaque tranche doit rester byte-identique au live solo — l'état PARTAGÉ des nœuds
  // stateful (rings/kernels) est inobservable par pureté, la preuve est ici.
  const ml = makeLive(merged, globalInputs, 'sinks', nMax);
  assert.ok(!('ok' in ml), 'live merged');
  for (let i = 0; i < data.close.length; i++) {
    ml.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  }
  const mliveSinks = ml.sinkColumns();
  for (let i = 0; i < dags.length; i++) {
    const solo = runDag(dags[i], data, inputsPerScript?.[i], nMax);
    assert.ok(solo.ok, solo.ok ? '' : solo.error);
    const slice = mr.sinks.slice(scripts[i].sinkStart, scripts[i].sinkStart + scripts[i].sinkCount);
    assert.equal(slice.length, solo.sinks.length, `script ${i} : compte de sinks`);
    const liveSlice = mliveSinks.slice(scripts[i].sinkStart, scripts[i].sinkStart + scripts[i].sinkCount);
    for (let s = 0; s < solo.sinks.length; s++) {
      assert.equal(slice[s].s, solo.sinks[s].s, `script ${i} sink ${s} : sorte`);
      assert.equal(slice[s].columns.length, solo.sinks[s].columns.length);
      for (let c = 0; c < solo.sinks[s].columns.length; c++) {
        const a = u64(solo.sinks[s].columns[c]), b = u64(slice[s].columns[c]);
        const lv = u64(liveSlice[s].columns[c]);
        for (let k = 0; k < a.length; k++) {
          if (a[k] !== b[k]) assert.fail(`script ${i} sink ${s} col ${c} barre ${k} : solo ${a[k].toString(16)} ≠ co-actif ${b[k].toString(16)}`);
          if (a[k] !== lv[k]) assert.fail(`script ${i} sink ${s} col ${c} barre ${k} : solo ${a[k].toString(16)} ≠ co-actif LIVE ${lv[k].toString(16)}`);
        }
      }
    }
  }
}

test('merge — CSE cross-scripts : le ema(close,20) partagé est émis UNE fois', () => {
  const A = dagOf('plot ema(close, 20)\nplot rsi(close, 14)');
  const B = dagOf('plot ema(close, 20) - close\nmark ema(close, 20) > close');
  const m = mergeDags([A, B]);
  assert.ok(m.ok, m.ok ? '' : m.error);
  assert.equal(m.dag.nodes.filter((n) => n.o.op === 'kernel' && n.o.id === 'ema').length, 1, 'UN ema global');
  assert.ok(m.dag.nodes.length < A.nodes.length + B.nodes.length, 'compte global < somme');
  assert.equal(validateDagShape(m.dag), null);
  assertCoactiveEqualsSolo([A, B], m.dag, m.scripts, mkHostile(300, 11));
});

test('merge — LA relation co-actif ≡ solo, 4 scripts mêlés (kernels/records/couleur/logique)', () => {
  const dags = [
    dagOf('plot ema(close, 20)\nfill bollinger(close, 20).upper .. bollinger(close, 20).lower'),
    dagOf('{macd, signal, hist} = macd(close)\nplot hist\nalert macd cross_up signal "x"'),
    dagOf('plot close { color: (close > open) ? up : down }\nplot sum(volume, 7)'),
    dagOf('g = nz(close[3], open)\nplot (g > open and close > open) ? g : low'),
  ];
  const m = mergeDags(dags);
  assert.ok(m.ok, m.ok ? '' : m.error);
  assertCoactiveEqualsSolo(dags, m.dag, m.scripts, mkHostile(340, 22));
});

test('merge — les knobs ne sont JAMAIS fusionnés cross-scripts (réglages indépendants)', () => {
  const A = dagOf('k = input(14, 2..50)\nplot ema(close, k)');
  const B = dagOf('k = input(14, 2..50)\nplot ema(close, k)'); // MÊME source — knobs distincts quand même
  const m = mergeDags([A, B]);
  assert.ok(m.ok, m.ok ? '' : m.error);
  assert.equal(m.dag.nodes.filter((n) => n.o.op === 'input').length, 2, 'deux knobs distincts');
  const kA = A.nodes.find((n) => n.o.op === 'input').id;
  const kB = B.nodes.find((n) => n.o.op === 'input').id;
  // réglages DIFFÉRENTS par script : chaque script suit LE SIEN, byte-identique au solo
  assertCoactiveEqualsSolo([A, B], m.dag, m.scripts, mkHostile(280, 33), [new Map([[kA, 5]]), new Map([[kB, 40]])]);
});

test('merge — value-invariance sous PERMUTATION des scripts (l’ordre du merge est inobservable)', () => {
  const A = dagOf('plot sma(close, 12)');
  const B = dagOf('plot wma(close, 9)\nplot sma(close, 12) * 2');
  const C = dagOf('plot highest(high, 5)');
  const data = mkHostile(260, 44);
  for (const order of [[A, B, C], [C, B, A], [B, A, C]]) {
    const m = mergeDags(order);
    assert.ok(m.ok, m.ok ? '' : m.error);
    assertCoactiveEqualsSolo(order, m.dag, m.scripts, data);
  }
});

test('merge — budget : > N_ACTIVE_MAX scripts rejeté net ; dag par-script > MAX_NODES rejeté', () => {
  const one = dagOf('plot close');
  const tooMany = new Array(N_ACTIVE_MAX + 1).fill(one);
  const r = mergeDags(tooMany);
  assert.equal(r.ok, false);
  assert.match(r.error, /N_active/);
  const forged = { nodes: new Array(MAX_NODES + 1).fill(null).map((_, i) => ({ id: i, o: { op: 'const', v: i }, deps: [], paramDeps: [], naClass: 'pure', from: 0, to: 0 })), sinks: [], memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] } };
  const r2 = mergeDags([forged]);
  assert.equal(r2.ok, false);
  assert.match(r2.error, /script 0/);
  assert.equal(mergeDags([]).ok, false, 'liste vide rejetée');
});

test('merge — singleton : merged ≡ le script (structure et valeurs)', () => {
  const A = dagOf('plot ema(close, 20)\nplot close[2]');
  const m = mergeDags([A]);
  assert.ok(m.ok, m.ok ? '' : m.error);
  assert.equal(m.dag.nodes.length, A.nodes.length);
  assert.equal(m.scripts[0].sinkStart, 0);
  assert.equal(m.scripts[0].sinkCount, A.sinks.length);
  assertCoactiveEqualsSolo([A], m.dag, m.scripts, mkHostile(200, 55));
});

test('merge ∘ optimize — LE test-vitrine : sma (script A) + sum (script B) partagent UN ring CROSS-SCRIPT', () => {
  const A = dagOf('plot sma(close, 20)');
  const B = dagOf('plot sum(close, 20)');
  assert.equal(A.memPlan.stateCells + B.memPlan.stateCells, 46, 'solo : deux rings n+3');
  const m = mergeDags([A, B]);
  assert.ok(m.ok, m.ok ? '' : m.error);
  // le merge seul garde sma+sum (kernels distincts) ; l'OPTIMISEUR normalise sma→sum÷p ⇒ CSE
  const o = optimizeDag(m.dag);
  assert.equal(o.changed, true);
  assert.equal(o.stats.failed, undefined);
  const kernels = o.dag.nodes.filter((n) => n.o.op === 'kernel');
  assert.equal(kernels.length, 1, 'UN kernel sum pour les DEUX scripts');
  assert.equal(o.dag.memPlan.stateCells, 23, 'l’état inter-scripts a fondu de moitié (46→23)');
  // la relation co-actif≡solo TIENT à travers merge PUIS optimize (composition des remaps)
  const composed = m.scripts.map((s) => {
    const rm = new Map();
    for (const [lo, gid] of s.remap) {
      const oid = o.remap.get(gid);
      if (oid !== undefined) rm.set(lo, oid);
    }
    return { ...s, remap: rm };
  });
  assertCoactiveEqualsSolo([A, B], o.dag, composed, mkHostile(310, 66));
});

test('merge — déterminisme : double run ⇒ graphes et remaps STRICTEMENT identiques', () => {
  const dags = [dagOf('plot ema(close, 9)\nplot close * 1'), dagOf('plot ema(close, 9) - open')];
  const m1 = mergeDags(dags);
  const m2 = mergeDags(dags);
  assert.ok(m1.ok && m2.ok);
  assert.equal(JSON.stringify(m1.dag.nodes), JSON.stringify(m2.dag.nodes));
  assert.equal(JSON.stringify(m1.dag.sinks), JSON.stringify(m2.dag.sinks));
  assert.deepEqual(m1.scripts.map((s) => [...s.remap]), m2.scripts.map((s) => [...s.remap]));
});

test('merge — TOTALITÉ : entrées forgées ⇒ {ok:false} propre, jamais un throw', () => {
  for (const bad of [null, undefined, 'x', 42, {}, { nodes: null }]) {
    const r = mergeDags([bad]);
    assert.equal(r.ok, false, String(bad));
    assert.match(r.error, /script 0/);
  }
  const rNonArr = mergeDags('pas-un-tableau');
  assert.equal(rNonArr.ok, false);
});

test('merge — nMax par-CIBLE (finding pass-1) : un dag SERVEUR légitime fusionne sous nMax serveur', () => {
  // un délai/période > 10000 est légal côté serveur (N_MAX_SERVER) — mergeDags doit
  // threader nMax dans ses gardes de forme (même leçon que emitDagWasm), sinon
  // faux-rejet « délai hors [0, 10000] ».
  const src = 'plot close[15000]\nplot sma(close, 12000)';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog, N_MAX_SERVER);
  const res = lowerToDag(prog, inf, N_MAX_SERVER);
  assert.notEqual(res.dag, null, JSON.stringify(res.diagnostics));
  const rejected = mergeDags([res.dag]); // défaut navigateur : rejet PROPRE (comportement chart)
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /hors \[0, 10000\]/);
  const m = mergeDags([res.dag, dagOf('plot ema(close, 20)')], N_MAX_SERVER);
  assert.ok(m.ok, m.ok ? '' : m.error);
  assertCoactiveEqualsSolo([res.dag, dagOf('plot ema(close, 20)')], m.dag, m.scripts, mkHostile(200, 77), undefined, N_MAX_SERVER);
});

test('merge — borne de SINKS (finding pass-3) : > MAX_NODES plots co-actifs = rejet TÔT en dégradation, jamais « méta forgée »', () => {
  // N_ACTIVE_MAX scripts × (per+2) plots > MAX_NODES sinks : la forme élargie acceptait,
  // l'attache (validateMeta, cap MAX_NODES — DÉRIVÉ du budget, R4-ties) rejetait ensuite en
  // accusant une forge — le no-man's-land est fermé ICI. Fixture RELATIVE au budget : elle
  // survit à tout bump de MAX_NODES sans réouvrir l'écart.
  const per = MAX_NODES / N_ACTIVE_MAX; // budget d'attache réparti (192 à 3072/16)
  assert.ok(Number.isInteger(per), 'MAX_NODES divisible par N_ACTIVE_MAX (fixture exacte)');
  const mk = (salt, count) => dagOf(new Array(count).fill(0).map((_, i) => `plot close + ${salt + i}.5`).join('\n'));
  const dags = new Array(N_ACTIVE_MAX).fill(0).map((_, i) => mk(i * 1000, per + 2)); // total = MAX_NODES + 2·N_ACTIVE_MAX
  const r = mergeDags(dags);
  assert.equal(r.ok, false);
  assert.match(r.error, /budget d'attache/);
  assert.doesNotMatch(r.error, /forgé/);
  // et un set à MAX_NODES sinks EXACTS passe (N_ACTIVE_MAX scripts × per)
  const okDags = new Array(N_ACTIVE_MAX).fill(0).map((_, i) => mk(100000 + i * 2000, per));
  const total = okDags.reduce((n, d) => n + d.sinks.length, 0);
  assert.equal(total, MAX_NODES);
  const ok = mergeDags(okDags);
  assert.ok(ok.ok, ok.ok ? '' : ok.error);
});

test('merge — [R43] F2 : la Σ des ARITÉS co-actives est bornée ICI aussi (le 2e axe [R42] F3, au 2e producteur) — jamais « méta forgée »', () => {
  // Deux scripts chacun à ~la MOITIÉ du budget mono (LÉGAUX, loin du refus producteur) :
  // sans ce miroir, le set traversait mergeDags puis mourait à l'attache en criant
  // FORGERIE (mesuré : 2 × Σ=1552 ⇒ « 3088 colOffsets au total > 3072 ») — la politique
  // de dégradation §7.3 court-circuitée. Fixture RELATIVE au budget (survit à tout bump).
  const ar = 16;
  const half = MAX_NODES / 2;
  assert.ok(Number.isInteger(half / ar), 'MAX_NODES/2 divisible par l\'arité (fixture exacte)');
  const mkWide = (salt, plots) => {
    const cols = new Array(ar).fill(0).map((_, i) => `c${i} = close + ${salt + i}.5`).join('\n');
    const line = `plot ${new Array(ar).fill(0).map((_, i) => `c${i}`).join(', ')}`;
    return dagOf(`${cols}\n${new Array(plots).fill(line).join('\n')}`);
  };
  const sigma = (d) => d.sinks.reduce((n, k) => n + k.deps.length, 0);
  const over = [mkWide(100, half / ar + 1), mkWide(500, half / ar + 1)];   // Σ co-active = MAX_NODES + 2·ar
  assert.ok(over.every((d) => sigma(d) <= MAX_NODES && d.sinks.length <= MAX_NODES),
    'précondition : chaque script est LÉGAL seul (loin des deux caps mono)');
  const r = mergeDags(over);
  assert.equal(r.ok, false);
  assert.match(r.error, /colonnes de sortie co-actives/);
  assert.match(r.error, /§7\.3/);
  assert.doesNotMatch(r.error, /forgé/);
  // la BORNE exacte passe (« > » strict) : 2 scripts à Σ = MAX_NODES/2 chacun
  const okDags = [mkWide(9100, half / ar), mkWide(9500, half / ar)];
  const ok = mergeDags(okDags);
  assert.ok(ok.ok, ok.ok ? '' : ok.error);
  assert.equal(sigma(ok.dag), MAX_NODES, 'Σ co-active == budget exact : accepté');
});
