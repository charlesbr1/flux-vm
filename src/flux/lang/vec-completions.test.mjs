// src/flux/lang/vec-completions.test.mjs — S1 flux-collections : complétions `vec`
// (push/pop/first/last/slice + count/isEmpty/isFull/cap + zip/scan) et abaissement
// is_na/is_some (DESIGN-flux-collections §3.1, SSOT lang §4.6.3, note as-built §6).
//
// Architecture A1 (note §2) : réseaux d'ops scalaires EXISTANTES construits au lowering,
// ZÉRO op runtime neuve ⇒ I7 (interp ≡ live ≡ wasm) hérité par construction. On prouve ici :
//   — les LOIS du doc, verbatim (tests nommés « L-… ») ;
//   — les matrices d'états (vide / 1 / plein / troué-interne / doublons) ;
//   — les hostiles (na, ±0, ±Inf, ties) ;
//   — le fuzz seedé vs oracle naïf embarqué ;
//   — les goldens de COMPTE DE NŒUDS (le coût §6 devient une régression détectable) ;
//   — la byte-identité u64 des 3 moteurs (batch ≡ live ≡ wasm), harnais extrema-deque.
// Run : node --test --experimental-strip-types src/flux/lang/vec-completions.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';

// ── harnais (idiomes collections.test.mjs / extrema-deque.test.mjs) ─────────

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { prog, inf, errs: inf.diagnostics.filter((d) => d.severity === 'error') };
}
function dagOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.deepEqual(res.unsupported, [], `lowering : ${src}`);
  assert.ok(res.dag, `dag : ${src}`);
  return res.dag;
}
/** messages d'erreur infer (le programme DOIT être rejeté à l'infer). */
function inferErrsOf(src) {
  const { errs } = compile(src);
  assert.ok(errs.length > 0, `infer devait rejeter : ${src}`);
  return errs.map((d) => `[${d.code}] ${d.message}`).join(' | ');
}
/** unsup/diags du lowering (le programme passe l'infer puis est rejeté proprement). */
function unsupOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `dag null attendu : ${src}`);
  return res.unsupported.map((u) => u.what).join(' | ') + ' ' + res.diagnostics.map((d) => d.message).join(' | ');
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColBytes(got, want, what) {
  const ug = u64(got), uw = u64(want);
  assert.equal(ug.length, uw.length, `${what} : longueurs`);
  for (let i = 0; i < ug.length; i++) {
    assert.equal(ug[i], uw[i], `${what} (barre ${i}) : ${got[i]} ≠ ${want[i]}`);
  }
}
/** LES 3 MOTEURS sur les mêmes données — byte-compare wasm≡batch et live≡batch sur TOUTES
 *  les colonnes de TOUS les sinks, puis rend les colonnes batch (pour les asserts d'oracle). */
function run3(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const c = compileDagWasm(dag, { capacity: data.close.length });
  assert.ok(c.ok, `wasm compile (${what}) : ${c.ok ? '' : c.error}`);
  const w = c.mod.run(data);
  assert.ok(w.ok, `wasm run (${what})`);
  const live = makeLive(dag);
  assert.ok(!('error' in live), `live (${what})`);
  for (let i = 0; i < data.close.length; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  }
  const lc = live.sinkColumns();
  for (let s = 0; s < r.sinks.length; s++) {
    for (let col = 0; col < r.sinks[s].columns.length; col++) {
      assertColBytes(w.sinks[s].columns[col], r.sinks[s].columns[col], `${what} sink ${s} col ${col} (wasm≡batch)`);
      assertColBytes(lc[s].columns[col], r.sinks[s].columns[col], `${what} sink ${s} col ${col} (live≡batch)`);
    }
  }
  return r;
}
/** données de chart entières (exactes en f64) ; holes = na/±Inf hostiles sur close. */
function mkData(n, { holes = false } = {}) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * 1200;
    d.close[i] = 100 + i; d.open[i] = 99 + i; d.high[i] = 102 + i; d.low[i] = 98 + i; d.volume[i] = 10;
    if (holes && i % 7 === 3) d.close[i] = NaN;
    if (holes && i % 11 === 5) { d.open[i] = NaN; d.high[i] = NaN; d.low[i] = NaN; d.close[i] = NaN; d.volume[i] = NaN; }
    if (holes && i % 13 === 8) d.close[i] = Infinity;
    if (holes && i % 17 === 9) d.close[i] = -Infinity;
    if (holes && i % 19 === 11) d.close[i] = i % 2 ? 0 : -0;
  }
  return d;
}
const F64 = new Float64Array(1);
const bitsOf = (v) => { F64[0] = v; return u64(F64)[0]; };

// ═════════════════════════════════════════════════════════════════════════════
// S1(a) — abaissement is_na / is_some (réseaux 2 nœuds, note §1.3/§6 ; F4 composites)
// ═════════════════════════════════════════════════════════════════════════════

test('S1a L-isSome/L-isNa — définition sur la VALEUR : na ⇔ 0/1, ±Inf et ±0 sont des VALEURS (3 moteurs, hostiles)', () => {
  const n = 40;
  const data = mkData(n, { holes: true });
  const r = run3(dagOf('plot is_some(close), is_na(close), close.is_some(), close.is_na()'), data, 'is_na/is_some');
  const [some, na, someU, naU] = r.sinks[0].columns;
  for (let i = 0; i < n; i++) {
    const want = Number.isNaN(data.close[i]) ? 0 : 1; // ±Inf/±0 = VALEURS (seul na est absent)
    assert.equal(some[i], want, `is_some(close) barre ${i}`);
    assert.equal(na[i], 1 - want, `is_na(close) barre ${i}`);
    // UFCS ≡ forme nominale, à l'octet
    assert.equal(u64(someU)[i], u64(some)[i], `UFCS is_some ≡ nominal (barre ${i})`);
    assert.equal(u64(naU)[i], u64(na)[i], `UFCS is_na ≡ nominal (barre ${i})`);
  }
});

test('S1a L-dual — is_some(x) ≡ not(is_na(x)) et is_na(x) ≡ not(is_some(x)), BYTE-identiques', () => {
  const data = mkData(30, { holes: true });
  // sur un scalaire troué ET sur un composite (vec littéral) — les deux faces de F4
  const r = run3(dagOf('plot is_some(close), not is_na(close), is_na([close, na]), not is_some([close, na])'), data, 'dual');
  assertColBytes(r.sinks[0].columns[1], r.sinks[0].columns[0], 'not(is_na) ≡ is_some');
  assertColBytes(r.sinks[0].columns[3], r.sinks[0].columns[2], 'not(is_some) ≡ is_na (composite)');
});

test('S1a L-decimal — un décimal est TOUJOURS présent (scalaire par-run, jamais na — A11)', () => {
  const data = mkData(6);
  const r = run3(dagOf('plot is_some(1.50d), is_na(1.50d), is_some(1.50d + 2.50d)'), data, 'decimal');
  for (let i = 0; i < 6; i++) {
    assert.equal(r.sinks[0].columns[0][i], 1, 'is_some(dec) = 1');
    assert.equal(r.sinks[0].columns[1][i], 0, 'is_na(dec) = 0');
    assert.equal(r.sinks[0].columns[2][i], 1, 'is_some(dec composé) = 1');
  }
});

test('S1a L-composite (F4) — is_some = OR des cellules, is_na = AND, RÉCURSIF (vec/record/variant/nesté)', () => {
  const n = 30;
  const data = mkData(n, { holes: true });
  const src = [
    'variant Sig { W(price) | Z }',
    'present = Sig.W(close)', //                  tag const ⇒ TOUJOURS ∃ some, même payload na
    'ghost = if close > na then Sig.Z else Sig.Z', // cond na ⇒ variant TOUT-na (na-like)
    'plot is_some([close, na]), is_na([close, na]), is_some([na, na]), is_na([na, na]),',
    '  is_some({ a: close, b: na }), is_some({ a: { b: [na, close] } }),',
    '  is_some(present), is_na(present), is_some(ghost), is_na(ghost)',
  ].join('\n');
  const r = run3(dagOf(src), data, 'F4');
  const cols = r.sinks[0].columns;
  for (let i = 0; i < n; i++) {
    const cSome = Number.isNaN(data.close[i]) ? 0 : 1;
    assert.equal(cols[0][i], cSome, `[close,na] : ∃ some ⟺ close est une valeur (barre ${i})`);
    assert.equal(cols[1][i], 1 - cSome, `[close,na] : AND isNa (barre ${i})`);
    assert.equal(cols[2][i], 0, 'vec tout-na : is_some = 0');
    assert.equal(cols[3][i], 1, 'vec tout-na : is_na = 1');
    assert.equal(cols[4][i], cSome, 'record {a: close, b: na} : ∃ some');
    assert.equal(cols[5][i], cSome, 'récursif : {a: {b: [na, close]}} suit close');
    assert.equal(cols[6][i], 1, 'variant PRÉSENT (tag const) : is_some = 1 même à payload na');
    assert.equal(cols[7][i], 0, 'variant présent : is_na = 0');
    assert.equal(cols[8][i], 0, 'variant DÉGRADÉ tout-na : is_some = 0');
    assert.equal(cols[9][i], 1, 'variant dégradé : is_na = 1');
  }
});

