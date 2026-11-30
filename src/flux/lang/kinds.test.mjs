// src/flux/lang/kinds.test.mjs — lattice LAWS by exhaustive enumeration (§4.6.4 / §7.4 suite L).
//
// The lattice is finite-by-family: a representative population per family suffices to check
// the laws the spec asserts — reflexivity/antisymmetry/transitivity of ≤ (union of the
// ≤safe/≤lossy tiers), commutativity/idempotence/absorption of ⊔/⊓, and ⊔ = LEAST upper
// bound / ⊓ = GREATEST lower bound over the population. Plus the frozen algebra examples.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TOP, BOT, LIT, RATIO, SIGNAL, DIR, DEPTH, NUM, QUANTITY, STRING, COLOR, CLOCK, UI,
  PRICE, LEVEL, VOLUME, PV, TIME, DURATION, PERIOD, BARINDEX, BARSPAN, SLOPE, ANGLE,
  osc, OSC_FULL, vec, record, decimalLit, namedKind, measNum,
  kindEq, showKind, leq, join, meet, addClass, mulClass, divClass, cmpOrd, cmpEq, presentable,
  isScalar, dimLabel,
} from './kinds.ts';
import { measTagOf } from './units.ts';

const dimK = (pt, repr, asset) => ({ k: 'dim', dim: { P: 1, V: 0, T: 0, I: 0, rad: 0 }, pt, repr, trepr: 'machine', ...(asset ? { asset } : {}) });
const D2 = { r: 'decimal', scale: 2, precision: null }, D4 = { r: 'decimal', scale: 4, precision: null }, FF = { r: 'f64' };
const DEC_PRICE = dimK(true, D2), DEC_LEVEL = dimK(false, D2);
// revue Z2-F5 : la POP CROISE désormais l'axe repr décimale (scale 2 ET 4) × l'axe tag A9
// (concret / ⊤ / non-taggé) × pt — sans ce croisement, la transitivité de ≤ (deux branches
// dim disjointes) et la commutativité de ⊔ (test pt après le court-circuit repr) restaient
// non exercées (violations LATENTES). Le fix fusionne les branches leq + réordonne join.
const DEC_PRICE4 = dimK(true, D4), DEC_PRICE_BTC = dimK(true, D2, { base: 'BTC', quote: 'USD' });
const PRICE_BTC = dimK(true, FF, { base: 'BTC', quote: 'USD' }), PRICE_ETH = dimK(true, FF, { base: 'ETH', quote: 'USD' });
const PRICE_TOPTAG = dimK(true, FF, { base: null, quote: null }), PRICE_BTC_Q = dimK(true, FF, { base: 'BTC', quote: null });

// A14 (units §2) : représentants de l'axe meas — tags ≠ d'une même famille (m/km),
// composite (m²) — entrés dans l'énumération §4.6.4 comme l'axe de paire fx.
const MEAS_M = measNum(measTagOf('m'));
const MEAS_KM = measNum(measTagOf('km'));
const MEAS_M2 = measNum({ units: [{ sym: 'm', exp: 2 }] });
// §4 : la famille affine — le bit point|delta entre dans l'énumération
const MEAS_C_PT = measNum(measTagOf('C', 'point'));
const MEAS_C_DL = measNum(measTagOf('C', 'delta'));
const MEAS_F_PT = measNum(measTagOf('F', 'point'));

/** Décret units §2 (dual asset-currency §2.5) : deux tags meas ≠ d'un même kind num se
 * MEETENT au ⊥ D'AXE, PAS au GLB global lit — la correction L1 gouverne les kinds
 * incomparables, jamais les composantes de tag d'un même kind. La loi « ⊓ = GLB » est
 * donc scopée : elle exclut ces paires décrétées (leur arête est assertée à part). */
const measAxisBottomPair = (a, b) =>
  a.k === 'num' && b.k === 'num' && (a.meas || b.meas) && !kindEq(a, b) &&
  leq(a, b) === false && leq(b, a) === false;

const POP = [
  TOP, BOT, LIT, decimalLit(2), RATIO, SIGNAL, DIR, DEPTH, NUM, QUANTITY,
  MEAS_M, MEAS_KM, MEAS_M2, MEAS_C_PT, MEAS_C_DL, MEAS_F_PT,
  osc(0, 100), osc(-100, 100), osc(-1, 1), osc(0, 1), osc(30, 70), OSC_FULL,
  PRICE, LEVEL, VOLUME, PV, TIME, DURATION, PERIOD, BARINDEX, BARSPAN, SLOPE, ANGLE,
  DEC_PRICE, DEC_LEVEL, DEC_PRICE4, DEC_PRICE_BTC, dimK(true, D2, { base: null, quote: null }), dimK(true, D4, { base: null, quote: null }),
  // R23-Z6 : l'axe PRECISION entre dans la population (finie 3/5 × null=TOP, lit ET dim) —
  // sans ces représentants, les 3 mutants du treillis (join/meet/leq de l'axe) survivaient
  // à la suite COMPLÈTE : les lois n'étaient jamais exercées sur precision.
  decimalLit(2, 3), decimalLit(2, 5), dimK(true, { r: 'decimal', scale: 2, precision: 3 }), dimK(true, { r: 'decimal', scale: 2, precision: 5 }), dimK(true, { r: 'decimal', scale: 4, precision: 3 }),
  PRICE_BTC, PRICE_ETH, PRICE_TOPTAG, PRICE_BTC_Q,
  STRING, COLOR, CLOCK, UI,
  vec(PRICE, 5), vec(PRICE, 10), vec(LEVEL, 5), vec(NUM, 5),
  vec(vec(PRICE, 2), 3), vec(vec(LEVEL, 2), 3),
  record([{ name: 'a', kind: PRICE }]),
  record([{ name: 'a', kind: LEVEL }]),
  record([{ name: 'a', kind: PRICE }, { name: 'b', kind: osc(0, 100) }]),
  record([{ name: 'a', kind: record([{ name: 'x', kind: PRICE }]) }]),
  record([{ name: 'a', kind: record([{ name: 'x', kind: LEVEL }]) }]),
  { k: 'variant', name: 'V', ctors: [{ name: 'C', payload: [PRICE] }, { name: 'N', payload: [] }] },
  { k: 'variant', name: 'V', ctors: [{ name: 'C', payload: [LEVEL] }, { name: 'N', payload: [] }] },
  { k: 'variant', name: 'V', ctors: [{ name: 'C', payload: [QUANTITY] }, { name: 'N', payload: [] }] },
  { k: 'variant', name: 'W', ctors: [{ name: 'C', payload: [PRICE] }] },
  { k: 'opaque', name: 'Handle' },
  { k: 'opaque', name: 'Cursor' },
];

const le = (a, b) => leq(a, b) !== false;

test('≤ is reflexive, antisymmetric, transitive over the population', () => {
  for (const a of POP) assert.ok(le(a, a), `refl ${showKind(a)}`);
  for (const a of POP) for (const b of POP) {
    if (le(a, b) && le(b, a)) assert.ok(kindEq(a, b), `antisym ${showKind(a)} vs ${showKind(b)}`);
  }
  for (const a of POP) for (const b of POP) for (const c of POP) {
    if (le(a, b) && le(b, c)) assert.ok(le(a, c), `trans ${showKind(a)} ≤ ${showKind(b)} ≤ ${showKind(c)}`);
  }
});

