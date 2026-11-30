// src/flux/lang/opt-rules.test.mjs — M1 : les règles T1 de PRODUCTION, une par une.
// Chaque règle : (a) elle MORD sur son motif (changed, réduction attendue), (b) la LOI
// (wasm(T1) ≡ interp(O0) bit-exact — la gate du compile le prouve, on l'atteste ici sur
// données fraîches), (c) ses GARDES de domaine tiennent, (d) charte #5 pour la règle
// kernel (période max réelle, au-delà du plafond de sweep §2.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { optimizeDag } from './opt.ts';
import { foldPureOp } from './dag.ts';
import { compileDagWasm } from './wasm.ts';
import { N_MAX_SERVER } from './limits.ts';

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
  let p = 750;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.02));
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 100 + rnd() * 900; time[i] = 1700000000 + i * 300;
    const r = rnd();
    if (i > 8 && r < 0.04) close[i] = NaN;
    else if (i > 8 && r < 0.06) close[i] = i % 2 ? Infinity : -Infinity;
    else if (i > 8 && r < 0.08) close[i] = -0;
    else if (i > 8 && r < 0.09) close[i] = Number.MIN_VALUE * (1 + (i % 7));
    else if (i > 8 && r < 0.10) close[i] = Number.MAX_VALUE / (1 + (i % 5));
  }
  return { time, open, high, low, close, volume };
}

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
/** LA LOI : wasm(module servi) ≡ interp(dag-O0), bit-à-bit, sur données fraîches. */
function assertLaw(dag, mod, data, inputs) {
  const oracle = runDag(dag, data, inputs);
  const cand = mod.run(data);
  assert.ok(oracle.ok, oracle.ok ? '' : oracle.error);
  assert.ok(cand.ok, cand.ok ? '' : cand.error);
  assert.equal(cand.sinks.length, oracle.sinks.length);
  for (let s = 0; s < oracle.sinks.length; s++) {
    for (let c = 0; c < oracle.sinks[s].columns.length; c++) {
      const a = u64(oracle.sinks[s].columns[c]), b = u64(cand.sinks[s].columns[c]);
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) assert.fail(`sink ${s} col ${c} barre ${i} : O0 ${a[i].toString(16)} ≠ servi ${b[i].toString(16)}`);
      }
    }
  }
}

test('M1 mul-one/div-one : motifs composés réduits, LOI tenue, aucun fallback', () => {
  for (const src of [
    'plot ema(close, 20) * 1',
    'plot 1 * (close - open)',
    'plot (close / 1) + open * 1',
    'plot rsi(close * 1, 14) / 1',
  ]) {
    const dag = dagOf(src);
    const r = optimizeDag(dag);
    assert.equal(r.changed, true, src);
    assert.ok(r.dag.nodes.length < dag.nodes.length, `${src} : réduction`);
    const c = compileDagWasm(dag);
    assert.ok(c.ok, c.ok ? '' : c.error);
    assert.equal(c.optDiag, undefined, `${src} : nominal`);
    assertLaw(dag, c.mod, mkData(300, 0xabc1), undefined);
  }
});

test('M1 neg-neg : chaîne de négations réduite à parité, LOI tenue', () => {
  const src = 'plot -(-close)\nplot -(-(-(open)))';
  const dag = dagOf(src);
  const r = optimizeDag(dag);
  assert.equal(r.changed, true);
  assert.equal(r.dag.nodes.filter((n) => n.o.op === 'neg').length, 1, 'reste UN neg (parité impaire)');
  const c = compileDagWasm(dag);
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined);
  assertLaw(dag, c.mod, mkData(280, 0xabc2), undefined);
});

test('M1 sma-to-sum : le PARTAGE d’état — sma+sum de mêmes (x,p) fusionnent sur UN ring', () => {
  const src = 'plot sma(close, 20)\nplot sum(close, 20)';
  const dag = dagOf(src);
  const kernelsO0 = dag.nodes.filter((n) => n.o.op === 'kernel');
  assert.equal(kernelsO0.length, 2, 'O0 : sma + sum distincts');
  const stateO0 = dag.memPlan.stateCells;
  assert.equal(stateO0, (20 + 3) + (20 + 3), 'O0 : DEUX rings n+3');
  const r = optimizeDag(dag);
  assert.equal(r.changed, true);
  const kernels = r.dag.nodes.filter((n) => n.o.op === 'kernel');
  assert.equal(kernels.length, 1, 'opt : UN kernel (sum partagé)');
  assert.equal(kernels[0].o.id, 'sum');
  assert.equal(r.dag.memPlan.stateCells, 20 + 3, 'UN SEUL ring n+3 — l’état a fondu de moitié');
  const c = compileDagWasm(dag);
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined);
  assertLaw(dag, c.mod, mkData(320, 0xabc3), undefined);
});

test('M1 sma-to-sum : normalisation SANS partage aussi (sma seul → sum÷p), LOI tenue', () => {
  const src = 'plot sma(close, 14)';
  const dag = dagOf(src);
  const r = optimizeDag(dag);
  assert.equal(r.changed, true);
  assert.equal(r.dag.nodes.filter((n) => n.o.op === 'kernel')[0].o.id, 'sum', 'forme normale');
  const c = compileDagWasm(dag);
  assert.ok(c.ok && c.optDiag === undefined, c.ok ? c.optDiag : c.error);
  assertLaw(dag, c.mod, mkData(260, 0xabc4), undefined);
});

