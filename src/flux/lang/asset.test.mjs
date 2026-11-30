// src/flux/lang/asset.test.mjs — T2 multi-actifs : series(id) + tags A9 (§8.5, §3.2.8 A9).
//
//   §1 l'ALGÈBRE des tags (kinds) : ± / cmp / affine gatent composante-par-composante ;
//      ÷ même-base → fx[Q1/Q2] ; × règle de rôle FX (réécriture de quote, mismatch = ErrDim) ;
//      ⊔ élargit par-composante ; volume[B] ; pv[Q] (base droppée) ; mono-actif INTACT
//   §1c showKind = loi de portage A9 : composantes PORTEUSES seules (quote ssi P≠0, base sauf
//      pv pur), #baseccy → ¤ — matrice + messages ErrDim de bout en bout
//   §2 infer de bout en bout : les gates ErrDim/CmpOrd + les exemples §8.5 (spread/corr/rel)
//   §3 lowering : record de sources asset:CLÉ:champ, requiredAssets, clé dynamique = unsup
//   §4 moteurs : live ≡ batch à l'octet sur données hostiles ; actif ABSENT = na partout
//      (3 moteurs) ; longueur désalignée = rejet batch propre ; composition @clock × series
//   §5 gate I7 : interp ≡ wasm (batch + live + graine mixte) sur les programmes multi-actifs
//   §6 asofAlign : le contrat d'alignement de référence close-gaté (§8.5(b)) — vecteurs à
//      la main (les preuves complètes du close-gate = asof.test.mjs)
// Run : node --test --experimental-strip-types src/flux/lang/asset.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';
import { asofAlign } from './asof.ts';
import { addClass, mulClass, divClass, cmpOrd, cmpEq, join, leq, kindEq, showKind, assetTagOf, BASECCY } from './kinds.ts';

const P = (b, q) => ({ k: 'dim', dim: { P: 1, V: 0, T: 0, I: 0, rad: 0 }, pt: true, repr: { r: 'f64' }, trepr: 'machine', asset: { base: b, quote: q } });
const V = (b) => ({ k: 'dim', dim: { P: 0, V: 1, T: 0, I: 0, rad: 0 }, pt: false, repr: { r: 'f64' }, trepr: 'machine', asset: { base: b, quote: null } });
const P0 = { k: 'dim', dim: { P: 1, V: 0, T: 0, I: 0, rad: 0 }, pt: true, repr: { r: 'f64' }, trepr: 'machine' }; // implicite (non taggé)
const LIT = () => ({ k: 'lit', repr: { r: 'f64' } }); // littéral (dimension-polymorphe) — pour 1 ÷ D
const op = (k) => ({ kind: k });

// ── §1 algèbre des tags ─────────────────────────────────────────────────────

test('A9 §1 — ± gate composante-par-composante (base ET quote) ; ⊤ permissif SEULEMENT face à ⊤/sentinelle (DURCI face à un actif RÉEL) ; absent ≠ taggé', () => {
  assert.equal(addClass('+', op(P('BTC', 'USD')), op(P('ETH', 'USD'))).k, 'top', 'bases ≠');
  assert.equal(addClass('+', op(P('BTC', 'USD')), op(P('BTC', 'EUR'))).k, 'top', 'quotes ≠');
  assert.equal(addClass('+', op(P('BTC', 'USD')), op(P0)).k, 'top', 'implicite ≠ taggé');
  assert.equal(showKind(addClass('-', op(P('BTC', 'USD')), op(P('BTC', 'USD')))), 'level[BTC,USD]');
  // [DURCI ⊤-widen] ⊤base face à un actif RÉEL (BTC) est AMBIGU au ± ⇒ GATE (avant : ⊤ absorbé
  // en level[BTC,USD] — le ⊤ pouvait pourtant désigner un actif ≠ de BTC : mix silencieux au runtime)
  assert.equal(addClass('-', op(P('BTC', 'USD')), op(P(null, 'USD'))).k, 'top', '⊤base + BTC réel : GATE (durci)');
  // ⊤base + ⊤base (deux inconnus) RESTE compatible (portefeuille cov+cov) — la permissivité ⊤ demeure face à ⊤
  assert.equal(showKind(addClass('-', op(P(null, 'USD')), op(P(null, 'USD')))), 'level[⊤base,USD]', '⊤base + ⊤base : compatible (widen inchangé)');
  assert.equal(showKind(addClass('-', op(P0), op(P0))), 'level', 'mono-actif INTACT (aucun tag)');
  assert.equal(addClass('+', op(V('BTC')), op(V('ETH'))).k, 'top', 'volume[BTC]+volume[ETH]');
  assert.equal(showKind(addClass('+', op(V('BTC')), op(V('BTC')))), 'volume[BTC]', 'V ne PORTE pas de quote — jamais affichée (loi de portage A9)');
});

test('A9 §1 — ÷ : même-base → fx[Q1/Q2] ; même-quote → ratio ; tout ≠ → ErrDim ; (B,Q) idem → ratio nu', () => {
  assert.equal(showKind(divClass(op(P('BTC', 'USD')), op(P('BTC', 'EUR')))), 'fx[USD/EUR]');
  assert.equal(showKind(divClass(op(P('BTC', 'USD')), op(P('ETH', 'USD')))), 'ratio', 'cross-rate');
  assert.equal(divClass(op(P('BTC', 'USD')), op(P('ETH', 'EUR'))).k, 'top', 'base ET quote ≠');
  assert.equal(showKind(divClass(op(P('BTC', 'USD')), op(P('BTC', 'USD')))), 'ratio');
});

test('A9 §1 — actif IMPLICITE : permissif au ÷ (cross-rate vs le chart), STRICT au ±/compare', () => {
  // Le primaire du chart n'est PAS connu à la compile. Un QUOTIENT de deux prix reste un
  // cross-rate valide quel que soit l'actif (`series("ETH").close / close` = force relative
  // vs le chart — LE cas d'usage n°1) ⇒ permissif. Une SOMME de deux prix d'actifs
  // possiblement différents est un non-sens indémontrable ⇒ [ErrDim] (le pin §1 « implicite
  // ≠ taggé » du ± reste intact au-dessus).
  assert.equal(showKind(divClass(op(P('BTC', 'USD')), op(P0))), 'ratio', 'taggé ÷ implicite');
  assert.equal(showKind(divClass(op(P0), op(P('BTC', 'USD')))), 'ratio', 'symétrique');
  assert.equal(divClass(op(P('BTC', 'USD')), op(P('ETH', 'EUR'))).k, 'top', 'DEUX taggés tout ≠ : la strictesse RESTE');
  assert.equal(showKind(divClass(op(V('ETH')), op({ ...P0, dim: { P: 0, V: 1, T: 0, I: 0, rad: 0 }, pt: false }))), 'ratio', 'volume relatif aussi');
  // bout-en-bout : le sucre du quotidien passe, le non-sens est gaté
  assert.deepEqual(compile('plot series("ETH-USD").close / close').errs, [], 'force relative vs chart : COMPILE');
  assert.deepEqual(compile('plot close / series("ETH-USD").close').errs, [], 'sens inverse : COMPILE');
  assert.equal(compile('plot series("ETH-USD").close + close').errs[0]?.code, 'ErrDim', '+ inter-actifs : GATÉ');
  assert.equal(compile('plot series("ETH-USD").close > close ? 1 : 0').errs[0]?.code, 'ErrDim', 'compare inter-actifs : GATÉE');
});

test('A9 §1 — × règle de rôle FX : réécriture de quote, mismatch = ErrDim, ÷ inverse', () => {
  const fx = divClass(op(P('BTC', 'USD')), op(P('BTC', 'EUR'))); // fx[USD/EUR]
  assert.equal(showKind(mulClass(op(P('BTC', 'EUR')), op(fx))), 'price[BTC,USD]', 'reconversion');
  assert.equal(showKind(mulClass(op(fx), op(P('BTC', 'EUR')))), 'price[BTC,USD]', 'commutatif');
  assert.equal(mulClass(op(P('BTC', 'USD')), op(fx)).k, 'top', 'quote ≠ den : mauvaise devise attrapée');
  assert.equal(showKind(divClass(op(P('BTC', 'USD')), op(fx))), 'price[BTC,EUR]', '÷ fx = conversion inverse');
  assert.equal(divClass(op(P('BTC', 'EUR')), op(fx)).k, 'top');
  // price × volume → pv : base DROPPÉE (A9), quote portée ; bases concrètes ≠ = ErrDim
  assert.equal(showKind(mulClass(op(P('BTC', 'USD')), op(V('BTC')))), 'pv[USD]', 'pv pur : base droppée by design — jamais affichée');
  assert.equal(mulClass(op(P('BTC', 'USD')), op(V('ETH'))).k, 'top', 'price[BTC]×volume[ETH]');
});

test('A9 §1 — cmp gate + ⊔ élargit par-composante + ≤ (concret ≤ ⊤comp) + fx ≤ ratio nu', () => {
  assert.equal(cmpOrd(P('BTC', 'USD'), P('ETH', 'USD')).k, 'top');
  assert.equal(cmpEq(P('BTC', 'USD'), P('BTC', 'EUR')).k, 'top');
  assert.equal(cmpOrd(P('BTC', 'USD'), P('BTC', 'USD')).k, 'signal');
  assert.equal(showKind(join(P('BTC', 'USD'), P('ETH', 'USD'))), 'price[⊤base,USD]');
  assert.equal(showKind(join(P('BTC', 'USD'), P0)), 'price[⊤base,⊤quote]', 'implicite ⊔ taggé : tout ⊤');
  assert.equal(leq(P('BTC', 'USD'), P(null, 'USD')), 'safe');
  assert.equal(leq(P(null, 'USD'), P('BTC', 'USD')), false);
  const fx = { k: 'ratio', fx: { num: 'USD', den: 'EUR' } };
  assert.equal(leq(fx, { k: 'ratio' }), 'safe', 'fx ≤ ratio nu');
  assert.equal(leq({ k: 'ratio' }, fx), false);
  assert.equal(showKind(join(fx, { k: 'ratio', fx: { num: 'USD', den: 'JPY' } })), 'ratio', 'fx ≠ ⊔ = ratio nu');
});

test('A9 §1b — meet RESSERRE par-composante (revue T2 F3) + quote-gate des résultats P=0 (L1)', async () => {
  const { meet, divClass: div } = await import('./kinds.ts');
  // GLB de composantes complémentaires = le tag précis (le dual du join qui élargit)
  assert.equal(showKind(meet(P(null, 'USD'), P('BTC', null))), 'price[BTC,USD]');
  assert.equal(showKind(meet(P('BTC', 'USD'), P('BTC', null))), 'price[BTC,USD]');
  // composantes concrètes ≠ : aucune borne inf. dimensionnée — chute lit (jamais un dim)
  assert.equal(meet(P('BTC', 'USD'), P('ETH', 'USD')).k, 'lit');
  // L1 : la discordance de QUOTE concrète gate MÊME un résultat sans quote (P=0)
  const pv = mulClass(op(P('BTC', 'USD')), op(V('BTC'))); // pv[USD] (base droppée, portée ⊤ au treillis)
  assert.equal(div(op(pv), op(P('BTC', 'EUR'))).k, 'top', 'pv[·,USD] ÷ price[BTC,EUR] : devises mélangées');
  assert.equal(showKind(div(op(pv), op(P('BTC', 'USD')))), 'volume[BTC]', 'même quote : passe (⊤base du pv absorbé par la base concrète — permissivité ⊤)');
});

test('A9 §1 — assetTagOf : convention BASE-QUOTE ; sans tiret → quote #baseccy', () => {
  assert.deepEqual(assetTagOf('BTC-USD'), { base: 'BTC', quote: 'USD' });
  assert.deepEqual(assetTagOf('ETH'), { base: 'ETH', quote: BASECCY });
  assert.deepEqual(assetTagOf('A-B-C'), { base: 'A', quote: 'B-C' }, 'split au PREMIER tiret');
});

// ── §1c showKind — la loi de portage A9 gouverne aussi l'AFFICHAGE ───────────

test('A9 §1c — showKind matrice : composantes PORTEUSES seules (quote ssi P≠0, base sauf pv pur), #baseccy → ¤, ⊤ portés inchangés', () => {
  const D0 = { P: 0, V: 0, T: 0, I: 0, rad: 0 };
  const dimK = (dim, pt, asset) => ({ k: 'dim', dim: { ...D0, ...dim }, pt, repr: { r: 'f64' }, trepr: 'machine', ...(asset === undefined ? {} : { asset }) });
  const TAGS = [undefined, { base: 'BTC', quote: 'USD' }, { base: null, quote: null }, { base: 'BTC', quote: BASECCY }];
  // famille × {absent, concret, ⊤⊤, quote-du-chart} → affichage
  const MATRIX = [
    [{ P: 1 }, true, ['price', 'price[BTC,USD]', 'price[⊤base,⊤quote]', 'price[BTC,¤]']],
    [{ P: 1 }, false, ['level', 'level[BTC,USD]', 'level[⊤base,⊤quote]', 'level[BTC,¤]']],
    [{ P: 1, V: 1 }, false, ['pv', 'pv[USD]', 'pv[⊤quote]', 'pv[¤]']], // pv pur : base JAMAIS affichée (droppée by design)
    [{ V: 1 }, false, ['volume', 'volume[BTC]', 'volume[⊤base]', 'volume[BTC]']], // V seul : quote JAMAIS affichée (non portée)
    [{ P: 1, I: -1 }, false, ['slope', 'slope[BTC,USD]', 'slope[⊤base,⊤quote]', 'slope[BTC,¤]']],
    [{ P: 2, V: -1 }, false, ['dim[P^2·V^-1]', 'dim[P^2·V^-1][BTC,USD]', 'dim[P^2·V^-1][⊤base,⊤quote]', 'dim[P^2·V^-1][BTC,¤]']], // composée (eom) : P≠0 ⇒ base+quote portées
  ];
  for (const [dim, pt, want] of MATRIX) {
    for (let c = 0; c < TAGS.length; c++) {
      assert.equal(showKind(dimK(dim, pt, TAGS[c])), want[c], `${want[0]} × colonne ${c}`);
    }
  }
  // affichage ≠ sémantique : la quote non AFFICHÉE d'un volume reste PORTÉE par le treillis
  const vUsd = dimK({ V: 1 }, false, { base: 'BTC', quote: 'USD' });
  const vEur = dimK({ V: 1 }, false, { base: 'BTC', quote: 'EUR' });
  assert.equal(showKind(vUsd), showKind(vEur), 'même affichage (quote non portée)…');
  assert.equal(addClass('+', op(vUsd), op(vEur)).k, 'top', '…mais le gate ± voit toujours la quote (sémantique intacte)');
  // la sentinelle #baseccy ne fuit pas non plus par l'annotation fx (ses composantes sont des quotes)
  assert.equal(showKind({ k: 'ratio', fx: { num: 'USD', den: BASECCY } }), 'fx[USD/¤]');
  assert.equal(showKind({ k: 'ratio', fx: { num: BASECCY, den: 'EUR' } }), 'fx[¤/EUR]');
  // le préfixe decimal coexiste avec le tag porté
  assert.equal(showKind({ k: 'dim', dim: { ...D0, P: 1 }, pt: true, repr: { r: 'decimal', scale: 2, precision: null }, trepr: 'machine', asset: { base: 'BTC', quote: BASECCY } }), 'decimal(2) price[BTC,¤]');
});

test('A9 §1c — messages ErrDim de bout en bout : les diagnostics affichent les formes portées (¤, volume[B])', () => {
  // tag concret complet : forme inchangée
  const { errs } = compile('plot series("BTC-USD").close + close');
  assert.ok(errs.some((d) => d.code === 'ErrDim' && d.message.includes('price[BTC,USD] + price')),
    `attendu « price[BTC,USD] + price » — reçu : ${errs[0]?.message}`);
  // clé sans tiret : la quote implicite s'affiche ¤ (jamais la sentinelle #baseccy)
  const { errs: e2 } = compile('plot series("BTC").close + close');
  assert.ok(e2.some((d) => d.code === 'ErrDim' && d.message.includes('price[BTC,¤] + price')),
    `attendu « price[BTC,¤] + price » — reçu : ${e2[0]?.message}`);
  assert.ok(e2.every((d) => !d.message.includes('#baseccy')), 'la sentinelle #baseccy ne fuit jamais');
  // volume taggé : quote non portée — « volume[BTC] », jamais « volume[BTC,⊤quote] »
  const { errs: e3 } = compile('plot series("BTC").volume + close');
  assert.ok(e3.some((d) => d.code === 'ErrDim' && d.message.includes('volume[BTC] + price')),
    `attendu « volume[BTC] + price » — reçu : ${e3[0]?.message}`);
  assert.ok(e3.every((d) => !d.message.includes('⊤quote')), 'plus de ⊤quote sur une dim qui ne porte pas de quote');
});

// ── harnais programme ───────────────────────────────────────────────────────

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
  return res.dag;
}

// ── §2 infer bout-en-bout ───────────────────────────────────────────────────

test('A9 §2 — gates de bout en bout + exemples §8.5 (spread / corr / rel / reconversion)', () => {
  const bad = [
    'plot series("BTC-USD").close + series("ETH-USD").close',
    'plot series("BTC-USD").close + series("BTC-EUR").close',
    'plot series("BTC-USD").close + close',
    'mark series("BTC-USD").close > series("ETH-USD").close',
    'mark series("BTC-USD").close == series("BTC-EUR").close',
    'plot (series("BTC-USD").high + series("ETH-USD").low) / 2', // gate [Affine]
  ];
  for (const src of bad) {
    const { errs } = compile(src);
    assert.ok(errs.some((d) => d.code === 'ErrDim'), `ErrDim attendu : ${src} — ${errs[0]?.message ?? 'aucun'}`);
  }
  const good = [
    'plot series("BTC").close / series("ETH").close', // spread §8.5
    'b = series("BTC")\ne = series("ETH")\nplot stat.correl(returns(b.close), returns(e.close), 30)', // corr §8.5
    'plot series("ALT").close / series("BTC").close', // force relative §8.5
    'plot series("BTC-EUR").close * (series("BTC-USD").close / series("BTC-EUR").close)', // reconversion fx
    'plot ema(series("ETH-USD").close, 20)', // [CallPoly] : le tag ride α
    's = series("ETH-USD")\nplot (s.high + s.low) / 2', // affine MÊME actif : passe
  ];
  for (const src of good) {
    const { errs } = compile(src);
    assert.deepEqual(errs, [], `attendu propre : ${src}`);
  }
});

// ── §3 lowering ─────────────────────────────────────────────────────────────

test('A9 §3 — series → sources asset:CLÉ:champ ; requiredAssets ; clé dynamique = unsup', () => {
  const dag = dagOf('plot series("ETH-USD").close, series("BTC").volume');
  const srcs = dag.nodes.filter((n) => n.o.op === 'src' && n.o.name.startsWith('asset:')).map((n) => n.o.name);
  assert.deepEqual(srcs.sort(), ['asset:BTC:volume', 'asset:ETH-USD:close']);
  assert.deepEqual(requiredAssets(dag), ['BTC', 'ETH-USD']);
  // clé dynamique (string non-littérale) : unsup PROPRE, jamais un silent
  const { prog, inf } = compile('k = input("BTC-USD")\nplot series(k).close');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null);
  assert.ok(res.unsupported.some((u) => u.what.includes('clé dynamique')), JSON.stringify(res.unsupported));
});

// ── §4 moteurs ──────────────────────────────────────────────────────────────

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
function mkBars(n, seed, base) {
  const rnd = mulberry32(seed);
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    const c = base + Math.sin(i * 0.4) * 5 + rnd();
    d.time[i] = 1700000000 + i * 1200;
    d.open[i] = c - 0.5; d.high[i] = c + 1 + rnd(); d.low[i] = c - 1 - rnd(); d.close[i] = c; d.volume[i] = 100 + rnd() * 10;
    if (i % 13 === 5) d.close[i] = NaN;
    if (i % 17 === 7) { d.open[i] = NaN; d.high[i] = NaN; d.low[i] = NaN; d.close[i] = NaN; d.volume[i] = NaN; }
    if (i % 19 === 9) d.high[i] = Infinity;
    if (i < 4) { d.open[i] = NaN; d.high[i] = NaN; d.low[i] = NaN; d.close[i] = NaN; d.volume[i] = NaN; } // tête as-of
  }
  return d;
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
      const a = lc[s].columns[c], b = r.sinks[s].columns[c];
      const ua = u64(a), ub = u64(b);
      for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `${what} sink ${s} col ${c} barre ${i}`);
    }
  }
  return r;
}

const ENGINE_PROGRAMS = [
  'plot series("ETH-USD").close, series("ETH-USD").volume',
  'plot ema(series("ETH-USD").close, 5), rsi(series("BTC").close, 4)',
  'plot series("BTC-USD").close / series("ETH-USD").close',
  'plot ema(series("ETH-USD").close, 3)@"1h", high@"1h"',
  's = series("SOL-USD")\nplot (s.high + s.low) / 2, stat.correl(returns(close), returns(s.close), 8)',
  'plot macd(series("ETH-USD").close)',
];

test('A9 §4 — live ≡ batch à l’octet (données hostiles multi-actifs) + composition @clock', () => {
  const n = 120;
  const data = mkBars(n, 0xbead, 100);
  data.assets = { 'ETH-USD': mkBars(n, 0xe7f, 2000), 'BTC': mkBars(n, 0xb7c, 40000), 'BTC-USD': mkBars(n, 0xb75d, 40000), 'SOL-USD': mkBars(n, 0x501, 150) };
  for (const src of ENGINE_PROGRAMS) runBoth(dagOf(src), data, src);
});

test('A9 §4b — actif ABSENT = na partout (batch + live) ; longueur désalignée = rejet batch', () => {
  const n = 40;
  const dag = dagOf('plot series("ETH-USD").close');
  const data = mkBars(n, 1, 100);
  const r = runDag(dag, data); // aucun assets fourni
  assert.ok(r.ok);
  assert.ok(r.sinks[0].columns[0].every((v) => Number.isNaN(v)), 'absent = na');
  const live = makeLive(dag);
  for (let i = 0; i < n; i++) live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  assert.ok(live.sinkColumns()[0].columns[0].every((v) => Number.isNaN(v)), 'live absent = na');
  const bad = mkBars(n, 1, 100);
  bad.assets = { 'ETH-USD': mkBars(n - 3, 2, 2000) }; // colonnes NON alignées
  const rb = runDag(dag, bad);
  assert.ok(!rb.ok && rb.error.includes('longueur'), 'désalignement = rejet propre');
});

// ── §5 gate I7 ──────────────────────────────────────────────────────────────

test('A9 §5 — gate I7 (batch + live + graine mixte, corpus par-actif hostile)', () => {
  for (const src of ENGINE_PROGRAMS) {
    const r = compileDagWasm(dagOf(src));
    assert.ok(r.ok, `gate : ${src} — ${r.ok ? '' : r.error}`);
    assert.equal(r.optDiag, undefined, `optimiseur non écarté : ${src}`);
  }
});

test('A9 §5b (R130) — @clock : les folds d’agrégation ASSET ≡ primaire par champ (open→first/high→max/low→min/close→last/volume→SUM) + clé à deux-points', () => {
  // R130 : le chemin clockSrc asset-fold (dag.ts) était PROUVÉ correct mais NON épinglé — seul
  // `.close` (fold `last` par défaut) était exercé ⇒ les mutants M3 (extraction de champ par
  // lastIndexOf, cassée sur une clé à deux-points) et M4 (volume sum→last) SURVIVAIENT au banc.
  // Ce n'est pas un bug A9 (aucune décision de tag sur ce chemin) mais un TROU DE COUVERTURE
  // valeur : une régression de fold shipperait en silence sur les 3 moteurs (le gate I7 interne
  // est aveugle aux bugs DAG-partagés : interp≡wasm calculent tous deux le MÊME mauvais fold).
  // Oracle : un actif = COPIE exacte du primaire ⇒ series(K).f@1h DOIT être byte-identique à f@1h.
  const n = 90;
  const data = mkBars(n, 0xc10c, 100);
  const copy = (a) => { const b = new Float64Array(a.length); b.set(a); return b; };
  const clone = () => ({ time: copy(data.time), open: copy(data.open), high: copy(data.high), low: copy(data.low), close: copy(data.close), volume: copy(data.volume) });
  data.assets = { 'A-B': clone(), 'X:Y': clone() }; // clé plate ET clé à DEUX-POINTS (tue M3)
  for (const f of ['open', 'high', 'low', 'close', 'volume']) {
    for (const key of ['A-B', 'X:Y']) {
      const r = runBoth(dagOf(`plot ${f}@"1h", series("${key}").${f}@"1h"`), data, `${key}.${f}@1h`); // interp≡live
      const prim = u64(r.sinks[0].columns[0]), asst = u64(r.sinks[0].columns[1]);
      for (let i = 0; i < prim.length; i++) assert.equal(asst[i], prim[i], `${key}.${f}@1h ≡ primaire ${f}@1h barre ${i} (fold ${f === 'volume' ? 'SUM tue M4' : 'correct'})`);
    }
  }
});

// ── §6 asofAlign (contrat d'alignement de référence close-gaté, §8.5(b)) ─────
// Les preuves complètes du close-gate (équivalence même-pas byte-à-byte, mutant open-gate,
// parité native non-diviseur, monotonicité) vivent dans asof.test.mjs.

test('A9 §6 — asofAlign : grille identique = identité ; gaps = tenue ; avant-première-CLÔTURE = na', () => {
  const ft = new Float64Array([10, 20, 30, 40]); // barres étrangères de pas 10 : [10,20) … [40,50)
  const fv = new Float64Array([1, 2, 3, 4]);
  // grille identique (même pas) : sélection identité, zéro skew
  assert.deepEqual([...asofAlign(ft, fv, new Float64Array([10, 20, 30, 40]), 10, 10)], [1, 2, 3, 4]);
  // chart plus fin (pas 5) : na tant que la 1ʳᵉ barre étrangère n'est pas CLOSE (elle clôt à 20),
  // puis tenue entre les clôtures étrangères
  const got = [...asofAlign(ft, fv, new Float64Array([5, 10, 15, 20, 25, 35, 100]), 10, 5)];
  assert.ok(Number.isNaN(got[0]), 'clôture chart 10 : aucune barre étrangère close');
  assert.ok(Number.isNaN(got[1]), 'clôture chart 15 : [10,20) encore EN FORMATION — jamais lue');
  assert.deepEqual(got.slice(2), [1, 1, 2, 3, 4]);
  // gap étranger (rien entre 40 et 100) : dernière barre close tenue
  assert.deepEqual([...asofAlign(ft, fv, new Float64Array([40, 60, 90]), 10, 20)], [4, 4, 4]);
  // temps chart na → na ; temps étranger na → sauté (ne porte jamais de valeur)
  const got2 = [...asofAlign(new Float64Array([10, NaN, 30]), new Float64Array([1, 99, 3]), new Float64Array([10, NaN, 25, 30]), 10, 10)];
  assert.equal(got2[0], 1);
  assert.ok(Number.isNaN(got2[1]), 'temps chart na');
  assert.equal(got2[2], 1, 'l’étrangère à temps na (99) ne porte JAMAIS');
  assert.equal(got2[3], 3);
  // série étrangère vide : tout na
  assert.ok([...asofAlign(new Float64Array(0), new Float64Array(0), new Float64Array([1, 2]), 10, 10)].every(Number.isNaN));
  // valeur étrangère na → na canonique (pas la valeur précédente : as-of ≠ nz)
  const got3 = [...asofAlign(new Float64Array([10, 20]), new Float64Array([1, NaN]), new Float64Array([10, 20, 30]), 10, 10)];
  assert.equal(got3[0], 1);
  assert.ok(Number.isNaN(got3[1]) && Number.isNaN(got3[2]), 'na étranger porté tel quel (tenu)');
});

// ── §7 wasm-run : fenêtrage M5 avec actifs + rejet miroir (revue T2 F1/F2) ─────

test('A9 §7 — warmupRange uploade les actifs (≡ warmup par-barre à l’octet) ; run() rejette le désalignement', () => {
  const n = 60;
  const data = mkBars(n, 0xf1e1d, 100);
  data.assets = { 'ETH-USD': mkBars(n, 0xe7f2, 2000) };
  const dag = dagOf('plot ema(series("ETH-USD").close, 5)');
  const r = compileDagWasm(dag, { capacity: n });
  assert.ok(r.ok, r.ok ? '' : r.error);
  const mod = r.mod;
  const slice = (d, a, b) => {
    const cut = (arr) => arr.slice(a, b);
    return { time: cut(d.time), open: cut(d.open), high: cut(d.high), low: cut(d.low), close: cut(d.close), volume: cut(d.volume),
      assets: Object.fromEntries(Object.entries(d.assets ?? {}).map(([k, v]) => [k, { time: cut(v.time), open: cut(v.open), high: cut(v.high), low: cut(v.low), close: cut(v.close), volume: cut(v.volume) }])) };
  };
  const barAt = (d, i) => ({ time: d.time[i], open: d.open[i], high: d.high[i], low: d.low[i], close: d.close[i], volume: d.volume[i],
    assets: Object.fromEntries(Object.entries(d.assets ?? {}).map(([k, v]) => [k, { time: v.time[i], open: v.open[i], high: v.high[i], low: v.low[i], close: v.close[i], volume: v.volume[i] }])) });
  const a = 30;
  // voie 1 : warmupRange BATCH sur [0,a) puis advance [a,n)
  mod.reset();
  assert.ok(mod.warmupRange(slice(data, 0, a)), 'warmupRange ok');
  mod.beginWindow();
  for (let i = a; i < n; i++) assert.ok(mod.advance(barAt(data, i)));
  const w1 = mod.sinkColumns()[0].columns[0].slice(); // P3.2 : fige la fenêtre voie-1 (VUE) avant que la voie 2 (reset+warmup+advance) ne ré-écrive la mémoire
  // voie 2 : warmup PAR-BARRE (référence) puis advance [a,n)
  mod.reset();
  for (let i = 0; i < a; i++) assert.ok(mod.warmup(barAt(data, i)));
  mod.beginWindow();
  for (let i = a; i < n; i++) assert.ok(mod.advance(barAt(data, i)));
  const w2 = mod.sinkColumns()[0].columns[0];
  const ua = u64(w1), ub = u64(w2);
  for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `warmupRange ≡ warmup×k à l'octet (barre fenêtrée ${i})`);
  assert.ok(w1.some((v) => Number.isFinite(v)), 'fenêtre non-vacueuse');
  // …et la fenêtre reflète bien l'ACTIF (base 2000, pas le primaire 100)
  assert.ok(w1.some((v) => v > 1000), 'le warmup a bien vu les colonnes d’actif');
  // F2 : run() rejette une colonne d'actif désalignée — MIROIR de l'oracle interp
  const bad = mkBars(n, 0xf1e1d, 100);
  bad.assets = { 'ETH-USD': mkBars(n - 5, 0xe7f2, 2000) };
  const rb = mod.run(bad);
  assert.ok(!rb.ok && rb.error.includes('longueur'), `run wasm rejette le désalignement : ${rb.ok ? 'accepté !' : rb.error}`);
});

// ── §8 revue Z2 : sûreté A9 (réciproque, sentinelle, clé, jumeaux strEnv) ────

test('A9 §8 — F1 : le RÉCIPROQUE 1÷D TAGGÉ = [ErrDim] à la SOURCE (ruling OQ-AC1 — jamais un P⁻¹ taggé)', () => {
  // HISTORIQUE (2 états supersédés) : (1) `1/price` → P⁻¹ NU ⇒ `1/BTC + 1/ETH` passait la
  // gate ± en silence ; (2) fix revue Z2-F1 = P⁻¹ à tag INVERSÉ base↔quote (fermait le bypass
  // mais violait la spec — un pin de build n'est pas un ruling). RULING OQ-AC1 2026-07-14
  // (§3.3/§8.5c, appliqué R123-Z2) : AUCUNE arête lit÷price — [ErrDim] à la SOURCE, le bypass
  // ne COMPOSE même plus ; l'inversion de tag n'existe que sur l'axe-paire fx (pins R123).
  assert.ok(compile('plot 1 / series("BTC-USD").close').errs.some((d) => d.code === 'ErrDim'), '1/BTC : [ErrDim] direct');
  assert.ok(compile('plot 1 / series("BTC-USD").close + 1 / series("ETH-USD").close').errs.some((d) => d.code === 'ErrDim'), '1/BTC + 1/ETH : [ErrDim]');
  // algèbre directe : divClass REFUSE (TOP) — le tag n'est plus jamais porté sur un P⁻¹
  const recip = divClass(op(LIT()), op(P('BTC', 'USD')));
  assert.equal(recip.k, 'top', '1/price[BTC,USD] = TOP (règle absente)');
  // formes LÉGITIMES intactes : implicite permissif (non taggé), ratio inter-actifs
  assert.deepEqual(compile('plot 1 / close').errs, [], '1/close (implicite) : OK');
  assert.deepEqual(compile('plot series("BTC-USD").close / series("ETH-USD").close').errs, [], 'BTC/ETH ratio : OK');
});

