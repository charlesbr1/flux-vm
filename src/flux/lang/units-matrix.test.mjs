// src/flux/lang/units-matrix.test.mjs — A14 `meas[u]` : la batterie MATRICE / PROPERTY /
// STRESS (l'énumération §4.6.4 de l'axe meas poussée à l'exhaustif — fondation racine).
//
//   (1) la MATRICE d'algèbre ÉPINGLÉE : 14 kinds représentatifs × {+,−,×,÷} — chaque
//       cellule auditée contre le ledger units §7 puis GELÉE (toute dérive = diff lisible) ;
//   (2) le PROPERTY-TEST à ORACLE INDÉPENDANT : chaînes aléatoires (seedées) de ×/÷ sur des
//       quantités taggées — la sémantique de VALEUR des folds (rationnels exacts ratL/ratR +
//       forme fusionnée) doit égaler EXACTEMENT (BigRat, zéro f64) la quantité canonique
//       recomposée par un modèle indépendant (per-symbole factor^exp — pas measCompose) ;
//   (3) la matrice de conversion PAIRWISE du catalogue : chaque paire même-famille,
//       aller-retour composé = identité rationnelle exacte ;
//   (4) la matrice d'ÉCHAPPEMENT du pending Σλ∉{0,1} : chaque contexte de consommation ;
//   (5) stress : defs profonds par-site, données hostiles byte-identiques, fuzz de
//       parseUnitMap (totalité — jamais un throw).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { optimizeDag } from './opt.ts';
import { compileDagWasm } from './wasm.ts';
import {
  measNum, addClass, mulClass, divClass, cmpOrd, showKind,
  NUM, RATIO, LIT, QUANTITY, PRICE, DURATION, PERIOD, SIGNAL, DIR, DEPTH, osc,
} from './kinds.ts';
import {
  measCompose, measToUnit, measTagOf, measTagEq, showMeasTag, unitSymbol, parseUnitMap,
  UNIT_SYMBOL_NAMES, AFFINE_CTORS, isTimeFamily, EXP_OVERFLOW_TAG,
} from './units.ts';

// ── harnais partagé (conventions units.test) ────────────────────────────────

