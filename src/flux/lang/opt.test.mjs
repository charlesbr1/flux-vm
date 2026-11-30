// src/flux/lang/opt.test.mjs — §7.1 M0 : l'infrastructure de l'optimiseur (pipeline de passes).
// La table de production T1_RULES est VIDE en M0 : chaque comportement est exercé par
// INJECTION de règles-témoins — la preuve porte sur le moteur (identité stricte, rebuild
// hash-consé, cascade CSE, terminaison bornée, totalité, gardes ABI), pas sur des règles.
import { test } from 'node:test';
import { MAX_NODES, N_ACTIVE_MAX } from './limits.ts'; // bornes du clamp, fixtures RELATIVES au budget
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, planMemory } from './dag.ts';
import { runDag } from './interp.ts';
import { optimizeDag, T1_RULES } from './opt.ts';
import { validateDagShape } from './dag-validate.ts';
import { compileDagWasm, compileDagWasmPack } from './wasm.ts';

/** colonnes hôtes synthétiques déterministes (M3b-2). */
function mkData(n, seed) {
  const rnd = mulberryTop(seed);
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n);
  const low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  let px = 100;
  for (let i = 0; i < n; i++) {
    px = Math.max(1, px + (rnd() - 0.5) * 3);
    time[i] = 1e9 + i * 60; open[i] = px; close[i] = Math.max(1, px + (rnd() - 0.5));
    high[i] = Math.max(open[i], close[i]) + rnd(); low[i] = Math.max(0.5, Math.min(open[i], close[i]) - rnd());
    volume[i] = 500 + rnd() * 900;
  }
  return { time, open, high, low, close, volume };
}
function mulberryTop(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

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

// séries hostiles déterministes (mulberry32, graine ≠ corpus de gate) : trous, ±Inf, −0, ties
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
function mkHostile(n, seed = 4242) {
  const rnd = mulberry(seed);
  const close = new Float64Array(n), open = new Float64Array(n);
  const high = new Float64Array(n), low = new Float64Array(n);
  const volume = new Float64Array(n), time = new Float64Array(n);
  let p = 987.25;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.03));
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 100 + rnd() * 900; time[i] = 1700000000 + i * 300;
    const r = rnd();
    if (i > 6 && r < 0.05) close[i] = NaN;
    else if (i > 6 && r < 0.07) close[i] = i % 2 ? Infinity : -Infinity;
    else if (i > 6 && r < 0.09) close[i] = -0;
  }
  return { time, open, high, low, close, volume };
}

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
/** interp(dagA) ≡ interp(dagB), bit-à-bit sur toutes les colonnes de sinks (LA loi §7.1). */
function assertSameSemantics(dagA, dagB, data, inputsA, inputsB) {
  const ra = runDag(dagA, data, inputsA);
  const rb = runDag(dagB, data, inputsB);
  assert.ok(ra.ok, ra.ok ? '' : ra.error);
  assert.ok(rb.ok, rb.ok ? '' : rb.error);
  assert.equal(rb.sinks.length, ra.sinks.length, 'nombre de sinks');
  for (let s = 0; s < ra.sinks.length; s++) {
    assert.equal(rb.sinks[s].columns.length, ra.sinks[s].columns.length, `sink ${s} : nb colonnes`);
    for (let c = 0; c < ra.sinks[s].columns.length; c++) {
      const a = u64(ra.sinks[s].columns[c]), b = u64(rb.sinks[s].columns[c]);
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) assert.fail(`sink ${s} col ${c} barre ${i} : O0 ${a[i].toString(16)} ≠ opt ${b[i].toString(16)}`);
      }
    }
  }
}

// ── règles-témoins (test-only) ──────────────────────────────────────────────

/** alias : x*1 → x (bit-exact IEEE : mul par 1.0 = identité, NaN compris). */
const RULE_MUL1 = {
  name: 'mul-one',
  why: 'IEEE-754 : x×1 = x pour tout x (finis, ±0, ±Inf, NaN→NaN canonicalisé pareil).',
  rewrite(v, b) {
    if (v.node.o.op !== 'bin' || v.node.o.o !== '*') return null;
    const l = b.nodeAt(v.deps[0]), r = b.nodeAt(v.deps[1]);
    if (r.o.op === 'const' && r.o.v === 1) return v.deps[0];
    if (l.o.op === 'const' && l.o.v === 1) return v.deps[1];
    return null;
  },
};

