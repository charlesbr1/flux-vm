// src/flux/net/membrane.test.mjs — N12 : la membrane M — chemin d'autorité complet
// (révoquée→couverture→consentement→quotas two-phase), enfants par connexion, transits
// comptés, ForceClose/RevokeCap (cascade), audit append-only, déterminisme, totalité.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildGrantNet, makeHostCeiling, coverage } from './grant.ts';
import { makeMembrane, AUDIT_BUF_CAP } from './membrane.ts';

const okOf = (r) => { if (!('ok' in r)) assert.fail('attendu ok: ' + JSON.stringify(r.err)); return r.ok; };
const G = (over = {}) => okOf(buildGrantNet({
  scope: ['api.x.com', 'ws.x.com'],
  profil: 'Source',
  budget: { bytesPerSec: 1000, totalBytes: 10_000, maxConns: 2, maxConnsPerDomaine: 2, msgPerSec: 5, maxPages: 10 },
  trust: { tag: 'Public' },
  schedule: { tag: 'Always' },
  cache: null,
  ...over,
}));
/** Membrane avec consentement PRÉ-ACCORDÉ pour `domaines` (le flux ask→decide est testé à part). */
const M = (grant = G(), opts = undefined, domaines = ['api.x.com', 'ws.x.com']) => {
  const m = okOf(makeMembrane(grant, opts));
  for (const d of domaines) {
    const v = m.open('__warm', d, null, 'Http', 0);
    if (v.k === 'consentAsk') m.consentDecide(v.reqId, true);
  }
  m.drainAudit();
  return m;
};

test('membrane — chemin d\'autorité : 1er open = consentAsk (conn PAS ouverte), decide, re-open = ok + enfant + audit', () => {
  const m = okOf(makeMembrane(G()));
  const v1 = m.open('c1', 'api.x.com', null, 'Http', 100);
  assert.deepEqual(v1, { k: 'consentAsk', reqId: 1 }); //  le PREMIER egress déclenche LE prompt
  assert.equal(m.conn('c1'), null); //                      rien d'ouvert tant que non consenti
  assert.deepEqual(m.open('c1', 'api.x.com', null, 'Http', 101), { k: 'consentPending', reqId: 1 }); // re-calcul : PAS de re-prompt
  m.consentDecide(1, true);
  assert.deepEqual(m.open('c1', 'api.x.com', null, 'Http', 102), { k: 'ok' });
  assert.deepEqual(m.conn('c1'), { connId: 'c1', domaine: 'api.x.com', bytesIn: 0, bytesOut: 0, msgs: 0, openedAtMs: 102 });
  assert.deepEqual(m.open('c1', 'api.x.com', null, 'Http', 103).k, 'malformed'); // connId dupliqué : jamais 2 enfants
  const audit = m.drainAudit();
  assert.deepEqual(audit.map((a) => a.kind), ['consentAsked', 'open']);
  assert.deepEqual(audit.map((a) => a.seq), [1, 2]); //     seq STRICTEMENT croissant
  // consentement REFUSÉ : inerte
  const d = okOf(makeMembrane(G()));
  const ask = d.open('c9', 'ws.x.com', null, 'Ws', 0);
  d.consentDecide(ask.reqId, false);
  assert.deepEqual(d.open('c9', 'ws.x.com', null, 'Ws', 1), { k: 'consentDenied' });
});

test('membrane — couverture refusée ([ErrCapDenied]) : hors-scope / profil / auth / schedule — auditées', () => {
  const m = M(G({ profil: 'Fetch' }));
  assert.equal(m.open('c1', 'evil.com', null, 'Http', 0).k, 'denied'); //     hors scope
  assert.equal(m.open('c2', 'ws.x.com', null, 'Ws', 0).k, 'denied'); //       Stream requis, Fetch accordé
  assert.equal(m.open('c3', 'api.x.com', { tag: 'TierA', keyRef: 'k' }, 'Http', 0).k, 'denied'); // hors plafond trust Public
  assert.deepEqual(m.drainAudit().map((a) => a.kind), ['openDenied', 'openDenied', 'openDenied']);
  const w = M(G({ schedule: { tag: 'Window', sinceMs: 100, toMs: 200 } }), undefined, []);
  const ask = w.open('c1', 'api.x.com', null, 'Http', 150);
  w.consentDecide(ask.reqId, true);
  assert.equal(w.open('c1', 'api.x.com', null, 'Http', 150).k, 'ok');
  assert.equal(w.open('c2', 'api.x.com', null, 'Http', 250).k, 'denied'); //  hors fenêtre horaire
});

