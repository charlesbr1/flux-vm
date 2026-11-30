// src/flux/lang/goldens.test.mjs — JALON #4 : câbler flux dans le CORPUS GOLDEN natif.
//
// On rejoue chaque indicateur du CATALOGUE flux (~90 builtins portés) contre les vecteurs
// golden numpy f64 (src/indicators/golden/golden-vectors.json — N=1000, seed 42), les MÊMES
// références que consomme le port natif (src/indicators/golden/conformance.test.mjs). Le flux
// calcule en f64 canonique, PUIS `toDisplaySinks` quantize f32 (LA SEULE couture, ≡ ce que le
// natif stocke) — donc on compare f32-flux vs golden-f64 aux tolérances NATIVES (abs 1e-3 OU
// rel 1e-4), exactement comme checkGolden côté natif.
//
// TOTALITÉ (assert dur) : mappées + skippées == 83. Aucune clé golden n'est oubliée en silence.
// Chaque skip porte sa raison en une ligne (hors-catalogue / doublon / variante-APPROX). Chaque
// naLoose (parité na assouplie) porte sa raison : divergence de warm-up documentée du port.
//
// Run : node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test --experimental-strip-types \
//         src/flux/lang/goldens.test.mjs
// Ramassé par le glob src/flux/lang/*.test.mjs de `npm run test:flux`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { toDisplaySinks } from './sink-f32.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const G = JSON.parse(readFileSync(join(HERE, '../../indicators/golden/golden-vectors.json'), 'utf8'));
const N = G.meta.N;

// ── construction du BarData f64 depuis G.inputs (mêmes quantifications f32 que le natif) ──
// time synthétique 1700000000 + i·60 (les indicateurs du corpus n'en dépendent pas : aucun
// n'est intraday-session ni VWAP-ancré à un jour — vwap du corpus est cumulatif global).
function mkData() {
  const f64 = (arr) => { const o = new Float64Array(arr.length); o.set(arr); return o; };
  const time = new Float64Array(N);
  for (let i = 0; i < N; i++) time[i] = 1700000000 + i * 60;
  return {
    time,
    open: f64(G.inputs.open),
    high: f64(G.inputs.high),
    low: f64(G.inputs.low),
    close: f64(G.inputs.close),
    volume: f64(G.inputs.volume),
  };
}
const DATA = mkData();

// ── pipeline flux → sinks f32 (idiome i6.test.mjs) ──
function runFlux(src) {
  const parsed = parseFlux(src);
  const prog = lowerProgram(src, parsed.tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 0, `infer errors [${src}]: ${JSON.stringify(errs)}`);
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, `lowering non supporté [${src}]: ${JSON.stringify(res.unsupported)}`);
  const run = runDag(res.dag, DATA);
  assert.ok(run.ok, `run échoué [${src}]: ${run.ok ? '' : run.error}`);
  return toDisplaySinks(run);
}
// cache par programme : plusieurs colonnes (records éclatés) partagent un run.
const _cache = new Map();
function sinksFor(src) {
  let s = _cache.get(src);
  if (!s) { s = runFlux(src); _cache.set(src, s); }
  return s;
}

// ── checkGolden LOCAL (miroir natif) : na-parité STRICTE sauf naLoose documenté ──
// naLoose : tolère un mismatch na SEULEMENT au sens (golden null ∧ flux fini) OU (golden fini ∧
// flux na). Une différence de VALEUR (deux finis) est toujours vérifiée aux tolérances.
function checkGolden(name, computed, { absTol = 1e-3, relTol = 1e-4, naLoose = null } = {}) {
  const expected = G.results[name];
  assert.ok(expected, `golden absent: ${name}`);
  assert.equal(computed.length, expected.length, `${name}: longueurs ${computed.length} != ${expected.length}`);
  let compared = 0, maxAbs = 0, maxRel = 0, naSkips = 0;
  for (let i = 0; i < expected.length; i++) {
    const e = expected[i]; // null = NaN
    const g = computed[i];
    if (e === null) {
      if (Number.isNaN(g)) continue;
      if (naLoose) { naSkips++; continue; } // golden na, flux fini : divergence warm-up documentée
      assert.ok(false, `${name}[${i}]: golden NaN mais flux ${g} (warm-up divergent)`);
    }
    if (Number.isNaN(g)) {
      if (naLoose) { naSkips++; continue; } // golden fini, flux na : idem
      assert.ok(false, `${name}[${i}]: flux NaN mais golden ${e} (warm-up divergent)`);
    }
    compared++;
    const abs = Math.abs(g - e);
    const rel = abs / Math.max(Math.abs(e), 1e-12);
    if (abs > maxAbs) maxAbs = abs;
    if (rel > maxRel) maxRel = rel;
    assert.ok(
      abs <= absTol || rel <= relTol,
      `${name}[${i}]: flux=${g} golden=${e} abs=${abs.toExponential(2)} rel=${rel.toExponential(2)}`,
    );
  }
  assert.ok(compared > 0, `${name}: aucune valeur comparée`);
  return { compared, maxAbs, maxRel, naSkips };
}

