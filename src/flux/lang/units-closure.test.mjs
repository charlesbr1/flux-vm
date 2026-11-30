// src/flux/lang/units-closure.test.mjs — A14 : le BANC DE CLÔTURE MÉCANIQUE (ruling owner
// 2026-07-22 « ultrathink each issue, ensure strong test coverage » — le miroir units
// d'asset-closure.test.mjs). Le banc ÉNUMÈRE en TABLES les espaces clos par la campagne
// (journal HANDOFF-flux-analyse-completion.md, rows R1→R12) au lieu d'épingler des
// échantillons : chaque cellule = verdict EXACT ; les invariants transversaux sont assertés
// en AGRÉGÉ sur les cellules. Un banc vacué cache un bug réel (leçon R114) : la non-vacuité
// est prouvée par le re-tir des mutants historiques contre CE fichier seul (journal R12).
//
//   §1 TABLE D'ADMISSION (R6/R7/R8) — 16 surfaces × 7 axes d'argument : le strip meas est
//      BRUYANT (WarnLossy), le POINT gate PARTOUT (ErrArg ordinal / ErrDim [CallPoly]),
//      le décimal reste à sa ceinture A11 souveraine (infer-clean aux handlers conteneurs).
//   §2 TABLE MAT PAR VERBE (R4/R9/R11) — chaque verbe classé par sa TRANSFORMATION d'unité
//      (compose / préserve / halve / sélection / gate) : le point n'entre dans AUCUNE
//      arithmétique, chol HALVE (parité sqrt scalaire), les sélections préservent TOUT.
//   §3 FAMILLE SANS-DIM (R10) — dist/opt/fin/geom/layout excluent l'axe meas ; volatility
//      (famille stdev) RIDE en témoin kind-correct.
//   §4 ANCRES DE VALEUR — le fold de collision COMPOSE exact ; le HALVE covarie ×100.
//   §5 RÉDUCTEURS DE TABLE (R26) — la classe SUM gate le point aux 2 routes, parité kernel.
//   §6 FOLD-LAMBDA (R27/R28) — le seed LIT ne blanchit la SUM sur AUCUNE des 15 routes à
//      accumulateur λ (3 populations + anamorphisme) ; le re-nourrissage d'unfold est une
//      décision d'égalité (SSOT) à el honnête ; sélection/lin/delta/px = loi une-passe.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';

