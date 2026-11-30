// ─────────────────────────────────────────────────────────────────────────────
// S13 — campagne de COMPLÉTION flux-compute (HANDOFF-flux-compute-completion.md) :
// les items d'enveloppe RÉALISABLES du sceau S1–S12, chacun A1-préservant (0 op
// runtime neuf, 0 diff wasm/interp/interp-live — bundles sur l'op-set gelé).
//
// §1 S13b bezierBbox EXACTE (racines de la dérivée quadratique — remplace le
//         polygone de contrôle conservatif, enveloppe item 8).
// §2 S13c fin.impliedVolPut — la variante PUT NATIVE (vega identique call/put ⇒
//         même Newton/seed, résidu bs().put − p ; enveloppe item 9).
// §3 S13d geom.nearestOnBezier — projection sur la polyline ÉCHANTILLONNÉE du
//         bezier (De Casteljau const-t miroir bezierLen + argmin projSeg miroir
//         nearestOnPath ; approximation documentée, pas le pied analytique).
// §4 S13e geom.hull — marche de JARVIS déroulée (le différé-enveloppe réalisé,
//         stack-free ; sous-ensemble CCW NA-paddé + count, n ≤ HULL_MAX=10).
// §5 S13a layout.treemap SQUARIFY réel (BHvW — l'esquisse rowId réalisée ;
//         n ≤ SQUARIFY_MAX=10, retombée slice-dice S10d au-delà, contrat
//         amendement #1 tenu aux deux chemins).
// ─────────────────────────────────────────────────────────────────────────────
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';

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
function mkData(n, vals = null) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    time[i] = 1700000100 + i * 60;
    const v = vals ? vals[i] : 100 + ((i * 37) % 23) - ((i * 11) % 7);
    close[i] = v; open[i] = v - 1; high[i] = v + 2; low[i] = v - 3;
    volume[i] = 1000 + ((i * 13) % 29);
  }
  return { time, open, high, low, close, volume };
}
const col = (r, s, c) => r.sinks[s].columns[c];
const eqNa = (got, want, msg) => {
  if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `${msg} — na attendu, reçu ${got}`);
  else assert.ok(Math.abs(got - want) < 1e-9, `${msg} — ${want} attendu, reçu ${got}`);
};
function kindOf(src, bind) {
  const { inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  return inf.summary.find((s) => s.startsWith(`${bind}: `));
}
function errsOf(src) {
  const { errs } = compile(src);
  assert.ok(errs.length > 0, `erreur d'infer attendue : ${src}`);
  return errs.map((d) => `${d.code} ${d.message}`).join(' | ');
}

// ── §1 S13b — bezierBbox EXACTE ─────────────────────────────────────────────

test('S13b §1 — bezierBbox EXACTE : renflement a=0 (le discriminant vs polygone de contrôle), racine quadratique a≠0', () => {
  // kind INCHANGÉ : rect{x,y,w,h} de num (A1 — même surface, seul le calcul se resserre)
  const s1 = kindOf('bb = geom.bezierBbox(geom.bezier({x: 0, y: 0}, {x: 0, y: 1}, {x: 1, y: 1}, {x: 1, y: 0}))\nplot bb.x', 'bb');
  assert.ok(s1.includes('x: num') && s1.includes('w: num'), `bezierBbox → rect{num} — reçu ${s1}`);
  const data = mkData(4);
  const r = runBoth(dagOf([
    // renflement : dérivée y LINÉAIRE (a = d0−2d1+d2 = 1−0−1 = 0) → t = −c/b = 0.5,
    // max-y = B(0.5) = 0.75 — le polygone de contrôle disait 1.0 (LE discriminant S13b) ;
    // en x les racines quadratiques tombent EXACTEMENT sur t = 0/1 → exclues STRICT
    'bu = geom.bezierBbox(geom.bezier({x: 0, y: 0}, {x: 0, y: 1}, {x: 1, y: 1}, {x: 1, y: 0}))',
    // quadratique PLEINE en x : a = 9, disc = 52 > 0, UNE racine dans (0,1) (t ≈ 0.3772,
    // l autre ≈ 1.178 exclue) → max-x = 2.021534977309429 (le polygone disait 4) ;
    // en y : racines t = 0/1 exclues strict → extrémités [0,3]
    'qd = geom.bezierBbox(geom.bezier({x: 0, y: 0}, {x: 4, y: 0}, {x: 1, y: 3}, {x: 0, y: 3}))',
    // l arche S10c (fixture historique) : h se RESSERRE à 1.5 (polygone : 2)
    'ar = geom.bezierBbox(geom.bezier({x: 0, y: 0}, {x: 1, y: 2}, {x: 3, y: 2}, {x: 4, y: 0}))',
    'plot bu.x, bu.y, bu.w, bu.h',
    'plot qd.x, qd.y, qd.w, qd.h',
    'plot ar.x, ar.y, ar.w, ar.h',
  ].join('\n')), data, 's13b-tight');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 0, 'renflement x');
  eqNa(col(r, 0, 1)[b], 0, 'renflement y');
  eqNa(col(r, 0, 2)[b], 1, 'renflement w (racines quadratiques à t=0/1 EXCLUES strict)');
  eqNa(col(r, 0, 3)[b], 0.75, 'renflement h = 0.75 EXACT (polygone de contrôle : 1.0)');
  eqNa(col(r, 1, 0)[b], 0, 'quadratique x');
  eqNa(col(r, 1, 1)[b], 0, 'quadratique y');
  eqNa(col(r, 1, 2)[b], 2.021534977309429, 'quadratique w = B(t≈0.3772) (polygone : 4)');
  eqNa(col(r, 1, 3)[b], 3, 'quadratique h (racines y à t=0/1 exclues → extrémités)');
  eqNa(col(r, 2, 0)[b], 0, 'arche x'); eqNa(col(r, 2, 1)[b], 0, 'arche y');
  eqNa(col(r, 2, 2)[b], 4, 'arche w (extrémités)');
  eqNa(col(r, 2, 3)[b], 1.5, 'arche h RESSERRÉE à 1.5 (polygone : 2)');
});