test('A9 §8 — F2 : la sentinelle « # » est réservée (pas de collision tag↔clé)', () => {
  // assetTagOf("BTC-#baseccy") == assetTagOf("BTC") ⇒ le TYPE croit « même actif » que le DAG
  // fetche en DEUX séries. Une clé contenant « # » est REFUSÉE (symbole interne).
  assert.ok(compile('plot series("BTC-#baseccy").close').errs.some((d) => d.code === 'ErrArg'), 'clé avec #baseccy : ErrArg');
  assert.ok(compile('plot series("#primary").close').errs.some((d) => d.code === 'ErrArg'), 'clé avec #primary : ErrArg');
  assert.ok(compile('plot series("X#Y").close').errs.some((d) => d.code === 'ErrArg'), 'tout # interdit');
});

test('A9 §8 — F3 : clé vide / tiret en tête ou fin = ErrArg (cohérence 3 moteurs)', () => {
  // AVANT : series("") passait infer+interp+live mais le sink wasm rejetait ⇒ divergence.
  for (const bad of ['', '-USD', 'BTC-', '-']) {
    assert.ok(compile(`plot series("${bad}").close`).errs.some((d) => d.code === 'ErrArg'), `clé « ${bad} » : ErrArg`);
  }
  assert.deepEqual(compile('plot series("BTC-USD").close').errs, [], 'BTC-USD : OK');
  assert.deepEqual(compile('plot series("BTC").close').errs, [], 'BTC (sans tiret) : OK');
});

test('A9 §8 — F4 : strEnv TRANSITIF à travers un bind (jumeau du sv d’infer)', () => {
  // `k2 = k` (k chaîne const) : le lowering doit résoudre la clé (comme infer via sv) — sinon
  // le DAG refuse « clé dynamique » une clé qu'infer a prouvée statique (divergence type↔DAG).
  const r = dagOf('k = "BTC-USD"\nk2 = k\nplot series(k2).close');
  assert.deepEqual(requiredAssets(r), ['BTC-USD'], 'clé résolue à travers le bind');
  // chaîne de DEUX binds
  assert.deepEqual(requiredAssets(dagOf('k = "ETH-USD"\nk2 = k\nk3 = k2\nplot series(k3).close')), ['ETH-USD'], 'deux binds');
  // la SÛRETÉ A9 survit : deux actifs ≠ à travers des binds ⇒ ErrDim
  assert.ok(compile('k = "BTC-USD"\nj = "ETH-USD"\nplot series(k).close + series(j).close').errs.some((d) => d.code === 'ErrDim'), 'tags préservés à travers les binds');
});

// ── §9 revue R2-Z2 : les indicateurs DIMENSIONNÉS portent le tag α (rideAsset) ──

test('A9 §9 — R2 : vwma/momentum/macd/bandes de series(BTC) portent le tag ⇒ gate ± inter-actifs', () => {
  // AVANT : la famille `fixed()` rendait un dim CONSTANT non-taggé ⇒ vwma(BTC)+vwma(ETH) passait
  // la gate ± en silence (drop du tag dans la couche SIG, jamais touchée par F1/recipDim).
  const cross = (f) => compile(`plot ${f.replace('#', 'series("BTC-USD").close')} + ${f.replace('#', 'series("ETH-USD").close')}`).errs;
  for (const f of ['vwma(#, 20)', 'momentum(#, 10)', 'priceOscillator(#, 12, 26)', 'dpo(#, 20)', 'macd(#).macd', 'gmma(#).ma3', 'bollinger(#, 20).upper', 'keltner(#, 20).upper', 'envelopes(#, 20, 0.02).upper', 'stdErrorBands(#, 21).upper', 'lrSlope(#, 20)']) { // R3 : lrSlope (SLOPE contient P) ajouté
    assert.ok(cross(f).some((d) => d.code === 'ErrDim'), `${f} inter-actifs : [ErrDim] (tag porté)`);
  }
  // eldersForceIndex = money-flow : porte la QUOTE, DROP la base (loi pv A9) ⇒ quotes ≠ = ErrDim
  assert.ok(compile('plot eldersForceIndex(series("BTC-USD").close, 13) + eldersForceIndex(series("ETH-EUR").close, 13)').errs.some((d) => d.code === 'ErrDim'), 'EFI quotes ≠ (USD vs EUR) : ErrDim');
  // MONO-ACTIF intact (chart primaire, non taggé) : aucune régression
  for (const src of ['plot vwma(close, 20) + ema(close, 20)', 'plot bollinger(close, 20).upper + close', 'plot momentum(close, 10) + close - close']) {
    assert.deepEqual(compile(src).errs, [], `mono-actif intact : ${src}`);
  }
  // MÊME actif : OK
  assert.deepEqual(compile('plot bollinger(series("BTC-USD").close, 20).upper + series("BTC-USD").close').errs, [], 'même actif BTC : OK');
});

// ── §10 revue R4-Z2 : le DERNIER bind gagne AUSSI pour strEnv ────────────────

test('A9 §10 — R4 : une clé re-liée à une valeur DYNAMIQUE ne laisse pas de chaîne périmée', () => {
  // AVANT : strEnv gardait la chaîne du 1er bind ⇒ requiredAssets [BTC,ETH] et le programme
  // TOURNAIT en soustrayant deux actifs ≠ (gate ± A9 contournée par une ligne morte), pendant
  // qu'infer typait la clé ⊤⊤ dynamique. Le miroir env.delete existait, strEnv.delete manquait.
  const un = (src, what) => {
    const { prog, inf, errs } = compile(src);
    assert.deepEqual(errs, [], `infer (clé ⊤⊤ dynamique) : ${what}`);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, `unsup attendu (clé dynamique, pas d'actif périmé) : ${what}`);
  };
  un('a = "BTC-USD"\na = input("x")\nb = "ETH-USD"\nb = input("y")\nplot series(a).close - series(b).close', 're-bind input() ×2');
  un('a = "BTC-USD"\na = input("x")\nplot series(a).close', 're-bind input() simple');
  un('def px(k) = series(k).close\nkk = "BTC-USD"\nkk = input("Z")\nplot px(kk)', 're-bind à travers un def');
  // témoins : les chemins LÉGITIMES de strEnv sont intacts
  assert.deepEqual(requiredAssets(dagOf('k = "BTC-USD"\nk = "ETH-USD"\nplot series(k).close')), ['ETH-USD'], 'statique→statique : dernier gagne');
  assert.deepEqual(requiredAssets(dagOf('k = input(3)\nk = "BTC-USD"\nplot series(k).close')), ['BTC-USD'], 'dynamique→statique : la chaîne gagne');
  assert.deepEqual(requiredAssets(dagOf('k = "ETH-USD"\nk2 = k\nplot series(k2).close')), ['ETH-USD'], 'transitif k2=k intact');
});

test('A9 R10-Z2 — diagnostics : mismatch d’ACTIF à dimension ÉGALE nomme le VRAI motif ; #primary prettifié ¤', () => {
  // AVANT (sous-seuil R10) : ±/%/cmpOrd émettaient « dimensions incompatibles » pour deux
  // price[.,.] de MÊME dimension — le message imputait la dimension (égale) au lieu du tag ;
  // et showAssetTag laissait fuir la sentinelle interne `#primary` brute (`price[#primary,¤]`)
  // là où showCcy prettifie déjà `#baseccy` → ¤. Codes INCHANGÉS (ErrDim) — polish de LIBELLÉ.
  const msgs = (s) => compile(s).errs.map((d) => d.message);
  const M = [
    ['±', 'plot series("BTC-USD").close + series("ETH-USD").close'],
    ['%', 'plot series("BTC-USD").close % series("ETH-USD").close'],
    ['cmpOrd', 'mark series("BTC-USD").close > series("ETH-USD").close'],
  ];
  for (const [what, src] of M) {
    const m = msgs(src);
    assert.equal(m.length, 1, `${what} : une seule erreur`);
    assert.match(m[0], /^\[ErrDim\]/, `${what} : le CODE ne change pas (polish de libellé seul)`);
    assert.match(m[0], /ACTIFS\/DEVISES distincts/, `${what} : le vrai motif est nommé`);
    assert.match(m[0], /ratio|asofAlign/, `${what} : la remédiation est suggérée`);
    assert.doesNotMatch(m[0], /dimensions incompatibles|même dimension (?!mais)/, `${what} : plus de mensonge dimensionnel`);
  }
  // témoin : dimensions RÉELLEMENT différentes → le message générique reste
  assert.match(msgs('plot close + volume')[0], /dimensions incompatibles/, 'dims ≠ : générique intact');
  // R14-Z2 : le ROUND-TRIP se re-normalise au tag ABSENT (paire sentinelle collapsée aux
  // producteurs) — le programme est désormais ACCEPTÉ (le pin R10 « price[¤,¤] dans
  // l'erreur » a migré : plus d'erreur du tout). L'affichage du pair reste ¤,¤ si construit
  // directement (fonction d'affichage inchangée).
  assert.deepEqual(msgs('r = series("BTC-USD").close / series("BTC").close\nplot close + (close*r)/r'), [], 'round-trip (close·r)/r ≡ actif du chart : accepté');
  assert.equal(showKind({ k: 'dim', dim: { P: 1, V: 0, T: 0, I: 0, rad: 0 }, pt: true, repr: { r: 'f64' }, trepr: 'machine', asset: { base: '#primary', quote: BASECCY } }), 'price[¤,¤]', 'unité : showKind(#primary/#baseccy) = [¤,¤]');
});

test('A9 R14-Z2 — paire sentinelle {#primary,#baseccy} NORMALISÉE au tag absent (producteurs) : treillis rétabli, round-trip accepté', () => {
  // AVANT [LOW] : meet:collapse normalisait la paire mais pas ses PRODUCTEURS (assetJoin,
  // règles fx ×/÷, recipDim) — U ≤ S ≤ U sans kindEq (antisymétrie violée, meet
  // non-commutatif via son court-circuit leq) et le round-trip (close·r)/r était sur-rejeté
  // face à close nu. Les sentinelles PARTIELLES restent (elles portent de l'information).
  const msgs = (s) => compile(s).errs.map((d) => d.message);
  const RT = 'r = series("BTC-USD").close / series("BTC").close\n';
  assert.deepEqual(msgs(RT + 'plot close + (close*r)/r'), [], 'round-trip + : accepté');
  assert.deepEqual(msgs(RT + 'plot close % ((close*r)/r)'), [], 'round-trip % : accepté');
  assert.deepEqual(msgs(RT + 'mark close < (close*r)/r'), [], 'round-trip < : accepté');
  assert.deepEqual(msgs(RT + 'mark close == (close*r)/r'), [], 'round-trip == : accepté');
  // témoins : le cross-actif RÉEL rejette toujours ; les partiels s'affichent toujours ¤
  assert.match(msgs('plot series("BTC-USD").close + series("ETH-USD").close')[0], /ACTIFS\/DEVISES distincts/, 'cross-actif réel : intact');
  // (R123 : la fixture 1/D-taggé produit désormais le MESSAGE du gate réciproque — le tag
  // partiel y est affiché SANS swap, la sentinelle toujours prettifiée ¤, jamais brute)
  assert.match(msgs('plot 1 / series("BTC").close + close')[0], /\[BTC,¤\]/, 'sentinelle PARTIELLE [BTC,¤] : non collapsée, affichée ¤');
});