test('M1 sma-to-sum : GARDE de domaine — knob borné (lo≥1, hi) MORD ; knob nu NE MORD PAS', () => {
  // knob borné entier ≥1 : les clamps période/valeur coïncident sur tout le domaine ⇒ réécrit
  const okDag = dagOf('k = input(20, 5..50)\nplot sma(close, k)');
  const rOk = optimizeDag(okDag);
  assert.equal(rOk.changed, true, 'input(20, 5..50) : domaine sûr ⇒ réécrit');
  assert.equal(rOk.dag.nodes.filter((n) => n.o.op === 'kernel')[0].o.id, 'sum');
  const knobId = okDag.nodes.find((n) => n.o.op === 'input').id;
  const c = compileDagWasm(okDag, { inputs: new Map([[knobId, 33]]) });
  assert.ok(c.ok && c.optDiag === undefined, c.ok ? c.optDiag : c.error);
  assertLaw(okDag, c.mod, mkData(300, 0xabc5), new Map([[knobId, 33]]));
  // knob NU (sans bornes) : clamp période [1,bound] ≠ clamp valeur (aucun) ⇒ PAS de réécriture
  const nuDag = dagOf('k = input(20)\nplot sma(close, k)');
  const rNu = optimizeDag(nuDag);
  assert.equal(rNu.dag.nodes.filter((n) => n.o.op === 'kernel')[0]?.o.id, 'sma', 'knob nu : sma INTACT');
});

test('M1 sma-to-sum : garde hors-domaine sur dag FORGÉ (lo<1) — jamais réécrit', () => {
  // input(20, 0..50) au niveau langage peut être rejeté en amont — l'API optimizeDag est
  // publique : on force le dag pour prouver la garde ELLE-MÊME.
  const base = dagOf('k = input(20, 5..50)\nplot sma(close, k)');
  const forged = structuredClone(base);
  const knob = forged.nodes.find((n) => n.o.op === 'input');
  knob.o.lo = 0; // domaine dangereux : setParams(0) ⇒ période clampée 1 vs division par 0
  const r = optimizeDag(forged);
  assert.equal(r.dag.nodes.filter((n) => n.o.op === 'kernel')[0]?.o.id, 'sma', 'lo=0 : sma INTACT');
  const forged2 = structuredClone(base);
  delete forged2.nodes.find((n) => n.o.op === 'input').o.hi; // hi absent : valeur libre vs période plafonnée
  const r2 = optimizeDag(forged2);
  assert.equal(r2.dag.nodes.filter((n) => n.o.op === 'kernel')[0]?.o.id, 'sma', 'hi absent : sma INTACT');
});

test('M1 charte #5 : sma-to-sum à PÉRIODE MAX RÉELLE (12000 > plafond de sweep, nMax serveur)', () => {
  // La règle est KERNEL : la gate par-compile ne prouve que ≤ plafond §2.3 pour un knob —
  // en mode CONST le corpus S'ADAPTE à la période réelle (graine complétée) : on prouve le
  // régime au-delà du plafond ici, une fois pour toutes (obligation charte #5).
  const src = 'plot sma(close, 12000)\nplot sum(close, 12000)';
  const dag = dagOf(src, N_MAX_SERVER);
  const r = optimizeDag(dag);
  assert.equal(r.changed, true);
  assert.equal(r.dag.memPlan.stateCells, 12000 + 3, 'UN ring 12003 (partage à période géante)');
  const c = compileDagWasm(dag, { nMax: N_MAX_SERVER });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined, 'gate verte à période 12000 (graine complétée, corpus adapté)');
  assert.ok(c.mod.gate.bars >= 12000 + 512, `corpus ${c.mod.gate.bars} barres ≥ graine complétée`);
});

test('M1 : un programme SANS motif compile aux MÊMES octets qu’en optLevel 0 (identité de prod)', () => {
  const src = 'plot ema(close, 20)\nplot rsi(close, 14)';
  const cT1 = compileDagWasm(dagOf(src));
  const cO0 = compileDagWasm(dagOf(src), { optLevel: 0 });
  assert.ok(cT1.ok && cO0.ok);
  assert.deepEqual([...cT1.mod.bytes], [...cO0.mod.bytes], 'aucun motif ⇒ octets STRICTEMENT identiques');
});

test('M1 div-one : la garde NÉGATIVE « JAMAIS 1÷x » (finding pass-1 — mutation survivante tuée)', () => {
  // 1/x ≠ x — la règle ne doit JAMAIS mordre sur un const 1 à GAUCHE d'une division.
  // Sans ce test, une régression qui folderait 1/x ne tirait AUCUN signal CI (aucun
  // programme 1/<expr> dans toute la suite) : produit silencieusement dégradé en
  // fallback O0 permanent. Ici : pas de réécriture, compile nominale, LOI tenue.
  for (const src of ['plot 1 / close', 'plot 1 / (close - open)']) {
    const dag = dagOf(src);
    const r = optimizeDag(dag);
    assert.equal(r.stats.hits['div-one'] ?? 0, 0, `${src} : div-one ne mord PAS sur 1/x`);
    const divs = r.dag.nodes.filter((n) => n.o.op === 'bin' && n.o.o === '/');
    assert.equal(divs.length, 1, `${src} : la division est INTACTE`);
    const c = compileDagWasm(dag);
    assert.ok(c.ok, c.ok ? '' : c.error);
    assert.equal(c.optDiag, undefined, `${src} : nominal (aucun fallback)`);
    assertLaw(dag, c.mod, mkData(240, 0xd1f0), undefined);
  }
});

test('M1 post-shape à la CIBLE (finding pass-2 M2b-1) : délai serveur × règle T1 — l’optimiseur reste ARMÉ', () => {
  // Avant le fix : validateDagShape(out) au nMax navigateur faux-rejetait la réécriture
  // (délai 15000 « hors [0,10000] ») ⇒ identité+failed ⇒ optDiag spurieux ⇒ pack serveur
  // légitime non-scellable. Le post-shape doit hériter du nMax de la cible.
  const src = 'plot sma(close, 20) * 1\nplot close[15000]';
  const dag = dagOf(src, N_MAX_SERVER);
  const r = optimizeDag(dag, { nMax: N_MAX_SERVER });
  assert.equal(r.stats.failed, undefined, r.stats.failed ?? '');
  assert.equal(r.changed, true, 'mul-one + sma-to-sum mordent');
  const c = compileDagWasm(dag, { nMax: N_MAX_SERVER });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined, 'AUCUN optDiag spurieux sur cible serveur');
  const c0 = compileDagWasm(dagOf(src, N_MAX_SERVER), { nMax: N_MAX_SERVER, optLevel: 0 });
  assert.ok(c0.ok);
  assert.notDeepEqual([...c.mod.bytes], [...c0.mod.bytes], 'l’optimisation a réellement mordu');
});

