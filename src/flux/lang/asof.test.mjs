// src/flux/lang/asof.test.mjs — asofAlign au CLOSE-GATE (§8.5(b)) : les preuves du contrat.
//
//   §1 équivalence même-pas : pas égaux ⇒ sélection IDENTIQUE à l'open-gate (référence locale
//      = l'ancien contrat), BYTE-À-BYTE sur grilles identiques puis même-pas déphasées/gappées,
//      données hostiles seedées — zéro skew sur le cas dominant (spread BTC/ETH même TF)
//   §2 étranger plus GROSSIER (4h sur 1h) : le mutant open-gate lit la barre 4h EN FORMATION
//      (look-ahead PROUVÉ — il diverge) ; le close-gate rend la dernière 4h entièrement close
//   §3 étranger plus FIN (5m sur 1h) : fraîcheur — la dernière 5m close dans l'heure
//      (l'open-gate rendait la 1re du créneau)
//   §4 non-diviseur (45m/30m, 1w/3d) : PARITÉ de sélection avec le natif close-gaté
//      sampleLowerColumn (chart/indicators-mtf) sur fixtures communes + property seedée
//   §5 totalité : na (temps chart/étranger, valeur), séries vides, gaps, colonnes de longueurs
//      ≠, asofAlignBars (forme + time = temps étranger as-of)
//   §6 oracle brut O(n·m) + monotonicité de sélection (le pointeur O(n+m) ne recule jamais)
// Run : node --test --experimental-strip-types src/flux/lang/asof.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asofAlign, asofAlignBars } from './asof.ts';
import { sampleLowerColumn } from '../../chart/indicators-mtf.ts';

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
const F64 = (xs) => Float64Array.from(xs);

// L'ANCIEN contrat §8.5(b) (open-gate « timestamp étranger ≤ t »), réimplémenté VERBATIM.
// Double rôle : (§1) référence d'équivalence même-pas — byte-à-byte ; (§2/§3) MUTANT — sur
// pas ≠ il lit une barre étrangère en formation (grossier) ou rassit la valeur (fin).
const CANON = new Float64Array(1);
new BigUint64Array(CANON.buffer)[0] = 0x7ff8000000000000n;
const CANON_NAN = CANON[0];
function openGateRef(foreignTime, foreignCol, chartTime) {
  const n = chartTime.length, m = Math.min(foreignTime.length, foreignCol.length);
  const out = new Float64Array(n);
  let j = -1, jv = -1;
  for (let i = 0; i < n; i++) {
    const t = chartTime[i];
    if (t !== t) { out[i] = CANON_NAN; continue; }
    while (j + 1 < m) {
      const ft = foreignTime[j + 1];
      if (ft !== ft) { j++; continue; }
      if (ft <= t) { j++; jv = j; } else break;
    }
    const v = jv >= 0 ? foreignCol[jv] : NaN;
    out[i] = v === v ? v : CANON_NAN;
  }
  return out;
}

// Oracle brut O(n·m) du close-gate — indépendant du pointeur (scan complet par barre chart).
function bruteClose(foreignTime, foreignCol, chartTime, fs, cs) {
  const n = chartTime.length, m = Math.min(foreignTime.length, foreignCol.length);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = chartTime[i];
    if (t !== t) { out[i] = NaN; continue; }
    let best = -1;
    for (let j = 0; j < m; j++) {
      const ft = foreignTime[j];
      if (ft === ft && ft + fs <= t + cs) best = j;
    }
    out[i] = best >= 0 ? foreignCol[best] : NaN;
  }
  return out;
}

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
/** grille hostile : temps epoch ENTIERS triés (pas `step`), gaps de session, trous na (temps
 * et valeurs) — le domaine réel (secondes entières, exactes en f64, où fClose≤cClose ⟺ fOpen≤cOpen
 * à pas égaux est EXACT). */
