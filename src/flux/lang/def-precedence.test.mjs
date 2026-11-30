// src/flux/lang/def-precedence.test.mjs — précédence des `def` utilisateur à l'appel NU
// (docs/PLAN-def-precedence.md D1-D13). Harnais = collections-map-set.test.mjs (3 moteurs
// byte-identiques u64). La règle : un def homonyme d'un builtin-FONCTION gagne à l'appel
// nu ET à l'UFCS générique, aux DEUX étages (infer ≡ lowering). Exceptions FERMÉES :
// formes kernel D2 (KERNEL_FORM_NAMES), mots-clés D3 (nz/toUnit/series/input), count-1-arg
// D4 (occupation vec, témoin SCEAU-CAMPAGNE R4), qualifiés-namespace D5, ctors D6, routes
// UFCS container/vec scellées D7.
// Sections : A témoins du bug (divergences exécutées pré-fix) · B matrice ciblée ·
// C énumérations de TOTALITÉ (chaque nom de BUILTIN_SURFACE_NAMES + CANVAS_BUILTINS) ·
// D fuzz seedé jumeaux α-renommés · E sondes de non-régression des sceaux UFCS.
// Run : node --test --experimental-strip-types src/flux/lang/def-precedence.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram, BUILTIN_SURFACE_NAMES, KERNEL_FORM_NAMES } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';
import { CANVAS_BUILTINS } from './canvas.ts';
import { TABLE_VERBS } from './table.ts';

// ── harnais (copie collections-map-set) ─────────────────────────────────────

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { prog, inf, errs: inf.diagnostics.filter((d) => d.severity === 'error') };
}
function inferErrsOf(src) {
  const { errs } = compile(src);
  assert.ok(errs.length > 0, `infer devait rejeter : ${src}`);
  return errs.map((d) => `[${d.code}] ${d.message}`).join(' | ');
}
function dagOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.deepEqual(res.unsupported, [], `lowering : ${src}`);
  assert.ok(res.dag, `dag : ${src}`);
  return res.dag;
}
function unsupOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `dag null attendu : ${src}`);
  return res.unsupported.map((u) => u.what).join(' | ') + ' ' + res.diagnostics.map((d) => d.message).join(' | ');
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColBytes(got, want, what) {
  const ug = u64(got), uw = u64(want);
  assert.equal(ug.length, uw.length, `${what} : longueurs`);
  for (let i = 0; i < ug.length; i++) assert.equal(ug[i], uw[i], `${what} (barre ${i}) : ${got[i]} ≠ ${want[i]}`);
}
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
function mkData(n) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * 1200;
    d.close[i] = 100 + i; d.open[i] = 99 + i; d.high[i] = 102 + i; d.low[i] = 98 + i; d.volume[i] = 10;
  }
  return d;
}

// ── helpers def-precedence ───────────────────────────────────────────────────

/** kinds des plots (entrées `plot:` du summary) — le témoin INFER de la précédence. */
function plotKindsOf(src) {
  const { inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  return inf.summary.filter((s) => s.startsWith('plot:')).map((s) => s.slice('plot:'.length).trim());
}
/** compile SANS assert (phase diagnostic de l'énumération C1/C2). */
function tryCompile(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) return { stage: 'parse', msg: errors.map((e) => e.message).join(' | ') };
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  if (errs.length) return { stage: 'infer', msg: errs.map((d) => `[${d.code}] ${d.message}`).join(' | '), summary: inf.summary };
  return { stage: 'ok', summary: inf.summary, prog, inf };
}
/** run3 + assert que CHAQUE sink vaut la colonne attendue (oracle ABSOLU). */
function runExpect(src, data, expectPerSink, what) {
  const r = run3(dagOf(src), data, what);
  assert.equal(r.sinks.length, expectPerSink.length, `${what} : nb de sinks`);
  for (let s = 0; s < expectPerSink.length; s++) {
    for (let b = 0; b < data.close.length; b++) {
      const want = expectPerSink[s][b];
      const got = r.sinks[s].columns[0][b];
      if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `${what} sink ${s} barre ${b} : na attendu, reçu ${got}`);
      else assert.equal(got, want, `${what} sink ${s} barre ${b}`);
    }
  }
  return r;
}
/** jumeaux α-renommés : byte-id sink-à-sink entre 2 programmes (oracle du fuzz D). */
function assertTwinBytes(rA, rB, what) {
  assert.equal(rA.sinks.length, rB.sinks.length, `${what} : nb de sinks`);
  for (let s = 0; s < rA.sinks.length; s++) {
    assert.equal(rA.sinks[s].columns.length, rB.sinks[s].columns.length, `${what} sink ${s} : nb colonnes`);
    for (let col = 0; col < rA.sinks[s].columns.length; col++) {
      assertColBytes(rA.sinks[s].columns[col], rB.sinks[s].columns[col], `${what} sink ${s} col ${col} (A≡jumeau)`);
    }
  }
}
const N = 6;
const DATA = mkData(N);
const CLOSE = Array.from({ length: N }, (_, i) => 100 + i);
const closePlus = (k) => CLOSE.map((c) => c + k);

// ═══ A — les 4 témoins du bug (divergences infer↔lowering EXÉCUTÉES pré-fix) ═══

test('A1 [le bug] def count(a,b) + appel nu 2-args : le DEF aux 2 étages (pré-fix : infer osc(0,10) / dag close — présentation & échelle fausses en aval)', () => {
  const src = 'def count(a, b) = a\nplot count(close, 10)';
  assert.deepEqual(plotKindsOf(src), ['price'], 'infer type le DEF (price), plus le builtin ta.count (osc)');
  runExpect(src, DATA, [CLOSE], 'A1-count');
  // même chose quand l'argument est un SIGNAL (la forme exacte de la repro d'origine)
  const src2 = 'def count(a, b) = close\nplot count(close > 100, 10)';
  assert.deepEqual(plotKindsOf(src2), ['price']);
  runExpect(src2, DATA, [CLOSE], 'A1-count-signal');
});

test('A2 [classe] def barssince(a) + appel nu : le DEF aux 2 étages (pré-fix : infer barspan / dag close — barssince ∉ KERNELS, le dag inlinait déjà le def)', () => {
  const src = 'def barssince(a) = close\nplot barssince(close > 0)';
  assert.deepEqual(plotKindsOf(src), ['price'], 'plus jamais barspan');
  runExpect(src, DATA, [CLOSE], 'A2-barssince');
});

test('A3 [classe, sens inverse] def has(a,b) + appel NU avec receveur container : le DEF aux 2 étages (pré-fix : infer price/def MAIS dag route container → valeur 1)', () => {
  const src = 'def has(a, b) = close\nm = Map.empty(2).insert(1, 7)\nplot has(m, 1)';
  assert.deepEqual(plotKindsOf(src), ['price']);
  runExpect(src, DATA, [CLOSE], 'A3-has-def-nu');
});

test('A4 [classe, sens inverse] def min/abs + appel nu : le DEF aux 2 étages (pré-fix : infer def MAIS dag routait TOP_MATH → open / abs(-1))', () => {
  const src = 'def min(a, b) = close + 9\nplot min(close, open)\ndef abs(a) = close + 9\nplot abs(0 - 1)';
  assert.deepEqual(plotKindsOf(src), ['price', 'price']);
  runExpect(src, DATA, [closePlus(9), closePlus(9)], 'A4-min-abs');
});

// ═══ B — matrice ciblée ═══

test('B1 kernels ta.* (sma/ema/rsi) : def homonyme = le DEF, nu ET UFCS (pré-fix : builtin-wins silencieux aux 2 étages — KERNELS avant defs au dag)', () => {
  const src = [
    'def sma(a, b) = a + 1', 'plot sma(close, 3)', 'plot close.sma(3)',
    'def ema(a, b) = a + 2', 'plot ema(close, 3)', 'plot close.ema(3)',
    'def rsi(a, b) = a + 3', 'plot rsi(close, 14)', 'plot close.rsi(14)',
  ].join('\n');
  assert.deepEqual(plotKindsOf(src), ['price', 'price', 'price', 'price', 'price', 'price']);
  runExpect(src, DATA, [closePlus(1), closePlus(1), closePlus(2), closePlus(2), closePlus(3), closePlus(3)], 'B1-kernels');
});

test('B2 compositions du dag (returns/roc/dema — interceptées par NOM avant l\'ancien def-inline) : def homonyme = le DEF', () => {
  const src = [
    'def returns(a) = a + 5', 'plot returns(close)',
    'def roc(a, b) = a + 6', 'plot roc(close, 2)',
    'def dema(a, b) = a + 7', 'plot dema(close, 2)',
  ].join('\n');
  assert.deepEqual(plotKindsOf(src), ['price', 'price', 'price']);
  runExpect(src, DATA, [closePlus(5), closePlus(6), closePlus(7)], 'B2-compos');
});