// ── Q3 (P1.3) : det-const-fold — la libm AS embarquée exécutée à la compilation ──────

test('Q3 det-const-fold — matrice bit-exacte : fold(C) ≡ detFn(C) aux 64 bits (bords IEEE compris)', async () => {
  const { detLog, detExp, detPow, detSin, detCos, detTan, detAtan, detAtan2 } = await import('../../indicators/lib/det-math.ts');
  const bits = (x) => { const f = new Float64Array([x]); return new BigUint64Array(f.buffer)[0]; };
  // extrait LA constante pliée : le dag optimisé d'un `plot math.fn(args const)` doit
  // avoir pour sink un nœud const — sa valeur EST le pli
  const foldedConst = (src) => {
    const dag = dagOf(src);
    const r = optimizeDag(dag);
    assert.ok(r.changed, `${src} : le fold doit mordre`);
    assert.ok((r.stats.hits['det-const-fold'] ?? 0) >= 1, `${src} : hit det-const-fold`);
    const sinkDep = r.dag.sinks[0].deps[0];
    const n = r.dag.nodes[sinkDep];
    assert.equal(n.o.op, 'const', `${src} : le sink doit être un const après pli`);
    return n.o.v;
  };
  // 1-arg : bords du domaine (log : nan-de-LA-libm, ±0→−Inf ; exp : overflow→+Inf,
  // underflow→subnormal/0 ; identités exactes log(1)=0, exp(0)=1)
  // ±Inf : le littéral source 1e309 lower en const Infinity (sondé) — flux n'a pas
  // d'identifiant Infinity ; la VALEUR passée à la libm de référence reste ±Inf
  const infSrc = (x) => (x === Infinity ? '1e309' : x === -Infinity ? '-1e309' : Object.is(x, -0) ? '-0' : String(x));
  const CASES1 = [
    ['log', [-1, 0, 1, 2, 14, 0.5, 1e308, 5e-324, Infinity]],
    ['exp', [0, 1, -1, 710, -745, -Infinity, Infinity, 0.5]],
    ['sin', [0, 1, -1, 3.141592653589793, 1e10]],
    ['cos', [0, 1, 3.141592653589793]],
    ['tan', [0, 1, -1]],
    ['atan', [0, 1, -1, Infinity, -Infinity]],
  ];
  const FNS1 = { log: detLog, exp: detExp, sin: detSin, cos: detCos, tan: detTan, atan: detAtan };
  for (const [fn, xs] of CASES1) {
    for (const x of xs) {
      const got = foldedConst(`plot math.${fn}(${infSrc(x)})`);
      assert.equal(bits(got), bits(FNS1[fn](x)), `${fn}(${x}) : mêmes 64 bits que la libm`);
    }
  }
  // 2-args : pow(0,0)=1 (IEEE/musl), pow(nég,frac)=NaN, pow(−0,3)=−0 SIGNÉ (nodeKey
  // distingue −0), pow exacte 2^10 ; atan2 signes des zéros (−0 → −π/±0)
  const CASES2 = [
    ['pow', [[0, 0], [-8, 0.5], [-2, 3], [-0, 3], [2, 10], [2, -5], [10, 308], [10, 309]]],
    ['atan2', [[-0, -1], [0, -1], [0, 0], [-0, 0], [1, 1], [-1, -1]]],
  ];
  const FNS2 = { pow: detPow, atan2: detAtan2 };
  for (const [fn, pairs] of CASES2) {
    for (const [x, y] of pairs) {
      const sx = infSrc(x), sy = infSrc(y);
      const got = foldedConst(`plot math.${fn}(${sx}, ${sy})`);
      assert.equal(bits(got), bits(FNS2[fn](x, y)), `${fn}(${sx}, ${sy}) : mêmes 64 bits que la libm`);
    }
  }
  // le signe de pow(−0,3) a bien survécu au hash-consing (pas de fusion avec +0)
  assert.equal(bits(foldedConst('plot math.pow(-0, 3)')), bits(-0), 'pow(−0,3) = −0 BIT-exact');
});

