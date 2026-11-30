// src/flux/lang/cost.test.mjs — M3a : le modèle de coût (design optimiseur §9, I-M3-5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, KERNEL_IDS, MATH_FN_NAMES } from './dag.ts';
import { costOfNode, costOfDag, OP_COST, KERNEL_COST, SRC_COST, UNKNOWN_KERNEL_COST, SINK_COLUMN_COST } from './cost.ts';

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

// corpus « une forme par famille de la grammaire » — la totalité est prouvée sur ce que
// le langage PRODUIT réellement (pas sur une énumération parallèle qui pourrait dériver)
const GRAMMAR_CORPUS = [
  'plot close + open - high * 2 + low / 3',
  'plot (close % open) + 1',
  'plot hl2 + hlc3 + ohlc4 - (-close)',
  'plot volume / volume',
  's0 = close > open\nplot s0 ? close : open',
  's1 = (close < open) and (not (close >= open))\ns2 = s1 or (close <= open)\nplot s2 ? high : low',
  's3 = (close != open) and (close == close)\nplot s3 ? 1 : 0',
  'plot (close cross_up open) ? close : open',
  'plot (close cross_down open) ? close : open',
  'plot nz(close / (close - close), open)',
  'plot close[3] + close[1] - close[7]',
  'plot math.abs(close) + math.floor(close) + math.ceil(close) + math.round(close)',
  'plot math.sqrt(math.abs(close))',
  'plot math.log(math.abs(close) / open + 1) + math.exp(close % 3)',
  'plot math.sin(close) + math.cos(close) + math.tan(close) + math.atan(close)',
  'plot math.atan2(close, open) + math.pow(math.abs(close) / open, 0.5)',
  'plot math.min(close, open) + math.max(close, open)',
  'plot clamp(close, low, high)',
  'i = input(14, 2..50)\nplot sma(close, i) + ema(close, i)',
  ...KERNEL_IDS.map((id) => {
    if (id === 'macd') return 'm = macd(close)\nplot m.macd + m.signal + m.hist';
    if (id === 'bollinger') return 'b = bollinger(close, 20)\nplot b.upper + b.middle + b.lower';
    if (id === 'cum') return 'plot cum(close)';
    if (id === 'supertrend') return 's = superTrend()\nplot s.st'; // kernel-record E1 : jamais appelable par nom (le builtin superTrend compose)
    if (id === 'psar') return 'plot parabolicSar()'; // kernel E1 2-séries : jamais appelable par nom (le builtin parabolicSar compose)
    if (id === 'kvf') return 'plot klingerOscillator().kvo'; // kernel E1 3-séries : jamais appelable par nom (le builtin klingerOscillator compose)
    if (id === 'kdjs') return 'plot kdjs(close, 14)';
    if (id === 'fisherv' || id === 'iirhalf' || id === 'streak') return `plot ${id}(close)`; // kernels publics mono-arg sans période (fisher §8, connorsRsi §9)
    return `plot ${id}(close, 14)`;
  }),
];

test('cost — TOTALITÉ par la grammaire (I-M3-5) : coût fini > 0 pour chaque nœud produit', () => {
  const seen = new Set();
  for (const src of GRAMMAR_CORPUS) {
    const dag = dagOf(src);
    for (const n of dag.nodes) {
      const c = costOfNode(dag.nodes, n);
      assert.ok(Number.isFinite(c) && c > 0, `coût invalide ${c} pour ${JSON.stringify(n.o)} (${src.split('\n')[0]})`);
      seen.add(n.o.op === 'bin' ? `bin:${n.o.o}` : n.o.op === 'math' ? `math:${n.o.fn}` : n.o.op === 'kernel' ? `kernel:${n.o.id}` : n.o.op);
    }
    const total = costOfDag(dag);
    assert.ok(Number.isFinite(total) && total > 0, `costOfDag invalide ${total}`);
  }
  // le corpus a bien exercé chaque op-forme, chaque math fn et chaque kernel du registre
  for (const o of ['src', 'const', 'input', 'proj', 'neg', 'not', 'cmp', 'cross', 'logic', 'select', 'nz', 'delay']) {
    assert.ok(seen.has(o), `forme ${o} jamais produite par le corpus`);
  }
  for (const o of ['+', '-', '*', '/', '%']) assert.ok(seen.has(`bin:${o}`), `bin:${o} manquant`);
  for (const fn of MATH_FN_NAMES) assert.ok(seen.has(`math:${fn}`), `math:${fn} jamais produit`);
  for (const id of KERNEL_IDS) assert.ok(seen.has(`kernel:${id}`), `kernel:${id} jamais produit`);
});

