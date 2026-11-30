// src/flux/lang/scan.test.mjs — T5 scan/stateful (§3.5) : le FEEDBACK BORNÉ (règle Lustre).
//
//   y[0] = seed(barre 0) ; y[t] = corps(prev = y[t−1], captures(t)). Corps = sous-graphe PUR
//   (cône de feedback extrait au lowering ; op à état dans le cône = unsup). stateful = état
//   RECORD (une cellule par champ) + `bar` (record des 6 sources). gscan = par UNITÉ @clock.
//
//   §1 Lustre pin + hoisting (les sous-exprs hors-feedback restent dans le graphe principal)
//   §2 métamorphique : scan+nz ≡ cum à l'OCTET (NaN) + divergence ±Inf CONSCIENTE pinnée
//   §3 LE TEST-ROI (§3.6 « var → scan ») : l'ema RÉIMPLÉMENTÉ en stateful {carry,run,sum}
//      est BYTE-IDENTIQUE au kernel ema — graine SMA, trous, mêmes f64
//   §4 @clock : gscan (seed à la 1re clôture, pas par unité, tenue) — golden main
//   §5 rejets : kernel/delay/scan dans le feedback, seed non-record, champ manquant, budget
//   §6 gate I7 + A13 + dag forgé (corps) ; §7 CSE ; §8 hygiène (shadowing, imbrication saine)
// Run : node --test --experimental-strip-types src/flux/lang/scan.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, stateCellsOf } from './dag.ts';
import { validateDagShape } from './dag-validate.ts';
import { MAX_NODES } from './limits.ts'; // forge R4-Z5 : corps > maxNodes, relatif au budget courant
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';
import { costOfDag } from './cost.ts';

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { prog, inf, errs: inf.diagnostics.filter((d) => d.severity === 'error') };
}
function dagOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.deepEqual(res.unsupported, [], `lowering : ${src}`);
  assert.ok(res.dag, `dag : ${src}`);
  return res.dag;
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function runBoth(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const live = makeLive(dag);
  assert.ok(!('ok' in live), `live (${what})`);
  for (let i = 0; i < data.close.length; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  }
  const lc = live.sinkColumns();
  for (let s = 0; s < r.sinks.length; s++) {
    for (let c = 0; c < r.sinks[s].columns.length; c++) {
      const ua = u64(lc[s].columns[c]), ub = u64(r.sinks[s].columns[c]);
      for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `${what} sink ${s} col ${c} barre ${i} (live≡batch)`);
    }
  }
  return r;
}
function mkData(n, { holes = false, inf = false } = {}) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * 1200;
    d.close[i] = 100 + Math.sin(i * 0.7) * 9 + i * 0.25;
    d.open[i] = d.close[i] - 0.5; d.high[i] = d.close[i] + 1.25; d.low[i] = d.close[i] - 1.25; d.volume[i] = 10 + (i % 7);
    if (holes && i % 7 === 3) d.close[i] = NaN;
    if (holes && i % 11 === 5) { d.open[i] = NaN; d.high[i] = NaN; d.low[i] = NaN; d.close[i] = NaN; d.volume[i] = NaN; }
    if (inf && i % 13 === 8) d.close[i] = Infinity;
  }
  return d;
}

// ── §1 Lustre + hoisting ────────────────────────────────────────────────────

test('T5 §1 — Pine-var : y[t] = corps(prev = t==0 ? seed(0) : y[t−1]) — le corps tourne dès la barre 0', () => {
  const data = mkData(10);
  const r = runBoth(dagOf('plot scan(close, (p) -> p * 2)'), data, 'pine-var');
  const c = r.sinks[0].columns[0];
  assert.equal(c[0], data.close[0] * 2, 'y[0] = corps(seed) — la preuve §3.6 var→scan l’exige (parité kernels)');
  assert.equal(c[1], data.close[0] * 4);
  assert.equal(c[3], data.close[0] * 16);
  // na dans le feedback : la primitive est BRUTE (nz à la charge de l'auteur)
  const r2 = runBoth(dagOf('plot scan(na, (p) -> p + 1)'), data, 'na-prev');
  assert.ok(r2.sinks[0].columns[0].every((v) => Number.isNaN(v)), 'na + 1 = na pour toujours (brut)');
});