test('S1a @clock — sampled() : is_some lit l\'unité CLOSE (0 en warm-up, jamais la barre en formation)', () => {
  // barres 20 min, unités 1h de 3 barres, t0 offset 800 s ⇒ commits aux barres 3, 6, 9…
  // (le golden de T3 §4b). AVANT la 1re clôture : sampled(close) = na ⇒ is_some = 0 —
  // c'est LA sémantique anti-repaint (la classe R2-Z1) : jamais un 1 lu sur l'unité en cours.
  const data = mkData(12);
  const r = run3(dagOf('plot is_some(close) @ "1h", is_na(close) @ "1h"'), data, 'is_some@clock');
  const [some, na] = r.sinks[0].columns;
  for (let i = 0; i < 12; i++) {
    assert.equal(some[i], i < 3 ? 0 : 1, `warm-up unités : is_some@1h (barre ${i})`);
    assert.equal(na[i], i < 3 ? 1 : 0, `warm-up unités : is_na@1h (barre ${i})`);
  }
});

test('S1a F4 kernel-record / scan-record (revue R2 MAJOR) — les CELLULES réelles (asRecordBundle), jamais les deps bruts', () => {
  // Les deps BRUTS d'un kernel-record (macd) sont ses ENTRÉES (close), pas ses colonnes —
  // itérer les deps rendait is_some(m) ≡ isSome(close) = 1 pendant tout le warm-up. La
  // norme (selectBundles/naLike/naRemedy) : MATÉRIALISER d'abord via asRecordBundle.
  const n = 12;
  const data = mkData(n);
  const r = run3(dagOf([
    'm = macd(close, 3, 5, 3)',
    'plot is_some(m), is_na(m), is_some(m.macd), is_some(m.signal), is_some(m.hist)',
    'st = stateful({a: na}, (p, bar) -> {a: if bar.close > 104 then bar.close else p.a})',
    'plot is_some(st), is_na(st), is_some(st.a)',
    'r2 = { x: macd(close, 3, 5, 3) }',
    'plot is_some(r2)',
  ].join('\n')), data, 'F4-kernel-record');
  const [mSome, mNa, c0, c1, c2] = r.sinks[0].columns;
  for (let i = 0; i < n; i++) {
    const want = c0[i] || c1[i] || c2[i] ? 1 : 0; // F4 : OR des CELLULES réelles
    assert.equal(mSome[i], want, `is_some(macd) = OR des colonnes (barre ${i})`);
    assert.equal(mNa[i], 1 - want, `is_na(macd) = AND (barre ${i})`);
    assert.equal(u64(r.sinks[2].columns[0])[i], u64(mSome)[i], `record nesté {x: macd} ≡ macd (barre ${i})`);
  }
  assert.equal(mSome[0], 0, 'warm-up kernel : is_some(m) = 0 (les deps bruts auraient dit 1)');
  // scan-record MONO-champ : is_some(st) ≡ is_some(st.a) à l'octet (incohérence sinon indéfendable)
  assertColBytes(r.sinks[1].columns[0], r.sinks[1].columns[2], 'is_some(st) ≡ is_some(st.a) (mono-champ)');
  assert.equal(r.sinks[1].columns[0][0], 0, 'état na au départ');
  assert.equal(r.sinks[1].columns[0][n - 1], 1, 'état some après la 1re écriture (close > 104 dès la barre 5)');
  for (let i = 0; i < n; i++) assert.equal(r.sinks[1].columns[1][i], 1 - r.sinks[1].columns[0][i], 'is_na(st) dual');
});

test('S1a @clock COMPOSITE (revue R1 MINOR) — la RÉCURSION F4 échantillonne chaque cellule (le sampled() des deps, pas celui de tête)', () => {
  // Un composite LIÉ HORS de l'opérande @ : le sampled() de TÊTE est un no-op sur bundle
  // (dag:899) — c'est la récursion isSomeNet/isNaNet qui échantillonne les CELLULES
  // (règle dag:871). Le mutant qui retire ce sampled lit close en formation ⇒ 1 dès la
  // barre 0 (repaint I3) au lieu du warm-up 0. Épinglé ici sur record ET vec.
  const data = mkData(12);
  const r = run3(dagOf([
    'r = { a: close, b: na }',
    'v = [close, na]',
    'plot is_some(r) @ "1h", is_na(r) @ "1h", is_some(v) @ "1h", is_na(v) @ "1h"',
  ].join('\n')), data, 'is_some-composite@clock');
  for (let i = 0; i < 12; i++) {
    const w = i < 3 ? 0 : 1; // aucune unité close ⇒ cellule close échantillonnée na ⇒ ∃ some = 0
    assert.equal(r.sinks[0].columns[0][i], w, `is_some({a: close, b: na})@1h (barre ${i})`);
    assert.equal(r.sinks[0].columns[1][i], 1 - w, `is_na(record)@1h (barre ${i})`);
    assert.equal(r.sinks[0].columns[2][i], w, `is_some([close, na])@1h (barre ${i})`);
    assert.equal(r.sinks[0].columns[3][i], 1 - w, `is_na(vec)@1h (barre ${i})`);
  }
});

test('S1a goldens COMPTE DE NŒUDS — le réseau est 2 nœuds + const partagée (dérive = régression)', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  const base = nodesOf('plot close'); // src seul
  assert.equal(base, 1, 'baseline');
  // is_some(close) = cmp(==) + nz + cst(0) ⇒ +3 ; is_na idem avec cst(1)
  assert.equal(nodesOf('plot is_some(close)') - base, 3, 'is_some = 2 nœuds de réseau + 1 const');
  assert.equal(nodesOf('plot is_na(close)') - base, 3, 'is_na = 2 nœuds + 1 const');
  // les DEUX sur la même source : les 2 cmp diffèrent (== vs !=), les 2 cst diffèrent (0/1) ⇒ +6
  assert.equal(nodesOf('plot is_some(close), is_na(close)') - base, 6, 'pas de partage == / != (byte-id via not, pas via CSE)');
  // CSE : le MÊME appel deux fois = un seul réseau
  assert.equal(nodesOf('plot is_some(close), is_some(close)') - base, 3, 'CSE : réseau unique');
  // composite 2 cellules : 2 réseaux + OR ⇒ (2+2 cmp/nz) + 1 cst partagée… mesuré : le vec
  // littéral [close, na] = bundle (0 nœud runtime), cellules close et cst(NaN) ⇒
  // isSome(close)=3 (cmp+nz+cst0) + isSome(na)=2 (cmp+nz, cst0 CSE) + or=1 ⇒ +6 ; + cst(NaN)=1 ⇒ +7
  assert.equal(nodesOf('plot is_some([close, na])') - base, 7, 'composite : OR des cellules (record 0 nœud)');
});

test('S1a arité/diagnostics — 0-arg et 2-args meurent à l\'INFER ; jamais un unsup tardif', () => {
  assert.match(inferErrsOf('plot is_na()'), /attend 1 argument/);
  assert.match(inferErrsOf('plot is_some(close, open)'), /attend 1 argument/);
});

// ═════════════════════════════════════════════════════════════════════════════
// S1(b) — count / isEmpty / isFull / cap (occupation sur la VALEUR, §3.1/note §6)
//         + dispatch `count` 3 chemins (CONTAINER_METHODS + pre0)
// ═════════════════════════════════════════════════════════════════════════════

