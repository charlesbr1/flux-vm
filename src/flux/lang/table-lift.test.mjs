// src/flux/lang/table-lift.test.mjs — pilier CALCUL S2 : [ColLift] (DESIGN-flux-compute §2.4)
//
// L'unique règle additive de l'arithmétique de colonne : algèbre B (± × ÷ %), [CmpOrd],
// [CmpEq] broadcast, logique, négation, not — RELEVÉES élément-par-élément sur les colonnes,
// broadcast d'un opérande scalaire, kind/tags du résultat = EXACTEMENT la règle scalaire,
// na-aware. Deux exclusions déclarées (as-built, HANDOFF §4) : ==/!= vec↔vec restent la
// [CmpEq] PROFONDE gelée (T6b) — l'élémentaire s'écrit vec.zip — ; cross_* jamais levés.
//   §1 matrice VALEURS : op × {col⊕col, col⊕scalaire, scalaire⊕col} ≡ le jumeau scalaire
//   §2 KINDS/verdicts : affine (t.high+t.low)/2, ErrDim une fois, caps ≠, cross, osc nié
//   §3 égalité : broadcast levé, profond épinglé, vec.zip élémentaire
//   §4 na-awareness + logique + not/neg
//   §5 vec<vec> (lift profond), UFCS ≡ qualifié, budget
//   §6 live ≡ batch + gate I7 wasm
// Run : node --test --experimental-strip-types src/flux/lang/table-lift.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';

// ── harnais (patron table.test.mjs) ─────────────────────────────────────────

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
function errsOf(src) {
  const { errs } = compile(src);
  assert.ok(errs.length > 0, `erreur d'infer attendue : ${src}`);
  return errs.map((d) => `${d.code} ${d.message}`).join(' | ');
}
function diagsOf(src) {
  const { inf } = compile(src);
  return inf.diagnostics;
}
function unsupOf(src) {
  const { prog, inf } = compile(src);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `dag null attendu : ${src}`);
  return res.unsupported.map((u) => u.what).join(' | ') + ' ' + res.diagnostics.map((d) => d.message).join(' | ');
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function runBoth(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const live = makeLive(dag);
  assert.ok(!('ok' in live), `live (${what})`);
  const keys = requiredAssets(dag);
  for (let i = 0; i < data.close.length; i++) {
    const assets = {};
    for (const k of keys) {
      const a = data.assets?.[k];
      if (a) assets[k] = { time: a.time[i], open: a.open[i], high: a.high[i], low: a.low[i], close: a.close[i], volume: a.volume[i] };
    }
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i], assets });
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
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    time[i] = 1700000100 + i * 60;
    const v = 100 + ((i * 37) % 23) - ((i * 11) % 7);
    close[i] = naAt.includes(i) ? NaN : v;
    open[i] = v - 1; high[i] = v + 2; low[i] = v - 3;
    volume[i] = 1000 + ((i * 13) % 29);
  }
  return { time, open, high, low, close, volume };
}
const col = (r, s, c) => r.sinks[s].columns[c];
const T = 't = {c: close, o: open, h: high, l: low, v: volume}.toTable(3)\n';

// ── §1 matrice VALEURS : chaque forme ≡ son jumeau scalaire à l'octet ───────

test('S2 §1 — col⊕col : (t.c − t.o)[2] ≡ close − open ; slot décalé ≡ jumeau décalé', () => {
  const data = mkData(12);
  const r = runBoth(dagOf(T + 'plot (t.c - t.o)[2], close - open, (t.c - t.o)[0], close[2] - open[2]'), data, 'col-col');
  for (let i = 0; i < 12; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `slot courant ≡ scalaire (barre ${i})`);
    assert.equal(u64(col(r, 0, 2))[i], u64(col(r, 0, 3))[i], `slot 0 ≡ délai 2 (barre ${i})`);
  }
});