// ── extraction d'une colonne par NOM de champ dans un sink (records éclatés) ──
// Idiome retenu : `plot fn(...)` (record ENTIER) → UN sink porteur de toutes les colonnes avec
// `names` renseigné (ex. ['upper','middle','lower']) ⇒ sélection par nom de champ. (La forme
// destructurée `{a,b}=f()\nplot a` produit 1 sink/plot mais `names=[null]` — nom perdu.)
function col(sinks, sinkIdx, fieldName) {
  const sink = sinks[sinkIdx];
  assert.ok(sink, `sink index ${sinkIdx} absent (n=${sinks.length})`);
  if (fieldName === null) {
    assert.equal(sink.columns.length, 1, `sink ${sinkIdx}: attendu 1 colonne (expr simple), vu ${sink.columns.length}`);
    return sink.columns[0];
  }
  const c = sink.names.indexOf(fieldName);
  assert.ok(c >= 0, `champ « ${fieldName} » absent des names ${JSON.stringify(sink.names)}`);
  return sink.columns[c];
}

// ── LA TABLE DE MAPPING : cléGolden → { src, sink, field, opts? } ────────────────
// Un `plot expr` = 1 sink, colonne unique (field:null). Un `plot record.champ` OU un
// `{a,b}=f()\nplot a\nplot b` = 1 sink PAR plot. On repère la colonne par le NOM de champ du
// sink (sink-f32 propage `names`). Les params reflètent EXACTEMENT conformance.test.mjs.
//
// opts.absTol/relTol élargis LOCALEMENT (jamais globalement), chacun avec sa raison en commentaire.
// opts.naLoose porte une raison : divergence de warm-up documentée du port flux.
const MAP = {
  // ── Moyennes mobiles ── (kernels ema/sma/wma/smma + composites dema/tema/hma)
  sma: { src: 'plot sma(close, 14)', sink: 0, field: null },
  ema: { src: 'plot ema(close, 14)', sink: 0, field: null },
  wma: { src: 'plot wma(close, 14)', sink: 0, field: null },
  smma: { src: 'plot smma(close, 14)', sink: 0, field: null },
  dema: { src: 'plot dema(close, 14)', sink: 0, field: null },
  tema: { src: 'plot tema(close, 14)', sink: 0, field: null },
  hma: { src: 'plot hma(close, 14)', sink: 0, field: null },

  // ── Transformations de prix ── (sourceless H/L/C/O)
  typical_price: { src: 'plot typical()', sink: 0, field: null },
  median_price: { src: 'plot median()', sink: 0, field: null },
  balance_of_power: { src: 'plot balanceOfPower()', sink: 0, field: null },
  true_range: { src: 'plot trueRange()', sink: 0, field: null },
  // average_price = (O+H+L+C)/4 = la source-hôte `ohlc4` (first-class dans le catalogue, ≡ golden).
  average_price: { src: 'plot ohlc4', sink: 0, field: null },

  // ── Volatilité / bandes ──
  stddev: { src: 'plot stdev(close, 14)', sink: 0, field: null },
  bb_upper: { src: 'plot bollinger(close, 14, 2)', sink: 0, field: 'upper' },
  bb_mid: { src: 'plot bollinger(close, 14, 2)', sink: 0, field: 'middle' },
  bb_lower: { src: 'plot bollinger(close, 14, 2)', sink: 0, field: 'lower' },
  atr: { src: 'plot atr(14)', sink: 0, field: null },
  donch_upper: { src: 'plot donchian(14)', sink: 0, field: 'upper' },
  donch_lower: { src: 'plot donchian(14)', sink: 0, field: 'lower' },

  // ── Corrections CANONIQUES (lot D) ──
  // keltner canon : EMA(14) ± 2·ATR(10) — (série, période=14, mult=2, atrPériode=10)
  keltner_canon_upper: { src: 'plot keltner(close, 14, 2, 10)', sink: 0, field: 'upper' },
  keltner_canon_mid: { src: 'plot keltner(close, 14, 2, 10)', sink: 0, field: 'middle' },
  keltner_canon_lower: { src: 'plot keltner(close, 14, 2, 10)', sink: 0, field: 'lower' },
  choppiness_canon: { src: 'plot choppiness(14)', sink: 0, field: null },
  hv_canon: { src: 'plot historicalVolatility(close, 14)', sink: 0, field: null },
  // stdErrorBands canon : lissage SMA(3), (série, période=14, mult=2)
  seb_canon_upper: { src: 'plot stdErrorBands(close, 14, 2)', sink: 0, field: 'upper' },
  seb_canon_mid: { src: 'plot stdErrorBands(close, 14, 2)', sink: 0, field: 'middle' },
  seb_canon_lower: { src: 'plot stdErrorBands(close, 14, 2)', sink: 0, field: 'lower' },
  // coppock canon : WMA(10), (série, roc-long=14, roc-court=11, wma=10)
  coppock_canon: { src: 'plot coppock(close, 14, 11, 10)', sink: 0, field: null },
  // fisher canon : Ehlers Value1, période 14
  fisher_canon: { src: 'plot fisher(14)', sink: 0, field: 'fisher' },
  // rvi canon : SWMA [1,2,2,1], période 10
  rvi_canon: { src: 'plot rvi(10)', sink: 0, field: 'rvi' },
  rvi_signal_canon: { src: 'plot rvi(10)', sink: 0, field: 'signal' },
  // mfi canon : période 14
  mfi_canon: { src: 'plot mfi(14)', sink: 0, field: null },
  // klinger canon : Volume Force cumulé, (rapide=34, lente=55, signal=13 par défaut)
  klinger_canon: { src: 'plot klingerOscillator(34, 55)', sink: 0, field: 'kvo' },
  // chopZone canon : angle signé EMA(34) en DEGRÉS (flux ANGLE ≡ golden deg·arctan). absTol élargi :
  // ema[i]−ema[i-1] sur l'EMA stockée f32 → annulation catastrophique (valeurs ~90 quasi-égales)
  // amplifiant l'arrondi f32 vs le golden f64 (raison IDENTIQUE au natif, même 5e-3).
  chopzone_canon: { src: 'plot chopZone(34)', sink: 0, field: null, opts: { absTol: 5e-3 } },

  // ── Oscillateurs & momentum ──
  cci: { src: 'plot cci(close, 14)', sink: 0, field: null },
  roc: { src: 'plot roc(close, 14)', sink: 0, field: null },
  momentum: { src: 'plot momentum(close, 14)', sink: 0, field: null },
  rsi: { src: 'plot rsi(close, 14)', sink: 0, field: null },
  stoch_k: { src: 'plot stochastic(14, 3)', sink: 0, field: 'k' },
  stoch_d: { src: 'plot stochastic(14, 3)', sink: 0, field: 'd' },
  macd_line: { src: 'plot macd(close)', sink: 0, field: 'macd' },
  macd_signal: { src: 'plot macd(close)', sink: 0, field: 'signal' },
  macd_hist: { src: 'plot macd(close)', sink: 0, field: 'hist' },
  price_osc: { src: 'plot priceOscillator(close, 12, 24)', sink: 0, field: null },
  trix: { src: 'plot trix(close, 14)', sink: 0, field: null },
  cmo: { src: 'plot cmo(close, 14)', sink: 0, field: null },
  dpo: { src: 'plot dpo(close, 20)', sink: 0, field: null },
  chaikin_vol: { src: 'plot chaikinVolatility(10)', sink: 0, field: null },
  corr_self: { src: 'plot correl(close, close, 14)', sink: 0, field: null },
  // Implémentations RÉELLES (réf numpy indépendante)
  connors_rsi_real: { src: 'plot connorsRsi(close, 3, 2, 100)', sink: 0, field: null },
  asi_real: { src: 'plot accumulativeSwingIndex(1)', sink: 0, field: null },

  // ── Volume / flux ──
  obv: { src: 'plot obv()', sink: 0, field: null },
  pvt: { src: 'plot pvt()', sink: 0, field: null },
  ad: { src: 'plot ad()', sink: 0, field: null },
  cmf: { src: 'plot cmf(14)', sink: 0, field: null },
  vwap: { src: 'plot vwap()', sink: 0, field: null },
  vol_osc: { src: 'plot volumeOscillator(12, 26)', sink: 0, field: null },
  eom: { src: 'plot eom()', sink: 0, field: null },

  // ── Structure & tendance ──
  pivot_p: { src: 'plot pivotStandard()', sink: 0, field: 'p' },
  pivot_r1: { src: 'plot pivotStandard()', sink: 0, field: 'r1' },
  pivot_s1: { src: 'plot pivotStandard()', sink: 0, field: 's1' },
  // 52w : le golden est la fenêtre GLISSANTE 252 (année boursière) ; le défaut flux est 365
  // (crypto 7j/7) → on passe 252 explicitement pour tester la parité de FORMULE.
  '52w_high': { src: 'plot fiftyTwoWeek(252)', sink: 0, field: 'high' },
  '52w_low': { src: 'plot fiftyTwoWeek(252)', sink: 0, field: 'low' },
  kdj_k_canon: { src: 'plot kdj(9, 3, 3)', sink: 0, field: 'k' },
  kdj_d_canon: { src: 'plot kdj(9, 3, 3)', sink: 0, field: 'd' },
  kdj_j_canon: { src: 'plot kdj(9, 3, 3)', sink: 0, field: 'j' },
  stoch_rsi_k_canon: { src: 'plot stochRsi(close, 14, 14, 3, 3)', sink: 0, field: 'k' },
  stoch_rsi_d_canon: { src: 'plot stochRsi(close, 14, 14, 3, 3)', sink: 0, field: 'd' },
  adx_canon: { src: 'plot adx(14)', sink: 0, field: 'adx' },
  adx_pdi_canon: { src: 'plot adx(14)', sink: 0, field: 'plusDi' },
  adx_ndi_canon: { src: 'plot adx(14)', sink: 0, field: 'minusDi' },
  // cks canon : (période=10, mult=1, lissage=9)
  cks_long_canon: { src: 'plot chandeKrollStop(10, 1, 9)', sink: 0, field: 'long' },
  cks_short_canon: { src: 'plot chandeKrollStop(10, 1, 9)', sink: 0, field: 'short' },
  pdm: { src: 'plot directionalMovement()', sink: 0, field: 'plus' },
  ndm: { src: 'plot directionalMovement()', sink: 0, field: 'minus' },
  aroon_up: { src: 'plot aroon(14)', sink: 0, field: 'up' },
  aroon_dn: { src: 'plot aroon(14)', sink: 0, field: 'down' },
};

