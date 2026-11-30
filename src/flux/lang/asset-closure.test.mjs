// src/flux/lang/asset-closure.test.mjs — A9 CLOSURE : the "gate = class" proof.
//
// Flux is pure math ⇒ A9 (asset tags) is an ALGEBRA ⇒ the test domain is INFERRED by
// construction, not hunted surface-by-surface. Every op belongs to exactly ONE semantic class,
// each with a canonical gate:
//
//   RELATIONAL   (orders/compares 2 operands)   → cmpOrd / cmpEq          ← the only leak surface
//   COMBINATORY  (combines 2 operands)          → addClass/mulClass/divClass
//   SELECTIVE    (returns ONE operand)          → ⊔ widen (RATIFIED to widen, NOT to gate)
//   DOMAIN-REST. (needs dimensionless)          → sansDim
//   ERASING      (drops tag → num)              → no gate
//
// THEOREM (the bug theorem, from six sealed rounds R88-R107): every A9 under-rejection = a
// RELATIONAL op implementing the SELECTIVE gate (`join` widening) instead of its canonical
// cmpOrd/cmpEq. The class has members BEYOND scalar expressions — sink (fill), navigable-query
// (floorKey/range), optimizer-interval (opt.*) — each a relational surface.
//
// CLOSURE: a surface is RELATIONAL ⟺ it emits a cross-operand cmp/lexLess at the DAG. This file
// enumerates EVERY such surface, runs a cross-asset program per surface (BTC-USD vs BTC-EUR =
// cross-currency; vs ETH-USD = cross-base), and asserts ALL gate — with the scalar `+`/`>` as
// the twin-oracle parity anchor, and same-asset controls proving NO over-rejection. 100% green
// ⇒ the relational class is SOUND on the whole space, by construction — not "not found in N
// rounds". A future surface that leaks fails here immediately (permanent regression banc).
//
// Run : node --test --experimental-strip-types src/flux/lang/asset-closure.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';

function errsOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const inf = inferProgram(lowerProgram(src, tree));
  return inf.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code ?? String(d));
}
const gates = (src) => errsOf(src).includes('ErrDim');
const clean = (src) => errsOf(src).length === 0;

// Cross-asset operands. BTC-USD vs BTC-EUR = cross-CURRENCY (the twin-oracle anchor: `+`/`>`
// gate it). BTC-USD vs ETH-USD = cross-BASE. Same-asset = BTC-USD close vs open (control).
const A = 'series("BTC-USD").close';   // reference
const A2 = 'series("BTC-USD").open';   // SAME asset, different field (control)
const X = 'series("BTC-EUR").close';   // cross-currency (± and > GATE this pair)
const XB = 'series("ETH-USD").close';  // cross-base

// ── the twin oracle — the parity anchor (if these don't gate, the method is void) ────────────
test('A9 CLOSURE — twin oracle : scalar + and > GATE the cross-currency pair (BTC-USD vs BTC-EUR)', () => {
  assert.ok(gates(`plot ${A} + ${X}`), 'oracle + : BTC-USD + BTC-EUR gates');
  assert.ok(gates(`plot ${A} > ${X} ? 1:0`), 'oracle > : BTC-USD > BTC-EUR gates');
  assert.ok(gates(`plot ${A} + ${XB}`), 'oracle + cross-base : BTC-USD + ETH-USD gates');
});

// ── the RELATIONAL class — every surface, cross-asset MUST gate (parity with the oracle) ──────

// PURE-ORDERED (cmpOrd folds isAssetMismatch ⇒ ANY base OR quote mismatch gates). atan2 is NOT
// here: it is a fused ÷ (COMBINATORY, divClass gate) with an fx/ratio nuance — tested separately.
const ORDERED = [
  ['binary <',   (a, b) => `plot ${a} < ${b} ? 1:0`],
  ['binary >',   (a, b) => `plot ${a} > ${b} ? 1:0`],
  ['binary <=',  (a, b) => `plot ${a} <= ${b} ? 1:0`],
  ['binary >=',  (a, b) => `plot ${a} >= ${b} ? 1:0`],
  ['math.min',   (a, b) => `plot math.min(${a}, ${b})`],
  ['math.max',   (a, b) => `plot math.max(${a}, ${b})`],
  ['clamp',      (a, b) => `plot clamp(${a}, ${b}, ${b})`],
];

test('A9 CLOSURE — ORDERED family (cmpOrd surface) : every cross-asset instance GATES, same-asset CLEAN', () => {
  for (const [label, prog] of ORDERED) {
    assert.ok(gates(prog(A, X)),  `${label} : cross-currency GATES`);
    assert.ok(gates(prog(A, XB)), `${label} : cross-base GATES`);
    assert.ok(clean(prog(A, A2)), `${label} : same-asset CLEAN (no over-rejection)`);
  }
});

// atan2 ∈ COMBINATORY (fused ÷, divClass) : same-quote (÷=ratio) and same-base (÷=fx) are DEFINED
// — only both-base-AND-quote-diff gates. This is the divClass nuance, NOT cmpOrd (R99).
test('A9 CLOSURE — atan2 divClass nuance : both-diff gates, ratio/fx defined', () => {
  const S = 'a=series("BTC-USD")\nb=series("ETH-EUR")\nc=series("ETH-USD")\nd=series("BTC-EUR")';
  assert.ok(gates(`${S}\nplot math.atan2(a.close, b.close)`), 'atan2 both-diff (BTC-USD vs ETH-EUR) : gates');
  assert.ok(clean(`${S}\nplot math.atan2(a.close, c.close)`), 'atan2 same-quote diff-base (÷=ratio) : clean');
  assert.ok(clean(`${S}\nplot math.atan2(a.close, d.close)`), 'atan2 same-base diff-quote (÷=fx) : clean');
});

// EQUALITY family (cmpEq surface) — == / != gate the same pair.
test('A9 CLOSURE — EQUALITY family (cmpEq surface) : == / != GATE cross-asset, same-asset CLEAN', () => {
  for (const op of ['==', '!=']) {
    assert.ok(gates(`plot ${A} ${op} ${X} ? 1:0`),  `${op} : cross-currency GATES`);
    assert.ok(gates(`plot ${A} ${op} ${XB} ? 1:0`), `${op} : cross-base GATES`);
    assert.ok(clean(`plot ${A} ${op} ${A2} ? 1:0`), `${op} : same-asset CLEAN`);
  }
});

// SINK surface — `fill lo..hi` is an ordered band (R105).
test('A9 CLOSURE — SINK fill (ordered band) : cross-asset GATES, same-asset CLEAN', () => {
  assert.ok(gates(`fill ${A} .. ${X}`),  'fill cross-currency GATES');
  assert.ok(gates(`fill ${A} .. ${XB}`), 'fill cross-base GATES');
  assert.ok(clean('fill series("BTC-USD").high .. series("BTC-USD").low'), 'fill same-asset CLEAN');
});