test('B3 D10 : is_na/is_some + toFloat/toDecimal nus (interceptions dag gardées par defs) : def homonyme = le DEF ; decimal.* QUALIFIÉ intact', () => {
  const src = [
    'def is_na(a) = a + 1', 'plot is_na(close)',
    'def is_some(a) = a + 2', 'plot is_some(close)',
    'def toFloat(a) = a + 3', 'plot toFloat(close)',
    'def toDecimal(a, b) = a + 4', 'plot toDecimal(close, 2)',
  ].join('\n');
  assert.deepEqual(plotKindsOf(src), ['price', 'price', 'price', 'price']);
  runExpect(src, DATA, [closePlus(1), closePlus(2), closePlus(3), closePlus(4)], 'B3-d10');
  // decimal.round/div qualifiés restent NAMESPACE même sous def round/div (D5)
  const q = 'def round(a, b) = close\ndef div(a, b, c) = close\nplot toFloat(decimal.round(toDecimal(1.256, 3), 2)) + toFloat(decimal.div(toDecimal(1.00, 2), toDecimal(4.00, 2), 2))';
  runExpect(q, DATA, [CLOSE.map(() => 1.26 + 0.25)], 'B3-decimal-qual');
});

test('B4 D9 : couleurs (rgb/hex/mix/fade) + clamp/str/norm nus : def homonyme = le DEF (pré-fix rgb typait color → ErrPlot)', () => {
  const src = [
    'def rgb(a, b, c) = a + b + c + close', 'plot rgb(1, 2, 3)',
    'def hex(a) = a + close', 'plot hex(4)',
    'def mix(a, b, c) = a + b + c + close', 'plot mix(1, 2, 3)',
    'def clamp(a, b, c) = a + close', 'plot clamp(7, 0, 1)',
    'def str(a) = a + close', 'plot str(8)',
    'def norm(a) = a + close', 'plot norm(9)',
  ].join('\n');
  assert.deepEqual(plotKindsOf(src), ['price', 'price', 'price', 'price', 'price', 'price']);
  runExpect(src, DATA, [closePlus(6), closePlus(4), closePlus(6), closePlus(7), closePlus(8), closePlus(9)], 'B4-colors-math');
});

test('B5 D5 : les QUALIFIÉS ne cèdent jamais au def homonyme du champ — math.sqrt/math.abs/vec.mask byte-id avec et sans def ; stat.* série reste hors tranche (jamais le def)', () => {
  const dataW = mkData(N);
  const withDef = 'def sqrt(a) = close\ndef abs(a) = close\ndef mask(a, b) = close\nplot math.sqrt(4) + math.abs(0 - 3) + vec.mask([10, 20], [1, 0]).count()';
  const noDef = 'plot math.sqrt(4) + math.abs(0 - 3) + vec.mask([10, 20], [1, 0]).count()';
  const rA = run3(dagOf(withDef), dataW, 'B5-with-def');
  const rB = run3(dagOf(noDef), dataW, 'B5-no-def');
  assertTwinBytes(rA, rB, 'B5-qual-ns');
  assert.equal(rA.sinks[0].columns[0][0], 2 + 3 + 1, 'valeur namespace (2 + 3 + 1)');
  // stat.mean(série) : hors tranche au dag AUJOURD'HUI — l'important : le def homonyme ne
  // VOLE PAS l'appel qualifié (même unsup, pas un inline de close)
  const u1 = unsupOf('plot stat.mean(close, 3)');
  const u2 = unsupOf('def mean(a, b) = close\nplot stat.mean(close, 3)');
  assert.match(u1, /hors tranche/);
  assert.match(u2, /hors tranche/, 'le def mean n\'a pas volé stat.mean (sinon : compile + valeurs close)');
});

test('B6 D5 ctors container qualifiés : Deque.of / Map.empty / Tree.node gardent le CTOR sous def homonyme du champ', () => {
  const src = [
    'def of(a) = close', 'plot Deque.of([1, 2]).count()',
    'def empty(a) = close', 'plot Map.empty(2).insert(1, 5).count()',
    'def node(a) = close', 'plot Tree.node(9).count()',
  ].join('\n');
  const r = run3(dagOf(src), DATA, 'B6-ctors-qual');
  for (let b = 0; b < N; b++) {
    assert.equal(r.sinks[0].columns[0][b], 2, 'Deque.of = ctor (occupation 2)');
    assert.equal(r.sinks[1].columns[0][b], 1, 'Map.empty(...).insert = container (occupation 1)');
    assert.equal(r.sinks[2].columns[0][b], 1, 'Tree.node = ctor (1 nœud)');
  }
});

test('B7 D2 : les 6 FORMES kernel restent forme-wins sous def homonyme — position forme (lambda) ET appel nu ordinaire, aux 2 étages', () => {
  // scan : forme feedback (seed, (prev) -> pas) — def ignoré dans les 2 positions
  const scan = 'def scan(a, b) = a + 50\nplot scan(0, (p) -> p + 1)\nplot scan(1, 2)';
  assert.deepEqual(plotKindsOf(scan), ['lit', 'lit']);
  runExpect(scan, DATA, [CLOSE.map((_, i) => i + 1), CLOSE.map(() => 2)], 'B7-scan');
  // stateful : forme record — usage réel OK, nu mal-formé = l'erreur de la FORME (pas du def)
  const st = 'def stateful(a, b) = a + 50\nst = stateful({x: 0}, (p, bar) -> {x: p.x + bar.volume})\nplot st.x';
  runExpect(st, DATA, [CLOSE.map((_, i) => (i + 1) * 10)], 'B7-stateful');
  assert.match(inferErrsOf('def stateful(a, b) = a\nplot stateful(1, 2)'), /stateful attend un RECORD/, 'l\'erreur de la FORME, jamais le def');
  // fold : lambda OK ; nu sans lambda = l'erreur de la FORME
  const fold = 'def fold(a, b, c) = a + 50\nplot fold([1, 2], 0, (acc, x) -> acc + x)';
  runExpect(fold, DATA, [CLOSE.map(() => 3)], 'B7-fold');
  assert.match(inferErrsOf('def fold(a, b, c) = a\nplot fold([1, 2], 0, 9)'), /attend une lambda/);
  // map : lambda → vec transformé (composé sous fold pour une VALEUR discriminante)
  const map = 'def map(a, b) = a + 50\nplot fold(map([2, 3], (x) -> x * 2), 0, (acc, x) -> acc + x)';
  runExpect(map, DATA, [CLOSE.map(() => 10)], 'B7-map');
  // window : la forme fenêtre (série, cap) — occupation croissante, jamais le def
  const win = 'def window(a, b) = a + 50\nplot window(close, 3).count()';
  runExpect(win, DATA, [CLOSE.map((_, i) => Math.min(i + 1, 3))], 'B7-window');
  // loop : (cap, seed, lambda) OK ; pas-constant aussi (forme) — def jamais consulté
  const loop = 'def loop(a, b, c) = a + 50\nplot loop(3, 1, (x) -> x * 2)\nplot loop(2, 0, 9)';
  runExpect(loop, DATA, [CLOSE.map(() => 8), CLOSE.map(() => 9)], 'B7-loop');
});

test('B8 D3 : mots-clés early (nz / series / toUnit / input) restent builtin-wins sous def homonyme (statu quo 2 étages)', () => {
  // nz : def(a)=volume discriminant — nz(close, 5) = close (jamais na), pas volume
  const nz = 'def nz(a) = volume\nplot nz(na)\nplot nz(close, 5)';
  runExpect(nz, DATA, [CLOSE.map(() => 0), CLOSE], 'B8-nz');
  // series : le RECORD builtin (la projection .close compile — sur volume ça serait ErrField)
  const ser = compile('def series(a) = volume\nplot series("BTC-USD").close');
  assert.deepEqual(ser.errs, [], 'series(...).close compile = le builtin a gagné');
  assert.ok(ser.inf.summary.some((s) => s.includes('price[BTC,USD]')), 'kind du builtin series (price taggé), pas volume');
  // toUnit : l'erreur du BUILTIN (mesure exigée), jamais le def
  assert.match(inferErrsOf('def toUnit(a, b) = close\nplot toUnit(1, 2)'), /toUnit convertit une MESURE/);
  // input : production de GRAMMAIRE (InputExpr) — le knob gagne, le def est inatteignable
  const inp = 'def input(a) = volume\nplot input(5)';
  runExpect(inp, DATA, [CLOSE.map(() => 5)], 'B8-input');
});

test('B9 D4 : count par ARITÉ — 1-arg builtin-wins (occupation, même sous def) ; ≥2-args def-wins ; UFCS vec inchangé (témoin R4)', () => {
  // 1-arg NU : l'erreur du BUILTIN count (arité 2) — identique avec def 1-arg, def 2-args, sans def
  const e1 = inferErrsOf('plot count([1, 2])');
  const e2 = inferErrsOf('def count(a) = a\nplot count([1, 2])');
  const e3 = inferErrsOf('def count(a, b) = a\nplot count([1, 2])');
  for (const e of [e1, e2, e3]) assert.match(e, /« count » attend 2 argument/, 'count nu 1-arg = builtin (D4), def JAMAIS consulté');
  // ≥2-args : le def (les deux étages). D14 : un def d'arité 1 appelé 2-args n'avale
  // PLUS l'extra en silence — c'est l'erreur d'arité du DEF (le pin « extras ignorés »
  // de la campagne initiale est REMPLACÉ par design, PLAN addendum D14).
  const src = 'def count(a, b) = a + b\nplot count(close, 10)';
  assert.deepEqual(plotKindsOf(src), ['price']);
  runExpect(src, DATA, [closePlus(10)], 'B9-count-def2-2args');
  assert.match(inferErrsOf('def count(a) = a + 1\nplot count(close, 10)'), /« count » attend 1 argument\(s\) \(a\) — 2 positionnel\(s\) reçus/, 'D14 : surplus = erreur du DEF, jamais avalé');
  // UFCS receveur VEC : occupation builtin-wins MÊME sous def (SCEAU-CAMPAGNE R4 — pin conservé)
  const r = run3(dagOf('def count(a) = close\nplot [10, 20].count()\nplot [10, na, 30].count()'), DATA, 'B9-ufcs-vec');
  for (let b = 0; b < N; b++) {
    assert.equal(r.sinks[0].columns[0][b], 2, 'v.count() = occupation (builtin-wins R4)');
    assert.equal(r.sinks[1].columns[0][b], 2, 'na sauté par l\'occupation');
  }
});

