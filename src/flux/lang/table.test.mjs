// src/flux/lang/table.test.mjs — pilier CALCUL S1 : la fondation Table/Col
// (DESIGN-flux-compute §2.1/§2.2/§2.5a/§4.1 ; campagne flux-compute-impl).
//
// ARCHITECTURE (réalisation A1, HANDOFF-flux-compute-impl §1) : une table est un BUNDLE
// compile-time record{colonnes: vec-bundles, live, count} sur les ops scalaires existants —
// ZÉRO op runtime neuf ⇒ interp ≡ live ≡ WASM hérités. On prouve ici :
//   §1 la SURFACE (infer) : formes acceptées/refusées, champs réservés, capacité (§3.2.4c),
//      priorité des defs utilisateur, UFCS ≡ appel direct
//   §2 la SÉMANTIQUE : colonnes = fenêtres chronologiques (≡ window à l'octet via CSE),
//      live = masque de présence total 1/0, count = Σ live (fold séquentiel épinglé)
//   §3 rows/collect : matérialisation de vue na-masquée ; collect = identité typée
//   §4 ROBUSTESSE : bornes n, récepteurs dégénérés, décimal, na
//   §5 live ≡ batch à l'octet + gate I7 (wasm) sur la matrice S1
// Run : node --test --experimental-strip-types src/flux/lang/table.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, requiredAssets } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';
import { MAX_NODES, N_MAX } from './limits.ts';

// ── harnais (patron vecstd.test.mjs) ────────────────────────────────────────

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
/** série déterministe : valeurs DISTINCTES et mélangées, volume distinct des prix.
 * time en SECONDES (l'unité moteur — clock.test.mjs), barres 60 s, époque ALIGNÉE sur une
 * frontière "5m" (1700000100 = 22:15:00 UTC) ⇒ les unités "5m" = les barres [0-4],[5-9],… */
function mkData(n, { naAt = [] } = {}) {
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    time[i] = 1700000100 + i * 60;
    const v = 100 + ((i * 37) % 23) - ((i * 11) % 7); // mélangé, déterministe
    close[i] = naAt.includes(i) ? NaN : v;
    open[i] = v - 1; high[i] = v + 2; low[i] = v - 3;
    volume[i] = 1000 + ((i * 13) % 29);
  }
  return { time, open, high, low, close, volume };
}
const col = (r, s, c) => r.sinks[s].columns[c];

// ── §1 SURFACE (infer) ──────────────────────────────────────────────────────

