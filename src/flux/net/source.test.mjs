// src/flux/net/source.test.mjs — N10 : profil SOURCE (§7.3) — gates Trade/Bar, couture
// backfill↔live (watermark/splice/dédup/guérison/qualité), aggregate, stampTag, cacheKey.
//
// Axes : (1) gates canoniques via le classifieur SSOT (classes exactes, extras tolérés §189,
// malformés gardés) ; (2) makeSplice — matrice de couture (nominal arrière, watermark,
// chevauchement, dédup/conflit intra-histoire, auto-seal débordement, caps, phases, heal +
// flags de qualité (identique/différent/hors-anneau), I2 strictement croissant, lanes Dec,
// déterminisme) ; (3) runAggregate (fold, recette qui lève, bornes) ; (4) stampTag (matrice
// Index-défaut/Venue/Fx/Metric/extensible/défauts sûrs) ; (5) cacheKey (injectivité adversariale, fail-closed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  validateTradeKind, validateBarKind, makeSplice, runAggregate, stampTag, cacheKey,
  SPLICE_LIVE_BUF_CAP, FLAGGED_TIMES_CAP, QUALITY_RING_K,
} from './source.ts';
import { record, vec, STRING, NUM, TIME, PRICE, VOLUME, DIR, namedKind } from '../lang/kinds.ts';
import { CAPS } from './spec.ts';
import { parseDec } from '../lang/decimal.ts';

const DEC2 = namedKind('decimal', [2]);
const dec = (s) => parseDec(s + 'd');
const okOf = (r) => { if (!('ok' in r)) assert.fail('attendu ok: ' + JSON.stringify(r.err)); return r.ok; };
const B = (t, c = 1, vol = 1) => ({ openTime: t, open: c, high: c, low: c, close: c, volume: vol }); // record Bar canonique §7.3

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. Gates canoniques
// ════════════════════════════════════════════════════════════════════════════════════════

test('gates — Trade/Bar canoniques : classes SSOT exactes, extras tolérés, malformés gardés', () => {
  // les NOMS LONGS de §7.3 sont normatifs (r1) : Trade{time,price,qty,id|na,side|na}, Bar{openTime,open,high,low,close,volume}
  const trade = record([{ name: 'time', kind: TIME }, { name: 'price', kind: DEC2 }, { name: 'qty', kind: NUM }, { name: 'id', kind: STRING }, { name: 'side', kind: STRING }]);
  assert.deepEqual(validateTradeKind(trade), []); // Dec + num + id/side optionnels tolérés (§189)
  const bar = record([{ name: 'openTime', kind: TIME }, { name: 'open', kind: DEC2 }, { name: 'high', kind: DEC2 }, { name: 'low', kind: DEC2 }, { name: 'close', kind: DEC2 }, { name: 'volume', kind: NUM }]);
  assert.deepEqual(validateBarKind(bar), []);
  // manquant / mauvaise classe / NOMS COURTS internes N8 REJETÉS / non-record / malformé
  assert.ok(validateTradeKind(record([{ name: 'time', kind: TIME }, { name: 'price', kind: DEC2 }])).length > 0); // qty absent
  assert.ok(validateTradeKind(record([{ name: 'time', kind: NUM }, { name: 'price', kind: DEC2 }, { name: 'qty', kind: NUM }])).length > 0); // time pas Time
  assert.ok(validateTradeKind(record([{ name: 'time', kind: TIME }, { name: 'price', kind: STRING }, { name: 'qty', kind: NUM }])).length > 0); // price string
  assert.ok(validateTradeKind(record([{ name: 't', kind: TIME }, { name: 'price', kind: DEC2 }, { name: 'qty', kind: NUM }])).length > 0); // forme interne N8 (t) ≠ canonique
  assert.ok(validateBarKind(record([{ name: 'openTime', kind: TIME }, { name: 'open', kind: vec(NUM, 3) }, { name: 'high', kind: DEC2 }, { name: 'low', kind: DEC2 }, { name: 'close', kind: DEC2 }, { name: 'volume', kind: NUM }])).length > 0); // open hors-feuille
  assert.ok(validateBarKind(record([{ name: 't', kind: TIME }, { name: 'o', kind: DEC2 }, { name: 'h', kind: DEC2 }, { name: 'l', kind: DEC2 }, { name: 'c', kind: DEC2 }, { name: 'vol', kind: NUM }])).length > 0); // noms courts rejetés
  assert.ok(validateTradeKind(NUM).length > 0);
  assert.ok(validateTradeKind(null).length > 0);
  assert.doesNotThrow(() => validateTradeKind({ k: 'record', fields: [{ name: 'time', kind: { k: 'dim' } }] })); // kind host-forgé : bord SSOT gardé
});