test('A9 R11-Z2 — cmpOrd/cmpEq : miroir isReprMismatch de ± ; sentinelles ¤ dans les DEUX slots', () => {
  // AVANT : (1) `toDecimal(close,2) < close` disait [ErrDim] « scalaires de même dimension »
  // (mensonge — les dims SONT égales) là où ± dit [ErrRepr] — cmpOrd/cmpEq n'ont jamais eu
  // le miroir ; (2) la prettification R10 des sentinelles était POSITIONNELLE ⇒ fuite brute
  // quand une sentinelle occupait l'autre slot. (R123 : les fixtures passent par le MESSAGE
  // du gate réciproque — les deux slots restent couverts : #baseccy en quote, #primary en base.)
  const msgs = (s) => compile(s).errs.map((d) => d.message);
  for (const [what, src] of [['<', 'mark toDecimal(close, 2) < close'], ['==', 'mark toDecimal(close, 2) == close']]) {
    const m = msgs(src);
    assert.equal(m.length, 1, `${what} : une seule erreur`);
    assert.match(m[0], /^\[ErrRepr\]/, `${what} : code aligné sur ± (repr, pas dim)`);
    assert.match(m[0], /représentations incompatibles/, `${what} : motif repr nommé`);
  }
  // ordre des branches : l'actif-mismatch PUR (reprs identiques) reste ErrDim motif ACTIFS
  assert.match(msgs('mark series("BTC-USD").close > series("ETH-USD").close')[0], /ACTIFS\/DEVISES distincts/, 'témoin actif intact');
  // les sentinelles ne fuient JAMAIS brutes, quel que soit le slot qu'elles occupent
  const r1 = msgs('plot 1 / series("BTC").close + close');
  assert.match(r1[0], /\[BTC,¤\]/, '#baseccy en position QUOTE → ¤');
  const r2 = msgs('r = series("BTC-USD").close / series("BTC").close\nplot 1/(close*r) + close');
  assert.match(r2[0], /\[¤,USD\]/, '#primary en position BASE → ¤');
  for (const m of [...r1, ...r2]) assert.doesNotMatch(m, /#primary|#baseccy/, 'zéro fuite de sentinelle');
});

test('A9 R12-Z2 — cmpEq STRUCTUREL récurse aux feuilles (record/vec/variant cross-actif REJETÉ) ; palier ACTIFS sur ==', () => {
  // AVANT [MEDIUM] : la gate structurelle déléguait à join(a,b).k==='top' — or join ÉLARGIT
  // un mismatch d'actif en ⊤base au lieu de le rejeter : `series("BTC-USD") == series("ETH-USD")`
  // (records entiers) compilait et comparait cross-actif aux 3 moteurs, quand le scalaire
  // rejette (A9 §8.5). [LOW] : la branche == d'infer n'avait pas le palier ACTIFS de ses
  // 3 sœurs ±/%/cmpOrd (mirror-break du polish R10/R11).
  const msgs = (s) => compile(s).errs.map((d) => d.message);
  // structurel : record == record cross-actif → ErrDim ; MÊME actif → accepté
  const rec = msgs('mark series("BTC-USD") == series("ETH-USD")');
  assert.equal(rec.length, 1, 'record cross-actif : une erreur');
  assert.match(rec[0], /^\[ErrDim\] égalité indéfinie/, 'record cross-actif : rejeté (générique structurel, les kinds complets montrent le mismatch)');
  assert.deepEqual(msgs('mark series("BTC-USD") == series("BTC-USD")'), [], 'record MÊME actif : accepté (zéro sur-rejet)');
  assert.deepEqual(msgs('mark bollinger(close, 3) == bollinger(close, 5)'), [], 'kernel-records non taggés : acceptés (témoin)');
  assert.deepEqual(msgs('variant P { A | B }\nq = if close > open then P.A else P.B\nr = if close < open then P.A else P.B\nmark q == r'), [], 'variant == variant (même variant) : accepté');
  // scalaire : palier ACTIFS (ordre repr → actif → générique, ≡ ±/%/cmpOrd)
  const sc = msgs('mark series("BTC-USD").close == series("ETH-USD").close');
  assert.match(sc[0], /^\[ErrDim\]/, '== scalaire cross-actif : code inchangé');
  assert.match(sc[0], /ACTIFS\/DEVISES distincts/, '== scalaire : le vrai motif est nommé');
  assert.match(sc[0], /ratio|asofAlign/, '== scalaire : remède suggéré');
  // repr prime toujours sur actif (ordre des paliers, ≡ ±)
  assert.match(msgs('mark toDecimal(close, 2) == close')[0], /représentations incompatibles/, 'repr avant actif sur ==');
});

test('A9 R13 — cmpEq structurel : LONGUEUR vec + belt DÉCIMAL aux feuilles (matrice pilote — la voie unsup du lowering devient inatteignable)', () => {
  // Bords du fix R12v2 trouvés par 3 voies : Z4-R13 (longueur vec), passe PILOTE (feuilles
  // à repr décimale — infer acceptait dec==dec en champ, le lowering belt rejetait),
  // Z7-R13 (mutant drop-récursion-vec SURVIVAIT la suite : verrouillé ici).
  const errsOf = (s) => compile(s).errs.map((d) => d.code);
  const rej = (s, what) => assert.ok(errsOf(s).length > 0, `${what} : rejet INFER attendu`);
  const okp = (s, what) => assert.deepEqual(errsOf(s), [], `${what} : accepté (témoin)`);
  // longueur vec — infer acceptait, lowering unsuppait (mirror-break)
  rej('a = [close, high]\nb = [close]\nmark a == b', 'vec n≠ ==');
  rej('a = [close, high]\nb = [close]\nmark a != b', 'vec n≠ !=');
  rej('mark window(close, 3) == window(close, 2)', 'window n≠');
  rej('mark {v: [close, high]} == {v: [close]}', 'rec imbriqué n≠');
  okp('a = [close, high]\nb = [open, low]\nmark a == b', 'vec n=');
  // feuilles DÉCIMALES (PILOTE-1) — miroir du belt lowering « == sur un champ décimal »
  rej('mark {a: 1.5d} == {a: 2.5d}', 'rec champ dec');
  rej('mark [1.5d, 2.5d] == [1.5d, 2.5d]', 'vec el dec');
  okp('mark 1.5d == 1.5d', 'scalaire dec==dec reste const-foldé légal (T7a §3)');
  // trou Z7-R13 : feuille vec cross-actif — le mutant « récursion vec retirée » meurt ICI
  rej('mark [series("BTC-USD").close] == [series("ETH-USD").close]', 'vec cross-actif');
  // gap unit-only (a3) : charge de variant taggée, non atteignable de la surface — pin direct
  assert.equal(cmpEq({ k: 'variant', name: 'V', ctors: [{ name: 'A', payload: [P('BTC', 'USD')] }] }, { k: 'variant', name: 'V', ctors: [{ name: 'A', payload: [P('ETH', 'USD')] }] }).k, 'top', 'unit : charge variant cross-actif → top');
  assert.equal(cmpEq({ k: 'vec', el: P('BTC', 'USD'), n: 2 }, { k: 'vec', el: P('BTC', 'USD'), n: 1 }).k, 'top', 'unit : vec n≠ → top');
});

test('A9 R20-Z2 — clé series() liée par LET/BLOC : strEnv SCOPÉ (parité avec bind top-level et def)', () => {
  // AVANT [LOW] : `let k = "BTC-USD" in series(k).close` était prouvé STATIQUE par l'infer
  // (tag A9 précis) mais le DAG l'unsuppait TOUJOURS (« string dans le dataflow ») — bord F4
  // jamais étendu aux portées d'EXPRESSION (les jumeaux Bind top-level et def marchaient).
  // Fix : strEnv scopé save/restore (miroir de la portée def) + masquage lexical (R4-Z2).
  const dg = (src) => { const { prog, inf, errs } = compile(src); assert.deepEqual(errs, [], src); const r = lowerToDag(prog, inf); assert.ok(r.dag, `dag attendu : ${src} → ${JSON.stringify(r.unsupported.map((u) => u.what))}`); return r.dag; };
  assert.deepEqual(requiredAssets(dg('plot (let k = "BTC-USD" in series(k).close) / close')), ['BTC-USD'], 'let-littéral');
  assert.deepEqual(requiredAssets(dg('k = "BTC-USD"\nplot (let k2 = k in series(k2).close) / close')), ['BTC-USD'], 'let-transitif (strEnv)');
  assert.deepEqual(requiredAssets(dg('x = { k = "BTC-USD"; series(k).close }\nplot x / close')), ['BTC-USD'], 'bloc-littéral');
  // portée : le let interne NE fuit pas — l'externe reste visible après le corps
  assert.deepEqual(requiredAssets(dg('k = "BTC-USD"\nx = (let k = "ETH-USD" in series(k).close) / close\nplot x, series(k).close / close')).sort(), ['BTC-USD', 'ETH-USD'], 'scope restauré (les 2 clés, l’externe intact)');
  // la preuve du tag (infer résout le let et gate cross-actif) reste
  assert.equal(compile('plot (let k = "ETH-USD" in series(k).close) + close').errs[0]?.code, 'ErrDim', 'tag précis à travers le let : gate ± intacte');
  // PARITÉ de valeurs : la forme let ≡ le jumeau bind top-level à l'OCTET (mêmes entrées —
  // y compris le contrat « actif absent ⇒ na partout », §4)
  const data = (() => { const n = 12, mk = () => new Float64Array(n); const d = { time: new Float64Array(n).map((_, i) => 1700000000 + i * 60), open: mk().fill(100), high: mk().fill(101), low: mk().fill(99), close: new Float64Array(n).map((_, i) => 100 + i), volume: mk().fill(5) }; return d; })();
  const dagLet = dg('plot (let k = "ETH-USD" in series(k).close) / close');
  const dagBind = dg('k = "ETH-USD"\nplot series(k).close / close');
  const rL = runDag(dagLet, data), rB = runDag(dagBind, data);
  assert.ok(rL.ok && rB.ok, 'batch tourne (2 formes)');
  const uL = new BigUint64Array(rL.sinks[0].columns[0].buffer), uB = new BigUint64Array(rB.sinks[0].columns[0].buffer);
  for (let i = 0; i < 12; i++) assert.equal(uL[i], uB[i], `let ≡ bind top-level à l'octet (barre ${i})`);
  assert.ok(compileDagWasm(dagLet).ok, 'wasm + I7');
});

test('A9 R21-Z2 — le DAG consomme le `sv` d’INFER (svOf) : toutes les formes prouvées résolvent (Paren, bloc, retour-de-def, passthrough)', () => {
  // AVANT [LOW] : la clé était résolue SYNTAXIQUEMENT (String|Ident→strEnv) alors qu'infer
  // prouve des tags PRÉCIS pour l'ensemble strictement plus large des formes porteuses de
  // sv — 6 programmes infer-valides échouaient « clé dynamique » au lowering (fail-closed,
  // généralisation du LOW R20). NodeAnnotation expose désormais sv (la donnée était déjà
  // stockée — l'interface la masquait) ; svOf = strEnv d'abord (vérité lexicale R4-Z2),
  // sv d'infer en repli — les 4 sites (series/Let/Block/def-arg) fermés d'un coup.
  const dg = (src) => { const { prog, inf, errs } = compile(src); assert.deepEqual(errs, [], src); const r = lowerToDag(prog, inf); assert.ok(r.dag, `dag attendu : ${src}`); return r.dag; };
  assert.deepEqual(requiredAssets(dg('def sym() = "BTC-USD"\nplot series(sym()).close / close')), ['BTC-USD'], 'retour-de-def');
  assert.deepEqual(requiredAssets(dg('plot series(("BTC-USD")).close / close')), ['BTC-USD'], 'Paren');
  assert.deepEqual(requiredAssets(dg('k = { z = 1\n "BTC-USD" }\nplot series(k).close / close')), ['BTC-USD'], 'valeur-de-bloc');
  assert.deepEqual(requiredAssets(dg('def rel(k) = series(k).close\nplot rel(("ETH-USD")) / close')), ['ETH-USD'], 'param via Paren');
  assert.deepEqual(requiredAssets(dg('def sym() = "BTC-USD"\nplot (let k = sym() in series(k).close) / close')), ['BTC-USD'], 'let ← retour-de-def');
  // la PRÉCISION du tag tient (pas de permissivité ⊤) : + close ⇒ ErrDim exactement
  assert.equal(compile('def sym() = "BTC-USD"\nplot series(sym()).close + close').errs[0]?.code, 'ErrDim', 'tag précis à travers le def');
  // témoin : clé RÉELLEMENT dynamique (knob) → toujours rejetée au lowering, message honnête
  const dyn = compile('n = input("x")\nplot series(n).close / close');
  assert.deepEqual(dyn.errs, [], 'infer : clé dynamique = générique (⊤⊤), pas d’erreur');
  const rdyn = lowerToDag(dyn.prog, dyn.inf);
  assert.equal(rdyn.dag, null, 'dynamique : unsup net');
  // parité de valeurs : retour-de-def ≡ littéral direct à l'octet
  const n = 10, mk = () => new Float64Array(n);
  const data = { time: new Float64Array(n).map((_, i) => 1700000000 + i * 60), open: mk().fill(100), high: mk().fill(101), low: mk().fill(99), close: new Float64Array(n).map((_, i) => 100 + i), volume: mk().fill(5) };
  const rA = runDag(dg('def sym() = "BTC-USD"\nplot series(sym()).close / close'), data);
  const rB = runDag(dg('plot series("BTC-USD").close / close'), data);
  const uA = new BigUint64Array(rA.sinks[0].columns[0].buffer), uB = new BigUint64Array(rB.sinks[0].columns[0].buffer);
  for (let i = 0; i < n; i++) assert.equal(uA[i], uB[i], `def-retour ≡ littéral (barre ${i})`);
});

test('A9 R22-Z2 — repli `ann.sv` ≠ per-inline : un def inliné ≥2× avec des clés ≠ résout CHAQUE inline (plus de « dernier gagne »)', () => {
  // AVANT [HIGH] : `nodeAnn` d'infer est PAR-OBJET-AST (dernière-écriture-gagne) ; le repli
  // ann.sv de svOf (R21) relisait donc, pour TOUS les inlines d'un corps de def, le sv du
  // DERNIER inline — `def rel(k) = series((k))…` + rel("BTC")+rel("ETH") compilait PROPRE
  // mais requiredAssets PERDAIT BTC et plot#0 lisait la close d'ETH (miscompilation d'actif
  // silencieuse ; l'ordre inversé perdait ETH — « dernier inliné gagne »). Fix : Paren mono
  // non-plage STRUCTUREL dans svOf (l'ident dessous passe par strEnv, per-appel) + repli ann
  // REFUSÉ dans un corps de def quand la forme mentionne un nom du strEnv courant (= les
  // noms per-appel) ⇒ retour au rejet-sûr pré-R21 pour ces formes (passthrough).
  const dg = (src) => { const { prog, inf, errs } = compile(src); assert.deepEqual(errs, [], src); const r = lowerToDag(prog, inf); assert.ok(r.dag, `dag attendu : ${src}`); return r.dag; };
  const n = 6, mk = (f) => new Float64Array(n).fill(f);
  const data = { time: new Float64Array(n).map((_, i) => 1700000000 + i * 60), open: mk(100), high: mk(101), low: mk(99), close: mk(10), volume: mk(5),
    assets: { 'BTC-USD': { close: new Float64Array(n).map((_, i) => 100 + i) }, 'ETH-USD': { close: new Float64Array(n).map((_, i) => 200 + i) } } };
  const vals = (dag) => { const r = runDag(dag, data); assert.ok(r.ok); return r.sinks.map((s) => Array.from(s.columns[0])); };
  // LE repro : Paren autour du paramètre, 2 clés — chaque inline lit SON actif, au niveau VALEUR
  const dA = dg('def rel(k) = series((k)).close / close\nplot rel("BTC-USD")\nplot rel("ETH-USD")');
  assert.deepEqual(requiredAssets(dA), ['BTC-USD', 'ETH-USD'], 'les DEUX actifs requis');
  const [p0, p1] = vals(dA);
  for (let i = 0; i < n; i++) { assert.equal(p0[i], (100 + i) / 10, `plot#0 = BTC (barre ${i})`); assert.equal(p1[i], (200 + i) / 10, `plot#1 = ETH (barre ${i})`); }
  // ordre inversé : symétrique (pas un actif fixe)
  const dB = dg('def rel(k) = series((k)).close / close\nplot rel("ETH-USD")\nplot rel("BTC-USD")');
  assert.deepEqual(requiredAssets(dB).slice().sort(), ['BTC-USD', 'ETH-USD'], 'ordre inversé : les deux actifs');
  assert.equal(vals(dB)[0][0], 20, 'ordre inversé : plot#0 = ETH');
  // Paren IMBRIQUÉ ((k)) : récursion structurelle ; même clé ×2 : stable
  assert.deepEqual(requiredAssets(dg('def rel(k) = series(((k))).close / close\nplot rel("BTC-USD")\nplot rel("ETH-USD")')), ['BTC-USD', 'ETH-USD'], 'Paren imbriqué');
  assert.deepEqual(requiredAssets(dg('def rel(k) = series((k)).close / close\nplot rel("ETH-USD")\nplot rel("ETH-USD")')), ['ETH-USD'], 'même clé ×2');
  // passthrough def : le sv dépend du paramètre via une forme NON-structurelle ⇒ le repli ann
  // relirait le dernier inline — REFUSÉ : rejet-sûr (≡ pré-R21), plus JAMAIS le mauvais actif
  const dyn = compile('def id(k) = k\ndef rel(k) = series(id(k)).close / close\nplot rel("BTC-USD")\nplot rel("ETH-USD")');
  assert.deepEqual(dyn.errs, [], 'infer accepte le passthrough (sv prouvé par inline)');
  assert.equal(lowerToDag(dyn.prog, dyn.inf).dag, null, 'passthrough multi-inline : unsup NET');
  // témoins per-appel-corrects INTACTS (gains R21) : nullaires distincts + Paren au site d'appel
  const dE = dg('def a() = "BTC-USD"\ndef b() = "ETH-USD"\nplot series(a()).close / close\nplot series(b()).close / close');
  assert.deepEqual(requiredAssets(dE), ['BTC-USD', 'ETH-USD'], 'nullaires distincts');
  assert.equal(vals(dE)[0][0], 10, 'nullaire : plot#0 = BTC');
  const dF = dg('def rel(k) = series(k).close / close\nplot rel(("BTC-USD"))\nplot rel(("ETH-USD"))');
  assert.deepEqual(requiredAssets(dF), ['BTC-USD', 'ETH-USD'], 'Paren au site d\'appel (per-appel)');
  assert.equal(vals(dF)[1][0], 20, 'site d\'appel : plot#1 = ETH');
  // R23-Z2 F4 (over-reject ASSUMÉ, pinné tel quel) : l'USAGE d'un binder re-liant homonyme
  // (param de lambda sous un def à param k) déclenche la mention ⇒ rejet PROPRE « clé
  // dynamique » d'une forme fermée qu'infer prouve — jamais un miscompile, jamais un throw
  const f4 = compile('def rel(k) = series({ v = [1, 2]; w = map(v, (k) -> k * 2); "BTC-USD" }).close / close\nplot rel("ETH-USD")');
  assert.deepEqual(f4.errs, [], 'F4 : infer prouve (forme fermée)');
  assert.equal(lowerToDag(f4.prog, f4.inf).dag, null, 'F4 : unsup net (over-reject assumé, documenté au walker)');
  // I7 : la forme fixée compile en wasm et rend les MÊMES OCTETS que l'interp
  const w = compileDagWasm(dA, { capacity: n });
  assert.ok(w.ok, 'wasm ok');
  const rw = w.mod.run(data);
  assert.ok(rw.ok, 'wasm run ok');
  const ri = runDag(dA, data);
  for (let s = 0; s < 2; s++) {
    const wi = u64(rw.sinks[s].columns[0]), ii = u64(ri.sinks[s].columns[0]);
    for (let i = 0; i < n; i++) assert.equal(wi[i], ii[i], `wasm ≡ interp à l'octet (plot#${s}, barre ${i})`);
  }
});

test('A9 R71-Z2 — la paire sentinelle {#primary,#baseccy} est normalisée à CHAQUE producteur (assetMerge ±, tagDimResult ×/÷, assetMergeOf affine) : le witness métamorphique 1/(1/x) ≡ x tient', () => {
  // AVANT [LOW] : R14 pose « la paire COMPLÈTE ≡ tag ABSENT — normaliser à CHAQUE
  // producteur » et l'appliquait à assetJoin/fx/recipDim/meet — MAIS assetMerge (le tag du
  // ±), tagDimResult (×/÷ dimensionné générique) et assetMergeOf (le jumeau affine d'infer)
  // ne normalisaient PAS : un ± dont les opérandes COMPLÈTENT la paire ({#primary,⊤quote} +
  // {⊤base,#baseccy}) émettait level{#primary,#baseccy} que assetCompat(paire, absent) juge
  // INCOMPATIBLE ⇒ sur-réjection MÉTAMORPHIQUE : (p−q)+close REJETÉ pendant que
  // (1/(1/(p−q)))+close PASSAIT (recipDim normalise, lui) — même valeur, verdict opposé.
  // Sur-réjection seule (rien d'abaissé : aucun miscompile) ; antisymétrie/meet du treillis
  // restaurées sur les kinds ATTEIGNABLES (le harnais de lois au-delà de l'atteignable
  // garde les formes forgées — non-formes, comme un dag forgé).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const P_DEF = 'p = (close > open ? close*(series("BTC-USD").close/series("BTC").close) : close*(series("BTC-EUR").close/series("BTC").close))';
  const Q_DEF = 'q = (close > open ? series("BTC").close : series("ETH").close)';
  // producteur ± (assetMerge) : p{#primary,⊤} − q{⊤,#baseccy} → paire → DOIT collapser
  assert.deepEqual(errsOf(`${P_DEF}\n${Q_DEF}\nplot (p - q) + close`), [], '(p−q)+close : ACCEPTÉ (le ± normalise la paire)');
  assert.deepEqual(errsOf(`${P_DEF}\n${Q_DEF}\nplot (1/(1/(p - q))) + close`), [], 'le jumeau recip (normalisé depuis R14) : même verdict — 1/(1/x) ≡ x');
  assert.deepEqual(errsOf(`${P_DEF}\n${Q_DEF}\nplot ((p - q) * 2) + close`), [], '×scalaire : le tag déjà normalisé reste absent');
  // producteur ×/÷ (tagDimResult) : chart{#primary,#baseccy}impl × {⊤,⊤} → complète la paire
  const TT = '(close > open ? series("BTC-USD").close : series("ETH-EUR").close)'; // join bases≠ ET quotes≠ → {⊤,⊤}
  assert.deepEqual(errsOf(`plot close * ${TT} + (1/(1/(close*close)))`), [], 'frère × : close×{⊤,⊤} collapse à absent (≡ le P² recip-normalisé)');
  assert.deepEqual(errsOf(`plot close / ${TT} + (1/(1/(close/close))) * close / close`), [], 'frère ÷ : même collapse sur la branche dimensionnée');
  // bénins : les gates RÉELS ne bougent pas
  assert.ok(errsOf('plot series("BTC").close + series("ETH").close').length > 0, 'BTC+ETH : toujours ErrDim (actifs concrets distincts)');
  assert.ok(errsOf('plot series("BTC-USD").close + series("BTC-EUR").close').length > 0, 'BTC-USD+BTC-EUR : toujours ErrDim (devises distinctes)');
  assert.deepEqual(errsOf('plot series("BTC-USD").close + series("BTC-USD").close'), [], 'même actif : toujours accepté');
  assert.deepEqual(errsOf('plot close * volume + close * volume'), [], 'pv du chart : inchangé (forme implicite pv cohérente entre routes)');
});

test('A9 R72-Z2 — la frontière ⊤(null) ↔ implicite(#primary/absent) n\'est plus interconvertie : fx préserve ⊤base d\'un tag présent ; tagDimResult PORTE {⊤,⊤} au lieu de dissoudre', () => {
  // AVANT (2 volets, même classe) : (A) les branches fx ×/÷ faisaient `?? '#primary'` qui
  // mordait AUSSI une base ⊤ (null) d'un tag PRÉSENT — narrow ⊤→implicite-concret ⇒
  // sur-réjection métamorphique (x{⊤base,EUR}×fx[USD/EUR] > SOL-USD REJETÉ pendant que
  // x{⊤base,USD} > SOL-USD direct PASSAIT) avec message « price[¤,USD] » menteur ;
  // (B) tagDimResult DROPPAIT un tag tout-⊤ produit d'opérandes TAGGÉS (« plus rien à
  // porter ») ⇒ le kind redevenait ABSENT (l'implicite CONCRET du chart) — dissolution
  // silencieuse : SOUS-réjection (pv d'actif à quote inconnue + pv du chart ACCEPTÉ sans
  // diagnostic, la gate ± contournée) et SUR-réjection (⊤ n'absorbait plus).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const FX = 'fx = series("BTC-USD").close / series("BTC-EUR").close';
  const XEUR = 'x = close > open ? series("BTC-EUR").close : series("ETH-EUR").close';
  const XUSD = 'x = close > open ? series("BTC-USD").close : series("ETH-USD").close';
  // volet A : le witness métamorphique — x*fx (⊤base×fx) reste {⊤base,USD} PRÉSERVÉ (jamais
  // dissous en #primary/concret menteur). [DURCI ⊤-widen] : ⊤base + actif RÉEL gate désormais,
  // donc la préservation se vérifie via ⊤+⊤ (compatible avec un autre {⊤base,USD}) — une
  // dissolution en absent/implicite rougirait sur la quote (#baseccy ≠ USD).
  const Tusd = 'nz(series("SOL-USD").close, series("DOGE-USD").close)'; // {⊤base, USD}
  const Teur = 'nz(series("SOL-EUR").close, series("DOGE-EUR").close)'; // {⊤base, EUR}
  assert.deepEqual(errsOf(`${FX}\n${XEUR}\nplot x*fx + ${Tusd}`), [], '× : x{⊤base,EUR}×fx[USD/EUR] = {⊤base,USD} PRÉSERVÉ (⊤+⊤ CLEAN — base ⊤ non dissoute, quote USD)');
  assert.deepEqual(errsOf(`${XUSD}\nplot x + ${Tusd}`), [], 'métamorphe direct (référence) : {⊤base,USD}+{⊤base,USD} CLEAN');
  assert.ok(errsOf(`${FX}\n${XEUR}\nplot x*fx + ${Teur}`).length > 0, 'quote USD préservée : x*fx{⊤base,USD} + {⊤base,EUR} GATE (devises ≠)');
  assert.ok(errsOf(`${FX}\n${XEUR}\nplot x*fx + series("SOL-USD").close`).length > 0, '[DURCI] x*fx{⊤base} + SOL RÉEL : GATE (le ⊤ pourrait être ≠ de SOL)');
  assert.deepEqual(errsOf(`${FX}\n${XUSD}\nplot x/fx + ${Teur}`), [], '÷ : miroir — x{⊤base,USD}/fx = {⊤base,EUR} PRÉSERVÉ (⊤+⊤ EUR CLEAN)');
  // volet A bénin : l'ABSENT reçoit toujours l'implicite (le bras absent×fx intact)
  const benA = errsOf('fx2 = series("BTC-USD").close / close\nplot close*fx2 + series("BTC-USD").close');
  assert.ok(benA.length > 0, 'absent×fx → {#primary,USD} : le prix CONVERTI du chart ≠ BTC — toujours rejeté (le fix ne touche pas le bras absent)');
  // volet B : la dissolution est morte — pv{⊤,⊤} PRÉSERVÉ (⊤+⊤) ; sous-réjection dead ; [DURCI] ⊤+réel gate
  const XQ = 'x = close > open ? series("BTC-USD").close : series("BTC-EUR").close';
  const pvTT = 'nz(series("SOL-USD").close, series("SOL-EUR").close)*series("SOL-USD").volume'; // pv{⊤,⊤} (base droppée, quote ⊤)
  assert.deepEqual(errsOf(`${XQ}\nplot x*series("BTC").volume + ${pvTT}`), [], 'SUR : pv{⊤,⊤} PRÉSERVÉ (⊤+⊤ CLEAN — non dissous en absent, qui rougirait)');
  assert.ok(errsOf(`${XQ}\nplot x*series("BTC").volume + series("BTC-USD").close*series("BTC").volume`).length > 0, '[DURCI] pv{⊤quote} + pv[USD réel] : GATE (devise ambiguë — le ⊤ pourrait être ≠ USD)');
  const sous = errsOf(`${XQ}\nplot x*series("BTC").volume + close*volume`);
  assert.ok(sous.length > 0, 'SOUS morte : pv d\'ACTIF à quote inconnue + pv du CHART → REJETÉ (avant : accepté sans diagnostic — la gate ± contournée)');
  assert.ok(errsOf('plot series("BTC-USD").close*series("BTC").volume + close*volume').length > 0, 'témoin doctrine : pv[USD] + pv-chart rejette (absent ≠ taggé, inchangé)');
  assert.deepEqual(errsOf('plot close*volume + close*volume'), [], 'pv chart + pv chart : mono-actif intact (le early-return de tête)');
  assert.deepEqual(errsOf('plot series("BTC-USD").close*series("BTC").volume + series("BTC-USD").close*series("BTC").volume'), [], 'pv[USD] + pv[USD] : inchangé');
});

test('A9 R72-Z2 AUDIT — invariant de FERMETURE gravé : les lois du treillis tiennent avec {⊤,⊤} atteignable ; #primary n\'est jamais fabriqué hors du bras absent×fx', () => {
  // Audit pilote post-R72 (ruling owner « passe toi-même ») : (1) le volet B rend {⊤,⊤}
  // ATTEIGNABLE — antisymétrie/join-comm/idempotence re-prouvées sur les 6 formes de tags ;
  // (2) l'invariant anti-régression : add/mul/div sur des opérandes SANS #primary n'en
  // produisent JAMAIS (le narrow ⊤→implicite du volet A ne peut pas revenir sans rougir).
  const D = (asset) => ({ k: 'dim', dim: { P: 1, V: 0, T: 0, I: 0, rad: 0 }, pt: true, repr: { r: 'f64' }, trepr: 'machine', ...(asset === undefined ? {} : { asset }) });
  const TAGS = [['absent', undefined], ['⊤⊤', { base: null, quote: null }], ['⊤b,USD', { base: null, quote: 'USD' }], ['BTC,⊤q', { base: 'BTC', quote: null }], ['BTC,USD', { base: 'BTC', quote: 'USD' }], ['#primary,USD', { base: '#primary', quote: 'USD' }]];
  for (const [na, ta] of TAGS) for (const [nb, tb] of TAGS) {
    const a = D(ta), b = D(tb);
    if (leq(a, b) !== false && leq(b, a) !== false) assert.ok(kindEq(a, b), `antisymétrie : ${na} vs ${nb}`);
    assert.ok(kindEq(join(a, b), join(b, a)), `join commutatif : ${na} vs ${nb}`);
  }
  for (const [n, t] of TAGS) assert.ok(kindEq(join(D(t), D(t)), D(t)), `join idempotent : ${n}`);
  const hasPrimary = (k) => k.k === 'dim' && k.asset !== undefined && (k.asset.base === '#primary' || k.asset.quote === '#primary');
  const opnd = (t) => ({ kind: D(t), constVal: undefined });
  for (const [na, ta] of TAGS.slice(0, 5)) for (const [nb, tb] of TAGS.slice(0, 5)) {
    assert.ok(!hasPrimary(addClass('+', opnd(ta), opnd(tb))), `#primary jamais fabriqué : ${na} + ${nb}`);
    assert.ok(!hasPrimary(mulClass(opnd(ta), opnd(tb))), `#primary jamais fabriqué : ${na} × ${nb}`);
    assert.ok(!hasPrimary(divClass(opnd(ta), opnd(tb))), `#primary jamais fabriqué : ${na} ÷ ${nb}`);
  }
  // le narrow du volet A ne peut pas revenir : {⊤base,EUR} × fx[USD/EUR] préserve ⊤base
  const viaFxTop = mulClass(opnd({ base: null, quote: 'EUR' }), { kind: { k: 'ratio', fx: { num: 'USD', den: 'EUR' } }, constVal: undefined });
  assert.ok(!hasPrimary(viaFxTop) && viaFxTop.k === 'dim' && viaFxTop.asset.base === null && viaFxTop.asset.quote === 'USD', 'fx preserve ⊤base (le witness algébrique du volet A)');
});

test('A9 R73-Z2 — le tag RIDE l\'état affine : le milieu OHLC d\'une série étrangère garde son actif ((h+l)/2, hlc3, ohlc4, ×0.5, lone-scaled, kernel-scaled) — le trou de solidité ET la sur-réjection sont morts', () => {
  // AVANT [MED, dual] : la route [Affine] JETAIT le tag calculé à l'état QUANTITY-pending
  // (Σλ∉{0,1}) et la re-dérivation ×/÷ (Σλ→1/0) reconstruisait un dim NU ⇒ (s.high+s.low)/2
  // d'une série BTC-USD devenait `price` ABSENT (l'implicite du CHART) : + close ACCEPTAIT
  // (gate ± contournée — prix étranger mélangé au primaire sans diagnostic) et + s.close
  // REJETAIT (son propre actif !). Frères : l'affine-SOURCE (host/record-field) et la
  // SYNTHÈSE affineOf (kernel-scaled) ne portaient pas le tag non plus. Fix : `asset?` ride
  // Synth.affine de bout en bout (sources → ± → lit-×/÷ → re-dérivation).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const S = 's = series("BTC-USD")';
  // le finding : les 2 directions
  assert.deepEqual(errsOf(`${S}\nplot (s.high+s.low)/2 + s.close`), [], 'milieu étranger + SON actif : ACCEPTÉ (avant : sur-rejeté)');
  assert.ok(errsOf(`${S}\nplot (s.high+s.low)/2 + close`).length > 0, 'milieu étranger + CHART : REJETÉ (avant : le trou — accepté sans diagnostic)');
  // la famille OHLC entière
  for (const [nm, expr] of [['hlc3', '(s.high+s.low+s.close)/3'], ['ohlc4', '(s.open+s.high+s.low+s.close)/4'], ['×0.5', '(s.high+s.low)*0.5']]) {
    assert.ok(errsOf(`${S}\nplot ${expr} + close`).length > 0, `${nm} étranger + chart : rejeté`);
    assert.deepEqual(errsOf(`${S}\nplot ${expr} + s.close`), [], `${nm} étranger + son actif : accepté`);
  }
  // les frères : lone-point-scaled (affine-source) et kernel-scaled (synthèse affineOf)
  assert.ok(errsOf(`${S}\nplot (2*s.high)/2 + close`).length > 0, 'lone-scaled + chart : rejeté (la source porte son tag)');
  assert.deepEqual(errsOf(`${S}\nplot (2*s.high)/2 + s.close`), [], 'lone-scaled + son actif : accepté');
  assert.ok(errsOf(`${S}\nplot (sma(s.close,2)*2)/2 + close`).length > 0, 'kernel-scaled + chart : rejeté (affineOf synthétise avec le tag)');
  assert.deepEqual(errsOf(`${S}\nplot (sma(s.close,2)*2)/2 + s.close`), [], 'kernel-scaled + son actif : accepté');
  // témoins : les formes ±-terminales préservaient déjà ; le milieu du CHART reste absent
  assert.ok(errsOf(`${S}\nplot 2*s.high - s.low + close`).length > 0, '±-terminal : préservait déjà (témoin)');
  assert.deepEqual(errsOf('plot (high+low)/2 + close'), [], 'milieu du CHART : toujours absent-implicite (aucun sur-rejet mono-actif)');
  assert.deepEqual(errsOf(`${S}\nplot (s.high+s.low)/2 + (s.open+s.close)/2`), [], 'deux milieux du MÊME actif : compatibles');
});

test('A9 R74-Z2 — les tags EFFECTIFS du ± affine se lisent depuis les ÉTATS (pending) puis les kinds : double-pending préservé, mélanges inter-actifs REJETÉS FRANC à la bonne frontière (messages double-tag véridiques)', () => {
  // AVANT [MED] : le calcul du tag ET le gate tagsOk du ± affine ne lisaient QUE les kinds —
  // (1) DEUX QUANTITY-pending combinés (tags dans Synth.affine.asset, kinds « quantity »)
  // renaissaient NUS : ((s.h+s.l)+(s.h+s.l))/4 + close ACCEPTÉ (trou R73 au bord
  // double-pending), + s.close REJETÉ (sur-réjection) ; (2) le gate aveugle aux pending
  // laissait un MÉLANGE passer pour un actif pur : (high+low)+s.high → « BTC pur » (le tag
  // du dim écrasait le pending-chart), (s.h+s.l)+eth.close → « ETH pur » ; (3) tagsOk=false
  // chutait vers addClass qui ne connaît pas les quantities → warn SILENCIEUX au lieu du
  // rejet ± doctrinal. Fix : effTag (état-d'abord) au gate ET au tag + rejet FRANC miroir
  // addClass quand la paire affine est inter-actifs.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const S = 's = series("BTC-USD")';
  // (1) le finding : double-pending même actif
  assert.deepEqual(errsOf(`${S}\nplot ((s.high+s.low) + (s.high+s.low))/4 + s.close`), [], 'double-pending BTC + son actif : ACCEPTÉ (avant : sur-rejeté « price + price[BTC,USD] »)');
  assert.ok(errsOf(`${S}\nplot ((s.high+s.low) + (s.high+s.low))/4 + close`).length > 0, 'double-pending BTC + chart : REJETÉ (avant : le trou)');
  // isolation métamorphique (les formes ×/simple restaient correctes — témoins R73)
  assert.deepEqual(errsOf(`${S}\nplot (2*(s.high+s.low))/4 + s.close`), [], 'route × (2*(h+l))/4 : correcte (immune via affB.asset)');
  assert.deepEqual(errsOf(`${S}\nplot (s.high+s.low)/2 + s.close`), [], 'simple (h+l)/2 : le pin R73 tient');
  // (2) mélanges inter-actifs : REJET FRANC des deux directions, messages double-tag
  const mix1 = errsOf(`${S}\nplot ((high+low)+s.high)/3 + close`);
  assert.ok(mix1.length > 0, 'pending-CHART + dim-BTC : rejeté (avant : passait pour du BTC pur)');
  assert.ok(errsOf(`${S}\nplot ((high+low)+s.high)/3 + s.close`).length > 0, '… et + s.close rejette AUSSI (un mélange n\'est ni chart ni BTC)');
  const mix2 = compile(`${S}\ne = series("ETH-USD")\nplot ((s.high+s.low)+e.close)/3 + e.close`).errs.map((d) => d.message ?? String(d));
  assert.ok(mix2.length > 0 && /price\[BTC,USD\] \+ price\[ETH,USD\]/.test(mix2[0]), `pending-BTC + dim-ETH : rejeté au ±-INTERNE avec les DEUX tags véridiques — vu ${mix2[0] ?? 'rien'}`);
  // (3) témoins : même-actif et chart-pur inchangés
  assert.deepEqual(errsOf(`${S}\nplot ((s.high+s.low)+s.high)/3 + s.close`), [], 'pending-BTC + dim-BTC : compatible (merge, pas d\'écrasement)');
  assert.deepEqual(errsOf('plot ((high+low)+high)/3 + close'), [], 'chart pur : la route affine mono-actif intacte');
});

test('A9 R75-Z2 — le canal affine RIDE le delay et MEURT franc aux sites d\'effacement (join/α-kernel/élément/champ/with) : un pending taggé ne se fige jamais en quantity NU ; le producteur ±-lit porte le tag', () => {
  // AVANT [MED] : la classe R73/R74 rouvrait aux CONSOMMATEURS qui droppent le canal
  // `affine` — delay [n] filait kind+measAffine mais PAS affine (contraste [At] qui file
  // les deux), joinBranches/list/record ne gataient que le pending de MESURE, le with
  // n'avait AUCUN des deux gates, les α-kernels (sma/ema/cum) figaient ρ(α) nu — le tag
  // A9 d'un pending `(s.high+s.low)` se dissolvait en quantity NU et le mélange
  // inter-actifs passait : `(s.high+s.low)[1]/2 + close` ACCEPTÉ pendant que le jumeau
  // métamorphique `((s.high+s.low)/2)[1] + close` (même octets) fait ErrDim. Et le
  // producteur ±-post-addClass (:2718) construisait son affine SANS le tag du kind : la
  // re-dérivation de `((0−s.close)×2)/(−2)` renaissait price NU (trou R73 exact + la
  // sur-réjection jumelle du témoin same-asset). Fix : delay FILE affine (ride, miroir
  // [At]/mesures) ; pxPendingOf/errPxPending (jumeau prix de measPendingOf, restreint aux
  // affines TAGGÉS) gate joinBranches (if/ternaire/nz/??/scan/stateful/fold/match), List,
  // Record, With (les DEUX canaux — le gate mesure y manquait aussi) et l'admission α ;
  // l'affine ±-lit porte `k.asset`. Le pending CHART-implicite garde ses échappements
  // quantity+WARN (privilège R72) ; bind et plot restent non-dissolvants (l'Env porte le
  // Synth entier — `m = s.high+s.low` puis `plot m/2 + s.close` reste l'idiome légal).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? String(d));
  const S = 's = series("BTC-USD")';
  const SE = `${S}\ne = series("ETH-USD")`;
  // (1) le finding : delay — les 2 directions + le jumeau métamorphique
  assert.ok(errsOf(`${S}\nplot (s.high+s.low)[1]/2 + close`).length > 0, 'delay : pending BTC retardé /2 + chart REJETÉ (avant : le trou — mêmes octets que le jumeau, verdicts opposés)');
  assert.deepEqual(errsOf(`${S}\nplot (s.high+s.low)[1]/2 + s.close`), [], 'delay : + SON actif ACCEPTÉ (le ride re-dérive price[BTC,USD], compat)');
  assert.ok(errsOf(`${S}\nplot ((s.high+s.low)/2)[1] + close`).length > 0, 'jumeau norm-first : toujours rejeté (parité métamorphique rétablie)');
  assert.ok(errsOf(`${S}\nplot (s.high+s.low)[2][1]/2 + close`).length > 0, 'double-delay : le ride est transitif');
  // (2) les sites d'effacement meurent FRANC avec le message A9 (jamais un quantity nu)
  const frank = /combinaison affine NON normalisée \(Σλ = 2\) de points price\[BTC,USD\]/;
  assert.ok(frank.test(msgsOf(`${S}\nplot (close > open ? (s.high+s.low) : (s.high+s.low))/2 + close`)[0] ?? ''), 'ternaire : rejet franc au join (message tag véridique)');
  assert.ok(errsOf(`${SE}\nplot (close > open ? (s.high+s.low) : (e.high+e.low))/2 + close`).length > 0, 'ternaire inter-actifs : rejeté');
  assert.ok(errsOf(`${S}\nplot (close > open ? (s.high+s.low) : close)/2 + close`).length > 0, 'ternaire pending-vs-price : rejeté');
  assert.ok(errsOf(`${S}\nplot nz((s.high+s.low), 0)/2 + close`).length > 0, 'nz : rejeté (join rhs)');
  assert.ok(errsOf(`${S}\nplot scan(s.high+s.low, acc -> acc)/2 + close`).length > 0, 'scan seed : rejeté (délégation joinBranches)');
  assert.ok(errsOf(`${S}\nvariant Ph { ask | rev }\np = ask\nplot (match p { ask -> (s.high+s.low); rev -> (s.high+s.low) })/2 + close`).length > 0, 'match : rejeté (délégation joinBranches)');
  assert.ok(errsOf(`${S}\nplot [s.high+s.low][0]/2 + close`).length > 0, 'élément de liste : rejeté');
  assert.ok(errsOf(`${S}\nr = { m: s.high+s.low }\nplot close`).length > 0, 'champ de record : rejeté');
  assert.ok(errsOf(`${S}\nr = { m: high+low }\nr2 = r with { m: s.high+s.low }\nplot close`).length > 0, 'with : rejeté (la porte coercibilité q→q ne suffit plus)');
  assert.ok(errsOf('r = { m: high+low }\nr2 = r with { m: unit.tempC(20)+unit.tempC(30) }\nplot close').length > 0, 'with : le gate MESURE manquait aussi (trou préexistant payé)');
  for (const kern of ['sma(s.high+s.low, 3)', 'ema(s.high+s.low, 3)', 'cum(s.high+s.low)']) {
    assert.ok(errsOf(`${S}\nplot ${kern}/2 + close`).length > 0, `α-kernel ${kern.split('(')[0]} : admission refusée (ρ(α) figerait le tag)`);
  }
  // (3) le producteur ±-lit : re-dérivation JAMAIS nue (trou + sur-réjection jumelle payés)
  assert.ok(errsOf(`${S}\nplot ((0 - s.close) * 2)/(-2) + close`).length > 0, '±-lit : ((0−s.close)×2)/(−2) + chart rejeté (la re-dérivation restaure price[BTC,USD])');
  assert.deepEqual(errsOf(`${S}\nplot ((0 - s.close) * 2)/(-2) + s.close`), [], '±-lit : + son actif accepté (la sur-réjection jumelle est morte)');
  // (4) témoins bénins : chart-pur INTACT partout (privilège R72), bind-ride légal
  assert.deepEqual(errsOf('plot (high+low)[1]/2'), [], 'chart-pur delay : accepté (et gagne la précision price)');
  assert.deepEqual(errsOf('plot (close > open ? (high+low) : (high+low))/2'), [], 'chart-pur ternaire : accepté');
  assert.deepEqual(errsOf('r = { m: high+low }\nplot r.m/2'), [], 'chart-pur record : accepté (échappement quantity+WARN inchangé)');
  assert.deepEqual(errsOf('variant Ph { ask | rev }\np = ask\nplot (match p { ask -> (high+low); rev -> (high+low) })/2'), [], 'chart-pur match : accepté');
  assert.deepEqual(errsOf(`${S}\nm = s.high + s.low\nplot m/2 + s.close`), [], 'bind puis normalisation : l\'idiome reste légal (le bind ride, ne fige pas)');
  assert.deepEqual(errsOf(`${S}\nr = { m: (s.high+s.low)/2 }\nplot r.m + s.close`), [], 'normalisé AVANT figement : accepté (le remède du message)');
  // (5) le durcissement assumé : un pending CHART ridé jusqu\'au ± contre un actif taggé
  // tombe désormais sur la doctrine « absent ≠ taggé » (avant : quantity nu neutre, accepté)
  assert.ok(errsOf(`${S}\nplot (high+low)[1]/2 + s.close`).length > 0, 'chart-pending ridé + actif taggé : ErrDim absent≠taggé (durcissement doctrinal R74)');
});

test('A9 R76-Z2 — le bloc hors-arithmétique (%/cmp/logique) gate le pending PRIX taggé comme la mesure : `%` ne lave plus le tag', () => {
  // AVANT [MED] : le bloc `!['+','-','*','/']` (infer) n'appelait que measPendingOf — son
  // jumeau prix (R75) manquait à CE site. `%` est le seul op routé là qui SURVIT en
  // delta(quantity) : `((s.high+s.low) % 2) + close` lavait le tag BTC et acceptait le
  // mélange (2 directions chart/ETH), lowerait bout-en-bout ; le jumeau métamorphique
  // normalize-first `((s.high+s.low)/2 % 2) + close` rejette (mêmes octets d'intention,
  // verdicts opposés). Les cmp/and rejetaient déjà (porte dimension/signal) mais avec le
  // message « quantity » muet — ils gagnent le message franc tag-véridique en amont.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? String(d));
  const S = 's = series("BTC-USD")';
  const frank = /combinaison affine NON normalisée \(Σλ = 2\) de points price\[BTC,USD\]/;
  // le finding : les 2 directions + le lavage au sink
  assert.ok(frank.test(msgsOf(`${S}\nplot ((s.high+s.low) % 2) + close`)[0] ?? ''), '%-first + chart : REJETÉ franc (avant : le trou — lavé en quantity nu, mélange accepté)');
  assert.ok(errsOf(`${S}\ne = series("ETH-USD")\nplot ((s.high+s.low) % 2) + e.close`).length > 0, '%-first + ETH : rejeté (2e direction)');
  assert.ok(frank.test(msgsOf(`${S}\nplot (s.high+s.low) % 2`)[0] ?? ''), '% seul : le pending taggé ne se lave plus silencieusement au sink');
  // le jumeau métamorphique : normalize-first reste le remède
  assert.ok(errsOf(`${S}\nplot ((s.high+s.low)/2 % 2) + close`).length > 0, 'norm-first + chart : ErrDim (delta BTC vs chart — parité rétablie)');
  assert.deepEqual(errsOf(`${S}\nplot ((s.high+s.low)/2 % 2) + s.close`), [], 'norm-first + son actif : ACCEPTÉ (le remède du message)');
  // les cmp gagnent le message franc (avant : « quantity » muet)
  assert.ok(frank.test(msgsOf(`${S}\nplot (s.high+s.low) > close ? 1 : 0`)[0] ?? ''), 'cmp sur pending taggé : message franc tag-véridique en amont');
  // témoins : chart-nu inchangé (privilège R72), jumeau mesure inchangé
  assert.deepEqual(errsOf('plot (high+low) % 2'), [], 'chart-nu % : accepté (échappement quantity préservé)');
  assert.ok(errsOf('plot (unit.tempC(20)+unit.tempC(30)) % 2').length > 0, 'jumeau MESURE : rejetait déjà (le miroir que le prix rejoint)');
});

test('A9 R76-Z2b (pro-actif) — checkAgainst : le pending prix taggé reçoit le message pending précis (parité mesure au même site)', () => {
  // Le DERNIER site measPendingOf sans jumeau (audit de symétrie post-R76). Pas un lavage
  // (leq rejetait déjà) — une asymétrie de MESSAGE : la mesure pending en alert/when dit
  // « combinaison affine NON normalisée », le prix taggé disait « attend un signal — reçu
  // quantity » (tag invisible, classe R10-Z2 « nommer le VRAI motif »).
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? String(d));
  const S = 's = series("BTC-USD")';
  assert.ok(/combinaison affine NON normalisée \(Σλ = 2\) de points price\[BTC,USD\]/.test(msgsOf(`${S}\nalert (s.high+s.low)`)[0] ?? ''), 'prix taggé en alert : message pending tag-véridique (avant : « attend un signal — reçu quantity »)');
  assert.ok(/combinaison affine de mesure NON normalisée/.test(msgsOf('alert (unit.tempC(20)+unit.tempC(30))')[0] ?? ''), 'mesure au même site : message pending (le miroir rejoint)');
  assert.ok(/attend un signal/.test(msgsOf(`${S}\nalert ((s.high+s.low)/2)`)[0] ?? ''), 'normalisé (price, pas pending) : le message signal générique reste le bon');
});

test('A9 R77-Z2 — les figements NON-littéraux gatent les deux canaux : ctor-payload, slots any (toFloat/fill/push/seeds/is_na/norm/str), rets de lambda, couture joinInto des containers', () => {
  // AVANT [HIGH] : « un pending n'entre dans AUCUNE famille » (A14 §4) ne vivait qu'à
  // l'admission α — les slots {p:'any'}, les RETS de lambda, la charge de constructeur et
  // TOUTES les composantes Map/Set (clé/valeur/défaut/lambda-ret) figeaient un pending
  // (mesure OU prix taggé) en silence : V.C(s.high+s.low) → match → + e.close compilait
  // 4-voies pendant que la forme directe fait ErrDim ; vec.fill/push, Map.insert, Set.add,
  // toFloat, [..].map(x -> pending), fold/loop-seed, sortBy-clé — pareil (scope proof : le
  // price[BTC,USD] PLAIN survit — kind-channel — seul le pending-state lavait). Fix aux 4
  // coutures : lambdaArg-ret, case 'any', ctorCall, joinInto (dispatch S2 entier) ; le
  // Map/Set.fold délègue à joinBranches (gaté R75) ; le mini-dispatch présentation reste
  // doctrine plot (affiché, jamais recombiné).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? String(d));
  const S = 's = series("BTC-USD")';
  const SE = `${S}\ne = series("ETH-USD")`;
  const PX = '(s.high + s.low)';
  const MX = '(unit.tempC(20) + unit.tempC(30))';
  const frank = /combinaison affine NON normalisée \(Σλ = 2\) de points price\[BTC,USD\]/;
  const frankM = /combinaison affine de mesure NON normalisée/;
  // (1) ctor payload — les 2 canaux (le repro du finding : laundered + ETH)
  assert.ok(frank.test(msgsOf(`${SE}\nvariant V { C(quantity) }\nplot match V.C(${PX}) { C(x) -> x } + e.close`)[0] ?? ''), 'ctor payload px : rejet franc (avant : lavé, + ETH accepté 4-voies)');
  assert.ok(frankM.test(msgsOf(`variant V { C(quantity) }\nplot match V.C(${MX}) { C(x) -> x }`)[0] ?? ''), 'ctor payload mesure : le canal mesure fuyait AUSSI');
  // (2) slots any — recirculation ET dissolution (durcissement uniforme doctrinal)
  for (const [nm, src] of [
    ['vec.fill', `${SE}\nplot vec.fill(3, ${PX})[0] + e.close`],
    ['vec.push', `${SE}\nplot [high+low].push(${PX})[1] + e.close`],
    ['toFloat', `${SE}\nplot toFloat(${PX}) + e.close`],
    ['fold-seed', `${SE}\nplot [1,2].fold(${PX}, (acc, x) -> acc) + e.close`],
    ['loop-seed', `${SE}\nplot loop(3, ${PX}, a -> a) + e.close`],
    ['is_na', `${S}\nplot is_na(${PX}) ? 1 : 0`],
    ['norm', `${S}\nplot norm(${PX})`],
  ]) assert.ok(errsOf(src).length > 0, `slot any ${nm} : pending taggé rejeté`);
  // (3) rets de lambda (map-el, sortBy-clé)
  assert.ok(frank.test(msgsOf(`${SE}\nplot [1,2].map(x -> ${PX})[0] + e.close`)[0] ?? ''), 'map ret-lambda : rejeté');
  assert.ok(errsOf(`${S}\nplot [close, open].sortBy(x -> ${PX})[0]`).length > 0, 'sortBy clé-lambda : rejetée (doctrine cmp)');
  // (4) couture joinInto — Map/Set toutes composantes
  assert.ok(frank.test(msgsOf(`${SE}\nplot Map.empty(3).insert(1, ${PX}).get(1) + e.close`)[0] ?? ''), 'Map.insert valeur : rejetée');
  assert.ok(errsOf(`${S}\nplot Map.empty(3).insert(${PX}, 1).has(${PX}) ? 1 : 0`).length > 0, 'Map.insert clé : rejetée');
  assert.ok(errsOf(`${S}\nplot Set.empty(3).add(${PX}).has(${PX}) ? 1 : 0`).length > 0, 'Set.add clé : rejetée');
  assert.ok(errsOf(`${SE}\nplot Map.empty(3).insert(1, close).getOr(2, ${PX}) + e.close`).length > 0, 'Map.getOr défaut : rejeté');
  assert.ok(errsOf(`${SE}\nplot Map.empty(3).insert(1, close).update(1, x -> ${PX}).get(1) + e.close`).length > 0, 'Map.update lambda-ret : rejeté');
  assert.ok(errsOf(`${SE}\nplot Map.empty(3).insert(1, close).fold(${PX}, (acc, x) -> acc) + e.close`).length > 0, 'Map.fold seed : rejeté (via joinBranches R75)');
  // (5) témoins : chart-nu partout VERT (privilège R72), normalisé = le remède
  assert.deepEqual(errsOf('plot vec.fill(3, high+low)[0]'), [], 'fill chart-nu : accepté');
  assert.deepEqual(errsOf('variant V { C(quantity) }\nplot match V.C(high+low) { C(x) -> x }'), [], 'ctor chart-nu : accepté');
  assert.deepEqual(errsOf('plot is_na(high+low) ? 1 : 0'), [], 'is_na chart-nu : accepté');
  assert.deepEqual(errsOf('plot Map.empty(3).insert(1, high+low).get(1)'), [], 'Map chart-nu : accepté');
  assert.deepEqual(errsOf(`${S}\nplot vec.fill(3, (s.high+s.low)/2)[0] + s.close`), [], 'fill normalisé taggé : accepté (le remède)');
  assert.deepEqual(errsOf(`${S}\nplot toFloat((s.high+s.low)/2) + 1`), [], 'toFloat normalisé : accepté');
  // (6) scope proof gravé : le tag PLAIN vivait déjà dans le kind (jamais le trou)
  assert.ok(/ACTIFS\/DEVISES/.test(msgsOf(`${SE}\nplot vec.fill(3, s.close)[0] + e.close`)[0] ?? ''), 'plain taggé via fill : le kind-channel gatait déjà (scope proof)');
});