// NAVIGABLE-QUERY surface — floorKey/ceilKey/range/rangeDesc (Map+Set) query ORDER (R106).
// get/has = EQUALITY query = ratified vacuous (R96), NOT a gate.
test('A9 CLOSURE — NAVIGABLE ordered queries : cross-asset GATES, same-asset CLEAN, get/has ratified', () => {
  const BH = 'series("BTC-USD").high', BL = 'series("BTC-USD").low';
  const EL = 'series("ETH-USD").low', EH = 'series("ETH-USD").high';
  const M = `m = Map.empty(4).insert(${A}, ${BH})\n`, Z = `z = Set.empty(4).add(${A})\n`;
  assert.ok(gates(`${M}plot m.floorKey(${X})`),  'Map.floorKey cross-currency GATES');
  assert.ok(gates(`${M}plot m.ceilKey(${X})`),   'Map.ceilKey cross-currency GATES');
  assert.ok(gates(`${M}plot m.floorKey(${XB})`), 'Map.floorKey cross-base GATES');
  assert.ok(gates(`${M}plot m.range(${EL}, ${EH}, 4)[0].key`),     'Map.range cross-asset bounds GATES');
  assert.ok(gates(`${M}plot m.rangeDesc(${EL}, ${EH}, 4)[0].key`), 'Map.rangeDesc cross-asset bounds GATES');
  assert.ok(gates(`${Z}plot z.floorKey(${X})`),  'Set.floorKey cross-currency GATES');
  assert.ok(gates(`${Z}plot z.ceilKey(${X})`),   'Set.ceilKey cross-currency GATES');
  assert.ok(clean(`${M}plot m.floorKey(${A2})`), 'Map.floorKey same-asset CLEAN');
  assert.ok(clean(`${M}plot m.range(${BL}, ${BH}, 4)[0].key`), 'Map.range same-asset CLEAN');
  assert.ok(clean(`${M}plot m.get(${X})`),       'Map.get(cross) equality : ratified clean (R96)');
  assert.ok(clean(`${M}plot m.has(${X}) ? 1:0`), 'Map.has(cross) equality : ratified clean (R96)');
  // membership-MUTATIONS (remove/update) decide equality against existing keys AND mutate → gate (R110).
  // givers (add/insert) grow the container (heterogeneous ⊤base, ratified R100) → widen.
  assert.ok(gates(`${Z}plot z.remove(${X}).count()`),                       'Set.remove(cross) mutation GATES (R110)');
  assert.ok(gates(`${M}plot m.remove(${X}).count()`),                       'Map.remove(cross) mutation GATES (R110)');
  assert.ok(gates(`${M}plot m.update(${X}, (v) -> nz(v,0)+1).count()`),      'Map.update(cross) mutation GATES (R110)');
  assert.ok(clean(`${Z}plot z.add(${X}).count()`),                          'Set.add(cross) giver : widen, CLEAN (grow R100)');
  assert.ok(clean(`${M}plot m.insert(${X}, open).count()`),                 'Map.insert(cross) giver : widen, CLEAN (grow R100)');
  // R111 : these gates FOLD the FULL cmpOrd/cmpEq (not just asset) — dim (volume) / kind (rsi) gate too,
  // in parity with the scalar < / == twin (asset⊊cmpOrd was the R98 partial-mirror hole).
  assert.ok(gates(`${M}plot m.floorKey(volume)`),                           'floorKey(dim≠) GATES (full cmpOrd, R111)');
  assert.ok(gates(`${M}plot m.remove(rsi(close,14)).count()`),              'remove(kind≠) GATES (full cmpEq, R111)');
});

// OPTIMIZER-INTERVAL surface — opt.* [lo,hi] is ordered + dimensionless (R107).
test('A9 CLOSURE — OPTIMIZER interval (sansDim) : cross-asset/dimensioned GATES, dimensionless CLEAN', () => {
  assert.ok(gates(`plot opt.bisect((x)->x-1, ${A}, ${X}, maxIter: 8).x`),     'bisect cross-currency GATES');
  assert.ok(gates(`plot opt.minScalar((x)->x*x, ${A}, ${X}, maxIter: 8).x`),  'minScalar cross-currency GATES');
  assert.ok(gates(`plot opt.bisect((x)->x-1, ${A}, ${XB}, maxIter: 8).x`),    'bisect cross-base GATES');
  assert.ok(gates(`plot opt.newton((x)->x-1, (x)->1, ${A}, maxIter: 8).x`),   'newton tagged x0 GATES (dimensioned)');
  assert.ok(gates(`plot opt.gradDesc((x)->x-1, (x)->1, ${A}, lr: 0.1, maxIter: 8).x`), 'gradDesc tagged x0 GATES');
  assert.ok(clean('plot opt.bisect((x)->x-1, 0, 100, maxIter: 8).x'),         'bisect lits CLEAN');
  assert.ok(clean('plot opt.bisect((x)->x-1, rsi(close,14), rsi(close,28), maxIter: 8).x'), 'bisect osc CLEAN');
});

// R16 — BLACK-SCHOLES / IMPLIED VOL : la garde s÷k était DIMENSIONNELLE seule. price[BTC,USD]
// ÷ price[BTC,EUR] rend un fx (ni top ni dim) et PASSAIT, alors que le noyau émet
// s·Φ(d1) − k·e^{−rT}·Φ(d2) — un ± entre deux ACTIFS/DEVISES distincts (A9 §303 : ± exige
// (B,Q) identiques sinon ErrDim). La prime sortait FAUSSE (deux taux EUR/USD → deux primes
// sous le MÊME label price[BTC,USD], 47.6 % d'écart) et le tag forgé RÉ-ARMAIT l'arithmétique
// de s (BS(s=A,k=X).call + A était accepté quand A + X est ErrDim). Route adjacente au finding
// A9 R126-Z2, qui ne couvrait que s ≡ k sur l'axe annotation fx. Mutants M-BS-ASSET/M-IV-ASSET.
test('A9 CLOSURE — blackScholes/impliedVol* : cross-actif et cross-devise GATENT (R16)', () => {
  assert.ok(gates(`b = fin.blackScholes(${A}, ${X}, 1.0, 0.05, 0.2)\nplot b.call`),  'BS s/k cross-DEVISE GATES');
  assert.ok(gates(`b = fin.blackScholes(${A}, ${XB}, 1.0, 0.05, 0.2)\nplot b.call`), 'BS s/k cross-BASE GATES');
  assert.ok(gates(`b = fin.blackScholes(${X}, ${A}, 1.0, 0.05, 0.2)\nplot b.put`),   'BS gate SYMÉTRIQUE (s↔k)');
  assert.ok(gates(`x = fin.impliedVol(${A}, ${A}, ${X}, 1.0, 0.05, 12)\nplot x.sigma`),    'IV k cross-devise GATES');
  assert.ok(gates(`x = fin.impliedVol(${X}, ${A}, ${A}, 1.0, 0.05, 12)\nplot x.sigma`),    'IV p cross-devise GATES (σ est num : aucun tag ne trahirait le mensonge en aval)');
  assert.ok(gates(`x = fin.impliedVolPut(${A}, ${A}, ${X}, 1.0, 0.05, 12)\nplot x.sigma`), 'IVput k cross-devise GATES (jumeau S13c)');
  assert.ok(gates(`x = fin.impliedVolPut(${X}, ${A}, ${XB}, 1.0, 0.05, 12)\nplot x.sigma`), 'IVput 3 actifs distincts GATES');
  // NON-VACUITÉ : la garde ne doit pas devenir « tout rejeter » — le mono-actif reste CLEAN,
  // et le blanchiment cesse dans le SEUL sens qui l'autorisait.
  assert.ok(clean(`b = fin.blackScholes(${A}, ${A}, 1.0, 0.05, 0.2)\nplot b.call`),  'BS mono-actif CLEAN');
  assert.ok(clean(`x = fin.impliedVol(${A}, ${A}, ${A}, 1.0, 0.05, 12)\nplot x.sigma`), 'IV mono-actif CLEAN');
  assert.ok(clean('b = fin.blackScholes(100.0, 90.0, 1.0, 0.05, 0.2)\nplot b.call'), 'BS littéraux CLEAN');
  assert.ok(gates(`b = fin.blackScholes(${A}, ${X}, 1.0, 0.05, 0.2)\nplot b.call + ${A}`), 'le BLANCHIMENT est coupé à la SOURCE (plus de prime au tag forgé à ré-armer)');
});

