// src/flux/lang/wasm-runtime.test.mjs — P2 étape 7a : le mode d'émission param-RUNTIME.
//
// DESIGN-flux-wasm-runtime §2.3 : un module distribué NE PEUT PAS être par-(dag,params) —
// les knobs vivent dans un BLOC DE PARAMS mémoire, l'état est alloué aux BORNES déclarées,
// reset() clampe (miroir inputVal) et $step lit/dérive les scalaires. UN module sert tous
// les réglages sans compilateur. Ce pare-feu prouve, À L'OCTET, sur un SWEEP de knobs :
//   (a) runtime+setParams(K) ≡ const(K)  — les deux modes partagent l'émetteur ;
//   (b) runtime+setParams(K) ≡ interp(dag, K)  — la correction (l'oracle de la gate) ;
//   (c) live (advance) ≡ batch en runtime ; (d) clamp lo/hi = inputVal ; (e) défauts à
//   l'attache ; (f) Memory min=max dimensionnée à la BORNE (hi/N_MAX) ; (g) totalité de
//   setParams sur entrée forgée ; (h) knob-VALEUR (non période) ; (i) knob NON BORNÉ.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, KERNEL_LEN_SLOTS } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts'; // P2.5 : jambe lockstep du 3ᵉ moteur
import { emitDagWasm, compileDagWasm, compileDagWasmPack, compileMergedDagWasm } from './wasm.ts'; // compileDagWasm : jambe DÉLAI item 3 (validateDagShape) ; Pack/Merged : pins des VOIES SERVIES (P2.11)
import { attachCompiledFlux, PAGE } from './wasm-run.ts';
import { N_MAX_SERVER } from './limits.ts'; // item 3 panier : jambe RUNTIME (module SERVEUR, cross-target)
import { T1_RULES } from './opt.ts'; // pin « compteurs = module SERVI » : la règle menteuse force le fallback O0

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

/** construit la CompiledMeta d'un EmittedDag (miroir de compileDagWasm) + attache. */
function attachEmit(dag, emitted) {
  const { layout } = emitted;
  const meta = {
    capacity: emitted.capacity, pages: layout.pages, totalBytes: layout.totalBytes,
    stateBytes: layout.stateBytes, barBase: layout.barBase, sinkColumnCount: layout.uniqueDeps.length,
    sinks: dag.sinks.map((k) => ({ s: k.s, label: k.label, kinds: k.kinds, names: k.names, colOffsets: k.deps.map((d) => layout.colBase.get(d)) })),
    usedCols: emitted.usedColsMask, // P3.1 : masque des primaires lues (miroir compileDagWasm)
    ...(emitted.paramCells.length ? { paramCells: emitted.paramCells } : {}),
  };
  const a = attachCompiledFlux(emitted.bytes, meta);
  assert.ok(a.ok, a.ok ? '' : a.error);
  return a.mod;
}
function emitOK(dag, opts) {
  const e = emitDagWasm(dag, opts);
  assert.ok(!('error' in e), 'error' in e ? e.error : '');
  return e;
}

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColsEqual(a, b, what) {
  assert.equal(b.sinks.length, a.sinks.length, what + ' : nb sinks');
  for (let s = 0; s < a.sinks.length; s++) {
    for (let c = 0; c < a.sinks[s].columns.length; c++) {
      const ua = u64(a.sinks[s].columns[c]), ub = u64(b.sinks[s].columns[c]);
      assert.equal(ub.length, ua.length, `${what} : sink ${s} col ${c} longueur`);
      for (let i = 0; i < ua.length; i++) {
        if (ua[i] !== ub[i]) assert.fail(`${what} : sink ${s} col ${c} barre ${i} — ${ua[i].toString(16)} ≠ ${ub[i].toString(16)}`);
      }
    }
  }
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
function mkData(n, seed = 0x71ce07, opts = {}) {
  const rnd = mulberry(seed);
  const close = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n), volume = new Float64Array(n), time = new Float64Array(n);
  let p = 4321.5;
  for (let i = 0; i < n; i++) {
    open[i] = p; const d = (rnd() - 0.5) * 40; p = Math.max(1, p + d);
    close[i] = p; high[i] = Math.max(open[i], p) + rnd() * 5; low[i] = Math.min(open[i], p) - rnd() * 5;
    volume[i] = 1000 + rnd() * 9000; time[i] = 1700000000 + i * 60;
    // opts.clean (scellage P S1-A) : un test DIFFÉRENTIEL-EN-P (p1 vs p2 doivent produire des
    // colonnes ≠) doit s'en servir — un trou toutes les ~37 barres pollue TOUTE fenêtre ≥ 37 :
    // sma(500) ≡ sma(700) ≡ NaN au bit, l'assert ne mord jamais (prouvé : 0 diff hostile,
    // 301 diffs propre). Défaut inchangé : hostile (la propagation NA byte-exacte reste testée).
    if (opts.clean !== true) {
      if (i % 37 === 5) { close[i] = NaN; high[i] = NaN; } // trous hostiles
      if (i % 53 === 9) close[i] = i % 106 === 9 ? Infinity : -Infinity;
    }
  }
  return { time, open, high, low, close, volume };
}

/** map (inputId → valeur) pour un jeu de valeurs dans l'ordre des paramCells. */
const inputsOf = (emitted, vals) => new Map(emitted.paramCells.map((c, i) => [c.inputId, vals[i]]));

// ── (a)+(b) le SWEEP différentiel : runtime+setParams(K) ≡ const(K) ≡ interp(K) ───────────

const SWEEP_CASES = [
  { src: 'plot ema(close, input(20, 2..200))', ks: [[2], [20], [200], [7], [113]] },
  { src: 'plot sma(close, input(20, 2..200))', ks: [[2], [20], [200], [50]] },
  { src: 'plot rsi(close, input(14, 2..100))', ks: [[2], [14], [100], [9], [63]] },
  { src: 'plot wma(close, input(20, 2..150))', ks: [[2], [20], [150], [31]] },
  { src: 'plot stdev(close, input(20, 2..150))', ks: [[2], [20], [150], [40]] },
  { src: 'plot stderr(close, input(10, 2..120))', ks: [[2], [10], [120], [33]] }, // fix revue A3 : chaînes sx/dd mémoïsées É4 sous sweep dédié
  { src: 'plot sum(close, input(20, 2..150))', ks: [[2], [20], [90]] },
  { src: 'plot change(close, input(5, 1..100))', ks: [[1], [5], [100], [50]] },
  { src: 'plot highest(high, input(10, 1..120))', ks: [[1], [10], [120], [64]] },
  { src: 'plot lowest(low, input(10, 1..120))', ks: [[1], [10], [64]] },
  { src: 'plot macd(close, input(12,2..80), input(26,2..120), input(9,2..60))', ks: [[12, 26, 9], [2, 2, 2], [80, 120, 60], [5, 34, 13]] },
  { src: 'plot bollinger(close, input(20,2..120), input(2,1..5))', ks: [[20, 2], [2, 1], [120, 5], [34, 3]] },
  // catalogue J — knobs runtime des compositions : périodes + SCALAIRES K(NUM) (eom.échelle, asi.T) + multi-knob record (revue F LOW)
  { src: 'plot mfi(input(14, 2..100))', ks: [[14], [2], [100], [21]] },
  { src: 'plot chopZone(input(34, 2..100))', ks: [[34], [2], [100], [50]] },
  { src: 'plot fiftyTwoWeek(input(365, 2..400))', ks: [[365], [2], [400], [52]] },
  { src: 'plot chandeKrollStop(input(10, 2..60), input(2, 1..5), input(9, 2..40))', ks: [[10, 2, 9], [2, 1, 2], [60, 5, 40], [21, 3, 14]] },
  { src: 'plot eom(input(14, 2..100), input(10000, 1..100000))', ks: [[14, 10000], [2, 1], [100, 100000], [20, 5000]] },
  { src: 'plot accumulativeSwingIndex(input(1, 1..50000))', ks: [[1], [50000], [3]] },
  { src: 'plot chaikinOscillator(input(3, 2..60), input(10, 2..120))', ks: [[3, 10], [2, 2], [60, 120], [5, 34]] },
  { src: 'plot ulcerIndex(close, input(14, 2..100))', ks: [[14], [2], [100], [30]] }, // catalogue C-owner (returns = const-only, hors-sweep)
];

test('runtime — SWEEP : runtime+setParams(K) ≡ const(K) ≡ interp(K), À L\'OCTET (le pare-feu §2.3)', () => {
  const D = mkData(900);
  for (const { src, ks } of SWEEP_CASES) {
    const dag = dagOf(src);
    const rt = emitOK(dag, { mode: 'runtime' });
    const rtMod = attachEmit(dag, rt);
    assert.ok(rt.paramCells.length >= 1, `${src} : bloc de params non vide`);
    for (const k of ks) {
      const inputs = inputsOf(rt, k);
      // (a) runtime ≡ const
      const constMod = attachEmit(dag, emitOK(dag, { inputs, mode: 'const' }));
      const cN = Math.min(constMod.capacity, rtMod.capacity, D.close.length);
      const Dn = { time: D.time.subarray(0, cN), open: D.open.subarray(0, cN), high: D.high.subarray(0, cN), low: D.low.subarray(0, cN), close: D.close.subarray(0, cN), volume: D.volume.subarray(0, cN) };
      assert.equal(rtMod.setParams(inputs), rt.paramCells.length, 'setParams écrit toutes les cellules');
      const cRun = constMod.run(Dn), rRun = rtMod.run(Dn);
      assert.ok(cRun.ok && rRun.ok, 'run ok');
      assertColsEqual(cRun, rRun, `${src} K=${k} : runtime≡const`);
      // (b) runtime ≡ interp (l'oracle de la gate)
      const oracle = runDag(dag, Dn, inputs);
      assert.ok(oracle.ok, 'interp ok');
      assertColsEqual(oracle, rRun, `${src} K=${k} : runtime≡interp`);
    }
  }
});

// ── (c) live (advance) ≡ batch, en mode runtime ──────────────────────────────────────────

test('runtime — live (advance) ≡ batch dans le module param-runtime (LIVE≡BATCH par construction)', () => {
  const D = mkData(500, 0x1ade);
  for (const src of ['plot ema(close, input(20,2..200))', 'plot rsi(close, input(14,2..100))', 'plot macd(close, input(12,2..80), input(26,2..120), input(9,2..60))']) {
    const dag = dagOf(src);
    const rt = emitOK(dag, { mode: 'runtime' });
    const mod = attachEmit(dag, rt);
    const k = src.includes('macd') ? [12, 26, 9] : src.includes('rsi') ? [14] : [20];
    const inputs = inputsOf(rt, k);
    const n = Math.min(mod.capacity, D.close.length);
    const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
    mod.setParams(inputs);
    const batch = mod.run(Dn);
    assert.ok(batch.ok);
    for (const sk of batch.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige le batch (VUES) avant reset+advance (live) qui ré-écrivent la mémoire
    // live : reset (clampe + re-dérive) puis advance barre-à-barre
    mod.setParams(inputs); mod.reset();
    for (let i = 0; i < n; i++) mod.advance({ time: Dn.time[i], open: Dn.open[i], high: Dn.high[i], low: Dn.low[i], close: Dn.close[i], volume: Dn.volume[i] });
    const live = mod.sinkColumns();
    for (let s = 0; s < batch.sinks.length; s++) {
      for (let c = 0; c < batch.sinks[s].columns.length; c++) {
        const ua = u64(batch.sinks[s].columns[c]), ub = u64(live[s].columns[c]);
        for (let i = 0; i < ua.length; i++) assert.equal(ub[i], ua[i], `${src} : live≡batch sink ${s} col ${c} barre ${i}`);
      }
    }
  }
});

// ── (d) clamp lo/hi = inputVal ; (e) défauts à l'attache ──────────────────────────────────

test('runtime — setParams hors bornes = CLAMPÉ comme inputVal (reset applique lo/hi)', () => {
  const D = mkData(700, 0xc1a);
  const dag = dagOf('plot rsi(close, input(14, 5..50))');
  const rt = emitOK(dag, { mode: 'runtime' });
  const mod = attachEmit(dag, rt);
  const id = rt.paramCells[0].inputId;
  const n = Math.min(mod.capacity, 700);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  for (const [set, eff] of [[2, 5], [3, 5], [80, 50], [51, 50], [30, 30]]) { // set → inputVal clampé
    mod.setParams(new Map([[id, set]]));
    const got = mod.run(Dn);
    const oracle = runDag(dag, Dn, new Map([[id, eff]])); // interp AVEC la valeur clampée effective
    assert.ok(got.ok && oracle.ok);
    assertColsEqual(oracle, got, `clamp ${set}→${eff}`);
  }
});

test('runtime — knob-VALEUR à hi ≤0 / fractionnaire : ÉMET + clampe ≡ interp (regression checkLen value-knob)', () => {
  // AVANT le fix, checkLen(o.hi) EAGER rejetait tout knob dont hi n'était pas un entier 0<n≤N_MAX —
  // même un knob-VALEUR (hi = borne de clamp, pas une longueur). L'émission runtime buttait. Ces knobs
  // n'alimentent AUCUNE longueur de kernel (ils nourrissent `+ close`) ⇒ doivent émettre + clamper.
  const D = mkData(400, 0x7a1e);
  for (const { src, cases } of [
    { src: 'plot input(-5, -10..-1) + close', cases: [[-100, -10], [-1, -1], [-5, -5], [1000, -1]] }, // hi NÉGATIF (exposé par le fix bornes)
    { src: 'plot input(0.5, 0..1.5) + close', cases: [[-3, 0], [0.5, 0.5], [9, 1.5]] }, // hi FRACTIONNAIRE (pré-existant)
    { src: 'plot input(50, 0..100000) + close', cases: [[-1, 0], [200000, 100000], [42, 42]] }, // hi > N_MAX (borne de VALEUR, pas de longueur)
  ]) {
    const dag = dagOf(src);
    const rt = emitOK(dag, { mode: 'runtime' }); // n'émettrait PAS avant le fix
    const mod = attachEmit(dag, rt);
    const id = rt.paramCells[0].inputId;
    const n = Math.min(mod.capacity, 400);
    const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
    for (const [set, eff] of cases) {
      mod.setParams(new Map([[id, set]]));
      const got = mod.run(Dn), oracle = runDag(dag, Dn, new Map([[id, eff]]));
      assert.ok(got.ok && oracle.ok, `${src} set ${set}`);
      assertColsEqual(oracle, got, `${src} clamp ${set}→${eff} (runtime≡interp)`);
    }
  }
});

test('runtime — période : BORNE frac ceil émet (§3.2.4c) ; VALEUR frac rejetée ≡ interp (§3.2.7)', () => {
  const D = mkData(400, 0x9e21);
  const dagB = dagOf('plot sma(close, input(20, 5..200.5))'); // borne de période FRACTIONNAIRE
  const rt = emitOK(dagB, { mode: 'runtime' }); // n'émettait PAS avant le ceil-fix (checkLenSrc rejetait 200.5)
  assert.equal(rt.paramCells[0].period, true, 'la cell de PÉRIODE est marquée (distincte d’un knob-valeur)');
  const mod = attachEmit(dagB, rt);
  const id = rt.paramCells[0].inputId;
  const n = Math.min(mod.capacity, 400);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  // (a) valeur ENTIÈRE : émet (alloc ceil 201) + runtime ≡ interp
  mod.setParams(new Map([[id, 20]]));
  assertColsEqual(runDag(dagB, Dn, new Map([[id, 20]])), mod.run(Dn), 'période entière : runtime≡interp');
  // (b) VALEUR fractionnaire : le WASM la REJETTE (run {ok:false}) comme interp — l'invariant interp≡wasm
  for (const bad of [20.5, 100.7]) { // fractionnaires IN-RANGE (une valeur < lo clamperait à un entier valide)
    mod.setParams(new Map([[id, bad]]));
    const wr = mod.run(Dn), ir = runDag(dagB, Dn, new Map([[id, bad]]));
    assert.ok(!wr.ok, `wasm rejette la période ${bad} (run {ok:false})`);
    assert.ok(!ir.ok, `interp rejette la période ${bad}`);
  }
  // (c) reset() throw CONTRÔLÉ sur une valeur fractionnaire (miroir restore)
  mod.setParams(new Map([[id, 10.5]]));
  assert.throws(() => mod.reset(), /longueur 10.5 invalide/, 'reset throw sur période frac');
});

test('runtime — DÉFAUTS posés à l\'attache : run() sans setParams ≡ interp au défaut', () => {
  const D = mkData(600, 0xdef);
  const dag = dagOf('plot ema(close, input(30, 2..200))');
  const rt = emitOK(dag, { mode: 'runtime' });
  const mod = attachEmit(dag, rt); // aucun setParams
  const n = Math.min(mod.capacity, 600);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  const got = mod.run(Dn);
  const oracle = runDag(dag, Dn, new Map([[rt.paramCells[0].inputId, 30]]));
  assert.ok(got.ok && oracle.ok);
  assertColsEqual(oracle, got, 'défaut=30');
});

// ── (f) Memory min=max dimensionnée à la BORNE ; (i) knob NON BORNÉ = borne implicite P2.5 ──

test('runtime — Memory min=max à la BORNE (hi) ; état alloué au plafond, grow impossible', () => {
  const dag = dagOf('plot sma(close, input(20, 2..500))');
  const rtHi = emitOK(dag, { mode: 'runtime' });
  const constSmall = emitOK(dag, { inputs: new Map([[rtHi.paramCells[0].inputId, 20]]), mode: 'const' });
  // runtime dimensionne l'état à hi=500 (borne) ; const à 20 exact ⇒ état runtime ≫ const
  assert.ok(rtHi.layout.stateBytes > constSmall.layout.stateBytes, 'état runtime dimensionné à la borne (500 > 20)');
  // Memory min=max : les pages du module = ceil(total/64Ko), grow impossible (Q1)
  const mod = attachEmit(dag, rtHi);
  assert.equal(mod.memoryBytes, rtHi.layout.pages * PAGE);
  assert.ok(mod.memoryBytes >= rtHi.layout.totalBytes);
});

// ── P3.12 (datapath zéro-alloc) — OBSERVABLES STRUCTURELS (loi de tranche §2, design
// docs/DESIGN-flux-zero-alloc-datapath.md). PERF-ONLY ⇒ tsc/test:flux/oracle restent VERTS
// pendant que le gain disparaît : ces deux pins sont le SEUL filet. §2.1 tue toute
// ré-allocation par-appel dans un accesseur ; §2.2 épingle la précondition (buffer non
// détachable) sur laquelle repose la validité des vues persistantes. ─────────────────────

/** parse minimal de la section Memory (id 5) des octets émis — miroir de loader.ts:143
 * parseMemoryLimits (le loader exige min=max au CHARGEMENT ; ce pin l'exige à l'ÉMISSION). */
function emittedMemoryLimits(bytes) {
  let o = 8; // \0asm + version 1
  const leb = () => { let r = 0, s = 0, byte; do { byte = bytes[o++]; r |= (byte & 0x7f) << s; s += 7; } while (byte & 0x80); return r >>> 0; };
  while (o < bytes.length) {
    const id = bytes[o++]; const len = leb(); const end = o + len;
    if (id === 5) { const count = leb(); const flags = bytes[o++]; const min = leb(); const max = (flags & 1) ? leb() : null; return { count, flags, min, max }; }
    o = end;
  }
  return null;
}

test('P3.12 — OBSERVABLE §2.2 (précondition) : la Memory émise est min===max ⇒ le buffer ne se détache JAMAIS (les vues persistantes restent valides à vie)', () => {
  // Le fondement de P3.12 : une vue construite une fois à l'attache reste valide. Cela TIENT
  // ssi mem.buffer ne se détache jamais. Sur une Memory min===max, memory.grow(k>0) rend -1
  // SANS détacher (et grow(0) est un no-op) ⇒ min===max est la garantie STRUCTURELLE suffisante
  // (strictement plus forte que « aucun memory.grow » — un scan d'opcode 0x40 est d'ailleurs
  // fragile : 14 octets 0x40 apparaissent en immédiats dans un module typique). Si un jour
  // l'émetteur rend la mémoire croissante (min<max), CE pin rougit AVANT que les vues ne
  // deviennent silencieusement invalides.
  for (const src of ['plot ema(close, 20)', 'plot sma(close, input(20, 2..500))', 'plot macd(close)']) {
    const m = emittedMemoryLimits(emitOK(dagOf(src), { mode: 'runtime' }).bytes);
    assert.ok(m, `${src} : section Memory présente`);
    assert.equal(m.count, 1, `${src} : une seule mémoire`);
    assert.equal(m.flags & 1, 1, `${src} : la Memory déclare un max (flags bit-0)`);
    assert.equal(m.min, m.max, `${src} : Memory min===max (${m.min}===${m.max}) — précondition P3.12`);
  }
  // NON-VACUITÉ : le parseur DÉTECTE bien une mémoire croissante (min≠max) — sans quoi le pin
  // ci-dessus serait vert par construction. Blob synthétique : magic + section Memory (id 5)
  // count=1, flags=0x01 (a max), min=2, max=5.
  const growable = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 5, 4, 1, 0x01, 2, 5]);
  const g = emittedMemoryLimits(growable);
  assert.ok(g && g.min === 2 && g.max === 5 && g.min !== g.max, 'le parseur détecte une Memory croissante (min≠max) — pin non vacueux');
});