test('T5 §1b — HOISTING : les sous-exprs indépendantes de prev restent HORS du corps', () => {
  // ema(close, 3) ne dépend pas de prev ⇒ nœud kernel du graphe PRINCIPAL, capturé —
  // le corps ne contient que { sprev, scap, bin(+) } (+ le nz inliné)
  const dag = dagOf('plot scan(0, (p) -> p + nz(ema(close, 3), 0))');
  const sc = dag.nodes.find((n) => n.o.op === 'scan');
  assert.ok(sc, 'nœud scan présent');
  assert.ok(dag.nodes.some((n) => n.o.op === 'kernel' && n.o.id === 'ema'), 'l’ema vit dans le graphe principal');
  assert.ok(sc.o.body.nodes.length <= 4, `corps minimal (${sc.o.body.nodes.length} nœuds : sprev + scap + nz? + add)`);
  assert.equal(sc.deps.length, 2, 'seed + 1 capture (le nz est hors ou dans le corps, mais l’ema est capturé)');
});

// ── §2 métamorphique scan ≡ cum ─────────────────────────────────────────────

test('T5 §2 — scan(0, p -> p + nz(close, 0)) ≡ cum(close) à l’OCTET sur NaN ; ±Inf diverge (pin conscient)', () => {
  const data = mkData(60, { holes: true });
  const d2 = dagOf('plot scan(0, (p) -> p + nz(close, 0))');
  const r2 = runBoth(d2, data, 'scan-cum');
  // cum(close) : pas de surface directe — le kernel cum est atteint par obv (cum(signe·vol)) ;
  // on réplique kCum en JS ici (source unique interp exportée non nécessaire : la LOI est
  // « somme des closes finies, trous sautés, ±Inf sauté ») — pin NaN-only :
  let acc = 0;
  for (let i = 0; i < 60; i++) {
    if (Number.isFinite(data.close[i])) acc += data.close[i];
    const got = r2.sinks[0].columns[0][i];
    assert.equal(got, acc, `Σ nz(close,0) (barre ${i})`);
  }
  // ±Inf : le scan PROPAGE (nz laisse passer Inf), kCum SAUTE — divergence de classe pinnée
  const di = mkData(20, { inf: true });
  const ri = runBoth(d2, di, 'scan-inf');
  const iInf = 8; // première barre Inf
  assert.equal(ri.sinks[0].columns[0][iInf], Infinity, 'le scan propage ∞ (na seul est absorbé par nz)');
});

// ── §3 LE TEST-ROI : ema en stateful ≡ kernel ema (byte) ────────────────────