// R18 — `math.pow(base, exposant)` : le ride R118 (jamais joindre base⊔exposant) est délibéré
// et reste INTACT, mais il faisait rider l'ACTIF de la base sur un résultat que l'EXPOSANT
// pilote. Mesuré : math.pow(BTC-USD.close, ETH-USD.close) rend price[BTC,USD] et vaut 15418.0
// avec les données ETH ×1.0, puis 124.2 avec ×0.5 — ×124 sous une seule étiquette mono-actif,
// pilotée par un taux ABSENT du programme. C'est la CLASSE payée quatre fois (blackScholes,
// keltner, emadaptive), pas de l'hygiène dimensionnelle : le ± jumeau est ErrDim et même le ×
// jumeau dégrade honnêtement en dim[P²][⊤base,USD]. Mutant M-POW-NOASSET.
test('A9 CLOSURE — math.pow : base et exposant d\'ACTIFS distincts ⇒ GATE, le ride R118 intact (R18)', () => {
  assert.ok(gates(`x = math.pow(${A}, ${XB})\nplot x`), 'cross-base GATES');
  assert.ok(gates(`x = math.pow(${A}, ${X})\nplot x`),  'cross-devise GATES');
  assert.ok(gates(`x = math.pow(${X}, ${A})\nplot x`),  'gate SYMÉTRIQUE');
  assert.ok(gates(`plot ${A} + ${XB}`),                  'PARITÉ : le ± jumeau gate déjà');
  // NON-VACUITÉ : le ride R118 et ses formes épinglées ne bougent pas.
  assert.ok(clean('x = math.pow(close, 0.5)\nplot x'),          'pow(close, 0.5) → price : le ride R118 INTACT');
  assert.ok(clean('x = math.pow(close, 2)\nplot x'),            'pow(close, 2) → P² INTACT');
  assert.ok(clean('x = math.pow(close, close)\nplot x'),        'mono-actif CLEAN');
  assert.ok(clean(`x = math.pow(${A}, ${A2})\nplot x`),         'même actif, champs ≠ : CLEAN');
  assert.ok(clean('x = math.pow(close, ema(close, 20))\nplot x'), 'exposant dérivé du chart : CLEAN');
});

// R17 — `emadaptive(x, y)` mêle ses DEUX arguments dans un ± par barre. Les tags meas
// identiques étaient déjà exigés (A14-R20) ; l'axe ACTIF, lui, n'avait aucune porte. Dommage
// mesuré : emadaptive(BTC-USD.close, BTC-EUR.close) vaut 6.2e17 au taux 0.9 et 2.3e17 au taux
// 0.8 sous le label price[BTC,USD], quand l'ema de référence vaut 108 — deux réponses sous une
// seule étiquette, pilotées par un taux absent du programme. Mutant M-EMADAPT-NOASSET.
// ⚠ Ma première hypothèse — « le 2ᵉ argument est un facteur de lissage, donc sans-dimension » —
// était FAUSSE, et le gate l'a dit : l'exemple DOCUMENTÉ est `emadaptive(close, close)`, la
// suite décimale exige un décimal à chaque position, et units-matrix grave « tags identiques →
// légal ». Trois régressions avant de comprendre que l'axe cassé était l'ACTIF, pas la dimension.
// (`math.pow` porte un trou VOISIN et distinct sur son exposant — `math.pow(close, close)` rend
// `price` ; non traité, R118 a scellé pow. Consigné.)
test('A9 CLOSURE — emadaptive : les deux séries se mêlent en ±, le cross-actif GATE (R17)', () => {
  assert.ok(gates(`x = emadaptive(${A}, ${X})\nplot x`),   'cross-devise GATES');
  assert.ok(gates(`x = emadaptive(${A}, ${XB})\nplot x`),  'cross-base GATES');
  assert.ok(gates(`x = emadaptive(${X}, ${A})\nplot x`),   'gate SYMÉTRIQUE');
  assert.ok(gates(`plot ${A} + ${X}`),                      'PARITÉ : le ± jumeau gate déjà (la référence)');
  // NON-VACUITÉ : l'exemple documenté et le mono-actif restent CLEAN.
  assert.ok(clean('x = emadaptive(close, close)\nplot x'), 'emadaptive(close, close) — l\'exemple DOCUMENTÉ — CLEAN');
  assert.ok(clean(`x = emadaptive(${A}, ${A})\nplot x`),   'mono-actif CLEAN');
  assert.ok(clean(`x = emadaptive(${A}, ${A2})\nplot x`),  'même actif, champs ≠ : CLEAN');
  assert.ok(clean('x = emadaptive(close, 0.3)\nplot x'),   'second argument littéral CLEAN');
});

// R17 — keltner : le CENTRE ride l'actif de l'argument (ema(x)), la BANDE est SOURCELESS
// (mult·smma(trueRange) = le high/low/close du CHART). Le ± entre les deux était un ±
// cross-actif qu'aucune garde ne voyait, alors que le jumeau écrit à la main le refuse.
// Dommage mesuré, 5 moteurs : la demi-bande vaut 8.000000 quel que soit le taux EUR/USD,
// sous un label price[BTC,EUR] — deux réponses sous une seule étiquette, pilotées par un
// taux ABSENT du programme. Même forme que le finding R16 sur blackScholes.
// ⚠ asset.test.mjs:471 épingle `keltner(#,20).upper` dans la liste rideAsset : cette rangée
// passe TOUJOURS, mais désormais pour une autre raison (le gate tire avant le ±) — elle
// certifie l'axe qui n'était pas cassé. D'où ces rangées-ci, qui pinnent le VRAI axe.
// Mutant M-KELTNER-NOGATE.
test('A9 CLOSURE — keltner : bande du CHART sur un centre d\'un AUTRE actif ⇒ GATE (R17)', () => {
  assert.ok(gates(`k = keltner(${X}, 10, 2.0)\nplot k.upper`),  'keltner(cross-devise) GATES — la bande vient du chart');
  assert.ok(gates(`k = keltner(${XB}, 10, 2.0)\nplot k.middle`), 'keltner(cross-base) GATES même sur middle (le record entier est refusé)');
  assert.ok(gates(`plot ema(${X}, 10) + 2.0 * atr(10)`),         'PARITÉ : le jumeau écrit à la main gate déjà (la référence)');
  // NON-VACUITÉ : le mono-chart reste CLEAN — tous les opérandes y sont chart-dérivés.
  assert.ok(clean('k = keltner(close, 10, 2.0)\nplot k.upper'),  'keltner(close) mono-chart CLEAN');
  assert.ok(clean('k = keltner(ema(close, 5), 10, 2.0)\nplot k.lower'), 'keltner(dérivé du chart) CLEAN');
  // les FRÈRES dont la dispersion se calcule sur x, PAS sur le chart, restent CLEAN :
  // c'est ce qui distingue keltner et empêche le fix de dégénérer en « tout rejeter ».
  assert.ok(clean(`b = bollinger(${X}, 20, 2.0)\nplot b.upper`),      'bollinger(cross) CLEAN — stdev calculée sur x');
  assert.ok(clean(`b = envelopes(${X}, 20, 0.02)\nplot b.upper`),     'envelopes(cross) CLEAN — simple mise à l\'échelle de x');
  assert.ok(clean(`b = stdErrorBands(${X}, 21)\nplot b.upper`),       'stdErrorBands(cross) CLEAN — erreur-type de x');
});