function hostileSeries(seed, t0, step, n) {
  const rnd = mulberry32(seed);
  const time = new Float64Array(n), col = new Float64Array(n);
  let t = t0;
  for (let i = 0; i < n; i++) {
    time[i] = rnd() < 0.06 ? NaN : t;                       // temps na : jamais sélectionné
    col[i] = rnd() < 0.08 ? NaN : Math.floor(rnd() * 1e6);  // valeur na : portée telle quelle
    t += step * (1 + (rnd() < 0.12 ? 1 + Math.floor(rnd() * 4) : 0)); // gap (barres manquantes)
  }
  return { time, col };
}
const assertBytesEqual = (a, b, what) => {
  const ua = u64(a), ub = u64(b);
  assert.equal(ua.length, ub.length, `${what} : longueurs`);
  for (let i = 0; i < ua.length; i++) assert.equal(ua[i], ub[i], `${what} : barre ${i}`);
};

// ── §1 équivalence même-pas (byte-à-byte vs l'ancienne sortie) ───────────────

test('close-gate §1 — grilles IDENTIQUES (spread même TF) : sortie BYTE-À-BYTE ≡ open-gate (zéro skew)', () => {
  for (const [seed, step] of [[0xb7c, 300], [0xe7f, 3600], [0x501, 86400]]) {
    const f = hostileSeries(seed, 1700000000, step, 400);
    // le chart partage la MÊME grille de temps (l'autre actif du spread, même TF) mais pas les mêmes trous
    const c = hostileSeries(seed ^ 0x5a5a, 1700000000, step, 400);
    const now = asofAlign(f.time, f.col, c.time, step, step);
    const old = openGateRef(f.time, f.col, c.time);
    assertBytesEqual(now, old, `même grille (seed ${seed}, pas ${step})`);
    // et l'auto-alignement (chart = l'axe étranger lui-même) est l'IDENTITÉ indice-à-indice
    const self = asofAlign(f.time, f.col, f.time, step, step);
    for (let i = 0; i < f.time.length; i++) {
      if (f.time[i] !== f.time[i]) { assert.ok(Number.isNaN(self[i]), `temps na ${i}`); continue; }
      if (f.col[i] === f.col[i]) assert.equal(self[i], f.col[i], `identité ${i}`);
      else assert.ok(Number.isNaN(self[i]), `valeur na portée telle quelle ${i}`);
    }
  }
});

test('close-gate §1 — même PAS, grilles déphasées/gappées : sélection ≡ open-gate (fClose≤cClose ⟺ fOpen≤cOpen)', () => {
  for (const [seed, step, phase] of [[1, 300, 120], [2, 3600, 1800], [3, 1800, 599]]) {
    const f = hostileSeries(seed, 1700000000, step, 350);
    const c = hostileSeries(seed + 77, 1700000000 + phase, step, 500);
    assertBytesEqual(
      asofAlign(f.time, f.col, c.time, step, step),
      openGateRef(f.time, f.col, c.time),
      `même pas déphasé (seed ${seed}, pas ${step}, phase ${phase})`,
    );
  }
});

// ── §2 étranger plus GROSSIER : le mutant open-gate mord (look-ahead prouvé) ─