test('cost — synchronisation registre ↔ table dans les DEUX sens (les connus ne passent pas par le fallback)', () => {
  for (const id of KERNEL_IDS) assert.ok(KERNEL_COST[id] !== undefined, `kernel ${id} du registre sans entrée calibrée`);
  for (const id of Object.keys(KERNEL_COST)) assert.ok(KERNEL_IDS.includes(id), `entrée calibrée ${id} orpheline (plus au registre)`);
  for (const fn of MATH_FN_NAMES) assert.ok(OP_COST[`math:${fn}`] !== undefined, `math.${fn} du catalogue sans entrée calibrée`);
  for (const k of Object.keys(OP_COST)) {
    if (k.startsWith('math:')) assert.ok(MATH_FN_NAMES.includes(k.slice(5)), `entrée math ${k} orpheline`);
  }
});

test('cost — affine en la période : résolution const / input borné (max hi,def) / non-borné (def)', () => {
  const at = (src) => {
    const dag = dagOf(src);
    const kn = dag.nodes.find((n) => n.o.op === 'kernel' && n.o.id === 'wma');
    assert.ok(kn, 'wma absent');
    return costOfNode(dag.nodes, kn);
  };
  const c21 = at('plot wma(close, 21)');
  const c200 = at('plot wma(close, 200)');
  const { a, b } = KERNEL_COST.wma;
  assert.ok(Math.abs(c21 - (a + b * 21)) < 1e-9, 'affine const 21');
  assert.ok(Math.abs(c200 - (a + b * 200)) < 1e-9, 'affine const 200');
  assert.ok(c200 > c21, 'monotone en p');
  const cIn = at('i = input(14, 2..50)\nplot wma(close, i)');
  assert.ok(Math.abs(cIn - (a + b * 50)) < 1e-9, 'input borné → max(hi, def) = 50');
  // P2.5 (revue P3-B F2) : un knob de LONGUEUR non borné coûte à sa borne EFFECTIVE
  // (implicite 500) — deux programmes byte-identiques coûtent PAREIL.
  const cUn = at('i = input(14)\nplot wma(close, i)');
  assert.ok(Math.abs(cUn - (a + b * 500)) < 1e-9, 'input de longueur non-borné → borne implicite 500');
  assert.equal(at('i = input(14, 1)\nplot wma(close, i)'), at('i = input(14, 1..500)\nplot wma(close, i)'),
    'byte-identiques (implicite ≡ déclaré) ⇒ coûts identiques');
  // Régime K·⌈def⌉ > plancher (scellage P S1-A F1) : le swap des args implicitLenHi(def, lo)
  // → (lo, def) coûtait à 500 au lieu de 750 — SANS UN SEUL ROUGE (le coût route la flotte,
  // aucune gate ne le re-prouve). Les deux cas ci-dessus vivent au plancher ; celui-ci non.
  const c150 = at('i = input(150, 10)\nplot wma(close, i)');
  assert.ok(Math.abs(c150 - (a + b * 750)) < 1e-9, 'def>100 : coût à la borne implicite 5·⌈def⌉ = 750');
  assert.equal(c150, at('i = input(150, 10..750)\nplot wma(close, i)'),
    'byte-identiques ⇒ coûts identiques, au régime K·def aussi (P3-B F2 étendu)');
});

test('cost — pentes : wma/cci VRAIMENT O(p), ema/smma/rsi/stdev + extrema (déque) O(1) amorti', () => {
  for (const id of ['wma', 'cci']) assert.ok(KERNEL_COST[id].b > 1, `${id} doit porter une vraie pente (O(p))`); // cci = 2 scans/barre
  // extrema = déque monotone O(1) amorti (tranche déque) — une régression vers le scan O(p) re-gonflerait b
  for (const id of ['ema', 'smma', 'rsi', 'stdev', 'macd', 'cum', 'highest', 'lowest', 'aroonup', 'aroondown']) {
    assert.ok(KERNEL_COST[id].b < 0.5, `${id} doit être ~O(1)`); // smma = carry Wilder
  }
});