test('S13b §1b — bezierBbox dégénérés : point, ligne colinéaire, disc < 0, coordonnée na (dégradation PAR AXE)', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    'pt = geom.bezierBbox(geom.bezier({x: 2, y: 3}, {x: 2, y: 3}, {x: 2, y: 3}, {x: 2, y: 3}))', // a=b=c=0 : aucune racine
    'ln = geom.bezierBbox(geom.bezier({x: 0, y: 0}, {x: 1, y: 1}, {x: 2, y: 2}, {x: 3, y: 3}))', // a=0, b=0 : ligne
    'dn = geom.bezierBbox(geom.bezier({x: 0, y: 5}, {x: 1, y: 6}, {x: 1, y: 6}, {x: 2, y: 7}))', // disc = −4 < 0
    'sg = geom.invert({a: 1, b: 2, c: 2, d: 4, tx: 0, ty: 0})', // det = 0 → champs na
    'nb = geom.bezierBbox(geom.bezier({x: 0, y: 0}, {x: sg.a, y: 1}, {x: 1, y: 1}, {x: 1, y: 0}))', // c0.x na
    'plot pt.x, pt.w, pt.h, ln.x, ln.w, ln.h',
    'plot dn.x, dn.y, dn.w, dn.h',
    'plot nb.x, nb.y, nb.w, nb.h',
  ].join('\n')), data, 's13b-degen');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 2, 'point x'); eqNa(col(r, 0, 1)[b], 0, 'point w = 0'); eqNa(col(r, 0, 2)[b], 0, 'point h = 0');
  eqNa(col(r, 0, 3)[b], 0, 'ligne x'); eqNa(col(r, 0, 4)[b], 3, 'ligne w'); eqNa(col(r, 0, 5)[b], 3, 'ligne h');
  eqNa(col(r, 1, 0)[b], 0, 'disc<0 x'); eqNa(col(r, 1, 1)[b], 5, 'disc<0 y');
  eqNa(col(r, 1, 2)[b], 2, 'disc<0 w (extrémités seules)'); eqNa(col(r, 1, 3)[b], 2, 'disc<0 h');
  // c0.x na : l AXE X dégrade aux extrémités (bit() absorbe le na des coefficients → repli
  // p0, min/max A8 absorbent) ; l AXE Y reste EXACT (0.75) — indépendance par-axe
  eqNa(col(r, 2, 0)[b], 0, 'na : x extrémités');
  eqNa(col(r, 2, 1)[b], 0, 'na : y intact');
  eqNa(col(r, 2, 2)[b], 1, 'na : w extrémités (dégradation axe x seul)');
  eqNa(col(r, 2, 3)[b], 0.75, 'na : h EXACTE 0.75 (l axe y ne voit pas le na de x)');
});

test('S13b §1c — bezierBbox durci (fold NIT seal r1) : DEUX racines intérieures ouvertes, disc = 0 racine double', () => {
  const data = mkData(4);
  const r = runBoth(dagOf([
    // deux extrema INTÉRIEURS en x (a=10, disc=20, racines t≈0.2764/0.7236 TOUTES DEUX
    // dans (0,1) — les gates cQp ET cQm ouverts) : extrema ≈0.724/0.276 DANS [0,1] ⇒
    // bbox x = extrémités, mais le polygone de contrôle disait [−1,2] (w=3) — discriminant
    'tw = geom.bezierBbox(geom.bezier({x: 0, y: 0}, {x: 2, y: 1}, {x: 0 - 1, y: 1}, {x: 1, y: 0}))',
    // disc = 0 EXACT en x (deltas 1,−1,1 : a=4, b=−4, c=1) : racine DOUBLE t=0.5, tQp≡tQm
    // même candidat (min/max idempotent) ; y linéaire → h=0.75 (discrimine le polygone : 1)
    'db = geom.bezierBbox(geom.bezier({x: 0, y: 0}, {x: 1, y: 1}, {x: 0, y: 1}, {x: 1, y: 0}))',
    'plot tw.x, tw.y, tw.w, tw.h',
    'plot db.x, db.y, db.w, db.h',
  ].join('\n')), data, 's13b-hardening');
  const b = 2;
  eqNa(col(r, 0, 0)[b], 0, 'deux-racines x (extrema intérieurs ⊂ [0,1])');
  eqNa(col(r, 0, 2)[b], 1, 'deux-racines w = 1 (polygone : 3 — discriminant)');
  eqNa(col(r, 0, 3)[b], 0.75, 'deux-racines h');
  eqNa(col(r, 1, 0)[b], 0, 'racine-double x');
  eqNa(col(r, 1, 2)[b], 1, 'racine-double w (candidat unique 0.5 ⊂ [0,1])');
  eqNa(col(r, 1, 3)[b], 0.75, 'racine-double h = 0.75');
});

// ── §2 S13c — fin.impliedVolPut ─────────────────────────────────────────────

test('S13c §2 — impliedVolPut : kinds jumeaux, gates propres (famille de prix, t/r sans-dim, plafond 64)', () => {
  const s1 = kindOf('iv = fin.impliedVolPut(close, close, open, 1, 0.05, 8)\nplot iv.converged', 'iv');
  assert.ok(s1.includes('sigma: num') && s1.includes('converged: signal'), `impliedVolPut kinds ≡ call — reçu ${s1}`);
  // rangées de NON-VACUITÉ du gate (la leçon phase-finale : chaque surface NEUVE porte ses
  // propres rangées, jamais héritées du jumeau)
  assert.match(errsOf('iv = fin.impliedVolPut(close, close, volume, 1, 0.05, 8)\nplot iv.sigma'), /même famille de prix/);
  assert.match(errsOf('iv = fin.impliedVolPut(5, 100, 100, close, 0.05, 8)\nplot iv.sigma'), /SANS-dimension/);
  assert.match(errsOf('iv = fin.impliedVolPut(5, 100, 100, 1, close, 8)\nplot iv.sigma'), /SANS-dimension/);
  assert.match(errsOf('iv = fin.impliedVolPut(5, 100, 100, 1, 0.05, 100)\nplot iv.sigma'), /64|plafond/);
});

