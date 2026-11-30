// src/flux/lang/extrema-deque.test.mjs — tranche DÉQUE : verrous byte de la famille extrema.
//
// Les kernels highest/lowest/aroonup/aroondown sont des DÉQUES MONOTONES O(1) amorti dans
// les 3 moteurs (interp batch kExtremum/kAroonAge, interp-live ExtremaDeque, wasm
// codegen hilo/aroon (inliné É3c)). La SPEC BYTE reste l'ancien scan chronologique O(p) — comparaisons pures
// ⇒ tout algorithme correct est byte-identique (DESIGN-flux-kernels-neuf §1) — EMBARQUÉ ici
// comme oracle naïf indépendant. Verrous, à l'octet :
//   (1) matrice hostile 3-moteurs ≡ oracle (ties massives, NaN rafales, ±Inf isolés, ±0
//       signés, monotones ↑↓, plateaux, préfixe sale, stride-frontière) × périodes 1..25,
//       close ≠ high (phase décalée) ⇒ le CÂBLAGE des séries est verrouillé aussi ;
//   (2) byte-locks artisanaux ±0 (ties = DERNIÈRE occurrence, bit de signe) + ties aroon ;
//   (3) trou na = EXACTEMENT w barres (naUntil — ±Inf compris, ombres chevauchées) ;
//   (4) snapshot/restore wasm MID-DÉQUE (rings wrappés, ombre naUntil ACTIVE au checkpoint,
//       les tests snapshot pré-existants n'avaient AUCUN extrema) + NaN-canonique ;
//   (5) métamorphiques byte : hilo ×2-équivariant, aroon ×2-invariant, miroirs hi/lo ;
//   (6) knob runtime aroon (le SWEEP wasm-runtime couvre déjà highest/lowest).
// Mutants sémantiques prouvés MORDUS par ce fichier, moteur par moteur (vérif mécanique de
// la tranche) : éviction ties (interp/wasm), expiration off-by-one (interp), naUntil w−1
// (interp), warm-up −1 (live), ring aroon sous-dimensionné wB−1 (wasm).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm, emitDagWasm } from './wasm.ts';
import { attachCompiledFlux } from './wasm-run.ts';

const CANON = new Float64Array(1);
new BigUint64Array(CANON.buffer)[0] = 0x7ff8000000000000n;
const CANON_NAN = CANON[0];
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe : ' + src.split('\n')[0]);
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
function walk(seed, n) {
  const rnd = mulberry(seed), out = new Float64Array(n);
  let p = 100;
  for (let i = 0; i < n; i++) { p = Math.max(1, p + (rnd() - 0.5) * 4); out[i] = p; }
  return out;
}
/** high = x, low = −x (l'aroondown lit low : il reçoit son propre profil hostile, ±0
 * retournés compris), close = x par défaut — le canal métamorphique down≡up (test 5) en
 * découle. La matrice passe un close DISTINCT (phase décalée) : un mutant de câblage
 * « aroonup lit close » ou « aroondown lit high » y devient byte-visible (revue F). */
function mkBarData(x, close = x) {
  const n = x.length;
  const low = new Float64Array(n), time = new Float64Array(n), volume = new Float64Array(n), open = new Float64Array(n);
  for (let i = 0; i < n; i++) { low[i] = -x[i]; time[i] = 1700000000 + i * 60; volume[i] = 1000 + (i % 7); open[i] = x[i > 0 ? i - 1 : 0]; }
  return { time, open, high: x, low, close, volume };
}
/** rotation déterministe (copie) — même classe hostile, phase décalée de k barres. */
const rot = (x, k) => Float64Array.from(x, (_, i) => x[(i + k) % x.length]);
const barAt = (d, i) => ({ time: d.time[i], open: d.open[i], high: d.high[i], low: d.low[i], close: d.close[i], volume: d.volume[i] });

