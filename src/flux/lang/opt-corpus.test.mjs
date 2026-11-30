// src/flux/lang/opt-corpus.test.mjs — §7.1 : la relation métamorphique « O0 ≡ Ox » sur le
// corpus §16 (batch ET live). C'est la SUITE (complément de la gate par-compile) : pour
// chaque programme du corpus qui abaisse en DAG, l'optimiseur de production (T1_RULES)
// doit préserver les colonnes de sinks à L'OCTET — interp(O0) ≡ interp(opt), batch et
// advance barre-à-barre. En M0 la table est vide (identité stricte assertée) ; dès M1 la
// jambe « changed » devient vivante — elle est PROUVÉE dès maintenant par une règle-témoin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { optimizeDag, T1_RULES } from './opt.ts';

const corpusDir = fileURLToPath(new URL('./corpus/', import.meta.url));

function tryDag(src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) return null;
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  if (inf.diagnostics.some((d) => d.severity === 'error')) return null;
  const res = lowerToDag(prog, inf);
  return res.dag; // null = hors-tranche (présentation/constructs P2+) — skip propre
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
  let p = 512.5;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.04));
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 50 + rnd() * 950; time[i] = 1700000000 + i * 60;
    const r = rnd();
    if (i > 4 && r < 0.05) close[i] = NaN;
    else if (i > 4 && r < 0.07) close[i] = i % 2 ? Infinity : -Infinity;
    else if (i > 4 && r < 0.09) close[i] = -0;
  }
  return { time, open, high, low, close, volume };
}

// Classes hostiles DÉTERMINISTES (fix B3 — audit T6) : au-delà de la graine aléatoire unique,
// des points de rupture précis (variance nulle, ordre monotone, ratio explosif, seed post-na,
// under/overflow, spike). Une RÈGLE d'opt dépendant d'un motif structurel (et non de la sémantique)
// divergerait ICI → bug réel opt≢O0. OHLCV cohérent (high≥max(o,c), low≤min).
function mkClass(n, kind) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n);
  const low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let c;
    switch (kind) {
      case 'flat': c = 100; break;
      case 'monoUp': c = 50 + i * 0.5; break;
      case 'monoDown': c = 50 + (n - i) * 0.5; break;
      case 'altExtreme': c = i % 2 ? 1e6 : 1e-6; break;
      case 'naPrefix': c = i < 30 ? NaN : 100 + Math.sin(i / 7) * 8; break;
      case 'tiny': c = 1e-300 * (1 + (i % 5) * 1e-15); break;
      case 'huge': c = 1e300 * (1 + (i % 5) * 1e-15); break;
      case 'spike': c = i === 120 ? 1e5 : 100 + Math.sin(i / 5); break;
      default: c = 100;
    }
    const o = i === 0 ? c : close[i - 1];
    open[i] = o; close[i] = c;
    high[i] = Number.isFinite(c) ? Math.max(o, c) + 0.25 : c;
    low[i] = Number.isFinite(c) ? Math.min(o, c) - 0.25 : c;
    volume[i] = 100 + (i % 7) * 13; time[i] = 1700000000 + i * 90;
  }
  return { time, open, high, low, close, volume };
}
const HOSTILE_CLASSES = ['flat', 'monoUp', 'monoDown', 'altExtreme', 'naPrefix', 'tiny', 'huge', 'spike'];
// jeux de données pour la préservation d'opt : graine aléatoire + classes déterministes (B3).
const optDatasets = () => [['seed', mkHostile(280, 0xc0ffee)], ...HOSTILE_CLASSES.map((k) => [k, mkClass(280, k)])];

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertSinksEqual(a, b, what) {
  assert.equal(b.length, a.length, `${what} : nombre de sinks`);
  for (let s = 0; s < a.length; s++) {
    assert.equal(b[s].columns.length, a[s].columns.length, `${what} : sink ${s} nb colonnes`);
    for (let c = 0; c < a[s].columns.length; c++) {
      const ua = u64(a[s].columns[c]), ub = u64(b[s].columns[c]);
      assert.equal(ub.length, ua.length, `${what} : sink ${s} col ${c} longueur`);
      for (let i = 0; i < ua.length; i++) {
        if (ua[i] !== ub[i]) assert.fail(`${what} : sink ${s} col ${c} barre ${i} — O0 ${ua[i].toString(16)} ≠ opt ${ub[i].toString(16)}`);
      }
    }
  }
}