/** constructrice : x+x → 2*x (bit-exact : 2x est exact en IEEE, même arrondi que x+x). */
const RULE_XPLUSX = {
  name: 'x-plus-x',
  why: 'IEEE-754 : x+x et 2×x sont la MÊME opération arrondie (doublement = exposant+1).',
  rewrite(v, b) {
    if (v.node.o.op !== 'bin' || v.node.o.o !== '+') return null;
    if (v.deps[0] !== v.deps[1]) return null;
    const two = b.cst(2, { from: v.node.from, to: v.node.to });
    return b.node({ op: 'bin', o: '*' }, [two, v.deps[0]], [], v.node.naClass, { from: v.node.from, to: v.node.to }, v.node.kind);
  },
};

/** ping-pong (TERMINAISON seulement) : a+b → b+a, matche toujours ⇒ jamais de point fixe. */
const RULE_SWAP = {
  name: 'swap-add',
  why: 'commutativité de + (bit-safe, inutile en prod — témoin de borne maxPasses).',
  rewrite(v, b) {
    if (v.node.o.op !== 'bin' || v.node.o.o !== '+') return null;
    return b.node({ op: 'bin', o: '+' }, [v.deps[1], v.deps[0]], [], v.node.naClass, { from: v.node.from, to: v.node.to }, v.node.kind);
  },
};

test('opt — M1+Q3+Q4 : la table de production porte les 10 règles (noms uniques, why = argument écrit)', () => {
  // Q3 (P1.3) : + det-const-fold — la libm AS embarquée exécutée à la compilation.
  // Q4 (P2.2, batch T1 #1) : + const-fold-mirror (source unique foldPureOp du lowering),
  // div-pow2 (±2^k exacts), not-cmp (3-valué), not-not-bool et select-b10 (domaine booléen prouvé)
  assert.deepEqual(T1_RULES.map((r) => r.name), ['mul-one', 'div-one', 'neg-neg', 'sma-to-sum', 'det-const-fold',
    'const-fold-mirror', 'div-pow2', 'not-cmp', 'not-not-bool', 'select-b10']);
  for (const r of T1_RULES) assert.ok(r.why.length > 30, `${r.name} : obligation de preuve écrite`);
  assert.equal(new Set(T1_RULES.map((r) => r.name)).size, T1_RULES.length, 'noms uniques (clés de hits)');
});

test('opt — identité STRICTE : rules:[] ⇒ le dag d’ORIGINE par référence, remap i→i (fast-path)', () => {
  for (const src of ['plot ema(close, 20)', 'k = input(20, 5..50)\nplot sma(close, k)', 'plot close * 1']) {
    const dag = dagOf(src);
    const r = optimizeDag(dag, { rules: [] });
    assert.equal(r.dag, dag, 'MÊME référence (fast-path)');
    assert.equal(r.changed, false);
    assert.equal(r.stats.failed, undefined);
    assert.equal(r.remap.size, dag.nodes.length);
    for (const n of dag.nodes) assert.equal(r.remap.get(n.id), n.id);
  }
});

test('opt — identité de la TABLE DE PROD sur un programme sans motif (point fixe par référence)', () => {
  for (const src of ['plot ema(close, 20)\nplot rsi(close, 14)', 'plot wma(close, 9) - stdev(close, 12)']) {
    const dag = dagOf(src);
    const r = optimizeDag(dag); // T1_RULES
    assert.equal(r.dag, dag, 'aucune règle ne mord ⇒ identité par référence');
    assert.equal(r.changed, false);
  }
});

test('opt — identité au POINT FIXE : règles présentes, zéro match ⇒ dag d’origine par référence', () => {
  const dag = dagOf('plot ema(close, 20)\nplot rsi(close, 14)');
  const r = optimizeDag(dag, { rules: [RULE_MUL1] });
  assert.equal(r.dag, dag, 'zéro hit + zéro compaction ⇒ identité par référence');
  assert.equal(r.changed, false);
  assert.equal(r.stats.passes, 1, 'une passe de constat suffit');
});

test('opt — alias x*1→x : nœuds réduits, sink recâblé, sémantique BIT-IDENTIQUE (hostile)', () => {
  const dag = dagOf('plot ema(close, 20) * 1');
  const r = optimizeDag(dag, { rules: [RULE_MUL1] });
  assert.equal(r.changed, true);
  assert.equal(r.stats.hits['mul-one'], 1);
  assert.ok(r.dag.nodes.length < dag.nodes.length, `${r.dag.nodes.length} < ${dag.nodes.length}`);
  assert.equal(r.dag.nodes.filter((n) => n.o.op === 'const').length, 1, 'le const 1 du mul est mort ; reste le const 20');
  assert.equal(r.dag.nodes[r.dag.sinks[0].deps[0]].o.op, 'kernel', 'le sink pointe l’ema directement');
  assert.equal(validateDagShape(r.dag), null);
  assertSameSemantics(dag, r.dag, mkHostile(300));
  // remap : l'ema d'origine (id 2 : src, const20, kernel, const1, mul) → sa position opt
  const emaO0 = dag.nodes.find((n) => n.o.op === 'kernel').id;
  assert.equal(r.dag.nodes[r.remap.get(emaO0)].o.op, 'kernel');
});

