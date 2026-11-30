// src/flux/lang/table-join.test.mjs — pilier CALCUL S6 : jointures (§3.6)
// (DESIGN-flux-compute §3.6 ; campagne flux-compute-impl).
//
// asofJoin/floorJoin : tri droit gaté (live∧réel, lanes épinglées) + chaîne ASCENDANTE
// écrasante cond = ok ∧ (clé_dr ≤ clé_g) — pick CANONIQUE kdb+ aj (la DERNIÈRE ligne à
// clé ≤, dernier ex æquo par stabilité (clé, slot)). windowJoin : membres [clé+lo, clé+hi],
// retenue = les maxInWindow de plus BAS rang droit (préfixe, T4), réducteurs §3.5 partagés
// (emitReducer). join equi : préfixe de matches par ligne gauche, F premiers rangs droits ;
// USING (clé droite non dupliquée) ; suffixe Right|Outer = droites non-matchées par rang.
// cross : paires vivantes des DEUX côtés (décision §2).
//   §1 asofJoin : exact/floor/warm-up sans match (vivante, droites na), time-gate
//   §2 floorJoin : clé numérique, doublons droits (pick = dernier ex æquo), ±∞/na
//   §3 windowJoin : fenêtre causale, retenue M par rang, réducteurs, hi>0 = ErrCausal
//   §4 join : Inner/Left/Right/Outer, fan-out F (Truncate), USING, cap ErrTotal
//   §5 cross : paires vivantes, cap
//   §6 erreurs : clés absentes/incompatibles, collisions de schéma, labels inconnus
//   §7 @clock lié ≡ inline ; §8 gate I7 wasm ; défs
// Run : node --test --experimental-strip-types src/flux/lang/table-join.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets, VEC_SORT_MAX } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';

// ── harnais (patron table-groupby.test.mjs) ─────────────────────────────────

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
function mkData(n, vals = null, { naAt = [], vols = null } = {}) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    time[i] = 1700000100 + i * 60;
    const v = vals ? vals[i] : 100 + ((i * 37) % 23) - ((i * 11) % 7);
    close[i] = naAt.includes(i) ? NaN : v;
    open[i] = v - 1; high[i] = v + 2; low[i] = v - 3;
    volume[i] = vols ? vols[i] : 1000 + ((i * 13) % 29);
  }
  return { time, open, high, low, close, volume };
}
const col = (r, s, c) => r.sinks[s].columns[c];
const eqNa = (got, want, msg) => {
  if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `${msg} — na attendu, reçu ${got}`);
  else assert.equal(got, want, msg);
};

// ── référence JS §3.6 ───────────────────────────────────────────────────────

/** fenêtre {t, c, v}[n] à la barre b (slots chronologiques ; time = colonne t). */
function winAt(data, n, b, fields = { t: 'time', c: 'close', v: 'volume' }) {
  const rows = [];
  for (let k = 0; k < n; k++) {
    const src = b - (n - 1 - k);
    const liveB = src >= 0;
    const row = { live: liveB ? 1 : 0, slot: k };
    for (const [nm, f] of Object.entries(fields)) row[nm] = liveB ? data[f][src] : NaN;
    rows.push(row);
  }
  return rows;
}
/** pick as-of/floor canonique : parmi les droites vivantes à clé réelle ≤ kl, la plus
 * GRANDE clé, dernier ex æquo par rang. Rend la ligne, ou null. */
function floorPick(rightRows, keyOf, kl) {
  if (Number.isNaN(kl)) return null;
  let best = null;
  for (const r of rightRows) {
    if (!r.live) continue;
    const rk = keyOf(r);
    if (Number.isNaN(rk) || !(rk <= kl)) continue;
    if (best === null || rk > keyOf(best) || (rk === keyOf(best) && r.slot > best.slot)) best = r;
  }
  return best;
}

// ── §1 asofJoin ─────────────────────────────────────────────────────────────