test('A9 R78-Z2 — les QUEUES arithmétiques gatent le pending prix taggé : × / ÷ non-lit (osc/série/pending/réciproque) et ± non-affine ne dissolvent plus le tag', () => {
  // AVANT [MED] : le λ-scaling prix (×/÷) ne s'applique qu'aux positions LIT-cv, et la
  // route [Affine] du ± qu'aux paires affines — tout le reste retombait vers
  // mulClass/divClass/addClass en kinds-only, affine=null : le tag de l'état se
  // dissolvait. `(s.high+s.low)*rsi + (e.high+e.low)*rsi` compilait 4-voies
  // (requiredAssets les DEUX séries) pendant que l'épellation point `s.close*rsi +
  // e.close*rsi` fait ErrDim et que le jumeau normalisé `((s.h+s.l)/2)*rsi + …` rejette.
  // Le guard MESURE existait aux deux queues (l'asymétrie exacte de la classe) — la
  // doctrine R76b « routes affine propres du prix » ne couvrait que les positions
  // NORMALISANTES. Fix : jumeau pxPendingOf aux 2 queues, APRÈS la route/les poses lit
  // (le durci ne mord que si l'état meurt — ×2/÷2 et les paires affines rident toujours).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? String(d));
  const S = 's = series("BTC-USD")';
  const SE = `${S}\ne = series("ETH-USD")`;
  const frank = /combinaison affine NON normalisée \(Σλ = 2\) de points price\[BTC,USD\]/;
  // le finding : ×osc, les 2 directions du verdict
  assert.ok(frank.test(msgsOf(`${SE}\nplot (s.high+s.low)*rsi(close,2) + (e.high+e.low)*rsi(close,2)`)[0] ?? ''), '×osc : le mix inter-actifs lavé est mort (rejet franc au premier ×)');
  assert.ok(errsOf(`${SE}\nplot ((s.high+s.low)/2)*rsi(close,2) + ((e.high+e.low)/2)*rsi(close,2)`).length > 0, 'jumeau normalisé : rejette toujours (parité métamorphique — kind-channel)');
  // les frères de queue : ± non-affine, réciproque, ×volume, ×pending, ÷série, ±lit
  assert.ok(frank.test(msgsOf(`${S}\nplot (s.high+s.low) - rsi(close,2)`)[0] ?? ''), '± non-affine : rejeté franc');
  assert.ok(frank.test(msgsOf(`${SE}\nplot 1/(s.high+s.low) + 1/(e.high+e.low)`)[0] ?? ''), 'réciproque 1/pending : rejetée (le dénominateur non-lit ne pose jamais d\'affine)');
  assert.ok(errsOf(`${S}\nplot (s.high+s.low) * volume`).length > 0, '×volume : rejeté');
  assert.ok(errsOf(`${S}\nplot (s.high+s.low) * (s.high+s.low)`).length > 0, '×pending : rejeté');
  assert.ok(errsOf(`${S}\nplot (s.high+s.low) / close`).length > 0, '÷série : rejeté (diviser par un point n\'est pas une normalisation λ)');
  assert.ok(errsOf(`${SE}\nplot ((s.high+s.low) + 10)/2 + e.close`).length > 0, 'pending+lit à la queue ± : rejeté (lavait le tag avant le ÷2)');
  // témoins : les positions NORMALISANTES rident toujours (aucune sur-réjection)
  assert.deepEqual(errsOf(`${S}\nplot ((s.high+s.low)*2)/4 + s.close`), [], 'lit-scaling ×2 : ride (le gate ne mord que si l\'état meurt)');
  assert.deepEqual(errsOf(`${S}\nplot (2*(s.high+s.low))/4 + s.close`), [], 'lit-scaling 2× (ordre inverse) : ride');
  assert.deepEqual(errsOf(`${S}\nplot (s.high+s.low)/2 + s.close`), [], '÷2 re-dérive price[BTC,USD] : le pin R73 tient');
  assert.deepEqual(errsOf(`${S}\nplot ((s.high+s.low)*0) + s.close - s.close`), [], '×0 → delta taggé : la re-dérivation lam=0 ride');
  // privilège R72 : chart-nu jamais touché
  assert.deepEqual(errsOf('plot (high+low)*rsi(close,2)'), [], 'chart-nu ×osc : accepté');
  assert.deepEqual(errsOf('plot 1/(high+low)'), [], 'chart-nu réciproque : accepté');
  // miroir mesure : déjà dur aux 2 queues (l'asymétrie que ce fix résout)
  assert.ok(/combinaison affine de mesure NON normalisée/.test(msgsOf('plot (unit.tempC(20)+unit.tempC(30))*rsi(close,2)')[0] ?? ''), 'mesure ×osc : le miroir que le prix rejoint');
});

test('A9 R79-Z2 — le slot ordIdx (index de vec.setAt/update) rejoint le miroir READ intégral : pendings (2 canaux) nommés, scalaires dimensionnés « ordinal (num) », parité read/write', () => {
  // AVANT [MED] : la DERNIÈRE sortie kinds-only de l'invariant R78 — le slot ordIdx ne
  // gatait que isDecKind (R26-Z6 « miroir de la sœur READ » : incomplet) : un pending
  // (prix taggé OU mesure) ET tout scalaire dimensionné (price/quantity nus) passaient
  // 0-diagnostic RUNNABLE à l'INDEX d'écriture pendant que le READ v[i] rejette tout
  // non-num (leq NUM). Le même builtin divergeait sur ses deux slots (value gaté R77,
  // index ouvert). Fix : miroir intégral — pendings d'abord (pattern α, messages canal-
  // précis), clause dec R26 inchangée, puis le prédicat leq-NUM EXACT du READ.
  // ATTRIBUTION : ne flippe QUE des wrong-accepts 0-diagnostic (ill-typés) — les sceaux
  // Z3/Z6 tiennent (gate verte, témoins num/signal/dec inchangés ; précédents R23/R36).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? String(d));
  const S = 's = series("BTC-USD")';
  // le finding : pendings aux 2 slots ordIdx, messages canal-précis
  assert.ok(/combinaison affine NON normalisée \(Σλ = 2\) de points price\[BTC,USD\]/.test(msgsOf(`${S}\nplot vec.setAt(window(close,3), s.high+s.low, 0)[1]`)[0] ?? ''), 'setAt index pending taggé : rejet franc nommé (avant : 0-diagnostic, tournait)');
  assert.ok(errsOf(`${S}\nplot vec.update(window(close,3), s.high+s.low, x -> x)[1]`).length > 0, 'update index pending taggé : rejeté');
  assert.ok(/combinaison affine de mesure NON normalisée/.test(msgsOf('plot vec.setAt(window(close,3), unit.tempC(20)+unit.tempC(30), 0)[1]')[0] ?? ''), 'setAt index pending mesure : le canal mesure fuyait aussi');
  // le miroir intégral : scalaires dimensionnés = le message ordinal EXACT du READ
  assert.ok(/l’indice d’un vec est ordinal \(num\) — reçu price/.test(msgsOf('plot vec.setAt(window(close,3), close, 0)[1]')[0] ?? ''), 'setAt index price nu : « ordinal (num) — reçu price » (miroir du READ)');
  assert.ok(/reçu quantity/.test(msgsOf('plot vec.setAt(window(close,3), high+low, 0)[1]')[0] ?? ''), 'setAt index quantity chart-nu : rejeté ordinal');
  // parité read/write : mêmes verdicts sur les mêmes kinds
  assert.ok(errsOf(`${S}\nplot window(close,3)[s.high+s.low]`).length > 0, 'READ index pending : rejetait déjà (la référence du miroir)');
  assert.deepEqual(errsOf('plot vec.setAt(window(close,3), 1, 0)[1]'), [], 'index num : légal (témoin)');
  assert.deepEqual(errsOf('plot vec.setAt(window(close,3), close > open ? 1 : 0, 0)[1]'), [], 'index signal : accepté au WRITE comme au READ (même prédicat leq — parité)');
  assert.deepEqual(errsOf('plot window(close,3)[close > open ? 1 : 0]'), [], 'index signal au READ : la parité dans l\'autre sens');
  assert.ok(/un décimal n’est pas un indice/.test(msgsOf('plot vec.setAt(window(close,3), 1.5d, 0)[1]')[0] ?? ''), 'clause dec R26 : inchangée (son message spécifique)');
});

test('A9 R82-Z2 — les sites de RIDE pinnés individuellement : unaire − et [At] portent l\'état affine taggé (mutant-prouvé)', () => {
  // TROU DE HARNAIS [LOW] (tir de sceau R82, classe R59/R67) : le code était CORRECT mais
  // le mutant `affine: null` à l'unaire − (:2072) survivait aux 278 tests de la gate — un
  // pending taggé négié se re-dérivait NU sous mutant ((-(s.h+s.l))/(-2) + close flip
  // REJECT→ACCEPT, lavage 4-voies). Balayage pilote des sites de ride : [At] avait le MÊME
  // trou (mutant drop-affine survivant, at-pending-mix flippait) ; les poses source (:1988)
  // et Member champ-pt (:2141) sont ÉQUIVALENTES (0 diff sur la batterie — affineOf
  // resynthétise du kind avec l'asset : ceintures de la synthèse, classe M-AMERGE R71).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const S = 's = series("BTC-USD")';
  // unaire − : le pending négié ride (lam négué, asset gardé) — les 2 directions
  assert.ok(errsOf(`${S}\nplot (-(s.high+s.low))/(-2) + close`).length > 0, 'unaire − : (-(pending BTC))/(-2) + chart REJETÉ (tue M-NEG — sous mutant : lavage accepté)');
  assert.deepEqual(errsOf(`${S}\nplot (-(s.high+s.low))/(-2) + s.close`), [], 'unaire − : + son actif ACCEPTÉ (la re-dérivation restaure price[BTC,USD])');
  assert.ok(errsOf(`${S}\nplot (-(s.high+s.low))/2 + close`).length > 0, 'unaire − : /2 (Σλ=−1) reste pending puis meurt au ± (2e forme du repro)');
  // [At] : le pending clocké ride — les 2 directions
  assert.ok(errsOf(`${S}\nplot ((s.high+s.low)@"1h")/2 + close@"1h"`).length > 0, '[At] : pending BTC @1h /2 + chart REJETÉ (tue M-AT — sous mutant : quantity nu lavé)');
  assert.deepEqual(errsOf(`${S}\nplot ((s.high+s.low)@"1h")/2 + s.close@"1h"`), [], '[At] : + son actif ACCEPTÉ');
});

test('A9 R83-Z2 — le restore λ=0 (delta) porte le tag dans le KIND pour le consommateur × : les 2 sites pinnés (route ± et re-dérivation ×÷)', () => {
  // TROU DE HARNAIS [LOW] (classe R82 : code correct, pin manquant — le motif R79 « un slot
  // gaté, son frère ouvert ») : la re-dérivation λ=1 est pinnée mais son JUMEAU λ=0 (restore
  // d'un delta level) ne l'était pas — le tag du kind restauré n'est lu QUE par `×`
  // (mulClass, kind-only ; ± lit l'effTag état-d'abord, déjà pinné) et AUCUN test
  // n'exerçait ×-sur-delta-taggé : les mutants kind-strip des 2 sites survivaient la gate
  // COMPLÈTE (fuzz différentiel : 114+79 flips dont 73+47 wrong-accepts).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? String(d));
  const S = 's = series("BTC-USD")';
  // site route ± (λ=0 : delta d'une paire affine) — l'idiome spread commun
  assert.ok(/level\[BTC,USD\] \* price/.test(msgsOf(`${S}\nplot (s.high - s.low) * close`)[0] ?? ''), 'spread BTC × chart : REJETÉ avec le tag véridique (tue M-DELTA0-KIND — sous mutant : wrong-accept)');
  assert.deepEqual(errsOf(`${S}\nplot (s.high - s.low) * s.close`), [], 'spread BTC × son actif : ACCEPTÉ (la sur-réjection du mutant est le 2e témoin)');
  // site re-dérivation ×÷ (λ=0 par ×0)
  assert.ok(/level\[BTC,USD\] \* price/.test(msgsOf(`${S}\nplot ((2*s.high)*0) * close`)[0] ?? ''), 'pending×0 (delta re-dérivé) × chart : REJETÉ (tue M-REDERIVE0-KIND)');
  assert.deepEqual(errsOf(`${S}\nplot ((2*s.high)*0) * s.close`), [], 'pending×0 × son actif : ACCEPTÉ');
});

test('A9 R84-Z2 — les sites de PRODUCTION de tag pinnés : λ=1 restore ± (kind ET affine), carriesQ (P≠0), pv base-drop — acceptations légales gravées', () => {
  // TROU DE HARNAIS [LOW] ×3 sites/4 facettes (classe R82/R83, banc exhaustif 48 mutants) :
  // les gates de CONSOMMATION pxPending sont scellés, mais 3 clauses de PRODUCTION
  // load-bearing n'avaient aucun pin — leurs mutants SUR-REJETTENT des programmes légaux
  // et survivaient à TOUTE la suite : (1) le restore λ=1 du ± (point+delta → point) doit
  // porter le tag sur le KIND (lu par cmpOrd/×) ET sur l'AFFINE (seul porteur à travers un
  // scale dénormalisant ×2÷2) ; (2) carriesQ=P≠0 : un résultat P=0 (volume) ne porte
  // JAMAIS de quote (sinon volume gagne USD/EUR et le same-base cross-quote sur-rejette) ;
  // (3) pv droppe sa BASE par design (money-flows same-quote comparables cross-base).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const S = 's = series("BTC-USD")';
  // (1) λ=1 : les 2 canaux — same-asset cmp accepté (mutant kind-strip OU affine-strip → ErrDim)
  assert.deepEqual(errsOf(`${S}\nmark (s.close + (s.high - s.low)) > s.open "x"\nplot close`), [], 'point+delta BTC vs open BTC : ACCEPTÉ (tue M-2716-KIND — sous mutant : « price vs price[BTC,¤] » sur-rejet)');
  assert.deepEqual(errsOf(`${S}\nmark ((s.close + (s.high - s.low)) * 2 / 2) > s.open "x"\nplot close`), [], 'round-trip ×2÷2 (kind→quantity, l\'affine seul porteur) : ACCEPTÉ (tue M-2716-AFFINE)');
  assert.ok(errsOf(`${S}\ne = series("ETH-USD")\nmark (s.close + (s.high - s.low)) > e.open "x"\nplot close`).length > 0, 'frontière : le même point re-dérivé vs un AUTRE actif rejette (le tag est bien là)');
  // (2) carriesQ : volume (P=0) sans quote — same-base cross-quote légal
  assert.deepEqual(errsOf('a = series("BTC-USD")\nb = series("BTC-EUR")\nplot ((a.close*a.volume)/a.close) + ((b.close*b.volume)/b.close)'), [], 'volume[BTC]+volume[BTC] via USD/EUR : ACCEPTÉ (tue M-CARRIESQ — sous mutant : quote fantôme sur P=0)');
  assert.ok(errsOf('a = series("BTC-USD")\ne = series("ETH-USD")\nplot ((a.close*a.volume)/a.close) + ((e.close*e.volume)/e.close)').length > 0, 'frontière : volume[BTC]+volume[ETH] rejette (bases ≠)');
  // (3) pv : base droppée — money-flows same-quote cross-base comparables
  assert.deepEqual(errsOf('a = series("BTC-USD")\ne = series("ETH-USD")\nplot (a.close*a.volume) + (e.close*e.volume)'), [], 'pv[USD]+pv[USD] cross-base : ACCEPTÉ (tue M-PVBASE — le money-flow est base-agnostique par design)');
  assert.ok(errsOf('a = series("BTC-USD")\nb = series("BTC-EUR")\nplot (a.close*a.volume) + (b.close*b.volume)').length > 0, 'frontière : pv[USD]+pv[EUR] rejette (quotes ≠)');
});

test('A9 R85-Z2 (supersédé OQ-AC1/R123) — le réciproque V⁻¹ TAGGÉ gate à la SOURCE (l\'ancien tag-swap est mort)', () => {
  // HISTORIQUE : R85 pinnait le MÉCANISME tag-inversé de recipDim sur l'axe P=0 (1/volume
  // portait {⊤base, quote:BTC} et ce tag rejetait le cross-actifs ; même-base acceptait).
  // RULING OQ-AC1 appliqué R123 : AUCUNE arête lit÷D-taggé — le réciproque d'un volume TAGGÉ
  // gate à la source pour TOUTES les formes (cross, même-base, même-clé) ; le rejet
  // cross-actifs que R85 protégeait est STRICTEMENT renforcé (ErrDim ne compose pas).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? '').join(' | ');
  assert.ok(errsOf('a = series("BTC-USD")\ne = series("ETH-USD")\nplot 1/a.volume - 1/e.volume').includes('ErrDim'), '1/vol BTC − 1/vol ETH : gate (renforcé — à la source)');
  assert.ok(errsOf('a = series("BTC-USD")\nb = series("BTC-EUR")\nplot 1/a.volume - 1/b.volume').includes('ErrDim'), '1/vol BTC-USD − 1/vol BTC-EUR : gate (règle absente)');
  assert.ok(errsOf('a = series("BTC-USD")\nplot 1/a.volume - 1/a.volume').includes('ErrDim'), '1/vol même clé : gate (le tag suffit)');
  assert.match(msgsOf('a = series("BTC-USD")\nplot 1/a.volume'), /RÉCIPROQUE/, 'message véridique (pas un faux « ACTIFS distincts »)');
  // l'axe P=0 IMPLICITE reste permissif : V⁻¹ nu se forme toujours (recipDim non-taggé)
  assert.deepEqual(errsOf('plot 1/volume - 1/volume'), [], '1/volume implicite (non taggé) : accepté');
});

test('A9 R86-Z2 (banc mécanique) — leafEq distingue point/delta (le pt-flag gate cmpOrd/cmpEq) : le dernier survivant du banc de mutation exhaustif', () => {
  // BANC DE MUTATION MÉCANIQUE (passe pilote, dérivé du CODE non d'une liste) : 287 mutants
  // générés depuis les lignes de kinds.ts+infer.ts portant asset/affine/base/quote (grep) ×
  // un jeu de règles fixe (drop-&&, flip-comparateur, swap base/quote, asset→undefined,
  // swap-ternaire, strip-spread) → 210 tués par asset.test, 3 tsc-gardés (drop du garde de
  // TYPE `b.k === 'dim'` : tsc rejette, non-variante), 73 ÉQUIVALENTS (0 flip / 1454
  // programmes taggés ciblés ÷×/fx/pv/recip), 1 VRAI TROU = celui-ci. leafEq (l'égalité de
  // kind, R13-Z2 « leafEq exhaustif ») comparait dim+repr+trepr+tag mais le mutant droppant
  // `a.pt === bb.pt` (le flag POINT vs DELTA de l'affine bit) PASSE tsc et flippe 16
  // verdicts : point==delta ⇒ cmpOrd/cmpEq ACCEPTENT un ordre INDÉFINI (price vs level). Le
  // pt-flag était load-bearing dans leafEq mais aucun test ne l'exerçait via une comparaison.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? String(d));
  // le trou : point vs delta (même dim, pt différent) — cmpOrd ET cmpEq rejettent
  assert.ok(/entre price et level/.test(msgsOf('plot high > (high - low) ? 1 : 0')[0] ?? ''), 'cmpOrd point>delta : REJETÉ « price vs level » (tue le mutant pt-flag)');
  assert.ok(/entre price et level/.test(msgsOf('plot high == (high - low) ? 1 : 0')[0] ?? ''), 'cmpEq point==delta : REJETÉ (le pt-flag gate les DEUX)');
  // la variante taggée : le pt-flag ET le tag coexistent dans leafEq
  assert.ok(errsOf('a = series("BTC-USD")\nplot a.high > (a.high - a.low) ? 1 : 0').length > 0, 'point[BTC]>delta[BTC] : rejeté (pt d\'abord, même si le tag concorde)');
  // témoins légaux : même pt = comparable (aucune sur-réjection)
  assert.deepEqual(errsOf('plot high > low ? 1 : 0'), [], 'point>point : accepté (témoin)');
  assert.deepEqual(errsOf('plot (high-low) > (close-open) ? 1 : 0'), [], 'delta>delta : accepté (témoin)');
});

test('A9 R88-Z2 (couture A11 décimal × A9 asset) — cross-rate décimal accepté comme le f64 ; non-sens diagnostiqué à la SOURCE (str ne blanchit plus le ⊤)', () => {
  // FINDING [MED] (classe NEUVE, couture A11×A9 — hors de portée du banc mono-canal R86 et
  // des angles R87) : `decimal.div(toDecimal(BTC), toDecimal(ETH))` rendait ⊤ (SUR-réjection)
  // là où le f64 `BTC/ETH` donne un `ratio` béni. Cause : dimResult garde `dim0·decimal`
  // (R24-Z6, pour le repr) au lieu de RATIO ⇒ tagDimResult tombait dans les checks STRICTS
  // dimensionnés, et le court-circuit sans-dim était APRÈS eux. Fix (kinds.ts) : un résultat
  // FULLY sans-dim suit la doctrine PERMISSIVE du ratio (implicite→permissif ; base ET quote
  // concrètement ≠ → non-sens ; sinon cross-rate accepté). Volet 2 : le ⊤ (non-sens légitime)
  // était BLANCHI par str() (classe R39/R40-Z6) car `decimal.div` builtin rendait son ⊤
  // SILENCIEUX (le `/` binaire le diagnostique au site :3010) → gate decFold miroir.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const D = (a, b) => `decimal.div(toDecimal(series("${a}").close, 2), toDecimal(series("${b}").close, 2), 2)`;
  // (1) cross-rate décimal ACCEPTÉ, comme le f64 — les 4 formes permissives
  assert.deepEqual(errsOf(`plot ${D('BTC-USD', 'ETH-USD')}`), [], 'diff-base BTC/ETH (cross-rate) : accepté (avant : ⊤ sur-rejeté)');
  assert.deepEqual(errsOf(`plot ${D('BTC-USD', 'BTC-EUR')}`), [], 'same-base diff-quote (fx USD/EUR) : accepté');
  assert.deepEqual(errsOf('plot decimal.div(toDecimal(series("BTC-USD").close, 2), toDecimal(close, 2), 2)'), [], 'vs chart implicite : accepté (permissif comme le ÷ f64)');
  assert.deepEqual(errsOf(`plot ${D('BTC-USD', 'BTC-USD')}`), [], 'même actif : accepté (témoin, inchangé)');
  // (2) le non-sens both-diff REJETÉ — et À LA SOURCE (pas seulement au plot)
  assert.ok(errsOf(`plot ${D('BTC-USD', 'ETH-EUR')}`).includes('ErrDim'), 'both-diff BTC-USD/ETH-EUR : non-sens rejeté ErrDim (base ET quote ≠)');
  // (3) LE BLANCHIMENT FERMÉ : str() ne peut plus laver le ⊤ (diagnostiqué à decimal.div)
  assert.ok(errsOf(`x = str(${D('BTC-USD', 'ETH-EUR')})\nplot close`).length > 0, 'str(non-sens décimal) : REJETÉ (avant : ⊤ blanchi, 0 diagnostic runnable)');
  assert.deepEqual(errsOf(`x = str(${D('BTC-USD', 'ETH-USD')})\nplot close`), [], 'str(cross-rate légal) : accepté (plus de ⊤ à blanchir)');
  // (4) parité f64 : le both-diff f64 rejette pareil (le décimal le REJOINT, ne diverge pas)
  assert.ok(errsOf('plot series("BTC-USD").close / series("ETH-EUR").close == 0 ? 1 : 0').includes('ErrDim'), 'f64 both-diff : rejeté (parité de verdict décimal↔f64)');
});

test('A9 R89-Z2 (ruling owner) — min/max/clamp gatent l\'ACTIF comme cmpOrd : la famille d\'ordre ne compare jamais deux devises en silence', () => {
  // FINDING [MED] (ruling owner, prémisse R70 tranchée) : math.min/max/clamp ACCEPTAIENT le
  // cross-actif en ÉLARGISSANT le tag par join (price[⊤base,…]) là où >/==/± rejettent. Or
  // min = a<b?a:b EFFECTUE la comparaison d'ordre : min(BTC-USD=60000, FOO-JPY=100000)=60000
  // renvoie le PLUS GROS EN VALEUR (100000 JPY ≈ 660 USD < 60000 USD) — mauvais élément,
  // silencieux. Le canal MESURE gatait déjà (min(m,km)→ErrDim) ; le canal asset n'avait pas
  // sa jambe. Fix : assetOrderMismatch réutilise isAssetMismatch (LE prédicat de cmpOrd) sur
  // les α-slots de {min,max,clamp} ⇒ parité au bit près. emadaptive (2e α=coefficient) et
  // correl (osc) exclus. Décision owner = « gater comme cmpOrd » (tout actif ≠ rejette).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const S = 'a=series("BTC-USD")\nb=series("ETH-EUR")\nc=series("ETH-USD")\nd=series("BTC-EUR")';
  // (1) PARITÉ min/max/clamp ↔ cmpOrd : tout actif ≠ REJETTE (base, quote, both, chart-vs-taggé)
  for (const [nm, f] of [['min', 'math.min(a.close, X)'], ['max', 'math.max(a.close, X)'], ['clamp', 'clamp(a.close, X, X)']]) {
    assert.ok(errsOf(`${S}\nplot ${f.replaceAll('X', 'c.close')}`).includes('ErrDim'), `${nm} diff-base same-quote (BTC-USD vs ETH-USD) : rejeté comme cmpOrd`);
    assert.ok(errsOf(`${S}\nplot ${f.replaceAll('X', 'd.close')}`).includes('ErrDim'), `${nm} diff-quote (BTC-USD vs BTC-EUR) : rejeté`);
    assert.ok(errsOf(`${S}\nplot ${f.replaceAll('X', 'b.close')}`).includes('ErrDim'), `${nm} both-diff (BTC-USD vs ETH-EUR) : rejeté (le bug FOO-JPY)`);
    assert.ok(errsOf(`plot ${f.replaceAll('a.close', 'close').replaceAll('X', 'series("BTC-USD").close')}`).length > 0, `${nm} chart-vs-taggé : rejeté (absent ≠ taggé, comme cmpOrd)`);
  }
  // (2) volume aussi (pas que price)
  assert.ok(errsOf(`${S}\nplot math.min(a.volume, c.volume)`).includes('ErrDim'), 'min volume cross-base : rejeté');
  // (3) ACCEPTÉS : same-asset, chart-chart, lit-vs-taggé — aucune sur-réjection
  assert.deepEqual(errsOf(`${S}\nplot math.min(a.close, a.open)`), [], 'min same-asset BTC : accepté');
  assert.deepEqual(errsOf(`${S}\nplot math.max(a.high, a.low)`), [], 'max same-asset : accepté');
  assert.deepEqual(errsOf('plot math.min(close, open)'), [], 'min chart+chart : accepté');
  assert.deepEqual(errsOf(`${S}\nplot math.min(a.close, 5)`), [], 'min taggé+lit : accepté (lit adopte)');
  assert.deepEqual(errsOf(`${S}\nplot clamp(a.close, a.low, a.high)`), [], 'clamp same-asset : accepté');
  assert.deepEqual(errsOf('plot clamp(close, low, high)'), [], 'clamp all-chart : accepté');
  assert.deepEqual(errsOf(`${S}\nplot clamp(5, a.low, a.high)`), [], 'clamp lit-value + bornes même-actif : accepté');
  assert.ok(errsOf(`${S}\nplot clamp(5, a.low, b.high)`).includes('ErrDim'), 'clamp lit-value + bornes cross-actif : rejeté (bornes incompatibles)');
  // (4) NON-RÉGRESSION des frères multi-α NON-ordre : emadaptive (coeff) & correl (osc) intacts
  assert.deepEqual(errsOf('a=series("BTC-USD")\nplot emadaptive(a.close, rsi(close,14)/100)'), [], 'emadaptive : NON gaté (2e α = coefficient, pas une valeur comparée)');
  assert.deepEqual(errsOf(`${S}\nplot correl(a.close, b.close, 20)`), [], 'correl cross-actif : NON gaté (osc, la corrélation BTC/ETH est légitime)');
});

test('A9 R90-Z2 — atan2 fusionne un ÷ : gaté par la discipline ÷ (both-diff rejette, cross-rate accepte)', () => {
  // FINDING [MINOR] (classe R88/R89 : op fusionné) : math.atan2(y,x) ≡ atan(y/x) FUSIONNE une
  // division. Le système rejette DÉJÀ atan(a/b) et a/b pour un couple both-diff (base ET quote
  // ≠) mais acceptait atan2(a,b) — incohérent selon ses propres règles (fuite d'unité : ré-
  // exprimer x dans une autre devise décale l'angle, atan2 est degré-0 homogène). Fix :
  // assetAtan2Mismatch gate via divClass (MÊME discipline que ÷), PAS isAssetMismatch — le
  // cross-rate same-quote (÷=ratio) et same-base (÷=fx) restent LÉGAUX. atan2 = seul binaire
  // de TRANSCENDENTAL_BARE (log/exp/sin/cos/tan/atan unaires, mono-actif, tag→num cohérent).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const S = 'a=series("BTC-USD")\ne=series("ETH-EUR")\nc=series("ETH-USD")\nd=series("BTC-EUR")';
  // le finding : both-diff rejette, EN PARITÉ avec atan(y/x) et le ÷ direct
  assert.ok(errsOf(`${S}\nplot math.atan2(a.close, e.close)`).includes('ErrDim'), 'atan2 both-diff : REJETÉ (avant : accepté ; le ÷ fusionné est indéfini)');
  assert.ok(errsOf(`${S}\nplot math.atan(a.close / e.close)`).includes('ErrDim'), 'atan(a/e) : le témoin ROUGE — le même calcul explicite rejette déjà');
  assert.ok(errsOf(`${S}\nplot a.close / e.close`).includes('ErrDim'), 'a/e direct : ÷ both-diff rejette (la référence de discipline)');
  // scope EXACT : le cross-rate légal (÷ l'accepte) accepte AUSSI — pas de sur-réjection
  assert.deepEqual(errsOf(`${S}\nplot math.atan2(a.close, c.close)`), [], 'atan2 same-quote diff-base (÷=ratio) : accepté');
  assert.deepEqual(errsOf(`${S}\nplot math.atan2(a.close, d.close)`), [], 'atan2 same-base diff-quote (÷=fx) : accepté');
  assert.deepEqual(errsOf(`${S}\nplot math.atan2(a.close, a.open)`), [], 'atan2 same-asset : accepté');
  assert.deepEqual(errsOf(`${S}\nplot math.atan2(close, a.close)`), [], 'atan2 chart vs taggé (÷ permissif) : accepté');
  assert.deepEqual(errsOf(`${S}\nplot math.atan2(a.close, 5)`), [], 'atan2 taggé + lit : accepté (lit adopte)');
  // témoin : la discipline ÷ ↔ atan2 est bijective sur le cross-rate
  assert.deepEqual(errsOf(`${S}\nplot math.atan(a.close / c.close)`), [], 'atan(a/c) same-quote : accepté (le ÷ interne est un ratio légal) — parité');
});

