// src/flux/lang/vecstd.test.mjs — D4 : la stdlib `vec.*` (§4.6.3) + `match` ANALYSE (§4.6.2).
//
// ARCHITECTURE : tout est DÉPLIÉ au lowering (zéro op runtime neuf) ⇒ I7 hérité ; on prouve
// ici la SÉMANTIQUE, la ROBUSTESSE (totalité, na, bundles) et la PERFORMANCE (comptes de
// nœuds — le réseau vit dans le graphe PAR BARRE : chaque nœud est un coût par barre).
//
//   §1 les RÉSEAUX (purs, hors DAG) : Batcher (tri complet) et sélection top-K bitonique —
//      validés sur TOUTES les permutations (n ≤ 8 × tous k) + aléatoire seedé (doublons,
//      clés ∞), MUTANT prouvé (un comparateur retiré ⇒ ne trie plus)
//   §2 PERFORMANCE : comptes de nœuds épinglés (le partial-select DOIT battre le tri complet)
//   §3 sémantiques scellées : sortBy (croissant, na en QUEUE, STABLE par (clé, slot) —
//      décision owner ties : k-const ≡ k-runtime à l'octet, ties compris),
//      topK (k plus GRANDES clés, décroissant, queue na ; k const/runtime/omis/≤0/>n)
//   §4 where / mask / setAt / update / findIndex / fill / range — goldens + totalité
//   §5 ROBUSTESSE : éléments BUNDLE rejetés proprement, cap n ≤ 32, budget §3.2.7,
//      indices/masques/prédicats na
//   §6 lois métamorphiques : sortBy ∘ permutation ≡ sortBy ; topK(k=n) ≡ sortBy décroissant
//   §7 live ≡ batch à l'OCTET + gate I7 (matrice) ; UFCS ≡ appel qualifié (mêmes octets)
//   §8 `match` : na-éliminateur (≡ nz à l'OCTET), liaison, ordre des bras, record, ctor unsup
// Run : node --test --experimental-strip-types src/flux/lang/vecstd.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, batcherPairs, bitonicMergePairs, VEC_SORT_MAX, requiredAssets } from './dag.ts';
import { runDag } from './interp.ts';
import { MAX_NODES } from './limits.ts'; // pins de budget §2 (décision owner ties : 3072)
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';

// ── harnais ─────────────────────────────────────────────────────────────────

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
  return res.unsupported.map((u) => u.what).join(' | ') + ' ' + res.diagnostics.map((d) => d.message).join(' | ');
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function runBoth(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const live = makeLive(dag);
  assert.ok(!('ok' in live), `live (${what})`);
  const keys = requiredAssets(dag); // T2 : le live doit recevoir les barres d'actifs ALIGNÉES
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
/** série dont la fenêtre de 5 barres à l'index i porte des valeurs DISTINCTES et mélangées. */
function mixData(n, { naAt = [] } = {}) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * 1200;
    d.close[i] = 100 + ((i * 37) % 17); // permutation mélangée, valeurs distinctes par fenêtre
    d.open[i] = 50 + ((i * 13) % 7);
    d.high[i] = d.close[i] + 2; d.low[i] = d.close[i] - 2; d.volume[i] = 10 + (i % 5);
    if (naAt.includes(i)) d.close[i] = NaN;
  }
  return d;
}

// ── §1 les réseaux (purs) ───────────────────────────────────────────────────

/** simulateurs JS des réseaux — MIROIRS EXACTS du lowering (mêmes générateurs importés). */
const sortNet = (e, k) => {
  e = e.slice(); k = k.slice();
  for (const [a, b] of batcherPairs(e.length)) if (k[b] < k[a]) { [e[a], e[b]] = [e[b], e[a]]; [k[a], k[b]] = [k[b], k[a]]; }
  return { e, k };
};
const mergeKeepK = (A, B, K) => {
  const e = [], k = [];
  for (let i = 0; i < K; i++) { const j = K - 1 - i; const takeB = B.k[j] < A.k[i]; e.push(takeB ? B.e[j] : A.e[i]); k.push(takeB ? B.k[j] : A.k[i]); }
  for (const [a, b] of bitonicMergePairs(K)) if (k[b] < k[a]) { [e[a], e[b]] = [e[b], e[a]]; [k[a], k[b]] = [k[b], k[a]]; }
  return { e, k };
};
const topKNet = (elems, keys, keep) => {
  const n = elems.length;
  let K = 1; while (K < keep) K *= 2;
  if (K >= n) return sortNet(elems, keys);
  let chunks = [];
  for (let i = 0; i < n; i += K) {
    const e = elems.slice(i, i + K), k = keys.slice(i, i + K);
    while (e.length < K) { e.push(NaN); k.push(Infinity); }
    chunks.push(sortNet(e, k));
  }
  while (chunks.length > 1) {
    const nx = [];
    for (let i = 0; i < chunks.length; i += 2) { if (i + 1 >= chunks.length) { nx.push(chunks[i]); continue; } nx.push(mergeKeepK(chunks[i], chunks[i + 1], K)); }
    chunks = nx;
  }
  return chunks[0];
};
const permutations = (n) => {
  const out = [];
  const g = (a, r) => { if (!r.length) { out.push(a); return; } r.forEach((x, i) => g([...a, x], r.filter((_, j) => j !== i))); };
  g([], Array.from({ length: n }, (_, i) => i));
  return out;
};

test('D4 §1 — Batcher : compte de comparateurs THÉORIQUE + trie TOUTES les permutations (n ≤ 8)', () => {
  assert.deepEqual([2, 4, 8, 16, 32].map((n) => batcherPairs(n).length), [1, 5, 19, 63, 191], 'comptes Batcher canoniques');
  assert.deepEqual(batcherPairs(1), [], 'n < 2 : réseau vide');
  assert.deepEqual(batcherPairs(0), []);
  for (let n = 2; n <= 8; n++) {
    for (const p of permutations(n)) {
      const { k } = sortNet(p.map((x) => `e${x}`), p.slice());
      assert.deepEqual(k, p.slice().sort((a, b) => a - b), `Batcher trie n=${n} ${p}`);
    }
    // les comparateurs sont toujours (a < b) — un réseau bien formé
    for (const [a, b] of batcherPairs(n)) assert.ok(a < b && b < n, `comparateur (${a},${b}) valide`);
  }
});

test('D4 §1b — sélection top-K bitonique : EXHAUSTIF (toutes permutations n ≤ 8 × tous k) + éléments SUIVEURS', () => {
  let cases = 0;
  for (let n = 2; n <= 8; n++) {
    for (const p of permutations(n)) {
      for (let k = 1; k <= n; k++) {
        cases++;
        const res = topKNet(p.map((x) => `e${x}`), p.slice(), k);
        const want = p.slice().sort((a, b) => a - b).slice(0, k);
        assert.deepEqual(res.k.slice(0, k), want, `topK n=${n} k=${k} ${p}`);
        assert.deepEqual(res.e.slice(0, k), want.map((x) => `e${x}`), 'les ÉLÉMENTS suivent leur clé');
      }
    }
  }
  assert.ok(cases > 360000, `couverture exhaustive (${cases} cas)`);
});