test('S6 §1 — asofJoin : pick exact/flooré, warm-up sans match VIVANT (droites na), live/count gauches', () => {
  const data = mkData(10);
  const r = runBoth(dagOf([
    'l = {t: time, c: close}.toTable(4)',
    'rt = {t: time, px: open}.toTable(2)',
    'j = l.asofJoin(rt, key: t, take: px)',
    'plot j.c[0], j.px[0], j.px[2], j.px[3], j.count',
  ].join('\n')), data, 'asof');
  for (let b = 0; b < 10; b++) {
    const L = winAt(data, 4, b, { t: 'time', c: 'close' });
    const Rr = winAt(data, 2, b, { t: 'time', px: 'open' });
    for (const [ci, p] of [[1, 0], [2, 2], [3, 3]]) {
      const pick = L[p].live ? floorPick(Rr, (x) => x.t, L[p].t) : null;
      eqNa(col(r, 0, ci)[b], pick ? pick.px : NaN, `px[${p}] barre ${b} (fenêtre droite plus COURTE ⇒ vieux slots sans match, VIVANTS à px na)`);
    }
    eqNa(col(r, 0, 0)[b], L[0].live ? L[0].c : NaN, `c[0] barre ${b} (colonnes gauches intactes)`);
    assert.equal(col(r, 0, 4)[b], Math.min(b + 1, 4), `count barre ${b} = count GAUCHE (recompté)`);
  }
});

test('S6 §1b — asofJoin : gate de clé TEMPS (les deux côtés), take multiple, collision de schéma', () => {
  const T = 'l = {t: time, c: close}.toTable(3)\nrt = {t: time, px: open, q: volume}.toTable(3)';
  const ok = compile(`${T}\nj = l.asofJoin(rt, key: t, take: [px, q])\nplot j.px[0], j.q[0]`);
  assert.deepEqual(ok.errs, [], 'take: [px, q] multiple admis');
  assert.match(errsOf('l = {k: close, c: close}.toTable(3)\nrt = {k: close, px: open}.toTable(3)\nj = l.asofJoin(rt, key: k, take: px)\nplot j.count'), /TEMPS|ErrRepr/);
  assert.match(errsOf(`${T}\nj = l.asofJoin(rt, key: t, take: c)\nplot j.count`), /absent du schéma DROIT/);
  assert.match(errsOf(`${T}\nj = l.asofJoin(rt, key: t, take: px, carry: KeepFirst)\nplot j.count`), /KeepLast/);
  assert.match(errsOf('l = {t: time, px: close}.toTable(3)\nrt = {t: time, px: open}.toTable(3)\nj = l.asofJoin(rt, key: t, take: px)\nplot j.count'), /déjà au schéma GAUCHE/);
});

// ── §2 floorJoin ────────────────────────────────────────────────────────────

test('S6 §2 — floorJoin : range-lookup numérique, DOUBLONS droits (pick = dernier ex æquo), na/tombales exclues', () => {
  const vals = [10, 20, 20, 30, 15, 25, 20, 35];
  const vols = [1, 2, 3, 4, 5, 6, 7, 8];
  const data = mkData(8, vals, { vols, naAt: [4] });
  const r = runBoth(dagOf([
    'l = {k: close, c: open}.toTable(3)',
    'rt = {k: close, tier: volume}.toTable(6)',
    'j = l.floorJoin(rt, key: k, take: tier)',
    'plot j.tier[0], j.tier[1], j.tier[2], j.count',
  ].join('\n')), data, 'floor');
  for (let b = 0; b < 8; b++) {
    const L = winAt(data, 3, b, { k: 'close' });
    const Rr = winAt(data, 6, b, { k: 'close', tier: 'volume' });
    for (let p = 0; p < 3; p++) {
      const pick = floorPick(Rr, (x) => x.k, L[p].k);
      eqNa(col(r, 0, p)[b], pick ? pick.tier : NaN, `tier[${p}] barre ${b} (doublons ⇒ le DERNIER par rang gagne)`);
    }
    assert.equal(col(r, 0, 3)[b], Math.min(b + 1, 3), `count barre ${b}`);
  }
});

// ── §3 windowJoin ───────────────────────────────────────────────────────────