test('gates — kinds CANONIQUES RÉELS §7.3 (price/volume = dim→F64, side = dir) : le chemin dim du classifieur SSOT est verrouillé [r7]', () => {
  // les schémas §7.3 déclarent open/…: price, volume: volume (kinds DIMENSIONNÉS — la branche
  // k.k === 'dim' de classifyLeaf, PAS la branche num des proxys de test) et side: dir (extra)
  const trade = record([{ name: 'time', kind: TIME }, { name: 'price', kind: PRICE }, { name: 'qty', kind: VOLUME }, { name: 'id', kind: STRING }, { name: 'side', kind: DIR }]);
  assert.deepEqual(validateTradeKind(trade), []);
  const bar = record([{ name: 'openTime', kind: TIME }, { name: 'open', kind: PRICE }, { name: 'high', kind: PRICE }, { name: 'low', kind: PRICE }, { name: 'close', kind: PRICE }, { name: 'volume', kind: VOLUME }]);
  assert.deepEqual(validateBarKind(bar), []);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. makeSplice — la couture
// ════════════════════════════════════════════════════════════════════════════════════════

test('splice — couture nominale : live d\'abord, backfill ARRIÈRE, watermark, chevauchement dédupliqué', () => {
  const s = okOf(makeSplice());
  // (1) live d'abord — bufferisé
  assert.deepEqual(s.onLiveBar(B(300)), []);
  assert.deepEqual(s.onLiveBar(B(400)), []);
  assert.equal(s.phase(), 'seam');
  assert.deepEqual(s.pending(), { liveBuffered: 2, historyHeld: 0 });
  // (2) backfill ARRIÈRE (pages du plus récent au plus ancien) + chevauchement (300 couvert par le live)
  s.onHistoryPage([B(300, 9), B(200)]); //  page 1 (récente) — 300 chevauche le watermark
  s.onHistoryPage([B(100), B(0)]); //       page 2 (ancienne)
  // (3) splice au watermark (300) : histoire < 300 TRIÉE, puis le live
  const out = s.sealSeam();
  assert.deepEqual(out.map((b) => b.openTime), [0, 100, 200, 300, 400]); // strictement croissant
  assert.equal(s.counters().overlapDeduped, 1); //                    la 300 d'histoire (≥ watermark)
  assert.equal(s.phase(), 'live');
  assert.equal(s.lastEmittedT(), 400);
  // live ensuite : passe-through croissant ; tardif rejeté (I2)
  assert.deepEqual(s.onLiveBar(B(500)).map((b) => b.openTime), [500]);
  assert.deepEqual(s.onLiveBar(B(500)), []);
  assert.equal(s.counters().lateDropped, 1);
  // histoire après seal : périmée
  s.onHistoryPage([B(50)]);
  assert.equal(s.counters().staleHistory, 1);
});

test('splice — sans live encore (watermark +∞) : toute l\'histoire émet ; seal idempotent', () => {
  const s = okOf(makeSplice());
  s.onHistoryPage([B(200), B(100)]);
  assert.deepEqual(s.sealSeam().map((b) => b.openTime), [100, 200]);
  assert.deepEqual(s.sealSeam(), []); // idempotent en live
  assert.deepEqual(s.onLiveBar(B(300)).map((b) => b.openTime), [300]);
});

test('splice — dédup intra-histoire : même t identique = bénin, contenu DIFFÉRENT = histConflicts', () => {
  const s = okOf(makeSplice());
  s.onHistoryPage([B(100, 5), B(100, 5)]); // dup identique (chevauchement de pages)
  s.onHistoryPage([B(200, 7)]);
  s.onHistoryPage([B(200, 9)]); //           dup CONFLICTUEL — premier-gagne
  const out = s.sealSeam();
  assert.deepEqual(out.map((b) => [b.openTime, b.close]), [[100, 5], [200, 7]]);
  assert.equal(s.counters().histConflicts, 1);
});

test('splice — GUÉRISON : onGap ré-ouvre, re-couture (lastEmitted, watermark) ; flags de qualité', () => {
  const s = okOf(makeSplice());
  s.onHistoryPage([B(100, 1), B(200, 2)]);
  s.sealSeam();
  assert.deepEqual(s.onLiveBar(B(300, 3)).map((b) => b.openTime), [300]);
  // coupure → reprise
  s.onGap();
  assert.equal(s.phase(), 'seam');
  assert.equal(s.counters().healSeams, 1);
  assert.equal(s.lastEmittedT(), 300); //  l'hôte bâtit history(downtime) avec ça
  s.onLiveBar(B(600, 6)); //               le live re-bufferise
  // le backfill de downtime couvre [300..500] + re-livre la 300 DÉJÀ émise
  s.onHistoryPage([B(500, 5), B(400, 4), B(300, 3)]); // 300 IDENTIQUE → chevauchement bénin
  const out = s.sealSeam();
  assert.deepEqual(out.map((b) => b.openTime), [400, 500, 600]); // (300, 600) exclusif-watermark
  assert.equal(s.counters().qualityFlags, 0);
  assert.ok(s.counters().overlapDeduped >= 1);
  // 2e coupure : le backfill re-livre la 400 avec un contenu DIFFÉRENT (barre close incomplète §7.3)
  s.onGap();
  s.onHistoryPage([B(400, 99, 50)]); //  ≠ la 400 émise → flag, JAMAIS acceptée
  const out2 = s.sealSeam();
  assert.deepEqual(out2, []); //          rien de neuf (600 = lastEmitted)
  assert.equal(s.counters().qualityFlags, 1);
  assert.deepEqual(s.flaggedTimes(), [400]);
});

test('splice — re-couture : une barre live PÉRIMÉE n\'empoisonne PAS le watermark (backfill préservé) [r3]', () => {
  // le scénario RÉALISTE : au reconnect le feed re-livre la dernière close (== lastEmitted) ;
  // avant r3 elle entrait au buffer → watermark=lastT → TOUT le backfill de downtime défaussé
  const s = okOf(makeSplice());
  s.onHistoryPage([B(290), B(300)]);
  s.sealSeam();
  assert.equal(s.lastEmittedT(), 300);
  s.onGap();
  assert.deepEqual(s.onLiveBar(B(300)), []); //   re-livraison périmée → droppée+comptée (§7.3 skew)
  assert.equal(s.counters().lateDropped, 1);
  assert.equal(s.pending().liveBuffered, 0); //    JAMAIS bufferisée (le watermark reste sain)
  s.onHistoryPage([B(310), B(320)]); //            le backfill de downtime bâti via lastEmittedT()
  assert.deepEqual(s.sealSeam().map((b) => b.openTime), [310, 320]); // la guérison SURVIT
  // variante : périmée + une live VALIDE — le watermark vient de la valide seule
  s.onGap();
  s.onLiveBar(B(320)); //                          périmée (== lastT=320) → droppée
  s.onLiveBar(B(350)); //                          valide → bufferisée (watermark=350)
  s.onHistoryPage([B(330), B(340)]);
  assert.deepEqual(s.sealSeam().map((b) => b.openTime), [330, 340, 350]);
  assert.equal(s.counters().lateDropped, 2);
  assert.equal(s.counters().qualityFlags, 0); //   aucun faux flag
});

test('splice — TROU passé : bucket jamais émis DANS la fenêtre d\'anneau = gapDropped (PROUVÉ), jamais inséré (I3) [r7]', () => {
  // anneau non plein : il couvre TOUTES les émissions ⇒ un miss est toujours prouvé jamais-émis
  const s = okOf(makeSplice());
  s.onHistoryPage([B(100), B(300)]); // trou du provider à 200
  s.sealSeam();
  assert.equal(s.lastEmittedT(), 300);
  s.onGap();
  s.onHistoryPage([B(200, 7)]); //   le re-fetch livre le bucket manquant — JAMAIS émis
  assert.deepEqual(s.sealSeam(), []); // jamais inséré rétroactivement (I3)
  assert.equal(s.counters().gapDropped, 1); //     avant r7 : compté « unverifiable » (faux — c'est décidable)
  assert.equal(s.counters().unverifiable, 0);
  assert.equal(s.counters().qualityFlags, 0);
  assert.equal(s.counters().lateDropped, 0);
  // anneau PLEIN : un miss ≥ plus-ancien-retenu reste PROUVÉ jamais-émis
  const f = okOf(makeSplice());
  const bars = [];
  for (let t = 0; t < 600; t++) bars.push(B(t * 100, t));
  f.onHistoryPage(bars);
  f.sealSeam(); // 600 émissions, l'anneau retient [8800..59900]
  f.onGap();
  f.onHistoryPage([B(8850, 1)]); // dans la fenêtre, hors grille (jamais émis)
  f.sealSeam();
  assert.equal(f.counters().gapDropped, 1);
  assert.equal(f.counters().unverifiable, 0);
});

test('splice — un dup de pages ne MASQUE plus une close incomplète : CHAQUE copie ≤ lastEmitted voit l\'anneau [r7]', () => {
  const s = okOf(makeSplice());
  s.onHistoryPage([B(200, 5)]);
  s.sealSeam();
  s.onGap();
  s.onHistoryPage([B(200, 5), B(200, 9)]); // pages chevauchantes : copie fidèle + copie INCOMPLÈTE
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 1); //    la divergente est FLAGGÉE (avant r7 : histConflicts seul, invisible de flaggedTimes)
  assert.deepEqual(s.flaggedTimes(), [200]);
  assert.equal(s.counters().overlapDeduped, 1); //  la fidèle reste bénigne
  assert.equal(s.counters().histConflicts, 0); //   la région émise appartient à l'anneau, pas à la dédup
});

test('splice — signature hors-canon : une divergence de CLASSE (bool) est détectée, jamais un « bénin » aveugle [r7]', () => {
  const X = (t, flag) => ({ openTime: t, open: 1, high: 1, low: 1, close: flag, volume: 1 }); // close bool — tolérée par asBar, hors-gate
  const s = okOf(makeSplice());
  s.onHistoryPage([X(100, true)]);
  s.sealSeam();
  s.onGap();
  s.onHistoryPage([X(100, true)]); //  identique → bénin
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 0);
  s.onGap();
  s.onHistoryPage([X(100, false)]); // bool divergent → FLAG (avant r7 : '?' == '?' passait bénin)
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 1);
  assert.deepEqual(s.flaggedTimes(), [100]);
});