test('membrane — quotas TWO-PHASE : grant ET plafond hôte partagé ; un refus HÔTE ne débite PAS le grant (zéro fuite)', () => {
  const host = okOf(makeHostCeiling({ maxConns: 1, bytesPerSec: 1_000_000, msgPerSec: 1000 }));
  const a = M(G(), { hostCeiling: host });
  const b = M(G(), { hostCeiling: host });
  assert.equal(a.open('a1', 'api.x.com', null, 'Http', 0).k, 'ok'); //        prend LA place globale
  assert.equal(b.open('b1', 'api.x.com', null, 'Http', 0).k, 'quota'); //     plafond hôte (1 conn toutes-apps)
  // le refus hôte n'a PAS débité le budget de b : quand l'hôte se libère, b ouvre
  a.closeConn('a1', 1);
  assert.equal(b.open('b1', 'api.x.com', null, 'Http', 2).k, 'ok');
  // quota de GRANT : maxConns 2 (b a 1 conn + la warm... la warm '__warm' est fermée ? non — M() ouvre '__warm' AVANT consent (consentAsk ⇒ pas ouverte) : 0 conn warm)
  assert.equal(b.open('b2', 'api.x.com', null, 'Http', 3).k, 'quota'); //     plafond hôte encore (b1 tient la place)
  b.closeConn('b1', 4);
  assert.equal(b.open('b2', 'api.x.com', null, 'Http', 5).k, 'ok');
});

test('membrane — transits : cumulés par enfant (§8.3 famille comptée), fenêtres de quota, la conn SURVIT au refus', () => {
  const m = M(G());
  m.open('c1', 'api.x.com', null, 'Http', 0);
  assert.deepEqual(m.transitBytes('c1', 'in', 600, 0), { k: 'ok' });
  assert.equal(m.transitBytes('c1', 'in', 600, 500).k, 'quota'); //   fenêtre bytesPerSec 1000 : 1200 > 1000
  assert.deepEqual(m.transitBytes('c1', 'out', 400, 999), { k: 'ok' }); // exactement 1000
  assert.deepEqual(m.transitBytes('c1', 'in', 200, 1200), { k: 'ok' }); //  fenêtre suivante
  assert.equal(m.conn('c1').bytesIn, 800);
  assert.equal(m.conn('c1').bytesOut, 400);
  for (let i = 0; i < 5; i++) assert.equal(m.transitMsg('c1', 2000 + i).k, 'ok');
  assert.equal(m.transitMsg('c1', 2999).k, 'quota'); //               msgPerSec 5
  assert.equal(m.conn('c1').msgs, 5);
  assert.equal(m.conn('c1') !== null, true); //                       le refus de transit ne TUE pas la conn
  assert.equal(m.transitBytes('inconnu', 'in', 1, 0).k, 'malformed');
  // totalBytes épuisé : refus PERMANENT
  const t = M(G({ budget: { bytesPerSec: 1_000_000, totalBytes: 100, maxConns: 2, maxConnsPerDomaine: 2, msgPerSec: 5, maxPages: 10 } }));
  t.open('c1', 'api.x.com', null, 'Http', 0);
  assert.equal(t.transitBytes('c1', 'in', 100, 0).k, 'ok');
  assert.equal(t.transitBytes('c1', 'in', 1, 99_000).k, 'quota');
});