test('Q3 det-const-fold — cascades, garde na miroir, non-const INTOUCHÉ', () => {
  // cascade même-passe : exp(log(2)) → 2 hits → UN const (la valeur de la libm, telle quelle)
  const r1 = optimizeDag(dagOf('plot math.exp(math.log(2))'));
  assert.equal(r1.stats.hits['det-const-fold'], 2, 'cascade : 2 plis');
  assert.equal(r1.dag.nodes[r1.dag.sinks[0].deps[0]].o.op, 'const');
  // garde na MIROIR en cascade : log(-1) = NaN-libm (const), puis log(NaN) ⇒ NaN SANS
  // appeler det (les deux moteurs gardent l'appel : x≠x ⇒ na). NOTE D'ÉQUIVALENCE
  // (revue A r3) : sur le chemin 1-ARG la garde est byte-REDONDANTE — la libm AS rend
  // déjà le NaN canonique pour detFn(NaN) (mutant « garde supprimée » = ÉQUIVALENT,
  // intuable par assertion de sortie ; contraste 2-args : detPow(NaN,0)=1, garde
  // byte-PORTEUSE, tuée par le test F1). L'assertion BIT ci-dessous épingle donc la
  // SORTIE (NaN plié = canonique 0x7ff8…) — elle protège contre un futur swap de libm
  // au payload NaN divergent, pas contre le retrait de la garde elle-même.
  const r2 = optimizeDag(dagOf('plot math.log(math.log(-1))'));
  assert.equal(r2.stats.hits['det-const-fold'], 2, 'garde na : le pli externe absorbe le NaN');
  const v2 = r2.dag.nodes[r2.dag.sinks[0].deps[0]].o.v;
  assert.ok(v2 !== v2, 'log(log(-1)) plie en NaN');
  const bitsOf = (x) => { const f = new Float64Array([x]); return new BigUint64Array(f.buffer)[0]; };
  assert.equal(bitsOf(v2), 0x7ff8000000000000n, 'NaN plié = canonique (épingle la sortie — un payload de libm divergent se signalerait)');
  // non-const : AUCUN pli — arg série (1-arg), série en position x OU y (2-args)
  for (const src of ['plot math.log(close)', 'plot math.pow(close, 2)', 'plot math.pow(2, close)', 'plot math.atan2(close, 1)']) {
    const r = optimizeDag(dagOf(src));
    assert.equal(r.stats.hits['det-const-fold'] ?? 0, 0, `${src} : non-const intouché`);
  }
  // les natifs (abs/floor/ceil/sqrt/round) et la chaîne A8 min/max ne sont PAS de ce pli
  // (miroir Q4) — la liste COMPLÈTE est verrouillée : un élargissement silencieux de
  // DET_FOLD1 à l'un d'eux ferait échouer ce test (revue Q3-A r2, suspicion scope-guard)
  for (const src of ['plot math.abs(-3)', 'plot math.sqrt(2)', 'plot math.min(1, 2)', 'plot math.floor(2.5)', 'plot math.ceil(2.5)', 'plot math.round(2.5)', 'plot math.max(1, 2)']) {
    const r = optimizeDag(dagOf(src));
    assert.equal(r.stats.hits['det-const-fold'] ?? 0, 0, `${src} : hors périmètre Q3`);
  }
});

test('Q3 det-const-fold — structurel : l\'import detmath DISPARAÎT des octets d\'un programme entièrement plié', () => {
  // un module dont TOUS les appels det sont pliés ne déclare plus l'import — la preuve
  // par les octets (la chaîne ASCII du nom de module d'import ne peut pas y survivre)
  const ascii = (bytes, s) => {
    const pat = [...s].map((c) => c.charCodeAt(0));
    outer: for (let i = 0; i + pat.length <= bytes.length; i++) {
      for (let j = 0; j < pat.length; j++) if (bytes[i + j] !== pat[j]) continue outer;
      return true;
    }
    return false;
  };
  const cFold = compileDagWasm(dagOf('plot close\nplot math.log(14)'), { capacity: 256 });
  assert.ok(cFold.ok && cFold.optDiag === undefined, cFold.ok ? cFold.optDiag : cFold.error);
  assert.equal(ascii(cFold.mod.bytes, 'detmath'), false, 'import detmath ABSENT (appel plié)');
  // optLevel 0 = la voie O0 OFFICIELLE de compileDagWasm (_noOptimize est un seam
  // d'emitDagWasm : la liste explicite de props de compileDagWasm l'ignore — inertie a/a-bis)
  const cO0 = compileDagWasm(dagOf('plot close\nplot math.log(14)'), { capacity: 256, optLevel: 0 });
  assert.ok(cO0.ok);
  assert.equal(ascii(cO0.mod.bytes, 'detmath'), true, 'O0 : l\'import detmath restait présent');
  // un programme MIXTE (un appel plié + un appel série) GARDE l'import
  const cMix = compileDagWasm(dagOf('plot math.log(close) + math.log(14)'), { capacity: 256 });
  assert.ok(cMix.ok && cMix.optDiag === undefined);
  assert.equal(ascii(cMix.mod.bytes, 'detmath'), true, 'appel série restant ⇒ import conservé');
});

test('Q3 det-const-fold — LA LOI sur données fraîches + intégration choppiness (ln(n) plié)', () => {
  // choppiness(14) : le dénominateur ln(14) plie (1 hit), la gate I7 du compile re-prouve
  // interp(O0) ≡ wasm(T1) — attesté ici sur données fraîches hostiles
  const dag = dagOf('plot choppiness(14)\nplot math.exp(math.log(2))\nplot math.pow(-0, 3)\nplot math.log(close)');
  const r = optimizeDag(dag);
  assert.ok((r.stats.hits['det-const-fold'] ?? 0) >= 3, `choppiness ln(14) + cascade + pow : ${JSON.stringify(r.stats.hits)}`);
  const c = compileDagWasm(dag, { capacity: 512 });
  assert.ok(c.ok, c.ok ? '' : c.error);
  assert.equal(c.optDiag, undefined, `fallback O0 interdit : ${c.optDiag}`);
  assertLaw(dag, c.mod, mkData(500, 0x0f01d), undefined);
});

