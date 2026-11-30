// src/flux/net/pipeline.test.mjs — N8 : l'algèbre de flux + contre-pression (§5.1/§5.3).
//
// Axes : (1) VALIDATION totale (tags/caps fail-closed, portes SSOT schéma, 0 throw) ;
// (2) chaque STAGE (map/scan/window/take/drop/dedup/throttle/debounce/sample/bars — matrice
// nominal × bords × recette-qui-lève) ; (3) les 5 POLITIQUES terminales + upsert (éviction,
// Dropped agrégé, Lagged hystérésis, Block pause/cut jamais-drop, coalescing dernier-gagne,
// l'ASYMÉTRIE dedup≠upsert) ; (4) decode intégré (codecs réels, DecodeError par-frame, canal
// survivant, promotion au bord — jamais une vue vivante dans une sortie) ; (5) merge-k
// (entrelacement étiqueté, combine-latest dérivé) ; (6) TEMPS VIRTUEL (échéances avant
// frames, ordre total, régression clampée) ; (7) déterminisme I7 (lockstep double instance,
// sha256) ; (8) totalité + bornes (flot 200k, scratch réutilisé, fuzz 0-throw).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makePipeline, validatePipeline, N_MAX_WINDOW, MAX_STAGES } from './pipeline.ts';
import { emitView } from './bytes.ts';
import { record, vec, STRING, NUM } from '../lang/kinds.ts';
import { parseDec, cmpDec, toStringDec } from '../lang/decimal.ts';

const enc = new TextEncoder();
const SRC = { gen: 0 };
const view = (s) => { const b = enc.encode(s); return emitView(SRC, b, 0, b.length); };
const dec = (s) => parseDec(s + 'd');

const mk = (stages, terminal, branches = 1) => {
  const r = makePipeline(stages, terminal, branches);
  assert.ok('ok' in r, 'makePipeline: ' + JSON.stringify('err' in r ? r.err : ''));
  return r.ok;
};
const LATEST = (n = 1024) => ({ mode: 'queue', back: { tag: 'Latest', n } });
const dataOf = (outs) => outs.filter((o) => o.tag === 'data').map((o) => o.value);

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. VALIDATION
// ════════════════════════════════════════════════════════════════════════════════════════