test('B10 D11 : @clock = TOKEN de grammaire — un def tf n\'affecte JAMAIS la position @ (unsup identique avec/sans def) ; en position VALEUR le def gagne', () => {
  const u1 = unsupOf('plot ema(close, 2) @ tf("1h")');
  const u2 = unsupOf('def tf(a) = close\nplot ema(close, 2) @ tf("1h")');
  assert.match(u1, /clock non-token|clock/i);
  assert.equal(u1, u2, 'position @ : byte-au-même unsup avec et sans def (le def est invisible au token)');
  // position VALEUR : l'appel nu suit la précédence normale (le def gagne — pré-fix : clock → ErrPlot)
  const v = 'def tf(a) = close\nplot tf("1h")\ndef range(a) = a + 3\nplot range(close)';
  assert.deepEqual(plotKindsOf(v), ['price', 'price']);
  runExpect(v, DATA, [CLOSE, closePlus(3)], 'B10-clock-value');
});

test('B11 D6 : un CTOR de variant gagne sur le def homonyme à l\'appel nu (statu quo 2 étages)', () => {
  const src = 'variant V { W(num) | D }\ndef W(a) = close\nplot match W(5) { W(v) -> v; D -> 0 }';
  runExpect(src, DATA, [CLOSE.map(() => 5)], 'B11-ctor-wins');
});

test('B12 D8 : verbes container à l\'appel NU + def homonyme = le DEF (insert/get/remove) ; l\'UFCS container garde container-wins (S0-R3 F6)', () => {
  const src = [
    'def insert(a, b, c) = close + 1', 'm0 = Map.empty(2)', 'plot insert(m0, 1, 2)',
    'def get(a, b) = close + 2', 'm1 = Map.empty(2).insert(1, 7)', 'plot get(m1, 1)',
    'def remove(a, b) = close + 3', 'plot remove(m1, 1)',
    // UFCS : la route container-wins scellée (le def insert N'EST PAS consulté)
    'plot m0.insert(1, 9).get(1)',
  ].join('\n');
  assert.deepEqual(plotKindsOf(src), ['price', 'price', 'price', 'lit']);
  runExpect(src, DATA, [closePlus(1), closePlus(2), closePlus(3), CLOSE.map(() => 9)], 'B12-container');
});

test('B13 D13 : CANVAS_BUILTINS — def homonyme = le DEF en ANALYSE (statu quo defs-first) ; sans def le pare-feu ErrFirewall tient', () => {
  const src = 'def rand(a) = a + close\nplot rand(1)';
  assert.deepEqual(plotKindsOf(src), ['price']);
  runExpect(src, DATA, [closePlus(1)], 'B13-canvas-def');
  assert.match(inferErrsOf('plot rand(1)'), /ErrFirewall/, 'sans def : le pare-feu présentation intact');
});

test('B14 D12 : arité incompatible ⇒ l\'erreur du DEF (« argument manquant ») — JAMAIS le silencieux builtin (pré-fix : sma builtin s\'appliquait sans un mot)', () => {
  assert.match(inferErrsOf('def sma(a, b, c) = a\nplot sma(close, 3)'), /argument manquant « c » de sma/);
  assert.match(inferErrsOf('def highest(a, b, c, d) = a\nplot highest(close, 3)'), /argument manquant « c » de highest/);
  // le def récursif homonyme d'un builtin : ErrTotalRec CLAIR (pré-fix : builtin silencieux)
  assert.match(inferErrsOf('def sma(a, b) = sma(a, b)\nplot sma(close, 3)'), /ErrTotalRec/);
});

test('B15 : defs à DÉFAUTS et args NOMMÉS passent par la précédence def (nu + UFCS)', () => {
  const src = [
    'def sma(a, b = 3) = a + b', 'plot sma(close)', 'plot sma(b: 5, a: close)',
    'def ema(a, b = 2) = a + b', 'plot close.ema()',
  ].join('\n');
  assert.deepEqual(plotKindsOf(src), ['price', 'price', 'price']);
  runExpect(src, DATA, [closePlus(3), closePlus(5), closePlus(2)], 'B15-defaults-labels');
});

test('B16 : redéclaration def homonyme d\'un builtin — le DERNIER def gagne (statu quo defs) ; un def peut composer le builtin d\'un AUTRE nom', () => {
  const src = 'def sma(a, b) = a + 1\ndef sma(a, b) = a + 2\nplot sma(close, 3)';
  runExpect(src, DATA, [closePlus(2)], 'B16-redecl');
  // le builtin reste accessible sous son propre nom depuis un def NON-homonyme
  const src2 = 'def mySum(a, b) = sum(a, b) + 1\nplot mySum(close, 2)';
  const r = run3(dagOf(src2), DATA, 'B16-compose');
  for (let b = 1; b < N; b++) assert.equal(r.sinks[0].columns[0][b], CLOSE[b] + CLOSE[b - 1] + 1, 'sum builtin dans le corps du def');
});

// ═══ C — énumérations de TOTALITÉ ═══

test('C1 TOTALITÉ appel NU : CHAQUE nom de BUILTIN_SURFACE_NAMES cède au def homonyme (oracle absolu close+7) — l\'ensemble des exceptions == KERNEL_FORM_NAMES exactement', () => {
  const stolen = [];
  const defWins = [];
  for (const name of BUILTIN_SURFACE_NAMES) {
    const r = tryCompile(`def ${name}(x, y) = x + y + close\nplot ${name}(3, 4)`);
    const kinds = r.summary ? r.summary.filter((s) => s.startsWith('plot:')).map((s) => s.slice(5).trim()) : [];
    if (r.stage === 'ok' && kinds[0] === 'price') defWins.push(name);
    else stolen.push(name);
  }
  // l'ensemble FERMÉ des noms que le def ne prend pas au nu == les formes D2 PRÉSENTES
  // dans la table BUILTINS (les 4 HO window/fold/map/loop). scan/stateful sont des
  // mots-clés early HORS table (comme nz/series) — épinglé ci-dessous, et leur
  // forme-wins est prouvée par valeurs en B7. Filet anti-dérive pour la SURFACE
  // BUILTINS : une interception par nom neuve sur un de ces noms atterrit ici en
  // rouge ; les familles hors-table (verbes table/vec-std/container) ont leur PROPRE
  // énumération C5 ci-dessous — ensemble les deux couvrent toute la surface nominale.
  const formsInSurface = [...KERNEL_FORM_NAMES].filter((n) => BUILTIN_SURFACE_NAMES.includes(n));
  assert.deepEqual(formsInSurface.sort(), ['fold', 'loop', 'map', 'window'], 'les 4 formes HO vivent dans BUILTINS');
  assert.ok(!BUILTIN_SURFACE_NAMES.includes('scan') && !BUILTIN_SURFACE_NAMES.includes('stateful'),
    'scan/stateful = interceptions early HORS table BUILTINS (si l\'un entre dans la table, l\'énumération doit le revoir)');
  assert.deepEqual(stolen.sort(), formsInSurface.sort(), 'exceptions == formes kernel de la surface, ni plus ni moins');
  // phase VALEURS : chaque def-wins calcule RÉELLEMENT le def aux 3 moteurs (oracle absolu),
  // par paquets de 14 (un def + un plot par nom, sinks alignés sur l'ordre du paquet)
  const want = closePlus(7);
  for (let i = 0; i < defWins.length; i += 14) {
    const chunk = defWins.slice(i, i + 14);
    const src = chunk.map((n) => `def ${n}(x, y) = x + y + close\nplot ${n}(3, 4)`).join('\n');
    const r = run3(dagOf(src), DATA, `C1-chunk${i}`);
    assert.equal(r.sinks.length, chunk.length, `C1-chunk${i} : nb sinks`);
    for (let s = 0; s < chunk.length; s++) {
      for (let b = 0; b < N; b++) {
        assert.equal(r.sinks[s].columns[0][b], want[b], `C1 « ${chunk[s]} » barre ${b} : le DEF (close+7)`);
      }
    }
  }
  assert.ok(defWins.length >= 120, `totalité réelle : ${defWins.length} builtins couverts def-wins`);
});