// TABLE surface — column-lift (derive/where) applies the FULL scalar gate element-wise; the
// ordered join key (floorJoin, gate='ord') routes through cmpOrd. Combinatory (+) and relational
// (>) both propagate through the lift.
test('A9 CLOSURE — TABLE surface (col-lift + ordered join key) : cross-asset GATES, same-asset CLEAN', () => {
  const BH = 'series("BTC-USD").high';
  assert.ok(gates(`l = {k: ${A}, px: open}.toTable(3)\nrt = {k: ${X}, v: open}.toTable(3)\nj = l.floorJoin(rt, key: k, take: v)\nplot j.v[0]`), 'floorJoin ordered key cross-asset GATES (cmpOrd)');
  assert.ok(clean(`l = {k: ${A}, px: open}.toTable(3)\nrt = {k: ${BH}, v: open}.toTable(3)\nj = l.floorJoin(rt, key: k, take: v)\nplot j.v[0]`), 'floorJoin same-asset key CLEAN');
  assert.ok(gates(`t = {a: ${A}, b: ${X}}.toTable(3)\nu = t.derive(s: t.a + t.b)\nplot u.s[0]`), 'derive col-lift + cross-asset GATES');
  assert.ok(gates(`t = {a: ${A}, b: ${X}}.toTable(3)\nu = t.derive(s: t.a > t.b)\nplot u.s[0]`), 'derive col-lift > cross-asset GATES');
  assert.ok(clean(`t = {a: ${A}, b: ${BH}}.toTable(3)\nu = t.derive(s: t.a + t.b)\nplot u.s[0]`), 'derive col-lift same-asset CLEAN');
  assert.ok(gates(`t = {a: ${A}, b: ${X}}.toTable(3)\nu = t.where(t.a > t.b)\nplot u.count`), 'where predicate cross-asset GATES');
  assert.ok(clean(`t = {a: ${A}, b: ${BH}}.toTable(3)\nu = t.where(t.a > t.b)\nplot u.count`), 'where predicate same-asset CLEAN');
  // set-algebra EQUALITY-deciders (whole-row cmpEq): union (dedup)/intersect/except gate cross-asset.
  const TA = `a = {px: ${A}}.toTable(3)`, TX = `b = {px: ${X}}.toTable(3)`;
  assert.ok(gates(`${TA}\n${TX}\nplot a.union(b).px[0]`),     'table union (row-dedup) cross-asset GATES (R109)');
  assert.ok(gates(`${TA}\n${TX}\nplot a.intersect(b).px[0]`), 'table intersect cross-asset GATES');
  assert.ok(gates(`${TA}\n${TX}\nplot a.except(b).px[0]`),    'table except cross-asset GATES');
  assert.ok(clean(`${TA}\nd = {px: ${BH}}.toTable(3)\nplot a.union(d).px[0]`), 'table union same-asset CLEAN');
});

// ── the SELECTIVE class — RATIFIED to widen (⊔), NOT to gate : stay CLEAN cross-asset ─────────
// (proves the gate was not over-generalized into the selection class : no over-rejection.)
test('A9 CLOSURE — SELECTIVE class (ratified widen) : ternary/nz/concat stay CLEAN cross-asset', () => {
  assert.ok(clean(`plot close > 0 ? ${A} : ${X}`), 'ternary cross-asset branches : widen, CLEAN (selective)');
  assert.ok(clean(`plot nz(${A}, ${X})`),          'nz(a, cross-b) : widen, CLEAN (selective)');
  // R113 : the SELECTIVE widen is for cross-ASSET branches. But SAME-asset point⊔delta branches (nz/ternary
  // of a point and a delta) CARRY the shared tag through the join→quantity (via the affine channel), so a
  // downstream cross-asset combine GATES — they are NOT widened away. (join point⊔delta dropped the tag: R113.)
  const Bh = 'series("BTC-USD").high', Bl = 'series("BTC-USD").low', S = 'series("SOL-USD").close', Eh = 'series("ETH-USD").high', El = 'series("ETH-USD").low';
  assert.ok(gates(`plot nz(${A}, ${Bh} - ${Bl}) + ${X}`), 'nz(BTC point⊔delta) + BTC-EUR : GATES (same-asset join carries the tag, R113)');
  assert.ok(gates(`plot math.min(nz(${A}, ${Bh} - ${Bl}), ${XB})`), 'min(BTC point⊔delta, ETH) : GATES (frank-reject, R113)');
  assert.ok(clean(`plot nz(${A}, ${Eh} - ${El}) + ${S}`), 'nz(BTC point ⊔ ETH delta) cross-asset branches + SOL : widen, CLEAN (⊤base, selective)');
  // concat = UNION ALL (stack, no dedup) : the ratified widening escape hatch for cross-asset tables
  // (contrast table union which dedups → gates, R109). Set.union likewise widens (value-collection).
  assert.ok(clean(`a = {px: ${A}}.toTable(3)\nb = {px: ${X}}.toTable(3)\nplot a.concat(b).px[0]`), 'table concat (stack, no dedup) cross-asset : widen, CLEAN');
  assert.ok(clean(`a = Set.empty(3).add(${A})\nb = Set.empty(3).add(${X})\nplot a.union(b).count()`), 'Set.union (value-collection) cross-asset : widen ratified (R96/R100)');
});