test('opt — CASCADE CSE : l’alias rend deux ema identiques ⇒ fusion structurelle gratuite', () => {
  const dag = dagOf('a = ema(close * 1, 20)\nb = ema(close, 20)\nplot a - b');
  assert.equal(dag.nodes.filter((n) => n.o.op === 'kernel').length, 2, 'O0 : deux ema distincts');
  const r = optimizeDag(dag, { rules: [RULE_MUL1] });
  assert.equal(r.changed, true);
  assert.equal(r.dag.nodes.filter((n) => n.o.op === 'kernel').length, 1, 'opt : UN ema (cascade)');
  const bin = r.dag.nodes.find((n) => n.o.op === 'bin' && n.o.o === '-');
  assert.equal(bin.deps[0], bin.deps[1], 'a−b lit deux fois le MÊME nœud');
  assertSameSemantics(dag, r.dag, mkHostile(300, 777));
});

test('opt — règle CONSTRUCTRICE x+x→2*x : b.node/b.cst, hash-consing des nœuds neufs', () => {
  const dag = dagOf('plot (close + close)\nplot (volume + volume)');
  const r = optimizeDag(dag, { rules: [RULE_XPLUSX] });
  assert.equal(r.changed, true);
  assert.equal(r.stats.hits['x-plus-x'], 2);
  const consts = r.dag.nodes.filter((n) => n.o.op === 'const');
  assert.equal(consts.length, 1, 'le const 2 est PARTAGÉ entre les deux réécritures (CSE)');
  assert.equal(consts[0].o.v, 2);
  assertSameSemantics(dag, r.dag, mkHostile(300, 555));
});

test('opt — TERMINAISON : règle ping-pong (swap commutatif) ⇒ borne maxPasses, TOTAL, shape valide', () => {
  const dag = dagOf('plot close + open');
  const r = optimizeDag(dag, { rules: [RULE_SWAP], maxPasses: 5 });
  assert.equal(r.stats.passes, 5, 'la borne coupe le ping-pong');
  assert.equal(r.stats.failed, undefined);
  assert.equal(validateDagShape(r.dag), null);
  assertSameSemantics(dag, r.dag, mkHostile(200, 99)); // le swap est bit-safe (commutativité)
});

test('opt — TOTALITÉ : règle qui JETTE ⇒ identité + failed (jamais un throw)', () => {
  const dag = dagOf('plot close * 1');
  const boom = { name: 'boom', why: 'témoin', rewrite() { throw new Error('kaboom'); } };
  const r = optimizeDag(dag, { rules: [boom] });
  assert.equal(r.dag, dag, 'identité par référence');
  assert.equal(r.changed, false);
  assert.match(r.stats.failed, /kaboom/);
});

test('opt — TOTALITÉ : règle qui rend un id HORS graphe ⇒ identité + failed', () => {
  const dag = dagOf('plot close * 1');
  const bad = { name: 'bad-id', why: 'témoin', rewrite: () => 99999 };
  const r = optimizeDag(dag, { rules: [bad] });
  assert.equal(r.dag, dag);
  assert.match(r.stats.failed, /bad-id/);
});

test('opt — garde ABI : une passe qui TUE un knob est écartée (identité + failed)', () => {
  // règle délibérément absurde : aliase tout kernel vers sa série d'entrée ⇒ l'input de
  // longueur meurt au sweep ⇒ le schéma de params changerait ⇒ ÉCARTÉE par la garde.
  const killKernel = { name: 'kill-kernel', why: 'témoin ABI', rewrite: (v) => (v.node.o.op === 'kernel' ? v.deps[0] : null) };
  const dag = dagOf('plot sma(close, input(20, 5..50))');
  const r = optimizeDag(dag, { rules: [killKernel] });
  assert.equal(r.dag, dag, 'identité par référence');
  assert.equal(r.changed, false);
  assert.match(r.stats.failed, /knob/);
});

