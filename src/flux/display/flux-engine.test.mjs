// src/flux/display/flux-engine.test.mjs — P2 étape 6 : le seam engine-core RÉEL.
//
// Le VRAI moteur sync (createEngineCore) sert un def flux : (a) via def.live (REC wasm,
// replay checkpointé) et (b) en fallback batch quand make(cfg) rend null — mêmes octets
// par I7 dans les deux cas, comparés à precompute-style def.compute. Vérifie aussi la
// discipline cols.rev (le cache de run partagé s'invalide au tick) et que l'équivalence
// des types NATIFS est intacte (le seam est additif).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEngineCore } from '../../indicators/engine-core.ts';
import { INDICATOR_REGISTRY } from '../../indicators/registry.ts';
import { createFluxService } from './flux-service.ts';
import { handleCompile } from './flux-compile-impl.ts';
import { mkWalk, hostileDatasets } from '../../../tests/flux-lawkit.mjs';
import { COLOR_RGB, COLOR_A, colorJoin } from '../../indicators/color-split.ts'; // S11 : le transport sans perte de la couleur
import { instSeriesKey } from '../../indicators/instances.ts'; // S11 : LA clé que l'hôte compose — l'égalité prouve le câblage sans navigateur

const directTransport = async (req) => handleCompile({ ...req, reqId: 1 });

function series(n, seed = 21) {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), vol = new Float64Array(n);
  let p = 800;
  for (let i = 0; i < n; i++) {
    const op = p;
    p = Math.max(1, p + (rnd() - 0.5) * 6);
    o[i] = op; c[i] = p;
    h[i] = Math.max(op, p) + rnd(); l[i] = Math.min(op, p) - rnd();
    vol[i] = 50 + rnd() * 100;
  }
  return { o, h, l, c, vol, timeAt: (i) => 1700000000 + i * 60 };
}
const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

const SRC = 'plot ema(close, 12)\nplot rsi(close, 9)';

async function setupFluxType(id) {
  const svc = createFluxService({ transport: directTransport, idb: null });
  const r = svc.register(INDICATOR_REGISTRY, SRC, { id });
  assert.ok(r.ok);
  await svc.whenIdle();
  return { svc, types: r.types };
}