// ── SKIPS documentés : clés golden NON mappables au catalogue flux (une ligne = une raison) ──
const SKIP = {
  volume: 'input brut (passthrough vol.copy()) — pas un indicateur : hors-catalogue',
  spread: 'doublon de `momentum` (golden = momentum(close,14)) sous une autre clé — pas de builtin distinct',
  ratio: 'close[i]/close[i-P] — pas de builtin flux (opérateur de démo, hors-catalogue)',
  adv_dec: 'advance/decline line — pas porté au catalogue flux',
  majority: 'majority rule (vote directionnel) — pas porté au catalogue flux',
  asi: 'ASI [APPROX] = cumsum(momentum(1)) ; le catalogue porte le VRAI Wilder ASI → mappé via `asi_real`, cette variante approx est ignorée',
};

// ── familles pour des messages d'échec lisibles ──
const FAMILIES = {
  'moyennes mobiles': ['sma', 'ema', 'wma', 'smma', 'dema', 'tema', 'hma'],
  'prix': ['typical_price', 'median_price', 'balance_of_power', 'true_range', 'average_price'],
  'volatilité & bandes': ['stddev', 'bb_upper', 'bb_mid', 'bb_lower', 'atr', 'donch_upper', 'donch_lower',
    'keltner_canon_upper', 'keltner_canon_mid', 'keltner_canon_lower', 'choppiness_canon', 'hv_canon',
    'seb_canon_upper', 'seb_canon_mid', 'seb_canon_lower', 'chaikin_vol'],
  'oscillateurs & momentum': ['cci', 'roc', 'momentum', 'rsi', 'stoch_k', 'stoch_d', 'macd_line', 'macd_signal',
    'macd_hist', 'price_osc', 'trix', 'cmo', 'dpo', 'coppock_canon', 'fisher_canon', 'chopzone_canon',
    'corr_self', 'connors_rsi_real'],
  'records structurels': ['rvi_canon', 'rvi_signal_canon', 'mfi_canon', 'klinger_canon', 'pivot_p', 'pivot_r1',
    'pivot_s1', 'kdj_k_canon', 'kdj_d_canon', 'kdj_j_canon', 'stoch_rsi_k_canon', 'stoch_rsi_d_canon',
    'adx_canon', 'adx_pdi_canon', 'adx_ndi_canon', 'cks_long_canon', 'cks_short_canon', 'pdm', 'ndm',
    'aroon_up', 'aroon_dn', '52w_high', '52w_low'],
  'volume': ['obv', 'pvt', 'ad', 'cmf', 'vwap', 'vol_osc', 'eom', 'asi_real'],
};