test('C2 TOTALITÉ UFCS générique : close.N(7) cède au def homonyme pour CHAQUE builtin (mêmes 6 exceptions-formes) — le receveur scalaire retombe sur le dispatch commun', () => {
  const stolen = [];
  const defWins = [];
  for (const name of BUILTIN_SURFACE_NAMES) {
    const r = tryCompile(`def ${name}(x, y) = x + y\nplot close.${name}(7)`);
    const kinds = r.summary ? r.summary.filter((s) => s.startsWith('plot:')).map((s) => s.slice(5).trim()) : [];
    if (r.stage === 'ok' && kinds[0] === 'price') defWins.push(name);
    else stolen.push(name);
  }
  const formsInSurface = [...KERNEL_FORM_NAMES].filter((n) => BUILTIN_SURFACE_NAMES.includes(n));
  assert.deepEqual(stolen.sort(), formsInSurface.sort(), 'UFCS : exceptions == formes kernel de la surface');
  const want = closePlus(7);
  for (let i = 0; i < defWins.length; i += 14) {
    const chunk = defWins.slice(i, i + 14);
    const src = chunk.map((n) => `def ${n}(x, y) = x + y\nplot close.${n}(7)`).join('\n');
    const r = run3(dagOf(src), DATA, `C2-chunk${i}`);
    for (let s = 0; s < chunk.length; s++) {
      for (let b = 0; b < N; b++) {
        assert.equal(r.sinks[s].columns[0][b], want[b], `C2 « ${chunk[s]} » barre ${b} : le DEF (close+7)`);
      }
    }
  }
});

test('C3 TOTALITÉ CANVAS_BUILTINS : def homonyme = le DEF à l\'appel nu en ANALYSE (le nom redevient LIBRE — doctrine back-compat P3), pour CHAQUE générateur', () => {
  const names = Object.keys(CANVAS_BUILTINS).filter((n) => !Object.prototype.hasOwnProperty.call(Object.fromEntries(BUILTIN_SURFACE_NAMES.map((b) => [b, 1])), n));
  const failures = [];
  for (const name of names) {
    const r = tryCompile(`def ${name}(x) = x + close\nplot ${name}(2)`);
    const kinds = r.summary ? r.summary.filter((s) => s.startsWith('plot:')).map((s) => s.slice(5).trim()) : [];
    if (!(r.stage === 'ok' && kinds[0] === 'price')) failures.push(`${name} → ${r.stage}: ${r.msg ?? kinds[0]}`);
  }
  assert.deepEqual(failures, [], 'chaque canvas-builtin cède au def en analyse');
  const want = closePlus(2);
  for (let i = 0; i < names.length; i += 14) {
    const chunk = names.slice(i, i + 14);
    const src = chunk.map((n) => `def ${n}(x) = x + close\nplot ${n}(2)`).join('\n');
    const r = run3(dagOf(src), DATA, `C3-chunk${i}`);
    for (let s = 0; s < chunk.length; s++) {
      for (let b = 0; b < N; b++) {
        assert.equal(r.sinks[s].columns[0][b], want[b], `C3 « ${chunk[s]} » barre ${b}`);
      }
    }
  }
  assert.ok(names.length >= 5, `canvas couverts : ${names.length}`);
});

test('C5 TOTALITÉ verbes hors-table-BUILTINS : TABLE_VERBS ∪ VEC_STD ∪ CONTAINER_VERBS cèdent TOUS au def homonyme à l\'appel nu (les gardes defs du dag sont vivantes, revue 1 M-D6/M-D7)', async () => {
  // VEC_STD / CONTAINER_VERBS sont des consts LOCALES de dag.ts (pas d'export test-only) :
  // extraites du SOURCE — zéro liste morte qui dérive ; si le littéral bouge de forme, les
  // sentinelles ci-dessous rougissent BRUYAMMENT et ce parseur se met à jour.
  const { readFileSync } = await import('node:fs');
  const dagSrc = readFileSync(new URL('./dag.ts', import.meta.url), 'utf8');
  const setOf = (constName) => {
    const m = dagSrc.match(new RegExp(`const ${constName} = new Set\\(\\[([\\s\\S]*?)\\]\\)`));
    assert.ok(m, `littéral ${constName} introuvable dans dag.ts (le parseur du test doit suivre)`);
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };
  const vecStd = setOf('VEC_STD');
  const containerVerbs = setOf('CONTAINER_VERBS');
  assert.ok(vecStd.includes('mask') && vecStd.includes('toSet'), 'sentinelles VEC_STD lues');
  assert.ok(containerVerbs.includes('pushFront') && containerVerbs.includes('toVec'), 'sentinelles CONTAINER_VERBS lues');
  assert.ok(TABLE_VERBS.has('rows') && TABLE_VERBS.has('derive'), 'sentinelles TABLE_VERBS');
  const union = [...new Set([...TABLE_VERBS, ...vecStd, ...containerVerbs])]
    .filter((n) => !KERNEL_FORM_NAMES.has(n)); // formes D2 : forme-wins, testées B7/C1
  const stolen = [];
  const defWins = [];
  for (const name of union) {
    const r = tryCompile(`def ${name}(x, y) = x + y + close\nplot ${name}(3, 4)`);
    const kinds = r.summary ? r.summary.filter((s) => s.startsWith('plot:')).map((s) => s.slice(5).trim()) : [];
    if (r.stage === 'ok' && kinds[0] === 'price') defWins.push(name);
    else stolen.push(`${name} → ${r.stage}: ${r.msg ?? kinds[0]}`);
  }
  assert.deepEqual(stolen, [], 'AUCUNE exception hors-formes : chaque verbe cède au def au nu');
  const want = closePlus(7);
  for (let i = 0; i < defWins.length; i += 14) {
    const chunk = defWins.slice(i, i + 14);
    const src = chunk.map((n) => `def ${n}(x, y) = x + y + close\nplot ${n}(3, 4)`).join('\n');
    const r = run3(dagOf(src), DATA, `C5-chunk${i}`);
    assert.equal(r.sinks.length, chunk.length, `C5-chunk${i} : nb sinks`);
    for (let s = 0; s < chunk.length; s++) {
      for (let b = 0; b < N; b++) {
        assert.equal(r.sinks[s].columns[0][b], want[b], `C5 « ${chunk[s]} » barre ${b} : le DEF (close+7)`);
      }
    }
  }
  assert.ok(defWins.length >= 55, `totalité verbes : ${defWins.length} noms couverts def-wins`);
});

// ═══ D — fuzz seedé : jumeaux α-renommés (l'oracle = le renommage du def) ═══

test('D fuzz (seed fixe, 24 programmes) : defs homonymes aléatoires, appels nus + UFCS + imbriqués — byte-identique au jumeau α-renommé sur les 3 moteurs', () => {
  // LCG déterministe (zéro flakiness — seed épinglé)
  let s = 0xC0FFEE;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const POOL = ['sma', 'ema', 'wma', 'hma', 'rsi', 'sum', 'avg', 'highest', 'lowest', 'change',
    'cum', 'barssince', 'rising', 'falling', 'stdev', 'atr', 'obv', 'typical', 'streak',
    'roc', 'returns', 'min', 'max', 'abs', 'is_na', 'is_some', 'str', 'norm', 'count', 'cci', 'trix', 'mfi'];
  const SRC = ['close', 'open', 'high', 'low', 'volume'];
  const expr = (params, depth) => {
    const leaf = () => (rnd() < 0.5 && params.length ? pick(params) : (rnd() < 0.6 ? pick(SRC) : String(1 + Math.floor(rnd() * 9))));
    if (depth <= 0) return leaf();
    const op = pick(['+', '-', '*', 'nz']);
    if (op === 'nz') return `nz(${expr(params, depth - 1)}, ${expr(params, depth - 1)})`;
    return `(${expr(params, depth - 1)} ${op} ${expr(params, depth - 1)})`;
  };
  const data = mkData(8);
  for (let p = 0; p < 24; p++) {
    const k = 2 + Math.floor(rnd() * 3);
    const chosen = [];
    while (chosen.length < k) { const n = pick(POOL); if (!chosen.includes(n)) chosen.push(n); }
    const defs = chosen.map((n) => {
      let arity = 1 + Math.floor(rnd() * 3);
      if (n === 'count') arity = Math.max(2, arity); // D4 : count nu 1-arg = builtin, hors fuzz
      const params = Array.from({ length: arity }, (_, i) => `p${i}`);
      return { n, arity, params, body: expr(params, 2) };
    });
    const argFor = () => (rnd() < 0.7 ? pick(SRC) : String(1 + Math.floor(rnd() * 9)));
    const uses = [];
    const nUses = 2 + Math.floor(rnd() * 3);
    for (let u = 0; u < nUses; u++) {
      const d = pick(defs);
      const args = Array.from({ length: d.arity }, argFor);
      // imbrication : un argument peut être l'appel d'un AUTRE def du programme (depth 1)
      if (rnd() < 0.4 && defs.length > 1) {
        const inner = pick(defs.filter((x) => x !== d));
        args[Math.floor(rnd() * args.length)] = `NAME_${inner.n}(${Array.from({ length: inner.arity }, argFor).join(', ')})`;
      }
      if (rnd() < 0.4 && d.arity >= 1) {
        uses.push(`plot close.NAME_${d.n}(${args.slice(1).join(', ')})`); // UFCS : receveur scalaire
      } else {
        uses.push(`plot NAME_${d.n}(${args.join(', ')})`);
      }
    }
    const mk = (rename) => [
      ...defs.map((d) => `def ${rename(d.n)}(${d.params.join(', ')}) = ${d.body}`),
      ...uses.map((u) => u.replace(/NAME_(\w+)/g, (_, n) => rename(n))),
    ].join('\n');
    const srcA = mk((n) => n); // les noms OMBRENT les builtins
    const srcB = mk((n) => `q${n}`); // jumeau α-renommé : aucun ombrage
    for (const d of defs) assert.ok(!BUILTIN_SURFACE_NAMES.includes(`q${d.n}`), `q${d.n} ne collisionne aucun builtin`);
    const cA = compile(srcA);
    const cB = compile(srcB);
    // diagnostics comparés SANS positions (les noms q-préfixés décalent from/to) et avec
    // les noms dé-jumelés dans le message (« de qatr » → « de atr »)
    const dq = (m) => defs.reduce((acc, d) => acc.split(`q${d.n}`).join(d.n), m);
    const norm = (errs) => errs.map((e) => ({ code: e.code, message: dq(e.message) }));
    assert.deepEqual(norm(cA.errs), norm(cB.errs), `fuzz#${p} : mêmes diagnostics (souvent aucun) — ${srcA.replace(/\n/g, ' ⏎ ')}`);
    if (cA.errs.length > 0) continue; // les deux rejettent PAREIL (déjà assert) — pas de dag
    assert.deepEqual(
      cA.inf.summary.filter((x) => x.startsWith('plot:')),
      cB.inf.summary.filter((x) => x.startsWith('plot:')),
      `fuzz#${p} : kinds des plots identiques au jumeau`,
    );
    const rA = run3(dagOf(srcA), data, `fuzz#${p}-A`);
    const rB = run3(dagOf(srcB), data, `fuzz#${p}-B`);
    assertTwinBytes(rA, rB, `fuzz#${p} (ombrage ≡ jumeau renommé) — ${srcA.replace(/\n/g, ' ⏎ ')}`);
  }
});