test('P3.2 — OBSERVABLE identité : les colonnes de sink sont des VUES (buffer === memoryBuffer)', () => {
  // P3.2 rend des VUES flyweight (memF64.subarray) DANS la mémoire du module, plus des copies.
  // Une régression vers une COPIE (bitRead) rendrait un buffer DISTINCT — STRICTEMENT INVISIBLE
  // aux tests de valeur (mêmes octets) : SEUL cet observable d'identité la mord. §2.2 (ci-dessus)
  // garantit que ce buffer ne se détache jamais ⇒ la vue reste valide à vie.
  const dag = dagOf('plot ema(close, 20)\nplot rsi(close, 14)');
  const mod = attachEmit(dag, emitOK(dag, {}));
  const r = mod.run(mkData(40));
  assert.ok(r.ok, r.ok ? '' : r.error);
  assert.ok(r.sinks[0].columns[0].buffer === mod.memoryBuffer, 'P3.2 : run() rend une VUE (buffer === memoryBuffer), pas une copie');
  assert.ok(mod.sinkColumns()[0].columns[0].buffer === mod.memoryBuffer, 'P3.2 : sinkColumns() rend une VUE (buffer === memoryBuffer), pas une copie');
});

test('P3.12+P3.13 — OBSERVABLE §2.1 (zéro-alloc) : reset/advance/current/bars/snapshotInto ne construisent AUCUN TypedArray', () => {
  // Un mutant qui ré-introduit `new Int32Array(mem.buffer,4,1)` / `new Float64Array(mem.buffer,
  // off,1)` dans current() (le chemin appelé par-barre × par-série, flux-service:530), OU qui
  // ré-alloue dans snapshotInto (checkpoint toutes les K barres), est INVISIBLE à tout test de
  // valeur — mêmes octets. Ce pin le tue immédiatement.
  const dag = dagOf('plot sma(close, input(20, 2..500))'); // runtime ⇒ reset()→badPeriod lit memF64 (conversion P3.12)
  const emitted = emitOK(dag, { mode: 'runtime' });
  const mod = attachEmit(dag, emitted);
  const D = mkData(96);
  const setp = new Map([[emitted.paramCells[0].inputId, 30]]); // pré-construit HORS de la zone piégée (setParams écrit memF64)
  const snap = new Float64Array(mod.stateWidth + 2); // le tampon du store (P3.13) — réutilisé chaque checkpoint
  const bars = []; // barres pré-construites (les objets littéraux ne sont pas des TypedArray, mais on évite tout doute)
  for (let i = 0; i < D.close.length; i++) bars.push({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  mod.reset(); for (let i = 0; i < 8; i++) mod.advance(bars[i]);
  mod.snapshotInto(snap, 0); // WARM : 1re écriture dans `snap` crée+mémoïse la vue u64 (WeakMap) — le régime établi est zéro-alloc
  const origF = globalThis.Float64Array, origU = globalThis.BigUint64Array, origI = globalThis.Int32Array;
  let allocs = 0;
  const trap = (t) => new Proxy(t, { construct(tt, a, nt) { allocs++; return Reflect.construct(tt, a, nt); } });
  globalThis.Float64Array = trap(origF); globalThis.BigUint64Array = trap(origU); globalThis.Int32Array = trap(origI);
  try {
    mod.reset(); // badPeriod (memF64) + exports.reset
    for (let i = 0; i < bars.length; i++) {
      mod.advance(bars[i]);
      mod.current(0, 0); // memI32[1] + memF64[…] — était 2 allocations par appel
      if (i % 8 === 0) mod.snapshotInto(snap, 0); // checkpoint : régime établi, vue u64 mémoïsée ⇒ 0 alloc
    }
    mod.bars(); mod.windowBars(); // memI32[0] / memI32[1]
    mod.setParams(setp); // memF64 write — ne doit PAS allouer
  } finally {
    globalThis.Float64Array = origF; globalThis.BigUint64Array = origU; globalThis.Int32Array = origI;
  }
  assert.equal(allocs, 0, `le chemin live P3.12+P3.13 ne doit RIEN allouer — ${allocs} construction(s) de TypedArray`);
});

test('P3.13 — snapshotInto ≡ snapshot() À L\'OCTET (offset arbitraire, round-trip restore, garde de bornes)', () => {
  const dag = dagOf('plot ema(close, 20)');
  const mod = attachEmit(dag, emitOK(dag, {}));
  const D = mkData(50);
  mod.reset();
  for (let i = 0; i < D.close.length; i++) mod.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const W = mod.stateWidth + 2;
  const ref = mod.snapshot(); // wrapper P3.13 : DOIT être identique au chemin direct
  // (a) snapshotInto(out, 0) ≡ snapshot() à l'octet
  const out = new Float64Array(W);
  mod.snapshotInto(out, 0);
  assert.deepEqual(u64(out), u64(ref), 'snapshotInto@0 ≡ snapshot() (u64 bit-exact, canonical-na compris)');
  // (b) offset arbitraire : même blob à [at, at+W), cellules hors-plage INTACTES (le store écrit dans un slot)
  const at = 5, big = new Float64Array(W + at + 3).fill(1234.5);
  mod.snapshotInto(big, at);
  assert.deepEqual(u64(big.subarray(at, at + W)), u64(ref), 'snapshotInto@at ≡ snapshot()');
  for (let i = 0; i < at; i++) assert.equal(big[i], 1234.5, `cellule ${i} avant l'offset intacte`);
  for (let i = at + W; i < big.length; i++) assert.equal(big[i], 1234.5, `cellule ${i} après le blob intacte`);
  // (c) round-trip : restore(blob) recouvre un état qui re-snapshote À L'IDENTIQUE (invariant sans dépendre du header)
  mod.reset();
  mod.restore(big.slice(at, at + W));
  const out2 = new Float64Array(W); mod.snapshotInto(out2, 0);
  assert.deepEqual(u64(out2), u64(ref), 'restore(snapshotInto) → re-snapshot ≡ original');
  // (d) garde de bornes : tampon trop court / offset qui déborde / at non-entier ⇒ throw CONTRÔLÉ (miroir restore)
  assert.throws(() => mod.snapshotInto(new Float64Array(W - 1), 0), /trop court/, 'tampon trop court rejeté');
  assert.throws(() => mod.snapshotInto(new Float64Array(W), 1), /trop court/, 'offset qui déborde rejeté');
  assert.throws(() => mod.snapshotInto(new Float64Array(W), -1), /trop court/, 'offset négatif rejeté');
});

// ── P3.1 (élagage des colonnes sources) — OBSERVABLES. Sans le compteur colsCopied, un
// refactor qui recopierait les 6 colonnes serait STRICTEMENT invisible (mêmes valeurs). Le
// POISON prouve que ce qu'on ne copie plus n'est vraiment jamais lu (DCE). ───────────────────

test('P3.1 — OBSERVABLE colsCopied : run() n\'uploade QUE les primaires lues (masque usedCols ; MERGÉ = union)', () => {
  for (const [src, expected, what] of [
    ['plot ema(close, 10)', 1, 'close seul (col 4)'],
    ['plot sma(low, 20)', 1, 'low seul (col 3)'],
    ['plot hl2', 2, 'high+low (cols 2,3)'],
    ['plot ohlc4', 4, 'open+high+low+close (cols 1..4)'],
    ['plot ohlc4\nplot sma(volume, 5)', 5, 'ohlc4 + volume (union intra-module, cols 1..5)'],
  ]) {
    const dag = dagOf(src);
    const mod = attachEmit(dag, emitOK(dag, {}));
    const r = mod.run(mkData(40)); // run FRAIS (aucun jeton Q1) ⇒ colsCopied = popcount(masque)
    assert.ok(r.ok, r.ok ? '' : r.error);
    assert.equal(mod.colsCopied, expected, `${what} : ${expected} colonne(s) attendues, copié ${mod.colsCopied}`);
  }
  // MERGÉ : le masque est l'UNION des colonnes des scripts (usedCols du dag mergé).
  const dclose = dagOf('plot ema(close, 5)'), dhigh = dagOf('plot sma(high, 5)');
  const m = compileMergedDagWasm([dclose, dhigh], {});
  assert.ok(m.ok, m.ok ? '' : m.error);
  const mr = m.mod.run(mkData(40));
  assert.ok(mr.ok, mr.ok ? '' : mr.error);
  assert.equal(m.mod.colsCopied, 2, `mergé close+high : union = 2 colonnes, copié ${m.mod.colsCopied}`);
});

test('P3.1 — POISON : une colonne NON copiée (volume, script close-only) n\'a AUCUN effet sur la sortie (DCE)', () => {
  const dag = dagOf('plot ema(close, 10)');
  const mod = attachEmit(dag, emitOK(dag, {}));
  const D = mkData(60);
  const clean = mod.run(D);
  assert.ok(clean.ok, clean.ok ? '' : clean.error);
  assert.equal(mod.colsCopied, 1, 'close-only : 1 colonne copiée (volume élaguée)');
  const cleanCols = clean.sinks[0].columns.map((c) => u64(c).slice());
  // volume rempli de déchets : le masque l'EXCLUT ⇒ jamais copié ⇒ le module ne peut pas le lire.
  const poisoned = { ...D, volume: new Float64Array(D.volume.length).fill(-987654.5) };
  const dirty = mod.run(poisoned);
  assert.ok(dirty.ok, dirty.ok ? '' : dirty.error);
  assert.equal(mod.colsCopied, 1, 'toujours 1 colonne copiée sous volume empoisonné');
  for (let c = 0; c < clean.sinks[0].columns.length; c++) {
    assert.deepEqual(u64(dirty.sinks[0].columns[c]), cleanCols[c], `col ${c} : sortie BYTE-inchangée sous volume empoisonné`);
  }
});

// P2.5 (spec change GO owner) : ce test affirmait « knob NON BORNÉ dimensionne à N_MAX
// (10000) » — c'est PRÉCISÉMENT la sémantique remplacée : un knob de LONGUEUR sans hi
// déclaré reçoit la borne implicite implicitLenHi(def) = min(max(5·⌈def⌉, 500), N_MAX)
// et se comporte ensuite comme borné-déclaré (état, clamp, méta). ≤ borne : p réels et
// colonnes INCHANGÉS (les K modérés d'origine restent vérifiés à l'octet ci-dessous).
test('runtime — P2.5 : knob de longueur NON BORNÉ reçoit la borne implicite (hi=500) ; état à la borne, plus N_MAX ; ≤ borne ≡ interp', () => {
  const D = mkData(800, 0x5b0);
  const dag = dagOf('plot sma(close, input(20))'); // pas de hi déclaré → implicite min(max(5·20, 500), 10000) = 500
  const rt = emitOK(dag, { mode: 'runtime' });
  assert.equal(rt.paramCells[0].hi, 500, 'hi implicite EXPOSÉ au méta (≡ un hi déclaré)');
  assert.equal(rt.paramCells[0].period, true, 'slot de longueur : period marqué');
  // sma : ring n+3 → ~503 cells à la borne implicite (avant P2.5 : > 10 000 cells, 80 Ko+)
  assert.ok(rt.layout.stateBytes < 1200 * 8, `état ${rt.layout.stateBytes} o dimensionné à l'implicite (×20 plus petit)`);
  const mod = attachEmit(dag, rt);
  const id = rt.paramCells[0].inputId;
  const n = Math.min(mod.capacity, 800);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  for (const k of [3, 20, 150, 500]) { // ≤ borne : sémantique STRICTEMENT identique à l'avant-P2.5
    mod.setParams(new Map([[id, k]]));
    const got = mod.run(Dn), oracle = runDag(dag, Dn, new Map([[id, k]]));
    assert.ok(got.ok && oracle.ok);
    assertColsEqual(oracle, got, `non-borné K=${k}`);
  }
  // Jambe FOLD-CONST (scellage P S9-A F1) : la borne implicite doit clamper AUSSI quand l'input
  // est résolu en constante à l'émission — le mutant « effHi gaté runtime && » survivait à la
  // suite entière (tous les cas const du reste de la suite passent par un hi DÉCLARÉ ou par les
  // défauts). Override 5000 > borne : allocation à la période CLAMPÉE (≡ runtime, pas 5000
  // cellules) et colonnes ≡ interp (qui clampe à 500 par la MÊME formule — miroir exact).
  const eC = emitOK(dag, { inputs: new Map([[id, 5000]]), mode: 'const' });
  assert.ok(eC.layout.stateBytes < 1200 * 8, `jambe const : état ${eC.layout.stateBytes} o alloué à la borne clampée (pas 5000 cellules)`);
  const modC = attachEmit(dag, eC);
  const gotC = modC.run(Dn), oracleC = runDag(dag, Dn, new Map([[id, 5000]]));
  assert.ok(gotC.ok && oracleC.ok);
  assertColsEqual(oracleC, gotC, 'jambe CONST : override 5000 foldé CLAMPÉ à la borne implicite (≡ interp)');
});

test('runtime — P2.5 : implicite ≡ déclaré À L\'OCTET ; formule (K·def, plancher, cap) ; macd multi-slots ; knob-VALEUR intouché', () => {
  // (1) BYTE-IDENTITÉ : `input(14, 1)` (lo seul → hi implicite 500) ≡ `input(14, 1..500)` (déclaré).
  //     La borne implicite EST un hi déclaré — mêmes KnobDesc ⇒ mêmes octets, même méta.
  const eImp = emitOK(dagOf('plot sma(close, input(14, 1))'), { mode: 'runtime' });
  const eDec = emitOK(dagOf('plot sma(close, input(14, 1..500))'), { mode: 'runtime' });
  assert.deepEqual(eImp.paramCells, eDec.paramCells, 'paramCells identiques (lo/hi/def/period)');
  assert.equal(Buffer.from(eImp.bytes).toString('hex'), Buffer.from(eDec.bytes).toString('hex'), 'OCTETS identiques');
  // (2) formule K=5/plancher 500/cap N_MAX : def 200 → 1000 (branche K·def) ; def 5000 → 10000 (cap).
  //     (Le plancher est couvert par (1) : def 14 → 500. Un mutant K=1 casse ICI : max(200,500)=500 ≠ 1000.)
  assert.equal(emitOK(dagOf('plot sma(close, input(200))'), { mode: 'runtime' }).paramCells[0].hi, 1000, 'K·def');
  assert.equal(emitOK(dagOf('plot sma(close, input(5000))'), { mode: 'runtime' }).paramCells[0].hi, 10000, 'cap N_MAX');
  //     ⌈def⌉ (revue P3-A F3 — kill du mutant ceil→floor) : def 100.2 → 5·⌈100.2⌉ = 505 (floor : 500 ; sans ceil : 501)
  assert.equal(emitOK(dagOf('plot sma(close, input(100.2))'), { mode: 'runtime' }).paramCells[0].hi, 505, '⌈def⌉');
  // (2bis) ÉPINGLE anti-drift (revue P3-A F2) : KERNEL_LEN_SLOTS est DÉRIVÉ de KERNELS.freeParams —
  //        ce recensement-main est l'attendu ; éditer freeParams qui bouge un slot = rouge CONSCIENT ici.
  assert.equal(
    [...KERNEL_LEN_SLOTS.entries()].map(([k, v]) => `${k}:${v.join(',')}`).sort().join(' '),
    'alma:0 aroondown:0 aroonup:0 bollinger:0 cci:0 change:0 ema:0 hammingMa:0 highest:0 kdjs:0 lowest:0 macd:0,1,2 mcginleyDynamic:0 percentrank:0 rsi:0 sma:0 smma:0 stderr:0 stdev:0 sum:0 wma:0',
    'slots de longueur dérivés (21 kernels : macd 0,1,2 + 20 × slot 0)');
  // (3) macd : les TROIS slots (fast/slow/signal) sont des longueurs — le slot slow non borné reçoit l'implicite.
  const eM = emitOK(dagOf('plot macd(close, input(12, 2..80), input(26), input(9, 2..60))'), { mode: 'runtime' });
  assert.deepEqual(eM.paramCells.map((c) => c.hi), [80, 500, 60], 'slow (def 26, non borné) → 500 ; déclarés intouchés');
  // (4) knob-VALEUR non borné (aucun slot de longueur) : PAS de borne implicite — hi reste null,
  //     sa valeur passe LIBRE (le contraire tuerait tout facteur > 500). Kill du mutant
  //     « lengthInputIds retourne tous les inputs ».
  const dV = dagOf('k = input(600)\nplot ema(close, 20) * k');
  const eV = emitOK(dV, { mode: 'runtime' });
  assert.equal(eV.paramCells[0].hi, null, 'knob-VALEUR : hi absent (pas de clamp haut implicite)');
  assert.equal(eV.paramCells[0].period, undefined, 'jamais marqué période');
});

test('runtime — P2.5 knob-VALEUR : AUCUN clamp fantôme en LOCKSTEP 3 moteurs au réglage > formule (scellage P S2-A F1)', () => {
  // S2-A F1 (MEDIUM) : le mutant « garde lenIds retirée » (hi ?? implicitLenHi sans le test
  // lenIds.has) survivait à la suite ENTIÈRE sur les jambes interp et live — la propriété
  // « knob-VALEUR intouché » n'avait de kill qu'aux jambes émission/UI/infer. L'interp est
  // l'ORACLE de référence (§7.1) : sous le mutant, `k = input(600)` réglé à 5000 se faisait
  // clamper à implicitLenHi(600) = 3000 côté interp pendant que wasm/live servaient 5000 —
  // lockstep cassé SILENCIEUSEMENT. Et la gate pack est PRESQUE aveugle à cette classe
  // (borné au scellage round 3, S3-B F1 — l'universel « jamais » était faux) : les combos
  // HI-DÉRIVÉS du sweep — min(2048, max(lo+1, round(4·def) ∥ 200)) — restent TOUJOURS sous
  // la borne implicite max(5·⌈def⌉, 500) ; seul le combo def-VERBATIM mord, et SEULEMENT si
  // def > N_MAX (le cap rend le clamp fantôme visible : def=20000 → gate I7 divergence ×2,
  // exécuté). Pour tout def ≤ N_MAX — tous les knobs réels — la classe est invisible à la
  // gate : d'où CE kill lockstep dédié.
  // Le sink `plot k` rend le kill INSENSIBLE aux données (colonne constante = la valeur servie).
  const D = mkData(200, 0x5a2f1);
  const dag = dagOf('k = input(600)\nplot ema(close, 20) * k\nplot k');
  const rt = emitOK(dag, { mode: 'runtime' });
  assert.equal(rt.paramCells[0].hi, null, 'hi absent — la valeur passe libre');
  const mod = attachEmit(dag, rt);
  const id = rt.paramCells[0].inputId;
  const n = Math.min(mod.capacity, 200);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  for (const k of [5000, 100000]) { // > implicitLenHi(600)=3000 et > N_MAX : rien ne doit clamper
    mod.setParams(new Map([[id, k]]));
    const got = mod.run(Dn), oracle = runDag(dag, Dn, new Map([[id, k]]));
    assert.ok(got.ok && oracle.ok, `k=${k}`);
    const col = new Float64Array(got.sinks[1].columns[0].buffer, got.sinks[1].columns[0].byteOffset, n);
    assert.equal(col[n - 1], k, `plot k sert la valeur LIBRE ${k} (pas un clamp fantôme)`);
    assertColsEqual(oracle, got, `knob-VALEUR réglage ${k} : wasm ≡ interp`);
    const ml = makeLive(dag, new Map([[id, k]]), 'sinks');
    assert.ok(!('ok' in ml), 'makeLive');
    for (let i = 0; i < n; i++) ml.advance({ time: Dn.time[i], open: Dn.open[i], high: Dn.high[i], low: Dn.low[i], close: Dn.close[i], volume: Dn.volume[i] });
    assertColsEqual(oracle, { sinks: ml.sinkColumns() }, `knob-VALEUR réglage ${k} : live ≡ interp (3 moteurs)`);
  }
});

test('runtime — P2.5 : lo > hi-effectif CONSTRUCTIBLE (def hors N_MAX) — l\'ordre lo-AVANT-hi est porteur, rejets et clamps en miroir 3 moteurs', () => {
  // Revue P3-A F4 : `input(20000, 15000)` est ACCEPTÉ par infer (def ≥ lo ; le def d'une longueur
  // n'est pas comparé à N_MAX) et l'implicite cappé N_MAX donne lo=15000 > hi=10000. La cohérence
  // repose alors sur l'ORDRE DE CLAMP lo-AVANT-hi (exclusif), identique dans les 3 moteurs :
  // v < lo → lo (15000) → longueur > N_MAX ⇒ REJET miroir ; v ≥ lo → clamp hi → p=10000 servi.
  // Kill du mutant M-A9 (live hi-avant-lo : il servirait p=10000 là où interp/wasm rejettent).
  const dag = dagOf('plot sma(close, input(20000, 15000))');
  const rt = emitOK(dag, { mode: 'runtime' }); // gate VERTE (défauts/lo/hi sweepés ≥ lo ⇒ p=10000 partout)
  assert.equal(rt.paramCells[0].lo, 15000);
  assert.equal(rt.paramCells[0].hi, 10000, 'implicite cappé N_MAX — lo>hi constructible, cohérent par ordre');
  const D = mkData(400, 0xc0de5);
  const mod = attachEmit(dag, rt);
  const id = rt.paramCells[0].inputId;
  const n = Math.min(mod.capacity, 400);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  // v=12000 < lo : clamp lo EXCLUSIF → 15000 → longueur > N_MAX ⇒ les 3 moteurs REJETTENT
  mod.setParams(new Map([[id, 12000]]));
  const gotBad = mod.run(Dn);
  assert.ok(!gotBad.ok && /longueur/.test(gotBad.error), 'wasm rejette (badPeriod miroir)');
  const oBad = runDag(dag, Dn, new Map([[id, 12000]]));
  assert.ok(!oBad.ok && /longueur/.test(oBad.error), 'interp rejette');
  const lBad = makeLive(dag, new Map([[id, 12000]]), 'sinks');
  assert.ok('ok' in lBad && lBad.ok === false, 'live rejette AUSSI (M-A9 hi-avant-lo servirait p=10000)');
  // v=16000 ≥ lo : puis clamp hi → p=10000, byte-identique wasm ≡ interp
  mod.setParams(new Map([[id, 16000]]));
  const got = mod.run(Dn), oracle = runDag(dag, Dn, new Map([[id, 16000]]));
  assert.ok(got.ok && oracle.ok);
  assertColsEqual(oracle, got, 'p=10000 lockstep au-dessus de lo');
});

test('runtime — P2.5 ceinture lo : lo déclaré > formule → la borne implicite plancher à ⌈lo⌉ (jamais un méta lo>hi ; gate verte, p=lo cohérent)', () => {
  // INATTEIGNABLE en source légale (infer rejette def<lo [ErrArg] ⇒ def ≥ lo ⇒ K·⌈def⌉ ≥ ⌈lo⌉) —
  // on passe par lowerToDag EN IGNORANT le diagnostic (un appelant réel qui ferait ça, ou un dag
  // forgé, atteignait un méta contradictoire {lo:600, hi:500} et une gate ROUGE : interp p=lo=600
  // vs wasm p=bound=500). La ceinture rétablit hi=⌈lo⌉ : compile verte, p=600 partout.
  const src = 'plot sma(close, input(20, 600))';
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, []);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error'), 'le wart #13 (def<lo) est bien signalé par infer');
  const res = lowerToDag(prog, inf); // diagnostics IGNORÉS sciemment (le chemin défensif testé)
  assert.notEqual(res.dag, null);
  // capacity 750 > hi (scellage P S1-A obs) : à capacité < p les colonnes sont TOUTES-NA des
  // deux côtés et l'assert lockstep ne mord pas (prouvé : un mutant p=700-interp vs p=600-wasm
  // restait vert ici). Corpus > hi + fenêtre ⇒ des valeurs RÉELLES portent la comparaison.
  const rt = emitOK(res.dag, { mode: 'runtime', capacity: 750 }); // gate embarquée VERTE = le kill du mutant sans-ceinture
  assert.equal(rt.paramCells[0].lo, 600);
  assert.equal(rt.paramCells[0].hi, 600, 'plancher ⌈lo⌉ : jamais hi < lo au méta');
  const D = mkData(750, 0xce17, { clean: true }); // différentiel-en-p (p=600 vs p≠) : données PROPRES (cf. mkData)
  const mod = attachEmit(res.dag, rt);
  const id = rt.paramCells[0].inputId;
  const n = Math.min(mod.capacity, 750);
  assert.ok(n >= 750, `capacité ${mod.capacity} : le corpus doit DÉPASSER hi=600 pour discriminer`);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  for (const k of [20, 700]) { // sous lo → clamp lo (600) ; au-dessus de hi=600 → 600 : monotone, p=600 partout
    mod.setParams(new Map([[id, k]]));
    const got = mod.run(Dn), oracle = runDag(res.dag, Dn, new Map([[id, k]]));
    assert.ok(got.ok && oracle.ok);
    assertColsEqual(oracle, got, `ceinture lo, réglage ${k}`);
  }
  // S2-A F3 : le ⌈lo⌉ de la ceinture n'était épinglé qu'à lo ENTIER — le mutant ⌊lo⌋ survivait
  // et produisait un méta {lo: 800.5, hi: 800} : hi < lo, l'invariant MÊME que la ceinture jure
  // d'empêcher (précédent direct : P3-A F3, ⌈def⌉ vs floor). Même chemin diagnostics-ignorés.
  const srcF = 'plot sma(close, input(150, 800.5))';
  const { tree: tF, errors: eF } = parseFlux(srcF);
  assert.deepEqual(eF, []);
  const progF = lowerProgram(srcF, tF);
  const infF = inferProgram(progF);
  const resF = lowerToDag(progF, infF); // diagnostics IGNORÉS sciemment (même domaine que ci-dessus)
  assert.notEqual(resF.dag, null);
  const rtF = emitOK(resF.dag, { mode: 'runtime' });
  assert.equal(rtF.paramCells[0].lo, 800.5);
  assert.equal(rtF.paramCells[0].hi, 801, 'lo FRACTIONNAIRE : plancher ⌈lo⌉ = 801 (⌊lo⌋ = 800 referait hi < lo)');
  assert.ok(rtF.paramCells[0].hi >= rtF.paramCells[0].lo, 'invariant ceinture : JAMAIS hi < lo au méta');
});

test('runtime — P2.5 régime K·⌈def⌉ > plancher (def>100) : borne 750 DISCRIMINANTE en lockstep 3 moteurs + octets (scellage P S1-A F1)', () => {
  // S1-A F1 (MEDIUM) : l'inversion des arguments implicitLenHi(def, lo) → (lo, def) survivait
  // à la suite ENTIÈRE dans interp/live (et cost/infer/UI — kills dans leurs suites) : tous les
  // cas lockstep vivaient au régime PLANCHER (def ≤ 100 ⇒ les deux ordres donnent 500) ou sous
  // le cap N_MAX qui écrase la différence (input(20000, 15000) → 10000 des deux côtés). ICI :
  // def=150, lo=10 → sain 5·150 = 750 ; swappé max(5·10, 500, 150) = 500 — et le réglage
  // 700 ∈ (500, 750] rend les COLONNES divergentes (corpus 800 > borne + fenêtre : des valeurs
  // réelles portent l'assert — jamais un toutes-NA trivialement égal).
  const D = mkData(800, 0x750, { clean: true }); // différentiel-en-p : données PROPRES obligatoires (cf. mkData)
  const dag = dagOf('plot sma(close, input(150, 10))');
  const rt = emitOK(dag, { mode: 'runtime', capacity: 800 });
  assert.equal(rt.paramCells[0].hi, 750, 'borne implicite au régime K·⌈def⌉ : 5·150 = 750 (ni le plancher, ni le swap)');
  // byte-identité au MÊME régime : implicite ≡ déclaré 10..750 (mêmes KnobDesc, mêmes octets)
  const eDec = emitOK(dagOf('plot sma(close, input(150, 10..750))'), { mode: 'runtime', capacity: 800 });
  assert.deepEqual(rt.paramCells, eDec.paramCells, 'paramCells ≡ déclaré 10..750');
  assert.equal(Buffer.from(rt.bytes).toString('hex'), Buffer.from(eDec.bytes).toString('hex'), 'octets ≡ déclaré 10..750');
  const mod = attachEmit(dag, rt);
  const id = rt.paramCells[0].inputId;
  const n = Math.min(mod.capacity, 800);
  assert.ok(n >= 760, `capacité ${mod.capacity} : le corpus doit dépasser la borne 750`);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  for (const k of [700, 5000]) { // 700 ∈ (500, 750] : LE discriminant du swap ; 5000 : clamp → 750
    mod.setParams(new Map([[id, k]]));
    const got = mod.run(Dn), oracle = runDag(dag, Dn, new Map([[id, k]]));
    assert.ok(got.ok && oracle.ok, `k=${k}`);
    assertColsEqual(oracle, got, `def>100 réglage ${k} : wasm ≡ interp`);
    const ml = makeLive(dag, new Map([[id, k]]), 'sinks');
    assert.ok(!('ok' in ml), 'makeLive');
    for (let i = 0; i < n; i++) ml.advance({ time: Dn.time[i], open: Dn.open[i], high: Dn.high[i], low: Dn.low[i], close: Dn.close[i], volume: Dn.volume[i] });
    assertColsEqual(oracle, { sinks: ml.sinkColumns() }, `def>100 réglage ${k} : live ≡ interp (3 moteurs)`);
  }
});

test('runtime — P2.5 : au-delà de la borne le clamp mord en LOCKSTEP wasm ≡ interp ≡ live (extrême ≡ borne à l\'octet) ; usage mixte cohérent', () => {
  const D = mkData(700, 0xb0d5);
  // k alimente la LONGUEUR de highest ET un plot VALEUR : la borne est une propriété du NŒUD
  // (un nœud = une valeur) — le plot suit le même clamp, comme pour un hi déclaré.
  const dag = dagOf('k = input(10)\nplot highest(high, k)\nplot k');
  const rt = emitOK(dag, { mode: 'runtime' });
  assert.equal(rt.paramCells[0].hi, 500, 'implicite (def 10 → plancher 500)');
  const mod = attachEmit(dag, rt);
  const id = rt.paramCells[0].inputId;
  const n = Math.min(mod.capacity, 700);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  mod.setParams(new Map([[id, 5000]])); // réglage extrême : avant P2.5 p=5000 ; désormais clamp → 500 (spec change)
  const got = mod.run(Dn);
  const at5000 = runDag(dag, Dn, new Map([[id, 5000]]));
  const at500 = runDag(dag, Dn, new Map([[id, 500]]));
  assert.ok(got.ok && at5000.ok && at500.ok);
  assertColsEqual(at5000, got, 'wasm ≡ interp au réglage extrême (lockstep)');
  assertColsEqual(at500, got, 'clamp : extrême ≡ borne (5000 → 500), plot k compris');
  // 3ᵉ moteur — jambe LIVE (kill du mutant « interp-live oublie la borne implicite ») :
  const ml = makeLive(dag, new Map([[id, 5000]]), 'sinks');
  assert.ok(!('ok' in ml), 'makeLive');
  for (let i = 0; i < n; i++) ml.advance({ time: Dn.time[i], open: Dn.open[i], high: Dn.high[i], low: Dn.low[i], close: Dn.close[i], volume: Dn.volume[i] });
  assertColsEqual(at5000, { sinks: ml.sinkColumns() }, 'live ≡ interp au réglage extrême (lockstep 3 moteurs)');
});

// ── (g) totalité setParams ; (h) knob-VALEUR + multi-sink + composé ───────────────────────

test('runtime — setParams totalité (entrée forgée = no-op) + paramInputIds', () => {
  const dag = dagOf('plot ema(close, input(20, 2..100))');
  const mod = attachEmit(dag, emitOK(dag, { mode: 'runtime' }));
  assert.equal(mod.paramInputIds().length, 1);
  for (const forged of [null, undefined, 42, {}, 'x', []]) {
    assert.equal(mod.setParams(forged), 0, `forgé ${JSON.stringify(forged)} = no-op`);
  }
  assert.equal(mod.setParams(new Map([[9999, 5]])), 0, 'id inconnu ignoré');
});

test('runtime — knob-VALEUR (input utilisé comme facteur, pas période) + multi-sink composé ≡ interp', () => {
  const D = mkData(700, 0xfac0);
  // k1 = période (rsi) ; k2 = facteur (multiplie une série) — clamp lo/hi mais PAS [1,bound]
  const dag = dagOf('mult = input(0.5, 0.1..3)\nplot rsi(close, input(14, 2..100))\nplot ema(close, 20) * mult');
  const rt = emitOK(dag, { mode: 'runtime' });
  const mod = attachEmit(dag, rt);
  const n = Math.min(mod.capacity, 700);
  const Dn = { time: D.time.subarray(0, n), open: D.open.subarray(0, n), high: D.high.subarray(0, n), low: D.low.subarray(0, n), close: D.close.subarray(0, n), volume: D.volume.subarray(0, n) };
  // sweep sur les deux knobs (dont un facteur fractionnaire)
  for (const vals of [[0.5, 14], [0.1, 2], [3, 100], [1.75, 40]]) {
    const inputs = inputsOf(rt, orderFor(rt, dag, vals)); // aligne par inputId
    mod.setParams(inputs);
    const got = mod.run(Dn), oracle = runDag(dag, Dn, inputs);
    assert.ok(got.ok && oracle.ok);
    assertColsEqual(oracle, got, `knob-valeur ${JSON.stringify(vals)}`);
  }
});

// aligne un jeu de valeurs [factor, period] sur l'ordre réel des paramCells (par bornes)
function orderFor(rt, _dag, vals) {
  // le facteur a lo=0.1 (fractionnaire), la période lo=2 — distingue par la borne lo
  return rt.paramCells.map((c) => (c.lo !== null && c.lo < 1 ? vals[0] : vals[1]));
}

// ── P2.4 reset-vif : le reset zéroe PAR NŒUD, borné par la géométrie runtime-p ──────────
// La propriété double : (1) INOBSERVABLE aux sorties — après un run à GRAND p puis un
// reset à PETIT p, les colonnes sont byte-identiques à une instance FRAÎCHE au même p
// (tout ce qu'un kernel LIT à p est zéroé ; au-delà = jamais lu, rem_u/déque p-bornés) ;
// (2) le STALE est réel — le blob de snapshot devient HISTOIRE-DÉPENDANT (cellules du
// ring sur-alloué non re-zéroées) : snapshots chaud≠frais DIFFÈRENT pendant que les
// sorties coïncident. (2) tue le MUTANT M-P2a (revert au plein-span : snapshots égaux).
// MUTANT M-P2b (span scalaires des déques retiré) : head/tail/naUntil restent stales.
// inlineHilo LIT head/tail en TÊTE de step (read-before-write dès la barre 0) ⇒ les cellules
// de ring fraîchement zéroées (valeur 0) sont lues comme des éléments VIFS. Un 0 gagne comme
// MINIMUM, jamais comme maximum : la famille MIN (lowest/aroondown) DIVERGE dans la transition
// grand→p=7, la famille MAX (highest/aroonup) la MASQUE. La jambe `lowest` ci-dessous tue donc
// M-P2b ICI (diverge barre 6 sous le mutant), en plus du SWEEP (§2.3) ; M-P2a est tué par
// l'assertion de divergence de snapshot (4). [Round 12 : jambe MIN ajoutée — le dag ne portait
// que la famille MAX et ratait M-P2b malgré son intitulé « toutes familles ».]
// Familles couvertes : CONTIG (sma), DÉQUE MAX (highest p, aroonup p+1) + MIN (lowest), WINW
// (alma) ; kind non-listé knobbé → fallback plein-span conservateur (le défaut est sûr).
test('P2.4 reset-vif — sorties ≡ instance fraîche à l\'octet (toutes familles), snapshots HISTOIRE-DÉPENDANTS', () => {
  const D = mkData(220, 0x9e57);
  const dag = dagOf('k = input(10, 1..2000)\nplot sma(close, k)\nplot highest(high, k)\nplot lowest(low, k)\nplot aroonup(close, k)\nplot alma(close, k)\nplot rsi(close, k)');
  const rt = emitOK(dag, { mode: 'runtime' });
  const chaud = attachEmit(dag, rt);
  const id = rt.paramCells[0].inputId;
  // 1) GRAND p : remplit large (rings vivants sur 1800 cellules)
  chaud.setParams(new Map([[id, 1800]]));
  assert.ok(chaud.run(D).ok);
  // 2) PETIT p sur la MÊME instance : reset-vif ne re-zéroe que la géométrie vive
  chaud.setParams(new Map([[id, 7]]));
  const rChaud = chaud.run(D);
  assert.ok(rChaud.ok);
  const snapChaud = chaud.snapshot();
  // 3) instance FRAÎCHE, même p : sorties BYTE-IDENTIQUES (l'inobservabilité)
  const frais = attachEmit(dag, rt);
  frais.setParams(new Map([[id, 7]]));
  const rFrais = frais.run(D);
  assert.ok(rFrais.ok);
  assertColsEqual(rFrais, rChaud, 'chaud (post-1800) ≡ frais à p=7');
  // ... et ≡ interp (la référence absolue)
  const oracle = runDag(dag, D, new Map([[id, 7]]));
  assert.ok(oracle.ok);
  assertColsEqual(oracle, rChaud, 'chaud ≡ interp à p=7');
  // 4) le STALE est réel : les blobs divergent (histoire-dépendance documentée) — sous le
  //    plein-span d'avant P2.4 ils seraient IDENTIQUES (M-P2a mord ici)
  const snapFrais = frais.snapshot();
  assert.equal(snapChaud.length, snapFrais.length);
  let diff = 0;
  const uc = new BigUint64Array(snapChaud.buffer), uf = new BigUint64Array(snapFrais.buffer);
  for (let i = 0; i < uc.length; i++) if (uc[i] !== uf[i]) diff++;
  assert.ok(diff > 0, 'le blob chaud porte du stale au-delà de la géométrie vive (reset-vif effectif)');
  // 5) parité live sur l'instance CHAUDE : reset+advance×n ≡ run(n) (le stale n'atteint
  //    pas la couture advance non plus)
  chaud.reset();
  for (let i = 0; i < D.close.length; i++) chaud.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  assertColsEqual(rFrais, { ok: true, sinks: chaud.sinkColumns() }, 'advance×n chaud ≡ frais');
});

// ── item 3 panier post-P (S3-A, re-confirmé S5-B claim 7) : garde nMax non-fini ──────────
// Un nMax forgé NaN désarmait EN SILENCE la validation d'acceptation des périodes > N_MAX
// (`len/v > NaN` = false ⇒ aucune longueur jamais rejetée, état sur-alloué). En prod nMax vient de
// TARGET_BROWSER/SERVER (fini) — seam de CONFIANCE ; la garde (wasm.ts resolveDag + wasm-run.ts
// attachCompiledFlux) retombe au défaut navigateur N_MAX (conservateur), sans toucher un octet du
// chemin fini (oracle 663/0 byte-identique). 7 jambes (round 1 : +délai/interp/live ; round 2 :
// +délai-live ; ceinture parité : +délai-interp), mutants MI-3a..3e + MI-live-delay + MI-batch-delay.
test('runtime — item 3 panier : garde nMax non-fini (forgé NaN) ⇒ rejet des périodes > N_MAX RÉARMÉ (7 jambes : compile/runtime/délai/interp/live/délai-live/délai-interp)', () => {
  // borne déclarée hi 20000 > N_MAX navigateur : LICITE côté SERVEUR (infer nMax=N_MAX_SERVER) —
  // dagOf() l'assertionnerait (infer au défaut N_MAX), on construit donc avec l'infer serveur.
  const src = 'k = input(5, 1..20000)\nplot sma(close, k)';
  const prog = lowerProgram(src, parseFlux(src).tree);
  const dag = lowerToDag(prog, inferProgram(prog, N_MAX_SERVER)).dag; // infer SERVEUR : hi 20000 licite
  const inId = dag.nodes.findIndex((n) => n.o.op === 'input');
  // (a) CONST (resolveDag/checkLen) : knob FOLDÉ à 15000 (> N_MAX 10000) sous nMax=NaN — sans la
  //     garde `15000 > NaN` = false ⇒ émis (état sur-alloué) ; avec (nMax→N_MAX) ⇒ rejeté.
  const cst = emitDagWasm(dag, { inputs: new Map([[inId, 15000]]), mode: 'const', nMax: NaN });
  assert.ok('error' in cst && /15000 invalide/.test(cst.error), 'CONST : knob foldé 15000 rejeté sous nMax forgé (garde resolveDag ; mutant MI-3a → émis)');
  // (b) RUNTIME (badPeriod) : module SERVEUR (hi 20000 ≤ N_MAX_SERVER émis), attaché sous nMax
  //     FORGÉ NaN (cross-target navigateur, limits.ts:132), setParams 15000 (> N_MAX) — sans la
  //     garde `15000 > NaN` = false ⇒ run accepté ; avec (nMax→N_MAX) ⇒ badPeriod rejette au run.
  const em = emitOK(dag, { mode: 'runtime', capacity: 20000, nMax: N_MAX_SERVER });
  const meta = {
    capacity: em.capacity, pages: em.layout.pages, totalBytes: em.layout.totalBytes,
    stateBytes: em.layout.stateBytes, barBase: em.layout.barBase, sinkColumnCount: em.layout.uniqueDeps.length,
    sinks: dag.sinks.map((k) => ({ s: k.s, label: k.label, kinds: k.kinds, names: k.names, colOffsets: k.deps.map((d) => em.layout.colBase.get(d)) })),
    paramCells: em.paramCells,
  };
  const a = attachCompiledFlux(em.bytes, meta, undefined, NaN); // nMax FORGÉ à l'attache
  assert.ok(a.ok, a.ok ? '' : a.error);
  a.mod.setParams(new Map([[em.paramCells[0].inputId, 15000]]));
  const r = a.mod.run(mkData(300));
  assert.ok(!r.ok && /15000 invalide/.test(r.error), 'RUNTIME : setParams 15000 rejeté au run sous nMax forgé (garde badPeriod ; mutant MI-3b → accepté)');
  // témoin : sous un nMax LÉGITIME (serveur), 15000 ≤ N_MAX_SERVER est ACCEPTÉ — la garde ne mord
  //          que le forgé, pas un vrai grand nMax (sinon elle sur-clamperait).
  const aS = attachCompiledFlux(em.bytes, meta, undefined, N_MAX_SERVER);
  assert.ok(aS.ok);
  aS.mod.setParams(new Map([[em.paramCells[0].inputId, 15000]]));
  assert.ok(aS.mod.run(mkData(300)).ok, 'nMax serveur légitime : 15000 ≤ N_MAX_SERVER accepté (la garde ne sur-clampe pas)');
  // (c) DÉLAI (validateDagShape — FINDING A round 1 scellage) : dag à DÉLAI 50000 (> N_MAX, licite
  //     serveur), émis sous nMax FORGÉ NaN — sans la garde `50000 > NaN` = false ⇒ ÉMIS (état
  //     sur-alloué ~11.7 Mo comme SERVEUR) ; avec (nMax→N_MAX) ⇒ rejeté « délai hors [0, N_MAX] ».
  const dlySrc = 'plot close[50000]';
  const dlyProg = lowerProgram(dlySrc, parseFlux(dlySrc).tree);
  const dlyDag = lowerToDag(dlyProg, inferProgram(dlyProg, N_MAX_SERVER), N_MAX_SERVER).dag; // lower SERVEUR : délai 50000 licite
  const dly = compileDagWasm(dlyDag, { nMax: NaN }); // compileDagWasm appelle validateDagShape (la voie du finding A ; emitDagWasm passe par resolveDag)
  assert.ok('error' in dly && /délai 50000/.test(dly.error), 'DÉLAI : délai 50000 rejeté sous nMax forgé (garde validateDagShape ; mutant MI-3c → émis sur-alloué)');
  // (d) INTERP (runDag) : le dag serveur (knob hi 20000) foldé à 15000, exécuté en INTERP sous nMax
  //     forgé — sans la garde `15000 > NaN` = false ⇒ accepté (sur-alloc interp) ; avec ⇒ rejeté.
  const ri = runDag(dag, mkData(60), new Map([[inId, 15000]]), NaN);
  assert.ok(!ri.ok && /15000 invalide/.test(ri.error), 'INTERP : runDag 15000 rejeté sous nMax forgé (garde runDag ; mutant MI-3d → accepté)');
  // (e) LIVE (makeLive) : idem via le moteur live sous nMax forgé.
  const rl = makeLive(dag, new Map([[inId, 15000]]), 'sinks', NaN);
  assert.ok(rl.ok === false && /longueur invalide/.test(rl.error), 'LIVE : makeLive 15000 rejeté sous nMax forgé (garde makeLive ; mutant MI-3e → LiveEngine accepté)');
  // (f) DÉLAI-LIVE (makeLive anneau par-délai — FINDING A round 2 scellage) : le MÊME dag à délai
  //     50000, passé au moteur LIVE sous nMax FORGÉ NaN. La garde makeLive round 1 réarmait badLen
  //     (PÉRIODES de kernel) mais PAS l'anneau par-délai `new Float64Array(node.o.n)` : sans la garde
  //     round-2 l'anneau est alloué à 50000 (sur-alloc — à close[2e8] ≈ 1,6 Go) et un LiveEngine est
  //     rendu ; avec ⇒ rejet propre « délai 50000 hors ».
  const rld = makeLive(dlyDag, undefined, 'sinks', NaN);
  assert.ok(rld.ok === false && /délai 50000 hors/.test(rld.error), 'DÉLAI-LIVE : anneau par-délai 50000 rejeté sous nMax forgé (garde makeLive délai round 2 ; mutant MI-live-delay → anneau sur-alloué + LiveEngine rendu)');
  // (g) DÉLAI-INTERP (ceinture de parité runDag — item post-scellage micro-items) : le MÊME dlyDag à
  //     délai 50000, exécuté en BATCH runDag sous nMax FORGÉ NaN. runDag NE gardait PAS les délais
  //     (memory-safe par construction — `a[i-k]` interp:507 → NaN), rendant un résultat NaN SILENCIEUX
  //     (ok:true) là où validateDagShape (émission) et makeLive (live) REJETTENT. La ceinture réarme
  //     le rejet ⇒ parité stricte des 3 moteurs sur un délai forgé.
  const rbd = runDag(dlyDag, mkData(60), undefined, NaN);
  assert.ok(!rbd.ok && /délai 50000 hors/.test(rbd.error), 'DÉLAI-INTERP : délai 50000 rejeté en batch sous nMax forgé (ceinture parité runDag ; mutant MI-batch-delay → résultat NaN silencieux ok:true)');
});

// ── ceinture parité n=0 (post-scellage micro-items) : délai forgé 0 ⇒ 3 moteurs = IDENTITÉ ────────
// Suite de la ceinture parité (owner GO) : les 3 moteurs ACCEPTENT un délai n=0 (validateDagShape
// `n<0` faux) — ils doivent aussi le CALCULER pareil. batch runDag = identité (`a[i-0]=a[i]`). makeLive
// rendait garbage (ring vide + `(pos+1)%0`=NaN) → aligné sur l'identité (court-circuit k===0). n=0 est
// folded au lowering (dag:821) donc INATTEIGNABLE légitimement : durcissement de lockstep sur dag forgé.
test('runtime — ceinture parité n=0 : délai forgé 0 ⇒ makeLive ≡ runDag (identité) [lockstep 3-moteurs, mutant MI-n0-live]', () => {
  const src = 'plot close[1]'; // délai 1 (n=0 serait folded) — on FORGE ensuite n=0
  const prog = lowerProgram(src, parseFlux(src).tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const dl = dag.nodes.find((n) => n.o.op === 'delay');
  assert.ok(dl && dl.o.op === 'delay', 'dag a un nœud délai forgeable');
  dl.o.n = 0; // FORGE : le lowering ne produit JAMAIS n=0 (dag:821 le fold) — dag forgé pour la parité
  const data = mkData(24, 0x71ce07, { clean: true }); // clean : identité comparable au bit (pas de trous NaN)
  // (a) BATCH : la colonne du délai = identité de close (garde ceinture accepte n=0 : `0>nMax` faux)
  const rb = runDag(dag, data);
  assert.ok(rb.ok, `batch runDag OK au délai 0${rb.ok ? '' : ' : ' + rb.error}`);
  const batchDelay = rb.sinks[0].columns[0];
  // (b) LIVE : advance barre à barre ; value(délai) DOIT ≡ close[i] ≡ batchDelay[i] (identité)
  const live = makeLive(dag, undefined, 'sinks');
  assert.ok(!('ok' in live), `makeLive OK au délai 0 (n=0 accepté, miroir validateDagShape)${'ok' in live ? ' : ' + live.error : ''}`);
  for (let i = 0; i < data.close.length; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
    const lv = live.value(dl.id);
    assert.ok(lv === data.close[i] && lv === batchDelay[i],
      `barre ${i} : makeLive délai-0 = ${lv} ; attendu close=${data.close[i]} = batch=${batchDelay[i]} (identité ; mutant MI-n0-live → garbage NaN)`);
  }
  // (c) WASM (R7-Z7) : l'étiquette « 3 moteurs » était fausse — cette ceinture ne compilait
  // JAMAIS wasm, dont l'anneau mm=1 lisait le slot de la barre précédente (divergence vs le
  // ruling identité ⇒ gate I7 rejetait un dag que batch/live acceptent). Court-circuit k===0
  // ajouté à l'émetteur : le gate compile ET passe désormais (identité ≡ batch à l'octet).
  assert.ok(compileDagWasm(dag).ok, 'wasm : délai forgé 0 = identité, gate I7 VERT (lockstep réellement 3 moteurs)');
});

// ── É-U (Slice U, catalogue P2.3) : DÉROULAGE des scans const-p — wma/cci/stderr inlinés
//    au site (déroulé ≤ U_MAX + budget, sinon boucle const inline), winw jambe déroulée,
//    percentrank INTOUCHÉ (NO-GO spike), knobs → k_* partagées inchangées.
//    MUTANTS M-U* (protocole : posés à la main dans wasm.ts, suite ROUGE, restaurés
//    chirurgicalement — diff vide) :
//      M-U1 inlineScanWma déroulé : poids F(p - k) → F(p - k - 1) (décalé d'un cran)
//           → « déroulé ≡ boucle » ROUGE (wma 14, dès la 1re fenêtre pleine).
//      M-U2 inlineScanWma déroulé : posDec → posInc (ordre du scan INVERSÉ — l'accumulation
//           f64 n'est pas associative) → même test ROUGE (mêmes éléments, autre ordre).
//      M-U3 UNROLL_MAX.wma 64 → 65 → pin « bornes U_MAX » ROUGE (wma 65 devient déroulé).
//      M-U4 tryUnroll : décrément `unrollBytesLeft -= est` retiré → pin budget ROUGE (6 au lieu de 5).
//      M-U5 inlineScanCci déroulé : ré-init pos du pass2 RETIRÉE (pass2 tourné d'un slot)
//           → ROUGE sur la jambe DÉCADES uniquement — JURISPRUDENCE : une somme d'|écarts|
//           TOURNÉE D'UN SLOT est bit-STABLE sur un walk homogène (0/481 mesuré, hostile
//           et propre AVEUGLES) et ne diverge que sur amplitudes mêlées (193/481) ; c'est
//           la jambe décades qui arme toute la classe des mutants d'ORDRE.
//           [1re forme : early-out na du pass1 retiré — ÉQUIVALENT PROUVÉ côté valeurs :
//           tout non-fini empoisonne mean (NaN/±Inf) ⇒ mad = NaN TOUJOURS (l'élément Inf
//           rencontre son propre mean : |Inf−Inf| = NaN) ⇒ sortie NaN ≡ NaN early-out,
//           payloads aplatis par le canon des sinks. CONTRASTE wma/winw : un ±Inf isolé
//           TRAVERSE en ±Inf ≠ NaN — leurs early-outs SONT porteurs (M-U8/M-U9).]
//      M-U6 inlineScanStderr déroulé pass1 (sxy) : F(j) → F(j + 1) → « déroulé ≡ boucle » ROUGE (stderr 20).
//      M-U7 inlineWinwUnrolled : poids lu à l'adresse RING (I(wBase + j·8) → même expr que
//           ldPos) → ROUGE (les poids deviennent les valeurs de la fenêtre).
//      M-U8 inlineScanWma déroulé : early-out na RETIRÉ → ROUGE sur HOSTILE (un ±Inf isolé
//           dans la fenêtre traverse : acc = ±Inf, sortie ±Inf ≠ NaN de la boucle).
//      M-U9 inlineWinwUnrolled : early-out na RETIRÉ → ROUGE sur HOSTILE (même classe).
//      M-U10 tryUnroll : `est > unrollBytesLeft` → `>=` (frontière du budget) → pin
//           « budget consommé PILE » ROUGE (18 → 17). Issu de la revue inter-step A
//           (mutant neuf SURVIVANT avant ce pin) — perf/composition only, jamais les
//           valeurs. A a aussi TUÉ (couverture existante, consignés ici pour le
//           terrain) : posInit pass2 stderr retiré [rouge dès HOSTILE — le pass2
//           apparie ring[pos] à j, la rotation désaligne les PAIRES, pas besoin de
//           décades contrairement à cci/M-U5], warm-up p−1→p−2 et store du ring
//           décalé [rouges via la jambe ≡interp].

test('É-U — déroulé ≡ boucle ≡ interp À L\'OCTET (familles, bornes ±1, mixte, budget, hostile+propre)', () => {
  const SRCS = [
    'plot wma(close, 14)', 'plot wma(close, 64)', 'plot wma(close, 65)',
    'plot cci(close, 20)', 'plot cci(close, 64)', 'plot cci(close, 65)',
    'plot stderr(close, 20)', 'plot stderr(close, 50)', 'plot stderr(close, 51)',
    'plot alma(close, 9)', 'plot alma(close, 200)', 'plot hammingMa(close, 14)',
    'plot percentrank(close, 20)',
    // module MIXTE : plusieurs kinds déroulés côte à côte + un intouché
    'plot wma(close, 14)\nplot cci(close, 20)\nplot stderr(close, 20)\nplot alma(close, 9)\nplot percentrank(close, 20)',
    // BUDGET module 64 Ko : 6 × winw(200) (est. 12.8 Ko chacun) ⇒ 5 déroulés + le 6ᵉ en
    // boucle — la jambe FALLBACK produit les mêmes octets (c'est ce que ce cas prouve)
    'plot alma(close, 200)\nplot alma(open, 200)\nplot alma(high, 200)\nplot alma(low, 200)\nplot alma(volume, 200)\nplot hammingMa(close, 200)',
  ];
  // « décades » : amplitudes mêlées 1e-3..1e3 — ARME LES MUTANTS D'ORDRE : une somme
  // d'|écarts| tournée d'un slot est bit-STABLE sur un walk homogène (0/481 mesuré sur
  // mkData-like, n=500/p=20) mais diverge sur amplitudes mêlées (193/481 au seed 0xe001
  // de la sonde d'origine ; ~35-40 % selon seed — B-F6) — sans cette jambe, un bug
  // d'ORDRE de scan dans le déroulé (ré-init pos pass2 manquante, M-U5) est INVISIBLE.
  const mkDecades = (n, seed) => {
    const rnd = mulberry(seed);
    const c = new Float64Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), vo = new Float64Array(n), t = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      c[i] = Math.pow(10, (rnd() - 0.5) * 6); o[i] = Math.pow(10, (rnd() - 0.5) * 6);
      h[i] = Math.max(o[i], c[i]) * 2; l[i] = Math.min(o[i], c[i]) / 2;
      vo[i] = 1 + rnd() * 9; t[i] = 1700000000 + i * 60;
    }
    return { time: t, open: o, high: h, low: l, close: c, volume: vo };
  };
  const DATASETS = [
    ['hostile', mkData(520, 0xe001)], // trous ~37 : les early-outs na du déroulé tirent (±Inf : M-U8/M-U9)
    ['propre', mkData(520, 0xe002, { clean: true })], // fenêtres pleines : l'arithmétique tire (p=200 compris)
    ['décades', mkDecades(520, 0xdec)], // amplitudes mêlées : l'ORDRE du scan tire (M-U5)
  ];
  for (const src of SRCS) {
    const dag = dagOf(src);
    const eA = emitOK(dag, { capacity: 520 });
    const eB = emitOK(dag, { capacity: 520, _disableUnroll: true });
    assert.equal(eB.unrolledScans, 0, 'kill-switch : zéro site déroulé');
    const a = attachEmit(dag, eA), b = attachEmit(dag, eB);
    for (const [nm, D] of DATASETS) {
      const ra = a.run(D), rb = b.run(D);
      assert.ok(ra.ok && rb.ok, `${src.split('\n')[0]} (${nm}) : run ok`);
      assertColsEqual(rb, ra, `${src.split('\n')[0]} (${nm}) : déroulé ≡ boucle`);
      const oracle = runDag(dag, D);
      assert.ok(oracle.ok, 'interp ok');
      assertColsEqual(oracle, ra, `${src.split('\n')[0]} (${nm}) : déroulé ≡ interp`);
    }
  }
});

