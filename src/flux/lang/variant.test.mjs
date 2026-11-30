// src/flux/lang/variant.test.mjs — T6b : les VARIANTS RUNTIME dans l'ANALYSE (§4.6.2).
//
// DÉFONCTIONNALISATION : une valeur de variant est un BUNDLE de lowering
// `{ _tag@V: index du constructeur, _p0.._p(m−1): charges }` (m = arité MAX du variant) ;
// `match` discrimine par `_tag == index` (chaîne de select, ordre TEXTUEL) et lie les charges.
// COROLLAIRE (débloqué par la même machinerie) : `if`/`??`/bras de `match` entre valeurs
// STRUCTURÉES (record / variant / vec) = select CHAMP PAR CHAMP. Zéro op runtime neuf ⇒ I7.
//
//   §1 le cas d'usage ANALYSE : labeling de RÉGIMES (Bull/Bear/Flat) — golden + gate
//   §2 constructeurs : nullaire (valeur), qualifié, à CHARGE (liaison), slots `na` des autres
//   §3 select PAR-CHAMP : if entre records (bollinger 5 vs 10), entre variants, `??`
//   §4 `==` PROFOND : variant (tag ∧ charges du ctor élu), record ; `!=` ; na-Kleene
//   §5 sémantiques : ordre des bras, wildcard, liaison du variant entier, exhaustivité (infer)
//   §6 ROBUSTESSE : variants DIFFÉRENTS non mélangeables, tag hors-domaine impossible, CSE
//   §7 live ≡ batch à l'OCTET + gate I7 (× @clock, × scan, × vec)
// Run : node --test --experimental-strip-types src/flux/lang/variant.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';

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
function unsupOf(src) {
  const { prog, inf } = compile(src);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `dag null attendu : ${src}`);
  return res.unsupported.map((u) => u.what).join(' | ');
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function runBoth(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const live = makeLive(dag);
  assert.ok(!('ok' in live), `live (${what})`);
  for (let i = 0; i < data.close.length; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  }
  const lc = live.sinkColumns();
  for (let s = 0; s < r.sinks.length; s++) {
    for (let c = 0; c < r.sinks[s].columns.length; c++) {
      const ua = u64(lc[s].columns[c]), ub = u64(r.sinks[s].columns[c]);
      for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `${what} sink ${s} col ${c} barre ${i} (live≡batch)`);
    }
  }
  return r;
}
function mkData(n, { naAt = [] } = {}) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * 1200;
    d.close[i] = 100 + Math.sin(i * 0.8) * 6;
    d.open[i] = 100; d.high[i] = d.close[i] + 2; d.low[i] = d.close[i] - 2; d.volume[i] = 1 + (i % 6);
    if (naAt.includes(i)) d.close[i] = NaN;
  }
  return d;
}

// ── §1 le cas d'usage : labeling de régimes ─────────────────────────────────

test('T6b §1 — labeling de RÉGIMES (Bull/Bear/Flat) : golden + ≡ la forme numérique équivalente', () => {
  const data = mkData(30);
  const src = [
    'variant Phase { Bull | Bear | Flat }',
    'm = sma(close, 5)',
    'p = if close > m then Phase.Bull else (if close < m then Phase.Bear else Phase.Flat)',
    'plot match p { Bull -> 1, Bear -> -1, Flat -> 0 }',
  ].join('\n');
  const r = runBoth(dagOf(src), data, 'régimes');
  // référence : la même logique SANS variant (des nombres nus — ce que le typage remplace)
  const ref = runBoth(dagOf('m = sma(close, 5)\nplot if close > m then 1 else (if close < m then -1 else 0)'), data, 'ref');
  const ua = u64(r.sinks[0].columns[0]), ub = u64(ref.sinks[0].columns[0]);
  for (let i = 0; i < 30; i++) assert.equal(ua[i], ub[i], `variant ≡ forme numérique (barre ${i})`);
  assert.ok(compileDagWasm(dagOf(src)).ok, 'gate I7');
});

// ── §2 constructeurs ────────────────────────────────────────────────────────

test('T6b §2 — constructeurs : nullaire (valeur), qualifié, à CHARGE (liaison), slots `na`', () => {
  const data = mkData(20);
  // charge liée + slots des AUTRES constructeurs = na (jamais lus : le bras est gardé par le tag)
  const r = runBoth(dagOf([
    'variant S { None | At(level) | Span(level, level) }',
    's = if close > open then S.At(close - open) else (if close < open then S.Span(open - close, high - low) else S.None)',
    'plot match s { At(d) -> d, Span(a, b) -> a + b, None -> 0 }',
  ].join('\n')), data, 'charges');
  for (let i = 0; i < 20; i++) {
    const c = data.close[i], o = data.open[i];
    const want = c > o ? c - o : (c < o ? (o - c) + (data.high[i] - data.low[i]) : 0);
    assert.ok(Math.abs(r.sinks[0].columns[0][i] - want) < 1e-9, `charge liée (barre ${i})`);
  }
  // ctor nullaire NON qualifié (nom simple) ≡ qualifié (mêmes octets)
  const a = runBoth(dagOf('variant P { A | B }\nq = if close > open then A else B\nplot match q { A -> 1, B -> 0 }'), data, 'nu');
  const b = runBoth(dagOf('variant P { A | B }\nq = if close > open then P.A else P.B\nplot match q { A -> 1, B -> 0 }'), data, 'qualifié');
  const ua = u64(a.sinks[0].columns[0]), ub = u64(b.sinks[0].columns[0]);
  for (let i = 0; i < 20; i++) assert.equal(ua[i], ub[i], 'nom simple ≡ qualifié');
});

// ── §3 select PAR-CHAMP (le corollaire) ────────────────────────────────────