// ═══ G — D14 : arité STRICTE des defs (aucun argument silencieusement avalé) ═══

/** lowerToDag FORCÉ malgré des erreurs infer (contrat outillage : « lowerToDag rend le
 *  dag malgré l'erreur », limits.ts) — pour tester les ceintures/miroirs D14-D15 du dag. */
function forcedUnsupOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `dag null attendu (forcé) : ${src}`);
  return res.unsupported.map((u) => u.what).join(' | ');
}

test('G1 D14 : positionnel en SURPLUS = l\'erreur du DEF aux 2 étages (nu, UFCS, def 0-param) — plus jamais avalé', () => {
  assert.match(inferErrsOf('def f(a) = a + 1\nplot f(close, 10)'), /« f » attend 1 argument\(s\) \(a\) — 2 positionnel\(s\) reçus/);
  assert.match(inferErrsOf('def k() = volume\nplot close.k()'), /« k » attend 0 argument\(s\) \(—\) — 1 positionnel\(s\) reçus/, 'UFCS : le receveur préfixé compte (un def 0-param n\'est pas UFCS-able)');
  assert.match(inferErrsOf('def sma(a, b) = a + b\nplot close.sma(3, 9)'), /« sma » attend 2 argument\(s\)/, 'UFCS d\'un def homonyme : receveur + 2 = 3 positionnels');
  // miroir DAG (dag-forcé) : même texte en unsup
  assert.match(forcedUnsupOf('def f(a) = a + 1\nplot f(close, 10)'), /« f » attend 1 argument\(s\) \(a\) — 2 positionnel\(s\) reçus/);
});

test('G2 D14 : étiquette INCONNUE = erreur nommant le label et les paramètres (2 étages) — y compris def 0-param (« aucun »)', () => {
  assert.match(inferErrsOf('def f(a, b) = a + b\nplot f(1, zz: 2)'), /étiquette inconnue « zz » de f \(paramètres : a, b\)/);
  assert.match(forcedUnsupOf('def f(a, b) = a + b\nplot f(1, zz: 2)'), /étiquette inconnue « zz » de f/);
  // pin revue 1 (mutant équivalent M12/M15 fermé) : la branche 0-param nomme « aucun »
  assert.match(inferErrsOf('def k() = volume\nplot k(a: 5)'), /étiquette inconnue « a » de k \(paramètres : aucun\)/);
  assert.match(forcedUnsupOf('def k() = volume\nplot k(a: 5)'), /\(paramètres : aucun\)/);
});

test('G3 D14 : positionnel ORPHELIN (doublon étiquette + position sur le même param) = erreur (2 étages) — y compris collision à index > 0', () => {
  assert.match(inferErrsOf('def f(a, b) = a + b\nplot f(1, a: 9)'), /argument positionnel non consommé — « a » de f est déjà lié par étiquette/);
  assert.match(forcedUnsupOf('def f(a, b) = a + b\nplot f(1, a: 9)'), /« a » de f est déjà lié par étiquette/);
  // pin revue 1 (mutant équivalent M14 fermé) : l'orphan à index > 0 nomme le BON param
  assert.match(inferErrsOf('def f(a, b, c) = a + b + c\nplot f(1, 2, b: 9)'), /« b » de f est déjà lié par étiquette/);
  assert.match(forcedUnsupOf('def f(a, b, c) = a + b + c\nplot f(1, 2, b: 9)'), /« b » de f est déjà lié par étiquette/);
});

test('G6 D14-décl : paramètres HOMONYMES rejetés à la DÉCLARATION (le shadowing perdait la 1re position en silence) — 2 étages', () => {
  assert.match(inferErrsOf('def f(a, a) = a\nplot f(1, 2)'), /paramètre « a » répété dans la déclaration de f — chaque paramètre doit être unique/);
  assert.match(inferErrsOf('def spread(x, y, x) = x - y\nplot spread(1, 2, 3)'), /paramètre « x » répété dans la déclaration de spread/);
  assert.match(forcedUnsupOf('def f(a, a) = a\nplot f(1, 2)'), /paramètre « a » répété dans la déclaration de f/, 'ceinture dag-forcé au def-inline');
  // un def malformé JAMAIS APPELÉ est quand même rejeté (le check vit à la déclaration)
  assert.match(inferErrsOf('def f(a, a) = a\nplot close'), /paramètre « a » répété/);
});