test('S1 §1 — toTable : récepteur record-de-scalaires exigé, erreurs précises', () => {
  assert.match(errsOf('t = close.toTable(4)\nplot t.count'), /toTable fenêtre un RECORD/);
  assert.match(errsOf('t = {live: close, v: volume}.toTable(4)\nplot t.count'), /RÉSERVÉ par la forme Table/);
  assert.match(errsOf('t = {count: close}.toTable(4)\nplot t.count'), /RÉSERVÉ par la forme Table/);
  // champ non-scalaire (une fenêtre est un vec, pas un flux scalaire)
  assert.match(errsOf('w = window(close, 3)\nt = {c: w}.toTable(4)\nplot t.count'), /n'est pas un flux scalaire/);
  // arité
  assert.match(errsOf('t = {c: close}.toTable()\nplot t.count'), /toTable attend \(record, n:lit\)/);
  assert.match(errsOf('t = {c: close}.toTable(4, 5)\nplot t.count'), /toTable attend \(record, n:lit\)/);
});

test('S1 §1b — capacité n : const-foldée, bornée (miroir exact du slot cap §3.2.4c)', () => {
  assert.match(errsOf('t = {c: close}.toTable(close)\nplot t.count'), /littéral const-foldé/);
  assert.match(errsOf('n = input(5)\nt = {c: close}.toTable(n)\nplot t.count'), /plage bornée lo\.\.hi/);
  assert.match(errsOf('t = {c: close}.toTable(0)\nplot t.count'), /capacité invalide/);
  assert.match(errsOf('t = {c: close}.toTable(2.5)\nplot t.count'), /capacité invalide/);
  assert.match(errsOf(`t = {c: close}.toTable(${N_MAX + 1})\nplot t.count`), /> N_max/);
  // un input BORNÉ passe l'INFER (cvMax) — même règle que window ; et comme window, la
  // TRANCHE d'abaissement exige un n const-foldé (fenêtre dépliée) : unsup PROPRE
  const { errs } = compile('n = input(4, 2..8)\nt = {c: close}.toTable(n)\nplot t.count');
  assert.deepEqual(errs, [], 'input borné accepté comme cap');
  assert.match(unsupOf('n = input(4, 2..8)\nt = {c: close}.toTable(n)\nplot t.count'), /CONST exigé dans la tranche/);
});

test('S1 §1b-bis — maxLen manifeste : la capacité d’une table est une LONGUEUR allouée (loader-gate §3.2.7)', () => {
  const { prog, inf } = compile('t = {c: close}.toTable(500)\nplot t.c[0]');
  assert.equal(inf.maxLen, 500, 'toTable(500) trace maxLen=500 (comme window(close, 500))');
});

test('S1 §1c — rows/collect : récepteur TABLE structurel exigé', () => {
  assert.match(errsOf('plot rows(close)[0].c'), /attend une Table/);
  assert.match(errsOf('r = {a: close, b: volume}\nplot rows(r)[0].a'), /attend une Table/);
  assert.match(errsOf('t = {c: close}.toTable(3)\nplot collect(t, 2).count'), /attend \(table\)/);
  // un record d'auteur EXACTEMENT table-shaped EST une table (doctrine d'alias §2.1)
  const ok = compile('t = {c: window(close, 3), live: window(close > 0, 3), count: 3}\nplot rows(t)[0].c');
  assert.deepEqual(ok.errs, [], 'record table-shaped structurel accepté par rows');
});

test('S1 §1d — un def utilisateur homonyme garde la main (rows/collect/toTable jamais réservés)', () => {
  const d = dagOf('def rows(x) = x + 1\nplot rows(close)');
  const r = runBoth(d, mkData(6), 'def-rows');
  assert.equal(col(r, 0, 0)[3], mkData(6).close[3] + 1, 'def rows = x+1 appliqué');
  const d2 = dagOf('def collect(x) = x * 2\nplot collect(close)');
  const r2 = runBoth(d2, mkData(6), 'def-collect');
  assert.equal(col(r2, 0, 0)[2], mkData(6).close[2] * 2, 'def collect = x*2 appliqué');
});

test('S1 §1e — UFCS ≡ appel direct (mêmes octets, même graphe)', () => {
  const data = mkData(10);
  const a = dagOf('t = {c: close}.toTable(3)\nplot rows(t)[2].c, collect(t).count');
  const b = dagOf('t = toTable({c: close}, 3)\nplot t.rows()[2].c, t.collect().count');
  assert.equal(a.nodes.length, b.nodes.length, 'même graphe UFCS/direct');
  const ra = runBoth(a, data, 'direct'), rb = runBoth(b, data, 'ufcs');
  for (let c = 0; c < 2; c++) {
    const ua = u64(col(ra, 0, c)), ub = u64(col(rb, 0, c));
    for (let i = 0; i < 10; i++) assert.equal(ua[i], ub[i], `UFCS ≡ direct col ${c} barre ${i}`);
  }
});

// ── §2 SÉMANTIQUE : colonnes, live, count ───────────────────────────────────

test('S1 §2 — colonnes = fenêtres chronologiques : t.c ≡ window(close, n) à l’octet (CSE)', () => {
  const data = mkData(12);
  const r = runBoth(dagOf('t = {c: close}.toTable(4)\nw = window(close, 4)\nplot t.c[0], w[0], t.c[3], w[3]'), data, 'col≡window');
  for (let i = 0; i < 12; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `t.c[0] ≡ w[0] barre ${i}`);
    assert.equal(u64(col(r, 0, 2))[i], u64(col(r, 0, 3))[i], `t.c[3] ≡ w[3] barre ${i}`);
  }
  // orientation : élément n−1 = barre courante ; élément 0 = n−1 barres en arrière
  assert.equal(col(r, 0, 2)[5], data.close[5], 't.c[3] = close courant');
  assert.equal(col(r, 0, 0)[5], data.close[2], 't.c[0] = close d’il y a 3 barres');
  assert.ok(Number.isNaN(col(r, 0, 0)[1]), 't.c[0] en warm-up (barre 1 < lag 3) = na');
});