// ── l'ORACLE = l'ancien scan chronologique O(p), verbatim (la spec byte de la famille) ──
function oracleExtremum(src, period, hi) {
  const n = src.length, out = new Float64Array(n).fill(CANON_NAN);
  if (period <= 0 || period > n) return out;
  for (let i = period - 1; i < n; i++) {
    let acc = NaN, ok = true;
    for (let j = i - period + 1; j <= i; j++) {
      const x = src[j];
      if (!Number.isFinite(x)) { ok = false; break; }
      acc = acc !== acc ? x : (hi ? (acc > x ? acc : x) : (acc < x ? acc : x));
    }
    if (ok) out[i] = acc;
  }
  return out;
}
function oracleAroon(src, period, hi) {
  const n = src.length, out = new Float64Array(n).fill(CANON_NAN);
  if (period <= 0 || period + 1 > n) return out;
  for (let i = period; i < n; i++) {
    let best = NaN, bestJ = -1, ok = true;
    for (let j = i - period; j <= i; j++) {
      const x = src[j];
      if (!Number.isFinite(x)) { ok = false; break; }
      if (bestJ < 0 || (hi ? x >= best : x <= best)) { best = x; bestJ = j; }
    }
    if (ok) out[i] = (100 * (period - (i - bestJ))) / period;
  }
  return out;
}

function assertColBytes(col, want, what) {
  const a = u64(col), b = u64(want);
  assert.equal(a.length, b.length, what + ' : longueur');
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) assert.fail(`${what} : barre ${i} — ${a[i].toString(16)} ≠ attendu ${b[i].toString(16)}`);
  }
}

const N = 600;
const FIXTURES = {
  quantTies() { const rnd = mulberry(0xe4e4), x = new Float64Array(N); for (let i = 0; i < N; i++) x[i] = 100 + Math.floor(rnd() * 4); return x; },
  nanBurst() {
    const rnd = mulberry(0xc0de1), x = walk(0xc0de2, N);
    for (let i = 40; i < N;) { const gap = 30 + Math.floor(rnd() * 60), len = 1 + Math.floor(rnd() * 30); for (let k = 0; k < len && i + k < N; k++) x[i + k] = NaN; i += len + gap; }
    return x;
  },
  infIso() { const x = walk(0xd00d, N); for (let i = 97; i < N; i += 97) x[i] = Infinity; for (let i = 131; i < N; i += 131) x[i] = -Infinity; return x; },
  zeroSign() { const pat = [+0, -0, 1, -0, +0, -1, -0, 2, +0, +0, -2, -0], x = new Float64Array(N); for (let i = 0; i < N; i++) x[i] = pat[i % pat.length]; return x; },
  monoUp() { const x = new Float64Array(N); for (let i = 0; i < N; i++) x[i] = 1 + i * 0.5; return x; },
  monoDown() { const x = new Float64Array(N); for (let i = 0; i < N; i++) x[i] = 1e6 - i * 0.5; return x; },
  plateau() {
    const rnd = mulberry(0xf1a7), x = new Float64Array(N);
    let v = 100, i = 0;
    while (i < N) { const len = 5 + Math.floor(rnd() * 30); for (let k = 0; k < len && i < N; k++, i++) x[i] = v; v = v === 100 ? 105 : 100; }
    return x;
  },
  dirtyPrefix() { const x = walk(0x9e9e, N); for (let i = 0; i < 50; i++) x[i] = NaN; return x; },
  nanStride() { const x = walk(0x8a8a, N); for (let i = 8; i < N; i += 8) x[i] = NaN; for (let i = 26; i < N; i += 26) x[i] = NaN; return x; },
};

