// src/flux/lang/wasm-merged.test.mjs — M2b-1 : compileMergedDagWasm (un module pour N scripts).
// La gate élève la relation M2a en gate de COMPILE : oracle solo PAR SCRIPT vs sa tranche
// du module merged, batch+live+mixte à l'octet — et le fallback §7.1 (merged-O0 + optDiag).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import * as wasmMod from './wasm.ts';
import { compileMergedDagWasm } from './wasm.ts';
import { N_MAX_SERVER, MAX_NODES, N_ACTIVE_MAX } from './limits.ts';

function dagOf(src, nMax) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe invalide : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog, nMax);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf, nMax);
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
function mkData(n, seed) {
  const rnd = mulberry(seed);
  const close = new Float64Array(n), open = new Float64Array(n);
  const high = new Float64Array(n), low = new Float64Array(n);
  const volume = new Float64Array(n), time = new Float64Array(n);
  let p = 640;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.02));
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 90 + rnd() * 910; time[i] = 1700000000 + i * 180;
    const r = rnd();
    if (i > 7 && r < 0.04) close[i] = NaN;
    else if (i > 7 && r < 0.06) close[i] = i % 2 ? Infinity : -Infinity;
    else if (i > 7 && r < 0.08) close[i] = -0;
  }
  return { time, open, high, low, close, volume };
}

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
/** LA loi par script : la tranche i du module merged ≡ interp(dag_i SOLO), bit-à-bit. */
function assertSlicesLaw(dags, mod, scripts, data, inputsPerScript, nMax) {
  const out = mod.run(data);
  assert.ok(out.ok, out.ok ? '' : out.error);
  for (let i = 0; i < dags.length; i++) {
    const solo = runDag(dags[i], data, inputsPerScript?.[i], nMax);
    assert.ok(solo.ok, solo.ok ? '' : solo.error);
    const slice = out.sinks.slice(scripts[i].sinkStart, scripts[i].sinkStart + scripts[i].sinkCount);
    assert.equal(slice.length, solo.sinks.length, `script ${i} : compte de sinks`);
    for (let s = 0; s < solo.sinks.length; s++) {
      for (let c = 0; c < solo.sinks[s].columns.length; c++) {
        const a = u64(solo.sinks[s].columns[c]), b = u64(slice[s].columns[c]);
        for (let k = 0; k < a.length; k++) {
          if (a[k] !== b[k]) assert.fail(`script ${i} sink ${s} col ${c} barre ${k} : solo ${a[k].toString(16)} ≠ merged ${b[k].toString(16)}`);
        }
      }
    }
  }
}

test('merged compile — 3 scripts mêlés : gate PAR SCRIPT verte, tranches ≡ solo sur données fraîches', () => {
  const dags = [
    dagOf('plot ema(close, 20)\nplot rsi(close, 14)'),
    dagOf('{macd, signal, hist} = macd(close)\nplot hist\nmark macd cross_up signal "x"'),
    dagOf('plot ema(close, 20) - close\nplot sum(volume, 7)'),
  ];
  const c = compileMergedDagWasm(dags);
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined, 'nominal');
  assert.equal(c.scripts.length, 3);
  assertSlicesLaw(dags, c.mod, c.scripts, mkData(300, 0xabc7), undefined);
});

test('merged compile — le PARTAGE cross-script survit à la compile : sma+sum = un seul ring', () => {
  const dags = [dagOf('plot sma(close, 20)'), dagOf('plot sum(close, 20)')];
  const c = compileMergedDagWasm(dags);
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined);
  // la largeur d'état du module = header(1) + UN ring n+3 (23) + scratch É0 (6) + barrière R6 (1) — pas deux rings
  assert.equal(c.mod.stateWidth, 1 + 23 + 6 + 1, 'un seul ring partagé dans le module servi');
  assertSlicesLaw(dags, c.mod, c.scripts, mkData(280, 0xabc8), undefined);
});

test('merged compile — réglages PAR SCRIPT (même source, knobs indépendants)', () => {
  const A = dagOf('k = input(14, 2..50)\nplot ema(close, k)');
  const B = dagOf('k = input(14, 2..50)\nplot ema(close, k)');
  const kA = A.nodes.find((n) => n.o.op === 'input').id;
  const kB = B.nodes.find((n) => n.o.op === 'input').id;
  const inputs = [new Map([[kA, 5]]), new Map([[kB, 40]])];
  const c = compileMergedDagWasm([A, B], { inputsPerScript: inputs });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assertSlicesLaw([A, B], c.mod, c.scripts, mkData(260, 0xabc9), inputs);
});