test('S1b L-count — count = nb d\'is_some (matrice d\'états : dense/1/plein/troué-interne/doublons/tout-na)', () => {
  const data = mkData(8);
  const cases = [
    ['[1, 2, 3]', 3], // dense plein
    ['[7]', 1], //       singleton
    ['[na]', 0], //      singleton vide
    ['[1, na, 3]', 2], // troué INTERNE : les tombstones comptent pas, ≠ position de push
    ['[5, 5, 5, 5]', 4], // doublons massifs : count est aveugle aux valeurs
    ['[na, na, na]', 0], // tout-na
    ['[na, 2, na]', 1], // trou en tête ET en queue
    ['[0, -0, 2]', 3], // ±0 = VALEURS
  ];
  const src = 'plot ' + cases.map(([v]) => `vec.count(${v})`).join(', ');
  const r = run3(dagOf(src), data, 'count-matrice');
  cases.forEach(([v, want], i) => assert.equal(r.sinks[0].columns[i][0], want, `count(${v}) = ${want}`));
});

test('S1b L-count-oracle — count(window(close, 4)) ≡ oracle naïf sur données HOSTILES (3 moteurs)', () => {
  const n = 60;
  const data = mkData(n, { holes: true });
  const r = run3(dagOf('plot vec.count(window(close, 4)), window(close, 4).count()'), data, 'count-window');
  const [c, cU] = r.sinks[0].columns;
  for (let i = 0; i < n; i++) {
    // oracle : la fenêtre dépliée = delays — l'élément j = close[i−j], na hors-borne (warm-up)
    let want = 0;
    for (let j = 0; j < 4; j++) want += i - j >= 0 && !Number.isNaN(data.close[i - j]) ? 1 : 0;
    assert.equal(c[i], want, `count(window) barre ${i}`);
    assert.equal(u64(cU)[i], u64(c)[i], `UFCS ≡ qualifié (barre ${i})`);
  }
});

test('S1b L-isFull — isFull ⟺ suffixe-na VIDE (jamais count == cap : [1, na, 3] est PLEIN à count 2)', () => {
  const data = mkData(4);
  const cases = [
    ['[1, na, 3]', 1], // l'exemple SSOT §4.6.3 : count 2 < cap 3, et pourtant PLEIN
    ['[1, na, na]', 0],
    ['[na, na, na]', 0],
    ['[1, 2, 3]', 1],
    ['[na]', 0],
    ['[7]', 1],
  ];
  const src = 'plot ' + cases.map(([v]) => `vec.isFull(${v})`).join(', ');
  const r = run3(dagOf(src), data, 'isFull');
  cases.forEach(([v, want], i) => assert.equal(r.sinks[0].columns[i][0], want, `isFull(${v}) = ${want}`));
});

test('S1b L-isEmpty — isEmpty ⟺ count == 0, BYTE-identique à la forme composée', () => {
  const data = mkData(20, { holes: true });
  const r = run3(dagOf('w = window(close, 3)\nplot w.isEmpty(), w.count() == 0, vec.isEmpty([na, na]), vec.isEmpty([na, 2])'), data, 'isEmpty');
  assertColBytes(r.sinks[0].columns[1], r.sinks[0].columns[0], 'isEmpty ≡ count == 0');
  assert.equal(r.sinks[0].columns[2][0], 1, 'tout-na ⇒ vide');
  assert.equal(r.sinks[0].columns[3][0], 0, 'un some ⇒ non-vide');
});

test('S1b L-cap — cap = N const du KIND (aveugle à l\'occupation) ; le cv nourrit une position cap', () => {
  const data = mkData(4);
  const r = run3(dagOf('plot vec.cap([na, na]), vec.cap([1, 2]), [9, na, 8].cap()'), data, 'cap');
  assert.equal(r.sinks[0].columns[0][0], 2, 'cap indépendant de l\'occupation');
  assert.equal(r.sinks[0].columns[1][0], 2);
  assert.equal(r.sinks[0].columns[2][0], 3, 'UFCS');
  // cv structurel : v.cap() est CONST-FOLDÉ à l'infer ⇒ légal en position `cap` (alloue)
  const r2 = run3(dagOf('v = [1, 2, 3]\nplot vec.fill(v.cap(), 9)[2]'), data, 'cap-cv');
  assert.equal(r2.sinks[0].columns[0][0], 9, 'vec.fill(v.cap(), 9) : le cv coule');
});

test('S1b dispatch count — les 3 chemins (note §5) : qualifié ✓, UFCS-vec ✓, bare = arité ta.count ; signal préservé ; pre0 = 0 diagnostic dupliqué', () => {
  // (1) qualifié + (2) UFCS sur vec : testés fonctionnellement ci-dessus. Diagnostics :
  // (3) bare count(v) → l'erreur d'ARITÉ ta.count (les users écrivent v.count())
  assert.match(inferErrsOf('v = [1]\nplot count(v)'), /« count » attend 2 argument/);
  // receveur SIGNAL : ta.count via UFCS — infer PROPRE (le kernel reste hors tranche au
  // lowering, message ta.count inchangé : la collision ne détourne PAS la forme kernel)
  assert.match(unsupOf('plot (close > 100).count(20)'), /appel « count » hors tranche/);
  // receveur d'un AUTRE kind (string) : l'erreur de kind ta.count, UNE SEULE fois (pre0 —
  // le receveur n'est jamais re-synthétisé, aucun diagnostic dupliqué)
  const { errs } = compile('plot str(close).count(20)');
  assert.equal(errs.length, 1, `un seul diagnostic (pre0) : ${errs.map((d) => d.message).join(' | ')}`);
  assert.match(errs[0].message, /attend signal — reçu string/);
  // arité de la forme OCCUPATION (receveur vec) : la sig vec.count (1 arg), pas ta.count
  assert.match(inferErrsOf('v = [1, 2]\nplot v.count(20)'), /« count » attend 1 argument/);
});

test('S1b précédence — un def utilisateur HOMONYME garde l\'UFCS sur non-container (back-compat) ; le qualifié vec.* reste l\'échappatoire', () => {
  const data = mkData(4);
  // isEmpty/isFull/cap ne sont PAS des builtins : un def utilisateur gagne l'UFCS (ordre
  // existant defs > NAMESPACES.vec — aucun programme pré-S1 ne change de sens)
  const r = run3(dagOf('def isEmpty(x) = x * 0 + 42\nplot close.isEmpty(), vec.isEmpty([na])'), data, 'def-precedence');
  assert.equal(r.sinks[0].columns[0][0], 42, 'def utilisateur gagne l\'UFCS');
  assert.equal(r.sinks[0].columns[1][0], 1, 'vec.isEmpty qualifié = occupation (échappatoire)');
});

test('S1b @clock — occupation sur unités CLOSES (sampled ; classe repaint R2-Z1)', () => {
  // barres 20 min, unités 1h (3 barres, commits aux barres 3, 6, 9…) — le window @clock est
  // une fenêtre d'UNITÉS : count monte 0 → 1 → 2 aux commits, puis plafonne à 2. Un window
  // est CHRONOLOGIQUE (cellule 0 = la plus ancienne, cellule N−1 = l'unité COURANTE) : ses
  // trous de warm-up sont un PRÉFIXE-na ⇒ isFull (= isSome(cell[N−1]), définition VALEUR
  // §3.1) vaut 1 dès la PREMIÈRE unité close — le window n'est pas une pile suffixe-na,
  // c'est la définition sur-la-valeur qui est épinglée, pas « fenêtre remplie ».
  const data = mkData(12);
  const r = run3(dagOf('plot vec.count(window(close, 2)) @ "1h", vec.isFull(window(close, 2)) @ "1h"'), data, 'count@clock');
  const [cnt, full] = r.sinks[0].columns;
  for (let i = 0; i < 12; i++) {
    const units = Math.floor(i / 3); // unités closes à la barre i
    const want = Math.min(units, 2);
    assert.equal(cnt[i], want, `count@1h barre ${i} (${units} unités closes)`);
    assert.equal(full[i], units >= 1 ? 1 : 0, `isFull@1h barre ${i} (cell[N−1] = unité courante)`);
  }
});