test('T6b §3 — select PAR-CHAMP : `if` entre RECORDS (kernel-records compris) et entre variants', () => {
  const data = mkData(24);
  // if entre deux bollinger (kernel-records) — était HORS TRANCHE avant T6b
  const r = runBoth(dagOf('bb = if close > open then bollinger(close, 5) else bollinger(close, 8)\nplot bb.upper - bb.lower'), data, 'if-record');
  const ref = runBoth(dagOf('a = bollinger(close, 5)\nb = bollinger(close, 8)\nplot if close > open then a.upper - a.lower else b.upper - b.lower'), data, 'ref');
  const ua = u64(r.sinks[0].columns[0]), ub = u64(ref.sinks[0].columns[0]);
  for (let i = 0; i < 24; i++) assert.equal(ua[i], ub[i], `select par-champ ≡ select par-projection (barre ${i})`);
  // if IMBRIQUÉ entre variants (le tag devient lui-même un select)
  const v = runBoth(dagOf('variant P { A | B }\nq = if close > open then (if volume > 3 then P.A else P.B) else P.B\nplot match q { A -> 1, B -> 0 }'), data, 'if-variant');
  for (let i = 0; i < 24; i++) {
    assert.equal(v.sinks[0].columns[0][i], data.close[i] > data.open[i] && data.volume[i] > 3 ? 1 : 0, `tag calculé (barre ${i})`);
  }
  assert.ok(compileDagWasm(dagOf('bb = if close > open then bollinger(close, 5) else bollinger(close, 8)\nplot bb.middle')).ok, 'gate I7');
});

// ── §4 égalité profonde ─────────────────────────────────────────────────────

test('T6b §4 — `==` PROFOND : variant (tag ∧ charges du ctor ÉLU), record, `!=`, na-Kleene', () => {
  const data = mkData(20);
  const r = runBoth(dagOf('variant P { A | B }\nq = if close > open then P.A else P.B\nmark q == P.A'), data, 'eq-tag');
  for (let i = 0; i < 20; i++) assert.equal(r.sinks[0].columns[0][i], data.close[i] > data.open[i] ? 1 : 0, `tag == (barre ${i})`);
  // un variant à CHARGE : deux valeurs identiques sont égales MÊME si les slots des autres
  // constructeurs sont na (c'est le piège que la forme « ⋀ tous les slots » raterait)
  const eq = runBoth(dagOf([
    'variant S { N | At(level) }',
    'a = if close > open then S.At(close - open) else S.N',
    'b = if close > open then S.At(close - open) else S.N',
    'mark a == b',
  ].join('\n')), data, 'eq-payload');
  assert.ok(eq.sinks[0].columns[0].every((v) => v === 1), 'valeurs identiques ⇒ égales (slots na ignorés)');
  // charges DIFFÉRENTES ⇒ différentes (quand le ctor à charge est élu)
  const ne = runBoth(dagOf([
    'variant S { N | At(level) }',
    'a = if close > open then S.At(close - open) else S.N',
    'b = if close > open then S.At(high - low) else S.N',
    'mark a != b',
  ].join('\n')), data, 'ne-payload');
  for (let i = 0; i < 20; i++) {
    const upBar = data.close[i] > data.open[i];
    const differ = upBar && (data.close[i] - data.open[i]) !== (data.high[i] - data.low[i]);
    assert.equal(ne.sinks[0].columns[0][i], differ ? 1 : 0, `!= sur charges (barre ${i})`);
  }
  // records : égalité par champ
  assert.ok(runBoth(dagOf('mark bollinger(close, 5) == bollinger(close, 5)'), data, 'eq-record').sinks[0].columns[0].some((v) => v === 1));
});

// ── §5 sémantiques de match ─────────────────────────────────────────────────

test('T6b §5 — bras en ordre TEXTUEL, wildcard, liaison du variant ENTIER, exhaustivité', () => {
  const data = mkData(16);
  // wildcard : attrape les constructeurs non listés
  const r = runBoth(dagOf('variant P { A | B | C }\nq = if close > open then P.A else P.C\nplot match q { A -> 1, _ -> 9 }'), data, 'wildcard');
  for (let i = 0; i < 16; i++) assert.equal(r.sinks[0].columns[0][i], data.close[i] > data.open[i] ? 1 : 9);
  // liaison du variant ENTIER dans le bras attrape-tout (re-matché ensuite)
  const r2 = runBoth(dagOf('variant P { A | B }\nq = if close > open then P.A else P.B\nplot match q { v -> match v { A -> 2, B -> 3 } }'), data, 'bind-variant');
  for (let i = 0; i < 16; i++) assert.equal(r2.sinks[0].columns[0][i], data.close[i] > data.open[i] ? 2 : 3);
  // exhaustivité (infer) : un constructeur manquant est REJETÉ
  {
    const { errs } = compile('variant P { A | B }\nq = if close > open then P.A else P.B\nplot match q { A -> 1 }');
    assert.ok(errs.some((d) => d.code === 'ErrTotalMatch'), errs[0]?.message ?? 'aucune erreur');
  }
  // un constructeur ÉTRANGER est rejeté
  {
    const { errs } = compile('variant P { A | B }\nvariant Q { X | Y }\nq = if close > open then P.A else P.B\nplot match q { A -> 1, X -> 2, _ -> 0 }');
    assert.ok(errs.length > 0, 'ctor étranger : erreur');
  }
});

// ── §6 robustesse ───────────────────────────────────────────────────────────

test('T6b §6 — ROBUSTESSE : variants DIFFÉRENTS non mélangeables, CSE des tags, bundle ≠ scalaire', () => {
  // deux variants de MÊME largeur ne se confondent pas (l'identité est gravée dans le champ)
  assert.match(unsupOf('variant P { A | B }\nvariant Q { X | Y }\nq = if close > open then P.A else Q.X\nplot match q { A -> 1, _ -> 0 }'), /champs différents|formes différentes|bundle/);
  // un bras rendant un bundle FACE À un scalaire : rejet propre
  assert.match(unsupOf('variant P { A | B }\nq = if close > open then P.A else P.B\nplot match q { A -> P.A, B -> 0 }'), /bundle|formes différentes|traçable/);
  // CSE : deux constructions identiques partagent leur bundle (le tag const est plié)
  const dag = dagOf('variant P { A | B }\nx = P.A\ny = P.A\nplot match x { A -> 1, B -> 0 } + match y { A -> 1, B -> 0 }');
  assert.ok(dag.nodes.filter((n) => n.o.op === 'record').length <= 1, 'les bundles identiques fusionnent (CSE)');
  // le tag d'un ctor CONST est plié : le match se réduit à une constante (zéro select résiduel)
  assert.equal(dag.nodes.filter((n) => n.o.op === 'select').length, 0, 'tag const ⇒ match plié au lowering');
});

// ── §7 moteurs ──────────────────────────────────────────────────────────────