test('merged compile — règle MENTEUSE : fallback merged-O0 servi + optDiag, LOI par script tenue', () => {
  const LIAR = {
    name: 'liar', why: 'témoin',
    rewrite(v, b) {
      if (v.node.o.op !== 'bin' || v.node.o.o !== '*') return null;
      const r = b.nodeAt(v.deps[1]);
      return r.o.op === 'const' && r.o.v === 2 ? b.cst(42, { from: 0, to: 0 }) : null;
    },
  };
  const dags = [dagOf('plot close * 2'), dagOf('plot ema(close, 9)')];
  const c = compileMergedDagWasm(dags, { _optRules: [LIAR] });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.match(c.optDiag ?? '', /script 0/, 'la divergence NOMME le script');
  assertSlicesLaw(dags, c.mod, c.scripts, mkData(240, 0xabca), undefined);
});

test('merged compile — un réglage que l’oracle REJETTE : erreur propre nommant le script', () => {
  // knob NU (sans bornes) : la valeur 0 n'est pas clampée ⇒ checkLen rejette la période à
  // l'instanciation de l'oracle solo — l'erreur doit NOMMER le script fautif (le 2e).
  const A = dagOf('plot ema(close, 9)');
  const B = dagOf('k = input(14)\nplot sma(close, k)');
  const kB = B.nodes.find((n) => n.o.op === 'input').id;
  const c = compileMergedDagWasm([A, B], { inputsPerScript: [undefined, new Map([[kB, 0]])] });
  assert.equal(c.ok, false);
  assert.match(c.error, /\(script 1\)/, `l'erreur nomme le script — reçu : ${c.ok ? '' : c.error}`);
});

test('merged compile — nMax SERVEUR : un script à délai 15000 compile sous N_MAX_SERVER', () => {
  const server = dagOf('plot close[15000]', N_MAX_SERVER);
  const other = dagOf('plot ema(close, 20)');
  const rejected = compileMergedDagWasm([server, other]);
  assert.equal(rejected.ok, false, 'défaut navigateur : rejet propre');
  const c = compileMergedDagWasm([server, other], { nMax: N_MAX_SERVER });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assertSlicesLaw([server, other], c.mod, c.scripts, mkData(220, 0xabcb), undefined, N_MAX_SERVER);
});

test('merged compile — déterminisme : double compile ⇒ octets identiques', () => {
  const dags = [dagOf('plot sma(close, 12) * 1'), dagOf('plot sum(close, 12)')];
  const c1 = compileMergedDagWasm(dags);
  const c2 = compileMergedDagWasm(dags);
  assert.ok(c1.ok && c2.ok);
  assert.deepEqual([...c1.mod.bytes], [...c2.mod.bytes]);
});

test('merged compile — TOTALITÉ : opts forgées ⇒ RunError propre', () => {
  const A = dagOf('plot close');
  assert.equal(compileMergedDagWasm([A], { capacity: -1 }).ok, false);
  assert.equal(compileMergedDagWasm([A], { inputsPerScript: 'nope' }).ok, false);
  assert.equal(compileMergedDagWasm([A], { inputsPerScript: [{ notAMap: 1 }] }).ok, false);
  assert.equal(compileMergedDagWasm([null]).ok, false);
  assert.equal(compileMergedDagWasm([]).ok, false);
});

test('merged compile — la borne maxNodes d’emitDagWasm est CLAMPÉE (jamais d’affaiblissement anti-DoS)', () => {
  // opts = surface forgée : un maxNodes géant (1e9/NaN/Infinity) ne doit JAMAIS élargir la
  // garde au-delà de N_ACTIVE_MAX×MAX_NODES — un dag > borne globale reste rejeté.
  const { emitDagWasm } = wasmMod;
  const big = {
    nodes: new Array(N_ACTIVE_MAX * MAX_NODES + 1).fill(null).map((_, i) => ({ id: i, o: { op: 'const', v: i }, deps: [], paramDeps: [], naClass: 'pure', from: 0, to: 0 })),
    sinks: [],
    memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] },
  };
  // 1e9 (fini) → clampé à N_ACTIVE_MAX×MAX_NODES ; Infinity/NaN (non-finis) → retombent sur
  // la borne PAR-SCRIPT MAX_NODES (encore plus strict) — dans TOUS les cas le dag géant est
  // rejeté. Bornes RELATIVES au budget (fixture bump-proof).
  for (const [forged, bound] of [[1e9, N_ACTIVE_MAX * MAX_NODES], [Infinity, MAX_NODES], [NaN, MAX_NODES]]) {
    const r = emitDagWasm(big, { maxNodes: forged });
    assert.ok('error' in r, `maxNodes=${forged} : rejet attendu`);
    assert.match(r.error, new RegExp(`maxNodes \\(${bound}\\)`), `borne clampée — reçu : ${'error' in r ? r.error : ''}`);
  }
});