test('D4 §1c — top-K : doublons + clés ∞ (les `na`) — aléatoire SEEDÉ, n jusqu’à 32 (zéro flaky)', () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let t = 0; t < 2000; t++) {
    const n = [5, 7, 12, 16, 31, 32][Math.floor(rnd() * 6)];
    const k = 1 + Math.floor(rnd() * n);
    const keys = Array.from({ length: n }, () => (rnd() < 0.25 ? Infinity : Math.floor(rnd() * 5))); // doublons + na→∞
    const res = topKNet(keys.map((_, i) => i), keys, k);
    assert.deepEqual(res.k.slice(0, k), keys.slice().sort((a, b) => a - b).slice(0, k), `n=${n} k=${k}`);
  }
});

test('D4 §1d — MUTANT : un comparateur retiré ⇒ le réseau NE TRIE PLUS (la preuve mord)', () => {
  const n = 8;
  const full = batcherPairs(n);
  let mutantsKilled = 0;
  for (let drop = 0; drop < full.length; drop++) {
    const net = full.filter((_, i) => i !== drop);
    const broken = permutations(n).some((p) => {
      const w = p.slice();
      for (const [a, b] of net) if (w[b] < w[a]) { const t = w[a]; w[a] = w[b]; w[b] = t; }
      return w.some((v, i) => v !== i);
    });
    if (broken) mutantsKilled++;
  }
  assert.equal(mutantsKilled, full.length, 'CHAQUE comparateur est nécessaire (aucun mutant ne survit)');
});

// ── §2 performance (le réseau vit dans le graphe : chaque nœud = un coût PAR BARRE) ──

test('D4 §2 — PERF : le réseau partiel ne PERD jamais et gagne 10–30 % aux k utiles (mesuré)', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  const outs = (expr, k) => Array.from({ length: k }, (_, i) => `${expr}[${i}]`).join(', ');
  // COMPARAISON HONNÊTE : même clé (décroissante) des deux côtés — le tri complet bénéficie
  // DÉJÀ du DCE (qui élague le réseau aux comparateurs qui alimentent les sorties consommées)
  const full = (n, k) => nodesOf(`w = window(close, ${n})\nplot ${outs('vec.sortBy(w, (x) -> -x)', k)}`);
  const part = (n, k) => nodesOf(`w = window(close, ${n})\nplot ${outs(`vec.topK(w, (x) -> x, ${k})`, k)}`);
  // k = 1 : le DCE élague le Batcher EXACTEMENT au tournoi ⇒ ÉGALITÉ (rien à gagner)
  assert.equal(part(16, 1), full(16, 1), 'k=1 : DCE(tri complet) ≡ sélection partielle');
  assert.equal(part(32, 1), full(32, 1));
  // k intermédiaires : la sélection partielle GAGNE (le min croisé coûte 8 nœuds — prédicat
  // lexicographique (clé, slot) + 3 select —, le compare-échange 11 ; et les blocs ≪ n ne
  // trient jamais tout)
  assert.ok(part(16, 2) < full(16, 2) * 0.8, `n=16 k=2 : ${part(16, 2)} < 80 % de ${full(16, 2)}`);
  assert.ok(part(16, 4) < full(16, 4) * 0.95, `n=16 k=4 : ${part(16, 4)} < ${full(16, 4)}`);
  assert.ok(part(32, 4) < full(32, 4) * 0.8, `n=32 k=4 : ${part(32, 4)} < 80 % de ${full(32, 4)}`);
  // k ≥ n : DÉGÉNÉRESCENCE prouvée — un seul chemin de code (le tri complet)
  assert.equal(part(16, 16), full(16, 16), 'k = n : la sélection dégénère au tri complet');
  // BUDGET (§3.2.7, MAX_NODES=3072 — décision owner ties : comparateurs lexicographiques
  // (clé, slot) à 11 nœuds ⇒ budget relevé pour que TOUT tri n ≤ 32 vive spec-exact) : à
  // n=32, un tri complet toutes-sorties pèse ~2,1 k nœuds — il TIENT, clé triviale ou non ;
  // DEUX réseaux n=32 à clés ≠ (le CSE ne partage qu'à clé identique) débordent : rejet
  // HONNÊTE, jamais un déroulé pathologique silencieux
  const all32 = nodesOf(`w = window(close, 32)\nplot ${outs('vec.sortBy(w, (x) -> x)', 32)}`);
  assert.ok(all32 > 2000 && all32 <= MAX_NODES, `n=32 toutes sorties : ${all32} nœuds, sous le plafond MAX_NODES (${MAX_NODES})`);
  const key32 = nodesOf(`w = window(close, 32)\nplot ${outs('vec.sortBy(w, (x) -> x * 2 - open)', 32)}`);
  assert.ok(key32 > 2000 && key32 <= MAX_NODES, `clé non-triviale à n=32 : VIT désormais (${key32} nœuds — décision owner ties)`);
  assert.match(unsupOf(`w = window(close, 32)\nplot ${outs('vec.sortBy(w, (x) -> -x)', 32)}, ${outs('vec.sortBy(w, (x) -> x * 2 - open)', 32)}`), /maxNodes|ErrTotal/, 'DEUX réseaux n=32 à clés ≠ : budget §3.2.7');
  assert.ok(nodesOf('w = window(close, 32)\nplot vec.sortBy(w, (x) -> x)[0]') < 600, 'une seule sortie : le DCE élague (min-path lexicographique, mesuré 471)');
  // la relève du budget est ÉMISSIBLE : un tri n=32 clé non-triviale toutes-sorties (~2,2 k
  // nœuds) compile en wasm ET passe le gate I7 (émission plein-budget prouvée en suite)
  assert.ok(compileDagWasm(dagOf(`w = window(close, 32)\nplot ${outs('vec.sortBy(w, (x) -> x * 2 - open)', 32)}`)).ok, 'plein budget : émission wasm + gate I7');
  // …et le tri ÉLAGUÉ par DCE reste JUSTE (le min d'une fenêtre de 16 ≡ le kernel lowest)
  const data = mixData(30);
  const r = runBoth(dagOf('w = window(close, 16)\nplot vec.sortBy(w, (x) -> x)[0], lowest(close, 16)'), data, 'dce-correct');
  for (let i = 15; i < 30; i++) assert.equal(r.sinks[0].columns[0][i], r.sinks[0].columns[1][i], `min élagué ≡ lowest (barre ${i})`);
});

// ── §3 sémantiques scellées ─────────────────────────────────────────────────