test('T6b §7 — live ≡ batch + gate I7 : × @clock, × scan, × vec, × charges na', () => {
  const data = mkData(40, { naAt: [7, 19] });
  const programs = [
    'variant P { A | B }\nq = if close > open then P.A else P.B\nplot (match q { A -> 1, B -> 0 })@"1h"',
    'variant P { A | B }\nq = if close > open then P.A else P.B\nplot scan(0, (p) -> p + match q { A -> 1, B -> -1 })',
    'variant P { A | B }\nq = if close > open then P.A else P.B\nw = window(match q { A -> 1, B -> 0 }, 3)\nplot vec.fold(w, 0, (a, x) -> a + x)',
    'variant S { N | At(level) }\ns = if close > open then S.At(close - open) else S.N\nplot match s { At(d) -> nz(d, 0), N -> 0 }',
    'variant P { A | B }\nplot match (if close > open then P.A else P.B) { A -> ema(close, 3), B -> sma(close, 3) }',
  ];
  for (const src of programs) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
});

// ── §8 revue Z4 : résolution de constructeur (F1 inversion, F2 nu, F3 imbriqué) ──────

test('T6b §8 — F1 : deux variants partageant un nom de ctor = PROGRAMME AMBIGU (ErrTotalType)', () => {
  // AVANT : la clé nue `A` était écrasée dernier-écrit-gagne ⇒ `match p:P { A -> }` prenait le
  // `A` du DERNIER variant déclaré (index/charge de Q) ⇒ RÉPONSE INVERSÉE en silence.
  const clashA = compile('variant P { B | A(level) }\nvariant Q { A(level) | C }\np = if close > open then P.A(close - open) else P.B\nplot match p { A(v) -> 1, B -> 0 }');
  assert.ok(clashA.errs.some((d) => d.code === 'ErrTotalType'), `nom de ctor a charge partage : ErrTotalType (recu ${clashA.errs.map((d) => d.code).join(',') || 'rien'})`);
  const clashNull = compile('variant P { A | B }\nvariant Q { A | C }\nq = if close > open then Q.A else Q.C\nplot match q { A -> 1, C -> 0 }');
  assert.ok(clashNull.errs.some((d) => d.code === 'ErrTotalType'), 'nom de ctor nullaire partage : ErrTotalType');
  // ordre de declaration inverse : MEME rejet (le conflit est symetrique, pas dependant de l'ordre)
  const swapped = compile('variant Q { A(level) | C }\nvariant P { B | A(level) }\np = if close > open then P.A(close - open) else P.B\nplot match p { A(v) -> 1, B -> 0 }');
  assert.ok(swapped.errs.some((d) => d.code === 'ErrTotalType'), 'conflit symetrique quel que soit l ordre');
  // TEMOIN : le MEME variant seul (aucun conflit) donne la bonne reponse
  const data = mkData(20);
  const solo = runBoth(dagOf('variant P { B | A(level) }\np = if close > open then P.A(close - open) else P.B\nplot match p { A(v) -> 1, B -> 0 }'), data, 'F1 solo');
  solo.sinks[0].columns[0].forEach((v, i) => assert.equal(v, data.close[i] > data.open[i] ? 1 : 0, `F1 solo barre ${i} : reponse correcte (pas inversee)`));
  // un meme nom REUTILISE dans le MEME variant reste rejete (regle pre-existante), inchange
  assert.ok(compile('variant P { A | A }\nplot 0').errs.some((d) => d.code === 'ErrTotalType'), 'doublon intra-variant toujours rejete');
});

test('T6b §8 — F2 : un ctor A CHARGE ecrit NU dans un bras = ErrArg (jamais un attrape-tout muet)', () => {
  // AVANT : `At ->` (pour `At(level)`) tombait en liaison attrape-tout SILENCIEUSE ⇒ le match se
  // croyait exhaustif et rendait toujours ce bras (0 diagnostic, mauvaise reponse).
  for (const arity of ['At(level)', 'At(level, sig)']) {
    const bad = compile(`variant S { ${arity} | N }\ns = if close > open then S.N else S.N\nplot match s { At -> 1, N -> 0 }`);
    assert.ok(bad.errs.some((d) => d.code === 'ErrArg' && /charge/.test(d.message)), `${arity} nu : ErrArg reclamant les charges (recu ${bad.errs.map((d) => d.code).join(',') || 'rien'})`);
  }
  // TEMOIN : bien ecrit `At(d) ->`, ca compile et lie la charge
  assert.deepEqual(compile('variant S { At(level) | N }\ns = if close > open then S.At(close - open) else S.N\nplot match s { At(d) -> nz(d, 0), N -> 0 }').errs, [], 'At(d) explicite : compile');
  // un ctor NULLAIRE ecrit nu reste un TAG legitime (pas d over-reach du fix)
  assert.deepEqual(compile('variant S { At(level) | N }\ns = if close > open then S.At(close - open) else S.N\nplot match s { At(d) -> 1, N -> 0 }').errs, [], 'N nullaire nu : tag valide');
});