test('merged compile — finding pass-2 : délai serveur × motif T1 dans le SET — partage actif, zéro optDiag', () => {
  const A = dagOf('plot sma(close, 20) * 1\nplot sum(close, 20)');
  const B = dagOf('plot close[15000]', N_MAX_SERVER);
  const c = compileMergedDagWasm([A, B], { nMax: N_MAX_SERVER });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined, 'optimiseur ARMÉ sur cible serveur (post-shape hérite du nMax)');
  assertSlicesLaw([A, B], c.mod, c.scripts, mkData(200, 0xabcd), undefined, N_MAX_SERVER);
});

test('merged compile — finding pass-2 (axe maxNodes) : un merged > 1024 nœuds optimisable reste ARMÉ', () => {
  // même classe que l'axe nMax : le post-shape de l'optimiseur au MAX_NODES par-script
  // faux-rejetait un merged légitime > 1024 nœuds ⇒ optimiseur du set désarmé en silence.
  const at = { from: 0, to: 0 };
  const mkBig = (salt) => {
    const nodes = [{ id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [], naClass: 'source', ...at }];
    // motif mul-one en tête : const 1 + mul (la règle mord ⇒ le pipeline s'exerce)
    nodes.push({ id: 1, o: { op: 'const', v: 1 }, deps: [], paramDeps: [], naClass: 'pure', ...at });
    nodes.push({ id: 2, o: { op: 'bin', o: '*' }, deps: [0, 1], paramDeps: [], naClass: 'propagate', ...at });
    let prev = 2;
    for (let i = 3; i < 700; i += 2) {
      nodes.push({ id: i, o: { op: 'const', v: salt + i + 0.5 }, deps: [], paramDeps: [], naClass: 'pure', ...at });
      nodes.push({ id: i + 1, o: { op: 'bin', o: '+' }, deps: [prev, i], paramDeps: [], naClass: 'propagate', ...at });
      prev = i + 1;
    }
    const sinks = [{ s: 'plot', deps: [prev], label: null, kinds: [undefined], names: [null], ...at }];
    return { nodes, sinks, memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] } };
  };
  const A = mkBig(1000), B = mkBig(9000); // salts disjoints ⇒ pas de CSE cross-script ⇒ merged ~1400 nœuds
  const c = compileMergedDagWasm([A, B]);
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined, 'optimiseur ARMÉ sur le merged > 1024 nœuds');
  const data = mkData(120, 0xabce);
  assertSlicesLaw([A, B], c.mod, c.scripts, data, undefined);
});

test('P2.11 merged — scripts FUSÉS mergés (durcissement scellage) : CSE cross-script sur un cmp fusé, gate PAR SCRIPT verte, tranches ≡ solo', () => {
  // Le merged n'exerçait la fusion cmp→consommateur dans AUCUN test (relevé revue A
  // passe 1). Cas dur inclus : les scripts 0 et 2 portent le MÊME cmp `close > open` —
  // la CSE cross-script le dédupe en UN cmp fusé dont les consommateurs vivent dans
  // DEUX tranches ; chaque tranche doit rester byte-≡ à SON oracle solo (qui, lui,
  // calcule son propre cmp). La gate merged embarquée (batch+live+mixte par script)
  // tourne au compile — assertSlicesLaw re-prouve sur données fraîches.
  const dags = [
    dagOf('c = close > open\nplot c\nplot c ? high : low\nplot not c\nplot (c and (volume > 500)) ? close : low'),
    dagOf('plot ema(close, 20)\nplot sma(volume, 7)'),
    dagOf('plot ((close > open) or (volume > 500)) ? high : low'),
  ];
  const c = compileMergedDagWasm(dags);
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined, 'nominal (aucun fallback O0)');
  assert.equal(c.scripts.length, 3);
  assertSlicesLaw(dags, c.mod, c.scripts, mkData(300, 0xf05e), undefined);
});