test('S6 §3 — windowJoin : fenêtre causale [clé+lo, clé+hi], retenue maxInWindow par rang, réducteurs §3.5', () => {
  const data = mkData(10);
  const r = runBoth(dagOf([
    'l = {t: time, c: close}.toTable(3)',
    'rt = {t: time, v: volume}.toTable(6)',
    'j = l.windowJoin(rt, key: t, lo: -120, hi: 0, agg: (g) -> { n: g.count(), s: g.v.sum(), md: g.v.median() }, maxInWindow: 2)',
    'plot j.n[2], j.s[2], j.md[2], j.count',
  ].join('\n')), data, 'wjoin');
  for (let b = 0; b < 10; b++) {
    const L = winAt(data, 3, b, { t: 'time' });
    const Rr = winAt(data, 6, b, { t: 'time', v: 'volume' });
    const i = 2;
    if (!L[i].live) { assert.ok(Number.isNaN(col(r, 0, 0)[b]), `n barre ${b} morte`); continue; }
    const members = Rr.filter((x) => x.live && !Number.isNaN(x.t) && x.t >= L[i].t - 120 && x.t <= L[i].t + 0);
    const kept = members.slice(0, 2); // les 2 de plus bas rang droit (T4 Truncate)
    eqNa(col(r, 0, 0)[b], kept.length, `n barre ${b}`);
    eqNa(col(r, 0, 1)[b], kept.reduce((a, x) => a + x.v, 0), `s barre ${b}`);
    const sortedV = kept.map((x) => x.v).sort((a, c) => a - c);
    const h = (sortedV.length - 1) * 0.5, lo2 = Math.floor(h), hi2 = Math.ceil(h), frac = h - lo2;
    eqNa(col(r, 0, 2)[b], kept.length === 0 ? NaN : (frac === 0 ? sortedV[lo2] : sortedV[lo2] + frac * (sortedV[hi2] - sortedV[lo2])), `md barre ${b} (borne = maxInWindow, PAS de maxPerGroup)`);
    assert.equal(col(r, 0, 3)[b], Math.min(b + 1, 3), `count barre ${b}`);
  }
});

test('S6 §3b — windowJoin : hi > 0 = [ErrCausal] TOUJOURS ; lo > hi ; maxInWindow absent = ErrState ; maxPerGroup interdit', () => {
  const T = 'l = {t: time, c: close}.toTable(3)\nrt = {t: time, v: volume}.toTable(3)';
  assert.match(errsOf(`${T}\nj = l.windowJoin(rt, key: t, lo: -60, hi: 60, agg: (g) -> { n: g.count() }, maxInWindow: 2)\nplot j.count`), /ErrCausal.*FUTUR/);
  assert.match(errsOf(`${T}\nj = l.windowJoin(rt, key: t, lo: 0, hi: -60, agg: (g) -> { n: g.count() }, maxInWindow: 2)\nplot j.count`), /lo.*hi|vide/);
  assert.match(errsOf(`${T}\nj = l.windowJoin(rt, key: t, lo: -60, hi: 0, agg: (g) -> { n: g.count() })\nplot j.count`), /ErrState.*maxInWindow/);
  assert.match(errsOf(`${T}\nj = l.windowJoin(rt, key: t, lo: -60, hi: 0, agg: (g) -> { m: g.v.median(maxPerGroup: 3) }, maxInWindow: 2)\nplot j.count`), /maxInWindow.*pas de maxPerGroup/);
});

// ── §4 join equi ────────────────────────────────────────────────────────────

/** référence equi : matches d'une ligne gauche = droites vivantes de clé réelle égale, F premiers rangs. */
function eqMatches(Rr, keyOf, kl, F) {
  if (Number.isNaN(kl)) return [];
  return Rr.filter((x) => x.live && keyOf(x) === kl).slice(0, F);
}