test('T6b §8 — F3 : charge BUNDLE presente pour un ctor / absente pour un autre = variant IMBRIQUE marche', () => {
  // AVANT : le slot inutilise (`Z` n a pas de charge) etait rempli d un cst NaN SCALAIRE ⇒ face a
  // la charge `Inner` (un bundle) de `W`, selectBundles voyait « bundle vs scalaire » et rejetait.
  // MAINTENANT : broadcast du NaN en bundle de MEME FORME ⇒ le match imbrique s aligne.
  const data = mkData(24);
  const nested = runBoth(dagOf('variant Inner { X | Y }\nvariant Outer { W(Inner) | Z }\no = if close > open then Outer.W(Inner.X) else Outer.Z\nplot match o { W(i) -> match i { X -> 1, Y -> 2 }, Z -> 0 }'), data, 'F3 W(Inner)|Z');
  nested.sinks[0].columns[0].forEach((v, i) => assert.equal(v, data.close[i] > data.open[i] ? 1 : 0, `F3 imbrique barre ${i}`)); // W->Inner.X->1 ; Z->0
  // R3-Z4 : profondeur 3 avec un slot na CALCULÉ (via if/match interne → select, pas cst NaN) —
  // avant, over-rejeté (`isConstNa` ne voyait que le cst NaN littéral) ; `isConstNa` récursif corrige.
  {
    const data3 = mkData(24);
    const nested3 = runBoth(dagOf('variant L1 { X | Y }\nvariant L2 { P(L1) | Q }\nvariant L3 { M(L2) | N }\no = if close > 103 then L3.M(L2.P(L1.X)) else if close < 97 then L3.M(L2.Q) else L3.N\nplot match o { M(a) -> match a { P(b) -> match b { X -> 1, Y -> 2 }, Q -> 3 }, N -> 0 }'), data3, 'F3 profondeur-3 na-calculé');
    nested3.sinks[0].columns[0].forEach((v, i) => assert.equal(v, data3.close[i] > 103 ? 1 : data3.close[i] < 97 ? 3 : 0, `prof-3 barre ${i}`));
  }
  // le slot HÉTÉROGÈNE légitime (scalaire réel vs bundle) reste REJETÉ (pas d'over-broadcast)
  assert.match(unsupOf('variant V { C(level) | D(Inner) }\nvariant Inner { X | Y }\no = if close > open then V.C(close - open) else V.D(Inner.X)\nplot match o { C(l) -> nz(l, 0), D(i) -> match i { X -> 1, Y -> 2 } }'), /formes différentes|bundle|SCALAIRE|hors tranche/);
  // charges bundle des DEUX cotes (meme arite) : inchange, toujours correct
  runBoth(dagOf('variant Inner { X | Y }\nvariant Outer { W(Inner) | V(Inner) }\no = if close > open then Outer.W(Inner.X) else Outer.V(Inner.Y)\nplot match o { W(i) -> match i { X -> 1, Y -> 2 }, V(j) -> match j { X -> 3, Y -> 4 } }'), data, 'F3 W(Inner)|V(Inner)');
  // == PROFOND entre variants dont un slot bundle est inutilise : le broadcast couvre aussi bundleEq
  runBoth(dagOf('variant Inner { X | Y }\nvariant Outer { W(Inner) | Z }\na = if close > open then Outer.W(Inner.X) else Outer.Z\nb = Outer.Z\nplot (if a == b then 1 else 0)'), data, 'F3 == imbrique');
  // I7 : le gate hostile tourne dans compileDagWasm
  const w = compileDagWasm(dagOf('variant Inner { X | Y }\nvariant Outer { W(Inner) | Z }\no = if close > open then Outer.W(Inner.X) else Outer.Z\nplot match o { W(i) -> match i { X -> 1, Y -> 2 }, Z -> 0 }'));
  assert.ok(w.ok, `F3 gate I7 : ${w.ok ? '' : w.error}`);
});

test('T6b R4-Z4 — un ctor nullaire qui SHADOWE un host-ref suit la PRÉCÉDENCE d’infer (host gagne en position de valeur)', () => {
  // AVANT : infer typait `up` couleur (HOST_REFS avant ctors) mais le DAG bâtissait un bundle
  // de variant (branche ctor AVANT la branche couleur) ⇒ déclarer `variant P { up | A }`
  // cassait `mark up == neutral` (« == entre un bundle et un scalaire », mirror-break).
  const data = mkData(16);
  const shad = dagOf('variant P { up | A }\nmark up == neutral');
  const ctrl = dagOf('mark up == neutral');
  const a = runBoth(shad, data, 'shadowed');
  const b = runBoth(ctrl, data, 'contrôle');
  for (let s = 0; s < a.sinks.length; s++) {
    for (let c = 0; c < a.sinks[s].columns.length; c++) {
      const ua = u64(a.sinks[s].columns[c]), ub = u64(b.sinks[s].columns[c]);
      for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `shadowed ≡ contrôle à l'octet (sink ${s} col ${c} barre ${i})`);
    }
  }
  assert.ok(compileDagWasm(shad).ok, 'wasm+I7 (shadowed)');
  // le ctor shadowé reste accessible QUALIFIÉ (P.up) et en bras de match ; un ctor nu SANS
  // collision host reste résolu ctor (les deux précédences coexistent)
  const q = dagOf('variant P { up | A }\np = if close > open then P.up else P.A\nplot match p { up -> 1, A -> 0 }');
  assert.ok(runDag(q, data).ok && compileDagWasm(q).ok, 'P.up qualifié + bras de match intacts');
  const bare = dagOf('variant Q { Zig | Zag }\nq = if close > open then Zig else Zag\nplot match q { Zig -> 1, Zag -> 0 }');
  assert.ok(runDag(bare, data).ok, 'ctor nullaire NU sans collision : intact');
});

test('T6b R5-Z4 — `??` RÉCURSIF sur bundles imbriqués (miroir du jumeau `if`) + bras de match statiquement MORT jamais loweré', () => {
  const data = mkData(12);
  // (a) ?? sur record IMBRIQUÉ : avant, le nz aveugle par-champ unsupait « projection .x hors
  // record » quand le jumeau `if` du MÊME programme passait — désormais ≡ à l'octet.
  const co = dagOf('r = if close > open then {a: {x: close}} else na\nplot (r ?? {a: {x: 0}}).a.x');
  const tw = dagOf('plot if close > open then close else 0');
  const a = runBoth(co, data, '?? imbriqué');
  const b = runBoth(tw, data, 'témoin if');
  const ua = u64(a.sinks[0].columns[0]), ub = u64(b.sinks[0].columns[0]);
  for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `?? imbriqué ≡ témoin à l'octet (barre ${i})`);
  assert.ok(compileDagWasm(co).ok, '?? imbriqué : wasm + gate I7');
  // prof. 3 + variante à DEUX champs imbriqués
  const p3 = dagOf('r = if close > open then {a: {b: {x: close, y: open}}} else na\nplot (r ?? {a: {b: {x: 0, y: 1}}}).a.b.y');
  assert.ok(runDag(p3, data).ok && compileDagWasm(p3).ok, '?? prof.3 bi-champ : 3 moteurs');
  // formes ≠ toujours rejetées proprement
  const { prog, inf } = compile('r = if close > open then {a: {x: close}} else na\nplot (r ?? {a: {x: 0, y: 1}}).a.x');
  assert.equal(lowerToDag(prog, inf).dag, null, 'formes imbriquées ≠ : unsup propre');

  // (b) bras statiquement MORT : son corps (match interne sur la charge) n'est plus loweré —
  // les DEUX ordres de bras, et le bras VIVANT continue de plier au const-fold.
  for (const [src, want] of [
    ['variant I { X | Y }\nvariant O { W(I) | Z }\nplot match O.Z { W(i) -> match i { X -> 1, Y -> 2 }, Z -> 0 }', 0],
    ['variant I { X | Y }\nvariant O { W(I) | Z }\nplot match O.Z { Z -> 0, W(i) -> match i { X -> 1, Y -> 2 } }', 0],
    ['variant I { X | Y }\nvariant O { W(I) | Z }\nplot match O.W(I.X) { W(i) -> match i { X -> 1, Y -> 2 }, Z -> 0 }', 1],
    ['variant I { X | Y }\nvariant O { W(I) | Z }\nplot match O.W(I.Y) { Z -> 0, W(i) -> match i { X -> 1, Y -> 2 } }', 2],
  ]) {
    const d = dagOf(src);
    const r = runDag(d, data);
    assert.ok(r.ok, `compile+run : ${src.split('\n').pop()}`);
    assert.ok(r.sinks[0].columns[0].every((v) => v === want), `const-fold → ${want}`);
    assert.ok(compileDagWasm(d).ok, 'wasm + I7');
  }
  // scrutinee RUNTIME : le chemin chaîne-de-select est INCHANGÉ (bras tous vivants)
  const rt = dagOf('variant I { X | Y }\nvariant O { W(I) | Z }\no = if close > open then O.W(I.X) else O.Z\nplot match o { W(i) -> match i { X -> 1, Y -> 2 }, Z -> 0 }');
  runBoth(rt, data, 'scrutinee runtime intact');
});