test('validation — totale, fail-closed, 0 throw', () => {
  const T = LATEST();
  assert.deepEqual(validatePipeline([], T, 1), []);
  assert.ok(validatePipeline([{ tag: 'bogus' }], T, 1).length > 0);
  assert.ok(validatePipeline([null], T, 1).length > 0);
  assert.ok(validatePipeline([{ tag: 'window', n: 0 }], T, 1).length > 0);
  assert.ok(validatePipeline([{ tag: 'window', n: N_MAX_WINDOW + 1 }], T, 1).length > 0);
  assert.deepEqual(validatePipeline([{ tag: 'window', n: N_MAX_WINDOW }], T, 1), []);
  assert.ok(validatePipeline([{ tag: 'take', n: -1 }], T, 1).length > 0);
  assert.ok(validatePipeline([{ tag: 'dedup', key: 'notafn', k: 8 }], T, 1).length > 0);
  assert.ok(validatePipeline([{ tag: 'dedup', key: () => 'k', k: 0 }], T, 1).length > 0);
  assert.ok(validatePipeline([{ tag: 'throttle', ms: 0 }], T, 1).length > 0);
  assert.ok(validatePipeline([{ tag: 'map', fn: 42 }], T, 1).length > 0);
  // decode : stage 0 seul + portes SSOT schéma
  assert.ok(validatePipeline([{ tag: 'map', fn: (v) => v }, { tag: 'decode', codec: 'Json', schema: { kind: NUM } }], T, 1).length > 0);
  assert.ok(validatePipeline([{ tag: 'decode', codec: 'Bogus', schema: { kind: NUM } }], T, 1).length > 0);
  assert.ok(validatePipeline([{ tag: 'decode', codec: 'Json', schema: { kind: { k: 'record' } } }], T, 1).length > 0); // kind incomplet → raison, pas un throw
  assert.ok(validatePipeline([{ tag: 'decode', codec: 'Utf8', schema: { kind: NUM } }], T, 1).length > 0); // attestation codec↔kind (N3)
  // terminal + branches
  assert.ok(validatePipeline([], { mode: 'queue', back: { tag: 'Bogus' } }, 1).length > 0);
  assert.ok(validatePipeline([], { mode: 'queue', back: { tag: 'Latest', n: 0 } }, 1).length > 0);
  assert.ok(validatePipeline([], { mode: 'coalesce', key: () => 'k', n: 0 }, 1).length > 0);
  assert.ok(validatePipeline([], null, 1).length > 0);
  assert.ok(validatePipeline([], T, 0).length > 0);
  assert.ok(validatePipeline([], T, 65).length > 0);
  assert.ok(validatePipeline(Array(MAX_STAGES + 1).fill({ tag: 'take', n: 1 }), T, 1).length > 0);
  assert.doesNotThrow(() => validatePipeline('garbage', T, 1));
  assert.doesNotThrow(() => makePipeline([{ tag: 'decode', codec: 'Json', schema: null }], T, 1));
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. STAGES
// ════════════════════════════════════════════════════════════════════════════════════════

test('map/scan — transformation, accumulation, branche ; recette qui lève = bord fail-safe', () => {
  const p = mk([{ tag: 'map', fn: (v) => v * 2 }, { tag: 'scan', seed: 0, fn: (acc, v) => acc + v }], LATEST());
  p.push(1, 0); p.push(2, 1); p.push(3, 2);
  assert.deepEqual(dataOf(p.drain(10)), [2, 6, 12]);
  // recette qui lève : frame sautée + comptée + DecodeError $stage, canal SURVIT
  const boom = mk([{ tag: 'map', fn: (v) => { if (v === 13) throw new Error('x'); return v; } }], LATEST());
  boom.push(1, 0); boom.push(13, 1); boom.push(2, 2);
  const outs = boom.drain(10);
  assert.deepEqual(dataOf(outs), [1, 2]);
  assert.ok(outs.some((o) => o.tag === 'decodeError' && o.field === '$stage0'));
  assert.equal(boom.counters().stageErrors, 1);
});

test('window — croissante puis glissante ; snapshots INDÉPENDANTS (jamais aliasés)', () => {
  const p = mk([{ tag: 'window', n: 3 }], LATEST());
  p.push(1, 0); p.push(2, 1); p.push(3, 2); p.push(4, 3);
  const outs = dataOf(p.drain(10));
  assert.deepEqual(outs, [[1], [1, 2], [1, 2, 3], [2, 3, 4]]);
  // indépendance : les snapshots livrés ne partagent pas un scratch
  assert.notEqual(outs[0], outs[1]);
  assert.deepEqual(outs[2], [1, 2, 3]); // relire après coup : inchangé
});

test('take/drop — préfixe const / saut const ; take(0) = flux mort', () => {
  const p = mk([{ tag: 'drop', n: 2 }, { tag: 'take', n: 2 }], LATEST());
  for (let i = 1; i <= 6; i++) p.push(i, i);
  assert.deepEqual(dataOf(p.drain(10)), [3, 4]);
  const dead = mk([{ tag: 'take', n: 0 }], LATEST());
  dead.push(1, 0);
  assert.deepEqual(dataOf(dead.drain(10)), []);
});

test('dedup — PREMIER-gagne, fenêtre K (une clé HORS horizon repasse), dedupDropped', () => {
  const p = mk([{ tag: 'dedup', key: (v) => String(v.id), k: 2 }], LATEST());
  p.push({ id: 'a', q: 1 }, 0);
  p.push({ id: 'a', q: 2 }, 1); // doublon → éliminé (premier-gagne : q:1 retenue)
  p.push({ id: 'b', q: 3 }, 2);
  p.push({ id: 'c', q: 4 }, 3); // évince 'a' de la fenêtre K=2
  p.push({ id: 'a', q: 5 }, 4); // 'a' HORS horizon → repasse (dédup à FENÊTRE, totalité)
  assert.deepEqual(dataOf(p.drain(10)).map((v) => v.q), [1, 3, 4, 5]);
  assert.equal(p.counters().dedupDropped, 1);
});

test('throttle — front immédiat, queue retenue (la DERNIÈRE), émission au bord de fenêtre', () => {
  const p = mk([{ tag: 'throttle', ms: 100 }], LATEST());
  p.push('a', 0); //          front : émis à t=0
  p.push('b', 10); //         retenu
  p.push('c', 50); //         remplace b (conflation comptée)
  assert.deepEqual(dataOf(p.drain(10)), ['a']);
  assert.equal(p.nextDeadline(), 100); // bord de fenêtre = lastEmit+ms
  p.advanceTo(100); //        émet c À t=100 (déterministe, pas « now »)
  assert.deepEqual(dataOf(p.drain(10)), ['c']);
  p.push('d', 250); //        250-100 ≥ 100 → front direct
  assert.deepEqual(dataOf(p.drain(10)), ['d']);
  assert.equal(p.counters().coalesced, 1); // b remplacée par c
});

test('debounce — n\'émet qu\'après ms de SILENCE (le dernier d\'une rafale), ré-armé', () => {
  const p = mk([{ tag: 'debounce', ms: 100 }], LATEST());
  p.push('a', 0); p.push('b', 50); p.push('c', 90); // rafale — chaque arrivée ré-arme
  assert.deepEqual(dataOf(p.drain(10)), []);
  assert.equal(p.nextDeadline(), 190); // 90+100
  p.advanceTo(189);
  assert.deepEqual(dataOf(p.drain(10)), []);
  p.advanceTo(190);
  assert.deepEqual(dataOf(p.drain(10)), ['c']); // le DERNIER de la rafale
});

test('sample (mi-chaîne) — grille alignée époque, garde-le-dernier entre tics', () => {
  const p = mk([{ tag: 'sample', tfMs: 100 }], LATEST());
  p.push('a', 10); p.push('b', 60); // b remplace a
  assert.equal(p.nextDeadline(), 100);
  p.advanceTo(100);
  assert.deepEqual(dataOf(p.drain(10)), ['b']);
  p.advanceTo(500); //        aucune retenue → aucun tic n'émet
  assert.deepEqual(dataOf(p.drain(10)), []);
  p.push('c', 510);
  p.advanceTo(600); //        bord suivant = 600
  assert.deepEqual(dataOf(p.drain(10)), ['c']);
});

test('bars — lane num : OHLCV exact, clôture par tick suivant + par BORD DE TEMPS', () => {
  const p = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: (v) => v.q }], LATEST());
  p.push({ t: 10, p: 5, q: 1 }, 10);
  p.push({ t: 40, p: 9, q: 2 }, 40);
  p.push({ t: 70, p: 3, q: 1 }, 70);
  assert.deepEqual(dataOf(p.drain(10)), []); // barre EN FORMATION, rien d'émis
  assert.deepEqual(p.forming(), { t: 0, o: 5, h: 9, l: 3, c: 3, vol: 4, n: 3 });
  p.push({ t: 130, p: 7, q: 1 }, 130); //     nouveau bucket → clôt [0,100)
  const closed = dataOf(p.drain(10));
  assert.deepEqual(closed, [{ t: 0, o: 5, h: 9, l: 3, c: 3, vol: 4, n: 3 }]);
  assert.equal(p.nextDeadline(), 200); //     clôture au bord même sans tick
  p.advanceTo(200);
  assert.deepEqual(dataOf(p.drain(10)), [{ t: 100, o: 7, h: 7, l: 7, c: 7, vol: 1, n: 1 }]);
  assert.equal(p.forming(), null);
});