test('S6 §4 — join Inner/Left : fan-out F=2, USING (clé unique), Truncate au rang, warm-up Left vivant', () => {
  const vals = [5, 2, 5, 5, 2, 5, 9, 5];
  const vols = [10, 20, 30, 40, 50, 60, 70, 80];
  const data = mkData(8, vals, { vols });
  const r = runBoth(dagOf([
    'l = {k: close, c: open}.toTable(2)',
    'rt = {k: close, v: volume}.toTable(5)',
    'ji = l.join(rt, key: k, maxFanout: 2)',
    'jl = l.join(rt, key: k, maxFanout: 2, kind: Left)',
    'plot ji.k[0], ji.v[0], ji.v[1], ji.count, jl.v[0], jl.count',
  ].join('\n')), data, 'equi');
  for (let b = 0; b < 8; b++) {
    const L = winAt(data, 2, b, { k: 'close', c: 'open' });
    const Rr = winAt(data, 5, b, { k: 'close', v: 'volume' });
    // slots (i, f) : i-majeur — slot 0 = (0,0), slot 1 = (0,1)
    const m0 = L[0].live ? eqMatches(Rr, (x) => x.k, L[0].k, 2) : [];
    eqNa(col(r, 0, 0)[b], L[0].live && m0.length > 0 ? L[0].k : NaN, `ji.k[0] barre ${b} (Inner : vivant ssi match)`);
    eqNa(col(r, 0, 1)[b], m0.length > 0 ? m0[0].v : NaN, `ji.v[0] barre ${b} (1er rang droit)`);
    eqNa(col(r, 0, 2)[b], m0.length > 1 ? m0[1].v : NaN, `ji.v[1] barre ${b} (2e rang — Truncate au-delà)`);
    let cnt = 0;
    for (const li of L) { if (li.live) cnt += eqMatches(Rr, (x) => x.k, li.k, 2).length; }
    assert.equal(col(r, 0, 3)[b], cnt, `ji.count barre ${b}`);
    eqNa(col(r, 0, 4)[b], m0.length > 0 ? m0[0].v : NaN, `jl.v[0] barre ${b} (Left : v na si aucun match)`);
    let cntL = 0;
    for (const li of L) { if (li.live) cntL += Math.max(1, eqMatches(Rr, (x) => x.k, li.k, 2).length); }
    assert.equal(col(r, 0, 5)[b], cntL, `jl.count barre ${b} (chaque gauche vivante compte)`);
  }
});

test('S6 §4b — join Right/Outer : suffixe des droites NON-matchées par rang ; caps ErrTotal ; USING coalesce', () => {
  const vals = [5, 2, 7, 5, 2, 7, 9, 5];
  const vols = [10, 20, 30, 40, 50, 60, 70, 80];
  const data = mkData(8, vals, { vols });
  const r = runBoth(dagOf([
    'l = {k: close, c: open}.toTable(2)',
    'rt = {k: close, v: volume}.toTable(3)',
    'jo = l.join(rt, key: k, maxFanout: 1, kind: Outer)',
    // slots : (0,0), (1,0), suffixe r=0..2 → 5 lignes ; k du suffixe = clé DROITE (coalesce)
    'plot jo.k[2], jo.k[3], jo.k[4], jo.v[2], jo.count',
  ].join('\n')), data, 'outer');
  for (let b = 0; b < 8; b++) {
    const L = winAt(data, 2, b, { k: 'close' });
    const Rr = winAt(data, 3, b, { k: 'close', v: 'volume' });
    const liveKeys = L.filter((x) => x.live && !Number.isNaN(x.k)).map((x) => x.k);
    const unmatched = Rr.filter((x) => x.live && !liveKeys.includes(x.k));
    for (let s = 0; s < 3; s++) {
      const u = Rr[s].live && !liveKeys.includes(Rr[s].k) ? Rr[s] : null;
      eqNa(col(r, 0, s)[b], u ? u.k : NaN, `jo.k[suffixe ${s}] barre ${b} (clé = valeur DROITE, coalesce USING)`);
      if (s === 0) eqNa(col(r, 0, 3)[b], u ? u.v : NaN, `jo.v[suffixe 0] barre ${b}`);
    }
    let cnt = 0;
    for (const li of L) { if (li.live) cnt += 1; } // Outer : chaque gauche vivante (F=1)
    cnt += unmatched.length;
    assert.equal(col(r, 0, 4)[b], cnt, `jo.count barre ${b}`);
  }
  assert.match(errsOf('l = {k: close}.toTable(30)\nrt = {k: close, v: volume}.toTable(30)\nj = l.join(rt, key: k, maxFanout: 400)\nplot j.count'), /ErrTotal.*N_max/);
  // kind de la clé jointe. [DURCI ⊤-widen] : un join décide l'appariement par ÉGALITÉ de clé
  // ([CmpEq], §3.6c) — joindre une clé BTC concrète avec une clé ⊤base (concat BTC+ETH) est
  // AMBIGU (le ⊤ pourrait être ≠ BTC ⇒ des appariements de prix fortuits cross-actif) : GATE.
  // Sur clés COMPATIBLES (même actif), Inner/Left = clé gauche exacte ; Right/Outer = ⊔ des deux
  // (= la même, ⊔ de compatibles) — l'élargissement d'actif du ⊔ n'est plus atteignable (le seul
  // chemin — clés cross-actif — gate), cohérent avec la doctrine ± durcie.
  const joinSrc = (kind, right) => [
    'bt = {k: series("BTC-USD").close, v: volume}.toTable(2)',
    right,
    `j = bt.join(rt, key: k, maxFanout: 1${kind ? `, kind: ${kind}` : ''})`,
    'plot j.count',
  ].join('\n');
  const R_MIX = 'rt = {k: series("BTC-USD").close, w: open}.toTable(2).concat({k: series("ETH-USD").close, w: open}.toTable(2))'; // clé ⊤base
  const R_BTC = 'rt = {k: series("BTC-USD").close, w: open}.toTable(2)'; // clé BTC compatible
  assert.ok(compile(joinSrc('Outer', R_MIX)).errs.some((d) => d.code === 'ErrDim'), '[DURCI] join Outer sur clé ⊤base (concat BTC+ETH) × BTC : GATE (égalité de clé ambiguë)');
  const kindOfJ = (kind) => { const { inf, errs } = compile(joinSrc(kind, R_BTC)); assert.deepEqual(errs, [], `infer clé compatible : ${kind || 'Inner'}`); return inf.summary.find((s) => s.startsWith('j: ')); };
  assert.ok(kindOfJ('').includes('k: vec(price[BTC,USD]'), `Inner : clé gauche exacte — ${kindOfJ('')}`);
  assert.ok(kindOfJ('Outer').includes('k: vec(price[BTC,USD]'), `Outer : clé ⊔ de compatibles = BTC (l'élargissement cross-actif est gaté) — ${kindOfJ('Outer')}`);
});