// ── GATE-COMPLETENESS MATRIX : the R98/R111 partial-mirror class closed BY CONSTRUCTION ──────────
// Every RELATIONAL surface must fold the FULL relation (cmpOrd / cmpEq : asset + dim + kind + affine),
// not just isAssetMismatch (asset alone). A surface that ACCEPTS where its scalar twin (< / ==) GATES
// is a partial-mirror under-rejection (R98 min/max/clamp, R111 floorKey/remove/update). This matrix
// runs every surface × every mismatch axis and asserts parity with the twin — plus same-asset/lit
// controls stay clean (no over-rejection). The same-asset control MUST be clean, else the template is
// malformed (guards against a wrong-syntax false "leak" — the join-eq lesson). 25 surfaces × 7 ops.
const MISMATCH = ['series("BTC-EUR").close', 'series("ETH-USD").close', 'volume', 'rsi(close,14)', '(high - low)']; // asset/base/dim/kind/affine — the twin GATES all
const CLEANOP = ['series("BTC-USD").open', '50']; // same-asset / lit — the twin stays CLEAN
const ORDER_SURF = [
  ['bin >',     (b) => `plot ${A} > ${b} ? 1:0`],
  ['bin <=',    (b) => `plot ${A} <= ${b} ? 1:0`],
  ['bin >=',    (b) => `plot ${A} >= ${b} ? 1:0`],
  ['min',       (b) => `plot math.min(${A}, ${b})`],
  ['max',       (b) => `plot math.max(${A}, ${b})`],
  ['clamp',     (b) => `plot clamp(${A}, ${b}, ${b})`],
  ['fill',      (b) => `fill ${A} .. ${b}`],
  ['floorKey',  (b) => `m = Map.empty(4).insert(${A}, open)\nplot m.floorKey(${b})`],
  ['ceilKey',   (b) => `m = Map.empty(4).insert(${A}, open)\nplot m.ceilKey(${b})`],
  ['range',     (b) => `m = Map.empty(4).insert(${A}, open)\nplot m.range(${b}, ${b}, 4)[0].key`],
  ['rangeDesc', (b) => `m = Map.empty(4).insert(${A}, open)\nplot m.rangeDesc(${b}, ${b}, 4)[0].key`],
  ['floorJoin', (b) => `l = {k: ${A}, px: open}.toTable(3)\nrt = {k: ${b}, w: open}.toTable(3)\nplot l.floorJoin(rt, key: k, take: w).w[0]`],
  ['derive <',  (b) => `t = {a: ${A}, b: ${b}}.toTable(3)\nplot t.derive(s: t.a < t.b).s[0]`],
  ['where >',   (b) => `t = {a: ${A}, b: ${b}}.toTable(3)\nplot t.where(t.a > t.b).count`],
];
const EQ_SURF = [
  ['bin !=',      (b) => `plot ${A} != ${b} ? 1:0`],
  ['remove',      (b) => `m = Map.empty(4).insert(${A}, open)\nplot m.remove(${b}).count()`],
  ['update',      (b) => `m = Map.empty(4).insert(${A}, open)\nplot m.update(${b}, (v)->nz(v,0)+1).count()`],
  ['Set.remove',  (b) => `z = Set.empty(4).add(${A})\nplot z.remove(${b}).count()`],
  ['t.union',     (b) => `p = {px: ${A}}.toTable(3)\nq = {px: ${b}}.toTable(3)\nplot p.union(q).px[0]`],
  ['t.intersect', (b) => `p = {px: ${A}}.toTable(3)\nq = {px: ${b}}.toTable(3)\nplot p.intersect(q).px[0]`],
  ['t.except',    (b) => `p = {px: ${A}}.toTable(3)\nq = {px: ${b}}.toTable(3)\nplot p.except(q).px[0]`],
  ['Set.diff',    (b) => `z = Set.empty(4).add(${A})\ny = Set.empty(4).add(${b})\nplot z.diff(y).count()`],
  ['Set.subset',  (b) => `z = Set.empty(4).add(${A})\ny = Set.empty(4).add(${b})\nplot z.subset(y) ? 1:0`],
  ['t.join-eq',   (b) => `l = {k: ${A}, px: open}.toTable(3)\nrt = {k: ${b}, px2: open}.toTable(3)\nplot l.join(rt, key: k, maxFanout: 2).px[0]`],
  ['derive ==',   (b) => `t = {a: ${A}, b: ${b}}.toTable(3)\nplot t.derive(s: t.a == t.b).s[0]`],
];

test('A9 CLOSURE — gate-completeness MATRIX : every relational surface folds FULL cmpOrd/cmpEq (parity with </== twin) — partial-mirror class closed by construction', () => {
  for (const [surfs, twin] of [[ORDER_SURF, (b) => `plot ${A} < ${b} ? 1:0`], [EQ_SURF, (b) => `plot ${A} == ${b} ? 1:0`]]) {
    // sanity : the twin gates every mismatch and stays clean on the controls (the oracle is sound)
    for (const b of MISMATCH) assert.ok(gates(twin(b)), `TWIN must gate mismatch ${b}`);
    for (const b of CLEANOP) assert.ok(clean(twin(b)), `TWIN must stay clean on ${b}`);
    for (const [sname, sfn] of surfs) {
      assert.ok(clean(sfn(A2)), `${sname}: same-asset control CLEAN (else template malformed — the join-eq lesson)`);
      for (const b of CLEANOP) assert.ok(clean(sfn(b)), `${sname}(${b}): CLEAN (no over-rejection)`);
      for (const b of MISMATCH) assert.ok(gates(sfn(b)), `${sname}(${b}): GATES the full relation (parity with twin — no partial-mirror)`);
    }
  }
});

// ── TAG-PRESERVATION MATRIX : every DIMENSIONED unary math op must CARRY the A9 tag (so a downstream
//    + gates cross-asset), every ERASING (transcendental) op must DROP it (→ NUM, cross-asset clean).
//    An op that is dimensioned-for-measures but erasing-for-A9 (the R112 pow bug) is caught here. ──
test('A9 CLOSURE — tag-preservation : dimensioned unary math carries the A9 tag (op(BTC)+op(ETH) GATES), transcendentals erase it (CLEAN)', () => {
  const DIM = [ // carry the tag → cross-asset combine GATES, same-asset CLEAN
    (u) => `math.abs(${u})`, (u) => `math.floor(${u})`, (u) => `math.ceil(${u})`, (u) => `math.round(${u})`,
    (u) => `math.sqrt(${u})`, (u) => `math.pow(${u}, 2)`, (u) => `(-(${u}))`,
  ];
  const ERASE = [ // dimensionless → cross-asset combine CLEAN
    (u) => `math.log(${u})`, (u) => `math.exp(${u})`, (u) => `math.sin(${u})`,
    (u) => `math.cos(${u})`, (u) => `math.tan(${u})`, (u) => `math.atan(${u})`,
  ];
  for (const f of DIM) {
    assert.ok(gates(`plot ${f(A)} + ${f(X)}`), `dimensioned ${f('·')}: op(BTC)+op(ETH) GATES (carries tag)`);
    assert.ok(clean(`plot ${f(A)} + ${f(A2)}`), `dimensioned ${f('·')}: same-asset CLEAN (no over-rejection)`);
  }
  for (const f of ERASE) {
    assert.ok(clean(`plot ${f(A)} + ${f(X)}`), `erasing ${f('·')}: op(BTC)+op(ETH) CLEAN (→ dimensionless NUM)`);
  }
});