test('D4 §3 — sortBy : CROISSANT, clés `na` en QUEUE, éléments préservés (goldens)', () => {
  const data = mixData(20);
  const r = runBoth(dagOf('w = window(close, 5)\nplot vec.sortBy(w, (x) -> x)[0], vec.sortBy(w, (x) -> x)[4]'), data, 'sortBy');
  for (let i = 4; i < 20; i++) {
    const win = [data.close[i - 4], data.close[i - 3], data.close[i - 2], data.close[i - 1], data.close[i]].sort((a, b) => a - b);
    assert.equal(r.sinks[0].columns[0][i], win[0], `min (barre ${i})`);
    assert.equal(r.sinks[0].columns[1][i], win[4], `max (barre ${i})`);
  }
  // clés na EN QUEUE, et l'ÉLÉMENT na est PRÉSERVÉ (pas remplacé par +∞)
  const dn = mixData(20, { naAt: [7] });
  const r2 = runBoth(dagOf('w = window(close, 3)\nplot vec.sortBy(w, (x) -> x)[0], vec.sortBy(w, (x) -> x)[2]'), dn, 'sortBy-na');
  for (const i of [7, 8, 9]) { // les 3 fenêtres contenant la barre 7
    assert.ok(Number.isFinite(r2.sinks[0].columns[0][i]), `position 0 = une VALEUR (barre ${i})`);
    assert.ok(Number.isNaN(r2.sinks[0].columns[1][i]), `position 2 = le na (queue) — barre ${i}`);
  }
});

test('D4 §3b — topK : k plus GRANDES clés, DÉCROISSANT, queue na ; k const / runtime / omis / ≤0 / >n', () => {
  const data = mixData(20);
  const r = runBoth(dagOf('w = window(close, 5)\nplot vec.topK(w, (x) -> x, 2)[0], vec.topK(w, (x) -> x, 2)[1], vec.topK(w, (x) -> x, 2)[2]'), data, 'topK');
  for (let i = 4; i < 20; i++) {
    const win = [data.close[i - 4], data.close[i - 3], data.close[i - 2], data.close[i - 1], data.close[i]].sort((a, b) => b - a);
    assert.equal(r.sinks[0].columns[0][i], win[0], `1er = la plus grande (barre ${i})`);
    assert.equal(r.sinks[0].columns[1][i], win[1], `2e (barre ${i})`);
    assert.ok(Number.isNaN(r.sinks[0].columns[2][i]), 'au-delà de k : na');
  }
  // k RUNTIME (knob) : tri complet + masque `r < k` — total
  const { prog, inf } = compile('k = input(2, 0..5)\nw = window(close, 5)\nplot vec.topK(w, (x) -> x, k)[1]');
  const res = lowerToDag(prog, inf);
  assert.ok(res.dag);
  const kid = res.dag.nodes.find((n) => n.o.op === 'input').id;
  const at = (kv) => { const rr = runDag(res.dag, data, new Map([[kid, kv]])); assert.ok(rr.ok); return rr.sinks[0].columns[0][10]; };
  const win10 = [data.close[6], data.close[7], data.close[8], data.close[9], data.close[10]].sort((a, b) => b - a);
  assert.equal(at(2), win10[1], 'k=2 : la position 1 existe');
  assert.ok(Number.isNaN(at(1)), 'k=1 : la position 1 est na');
  assert.ok(Number.isNaN(at(0)), 'k=0 : tout na');
  // k omis = tri DÉCROISSANT complet ; k ≤ 0 et k > n (const)
  const r2 = runBoth(dagOf('w = window(close, 4)\nplot vec.topK(w, (x) -> x)[0], vec.topK(w, (x) -> x, 9)[3], vec.topK(w, (x) -> x, 0)[0]'), data, 'topK-bornes');
  const win = [data.close[7], data.close[8], data.close[9], data.close[10]].sort((a, b) => b - a);
  assert.equal(r2.sinks[0].columns[0][10], win[0], 'k omis = tri décroissant');
  assert.equal(r2.sinks[0].columns[1][10], win[3], 'k > n : clampé à n');
  assert.ok(Number.isNaN(r2.sinks[0].columns[2][10]), 'k = 0 : tout na');
});

// ── §4 where / mask / setAt / update / findIndex / fill / range ─────────────

test('D4 §4 — where / mask / setAt / update / findIndex / fill / range (goldens + totalité)', () => {
  const data = mixData(16);
  const r = runBoth(dagOf([
    'w = window(close, 3)\n',
    'plot vec.where(w, (x) -> x > 105)[2]',
    ', vec.mask(w, [1, 0, 1])[1]',
    ', vec.setAt(w, 1, 0)[1]',
    ', vec.update(w, 2, (x) -> x * 2)[2]',
    ', vec.findIndex(w, (x) -> x > 105)',
    ', vec.fill(3, close)[2]',
    ', vec.range(4)[3]',
  ].join('')), data, 'vec-std');
  const [wh, mk, sa, up, fi, fl, rg] = r.sinks[0].columns;
  for (let i = 2; i < 16; i++) {
    const win = [data.close[i - 2], data.close[i - 1], data.close[i]];
    assert.equal(wh[i], win[2] > 105 ? win[2] : NaN, `where (barre ${i})`, () => Number.isNaN(wh[i]) && !(win[2] > 105));
    assert.ok(Number.isNaN(mk[i]), 'mask [1,0,1] : la position 1 est masquée ⇒ na');
    assert.equal(sa[i], 0, 'setAt(1, 0)');
    assert.equal(up[i], win[2] * 2, 'update(2, ×2)');
    const want = win.findIndex((x) => x > 105);
    if (want < 0) assert.ok(Number.isNaN(fi[i]), 'findIndex : aucun ⇒ na');
    else assert.equal(fi[i], want, 'findIndex : PREMIER indice');
    assert.equal(fl[i], data.close[i], 'fill(3, close)');
    assert.equal(rg[i], 3, 'range(4)[3]');
  }
});

test('D4 §4b — TOTALITÉ : indice/masque/prédicat `na` — jamais un throw, jamais une valeur folle', () => {
  const data = mixData(12, { naAt: [5] });
  // setAt/update à indice RUNTIME na (l'input clampé ne peut pas être na : on passe par un
  // indice CALCULÉ na — close-close+na… ; ici : un indice hors-borne const ⇒ vec INCHANGÉ)
  const r = runBoth(dagOf('w = window(close, 3)\nplot vec.setAt(w, 9, 0)[1], vec.update(w, -1, (x) -> 0)[1]'), data, 'oob');
  for (let i = 2; i < 12; i++) {
    if (Number.isNaN(data.close[i - 1])) continue;
    assert.equal(r.sinks[0].columns[0][i], data.close[i - 1], 'setAt hors-borne : vec INCHANGÉ');
    assert.equal(r.sinks[0].columns[1][i], data.close[i - 1], 'update indice négatif : vec INCHANGÉ');
  }
  // prédicat na ⇒ FAUX (where masque, findIndex saute)
  const r2 = runBoth(dagOf('w = window(close, 3)\nplot vec.where(w, (x) -> x > 0)[1], vec.findIndex(w, (x) -> x > 0)'), data, 'pred-na');
  assert.ok(Number.isNaN(r2.sinks[0].columns[0][6]), 'where : élément na ⇒ prédicat na ⇒ FAUX ⇒ na');
  assert.equal(r2.sinks[0].columns[1][6], 0, 'findIndex : saute le na, trouve le premier VRAI');
});

// ── §5 robustesse ───────────────────────────────────────────────────────────