function analyze(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors:\n${src}`);
  return inferProgram(lowerProgram(src, tree));
}
function kindOf(res, name) {
  const line = res.summary.find((l) => l.startsWith(`${name}: `));
  return line ? line.slice(name.length + 2) : null;
}
const errs = (res) => res.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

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
function runBoth(src, data) {
  const dag = dagOf(src);
  const oracle = runDag(dag, data);
  assert.ok(oracle.ok);
  const c = compileDagWasm(dag, { capacity: data.close.length });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const cand = c.mod.run(data);
  assert.ok(cand.ok);
  const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
  for (let s = 0; s < oracle.sinks.length; s++) {
    for (let col = 0; col < oracle.sinks[s].columns.length; col++) {
      const A = u64(oracle.sinks[s].columns[col]), B = u64(cand.sinks[s].columns[col]);
      for (let i = 0; i < A.length; i++) assert.equal(A[i], B[i], `interp ≡ wasm : sink ${s} col ${col} barre ${i}`);
    }
  }
  return oracle;
}
const allEq = (col, v, from = 0) => { for (let i = from; i < col.length; i++) assert.equal(col[i], v, `barre ${i}`); };

// ── (0) LA MATRICE DE SUCRE (surface API EXHAUSTIVE, MÉCANIQUE — anti-drift) ──
// itère sur TOUT le catalogue : un symbole/constructeur/verbe ajouté plus tard sans test
// fait rougir CE bloc. « le sucre est-il testé ? » — oui, par construction.

test('units/sucre — CHAQUE constructeur linéaire unit.<sym> : infer meas[display] + valeur BRUTE (aucune normalisation, §3/§8 Q5)', () => {
  const linear = UNIT_SYMBOL_NAMES.filter((s) => { const d = unitSymbol(s); return !d.affine && !isTimeFamily(d.family); });
  assert.equal(linear.length, 29, 'les 29 constructeurs linéaires v1 (garde anti-drift du décompte)');
  for (const s of linear) {
    const disp = unitSymbol(s).display;
    // kind : meas[display] ; valeur : 7 exact (dans l'unité déclarée, JAMAIS canonicalisée)
    const r = analyze(`x = unit.${s}(7)\nplot meas.value(x)`);
    assert.deepEqual(errs(r), [], `unit.${s} infer : ${JSON.stringify(r.diagnostics)}`);
    assert.equal(kindOf(r, 'x'), `meas[${disp}]`, `unit.${s} → meas[${disp}]`);
    const o = runBoth(`plot meas.value(unit.${s}(7))`, mkData(4));
    allEq(o.sinks[0].columns[0], 7, 0); // valeur brute, byte-identique interp≡wasm (via runBoth)
  }
});

test('units/sucre — CHAQUE constructeur affine (les 6 duaux) : kind + bit corrects, tempKDelta/tempFDelta compris (jamais oubliés)', () => {
  assert.equal(Object.keys(AFFINE_CTORS).length, 6, 'les 6 constructeurs affines duaux');
  for (const [ctor, { sym, bit }] of Object.entries(AFFINE_CTORS)) {
    const disp = unitSymbol(sym).display;
    const r = analyze(`x = unit.${ctor}(5)\nplot close`);
    assert.deepEqual(errs(r), [], `unit.${ctor}`);
    assert.equal(kindOf(r, 'x'), `meas[${disp}·${bit}]`, `unit.${ctor} → meas[${disp}·${bit}]`);
  }
  // les 2 orphelins de la couverture (tempKDelta/tempFDelta) : valeur + conversion exactes
  const o = runBoth([
    'plot meas.value(unit.tempKDelta(10))',       // 10 (delta brut)
    'plot meas.valueIn(unit.tempKDelta(10), C)',   // 10 (K et C : pente 1)
    'plot meas.value(unit.tempFDelta(18))',        // 18
    'plot meas.valueIn(unit.tempFDelta(18), C)',    // 10 (pente 5/9)
    'plot meas.valueIn(unit.tempKDelta(10), F)',    // 18 (pente 9/5)
  ].join('\n'), mkData(4));
  allEq(o.sinks[0].columns[0], 10); allEq(o.sinks[1].columns[0], 10);
  allEq(o.sinks[2].columns[0], 18); allEq(o.sinks[3].columns[0], 10);
  allEq(o.sinks[4].columns[0], 18);
});

test('units/sucre — les VERBES : toUnit bare + UFCS (.toUnit), meas.value/valueIn, sur points ET deltas', () => {
  // UFCS `.toUnit` ≡ toUnit bare (valeur identique) — le sucre C-style §4.6
  const o = runBoth([
    'plot toUnit(unit.km(3), m)',        // bare → 3000
    'plot unit.km(3).toUnit(m)',          // UFCS → 3000 (même valeur)
    'plot meas.valueIn(unit.tempC(20).toUnit(F), F)', // UFCS sur un POINT → 68 °F
    'plot meas.value(unit.m(5).toUnit(cm))', // UFCS chaîné → 500 cm
  ].join('\n'), mkData(4));
  allEq(o.sinks[0].columns[0], 3000); allEq(o.sinks[1].columns[0], 3000);
  allEq(o.sinks[2].columns[0], 68); allEq(o.sinks[3].columns[0], 500);
  // UFCS préserve le kind point (pas seulement la valeur)
  assert.equal(kindOf(analyze('x = unit.tempC(20).toUnit(F)\nplot close'), 'x'), 'meas[°F·point]');
});

test('units/sucre — l’entrée unit: EXHAUSTIVE : bare-affine→point, ·point redondant, ·delta, chaque famille affine', () => {
  // pour CHAQUE symbole affine : bare = point, ·point = point (redondant), ·delta = delta
  for (const sym of UNIT_SYMBOL_NAMES.filter((s) => unitSymbol(s).affine)) {
    const disp = unitSymbol(sym).display;
    const bare = analyze(`x = input(5, unit:"${sym}")\nplot close`);
    assert.deepEqual(errs(bare), [], `unit:"${sym}" bare`);
    assert.equal(kindOf(bare, 'x'), `meas[${disp}·point]`, `unit:"${sym}" bare → point`);
    const redund = analyze(`x = input(5, unit:"${sym}·point")\nplot close`);
    assert.equal(kindOf(redund, 'x'), `meas[${disp}·point]`, `unit:"${sym}·point" ≡ bare`);
    const delta = analyze(`x = input(5, unit:"${sym}·delta")\nplot close`);
    assert.equal(kindOf(delta, 'x'), `meas[${disp}·delta]`, `unit:"${sym}·delta"`);
    // l'alias d'affichage marche aussi (°C, °F)
    if (disp !== sym) {
      assert.equal(kindOf(analyze(`x = input(5, unit:"${disp}")\nplot close`), 'x'), `meas[${disp}·point]`, `alias unit:"${disp}"`);
    }
  }
});

test('units/sucre — jointures de branches (if/ternary/nz/scan) avec mesures : ⊔ par-axe, lit adopte, carve-out point', () => {
  // if/ternary : même-tag préservé, tags ≠ élargissent vers num, lit adopte, point⊔ = carve-out
  assert.equal(kindOf(analyze('x = close > open ? unit.m(1) : unit.m(2)\nplot close'), 'x'), 'meas[m]', 'if même-tag');
  assert.equal(kindOf(analyze('x = close > open ? unit.m(1) : unit.km(2)\nplot close'), 'x'), 'num', 'if tags ≠ → num');
  assert.equal(kindOf(analyze('x = close > open ? unit.m(1) : 5\nplot close'), 'x'), 'meas[m]', 'if meas + lit → lit adopte');
  assert.deepEqual(errs(analyze('x = close > open ? unit.tempC(1) : unit.tempF(2)\nplot close')), ['ErrDim'], 'if point ⊔ point ≠ → carve-out');
  assert.deepEqual(errs(analyze('x = close > open ? unit.tempC(1) : (close / open)\nplot close')), ['ErrDim'], 'if point ⊔ num nu → carve-out');
  // nz (A8 na-remedy) : même join
  assert.equal(kindOf(analyze('x = nz(unit.m(1), unit.m(2))\nplot close'), 'x'), 'meas[m]', 'nz même-tag');
  assert.equal(kindOf(analyze('x = nz(unit.m(1), unit.km(2))\nplot close'), 'x'), 'num', 'nz tags ≠');
  assert.equal(kindOf(analyze('x = nz(unit.m(1), 0)\nplot close'), 'x'), 'meas[m]', 'nz meas + lit');
  // scan : le seed ⊔ le pas (une accumulation de mesures)
  assert.equal(kindOf(analyze('x = scan(unit.m(0), (s) -> s + unit.m(1))\nplot close'), 'x'), 'meas[m]', 'scan meas accumulé');
  // et la VALEUR d'une branche joint byte-identique (nz même-tag preserve la valeur brute)
  const o = runBoth('plot meas.value(nz(unit.m(close / open), unit.m(open / close)))', mkData(8));
  assert.ok(Number.isFinite(o.sinks[0].columns[0][0]));
});

test('units/sucre — comparaisons EXHAUSTIVES : gate d’identité (map ET bit), lit adopte l’échelle', () => {
  for (const op of ['<', '>', '<=', '>=', '==', '!=']) {
    assert.equal(kindOf(analyze(`x = unit.m(1) ${op} unit.m(2)\nplot close`), 'x'), 'signal', `${op} même-tag → signal`);
    assert.deepEqual(errs(analyze(`x = unit.m(1) ${op} unit.km(2)\nplot close`)), ['ErrDim'], `${op} tags ≠ → ErrDim`);
    assert.equal(kindOf(analyze(`x = unit.m(1) ${op} 3\nplot close`), 'x'), 'signal', `${op} vs lit → lit adopte`);
    assert.deepEqual(errs(analyze(`x = unit.m(1) ${op} (close / open)\nplot close`)), ['ErrDim'], `${op} vs num nu → ErrDim`);
  }
  // le bit gate les comparaisons aussi (point ≠ delta même échelle)
  assert.deepEqual(errs(analyze('x = unit.tempC(1) < unit.tempCDelta(2)\nplot close')), ['ErrDim'], 'point vs delta → ErrDim');
  assert.equal(kindOf(analyze('x = unit.tempCDelta(1) < unit.tempCDelta(2)\nplot close'), 'x'), 'signal', 'delta vs delta même échelle → signal');
});

test('units/sucre — fmt.meas : STRING, admis sur point/delta/linéaire/composite, refuse un nu', () => {
  for (const m of ['unit.m(5)', 'unit.tempC(20)', 'unit.tempCDelta(5)', 'unit.m(2) * unit.m(3)']) {
    const r = analyze(`s = fmt.meas(${m})\nplot close`);
    assert.deepEqual(errs(r), [], `fmt.meas(${m})`);
    assert.equal(kindOf(r, 's'), 'string');
  }
  assert.deepEqual(errs(analyze('s = fmt.meas(close / open)\nplot close')), ['ErrArg'], 'fmt.meas sur un nu');
});

test('units/sucre — les récepteurs unit/meas/toUnit sont UN-SHADOWABLES (le sucre survit à un bind homonyme)', () => {
  // un bind utilisateur homonyme ne casse JAMAIS le sucre (intercepté comme namespace AVANT
  // le lookup env — le précédent math/stat) : robustesse structurelle de l'API
  assert.equal(kindOf(analyze('unit = 5\nx = unit.m(3)\nplot close'), 'x'), 'meas[m]', 'unit shadow inoffensif');
  assert.equal(kindOf(analyze('meas = 5\nx = meas.value(unit.m(3))\nplot close'), 'x'), 'num', 'meas shadow inoffensif');
  assert.equal(kindOf(analyze('toUnit = 5\nx = toUnit(unit.m(3), km)\nplot close'), 'x'), 'meas[km]', 'toUnit shadow inoffensif');
  // et un record avec un champ homonyme d'un symbole reste une projection normale
  assert.equal(kindOf(analyze('r = { m: close }\nx = r.m\nplot close'), 'x'), 'price', 'record.m ≠ unit.m');
});

// ── (1) LA MATRICE D'ALGÈBRE ÉPINGLÉE (auditée cellule par cellule, §7) ─────

const MK = {
  num: NUM, lit: LIT, ratio: RATIO, qty: QUANTITY, price: PRICE, dur: DURATION, per: PERIOD,
  m: measNum(measTagOf('m')), km: measNum(measTagOf('km')), m2: measNum({ units: [{ sym: 'm', exp: 2 }] }),
  Cpt: measNum(measTagOf('C', 'point')), Cdl: measNum(measTagOf('C', 'delta')),
  Fpt: measNum(measTagOf('F', 'point')), Kpt: measNum(measTagOf('K', 'point')),
};
const MNAMES = Object.keys(MK);

// La table gelée. Lecture d'audit (ledger §7) : lit ADOPTE partout (le `−` mappe les affines
// en DELTA — l'exception lit−point comprise) ; quantity op meas = ⊤ (arête NON énumérée §2 ⇒
// défaut-⊤ §3.2.0 — l'absorption ne blanchit jamais un tag) ; le mur mixte est symétrique
// (price/per × meas = ⊤) ; la duration MACHINE compose ({s:1}) ; les POINTS n'entrent en
// ×/÷ que par lit (λ) ou le K offset-0 (K-linéaire → re-entry delta) ; cancellation → ratio.
const PINNED = {
  '+': [
    'num|num|num|num|quantity|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'lit|num|lit|ratio|quantity|price|duration|period|meas[m]|meas[km]|meas[m²]|meas[°C·point]|meas[°C·delta]|meas[°F·point]|meas[K·point]',
    'ratio|num|ratio|ratio|quantity|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'qty|quantity|quantity|quantity|quantity|quantity|quantity|quantity|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'price|⊤|price|⊤|quantity|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'dur|⊤|duration|⊤|quantity|⊤|duration|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'per|⊤|period|⊤|quantity|⊤|⊤|period|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'm|⊤|meas[m]|⊤|⊤|⊤|⊤|⊤|meas[m]|⊤|⊤|⊤|⊤|⊤|⊤',
    'km|⊤|meas[km]|⊤|⊤|⊤|⊤|⊤|⊤|meas[km]|⊤|⊤|⊤|⊤|⊤',
    'm2|⊤|meas[m²]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|meas[m²]|⊤|⊤|⊤|⊤',
    'Cpt|⊤|meas[°C·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|meas[°C·point]|⊤|⊤',
    'Cdl|⊤|meas[°C·delta]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|meas[°C·point]|meas[°C·delta]|⊤|⊤',
    'Fpt|⊤|meas[°F·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'Kpt|⊤|meas[K·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
  ],
  '-': [
    'num|num|num|num|quantity|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'lit|num|lit|ratio|quantity|price|duration|period|meas[m]|meas[km]|meas[m²]|meas[°C·delta]|meas[°C·delta]|meas[°F·delta]|meas[K·delta]',
    'ratio|num|ratio|ratio|quantity|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'qty|quantity|quantity|quantity|quantity|quantity|quantity|quantity|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'price|⊤|price|⊤|quantity|level|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'dur|⊤|duration|⊤|quantity|⊤|duration|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'per|⊤|period|⊤|quantity|⊤|⊤|period|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'm|⊤|meas[m]|⊤|⊤|⊤|⊤|⊤|meas[m]|⊤|⊤|⊤|⊤|⊤|⊤',
    'km|⊤|meas[km]|⊤|⊤|⊤|⊤|⊤|⊤|meas[km]|⊤|⊤|⊤|⊤|⊤',
    'm2|⊤|meas[m²]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|meas[m²]|⊤|⊤|⊤|⊤',
    'Cpt|⊤|meas[°C·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|meas[°C·delta]|meas[°C·point]|⊤|⊤',
    'Cdl|⊤|meas[°C·delta]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|meas[°C·delta]|⊤|⊤',
    'Fpt|⊤|meas[°F·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|meas[°F·delta]|⊤',
    'Kpt|⊤|meas[K·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|meas[K·delta]',
  ],
  '*': [
    'num|num|num|num|quantity|price|duration|period|meas[m]|meas[km]|meas[m²]|⊤|meas[°C·delta]|⊤|meas[K·delta]',
    'lit|num|lit|ratio|quantity|price|duration|period|meas[m]|meas[km]|meas[m²]|meas[°C·point]|meas[°C·delta]|meas[°F·point]|meas[K·delta]',
    // ratio×ratio → num : arête de rôle ×-P⁰ CONTRESIGNÉE (compute §6 L360/§9, S10a SEALED — un produit de sans-dim est un nombre)
      'ratio|num|ratio|num|quantity|price|duration|period|meas[m]|meas[km]|meas[m²]|⊤|meas[°C·delta]|⊤|meas[K·delta]',
    'qty|quantity|quantity|quantity|quantity|quantity|quantity|quantity|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'price|price|price|price|quantity|dim[P^2]|dim[P·T]|dim[P·T]|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'dur|duration|duration|duration|quantity|dim[P·T]|dim[T^2]|dim[T^2]|meas[m·s]|meas[km·s]|meas[m²·s]|⊤|meas[°C·s]|⊤|meas[K·s]',
    'per|period|period|period|quantity|dim[P·T]|dim[T^2]|dim[T^2]|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'm|meas[m]|meas[m]|meas[m]|⊤|⊤|meas[m·s]|⊤|meas[m²]|meas[m²]|meas[m³]|⊤|meas[°C·m]|⊤|meas[K·m]',
    'km|meas[km]|meas[km]|meas[km]|⊤|⊤|meas[km·s]|⊤|meas[m²]|meas[km²]|meas[m³]|⊤|meas[°C·km]|⊤|meas[K·km]',
    'm2|meas[m²]|meas[m²]|meas[m²]|⊤|⊤|meas[m²·s]|⊤|meas[m³]|meas[m³]|meas[m⁴]|⊤|meas[°C·m²]|⊤|meas[K·m²]',
    'Cpt|⊤|meas[°C·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'Cdl|meas[°C·delta]|meas[°C·delta]|meas[°C·delta]|⊤|⊤|meas[°C·s]|⊤|meas[°C·m]|meas[°C·km]|meas[°C·m²]|⊤|meas[°C²]|⊤|meas[K²]',
    'Fpt|⊤|meas[°F·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'Kpt|meas[K·delta]|meas[K·delta]|meas[K·delta]|⊤|⊤|meas[K·s]|⊤|meas[K·m]|meas[K·km]|meas[K·m²]|⊤|meas[K²]|⊤|meas[K²]',
  ],
  '/': [
    'num|ratio|num|ratio|quantity|dim[P^-1]|dim[T^-1]|dim[T^-1]|meas[m⁻¹]|meas[km⁻¹]|meas[m⁻²]|⊤|meas[°C⁻¹]|⊤|meas[K⁻¹]',
    'lit|num|lit|ratio|num|dim[P^-1]|dim[T^-1]|dim[T^-1]|meas[m⁻¹]|meas[km⁻¹]|meas[m⁻²]|⊤|meas[°C⁻¹]|⊤|meas[K⁻¹]',
    'ratio|ratio|ratio|ratio|quantity|dim[P^-1]|dim[T^-1]|dim[T^-1]|meas[m⁻¹]|meas[km⁻¹]|meas[m⁻²]|⊤|meas[°C⁻¹]|⊤|meas[K⁻¹]',
    'qty|quantity|quantity|quantity|quantity|quantity|quantity|quantity|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'price|price|price|price|quantity|ratio|dim[P·T^-1]|dim[P·T^-1]|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'dur|duration|duration|duration|quantity|dim[P^-1·T]|ratio|ratio|meas[s·m⁻¹]|meas[s·km⁻¹]|meas[s·m⁻²]|⊤|meas[s·°C⁻¹]|⊤|meas[s·K⁻¹]',
    'per|period|period|period|quantity|dim[P^-1·T]|ratio|ratio|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'm|meas[m]|meas[m]|meas[m]|⊤|⊤|meas[m·s⁻¹]|⊤|ratio|ratio|meas[m⁻¹]|⊤|meas[m·°C⁻¹]|⊤|meas[m·K⁻¹]',
    'km|meas[km]|meas[km]|meas[km]|⊤|⊤|meas[km·s⁻¹]|⊤|ratio|ratio|meas[m⁻¹]|⊤|meas[km·°C⁻¹]|⊤|meas[km·K⁻¹]',
    'm2|meas[m²]|meas[m²]|meas[m²]|⊤|⊤|meas[m²·s⁻¹]|⊤|meas[m]|meas[m]|ratio|⊤|meas[m²·°C⁻¹]|⊤|meas[m²·K⁻¹]',
    'Cpt|⊤|meas[°C·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'Cdl|meas[°C·delta]|meas[°C·delta]|meas[°C·delta]|⊤|⊤|meas[°C·s⁻¹]|⊤|meas[°C·m⁻¹]|meas[°C·km⁻¹]|meas[°C·m⁻²]|⊤|ratio|⊤|ratio',
    'Fpt|⊤|meas[°F·point]|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤|⊤',
    'Kpt|meas[K·delta]|meas[K·delta]|meas[K·delta]|⊤|⊤|meas[K·s⁻¹]|⊤|meas[K·m⁻¹]|meas[K·km⁻¹]|meas[K·m⁻²]|⊤|ratio|⊤|ratio',
  ],
};

test('units/matrice — l’algèbre 14×14 × {+,−,×,÷} ÉPINGLÉE (l’énumération §4.6.4 de l’axe meas)', () => {
  const OPS = { '+': (a, b) => addClass('+', a, b), '-': (a, b) => addClass('-', a, b), '*': mulClass, '/': divClass };
  const opnd = (k) => ({ kind: k });
  for (const [sym, f] of Object.entries(OPS)) {
    const got = MNAMES.map((a) => a + '|' + MNAMES.map((b) => showKind(f(opnd(MK[a]), opnd(MK[b])))).join('|'));
    assert.deepEqual(got, PINNED[sym], `matrice ${sym} — toute dérive d'une cellule est un changement d'algèbre à re-contresigner`);
  }
});

test('units/matrice — l’axe meas × les kinds d’ÉPINE sans-dim (osc/depth ride-through, signal/dir hors-arithmétique)', () => {
  const m = measNum(measTagOf('m')), mInv = measNum({ units: [{ sym: 'm', exp: -1 }] });
  const op = (k) => ({ kind: k });
  // osc/depth = co-opérandes DIMENSIONLESS (le design nomme « ratio/osc/bare num/lit ») :
  // ride-through en ×/÷, ⊤ en ± (pas une mesure), ⊤ en comparaison (pas le même axe)
  for (const [nm, k] of [['osc(0,100)', osc(0, 100)], ['osc(-∞,∞)', osc(-Infinity, Infinity)], ['depth', DEPTH]]) {
    assert.ok(measTagEq(mulClass(op(m), op(k)).meas, measTagOf('m')), `m × ${nm} → meas[m] (dimensionless ride)`);
    assert.ok(measTagEq(divClass(op(m), op(k)).meas, measTagOf('m')), `m ÷ ${nm} → meas[m]`);
    assert.ok(measTagEq(divClass(op(k), op(m)).meas, mInv.meas), `${nm} ÷ m → meas[m⁻¹]`);
    assert.equal(showKind(addClass('+', op(m), op(k))), '⊤', `m + ${nm} → ⊤ (pas une mesure)`);
    assert.equal(showKind(cmpOrd(m, k)), '⊤', `m < ${nm} → ⊤ (axes ≠)`);
  }
  // signal/dir = catégoriels-discrets : ⊤ en TOUTE arithmétique (même sans meas)
  for (const [nm, k] of [['signal', SIGNAL], ['dir', DIR]]) {
    for (const [ol, f] of [['+', (a, b) => addClass('+', a, b)], ['×', mulClass], ['÷', divClass]]) {
      assert.equal(showKind(f(op(m), op(k))), '⊤', `m ${ol} ${nm} → ⊤ (catégoriel-discret)`);
    }
  }
});

// ── (2) PROPERTY : les folds ≡ l'oracle canonique indépendant (BigRat exact) ──

// BigRat minimal indépendant (jamais units.ts — c'est L'ORACLE)
const bgcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) { const t = a % b; a = b; b = t; } return a; };
const R = (n, d = 1n) => { const s = d < 0n ? -1n : 1n; const g = bgcd(n, d) || 1n; return { n: (s * n) / g, d: (s * d) / g }; };
const rMul = (x, y) => R(x.n * y.n, x.d * y.d);
const rDiv = (x, y) => R(x.n * y.d, x.d * y.n);
const rPow = (x, e) => { let a = R(1n); const b = e < 0 ? rDiv(R(1n), x) : x; for (let i = 0; i < Math.abs(e); i++) a = rMul(a, b); return a; };
const rEq = (x, y) => x.n === y.n && x.d === y.d;

/** oracle : quantité (valeur BigRat, tag) → sa forme PLEINEMENT canonique indépendante —
 * valeur × Π factor(sym)^exp, map réduite à Σ famille^(exp·power). */
function canonicalOf(val, tag) {
  let v = val;
  const map = new Map();
  for (const u of tag?.units ?? []) {
    const def = unitSymbol(u.sym);
    v = rMul(v, rPow(def.factor, u.exp));
    const fam = def.family;
    map.set(fam, (map.get(fam) ?? 0) + u.exp * def.power);
  }
  for (const [f, e] of map) if (e === 0) map.delete(f);
  return { v, map };
}
const mapsEq = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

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

test('units/property — 400 compositions aléatoires seedées : tag + folds ≡ l’oracle canonique EXACT (zéro f64)', () => {
  // symboles LINÉAIRES bit-dégénérés + deltas affines (les points n'entrent pas en ×/÷ —
  // leur dispatch est testé à part) ; exposants ±1/±2 par tirage
  const SYMS = ['m', 'km', 'mi', 'cm', 'L', 'mL', 'ha', 'g', 'kg', 'lb', 'B', 'KiB', 'MB', 'px', 's', 'min', 'h'];
  const rnd = mulberry(0xa14a14);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
  for (let iter = 0; iter < 400; iter++) {
    // opérande = 1 à 2 symboles, exposants ∈ {−2,−1,1,2} — maps DÉCLARABLES (une map réelle
    // n'a jamais 2 symboles d'une même famille : on filtre comme la composition le garantit)
    const mkTag = () => {
      const n = 1 + Math.floor(rnd() * 2);
      const used = new Set();
      const units = [];
      for (let i = 0; i < n; i++) {
        const s = pick(SYMS);
        const fam = unitSymbol(s).family;
        if (used.has(fam)) continue;
        used.add(fam);
        const exp = pick([-2, -1, 1, 2]);
        units.push({ sym: s, exp });
      }
      units.sort((x, y) => (x.sym < y.sym ? -1 : 1));
      return units.length ? { units } : null;
    };
    const a = mkTag(), b = mkTag();
    const invert = rnd() < 0.5;
    const va = R(BigInt(1 + Math.floor(rnd() * 999)), BigInt(1 + Math.floor(rnd() * 99)));
    const vb = R(BigInt(1 + Math.floor(rnd() * 999)), BigInt(1 + Math.floor(rnd() * 99)));
    const comp = measCompose(a, b, invert);
    // le co-opérande à map vide RIDE (tag inchangé) — l'oracle canonique ne s'applique qu'à
    // une vraie composition (les deux maps non-vides) OU à la cancellation observée
    const label = `#${iter} ${JSON.stringify(a)} ${invert ? '÷' : '×'} ${JSON.stringify(b)}`;
    // valeur résultat par les folds EXACTS : (va·ratL) op (vb·ratR)
    const fa = rMul(va, comp.ratL), fb = rMul(vb, comp.ratR);
    const got = invert ? rDiv(fa, fb) : rMul(fa, fb);
    // oracle : composer les canoniques indépendamment
    const ca = canonicalOf(va, a), cb = canonicalOf(vb, b);
    const wantV = invert ? rDiv(ca.v, cb.v) : rMul(ca.v, cb.v);
    const wantMap = new Map(ca.map);
    for (const [f, e] of cb.map) {
      const ne = (wantMap.get(f) ?? 0) + (invert ? -e : e);
      if (ne === 0) wantMap.delete(f); else wantMap.set(f, ne);
    }
    // 1. la MAP du tag résultat, réduite au canonique, ≡ l'oracle
    const gotCanon = canonicalOf(got, comp.tag);
    assert.ok(mapsEq(gotCanon.map, wantMap), `${label} : map ${JSON.stringify([...gotCanon.map])} ≠ oracle ${JSON.stringify([...wantMap])}`);
    // 2. la VALEUR canonique du résultat ≡ l'oracle (les folds sont exacts) — c'est LA
    //    propriété : « convertir puis composer ≡ composer via les folds puis canoniser »
    assert.ok(rEq(gotCanon.v, wantV), `${label} : valeur ${gotCanon.v.n}/${gotCanon.v.d} ≠ oracle ${wantV.n}/${wantV.d}`);
  }
});