test('S13c §2b — impliedVolPut : roundtrips natifs ATM/ITM/OTM, discriminant croisé call≠put, échecs HONNÊTES', () => {
  // le budget de graphe (MAX_NODES 3072, ≈984 nœuds par résolveur put 12-iter — mesuré
  // au seal r2, A+B combinés = 4087 > 3072) impose de VENTILER les cas en programmes
  // séparés — chaque runBoth reste sous l'enveloppe (2006/2081/1045/1936 mesurés)
  const data = mkData(4);
  const b = 2;
  const tol = (got, want, t, msg) => assert.ok(Math.abs(got - want) < t, `${msg} — ${want} attendu ±${t}, reçu ${got}`);
  // A — roundtrip ATM + AUCUNE solution (p = 96 > K·e^(−rT) = 95.12, la borne σ→∞ du put)
  const rA = runBoth(dagOf([
    'o = fin.blackScholes(100, 100, 1, 0.05, 0.2)',
    'rt = fin.impliedVolPut(o.put, 100, 100, 1, 0.05, 12)',
    'hi = fin.impliedVolPut(96, 100, 100, 1, 0.05, 12)',
    'plot rt.sigma, rt.converged, hi.converged',
  ].join('\n')), data, 's13c-atm');
  tol(col(rA, 0, 0)[b], 0.2, 1e-9, 'roundtrip ATM σ = 0.2');
  eqNa(col(rA, 0, 1)[b], 1, 'roundtrip ATM converged');
  eqNa(col(rA, 0, 2)[b], 0, 'p > K·e^(−rT) : converged 0 (aucune solution)');
  // B — roundtrips put ITM (k > s) et OTM modéré (loin de l ATM, seed robuste)
  const rB = runBoth(dagOf([
    'oi = fin.blackScholes(100, 110, 0.5, 0.03, 0.25)',
    'ri = fin.impliedVolPut(oi.put, 100, 110, 0.5, 0.03, 12)',
    'oo = fin.blackScholes(100, 90, 1, 0.05, 0.3)',
    'ro = fin.impliedVolPut(oo.put, 100, 90, 1, 0.05, 12)',
    'plot ri.sigma, ri.converged, ro.sigma, ro.converged',
  ].join('\n')), data, 's13c-moneyness');
  tol(col(rB, 0, 0)[b], 0.25, 1e-9, 'roundtrip ITM σ = 0.25');
  eqNa(col(rB, 0, 1)[b], 1, 'roundtrip ITM converged');
  tol(col(rB, 0, 2)[b], 0.3, 1e-9, 'roundtrip OTM σ = 0.3');
  eqNa(col(rB, 0, 3)[b], 1, 'roundtrip OTM converged');
  // C — DISCRIMINANT croisé : le prix du CALL ATM nourri au résolveur PUT — une mutation
  // « résidu = call » rendrait σ = 0.2 exact ; le résolveur put honnête converge vers
  // put(σ) = 10.4506 ⇒ σ ≈ 0.329 (les surfaces call/put diffèrent : parité)
  const rC = runBoth(dagOf([
    'o = fin.blackScholes(100, 100, 1, 0.05, 0.2)',
    'xx = fin.impliedVolPut(o.call, 100, 100, 1, 0.05, 12)',
    'plot xx.sigma, xx.converged',
  ].join('\n')), data, 's13c-croise');
  assert.ok(col(rC, 0, 0)[b] > 0.3, `discriminant croisé : σ(put ← prix call) ≈ 0.329 ≠ 0.2 — reçu ${col(rC, 0, 0)[b]}`);
  eqNa(col(rC, 0, 1)[b], 1, 'discriminant croisé converged (une solution EXISTE)');
  // D — prix RÉEL mais hors-enveloppe Newton : put PROFOND-OTM (k=60), le seed Brenner-
  // Subrahmanyam ≈ 0.004 fait sous-couler vega (pdf(d1) = 0 exact) → le plancher A8
  // recycle sans progrès — converged = 0 HONNÊTE (l enveloppe Newton-vs-bisect S10b :
  // jamais un σ menteur)
  const rD = runBoth(dagOf([
    'od = fin.blackScholes(100, 60, 0.5, 0.02, 0.35)',
    'dp = fin.impliedVolPut(od.put, 100, 60, 0.5, 0.02, 24)',
    'plot dp.converged',
  ].join('\n')), data, 's13c-profond');
  eqNa(col(rD, 0, 0)[b], 0, 'profond-OTM : converged 0 (hors-enveloppe Newton, flag honnête)');
});

// ── §3 S13d — geom.nearestOnBezier ──────────────────────────────────────────