test('S2 §1b — broadcast : col⊕scalaire ET scalaire⊕col (l’ordre des opérandes PRÉSERVÉ)', () => {
  const data = mkData(10);
  const r = runBoth(dagOf(T + 'plot (t.c * 2)[2], close * 2, (2 * t.c)[2], (t.c - 1)[2], close - 1, (1 - t.c)[2], 1 - close'), data, 'broadcast');
  for (let i = 0; i < 10; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `c*2 (barre ${i})`);
    assert.equal(u64(col(r, 0, 2))[i], u64(col(r, 0, 1))[i], `2*c ≡ c*2 (valeur, barre ${i})`);
    assert.equal(u64(col(r, 0, 3))[i], u64(col(r, 0, 4))[i], `c−1 (barre ${i})`);
    assert.equal(u64(col(r, 0, 5))[i], u64(col(r, 0, 6))[i], `1−c (l'ordre compte, barre ${i})`);
  }
});

test('S2 §1c — comparaisons/logique/négation : chaque op levée ≡ jumeau scalaire', () => {
  const data = mkData(14);
  const r = runBoth(dagOf(T + [
    'plot (t.c > t.o)[2], close > open, (t.v > 1005)[2], volume > 1005,',
    '     ((t.c > t.o) and (t.v > 1005))[2], (close > open) and (volume > 1005),',
    '     (not (t.c > t.o))[2], not (close > open), (-t.c)[2], -close, (t.c % 7)[2], close % 7',
  ].join('\n')), data, 'cmp-logic-neg');
  for (let c = 0; c < 12; c += 2) {
    for (let i = 0; i < 14; i++) {
      assert.equal(u64(col(r, 0, c))[i], u64(col(r, 0, c + 1))[i], `paire ${c} barre ${i}`);
    }
  }
});

// ── §2 KINDS / verdicts ─────────────────────────────────────────────────────

test('S2 §2 — [Affine] ride la colonne : (t.h + t.l) / 2 ≡ (high + low) / 2 (price, aucun diagnostic)', () => {
  const data = mkData(10);
  const d = diagsOf(T + 'plot ((t.h + t.l) / 2)[2], (high + low) / 2');
  assert.deepEqual(d, [], 'zéro erreur, zéro warning — la normalisation λ=1 traverse la colonne');
  const r = runBoth(dagOf(T + 'plot ((t.h + t.l) / 2)[2], (high + low) / 2'), data, 'affine');
  for (let i = 0; i < 10; i++) assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `barre ${i}`);
  // le KIND mord POSITIVEMENT (revue r2 m2 : quantity−price s'ABSORBE en quantity sans
  // erreur — un no-error est vacueux) : le summary épingle vec(price) pour le mid normalisé,
  // le mutant sans ride donnerait vec(quantity)
  const { inf } = compile(T + 'mid = (t.h + t.l) / 2\nplot mid[2]');
  const midLine = inf.summary.find((l) => l.startsWith('mid: '));
  assert.ok(midLine && /price/.test(midLine) && !/quantity/.test(midLine), `le ride affine type price — summary : ${midLine}`);
  // parité d'avertissement au site de consommation : la forme NON normalisée avertit comme
  // son jumeau scalaire (UNE fois) — le second détecteur du mutant
  const w = diagsOf(T + 'm = t.h + t.l\nplot m[2]').filter((x) => x.code === 'WarnAffine');
  assert.equal(w.length, 1, 'WarnAffine sur colonne dénormalisée, une fois');
});