test('⊔/⊓ are commutative and idempotent; absorption holds', () => {
  for (const a of POP) {
    assert.ok(kindEq(join(a, a), a), `⊔ idem ${showKind(a)}`);
    assert.ok(kindEq(meet(a, a), a), `⊓ idem ${showKind(a)}`);
  }
  for (const a of POP) for (const b of POP) {
    assert.ok(kindEq(join(a, b), join(b, a)), `⊔ comm ${showKind(a)},${showKind(b)}`);
    assert.ok(kindEq(meet(a, b), meet(b, a)), `⊓ comm ${showKind(a)},${showKind(b)}`);
    assert.ok(kindEq(meet(a, join(a, b)), a), `absorb a⊓(a⊔b) ${showKind(a)},${showKind(b)} got ${showKind(meet(a, join(a, b)))}`);
    assert.ok(kindEq(join(a, meet(a, b)), a), `absorb a⊔(a⊓b) ${showKind(a)},${showKind(b)} got ${showKind(join(a, meet(a, b)))}`);
  }
});

test('⊔ is the LEAST upper bound; ⊓ is the GREATEST lower bound (over population)', () => {
  for (const a of POP) for (const b of POP) {
    const j = join(a, b);
    assert.ok(le(a, j) && le(b, j), `⊔ bound ${showKind(a)},${showKind(b)} → ${showKind(j)}`);
    const m = meet(a, b);
    assert.ok(le(m, a) && le(m, b), `⊓ bound ${showKind(a)},${showKind(b)} → ${showKind(m)}`);
    for (const c of POP) {
      if (le(a, c) && le(b, c)) assert.ok(le(j, c), `⊔ least ${showKind(a)},${showKind(b)}: ${showKind(j)} ≰ ${showKind(c)}`);
      // A14 : paires meas décrétées ⊥-d'axe (units §2, L1-EXCLU) — hors de la loi GLB
      // globale (lit ≤ les deux mais le meet est le bas de l'axe) ; arête assertée à part.
      if (measAxisBottomPair(a, b)) continue;
      if (le(c, a) && le(c, b)) assert.ok(le(c, m), `⊓ greatest ${showKind(a)},${showKind(b)}: ${showKind(c)} ≰ ${showKind(m)}`);
    }
  }
});

test('frozen join/meet decisions (§3.2.2)', () => {
  assert.ok(kindEq(join(osc(0, 100), osc(-100, 100)), osc(-100, 100)), 'osc envelope');
  assert.ok(kindEq(join(SIGNAL, PRICE), QUANTITY), 'L2: signal⊔price=quantity, not ⊤');
  assert.ok(kindEq(join(DIR, SIGNAL), NUM), 'dir⊔signal=num');
  assert.ok(kindEq(join(PRICE, LEVEL), QUANTITY), 'antichain D⊔D→quantity');
  assert.ok(kindEq(join(PRICE, COLOR), TOP), 'inter-sort → ⊤');
  assert.ok(kindEq(meet(PRICE, VOLUME), LIT), 'L1: incomparable scalars ⊓ = lit');
  assert.ok(kindEq(meet(DIR, SIGNAL), LIT), 'dir⊓signal=lit (L1)');
  assert.ok(kindEq(meet(osc(0, 100), osc(200, 300)), LIT), 'disjoint osc ⊓ = lit (L1)');
  assert.ok(kindEq(meet(osc(0, 100), osc(50, 200)), osc(50, 100)), 'osc ⊓ = intersection');
  assert.ok(kindEq(join(vec(PRICE, 5), vec(PRICE, 10)), vec(PRICE, 10)), 'vec capacity widening');
  assert.ok(kindEq(join(vec(PRICE, 5), vec(COLOR, 5)), TOP), 'deep-⊤ reduction (vec)');
  // revue Z2-F5 : les DÉCISIONS gelées de l'axe repr × tag (les cas que les 2 bugs cassaient)
  assert.ok(kindEq(join(DEC_PRICE, DEC_PRICE4), DEC_PRICE4), 'A11 : ⊔ décimal élargit le scale (2⊔4=4)');
  assert.ok(kindEq(join(DEC_PRICE4, DEC_PRICE), DEC_PRICE4), 'A11 : ⊔ décimal COMMUTATIF (le test pt avant le court-circuit repr)');
  assert.ok(leq(DEC_PRICE, DEC_PRICE4) === 'safe', 'A11 : decimal(2) ≤ decimal(4)');
  assert.ok(kindEq(join(PRICE_BTC, PRICE_ETH), dimK(true, FF, { base: null, quote: 'USD' })), 'A9 : BTC ⊔ ETH = price[⊤base, USD] (base ⊤, quote USD PARTAGÉE)');
  assert.ok(leq(PRICE_BTC, PRICE_TOPTAG) === 'safe' && leq(PRICE_BTC, PRICE_BTC_Q) === 'safe', 'A9 : concret ≤ ⊤base et ≤ ⊤quote');
  assert.ok(leq(PRICE_BTC, PRICE) === false && leq(PRICE, PRICE_BTC) === false, 'A9 : taggé et non-taggé INCOMPARABLES (implicite = primaire concret)');
  // TRANSITIVITÉ croisée repr+tag (le trou des 2 branches disjointes) : DEC[BTC] ≤ DEC[⊤] ≤ (élargi)
  assert.ok(leq(DEC_PRICE_BTC, dimK(true, D2, { base: null, quote: null })) === 'safe', 'A9 : DEC[BTC,USD] ≤ DEC[⊤,⊤]');
  assert.ok(leq(DEC_PRICE_BTC, dimK(true, D4, { base: null, quote: null })) === 'safe', 'A9+A11 CONJOINT : DEC(2)[BTC] ≤ DEC(4)[⊤] (repr ET tag élargis ensemble)');
  // revue R2-Z2-LOW : meet = GLB sur l'axe repr décimal — meet(decimal(4)·untagged, decimal(2)·⊤)
  // doit rendre decimal(2)·untagged (le scale MIN + tag meet), pas `lit` (violait le GLB : c ≤ a,b
  // mais c ⊀ meet(a,b)). `meet` exigeait numReprEq ⇒ chutait lit sur scales ≠.
  assert.ok(kindEq(meet(DEC_PRICE4, dimK(true, D2, { base: null, quote: null })), DEC_PRICE), 'A11 : meet(dec4·untagged, dec2·⊤) = dec2·untagged (GLB, jamais lit)');
  assert.ok(leq(DEC_PRICE, meet(DEC_PRICE4, dimK(true, D2, { base: null, quote: null }))) === 'safe', 'meet EST une borne INF atteinte (dec2·untagged ≤ meet)');
  // revue R3-Z2 : meet = GLB sur (scale, precision) qui SE CROISENT (numReprMeet). a=dec(4,∞) b=dec(2,10)
  // incomparables ; c=dec(2,10) ≤ a et ≤ b ⇒ meet(a,b) doit être ≥ c (pas ⊥). Avant : sélection d'opérande → ⊥.
  {
    const decP = (sc, pr) => ({ k: 'dim', dim: { P: 1, V: 0, T: 0, I: 0, rad: 0 }, pt: true, repr: { r: 'decimal', scale: sc, precision: pr }, trepr: 'machine' });
    const a = decP(4, null), b = decP(2, 10), c = decP(2, 10);
    assert.ok(leq(c, a) === 'safe' && leq(c, b) === 'safe', 'c borne inf commune de a,b');
    assert.notEqual(meet(a, b).k, 'bot', 'meet(dec(4,∞), dec(2,10)) ≠ ⊥ (GLB dimensionné existe)');
    assert.ok(leq(c, meet(a, b)) !== false, 'meet EST une borne inf atteinte (scale×precision croisés)');
  }
  assert.ok(kindEq(join(record([{ name: 'a', kind: PRICE }]), record([{ name: 'a', kind: COLOR }])), TOP), 'deep-⊤ reduction (record)');
  assert.ok(kindEq(join(PRICE, DEC_PRICE), TOP), '[ErrRepr] channel: f64 price ⊔ decimal price = ⊤');
  assert.ok(kindEq(join(DURATION, PERIOD), TOP), '[ErrRepr] channel: duration ⊔ period = ⊤');
  assert.ok(kindEq(join(LIT, PRICE), PRICE), 'lit ⊔ price = price');
});