test('membrane — plafond hôte LIANT sur les OCTETS/MSGS (pas seulement les conns) : refus hôte, grant JAMAIS débité (zéro fuite) [r3]', () => {
  // avant r3, aucun test ne faisait du plafond hôte la contrainte LIANTE en volume — une
  // régression du throttle anti-DoS global (§7.1 « il régule le débit ») passait la suite
  const host = okOf(makeHostCeiling({ maxConns: 10, bytesPerSec: 100, msgPerSec: 2 }));
  const m = M(G(), { hostCeiling: host }); //  grant bytesPerSec 1000, msgPerSec 5 — l'HÔTE est plus strict
  m.open('c1', 'api.x.com', null, 'Http', 0);
  const v = m.transitBytes('c1', 'in', 150, 0); //  150 ≤ 1000 (grant ok) mais > 100 (hôte)
  assert.equal(v.k, 'quota');
  assert.ok(v.reason.includes('plafond hôte'));
  assert.equal(m.budget().usage(0).totalBytes, 0); //  ZÉRO FUITE : le grant n'a rien débité
  assert.equal(m.conn('c1').bytesIn, 0);
  assert.deepEqual(m.transitBytes('c1', 'in', 90, 1000), { k: 'ok' }); // fenêtre hôte suivante
  // msgs : hôte (2/s) plus strict que le grant (5/s)
  assert.equal(m.transitMsg('c1', 2000).k, 'ok');
  assert.equal(m.transitMsg('c1', 2001).k, 'ok');
  const mv = m.transitMsg('c1', 2002);
  assert.equal(mv.k, 'quota');
  assert.ok(mv.reason.includes('plafond hôte'));
  assert.equal(m.conn('c1').msgs, 2); //               le refus hôte n'a pas estampillé
  const kinds = m.drainAudit().filter((a) => a.kind === 'transitDenied');
  assert.equal(kinds.length, 2); //                    les deux refus hôte audités
});

test('grant — scheduleAllows : une Window FORGÉE à bornes string ne coerce plus vrai (fail-closed réel) [r3]', async () => {
  const { scheduleAllows } = await import('./grant.ts');
  assert.equal(scheduleAllows({ tag: 'Window', sinceMs: '100', toMs: '200' }, 150), false); // avant r3 : true par coercion JS
  assert.equal(scheduleAllows({ tag: 'Window', sinceMs: 100, toMs: 200 }, 150), true);
  assert.equal(scheduleAllows({ tag: 'Window', sinceMs: NaN, toMs: 200 }, 150), false);
});

test('membrane — closeConn (ForceClose) : relâche les DEUX étages, idempotent ; revoke (RevokeCap) : CASCADE + refus futur + idempotent', () => {
  const host = okOf(makeHostCeiling({ maxConns: 2, bytesPerSec: 1_000_000, msgPerSec: 1000 }));
  const m = M(G(), { hostCeiling: host });
  m.open('c1', 'api.x.com', null, 'Http', 0);
  m.open('c2', 'ws.x.com', null, 'Ws', 1);
  m.closeConn('c1', 2);
  assert.equal(m.conn('c1'), null);
  assert.equal(m.open('c3', 'api.x.com', null, 'Http', 3).k, 'ok'); //  la place (grant ET hôte) est relâchée
  m.closeConn('zombie', 4); //                                          inconnu : idempotent+compté
  assert.equal(m.counters().ignoredEvents, 1);
  // RevokeCap : drop de M
  const ids = m.revoke(10);
  assert.deepEqual(ids.slice().sort(), ['c2', 'c3']); //                la CASCADE rend les fd à fermer
  assert.equal(m.revoked(), true);
  assert.deepEqual(m.conns(), []);
  assert.equal(m.open('c9', 'api.x.com', null, 'Http', 11).k, 'revoked'); // (b) tout avenir refusé [ErrCapRevoked]
  assert.equal(m.transitBytes('c2', 'in', 1, 11).k, 'revoked');
  assert.deepEqual(m.revoke(12), []); //                                 idempotent
  // la révocation a RELÂCHÉ le plafond hôte : une AUTRE app ouvre
  const autre = M(G(), { hostCeiling: host });
  assert.equal(autre.open('z1', 'api.x.com', null, 'Http', 20).k, 'ok');
  assert.equal(autre.open('z2', 'ws.x.com', null, 'Ws', 21).k, 'ok');
});

