// src/flux/lang/live-forming.test.mjs — #8.3b (T7-item8 §6bis) : own-HTF bucket FORMANT.
// `e @ live(tf("1h"))` révèle l'agrégat du bucket PARTIEL courant (op clkaggfm — cur post-fold)
// au lieu du dernier bucket CLOS (clkagg — aggOut tenu). forming(i) = pure f(barres ≤ i) ⇒
// l'équivalence 3-moteurs (interp ≡ wasm ≡ live, I7) TIENT ; la non-replayabilité est
// SÉMANTIQUE (badge #8.4 : l'enregistrement d'un affichage formant ≠ le replay des barres
// closes), jamais une rupture d'agreement moteur. ORACLE INDÉPENDANT : recompute ENSEMBLISTE
// par barre (fold des barres du même bucket, j ≤ i) — un chemin de code étranger à la machine
// incrémentale des moteurs. PIN MÉTAMORPHIQUE : à chaque barre-frontière b, closed[b] ==
// forming[b−1] (l'agrégat commité EST le formant de la dernière barre du bucket).
// BORNE v1 : receiver = agrégats de source / pur seul — kernel/delay/cross/scan sous @ live
// = unsup net (steppage spéculatif différé) ; kernel SUR série formante = ErrFirewall #8.1.
// Run : node --test --experimental-strip-types src/flux/lang/live-forming.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, clockBucketStart } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';
import { makeLive } from './interp-live.ts';

// ── harnais (idiome live-lowering.test) ─────────────────────────────────────

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse propre attendu : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { prog, inf, errs: inf.diagnostics.filter((d) => d.severity === 'error') };
}
function resOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  return lowerToDag(prog, inf);
}
function dagResOf(src) {
  const res = resOf(src);
  assert.deepEqual(res.unsupported, [], `lowering : ${src}`);
  assert.ok(res.dag, `dag : ${src}`);
  return res;
}

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColBytes(got, want, what) {
  const ug = u64(got), uw = u64(want);
  assert.equal(ug.length, uw.length, `${what} : longueurs`);
  for (let i = 0; i < ug.length; i++) assert.equal(ug[i], uw[i], `${what} (barre ${i}) : ${got[i]} ≠ ${want[i]}`);
}
/** les 3 moteurs sur UN dag — interp ≡ wasm ≡ live à l'octet (I7 TIENT pour le forming). */
function run3(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const c = compileDagWasm(dag, { capacity: data.close.length });
  assert.ok(c.ok, `wasm compile (${what}) : ${c.ok ? '' : c.error}`);
  const w = c.mod.run(data);
  assert.ok(w.ok, `wasm run (${what})`);
  const live = makeLive(dag);
  assert.ok(!('error' in live), `live (${what})`);
  for (let i = 0; i < data.close.length; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  }
  const lc = live.sinkColumns();
  for (let s = 0; s < r.sinks.length; s++) {
    for (let col = 0; col < r.sinks[s].columns.length; col++) {
      assertColBytes(w.sinks[s].columns[col], r.sinks[s].columns[col], `${what} sink ${s} col ${col} (wasm≡batch)`);
      assertColBytes(lc[s].columns[col], r.sinks[s].columns[col], `${what} sink ${s} col ${col} (live≡batch)`);
    }
  }
  return r;
}
function mkData(n, stride = 1200) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * stride; // départ NON aligné heure (idiome clock.test)
    d.close[i] = 100 + Math.sin(i * 0.7) * 4;
    d.open[i] = 99 + (i % 3); d.high[i] = 105 + Math.sin(i * 1.3) * 3; d.low[i] = 95 - (i % 4); d.volume[i] = 10 + (i % 5);
  }
  return d;
}
const DATA = mkData(64);          // 20 min ×64 ≈ 21 h — tokens intra-jour
const DATA6 = mkData(64, 21600);  // 6 h ×64 = 16 j — tokens 1d / 1w-mon (r1-C3)
const STEP = 3600;
/** identité de bucket : formule-grille MAIN pour les pas simples (indépendance de l'oracle) ;
 * la grille ANCRÉE-LUNDI (1w) passe par clockBucketStart — le pin métamorphique reste le
 * cross-check moteur⇄moteur, la grille n'y décide aucune VALEUR. */