test('S1b goldens COMPTE DE NŒUDS — count ≈ 3/slot, isEmpty = count + 2, isFull = 2 + const, cap = 1 const', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  // v = [close, open, low] : 3 éléments src = 3 nœuds de base
  const base = nodesOf('plot close, open, low');
  assert.equal(base, 3, 'baseline sources');
  // count n=3 : 3×isSome (cmp+nz = 2) + cst(0) partagée + 2 additions = 9
  assert.equal(nodesOf('plot vec.count([close, open, low])') - base, 9, 'count = 3/slot (3n−1 + const)');
  // isEmpty = count + cmp(==0) — la cst(0) est DÉJÀ partagée avec les nz du réseau count
  assert.equal(nodesOf('plot vec.isEmpty([close, open, low])') - base, 10, 'isEmpty = count + 1 cmp (cst 0 CSE)');
  // isFull = isSome(cell[N−1]) = cmp + nz + cst(0) = 3 — les 2 slots IGNORÉS partent au DCE
  // (compte ABSOLU : low + réseau = 4, close/open élagués)
  assert.equal(nodesOf('plot vec.isFull([close, open, low])'), 4, 'isFull = 2 nœuds + const + la seule cellule lue (DCE)');
  // cap = 1 const (0 op runtime) — TOUTES les cellules partent au DCE, il ne reste que la const
  assert.equal(nodesOf('plot vec.cap([close, open, low])'), 1, 'cap = const seule (sources DCE)');
  // count et isEmpty sur le MÊME vec : le réseau count est UN (CSE)
  assert.equal(nodesOf('plot vec.count([close, open, low]), vec.isEmpty([close, open, low])') - base, 10, 'CSE count ⊂ isEmpty');
});

// ═════════════════════════════════════════════════════════════════════════════
// S1(c) — first / last (LECTEURS → κ|na, §3.1/note §6 : ~3/slot)
// ═════════════════════════════════════════════════════════════════════════════

test('S1c L-first/L-last — premier/dernier is_some (matrice : dense/troué/tout-na/singleton/doublons)', () => {
  const data = mkData(4);
  const cases = [
    ['[1, 2, 3]', 1, 3],
    ['[na, 2, na]', 2, 2], //  trous tête ET queue : le même élément
    ['[1, na, 3]', 1, 3], //   trou INTERNE invisible aux lecteurs
    ['[7]', 7, 7],
    ['[5, 5, 5]', 5, 5], //    doublons
    ['[na, na, 9]', 9, 9],
    ['[4, na, na]', 4, 4],
  ];
  const src = 'plot ' + cases.map(([v]) => `vec.first(${v}), vec.last(${v})`).join(', ');
  const r = run3(dagOf(src), data, 'first/last-matrice');
  cases.forEach(([v, wf, wl], i) => {
    assert.equal(r.sinks[0].columns[2 * i][0], wf, `first(${v}) = ${wf}`);
    assert.equal(r.sinks[0].columns[2 * i + 1][0], wl, `last(${v}) = ${wl}`);
  });
  // vide (aucun is_some) ⇒ na — les lecteurs rendent κ|na, jamais 0
  const r2 = run3(dagOf('plot vec.first([na, na]), vec.last([na, na]), [na].first()'), data, 'first/last-vide');
  for (let c = 0; c < 3; c++) assert.ok(Number.isNaN(r2.sinks[0].columns[c][0]), 'vide ⇒ na');
});

test('S1c byte-locks ±0/±Inf — les lecteurs COPIENT la valeur au bit près (select, jamais d\'arith)', () => {
  const data = mkData(2);
  const NEG0 = 0x8000000000000000n, POS0 = 0x0000000000000000n;
  const r = run3(dagOf('plot vec.first([-0, 0]), vec.last([-0, 0]), vec.first([na, -0]), vec.last([1/0, na]), vec.first([-1/0, 2])'), data, '±0-first/last');
  assert.equal(u64(r.sinks[0].columns[0])[0], NEG0, 'first([−0, 0]) = −0 (bit de signe)');
  assert.equal(u64(r.sinks[0].columns[1])[0], POS0, 'last([−0, 0]) = +0');
  assert.equal(u64(r.sinks[0].columns[2])[0], NEG0, 'first saute le na, rend −0 exact');
  assert.equal(r.sinks[0].columns[3][0], Infinity, 'last : +Inf est une VALEUR (pas un trou)');
  assert.equal(r.sinks[0].columns[4][0], -Infinity, 'first : −Inf est une VALEUR');
});

test('S1c L-oracle — first/last(window(close, 4)) ≡ oracle chronologique sur HOSTILES (3 moteurs)', () => {
  const n = 60;
  const data = mkData(n, { holes: true });
  const r = run3(dagOf('plot vec.first(window(close, 4)), vec.last(window(close, 4)), window(close, 4).last()'), data, 'first/last-window');
  const [f, l, lU] = r.sinks[0].columns;
  for (let i = 0; i < n; i++) {
    // window chronologique : cellule j = close[i−(3−j)] (la plus ancienne d'abord)
    const win = [3, 2, 1, 0].map((d) => (i - d >= 0 ? data.close[i - d] : NaN));
    const wf = win.find((x) => !Number.isNaN(x)) ?? NaN;
    const wl = [...win].reverse().find((x) => !Number.isNaN(x)) ?? NaN;
    assert.equal(u64(f)[i], bitsOf(wf), `first(window) barre ${i}`);
    assert.equal(u64(l)[i], bitsOf(wl), `last(window) barre ${i}`);
    assert.equal(u64(lU)[i], u64(l)[i], `UFCS ≡ qualifié (barre ${i})`);
  }
});

test('S1c @clock — last(window(close, 2)) @ 1h = le close de l\'unité CLOSE la plus récente', () => {
  const data = mkData(12);
  const r = run3(dagOf('plot vec.last(window(close, 2)) @ "1h", vec.first(window(close, 2)) @ "1h"'), data, 'first/last@clock');
  const [l, f] = r.sinks[0].columns;
  for (let i = 0; i < 12; i++) {
    const units = Math.floor(i / 3);
    // closes d'unités : u_k = close[3k+2] ; last = la plus récente close, first = l'aînée de la fenêtre 2
    const wl = units >= 1 ? data.close[3 * (units - 1) + 2] : NaN;
    const wf = units >= 2 ? data.close[3 * (units - 2) + 2] : wl;
    assert.equal(u64(l)[i], bitsOf(wl), `last@1h barre ${i}`);
    assert.equal(u64(f)[i], bitsOf(wf), `first@1h barre ${i}`);
  }
});

test('S1c goldens COMPTE DE NŒUDS — first/last = 3/slot (isSome 2 + select 1, + na partagé)', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  const base = nodesOf('plot close, open, low');
  // n=3 : 3×(cmp+nz+select) + cst(0) + cst(NaN) = 11
  assert.equal(nodesOf('plot vec.first([close, open, low])') - base, 11, 'first = 3/slot + 2 consts');
  assert.equal(nodesOf('plot vec.last([close, open, low])') - base, 11, 'last = 3/slot + 2 consts');
  // first ET last : les réseaux isSome par cellule sont PARTAGÉS (CSE) — seuls les selects diffèrent
  assert.equal(nodesOf('plot vec.first([close, open, low]), vec.last([close, open, low])') - base, 11 + 3, 'CSE isSome entre first et last');
});

// ═════════════════════════════════════════════════════════════════════════════
// S1(d) — push / pop (suffixe-na MAXIMAL, LENGTH-PRESERVING, §3.1/note §6)
// ═════════════════════════════════════════════════════════════════════════════

/** cellules d'un vec-expr : `plot v[0], v[1], …` — l'état OBSERVABLE complet. */
const cellsSrc = (vexpr, n) => Array.from({ length: n }, (_, i) => `(${vexpr})[${i}]`).join(', ');
/** oracle naïf : push/pop suffixe-na sur un tableau JS (na = NaN). */
function oraclePush(cells, x) {
  const out = cells.slice();
  let at = out.length; // première cellule du suffixe-na MAXIMAL
  while (at > 0 && Number.isNaN(out[at - 1])) at--;
  if (at < out.length) out[at] = x; // plein ⇒ inchangé ; push(na) écrit na sur na (no-op)
  return out;
}
function oraclePop(cells) {
  const out = cells.slice();
  for (let k = out.length - 1; k >= 0; k--) {
    if (!Number.isNaN(out[k])) { out[k] = NaN; break; } // dernier is_some → na ; vide ⇒ inchangé
  }
  return out;
}