test('S13d §3 — nearestOnBezier : kind V2, gates samples (≥2, ≤64), rangées meas propres à la surface', () => {
  const s1 = kindOf('v = geom.nearestOnBezier({x: 0, y: 0}, geom.bezier({x: 0, y: 0}, {x: 1, y: 2}, {x: 3, y: 2}, {x: 4, y: 0}), 8)\nplot v.x', 'v');
  assert.ok(s1.includes('x: num') && s1.includes('y: num'), `nearestOnBezier → V2{num} — reçu ${s1}`);
  assert.match(errsOf('v = geom.nearestOnBezier({x: 0, y: 0}, geom.bezier({x: 0, y: 0}, {x: 1, y: 2}, {x: 3, y: 2}, {x: 4, y: 0}), 100)\nplot v.x'), /64|plafond/);
  assert.match(errsOf('v = geom.nearestOnBezier({x: 0, y: 0}, geom.bezier({x: 0, y: 0}, {x: 1, y: 2}, {x: 3, y: 2}, {x: 4, y: 0}), 1)\nplot v.x'), /entier littéral ≥ 2/);
  // non-vacuité du gate §6b sur la surface NEUVE : meas au POINT et au sous-record bezier
  assert.match(errsOf('v = geom.nearestOnBezier({x: close, y: 0}, geom.bezier({x: 0, y: 0}, {x: 1, y: 2}, {x: 3, y: 2}, {x: 4, y: 0}), 8)\nplot v.x'), /SANS-dimension/);
  assert.match(errsOf('v = geom.nearestOnBezier({x: 0, y: 0}, {p0: {x: 0, y: 0}, c0: {x: close, y: 2}, c1: {x: 3, y: 2}, p1: {x: 4, y: 0}}, 8)\nplot v.x'), /SANS-dimension/);
  assert.match(errsOf('v = geom.nearestOnBezier({x: 0, y: 0}, {p0: {x: 0, y: 0}, c1: {x: 3, y: 2}, p1: {x: 4, y: 0}}, 8)\nplot v.x'), /« c0 » manquant/);
});

test('S13d §3b — nearestOnBezier : projections apex/avant/après/intérieure, samples DISCRIMINÉ (8 ≠ 16), dégénérés', () => {
  const data = mkData(4);
  const b = 2;
  // A — l arche S10c échantillonnée à 16 : 4 requêtes partagent l échantillonnage (CSE)
  const rA = runBoth(dagOf([
    'bz = geom.bezier({x: 0, y: 0}, {x: 1, y: 2}, {x: 3, y: 2}, {x: 4, y: 0})',
    'ap = geom.nearestOnBezier({x: 2, y: 3}, bz, 16)', // au-dessus de l apex → (2, 1.5) (échantillon t=1/2 EXACT)
    'av = geom.nearestOnBezier({x: 0 - 1, y: 0 - 1}, bz, 16)', // avant p0 → clamp t=0 → (0, 0) EXACT
    'ar = geom.nearestOnBezier({x: 5, y: 0.5}, bz, 16)', // après p1 → clamp t=1 → (4, 0) EXACT
    'it = geom.nearestOnBezier({x: 0.5, y: 1.5}, bz, 16)', // pied STRICTEMENT intérieur à un segment
    'plot ap.x, ap.y, av.x, av.y, ar.x, ar.y',
    'plot it.x, it.y',
  ].join('\n')), data, 's13d-arche');
  eqNa(col(rA, 0, 0)[b], 2, 'apex x'); eqNa(col(rA, 0, 1)[b], 1.5, 'apex y');
  eqNa(col(rA, 0, 2)[b], 0, 'avant x = p0.x (clamp)'); eqNa(col(rA, 0, 3)[b], 0, 'avant y');
  eqNa(col(rA, 0, 4)[b], 4, 'après x = p1.x (clamp)'); eqNa(col(rA, 0, 5)[b], 0, 'après y');
  eqNa(col(rA, 1, 0)[b], 0.852431896496396, 'intérieur x (référence hors-ligne, MÊME algo f64)');
  eqNa(col(rA, 1, 1)[b], 1.0798554937600835, 'intérieur y');
  // B — samples pilote RÉELLEMENT l échantillonnage (8 ≠ 16 sur le pied intérieur —
  // tue une mutation qui ignorerait samples) + dégénérés : bezier-POINT (segments
  // zéro-longueur → absorption projSeg vers l extrémité, pin kickoff hérité) ; p na →
  // le même pin d absorption rend l EXTRÉMITÉ du 1er segment B(1/16) (t na → clamp
  // A8 → 1), les comparaisons na → bit 0 → le 1er candidat tient — CONVENTION héritée
  // de nearestOnPath/projSeg, épinglée ici sur la surface neuve
  const rB = runBoth(dagOf([
    'bz = geom.bezier({x: 0, y: 0}, {x: 1, y: 2}, {x: 3, y: 2}, {x: 4, y: 0})',
    'i8 = geom.nearestOnBezier({x: 0.5, y: 1.5}, bz, 8)',
    'pt = geom.nearestOnBezier({x: 10, y: 10}, geom.bezier({x: 2, y: 3}, {x: 2, y: 3}, {x: 2, y: 3}, {x: 2, y: 3}), 8)',
    'sg = geom.invert({a: 1, b: 2, c: 2, d: 4, tx: 0, ty: 0})', // det = 0 → na
    'nn = geom.nearestOnBezier({x: sg.a, y: 3}, bz, 16)',
    'plot i8.x, i8.y, pt.x, pt.y, nn.x, nn.y',
  ].join('\n')), data, 's13d-degen');
  eqNa(col(rB, 0, 0)[b], 0.8821815154038302, 'intérieur sc=8 x ≠ sc=16 (samples discriminé)');
  eqNa(col(rB, 0, 1)[b], 1.1018942547876769, 'intérieur sc=8 y');
  eqNa(col(rB, 0, 2)[b], 2, 'bezier-point x (absorption seg dégénéré)');
  eqNa(col(rB, 0, 3)[b], 3, 'bezier-point y');
  eqNa(col(rB, 0, 4)[b], 0.198730468750000, 'p.x na → B(1/16).x (pin d absorption hérité)');
  eqNa(col(rB, 0, 5)[b], 0.3515625, 'p.x na → B(1/16).y');
});

// ── §4 S13e — geom.hull (marche de Jarvis) ──────────────────────────────────