test('membrane — audit APPEND-ONLY : seq continus À TRAVERS les drains, événements discrets seuls, débordement GRAVÉ (auditOverflow)', () => {
  const m = M(G());
  m.open('c1', 'api.x.com', null, 'Http', 5);
  const d1 = m.drainAudit();
  assert.deepEqual(d1.map((a) => [a.seq, a.kind]), [[3, 'open']]); // seq 1-2 consommés par le warm-up consent
  m.closeConn('c1', 6);
  m.revoke(7);
  const d2 = m.drainAudit();
  assert.deepEqual(d2.map((a) => [a.seq, a.kind]), [[4, 'close'], [5, 'revoke']]); // seq CONTINUS (jamais réécrits)
  assert.equal(d2[1].detail, '0 connexion(s) fermée(s)');
  // débordement : le trou est GRAVÉ, jamais silencieux — en QUEUE (r1 : les entrées
  // perdues sont les plus RÉCENTES ; le seq du flux drainé reste STRICTEMENT croissant)
  const o = M(G({ budget: { bytesPerSec: 0, totalBytes: 0, maxConns: 2, maxConnsPerDomaine: 2, msgPerSec: 5, maxPages: 10 } }));
  o.open('c1', 'api.x.com', null, 'Http', 0);
  for (let i = 0; i < AUDIT_BUF_CAP + 50; i++) o.transitBytes('c1', 'in', 1, i); // bytesPerSec 0 : chaque transit refusé = 1 entrée
  const od = o.drainAudit();
  assert.equal(od.length, AUDIT_BUF_CAP + 1); //             le tampon plein + le marqueur
  const marker = od[od.length - 1];
  assert.equal(marker.kind, 'auditOverflow'); //             EN QUEUE — avant r1 : en tête, seq 4098 puis 2 (régression)
  assert.ok(marker.detail.includes('perdue'));
  for (let i = 1; i < od.length; i++) assert.ok(od[i].seq > od[i - 1].seq, 'seq strictement croissant sur TOUT le drain');
  assert.equal(marker.tsMs, od[od.length - 2].tsMs); //      horodaté à la DERNIÈRE survivante (la perte commence après elle)
});

test('membrane — grant FORGÉ trust:null : coverage rend une RAISON (jamais un TypeError hors du point d\'application §8.2) [r2]', () => {
  const forged = { scope: ['a.com'], profil: 'Fetch', budget: { bytesPerSec: 10, totalBytes: 10, maxConns: 1, maxConnsPerDomaine: 1, msgPerSec: 1, maxPages: 1 }, trust: null, schedule: { tag: 'Always' }, cache: null };
  assert.doesNotThrow(() => coverage(forged, { domaine: 'a.com', transportTag: 'Http', auth: { tag: 'TierA', keyRef: 'k1' }, nowMs: 0 }));
  const cov = coverage(forged, { domaine: 'a.com', transportTag: 'Http', auth: { tag: 'TierA', keyRef: 'k1' }, nowMs: 0 });
  assert.equal(cov.ok, false);
  assert.ok(cov.reasons.some((r) => r.includes('plafond malformé')));
  // et à travers la membrane (le chemin d'application) : denied, jamais un throw
  const m = okOf(makeMembrane(forged));
  const ask = m.open('c1', 'a.com', null, 'Http', 0);
  m.consentDecide(ask.reqId, true);
  assert.doesNotThrow(() => m.open('c1', 'a.com', { tag: 'TierA', keyRef: 'k1' }, 'Http', 1));
  assert.equal(m.open('c2', 'a.com', { tag: 'TierA', keyRef: 'k1' }, 'Http', 2).k, 'denied');
});