test('units/property — toUnit pairwise : CHAQUE paire même-famille, aller-retour = identité rationnelle', () => {
  const val = R(37n, 1n);
  for (const s1 of UNIT_SYMBOL_NAMES) {
    for (const s2 of UNIT_SYMBOL_NAMES) {
      const d1 = unitSymbol(s1), d2 = unitSymbol(s2);
      if (d1.family !== d2.family) {
        assert.equal(measToUnit(measTagOf(s1), s2), 'cross', `${s1}→${s2} cross-famille`);
        continue;
      }
      if (d1.affine || d2.affine) continue; // la dualité affine par le bit est testée à part
      const k = (1 * d1.power) / d2.power;
      if (!Number.isInteger(k)) {
        assert.equal(measToUnit(measTagOf(s1), s2), 'frac', `${s1}→${s2} fractionnaire`);
        continue;
      }
      const r12 = measToUnit(measTagOf(s1), s2);
      assert.ok(r12 !== 'cross' && r12 !== 'frac' && r12 !== 'overflow', `${s1}→${s2}`);
      const r21 = measToUnit(r12.tag, s1);
      assert.ok(r21 !== 'cross' && r21 !== 'frac' && r21 !== 'overflow', `${s2}→${s1}`);
      // aller-retour : v ×(n12/d12) ×(n21/d21) = v EXACTEMENT (rationnels)
      const once = rMul(val, R(BigInt(r12.fold.n), BigInt(r12.fold.d)));
      const back = rMul(once, R(BigInt(r21.fold.n), BigInt(r21.fold.d)));
      assert.ok(rEq(back, val), `${s1}→${s2}→${s1} : ${back.n}/${back.d} ≠ 37`);
      // cohérence oracle : v en s1 canonisé ≡ (v converti en s2) canonisé
      const c1 = canonicalOf(val, measTagOf(s1));
      const c2 = canonicalOf(once, r12.tag);
      assert.ok(rEq(c1.v, c2.v) && mapsEq(c1.map, c2.map), `${s1}→${s2} : canonique divergent`);
    }
  }
});

test('units/affine — matrice de conversion température : 3×3 points ET deltas, valeurs exactes épinglées', () => {
  // points : x_tgt = (x_src·n + a)/d — table d'or (0°C, 100°C, 300K, 32°F…)
  const P = (src, tgt, x) => {
    const r = measToUnit(measTagOf(src, 'point'), tgt);
    assert.ok(r !== 'cross' && r !== 'frac' && r !== 'overflow');
    assert.ok(r.tag.bit === 'point', 'point-preserving');
    return (x * r.fold.n + r.fold.a) / r.fold.d;
  };
  assert.equal(P('C', 'F', 0), 32);
  assert.equal(P('C', 'F', 100), 212);
  assert.equal(P('F', 'C', 32), 0);
  assert.equal(P('F', 'C', 212), 100);
  assert.equal(P('F', 'C', 77), 25); // LE golden anti-bruit (§3/§8 Q5)
  assert.equal(P('C', 'K', 0), 273.15);
  assert.equal(P('K', 'C', 0), -273.15);
  assert.equal(P('F', 'K', 32), 273.15);
  // NOTE : K→F(273.15) donnerait 31.99999999999993 — l'ENTRÉE 273.15 n'est pas dyadique
  // (5463/20), son arrondi f64 est amplifié ×180 par la carte : c'est le bruit de
  // représentation §8 Q5 que le design ASSUME (l'exactitude vaut pour les valeurs f64-
  // exactes authorées). On épingle un cas dyadiquement propre :
  assert.equal(P('K', 'F', 300), 80.33); // (300·180 − 45967)/100 = 8033/100
  assert.equal(P('C', 'C', 20), 20, 'identité');
  // deltas : la pente seule
  const D = (src, tgt, x) => {
    const r = measToUnit(measTagOf(src, 'delta'), tgt);
    assert.ok(r !== 'cross' && r !== 'frac' && r !== 'overflow');
    assert.ok(r.tag.bit === 'delta', 'delta-preserving');
    assert.equal(r.fold.a, 0, 'delta : aucun offset');
    return (x * r.fold.n) / r.fold.d;
  };
  assert.equal(D('C', 'F', 10), 18);
  assert.equal(D('F', 'C', 18), 10);
  assert.equal(D('C', 'K', 5), 5, 'slope 1');
  assert.equal(D('K', 'F', 5), 9);
});

test('units/matrice — A14-R3 : garde LONGUEUR de measScaleEq (court vs COMPOSITE) + garde CROSS-ÉCHELLE de la route affine ± (les 2 ex-survivantes de l’audit mutants, pins directionnels)', () => {
  // (a) M-LEN : sans la garde `a.units.length !== b.units.length` (units.ts measScaleEq), la
  // map COURTE triée est un PRÉFIXE de la longue → `every` sur a.units rend true : `m ± m·s⁻¹`
  // passerait (distance+vitesse silencieux) et l'ordre long±court CRASHERAIT (b.units[i]
  // undefined). Chaque route consommatrice gate ici : ± (addClass), cmp (measTagEq), %, clamp.
  const speed = 'sp = unit.m(3) / (time - time[1])\n'; // meas[m·s⁻¹] (jambe temps §5, facteur 1)
  for (const expr of [
    'unit.m(5) + sp', 'sp + unit.m(5)', 'unit.m(5) - sp', 'sp - unit.m(5)',
    'unit.m(5) < sp', 'sp < unit.m(5)', 'unit.m(5) == sp',
    'unit.m(5) % sp', 'sp % unit.m(5)',
  ]) {
    assert.deepEqual(errs(analyze(`${speed}x = ${expr}\nplot close`)), ['ErrDim'], `${expr} → ErrDim (les 2 ordres)`);
  }
  assert.deepEqual(errs(analyze('k2 = unit.kg(2) * unit.m(3)\nx = unit.kg(5) + k2\nplot close')), ['ErrDim'], 'kg + kg·m → ErrDim');
  assert.deepEqual(errs(analyze(`${speed}x = clamp(unit.m(5), sp, sp)\nplot close`)), ['ErrDim'], 'clamp bornes composites → ErrDim');
  // témoin LÉGAL directionnel (un mutant SUR-STRICT rougit ici) : composite ± composite MÊME map
  const okc = analyze(`${speed}sp2 = unit.m(7) / (time - time[1])\nx = sp + sp2\nplot close`);
  assert.deepEqual(errs(okc), [], 'composite ± composite même map → légal');
  assert.equal(kindOf(okc, 'x'), 'meas[m·s⁻¹]');

  // (b) M-XSCALE : sans le `measScaleEq(mfA.scale, mfB.scale)` de la route affine ± (infer),
  // un ± CROSS-ÉCHELLE landant sur Σλ∈{0,1} serait combiné en λ par le retour PRÉCOCE de la
  // route (AVANT le backstop addClass) → accepté avec une VALEUR FAUSSE (lectures brutes sans
  // conversion de pente). Le seul pin cross-échelle pré-R3 (tempC + tempF) landait sur Σλ=2 →
  // capté par le durcissement pending MÊME muté : il n'épinglait PAS cette garde.
  for (const [expr, why] of [
    ['unit.tempC(20) + unit.tempFDelta(10)', 'point + delta cross-échelle (Σλ=1)'],
    ['unit.tempC(20) - unit.tempF(50)', 'point − point cross-échelle (Σλ=0)'],
    ['unit.tempCDelta(5) + unit.tempFDelta(9)', 'delta + delta cross-échelle (Σλ=0)'],
    ['unit.tempC(20) + unit.tempKDelta(3)', 'K vs °C : même PENTE, échelles ≠ (Σλ=1) — un check pente-seule accepterait'],
  ]) {
    assert.deepEqual(errs(analyze(`x = ${expr}\nplot close`)), ['ErrDim'], `${why} → ErrDim`);
  }
  // témoins LÉGAUX directionnels : même échelle, mêmes Σλ — le mutant SUR-STRICT rougit ici
  const okp = analyze('x = unit.tempC(20) + unit.tempCDelta(5)\nplot close');
  assert.deepEqual(errs(okp), [], 'point + delta MÊME échelle → légal');
  assert.equal(kindOf(okp, 'x'), 'meas[°C·point]');
  const okd = analyze('x = unit.tempCDelta(5) + unit.tempCDelta(9)\nplot close');
  assert.deepEqual(errs(okd), [], 'delta + delta même échelle → légal');
  assert.equal(kindOf(okd, 'x'), 'meas[°C·delta]');

  // (c) A14-R3 3ᵉ finding (LOW) : « meas[°C·point] ≤ num = [ErrDim] » (spec §2 [CallPoly], code
  // PINNÉ par le texte scellé) — la route checkAgainst (assert … at, demande [barindex, num]) ;
  // la route applySig (rgb) est pinnée dans units.test. Le DELTA garde le WARN ≤lossy (paire
  // directionnelle : un helper élargi au delta rougit le rang WarnLossy).
  const rpc = analyze('assert close > open at unit.tempC(20)\nplot close');
  assert.deepEqual(errs(rpc), ['ErrDim'], 'point à une demande num nue (checkAgainst) → ErrDim');
  const rdc = analyze('assert close > open at unit.tempCDelta(5)\nplot close');
  assert.deepEqual(errs(rdc), [], 'delta à la même demande → admis');
  assert.deepEqual(rdc.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code), ['WarnLossy'], 'delta → WARN ≤lossy, jamais ErrDim');
  // anti-OVERBROAD : le point à une demande NON-num garde le rejet générique de l'appelant
  // (un ErrDim+valueIn y MENTIRAIT — valueIn ne fabrique pas un signal) ; borne l'exclusion
  // au num NU exactement comme la spec l'énonce
  const rms = analyze('mark unit.tempC(20)\nplot close');
  assert.deepEqual(errs(rms), ['ErrArg'], 'point à une demande signal → ErrArg générique, PAS ErrDim');
});

test('units/matrice — A14-R4 : le POINT différé par mulClass/divClass (contrat privé route-λ) refusé FRANC chez TOUS les consommateurs non-λ + la 4ᵉ route [Sub]/≤num (with)', () => {
  // (a) le contrat privé : lit×point (kinds :987) et point÷lit (:1093) rendent le POINT tel
  // quel pour la SEULE route [Affine] Σλ de combineBinary — mat.*/fin.*/econ.* consommaient
  // le kind BRUT : mat.scale([[2]], tempC(10)) typait vec(meas[°C·point]) que tempC(10)×2
  // refuse, valeur émise au runtime (2×10=20 « °C·point » → 68 °F menteur) ; solve/lstsq via
  // ÷, blackScholes mentait call/put/vega/theta en °C·point. Wrappers stricts (TOP) + refus
  // véridique au site mat.
  const PTV = '[unit.tempC(10), unit.tempC(20)]';
  for (const [expr, why] of [
    ['mat.scale([[2.0,3.0],[4.0,5.0]], unit.tempC(10))', 'scale lit×point'],
    ['mat.scale([[unit.tempC(1),unit.tempC(2)],[unit.tempC(3),unit.tempC(4)]], 2)', 'scale point×lit'],
    [`mat.dotProd([3.0,4.0], ${PTV})`, 'dotProd'],
    [`mat.outer([3.0,4.0], ${PTV})`, 'outer'],
    [`mat.matVec([[1.0,0.0],[0.0,1.0]], ${PTV})`, 'matVec'],
    ['mat.matMul([[1.0]], [[unit.tempC(10)]])', 'matMul'],
    [`mat.solve([[1.0,0.0],[0.0,1.0]], ${PTV})`, 'solve (point ÷ lit)'],
    [`mat.lstsq([[1.0],[2.0]], ${PTV})`, 'lstsq (point ÷ lit)'],
    ['fin.pctChange(unit.tempC(20), 2)', 'pctChange divise par le niveau (§4 roc/returns)'],
    ['fin.blackScholes(unit.tempC(20), 2, 1.0, 0.05, 0.2)', 'blackScholes point-spot'],
    [`econ.laspeyres(${PTV}, [1.0,2.0], [3.0,4.0])`, 'econ p1 point'],
  ]) {
    assert.deepEqual(errs(analyze(`x = ${expr}\nplot close`)), ['ErrDim'], `${why} → ErrDim`);
  }
  // témoins directionnels : delta RIDE, K compose K·delta, linéaire compose — un wrapper
  // SUR-STRICT (toute mesure → ⊤) rougit ces rangs
  const w1 = analyze('x = mat.scale([[2.0,3.0],[4.0,5.0]], unit.tempCDelta(3))\nplot close');
  assert.deepEqual(errs(w1), []);
  assert.equal(kindOf(w1, 'x'), 'vec(vec(meas[°C·delta], 2), 2)');
  const w2 = analyze('x = mat.scale([[2.0,3.0],[4.0,5.0]], unit.tempK(300))\nplot close');
  assert.deepEqual(errs(w2), []);
  assert.equal(kindOf(w2, 'x'), 'vec(vec(meas[K·delta], 2), 2)');
  const w3 = analyze('x = mat.solve([[1.0,0.0],[0.0,1.0]], [unit.tempCDelta(1), unit.tempCDelta(2)])\nplot close');
  assert.deepEqual(errs(w3), [], 'solve delta → légal');
  const w4 = analyze('x = fin.pctChange(unit.m(5), unit.m(4))\nplot close');
  assert.deepEqual(errs(w4), [], 'pctChange m÷m sans-dim → légal');

  // (b) la 4ᵉ route [Sub]/≤num : `with` (le fix R3 n'en câblait que 3) — point → ErrDim +
  // valueIn, delta → WarnLossy (la paire directionnelle du helper, miroir des 3 routes R3)
  const NF = 'r = { f: math.log(close / open) }\n';
  const p4 = analyze(`${NF}x = r with { f: unit.tempC(20) }\nplot close`);
  assert.deepEqual(errs(p4), ['ErrDim'], 'with num ← point → ErrDim');
  assert.match(p4.diagnostics.find((d) => d.severity === 'error').message, /valueIn/);
  const d4 = analyze(`${NF}x = r with { f: unit.tempCDelta(5) }\nplot close`);
  assert.deepEqual(errs(d4), [], 'with num ← delta → admis');
  assert.deepEqual(d4.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code), ['WarnLossy'], 'delta → WARN ≤lossy');
});