test('splice — TOTALITÉ : un Dec FORGÉ (scale ∞ / 2^30 / non-entier) ne throw JAMAIS ; divergence préservée [r8]', () => {
  const F = (t, sc, un = 5n) => ({ openTime: t, open: 1, high: 1, low: 1, close: { unscaled: un, scale: sc, precision: null }, volume: 1 });
  const s = okOf(makeSplice());
  s.onHistoryPage([B(50)]);
  s.sealSeam(); // une émission préalable — l'anneau vit
  assert.doesNotThrow(() => s.onLiveBar(F(100, Infinity))); // avant r8 : RangeError padStart(∞) sortait d'onLiveBar
  assert.doesNotThrow(() => s.onLiveBar(F(200, 2 ** 30)));
  assert.doesNotThrow(() => s.onLiveBar(F(300, 1.5)));
  assert.equal(s.lastEmittedT(), 300); //                       les barres émettent (asBar ne juge qu'openTime)
  // divergence entre deux Dec INSAINS du même bucket : préservée (unscaled/scale dans le jeton)
  s.onGap();
  s.onHistoryPage([F(100, Infinity, 7n)]); // ≠ l'unscaled 5n émis
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 1);
  // re-livraison IDENTIQUE d'un Dec insain : bénigne
  s.onGap();
  s.onHistoryPage([F(200, 2 ** 30)]);
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 1);
});