test('bars — ticks TARDIFS rejetés (I2) : dans-barre, ET après clôture au bord (jamais de réouverture)', () => {
  const p = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: null }], LATEST());
  p.push({ t: 150, p: 5 }, 150);
  p.push({ t: 120, p: 9 }, 151); //  même bucket [100,200) : accepté (l'ordre intra-bucket est libre)
  p.push({ t: 90, p: 7 }, 152); //   bucket ANTÉRIEUR au bucket ouvert → tardif
  assert.equal(p.counters().lateDropped, 1);
  p.advanceTo(200); //               clôture au bord
  assert.equal(dataOf(p.drain(10)).length, 1);
  p.push({ t: 170, p: 8 }, 210); //  bucket [100,200) DÉJÀ CLOS → tardif (jamais de réouverture)
  assert.equal(p.counters().lateDropped, 2);
  assert.equal(p.forming(), null); //  rien rouvert
  // buckets VIDES absents : tick en [400,500) après silence → aucune barre émise pour [200,400)
  p.push({ t: 450, p: 1 }, 450);
  p.advanceTo(500);
  const bars = dataOf(p.drain(10));
  assert.deepEqual(bars.map((b) => b.t), [400]);
});

test('bars — lane Dec EXACTE (cmpDec/addDec, A11) ; lane mixte et débords rejetés', () => {
  const p = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: (v) => v.q }], LATEST());
  p.push({ t: 10, p: dec('100.50'), q: dec('0.10') }, 10);
  p.push({ t: 20, p: dec('101.25'), q: dec('0.20') }, 20);
  p.push({ t: 30, p: dec('99.75'), q: dec('0.05') }, 30);
  p.push({ t: 40, p: 100, q: 1 }, 40); //   lane MIXTE (num après Dec) → rejeté
  assert.equal(p.counters().ticksRejected, 1);
  p.advanceTo(100);
  const [bar] = dataOf(p.drain(10));
  assert.equal(toStringDec(bar.o), '100.50');
  assert.equal(toStringDec(bar.h), '101.25');
  assert.equal(toStringDec(bar.l), '99.75');
  assert.equal(toStringDec(bar.c), '99.75');
  assert.equal(cmpDec(bar.vol, dec('0.35')), 0); // volume addDec exact
  assert.equal(bar.n, 3);
  // temps/prix invalides
  const bad = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: null }], LATEST());
  bad.push({ t: NaN, p: 5 }, 0);
  bad.push({ t: 10, p: null }, 1);
  bad.push({ t: 10, p: Infinity }, 2);
  assert.equal(bad.counters().ticksRejected, 3);
});

test('bars — tick de bucket SUIVANT à garde échouée : la barre formée n\'est PAS close [r3]', () => {
  // verrouille l'ORDRE des gardes (r2) : time/price/lane/qty AVANT le calcul de bucket/clôture —
  // un mutant qui déplace la garde qty APRÈS la clôture survivait aux tests r1/r2 (même-bucket)
  // ⚠ temps d'ÉVÉNEMENT (v.t, la recette) ≠ temps HÔTE (nowMs) : nowMs reste DANS [0,100) pour
  // que la clôture au bord de temps ne tire pas — seul le tick (rejeté) pourrait clore, et ne doit pas
  const p = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: (v) => v.q }], LATEST());
  p.push({ t: 10, p: 5, q: 1 }, 10); //               barre [0,100) en formation
  p.push({ t: 150, p: 7, q: 'BAD' }, 50); //           bucket SUIVANT (v.t) mais qty pourrie → tick rejeté
  assert.equal(p.counters().ticksRejected, 1);
  assert.deepEqual(p.forming(), { t: 0, o: 5, h: 5, l: 5, c: 5, vol: 1, n: 1 }); // PAS close, intacte
  assert.deepEqual(dataOf(p.drain(10)), []); //        rien n'a été émis par un tick rejeté
  p.push({ t: 160, p: 9, q: 2 }, 60); //               un tick VALIDE du bucket suivant clôt normalement
  assert.deepEqual(dataOf(p.drain(10)), [{ t: 0, o: 5, h: 5, l: 5, c: 5, vol: 1, n: 1 }]);
  assert.deepEqual(p.forming(), { t: 100, o: 9, h: 9, l: 9, c: 9, vol: 2, n: 1 });
});