test('close-gate §2 — 4h sur chart 1h : la dernière 4h ENTIÈREMENT CLOSE ; l’open-gate lisait la 4h EN FORMATION (mutant mordu)', () => {
  const T0 = 1700000000;
  const chartTime = F64(Array.from({ length: 16 }, (_, i) => T0 + i * 3600));   // 16 barres 1h
  const foreignTime = F64(Array.from({ length: 4 }, (_, k) => T0 + k * 14400)); // 4 barres 4h
  const stamps = F64([0, 10, 20, 30]);                                          // valeur k → barre 4h k
  const got = asofAlign(foreignTime, stamps, chartTime, 14400, 3600);
  // la barre 4h k clôt à T0+14400(k+1) : visible à partir de la barre 1h dont la clôture l'atteint
  const want = [NaN, NaN, NaN, 0, 0, 0, 0, 10, 10, 10, 10, 20, 20, 20, 20, 30];
  for (let i = 0; i < 16; i++) {
    if (Number.isNaN(want[i])) assert.ok(Number.isNaN(got[i]), `barre ${i} : aucune 4h close → na`);
    else assert.equal(got[i], want[i], `barre ${i} : dernière 4h entièrement close`);
  }
  // MUTANT : l'open-gate (ancien contrat) sur la même fixture
  const mut = openGateRef(foreignTime, stamps, chartTime);
  assert.equal(mut[0], 0, 'mutant : dès la barre 1h #0 il rend la 4h #0 — qui ne clôt qu’à +4h');
  assert.equal(mut[4], 10, 'mutant : barre 1h #4 → 4h #1 EN FORMATION (clôt à +8h)');
  // divergence PROUVÉE barre à barre là où la 4h sélectionnée par l'open-gate est encore ouverte
  let bitten = 0;
  for (let i = 0; i < 16; i++) {
    const kMut = mut[i] === mut[i] ? mut[i] / 10 : -1; // stamp → indice 4h
    if (kMut >= 0 && foreignTime[kMut] + 14400 > chartTime[i] + 3600) {
      bitten++;
      assert.notEqual(got[i], mut[i], `barre ${i} : l'open-gate lit une 4h non close — le close-gate refuse`);
    }
  }
  assert.ok(bitten >= 12, `le mutant est mordu sur l'essentiel de la fenêtre (${bitten}/16)`);
  // invariant cardinal (miroir du test natif) : TOUTE barre 4h rendue a clôturé ≤ la clôture chart
  for (let i = 0; i < 16; i++) {
    if (got[i] !== got[i]) continue;
    const k = got[i] / 10;
    assert.ok(foreignTime[k] + 14400 <= chartTime[i] + 3600, `barre ${i} : 4h rendue close ≤ clôture chart`);
  }
});

// ── §3 étranger plus FIN : fraîcheur (la dernière close du créneau) ──────────

test('close-gate §3 — 5m sur chart 1h : la DERNIÈRE 5m close dans l’heure (l’open-gate rendait la 1re du créneau)', () => {
  const T0 = 1700000000;
  const chartTime = F64([T0, T0 + 3600, T0 + 7200]);                            // 3 barres 1h
  const foreignTime = F64(Array.from({ length: 36 }, (_, k) => T0 + k * 300));  // 36 barres 5m
  const stamps = F64(Array.from({ length: 36 }, (_, k) => k));
  const got = asofAlign(foreignTime, stamps, chartTime, 300, 3600);
  assert.deepEqual([...got], [11, 23, 35], 'la dernière 5m close ≤ chaque clôture 1h (fraîcheur maximale)');
  const mut = openGateRef(foreignTime, stamps, chartTime);
  assert.deepEqual([...mut], [0, 12, 24], 'l’open-gate rassit : la 1re 5m du créneau (55 min de retard)');
  // queue en formation : la série 5m s'arrête à 2h30 → la barre 1h #2 rend la dernière 5m DISPONIBLE close
  const short = asofAlign(foreignTime.slice(0, 30), stamps.slice(0, 30), chartTime, 300, 3600);
  assert.deepEqual([...short], [11, 23, 29], 'barre 1h en formation : dernière 5m close disponible (29), jamais na-passé-la-fin');
});

// ── §4 non-diviseur : parité de sélection avec le natif sampleLowerColumn ────

// la série uniforme du harnais natif (idxAt round-to-NEAREST, comme le repo)
function uniformSeries(t0, step, len) {
  return {
    length: len, st: step, t0,
    timeAt: (i) => t0 + i * step,
    idxAt: (sec) => { const i = Math.round((sec - t0) / step); return i < 0 ? 0 : (i >= len ? len - 1 : i); },
  };
}
/** parité : le natif échantillonne lowerArr par barres affichées ; asofAlign aligne la même
 * colonne sur les MÊMES clôtures. Stamps entiers (exacts en f32) ⇒ égalité de SÉLECTION. */