test('S1 §2b — live = masque de présence TOTAL 1/0 (chaque slot) ; count = min(bar+1, n)', () => {
  const data = mkData(9);
  const r = runBoth(dagOf('t = {c: close, v: volume}.toTable(4)\nplot t.count, t.live[0], t.live[1], t.live[2], t.live[3]'), data, 'live/count');
  for (let i = 0; i < 9; i++) {
    assert.equal(col(r, 0, 0)[i], Math.min(i + 1, 4), `count barre ${i}`);
    for (let k = 0; k < 4; k++) {
      const lag = 4 - 1 - k;
      assert.equal(col(r, 0, 1 + k)[i], i >= lag ? 1 : 0, `live[${k}] barre ${i} (lag ${lag})`);
    }
  }
});

test('S1 §2b-bis — @clock : toTable INLINE sous @ fenêtre des UNITÉS ; live/count sont 0/1-totaux EN INTERNE (nz du masque), la frontière @ garde le hold-na gelé', () => {
  // barres 60 s, unités "5m" = 5 barres ; gate=1 aux barres 5,10,15,20 ⇒ unités closes =
  // ⌊i/5⌋. Sous @, bar.i = cum(gate)−1 (na AVANT la 1re clôture) : sans le nz du masque,
  // live/count seraient na EN INTERNE (revue S1 r1 — observable dès S3 sur les masques) ;
  // la FRONTIÈRE `e @ clk` reste hold-na avant la 1re clôture (sémantique @ GELÉE, uniforme
  // à toute expression échantillonnée — pin de non-régression ci-dessous).
  // Grille RÉELLE : time en secondes, barres 60 s alignées ⇒ unités "5m" = [0-4],[5-9],… ;
  // le clkgate émet à la barre qui OUVRE l'unité suivante (5,10,15,20) ⇒ unités CLOSES à la
  // barre i = ⌊i/5⌋. live/count sont 0/1-totaux dès la barre 0 (pré-fix r1 : na — pin qui mord).
  const data = mkData(22);
  const r = runBoth(dagOf(
    'plot ({c: close}.toTable(3)).count @ "5m", ({c: close}.toTable(3)).live[0] @ "5m", ({c: close}.toTable(3)).live[2] @ "5m"',
  ), data, '@clock-inline');
  for (let i = 0; i < 22; i++) {
    const closed = Math.floor(i / 5);
    assert.equal(col(r, 0, 0)[i], Math.min(closed, 3), `count barre ${i} (unités closes ${closed})`);
    assert.equal(col(r, 0, 1)[i], closed >= 3 ? 1 : 0, `live[0] barre ${i} (lag 2 unités)`);
    assert.equal(col(r, 0, 2)[i], closed >= 1 ? 1 : 0, `live[2] barre ${i} (lag 0)`);
  }
});