test('A14 — treillis meas : ⊔ élargit par-axe vers num nu ; ⊓ = ⊥ d’axe (décret, jamais lit) ; ≤lossy vers num (units §2)', () => {
  assert.ok(kindEq(join(MEAS_M, MEAS_KM), NUM), 'meas[m] ⊔ meas[km] = num nu (annotation droppée, silencieux en linéaire)');
  assert.ok(kindEq(join(MEAS_M, NUM), NUM), 'meas[m] ⊔ num = num nu (top de l’axe)');
  assert.ok(kindEq(join(MEAS_M, MEAS_M), MEAS_M), 'tag identique préservé');
  assert.ok(kindEq(join(LIT, MEAS_M), MEAS_M), 'lit ⊔ meas[m] = meas[m] (lit⊔κ=κ scellé — nz(dist, 0) garde le tag)');
  assert.ok(kindEq(join(MEAS_M, RATIO), NUM), 'meas[m] ⊔ ratio = num (élargissement per-axe, LUB de l’épine)');
  assert.ok(kindEq(join(MEAS_M, QUANTITY), QUANTITY), 'meas[m] ⊔ quantity = quantity (effacement)');
  assert.ok(kindEq(join(MEAS_M, PRICE), QUANTITY), 'meas[m] ⊔ price = quantity (L2)');
  assert.ok(kindEq(meet(MEAS_M, MEAS_KM), BOT), '⊓ : le ⊥ d’axe décrété (units §2, L1-EXCLU — jamais lit)');
  assert.ok(kindEq(meet(MEAS_M, NUM), MEAS_M), 'meas[m] ⊓ num raffine vers le tag');
  assert.ok(kindEq(meet(MEAS_M, LIT), LIT), 'meas[m] ⊓ lit = lit (lit ≤safe le scalaire taggé)');
  assert.equal(leq(MEAS_M, NUM), 'lossy', 'meas[u] ≤ num = ≤lossy (WARN + quick-fix meas.value — jamais le silencieux fx→ratio)');
  assert.equal(leq(MEAS_M, QUANTITY), 'lossy', 'meas[u] ≤ quantity = ≤lossy (transitivité du strip)');
  assert.equal(leq(NUM, MEAS_M), false, 'num nu ⊄ meas (l’opérande non-taggé doit être taggé explicitement)');
  assert.equal(leq(MEAS_M, MEAS_KM), false, 'tags ≠ incomparables');
  assert.equal(leq(LIT, MEAS_M), 'safe', 'lit ≤safe meas (dimension-polymorphe, adoption)');
  assert.equal(showKind(MEAS_M), 'meas[m]', 'rendu diagnostic');
  assert.equal(showKind(MEAS_M2), 'meas[m²]', 'rendu exposant');
  // §4 : le carve-out du bit POINT au ⊔ ([ErrRepr]-précédent — jamais un nu scale-ambigu)
  assert.ok(kindEq(join(MEAS_C_PT, NUM), TOP), 'meas[°C·point] ⊔ num = ⊤ (golden §7)');
  assert.ok(kindEq(join(MEAS_C_PT, MEAS_F_PT), TOP), 'tempC ⊔ tempF = ⊤ (golden §7)');
  assert.ok(kindEq(join(MEAS_C_PT, MEAS_C_DL), TOP), 'point ⊔ delta = ⊤ (le bit ne s’élargit pas)');
  assert.ok(kindEq(join(MEAS_C_PT, QUANTITY), TOP), 'point ⊔ quantity = ⊤ (pas d’effacement du point)');
  assert.ok(kindEq(join(LIT, MEAS_C_PT), MEAS_C_PT), 'lit ⊔ point = point (lit⊔κ=κ scellé)');
  assert.ok(kindEq(join(MEAS_C_DL, NUM), NUM), 'les deltas gardent l’élargissement silencieux');
  assert.equal(leq(MEAS_C_PT, NUM), false, 'un POINT est exclu du tier ≤ (units §2 [CallPoly])');
  assert.equal(leq(MEAS_C_PT, QUANTITY), false);
  assert.equal(leq(MEAS_C_DL, NUM), 'lossy', 'un delta suit le tier linéaire');
  assert.equal(showKind(MEAS_C_PT), 'meas[°C·point]');
});

test('A14 §4 — les arêtes [Add] du bit + le dispatch point des produits (kinds-level)', () => {
  const op = (kind) => ({ kind });
  assert.ok(kindEq(addClass('-', op(MEAS_C_PT), op(MEAS_C_PT)), MEAS_C_DL), 'point − point → delta');
  assert.ok(kindEq(addClass('+', op(MEAS_C_PT), op(MEAS_C_PT)), TOP), 'point + point → ⊤ (aucune lecture affine — la route Σλ de l’inférence raffine)');
  assert.ok(kindEq(addClass('+', op(MEAS_C_PT), op(MEAS_C_DL)), MEAS_C_PT), 'point + delta → point');
  assert.ok(kindEq(addClass('-', op(MEAS_C_PT), op(MEAS_C_DL)), MEAS_C_PT), 'point − delta → point');
  assert.ok(kindEq(addClass('+', op(MEAS_C_DL), op(MEAS_C_PT)), MEAS_C_PT), 'delta + point → point');
  assert.ok(kindEq(addClass('-', op(MEAS_C_DL), op(MEAS_C_PT)), TOP), 'delta − point ∉ [Add]');
  assert.ok(kindEq(addClass('+', op(MEAS_C_DL), op(MEAS_C_DL)), MEAS_C_DL), 'delta ± delta → delta');
  assert.ok(kindEq(addClass('+', op(MEAS_C_PT), op(MEAS_F_PT)), TOP), 'échelles ≠ : la map gate d’abord');
  // produits : un point non-K est bloqué ; K compose K-linéaire → re-entry delta ; deltas linéaires
  assert.ok(kindEq(mulClass(op(MEAS_C_PT), op(RATIO)), TOP), 'point × ratio → ⊤ (le dispatch pré-empte le ride-through)');
  assert.ok(kindEq(divClass(op(MEAS_C_PT), op(MEAS_C_DL)), TOP), 'point ÷ delta → ⊤');
  const kPt = measNum(measTagOf('K', 'point'));
  const kDl = measNum(measTagOf('K', 'delta'));
  assert.ok(kindEq(mulClass(op(kPt), op(RATIO)), kDl), 'K·point × ratio → K·delta (le carve-out offset-0 + re-entry)');
  assert.ok(kindEq(mulClass(op(MEAS_C_DL), op(MEAS_C_DL)), measNum({ units: [{ sym: 'C', exp: 2 }] })), 'delta × delta → °C² (bitless composite)');
  assert.ok(kindEq(divClass(op(measNum({ units: [{ sym: 'C', exp: 2 }] })), op(MEAS_C_DL)), MEAS_C_DL), '°C² ÷ °C·delta → °C·delta (re-entry)');
  assert.ok(kindEq(cmpOrd(MEAS_C_PT, MEAS_C_DL), TOP), 'les comparaisons gatent le bit');
  assert.ok(kindEq(cmpOrd(MEAS_C_PT, MEAS_C_PT), SIGNAL));
  assert.ok(kindEq(meet(MEAS_C_PT, MEAS_F_PT), BOT), '⊓ : le ⊥ d’axe couvre les points');
});