test('A9 R94-Z2 — Tree (S3) / Deque (S4) ne figent pas un pending taggé : le gate R75/R77 étendu aux surfaces mergées après', () => {
  // FINDING [MAJOR, under-rejection] : un pending prix taggé (Σλ∉{0,1}, kind quantity MUET
  // sur l'actif) FIGÉ comme élément/valeur/accumulateur d'un Tree ou d'une Deque dissolvait
  // son tag → Deque.empty(4).pushBack(BTC.close+BTC.high).peekBack() + ETH.close ACCEPTAIT
  // (mélange cross-actif silencieux) alors que la forme normalisée /2 rejette. Les surfaces
  // Tree (S3) et Deque (S4), mergées APRÈS R75/R77, ont leur propre chemin `join` brut
  // d'écriture d'élément sans le gate pxPending/measPending que vec/record (R75) et Map/Set
  // (joinInto R77) avaient. Fix : freezePendingErr (miroir exact) aux 8 sites (push×2, fold
  // seed+pas, map — deque ; node, insertChild, map, fold — tree).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD")', E = 'series("ETH-USD")';
  const P = `(${B}.close + ${B}.high)`; // pending prix taggé Σλ=2
  // (1) les 8 sites REJETTENT le pending taggé (avant : les LEAKS acceptaient silencieux)
  assert.ok(errsOf(`plot Deque.empty(4).pushBack(${P}).peekBack() + ${E}.close`).length > 0, 'deque pushBack : rejeté');
  assert.ok(errsOf(`plot Deque.empty(4).pushFront(${P}).peekFront() + ${E}.close`).length > 0, 'deque pushFront : rejeté');
  assert.ok(errsOf(`plot Deque.empty(4).fold(${P}, (a,x)->a) + ${E}.close`).length > 0, 'deque fold seed : rejeté');
  assert.ok(errsOf(`plot Deque.empty(4).pushBack(close).map(v -> ${P}).peekBack() + ${E}.close`).length > 0, 'deque map : rejeté');
  assert.ok(errsOf(`plot Tree.node(${P}).flatten()[0] + ${E}.close`).length > 0, 'tree node : rejeté');
  assert.ok(errsOf(`plot Tree.node(close).insertChild(${P}).flatten()[1] + ${E}.close`).length > 0, 'tree insertChild : rejeté');
  assert.ok(errsOf(`plot Tree.node(close).map(v -> ${P}).flatten()[0] + ${E}.close`).length > 0, 'tree map : rejeté');
  assert.ok(errsOf(`plot Tree.node(close).fold((v, kids) -> ${P}) + ${E}.close`).length > 0, 'tree fold : rejeté');
  assert.ok(errsOf(`plot Tree.node(close).scanDownBatch(${P}, (p,v,kids) -> vec.fill(1, p)).flatten()[0] + ${E}.close`).length > 0, 'tree scanDownBatch seed : rejeté (trouvé au balayage pilote, join brut ≠ joinBranches)');
  assert.ok(errsOf(`plot Tree.unfold(${P}, (s) -> { value: s, kids: [] }, 3).flatten()[0] + ${E}.close`).length > 0, 'tree unfold seed : rejeté (trouvé au balayage pilote)');
  // (2) canal MESURE (même trou) : le pending de mesure fige aussi
  assert.ok(errsOf('plot Deque.empty(4).pushBack(unit.tempC(20) + unit.tempC(30)).peekBack() + unit.m(1)').length > 0, 'deque pushBack mesure : rejeté');
  // (3) TÉMOINS : aucune sur-réjection — point/normalisé taggé + son actif OK, chart-nu OK
  assert.deepEqual(errsOf(`plot Deque.empty(4).pushBack(${B}.close).peekBack() + ${B}.close`), [], 'deque point BTC + son actif : accepté (le tag survit compat)');
  assert.deepEqual(errsOf(`plot Deque.empty(4).pushBack(${P}/2).peekBack() + ${B}.close`), [], 'deque milieu normalisé + son actif : accepté');
  assert.ok(errsOf(`plot Deque.empty(4).pushBack(${P}/2).peekBack() + ${E}.close`).length > 0, 'deque milieu normalisé + ETH : rejeté (cross-actif, le tag a bien ridé)');
  assert.deepEqual(errsOf('plot Deque.empty(4).pushBack(high+low).peekBack()'), [], 'deque chart-nu : accepté (privilège R72)');
  assert.deepEqual(errsOf('plot Deque.empty(4).pushBack(close).peekBack() + open'), [], 'deque valeur simple : accepté');
  assert.deepEqual(errsOf(`plot Tree.node(${B}.close).flatten()[0] + ${B}.high`), [], 'tree point BTC + son actif : accepté');
  assert.deepEqual(errsOf('plot Tree.node(close).map(v -> v*2).flatten()[0]'), [], 'tree chart-nu map : accepté');
});

test('A9 R95-Z2 — table.derive ne fige pas un pending taggé en colonne (classe R94, surface table — la DERNIÈRE)', () => {
  // FINDING [MAJOR, under-rejection] : le broadcast SCALAIRE de `derive` (table) synthétisait
  // la valeur de colonne et la figeait (el = v.kind) SANS le gate freezePendingErr posé sur
  // vec/record (R75), Map/Set (R77), Tree/Deque (R94). Un px-pending taggé y dissolvait son
  // tag → colonne vec(quantity) au lieu de vec(price[BTC,USD]), rouvrant le mélange cross-actif
  // silencieux : t.derive(m, s.high+s.low) puis rows(u)[0].m + ETH.close ACCEPTAIT. Fix =
  // freezePendingErr (miroir R94) après le poison-check. derive = le SEUL chemin
  // expression-fraîche→colonne du dispatch table (les autres passent par record-literal /
  // joinBranches / colLift / combinaison de colonnes EXISTANTES, tous gatés — sweep pilote
  // des 18 surfaces de figement : TOUTES rejettent le pending, classe CLOSE).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const P = '(series("BTC-USD").high + series("BTC-USD").low)', E = 'series("ETH-USD").close';
  const T = 't = {c: close}.toTable(4)\n';
  // le finding : les 2 canaux (prix + mesure)
  assert.ok(errsOf(`${T}u = t.derive(m, ${P})\nplot rows(u)[0].m + ${E}`).length > 0, 'derive pending prix + ETH : rejeté (avant : le tag dissous, mélange accepté)');
  assert.ok(errsOf(`${T}u = t.derive(m, unit.tempC(20)+unit.tempC(30))\nplot rows(u)[0].m`).length > 0, 'derive pending mesure : rejeté (le canal mesure fondait aussi)');
  // témoins : normalisé/point/chart-nu OK (aucune sur-réjection)
  assert.deepEqual(errsOf(`${T}u = t.derive(m, ${P}/2)\nplot rows(u)[0].m + series("BTC-USD").close`), [], 'derive normalisé /2 + son actif : accepté');
  assert.ok(errsOf(`${T}u = t.derive(m, ${P}/2)\nplot rows(u)[0].m + ${E}`).length > 0, 'derive normalisé /2 + ETH : rejeté (le tag a ridé — cross-actif)');
  assert.deepEqual(errsOf(`${T}u = t.derive(m, series("BTC-USD").close)\nplot rows(u)[0].m + series("BTC-USD").high`), [], 'derive point BTC + son actif : accepté');
  assert.deepEqual(errsOf(`${T}u = t.derive(m, high+low)\nplot rows(u)[0].m`), [], 'derive chart-nu : accepté (privilège R72)');
});

test('A9 R96-Z2 — Set intersect/diff/subset gatent l\'égalité d\'actif (comme le jumeau table §3.7) ; union reste widening', () => {
  // FINDING [MAJOR, under-rejection] : l'algèbre Set (§3.4) intersect/diff/subset décide
  // l'APPARTENANCE par ÉGALITÉ d'élément mais utilisait `join(ck.key, oA.key)` (ÉLARGISSEMENT :
  // price[BTC,USD]⊔price[ETH,USD]=price[⊤,USD], jamais top) au lieu de cmpEq — le seul garde
  // `KK.k==='top'` ne mordait jamais le cross-actif ⇒ Set[BTC].intersect(Set[ETH]) rendait un
  // set price[⊤,USD] et .toVec()[0]+SOL ACCEPTAIT (mélange silencieux, résultat vide insensé).
  // C'est la classe A9-cmpEq que le JUMEAU TABLE intersect/except gate déjà (:4105 « jamais un
  // vide silencieux »), == (:2864) et join-key (:4448). Fix = cmpEq gate (miroir 4105) pour
  // intersect/diff/subset ; union garde join (empilement/stack, widening ratifié).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const SA = 'a = Set.empty(3).add(series("BTC-USD").close)\nb = Set.empty(3).add(series("ETH-USD").close)\n';
  // le finding : les 3 ops d'égalité rejettent le cross-actif
  assert.ok(errsOf(`${SA}plot a.intersect(b).count()`).includes('ErrDim'), 'intersect cross-actif : rejeté (avant : vide insensé silencieux)');
  assert.ok(errsOf(`${SA}plot a.diff(b).count()`).includes('ErrDim'), 'diff cross-actif : rejeté');
  assert.ok(errsOf(`${SA}plot a.subset(b) ? 1 : 0`).includes('ErrDim'), 'subset cross-actif : rejeté');
  // la fuite aval est fermée : plus de set price[⊤] à mélanger
  assert.ok(errsOf(`${SA}plot a.intersect(b).toVec()[0] + series("SOL-USD").close`).length > 0, 'intersect(cross).toVec + SOL : rejeté (la fuite aval fermée)');
  // témoins : union widening ratifié (accepte), même-actif (accepte)
  assert.deepEqual(errsOf(`${SA}plot a.union(b).count()`), [], 'union cross-actif : accepté (empilement/stack, widening ratifié — jamais une égalité)');
  assert.deepEqual(errsOf('a = Set.empty(3).add(series("BTC-USD").close)\nc = Set.empty(3).add(series("BTC-USD").high)\nplot a.intersect(c).count()'), [], 'intersect same-actif BTC : accepté');
  // tolérance BÉNIGNE documentée : une requête cross-actif (has/get) accepte MAIS le résultat
  // garde le tag de la VALEUR (pas de la query) ⇒ pas de corruption, pas de mélange aval
  const M = 'm = Map.empty(3).insert(series("BTC-USD").close, series("BTC-USD").high)\n';
  assert.deepEqual(errsOf(`${M}plot m.get(series("BTC-USD").close)`), [], 'get même-actif : accepté (témoin)');
  assert.ok(errsOf(`${M}plot m.get(series("ETH-USD").close) + series("SOL-USD").close`).includes('ErrDim'), 'get(query cross-actif) : le RÉSULTAT reste price[BTC] (tag de la valeur) ⇒ +SOL rejette — la requête toujours-fausse ne corrompt aucun tag (tolérance bénigne)');
});

test('A9 R97-Z2 — v.toMap(keyFn) ne fige pas un pending taggé en clé (freeze, la conversion vec→Map manquée par le sweep par-surface)', () => {
  // FINDING [MED, under-rejection] : vecToMapCall (S5.3) prenait K = body.kind de la lambda-clé
  // et validait keyReject (accepte quantity) SANS freezePendingErr. Un pending taggé (Σλ∉{0,1},
  // kind quantity, tag dans affine) figé nu en clé, tag dissous → [1,2].toMap(x->s.high+s.low)
  // puis .minKey()+ETH ACCEPTAIT. Classe R94/R95/R77 (freeze) sur une surface S5.3 NEUVE
  // (v.toMap keyFn) que le sweep « 18 surfaces » (énuméré PAR SURFACE) a manquée — v.toMap est
  // une méthode VEC produisant un Map. Fix = freezePendingErr (miroir Map.insert/tree.map).
  // ★ Re-sweep MÉCANIQUE/COMPORTEMENTAL (23 ops à lambda/valeur-fraîche→container) : TOUTES
  // rejettent le pending ⇒ freeze clos par test-de-chaque-op (plus robuste que par-surface).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const P = '(series("BTC-USD").high+series("BTC-USD").low)', E = 'series("ETH-USD").close';
  // les 2 canaux
  assert.ok(errsOf(`plot [1,2,3].toMap(x -> ${P}).count()`).length > 0, 'toMap clé pending prix : rejeté (avant : tag dissous)');
  assert.ok(errsOf('plot [1,2].toMap(x -> (unit.tempC(20)+unit.tempC(30))).count()').length > 0, 'toMap clé pending mesure : rejeté (le canal mesure fondait aussi)');
  // fuite aval fermée
  assert.ok(errsOf(`plot [1,2].toMap(x -> ${P}).minKey() + ${E}`).length > 0, 'toMap laundered minKey + ETH : rejeté (la fuite aval fermée)');
  // témoins : normalisé/point retiennent le tag ; le tag ride bien (pas de sur-réjection)
  assert.ok(errsOf(`plot [1,2].toMap(x -> ${P}/2).minKey() + ${E}`).length > 0, 'toMap normalisé /2 + ETH : rejeté (le tag a ridé — cross-actif)');
  assert.deepEqual(errsOf(`plot [1,2].toMap(x -> ${P}/2).minKey() + series("BTC-USD").close`), [], 'toMap normalisé /2 + son actif : accepté');
  assert.deepEqual(errsOf('plot [1,2].toMap(x -> series("BTC-USD").close).minKey() + series("BTC-USD").high'), [], 'toMap point BTC + son actif : accepté');
  assert.deepEqual(errsOf('plot [1,2].toMap(x -> high+low).count()'), [], 'toMap chart-nu : accepté (privilège R72)');
});

test('A9 R98-Z2 — min/max/clamp gatent l\'ORDRE COMPLET comme cmpOrd (point-vs-delta, dimension, kind), pas seulement l\'actif : R89 ne miroitait que isAssetMismatch ⊊ cmpOrd', () => {
  // FINDING [MED, under-rejection] : R89 revendiquait « parité au bit près avec cmpOrd » mais n'a
  // gaté que l'axe ACTIF (isAssetMismatch = dimEq && !assetCompat). Les AUTRES réjections de cmpOrd
  // FUYAIENT au seul canal prix : point-vs-delta (min(high, high-low) rendait le RANGE=500 mal-typé
  // price au lieu de gater), dimension (min(close, volume)→10), kind (min(close, rsi)). Or `>`
  // (cmpOrd) ET le canal MESURE (measTagEq compare le bit point/delta) rejettent DÉJÀ ces trois.
  // min = a<b?a:b EFFECTUE l'ordre ⇒ orderAlphaMismatch mirroite désormais cmpOrd COMPLET
  // (cmpOrd(a,b).k==='top' par paire α). lit/bot adoptent ; osc/num/dim/signal concrets comparés.
  // Classe « partial-mirror d'une algèbre » close : min/max/clamp était le SEUL site où
  // isAssetMismatch servait de gate UNIQUE ; ±/%/cmp ne l'ont que pour le MESSAGE (vrai gate =
  // addClass/cmpEq/cmpOrd). Siblings [A,A] non-ordre intacts : emadaptive (coeff), pow (→num).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const ord = (nm, a, b) => nm === 'clamp' ? `plot clamp(${a}, ${b}, ${a})` : `plot math.${nm}(${a}, ${b})`;
  // (1) LES 3 AXES qui fuyaient — maintenant [ErrDim] sur min/max/clamp, comme `>`
  for (const nm of ['min', 'max', 'clamp']) {
    assert.ok(errsOf(ord(nm, 'high', 'high - low')).includes('ErrDim'), `${nm} point-vs-delta (price vs level) : rejeté comme > (avant : range mal-typé price)`);
    assert.ok(errsOf(ord(nm, 'close', 'volume')).includes('ErrDim'), `${nm} dimension ≠ (price vs volume) : rejeté`);
    assert.ok(errsOf(ord(nm, 'close', 'rsi(close, 14)')).includes('ErrDim'), `${nm} kind ≠ (price vs osc) : rejeté`);
  }
  // (2) l'axe ACTIF (R89) préservé
  assert.ok(errsOf('plot math.min(series("BTC-USD").close, series("ETH-USD").close)').includes('ErrDim'), 'R89 actif préservé : min cross-actif rejeté');
  // (3) PARITÉ jumeaux : `>` (cmpOrd) ET le canal MESURE rejettent le MÊME point-vs-delta (oracles)
  assert.ok(errsOf('plot high > (high - low) ? 1 : 0').includes('ErrDim'), 'jumeau > (cmpOrd) : point-vs-delta rejeté (oracle de parité)');
  assert.ok(errsOf('plot math.min(unit.tempC(20), unit.tempC(30) - unit.tempC(10))').includes('ErrDim'), 'jumeau MESURE : point-vs-delta rejeté (measTagEq compare le bit)');
  // (4) fuite aval fermée : le range figé price ne se mélange plus silencieusement à un price
  assert.ok(errsOf('plot math.min(high, high - low) + close').length > 0, 'fuite aval : min(price, delta) + price — rejeté (le pending mal-typé fermé)');
  // (5) NON-RÉGRESSION : usages valides passent (aucune sur-réjection ; lit/bot adoptent)
  assert.deepEqual(errsOf('plot math.min(high, low)'), [], 'min deux prix : accepté');
  assert.deepEqual(errsOf('plot math.max(0, high - low)'), [], 'max(0, delta) idiome : accepté (lit adopte → un seul α concret)');
  assert.deepEqual(errsOf('plot math.min(high - low, close - open)'), [], 'min deux deltas (même affine) : accepté');
  assert.deepEqual(errsOf('plot math.min(rsi(close, 14), rsi(close, 28))'), [], 'min deux oscillateurs : accepté');
  assert.deepEqual(errsOf('plot clamp(rsi(close, 14), 30, 70)'), [], 'clamp osc + lits : accepté');
  assert.deepEqual(errsOf('plot clamp(close - open, low - high, high - low)'), [], 'clamp trois deltas : accepté');
  // (5b) le ⊤ SCALAIRE (quantity = price+price) ADOPTE — c'est un INCONNU, pas un mismatch concret :
  // ne comparer que les kinds auto-ordonnables (cmpOrd(k,k)≠⊤) ; sinon min(price, price+price) sur-gaté
  assert.deepEqual(errsOf('plot math.min(close, close + open)'), [], 'min(price, quantity=price+price) : accepté (⊤ scalaire adopte)');
  assert.deepEqual(errsOf('plot math.min(close + open, high + low)'), [], 'min(quantity, quantity) : accepté (deux ⊤ — jamais sur-gaté)');
  assert.deepEqual(errsOf('a = sma(hl2, 4) * 1\nb = a / 1 + ema(close, 9)\nplot -(-(b)) + math.min(a, b)'), [], 'motif exact du corpus optimiseur M4 (opt-confluence) : accepté');
  // (6) DISTINCTION ordre≠arithmétique : ± ACCEPTE point+delta (price+level=price), min le REJETTE
  assert.deepEqual(errsOf('plot high + (high - low)'), [], '± point+delta = point : accepté (arithmétique affine — PAS une comparaison d\'ordre)');
});

test('A9 R99-Z2 — atan2 miroite ÷ COMPLET (fx incluses), pas seulement (dim,dim) : le court-circuit k!==\'dim\' de R90 sautait divClass pour une fx', () => {
  // FINDING [MED-LOW, under-rejection] : assetAtan2Mismatch (R90) gate atan2(y,x)≡atan(y/x) par la
  // discipline ÷ (divClass→top) MAIS le garde `y.kind.k!=='dim' || x.kind.k!=='dim'` court-circuitait
  // AVANT divClass — une fx est un kind `ratio`, pas `dim` ⇒ atan2(price[BTC,USD], fx[EUR/GBP])
  // ÉCHAPPAIT alors que price÷fx (quote USD ≠ num EUR, règle fx de divClass) rejette, comme
  // atan(price/fx). Miroir PARTIEL (classe R98 : R90 revendiquait « MÊME discipline ÷ » mais ne
  // l'appliquait qu'au couple (dim,dim)). Fix : divClass est le SEUL arbitre ⇒ parité ÷ EXACTE par
  // construction (batterie 81/81 paires). Sweep R61 : atan2 = SEUL gate à court-circuit `!=='dim'`.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const Y = 'series("BTC-USD").close';
  const FXeg = '(series("SOL-EUR").close / series("SOL-GBP").close)'; // fx[EUR/GBP], num EUR ≠ USD
  const FXug = '(series("BTC-USD").close / series("BTC-GBP").close)'; // fx[USD/GBP], num USD = quote
  // (1) LE BUG : atan2(price, fx cross-devise) gate maintenant, EN PARITÉ avec ÷ et atan (même op)
  assert.ok(errsOf(`plot math.atan2(${Y}, ${FXeg})`).includes('ErrDim'), 'atan2(price[BTC,USD], fx[EUR/GBP]) : gaté (avant : fuite — le ÷ interne indéfini échappait)');
  assert.ok(errsOf(`plot ${Y} / ${FXeg}`).includes('ErrDim'), 'oracle ÷ : price/fx cross-devise rejette');
  assert.ok(errsOf(`plot math.atan(${Y} / ${FXeg})`).includes('ErrDim'), 'oracle atan(price/fx) : rejette (la même opération, décomposée)');
  // (2) LÉGAL préservé : fx same-quote (reconversion), atan2(fx, price) (recipDim), num/osc/lit adoptent
  assert.deepEqual(errsOf(`plot math.atan2(${Y}, ${FXug})`), [], 'atan2(price, fx[USD/GBP]) : accepté (num USD = quote, reconversion légale — pas de sur-réjection)');
  // (R123 : fx ÷ price-taggé = réciproque d'un dim taggé, refusé OQ-AC1 — la PARITÉ ÷ est
  // l'invariant : atan2 flippe AVEC son oracle, jamais l'un sans l'autre)
  assert.ok(errsOf(`plot math.atan2(${FXeg}, ${Y})`).includes('ErrDim'), 'atan2(fx, price taggé) : gaté EN PARITÉ (réciproque refusé R123)');
  assert.ok(errsOf(`plot ${FXeg} / ${Y}`).includes('ErrDim'), 'oracle ÷ : fx / price taggé rejette (même verdict)');
  assert.deepEqual(errsOf(`plot math.atan2(${Y}, rsi(close, 14))`), [], 'atan2(price, osc) : accepté (÷ = price, non-top — osc adopte)');
  assert.deepEqual(errsOf(`plot math.atan2(${Y}, 5)`), [], 'atan2(price, lit) : accepté (lit adopte)');
  // (3) R90 préservé : (dim,dim) both-diff gate toujours ; same-quote ratio passe
  assert.ok(errsOf(`plot math.atan2(${Y}, series("ETH-EUR").close)`).includes('ErrDim'), 'R90 préservé : atan2(BTC-USD, ETH-EUR) (dim,dim both-diff) gaté');
  assert.deepEqual(errsOf(`plot math.atan2(${Y}, series("ETH-USD").close)`), [], 'R90 : atan2 same-quote (÷ = ratio) accepté');
});

test('A9 R102-Z2 — negSynth re-dérive le kind quand −x atterrit sur Σλ∈{0,1} : un pending taggé kind-erasé en quantity par l\'unary-minus fuyait TOUS les gates (min/÷/×/atan2)', () => {
  // FINDING [MED, under-rejection] : un pending NORMALISÉ Σλ=1 via un unary-minus EXTÉRIEUR
  // (`-((s.high+s.low)/(-2))` ≡ midpoint price[BTC,USD]) gardait kind=`quantity` alors que son ACTIF
  // concret vit dans l'état affine — negSynth (R82) flippait λ (−1→1) mais OMETTAIT la re-dérivation
  // que ×/÷ (:3153) et ± (:2944) font. TOUT gate lisant v.kind (min/max/clamp R98, ÷/×, atan2 R99) le
  // prenait pour un ⊤ et adoptait ⇒ le cross-actif FUYAIT (min(BTC-mid, close) rendait le mauvais
  // élément ; BTC-USD÷ETH-EUR cross-quote acceptait) — alors que >, ± ET le twin métamorphique
  // (-(h+l))/(-2) GATENT. Fix RACINE : negSynth re-dérive en dim concret au SOURCE ⇒ classe close pour
  // TOUS les gates d'un coup (l'unary-minus = l'unique op changeant λ sans re-dériver ; le sweep
  // métamorphique de 10 formes confirme 0 autre échappée).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const S = 's = series("BTC-USD")\n', MID = '-((s.high+s.low)/(-2))'; // midpoint price[BTC,USD], λ:−1→1
  const EE = 'series("ETH-EUR").close';
  // (1) le pending taggé re-dérivé gate maintenant à travers TOUS les gates (fermé au SOURCE)
  assert.ok(errsOf(`${S}plot math.min(${MID}, close)`).includes('ErrDim'), 'min(BTC-mid, chart) : gaté (avant : rendait le mauvais élément, cross-actif silencieux)');
  assert.ok(errsOf(`${S}plot math.max(${MID}, close)`).includes('ErrDim'), 'max(BTC-mid, chart) : gaté');
  assert.ok(errsOf(`${S}plot clamp(${MID}, low, high)`).includes('ErrDim'), 'clamp(BTC-mid, chart) : gaté');
  assert.ok(errsOf(`${S}plot math.min(${MID}, series("ETH-USD").close)`).includes('ErrDim'), 'min(BTC-mid, ETH) : gaté (2 actifs concrets)');
  assert.ok(errsOf(`${S}plot ${MID} / ${EE}`).includes('ErrDim'), '÷ BTC-mid / ETH-EUR (cross-quote) : gaté (le sweep — negSynth ferme aussi ÷/×/atan2)');
  assert.ok(errsOf(`${S}plot ${MID} * ${EE}`).includes('ErrDim'), '× BTC-mid * ETH-EUR : gaté');
  assert.ok(errsOf(`${S}plot math.atan2(${MID}, ${EE})`).includes('ErrDim'), 'atan2(BTC-mid, ETH-EUR) : gaté');
  // (2) oracles : >, ± et le twin métamorphique s'engagent DÉJÀ sur price[BTC,USD] (même valeur)
  assert.ok(errsOf(`${S}plot ${MID} > close ? 1:0`).includes('ErrDim'), 'oracle > : BTC-mid > chart gaté');
  assert.ok(errsOf(`${S}plot ${MID} + close`).includes('ErrDim'), 'oracle ± : BTC-mid + chart gaté');
  assert.ok(errsOf(`${S}plot math.min((-(s.high+s.low))/(-2), close)`).includes('ErrDim'), 'twin métamorphique (même valeur, autre structure) : gaté');
  // (3) LÉGAL préservé : same-quote (cross-rate), same-actif, ⊤ Σλ=2, M4, forme naturelle
  assert.deepEqual(errsOf(`${S}plot ${MID} / series("ETH-USD").close`), [], 'BTC-mid / ETH-USD (same quote = cross-rate) : accepté');
  assert.deepEqual(errsOf(`${S}plot math.min(${MID}, s.close)`), [], 'min(BTC-mid, BTC.close) same-actif : accepté (pas de sur-réjection)');
  assert.deepEqual(errsOf(`${S}plot ${MID} + s.high`), [], 'BTC-mid + BTC.high same-actif : accepté (le tag ride, re-dérivé)');
  assert.deepEqual(errsOf('plot math.min(close, close + open)'), [], '⊤ Σλ=2 (close+open) : adopte (M4 préservé — non re-dérivé, lam=2)');
  assert.deepEqual(errsOf('a = sma(hl2, 4) * 1\nb = a / 1 + ema(close, 9)\nplot -(-(b)) + math.min(a, b)'), [], 'corpus optimiseur M4 : accepté');
  assert.deepEqual(errsOf(`${S}plot math.min((s.high+s.low)/2, s.close)`), [], 'midpoint NATUREL same-actif : accepté (déjà price via ÷ :3153)');
});

test('A9 R105-Z2 — le sink `fill lo..hi` (bande ORDONNÉE) gate l\'actif comme cmpOrd : join élargissait l\'actif (membre SINK de la famille ordonnée R89-R99)', () => {
  // FINDING [MED, under-rejection au SINK] : `fill lo..hi` est une bande ORDONNÉE (min/max entre 2
  // lignes) mais sa vérif de cohérence routait par `join(lo,hi)` (WIDENING : assetJoin → price[BTC,⊤],
  // JAMAIS quantity/top) et ne rejetait que quantity/top ⇒ elle gatait dimension/kind/point-delta mais
  // LAISSAIT FUIR le cross-devise : `fill BTC-USD..BTC-EUR` rendait une bande inter-devises SILENCIEUSE
  // (lowerée en dag, requiredAssets=[BTC-EUR,BTC-USD]) alors que +/>/min sur la MÊME paire gatent. C'est
  // le membre SINK/statement de la famille ordonnée (R89 min/max, R98 cmpOrd complet, R99 atan2) que les
  // rounds SCALAIRES n'avaient jamais couvert — trouvé au tir de sceau (angle « sink »). Fix : jambe
  // isAssetMismatch (miroir de l'actif de cmpOrd) ; join garde dimension/kind/point-delta. Sweep : fill
  // est le SEUL sink à 2 opérandes-valeur ordonnés (plot=colonnes indép., mark/alert/assert=signal).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', BE = 'series("BTC-EUR").close', E = 'series("ETH-USD").close';
  // (1) le sink fuyant gate maintenant, EN PARITÉ avec le jumeau ± (témoin le plus fort = cross-DEVISE)
  assert.ok(errsOf(`fill ${B} .. ${BE}`).includes('ErrDim'), 'fill cross-DEVISE (BTC-USD..BTC-EUR) : gaté (avant : bande inter-devises silencieuse, lowerée en dag)');
  assert.ok(errsOf(`plot ${B} + ${BE}`).includes('ErrDim'), 'oracle ± : BTC-USD + BTC-EUR gate (la MÊME paire)');
  assert.ok(errsOf(`fill ${B} .. ${E}`).includes('ErrDim'), 'fill cross-BASE (BTC..ETH) : gaté');
  assert.ok(errsOf(`fill ${B} .. close`).includes('ErrDim'), 'fill taggé..chart-implicite : gaté (absent≠taggé)');
  assert.ok(errsOf('s=series("BTC-USD")\nfill -((s.high+s.low)/(-2)) .. close').includes('ErrDim'), 'fill affine-mid(BTC)..chart (R102) : gaté (le pending re-dérivé mord)');
  // (2) LÉGAL préservé : bande same-asset, chart, lits, osc, kernels — aucune sur-réjection
  assert.deepEqual(errsOf('fill series("BTC-USD").high .. series("BTC-USD").low'), [], 'fill BTC.high..BTC.low same-actif : accepté');
  assert.deepEqual(errsOf('fill high .. low'), [], 'fill high..low chart : accepté');
  assert.deepEqual(errsOf('fill 0 .. 100'), [], 'fill 0..100 lits : accepté');
  assert.deepEqual(errsOf('fill rsi(close,14) .. 50'), [], 'fill rsi..50 (osc+lit) : accepté');
  assert.deepEqual(errsOf('fill sma(close,10) .. ema(close,20)'), [], 'fill sma..ema (prix chart) : accepté');
  // (3) le contrôle DIMENSIONNEL (kind/point-delta) de fill tient toujours (join le couvre)
  assert.ok(errsOf('fill close .. rsi(close,14)').includes('ErrDim'), 'fill close..rsi (dimension≠) : gaté');
  assert.ok(errsOf('fill close .. (high - low)').includes('ErrDim'), 'fill close..(high-low) point-vs-delta : gaté');
});

test('A9 R106-Z2 — les requêtes ORDONNÉES navigables (floorKey/ceilKey/range/rangeDesc, Map+Set) gatent l\'actif : joinInto élargissait (classe fill R105) ; get/has (égalité) restent ratifiées R96', () => {
  // FINDING [MED, under-rejection] : floorKey/ceilKey/range/rangeDesc COMPARENT la clé-requête aux clés
  // ORDONNÉES du container ([CmpOrd] au lowering) mais validaient via `joinInto` — le write-path (R96)
  // qui ÉLARGIT l'actif (join → price[⊤base], jamais top). Correct pour l'ÉGALITÉ (get/has vacuous R96)
  // mais la requête d'ORDRE fuyait : m[BTC].floorKey(ETH) rendait la plus grande clé BTC ≤ une magnitude
  // ETH (comparaison [CmpOrd] cross-devise non-sens), lowerée en un dag 116-nodes, 0-diagnostic. Distinction
  // R96 : get/has=ÉGALITÉ (vacuous-false, bénin) ; floor/ceil/range=ORDRE (non-vacuous, retourne une vraie
  // clé BTC). MÊME classe que fill R105 (surface ordonnée via join au lieu de cmpOrd) sur la surface
  // navigable-query. Fix : jambe isAssetMismatch (miroir cmpOrd/floorJoin/fill) aux requêtes ORDONNÉES ;
  // joinInto garde le freeze R77 + dimension. minKey/maxKey (sans opérande) n'ont pas de requête à gater.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', E = 'series("ETH-USD").close', BH = 'series("BTC-USD").high';
  const EL = 'series("ETH-USD").low', EH = 'series("ETH-USD").high';
  const M = `m = Map.empty(4).insert(${B}, ${BH})\n`, Z = `z = Set.empty(4).add(${B})\n`;
  // (1) les requêtes ORDONNÉES gatent le cross-actif (parité avec l'oracle >)
  assert.ok(errsOf(`plot ${E} > ${B} ? 1:0`).includes('ErrDim'), 'oracle > : ETH > BTC gate');
  assert.ok(errsOf(`${M}plot m.floorKey(${E})`).includes('ErrDim'), 'Map.floorKey(ETH) sur BTC-map : gaté (avant : comparaison ordre cross-devise silencieuse, lowerée en dag)');
  assert.ok(errsOf(`${M}plot m.ceilKey(${E})`).includes('ErrDim'), 'Map.ceilKey(ETH) : gaté');
  assert.ok(errsOf(`${M}plot m.range(${EL}, ${EH}, 4)[0].key`).includes('ErrDim'), 'Map.range(ETH-bornes) : gaté');
  assert.ok(errsOf(`${M}plot m.rangeDesc(${EL}, ${EH}, 4)[0].key`).includes('ErrDim'), 'Map.rangeDesc(ETH-bornes) : gaté');
  assert.ok(errsOf(`${Z}plot z.floorKey(${E})`).includes('ErrDim'), 'Set.floorKey(ETH) navigable : gaté');
  assert.ok(errsOf(`${Z}plot z.ceilKey(${E})`).includes('ErrDim'), 'Set.ceilKey(ETH) : gaté');
  // (2) DISTINCTION R96 : get/has (ÉGALITÉ) restent RATIFIÉES bénignes (vacuous cross-actif)
  assert.deepEqual(errsOf(`${M}plot m.get(${E})`), [], 'get(ETH) équalité : accepté (R96 ratifié — requête vacuous, garde le tag de la valeur)');
  assert.deepEqual(errsOf(`${M}plot m.has(${E}) ? 1:0`), [], 'has(ETH) équalité : accepté (R96)');
  // (3) LÉGAL préservé : requête same-actif, minKey (sans opérande)
  assert.deepEqual(errsOf(`${M}plot m.floorKey(${B})`), [], 'floorKey(BTC) same-actif : accepté (pas de sur-réjection)');
  assert.deepEqual(errsOf(`${M}plot m.range(series("BTC-USD").low, ${BH}, 4)[0].key`), [], 'range(BTC-bornes) same-actif : accepté');
  assert.deepEqual(errsOf(`${Z}plot z.floorKey(${B})`), [], 'Set.floorKey(BTC) same-actif : accepté');
  assert.deepEqual(errsOf(`${M}plot m.minKey() + ${B}`), [], 'minKey() (sans opérande) + son actif : accepté (retourne la clé du container, R96)');
});