// ── DOMAIN-RESTRICTED / PILLAR MATRIX : the CALCUL pillars have THREE correct A9 behaviors, not one.
//    SANSDIM ops require a dimensionless input (gate a tagged/dimensioned one). TAG-CARRYING ops accept a
//    dimensioned input and RIDE its tag (so a cross-asset combine gates). DIMENSIONLESS-PRODUCING ops accept
//    a dimensioned input but return a rate/ratio (drop the tag → cross-asset combine clean). A matrix that
//    demanded "all pillars gate a tagged input" would wrongly flag volatility/cagr (the fin-family lesson). ──
test('A9 CLOSURE — domain-restricted pillars : sansDim gates tagged, tag-carrying rides, dimensionless drops', () => {
  const Bo = 'series("BTC-USD").open', Bh = 'series("BTC-USD").high', Eo = 'series("ETH-USD").open';
  // SANSDIM : a tagged/dimensioned input GATES ; a dimensionless (osc/lit) one is CLEAN.
  const SANSDIM = [
    ['fin.sharpe',   (i) => `plot fin.sharpe([${i}, ${Bo}])`,   'plot fin.sharpe([rsi(close,14), rsi(close,28)])'],
    ['fin.sortino',  (i) => `plot fin.sortino([${i}, ${Bo}])`,  'plot fin.sortino([rsi(close,14), rsi(close,28)])'],
    ['dist.normCdf', (i) => `plot dist.normCdf(${i})`,          'plot dist.normCdf(rsi(close,14))'],
    ['dist.erf',     (i) => `plot dist.erf(${i})`,              'plot dist.erf(rsi(close,14))'],
    ['mat.fft',      (i) => `plot mat.fft([${i}, ${Bo}])`,      'plot mat.fft([rsi(close,14), rsi(close,28)])'],
    ['opt.bisect',   (i) => `plot opt.bisect((x)->x-1, ${i}, ${Bo}, maxIter: 8).x`, 'plot opt.bisect((x)->x-1, 0, 100, maxIter: 8).x'],
    ['geom.len',     (i) => `plot geom.len({x: ${i}, y: ${Bo}})`, 'plot geom.len({x: 1, y: 2})'],
  ];
  for (const [name, tagged, dimless] of SANSDIM) {
    assert.ok(gates(tagged(A)), `${name}: tagged input GATES (sansDim)`);
    assert.ok(clean(dimless),   `${name}: dimensionless input CLEAN`);
  }
  // TAG-CARRYING : fin.volatility accepts prices and returns delta(el) — carries the asset → cross-asset combine GATES.
  assert.ok(gates(`plot fin.volatility([${A}, ${Bo}]) + fin.volatility([${XB}, ${Eo}])`), 'fin.volatility carries the tag : cross-asset combine GATES');
  assert.ok(clean(`plot fin.volatility([${A}, ${Bo}]) + fin.volatility([${Bh}, ${Bo}])`), 'fin.volatility same-asset : CLEAN');
  // DIMENSIONLESS-PRODUCING : fin.cagr computes v[n-1]/v[0] (ratio) → dimensionless rate → cross-asset combine CLEAN.
  assert.ok(clean(`plot fin.cagr([${A}, ${Bo}]) + fin.cagr([${XB}, ${Eo}])`), 'fin.cagr → dimensionless rate : cross-asset combine CLEAN');
});

// ── CROSS-FAMILY TAG-CARRY + RATIFIED-WIDEN MATRIX : kernels/aggregations/container-readers CARRY the
//    tag (cross-asset combine GATES), the covar-family WIDENS the asset (ratified ⊔, cross-asset CLEAN)
//    but still GATES a genuine dim mismatch. Closes the residual (R112 sweep verdict: 0 leaks). ──
test('A9 CLOSURE — cross-family : kernels/agg/container-readers carry the tag ; covar-family widens (ratified) but gates dim', () => {
  const Eo = 'series("ETH-USD").open';
  // TAG-CARRYING across families : op(BTC)+op(ETH) GATES, op(BTC)+op(BTC.open) CLEAN.
  const CARRY = [
    ['sma',   (u) => `sma(${u}, 10)`],
    ['ema',   (u) => `ema(${u}, 10)`],
    ['stdev', (u) => `stdev(${u}, 10)`],
  ];
  for (const [name, f] of CARRY) {
    assert.ok(gates(`plot ${f(A)} + ${f(X)}`), `${name} kernel carries the tag : cross-asset GATES`);
    assert.ok(clean(`plot ${f(A)} + ${f(A2)}`), `${name} kernel : same-asset CLEAN`);
  }
  // aggregation (table col-lift) carries the tag
  assert.ok(gates(`t = {a: ${A}, b: ${X}}.toTable(3)\nplot t.derive(s: t.a + t.b).s[0]`), 'table col-lift aggregation carries the tag : cross-asset GATES');
  // Deque reader carries the tag
  assert.ok(gates(`d = Deque.empty(4).pushBack(${A})\ne = Deque.empty(4).pushBack(${X})\nplot d.peekFront() + e.peekFront()`), 'Deque.peekFront carries the tag : cross-asset GATES');
  assert.ok(clean(`d = Deque.empty(4).pushBack(${A})\nplot d.peekFront() + ${A2}`), 'Deque.peekFront : same-asset CLEAN');
  // RATIFIED WIDEN (covar-family C5) : asset widens (cross-asset CLEAN) but a genuine dim mismatch GATES.
  assert.ok(clean(`plot stat.covar([${A}, ${A2}], [${X}, ${Eo}])`), 'stat.covar cross-asset : widen ratified (§3.5, dispersionProductKind), CLEAN');
  assert.ok(gates(`plot stat.variance([${A}, ${A2}]) + stat.variance([volume, volume])`), 'stat.variance : dim mismatch (price vs volume) GATES (widen is not blind)');
});