test('A14 — algèbre meas : gate ± identité, ×/÷ composition + collision→canonique + full-cancellation, mur mixte, gates de comparaison (units §2/§7)', () => {
  const op = (kind, constVal) => ({ kind, constVal });
  // ± : identité exigée ; lit adopte ; num nu / ratio refusés ; price refusé (mur ± déjà scellé)
  assert.ok(kindEq(addClass('+', op(MEAS_M), op(MEAS_M)), MEAS_M), 'meas[m] + meas[m] → meas[m]');
  assert.ok(kindEq(addClass('+', op(MEAS_M), op(MEAS_KM)), TOP), 'meas[m] + meas[km] → ⊤ [ErrDim] (LE point du plan)');
  assert.ok(kindEq(addClass('+', op(MEAS_M), op(NUM)), TOP), 'meas[m] + num nu → ⊤ (l’opérande nu doit être taggé)');
  assert.ok(kindEq(addClass('+', op(MEAS_M), op(RATIO)), TOP), 'meas[m] + ratio → ⊤');
  assert.ok(kindEq(addClass('+', op(MEAS_M), op(LIT)), MEAS_M), 'meas[m] + 10 → meas[m] (adoption du lit, arête scellée)');
  assert.ok(kindEq(addClass('-', op(LIT), op(MEAS_M)), MEAS_M), '10 − meas[m] → meas[m] (adoption, les deux ordres)');
  assert.ok(kindEq(addClass('+', op(MEAS_M), op(PRICE)), TOP), 'meas[m] + price → ⊤ (dims ≠ scellé)');
  // ×/÷ : composition des maps ; collision → canonique ; cancellation totale → ratio
  assert.ok(kindEq(mulClass(op(MEAS_M), op(MEAS_M)), MEAS_M2), 'meas[m] × meas[m] → meas[m²]');
  assert.ok(kindEq(mulClass(op(MEAS_KM), op(MEAS_M)), MEAS_M2), 'meas[km] × meas[m] → meas[m²] (collision unifiée au canonique, ×1000 value-foldé)');
  assert.ok(kindEq(divClass(op(MEAS_KM), op(MEAS_M)), RATIO), 'meas[km] ÷ meas[m] → ratio (cancellation TOTALE, ×1000 — le golden §7)');
  assert.ok(kindEq(divClass(op(MEAS_M), op(MEAS_M)), RATIO), 'meas[m] ÷ meas[m] → ratio (jamais num nu)');
  assert.ok(kindEq(mulClass(op(MEAS_M), op(RATIO)), MEAS_M), 'meas[m] × ratio → meas[m] (co-opérande sans-dim = map vide)');
  assert.ok(kindEq(mulClass(op(MEAS_M), op(NUM)), MEAS_M), 'meas[m] × num nu → meas[m]');
  assert.ok(kindEq(divClass(op(MEAS_M), op(LIT, 2)), MEAS_M), 'meas[m] ÷ 2 → meas[m]');
  assert.ok(kindEq(divClass(op(LIT, 5), op(MEAS_KM)), measNum({ units: [{ sym: 'km', exp: -1 }] })), '5 ÷ meas[km] → meas[km⁻¹] (miroir lit÷D→D⁻¹)');
  assert.ok(kindEq(divClass(op(MEAS_M2), op(MEAS_M)), MEAS_M), 'meas[m²] ÷ meas[m] → meas[m]');
  // le mur mixte, symétrique, ×/÷ (finance intouchée)
  assert.ok(kindEq(mulClass(op(PRICE), op(MEAS_M)), TOP), 'price × meas[m] → ⊤ [ErrDim] (le mur mixte)');
  assert.ok(kindEq(mulClass(op(MEAS_M), op(VOLUME)), TOP), 'meas[m] × volume → ⊤ (symétrique)');
  assert.ok(kindEq(divClass(op(PRICE), op(MEAS_M)), TOP), 'price ÷ meas[m] → ⊤');
  assert.ok(kindEq(divClass(op(MEAS_M), op(PRICE)), TOP), 'meas[m] ÷ price → ⊤');
  assert.ok(kindEq(mulClass(op(PRICE), op(NUM)), PRICE), 'price × num NU intact (scellé — le mur ne touche que le taggé)');
  // comparaisons : gate d’identité (jamais via le join) ; lit adopte l’échelle
  assert.ok(kindEq(cmpOrd(MEAS_M, MEAS_KM), TOP), 'meas[m] < meas[km] → ⊤ [ErrDim] + quick-fix toUnit');
  assert.ok(kindEq(cmpOrd(MEAS_M, MEAS_M), SIGNAL), 'même tag → signal');
  assert.ok(kindEq(cmpOrd(MEAS_M, LIT), SIGNAL), 'meas[m] < 10 → signal (lit adopte)');
  assert.ok(kindEq(cmpOrd(MEAS_M, NUM), TOP), 'meas[m] < num nu → ⊤ (identité exigée)');
  assert.ok(kindEq(cmpEq(MEAS_M, MEAS_KM), TOP), '== gate pareillement');
  assert.ok(kindEq(cmpEq(MEAS_M, MEAS_M), SIGNAL), '== même tag → signal');
});

test('dimensional algebra: the four imposed examples + A2 group law', () => {
  const op = (kind, constVal) => ({ kind, constVal });
  assert.ok(kindEq(addClass('-', op(PRICE), op(PRICE)), LEVEL), 'price−price→level');
  assert.ok(kindEq(divClass(op(PRICE), op(PRICE)), RATIO), 'price÷price→ratio');
  assert.ok(kindEq(addClass('+', op(PRICE), op(osc(0, 100))), TOP), 'price+osc→⊤ [ErrDim]');
  assert.ok(kindEq(addClass('+', op(PRICE), op(LEVEL)), PRICE), 'price+level→price (pt+vec)');
  assert.ok(kindEq(addClass('+', op(PRICE), op(PRICE)), TOP), 'price+price→⊤ (pt+pt is not affine)');
  assert.ok(kindEq(addClass('+', op(PRICE), op(LIT), ), PRICE), 'close+10→price (lit rule)');
  assert.ok(kindEq(addClass('-', op(osc(0, 100)), op(LIT, 50)), osc(-50, 50)), 'rsi−50→osc(-50,50)');
  assert.ok(kindEq(mulClass(op(PRICE), op(VOLUME)), PV), 'price×volume→pv');
  assert.ok(kindEq(divClass(op(PV), op(VOLUME)), PRICE), 'pv÷volume→price (A2 frozen line: an exact P¹ is the price point)');
  assert.ok(kindEq(divClass(op(LEVEL), op(BARSPAN)), SLOPE), 'level÷barspan→slope (A1)');
  assert.ok(kindEq(divClass(op(LEVEL), op(PRICE)), RATIO), 'level÷price→ratio');
  assert.ok(kindEq(mulClass(op(PRICE), op(RATIO)), PRICE), 'D×ratio→D');
  assert.ok(kindEq(mulClass(op(PRICE), op(PRICE)), { k: 'dim', dim: { P: 2, V: 0, T: 0, I: 0, rad: 0 }, pt: false, repr: { r: 'f64' }, trepr: 'machine' }), 'price×price→P² (A3)');
  assert.ok(kindEq(addClass('+', op(STRING), op(STRING)), STRING), 'string+string→string (categorical line)');
  assert.ok(kindEq(addClass('-', op(STRING), op(STRING)), TOP), 'string−string→⊤');
  assert.ok(kindEq(addClass('+', op(SIGNAL), op(SIGNAL)), TOP), 'no arithmetic on signal');
  assert.ok(kindEq(addClass('+', op(PRICE), op(DEC_PRICE)), TOP), '[ErrRepr]: f64+decimal without conversion');
  assert.ok(kindEq(addClass('+', op(TIME), op(DURATION)), TIME), 't+duration→time');
  assert.ok(kindEq(addClass('+', op(TIME), op(PERIOD)), TIME), 't+period→time (A10: the calendar tag lives on VECTORS; an instant absorbs either)');
  assert.ok(kindEq(addClass('+', op(DURATION), op(PERIOD)), TOP), 'duration+period → ⊤ [ErrRepr] (vector tags ≠)');
  assert.ok(kindEq(addClass('-', op(TIME), op(TIME)), DURATION), 'time−time→duration');
  assert.ok(kindEq(addClass('-', op(BARINDEX), op(BARINDEX)), BARSPAN), 'barindex−barindex→barspan (A1)');
});