// ── (1) la matrice : 3 moteurs ≡ oracle, 9 classes hostiles × 5 périodes × 4 kernels ─────
test('déque extrema — matrice hostile : interp/wasm/live ≡ oracle scan naïf, à l\'octet', () => {
  for (const P of [1, 2, 3, 7, 25]) {
    const dagH = dagOf(`plot highest(close, ${P})\nplot lowest(close, ${P})`);
    const dagA = dagOf(`plot aroon(${P})`);
    const cH = compileDagWasm(dagH, { capacity: N });
    const cA = compileDagWasm(dagA, { capacity: N });
    assert.ok(cH.ok && cA.ok, `compile P=${P}`);
    for (const [name, mk] of Object.entries(FIXTURES)) {
      const x = mk();
      // close ≠ high (phase décalée) : verrouille le CÂBLAGE des séries (hilo lit close,
      // aroonup lit high, aroondown lit low) en plus des valeurs — revue F.
      const data = mkBarData(x, rot(x, 7));
      const oH = oracleExtremum(data.close, P, true), oL = oracleExtremum(data.close, P, false);
      const oU = oracleAroon(data.high, P, true), oD = oracleAroon(data.low, P, false);
      const what = `P=${P}/${name}`;
      // interp batch
      const rH = runDag(dagH, data), rA = runDag(dagA, data);
      assert.ok(rH.ok && rA.ok, what);
      assertColBytes(rH.sinks[0].columns[0], oH, `${what} interp highest`);
      assertColBytes(rH.sinks[1].columns[0], oL, `${what} interp lowest`);
      assertColBytes(rA.sinks[0].columns[0], oU, `${what} interp aroon.up`);
      assertColBytes(rA.sinks[0].columns[1], oD, `${what} interp aroon.down`);
      // wasm
      const wH = cH.mod.run(data), wA = cA.mod.run(data);
      assert.ok(wH.ok && wA.ok, what);
      assertColBytes(wH.sinks[0].columns[0], oH, `${what} wasm highest`);
      assertColBytes(wH.sinks[1].columns[0], oL, `${what} wasm lowest`);
      assertColBytes(wA.sinks[0].columns[0], oU, `${what} wasm aroon.up`);
      assertColBytes(wA.sinks[0].columns[1], oD, `${what} wasm aroon.down`);
      // live
      const lH = makeLive(dagH), lA = makeLive(dagA);
      assert.ok(!('error' in lH) && !('error' in lA), what);
      for (let i = 0; i < N; i++) { const b = barAt(data, i); lH.advance(b); lA.advance(b); }
      assertColBytes(lH.sinkColumns()[0].columns[0], oH, `${what} live highest`);
      assertColBytes(lH.sinkColumns()[1].columns[0], oL, `${what} live lowest`);
      assertColBytes(lA.sinkColumns()[0].columns[0], oU, `${what} live aroon.up`);
      assertColBytes(lA.sinkColumns()[0].columns[1], oD, `${what} live aroon.down`);
    }
  }
});

// ── (2) byte-locks artisanaux : ties ±0 = DERNIÈRE occurrence (bit de signe), ties aroon ──
test('déque extrema — byte-locks ±0 et ties : la DERNIÈRE occurrence gagne, au bit près', () => {
  const runAll = (src, x) => {
    const dag = dagOf(src), data = mkBarData(x);
    const r = runDag(dag, data);
    const c = compileDagWasm(dag, { capacity: x.length });
    assert.ok(r.ok && c.ok, src);
    const w = c.mod.run(data);
    assert.ok(w.ok, src);
    const l = makeLive(dag);
    assert.ok(!('error' in l), src);
    for (let i = 0; i < x.length; i++) l.advance(barAt(data, i));
    return { interp: r.sinks[0].columns, wasm: w.sinks[0].columns, live: l.sinkColumns()[0].columns };
  };
  const NEG0 = 0x8000000000000000n, POS0 = 0x0000000000000000n;
  // fenêtre {+0, −0} (et l'inverse) : la comparaison les dit ÉGAUX → la dernière gagne, le
  // BIT DE SIGNE stocké en témoigne (un mutant ties-première-occurrence flippe le bit).
  const pad = [5, 5, 5, 5, 5, 5];
  for (const { kern, first, want } of [
    { kern: 'highest', first: [+0, -0], want: NEG0 },
    { kern: 'highest', first: [-0, +0], want: POS0 },
    { kern: 'lowest', first: [+0, -0], want: NEG0 },
    { kern: 'lowest', first: [-0, +0], want: POS0 },
  ]) {
    const x = Float64Array.from([...first, ...pad]);
    const cols = runAll(`plot ${kern}(close, 2)`, x);
    for (const [eng, cs] of Object.entries(cols)) {
      assert.equal(u64(cs[0])[1], want, `${kern} ${eng} : fenêtre {${first.map((v) => (Object.is(v, -0) ? '−0' : '+0')).join(',')}} → bits du signe`);
    }
  }
  // aroon : tie franche {3, 7, 7} (P=2, i=2) → argmax = DERNIÈRE occurrence (index 2, âge 0)
  // → up = 100 ; à i=3 ({7, 7, 1}) l'occurrence retenue vieillit → up = 50. Un mutant
  // ties-première-occurrence donnerait 0 puis 100.
  const xa = Float64Array.from([3, 7, 7, 1, 1, 1, 1, 1]);
  const colsA = runAll('plot aroon(2)', xa);
  const F = new Float64Array(1);
  const bitsOf = (v) => { F[0] = v; return u64(F)[0]; };
  for (const [eng, cs] of Object.entries(colsA)) {
    assert.equal(u64(cs[0])[2], bitsOf(100), `aroon.up ${eng} : tie → dernière occurrence (100)`);
    assert.equal(u64(cs[0])[3], bitsOf(50), `aroon.up ${eng} : l'occurrence retenue vieillit (50)`);
  }
  // aroon ±0 : {+0, −0} en high, P=1 (fenêtre 2) → tie → dernière → âge 0 → up = 100
  const xz = Float64Array.from([+0, -0, 1, 1]);
  const colsZ = runAll('plot aroon(1)', xz);
  for (const [eng, cs] of Object.entries(colsZ)) {
    assert.equal(u64(cs[0])[1], bitsOf(100), `aroon.up ${eng} : tie ±0 → dernière occurrence`);
  }
});