test('units/matrice — A14-R6 : le strip meas→num aux sites ORDINAUX devient BRUYANT (§2 « never strips silently ») — admission R79-Z2 INCHANGÉE, hazard toUnit épinglé au runtime', () => {
  // Le hazard : un ordinal lit la valeur BRUTE — toUnit (value-preserving comme MESURE)
  // change la valeur lue, donc l'élément visé : v[cm(300)] = OOB/na là où
  // v[toUnit(cm(300),m)] = v[3]. Le WARN (miroir checkAgainst/applySig) nomme le piège ;
  // l'ADMISSION ne change PAS (prédicat leq-NUM exact, R79-Z2 souverain).
  const W = 'v = window(close, 8)\n';
  const warnsOf = (r) => r.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code);
  for (const [expr, why] of [
    [`${W}x = v[unit.m(3)]`, 'index READ'],
    [`${W}x = v.gather([unit.cm(1)])`, 'gather'],
    ['x = mat.at([[1.0,2.0],[3.0,4.0]], unit.m(0), 1)', 'mat.at'],
    ['x = decimal.div(1.50d, 2.5d, unit.tempCDelta(2))', 'dscale'],
  ]) {
    const r = analyze(`${expr}\nplot close`);
    assert.deepEqual(errs(r), [], `${why} : admission inchangée`);
    assert.deepEqual(warnsOf(r), ['WarnLossy'], `${why} : strip BRUYANT`);
    assert.match(r.diagnostics.find((d) => d.severity === 'warning').message, /valeur BRUTE/, why);
  }
  // témoins directionnels : un ordinal NU ne warne JAMAIS (le mutant élargi rougit ici) ;
  // le POINT gate toujours (ErrArg générique, R5) ; délai/litNat gardent leur ErrDim
  const c1 = analyze(`${W}x = v[3]\nplot close`);
  assert.deepEqual(errs(c1), []);
  assert.deepEqual(warnsOf(c1), [], 'ordinal lit : 0 warn');
  const c1b = analyze(`${W}i = math.round(close / open)\nx = v[i]\nplot close`);
  assert.deepEqual(errs(c1b), []);
  assert.deepEqual(warnsOf(c1b), [], 'ordinal num NON-lit (ratio arrondi) : 0 warn — le warn est MEAS-seul');
  assert.deepEqual(errs(analyze(`${W}x = v[unit.tempC(3)]\nplot close`)), ['ErrArg'], 'point → ErrArg générique');
  assert.deepEqual(errs(analyze('x = close[unit.m(1)]\nplot close')), ['ErrDim'], 'délai garde son gate toute-mesure');
  // le hazard AU RUNTIME (la raison d'être du warn) : deux programmes ≡-mesure lisent des
  // éléments DIFFÉRENTS — épinglé pour que le piège reste documenté par un test qui CALCULE
  const data = mkData(8);
  for (let i = 0; i < 8; i++) data.close[i] = i * 111;
  const oob = runBoth('v = window(close, 8)\nplot v[unit.cm(300)]', data);
  const cnv = runBoth('v = window(close, 8)\nplot v[toUnit(unit.cm(300), m)]', data);
  const last = (o) => o.sinks[0].columns[0][7];
  assert.ok(Number.isNaN(last(oob)), 'index brut 300 → hors-borne na');
  assert.equal(last(cnv), 333, 'index converti 3 → v[3] = 333');
});

test('units/matrice — A14-R7 : les positions ORDINALES des handlers CONTENEURS (deque.at + handles tree) rejoignent le miroir READ v[i] — point GATE, meas WARNE, nu silencieux', () => {
  // R6 avait clos la famille par le pattern leq-NUM + applySig — les handlers conteneurs
  // (dequeCall/treeCall) vérifient leurs args EUX-MÊMES et avaient été manqués : le POINT
  // y passait (violation de l'invariant R5 « le point gate à tout site num ») et le strip
  // meas était silencieux (deque.at(cm(200))=na vs at(toUnit(cm(200),m))=élément 2).
  const warnsOf = (r) => r.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code);
  const D = 'd = Deque.of([1.0,2.0,3.0,4.0])\n';
  const T = 't = Tree.node(1.0, Tree.node(2.0), Tree.node(3.0))\n';
  for (const [expr, why] of [
    [`${D}x = d.at(unit.m(2))`, 'deque.at'],
    [`${T}x = t.parent(unit.m(1))`, 'tree.parent'],
    [`${T}x = t.children(unit.m(1))`, 'tree.children'],
    [`${T}x = t.prune(unit.m(1))`, 'tree.prune'],
    [`${T}x = t.insertChild(unit.m(0), 9.0)`, 'tree.insertChild (handle)'],
  ]) {
    const r = analyze(`${expr}\nplot close`);
    assert.deepEqual(errs(r), [], `${why} : admission linéaire/delta inchangée`);
    assert.deepEqual(warnsOf(r), ['WarnLossy'], `${why} : strip BRUYANT`);
  }
  for (const [expr, why] of [
    [`${D}x = d.at(unit.tempC(2))`, 'deque.at point'],
    [`${T}x = t.parent(unit.tempC(1))`, 'tree.parent point'],
    [`${T}x = t.prune(unit.tempC(1))`, 'tree.prune point'],
  ]) {
    assert.deepEqual(errs(analyze(`${expr}\nplot close`)), ['ErrArg'], `${why} → gate ordinal (invariant R5 rétabli)`);
  }
  // témoins directionnels : ordinal nu (lit ET non-lit) silencieux — le mutant SUR-STRICT
  // (gater le lossy) ou SUR-LARGE (warner le nu) rougit ici
  const c1 = analyze(`${D}x = d.at(2)\nplot close`);
  assert.deepEqual(errs(c1), []);
  assert.deepEqual(warnsOf(c1), [], 'deque.at(lit) : 0 warn');
  const c2 = analyze(`${T}i = math.round(close / open)\nx = t.parent(i)\nplot close`);
  assert.deepEqual(errs(c2), []);
  assert.deepEqual(warnsOf(c2), [], 'tree.parent(num non-lit) : 0 warn');
  // le hazard runtime épinglé (la forme R6 exacte, surface deque)
  const data = mkData(4);
  const oob = runBoth('d = Deque.of([10.0,20.0,30.0,40.0])\nplot d.at(unit.cm(200))', data);
  const cnv = runBoth('d = Deque.of([10.0,20.0,30.0,40.0])\nplot d.at(toUnit(unit.cm(200), m))', data);
  const last = (o) => o.sinks[0].columns[0][3];
  assert.ok(Number.isNaN(last(oob)), 'index brut 200 → hors-borne na');
  assert.equal(last(cnv), 30, 'index converti 2 → élément 30');
});

test('units/matrice — A14-R8 : ordIdx (setAt/update) + count (topK) rejoignent le warn ordinal — la CLÔTURE de la classe (le mur pinné-dim ne couvre que les receveurs DIMENSIONNÉS)', () => {
  // R6 avait re-classé setAt/update « gatés par le mur famille-pinnée-dimensionnelle » sur
  // l'évidence d'un vec de PRICE — le mur fire sur la dim du RECEVEUR, pas sur l'indice :
  // sur un vec à élément SANS-dim (le cas courant : oscillateurs, fills), il est MUET et
  // l'indice/compteur meas strippait en silence. Miroir dscale posé aux 2 cases applySig.
  const warnsOf = (r) => r.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code);
  const V = 'v = vec.fill(5, 7.0)\n';
  for (const [expr, why] of [
    [`${V}x = v.setAt(unit.m(2), 999.0)`, 'setAt ordIdx'],
    [`${V}x = v.update(unit.m(2), (a) -> a)`, 'update ordIdx'],
    [`${V}x = v.topK((a) -> a, unit.m(2))`, 'topK count'],
  ]) {
    const r = analyze(`${expr}\nplot close`);
    assert.deepEqual(errs(r), [], `${why} : admission linéaire/delta inchangée (R79-Z2)`);
    assert.deepEqual(warnsOf(r), ['WarnLossy'], `${why} : strip BRUYANT`);
  }
  // le POINT gate déjà à ces cases (leq-NUM — l'invariant R5 tenait ICI) — pinné
  assert.deepEqual(errs(analyze(`${V}x = v.setAt(unit.tempC(2), 999.0)\nplot close`)), ['ErrArg'], 'setAt point → ErrArg');
  assert.deepEqual(errs(analyze(`${V}x = v.topK((a) -> a, unit.tempC(2))\nplot close`)), ['ErrArg'], 'topK point → ErrArg');
  // CONTRESEING owner R4 (2026-07-24) : le mur est exempté des rets PASS-THROUGH — le
  // receveur DIMENSIONNÉ rejoint la discipline ordinale UNIFORME (l'asymétrie que cette
  // rangée pinnait « comme telle » est DISSOUTE : plus de masquage par le mur, la classe
  // A14-R8 est close aux DEUX types de receveur).
  {
    const rDim = analyze('p = window(close, 5)\nx = p.setAt(unit.m(2), close)\nplot close');
    assert.deepEqual(errs(rDim), [], 'vec de price : plus de mur menteur — admission ordinale uniforme');
    assert.deepEqual(warnsOf(rDim), ['WarnLossy'], 'vec de price : le strip ordinal est BRUYANT (même loi que sans-dim)');
  }
  // témoins : lit et num non-lit → 0 warn
  const c1 = analyze(`${V}x = v.setAt(2, 9.0)\nplot close`);
  assert.deepEqual(errs(c1), []);
  assert.deepEqual(warnsOf(c1), [], 'ordIdx lit : 0 warn');
  const c2 = analyze(`${V}i = math.round(close / open)\nx = v.setAt(i, 9.0)\nplot close`);
  assert.deepEqual(errs(c2), []);
  assert.deepEqual(warnsOf(c2), [], 'ordIdx num non-lit : 0 warn');
  // le hazard runtime : la MUTATION vise un élément différent selon l'unité d'écriture
  const data = mkData(4);
  const hitA = runBoth('v = vec.fill(5, 7.0)\nw = v.setAt(unit.m(2), 999.0)\nplot w[2]', data);
  const hitB = runBoth('v = vec.fill(5, 7.0)\nw = v.setAt(toUnit(unit.m(2), cm), 999.0)\nplot w[2]', data);
  assert.equal(hitA.sinks[0].columns[0][3], 999, 'index brut 2 → élément 2 muté');
  assert.equal(hitB.sinks[0].columns[0][3], 7, 'index converti 200 → OOB no-op, élément 2 INTACT');
});

test('units/matrice — A14-R9 : les réducteurs/décompositions mat (trace/norm/lu/chol/qr/eigSym) gatent le POINT, fft gate TOUTE mesure, le slot scalaire de scale gèle les pendings', () => {
  // R4 avait clos les PRODUITS (wrappers stricts) — les verbes dont la sortie dérive d'une
  // ARITHMÉTIQUE d'éléments HORS addClass/wrappers rendaient m.el BRUT : mat.trace 2×2 de
  // °C sortait meas[°C·point] avec valueIn(F) = 41 au lieu de la vraie trace 73 (l'écart
  // (n−1)·offset — tag MENTEUR first-class en aval). fft strippait TOUTE mesure en num
  // silencieux (son test sans-dim `k==='num'` incluait les meas — les kinds meas SONT
  // k='num'). Le slot scalaire de scale laissait rider le pending Σλ (2×50 = 100 runtime).
  const PM = '[[unit.tempC(1.0),unit.tempC(2.0)],[unit.tempC(2.0),unit.tempC(4.0)]]';
  const DM = '[[unit.tempCDelta(1.0),unit.tempCDelta(2.0)],[unit.tempCDelta(2.0),unit.tempCDelta(4.0)]]';
  for (const [expr, why] of [
    [`mat.trace(${PM})`, 'trace 2×2 (Σ de R points = Σλ=R)'],
    [`mat.norm(${PM})`, 'norm (|point| = la classe abs, même 1×1)'],
    [`mat.lu(${PM})`, 'lu (u = combinaisons de lignes)'],
    [`mat.chol(${PM})`, 'chol'],
    [`mat.qr(${PM})`, 'qr (r = ±‖colonne‖)'],
    [`mat.eigSym(${PM}, 32)`, 'eigSym (values)'],
    ['mat.fft([unit.tempC(1.0), unit.tempC(2.0)])', 'fft point'],
    ['mat.fft([unit.m(1.0), unit.m(2.0)])', 'fft meas LINÉAIRE (strippait silencieux)'],
  ]) {
    assert.deepEqual(errs(analyze(`x = ${expr}\nplot close`)), ['ErrDim'], `${why} → ErrDim`);
  }
  // témoins directionnels COVARIANTS (le mutant élargi-au-delta rougit ici)
  const wt = analyze(`x = mat.trace(${DM})\nplot close`);
  assert.deepEqual(errs(wt), []);
  assert.equal(kindOf(wt, 'x'), 'meas[°C·delta]', 'trace(delta) covariant légal');
  assert.deepEqual(errs(analyze(`x = mat.lu(${DM})\nplot close`)), [], 'lu(delta) légal');
  assert.deepEqual(errs(analyze(`x = mat.eigSym(${DM}, 32)\nplot close`)), [], 'eigSym(delta) légal');
  const w1 = analyze('x = mat.trace([[unit.tempC(5.0)]])\nplot close');
  assert.deepEqual(errs(w1), [], 'trace 1×1 = identité');
  assert.equal(kindOf(w1, 'x'), 'meas[°C·point]', 'R=1 : point LÉGAL (Σλ=1)');
  const w2 = analyze('x = mat.trace([[unit.m(1.0),unit.m(2.0)],[unit.m(3.0),unit.m(4.0)]])\nplot close');
  assert.deepEqual(errs(w2), []);
  assert.equal(kindOf(w2, 'x'), 'meas[m]', 'trace(m) covariant légal');
  // le slot scalaire de scale : pending meas GELÉ frank ; pending px TAGGÉ gelé (miroir
  // vec-littéral R75) ; l'UNTAGGED garde son privilège R72 (quantity — scellé A9)
  assert.deepEqual(errs(analyze('x = mat.scale([[2.0]], (unit.tempC(20) + unit.tempC(30)))\nplot close')), ['ErrDim'], 'scale(pending Σλ=2 meas) → gelé');
  assert.deepEqual(errs(analyze('b = series("BTC")\nx = mat.scale([[2.0]], (b.high + b.low))\nplot close')), ['ErrDim'], 'scale(pending px TAGGÉ) → gelé');
  const wpx = analyze('x = mat.scale([[2.0]], (high + low))\nplot close');
  assert.deepEqual(errs(wpx), [], 'pending px UNTAGGED → privilège R72 (scellé A9)');
  assert.equal(kindOf(wpx, 'x'), 'vec(vec(quantity, 1), 1)');
});

