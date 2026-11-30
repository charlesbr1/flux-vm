// src/flux/net/session.test.mjs — N11 : runtime de session — NetErrClass, backoff+jitter
// déterministe, FSM connKey (dial/heartbeat/watchdog/file at-most-once/reprise), cycle de
// vie one-shot (retry/idempotence latchée/cancel/dest:File), throttle de progression.
//
// Axes : (1) asErrClass/classifyHttpStatus — set clos, charges bornées, fail-closed ;
// (2) makeBackoff — puissances clampées, bande de jitter, PRNG assaini, épuisement ;
// (3) makeSession — matrice de phases (happy/resume/épuisement/Unauthorized/NoReconnect/
// RateLimited-plancher/dial-timeout/heartbeat sans rafale/watchdog conditionné/Sse/Poll/
// revoke/subRemoved), file FIFO ordre+débordement+jet, totalité, déterminisme I7 ;
// (4) makeRequest — retry-sur-statuts seuls, latch a1, Retry-After plancher, timeout par
// tentative, cancel idempotent, dest:File reprise monotone ; (5) progress — fenêtre,
// régression clampée, done() flush.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  asErrClass, classifyHttpStatus, makeBackoff, makeSession, makeRequest, makeProgressThrottle,
  SEND_QUEUE_CAP, EVENT_ID_CAP, IDEM_KEY_CAP,
} from './session.ts';

const okOf = (r) => { if (!('ok' in r)) assert.fail('attendu ok: ' + JSON.stringify(r.err)); return r.ok; };
const lcg = (seed) => { let s = seed >>> 0; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x80000000; }; };
const zero = () => 0; // jitter neutre (u=0 ⇒ délai = raw exact)
const BK = (over = {}) => ({ tag: 'Backoff', base: 100, max: 800, factor: 2, jitter: 0, maxRetries: 3, ...over });
const SD = (over = {}) => ({ reconnect: BK(), heartbeatMs: null, timeoutMs: null, sseSeedEventId: null, conditionalGet: false, ...over });

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. NetErrClass
// ════════════════════════════════════════════════════════════════════════════════════════

test('errclass — set CLOS : les 9 tags normalisés, charges bornées, malformés = null (fail-closed)', () => {
  for (const k of ['Unauthorized', 'Timeout', 'Dns', 'Tls', 'Cors', 'Refused']) assert.deepEqual(asErrClass({ k }), { k });
  assert.deepEqual(asErrClass({ k: 'RateLimited', retryAfterMs: 5000 }), { k: 'RateLimited', retryAfterMs: 5000 });
  assert.deepEqual(asErrClass({ k: 'RateLimited', retryAfterMs: null }), { k: 'RateLimited', retryAfterMs: null });
  assert.deepEqual(asErrClass({ k: 'Http', status: 503 }), { k: 'Http', status: 503 });
  assert.deepEqual(asErrClass({ k: 'Closed', code: 4006 }), { k: 'Closed', code: 4006 });
  assert.deepEqual(asErrClass({ k: 'Closed', code: null }), { k: 'Closed', code: null });
  // malformés : tag hors-set, charge absente/hors-borne, non-objets — JAMAIS un accept
  assert.equal(asErrClass({ k: 'Teapot' }), null);
  assert.equal(asErrClass({ k: 'RateLimited', retryAfterMs: -1 }), null);
  assert.equal(asErrClass({ k: 'RateLimited', retryAfterMs: 1.5 }), null);
  assert.equal(asErrClass({ k: 'Http', status: 99 }), null);
  assert.equal(asErrClass({ k: 'Http', status: 600 }), null);
  assert.equal(asErrClass({ k: 'Http' }), null);
  assert.equal(asErrClass({ k: 'Closed', code: 70000 }), null);
  assert.equal(asErrClass(null), null);
  assert.equal(asErrClass('Timeout'), null);
  assert.equal(asErrClass(Object.create(null)), null);
  const np = Object.create(null); np.k = 'Timeout';
  assert.deepEqual(asErrClass(np), { k: 'Timeout' }); // null-proto LÉGAL (objet plat)
});