test('splice — anneau NON PLEIN : un miss SOUS la première émission est PROUVÉ jamais-émis (gapDropped) [r8]', () => {
  const s = okOf(makeSplice());
  s.onHistoryPage([B(800), B(900), B(1000)]);
  s.sealSeam(); // 3 émissions — AUCUNE éviction n'a jamais eu lieu
  s.onGap();
  s.onHistoryPage([B(700, 7)]); // 700 < 800 : jamais émis — décidable (« émis-puis-évincé » impossible)
  assert.deepEqual(s.sealSeam(), []);
  assert.equal(s.counters().gapDropped, 1); //  avant r8 : unverifiable (faux « indécidable »)
  assert.equal(s.counters().unverifiable, 0);
});

test('splice — frontière EXACTE K émissions : zéro éviction encore ⇒ un miss sous la 1re émission reste PROUVÉ jamais-émis [r9]', () => {
  // la 1re éviction arrive à la K+1e émission — à exactement K, l'anneau contient TOUT
  const mk = (n) => {
    const s = okOf(makeSplice());
    const bars = [];
    for (let t = 1; t <= n; t++) bars.push(B(t * 1000, t));
    s.onHistoryPage(bars);
    s.sealSeam();
    s.onGap();
    s.onHistoryPage([B(500, 9)]); // sous la 1re émission (1000) — jamais émis
    s.sealSeam();
    return s.counters();
  };
  const before = mk(QUALITY_RING_K - 1);
  assert.equal(before.gapDropped, 1);
  assert.equal(before.unverifiable, 0);
  const exact = mk(QUALITY_RING_K); // le cas de l'off-by-one (avant r9 : « unverifiable » mensonger)
  assert.equal(exact.gapDropped, 1);
  assert.equal(exact.unverifiable, 0);
  const after = mk(QUALITY_RING_K + 1); // 1re éviction FAITE : sous-fenêtre honnêtement indécidable
  assert.equal(after.gapDropped, 0);
  assert.equal(after.unverifiable, 1);
});

test('splice — signature : l\'injection de « | » dans un champ string ne forge JAMAIS une égalité (longueur-préfixe) [r8]', () => {
  const S1 = { openTime: 100, open: 1, high: '2|s3', low: 4, close: 5, volume: 6 };
  const S2 = { openTime: 100, open: 1, high: '2', low: '3|4', close: 5, volume: 6 }; // AUTRE barre — même concat naïve
  const s = okOf(makeSplice());
  s.onHistoryPage([S1]);
  s.sealSeam();
  s.onGap();
  s.onHistoryPage([{ ...S1 }]); // identique → bénin
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 0);
  s.onGap();
  s.onHistoryPage([S2]); //        divergente — MASQUÉE avant r8 (sigs égales) → FLAGGÉE
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 1);
  assert.deepEqual(s.flaggedTimes(), [100]);
});

test('splice — bucket déjà émis HORS anneau de signatures : unverifiable (honnête)', () => {
  const s = okOf(makeSplice());
  // émet 600 barres (> QUALITY_RING_K=512) — les premières sortent de l'anneau
  const first = [];
  for (let t = 0; t < 600; t++) first.push(B(t * 100, t));
  s.onHistoryPage(first);
  s.sealSeam();
  s.onGap();
  s.onHistoryPage([B(0, 999)]); // bucket 0 : émis mais HORS anneau → invérifiable, jamais ré-émis
  assert.deepEqual(s.sealSeam(), []);
  assert.equal(s.counters().unverifiable, 1);
  assert.equal(s.counters().qualityFlags, 0);
});

test('splice — AUTO-SEAL au débordement du buffer live (couture qui traîne, jamais un enfle)', () => {
  const s = okOf(makeSplice({ liveBufCap: 3 }));
  s.onHistoryPage([B(10)]);
  assert.deepEqual(s.onLiveBar(B(100)), []);
  assert.deepEqual(s.onLiveBar(B(200)), []);
  assert.deepEqual(s.onLiveBar(B(300)), []);
  const out = s.onLiveBar(B(400)); // 4e : déborde → auto-seal + la barre courante émise
  assert.deepEqual(out.map((b) => b.openTime), [10, 100, 200, 300, 400]);
  assert.equal(s.counters().seamOverflow, 1);
  assert.equal(s.phase(), 'live');
});