test('S13e §4 — hull : kind {verts, count}, borne HULL_MAX honnête, gates V2 propres', () => {
  const s1 = kindOf('h = geom.hull([{x: 0, y: 0}, {x: 4, y: 0}, {x: 2, y: 3}])\nplot h.count', 'h');
  assert.ok(s1.includes('verts: vec(record') && s1.includes('count: num'), `hull → {verts: vec<V2>, count} — reçu ${s1}`);
  assert.match(errsOf('h = geom.hull([{x: 0, y: 0}, {x: 1, y: 0}, {x: 2, y: 0}, {x: 3, y: 0}, {x: 4, y: 0}, {x: 5, y: 0}, {x: 6, y: 0}, {x: 7, y: 0}, {x: 8, y: 0}, {x: 9, y: 0}, {x: 10, y: 0}])\nplot h.count'), /Jarvis|10/);
  assert.match(errsOf('h = geom.hull([{x: close, y: 0}, {x: 4, y: 0}, {x: 2, y: 3}])\nplot h.count'), /SANS-dimension/);
  assert.match(errsOf('h = geom.hull([{y: 0}, {y: 1}])\nplot h.count'), /« x » manquant/); // éléments UNIFORMES (un mixte échoue plus tôt au join de liste)
  assert.match(errsOf('h = geom.hull(5)\nplot h.count'), /vec<V2>\[n\] attendu/);
});

test('S13e §4b — hull : carré+intérieur CCW, triangle, colinéaires → 2 extrêmes, bord-milieu EXCLUS, négatifs, 10 pts', () => {
  const data = mkData(4);
  const b = 2;
  // A — carré + point intérieur EN TÊTE (le start le saute), ordre CCW épinglé depuis le
  // plus-à-gauche ; triangle ; colinéaires (2 extrêmes seuls, voie tie-farther)
  const rA = runBoth(dagOf([
    'sq = geom.hull([{x: 1, y: 1}, {x: 0, y: 0}, {x: 2, y: 0}, {x: 2, y: 2}, {x: 0, y: 2}])',
    'tr = geom.hull([{x: 0, y: 0}, {x: 4, y: 0}, {x: 2, y: 3}])',
    'cl = geom.hull([{x: 3, y: 3}, {x: 1, y: 1}, {x: 2, y: 2}, {x: 0, y: 0}, {x: 4, y: 4}])',
    'plot sq.count, sq.verts[0].x, sq.verts[0].y, sq.verts[1].x, sq.verts[1].y',
    'plot sq.verts[2].x, sq.verts[2].y, sq.verts[3].x, sq.verts[3].y, sq.verts[4].x',
    'plot tr.count, tr.verts[2].x, tr.verts[2].y, cl.count, cl.verts[0].x, cl.verts[1].x, cl.verts[2].x',
  ].join('\n')), data, 's13e-base');
  eqNa(col(rA, 0, 0)[b], 4, 'carré+intérieur : count 4 (intérieur EXCLU)');
  eqNa(col(rA, 0, 1)[b], 0, 'CCW v0 = (0,0) le plus-à-gauche'); eqNa(col(rA, 0, 2)[b], 0, 'v0.y');
  eqNa(col(rA, 0, 3)[b], 2, 'CCW v1 = (2,0)'); eqNa(col(rA, 0, 4)[b], 0, 'v1.y');
  eqNa(col(rA, 1, 0)[b], 2, 'CCW v2 = (2,2)'); eqNa(col(rA, 1, 1)[b], 2, 'v2.y');
  eqNa(col(rA, 1, 2)[b], 0, 'CCW v3 = (0,2)'); eqNa(col(rA, 1, 3)[b], 2, 'v3.y');
  eqNa(col(rA, 1, 4)[b], NaN, 'slot 4 NA-paddé');
  eqNa(col(rA, 2, 0)[b], 3, 'triangle count 3');
  eqNa(col(rA, 2, 1)[b], 2, 'triangle v2 = apex x'); eqNa(col(rA, 2, 2)[b], 3, 'apex y');
  eqNa(col(rA, 2, 3)[b], 2, 'colinéaires : count 2 (extrêmes seuls)');
  eqNa(col(rA, 2, 4)[b], 0, 'colinéaires v0 = (0,0)');
  eqNa(col(rA, 2, 5)[b], 4, 'colinéaires v1 = (4,4) (tie-farther saute les intermédiaires)');
  eqNa(col(rA, 2, 6)[b], NaN, 'colinéaires slot 2 na');
  // B — bord-milieu EXCLUS (hull STRICT), coordonnées négatives, n=10 (la borne) avec
  // 6 sommets + 4 intérieurs — le budget passe (≈2.4k nœuds seuls)
  const rB = runBoth(dagOf([
    'em = geom.hull([{x: 0, y: 0}, {x: 1, y: 0}, {x: 2, y: 0}, {x: 2, y: 2}, {x: 0, y: 2}])',
    'ng = geom.hull([{x: 0 - 2, y: 0 - 1}, {x: 3, y: 0 - 2}, {x: 1, y: 4}, {x: 0 - 1, y: 2}, {x: 0, y: 0}])',
    'plot em.count, em.verts[1].x, ng.count, ng.verts[0].x, ng.verts[0].y, ng.verts[1].x',
  ].join('\n')), data, 's13e-bord');
  eqNa(col(rB, 0, 0)[b], 4, 'bord-milieu : count 4 (le milieu (1,0) EXCLU — hull strict)');
  eqNa(col(rB, 0, 1)[b], 2, 'bord-milieu v1 = (2,0), pas (1,0)');
  eqNa(col(rB, 0, 2)[b], 4, 'négatifs count 4 ((0,0) intérieur)');
  eqNa(col(rB, 0, 3)[b], -2, 'négatifs v0.x = −2 (plus-à-gauche)');
  eqNa(col(rB, 0, 4)[b], -1, 'négatifs v0.y');
  eqNa(col(rB, 0, 5)[b], 3, 'négatifs v1 = (3,−2)');
  const rC = runBoth(dagOf([
    'tp = geom.hull([{x: 2, y: 1}, {x: 0, y: 0}, {x: 4, y: 0}, {x: 6, y: 2}, {x: 3, y: 2}, {x: 5, y: 5}, {x: 2, y: 6}, {x: 4, y: 4}, {x: 0 - 1, y: 3}, {x: 1, y: 5}])',
    'plot tp.count, tp.verts[0].x, tp.verts[1].x, tp.verts[2].x, tp.verts[3].x, tp.verts[4].x, tp.verts[5].x',
  ].join('\n')), data, 's13e-10pts');
  eqNa(col(rC, 0, 0)[b], 6, '10 pts : count 6 (4 intérieurs exclus)');
  eqNa(col(rC, 0, 1)[b], -1, '10 pts v0.x = −1');
  eqNa(col(rC, 0, 2)[b], 0, '10 pts v1.x = 0');
  eqNa(col(rC, 0, 3)[b], 4, '10 pts v2.x = 4');
  eqNa(col(rC, 0, 4)[b], 6, '10 pts v3.x = 6');
  eqNa(col(rC, 0, 5)[b], 5, '10 pts v4.x = 5');
  eqNa(col(rC, 0, 6)[b], 2, '10 pts v5.x = 2');
});