test('G5 D14 : étiquette RÉPÉTÉE dans l\'appel = erreur (la liaison ne consomme que la première — le doublon n\'est plus avalé) (2 étages)', () => {
  assert.match(inferErrsOf('def f(a, b) = a + b\nplot f(a: 1, a: 2, b: 3)'), /étiquette « a » répétée dans l'appel de f/);
  assert.match(forcedUnsupOf('def f(a, b) = a + b\nplot f(a: 1, a: 2, b: 3)'), /étiquette « a » répétée/);
});

test('G4 D14 : les appels LÉGAUX restent verts (liaison gelée §4.1.2) — étiquettes en désordre, défauts omis, mix position+étiquette SANS doublon, UFCS', () => {
  const src = [
    'def f(a, b) = a + b', 'plot f(b: 2, a: close)', 'plot f(close, b: 5)',
    'def g(a, b = 3) = a + b', 'plot g(close)', 'plot close.g()', 'plot close.g(7)',
  ].join('\n');
  assert.deepEqual(plotKindsOf(src), ['price', 'price', 'price', 'price', 'price']);
  runExpect(src, DATA, [closePlus(2), closePlus(5), closePlus(3), closePlus(3), closePlus(7)], 'G4-legaux');
});

// ═══ H — D15 : ceintures dag-forcé (asymétries infer-rejette/dag-abaissait fermées) ═══

test('H1 D15 : scan NU ≠2-args — infer rejette ET le dag-forcé rend un unsup nommé (plus jamais un vec-scan silencieux) ; UFCS/qualifié vec intacts', () => {
  assert.match(inferErrsOf('plot scan(1, 2, 3)'), /scan attend \(seed, \(prev\) -> pas\)/);
  assert.match(forcedUnsupOf('plot scan(1, 2, 3)'), /scan nu : \(seed, \(prev\) -> pas\) exigé — rejeté à l'inférence/);
  assert.match(forcedUnsupOf('def scan(a, b, c) = a\nplot scan(1, 2, 3)'), /scan nu/, 'même un def homonyme ne rend pas le nu-3-args abaissable (forme early aux 2 étages)');
  // les écritures vec LÉGITIMES (3 args, callee Member) : vivantes aux 3 moteurs
  const r = run3(dagOf('plot fold([2, 5].scan(0, (acc, x) -> acc + x), 0, (a, x) -> a + x)\nplot fold(vec.scan([2, 5], 0, (acc, x) -> acc + x), 0, (a, x) -> a + x)'), DATA, 'H1-vec-scan');
  for (let b = 0; b < N; b++) {
    assert.equal(r.sinks[0].columns[0][b], 9, 'v.scan UFCS : préfixe-scan [2,7] → fold 9');
    assert.equal(r.sinks[1].columns[0][b], 9, 'vec.scan qualifié : idem');
  }
});

test('H2 D15 : count NU 1-arg — infer rejette ET le dag-forcé rend un unsup nommé (plus jamais une occupation silencieuse) ; v.count() UFCS intact', () => {
  assert.match(inferErrsOf('plot count([1, 2])'), /« count » attend 2 argument/);
  assert.match(forcedUnsupOf('plot count([1, 2])'), /count nu 1-arg — rejeté à l'inférence \(l'occupation s'écrit v\.count\(\)\)/);
  assert.match(forcedUnsupOf('def count(a) = a\nplot count([1, 2])'), /count nu 1-arg/, 'def homonyme 1-param : le nu 1-arg reste builtin-territoire (D4) et le dag-forcé unsup');
  const r = run3(dagOf('plot [10, na, 30].count()'), DATA, 'H2-ufcs');
  for (let b = 0; b < N; b++) assert.equal(r.sinks[0].columns[0][b], 2, 'v.count() occupation vivante');
});

// ═══ F — le stamp opNames #7 du bloc def-inline relocalisé (userCalls) — auto-contenu ici
//     (revue 2 : couvert par indicator.test.mjs E1b/#7 ; ce témoin rend la dimension
//     PRÉSENTATION du bloc déplacé visible depuis CE fichier) ═══

test('F userCalls (#7) : un def HOMONYME d\'une clé OP_META (rsi/cci) n\'hérite JAMAIS des refLines conventionnelles du builtin ; un def NON-homonyme garde celles du kernel racine de son CORPS (règle 4)', async () => {
  const { sourceToDag, derivePackPresentation } = await import('../display/indicator.ts');
  const refLinesOf = (src) => {
    const r = sourceToDag(src);
    assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
    return derivePackPresentation(r.dag).find((p) => p.s === 'plot').refLines;
  };
  assert.deepEqual(refLinesOf('plot rsi(close, 14)'), [30, 50, 70], 'contrôle : le BUILTIN rsi garde ses conventions');
  assert.deepEqual(refLinesOf('def rsi(a, b) = a / a[1]\nplot rsi(close, 14)'), [1], 'def rsi homonyme : les refLines de SON kind (ratio), pas 30/50/70');
  assert.deepEqual(refLinesOf('def cci(a, b) = math.log(a)\nplot cci(close, 3)'), [], 'def cci homonyme : aucune convention ±100 héritée');
  assert.deepEqual(refLinesOf('def myBand(x, n) = cci(x, n)\nplot myBand(close, 20)'), [-100, 0, 100], 'def non-homonyme : la racine kernel du corps garde la règle 4');
});

// ═══ E — sondes de non-régression des sceaux UFCS (les originaux vivent dans collections-*.test.mjs) ═══

test('E sceaux UFCS intacts : v.count() occupation (R4) · v.mask/toSet/toMap def-fallthrough (R3) · container-wins receveur Map (S0-R3 F6)', () => {
  // count occupation sous def (R4)
  const r1 = run3(dagOf('def count(a) = close\nplot [10, 20].count()'), DATA, 'E-count');
  for (let b = 0; b < N; b++) assert.equal(r1.sinks[0].columns[0][b], 2);
  // mask def-fallthrough (R3) : le def gagne aux 2 étages sur receveur vec
  const r2 = run3(dagOf('def mask(a, b) = close\nplot [10, 20].mask([1, 0]) * 2'), DATA, 'E-mask');
  for (let b = 0; b < N; b++) assert.equal(r2.sinks[0].columns[0][b], CLOSE[b] * 2);
  // cap/isEmpty/where/update : def-wins UFCS vec (R4)
  const r3 = run3(dagOf('def cap(a) = close\nplot [10, 20].cap() * 2\ndef isEmpty(a) = close\nplot [10, 20].isEmpty() * 2'), DATA, 'E-capempty');
  for (let b = 0; b < N; b++) {
    assert.equal(r3.sinks[0].columns[0][b], CLOSE[b] * 2);
    assert.equal(r3.sinks[1].columns[0][b], CLOSE[b] * 2);
  }
  // container-wins : m.has(k) reste la méthode container sous def has
  const r4 = run3(dagOf('def has(a, b) = close\nm = Map.empty(2).insert(1, 7)\nplot m.has(1)'), DATA, 'E-container');
  for (let b = 0; b < N; b++) assert.equal(r4.sinks[0].columns[0][b], 1);
});

// ═══ K — D16 : gate d'ÉTIQUETTES (un arg étiqueté n'est admis que là où il est CONSOMMÉ) ═══

test('K1 D16 [le glissement] : bollinger(close, mult: 3) calculait bollinger(close, 3) — mult devenu la PÉRIODE en silence ; désormais ErrArg aux 2 étages', () => {
  assert.match(inferErrsOf('plot bollinger(close, mult: 3).upper'), /étiquette « mult » sur « bollinger » : les étiquettes ne sont consommées que par les defs utilisateur, les verbes de table et les paramètres nommés documentés/);
  assert.match(inferErrsOf('plot sma(close, zz: 3)'), /étiquette « zz » sur « sma »/);
  assert.match(inferErrsOf('plot rsi(close, period: 5)'), /étiquette « period » sur « rsi »/, 'l\'habitude Pine/Python ne passe plus en silence');
  assert.match(inferErrsOf('plot close.sma(period: 3)'), /étiquette « period » sur « sma »/, 'UFCS pareil');
  assert.match(inferErrsOf('plot math.sqrt(x: 4)'), /étiquette « x » sur « sqrt »/, 'namespace qualifié pareil');
  assert.match(forcedUnsupOf('plot sma(close, zz: 3)'), /étiquette « zz » sur « sma » : liaison POSITIONNELLE — rejeté à l'inférence \(D16\)/, 'miroir dag-forcé');
});

test('K2 D16 TOTALITÉ : chaque builtin de la table + chaque canvas + formes + mots-clés + ctors + méthodes container/vec — l\'étiquette est REJETÉE partout', () => {
  const offenders = [];
  for (const name of BUILTIN_SURFACE_NAMES) {
    const r = tryCompile(`plot ${name}(zz: 1)`);
    if (!(r.stage === 'infer' && /étiquette « zz »/.test(r.msg))) offenders.push(`${name} → ${r.stage}: ${(r.msg ?? '').slice(0, 60)}`);
  }
  for (const name of Object.keys(CANVAS_BUILTINS)) {
    const r = tryCompile(`plot ${name}(zz: 1)`);
    if (!(r.stage === 'infer' && /étiquette « zz »/.test(r.msg))) offenders.push(`canvas ${name} → ${r.stage}`);
  }
  assert.deepEqual(offenders, [], 'le gate d\'entrée tire pour CHAQUE builtin/canvas (avant arité/kind/firewall)');
  // formes, mots-clés, ctors, méthodes — chacun par sonde nommée
  for (const [what, src] of [
    ['forme scan', 'plot scan(seed: 0, (p) -> p + 1)'],
    ['forme fold', 'plot fold([1, 2], seed: 0, (a, x) -> a + x)'],
    ['forme stateful', 'st = stateful(seed: {x: 0}, (p, bar) -> {x: p.x})\nplot st.x'],
    ['mot-clé nz', 'plot nz(x: na, d: 7)'],
    ['mot-clé series', 'plot series(key: "BTC-USD").close'],
    ['mot-clé toUnit', 'plot toUnit(x: 1, to: 2)'],
    ['ctor variant', 'variant V { W(num) }\nplot match W(x: 5) { W(v) -> v; _ -> 0 }'],
    ['ctor Map.empty', 'plot Map.empty(cap: 4).insert(1, 2).count()'],
    ['ctor Deque.of', 'plot Deque.of(v: [1, 2]).count()'],
    ['méthode container', 'm = Map.empty(2)\nplot m.insert(k: 1, v: 2).count()'],
    ['méthode deque', 'plot Deque.empty(4).pushBack(x: 9).count()'],
    ['vec qualifié', 'plot vec.mask([10, 20], m: [1, 0]).count()'],
    ['vec UFCS', 'plot [10, 20].mask(m: [1, 0]).count()'],
    ['unit qualifié', 'plot meas.value(unit.m(v: 5))'],
    ['decimal qualifié', 'plot toFloat(decimal.round(d: toDecimal(1.5, 2), s: 1))'],
    ['dist (ns sans politique propre)', 'plot dist.normCdf(zz: 1)'],
  ]) {
    assert.match(inferErrsOf(src), /étiquette « \w+ »/, what);
  }
});

test('K3 D16 : les CONSOMMATEURS légitimes restent verts — defs D14, verbes-table, fin/mat/opt (politique propre), econ/geom/layout (rejet nommé DÉDIÉ), input', () => {
  // defs : liaison par étiquette D14 (valeurs 3 moteurs)
  runExpect('def f(a, b) = a + b\nplot f(b: 2, a: close)', DATA, [closePlus(2)], 'K3-def');
  // verbe-table : groupBy consomme maxGroups: (programme infer-clean, dag vivant, valeur pinée)
  const r = run3(dagOf('t = {c: close}.toTable(3)\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((q) -> { n: q.count() })\nplot g.count'), DATA, 'K3-groupBy');
  assert.equal(r.sinks[0].columns[0][N - 1], 2, 'g.count = 2 groupes (maxGroups consommé, cap actif)');
  // fin : barsPerYear consommé (kind annualisé, zéro diagnostic)
  assert.deepEqual(compile('plot fin.volatility([close / open, high / low, 1.01], barsPerYear: 252)').errs, [], 'fin.volatility(barsPerYear:) légal');
  // mat/opt : maxIter: consommé (infer-clean)
  assert.deepEqual(compile('e = mat.eigSym([[2, 0], [0, 1]], maxIter: 16)\nplot 1').errs, [], 'mat.eigSym(maxIter:) légal');
  assert.deepEqual(compile('b = opt.bisect((x) -> x - 1, 0, 2, maxIter: 8)\nplot b.x').errs, [], 'opt.bisect(maxIter:) légal');
  // econ/geom/layout : leur rejet DÉDIÉ garde la main (pas le message D16 — SSOT locale)
  assert.match(inferErrsOf('plot econ.laspeyres(zz: [1], q: [2], r: [3])'), /econ\.laspeyres attend \(p1, p0, q0\)/, 'econ rejette avec SON message nommé');
  // input : production de grammaire (title: consommé)
  runExpect('plot input(5, title: "seuil")', DATA, [CLOSE.map(() => 5)], 'K3-input');
});

test('K4 D16 miroir dag : le dag-forcé rend l\'unsup D16 sur les mêmes familles (builtin nu, unit/meas, méthode container sous def homonyme)', () => {
  assert.match(forcedUnsupOf('plot rsi(close, period: 5)'), /étiquette « period » sur « rsi » : liaison POSITIONNELLE — rejeté à l'inférence \(D16\)/);
  assert.match(forcedUnsupOf('plot meas.value(unit.m(v: 5))'), /étiquette « v » sur « unit\.m »/);
  // def insert homonyme : l'entrée LAISSE passer (def-target) mais la route container GAGNE (D7)
  // → le helper de containerCall (infer) / containerOp (dag) tire — les 2 étages d'accord
  assert.match(inferErrsOf('def insert(a, b, c) = close\nm = Map.empty(2)\nplot m.insert(k: 1, v: 2).count()'), /étiquette « k » sur « insert » : liaison POSITIONNELLE \(builtin\/méthode\)/);
  assert.match(forcedUnsupOf('def insert(a, b, c) = close\nm = Map.empty(2)\nplot m.insert(k: 1, v: 2).count()'), /étiquette « k » sur « insert » : liaison POSITIONNELLE \(méthode container\)/);
});

test('K5 D16 [revue 1 F1] : mat/opt — étiquette validée NOM-À-POSITION (le slip lr:/maxIter: réordonné est MORT) ; la position canonique reste vivante ; miroir dag', () => {
  // le témoin du reviewer : mêmes args étiquetés RÉORDONNÉS donnaient un AUTRE résultat sans erreur
  assert.match(inferErrsOf('g = opt.gradDesc((x) -> x * x, (x) -> 2 * x + 1, 0.3, maxIter: 6, lr: 2)\nplot g.x'),
    /opt\.gradDesc : étiquette « maxIter » n'est pas le nom de cette position \(« lr » attendu\)/);
  assert.match(inferErrsOf('b = opt.bisect((x) -> x - 1, 0, 100, foo: 8)\nplot b.x'), /opt\.bisect : étiquette « foo »/);
  assert.match(inferErrsOf('e = mat.eigSym([[2, 0], [0, 1]], foo: 16)\nplot 1'), /mat\.eigSym : étiquette « foo »/);
  assert.match(inferErrsOf('s = mat.solve([[1, 0], [0, 1]], b: [1, 2])\nplot 1'), /mat\.solve : étiquette « b » inadmissible/);
  // positions canoniques : vivantes, et byte-id avec le positionnel pur
  const rA = run3(dagOf('g = opt.gradDesc((x) -> x * x, (x) -> 2 * x + 1, 0.3, lr: 2, maxIter: 6)\nplot g.x'), DATA, 'K5-labeled');
  const rB = run3(dagOf('g = opt.gradDesc((x) -> x * x, (x) -> 2 * x + 1, 0.3, 2, 6)\nplot g.x'), DATA, 'K5-positional');
  assertTwinBytes(rA, rB, 'K5 étiquette canonique ≡ positionnel pur');
  assert.deepEqual(compile('e = mat.eigSym([[2, 0], [0, 1]], maxIter: 16)\nplot 1').errs, [], 'mat.eigSym(maxIter:) canonique légal');
  // miroir dag-forcé
  assert.match(forcedUnsupOf('b = opt.bisect((x) -> x - 1, 0, 100, foo: 8)\nplot b.x'), /opt\.bisect : étiquette « foo ».*rejeté à l'inférence \(D16\)/);
});

test('K6 D16 [revue 4 F1] : un ns container-ctor SHADOWÉ redevient un receveur UFCS normal — l\'étiquette part au def (2 étages, byte-id) ; ns durs et unit/meas inconditionnels', () => {
  // le vecteur du reviewer 4 : Map = close → Map.g(b: 5) DOIT lier via le def (avant :
  // infer rejetait FAUSSEMENT pendant que le dag acceptait) — ET le vecteur du reviewer 5
  // (F-r5) : les CHAMPS-CTOR RÉELS (empty/of/node/unfold — les identifiants qu'un
  // utilisateur def-shadow VRAIMENT) doivent suivre le MÊME chemin (les interceptions
  // ctor du dag portaient le garde variant mais PAS le garde env → béni à l'infer,
  // « Map.empty attend (N) » au lowering).
  for (const [ns, field] of [
    ['Map', 'g'], ['Set', 'g'], ['Tree', 'g'], ['Deque', 'g'], ['tree', 'g'],
    ['Map', 'empty'], ['Set', 'empty'], ['Tree', 'empty'], ['Deque', 'empty'],
    ['Map', 'of'], ['Set', 'of'], ['Deque', 'of'], ['Tree', 'node'], ['Tree', 'unfold'],
  ]) {
    const src = `def ${field}(a, b) = a + b\n${ns} = close\nplot ${ns}.${field}(b: 5)`;
    assert.deepEqual(compile(src).errs, [], `${ns}.${field} shadowé : l'étiquette du def est consommée (infer)`);
    const r = run3(dagOf(src), DATA, `K6-${ns}-${field}`);
    for (let b = 0; b < N; b++) assert.equal(r.sinks[0].columns[0][b], CLOSE[b] + 5, `${ns}.${field} shadowé : le def calcule (close+5) aux 2 étages`);
  }
  // contrôles : ns VIVANT (non shadowé) → le gate tire toujours ET le ctor garde la main
  // (D5) même sous def homonyme ; ns DUR jamais shadowable ; unit ET meas réservés
  // INCONDITIONNELLEMENT (symétriques aux 2 étages — mutant M5 revue 5)
  assert.match(inferErrsOf('plot Map.empty(cap: 4).insert(1, 2).count()'), /étiquette « cap »/, 'Map vivant : gate intact');
  const d5 = run3(dagOf('def empty(a, b) = a + b\nplot Map.empty(4).insert(1, 2).count()'), DATA, 'K6-d5-ctor-live');
  for (let b = 0; b < N; b++) assert.equal(d5.sinks[0].columns[0][b], 1, 'Map VIVANT + def empty : le CTOR garde la main (D5)');
  assert.match(inferErrsOf('def sqrt(a) = a\nplot math.sqrt(x: 4)'), /étiquette « x »/, 'math = ns dur, def homonyme sans effet');
  assert.match(inferErrsOf('def g(a, b) = a + b\nunit = close\nplot unit.g(b: 5)'), /étiquette/, 'unit réservé inconditionnellement');
  assert.match(inferErrsOf('def g(a, b) = a + b\nmeas = close\nplot meas.g(b: 5)'), /étiquette/, 'meas réservé inconditionnellement (mutant M5)');
});

test('K8 [gaps revue 5 M6/M9] : ceinture geomStd au dag-forcé ; variant-ctor homonyme d\'un table-verb garde le rejet d\'étiquette (OR variants du gate load-bearing)', () => {
  assert.match(forcedUnsupOf('plot geom.add([1, 2], a: [3, 4]).at(0)'), /geom\.add : étiquette « a »|étiquette/, 'geomStd : la ceinture dag rejette (miroir infer)');
  assert.match(inferErrsOf('variant P { derive(num) }\nplot match P.derive(x: 5) { derive(v) -> v; _ -> 0 }'), /étiquette « x »/, 'ctor de variant homonyme du verbe derive : le gate tire (jamais un ctor à étiquette avalée)');
});

test('K7 D16 [pin revue 4 M2] : un def homonyme d\'une FORME kernel n\'est pas une cible d\'étiquettes (defTarget exclut UNSHADOWABLE_CALL_NAMES)', () => {
  assert.match(inferErrsOf('def scan(a, b) = a\nplot scan(x: 1, y: 2)'), /étiquette « x » sur « scan »/, 'le def scan (jamais la main au nu) ne blanchit pas l\'étiquette');
});

// ═══ L — D17 : l'invariant « la SIG ne ment jamais » (opt ⟺ défaut de lowering), exécutable ═══

test('L D17 TOTALITÉ : pour CHAQUE builtin, l\'appel MINIMAL (requis seuls) et l\'appel COMPLET s\'abaissent dès que l\'infer accepte — sauf la liste FERMÉE des non-abaissés (anti-dérive bidirectionnelle)', async () => {
  const { BUILTIN_PARAM_SPECS } = await import('./infer.ts');
  // Liste FERMÉE des builtins typés mais SANS lowering (dette de tranche INVENTORIÉE —
  // chaque entrée est un backlog owner explicite, plus jamais une découverte au chart) :
  // — données : kernels/compositions jamais portés
  // — clocks : tf/renko/pnf/range ne sont PAS des valeurs (position @ = token, D11)
  // — str : aucun consommateur runtime de STRING dans la tranche v1
  const UNLOWERED = new Set([
    'avg', 'barssince', 'count', 'cumSince', 'falling', 'rising', 'in_session',
    'norm', 'pivot_high', 'pivot_low', 'valuewhen',
    'tf', 'renko', 'pnf', 'range',
    'str',
  ]);
  const argFor = (p, name) => {
    if (p.p === 'alpha' || p.p === 'any') return 'close';
    if (p.p === 'litNat') return '5';
    if (p.p === 'dscale') return '2';
    if (p.p === 'cap') return '4';
    if (p.p === 'lambda') return p.arity === 2 ? '(a, b) -> a + b' : '(x) -> x + 1';
    if (p.p === 'kind') {
      switch (p.kindTag) {
        case 'signal': return 'close > open';
        case 'string': return name === 'tf' ? '"1h"' : '"x"';
        case 'num': return '2';
        case 'level': return '(high - low)';
        case 'color': return 'rgb(1, 2, 3)';
        default: return 'close';
      }
    }
    return 'close';
  };
  const OVERRIDES = { toDecimal: 'toDecimal(1.5, 2)', toFloat: 'toFloat(toDecimal(1.5, 2))' };
  const violations = [];
  for (const name of BUILTIN_SURFACE_NAMES) {
    if (KERNEL_FORM_NAMES.has(name)) continue; // formes D2 : hors gabarit Sig
    const specs = BUILTIN_PARAM_SPECS[name] ?? [];
    const call = (withOpt) => OVERRIDES[name] ?? `${name}(${specs.filter((p) => withOpt || !p.opt).map((p) => argFor(p, name)).join(', ')})`;
    for (const mode of [false, true]) {
      const src0 = call(mode);
      // consommer RÉELLEMENT (un bind mort serait éliminé par le DCE) : plot direct,
      // porteur couleur, position @ (clocks)
      let verdict = null;
      for (const body of [`plot ${src0}`, `plot close { color: ${src0} }`, `plot ema(close, 2) @ ${src0}`]) {
        const r = tryCompile(body);
        if (r.stage !== 'ok') { verdict = ['infer-rej', r.msg]; continue; }
        const res = lowerToDag(r.prog, r.inf);
        verdict = res.dag ? ['ok'] : ['unsup', res.unsupported.map((u) => u.what).join('|')];
        break;
      }
      const [kind, detail] = verdict;
      if (kind === 'unsup' && !UNLOWERED.has(name)) {
        violations.push(`${name} [${mode ? 'FULL' : 'MIN'}] : infer-clean mais DAG-UNSUP (la sig ment) — ${detail?.slice(0, 70)}`);
      }
      if (kind === 'ok' && UNLOWERED.has(name)) {
        violations.push(`${name} [${mode ? 'FULL' : 'MIN'}] : ABAISSÉ mais encore dans UNLOWERED — retirer de la liste (anti-dérive)`);
      }
    }
  }
  assert.deepEqual(violations, [], 'invariant D17 : opt ⟺ défaut de lowering, et la liste des non-abaissés est EXACTE');
});

test('L2 D17 : défauts CANONIQUES câblés (SSOT registry — l\'appel minimal ≡ le défaut explicite, byte-id HORS warm-up) ; sans SSOT la période devient REQUISE à l\'infer ; vwap perd l\'anchor fantôme', async () => {
  // 12 jumeaux « minimal ≡ défaut registry explicite » — byte-id 3 moteurs sur 48 BARRES :
  // revue 1 F2 — à N=6, tout défaut 7-20 est en warm-up ⇒ NaN≡NaN vacueux (le mutant
  // ema→21 survivait à TOUTE la suite). 48 > warm-up max (hma 16 → wma chaînées ; dema/
  // tema 9 → ema chaînées) ; la garde anti-NaN ci-dessous rend le test IMPOSSIBLE à
  // re-vacuiser (raccourcir les données le ferait rougir).
  const twins = [
    ['ema(close)', 'ema(close, 20)'], ['sma(close)', 'sma(close, 20)'], ['wma(close)', 'wma(close, 20)'],
    ['smma(close)', 'smma(close, 7)'], ['dema(close)', 'dema(close, 9)'], ['tema(close)', 'tema(close, 9)'],
    ['hma(close)', 'hma(close, 16)'], ['rsi(close)', 'rsi(close, 14)'], ['cci(close)', 'cci(close, 20)'],
    ['bollinger(close).upper', 'bollinger(close, 20).upper'], ['bbw(close)', 'bbw(close, 20)'], ['bbPctB(close)', 'bbPctB(close, 20)'],
  ];
  const DATA48 = mkData(48);
  const rA = run3(dagOf(twins.map(([a]) => `plot ${a}`).join('\n')), DATA48, 'L2-min');
  const rB = run3(dagOf(twins.map(([, b]) => `plot ${b}`).join('\n')), DATA48, 'L2-explicit');
  assertTwinBytes(rA, rB, 'L2 minimal ≡ défaut-registry');
  for (let sk = 0; sk < twins.length; sk++) {
    assert.ok(Number.isFinite(rA.sinks[sk].columns[0][47]), `L2 « ${twins[sk][0]} » : la dernière barre est FINIE (le jumeau compare du réel, pas du warm-up NaN)`);
  }
  // anti-dérive DIRECT : chaque entrée de la table dag ≡ la SSOT registry (bbw/bbPctB
  // héritent de bollinger — pas d'entrée UI propre)
  const { PERIOD_DEFAULTS } = await import('./infer.ts');
  const { INDICATOR_REGISTRY } = await import('../../indicators/registry.ts');
  // lookup DIRECT (revues 2/4 : bbw/bbPctB ont leur PROPRE entrée registry — un alias vers
  // bollinger masquerait une future dérive bbw-spécifique)
  for (const [k, v] of Object.entries(PERIOD_DEFAULTS)) {
    const reg = INDICATOR_REGISTRY[k];
    assert.ok(reg, `PERIOD_DEFAULTS.${k} : entrée registry attendue (SSOT directe)`);
    assert.equal(v, reg.defaults.period, `PERIOD_DEFAULTS.${k} = ${v} ≡ registry ${k}.defaults.period`);
  }
  // SANS valeur canonique interne (ni registry ni natif) : la période est REQUISE à
  // l'INFER — l'erreur d'arité claire remplace l'unsup tardif du dag (jamais un défaut inventé)
  for (const src of ['plot stdev(close)', 'plot highest(close)', 'plot lowest(close)', 'plot sum(close)', 'plot change(close)']) {
    assert.match(inferErrsOf(src), /attend 2 argument/, src);
  }
  // vwap : la sig n'offre plus l'anchor fantôme (le lowering l'a toujours refusé)
  assert.match(inferErrsOf('plot vwap(close > open)'), /« vwap » attend 0/, 'vwap : 0 argument (anchored = backlog)');
  runExpect('plot vwap()', DATA, [CLOSE.map((_, i) => {
    let pv = 0, v = 0;
    for (let b = 0; b <= i; b++) { const tp = ((102 + b) + (98 + b) + (100 + b)) / 3; pv += tp * 10; v += 10; }
    return pv / v;
  })], 'L2-vwap-cumulatif');
  // défauts pré-existants du lowering (jamais touchés) : vivants
  const r = run3(dagOf('plot atr()\nplot mfi()\nplot hammingMa(close)\nplot kama(close)'), DATA, 'L2-defaults');
  assert.equal(r.sinks.length, 4, 'les 4 appels minimaux à défauts pré-existants tournent');
});

test('L3 D17bis : maxLen COMPTE le défaut de période câblé — maxLen(minimal) ≡ maxLen(explicite) ≡ la valeur registry, pour CHAQUE entrée de PERIOD_DEFAULTS (le manifeste/loader-gate ne sous-estime plus la fenêtre)', async () => {
  const { PERIOD_DEFAULTS } = await import('./infer.ts');
  const CARRIER = { bollinger: '.upper', bbw: '', bbPctB: '' };
  for (const [name, period] of Object.entries(PERIOD_DEFAULTS)) {
    const proj = CARRIER[name] ?? '';
    const cMin = compile(`plot ${name}(close)${proj}`);
    const cExp = compile(`plot ${name}(close, ${period})${proj}`);
    assert.deepEqual(cMin.errs, [], `${name}(close) compile`);
    assert.deepEqual(cExp.errs, [], `${name}(close, ${period}) compile`);
    assert.equal(cMin.inf.maxLen, period, `maxLen de ${name}(close) = ${period} (le défaut câblé compte — avant : 0, le pack mentait)`);
    assert.equal(cMin.inf.maxLen, cExp.inf.maxLen, `${name} : maxLen minimal ≡ explicite`);
  }
});

test('b-22 (la cellule de classe manquante) — def homonyme + LIAISON homonyme : le def garde la main aux DEUX étages, builtin compris (échelle fn-liaison > defs > builtins ; la liaison de DONNÉES n’a jamais rang au callee)', () => {
  const vals = (src) => {
    const dag = dagOf(src);
    const cols = { time: new Float64Array([0, 0]), open: new Float64Array([0, 0]), high: new Float64Array([0, 0]), low: new Float64Array([0, 0]), close: new Float64Array([2, 8]), volume: new Float64Array([0, 0]) };
    const c = runDag(dag, cols).sinks[0].columns[0];
    return [c[0], c[1]];
  };
  // builtin-homonyme : hier l'infer typait le BUILTIN (sorte fantôme aux octets) pendant que le dag inlinait le DEF
  assert.deepEqual(vals('def rsi(x9, n9) = x9 * 2\nrsi = 3\ny9 = rsi(close, 2)\nplot y9'), [4, 16]);
  // sans-builtin : le def exécute (plus de ceinture « refusée à l'inférence » menteuse)
  assert.deepEqual(vals('def c9(f, g) = (x) -> f(g(x))\nc9 = 3\ny9 = c9((a) -> a + 1, (a) -> a * 2)\nplot y9(2) + close * 0'), [5, 5]);
});