test('engine-core — S4-P2 : le PETIT bucket sert un historique PLUS GRAND que lui, fenêtré, ≡ compute à l\'octet', async () => {
  const { svc, types } = await setupFluxType('eng1');
  try {
    const n = 2600; // > bucket 2048 : l'ANCIEN régime rendait make null et kickait 4096 —
    // le régime fenêtré (feed/emit) sert avec le module 2048 : warmup (sans borne de
    // capacité) pour les barres nourries, émission ≤ fenêtre ≤ 2048.
    const s = series(n, 33);
    const eng = createEngineCore({ K: 1024 });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    eng.setInstances({ gen: 1, specs: [{ key: 'fx1', type: types[0], cfg: {} }] });
    const def = INDICATOR_REGISTRY[types[0]];
    const bundleCols = eng._bundle().cols;
    const full = def.compute(bundleCols, def.defaults);
    const want = full[def.series[0].name];
    // l'ORACLE ci-dessus est le régime BATCH : il kicke légitimement son bucket 4096
    // (size par n). On règle ses compiles AVANT de mesurer le delta du chemin LIVE.
    await svc.whenIdle();
    const compiles0 = svc.stats().compiles;
    const makes0 = svc.stats().liveMakes;
    const p1 = eng.values({ gen: 1, reqId: 1, ids: ['fx1'], a: 1500, b: 2599 });
    const key = Object.keys(p1.cols)[0];
    assert.deepEqual(bytes(p1.cols[key]), bytes(want.slice(1500, 2600)), 'fenêtré (2048 sur 2600 barres, replay depuis checkpoint 1024) ≡ compute');
    assert.ok(svc.stats().liveMakes > makes0, 'le stepper wasm a servi (jamais le fallback batch)');
    assert.equal(svc.stats().liveNulls, 0, 'make ne rend PLUS null sur un grand historique');
    await svc.whenIdle();
    assert.equal(svc.stats().compiles, compiles0, 'AUCUNE compile géante kickée par le chemin live (le 2048 suffit)');
    // fenêtres aux frontières : depuis 0, à cheval sur K, et la queue
    for (const [a, b] of [[0, 400], [1023, 1200], [2047, 2599], [2599, 2599]]) {
      const r = eng.values({ gen: 1, reqId: 10 + a, ids: ['fx1'], a, b });
      assert.deepEqual(bytes(r.cols[key]), bytes(want.slice(a, b + 1)), `fenêtre [${a}, ${b}] ≡ compute`);
    }
    // la SECONDE série du def (rsi) traverse aussi (multi-defs du même script)
    const def2 = INDICATOR_REGISTRY[types[1]];
    eng.setInstances({ gen: 1, specs: [{ key: 'fx1', type: types[0], cfg: {} }, { key: 'fx2', type: types[1], cfg: {} }] });
    const p3 = eng.values({ gen: 1, reqId: 4, ids: ['fx2'], a: 2000, b: 2599 });
    const key2 = Object.keys(p3.cols)[0];
    const full2 = def2.compute(bundleCols, def2.defaults);
    assert.deepEqual(bytes(p3.cols[key2]), bytes(full2[def2.series[0].name].slice(2000, 2600)), '2e def du script ≡ compute');
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

test('S11 (§10) — la COULEUR fenêtrée ≡ la couleur PLEINE à l’octet, sur toutes les frontières', async () => {
  // LA loi de la tranche. Le canal `{ color: }` voyage désormais par DEUX colonnes f32 du
  // moteur (color-split.ts : rgb24 + alpha8, exactes en f32), écrites PENDANT le replay
  // fenêtré des séries. La loi est la relation métamorphique M5 appliquée à la couleur :
  //     plein[a..b]  ≡  fenêtré[0..b−a]   — à l'octet, u32 par u32.
  // Si elle tient sur les frontières (départ 0, à cheval sur K, queue, barre unique), le
  // fenêtrage est correct ; si elle casse d'un cran, c'est le rebase par l'origine qui manque.
  const CSRC = 'plot ema(close, 12) { color: if close > ema(close, 12) then up else down }';
  const svc = createFluxService({ transport: directTransport, idb: null });
  const r = svc.register(INDICATOR_REGISTRY, CSRC, { id: 'engC' });
  assert.ok(r.ok, JSON.stringify(r));
  const types = r.types;
  try {
    await svc.whenIdle();
    const n = 2600;
    const s = series(n, 77);
    const eng = createEngineCore({ K: 1024 });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    eng.setInstances({ gen: 1, specs: [{ key: 'cx', type: types[0], cfg: {} }] });
    const def = INDICATOR_REGISTRY[types[0]];
    assert.equal(typeof def.perBarColor, 'function', 'le def porte bien un canal couleur');
    // l'ORACLE : le run PLEIN, le chemin d'avant la tranche
    const wantU32 = def.perBarColor(eng._bundle().cols, def.defaults);
    assert.ok(wantU32 instanceof Uint32Array && wantU32.length === n);
    assert.ok([...wantU32].some((v) => v !== 0), 'l’oracle porte de vraies couleurs (test non vacuous)');
    await svc.whenIdle();
    const makes0 = svc.stats().liveMakes;
    for (const [a, b] of [[0, 400], [1023, 1200], [1500, 2599], [2047, 2599], [2599, 2599]]) {
      const p = eng.values({ gen: 1, reqId: 100 + a, ids: ['cx'], a, b });
      // la clé est EXACTEMENT celle que l'hôte compose (`col(k, name)` = ECOLS[instSeriesKey(k, name)]) :
      // sans cette égalité, l'hôte ne TROUVERAIT pas les colonnes et retomberait EN SILENCE sur le
      // run plein — couleurs justes, tranche sans effet. Le seul lien vérifiable sans navigateur.
      const kRgb = instSeriesKey('cx', COLOR_RGB), kA = instSeriesKey('cx', COLOR_A);
      assert.ok(p.cols[kRgb] && p.cols[kA], `l'hôte trouve les deux colonnes à SA clé [${a},${b}]`);
      const rgb = p.cols[kRgb], al = p.cols[kA];
      assert.equal(rgb.length, b - a + 1, 'colonne rebasée sur la fenêtre');
      for (let i = a; i <= b; i++) {
        assert.equal(colorJoin(rgb[i - a], al[i - a]), wantU32[i] >>> 0,
          `couleur fenêtrée ≠ pleine à la barre ${i} (fenêtre [${a},${b}])`);
      }
    }
    assert.ok(svc.stats().liveMakes > makes0, 'le stepper wasm a bien servi (pas le fallback batch)');
    // la GÉOMÉTRIE du même pull reste elle aussi ≡ compute : la couleur ne perturbe pas les séries
    const full = def.compute(eng._bundle().cols, def.defaults);
    const p2 = eng.values({ gen: 1, reqId: 900, ids: ['cx'], a: 1500, b: 2599 });
    const kSer = Object.keys(p2.cols).find((k) => k.endsWith(def.series[0].name));
    assert.deepEqual(bytes(p2.cols[kSer]), bytes(full[def.series[0].name].slice(1500, 2600)), 'la série du MÊME pull ≡ compute');
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

test('S11 (§10) — un def SANS canal couleur n’ajoute AUCUNE sortie (descripteur byte-identique)', async () => {
  const { svc, types } = await setupFluxType('engNoC');
  try {
    const n = 1200;
    const s = series(n, 88);
    const eng = createEngineCore({ K: 1024 });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    eng.setInstances({ gen: 1, specs: [{ key: 'nc', type: types[0], cfg: {} }] });
    await svc.whenIdle();
    const p = eng.values({ gen: 1, reqId: 1, ids: ['nc'], a: 500, b: 900 });
    const names = Object.keys(p.cols);
    assert.equal(names.length, 1, 'une seule colonne : la série — la tranche est INERTE sans canal');
    assert.ok(!p.cols[instSeriesKey('nc', COLOR_RGB)] && !p.cols[instSeriesKey('nc', COLOR_A)], 'aucune colonne couleur');
    assert.equal(typeof INDICATOR_REGISTRY[types[0]].perBarColor, 'undefined');
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

test('engine-core — S4-P2 F1 : setInstances PENDANT la compile → ready → pull 1 PERSISTE (cold-seed) → pull 2 en O(K+fenêtre)', async () => {
  const svc = createFluxService({ transport: directTransport, idb: null });
  const r = svc.register(INDICATOR_REGISTRY, SRC, { id: 'engF1' });
  assert.ok(r.ok);
  const types = r.types;
  try {
    // PAS de whenIdle : le module 2048 est EN COMPILE — l'ordre du finding F1
    const n = 1600;
    const s = series(n, 44);
    const K = 256;
    const eng = createEngineCore({ K });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    const def = INDICATOR_REGISTRY[types[0]];
    // témoin structurel : compte les APPELS advance du descripteur (le remplaçant est posé
    // AVANT setInstances — le desc du moteur capture la version enrobée)
    const walk = { n: 0 };
    const origAdvance = def.live.advance;
    def.live.advance = (...args) => { walk.n++; return origAdvance(...args); };
    // #12(d) : le nourrissage passe par feedRange (plages) — compter les BARRES MARCHÉES des 2 canaux
    const origFeed = def.live.feedRange;
    def.live.feedRange = (sp, st, b, i0, i1) => { const j = origFeed(sp, st, b, i0, i1); if (j > i0) walk.n += j - i0; return j; };
    eng.setInstances({ gen: 1, specs: [{ key: 'f1', type: types[0], cfg: {} }] }); // coldCompute : make NULL (compile en vol) ⇒ aucun rec
    // pull PENDANT la compile : fallback batch, octets déjà justes
    const full = def.compute(eng._bundle().cols, def.defaults);
    const want = full[def.series[0].name];
    const p0 = eng.values({ gen: 1, reqId: 1, ids: ['f1'], a: 1200, b: 1500 });
    const key = Object.keys(p0.cols)[0];
    assert.deepEqual(bytes(p0.cols[key]), bytes(want.slice(1200, 1501)), 'pendant la compile : batch ≡ compute');
    assert.equal(walk.n, 0, 'aucun advance (le batch ne passe pas par le descripteur)');
    await svc.whenIdle(); // le module 2048 est prêt — RIEN n'a rejoué coldCompute (l'ordre F1)
    // pull 1 : cold-seed depuis 0 (aucun checkpoint) — marche l'historique ET PERSISTE
    const p1 = eng.values({ gen: 1, reqId: 2, ids: ['f1'], a: 1200, b: 1500 });
    assert.deepEqual(bytes(p1.cols[key]), bytes(want.slice(1200, 1501)), 'pull 1 (cold-seed) ≡ compute');
    const walkColdSeed = walk.n;
    assert.ok(walkColdSeed >= n - 100, `le cold-seed a marché l'historique (${walkColdSeed} advances)`);
    // pull 2 : repart du checkpoint persisté — O(K + fenêtre), JAMAIS une re-marche
    walk.n = 0;
    const p2 = eng.values({ gen: 1, reqId: 3, ids: ['f1'], a: 1200, b: 1500 });
    assert.deepEqual(bytes(p2.cols[key]), bytes(want.slice(1200, 1501)), 'pull 2 ≡ compute');
    assert.ok(walk.n <= K + (1500 - 1200 + 1) + 2, `pull 2 en O(K+fenêtre) : ${walk.n} advances ≤ ${K + 303}`);
    def.live.advance = origAdvance;
    def.live.feedRange = origFeed;
  } finally { svc.dispose(); for (const t of r.types) delete INDICATOR_REGISTRY[t]; }
});

test('engine-core — S4-P2 (revue passe-1 F3) : le cold-seed persiste JUSQU\'À committedN — un pan à DROITE de la 1re vue reste O(K+fenêtre)', async () => {
  const svc = createFluxService({ transport: directTransport, idb: null });
  const r = svc.register(INDICATOR_REGISTRY, SRC, { id: 'engF3' });
  assert.ok(r.ok);
  const types = r.types;
  try {
    const n = 1600, K = 256;
    const s = series(n, 45);
    const eng = createEngineCore({ K });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    const def = INDICATOR_REGISTRY[types[0]];
    const walk = { n: 0 };
    const origAdvance = def.live.advance;
    def.live.advance = (...args) => { walk.n++; return origAdvance(...args); };
    // #12(d) : le nourrissage passe par feedRange (plages) — compter les BARRES MARCHÉES des 2 canaux
    const origFeed = def.live.feedRange;
    def.live.feedRange = (sp, st, b, i0, i1) => { const j = origFeed(sp, st, b, i0, i1); if (j > i0) walk.n += j - i0; return j; };
    eng.setInstances({ gen: 1, specs: [{ key: 'f3', type: types[0], cfg: {} }] }); // make null (compile en vol)
    await svc.whenIdle();
    const full = def.compute(eng._bundle().cols, def.defaults);
    const want = full[def.series[0].name];
    // pull 1 : fenêtre HORS bord droit (l'utilisateur a scrollé pendant la compile) —
    // la marche de persistance POURSUIT au-delà de b jusqu'à committedN
    const key = (() => { const p = eng.values({ gen: 1, reqId: 1, ids: ['f3'], a: 500, b: 700 }); return Object.keys(p.cols)[0]; })();
    // pull 2 : LOIN À DROITE de la 1re fenêtre — sans l'extension, re-marche O(a) ; avec : O(K+fenêtre)
    walk.n = 0;
    const p2 = eng.values({ gen: 1, reqId: 2, ids: ['f3'], a: 1300, b: 1500 });
    assert.deepEqual(bytes(p2.cols[key]), bytes(want.slice(1300, 1501)), 'pan droit ≡ compute');
    assert.ok(walk.n <= K + (1500 - 1300 + 1) + 2, `pan droit en O(K+fenêtre) : ${walk.n} advances ≤ ${K + 203}`);
    def.live.advance = origAdvance;
    def.live.feedRange = origFeed;
  } finally { svc.dispose(); for (const t of r.types) delete INDICATOR_REGISTRY[t]; }
});

test('engine-core — S4-P2 : couture committedN/région live (setLive réécrit, tick appende) — fenêtré ≡ compute à CHAQUE état', async () => {
  const { svc, types } = await setupFluxType('engLive');
  try {
    const n = 900, committedN = 840; // région live de 60 barres
    const s = series(n, 66);
    const eng = createEngineCore({ K: 256 });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN });
    eng.setInstances({ gen: 1, specs: [{ key: 'lv', type: types[0], cfg: {} }] });
    const def = INDICATOR_REGISTRY[types[0]];
    const pullEq = (tag, a, b) => {
      const full = def.compute(eng._bundle().cols, def.defaults)[def.series[0].name];
      const r = eng.values({ gen: 1, reqId: 1, ids: ['lv'], a, b });
      assert.deepEqual(bytes(r.cols[Object.keys(r.cols)[0]]), bytes(full.slice(a, b + 1)), `${tag} [${a},${b}] ≡ compute`);
    };
    pullEq('état initial (fenêtre à cheval sur la couture)', 800, 899);
    // setLive : la région [committedN, n) est RÉÉCRITE in-place — les checkpoints committed tiennent
    const s2 = series(n, 67);
    eng.setLive({ gen: 1, committedN, n,
      o: s2.o.subarray(committedN, n), h: s2.h.subarray(committedN, n), l: s2.l.subarray(committedN, n), c: s2.c.subarray(committedN, n), vol: s2.vol.subarray(committedN, n) });
    pullEq('après setLive (live réécrit)', 780, 899);
    // tick : une barre appendée (croissance de forme — bundle.cols RECRÉÉ par viewBundle)
    eng.tick({ gen: 1, bar: { o: 500, h: 505, l: 495, c: 503, v: 42 } });
    pullEq('après tick (n+1, cols recréé)', 820, 900);
    pullEq('fenêtre ENTIÈREMENT live', 850, 900);
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

test('engine-core — S4-P2 : au-delà de WINDOW_BUCKET_MAX le live refuse SANS kicker (le batch sert, aucune compile géante)', async () => {
  const { svc, types } = await setupFluxType('engBig');
  try {
    const n = 5200; // fullSpan 5200 > 4096 : le chemin live ne doit NI servir NI kicker
    const s = series(n, 88);
    const eng = createEngineCore({ K: 1024 });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    eng.setInstances({ gen: 1, specs: [{ key: 'bg', type: types[0], cfg: {} }] });
    const def = INDICATOR_REGISTRY[types[0]];
    const full = def.compute(eng._bundle().cols, def.defaults);
    const want = full[def.series[0].name];
    // l'oracle (régime batch) kicke SON bucket 8192 — réglé AVANT la mesure du chemin live
    await svc.whenIdle();
    const compiles0 = svc.stats().compiles;
    const r = eng.values({ gen: 1, reqId: 1, ids: ['bg'], a: 0, b: n - 1 }); // le pull fullSpan (lodK>1)
    assert.deepEqual(bytes(r.cols[Object.keys(r.cols)[0]]), bytes(want), 'fullSpan géant : le batch sert, ≡ compute');
    assert.ok(svc.stats().liveNulls >= 1, 'make null au-delà de la borne fenêtre');
    await svc.whenIdle();
    assert.equal(svc.stats().compiles, compiles0, 'AUCUN kick du chemin live au-delà de WINDOW_BUCKET_MAX');
    // et une fenêtre NORMALE sur le même grand historique reste servie fenêtrée par le 2048
    const makes0 = svc.stats().liveMakes;
    const rw = eng.values({ gen: 1, reqId: 2, ids: ['bg'], a: 4800, b: 5100 });
    assert.deepEqual(bytes(rw.cols[Object.keys(rw.cols)[0]]), bytes(want.slice(4800, 5101)), 'fenêtre K=1 sur grand historique ≡ compute');
    assert.ok(svc.stats().liveMakes > makes0, 'servie par le stepper fenêtré');
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

test('engine-core — make(cfg) null ⇒ fallback BATCH par instance, mêmes octets ; tick bump cols.rev (memo invalidé)', async () => {
  const { svc, types } = await setupFluxType('eng2');
  try {
    const n = 600;
    const s = series(n, 55);
    const eng = createEngineCore({ K: 256 });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    const def = INDICATOR_REGISTRY[types[0]];
    // sabote make → null (module « pas prêt ») : l'instance DOIT servir en batch
    const realMake = def.live.make;
    def.live.make = () => null;
    eng.setInstances({ gen: 1, specs: [{ key: 'fb', type: types[0], cfg: {} }] });
    const { cols } = eng.values({ gen: 1, reqId: 1, ids: ['fb'], a: 100, b: 599 });
    const key = Object.keys(cols)[0];
    const full = def.compute(eng._bundle().cols, def.defaults);
    assert.deepEqual(bytes(cols[key]), bytes(full[def.series[0].name].slice(100, 600)), 'fallback batch ≡ compute');
    def.live.make = realMake;
    // cols.rev : bumpé par le tick same-bucket (écriture in-place) — le memo de run s'invalide
    const rev0 = eng._bundle().cols.rev;
    assert.ok(Number.isInteger(rev0), 'le moteur déclare sa discipline de révision');
    eng.tick({ gen: 1, bar: { o: 100, h: 101, l: 99, c: 100.5, v: 10 } });
    const rev1 = eng._bundle().cols.rev;
    assert.ok(rev1 > rev0, 'tick (croissance) bump rev');
    eng.tick({ gen: 1, replace: true, bar: { o: 100, h: 102, l: 99, c: 101, v: 12 } });
    assert.ok(eng._bundle().cols.rev > rev1, 'tick same-bucket (in-place) bump rev AUSSI');
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

// ── P2.7 Flying Start (Slice F) : la propriété DE BOUT EN BOUT, serveur EXPLICITE ──────
// L'architecture as-built EST le Flying Start du catalogue : make() re-sondé à CHAQUE
// pull (values), miss ⇒ def.compute → runFor → wasmRunner null ⇒ runDag INTERP sert le
// premier paint pendant que compile+gate tournent en fond ; le pull suivant post-ready
// upgrade vers le wasm gaté — invisible par I7 (le swap par replay du catalogue = le
// cold-seed S4-P2). Les tests S4-P2 ci-dessus prouvent « ≡ compute » à chaque phase ;
// ICI on verrouille l'IDENTITÉ DU SERVEUR (stats : le wasm sondé a MISS, zéro serve wasm
// pendant la compile, le stepper prend après) et l'identité BYTE des colonnes SERVIES à
// travers le swap (p0 interp ≡ p1 wasm — la surface utilisateur, pas un oracle témoin).
// MUTANT M-F2a (engine-core `if (!sp) continue` — premier-paint supprimé) : TUÉ ici
// (+ 3 frères S4-P2), RESTAURÉ.
test('engine-core — P2.7 Flying Start : interp sert PENDANT la compile (zéro wasm), swap au pull suivant, colonnes byte-identiques', async () => {
  const svc = createFluxService({ transport: directTransport, idb: null });
  const r = svc.register(INDICATOR_REGISTRY, SRC, { id: 'fly' }); // compile kickée — PAS de whenIdle
  assert.ok(r.ok);
  const types = r.types;
  try {
    const n = 900;
    const s = series(n, 121);
    const eng = createEngineCore({ K: 256 });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    eng.setInstances({ gen: 1, specs: [{ key: 'fly', type: types[0], cfg: {} }] });
    // T0 — premier paint PENDANT la compile (aucun await depuis register : le transport
    // async n'a pas pu résoudre — déterministe) : l'interp sert, le wasm n'a JAMAIS servi
    const p0 = eng.values({ gen: 1, reqId: 1, ids: ['fly'], a: 500, b: 899 });
    const key = Object.keys(p0.cols)[0];
    assert.equal(p0.cols[key].length, 400, 'premier paint servi immédiatement');
    assert.ok(svc.stats().liveNulls >= 1, 'le stepper wasm sondé a MISS (la fenêtre Flying Start)');
    assert.ok(svc.stats().runnerMisses >= 1, 'le runner batch wasm aussi — l\'interp de runFor a servi');
    assert.equal(svc.stats().runnerServes, 0, 'ZÉRO serve wasm pendant la compile');
    assert.equal(svc.stats().liveMakes, 0, 'zéro stepper wasm non plus');
    await svc.whenIdle();
    // T1 — le pull suivant upgrade SANS re-register ni re-setInstances (make re-sondé par pull)
    const p1 = eng.values({ gen: 1, reqId: 2, ids: ['fly'], a: 500, b: 899 });
    assert.ok(svc.stats().liveMakes >= 1, 'post-ready : le stepper wasm sert');
    assert.deepEqual(bytes(p1.cols[key]), bytes(p0.cols[key]), 'swap INVISIBLE : interp-first ≡ wasm à l\'octet (I7)');
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

test('engine-core — l\'équivalence des types NATIFS est INTACTE (le seam est additif)', () => {
  // un type natif REC (ema) et un batch-fallback traversent descFor comme avant
  const n = 500;
  const s = series(n, 77);
  const eng = createEngineCore({ K: 128 });
  eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
  eng.setInstances({ gen: 1, specs: [{ key: 'e', type: 'ema', cfg: { period: 20 } }] });
  const { cols } = eng.values({ gen: 1, reqId: 1, ids: ['e'], a: 200, b: 499 });
  assert.ok(cols && Object.keys(cols).length === 1, 'natif servi');
  const col = cols[Object.keys(cols)[0]];
  assert.equal(col.length, 300);
  assert.ok(Number.isFinite(col[299]), 'ema live replay rend des valeurs');
});

test('engine-core — S4-P2 (revue passe-2 HIGH) : fenêtre dans le préfixe WARM-UP d\'un NATIF (rec présent, nearest=-1) — marche BORNÉE par b, jamais O(committedN)', () => {
  // ema : slot0 snapshotté à l'état seed0 (non-warm) ⇒ validFrom=1 ⇒ nearest(a<K) = -1 ALORS
  // QUE le rec existe (coldCompute complet). Sans la garde `!rec`, persist déclenchait la
  // marche prolongée walkEnd=committedN−1 À CHAQUE pull near-start (O(historique) par frame,
  // natifs sur le worker). Avec : cold-seed borné par b — le comportement d'avant S4-P2.
  const n = 20000, K = 1024;
  const s = series(n, 99);
  const eng = createEngineCore({ K });
  eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
  eng.setInstances({ gen: 1, specs: [{ key: 'e', type: 'ema', cfg: { period: 20 } }] });
  const inst = eng._insts().get('e');
  assert.ok(inst, 'instance native miroitée');
  // témoin : enrobe l'advance du descripteur PARTAGÉ (LIVE_OF) — restauré en fin de test
  const desc = inst.desc;
  const orig = desc.advance;
  const walk = { n: 0 };
  desc.advance = (...args) => { walk.n++; return orig(...args); };
  try {
    const a = 5, b = 15; // a < validFrom·K : nearest = -1, rec PRÉSENT
    const r1 = eng.values({ gen: 1, reqId: 1, ids: ['e'], a, b });
    const col = r1.cols[Object.keys(r1.cols)[0]];
    assert.equal(col.length, b - a + 1);
    assert.ok(walk.n <= b + 1, `pull near-start borné par b (${walk.n} ≤ ${b + 1}), jamais une marche committedN=${n}`);
    walk.n = 0;
    eng.values({ gen: 1, reqId: 2, ids: ['e'], a, b });
    assert.ok(walk.n <= b + 1, `re-pull near-start borné aussi (${walk.n}) — aucune re-marche par frame`);
  } finally {
    desc.advance = orig;
  }
});

test('engine-core — S4-P2 (audit deferred) : def flux MULTI-SORTIES (bollinger, 3 séries) fenêtré ≡ compute à l\'octet', async () => {
  // la passe-6 a nommé le trou : le chemin multi-sorties (state[name] par nom, pas ret) n'était
  // épinglé qu'au niveau module (G1) et par les natifs (macd) — jamais un DEF FLUX via values().
  const svc = createFluxService({ transport: directTransport, idb: null });
  const r = svc.register(INDICATOR_REGISTRY, 'b = bollinger(close, 20)\nplot b', { id: 'multi' });
  assert.ok(r.ok);
  const types = r.types;
  try {
    await svc.whenIdle();
    const n = 2600; // > bucket 2048 : le fenêtré sert (feed/emit), pas le batch
    const s = series(n, 111);
    const eng = createEngineCore({ K: 1024 });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    eng.setInstances({ gen: 1, specs: [{ key: 'mb', type: types[0], cfg: {} }] });
    const def = INDICATOR_REGISTRY[types[0]];
    assert.ok(def.series.length >= 3, `def multi-séries (${def.series.length})`);
    const full = def.compute(eng._bundle().cols, def.defaults);
    const makes0 = svc.stats().liveMakes;
    const res = eng.values({ gen: 1, reqId: 1, ids: ['mb'], a: 1500, b: 2400 });
    assert.ok(svc.stats().liveMakes > makes0, 'servi par le stepper fenêtré (jamais le batch)');
    for (const sd of def.series) {
      const k = Object.keys(res.cols).find((key) => key.endsWith('·' + sd.name));
      assert.ok(k, `série ${sd.name} servie`);
      assert.deepEqual(bytes(res.cols[k]), bytes(full[sd.name].slice(1500, 2401)), `série ${sd.name} fenêtrée ≡ compute`);
    }
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

// ── retrofit (audit) : MATRICE scripts flux × fixtures hostiles + morsure LOCALE ──────────
// Gap ciblé : au-dessus, un SEUL script traverse le seam (SRC ema+rsi, + bollinger pour le
// multi-sorties) et TOUJOURS la même walk propre (`series()`) — jamais de trous/±Inf/plateau/
// série courte, et aucune morsure de mutant LOCALE (interdiction de s'appuyer sur
// flux-service.test.mjs, hors-périmètre). Réutilise le testkit partagé (mkWalk/hostileDatasets,
// tests/flux-lawkit.mjs) pour les fixtures ; le même montage flux-service+handleCompile que le
// reste du fichier pour taper le VRAI seam (live wasm gaté, pas l'interp de repli).

// register paramétré par SOURCE (setupFluxType ci-dessus est figé sur SRC) — même montage
// (transport direct, idb null) ; whenIdle AVANT de rendre la main : le module 2048 est prêt
// pour CHAQUE cellule de la matrice (n ≤ 384 partout ci-dessous) — live ET batch tapent le
// wasm gaté, jamais l'interp de repli (ce n'est pas ce que ce fichier verrouille).
async function setupFluxSrc(src, id) {
  const svc = createFluxService({ transport: directTransport, idb: null });
  const r = svc.register(INDICATOR_REGISTRY, src, { id });
  assert.ok(r.ok, `register [${id}]: ${r.ok ? '' : JSON.stringify(r.diagnostics)}`);
  await svc.whenIdle();
  return { svc, types: r.types };
}

// dataset testkit ({time,open,high,low,close,volume} Float64Array, mkWalk/hostileDatasets) →
// entrée setSeries de l'engine ({o,h,l,c,vol,timeAt}) — un pont de FORME seul, zéro donnée
// recalculée.
function toEngineInputs(d) {
  return { o: d.open, h: d.high, l: d.low, c: d.close, vol: d.volume, timeAt: (i) => d.time[i] };
}

// fixture ±Inf (au-delà de hostileDatasets, qui n'en porte pas) : Infinity SIGNÉE injectée à
// intervalle déterministe sur les 4 colonnes lues par les kernels de la matrice (close/high/
// low/volume) — le reste du walk seedé (mkWalk) est intact. Hostile ⇒ aucune garantie OHLC
// réaliste n'est attendue ; seule compte la CONSISTANCE seam live≡batch sous ces octets.
function mkInfFixture(seed, n) {
  const d = mkWalk(seed, n);
  const cols = [d.close, d.high, d.low, d.volume];
  for (let i = 5; i < n; i += 19) cols[i % cols.length][i] = (i % 38 < 19) ? Infinity : -Infinity;
  return d;
}

// fenêtres pullées par fixture : la fenêtre PLEINE toujours (nourrissage complet), + une
// fenêtre décalée (replay depuis un checkpoint non-nul, K=48 ci-dessous) quand la série est
// assez longue pour en porter un — sinon (courte) la fenêtre pleine suffit à couvrir le cas.
function windowsFor(n) {
  const w = [[0, n - 1]];
  if (n > 40) w.push([Math.floor(n * 0.4), n - 1]);
  return w;
}

// MATRICE : « plusieurs kernels + un composite/multi-plot » (l'énoncé de l'audit) — sma
// (recursive simple), rsi (2-lane, sensible aux trous en cascade), macd (multi-sorties, 2e
// famille après bollinger plus haut), et un composite 2 defs/1 script (ema+sma, distinct du
// SRC ema+rsi déjà couvert ailleurs dans ce fichier).
const MATRIX_SCRIPTS = [
  { id: 'mxSma', src: 'plot sma(close, 8)' },
  { id: 'mxRsi', src: 'plot rsi(close, 9)' },
  { id: 'mxMacd', src: 'plot macd(close)' },
  { id: 'mxComposite', src: 'plot ema(close, 6)\nplot sma(close, 15)' },
];

for (const { id, src } of MATRIX_SCRIPTS) {
  test(`engine-core — MATRICE [${id}] × fixtures hostiles (trous/±Inf/plateau/courte) — fenêtré ≡ compute`, async () => {
    const fixtures = [...hostileDatasets(), ['inf', mkInfFixture(0x9f2e, 220)], ['short', mkWalk(0x50a7, 14)]];
    const { svc, types } = await setupFluxSrc(src, id);
    let cells = 0;
    try {
      for (const [fname, d] of fixtures) {
        const n = d.close.length;
        const eng = createEngineCore({ K: 48 });
        eng.setSeries({ gen: 1, ...toEngineInputs(d), committedN: n });
        eng.setInstances({ gen: 1, specs: types.map((t, ti) => ({ key: 'k' + ti, type: t, cfg: {} })) });
        for (let ti = 0; ti < types.length; ti++) {
          const def = INDICATOR_REGISTRY[types[ti]];
          const full = def.compute(eng._bundle().cols, def.defaults);
          const key = 'k' + ti;
          for (const [a, b] of windowsFor(n)) {
            const r = eng.values({ gen: 1, reqId: 1, ids: [key], a, b });
            for (const sd of def.series) {
              const ck = Object.keys(r.cols).find((kk) => kk.endsWith('·' + sd.name));
              assert.ok(ck, `[${fname}] ${types[ti]} série ${sd.name} servie [${a},${b}]`);
              assert.deepEqual(
                bytes(r.cols[ck]), bytes(full[sd.name].slice(a, b + 1)),
                `[${fname}] ${types[ti]} ${sd.name} fenêtre [${a},${b}] (n=${n}) ≡ compute`,
              );
              cells++;
            }
          }
        }
      }
    } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
    assert.ok(cells >= fixtures.length, `matrice couverte (${cells} cellules fixture×type×série×fenêtre pour [${id}])`);
  });
}

// ── morsure LOCALE de mutant (auto-contenue : AUCUNE dépendance à flux-service.test.mjs) ──

test('engine-core — MORSURE mutant LOCALE (nourrissage abandonné) : advance() no-op pendant le warm-up ⇒ la fenêtre diverge de ≡ compute', async () => {
  const { svc, types } = await setupFluxSrc('plot rsi(close, 9)', 'mutDrop');
  const def = INDICATOR_REGISTRY[types[0]];
  const origAdvance = def.live.advance;
  const origFeed = def.live.feedRange; // #12(d) : restauré avec advance
  try {
    const [, d] = hostileDatasets().find(([nm]) => nm === 'walk');
    const n = d.close.length;
    const a = 100, b = 140; // bien après le warm-up (9) : l'oracle y est fini par construction
    const eng = createEngineCore({ K: 48 });
    eng.setSeries({ gen: 1, ...toEngineInputs(d), committedN: n });
    const full = def.compute(eng._bundle().cols, def.defaults);
    const want = full[def.series[0].name];
    assert.ok(Number.isFinite(want[a]) && Number.isFinite(want[b]), 'garde-fou : oracle fini sur toute la fenêtre (le mutant doit être PROUVÉ, pas accidentel)');

    // témoin sain : AVANT toute mutation, une 1re clé sert ≡ compute (le montage est correct)
    eng.setInstances({ gen: 1, specs: [{ key: 'base', type: types[0], cfg: {} }] });
    const rBase = eng.values({ gen: 1, reqId: 1, ids: ['base'], a, b });
    assert.deepEqual(bytes(rBase.cols[Object.keys(rBase.cols)[0]]), bytes(want.slice(a, b + 1)), 'témoin sain : ≡ compute AVANT mutation');

    // MUTANT (nourrissage abandonné) : engine-core nourrit (emit=false) tout l'historique < a
    // au cold-seed (coldCompute) ET au replay (values) — un refactor plausible court-circuite
    // cet appel (ex. `if (emit) advance(...)` sans branche else). Le module wasm n'avance
    // ALORS JAMAIS pendant le warm-up : bars() reste bloqué à 0 ; au premier bar ÉMIS, le
    // garde-fou de contiguïté de recAdvance (« i !== mod.bars() ») détecte l'incohérence et
    // sert des na — PARTOUT dans la fenêtre, à CHAQUE bar suivant (bars() ne recolle jamais).
    // Une clé NEUVE ('mut') capture ce remplaçant à SON setInstances (la clé 'base' garde son
    // desc d'avant-mutation — même idiome que le test F1 plus haut, ligne ~104).
    // #12(d) : masquer feedRange AVEC le mutant — le nourrissage par plages contournerait
    // l'advance muté (chemin batch), le mutant « abandon du nourrissage » doit rester
    // exprimable sur le chemin par-barre qu'il mute (adaptation structurelle, méthode §3.2)
    def.live.feedRange = undefined;
    def.live.advance = (sp, st, bb, i, emit) => (emit === false ? NaN : origAdvance(sp, st, bb, i, emit));
    eng.setInstances({ gen: 1, specs: [{ key: 'base', type: types[0], cfg: {} }, { key: 'mut', type: types[0], cfg: {} }] });
    const rMut = eng.values({ gen: 1, reqId: 2, ids: ['mut'], a, b });
    def.live.advance = origAdvance;
    def.live.feedRange = origFeed; // restauré AVANT toute assertion qui pourrait jeter

    const gotMut = rMut.cols[Object.keys(rMut.cols)[0]];
    assert.notDeepEqual(bytes(gotMut), bytes(want.slice(a, b + 1)), 'MUTANT (nourrissage abandonné) TUÉ : la fenêtre diverge — nos assertions ≡ compute l\'auraient attrapé');
    assert.ok(Array.from(gotMut).every((v) => Number.isNaN(v)), 'signature du mutant : na en cascade (bars() désynchronisé, plus jamais contigu)');
  } finally { def.live.advance = origAdvance;
    def.live.feedRange = origFeed; svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

test('engine-core — MORSURE mutant LOCALE (off-by-one à la frontière d\'émission) : 1re barre de fenêtre classée warm-up ⇒ diverge, ponctuel', async () => {
  const { svc, types } = await setupFluxSrc('plot macd(close)', 'mutOff1');
  const def = INDICATOR_REGISTRY[types[0]];
  const origAdvance = def.live.advance;
  const origFeed = def.live.feedRange; // #12(d) : restauré avec advance
  try {
    const [, d] = hostileDatasets().find(([nm]) => nm === 'walk');
    const n = d.close.length;
    const a = 120, b = 150; // après le warm-up macd(12,26,9) (~35 barres)
    const eng = createEngineCore({ K: 48 });
    eng.setSeries({ gen: 1, ...toEngineInputs(d), committedN: n });
    const full = def.compute(eng._bundle().cols, def.defaults);

    // témoin sain : AVANT mutation, une 1re clé sert ≡ compute sur les 3 séries
    eng.setInstances({ gen: 1, specs: [{ key: 'base', type: types[0], cfg: {} }] });
    const rBase = eng.values({ gen: 1, reqId: 1, ids: ['base'], a, b });
    for (const sd of def.series) {
      const ck = Object.keys(rBase.cols).find((k) => k.endsWith('·' + sd.name));
      assert.deepEqual(bytes(rBase.cols[ck]), bytes(full[sd.name].slice(a, b + 1)), `témoin sain [${sd.name}] : ≡ compute AVANT mutation`);
    }

    // MUTANT (off-by-one advance à la frontière d'émission) : la borne gauche de la fenêtre
    // devient STRICTE (i>a au lieu de i>=a) — un refactor plausible qui décale l'émission
    // d'une barre (ex. `i - a > 0` au lieu de `i - a >= 0`). engine-core écrit quand même
    // outs[][0] pour i=a (SA propre garde `i>=a` est intacte, hors du descripteur muté) —
    // mais la valeur qui s'y trouve vient de l'état PAS-ENCORE-émis (na) au lieu de la vraie
    // sortie bar a : SEULE la position 0 diverge (dès i=a+1 mod.warmup a fait progresser
    // bars() identiquement à advance ⇒ la fenêtre rouvre et recolle EXACTEMENT).
    def.live.advance = (sp, st, bb, i, emit) => origAdvance(sp, st, bb, i, emit && i > a);
    eng.setInstances({ gen: 1, specs: [{ key: 'base', type: types[0], cfg: {} }, { key: 'mut', type: types[0], cfg: {} }] });
    const rMut = eng.values({ gen: 1, reqId: 2, ids: ['mut'], a, b });
    def.live.advance = origAdvance;
    def.live.feedRange = origFeed;

    let checked = 0;
    for (const sd of def.series) {
      const want = full[sd.name];
      assert.ok(Number.isFinite(want[a]), `garde-fou : compute[${a}] fini pour ${sd.name} (le mutant doit être PROUVÉ, pas accidentel)`);
      const ck = Object.keys(rMut.cols).find((k) => k.endsWith('·' + sd.name));
      const got = rMut.cols[ck];
      assert.ok(Number.isNaN(got[0]), `MUTANT (off-by-one) TUÉ sur ${sd.name} : position 0 → na (attendu ${want[a]}) — ≡ compute l'aurait attrapé`);
      assert.deepEqual(bytes(got.slice(1)), bytes(want.slice(a + 1, b + 1)), `${sd.name} positions ≥1 ≡ compute (le mutant reste localisé à la frontière — pas une désync globale)`);
      checked++;
    }
    assert.ok(checked >= 3, `macd multi-sorties vérifié (${checked} séries)`);
  } finally { def.live.advance = origAdvance;
    def.live.feedRange = origFeed; svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

test('#12(d) câblage warmupRange — feedRange ≡ par-barre AU BIT (K=8, joints de chunks) + le batch a réellement servi', async () => {
  // Deux moteurs jumeaux sur le MÊME def : A = chemin NEUF (feedRange actif, chunks aux
  // frontières K), B = feedRange MASQUÉ (chemin par-barre historique). Sorties de fenêtres
  // (dont joints K et reprise-depuis-checkpoint) BYTE-IDENTIQUES entre A, B et l'oracle
  // batch def.compute. Preuve que le batch a SERVI : advance compté — A n'appelle advance
  // que pour l'émission (les nourrissages passent par warmupRange), B pour chaque barre.
  // Le partage du liveMod entre moteurs est sûr par construction (restore INTÉGRAL par
  // replay — contrat étape 5). MUTANTS (posés/rouges/restaurés à la campagne de scellage
  // de la tranche retrofits) : M-WR1 chunk non aligné à K (stop = i + K) → checkpoints
  // pris au mauvais état → reprise divergente ; M-WR2 feedRange rend i1 SANS nourrir →
  // contiguïté cassée → na ; M-WR3 coercion close ← open dans recFeedRange → octets ≠.
  const { svc, types } = await setupFluxType('engWR');
  try {
    const n = 300;
    const s = series(n, 55);
    const def = INDICATOR_REGISTRY[types[0]];
    assert.equal(typeof def.live.feedRange, 'function', 'le descripteur flux expose feedRange (#12d)');
    // oracle batch (précompute) — indépendant du chemin live
    const engO = createEngineCore({ K: 8 });
    engO.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    const want = def.compute(engO._bundle().cols, def.defaults)[def.series[0].name];
    // comptage d'advance : actif pour les DEUX moteurs (le wrap vit sur le descripteur partagé)
    const counts = { on: 0 };
    const origAdvance = def.live.advance;
    const origFeed = def.live.feedRange; // #12(d) : restauré avec advance
    def.live.advance = (...args) => { counts.on++; return origAdvance(...args); };
    try {
      // twin A — feedRange ACTIF
      const engA = createEngineCore({ K: 8 });
      engA.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
      counts.on = 0;
      engA.setInstances({ gen: 1, specs: [{ key: 'wr', type: types[0], cfg: {} }] }); // coldCompute (module prêt : whenIdle au setup)
      const pA0 = engA.values({ gen: 1, reqId: 1, ids: ['wr'], a: 100, b: 180 });
      const nA = counts.on;
      // twin B — feedRange MASQUÉ (chemin historique)
      const savedFeed = def.live.feedRange;
      delete def.live.feedRange;
      let engB;
      try {
        engB = createEngineCore({ K: 8 });
        engB.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
        counts.on = 0;
        engB.setInstances({ gen: 1, specs: [{ key: 'wr', type: types[0], cfg: {} }] });
        const pB0 = engB.values({ gen: 1, reqId: 2, ids: ['wr'], a: 100, b: 180 });
        const nB = counts.on;
        const key = Object.keys(pA0.cols)[0];
        assert.deepEqual(bytes(pA0.cols[key]), bytes(pB0.cols[Object.keys(pB0.cols)[0]]), 'fenêtre [100,180] : A (batch) ≡ B (par-barre) au bit');
        assert.deepEqual(bytes(pA0.cols[key]), bytes(want.slice(100, 181)), 'A ≡ oracle compute');
        assert.ok(nA < nB / 2, `le batch a SERVI : advance A=${nA} ≪ B=${nB} (nourrissage par plages)`);
        // revue retrofits A-F1 : DENSITÉ du chemin COLDCOMPUTE (le constructeur PRIMAIRE des
        // checkpoints — sa propre arithmétique de chunk, engine-core coldCompute, distincte du
        // replay) : le setInstances d'engA a couru module-PRÊT ⇒ ses checkpoints viennent de
        // coldCompute chunké. Mutant M-WR4 (stop = i - i%K + 2*K dans coldCompute) : densité
        // ÷2 (slots impairs à −1), sorties byte-correctes ⇒ SEULE cette assertion le voit.
        const recA = engA._bundle().store.get('wr');
        assert.ok(recA, 'checkpoints coldCompute alloués');
        for (let c = 0; c < Math.ceil(n / 8); c++) {
          assert.equal(recA.barOf[c], c * 8, `coldCompute slot ${c} : checkpoint à ${c * 8} (M-WR4 : trou ici)`);
        }
        // fenêtres aux JOINTS de chunks/frontières K + reprise depuis checkpoint + queue
        for (const [a, b] of [[0, 20], [7, 9], [8, 8], [63, 65], [150, 299], [299, 299]]) {
          const rA = engA.values({ gen: 1, reqId: 100 + a, ids: ['wr'], a, b });
          const rB = engB.values({ gen: 1, reqId: 200 + a, ids: ['wr'], a, b });
          const kA = Object.keys(rA.cols)[0], kB = Object.keys(rB.cols)[0];
          assert.deepEqual(bytes(rA.cols[kA]), bytes(rB.cols[kB]), `fenêtre [${a},${b}] : A ≡ B`);
          assert.deepEqual(bytes(rA.cols[kA]), bytes(want.slice(a, b + 1)), `fenêtre [${a},${b}] : A ≡ compute`);
        }
      } finally {
        def.live.feedRange = savedFeed;
      }
    } finally {
      def.live.advance = origAdvance;
    }
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});

test('#12(d) DENSITÉ des checkpoints — persist au PREMIER PULL (préfixe+fenêtre+suffixe chunkés) : un slot tous les K, aucun trou', async () => {
  // Le seul hasard réel du chunking est un checkpoint MANQUÉ (octets INCHANGÉS — un trou
  // ne change que le coût de replay). Verrou = densité du store : après le pull persistant
  // (cold-seed via values : préfixe nourri < a, fenêtre [a,b] émise, suffixe nourri > b —
  // les 3 régimes de chunk), CHAQUE slot c porte barOf[c] = c·K. MUTANT M-WR1v (values-walk :
  // nextK = i + K, chunk non aligné) → le suffixe saute des frontières → trous → ROUGE.
  const svc = createFluxService({ transport: directTransport, idb: null });
  const r = svc.register(INDICATOR_REGISTRY, SRC, { id: 'engWRd' });
  assert.ok(r.ok);
  const types = r.types;
  try {
    const n = 300, K = 8;
    const s = series(n, 66);
    const eng = createEngineCore({ K });
    eng.setSeries({ gen: 1, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.vol, timeAt: s.timeAt, committedN: n });
    eng.setInstances({ gen: 1, specs: [{ key: 'wrd', type: types[0], cfg: {} }] }); // module EN COMPILE : make null ⇒ coldCompute no-op
    await svc.whenIdle(); // module prêt — AUCUN coldCompute rejoué (ordre F1) : le 1er pull persiste
    const p = eng.values({ gen: 1, reqId: 1, ids: ['wrd'], a: 100, b: 180 }); // préfixe [0,100) + fenêtre + suffixe (181, 299]
    assert.ok(p && p.cols, 'pull servi');
    const rec = eng._bundle().store.get('wrd');
    assert.ok(rec, 'record de checkpoints alloué par le pull persistant');
    const nCkpt = Math.ceil(n / K);
    for (let c = 0; c < nCkpt; c++) {
      assert.equal(rec.barOf[c], c * K, `slot ${c} : checkpoint à la barre ${c * K} (M-WR1v : trou ici)`);
    }
  } finally { svc.dispose(); for (const t of types) delete INDICATOR_REGISTRY[t]; }
});