test('S13e §4c — hull dégénérés : n=1, doublons purs, tous-égaux, point na INVISIBLE (même en tête), tout-na → count 0', () => {
  const data = mkData(4);
  const b = 2;
  const r = runBoth(dagOf([
    'p1 = geom.hull([{x: 5, y: 7}])',
    'dp = geom.hull([{x: 2, y: 2}, {x: 2, y: 2}])',
    'am = geom.hull([{x: 3, y: 1}, {x: 3, y: 1}, {x: 3, y: 1}, {x: 3, y: 1}])',
    'sg = geom.invert({a: 1, b: 2, c: 2, d: 4, tx: 0, ty: 0})', // det = 0 → na
    // le point na est EN TÊTE (pts[0]) — la ceinture d ÉLIGIBILITÉ du start le saute,
    // hull des 4 restants = le carré complet (l esprit « bbox des restants » A8)
    'nv = geom.hull([{x: sg.a, y: 1}, {x: 0, y: 0}, {x: 2, y: 0}, {x: 2, y: 2}, {x: 0, y: 2}])',
    'an = geom.hull([{x: sg.a, y: 0}, {x: sg.a, y: 1}])', // AUCUN point éligible
    'plot p1.count, p1.verts[0].x, p1.verts[0].y, dp.count, dp.verts[0].x, dp.verts[1].x',
    'plot am.count, nv.count, nv.verts[0].x, nv.verts[3].x, nv.verts[4].x',
    'plot an.count, an.verts[0].x, an.verts[1].x',
  ].join('\n')), data, 's13e-degen');
  eqNa(col(r, 0, 0)[b], 1, 'n=1 : count 1');
  eqNa(col(r, 0, 1)[b], 5, 'n=1 v0.x'); eqNa(col(r, 0, 2)[b], 7, 'n=1 v0.y');
  eqNa(col(r, 0, 3)[b], 1, 'doublon pur : count 1 (le doublon du start se CONFOND — documenté)');
  eqNa(col(r, 0, 4)[b], 2, 'doublon v0.x'); eqNa(col(r, 0, 5)[b], NaN, 'doublon slot 1 na');
  eqNa(col(r, 1, 0)[b], 1, 'tous-égaux : count 1');
  eqNa(col(r, 1, 1)[b], 4, 'point na INVISIBLE : hull des restants = carré count 4');
  eqNa(col(r, 1, 2)[b], 0, 'na-invisible v0 = (0,0)');
  eqNa(col(r, 1, 3)[b], 0, 'na-invisible v3 = (0,2) → x 0');
  eqNa(col(r, 1, 4)[b], NaN, 'na-invisible slot 4 na');
  eqNa(col(r, 2, 0)[b], 0, 'tout-na : count 0 (mort-né, ceinture d éligibilité)');
  eqNa(col(r, 2, 1)[b], NaN, 'tout-na v0 na'); eqNa(col(r, 2, 2)[b], NaN, 'tout-na v1 na');
});

// ── §5 S13a — layout.treemap SQUARIFY ───────────────────────────────────────

test('S13a §5 — squarify : le PIN BHvW/D3 [6,6,4,3,2,2,1] @ 6×4 — les 7 rects du papier, positionnel', () => {
  const data = mkData(4);
  const b = 2;
  const r = runBoth(dagOf([
    't = layout.treemap([6, 6, 4, 3, 2, 2, 1], {x: 0, y: 0, w: 6, h: 4})',
    'plot t[0].x, t[0].y, t[0].w, t[0].h, t[1].y, t[1].h',
    'plot t[2].x, t[2].y, t[2].w, t[2].h, t[3].x, t[3].w',
    'plot t[4].x, t[4].y, t[4].w, t[4].h, t[5].x, t[5].w',
    'plot t[6].x, t[6].y, t[6].w, t[6].h',
  ].join('\n')), data, 's13a-d3pin');
  // référence hors-ligne (MÊME algo f64) ≡ la figure du papier BHvW / d3.treemapSquarify
  eqNa(col(r, 0, 0)[b], 0, 'r0.x'); eqNa(col(r, 0, 1)[b], 0, 'r0.y');
  eqNa(col(r, 0, 2)[b], 3, 'r0.w = 3 (colonne des deux 6)'); eqNa(col(r, 0, 3)[b], 2, 'r0.h = 2 (aspect 1.5 — slice-dice : 2.67)');
  eqNa(col(r, 0, 4)[b], 2, 'r1.y = 2 (empilé)'); eqNa(col(r, 0, 5)[b], 2, 'r1.h');
  eqNa(col(r, 1, 0)[b], 3, 'r2.x'); eqNa(col(r, 1, 1)[b], 0, 'r2.y');
  eqNa(col(r, 1, 2)[b], 1.7142857142857142, 'r2.w = 12/7'); eqNa(col(r, 1, 3)[b], 2.3333333333333335, 'r2.h = 7/3');
  eqNa(col(r, 1, 4)[b], 4.714285714285714, 'r3.x'); eqNa(col(r, 1, 5)[b], 1.2857142857142858, 'r3.w = 9/7');
  eqNa(col(r, 2, 0)[b], 3, 'r4.x'); eqNa(col(r, 2, 1)[b], 2.3333333333333335, 'r4.y');
  eqNa(col(r, 2, 2)[b], 1.2, 'r4.w'); eqNa(col(r, 2, 3)[b], 1.6666666666666667, 'r4.h');
  eqNa(col(r, 2, 4)[b], 4.2, 'r5.x'); eqNa(col(r, 2, 5)[b], 1.2, 'r5.w');
  eqNa(col(r, 3, 0)[b], 5.4, 'r6.x'); eqNa(col(r, 3, 1)[b], 2.3333333333333335, 'r6.y');
  eqNa(col(r, 3, 2)[b], 0.6, 'r6.w (0.6 — slice-dice : 0.25 en sliver 4-haut, aspect 16)');
  eqNa(col(r, 3, 3)[b], 1.6666666666666667, 'r6.h');
});