test('opt — garde ABI : une passe qui FUSIONNE deux knobs (alias input→input) est écartée', () => {
  // règle absurde : aliase tout input SUIVANT vers le premier input déjà ÉMIS ⇒ deux
  // réglages distincts fusionneraient — la garde bijective doit l'écarter.
  const mergeInputs = {
    name: 'merge-inputs',
    why: 'témoin ABI (fusion de réglages interdite)',
    rewrite(v, b) {
      if (v.node.o.op !== 'input') return null;
      for (let i = 0; ; i++) {
        const n = b.nodeAt(i);
        if (n === undefined) return null; // aucun input émis encore : celui-ci passe
        if (n.o.op === 'input') return i; // alias du knob courant sur le premier émis
      }
    },
  };
  const dag = dagOf('a = input(14)\nb = input(14)\nplot close * a + close * b');
  const r = optimizeDag(dag, { rules: [mergeInputs] });
  assert.equal(r.dag, dag, 'identité par référence');
  assert.match(r.stats.failed, /fusionne/);
});

test('opt — les nœuds input ne sont JAMAIS fusionnés par le rebuild (deux input(14) distincts)', () => {
  const dag = dagOf('a = input(14)\nb = input(14)\nplot close * a + close * b');
  assert.equal(dag.nodes.filter((n) => n.o.op === 'input').length, 2);
  // règle sans rapport (aucun match) MAIS qui force un rebuild complet via un hit ailleurs
  const dag2 = dagOf('a = input(14)\nb = input(14)\nplot (close * a + close * b) * 1');
  const r = optimizeDag(dag2, { rules: [RULE_MUL1] });
  assert.equal(r.changed, true);
  assert.equal(r.dag.nodes.filter((n) => n.o.op === 'input').length, 2, 'toujours deux knobs');
  assertSameSemantics(dag2, r.dag, mkHostile(200, 31), new Map(), new Map());
});

test('opt — stabilité ABI : l’ordre relatif des knobs survivants est PRÉSERVÉ (cells stables)', () => {
  const dag = dagOf('p = input(9, 2..30)\nq = input(21, 5..60)\nplot ema(close, p) * 1 - ema(close, q)');
  const defsO0 = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.o.def);
  const r = optimizeDag(dag, { rules: [RULE_MUL1] });
  assert.equal(r.changed, true);
  const defsOpt = r.dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.o.def);
  assert.deepEqual(defsOpt, defsO0, 'même séquence de knobs (9 puis 21) ⇒ mêmes cells');
  // le remap restreint aux INPUTS est strictement croissant (l'invariant ABI : les cells du
  // bloc de params suivent l'ordre des ids — un alias, lui, pointe légitimement en arrière)
  const inputPairs = [...r.remap]
    .filter(([o]) => dag.nodes[o].o.op === 'input')
    .sort((a, b) => a[0] - b[0]);
  assert.equal(inputPairs.length, 2);
  for (let i = 1; i < inputPairs.length; i++) assert.ok(inputPairs[i][1] > inputPairs[i - 1][1], 'ordre des knobs préservé');
});

test('opt — remap COMPOSÉ (passe∘sweep) : un input DÉCALÉ garde un remap exact et bijectif', () => {
  // Finding pass-1 (MED) : compose() n'était couvert que par des cas où old===new pour les
  // ids surveillés — une composition cassée (next.get(o) au lieu de next.get(mid)) PERDAIT
  // les entrées dès qu'un id bougeait, déclenchant un FAUX rejet de la garde ABI (opt jeté,
  // sous-performance silencieuse). Ce cas force : nœuds morts AVANT l'input dans l'ordre
  // (neg-chain réduite par règle) ⇒ l'id de l'input BOUGE entre O0 et opt (o ≠ mid au sweep).
  const NEGNEG = {
    name: 'neg-neg',
    why: 'IEEE-754 : la négation est un flip du bit de signe, involutive (±0/±Inf/NaN compris).',
    rewrite(v, b) {
      if (v.node.o.op !== 'neg') return null;
      const d = b.nodeAt(v.deps[0]);
      return d.o.op === 'neg' ? d.deps[0] : null;
    },
  };
  const src = 'plot -(-(-(-(-(-close)))))\np = input(20, 5..50)\nplot sma(close, p)';
  const dag = dagOf(src);
  const inputO0 = dag.nodes.find((n) => n.o.op === 'input').id;
  assert.ok(inputO0 > 2, `l'input vient APRÈS la neg-chain (id ${inputO0})`);
  const r = optimizeDag(dag, { rules: [NEGNEG] });
  assert.equal(r.changed, true, r.stats.failed ?? 'changed attendu');
  assert.equal(r.stats.failed, undefined);
  const inputOpt = r.remap.get(inputO0);
  assert.notEqual(inputOpt, undefined, 'le remap composé ne PERD pas l’input');
  assert.ok(inputOpt < inputO0, `l'id a bougé (${inputO0} → ${inputOpt}) — o ≠ mid exercé`);
  const n = r.dag.nodes[inputOpt];
  assert.equal(n.o.op, 'input', 'l’image est bien le nœud input');
  assert.equal(n.o.def, 20, 'le BON input (def 20)');
  assertSameSemantics(dag, r.dag, mkHostile(250, 606));
});