test('splice — flush du seal : dup intra-live IDENTIQUE = bénin, DIVERGENT = flag, jamais émis = tardif [r6]', () => {
  // l'histoire s'arrête < watermark ≤ buffer ⇒ un t ≤ lastEmitted au flush est TOUJOURS intra-live
  // (a) dup IDENTIQUE : absorbé bénin (overlapDeduped), zéro flag
  const a = okOf(makeSplice());
  a.onLiveBar(B(300, 3)); a.onLiveBar(B(300, 3));
  a.onHistoryPage([B(100)]);
  assert.deepEqual(a.sealSeam().map((b) => [b.openTime, b.close]), [[100, 1], [300, 3]]);
  assert.equal(a.counters().overlapDeduped, 1);
  assert.equal(a.counters().qualityFlags, 0);
  assert.equal(a.counters().lateDropped, 0);
  // (b) dup DIVERGENT : deux closes ≠ pour un même bucket = incohérence du feed live —
  // flaggée (jamais « chevauchement bénin »), le premier émis TIENT (I2)
  const b = okOf(makeSplice());
  b.onLiveBar(B(300, 3)); b.onLiveBar(B(300, 9));
  assert.deepEqual(b.sealSeam().map((x) => [x.openTime, x.close]), [[300, 3]]);
  assert.equal(b.counters().qualityFlags, 1);
  assert.deepEqual(b.flaggedTimes(), [300]);
  assert.equal(b.counters().overlapDeduped, 0);
  // (c) désordre intra-live de buckets DISTINCTS : le flush TRIÉ émet TOUT (r13 — aucune
  // perte), l'ordre émis reste strictement croissant (I2)
  const c = okOf(makeSplice());
  c.onLiveBar(B(300)); c.onLiveBar(B(100));
  assert.deepEqual(c.sealSeam().map((x) => x.openTime), [100, 300]);
  assert.equal(c.counters().lateDropped, 0);
  assert.equal(c.counters().unverifiable, 0);
  assert.equal(c.counters().overlapDeduped, 0);
});

test('splice — live DÉSORDONNÉ en seam : le flush TRIÉ n\'efface plus un bucket backfillé (aucune perte) [r13]', () => {
  const s = okOf(makeSplice());
  s.onLiveBar(B(500));
  s.onLiveBar(B(300, 3)); //                 désordonné — arrive APRÈS un t plus grand
  s.onHistoryPage([B(250), B(300, 9)]); //   le backfill couvre AUSSI 300 (copie propre)
  const out = s.sealSeam();
  // avant r13 : la 300 d'histoire s'effaçait (≥ watermark) ET la 300 live tombait « tardive »
  // au flush d'arrivée ⇒ [250, 500], bucket 300 PERDU malgré deux copies disponibles
  assert.deepEqual(out.map((b) => [b.openTime, b.close]), [[250, 1], [300, 3], [500, 1]]); // l'autorité live ≥ watermark ÉMET
  assert.equal(s.counters().overlapDeduped, 1); // la 300 d'histoire couverte — et le couvrant a émis
  assert.equal(s.counters().lateDropped, 0);
  assert.equal(s.counters().qualityFlags, 0);
});

test('splice — auto-seal : la barre débordante en dup/désordre est confrontée, jamais un « overlap » fantôme [r6]', () => {
  // divergente d'un bucket émis au seal ⇒ flag
  const a = okOf(makeSplice({ liveBufCap: 3 }));
  a.onLiveBar(B(100)); a.onLiveBar(B(200)); a.onLiveBar(B(300));
  const outA = a.onLiveBar(B(200, 9)); // déborde → auto-seal ; 200 déjà émise avec close=1
  assert.deepEqual(outA.map((x) => [x.openTime, x.close]), [[100, 1], [200, 1], [300, 1]]);
  assert.equal(a.counters().qualityFlags, 1);
  assert.deepEqual(a.flaggedTimes(), [200]);
  // identique ⇒ bénin
  const b = okOf(makeSplice({ liveBufCap: 3 }));
  b.onLiveBar(B(100)); b.onLiveBar(B(200)); b.onLiveBar(B(300));
  assert.deepEqual(b.onLiveBar(B(200)).map((x) => x.openTime), [100, 200, 300]);
  assert.equal(b.counters().overlapDeduped, 1);
  assert.equal(b.counters().qualityFlags, 0);
  // bucket jamais émis ⇒ tardif
  const c = okOf(makeSplice({ liveBufCap: 3 }));
  c.onLiveBar(B(200)); c.onLiveBar(B(300)); c.onLiveBar(B(400));
  assert.deepEqual(c.onLiveBar(B(100)).map((x) => x.openTime), [200, 300, 400]);
  assert.equal(c.counters().lateDropped, 1);
  assert.equal(c.counters().unverifiable, 0);
});