test('S1 §2b-ter — @clock : récepteur LIÉ ≡ INLINE ≡ window (échantillonnage des feuilles à la déstructuration — pas de repaint I3)', () => {
  // La déstructuration de bundle passe par sampled() (revue S1 r2) : un récepteur lié HORS
  // du @ ne fenêtre jamais la série chart BRUTE (qui bougerait DANS l'unité en formation).
  const data = mkData(22);
  const r = runBoth(dagOf([
    'r = {c: close}',
    'plot (r.toTable(2)).c[0] @ "5m", ({c: close}.toTable(2)).c[0] @ "5m", window(close, 2)[0] @ "5m", rows(r.toTable(2))[1].c @ "5m"',
  ].join('\n')), data, '@clock-bound');
  for (let i = 0; i < 22; i++) {
    const a = u64(col(r, 0, 0))[i], b = u64(col(r, 0, 1))[i], c = u64(col(r, 0, 2))[i];
    assert.equal(a, b, `lié ≡ inline (barre ${i})`);
    assert.equal(b, c, `toTable.c[0] ≡ window[0] sous @ (barre ${i})`);
  }
  // rows[1].c (lag 0) sous @ = la valeur de l'unité CLOSE, TENUE dans l'unité en formation :
  // elle ne change qu'aux frontières d'unité (jamais à chaque barre — le repaint pré-fix).
  for (let i = 1; i < 22; i++) {
    if (i % 5 !== 0) {
      const prev = u64(col(r, 0, 3))[i - 1], cur = u64(col(r, 0, 3))[i];
      assert.equal(cur, prev, `rows[1].c tenu dans l'unité (barre ${i})`);
    }
  }
});

test('S1 §2c — count ≡ fold(t.live, 0, Σ) à l’octet (le fold séquentiel EST sa définition ; le signal se compte via if, algèbre catégorielle gelée)', () => {
  const data = mkData(8);
  const r = runBoth(dagOf('t = {c: close}.toTable(3)\nplot t.count, fold(t.live, 0, (a, x) -> a + (if x then 1 else 0))'), data, 'count≡fold');
  for (let i = 0; i < 8; i++) assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `barre ${i}`);
});

test('S1 §2d — na de VALEUR ≠ tombale : un close na en slot VIVANT laisse live=1, count intact', () => {
  const data = mkData(8, { naAt: [5] });
  const r = runBoth(dagOf('t = {c: close}.toTable(3)\nplot t.c[2], t.live[2], t.count'), data, 'na-valeur');
  assert.ok(Number.isNaN(col(r, 0, 0)[5]), 'c[2] barre 5 = na (valeur manquante)');
  assert.equal(col(r, 0, 1)[5], 1, 'live[2] barre 5 = 1 (ligne VIVANTE malgré le na)');
  assert.equal(col(r, 0, 2)[5], 3, 'count barre 5 = 3 (le na de valeur ne tue pas la ligne)');
});

test('S1 §2e — table multi-actifs : series(id).toTable(n) (l’idiome primaire §2.5a)', () => {
  const data = mkData(10);
  data.assets = { 'ETH-USD': mkData(10) };
  for (let i = 0; i < 10; i++) data.assets['ETH-USD'].close[i] = 500 + i;
  const r = runBoth(dagOf('t = series("ETH-USD").toTable(3)\nplot t.close[2], t.count'), data, 'series-table');
  assert.equal(col(r, 0, 0)[4], 504, 't.close[2] = close ETH courant');
  assert.equal(col(r, 0, 1)[7], 3, 'count plein');
});

test('S1 §2f — n=1 : la table dégénérée reste totale (live=1, count=1 dès la barre 0)', () => {
  const data = mkData(5);
  const r = runBoth(dagOf('t = {c: close}.toTable(1)\nplot t.c[0], t.live[0], t.count'), data, 'n=1');
  for (let i = 0; i < 5; i++) {
    assert.equal(col(r, 0, 0)[i], data.close[i], `c[0] ≡ close barre ${i}`);
    assert.equal(col(r, 0, 1)[i], 1, 'live[0] = 1');
    assert.equal(col(r, 0, 2)[i], 1, 'count = 1');
  }
});

// ── §3 rows / collect ───────────────────────────────────────────────────────

test('S1 §3 — rows(t) : vec<Row>[N], slot mort → champs na ; slot vivant ≡ colonne', () => {
  const data = mkData(10);
  const r = runBoth(dagOf('t = {c: close, v: volume}.toTable(3)\nrs = rows(t)\nplot rs[0].c, t.c[0], rs[2].v'), data, 'rows');
  for (let i = 0; i < 10; i++) {
    const dead = i < 2; // slot 0 (lag 2) mort avant la barre 2
    if (dead) assert.ok(Number.isNaN(col(r, 0, 0)[i]), `rs[0].c barre ${i} = na (tombale)`);
    else assert.equal(col(r, 0, 0)[i], col(r, 0, 1)[i], `rs[0].c ≡ t.c[0] barre ${i}`);
    assert.equal(col(r, 0, 2)[i], data.volume[i], 'rs[2].v = volume courant');
  }
});