test('revue P1 — variant ⊔/⊓/≤ dérivés du record ; cmpOrd cohérent ; lit-decimal jamais blanchi', () => {
  const VP = { k: 'variant', name: 'V', ctors: [{ name: 'C', payload: [PRICE] }, { name: 'N', payload: [] }] };
  const VL = { k: 'variant', name: 'V', ctors: [{ name: 'C', payload: [LEVEL] }, { name: 'N', payload: [] }] };
  const j = join(VP, VL);
  assert.ok(leq(VP, j) !== false && leq(VL, j) !== false, 'variant ⊔ est un majorant');
  assert.ok(kindEq(meet(VP, join(VP, VL)), VP), 'absorption variant');
  assert.ok(kindEq(cmpOrd(SIGNAL, osc(0, 100)), SIGNAL), '[CmpOrd] signal<osc → signal (join=num ∉ {quantity,⊤})');
  assert.ok(kindEq(cmpOrd(SIGNAL, PRICE), TOP), 'signal<price → [ErrDim] (join=quantity)');
  assert.ok(kindEq(addClass('+', { kind: decimalLit(2) }, { kind: LIT }), TOP), 'lit-decimal + lit-f64 → ⊤ [ErrRepr] (jamais de blanchiment)');
  assert.ok(kindEq(addClass('+', { kind: decimalLit(2) }, { kind: decimalLit(4) }), decimalLit(4)), 'A11 ± : scale = max');
  assert.ok(kindEq(mulClass({ kind: decimalLit(2) }, { kind: decimalLit(3) }), decimalLit(5)), 'A11 × : scale = somme');
});

test('comparisons: order is sort-scoped; equality is decidable-scoped', () => {
  assert.ok(kindEq(cmpOrd(PRICE, LIT), SIGNAL), 'close>30000→signal');
  assert.ok(kindEq(cmpOrd(osc(0, 100), osc(0, 100)), SIGNAL));
  assert.ok(kindEq(cmpOrd(PRICE, osc(0, 100)), TOP), 'price<osc→[ErrDim]');
  assert.ok(kindEq(cmpOrd(STRING, STRING), TOP), 'string<string excluded (A12)');
  assert.ok(kindEq(cmpOrd(DIR, DIR), TOP), 'dir is out of order');
  assert.ok(kindEq(cmpEq(DIR, LIT), SIGNAL), 'dir==+1→signal');
  assert.ok(kindEq(cmpEq(STRING, STRING), SIGNAL), 'string==string→signal (bit-eq)');
  assert.ok(kindEq(cmpEq(CLOCK, CLOCK), TOP), 'clock excluded from == ([ErrArg])');
  assert.ok(kindEq(cmpEq(record([{ name: 'a', kind: PRICE }]), record([{ name: 'a', kind: PRICE }])), SIGNAL), 'deep record equality');
  assert.ok(kindEq(cmpEq(record([{ name: 'a', kind: PRICE }]), record([{ name: 'b', kind: PRICE }])), TOP), 'shape ≠ ⇒ [ErrDim]');
});

test('presentability set (§3.2.3 [Plot])', () => {
  for (const k of [PRICE, LEVEL, VOLUME, PV, SLOPE, BARSPAN, osc(0, 100), RATIO, SIGNAL, NUM, QUANTITY, DEPTH, ANGLE]) {
    assert.ok(presentable(k), `presentable ${showKind(k)}`);
  }
  for (const k of [STRING, TIME, DURATION, PERIOD, BARINDEX, DIR, COLOR, CLOCK, UI, TOP, BOT]) {
    assert.ok(!presentable(k), `NOT presentable ${showKind(k)}`);
  }
  assert.ok(presentable(record([{ name: 'st', kind: PRICE }, { name: 'dir', kind: DIR }])), 'superTrend record presentable (dir channels bar-paint)');
});

test('namedKind surface resolution', () => {
  assert.ok(kindEq(namedKind('price', null), PRICE));
  assert.ok(kindEq(namedKind('osc', [0, 100]), osc(0, 100)));
  assert.ok(kindEq(namedKind('osc', [-100, 100]), osc(-100, 100)));
  assert.equal(namedKind('nonsense', null), null);
  assert.equal(namedKind('Handle', null).k, 'opaque', 'host-opaque table (C31)');
});

// ── leq: FULL ordered-pair matrix over the ~24 canonical kinds ─────────────
// Independent oracle (NOT calling leq): derived from the frozen design rules in the kinds.ts
// header comments — spine {ratio,signal,dir,depth} ≤safe num ≤safe quantity; a dimensioned
// scalar D ≤lossy quantity via F64/machine erasure ONLY (PERIOD carries the calendar tag, so
// PERIOD ≤ quantity is `false`, not `lossy` — the sole exception among the 11 dim kinds); lit
// ≤safe every f64-repr scalar (asymmetric: nothing ≤ lit except lit itself / ⊥); ⊤ absorbs from
// above (x ≤ ⊤ always), ⊥ is the bottom (⊥ ≤ x always); every other pair is an antichain member
// (false). Reflexivity/antisymmetry/transitivity of the ≤-relation are already proven generically
// over POP (a superset of these 24 kinds) in the law test above — this test locks the EXACT tier
// ('safe' vs 'lossy' vs false), which that boolean-comparability (`le`) test cannot distinguish.
const CANON = [
  ['TOP', TOP], ['BOT', BOT], ['LIT', LIT],
  ['RATIO', RATIO], ['SIGNAL', SIGNAL], ['DIR', DIR], ['DEPTH', DEPTH],
  ['NUM', NUM], ['QUANTITY', QUANTITY],
  ['STRING', STRING], ['COLOR', COLOR], ['CLOCK', CLOCK], ['UI', UI],
  ['PRICE', PRICE], ['LEVEL', LEVEL], ['VOLUME', VOLUME], ['PV', PV],
  ['TIME', TIME], ['DURATION', DURATION], ['PERIOD', PERIOD],
  ['BARINDEX', BARINDEX], ['BARSPAN', BARSPAN], ['SLOPE', SLOPE], ['ANGLE', ANGLE],
];
const SPINE_NAMES = new Set(['RATIO', 'SIGNAL', 'DIR', 'DEPTH']);
const DIM_NAMES = new Set(['PRICE', 'LEVEL', 'VOLUME', 'PV', 'TIME', 'DURATION', 'PERIOD', 'BARINDEX', 'BARSPAN', 'SLOPE', 'ANGLE']);

function expectedLeq(nameA, nameB) {
  if (nameA === nameB) return 'safe';
  if (nameA === 'BOT') return 'safe';
  if (nameB === 'TOP') return 'safe';
  if (nameA === 'TOP' || nameB === 'BOT') return false;
  if (nameA === 'LIT') {
    if (nameB === 'QUANTITY' || nameB === 'NUM' || SPINE_NAMES.has(nameB) || DIM_NAMES.has(nameB)) return 'safe';
    return false; // string/color/clock/ui are not scalar
  }
  if (nameB === 'LIT') return false; // nothing ≤ lit except lit/⊥ (asymmetric literal edge)
  if (SPINE_NAMES.has(nameA) && (nameB === 'NUM' || nameB === 'QUANTITY')) return 'safe';
  if (nameA === 'NUM' && nameB === 'QUANTITY') return 'safe';
  if (DIM_NAMES.has(nameA) && nameB === 'QUANTITY') return nameA === 'PERIOD' ? false : 'lossy';
  return false; // antichain: spine×spine, dim×dim, flat×flat, and every cross-family pair
}

test('leq: FULL ordered-pair matrix over the 24 canonical kinds (exact tier)', () => {
  let checked = 0;
  for (const [nameA, a] of CANON) {
    for (const [nameB, b] of CANON) {
      assert.equal(leq(a, b), expectedLeq(nameA, nameB), `leq(${nameA}, ${nameB})`);
      checked++;
    }
  }
  assert.equal(checked, 24 * 24, 'sanity: the canonical population is exactly 24 kinds');
});