function assertNativeParity(disp, lower, what) {
  const stamps32 = Float32Array.from({ length: lower.length }, (_, k) => k);
  const native = sampleLowerColumn(stamps32, disp, lower, 0, disp.length - 1);
  const asof = asofAlign(
    F64(Array.from({ length: lower.length }, (_, k) => lower.timeAt(k))),
    F64(Array.from({ length: lower.length }, (_, k) => k)),
    F64(Array.from({ length: disp.length }, (_, i) => disp.timeAt(i))),
    lower.st, disp.st,
  );
  assert.equal(asof.length, native.length, `${what} : longueurs`);
  for (let i = 0; i < asof.length; i++) {
    if (Number.isNaN(native[i])) assert.ok(Number.isNaN(asof[i]), `${what} barre ${i} : na natif ↔ na asof`);
    else assert.equal(asof[i], native[i], `${what} barre ${i} : même barre étrangère sélectionnée`);
  }
  return asof;
}

test('close-gate §4 — NON-DIVISEUR 45m/30m : parité de sélection avec le natif (golden [0,2,3] du harnais mtf)', () => {
  const disp = uniformSeries(0, 2700, 3);   // 45m : [0,2700) [2700,5400) [5400,8100)
  const lower = uniformSeries(0, 1800, 6);  // 30m : clôtures 1800, 3600, 5400, 7200, 9000, 10800
  const got = assertNativeParity(disp, lower, '45m/30m');
  assert.deepEqual([...got], [0, 2, 3], 'la 30m chevauchant la clôture 45m n’est jamais lue (golden natif)');
});

test('close-gate §4 — NON-DIVISEUR 1w/3d (ancré lundi) : parité de sélection avec le natif', () => {
  const MON = 4 * 86400; // 1970-01-05 (lundi)
  const disp = uniformSeries(MON, 7 * 86400, 5);
  const lower = uniformSeries(MON, 3 * 86400, 12);
  const got = assertNativeParity(disp, lower, '1w/3d');
  assert.deepEqual([...got], [1, 3, 6, 8, 10], 'k = ⌊(i+1)·7/3⌋−1 : la dernière 3d entièrement close par semaine');
});

test('close-gate §4 — property seedée : parité native sur pas mixtes (diviseurs et non), phases et longueurs variées', () => {
  const rnd = mulberry32(0xa50f);
  const pairs = [[1800, 2700], [2700, 3600], [259200, 604800], [300, 3600], [900, 2700], [300, 300]];
  for (const [ls, ds] of pairs) {
    for (let rep = 0; rep < 4; rep++) {
      const t0d = 1700000000 + Math.floor(rnd() * 50) * ds;
      const t0l = t0d + (Math.floor(rnd() * 21) - 10) * ls;   // phase étrangère décalée (avant/après)
      const nd = 5 + Math.floor(rnd() * 40), nl = 3 + Math.floor(rnd() * 120);
      assertNativeParity(uniformSeries(t0d, ds, nd), uniformSeries(t0l, ls, nl), `pair ${ls}/${ds} rep ${rep}`);
    }
  }
});

// ── §5 totalité ──────────────────────────────────────────────────────────────

test('close-gate §5 — totalité : vides, gap tenu, colonnes de longueurs ≠, na canonique', () => {
  // chart vide → longueur 0 ; étranger vide → tout na
  assert.equal(asofAlign(F64([10]), F64([1]), new Float64Array(0), 10, 10).length, 0);
  assert.ok([...asofAlign(new Float64Array(0), new Float64Array(0), F64([1, 2]), 10, 10)].every(Number.isNaN));
  // gap long : la dernière barre close TIENT (le pointeur ne perd jamais l'acquis)
  assert.deepEqual([...asofAlign(F64([10, 20]), F64([1, 2]), F64([40, 100, 20000]), 10, 10)], [2, 2, 2]);
  // temps étrangers SANS valeur (col plus courte) : ignorés (m = min des longueurs)
  assert.deepEqual([...asofAlign(F64([10, 20, 30]), F64([1]), F64([10, 20, 30]), 10, 10)], [1, 1, 1]);
  // le na sorti est le NaN CANONIQUE (byte-stable pour les gates I7 byte-à-byte)
  const out = asofAlign(new Float64Array(0), new Float64Array(0), F64([1, NaN]), 10, 10);
  const bits = u64(out);
  assert.equal(bits[0], 0x7ff8000000000000n);
  assert.equal(bits[1], 0x7ff8000000000000n);
});