test('S1 §3b — rows se consomme par map/fold (vec de records, frontière de vue §4.1)', () => {
  const data = mkData(9);
  const r = runBoth(dagOf('t = {c: close}.toTable(3)\nplot fold(map(rows(t), (x) -> nz(x.c, 0)), 0, (a, y) -> a + y)'), data, 'rows-map-fold');
  for (let i = 2; i < 9; i++) {
    const want = data.close[i] + data.close[i - 1] + data.close[i - 2];
    assert.equal(col(r, 0, 0)[i], want, `Σ fenêtre barre ${i}`);
  }
  assert.equal(col(r, 0, 0)[0], data.close[0], 'barre 0 : seule la barre courante (tombales nz→0)');
});

test('S1 §3c — collect = identité TYPÉE (mêmes octets, même graphe — la valeur EST ses colonnes)', () => {
  const data = mkData(7);
  const a = dagOf('t = {c: close}.toTable(3)\nplot t.count, t.c[2]');
  const b = dagOf('t = collect({c: close}.toTable(3))\nplot t.count, t.c[2]');
  assert.equal(a.nodes.length, b.nodes.length, 'collect n’ajoute AUCUN nœud');
  const ra = runBoth(a, data, 'sans-collect'), rb = runBoth(b, data, 'avec-collect');
  for (let c = 0; c < 2; c++) {
    for (let i = 0; i < 7; i++) assert.equal(u64(col(ra, 0, c))[i], u64(col(rb, 0, c))[i], `col ${c} barre ${i}`);
  }
});

// ── §4 ROBUSTESSE lowering ──────────────────────────────────────────────────