// ── (3) le trou na fait EXACTEMENT w barres (naUntil) — NaN, ±Inf, ombres chevauchées ────
test('déque extrema — un non-fini ⇒ na sur EXACTEMENT w barres, reprise à l\'octet', () => {
  const isNa = (col, i) => u64(col)[i] === 0x7ff8000000000000n;
  for (const P of [3, 7]) {
    for (const bad of [NaN, Infinity, -Infinity]) {
      const x = walk(0x5150 + P, 120);
      x[17] = bad;   // isolé
      x[90] = bad; x[92] = bad; // ombres chevauchées
      const data = mkBarData(x);
      for (const { src, w, col } of [
        { src: `plot highest(close, ${P})`, w: P, col: (r) => r.sinks[0].columns[0] },
        { src: `plot lowest(close, ${P})`, w: P, col: (r) => r.sinks[0].columns[0] },
        { src: `plot aroon(${P})`, w: P + 1, col: (r) => r.sinks[0].columns[0] },
      ]) {
        const dag = dagOf(src);
        const r = runDag(dag, data);
        assert.ok(r.ok, src);
        const c = col(r);
        const what = `${src} bad=${bad}`;
        // fenêtre propre avant le trou (17 > w pour P≤7 ⇒ warm-up passé)
        assert.ok(!isNa(c, 16), `${what} : barre 16 propre`);
        // ombre = [17, 17+w−1], reprise PILE à 17+w
        for (let i = 17; i < 17 + w; i++) assert.ok(isNa(c, i), `${what} : barre ${i} dans l'ombre`);
        assert.ok(!isNa(c, 17 + w), `${what} : reprise à ${17 + w}`);
        // ombres chevauchées : [90, 92+w−1] d'un seul tenant
        assert.ok(!isNa(c, 89), `${what} : barre 89 propre`);
        for (let i = 90; i < 92 + w; i++) assert.ok(isNa(c, i), `${what} : barre ${i} (chevauchement)`);
        assert.ok(!isNa(c, 92 + w), `${what} : reprise à ${92 + w}`);
      }
    }
  }
});