const bucketIdOf = (t, step, mon) => (mon ? clockBucketStart(t, step, mon) : Math.floor(t / step) * step);
const bucketOf = (t) => bucketIdOf(t, STEP, false);

/** ORACLE INDÉPENDANT — recompute ENSEMBLISTE : fold CHRONOLOGIQUE des barres j ≤ i du bucket
 * de la barre i (données monotones propres — l'ordre d'addition f64 du sum est celui des
 * moteurs ⇒ mêmes octets). Étranger à la machine cur/out/opened des moteurs. */
function formingRef(data, col, f) {
  const n = data.time.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const b = bucketOf(data.time[i]);
    let v = NaN, seen = false;
    for (let j = 0; j <= i; j++) {
      if (bucketOf(data.time[j]) !== b) continue;
      const xj = col[j];
      if (!seen) { v = xj; seen = true; }
      else if (f === 'last') v = xj;
      else if (f === 'sum') v = v + xj;
      else if (f === 'max') { if (xj > v) v = xj; }
      else if (f === 'min') { if (xj < v) v = xj; }
    }
    out[i] = v;
  }
  return out;
}
/** barres-frontières : gate==1 aux barres qui OUVRENT une nouvelle unité (≥ 2ᵉ bucket vu). */
function gateBarsTok(data, step, mon) {
  const g = [];
  for (let i = 1; i < data.time.length; i++) {
    if (bucketIdOf(data.time[i], step, mon) !== bucketIdOf(data.time[i - 1], step, mon)) g.push(i);
  }
  return g;
}
const gateBars = (data) => gateBarsTok(data, STEP, false);

// ── 1. structure : closed ⊗ forming dans le MÊME script — machinerie PARTAGÉE, aggs DISTINCTS ──

test('forming #8.3b — structure : gate/bstart PARTAGÉS (CSE), clkagg ET clkaggfm coexistent', () => {
  const res = dagResOf('plot close @ "1h"\nplot close @ live(tf("1h"))');
  assert.equal(res.hasLive, true, 'le script porte live (badge)');
  const ops = res.dag.nodes.map((n) => n.o.op);
  assert.equal(ops.filter((o) => o === 'bstart').length, 1, 'UN bstart partagé');
  assert.equal(ops.filter((o) => o === 'clkgate').length, 1, 'UN clkgate partagé');
  assert.equal(ops.filter((o) => o === 'clkagg').length, 1, 'l’agg CLOS du 1er plot');
  assert.equal(ops.filter((o) => o === 'clkaggfm').length, 1, 'l’agg FORMANT du 2d plot — CSE-distinct par l’op');
  assert.equal(res.dag.sinks.length, 2, '2 sinks');
});

// ── 2. valeurs : les 5 folds + time + hl2 contre l'oracle ensembliste indépendant ──

test('forming #8.3b — valeurs : close/open/high/low/volume ≡ oracle ensembliste (byte), 3 moteurs', () => {
  const cases = [
    ['close', 'last', DATA.close], ['open', 'first', DATA.open], ['high', 'max', DATA.high],
    ['low', 'min', DATA.low], ['volume', 'sum', DATA.volume],
  ];
  for (const [src, f, col] of cases) {
    const res = dagResOf(`plot ${src} @ live(tf("1h"))`);
    const r = run3(res.dag, DATA, `forming ${src}`);
    assertColBytes(r.sinks[0].columns[0], formingRef(DATA, col, f), `forming ${src} (${f}) ≡ oracle`);
  }
});