test('D4 §5 — ROBUSTESSE : éléments BUNDLE rejetés, cap n ≤ 32, vec non-littéral, lambda mal formée', () => {
  // un vec de RECORDS ne passe pas dans un select : rejet PROPRE au lowering
  assert.match(unsupOf('bb = bollinger(close, 5)\nplot vec.sortBy([bb, bb], (r) -> r.upper)[0].upper'), /SCALAIRES|vec/, 'vec de records → unsup');
  assert.match(unsupOf('bb = bollinger(close, 5)\nplot vec.where([bb, bb], (r) -> 1)[0].upper'), /SCALAIRES|vec/);
  // …mais map (projection au LOWERING) reste licite sur un vec de records
  const dag = dagOf('bb = bollinger(close, 5)\nplot vec.map([bb, bb], (r) -> r.upper)[1]');
  assert.ok(dag.nodes.some((n) => n.o.op === 'proj'), 'map projette (lowering) — pas de select sur bundle');
  // cap du réseau déplié
  assert.match(unsupOf('plot vec.sortBy(window(close, 33), (x) -> x)[0]'), new RegExp(`${VEC_SORT_MAX}`), 'cap du réseau (n ≤ 32)');
  // vec non-littéral (une série n'est pas un vec)
  assert.match(unsupOf('plot vec.sortBy(close, (x) -> x)[0]'), /vec/);
});

// ── §6 lois métamorphiques ──────────────────────────────────────────────────

test('D4 §6 — métamorphique : sortBy est INVARIANT par permutation des sources (à l’OCTET)', () => {
  const data = mixData(20);
  // même multi-ensemble, ordre des éléments du vec littéral PERMUTÉ ⇒ même sortie triée
  const a = runBoth(dagOf('plot vec.sortBy([close, open, hl2, volume], (x) -> x)[0], vec.sortBy([close, open, hl2, volume], (x) -> x)[3]'), data, 'perm-a');
  const b = runBoth(dagOf('plot vec.sortBy([volume, hl2, close, open], (x) -> x)[0], vec.sortBy([hl2, volume, open, close], (x) -> x)[3]'), data, 'perm-b');
  for (let c = 0; c < 2; c++) {
    const ua = u64(a.sinks[0].columns[c]), ub = u64(b.sinks[0].columns[c]);
    for (let i = 0; i < 20; i++) assert.equal(ua[i], ub[i], `permutation ⇒ même tri (col ${c} barre ${i})`);
  }
  // topK(k = n) ≡ sortBy décroissant, à l'octet
  const c1 = runBoth(dagOf('w = window(close, 4)\nplot vec.topK(w, (x) -> x, 4)[1]'), data, 'topk-n');
  const c2 = runBoth(dagOf('w = window(close, 4)\nplot vec.sortBy(w, (x) -> -x)[1]'), data, 'sort-desc');
  const ua = u64(c1.sinks[0].columns[0]), ub = u64(c2.sinks[0].columns[0]);
  for (let i = 0; i < 20; i++) assert.equal(ua[i], ub[i], `topK(n) ≡ sortBy décroissant (barre ${i})`);
});

// ── §7 moteurs : live ≡ batch + gate I7 + UFCS ─────────────────────────────

const MATRIX = [
  'w = window(close, 5)\nplot vec.sortBy(w, (x) -> x)[0]',
  'w = window(close, 8)\nplot vec.topK(w, (x) -> x, 3)[2]',
  'w = window(hl2, 4)\nplot vec.where(w, (x) -> x > 100)[1], vec.findIndex(w, (x) -> x > 100)',
  'w = window(close, 4)\nplot vec.update(w, 1, (x) -> x * 2)[1], vec.setAt(w, 0, 42)[0]',
  'plot vec.mask([close, open, hl2], [1, 0, 1])[0], vec.fill(3, volume)[1], vec.range(3)[2]',
  'w = window(close, 5)\nplot vec.sortBy(w, (x) -> x)[2]@"1h"', // × @clock
  'plot vec.sortBy([series("ETH-USD").close, close, open], (x) -> x)[0]', // × multi-actifs
  'w = window(close, 4)\nplot vec.fold(vec.map(w, (x) -> x * x), 0, (a, x) -> a + x)', // × T3
  'plot vec.topK([close, open, hl2, volume, high], (x) -> x, 2)[0]',
];

test('D4 §7 — live ≡ batch à l’octet + gate I7 (matrice, @clock et multi-actifs compris)', () => {
  const data = mixData(40, { naAt: [11, 23] });
  data.assets = { 'ETH-USD': mixData(40) };
  for (const src of MATRIX) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
});

test('D4 §7b — UFCS `v.f(…)` ≡ appel qualifié `vec.f(v, …)` (mêmes octets, même graphe)', () => {
  const data = mixData(16);
  const a = dagOf('w = window(close, 4)\nplot vec.sortBy(w, (x) -> x)[0], vec.topK(w, (x) -> x, 2)[0], vec.findIndex(w, (x) -> x > 100)');
  const b = dagOf('w = window(close, 4)\nplot w.sortBy((x) -> x)[0], w.topK((x) -> x, 2)[0], w.findIndex((x) -> x > 100)');
  assert.equal(a.nodes.length, b.nodes.length, 'même graphe (le namespace n’est PAS un récepteur UFCS)');
  const ra = runBoth(a, data, 'qualifié'), rb = runBoth(b, data, 'ufcs');
  for (let c = 0; c < 3; c++) {
    const ua = u64(ra.sinks[0].columns[c]), ub = u64(rb.sinks[0].columns[c]);
    for (let i = 0; i < 16; i++) assert.equal(ua[i], ub[i], `UFCS ≡ qualifié (col ${c} barre ${i})`);
  }
});

// ── §8 match ANALYSE ────────────────────────────────────────────────────────

test('D4 §8 — match : l’éliminateur de na ≡ nz À L’OCTET ; liaison ; ordre des bras', () => {
  const data = mixData(20, { naAt: [3, 9, 14] });
  const a = runBoth(dagOf('plot match close { na -> 0, v -> v }'), data, 'match-na');
  const b = runBoth(dagOf('plot nz(close, 0)'), data, 'nz');
  const ua = u64(a.sinks[0].columns[0]), ub = u64(b.sinks[0].columns[0]);
  for (let i = 0; i < 20; i++) assert.equal(ua[i], ub[i], `match { na -> d | v -> v } ≡ nz(x, d) (barre ${i})`);
  // la LIAISON porte la valeur (et permet un corps DIFFÉRENT du scrutinee — ce que nz ne peut pas)
  const c = runBoth(dagOf('plot match close { na -> -1, v -> v * 2 }'), data, 'match-bind');
  for (let i = 0; i < 20; i++) {
    assert.equal(c.sinks[0].columns[0][i], Number.isNaN(data.close[i]) ? -1 : data.close[i] * 2, `liaison (barre ${i})`);
  }
  // `_` attrape TOUT (na compris) ; l'ordre des bras est TEXTUEL (premier-qui-matche)
  const d = runBoth(dagOf('plot match close { _ -> 7 }'), data, 'wildcard');
  assert.ok(d.sinks[0].columns[0].every((v) => v === 7), '« _ » matche na aussi');
  // gate I7
  assert.ok(compileDagWasm(dagOf('plot match close { na -> 0, v -> v * 2 }')).ok);
});