test('opt — dag FORGÉ non-CSE-é : le rebuild NORMALISE (compaction sans hit de règle)', () => {
  // deux const 5 dupliqués + un nœud mort — construit à la main (l'API publique accepte un dag forgé)
  const at = { from: 0, to: 0 };
  const nodes = [
    { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [], naClass: 'source', ...at },
    { id: 1, o: { op: 'const', v: 5 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
    { id: 2, o: { op: 'const', v: 5 }, deps: [], paramDeps: [], naClass: 'pure', ...at }, // duplicata
    { id: 3, o: { op: 'bin', o: '+' }, deps: [0, 1], paramDeps: [], naClass: 'propagate', ...at },
    { id: 4, o: { op: 'bin', o: '+' }, deps: [0, 2], paramDeps: [], naClass: 'propagate', ...at }, // ≡ id 3 après CSE
    { id: 5, o: { op: 'neg' }, deps: [3], paramDeps: [], naClass: 'propagate', ...at },
  ];
  const sinks = [{ s: 'plot', deps: [3, 4], label: null, kinds: [undefined, undefined], names: [null, null], ...at }];
  const forged = { nodes, sinks, memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] } };
  const r = optimizeDag(forged, { rules: [RULE_MUL1] }); // aucune règle ne matche — compaction seule
  assert.equal(r.changed, true);
  assert.equal(r.dag.nodes.length, 3, 'src + const + UN bin (duplicata fusionné, neg mort balayé)');
  assert.equal(r.dag.sinks[0].deps[0], r.dag.sinks[0].deps[1], 'les deux colonnes pointent le même nœud');
  assert.equal(validateDagShape(r.dag), null);
});

test('opt — déterminisme : double run ⇒ graphes STRICTEMENT identiques (JSON)', () => {
  const dag = dagOf('a = ema(close * 1, 20)\nplot a + a');
  const r1 = optimizeDag(dag, { rules: [RULE_MUL1, RULE_XPLUSX] });
  const r2 = optimizeDag(dag, { rules: [RULE_MUL1, RULE_XPLUSX] });
  assert.equal(JSON.stringify(r1.dag.nodes), JSON.stringify(r2.dag.nodes));
  assert.equal(JSON.stringify(r1.dag.sinks), JSON.stringify(r2.dag.sinks));
  assert.equal(JSON.stringify(r1.dag.memPlan), JSON.stringify(r2.dag.memPlan));
  assert.deepEqual([...r1.remap], [...r2.remap]);
});

test('opt — memPlan re-planifié sur le graphe optimisé (A13 cohérent post-passes)', () => {
  const dag = dagOf('plot ema(close, 20) * 1');
  const r = optimizeDag(dag, { rules: [RULE_MUL1] });
  assert.equal(r.changed, true);
  assert.equal(r.dag.memPlan.slotOf.length, r.dag.nodes.length, 'un slot par nœud survivant');
  assert.ok(r.dag.memPlan.valueSlots <= r.dag.nodes.length);
  const kernelState = r.dag.memPlan.statePerNode.find((s) => r.dag.nodes[s.id].o.op === 'kernel');
  assert.equal(kernelState.cells, 3, 'ema : carry+run+sum (source unique stateCellsOf)');
});