test('close-gate §5 — asofAlignBars : 6 colonnes alignées, time = temps étranger as-of (diagnostic de fraîcheur)', () => {
  const T0 = 1700000000;
  const mk = (n, base) => F64(Array.from({ length: n }, (_, k) => base + k));
  const foreign = {
    time: F64(Array.from({ length: 4 }, (_, k) => T0 + k * 14400)),
    open: mk(4, 100), high: mk(4, 200), low: mk(4, 300), close: mk(4, 400), volume: mk(4, 500),
  };
  const chartTime = F64(Array.from({ length: 8 }, (_, i) => T0 + i * 3600));
  const got = asofAlignBars(foreign, chartTime, 14400, 3600);
  for (const c of ['time', 'open', 'high', 'low', 'close', 'volume']) assert.equal(got[c].length, 8, c);
  // avant la 1ʳᵉ clôture 4h (barres 1h #0..#2) : tout na
  for (let i = 0; i < 3; i++) assert.ok(Number.isNaN(got.time[i]) && Number.isNaN(got.close[i]), `tête na ${i}`);
  // dès la clôture 4h #0 (barre 1h #3) : time porte l'OPEN étranger as-of, les colonnes la barre 0
  assert.equal(got.time[3], T0, 'time aligné = temps ÉTRANGER de la barre close (pas celui du chart)');
  assert.equal(got.open[3], 100); assert.equal(got.close[3], 400); assert.equal(got.volume[3], 500);
  // à la clôture 4h #1 (barre 1h #7) : bascule sur la barre étrangère 1
  assert.equal(got.time[7], T0 + 14400); assert.equal(got.close[7], 401);
});

// ── §6 oracle brut + monotonicité du pointeur ────────────────────────────────

test('close-gate §6 — oracle brut O(n·m) ≡ pointeur O(n+m) (byte-à-byte, grilles hostiles seedées) ; sélection monotone', () => {
  const cases = [
    [0x11, 300, 3600], [0x22, 3600, 300], [0x33, 1800, 2700], [0x44, 2700, 1800],
    [0x55, 300, 300], [0x66, 259200, 604800],
  ];
  for (const [seed, fs, cs] of cases) {
    const f = hostileSeries(seed, 1700000000, fs, 260);
    const c = hostileSeries(seed ^ 0xffff, 1700000000 - 3 * fs, cs, 300);
    const fast = asofAlign(f.time, f.col, c.time, fs, cs);
    const slow = bruteClose(f.time, f.col, c.time, fs, cs);
    for (let i = 0; i < fast.length; i++) {
      if (Number.isNaN(slow[i])) assert.ok(Number.isNaN(fast[i]), `oracle ${seed} barre ${i} : na`);
      else assert.equal(fast[i], slow[i], `oracle ${seed} barre ${i}`);
    }
    // monotonicité de la SÉLECTION (stamps d'indice) : jamais de recul du pointeur
    const idx = F64(Array.from({ length: f.time.length }, (_, k) => k));
    const sel = asofAlign(f.time, idx, c.time, fs, cs);
    let last = -1;
    for (let i = 0; i < sel.length; i++) {
      if (sel[i] !== sel[i]) continue;
      assert.ok(sel[i] >= last, `sélection non-décroissante en ${i} (${sel[i]} < ${last})`);
      last = sel[i];
    }
  }
});