test('D4 §8b — match : record destructuré, ctor = unsup (plan APP), exhaustivité, scrutinee évalué UNE fois', () => {
  const data = mixData(16);
  const r = runBoth(dagOf('bb = bollinger(close, 5)\nplot match bb { {upper, lower} -> upper - lower }'), data, 'match-record');
  const ref = runBoth(dagOf('bb = bollinger(close, 5)\nplot bb.upper - bb.lower'), data, 'ref');
  const ua = u64(r.sinks[0].columns[0]), ub = u64(ref.sinks[0].columns[0]);
  for (let i = 0; i < 16; i++) assert.equal(ua[i], ub[i], 'match record ≡ destructure');
  // T6b : les variants sont RUNTIME (défonctionnalisation) — le match discrimine par tag
  const rv = runBoth(dagOf('variant P { on | off }\nplot match P.on { on -> 1, off -> 0 }'), mixData(8), 'variant');
  assert.ok(rv.sinks[0].columns[0].every((v) => v === 1), 'P.on ⇒ le bras `on` (tag const, plié)');
  // exhaustivité : un match scalaire SANS attrape-tout est rejeté
  {
    const { errs } = compile('plot match close { na -> 0 }');
    assert.ok(errs.some((d) => d.code === 'ErrTotalMatch'), errs[0]?.message ?? 'aucune erreur');
  }
  // scrutinee évalué UNE fois (un seul kernel dans le graphe, pas un par bras)
  const dag = dagOf('plot match ema(close, 5) { na -> 0, v -> v }');
  assert.equal(dag.nodes.filter((n) => n.o.op === 'kernel').length, 1, 'le scrutinee n’est pas re-loweré par bras');
});

// ── T8 (placeholder `_`) + T9 (clés series à travers les defs) ──────────────

test('T8 — placeholder `_` : lambda implicite MONO-ARG ≡ la lambda explicite (à l’octet)', () => {
  const data = mixData(20);
  const pairs = [
    ['plot vec.map(window(close, 3), _ * 2)[2]', 'plot vec.map(window(close, 3), (x) -> x * 2)[2]'],
    ['plot vec.where(window(close, 3), _ > 100)[1]', 'plot vec.where(window(close, 3), (x) -> x > 100)[1]'],
    ['plot vec.findIndex(window(close, 4), _ > 105)', 'plot vec.findIndex(window(close, 4), (x) -> x > 105)'],
    ['plot vec.sortBy(window(close, 4), _)[0]', 'plot vec.sortBy(window(close, 4), (x) -> x)[0]'],
    ['plot vec.topK(window(close, 4), _, 2)[1]', 'plot vec.topK(window(close, 4), (x) -> x, 2)[1]'],
    ['plot scan(0, _ + 1)', 'plot scan(0, (p) -> p + 1)'],
    ['plot loop(3, close, _ * 0.5)', 'plot loop(3, close, (p) -> p * 0.5)'],
  ];
  for (const [sugar, explicit] of pairs) {
    const a = runBoth(dagOf(sugar), data, sugar);
    const b = runBoth(dagOf(explicit), data, explicit);
    const ua = u64(a.sinks[0].columns[0]), ub = u64(b.sinks[0].columns[0]);
    for (let i = 0; i < 20; i++) assert.equal(ua[i], ub[i], `« _ » ≡ lambda explicite (${sugar}, barre ${i})`);
    assert.equal(dagOf(sugar).nodes.length, dagOf(explicit).nodes.length, 'même graphe');
  }
  // arité 2 (fold) : la lambda reste EXPLICITE (aucune convention implicite raisonnable)
  const { errs } = compile('plot fold(window(close, 3), 0, _ + 1)');
  assert.ok(errs.length > 0, 'fold (2 params) : une expression nue est rejetée');
  // `_` non utilisé : lambda constante (légale)
  assert.ok(dagOf('plot vec.map(window(close, 3), 42)[0]'), 'lambda constante');
});

test('T9 — clé `series()` STATIQUE à travers les defs et les binds (tags A9 préservés)', () => {
  const n = 24;
  const data = mixData(n);
  data.assets = { 'BTC-USD': mixData(n), 'ETH-USD': mixData(n), 'SOL-USD': mixData(n) };
  // via un def (le patron d'usage réel), via un bind, via DEUX niveaux de def
  for (const [src, key] of [
    ['def rel(k) = series(k).close / close\nplot rel("BTC-USD")', 'BTC-USD'],
    ['k = "ETH-USD"\nplot series(k).close', 'ETH-USD'],
    ['def inner(k) = series(k).close\ndef outer(k) = inner(k) / close\nplot outer("SOL-USD")', 'SOL-USD'],
  ]) {
    const dag = dagOf(src);
    assert.deepEqual(requiredAssets(dag), [key], `clé statique résolue : ${key}`);
    runBoth(dag, data, src.split('\n').pop());
    assert.ok(compileDagWasm(dag).ok, 'gate I7');
  }
  // les tags A9 restent PRÉCIS à travers un def (le mélange d'actifs est toujours rejeté)
  {
    const { errs } = compile('def px(k) = series(k).close\nplot px("BTC-USD") + px("ETH-USD")');
    assert.ok(errs.some((d) => d.code === 'ErrDim'), 'actifs ≠ à travers un def : [ErrDim] (les tags survivent)');
  }
  // une clé VRAIMENT dynamique (input) reste hors tranche
  {
    const { prog, inf } = compile('k = input("BTC-USD")\nplot series(k).close');
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null);
    assert.ok(res.unsupported.some((u) => u.what.includes('dynamique')), 'clé runtime : unsup propre (host P2+)');
  }
});

// ── §7 revue Z3 : gardes bundle étendues (F2) + contrat de tie-break topK (F1) ──