test('A9 R107-Z2 — opt.* (bisect/minScalar/newton/gradDesc) imposent leur domaine SANS-DIMENSION : scalarArg laissait fuir un intervalle taggé/dimensionné (classe fill R105 sur la surface OPT)', () => {
  // FINDING [MED, under-rejection] : opt.bisect/minScalar prennent un intervalle ORDONNÉ [lo,hi] et
  // construisent en interne (lo+hi)/2 + cmp(lo,hi) — mais scalarArg ne gatait que isScalar+!decOperand,
  // PAS la DIMENSION. Un intervalle CROSS-ACTIF `bisect(BTC-USD, BTC-EUR)` passait 0-diagnostic et lowerait
  // en dag (79 nodes, requiredAssets=[BTC-EUR,BTC-USD]), bisect construisant `price[BTC,USD]+price[BTC,EUR]`
  // que `+` REJETTE. Classe R105/fill (surface ordonnée) sur la surface OPT (S9 pilier). La doc d'optCall
  // dit « domaine sans-dimension v1 » mais rien ne l'imposait. Fix RACINE : scalarArg exige sans-dim
  // (num/osc/ratio/lit) ⇒ ferme l'axe ACTIF (un prix taggé EST dimensionné) ET la dimension, sur les 4
  // fonctions opt d'un coup (scalarArg partagé). Sweep pilier : dist/fin/geom gatent déjà sansDim ; opt=seul trou.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', BE = 'series("BTC-EUR").close', E = 'series("ETH-USD").close';
  // (1) LE FINDING A9 : intervalle cross-actif gate (parité avec ± / fill, ce que bisect construit)
  assert.ok(errsOf(`plot opt.bisect((x)->x-1, ${B}, ${BE}, maxIter: 8).x`).includes('ErrDim'), 'bisect(BTC-USD, BTC-EUR) : gaté (avant : intervalle cross-devise silencieux, lowerée en dag)');
  assert.ok(errsOf(`plot opt.minScalar((x)->x*x, ${B}, ${BE}, maxIter: 8).x`).includes('ErrDim'), 'minScalar(BTC-USD, BTC-EUR) : gaté');
  assert.ok(errsOf(`plot opt.bisect((x)->x-1, ${B}, ${E}, maxIter: 8).x`).includes('ErrDim'), 'bisect(BTC-USD, ETH-USD) cross-base : gaté');
  assert.ok(errsOf(`plot (${B} + ${BE})/2`).includes('ErrDim'), 'oracle ± : (BTC-USD + BTC-EUR)/2 gate (ce que bisect construit en interne)');
  // (2) SIBLINGS fermés par le fix RACINE (les 4 fonctions opt × axe dimension)
  assert.ok(errsOf(`plot opt.newton((x)->x-1, (x)->1, ${B}, maxIter: 8).x`).includes('ErrDim'), 'newton x0 taggé : gaté (même scalarArg partagé)');
  assert.ok(errsOf(`plot opt.gradDesc((x)->x-1, (x)->1, ${B}, lr: 0.1, maxIter: 8).x`).includes('ErrDim'), 'gradDesc x0 taggé : gaté');
  assert.ok(errsOf('plot opt.bisect((x)->x-1, close, volume, maxIter: 8).x').includes('ErrDim'), 'bisect(close, volume) cross-dimension : gaté');
  assert.ok(errsOf('plot opt.bisect((x)->x-1, close, high, maxIter: 8).x').includes('ErrDim'), 'bisect(close, high) intervalle PRIX same-actif : gaté (domaine sans-dim v1)');
  // (3) LÉGAL dimensionless préservé (0 régression — les tests opt utilisent des lits)
  assert.deepEqual(errsOf('plot opt.bisect((x)->x-1, 0, 100, maxIter: 8).x'), [], 'bisect(0, 100) lits : accepté (domaine légal v1)');
  assert.deepEqual(errsOf('plot opt.bisect((x)->x-1, rsi(close,14), rsi(close,28), maxIter: 8).x'), [], 'bisect(rsi, rsi2) osc : accepté (sans-dim)');
  assert.deepEqual(errsOf('plot opt.newton((x)->x-1, (x)->1, 1, maxIter: 8).x'), [], 'newton x0=1 lit : accepté');
  assert.deepEqual(errsOf('plot opt.minScalar((x)->x*x, 0, 10, maxIter: 8).x'), [], 'minScalar(0, 10) lits : accepté');
});

test('A9 R109-Z2 — table `union` gate l\'actif (le dédup de LIGNE est une décision d\'égalité, comme intersect/except) ; `concat` reste le widening ratifié (UNION ALL)', () => {
  // FINDING [MED, under-rejection] (ruling owner « SOTA » 2026-07-19) : `union` déduplique les LIGNES
  // entières via cmpEq — une DÉCISION d'égalité cross-opérande, exactement comme intersect/except (qui
  // gatent :4162). Mais union self-checkait la colonne JOINTE `cmpEq(c.el, c.el)` (bonne-formation
  // seulement) au lieu des 2 colonnes ORIGINALES, alors que concat|union PARTAGENT le case et `join`
  // WIDEN l'actif (⊤base). Résultat : `{px:BTC-USD}.union({px:BTC-EUR})` acceptait 0-diagnostic et
  // dédupait EN SILENCE un BTC-USD et un BTC-EUR à f64 égal (perte de ligne inter-devises) alors que
  // +/==/intersect gatent la MÊME paire. Fix : union compare les 2 colonnes originales (miroir
  // intersect :4162 + isAssetMismatch pour nommer le motif). `concat` (UNION ALL, empile sans dédup)
  // reste l'échappatoire de widening cross-actif (aucune capacité perdue). Design : « dédup = décide
  // l'égalité = gate » vs « empile = widen ». Sibling Set.union : reste widen (R96/R100 ratifié —
  // collection de VALEURS ≡ Vec[BTC,ETH], pas d'identité de ligne, pas de Set.concat ; distinction
  // table=identité-de-ligne vs set=collection-de-valeurs).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const A = 'series("BTC-USD").close', X = 'series("BTC-EUR").close', E = 'series("ETH-USD").close';
  const TA = `a = {px: ${A}}.toTable(3)`, TX = `b = {px: ${X}}.toTable(3)`;
  // (1) LE FINDING : union cross-devise gate (parité avec == / intersect que union imite en dédupant)
  assert.ok(errsOf(`${TA}\n${TX}\nplot a.union(b).px[0]`).includes('ErrDim'), 'union cross-DEVISE (BTC-USD/BTC-EUR) : gaté (avant : dédup de ligne inter-devises silencieux)');
  assert.ok(errsOf(`${TA}\nc = {px: ${E}}.toTable(3)\nplot a.union(c).px[0]`).includes('ErrDim'), 'union cross-BASE (BTC/ETH) : gaté');
  assert.ok(errsOf(`plot ${A} == ${X} ? 1:0`).includes('ErrDim'), 'oracle == : BTC-USD == BTC-EUR gate (ce que le dédup de union effectue)');
  assert.ok(errsOf(`${TA}\n${TX}\nplot a.intersect(b).px[0]`).includes('ErrDim'), 'jumeau intersect : gate la MÊME paire (R96)');
  // (2) L'ÉCHAPPATOIRE : concat (UNION ALL, sans dédup) widen cross-actif — la capacité « empiler » préservée
  assert.deepEqual(errsOf(`${TA}\n${TX}\nplot a.concat(b).px[0]`), [], 'concat cross-devise : accepté (empile sans dédup = widening ratifié, l\'échappatoire)');
  // (3) LÉGAL préservé : union same-actif, chart-nu, dimension gatée (0 régression / 0 sur-réjection)
  assert.deepEqual(errsOf(`${TA}\nd = {px: series("BTC-USD").high}.toTable(3)\nplot a.union(d).px[0]`), [], 'union same-actif BTC : accepté');
  assert.deepEqual(errsOf('x = {px: close}.toTable(3)\ny = {px: open}.toTable(3)\nplot x.union(y).px[0]'), [], 'union chart-nu : accepté');
  assert.ok(errsOf(`${TA}\ne = {px: volume}.toTable(3)\nplot a.union(e).px[0]`).includes('ErrDim'), 'union dimension≠ (prix vs volume) : gaté (join couvrait déjà la dimension)');
  // (4) SIBLING Set.union : reste widen (R96/R100 ratifié — collection de valeurs, pas d'identité de ligne)
  assert.deepEqual(errsOf(`a = Set.empty(3).add(${A})\nb = Set.empty(3).add(${X})\nplot a.union(b).count()`), [], 'Set.union cross-actif : reste accepté (R96/R100 — collection de valeurs ≡ Vec, distinct de la table)');
  assert.ok(errsOf(`a = Set.empty(3).add(${A})\nb = Set.empty(3).add(${X})\nplot a.intersect(b).count()`).includes('ErrDim'), 'Set.intersect cross-actif : gaté (R96, la décision d\'appartenance)');
});

test('A9 R110-Z2 — les MUTATIONS par appartenance remove/update gatent l\'actif (mal-buckettées « requête bénigne » par R96 ; le write-path infectait le tag comme R106/R109) ; add/insert (givers) restent widen', () => {
  // FINDING [MED, under-rejection au WRITE-PATH] : Set.remove/Map.remove/Map.update DÉCIDENT
  // l'appartenance par ÉGALITÉ (∃ clé == query ⇒ SUPPRIMER/MUTER, dag :3035/:3052) mais résolvaient
  // la clé via `joinInto` (write-path R96) qui ÉLARGIT l'actif — SANS gate. `Set[BTC].remove(ETH)`
  // acceptait 0-diagnostic ET lowerait en dag (121 nodes, 17 `==`) : sur collision f64, il supprimait
  // EN SILENCE une clé BTC (le `BTC == ETH` que le langage interdit). R96 les bucketait « bénins » avec
  // get/has sur la prémisse « le résultat garde le tag de la VALEUR » — FAUSSE pour remove (discriminateur
  // R106 : `Set[BTC].remove(ETH).floorKey(SOL)` passait ⇒ remove avait widené la clé BTC→⊤, la requête a
  // INFECTÉ le résultat). MÊME CLASSE que R109 (décision d'égalité) et R106 (write-path infecte) — jumeau
  // EXACT diff({query}) qui gate déjà (cmpEq, R96). Fix : gate isAssetMismatch aux 2 (miroir floorKey R106).
  // ★ SCOPE : remove/update CIBLENT-et-MUTENT une entrée existante → gate ; add/insert (§5.2 GIVERS, primaire
  // = AJOUTER une clé, build hétérogène ratifié R100) restent widen ; get/has/getOr (LECTURE, container intact,
  // garde le tag valeur R96) restent bénins. Guard ck.key='bot' : pas de sur-gate du container vide/compteur.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const A = 'series("BTC-USD").close', X = 'series("BTC-EUR").close', E = 'series("ETH-USD").close';
  const S = 'series("SOL-USD").close', BO = 'series("BTC-USD").open';
  const SET = `a = Set.empty(3).add(${A})`, MAP = `m = Map.empty(3).insert(${A}, open)`;
  // (1) LE FINDING : remove/update cross-actif gatent (parité avec == / diff que remove imite)
  assert.ok(errsOf(`${SET}\nplot a.remove(${E}).count()`).includes('ErrDim'), 'Set.remove(ETH) cross-base : gaté (avant : supprimait une clé BTC sur collision f64, silencieux)');
  assert.ok(errsOf(`${MAP}\nplot m.remove(${X}).count()`).includes('ErrDim'), 'Map.remove(BTC-EUR) cross-devise : gaté');
  assert.ok(errsOf(`${MAP}\nplot m.update(${E}, (v) -> nz(v,0)+1).count()`).includes('ErrDim'), 'Map.update(ETH, f) cross-base : gaté (mutait la mauvaise entry)');
  assert.ok(errsOf(`plot ${A} == ${E} ? 1:0`).includes('ErrDim'), 'oracle == : BTC-USD == ETH-USD gate (la décision d\'appartenance)');
  assert.ok(errsOf(`${SET}\nb = Set.empty(1).add(${E})\nplot a.diff(b).count()`).includes('ErrDim'), 'jumeau diff({ETH}) ≡ remove(ETH) : gate déjà (R96, cmpEq)');
  // (2) INFECTION FERMÉE (discriminateur R106) : remove ne widen plus la clé du container
  assert.ok(errsOf(`${SET}\nplot a.remove(${E}).floorKey(${S})`).includes('ErrDim'), 'remove(ETH).floorKey(SOL) : gaté (avant : passait ⇒ la requête ETH infectait le tag)');
  // (3) NO OVER-REJECTION : same-actif taggé + parité absent≠taggé + bot-guard (container vide/compteur)
  assert.deepEqual(errsOf(`${SET}\nplot a.remove(${BO}).count()`), [], 'Set.remove(BTC.open) same-actif taggé : accepté');
  assert.deepEqual(errsOf(`${MAP}\nplot m.update(${BO}, (v) -> nz(v,0)+1).count()`), [], 'Map.update(BTC.open) same-actif taggé : accepté');
  assert.ok(errsOf(`${MAP}\nplot m.remove(open).count()`).includes('ErrDim'), 'remove(open NU) sur map taggé : gaté (absent≠taggé, parité == twin qui gate open aussi)');
  assert.deepEqual(errsOf(`plot Map.empty(3).update(${A}, (v) -> nz(v,0)+1).count()`), [], 'Map.empty.update(BTC) démarrage compteur : accepté (bot-guard, la clé se concrétise)');
  assert.deepEqual(errsOf('m = Map.empty(3).insert(close, open)\nplot m.update(close, (v) -> nz(v,0)+1).count()'), [], 'compteur all-chart (non-taggé) : accepté');
  // (4) GIVERS (add/insert) restent widen (R100) + READS (get/has/getOr) restent bénins (R96) — 0 régression
  assert.deepEqual(errsOf(`${SET}\nplot a.add(${E}).count()`), [], 'Set.add(ETH) : reste accepté (giver, build hétérogène ⊤base R100)');
  assert.deepEqual(errsOf(`${MAP}\nplot m.insert(${E}, open).count()`), [], 'Map.insert(ETH, v) : reste accepté (giver, grow R100)');
  assert.deepEqual(errsOf(`${MAP}\nplot m.get(${E})`), [], 'Map.get(ETH) : reste bénin (lecture, garde le tag valeur R96)');
  assert.deepEqual(errsOf(`${SET}\nplot a.has(${E}) ? 1:0`), [], 'Set.has(ETH) : reste bénin (lecture R96)');
});

test('A9 Finding 2 — conteneur HÉTÉROGÈNE (⊤base) : SÉLECTION/MUTATION permissive (ruling owner « combiner gate, sélectionner non ») ; concret-concret (R110) + absent≠taggé (R14) + dim/sorte (R111) gatent TOUJOURS', () => {
  // RULING [owner] : le durcissement ⊤-widen (assetCompat, réservé à ±/cmp/join qui COMBINENT des
  // magnitudes ou fusionnent des colonnes) RIPPLAIT sur les ops de SÉLECTION/APPARTENANCE d'un conteneur
  // DÉLIBÉRÉMENT hétérogène (Set/Map/Table remove·update·intersect·diff·dédup-de-ligne) : `Set{BTC,ETH}.
  // remove(ETH)` gatait alors que le set CONTIENT ETH — incohérent avec `has(ETH)` resté CLEAN sur le MÊME
  // set (lecture R96). Fix : cmpEqSelectGates (compat PERMISSIF-⊤) aux 5 sites SELECT — un conteneur ⊤base
  // ratifié (R100, `add` permissif l'a bâti) se VIDE/masque comme il se LIT. Le CONCRET-concret (R110),
  // absent≠taggé (R14) et dim/sorte/repr/meas (R111) gatent TOUJOURS (cmpEqSelectGates n'ôte QUE le ⊤-widen).
  // Le join-key §3.6c FUSIONNE les colonnes (COMBINE) ⇒ garde le durcissement. Preuve-clé (5) : extraire un
  // membre puis `± un actif réel` gate au ± — le fix scope la SÉLECTION, jamais la COMBINAISON (#baseccy intact).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const A = 'series("BTC-USD").close', E = 'series("ETH-USD").close', S = 'series("SOL-USD").close';
  const HET = `h = Set.empty(3).add(${A}).add(${E})`;                 // clé ⊤base (base BTC⊔ETH=⊤, quote USD)
  const HETM = `hm = Map.empty(3).insert(${A}, open).insert(${E}, high)`;
  // (1) LE RULING : sélection/mutation d'un membre d'un conteneur ⊤base hétérogène = CLEAN (jumeau de has/get)
  assert.deepEqual(errsOf(`${HET}\nplot h.remove(${E}).count()`), [], 'Set{BTC,ETH}.remove(ETH) : CLEAN (retire un membre présent du set hétérogène)');
  assert.deepEqual(errsOf(`${HET}\nplot h.remove(${S}).count()`), [], 'Set{BTC,ETH}.remove(SOL) : CLEAN (⊤base, no-op honnête)');
  assert.deepEqual(errsOf(`${HETM}\nplot hm.update(${E}, (v) -> nz(v,0)+1).count()`), [], 'Map{BTC,ETH}.update(ETH, f) : CLEAN (mute une entrée du map hétérogène)');
  assert.deepEqual(errsOf(`${HET}\nc = Set.empty(3).add(${A})\nplot h.intersect(c).count()`), [], 'Set{BTC,ETH}.intersect(Set{BTC}) : CLEAN (⊤base ∩ concret)');
  assert.deepEqual(errsOf(`${HET}\nc = Set.empty(3).add(${A})\nplot h.diff(c).count()`), [], 'Set{BTC,ETH}.diff(Set{BTC}) : CLEAN');
  // (2) READS restent CLEAN (jumeaux R96) — la symétrie has/remove est rétablie
  assert.deepEqual(errsOf(`${HET}\nplot h.has(${E}) ? 1:0`), [], 'Set{BTC,ETH}.has(ETH) : CLEAN (lecture, l\'était déjà)');
  assert.deepEqual(errsOf(`${HETM}\nplot hm.getOr(${E}, 0)`), [], 'Map{BTC,ETH}.getOr(ETH, 0) : CLEAN (lecture)');
  // (3) PRÉSERVÉ — concret-concret (R110/R96) gate toujours : le fix n'ôte QUE le ⊤-widen une-face
  assert.ok(errsOf(`a = Set.empty(3).add(${A})\nplot a.remove(${E}).count()`).includes('ErrDim'), 'Set{BTC}.remove(ETH) CONCRET : gate toujours (R110)');
  assert.ok(errsOf(`a = Set.empty(3).add(${A})\nb = Set.empty(3).add(${E})\nplot a.intersect(b).count()`).includes('ErrDim'), 'Set{BTC}.intersect(Set{ETH}) CONCRET : gate toujours (R96)');
  // (4) PRÉSERVÉ — absent≠taggé (R14) + dim/sorte (R111) gatent MÊME sur ⊤base (structural intact)
  assert.ok(errsOf(`${HET}\nplot h.remove(volume).count()`).includes('ErrDim'), 'Set{BTC,ETH}.remove(volume) dim≠ : gate (R111 structural intact)');
  // (5) PREUVE DE SCOPE — extraire un membre puis `± actif réel` gate au ± : sélection≠combinaison (#baseccy intact)
  assert.ok(errsOf(`${HET}\nplot h.remove(${E}).toVec()[0] + ${S}`).length > 0, 'remove(ETH).toVec()[0] + SOL : gate au ± (⊤base + SOL réel — durcissement ± INTACT, le fix ne touche que la sélection)');
  // (6) COHÉRENCE TABLE — la dédup de LIGNE (union/intersect/except) sur une colonne ⊤base passe le MÊME SSOT :
  // une colonne ⊤quote (bâtie par `concat` cross-devise, widening ratifié R109) se déduplique ; le CONCRET-
  // concret (R109 : BTC-USD/BTC-EUR) gate toujours. Distinct du join §3.6c (COMBINE les colonnes → durci).
  const WIDE = `w = {px: ${A}}.toTable(3).concat({px: series("BTC-EUR").close}.toTable(3))`; // px = price[BTC, ⊤quote]
  const BU = `bu = {px: ${A}}.toTable(3)`;
  assert.deepEqual(errsOf(`${WIDE}\n${BU}\nplot w.union(bu).px[0]`), [], 'TABLE union : colonne ⊤quote vs concret : CLEAN (dédup = sélection de ligne, jumeau des ops Set)');
  assert.deepEqual(errsOf(`${WIDE}\n${BU}\nplot w.intersect(bu).px[0]`), [], 'TABLE intersect : colonne ⊤quote vs concret : CLEAN');
  assert.ok(errsOf(`a = {px: ${A}}.toTable(3)\nb = {px: series("BTC-EUR").close}.toTable(3)\nplot a.union(b).px[0]`).includes('ErrDim'), 'PRÉSERVÉ — TABLE union CONCRET BTC-USD/BTC-EUR : gate toujours (R109)');
});

test('A9 R111-Z2 — les gates navigable/mutation (floorKey/ceilKey/range/remove/update) FOLDENT la relation ENTIÈRE cmpOrd/cmpEq (dim+sorte+affine+actif), pas juste isAssetMismatch (asset⊊cmpOrd, le trou R98 re-propagé par R106/R110)', () => {
  // FINDING [MED, under-rejection partial-mirror] : R106 (floorKey/ceilKey/range) et R110 (remove/update)
  // gataient l'ACTIF via `isAssetMismatch` SEUL = `dimEq && !assetCompat` — il ne mord QUE quand la dimension
  // est DÉJÀ égale. Les axes DIM/SORTE/AFFINE que le jumeau scalaire </== gate (via cmpOrd/cmpEq complet)
  // FUYAIENT : `m[BTC-price].floorKey(volume)` (dim≠), `.ceilKey(rsi)` (sorte≠), `.remove(volume)`, `.update(rsi)`
  // compilaient 0-diagnostic (joinInto dégradait le mismatch dim en WARNING WarnBranchDim, pas une erreur).
  // C'est la classe R98 EXACTE (min/max/clamp miroitaient asset⊊cmpOrd → complétés) re-propagée aux gates
  // navigable/mutation que R106/R110 ont écrits. Fix : gate `cmpOrd(ck.key, q).k==='top'` (order-queries) /
  // `cmpEq(ck.key, q).k==='top'` (equality-mutations), isAssetMismatch RESTE pour le message actif — parité
  // AU BIT avec >/== / floorJoin. Sweep : seuls ces 4 sites étaient isAssetMismatch-SEUL ; fill (R105) gate
  // déjà join-quantity/top+assetMm (complet) ; get/has/getOr = lectures bénignes vacuous (R96, ne gatent rien).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const A = 'series("BTC-USD").close', E = 'series("ETH-USD").close', BH = 'series("BTC-USD").high', BL = 'series("BTC-USD").low';
  const MAP = `m = Map.empty(4).insert(${A}, open)`, SET = `z = Set.empty(4).add(${A})`;
  // (1) LE FINDING : dim≠ (volume) et sorte≠ (rsi/osc) gatent maintenant, EN PARITÉ avec le jumeau scalaire
  assert.ok(errsOf(`${MAP}\nplot m.floorKey(volume)`).includes('ErrDim'), 'floorKey(volume) dim≠ : gaté (avant : WarnBranchDim, accepté)');
  assert.ok(errsOf(`${MAP}\nplot m.ceilKey(rsi(close,14))`).includes('ErrDim'), 'ceilKey(rsi) sorte≠ : gaté');
  assert.ok(errsOf(`${MAP}\nplot m.range(volume, volume, 4)[0].key`).includes('ErrDim'), 'range(volume) dim≠ : gaté');
  assert.ok(errsOf(`${MAP}\nplot m.remove(volume).count()`).includes('ErrDim'), 'remove(volume) dim≠ : gaté');
  assert.ok(errsOf(`${MAP}\nplot m.update(rsi(close,14), (v) -> nz(v,0)+1).count()`).includes('ErrDim'), 'update(rsi) sorte≠ : gaté');
  assert.ok(errsOf(`${SET}\nplot z.remove(volume).count()`).includes('ErrDim'), 'Set.remove(volume) dim≠ : gaté');
  assert.ok(errsOf(`plot (${A} < volume) ? 1:0`).includes('ErrDim'), 'oracle < : price < volume gate (la parité que floorKey doit atteindre)');
  assert.ok(errsOf(`plot (${A} == volume) ? 1:0`).includes('ErrDim'), 'oracle == : price == volume gate (parité remove/update)');
  // (2) ACTIF toujours gaté (R106/R110 préservés) + message actif conservé
  assert.ok(errsOf(`${MAP}\nplot m.floorKey(${E})`).includes('ErrDim'), 'floorKey(ETH) actif≠ : toujours gaté (R106)');
  assert.ok(errsOf(`${MAP}\nplot m.remove(${E}).count()`).includes('ErrDim'), 'remove(ETH) actif≠ : toujours gaté (R110)');
  // (3) NO OVER-REJECTION : same-actif taggé / lit / all-chart / bornes légales restent CLEAN
  assert.deepEqual(errsOf(`${MAP}\nplot m.floorKey(${BH})`), [], 'floorKey(BTC.high) same-actif : accepté');
  assert.deepEqual(errsOf(`${MAP}\nplot m.range(${BL}, ${BH}, 4)[0].key`), [], 'range(BTC.low, BTC.high) same-actif : accepté');
  assert.deepEqual(errsOf(`${MAP}\nplot m.remove(${BH}).count()`), [], 'remove(BTC.high) same-actif : accepté');
  assert.deepEqual(errsOf(`${MAP}\nplot m.floorKey(50)`), [], 'floorKey(50 lit) : accepté (lit adopte)');
  assert.deepEqual(errsOf(`${MAP}\nplot m.remove(50).count()`), [], 'remove(50 lit) : accepté (lit adopte)');
  assert.deepEqual(errsOf('n = Map.empty(4).insert(close, open)\nplot n.floorKey(high)'), [], 'all-chart floorKey(high) : accepté (aucune sur-réjection)');
});

test('A9 R112-Z2 — math.pow PORTE le tag A9 (produit itéré §4, comme ×/sqrt) : `fixed(NUM)` le droppait ⇒ pow(BTC,2)+pow(ETH,2) fuyait alors que × / sqrt / pow-sur-mesure gatent', () => {
  // FINDING [MED, under-rejection, résidu hors-surfaces-relationnelles] : `math.pow` avait la signature
  // `fixed(NUM, [A, A])` — elle DROPPAIT le tag A9 (pow(price[BTC,USD],2) → NUM). Or measMathHook (:6316)
  // traite pow DIMENSIONNÉ pour les MESURES (map^k, gate cross-unité) — donc pow était INCOHÉRENT :
  // dimensionné-pour-A14 mais effaçant-pour-A9. `pow(BTC,2)+pow(ETH,2)` compilait 0-diagnostic alors que
  // le jumeau × itéré `(BTC)*(BTC)+(ETH)*(ETH)` gate, sqrt `sqrt(BTC)+sqrt(ETH)` gate (il RIDE via son ret),
  // et pow-sur-mesure gate. C'est le partial-mirror (pow miroite ×/÷ pour A14, omet A9) — l'unique math.*
  // non-transcendant qui droppait. Fix : pow RIDE la base comme sqrt (`ret:(a)=>a.k==='lit'?NUM:a??NUM`),
  // la mesure reste gérée en amont ; 0 blast-radius (suite verte, sqrt ride déjà pareil).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const A = 'series("BTC-USD").close', X = 'series("BTC-EUR").close', E = 'series("ETH-USD").close', A2 = 'series("BTC-USD").open';
  // (1) LE FINDING : pow cross-actif gate maintenant (parité avec × / sqrt que pow imite)
  assert.ok(errsOf(`plot math.pow(${A},2) + math.pow(${X},2)`).includes('ErrDim'), 'pow(BTC-USD,2)+pow(BTC-EUR,2) cross-devise : gaté (avant : NUM+NUM silencieux)');
  assert.ok(errsOf(`plot math.pow(${A},2) + math.pow(${E},2)`).includes('ErrDim'), 'pow cross-base : gaté');
  assert.ok(errsOf(`plot math.pow(${A},2) > math.pow(${X},2) ? 1:0`).includes('ErrDim'), 'pow via comparaison : gaté');
  assert.ok(errsOf(`plot math.pow(${A},0.5) + math.pow(${X},0.5)`).includes('ErrDim'), 'pow(_,0.5)=sqrt : gaté');
  // (2) TWINS que pow doit rejoindre
  assert.ok(errsOf(`plot (${A})*(${A}) + (${X})*(${X})`).includes('ErrDim'), 'jumeau × itéré : gate (mulClass porte le tag)');
  assert.ok(errsOf(`plot math.sqrt(${A}) + math.sqrt(${X})`).includes('ErrDim'), 'sibling sqrt : gate (ride via ret)');
  assert.ok(errsOf('a=unit.m(rsi(close,14))\nb=unit.ft(rsi(close,14))\nplot math.pow(a,2)+math.pow(b,2)').includes('ErrDim'), 'pow-sur-MESURE cross-unité : gate (measMathHook, la cohérence exigée)');
  // (3) NO OVER-REJECTION : same-actif + lit + mesure same-unité restent CLEAN
  assert.deepEqual(errsOf(`plot math.pow(${A},2) + math.pow(${A2},2)`), [], 'pow same-actif BTC : accepté');
  assert.deepEqual(errsOf('plot math.pow(50, 2) + math.pow(100, 2)'), [], 'pow(lit) : accepté (lit → NUM)');
  assert.deepEqual(errsOf('plot math.pow(rsi(close,14), 2) + math.pow(rsi(close,28), 2)'), [], 'pow(osc) same-sorte : accepté');
  // (4) ERASING préservé : les transcendantes droppent (dimensionless) — pas gatées cross-actif
  assert.deepEqual(errsOf(`plot math.log(${A}) + math.log(${X})`), [], 'log cross-actif : accepté (transcendante = dimensionless, classe effaçante)');
  assert.deepEqual(errsOf(`plot math.exp(${A}) + math.exp(${X})`), [], 'exp cross-actif : accepté (effaçante)');
});