test('S1d L-push — écrit à la 1re cellule du SUFFIXE-na MAXIMAL (vide→0, partiel, plein→inchangé, trou interne intouché)', () => {
  const data = mkData(2);
  const cases = [
    ['[na, na, na]', [9, NaN, NaN]], //   vide ⇒ index 0
    ['[1, na, na]', [1, 9, NaN]],
    ['[1, 2, na]', [1, 2, 9]],
    ['[1, 2, 3]', [1, 2, 3]], //          PLEIN ⇒ inchangé (aucun atPush ne tire)
    ['[1, na, 3]', [1, NaN, 3]], //       plein AUSSI (suffixe vide) — tombstone interne intouché
    ['[na, 2, na]', [NaN, 2, 9]], //      le suffixe MAXIMAL est [2] : écrit à l'index 2
  ];
  const src = 'plot ' + cases.map(([v]) => cellsSrc(`vec.push(${v}, 9)`, 3)).join(', ');
  const r = run3(dagOf(src), data, 'push-matrice');
  cases.forEach(([v, want], i) => want.forEach((w, k) => {
    assert.equal(u64(r.sinks[0].columns[3 * i + k])[0], bitsOf(w), `push(${v}, 9)[${k}] = ${w}`);
  }));
});

test('S1d L-pop — pose na sur le DERNIER is_some (vide ⇒ inchangé SILENCIEUX ; trou interne intouché)', () => {
  const data = mkData(2);
  const cases = [
    ['[1, 2, 3]', [1, 2, NaN]],
    ['[1, na, 3]', [1, NaN, NaN]], //     pope l'index 2, le trou interne 1 reste
    ['[na, 2, na]', [NaN, NaN, NaN]],
    ['[na, na, na]', [NaN, NaN, NaN]], // vide ⇒ inchangé, silencieux
    ['[7, na, na]', [NaN, NaN, NaN]],
  ];
  const src = 'plot ' + cases.map(([v]) => cellsSrc(`vec.pop(${v})`, 3)).join(', ');
  const r = run3(dagOf(src), data, 'pop-matrice');
  cases.forEach(([v, want], i) => want.forEach((w, k) => {
    assert.equal(u64(r.sinks[0].columns[3 * i + k])[0], bitsOf(w), `pop(${v})[${k}] = ${w}`);
  }));
  // pop-jusqu'à-vide puis ENCORE : total, byte-stable
  const r2 = run3(dagOf('plot ' + cellsSrc('vec.pop(vec.pop(vec.pop([1, 2])))', 2)), data, 'pop-à-vide');
  assert.ok(Number.isNaN(r2.sinks[0].columns[0][0]) && Number.isNaN(r2.sinks[0].columns[1][0]), 'pop³([1,2]) = vide');
});

test('S1d L-push-na — push(v, na) est un NO-OP AUTOMATIQUE (bundle byte-identique, sans garde na-x)', () => {
  const n = 40;
  const data = mkData(n, { holes: true });
  // valeur na RUNTIME (close aux trous) ET na littéral — les cellules du résultat sont
  // BYTE-identiques au vec source, barre par barre, y compris ±0/±Inf dans les cellules
  const src = [
    'w = window(close, 3)',
    `plot ${cellsSrc('vec.push(w, na)', 3)}`,
    `plot ${cellsSrc('w', 3)}`,
  ].join('\n');
  const r = run3(dagOf(src), data, 'push-na-noop');
  for (let k = 0; k < 3; k++) {
    assertColBytes(r.sinks[0].columns[k], r.sinks[1].columns[k], `push(w, na)[${k}] ≡ w[${k}]`);
  }
});

test('S1d byte-locks ±0 — push stocke la valeur AU BIT (−0 poussé reste −0) ; pop préserve les cellules restantes', () => {
  const data = mkData(2);
  const NEG0 = 0x8000000000000000n;
  const r = run3(dagOf('plot vec.push([1, na], -0)[1], vec.push([-0, na], 2)[0], vec.pop([-0, 5])[0]'), data, '±0-push/pop');
  assert.equal(u64(r.sinks[0].columns[0])[0], NEG0, 'push(−0) : bit de signe stocké');
  assert.equal(u64(r.sinks[0].columns[1])[0], NEG0, 'les cellules non touchées sont copiées au bit');
  assert.equal(u64(r.sinks[0].columns[2])[0], NEG0, 'pop : la cellule restante −0 intacte');
});