test('vec §7 — F2 : un bundle en VALEUR / MASQUE / résultat de lambda = UNSUP propre (jamais un crash moteur)', () => {
  // AVANT : la garde ne couvrait que les ÉLÉMENTS ; un bundle ailleurs produisait un dag
  // NON-null (unsupported=[]) puis interp/wasm/live échouaient TARDIVEMENT. Chaque position
  // doit rejeter au LOWERING (dag == null, unsupported non vide).
  const cases = [
    ['setAt valeur bundle', 'w = window(close, 3)\nplot vec.setAt(w, 1, {a: 1})[1]', /valeur insérée|SCALAIRE/],
    ['setAt valeur bundle (runtime i)', 'w = window(close, 3)\ni = input(1)\nplot vec.setAt(w, i, {a: 1})[1]', /valeur insérée|SCALAIRE/],
    // revue R2-Z3 : l'INDICE aussi (F2 gardait valeur/masque/lambda, pas l'indice) — vec en
    // indice = crash 3 moteurs ; record en indice = valeur silencieusement fausse
    ['setAt indice VEC', 'v = window(close, 3)\nw = window(close, 5)\nplot vec.setAt(w, v, 0)[1]', /indice|SCALAIRE/],
    ['setAt indice RECORD', 'w = window(close, 5)\nbb = bollinger(close, 3)\nplot vec.setAt(w, bb, 0)[1]', /indice|SCALAIRE/],
    ['update indice VEC', 'v = window(close, 3)\nw = window(close, 5)\nplot vec.update(w, v, (x) -> x)[1]', /indice|SCALAIRE/],
    ['index RUNTIME vec-de-vecs', 'vv = [window(close, 2), window(open, 2)]\nk = input(0, 0..1)\nplot vv[k]', /index RUNTIME|records\/vecs/], // R3-Z3 : distinct de setAt (la branche [Index] runtime)
    ['update lambda bundle', 'w = window(close, 3)\nplot vec.update(w, 1, (x) -> {a: x})[1]', /résultat de la lambda|SCALAIRE/],
    ['where prédicat bundle', 'w = window(close, 3)\nplot vec.where(w, (x) -> {a: x})[0]', /prédicat|SCALAIRE/],
    ['findIndex prédicat bundle', 'w = window(close, 3)\nplot vec.findIndex(w, (x) -> {a: x})', /prédicat|SCALAIRE/],
    ['sortBy clé bundle', 'w = window(close, 3)\nplot vec.sortBy(w, (x) -> {a: x})[0]', /clé de tri|SCALAIRE/],
    ['topK clé bundle', 'w = window(close, 3)\nplot vec.topK(w, (x) -> {a: x}, 2)[0]', /clé de tri|SCALAIRE/],
    ['mask bundle', 'w = window(close, 3)\nbb = bollinger(close, 3)\nplot vec.mask(w, [bb, bb, bb])[0]', /masque|SCALAIRE|vec/],
  ];
  for (const [name, src, re] of cases) {
    assert.match(unsupOf(src), re, `${name} : rejet propre au lowering`);
  }
  // TÉMOINS : les mêmes formes SCALAIRES compilent
  assert.ok(dagOf('w = window(close, 3)\nplot vec.setAt(w, 1, 99)[1]'), 'setAt scalaire OK');
  assert.ok(dagOf('w = window(close, 3)\nplot vec.where(w, (x) -> x > 0)[0]'), 'where scalaire OK');
});

test('vec §7 — F1 : topK — clés DISTINCTES ⇒ const ≡ runtime À L’OCTET ; clés égales ⇒ les KEYS restent correctes', () => {
  const data = mixData(24);
  const K = 3, n = 8;
  const outs = (expr, k) => Array.from({ length: k }, (_, i) => `${expr}[${i}]`).join(', ');
  // CLÉS DISTINCTES (clé = valeur + bar.i·ε ⇒ jamais d'égalité) : la garantie FORTE — k const
  // (réseau de sélection partielle) et k runtime (tri complet + masque) sont BYTE-IDENTIQUES.
  const cst = runBoth(dagOf(`w = window(close + bar.i * 0.001, ${n})\nplot ${outs(`vec.topK(w, (x) -> x, ${K})`, K)}`), data, 'topK const distinct');
  const run = runBoth(dagOf(`w = window(close + bar.i * 0.001, ${n})\nkk = input(${K})\nplot ${outs('vec.topK(w, (x) -> x, kk)', K)}`), data, 'topK runtime distinct');
  for (let c = 0; c < K; c++) {
    const a = u64(cst.sinks[0].columns[c]), b = u64(run.sinks[0].columns[c]);
    for (let i = 0; i < a.length; i++) assert.equal(a[i], b[i], `clés distinctes : const ≡ runtime à l'octet (col ${c} barre ${i})`);
  }
  // CLÉS ÉGALES : topK est une SÉLECTION (comme nth_element), non stable — l'ÉLÉMENT parmi des
  // clés égales n'est pas spécifié et PEUT différer const/runtime. Le contrat garanti : les
  // KEYS des sorties sont les k plus grandes (ici clé = valeur ⇒ la sortie est TRIÉE décroissante
  // et chaque valeur ∈ la fenêtre). On vérifie ce contrat sur les deux chemins.
  for (const [lbl, src] of [['const', `vec.topK(w, (x) -> x, ${K})`], ['runtime', 'vec.topK(w, (x) -> x, kk)']]) {
    const pre = lbl === 'const' ? '' : `kk = input(${K})\n`;
    const r = runBoth(dagOf(`w = window(close, ${n})\n${pre}plot ${outs(src, K)}`), data, `topK ${lbl} ties`);
    const cols = r.sinks[0].columns.map((c) => [...c]);
    for (let i = 0; i < n - 1; i++) { // au moins n barres pleines
      const row = cols.map((c) => c[data.close.length - 1 - i]).filter((v) => !Number.isNaN(v));
      for (let j = 1; j < row.length; j++) assert.ok(row[j] <= row[j - 1] + 1e-9, `topK ${lbl} : sortie TRIÉE décroissante (les k plus grandes clés)`);
    }
  }
});

// ── §9 STABILITÉ des ties (décision owner) : stable par (clé, slot), k-const ≡ k-runtime ──

test('D4 §9 — ties : sortBy/topK STABLES par (clé, slot) ≡ oracle, k-const ≡ k-runtime à l’OCTET, live ≡ batch', () => {
  // AVANT (mesuré au moment de la décision) : 129/240 patterns de ties partiels violaient
  // stable-par-slot, 66/240 divergeaient entre k-const (réseau partiel) et k-runtime (tri
  // complet masqué) — divergence atteignable en produit (le writer scellé constifie les
  // knobs). DÉSORMAIS : comparateurs lexicographiques (clé, slot) ⇒ paires distinctes ⇒
  // résultat UNIQUE quel que soit le réseau. Éléments = closes 1..5 (distincts, traceurs).
  const N = 5;
  const data = (() => {
    const nB = N + 1, mk = () => new Float64Array(nB);
    const d = { time: mk(), open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
    for (let i = 0; i < nB; i++) { d.time[i] = i + 1; d.close[i] = i === 0 ? 99 : i; }
    return d;
  })();
  const keyExpr = (keys) => {
    let e = String(keys[keys.length - 1]);
    for (let i = keys.length - 2; i >= 0; i--) e = `(if x == ${i + 1} then ${keys[i]} else ${e})`;
    return `(x) -> ${e}`;
  };
  const lastRow = (r, m) => Array.from({ length: m }, (_, c) => r.sinks[0].columns[c][N]);
  const stableAsc = (keys) => keys.map((k, i) => ({ k, i })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.i + 1);
  const stableDescK = (keys, kk) => keys.map((k, i) => ({ k, i })).sort((a, b) => b.k - a.k || a.i - b.i).slice(0, kk).map((x) => x.i + 1);
  // patterns : {0,1}^5 (exhaustif) + {0,1,2}^5 seedé — ties PARTIELS seulement (les totaux
  // n'échangent jamais : couverts par le premier binaire non-constant)
  const patterns = [];
  for (let m = 0; m < 32; m++) patterns.push([0, 1, 2, 3, 4].map((i) => (m >> i) & 1));
  let seed = 0xbeef;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let t = 0; t < 8; t++) patterns.push([0, 1, 2, 3, 4].map(() => Math.floor(rnd() * 3)));
  let checked = 0;
  for (const keys of patterns) {
    const uniq = new Set(keys).size;
    if (uniq === 1 || uniq === N) continue;
    const ke = keyExpr(keys);
    const wantS = stableAsc(keys), wantK = stableDescK(keys, 2);
    const outsS = Array.from({ length: N }, (_, i) => `vec.sortBy(w, ${ke})[${i}]`).join(', ');
    const rs = runDag(dagOf(`w = window(close, ${N})\nplot ${outsS}`), data);
    assert.ok(rs.ok, 'sortBy ok');
    assert.deepEqual(lastRow(rs, N), wantS, `sortBy STABLE (clés=[${keys}])`);
    const rc = runDag(dagOf(`w = window(close, ${N})\nplot vec.topK(w, ${ke}, 2)[0], vec.topK(w, ${ke}, 2)[1]`), data);
    const rr = runDag(dagOf(`k = input(2, 1..${N})\nw = window(close, ${N})\nplot vec.topK(w, ${ke}, k)[0], vec.topK(w, ${ke}, k)[1]`), data);
    assert.ok(rc.ok && rr.ok, 'topK ok');
    assert.deepEqual(lastRow(rc, 2), wantK, `topK k-CONST stable (clés=[${keys}])`);
    assert.deepEqual(lastRow(rr, 2), wantK, `topK k-RUNTIME ≡ k-const ≡ stable (clés=[${keys}])`);
    checked++;
  }
  assert.ok(checked >= 32, `couverture ties partiels (${checked} patterns)`);
  // live ≡ batch à l'octet + gate I7 wasm sur 3 programmes de ties représentatifs
  for (const keys of [[0, 0, 1, 1, 0], [1, 1, 1, 1, 0], [2, 0, 1, 0, 2]]) {
    const ke = keyExpr(keys);
    const src = `w = window(close, ${N})\nplot vec.sortBy(w, ${ke})[0], vec.sortBy(w, ${ke})[4], vec.topK(w, ${ke}, 2)[0]`;
    const dag = dagOf(src);
    runBoth(dag, data, `ties live≡batch [${keys}]`);
    assert.ok(compileDagWasm(dag).ok, `ties wasm+I7 [${keys}]`);
  }
  // na-vs-na : les pierres tombales (clé na) gardent l'ORDRE D'ORIGINE en queue
  const naSrc = `w = window(close, ${N})\nplot ${Array.from({ length: N }, (_, i) => `vec.sortBy(w, (x) -> if x == 2 then 5 else na)[${i}]`).join(', ')}`;
  const rna = runDag(dagOf(naSrc), data);
  assert.deepEqual(lastRow(rna, N), [2, 1, 3, 4, 5], 'clé unique 2 en tête ; queue na = ordre d’origine 1,3,4,5 (stable §4.6.3)');
});