test('opt — DoS : règle constructrice EXPONENTIELLE ⇒ budget de rebuild coupe (identité + failed, jamais OOM)', () => {
  // x → (x'+x') sur chaque neg : chaque passe ~double le graphe ; sans plafond dans
  // Rebuild.node, l'explosion arrive PENDANT les passes (le validateDagShape final serait
  // trop tard). Le filet MAX_NODES×64 (miroir de Lower.node) convertit en identité+failed.
  let saltCounter = 0;
  const EXPLODE = {
    name: 'explode',
    why: 'témoin DoS (croissance exponentielle par passe)',
    rewrite(v, b) {
      if (v.node.o.op !== 'neg') return null;
      const at = { from: v.node.from, to: v.node.to };
      // chaque neg → DEUX negs frais saltés (consts uniques ⇒ zéro CSE) : #negs double
      // à chaque passe ⇒ l'explosion arrive PENDANT une passe, pas au check final
      const mk = () => {
        const s = b.cst(++saltCounter + 0.5, at);
        const ax = b.node({ op: 'bin', o: '+' }, [v.deps[0], s], [], 'propagate', at);
        return b.node({ op: 'neg' }, [ax], [], 'propagate', at);
      };
      return b.node({ op: 'bin', o: '+' }, [mk(), mk()], [], 'propagate', at);
    },
  };
  const dag = dagOf('plot -close\nplot -open\nplot -volume\nplot -(high)\nplot -(low)');
  const r = optimizeDag(dag, { rules: [EXPLODE], maxPasses: 64 });
  assert.equal(r.dag, dag, 'identité par référence');
  assert.equal(r.changed, false);
  assert.match(r.stats.failed, /budget de rebuild/);
});

test('opt — TOTALITÉ (pass-B HIGH) : dag null-ish forgé ⇒ identité + failed, JAMAIS un throw', () => {
  for (const forged of [null, undefined, { nodes: null, sinks: [] }, { nodes: [], sinks: null }, 42, 'dag']) {
    const r = optimizeDag(forged, { rules: [RULE_MUL1] }); // règles présentes : le chemin complet
    assert.equal(r.dag, forged, 'identité (même la valeur forgée)');
    assert.equal(r.changed, false);
    assert.match(r.stats.failed, /forgé/);
    const r2 = optimizeDag(forged); // table vide (chemin M0)
    assert.equal(r2.changed, false);
    assert.match(r2.stats.failed, /forgé/);
  }
});

test('opt — le CLAMP maxNodes d’optimizeDag (finding pass-3 : mutant survivant tué)', () => {
  // API publique : optimizeDag(dag, {maxNodes: 1e9}) ne doit JAMAIS élargir le post-shape
  // au-delà de N_ACTIVE_MAX×MAX_NODES — miroir du test emitDagWasm. Fixture RELATIVE au budget.
  // ARBRE BINAIRE large (profondeur ~13, TOUT vivant — une chaîne profonde exploserait la
  // call-stack du sweep AVANT le post-shape et ne discriminerait pas le mutant)
  const at = { from: 0, to: 0 };
  const nodes = [
    { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [], naClass: 'source', ...at },
    { id: 1, o: { op: 'const', v: 1 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
    { id: 2, o: { op: 'bin', o: '*' }, deps: [0, 1], paramDeps: [], naClass: 'propagate', ...at }, // motif mul-one
  ];
  let level = [2];
  // feuilles = close + const_i : IMPLIABLES (série+const — depuis Q4, const-fold-mirror
  // plierait un arbre const/const en cascade et ferait passer le post-shape SOUS la
  // borne : la prémisse « arbre large TOUT vivant » exige des séries)
  const GLOBAL = N_ACTIVE_MAX * MAX_NODES;
  for (let i = 0; i < Math.ceil(GLOBAL / 3) + 60; i++) {
    nodes.push({ id: nodes.length, o: { op: 'const', v: i + 3.5 }, deps: [], paramDeps: [], naClass: 'pure', ...at });
    nodes.push({ id: nodes.length, o: { op: 'bin', o: '+' }, deps: [0, nodes.length - 1], paramDeps: [], naClass: 'propagate', ...at });
    level.push(nodes.length - 1);
  }
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i + 1 < level.length; i += 2) {
      nodes.push({ id: nodes.length, o: { op: 'bin', o: '+' }, deps: [level[i], level[i + 1]], paramDeps: [], naClass: 'propagate', ...at });
      next.push(nodes.length - 1);
    }
    if (level.length % 2 === 1) next.push(level[level.length - 1]);
    level = next;
  }
  assert.ok(nodes.length > GLOBAL, `arbre ${nodes.length} nœuds > ${GLOBAL}`);
  const dag = { nodes, sinks: [{ s: 'plot', deps: [level[0]], label: null, kinds: [undefined], names: [null], ...at }], memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] } };
  const r = optimizeDag(dag, { maxNodes: 1e9 });
  assert.equal(r.changed, false, 'écarté (identité)');
  assert.match(r.stats.failed ?? '', new RegExp(String(N_ACTIVE_MAX * MAX_NODES)), `la borne clampée mord — reçu : ${r.stats.failed}`);
});

// ── M3b-2 (§9.3) : ordering par libération ──────────────────────────────────