test('S1d FUZZ-ORACLE — chaînes push/pop sur window HOSTILE ≡ oracle naïf embarqué (3 moteurs, PRNG seedé)', () => {
  // PRNG local seedé (mulberry32, graine 0xC0FFEE) — jamais Math.random (zéro flaky)
  const rnd = (() => { let s = 0xc0ffee; return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const n = 80;
  const data = mkData(n);
  for (let i = 0; i < n; i++) {
    const roll = rnd();
    data.close[i] = roll < 0.25 ? NaN : roll < 0.3 ? Infinity : roll < 0.35 ? -Infinity : roll < 0.42 ? (roll < 0.385 ? 0 : -0) : Math.floor(roll * 1000);
    data.open[i] = rnd() < 0.3 ? NaN : Math.floor(rnd() * 1000);
  }
  const W = 5;
  const progs = [
    ['vec.push(w, open)', (c, b) => oraclePush(c, data.open[b])],
    ['vec.pop(w)', (c) => oraclePop(c)],
    ['vec.pop(vec.push(w, open))', (c, b) => oraclePop(oraclePush(c, data.open[b]))],
    ['vec.push(vec.pop(w), open)', (c, b) => oraclePush(oraclePop(c), data.open[b])],
    ['vec.push(vec.push(w, open), high)', (c, b) => oraclePush(oraclePush(c, data.open[b]), data.high[b])],
  ];
  const src = `w = window(close, ${W})\n` + progs.map(([p]) => `plot ${cellsSrc(p, W)}`).join('\n');
  const r = run3(dagOf(src), data, 'fuzz-push-pop');
  for (let b = 0; b < n; b++) {
    // la fenêtre chronologique de la barre b : close[b−4..b], na hors-borne
    const win = Array.from({ length: W }, (_, j) => (b - (W - 1 - j) >= 0 ? data.close[b - (W - 1 - j)] : NaN));
    progs.forEach(([p, oracle], s) => {
      const want = oracle(win, b);
      for (let k = 0; k < W; k++) {
        assert.equal(u64(r.sinks[s].columns[k])[b], bitsOf(want[k]), `${p}[${k}] barre ${b}`);
      }
    });
  }
});

test('S1d L-roundtrip — pop(push(v, x)) ≡ v quand v N\'EST PAS plein et x est some (métamorphique, via oracle)', () => {
  // couvert cellule-à-cellule par le fuzz ci-dessus ; ici la LOI nommée, sur un cas nominal
  const data = mkData(30, { holes: true });
  const src = [
    'w = window(close, 4)',
    `plot ${cellsSrc('vec.pop(vec.push(w, open))', 4)}`,
    `plot ${cellsSrc('w', 4)}`,
    'plot vec.isFull(w), is_some(open)',
  ].join('\n');
  const r = run3(dagOf(src), data, 'roundtrip');
  for (let b = 0; b < 30; b++) {
    if (r.sinks[2].columns[0][b] === 1 || r.sinks[2].columns[1][b] === 0) continue; // plein OU x na : hors-loi
    for (let k = 0; k < 4; k++) {
      assert.equal(u64(r.sinks[0].columns[k])[b], u64(r.sinks[1].columns[k])[b], `pop∘push ≡ id (barre ${b}, cellule ${k})`);
    }
  }
});

test('S1d diagnostics — arité infer ; valeur poussée BUNDLE/décimale = rejet PROPRE au lowering (ceinture)', () => {
  assert.match(inferErrsOf('plot vec.push([1, 2])'), /attend 2 argument/);
  assert.match(inferErrsOf('plot vec.pop([1, 2], 3)'), /attend 1 argument/);
  assert.match(unsupOf('plot vec.push([1, 2], {a: 1})[0]'), /SCALAIRE/);
  assert.match(unsupOf('plot vec.push([1, 2], 1.50d)[0]'), /décimal.*toFloat/);
});

test('S1d goldens COMPTE DE NŒUDS — push ≈7/slot, pop ≈6/slot + bords (formules §6, dérive = régression)', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  // push n=3 (sources close/open/low + x=high = 4) :
  //   sufNa : 3×isNa (cmp+nz) + cst(1) + 2 AND = 9 ; atPush : 2×isSome + cst(0) + 2 AND = 7 ;
  //   3 selects ⇒ 19 — la dérive d'UN nœud = régression du réseau
  assert.equal(nodesOf(`plot ${cellsSrc('vec.push([close, open, low], high)', 3)}`), 4 + 19, 'push = 19 nœuds de réseau (n=3)');
  // pop n=3 (sources 3) : sufNa[1..2] = 2×isNa + cst(1) + 1 AND = 6 ; atPop = 3×isSome +
  //   cst(0) + 2 AND = 9 ; cst(NaN) + 3 selects = 4 ⇒ 19 — le sufNa[0] MORT (isNa(cell0)
  //   + AND) part au DCE (le compte est post-CSE/DCE, dag.ts:15)
  assert.equal(nodesOf(`plot ${cellsSrc('vec.pop([close, open, low])', 3)}`), 3 + 19, 'pop = 19 nœuds de réseau (n=3, sufNa[0] élagué)');
});

// ═════════════════════════════════════════════════════════════════════════════
// S1(e) — slice(v, at:off, len:cap) : re-bundle STATIQUE, 0 nœud runtime (§3.1)
// ═════════════════════════════════════════════════════════════════════════════

test('S1e L-slice — slice(v, at, len)[i] ≡ v[at+i], hors-borne ⇒ na (≡ drop(at).take(len))', () => {
  const n = 40;
  const data = mkData(n, { holes: true });
  const src = [
    'w = window(close, 4)',
    `plot ${cellsSrc('vec.slice(w, 1, 2)', 2)}`, //   tranche interne
    `plot ${cellsSrc('w', 4)}`, //                    référence
    `plot ${cellsSrc('vec.slice(w, 0, 4)', 4)}`, //   tranche identité
    `plot ${cellsSrc('vec.slice(w, 2, 3)', 3)}`, //   déborde : [w2, w3, na]
    `plot ${cellsSrc('vec.slice(w, 4, 2)', 2)}`, //   at = n : tout-na
  ].join('\n');
  const r = run3(dagOf(src), data, 'slice');
  const w = r.sinks[1].columns;
  for (let b = 0; b < n; b++) {
    for (let i = 0; i < 2; i++) assert.equal(u64(r.sinks[0].columns[i])[b], u64(w[1 + i])[b], `slice(w,1,2)[${i}] ≡ w[${1 + i}] (barre ${b})`);
    for (let i = 0; i < 4; i++) assert.equal(u64(r.sinks[2].columns[i])[b], u64(w[i])[b], `slice(w,0,4) ≡ w (barre ${b})`);
    for (let i = 0; i < 3; i++) {
      const want = 2 + i < 4 ? u64(w[2 + i])[b] : bitsOf(NaN);
      assert.equal(u64(r.sinks[3].columns[i])[b], want, `slice(w,2,3)[${i}] (barre ${b})`);
    }
    for (let i = 0; i < 2; i++) assert.ok(Number.isNaN(r.sinks[4].columns[i][b]), `slice(w,4,2) = tout-na (barre ${b})`);
  }
});

test('S1e L-slice-cap — le résultat est un vec[len] : cap/count/chaînes composent ; v.slice(0, v.cap()) ≡ v', () => {
  const data = mkData(6);
  const r = run3(dagOf([
    'v = [1, na, 3, 4]',
    'plot vec.cap(vec.slice(v, 1, 2)), vec.count(vec.slice(v, 0, 2)), vec.first(v.slice(2, 2)), vec.slice(v, 1, 3).push(9)[2]',
    `plot ${cellsSrc('v.slice(0, v.cap())', 4)}`, // cv de cap → position cap de slice (cvOf)
  ].join('\n')), data, 'slice-compose');
  assert.equal(r.sinks[0].columns[0][0], 2, 'cap(slice) = len');
  assert.equal(r.sinks[0].columns[1][0], 1, 'count(slice([1,na], …)) = 1');
  assert.equal(r.sinks[0].columns[2][0], 3, 'first(slice(v,2,2)) = v[2]');
  // slice[1,3] de [1,na,3,4] = [na,3,4] : PLEIN (suffixe vide) ⇒ push no-op ⇒ [2] = 4
  assert.equal(r.sinks[0].columns[3][0], 4, 'slice → push composent (plein ⇒ inchangé)');
  [1, NaN, 3, 4].forEach((want, i) => {
    assert.equal(u64(r.sinks[1].columns[i])[0], bitsOf(want), `v.slice(0, v.cap())[${i}] ≡ v[${i}]`);
  });
});

test('S1e diagnostics — off : const-foldé, entier, 0 ≤ at ≤ N_max, à l\'INFER (dec-lit compris) ; len = cap', () => {
  // un input BORNÉ passe l'infer (kind lit + cvMax — miroir cap §3.2.4c) puis meurt à la
  // TRANCHE const-only du lowering (précédent vec.fill « CONST exigé dans la tranche »)
  assert.match(unsupOf('a = input(1, 0..3)\nplot vec.slice([1, 2, 3], a, 2)[0]'), /at de vec\.slice : entier CONST/);
  // une SÉRIE (kind non-lit) meurt à l'INFER
  assert.match(inferErrsOf('plot vec.slice([1, 2, 3], close, 2)[0]'), /offset const-foldé/);
  assert.match(inferErrsOf('plot vec.slice([1, 2, 3], -1, 2)[0]'), /offset invalide/);
  assert.match(inferErrsOf('plot vec.slice([1, 2, 3], 1.5, 2)[0]'), /offset invalide/);
  assert.match(inferErrsOf('plot vec.slice([1, 2, 3], 1.50d, 2)[0]'), /offset invalide/); // dec-lit : cv undefined ⇒ meurt ICI (loi a)
  assert.match(inferErrsOf('plot vec.slice([1, 2, 3], 10001, 2)[0]'), /offset invalide/); // > N_max (10 000)
  assert.match(inferErrsOf('plot vec.slice([1, 2, 3], 0, 0)[0]'), /capacité invalide/); // len = 0 : cap exige > 0
  assert.match(inferErrsOf('plot vec.slice([1, 2, 3], 0)[0]'), /attend 3 argument/);
  // at = borne exacte (0, et n : tranche tout-na) : LÉGAL
  const data = mkData(2);
  const r = run3(dagOf('plot vec.slice([1, 2], 2, 1)[0], vec.slice([1, 2], 0, 1)[0]'), data, 'slice-bornes');
  assert.ok(Number.isNaN(r.sinks[0].columns[0][0]), 'at = n : na');
  assert.equal(r.sinks[0].columns[1][0], 1, 'at = 0 : v[0]');
});

test('S1e goldens COMPTE DE NŒUDS — slice = 0 nœud runtime (re-bundle pur ; hors-borne = la seule const NaN)', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  // slice interne : les cellules du résultat SONT les nœuds source — aucun nœud neuf
  assert.equal(nodesOf(`plot ${cellsSrc('vec.slice([close, open, low], 1, 2)', 2)}`), 2, 'slice = 0 nœud (2 sources vivantes)');
  // débordement : + la const NaN partagée
  assert.equal(nodesOf(`plot ${cellsSrc('vec.slice([close, open], 1, 3)', 3)}`), 1 + 1, 'hors-borne = 1 src + 1 cst(NaN)');
});

// ═════════════════════════════════════════════════════════════════════════════
// S1(f) — zip / scan (routage par ARITÉ : feedback 2-args ↔ préfixe-scan 3-args)
// ═════════════════════════════════════════════════════════════════════════════

test('S1f L-zip — combine élément par élément, résultat vec[min(na, nb)] ; na PROPAGE par paire', () => {
  const data = mkData(4);
  const r = run3(dagOf([
    'z = vec.zip([1, 2, 3], [10, 20, 30], (x, y) -> x + y)',
    'plot z[0], z[1], z[2]',
    'plot vec.zip([1, 2, 3], [10, 20], (x, y) -> x * y)[1], vec.cap(vec.zip([1, 2, 3], [10, 20], (x, y) -> x)), ',
    '  vec.zip([na, 2], [1, 2], (x, y) -> x + y)[0], vec.zip([na, 2], [1, 2], (x, y) -> x + y)[1]',
  ].join('\n')), data, 'zip');
  assert.deepEqual([0, 1, 2].map((i) => r.sinks[0].columns[i][0]), [11, 22, 33], 'zip appariement');
  assert.equal(r.sinks[1].columns[0][0], 40, 'zip tronque à min(na, nb) : cellule 1 = 2×20');
  assert.equal(r.sinks[1].columns[1][0], 2, 'cap(zip) = min(3, 2)');
  assert.ok(Number.isNaN(r.sinks[1].columns[2][0]), 'na + y = na (propage par PAIRE)');
  assert.equal(r.sinks[1].columns[3][0], 4, 'la paire voisine est saine');
});