test('errclass — classifyHttpStatus : 429→RateLimited, 401/403→Unauthorized, reste→Http, hors-borne→Closed(na)', () => {
  assert.deepEqual(classifyHttpStatus(429, 7000), { k: 'RateLimited', retryAfterMs: 7000 });
  assert.deepEqual(classifyHttpStatus(429, null), { k: 'RateLimited', retryAfterMs: null });
  assert.deepEqual(classifyHttpStatus(429, -5), { k: 'RateLimited', retryAfterMs: null }); // retryAfter malformé assaini
  assert.deepEqual(classifyHttpStatus(401, null), { k: 'Unauthorized' });
  assert.deepEqual(classifyHttpStatus(403, null), { k: 'Unauthorized' });
  assert.deepEqual(classifyHttpStatus(404, null), { k: 'Http', status: 404 });
  assert.deepEqual(classifyHttpStatus(503, null), { k: 'Http', status: 503 });
  assert.deepEqual(classifyHttpStatus(42, null), { k: 'Closed', code: null });
  assert.deepEqual(classifyHttpStatus(NaN, null), { k: 'Closed', code: null });
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. Backoff
// ════════════════════════════════════════════════════════════════════════════════════════

test('backoff — puissances exactes clampées à max (jitter 0), épuisement à maxRetries', () => {
  const b = okOf(makeBackoff(BK(), zero));
  assert.equal(b.delayMs(0), 100);
  assert.equal(b.delayMs(1), 200);
  assert.equal(b.delayMs(2), 400);
  assert.equal(b.delayMs(3), 800); //  clamp à max
  assert.equal(b.delayMs(10), 800);
  assert.equal(b.exhausted(2), false);
  assert.equal(b.exhausted(3), true); // maxRetries=3 : la 4e re-tentative n'existe pas
  assert.equal(b.exhausted(-1), true); // index hors-borne = épuisé (fail-closed)
});

test('backoff — bande de jitter [(1−j)·raw, raw], PRNG insain assaini à 0, jamais négatif', () => {
  let u = 0.5;
  const b = okOf(makeBackoff(BK({ jitter: 0.4 }), () => u));
  assert.equal(b.delayMs(0), Math.floor(100 * (1 - 0.4 * 0.5))); // 80
  u = 0.999999;
  assert.ok(b.delayMs(0) >= Math.floor(100 * 0.6) && b.delayMs(0) <= 100);
  // PRNG hors-contrat : NaN / ≥1 / <0 / non-num ⇒ u=0 ⇒ délai = raw PLEIN (déterministe)
  for (const bad of [() => NaN, () => 2, () => -1, () => 'x']) {
    assert.equal(okOf(makeBackoff(BK({ jitter: 0.4 }), bad)).delayMs(0), 100);
  }
  // jitter légal > 1 (cap N7 à 60) : clamp ≥ 0, jamais négatif
  const big = okOf(makeBackoff(BK({ jitter: 60 }), () => 0.9));
  assert.ok(big.delayMs(0) >= 0);
});

test('backoff — factor géant : multiplication itérative clampée, jamais Infinity', () => {
  const b = okOf(makeBackoff(BK({ base: 1, factor: 60, max: 86_400_000, maxRetries: 64 }), zero));
  const d = b.delayMs(64);
  assert.ok(Number.isFinite(d) && d === 86_400_000);
});

test('backoff — validation fail-closed (matrice de bords)', () => {
  assert.ok('err' in makeBackoff(BK({ base: -1 }), zero));
  assert.ok('err' in makeBackoff(BK({ base: 200, max: 100 }), zero)); //   max < base
  assert.ok('err' in makeBackoff(BK({ factor: 0.5 }), zero));
  assert.ok('err' in makeBackoff(BK({ factor: 61 }), zero));
  assert.ok('err' in makeBackoff(BK({ jitter: -0.1 }), zero));
  assert.ok('err' in makeBackoff(BK({ maxRetries: 65 }), zero));
  assert.ok('err' in makeBackoff(BK({ maxRetries: 1.5 }), zero));
  assert.ok('err' in makeBackoff({ tag: 'NoReconnect' }, zero));
  assert.ok('err' in makeBackoff(null, zero));
  assert.ok('err' in makeBackoff(BK(), 'pas-une-fonction'));
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. Session FSM
// ════════════════════════════════════════════════════════════════════════════════════════

test('session — happy path : start→dial(0), open→Ready, fail→Resuming (backoff), redial, re-open (reconnects, backoff par-incident)', () => {
  const s = okOf(makeSession(SD(), { prng: zero }));
  assert.equal(s.state(), 'Idle');
  assert.deepEqual(s.start(1000), [{ act: 'dial', attempt: 0, lastEventId: null, etag: null, lastModified: null }]);
  assert.equal(s.state(), 'Connecting');
  assert.deepEqual(s.onOpen(1100), []);
  assert.equal(s.state(), 'Ready');
  // échec vif → Resuming, prochaine composition à +delay(0)=100
  s.onFail(2000, { k: 'Closed', code: 1006 });
  assert.equal(s.state(), 'Resuming');
  assert.equal(s.nextDeadline(), 2100);
  assert.deepEqual(s.tick(2050), []); //                    pas encore dû
  assert.deepEqual(s.tick(2100), [{ act: 'dial', attempt: 1, lastEventId: null, etag: null, lastModified: null }]);
  s.onOpen(2200);
  assert.equal(s.state(), 'Ready');
  assert.equal(s.counters().reconnects, 1);
  // le backoff est PAR-INCIDENT : nouvel échec ⇒ délai re-part à delay(0)
  s.onFail(3000, { k: 'Refused' });
  assert.equal(s.nextDeadline(), 3100);
});

test('session — épuisement : maxRetries re-tentatives puis Down ; NoReconnect ⇒ Down direct ; Unauthorized ⇒ Down IMMÉDIAT', () => {
  const s = okOf(makeSession(SD({ reconnect: BK({ maxRetries: 2 }) }), { prng: zero }));
  s.start(0);
  s.onFail(10, { k: 'Refused' }); //  retry 0 planifié (+100)
  assert.equal(s.state(), 'Connecting'); // jamais Ready ⇒ reste Connecting (pas Resuming)
  s.tick(110);
  s.onFail(120, { k: 'Refused' }); // retry 1 planifié (+200)
  s.tick(320);
  s.onFail(330, { k: 'Refused' }); // épuisé (2 re-tentatives faites)
  assert.equal(s.state(), 'Down');
  assert.equal(s.nextDeadline(), null);
  assert.deepEqual(s.tick(9999), []);
  // NoReconnect
  const n = okOf(makeSession(SD({ reconnect: null }), { prng: zero }));
  n.start(0);
  n.onFail(5, { k: 'Timeout' });
  assert.equal(n.state(), 'Down');
  // Unauthorized : des re-tentatives RESTENT mais on ne re-tente JAMAIS aveugle (§2.2)
  const u = okOf(makeSession(SD(), { prng: zero }));
  u.start(0);
  u.onOpen(1);
  u.onFail(2, { k: 'Unauthorized' });
  assert.equal(u.state(), 'Down');
});

test('session — RateLimited : le délai est PLANCHERÉ à retryAfter (jamais marteler)', () => {
  const s = okOf(makeSession(SD(), { prng: zero }));
  s.start(0);
  s.onOpen(1);
  s.onFail(1000, { k: 'RateLimited', retryAfterMs: 60_000 }); // backoff dirait 100
  assert.equal(s.nextDeadline(), 61_000);
  // l'inverse : retryAfter < backoff ⇒ le backoff tient
  const t = okOf(makeSession(SD({ reconnect: BK({ base: 5000, max: 10_000 }) }), { prng: zero }));
  t.start(0);
  t.onOpen(1);
  t.onFail(1000, { k: 'RateLimited', retryAfterMs: 200 });
  assert.equal(t.nextDeadline(), 6000);
});

test('session — dial timeout : composer sans onOpen dans timeoutMs ⇒ Timeout compté + re-tentative (puis Down)', () => {
  const s = okOf(makeSession(SD({ timeoutMs: 500, reconnect: BK({ maxRetries: 1 }) }), { prng: zero }));
  s.start(0); //                       dialDeadline = 500
  assert.equal(s.nextDeadline(), 500);
  assert.deepEqual(s.tick(499), []);
  s.tick(500); //                      timeout ⇒ retry 0 à +100 (600)
  assert.equal(s.counters().dialTimeouts, 1);
  assert.equal(s.state(), 'Connecting');
  const acts = s.tick(600); //         re-dial, dialDeadline = 1100
  assert.equal(acts.length, 1);
  assert.equal(acts[0].act, 'dial');
  s.tick(1100); //                     2e timeout ⇒ épuisé ⇒ Down
  assert.equal(s.state(), 'Down');
  assert.equal(s.counters().dialTimeouts, 2);
});

test('session — heartbeat : un ping par échéance, JAMAIS une rafale de rattrapage ; watchdog SSI heartbeat posé', () => {
  const s = okOf(makeSession(SD({ heartbeatMs: 100 }), { prng: zero })); // hb SEUL — la rafale se juge sans watchdog
  s.start(0);
  s.onOpen(0);
  assert.equal(s.nextDeadline(), 100); //           prochain ping
  assert.deepEqual(s.tick(100), [{ act: 'ping' }]);
  // très en retard : UN seul ping, ré-armé à now+hb
  assert.deepEqual(s.tick(1000).filter((a) => a.act === 'ping').length, 1);
  // watchdog : silence ≥ 350 depuis lastActivity... l'activité le nourrit
  const w = okOf(makeSession(SD({ heartbeatMs: 100, timeoutMs: 350 }), { prng: zero }));
  w.start(0);
  w.onOpen(0);
  w.onActivity(300);
  w.tick(349 + 300); //                pas de timeout (349 < 350 depuis 300)
  assert.equal(w.counters().timeouts, 0);
  w.tick(650); //                      650-300 = 350 ⇒ watchdog
  assert.equal(w.counters().timeouts, 1);
  assert.equal(w.state(), 'Resuming');
  // timeout SANS heartbeat : le watchdog N'est PAS armé (un feed calme n'est pas tué)
  const q = okOf(makeSession(SD({ heartbeatMs: null, timeoutMs: 200 }), { prng: zero }));
  q.start(0);
  q.onOpen(0);
  assert.equal(q.nextDeadline(), null);
  assert.deepEqual(q.tick(100_000), []);
  assert.equal(q.state(), 'Ready');
});

test('session — cap Last-Event-ID = MIROIR du gate scellé N7 (FRAME_LEN) : une graine spec-valide fait TOUJOURS une session [r3]', () => {
  // avant r3 : session cappait à 1024 alors que buildNetSpec (scellé) accepte ≤ 65536 —
  // une Sse spec-valide à graine 2000 chars était REJETÉE au makeSession (jamais composée)
  const seed2k = 'x'.repeat(2000);
  const s = okOf(makeSession(SD({ sseSeedEventId: seed2k }), { prng: zero }));
  assert.equal(s.start(0)[0].lastEventId, seed2k);
  s.onEventId('y'.repeat(2000)); //    idem au runtime
  assert.equal(s.resume().lastEventId, 'y'.repeat(2000));
  assert.equal(s.counters().eventIdRejected, 0);
  assert.equal(EVENT_ID_CAP, 64 * 1024); //  ancré au FRAME_LEN N7
  assert.ok('err' in makeSession(SD({ sseSeedEventId: 'x'.repeat(EVENT_ID_CAP + 1) }), { prng: zero }));
});

test('session — timeout ≤ heartbeat REFUSÉ au make (le watchdog tuerait entre deux pings)', () => {
  assert.ok('err' in makeSession(SD({ heartbeatMs: 200, timeoutMs: 200 }), { prng: zero }));
  assert.ok('err' in makeSession(SD({ heartbeatMs: 200, timeoutMs: 150 }), { prng: zero }));
  assert.ok('ok' in makeSession(SD({ heartbeatMs: 200, timeoutMs: 201 }), { prng: zero }));
});

test('session — file at-most-once : FIFO bufferisée en dial, FLUSHÉE dans l\'ordre à Ready, débordement rejeté, jetée à Down/subRemoved, drop observable après', () => {
  const s = okOf(makeSession(SD({ sendQueueCap: 3 }), { prng: zero }));
  assert.deepEqual(s.send('avant-start', 0), []); //  Idle : bufferisé aussi
  s.start(0);
  s.send('a', 1); s.send('b', 2);
  assert.deepEqual(s.send('c', 3), []); //            file pleine (3)
  assert.equal(s.counters().sendRejectedOverflow, 1);
  assert.equal(s.pending().queued, 3);
  const flushed = s.onOpen(10);
  assert.deepEqual(flushed.map((a) => a.value), ['avant-start', 'a', 'b']); // ORDRE d'émission
  assert.equal(s.counters().sendFlushed, 3);
  // Ready : écriture directe
  assert.deepEqual(s.send('d', 11), [{ act: 'write', value: 'd' }]);
  // Resuming re-bufferise ; le passage Down JETTE (perte observable — l'app a reçu NetErr)
  const t = okOf(makeSession(SD({ reconnect: null }), { prng: zero }));
  t.start(0);
  t.send('x', 1);
  t.onFail(2, { k: 'Dns' }); //        Down
  assert.equal(t.counters().sendDiscarded, 1);
  assert.deepEqual(t.send('y', 3), []);
  assert.equal(t.counters().sendDroppedClosed, 1);
  // subRemoved : close + jet
  const r = okOf(makeSession(SD(), { prng: zero }));
  r.start(0);
  r.send('z', 1);
  assert.deepEqual(r.subRemoved(2), [{ act: 'close' }]);
  assert.equal(r.counters().sendDiscarded, 1);
  assert.equal(r.state(), 'Down');
  assert.deepEqual(r.start(3), []); // disposé : plus rien ne repart
});

test('session — reprise Sse/Poll : graine lastEventId, onEventId cap NON-tronquable, validateurs conditionnels — rejoués dans CHAQUE dial', () => {
  const s = okOf(makeSession(SD({ sseSeedEventId: 'seed-7', conditionalGet: true }), { prng: zero }));
  const d0 = s.start(0)[0];
  assert.equal(d0.lastEventId, 'seed-7');
  s.onOpen(1);
  s.onEventId('evt-42');
  s.onEventId(12345); //               non-string : rejeté, la précédente TIENT
  s.onEventId('x'.repeat(EVENT_ID_CAP + 1)); // trop long : identité jamais tronquée
  assert.equal(s.counters().eventIdRejected, 2);
  s.onValidators('W/"abc"', 'Wed, 01 Jan 2026');
  s.onValidators(77, null); //         etag malformé rejeté ; lastModified null accepté (efface)
  assert.equal(s.counters().validatorRejected, 1);
  s.onFail(100, { k: 'Closed', code: null });
  const d1 = s.tick(200)[0];
  assert.deepEqual(d1, { act: 'dial', attempt: 1, lastEventId: 'evt-42', etag: 'W/"abc"', lastModified: null });
  assert.deepEqual(s.resume(), { lastEventId: 'evt-42', etag: 'W/"abc"', lastModified: null });
  // conditionalGet=false : validateurs ignorés
  const n = okOf(makeSession(SD(), { prng: zero }));
  n.start(0);
  n.onValidators('W/"x"', null);
  assert.deepEqual(n.resume(), { lastEventId: null, etag: null, lastModified: null });
});

test('session — revoke : Revoked TERMINAL (≠ Down), close+revokedNotify, jamais re-composé, événements ultérieurs ignorés', () => {
  const s = okOf(makeSession(SD(), { prng: zero }));
  s.start(0);
  s.onOpen(1);
  s.send('q', 2); //                   Ready : write direct (rien en file)
  assert.deepEqual(s.revoke(3, 'cap:net:41'), [{ act: 'close' }, { act: 'revokedNotify', capRef: 'cap:net:41' }]);
  assert.equal(s.state(), 'Revoked');
  assert.equal(s.nextDeadline(), null);
  assert.deepEqual(s.onFail(4, { k: 'Timeout' }), []);
  assert.equal(s.state(), 'Revoked'); //  jamais Resuming/Down après Revoked
  assert.deepEqual(s.send('r', 5), []);
  assert.equal(s.counters().sendDroppedClosed, 1);
  assert.deepEqual(s.revoke(6, 'cap:net:41'), []); // idempotent
});

test('session — revoke PUIS subRemoved (la réaction canonique de l\'app au bras Revoked) : l\'état RESTE Revoked, jamais rétrogradé Down [r1]', () => {
  // le scénario RÉALISTE §2.2 : l'hôte révoque → l'app reçoit Revoked(capRef) → l'app retire
  // son Sub de subs(m) → le driver appelle subRemoved. La télémétrie §8.3 doit garder
  // Revoked (≠ Down re-tentable) — avant r1, subRemoved écrasait la phase.
  for (const setup of [
    (s) => {}, //                              depuis Idle
    (s) => { s.start(0); }, //                 depuis Connecting
    (s) => { s.start(0); s.onOpen(1); }, //    depuis Ready
  ]) {
    const s = okOf(makeSession(SD(), { prng: zero }));
    setup(s);
    s.revoke(10, 'cap:x');
    assert.equal(s.state(), 'Revoked');
    assert.deepEqual(s.subRemoved(11), []); // disposé : ignoré (compté)
    assert.equal(s.state(), 'Revoked'); //    JAMAIS Down
    assert.equal(s.nextDeadline(), null);
    assert.deepEqual(s.tick(9999), []);
  }
  // l'ordre INVERSE reste correct : subRemoved (dispose) puis revoke ⇒ ignoré, état Down
  const r = okOf(makeSession(SD(), { prng: zero }));
  r.start(0);
  r.subRemoved(1);
  assert.deepEqual(r.revoke(2, 'cap:x'), []);
  assert.equal(r.state(), 'Down');
});

test('session — revoke d\'un Down D\'ÉCHEC (Sub encore présent) : le bras Revoked SURFACE encore (§8.4) — Down-échec ne dispose PAS [r2]', () => {
  // la distinction est PORTEUSE : failDecide→Down laisse disposed=false (le Sub est encore
  // dans subs(m) — seul subRemoved/revoke dispose) ⇒ une révocation APRÈS l'épuisement doit
  // encore transitionner Revoked + notifier, sinon l'app garderait un conn « Down re-tentable »
  // pour une capacité RETIRÉE et re-composerait une cap révoquée.
  const viaNoReconnect = okOf(makeSession(SD({ reconnect: null }), { prng: zero }));
  viaNoReconnect.start(0);
  viaNoReconnect.onFail(1, { k: 'Dns' });
  assert.equal(viaNoReconnect.state(), 'Down');
  assert.deepEqual(viaNoReconnect.revoke(2, 'cap:z'), [{ act: 'revokedNotify', capRef: 'cap:z' }]); // pas de close (rien de vif)
  assert.equal(viaNoReconnect.state(), 'Revoked');
  const viaUnauthorized = okOf(makeSession(SD(), { prng: zero }));
  viaUnauthorized.start(0);
  viaUnauthorized.onOpen(1);
  viaUnauthorized.onFail(2, { k: 'Unauthorized' });
  assert.equal(viaUnauthorized.state(), 'Down');
  assert.deepEqual(viaUnauthorized.revoke(3, 'cap:u'), [{ act: 'revokedNotify', capRef: 'cap:u' }]);
  assert.equal(viaUnauthorized.state(), 'Revoked');
});

test('session — dial-timeout en RESUMING : la phase tient, la re-tentative suit, la ré-ouverture compte reconnects [r2]', () => {
  const s = okOf(makeSession(SD({ timeoutMs: 500, reconnect: BK({ maxRetries: 4 }) }), { prng: zero }));
  s.start(0);
  s.onOpen(1); //                      Ready une fois ⇒ les échecs suivants sont Resuming
  s.onFail(1000, { k: 'Closed', code: 1006 }); // retry 0 à 1100
  assert.equal(s.state(), 'Resuming');
  s.tick(1100); //                     re-dial, dialDeadline 1600
  assert.equal(s.state(), 'Resuming');
  s.tick(1600); //                     dial-timeout EN Resuming — la phase RESTE Resuming
  assert.equal(s.counters().dialTimeouts, 1);
  assert.equal(s.state(), 'Resuming');
  s.tick(1800); //                     retry 1 (délai 200) → re-dial
  s.onOpen(1900);
  assert.equal(s.state(), 'Ready');
  assert.equal(s.counters().reconnects, 1);
});

test('request/progress — déterminisme I7 : même script + même graine PRNG ⇒ journaux byte-identiques [r2]', () => {
  const run = () => {
    const r = okOf(makeRequest(RD({ retry: { codes: [503, 429], max: 8 }, retryBackoff: BK({ jitter: 0.7, maxRetries: 16 }), timeoutMs: 900, idempotency: { tag: 'Auto' }, dest: 'File' }), { prng: lcg(99), idemValue: () => 'K-fixe' }));
    const p = okOf(makeProgressThrottle(100));
    const ops = lcg(13);
    const log = [r.start(0)];
    let now = 0;
    for (let i = 0; i < 200; i++) {
      now += Math.floor(ops() * 300);
      const op = ops();
      if (op < 0.3) log.push(r.onResponse(now, op < 0.15 ? 503 : 429, op < 0.1 ? 400 : null));
      else if (op < 0.4) { r.onPartial(now, Math.floor(ops() * 1e6)); }
      else if (op < 0.6) log.push(r.tick(now));
      else if (op < 0.65) log.push(r.cancel(now));
      else log.push(p.feed(now, i * 10, 5000));
      log.push(r.state(), r.nextDeadline());
    }
    log.push(p.done(now + 1), r.result(), r.counters(), p.counters());
    return createHash('sha256').update(JSON.stringify(log)).digest('hex');
  };
  assert.equal(run(), run());
});

test('session — détection INTERNE (r4) : watchdog/dial-timeout FERMENT le fd (close) et LIVRENT le NetErr (notify) ; l\'EXTERNE n\'émet rien ; jamais un close pour un fd mort', () => {
  // (a) watchdog sur un Ready VIVANT : close + notify (le driver ne savait rien), redial ensuite
  const a = okOf(makeSession(SD({ heartbeatMs: 100, timeoutMs: 300 }), { prng: zero }));
  a.start(0);
  a.onOpen(0);
  a.tick(100); a.tick(200); //         pings (activité muette)
  assert.deepEqual(a.tick(300), [{ act: 'close' }, { act: 'notify', cls: { k: 'Timeout' } }]); // watchdog PRIME sur le ping dû au même instant
  assert.equal(a.state(), 'Resuming');
  assert.equal(a.tick(400)[0].act, 'dial'); // le redial rouvre un fd
  // (b) watchdog → Down (NoReconnect) : close+notify, PUIS subRemoved SANS close (fd déjà fermé)
  const b = okOf(makeSession(SD({ reconnect: null, heartbeatMs: 100, timeoutMs: 300 }), { prng: zero }));
  b.start(0);
  b.onOpen(0);
  assert.deepEqual(b.tick(300), [{ act: 'close' }, { act: 'notify', cls: { k: 'Timeout' } }]);
  assert.equal(b.state(), 'Down');
  assert.deepEqual(b.subRemoved(400), []); // avant r4 : fd orphelin, 0 close de toute la vie — ici il est fermé AU timeout, jamais deux fois
  // (c) dial-timeout : la TENTATIVE en vol est fermée + notifiée
  const c2 = okOf(makeSession(SD({ timeoutMs: 500 }), { prng: zero }));
  c2.start(0);
  assert.deepEqual(c2.tick(500), [{ act: 'close' }, { act: 'notify', cls: { k: 'Timeout' } }]);
  // (d) échec EXTERNE : rien n'est émis (le driver a constaté/livré) — et le subRemoved qui
  //     suit n'émet PAS de close (le fd est mort) [le MINOR r4 : plus de close fantôme]
  const d = okOf(makeSession(SD(), { prng: zero }));
  d.start(0);
  d.onOpen(1);
  assert.deepEqual(d.onFail(2, { k: 'Closed', code: 1006 }), []);
  assert.equal(d.state(), 'Resuming');
  assert.deepEqual(d.subRemoved(3), []);
});

test('session — totalité : cls malformée coercée Closed(na) (jamais Unauthorized fantôme), now non-fini ignoré, phases étrangères ignorées — 0 throw', () => {
  const s = okOf(makeSession(SD(), { prng: zero }));
  s.start(0);
  s.onOpen(1);
  s.onFail(2, { k: 'Unauthorised' }); // faute de frappe = tag HORS-SET ⇒ coercé Closed(na) ⇒ RE-TENTE (jamais un Down fantôme)
  assert.equal(s.counters().malformedErrClass, 1);
  assert.equal(s.state(), 'Resuming');
  assert.doesNotThrow(() => { s.onFail(NaN, { k: 'Timeout' }); s.tick(Infinity); s.send('v', NaN); s.onActivity(-Infinity); s.onOpen(3); });
  assert.ok(s.counters().ignoredEvents >= 4);
  // validation du desc : fail-closed
  assert.ok('err' in makeSession(null, { prng: zero }));
  assert.ok('err' in makeSession(SD({ reconnect: { tag: 'Boff' } }), { prng: zero }));
  assert.ok('err' in makeSession(SD({ heartbeatMs: 0 }), { prng: zero }));
  assert.ok('err' in makeSession(SD({ sseSeedEventId: 'x'.repeat(EVENT_ID_CAP + 1) }), { prng: zero }));
  assert.ok('err' in makeSession(SD({ conditionalGet: 'oui' }), { prng: zero }));
  assert.ok('err' in makeSession(SD({ sendQueueCap: SEND_QUEUE_CAP + 1 }), { prng: zero }));
  assert.ok('err' in makeSession(SD(), { prng: 'nope' }));
});

test('session — déterminisme I7 : même script + même graine PRNG ⇒ journaux byte-identiques', () => {
  const run = () => {
    const prng = lcg(42);
    const s = okOf(makeSession(SD({ heartbeatMs: 50, timeoutMs: 400, reconnect: BK({ jitter: 0.5, maxRetries: 8 }) }), { prng }));
    const log = [];
    const ops = lcg(7);
    let now = 0;
    log.push(s.start(now));
    for (let i = 0; i < 400; i++) {
      now += Math.floor(ops() * 120);
      const op = ops();
      if (op < 0.2) log.push(s.onOpen(now));
      else if (op < 0.4) log.push(s.onFail(now, op < 0.3 ? { k: 'Closed', code: 1006 } : { k: 'RateLimited', retryAfterMs: 250 }));
      else if (op < 0.6) log.push(s.send('m' + i, now));
      else if (op < 0.7) s.onActivity(now);
      else if (op < 0.75) s.onEventId('e' + i);
      else log.push(s.tick(now));
      log.push(s.state(), s.nextDeadline());
    }
    log.push(s.counters(), s.resume(), s.pending());
    return createHash('sha256').update(JSON.stringify(log)).digest('hex');
  };
  assert.equal(run(), run());
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Requête one-shot
// ════════════════════════════════════════════════════════════════════════════════════════

const RD = (over = {}) => ({ retry: null, retryBackoff: null, timeoutMs: null, idempotency: null, dest: 'Value', ...over });

test('request — 2xx : done ok ; statut non-listé : terminal classé ; hors-borne ignoré (le timeout garantit la progression)', () => {
  const r = okOf(makeRequest(RD(), {}));
  assert.deepEqual(r.start(0), [{ act: 'dispatch', attempt: 0, idemName: null, idemValue: null, rangeFrom: null }]);
  assert.equal(r.state(), 'InFlight');
  r.onResponse(10, 204, null);
  assert.equal(r.state(), 'Done');
  assert.deepEqual(r.result(), { k: 'ok' });
  const f = okOf(makeRequest(RD({ retry: { codes: [503], max: 2 } }), {}));
  f.start(0);
  f.onResponse(5, 404, null); //       404 ∉ codes ⇒ terminal
  assert.deepEqual(f.result(), { k: 'err', cls: { k: 'Http', status: 404 }, reason: 'http 404' });
  const g = okOf(makeRequest(RD(), {}));
  g.start(0);
  g.onResponse(5, 700, null); //       malformé ⇒ ignoré (compté), reste InFlight
  assert.equal(g.state(), 'InFlight');
  assert.equal(g.counters().ignoredEvents, 1);
});

test('request — retry sur codes/max : re-dispatch aux échéances, épuisement terminal, 429 hors-liste = RateLimited terminal', () => {
  const r = okOf(makeRequest(RD({ retry: { codes: [503], max: 2 }, retryBackoff: BK() }), { prng: zero }));
  r.start(0);
  r.onResponse(10, 503, null); //      retry 0 : délai backoff(0)=100 ⇒ retryAt 110
  assert.equal(r.state(), 'RetryWait');
  assert.equal(r.nextDeadline(), 110);
  assert.deepEqual(r.tick(110), [{ act: 'dispatch', attempt: 1, idemName: null, idemValue: null, rangeFrom: null }]);
  r.onResponse(120, 503, null); //     retry 1 : backoff(1)=200 ⇒ 320
  assert.equal(r.nextDeadline(), 320);
  r.tick(320);
  r.onResponse(330, 503, null); //     2 re-tentatives faites = max ⇒ terminal
  assert.deepEqual(r.result(), { k: 'err', cls: { k: 'Http', status: 503 }, reason: 'http 503' });
  assert.equal(r.counters().dispatches, 3);
  assert.equal(r.counters().retriesScheduled, 2);
  // 429 non-listé ⇒ terminal RateLimited (classe host-autoritaire)
  const q = okOf(makeRequest(RD(), {}));
  q.start(0);
  q.onResponse(5, 429, 9000);
  assert.deepEqual(q.result(), { k: 'err', cls: { k: 'RateLimited', retryAfterMs: 9000 }, reason: 'http 429' });
});

test('request — Retry-After PLANCHER sur tout statut listé (jamais marteler), backoff null ⇒ délai 0', () => {
  const r = okOf(makeRequest(RD({ retry: { codes: [429, 503], max: 3 } }), {}));
  r.start(0);
  r.onResponse(10, 503, 700); //       pas de backoff : délai = max(0, 700)
  assert.equal(r.nextDeadline(), 710);
  r.tick(710);
  r.onResponse(720, 429, 50); //       backoff null ⇒ 0, plancher 50
  assert.equal(r.nextDeadline(), 770);
  r.tick(770);
  r.onResponse(780, 503, null); //     délai 0 ⇒ retryAt = now
  assert.equal(r.nextDeadline(), 780);
});

test('request — latch a1 : nom+valeur figés au start, rejoués VERBATIM à chaque re-tentative ; fabrique invalide = TERMINAL fail-loud', () => {
  let calls = 0;
  const r = okOf(makeRequest(RD({ retry: { codes: [503], max: 2 }, idempotency: { tag: 'Auto' } }), { idemValue: () => { calls++; return 'K-' + calls; } }));
  const d0 = r.start(0)[0];
  assert.deepEqual([d0.idemName, d0.idemValue], ['Idempotency-Key', 'K-1']);
  r.onResponse(10, 503, null);
  const d1 = r.tick(10)[0];
  assert.deepEqual([d1.idemName, d1.idemValue], ['Idempotency-Key', 'K-1']); // MÊME clé (jamais re-générée)
  assert.equal(calls, 1); //           la fabrique n'est appelée qu'UNE fois (latch)
  // Header(nom) : le nom vient de la spec, la valeur de la fabrique
  const h = okOf(makeRequest(RD({ idempotency: { tag: 'Header', name: 'X-Dedup' } }), { idemValue: () => 'V7' }));
  assert.deepEqual(h.start(0)[0].idemName, 'X-Dedup');
  // fabrique hors-contrat : '' / trop long / non-string ⇒ terminal (identité NON-tronquable)
  for (const bad of [() => '', () => 'x'.repeat(IDEM_KEY_CAP + 1), () => 42]) {
    const b = okOf(makeRequest(RD({ idempotency: { tag: 'Auto' } }), { idemValue: bad }));
    assert.deepEqual(b.start(0), []);
    assert.equal(b.state(), 'Done');
    assert.equal(b.result().k, 'err');
  }
  // idempotency sans fabrique injectée : refusé au make
  assert.ok('err' in makeRequest(RD({ idempotency: { tag: 'Auto' } }), {}));
});

test('request — timeout PAR TENTATIVE : abort + NetErr(Timeout) terminal ; transport = TERMINAL (jamais re-tenté)', () => {
  const r = okOf(makeRequest(RD({ timeoutMs: 500, retry: { codes: [503], max: 5 } }), {}));
  r.start(0);
  assert.equal(r.nextDeadline(), 500);
  assert.deepEqual(r.tick(500), [{ act: 'abort' }]);
  assert.deepEqual(r.result(), { k: 'err', cls: { k: 'Timeout' }, reason: 'timeout' });
  // le timeout de la TENTATIVE de retry est ré-armé au re-dispatch
  const t = okOf(makeRequest(RD({ timeoutMs: 500, retry: { codes: [503], max: 5 } }), {}));
  t.start(0);
  t.onResponse(100, 503, null);
  t.tick(100); //                      re-dispatch à 100 ⇒ deadline 600
  assert.equal(t.nextDeadline(), 600);
  // transport : terminal même avec retry configuré (§2.3 : retry = statuts)
  const n = okOf(makeRequest(RD({ retry: { codes: [503], max: 5 } }), {}));
  n.start(0);
  n.onNetFail(10, { k: 'Dns' });
  assert.deepEqual(n.result(), { k: 'err', cls: { k: 'Dns' }, reason: 'transport' });
  // classe malformée coercée Closed(na)+compté
  const m = okOf(makeRequest(RD(), {}));
  m.start(0);
  m.onNetFail(10, { k: 'Explosion' });
  assert.deepEqual(m.result().cls, { k: 'Closed', code: null });
  assert.equal(m.counters().malformedErrClass, 1);
});

test('request — NetCancel : abort en vol, Cancelled + NetErr(Closed(na), cancelled) ; IDEMPOTENT sur inconnu/terminé ; RetryWait s\'annule sans abort', () => {
  const r = okOf(makeRequest(RD(), {}));
  r.start(0);
  assert.deepEqual(r.cancel(10), [{ act: 'abort' }]);
  assert.equal(r.state(), 'Cancelled');
  assert.deepEqual(r.result(), { k: 'err', cls: { k: 'Closed', code: null }, reason: 'cancelled' });
  assert.deepEqual(r.cancel(11), []); //   déjà terminé : no-op compté
  assert.equal(r.counters().cancelIgnored, 1);
  const w = okOf(makeRequest(RD({ retry: { codes: [503], max: 1 } }), {}));
  w.start(0);
  w.onResponse(5, 503, 1000);
  assert.equal(w.state(), 'RetryWait');
  assert.deepEqual(w.cancel(10), []); //   rien en vol ⇒ pas d'abort, mais annulé
  assert.equal(w.state(), 'Cancelled');
  const idle = okOf(makeRequest(RD(), {}));
  assert.deepEqual(idle.cancel(0), []); // jamais parti : no-op
  assert.equal(idle.counters().cancelIgnored, 1);
});

test('request — dest:File : offset MONOTONE host-connu, rangeFrom au re-dispatch (reprise §2.3) ; Value : onPartial ignoré', () => {
  const r = okOf(makeRequest(RD({ dest: 'File', retry: { codes: [503], max: 2 } }), {}));
  assert.equal(r.start(0)[0].rangeFrom, null);
  r.onPartial(5, 4096);
  r.onPartial(6, 1024); //             régression IGNORÉE (monotone)
  r.onResponse(10, 503, null);
  assert.equal(r.tick(10)[0].rangeFrom, 4096);
  r.onPartial(12, 9000);
  r.onResponse(20, 503, null);
  assert.equal(r.tick(20)[0].rangeFrom, 9000);
  const v = okOf(makeRequest(RD(), {}));
  v.start(0);
  v.onPartial(5, 4096);
  assert.equal(v.counters().ignoredEvents, 1);
  // garde : offset malformé ignoré
  const g = okOf(makeRequest(RD({ dest: 'File' }), {}));
  g.start(0);
  g.onPartial(5, -1); g.onPartial(6, 1.5); g.onPartial(7, NaN);
  assert.equal(g.counters().ignoredEvents, 3);
});

test('request — validation fail-closed (matrice)', () => {
  assert.ok('err' in makeRequest(null, {}));
  assert.ok('err' in makeRequest(RD({ retry: { codes: 'x', max: 1 } }), {}));
  assert.ok('err' in makeRequest(RD({ retry: { codes: [99], max: 1 } }), {}));
  assert.ok('err' in makeRequest(RD({ retry: { codes: [503], max: 17 } }), {}));
  assert.ok('err' in makeRequest(RD({ retryBackoff: BK() }), {})); //   prng manquant
  assert.ok('err' in makeRequest(RD({ timeoutMs: 0 }), {}));
  assert.ok('err' in makeRequest(RD({ idempotency: { tag: 'Header', name: '' } }), { idemValue: () => 'v' }));
  assert.ok('err' in makeRequest(RD({ dest: 'Pipe' }), {}));
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. Throttle de progression
// ════════════════════════════════════════════════════════════════════════════════════════

test('progress — fenêtre : 1er bord immédiat, supprimés dans la fenêtre, done() FLUSH le dernier (jamais un bord terminal perdu)', () => {
  const p = okOf(makeProgressThrottle(100));
  assert.deepEqual(p.feed(0, 10, 1000), { sent: 10, total: 1000 });
  assert.equal(p.feed(50, 20, 1000), null); //   supprimé (fenêtre)
  assert.equal(p.feed(90, 30, 1000), null);
  assert.deepEqual(p.feed(100, 40, 1000), { sent: 40, total: 1000 });
  assert.equal(p.feed(150, 55, 1000), null);
  assert.deepEqual(p.done(160), { sent: 55, total: 1000 }); // flush du dernier supprimé
  assert.equal(p.done(161), null); //             une seule fois
  assert.deepEqual(p.counters(), { emitted: 3, suppressed: 3, regressions: 0, ignored: 0 });
});

test('progress — régression clampée+comptée (monotone), entrées malformées ignorées, plancher du make', () => {
  const p = okOf(makeProgressThrottle(100));
  p.feed(0, 500, null);
  const e = p.feed(200, 300, null); //  régression ⇒ clampée à 500
  assert.deepEqual(e, { sent: 500, total: null });
  assert.equal(p.counters().regressions, 1);
  p.feed(NaN, 1, 1); p.feed(300, -5, 1); p.feed(300, 1, -1);
  assert.equal(p.counters().ignored, 3);
  assert.ok('err' in makeProgressThrottle(19)); // < plancher CAPS.PROGRESS_MIN_MS
  assert.ok('err' in makeProgressThrottle(1.5));
});
