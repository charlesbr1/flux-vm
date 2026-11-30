// src/flux/net/grant.test.mjs — N12 : GrantNet (validation totale), transport⇒profil,
// couverture requête-vs-grant, budget/quotas fenêtres-fixes, plafond hôte + loi de
// couches, porte de consentement, file offline idempotente.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGrantNet, profileOfTransport, coverage, scheduleAllows, makeBudget, makeHostCeiling,
  tightenBudget, makeConsentGate, makeOfflineQueue, SCOPE_CAP, MAX_CONNS_CAP, OFFLINE_QUEUE_CAP,
} from './grant.ts';

const okOf = (r) => { if (!('ok' in r)) assert.fail('attendu ok: ' + JSON.stringify(r.err)); return r.ok; };
const G = (over = {}) => ({
  scope: ['api.exchange.com', 'ws.exchange.com'],
  profil: 'Fetch',
  budget: { bytesPerSec: 1000, totalBytes: 10_000, maxConns: 2, maxConnsPerDomaine: 1, msgPerSec: 5, maxPages: 10 },
  trust: { tag: 'Public' },
  schedule: { tag: 'Always' },
  cache: null,
  ...over,
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. buildGrantNet
// ════════════════════════════════════════════════════════════════════════════════════════

test('grant — validation TOTALE fail-closed : chaque discriminant clos confronté, bornes, dups refusés', () => {
  const g = okOf(buildGrantNet(G()));
  assert.deepEqual(g.scope, ['api.exchange.com', 'ws.exchange.com']);
  assert.equal(g.profil, 'Fetch');
  assert.deepEqual(g.trust, { tag: 'Public' });
  // trust à charge
  assert.deepEqual(okOf(buildGrantNet(G({ trust: { tag: 'TierA', keyRef: 'k1' } }))).trust, { tag: 'TierA', keyRef: 'k1' });
  assert.deepEqual(okOf(buildGrantNet(G({ schedule: { tag: 'Window', sinceMs: 10, toMs: 20 } }))).schedule, { tag: 'Window', sinceMs: 10, toMs: 20 });
  assert.deepEqual(okOf(buildGrantNet(G({ cache: { ttlMs: 5000, maxBytes: 1 << 20, staleWhileRevalidate: true } }))).cache, { ttlMs: 5000, maxBytes: 1 << 20, staleWhileRevalidate: true });
  // fail-closed : matrice
  assert.ok('err' in buildGrantNet(null));
  assert.ok('err' in buildGrantNet(G({ scope: [] })));
  assert.ok('err' in buildGrantNet(G({ scope: Array.from({ length: SCOPE_CAP + 1 }, (_, i) => 'd' + i) })));
  assert.ok('err' in buildGrantNet(G({ scope: ['a.com', 'a.com'] }))); //          dup refusé
  assert.ok('err' in buildGrantNet(G({ profil: 'Pipe' }))); //                     hors set clos
  assert.ok('err' in buildGrantNet(G({ trust: { tag: 'TierA' } }))); //            keyRef absente
  assert.ok('err' in buildGrantNet(G({ trust: { tag: 'Root' } })));
  assert.ok('err' in buildGrantNet(G({ schedule: { tag: 'Window', sinceMs: 20, toMs: 10 } }))); // since ≥ to
  assert.ok('err' in buildGrantNet(G({ budget: { ...G().budget, maxConns: MAX_CONNS_CAP + 1 } })));
  assert.ok('err' in buildGrantNet(G({ budget: { ...G().budget, maxConnsPerDomaine: 3 } }))); // > maxConns(2)
  assert.ok('err' in buildGrantNet(G({ budget: { ...G().budget, bytesPerSec: 1.5 } })));
  assert.ok('err' in buildGrantNet(G({ cache: { ttlMs: -1, maxBytes: 0, staleWhileRevalidate: false } })));
  assert.doesNotThrow(() => buildGrantNet(42));
  const np = Object.create(null); Object.assign(np, G());
  assert.ok('ok' in buildGrantNet(np)); // null-proto plat LÉGAL
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 2/3. profil + couverture
// ════════════════════════════════════════════════════════════════════════════════════════

test('profil — le TRANSPORT tranche : Http=Fetch, Ws/Wt/Sse/Poll=Stream (tenue, même unidirectionnelle), inconnu=null', () => {
  assert.equal(profileOfTransport('Http'), 'Fetch');
  for (const t of ['Ws', 'Wt', 'Sse', 'Poll']) assert.equal(profileOfTransport(t), 'Stream');
  assert.equal(profileOfTransport('Tcp'), null);
  assert.equal(profileOfTransport(null), null);
});

test('couverture — domaine∈scope, profil requis⊆accordé (Source couvre TOUT), auth DANS le plafond trust, schedule', () => {
  const fetchG = okOf(buildGrantNet(G()));
  assert.deepEqual(coverage(fetchG, { domaine: 'api.exchange.com', transportTag: 'Http', auth: null, nowMs: 0 }), { ok: true });
  assert.equal(coverage(fetchG, { domaine: 'evil.com', transportTag: 'Http', auth: null, nowMs: 0 }).ok, false);
  assert.equal(coverage(fetchG, { domaine: 'ws.exchange.com', transportTag: 'Ws', auth: null, nowMs: 0 }).ok, false); // Stream requis, Fetch accordé
  const srcG = okOf(buildGrantNet(G({ profil: 'Source' })));
  assert.equal(coverage(srcG, { domaine: 'api.exchange.com', transportTag: 'Http', auth: null, nowMs: 0 }).ok, true); // le seam backfille en Http
  assert.equal(coverage(srcG, { domaine: 'ws.exchange.com', transportTag: 'Ws', auth: null, nowMs: 0 }).ok, true); //   et vit en Ws — UN grant
  // auth : désignation DANS le plafond — même mode, MÊME réf
  const tierA = okOf(buildGrantNet(G({ trust: { tag: 'TierA', keyRef: 'k1' } })));
  assert.equal(coverage(tierA, { domaine: 'api.exchange.com', transportTag: 'Http', auth: { tag: 'TierA', keyRef: 'k1' }, nowMs: 0 }).ok, true);
  assert.equal(coverage(tierA, { domaine: 'api.exchange.com', transportTag: 'Http', auth: { tag: 'TierA', keyRef: 'AUTRE' }, nowMs: 0 }).ok, false);
  assert.equal(coverage(tierA, { domaine: 'api.exchange.com', transportTag: 'Http', auth: { tag: 'TierB', oauthScope: 's' }, nowMs: 0 }).ok, false);
  assert.equal(coverage(tierA, { domaine: 'api.exchange.com', transportTag: 'Http', auth: null, nowMs: 0 }).ok, true); // aucune désignation : toujours sous le plafond
  // N13-r1-F4 : la réf de la désignation gardée isStr AVANT le ≠ — la MÊME loi que resolveAuth.
  // buildGrantNet garantit la réf côté trust ; le cas divergent est un grant FORGÉ (totalité) :
  // {tag:'TierA'} vs {tag:'TierA'} comparait undefined === undefined ⇒ « couvert » (faux).
  const forgedA = { scope: ['api.exchange.com'], profil: 'Fetch', trust: { tag: 'TierA' }, schedule: { tag: 'Always' } };
  assert.equal(coverage(forgedA, { domaine: 'api.exchange.com', transportTag: 'Http', auth: { tag: 'TierA' }, nowMs: 0 }).ok, false); // réf ABSENTE des 2 côtés ⇒ jamais couvert
  assert.equal(coverage(tierA, { domaine: 'api.exchange.com', transportTag: 'Http', auth: { tag: 'TierA' }, nowMs: 0 }).ok, false); //   réf absente côté désignation seule
  assert.equal(coverage(tierA, { domaine: 'api.exchange.com', transportTag: 'Http', auth: { tag: 'TierA', keyRef: 42 }, nowMs: 0 }).ok, false); // réf non-string
  const forgedB = { scope: ['api.exchange.com'], profil: 'Fetch', trust: { tag: 'TierB' }, schedule: { tag: 'Always' } };
  assert.equal(coverage(forgedB, { domaine: 'api.exchange.com', transportTag: 'Http', auth: { tag: 'TierB' }, nowMs: 0 }).ok, false); // idem TierB
  // schedule
  const win = okOf(buildGrantNet(G({ schedule: { tag: 'Window', sinceMs: 100, toMs: 200 } })));
  assert.equal(coverage(win, { domaine: 'api.exchange.com', transportTag: 'Http', auth: null, nowMs: 150 }).ok, true);
  assert.equal(coverage(win, { domaine: 'api.exchange.com', transportTag: 'Http', auth: null, nowMs: 200 }).ok, false); // to EXCLUSIF
  assert.equal(scheduleAllows({ tag: 'Window', sinceMs: 100, toMs: 200 }, 99), false);
  // totalité
  assert.equal(coverage(fetchG, null).ok, false);
  assert.doesNotThrow(() => coverage(null, null));
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Budget
// ════════════════════════════════════════════════════════════════════════════════════════

test('budget — conns : maxConns + maxConnsPerDomaine, fermeture relâche, jamais négatif', () => {
  const b = okOf(makeBudget(G().budget)); // maxConns 2, perDomaine 1
  assert.equal(b.connOpened('a.com', 0).ok, true);
  assert.equal(b.connOpened('a.com', 0).ok, false); //  perDomaine(1) atteint
  assert.equal(b.connOpened('b.com', 0).ok, true);
  assert.equal(b.connOpened('c.com', 0).ok, false); //  maxConns(2) atteint
  b.connClosed('a.com');
  assert.equal(b.connOpened('c.com', 0).ok, true);
  b.connClosed('zombie.com'); //                        fermeture sans ouverture : comptée, jamais négatif
  assert.equal(b.counters().malformed, 1);
  assert.equal(b.usage(0).conns, 2);
});

test('budget — octets : fenêtre FIXE par époque-seconde + cumul totalBytes ; msg pareil ; champ 0 = interdit', () => {
  const b = okOf(makeBudget({ ...G().budget, bytesPerSec: 100, totalBytes: 250 }));
  assert.equal(b.bytes(60, 0).ok, true);
  assert.equal(b.bytes(60, 500).ok, false); //     même époque (0) : 120 > 100
  assert.equal(b.bytes(40, 999).ok, true); //      exactement 100 dans la fenêtre
  assert.equal(b.bytes(100, 1000).ok, true); //    NOUVELLE époque : fenêtre vide (cumul 200)
  assert.equal(b.bytes(60, 2000).ok, false); //    cumul 260 > totalBytes 250 — le CUMUL prime
  assert.equal(b.bytes(50, 2000).ok, true); //     250 exactement
  assert.equal(b.bytes(1, 99_000).ok, false); //   totalBytes épuisé POUR TOUJOURS
  const m = okOf(makeBudget({ ...G().budget, msgPerSec: 2 }));
  assert.equal(m.msg(0).ok, true);
  assert.equal(m.msg(1).ok, true);
  assert.equal(m.msg(999).ok, false);
  assert.equal(m.msg(1000).ok, true);
  const z = okOf(makeBudget({ ...G().budget, maxConns: 0, maxConnsPerDomaine: 0 }));
  assert.equal(z.connOpened('a.com', 0).ok, false); // 0 = droit positif ABSENT
  assert.equal(okOf(makeBudget(G().budget)).pagesAllowed(10), true);
  assert.equal(okOf(makeBudget(G().budget)).pagesAllowed(11), false);
});

test('budget — les PEEKS (wouldX) ne débitent JAMAIS : peek n-fois puis commit ≡ commit seul ; usage() pct', () => {
  const b = okOf(makeBudget({ ...G().budget, bytesPerSec: 100 }));
  for (let i = 0; i < 5; i++) assert.equal(b.wouldBytes(100, 0), true); // 5 peeks, 0 débit
  assert.equal(b.bytes(100, 0).ok, true); //                               le commit passe encore
  assert.equal(b.wouldBytes(1, 0), false); //                              fenêtre pleine — le peek le VOIT
  assert.equal(b.wouldBytes(1, 1000), true); //                            le peek voit la fenêtre TOURNER
  assert.equal(b.wouldOpen('a.com'), true);
  b.connOpened('a.com', 0);
  assert.equal(b.wouldOpen('a.com'), false); //                            perDomaine(1)
  assert.equal(b.wouldMsg(0), true);
  const u = okOf(makeBudget({ ...G().budget, totalBytes: 0, maxConns: 0, maxConnsPerDomaine: 0 }));
  assert.equal(u.usage(0).bytesPct, 1); //                                 budget 0 ⇒ 100 % consommé (§8.5)
  assert.equal(u.usage(0).connsPct, 1);
});

test('budget — usage(now).msgPct : le budgetUse §8.3 est COMPLET (fenêtre courante, tournée = 0, budget 0 = 1, now malformé = 1) [r1]', () => {
  const b = okOf(makeBudget({ ...G().budget, msgPerSec: 4 }));
  b.msg(0); b.msg(1);
  assert.equal(b.usage(500).msgPct, 0.5); //     2/4 dans la fenêtre courante
  assert.equal(b.usage(1000).msgPct, 0); //      fenêtre TOURNÉE : consommation actuelle nulle
  assert.equal(b.usage(NaN).msgPct, 1); //       now malformé : conservateur fail-closed
  assert.equal(okOf(makeBudget({ ...G().budget, msgPerSec: 0 })).usage(0).msgPct, 1);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. Plafond hôte + loi de couches
// ════════════════════════════════════════════════════════════════════════════════════════

test('plafond hôte — même machine, portée globale ; tightenBudget = min champ-à-champ (resserrer SEULEMENT)', () => {
  const h = okOf(makeHostCeiling({ maxConns: 1, bytesPerSec: 100, msgPerSec: 10 }));
  assert.equal(h.connOpened('x.com', 0).ok, true);
  assert.equal(h.connOpened('y.com', 0).ok, false); // global : 1 conn toutes-apps
  assert.ok('err' in makeHostCeiling({ maxConns: -1, bytesPerSec: 0, msgPerSec: 0 }));
  const base = G().budget; // bytesPerSec 1000, totalBytes 10000, maxConns 2, perDomaine 1, msg 5, pages 10
  const t = tightenBudget(base, { bytesPerSec: 500, maxConns: 99, msgPerSec: -3 });
  assert.equal(t.bytesPerSec, 500); //   resserré
  assert.equal(t.maxConns, 2); //        99 > base : JAMAIS élargi
  assert.equal(t.msgPerSec, 5); //       -3 malformé : base tenue
  assert.equal(t.totalBytes, 10_000); // absent : base tenue
  assert.deepEqual(tightenBudget(base, null), base);
  assert.doesNotThrow(() => tightenBudget(null, { bytesPerSec: 1 }));
  // cohérence POST-min (r1) : resserrer maxConns SEUL entraîne perDomaine (l'invariant
  // maxConnsPerDomaine ≤ maxConns de buildGrantNet tient à travers la loi de couches)
  const wide = { bytesPerSec: 10, totalBytes: 10, maxConns: 4, maxConnsPerDomaine: 3, msgPerSec: 1, maxPages: 1 };
  const tt = tightenBudget(wide, { maxConns: 2 });
  assert.equal(tt.maxConns, 2);
  assert.equal(tt.maxConnsPerDomaine, 2); //  entraîné (avant r1 : 3 > 2 incohérent)
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 6. Porte de consentement
// ════════════════════════════════════════════════════════════════════════════════════════

test('consentement — UN prompt par domaine (ask→pending, jamais une tempête), decide idempotent, denied INERTE, hors-scope = plafond', () => {
  const g = okOf(makeConsentGate(okOf(buildGrantNet(G()))));
  assert.deepEqual(g.resolve('api.exchange.com', 0), { k: 'ask', reqId: 1 }); //   PREMIER egress : prompt
  assert.deepEqual(g.resolve('api.exchange.com', 1), { k: 'pending', reqId: 1 }); // re-calcul de subs : PAS de re-prompt
  assert.deepEqual(g.resolve('ws.exchange.com', 2), { k: 'ask', reqId: 2 }); //    autre domaine : autre prompt
  g.decide(1, true);
  assert.deepEqual(g.resolve('api.exchange.com', 3), { k: 'allowed' });
  g.decide(2, false);
  assert.deepEqual(g.resolve('ws.exchange.com', 4), { k: 'denied' }); //           inerte façon [ErrCapDenied]
  assert.deepEqual(g.resolve('ws.exchange.com', 5), { k: 'denied' }); //           JAMAIS re-prompté
  g.decide(1, false); //                                                            déjà tranché : ignoré
  g.decide(999, true); //                                                           inconnu : ignoré
  assert.equal(g.counters().ignoredDecisions, 2);
  assert.deepEqual(g.resolve('api.exchange.com', 6), { k: 'allowed' }); //          la décision TIENT
  assert.deepEqual(g.resolve('evil.com', 7), { k: 'outOfScope' }); //               le manifeste est un PLAFOND
  assert.deepEqual(g.pendingRequests(), []);
  assert.equal(g.counters().prompts, 2);
});

test('consentement — cap de pendings : DÉFENSE contre un desc FORGÉ hors-buildGrantNet (scope > SCOPE_CAP) — fail-closed denied [r1]', () => {
  // en contrat, pending ⊆ scope ≤ SCOPE_CAP = CONSENT_PENDING_CAP : la garde ne vit que
  // pour un desc forgé (menace totalité) — on la prouve VIVANTE ici
  const forged = { scope: Array.from({ length: 100 }, (_, i) => 'd' + i + '.com'), profil: 'Fetch', budget: G().budget, trust: { tag: 'Public' }, schedule: { tag: 'Always' }, cache: null };
  const g = okOf(makeConsentGate(forged));
  for (let i = 0; i < 64; i++) assert.equal(g.resolve('d' + i + '.com', i).k, 'ask'); // 64 pendings légaux
  assert.deepEqual(g.resolve('d64.com', 64), { k: 'denied' }); //  le 65e : fail-closed, jamais un enfle
  assert.equal(g.pendingRequests().length, 64);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 7. File offline
// ════════════════════════════════════════════════════════════════════════════════════════

test('offline — idempotents SEULS (refus immédiat sinon), FIFO, débordement rejeté+compté, drain vide dans l\'ordre', () => {
  const q = okOf(makeOfflineQueue(2));
  assert.deepEqual(q.enqueue({ cmd: 'POST /order' }, 'idem-1'), { k: 'queued' });
  assert.deepEqual(q.enqueue({ cmd: 'sans-clé' }, null), { k: 'refusedNonIdempotent' }); // échec IMMÉDIAT — jamais un rejeu à doublon
  assert.deepEqual(q.enqueue({ cmd: 'POST /b' }, 'idem-2'), { k: 'queued' });
  assert.deepEqual(q.enqueue({ cmd: 'POST /c' }, 'idem-3'), { k: 'rejectedOverflow' }); // cap 2 : jamais un enfle
  assert.equal(q.pending(), 2);
  const drained = q.drain();
  assert.deepEqual(drained.map((e) => e.idemKey), ['idem-1', 'idem-2']); // ORDRE d'émission
  assert.equal(q.pending(), 0);
  assert.deepEqual(q.drain(), []);
  assert.deepEqual(q.counters(), { queued: 2, refusedNonIdempotent: 1, rejectedOverflow: 1, drained: 2 });
  assert.ok('err' in makeOfflineQueue(0));
  assert.ok('err' in makeOfflineQueue(OFFLINE_QUEUE_CAP + 1));
});