test('S1f L-zip-oracle — zip(window, window, x−y) ≡ oracle par-paire sur HOSTILES (3 moteurs) + UFCS', () => {
  const n = 50;
  const data = mkData(n, { holes: true });
  const r = run3(dagOf([
    'a = window(close, 3)', 'b = window(open, 3)',
    `plot ${cellsSrc('vec.zip(a, b, (x, y) -> x - y)', 3)}`,
    `plot ${cellsSrc('a.zip(b, (x, y) -> x - y)', 3)}`,
  ].join('\n')), data, 'zip-window');
  for (let bIdx = 0; bIdx < n; bIdx++) {
    for (let k = 0; k < 3; k++) {
      const c = bIdx - (2 - k) >= 0 ? data.close[bIdx - (2 - k)] : NaN;
      const o = bIdx - (2 - k) >= 0 ? data.open[bIdx - (2 - k)] : NaN;
      assert.equal(u64(r.sinks[0].columns[k])[bIdx], bitsOf(c - o), `zip[${k}] barre ${bIdx}`);
      assert.equal(u64(r.sinks[1].columns[k])[bIdx], u64(r.sinks[0].columns[k])[bIdx], `UFCS ≡ qualifié`);
    }
  }
});

test('S1f L-scan — préfixe INCLUSIF : result[i] = fold des i+1 premiers ; na PROPAGE dans la chaîne d\'acc', () => {
  const data = mkData(4);
  const r = run3(dagOf([
    's = vec.scan([1, 2, 3], 0, (a, x) -> a + x)',
    'plot s[0], s[1], s[2]',
    'm = vec.scan([2], 10, (a, x) -> a * x)',
    'plot m[0]',
    'h = vec.scan([1, na, 3], 0, (a, x) -> a + x)',
    'plot h[0], h[1], h[2]',
  ].join('\n')), data, 'scan');
  assert.deepEqual([0, 1, 2].map((i) => r.sinks[0].columns[i][0]), [1, 3, 6], 'préfixes inclusifs');
  assert.equal(r.sinks[1].columns[0][0], 20, 'le seed nourrit le premier pas');
  assert.equal(r.sinks[2].columns[0][0], 1, 'h[0] = 1');
  assert.ok(Number.isNaN(r.sinks[2].columns[1][0]), 'h[1] = 1 + na = na (réseau PUR, na propage)');
  assert.ok(Number.isNaN(r.sinks[2].columns[2][0]), 'h[2] : la chaîne d\'acc reste empoisonnée (nz à la charge de l\'auteur)');
});

test('S1f L-scan-fold-suffix — scan(v, s, f)[n−1] ≡ fold(v, s, f) BYTE-IDENTIQUE (même chaîne d\'ops, CSE partagé)', () => {
  const n = 50;
  const data = mkData(n, { holes: true });
  const r = run3(dagOf([
    'w = window(close, 4)',
    'plot vec.scan(w, 0, (a, x) -> a + x)[3], vec.fold(w, 0, (a, x) -> a + x)',
  ].join('\n')), data, 'scan-fold');
  assertColBytes(r.sinks[0].columns[0], r.sinks[0].columns[1], 'scan[n−1] ≡ fold');
  // …et le CSE fait de la paire UN SEUL réseau : scan seul ≡ scan + fold (0 nœud de plus)
  const nodesOf = (src) => dagOf(src).nodes.length;
  const scanOnly = nodesOf(`w = window(close, 4)\nplot ${cellsSrc('vec.scan(w, 0, (a, x) -> a + x)', 4)}`);
  const both = nodesOf(`w = window(close, 4)\nplot ${cellsSrc('vec.scan(w, 0, (a, x) -> a + x)', 4)}, vec.fold(w, 0, (a, x) -> a + x)`);
  assert.equal(both, scanOnly, 'fold ⊂ scan par CSE');
});