test('É-U — pins structurels : U_MAX aux bornes ±1 (M-U3), percentrank NO-GO, knob, kill-switch, budget 5/6 (M-U4)', () => {
  const scans = (src, opts) => emitOK(dagOf(src), opts).unrolledScans;
  assert.equal(scans('plot wma(close, 64)'), 1, 'wma 64 = U_MAX → déroulé');
  assert.equal(scans('plot wma(close, 65)'), 0, 'wma 65 → boucle const inline (M-U3 : rougit ici)');
  assert.equal(scans('plot cci(close, 64)'), 1, 'cci 64 = U_MAX');
  assert.equal(scans('plot cci(close, 65)'), 0, 'cci 65 → boucle');
  assert.equal(scans('plot stderr(close, 50)'), 1, 'stderr 50 = U_MAX');
  assert.equal(scans('plot stderr(close, 51)'), 0, 'stderr 51 → boucle');
  assert.equal(scans('plot alma(close, 200)'), 1, 'winw 200 = U_MAX (gagne encore à 200 au spike)');
  assert.equal(scans('plot alma(close, 201)'), 0, 'winw 201 → boucle');
  assert.equal(scans('plot percentrank(close, 5)'), 0, 'percentrank : NO-GO mesuré — jamais déroulé, k_percentrank inchangée');
  assert.equal(scans('plot wma(close, input(14, 2..100))', { mode: 'runtime' }), 0, 'knob runtime → k_wma partagée (véhicule du sweep)');
  assert.equal(scans('plot wma(close, input(14, 2..100))'), 1, 'mode const : knob FOLDÉ → const → déroulé');
  assert.equal(scans('plot wma(close, 14)', { _disableUnroll: true }), 0, 'kill-switch TEST-ONLY');
  assert.equal(
    scans('plot alma(close, 200)\nplot alma(open, 200)\nplot alma(high, 200)\nplot alma(low, 200)\nplot alma(volume, 200)\nplot hammingMa(close, 200)'),
    5, 'budget module 64 Ko : 5 × 12.8 Ko passent, le 6ᵉ retombe en boucle (ordre dag — M-U4 : 6 ici)');
  // FRONTIÈRE EXACTE du budget (revue inter-step A, finding LOW — mutant M-U10 `>` → `>=`
  // survivait : rien ne pinait l'épuisement PILE) : 17 sites wma(64) DISTINCTS (17 × 3840 =
  // 65280) + alma(close, 4) (est 256 = reste EXACT) ⇒ 65536 consommés JUSQU'À ZÉRO — le
  // dernier site passe sous `>` strict (est == reste n'est PAS un dépassement) : 18 déroulés.
  // Sous M-U10 (`>=`) : 17. Valeurs jamais affectées (fallback ≡ déroulé — prouvé par A).
  assert.equal(
    scans(Array.from({ length: 17 }, (_, k) => `plot wma(close + ${k + 1}, 64)`).join('\n') + '\nplot alma(close, 4)'),
    18, 'budget consommé PILE (65280 + 256 = 65536) : `>` STRICT — est == reste passe (M-U10 : 17 ici)');
  // COMPTABILITÉ À LA BAISSE par kind (scellage U round 1, A-F1 — mutant M-U11 : une valeur
  // d'UNROLL_BYTES_EL abaissée à 1 SURVIVAIT à toute la suite pour wma/cci/stderr [seule winw
  // était pinée via le 5/6] ⇒ le garde anti-bloat se désarmait en silence). Un pin PAR KIND :
  // N sites qui débordent le budget d'exactement UN — sous une sous-estimation, tous passent.
  const many = (kind, p, n) => Array.from({ length: n }, (_, k) => `plot ${kind}(close + ${k + 1}, ${p})`).join('\n');
  assert.equal(scans(many('wma', 64, 18)), 17, 'budget wma : 18×3840 déborde d\'un — 17 déroulés (M-U11 wma→1 : 18 ici)');
  assert.equal(scans(many('cci', 64, 13)), 12, 'budget cci : 13×5120 déborde d\'un — 12 déroulés (M-U11 cci→1 : 13 ici)');
  assert.equal(scans(many('stderr', 50, 12)), 11, 'budget stderr : 12×5600 déborde d\'un — 11 déroulés (M-U11 stderr→1 : 12 ici)');
});