test('cost — fallback conservateur : kernel/math forgés hors registre → UNKNOWN, fini, jamais un throw', () => {
  const nodes = [{ id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [] }];
  const forgedK = { id: 1, o: { op: 'kernel', id: 'zzz-futur', field: null }, deps: [0], paramDeps: [] };
  assert.equal(costOfNode(nodes, forgedK), UNKNOWN_KERNEL_COST);
  const forgedM = { id: 1, o: { op: 'math', fn: 'zzz' }, deps: [0], paramDeps: [] };
  assert.equal(costOfNode(nodes, forgedM), UNKNOWN_KERNEL_COST);
});

test('cost — déterminisme + costOfDag = Σ nœuds + colonnes de sinks', () => {
  const dag = dagOf('plot sma(close, 14)\nplot close + open');
  const a = costOfDag(dag), b = costOfDag(dag);
  assert.equal(a, b, 'pur');
  let manual = 0;
  for (const n of dag.nodes) manual += costOfNode(dag.nodes, n);
  for (const s of dag.sinks) manual += s.deps.length * SINK_COLUMN_COST;
  assert.equal(a, manual);
  // l'ordre de grandeur est sensé : sma(14) domine le programme
  assert.ok(a > KERNEL_COST.sma.a && a < 200, `total ${a} hors de l'ordre attendu`);
});

test('cost — transcendantaux ≫ arithmétique (le point du modèle pour le scheduler §7.3)', () => {
  assert.ok(OP_COST['math:log'] > 20 * OP_COST['bin:+'], 'log ≫ add');
  assert.ok(OP_COST['bin:%'] > 20 * OP_COST['bin:+'], 'fmod hôte ≫ add');
  assert.ok(OP_COST['bin:/'] > OP_COST['bin:*'], 'div > mul');
});

test('cost — totalité HORS-grammaire (finding pass-1) : op inconnue et bin forgé → UNKNOWN, jamais undefined/NaN', () => {
  const nodes = [{ id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [] }];
  const forgedOp = { id: 1, o: { op: 'zzz-futur' }, deps: [0], paramDeps: [] };
  assert.equal(costOfNode(nodes, forgedOp), UNKNOWN_KERNEL_COST);
  const forgedBin = { id: 1, o: { op: 'bin', o: '^' }, deps: [0, 0], paramDeps: [] };
  assert.equal(costOfNode(nodes, forgedBin), UNKNOWN_KERNEL_COST);
  const total = costOfDag({ nodes: [...nodes, forgedOp], sinks: [{ s: 'plot', label: null, deps: [1] }] });
  assert.ok(Number.isFinite(total) && total > 0, `costOfDag forgé = ${total}`);
  // revue Z7-F3 : un scan/gscan à corps forgé MALFORMÉ (body null / nodes absent) déréférençait
  // `o.body.nodes.length` → THROW, violant l'en-tête « jamais un throw ». Coût FINI désormais.
  for (const op of ['scan', 'gscan']) {
    for (const body of [null, undefined, {}, { nodes: null }]) {
      const forgedScan = { id: 1, o: { op, fields: null, body }, deps: [0], paramDeps: [] };
      const c = costOfNode(nodes, forgedScan);
      assert.ok(Number.isFinite(c) && c > 0, `${op} corps ${JSON.stringify(body)} → coût fini ${c} (jamais throw)`);
    }
  }
});

test('cost — finding pass-2 : période forgée NaN/±Inf → coût FINI (jamais NaN/Infinity propagé)', () => {
  const mk = (pv) => [
    { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [] },
    { id: 1, o: { op: 'const', v: pv }, deps: [], paramDeps: [] },
    { id: 2, o: { op: 'kernel', id: 'wma', field: null }, deps: [0], paramDeps: [1] },
  ];
  for (const pv of [NaN, Infinity, -Infinity]) {
    const nodes = mk(pv);
    const c = costOfNode(nodes, nodes[2]);
    assert.ok(Number.isFinite(c) && c > 0, `wma(p=${pv}) → ${c}`);
    const total = costOfDag({ nodes, sinks: [{ s: 'plot', label: null, deps: [2] }] });
    assert.ok(Number.isFinite(total) && total > 0, `costOfDag(p=${pv}) → ${total}`);
  }
  // input forgé hi=NaN / def=NaN
  const nodes2 = [
    { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [] },
    { id: 1, o: { op: 'input', def: NaN }, deps: [], paramDeps: [] },
    { id: 2, o: { op: 'kernel', id: 'highest', field: null }, deps: [0], paramDeps: [1] },
  ];
  assert.ok(Number.isFinite(costOfNode(nodes2, nodes2[2])), 'input def=NaN borné');
});