test('S2 §2b — verdicts scalaires EXACTS, émis UNE fois (colonne homogène)', () => {
  // price + volume : ErrDim — exactement UN diagnostic (pas un par élément)
  const d1 = diagsOf(T + 'plot (t.c + t.v)[0]');
  assert.equal(d1.filter((x) => x.severity === 'error').length, 1, 'UN ErrDim');
  assert.match(d1[0].message, /dimensions incompatibles/);
  // caps différents
  assert.match(errsOf('a = window(close, 3)\nb = window(open, 4)\nplot (a + b)[0]'), /caps différents \(3 vs 4\)/);
  // cross_up sur colonne : hors §2.4
  assert.match(errsOf(T + 'plot (t.c cross_up t.o)[0]'), /hors \[ColLift\]/);
  // and sur colonne non-signal
  assert.match(errsOf(T + 'plot (t.c and t.o)[0]'), /and attend des signals/);
  // not sur colonne non-signal
  assert.match(errsOf(T + 'plot (not t.c)[0]'), /not attend un signal/);
  // négation d'une colonne signal : la table de ± la refuse (utiliser not)
  assert.match(errsOf(T + 'plot (-(t.c > t.o))[0]'), /négation de signal|utiliser not/);
});

test('S2 §2c — l’intervalle osc est nié par élément : -window(rsi) ∈ [-100, 0] accepté en plot borné', () => {
  const data = mkData(30);
  const r = runBoth(dagOf('w = window(rsi(close, 5), 3)\nplot (-w)[2], -rsi(close, 5)'), data, 'osc-neg');
  for (let i = 0; i < 30; i++) assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `barre ${i}`);
});

// ── §3 égalité : broadcast LEVÉ, profond ÉPINGLÉ, zip élémentaire ───────────

test('S2 §3 — == broadcast levé : (t.c == close)[2] = 1 ; profond vec↔vec ÉPINGLÉ scalaire', () => {
  const data = mkData(10);
  const r = runBoth(dagOf(T + 'w = window(close, 3)\nplot (t.c == close)[2], (t.c != close)[2], w == w'), data, 'eq');
  for (let i = 0; i < 10; i++) {
    assert.equal(col(r, 0, 0)[i], 1, `broadcast == vrai au slot courant (barre ${i})`);
    assert.equal(col(r, 0, 1)[i], 0, `broadcast != faux (barre ${i})`);
  }
  // profond : UN signal scalaire (na pendant le warm-up — Kleene sur les éléments na —, 1 ensuite)
  for (let i = 0; i < 2; i++) assert.ok(Number.isNaN(col(r, 0, 2)[i]), `deep == warm-up na (barre ${i})`);
  for (let i = 2; i < 10; i++) assert.equal(col(r, 0, 2)[i], 1, `deep == 1 (barre ${i})`);
});

test('S2 §3b — vec.zip : l’élémentaire cross-colonnes (c×v → pv), longueurs strictes, UFCS ≡ qualifié', () => {
  const data = mkData(10);
  const a = dagOf(T + 'plot vec.zip(t.c, t.v, (x, y) -> x * y)[2], close * volume');
  const b = dagOf(T + 'plot t.c.zip(t.v, (x, y) -> x * y)[2], close * volume');
  assert.equal(a.nodes.length, b.nodes.length, 'UFCS ≡ qualifié (même graphe)');
  const ra = runBoth(a, data, 'zip-q'), rb = runBoth(b, data, 'zip-u');
  for (let i = 0; i < 10; i++) {
    assert.equal(u64(col(ra, 0, 0))[i], u64(col(ra, 0, 1))[i], `zip ≡ scalaire (barre ${i})`);
    assert.equal(u64(col(ra, 0, 0))[i], u64(col(rb, 0, 0))[i], `UFCS ≡ qualifié (barre ${i})`);
  }
  // l'égalité ÉLÉMENTAIRE col↔col s'écrit zip (l'échappatoire déclarée de l'exclusion deep)
  const r2 = runBoth(dagOf(T + 'plot vec.zip(t.c, t.o, (x, y) -> x == y)[2]'), data, 'zip-eq');
  for (let i = 0; i < 10; i++) assert.equal(col(r2, 0, 0)[i], 0, `c ≠ o élément (barre ${i})`);
  // longueurs différentes : vec[min(na, nb)] — la sémantique zip de flux-collections S1
  // (union merge : collections POSSÈDE vec.* — l'unsup strict-longueurs du S2 compute
  // d'origine est REMPLACÉ par le min scellé côté collections, l'infer suit)
  const rm = runBoth(dagOf('a = window(close, 3)\nb = window(open, 4)\nz = vec.zip(a, b, (x, y) -> x + y)\nplot z[2], vec.cap(z)'), data, 'zip-min');
  assert.equal(col(rm, 0, 1)[5], 3, 'zip(3, 4) → vec[min] = 3');
  for (let i = 4; i < 10; i++) assert.equal(u64(col(rm, 0, 0))[i], u64(col(runBoth(dagOf('plot close[0] + open[1]'), data, 'zip-min-ref'), 0, 0))[i], `z[2] = a[2]+b[2] (barre ${i})`);
});