test('units/matrice — A14-R10 : la famille SANS-DIM-GATÉE entière (dist/opt/fin/geom/layout + scène) exclut l\'axe meas — la leçon-fft R9 GÉNÉRALISÉE', () => {
  // Les classifieurs faits-main `k==='num'` de la famille calcul court-circuitaient
  // measMathHook : une MESURE (k='num'+meas) traversait la porte dont le rôle explicite
  // est de rejeter le dimensionné (témoin : dist.erf(close)=ErrDim depuis toujours). Deux
  // programmes ≡-mesure divergeaient au runtime (bisect [m1,m10]→1.414 vs [cm]→999.99 =
  // racine PERDUE) et le POINT passait (invariant R5). 10 classifieurs patchés `!k.meas`.
  for (const [expr, why] of [
    ['dist.erf(unit.m(0.5))', 'dist linéaire'],
    ['dist.erf(unit.tempC(20))', 'dist POINT (invariant R5)'],
    ['dist.normCdf(unit.m(1.0))', 'dist frère'],
    ['opt.bisect((v) -> v*v - 2.0, unit.m(1), unit.m(10), 40)', 'opt bornes'],
    ['opt.minScalar((v) -> (v - 3.0)*(v - 3.0), unit.tempC(0), unit.tempC(10), 40)', 'opt POINT'],
    ['geom.scale({x: 1.0, y: 2.0}, unit.m(3))', 'geom scalaire'],
    ['fin.sharpe([unit.m(1.0), unit.m(2.0), unit.m(3.0)])', 'fin sharpe (rendements sans-dim)'],
    ['fin.cvar([unit.m(1.0), unit.m(2.0), unit.m(3.0)], 0.95)', 'fin cvar'],
    ['fin.blackScholes(close/open, 1.02, 1.0, 0.05, unit.m(0.2))', 'bs sigma'],
  ]) {
    assert.deepEqual(errs(analyze(`x = ${expr}\nplot close`)), ['ErrDim'], `${why} → ErrDim`);
  }
  // témoins directionnels : le num/ratio NU passe (mutant SUR-STRICT rougit ici) ; le
  // témoin ASSET gate depuis toujours (la porte marchait sur SON axe)
  assert.deepEqual(errs(analyze('x = dist.erf(close / open)\nplot close')), [], 'ratio nu légal');
  assert.deepEqual(errs(analyze('x = dist.erf(math.log(close / open))\nplot close')), [], 'num NU (non-lit) légal — le mutant sur-strict rougit ici');
  assert.deepEqual(errs(analyze('x = opt.bisect((v) -> v*v - 2.0, 1.0, 10.0, 40)\nplot close')), [], 'bornes nues légales');
  assert.deepEqual(errs(analyze('x = dist.erf(close)\nplot close')), ['ErrDim'], 'témoin asset : la porte gatait déjà SON axe');
  // fin.volatility = famille stdev (δ(el), dims ADMISES par design) : le tag RIDE
  // correctement — m→meas[m], POINT→°C·delta (translation-invariant, la table α) — témoin
  // kind-correct, PAS une fuite (l'agent R10 l'avait sur-flaggée, re-adjugée au rejeu)
  const wv = analyze('x = fin.volatility([unit.m(1.0), unit.m(2.0), unit.m(3.0)])\nplot close');
  assert.deepEqual(errs(wv), []);
  assert.equal(kindOf(wv, 'x'), 'meas[m]', 'volatility(m) → meas[m] (δ linéaire)');
  const wp = analyze('x = fin.volatility([unit.tempC(1.0), unit.tempC(2.0), unit.tempC(3.0)])\nplot close');
  assert.deepEqual(errs(wp), []);
  assert.equal(kindOf(wp, 'x'), 'meas[°C·delta]', 'volatility(point) → δ = delta (stdev α-table)');
});

test('units/matrice — A14-R11 : mat.chol HALVE la map d\'unités (miroir du sqrt scalaire SCELLÉ) — le résidu de la classe R9', () => {
  // sqrtElKind halvait les exposants pour la branche dim mais rendait le MEAS inchangé :
  // chol(Gram m²) sortait l: meas[m²] alors que la VALEUR covarie comme m (métamorphique
  // ×100), √m IMPAIR était admis (math.sqrt(m) = ErrDim scellé), et au runtime
  // longueur+aire s'additionnaient (les deux taggés m²). Fix = measScaleTag(·, 0.5),
  // le miroir EXACT du hook scalaire (re-entry delta comprise).
  const M2 = '[[unit.m(1.0)*unit.m(1.0), unit.m(0.0)*unit.m(1.0)],[unit.m(0.0)*unit.m(1.0), unit.m(4.0)*unit.m(1.0)]]';
  const r1 = analyze(`x = mat.chol(${M2})\nplot close`);
  assert.deepEqual(errs(r1), []);
  assert.equal(kindOf(r1, 'x'), 'record{l: vec(vec(meas[m], 2), 2), ok: signal}', 'chol(m²) → l en m (HALVÉ)');
  const r2 = analyze('a = unit.m(1.0)*unit.m(1.0)*unit.m(1.0)*unit.m(1.0)\nx = mat.chol([[a]])\nplot close');
  assert.deepEqual(errs(r2), []);
  assert.equal(kindOf(r2, 'x'), 'record{l: vec(vec(meas[m²], 1), 1), ok: signal}', 'chol(m⁴) → m²');
  // l'exposant IMPAIR gate (la parité que math.sqrt scellé exige — deux autorités alignées)
  assert.deepEqual(errs(analyze('x = mat.chol([[unit.m(4.0)]])\nplot close')), ['ErrDim'], '√m impair → ErrDim');
  assert.deepEqual(errs(analyze('x = mat.chol([[unit.kg(9.0)]])\nplot close')), ['ErrDim'], '√kg impair → ErrDim');
  // la re-entry delta du sqrt scalaire, héritée à l'identique (parité d'autorité)
  const r3 = analyze('a = unit.tempCDelta(2.0)*unit.tempCDelta(2.0)\nx = mat.chol([[a]])\nplot close');
  assert.deepEqual(errs(r3), []);
  assert.equal(kindOf(r3, 'x'), 'record{l: vec(vec(meas[°C·delta], 1), 1), ok: signal}', 'chol(°C²) → °C·delta (re-entry ≡ sqrt scalaire)');
  // témoins : num nu inchangé (mutant SUR-STRICT rougit ici) ; le dommage runtime refuse
  const w1 = analyze('x = mat.chol([[4.0, 0.0],[0.0, 9.0]])\nplot close');
  assert.deepEqual(errs(w1), []);
  assert.equal(kindOf(w1, 'x'), 'record{l: vec(vec(num, 2), 2), ok: signal}', 'chol(num nu) inchangé');
  assert.deepEqual(errs(analyze(`g = ${M2}\nc = mat.chol(g)\nx = c.l[0][0] + g[0][0]\nplot close`)), ['ErrDim'], 'l(m) + Gram(m²) → ErrDim (le mélange longueur+aire que le tag menteur laissait passer)');
});

test('units/matrice — A14-R14 (TIR DE SCEAU) : get/getOr/has (Map ET Set) gatent l\'axe MEAS de la clé ([CmpEq] §2) — l\'axe ASSET des lectures reste benign-read R96', () => {
  // Le tir de sceau a re-jugé l'item « benign-read R96 » avec un dommage NEUF : la clé
  // 3 km MATCHAIT l'entrée 3 m au runtime (getOr → 100, has → fausse présence — lookup sur
  // la valeur BRUTE), pendant que les 9 verbes-frères (remove/update/floorKey/ceilKey/
  // range/intersect/diff/subset) gatent la MÊME décision d'égalité. La phrase scellée §2 :
  // « safety never rests on the ⊔-widening path ». Gate meas-SEUL via measCmpGateOk (le
  // SSOT du scalaire == : identité map+bit, lit adopte, one-sided) — l'axe ASSET des
  // lectures reste R96-souverain (aucune jambe asset dans le gate).
  const M = 'm2 = Map.empty(8).insert(unit.m(3.0), 100.0)\n';
  for (const [expr, why] of [
    [`${M}x = m2.getOr(unit.km(3.0), 0.0 - 1.0)`, 'getOr cross-unité (la collision runtime 100)'],
    [`${M}x = m2.has(unit.km(3.0))`, 'has cross-unité (fausse présence)'],
    [`${M}x = m2.get(unit.kg(3.0))`, 'get cross-famille'],
    ['s = Set.empty(8).add(unit.m(5.0))\nx = s.has(unit.km(5.0))', 'Set.has cross-unité'],
    [`${M}x = m2.has(math.log(close/open) * 0.0 + 3.0)`, 'meas-clé vs sonde num NUE (le scalaire == gate pareil)'],
  ]) {
    assert.deepEqual(errs(analyze(`${expr}\nplot close`)), ['ErrDim'], `${why} → ErrDim`);
  }
  // témoins directionnels (le mutant SUR-STRICT rougit ici) : même-unité, lit adopte,
  // toUnit-converti = LE quick-fix, maps num pures inchangées
  assert.deepEqual(errs(analyze(`${M}x = m2.getOr(unit.m(3.0), 0.0 - 1.0)\nplot close`)), [], 'même unité → légal');
  assert.deepEqual(errs(analyze(`${M}x = m2.getOr(3.0, 0.0 - 1.0)\nplot close`)), [], 'lit adopte → légal');
  assert.deepEqual(errs(analyze(`${M}x = m2.has(toUnit(unit.km(0.003), m))\nplot close`)), [], 'toUnit d\'abord (le quick-fix) → légal');
  assert.deepEqual(errs(analyze('n = Map.empty(8).insert(2.0, 5.0)\nx = n.has(math.log(close/open))\nplot close')), [], 'Map num pure : admission INCHANGÉE');
  assert.deepEqual(errs(analyze('s = Set.empty(8).add(unit.m(5.0))\nx = s.has(unit.m(5.0))\nplot close')), [], 'Set même-unité → légal');
});

test('units/matrice — ⚖ RULING OWNER 23/07 : UNION-DÉDUP = GATE sur l\'axe MEAS (le jumeau du ruling R109 « dédup=gate ») — l\'axe ASSET garde son widen R100', () => {
  // La preuve MÉTAMORPHIQUE qui a emporté le ruling : {m2000,m500} ∪ {km2} rendait 3 quand
  // le jumeau ≡-mesure toUnit(km2,m) rendait 2 — le dédup décidait sur la valeur BRUTE
  // cross-unité (la maladie R14 sur l'op de merge). Après le gate : la forme brute REFUSE,
  // la forme convertie donne le count JUSTE — la divergence impossible par construction.
  // add/insert restent l'échappatoire de CONSTRUCTION (R109) ; intersect/diff/subset
  // gataient déjà ⇒ l'algèbre Set est désormais UNIFORME sur l'axe meas.
  const S2 = (a, b) => `s1 = Set.empty(8).add(${a})\ns2 = Set.empty(8).add(${b})\nx = s1.union(s2)\nplot close`;
  for (const [a, b, why] of [
    ['unit.m(3.0)', 'unit.km(3.0)', 'cross-unité'],
    ['unit.km(3.0)', 'unit.m(3.0)', 'cross-unité ordre inverse'],
    ['unit.m(3.0)', 'unit.kg(3.0)', 'cross-famille'],
    ['unit.m(3.0)', 'math.log(close/open) * 0.0 + 3.0', 'one-sided meas ∪ num nu'],
  ]) {
    assert.deepEqual(errs(analyze(S2(a, b))), ['ErrDim'], `union ${why} → gate`);
  }
  // véracité du conseil (R18) : la phrase CONDITIONNELLE est vraie dans tous les cas
  // (cross-famille : toUnit inapplicable — le message dit quand chaque escape s'applique)
  const um = analyze(S2('unit.m(3.0)', 'unit.kg(3.0)'));
  assert.match(um.diagnostics.find((d) => d.severity === 'error').message, /même famille : convertir via toUnit ; sinon : stripper via meas\.value/, 'conseil conditionnel véridique');
  // témoins directionnels : même-unité PRÉSERVE tag+éléments ; cross-ASSET reste widen R100
  // (le mutant qui élargirait le gate à l'asset — cmpEqSelectGates — rougit ici)
  const ok = analyze(S2('unit.m(3.0)', 'unit.m(4.0)'));
  assert.deepEqual(errs(ok), [], 'union même-unité → légal');
  assert.match(kindOf(ok, 'x') ?? '', /meas\[m\]/, 'le tag SURVIT à l\'union homogène');
  assert.deepEqual(errs(analyze('b = series("BTC")\ne = series("ETH")\ns1 = Set.empty(8).add(b.close)\ns2 = Set.empty(8).add(e.close)\nx = s1.union(s2)\nplot close')), [], 'union cross-ASSET : widen R100 SOUVERAIN');
  // les jumeaux métamorphiques au RUNTIME : brut GATE (pinné ci-dessus) ; converti = count juste
  const data = mkData(4);
  const cv = runBoth('s1 = Set.empty(8).add(unit.m(2000.0)).add(unit.m(500.0))\ns2 = Set.empty(8).add(toUnit(unit.km(2.0), m))\nplot s1.union(s2).count()', data);
  assert.equal(cv.sinks[0].columns[0][3], 2, 'jumeau converti : 2000 dédupe avec toUnit(km2,m) → count 2');
  const sm = runBoth('s1 = Set.empty(8).add(unit.m(1.0)).add(unit.m(2.0))\ns2 = Set.empty(8).add(unit.m(3.0))\nplot s1.union(s2).count()', data);
  assert.equal(sm.sinks[0].columns[0][3], 3, 'même-unité : count 3, éléments préservés');
});