test('leq: record/vec tier propagation is a monotonic worst-wins fold, not last-field-wins', () => {
  // mutant: `tier = f` (unconditional overwrite each field) instead of the real
  // `if (f === 'lossy') tier = 'lossy'` would let a later SAFE field erase an earlier LOSSY
  // field's downgrade — order-dependent, so both field orderings are needed to catch it.
  const lossyThenSafe = record([{ name: 'a', kind: PRICE }, { name: 'b', kind: RATIO }]);
  const targetA = record([{ name: 'a', kind: QUANTITY }, { name: 'b', kind: NUM }]);
  assert.equal(leq(lossyThenSafe, targetA), 'lossy', 'lossy field first, safe field second → stays lossy');

  const safeThenLossy = record([{ name: 'a', kind: RATIO }, { name: 'b', kind: PRICE }]);
  const targetB = record([{ name: 'a', kind: NUM }, { name: 'b', kind: QUANTITY }]);
  assert.equal(leq(safeThenLossy, targetB), 'lossy', 'safe field first, lossy field second → still lossy');

  const allSafe = record([{ name: 'a', kind: RATIO }, { name: 'b', kind: DEPTH }]);
  const targetC = record([{ name: 'a', kind: NUM }, { name: 'b', kind: NUM }]);
  assert.equal(leq(allSafe, targetC), 'safe', 'all-safe fields stay safe');

  // vec rides the SAME tier through its element edge ("the tier rides the element edge")
  assert.equal(leq(vec(PRICE, 5), vec(QUANTITY, 5)), 'lossy', 'vec tier follows the element leq tier');
  assert.equal(leq(vec(RATIO, 5), vec(NUM, 5)), 'safe', 'vec tier follows the element leq tier (safe case)');
  assert.equal(leq(vec(PRICE, 10), vec(QUANTITY, 5)), false, 'capacity must ALSO widen (10>5) — element tier alone is not enough');
});

// ── kindEq: reflexive + symmetric + distinguishing, over the full surface ──

test('kindEq: reflexive (by VALUE, not reference) and symmetric over the population', () => {
  for (const a of POP) assert.ok(kindEq(a, a), `refl ${showKind(a)}`);
  for (const a of POP) for (const b of POP) {
    assert.equal(kindEq(a, b), kindEq(b, a), `sym ${showKind(a)},${showKind(b)}`);
  }
  // mutant: `kindEq = (a, b) => a === b` (reference identity) — these pairs are SEPARATELY
  // constructed (fresh object literals) yet must compare equal by structure.
  assert.ok(kindEq(osc(0, 100), osc(0, 100)), 'two separately-built osc(0,100) are kindEq');
  assert.ok(kindEq(vec(PRICE, 5), vec(PRICE, 5)), 'two separately-built vec(PRICE,5) are kindEq');
  assert.ok(kindEq(record([{ name: 'a', kind: PRICE }]), record([{ name: 'a', kind: PRICE }])), 'two separately-built records are kindEq');
  assert.ok(kindEq(decimalLit(2), decimalLit(2)), 'two separately-built decimalLit(2) are kindEq');
});

test('kindEq: distinguishes near-miss kinds (mutant bite: a dropped field comparison)', () => {
  // mutant: dim-kindEq omitting `pt` would confuse PRICE (point) with LEVEL (vector) — same Dim
  assert.equal(kindEq(PRICE, LEVEL), false, 'same dim, different pt must differ');
  // mutant: dim-kindEq omitting `trepr` would confuse DURATION (machine) with PERIOD (calendar)
  assert.equal(kindEq(DURATION, PERIOD), false, 'same dim/pt, different trepr must differ');
  // mutant: dim-kindEq omitting `repr` would confuse PRICE (f64) with DEC_PRICE (decimal)
  assert.equal(kindEq(PRICE, DEC_PRICE), false, 'same dim/pt, different repr must differ');
  // mutant: lit-kindEq comparing only `scale` (not `precision`) would confuse these two
  assert.equal(kindEq(decimalLit(2, 4), decimalLit(2, 5)), false, 'same scale, different precision must differ');
  assert.equal(kindEq(decimalLit(2, 4), decimalLit(2, 4)), true, 'same scale AND precision must be equal');
  // mutant: osc-kindEq comparing only `lo` (or only `hi`) would confuse these
  assert.equal(kindEq(osc(0, 100), osc(0, 101)), false, 'different hi must differ');
  assert.equal(kindEq(osc(0, 100), osc(1, 100)), false, 'different lo must differ');
  // mutant: vec-kindEq comparing only `n` (ignoring the element kind) would confuse these
  assert.equal(kindEq(vec(PRICE, 5), vec(LEVEL, 5)), false, 'same n, different el must differ');
  // mutant: record-kindEq ignoring field kind, or ignoring field name
  assert.equal(kindEq(record([{ name: 'a', kind: PRICE }]), record([{ name: 'a', kind: LEVEL }])), false, 'same field name, different kind must differ');
  assert.equal(kindEq(record([{ name: 'a', kind: PRICE }]), record([{ name: 'b', kind: PRICE }])), false, 'same field kind, different name must differ');
  // mutant: opaque-kindEq treating all host-opaque sorts as equal (ignoring `name`)
  assert.equal(kindEq({ k: 'opaque', name: 'Handle' }, { k: 'opaque', name: 'Cursor' }), false, 'different opaque host names must differ');
  assert.equal(kindEq({ k: 'opaque', name: 'Handle' }, { k: 'opaque', name: 'Handle' }), true, 'same opaque host name (separately constructed) must be equal');
  // mutant: variant-kindEq ignoring `name` (named vs unnamed variant with identical ctors)
  const vNamed = { k: 'variant', name: 'V', ctors: [{ name: 'C', payload: [PRICE] }] };
  const vUnnamed = { k: 'variant', name: null, ctors: [{ name: 'C', payload: [PRICE] }] };
  assert.equal(kindEq(vNamed, vUnnamed), false, 'named vs unnamed variant (same ctors) must differ');
});

// ── showKind: totality + distinguishing rendering ───────────────────────────

test('showKind: totality (no throw, non-empty string) over the full surface', () => {
  const SURFACE = [
    ...POP,
    decimalLit(2, 4),
    { k: 'variant', name: null, ctors: [{ name: 'C', payload: [PRICE] }, { name: 'N', payload: [] }] },
    { k: 'dim', dim: { P: 2, V: 0, T: 0, I: 0, rad: 0 }, pt: false, repr: { r: 'f64' }, trepr: 'machine' },
    { k: 'dim', dim: { P: 0, V: 1, T: 0, I: 0, rad: 0 }, pt: true, repr: { r: 'f64' }, trepr: 'machine' },
  ];
  for (const k of SURFACE) {
    const s = showKind(k);
    assert.equal(typeof s, 'string', `showKind must return a string for ${JSON.stringify(k)}`);
    assert.ok(s.length > 0, `showKind must be non-empty for ${JSON.stringify(k)}`);
  }
});