test('splice — page d\'histoire PÉRIMÉE multi-barres : compteur par PAGE, rien n\'entre [r6]', () => {
  const s = okOf(makeSplice());
  s.onHistoryPage([B(100)]);
  s.sealSeam();
  s.onHistoryPage([B(10), B(20), B(30)]); // 3 barres, UNE page périmée
  assert.equal(s.counters().staleHistory, 1); //   granularité PAGE (documentée)
  assert.equal(s.pending().historyHeld, 0); //     rien n'entre
  assert.equal(s.lastEmittedT(), 100);
  s.onHistoryPage([B(40)]);
  assert.equal(s.counters().staleHistory, 2);
});

test('splice — caps histoire + malformés + validation des opts', () => {
  const s = okOf(makeSplice({ historyCap: 2 }));
  s.onHistoryPage([B(1), B(2), B(3), B(4)]); // 2 retenues, 2 rejetées
  assert.equal(s.counters().histOverflow, 2);
  assert.deepEqual(s.sealSeam().map((b) => b.openTime), [1, 2]);
  const m = okOf(makeSplice());
  m.onLiveBar(null); m.onLiveBar(42); m.onLiveBar({ openTime: NaN }); m.onLiveBar({ nope: 1 });
  m.onHistoryPage('pas-une-liste');
  m.onHistoryPage([null, { openTime: Infinity }]);
  assert.equal(m.counters().malformedBars, 7);
  assert.ok('err' in makeSplice({ liveBufCap: 0 }));
  assert.ok('err' in makeSplice({ liveBufCap: SPLICE_LIVE_BUF_CAP + 1 }));
  assert.ok('err' in makeSplice({ historyCap: 1.5 }));
});

test('splice — lanes Dec : signatures canoniques (Dec égal = bénin, Dec différent = flag)', () => {
  const D = (t, c) => ({ openTime: t, open: dec(c), high: dec(c), low: dec(c), close: dec(c), volume: dec('1.00') });
  const s = okOf(makeSplice());
  s.onHistoryPage([D(100, '5.25')]);
  s.sealSeam();
  s.onGap();
  s.onHistoryPage([D(100, '5.25')]); // Dec structurellement égal (autre objet) → bénin
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 0);
  s.onGap();
  s.onHistoryPage([D(100, '9.99')]); // Dec différent → flag
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 1);
});

test('splice — flaggedTimes borné (excédents comptés seulement)', () => {
  const s = okOf(makeSplice());
  const bars = [];
  for (let t = 0; t < 100; t++) bars.push(B(t * 10, t));
  s.onHistoryPage(bars);
  s.sealSeam();
  s.onGap();
  const conflict = [];
  for (let t = 0; t < 100; t++) conflict.push(B(t * 10, 777)); // 100 buckets déjà émis, contenus ≠
  s.onHistoryPage(conflict);
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 100);
  assert.equal(s.flaggedTimes().length, FLAGGED_TIMES_CAP);
});

test('splice — flaggedTimes DÉDUPLIQUÉS à travers les guérisons (le cap compte des buckets DISTINCTS) [r6]', () => {
  const s = okOf(makeSplice());
  s.onHistoryPage([B(400, 4)]);
  s.sealSeam();
  s.onGap();
  s.onHistoryPage([B(400, 99)]); // 1re guérison : contenu ≠ → flag
  s.sealSeam();
  s.onGap();
  s.onHistoryPage([B(400, 77)]); // 2e guérison : ENCORE ≠ → compté, mais PAS re-listé
  s.sealSeam();
  assert.equal(s.counters().qualityFlags, 2); //  le compte authoritatif garde chaque incident
  assert.deepEqual(s.flaggedTimes(), [400]); //   la liste = ensemble de buckets distincts
});

test('splice — déterminisme I7 (même script → sorties byte-identiques)', () => {
  const run = () => {
    const s = okOf(makeSplice({ liveBufCap: 8 }));
    const log = [];
    let seed = 5;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 200; i++) {
      const op = rnd();
      const t = Math.floor(rnd() * 50) * 100;
      if (op < 0.4) log.push(s.onLiveBar(B(t, Math.floor(rnd() * 9))));
      else if (op < 0.7) s.onHistoryPage([B(t, Math.floor(rnd() * 9)), B(t + 100, 1)]);
      else if (op < 0.85) log.push(s.sealSeam());
      else s.onGap();
    }
    log.push(s.sealSeam(), s.counters(), s.flaggedTimes(), s.lastEmittedT());
    return createHash('sha256').update(JSON.stringify(log)).digest('hex');
  };
  assert.equal(run(), run());
});

test('splice — I2 : la sortie CUMULÉE est strictement croissante sur scripts aléatoires', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let trial = 0; trial < 50; trial++) {
    const s = okOf(makeSplice({ liveBufCap: 4 }));
    const emitted = [];
    for (let i = 0; i < 120; i++) {
      const op = rnd();
      const t = Math.floor(rnd() * 40) * 10;
      if (op < 0.45) emitted.push(...s.onLiveBar(B(t)));
      else if (op < 0.75) s.onHistoryPage([B(t), B(t + 10)]);
      else if (op < 0.9) emitted.push(...s.sealSeam());
      else s.onGap();
    }
    emitted.push(...s.sealSeam());
    for (let i = 1; i < emitted.length; i++) assert.ok(emitted[i].openTime > emitted[i - 1].openTime, `trial ${trial} : openTime croissant`);
  }
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. runAggregate
// ════════════════════════════════════════════════════════════════════════════════════════

