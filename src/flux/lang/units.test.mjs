// src/flux/lang/units.test.mjs — A14 `meas[u]` : la tranche VERTICALE (DESIGN-flux-units.md,
// plan scellé — goldens §7 au fil des étapes).
//
// Trois étages, bout-en-bout :
//   (1) le CATALOGUE + la routine de conversion épinglée (units.ts pur — rationnels exacts,
//       composition ×/÷, collision→canonique, toUnit) ;
//   (2) l'INFÉRENCE (constructeurs unit.*, gate ± / comparaisons, toUnit/meas.value/valueIn,
//       le mur mixte, le ≤lossy WARN) ;
//   (3) la VALEUR (le fold s'abaisse en nœuds DAG const-arithmétiques ⇒ la gate I7 interne
//       de compileDagWasm asserte interpréteur ≡ WASM à l'octet ; on asserte AUSSI les
//       valeurs exactes — ×1000 exact — et la correction PAR-SITE à travers un def inliné,
//       la classe de bug que les annotations périmées auraient produite).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';
import {
  measCompose, measToUnit, measTagOf, measTagEq, showMeasTag, rat, foldIsId,
  measPureTimeNet, parseUnitMap, unitSymbol, UNIT_SYMBOL_NAMES,
  showMeasUnits, showMeasLabel, MEAS_COMPOSITE_NAMES,
} from './units.ts';

// ── harnais (conventions infer.test / wasm.test) ────────────────────────────