test('A9 R113-Z2 — le join point⊔delta (nz/ternaire/??/if/scan) PORTE l\'actif commun : `join` s\'effaçait en QUANTITY NU (R73-R78 dans le PRODUCTEUR join), un ± / min cross-actif AVAL fuyait', () => {
  // FINDING [MED, under-rejection au PRODUCTEUR join] : `nz(BTC.close, BTC.high-BTC.low)` joint un POINT et
  // un DELTA (même dim P, pt≠) → `join` (kinds.ts:588) s'efface en QUANTITY NU, DROPPANT l'actif que les DEUX
  // branches portaient. Puis `+ ETH` (ou min/ternaire/??/if/scan) acceptait 0-diagnostic (WarnBranchDim seul)
  // et lowerait, MÉLANGEANT BTC+ETH en silence — alors que le jumeau point⊔point `nz(BTC.close, BTC.open)+ETH`
  // gate et le +-baseline `(BTC.high+BTC.low)+ETH` gate. C'est la classe R73-R78 (dissolution affine → quantity
  // nu → fuite inter-actifs) dans le PRODUCTEUR join (que R73-R78 n'avaient fixée qu'au producteur arithmétique).
  // Fix RACINE à joinBranches (:2716) : porter l'actif COMMUN (assetJoin par-composante, base concrète) via le
  // canal affine lam=2 (miroir du +-path :3038) ⇒ le ± aval accumule le same-actif / frank-reject le cross
  // (:3015), min/max le frank-rejettent via pxPendingOf — EXACTEMENT comme `(high+low)`.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', Bh = 'series("BTC-USD").high', Bl = 'series("BTC-USD").low', Bo = 'series("BTC-USD").open';
  const E = 'series("ETH-USD").close', X = 'series("BTC-EUR").close', S = 'series("SOL-USD").close';
  const Eh = 'series("ETH-USD").high', El = 'series("ETH-USD").low', V = 'series("BTC-USD").volume';
  // (1) LE FINDING : point⊔delta via nz/ternaire/??/if/scan → cross-actif gate (± ET min), les 2 axes devise/base
  assert.ok(errsOf(`plot nz(${B}, ${Bh} - ${Bl}) + ${E}`).includes('ErrDim'), 'nz(point⊔delta) + ETH cross-base : gaté (avant : quantity nu, mélange BTC+ETH silencieux)');
  assert.ok(errsOf(`plot nz(${B}, ${Bh} - ${Bl}) + ${X}`).includes('ErrDim'), 'nz(point⊔delta) + BTC-EUR cross-devise : gaté');
  assert.ok(errsOf(`plot (close > 0 ? ${B} : ${Bh} - ${Bl}) + ${E}`).includes('ErrDim'), 'ternaire point⊔delta + ETH : gaté');
  assert.ok(errsOf(`plot (${B} ?? (${Bh} - ${Bl})) + ${E}`).includes('ErrDim'), '?? point⊔delta + ETH : gaté');
  assert.ok(errsOf(`plot math.min(nz(${B}, ${Bh} - ${Bl}), ${E})`).includes('ErrDim'), 'min(point⊔delta, ETH) : gaté (frank-reject pxPendingOf, comme (high+low))');
  // R114 : gabarit réparé — l'original passait (acc, x) (arité 2 ⇒ ErrArg parasite, scan exige (prev))
  // et l'assertion tenait par le MAUVAIS ErrDim : VACUÉE. La forme 1-param corps-delta exerce le vrai
  // join seed⊔body via joinBranches (contrôle same-actif : banc asset-closure, matrice producteurs).
  assert.ok(errsOf(`plot scan(${B}, (prev) -> ${Bh} - ${Bl}) + ${E}`).includes('ErrDim'), 'scan seed⊔body point⊔delta + ETH : gaté');
  // (2) TWINS que le join doit rejoindre
  assert.ok(errsOf(`plot nz(${B}, ${Bo}) + ${E}`).includes('ErrDim'), 'jumeau point⊔point : gate (join :589 garde le tag)');
  assert.ok(errsOf(`plot (${Bh} + ${Bl}) + ${E}`).includes('ErrDim'), '+-baseline (high+low) Σλ=2 pending : gate');
  // (3) D⊔D' (dims ≠, base commune) : price⊔volume BTC → gate cross-BASE (base concrète portée)
  assert.ok(errsOf(`plot nz(${B}, ${V}) + ${E}`).includes('ErrDim'), 'nz(BTC.price⊔BTC.volume) + ETH cross-base : gaté (base BTC concrète)');
  // (4) NO OVER-REJECTION : same-actif accumule, branches VRAIMENT cross-actif widen (⊤base ratifié)
  assert.deepEqual(errsOf(`plot nz(${B}, ${Bh} - ${Bl}) + ${Bo}`), [], 'nz(point⊔delta) + BTC.open same-actif : accepté (± accumule)');
  assert.deepEqual(errsOf(`plot nz(${B}, ${Eh} - ${El}) + ${S}`), [], 'nz(BTC⊔ETH cross-base branches) + SOL : accepté (⊤base = widen sélectif ratifié R100)');
  assert.deepEqual(errsOf(`plot (close > 0 ? ${B} : ${E}) + nz(${S}, series("DOGE-USD").close)`), [], 'ternaire BTC:ETH cross-base = {⊤base,USD} WIDEN (⊤+⊤ CLEAN — pas frank-reject, pas dissous)');
  assert.ok(errsOf(`plot (close > 0 ? ${B} : ${E}) + ${S}`).includes('ErrDim'), '[DURCI ⊤-widen] ternaire{⊤base} + SOL RÉEL : GATE (le ⊤ pourrait être ≠ de SOL)');
  assert.deepEqual(errsOf(`plot nz(${B}, ${Bh} - ${Bl})`), [], 'nz(point⊔delta) seul : accepté (usable, WarnBranchDim/Affine non-erreur)');
});

test('A9 R113b-Z2 — le vec el-kind join point⊔delta droppait le tag (la MÊME classe R113 sur la surface VEC, chemin distinct) — trouvé par la matrice PRODUCTEURS (choix owner)', () => {
  // FINDING [MED, under-rejection au PRODUCTEUR vec] : la matrice PRODUCTEURS (choix owner « matrice
  // producteurs puis empirique ») a révélé que le join d'ÉLÉMENT-KIND d'un vec `[BTC.close, BTC.high-BTC.low]`
  // (point⊔delta) s'efface en QUANTITY NU (même `join` kinds.ts:588), droppant l'actif — puis `[i]`/`.fold`/
  // `.first`/`.map` + ETH fuyait. MÊME classe R113/R73-R78, mais l'el-kind d'un vec est un KIND (pas un Synth),
  // il ne PEUT porter le tag via le canal affine (≠ joinBranches R113). Fix : rejet FRANC à la construction du
  // vec quand les éléments effacent la dimension en quantity MAIS portent le même actif (assetJoin base concrète)
  // — uniformiser la dimension préserve le tag dans el. Narrow : untagged/homogène/cross-base (⊤base) intacts.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', Bh = 'series("BTC-USD").high', Bl = 'series("BTC-USD").low', Bo = 'series("BTC-USD").open';
  const E = 'series("ETH-USD").close', X = 'series("BTC-EUR").close', S = 'series("SOL-USD").close', V = 'series("BTC-USD").volume', Eh = 'series("ETH-USD").high', El = 'series("ETH-USD").low';
  // (1) LE FINDING : le vec taggé dimension-effaçant gate à la construction (le leak ne peut atteindre l'aval)
  assert.ok(errsOf(`plot [${B}, ${Bh} - ${Bl}][0] + ${E}`).includes('ErrDim'), 'vec[point, delta] taggé, [0]+ETH : gaté (avant : quantity nu, fuite)');
  assert.ok(errsOf(`plot [${B}, ${Bh} - ${Bl}].fold(0, (a, x) -> a + x) + ${E}`).includes('ErrDim'), 'vec[point, delta].fold : gaté');
  assert.ok(errsOf(`plot [${B}, ${Bh} - ${Bl}].first() + ${E}`).includes('ErrDim'), 'vec[point, delta].first : gaté');
  assert.ok(errsOf(`plot [${B}, ${V}].first() + ${E}`).includes('ErrDim'), 'vec[price, volume] D⊔D même-base BTC : gaté (base concrète)');
  // (2) NO OVER-REJECTION : untagged / homogène tagged / cross-base widen restent CLEAN
  assert.deepEqual(errsOf('plot [close, high - low][0] + rsi(close, 14)'), [], 'vec[point, delta] UNTAGGED : accepté (pas de tag à perdre)');
  assert.deepEqual(errsOf(`plot [${B}, ${Bo}][0] + ${Bo}`), [], 'vec[point, point] homogène same-actif : accepté (el=price[BTC])');
  assert.deepEqual(errsOf(`plot [${B}, ${Bo}][0]`), [], 'vec homogène taggé usable : accepté');
  assert.deepEqual(errsOf(`plot [${B}, ${Eh} - ${El}][0] + ${S}`), [], 'vec[BTC.point, ETH.delta] cross-base + SOL : accepté (⊤base widen ratifié)');
});

test('A9 R114-Z2 — réducteurs HO à accumulateur : le join seed⊔corps portait un `join` KIND brut et droppait le tag (6 surfaces, une racine) — accJoin → joinBranches ; slots EL = rejet franc (R113b)', () => {
  // FINDING [MED, under-rejection] : la réparation des gabarits VACUÉS du banc producteurs (l'agent R114
  // avait montré l'arité fausse + le gate Σλ indépendant de l'actif) a RÉVÉLÉ la vraie fuite : les
  // réducteurs à ACCUMULATEUR joignaient seed⊔corps au niveau KIND (`join` brut — vec.fold/loop en
  // table sig, Deque.fold en case, Tree.scanDownBatch sur l'el du lot) ou PERDAIENT le carry en
  // fourrant joined.kind dans un slot el (Tree.scanDown, vec.scan) : le point⊔delta same-actif
  // s'effaçait en quantity NU → `[1,2,3].fold(BTC.close, (a,x) -> BTC.high-BTC.low) + ETH` acceptait,
  // mélange silencieux. L'asymétrie était DOCUMENTÉE au filet R40 (« scan/stateful passent par
  // joinBranches qui DIAGNOSTIQUE ») sans être fermée. Fix : délégation à joinBranches (UNE source de
  // vérité — R113 carry, gates pending, clash nommé) via le flag de sig accJoin + reroute des cases ;
  // aux slots EL (un Kind ne porte pas le carry, R113b) : rejet FRANC par les messagers standard.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', Bo = 'series("BTC-USD").open', Bh = 'series("BTC-USD").high', Bl = 'series("BTC-USD").low';
  const E = 'series("ETH-USD").close', S = 'series("SOL-USD").close', Eh = 'series("ETH-USD").high', El = 'series("ETH-USD").low';
  const D = `${Bh} - ${Bl}`;
  // (1) LES FUITES — accumulateurs SCALAIRES : le résultat PORTE le carry (cross gate / same accumule / seul usable)
  const SCALAR = [
    ['vec.fold', (t) => `plot [1, 2, 3].fold(${B}, (acc, x) -> ${D})${t}`],
    ['Deque.fold', (t) => `plot Deque.empty(4).pushBack(1).fold(${B}, (acc, x) -> ${D})${t}`],
    ['loop', (t) => `plot loop(3, ${B}, (acc) -> ${D})${t}`],
  ];
  for (const [name, mk] of SCALAR) {
    assert.ok(errsOf(mk(` + ${E}`)).includes('ErrDim'), `${name} point⊔delta same-actif + ETH : gaté (avant : quantity nu, fuite)`);
    assert.deepEqual(errsOf(mk(` + ${Bo}`)), [], `${name} + BTC.open same-actif : accepté (± accumule le carry)`);
    assert.deepEqual(errsOf(mk('')), [], `${name} seul : accepté (usable, comme (high+low))`);
  }
  // (2) slots EL (vec.scan / Tree.scanDown / Tree.scanDownBatch) : le carry ne peut PAS être figé
  // dans un Kind d'élément (R113b) → rejet FRANC du point⊔delta same-actif à la construction
  assert.ok(errsOf(`plot [1, 2, 3].scan(${B}, (acc, x) -> ${D})[0]`).includes('ErrDim'), 'vec.scan el-slot : frank-reject (avant : el quantity nu, fuite)');
  assert.ok(errsOf(`plot Tree.node(1).scanDown(${B}, (p, v) -> ${D}).flatten()[0]`).includes('ErrDim'), 'Tree.scanDown el-slot : frank-reject (le carry joinBranches ne survivait pas dans el)');
  assert.ok(errsOf(`plot Tree.node(1, Tree.node(2)).scanDownBatch(${B}, (p, v, kids) -> kids.map((k) -> ${D})).flatten()[0]`).includes('ErrDim'), 'Tree.scanDownBatch el-slot : frank-reject (join brut sur l\'el du lot)');
  // (3) NO OVER-REJECTION : cross-base (⊤base, pas de carry) reste widen ; les sains restent sains
  assert.deepEqual(errsOf(`plot Tree.node(1).scanDown(${B}, (p, v) -> ${Eh} - ${El}).flatten()[0] + ${S}`), [], 'scanDown branches cross-base + SOL : widen (⊤base ratifié), pas de sur-réjection');
  assert.deepEqual(errsOf(`plot [1, 2, 3].fold(${B}, (acc, x) -> ${Bo}) + ${Bo}`), [], 'vec.fold point⊔point same-actif : el porte price[BTC], accepté');
  assert.ok(errsOf(`plot Map.empty(4).insert(1, 2).fold(${B}, (acc, en) -> ${D}) + ${E}`).includes('ErrDim'), 'Map.fold (déjà joinBranches:7186) : gate inchangé — contrôle');
  assert.ok(errsOf(`plot Tree.unfold(${B}, (s) -> { value: ${D}, kids: [s] }, 3).flatten()[0] + ${E}`).includes('ErrDim'), 'Tree.unfold (déjà sain) : gate inchangé — contrôle');
});

test('A9 R115-Z2 — le fold PRÉFIXE (BUILTINS.fold) fuyait le tag : accJoin n\'était posé que sur la route UFCS (variante adjacente de dispatch du R114)', () => {
  // FINDING [MED, under-rejection] : fold(vec, seed, corps) en PRÉFIXE route vers BUILTINS.fold
  // (infer.ts:378) pendant que [vec].fold(...) route vers NAMESPACES.vec.fold — deux sigs
  // byte-identiques SAUF le flag accJoin que R114 n'a posé que sur l'UFCS. Le préfixe joignait
  // seed⊔corps au niveau KIND (join brut) : point⊔delta same-actif → quantity NU, tag droppé,
  // `+ ETH` acceptait pendant que le jumeau UFCS gate. Inventaire `join(args` : 4 sites de ret
  // à join brut (BUILTINS.fold, loop, vec.fold, vec.scan) — tous accJoin désormais, classe close.
  // ★ LEÇON : un balayage de classe énumère les ROUTES DE DISPATCH, pas seulement les surfaces.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', Bo = 'series("BTC-USD").open', Bh = 'series("BTC-USD").high', Bl = 'series("BTC-USD").low';
  const E = 'series("ETH-USD").close', X = 'series("BTC-EUR").close';
  const D = `${Bh} - ${Bl}`;
  assert.ok(errsOf(`plot fold([1, 2, 3], ${B}, (a, x) -> ${D}) + ${E}`).includes('ErrDim'), 'fold préfixe point⊔delta + ETH cross-base : gaté (avant : quantity nu, fuite)');
  assert.ok(errsOf(`plot fold([1, 2, 3], ${B}, (a, x) -> ${D}) + ${X}`).includes('ErrDim'), 'fold préfixe + BTC-EUR cross-devise : gaté (la paire la plus fuyante)');
  assert.deepEqual(errsOf(`plot fold([1, 2, 3], ${B}, (a, x) -> ${D}) + ${Bo}`), [], 'fold préfixe + BTC.open same-actif : accepté (± accumule le carry)');
  assert.deepEqual(errsOf(`plot fold([1, 2, 3], ${B}, (a, x) -> ${D})`), [], 'fold préfixe seul : accepté (usable, comme (high+low))');
  // parité des DEUX routes sur le même programme (la métamorphose que le fuzz R115 a vue violée)
  assert.deepEqual(errsOf(`plot fold([1, 2, 3], ${B}, (a, x) -> ${D}) + ${E}`), errsOf(`plot [1, 2, 3].fold(${B}, (a, x) -> ${D}) + ${E}`), 'préfixe ≡ UFCS : mêmes codes sur le même programme');
});

test('A9 R116-Z2 — résultat STRUCTUREL de joinBranches (record/vec) : une FEUILLE effaçant point⊔delta same-actif dissolvait le tag sans un mot — marche parallèle des feuilles + rejet franc (doctrine R113b généralisée)', () => {
  // FINDING [MED, under-rejection shippable] : le bloc R113 de joinBranches ne voit que le résultat
  // SCALAIRE quantity (:2775) — un résultat RECORD/VEC dont une feuille efface point⊔delta (kinds:588)
  // ou D⊔D′ (:594) passait NU (ni carry — une feuille est un Kind — ni frank-reject, ni warn) :
  // `stateful({v: BTC.close}, (st, bar) -> {v: BTC.high-BTC.low}).v + ETH` = 0 diagnostic, lowerable,
  // 3-moteurs byte-identiques. Surfaces : stateful (l'idiome canonique), if/ternaire/nz/?? de records,
  // match à bras records, branches vec, seeds record des fold — PLUS le frère trouvé au balayage
  // pilote : le vec LITTÉRAL à éléments records (le check R113b était scalar-only lui aussi).
  // Fix : helper erasedTaggedLeafOf (marche parallèle a/b/j) branché à joinBranches (résultats
  // structurels) ET au List handler (per-step) — rejet FRANC si une feuille tombe en quantity nu
  // avec un actif de base commune concrète ; feuilles cross-base (⊤base) = widen ratifié intact.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', Bo = 'series("BTC-USD").open', Bh = 'series("BTC-USD").high', Bl = 'series("BTC-USD").low', V = 'series("BTC-USD").volume';
  const E = 'series("ETH-USD").close', Eh = 'series("ETH-USD").high', El = 'series("ETH-USD").low', S = 'series("SOL-USD").close';
  const D = `${Bh} - ${Bl}`;
  // (1) LE FINDING : frank-reject à la construction (comme [pt, delta] littéral depuis R113b)
  assert.ok(errsOf(`plot stateful({v: ${B}}, (st, bar) -> {v: ${D}}).v + ${E}`).includes('ErrDim'), 'stateful record pt⊔delta + ETH : gaté (avant : 0 diagnostic, mélange shippable)');
  assert.ok(errsOf(`plot stateful({v: ${B}}, (st, bar) -> {v: ${D}}).v`).includes('ErrDim'), 'stateful record pt⊔delta seul : frank-reject (la feuille ne peut pas porter le carry)');
  assert.ok(errsOf(`plot (close > 0 ? {v: ${B}} : {v: ${D}}).v + ${E}`).includes('ErrDim'), 'ternaire à bras records : gaté');
  assert.ok(errsOf(`plot stateful({v: ${B}}, (st, bar) -> {v: ${V}}).v + ${E}`).includes('ErrDim'), 'D⊔D′ même-base (price⊔volume BTC) en feuille : gaté');
  assert.ok(errsOf(`plot stateful({o: {v: ${B}}}, (st, bar) -> {o: {v: ${D}}}).o.v`).includes('ErrDim'), 'feuille IMBRIQUÉE {o:{v:…}} : gatée (marche récursive)');
  assert.ok(errsOf(`plot nz([${B}], [${D}]).first() + ${E}`).includes('ErrDim'), 'branches VEC (nz de vecs) : gatées');
  // (2) le FRÈRE du balayage pilote : vec littéral à éléments RECORD (List handler per-step)
  assert.ok(errsOf(`plot [{v: ${B}}, {v: ${D}}][0].v + ${E}`).includes('ErrDim'), 'vec littéral de records pt⊔delta : gaté (le check R113b scalaire ne voyait pas les feuilles)');
  // (3) NO OVER-REJECTION : homogène porte et gate/accepte normalement ; cross-base widen intact
  assert.ok(errsOf(`plot stateful({v: ${B}}, (st, bar) -> {v: st.v}).v + ${E}`).includes('ErrDim'), 'champ homogène : le tag PORTE (price[BTC]) → cross gate');
  assert.deepEqual(errsOf(`plot stateful({v: ${B}}, (st, bar) -> {v: st.v}).v + ${Bo}`), [], 'champ homogène + BTC.open same-actif : accepté');
  assert.deepEqual(errsOf(`plot stateful({v: ${B}}, (st, bar) -> {v: ${Eh} - ${El}}).v + ${S}`), [], 'feuilles cross-base (BTC⊔ETH) + SOL : widen ⊤base ratifié, accepté');
  assert.deepEqual(errsOf(`plot [{v: ${B}}, {v: ${Bo}}][0].v + ${Bo}`), [], 'vec de records homogènes same-actif : accepté (el.v = price[BTC])');
});

test('A9 R117-Z2 — construction d\'ÉLÉMENT de conteneur : 8 producteurs d\'éléments (concat/unpivot/joinInto/push/insertChild/node/union) faisaient le join brut et dissolvaient le tag — le garde R113b généralisé par le primitif erasedTaggedLeafOf', () => {
  // FINDING [MED, prouvé RUNTIME par l'agent : le sink calculait BTC+ETH mélangés] : le garde
  // R113b n'existait QUE sur le vec-littéral (List handler) — ses frères producteurs d'éléments
  // (concat/unpivot de tables :4359/:4433, Map.insert/Set.add/update via joinInto :7075,
  // Deque.push* :6990, et — mes frères pilote, contredisant l'adjudication R116 « trench-locked »
  // ET la vérif de l'agent sur insertChild — Tree.insertChild, Tree.node kids, Set.union :7341)
  // joignaient l'élément au niveau KIND : pt⊔delta / D⊔D′ à base commune → quantity NU, tag
  // droppé, 0 erreur (au mieux un warn), lowerable, runnable. Fix : erasedTaggedLeafOf (le
  // primitif R116) branché aux 7 sites — frank-reject base-concrète ; ⊤base widen ratifié INTACT
  // (surtout PAS le cmpEq d'union, qui sur-rejetterait le widen cross-base légitime).
  // ★ LEÇON : adjuger par la preuve RUNTIME, jamais la lecture (2 mis-adjudications corrigées).
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', Bo = 'series("BTC-USD").open', Bh = 'series("BTC-USD").high', Bl = 'series("BTC-USD").low', V = 'series("BTC-USD").volume';
  const E = 'series("ETH-USD").close', Eh = 'series("ETH-USD").high', El = 'series("ETH-USD").low', S = 'series("SOL-USD").close';
  const D = `${Bh} - ${Bl}`;
  // (1) LES 8 SURFACES : frank-reject à la construction (l'élément ne peut pas porter le carry)
  assert.ok(errsOf(`a = {k: ${B}}.toTable(3)\nb = {k: ${D}}.toTable(3)\nplot concat(a, b).k.first() + ${E}`).includes('ErrDim'), 'concat colonne pt⊔delta : gaté (avant : mélange BTC+ETH CALCULÉ au runtime)');
  assert.ok(errsOf(`t = {p: ${B}, d: ${D}}.toTable(3)\nplot unpivot(t, [p, d], nm, val).val.first() + ${E}`).includes('ErrDim'), 'unpivot value pt⊔delta : gaté');
  assert.ok(errsOf(`m = Map.empty(4).insert(1, ${B}).insert(2, ${D})\nplot m.getOr(1, 0) + ${E}`).includes('ErrDim'), 'Map.insert valeur pt⊔delta : gaté (joinInto)');
  assert.ok(errsOf(`s = Set.empty(4).add(${B}).add(${D})\nplot s.fold(0, (a, x) -> a + x) + ${E}`).includes('ErrDim'), 'Set.add clé pt⊔delta : gaté (joinInto)');
  assert.ok(errsOf(`m = Map.empty(4).insert(1, ${B})\nplot m.update(1, (v) -> ${D}).getOr(1, 0) + ${E}`).includes('ErrDim'), 'Map.update ret-lambda : gaté (joinInto)');
  assert.ok(errsOf(`dq = Deque.empty(4).pushBack(${B}).pushBack(${D})\nplot dq.peekFront() + ${E}`).includes('ErrDim'), 'Deque.pushBack : gaté');
  assert.ok(errsOf(`t = Tree.node(${B}).insertChild(0, ${D})\nplot t.tree.flatten()[0] + ${E}`).includes('ErrDim'), 'Tree.insertChild : gaté (la donneuse widen R100 vaut pour ⊤base, pas la dissolution)');
  assert.ok(errsOf(`t = Tree.node(${B}, Tree.node(${D}))\nplot t.flatten()[0] + ${E}`).includes('ErrDim'), 'Tree.node kids : gaté');
  assert.ok(errsOf(`a = Set.empty(4).add(${B})\nb = Set.empty(4).add(${D})\nplot a.union(b).fold(0, (x, y) -> x + y) + ${E}`).includes('ErrDim'), 'Set.union empilement de clés : gaté');
  assert.ok(errsOf(`m = Map.empty(4).insert(1, ${B}).insert(2, ${V})\nplot m.getOr(1, 0) + ${E}`).includes('ErrDim'), 'D⊔D′ même-base (close⊔volume) : gaté');
  // (2) NO OVER-REJECTION : ⊤base widen ratifié + untagged + homogène intacts
  const Ld = `nz(${S} - series("SOL-USD").open, series("DOGE-USD").close - series("DOGE-USD").open)`; // {⊤base,USD} LEVEL/delta
  assert.deepEqual(errsOf(`a = {k: ${D}}.toTable(3)\nb = {k: ${Eh} - ${El}}.toTable(3)\nplot concat(a, b).k.first() + ${Ld}`), [], 'concat cross-base (BTC.δ ⊔ ETH.δ) = level[⊤base] WIDEN ratifié (⊤+⊤ CLEAN)');
  assert.ok(errsOf(`a = {k: ${D}}.toTable(3)\nb = {k: ${Eh} - ${El}}.toTable(3)\nplot concat(a, b).k.first() + ${S} - series("SOL-USD").open`).includes('ErrDim'), '[DURCI] concat{level ⊤base} + SOL-δ RÉEL : GATE');
  assert.deepEqual(errsOf(`a = Set.empty(4).add(${D})\nb = Set.empty(4).add(${Eh} - ${El})\nplot a.union(b).fold(0, (x, y) -> x + y) + ${Ld}`), [], 'Set.union cross-base : widen level[⊤base] (⊤+⊤ CLEAN)');
  assert.deepEqual(errsOf(`dq = Deque.empty(4).pushBack(close).pushBack(high - low)\nplot dq.peekFront() + rsi(close, 14)`), [], 'Deque untagged pt⊔delta : accepté (pas de tag à perdre)');
  assert.ok(errsOf(`dq = Deque.empty(4).pushBack(${B}).pushBack(${Bo})\nplot dq.peekFront() + ${E}`).includes('ErrDim'), 'Deque homogène taggé : l\'el PORTE price[BTC] → cross gate (inchangé)');
});

test('A9 R118-Z2 — math.pow à exposant NON-CONST dissolvait le tag (résidu R112 : le ret ridait l\'alpha JOINT) — miroir R42 : la base SEULE ride', () => {
  // FINDING [MED] : R112 a fait rider pow — mais son ret ridait l'alpha JOINT a = join(base, exp).
  // Exposant lit → adopte (le SEUL cas que R112 épinglait) ; exposant NON-CONST d'un autre kind
  // (rsi/delta/volume/ratio) → join s'effondre en quantity NU, tag droppé, 0 diagnostic — pendant
  // que le jumeau structurel emadaptive fut fixé à R42 pour EXACTEMENT cette dissolution (ret ride
  // args[0]). La protection A9 dépendait silencieusement de la const-ness de l'exposant. Fix miroir
  // R42 ; les gates α inter-positions restent (exposant taggé ≠ → ErrDim). Trouvé par la TABLE DE
  // CLÔTURE R118 : l'inventaire mécanique de CHAQUE join( brut — pow était l'unique multi-α fautif.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', Bo = 'series("BTC-USD").open', X = 'series("BTC-EUR").close', E = 'series("ETH-USD").close';
  assert.ok(errsOf(`plot math.pow(${B}, rsi(close, 14)) + ${X}`).includes('ErrDim'), 'pow exposant osc + cross-devise : gaté (avant : quantity nu, fuite)');
  assert.ok(errsOf(`plot math.pow(${B}, sma(close, 10) / close) + ${X}`).includes('ErrDim'), 'pow exposant ratio : gaté');
  assert.ok(errsOf(`plot math.pow(${B}, high - low) + ${E}`).includes('ErrDim'), 'pow exposant delta + cross-base : gaté');
  // R112 intact : lit et même-kind adoptaient déjà — inchangés
  assert.ok(errsOf(`plot math.pow(${B}, 2) + ${X}`).includes('ErrDim'), 'pow exposant lit : ride inchangé (R112)');
  // consigné-1 (map^k, 2026-07-24) : pow(B,2) = P² — « P² + P¹ » est désormais un ErrDim
  // DIMENSIONNEL (≡ close*close + open, déjà rejeté) ; l'INTENTION de la rangée (l'axe
  // ASSET ne sur-rejette pas le same-actif) se pinne au jumeau dimensionnellement légal.
  assert.deepEqual(errsOf(`plot math.pow(${B}, 2) + math.pow(${Bo}, 2)`), [], 'pow + same-actif (P² + P²) : accepté');
  // R12 phase-finale (finding MED) : k NÉGATIF sur asset-taggé = réciproque TAGGÉ interdit
  // (OQ-AC1 « aucune arête lit÷price » — même verdict que le jumeau ÷) ; le non-taggé reste
  // légal (1/close l'est). Mutant M-POW-NEG-NOGATE (gate off → ces rangées rouges).
  assert.ok(errsOf(`plot math.pow(${B}, -1)`).includes('ErrDim'), 'pow(price[actif], −1) : ErrDim (OQ-AC1, réciproque taggé irreprésentable)');
  assert.ok(errsOf(`plot math.pow(${B}, -2)`).includes('ErrDim'), 'pow(price[actif], −2) : idem');
  assert.ok(errsOf(`plot 1.0 / ${B}`).includes('ErrDim'), 'jumeau ÷ : même verdict (métamorphique)');
  assert.deepEqual(errsOf('plot math.pow(close, -1.0) + 0.0 * close'), ['ErrDim'], 'non-taggé : P^-1 légal — le + P^-1+P le gate dimensionnellement (contrôle : le kind scale bien)');
  // R13 (jumeau ÷ du R12) : la branche dim÷dim générique fabriquait le réciproque taggé
  // (tagDimResult tagguait TOUT exposant ≠ 0, négatifs compris — le garde recipDim ne
  // couvrait que les numérateurs lit/sans-dim). Les 4 orthographes de 1/price gatent
  // désormais ; les exposants POSITIFS et l'annulation restent légaux. Mutant
  // M-TAGDIM-NEG-OFF (garde retirée → ces rangées rouges).
  assert.ok(errsOf(`plot ${B} / (${B} * ${B})`).includes('ErrDim'), 'R13 : price/(price·price) — le ÷ ne fabrique plus P⁻¹[asset]');
  assert.ok(errsOf(`plot math.pow(${B}, 2) / math.pow(${B}, 3)`).includes('ErrDim'), 'R13 : pow²/pow³ — idem (4ᵉ orthographe)');
  assert.deepEqual(errsOf(`plot ${B} * ${B} * ${B} / (${B} * ${B})`), [], 'R13 : P³/P² → price[asset] — positifs légaux');
  assert.deepEqual(errsOf(`plot ${B} / ${Bo}`), [], 'R13 : price/price → ratio — annulation légale');
  // Consigné fx-exposant (GO owner, option 1) : la conversion fx exige UN facteur de prix
  // (P === 1) — P²×fx appliquait le taux linéairement (valeur fausse d'un facteur taux^(k−1)
  // sous étiquette convertie). pv (P¹V¹) et P¹ restent convertibles (taux¹ exact). Mutant
  // M-FX-EXP-OFF (gate retirée → rangées P² rouges).
  {
    const Ec = 'series("BTC-EUR").close', Ev = 'series("BTC-EUR").volume';
    const FX = `(${B} / ${Ec})`; // same-base ÷ ⇒ fx[USD/EUR] (den=EUR : convertit l'EUR-quoté)
    assert.ok(errsOf(`plot (${Ec} * ${Ec}) * ${FX}`).includes('ErrDim'), 'fx-exp : P² × fx → ErrDim (convertir AVANT d\'élever : (close×fx)²)');
    assert.ok(errsOf(`plot (${B} * ${B}) / ${FX}`).includes('ErrDim'), 'fx-exp : P² ÷ fx → ErrDim (miroir ÷, num=USD)');
    assert.deepEqual(errsOf(`plot ${Ec} * ${FX}`), [], 'fx-exp : P¹ × fx → conversion légale (taux¹ exact, EUR→USD)');
    assert.deepEqual(errsOf(`plot (${Ec} * ${Ev}) * ${FX}`), [], 'fx-exp : pv same-asset × fx → légal (UN facteur prix, pv[USD])');
  }
  // parité du jumeau R42 + sémantique de l'exposant taggé
  assert.ok(errsOf(`plot emadaptive(${B}, rsi(close, 14)) + ${X}`).includes('ErrDim'), 'jumeau emadaptive (R42) : gate — parité');
  // R119 (hygiène d'oracle) : le tag de l'exposant est EFFACÉ (parité log — un exposant est un
  // compte nu, il ne co-détermine pas l'actif du résultat) — l'ancien libellé « gates α
  // inter-positions » attribuait l'ErrDim ci-dessous au tag alors qu'il vient de la DIMENSION
  // (price+osc). La paire véridique : (a) le tag de la BASE ride (cross-devise gate), (b) le tag
  // de l'exposant ne FUIT ni ne SUR-rejette (base untagged + exposant taggé → résultat nu, clean).
  assert.ok(errsOf(`plot math.pow(${B}, ${E}) + ${X}`).includes('ErrDim'), 'pow(BTC, exposant-ETH) + BTC-EUR : le tag de la BASE ride → gate cross-devise');
  assert.deepEqual(errsOf(`plot math.pow(close, ${E}) + rsi(close, 14) > 0 ? 1 : 0\nplot close`), errsOf(`plot close * math.log(${E}) + rsi(close, 14) > 0 ? 1 : 0\nplot close`), 'exposant taggé sur base untagged ≡ jumeau effaçant log : MÊMES codes (le tag de l\'exposant est effacé, ni fuite ni sur-réjection)');
});