test('cost — finding pass-3 : période finie ÉNORME (1e308/MAX_VALUE) → coût fini (borné N_MAX), matrice des 3 kernels à pente', () => {
  for (const id of ['wma', 'highest', 'lowest']) {
    for (const pv of [1e308, Number.MAX_VALUE, 4.7e307]) {
      const nodes = [
        { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [] },
        { id: 1, o: { op: 'const', v: pv }, deps: [], paramDeps: [] },
        { id: 2, o: { op: 'kernel', id, field: null }, deps: [0], paramDeps: [1] },
      ];
      const c = costOfNode(nodes, nodes[2]);
      assert.ok(Number.isFinite(c) && c > 0, `${id}(p=${pv}) → ${c}`);
      const total = costOfDag({ nodes, sinks: [{ s: 'plot', label: null, deps: [2] }] });
      assert.ok(Number.isFinite(total) && total > 0, `costOfDag ${id}(p=${pv}) → ${total}`);
    }
  }
});

test('cost — totalité du tag DagOp record (mort en pratique, présent dans l\'union) : fallback default fini > 0', () => {
  // `record` ne survit au DCE que si infer a REJETÉ le programme (dag.ts, commentaire du tag :
  // « pour tout programme infer-ACCEPTÉ le record est déréférencé puis DCE'd → jamais atteint par
  // interp/wasm/cost/scheduler ») — la grammaire du corpus TOTALITÉ ci-dessus ne peut donc PAS le
  // produire via dagOf(). On le construit FORGÉ, comme les tags hors-grammaire (pass-1 ci-dessus),
  // pour honorer sur CE tag NOMMÉ de l'union DagOp la promesse de totalité de l'en-tête du fichier.
  const nodes = [
    { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [] },
    { id: 1, o: { op: 'src', name: 'open' }, deps: [], paramDeps: [] },
  ];
  const forgedRecord = { id: 2, o: { op: 'record', fields: ['upper', 'lower'] }, deps: [0, 1], paramDeps: [] };
  const c = costOfNode(nodes, forgedRecord);
  // mutant : un costOfNode qui renverrait 0/undefined/NaN pour `record` (un `case 'record': return
  // 0` par ex., au lieu de tomber dans le `default:` conservateur) romprait la totalité en silence
  // — verrouillé à l'ÉGALITÉ EXACTE avec le fallback (pas seulement « fini > 0 » : 0 est fini et
  // non-positif, un `!== undefined` laisserait passer NaN).
  assert.equal(c, UNKNOWN_KERNEL_COST, `record forgé → ${c}, attendu le fallback ${UNKNOWN_KERNEL_COST}`);
  assert.ok(Number.isFinite(c) && c > 0);
  // défense en profondeur : costOfDag reste fini/positif si un tel nœud atteignait un dag complet
  // (consommateurs futurs §7.3/M4 qui synthétisent des nœuds — cf. en-tête du fichier).
  const total = costOfDag({ nodes: [...nodes, forgedRecord], sinks: [{ s: 'plot', label: null, deps: [2] }] });
  assert.ok(Number.isFinite(total) && total > 0, `costOfDag avec record forgé = ${total}`);
});