test('membrane — close/revoke : primitives de SÉCURITÉ — un now malformé est compté mais n\'empêche JAMAIS l\'action [r2]', () => {
  const host = okOf(makeHostCeiling({ maxConns: 1, bytesPerSec: 1000, msgPerSec: 10 }));
  const m = M(G(), { hostCeiling: host });
  m.open('c1', 'api.x.com', null, 'Http', 0);
  m.closeConn('c1', NaN); //                   avant r2 : la conn restait vive, la place hôte occupée
  assert.equal(m.conn('c1'), null);
  const autre = M(G(), { hostCeiling: host });
  assert.equal(autre.open('z1', 'api.x.com', null, 'Http', 1).k, 'ok'); // la place globale (1) est LIBÉRÉE
  // revoke(NaN) : la RÉVOCATION s'exécute toujours (§8.1) — cascade sur 2 conns
  const solo = M(G());
  solo.open('s1', 'api.x.com', null, 'Http', 0);
  solo.open('s2', 'ws.x.com', null, 'Ws', 1);
  const ids = solo.revoke(NaN);
  assert.deepEqual(ids.slice().sort(), ['s1', 's2']);
  assert.equal(solo.revoked(), true);
  assert.equal(solo.open('s3', 'api.x.com', null, 'Http', 3).k, 'revoked');
  assert.ok(solo.counters().malformed >= 1); //  compté (le timestamp d'audit vaut 0 = inconnu)
});

test('membrane — hostCeiling PARTIEL refusé au constructeur (les 7 méthodes exigées — jamais un throw différé) [r2]', () => {
  assert.ok('err' in makeMembrane(G(), { hostCeiling: { wouldOpen: () => true } })); //  passait avant r2, jetait au 1er open
  assert.ok('err' in makeMembrane(G(), { hostCeiling: { wouldOpen: () => true, connOpened: () => ({ ok: true }) } }));
  const full = okOf(makeHostCeiling({ maxConns: 1, bytesPerSec: 1, msgPerSec: 1 }));
  assert.ok('ok' in makeMembrane(G(), { hostCeiling: full }));
});

test('membrane — déterminisme I7 : même script ⇒ audit/compteurs byte-identiques ; totalité 0-throw', () => {
  const run = () => {
    const host = okOf(makeHostCeiling({ maxConns: 3, bytesPerSec: 5000, msgPerSec: 50 }));
    const m = okOf(makeMembrane(G(), { hostCeiling: host }));
    const log = [];
    let seed = 5;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 300; i++) {
      const now = Math.floor(rnd() * 5000);
      const op = rnd();
      const id = 'c' + Math.floor(rnd() * 6);
      const dom = rnd() < 0.5 ? 'api.x.com' : 'ws.x.com';
      if (op < 0.3) {
        const v = m.open(id, dom, null, rnd() < 0.5 ? 'Http' : 'Ws', now);
        log.push(v);
        if (v.k === 'consentAsk') m.consentDecide(v.reqId, rnd() < 0.7);
      } else if (op < 0.6) log.push(m.transitBytes(id, rnd() < 0.5 ? 'in' : 'out', Math.floor(rnd() * 400), now));
      else if (op < 0.8) log.push(m.transitMsg(id, now));
      else if (op < 0.95) m.closeConn(id, now);
      else log.push(m.conns());
    }
    log.push(m.revoke(9999), m.drainAudit(), m.counters());
    return createHash('sha256').update(JSON.stringify(log)).digest('hex');
  };
  assert.equal(run(), run());
  const m = okOf(makeMembrane(G()));
  assert.doesNotThrow(() => {
    m.open(null, 'api.x.com', null, 'Http', 0);
    m.open('c1', 'api.x.com', 42, 'Http', NaN);
    m.transitBytes('c1', 'sideways', 1, 0);
    m.transitBytes('c1', 'in', -5, 0);
    m.closeConn(123, 0);
    m.revoke(NaN);
    m.consentDecide('x', 'oui');
    m.conn(9);
  });
  assert.ok('err' in makeMembrane(null));
  assert.ok('err' in makeMembrane(G(), { hostCeiling: { pas: 'une-machine' } }));
});