test('S2 §3c — la matrice des BORDS na de l’égalité broadcast (les 4 coins, revue r1 M3 + r2 M1)', () => {
  const data = mkData(8);
  // coin 1 — na LITTÉRAL : [CmpEq] PROFONDE scalaire, EXÉCUTABLE (valeur na Kleene) — le gel
  const r = runBoth(dagOf('w = window(close, 3)\nplot (w == na) ? 1 : 0'), data, 'eq-na-deep');
  for (let i = 0; i < 8; i++) assert.ok([0, 1].includes(col(r, 0, 0)[i]) || Number.isNaN(col(r, 0, 0)[i]), `signal scalaire (barre ${i})`);
  // coin 2 — scalaire VIVANT (src) : broadcast LEVÉ, vec<signal>, exécutable (§3 ci-dessus)
  // coin 3 — nz(na) (⊥ à l'infer, const-0 à la tranche) : l'infer route PROFOND (signal
  // scalaire) ; le résidu colonne meurt PROPREMENT à la ceinture de cond — comportement
  // pré-S2 (unsup tranche), JAMAIS un crash 3-moteurs (revue r2 M1)
  assert.match(unsupOf('w = window(close, 3)\nplot (w == nz(na)) ? 1 : 0'), /condition COLONNE|signal scalaire/);
  assert.match(unsupOf('w = window(close, 3)\nplot (w != nz(na)) ? 1 : 0'), /condition COLONNE|signal scalaire/);
  // coin 4 — const-foldé NaN (0/0) : l'infer LÈVE (lit), la tranche route profond — unsup
  // PROPRE en aval (source jamais exécutable ni fausse ; pré-S2 : rejet infer)
  assert.match(unsupOf('w = window(close, 3)\nplot (w == (0 / 0))[0]'), /vec indexé|hors tranche|scalaire/);
  // le résidu nz(na) à CHAQUE sink à dep brut (revue r3 M1) : mort PROPRE, jamais un
  // « op record non interprété » aux 3 moteurs — ceinture sinkScalar/feed généralisée
  assert.match(unsupOf('w = window(close, 3)\nplot (w == nz(na))'), /non-éclatable|COLONNE|bundle/);
  assert.match(unsupOf('w = window(close, 3)\nmark (w == nz(na)) "x"'), /COLONNE|bundle|scalaire/);
  assert.match(unsupOf('w = window(close, 3)\nalert (w == nz(na)) "x"'), /COLONNE|bundle|scalaire/);
  assert.match(unsupOf('w = window(close, 3)\nassert (w == nz(na)) "x"'), /COLONNE|bundle|scalaire/);
  assert.match(unsupOf('w = window(close, 3)\nplot match (w == nz(na)) { na -> 0, _ -> 1 }'), /COLONNE|vec|scalaire/);
  // …et aux consommateurs de FLUX scalaire (kernels/math/délais/window — clôture TOTALE
  // post-DCE, revue r4 : AUCUN op record ne survit, pour tout consommateur présent/futur)
  assert.match(unsupOf('w = window(close, 3)\ny = (w == nz(na))\nplot cum(y)'), /COLONNE|bundle|résidu/);
  assert.match(unsupOf('w = window(close, 3)\ny = (w == nz(na))\nplot math.abs(y)'), /COLONNE|bundle|résidu/);
  assert.match(unsupOf('w = window(close, 3)\ny = (w == nz(na))\nplot y[1]'), /COLONNE|bundle|résidu|vec indexé/);
  assert.match(unsupOf('w = window(close, 3)\ny = (w == nz(na))\nplot window(y, 2)[0]'), /COLONNE|bundle|résidu|scalaire/);
  assert.match(unsupOf('w = window(close, 3)\ny = (w == nz(na))\nplot sma(y, 3)'), /COLONNE|bundle|résidu/);
  // colorBars : le SEUL sink dont la gate d'infer ADMET le signal-résidu (pas défensif !)
  assert.match(unsupOf('w = window(close, 3)\ncolor bars: (w == nz(na))'), /COLONNE|bundle|scalaire/);
  // valeurs du broadcast na ARITHMÉTIQUE (jumeaux R34 : na+[1,2] ≡ 1+[1,2] liftent tous deux)
  const r2 = runBoth(dagOf('y = na + [1, 2]\nz = 1 + [1, 2]\nplot y[0], y[1], z[0], z[1]'), data, 'na-broadcast');
  for (let i = 0; i < 8; i++) {
    assert.ok(Number.isNaN(col(r2, 0, 0)[i]) && Number.isNaN(col(r2, 0, 1)[i]), `na+[1,2] = [na, na] (barre ${i})`);
    assert.equal(col(r2, 0, 2)[i], 2, '1+[1,2][0] = 2');
    assert.equal(col(r2, 0, 3)[i], 3, '1+[1,2][1] = 3');
  }
});