function analyze(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors:\n${src}`);
  return inferProgram(lowerProgram(src, tree));
}
function kindOf(res, name) {
  const line = res.summary.find((l) => l.startsWith(`${name}: `));
  return line ? line.slice(name.length + 2) : null;
}
const errors = (res) => res.diagnostics.filter((d) => d.severity === 'error');
const codes = (res) => errors(res).map((d) => d.code);
const warnCodes = (res) => res.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code);

function dagOf(src) {
  const { tree, errors: perr } = parseFlux(src);
  assert.deepEqual(perr, [], 'syntaxe : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  return res.dag;
}
function mkData(n) {
  const close = new Float64Array(n), open = new Float64Array(n);
  const high = new Float64Array(n), low = new Float64Array(n);
  const volume = new Float64Array(n), time = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    close[i] = 4000 + i * 3.25; open[i] = 4000 + i * 3;
    high[i] = close[i] + 5; low[i] = open[i] - 5;
    volume[i] = 100 + i; time[i] = 1700000000 + i * 300;
  }
  return { time, open, high, low, close, volume };
}
/** run interp + wasm (gate I7 interne incluse), asserte l'octet ET rend les colonnes interp. */
function runBoth(src, n = 64) {
  const dag = dagOf(src);
  const data = mkData(n);
  const oracle = runDag(dag, data);
  assert.ok(oracle.ok, 'interp ok');
  const c = compileDagWasm(dag, { capacity: n });
  assert.ok(c.ok, c.ok ? '' : `${src.split('\n')[0]} → ${c.error}`);
  const cand = c.mod.run(data);
  assert.ok(cand.ok, 'wasm ok');
  const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
  for (let s = 0; s < oracle.sinks.length; s++) {
    for (let col = 0; col < oracle.sinks[s].columns.length; col++) {
      const A = u64(oracle.sinks[s].columns[col]), B = u64(cand.sinks[s].columns[col]);
      for (let i = 0; i < A.length; i++) {
        assert.equal(A[i], B[i], `interp ≡ wasm : sink ${s} col ${col} barre ${i}`);
      }
    }
  }
  return oracle;
}
const allEqual = (col, v, from = 0) => {
  for (let i = from; i < col.length; i++) assert.equal(col[i], v, `barre ${i} : ${col[i]} ≠ ${v}`);
};

// ── (1) catalogue + routine épinglée ────────────────────────────────────────

test('units — catalogue v1 CLOS (SI+imperial+data+px+temps+L/ha) : symboles épinglés, rationnels réduits', () => {
  assert.deepEqual([...UNIT_SYMBOL_NAMES], [
    'B', 'C', 'F', 'GB', 'GiB', 'K', 'KB', 'KiB', 'L', 'MB', 'MiB', 'TB', 'TiB',
    'cL', 'cm', 'dL', 'dm', 'ft', 'g', 'h', 'ha', 'inch', 'kg', 'km',
    'lb', 'm', 'mL', 'mg', 'mi', 'min', 'mm', 'oz', 'px', 's', 'yd',
  ], 'catalogue v1 clos — toute évolution = bump versionné (units §3)');
  // la famille affine v1 : offsets DÉFINITIONNELS exacts (§4)
  assert.deepEqual(unitSymbol('C').affine, { slope: { n: 1n, d: 1n }, offset: { n: 5463n, d: 20n } }, '°C : K = x + 273.15');
  assert.deepEqual(unitSymbol('F').affine, { slope: { n: 5n, d: 9n }, offset: { n: 45967n, d: 180n } }, '°F exact');
  assert.deepEqual(unitSymbol('K').affine, { slope: { n: 1n, d: 1n }, offset: { n: 0n, d: 1n } }, 'K canonique offset-0');
  assert.deepEqual(rat(2000n, 2n), { n: 1000n, d: 1n }, 'réduction gcd');
  assert.deepEqual(rat(5n, -9n), { n: -5n, d: 9n }, 'dénominateur normalisé positif');
  assert.throws(() => rat(1n, 0n), 'dénominateur nul refusé');
  // facteurs DÉFINITIONNELS exacts (jamais un flottant approché)
  assert.deepEqual(unitSymbol('mi').factor, { n: 201168n, d: 125n }, 'mi = 1609344/1000 m réduit');
  assert.deepEqual(unitSymbol('inch').factor, { n: 127n, d: 5000n }, 'in = 254/10⁴ m réduit (code `inch` — `in` est un token réservé ; affichage/string « in »)');
  assert.deepEqual(unitSymbol('lb').factor, { n: 45359237n, d: 100000n }, 'lb = 453.59237 g exact');
  assert.deepEqual(unitSymbol('KiB').factor, { n: 1024n, d: 1n });
  assert.equal(unitSymbol('L').power, 3, 'L = famille length³ (§2 derived-unit symbols)');
  assert.equal(unitSymbol('ha').power, 2, 'ha = length²');
});

test('units — measCompose : collision→canonique par-opérande, cancellation totale, même-symbole sans fold (§2)', () => {
  const km = measTagOf('km'), m = measTagOf('m');
  // km ÷ m → cancellation TOTALE (ratio), fold ×1000 sur l'opérande km — LE golden §7
  const div = measCompose(km, m, true);
  assert.equal(div.tag, null, 'full-cancellation → ratio');
  assert.deepEqual(div.foldL, { n: 1000, a: 0, d: 1 }, 'fold gauche ×1000 (km→m)');
  assert.ok(foldIsId(div.foldR), 'opérande déjà canonique : fold neutre');
  // km × m → m² (collision unifiée), ×1000 côté km
  const mul = measCompose(km, m, false);
  assert.ok(mul.tag && measTagEq(mul.tag, { units: [{ sym: 'm', exp: 2 }] }), 'km×m → m²');
  assert.deepEqual(mul.foldL, { n: 1000, a: 0, d: 1 });
  // même-symbole : composition DIRECTE, aucun fold (§2 « no fold »)
  const same = measCompose(km, km, false);
  assert.ok(same.tag && measTagEq(same.tag, { units: [{ sym: 'km', exp: 2 }] }), 'km×km → km² (reste km, jamais canonicalisé)');
  assert.ok(foldIsId(same.foldL) && foldIsId(same.foldR));
  assert.equal(measCompose(km, km, true).tag, null, 'km÷km → ratio, fold neutre');
  // co-opérande sans-dim = map vide
  const ride = measCompose(m, null, false);
  assert.ok(ride.tag && measTagEq(ride.tag, m), 'meas × sans-dim → meas (le tag ride)');
  const inv = measCompose(null, km, true);
  assert.ok(inv.tag && measTagEq(inv.tag, { units: [{ sym: 'km', exp: -1 }] }), 'sans-dim ÷ meas[km] → meas[km⁻¹]');
});

test('units — measToUnit : même-famille par symbole, exposants, puissances dérivées, cross/frac (§3)', () => {
  const ok = (r) => { assert.ok(r !== 'cross' && r !== 'frac' && r !== 'overflow'); return r; };
  const r1 = ok(measToUnit(measTagOf('km'), 'm'));
  assert.ok(measTagEq(r1.tag, measTagOf('m')) && r1.fold.n === 1000 && r1.fold.d === 1, 'km→m ×1000');
  const r2 = ok(measToUnit(measTagOf('m'), 'km'));
  assert.ok(measTagEq(r2.tag, measTagOf('km')) && r2.fold.n === 1 && r2.fold.d === 1000, 'm→km ÷1000');
  const r3 = ok(measToUnit({ units: [{ sym: 'km', exp: 2 }] }, 'm'));
  assert.ok(measTagEq(r3.tag, { units: [{ sym: 'm', exp: 2 }] }) && r3.fold.n === 1000000, 'km²→m² ×10⁶ (facteur^exposant)');
  const r4 = ok(measToUnit(measTagOf('m'), 'm'));
  assert.ok(foldIsId(r4.fold), 'cible identique : fold neutre');
  assert.equal(measToUnit(measTagOf('m'), 'zz'), 'cross', 'symbole inconnu');
  assert.equal(measToUnit(measTagOf('m'), 'kg'), 'cross', 'cross-famille (length vs mass)');
  // puissances dérivées (L = length³, ha = length²)
  const v1 = ok(measToUnit({ units: [{ sym: 'm', exp: 3 }] }, 'L'));
  assert.ok(measTagEq(v1.tag, measTagOf('L')) && v1.fold.n === 1000 && v1.fold.d === 1, 'm³→L ×1000');
  const v2 = ok(measToUnit(measTagOf('L'), 'mL'));
  assert.ok(measTagEq(v2.tag, measTagOf('mL')) && v2.fold.n === 1000, 'L→mL ×1000');
  const v3 = ok(measToUnit({ units: [{ sym: 'km', exp: 2 }] }, 'ha'));
  assert.ok(measTagEq(v3.tag, measTagOf('ha')) && v3.fold.n === 100 && v3.fold.d === 1, 'km²→ha ×100');
  assert.equal(measToUnit({ units: [{ sym: 'm', exp: 2 }] }, 'L'), 'frac', 'm²→L : exposant cible fractionnaire');
  // symboles temps re-ciblés DANS un composite (jamais standalone)
  const t1 = ok(measToUnit({ units: [{ sym: 'h', exp: -1 }, { sym: 'km', exp: 1 }] }, 's'));
  assert.ok(measTagEq(t1.tag, { units: [{ sym: 'km', exp: 1 }, { sym: 's', exp: -1 }] }), 'km·h⁻¹ → km·s⁻¹');
  assert.equal(t1.fold.d, 3600, 'valeur ÷3600 (km/h → km/s)');
  assert.equal(showMeasTag({ units: [{ sym: 'km', exp: 1 }, { sym: 'm', exp: -2 }] }), 'km·m⁻²', 'rendu');
});

test('units — le pont pur-temps + parseUnitMap (l’entrée unit:, §2/§3)', () => {
  // measPureTimeNet lit la map RÉDUITE par famille
  assert.equal(measPureTimeNet({ units: [{ sym: 's', exp: 1 }] }), 1);
  assert.equal(measPureTimeNet({ units: [{ sym: 'h', exp: 1 }] }), 1, 'h réduit à s¹');
  assert.equal(measPureTimeNet({ units: [{ sym: 's', exp: 2 }] }), 2, 'net s² (→ [ErrDim] chez l’appelant)');
  assert.equal(measPureTimeNet({ units: [{ sym: 'km', exp: 1 }, { sym: 's', exp: -1 }] }), null, 'composite à longueur : pas pur-temps');
  // parse + canonicalisation de decode (LA règle de collision) + rejets d'entrée
  const p1 = parseUnitMap('km');
  assert.ok('tag' in p1 && measTagEq(p1.tag, measTagOf('km')) && foldIsId(p1.fold), 'symbole simple préservé (jamais canonicalisé seul)');
  const p2 = parseUnitMap('km·m');
  assert.ok('tag' in p2 && measTagEq(p2.tag, { units: [{ sym: 'm', exp: 2 }] }) && p2.fold.n === 1000, 'unit:"km·m" → meas[m²] ×1000 (golden §7)');
  const p3 = parseUnitMap('km·h⁻¹');
  assert.ok('tag' in p3 && measTagEq(p3.tag, { units: [{ sym: 'h', exp: -1 }, { sym: 'km', exp: 1 }] }) && foldIsId(p3.fold), 'km·h⁻¹ déclaré tel quel (h seul dans sa famille : pas de collision à l’entrée)');
  const p4 = parseUnitMap('m²');
  assert.ok('tag' in p4 && measTagEq(p4.tag, { units: [{ sym: 'm', exp: 2 }] }), 'exposant en superscript');
  assert.match(parseUnitMap('km·m⁻¹').err ?? '', /DIMENSIONLESS/, 'net dimensionless rejeté (golden §7)');
  assert.match(parseUnitMap('km·km⁻¹·s').err ?? '', /PUR-TEMPS/, 'composite réduit à {s:+1} rejeté (golden §7)');
  assert.match(parseUnitMap('s').err ?? '', /PUR-TEMPS/, 'unit:"s" rejeté (rate-components only)');
  assert.match(parseUnitMap('h').err ?? '', /PUR-TEMPS/);
  assert.match(parseUnitMap('zz').err ?? '', /inconnu/, 'membership du catalogue');
  assert.match(parseUnitMap('m·delta').err ?? '', /mal placé/, 'bit sur symbole non-affine = [ErrInput] (golden §7)');
  assert.match(parseUnitMap('').err ?? '', /vide/);
});

// ── (2) inférence : kinds + diagnostics ────────────────────────────────────

test('units/infer — constructeurs, ± gate, ×/÷ composition, toUnit, sorties (units §2/§3)', () => {
  const res = analyze(`
a = unit.m(5)
b = unit.km(2)
sum = a + unit.m(3)
adopt = a + 10
area = unit.km(1) * unit.m(30)
r = unit.km(2) / unit.m(500)
sq = a * a
inv = 5 / b
ride = a * (close / open)
conv = toUnit(b, m)
v = meas.value(b)
vin = meas.valueIn(b, m)
plot r
plot conv
`);
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics));
  assert.equal(kindOf(res, 'a'), 'meas[m]');
  assert.equal(kindOf(res, 'b'), 'meas[km]');
  assert.equal(kindOf(res, 'sum'), 'meas[m]', '± même tag préservé');
  assert.equal(kindOf(res, 'adopt'), 'meas[m]', 'lit adopte le tag (arête scellée lit±x→x)');
  assert.equal(kindOf(res, 'area'), 'meas[m²]', 'collision km×m unifiée au canonique');
  assert.equal(kindOf(res, 'r'), 'ratio', 'full-cancellation → ratio (jamais num nu)');
  assert.equal(kindOf(res, 'sq'), 'meas[m²]');
  assert.equal(kindOf(res, 'inv'), 'meas[km⁻¹]', 'lit ÷ meas → map inversée');
  assert.equal(kindOf(res, 'ride'), 'meas[m]', 'co-opérande sans-dim (ratio) : le tag ride');
  assert.equal(kindOf(res, 'conv'), 'meas[m]', 'toUnit re-cible le symbole');
  assert.equal(kindOf(res, 'v'), 'num', 'meas.value strippe vers num nu');
  assert.equal(kindOf(res, 'vin'), 'num', 'meas.valueIn strippe en nommant l’unité');
});

test('units/infer — rejets : ± tags ≠, opérande nu, comparaisons, mur mixte, re-tag, cibles (goldens §7)', () => {
  // ± identité (LE point du plan) + quick-fix toUnit dans le message
  const r1 = analyze('x = unit.m(5) + unit.km(1)\nplot x');
  assert.deepEqual(codes(r1), ['ErrDim']);
  assert.match(errors(r1)[0].message, /toUnit/, 'quick-fix toUnit');
  // opérande sans-dim NU (doit être taggé)
  assert.deepEqual(codes(analyze('n = close / open\nx = unit.m(5) + n\nplot x')), ['ErrDim']);
  // comparaison gate (jamais via le join)
  const r2 = analyze('s = unit.m(5) < unit.km(1)\nplot s');
  assert.deepEqual(codes(r2), ['ErrDim']);
  assert.match(errors(r2)[0].message, /toUnit/);
  // lit adopte l'échelle en comparaison
  assert.deepEqual(codes(analyze('s = unit.m(5) < 10\nplot s')), []);
  // le mur mixte, les deux ordres, ×/÷ — la finance intouchée
  assert.deepEqual(codes(analyze('x = close * unit.m(2)\nplot x')), ['ErrDim'], 'price × meas');
  assert.deepEqual(codes(analyze('x = unit.m(2) / volume\nplot x')), ['ErrDim'], 'meas ÷ volume');
  assert.deepEqual(codes(analyze('x = unit.m(2) + close\nplot x')), ['ErrDim'], '± dims ≠ (scellé)');
  // constructeurs : re-tag refusé ; kind financier refusé ; symbole inconnu
  assert.deepEqual(codes(analyze('x = unit.m(unit.km(1))\nplot x')), ['ErrArg'], 're-tag silencieux refusé');
  assert.deepEqual(codes(analyze('x = unit.m(close)\nplot x')), ['ErrArg'], 'price refusé (les axes A9 restent chez eux)');
  assert.deepEqual(codes(analyze('x = unit.zz(1)\nplot x')), ['ErrUnbound'], 'symbole hors catalogue');
  // toUnit : cible symbole, symbole inconnu, opérande nu ; meas.value sur nu
  assert.deepEqual(codes(analyze('x = toUnit(unit.km(1), zz)\nplot x')), ['ErrUnbound'], 'cible inconnue');
  assert.deepEqual(codes(analyze('x = toUnit(close / open, m)\nplot x')), ['ErrArg'], 'toUnit sur non-mesure');
  assert.deepEqual(codes(analyze('x = meas.value(5)\nplot x')), ['ErrArg'], 'meas.value sur non-mesure');
  assert.deepEqual(codes(analyze('x = meas.wat(unit.m(1))\nplot x')), ['ErrUnbound'], 'sortie meas.* inconnue');
});

test('units/infer — ≤lossy meas→num : WARN + quick-fix, jamais silencieux ; α préserve le tag ([CallPoly])', () => {
  // K(NUM) param : WarnLossy avec le quick-fix meas.value
  const r1 = analyze('c = rgb(unit.m(200), 0, 0)\ncolor bars: close > open ? c : c');
  assert.deepEqual(codes(r1), []);
  assert.ok(warnCodes(r1).includes('WarnLossy'), 'WARN au site bare-num');
  assert.match(r1.diagnostics.find((d) => d.code === 'WarnLossy').message, /meas\.value/, 'quick-fix meas.value');
  // α-famille kind-préservante : le tag ride ρ(α) SANS warning (admission en synthèse)
  const r2 = analyze('e = ema(unit.m(5) + 10, 14)\nplot e');
  assert.deepEqual(codes(r2), []);
  assert.equal(kindOf(r2, 'e'), 'meas[m]', 'ema préserve le tag (ρ(α) instancié à meas[u])');
  assert.ok(!warnCodes(r2).includes('WarnLossy'), 'aucun WARN sur l’admission α (le tag est PRÉSERVÉ, pas droppé)');
  // ⊔ par-axe : branches de tags ≠ s'élargissent vers num nu (silencieux en linéaire)
  const r3 = analyze('j = close > open ? unit.m(1) : unit.km(1)\nplot j');
  assert.deepEqual(codes(r3), []);
  assert.equal(kindOf(r3, 'j'), 'num', '⊔ élargit par-axe vers le top nu');
  // nz(mesure, lit) : le lit adopte au join — le tag survit
  const r4 = analyze('z = nz(unit.m(5) + 10, 0)\nplot z');
  assert.deepEqual(codes(r4), []);
  assert.equal(kindOf(r4, 'z'), 'meas[m]', 'lit⊔κ=κ scellé : nz(dist, 0) garde le tag');
});

test('units/infer — sqrt/pow : scaling ENTIER de la map ; transcendantaux : forme nue exigée ; min/max : gate multi-α (units §2/§7)', () => {
  // sqrt halve les exposants ; map vide → ratio ; fractionnaire → ErrDim
  const r1 = analyze('sq = unit.m(3) * unit.m(4)\nroot = math.sqrt(sq)\nplot root');
  assert.deepEqual(codes(r1), []);
  assert.equal(kindOf(r1, 'root'), 'meas[m]', 'sqrt(meas[m²]) → meas[m] (exposants halvés)');
  assert.deepEqual(codes(analyze('x = math.sqrt(unit.m(4))\nplot x')), ['ErrDim'], 'sqrt(meas[m]) → m^½ fractionnaire = ErrDim');
  // pow scale par un exposant CONST ; pow(·, 0) → ratio ; fractionnaire licite si le résultat reste entier
  const r2 = analyze('p2 = math.pow(unit.m(3), 2)\np0 = math.pow(unit.m(3), 0)\nph = math.pow(unit.m(2) * unit.m(2), 0.5)\nplot p2');
  assert.deepEqual(codes(r2), []);
  assert.equal(kindOf(r2, 'p2'), 'meas[m²]');
  assert.equal(kindOf(r2, 'p0'), 'ratio', 'map vide → ratio (miroir full-cancellation)');
  assert.equal(kindOf(r2, 'ph'), 'meas[m]', 'pow(m², ½) → m (entier au résultat)');
  assert.deepEqual(codes(analyze('x = math.pow(unit.m(2), 0.5)\nplot x')), ['ErrDim'], 'pow(m, ½) fractionnaire');
  assert.deepEqual(codes(analyze('k = close / open\nx = math.pow(unit.m(2), k)\nplot x')), ['ErrDim'], 'exposant non-const sur une mesure');
  assert.deepEqual(codes(analyze('x = math.pow(2, unit.m(3))\nplot x')), ['ErrDim'], 'exposant taggé refusé');
  // transcendantaux : le [Sub]-carve-out — jamais une mesure taggée par subsomption
  assert.deepEqual(codes(analyze('x = math.log(unit.m(5))\nplot x')), ['ErrDim'], 'log(meas[m]) → error (golden §7)');
  assert.deepEqual(codes(analyze('x = math.sin(unit.km(1))\nplot x')), ['ErrDim']);
  assert.deepEqual(codes(analyze('x = math.atan2(unit.m(1), 2)\nplot x')), ['ErrDim']);
  const r3 = analyze('x = math.log(unit.m(5) / unit.m(2))\nplot x');
  assert.deepEqual(codes(r3), [], 'log(meas[m] ÷ meas[m]) licite (full-cancellation → ratio, forme nue)');
  // min/max (famille α-préservante) : le tag IDENTIQUE exigé aux positions α ; le lit adopte
  assert.deepEqual(codes(analyze('x = math.min(unit.m(2), unit.km(1))\nplot x')), ['ErrDim'], 'min à tags ≠');
  assert.deepEqual(codes(analyze('n = close / open\nx = math.max(unit.m(2), n)\nplot x')), ['ErrDim'], 'max meas vs nu');
  const r4 = analyze('x = math.min(unit.m(2), unit.m(9))\ny = math.max(unit.m(2), 7)\nplot x\nplot y');
  assert.deepEqual(codes(r4), []);
  assert.equal(kindOf(r4, 'x'), 'meas[m]');
  assert.equal(kindOf(r4, 'y'), 'meas[m]', 'lit adopte à la position α');
  // correl (sortie pinnée) : chaque α admis indépendamment — tags ≠ LÉGAUX (le kind de retour n'est pas α)
  assert.deepEqual(codes(analyze('c = correl(unit.m(2) + 0, unit.km(1) + 0, 14)\nplot c')), [], 'correl cross-unités licite (pinned-output)');
  // les formes EXACTES des goldens §7 : meas[m] + meas[ft] ; meas[m] < meas[ft] ; sqrt(°C³)
  assert.deepEqual(codes(analyze('x = unit.m(5) + unit.ft(3)\nplot x')), ['ErrDim'], '±-gate rejection (golden §7, la paire du plan)');
  assert.deepEqual(codes(analyze('x = unit.m(5) < unit.ft(3)\nplot x')), ['ErrDim'], 'comparison-gate rejection (golden §7)');
  assert.deepEqual(codes(analyze('c = math.pow(unit.tempCDelta(2), 3)\nx = math.sqrt(c)\nplot x')), ['ErrDim'], 'sqrt(meas[°C³]) → °C^3/2 fractionnaire (golden §7)');
  // % : delta du même tag ; tags ≠ refusés (la table de ± re-sert)
  const r5 = analyze('x = unit.m(7) % unit.m(3)\nplot x');
  assert.deepEqual(codes(r5), []);
  assert.equal(kindOf(r5, 'x'), 'meas[m]');
  assert.deepEqual(codes(analyze('x = unit.m(7) % unit.km(1)\nplot x')), ['ErrDim']);
  // négation : kind préservé (0−x route la même table)
  const r6 = analyze('x = -(unit.m(5) + 10)\nplot x');
  assert.deepEqual(codes(r6), []);
  assert.equal(kindOf(r6, 'x'), 'meas[m]');
});

test('units/infer — l’entrée unit: ([Input] A14) + familles multiples + temps (units §2/§3)', () => {
  // [Input] : le kind de valeur devient meas[u] ; collision décodée ; erreurs [ErrInput]
  const r1 = analyze('d = input(5, unit:"km")\nv = input(2, 0..100, unit:"m²")\nr = input(1, unit:"km·h⁻¹")\nplot meas.value(d)\nplot meas.value(v)\nplot meas.value(r)');
  assert.deepEqual(codes(r1), [], JSON.stringify(r1.diagnostics));
  assert.equal(kindOf(r1, 'd'), 'meas[km]');
  assert.equal(kindOf(r1, 'v'), 'meas[m²]');
  assert.equal(kindOf(r1, 'r'), 'meas[km·h⁻¹]', 'déclaré tel quel — h se normalise aux compositions, pas à l’entrée');
  assert.deepEqual(codes(analyze('x = input(5, unit:"zz")\nplot x')), ['ErrInput'], 'membership catalogue');
  assert.deepEqual(codes(analyze('x = input(5, unit:"km·m⁻¹")\nplot x')), ['ErrInput'], 'net dimensionless');
  assert.deepEqual(codes(analyze('x = input(5, unit:"s")\nplot x')), ['ErrInput'], 'pur-temps à l’entrée');
  assert.deepEqual(codes(analyze('x = input(5, unit:"m·delta")\nplot x')), ['ErrInput'], 'bit mal placé');
  assert.deepEqual(codes(analyze('x = input(true, unit:"m")\nplot x')), ['ErrInput'], 'défaut non-numérique');
  // constructeurs temps interdits (rate-components only)
  assert.deepEqual(codes(analyze('x = unit.s(5)\nplot x')), ['ErrArg'], 'unit.s n’existe pas');
  assert.deepEqual(codes(analyze('x = unit.h(2)\nplot x')), ['ErrArg']);
  // cross-famille toUnit (désormais testable : m vs kg) + valueIn cross
  assert.deepEqual(codes(analyze('x = toUnit(unit.m(5), kg)\nplot x')), ['ErrArg'], 'familles disjointes');
  assert.deepEqual(codes(analyze('x = meas.valueIn(unit.kg(5), m)\nplot x')), ['ErrArg']);
  assert.deepEqual(codes(analyze('x = toUnit(unit.m(5) * unit.m(2), L)\nplot x')), ['ErrArg'], 'm²→L fractionnaire');
  // le pont : net {s:+1} → duration (l’op EST le pont) ; net ≠ +1 → ErrDim
  const r2 = analyze('v = input(1, unit:"km·h⁻¹")\neta = unit.km(2) / v\nplot eta / eta');
  assert.deepEqual(codes(r2), [], JSON.stringify(r2.diagnostics));
  assert.equal(kindOf(r2, 'eta'), 'duration', 'meas[km] ÷ meas[km·h⁻¹] → duration (le cas ETA)');
  const r3 = analyze('a = input(1, unit:"m·s⁻¹")\nx = unit.m(5) / (unit.m(1) * a)\nplot x');
  assert.deepEqual(codes(r3), [], 'un composite à longueur résiduelle reste un meas légal');
  assert.equal(kindOf(r3, 'x'), 'meas[s·m⁻¹]', 'm ÷ (m²·s⁻¹) → s·m⁻¹ (PAS pur-temps ; numérateur d’abord au rendu)');
  const r4 = analyze('a = input(1, unit:"m·s⁻¹")\nb = input(1, unit:"m·s⁻¹")\nx = unit.m(5) * unit.m(2) / (a * b)\nplot x');
  assert.deepEqual(codes(r4), ['ErrDim'], 'net {s:+2} → [ErrDim] (un meas temps standalone est inatteignable)');
});

test('units/infer — le pont temps A10 (units §2) : duration machine = jambe {s:1}, period calendaire refusé, murs intacts', () => {
  // meas ÷ duration → vitesse ; vitesse × duration → distance ; duration ÷ meas compose
  const r1 = analyze([
    'd = time - time[1]', // duration (machine, secondes f64 dans la tranche)
    'v = unit.m(600) / d', // meas[m·s⁻¹]
    'back = v * d', // meas[m]
    'inv = d / unit.m(2)', // meas[s·m⁻¹]
    'kmh = input(1, unit:"km·h⁻¹")',
    'dist = kmh * d', // meas[km] (h→s normalisé, ÷3600 foldé)
    'plot meas.value(back)',
  ].join('\n'));
  assert.deepEqual(codes(r1), [], JSON.stringify(r1.diagnostics));
  assert.equal(kindOf(r1, 'v'), 'meas[m·s⁻¹]', 'distance ÷ temps = vitesse');
  assert.equal(kindOf(r1, 'back'), 'meas[m]', 'vitesse × temps = distance');
  assert.equal(kindOf(r1, 'inv'), 'meas[s·m⁻¹]');
  assert.equal(kindOf(r1, 'dist'), 'meas[km]', 'km·h⁻¹ × duration → km (normalisation h→s au pont)');
  // period calendaire : jamais au pont — [ErrDim] + quick-fix duration machine
  const r2 = analyze('x = unit.m(5) * time.years(1)\nplot x');
  assert.deepEqual(codes(r2), ['ErrDim']);
  assert.match(errors(r2)[0].message, /CALENDAIRE/, 'message quick-fix period');
  // time (POINT T) : le mur, pas le pont
  assert.deepEqual(codes(analyze('x = unit.m(5) * time\nplot x')), ['ErrDim'], 'un instant n’est pas une jambe');
  // duration nue ÷/× sans meas : algèbre scellée intacte
  const r3 = analyze('d = time - time[1]\nr = d / d\nplot r');
  assert.deepEqual(codes(r3), []);
  assert.equal(kindOf(r3, 'r'), 'ratio');
});

test('units/valeur — le pont : vitesse×durée et distance÷vitesse, byte-identique (goldens §7 ETA)', () => {
  // pas de temps = 300 s (mkData) ; barres ≥ 1 (time[1] = na à la barre 0)
  const o = runBoth([
    'd = time - time[1]',
    'v = input(2, unit:"m·s⁻¹")',
    'plot meas.value(v * d)', // 2 m/s × 300 s = 600 m
    'kmh = input(1, unit:"km·h⁻¹")',
    'plot meas.value(kmh * d)', // 1 km/h × 300 s = 300/3600 km (fusionné : (1·300)/3600)
    'plot (unit.m(150) / v) / d', // ETA 150 m à 2 m/s = 75 s ; ÷ 300 s = ratio 0.25
  ].join('\n'));
  allEqual(o.sinks[0].columns[0], 600, 1);
  allEqual(o.sinks[1].columns[0], 300 / 3600, 1);
  allEqual(o.sinks[2].columns[0], 0.25, 1);
});

// ── (2b) l'affine température (§4) ──────────────────────────────────────────

test('units/affine — [Add] bit edges, table lit pinnée, Σλ durci (units §4, goldens §7)', () => {
  const r1 = analyze([
    'd = unit.tempC(30) - unit.tempC(20)', // point−point → delta
    'p = unit.tempC(20) + unit.tempCDelta(5)', // point±delta → point
    'dd = unit.tempCDelta(5) + unit.tempCDelta(3)', // delta±delta → delta
    'adopt = unit.tempC(20) + 5', // point ± lit → point (lit lit DELTA)
    'sub = unit.tempC(20) - 5', // → point
    'litp = 50 + unit.tempC(20)', // lit + point → point
    'exc = 50 - unit.tempC(20)', // lit − point : l’EXCEPTION pinnée → delta
    'litd = 50 - unit.tempCDelta(10)', // lit − delta → delta (Δ40)
    'mid = (unit.tempC(20) + unit.tempC(30)) / 2', // Σλ=1 → point (midpoint légal)
    'lerp = 0.3 * unit.tempC(20) + 0.7 * unit.tempC(30)', // Σλ=1 → point
    'anom = unit.tempC(20) - (unit.tempC(10) + unit.tempC(30)) / 2', // Σλ=0 → delta
    'neg = -unit.tempC(20)', // −point ≡ 0−point → delta
    'plot meas.value(d)',
  ].join('\n'));
  assert.deepEqual(codes(r1), [], JSON.stringify(r1.diagnostics));
  assert.equal(kindOf(r1, 'd'), 'meas[°C·delta]');
  assert.equal(kindOf(r1, 'p'), 'meas[°C·point]');
  assert.equal(kindOf(r1, 'dd'), 'meas[°C·delta]');
  assert.equal(kindOf(r1, 'adopt'), 'meas[°C·point]');
  assert.equal(kindOf(r1, 'sub'), 'meas[°C·point]');
  assert.equal(kindOf(r1, 'litp'), 'meas[°C·point]');
  assert.equal(kindOf(r1, 'exc'), 'meas[°C·delta]', 'lit − point → delta (l’exception de la table)');
  assert.equal(kindOf(r1, 'litd'), 'meas[°C·delta]');
  assert.equal(kindOf(r1, 'mid'), 'meas[°C·point]', 'midpoint Σλ=1');
  assert.equal(kindOf(r1, 'lerp'), 'meas[°C·point]');
  assert.equal(kindOf(r1, 'anom'), 'meas[°C·delta]', 'Σλ=0 (anomalie zéro-somme)');
  assert.equal(kindOf(r1, 'neg'), 'meas[°C·delta]');
  // la somme nue de points — Σλ=2 DURCI [ErrDim] (jamais quantity+WARN)
  const r2 = analyze('x = unit.tempC(20) + unit.tempC(30)\nplot x');
  assert.deepEqual(codes(r2), ['ErrDim'], 'bare-sum rejection (golden §7)');
  assert.match(errors(r2)[0].message, /Σλ = 2/);
  // Σλ pending consommé ailleurs qu'en normalisation → durci
  assert.deepEqual(codes(analyze('x = (unit.tempC(20) + unit.tempC(30)) * (close / open)\nplot x')), ['ErrDim']);
  assert.deepEqual(codes(analyze('s = ema(unit.tempC(20) + unit.tempC(30), 5)\nplot s')), ['ErrDim'], 'pending refusé en α');
  // échelles ≠ : la map gate d'abord (±/compare), quick-fix toUnit
  assert.deepEqual(codes(analyze('x = unit.tempC(20) + unit.tempF(60)\nplot x')), ['ErrDim']);
  assert.deepEqual(codes(analyze('x = unit.tempC(20) < unit.tempF(60)\nplot x')), ['ErrDim']);
  assert.deepEqual(codes(analyze('x = unit.tempC(20) < unit.tempCDelta(5)\nplot x')), ['ErrDim'], 'le bit gate les comparaisons');
  assert.deepEqual(codes(analyze('x = unit.tempC(20) < 25\nplot x')), [], 'un lit comparé à un point adopte son échelle');
  // % sur un point : la classe zéro-arbitraire (décision dérivée — voir note owner)
  assert.deepEqual(codes(analyze('x = unit.tempC(20) % unit.tempC(3)\nplot x')), ['ErrDim']);
});

test('units/affine — dispatch point aux produits, K offset-0, re-entry delta, pow/sqrt (§4)', () => {
  // ×/÷ sur un POINT non-K = [ErrDim] (quick-fix valueIn) — immédiat sur co-opérande non-lit
  assert.deepEqual(codes(analyze('n = close / open\nx = unit.tempC(20) * n\nplot x')), ['ErrDim']);
  // ×2 (lit) = λ-scaling : pending → durci à la consommation
  assert.deepEqual(codes(analyze('x = unit.tempC(20) * 2\nplot x')), ['ErrDim'], 'tempC(20) × 2 (golden §7)');
  // le K canonique offset-0 : K-LINÉAIRE, re-entry delta — tempK(300) × 2 → meas[K·delta]
  const r1 = analyze('x = unit.tempK(300) * 2\nplot meas.value(x)');
  assert.deepEqual(codes(r1), [], JSON.stringify(r1.diagnostics));
  assert.equal(kindOf(r1, 'x'), 'meas[K·delta]', 'le dispatch K (golden §7)');
  // les deltas composent linéairement : °C·delta ÷ duration → °C·s⁻¹ (bitless composite)
  const r2 = analyze('d = time - time[1]\nrate = (unit.tempC(25) - unit.tempC(20)) / d\nplot meas.value(rate)');
  assert.deepEqual(codes(r2), []);
  assert.equal(kindOf(r2, 'rate'), 'meas[°C·s⁻¹]', 'cooling rate (§4)');
  // un POINT ÷ duration : refusé COMME POINT avant le carve-out machine
  assert.deepEqual(codes(analyze('d = time - time[1]\nx = unit.tempC(20) / d\nplot x')), ['ErrDim']);
  // pow : point refusé, delta légal, K-linéaire légal (goldens §7)
  assert.deepEqual(codes(analyze('x = math.pow(unit.tempC(20), 2)\nplot x')), ['ErrDim']);
  const r3 = analyze('a = math.pow(unit.tempCDelta(3), 2)\nb = math.pow(unit.tempK(300), 2)\nsq = math.sqrt(a)\nplot meas.value(sq)');
  assert.deepEqual(codes(r3), []);
  assert.equal(kindOf(r3, 'a'), 'meas[°C²]');
  assert.equal(kindOf(r3, 'b'), 'meas[K²]');
  assert.equal(kindOf(r3, 'sq'), 'meas[°C·delta]', 'composite-exit re-entry : sqrt(°C²) → °C·delta (golden §7)');
  // {°C²} ÷ {°C·delta} → °C·delta (re-entry à la sortie de composite)
  const r4 = analyze('v = math.pow(unit.tempCDelta(4), 2)\nx = v / unit.tempCDelta(2)\nplot meas.value(x)');
  assert.deepEqual(codes(r4), []);
  assert.equal(kindOf(r4, 'x'), 'meas[°C·delta]');
});

test('units/affine — sorties/joins/α : value-sur-point ErrArg, join carve-out, δ-pin change, entrées (§3/§4)', () => {
  // meas.value sur un POINT = [ErrArg] scale-ambigu (quick-fix valueIn) ; sur delta OK
  const r1 = analyze('x = meas.value(unit.tempC(20))\nplot x');
  assert.deepEqual(codes(r1), ['ErrArg'], 'point-strip refusé (golden §7)');
  assert.match(errors(r1)[0].message, /valueIn/);
  assert.deepEqual(codes(analyze('x = meas.value(unit.tempCDelta(5))\nplot x')), []);
  // le join carve-out : un ⊔ qui droppe le bit POINT = [ErrDim]-classe (tempC ⊔ tempF, point ⊔ lit-branche… )
  const r2 = analyze('x = close > open ? unit.tempC(20) : unit.tempF(70)\nplot x');
  assert.deepEqual(codes(r2), ['ErrDim'], 'tempC ⊔ tempF (golden §7)');
  const r3 = analyze('n = close / open\nx = close > open ? unit.tempC(20) : n\nplot x');
  assert.deepEqual(codes(r3), ['ErrDim'], 'point ⊔ num nu (golden §7)');
  assert.match(errors(r3)[0].message, /POINT/);
  // les deltas gardent l'élargissement silencieux par-axe
  const r4 = analyze('n = close / open\nx = close > open ? unit.tempCDelta(5) : n\nplot x');
  assert.deepEqual(codes(r4), []);
  assert.equal(kindOf(r4, 'x'), 'num');
  // un POINT à un site bare-num : l'exclusion du tier ≤lossy = [ErrDim] + quick-fix valueIn
  // (spec §2 [CallPoly], code PINNÉ par le texte scellé « meas[°C·point] ≤ num = [ErrDim] » —
  // A14-R3 : l'impl servait l'ErrArg générique et ce pin épinglait la divergence)
  const rpt = analyze('c = rgb(unit.tempC(20), 0, 0)\ncolor bars: close > open ? c : c');
  assert.deepEqual(codes(rpt), ['ErrDim']);
  assert.match(errors(rpt)[0].message, /valueIn/);
  // α : ema PRÉSERVE le point (admission par l'axe dimension) ; change → δ point→delta
  const r5 = analyze('p = ema(unit.tempC(20) + 0, 5)\nd = change(unit.tempC(20) + 0, 3)\nplot meas.valueIn(p, C)\nplot meas.value(d)');
  assert.deepEqual(codes(r5), [], JSON.stringify(r5.diagnostics));
  assert.equal(kindOf(r5, 'p'), 'meas[°C·point]', 'sma/ema Σλ=1 préservent le point');
  assert.equal(kindOf(r5, 'd'), 'meas[°C·delta]', 'change → δ(α) : point→delta (golden §7)');
  // entrées : unit:"°C" (alias display) → point ; "C·delta" → delta ; ctor nu refusé
  const r6 = analyze('w = input(20, unit:"°C")\nv = input(5, unit:"C·delta")\nplot meas.valueIn(w, C)\nplot meas.value(v)');
  assert.deepEqual(codes(r6), [], JSON.stringify(r6.diagnostics));
  assert.equal(kindOf(r6, 'w'), 'meas[°C·point]', 'symbole affine nu = point (weather-feed, golden §7)');
  assert.equal(kindOf(r6, 'v'), 'meas[°C·delta]', '·delta déclare delta');
  const r7 = analyze('x = unit.C(20)\nplot x');
  assert.deepEqual(codes(r7), ['ErrArg']);
  assert.match(errors(r7)[0].message, /tempC/);
  // toUnit cross-famille depuis une température
  assert.deepEqual(codes(analyze('x = toUnit(unit.tempC(20), m)\nplot x')), ['ErrArg']);
});

test('units/affine/valeur — la dualité de conversion par le bit, EXACTE (goldens §7)', () => {
  const o = runBoth([
    'plot meas.valueIn(unit.tempC(10), F)', // 50 (le point via la carte affine)
    'plot meas.valueIn(unit.tempCDelta(10), F)', // 18 (le delta via la pente seule)
    'plot meas.valueIn(unit.tempF(77), C)', // 25 EXACT — (77·5−160)/9, JAMAIS le bruit du transit K (§3/§8 Q5)
    'plot meas.valueIn(unit.tempK(300), C)', // 26.85 exact ((300·20−5463)/20)
    'plot meas.valueIn(unit.tempC(20), K)', // 293.15
    'plot meas.value(unit.tempK(300) * 2)', // 600 (le dispatch K → K·delta)
    'plot meas.valueIn((unit.tempC(20) + unit.tempC(30)) / 2, C)', // midpoint 25, conversion-correcte
    'plot meas.value(50 - unit.tempC(20))', // Δ30 (l’exception lit−point)
    'plot meas.value(50 - unit.tempCDelta(10))', // Δ40 (golden §7)
    'plot meas.valueIn(unit.tempK(meas.valueIn(unit.tempC(20), K)), C)', // le re-point K explicite : aller-retour 20
  ].join('\n'));
  allEqual(o.sinks[0].columns[0], 50);
  allEqual(o.sinks[1].columns[0], 18);
  allEqual(o.sinks[2].columns[0], 25, 0); // EXACT — le golden anti-bruit
  allEqual(o.sinks[3].columns[0], 26.85);
  allEqual(o.sinks[4].columns[0], 293.15);
  allEqual(o.sinks[5].columns[0], 600);
  allEqual(o.sinks[6].columns[0], 25);
  allEqual(o.sinks[7].columns[0], 30);
  allEqual(o.sinks[8].columns[0], 40);
  allEqual(o.sinks[9].columns[0], 20);
});

test('units/affine/valeur — slopeⁿ des composites : toUnit(meas[°C²], F) = ×81/25 (golden §7)', () => {
  const o = runBoth([
    'v = math.pow(unit.tempCDelta(5), 2)', // 25 °C²
    'plot meas.valueIn(v, F)', // 25 × (9/5)² = 25 × 81/25 = 81
    'd = time - time[1]',
    'rate = (unit.tempC(26) - unit.tempC(20)) / d', // Δ6 / 300 s = 0.02 °C/s
    'plot meas.value(rate)',
    'plot meas.value(toUnit(rate, F))', // pente 9/5 : 0.036 °F/s
  ].join('\n'));
  allEqual(o.sinks[0].columns[0], 81);
  allEqual(o.sinks[1].columns[0], 0.02, 1);
  allEqual(o.sinks[2].columns[0], (0.02 * 9) / 5, 1);
});

test('units/familles — routage [CallPoly] par-famille (units §4/§7) : pinned-drop, exclusions de POINT, sum-class, clamp, quantization', () => {
  // linéaire/delta à travers une sortie pinnée sans-dim : admis, tag droppé (roc → osc)
  const r1 = analyze('x = roc(unit.m(5) + 0, 3)\ny = roc(unit.tempCDelta(2) + 0, 3)\nplot x\nplot y');
  assert.deepEqual(codes(r1), [], JSON.stringify(r1.diagnostics));
  assert.equal(kindOf(r1, 'x'), 'osc(-∞,∞)', 'roc sur linéaire → osc (tag non porté)');
  assert.equal(kindOf(r1, 'y'), 'osc(-∞,∞)', 'roc sur delta → osc');
  // roc/returns sur un POINT : l'arête SCELLÉE §7 (divisent par le niveau)
  assert.deepEqual(codes(analyze('x = roc(unit.tempC(20) + 0, 3)\nplot x')), ['ErrDim'], 'roc(point) (golden §7)');
  assert.deepEqual(codes(analyze('x = returns(unit.tempC(20) + 0)\nplot x')), ['ErrDim']);
  // la classe divise-par-niveau dérivée (trix/coppock/… — extension à contresigner)
  assert.deepEqual(codes(analyze('x = trix(unit.tempC(20) + 0, 5)\nplot x')), ['ErrDim']);
  // sum-class sur points ; sma/mean sur points ACCEPTÉS (Σλ=1) — le golden « sum vs sma »
  assert.deepEqual(codes(analyze('x = sum(unit.tempC(20) + 0, 5)\nplot x')), ['ErrDim'], 'sum(points) (golden §7)');
  assert.deepEqual(codes(analyze('x = cum(unit.tempC(20) + 0)\nplot x')), ['ErrDim']);
  const r2 = analyze('x = sma(unit.tempC(20) + 0, 5)\nplot meas.valueIn(x, C)');
  assert.deepEqual(codes(r2), [], 'sma(points) accepté (golden §7)');
  assert.equal(kindOf(r2, 'x'), 'meas[°C·point]');
  // sum sur DELTAS légal (α-preserving)
  const r3 = analyze('x = sum(unit.tempCDelta(1) + 0, 5)\nplot meas.value(x)');
  assert.deepEqual(codes(r3), []);
  assert.equal(kindOf(r3, 'x'), 'meas[°C·delta]');
  // abs : point refusé (zéro-lecteur), delta légal (golden §7 « sign-on-point vs abs-delta »)
  assert.deepEqual(codes(analyze('x = math.abs(unit.tempC(20))\nplot x')), ['ErrDim']);
  assert.deepEqual(codes(analyze('x = math.abs(unit.tempCDelta(-3))\nplot meas.value(x)')), []);
  // floor/ceil/round : quantization in-scale LÉGALE sur points ET deltas
  const r4 = analyze('a = math.round(unit.tempC(20))\nb = math.floor(unit.tempCDelta(2))\nplot meas.valueIn(a, C)\nplot meas.value(b)');
  assert.deepEqual(codes(r4), []);
  assert.equal(kindOf(r4, 'a'), 'meas[°C·point]', 'quantize-then-convert ≠ convert-then-quantize (A11)');
  // les familles pinnées DIMENSIONNELLES ne voient jamais un meas (momentum/dpo/vwma/bollinger)
  assert.deepEqual(codes(analyze('x = momentum(unit.m(5) + 0, 3)\nplot x')), ['ErrDim'], 'momentum inadmissible (golden §7)');
  assert.deepEqual(codes(analyze('x = dpo(unit.m(5) + 0, 3)\nplot x')), ['ErrDim']);
  assert.deepEqual(codes(analyze('b = bollinger(unit.m(5) + 0, 5)\nplot b')), ['ErrDim']);
  // change : le sibling α — delta-carry (vs momentum, golden §7)
  const r5 = analyze('x = change(unit.m(5) + 0, 3)\nplot meas.value(x)');
  assert.deepEqual(codes(r5), []);
  assert.equal(kindOf(r5, 'x'), 'meas[m]', 'δ(meas[m]) = meas[m] (même map)');
  // stdev → δ(α) : point→delta, map préservée (golden §7)
  const r6 = analyze('x = stdev(unit.tempC(20) + 0, 5)\nplot meas.value(x)');
  assert.deepEqual(codes(r6), []);
  assert.equal(kindOf(r6, 'x'), 'meas[°C·delta]', 'stdev → δ(α) (le δ-pin compute §3.5)');
  // clamp ride [CmpOrd] : bornes au tag identique (lit adopte) ; mixte refusé
  const r7 = analyze('x = clamp(unit.tempC(20), unit.tempC(0), unit.tempC(35))\ny = clamp(unit.tempC(20), 0, 35)\nplot meas.valueIn(x, C)\nplot meas.valueIn(y, C)');
  assert.deepEqual(codes(r7), [], JSON.stringify(r7.diagnostics));
  assert.equal(kindOf(r7, 'x'), 'meas[°C·point]', 'clamp préserve le point (ordre-invariant)');
  assert.deepEqual(codes(analyze('x = clamp(unit.tempC(20), unit.tempF(30), unit.tempF(90))\nplot x')), ['ErrDim'], 'bornes d’une autre échelle');
  assert.deepEqual(codes(analyze('n = close / open\nx = clamp(unit.tempC(20), n, 35)\nplot x')), ['ErrDim'], 'borne nue non-lit');
  // highest/lowest/valuewhen : ordre — préservent le point (golden §7)
  const r8 = analyze('x = highest(unit.tempC(20) + 0, 5)\nv = valuewhen(close > open, unit.tempC(20) + 0)\nplot meas.valueIn(x, C)\nplot meas.valueIn(v, C)');
  assert.deepEqual(codes(r8), [], JSON.stringify(r8.diagnostics));
  assert.equal(kindOf(r8, 'x'), 'meas[°C·point]');
  assert.equal(kindOf(r8, 'v'), 'meas[°C·point]');
  // fmt.meas (§6) : mesure exigée ; points admis (le rendu lit le tag)
  const rf = analyze('s = fmt.meas(unit.tempC(20))\nplot close');
  assert.deepEqual(codes(rf), []);
  assert.equal(kindOf(rf, 's'), 'string');
  assert.deepEqual(codes(analyze('s = fmt.meas(close / open)\nplot close')), ['ErrArg'], 'fmt.meas sur un nu');
});

test('units/affine — A14-R1 : la classe GRAINE sépare carry-0 (covariant linéaire) de seed≠0 (kdjs, non-covariant PARTOUT) — kdjs gate TOUTE mesure', () => {
  // FINDING [MED, R1] : kdjs amorce y[0]=50 (constante NON-NULLE lue dans l'unité de l'entrée) ⇒
  // toUnit(kdjs(xₘ), km) ≠ kdjs(x_km) (~1000× off pendant le transitoire) — le tag meas[m] MENTAIT.
  // measMathHook n'excluait la classe graine QUE pour les POINTS affines ; une mesure LINÉAIRE
  // passait et kdjs (ret α-preserving) rendait meas[m]. L'as-built §1.3 « linéaires légaux » ne
  // valait que pour les carry-0 (iirhalf/fisherv : 0 covarie, 0 m = 0 km) — PAS pour un seed≠0.
  // Fix : MEAS_NONZERO_SEED gate kdjs pour TOUTE mesure (linéaire/delta/point), avant la branche point.
  // (1) LE FINDING : kdjs gate désormais toute mesure (était CLEAN = fuite silencieuse)
  assert.deepEqual(codes(analyze('plot meas.value(kdjs(unit.m(close/open), 5))')), ['ErrDim'], 'kdjs(meas LINÉAIRE) : gate (seed-50 non-covariant — était CLEAN)');
  assert.deepEqual(codes(analyze('plot meas.value(kdjs(unit.tempCDelta(close/open), 5))')), ['ErrDim'], 'kdjs(DELTA) : gate (seed-50 non-covariant en delta aussi)');
  assert.deepEqual(codes(analyze('plot meas.value(kdjs(unit.tempC(close/open), 5))')), ['ErrDim'], 'kdjs(POINT) : gate (désormais via MEAS_NONZERO_SEED)');
  assert.match(errors(analyze('plot meas.value(kdjs(unit.m(close/open), 5))'))[0].message, /covarie PAS|non-covariant|CONSTANTE non-nulle/i, 'message nomme la non-covariance / le seed');
  // (2) BARE inchangé (usage normal, 0-régression)
  assert.deepEqual(codes(analyze('plot kdjs(close/open, 5)')), [], 'kdjs(bare ratio) : CLEAN (usage normal)');
  assert.deepEqual(codes(analyze('plot kdjs(close, 5)')), [], 'kdjs(bare price) : CLEAN');
  // (3) SIBLINGS : carry-0 covarie en LINÉAIRE (préservé) mais gate en POINT ; α-covariants préservent
  assert.deepEqual(codes(analyze('plot meas.value(iirhalf(unit.m(close/open)))')), [], 'iirhalf(meas LINÉAIRE, carry-0) : préserve (0 covarie, 0 m = 0 km)');
  assert.deepEqual(codes(analyze('plot meas.value(iirhalf(unit.tempC(close/open)))')), ['ErrDim'], 'iirhalf(POINT, carry-0) : gate (0°C ≠ 0°F, zéro arbitraire) — point-only');
  assert.deepEqual(codes(analyze('plot meas.value(ema(unit.m(close/open), 5))')), [], 'ema(meas) : préserve (seed = 1er x in-unit, covariant)');
  assert.deepEqual(codes(analyze('plot meas.value(sma(unit.m(close/open), 5))')), [], 'sma(meas) : préserve');
  assert.deepEqual(codes(analyze('plot meas.value(change(unit.m(close/open), 5))')), [], 'change(meas) : préserve (delta)');
});

// ── (3) la VALEUR : fold exact, interp ≡ WASM à l'octet, par-site à travers un def ──

test('units/valeur — LE golden §7 : meas[km] ÷ meas[m] → ratio ×1000 EXACT, byte-identique interp≡wasm', () => {
  // (2 km) ÷ (500 m) = (2×1000)/500 = 4 — exact en f64, plié const par le DAG
  const o1 = runBoth('plot unit.km(2) / unit.m(500)');
  allEqual(o1.sinks[0].columns[0], 4);
  // série RÉELLE : (x km) ÷ (x m) = ((x·1000)/x) — byte-identité assertée par runBoth + la gate
  const o2 = runBoth('x = close / open\nplot unit.km(x) / unit.m(x)');
  assert.ok(Math.abs(o2.sinks[0].columns[0][10] - 1000) < 1e-9, 'ratio ≈ 1000 (le vrai ratio, jamais un tag échoué km·m⁻¹)');
});

test('units/valeur — toUnit / meas.valueIn / meas.value : la routine épinglée (x·n)/d, exacte', () => {
  const o = runBoth([
    'plot toUnit(unit.km(1.5), m)', // 1500
    'plot meas.valueIn(unit.km(2), m)', // 2000
    'plot meas.value(unit.km(2))', // 2 — strip FIDÈLE au tag (jamais de normalisation cachée, §3)
    'plot toUnit(unit.m(2500), km)', // 2.5
    'plot toUnit(unit.m(7), m)', // 7 — fold neutre omis (routine épinglée)
  ].join('\n'));
  allEqual(o.sinks[0].columns[0], 1500);
  allEqual(o.sinks[1].columns[0], 2000);
  allEqual(o.sinks[2].columns[0], 2);
  allEqual(o.sinks[3].columns[0], 2.5);
  allEqual(o.sinks[4].columns[0], 7);
});

test('units/valeur — folds PAR-SITE à travers un def inliné (la classe de bug annotation-périmée)', () => {
  // le MÊME corps de def, deux sites, deux décisions de fold DIFFÉRENTES :
  // site 1 : km÷m → collision, ×1000 ⇒ 4 ; site 2 : m÷m → même famille même symbole, AUCUN fold ⇒ 2
  const o = runBoth([
    'def quotient(a, b) = a / b',
    'x = quotient(unit.km(2), unit.m(500))',
    'y = quotient(unit.m(6), unit.m(3))',
    'plot x',
    'plot y',
    'plot x + y',
  ].join('\n'));
  allEqual(o.sinks[0].columns[0], 4, 0);
  allEqual(o.sinks[1].columns[0], 2, 0);
  allEqual(o.sinks[2].columns[0], 6, 0);
});

test('units/valeur — le tag ride les α-familles et le fold reste correct en aval', () => {
  // ema(mesure) garde le tag ⇒ le ÷ aval voit encore km vs m et folde ×1000
  // ema(const) = const ⇒ valeurs exactes : ema(2 km)/unit.m(500) = 4
  const o = runBoth([
    'e = ema(unit.km(2) + 0, 5)',
    'plot e / unit.m(500)',
  ].join('\n'));
  allEqual(o.sinks[0].columns[0], 4, 8); // barres 0..7 = warm-up ema (na) — le fold est après
});

test('units/valeur — unit.* est une identité de VALEUR (pas de normalisation à la construction, §3/§8 Q5)', () => {
  const o = runBoth('plot unit.km(3) + unit.km(4)\nplot meas.value(unit.km(3) + unit.km(4))');
  allEqual(o.sinks[0].columns[0], 7, 0); // 3 km + 4 km = 7 (en km — jamais 7000)
  allEqual(o.sinks[1].columns[0], 7, 0);
});

test('units/valeur — catalogue élargi : imperial/data/dérivés exacts (goldens §7 conversion exactness)', () => {
  const o = runBoth([
    'plot toUnit(unit.mi(2), m)', // 2 mi = 3218.688 m — (2×201168)/125 EXACT
    'plot toUnit(unit.KiB(3), B)', // 3072
    'plot toUnit(unit.KB(3), B)', // 3000 (décimal ≠ binaire)
    'plot meas.valueIn(unit.L(2500), mL)', // 2 500 000 — le toDecimal(…, 0) du §3 y verrait un entier exact
    'plot toUnit(unit.km(3) * unit.km(3), ha)', // 9 km² = 900 ha
    'plot toUnit(unit.lb(2), g)', // 907.18474 g exact
    'plot unit.L(3) / toUnit(unit.m(1) * unit.m(1) * unit.m(1), L)', // 3 L / 1000 L = 0.003
  ].join('\n'));
  allEqual(o.sinks[0].columns[0], 3218.688);
  allEqual(o.sinks[1].columns[0], 3072);
  allEqual(o.sinks[2].columns[0], 3000);
  allEqual(o.sinks[3].columns[0], 2500000);
  allEqual(o.sinks[4].columns[0], 900);
  allEqual(o.sinks[5].columns[0], 907.18474);
  allEqual(o.sinks[6].columns[0], 0.003);
});

test('units/valeur — l’entrée unit: folde la collision au decode ; le pont ETA est EXACT ×3600 (goldens §7)', () => {
  // decode : unit:"km·m" → meas[m²], ×1000 sur la valeur du knob (défaut 5 → 5000)
  const o1 = runBoth('v = input(5, unit:"km·m")\nplot meas.value(v)');
  allEqual(o1.sinks[0].columns[0], 5000);
  // LE golden du pont : 2 km ÷ (1 km·h⁻¹) = 7200 s EXACT — la forme fusionnée (2·3600)/1,
  // JAMAIS 2/(1/3600) (qui vaudrait 7200.000000000001…) ; observé via le ratio de 2 ETA
  const o2 = runBoth([
    'v = input(1, unit:"km·h⁻¹")',
    'w = input(1, unit:"m·s⁻¹")',
    'eta1 = unit.km(2) / v', // 7200 s exact
    'eta2 = unit.m(1000) / w', // 1000 s exact
    'plot eta1 / eta2', // ratio 7.2 (duration ÷ duration → ratio, algèbre scellée)
  ].join('\n'));
  allEqual(o2.sinks[0].columns[0], 7.2);
  // le facteur≠1 dans l'autre sens : (0.5 km·h⁻¹) × … : 3 km ÷ (0.5 km·h⁻¹) = 21600 s ;
  // 21600/3600 = 6 h — vérifie l'exactitude sur un ratio entier
  const o3 = runBoth([
    'v = input(0.5, unit:"km·h⁻¹")',
    'w = input(2, unit:"m·s⁻¹")',
    'plot (unit.km(3) / v) / (unit.m(600) / w)', // 21600 / 300 = 72
  ].join('\n'));
  allEqual(o3.sinks[0].columns[0], 72);
});

test('units/valeur — PLOT DIRECT d’une mesure (l’action utilisateur #1) : la valeur brute dans son unité, byte-identique', () => {
  // un utilisateur plot une mesure directement (une chart de distance, de température…) —
  // la valeur tracée est le nombre BRUT dans l'unité déclarée, jamais normalisé
  const o = runBoth([
    'plot unit.km(3)',                       // 3 (en km, jamais 3000)
    'plot unit.tempC(20)',                   // 20 (point °C brut)
    'plot unit.tempCDelta(5)',               // 5 (delta °C brut)
    'plot unit.m(10) + unit.m(2)',           // 12 (± même tag)
    'plot unit.km(2) * unit.m(30)',          // 60000 (collision km→m ×1000 : 2000×30)
    'plot toUnit(unit.km(1), m)',            // 1000
  ].join('\n'));
  allEqual(o.sinks[0].columns[0], 3);
  allEqual(o.sinks[1].columns[0], 20);
  allEqual(o.sinks[2].columns[0], 5);
  allEqual(o.sinks[3].columns[0], 12);
  allEqual(o.sinks[4].columns[0], 60000);
  allEqual(o.sinks[5].columns[0], 1000);
});

test('units/valeur — le crossover −40 °C = −40 °F (golden mémorable : attrape toute erreur de signe offset/pente)', () => {
  const o = runBoth([
    'plot meas.valueIn(unit.tempC(-40), F)',   // −40 (le point fixe des deux échelles)
    'plot meas.valueIn(unit.tempF(-40), C)',   // −40
    'plot meas.valueIn(unit.tempC(0), F)',     // 32
    'plot meas.valueIn(unit.tempF(0), C)',     // −160/9 = −17.7777…
    'plot meas.valueIn(unit.tempCDelta(-5), F)', // −9 (delta : pente seule, signe préservé)
    'plot meas.valueIn(unit.tempK(0), C)',     // −273.15 (le zéro absolu en °C)
  ].join('\n'));
  allEqual(o.sinks[0].columns[0], -40);
  allEqual(o.sinks[1].columns[0], -40);
  allEqual(o.sinks[2].columns[0], 32);
  allEqual(o.sinks[3].columns[0], -160 / 9);
  allEqual(o.sinks[4].columns[0], -9);
  allEqual(o.sinks[5].columns[0], -273.15);
});

test('units — showMeasTag : TOTALITÉ (jamais un throw, jamais vide) + noms d’AFFICHAGE sur tout le catalogue', () => {
  for (const name of UNIT_SYMBOL_NAMES) {
    for (const exp of [1, 2, -1, -3]) {
      const t = { units: [{ sym: name, exp }] };
      let rendered;
      assert.doesNotThrow(() => { rendered = showMeasTag(t); }, `showMeasTag(${name}^${exp})`);
      assert.ok(typeof rendered === 'string' && rendered.length > 0, `${name}^${exp} rend non-vide`);
    }
  }
  // noms d'affichage ≠ noms de code (°C, °F, in)
  assert.equal(showMeasTag(measTagOf('C', 'point')), '°C·point');
  assert.equal(showMeasTag(measTagOf('F', 'delta')), '°F·delta');
  assert.equal(showMeasTag(measTagOf('inch')), 'in');
  assert.equal(showMeasTag({ units: [{ sym: 'inch', exp: 2 }] }), 'in²');
  // numérateur avant dénominateur, tri-par-nom dans chaque groupe
  assert.equal(showMeasTag({ units: [{ sym: 'm', exp: 1 }, { sym: 's', exp: -1 }] }), 'm·s⁻¹');
  assert.equal(showMeasTag({ units: [{ sym: 's', exp: -2 }, { sym: 'kg', exp: 1 }, { sym: 'm', exp: 1 }] }), 'kg·m·s⁻²');
});

// ── §6 — noms SI DÉRIVÉS à l'affichage (Q6 option 2 : re-épellation, jamais re-calibrage) ──

const TAG = (units) => ({ units });
/** la map d'un alias, reconstruite depuis sa CLÉ (l'ordre d'identité : trié par nom de code). */
const unitsOfKey = (k) => k.split('·').map((p) => {
  const i = p.lastIndexOf('^');
  return { sym: p.slice(0, i), exp: Number(p.slice(i + 1)) };
});

test('composites SI — la map EXACTE rend son nom dérivé (N/J/W/Pa)', () => {
  assert.equal(showMeasUnits(TAG([{ sym: 'kg', exp: 1 }, { sym: 'm', exp: 1 }, { sym: 's', exp: -2 }])), 'N');
  assert.equal(showMeasUnits(TAG([{ sym: 'kg', exp: 1 }, { sym: 'm', exp: 2 }, { sym: 's', exp: -2 }])), 'J');
  assert.equal(showMeasUnits(TAG([{ sym: 'kg', exp: 1 }, { sym: 'm', exp: 2 }, { sym: 's', exp: -3 }])), 'W');
  assert.equal(showMeasUnits(TAG([{ sym: 'kg', exp: 1 }, { sym: 'm', exp: -1 }, { sym: 's', exp: -2 }])), 'Pa');
  // une map VOISINE (un exposant près) n'est PAS un alias — elle reste littérale
  assert.equal(showMeasUnits(TAG([{ sym: 'kg', exp: 1 }, { sym: 'm', exp: 3 }, { sym: 's', exp: -2 }])), 'kg·m³·s⁻²');
  assert.equal(showMeasUnits(TAG([{ sym: 'kg', exp: 2 }, { sym: 'm', exp: 1 }, { sym: 's', exp: -2 }])), 'kg²·m·s⁻²');
});

test('composites SI — ANTI-RE-CALIBRAGE : `g·m·s⁻²` n’est PAS un newton (facteur 1000)', () => {
  // LA propriété porteuse. La clé porte les SYMBOLES, pas leurs familles : une correspondance
  // à la famille près afficherait « N » pour un MILLI-newton — une valeur fausse d'un facteur
  // 1000 sous les yeux du lecteur. La faute est structurellement impossible, pas seulement testée.
  assert.equal(showMeasUnits(TAG([{ sym: 'g', exp: 1 }, { sym: 'm', exp: 1 }, { sym: 's', exp: -2 }])), 'g·m·s⁻²');
  // (rendu littéral : le tri d'AFFICHAGE classe par nom dans le groupe numérateur — « m » < « mg »)
  assert.equal(showMeasUnits(TAG([{ sym: 'mg', exp: 1 }, { sym: 'm', exp: 1 }, { sym: 's', exp: -2 }])), 'm·mg·s⁻²');
  // même famille de longueur, symbole différent : idem
  assert.equal(showMeasUnits(TAG([{ sym: 'kg', exp: 1 }, { sym: 'km', exp: 1 }, { sym: 's', exp: -2 }])), 'kg·km·s⁻²');
});

test('composites SI — hygiène de table : ni code MORT, ni collision, ni alias ambigu', () => {
  const keys = Object.keys(MEAS_COMPOSITE_NAMES);
  assert.ok(keys.length > 0, 'table non vide');
  const seen = new Set();
  for (const k of keys) {
    const units = unitsOfKey(k);
    // (a) ≥ 2 symboles — un alias à 1 symbole doublerait le catalogue, et c'est ce qui rend
    //     le fast-path `length >= 2` de showMeasUnits ÉQUIVALENT par construction
    assert.ok(units.length >= 2, `« ${k} » : au moins 2 symboles`);
    for (const u of units) {
      // (b) chaque symbole EXISTE au catalogue — sinon l'alias serait inatteignable (code mort)
      assert.ok(unitSymbol(u.sym), `« ${k} » : symbole « ${u.sym} » absent du catalogue`);
      assert.ok(Number.isInteger(u.exp) && u.exp !== 0, `« ${k} » : exposant entier non nul`);
    }
    // (c) la clé est CANONIQUE : re-sérialiser la map reconstruite reproduit la clé (donc la
    //     table est dans l'ordre d'IDENTITÉ, celui que l'algèbre produit — anti-dérive)
    assert.equal(units.map((u) => `${u.sym}^${u.exp}`).join('·'), k, `« ${k} » : clé non canonique`);
    // (d) l'alias est ATTEIGNABLE : une map nette pur-temps serait [ErrDim] (§2) ⇒ code mort
    assert.equal(measPureTimeNet(TAG(units)), null, `« ${k} » : map nette pur-temps — inatteignable (Hz & co)`);
    // (e) le nom rendu est INJECTIF : deux maps différentes rendues pareil créeraient un trou
    //     dans la détection « unités mixtes » (deux axes incompatibles jugés identiques)
    const name = MEAS_COMPOSITE_NAMES[k];
    assert.ok(!seen.has(name), `nom « ${name} » en double`);
    seen.add(name);
    // (f) aucune collision avec un symbole du catalogue — même raison qu'en (e)
    assert.ok(!UNIT_SYMBOL_NAMES.some((n) => unitSymbol(n).display === name),
      `nom « ${name} » entre en collision avec un symbole du catalogue`);
  }
});

test('composites SI — c’est du RENDU SEUL : l’algèbre et l’identité sont intactes', () => {
  const N = TAG([{ sym: 'kg', exp: 1 }, { sym: 'm', exp: 1 }, { sym: 's', exp: -2 }]);
  const mN = TAG([{ sym: 'g', exp: 1 }, { sym: 'm', exp: 1 }, { sym: 's', exp: -2 }]);
  assert.equal(showMeasUnits(N), 'N');
  // l'identité de tag ne connaît PAS les alias : elle compare des maps
  assert.ok(!measTagEq(N, mN), 'newton ≠ milli-newton, malgré des rendus voisins');
  assert.ok(measTagEq(N, TAG([{ sym: 'kg', exp: 1 }, { sym: 'm', exp: 1 }, { sym: 's', exp: -2 }])));
});

test('composites SI — ÉTIQUETTE vs DIAGNOSTIC : l’alias nomme, le littéral explique', () => {
  // La séparation porteuse. Un message d'erreur explique un DÉSACCORD ou propose une
  // CONVERSION : les deux exigent la forme littérale. « meas[N] + meas[g·m·s⁻²] » cacherait
  // que SEUL le symbole de masse diffère — le message masquerait ce qu'il doit montrer — et
  // « toUnit(_, N) » ne serait pas actionnable (N n'est pas un symbole, donc pas une cible).
  const N = TAG([{ sym: 'kg', exp: 1 }, { sym: 'm', exp: 1 }, { sym: 's', exp: -2 }]);
  assert.equal(showMeasUnits(N), 'N', 'ÉTIQUETTE (axe, fmt.meas) : le nom dérivé');
  assert.equal(showMeasLabel(N), 'N', 'ÉTIQUETTE + bit (a11y) : le nom dérivé');
  assert.equal(showMeasTag(N), 'kg·m·s⁻²', 'DIAGNOSTIC : LITTÉRAL, jamais l’alias');
  // le littéral reste littéral partout ailleurs, et le bit suit son porteur
  const c = TAG([{ sym: 'C', exp: 1 }]);
  c.bit = 'point';
  assert.equal(showMeasLabel(c), '°C·point');
  assert.equal(showMeasTag(c), '°C·point', 'hors alias, étiquette et diagnostic coïncident');
});

test('composites SI — map NON TRIÉE : dégradation totale, jamais une fausse étiquette', () => {
  // `MeasTag.units` est trié par nom de code (invariant d'IDENTITÉ). Un tag forgé hors de cet
  // ordre ne matche aucune clé et retombe sur le rendu littéral — c'est aussi pourquoi le
  // golden voisin « numérateur avant dénominateur » (map passée dans le désordre) tient encore.
  assert.equal(showMeasUnits(TAG([{ sym: 's', exp: -2 }, { sym: 'kg', exp: 1 }, { sym: 'm', exp: 1 }])), 'kg·m·s⁻²');
});