test('Q3 det-const-fold — garde na 2-ARGS (revue A F1) + constantes DISCRIMINANTES det≠Math.* par fonction', async () => {
  const { detLog, detExp, detPow, detSin, detCos, detTan, detAtan, detAtan2 } = await import('../../indicators/lib/det-math.ts');
  const bits = (x) => { const f = new Float64Array([x]); return new BigUint64Array(f.buffer)[0]; };
  // (1) garde na du chemin 2-ARGS — byte-porteuse et SEULE la garde la porte :
  // detPow(NaN, 0) = 1 (cas spécial IEEE) mais les DEUX moteurs gardent AVANT l'appel
  // (interp x!==x||y!==y ⇒ NaN ; wasm f64.ne ⇒ NAN) — le pli doit produire NaN, pas 1.
  // (le mutant « garde supprimée » survivait à toute la suite : pli à 1, gate en fallback)
  for (const src of ['plot math.pow(math.log(-1), 0)', 'plot math.atan2(math.log(-1), 1)']) {
    const r = optimizeDag(dagOf(src));
    assert.equal(r.stats.hits['det-const-fold'], 2, `${src} : cascade 2 plis`);
    const v = r.dag.nodes[r.dag.sinks[0].deps[0]].o.v;
    assert.ok(v !== v, `${src} : la garde na 2-args doit rendre NaN (detPow(NaN,0)=1 sinon)`);
    const c = compileDagWasm(dagOf(src), { capacity: 256 });
    assert.ok(c.ok && c.optDiag === undefined, c.ok ? c.optDiag : c.error);
    assertLaw(dagOf(src), c.mod, mkData(64, 0xf1a2), undefined);
  }
  // (2) constantes DISCRIMINANTES (recherche mécanique) : pour CHAQUE fn, un argument où
  // la libm AS diverge de Math.* au bit — un mutant detXxx→Math.xxx meurt désormais sur
  // TOUTES les fonctions (avant : seul log discriminait sur les cas de la matrice).
  // Verrou d'affûtage : on asserte AUSSI det(C) ≠ Math(C) — si un rebuild de libm les
  // alignait, ce test le signale (bump DETMATH_ID = revue, jamais silencieux).
  const DISCR = [
    ['log', 38.454479516210789, detLog, Math.log],
    ['exp', 47.558222588580975, detExp, Math.exp],
    ['sin', 8.142530499768327, detSin, Math.sin],
    ['cos', 3.7290681783060791, detCos, Math.cos],
    ['tan', 44.626086772987037, detTan, Math.tan],
    ['atan', 2.5970648595903185, detAtan, Math.atan],
  ];
  for (const [fn, C, det, host] of DISCR) {
    assert.notEqual(bits(det(C)), bits(host(C)), `${fn}(${C}) : la constante doit rester discriminante`);
    const r = optimizeDag(dagOf(`plot math.${fn}(${C})`));
    const v = r.dag.nodes[r.dag.sinks[0].deps[0]].o.v;
    assert.equal(bits(v), bits(det(C)), `${fn}(${C}) : plié par LA libm (pas Math.*)`);
  }
  const [px, py] = [0.95818258869403505, -3.7180880602370507];
  assert.notEqual(bits(detPow(px, py)), bits(Math.pow(px, py)), 'pow : discriminante');
  const rp = optimizeDag(dagOf(`plot math.pow(${px}, ${py})`));
  assert.equal(bits(rp.dag.nodes[rp.dag.sinks[0].deps[0]].o.v), bits(detPow(px, py)), 'pow plié par LA libm');
  const [ax, ay] = [-9.1635882627865612, 3.5259822435447887];
  assert.notEqual(bits(detAtan2(ax, ay)), bits(Math.atan2(ax, ay)), 'atan2 : discriminante');
  const ra = optimizeDag(dagOf(`plot math.atan2(${ax}, ${ay})`));
  assert.equal(bits(ra.dag.nodes[ra.dag.sinks[0].deps[0]].o.v), bits(detAtan2(ax, ay)), 'atan2 plié par LA libm');
});

// ── Q4 (P2.2) : batch T1 #1 — div-pow2, not-cmp, involutions booléennes, miroir ──────

test('Q4 div-pow2 — morsure structurelle + matrice des puissances + gardes de domaine', () => {
  const optSink = (src) => {
    const r = optimizeDag(dagOf(src));
    return { r, sink: r.dag.nodes[r.dag.sinks[0].deps[0]] };
  };
  // morsure : x/4 → x·0.25 (structure : bin '*', const 0.25 exact)
  for (const [div, recip] of [['2', 0.5], ['4', 0.25], ['8', 0.125], ['16', 0.0625], ['1024', 1 / 1024], ['0.5', 2], ['-2', -0.5], ['0.25', 4]]) {
    const { r, sink } = optSink(`plot close / ${div}`);
    assert.equal(r.stats.hits['div-pow2'], 1, `/${div} : le pli doit mordre`);
    assert.equal(sink.o.op, 'bin');
    assert.equal(sink.o.o, '*', `/${div} : division → multiplication`);
    const c = r.dag.nodes[sink.deps[1]];
    assert.equal(c.o.op, 'const');
    assert.ok(Object.is(c.o.v, recip), `/${div} : réciproque EXACTE ${recip}, reçu ${c.o.v}`);
  }
  // bornes du domaine : 2^1022 mord (c et 1/c normaux) ; 2^1023 NE mord PAS (k>1022) ;
  // subnormal 2^-1023 NE mord PAS ; /3 (non-pow2), /0, /-1e309 (Inf), diviseur knob : intouchés
  assert.equal(optSink(`plot close / ${2 ** 1022}`).r.stats.hits['div-pow2'], 1, '2^1022 mord');
  assert.equal(optSink(`plot close / ${2 ** -1022}`).r.stats.hits['div-pow2'], 1, '2^-1022 mord');
  for (const d of [`${2 ** 1023}`, '5e-324', '3', '0', '1e309']) {
    const { r } = optSink(`plot close / ${d}`);
    assert.equal(r.stats.hits['div-pow2'] ?? 0, 0, `/${d} : hors domaine, intouché`);
  }
  const knob = optimizeDag(dagOf('plot close / input(4, 2..16)'));
  assert.equal(knob.stats.hits['div-pow2'] ?? 0, 0, 'diviseur knob : jamais plié (runtime)');
  // /1 appartient à div-one (orthogonalité) ; /-1 à div-pow2 (→ ×−1)
  const one = optimizeDag(dagOf('plot close / 1'));
  assert.equal(one.stats.hits['div-one'], 1);
  assert.equal(one.stats.hits['div-pow2'] ?? 0, 0, 'orthogonalité : /1 = div-one seul');
  const mone = optSink('plot close / -1');
  assert.equal(mone.r.stats.hits['div-pow2'], 1, '/-1 : div-pow2 (→ ×−1)');
  // LA LOI sur données hostiles (subnormaux/±0/±Inf/NaN dans les colonnes)
  const dag = dagOf('plot close / 4\nplot close / -2\nplot (high - low) / 8\nplot close / 3');
  const c = compileDagWasm(dag, { capacity: 512 });
  assert.ok(c.ok && c.optDiag === undefined, c.ok ? c.optDiag : c.error);
  assertLaw(dag, c.mod, mkData(500, 0xd1f2), undefined);
});