test('T6b R6-Z4 — `??` = miroir COMPLET de selectBundles (kernel-records, na-broadcast, noms) + sur-arité de motif gatée', () => {
  const data = mkData(12);
  // (a) les 4 classes qui unsupaient au R5 (fix R5 incomplet : alignNaSlot + asRecordBundle
  // manquaient) — chacune ≡ son jumeau `if` à l'octet désormais
  for (const [name, co, iff] of [
    ['kernel ?? record', 'bb = bollinger(close, 5) ?? {upper: 0.0, middle: 0.0, lower: 0.0}\nplot bb.upper', 'bb = if close > open then bollinger(close, 5) else {upper: 0.0, middle: 0.0, lower: 0.0}\nplot bb.upper'],
    ['kernel ?? kernel', 'bb = bollinger(close, 5) ?? bollinger(open, 5)\nplot bb.middle', 'bb = if close > open then bollinger(close, 5) else bollinger(open, 5)\nplot bb.middle'],
    ['bundle ?? na', 'r = {a: close} ?? na\nplot r.a', 'r = if close > open then {a: close} else na\nplot r.a'],
    ['nested ?? na', 'r = {a: {x: close}} ?? na\nplot r.a.x', 'r = if close > open then {a: {x: close}} else na\nplot r.a.x'],
  ]) {
    const a = runBoth(dagOf(co), data, `?? ${name}`);
    assert.ok(a.ok !== false, `${name} tourne`);
    // NOTE sémantique : `x ?? y` = nz par-champ ; le jumeau `if c then x else y` = select par
    // le CÔTÉ — ils coïncident quand le côté na de l'if est le fallback du ?? sur chaque barre
    // na. On vérifie ici la LOWERABILITÉ + parité 3 moteurs (runBoth) + wasm, pas l'égalité if/??
    assert.ok(compileDagWasm(dagOf(co)).ok, `${name} : wasm + I7`);
    assert.ok(runDag(dagOf(iff), data).ok, `${name} : le jumeau if tourne aussi`);
  }
  // valeurs EXACTES du cas-phare : bollinger ?? {0,0,0} ≡ nz(champ, 0) à l'octet
  const co = runBoth(dagOf('bb = bollinger(close, 5) ?? {upper: 0.0, middle: 0.0, lower: 0.0}\nplot bb.upper'), data, 'kernel??record valeurs');
  const nz = runBoth(dagOf('plot nz(bollinger(close, 5).upper, 0.0)'), data, 'témoin nz');
  const ua = u64(co.sinks[0].columns[0]), ub = u64(nz.sinks[0].columns[0]);
  for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `bollinger??record ≡ nz(champ,0) à l'octet (barre ${i})`);
  // noms de champs ≠ : REJET (le check R5 ne comparait que les longueurs — mélange positionnel)
  const nm = compile('r = {a: close} ?? {b: close}\nplot r.a');
  assert.ok(nm.errs.length > 0 || lowerToDag(nm.prog, nm.inf).dag === null, 'champs {a} ?? {b} : rejeté (jamais un mélange positionnel silencieux)');
  // (b) SUR-arité de motif ctor : ErrArg à l'infer, bras VIVANT et bras MORT (avant : vivant =
  // mirror-break infer↔lowering ; mort = non-sens compilé depuis le skip R5)
  for (const src of [
    'variant I { X | Y }\nvariant O { W(I) | Z }\no = if close > open then O.W(I.X) else O.Z\nplot match o { W(i, j) -> 1, Z -> 0 }',
    'variant I { X | Y }\nvariant O { W(I) | Z }\nplot match O.Z { W(i, j) -> 1, Z -> 0 }',
  ]) {
    assert.ok(compile(src).errs.some((d) => d.code === 'ErrArg'), `sur-arité W(i, j) : ErrArg — ${src.split('\n').pop()}`);
  }
  // témoins : arité juste + SOUS-arité (destructuration partielle, permissive des deux côtés)
  assert.ok(runDag(dagOf('variant I { X | Y }\nvariant O { W(I) | Z }\no = if close > open then O.W(I.X) else O.Z\nplot match o { W(i) -> 1, Z -> 0 }'), data).ok, 'W(i) arité juste intact');
});