// accumulateur de marges par famille (pires maxAbs/maxRel), affiché en fin de run
const worst = {};
function recordMargin(fam, key, r) {
  const w = worst[fam] ?? (worst[fam] = { maxAbs: 0, maxRel: 0, absKey: '', relKey: '', naSkips: 0 });
  if (r.maxAbs > w.maxAbs) { w.maxAbs = r.maxAbs; w.absKey = key; }
  if (r.maxRel > w.maxRel) { w.maxRel = r.maxRel; w.relKey = key; }
  w.naSkips += r.naSkips;
  console.log(`    ${key}: ${r.compared} pts — maxAbs=${r.maxAbs.toExponential(2)} maxRel=${r.maxRel.toExponential(2)}${r.naSkips ? ` naSkips=${r.naSkips}` : ''}`);
}

function checkKey(fam, key) {
  const m = MAP[key];
  assert.ok(m, `clé non mappée: ${key}`);
  const sinks = sinksFor(m.src);
  const computed = col(sinks, m.sink, m.field);
  const r = checkGolden(key, computed, m.opts);
  recordMargin(fam, key, r);
}

// ── un test par FAMILLE ──
for (const [fam, keys] of Object.entries(FAMILIES)) {
  test(`golden flux — ${fam} (${keys.length})`, () => {
    console.log(`  [${fam}]`);
    for (const key of keys) checkKey(fam, key);
  });
}