test('aggregate — fold à seed ; recette qui lève = err fail-closed avec index ; bornes', () => {
  assert.deepEqual(runAggregate({ seed: 0, step: (a, x) => a + x }, [1, 2, 3]), { ok: 6 });
  assert.deepEqual(runAggregate({ seed: [], step: (a, x) => [...a, x * 2] }, [1, 2]), { ok: [2, 4] });
  const boom = runAggregate({ seed: 0, step: (a, x) => { if (x === 2) throw new Error('x'); return a + x; } }, [1, 2, 3]);
  assert.ok('err' in boom && boom.err.includes('item 1'));
  assert.ok('err' in runAggregate({ seed: 0 }, [1]));
  assert.ok('err' in runAggregate(null, [1]));
  assert.ok('err' in runAggregate({ seed: 0, step: (a) => a }, 'nope'));
  assert.doesNotThrow(() => runAggregate({ seed: 0, step: (a) => a }, []));
});

test('aggregate — seed REQUIS et PROPRE (jamais un fold undefined silencieux, jamais le prototype) [r6]', () => {
  assert.ok('err' in runAggregate({ step: (a, x) => a + x }, [1, 2])); //       seed absent → err (avant r6 : fold depuis undefined)
  assert.ok('err' in runAggregate(Object.create({ seed: 0, step: (a) => a }), [1])); // hérités seuls → err (hasOwn)
  assert.ok('err' in runAggregate({ seed: undefined, step: (a) => a }, [])); // PRÉSENT mais undefined (∉ WireValue) → err (r10 — avant : {ok: undefined} malformé)
  assert.deepEqual(runAggregate({ seed: null, step: (a) => a }, [1, 2]), { ok: null }); // null (na) = seed LÉGAL
});

test('aggregate — un step qui OUBLIE return (undefined) = err à l\'item fautif, jamais {ok: undefined} ni un fold silencieux [r12]', () => {
  const r1 = runAggregate({ seed: 0, step: (a, x) => { a + x; } }, [1, 2]); //  return oublié (le slip JS classique)
  assert.ok('err' in r1 && r1.err.includes('item 0'));
  const r2 = runAggregate({ seed: [], step: (a, x) => (x === 2 ? undefined : [...a, x]) }, [1, 2, 3]); // undefined MID-fold
  assert.ok('err' in r2 && r2.err.includes('item 1')); //                        fail-closed à l'item fautif — jamais replié en silence
  assert.deepEqual(runAggregate({ seed: 0, step: () => null }, [1]), { ok: null }); // null (na) reste un retour LÉGAL
});