test('A9 R120-Z2 — RULING OWNER « × différencié » (miroir ÷ R99) : même-devise cross-base = covariance LÉGALE (⊤base, quote préservée) ; cross-devise et price×volume cross-base = gates VÉRIDIQUES', () => {
  // FINDING R120 [MED, divergence spec-gelée↔impl] : la spec (master :145 + asset-currency §3.4,
  // 3 textes) imposait « élargit par-composante, JAMAIS ErrDim » ; l'impl gatait TOUT concret≠
  // concret (pin de build jamais ratifié) avec un message MENTEUR (« dimensionnellement
  // indéfinie » pour P·V définie) — et l'incohérence covar : stat.covar([BTC],[ETH]) CLEAN vs le
  // produit manuel de la même quantité ErrDim. RULING : régime DIFFÉRENCIÉ — la forme covariance
  // (deux opérandes ancrés à la MÊME devise concrète) élargit la base et PRÉSERVE la quote (la
  // sûreté devise reste au ± aval) ; les pièges (devises ≠, quote absente d'un côté = money-flow
  // au mauvais prix, V² sans ancre) gatent avec le message véridique. Spec amendée [R120] ×5.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? '').join(' | ');
  const B = 'series("BTC-USD").close', Bo = 'series("BTC-USD").open', Bv = 'series("BTC-USD").volume';
  const E = 'series("ETH-USD").close', Eo = 'series("ETH-USD").open', Ev = 'series("ETH-USD").volume';
  const S = 'series("SOL-USD").close', So = 'series("SOL-USD").open', G = 'series("DOGE-USD").close', Go = 'series("DOGE-USD").open';
  const X = 'series("BTC-EUR").close', Xo = 'series("BTC-EUR").open', Y = 'series("ETH-EUR").close', Yo = 'series("ETH-EUR").open';
  const dB = `(${B} - ${Bo})`, dE = `(${E} - ${Eo})`, dS = `(${S} - ${So})`, dG = `(${G} - ${Go})`, dX = `(${X} - ${Xo})`, dY = `(${Y} - ${Yo})`;
  // ── LÉGAL : la forme covariance (même devise concrète des deux côtés) ──
  assert.deepEqual(errsOf(`plot ${dB} * ${dE}`), [], 'L1 terme de covariance Δ[BTC,USD]×Δ[ETH,USD] : LÉGAL (avant : ErrDim — la covariance manuelle était impossible)');
  assert.deepEqual(errsOf(`plot ${dB} * ${dE} + ${dS} * ${dG}`), [], 'L2 variance de portefeuille Σ(Δᵢ×Δⱼ) same-quote : les P²[⊤base,USD] s\'accumulent');
  assert.deepEqual(errsOf(`plot ema(${dB} * ${dE}, 5)`), [], 'L3 EWMA-covariance ema(Δ×Δ, n) : l\'estimateur RiskMetrics s\'écrit');
  assert.deepEqual(errsOf(`plot ${B} * ${E}`), [], 'L4 price×price cross-base same-quote → P²[⊤base,USD] : légal');
  assert.deepEqual(errsOf(`plot ${dB} * ${dE} > ${dS} * ${dG} ? 1 : 0`), [], 'L5 comparaison de termes same-quote : ⊤base réflexif, comparable');
  assert.deepEqual(errsOf(`plot ${B} / ${E}`), [], 'L6 miroir ÷ (ratio cross-base R99) : la symétrie ×/÷ restaurée — numérateur ET dénominateur de covar normalisée s\'écrivent');
  // ── GATES véridiques (fail-closed sur les pièges) ──
  assert.ok(errsOf(`plot ${B} * ${X}`).includes('ErrDim'), 'G1 price[BTC,USD]×price[BTC,EUR] : DEVISES ≠ → gate');
  assert.match(msgsOf(`plot ${B} * ${X}`), /DEVISES distinctes/, 'G1msg : le message nomme la VRAIE cause (avant : « dimensionnellement indéfinie » menteur)');
  assert.ok(errsOf(`plot ${B} * ${Ev}`).includes('ErrDim'), 'G2 price[BTC,USD]×volume[ETH] : le piège money-flow au mauvais prix → gate');
  assert.match(msgsOf(`plot ${B} * ${Ev}`), /ACTIFS distincts/, 'G2msg : véridique');
  assert.ok(errsOf(`plot ${Bv} * ${Ev}`).includes('ErrDim'), 'G3 volume[BTC]×volume[ETH] : sans ancre de quote → gate (covar de volumes = stat.covar, la voie déclarée)');
  assert.ok(errsOf(`plot ${dB} * ${dY}`).includes('ErrDim'), 'G4 Δ[BTC,USD]×Δ[ETH,EUR] : quotes ≠ → gate');
  assert.ok(errsOf(`plot ${dB} * ${dE} + ${dX} * ${dY}`).includes('ErrDim'), 'G5 le filet ± aval : P²[⊤base,USD] + P²[⊤base,EUR] → gate (la sûreté devise tient)');
  // ── CONTRÔLES (inchangés) ──
  assert.deepEqual(errsOf(`plot ${B} * ${Bv}`), [], 'C1 same-actif price×volume → pv[USD] : inchangé');
  assert.deepEqual(errsOf(`plot ${B} * ${Bo}`), [], 'C2 same-actif P²[BTC,USD] : inchangé');
  assert.ok(errsOf(`plot close * ${Ev}`).includes('ErrDim'), 'C3 implicite × volume concret : inchangé (gate)');
  assert.deepEqual(errsOf(`plot stat.covar([${B}, ${Bo}], [${E}, ${Eo}])`), [], 'C4 stat.covar : le widen réducteur ratifié inchangé — désormais COHÉRENT avec le produit manuel');
  assert.ok(errsOf(`plot ${B} + ${E}`).includes('ErrDim'), 'C5 le ± reste strict : BTC+ETH gate (la sûreté n\'a pas bougé)');
});

test('A9 R121-Z2 — le fabricant véridique R120 couvre l\'opérande IMPLICITE (le miroir du sentinel, leçon R117 au fabricant lui-même) ; discriminé par re-calcul à tags effacés', () => {
  // FINDING R121 [LOW véracité] : le fabricant R120 lisait l'asset BRUT (undefined pour
  // l'implicite du chart) pendant que tagDimResult substitue le sentinel AVANT de gater —
  // `close × series(...)` (la forme la plus courante) recevait ENCORE « dimensionnellement
  // indéfinie ». Fix : re-calcul mulClass/divClass à tags EFFACÉS (le produit NU se définit ⇒
  // la cause est l'ACTIF — jamais de mensonge inverse sur un vrai clash dimensionnel) + la
  // branche implicite dédiée. Le GATE était correct (fail-closed) — seul le diagnostic mentait.
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? '').join(' | ');
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  assert.match(msgsOf('plot close * series("ETH-USD").close'), /ACTIF IMPLICITE du chart/, 'implicite × price concret : message dédié (avant : générique menteur)');
  assert.match(msgsOf('plot close * series("ETH-USD").volume'), /ACTIF IMPLICITE du chart/, 'implicite × volume concret : idem');
  assert.match(msgsOf('plot close * series("BTC-EUR").close'), /ACTIF IMPLICITE du chart/, 'implicite × cross-devise : idem');
  assert.ok(!msgsOf('plot close * series("ETH-USD").close').includes('dimensionnellement'), 'le générique menteur est mort sur la colonne implicite');
  assert.ok(errsOf('plot close * series("ETH-USD").close').includes('ErrDim'), 'le gate lui-même : inchangé (fail-closed)');
  // les deux causes concrètes restent véridiques (R120)
  assert.match(msgsOf('plot series("BTC-USD").close * series("BTC-EUR").close'), /DEVISES distinctes/, 'concret×concret cross-devise : R120 inchangé');
  assert.match(msgsOf('plot series("BTC-USD").close * series("ETH-USD").volume'), /ACTIFS distincts/, 'concret×concret pv-piège : R120 inchangé');
});

// ── A9 R123-Z2 : arêtes RÉCIPROQUE/CHAÎNAGE du ÷ (§3.3 — ruling OQ-AC1 + chaînage triangulaire) ──
// 3 divergences spec↔impl figées (genre R120, audit normatif TOTAL) : (1) `1÷D-taggé` donnait
// un P⁻¹ à tag inversé — le ruling exige [ErrDim] à la source ; (2) `lit(1)÷fx` ne FLIPPAIT
// pas (ratio nu — l'inversion FX énumérée est la SEULE voie) ; (3) `fx[A/Q]÷fx[B/Q]` ne
// CHAÎNAIT pas (ratio nu — le cross-rate triangulaire ne convertissait pas sa propre cible).

test('A9 R123 — G : réciproque d\'un dim TAGGÉ = [ErrDim] VÉRIDIQUE (toutes formes)', () => {
  const G = [
    ['plot 1 / series("BTC-USD").close', 'price'],
    ['plot 1 / (series("BTC-USD").close - series("BTC-USD").open)', 'level'],
    ['plot 2 / series("BTC-USD").close', 'num≠1, même chemin'],
    ['plot 1 / series("BTC-USD").volume', 'volume taggé'],
    ['plot 1 / (series("BTC-USD").close * series("BTC-USD").open)', 'P² taggé'],
    ['plot (series("BTC-USD").close / series("ETH-USD").close) / series("BTC-USD").close', 'ratio ÷ price taggé (sans-dim non-lit)'],
  ];
  for (const [src, why] of G) {
    const errs = compile(src).errs;
    assert.ok(errs.some((d) => d.code === 'ErrDim'), `${why} : ErrDim — ${src}`);
    assert.ok(errs.some((d) => /RÉCIPROQUE/.test(d.message ?? '')), `${why} : message véridique — ${src}`);
  }
});

test('A9 R123 — L : implicite/mono-actif permissif INTACT (D⁻¹ nu, master §8.5c)', () => {
  for (const src of ['plot 1 / close', 'plot 1 / hl2', 'plot 1 / (1 / close)', 'plot close / (1 / close)']) {
    assert.deepEqual(compile(src).errs, [], `attendu propre : ${src}`);
  }
});

test('A9 R123 — FX-FLIP : lit(1)÷fx[Q1/Q2] → fx[Q2/Q1] — la SEULE inversion', () => {
  const fxUE = '(series("BTC-USD").close / series("BTC-EUR").close)'; // fx[USD/EUR]
  // flip puis conversion ÷ (gate sur le NUMÉRATEUR du fx = la quote à convertir)
  assert.deepEqual(compile(`plot series("ETH-EUR").close / (1 / ${fxUE}) - series("ETH-USD").close`).errs, [], '÷ fx[EUR/USD] convertit EUR→USD');
  // flip puis conversion × (gate sur le DÉNOMINATEUR)
  assert.deepEqual(compile(`plot series("ETH-USD").close * (1 / ${fxUE}) - series("ETH-EUR").close`).errs, [], '× fx[EUR/USD] convertit USD→EUR');
  // double flip = identité
  assert.deepEqual(compile(`plot series("ETH-EUR").close * (1 / (1 / ${fxUE})) - series("ETH-USD").close`).errs, [], '1/(1/fx) ≡ fx');
  // `2 ÷ fx` N'EST PAS le flip (lit 1 seul — spec §3.3) : ratio nu, aucune conversion
  assert.deepEqual(compile(`plot series("ETH-EUR").close * (2 / ${fxUE}) - series("ETH-EUR").close`).errs, [], '2/fx = ratio nu (quote préservée)');
  // mismatch APRÈS flip = [ErrDim] VÉRIDIQUE (paire fx inadaptée, leçon-fabricant R121)
  const mm = compile(`plot (1 / ${fxUE}) * series("ETH-EUR").close`).errs;
  assert.ok(mm.some((d) => d.code === 'ErrDim'), 'fx[EUR/USD] × price[·,EUR] : mismatch');
  assert.ok(mm.some((d) => /paire fx INADAPTÉE/.test(d.message ?? '')), 'message véridique fx-mismatch');
  // algèbre directe : le flip n'arme QUE sur constVal 1
  const FX = { k: 'ratio', fx: { num: 'USD', den: 'EUR' } };
  assert.deepEqual(divClass({ kind: LIT(), constVal: 1 }, op(FX)).fx, { num: 'EUR', den: 'USD' }, 'flip direct');
  assert.equal(divClass({ kind: LIT(), constVal: 2 }, op(FX)).fx, undefined, '2÷fx : annotation droppée');
});

test('A9 R123 — CHAÎNAGE : fx[A/Q]÷fx[B/Q] → fx[A/B] (dénominateur partagé SEUL)', () => {
  const fxUE = '(series("BTC-USD").close / series("BTC-EUR").close)'; // fx[USD/EUR]
  const fxGE = '(series("SOL-GBP").close / series("SOL-EUR").close)'; // fx[GBP/EUR]
  const chain = `(${fxUE} / ${fxGE})`;                                // fx[USD/GBP]
  // la conversion INTENTIONNELLE marche (l'ex-SUR-réjection : ErrDim avant R123)
  assert.deepEqual(compile(`plot series("ADA-GBP").close * ${chain} - series("ADA-USD").close`).errs, [], 'conv GBP→USD via la chaîne');
  // le mis-tag est MORT (l'ex-SOUS-réjection : la conv gardait GBP en silence)
  assert.ok(compile(`plot series("ADA-GBP").close * ${chain} - series("ADA-GBP").close`).errs.some((d) => d.code === 'ErrDim'), 'la conv ne garde PLUS la quote source');
  // conversion ÷ aval aussi
  assert.deepEqual(compile(`plot series("ADA-USD").close / ${chain} - series("ADA-GBP").close`).errs, [], '÷ chaîne convertit USD→GBP');
  // même paire → fx[A/A] NORMALISÉ ratio nu
  const same = `(${fxUE} / (series("ETH-USD").close / series("ETH-EUR").close))`;
  assert.deepEqual(compile(`plot series("ADA-GBP").close * ${same} - series("ADA-GBP").close`).errs, [], 'fx[U/E]÷fx[U/E] = ratio nu');
  // pivot NUMÉRATEUR partagé : PAS énuméré (§3.3 : dénominateur seul) → ratio nu, absence délibérée
  const numShared = '((series("BTC-EUR").close / series("BTC-USD").close) / (series("SOL-EUR").close / series("SOL-GBP").close))';
  assert.deepEqual(compile(`plot series("ADA-GBP").close * ${numShared} - series("ADA-GBP").close`).errs, [], 'pivot num partagé = ratio nu (non énuméré)');
  // algèbre directe
  const mk = (n, d) => ({ k: 'ratio', fx: { num: n, den: d } });
  assert.deepEqual(divClass(op(mk('USD', 'EUR')), op(mk('GBP', 'EUR'))).fx, { num: 'USD', den: 'GBP' }, 'chaîne directe');
  assert.equal(divClass(op(mk('USD', 'EUR')), op(mk('USD', 'EUR'))).fx, undefined, 'même paire → nu');
  assert.equal(divClass(op(mk('EUR', 'USD')), op(mk('EUR', 'GBP'))).fx, undefined, 'pivot num → nu');
  // F31-R124 (mutant survivant MC2) : la cellule dén≠ ET num≠ — AUCUN pivot → ratio nu.
  // Le mutant garde→true fabriquait fx[USD/GBP] depuis (USD/EUR)÷(GBP/JPY) : une conversion
  // de devise FANTÔME que le witness end-to-end aurait FAUX-ACCEPTÉE.
  assert.equal(divClass(op(mk('USD', 'EUR')), op(mk('GBP', 'JPY'))).fx, undefined, 'dén≠ ET num≠ → ratio nu (aucun pivot)');
  const noPivot = '((series("BTC-USD").close / series("BTC-EUR").close) / (series("ETH-GBP").close / series("ETH-JPY").close))';
  assert.ok(compile(`plot series("ADA-GBP").close * ${noPivot} - series("ADA-USD").close`).errs.some((d) => d.code === 'ErrDim'), 'sans pivot : la pseudo-chaîne ne convertit RIEN (witness anti-MC2)');
});

// ── A9 R126-Z2 : TRANSPORT de l'annotation de PAIRE fx à travers les transforms ──
// FINDING [MED sous-réjection] : l'annotation fx (déclencheur ACTIF de conversion ×) survivait
// aux transforms qui DÉTRUISENT la nature-de-taux — pow(fx,2)/sqrt(fx) (jumeau fx×fx→num !),
// fx±lit (jumeau fx±fx→ratio !), prime blackScholes(fx) — et RÉ-ARMAIT la conversion :
// `price[B,EUR] × pow(fx[USD/EUR],2) − price[B,USD]` compilait à 0 diagnostic (valeur runtime
// = USD²·EUR⁻¹·BTC⁻¹, garbage). Fix twin-forcé : strip .fx à ces sites ; le KEEP-SET degré-1
// dim-neutre (×lit, abs, kernels, sélection nz/if, @clock) PORTE toujours (idiomes taux légitimes).

test('A9 R126 — HOLES : pow/sqrt/±lit/bs sur fx ne ré-arment PLUS la conversion (jumeaux fermés)', () => {
  const B = 'series("BTC-USD").close', X = 'series("BTC-EUR").close';
  const fx = `(${B} / ${X})`;
  const holes = [
    [`plot ${X} * math.pow(${fx}, 2) - ${B}`, 'pow(fx,2) ≡ fx×fx (jumeau ×)'],
    [`plot ${X} * math.sqrt(${fx}) - ${B}`, 'sqrt(fx) (degré ½)'],
    [`plot ${X} * (${fx} + 1) - ${B}`, 'fx+lit ≡ fx±fx (jumeau ±)'],
    [`plot ${X} * (1 - ${fx}) - ${B}`, 'lit−fx (ordre commuté)'],
    [`plot ${X} * fin.blackScholes(${fx}, ${fx}, 1, 0.02, 0.3).call - ${B}`, 'prime bs(fx) = magnitude'],
  ];
  for (const [src, why] of holes) {
    assert.ok(compile(src).errs.some((d) => d.code === 'ErrDim'), `${why} : la conversion ne s'arme plus — ${src}`);
  }
  // les jumeaux FERMÉS restent fermés (régression)
  assert.ok(compile(`plot ${X} * (${fx} * ${fx}) - ${B}`).errs.some((d) => d.code === 'ErrDim'), 'fx×fx→num : jumeau inchangé');
  assert.ok(compile(`plot ${X} * (${fx} + ${fx}) - ${B}`).errs.some((d) => d.code === 'ErrDim'), 'fx+fx→ratio : jumeau inchangé');
  // [R127] le FRÈRE du 34e : les RÉDUCTEURS non-préservants + % portaient .fx par 2 mécanismes
  // non audités par R126 (fall-through delta() ; rets (a)=>a) — change(fx,1) était CLEAN pendant
  // que son jumeau fermé fx−fx[1] gatait (le MÊME calcul). Droppent désormais :
  const reducerHoles = [
    [`plot ${X} * change(${fx}, 1) - ${B}`, 'change = Σλ:0 différence (jumeau fx−fx[n])'],
    [`plot ${X} * sum(${fx}, 2) - ${B}`, 'sum = Σλ≠1 accumulation (jumeau fx+fx)'],
    [`plot ${X} * cum(${fx}) - ${B}`, 'cum = Σ cumulative'],
    [`plot ${X} * stdev(${fx}, 5) - ${B}`, 'stdev = dispersion (magnitude)'],
    [`plot ${X} * (${fx} % 2) - ${B}`, '% = reste (famille ± via delta, non-degré-1)'],
  ];
  for (const [src, why] of reducerHoles) {
    assert.ok(compile(src).errs.some((d) => d.code === 'ErrDim'), `${why} : ne ré-arme plus — ${src}`);
  }
});

test('A9 R126 — KEEP-SET : les transports degré-1 dim-neutres PORTENT la paire (idiomes taux légitimes)', () => {
  const B = 'series("BTC-USD").close', X = 'series("BTC-EUR").close';
  const fx = `(${B} / ${X})`;
  const keeps = [
    [`plot ${X} * (2 * ${fx}) - ${B}`, 'scaling ×lit (taux ajusté, ex. 1−fee)'],
    [`plot ${X} * ema(${fx}, 5) - ${B}`, 'kernel ema (taux lissé)'],
    [`plot ${X} * math.abs(${fx}) - ${B}`, 'abs (magnitude, taux positif)'],
    [`plot ${X} * nz(${fx}, 1) - ${B}`, 'nz(fx, 1) (taux-ou-parité, sélection)'],
  ];
  for (const [src, why] of keeps) {
    assert.deepEqual(compile(src).errs, [], `${why} : conversion légitime intacte — ${src}`);
  }
  // le ride du tag A9 des DIMS reste intact (R112/R118 — le strip ne touche QUE la paire fx)
  assert.ok(compile('plot math.pow(series("BTC-USD").close, 2) + math.pow(series("ETH-USD").close, 2)').errs.some((d) => d.code === 'ErrDim'), 'pow(price,2) = P² ASSET-préservé (map^k consigné-1) : cross-base gate toujours');
  assert.ok(compile('plot math.sqrt(series("BTC-USD").close * series("BTC-USD").open) + math.sqrt(series("ETH-USD").close * series("ETH-USD").open)').errs.some((d) => d.code === 'ErrDim'), 'sqrt(P²) ride le tag : cross-base gate toujours');
  // [R127] keep-set élargi : extremum (un VRAI taux) et moyenne Σλ=1 restent PORTEURS —
  // le dé-partage de sum (strip) ne doit jamais mordre highest/lowest/avg
  assert.deepEqual(compile(`plot ${X} * highest(${fx}, 5) - ${B}`).errs, [], 'highest(fx) = extremum : porte (conversion légitime)');
  assert.deepEqual(compile(`plot ${X} * lowest(${fx}, 5) - ${B}`).errs, [], 'lowest(fx) : porte');
  assert.deepEqual(compile(`plot ${X} * avg(${fx}, 5) - ${B}`).errs, [], 'avg(fx) Σλ=1 : porte');
  // [R127] et les rides (B,Q) des surfaces fixées restent intacts (over-strip gardé)
  assert.ok(compile('plot change(series("BTC-USD").close, 1) + change(series("ETH-USD").close, 1)').errs.some((d) => d.code === 'ErrDim'), 'change(price) ride le tag : cross-base gate');
  assert.ok(compile('plot stdev(series("BTC-USD").close, 5) + stdev(series("ETH-USD").close, 5)').errs.some((d) => d.code === 'ErrDim'), 'stdev(price) ride le tag : cross-base gate');
});

test('A9 R128 — le pilier TABLE : les 2 routes de réduction sum/cum strippent .fx aussi (frère du 36e)', () => {
  // FINDING [MED] : R127 a fixé la route SÉRIE (sum/cum builtins) mais le pilier compute/table a
  // 2 routes de dispatch SÉPARÉES pour les mêmes verbes — aggReducer (groupBy.agg) et
  // monoReducerKind (rolling/expanding) — non patchées ⇒ Σ d'un vec de fx ré-armait la conversion.
  // Consolidé : les 8 sites de drop passent par dropFxPair (UNE source de vérité) — la classe close.
  const B = 'series("BTC-USD").close', X = 'series("BTC-EUR").close';
  const fx = `${B} / ${X}`;
  const tbl = `{ r: ${fx} }.toTable(8)`;
  const conv = (red) => `plot ${X} * (${red}) - ${B}`;
  // les 2 routes : sum/cum droppent (la conversion ne s'arme plus)
  assert.ok(compile(conv(`${tbl}.groupBy((row) -> 0, maxGroups: 1).agg((gp) -> { s: gp.r.sum() }).s[0]`)).errs.some((d) => d.code === 'ErrDim'), 'agg sum(fx) : ne ré-arme plus (route aggReducer)');
  assert.ok(compile(conv(`${tbl}.rolling(r, 4, sum)[0]`)).errs.some((d) => d.code === 'ErrDim'), 'rolling sum(fx) : ne ré-arme plus (route monoReducerKind)');
  assert.ok(compile(conv(`${tbl}.expanding(r, sum)[0]`)).errs.some((d) => d.code === 'ErrDim'), 'expanding sum(fx) = table cum : ne ré-arme plus');
  // mean (Σλ=1) et les order-stats restent PORTEURS sur les 2 routes (conversions légitimes)
  assert.deepEqual(compile(conv(`${tbl}.groupBy((row) -> 0, maxGroups: 1).agg((gp) -> { s: gp.r.mean() }).s[0]`)).errs, [], 'agg mean(fx) Σλ=1 : porte');
  assert.deepEqual(compile(conv(`${tbl}.rolling(r, 4, mean)[0]`)).errs, [], 'rolling mean(fx) : porte');
  // le ride du tag (B,Q) des DIMS reste intact sur ces routes (seul .fx tombe)
  assert.ok(compile(`plot ({ p: series("BTC-USD").close }.toTable(8).rolling(p, 4, sum)[0]) + ({ p: series("ETH-USD").close }.toTable(8).rolling(p, 4, sum)[0])`).errs.some((d) => d.code === 'ErrDim'), 'rolling sum(price) ride le tag : cross-base gate');
});

test('R130 — véracité (axe DÉCIMAL) : dec-prix-runtime + dec-prix-runtime nomme le bon PLAN (pas « dimensions incompatibles »)', () => {
  // Vraie sémantique (spec A11) : le décimal est CONST-plane en ANALYSE — `toDecimal(série)` est
  // refusé au LOWERING (« plan CONST seulement », decimal.test §221) ; l'ANALYSE calcule en f64
  // (indicateurs, equity/PnL) et l'arithmétique décimale EXACTE runtime vit dans le plan APP
  // (fills/soldes/ordres). Le message infer nomme donc le PLAN, il ne recommande PAS d'idiome
  // décimal-runtime (mon ancien conseil « toDecimal(hl2) » était FAUX — il ne descend pas non plus).
  const D = 'toDecimal(series("BTC-USD").close, 2)';
  const m = compile(`plot ${D} + ${D}`);
  assert.ok(m.errs.some((d) => d.code === 'ErrDim'), 'ErrDim (arithmétique décimale runtime en ANALYSE)');
  assert.doesNotMatch(m.errs[0]?.message ?? '', /dimensions incompatibles/, 'ne ment plus (dims ÉGALES)');
  assert.match(m.errs[0]?.message ?? '', /plan APP|f64/, 'nomme le bon plan (APP / f64), pas un idiome cassé');
  assert.doesNotMatch(m.errs[0]?.message ?? '', /toDecimal\(hl2/, 'ne recommande PLUS l’idiome cassé toDecimal(hl2)');
  // l'idiome runtime CORRECT en ANALYSE = f64 direct (les décimaux runtime ne descendent pas)
  assert.deepEqual(compile('plot (series("BTC-USD").high + series("BTC-USD").low) / 2').errs, [], 'moyenne de prix runtime = f64 : CLEAN + lowerable');
  // le gate A9 garde sa priorité sur le décimal cross-actif
  assert.match(compile(`plot ${D} + toDecimal(series("ETH-USD").close, 2)`).errs[0]?.message ?? '', /ACTIFS\/DEVISES distincts/, 'cross-base décimal : message A9');
  assert.ok(compile(`plot ${D} + series("BTC-USD").close`).errs.some((d) => d.code === 'ErrRepr'), 'dec + f64 : ErrRepr');
});

test('A9 R129 — véracité des remèdes : aucun message ne nomme asofAlign (non-appelable en Flux)', () => {
  // FINDING [LOW véracité, classe R121] : 13 messages de mismatch A9 conseillaient « aligner les
  // séries (asofAlign) » — mais asofAlign est une fonction HÔTE (asof.ts, §8.5b), PAS un builtin
  // Flux (`plot asofAlign(x)` → ErrUnbound) ; et pour un mismatch d'ACTIF l'alignement TEMPOREL
  // n'est de toute façon pas le remède. Remède véridique = × fx (conversion de devise, bâtie R123-R128).
  const msgsOf = (s) => compile(s).errs.map((d) => d.message ?? '').join(' | ');
  const surfaces = [
    'plot series("BTC-USD").close + series("ETH-USD").close',                          // ± affine
    'mark series("BTC-USD").close > series("ETH-USD").close',                           // cmpOrd
    'mark series("BTC-USD").close == series("ETH-USD").close',                          // cmpEq
    'plot series("BTC-USD").close % series("ETH-USD").close',                           // %
    'fill series("BTC-USD").close .. series("ETH-USD").close',                          // fill bande
    'plot math.atan2(series("BTC-USD").close, series("ETH-EUR").close)',                // atan2
  ];
  for (const src of surfaces) {
    const m = msgsOf(src);
    assert.doesNotMatch(m, /asofAlign/, `aucun asofAlign non-appelable — ${src}`);
  }
  // asofAlign reste ErrUnbound en surface (le remède supprimé pointait dans le vide)
  assert.ok(compile('plot asofAlign(series("BTC-USD").close)').errs.some((d) => d.code === 'ErrUnbound'), 'asofAlign : non-appelable en Flux (confirme le motif du finding)');
  // le remède véridique EST nommé (× fx) sur au moins le ± cross-actif
  assert.match(msgsOf('plot series("BTC-USD").close + series("ETH-USD").close'), /× fx/, 'le remède actionnable (× fx) est nommé');
});

test('A9 DURCI ⊤-widen (ruling owner) — ⊤ + actif RÉEL gate au ±/cmp ; ⊤+⊤ et sentinelle préservés ; ÷ permissif', () => {
  // Ruling owner : la permissivité du ⊤ au ± ouvrait un mix silencieux (`nz(BTC,ETH)+ETH` — le
  // ⊤ pouvait être ≠ de l'actif ajouté). assetCompat gate désormais un widen UNE-FACE face à un
  // actif RÉEL (base OU quote) ; restent permissifs : ⊤+⊤ (deux inconnus), concret+même, et un ⊤
  // complété par une SENTINELLE (implicite qui se reconstruit). Le ÷ n'utilise pas assetCompat.
  const errsOf = (s) => compile(s).errs.map((d) => d.code ?? String(d));
  const B = 'series("BTC-USD").close', E = 'series("ETH-USD").close', S = 'series("SOL-USD").close', X = 'series("BTC-EUR").close';
  const gate = (s) => assert.ok(errsOf(s).includes('ErrDim'), `GATE attendu : ${s}`);
  const clean = (s) => assert.deepEqual(errsOf(s), [], `CLEAN attendu : ${s}`);
  // (1) LE TROU FERMÉ : ⊤base (join explicite d'actifs ≠) + actif RÉEL
  gate(`plot nz(${B}, ${E}) + ${E}`);
  gate(`plot (close > 0 ? ${B} : ${E}) + ${S}`);
  gate(`plot [${B}, ${E}][0] + ${E}`);
  gate(`plot nz(${B}, ${E}) > ${E} ? 1 : 0`); // cmpOrd aussi (assetCompat partagé)
  gate(`plot nz(${B}, ${E}) == ${E} ? 1 : 0`); // cmpEq aussi
  // même classe : covariance R120 (var concret + cov ⊤base) — indissociable au niveau du type
  gate(`plot (${B}-series("BTC-USD").open)*(${B}-series("BTC-USD").open) + (${B}-series("BTC-USD").open)*(${E}-series("ETH-USD").open)`);
  // (2) quote-widen une-face (miroir de la base)
  gate(`plot nz(${B}, ${X}) + ${B}`); // {⊤quote,USD-vs-EUR} + USD réel
  // (2b) TROU #baseccy fermé (revue adversariale) : un ⊤quote sur fiats RÉELS ne se blanchit PAS
  // contre la devise-DÉFAUT d'un actif réel (series("BTC")=price[BTC,#baseccy]) — le #baseccy n'est
  // sentinelle-permissive QUE dans un tag FRAGMENT de chart (R71), pas dans un tag d'actif réel.
  gate(`plot nz(${B}, ${X}) + series("BTC").close`); // {BTC,⊤quote} + {BTC,#baseccy} : mix cross-devise
  gate(`plot nz(${B}, series("BTC-JPY").close) + series("BTC").close`); // idem, JPY
  gate(`plot close + series("BTC").close`); // implicite ABSENT vs {BTC,#baseccy} réel : gate (inchangé)
  // (3) PRÉSERVÉS : ⊤+⊤ (portefeuille), concret+même, sentinelle/implicite, fallbacks
  clean(`plot (${B}-series("BTC-USD").open)*(${E}-series("ETH-USD").open) + (${S}-series("SOL-USD").open)*(series("DOGE-USD").close-series("DOGE-USD").open)`); // cov+cov ⊤+⊤
  clean(`plot (${B}*series("BTC-USD").volume) + (${E}*series("ETH-USD").volume)`); // pv+pv ⊤base fongible
  clean(`plot ${B} + ${B}`); // concret même
  clean(`plot close + close`); // implicite mono-actif
  clean(`plot nz(${B}, ${E})`); // le widen SEUL reste utilisable
  clean(`plot nz(${B}, ${E}) / ${S}`); // en ratio (÷)
  clean(`plot nz(${B}, 0)`); // fallback scalaire
  clean(`plot nz(close, ${B})`); // implicite + concret (usage courant — l'implicite reste permissif au ÷/nz)
  // (4) ÷ reste permissif (n'utilise pas assetCompat)
  clean(`plot ${B} / ${E}`);
  clean(`plot nz(${B}, ${E}) / ${E}`);
  // (5) les gates DIRECTS existants inchangés (mix accidentel, jamais un join explicite)
  gate(`plot ${B} + ${E}`);
  gate(`plot ${B} + ${X}`);
});

test('A9 R124 — fabricant fx : le 1er disjoint (dim ÷/× fx) asservi aussi (mutant survivant MJ-1st)', () => {
  // F32-R124 : les messages du chemin dim-op-fx étaient CORRECTS mais non pinnés (seul le
  // 2e disjoint fx×dim l'était) — une régression au générique passait sans détection.
  const fxEG = '(series("SOL-EUR").close / series("SOL-GBP").close)'; // fx[EUR/GBP]
  const mmDiv = compile(`plot series("BTC-USD").close / ${fxEG}`).errs;
  assert.ok(mmDiv.some((d) => d.code === 'ErrDim'), '÷ fx inadaptée : gate');
  assert.ok(mmDiv.some((d) => /paire fx INADAPTÉE/.test(d.message ?? '') && /NUMÉRATEUR/.test(d.message ?? '')), '÷ : le NUMÉRATEUR nommé');
  const mmMul = compile(`plot series("BTC-USD").close * ${fxEG}`).errs;
  assert.ok(mmMul.some((d) => d.code === 'ErrDim'), '× fx inadaptée : gate');
  assert.ok(mmMul.some((d) => /paire fx INADAPTÉE/.test(d.message ?? '') && /DÉNOMINATEUR/.test(d.message ?? '')), '× : le DÉNOMINATEUR nommé');
  // frère de classe (mon fabricant RÉCIPROQUE) : le disjoint osc asservi lui aussi
  const oscR = compile('plot rsi(close, 14) / series("BTC-USD").close').errs;
  assert.ok(oscR.some((d) => d.code === 'ErrDim') && oscR.some((d) => /RÉCIPROQUE/.test(d.message ?? '')), 'osc ÷ price taggé : message véridique (disjoint osc)');
});