test('D4 §9b — coins de la stabilité : ±0 à l’OCTET, +∞ réel vs clé na, élément na à clé réelle, n=32, tri ≡ topK', () => {
  const N = 5;
  const mk = (closes) => {
    const nB = closes.length + 1, z = () => new Float64Array(nB);
    const d = { time: z(), open: z(), high: z(), low: z(), close: z(), volume: z() };
    d.time.forEach((_, i) => { d.time[i] = i + 1; });
    d.close[0] = 99;
    closes.forEach((c, i) => { d.close[i + 1] = c; });
    return d;
  };
  const sortAll = (n, key) => dagOf(`w = window(close, ${n})\nplot ${Array.from({ length: n }, (_, i) => `vec.sortBy(w, ${key})[${i}]`).join(', ')}`);
  const row = (r, m, at) => Array.from({ length: m }, (_, c) => r.sinks[0].columns[c][at]);

  // (a) ±0 : −0 == +0 ⇒ TIE de clés ⇒ ordre de SLOT, octets des éléments PRÉSERVÉS (jamais
  // canonicalisés) — LE coin qui a imposé les lanes de slot partout (pas de skip identité)
  {
    const dag = sortAll(N, '(x) -> x');
    const NEG0 = 0x8000000000000000n, POS0 = 0n;
    const r1 = runDag(dag, mk([-0, 0, 1, 2, 3]));
    assert.equal(u64(r1.sinks[0].columns[0])[N], NEG0, '−0 en slot 0 ⇒ −0 SERVI premier (octets exacts)');
    assert.equal(u64(r1.sinks[0].columns[1])[N], POS0, '+0 en slot 1 ⇒ +0 second');
    const r2 = runDag(dag, mk([0, -0, 1, 2, 3]));
    assert.equal(u64(r2.sinks[0].columns[0])[N], POS0, 'entrée renversée ⇒ +0 d’abord (stable par slot, pas par octets)');
    assert.equal(u64(r2.sinks[0].columns[1])[N], NEG0);
    runBoth(dag, mk([-0, 0, 1, 2, 3]), '±0 live≡batch');
  }

  // (b) pin « clés na DERNIÈRES » STRICT : un +∞ RÉEL ne s'intercale pas dans la queue na
  // (l'élément 3 porte une clé na au SLOT 0 — l'offset r+n le met APRÈS le vrai +∞ du slot 1)
  {
    const key = '(x) -> if x == 3 then na else x';
    const rs = runDag(sortAll(N, key), mk([3, Infinity, 1, 2, 5]));
    assert.deepEqual(row(rs, N, N), [1, 2, 5, Infinity, 3], 'asc : +∞ réel AVANT la queue na (slot na décalé)');
    const rt = runDag(dagOf(`w = window(close, ${N})\nplot ${Array.from({ length: N }, (_, i) => `vec.topK(w, ${key}, ${N})[${i}]`).join(', ')}`), mk([3, Infinity, 1, 2, 5]));
    assert.deepEqual(row(rt, N, N), [Infinity, 5, 2, 1, 3], 'desc : +∞ réel en TÊTE, clé na en QUEUE');
    // interleave multi-∞ / multi-na : les deux groupes gardent chacun l'ordre d'origine
    const rm = runDag(sortAll(N, '(x) -> if x == 3 then na else (if x == 4 then na else x)'), mk([3, Infinity, 4, 1, Infinity]));
    assert.deepEqual(row(rm, N, N), [1, Infinity, Infinity, 3, 4], 'ties ∞-vs-∞ et na-vs-na : chacun par ordre de slot');
  }

  // (c) élément NA à clé RÉELLE (nz dans la lambda) : l'élément suit sa clé — il ne tombe
  // PAS dans la queue na (c'est la CLÉ qui décide), et sort en na CANONIQUE
  {
    const r = runDag(sortAll(N, '(x) -> nz(x, 7)'), mk([NaN, 1, 2, 3, 4]));
    assert.deepEqual(row(r, N - 1, N), [1, 2, 3, 4], 'clés réelles 1,2,3,4 devant');
    assert.equal(u64(r.sinks[0].columns[N - 1])[N], 0x7ff8000000000000n, 'élément na servi à sa clé (7) — NA CANONIQUE');
  }

  // (d) n=32 (le VRAI réseau Batcher-191 + sélection bitonique, pas le n=5) : ties massifs
  // 2-clusters sur permutation mélangée ≡ oracle stable ; topK k=5 const ≡ runtime ≡ oracle
  {
    const closes = Array.from({ length: 32 }, (_, i) => ((i * 17) % 32) + 1); // permutation distincte
    const key = '(x) -> if x > 16 then 1 else 0';
    const oracleAsc = closes.map((c, i) => ({ k: c > 16 ? 1 : 0, c, i })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.c);
    const rs = runDag(sortAll(32, key), mk(closes));
    assert.deepEqual(row(rs, 32, 32), oracleAsc, 'n=32 : sortBy ≡ oracle stable (191 comparateurs lexicographiques)');
    const oracleDesc5 = closes.map((c, i) => ({ k: c > 16 ? 1 : 0, c, i })).sort((a, b) => b.k - a.k || a.i - b.i).slice(0, 5).map((x) => x.c);
    const kouts = (kexpr) => `plot ${Array.from({ length: 5 }, (_, i) => `vec.topK(w, ${key}, ${kexpr})[${i}]`).join(', ')}`;
    const rc = runDag(dagOf(`w = window(close, 32)\n${kouts('5')}`), mk(closes));
    const rr = runDag(dagOf(`k = input(5, 1..32)\nw = window(close, 32)\n${kouts('k')}`), mk(closes));
    assert.deepEqual(row(rc, 5, 32), oracleDesc5, 'n=32 : topK k-CONST ≡ oracle stable desc');
    assert.deepEqual(row(rr, 5, 32), oracleDesc5, 'n=32 : topK k-RUNTIME ≡ k-const (réseaux ≠, mêmes octets)');
  }

  // (e) identité inter-formes : max asc (dernier de sortBy) ≡ max desc (premier de topK),
  // les deux réseaux co-résidents dans UN programme sous budget
  {
    const src = `w = window(close, ${N})\nplot vec.sortBy(w, (x) -> x)[${N - 1}], vec.topK(w, (x) -> x, 1)[0]`;
    const dag = dagOf(src);
    const data = mk([4, 1, 3, 5, 2]);
    const r = runDag(dag, data);
    assert.equal(r.sinks[0].columns[0][N], r.sinks[0].columns[1][N], 'max(sortBy) ≡ max(topK) — 5 = 5');
    assert.equal(r.sinks[0].columns[0][N], 5);
    assert.ok(compileDagWasm(dag).ok, 'co-résidence : wasm + gate I7');
  }
});