// ── (4) snapshot/restore wasm MID-DÉQUE : rings wrappés + ombre naUntil ACTIVE au cut ────
test('déque extrema — snapshot/restore MID-DÉQUE (wasm) : reprise à l\'octet, état NaN-canonique', () => {
  const n = 160, cut = 50;
  const x = walk(0x54a9, n);
  const rnd = mulberry(0x54aa);
  for (let i = 30; i <= 45; i++) x[i] = 100 + Math.floor(rnd() * 3); // ties → déques peuplées
  x[47] = NaN; // naUntil hilo = 54, aroon = 57 → ombres ACTIVES à cut=50
  const data = mkBarData(x);
  const src = 'plot highest(close, 7)\nplot lowest(close, 7)\nplot aroon(9)';
  const c = compileDagWasm(dagOf(src), { capacity: n });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const mod = c.mod;
  mod.reset();
  for (let i = 0; i < cut; i++) mod.advance(barAt(data, i)); // tête/queue ≈ 40+ ≫ w : wrappés
  const snap = mod.snapshot();
  assert.equal(snap.length, mod.stateWidth + 2); // SNAP-VER : [magic, identité] + état
  // sérialisation NaN-canonique : les dqv ne stockent QUE des finis, les cellules i32 ont
  // leurs moitiés hautes à zéro — aucune cellule NaN non-canonique possible (header exclu).
  const su = u64(snap);
  const isNanBits = (b) => (b & 0x7ff0000000000000n) === 0x7ff0000000000000n && (b & 0x000fffffffffffffn) !== 0n;
  for (let i = 2; i < su.length; i++) {
    if (isNanBits(su[i])) assert.equal(su[i], 0x7ff8000000000000n, `cellule ${i} : NaN non canonique`);
  }
  for (let i = cut; i < n; i++) mod.advance(barAt(data, i));
  const colsA = mod.sinkColumns().map((s) => s.columns.map((col) => col.slice()));
  mod.restore(snap);
  assert.equal(mod.bars(), cut, 'restore reprend le compteur de barre');
  for (let i = cut; i < n; i++) mod.advance(barAt(data, i));
  const colsB = mod.sinkColumns();
  for (let s = 0; s < colsA.length; s++) {
    for (let k = 0; k < colsA[s].length; k++) assertColBytes(colsB[s].columns[k], colsA[s][k], `snapshot sink ${s} col ${k}`);
  }
  // et la continuation advance ≡ batch run (même module, reset par run)
  const batch = mod.run(data);
  assert.ok(batch.ok);
  for (let s = 0; s < colsA.length; s++) {
    for (let k = 0; k < colsA[s].length; k++) assertColBytes(batch.sinks[s].columns[k], colsA[s][k], `batch≡advance sink ${s} col ${k}`);
  }
});

// ── (5) métamorphiques byte : ×2-équivariance (hilo), ×2-invariance (aroon), miroirs ─────
test('déque extrema — métamorphiques : ×2 équivariant/invariant, down(−x) ≡ up(x), lowest(−x) ≡ −highest(x)', () => {
  for (const fix of ['quantTies', 'nanBurst']) {
    const x = FIXTURES[fix]();
    const x2 = Float64Array.from(x, (v) => 2 * v);
    const xn = Float64Array.from(x, (v) => -v);
    for (const P of [2, 5, 14]) {
      const dagH = dagOf(`plot highest(close, ${P})\nplot lowest(close, ${P})`);
      const dagA = dagOf(`plot aroon(${P})`);
      const r1 = runDag(dagH, mkBarData(x)), r2 = runDag(dagH, mkBarData(x2)), rn = runDag(dagH, mkBarData(xn));
      const a1 = runDag(dagA, mkBarData(x)), a2 = runDag(dagA, mkBarData(x2));
      assert.ok(r1.ok && r2.ok && rn.ok && a1.ok && a2.ok);
      const what = `${fix}/P=${P}`;
      // hilo ×2-équivariant : mêmes na, et 2·v bit-exact (le doublement f64 est exact)
      for (const [s, name] of [[0, 'highest'], [1, 'lowest']]) {
        const c1 = r1.sinks[s].columns[0], c2 = r2.sinks[s].columns[0];
        for (let i = 0; i < c1.length; i++) {
          if (c1[i] !== c1[i]) assert.ok(c2[i] !== c2[i], `${what} ${name} ×2 : na à ${i}`);
          else assert.ok(Object.is(c2[i], 2 * c1[i]), `${what} ${name} ×2 : barre ${i}`);
        }
      }
      // aroon ×2-INVARIANT (ne dépend que de l'argmax) : colonnes byte-identiques
      assertColBytes(a2.sinks[0].columns[0], a1.sinks[0].columns[0], `${what} aroon.up ×2`);
      assertColBytes(a2.sinks[0].columns[1], a1.sinks[0].columns[1], `${what} aroon.down ×2`);
      // miroir interne : low = −high par construction ⇒ aroondown(−x) ≡ aroonup(x), à l'octet
      assertColBytes(a1.sinks[0].columns[1], a1.sinks[0].columns[0], `${what} down(−x) ≡ up(x)`);
      // miroir hilo : lowest(−x) ≡ −highest(x) (négation bit-exacte, ±0 compris)
      const hi1 = r1.sinks[0].columns[0], loN = rn.sinks[1].columns[0];
      for (let i = 0; i < hi1.length; i++) {
        if (hi1[i] !== hi1[i]) assert.ok(loN[i] !== loN[i], `${what} miroir : na à ${i}`);
        else assert.ok(Object.is(loN[i], -hi1[i]), `${what} miroir lowest(−x) : barre ${i}`);
      }
    }
  }
});