test('units/matrice — A14-R20 (3ᵉ tir de sceau payé) : le gate meas des lecteurs/union est STRUCTUREL — l\'axe meas d\'une clé record/vec/variant vit dans ses FEUILLES', () => {
  // measCmpGateOk était SHALLOW (meas scalaire top-level seul) : une clé record/vec
  // imbriquant un meas rendait mA=mB=undefined ⇒ 0 gate ⇒ le widen champ→num laissait le
  // dédup BRUT décider — {u:m2000}∪{u:km2} = 3 vs jumeau toUnit = 2, fausse présence/
  // absence has/getOr — pendant que les frères DEEP (intersect/remove via cmpEq→leafEq)
  // gataient déjà le cas imbriqué. Fix : measKeyGateOkDeep (kinds), le MIROIR meas-seul
  // de la récursion de cmpEq (champs par NOM, vec par élément, variant par ctor+payload),
  // aux 4 sites shallow (get/getOr/has/Set.union). La leçon-axes R116/R117 sur NOS fixes.
  for (const [expr, why] of [
    ['s1 = Set.empty(4).add({u: unit.m(2000.0)})\ns2 = Set.empty(4).add({u: unit.km(2.0)})\nx = s1.union(s2)', 'union record-clé cross'],
    ['s1 = Set.empty(4).add({u: unit.km(2.0)})\ns2 = Set.empty(4).add({u: unit.m(2000.0)})\nx = s1.union(s2)', 'union record ordre inverse'],
    ['s = Set.empty(4).add({f: unit.m(3.0)})\nx = s.has({f: unit.km(3.0)})', 'has record cross (fausse présence 3m≡3km)'],
    ['mp = Map.empty(4).insert({f: unit.m(3000.0)}, 100.0)\nx = mp.getOr({f: unit.km(3.0)}, 0.0 - 1.0)', 'getOr record cross (fausse absence)'],
    ['s1 = Set.empty(4).add([unit.m(2.0)])\ns2 = Set.empty(4).add([unit.km(2.0)])\nx = s1.union(s2)', 'union vec-clé cross'],
    ['sp = unit.m(3.0) / (time - time[1])\nsp2 = unit.km(3.0) / (time - time[1])\ns1 = Set.empty(4).add({v: sp})\ns2 = Set.empty(4).add({v: sp2})\nx = s1.union(s2)', 'composite imbriqué'],
    ['s = Set.empty(4).add({d: unit.tempCDelta(3.0)})\nx = s.has({d: unit.tempFDelta(3.0)})', 'delta imbriqué cross-échelle'],
  ]) {
    assert.deepEqual(errs(analyze(`${expr}\nplot close`)), ['ErrDim'], `${why} → ErrDim`);
  }
  // témoins directionnels : même-unité imbriquée légale ; lit ADOPTE à la feuille ;
  // clé record ASSET cross reste benign-read R96 (le mutant sur-large rougit ici)
  assert.deepEqual(errs(analyze('s1 = Set.empty(4).add({u: unit.m(2.0)})\ns2 = Set.empty(4).add({u: unit.m(3.0)})\nx = s1.union(s2)\nplot close')), [], 'record même-unité → légal');
  assert.deepEqual(errs(analyze('s = Set.empty(4).add({f: unit.m(3.0)})\nx = s.has({f: 3.0})\nplot close')), [], 'lit adopte à la FEUILLE → légal');
  assert.deepEqual(errs(analyze('b = series("BTC")\ne = series("ETH")\ns = Set.empty(4).add({p: b.close})\nx = s.has({p: e.close})\nplot close')), [], 'record-clé ASSET cross : benign-read R96 SOUVERAIN');
  // les jumeaux métamorphiques au RUNTIME (la forme brute gate ci-dessus ; la convertie
  // et la même-unité donnent les counts JUSTES)
  const data = mkData(4);
  const cv = runBoth('s1 = Set.empty(4).add({u: unit.m(2000.0)}).add({u: unit.m(500.0)})\ns2 = Set.empty(4).add({u: toUnit(unit.km(2.0), m)})\nplot s1.union(s2).count()', data);
  assert.equal(cv.sinks[0].columns[0][3], 2, 'jumeau converti imbriqué → count 2');
  const sm2 = runBoth('s1 = Set.empty(4).add({u: unit.m(1.0)}).add({u: unit.m(2.0)})\ns2 = Set.empty(4).add({u: unit.m(3.0)})\nplot s1.union(s2).count()', data);
  assert.equal(sm2.sinks[0].columns[0][3], 3, 'record même-unité → count 3');

  // A14-R22 : la rangée MULTI-champ à mismatch PARTIEL — le quantificateur `.every` de la
  // branche record (measKeyGateOkDeep) n'était pinné par AUCUN test (toutes les clés
  // composites testées étaient MONO-champ : `.some` ≡ `.every` sur un champ — le mutant
  // survivait aux 13 fichiers). UN champ cross suffit à gater ; TOUS concordants = légal.
  const K2 = (b2) => `s = Set.empty(4).add({a: unit.m(3.0), b: unit.m(4.0)})\nx = s.has({a: unit.m(3.0), b: ${b2}})\nplot close`;
  assert.deepEqual(errs(analyze(K2('unit.km(4.0)'))), ['ErrDim'], 'has multi-champ : b cross (a concorde) → GATE');
  assert.deepEqual(errs(analyze('s = Set.empty(4).add({a: unit.m(3.0), b: unit.m(4.0)})\nx = s.has({a: unit.km(3.0), b: unit.m(4.0)})\nplot close')), ['ErrDim'], 'has multi-champ : a cross (b concorde) → GATE');
  assert.deepEqual(errs(analyze(K2('unit.m(4.0)'))), [], 'has multi-champ : TOUS concordants → légal');
  assert.deepEqual(errs(analyze('s1 = Set.empty(4).add({a: unit.m(1.0), b: unit.m(2.0)})\ns2 = Set.empty(4).add({a: unit.m(1.0), b: unit.km(2.0)})\nx = s1.union(s2)\nplot close')), ['ErrDim'], 'union multi-champ mismatch partiel → GATE');
  assert.deepEqual(errs(analyze('mp = Map.empty(4).insert({a: unit.m(1.0), b: unit.m(2.0)}, 9.0)\nx = mp.getOr({a: unit.m(1.0), b: unit.km(2.0)}, 0.0 - 1.0)\nplot close')), ['ErrDim'], 'getOr multi-champ mismatch partiel → GATE');

  // A14-R23 : le `.every` du gate d'identité MULTI-α (measMathHook) — son SEUL témoin
  // non-redondant est emadaptive (min/max sont gatés redondamment par cmpOrd : le mutant
  // ∀→∃ y change le MESSAGE, pas le verdict) et emadaptive n'était testée que sur l'axe
  // ASSET (les tags asset n'entrent pas dans alphaTags). Le mutant .every→.some survivait
  // à 299 tests en acceptant emadaptive(m, km) — poids α lu BRUT, non-covariant.
  const MS = 'ms = unit.m(1.0) * math.log(close / open)\n';
  const e1 = analyze(`${MS}x = emadaptive(ms, unit.km(0.3))\nplot close`);
  assert.deepEqual(errs(e1), ['ErrDim'], 'emadaptive multi-α tags ≠ → GATE');
  assert.match(e1.diagnostics.find((d) => d.severity === 'error').message, /positions α/, 'le message du gate α (pas un gate redondant)');
  assert.deepEqual(errs(analyze(`${MS}x = emadaptive(ms, math.log(close / open))\nplot close`)), ['ErrDim'], 'emadaptive α meas vs num nu → GATE (one-sided)');
  assert.deepEqual(errs(analyze(`${MS}x = emadaptive(ms, unit.m(0.3))\nplot close`)), [], 'emadaptive tags IDENTIQUES → légal');
  assert.deepEqual(errs(analyze(`${MS}x = emadaptive(ms, 0.3)\nplot close`)), [], 'emadaptive poids lit → légal (le lit est sauté)');

  // A14-R24 : le 3ᵉ gate de la cascade clamp (point-bounds :6698) est redondant à 100 %
  // avec multi-α (différentiel 1331 combos, 0 changement de verdict) — son MESSAGE plus
  // fin est sa seule contribution : pinné ici pour que le retrait silencieux du gate
  // défensif rougisse (miroir R23 — la spécificité du message EST le témoin isolant).
  const cp = analyze('x = clamp(unit.tempC(20.0), unit.tempF(60.0), unit.tempF(80.0))\nplot close');
  assert.deepEqual(errs(cp), ['ErrDim']);
  assert.match(cp.diagnostics.find((d) => d.severity === 'error').message, /les bornes portent le tag IDENTIQUE/, 'le message FIN de point-bounds (pas le générique multi-α)');
});

// ── (4) la matrice d'ÉCHAPPEMENT du pending (Σλ∉{0,1} durci PARTOUT) ────────

test('units/pending — aucune échappatoire : chaque contexte de consommation durcit, EN LIGNE (units §4)', () => {
  const P = '(unit.tempC(20) + unit.tempC(30))'; // le pending Σλ=2, INLINE (un bind durcirait avant)
  const CASES = [
    ['bind', `x = ${P}\nplot close`],
    ['plot', `plot ${P}`],
    ['if-branche', `x = close > open ? ${P} : unit.tempC(25)\nplot x`],
    ['nz', `x = nz(${P}, unit.tempC(25))\nplot x`],
    ['scan-seed', `x = scan(${P}, (q) -> q)\nplot x`],
    ['liste', `x = [${P}]\nplot close`],
    ['record', `x = { f: ${P} }\nplot close`],
    ['α-famille', `x = ema(${P}, 5)\nplot x`],
    ['comparaison', `x = ${P} < unit.tempC(50)\nplot x`],
    ['×-non-λ', `x = ${P} * (close / open)\nplot x`],
    ['×-coefficient-non-const', `k = input(2)\nx = ${P} * k\nplot x`],
    ['%', `x = ${P} % unit.tempC(3)\nplot x`],
    ['toUnit', `x = toUnit(${P}, F)\nplot x`],
    ['meas.value', `x = meas.value(${P})\nplot x`],
    ['fmt.meas', `s = fmt.meas(${P})\nplot close`],
    ['delay-puis-mauvais-op', `x = ${P}[1] + (close / open)\nplot x`],
    ['mark', `mark ${P} > unit.tempC(50)`],
    ['négation-puis-op', `x = (-${P}) * (close / open)\nplot x`],
  ];
  for (const [what, src] of CASES) {
    const r = analyze(src);
    assert.ok(errs(r).includes('ErrDim') || errs(r).includes('ErrArg'), `${what} : le pending doit durcir — reçu ${JSON.stringify(r.diagnostics)}`);
  }
  // et les NORMALISATIONS légales — le pending est RESCUABLE là où Σλ peut aboutir (INLINE)
  const OK = [
    ['÷2 midpoint', `x = ${P} / 2\nplot meas.valueIn(x, C)`, 'meas[°C·point]'],
    ['×0.5', `x = ${P} * 0.5\nplot meas.valueIn(x, C)`, 'meas[°C·point]'],
    ['0.5×', `x = 0.5 * ${P}\nplot meas.valueIn(x, C)`, 'meas[°C·point]'],
    ['delay puis ÷2', `x = ${P}[1] / 2\nplot meas.valueIn(x, C)`, 'meas[°C·point]'],
    ['@clock puis ÷2', `x = (${P}@"1d") / 2\nplot meas.valueIn(x, C)`, 'meas[°C·point]'],
    ['pendings soustraits (Σλ=0)', `x = ${P} - (unit.tempC(10) + unit.tempC(12))\nplot meas.value(x)`, 'meas[°C·delta]'],
    ['3 points λ⅓', `x = (unit.tempC(9) + unit.tempC(21) + unit.tempC(30)) / 3\nplot meas.valueIn(x, C)`, 'meas[°C·point]'],
    ['pending − point (Σλ=1)', `x = ${P} - unit.tempC(10)\nplot meas.valueIn(x, C)`, 'meas[°C·point]'],
  ];
  for (const [what, src, want] of OK) {
    const r = analyze(src);
    assert.deepEqual(errs(r), [], `${what} : ${JSON.stringify(r.diagnostics)}`);
    assert.equal(kindOf(r, 'x'), want, what);
  }
  // la VALEUR des normalisations : midpoint 25, anomalie Σλ=0 = Δ39−Δ22 = 28 ; byte-identique
  const o = runBoth([
    `plot meas.valueIn(${P} / 2, C)`,
    `plot meas.value(${P} - (unit.tempC(10) + unit.tempC(12)))`,
    `plot meas.valueIn((${P} - unit.tempC(10)), C)`,
  ].join('\n'), mkData(16));
  for (let i = 0; i < 16; i++) {
    assert.equal(o.sinks[0].columns[0][i], 25);
    assert.equal(o.sinks[1].columns[0][i], 28); // (20+30) − (10+12)
    assert.equal(o.sinks[2].columns[0][i], 40); // 50 − 10 (Σλ=1 → un point °C valué 40)
  }
});

test('units/affine — K : midpoint/λ légaux comme °C (la régression du skip-K), carve-out produit intact', () => {
  // (tempK+tempK)/2 → K·point (le λ-rescale doit rescaler un PENDING K — bug trouvé à l'audit)
  const r1 = analyze('x = (unit.tempK(280) + unit.tempK(300)) / 2\nplot meas.valueIn(x, K)');
  assert.deepEqual(errs(r1), [], JSON.stringify(r1.diagnostics));
  assert.equal(kindOf(r1, 'x'), 'meas[K·point]', 'midpoint K = point (Σλ=1)');
  // le LERP K (0.3·a + 0.7·b) : chaque terme lit×K-POINT prend le CARVE-OUT produit
  // (le décret du golden tempK(300)×2 → K·delta — jamais un pending λ pour K), donc
  // delta+delta → K·delta valué 294 — NUMÉRIQUEMENT identique au point (offset 0),
  // re-point explicite gratuit (§4). Asymétrie de spelling vs (a+b)/2 → point : inhérente
  // aux deux décrets scellés — documentée au rapport owner.
  const r2 = analyze('x = 0.3 * unit.tempK(280) + 0.7 * unit.tempK(300)\nplot meas.value(x)');
  assert.deepEqual(errs(r2), []);
  assert.equal(kindOf(r2, 'x'), 'meas[K·delta]', 'lerp K = delta par le carve-out produit (re-point gratuit)');
  // le K-POINT nu en produit reste le carve-out (jamais λ) : ×2 = K·delta 600
  const r3 = analyze('x = unit.tempK(300) * 2\nplot meas.value(x)');
  assert.deepEqual(errs(r3), []);
  assert.equal(kindOf(r3, 'x'), 'meas[K·delta]');
  // bare-sum K : Σλ=2 durci aussi (le carve-out n'ouvre pas le ±)
  assert.ok(errs(analyze('x = unit.tempK(280) + unit.tempK(300)\nplot x')).includes('ErrDim'));
  // valeur : midpoint K exact byte-identique
  const o = runBoth('x = (unit.tempK(280) + unit.tempK(300)) / 2\nplot meas.valueIn(x, K)\nplot meas.valueIn(x, C)', mkData(32));
  for (let i = 0; i < 32; i++) {
    assert.equal(o.sinks[0].columns[0][i], 290);
    assert.equal(o.sinks[1].columns[0][i], (290 * 20 - 5463) / 20); // 16.85 exact
  }
});