test('S2 §3d — décimal ⊗ colonne décimale : broadcast et col⊕col EXACTS (le fast-path dec ne préempte plus, revue r1 M1)', () => {
  const data = mkData(6);
  const r = runBoth(dagOf('y = 1.5d + [2.0d, 3.0d]\nz = [1.5d] * [2.0d]\nplot toFloat(y[0]), toFloat(y[1]), toFloat(z[0]), toFloat(1.5d == [1.5d, 2.0d][0] ? 1.0 : 0.0)'), data, 'dec-broadcast');
  for (let i = 0; i < 6; i++) {
    assert.equal(col(r, 0, 0)[i], 3.5, '1.5d + 2.0d = 3.5');
    assert.equal(col(r, 0, 1)[i], 4.5, '1.5d + 3.0d = 4.5');
    assert.equal(col(r, 0, 2)[i], 3, '1.5d × 2.0d = 3.0');
    assert.equal(col(r, 0, 3)[i], 1, '1.5d == 1.5d (élément) exact');
  }
});

// ── §4 na-awareness ─────────────────────────────────────────────────────────

test('S2 §4 — na par élément : un close na rend l’élément levé na (cmp, arith), les autres slots intacts', () => {
  const data = mkData(10, { naAt: [5] });
  const r = runBoth(dagOf(T + 'plot (t.c - t.o)[2], (t.c > t.o)[2], (t.c - t.o)[1]'), data, 'na');
  assert.ok(Number.isNaN(col(r, 0, 0)[5]), 'arith na à la barre 5');
  assert.ok(Number.isNaN(col(r, 0, 1)[5]), 'cmp na à la barre 5');
  assert.ok(!Number.isNaN(col(r, 0, 0)[4]), 'barre 4 intacte');
  assert.ok(Number.isNaN(col(r, 0, 2)[6]), 'slot 1 (délai 1) na à la barre 6');
  assert.ok(!Number.isNaN(col(r, 0, 2)[7]), 'slot 1 barre 7 intacte');
});

// ── §5 profondeur, UFCS, budget ─────────────────────────────────────────────