// peigne : 12 termes indépendants calculés PUIS sommés — l'ordre du lowering matérialise
// les 12 avant la cascade de + (pic ~12) ; le glouton intercale terme/somme (pic ~3)
const COMB_SRC = (() => {
  const L = [];
  for (let i = 1; i <= 12; i++) L.push(`t${i} = close * ${i} + open / ${i + 1}`);
  L.push(`plot ${Array.from({ length: 12 }, (_, i) => `t${i + 1}`).join(' + ')}`);
  return L.join('\n');
})();

test('M3b-2 — gain STRICT sur le peigne : pic O1 < pic O0, valeurs byte-exactes (gate I7 déjà passé)', () => {
  const dag = dagOf(COMB_SRC);
  const picO0 = planMemory(dag.nodes, dag.sinks).valueSlots;
  const r = optimizeDag(dag);
  assert.equal(r.stats.failed, undefined, JSON.stringify(r.stats));
  assert.equal(r.changed, true, 'l\'ordering doit permuter le peigne');
  assert.equal(r.stats.hits['~order'], 1, 'le hit ~order doit être compté');
  const picO1 = r.dag.memPlan.valueSlots;
  assert.ok(picO1 < picO0, `pic ${picO1} pas < ${picO0}`);
  // mesuré : 16 → 7 (glouton non-optimal — NP-dur — mais gain substantiel exigé)
  assert.ok(picO1 <= picO0 - 5, `pic ${picO1} vs O0 ${picO0} — gain insuffisant`);
  // la compile complète re-prouve les VALEURS (gate interp O0 vs wasm ordonné)
  const c = compileDagWasm(dag, { capacity: 64 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined);
});

test('M3b-2 — never-worse (I-M3-3) : sur corpus varié le pic O1 ≤ pic O0, TOUJOURS', () => {
  const corpus = [
    'plot sma(close, 14)',
    'plot ema(close, 9) + sma(close, 21) * 1',
    'i = input(14, 2..50)\nplot rsi(close, i)',
    'm = macd(close)\nplot m.macd + m.signal',
    'b = bollinger(close, 20)\nplot b.upper - b.lower',
    's0 = close > open\nplot s0 ? highest(close, 10) : lowest(close, 10)',
    'plot cum(close) / cum(volume) * volume',
    'plot close[3] + wma(close, 7) - stdev(close, 12)',
    COMB_SRC,
    'plot close + open + high + low',
  ];
  for (const src of corpus) {
    const dag = dagOf(src);
    const picO0 = planMemory(dag.nodes, dag.sinks).valueSlots;
    const r = optimizeDag(dag);
    assert.equal(r.stats.failed, undefined, src);
    const picO1 = (r.changed ? r.dag : dag).memPlan?.valueSlots ?? planMemory((r.changed ? r.dag : dag).nodes, (r.changed ? r.dag : dag).sinks).valueSlots;
    assert.ok(picO1 <= picO0, `${src.split('\n')[0]} : pic O1 ${picO1} > O0 ${picO0}`);
  }
});

test('M3b-2 — déterminisme (I-M3-4) : deux optimisations ⇒ mêmes nœuds, mêmes octets', () => {
  const dag1 = dagOf(COMB_SRC), dag2 = dagOf(COMB_SRC);
  const r1 = optimizeDag(dag1), r2 = optimizeDag(dag2);
  assert.deepEqual(
    r1.dag.nodes.map((n) => [n.id, n.o.op, ...n.deps]),
    r2.dag.nodes.map((n) => [n.id, n.o.op, ...n.deps]),
  );
  const c1 = compileDagWasm(dag1, { capacity: 64 });
  const c2 = compileDagWasm(dag2, { capacity: 64 });
  assert.ok(c1.ok && c2.ok);
  assert.equal(Buffer.from(c1.mod.bytes).toString('hex'), Buffer.from(c2.mod.bytes).toString('hex'), 'octets identiques');
});

test('M3b-2 — changed=true quand SEUL l\'ordering agit (règle qui ne matche jamais)', () => {
  const noop = { name: 'noop', why: 'test', rewrite: () => null };
  const dag = dagOf(COMB_SRC);
  const r = optimizeDag(dag, { rules: [noop] });
  assert.equal(r.stats.failed, undefined);
  assert.equal(r.changed, true, 'le chemin zéro-hit doit quand même ordonner');
  assert.equal(r.stats.hits['~order'], 1);
  assert.ok(r.dag.memPlan.valueSlots < planMemory(dag.nodes, dag.sinks).valueSlots);
  // et le remap est une bijection totale (permutation pure, aucun DCE dans ce chemin)
  assert.equal(r.remap.size, dag.nodes.length);
  assert.equal(new Set(r.remap.values()).size, dag.nodes.length);
});

test('M3b-2 — l\'ordre RELATIF des inputs est préservé (invariant cells du bloc de params)', () => {
  const L = ['a = input(3, 1..10)', 'b = input(7, 1..20)', 'c = input(11, 1..30)'];
  for (let i = 1; i <= 8; i++) L.push(`t${i} = close * ${i}`);
  L.push('plot sma(close, a) + ema(close, b) + wma(close, c) + t1 + t2 + t3 + t4 + t5 + t6 + t7 + t8');
  const dag = dagOf(L.join('\n'));
  const r = optimizeDag(dag);
  assert.equal(r.stats.failed, undefined);
  const target = r.changed ? r.dag : dag;
  const inputsO0 = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  const imgs = inputsO0.map((id) => (r.changed ? r.remap.get(id) : id));
  for (let k = 1; k < imgs.length; k++) assert.ok(imgs[k] > imgs[k - 1], `inputs réordonnés : ${imgs.join(',')}`);
  for (const img of imgs) assert.equal(target.nodes[img].o.op, 'input');
});

test('M3b-2 — knobs pilotables APRÈS ordering : setParams par id O0 change le résultat', () => {
  const src = (() => {
    const L = ['p = input(5, 2..30)'];
    for (let i = 1; i <= 10; i++) L.push(`t${i} = close * ${i}`);
    L.push('plot sma(close, p) + t1 + t2 + t3 + t4 + t5 + t6 + t7 + t8 + t9 + t10');
    return L.join('\n');
  })();
  const dag = dagOf(src);
  const r = optimizeDag(dag);
  assert.equal(r.changed, true);
  const c = compileDagWasmPack(dag, { capacity: 64 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const knobId = dag.nodes.find((n) => n.o.op === 'input').id;
  assert.ok(c.knobs.some((k) => k.id === knobId), 'le knob public parle id O0');
  const data = mkData(48, 0xa3);
  // contrat params : post-compile les cellules portent les DÉFAUTS (restaurés après le
  // sweep de gate — audit deferred M3) et reset() les préserve ; le produit règle
  // explicitement de toute façon (loader/service). Les deux runs règlent ici aussi.
  c.mod.reset();
  assert.equal(c.mod.setParams(new Map([[knobId, 5]])), 1);
  const st1 = c.mod.run(data);
  assert.ok(st1.ok !== false);
  const col1 = Float64Array.from(c.mod.sinkColumns()[0].columns[0]);
  c.mod.reset();
  assert.equal(c.mod.setParams(new Map([[knobId, 20]])), 1);
  c.mod.run(data);
  const col2 = c.mod.sinkColumns()[0].columns[0];
  let differ = false;
  for (let i = 0; i < col1.length; i++) if (col1[i] !== col2[i] && !(Number.isNaN(col1[i]) && Number.isNaN(col2[i]))) { differ = true; break; }
  assert.ok(differ, 'setParams(id O0) doit changer la colonne après ordering');
});

test('M3 audit deferred — post-compile pack : les cellules portent les DÉFAUTS (plus le résidu de sweep)', () => {
  const src = 'p = input(5, 2..30)\nplot sma(close, p)';
  const dag = dagOf(src);
  const c = compileDagWasmPack(dag, { capacity: 64 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const data = mkData(48, 0x77);
  c.mod.reset();
  c.mod.run(data); // AUCUN setParams — le contrat post-compile doit être les défauts
  const col = c.mod.sinkColumns()[0].columns[0];
  const oracle = runDag(dag, data, new Map()); // interp aux défauts
  const ocol = oracle.sinks[0].columns[0];
  for (let i = 0; i < col.length; i++) {
    const a = col[i], b = ocol[i];
    assert.ok(a === b || (Number.isNaN(a) && Number.isNaN(b)), `défauts non restaurés : i=${i} wasm ${a} vs interp ${b}`);
  }
});

test('opt #7 — opNames des sinks SURVIT à une réécriture qui mord (sma-to-sum sur la racine d’eom)', () => {
  const dag = dagOf('plot eom()');
  assert.deepEqual(dag.sinks[0].opNames, ['eom']);
  const r = optimizeDag(dag); // T1_RULES — eom a une racine sma ⇒ sma-to-sum réécrit le graphe
  assert.equal(r.changed, true, 'la règle doit mordre (le test perd son sens sinon)');
  assert.deepEqual(r.dag.sinks[0].opNames, ['eom'], 'stamp préservé par la copie spread des sinks');
});