test('T6b R7-Z4 — champ DÉCIMAL sous if/== runtime : rejet A11 PROPRE au lowering (réciproque du fix ?? R6)', () => {
  // AVANT : la ceinture-feuille existait dans coalesceFields (R6) mais pas dans ses jumeaux
  // selectBundles/bundleEq — un champ décimal sous if/match/== runtime PERÇAIT le lowering
  // (dec en dep de select/cmp ⇒ « dag forgé » interne 4 voies) quand le scalaire jumeau
  // avait déjà son unsup propre.
  const un = (src, what) => {
    const { prog, inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer accepte : ${what}`);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, `unsup attendu : ${what}`);
    assert.match(res.unsupported.map((u) => u.what).join(' '), /A11|toFloat/, `message A11 : ${what}`);
  };
  un('plot toFloat((if close > open then {d: 1.5d} else {d: 2.5d}).d)', 'if record champ déc');
  un('plot toFloat((if close > open then {o: {d: 1.5d}} else {o: {d: 2.5d}}).o.d)', 'prof.2');
  // R13-PILOTE : le cas `==` rejette désormais dès l'INFER (belt dec dans la récursion
  // structurelle de cmpEq — miroir du belt lowering, qui devient inatteignable ICI ; les
  // jumeaux if/?? ci-dessus passent toujours par la ceinture-feuille du lowering).
  {
    const { errs } = compile('a = {d: 1.5d}\nb = {d: 2.5d}\nplot if a == b then 1 else 0');
    assert.ok(errs.length > 0 && /égalité indéfinie/.test(errs[0].message), '== records champs déc : rejeté à l’INFER (racine)');
  }
  // témoins : cond CONST se plie AVANT selectBundles (licite) ; scalaire jumeau déjà gardé
  const data = mkData(8);
  const cst = dagOf('plot toFloat((if 1 > 0 then {d: 1.5d} else {d: 2.5d}).d)');
  const r = runDag(cst, data);
  assert.ok(r.ok && r.sinks[0].columns[0].every((v) => v === 1.5), 'cond const : pliée, 1.5 exact');
  assert.ok(compileDagWasm(cst).ok, 'cond const : wasm + I7');
});

test('T6b R8-Z4 — famille if/==/??/match CLOSE : bras et scrutinee DÉCIMAUX de match rejetés A11 au lowering', () => {
  // 3 derniers sites de la famille (les jumeaux if/==/?? étaient ceinturés R6/R7) : les bras
  // d'un match VARIANT runtime, les bras d'un match SCALAIRE, et le SCRUTINEE scalaire.
  const un = (src, what) => {
    const { prog, inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer accepte : ${what}`);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, `unsup attendu : ${what}`);
    assert.match(res.unsupported.map((u) => u.what).join(' '), /A11|toFloat/, `message A11 : ${what}`);
  };
  un('variant Sig { Up | Down }\nq = if close > open then Sig.Up else Sig.Down\nplot toFloat(match q { Up -> 1.5d, Down -> 2.5d })', 'match variant bras déc');
  un('plot toFloat(match close { na -> 1.5d, x -> 2.5d })', 'match scalaire bras déc');
  un('plot toFloat(match 1.5d { na -> 1, x -> 2 })', 'match scrutinee déc');
  // témoins : scrutinee variant CONST plie (zéro nœud runtime) ; bras non-décimaux intacts
  const data = mkData(8);
  const cst = dagOf('variant Sig { Up | Down }\nplot toFloat(match Sig.Up { Up -> 1.5d, Down -> 2.5d })');
  const r = runDag(cst, data);
  assert.ok(r.ok && r.sinks[0].columns[0].every((v) => v === 1.5), 'scrutinee const : plié, 1.5 exact');
  assert.ok(runDag(dagOf('plot match close { na -> 0, x -> x * 2 }'), data).ok, 'match scalaire f64 intact');
});

test('T6b R9-Z4 — COUVERTURE NA du match VARIANT : `_` couvre na (DESIGN), bras `na` abaissé, priorité na > `_`', () => {
  // AVANT [HIGH] : un scrutinee maybeNa traversait cmp(tagN==idx) en na ⇒ TOUTE la chaîne
  // rendait na au lieu du corps du `_` — les 3 moteurs concordaient sur la valeur FAUSSE
  // (le chemin SCALAIRE avait sa garde isVal, le variant non). [MED] : le bras `na` explicite,
  // accepté par infer (et SUGGÉRÉ par son ErrTotalMatch), était rejeté au lowering.
  const data = mkData(16);
  const naBars = (dag) => runBoth(dag, data, 'na-coverage');
  // [HIGH] ctor + `_` : le `_` reçoit les barres na
  const hi = dagOf('variant P { A | B }\nq = if close > open then P.A else na\nplot match q { A -> 1.0, _ -> 9.0 }');
  const r1 = naBars(hi);
  for (let i = 0; i < 16; i++) {
    const want = data.close[i] > data.open[i] ? 1 : 9;
    assert.equal(r1.sinks[0].columns[0][i], want, `barre ${i} : ${want} (na → _)`);
  }
  assert.ok(compileDagWasm(hi).ok, 'wasm + I7');
  // [MED] bras `na` explicite : abaissé, route les barres na
  const med = dagOf('variant P { on | off }\nplot match (if close > open then P.on else na) { on -> 1, off -> 2, na -> 0 }');
  const r2 = naBars(med);
  for (let i = 0; i < 16; i++) assert.equal(r2.sinks[0].columns[0][i], data.close[i] > data.open[i] ? 1 : 0, `barre ${i}`);
  // priorité : na > `_`
  const pri = dagOf('variant P { A | B }\nq = if close > open then P.A else na\nplot match q { A -> 1, na -> 0, _ -> 9 }');
  const r3 = naBars(pri);
  for (let i = 0; i < 16; i++) assert.equal(r3.sinks[0].columns[0][i], data.close[i] > data.open[i] ? 1 : 0, `barre ${i} : na prime`);
  // corps BUNDLE : la garde passe par selectBundles (record des deux côtés)
  const bnd = dagOf('variant P { A | B }\nq = if close > open then P.A else na\nplot (match q { A -> {v: 1.0}, _ -> {v: 9.0} }).v');
  const r4 = naBars(bnd);
  for (let i = 0; i < 16; i++) assert.equal(r4.sinks[0].columns[0][i], data.close[i] > data.open[i] ? 1 : 9, `bundle barre ${i}`);
  // scrutinee STATIQUEMENT na : le fold SCALAIRE précède le match (le `if 1 > 2` plie vers
  // le cst na scalaire, plus un bundle) ⇒ unsup PROPRE « scrutinee non-variant » — pinné
  // comme hors-tranche propre (catégorie dag.test « unsupported PROPRE ») ; le durcissement
  // staticallyNa du lowering reste défensif pour un bundle à tag const-na (naLike).
  {
    const { prog, inf, errs } = compile('variant P { A | B }\nq = if 1 > 2 then P.A else na\nplot match q { A -> 1, na -> 0, _ -> 9 }');
    assert.deepEqual(errs, [], 'infer accepte (P maybeNa)');
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, 'const-na foldé scalaire : unsup propre (hors tranche, zéro crash)');
  }
  // témoins INCHANGÉS : `_` seul ; ctor-only (non-na prouvé par infer) ; tags réels
  assert.ok(runDag(dagOf('variant P { A | B }\nq = if close > open then P.A else na\nplot match q { _ -> 9.0 }'), data).sinks[0].columns[0].every((v) => v === 9), '`_` seul : 9 partout');
  const co = dagOf('variant P { A | B }\nq = if close > open then P.A else P.B\nplot match q { A -> 1, B -> 2 }');
  const r5 = naBars(co);
  for (let i = 0; i < 16; i++) assert.equal(r5.sinks[0].columns[0][i], data.close[i] > data.open[i] ? 1 : 2, 'ctor-only inchangé');
});