test('bars — lane Dec SANS volume (qty:null) : barres OHLC formées, vol = zéro Dec [r4]', () => {
  // r4 : « qty absent ⇒ 0 (number) » rendait la branche zéro-Dec inatteignable — 100 % des
  // ticks Dec rejetés (feed OHLC-only/index/mid : config légale et CENTRALE, A11 = lane Dec)
  const p = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: null }], LATEST());
  p.push({ t: 10, p: dec('100.50') }, 10);
  p.push({ t: 40, p: dec('101.25') }, 40);
  p.push({ t: 70, p: dec('99.75') }, 70);
  assert.equal(p.counters().ticksRejected, 0);
  const f = p.forming();
  assert.equal(toStringDec(f.h), '101.25');
  assert.equal(toStringDec(f.l), '99.75');
  assert.equal(cmpDec(f.vol, dec('0')), 0); // volume = zéro Dec
  assert.equal(f.n, 3);
  // les deux « pas de quantité » convergent : recette rendant null ≡ recette absente
  const q = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: () => null }], LATEST());
  q.push({ t: 10, p: dec('5') }, 10);
  assert.equal(q.counters().ticksRejected, 0);
  assert.equal(q.forming().n, 1);
  // lane num inchangée
  const n = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: null }], LATEST());
  n.push({ t: 10, p: 7 }, 10);
  assert.deepEqual(n.forming(), { t: 0, o: 7, h: 7, l: 7, c: 7, vol: 0, n: 1 });
});

test('bars — débord addDec (volume > borne decimal(p)) : tick ENTIER rejeté, h/l INTACTS [r2-F1]', () => {
  // decimal(4) : borne 9999 — le cumul 6000+5000 déborde au 2e tick ; ce tick (nouveau haut ET
  // nouveau bas impossibles ensemble : on teste le HAUT) ne doit RIEN muter (atomicité du bar)
  const d4 = (s) => ({ ...parseDec(s + 'd'), precision: 4 });
  const p = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: (v) => v.q }], LATEST());
  p.push({ t: 10, p: d4('500'), q: d4('6000') }, 10);
  p.push({ t: 20, p: d4('900'), q: d4('5000') }, 20); // vol 11000 > 9999 → REJETÉ ; h resterait 900 sans le fix
  assert.equal(p.counters().ticksRejected, 1);
  const f = p.forming();
  assert.equal(toStringDec(f.h), '500'); // extrême INTACT (pas de haut fantôme d'un tick rejeté)
  assert.equal(toStringDec(f.l), '500');
  assert.equal(toStringDec(f.c), '500');
  assert.equal(toStringDec(f.vol), '6000');
  assert.equal(f.n, 1);
  // même garde côté BAS
  p.push({ t: 30, p: d4('100'), q: d4('5000') }, 30); // déborde aussi → l reste 500
  assert.equal(toStringDec(p.forming().l), '500');
  assert.equal(p.counters().ticksRejected, 2);
  // un tick NON débordant continue de replier normalement (le canal survit)
  p.push({ t: 40, p: d4('700'), q: d4('1000') }, 40);
  const f2 = p.forming();
  assert.equal(toStringDec(f2.h), '700');
  assert.equal(toStringDec(f2.vol), '7000');
  assert.equal(f2.n, 2);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. TERMINAUX — les 5 politiques + upsert
// ════════════════════════════════════════════════════════════════════════════════════════

test('Latest/DropOldest — évince la PLUS ANCIENNE, Dropped agrégé UN par drain, AVANT les données', () => {
  for (const tag of ['Latest', 'DropOldest']) {
    const p = mk([], { mode: 'queue', back: { tag, n: 3 } });
    for (let i = 1; i <= 6; i++) p.push(i, i);
    const outs = p.drain(10);
    const di = outs.findIndex((o) => o.tag === 'dropped');
    assert.ok(di >= 0 && di < outs.findIndex((o) => o.tag === 'data'), tag + ' : Dropped avant les données');
    assert.equal(outs[di].count, 3);
    assert.deepEqual(dataOf(outs), [4, 5, 6], tag + ' : les n DERNIÈRES en ordre');
    assert.deepEqual(dataOf(p.drain(10)), []); // pas de re-émission du compte
  }
});