// ── test de TOTALITÉ : mappées + skippées == 83, aucune clé oubliée ──
test('golden flux — totalité : mappées + skippées == 83 (aucune clé silencieuse)', () => {
  assert.equal(G.meta.N, 1000, 'corpus N=1000');
  assert.equal(G.meta.seed, 42, 'corpus seed 42');
  const allGolden = Object.keys(G.results).sort();
  assert.equal(allGolden.length, 83, `attendu 83 clés golden, vu ${allGolden.length}`);

  const mapped = new Set(Object.keys(MAP));
  const skipped = new Set(Object.keys(SKIP));

  // 1. mappées ⊎ skippées == golden (partition exacte)
  const overlap = [...mapped].filter((k) => skipped.has(k));
  assert.equal(overlap.length, 0, `clés à la fois mappées ET skippées: ${overlap}`);
  const covered = new Set([...mapped, ...skipped]);
  const missing = allGolden.filter((k) => !covered.has(k));
  assert.equal(missing.length, 0, `clés golden NON couvertes (ni mappées ni skippées): ${missing}`);
  const extra = [...covered].filter((k) => !G.results[k]);
  assert.equal(extra.length, 0, `clés référencées mais ABSENTES du golden: ${extra}`);
  assert.equal(mapped.size + skipped.size, 83, `mappées(${mapped.size}) + skippées(${skipped.size}) != 83`);

  // 2. chaque clé de FAMILY est mappée, et couvre EXACTEMENT les mappées (pas d'orpheline)
  const inFamilies = new Set(Object.values(FAMILIES).flat());
  const famExtra = [...inFamilies].filter((k) => !mapped.has(k));
  assert.equal(famExtra.length, 0, `clés dans une famille mais PAS mappées: ${famExtra}`);
  const mappedNotInFamily = [...mapped].filter((k) => !inFamilies.has(k));
  assert.equal(mappedNotInFamily.length, 0, `clés mappées absentes de toute famille (jamais testées): ${mappedNotInFamily}`);

  console.log(`\n  ── TOTALITÉ ── mappées=${mapped.size} skippées=${skipped.size} somme=${mapped.size + skipped.size}/83`);
  console.log('  SKIPS:');
  for (const [k, why] of Object.entries(SKIP)) console.log(`    - ${k}: ${why}`);
});