test('T5 §3 — expressivité §3.6 : l’ema RÉIMPLÉMENTÉ en stateful est BYTE-IDENTIQUE au kernel', () => {
  // kEma p=5 : seed = SMA des 5 premières finies CONSÉCUTIVES (trou pendant la graine ⇒
  // run/sum = 0) ; steady : carry = α·x + (1−α)·carry, trou ⇒ carry conservé + sortie na.
  // α = 2/6 et (1 − 2/6) écrits en CONSTANTES FOLDÉES — les mêmes f64 que le constructeur.
  // l'indicateur de graine = le compteur run (jamais de == sur le carry : un champ na-init
  // s'élargit en quantity au [RecordLit], et [CmpEq] REFUSE quantity — c'est le design)
  const src = `
fin = nz(close - close == 0, 0)
s = stateful({carry: na, run: 0, sum: 0}, (st, bar) -> {
  carry: if st.run >= 5 then (if nz(bar.close - bar.close == 0, 0) then (2 / 6) * bar.close + (1 - 2 / 6) * st.carry else st.carry)
         else (if nz(bar.close - bar.close == 0, 0) and st.run + 1 == 5 then (st.sum + bar.close) / 5 else na),
  run: if st.run >= 5 then st.run else (if nz(bar.close - bar.close == 0, 0) then st.run + 1 else 0),
  sum: if st.run >= 5 then st.sum else (if nz(bar.close - bar.close == 0, 0) then st.sum + bar.close else 0)
})
plot if s.run >= 5 and fin then s.carry else na, ema(close, 5)`;
  const dag = dagOf(src);
  for (const data of [mkData(80), mkData(80, { holes: true })]) {
    const r = runBoth(dag, data, 'ema-stateful');
    const [mine, kernel] = r.sinks[0].columns;
    const ua = u64(mine), ub = u64(kernel);
    for (let i = 0; i < 80; i++) {
      assert.equal(ua[i], ub[i], `stateful-ema ≡ kernel ema à l'octet (barre ${i} : ${mine[i]} vs ${kernel[i]})`);
    }
  }
  // …et la gate I7 le prouve aussi côté wasm
  const w = compileDagWasm(dag);
  assert.ok(w.ok, w.ok ? '' : w.error);
});

// ── §4 @clock ───────────────────────────────────────────────────────────────

test('T5 §4 — gscan : seed à la PREMIÈRE clôture, pas par UNITÉ, valeur tenue, na avant', () => {
  const data = mkData(24); // barres 20 min → unités 1h de 3 barres, 1re frontière barre 3
  for (let i = 0; i < 24; i++) data.close[i] = 100 + i;
  const r = runBoth(dagOf('plot scan(0, (p) -> p + nz(close, 0))@"1h"'), data, 'gscan');
  const c = r.sinks[0].columns[0];
  for (let i = 0; i < 3; i++) assert.ok(Number.isNaN(c[i]), `na avant la 1re clôture (barre ${i})`);
  assert.equal(c[3], 102, 'corps(seed=0) à la première clôture : 0 + close-d’unité (close[2])');
  assert.equal(c[6], 102 + 105, '+ close[5]');
  assert.equal(c[7], 102 + 105, 'tenue entre commits');
  assert.equal(c[9], 102 + 105 + 108, '+ close[8]');
  const w = compileDagWasm(dagOf('plot scan(0, (p) -> p + nz(close, 0))@"1h"'));
  assert.ok(w.ok, w.ok ? '' : w.error);
});

// ── §5 rejets ───────────────────────────────────────────────────────────────

test('T5 §5 — pureté du feedback : kernel/delay/cross/scan dans le cône = unsup PROPRE', () => {
  const unsupOf = (src) => {
    const { prog, inf } = compile(src);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, `dag null attendu : ${src}`);
    return res.unsupported.map((u) => u.what).join(' | ');
  };
  assert.match(unsupOf('plot scan(0, (p) -> ema(p, 3))'), /op à état « kernel »/);
  assert.match(unsupOf('plot scan(0, (p) -> p[1])'), /op à état « delay »/);
  assert.match(unsupOf('plot scan(0, (p) -> scan(p, (q) -> q + 1))'), /op à état « scan »/);
  assert.match(unsupOf('plot scan(0, (p) -> p + 1)[1] + scan(0, (p) -> nz(p cross_up close, 0))'), /op à état « cross »/);
  // seed non-record pour stateful : ErrArg à l'INFER (pas un unsup)
  {
    const { errs } = compile('plot stateful(0, (st, bar) -> st + 1)');
    assert.ok(errs.some((d) => d.message.includes('RECORD')), errs[0]?.message);
  }
  // champ manquant dans le pas
  {
    const { prog, inf } = compile('s = stateful({a: 0, b: 0}, (st, bar) -> {a: st.a + 1})\nplot s.a');
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null);
  }
  // hors-feedback : un scan DANS un scan mais indépendant de prev = hoisté, LÉGAL
  const ok = dagOf('inner = scan(0, (q) -> q + 1)\nplot scan(0, (p) -> p + nz(inner, 0))');
  assert.equal(ok.nodes.filter((n) => n.o.op === 'scan').length, 2, 'les deux scans coexistent (l’interne capturé)');
});