test('Q4 div-pow2 — peephole émetteur hl2/ohlc4 (×0.5/×0.25) ; hlc3 (÷3) INTOUCHABLE — LA LOI', () => {
  // le ÷ vit dans l'ÉMETTEUR (hl2/ohlc4 sont des nœuds src) — l'interp GARDE la division :
  // l'égalité byte est LA preuve div-pow2 elle-même, attestée sur données hostiles
  const dag = dagOf('plot hl2\nplot ohlc4\nplot hlc3\nplot ema(hl2, 9)\nplot sma(ohlc4, 5)');
  const c = compileDagWasm(dag, { capacity: 512 });
  assert.ok(c.ok && c.optDiag === undefined, c.ok ? c.optDiag : c.error);
  assertLaw(dag, c.mod, mkData(500, 0x0412), undefined);
});

test('Q4 not-cmp — les 6 négations d\'opérateur + collapse double-not par CSE + gardes', () => {
  const NOT_OF = { '<': '>=', '<=': '>', '>': '<=', '>=': '<', '==': '!=', '!=': '==' };
  for (const [op, neg] of Object.entries(NOT_OF)) {
    const r = optimizeDag(dagOf(`plot (not (close ${op} open)) ? 1 : 0`));
    assert.equal(r.stats.hits['not-cmp'], 1, `not(${op}) doit mordre`);
    assert.ok(!r.dag.nodes.some((n) => n.o.op === 'not'), `not(${op}) : le nœud not disparaît`);
    const cmp = r.dag.nodes.find((n) => n.o.op === 'cmp');
    assert.equal(cmp.o.o, neg, `not(${op}) → ${neg}`);
  }
  // not(not(cmp)) : deux morsures not-cmp en UNE passe (ordre topo) + hash-consing ⇒
  // le cmp ORIGINAL — zéro not, zéro cmp inversé résiduel
  const r2 = optimizeDag(dagOf('plot (not (not (close > open))) ? 1 : 0'));
  assert.ok(!r2.dag.nodes.some((n) => n.o.op === 'not'), 'double not : tout disparaît');
  assert.equal(r2.dag.nodes.filter((n) => n.o.op === 'cmp').length, 1);
  assert.equal(r2.dag.nodes.find((n) => n.o.op === 'cmp').o.o, '>', 'retour à l\'opérateur ORIGINAL');
  // garde : not(logic) n'est PAS du ressort de not-cmp (c'est not-not-bool qui gère le double)
  const r3 = optimizeDag(dagOf('plot (not ((close > open) and (high > low))) ? 1 : 0'));
  assert.equal(r3.stats.hits['not-cmp'] ?? 0, 0, 'not(logic) : hors périmètre not-cmp');
  // LA LOI : na⇒na des deux côtés (corpus hostile à NaN), trichotomie ±0
  const dag = dagOf('plot (not (close <= open)) ? 1 : 0\nplot (not (close != open)) ? 1 : 0');
  const c = compileDagWasm(dag, { capacity: 512 });
  assert.ok(c.ok && c.optDiag === undefined, c.ok ? c.optDiag : c.error);
  assertLaw(dag, c.mod, mkData(500, 0x0a0c), undefined);
});