// ── récapitulatif des pires marges par famille (affiché après tous les tests) ──
test('golden flux — récap marges (pires maxAbs/maxRel par famille)', () => {
  // ce test dépend des autres ayant tourné : node:test exécute en ordre de déclaration en série.
  console.log('\n  ── PIRES MARGES PAR FAMILLE ──');
  for (const fam of Object.keys(FAMILIES)) {
    const w = worst[fam];
    if (!w) continue;
    console.log(`    ${fam}: maxAbs=${w.maxAbs.toExponential(2)} (${w.absKey}) maxRel=${w.maxRel.toExponential(2)} (${w.relKey})${w.naSkips ? ` naSkips=${w.naSkips}` : ''}`);
  }
  assert.ok(Object.keys(worst).length > 0, 'aucune marge enregistrée — les tests de famille ont-ils tourné ?');
});

// ── MORSURE golden : la comparaison checkGolden MORD (non-vacuité) ──
// Les LOIS métamorphiques byte-exactes (échelle ×2, causalité, interp≡live, sous-ensemble de plots)
// et leur morsure ont été FACTORISÉES dans le harnais partagé src/flux/lang/metamorphic.test.mjs
// (primitives dans tests/flux-lawkit.mjs) — fin des métamorphiques éparpillés (audit §3.2). Ici on
// garde la morsure GOLDEN-spécifique : prouver, par mutants POSÉS → détectés, que la comparaison
// checkGolden elle-même mord (tolérance + na-parité), qu'aucun retrofit du harnais ne couvre.
test('golden flux — MORSURE : checkGolden détecte les écarts (tolérance + na-parité, non-vacuité)', () => {
  const good = Float32Array.from(col(sinksFor('plot sma(close, 14)'), 0, null)); // copie (colonnes = vues cachées)
  // (M1) valeur perturbée AU-DELÀ de la tolérance (abs>1e-3 ET rel>1e-4) ⇒ throw
  const mVal = Float32Array.from(good); mVal[200] += 1; // sma~100 ⇒ abs=1, rel=1e-2 : hors des DEUX bornes
  assert.throws(() => checkGolden('sma', mVal), /sma\[200\]/, 'M1 : valeur hors-tolérance attrapée');
  // (M1bis) perturbation DANS la tolérance ⇒ PASSE (la borne n'est pas trop stricte)
  const mOk = Float32Array.from(good); mOk[200] += 1e-9;
  assert.doesNotThrow(() => checkGolden('sma', mOk), 'M1bis : valeur dans la tolérance passe');
  // (M2) na-parité stricte : flux NaN où golden fini ⇒ throw
  const mNa = Float32Array.from(good); mNa[200] = NaN;
  assert.throws(() => checkGolden('sma', mNa), /flux NaN mais golden/, 'M2 : flux na où golden fini');
  // (M2bis) flux fini où golden na (warm-up) ⇒ throw
  const firstNull = G.results.sma.indexOf(null);
  assert.ok(firstNull >= 0, 'sma golden a bien un warm-up null');
  const mFin = Float32Array.from(good); mFin[firstNull] = 5;
  assert.throws(() => checkGolden('sma', mFin), /golden NaN mais flux/, 'M2bis : flux fini où golden na');
  console.log('  morsure golden : M1/M1bis (tolérance) · M2/M2bis (na-parité) — mordent');
});