// ── PRODUCER MATRIX : the PRODUCERS (join/select/feed a value) are a surface DISTINCT from the ops —
//    the op-sweep proved the ops sound, but a producer that JOINS a point and a delta (nz/ternary/??/if/
//    scan/fold/match via joinBranches, or a heterogeneous vec literal) collapsed to a naked quantity,
//    dropping the shared asset → a downstream cross-asset combine leaked (R113/R113b, the R73-R78 class in
//    the producers). Every producer of a SAME-asset point⊔delta value must carry the tag (cross-asset combine
//    GATES) ; genuinely-cross-base branches widen (⊤base, ratified). ──
test('A9 CLOSURE — producers : a same-asset point⊔delta value carries the tag through join/vec (cross-asset combine GATES) ; cross-base branches widen', () => {
  const Bh = 'series("BTC-USD").high', Bl = 'series("BTC-USD").low', S = 'series("SOL-USD").close', Eh = 'series("ETH-USD").high', El = 'series("ETH-USD").low', V = 'series("BTC-USD").volume';
  // joinBranches + accJoin producers (R113/R114) : same-asset point⊔delta → carries tag → + cross GATES,
  // + same-asset stays CLEAN (± accumulates). R114 : the original scan/fold templates were VACUOUS —
  // scan passed a 2-param lambda (arity ErrArg, scan takes (prev)) and the nz-accumulating fold body
  // errored Σλ regardless of asset : gates() held through the WRONG ErrDim. Every template is now
  // proved SIGNIFICANT by its PAIR (cross gates AND same-asset control clean — the file's own rule) ;
  // repairing them exposed the real leak : the accumulator reducers (vec.fold/Deque.fold/loop) joined
  // seed⊔body at the KIND level (raw join), dropping the tag joinBranches carries (R114 accJoin fix).
  const PROD = [
    ['nz',         (t) => `plot nz(${A}, ${Bh} - ${Bl}) + ${t}`],
    ['ternary',    (t) => `plot (close > 0 ? ${A} : ${Bh} - ${Bl}) + ${t}`],
    ['??',         (t) => `plot (${A} ?? (${Bh} - ${Bl})) + ${t}`],
    ['if',         (t) => `plot (if close > 0 then ${A} else ${Bh} - ${Bl}) + ${t}`],
    ['scan',       (t) => `plot scan(${A}, (prev) -> ${Bh} - ${Bl}) + ${t}`],
    ['vec.fold',   (t) => `plot [1, 2, 3].fold(${A}, (acc, x) -> ${Bh} - ${Bl}) + ${t}`],
    // R115 : la MÊME sémantique par l'AUTRE route de dispatch — le préfixe fold(vec, …) route
    // vers BUILTINS.fold, l'UFCS vers NAMESPACES.vec.fold ; R114 n'avait fermé que l'UFCS.
    ['fold-préfixe', (t) => `plot fold([1, 2, 3], ${A}, (acc, x) -> ${Bh} - ${Bl}) + ${t}`],
    ['Deque.fold', (t) => `plot Deque.empty(4).pushBack(1).fold(${A}, (acc, x) -> ${Bh} - ${Bl}) + ${t}`],
    ['loop',       (t) => `plot loop(3, ${A}, (acc) -> ${Bh} - ${Bl}) + ${t}`],
    ['Map.fold',   (t) => `plot Map.empty(4).insert(1, 2).fold(${A}, (acc, en) -> ${Bh} - ${Bl}) + ${t}`],
  ];
  for (const [name, prog] of PROD) {
    assert.ok(gates(prog(X)), `producer ${name} : same-asset point⊔delta carries the tag → cross-asset GATES (R113/R114)`);
    assert.ok(clean(prog(A2)), `producer ${name} : same-asset downstream CLEAN (± accumulates — the significance control)`);
  }
  // R114 — EL slots (vec.scan / Tree.scanDown / Tree.scanDownBatch) : the affine carry cannot be
  // frozen into an element Kind (R113b) → same-asset point⊔delta FRANK-REJECTS at construction ;
  // genuinely cross-base branches stay widen (⊤base, no carry — no over-rejection).
  assert.ok(gates(`plot [1, 2, 3].scan(${A}, (acc, x) -> ${Bh} - ${Bl})[0]`), 'vec.scan el-slot : same-asset point⊔delta frank-rejects (R113b)');
  assert.ok(gates(`plot Tree.node(1).scanDown(${A}, (p, v) -> ${Bh} - ${Bl}).flatten()[0]`), 'Tree.scanDown el-slot : frank-rejects (carry cannot live in el)');
  assert.ok(gates(`plot Tree.node(1, Tree.node(2)).scanDownBatch(${A}, (p, v, kids) -> kids.map((k) -> ${Bh} - ${Bl})).flatten()[0]`), 'Tree.scanDownBatch el-slot : frank-rejects (raw batch-el join closed)');
  assert.ok(clean(`plot Tree.node(1).scanDown(${A}, (p, v) -> ${Eh} - ${El}).flatten()[0] + ${S}`), 'scanDown cross-base branches + SOL : widen (⊤base) stays CLEAN');
  // R116 — STRUCTURAL results of joinBranches (record/vec) and record-element vec literals : a LEAF
  // erasing point⊔delta (or D⊔D′) same-asset cannot carry (a leaf is a Kind — R113b) → FRANK-REJECTS
  // at the join (parallel leaf-walk erasedTaggedLeafOf) ; cross-base leaves stay widen.
  assert.ok(gates(`plot stateful({v: ${A}}, (st, bar) -> {v: ${Bh} - ${Bl}}).v`), 'stateful record leaf pt⊔delta : frank-rejects (R116)');
  assert.ok(gates(`plot (close > 0 ? {v: ${A}} : {v: ${Bh} - ${Bl}}).v`), 'ternary record leaf : frank-rejects (R116)');
  assert.ok(gates(`plot nz([${A}], [${Bh} - ${Bl}]).first()`), 'vec-branch join leaf : frank-rejects (R116)');
  assert.ok(gates(`plot [{v: ${A}}, {v: ${Bh} - ${Bl}}][0].v`), 'vec literal of records : frank-rejects (R116, structural sibling of R113b)');
  assert.ok(clean(`plot stateful({v: ${A}}, (st, bar) -> {v: ${Eh} - ${El}}).v + ${S}`), 'stateful cross-base leaves : widen stays CLEAN (R116 control)');
  assert.ok(clean(`plot stateful({v: ${A}}, (st, bar) -> {v: st.v}).v + ${A2}`), 'stateful homogeneous leaf same-asset : CLEAN (R116 control)');
  // R117 — ELEMENT-PRODUCERS : every container element-construction site (concat/unpivot columns,
  // Map/Set joinInto, Deque.push, Tree.insertChild/node kids, Set.union key-stack) joins the new
  // element at the KIND level — the R113b guard (erasure at common concrete base = frank-reject)
  // now runs at ALL of them via the shared erasedTaggedLeafOf primitive ; ⊤base widen intact.
  assert.ok(gates(`a = {k: ${A}}.toTable(3)\nb = {k: ${Bh} - ${Bl}}.toTable(3)\nplot concat(a, b).k.first()`), 'concat pt⊔delta column : frank-rejects (R117)');
  assert.ok(gates(`m = Map.empty(4).insert(1, ${A}).insert(2, ${Bh} - ${Bl})\nplot m.getOr(1, 0)`), 'Map.insert pt⊔delta value : frank-rejects (R117)');
  assert.ok(gates(`dq = Deque.empty(4).pushBack(${A}).pushBack(${Bh} - ${Bl})\nplot dq.peekFront()`), 'Deque.push pt⊔delta : frank-rejects (R117)');
  assert.ok(gates(`t = Tree.node(${A}, Tree.node(${Bh} - ${Bl}))\nplot t.flatten()[0]`), 'Tree.node kids pt⊔delta : frank-rejects (R117)');
  // R117 control : le WIDEN cross-base produit level[⊤base] (pas de frank-reject) — prouvé via ⊤+⊤ ;
  // [DURCI ⊤-widen] le consommer avec un actif RÉEL (SOL) gate désormais (le ⊤ pourrait être ≠ SOL).
  assert.ok(clean(`a = {k: ${Bh} - ${Bl}}.toTable(3)\nb = {k: ${Eh} - ${El}}.toTable(3)\nplot concat(a, b).k.first() + nz(${S}, series("DOGE-USD").close)`), 'concat cross-base : widen level[⊤base] stays CLEAN with ⊤+⊤ (R117 control)');
  assert.ok(gates(`a = {k: ${Bh} - ${Bl}}.toTable(3)\nb = {k: ${Eh} - ${El}}.toTable(3)\nplot concat(a, b).k.first() + ${S}`), '[DURCI] concat{level ⊤base} + SOL réel : GATE');
  // R118 — multi-α : pow rides its BASE (mirror R42 emadaptive), never join(base, exponent) — a
  // non-const exponent of another kind must not dissolve the tag (the R112 residue, found by the
  // R118 mechanical closure table of every raw join( site).
  assert.ok(gates(`plot math.pow(${A}, rsi(close, 14)) + ${X}`), 'pow non-const exponent : base tag rides → cross-currency GATES (R118)');
  assert.ok(clean(`plot math.pow(${A}, rsi(close, 14)) + ${A2}`), 'pow non-const exponent same-asset : CLEAN (R118 control)');
  // vec el-kind join (R113b) : a tagged dimension-erasing vec (point⊔delta / D⊔D') is rejected at
  // construction (the el-kind is a Kind, can't carry the affine tag) → the leak can't reach downstream.
  assert.ok(gates(`plot [${A}, ${Bh} - ${Bl}][0] + ${X}`), 'vec [point, delta] tagged → GATES at construction (R113b)');
  assert.ok(gates(`plot [${A}, ${V}].first() + ${X}`),     'vec [price, volume] same-base tagged → GATES (R113b)');
  // NO over-rejection : untagged / homogeneous-tagged / cross-base branches stay CLEAN.
  assert.ok(clean(`plot nz(${A}, ${Bh} - ${Bl}) + ${A2}`), 'nz(point⊔delta) + BTC.open same-asset : CLEAN (± accumulates)');
  assert.ok(clean(`plot [close, high - low][0] + rsi(close, 14)`), 'untagged [point, delta] vec : CLEAN (no tag to lose)');
  assert.ok(clean(`plot [${A}, ${A2}][0] + ${A2}`), 'homogeneous tagged vec [point, point] same-asset : CLEAN');
  assert.ok(clean(`plot nz(${A}, ${Eh} - ${El}) + ${S}`), 'nz(BTC ⊔ ETH) cross-base branches + SOL : widen, CLEAN (⊤base, ratified)');
});