// ── (6) knob runtime aroon : runtime+setParams(K) ≡ const(K) ≡ interp(K) (byte) ──────────
test('déque extrema — aroon(input(p)) : runtime+setParams ≡ const ≡ interp, à l\'octet', () => {
  const x = FIXTURES.nanBurst().slice(0, 300);
  const data = mkBarData(x);
  const dag = dagOf('plot aroon(input(10, 1..60))');
  const rt = emitDagWasm(dag, { mode: 'runtime' });
  assert.ok(!('error' in rt), 'error' in rt ? rt.error : '');
  const meta = {
    capacity: rt.capacity, pages: rt.layout.pages, totalBytes: rt.layout.totalBytes,
    stateBytes: rt.layout.stateBytes, barBase: rt.layout.barBase, sinkColumnCount: rt.layout.uniqueDeps.length,
    sinks: dag.sinks.map((k) => ({ s: k.s, label: k.label, kinds: k.kinds, names: k.names, colOffsets: k.deps.map((d) => rt.layout.colBase.get(d)) })),
    paramCells: rt.paramCells,
  };
  const at = attachCompiledFlux(rt.bytes, meta);
  assert.ok(at.ok, at.ok ? '' : at.error);
  const rtMod = at.mod;
  const nRun = Math.min(rtMod.capacity, x.length);
  const Dn = { time: data.time.subarray(0, nRun), open: data.open.subarray(0, nRun), high: data.high.subarray(0, nRun), low: data.low.subarray(0, nRun), close: data.close.subarray(0, nRun), volume: data.volume.subarray(0, nRun) };
  for (const k of [1, 10, 25, 60]) {
    const inputs = new Map(rt.paramCells.map((cell) => [cell.inputId, k]));
    assert.equal(rtMod.setParams(inputs), rt.paramCells.length, 'setParams écrit la cellule');
    const rRun = rtMod.run(Dn);
    assert.ok(rRun.ok, `runtime k=${k}`);
    const oracle = runDag(dag, Dn, inputs);
    assert.ok(oracle.ok, `interp k=${k}`);
    assertColBytes(rRun.sinks[0].columns[0], oracle.sinks[0].columns[0], `aroon knob=${k} up runtime≡interp`);
    assertColBytes(rRun.sinks[0].columns[1], oracle.sinks[0].columns[1], `aroon knob=${k} down runtime≡interp`);
    const cst = compileDagWasm(dag, { inputs, capacity: nRun });
    assert.ok(cst.ok, `const k=${k}`);
    const cRun = cst.mod.run(Dn);
    assert.ok(cRun.ok);
    assertColBytes(cRun.sinks[0].columns[0], rRun.sinks[0].columns[0], `aroon knob=${k} up const≡runtime`);
    assertColBytes(cRun.sinks[0].columns[1], rRun.sinks[0].columns[1], `aroon knob=${k} down const≡runtime`);
  }
});