test('cost — ADDITIVITÉ (I-M3-5, sens 2) : costOfDag = Σ costOfNode + SINK_COLUMN_COST × #colonnes, MATRICE', () => {
  // matrice volontairement hétérogène : sink simple / sinks multiples / sink RECORD-ÉCLATÉ (3
  // colonnes sous UN SEUL sink — bollinger/macd/donchian ; deps parfois non-contigus, ex. donchian
  // [2,7,4]) / input borné partagé par deux kernels (paramDeps CSE) / mélange 1-colonne+3-colonnes.
  const PROGRAMS = [
    'plot close',
    'plot close + open',
    'plot sma(close, 14)\nplot close + open',
    'plot bollinger(close, 14, 2)',
    'plot macd(close)',
    'plot donchian(14)',
    'i = input(14, 2..50)\nplot sma(close, i) + wma(close, i)',
    's0 = close > open\nplot s0 ? close : open\nplot bollinger(close, 20, 2)',
  ];
  for (const src of PROGRAMS) {
    const dag = dagOf(src);
    let manualNodes = 0;
    for (const n of dag.nodes) manualNodes += costOfNode(dag.nodes, n);
    let sinkCols = 0;
    for (const s of dag.sinks) sinkCols += s.deps.length;
    const manualByColumn = manualNodes + sinkCols * SINK_COLUMN_COST;
    const total = costOfDag(dag);
    assert.equal(total, manualByColumn, `additivité rompue pour ${JSON.stringify(src)} : dag=${total} manuel=${manualByColumn}`);
    // mutant PLAUSIBLE : facturer SINK_COLUMN_COST une fois PAR SINK (statement) au lieu d'une
    // fois PAR COLONNE — invisible sur les sinks 1-colonne, sous-facture tout sink record-éclaté ;
    // prouve que le nom « SINK_COLUMN_COST » (pas SINK_COST) est honoré à l'octet.
    const manualBySinkCount = manualNodes + dag.sinks.length * SINK_COLUMN_COST;
    if (sinkCols !== dag.sinks.length) {
      assert.notEqual(total, manualBySinkCount, `mutant per-sink (au lieu de per-colonne) indétecté pour ${JSON.stringify(src)}`);
    }
  }
});

test('cost — monotonicité littérale : sur-ensemble STRICT de nœuds (mêmes ids + 1) ⇒ delta exact', () => {
  const base = [
    { id: 0, o: { op: 'src', name: 'close' }, deps: [], paramDeps: [] },
    { id: 1, o: { op: 'src', name: 'open' }, deps: [], paramDeps: [] },
    { id: 2, o: { op: 'bin', o: '+' }, deps: [0, 1], paramDeps: [] },
  ];
  const dagA = { nodes: base, sinks: [{ s: 'plot', label: null, deps: [2] }] };
  // dagB.nodes EST littéralement `[...base, extra]` — sur-ensemble au sens le plus strict (mêmes 3
  // premiers nœuds, mêmes ids) + 1 nœud + 1 colonne de sink sur ce nouveau nœud.
  const extra = { id: 3, o: { op: 'math', fn: 'abs' }, deps: [2], paramDeps: [] };
  const dagB = { nodes: [...base, extra], sinks: [{ s: 'plot', label: null, deps: [2, 3] }] };
  const cA = costOfDag(dagA), cB = costOfDag(dagB);
  assert.ok(cB > cA, `sur-ensemble ${cB} devrait dépasser ${cA}`);
  // mutant : une agrégation qui plafonnerait (ex. Math.max au lieu de +=) laisserait le delta à 0
  // dès que le nœud ajouté n'est pas le plus cher — ici le delta est exigé EXACT, pas juste « > ».
  assert.equal(cB - cA, costOfNode(dagB.nodes, extra) + SINK_COLUMN_COST, 'delta = coût du nœud ajouté + 1 colonne de sink, exactement');
});

test('cost — monotonicité réelle : programme strictement plus grand coûte strictement plus (mutant goulot vs Σ)', () => {
  // chaque étape ajoute un `plot` INDÉPENDANT (nouveau sink, nouveaux nœuds — CSE ne peut PAS les
  // fusionner avec ce qui précède) ; tous les nœuds/sinks de l'étape k-1 restent PRÉSENTS (chacun
  // utilisé par SON sink) à l'étape k : sur-ensemble textuel monotone d'un programme RÉEL.
  const CHAIN = [
    'plot rsi(close, 14)',
    'plot rsi(close, 14)\nplot close + open',
    'plot rsi(close, 14)\nplot close + open\nplot close - open',
    'plot rsi(close, 14)\nplot close + open\nplot close - open\nplot close * open',
  ];
  // mutant PLAUSIBLE : agréger par le nœud/colonne le plus cher (raisonnement « goulot
  // d'étranglement », plausible pour un scheduler) au lieu de sommer — rsi(14) domine tellement
  // (66.6 cu) que les additions arithmétiques bon marché qui suivent ne changent JAMAIS le max :
  // le mutant PLAFONNE dès l'étape 2.
  const mutantBottleneck = (dag) => {
    let m = 0;
    for (const n of dag.nodes) m = Math.max(m, costOfNode(dag.nodes, n));
    for (const s of dag.sinks) m = Math.max(m, s.deps.length * SINK_COLUMN_COST);
    return m;
  };
  let prevReal = -Infinity, prevMutant = -Infinity, mutantEverFlat = false;
  for (const src of CHAIN) {
    const dag = dagOf(src);
    const real = costOfDag(dag);
    const mut = mutantBottleneck(dag);
    assert.ok(real > prevReal, `costOfDag ne croît pas strictement : ${prevReal} → ${real} (${JSON.stringify(src.split('\n').pop())})`);
    if (prevMutant > -Infinity && mut <= prevMutant) mutantEverFlat = true;
    prevReal = real; prevMutant = mut;
  }
  // preuve que la chaîne MORD : le mutant goulot plafonne au moins une fois là où Σ (ci-dessus) a
  // strictement crû à CHAQUE étape — sinon la chaîne ne distinguerait pas les deux modèles.
  assert.ok(mutantEverFlat, 'le mutant goulot devait plafonner au moins une fois sur cette chaîne (sinon aucune morsure)');
});