test('Q4 not-not-bool + select-b10 — domaine booléen PROUVÉ, contre-exemples gardés', () => {
  // not(not(cross)) : not-cmp ne s'applique pas (dep = not), not-not-bool mord (cross ∈ bool)
  const r1 = optimizeDag(dagOf('plot (not (not (close cross_up open))) ? 1 : 0'));
  assert.equal(r1.stats.hits['not-not-bool'], 1, 'not(not(cross)) mord');
  assert.ok(!r1.dag.nodes.some((n) => n.o.op === 'not'), 'les deux not disparaissent');
  // select(b,1,0) → b : le select ET ses consts disparaissent (b servi directement au sink)
  const r2 = optimizeDag(dagOf('plot (close > open) ? 1 : 0'));
  assert.equal(r2.stats.hits['select-b10'], 1, 'select(cmp,1,0) mord');
  assert.ok(!r2.dag.nodes.some((n) => n.o.op === 'select'), 'select éliminé');
  assert.equal(r2.dag.nodes[r2.dag.sinks[0].deps[0]].o.op, 'cmp', 'le sink EST le cmp');
  for (const src of ['plot (close cross_up open) ? 1 : 0', 'plot ((close > open) and (high > low)) ? 1 : 0', 'plot (not (close > open)) ? 1 : 0']) {
    const r = optimizeDag(dagOf(src));
    assert.equal(r.stats.hits['select-b10'], 1, `${src} : cond booléenne prouvée ⇒ mord`);
  }
  // GARDES select-b10 : bras ≠ (1, 0) exacts — swap, valeurs autres, −0 au bras faux
  for (const src of ['plot (close > open) ? 0 : 1', 'plot (close > open) ? 2 : 0', 'plot (close > open) ? 1 : -0']) {
    const r = optimizeDag(dagOf(src));
    assert.equal(r.stats.hits['select-b10'] ?? 0, 0, `${src} : bras non conformes, intouché`);
    assert.ok(r.dag.nodes.some((n) => n.o.op === 'select'), `${src} : le select survit`);
  }
  // GARDE de domaine sur dag FORGÉ : select(src-close, 1, 0) — cond NON booléenne ⇒ décline
  // (via l'API publique optimizeDag sur un dag construit à la main)
  const at = { from: 0, to: 0 };
  const forged = {
    nodes: [
      { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [], naClass: 'source', ...at },
      { id: 1, o: { op: 'const', v: 1 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
      { id: 2, o: { op: 'const', v: 0 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
      { id: 3, o: { op: 'select' }, deps: [0, 1, 2], paramDeps: [], naClass: 'strict', ...at },
    ],
    sinks: [{ s: 'plot', deps: [3], label: null, kinds: [undefined], names: [null], ...at }],
    memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] },
  };
  const rf = optimizeDag(forged);
  assert.equal(rf.stats.hits['select-b10'] ?? 0, 0, 'cond src (close = série libre) : JAMAIS plié — select(0.5,1,0)=1≠0.5');
  // contre-exemple not(not(5)) sur dag forgé : not-not-bool DÉCLINE (const ∉ bool), le
  // MIROIR plie correctement la valeur (not(5)=0 puis not(0)=1 — résultat 1, jamais 5)
  const forged2 = {
    nodes: [
      { id: 0, o: { op: 'const', v: 5 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
      { id: 1, o: { op: 'not' }, deps: [0], paramDeps: [], naClass: 'propagate', ...at },
      { id: 2, o: { op: 'not' }, deps: [1], paramDeps: [], naClass: 'propagate', ...at },
    ],
    sinks: [{ s: 'plot', deps: [2], label: null, kinds: [undefined], names: [null], ...at }],
    memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] },
  };
  const rf2 = optimizeDag(forged2);
  assert.equal(rf2.stats.hits['not-not-bool'] ?? 0, 0, 'not(not(const)) : domaine non prouvé, involution DÉCLINÉE');
  assert.equal(rf2.dag.nodes[rf2.dag.sinks[0].deps[0]].o.v, 1, 'le miroir plie not(not(5)) = 1 (JAMAIS 5)');
  // LA LOI sur données fraîches
  const dag = dagOf('plot (close > open) ? 1 : 0\nplot (not (not (close cross_up open))) ? 1 : 0\nplot (close > open) ? 1 : -0');
  const c = compileDagWasm(dag, { capacity: 512 });
  assert.ok(c.ok && c.optDiag === undefined, c.ok ? c.optDiag : c.error);
  assertLaw(dag, c.mod, mkData(500, 0xb001), undefined);
});

test('Q4 const-fold-mirror — résidus de cascade pliés, Kleene conservé, % ≡ fmod', () => {
  // cascade inter-règles : exp(0) det-folde en 1, puis 1+3 (résidu bin const/const que le
  // lowering n'a jamais vu) plie par le MIROIR — sink = const 4
  const r1 = optimizeDag(dagOf('plot math.exp(0) + 3'));
  assert.ok((r1.stats.hits['det-const-fold'] ?? 0) >= 1 && (r1.stats.hits['const-fold-mirror'] ?? 0) >= 1, JSON.stringify(r1.stats.hits));
  assert.equal(r1.dag.nodes[r1.dag.sinks[0].deps[0]].o.v, 4, 'exp(0)+3 = 4 plié de bout en bout');
  // % const ≡ l'import fmod runtime (x%y JS) : 7.5 % 2 = 1.5 exact
  const r2 = optimizeDag(dagOf('plot math.exp(0) * 7.5 % 2'));
  assert.equal(r2.dag.nodes[r2.dag.sinks[0].deps[0]].o.v, 1.5, '(1·7.5)%2 plié à 1.5');
  // Kleene conservatif sur dag forgé : and(NaN, 1) N'EST PAS plié (le lowering ne le plie
  // pas non plus — na absorbable par court-circuit = hors périmètre)
  const at = { from: 0, to: 0 };
  const forged = {
    nodes: [
      { id: 0, o: { op: 'const', v: NaN }, deps: [], paramDeps: [], naClass: 'pure', ...at },
      { id: 1, o: { op: 'const', v: 1 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
      { id: 2, o: { op: 'logic', o: 'and' }, deps: [0, 1], paramDeps: [], naClass: 'propagate', ...at },
    ],
    sinks: [{ s: 'plot', deps: [2], label: null, kinds: [undefined], names: [null], ...at }],
    memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] },
  };
  const rf = optimizeDag(forged);
  assert.equal(rf.stats.hits['const-fold-mirror'] ?? 0, 0, 'and(na, 1) : Kleene conservatif, jamais plié ici');
  // not(NaN) forgé ⇒ NaN (na-propagation du miroir)
  const forged2 = {
    nodes: [
      { id: 0, o: { op: 'const', v: NaN }, deps: [], paramDeps: [], naClass: 'pure', ...at },
      { id: 1, o: { op: 'not' }, deps: [0], paramDeps: [], naClass: 'propagate', ...at },
    ],
    sinks: [{ s: 'plot', deps: [1], label: null, kinds: [undefined], names: [null], ...at }],
    memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] },
  };
  const rf2 = optimizeDag(forged2);
  assert.equal(rf2.stats.hits['const-fold-mirror'], 1);
  const v = rf2.dag.nodes[rf2.dag.sinks[0].deps[0]].o.v;
  assert.ok(v !== v, 'not(na) = na');
});