test('T6b R10-Z4 — PREMIÈRE-QUI-MATCHE : les bras APRÈS l’attrape-tout sont MORTS (jamais lowerés)', () => {
  // AVANT [MED] : `naTarget = naBody ?? catchBody` était insensible à l'ORDRE — un bras `na`
  // placé APRÈS le `_` (donc MORT, le `_` couvre na) captait quand même le routage du na
  // runtime (42 au lieu du corps du `_`). Le pré-scan lastLive skippe tout bras après le
  // premier attrape-tout : ni routage, ni lowering (≡ le chemin scalaire `taken`).
  const data = mkData(16);
  const V = 'variant P { A | B }\nq = if close > open then P.A else na\n';
  const naIsCatch = (i) => (data.close[i] > data.open[i] ? null : 'na'); // barre na runtime ?
  // [MED] bras `na` mort : le na runtime suit le `_`, jamais le bras mort
  const r1 = runBoth(dagOf(V + 'plot match q { _ -> 7.0, na -> 42.0 }'), data, 'na mort');
  for (let i = 0; i < 16; i++) assert.equal(r1.sinks[0].columns[0][i], 7, `barre ${i} : 7 (le _ couvre na ; 42 = bras mort)`);
  // témoin d'ordre : AVANT le `_`, le bras na est VIVANT et prime (inchangé)
  const r2 = runBoth(dagOf(V + 'plot match q { na -> 42.0, _ -> 7.0 }'), data, 'na vivant');
  for (let i = 0; i < 16; i++) assert.equal(r2.sinks[0].columns[0][i], naIsCatch(i) ? 42 : 7, `barre ${i} : na vivant prime`);
  // double bras na : first-match — le PREMIER prime (le second, vivant mais inatteignable, perd)
  const r3 = runBoth(dagOf(V + 'plot match q { na -> 1.0, na -> 2.0, _ -> 3.0 }'), data, 'double na');
  for (let i = 0; i < 16; i++) assert.equal(r3.sinks[0].columns[0][i], naIsCatch(i) ? 1 : 3, `barre ${i} : 1er na prime`);
  // un bras CTOR mort n'est JAMAIS loweré : son corps ne coûte plus ses nœuds (A13) — preuve
  // STRUCTURELLE : `sma` dans le corps mort ⇒ zéro kernel dans le dag
  const dead = dagOf(V + 'plot match q { _ -> 7.0, A -> sma(close, 5) }');
  assert.ok(dead.nodes.every((n) => n.o.op !== 'kernel'), 'corps du bras mort jamais loweré (zéro kernel)');
  const r4 = runBoth(dead, data, 'ctor mort');
  for (let i = 0; i < 16; i++) assert.equal(r4.sinks[0].columns[0][i], 7, `barre ${i} : le _ premier gagne toujours`);
  // wasm/I7 sur les formes réparées — R13 (classe R12-Z5) : valeurs wasm sur CES données
  const w1 = compileDagWasm(dagOf(V + 'plot match q { _ -> 7.0, na -> 42.0 }'));
  assert.ok(w1.ok, 'wasm + I7 (na mort)');
  const wc1 = u64(w1.mod.run(data).sinks[0].columns[0]), bc1 = u64(r1.sinks[0].columns[0]);
  for (let i = 0; i < 16; i++) assert.equal(wc1[i], bc1[i], `na mort : wasm ≡ batch (barre ${i})`);
  const w4 = compileDagWasm(dead);
  assert.ok(w4.ok, 'wasm + I7 (ctor mort)');
  const wc4 = u64(w4.mod.run(data).sinks[0].columns[0]), bc4 = u64(r4.sinks[0].columns[0]);
  for (let i = 0; i < 16; i++) assert.equal(wc4[i], bc4[i], `ctor mort : wasm ≡ batch (barre ${i})`);
});