test('showKind: distinct dimensioned kinds render distinctly; pinned formats (mutant: pt-blind NAMED_DIMS lookup confusing PRICE/LEVEL)', () => {
  const DIMS = [PRICE, LEVEL, VOLUME, PV, TIME, DURATION, PERIOD, BARINDEX, BARSPAN, SLOPE, ANGLE];
  const strs = DIMS.map(showKind);
  // NAMED_DIMS.find() matches on {dim, pt, trepr} — a mutant dropping `pt` from the match would
  // hit PRICE's entry (listed first in NAMED_DIMS) for LEVEL too, since they share the same Dim.
  assert.equal(new Set(strs).size, DIMS.length, `all 11 dim kinds must render distinctly: ${strs.join(', ')}`);
  assert.equal(showKind(PRICE), 'price');
  assert.equal(showKind(LEVEL), 'level');
  assert.equal(showKind(VOLUME), 'volume');
  assert.equal(showKind(PV), 'pv');
  assert.equal(showKind(TIME), 'time');
  assert.equal(showKind(DURATION), 'duration');
  assert.equal(showKind(PERIOD), 'period');
  assert.equal(showKind(BARINDEX), 'barindex');
  assert.equal(showKind(BARSPAN), 'barspan');
  assert.equal(showKind(SLOPE), 'slope');
  assert.equal(showKind(ANGLE), 'angle');
  // decimal-tagged dims render distinctly from their f64 counterparts (repr rides the prefix)
  assert.equal(showKind(DEC_PRICE), 'decimal(2) price');
  assert.equal(showKind(DEC_LEVEL), 'decimal(2) level');
  assert.notEqual(showKind(PRICE), showKind(DEC_PRICE));
  // unnamed-dim fallback: dim[<dimLabel><' pt'?>]
  const p2 = { k: 'dim', dim: { P: 2, V: 0, T: 0, I: 0, rad: 0 }, pt: false, repr: { r: 'f64' }, trepr: 'machine' };
  assert.equal(showKind(p2), 'dim[P^2]', 'unnamed composite dim falls back to dim[dimLabel]');
  const ptVolume = { k: 'dim', dim: { P: 0, V: 1, T: 0, I: 0, rad: 0 }, pt: true, repr: { r: 'f64' }, trepr: 'machine' };
  assert.equal(showKind(ptVolume), 'dim[V pt]', 'unnamed point-dim marks " pt"');
  // osc infinity rendering: ∞ symbols, not the raw "Infinity" string
  assert.equal(showKind(OSC_FULL), 'osc(-∞,∞)');
  assert.equal(showKind(osc(0, 100)), 'osc(0,100)');
  // structural composition renders recursively
  assert.equal(showKind(vec(PRICE, 5)), 'vec(price, 5)');
  assert.equal(showKind(record([{ name: 'a', kind: PRICE }, { name: 'b', kind: osc(0, 100) }])), 'record{a: price, b: osc(0,100)}');
  assert.equal(showKind({ k: 'variant', name: 'V', ctors: [{ name: 'C', payload: [PRICE] }, { name: 'N', payload: [] }] }), 'V', 'named variant shows its name, not the ctor union');
  assert.equal(showKind({ k: 'variant', name: null, ctors: [{ name: 'C', payload: [PRICE] }, { name: 'N', payload: [] }] }), 'variant{C | N}', 'unnamed variant falls back to the ctor union');
  assert.equal(showKind({ k: 'opaque', name: 'Handle' }), 'Handle');
});

// ── dimLabel: totality + exact exponent-label format ────────────────────────

test('dimLabel: totality + exact exponent format (zero/unit/negative/composite)', () => {
  assert.equal(dimLabel({ P: 0, V: 0, T: 0, I: 0, rad: 0 }), 'P⁰', 'dimensionless label uses the P⁰ token');
  assert.equal(dimLabel(PRICE.dim), 'P', 'unit exponent renders bare (no ^1 suffix)');
  assert.equal(dimLabel(VOLUME.dim), 'V');
  assert.equal(dimLabel(ANGLE.dim), 'rad');
  assert.equal(dimLabel(PV.dim), 'P·V', 'composite dims join with · in P,V,T,I,rad key order');
  assert.equal(dimLabel(SLOPE.dim), 'P·I^-1', 'negative exponent renders with an explicit sign via ^N');
  assert.equal(dimLabel({ P: 2, V: 0, T: 0, I: 0, rad: 0 }), 'P^2', 'positive non-unit exponent renders ^N');
  // dimLabel is pt/trepr-blind by construction (Dim carries neither) — price/level share a Dim
  // and so share a label; only showKind's NAMED_DIMS lookup (dim+pt+trepr) disambiguates them.
  assert.equal(dimLabel(PRICE.dim), dimLabel(LEVEL.dim), 'price/level share dim P — dimLabel alone cannot see pt');
  assert.equal(dimLabel(TIME.dim), dimLabel(DURATION.dim), 'time/duration share dim T — dimLabel alone cannot see pt');
  assert.equal(dimLabel(TIME.dim), dimLabel(PERIOD.dim), 'time/period share dim T — dimLabel alone cannot see trepr');
  for (const d of [PRICE, LEVEL, VOLUME, PV, TIME, DURATION, PERIOD, BARINDEX, BARSPAN, SLOPE, ANGLE].map((k) => k.dim)) {
    assert.equal(typeof dimLabel(d), 'string', `dimLabel totality for ${JSON.stringify(d)}`);
  }
});

// ── isScalar: matrix over scalar vs structural/opaque kinds ─────────────────

test('isScalar: matrix over scalar vs structural/opaque/flat kinds', () => {
  const SCALAR_TRUE = [
    LIT, decimalLit(3), RATIO, SIGNAL, DIR, DEPTH, osc(0, 100), OSC_FULL, NUM, QUANTITY,
    PRICE, LEVEL, VOLUME, PV, TIME, DURATION, PERIOD, BARINDEX, BARSPAN, SLOPE, ANGLE,
    DEC_PRICE, DEC_LEVEL,
  ];
  const SCALAR_FALSE = [
    TOP, BOT, STRING, COLOR, CLOCK, UI,
    vec(PRICE, 5), vec(NUM, 3),
    record([{ name: 'a', kind: PRICE }]),
    { k: 'variant', name: 'V', ctors: [{ name: 'C', payload: [PRICE] }] },
    { k: 'opaque', name: 'Handle' },
  ];
  for (const k of SCALAR_TRUE) assert.equal(isScalar(k), true, `isScalar(${showKind(k)}) should be true`);
  for (const k of SCALAR_FALSE) assert.equal(isScalar(k), false, `isScalar(${showKind(k)}) should be false`);
});

test('A11 R23-Z6 — axe PRECISION du treillis épinglé : Leq/Join/Meet (3 mutants survivaient), opérateurs ± × = join, GLB lit⊓dim croisé, showKind visible', () => {
  // AVANT [MED test-gap] : la jambe-MIROIR du fix R22 (joinPrecision routine ≡ numReprJoin)
  // n'avait AUCUN pin côté treillis — reverser numReprJoin en `a ?? b` (l'exact bug R22),
  // sélectionner a.precision dans numReprMeet, ou effacer l'ordre precision de numReprLeq
  // survivaient à la suite COMPLÈTE. La population des lois porte désormais l'axe (voir POP)
  // et cette matrice grave les vérités point-à-point.
  const P = (p) => decimalLit(2, p);
  assert.equal(leq(P(3), P(5)), 'safe', 'p3 ≤ p5');
  assert.equal(leq(P(5), P(3)), false, 'p5 ≰ p3');
  assert.equal(leq(P(3), P(null)), 'safe', 'p3 ≤ null (i128 = TOP de l’axe)');
  assert.equal(leq(P(null), P(3)), false, 'null ≰ p3');
  assert.equal(join(P(null), P(3)).repr.precision, null, 'join(null, p3) = null (élargit)');
  assert.equal(join(P(3), P(null)).repr.precision, null, 'join(p3, null) = null');
  assert.equal(join(P(3), P(5)).repr.precision, 5, 'join(p3, p5) = 5');
  assert.equal(meet(P(null), P(3)).repr.precision, 3, 'meet(null, p3) = 3 (resserre)');
  assert.equal(meet(P(3), P(null)).repr.precision, 3, 'meet(p3, null) = 3');
  assert.equal(meet(P(3), P(5)).repr.precision, 3, 'meet(p3, p5) = 3');
  assert.equal(meet(P(null), P(null)).repr.precision, null, 'meet(null, null) = null');
  // opérateurs : la jambe KIND de ± × porte le MÊME join que numReprJoin et la routine
  // (AVANT [LOW] : `precision: null` EN DUR — le TYPE déclarait i128 pendant que la VALEUR
  // rejette au max des finies : mirror-break INVERSE de R22, aux sites opérateurs)
  const opd = (k) => ({ kind: k });
  assert.equal(addClass('+', opd(P(3)), opd(P(5))).repr.precision, 5, '± : precision = join');
  assert.equal(addClass('-', opd(P(3)), opd(P(null))).repr.precision, null, '± : null = TOP');
  assert.equal(mulClass(opd(P(3)), opd(P(5))).repr.precision, 5, '× : precision = join');
  // GLB lit⊓dim sur reprs CROISÉES : litCandidates ne SÉLECTIONNE plus (loi R3-Z2 appliquée)
  const dimP43 = dimK(true, { r: 'decimal', scale: 4, precision: 3 });
  const g = meet(decimalLit(2), dimP43);
  assert.equal(g.k, 'lit', 'GLB non-⊥ (lit·numReprMeet)');
  assert.deepEqual([g.repr.scale, g.repr.precision], [2, 3], 'GLB = (scale min, precision min-déclarée)');
  // showKind : la precision est VISIBLE, syntaxe d'annotation NUMERIC(p, s)
  assert.equal(showKind(P(3)), 'lit·decimal(3, 2)');
  assert.equal(showKind(P(null)), 'lit·decimal(2)');
  assert.equal(showKind(dimP43), 'decimal(3, 4) price');
});