// ── GOLDEN-LOCK de la table de coût (fix B1 — audit T2) ───────────────────────────────
// La table est calibrée UNE fois par flux-cost-bench.mjs ; l'en-tête dit « FIGÉE : relire le
// diff » — c.-à-d. protégée par la REVUE HUMAINE, pas par un test. La harnais de mutation T2 l'a
// PROUVÉ : un fat-finger PRÉSERVANT L'ORDRE (cmp 32.6→3.26, ema.a 6.4→64, SINK_COLUMN_COST 2→3)
// passe TOUTE la suite — les assertions existantes sont RELATIVES (bin:/ > bin:*) ou
// AUTO-RÉFÉRENTIELLES (c==a+b·p relit la table qu'il vérifie), jamais un ancrage ABSOLU. Le coût
// n'entre pas dans les octets émis (aucun golden byte ne le couvre) mais il PILOTE le scheduler
// (THRESHOLD_CU/LPT/degrade §7.3, routing de flotte) : une dérive silencieuse = dégradation
// silencieuse. Ce deepEqual est l'ancre absolue : toute dérive d'UNE constante = ROUGE.
// Re-calibrer ⇒ relancer flux-cost-bench.mjs ET mettre CE golden à jour dans le même diff (le
// point : le changement devient un diff de TEST visible, pas une valeur qui glisse en silence).
// Golden dérivé mécaniquement de la table calibrée (aucune transcription à la main). Tue les
// mutants T2 COST-cmp-drift / COST-ema-drift / COST-sink-drift.
test('cost — GOLDEN-LOCK absolu des tables calibrées (B1 : dérive de valeur = ROUGE, pas « relire le diff »)', () => {
  const GOLDEN = {
    OP_COST: {
      'bin:+': 1, 'bin:-': 1, 'bin:*': 1, 'bin:/': 8.7, 'bin:%': 53.3,
      neg: 0.5, select: 5, cmp: 32.6, cross: 43.9, not: 9.5, logic: 36.2, nz: 4.9, delay: 1.2,
      'math:abs': 0.5, 'math:floor': 0.5, 'math:ceil': 0.5, 'math:round': 0.5, 'math:sqrt': 13.6,
      'math:log': 67.6, 'math:exp': 99.4, 'math:sin': 48.5, 'math:cos': 52.4, 'math:tan': 113.9,
      'math:atan': 75, 'math:atan2': 29.7, 'math:pow': 29.9, 'math:min': 9.5, 'math:max': 9.5,
      // @clock (T1) — ESTIMÉS par composition (en-tête @clock de cost.ts) : rouge conscient
      bstart: 10, clkgate: 12, clkagg: 12,
    },
    KERNEL_COST: {
      ema: { a: 6.4, b: 0 }, smma: { a: 6.8, b: 0.004 }, sma: { a: 22.9, b: 0 }, wma: { a: 15.1, b: 4.567 },
      cci: { a: 67.1, b: 8.853 }, rsi: { a: 66.6, b: 0 }, stdev: { a: 61, b: 0 }, sum: { a: 10.2, b: 0.007 },
      change: { a: 9.2, b: 0 }, highest: { a: 27.8, b: 0 }, lowest: { a: 28.1, b: 0 }, aroonup: { a: 21.5, b: 0.105 },
      aroondown: { a: 37.8, b: 0 }, kdjs: { a: 3.7, b: 0 }, supertrend: { a: 2.8, b: 0 }, psar: { a: 12, b: 0 },
      alma: { a: 0.5, b: 5.135 }, hammingMa: { a: 0.5, b: 5.203 }, emadaptive: { a: 8, b: 0 }, mcginleyDynamic: { a: 35.1, b: 0 },
      fisherv: { a: 5.3, b: 0 }, iirhalf: { a: 3.7, b: 0 }, streak: { a: 3.5, b: 0 }, percentrank: { a: 36.5, b: 2.832 },
      kvf: { a: 3.1, b: 0 }, stderr: { a: 95.5, b: 7.587 }, macd: { a: 33.2, b: 0 }, bollinger: { a: 30.1, b: 0 }, cum: { a: 1.6, b: 0 },
    },
    SRC_COST: { hl2: 10.7, hlc3: 11.7, ohlc4: 12.7 },
    UNKNOWN_KERNEL_COST: 100,
    SINK_COLUMN_COST: 2,
  };
  // R69 post-sceau : spread — le verrou pinne les VALEURS calibrées, pas le prototype
  // (KERNEL_COST/SRC_COST sont null-proto depuis l'alignement sur le patron FIXED_ARITY)
  assert.deepEqual({ OP_COST, KERNEL_COST: { ...KERNEL_COST }, SRC_COST: { ...SRC_COST }, UNKNOWN_KERNEL_COST, SINK_COLUMN_COST }, GOLDEN,
    'table de coût dérivée de sa calibration : re-calibrer = relancer flux-cost-bench.mjs ET mettre ce golden à jour dans le MÊME diff');
});