test('É-U — coexistence const-inliné + knob-partagé (MÊME kind) : setParams sweep ≡ const(K) ≡ interp (ceinture usedKinds)', () => {
  // le site littéral est déroulé MÊME en mode runtime ; le site knob garde k_wma — les
  // deux voies coexistent dans UN module (si usedKinds sautait le knob, l'émission
  // planterait ou la gate rougirait ; si l'inline fuyait sur le knob, le sweep rougirait).
  const src = 'plot wma(close, 14)\nplot wma(close, input(20, 2..100))\nplot cci(close, 20)\nplot cci(close, input(30, 2..80))';
  const dag = dagOf(src);
  const rt = emitOK(dag, { mode: 'runtime' });
  assert.equal(rt.unrolledScans, 2, 'les 2 sites littéraux (wma 14, cci 20) déroulés en mode RUNTIME ; les 2 knobs restent partagés');
  const rtMod = attachEmit(dag, rt);
  const D = mkData(500, 0xe004);
  for (const k of [[2, 2], [20, 30], [100, 80], [7, 55]]) {
    const inputs = inputsOf(rt, k);
    assert.equal(rtMod.setParams(inputs), rt.paramCells.length, 'setParams écrit toutes les cellules');
    const constMod = attachEmit(dag, emitOK(dag, { inputs, mode: 'const' }));
    const cN = Math.min(constMod.capacity, rtMod.capacity, D.close.length);
    const Dn = { time: D.time.subarray(0, cN), open: D.open.subarray(0, cN), high: D.high.subarray(0, cN), low: D.low.subarray(0, cN), close: D.close.subarray(0, cN), volume: D.volume.subarray(0, cN) };
    const cRun = constMod.run(Dn), rRun = rtMod.run(Dn);
    assert.ok(cRun.ok && rRun.ok, 'run ok');
    assertColsEqual(cRun, rRun, `K=${k} : runtime(mixte)≡const`);
    const oracle = runDag(dag, Dn, inputs);
    assert.ok(oracle.ok, 'interp ok');
    assertColsEqual(oracle, rRun, `K=${k} : runtime(mixte)≡interp`);
  }
});