test('DropNewest — au plein REFUSE l\'entrante (les n plus anciennes survivent)', () => {
  const p = mk([], { mode: 'queue', back: { tag: 'DropNewest', n: 3 } });
  for (let i = 1; i <= 6; i++) p.push(i, i);
  const outs = p.drain(10);
  assert.equal(outs.find((o) => o.tag === 'dropped').count, 3);
  assert.deepEqual(dataOf(outs), [1, 2, 3]);
});

test('Sample (terminal) — émission au tic de grille, conflation comptée, JAMAIS Dropped', () => {
  const p = mk([], { mode: 'queue', back: { tag: 'Sample', tfMs: 100 } });
  p.push('a', 10); p.push('b', 20); p.push('c', 30); // c remplace b remplace a
  assert.equal(p.pending(), 1);
  p.advanceTo(100);
  assert.deepEqual(dataOf(p.drain(10)), ['c']);
  // slot non drainé écrasé par le tic suivant = garde-le-DERNIER
  p.push('d', 110);
  p.advanceTo(200);
  p.push('e', 210);
  p.advanceTo(300); // e écrase d (jamais drainé)
  const outs = p.drain(10);
  assert.deepEqual(dataOf(outs), ['e']);
  assert.ok(!outs.some((o) => o.tag === 'dropped'), 'Sample ne produit jamais Dropped');
  assert.equal(p.counters().dropped, 0);
  assert.ok(p.counters().coalesced >= 3);
});

test('Block — jamais un drop : pause au seuil haut, COUPURE à saturation, refus comptés après', () => {
  const p = mk([], { mode: 'queue', back: { tag: 'Block', cap: 8 } });
  for (let i = 1; i <= 5; i++) p.push(i, i);
  assert.equal(p.control().wantPause, false); // hwm=⌈24/4⌉=6
  p.push(6, 6);
  assert.deepEqual(p.control(), { wantPause: true, wantCut: false }); // seuil haut : pause demandée
  p.push(7, 7); p.push(8, 8); //     absorbe jusqu'au cap
  assert.equal(p.control().wantCut, false);
  p.push(9, 9); //                    SATURATION → coupure demandée, frame refusée + comptée
  assert.deepEqual(p.control(), { wantPause: true, wantCut: true });
  assert.equal(p.counters().blockRefused, 1);
  p.push(10, 10); //                  après coupure : refus comptés (l'hôte devait couper)
  assert.equal(p.counters().blockRefused, 2);
  const outs = p.drain(20);
  assert.deepEqual(dataOf(outs), [1, 2, 3, 4, 5, 6, 7, 8]); // RIEN de perdu dans le tampon
  assert.equal(p.counters().dropped, 0); //                    Block ne droppe JAMAIS
  assert.ok(outs.some((o) => o.tag === 'lagged' && o.engaged === true));
});

test('Lagged — hystérésis ⌈3n/4⌉/⌊n/4⌋ : engage, ne ré-engage pas avant relâche, bords exacts', () => {
  const p = mk([], { mode: 'queue', back: { tag: 'DropNewest', n: 8 } }); // hwm=6, lwm=2
  for (let i = 1; i <= 5; i++) p.push(i, i);
  assert.ok(!p.drain(0).some((o) => o.tag === 'lagged')); // 5 < 6 : rien
  p.push(6, 6); // franchit hwm → ENGAGE
  let edges = p.drain(0).filter((o) => o.tag === 'lagged');
  assert.deepEqual(edges, [{ tag: 'lagged', engaged: true }]);
  p.push(7, 7); // toujours engagé : PAS de second bord
  assert.equal(p.drain(0).filter((o) => o.tag === 'lagged').length, 0);
  const outs = p.drain(5); // 7-5=2 ≤ lwm → RELÂCHE (bord flushé dans CE drain, après les données)
  edges = outs.filter((o) => o.tag === 'lagged');
  assert.deepEqual(edges, [{ tag: 'lagged', engaged: false }]);
});

test('Lagged — SANS PERTE même sous flot de DecodeError (tampon dédié, jamais le ring cappé) [r1-F1]', () => {
  // 64+ DecodeError saturent ctrl ; l'ENGAGE (tampon DÉDIÉ) doit survivre — sinon release orphelin
  const p = mk([{ tag: 'map', fn: (v) => { if (v < 0) throw new Error('x'); return v; } }], { mode: 'queue', back: { tag: 'DropNewest', n: 8 } }); // hwm=6
  for (let i = 0; i < 80; i++) p.push(-1, i); //   80 bords fail-safe → ctrl plein (cap 64)
  for (let i = 0; i < 6; i++) p.push(i, 100 + i); // franchit hwm=6 → ENGAGE
  const outs = p.drain(0);
  const edges = outs.filter((o) => o.tag === 'lagged');
  assert.deepEqual(edges, [{ tag: 'lagged', engaged: true }], 'engage survécu au flot');
  assert.ok(outs[0].tag === 'lagged', 'bords Lagged AVANT les DecodeError');
  // et la paire se ferme proprement au drain suivant
  const outs2 = p.drain(6);
  assert.deepEqual(outs2.filter((o) => o.tag === 'lagged'), [{ tag: 'lagged', engaged: false }]);
});