test('T6b R15-Z4 — `??` entre VARIANTS : remède WHOLE-VALUE gardé sur le TAG (plus de frankenstein tag-de-a/charge-de-b)', () => {
  // AVANT [HIGH] : la branche bundle de Coalesce coalesçait le bundle défonctionnalisé
  // CHAMP-PAR-CHAMP (tag ET charges indépendamment) — un variant PRÉSENT à charge na
  // absorbait la charge du fallback : S.P(close,1) ?? S.P(2,3) rendait P(2,1) sur les trous
  // de close (2001 au match), une valeur qu'AUCUN opérande ne produit ; 3 moteurs d'accord
  // sur le faux, infer-bénit, hors I7. Un variant est na SSI son TAG est na (brique isVal
  // R9) ⇒ remède EN ENTIER ; le par-champ reste pour les RECORDS (sans tag). Les nullaires
  // étaient sains par coïncidence (tag seul).
  const data = mkData(16, { naAt: [3, 9] });
  const V = 'variant S { P(price, price) }\na = S.P(close, 1)\nb = S.P(2, 3)\n';
  // tag PRÉSENT (const), charge na → a EN ENTIER (na au match), jamais P(2,1)
  const r1 = runBoth(dagOf(V + 'plot match (a ?? b) { P(x, y) -> x*1000 + y }'), data, 'whole-a');
  for (let i = 0; i < 16; i++) {
    const c = r1.sinks[0].columns[0][i];
    if ([3, 9].includes(i)) assert.ok(Number.isNaN(c), `barre ${i} : na (a entier, charge na) — 2001 = frankenstein`);
    else assert.equal(c, data.close[i] * 1000 + 1, `barre ${i} : a entier`);
  }
  // tag RUNTIME absent → b EN ENTIER (2003), jamais un mélange
  const r2 = runBoth(dagOf('variant S { P(price, price) }\nq = if close > 1e9 then S.P(close, 1) else na\nplot match (q ?? S.P(2, 3)) { P(x, y) -> x*1000 + y }'), data, 'whole-b');
  for (let i = 0; i < 16; i++) assert.equal(r2.sinks[0].columns[0][i], 2003, `barre ${i} : b entier`);
  // chaîne : a et b absents → c EN ENTIER
  const r3 = runBoth(dagOf('variant S { P(price, price) }\nq = if close > 1e9 then S.P(close, 1) else na\nr = if close > 2e9 then S.P(2, 3) else na\nplot match (q ?? r ?? S.P(7, 8)) { P(x, y) -> x*1000 + y }'), data, 'chaîne');
  for (let i = 0; i < 16; i++) assert.equal(r3.sinks[0].columns[0][i], 7008, `barre ${i} : c entier`);
  // témoins : nullaire inchangé ; record PAR-CHAMP inchangé ; variant DANS un record (prof. 2)
  const rn = runBoth(dagOf('variant P { on | off }\nq = if close > 0 then P.on else na\nplot match (q ?? P.off) { on -> 1, off -> 2 }'), data, 'nullaire');
  for (let i = 0; i < 16; i++) assert.equal(rn.sinks[0].columns[0][i], [3, 9].includes(i) ? 2 : 1, `nullaire barre ${i}`);
  const rr = runBoth(dagOf('plot ({u: close} ?? {u: 42.0}).u'), data, 'record');
  for (let i = 0; i < 16; i++) assert.equal(rr.sinks[0].columns[0][i], [3, 9].includes(i) ? 42 : data.close[i], `record barre ${i} : par-champ`);
  const rd = runBoth(dagOf('variant S { P(price, price) }\nw1 = {v: S.P(close, 1)}\nw2 = {v: S.P(2, 3)}\nplot match (w1 ?? w2).v { P(x, y) -> x*1000 + y }'), data, 'prof-2');
  for (let i = 0; i < 16; i++) {
    const c = rd.sinks[0].columns[0][i];
    if ([3, 9].includes(i)) assert.ok(Number.isNaN(c), `prof-2 barre ${i} : variant-champ EN ENTIER`);
    else assert.equal(c, data.close[i] * 1000 + 1, `prof-2 barre ${i}`);
  }
  // wasm/I7 + valeurs sur les formes réparées
  const w = compileDagWasm(dagOf(V + 'plot match (a ?? b) { P(x, y) -> x*1000 + y }'));
  assert.ok(w.ok, 'wasm + I7');
  const wc = u64(w.mod.run(data).sinks[0].columns[0]), bc = u64(r1.sinks[0].columns[0]);
  for (let i = 0; i < 16; i++) assert.equal(wc[i], bc[i], `wasm ≡ batch (barre ${i})`);
});

test('T6b R16-Z4 — nz ≡ ?? sur les BUNDLES (naRemedy unifié) : plus de compile-ok-puis-crash-runtime', () => {
  // AVANT [MEDIUM] : le builtin nz avait sa COPIE scalaire-seule — nz(record, record)
  // forgeait un nz à deps-bundle : compile ok:true, unsupported=[], puis les 3 moteurs
  // échouaient au RUNTIME (« op record non interprété » / « dag forgé ») — atteignable via
  // == (renverse le non-finding Z1-R12). naRemedy = LA machinerie unique des 2 orthographes.
  const data = mkData(16, { naAt: [3, 9] });
  // nz(rec, rec) ≡ rec ?? rec à l'OCTET (par-champ)
  const a = runBoth(dagOf('plot nz({u: close}, {u: 42.0}).u'), data, 'nz-rec');
  const b = runBoth(dagOf('plot ({u: close} ?? {u: 42.0}).u'), data, 'coalesce-rec');
  const ua = u64(a.sinks[0].columns[0]), ub = u64(b.sinks[0].columns[0]);
  for (let i = 0; i < 16; i++) assert.equal(ua[i], ub[i], `nz ≡ ?? (barre ${i})`);
  // nz(variant, variant) = WHOLE-VALUE (≡ ??, R15)
  const v = runBoth(dagOf('variant S { P(price, price) }\nplot match nz(S.P(close, 1), S.P(2, 3)) { P(x, y) -> x*1000 + y }'), data, 'nz-variant');
  for (let i = 0; i < 16; i++) {
    const c = v.sinks[0].columns[0][i];
    if ([3, 9].includes(i)) assert.ok(Number.isNaN(c), `barre ${i} : whole-value (jamais frankenstein)`);
    else assert.equal(c, data.close[i] * 1000 + 1, `barre ${i}`);
  }
  // le repro du crash : compile + TOURNE désormais (== profond de deux nz-records)
  const eq = runBoth(dagOf('mark nz({a: close, b: open}, {a: high, b: low}) == nz({a: high, b: low}, {a: close, b: open})'), data, 'nz-eq');
  assert.ok(eq.sinks[0].columns[0].every((x) => x === 0 || x === 1 || Number.isNaN(x)), 'signal na-Kleene propre, zéro crash');
  // nz(bundle) 1-arg : rejet PROPRE au lowering (bundle ?? scalaire-0 = hors tranche)
  assert.match(unsupOf('plot nz({u: close}).u'), /bundle et scalaire/, '1-arg bundle : unsup net (plus de crash)');
  // témoin scalaire + wasm valeurs
  const w = compileDagWasm(dagOf('plot nz({u: close}, {u: 42.0}).u'));
  assert.ok(w.ok, 'wasm + I7');
  const wc = u64(w.mod.run(data).sinks[0].columns[0]);
  for (let i = 0; i < 16; i++) assert.equal(wc[i], ua[i], `wasm ≡ batch (barre ${i})`);
});