test('S1 §4 — décimal en colonne : refusé à l’INFER (A11 — un bind mort ne compile pas 0-diagnostic)', () => {
  // la gate vit à l'INFER (classe R25-Z6) : même un bind MORT diagnostique ; le lowering
  // garde sa ceinture decOf (défense en profondeur, inatteignable depuis une source légale)
  assert.match(errsOf('t = {c: 1.50d}.toTable(3)\nplot close'), /n'est pas un flux scalaire/);
  assert.match(errsOf('d = toDecimal(close, 2)\nt = {c: d}.toTable(3)\nplot close'), /n'est pas un flux scalaire/);
});

test('S1 §4-bis — un record forgé table-shaped à pièce inadmissible n’est PAS une table (recognition ≡ creation, matrice)', () => {
  // colonne vec<vec> : la reconnaissance structurelle la refuse ⇒ rows tombe en ErrArg propre
  assert.match(
    errsOf('t = {a: [[1, 2], [3, 4]], live: window(close > 0, 2), count: 2}\nplot rows(t)[0].a'),
    /attend une Table/,
  );
  // count DÉCIMAL : count doit être num/lit f64 (mutant table.ts:56)
  assert.match(
    errsOf('t = {a: window(close, 2), live: window(close > 0, 2), count: 2.00d}\nplot rows(t)[0].a'),
    /attend une Table/,
  );
  // live NON-signal (vec<lit>) : le discriminant de la forme (mutant table.ts:49)
  assert.match(
    errsOf('t = {a: window(close, 2), live: [1, 0], count: 2}\nplot rows(t)[0].a'),
    /attend une Table/,
  );
  // caps INÉGAUX (colonne 2 vs live 3) : pas une table (mutant table.ts cap-equality)
  assert.match(
    errsOf('t = {a: window(close, 2), live: window(close > 0, 3), count: 3}\nplot rows(t)[0].a'),
    /attend une Table/,
  );
  // ZÉRO colonne de données (live + count seuls) : pas une table (mutant cols.length ≥ 1)
  assert.match(
    errsOf('t = {live: window(close > 0, 2), count: 2}\nplot rows(t)[0].live'),
    /attend une Table/,
  );
  // DEUX colonnes de données à caps inégaux (la jambe cap-equality CÔTÉ colonnes, revue r4)
  assert.match(
    errsOf('t = {a: window(close, 2), b: window(close, 3), live: window(close > 0, 2), count: 2}\nplot rows(t)[0].a'),
    /attend une Table/,
  );
});

test('S1 §2g — récepteur KERNEL-RECORD : macd(close).toTable(n) fenêtre les champs projetés (recognition ≡ type, revue r3 ; colonne NON-première épinglée, revue r4)', () => {
  const data = mkData(40);
  const r = runBoth(dagOf('t = macd(close).toTable(3)\nplot t.macd[2], macd(close).macd, t.count, t.signal[2], macd(close).signal'), data, 'kernel-record');
  for (let i = 0; i < 40; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `t.macd[2] ≡ macd.macd (barre ${i})`);
    assert.equal(col(r, 0, 2)[i], Math.min(i + 1, 3), `count (barre ${i})`);
    assert.equal(u64(col(r, 0, 3))[i], u64(col(r, 0, 4))[i], `t.signal[2] ≡ macd.signal (barre ${i} — pas la colonne 0)`);
  }
});

test('S1 §2g-bis — def MULTI-INSTANCIÉ : les noms de champs viennent du NŒUD, jamais de l’ann (classe R22-Z2, revue r4)', () => {
  // Un corps de def est le seul AST abaissé PLUSIEURS fois : l'ann (last-write-wins) y est
  // périmée. Deux instanciations à récepteurs kernel-record DIFFÉRENTS doivent compiler et
  // fenêtrer chacune SES champs (pré-fix : « projection .upper hors record » sur le macd).
  const data = mkData(40);
  const r = runBoth(dagOf([
    'def mk(x) = x.toTable(2)',
    'a = mk(macd(close))',
    'b = mk(bollinger(close, 5))',
    'plot a.macd[1], macd(close).macd, b.upper[1], bollinger(close, 5).upper',
  ].join('\n')), data, 'def-multi');
  for (let i = 0; i < 40; i++) {
    assert.equal(u64(col(r, 0, 0))[i], u64(col(r, 0, 1))[i], `a.macd[1] ≡ macd (barre ${i})`);
    assert.equal(u64(col(r, 0, 2))[i], u64(col(r, 0, 3))[i], `b.upper[1] ≡ bollinger.upper (barre ${i})`);
  }
});

test('S1 §4b — budget : toTable(32) sur 6 champs + rows/count vit sous MAX_NODES', () => {
  const d = dagOf('t = series("ETH-USD").toTable(32)\nplot t.count, rows(t)[31].close');
  assert.ok(d.nodes.length < MAX_NODES, `nœuds ${d.nodes.length} < ${MAX_NODES}`);
});

// ── §5 gate I7 (wasm) ───────────────────────────────────────────────────────

test('S1 §5 — gate I7 : les programmes-table S1 compilent en WASM byte-identique', () => {
  const data = mkData(16);
  for (const src of [
    't = {c: close, v: volume}.toTable(4)\nplot t.count, t.c[0], t.live[0]',
    't = {c: close}.toTable(3)\nplot rows(t)[0].c, fold(map(rows(t), (x) -> nz(x.c, 0)), 0, (a, y) -> a + y)',
    't = collect({h: high, l: low}.toTable(5))\nplot t.count, t.h[4] - t.l[4]',
    't = macd(close).toTable(3)\nplot t.macd[2], t.signal[0], t.count', // récepteur kernel-record (proj sous colonnes, revue r4)
  ]) {
    const dag = dagOf(src);
    runBoth(dag, data, src.split('\n').pop());
    const w = compileDagWasm(dag);
    assert.ok(w.ok, `gate I7 : ${src.split('\n').pop()} — ${w.ok ? '' : w.error}`);
    assert.equal(w.optDiag, undefined, 'optimiseur non écarté');
  }
});