test('splice — verrous de sémantique documentée : watermark divergent = live-gagne dédup ; révision live en phase live = lateDropped [r12]', () => {
  // (a) au watermark, le live est AUTORITAIRE (§7.3 « le seam appartient au live ») — dédup sans confrontation
  const s = okOf(makeSplice());
  s.onLiveBar(B(400, 1)); //                    bufferisée (watermark = 400)
  s.onHistoryPage([B(300), B(400, 9)]); //      la 400 d'histoire DIVERGE — couverte par le live
  assert.deepEqual(s.sealSeam().map((b) => [b.openTime, b.close]), [[300, 1], [400, 1]]);
  assert.equal(s.counters().overlapDeduped, 1);
  assert.equal(s.counters().qualityFlags, 0);
  // (b) phase live : une re-livraison divergente d'une close émise = lateDropped (politique de skew §7.3)
  assert.deepEqual(s.onLiveBar(B(400, 77)), []);
  assert.equal(s.counters().lateDropped, 1);
  assert.equal(s.counters().qualityFlags, 0);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. stampTag
// ════════════════════════════════════════════════════════════════════════════════════════

test('stampTag — v1 : Index (DÉFAUT)/Venue→price[B,Q], Fx→fx[Q/B], Metric→inert, extensible, défauts sûrs [r4]', () => {
  // r4 : la branche PRIX est le DÉFAUT du variant (§4.4 — « fx UNIQUEMENT par Fx, metric
  // UNIQUEMENT par Metric, jamais par défaut ») ; l'ancien pivot 'Spot' rendait Index/Venue inertes
  assert.deepEqual(stampTag({ kind: 'Index', base: 'BTC', quote: 'USD' }), { tag: 'price', base: 'BTC', quote: 'USD' });
  assert.deepEqual(stampTag({ kind: 'Venue', base: 'BTC', quote: 'USDT', venue: 'binance' }), { tag: 'price', base: 'BTC', quote: 'USDT' }); // l'exemple du GUIDE §5
  assert.deepEqual(stampTag({ kind: 'Fx', base: 'EUR', quote: 'USD' }), { tag: 'fx', num: 'USD', den: 'EUR' }); // EURUSD → fx[USD/EUR]
  assert.deepEqual(stampTag({ kind: 'Metric', metricId: 'funding' }), { tag: 'inert' });
  assert.deepEqual(stampTag({ kind: 'Metric', base: 'BTC', quote: 'USD', metricId: 'oi' }), { tag: 'inert' }); // Metric IGNORE base/quote (§4.4 : metric UNIQUEMENT par Metric — jamais un prix)
  // extensibilité ADDITIVE (§4.2 : Spot/Perp/Synthetic futurs = price-producteurs par la règle de défaut)
  assert.deepEqual(stampTag({ kind: 'Spot', base: 'BTC', quote: 'USDT' }), { tag: 'price', base: 'BTC', quote: 'USDT' });
  assert.deepEqual(stampTag({ kind: 'Perp', base: 'BTC', quote: 'USD' }), { tag: 'price', base: 'BTC', quote: 'USD' });
  // défauts sûrs : meta absente/malformée/littéraux manquants → top (jamais un tag deviné)
  assert.deepEqual(stampTag(null), { tag: 'top' });
  assert.deepEqual(stampTag({}), { tag: 'top' }); //                                 kind absent
  assert.deepEqual(stampTag({ kind: 42, base: 'BTC', quote: 'USD' }), { tag: 'top' }); // kind non-string
  assert.deepEqual(stampTag({ kind: 'Index', base: 'BTC' }), { tag: 'top' }); //     quote manquante
  assert.deepEqual(stampTag({ kind: 'Venue', base: '', quote: 'USD' }), { tag: 'top' });
  assert.deepEqual(stampTag({ kind: 'Index', base: 'X'.repeat(33), quote: 'USD' }), { tag: 'top' }); // littéral trop long
  assert.deepEqual(stampTag({ kind: 'Fx', base: 'EUR' }), { tag: 'top' });
  assert.deepEqual(stampTag(42), { tag: 'top' });
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. cacheKey
// ════════════════════════════════════════════════════════════════════════════════════════

test('cacheKey — déterministe, INJECTIF sous ids adversariaux, fail-closed', () => {
  assert.equal(cacheKey('binance:BTCUSDT', 60000, 0, 1000, 3), 'src:binance:BTCUSDT tf:60000 r:0-1000 v:3');
  assert.equal(cacheKey('x', 1, 5, 5, 0), 'src:x tf:1 r:5-5 v:0'); // plage zéro-largeur LÉGALE (from == to)
  // injectivité : un id qui EMBARQUE le motif de suffixe ne collisionne avec aucun autre tuple
  const keys = new Set();
  const tuples = [
    ['a', 1, 0, 1, 0], ['a tf:1 r:0-1 v:0', 1, 0, 1, 0], ['a tf:1', 1, 0, 1, 0],
    ['a', 11, 0, 1, 0], ['a', 1, 0, 11, 0], ['a', 1, 0, 1, 10], ['a v:0', 1, 0, 1, 0],
  ];
  for (const [id, tf, f, t, v] of tuples) {
    const k = cacheKey(id, tf, f, t, v);
    assert.ok(k !== null);
    assert.ok(!keys.has(k), 'collision : ' + k);
    keys.add(k);
  }
  // fail-closed
  assert.equal(cacheKey('', 1, 0, 1, 0), null);
  assert.equal(cacheKey('x'.repeat(257), 1, 0, 1, 0), null);
  assert.equal(cacheKey('x', 0, 0, 1, 0), null);
  assert.equal(cacheKey('x', 1, 5, 1, 0), null); //  from > to
  assert.equal(cacheKey('x', 1, 0, 1, -1), null);
  assert.equal(cacheKey('x', 1, NaN, 1, 0), null);
  assert.equal(cacheKey('x', 1.5, 0, 1, 0), null);
  // r6 : RÉELLEMENT digit-only — époque négative et version non-sûre (exposant) rejetées
  assert.equal(cacheKey('x', 1, -5, -3, 0), null); //                 époque ms jamais négative
  assert.equal(cacheKey('x', 1, -1, 5, 0), null);
  assert.equal(cacheKey('x', 1, 0, 5, 1e21), null); //                Number.isInteger(1e21) mais « 1e+21 »
  assert.equal(cacheKey('x', 1, 0, 5, Number.MAX_SAFE_INTEGER), 'src:x tf:1 r:0-5 v:9007199254740991');
  // r13 : frontières d'ACCEPTATION exactes
  assert.ok(cacheKey('x'.repeat(256), 1, 0, 1, 0) !== null); //       id au cap : accepté
  assert.ok(cacheKey('x', CAPS.DURATION_MS, 0, 1, 0) !== null); //    tf au cap : accepté
  assert.equal(cacheKey('x', CAPS.DURATION_MS + 1, 0, 1, 0), null);
});

test('aggregate — frontière d\'acceptation EXACTE : items = cap accepté, cap+1 rejeté [r13]', () => {
  const n = 1 << 20;
  const items = new Array(n).fill(1);
  assert.deepEqual(runAggregate({ seed: 0, step: (a) => a + 1 }, items), { ok: n });
  items.push(1);
  assert.ok('err' in runAggregate({ seed: 0, step: (a) => a + 1 }, items));
});