test('bars — recette contract-violante (prix/qty non num|Dec) REJETÉE fail-closed [r1-F2]', () => {
  const p = mk([{ tag: 'bars', tfMs: 100, time: (v) => v.t, price: (v) => v.p, qty: (v) => v.q }], LATEST());
  p.push({ t: 10, p: 'foo', q: dec('1') }, 10); //  prix string → rejeté (avant : barre à prix-string)
  p.push({ t: 20, p: {}, q: dec('1') }, 20); //     prix objet non-Dec → rejeté
  p.push({ t: 30, p: dec('5'), q: 'bar' }, 30); //  lane dec, qty string → rejeté
  p.push({ t: 40, p: 7, q: 'x' }, 40); //           lane num, qty string → rejeté
  assert.equal(p.counters().ticksRejected, 4);
  assert.equal(p.forming(), null); //                aucune barre formée d'un tick pourri
  // ATOMICITÉ : un tick rejeté n'a pas figé la lane (le dec('5') à qty pourrie n'a rien commis)
  p.push({ t: 50, p: 7, q: 1 }, 50); //              lane num s'ouvre normalement
  assert.deepEqual(p.forming(), { t: 0, o: 7, h: 7, l: 7, c: 7, vol: 1, n: 1 });
  p.advanceTo(200);
  assert.deepEqual(dataOf(p.drain(10)), [{ t: 0, o: 7, h: 7, l: 7, c: 7, vol: 1, n: 1 }]);
});