test('units/familles — audit α : McGinley (÷niveau) + graine CARRY-0 (iirhalf/fisherv) refusent les POINTS, deltas/linéaires LÉGAUX ; graine SEED≠0 (kdjs) gate TOUTE mesure [A14-R1]', () => {
  // POINTS refusés par toute la classe (÷niveau OU graine constante lit le zéro arbitraire de l'échelle)
  for (const fam of ['mcginleyDynamic', 'kdjs', 'iirhalf']) {
    const call = fam === 'iirhalf' ? `${fam}(unit.tempC(20) + 0)` : `${fam}(unit.tempC(20) + 0, 5)`;
    assert.ok(errs(analyze(`x = ${call}\nplot x`)).includes('ErrDim'), `${fam} sur point`);
  }
  assert.ok(errs(analyze('x = fisherv(unit.tempC(20) + 0)\nplot x')).includes('ErrDim'), 'fisherv sur point');
  // carry-0 (iirhalf) + ÷niveau (mcginley) : deltas/linéaires LÉGAUX — 0 covarie avec l'échelle (0 m = 0 km)
  const r = analyze('a = mcginleyDynamic(unit.tempCDelta(2) + 0, 5)\nb = iirhalf(unit.m(5) + 0)\nplot meas.value(a)\nplot meas.value(b)');
  assert.deepEqual(errs(r), [], JSON.stringify(r.diagnostics));
  assert.equal(kindOf(r, 'a'), 'meas[°C·delta]');
  assert.equal(kindOf(r, 'b'), 'meas[m]');
  // A14-R1 : kdjs (seed = 50 NON-nul, lu dans l'unité de l'entrée) ne covarie avec AUCUNE échelle
  // (toUnit(kdjs(xₘ),km) ≠ kdjs(x_km)) → gate la mesure LINÉAIRE et DELTA aussi, pas seulement point.
  assert.ok(errs(analyze('x = kdjs(unit.m(5) + 0, 3)\nplot meas.value(x)')).includes('ErrDim'), 'kdjs sur LINÉAIRE : gate (seed-50 non-covariant — corrigé R1, était meas[m])');
  assert.ok(errs(analyze('x = kdjs(unit.tempCDelta(5) + 0, 3)\nplot meas.value(x)')).includes('ErrDim'), 'kdjs sur DELTA : gate (seed-50 non-covariant en delta aussi)');
});

test('units — les COMPTES nus : délai/longueur refusent une mesure (la fuite cv des constructeurs)', () => {
  assert.ok(errs(analyze('x = close[unit.m(2)]\nplot x')).includes('ErrDim'), 'délai mesuré refusé');
  assert.ok(errs(analyze('x = ema(close, unit.m(14))\nplot x')).includes('ErrDim'), 'période mesurée refusée');
  assert.ok(errs(analyze('x = sma(close, unit.km(5))\nplot x')).includes('ErrDim'));
  // cross_up/cross_down ridant cmpOrd : le gate d'identité vaut aussi (H4)
  assert.ok(errs(analyze('s = unit.m(5) cross_up unit.km(1)\nmark s')).includes('ErrDim'), 'cross_* gate');
  assert.deepEqual(errs(analyze('s = (unit.m(5) + 0) cross_up unit.m(3)\nmark s')), [], 'cross_* même tag légal');
});

test('units — % matrice : deltas/linéaires mêmes-tags légaux (δ), points et tags ≠ refusés', () => {
  const r1 = analyze('a = unit.m(7) % unit.m(3)\nb = unit.tempCDelta(7) % unit.tempCDelta(3)\nplot meas.value(a)\nplot meas.value(b)');
  assert.deepEqual(errs(r1), []);
  assert.equal(kindOf(r1, 'a'), 'meas[m]');
  assert.equal(kindOf(r1, 'b'), 'meas[°C·delta]');
  for (const bad of [
    'x = unit.m(7) % unit.km(1)',
    'x = unit.tempC(20) % unit.tempCDelta(3)',
    'x = unit.tempCDelta(20) % unit.tempC(3)',
    'x = unit.tempC(20) % unit.tempC(3)',
  ]) {
    assert.ok(errs(analyze(bad + '\nplot x')).includes('ErrDim'), bad);
  }
});

test('units — inch/alias : le token réservé `in` contourné par le nom de code (0 grammaire)', () => {
  const r = analyze('x = unit.inch(12)\ny = toUnit(x, cm)\nz = input(2, unit:"in")\nplot meas.value(y)\nplot meas.value(z)');
  assert.deepEqual(errs(r), [], JSON.stringify(r.diagnostics));
  assert.equal(kindOf(r, 'x'), 'meas[in]', 'affichage « in »');
  assert.equal(kindOf(r, 'z'), 'meas[in]', 'la string unit:"in" résout par alias');
  const o = runBoth('plot toUnit(unit.inch(12), cm)\nplot meas.valueIn(unit.inch(100), m)', mkData(16));
  for (let i = 0; i < 16; i++) {
    assert.equal(o.sinks[0].columns[0][i], 30.48); // 12 in = 30.48 cm exact
    assert.equal(o.sinks[1].columns[0][i], 2.54);
  }
});

// ── (5) STRESS ──────────────────────────────────────────────────────────────

test('units/stress — defs profonds : folds PAR-SITE corrects à 20 niveaux + chemins frères', () => {
  // f0..f19 en chaîne, chacun divise par un paramètre ; deux CHEMINS d'appel de la même
  // chaîne avec des unités ≠ → les clés par-chemin doivent isoler chaque fold
  const lines = ['def f0(a, b) = a / b'];
  for (let i = 1; i < 20; i++) lines.push(`def f${i}(a, b) = f${i - 1}(a, b)`);
  lines.push('x = f19(unit.km(2), unit.m(500))'); // ×1000 → 4
  lines.push('y = f19(unit.m(6), unit.m(3))'); // sans fold → 2
  lines.push('z = f19(unit.mi(1), unit.km(1))'); // mi/km → m/m : (1·201168/125)/(1·1000) = 1.609344
  lines.push('plot x\nplot y\nplot z');
  const o = runBoth(lines.join('\n'), mkData(16));
  for (let i = 0; i < 16; i++) {
    assert.equal(o.sinks[0].columns[0][i], 4);
    assert.equal(o.sinks[1].columns[0][i], 2);
    assert.equal(o.sinks[2].columns[0][i], 1.609344);
  }
});

test('units/stress — données HOSTILES (na/±Inf) à travers les folds : byte-identique, na propagé', () => {
  const data = mkData(64);
  data.close[5] = NaN;
  data.close[9] = Infinity;
  data.close[13] = -Infinity;
  new BigUint64Array(data.close.buffer)[17] = 0xfff8000000000000n; // NaN brut
  const o = runBoth([
    'r = close / open', // porte na/Inf
    'x = unit.km(r) / unit.m(r)', // fold ×1000 sur une série hostile
    'plot x',
    'v = input(1, unit:"km·h⁻¹")',
    'd = time - time[1]',
    'plot (unit.km(r) / v) / d', // le pont sur données hostiles (duration ÷ duration → ratio)
    'plot toUnit(unit.tempF(close / open + 76), C)', // l'affine sur série
  ].join('\n'), data);
  assert.ok(Number.isNaN(o.sinks[0].columns[0][5]), 'na propage à travers le fold');
  assert.ok(Number.isNaN(o.sinks[0].columns[0][17]), 'NaN brut propage');
});

test('units/fuzz — parseUnitMap : TOTALITÉ (jamais un throw) sur le produit symboles × exposants × junk', () => {
  const cases = [];
  for (const s of UNIT_SYMBOL_NAMES) {
    for (const e of ['', '²', '³', '⁻¹', '⁻²', '⁰']) cases.push(s + e);
  }
  cases.push(
    '', '·', '··', 'm·', '·m', 'km·m·s·g·B·px', 'm⁻', '⁻¹', 'point', 'delta', 'point·delta',
    'm·point·delta', 'C·point·point', '°C·delta·delta', 'zz·yy', 'm²·m⁻²', 'km·m⁻¹·s·s⁻¹',
    'in', 'in²', '°C', '°F', 'K·delta', 'C·point', 'F·delta', 'mm·cm·dm·m·km', 'L·mL',
    'h⁻¹·km', 's²', 'min⁻¹', 'm ', 'm ', ' m', 'm·​m', '𝐦', 'ｍ', 'M', 'KM',
  );
  for (const spec of cases) {
    let r;
    assert.doesNotThrow(() => { r = parseUnitMap(spec); }, `parseUnitMap(${JSON.stringify(spec)})`);
    assert.ok(r && (('tag' in r) || ('err' in r)), 'résultat structuré');
  }
  // quelques verdicts épinglés du fuzz
  assert.ok('err' in parseUnitMap('m⁰'), 'exposant 0 → map vide → dimensionless');
  assert.ok('err' in parseUnitMap('C·point·point'), 'bit répété');
  assert.ok('err' in parseUnitMap('M'), 'casse stricte (M ≠ m — catalogue clos)');
  assert.ok('tag' in parseUnitMap('m²·m⁻²') === false, 'm²·m⁻² net dimensionless refusé');
  const kdl = parseUnitMap('K·delta');
  assert.ok('tag' in kdl && kdl.tag.bit === 'delta', 'K·delta déclaré');
});

test('units/totalité — borne des exposants (anti-DoS) : LA garde d’entrée de measCompose, testée DIRECTEMENT + par parse/pow/composition', () => {
  // LE point d'étranglement : measCompose refuse un tag d'entrée hors borne AVANT tout
  // ratPow (anti-DoS). Testé de façon FIABLE et RAPIDE en choisissant des exposants qui
  // S'ANNULENT dans le résultat — ainsi SEULE la garde d'entrée peut firer (la garde de
  // RÉSULTAT verrait un net nul = ratio, pas un overflow) : le test DISTINGUE les deux.
  const km13 = { units: [{ sym: 'km', exp: 13 }] };       // 13 > MEAS_EXP_MAX (12) mais petit → ratPow rapide
  const mNeg13 = { units: [{ sym: 'm', exp: -13 }] };      // km¹³ · m⁻¹³ → net length⁰ = ratio SANS la garde
  assert.equal(measCompose(km13, mNeg13, false).tag, EXP_OVERFLOW_TAG, 'garde D’ENTRÉE : km¹³ hors borne → sentinel (sans elle : cancellation → ratio, le test le distingue)');
  assert.equal(measCompose(mNeg13, km13, false).tag, EXP_OVERFLOW_TAG, 'garde symétrique (opérande droit)');
  // le RÉSULTAT de composition (croissance m¹²×m¹²→m²⁴, chaque entrée ≤ 12) borné aussi
  assert.equal(measCompose({ units: [{ sym: 'm', exp: 12 }] }, { units: [{ sym: 'm', exp: 12 }] }, false).tag, EXP_OVERFLOW_TAG, 'garde de RÉSULTAT : m²⁴ → sentinel');
  // (le DoS réel km^1e6·m est capté par CETTE MÊME garde d'entrée avant tout ratPow — non
  //  ré-exercé ici avec un exp géant pour garder le run mutant rapide ; km¹³ le prouve déjà)
  // parse : route par la garde d'entrée (err structuré immédiat, jamais une pendaison)
  assert.match(parseUnitMap('m⁹⁹⁹⁹⁹⁹⁹⁹⁹⁹⁹⁹⁹⁹⁹⁹⁹').err ?? '', /borne de totalité|invalide/);
  assert.match(parseUnitMap('m¹³').err ?? '', /borne de totalité/);
  assert.match(parseUnitMap('m⁹·m⁹').err ?? '', /borne de totalité/, 'cumul par-symbole (9+9=18 > 12)');
  assert.match(parseUnitMap('km¹³·m').err ?? '', /borne de totalité/, 'collision hors borne (km¹³ non-canonique) captée AVANT ratPow');
  assert.match(parseUnitMap('L¹²·m').err ?? '', /borne/, 'canonicalisation L¹²→m³⁶ bornée');
  assert.ok('tag' in parseUnitMap('m¹²'), 'la borne 12 elle-même passe');
  // pow : exposant const géant → ErrDim (jamais un tag à exposant monstrueux)
  assert.ok(errs(analyze('x = math.pow(unit.m(2), 1000000)\nplot x')).includes('ErrDim'), 'pow géant refusé');
  assert.ok(errs(analyze('x = math.pow(unit.m(2), 13)\nplot x')).includes('ErrDim'), 'pow > borne refusé');
  const ok = analyze('x = math.pow(unit.m(2), 12)\nplot meas.value(x)');
  assert.deepEqual(errs(ok), [], 'pow = borne passe');
  // composition répétée : m¹²×m¹² → ⊤ [ErrDim] (le sentinel), jamais un exposant 24
  assert.ok(errs(analyze('a = math.pow(unit.m(2), 12)\nx = a * a\nplot x')).includes('ErrDim'), 'composition hors borne → ErrDim');
  // finding pass-2 : toUnit garde l'INVARIANT « tout tag vivant a |exp| ≤ MEAS_EXP_MAX » —
  // L⁵ (raw 5, légal) → m¹⁵ dépasserait la borne au passage cross-symbole ⇒ refusé
  assert.ok(errs(analyze('v = math.pow(unit.L(2), 5)\nx = toUnit(v, m)\nplot x')).includes('ErrArg'), 'toUnit(L⁵, m) = m¹⁵ hors borne refusé');
  const okc = analyze('v = math.pow(unit.L(2), 4)\nx = toUnit(v, m)\nplot meas.value(x)'); // L⁴ → m¹² (== borne)
  assert.deepEqual(errs(okc), [], 'toUnit(L⁴, m) = m¹² à la borne passe');
});