// ── §5 cross ────────────────────────────────────────────────────────────────

test('S6 §5 — cross : paires vivantes des DEUX côtés (décision §2), cap Ng×Nr, ErrTotal au-delà', () => {
  const data = mkData(6);
  const r = runBoth(dagOf([
    'l = {c: close}.toTable(2)',
    'rt = {v: volume}.toTable(3)',
    'x = l.cross(rt)',
    'plot x.c[0], x.v[0], x.count',
  ].join('\n')), data, 'cross');
  for (let b = 0; b < 6; b++) {
    const nl = Math.min(b + 1, 2), nr = Math.min(b + 1, 3);
    assert.equal(col(r, 0, 2)[b], nl * nr, `count barre ${b} = vivantes_g × vivantes_d`);
    // slot 0 = (ligne g 0, ligne d 0) : vivant ssi les deux vivantes
    const lLive = b >= 1, rLive = b >= 2;
    eqNa(col(r, 0, 0)[b], lLive && rLive ? data.close[b - 1] : NaN, `c[0] barre ${b}`);
    eqNa(col(r, 0, 1)[b], lLive && rLive ? data.volume[b - 2] : NaN, `v[0] barre ${b}`);
  }
  assert.match(errsOf('l = {c: close}.toTable(400)\nrt = {v: volume}.toTable(30)\nx = l.cross(rt)\nplot x.count'), /ErrTotal.*N_max/);
});

// ── §6 erreurs communes ─────────────────────────────────────────────────────