test('S13a §5b — squarify : grille 2×2 (LE discriminant vs slice-dice), fixtures S10d préservées, zéros groupés zéro-aire EXACT', () => {
  const data = mkData(4);
  const b = 2;
  // A — poids égaux [1,1,1,1] dans un carré : la GRILLE 2×2 (le slice-dice donnerait
  // 4 slivers 1×4 — la signature même du squarify)
  const rA = runBoth(dagOf([
    't = layout.treemap([1, 1, 1, 1], {x: 0, y: 0, w: 4, h: 4})',
    'plot t[0].x, t[0].y, t[0].w, t[0].h, t[1].x, t[1].y',
    'plot t[2].x, t[2].y, t[3].x, t[3].y',
  ].join('\n')), data, 's13a-grille');
  eqNa(col(rA, 0, 0)[b], 0, 'grille r0 = (0,0)'); eqNa(col(rA, 0, 1)[b], 0, 'r0.y');
  eqNa(col(rA, 0, 2)[b], 2, 'r0.w = 2 (PAS le sliver 1×4)'); eqNa(col(rA, 0, 3)[b], 2, 'r0.h = 2');
  eqNa(col(rA, 0, 4)[b], 0, 'r1.x'); eqNa(col(rA, 0, 5)[b], 2, 'r1.y (empilé)');
  eqNa(col(rA, 1, 0)[b], 2, 'r2.x (2e colonne)'); eqNa(col(rA, 1, 1)[b], 0, 'r2.y');
  eqNa(col(rA, 1, 2)[b], 2, 'r3.x'); eqNa(col(rA, 1, 3)[b], 2, 'r3.y');
  // B — les fixtures S10d passent par le chemin squarify et rendent les MÊMES valeurs
  // (rangées mono-item ⇒ squarify ≡ slice-dice sur ces cas — vérifié hors-ligne) ; le
  // poids 0 (positionnel t[1]) atterrit en rect DÉGÉNÉRÉ zéro-aire au coin consommé
  const rB = runBoth(dagOf([
    't = layout.treemap([3, 0, 1], {x: 0, y: 0, w: 8, h: 2})',
    'v = layout.treemap([1, 1], {x: 0, y: 0, w: 2, h: 10})',
    'plot t[0].x, t[0].w, t[0].h, t[1].x, t[1].w, t[1].h',
    'plot t[2].x, t[2].w, v[1].y, v[1].h, v[1].w',
  ].join('\n')), data, 's13a-s10d');
  eqNa(col(rB, 0, 0)[b], 0, 'S10d t[0].x'); eqNa(col(rB, 0, 1)[b], 6, 'S10d t[0].w = 6 (mêmes valeurs)');
  eqNa(col(rB, 0, 2)[b], 2, 'S10d t[0].h');
  eqNa(col(rB, 0, 3)[b], 8, 'poids 0 : x = 8 (le coin consommé)');
  assert.equal(col(rB, 0, 4)[b], 0, 'poids 0 : w = 0 EXACT (part gardée, jamais na)');
  assert.equal(col(rB, 0, 5)[b], 0, 'poids 0 : h = 0 EXACT');
  eqNa(col(rB, 1, 0)[b], 6, 'S10d t[2].x'); eqNa(col(rB, 1, 1)[b], 2, 'S10d t[2].w');
  eqNa(col(rB, 1, 2)[b], 5, 'S10d v[1].y'); eqNa(col(rB, 1, 3)[b], 5, 'S10d v[1].h'); eqNa(col(rB, 1, 4)[b], 2, 'S10d v[1].w');
  // C — zéros MULTIPLES groupés en UNE rangée zéro-somme de queue, chacun zéro-aire au
  // même coin ; positionnel (les zéros aux positions d entrée 1 et 3)
  const rC = runBoth(dagOf([
    't = layout.treemap([5, 0, 3, 0], {x: 0, y: 0, w: 4, h: 4})',
    'plot t[0].x, t[0].w, t[2].x, t[2].w, t[1].x, t[1].w',
    'plot t[1].y, t[1].h, t[3].x, t[3].w, t[3].h',
  ].join('\n')), data, 's13a-zeros');
  eqNa(col(rC, 0, 0)[b], 0, 'zéros t[0].x'); eqNa(col(rC, 0, 1)[b], 2.5, 'zéros t[0].w = 10/4');
  eqNa(col(rC, 0, 2)[b], 2.5, 'zéros t[2].x'); eqNa(col(rC, 0, 3)[b], 1.5, 'zéros t[2].w');
  eqNa(col(rC, 0, 4)[b], 2.5, 'zéro 1 : x au coin consommé');
  assert.equal(col(rC, 0, 5)[b], 0, 'zéro 1 : w = 0 EXACT');
  eqNa(col(rC, 1, 0)[b], 4, 'zéro 1 : y = 4');
  assert.equal(col(rC, 1, 1)[b], 0, 'zéro 1 : h = 0 EXACT');
  eqNa(col(rC, 1, 2)[b], 2.5, 'zéro 3 : même coin (groupés)');
  assert.equal(col(rC, 1, 3)[b], 0, 'zéro 3 : w = 0');
  assert.equal(col(rC, 1, 4)[b], 0, 'zéro 3 : h = 0');
});