test('upsert (coalesce) — DERNIER-écrit-gagne, ordre premier-sali, borné, ≠ dedup', () => {
  const key = (v) => v.level;
  const p = mk([], { mode: 'coalesce', key, n: 4 });
  p.push({ level: 'p100', qty: 1 }, 0);
  p.push({ level: 'p101', qty: 5 }, 1);
  p.push({ level: 'p100', qty: 9 }, 2); //  UPSERT : remplace qty:1
  const outs = dataOf(p.drain(10));
  assert.deepEqual(outs, [{ level: 'p100', qty: 9 }, { level: 'p101', qty: 5 }]); // ordre premier-sali, DERNIÈRE valeur
  assert.equal(p.counters().coalesced, 1);
  // ré-upsert après drain → re-sali, ré-émis
  p.push({ level: 'p100', qty: 2 }, 3);
  assert.deepEqual(dataOf(p.drain(10)), [{ level: 'p100', qty: 2 }]);
  // borné : clé NEUVE au-delà de n niveaux vivants → dropped
  p.push({ level: 'p102', qty: 1 }, 4); p.push({ level: 'p103', qty: 1 }, 5);
  p.push({ level: 'p104', qty: 1 }, 6); // 5e clé distincte, n=4 → refusée
  assert.equal(p.counters().dropped, 1);
  // L'ASYMÉTRIE (§5.3) : le MÊME flux via dedup fige la PREMIÈRE qty, via upsert garde la DERNIÈRE
  const first = mk([{ tag: 'dedup', key, k: 16 }], LATEST());
  first.push({ level: 'p', qty: 1 }, 0); first.push({ level: 'p', qty: 9 }, 1);
  assert.deepEqual(dataOf(first.drain(10)).map((v) => v.qty), [1]); //  premier-gagne
  const last = mk([], { mode: 'coalesce', key, n: 16 });
  last.push({ level: 'p', qty: 1 }, 0); last.push({ level: 'p', qty: 9 }, 1);
  assert.deepEqual(dataOf(last.drain(10)).map((v) => v.qty), [9]); //   dernier-gagne
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. DECODE intégré + promotion au bord
// ════════════════════════════════════════════════════════════════════════════════════════

test('decode — codec réel, DecodeError PAR-FRAME (canal survit), diags comptés', () => {
  const schema = { kind: record([{ name: 'px', kind: NUM }]), meta: { fields: { px: { required: true } } } };
  const p = mk([{ tag: 'decode', codec: 'Json', schema }], LATEST());
  p.push(view('{"px": 1}'), 0);
  p.push(view('{"nope": 2}'), 1); // required px absent → DecodeError, frame sautée
  p.push(view('{"px": 3}'), 2);
  const outs = p.drain(10);
  assert.deepEqual(dataOf(outs).map((v) => v.px), [1, 3]);
  assert.equal(outs.filter((o) => o.tag === 'decodeError').length, 1);
  assert.equal(p.counters().decodeErrors, 1);
  // entrée non-frame sur decode → bord compté, canal survit
  p.push(42, 3);
  assert.equal(p.counters().stageErrors, 1);
  p.push(view('{"px": 4}'), 4);
  assert.deepEqual(dataOf(p.drain(10)).map((v) => v.px), [4]);
});

test('promotion au bord — jamais une VUE vivante dans une sortie ; vue morte comptée staleViews', () => {
  // Raw décode en VUE zéro-copie → la promotion à l'enfilage rend une Uint8Array POSSÉDÉE
  const p = mk([{ tag: 'decode', codec: 'Raw', schema: { kind: vec(NUM, 64) } }], LATEST());
  p.push(view('abc'), 0);
  const [v] = dataOf(p.drain(10));
  assert.ok(v instanceof Uint8Array, 'promue (possédée), pas une ByteView');
  assert.deepEqual([...v], [...enc.encode('abc')]);
  // vue DÉJÀ morte à l'enfilage (bug de tick amont) → na + staleViews
  const src = { gen: 0 };
  const b = enc.encode('xyz');
  const dead = emitView(src, b, 0, 3);
  src.gen = 1; // le tick se clôt : la vue meurt
  const q = mk([], LATEST());
  q.push(dead, 0);
  assert.deepEqual(dataOf(q.drain(10)), [null]);
  assert.equal(q.counters().staleViews, 1);
});

test('rétention — window/throttle/scan possèdent au point de RÉTENTION : les vues survivent au recyclage d\'arène [r5]', () => {
  // r5 : retenir la vue BRUTE livrait null sur toute frame retenue au-delà du recyclage —
  // un throttle sur données à vues perdait ses données (config centrale). Désormais : possédé
  // à la rétention, staleViews = 0 (il ne compte plus que les vues mortes À L'ARRIVÉE).
  const bytes = (s) => enc.encode(s);
  // window : chaque entrée survit aux recyclages suivants
  const src1 = { gen: 0 };
  const w = mk([{ tag: 'window', n: 3 }], LATEST());
  w.push(emitView(src1, bytes('AA'), 0, 2), 0);
  src1.gen++; // l'arène recycle ENTRE les pushes
  w.push(emitView(src1, bytes('BB'), 0, 2), 1);
  src1.gen++;
  w.push(emitView(src1, bytes('CC'), 0, 2), 2);
  const snaps = dataOf(w.drain(10));
  assert.deepEqual(snaps.map((s) => s.map((u) => new TextDecoder().decode(u))), [['AA'], ['AA', 'BB'], ['AA', 'BB', 'CC']]);
  assert.ok(snaps.flat().every((u) => u instanceof Uint8Array), 'toutes possédées');
  assert.equal(w.counters().staleViews, 0);
  // throttle : la retenue survit au recyclage jusqu'à l'émission au bord de fenêtre
  const src2 = { gen: 0 };
  const t = mk([{ tag: 'throttle', ms: 100 }], LATEST());
  t.push(emitView(src2, bytes('X'), 0, 1), 0); // front
  t.push(emitView(src2, bytes('Y'), 0, 1), 10); // retenue
  src2.gen++; // recyclage AVANT le bord de fenêtre
  t.advanceTo(100);
  const outs = dataOf(t.drain(10));
  assert.equal(new TextDecoder().decode(outs[1]), 'Y'); // la retenue a survécu (pas null)
  assert.equal(t.counters().staleViews, 0);
  // scan : un acc qui enchâsse la vue fraîche survit
  const src3 = { gen: 0 };
  const sc = mk([{ tag: 'scan', seed: [], fn: (acc, v) => [...acc, v].slice(-2) }], LATEST());
  sc.push(emitView(src3, bytes('P'), 0, 1), 0);
  src3.gen++;
  sc.push(emitView(src3, bytes('Q'), 0, 1), 1);
  const accs = dataOf(sc.drain(10));
  assert.deepEqual(accs[1].map((u) => new TextDecoder().decode(u)), ['P', 'Q']);
  assert.equal(sc.counters().staleViews, 0);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. MERGE-K + combine-latest dérivé
// ════════════════════════════════════════════════════════════════════════════════════════

test('merge-k — entrelacement = ordre @recv, étiqueté par branche ; branche invalide comptée', () => {
  const p = mk([], LATEST(), 3);
  p.push('a0', 0, 0); p.push('b0', 1, 1); p.push('c0', 2, 2); p.push('a1', 3, 0);
  const outs = p.drain(10).filter((o) => o.tag === 'data');
  assert.deepEqual(outs.map((o) => [o.branch, o.value]), [[0, 'a0'], [1, 'b0'], [2, 'c0'], [0, 'a1']]);
  p.push('x', 4, 3); // branche hors k=3
  p.push('x', 5, -1);
  assert.equal(p.counters().stageErrors, 2);
});

test('combine-latest = merge + scan sur vec(k) (§5.1 — « dernier-par-branche n\'est PAS merge »)', () => {
  const p = mk([{ tag: 'scan', seed: [null, null], fn: (acc, v, branch) => { const next = [...acc]; next[branch] = v; return next; } }], LATEST(), 2);
  p.push(10, 0, 0); p.push(20, 1, 1); p.push(11, 2, 0);
  assert.deepEqual(dataOf(p.drain(10)), [[10, null], [10, 20], [11, 20]]);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 6. TEMPS VIRTUEL
// ════════════════════════════════════════════════════════════════════════════════════════

test('temps — les échéances dues se déclenchent AVANT la frame poussée (ordre total)', () => {
  const p = mk([{ tag: 'debounce', ms: 50 }], LATEST());
  p.push('a', 0); //         échéance 50
  p.push('b', 100); //        avance d'abord à 100 → émet a À t=50, PUIS retient b (échéance 150)
  assert.deepEqual(dataOf(p.drain(10)), ['a']);
  p.advanceTo(150);
  assert.deepEqual(dataOf(p.drain(10)), ['b']);
});

test('temps — égalité d\'échéances : ordre (échéance, index de stage) ; régression clampée', () => {
  // deux stages temporels à la MÊME échéance : le plus amont se déclenche d'abord (sa
  // ré-émission traverse le stage aval au même instant — ordre total documenté)
  const p = mk([{ tag: 'debounce', ms: 100 }, { tag: 'sample', tfMs: 100 }], LATEST());
  p.push('a', 0); // debounce échéance 100 ; sample vide
  p.advanceTo(100); // debounce émet a à t=100 → sample le retient (échéance 200)
  assert.deepEqual(dataOf(p.drain(10)), []);
  p.advanceTo(200);
  assert.deepEqual(dataOf(p.drain(10)), ['a']);
  // régression : clampée + comptée, jamais un throw
  p.advanceTo(50);
  assert.equal(p.counters().timeRegressions, 1);
  assert.doesNotThrow(() => p.advanceTo(NaN));
  assert.equal(p.counters().timeRegressions, 2);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 7. DÉTERMINISME I7 (lockstep double instance)
// ════════════════════════════════════════════════════════════════════════════════════════

test('I7 — deux instances, même script (pushes/avances/drains) → sorties byte-identiques', () => {
  const spec = () => mk(
    [{ tag: 'dedup', key: (v) => String(v.id % 7), k: 4 }, { tag: 'throttle', ms: 30 }],
    { mode: 'queue', back: { tag: 'Latest', n: 8 } },
    2,
  );
  const script = [];
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff; // PRNG injecté (I7 — jamais Math.random)
  let t = 0;
  for (let i = 0; i < 500; i++) {
    t += Math.floor(rnd() * 20);
    if (rnd() < 0.75) script.push({ op: 'push', v: { id: Math.floor(rnd() * 30) }, t, b: rnd() < 0.5 ? 0 : 1 });
    else if (rnd() < 0.5) script.push({ op: 'advance', t });
    else script.push({ op: 'drain', max: Math.floor(rnd() * 6) });
  }
  const run = () => {
    const p = spec();
    const log = [];
    for (const s of script) {
      if (s.op === 'push') p.push(s.v, s.t, s.b);
      else if (s.op === 'advance') p.advanceTo(s.t);
      else log.push(p.drain(s.max).map((o) => ({ ...o })));
    }
    log.push(p.drain(1000).map((o) => ({ ...o })), p.counters());
    return createHash('sha256').update(JSON.stringify(log)).digest('hex');
  };
  assert.equal(run(), run());
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 8. TOTALITÉ + BORNES
// ════════════════════════════════════════════════════════════════════════════════════════

test('flot 200k sous Latest(64) — borné, aucun throw, éviction O(1) amortie', () => {
  const p = mk([], { mode: 'queue', back: { tag: 'Latest', n: 64 } });
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 200_000; i++) p.push(i, i);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 2000, `flot 200k en ${ms.toFixed(0)}ms (éviction anneau O(1))`);
  assert.equal(p.pending(), 64);
  const outs = p.drain(100);
  assert.equal(outs.find((o) => o.tag === 'dropped').count, 200_000 - 64);
  assert.deepEqual(dataOf(outs), Array.from({ length: 64 }, (_, i) => 200_000 - 64 + i));
});

test('flot upsert 100k sur 8 niveaux — le coalescing borne le travail (§5.3)', () => {
  const p = mk([], { mode: 'coalesce', key: (v) => 'L' + (v % 8), n: 8 });
  for (let i = 0; i < 100_000; i++) p.push(i, i);
  const outs = dataOf(p.drain(100));
  assert.equal(outs.length, 8); // 100k deltas → 8 niveaux consolidés
  assert.equal(p.counters().coalesced, 100_000 - 8);
  assert.equal(p.counters().dropped, 0);
});

test('drain — scratch RÉUTILISÉ (contrat framer N2)', () => {
  const p = mk([], LATEST());
  p.push(1, 0);
  const a = p.drain(10);
  p.push(2, 1);
  const b = p.drain(10);
  assert.equal(a, b); // même tableau (le contenu de a n'est plus valide — documenté)
});

test('fuzz — entrées hostiles à travers une chaîne complète : 0 throw', () => {
  const p = mk(
    [{ tag: 'map', fn: (v) => v }, { tag: 'dedup', key: (v) => (typeof v === 'object' && v !== null ? null : String(v)), k: 8 }, { tag: 'throttle', ms: 5 }],
    LATEST(16),
  );
  const inputs = [null, 0, -0, NaN, Infinity, '', 'x', true, [], [1, [2, [3]]], {}, { a: { b: 1 } }, Object.create(null)];
  let t = 0;
  assert.doesNotThrow(() => {
    for (let round = 0; round < 50; round++) for (const v of inputs) { p.push(v, t++); if (t % 7 === 0) p.drain(3); if (t % 11 === 0) p.advanceTo(t + 5); }
    p.drain(1000);
  });
});