test('É-U — live/continuation sur corps DÉROULÉS : advance ≡ batch ≡ run(k)→advance (plage-de-1 = même corps)', () => {
  const D = mkData(420, 0xe005);
  const bar = (i) => ({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const src = 'plot wma(close, 14)\nplot cci(close, 20)\nplot stderr(close, 20)\nplot alma(close, 9)';
  const dag = dagOf(src);
  const e = emitOK(dag, { capacity: 420 });
  assert.equal(e.unrolledScans, 4, 'les 4 sites déroulés');
  const mod = attachEmit(dag, e);
  const full = mod.run(D);
  assert.ok(full.ok);
  mod.reset();
  for (let i = 0; i < 420; i++) assert.ok(mod.advance(bar(i)));
  assertColsEqual(full, { sinks: mod.sinkColumns() }, 'déroulé : live pur ≡ batch');
  const head = { time: D.time.subarray(0, 260), open: D.open.subarray(0, 260), high: D.high.subarray(0, 260), low: D.low.subarray(0, 260), close: D.close.subarray(0, 260), volume: D.volume.subarray(0, 260) };
  assert.ok(mod.run(head).ok);
  for (let i = 260; i < 420; i++) assert.ok(mod.advance(bar(i)));
  assertColsEqual(full, { sinks: mod.sinkColumns() }, 'déroulé : continuation run(260)→advance ≡ run(420)');
});

test('ceinture RD3 — bornes DÉCLARÉES forgées (lo > hi / non finies) : rejet en MIROIR tri-moteurs', () => {
  // OBS validation-P rounds 11-12 (owner GO 2026-07-12) : lo > hi DÉCLARÉ est INCONSTRUCTIBLE
  // par lowerToDag (infer rejette en diagnostics) mais un dag FORGÉ l'apportait aux clamps,
  // où l'ordre des jambes (lo-avant-hi) est PORTEUR — divergence pré-existante (blame
  // antérieur à P2.5). Ceinture : rejet PROPRE identique aux trois moteurs.
  // MUTANTS (posés un à un, restaurés) : M-RD3-V (check dag-validate retiré → jambe émission
  // verte à tort), M-RD3-B (miroir interp.ts retiré → jambe batch), M-RD3-L (miroir
  // interp-live.ts retiré → jambe live) — chacun rougit SA jambe seule (indépendance des miroirs).
  const base = dagOf('plot sma(close, input(14, 2..100))');
  const forge = (lo, hi) => {
    const dag = structuredClone(base);
    const inp = dag.nodes.find((n) => n.o.op === 'input');
    if (lo === null) delete inp.o.lo; else inp.o.lo = lo;
    if (hi === null) delete inp.o.hi; else inp.o.hi = hi;
    return dag;
  };
  const D = mkData(60);
  // scellage U R2 A2-F1 : le pattern attendu est PAR FORGE (l'alternative « X|Y » acceptait
  // l'ÉCHANGE des deux libellés harmonisés — mutant swap survivant) : le cas lo>hi doit dire
  // « incohérentes », les cas non-finis doivent dire « non finie », aux TROIS moteurs.
  for (const [lo, hi, what, pat] of [
    [50, 10, 'lo 50 > hi 10', /bornes déclarées incohérentes/],
    [NaN, 100, 'lo NaN', /borne déclarée non finie/],
    [2, Infinity, 'hi Infinity', /borne déclarée non finie/],
  ]) {
    const dag = forge(lo, hi);
    const e = emitDagWasm(dag, {});
    assert.ok('error' in e && pat.test(e.error),
      `ÉMISSION rejette (${what}, libellé exact) — M-RD3-V${'error' in e ? '' : ' [accepté à tort]'}`);
    const b = runDag(dag, D);
    assert.ok(!b.ok && pat.test(b.error), `BATCH rejette (${what}, libellé exact) — M-RD3-B`);
    const l = makeLive(dag, new Map(), 'sinks');
    assert.ok('ok' in l && l.ok === false && pat.test(l.error), `LIVE rejette (${what}, libellé exact) — M-RD3-L`);
  }
  // frontières LÉGALES pinées : lo == hi (dégénéré cohérent) et l'absence d'une borne — acceptés
  const eq = forge(14, 14);
  assert.ok(!('error' in emitDagWasm(eq, {})), 'lo == hi : accepté (émission)');
  assert.ok(runDag(eq, D).ok, 'lo == hi : accepté (batch)');
  const noHi = forge(2, null);
  assert.ok(!('error' in emitDagWasm(noHi, {})), 'lo seul (borne implicite P2.5) : accepté — la ceinture ne mord QUE les paires incohérentes');
});

test('P2.4 verrou POISON — reset() ≡ frais depuis N\'IMPORTE QUEL état mémoire (restore forgé) ; ring-winw + scratch OBSERVABLES au snapshot (M-RV1/M-RV2)', () => {
  // OBS validation-P R13 (owner GO 2026-07-12) : le ring-zero WINW (reset-vif runtime) et le
  // scratch-zero du reset étaient « défensifs-redondants, faiblement verrouillés ». Le TÉMOIN
  // qui les rend PORTEURS est le SNAPSHOT POST-RESET : sous un restore() FORGÉ (poison fini,
  // header [magic, identité] intact — accepté verbatim par contrat), un reset qui saute l'un
  // des deux laisse le poison VISIBLE dans snapshot(). Trois jambes :
  //   (1) CONST : plein-span [0, stateBytes) ⇒ snapshot post-reset ≡ frais INTÉGRAL ;
  //   (2) RUNTIME À LA BORNE : géométrie vive = allocation ⇒ snapshot post-reset ≡ frais
  //       INTÉGRAL — M-RV1 (zeroSpan ring WINW retiré) et M-RV2 (pushStatic scratch retiré)
  //       rougissent ICI (le poison du ring alma / du scratch survit au reset) ;
  //   (3) RUNTIME p < borne : les QUEUES STALES au-delà de la géométrie vive sont
  //       HISTOIRE-DÉPENDANTES par design (P2.4) — pas d'égalité de snapshot exigée ; la loi
  //       est « jamais LUES » : SORTIES run/advance ≡ fraîches à l'octet sous poison intégral.
  const poisonOf = (cleanSnap, seed) => {
    const f = cleanSnap.slice();
    const rnd = mulberry(seed);
    for (let i = 2; i < f.length; i++) f[i] = (rnd() - 0.5) * 2e300; // fini, énorme, jamais canonicalisé
    return f;
  };
  const snapEqual = (a, b, what) => {
    assert.equal(b.length, a.length, `${what} : largeur`);
    const ua = u64(a), ub = u64(b);
    for (let i = 2; i < ua.length; i++) { // header [magic, identité] hors-comparaison (identique par construction)
      if (ua[i] !== ub[i]) assert.fail(`${what} : cellule ${i} — ${ua[i].toString(16)} ≠ ${ub[i].toString(16)} (poison non purgé par reset)`);
    }
  };
  const D = mkData(300, 0xbad0);
  // ── (1) CONST — toutes familles (winw + contig + déque + carry + percentrank intouché)
  {
    const dag = dagOf('plot alma(close, 9)\nplot sma(close, 14)\nplot highest(high, 10)\nplot ema(close, 20)\nplot percentrank(close, 20)');
    const mk = () => attachEmit(dag, emitOK(dag, { capacity: 300 }));
    const fresh = mk(), tgt = mk();
    fresh.reset();
    const clean = fresh.snapshot();
    tgt.restore(poisonOf(clean, 0xbad1));
    tgt.reset();
    snapEqual(clean, tgt.snapshot(), 'CONST : snapshot post-reset');
    assertColsEqual(fresh.run(D), tgt.run(D), 'CONST : run sous poison ≡ frais');
  }
  // ── (2) RUNTIME À LA BORNE — le snapshot post-reset est intégralement déterministe
  const srcRt = 'plot alma(close, input(9, 2..24))\nplot wma(close, input(14, 2..32))\nplot highest(high, input(10, 2..16))\nplot ema(close, input(20, 2..40))\nplot stderr(close, input(12, 2..20))';
  const dagRt = dagOf(srcRt);
  const rt = emitOK(dagRt, { mode: 'runtime', capacity: 300 });
  const mkRt = () => attachEmit(dagRt, rt);
  {
    const bounds = [24, 32, 16, 40, 20];
    const fresh = mkRt(), tgt = mkRt();
    fresh.setParams(inputsOf(rt, bounds)); fresh.reset();
    const clean = fresh.snapshot();
    tgt.restore(poisonOf(clean, 0xbad2));
    tgt.setParams(inputsOf(rt, bounds)); // le bloc de params vit dans la région snapshotée : re-posé post-poison
    tgt.reset();
    snapEqual(clean, tgt.snapshot(), 'RUNTIME à la borne : snapshot post-reset (M-RV1 ring alma / M-RV2 scratch rougissent ici)');
    assertColsEqual(fresh.run(D), tgt.run(D), 'RUNTIME à la borne : run sous poison ≡ frais');
  }
  // ── (3) RUNTIME p < borne — queues stales jamais LUES : parité de SORTIES (batch + live)
  {
    const defs = [9, 14, 10, 20, 12];
    const fresh = mkRt(), tgt = mkRt();
    fresh.setParams(inputsOf(rt, defs)); fresh.reset();
    tgt.restore(poisonOf(fresh.snapshot(), 0xbad3));
    tgt.setParams(inputsOf(rt, defs));
    // run() fait garde+reset+stepRange : le reset INTERNE doit purger — pas de reset() explicite ici
    assertColsEqual(fresh.run(D), tgt.run(D), 'RUNTIME p<borne : run (reset interne) sous poison ≡ frais');
    // live : re-poison puis advance barre à barre depuis reset()
    tgt.restore(poisonOf(fresh.snapshot(), 0xbad4));
    tgt.setParams(inputsOf(rt, defs));
    tgt.reset();
    fresh.reset();
    const bar = (i) => ({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
    for (let i = 0; i < 120; i++) { assert.ok(fresh.advance(bar(i))); assert.ok(tgt.advance(bar(i))); }
    assertColsEqual({ sinks: fresh.sinkColumns() }, { sinks: tgt.sinkColumns() }, 'RUNTIME p<borne : advance sous poison ≡ frais');
  }
});

test('Q1 dirty-flag (P1.5) — sémantique du jeton au HANDLE : skip du bitCopy à (jeton, n) identiques, JAMAIS d\'auto-détection', () => {
  // Le handle porte Q1 depuis la tranche F/É6 mais n'avait AUCUN test (découvert au câblage
  // retrofit vague-2). Contrat : le jeton est la PAROLE de l'appelant — même jeton fini +
  // même n ⇒ les colonnes ne sont PAS re-copiées (les octets du module font foi) ; l'appelant
  // qui mute son dataset EN PLACE sans bump SERT DU STALE (documenté, c'est le contrat).
  // MUTANTS : M-Q1H (garde `lastCopy.n === n` retirée dans wasm-run.ts) → la jambe
  // « n change, même jeton » ROUGE ; M-Q1T (skip sans jeton : `tokened` forcé true) → la
  // jambe « sans jeton, toujours copié » ROUGE.
  const dag = dagOf('plot sma(close, 5)');
  const mod = attachEmit(dag, emitOK(dag, { capacity: 64 }));
  const D = mkData(40, 0xa11, { clean: true });
  const o1 = mod.run(D, 7);
  assert.ok(o1.ok);
  const snap1 = u64(o1.sinks[0].columns[0]).slice();
  // mutation EN PLACE sans bump : STALE ASSUMÉ (le jeton dit « même dataset »)
  const oldClose5 = D.close[5];
  D.close[5] = oldClose5 + 1000;
  const o2 = mod.run(D, 7);
  assert.ok(o2.ok);
  assert.deepEqual(u64(o2.sinks[0].columns[0]).slice(), snap1, 'même jeton + même n ⇒ colonnes NON re-copiées (stale contractuel)');
  // bump du jeton ⇒ copie ⇒ la mutation est vue
  const o3 = mod.run(D, 8);
  assert.ok(o3.ok);
  assert.notDeepEqual(u64(o3.sinks[0].columns[0]).slice(), snap1, 'jeton bumpé ⇒ re-copie ⇒ nouvelles valeurs');
  // n change avec le MÊME jeton ⇒ copie (garde n — M-Q1H rougit ici). ORDRE PORTEUR :
  // cette jambe court PENDANT que lastCopy = {8, 40} est armé (un run sans jeton le
  // désarmerait — vécu : le mutant M-Q1H survivait avec la jambe sans-jeton AVANT celle-ci).
  const Dn = mkData(30, 0xa11, { clean: true }); // même seed que D ⇒ 30 premières barres ≡ D…
  Dn.close[5] = oldClose5 + 500; // …sauf la barre 5 (le discriminant du stale)
  const o5 = mod.run(Dn, 8);
  assert.ok(o5.ok);
  const fresh = attachEmit(dag, emitOK(dag, { capacity: 64 })).run(Dn, 99);
  assert.ok(fresh.ok);
  assert.deepEqual(u64(o5.sinks[0].columns[0]).slice(), u64(fresh.sinks[0].columns[0]).slice(), 'même jeton mais n ≠ ⇒ re-copie (≡ instance fraîche — M-Q1H : stale de D ici)');
  // sans jeton : TOUJOURS copié (comportement historique, aucune auto-détection) — ET
  // désarme lastCopy (le jeton suivant repart de zéro)
  D.close[5] = oldClose5;
  const o4 = mod.run(D);
  assert.ok(o4.ok);
  assert.deepEqual(u64(o4.sinks[0].columns[0]).slice(), snap1, 'sans jeton : copie systématique (retour aux valeurs d\'origine)');
});

// ── P2.11 (mini-tranche, catalogue) : FUSION cmp → consommateur-de-vérité — un cmp
//    condition-consommé pose condNa/condRaw en locals i32 DÉDIÉES (hors pool A13 ; leçon
//    du 1er jet : relire L(dep-du-cmp) au site CONSOMMATEUR lisait un slot A13 RECYCLÉ
//    [close/open morts au cmp, slots réutilisés par high/low ⇒ gt(low, high)] — tuée par
//    la gate I7 embarquée au 1er compile), son tri-state f64 se bâtit DESSUS, et les
//    consommateurs (cond de select / tx-ty de logic / opérande de not) lisent les locals.
//    Kleene INTACT : la fusion s'applique à l'OPÉRANDE, jamais à la combinaison and/or.
//    MUTANTS M-P211-* (posés à la main dans wasm.ts, suite ROUGE, restaurés — diff vide) :
//      M-P211-1 aux condNa : terme y≠y RETIRÉ → « table de cas » ROUGE (barre y-NaN seul :
//               le fusé prend la branche raw au lieu de NaN).
//      M-P211-2 aux condRaw : rawPred(o.o, y, x) (opérandes ÉCHANGÉS) → ROUGE partout où
//               la direction porte (< > <= >= ; == et != aveugles à l'échange — ce sont
//               les cas DIRECTIONNELS de la table qui arment ce mutant).
//      M-P211-3 select fusé : bras dep(1)/dep(2) ÉCHANGÉS → ROUGE (toute barre finie).
//      M-P211-4 not fusé : bras (0,1) → (1,0) (l'inversion du not PERDUE) → ROUGE.
//      M-P211-5 triOf fusé : I(-1) → I(0) (opérande NaN encodé « faux » au lieu de na) →
//               ROUGE sur les pivots Kleene (na-and-true doit rester na, PAS false).

// table engineered PARTAGÉE (tests P2.11) : (close, open) balaie direction, égalité,
// NaN x seul / y seul / les deux, ±0, ±Inf, dénormaux ; volume VARIE (900/100/NaN)
// pour armer les jambes Kleene des programmes qui le lisent (les autres l'ignorent).
function mkCaseTable() {
  const n = 18;
  const D = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) { D.time[i] = 1700000000 + i * 60; D.high[i] = 1000 + i; D.low[i] = i + 1; D.volume[i] = i % 3 === 0 ? NaN : i % 2 ? 900 : 100; }
  const rows = [[5, 3], [3, 5], [4, 4], [NaN, 2], [2, NaN], [NaN, NaN], [0, -0], [Infinity, 3], [-Infinity, 3], [Infinity, Infinity], [7, 7], [1e-300, 2e-300], [5, 3], [3, 5], [4, 4], [2, 2]];
  rows.forEach(([c, o], i) => { D.close[i] = c; D.open[i] = o; });
  // 2 lignes PAYLOAD-NaN (bits non-canoniques — un littéral JS ne peut pas les produire) :
  // x≠x doit les attraper comme tout NaN, et le canon des sinks les aplatit à l'identique
  const uc = new BigUint64Array(D.close.buffer), uo = new BigUint64Array(D.open.buffer);
  uc[16] = 0x7ff8000000000001n; D.open[16] = 4; // payload-NaN en x
  D.close[17] = 4; uo[17] = 0xfff8000000000123n; // payload-NaN NÉGATIF en y
  return D;
}

test('P2.11 — TABLE DE CAS engineered : 6 ops × (?: / not / sink), NaN x/y/xy, ±0, ±Inf, égalités — fusé ≡ interp à l\'octet + pivots épinglés', () => {
  const D = mkCaseTable();
  const n = D.close.length;
  for (const op of ['>', '<', '>=', '<=', '==', '!=']) {
    const src = `c = close ${op} open\nplot c ? high : low\nplot not c\nplot c`;
    const dag = dagOf(src);
    const mod = attachEmit(dag, emitOK(dag, { capacity: n }));
    const out = mod.run(D);
    const oracle = runDag(dag, D);
    assert.ok(out.ok && oracle.ok, `${op} : run`);
    assertColsEqual(oracle, out, `table de cas ${op} : ?: / not / colonne-sink`);
  }
  // MATRICE opérateur × consommateur-LOGIC (and/or) — la fusion d'opérande est
  // opérateur-générique (rawPred partagé avec l'encode), la matrice VERROUILLE
  // quand même les 12 combos contre toute spécialisation future par opérateur
  for (const op of ['>', '<', '>=', '<=', '==', '!=']) {
    for (const gate of ['and', 'or']) {
      const src = `plot ((close ${op} open) ${gate} (volume > 500)) ? high : low`;
      const dag2 = dagOf(src);
      const out2 = attachEmit(dag2, emitOK(dag2, { capacity: n })).run(D);
      const oracle2 = runDag(dag2, D);
      assert.ok(out2.ok && oracle2.ok, `${op} × ${gate}`);
      assertColsEqual(oracle2, out2, `matrice ${op} × ${gate} (opérande fusé de logic)`);
    }
  }
  // pivots ÉPINGLÉS en VALEUR (op '>') — la table se lit ici sans re-dériver l'interp
  const dag = dagOf('plot (close > open) ? high : low');
  const out = attachEmit(dag, emitOK(dag, { capacity: n })).run(D);
  assert.ok(out.ok);
  const col = out.sinks[0].columns[0];
  // PAYLOAD-NaN (bits non-canoniques — hors d'atteinte d'un littéral JS ; posés par vue u64).
  // CE QU'ILS PROUVENT : le test de nullité de la fusion est bien `x ≠ x` (il attrape TOUT
  // NaN, canonique ou non) — un test par ÉGALITÉ DE BITS au canon manquerait ces deux barres
  // et laisserait passer le prédicat brut. C'est la jambe utile, et elle vaut pour les deux
  // moteurs (l'interp lit les mêmes bits, le pare-feu byte compare les colonnes).
  // CE QU'ILS NE PROUVENT PAS (correction du scellage B-F2 — ma justification initiale était
  // FAUSSE) : le pin EN BITS sur la sortie n'a AUCUN pouvoir discriminant sur l'émission,
  // parce que `canonAt` (wasm.ts) canonicalise TOUTE écriture de colonne — un émetteur qui
  // rendrait un NaN non-canonique verrait sa valeur aplatie au sink de toute façon. La
  // menace décrite (« payload traversant ») est FORCLOSE par canonical-NA, pas par ce pin.
  // On garde les assertions (elles documentent l'invariant de canon, vrai et load-bearing
  // ailleurs), on ne leur fait plus dire ce qu'elles ne font pas.
  const ub = u64(col);
  assert.ok(col[16] !== col[16], 'payload-NaN en x → NaN (le test x≠x attrape TOUT NaN — c\'est CE pin qui porte)');
  assert.equal(ub[16], 0x7ff8000000000000n, 'sortie canonique (invariant canonical-NA au sink — pas un garde de l\'émission)');
  assert.ok(col[17] !== col[17], 'payload-NaN NÉGATIF en y → NaN (signe compris)');
  assert.equal(ub[17], 0x7ff8000000000000n, 'sortie canonique (idem)');
  assert.equal(col[0], D.high[0], '5 > 3 → THEN (high)');
  assert.equal(col[1], D.low[1], '3 > 5 → ELSE (low)');
  assert.equal(col[2], D.low[2], '4 > 4 → ELSE');
  assert.ok(col[3] !== col[3], 'x NaN → NaN');
  assert.ok(col[4] !== col[4], 'y NaN seul → NaN (M-P211-1 rougit ICI)');
  assert.ok(col[5] !== col[5], 'x et y NaN → NaN');
  assert.equal(col[6], D.low[6], '0 > −0 → faux (±0 égaux) → ELSE');
  assert.equal(col[7], D.high[7], '+Inf > 3 → vrai (±Inf N\'EST PAS un trou pour cmp)');
  assert.equal(col[8], D.low[8], '−Inf > 3 → faux');
  assert.equal(col[9], D.low[9], 'Inf > Inf → faux');
});

test('P2.11 — priorité de KLEENE en condition : false-and-na → ELSE, na-and-true → NaN, true-or-na → THEN, na-or-false → NaN — épinglés + parité interp', () => {
  const n = 8;
  const D = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) { D.time[i] = 1700000000 + i * 60; D.high[i] = 1000 + i; D.low[i] = i + 1; }
  //            close>open      volume>500
  const rows = [
    [5, 3, NaN],   // T, na
    [3, 5, NaN],   // F, na
    [NaN, 2, 600], // na, T
    [NaN, 2, 400], // na, F
    [5, 3, 600],   // T, T
    [3, 5, 400],   // F, F
    [5, 3, 400],   // T, F
    [3, 5, 600],   // F, T
  ];
  rows.forEach(([c, o, v], i) => { D.close[i] = c; D.open[i] = o; D.volume[i] = v; });
  const AND = dagOf('plot ((close > open) and (volume > 500)) ? high : low');
  const OR = dagOf('plot ((close > open) or (volume > 500)) ? high : low');
  const outA = attachEmit(AND, emitOK(AND, { capacity: n })).run(D);
  const outO = attachEmit(OR, emitOK(OR, { capacity: n })).run(D);
  assert.ok(outA.ok && outO.ok);
  const a = outA.sinks[0].columns[0], o2 = outO.sinks[0].columns[0];
  assert.ok(a[0] !== a[0], 'AND : true-and-na → na → sortie NaN (M-P211-5 rougit ICI)');
  assert.equal(a[1], D.low[1], 'AND : FALSE-and-na → FAUX (le faux ABSORBE le na) → ELSE — le pivot de Kleene');
  assert.ok(a[2] !== a[2], 'AND : na-and-true → na');
  assert.equal(a[3], D.low[3], 'AND : na-and-FALSE → faux → ELSE');
  assert.equal(a[4], D.high[4], 'AND : T-T → THEN');
  assert.equal(o2[0], D.high[0], 'OR : TRUE-or-na → VRAI (le vrai absorbe) → THEN');
  assert.ok(o2[1] !== o2[1], 'OR : false-or-na → na');
  assert.equal(o2[2], D.high[2], 'OR : na-or-TRUE → vrai → THEN');
  assert.ok(o2[3] !== o2[3], 'OR : na-or-false → na');
  assert.equal(o2[5], D.low[5], 'OR : F-F → ELSE');
  const oA = runDag(AND, D), oO = runDag(OR, D);
  assert.ok(oA.ok && oO.ok);
  assertColsEqual(oA, outA, 'Kleene AND en condition ≡ interp');
  assertColsEqual(oO, outO, 'Kleene OR en condition ≡ interp');
});

test('P2.11 — fusé ≡ décodé (_disableCmpFusion) À L\'OCTET sur corpus conditionnel × hostile/propre — sink et multi-conso : colonne cmp INTACTE', () => {
  const SRCS = [
    'plot (close > open) ? high : low',
    'plot not (close >= open)',
    'plot ((close > open) and (volume > 500)) ? high : low',
    'plot ((close < open) or (volume > 500)) ? high : low',
    'c = close > open\nplot c\nplot c ? high : low\nplot c and (volume > 500)\nplot not c',
    'plot (close cross_up open) ? high : low', // cond NON-cmp : décode générique — les 2 jambes identiques par construction
    'plot ((close > open) ? 1 : 0) + ((volume > 500) ? 10 : 20)',
    'plot nz((close != open) ? high : low, close)',
  ];
  const DATASETS = [['hostile', mkData(520, 0xe001)], ['propre', mkData(520, 0xe002, { clean: true })]];
  for (const src of SRCS) {
    const dag = dagOf(src);
    const a = attachEmit(dag, emitOK(dag, { capacity: 520 }));
    const b = attachEmit(dag, emitOK(dag, { capacity: 520, _disableCmpFusion: true }));
    for (const [nm, D] of DATASETS) {
      const ra = a.run(D), rb = b.run(D);
      assert.ok(ra.ok && rb.ok, `${src.split('\n')[0]} (${nm})`);
      assertColsEqual(rb, ra, `${src.split('\n')[0]} (${nm}) : fusé ≡ décodé`);
      const oracle = runDag(dag, D);
      assert.ok(oracle.ok);
      assertColsEqual(oracle, ra, `${src.split('\n')[0]} (${nm}) : fusé ≡ interp`);
    }
  }
});

test('P2.11 — knob runtime en CONDITION (rsi < input) : setParams ≠ défaut ≡ interp(inputs) à l\'octet', async () => {
  // compileDagWasm RETIRE `mode` de son type (module const — l'input foldé, setParams sans
  // effet) : le chemin runtime passe par compileDagWasmPack, comme les knobs psar.
  const { compileDagWasmPack } = await import('./wasm.ts');
  const dag = dagOf('plot (rsi(close, 14) < input(70, 1..100)) ? high : low');
  const knobId = dag.nodes.find((nd) => nd.o.op === 'input').id;
  const pk = compileDagWasmPack(dag);
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  const D = mkData(300, 0xc01d);
  for (const v of [30, 55, 99]) {
    const combo = new Map([[knobId, v]]);
    pk.mod.setParams(combo);
    const out = pk.mod.run(D);
    const oracle = runDag(dag, D, combo);
    assert.ok(out.ok && oracle.ok, `knob ${v}`);
    assertColsEqual(oracle, out, `cond-knob ${v} : runtime ≡ interp(inputs)`);
  }
});

test('P2.11 — PINS STRUCTURELS (fusedConds) : la fusion a LIEU là où elle doit, et NULLE PART ailleurs — le seul garde de la classe « optimisation silencieusement perdue »', () => {
  // Patron É-U (unrolledScans). Les VALEURS sont identiques fusé/décodé : aucun test de
  // valeur, aucune gate I7, aucun oracle ne peut voir une fusion DÉSARMÉE (garde inversée,
  // pré-scan cassé) — le produit perdrait TOUTE la fusion, en silence et pour toujours
  // (magnitude : INDICATIVE tant que la certification bench #13 n'a pas tourné — scellage
  // B-F4). `fusedConds` épingle QUI POSE ; `fusedReads` (test voisin) épingle QUI LIT :
  // il faut LES DEUX (scellage A-F1), et les VOIES SERVIES les épinglent post-optimiseur.
  const F = (src, opts) => emitOK(dagOf(src), { capacity: 128, ...opts }).fusedConds;
  // (1) les 3 consommateurs-de-vérité fusent leur cmp
  assert.equal(F('plot (close > open) ? high : low'), 1, 'select : cond cmp → FUSÉE');
  assert.equal(F('plot not (close > open)'), 1, 'not : opérande cmp → FUSÉ');
  assert.equal(F('plot ((close > open) and (volume > 500)) ? high : low'), 2, 'logic : les DEUX opérandes cmp fusés (+ le select consomme le logic, pas un cmp)');
  assert.equal(F('plot ((close > open) or (volume > 500)) ? high : low'), 2, 'logic or : idem');
  // (2) MULTI-CONSOMMATEURS : UN SEUL calcul (le « duplicate rawcmp » du catalogue est sans objet)
  assert.equal(F('c = close > open\nplot c\nplot c ? high : low\nplot not c\nplot (c and (volume > 500)) ? close : low'), 2,
    'multi-conso : le cmp partagé fusé UNE fois (+ le cmp volume>500 du and) — jamais dupliqué');
  // (3) NULLE PART ailleurs : un cmp PUREMENT valeur (sink, arithmétique) n'est PAS fusé
  assert.equal(F('plot close > open'), 0, 'cmp pur-sink : AUCUNE fusion (sa colonne 0/1/NaN reste la sortie)');
  assert.equal(F('plot (close > open)[1]'), 0, 'cmp consommé par DÉLAI (par-valeur) : aucune fusion');
  assert.equal(F('plot nz(close > open, 0)'), 0, 'cmp consommé par nz (par-valeur) : aucune fusion');
  // (4) une condition NON-cmp (cross, logic-de-logic) : le décode générique reste, zéro fusion
  assert.equal(F('plot (close cross_up open) ? high : low'), 0, 'cond cross : pas un cmp → décode générique');
  assert.equal(F('a = close > open\nb = volume > 500\nplot ((a and b) or (close > low)) ? high : low'), 3,
    'logic imbriqué : les 3 cmps FEUILLES fusés ; le logic interne (cond du or) reste décodé');
  // (5) le seam TEST-ONLY désarme TOUT (et lui seul — cf. sha-lock des voies servies, wasm.test)
  assert.equal(F('plot (close > open) ? high : low', { _disableCmpFusion: true }), 0, 'kill-switch TEST-ONLY');
  // (6) cmp INVARIANT (2 knobs) : fusé AUSSI (sets au préambule, locals persistantes)
  const dagInv = dagOf('k = input(5, 1..10) < input(8, 1..10)\nplot k ? high : low');
  assert.equal(emitOK(dagInv, { capacity: 128, mode: 'runtime' }).fusedConds, 1, 'cmp bar-invariant : fusé au préambule');
});

test('P2.11 — PINS DE CONSOMMATION (fusedReads) : qui POSE ≠ qui LIT — la moitié du garde qui manquait (purge scellage A-F1)', () => {
  // A-F1 (MEDIUM, relecteur A) : fusedConds observe l'ÉMISSION (le cmp pose ses locals) et
  // JAMAIS la consommation. Un mutant d'UN JETON dans la jambe logic — `fusedCond(node.deps[k])`
  // → `fusedCond(node.id)` — fait retomber le consommateur sur le décode générique : le module
  // GROSSIT de +9..+12 %, les VALEURS ne bougent pas, et fusedConds continue d'annoncer « 2 ».
  // Tout restait vert. fusedReads compte les SITES QUI LISENT — les deux compteurs épinglent
  // les DEUX côtés. Signature de l'optimisation : conds=1 / reads=N sur un cmp multi-consommé.
  const R = (src, opts) => { const e = emitOK(dagOf(src), { capacity: 128, ...opts }); return [e.fusedConds, e.fusedReads]; };
  assert.deepEqual(R('plot (close > open) ? high : low'), [1, 1], 'select : 1 pose, 1 lecture');
  assert.deepEqual(R('plot not (close > open)'), [1, 1], 'not : 1 pose, 1 lecture');
  assert.deepEqual(R('plot ((close > open) and (volume > 500)) ? high : low'), [2, 2], 'logic : 2 posent, 2 lectures (les DEUX opérandes — c\'est CETTE jambe que A-F1 désarmait)');
  assert.deepEqual(R('plot ((close > open) or (volume > 500)) ? high : low'), [2, 2], 'logic or : idem');
  assert.deepEqual(R('a = close > open\nb = volume > 500\nplot ((a and b) or (close > low)) ? high : low'), [3, 3],
    'logic imbriqué : 3 cmps FEUILLES posent, 3 LECTURES — le `and` lit ses 2 opérandes-cmp, le `or` n\'en lit qu\'UN (son autre opérande est le `and` : un logic, pas un cmp ⇒ décodé) ; chaque cmp n\'a ici qu\'UN consommateur-condition');
  // LA signature : UN calcul, PLUSIEURS lectures (le « duplicate rawcmp » du catalogue est sans objet)
  assert.deepEqual(R('c = close > open\nplot c\nplot c ? high : low\nplot not c\nplot (c and (volume > 500)) ? close : low'), [2, 4],
    'multi-conso : 2 posent, 4 LISENT (select + not + les 2 opérandes du and) — calcul UNIQUE, lectures MULTIPLES');
  // forme DÉGÉNÉRÉE (angle vierge du relecteur A) : un logic dont les DEUX opérandes sont le
  // MÊME cmp fusé — 1 POSE, 2 LECTURES depuis UN SEUL nœud consommateur. Les autres pins ne
  // montent à N lectures que via N consommateurs DISTINCTS : cette forme-là manquait.
  assert.deepEqual(R('c = close > open\nplot (c and c) ? high : low'), [1, 2],
    'c and c : UNE pose, DEUX lectures (un seul consommateur, deux opérandes)');
  assert.deepEqual(R('plot close > open'), [0, 0], 'cmp pur-sink : ni pose ni lecture');
  assert.deepEqual(R('plot (close > open) ? high : low', { _disableCmpFusion: true }), [0, 0], 'kill-switch : les deux à zéro');
});

test('P2.11 — PINS DES VOIES SERVIES (post-optimizeDag) : ce que la PRODUCTION émet vraiment — solo, pack ET MERGÉ (purge scellage B-F1 + A-F2)', () => {
  // B-F1 (MEDIUM, relecteur B) : les pins d'émission interrogeaient emitDagWasm en SOLO ; la
  // voie MERGÉE (production §7.1 T2, la seule dont le dag a une autre forme — remap + CSE
  // cross-script) n'avait AUCUN pin, et compileMergedDagWasm JETAIT le champ. Un désarmement
  // propre au mergé passait 100/100 tests + oracle byte-identique.
  // A-F2 (LOW, relecteur A) : les pins mesuraient le dag BRUT, pas le dag SERVI (post-T1).
  // Ici on interroge les VOIES SERVIES elles-mêmes (compileDagWasm / Pack / Merged exposent
  // désormais les compteurs) : c'est le dag réellement émis, optimiseur compris.
  const CAP = 256;
  // (1) SOLO servi
  const c = compileDagWasm(dagOf('plot ((close > open) and (volume > 500)) ? high : low'), { capacity: CAP });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.deepEqual([c.fusedConds, c.fusedReads], [2, 2], 'voie SERVIE solo : 2 posent, 2 lisent');
  // (2) PACK servi (runtime, knobs)
  const pk = compileDagWasmPack(dagOf('plot (rsi(close, 14) < input(70, 1..100)) ? high : low'), { capacity: CAP });
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  assert.deepEqual([pk.fusedConds, pk.fusedReads], [1, 1], 'voie SERVIE pack : cond-knob fusée et LUE');
  // (3) MERGÉ servi — le cas de production : 2 scripts partagent `close > open`, la CSE
  //     cross-script le dédupe en UN cmp fusé dont les consommateurs vivent dans DEUX tranches
  const mg = compileMergedDagWasm([
    dagOf('plot (close > open) ? high : low'),
    dagOf('plot ema(close, 20)'),
    dagOf('plot ((close > open) or (volume > 500)) ? high : low'),
  ], { capacity: CAP });
  assert.ok(mg.ok, mg.ok ? '' : mg.error);
  assert.equal(mg.fusedConds, 2, 'MERGÉ : le cmp partagé (CSE) posé UNE fois + le cmp volume>500');
  assert.equal(mg.fusedReads, 3, 'MERGÉ : 3 LECTURES (select du script 0 + les 2 opérandes du or du script 2) — la CSE ne coûte pas une lecture de moins');
  // (4) A-F2 — LA VÉRITÉ SUR `not` : la règle T1 RULE_NOT_CMP réécrit not(cmp(a,b,op)) en
  //     cmp(a,b,¬op) AVANT l'émission. Donc dans TOUT module servi, la branche fusée `not`
  //     est INJOIGNABLE (elle ne vit que sous optLevel 0 : rebuild O0 de provenance, fallback
  //     de panne de l'optimiseur). Le pin brut « not → 1 » certifiait une forme que la prod
  //     n'émet JAMAIS. On épingle les DEUX vérités, sans mentir sur aucune.
  const notRaw = emitOK(dagOf('plot not (close > open)'), { capacity: CAP });
  assert.deepEqual([notRaw.fusedConds, notRaw.fusedReads], [1, 1], 'dag BRUT (optLevel 0 : provenance/fallback) : la branche `not` fusée EXISTE et est LUE');
  const notServed = compileDagWasm(dagOf('plot not (close > open)'), { capacity: CAP });
  assert.ok(notServed.ok, notServed.ok ? '' : notServed.error);
  assert.deepEqual([notServed.fusedConds, notServed.fusedReads], [0, 0],
    'dag SERVI (T1 : not(cmp) → cmp(¬op)) : plus AUCUN not — le cmp devient un SINK pur, donc zéro fusion. La branche `not` fusée est production-morte (A-F2), et c\'est le pin qui le DIT');
});

test('É-U + P2.11 — PINS DU DÉROULÉ sur les VOIES SERVIES (dont le MERGÉ) : la MÊME classe que B-F1, sur la tranche SCELLÉE Slice U', () => {
  // TROUVÉ EN GÉNÉRALISANT B-F1 : les pins d'É-U interrogent tous emitDagWasm SOLO, et
  // compileDagWasm/Pack/Merged NE VOYAIENT PAS unrolledScans. Mutant PROUVÉ : désarmer le
  // déroulé sur la SEULE voie mergée (clé : `opts.maxNodes !== undefined` — le mergé est le
  // seul appelant à passer la borne globale) laisse VERTS les pins d'É-U, les valeurs
  // mergées, le scheduler, le sha-lock, l'ancrage ET l'oracle 663 — le produit perd −39 %
  // sur la voie de PRODUCTION, en silence, pour toujours. Ces pins sont ce garde.
  const CAP = 256;
  const solo = compileDagWasm(dagOf('plot wma(close, 14)'), { capacity: CAP });
  assert.ok(solo.ok, solo.ok ? '' : solo.error);
  assert.equal(solo.unrolledScans, 1, 'voie SERVIE solo : le scan const-p est DÉROULÉ');
  const pk = compileDagWasmPack(dagOf('plot wma(close, 14)'), { capacity: CAP });
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  assert.equal(pk.unrolledScans, 1, 'voie SERVIE pack (runtime) : période LITTÉRALE ⇒ const ⇒ déroulée');
  const mg = compileMergedDagWasm([dagOf('plot wma(close, 14)'), dagOf('plot cci(close, 20)')], { capacity: CAP });
  assert.ok(mg.ok, mg.ok ? '' : mg.error);
  assert.equal(mg.unrolledScans, 2, 'voie SERVIE MERGÉE (production) : les 2 scans const-p déroulés — le garde qui manquait');
});

test('P2.11 + É-U — les compteurs décrivent le module RÉELLEMENT SERVI (y compris sur le FALLBACK de l\'optimiseur)', () => {
  // « Quelle tentative les compteurs décrivent-ils ? » — la question que B-F1/A-F2 posent en
  // creux. Réponse épinglée ici sur le cas où O0 et T1 DIVERGENT : `not(cmp)`.
  //   T1 (servi normal) : RULE_NOT_CMP réécrit not(cmp) → cmp(¬op) ⇒ le cmp devient un sink
  //                       pur ⇒ [0, 0].
  //   O0 (servi en FALLBACK, quand la gate rejette l'optimisé) : le `not` survit ⇒ [1, 1].
  // Une règle MENTEUSE force le fallback §7.1 (le module servi est alors l'O0 + optDiag). Si
  // les compteurs décrivaient la tentative REJETÉE, on lirait [0,0] ici : le pin le verrait.
  const LIAR = {
    name: 'liar', why: 'témoin de fallback (gate rejette ⇒ O0 servi)',
    rewrite(v, b) {
      if (v.node.o.op !== 'bin' || v.node.o.o !== '*') return null;
      const r = b.nodeAt(v.deps[1]);
      return r.o.op === 'const' && r.o.v === 2 ? b.cst(42, { from: 0, to: 0 }) : null;
    },
  };
  const SRC = 'plot close * 2\nplot not (close > open)';
  const normal = compileDagWasm(dagOf(SRC), { capacity: 256 });
  assert.ok(normal.ok, normal.ok ? '' : normal.error);
  assert.equal(normal.optDiag, undefined, 'nominal : aucun fallback');
  assert.deepEqual([normal.fusedConds, normal.fusedReads], [0, 0], 'servi T1 : le not est réécrit ⇒ zéro fusion');
  const fb = compileDagWasm(dagOf(SRC), { capacity: 256, _optRules: [LIAR, ...T1_RULES] });
  assert.ok(fb.ok, fb.ok ? '' : fb.error);
  assert.match(fb.optDiag ?? '', /optimiseur écarté/, 'la règle menteuse force le FALLBACK O0 (gate §7.1)');
  assert.deepEqual([fb.fusedConds, fb.fusedReads], [1, 1],
    'FALLBACK solo : les compteurs sont ceux du module RÉELLEMENT SERVI (l\'O0, où le `not` survit) — jamais ceux de la tentative REJETÉE');
  // A-F2 (scellage round 1/3) : ce pin ne couvrait QU'UNE voie servie sur 3. Un mutant qui rend
  // les compteurs de la tentative REJETÉE dans le fallback du PACK ou du MERGÉ SURVIVAIT à la
  // suite entière (105 tests verts). Les 3 voies sont désormais épinglées — même témoin.
  const fbP = compileDagWasmPack(dagOf(SRC), { capacity: 256, _optRules: [LIAR, ...T1_RULES] });
  assert.ok(fbP.ok, fbP.ok ? '' : fbP.error);
  assert.match(fbP.optDiag ?? '', /optimiseur écarté/, 'PACK : fallback O0 forcé');
  assert.deepEqual([fbP.fusedConds, fbP.fusedReads], [1, 1], 'FALLBACK pack : compteurs du module SERVI (l\'O0)');
  const fbM = compileMergedDagWasm([dagOf(SRC)], { capacity: 256, _optRules: [LIAR, ...T1_RULES] });
  assert.ok(fbM.ok, fbM.ok ? '' : fbM.error);
  assert.match(fbM.optDiag ?? '', /optimiseur écarté/, 'MERGÉ : fallback O0 forcé');
  assert.deepEqual([fbM.fusedConds, fbM.fusedReads], [1, 1], 'FALLBACK mergé (la voie de PRODUCTION) : compteurs du module SERVI (l\'O0)');
});

test('P2.11 — COUTURES sur du FUSÉ (durcissement scellage) : snapshot/restore mid-walk ≡ ininterrompu ≡ interp ; fenêtre post-warmupRange ≡ run — à l\'octet', () => {
  // Coutures jamais committées sur du code fusé (sondes de revue A passe-1/2 seulement) :
  // (1) snapshot/restore — les locals i32 condNa/condRaw sont HORS de la région d'état
  //     snapshotée : restore + advance doit les RE-DÉRIVER (preuve d'architecture de la
  //     passe 2 → garde CI) ; (2) warmupRange — le nourrisseur batch (#12d) passe par le
  //     MÊME step fusé : colonnes ≡ run. Données HOSTILES (trous NaN) — les branches na
  //     des consommateurs fusés tirent à travers les deux coutures.
  const n = 160;
  const D = mkData(n, 0x5ea3);
  const bar = (i) => ({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const SRCS = [
    'c = close > open\nplot c\nplot c ? high : low\nplot (c and (volume > 500)) ? close : low',
    'plot (not (close <= open)) ? high : low',
  ];
  for (const src of SRCS) {
    const dag = dagOf(src);
    const oracle = runDag(dag, D);
    assert.ok(oracle.ok);
    // (1) snapshot mid-walk → poursuivre (direct) → restore → rejouer la queue (resumed)
    const mod = attachEmit(dag, emitOK(dag, { capacity: n }));
    mod.reset();
    for (let i = 0; i < 60; i++) mod.advance(bar(i));
    const snap = mod.snapshot();
    for (let i = 60; i < n; i++) mod.advance(bar(i));
    const direct = { ok: true, sinks: mod.sinkColumns() };
    for (const sk of direct.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige `direct` (VUES) avant restore+advance (resumed) qui ré-écrivent la mémoire
    assertColsEqual(oracle, direct, `${src.split('\n')[0]} : advance ininterrompu ≡ interp`);
    mod.restore(snap);
    for (let i = 60; i < n; i++) mod.advance(bar(i));
    const resumed = { ok: true, sinks: mod.sinkColumns() };
    assertColsEqual(direct, resumed, `${src.split('\n')[0]} : restore + rejouer la queue ≡ ininterrompu (condNa/condRaw RE-DÉRIVÉES)`);
    // (2) warmupRange = NOURRISSEUR D'ÉTAT (il ne publie pas les sinks — constaté :
    //     colonnes à zéro fusion ON et OFF) : le contrat produit est cold-feed du
    //     PRÉFIXE puis fenêtre live (patron M5/É6). warmupRange(D[0..100)) →
    //     beginWindow → advance(100..n) : la FENÊTRE ≡ run complet sur [100, n).
    const PRE = 100;
    const Dpre = { time: D.time.subarray(0, PRE), open: D.open.subarray(0, PRE), high: D.high.subarray(0, PRE), low: D.low.subarray(0, PRE), close: D.close.subarray(0, PRE), volume: D.volume.subarray(0, PRE) };
    const mWr = attachEmit(dag, emitOK(dag, { capacity: n }));
    mWr.reset();
    assert.ok(mWr.warmupRange(Dpre), 'warmupRange(préfixe) ok');
    assert.equal(mWr.bars(), PRE, 'état avancé de PRE barres');
    mWr.beginWindow();
    for (let i = PRE; i < n; i++) mWr.advance(bar(i));
    const win = mWr.sinkColumns();
    const viaRun = attachEmit(dag, emitOK(dag, { capacity: n })).run(D);
    assert.ok(viaRun.ok);
    for (let s = 0; s < viaRun.sinks.length; s++) {
      for (let cix = 0; cix < viaRun.sinks[s].columns.length; cix++) {
        const a = u64(viaRun.sinks[s].columns[cix]), b = u64(win[s].columns[cix]);
        for (let j = 0; j < n - PRE; j++) {
          if (a[PRE + j] !== b[j]) assert.fail(`${src.split('\n')[0]} : fenêtre post-warmupRange ≠ run — sink ${s} col ${cix} barre ${PRE + j} (${a[PRE + j].toString(16)} ≠ ${b[j].toString(16)})`);
        }
      }
    }
  }
});

test('P2.11 — LIVE/ADVANCE sur du FUSÉ + cmp INVARIANT sous sweep (purge revue A-F1/A-F2) : advance ≡ batch ≡ interp à l\'octet', async () => {
  // A-F1 (MEDIUM) : AUCUN test n'exerçait la couture advance (préambule invariantStmts
  // re-joué + boucle) sur du code FUSÉ — le régresseur manquant de la leçon « slot
  // recyclé ». A-F2 (LOW) : cmp INVARIANT (2 deps knob) — condNa/condRaw traversent la
  // frontière préambule↔boucle. Correction jamais cassée (sondes de revue) ; CECI = la garde.
  const D = mkCaseTable();
  const n = D.close.length;
  const bar = (i) => ({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const SRCS = [
    'plot (close > open) ? high : low',
    'plot not (close <= open)',
    'c = close > open\nplot c\nplot (c and (volume > 500)) ? high : low',
    'plot ((close < open) or (volume > 500)) ? high : low',
  ];
  for (const src of SRCS) {
    const dag = dagOf(src);
    const mod = attachEmit(dag, emitOK(dag, { capacity: n }));
    mod.reset();
    for (let i = 0; i < n; i++) mod.advance(bar(i));
    const live = { ok: true, sinks: mod.sinkColumns() };
    const batch = attachEmit(dag, emitOK(dag, { capacity: n })).run(D);
    const oracle = runDag(dag, D);
    assert.ok(batch.ok && oracle.ok, src.split('\n')[0]);
    assertColsEqual(batch, live, `${src.split('\n')[0]} : advance ≡ batch (fusé)`);
    assertColsEqual(oracle, live, `${src.split('\n')[0]} : advance ≡ interp (fusé)`);
  }
  // A-F2 : cmp INVARIANT (knob < knob) en cond des 3 consommateurs + colonne-sink — batch
  // ET advance, sweep setParams (direction, égalité, bornes du domaine)
  const { compileDagWasmPack } = await import('./wasm.ts');
  const dagInv = dagOf('k = input(5, 1..10) < input(8, 1..10)\nplot k\nplot k ? high : low\nplot not k\nplot (k and (volume > 500)) ? close : low');
  const ids = dagInv.nodes.filter((nd) => nd.o.op === 'input').map((nd) => nd.id);
  assert.equal(ids.length, 2, '2 knobs distincts');
  const pk = compileDagWasmPack(dagInv);
  assert.ok(pk.ok, pk.ok ? '' : pk.error);
  for (const [va, vb] of [[5, 8], [8, 5], [5, 5], [1, 10], [10, 1]]) {
    const combo = new Map([[ids[0], va], [ids[1], vb]]);
    pk.mod.setParams(combo);
    const batch = pk.mod.run(D);
    const oracle = runDag(dagInv, D, combo);
    assert.ok(batch.ok && oracle.ok, `combo ${va}/${vb}`);
    assertColsEqual(oracle, batch, `cmp invariant ${va}<${vb} : batch ≡ interp(inputs)`);
    for (const sk of batch.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige le batch (VUES) avant reset+advance qui ré-écrivent la mémoire
    pk.mod.reset();
    for (let i = 0; i < n; i++) pk.mod.advance(bar(i));
    assertColsEqual(batch, { ok: true, sinks: pk.mod.sinkColumns() }, `cmp invariant ${va}<${vb} : advance ≡ batch (préambule re-joué)`);
  }
});

test('R7-F2 — chainCell INERTE aux DEUX entrées : snapshot(run) ≡ snapshot(advance) à l\'octet quand la barrière de chaîne arme', () => {
  // 70 binds bar-dépendants (profondeur > CHAIN_SPILL_DEPTH=64) — la barrière R6 tire dans
  // le corps de pas PARTAGÉ ; sans le re-zéro d'épilogue de stepRange (fix R7-F2), run()
  // laissait le dernier spill SALE dans chainCell quand advance() laissait 0 : snapshots
  // divergents pour la MÊME séquence logique de barres (la parité memcmp run ≡ advance des
  // verrous L4/L5 — le témoin P2.4/M-RV2 n'armait jamais la barrière, gate-gap du round).
  // Mutant M-RUN-DIRTY (re-zéro d'épilogue retiré au miroir) : l'égalité de blobs rougit.
  let src = 'a0 = close + close\n';
  for (let i = 1; i < 70; i++) src += `a${i} = a${i - 1} + close * 1.0001\n`;
  src += 'plot a69';
  const D = mkData(16, 0xf2f2);
  const dag = dagOf(src);
  const rt = emitOK(dag);
  const A = attachEmit(dag, rt);
  assert.ok(A.run(D).ok);
  const sRun = A.snapshot();
  const B = attachEmit(dag, rt);
  for (let i = 0; i < 16; i++) B.advance({ time: D.time[i], open: D.open[i], high: D.high[i], low: D.low[i], close: D.close[i], volume: D.volume[i] });
  const sAdv = B.snapshot();
  assert.deepEqual(u64(sRun), u64(sAdv), 'snapshot(run) ≡ snapshot(advance) à l\'octet (chainCell re-zéroée en épilogue de pas)');
  const cc = 2 + rt.layout.stateBytes / 8 - 1; // chainCell = dernière cellule d'état du blob
  assert.equal(sRun[cc], 0, 'chainCell = 0 après run (contrat INERTE R6 tenu)');
  assert.equal(sAdv[cc], 0, 'chainCell = 0 après advance');
});

test('consigné-3 — warmupRange re-zéroe le scratch (contrat o4b) : blob forgé ≡ jumeau propre au memcmp complet', () => {
  // warmupRange était le SEUL export exécutant le corps sans re-zéro : un blob RESTAURÉ à
  // scratch forgé restait sale (violation de la lettre « tout export return laisse
  // scratch = 0 » — value-inerte, mais le memcmp du contrat cassait sur ce chemin, R8).
  // Témoin M-RV2-style : restore(poison-scratch) + warmupRange ≡ fresh + warmupRange à
  // l'OCTET (zéro-scratch ET value-inertness d'un seul memcmp).
  // Mutant M-WR-NOZERO (épilogue retiré au miroir) : le memcmp rougit sur les cellules scratch.
  const D = mkData(24, 0xc3c3);
  const dag = dagOf('plot ema(close, 3)\nplot sma(close, 5)');
  const rt = emitOK(dag);
  const A = attachEmit(dag, rt);
  const init = A.snapshot(); // état initial (post-instanciation ≡ reset)
  const forged = init.slice();
  const s0 = rt.layout.scratchBase / 8 + 2; // idx snapshot = addr/8 + 2 (formule R9 chainCell)
  const nScratch = rt.layout.stateBytes / 8 - rt.layout.scratchBase / 8; // 6+6K cellules + chainCell
  for (let i = 0; i < nScratch; i++) forged[s0 + i] = 123.456;
  const B = attachEmit(dag, rt);
  B.restore(forged); // void — throw contrôlé si blob invalide
  assert.ok(B.warmupRange(D), 'warmupRange sur blob forgé');
  const after = B.snapshot();
  const C = attachEmit(dag, rt);
  assert.ok(C.warmupRange(D), 'warmupRange témoin propre');
  const oracle = C.snapshot();
  assert.deepEqual(u64(after), u64(oracle), 'blob-forgé ≡ jumeau propre à l\'octet (scratch 0 + valeurs inertes)');
  for (let i = 0; i < nScratch; i++) assert.equal(after[s0 + i], 0, `scratch[${i}] = 0 au return (o4b)`);
});