test('A11 R24-Z6 (verdict final) — jambe KIND dim×dim : gate MIX seule (scales ≠ joignent), scale-somme > 38 → ⊤ (miroir mulDec R10)', () => {
  const dd = (s, p = null) => dimK(false, { r: 'decimal', scale: s, precision: p }); // non-pt (vec±vec) — les payloads d'annotation sont non-pt ; pt+pt → ⊤ by design
  const opd = (k) => ({ kind: k });
  // [MED] numReprEq EXACT rejetait dim·dec2 ± dim·dec4 (« dimensions incompatibles », dims identiques)
  assert.equal(addClass('+', opd(dd(2)), opd(dd(4))).repr.scale, 4, 'dim±dim : scale max (A11)');
  assert.equal(addClass('+', opd(dd(2, 3)), opd(dd(2, 5))).repr.precision, 5, 'dim±dim : precision join');
  assert.equal(mulClass(opd(dd(2)), opd(dd(4))).repr.scale, 6, 'dim×dim : scale somme (A11)');
  // [LOW] la jambe KIND fabriquait decimal(40) que routine (mulDec R10) et annotations (R23) rejettent
  assert.equal(mulClass(opd(dd(20)), opd(dd(20))).k, 'top', 'dim×dim scale-somme > 38 → ⊤');
  assert.equal(mulClass(opd(decimalLit(20)), opd(decimalLit(20))).k, 'top', 'lit×lit aussi');
  assert.equal(mulClass(opd(decimalLit(20)), opd(dd(20))).k, 'top', 'lit×dim aussi');
  assert.equal(addClass('+', opd(dd(20)), opd(dd(20))).repr.scale, 20, '± : max, jamais > 38 — intact');
  // la gate MIX f64↔décimal tient toujours sur dim×dim (les deux opérateurs)
  assert.equal(addClass('+', opd(dd(2)), opd(dimK(false, FF))).k, 'top', 'dim mix ± → ⊤');
  assert.equal(mulClass(opd(dd(2)), opd(dimK(false, FF))).k, 'top', 'dim mix × → ⊤');
});

test('R25-Z6 — cmpEq : la porte de l’idiome `dir == 1` refuse le lit·DÉCIMAL (mix repr)', () => {
  // `superTrend().dir == 1.50d` était ACCEPTÉ (kind signal) puis mourait au LOWERING
  // (« mélange décimal / f64 ») — bind mort = 0 diagnostic. dir est f64 (±1/na) par
  // nature : un lit·decimal est un MIX de représentations, refusé ICI (⊤) pour que
  // l'infer nomme [ErrRepr] avec un conseil VRAI (`toFloat(1.50d) == dir` est légal).
  assert.ok(kindEq(cmpEq(DIR, decimalLit(2)), TOP), 'dir == lit·dec → ⊤');
  assert.ok(kindEq(cmpEq(decimalLit(2), DIR), TOP), 'lit·dec == dir → ⊤ (swap)');
  assert.ok(kindEq(cmpEq(DIR, LIT), SIGNAL), 'idiome dir == 1 (lit f64) : INCHANGÉ');
  assert.ok(kindEq(cmpEq(DIR, DIR), SIGNAL), 'dir == dir : inchangé');
  assert.ok(kindEq(join(DIR, decimalLit(2)), TOP), 'join(dir, lit·dec) = ⊤ — pas de repli accidentel derrière la porte');
});

test('R29-Z6 — matrice MIX f64↔décimal des opérateurs : ±/×/÷ × jambes (lit×lit, lit×dim, dim×dim) × 2 ordres — chaque gate XOR a son témoin de zone', () => {
  // Finding R29 (méta-revue) : la gate mulClass lit×lit (kinds.ts:705) n'avait AUCUN témoin
  // dans la suite de ZONE — le jumeau ADD (:169) oui, le MUL jamais (variante adjacente côté
  // TESTS). Le mutant `if (false)` survivait aux 54 tests de zone alors qu'il est PORTEUR :
  // sous le mutant, `input(1.50d * 5, 0..1)` compilait 0-diagnostic (famille knob-court-
  // circuit) et le bind mort aussi. On pinne la FAMILLE entière (7 sites XOR), deux ordres.
  const dl2 = decimalLit(2);
  const df = dimK(false, FF);            // dim f64 non-pt
  const ddec = dimK(false, D2);          // dim décimal non-pt
  const opd = (k) => ({ kind: k });
  for (const [what, k] of [
    ['± lit·dec + lit·f64', addClass('+', opd(dl2), opd(LIT))],
    ['± lit·f64 + lit·dec (ordre)', addClass('+', opd(LIT), opd(dl2))],
    ['− lit·dec − lit·f64 (op)', addClass('-', opd(dl2), opd(LIT))],
    ['± lit·dec + dim·f64', addClass('+', opd(dl2), opd(df))],
    ['± lit·f64 + dim·dec', addClass('+', opd(LIT), opd(ddec))],
    ['± dim·dec + dim·f64', addClass('+', opd(ddec), opd(df))],
    ['× lit·dec × lit·f64 (LE trou R29)', mulClass(opd(dl2), opd(LIT))],
    ['× lit·f64 × lit·dec (ordre)', mulClass(opd(LIT), opd(dl2))],
    ['× lit·dec × dim·f64', mulClass(opd(dl2), opd(df))],
    ['× lit·f64 × dim·dec', mulClass(opd(LIT), opd(ddec))],
    ['× dim·dec × dim·f64', mulClass(opd(ddec), opd(df))],
    ['÷ lit·dec ÷ lit·f64', divClass(opd(dl2), opd(LIT))],
    ['÷ lit·f64 ÷ lit·dec (ordre)', divClass(opd(LIT), opd(dl2))],
  ]) assert.equal(k.k, 'top', `${what} → ⊤ [ErrRepr]`);
  // témoins légaux : dec×dec joignent par A11 — la gate mix ne sur-rejette jamais
  assert.equal(addClass('+', opd(dl2), opd(decimalLit(4))).repr.scale, 4, '± dec×dec : scale = max');
  assert.equal(mulClass(opd(dl2), opd(decimalLit(3))).repr.scale, 5, '× dec×dec : scale = somme');
  assert.equal(divClass(opd(dl2), opd(decimalLit(3))).repr.scale, 2, '÷ dec×dec : numerator repr (P1)');
});