// ── R120 — MULTIPLICATIVE REGIME (owner ruling « × différencié », mirror of the ratified ÷) :
//    the COVARIANCE form (both operands anchored to the SAME concrete quote) widens the base and
//    PRESERVES the quote — currency safety stays at the downstream ± ; the traps (concrete-quote
//    mismatch, quote-less side = price×volume cross-base money-flow, no quote anchor = V²) gate
//    with TRUTHFUL messages. Spec amended [R120] ; permanent matrix both directions. ──
test('A9 CLOSURE — multiplicative regime : covariance form legal (quote-anchored), traps gate, ± net holds', () => {
  const Bo = 'series("BTC-USD").open', Eo = 'series("ETH-USD").open', V = 'series("BTC-USD").volume', Ev = 'series("ETH-USD").volume';
  const dA = `(${A} - ${Bo})`, dE = `(${XB} - ${Eo})`;
  // legal : covariance form (both sides same concrete quote)
  assert.ok(clean(`plot ${dA} * ${dE}`), 'Δ×Δ same-quote cross-base : LEGAL (covariance term)');
  assert.ok(clean(`plot ${A} * ${XB}`), 'price×price same-quote : LEGAL (P²[⊤base,USD])');
  assert.ok(clean(`plot ema(${dA} * ${dE}, 5)`), 'ema(Δ×Δ) : EWMA-covariance writable');
  assert.ok(clean(`plot ${A} / ${XB}`), '÷ mirror (ratio) : ×/÷ symmetric on the same shapes');
  // traps : gate (truthful)
  assert.ok(gates(`plot ${A} * ${X}`), 'cross-CURRENCY product : GATES (concrete quotes differ)');
  assert.ok(gates(`plot ${A} * ${Ev}`), 'price×volume cross-base : GATES (money-flow trap)');
  assert.ok(gates(`plot ${V} * ${Ev}`), 'volume×volume cross-base : GATES (no quote anchor)');
  // the ± net still guards currency downstream of the widened products
  assert.ok(gates(`plot ${dA} * ${dE} + (series("BTC-EUR").close - series("BTC-EUR").open) * (series("ETH-EUR").close - series("ETH-EUR").open)`), 'P²[⊤base,USD] + P²[⊤base,EUR] : the ± net GATES');
  // unchanged controls
  assert.ok(clean(`plot ${A} * ${V}`), 'same-asset pv : unchanged');
  assert.ok(clean(`plot stat.covar([${A}, ${Bo}], [${XB}, ${Eo}])`), 'stat.covar : ratified reducer unchanged — now CONSISTENT with the manual product');
});

// ── R123 — RECIPROCAL/CHAINING ÷ REGIME (spec §3.3, ruling OQ-AC1) : lit/scalar ÷ TAGGED dim
//    = [ErrDim] AT THE SOURCE (no lit÷price edge — the old inverted-tag P⁻¹ was a build pin
//    the ruling superseded) ; lit(1)÷fx FLIPS the pair (the ONLY inversion path) ; fx[A/Q] ÷
//    fx[B/Q] CHAINS to fx[A/B] (shared DENOMINATOR only — enumerated cell). Both directions. ──

test('R123 — reciprocal gate / fx flip / triangular chaining : closure both directions', () => {
  const fxAX = `(${A} / ${X})`; // fx[USD/EUR] (same base BTC, concrete quotes)
  // reciprocal of any TAGGED dim : gates (rule absent — never a tagged P⁻¹ again)
  assert.ok(gates(`plot 1 / ${A}`), '1 ÷ price[BTC,USD] : GATES (OQ-AC1)');
  assert.ok(gates(`plot 1 / (${A} - ${A2})`), '1 ÷ level : GATES');
  assert.ok(gates(`plot 2 / ${A}`), 'num≠1 ÷ tagged : GATES (same absent rule)');
  assert.ok(gates(`plot (${A} / ${XB}) / ${A}`), 'ratio ÷ tagged price : GATES (scalar path)');
  // implicit stays permissive (master §8.5c : untagged reciprocal = bare D⁻¹)
  assert.ok(clean('plot 1 / close'), '1/close implicit : CLEAN');
  assert.ok(clean('plot 1 / (1 / close)'), 'double reciprocal implicit : CLEAN');
  // fx flip : the enumerated inversion converts BOTH ways ; lit-1 only
  assert.ok(clean(`plot series("ETH-EUR").close / (1 / ${fxAX}) - ${XB}`), '÷ flipped fx converts EUR→USD');
  assert.ok(clean(`plot ${XB} * (1 / ${fxAX}) - series("ETH-EUR").close`), '× flipped fx converts USD→EUR');
  assert.ok(clean(`plot series("ETH-EUR").close * (2 / ${fxAX}) - series("ETH-EUR").close`), '2÷fx = bare ratio (no conversion armed)');
  // triangular chaining : shared denominator cancels, converts its own target
  const chain = `(${fxAX} / (series("SOL-GBP").close / series("SOL-EUR").close))`; // fx[USD/GBP]
  assert.ok(clean(`plot series("ADA-GBP").close * ${chain} - series("ADA-USD").close`), 'chained fx CONVERTS (ex-over-rejection)');
  assert.ok(gates(`plot series("ADA-GBP").close * ${chain} - series("ADA-GBP").close`), 'chained fx no longer keeps the source quote (ex-mis-tag)');
  // F31-R124 : no shared pivot at ALL (den≠ AND num≠) → bare ratio, converts NOTHING
  const noPivot = `(${fxAX} / (series("ETH-GBP").close / series("ETH-JPY").close))`;
  assert.ok(gates(`plot series("ADA-GBP").close * ${noPivot} - series("ADA-USD").close`), 'no pivot : pseudo-chain is a bare ratio (anti-MC2 witness)');
  // R126 : the fx PAIR-annotation is a conversion TRIGGER — transforms that destroy rate-ness
  // DROP it (twin-forced : pow(fx,2)≡fx×fx→num, fx±lit≡fx±fx→ratio) ; degree-1 transports KEEP
  assert.ok(gates(`plot ${X} * math.pow(${A} / ${X}, 2) - ${A}`), 'pow(fx,2) no longer re-arms conversion');
  assert.ok(gates(`plot ${X} * ((${A} / ${X}) + 1) - ${A}`), 'fx+lit no longer re-arms conversion');
  assert.ok(clean(`plot ${X} * ema(${A} / ${X}, 5) - ${A}`), 'ema(fx) still converts (linear transport)');
});