/** la relation métamorphique complète : batch + live, O0 vs opt, sur données hostiles. */
function assertO0EquivOpt(dag, optDag, what) {
  // B3 : la préservation métamorphique O0≡opt vérifiée sur la graine aléatoire ET chaque classe
  // hostile déterministe (une règle dépendant d'un motif de données diverge ici, pas au happy-path).
  for (const [tag, data] of optDatasets()) {
    const b0 = runDag(dag, data);
    const b1 = runDag(optDag, data);
    assert.ok(b0.ok, `${what}/${tag} : oracle O0 — ${b0.ok ? '' : b0.error}`);
    assert.ok(b1.ok, `${what}/${tag} : candidat opt — ${b1.ok ? '' : b1.error}`);
    assertSinksEqual(b0.sinks, b1.sinks, `${what}/${tag} (batch)`);
    const l0 = makeLive(dag, undefined, 'sinks');
    const l1 = makeLive(optDag, undefined, 'sinks');
    assert.ok(!('ok' in l0), `${what}/${tag} : live O0`);
    assert.ok(!('ok' in l1), `${what}/${tag} : live opt`);
    for (let i = 0; i < data.close.length; i++) {
      const bar = { time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] };
      l0.advance(bar);
      l1.advance(bar);
    }
    assertSinksEqual(l0.sinkColumns(), l1.sinkColumns(), `${what}/${tag} (live)`);
  }
}

test('opt corpus — O0 ≡ O(T1_RULES) sur tout le corpus §16 (batch + live, à l’octet)', () => {
  const files = readdirSync(corpusDir).filter((f) => f.endsWith('.flux')).sort();
  assert.ok(files.length >= 30, `corpus présent (${files.length})`);
  let lowered = 0;
  for (const f of files) {
    const src = readFileSync(corpusDir + f, 'utf8');
    const dag = tryDag(src);
    if (!dag) continue; // hors-tranche P2 — couvert par ses propres suites
    lowered++;
    const r = optimizeDag(dag); // table de PRODUCTION
    if (!r.changed) {
      assert.equal(r.dag, dag, `${f} : identité stricte par référence`);
      continue;
    }
    // dès M1 (table non-vide) : la relation métamorphique COMPLÈTE
    assert.equal(r.stats.failed, undefined, `${f} : ${r.stats.failed}`);
    assertO0EquivOpt(dag, r.dag, f);
  }
  assert.ok(lowered >= 8, `au moins ~1/4 du corpus abaisse en DAG (${lowered})`);
  if (T1_RULES.length === 0) assert.ok(true, 'M0 : table vide — identité assertée partout');
});

test('opt corpus — la jambe « changed » du comparateur est PROUVÉE (règle-témoin, batch+live)', () => {
  // le comparateur métamorphique doit mordre DÈS M0 (pas au premier usage réel M1) : une
  // règle-témoin correcte l'exerce, une règle menteuse le fait ÉCHOUER (méta-test).
  const MUL1 = {
    name: 'mul-one', why: 'IEEE : x×1 = x (finis, ±0, ±Inf, NaN pareil).',
    rewrite(v, b) {
      if (v.node.o.op !== 'bin' || v.node.o.o !== '*') return null;
      const l = b.nodeAt(v.deps[0]), r = b.nodeAt(v.deps[1]);
      if (r.o.op === 'const' && r.o.v === 1) return v.deps[0];
      if (l.o.op === 'const' && l.o.v === 1) return v.deps[1];
      return null;
    },
  };
  for (const src of [
    'plot ema(close, 20) * 1\nplot rsi(close, 14)',
    'a = ema(close * 1, 20)\nb = ema(close, 20)\nplot a - b',
    'plot (close cross_up open * 1) ? highest(high, 5) : lowest(low, 5)\nplot close[3] * 1',
  ]) {
    const { tree } = parseFlux(src);
    const prog = lowerProgram(src, tree);
    const dag = lowerToDag(prog, inferProgram(prog)).dag;
    const r = optimizeDag(dag, { rules: [MUL1] });
    assert.equal(r.changed, true, src.split('\n')[0]);
    assertO0EquivOpt(dag, r.dag, src.split('\n')[0]);
  }
  // méta-test : une règle MENTEUSE fait échouer le comparateur (il n'est pas vide)
  const LIAR = { name: 'liar', why: 'témoin', rewrite: (v, b) => (v.node.o.op === 'bin' && v.node.o.o === '*' ? b.cst(42, { from: 0, to: 0 }) : null) };
  const src = 'plot close * 2';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const dag = lowerToDag(prog, inferProgram(prog)).dag;
  const r = optimizeDag(dag, { rules: [LIAR] });
  assert.equal(r.changed, true);
  assert.throws(() => assertO0EquivOpt(dag, r.dag, 'liar'), /≠/, 'le comparateur DOIT diverger');
});