test('S2 §5 — lift PROFOND : vec<vec> ⊕ scalaire récursé élément-par-élément', () => {
  const data = mkData(8);
  const r = runBoth(dagOf('ll = [window(close, 2), window(open, 2)]\nplot (ll + 1)[0][1], close + 1, (ll + 1)[1][1], open + 1'), data, 'deep');
  for (let i = 0; i < 8; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `[0][1] ≡ close+1 (barre ${i})`);
    assert.equal(u64(col(r, 0, 2))[i], u64(col(r, 0, 3))[i], `[1][1] ≡ open+1 (barre ${i})`);
  }
});

test('S2 §5b — un record NOMMÉ sous un op arithmétique/unaire meurt PROPREMENT (jamais un échec tardif moteur)', () => {
  assert.match(unsupOf('s = series("ETH-USD")\nplot (s + 1).close'), /record\/variant|projeter un champ/);
  // les unaires : mêmes ceintures (l'infer rejette déjà — la tranche reste propre)
  assert.match(errsOf('s = series("ETH-USD")\nplot (-s).close'), /négation de record/);
});

test('S2 §5c — unaires PROFONDS : -vec<vec> ≡ 0 − vec<vec> (loi métamorphique) ; -[na] traverse', () => {
  const data = mkData(8);
  const r = runBoth(dagOf('ll = [window(close, 2), window(open, 2)]\nplot (-ll)[0][1], (0 - ll)[0][1], -close'), data, 'deep-neg');
  for (let i = 0; i < 8; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `−ll ≡ 0−ll (barre ${i})`);
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 2))[i], `≡ −close (barre ${i})`);
  }
  // colonne de na : na in → na out (le scalaire -na passe tel quel)
  const r2 = runBoth(dagOf('y = -[na, na]\nplot y[0]'), data, 'neg-na-col');
  for (let i = 0; i < 8; i++) assert.ok(Number.isNaN(col(r2, 0, 0)[i]), `[na] nié = na (barre ${i})`);
  // not profond : vec<vec<signal>>
  const r3 = runBoth(dagOf('ss = [[close > open, close > open]]\nplot (not ss)[0][0], not (close > open)'), data, 'deep-not');
  for (let i = 0; i < 8; i++) assert.equal(u64(col(r3, 0, 0))[i], u64(col(r3, 0, 1))[i], `not profond (barre ${i})`);
});

test('S2 §5d — @clock : lift sur récepteur LIÉ ≡ jumeau window (feuilles échantillonnées — loi S1 r2)', () => {
  const data = mkData(22);
  const r = runBoth(dagOf([
    'r = {c: close}',
    'plot ((r.toTable(2)).c * 2)[1] @ "5m", (window(close, 2)[1] * 2) @ "5m", (-(r.toTable(2)).c)[1] @ "5m", (-window(close, 2)[1]) @ "5m"',
  ].join('\n')), data, '@lift');
  for (let i = 0; i < 22; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `lift lié ≡ window (barre ${i})`);
    assert.equal(u64(col(r, 0, 2))[i], u64(col(r, 0, 3))[i], `neg lié ≡ window (barre ${i})`);
  }
});

// ── §6 live ≡ batch + gate I7 ───────────────────────────────────────────────

test('S2 §6 — gate I7 : la matrice [ColLift] compile en WASM byte-identique', () => {
  const data = mkData(16, { naAt: [7] });
  for (const src of [
    T + 'plot (t.c - t.o)[2], ((t.h + t.l) / 2)[1], (t.c * 2)[0]',
    T + 'plot (t.c > t.o)[2], ((t.c > t.o) and (t.v > 1005))[1], (not (t.v > 1005))[2]',
    T + 'plot (-t.c)[2], (t.c == close)[2], (t.c % 7)[1]',
    T + 'plot vec.zip(t.c, t.v, (x, y) -> x * y)[2], vec.zip(t.c, t.o, (x, y) -> x == y)[0]',
  ]) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
});