test('forming #8.3b — time : clkaggfm(first) sur bstart, DÉFINI dès la barre 0 ; hl2 = composition pure', () => {
  // time n'est pas plot-able (ErrPlot) — idiome maison clock.test:407 : mark (time@…) <= time.
  // Le formant est DÉFINI dès la barre 0 (cur=x0) ⇒ signal 1 PARTOUT ; le clos est na en tête.
  const res = dagResOf('mark (time @ live(tf("1h"))) <= time');
  assert.equal(res.hasLive, true, 'hasLive (route @-live)');
  assert.ok(res.dag.nodes.some((n) => n.o.op === 'clkaggfm' && n.o.f === 'first'), 'time formant = clkaggfm first (sur bstart)');
  const r = run3(res.dag, DATA, 'forming time mark');
  for (let i = 0; i < DATA.time.length; i++) {
    assert.equal(r.sinks[0].columns[0][i], 1, `barre ${i} : début-de-bucket ≤ time, défini dès 0`);
  }
  const rc = run3(dagResOf('mark (time @ "1h") <= time').dag, DATA, 'closed time mark');
  assert.ok(Number.isNaN(rc.sinks[0].columns[0][0]), 'clos : na avant la 1re clôture (la tête DIFFÈRE du formant)');
  const rh = run3(dagResOf('plot hl2 @ live(tf("1h"))').dag, DATA, 'forming hl2');
  const mx = formingRef(DATA, DATA.high, 'max'), mn = formingRef(DATA, DATA.low, 'min');
  const wantH = new Float64Array(mx.length);
  for (let i = 0; i < mx.length; i++) wantH[i] = (mx[i] + mn[i]) / 2;
  assertColBytes(rh.sinks[0].columns[0], wantH, 'hl2 formant = (max+min)/2 des formants');
});

test('forming #8.3b — Ident lié (clockSample) : le formant-last d’une série chart = sa valeur courante', () => {
  const res = dagResOf('x = close + 1\nplot x @ live(tf("1h"))');
  assert.equal(res.hasLive, true);
  const r = run3(res.dag, DATA, 'forming sample');
  for (let i = 0; i < DATA.close.length; i++) {
    assert.equal(r.sinks[0].columns[0][i], DATA.close[i] + 1, `barre ${i} : formant-last(x) = x[i]`);
  }
  // le jumeau CLOS diffère mi-bucket (il tient la valeur de la DERNIÈRE unité close)
  const rc = run3(dagResOf('x = close + 1\nplot x @ "1h"').dag, DATA, 'closed sample');
  assert.ok(gateBars(DATA).length >= 3, 'assez de frontières pour la non-vacuité');
  let differs = 0;
  for (let i = 0; i < DATA.close.length; i++) if (!Object.is(rc.sinks[0].columns[0][i], r.sinks[0].columns[0][i])) differs++;
  assert.ok(differs > 0, 'closed ≠ forming quelque part (non-vacuité)');
});

// ── 3. LE PIN MÉTAMORPHIQUE : closed[b] == forming[b−1] à CHAQUE frontière (3 folds) ──

test('forming #8.3b — pin métamorphique : l’agrégat commité EST le formant de la veille de frontière (4 tokens)', () => {
  // battery r1-C3 : 5m (dégénéré 1-barre/bucket), 1h (nominal), 1d (grille jour), 1w (ANCRÉ LUNDI)
  const TOKENS = [
    ['5m', 300, false, DATA], ['1h', 3600, false, DATA],
    ['1d', 86400, false, DATA6], ['1w', 604800, true, DATA6],
  ];
  for (const [tok, step, mon, data] of TOKENS) {
    const gates = gateBarsTok(data, step, mon);
    assert.ok(gates.length >= 1, `${tok} : au moins une frontière au corpus`);
    const hasIntra = data.time.some((t, i) => i > 0 && bucketIdOf(t, step, mon) === bucketIdOf(data.time[i - 1], step, mon));
    for (const [src, what] of [['close', 'last'], ['volume', 'sum'], ['high', 'max']]) {
      const fm = run3(dagResOf(`plot ${src} @ live(tf("${tok}"))`).dag, data, `pin forming ${src}@${tok}`).sinks[0].columns[0];
      const cl = run3(dagResOf(`plot ${src} @ "${tok}"`).dag, data, `pin closed ${src}@${tok}`).sinks[0].columns[0];
      for (const b of gates) {
        assert.equal(u64(cl)[b], u64(fm)[b - 1], `${src}@${tok} (${what}) : closed[${b}] == forming[${b - 1}] (byte)`);
      }
      // non-vacuité : mi-bucket, le formant BOUGE là où le clos TIENT (buckets multi-barres seuls)
      if (hasIntra) {
        let moved = 0;
        for (let i = 1; i < data.close.length; i++) {
          if (bucketIdOf(data.time[i], step, mon) === bucketIdOf(data.time[i - 1], step, mon) && !Object.is(fm[i], fm[i - 1]) && Object.is(cl[i], cl[i - 1])) moved++;
        }
        assert.ok(moved > 0, `${src}@${tok} : le formant évolue intra-bucket pendant que le clos tient`);
      }
    }
  }
});