test('Q4 verrous revue A — élargissement bool-domain, plis % épinglés, hl2/ohlc4 ancrés en littéral', () => {
  const at = { from: 0, to: 0 };
  // (1) un ÉLARGISSEMENT silencieux de BOOL_OPS à 'select' serait UNSOUND et atteignable
  // depuis source valide ((c?5:3)?1:0 collapserait en {5,3}) — verrous sur dags forgés :
  // select-cond-select et not(not(select)) doivent DÉCLINER
  const mkForged = (nodes, sinkDep) => ({
    nodes, sinks: [{ s: 'plot', deps: [sinkDep], label: null, kinds: [undefined], names: [null], ...at }],
    memPlan: { valueSlots: 0, slotOf: [], stateCells: 0, statePerNode: [] },
  });
  const selInner = mkForged([
    { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [], naClass: 'source', ...at },
    { id: 1, o: { op: 'src', name: 'open' }, deps: [], paramDeps: [], naClass: 'source', ...at },
    { id: 2, o: { op: 'cmp', o: '>' }, deps: [0, 1], paramDeps: [], naClass: 'propagate', ...at },
    { id: 3, o: { op: 'const', v: 5 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
    { id: 4, o: { op: 'const', v: 3 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
    { id: 5, o: { op: 'select' }, deps: [2, 3, 4], paramDeps: [], naClass: 'strict', ...at }, // (c>o) ? 5 : 3 — PAS booléen
    { id: 6, o: { op: 'const', v: 1 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
    { id: 7, o: { op: 'const', v: 0 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
    { id: 8, o: { op: 'select' }, deps: [5, 6, 7], paramDeps: [], naClass: 'strict', ...at }, // select(select(...),1,0)
  ], 8);
  const r1 = optimizeDag(selInner);
  assert.equal(r1.stats.hits['select-b10'] ?? 0, 0, 'cond select (∉ bool) : select-b10 DOIT décliner — select(5,1,0)=1≠5');
  const notNotSel = mkForged([
    { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [], naClass: 'source', ...at },
    { id: 1, o: { op: 'src', name: 'open' }, deps: [], paramDeps: [], naClass: 'source', ...at },
    { id: 2, o: { op: 'cmp', o: '>' }, deps: [0, 1], paramDeps: [], naClass: 'propagate', ...at },
    { id: 3, o: { op: 'const', v: 5 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
    { id: 4, o: { op: 'const', v: 3 }, deps: [], paramDeps: [], naClass: 'pure', ...at },
    { id: 5, o: { op: 'select' }, deps: [2, 3, 4], paramDeps: [], naClass: 'strict', ...at },
    { id: 6, o: { op: 'not' }, deps: [5], paramDeps: [], naClass: 'propagate', ...at },
    { id: 7, o: { op: 'not' }, deps: [6], paramDeps: [], naClass: 'propagate', ...at }, // not(not(select))
  ], 7);
  const r2 = optimizeDag(notNotSel);
  assert.equal(r2.stats.hits['not-not-bool'] ?? 0, 0, 'x = select (∉ bool) : not-not-bool DOIT décliner — not(not(5))=1≠5');
  // (2) plis % ÉPINGLÉS EN LITTÉRAL (mutant « signe fmod » gate-aveugle par source-unique :
  // le lowering et le miroir muteraient ENSEMBLE — seule une valeur littérale l'ancre)
  const bitsOf = (x) => { const f = new Float64Array([x]); return new BigUint64Array(f.buffer)[0]; };
  assert.equal(foldPureOp('%', -7.5, 2), -1.5, 'fmod IEEE : le signe suit le DIVIDENDE (-7.5%2 = -1.5, jamais +1.5)');
  assert.equal(foldPureOp('%', 7.5, -2), 1.5, '7.5 % -2 = +1.5');
  assert.equal(bitsOf(foldPureOp('%', -0, 2)), bitsOf(-0), '-0 % 2 = -0 (signe du dividende)');
  assert.equal(foldPureOp('%', 5, 1.5), 0.5, '5 % 1.5 = 0.5 exact');
  assert.equal(foldPureOp('-', 0, 0), 0, '0-0 = +0');
  assert.equal(bitsOf(foldPureOp('+', -0, -0)), bitsOf(-0), '(-0)+(-0) = -0');
  assert.equal(foldPureOp('<', 0, -0), 0, '0 < -0 : faux (trichotomie ±0)');
  assert.equal(foldPureOp('==', 0, -0), 1, '0 == -0 : vrai');
  // (3) hl2/ohlc4/hlc3 ANCRÉS EN LITTÉRAL : une dérive SYMÉTRIQUE émetteur+interp+live
  // passerait oracle et assertLaw (ils se comparent ENTRE EUX) — seule la valeur attendue
  // littérale l'attrape : h=3, l=5 ⇒ hl2 = 4 EXACT ; o=1,c=7 ⇒ ohlc4 = 4, hlc3 = 5
  const n = 8;
  const fixed = {
    time: new Float64Array(n).map((_, i) => 1e9 + i * 60), open: new Float64Array(n).fill(1),
    high: new Float64Array(n).fill(3), low: new Float64Array(n).fill(5), close: new Float64Array(n).fill(7),
    volume: new Float64Array(n).fill(100),
  };
  const dag = dagOf('plot hl2\nplot ohlc4\nplot hlc3');
  const c = compileDagWasm(dag, { capacity: n });
  assert.ok(c.ok && c.optDiag === undefined, c.ok ? c.optDiag : c.error);
  const run = c.mod.run(fixed);
  assert.ok(run.ok);
  assert.equal(run.sinks[0].columns[0][4], 4, 'hl2(3,5) = 4 LITTÉRAL (×0.5 émis ≡ ÷2 : la valeur ne ment pas)');
  assert.equal(run.sinks[1].columns[0][4], 4, 'ohlc4(1,3,5,7) = 4 LITTÉRAL (×0.25 émis)');
  assert.equal(run.sinks[2].columns[0][4], 5, 'hlc3(3,5,7) = 5 LITTÉRAL (÷3 INTOUCHÉ)');
  const oracle = runDag(dag, fixed);
  assert.ok(oracle.ok);
  assert.equal(oracle.sinks[0].columns[0][4], 4, 'interp hl2 = 4 (la division qu\'il garde donne LA même valeur)');
});