test('S6 §6 — clés/labels/collisions : miroirs infer', () => {
  const T = 'l = {t: time, c: close}.toTable(3)\nrt = {t: time, px: open}.toTable(3)';
  assert.match(errsOf(`${T}\nj = l.asofJoin(rt, key: z, take: px)\nplot j.count`), /absente du schéma/);
  assert.match(errsOf(`${T}\nj = l.asofJoin(rt, cle: t, take: px)\nplot j.count`), /inattendu/);
  assert.match(errsOf(`${T}\nj = l.join(rt, key: t, maxFanout: 2, kind: Full)\nplot j.count`), /Inner \| Left \| Right \| Outer/);
  assert.match(errsOf(`${T}\nj = l.join(rt, key: t)\nplot j.count`), /ErrState.*maxFanout/);
  assert.match(errsOf('l = {c: close}.toTable(3)\nj = l.cross(5)\nplot j.count'), /table DROITE/);
  // floorJoin clé cross-actif : la clause-tag de [CmpOrd] rejette
  assert.match(errsOf('l = {k: series("BTC-USD").close}.toTable(3)\nrt = {k: series("ETH-EUR").close, v: series("ETH-EUR").volume}.toTable(3)\nj = l.floorJoin(rt, key: k, take: v)\nplot j.count'), /ErrDim|CmpOrd/);
});

// ── §7 @clock ───────────────────────────────────────────────────────────────

test('S6 §7 — @clock : floorJoin sur récepteurs LIÉS ≡ inline (loi sampled à la déstructuration)', () => {
  const data = mkData(22);
  // records liés hors @, tables construites SOUS le même @ des deux côtés. Champs DÉRIVÉS
  // de close SEULEMENT : sous @, open/volume/time changent de SENS inline (open/volume/temps
  // d'UNITÉ ≠ dernier-échantillon) — la loi sampled-à-la-déstructuration ne parle que de la
  // déstructuration, pas de ces resémantisations (précédent S4 §6, champs close-flavored).
  const r = runBoth(dagOf([
    'r1 = {k: close, c: close + 1}',
    'r2 = {k: close, px: close * 2}',
    'plot (r1.toTable(2).floorJoin(r2.toTable(3), key: k, take: px)).px[0] @ "5m", ({k: close, c: close + 1}.toTable(2).floorJoin({k: close, px: close * 2}.toTable(3), key: k, take: px)).px[0] @ "5m"',
  ].join('\n')), data, '@floor');
  for (let i = 0; i < 22; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `lié ≡ inline (barre ${i})`);
  }
});

// ── §8 gate I7 + defs ───────────────────────────────────────────────────────

test('S6 §8 — gate I7 wasm §3.6 ; def multi-instancié', () => {
  const data = mkData(12);
  for (const src of [
    'l = {t: time, c: close}.toTable(3)\nrt = {t: time, px: open}.toTable(2)\nj = l.asofJoin(rt, key: t, take: px)\nplot j.px[0], j.count',
    'l = {k: close}.toTable(2)\nrt = {k: close, v: volume}.toTable(4)\nj = l.join(rt, key: k, maxFanout: 2, kind: Left)\nplot j.v[0], j.count',
    'l = {t: time}.toTable(2)\nrt = {t: time, v: volume}.toTable(4)\nj = l.windowJoin(rt, key: t, lo: -120, hi: 0, agg: (g) -> { s: g.v.sum() }, maxInWindow: 3)\nplot j.s[0], j.count',
  ]) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
  const r = runBoth(dagOf([
    'def last2(a, b) = a.floorJoin(b, key: k, take: v)',
    'l1 = {k: close, x: open}.toTable(2)',
    'rt = {k: close, v: volume}.toTable(3)',
    'j1 = last2(l1, rt)',
    'j2 = last2({k: close}.toTable(3), rt)',
    'plot j1.v[0], j2.v[0]',
  ].join('\n')), data, 'defs');
  for (let b = 0; b < 12; b++) {
    const Rr = winAt(data, 3, b, { k: 'close', v: 'volume' });
    const L1 = winAt(data, 2, b, { k: 'close' });
    const L2 = winAt(data, 3, b, { k: 'close' });
    const p1 = L1[0].live ? floorPick(Rr, (x) => x.k, L1[0].k) : null;
    const p2 = L2[0].live ? floorPick(Rr, (x) => x.k, L2[0].k) : null;
    eqNa(col(r, 0, 0)[b], p1 ? p1.v : NaN, `j1.v[0] barre ${b}`);
    eqNa(col(r, 0, 1)[b], p2 ? p2.v : NaN, `j2.v[0] barre ${b} (formes ≠, jamais l'ann périmée)`);
  }
});