test('S13a §5c — treemap : retombée SLICE-DICE au-delà de SQUARIFY_MAX (totalité préservée), na propage, kind inchangé', () => {
  const s1 = kindOf('t = layout.treemap([1, 2], {x: 0, y: 0, w: 4, h: 4})\nplot t[0].x', 't');
  assert.ok(s1.includes('t: vec(record') && s1.includes('w: num'), `treemap → vec<rect> INCHANGÉ — reçu ${s1}`);
  const data = mkData(4);
  const b = 2;
  // n = 11 > SQUARIFY_MAX=10 → le chemin slice-dice scellé (proportions sur le côté long)
  const rA = runBoth(dagOf([
    't = layout.treemap([11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1], {x: 0, y: 0, w: 10, h: 4})',
    'plot t[0].x, t[0].w, t[0].h, t[10].x, t[10].w',
  ].join('\n')), data, 's13a-fallback');
  eqNa(col(rA, 0, 0)[b], 0, 'retombée t[0].x');
  eqNa(col(rA, 0, 1)[b], 1.6666666666666665, 'retombée t[0].w = 11/66·10 (slice-dice)');
  eqNa(col(rA, 0, 2)[b], 4, 'retombée t[0].h = H pleine (sliver — la qualité, pas le contrat)');
  eqNa(col(rA, 0, 3)[b], 9.848484848484848, 'retombée t[10].x cumulé');
  eqNa(col(rA, 0, 4)[b], 0.15151515151515152, 'retombée t[10].w');
  // poids na → le total propage aux MESURES (w/h na — cellules inutilisables) ; les
  // origines court-côté RESTENT finies (bits de coupe absorbés → registres figés aux
  // consts — le slice-dice fige pareillement sel(dir, na, F)), documenté au site
  const rB = runBoth(dagOf([
    'sg = geom.invert({a: 1, b: 2, c: 2, d: 4, tx: 0, ty: 0})',
    't = layout.treemap([3, sg.a, 1], {x: 0, y: 0, w: 8, h: 2})',
    'plot t[0].x, t[0].w, t[0].h, t[2].w',
  ].join('\n')), data, 's13a-na');
  eqNa(col(rB, 0, 0)[b], 0, 'na : t[0].x FINI (registre figé au const — pin du comportement vrai)');
  eqNa(col(rB, 0, 1)[b], NaN, 'na : t[0].w na (mesure poisonnée)');
  eqNa(col(rB, 0, 2)[b], NaN, 'na : t[0].h na');
  eqNa(col(rB, 0, 3)[b], NaN, 'na : t[2].w na');
});

test('S13e §4d — hull QUASI-colinéaire (seal r2, MED payé) : la garde dead-on-revisit termine le 2-cycle fp, sous-ensemble DISTINCT', () => {
  // repro EXACTE du seal r2 : 8 points chacun à un sub-ULP de la droite y = 2x + off —
  // l orientation fp faisait OSCILLER la marche (count = 8, MULTISET : un sommet émis 4×).
  // La garde généralisée (arrêt à TOUT sommet déjà émis) termine au premier doublon :
  // count = 4, sommets DISTINCTS, slots 4..7 na. Le SOUS-ENSEMBLE émis est celui du
  // prédicat fp de la marche (wobble inhérent documenté) — DÉTERMINISTE, épinglé ici.
  const data = mkData(4);
  const b = 2;
  const r = runBoth(dagOf([
    'h = geom.hull([{x: 0, y: 1.042799277567396}, {x: 0.9750569354160689, y: 2.9929131483995337}, {x: 1.9501138708321377, y: 4.943027019231671}, {x: 2.9251708062482065, y: 6.893140890063809}, {x: 3.9002277416642754, y: 8.843254760895947}, {x: 4.875284677080344, y: 10.793368631728084}, {x: 5.850341612496413, y: 12.743482502560221}, {x: 6.825398547912482, y: 14.69359637339236}])',
    'plot h.count, h.verts[0].x, h.verts[1].x, h.verts[2].x, h.verts[3].x',
    'plot h.verts[0].y, h.verts[2].y, h.verts[4].x, h.verts[7].x',
  ].join('\n')), data, 's13e-quasi-colin');
  eqNa(col(r, 0, 0)[b], 4, 'quasi-colinéaire : count 4 (le 2-cycle TERMINÉ — était 8 multiset)');
  eqNa(col(r, 0, 1)[b], 0, 'v0.x = start');
  eqNa(col(r, 0, 2)[b], 1.9501138708321377, 'v1.x (prédicat fp de la marche, épinglé)');
  eqNa(col(r, 0, 3)[b], 6.825398547912482, 'v2.x = l extrême droit');
  eqNa(col(r, 0, 4)[b], 0.9750569354160689, 'v3.x — 4 sommets DISTINCTS (plus de doublon)');
  eqNa(col(r, 1, 0)[b], 1.042799277567396, 'v0.y');
  eqNa(col(r, 1, 1)[b], 14.69359637339236, 'v2.y');
  eqNa(col(r, 1, 2)[b], NaN, 'slot 4 na (mort au premier revisit)');
  eqNa(col(r, 1, 3)[b], NaN, 'slot 7 na');
});