test('cost — revue R3-Z7 : les cas COMPOSÉS @clock/scan sont value-pinnés (un cas droppé = ROUGE)', () => {
  // AVANT : le golden-lock pinne les TABLES, pas le switch ; le corpus de grammaire ne bâtit
  // AUCUN op @clock/scan ; clock/scan.test n'assertent que fini>0 ⇒ un cas composé droppé
  // (→ default UNKNOWN=100) SURVIVAIT toute la suite. Ici on PIN la FORMULE de chaque cas.
  const nodeOf = (src, op) => { const d = dagOf(src); const n = d.nodes.find((x) => x.o.op === op); assert.ok(n, `${op} présent dans « ${src} »`); return { d, n }; };
  const clkagg = OP_COST['clkagg'];
  // gcross = cross + clkagg
  { const { d, n } = nodeOf('plot (ema(close, 3) cross_up sma(close, 5))@"1h"', 'gcross'); const c = costOfNode(d.nodes, n); assert.equal(c, OP_COST['cross'] + clkagg, 'gcross = cross + clkagg'); assert.notEqual(c, UNKNOWN_KERNEL_COST, 'gcross ≠ UNKNOWN (cas non droppé)'); }
  // gdelay = delay + clkagg
  { const { d, n } = nodeOf('plot close[2]@"1h"', 'gdelay'); assert.equal(costOfNode(d.nodes, n), OP_COST['delay'] + clkagg, 'gdelay = delay + clkagg'); }
  // gkernel = kernel(ema) + clkagg (borne inf : > clkagg, ≠ UNKNOWN)
  { const { d, n } = nodeOf('plot ema(close, 3)@"1h"', 'gkernel'); const c = costOfNode(d.nodes, n); assert.ok(c > clkagg && Number.isFinite(c), `gkernel composé (${c})`); assert.notEqual(c, UNKNOWN_KERNEL_COST, 'gkernel ≠ UNKNOWN'); }
  // scan = 5 + 2·|corps| ; gscan = idem + clkagg
  { const { d, n } = nodeOf('e0 = scan(close, (p) -> 0.1 * close + 0.9 * p)\nplot e0', 'scan'); assert.equal(costOfNode(d.nodes, n), 5 + 2 * n.o.body.nodes.length, 'scan = 5 + 2·|corps|'); }
  { const { d, n } = nodeOf('plot scan(0, (p) -> p + nz(close, 0))@"1h"', 'gscan'); assert.equal(costOfNode(d.nodes, n), 5 + 2 * n.o.body.nodes.length + clkagg, 'gscan = 5 + 2·|corps| + clkagg'); }
});