test('units/runtime — LIVE ≡ batch ET OPT ≡ ref, byte-identiques sur un programme units DENSE (I7 sur tous les moteurs)', () => {
  // le programme touche : collision ×/÷, affine midpoint, nz-meas, sum-window-meas, le pont
  // temps, un def inliné — tous à opérandes RUNTIME (les folds ne se const-plient pas)
  const src = [
    'r = close / open',
    'def q(a, b) = a / b',
    'plot q(unit.km(r), unit.m(r))', // collision ×1000 par-site
    'plot meas.valueIn((unit.tempC(r) + unit.tempC(20)) / 2, F)', // affine midpoint + conversion
    'plot meas.value(nz(unit.m(r), unit.m(open / close)))', // nz-meas (join)
    'plot meas.value(sum(unit.m(r) + 0, 5))', // window-meas
    'd = time - time[1]',
    'plot (unit.km(r) / (unit.km(r) / d)) / d', // le pont : (km / (km/s)) = s ; /s = ratio
  ].join('\n');
  const data = mkData(48);
  const dag = dagOf(src);
  const batch = runDag(dag, data);
  assert.ok(batch.ok);
  const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
  // LIVE ≡ batch (le stepper incrémental — les folds sont des nœuds ordinaires, gratis)
  const live = makeLive(dag);
  assert.ok(!('error' in live), 'live setup');
  const bar = (i) => ({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  for (let i = 0; i < 48; i++) live.advance(bar(i));
  const lc = live.sinkColumns();
  for (let s = 0; s < batch.sinks.length; s++) {
    for (let c = 0; c < batch.sinks[s].columns.length; c++) {
      const A = u64(batch.sinks[s].columns[c]), B = u64(lc[s].columns[c]);
      for (let i = 0; i < A.length; i++) assert.equal(A[i], B[i], `LIVE≡batch sink ${s} col ${c} barre ${i}`);
    }
  }
  // OPT ≡ ref (l'optimiseur CSE/const-folde les nœuds de fold)
  const opt = optimizeDag(dag);
  const optd = opt.dag ?? opt;
  const optRun = runDag(optd, data);
  assert.ok(optRun.ok);
  for (let s = 0; s < batch.sinks.length; s++) {
    for (let c = 0; c < batch.sinks[s].columns.length; c++) {
      const A = u64(batch.sinks[s].columns[c]), B = u64(optRun.sinks[s].columns[c]);
      for (let i = 0; i < A.length; i++) assert.equal(A[i], B[i], `OPT≡ref sink ${s} col ${c} barre ${i}`);
    }
  }
});

test('units/exactitude — le merge BigInt des folds : classe mi (grands rationnels) sans double-arrondi', () => {
  const o = runBoth([
    'plot unit.mi(1) * unit.mi(1)', // MÊME symbole : composition directe, AUCUN fold (§2) → 1 mi²
    'plot toUnit(unit.mi(1) * unit.mi(1), m)', // mi²→m² : (201168/125)² composé BigInt → 2589988.110336 EXACT
    'plot unit.mi(1) * unit.km(1)', // COLLISION frac-GAUCHE × : ((1·201168)·(1·1000))/(125·1) = 1609344 m²
    'plot unit.km(1) * unit.mi(1)', // COLLISION frac-DROITE × : ((1·1000)·(1·201168))/(1·125) — le survivant UN-fused-mul-div
    'plot unit.mi(3) / unit.km(2)', // frac-GAUCHE ÷ : (3·201168·1)/(2·1000·125) = 2.414016
    'plot unit.km(1609344) / unit.mi(1000)', // frac-DROITE ÷ : (1609344·125000)/(1000·201168) = 1000 EXACT (produits < 2^53)
    'plot unit.cm(300) * unit.mL(2)', // deux folds fractionnaires (1/100 et 1e-6/…) : 3 m × 2e-6 m³ = 6e-6 m⁴
  ].join('\n'), mkData(8));
  for (let i = 0; i < 8; i++) {
    assert.equal(o.sinks[0].columns[0][i], 1, 'même-symbole : jamais canonicalisé');
    assert.equal(o.sinks[1].columns[0][i], 2589988.110336, 'toUnit(mi², m) — rationnel^2 composé exact');
    assert.equal(o.sinks[2].columns[0][i], 1609344, 'collision mi×km → m² (frac à gauche)');
    assert.equal(o.sinks[3].columns[0][i], 1609344, 'collision km×mi → m² (frac à DROITE — d_R dans le div)');
    assert.equal(o.sinks[4].columns[0][i], 2.414016, 'mi÷km → ratio (frac au numérateur)');
    assert.equal(o.sinks[5].columns[0][i], 1000, 'km÷mi → ratio (frac au dénominateur — d_R au numérateur du merge, entier exact)');
    assert.equal(o.sinks[6].columns[0][i], 0.000006, 'cm×mL : les DEUX opérandes foldés fractionnaires');
  }
});

test('units/exactitude — les DEUX régimes de fold : EXACT jusqu’à power-3 (physique réel), byte-identique à TOUTE puissance (I7 inconditionnel)', () => {
  // RÉGIME EXACT : toute conversion réaliste (power 1-3 : longueur/aire/volume) — mi³ =
  // 201168³ = 8.14e15 < 2^53 ⇒ le fold est un ENTIER exact, la valeur est EXACTE
  const o = runBoth([
    'plot meas.value(toUnit(unit.mi(1), m))',                                   // 1609.344 exact
    'plot meas.value(toUnit(unit.mi(1) * unit.mi(1), m))',                      // 2589988.110336 exact
    'plot meas.value(toUnit(unit.mi(1) * unit.mi(1) * unit.mi(1), m))',          // mi³ exact (201168³/125³)
    'plot meas.value(toUnit(math.pow(unit.mi(1), 4), m))',                       // mi⁴ : ARRONDI (201168⁴ > 2^53)
    'plot meas.value(toUnit(math.pow(unit.km(1), 6), m))',                       // km⁶ : ARRONDI (1e18 > 2^53)
  ].join('\n'), mkData(4));
  // power 1-3 : EXACTS au dernier chiffre f64
  allEq(o.sinks[0].columns[0], 1609.344);
  allEq(o.sinks[1].columns[0], 2589988.110336);
  allEq(o.sinks[2].columns[0], Number(201168n ** 3n) / Number(125n ** 3n)); // = 4168181825.4405794
  // power 4+ : la valeur est la MÊME que le fold arrondi (le const que les deux moteurs
  // relisent) — l'important est que runBoth a DÉJÀ asserté interp≡wasm byte-à-byte ci-dessus.
  // On épingle la valeur arrondie déterministe (pas la valeur rationnelle vraie) :
  allEq(o.sinks[3].columns[0], (Number(201168n ** 4n) / Number(125n ** 4n)));
  allEq(o.sinks[4].columns[0], Number(1000n ** 6n));
  // la borne : mi³ tient sous 2^53, mi⁴ non — la frontière exacte du régime EXACT
  assert.ok(201168n ** 3n < (2n ** 53n) && 201168n ** 4n > (2n ** 53n), 'mi³ exact, mi⁴ arrondi — la frontière');
});

// ── (6) LOIS MÉTAMORPHIQUES à travers le pipeline complet (algèbre respectée à l'octet) ──

/** plot DEUX expressions, asserte qu'elles rendent des colonnes BYTE-IDENTIQUES (chaque
 * forme passe DÉJÀ par la gate interp≡wasm de runBoth) — une LOI, pas une valeur épinglée. */
function metamorphic(exprA, exprB, data) {
  const o = runBoth(`plot ${exprA}\nplot ${exprB}`, data);
  const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
  const A = u64(o.sinks[0].columns[0]), B = u64(o.sinks[1].columns[0]);
  for (let i = 0; i < A.length; i++) assert.equal(A[i], B[i], `${exprA} ≢ ${exprB} @ barre ${i}`);
}

test('units/métamorphique — les lois BYTE-IDENTIQUES en f64 (commutativité ±/×, identité, anti-commutativité −) respectées à travers le pipeline', () => {
  // NOTE : seules les lois byte-identiques EN f64 sont testables ici. Associativité de ×,
  // round-trip/transitivité de conversion et distributivité sont mathématiquement vraies
  // mais PAS byte-identiques (non-associativité du flottant, double-arrondi) — hors périmètre
  // d'une gate I7 ; l'EXACTITUDE (pas la loi f64) est couverte par le property-test à oracle.
  const d = mkData(32);
  const r = 'meas.value'; // sortie brute ; les sources sont des RATIO (taggables ≤ num)
  const [a, b] = ['(close / open)', '(high / low)'];
  // commutativité de + (même tag) : a+b ≡ b+a (IEEE)
  metamorphic(`${r}(unit.m(${a}) + unit.m(${b}))`, `${r}(unit.m(${b}) + unit.m(${a}))`, d);
  // commutativité de × avec COLLISION (le fold par-opérande ne casse pas a·b ≡ b·a)
  metamorphic(`${r}(unit.m(${a}) * unit.km(${b}))`, `${r}(unit.km(${b}) * unit.m(${a}))`, d);
  // commutativité de × même-symbole
  metamorphic(`${r}(unit.m(${a}) * unit.m(${b}))`, `${r}(unit.m(${b}) * unit.m(${a}))`, d);
  // identité de valeur : la valeur brute d'un constructeur = son argument (aucune normalisation)
  metamorphic(`${r}(unit.m(${a}))`, a, d);
  metamorphic(`${r}(unit.km(${b}))`, b, d);
  // anti-commutativité du − : a−b ≡ −(b−a) (IEEE : la soustraction arrondit le réel exact, négation exacte)
  metamorphic(`${r}(unit.m(${a}) - unit.m(${b}))`, `-${r}(unit.m(${b}) - unit.m(${a}))`, d);
  // le fold ne dépend PAS de l'ordre d'un co-opérande dimensionless (× commutatif avec ratio)
  metamorphic(`${r}(unit.km(${a}) * ${b})`, `${r}(${b} * unit.km(${a}))`, d);
});

// ── (7) FUZZ PIPELINE : programmes units aléatoires VALIDES → totalité + interp≡wasm ──

test('units/fuzz-pipeline — 120 programmes units aléatoires seedés : TOTALITÉ (jamais un crash) + interp≡wasm à l’octet', () => {
  // générateur d'expressions VALIDES-par-construction : même famille pour ±, compose libre
  // pour ×/÷, conversions same-family, sortie meas.value — exerce la machinerie de fold sous
  // des formes aléatoires (l'oracle est la gate interp≡wasm interne + l'absence de crash)
  function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
  const rnd = mulberry(0x5eed0000);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
  const LEN = ['m', 'km', 'cm', 'mm', 'mi', 'ft', 'yd', 'inch'];
  // SOURCES taggables = dimensionless (ratio ≤ num) SEULEMENT — un price/level est refusé au
  // constructeur (les axes financiers restent chez eux, §2)
  const srcs = ['(close / open)', '(high / low)', '(close / open + 1)', '(low / high)'];
  // une expression de mesure LINÉAIRE d'une famille donnée (profondeur bornée)
  function measExpr(depth) {
    if (depth <= 0) return `unit.${pick(LEN)}(${pick(srcs)})`;
    const op = pick(['+', '*', '/', 'conv', 'lit']);
    if (op === 'conv') return `toUnit(${measExpr(depth - 1)}, ${pick(LEN)})`;
    if (op === 'lit') return `(${measExpr(depth - 1)} * ${1 + Math.floor(rnd() * 9)})`; // dimensionless co-op
    if (op === '+') { const s = pick(LEN); return `(unit.${s}(${pick(srcs)}) + unit.${s}(${pick(srcs)}))`; } // ± même tag
    return `(${measExpr(depth - 1)} ${op} ${measExpr(depth - 1)})`; // × ou ÷ : compose libre
  }
  const data = mkData(24);
  let ran = 0;
  for (let i = 0; i < 120; i++) {
    const expr = measExpr(1 + Math.floor(rnd() * 3));
    const src = `plot meas.value(${expr})`;
    // TOTALITÉ : parse+infer+lower ne throw JAMAIS ; s'il compile, interp≡wasm à l'octet
    let dag;
    assert.doesNotThrow(() => {
      const { tree, errors } = parseFlux(src);
      if (errors.length) return;
      const prog = lowerProgram(src, tree);
      const inf = inferProgram(prog);
      if (inf.diagnostics.some((x) => x.severity === 'error')) return;
      const res = lowerToDag(prog, inf);
      dag = res.dag;
    }, `fuzz #${i} : ${src}`);
    if (dag) {
      const o = runDag(dag, data);
      const c = compileDagWasm(dag, { capacity: 24 });
      if (o.ok && c.ok) {
        const w = c.mod.run(data);
        const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
        const A = u64(o.sinks[0].columns[0]), B = u64(w.sinks[0].columns[0]);
        for (let k = 0; k < A.length; k++) assert.equal(A[k], B[k], `fuzz #${i} interp≡wasm @ ${k} : ${src}`);
        ran++;
      }
    }
  }
  assert.ok(ran >= 40, `au moins 40 programmes fuzz ont compilé+tourné (byte-identiques) — obtenu ${ran}`);
});

// R19 — `mat.eigSym.converged` testait l'ABSOLU `Σ hors-diag² < 1e-18`, sur une quantité en λ² :
// cassé DANS LES DEUX SENS par un simple changement d'échelle. Faux VERT — la même matrice ×1e-10
// rendait converged=1 dès maxIter=1, avec 7.46 % d'erreur relative sur la plus grande valeur
// propre. Faux ROUGE sur un programme ORDINAIRE — une covariance de prix (entrées ~4e8, rang 1,
// donc diagonalisable exactement) rendait converged=0 même à maxIter=6. Contrairement à `opt.*`,
// ce seuil est INTERNE et invisible : l'utilisateur ne peut ni le connaître ni le régler. Le juge
// honnête est RELATIF : `Σ hors-diag² < 1e-18 · Σ A²`, sans dimension et invariant d'échelle.
// Mutant M-EIG-ABSTHR.
test('mat.eigSym — le drapeau de convergence est INVARIANT D\'ÉCHELLE (R19)', () => {
  const conv = (mat, mi) => {
    const src = `e = mat.eigSym(${mat}, ${mi})\nplot e.converged`;
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `parse : ${src}`);
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], `infer : ${src}`);
    const res = lowerToDag(prog, inf);
    assert.ok(res.dag, `dag : ${src}`);
    const out = runDag(res.dag, mkData(4));
    assert.ok(out.ok, 'interp');
    return out.sinks[0].columns[0][2];
  };
  const M = (lam) => `[[${3.1 * lam}, ${-3.9 * lam}, ${2.65 * lam}], [${-3.9 * lam}, ${9.92 * lam}, ${3.59 * lam}], [${2.65 * lam}, ${3.59 * lam}, ${3.46 * lam}]]`;
  // la MÊME matrice à trois échelles doit rendre le MÊME verdict, à chaque budget d'itérations.
  for (const mi of [1, 2, 3, 6]) {
    const ref = conv(M(1), mi);
    for (const lam of [1e-10, 1e-5, 1e5, 1e10]) {
      assert.equal(conv(M(lam), mi), ref,
        `eigSym ×${lam} à maxIter=${mi} : le verdict doit être celui de l'échelle 1 (${ref}) — reçu ${conv(M(lam), mi)}`);
    }
  }
  // NON-VACUITÉ : le drapeau DISCRIMINE encore (sinon un « toujours 1 » passerait le test ci-dessus).
  assert.equal(conv(M(1), 1), 0, 'maxIter=1 ne suffit pas : le drapeau doit dire 0');
  assert.equal(conv(M(1), 3), 1, 'maxIter=3 suffit : le drapeau doit dire 1');
  // FAUX ROUGE d'origine : une covariance de prix (rang 1, entrées ~4e8) se diagonalise exactement.
  assert.equal(conv('[[close*close, close*open, close*high], [close*open, open*open, open*high], [close*high, open*high, high*high]]', 6), 1,
    'covariance de prix (rang 1) : converged=1 attendu — le seuil absolu la déclarait non convergée');
});