// ── §6 gate + A13 + forge ───────────────────────────────────────────────────

test('T5 §6 — gate I7 (matrice), A13 (cells par champ), coût fini, dag forgé rejeté en miroir', () => {
  const programs = [
    'plot scan(0, (p) -> p * 0.5 + close * 0.5)',
    'plot scan(100, (p) -> math.min(math.max(p + nz(returns(close), 0) * 100, 0), 200))',
    's = stateful({up: 0, dn: 0}, (st, bar) -> {up: nz(st.up, 0) + nz(math.max(bar.close - bar.open, 0), 0), dn: nz(st.dn, 0) + nz(math.max(bar.open - bar.close, 0), 0)})\nplot s.up / (s.up + s.dn + 1)',
    'plot scan(0, (p) -> p + nz(close, 0))@"4h"',
    'plot scan(0, (p) -> p % 7 + 1)',
  ];
  const dh = mkData(70, { holes: true });
  for (const src of programs) {
    const dag = dagOf(src);
    runBoth(dag, dh, src.split('\n')[0]);
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate : ${src.split('\n')[0]} — ${w.ok ? '' : w.error}`);
    const c = costOfDag(dag);
    assert.ok(Number.isFinite(c) && c > 0, 'coût fini > 0');
  }
  assert.equal(stateCellsOf({ op: 'scan', fields: null, body: { nodes: [], roots: [0] } }, null), 1);
  assert.equal(stateCellsOf({ op: 'scan', fields: ['a', 'b', 'c'], body: { nodes: [], roots: [0, 0, 0] } }, null), 3);
  assert.equal(stateCellsOf({ op: 'gscan', fields: ['a', 'b'], body: { nodes: [], roots: [0, 0] } }, null), 3, '+ j');
  // forge : corps malformé rejeté par validateDagShape ET les 3 moteurs (miroir)
  const dag = dagOf('plot scan(0, (p) -> p + nz(close, 0))');
  const forge = (mut) => {
    const d2 = { nodes: dag.nodes.map((n) => ({ ...n, o: JSON.parse(JSON.stringify(n.o)) })), sinks: dag.sinks, memPlan: dag.memPlan };
    mut(d2);
    return d2;
  };
  const bads = [
    forge((d) => { for (const n of d.nodes) if (n.o.op === 'scan') n.o.body.roots = [99]; }),
    forge((d) => { for (const n of d.nodes) if (n.o.op === 'scan') n.o.body.nodes.push({ o: { op: 'kernel', id: 'ema', field: null }, deps: [] }); }),
    forge((d) => { for (const n of d.nodes) if (n.o.op === 'scan') for (const bn of n.o.body.nodes) if (bn.o.op === 'scap') bn.o.k = 42; }),
    // revue Z7-F2 : deps insuffisantes (nCaps < 0) — `badScanBody` ne le gardait pas alors que
    // `validateDagShape` oui ⇒ divergence (validate rejette, runDag throw, live tourne).
    forge((d) => { for (const n of d.nodes) if (n.o.op === 'scan') n.deps = []; }),
  ];
  const tiny = mkData(4);
  for (const bad of bads) {
    assert.ok(validateDagShape(bad) !== null, 'validateDagShape rejette');
    const b = runDag(bad, tiny);
    assert.ok(!b.ok, 'batch rejette');
    const l = makeLive(bad);
    assert.ok('ok' in l && !l.ok, 'live rejette');
  }
});

// ── §7 CSE + §8 hygiène ─────────────────────────────────────────────────────

test('T5 §7 — CSE : deux scans structurellement identiques fusionnent ; distincts ne fusionnent pas', () => {
  const one = dagOf('plot scan(0, (p) -> p + nz(close, 0)) - scan(0, (q) -> q + nz(close, 0))');
  assert.equal(one.nodes.filter((n) => n.o.op === 'scan').length, 1, 'même corps (noms de param sans effet) = un nœud');
  const two = dagOf('plot scan(0, (p) -> p + nz(close, 0)) - scan(1, (p) -> p + nz(close, 0))');
  assert.equal(two.nodes.filter((n) => n.o.op === 'scan').length, 2, 'seeds ≠ = deux nœuds');
});

test('T5 §8 — hygiène : shadowing des params, le prev de l’un n’est jamais celui de l’autre', () => {
  const data = mkData(16);
  // paramètre qui masque une liaison externe + deux scans imbriqués hors-feedback aux mêmes noms
  const r = runBoth(dagOf('p = 42\nx = scan(0, (p) -> p + 1)\ny = scan(100, (p) -> p + 2)\nplot x + y + p'), data, 'shadow');
  const c = r.sinks[0].columns[0];
  assert.equal(c[0], 1 + 102 + 42, 'Pine-var : le corps tourne dès la barre 0');
  assert.equal(c[2], 3 + 106 + 42, 'chaque scan avance sur SON état');
});

test('T5 R4-Z3 — la CELLULE d’état est SCALAIRE : seed bundle rejeté au LOWERING (miroir de la forme indexée)', () => {
  // AVANT : scan([close, open], …) passait infer ET lowering (le record atterrissait en dep
  // du scan runtime) ; validate PASSAIT, les 3 moteurs rejetaient TARD. La forme indexée
  // scan([…])[0] rejetait déjà — le miroir manquait sur la forme nue.
  const un = (src, what) => {
    const { prog, inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer : ${what}`);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, `unsup attendu : ${what}`);
    assert.match(res.unsupported.map((u) => u.what).join(' '), /SCALAIRE/, `message : ${what}`);
  };
  un('plot scan([close, open], (p) -> p)', 'scan(vec littéral)');
  un('plot scan(window(close, 2), (p) -> p)', 'scan(window)');
  un('plot scan(vec.range(3), (p) -> p)', 'scan(vec.range)');
  un('s = stateful({v: [close, open]}, (st, bar) -> {v: st.v})\nplot s.v', 'stateful champ-vec');
  // témoins : scan scalaire et stateful record-de-scalaires INTACTS (parité batch/wasm)
  const sc = dagOf('e0 = scan(close, (p) -> 0.1 * close + 0.9 * p)\nplot e0');
  assert.ok(runDag(sc, mkData(8)).ok && compileDagWasm(sc).ok, 'scan scalaire intact');
  const st = dagOf('s = stateful({carry: na, run: 0}, (st, bar) -> {carry: nz(st.carry, bar.close), run: st.run + 1})\nplot s.run');
  assert.ok(runDag(st, mkData(8)).ok && compileDagWasm(st).ok, 'stateful record scalaire intact');
});