test('D4 §9c — R5 : k de topK NORMALISÉ ⌊k⌋ (na/±∞/≤0 ⇒ rien ; >n ⇒ tout) — const ≡ runtime ≡ oracle sur TOUT k', () => {
  // AVANT : const passait par Math.floor + !isFinite, le masque runtime lisait k BRUT ⇒
  // k=2.5 gardait 2 éléments en const et 3 en runtime (divergence éditeur↔pack scellé via
  // `kk = input(5,1..10)/2` constifié au scellage) ; k=-1 const REJETAIT à la compile
  // (litNat [0..N_max]) quand le runtime rendait « rien » (un script qui tourne doit se
  // sceller : le param est passé `count`, total, sans borne de valeur).
  const N = 5;
  const data = (() => {
    const nB = N + 1, mk = () => new Float64Array(nB);
    const d = { time: mk(), open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
    for (let i = 0; i < nB; i++) { d.time[i] = i + 1; d.close[i] = i === 0 ? 99 : i; }
    return d;
  })();
  const row = (r) => Array.from({ length: N }, (_, c) => r.sinks[0].columns[c][N]);
  const outs = (k) => Array.from({ length: N }, (_, i) => `vec.topK(w, (x) -> x, ${k})[${i}]`).join(', ');
  const oracle = (k) => { // desc stable, ⌊k⌋, na/±∞/≤0 ⇒ rien, >n ⇒ tout — éléments 1..5
    if (!Number.isFinite(k)) return Array(N).fill(NaN);
    const kk = Math.min(Math.max(Math.floor(k), 0), N);
    return [5, 4, 3, 2, 1].slice(0, kk).concat(Array(N - kk).fill(NaN));
  };
  const rt = dagOf(`kk = input(2, -5..5)\nw = window(close, ${N})\nplot ${outs('kk')}`);
  const knob = rt.nodes.find((n) => n.o.op === 'input').id;
  for (const [lit, v] of [['2.5', 2.5], ['0.5', 0.5], ['-1', -1], ['-2.5', -2.5], ['0', 0], ['3', 3], ['5', 5], ['4.999', 4.999]]) {
    const want = oracle(v);
    assert.deepEqual(row(runDag(dagOf(`w = window(close, ${N})\nplot ${outs(lit)}`), data)), want, `k=${lit} CONST ≡ oracle`);
    assert.deepEqual(row(runDag(rt, data, new Map([[knob, v]]))), want, `k=${v} RUNTIME ≡ oracle (≡ const)`);
  }
  // hors bornes du knob : par l'ARITHMÉTIQUE post-knob (le clamp lo..hi ne s'applique qu'au knob)
  const big = dagOf(`kk = input(2, -5..5)\nw = window(close, ${N})\nplot ${outs('(kk * 1000000)')}`);
  const kb = big.nodes.find((n) => n.o.op === 'input').id;
  assert.deepEqual(row(runDag(big, data, new Map([[kb, 1]]))), oracle(1e6), 'k=1e6 runtime : tout');
  assert.deepEqual(row(runDag(dagOf(`w = window(close, ${N})\nplot ${outs('1000000')}`), data)), oracle(1e6), 'k=1e6 const : tout');
  // ±∞ / na : atteignables au runtime par division — rien, des DEUX côtés
  const div = dagOf(`d = input(0, -1..1)\nn = input(1, -1..1)\nw = window(close, ${N})\nplot ${outs('(n / d)')}`);
  const [dn, nn] = ['input', 'input'].map((_, i) => div.nodes.filter((n) => n.o.op === 'input')[i].id);
  assert.deepEqual(row(runDag(div, data, new Map([[dn, 0], [nn, 1]]))), oracle(Infinity), 'k=+∞ runtime : rien');
  assert.deepEqual(row(runDag(div, data, new Map([[dn, 0], [nn, -1]]))), oracle(-Infinity), 'k=−∞ runtime : rien');
  assert.deepEqual(row(runDag(div, data, new Map([[dn, 0], [nn, 0]]))), oracle(NaN), 'k=na runtime : rien');
  assert.deepEqual(row(runDag(dagOf(`w = window(close, ${N})\nplot ${outs('(1 / 0)')}`), data)), oracle(Infinity), 'k=+∞ const : rien');
  // le scénario PRODUIT : éditeur (runtime nn=5 ⇒ k=2.5) ≡ pack scellé (const 5/2)
  const prod = dagOf(`nn = input(5, 1..10)\nkk = nn / 2\nw = window(close, ${N})\nplot ${outs('kk')}`);
  const sealed = dagOf(`kk = 5 / 2\nw = window(close, ${N})\nplot ${outs('kk')}`);
  assert.deepEqual(row(runDag(prod, data)), row(runDag(sealed, data)), 'éditeur (runtime) ≡ scellé (constifié) sur k fractionnaire');
  // parité live + gate I7 wasm sur le chemin runtime normalisé (floor + garde fini)
  runBoth(rt, data, 'topK k runtime (défaut knob 2)');
  assert.ok(compileDagWasm(rt).ok, 'wasm + gate I7 (masque ⌊k⌋ ∧ fini)');
});