function analyze(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors:\n${src}`);
  return inferProgram(lowerProgram(src, tree));
}
const errsOf = (r) => r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const warnsOf = (r) => r.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code);
function kindOf(res, name) {
  const line = res.summary.find((l) => l.startsWith(`${name}: `));
  return line ? line.slice(name.length + 2) : null;
}
/** verdict compact d'une cellule : 'ok' (clean silencieux) | 'WARN' (admis + WarnLossy) |
 * le 1er code d'erreur ('ErrArg'/'ErrDim'/'ErrTotal'). */
function cellOf(src) {
  const r = analyze(src);
  const e = errsOf(r);
  if (e.length) return e[0];
  return warnsOf(r).length ? 'WARN' : 'ok';
}
function runValue(src, n = 8) {
  const { tree, errors: perr } = parseFlux(src);
  assert.deepEqual(perr, [], 'syntaxe : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  const mk = () => new Float64Array(n).map((_, i) => 4000 + i * 3.25);
  const data = { time: mk(), open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
  const o = runDag(res.dag, data);
  assert.ok(o.ok);
  const c = compileDagWasm(res.dag, { capacity: n });
  assert.ok(c.ok, c.ok ? '' : c.error);
  const w = c.mod.run(data);
  assert.ok(w.ok);
  const iv = o.sinks[0].columns[0][n - 1];
  const wv = w.sinks[0].columns[0][n - 1];
  assert.ok(Object.is(iv, wv), `interp ${iv} ≠ wasm ${wv}`);
  return iv;
}

// ── §1 TABLE D'ADMISSION — 16 surfaces × 7 axes (gelée depuis les rows R6/R7/R8) ────────
const AX = {
  lit: '2',
  num: 'math.log(close / open)',
  ratio: 'close / open',
  lin: 'unit.m(3)',
  delta: 'unit.tempCDelta(3)',
  point: 'unit.tempC(3)',
  dec: '1.5d',
};
const SURFACES = {
  vIndex: (a) => `v = vec.fill(5, 7.0)\nx = v[${a}]\nplot close`,
  gather: (a) => `v = vec.fill(5, 7.0)\nx = v.gather([${a}])\nplot close`,
  matAt: (a) => `x = mat.at([[1.0,2.0],[3.0,4.0]], ${a}, 1)\nplot close`,
  dscale: (a) => `x = decimal.div(1.50d, 2.5d, ${a})\nplot close`,
  dequeAt: (a) => `d = Deque.of([1.0,2.0,3.0,4.0])\nx = d.at(${a})\nplot close`,
  treeParent: (a) => `t = Tree.node(1.0, Tree.node(2.0))\nx = t.parent(${a})\nplot close`,
  setAt: (a) => `v = vec.fill(5, 7.0)\nx = v.setAt(${a}, 9.0)\nplot close`,
  topK: (a) => `v = vec.fill(5, 7.0)\nx = v.topK((q) -> q, ${a})\nplot close`,
  assertAt: (a) => `assert close > open at ${a}\nplot close`,
  rgb: (a) => `c = rgb(${a}, 0, 0)\ncolor bars: close > open ? c : c`,
  withField: (a) => `r = { f: math.log(close / open) }\nx = r with { f: ${a} }\nplot close`,
  delay: (a) => `x = close[${a}]\nplot close`,
  smaLen: (a) => `x = sma(close, ${a})\nplot close`,
  windowCap: (a) => `v = window(close, ${a})\nplot close`,
};
// verdicts attendus (le RECORD de campagne — chaque divergence future = un finding) :
//   ordinaux R6/R8 : meas→WARN, point→ErrArg ; handlers R7 : idem + dec→ceinture A11
//   (infer-CLEAN, l'unsup nommé « toFloat » vit au lowering — souveraineté collections) ;
//   routes [CallPoly] R3/R4 : point→ErrDim+valueIn ; comptes/délais : toute-mesure ErrDim.
const ADMISSION = {
  vIndex:     { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrArg', dec: 'ErrArg' },
  gather:     { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrArg', dec: 'ErrArg' },
  matAt:      { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrArg', dec: 'ErrArg' },
  dscale:     { lit: 'ok', num: 'ErrArg', ratio: 'ErrArg', lin: 'WARN', delta: 'WARN', point: 'ErrArg', dec: 'ErrArg' },
  dequeAt:    { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrArg', dec: 'ok' },
  treeParent: { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrArg', dec: 'ok' },
  setAt:      { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrArg', dec: 'ErrArg' },
  topK:       { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrArg', dec: 'ErrArg' },
  assertAt:   { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrDim', dec: 'ErrArg' },
  rgb:        { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrDim', dec: 'ErrArg' },
  withField:  { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'WARN', delta: 'WARN', point: 'ErrDim', dec: 'ErrArg' },
  delay:      { lit: 'ok', num: 'ErrTotal', ratio: 'ErrTotal', lin: 'ErrDim', delta: 'ErrDim', point: 'ErrDim', dec: 'ErrTotal' },
  smaLen:     { lit: 'ok', num: 'ok', ratio: 'ok', lin: 'ErrDim', delta: 'ErrDim', point: 'ErrDim', dec: 'ErrArg' },
  windowCap:  { lit: 'ok', num: 'ErrArg', ratio: 'ErrArg', lin: 'ErrArg', delta: 'ErrArg', point: 'ErrArg', dec: 'ErrTotal' },
};

test('units/closure §1 — TABLE D\'ADMISSION : 16 surfaces × 7 axes, chaque cellule au verdict du record (R6/R7/R8)', () => {
  for (const [sname, mk] of Object.entries(SURFACES)) {
    for (const [aname, a] of Object.entries(AX)) {
      assert.equal(cellOf(mk(a)), ADMISSION[sname][aname], `${sname} × ${aname}`);
    }
  }
});

test('units/closure §1b — INVARIANTS AGRÉGÉS : le POINT ne passe à AUCUN site num ; jamais un strip meas SILENCIEUX (§2 « never strips silently »)', () => {
  for (const [sname, row] of Object.entries(ADMISSION)) {
    assert.ok(row.point !== 'ok' && row.point !== 'WARN',
      `I-R5 violé : ${sname} admettrait un POINT (${row.point})`);
    for (const ax of ['lin', 'delta']) {
      assert.notEqual(row[ax], 'ok',
        `I-§2 violé : ${sname} stripperait un meas ${ax} en SILENCE`);
    }
  }
  // les seules admissions meas silencieuses du langage sont HORS de cette table, dans la
  // liste SOUVERAINE : le pending px UNTAGGED (privilège R72) et l'axe ASSET des lectures
  // Map/Set get/has/getOr (benign-read R96). L'ex-exception MEAS de ces lecteurs est CLOSE
  // depuis R14 ([CmpEq] §2 — la clé 3 km matchait l'entrée 3 m) : pinnée ci-dessous et
  // dans units-matrix « A14-R14 ».
});

test('units/closure §1c — LECTEURS D\'ÉGALITÉ (get/getOr/has Map+Set) : l\'axe MEAS de la clé gate, les axes non-meas inchangés (R14)', () => {
  const M = 'm2 = Map.empty(8).insert(unit.m(3.0), 100.0)\n';
  const READERS = {
    get: (k) => `${M}x = m2.get(${k})\nplot close`,
    getOr: (k) => `${M}x = m2.getOr(${k}, 0.0 - 1.0)\nplot close`,
    has: (k) => `${M}x = m2.has(${k})\nplot close`,
    setHas: (k) => `s = Set.empty(8).add(unit.m(3.0))\nx = s.has(${k})\nplot close`,
  };
  const KEYS = {
    same: ['unit.m(3.0)', 'ok'],
    lit: ['3.0', 'ok'],
    converted: ['toUnit(unit.km(0.003), m)', 'ok'],
    crossUnit: ['unit.km(3.0)', 'ErrDim'],
    crossFam: ['unit.kg(3.0)', 'ErrDim'],
    bareNum: ['math.log(close/open) * 0.0 + 3.0', 'ErrDim'],
  };
  for (const [rname, mk] of Object.entries(READERS)) {
    for (const [kname, [k, want]] of Object.entries(KEYS)) {
      assert.equal(cellOf(mk(k)), want, `${rname} × ${kname}`);
    }
  }
  // R15 — les rangées absentes de la table, verdicts adjugés au round :
  // clé-POINT (le chemin affine des lecteurs : même-échelle ok, cross-échelle/bit gatent)
  const P = 'mp = Map.empty(8).insert(unit.tempC(20.0), 1.0)\n';
  assert.equal(cellOf(`${P}x = mp.has(unit.tempC(21.0))\nplot close`), 'ok', 'point-key × même échelle');
  assert.equal(cellOf(`${P}x = mp.has(unit.tempF(70.0))\nplot close`), 'ErrDim', 'point-key × cross-échelle');
  assert.equal(cellOf(`${P}x = mp.has(unit.tempCDelta(2.0))\nplot close`), 'ErrDim', 'point-key × bit delta');
  // clé-COMPOSITE (m·s⁻¹)
  const C = 'sp = unit.m(3.0) / (time - time[1])\nmc = Map.empty(8).insert(sp, 1.0)\n';
  assert.equal(cellOf(`${C}x = mc.has(sp)\nplot close`), 'ok', 'composite × même map');
  assert.equal(cellOf(`${C}x = mc.has(unit.m(3.0))\nplot close`), 'ErrDim', 'composite × m nu');
  // conteneur VIDE : needForm tire en premier (le guard bot du gate = belt-and-suspenders)
  assert.equal(cellOf('x = Map.empty(8).has(unit.m(3.0))\nplot close'), 'ErrArg', 'conteneur vide → needForm');
  // le CONTRASTE 2-insert : linéaire WIDEN à l'insert (giver R100) puis le gate one-sided
  // bloque la collision RÉSIDUELLE (SOUND — l'échappatoire légitime = strip la requête) ;
  // POINT cross-échelle gate À L'INSERT (join-top, carve-out affine)
  const W = 'w = Map.empty(8).insert(unit.m(3.0), 1.0).insert(unit.km(2.0), 2.0)\n';
  assert.equal(cellOf(`${W}x = w.has(unit.m(3.0))\nplot close`), 'ErrDim', 'post-widen × requête meas → gate one-sided');
  assert.equal(cellOf(`${W}x = w.has(meas.value(unit.km(4.0)))\nplot close`), 'ok', 'post-widen × requête STRIPPÉE = le quick-fix');
  assert.equal(cellOf('w = Map.empty(8).insert(unit.tempC(3.0), 1.0).insert(unit.tempF(40.0), 2.0)\nplot close'), 'ErrDim', 'points cross-échelle → gate à l\'INSERT');
  // la véracité du CONSEIL (R15) : clé taggée → toUnit ; clé widené-NUE → meas.value
  const m1 = analyze('m2 = Map.empty(8).insert(unit.m(3.0), 100.0)\nx = m2.has(unit.km(3.0))\nplot close');
  assert.match(m1.diagnostics.find((d) => d.severity === 'error').message, /toUnit/, 'clé taggée → conseil toUnit');
  const m2 = analyze(`${W}x = w.has(unit.m(3.0))\nplot close`);
  assert.match(m2.diagnostics.find((d) => d.severity === 'error').message, /meas\.value/, 'clé widené-nue → conseil meas.value');
  // la souveraineté ASSET (R96) re-pinnée au banc : lecture cross-asset SILENCIEUSE
  assert.equal(cellOf('b = series("BTC")\ne = series("ETH")\nmb = Map.empty(8).insert(b.close, 1.0)\nx = mb.has(e.close)\nplot close'), 'ok', 'axe ASSET des lectures : benign-read R96 souverain');
  // ⚖ RULING OWNER 23/07 (supersède l'adjudication R16) : UNION-DÉDUP = GATE sur l'axe
  // MEAS — le dédup d'union est une décision [CmpEq] (R109 « dédup=gate ») et la preuve
  // métamorphique l'exigeait ({m2000,m500}∪{km2}=3 vs jumeau toUnit=2). L'axe ASSET
  // d'union garde son widen R100 ; l'union hétérogène VOULUE s'écrit explicitement
  // (toUnit / meas.value). Pins complets : units-matrix « RULING OWNER 23/07 ».
  assert.equal(cellOf('s1 = Set.empty(8).add(unit.m(1.0)).add(unit.m(2.0))\ns2 = Set.empty(8).add(unit.km(2.0))\nx = s1.union(s2)\nplot close'), 'ErrDim', 'union hétérogène meas : GATE (ruling owner 23/07)');
  // R20 — le gate est STRUCTUREL (measKeyGateOkDeep) : les clés record/vec imbriquant un
  // meas gatent aussi (la table KEYS ci-dessus n'exerçait QUE le scalaire — le trou de
  // couverture que le 3ᵉ tir de sceau a démasqué)
  assert.equal(cellOf('s = Set.empty(4).add({f: unit.m(3.0)})\nx = s.has({f: unit.m(3.0)})\nplot close'), 'ok', 'record-clé même-unité → ok');
  assert.equal(cellOf('s = Set.empty(4).add({f: unit.m(3.0)})\nx = s.has({f: unit.km(3.0)})\nplot close'), 'ErrDim', 'record-clé cross-unité → GATE (R20)');
  assert.equal(cellOf('s1 = Set.empty(4).add([unit.m(2.0)])\ns2 = Set.empty(4).add([unit.km(2.0)])\nx = s1.union(s2)\nplot close'), 'ErrDim', 'vec-clé cross-unité → GATE (R20)');
  // R22 — la rangée MULTI-champ à mismatch PARTIEL (le mutant .every→.some survivait :
  // toutes les rangées structurelles étaient mono-champ). UN champ cross gate.
  assert.equal(cellOf('s = Set.empty(4).add({a: unit.m(3.0), b: unit.m(4.0)})\nx = s.has({a: unit.m(3.0), b: unit.km(4.0)})\nplot close'), 'ErrDim', 'record MULTI-champ mismatch partiel → GATE (R22)');
  assert.equal(cellOf('s = Set.empty(4).add({a: unit.m(3.0), b: unit.m(4.0)})\nx = s.has({a: unit.m(3.0), b: unit.m(4.0)})\nplot close'), 'ok', 'record MULTI-champ tous-concordants → ok');
});

// ── §2 TABLE MAT PAR VERBE — la transformation d'unité de CHAQUE verbe (R4/R9/R11) ──────
const EL = { num: '4.0', lin: 'unit.m(4.0)', delta: 'unit.tempCDelta(4.0)', point: 'unit.tempC(4.0)' };
const M22 = (e) => `[[${e}, ${e}], [${e}, ${e}]]`;
const MAT_VERBS = {
  // COMPOSE (produits — wrappers stricts R4) : le point n'entre JAMAIS en produit
  scale:   { mk: (e) => `x = mat.scale(${M22(e)}, 2)\nplot close`,               num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  matMul:  { mk: (e) => `x = mat.matMul(${M22(e)}, ${M22(e)})\nplot close`,      num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  matVec:  { mk: (e) => `x = mat.matVec(${M22(e)}, [${e}, ${e}])\nplot close`,   num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  dotProd: { mk: (e) => `x = mat.dotProd([${e}, ${e}], [${e}, ${e}])\nplot close`, num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  outer:   { mk: (e) => `x = mat.outer([${e}, ${e}], [${e}, ${e}])\nplot close`, num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  det:     { mk: (e) => `x = mat.det(${M22(e)})\nplot close`,                    num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  inv:     { mk: (e) => `x = mat.inv(${M22(e)})\nplot close`,                    num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  solve:   { mk: (e) => `x = mat.solve(${M22(e)}, [${e}, ${e}])\nplot close`,    num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  lstsq:   { mk: (e) => `x = mat.lstsq(${M22(e)}, [${e}, ${e}])\nplot close`,    num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  // RÉDUCTEURS/DÉCOMPOSITIONS (R9) : arithmétique d'éléments — le point gate, delta/lin covariants
  trace:   { mk: (e) => `x = mat.trace(${M22(e)})\nplot close`,                  num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  norm:    { mk: (e) => `x = mat.norm(${M22(e)})\nplot close`,                   num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  lu:      { mk: (e) => `x = mat.lu(${M22(e)})\nplot close`,                     num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  qr:      { mk: (e) => `x = mat.qr(${M22(e)})\nplot close`,                     num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  eigSym:  { mk: (e) => `x = mat.eigSym(${M22(e)}, 32)\nplot close`,             num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  // HALVE (R11) : chol exige des exposants PAIRS — m/°C·delta IMPAIRS gatent (parité sqrt)
  chol:    { mk: (e) => `x = mat.chol(${M22(e)})\nplot close`,                   num: 'ok', lin: 'ErrDim', delta: 'ErrDim', point: 'ErrDim' },
  // ADDITIVE : addClass (point+point = Σλ=2 → refus franc au niveau kinds)
  add:     { mk: (e) => `x = mat.add(${M22(e)}, ${M22(e)})\nplot close`,         num: 'ok', lin: 'ok', delta: 'ok', point: 'ErrDim' },
  // SÉLECTIONS : flip/at PRÉSERVENT tout — le point y est LÉGAL (aucune arithmétique)
  flip:    { mk: (e) => `x = mat.flip(${M22(e)})\nplot close`,                   num: 'ok', lin: 'ok', delta: 'ok', point: 'ok' },
  atSel:   { mk: (e) => `x = mat.at(${M22(e)}, 0, 1)\nplot close`,               num: 'ok', lin: 'ok', delta: 'ok', point: 'ok' },
  // fft (R9) : sans-dim au sens de l'axe units AUSSI — toute mesure gate
  fft:     { mk: (e) => `x = mat.fft([${e}, ${e}])\nplot close`,                 num: 'ok', lin: 'ErrDim', delta: 'ErrDim', point: 'ErrDim' },
};

test('units/closure §2 — TABLE MAT PAR VERBE : compose/réduit/halve/sélectionne — le point n\'entre dans AUCUNE arithmétique (R4/R9/R11)', () => {
  for (const [vname, spec] of Object.entries(MAT_VERBS)) {
    for (const ax of ['num', 'lin', 'delta', 'point']) {
      assert.equal(cellOf(spec.mk(EL[ax])), spec[ax], `mat.${vname} × ${ax}`);
    }
  }
  // les cellules KIND porteuses (la transformation déclarée, pas seulement le verdict) :
  const k1 = analyze(`x = mat.trace(${M22(EL.lin)})\nplot close`);
  assert.equal(kindOf(k1, 'x'), 'meas[m]', 'trace PRÉSERVE (Σ deg-1)');
  const k2 = analyze(`x = mat.matMul(${M22(EL.lin)}, ${M22(EL.lin)})\nplot close`);
  assert.equal(kindOf(k2, 'x'), 'vec(vec(meas[m²], 2), 2)', 'matMul COMPOSE (m×m→m²)');
  const k3 = analyze('a = unit.m(2.0)*unit.m(2.0)\nx = mat.chol([[a]])\nplot close');
  assert.equal(kindOf(k3, 'x'), 'record{l: vec(vec(meas[m], 1), 1), ok: signal}', 'chol HALVE (m²→m)');
  const k4 = analyze(`x = mat.at(${M22(EL.point)}, 0, 1)\nplot close`);
  assert.equal(kindOf(k4, 'x'), 'meas[°C·point]', 'at SÉLECTIONNE (le point survit — aucune arithmétique)');
});

// ── §3 FAMILLE SANS-DIM (R10) — l'axe meas exclu de chaque classifieur ──────────────────
const SANSDIM = {
  distErf:  (a) => `x = dist.erf(${a})\nplot close`,
  optBisect: (a) => `x = opt.bisect((v) -> v*v - 2.0, ${a}, 10.0, 40)\nplot close`,
  finSharpe: (a) => `x = fin.sharpe([${a}, ${a}, ${a}])\nplot close`,
  finCvar:  (a) => `x = fin.cvar([${a}, ${a}, ${a}], 0.95)\nplot close`,
  bsSigma:  (a) => `x = fin.blackScholes(close/open, 1.02, 1.0, 0.05, ${a})\nplot close`,
  geomScale: (a) => `x = geom.scale({x: 1.0, y: 2.0}, ${a})\nplot close`,
  // round FINAL-R2 (finding 2, non-vacuité) : le gate impliedVol t/r (le hunk R10 jumeau de
  // blackScholes) n'était couvert par AUCUN test — le mutant « gate → false » survivait aux
  // 3 bancs (units-closure/units-matrix/table-domain, impliedVol n'y vivait qu'en littéraux)
  ivT: (a) => `x = fin.impliedVol(close/open, 1.02, 1.0, ${a}, 0.05, 40)\nplot close`,
  ivR: (a) => `x = fin.impliedVol(close/open, 1.02, 1.0, 1.0, ${a}, 40)\nplot close`,
};

test('units/closure §3 — FAMILLE SANS-DIM : num/ratio passent, TOUTE mesure gate (R10) ; volatility RIDE en témoin kind-correct', () => {
  for (const [sname, mk] of Object.entries(SANSDIM)) {
    assert.equal(cellOf(mk('math.log(close / open)')), 'ok', `${sname} × num nu`);
    assert.equal(cellOf(mk('unit.m(0.5)')), 'ErrDim', `${sname} × meas linéaire`);
    assert.equal(cellOf(mk('unit.tempC(0.5)')), 'ErrDim', `${sname} × POINT`);
  }
  // le CONTRASTE probant : volatility = famille stdev (δ, dims admises par design) — le tag
  // ride correctement, il ne gate NI ne strippe (re-adjudication R10)
  const wv = analyze('x = fin.volatility([unit.m(1.0), unit.m(2.0), unit.m(3.0)])\nplot close');
  assert.deepEqual(errsOf(wv), []);
  assert.equal(kindOf(wv, 'x'), 'meas[m]', 'volatility(m) → meas[m]');
  const wp = analyze('x = fin.volatility([unit.tempC(1.0), unit.tempC(2.0), unit.tempC(3.0)])\nplot close');
  assert.deepEqual(errsOf(wp), []);
  assert.equal(kindOf(wp, 'x'), 'meas[°C·delta]', 'volatility(point) → δ = °C·delta');
});

// ── §3b GEOM.BEZIER (round FINAL-R2, finding 1, classe R10) — le record z est STRUCTUREL :
//    le SEUL argument record-de-records du dispatch geom ; la liste vide de recOk laissait
//    un meas hand-buildé dans p0/c0/c1/p1 s'exécuter tag-strippé NON-covariant sur les 4
//    moteurs (bezierAt(p0.x=unit.m(1)).x = 1 vs unit.cm(100) = 100 pour la MÊME longueur)
//    quand les frères (scale/rotate/…) ET le constructeur bezier gataient. Mutants :
//    M-BEZ-EMPTYLIST (retour à la liste vide → toutes rangées meas rouges) · M-BEZ-DROP-P1
//    (un champ retiré de la liste → SA rangée rougit) · M-BEZ-NORECURSE (descente → true →
//    rangées meas rouges, ErrField reste vert). ────────────────────────────────────────────
const bezWith = (f, v) => {
  const b = { p0: '{x: 0.0, y: 0.0}', c0: '{x: 1.0, y: 1.0}', c1: '{x: 2.0, y: 2.0}', p1: '{x: 3.0, y: 3.0}' };
  if (f) b[f] = `{x: ${v}, y: 0.0}`;
  return `{p0: ${b.p0}, c0: ${b.c0}, c1: ${b.c1}, p1: ${b.p1}}`;
};

test('units/closure §3b — geom.bezier* : le gate §6b descend dans les 4 sous-records (uniformité R10)', () => {
  // le meas gate à CHAQUE champ (directionnel : retirer un nom de la liste = sa rangée rougit)
  for (const f of ['p0', 'c0', 'c1', 'p1']) {
    assert.equal(cellOf(`x = geom.bezierAt(${bezWith(f, 'unit.m(1.0)')}, 0.5)\nplot close`), 'ErrDim', `bezierAt × meas linéaire à ${f}`);
  }
  assert.equal(cellOf(`x = geom.bezierAt(${bezWith('p0', 'unit.tempC(20.0)')}, 0.5)\nplot close`), 'ErrDim', 'bezierAt × POINT');
  // les 3 autres consommateurs z partagent le gate (pin anti-régression par consommateur)
  assert.equal(cellOf(`x = geom.bezierBbox(${bezWith('c0', 'unit.m(1.0)')})\nplot close`), 'ErrDim', 'bezierBbox × meas');
  assert.equal(cellOf(`x = geom.bezierLen(${bezWith('c1', 'unit.m(1.0)')}, 8)\nplot close`), 'ErrDim', 'bezierLen × meas');
  assert.equal(cellOf(`x = geom.bezierSplit(${bezWith('p1', 'unit.m(1.0)')}, 0.5)\nplot close`), 'ErrDim', 'bezierSplit × meas');
  assert.equal(cellOf(`x = geom.nearestOnBezier({x: 1.0, y: 1.0}, ${bezWith('c0', 'unit.m(1.0)')}, 8)\nplot close`), 'ErrDim', 'nearestOnBezier × meas (5e consommateur z, S13d)');
  // la STRUCTURE aussi (la liste vide sautait même la PRÉSENCE) : champ manquant / non-record
  assert.equal(cellOf('x = geom.bezierAt({p0: {x: 0.0, y: 0.0}, c0: {x: 1.0, y: 1.0}, p1: {x: 3.0, y: 3.0}}, 0.5)\nplot close'), 'ErrField', 'bezier sans c1');
  assert.equal(cellOf('x = geom.bezierAt({p0: 5.0, c0: {x: 1.0, y: 1.0}, c1: {x: 2.0, y: 2.0}, p1: {x: 3.0, y: 3.0}}, 0.5)\nplot close'), 'ErrArg', 'bezier.p0 non-record');
  assert.equal(cellOf('x = geom.bezierAt(5.0, 0.5)\nplot close'), 'ErrArg', 'bezier non-record (inchangé)');
  // NON-sur-portée : le bezier tout-num passe aux 4 consommateurs + par le constructeur + split.left
  assert.equal(cellOf(`x = geom.bezierAt(${bezWith(null, '')}, 0.5)\nplot close`), 'ok', 'bezierAt tout-num');
  assert.equal(cellOf(`x = geom.bezierBbox(${bezWith(null, '')})\nplot close`), 'ok', 'bezierBbox tout-num');
  assert.equal(cellOf(`x = geom.bezierLen(${bezWith(null, '')}, 8)\nplot close`), 'ok', 'bezierLen tout-num');
  assert.equal(cellOf(`x = geom.bezierSplit(${bezWith(null, '')}, 0.5)\nplot close`), 'ok', 'bezierSplit tout-num');
  assert.equal(cellOf(`x = geom.nearestOnBezier({x: 1.0, y: 1.0}, ${bezWith(null, '')}, 8)\nplot close`), 'ok', 'nearestOnBezier tout-num (S13d)');
  const PIPE = 'bz = geom.bezier({x: 0.0, y: 0.0}, {x: 1.0, y: 1.0}, {x: 2.0, y: 2.0}, {x: 3.0, y: 3.0})\ns = geom.bezierSplit(bz, 0.5)\nx = geom.bezierAt(s.left, 0.5)\nplot close';
  assert.equal(cellOf(PIPE), 'ok', 'ctor → split → .left re-consommé : la clôture compositionnelle tient');
});

// ── §3c COHÉRENCE DIMENSIONNELLE fin/econ/layout (phase-finale R3) — la CLASSE du
//    finding-2 R2 généralisée : chaque gate « jumeau d'un frère testé » (÷ même-famille,
//    · défini, frame sans-dim) était CORRECT mais à ZÉRO filet — mutant « gate→false »
//    SURVIVANT aux 5 bancs (table-domain/units-closure/units-matrix/infer/def-precedence).
//    Énumération DÉRIVÉE DU CODE (tous les this.err ErrDim des dispatchs fin/econ/layout) :
//    cagr 6034 · drawdown/maxDrawdown 6044 · rollOls 6071 (les 2 côtés) · blackScholes
//    6092/6096 (déjà §3+table-domain) · impliedVol 6119 psk (ICI) / 6125 t-r (§3 R2) /
//    6129 maxIter (table-domain) · econ p·q 6163 (ICI) / p1÷p0 6165 (table-domain) /
//    fisher q1÷q0 6168 (ICI) · layout poids 6305 (table-domain) / frame 6315 (ICI).
//    Ceintures aval : rollOls 6075 (cov/vx) est VIVANTE-sous-mutation (le kind top coule à
//    travers divKindStrict si 6071 meurt — le CODE reste ErrDim, seul le MESSAGE change :
//    l'observable du gate amont est donc le message « )·δ( ») ; 6073 (δ(x)² top ∧ cov
//    défini) : aucun kind connu ne l'atteint — consignée, PAS de rangée morte. De même
//    econ 6165 rattrape p=points si 6163 meurt — le jumeau tueur est p=m×q=volume (p1÷p0
//    légal, p·q SEUL à tirer). Chemin meas-série = unit.X(math.log(close/open)) (les ctors
//    refusent price/volume). Mutants : M-CAGR · M-DD · M-ROLLOLS (message) · M-ECON-PQ ·
//    M-FISHER · M-IV-PSK · M-FRAME → chacun rougit SA rangée. ─────────────────────────────
test('units/closure §3c — cohérence dimensionnelle fin/econ/layout : chaque garde jumelle gagne son filet (classe R2-f2)', () => {
  const S = 'math.log(close / open)';
  // fin.cagr el÷el : le POINT gate, le LINÉAIRE covarie (m÷m sans-dim — croissance d'une longueur licite)
  assert.equal(cellOf(`x = fin.cagr(window(unit.tempC(${S}), 4))\nplot close`), 'ErrDim', 'cagr × point');
  assert.equal(cellOf(`x = fin.cagr(window(unit.m(${S}), 4))\nplot close`), 'ok', 'cagr × linéaire');
  // fin.drawdown/maxDrawdown x÷x (un site, deux verbes)
  assert.equal(cellOf(`x = fin.drawdown(unit.tempC(${S}))\nplot close`), 'ErrDim', 'drawdown × point');
  assert.equal(cellOf(`x = fin.maxDrawdown(unit.tempC(${S}))\nplot close`), 'ErrDim', 'maxDrawdown × point');
  assert.equal(cellOf(`x = fin.drawdown(unit.m(${S}))\nplot close`), 'ok', 'drawdown × linéaire');
  // fin.rollOls δ(y)·δ(x) indéfini — les DEUX côtés du produit ; l'observable du gate 6071
  // est le MESSAGE « )·δ( » (sous mutant, la ceinture 6075 « covar/var » garde le code ErrDim)
  const dm = (src) => { const r = analyze(src); const err = r.diagnostics.find((d) => d.severity === 'error'); return err ? err.message : null; };
  const mro = dm(`x = fin.rollOls(unit.tempC(${S}), volume, 5)\nplot close`);
  assert.ok(mro !== null && mro.includes(')·δ(') && mro.includes('indéfini'), `rollOls : le gate AMONT nomme le produit — vu ${mro}`);
  assert.equal(cellOf(`x = fin.rollOls(close, unit.tempC(${S}), 5)\nplot close`), 'ErrDim', 'rollOls × δ(price)·δ(point)');
  assert.equal(cellOf('x = fin.rollOls(close, volume, 5)\nplot close'), 'ok', 'rollOls num/num (beta)');
  // econ : p·q défini (gate AVANT p1÷p0) — le jumeau TUEUR est p=m (p1÷p0 légal, p·q seul à
  // tirer ; p=points ferait rattraper par 6165) ; fisher SEUL porte q1÷q0
  assert.equal(cellOf(`x = econ.laspeyres(window(unit.m(${S}), 3), window(unit.m(${S}), 3), window(volume, 3))\nplot close`), 'ErrDim', 'laspeyres × p·q indéfini (m × volume)');
  assert.equal(cellOf('x = econ.fisher(window(close, 3), window(open, 3), window(volume, 3), window(close, 3))\nplot close'), 'ErrDim', 'fisher × q1÷q0 incohérent (sinon 1.6705 silencieux vs 1.6667)');
  assert.equal(cellOf('x = econ.fisher(window(close, 3), window(open, 3), window(volume, 3), window(volume, 3))\nplot close'), 'ok', 'fisher cohérent');
  // fin.impliedVol p/s/k même famille (6119 — DISTINCT du t/r 6125 couvert §3 ivT/ivR)
  assert.equal(cellOf('x = fin.impliedVol(close, volume, open, 1.0, 0.05, 40)\nplot close'), 'ErrDim', 'impliedVol × p/s cross-famille (sinon σ=1e-9 silencieux)');
  assert.equal(cellOf(`x = fin.impliedVol(unit.tempC(${S}), unit.tempC(${S}), unit.tempC(${S}), 1.0, 0.05, 40)\nplot close`), 'ErrDim', 'impliedVol × p/s/k points');
  // layout FRAME par-champ (6315 — DISTINCT des poids 6305 couverts table-domain ; sinon
  // {lo:m(0),hi:m(6)}→[3,4] vs {lo:cm(0),hi:cm(600)}→[300,400] : non-covariance 100× byte-identique)
  assert.equal(cellOf('x = layout.partition([0.3, 0.7], {lo: unit.m(0.0), hi: unit.m(6.0)})\nplot close'), 'ErrDim', 'partition × frame linéaire');
  assert.equal(cellOf('x = layout.partition([0.3, 0.7], {lo: unit.tempC(0.0), hi: unit.tempC(6.0)})\nplot close'), 'ErrDim', 'partition × frame point');
  assert.equal(cellOf('x = layout.treemap([0.3, 0.7], {x: 0.0, y: 0.0, w: unit.m(4.0), h: 3.0})\nplot close'), 'ErrDim', 'treemap × frame linéaire');
  assert.equal(cellOf('x = layout.partition([0.3, 0.7], {lo: 0.0, hi: 6.0})\nplot close'), 'ok', 'partition frame lit');
});

// ── §5 RÉDUCTEURS DE TABLE (R26 — la 3ᵉ population de réducteurs, jamais croisée avec
//    l'axe meas en 25 rounds : le sum intégré court-circuitait vers dropFxPair sans la
//    sum-class ; sum(8×20 °C)→320 °F vs sum(8×68 °F)→544 °F, Δ=(n−1)·offset) ────────────
test('units/closure §5 — réducteurs de TABLE : la classe SUM gate le POINT aux 2 routes (parité kernel, K compris) ; mean/stdev/ordre corrects (R26)', () => {
  const T = (v) => `a = {k: 1.0, v: ${v}}.toTable(8)\n`;
  const AGG = (v, red) => `${T(v)}t = a.groupBy((r) -> r.k, maxGroups: 2).agg((g) -> { s: g.v.${red}() })\nplot close`;
  const ROLL = (v, red) => `${T(v)}x = a.rolling(v, 3, ${red})\nplot close`;
  assert.equal(cellOf(AGG('unit.tempC(20.0)', 'sum')), 'ErrDim', 'agg sum(point) → gate');
  assert.equal(cellOf(AGG('unit.tempK(300.0)', 'sum')), 'ErrDim', 'agg sum(K-point) → gate (la sum-class n\'a pas de carve-out K — parité kernel)');
  assert.equal(cellOf(ROLL('unit.tempC(20.0)', 'sum')), 'ErrDim', 'rolling sum(point) → gate (route mono)');
  // témoins directionnels (le mutant SUR-LARGE rougit ici) : delta/linéaire sum légal,
  // mean(point) = Σλ=1 légal, stdev(point) → δ, ordre préserve le point
  assert.equal(cellOf(AGG('unit.tempCDelta(2.0)', 'sum')), 'ok', 'sum(delta) → légal (dropFxPair)');
  assert.equal(cellOf(AGG('unit.m(2.0)', 'sum')), 'ok', 'sum(m) → légal');
  assert.equal(cellOf(AGG('unit.tempC(20.0)', 'mean')), 'ok', 'mean(point) Σλ=1 → légal');
  assert.equal(cellOf(ROLL('unit.tempC(20.0)', 'mean')), 'ok', 'rolling mean(point) → légal');
  assert.equal(cellOf(ROLL('unit.tempC(20.0)', 'stdev')), 'ok', 'rolling stdev(point) → δ légal');
  assert.equal(cellOf(AGG('unit.tempC(20.0)', 'highest')), 'ok', 'ordre(point) → préserve');
});

// ── §4 ANCRES DE VALEUR — la transformation déclarée est VRAIE au runtime (I7 compris) ──
test('units/closure §4 — ancres de valeur : COMPOSE (fold de collision exact) et HALVE (covariance ×100), interp≡wasm', () => {
  // COMPOSE : km×m → m² avec le fold ×1000 EXACT (la collision cross-symbole canonise)
  assert.equal(runValue('plot meas.value(unit.km(2) * unit.m(3))'), 6000, 'km(2)×m(3) = 6000 m²');
  // HALVE : chol covarie comme la MOITIÉ du degré — le même Gram en m vs cm : L ×100 (pas ×10000)
  const Lm = runValue('g = [[unit.m(2.0)*unit.m(2.0), unit.m(0.0)*unit.m(1.0)],[unit.m(0.0)*unit.m(1.0), unit.m(3.0)*unit.m(3.0)]]\nc = mat.chol(g)\nplot meas.value(c.l[0][0])');
  const Lcm = runValue('g = [[unit.cm(200.0)*unit.cm(200.0), unit.cm(0.0)*unit.cm(100.0)],[unit.cm(0.0)*unit.cm(100.0), unit.cm(300.0)*unit.cm(300.0)]]\nc = mat.chol(g)\nplot meas.value(c.l[0][0])');
  assert.ok(Math.abs(Lcm / Lm - 100) < 1e-9, `HALVE : L(cm)/L(m) = ${Lcm / Lm} ≠ 100`);
});

// ── §6 FOLD-LAMBDA (R27 — l'exemplaire λ des 3 populations, la classe SUM restée OUVERTE
//    après R26 : le fold-family typait l'accumulateur au kind du SEED sans point-fixe —
//    lit+point Σλ=1 légal UN pas, mais l'acc DEVIENT point dès l'itération 1 ⇒ Σλ=n au
//    runtime ; v.fold(0.0, +) sur [20,30,40]°C lu °F = 194 vs jumeau °F = 258, Δ=(n−1)·32.
//    Fix : foldAccFixpoint (infer) — la sonde anti-blanchiment ne tire QUE sur la montée
//    meas-POINT silencieuse (re-frappe du pas à acc:=jb, diags capturés-jetés ; commit si
//    la re-frappe erre OU pend Σλ∉{0,1}) ; toute autre montée garde la loi une-passe
//    byte-identique (px WarnAffine souverain A9, containers marqueurs, effacements R41). ──
test('units/closure §6 — FOLD-LAMBDA : le seed lit ne blanchit la SUM sur AUCUNE des 15 routes à accumulateur ; sélection/lin/delta/px/containers = loi une-passe (R27/R28)', () => {
  const VEC = 'v = [unit.tempC(20.0), unit.tempC(30.0)]\n';
  const TREE = 'tr = Tree.node(unit.tempC(20.0), Tree.node(unit.tempC(30.0)))\n';
  // LA TABLE DES 15 ROUTES — seed LIT × éléments °C·point × pas Σ ⇒ ErrDim (le pending
  // Σλ=2 de la re-frappe est FIGÉ au point-fixe ; parité kernel sur les 3 populations).
  // tree.fold/scanUp : HORS-CLASSE par forme (catamorphisme sans seed — aucun slot à
  // blanchir ; leur point-fixe kidResults leur est propre, sondé S2.5).
  const GATE = [
    ['kernel scan', 'x = scan(0.0, (p) -> p + unit.tempC(1.0))\nplot close'],
    ['kernel stateful (record profond)', 'st = stateful({s: 0.0, n: 0}, (p, bar) -> {s: p.s + unit.tempC(20.0), n: p.n + 1})\nplot close'],
    ['vec.fold UFCS', VEC + 'x = v.fold(0.0, (a, b) -> a + b)\nplot close'],
    ['fold PRÉFIXE (route R115)', VEC + 'x = fold(v, 0.0, (a, b) -> a + b)\nplot close'],
    ['vec.scan UFCS', VEC + 'x = v.scan(0.0, (a, b) -> a + b)\nplot close'],
    ['vec.scan ns', VEC + 'x = vec.scan(v, 0.0, (a, b) -> a + b)\nplot close'],
    ['loop', 'x = loop(3, 0.0, (a) -> a + unit.tempC(1.0))\nplot close'],
    ['Deque.fold', 'd = Deque.of([unit.tempC(20.0), unit.tempC(30.0)])\nx = d.fold(0.0, (a, e) -> a + e)\nplot close'],
    ['Map.fold', 'm = Map.empty(4).insert(1.0, unit.tempC(20.0))\nx = m.fold(0.0, (a, e) -> a + e.val)\nplot close'],
    ['Set.fold', 's = Set.of([unit.tempC(20.0), unit.tempC(30.0)])\nx = s.fold(0.0, (a, k) -> a + k)\nplot close'],
    ['tree.scanDown', TREE + 'x = tr.scanDown(0.0, (p, val) -> p + val)\nplot close'],
    ['tree.scanDownBatch', TREE + 'x = tr.scanDownBatch(0.0, (p, val, kids) -> kids.map((k) -> p + val))\nplot close'],
    ['table agg.foldAgg', 'a = {k: 1.0, v: unit.tempC(20.0)}.toTable(8)\ng = a.groupBy((r) -> r.k, maxGroups: 2).agg((g) -> {s: g.v.foldAgg(0.0, (ac, x) -> ac + x)})\nplot close'],
    ['table windowJoin.foldAgg', 'l = {time: time, k: 1.0}.toTable(8)\nr = {time: time, v: unit.tempC(20.0)}.toTable(8)\nj = l.windowJoin(r, key: time, lo: 0.0 - 300.0, hi: 0.0, agg: (g) -> {s: g.v.foldAgg(0.0, (ac, x) -> ac + x)}, maxInWindow: 4)\nplot close'],
    // R28 : la 15ᵉ route — l'ANAMORPHISME (Tree.unfold) : les kid-seeds re-nourrissent le
    // pas, c'est un accumulateur (R27 n'avait exclu que les catamorphismes sans seed).
    ['Tree.unfold (anamorphisme R28)', 't = Tree.unfold(0.0, (s) -> { value: s + unit.tempC(1.0), kids: [s + unit.tempC(1.0)] }, 4)\nplot close'],
  ];
  for (const [route, src] of GATE) assert.equal(cellOf(src), 'ErrDim', `${route} : seed lit × Σ point ⇒ ErrDim (blanchiment fermé)`);
  // MÉTAMORPHIQUE : les jumeaux °C/°F du programme-dommage (194 vs 258 avant fix) sont
  // rejetés IDENTIQUEMENT — le verdict ne dépend pas de l'unité du point.
  assert.equal(cellOf('v = [unit.tempF(68.0), unit.tempF(86.0)]\nx = v.fold(0.0, (a, b) -> a + b)\nplot close'), 'ErrDim', 'jumeau °F : même verdict que °C');
  // FRONTIÈRE (le mutant SUR-LARGE rougit ici) — chaque famille de montée LÉGALE garde
  // sa loi une-passe : sélection Σλ=1, covariants lin/delta, px souverain, containers.
  assert.equal(cellOf(VEC + 'x = v.fold(0.0, (a, b) -> a > b ? a : b)\nplot close'), 'ok', 'MAX ternaire (sélection Σλ=1) : légal');
  assert.equal(cellOf('v = [unit.m(2.0), unit.m(3.0)]\nx = v.fold(0.0, (a, b) -> a + b)\nplot close'), 'ok', 'Σ lin m : légal (covariant)');
  assert.equal(cellOf('v = [unit.tempCDelta(2.0), unit.tempCDelta(3.0)]\nx = v.fold(0.0, (a, b) -> a + b)\nplot close'), 'ok', 'Σ delta °C : légal (covariant)');
  assert.equal(cellOf('tr2 = Tree.node(unit.tempCDelta(2.0), Tree.node(unit.tempCDelta(3.0)))\nx = tr2.scanDownBatch(0.0, (p, val, kids) -> kids.map((k) -> p + val))\nplot close'), 'ok', 'scanDownBatch delta : légal');
  assert.equal(cellOf('x = scan(unit.tempC(20.0), (p) -> p + unit.tempCDelta(1.0))\nplot close'), 'ok', 'scan point-seed + pas delta : légal (l\'idiome trajectoire)');
  assert.equal(cellOf('f = fold(window(close, 20), 0, (acc, x) -> acc + x)\nplot close'), 'ok', 'Σ price lit-seed : axe px SOUVERAIN (jamais sondé) — kind price, loi une-passe');
  assert.equal(cellOf('st = stateful({m: Map.empty(6), n: 0}, (p, bar) -> {m: p.m.update(math.round(bar.close / 2), (q) -> nz(q, 0) + 1), n: p.n + 1})\nplot st.n'), 'ok', 'container-état (clé map enseignée une-shot) : jamais sondé');
  // pré-gates : les seeds NON-lit gardent leurs messagers d'origine (la sonde n'y passe pas)
  assert.equal(cellOf(VEC + 'x = v.fold(norm(close), (a, b) -> a + b)\nplot close'), 'ErrDim', 'num-seed × point : gate pré-R27 intact');
  assert.equal(cellOf(VEC + 'x = v.fold(unit.tempC(0.0), (a, b) -> a + b)\nplot close'), 'ErrDim', 'point-seed × Σ point : Σλ=2 pré-R27 intact');
  // l'effacement DIAGNOSTIQUÉ reste la loi une-passe (le join parle ⇒ jamais de sonde)
  const rEff = analyze('y = fold(window(close, 4), close, (a, x) -> volume)\nplot close');
  assert.ok(warnsOf(rEff).includes('WarnBranchDim'), 'effacement price⊔volume : WarnBranchDim au site (R41) — inchangé');
  // ANCRE DE VALEUR (I7 interp≡wasm par runValue) : la Σ LÉGALE vaut sa somme exacte
  assert.equal(runValue('v = [unit.m(2.0), unit.m(3.0)]\nplot meas.value(v.fold(0.0, (a, b) -> a + b))'), 5, 'Σ m runtime = 5 exact (I7)');

  // ── R28b/R28c — le RE-NOURRISSAGE d'unfold est une décision d'ÉGALITÉ (SSOT
  //    measKeyGateOkDeep : le ⊔ élargit les tags meas ≠ vers num sans jamais rendre ⊤ —
  //    « safety never rests on ⊔ » ; unfold(m, kids kg) admis = valueIn cm de 100 d'un
  //    KILOGRAMME) ; et l'adoption meas-gagnante RE-FRAPPE le pas (el passe-0 périmé :
  //    Tree(lit) sur des valeurs m runtime). px/asset : JAMAIS re-frappé (loi passe-0). ──
  assert.equal(cellOf('t = Tree.unfold(unit.m(1.0), (s) -> { value: s, kids: [unit.kg(1.0)] }, 4)\nplot close'), 'ErrDim', 'unfold xfam m/kg : identité de mesure exigée au re-nourrissage');
  assert.equal(cellOf('t = Tree.unfold(unit.m(1.0), (s) -> { value: s, kids: [unit.km(1.0)] }, 4)\nplot close'), 'ErrDim', 'unfold xscale m/km : idem (réconciliation toUnit explicite)');
  assert.equal(cellOf('t = Tree.unfold(norm(close), (s) -> { value: s, kids: [unit.m(1.0)] }, 4)\nplot close'), 'ErrDim', 'unfold one-sided num-seed × kids-m : gate (l\'opérande non-taggé doit être taggé, §2)');
  assert.equal(cellOf('t = Tree.unfold(unit.m(1.0), (s) -> { value: s, kids: [norm(close)] }, 4)\nplot close'), 'ErrDim', 'unfold one-sided m-seed × kids-nus : gate');
  assert.equal(cellOf('t = Tree.unfold({a: unit.m(1.0)}, (s) -> { value: s.a, kids: [{a: unit.kg(1.0)}] }, 4)\nplot close'), 'ErrDim', 'unfold record PROFOND {a:m} vs {a:kg} : gate récursif (leçon R20)');
  assert.equal(cellOf('t = Tree.unfold(unit.tempC(20.0), (s) -> { value: s, kids: [unit.tempCDelta(1.0)] }, 4)\nplot close'), 'ErrDim', 'unfold bit point-seed × kids-delta-PUR : gate (le λ relirait un delta comme point)');
  assert.equal(cellOf('t = Tree.unfold(0.0, (s) -> { value: s, kids: [s * unit.m(1.0)] }, 4)\nplot close'), 'ErrDim', 'unfold MULTIPLICATIF m→m²→m³ : le re-nourrissage ne stabilise jamais — rejet franc (pré-fix : tag m menteur dès la profondeur 2)');
  // frontières unfold : adoption lit LÉGALE avec el HONNÊTE (re-frappé au seed réconcilié),
  // trajectoire, px souverain (jamais re-frappé — loi passe-0 byte-identique), lit pur
  const rAdopt = analyze('t = Tree.unfold(0.0, (s) -> { value: s, kids: [unit.m(1.0)] }, 4)\nplot close');
  assert.deepEqual(errsOf(rAdopt), [], 'unfold lit-seed × kids-m : adoption légale');
  assert.equal(kindOf(rAdopt, 't'), 'Tree(meas[m], 4)', 'R28c : el HONNÊTE meas[m] (le passe-0 rendait Tree(lit) sur des valeurs m runtime)');
  assert.equal(cellOf('t = Tree.unfold(unit.tempC(20.0), (s) -> { value: s, kids: [s + unit.tempCDelta(1.0)] }, 4)\nplot close'), 'ok', 'unfold trajectoire point + pas delta : légal (kid-seeds restent point)');
  const rPx = analyze('t = Tree.unfold(0.0, (s) -> { value: s + close, kids: [s + close] }, 4)\nplot close');
  assert.deepEqual(errsOf(rPx), [], 'unfold px Σ price : SOUVERAIN A9 — jamais re-frappé, loi passe-0');
  assert.equal(cellOf('t = Tree.unfold(1.0, (s) -> { value: s * 2, kids: [s * 2] }, 4)\nplot close'), 'ok', 'unfold lit pur : légal inchangé');
  // ancre runtime : l'adoption re-frappée est VRAIE au runtime (I7) — kids m, nœud[1] = 1 m
  assert.equal(runValue('t = Tree.unfold(0.0, (s) -> { value: s, kids: [s + unit.m(1.0)] }, 4)\nf = t.flatten()\nplot meas.valueIn(f[1], cm)'), 100, 'unfold adoption m : nœud[1] = 1 m = 100 cm exact (I7)');

  // ── R30 — le DECOY : le déclencheur est POSITIONNEL (measGainedDeepK), un frère point
  //    dans le seed record ne masque PAS le champ lit-seedé qui somme (la comparaison
  //    whole-kind ∃-récursée re-ouvrait la classe SUM entière : {sum: 0.0, last: tempC(0)}
  //    sommait Σλ=n en silence, jumeaux °C/°F 7/12/17 vs 24.78/47.56, 5 moteurs d'accord).
  assert.equal(cellOf('s = scan({sum: 2.0, last: unit.tempC(0.0)}, (p) -> {sum: p.sum + unit.tempC(5.0), last: p.last})\nplot close'), 'ErrDim', 'R30 scan : decoy point ne masque pas la SUM lit-seedée');
  assert.equal(cellOf('st = stateful({sum: 0.0, last: unit.tempC(0.0), n: 0}, (p, bar) -> {sum: p.sum + unit.tempC(5.0), last: p.last, n: p.n + 1})\nplot close'), 'ErrDim', 'R30 stateful : idem (record 3 champs)');
  assert.equal(cellOf('v = [unit.tempC(20.0), unit.tempC(30.0)]\nx = v.fold({sum: 0.0, last: unit.tempC(0.0)}, (a, b) -> {sum: a.sum + b, last: b})\nplot close'), 'ErrDim', 'R30 vec.fold : idem (route accJoin)');
  assert.equal(cellOf('t = Tree.unfold({sum: 0.0, last: unit.tempC(0.0)}, (s) -> {value: s.sum + unit.tempC(1.0), kids: [{sum: s.sum + unit.tempC(1.0), last: s.last}]}, 4)\nplot close'), 'ErrDim', 'R30 unfold : decoy ne désarme pas la re-frappe anamorphisme');
  // frontière decoy : les idiomes légaux à frère point restent CLEAN (le détecteur ne tire
  // qu'aux POSITIONS gagnantes ; une position point→point n'est pas « gagnée »)
  assert.equal(cellOf('s = scan({best: 0.0, ref: unit.tempC(0.0)}, (p) -> {best: p.best > unit.tempC(5.0) ? p.best : unit.tempC(5.0), ref: p.ref})\nplot close'), 'ok', 'R30 sélection MAX + decoy : légale (Σλ=1)');
  assert.equal(cellOf('s = scan({sum: 0.0, ref: unit.tempC(0.0)}, (p) -> {sum: p.sum + unit.tempCDelta(5.0), ref: p.ref})\nplot close'), 'ok', 'R30 delta-accum + decoy : légal (covariant)');
  assert.equal(cellOf('s = scan({m: unit.tempC(10.0), ref: unit.tempC(0.0)}, (p) -> {m: (p.m + unit.tempC(20.0)) / 2, ref: p.ref})\nplot close'), 'ok', 'R30 midpoint Σλ=1 + decoy : légal');
  assert.equal(cellOf('s = scan({last: unit.tempC(0.0), n: 0.0}, (p) -> {last: unit.tempC(5.0), n: p.n + 1})\nplot close'), 'ok', 'R30 point PORTÉ (remplacé, jamais sommé) + compteur : légal');

  // ── R31 — le slot VALEUR des verbes d'ÉCRITURE vec (setAt/update/push) : écrire ≡
  //    CONSTRUIRE, l'el rendu est le JOIN littéral (le ret verbatim mistaggait : °F écrit
  //    dans un vec °C lu 212 au lieu de 100, m dans km ×1000 — 5 moteurs d'accord, 0
  //    diagnostic ; R79-Z2 n'avait fermé que le slot INDEX). Carve-outs souverains :
  //    dec + bundle restent infer-clean (belt lowering, loi deux-tiers R26-Z6). ──
  assert.equal(cellOf('v = [unit.tempC(0.0), unit.tempC(100.0)]\nw = v.setAt(1, unit.tempF(100.0))\nplot close'), 'ErrDim', 'R31 setAt : °F dans un vec °C — point-⊤ nommé (miroir littéral §1.4)');
  assert.equal(cellOf('v = [unit.tempC(0.0), unit.tempC(100.0)]\nw = v.update(0, (p) -> unit.tempF(50.0))\nplot close'), 'ErrDim', 'R31 update : le ret du λ joint l\'el');
  assert.equal(cellOf('v = [unit.tempC(0.0)]\nw = v.push(unit.tempF(1.0))\nplot close'), 'ErrDim', 'R31 push : idem');
  assert.equal(cellOf('v = [unit.tempC(0.0)]\nw = vec.setAt(v, 0, unit.tempF(1.0))\nplot close'), 'ErrDim', 'R31 route PRÉFIXE : même sig, même gate (leçon R115)');
  // CONTRESEING owner R4 (2026-07-24) — AMENDEMENT : le strip-vers-num « honnête » de R31
  // (mieux que le mistag ret-verbatim qu'il remplaçait) est remplacé par le GATE miroir-±
  // (m+km = ErrDim, même axe autre échelle — le join silencieux était la famille R41
  // d'effacement, flaggée R5) ; remède nommé toUnit. Le jumeau CONVERTI reste légal.
  const rWiden = analyze('v = [unit.km(1.0), unit.km(2.0)]\nw = v.setAt(0, unit.m(5.0))\nplot close');
  assert.deepEqual(errsOf(rWiden), ['ErrDim'], 'R31-amendé m dans km : gate axe MESURE (miroir ±, contreseing R4)');
  assert.equal(cellOf('v = [unit.km(1.0), unit.km(2.0)]\nw = v.setAt(0, toUnit(unit.m(5.0), km))\nplot close'), 'ok', 'R31-amendé : le jumeau toUnit(m→km) passe (remède nommé)');
  const rAdopt31 = analyze('v = [0.0, 0.0]\nw = v.setAt(0, unit.tempC(5.0))\nplot close');
  assert.deepEqual(errsOf(rAdopt31), [], 'R31 point dans vec lit : adoption légale');
  assert.equal(kindOf(rAdopt31, 'w'), 'vec(meas[°C·point], 2)', 'R31 : l\'el adopte (miroir littéral [0.0, tempC])');
  assert.equal(cellOf('v = [unit.tempC(0.0), unit.tempC(100.0)]\nw = v.setAt(1, unit.tempC(50.0))\nplot close'), 'ok', 'R31 même échelle : légal');
  assert.equal(cellOf('v = [unit.m(1.0), unit.m(2.0)]\nw = v.update(0, (p) -> p + unit.m(1.0))\nplot close'), 'ok', 'R31 update el-préservant : légal');
  // carve-outs deux-tiers : dec et bundle restent INFER-CLEAN (le belt notBundle du
  // lowering les rejette — pins S1d/T7a-R26 souverains inchangés)
  assert.deepEqual(errsOf(analyze('plot vec.push([1, 2], 1.5d)[0]')), [], 'R31 carve-out DEC : infer-clean (ceinture A11 au lowering)');
  assert.deepEqual(errsOf(analyze('plot vec.push([1, 2], {a: 1})[0]')), [], 'R31 carve-out BUNDLE : infer-clean (frontière-de-plan au lowering)');
  // ancre runtime I7 : l'écriture même-échelle est VRAIE (°C écrit, °F lu = conversion exacte)
  assert.equal(runValue('v = [unit.tempC(0.0), unit.tempC(100.0)]\nw = v.setAt(1, unit.tempC(50.0))\nplot meas.valueIn(w[1], F)'), 122, 'R31 : écrire 50 °C, lire 122 °F exact (I7)');
});

// ── §7 CONTRESEING R4 (owner 2026-07-24) — le mur measMathHook exempté des rets
//    PASS-THROUGH (structurel : probe ≡ args[0].kind par référence, plus de liste de noms)
//    et l'ÉCRITURE gatée au miroir-± sur l'axe MESURE (le join dégradait sans top :
//    join(price, meas)=quantity, join(ratio, meas)=num — silencieux ; le mur masquait le
//    cas dim avec le message momentum MENTEUR et laissait le cas ratio/num passer). Le LIT
//    adopte (miroir §1.4), bot adopte, même-tag passe, axes non-meas INCHANGÉS. Mutants :
//    M-ELWRITE-NOMEASGATE (gate → false : rangées writers rouges) · M-WALL-NAMELIST
//    (exemption re-restreinte à sortBy/topK : rangées selectors + matrix-uniforme rouges). ──
test('units/closure §7 — R4 : écrire = joindre au ± (axe meas gaté, lit adopte) ; selectors exemptés du mur', () => {
  // WRITERS — le gate honnête neuf, les 3 verbes, les 2 sens
  assert.equal(cellOf('w = window(close, 4)\ns = vec.setAt(w, 1, unit.m(1.0))\nplot s[0]'), 'ErrDim', 'setAt m→price-vec (ex-mur menteur) : axe MESURE nommé');
  assert.equal(cellOf('w = window(close / open, 4)\ns = vec.setAt(w, 1, unit.m(1.0))\nplot s[0]'), 'ErrDim', 'setAt m→ratio-vec (ex-SILENCIEUX) : le trou non-dim est fermé');
  assert.equal(cellOf('w = window(close, 4)\ns = vec.update(w, 1, (x) -> unit.m(1.0))\nplot s[0]'), 'ErrDim', 'update λ→m sur price-vec');
  assert.equal(cellOf('v = [unit.m(1.0), unit.m(2.0)]\ns = v.push(close)\nplot s[0]'), 'ErrDim', 'push price→m-vec (le sens INVERSE gate aussi)');
  // ADOPTIONS et covariance — non-sur-portée
  assert.equal(cellOf('v = [unit.m(1.0), unit.m(2.0)]\ns = v.push(3.0)\nplot s[0]'), 'ok', 'lit→m-vec : adopte (miroir §1.4)');
  assert.equal(cellOf('v = [1.0, 2.0]\ns = vec.setAt(v, 0, unit.m(5.0))\nplot s[0]'), 'ok', 'm→lit-vec : adopte');
  assert.equal(cellOf('v = [unit.m(1.0), unit.m(2.0)]\ns = v.push(unit.m(3.0))\nplot s[0]'), 'ok', 'même-tag : covariant');
  assert.equal(cellOf('w = window(close, 4)\ns = vec.setAt(w, 1, math.log(close / open))\nplot s[0]'), 'ok', 'num→price-vec : axe non-meas STRICTEMENT inchangé (join d\'origine)');
  // SELECTORS — le mur ne ment plus (la valeur ne contribue jamais à la sortie)
  assert.equal(cellOf('w = window(close, 4)\ns = vec.where(w, (x) -> unit.m(1.0))\nplot s[0]'), 'ok', 'where meas-pred sur price-vec : exempté (précédent num-pred lâche)');
  assert.equal(cellOf('w = window(close, 4)\ns = vec.mask(w, unit.m(1.0))\nplot s[0]'), 'ok', 'mask meas-scalaire : infer-clean, la ceinture « attend un vec » du lowering juge');
  // CONTRÔLE — les vraies familles pinnées construisent un kind NEUF : le mur reste
  const eMom = analyze('x = momentum(unit.m(math.log(close / open)), 5)\nplot close');
  assert.ok(errsOf(eMom).includes('ErrDim'), 'momentum × meas : le mur tient (réf ≠)');
});

// ── §8 SQRT-DIM (batch B item c, contreseing 2026-07-24 — AMENDEMENT R112 côté sqrt) :
//    les exposants PAIRS halvent (miroir scalaire du sqrtElKind de chol §5.2, SSOT
//    sqrtDimEven — « pt tombe » : sqrt(P²)=LEVEL, la sémantique stdev/dispersion) ; les
//    IMPAIRS gardent le ride R112 (famille H3 — √P n'a pas de grammaire). POW reste R118
//    scellé (ride) — candidat symétrique consigné owner, PAS amendé. Mutant M-SQRT-NOHALVE
//    (branche dim du ret retirée → rangées paires rouges). ────────────────────────────────
test('units/closure §8 — sqrt : exposants pairs halvés (P²→level, P⁴→P², V²→volume) ; impairs = ride R112 ; nu ≡ qualifié', () => {
  const kOf = (src) => { const r = analyze(src); assert.deepEqual(errsOf(r), [], src); return kindOf(r, 'x'); };
  assert.equal(kOf('x = sqrt(close * close)\nplot x'), 'level', 'P² → level (pt tombe, précédent chol)');
  assert.equal(kOf('x = sqrt(close * close * close * close)\nplot x'), 'dim[P^2]', 'P⁴ → P²');
  assert.equal(kOf('x = sqrt(volume * volume)\nplot x'), 'volume', 'V² → volume');
  assert.equal(kOf('x = sqrt(close)\nplot x'), 'price', 'P impair : ride R112 inchangé');
  assert.equal(kOf('x = sqrt(close * volume)\nplot x'), 'pv', 'P·V (2 impairs) : ride');
  assert.equal(kOf('x = sqrt(math.log(close / open))\nplot x'), 'num', 'num : inchangé');
  assert.equal(kOf('x = math.sqrt(close * close)\nplot x'), 'level', 'qualifié ≡ nu (SSOT prélude T2)');
});

// ── §9 POW MAP^K (consigné-1, GO owner 2026-07-24 — CONFORMITÉ §4.6.3 « pow(x, n:lit)
//    scale les exposants », le dernier rideur de l'axe dim après ×/sqrt) : exposant CONST
//    à e·k ENTIERS ⇒ scalés (2 ⇒ P², −1 ⇒ P⁻¹, 0.5 sur pairs ⇒ subsume sqrt, 0 ⇒ num) ;
//    non-const/fractionnaire-irreprésentable ⇒ ride R118 (dont le CŒUR — jamais joindre
//    base⊔exposant — est intact) ; pt tombe, asset préservé (cross-actif gate toujours,
//    asset.test:2153). L'axe MEAS était DÉJÀ map^k (measScaleTag) — contrôle. Mutant
//    M-POW-NOSCALE (bras dim off → rangées rouges). ─────────────────────────────────────
test('units/closure §9 — pow : exposants dim scalés (loi ≡ ×) ; ride R118 aux irreprésentables ; meas inchangé', () => {
  const kOf = (src) => { const r = analyze(src); assert.deepEqual(errsOf(r), [], src); return kindOf(r, 'x'); };
  assert.equal(kOf('x = pow(close, 2.0)\nplot x'), kOf('x = close * close\nplot x'), 'pow(P,2) ≡ P·P (la loi métamorphique des kinds)');
  assert.equal(kOf('x = pow(close, 2.0)\nplot x'), 'dim[P^2]', '… = dim[P^2]');
  assert.equal(kOf('x = pow(close, -1.0)\nplot x'), 'dim[P^-1]', 'k=−1 : inversion (≡ 1/close)');
  assert.equal(kOf('x = pow(close * close, 0.5)\nplot x'), 'level', 'k=0.5 sur P² : subsume sqrt (level, pt tombe)');
  assert.equal(kOf('x = pow(close, 0.0)\nplot x'), 'num', 'k=0 : sans-dimension');
  assert.equal(kOf('x = pow(close, 0.5)\nplot x'), 'price', 'P^0.5 irreprésentable : ride R112/R118 (famille H)');
  assert.equal(kOf('n = math.round(close / open)\nx = pow(close, n)\nplot x'), 'price', 'exposant NON-const : ride R118 pinné');
  assert.equal(kOf('x = pow(math.log(close / open), 2.0)\nplot x'), 'num', 'base num : inchangé');
  assert.equal(kOf('x = pow(unit.m(math.log(close / open)), 2.0)\nplot x'), 'meas[m²]', 'axe MEAS : measScaleTag inchangé (déjà map^k)');
  assert.equal(kOf('x = math.pow(close, 2.0)\nplot x'), 'dim[P^2]', 'qualifié ≡ nu');
  assert.equal(kOf('x = close.pow(2.0)\nplot x'), 'dim[P^2]', 'UFCS ≡ nu (3ᵉ habit)');
});