test('S1f dispatch scan — la forme FEEDBACK 2-args est PRÉSERVÉE ; bare 3-args erre « scan attend (seed, …) »', () => {
  // régression : le gate arité du dag ne détourne JAMAIS le feedback nominal
  const data = mkData(6);
  const r = run3(dagOf('plot scan(0, (p) -> p + 1)'), data, 'scan-feedback');
  for (let i = 0; i < 6; i++) assert.equal(r.sinks[0].columns[0][i], i + 1, `feedback barre ${i}`);
  // bare 3-args : l'erreur d'arité du dispatch-case (les users écrivent v.scan / vec.scan)
  assert.match(inferErrsOf('plot scan([1, 2], 0, (a, x) -> a + x)[0]'), /scan attend \(seed/);
  // formes vec : arité de la sig (3 params requis)
  assert.match(inferErrsOf('w = window(close, 3)\nplot w.scan(0)[0]'), /« scan » attend 3 argument/);
  assert.match(inferErrsOf('plot vec.zip([1], [2])[0]'), /« zip » attend 3 argument/);
  assert.match(inferErrsOf('plot vec.zip([1], [2], (x) -> x)[0]'), /lambda attend 2 paramètre/);
});

test('S1f capture lexicale (revue R3 MINOR) — les lambdas de zip/scan voient les liaisons ENGLOBANTES (env hérité)', () => {
  // Toutes les lambdas des tests précédents étaient CLOSES — le mutant `new Map(env)` →
  // `new Map()` survivait la suite entière (capture cassée = faux « référence hors
  // tranche » après un infer 0-erreur). Épinglé ici : une liaison scalaire capturée dans
  // le CORPS de chaque lambda, valeurs exécutées 3 moteurs.
  const data = mkData(4);
  const r = run3(dagOf([
    'k = 100',
    'base = 5',
    'plot vec.zip([1, 2], [10, 20], (x, y) -> x + y + k)[0], vec.zip([1, 2], [10, 20], (x, y) -> x + y + k)[1],',
    '  vec.scan([1, 2], 0, (a, x) -> a + x + base)[0], vec.scan([1, 2], 0, (a, x) -> a + x + base)[1]',
  ].join('\n')), data, 'capture-lexicale');
  assert.equal(r.sinks[0].columns[0][0], 111, 'zip : x + y + k capturé (1+10+100)');
  assert.equal(r.sinks[0].columns[1][0], 122, 'zip : 2+20+100');
  assert.equal(r.sinks[0].columns[2][0], 6, 'scan : 0+1+5 (base capturée dans le corps)');
  assert.equal(r.sinks[0].columns[3][0], 13, 'scan : 6+2+5 (la capture traverse la chaîne d\'acc)');
});

test('S1f UFCS happy-path (revue R3 MINOR) — w.scan(seed, f) EXÉCUTÉ ≡ vec.scan(w, seed, f) à l\'octet (3 moteurs)', () => {
  // La matrice du nom ambigu `scan` couvrait feedback/bare/arité/qualifié mais jamais
  // l'EXÉCUTION de la forme UFCS — le mutant qui bloque cette route au dag survivait.
  const data = mkData(30, { holes: true });
  const r = run3(dagOf([
    'w = window(close, 3)',
    'plot w.scan(0, (a, x) -> a + x)[2], vec.scan(w, 0, (a, x) -> a + x)[2]',
  ].join('\n')), data, 'ufcs-scan');
  assertColBytes(r.sinks[0].columns[0], r.sinks[0].columns[1], 'w.scan(seed, f) ≡ vec.scan(w, seed, f)');
});

test('S1f R40 à travers le vec — le join seed⊔corps de vec.scan reste DIAGNOSTIQUÉ (jamais un vec(⊤) blanchi)', () => {
  // dec-lambda : le join lit ⊔ lit·decimal = ⊤ enveloppé dans vec(⊤, n) — l'extension rkJoin
  // le voit (sinon : 0-diagnostic + belt tardif au lowering, la classe R40 exacte)
  assert.match(inferErrsOf('x = vec.scan([10, 20], 0, (a, x) -> toDecimal(x, 2))\nplot close'), /mélangent deux représentations/);
});

test('S1f R41 scope (revue R1 MAJOR) — rkJoin est GATÉ joinRet : les rets PASSTHROUGH (update/topK) n\'émettent JAMAIS un WarnBranchDim fabriqué', () => {
  // La chasse aux paires R41 ne vaut que pour un JOIN réel (vec.scan) — sur un ret
  // passthrough de arg0, elle nommait l'INDICE ou le COMPTEUR (opérandes hors-join) :
  // warning FAUX et NOUVEAU sur un programme pré-S1 légal (leçon R42-Z6). Ces deux
  // programmes doivent compiler ZÉRO diagnostic (warnings compris).
  const diagsOf = (src) => {
    const { inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer : ${src}`);
    return inf.diagnostics.map((d) => `[${d.code}] ${d.message}`).join(' | ');
  };
  const d1 = diagsOf(['stats = [close, volume]', 'i = vec.findIndex(stats, (x) -> is_na(x))', 'plot vec.update(stats, i, (x) -> close)[0]'].join('\n'));
  assert.ok(!/WarnBranchDim/.test(d1), `update passthrough : pas de WarnBranchDim fabriqué (${d1})`);
  const d2 = diagsOf(['k = input(2, 1..4)', 'plot vec.topK([close, volume], (x) -> close, k)[0]'].join('\n'));
  assert.ok(!/WarnBranchDim/.test(d2), `topK passthrough : pas de WarnBranchDim fabriqué (${d2})`);
  // …et le VRAI join (vec.scan seed⊔corps à dimensions ≠, sans arithmétique croisée dans le
  // corps) garde son warning R41 à travers le vec
  const d3 = diagsOf('x = vec.scan([close, open], volume, (a, p) -> p)\nplot close');
  assert.ok(/WarnBranchDim/.test(d3), `scan joinRet : l'effacement seed⊔corps reste nommé (${d3})`);
});

test('S1f @clock — zip/scan lisent les cellules ÉCHANTILLONNÉES au commit (jamais la barre en formation)', () => {
  // un window LIÉ HORS de l'opérande @ est une fenêtre de BARRES ; sous @, chaque cellule
  // est échantillonnée à la dernière unité CLOSE (agg-last — la fenêtre d'UNITÉS, elle,
  // naît d'un window construit DANS l'opérande @, cf. T3 §4b). Nos réseaux lisent les
  // cellules via vecElems→sampled : la valeur est FIGÉE entre deux commits (anti-repaint).
  const data = mkData(12);
  const r = run3(dagOf([
    'a = window(close, 2)', 'b = window(open, 2)',
    'plot vec.zip(a, b, (x, y) -> x - y)[1] @ "1h", vec.scan(a, 0, (p, x) -> p + x)[1] @ "1h"',
  ].join('\n')), data, 'zip/scan@clock');
  for (let i = 0; i < 12; i++) {
    const units = Math.floor(i / 3);
    const t = 3 * units - 1; // la barre du dernier commit (unité close)
    const zipW = units >= 1 ? data.close[t] - data.open[t] : NaN;
    const scanW = units >= 1 ? data.close[t - 1] + data.close[t] : NaN; // (0 + a[0]) + a[1]
    assert.equal(u64(r.sinks[0].columns[0])[i], bitsOf(zipW), `zip[1]@1h barre ${i}`);
    assert.equal(u64(r.sinks[0].columns[1])[i], bitsOf(scanW), `scan[1]@1h barre ${i}`);
  }
});

test('S1f goldens COMPTE DE NŒUDS — zip/scan = N×|λ| exactement (le re-bundle est gratuit)', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  // zip n=3, λ = x + y : 3 bin — les 6 sources vivent
  assert.equal(nodesOf(`plot ${cellsSrc('vec.zip([close, open, low], [high, close, open], (x, y) -> x + y)', 3)}`), 4 + 3, 'zip = 3 λ (4 sources distinctes)');
  // scan n=3, λ = a + x : 3 bin + cst(0) seed
  assert.equal(nodesOf(`plot ${cellsSrc('vec.scan([close, open, low], 0, (a, x) -> a + x)', 3)}`), 3 + 3 + 1, 'scan = 3 λ + seed');
});

// ═════════════════════════════════════════════════════════════════════════════
// S1 intégration — fuzz de CHAÎNES inter-ops vs oracle composé + budget §3.2.7
// ═════════════════════════════════════════════════════════════════════════════

test('S1 FUZZ-CHAÎNES — compositions push/pop/slice/first/last/count/zip/scan ≡ oracle composé (3 moteurs, seedé)', () => {
  const rnd = (() => { let s = 0x51c3; return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const n = 60;
  const data = mkData(n);
  for (let i = 0; i < n; i++) {
    const roll = rnd();
    data.close[i] = roll < 0.3 ? NaN : roll < 0.36 ? Infinity : roll < 0.4 ? -0 : Math.floor(roll * 500);
    data.open[i] = rnd() < 0.25 ? NaN : Math.floor(rnd() * 500);
  }
  const W = 4;
  const winAt = (b) => Array.from({ length: W }, (_, j) => (b - (W - 1 - j) >= 0 ? data.close[b - (W - 1 - j)] : NaN));
  const jsCount = (c) => c.filter((x) => !Number.isNaN(x)).length;
  const jsFirst = (c) => c.find((x) => !Number.isNaN(x)) ?? NaN;
  const chains = [
    // [expr flux (sur w = window(close,4)), oracle (cells, barre) -> scalaire]
    ['vec.first(vec.pop(vec.push(w, open)))', (c, b) => jsFirst(oraclePop(oraclePush(c, data.open[b])))],
    ['vec.count(vec.slice(vec.push(w, open), 1, 3))', (c, b) => jsCount(oraclePush(c, data.open[b]).slice(1, 4))],
    ['vec.last(vec.slice(w, 0, 2))', (c) => { const s = c.slice(0, 2); for (let k = 1; k >= 0; k--) if (!Number.isNaN(s[k])) return s[k]; return NaN; }],
    ['vec.scan(vec.pop(w), 0, (a, x) -> a + x)[3]', (c) => oraclePop(c).reduce((a, x) => a + x, 0)],
    ['vec.count(vec.zip(w, vec.push(w, open), (x, y) -> x + y))', (c, b) => jsCount(c.map((x, k) => x + oraclePush(c, data.open[b])[k]))],
    ['vec.isFull(vec.push(vec.pop(w), close))', (c, b) => { const v = oraclePush(oraclePop(c), data.close[b]); return Number.isNaN(v[W - 1]) ? 0 : 1; }],
  ];
  const src = `w = window(close, ${W})\n` + chains.map(([p]) => `plot ${p}`).join('\n');
  const r = run3(dagOf(src), data, 'fuzz-chaînes');
  for (let b = 0; b < n; b++) {
    const c = winAt(b);
    chains.forEach(([p, oracle], s) => {
      assert.equal(u64(r.sinks[s].columns[0])[b], bitsOf(oracle(c, b)), `${p} (barre ${b})`);
    });
  }
});

test('S1 budget §3.2.7 — le plein-budget COMPILE (et passe le gate wasm), le déroulé pathologique déborde en ErrTotal STRUCTURÉ', () => {
  // ~24 push chaînés sur n=16 ≈ 24×(7×16) ≈ 2,7 k nœuds : VIT sous MAX_NODES (3072)…
  const alive = (k) => `w = window(close, 16)\nv1 = ${Array.from({ length: k }, () => 'vec.push(').join('')}w${Array.from({ length: k }, (_, i) => `, close[${i}])`).join('')}\nplot v1[15]`;
  const okDag = dagOf(alive(24));
  assert.ok(okDag.nodes.length <= 3072, `plein-budget vit (${okDag.nodes.length} nœuds)`);
  const w = compileDagWasm(okDag);
  assert.ok(w.ok, 'plein-budget : émission wasm + gate I7');
  // …le double déborde : [ErrTotal] NET, jamais un OOM ni un déroulé silencieux
  const { prog, inf, errs } = compile(alive(48));
  assert.deepEqual(errs, [], 'infer OK (le budget est un filet de LOWERING)');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, 'dag null');
  assert.ok(res.diagnostics.some((d) => d.code === 'ErrTotal'), 'budget §3.2.7 : ErrTotal structuré');
});