test('T5 R4-Z5 — forge du CORPS (nœud sans .o ; corps > maxNodes) : rejet SANS THROW, 4 voies MIROIR', () => {
  const mk = () => structuredClone(dagOf('e0 = scan(close, (p) -> 0.1 * close + 0.9 * p)\nplot e0'));
  const data = mkData(6);
  const voies = (d, what) => {
    assert.notEqual(validateDagShape(d), null, `${what} : validate rejette`);
    let threw = false, r = null;
    try { r = runDag(d, data); } catch { threw = true; }
    assert.ok(!threw && r !== null && !r.ok, `${what} : batch {ok:false} SANS throw (avant : TypeError)`);
    let lthrew = false, lv = null;
    try { lv = makeLive(d); } catch { lthrew = true; }
    assert.ok(!lthrew && lv !== null && 'ok' in lv && !lv.ok, `${what} : live {ok:false} au setup SANS throw`);
    assert.ok(!compileDagWasm(d).ok, `${what} : wasm rejette`);
  };
  { // nœud de corps SANS .o — la condition OPS.has(n.o.op) jetait avant le message n?.o?.op
    const d = mk();
    const s = d.nodes.find((n) => n.o.op === 'scan');
    s.o.body.nodes.push({ deps: [] });
    s.o.body.roots = [s.o.body.nodes.length - 1];
    voies(d, 'corps sans .o');
  }
  { // corps > maxNodes — batch/live ACCEPTAIENT (sur-allocation scanVals), validate/wasm rejetaient
    const d = mk();
    const B = d.nodes.find((n) => n.o.op === 'scan').o.body;
    let last = B.roots[0];
    for (let i = 0; i < MAX_NODES + 80; i++) { B.nodes.push({ o: { op: 'bin', o: '+' }, deps: [last, last] }); last = B.nodes.length - 1; }
    B.roots = [last];
    voies(d, 'corps > maxNodes');
  }
});