test('forming #8.3b — bar.i sous @ live = ordinal d’unité CLOSE ≡ clos (borne v1, r1-C2)', () => {
  // le cum de bar.i est bâti sous clkBuilding (chart-domaine) — le formant ne fabrique PAS
  // d'ordinal partiel v1 (consigné). barindex n'est pas plot-able ⇒ mark d'ÉGALITÉ combinée :
  // na==na → na (tête, avant 1re clôture des DEUX côtés), puis 1 PARTOUT, jamais 0.
  const res = dagResOf('mark (bar.i @ live(tf("1h"))) == (bar.i @ "1h")');
  assert.equal(res.hasLive, true, 'hasLive (route live présente)');
  const r = run3(res.dag, DATA, 'bar.i égalité forming≡clos');
  const col = r.sinks[0].columns[0];
  const g0 = gateBars(DATA)[0];
  for (let i = 0; i < DATA.time.length; i++) {
    if (i < g0) assert.ok(Number.isNaN(col[i]), `barre ${i} : tête na (aucune unité close)`);
    else assert.equal(col[i], 1, `barre ${i} : ordinaux IDENTIQUES (jamais 0)`);
  }
});

// ── 4. BORNE v1 : op à ÉTAT sous @ live = unsup net ; les jumeaux CLOS restent servis ──

test('forming #8.3b — borne g* : kernel/delay/cross sous @ live(tf) = unsup ; clos INCHANGÉ', () => {
  for (const [src, what] of [
    ['plot sma(close, 5) @ live(tf("1h"))', 'kernel'],
    ['plot close[2] @ live(tf("1h"))', 'delay'],
    ['plot (close cross_up open) @ live(tf("1h"))', 'cross'],
    ['plot scan(close, (prev) -> prev) @ live(tf("1h"))', 'scan'],
  ]) {
    const res = resOf(src);
    assert.equal(res.dag, null, `${what} sous @ live : hors tranche v1`);
    assert.ok(res.unsupported.some((u) => u.what.includes('bucket FORMANT v1')), `${what} : message borne stable`);
  }
  // inertie : les MÊMES receivers sous un clock CLOS restent servis (la borne ne fuit pas)
  run3(dagResOf('plot sma(close, 5) @ "1h"').dag, DATA, 'kernel clos');
  run3(dagResOf('plot close[2] @ "1h"').dag, DATA, 'delay clos');
  run3(dagResOf('plot scan(close, (prev) -> prev) @ "1h"').dag, DATA, 'scan clos');
});

// ── 5. frontières avec #8.1 (taint) : la borne runtime rencontre le pare-feu infer ──

test('forming #8.3b — pare-feu : kernel SUR la série formante = ErrFirewall ; @ imbriqué du formant = ErrFirewall', () => {
  const a = compile('plot sma(close @ live(tf("1h")), 5)');
  assert.ok(a.errs.some((d) => d.code === 'ErrFirewall'), 'sma(formant) : ErrFirewall #8.1 (arg live)');
  const b = compile('plot (close @ live(tf("1h"))) @ "1d"');
  assert.ok(b.errs.some((d) => d.code === 'ErrFirewall'), 'resampler une série formante : ErrFirewall #8.1 (LHS live)');
});