test('T5 R8-Z6 — seed DÉCIMAL de scan/stateful : rejet A11 PROPRE au lowering (dernier site runtime-dep sans ceinture)', () => {
  const un = (src, what) => {
    const { prog, inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer : ${what}`);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, `unsup attendu : ${what}`);
    assert.match(res.unsupported.map((u) => u.what).join(' '), /A11|toFloat/, `message : ${what}`);
  };
  un('plot toFloat(scan(1.5d, (p) -> p))', 'scan seed déc');
  un('s = stateful({c: 1.5d, r: 0}, (st, bar) -> {c: st.c, r: st.r + 1})\nplot toFloat(s.c)', 'stateful champ-seed déc');
  // témoins : f64 et conversion explicite intacts (batch+wasm)
  const sc = dagOf('plot scan(1.5, (p) -> p)');
  assert.ok(runDag(sc, mkData(6)).ok && compileDagWasm(sc).ok, 'seed 1.5 f64 intact');
  const tf = dagOf('plot scan(toFloat(1.5d), (p) -> p)');
  assert.ok(runDag(tf, mkData(6)).ok && compileDagWasm(tf).ok, 'seed toFloat(1.5d) intact');
});

test('T5 R11-Z5 — hold warm-up @clock NEUTRALISÉ dans un corps de feedback : bras na MORT ⇒ transparent (≡ forme plate)', () => {
  // AVANT [HIGH] : un match na-couvert ←prev DANS le cône d'un scan/stateful sous @ recevait
  // le hold R10 (clockNaHold) — son select tombait dans le cône, l'opérande cum(gate)>0
  // (non-teinté) était ré-échantillonné agg-last sur l'unité EN FORMATION ⇒ 0 au 1er commit
  // ⇒ NaN empoisonnait TOUTE la récurrence (batch≡live≡wasm concordants sur la valeur
  // FAUSSE — hors I7 : observé na×6, 7×3, 115×3 au lieu de 103/208/316). Oracle : prev part
  // du seed FINI et ne redevient jamais na ⇒ le bras na est MORT ⇒ ≡ forme PLATE, à l'octet.
  // Couvre les 3 orthographes du na-remède (match / ?? / nz — les holds ??/nz sont nés au
  // MÊME round : sans le drapeau inScanBody ils auraient introduit le même poison).
  const N = 12, mk = () => new Float64Array(N);
  const d = { time: new Float64Array(N).map((_, i) => 1700000000 + i * 1200), open: mk().fill(1), high: mk().fill(1e4), low: mk().fill(0), close: new Float64Array(N).map((_, i) => 100 + i), volume: mk().fill(5) };
  const FLAT_SCAN = 'plot scan(1, (p) -> p + nz(close, 0))@"1h"';
  const PAIRS = [
    ['scan match', 'plot scan(1, (p) -> match p { na -> 7.0, c -> c + nz(close, 0) })@"1h"', FLAT_SCAN],
    ['scan ??', 'plot scan(1, (p) -> (p ?? 7.0) + nz(close, 0))@"1h"', FLAT_SCAN],
    ['scan nz', 'plot scan(1, (p) -> nz(p, 7.0) + nz(close, 0))@"1h"', FLAT_SCAN],
    ['stateful match', 'plot stateful({a: 1}, (st, bar) -> {a: (match st.a { na -> 7.0, x -> x + nz(close, 0) })}).a@"1h"', 'plot stateful({a: 1}, (st, bar) -> {a: st.a + nz(close, 0)}).a@"1h"'],
  ];
  for (const [name, covered, flat] of PAIRS) {
    const dg = dagOf(covered);
    const r = runBoth(dg, d, `R11 ${name}`);
    const rf = runBoth(dagOf(flat), d, `R11 ${name} (plate)`);
    const a = u64(r.sinks[0].columns[0]), b = u64(rf.sinks[0].columns[0]);
    for (let i = 0; i < N; i++) assert.equal(a[i], b[i], `R11 ${name} : ≡ forme plate à l'octet (barre ${i})`);
    const w = compileDagWasm(dg);
    assert.ok(w.ok, `R11 ${name} : wasm + I7`);
    // R12-Z5 : le sceau court AUSSI wasm sur SES données (le gate I7 ne tourne que sur le
    // corpus synthétique — un sceau « .ok seul » était plus faible qu'il n'y paraissait)
    const wc = u64(w.mod.run(d).sinks[0].columns[0]);
    for (let i = 0; i < N; i++) assert.equal(wc[i], a[i], `R11 ${name} : wasm ≡ batch sur les données du sceau (barre ${i})`);
  }
  // pin ABSOLU (pas seulement A≡B) : la récurrence PROGRESSE — 1+102=103, +105=208, +108=316
  const pin = runDag(dagOf(PAIRS[0][1]), d).sinks[0].columns[0];
  assert.deepEqual([pin[3], pin[6], pin[9]], [103, 208, 316], "R11 : le 1er commit n'est pas empoisonné (103/208/316)");
  // témoins : HORS corps le hold reste ACTIF (warm-up na tenu) ; le na de VALEUR route en corps
  const top = runDag(dagOf('plot (match close { na -> 42.0, c -> c })@"1h"'), d).sinks[0].columns[0];
  for (const i of [0, 1, 2]) assert.ok(Number.isNaN(top[i]), 'R11 témoin : hold top-level intact (warm-up na-tenu)');
});

test('T5 R12-Z5 — exemption STATE-DERIVED : un scalaire feedback-dérivé déstructuré en corps sous @ n’est plus sur-rejeté', () => {
  // AVANT [LOW fail-closed, pré-existant] : sampled() ré-échantillonnait en clkagg un nœud
  // du CÔNE non teinté-domaine (`match (p+0) { z -> z }` : l'ident de bras re-lie un
  // scrutinee CALCULÉ ←prev) — le clkagg tombait dans le cône ⇒ « op à état dans le
  // feedback » sur des programmes VALIDES (≡ leur forme plate, qui compilait). Teinte
  // feedbackTaint (germée aux sph, propagée par deps dans node()) : une valeur state-derived
  // est DÉJÀ unit-domaine — exemptée d'échantillonnage. Les CAPTURES (jamais sph-dérivées)
  // restent échantillonnées : la sémantique des commits est intacte.
  const N = 12, mk = () => new Float64Array(N);
  const d = { time: new Float64Array(N).map((_, i) => 1700000000 + i * 1200), open: mk().fill(1), high: mk().fill(1e4), low: mk().fill(0), close: new Float64Array(N).map((_, i) => 100 + i), volume: mk().fill(5) };
  // (1) matrice ex-sur-rejetée ≡ forme PLATE à l'octet (3 moteurs : runBoth + wasm-run)
  const PAIRS = [
    ['ident de bras', 'plot scan(1, (p) -> match (p + 0) { z -> z })@"1h"', 'plot scan(1, (p) -> p + 0)@"1h"'],
    ['chaîne p+0+0', 'plot scan(1, (p) -> match (p + 0 + 0) { z -> z })@"1h"', 'plot scan(1, (p) -> p)@"1h"'],
    ['proj record', 'plot scan(1, (p) -> {x: p + 0}.x)@"1h"', 'plot scan(1, (p) -> p)@"1h"'],
    ['vec[i] const', 'plot scan(1, (p) -> [p + 0, 9.0][0])@"1h"', 'plot scan(1, (p) -> p)@"1h"'],
    ['stateful champ', 'plot stateful({a: 1}, (st, bar) -> {a: match (st.a + 0) { q -> q + nz(close, 0) }}).a@"1h"', 'plot stateful({a: 1}, (st, bar) -> {a: st.a + nz(close, 0)}).a@"1h"'],
  ];
  for (const [name, cov, flat] of PAIRS) {
    const dg = dagOf(cov);
    const r = runBoth(dg, d, `R12 ${name}`);
    const rf = runBoth(dagOf(flat), d, `R12 ${name} (plate)`);
    const a = u64(r.sinks[0].columns[0]), b = u64(rf.sinks[0].columns[0]);
    for (let i = 0; i < N; i++) assert.equal(a[i], b[i], `R12 ${name} ≡ plate (barre ${i})`);
    const w = compileDagWasm(dg);
    assert.ok(w.ok, `R12 ${name} : wasm + I7`);
    const wc = u64(w.mod.run(d).sinks[0].columns[0]);
    for (let i = 0; i < N; i++) assert.equal(wc[i], a[i], `R12 ${name} : wasm ≡ batch (barre ${i})`);
  }
  // (2) témoin : la CAPTURE reste échantillonnée — unité close toute-na ⇒ défaut 42 appliqué
  const dNa = { ...d, close: new Float64Array(N).map((_, i) => (i >= 3 && i <= 5 ? NaN : 100 + i)) };
  const cap = runBoth(dagOf('plot scan(1, (p) -> (match (p + 0) { z -> z }) + nz(close, 42.0))@"1h"'), dNa, 'R12 capture');
  assert.deepEqual([cap.sinks[0].columns[0][3], cap.sinks[0].columns[0][6], cap.sinks[0].columns[0][9]], [103, 145, 253], 'R12 : capture échantillonnée (42 appliqué : 103 → 145 → 253)');
  // (3) rejets LÉGITIMES préservés : un vrai op à ÉTAT ←prev reste hors-tranche
  const unsup = (src) => {
    const { prog, inf } = compile(src);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, `rejet attendu : ${src}`);
    return res.unsupported.map((u) => u.what).join('|');
  };
  assert.match(unsup('plot scan(1, (p) -> ema(p + 0, 3))@"1h"'), /op à état/, 'ema←prev : toujours rejeté');
  assert.match(unsup('plot scan(1, (p) -> scan(p + 0, (q) -> q))@"1h"'), /op à état/, 'scan←prev : toujours rejeté');
  // (4) hors-@ : l'exemption est un no-op sans clock (byte-identique à la plate)
  const h1 = u64(runBoth(dagOf('plot scan(1, (p) -> match (p + 0) { z -> z })'), d, 'R12 hors-@').sinks[0].columns[0]);
  const h2 = u64(runBoth(dagOf('plot scan(1, (p) -> p)'), d, 'R12 hors-@ plate').sinks[0].columns[0]);
  for (let i = 0; i < N; i++) assert.equal(h1[i], h2[i], `R12 hors-@ ≡ plate (barre ${i})`);
});
