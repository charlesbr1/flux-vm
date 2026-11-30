// src/flux/net/govern.test.mjs — N14 : le plan de CONTRÔLE (§8.4) — catalogue clos,
// garde anti-boucle de privilège PAR RÔLE (sur le propriétaire RÉSOLU), appliers
// (quota resserré, egress default-deny, shape, breaker, schedule, meter, approve),
// journal d'audit append-only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateGovern, roleGuard, makeGovernor, PRIVILEGED_CAPS,
  APP_ID_LEN, DOMAIN_LEN, CONN_ID_LEN, CAP_REF_LEN, UNIT_LEN, DURATION_CAP, RATE_CAP, AUDIT_CAP, AUDIT_ROOT_RESERVE, POLICY_CAP, POLICY_ROOT_RESERVE, TAG_LEN, DETAIL_LEN,
} from './govern.ts';
import { MAX_CONNS_CAP, MSG_PER_SEC_CAP } from './grant.ts';

// ── Couverture de mutation ────────────────────────────────────────────────────────────────
// BALAYAGE FRAIS r23 (le précédent datait de r4 et comptait 61 gardes — périmé de dix-huit
// rounds, pendant lesquels une douzaine de correctifs ont ajouté des gardes jamais balayées
// comme classe) : **257 gardes distinctes sur 197 sites**, 265 mutants.
//   • 191 TUÉES par la suite d'alors ; 74 survivantes.
//   • Sur ces 74 : 23 PROUVÉES équivalentes (ci-dessous), et **51 mutants sur 47 gardes
//     distinctes étaient de purs TROUS DE TEST** — le code était correct sur les 47.
//     Score réel 72 %, là où l'en-tête d'alors laissait entendre 92 %.
//   • r23 comble les 47. Vérification par échantillon couvrant CHAQUE classe : 13 mutants,
//     13 tués (forme d'action · reqId · connId · isObj de charge · borne maxTps · repli du
//     ts · allApps hors contrat · isRegistry appOfConn · disjoncteur comptant pendant qu'il
//     est ouvert · typeof de familyOf ET de recordOf · isMeasure/Infinity · gel du BLOC).
// Un trou de test est ce PAR QUOI un défaut revient : r16 a survécu quinze rounds derrière
// une classification que personne n'exerçait, r21 derrière une équivalence fausse.
// Survivantes PROUVÉES équivalentes de ce fichier :
// r22 : le décompte « 56 tuées, LA SEULE survivante » était faux — la phrase est restée au
// singulier pendant que la liste grossissait, et un balayage frais trouve TROIS survivantes
// de finitude là où une seule était inscrite. Décompte honnête, re-vérifié par mutation :
//   • les TROIS gardes de finitude du compteur de coût — `Number.isFinite(cost)` et
//     `!Number.isFinite(next)` dans `meterCharge`, `Number.isFinite(next)` dans `wouldMeter`
//     — survivent TOUTES et sont INATTEIGNABLES par le MÊME argument : `units` et
//     `costPerUnit` sont ≤ MAX_SAFE_INTEGER, donc leur produit vaut au plus ≈ 8,1e31, et
//     `spent` (≤ `cap` ≤ MAX_SAFE_INTEGER) ne l'emmène pas plus loin — FINI (vérifié :
//     8,112963841460667e+31). Aucun débordement vers ∞ n'est atteignable ; le dépassement de
//     `cap` est capté par la comparaison suivante. Gardées pour l'A12 (le jour où un cap
//     monterait) et parce que `peek ≡ commit` exige la MÊME algèbre des deux côtés — mais
//     aucune des trois n'est tuable aujourd'hui. Un balayage frais qui en trouve PLUS que
//     cette liste doit déclencher une enquête, jamais dispenser d'une vérification.
//   • r14 : `isInt0(q.msgRate, MSG_PER_SEC_CAP)` ↔ `isInt0(q.msgRate, RATE_CAP)` — les deux
//     constantes valent 1 000 000 AUJOURD'HUI (assertion ci-dessous), si bien que la
//     substitution est sans effet observable. Le correctif y est STRUCTUREL et non
//     comportemental : importer la borne du collaborateur empêche la coïncidence de DÉRIVER
//     (le champ frère `maxConns`, lui, avait déjà dérivé — 1e6 contre 4096 — et c'est
//     exactement le finding r14-F2). Non tuable tant que les deux valeurs coïncident.
//   • r19 → r21 : la revendication « le test de RÉOUVERTURE sur `nowMs` brut ↔ sur
//     `b.lastMs` est un mutant ÉQUIVALENT » était **FAUSSE**, et le test r21 ci-dessous la
//     remplace par un CAS QUI TUE. L'argument structurel (« `lastMs` ne peut jamais DÉPASSER
//     `openedAt + reopenAfter` en restant ouvert ») tombe à `reopenAfterMs = 0` : r19 pose
//     `openedAtMs = b.lastMs`, donc le seuil ÉGALE `lastMs` — et la comparaison est `>=`,
//     pas `>`. Sous horloge reculée, le mutant RÉ-OUVRE (fail-OUVERT) là où le code refuse.
//     La recherche de contre-exemple qui l'avait « prouvée » balayait 200 000 séquences mais
//     CODAIT EN DUR `reopenAfterMs = 60 000` — le seul paramètre dont la propriété dépend.
//     LEÇON : une recherche de contre-exemple ne vaut que sur l'espace qu'elle PARAMÈTRE ;
//     énumérer les valeurs FRONTIÈRES du paramètre fait partie de la preuve.
// Ne pas les re-reporter comme trous de test.
const okOf = (r) => { if (!('ok' in r)) assert.fail('attendu ok: ' + JSON.stringify(r.err)); return r.ok; };
/** Étiquette SÛRE : `String(Object.create(null))` jette (aucun toString hérité) — un
 * message de test ne doit pas faire échouer le test qu'il décrit. */
const lbl = (v) => { try { return String(v); } catch { return Object.prototype.toString.call(v); } };

/** Registre : `sup` est superviseur (net:govern), `lm` est le LayoutManager, `dsp` détient
 * display:govern, `app-a`/`app-b` sont ordinaires. c1→app-a, cLM→lm. */
const REG = (o = {}) => ({
  isApp: (id) => ['sup', 'lm', 'dsp', 'app-a', 'app-b'].includes(id),
  isLayoutManager: (id) => id === 'lm',
  capsOf: (id) => (id === 'sup' ? ['net:observe', 'net:govern'] : id === 'dsp' ? ['display:govern'] : ['net:fetch']),
  appOfConn: (c) => ({ c1: 'app-a', c2: 'app-b', cLM: 'lm', cSUP: 'sup' }[c] ?? null),
  allApps: () => ['app-b', 'app-a', 'lm', 'sup', 'dsp'], //  ordre volontairement non trié
  isDomain: (d) => typeof d === 'string' && d.length > 0 && !d.startsWith('inconnu'), //  §8.4 : les domaines aussi doivent EXISTER
  ...o,
});
const G = (reg = REG(), opts) => okOf(makeGovernor(reg, opts));

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. Le catalogue clos — données inertes VALIDÉES
// ════════════════════════════════════════════════════════════════════════════════════════

test('govern — catalogue CLOS : les 24 bras validés, charges re-typées, bras inconnu fail-closed', () => {
  const bras = [
    { tag: 'ForceClose', connId: 'c1' },
    { tag: 'RevokeCap', appId: 'app-a', capRef: 'net:fetch' },
    { tag: 'PauseApp', appId: 'app-a' }, { tag: 'ResumeApp', appId: 'app-a' },
    { tag: 'KillSwitch' }, { tag: 'Resume' },
    { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 1000, totalBytes: 5000, maxConns: 2, msgRate: 10 } },
    { tag: 'SetRateLimit', domaine: 'api.x.com', perSec: 5 },
    { tag: 'SetEgress', appId: 'app-a', domaine: 'api.x.com', mode: 'Allow' },
    { tag: 'SetShape', appId: 'app-a', domaine: 'api.x.com', shape: { ceilBytesPerSec: 1000, burstBytes: 2000 } },
    { tag: 'SetBreaker', appId: 'app-a', domaine: 'api.x.com', breaker: { errWindowMs: 1000, errMax: 3, reopenAfterMs: 5000 } },
    { tag: 'SetSchedule', appId: 'app-a', domaine: 'api.x.com', schedule: { tag: 'Always' } },
    { tag: 'Approve', reqId: 1 }, { tag: 'DenyReq', reqId: 2 },
    { tag: 'SetMeter', domaine: 'api.x.com', meter: { unit: 'req', costPerUnit: 0.01, cap: 100 } },
    { tag: 'ForceRaise', appId: 'app-a' }, { tag: 'ForceFocus', appId: 'app-a' },
    { tag: 'ForceMinimize', appId: 'app-a' }, { tag: 'ForceHide', appId: 'app-a' },
    { tag: 'ForceQuit', appId: 'app-a' }, { tag: 'Relaunch', appId: 'app-a', snap: null },
    { tag: 'Snapshot', appId: 'app-a' },
    { tag: 'SetSceneBudget', appId: 'app-a', scene: { maxDrawOps: 100, maxInstances: 10 } },
    { tag: 'SetTickQuota', appId: 'app-a', maxTps: 60 }, { tag: 'SetKeepAlive', appId: 'app-a', keepAlive: 'Allow' },
  ];
  assert.equal(bras.length, 25); //  24 bras du §8.4 + Relaunch(snap:num) testé plus bas
  for (const b of bras) assert.equal(okOf(validateGovern(b)).tag, b.tag, b.tag);
  assert.equal(okOf(validateGovern({ tag: 'Relaunch', appId: 'app-a', snap: 7 })).snap, 7);
  assert.equal(okOf(validateGovern({ tag: 'Relaunch', appId: 'app-a' })).snap, null); // `na` ⇒ depuis init
  // set CLOS : un bras inventé n'est jamais deviné
  for (const bad of [{ tag: 'ForceReboot', appId: 'app-a' }, { tag: '' }, { tag: 'forceclose', connId: 'c1' }, { tag: 42 }]) {
    assert.ok('err' in validateGovern(bad), JSON.stringify(bad));
  }
  for (const bad of [null, undefined, 42, 'ForceClose', [], {}, Object.create(null)]) assert.ok('err' in validateGovern(bad), lbl(bad));
  assert.doesNotThrow(() => validateGovern(Object.create(null)));
});

test('govern — chaque charge GARDÉE : identifiants bornés deux faces, sous-records re-typés, discriminants clos', () => {
  const A = (o) => validateGovern({ tag: 'SetEgress', appId: 'app-a', domaine: 'd.com', mode: 'Allow', ...o });
  // identifiants : bornes A12 aux DEUX faces
  assert.ok('ok' in A({ appId: 'a'.repeat(APP_ID_LEN) }));
  assert.ok('err' in A({ appId: 'a'.repeat(APP_ID_LEN + 1) }));
  assert.ok('ok' in A({ domaine: 'd'.repeat(DOMAIN_LEN) }));
  assert.ok('err' in A({ domaine: 'd'.repeat(DOMAIN_LEN + 1) }));
  for (const bad of ['', null, 42, {}, []]) { assert.ok('err' in A({ appId: bad })); assert.ok('err' in A({ domaine: bad })); }
  assert.ok('ok' in validateGovern({ tag: 'ForceClose', connId: 'c'.repeat(CONN_ID_LEN) }));
  assert.ok('err' in validateGovern({ tag: 'ForceClose', connId: 'c'.repeat(CONN_ID_LEN + 1) }));
  assert.ok('ok' in validateGovern({ tag: 'RevokeCap', appId: 'a', capRef: 'r'.repeat(CAP_REF_LEN) }));
  assert.ok('err' in validateGovern({ tag: 'RevokeCap', appId: 'a', capRef: 'r'.repeat(CAP_REF_LEN + 1) }));
  // discriminants CLOS confrontés à leur set ENTIER
  for (const m of ['Allow', 'Deny', 'ProxyOnly']) assert.equal(okOf(A({ mode: m })).mode, m);
  for (const bad of ['allow', 'DENY', '', null, 42]) assert.ok('err' in A({ mode: bad }), String(bad));
  for (const k of ['Allow', 'Deny']) assert.ok('ok' in validateGovern({ tag: 'SetKeepAlive', appId: 'a', keepAlive: k }));
  assert.ok('err' in validateGovern({ tag: 'SetKeepAlive', appId: 'a', keepAlive: 'Maybe' }));
  // SetQuota : les 4 champs re-typés, aucun négatif/NaN/∞/string
  const Q = (q) => validateGovern({ tag: 'SetQuota', appId: 'a', quota: q });
  assert.ok('ok' in Q({ bytesPerSec: 0, totalBytes: 0, maxConns: 0, msgRate: 0 })); // 0 LÉGAL (tout resserrer)
  for (const k of ['bytesPerSec', 'totalBytes', 'maxConns', 'msgRate']) {
    for (const bad of [-1, NaN, Infinity, '5', null, undefined]) {
      assert.ok('err' in Q({ bytesPerSec: 1, totalBytes: 1, maxConns: 1, msgRate: 1, [k]: bad }), `${k}=${String(bad)}`);
    }
  }
  assert.ok('err' in Q({ bytesPerSec: 1, totalBytes: 1, maxConns: 1.5, msgRate: 1 })); // maxConns ENTIER
  for (const bad of [null, 42, 'x', []]) assert.ok('err' in Q(bad), String(bad));
  // SetBreaker : errWindowMs ≥ 1 (une fenêtre de 0 ms diviserait par zéro), bornes de durée
  const B = (b) => validateGovern({ tag: 'SetBreaker', appId: 'a', domaine: 'd', breaker: b });
  assert.ok('ok' in B({ errWindowMs: 1, errMax: 0, reopenAfterMs: 0 }));
  assert.ok('ok' in B({ errWindowMs: DURATION_CAP, errMax: RATE_CAP, reopenAfterMs: DURATION_CAP }));
  assert.ok('err' in B({ errWindowMs: 0, errMax: 1, reopenAfterMs: 1 })); //   fenêtre nulle refusée
  assert.ok('err' in B({ errWindowMs: DURATION_CAP + 1, errMax: 1, reopenAfterMs: 1 }));
  assert.ok('err' in B({ errWindowMs: 1, errMax: -1, reopenAfterMs: 1 }));
  assert.ok('err' in B({ errWindowMs: 1.5, errMax: 1, reopenAfterMs: 1 }));
  // SetSchedule : Window sinceMs < toMs STRICT (une fenêtre vide n'autorise jamais rien)
  const S = (s) => validateGovern({ tag: 'SetSchedule', appId: 'a', domaine: 'd', schedule: s });
  assert.ok('ok' in S({ tag: 'Always' }));
  assert.ok('ok' in S({ tag: 'Window', sinceMs: 100, toMs: 200 }));
  assert.ok('err' in S({ tag: 'Window', sinceMs: 200, toMs: 200 }));
  assert.ok('err' in S({ tag: 'Window', sinceMs: 300, toMs: 200 }));
  assert.ok('err' in S({ tag: 'Window', sinceMs: NaN, toMs: 200 }));
  assert.ok('err' in S({ tag: 'Jamais' }));
  // SetMeter : unité bornée, coûts finis ≥ 0
  const M = (m) => validateGovern({ tag: 'SetMeter', domaine: 'd', meter: m });
  assert.ok('ok' in M({ unit: 'u'.repeat(UNIT_LEN), costPerUnit: 0, cap: 0 }));
  assert.ok('err' in M({ unit: 'u'.repeat(UNIT_LEN + 1), costPerUnit: 1, cap: 1 }));
  for (const bad of ['', null, 42]) assert.ok('err' in M({ unit: bad, costPerUnit: 1, cap: 1 }), String(bad));
  assert.ok('err' in M({ unit: 'u', costPerUnit: -1, cap: 1 }));
  // reqId : entier ≥ 1 — r1-F9 : le domaine des reqId ÉMIS par la porte scellée N12
  // commence à 1 ; accepter 0 journalisait « applied » ce que la porte comptait `malformed`
  assert.ok('ok' in validateGovern({ tag: 'Approve', reqId: 1 }));
  for (const bad of [0, -1, 1.5, NaN, '1', null]) assert.ok('err' in validateGovern({ tag: 'Approve', reqId: bad }), lbl(bad));
  for (const bad of [0, -1]) assert.ok('err' in validateGovern({ tag: 'DenyReq', reqId: bad }), lbl(bad));
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. La garde anti-boucle de privilège — le cœur de sécurité §8.4
// ════════════════════════════════════════════════════════════════════════════════════════

test('anti-boucle — un Govern SUPERVISEUR-émis ne cible NI le LM NI un détenteur de *:govern (mais user/host, si)', () => {
  const reg = REG();
  const A = (appId, tag = 'ForceQuit') => okOf(validateGovern({ tag, appId }));
  // superviseur → app ORDINAIRE : autorisé
  assert.equal(roleGuard('supervisor', A('app-a'), reg).k, 'allow');
  // superviseur → LM / détenteur net:govern (lui-même) / détenteur display:govern : REFUS
  for (const cible of ['lm', 'sup', 'dsp']) {
    const v = roleGuard('supervisor', A(cible), reg);
    assert.equal(v.k, 'refuse', cible);
    assert.ok(v.reason.includes('anti-boucle de privilège'), cible);
  }
  // …et le refus vaut pour TOUS les verbes app-ciblés, réseau comme présentation
  for (const tag of ['PauseApp', 'ResumeApp', 'ForceQuit', 'ForceFocus', 'ForceHide', 'Snapshot', 'SetTickQuota']) {
    const act = tag === 'SetTickQuota' ? okOf(validateGovern({ tag, appId: 'lm', maxTps: 1 })) : A('lm', tag);
    assert.equal(roleGuard('supervisor', act, reg).k, 'refuse', tag);
  }
  assert.equal(roleGuard('supervisor', okOf(validateGovern({ tag: 'RevokeCap', appId: 'lm', capRef: 'x' })), reg).k, 'refuse');
  assert.equal(roleGuard('supervisor', okOf(validateGovern({ tag: 'SetEgress', appId: 'sup', domaine: 'd', mode: 'Deny' })), reg).k, 'refuse');
  // GESTE UTILISATEUR (ocap racine) et VERBE HÔTE : gouverner le LM/le superviseur reste possible
  for (const em of ['user', 'host']) {
    for (const cible of ['lm', 'sup', 'dsp', 'app-a']) assert.equal(roleGuard(em, A(cible), reg).k, 'allow', `${em}→${cible}`);
  }
  // émetteur hors set clos ⇒ REFUS (fail-closed)
  for (const bad of ['Supervisor', 'root', '', null, 42, {}, undefined]) {
    assert.equal(roleGuard(bad, A('app-a'), reg).k, 'refuse', String(bad));
  }
});

test('anti-boucle — la garde porte sur le PROPRIÉTAIRE RÉSOLU : ForceClose(connId) ne contourne pas la règle', () => {
  const reg = REG();
  const FC = (connId) => okOf(validateGovern({ tag: 'ForceClose', connId }));
  // une connexion d'app ORDINAIRE : fermable par le superviseur
  assert.equal(roleGuard('supervisor', FC('c1'), reg).k, 'allow');
  // LE CONTOURNEMENT : fermer les connexions du LM / du superviseur une par une — REFUSÉ,
  // parce que la cible est résolue connId→appId avant d'être jugée (sans quoi la garde
  // ne protégerait que la SYNTAXE de l'action, pas son EFFET)
  for (const c of ['cLM', 'cSUP']) {
    const v = roleGuard('supervisor', FC(c), reg);
    assert.equal(v.k, 'refuse', c);
    assert.ok(v.reason.includes('anti-boucle de privilège'), c);
  }
  // r1-F1 : un connId dont le PROPRIÉTAIRE ne se résout pas est REFUSÉ — c'était le seul
  // retour de registre hors-contrat qui RELÂCHAIT la garde, donc le contournement même que
  // la résolution existe pour fermer (§8.4 exige des identifiants EXISTANTS, et le
  // non-privilège d'un inconnu ne se RÉFUTE pas). Vrai pour TOUT émetteur.
  for (const em of ['supervisor', 'user', 'host']) {
    const v = roleGuard(em, FC('inconnue'), reg);
    assert.equal(v.k, 'refuse', em);
    assert.ok(v.reason.includes('sans propriétaire résolu'), em);
  }
  // …et un registre qui répond hors-contrat ne relâche rien NON PLUS (il resserre)
  for (const menteur of [REG({ appOfConn: () => 42 }), REG({ appOfConn: () => '' }), REG({ appOfConn: () => null }), REG({ appOfConn: () => ({}) })]) {
    assert.equal(roleGuard('supervisor', FC('c1'), menteur).k, 'refuse');
  }
  // La chaîne VIDE n'est pas un propriétaire RÉSOLU : `isStr` la refuse partout ailleurs
  // dans le module, donc l'accepter ici accepterait un identifiant que le reste du module
  // rejette. Le cas qui TRANCHE (sans lui la garde de vacuité est un mutant survivant) :
  // un registre qui PRÉTEND que '' est une app connue et non privilégiée.
  const videEstUneApp = REG({ isApp: (id) => id === '' || ['app-a'].includes(id), isLayoutManager: () => false, capsOf: () => [], appOfConn: () => '' });
  const v = roleGuard('supervisor', FC('c1'), videEstUneApp);
  assert.equal(v.k, 'refuse');
  assert.ok(v.reason.includes('sans propriétaire résolu'));
  const lmMenteur = REG({ isLayoutManager: () => 'peut-être' }); // retour non-booléen
  assert.equal(roleGuard('supervisor', okOf(validateGovern({ tag: 'ForceQuit', appId: 'app-a' })), lmMenteur).k, 'refuse');
  const capsMenteur = REG({ capsOf: () => 'net:fetch' }); // pas un tableau
  assert.equal(roleGuard('supervisor', okOf(validateGovern({ tag: 'ForceQuit', appId: 'app-a' })), capsMenteur).k, 'refuse');
});

test('anti-boucle — un verbe GLOBAL s\'applique AVEC EXCLUSION du périmètre privilégié (il ne se refuse pas)', () => {
  const reg = REG();
  const KS = okOf(validateGovern({ tag: 'KillSwitch' }));
  const v = roleGuard('supervisor', KS, reg);
  // « superviseur et LM sont exclus du PÉRIMÈTRE de leur propre KillSwitch » — pas « interdit » :
  // un coupe-circuit refusé ne protégerait personne ; un coupe-circuit qui se tue lui-même
  // ôterait à l'opérateur le moyen de le rouvrir.
  assert.equal(v.k, 'allowExcept');
  assert.deepEqual([...v.excluded], ['dsp', 'lm', 'sup']); // TRIÉ : déterministe (I7), jamais l'ordre du registre
  assert.equal(roleGuard('supervisor', okOf(validateGovern({ tag: 'Resume' })), reg).k, 'allowExcept');
  // user/host : global SANS exclusion (le geste racine gouverne tout le monde)
  assert.equal(roleGuard('user', KS, reg).k, 'allow');
  assert.equal(roleGuard('host', KS, reg).k, 'allow');
  // registre sans allApps exploitable ⇒ périmètre exclu VIDE, mais toujours pas un refus
  const vide = roleGuard('supervisor', KS, REG({ allApps: () => 'pas-un-tableau' }));
  assert.equal(vide.k, 'allowExcept');
  assert.deepEqual([...vide.excluded], []);
});

test('anti-boucle — cible INCONNUE du registre ⇒ REFUS (§8.4 exige des identifiants existants ; un privilège ne se RÉFUTE pas sur un inconnu)', () => {
  const reg = REG();
  const A = okOf(validateGovern({ tag: 'ForceQuit', appId: 'fantome' }));
  assert.equal(roleGuard('supervisor', A, reg).k, 'refuse');
  assert.equal(roleGuard('user', A, reg).k, 'refuse'); //  vrai pour TOUT émetteur : l'identifiant doit EXISTER
  assert.equal(roleGuard('host', A, reg).k, 'refuse');
  // un registre incomplet est refusé À LA GARDE (jamais un throw différé)
  for (const bad of [null, undefined, 42, {}, { isApp: () => true }, { ...REG(), allApps: undefined }]) {
    const v = roleGuard('supervisor', okOf(validateGovern({ tag: 'ForceQuit', appId: 'app-a' })), bad);
    assert.equal(v.k, 'refuse', String(bad));
    assert.ok(v.reason.includes('registre'), String(bad));
  }
  // action malformée passée directement à la garde : refus, jamais un throw
  for (const bad of [null, 42, {}, { tag: 42 }]) assert.equal(roleGuard('supervisor', bad, reg).k, 'refuse', String(bad));
  // les capacités privilégiées sont bien celles de §8.4
  assert.deepEqual([...PRIVILEGED_CAPS].sort(), ['display:govern', 'net:govern']);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. Les appliers
// ════════════════════════════════════════════════════════════════════════════════════════

test('applier — SetQuota ne fait que RESSERRER : un quota GÉNÉREUX n\'élargit jamais le manifeste scellé (§7.1)', () => {
  const g = G();
  const scelle = { bytesPerSec: 1000, totalBytes: 10_000, maxConns: 4, maxConnsPerDomaine: 2, msgPerSec: 50, maxPages: 10 };
  assert.deepEqual(g.effectiveBudget('app-a', scelle), scelle); // aucune politique ⇒ le manifeste TEL QUEL
  // un superviseur tente d'ÉLARGIR : chaque champ reste plafonné par le scellé
  g.submit('supervisor', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 999_999, totalBytes: 999_999, maxConns: 999, msgRate: 999 } }, 0);
  assert.deepEqual(g.effectiveBudget('app-a', scelle), scelle); // MIN-seulement : rien n'a bougé
  // il RESSERRE : la politique s'applique
  g.submit('supervisor', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 100, totalBytes: 500, maxConns: 1, msgRate: 5 } }, 0);
  const eff = g.effectiveBudget('app-a', scelle);
  assert.equal(eff.bytesPerSec, 100);
  assert.equal(eff.totalBytes, 500);
  assert.equal(eff.maxConns, 1);
  assert.equal(eff.msgPerSec, 5); //                       msgRate (§8.4) ↦ msgPerSec (§7.1)
  assert.equal(eff.maxPages, 10); //                       non touché par SetQuota
  // maxConnsPerDomaine SUIT maxConns vers le BAS : `tightenBudget` (N12) rétablit la
  // cohérence post-min (un plafond PAR-DOMAINE au-dessus du plafond GLOBAL serait
  // incohérent) — resserrer maxConns à 1 resserre donc le par-domaine à 1 avec lui
  assert.equal(eff.maxConnsPerDomaine, 1);
  // mélange : resserre un champ, tente d'élargir l'autre ⇒ seul le resserrement passe
  g.submit('supervisor', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 50, totalBytes: 999_999, maxConns: 999, msgRate: 1 } }, 0);
  const e2 = g.effectiveBudget('app-a', scelle);
  assert.deepEqual([e2.bytesPerSec, e2.totalBytes, e2.maxConns, e2.msgPerSec], [50, 10_000, 4, 1]);
  // une autre app n'est pas affectée
  assert.deepEqual(g.effectiveBudget('app-b', scelle), scelle);
});

test('applier — egress DEFAULT-DENY par-app par-domaine ; la clé de couple est INJECTIVE', () => {
  const g = G();
  assert.equal(g.egressMode('app-a', 'api.x.com'), 'Deny'); //  rien d'armé ⇒ DENY (§8.4)
  g.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'api.x.com', mode: 'Allow' }, 0);
  assert.equal(g.egressMode('app-a', 'api.x.com'), 'Allow');
  assert.equal(g.egressMode('app-a', 'autre.com'), 'Deny'); //  par-DOMAINE
  assert.equal(g.egressMode('app-b', 'api.x.com'), 'Deny'); //  par-APP
  g.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'p.com', mode: 'ProxyOnly' }, 0);
  assert.equal(g.egressMode('app-a', 'p.com'), 'ProxyOnly');
  g.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'api.x.com', mode: 'Deny' }, 0); // réversible
  assert.equal(g.egressMode('app-a', 'api.x.com'), 'Deny');
  // INJECTIVITÉ : ('a b','c') et ('a','b c') sont des couples DISTINCTS — sans préfixe de
  // longueur ils partageraient une clé, et une politique d'une app en régirait une autre.
  // (Le registre doit connaître les deux appIds : §8.4 n'accepte que des identifiants
  // EXISTANTS, et la garde de rôle refuse un inconnu AVANT tout armement.)
  // Le cas qui TRANCHE utilise le SÉPARATEUR lui-même : avec `a|b`, ('a|b','c') et
  // ('a','b|c') donneraient la MÊME clé sans préfixe de longueur. (Mon test initial prenait
  // un ESPACE — qui ne collisionne avec rien — si bien que la garde restait non couverte.)
  const g2 = G(REG({ isApp: (id) => ['a|b', 'a'].includes(id), capsOf: () => [], allApps: () => ['a|b', 'a'] }));
  g2.submit('supervisor', { tag: 'SetEgress', appId: 'a|b', domaine: 'c', mode: 'Allow' }, 0);
  assert.equal(g2.egressMode('a|b', 'c'), 'Allow');
  assert.equal(g2.egressMode('a', 'b|c'), 'Deny'); //  PAS de collision : préfixe de longueur
  const g2b = G(REG({ isApp: (id) => ['1:a', 'a'].includes(id), capsOf: () => [], allApps: () => [] }));
  g2b.submit('supervisor', { tag: 'SetEgress', appId: '1:a', domaine: 'x', mode: 'Allow' }, 0);
  assert.equal(g2b.egressMode('a', '1:a|x'), 'Deny'); //  ni par imitation du préfixe lui-même
  // entrées malformées ⇒ Deny (fail-closed), jamais un throw
  for (const bad of [null, 42, '', {}]) { assert.equal(g.egressMode(bad, 'd'), 'Deny'); assert.equal(g.egressMode('app-a', bad), 'Deny'); }
});

test('applier — shape (seau à jetons) : rafale puis débit, et une horloge qui RECULE ne minte aucun jeton', () => {
  const g = G();
  assert.equal(g.shapeAllows('app-a', 'd.com', 5000, 0), true); //  aucun lissage armé ⇒ passe
  g.submit('supervisor', { tag: 'SetShape', appId: 'app-a', domaine: 'd.com', shape: { ceilBytesPerSec: 1000, burstBytes: 2000 } }, 0);
  // le seau démarre PLEIN de sa rafale (un lissage ne punit pas la première requête)
  assert.equal(g.shapeAllows('app-a', 'd.com', 2000, 0), true);
  assert.equal(g.shapeAllows('app-a', 'd.com', 1, 0), false); //   vidé
  // 1 s plus tard : 1000 octets rechargés (ceil), pas plus
  assert.equal(g.shapeAllows('app-a', 'd.com', 1001, 1000), false);
  assert.equal(g.shapeAllows('app-a', 'd.com', 1000, 1000), true);
  // la recharge est PLAFONNÉE par la rafale, même après une longue inactivité
  assert.equal(g.shapeAllows('app-a', 'd.com', 2001, 1_000_000), false);
  assert.equal(g.shapeAllows('app-a', 'd.com', 2000, 1_000_000), true);
  // UNE HORLOGE QUI RECULE NE RECHARGE RIEN (sinon un now rembobiné minterait à volonté)
  assert.equal(g.shapeAllows('app-a', 'd.com', 1, 0), false);
  assert.equal(g.shapeAllows('app-a', 'd.com', 1, -5000), false);
  assert.equal(g.shapeAllows('app-a', 'd.com', 1, 1_000_000), false); // le temps n'a pas avancé depuis
  // entrées malformées ⇒ refus, jamais un throw
  for (const bad of [NaN, Infinity, null, 'x']) assert.equal(g.shapeAllows('app-a', 'd.com', 1, bad), false, String(bad));
  for (const bad of [-1, NaN, null]) assert.equal(g.shapeAllows('app-a', 'd.com', bad, 2_000_000), false, String(bad));
});

test('applier — rateLimit par domaine : fenêtre FIXE (la sémantique honnête d\'un perSec)', () => {
  const g = G();
  assert.equal(g.rateAllows('d.com', 0), true); //  rien d'armé
  g.submit('supervisor', { tag: 'SetRateLimit', domaine: 'd.com', perSec: 2 }, 0);
  assert.deepEqual([g.rateAllows('d.com', 0), g.rateAllows('d.com', 10), g.rateAllows('d.com', 999)], [true, true, false]);
  assert.equal(g.rateAllows('d.com', 1000), true); //  fenêtre TOURNÉE ⇒ compteur remis à zéro
  assert.equal(g.rateAllows('d.com', 1500), true);
  assert.equal(g.rateAllows('d.com', 1999), false);
  assert.equal(g.rateAllows('autre.com', 0), true); // par-DOMAINE
  for (const bad of [NaN, null, 'x']) assert.equal(g.rateAllows('d.com', bad), false, String(bad));
  assert.equal(g.rateAllows('', 0), false);
  // perSec 0 = tout refuser
  g.submit('supervisor', { tag: 'SetRateLimit', domaine: 'z.com', perSec: 0 }, 0);
  assert.equal(g.rateAllows('z.com', 0), false);
});

test('applier — breaker : AUTO-OPEN sur tempête, refus jusqu\'à reopenAfter, fenêtre d\'erreurs FIXE', () => {
  const g = G();
  assert.equal(g.breakerAllows('app-a', 'd.com', 0), true); // rien d'armé
  g.submit('supervisor', { tag: 'SetBreaker', appId: 'app-a', domaine: 'd.com', breaker: { errWindowMs: 1000, errMax: 2, reopenAfterMs: 5000 } }, 0);
  assert.equal(g.breakerAllows('app-a', 'd.com', 0), true);
  g.breakerRecordError('app-a', 'd.com', 0);
  g.breakerRecordError('app-a', 'd.com', 100);
  assert.equal(g.breakerAllows('app-a', 'd.com', 100), true); //  2 ≤ errMax : encore fermé
  g.breakerRecordError('app-a', 'd.com', 200); //                 la 3e DÉPASSE
  assert.equal(g.breakerAllows('app-a', 'd.com', 200), false); // OUVERT
  assert.equal(g.breakerAllows('app-a', 'd.com', 5199), false); // avant reopenAfter
  assert.equal(g.breakerAllows('app-a', 'd.com', 5200), true); //  200 + 5000 : RÉOUVERT
  assert.equal(g.breakerAllows('app-a', 'd.com', 5201), true); //  et il reste fermé
  // la fenêtre d'erreurs est FIXE : des incidents étalés sur des fenêtres ≠ n'ouvrent pas
  const g2 = G();
  g2.submit('supervisor', { tag: 'SetBreaker', appId: 'app-a', domaine: 'd.com', breaker: { errWindowMs: 1000, errMax: 1, reopenAfterMs: 100 } }, 0);
  g2.breakerRecordError('app-a', 'd.com', 0);
  g2.breakerRecordError('app-a', 'd.com', 1000); // fenêtre suivante ⇒ compteur remis à zéro
  assert.equal(g2.breakerAllows('app-a', 'd.com', 1000), true);
  g2.breakerRecordError('app-a', 'd.com', 1100); // 2e de CETTE fenêtre ⇒ dépasse
  assert.equal(g2.breakerAllows('app-a', 'd.com', 1100), false);
  // par-couple : une autre app/un autre domaine n'est pas ouvert
  assert.equal(g2.breakerAllows('app-b', 'd.com', 1100), true);
  assert.equal(g2.breakerAllows('app-a', 'autre.com', 1100), true);
  // totalité
  for (const bad of [NaN, null, 'x']) { assert.equal(g2.breakerAllows('app-a', 'd.com', bad), false); assert.doesNotThrow(() => g2.breakerRecordError('app-a', 'd.com', bad)); }
});

test('applier — schedule (la MÊME routine que N12) et meter (cap ⇒ disjoncteur de COÛT, débordement REFUSÉ)', () => {
  const g = G();
  assert.equal(g.scheduleAllowsAt('app-a', 'd.com', 0), true); //  rien d'armé
  g.submit('supervisor', { tag: 'SetSchedule', appId: 'app-a', domaine: 'd.com', schedule: { tag: 'Window', sinceMs: 100, toMs: 200 } }, 0);
  assert.deepEqual([99, 100, 150, 199, 200].map((t) => g.scheduleAllowsAt('app-a', 'd.com', t)), [false, true, true, true, false]); // to EXCLUSIF
  g.submit('supervisor', { tag: 'SetSchedule', appId: 'app-a', domaine: 'd.com', schedule: { tag: 'Always' } }, 0);
  assert.equal(g.scheduleAllowsAt('app-a', 'd.com', 0), true);
  for (const bad of [NaN, null, 'x']) assert.equal(g.scheduleAllowsAt('app-a', 'd.com', bad), false, String(bad));
  // meter
  assert.equal(g.meterCharge('d.com', 5), true); //  rien d'armé
  assert.equal(g.meterState('d.com'), null);
  g.submit('supervisor', { tag: 'SetMeter', domaine: 'd.com', meter: { unit: 'req', costPerUnit: 0.5, cap: 10 } }, 0);
  assert.equal(g.meterCharge('d.com', 4), true); //  2.0
  assert.deepEqual(g.meterState('d.com'), { unit: 'req', spent: 2, cap: 10 });
  assert.equal(g.meterCharge('d.com', 16), true); // 10.0 — cap ATTEINT pile (≤ cap passe)
  assert.equal(g.meterState('d.com').spent, 10);
  assert.equal(g.meterCharge('d.com', 1), false); // dépasserait ⇒ disjoncteur de COÛT
  assert.equal(g.meterState('d.com').spent, 10); //  et rien n'a été débité
  // A12 : un débordement vers ∞ REFUSE, jamais un silence
  const g2 = G();
  g2.submit('supervisor', { tag: 'SetMeter', domaine: 'd.com', meter: { unit: 'u', costPerUnit: Number.MAX_SAFE_INTEGER, cap: Number.MAX_SAFE_INTEGER } }, 0);
  assert.equal(g2.meterCharge('d.com', Number.MAX_SAFE_INTEGER), false);
  for (const bad of [-1, NaN, Infinity, null, 'x']) assert.equal(g2.meterCharge('d.com', bad), false, String(bad));
});

test('applier — Pause/Resume journalise une BORNE (le re-pli de l\'app gouvernée reproduit la coupure) ; KillSwitch épargne le périmètre exclu', () => {
  const g = G();
  const p = g.submit('supervisor', { tag: 'PauseApp', appId: 'app-a' }, 10);
  // §8.4 : la BORNE d'abord — sans elle, suspendre la livraison casserait « re-plier [msg]
  // reconstruit le Model bit-à-bit » (plan APP §2)
  assert.deepEqual(p.effects, [{ k: 'journalBound', appId: 'app-a', bound: 'Pause' }, { k: 'pauseApp', appId: 'app-a' }]);
  assert.equal(g.paused('app-a'), true);
  assert.equal(g.paused('app-b'), false);
  const r = g.submit('supervisor', { tag: 'ResumeApp', appId: 'app-a' }, 20);
  assert.deepEqual(r.effects, [{ k: 'journalBound', appId: 'app-a', bound: 'Resume' }, { k: 'resumeApp', appId: 'app-a' }]);
  assert.equal(g.paused('app-a'), false); //  RÉVERSIBLE (§8.4)
  // KillSwitch : armé pour tous SAUF le périmètre privilégié
  assert.equal(g.killed('app-a'), false);
  const k = g.submit('supervisor', { tag: 'KillSwitch' }, 30);
  assert.deepEqual(k.effects, [{ k: 'killAll', except: ['dsp', 'lm', 'sup'] }]);
  assert.equal(g.killed('app-a'), true);
  assert.equal(g.killed('app-b'), true);
  for (const priv of ['sup', 'lm', 'dsp']) assert.equal(g.killed(priv), false, priv); // HORS PÉRIMÈTRE
  assert.equal(g.killed(null), true); //  fail-closed sous coupe-circuit
  g.submit('supervisor', { tag: 'Resume' }, 40); //  RÉVERSIBLE
  assert.equal(g.killed('app-a'), false);
  // un KillSwitch émis par l'UTILISATEUR n'épargne personne
  const g2 = G();
  const ku = g2.submit('user', { tag: 'KillSwitch' }, 0);
  assert.deepEqual(ku.effects, [{ k: 'killAll', except: [] }]);
  for (const a of ['app-a', 'sup', 'lm']) assert.equal(g2.killed(a), true, a);
});

test('applier — Approve/DenyReq répond à la PORTE de consentement N12 (jamais au-delà du scope scellé)', () => {
  const vus = [];
  const consent = { ownerOf: () => 'app-a', decide: (reqId, allow) => { vus.push([reqId, allow]); return true; } };
  const g = G(REG(), { consent });
  const a = g.submit('supervisor', { tag: 'Approve', reqId: 7 }, 0);
  assert.deepEqual(a.effects, [{ k: 'consentDecided', reqId: 7, allow: true }]);
  g.submit('supervisor', { tag: 'DenyReq', reqId: 8 }, 0);
  assert.deepEqual(vus, [[7, true], [8, false]]); //  la décision a bien TRAVERSÉ la porte
  // sans ROUTEUR injecté, la décision n'est pas ROUTABLE : refus (jamais un effet en l'air)
  const g2 = G();
  assert.equal(g2.submit('supervisor', { tag: 'Approve', reqId: 1 }, 0).k, 'refused');
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Le chemin complet + le journal d'audit
// ════════════════════════════════════════════════════════════════════════════════════════

test('govern — submit : validation → garde → application → AUDIT ; les bras présentation sont FORWARD (validés+gardés ici)', () => {
  const g = G();
  const f = g.submit('supervisor', { tag: 'ForceRaise', appId: 'app-a' }, 5);
  assert.equal(f.k, 'forward');
  assert.equal(f.plane, 'display');
  assert.equal(f.action.tag, 'ForceRaise');
  // …mais la garde de rôle s'applique AUSSI à eux (ForceQuit est nommé par §8.4)
  assert.equal(g.submit('supervisor', { tag: 'ForceQuit', appId: 'lm' }, 6).k, 'refused');
  assert.equal(g.submit('user', { tag: 'ForceQuit', appId: 'lm' }, 7).k, 'forward');
  // un now non fini est REFUSÉ (une décision journalisée sans horodatage n'est pas auditable)
  assert.equal(g.submit('supervisor', { tag: 'PauseApp', appId: 'app-a' }, NaN).k, 'refused');
  assert.equal(g.submit('supervisor', { tag: 'PauseApp', appId: 'app-a' }, null).k, 'refused');
  assert.equal(g.paused('app-a'), false); //  …et rien n'a été appliqué
  const c = g.counters();
  assert.equal(c.submitted, 5);
  assert.equal(c.forwarded, 2);
  assert.equal(c.refused, 3);
});

test('audit — APPEND-ONLY : seq strictement croissant À TRAVERS les drains, REFUS journalisés, débordement gravé en QUEUE', () => {
  const g = G();
  g.submit('supervisor', { tag: 'PauseApp', appId: 'app-a' }, 100);
  g.submit('supervisor', { tag: 'ForceQuit', appId: 'lm' }, 200); //   REFUS — une tentative
  g.submit('supervisor', { tag: 'BrasInvente', appId: 'x' }, 300); //  REFUS — malformé
  const d1 = g.drainAudit();
  assert.equal(d1.length, 3);
  assert.deepEqual(d1.map((e) => e.seq), [0, 1, 2]);
  assert.deepEqual(d1.map((e) => e.verdict), ['applied', 'refused', 'refused']);
  assert.deepEqual(d1.map((e) => e.tsMs), [100, 200, 300]); // horodatage hôte-autoritatif INJECTÉ
  // la tentative d'escalade est RETENUE avec sa raison — c'est ce qu'un audit existe pour faire
  assert.equal(d1[1].tag, 'ForceQuit');
  assert.equal(d1[1].target, 'lm');
  assert.ok(d1[1].detail.includes('anti-boucle de privilège'));
  assert.equal(d1[1].emitter, 'supervisor');
  // seq NE REGRESSE PAS d'un drain à l'autre (un consommateur anti-falsification le vérifie)
  g.submit('user', { tag: 'Resume' }, 400);
  const d2 = g.drainAudit();
  assert.deepEqual(d2.map((e) => e.seq), [3]);
  assert.equal(g.drainAudit().length, 0); //  drainé = vidé
  // le périmètre exclu d'un verbe global est GRAVÉ
  const g2 = G();
  g2.submit('supervisor', { tag: 'KillSwitch' }, 1);
  assert.ok(g2.drainAudit()[0].detail.includes('dsp,lm,sup'));
  // DÉBORDEMENT : marqueur en QUEUE (prépendu, il ferait RÉGRESSER seq — leçon N12-r1)
  const g3 = G();
  for (let i = 0; i < AUDIT_CAP + 25; i++) g3.submit('supervisor', { tag: 'PauseApp', appId: 'app-a' }, i);
  const d3 = g3.drainAudit();
  assert.equal(d3.length, AUDIT_CAP + 1);
  assert.equal(d3[d3.length - 1].tag, 'auditOverflow'); //  en QUEUE, là où la perte a eu lieu
  assert.ok(d3[d3.length - 1].detail.includes('25'));
  for (let i = 1; i < d3.length; i++) assert.ok(d3[i].seq > d3[i - 1].seq, `seq régresse en ${i}`); // STRICTEMENT croissant
  // un émetteur invalide est journalisé comme tel (jamais attribué à quelqu'un)
  const g4 = G();
  g4.submit('root', { tag: 'KillSwitch' }, 1);
  assert.equal(g4.drainAudit()[0].emitter, 'invalide');
});

test('govern — r1 : porte de consentement gardée AU CONSTRUCTEUR, quota ENTIER (le domaine de tightenBudget), tables de politique BORNÉES, routage présentation par SSOT', () => {
  // r1-F2 : une porte injectée sans `decide` était acceptée puis JETAIT au premier submit —
  // l'action n'était alors ni appliquée, ni refusée, ni AUDITÉE (le journal est une
  // primitive de sécurité : une décision ne s'en évapore pas). Refus AU CONSTRUCTEUR.
  for (const bad of [{}, { decide: 42 }, { decide: null }, { ownerOf: () => 'a' }, { decide: () => true }]) {
    assert.ok('err' in makeGovernor(REG(), { consent: bad }), lbl(bad));
  }
  const g0 = G(REG(), { consent: { ownerOf: () => 'app-a', decide: () => true } });
  assert.doesNotThrow(() => g0.submit('supervisor', { tag: 'Approve', reqId: 1 }, 0));
  assert.equal(g0.drainAudit().length, 1); //  et la décision EST au journal

  // r1-F3 : un quota FRACTIONNAIRE était audité « applied » puis SILENCIEUSEMENT écarté par
  // tightenBudget (dont le domaine est ENTIER) — le superviseur lisait une politique qui
  // n'existait pas. Les deux domaines COÏNCIDENT désormais : refus typé, jamais un mirage.
  const g = G();
  const scelle = { bytesPerSec: 1_000_000, totalBytes: 10_000_000, maxConns: 4, maxConnsPerDomaine: 2, msgPerSec: 50, maxPages: 10 };
  for (const k of ['bytesPerSec', 'totalBytes', 'maxConns', 'msgRate']) {
    const q = { bytesPerSec: 100, totalBytes: 500, maxConns: 1, msgRate: 5, [k]: 100.5 };
    const r = g.submit('supervisor', { tag: 'SetQuota', appId: 'app-a', quota: q }, 0);
    assert.equal(r.k, 'refused', k);
    assert.ok(r.reason.includes('ENTIERS'), k);
  }
  assert.deepEqual(g.effectiveBudget('app-a', scelle), scelle); //  aucun mirage armé

  // r1-F6 : les tables de politique sont BORNÉES — le modèle de menace du module est un
  // superviseur COMPROMIS, précisément celui qui armerait 200 000 domaines
  const gc = G();
  let refus = 0;
  for (let i = 0; i < POLICY_CAP + 50; i++) {
    if (gc.submit('supervisor', { tag: 'SetRateLimit', domaine: `d${i}.com`, perSec: 1 }, 0).k === 'refused') refus++;
  }
  assert.equal(refus, 50); //                     débordement REFUSÉ (typé), jamais un enfle
  assert.equal(gc.rateAllows('d0.com', 0), true); //   les entrées déjà armées survivent
  assert.equal(gc.rateAllows(`d${POLICY_CAP + 10}.com`, 0), true); // la refusée n'a rien armé
  // …et RÉARMER une clé DÉJÀ présente reste possible à saturation (sinon une politique
  // deviendrait irrévocable une fois la table pleine — l'inverse de « réversible » §8.4)
  assert.equal(gc.submit('supervisor', { tag: 'SetRateLimit', domaine: 'd0.com', perSec: 9 }, 0).k, 'applied');

  // r1-F7 : le routage de la facette présentation lit la TABLE SSOT (il ne DÉRIVE plus par
  // fall-through) — les 10 bras présentation partent en forward, les 15 réseau s'appliquent
  const gp = G();
  const presentation = ['ForceRaise', 'ForceFocus', 'ForceMinimize', 'ForceHide', 'ForceQuit', 'Snapshot'];
  for (const tag of presentation) assert.equal(gp.submit('user', { tag, appId: 'app-a' }, 0).k, 'forward', tag);
  assert.equal(gp.submit('user', { tag: 'Relaunch', appId: 'app-a', snap: null }, 0).k, 'forward');
  assert.equal(gp.submit('user', { tag: 'SetTickQuota', appId: 'app-a', maxTps: 1 }, 0).k, 'forward');
  assert.equal(gp.submit('user', { tag: 'SetKeepAlive', appId: 'app-a', keepAlive: 'Allow' }, 0).k, 'forward');
  assert.equal(gp.submit('user', { tag: 'SetSceneBudget', appId: 'app-a', scene: { maxDrawOps: 1, maxInstances: 1 } }, 0).k, 'forward');
  assert.equal(gp.counters().forwarded, 10); //   les DIX bras de la facette, pas un de plus
  // r3-F4 : les VOLUMES sont gravés sur CE chemin aussi — un `detail` constant rendait un
  // plafond de scène à 1 indistinguable d'un plafond à 9e15 (§8.4 « plafonné QUOI, quels
  // VOLUMES » ; et §8.4 définit lui-même SetSceneBudget/SetTickQuota comme des SetQuota)
  const gv = G();
  gv.submit('user', { tag: 'SetTickQuota', appId: 'app-a', maxTps: 1 }, 10);
  gv.submit('user', { tag: 'SetTickQuota', appId: 'app-a', maxTps: 100_000 }, 10);
  gv.submit('user', { tag: 'Relaunch', appId: 'app-a', snap: null }, 11);
  gv.submit('user', { tag: 'Relaunch', appId: 'app-a', snap: 7 }, 11);
  const dv = gv.drainAudit();
  assert.notEqual(dv[0].detail, dv[1].detail);
  assert.ok(dv[0].detail.includes('maxTps=1') && dv[1].detail.includes('maxTps=100000'));
  assert.notEqual(dv[2].detail, dv[3].detail);
  assert.ok(dv[2].detail.includes('snap=na') && dv[3].detail.includes('snap=7'));
  assert.equal(gp.submit('user', { tag: 'PauseApp', appId: 'app-a' }, 0).k, 'applied'); // un bras RÉSEAU s'applique ICI
});

test('govern — r2 : le coupe-circuit ne se LÈVE pas vers le bas — un KillSwitch superviseur ne DÉ-tue personne d\'un kill RACINE', () => {
  // r2-F1 (MAJEUR) : le périmètre était ÉCRASÉ, ce qui faisait du verbe le plus restrictif
  // du catalogue l'ÉCHAPPATOIRE de la garde anti-boucle — sur un coupe-circuit RACINE
  // (except=[]), un superviseur compromis émettait son propre KillSwitch et s'en excluait.
  const g = G();
  g.submit('user', { tag: 'KillSwitch' }, 1);
  for (const a of ['sup', 'lm', 'dsp', 'app-a']) assert.equal(g.killed(a), true, `racine ${a}`);
  const k = g.submit('supervisor', { tag: 'KillSwitch' }, 2);
  assert.equal(k.k, 'applied');
  assert.deepEqual([...k.effects[0].except], []); //  INTERSECTION : le périmètre ne s'ÉLARGIT jamais
  for (const a of ['sup', 'lm', 'dsp', 'app-a']) assert.equal(g.killed(a), true, `après superviseur ${a}`);
  // …et il ne LÈVE pas non plus le mode avion de l'opérateur (§8.4 : racine = priorité 1)
  const r = g.submit('supervisor', { tag: 'Resume' }, 3);
  assert.equal(r.k, 'refused');
  assert.ok(r.reason.includes('priorité 1'));
  assert.equal(g.killed('app-a'), true); //           toujours armé
  assert.equal(g.submit('user', { tag: 'Resume' }, 4).k, 'applied'); // la RACINE, elle, lève
  assert.equal(g.killed('app-a'), false);
  // dans l'autre sens : un kill SUPERVISEUR épargne les privilégiés, et la racine peut
  // ensuite le DURCIR (intersection ⇒ plus personne n'est épargné) puis le lever
  const g2 = G();
  g2.submit('supervisor', { tag: 'KillSwitch' }, 1);
  assert.equal(g2.killed('sup'), false); //            exclus de SON PROPRE coupe-circuit
  g2.submit('user', { tag: 'KillSwitch' }, 2);
  for (const a of ['sup', 'lm', 'dsp', 'app-a']) assert.equal(g2.killed(a), true, `durci ${a}`);
  assert.equal(g2.submit('supervisor', { tag: 'Resume' }, 3).k, 'refused'); // la provenance a MONTÉ
  assert.equal(g2.submit('host', { tag: 'Resume' }, 4).k, 'applied');
  // un superviseur seul reste maître de SON propre coupe-circuit (rien n'a régressé)
  const g3 = G();
  g3.submit('supervisor', { tag: 'KillSwitch' }, 1);
  assert.equal(g3.submit('supervisor', { tag: 'Resume' }, 2).k, 'applied');
  assert.equal(g3.killed('app-a'), false);
});

test('govern — r2 : le journal dit CE QUI A EU LIEU — refus d\'applier journalisés `refused`, objet et VOLUMES gravés, throw d\'un collaborateur journalisé', () => {
  // r2-F2 : un refus né dans `apply` (saturation, SSOT désynchronisée) était gravé
  // « applied » et compté comme tel — le mode d'échec de r1-F3 (« audité applied, effet
  // nul ») ré-introduit dans le registre censé faire FOI.
  const gs = G();
  for (let i = 0; i < POLICY_CAP; i++) gs.submit('supervisor', { tag: 'SetRateLimit', domaine: `d${i}.com`, perSec: 1 }, i);
  gs.drainAudit(); //  on vide pour n'observer que la suite
  const sat = gs.submit('supervisor', { tag: 'SetRateLimit', domaine: 'trop.com', perSec: 1 }, 9999);
  assert.equal(sat.k, 'refused');
  const j = gs.drainAudit();
  assert.equal(j[j.length - 1].verdict, 'refused'); //  le VERDICT journalisé = celui rendu
  assert.ok(j[j.length - 1].detail.includes('saturée'));
  assert.ok(gs.counters().refused >= 1); //             …et compté comme refus
  // r2-F6 : §8.4 exige « QUI a fermé/révoqué/plafonné QUOI, quand, QUELS VOLUMES » — deux
  // ForceClose de connexions DIFFÉRENTES étaient des entrées byte-identiques
  const g = G();
  g.submit('supervisor', { tag: 'ForceClose', connId: 'c1' }, 10);
  g.submit('supervisor', { tag: 'ForceClose', connId: 'c2' }, 10);
  g.submit('supervisor', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 100, totalBytes: 500, maxConns: 1, msgRate: 5 } }, 11);
  g.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'api.x.com', mode: 'ProxyOnly' }, 12);
  const d = g.drainAudit();
  assert.notEqual(d[0].detail, d[1].detail); //         DISTINGUABLES
  assert.ok(d[0].detail.includes('c1') && d[1].detail.includes('c2'));
  assert.ok(d[2].detail.includes('bytesPerSec=100') && d[2].detail.includes('maxConns=1')); // les VOLUMES
  assert.ok(d[3].detail.includes('mode=ProxyOnly') && d[3].detail.includes('api.x.com'));
  // r2-F4 : un collaborateur injecté qui JETTE ne fait pas s'évaporer la décision — le
  // journal est une loi SANS exception (§8.4 « tout est journalisé »)
  const gj = G(REG(), { consent: { ownerOf: () => 'app-a', decide: () => { throw new Error('porte HS'); } } });
  let out;
  assert.doesNotThrow(() => { out = gj.submit('supervisor', { tag: 'Approve', reqId: 1 }, 7); });
  assert.equal(out.k, 'refused');
  const dj = gj.drainAudit();
  assert.equal(dj.length, 1);
  assert.equal(dj[0].verdict, 'refused');
  assert.ok(dj[0].detail.includes('throw'));
  assert.equal(gj.counters().refused, 1);
  // idem pour un registre qui jette (l'autre collaborateur injecté)
  const gr = G(REG({ capsOf: () => { throw new Error('registre HS'); } }));
  assert.doesNotThrow(() => gr.submit('supervisor', { tag: 'ForceQuit', appId: 'app-a' }, 8));
  assert.equal(gr.drainAudit().length, 1);
});

test('govern — r2 : la RÉSERVE racine — un superviseur compromis ne peut pas starver le geste de l\'opérateur', () => {
  // r2-F5 : le plafond r1 était un pot COMMUN — l'attaquant même que le cap visait pouvait
  // pré-saturer la table et faire REFUSER la réponse racine que §8.4 lui oppose (« ocap
  // racine, PRIORITÉ 1 »), et pour des tables qui autorisent par DÉFAUT : un refus
  // fail-OPEN. La racine dispose donc d'une réserve AU-DESSUS, bornée elle aussi.
  const g = G();
  for (let i = 0; i < POLICY_CAP; i++) g.submit('supervisor', { tag: 'SetShape', appId: 'app-a', domaine: `d${i}.com`, shape: { ceilBytesPerSec: 1, burstBytes: 1 } }, 0);
  // le superviseur est au plafond
  assert.equal(g.submit('supervisor', { tag: 'SetShape', appId: 'app-a', domaine: 'sup.com', shape: { ceilBytesPerSec: 1, burstBytes: 1 } }, 0).k, 'refused');
  // …mais l'OPÉRATEUR passe encore, et sa politique s'arme RÉELLEMENT
  assert.equal(g.submit('user', { tag: 'SetShape', appId: 'app-b', domaine: 'x.com', shape: { ceilBytesPerSec: 10, burstBytes: 10 } }, 0).k, 'applied');
  assert.equal(g.shapeAllows('app-b', 'x.com', 11, 0), false); //  le lissage MORD (≠ fail-open)
  assert.equal(g.shapeAllows('app-b', 'x.com', 10, 0), true);
  // la réserve est BORNÉE elle aussi (A12 : personne n'a de table infinie)
  for (let i = 0; i < POLICY_ROOT_RESERVE; i++) g.submit('user', { tag: 'SetShape', appId: 'app-b', domaine: `r${i}.com`, shape: { ceilBytesPerSec: 1, burstBytes: 1 } }, 0);
  assert.equal(g.submit('user', { tag: 'SetShape', appId: 'app-b', domaine: 'apres.com', shape: { ceilBytesPerSec: 1, burstBytes: 1 } }, 0).k, 'refused');
});

test('govern — r3 : une politique RACINE n\'est pas écrasable par le rang inférieur (la réserve protégeait l\'écriture, pas l\'écrit)', () => {
  // r3-F2 : la réserve r2-F5 garantissait à la racine de pouvoir ARMER — pas que son
  // armement TIENNE. `m.has(k)` autorisait l'écrasement sans regarder QUI avait posé la
  // clé : le superviseur ré-armait la politique de l'opérateur, et sur SetQuota la suite
  // ÉLARGISSAIT le budget effectif (100 → 1000). Chaque entrée porte désormais son RANG.
  const g = G();
  g.submit('user', { tag: 'SetShape', appId: 'app-b', domaine: 'x.com', shape: { ceilBytesPerSec: 10, burstBytes: 10 } }, 0);
  assert.equal(g.shapeAllows('app-b', 'x.com', 1e9, 0), false); //  le lissage racine MORD
  const r = g.submit('supervisor', { tag: 'SetShape', appId: 'app-b', domaine: 'x.com', shape: { ceilBytesPerSec: 1e9, burstBytes: 1e9 } }, 0);
  assert.equal(r.k, 'refused');
  assert.ok(r.reason.includes('autorité SUPÉRIEURE'));
  assert.equal(g.shapeAllows('app-b', 'x.com', 1e9, 0), false); //  …et il MORD toujours
  // le budget effectif ne remonte JAMAIS par une suite de soumissions
  const scelle = { bytesPerSec: 1000, totalBytes: 1000, maxConns: 4, maxConnsPerDomaine: 2, msgPerSec: 50, maxPages: 10 };
  const gq = G();
  gq.submit('user', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 100, totalBytes: 100, maxConns: 1, msgRate: 1 } }, 0);
  assert.equal(gq.effectiveBudget('app-a', scelle).bytesPerSec, 100);
  assert.equal(gq.submit('supervisor', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 1000, totalBytes: 1000, maxConns: 4, msgRate: 50 } }, 0).k, 'refused');
  assert.equal(gq.effectiveBudget('app-a', scelle).bytesPerSec, 100); //  jamais ÉLARGI
  // la même loi sur les autres tables (egress, meter, breaker, schedule, rate) + Pause
  const ge = G();
  ge.submit('user', { tag: 'SetEgress', appId: 'app-a', domaine: 'd.com', mode: 'Deny' }, 0);
  assert.equal(ge.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'd.com', mode: 'Allow' }, 0).k, 'refused');
  assert.equal(ge.egressMode('app-a', 'd.com'), 'Deny');
  const gm = G();
  gm.submit('user', { tag: 'SetMeter', domaine: 'd.com', meter: { unit: 'u', costPerUnit: 1, cap: 10 } }, 0);
  gm.meterCharge('d.com', 10); //                                       le disjoncteur de COÛT est atteint
  assert.equal(gm.meterCharge('d.com', 1), false);
  assert.equal(gm.submit('supervisor', { tag: 'SetMeter', domaine: 'd.com', meter: { unit: 'u', costPerUnit: 1, cap: 10 } }, 0).k, 'refused');
  assert.equal(gm.meterCharge('d.com', 1), false); //                    …et un ré-armement ne le ROUVRE pas
  const gb = G();
  gb.submit('user', { tag: 'SetBreaker', appId: 'app-a', domaine: 'd.com', breaker: { errWindowMs: 1000, errMax: 0, reopenAfterMs: 9_000_000 } }, 0);
  gb.breakerRecordError('app-a', 'd.com', 0);
  assert.equal(gb.breakerAllows('app-a', 'd.com', 0), false); //         disjoncteur OUVERT
  assert.equal(gb.submit('supervisor', { tag: 'SetBreaker', appId: 'app-a', domaine: 'd.com', breaker: { errWindowMs: 1000, errMax: 9, reopenAfterMs: 0 } }, 0).k, 'refused');
  assert.equal(gb.breakerAllows('app-a', 'd.com', 0), false); //         …pas refermé par ré-armement
  // dans l'autre sens, la RACINE écrase le superviseur (priorité 1), et un MÊME rang aussi
  const gr = G();
  gr.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'd.com', mode: 'Allow' }, 0);
  assert.equal(gr.submit('user', { tag: 'SetEgress', appId: 'app-a', domaine: 'd.com', mode: 'Deny' }, 0).k, 'applied');
  assert.equal(gr.egressMode('app-a', 'd.com'), 'Deny');
  assert.equal(gr.submit('host', { tag: 'SetEgress', appId: 'app-a', domaine: 'd.com', mode: 'Allow' }, 0).k, 'applied'); // user≡host
  const gs = G();
  gs.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'd.com', mode: 'Allow' }, 0);
  assert.equal(gs.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'd.com', mode: 'Deny' }, 0).k, 'applied'); // son propre armement reste sien
});

test('govern — r4 : périmètre recalculé à rang ÉGAL, journal borné en TAILLE, fenêtres MONOTONES, pauses à rang et cappées', () => {
  // r4-F2 : l'intersection r2 était INCONDITIONNELLE, y compris contre SON PROPRE périmètre —
  // un LM (ou un détenteur de display:govern) enregistré APRÈS le premier armement se
  // retrouvait TUÉ au second, alors que §8.4 l'exclut de son PROPRE KillSwitch.
  let apps = ['app-a', 'sup'];
  const dyn = REG({ isApp: (i) => apps.includes(i), allApps: () => apps });
  const g = G(dyn);
  assert.deepEqual([...g.submit('supervisor', { tag: 'KillSwitch' }, 1).effects[0].except], ['sup']);
  apps = ['app-a', 'sup', 'lm', 'dsp']; //  le LM et le gouverneur d'affichage APPARAISSENT
  const e2 = g.submit('supervisor', { tag: 'KillSwitch' }, 2);
  assert.deepEqual([...e2.effects[0].except].sort(), ['dsp', 'lm', 'sup']); // RECALCULÉ à rang égal
  for (const p of ['lm', 'dsp', 'sup']) assert.equal(g.killed(p), false, p);
  assert.equal(g.killed('app-a'), true);
  // …mais l'intersection tient TOUJOURS contre un rang SUPÉRIEUR (le cas r2, non régressé)
  const gr = G(REG());
  gr.submit('user', { tag: 'KillSwitch' }, 1);
  assert.deepEqual([...gr.submit('supervisor', { tag: 'KillSwitch' }, 2).effects[0].except], []);
  assert.equal(gr.killed('sup'), true);

  // r4-F3 : le journal était borné en COMPTE mais pas en TAILLE — `tag` était la seule
  // chaîne attaquant-contrôlée sans cap, et elle atteint le journal parce qu'on journalise
  // les REFUS (2 Mo de tag ⇒ 4 Mo par entrée × AUDIT_CAP).
  const gt = G();
  assert.equal(gt.submit('supervisor', { tag: 'X'.repeat(TAG_LEN + 1) }, 1).k, 'refused');
  // …et la RAISON RENDUE AU CALLEUR est bornée elle aussi : sans le cap au validateur, le
  // bras tombe dans le `default:` qui INTERPOLE le tag entier — le journal serait tronqué
  // mais l'appelant recevrait 2 Mo de chaîne
  const longTag = validateGovern({ tag: 'X'.repeat(2_000_000) });
  assert.ok('err' in longTag && longTag.err[0].length < 200, `reason ${longTag.err[0].length} chars`);
  assert.ok(gt.submit('supervisor', { tag: 'X'.repeat(2_000_000) }, 2).reason.length < 200);
  gt.submit('supervisor', { tag: 'X'.repeat(2_000_000) }, 2);
  gt.submit('user', { tag: 'SetEgress', appId: 'app-a', domaine: 'd'.repeat(DOMAIN_LEN), mode: 'Allow' }, 3);
  for (const e of gt.drainAudit()) {
    assert.ok(e.tag.length <= TAG_LEN + 1, `tag ${e.tag.length}`); //   +1 : l'ellipse de troncature
    assert.ok((e.detail?.length ?? 0) <= DETAIL_LEN + 1, `detail ${e.detail?.length}`);
  }

  // r4-F4 : les fenêtres FIXES roulaient sur `!==` — une horloge qui RECULE les remettait à
  // zéro, si bien que 100 appels alternant entre deux instants passaient TOUS sous un
  // perSec de 1, et qu'un disjoncteur ne s'ouvrait JAMAIS. Le header le promettait déjà
  // pour le seau à jetons ; ces deux-là ne l'avaient pas.
  const gw = G();
  gw.submit('supervisor', { tag: 'SetRateLimit', domaine: 'd.com', perSec: 1 }, 0);
  let passes = 0;
  for (let i = 0; i < 100; i++) if (gw.rateAllows('d.com', i % 2 ? 9000 : 10_000)) passes++;
  assert.equal(passes, 1); //  le recul ne recrédite RIEN
  gw.submit('supervisor', { tag: 'SetBreaker', appId: 'app-a', domaine: 'd.com', breaker: { errWindowMs: 1000, errMax: 2, reopenAfterMs: 60_000 } }, 0);
  for (let i = 0; i < 50; i++) gw.breakerRecordError('app-a', 'd.com', i % 2 ? 9000 : 10_000);
  assert.equal(gw.breakerAllows('app-a', 'd.com', 10_000), false); //  et le disjoncteur S'OUVRE
  // le temps qui AVANCE, lui, roule normalement (rien n'a régressé)
  assert.equal(gw.rateAllows('d.com', 11_000), true);

  // r4-F6 + reliquat r3-F2 : `pausedApps` était la SEULE table sans cap ET sans rang — un
  // ResumeApp superviseur levait la pause de l'opérateur, ce que mon correctif r3 avait
  // laissé ouvert en ne routant que les 7 autres tables.
  const gp = G();
  gp.submit('user', { tag: 'PauseApp', appId: 'app-a' }, 0);
  const lever = gp.submit('supervisor', { tag: 'ResumeApp', appId: 'app-a' }, 1);
  assert.equal(lever.k, 'refused');
  assert.ok(lever.reason.includes('autorité SUPÉRIEURE'));
  assert.equal(gp.paused('app-a'), true); //  la pause de l'opérateur TIENT
  assert.equal(gp.submit('user', { tag: 'ResumeApp', appId: 'app-a' }, 2).k, 'applied'); // la racine lève
  // …et la table est BORNÉE comme les autres
  const gc = G(REG({ isApp: () => true, allApps: () => [] }));
  let poses = 0;
  for (let i = 0; i < POLICY_CAP + 100; i++) if (gc.submit('supervisor', { tag: 'PauseApp', appId: `p${i}` }, 0).k === 'applied') poses++;
  assert.equal(poses, POLICY_CAP);
});

test('govern — r4 : les sous-records SetShape/SetSceneBudget re-typés CHAMP par champ ; gardes de totalité pinnées', () => {
  // r4-F8 : la garde de sous-record était testée sur le RECORD (non-objet) mais jamais sur
  // un CHAMP malformé dans un record bien formé — un `ceilBytesPerSec: NaN` armait alors un
  // seau à jetons NO-OP (shapeAllows rendait true pour 9e15 octets).
  const S = (sh) => validateGovern({ tag: 'SetShape', appId: 'a', domaine: 'd', shape: sh });
  for (const bad of [NaN, Infinity, -1, '1000', null, undefined]) {
    assert.ok('err' in S({ ceilBytesPerSec: bad, burstBytes: 1000 }), `ceil=${lbl(bad)}`);
    assert.ok('err' in S({ ceilBytesPerSec: 1000, burstBytes: bad }), `burst=${lbl(bad)}`);
  }
  assert.ok('ok' in S({ ceilBytesPerSec: 0, burstBytes: 0 })); //  0 LÉGAL (tout étrangler)
  const SB = (sc) => validateGovern({ tag: 'SetSceneBudget', appId: 'a', scene: sc });
  for (const bad of [-1, 1.5, NaN, '5', null]) {
    assert.ok('err' in SB({ maxDrawOps: bad, maxInstances: 5 }), `draw=${lbl(bad)}`);
    assert.ok('err' in SB({ maxDrawOps: 5, maxInstances: bad }), `inst=${lbl(bad)}`);
  }
  // balayage : les charges des bras PRÉSENTATION sont validées elles aussi — un bras
  // forwardé au plan d'affichage ne doit pas emporter une valeur que le catalogue refuse
  for (const bad of [NaN, Infinity, -1, '60', null, {}]) {
    assert.ok('err' in validateGovern({ tag: 'SetTickQuota', appId: 'a', maxTps: bad }), `maxTps=${lbl(bad)}`);
  }
  assert.ok('ok' in validateGovern({ tag: 'SetTickQuota', appId: 'a', maxTps: 0 }));
  for (const bad of [-1, 1.5, NaN, Infinity, '7', {}, []]) {
    assert.ok('err' in validateGovern({ tag: 'Relaunch', appId: 'a', snap: bad }), `snap=${lbl(bad)}`);
  }
  assert.ok('ok' in validateGovern({ tag: 'Relaunch', appId: 'a', snap: 0 })); //  clé 0 LÉGALE
  // …et le refus vaut jusqu'au bout de la chaîne (jamais un forward d'action malformée)
  const gf = G();
  assert.equal(gf.submit('user', { tag: 'SetTickQuota', appId: 'app-a', maxTps: NaN }, 0).k, 'refused');
  assert.equal(gf.counters().forwarded, 0);

  // balayage : le seau à jetons sous une horloge qui RECULE ne se vide pas non plus — le
  // recul est INERTE (ni recharge ni ponction), sinon une horloge rembobinée punirait une
  // app innocente au lieu de la privilégier
  const gs = G();
  gs.submit('user', { tag: 'SetShape', appId: 'app-a', domaine: 'd.com', shape: { ceilBytesPerSec: 1000, burstBytes: 1000 } }, 10_000);
  assert.equal(gs.shapeAllows('app-a', 'd.com', 500, 10_000), true);
  assert.equal(gs.shapeAllows('app-a', 'd.com', 1, 0), true); //   recul : le seau garde ses 500
  assert.equal(gs.shapeAllows('app-a', 'd.com', 499, 10_000), true); // …intacts au retour
  assert.equal(gs.shapeAllows('app-a', 'd.com', 1, 10_000), false); // et vidés, ils le restent

  // gardes de TOTALITÉ : un disjoncteur NON armé, un opts null, un registre partiel
  const g = G();
  assert.doesNotThrow(() => g.breakerRecordError('jamais-armee', 'nulle-part', 0));
  assert.doesNotThrow(() => g.breakerAllows('jamais-armee', 'nulle-part', 0));
  assert.ok('ok' in makeGovernor(REG(), null));
  assert.ok('ok' in makeGovernor(REG(), undefined));
});

test('govern — r5 : Approve/DenyReq est GARDÉ (la porte dérobée du LM), routé, et audité selon ce que la porte a VRAIMENT fait', () => {
  // r5-F1 (MAJEUR) : un reqId ne nomme aucune app — exactement comme ForceClose(connId)
  // avant r1 — mais une demande de consentement APPARTIENT à un grant, et un grant à une
  // app. Non résolu, ce bras donnait au superviseur, par une porte dérobée, l'effet que
  // trois autres bras lui refusaient : refuser au LM un domaine, ou lui en accorder un.
  const routeur = { ownerOf: (id) => (id === 1 ? 'lm' : id === 2 ? 'app-a' : null), decide: () => true };
  const g = G(REG(), { consent: routeur });
  assert.equal(g.submit('supervisor', { tag: 'SetEgress', appId: 'lm', domaine: 'd', mode: 'Deny' }, 1).k, 'refused');
  const viaConsentement = g.submit('supervisor', { tag: 'DenyReq', reqId: 1 }, 2); //  MÊME effet visé
  assert.equal(viaConsentement.k, 'refused');
  assert.ok(viaConsentement.reason.includes('anti-boucle de privilège'));
  assert.equal(g.submit('supervisor', { tag: 'Approve', reqId: 1 }, 3).k, 'refused'); //  symétrique
  assert.equal(g.submit('supervisor', { tag: 'Approve', reqId: 2 }, 4).k, 'applied'); //  app ordinaire : OK
  // …et l'audit nomme enfin la CIBLE (elle était `null` tant que le bras n'était pas résolu)
  const d = g.drainAudit();
  assert.equal(d.find((e) => e.tag === 'DenyReq').target, 'lm');
  // un reqId que le routeur ne résout pas est REFUSÉ (on ne réfute pas le privilège d'un inconnu)
  assert.equal(g.submit('supervisor', { tag: 'Approve', reqId: 999 }, 5).k, 'refused');
  assert.equal(g.submit('user', { tag: 'Approve', reqId: 999 }, 6).k, 'refused'); //  vrai de TOUT émetteur

  // r5-F3 : une décision que la porte IGNORE (reqId inconnu/déjà tranché) était auditée
  // « applied » — « audité applied, effet nul », la classe r1-F3, au seul endroit où le
  // module ne pouvait pas observer le verdict de son collaborateur. Le routeur le rend.
  const sourd = { ownerOf: () => 'app-a', decide: () => false };
  const gs = G(REG(), { consent: sourd });
  const ig = gs.submit('user', { tag: 'Approve', reqId: 1 }, 1);
  assert.equal(ig.k, 'refused');
  assert.ok(ig.reason.includes('IGNORÉE'));
  assert.equal(gs.drainAudit()[0].verdict, 'refused');
  assert.equal(gs.counters().applied, 0);
  // le constructeur exige les DEUX méthodes du routeur (jamais un throw différé)
  for (const bad of [{}, { decide: () => true }, { ownerOf: () => 'a' }, { ownerOf: 1, decide: 2 }]) {
    assert.ok('err' in makeGovernor(REG(), { consent: bad }), lbl(bad));
  }
  // sans routeur : la décision n'est pas ROUTABLE (jamais un effet en l'air)
  assert.equal(G().submit('user', { tag: 'Approve', reqId: 1 }, 0).k, 'refused');
});

test('govern — r5 : paire Pause/Resume VRAIMENT réversible, périmètre de kill vivant, perSec entier, peeks sans débit', () => {
  // r5-F4 : `pausedApps` est la seule table qui SUPPRIME — l'oubli d'effacer le RANG laissait
  // un FANTÔME barrant toute pause de rang inférieur après une paire pourtant « réversible »
  // (§8.4), et faisait croître `armedRank` sans borne.
  const g = G();
  g.submit('user', { tag: 'PauseApp', appId: 'app-a' }, 1);
  g.submit('user', { tag: 'ResumeApp', appId: 'app-a' }, 2);
  assert.equal(g.paused('app-a'), false);
  assert.equal(g.submit('supervisor', { tag: 'PauseApp', appId: 'app-a' }, 3).k, 'applied'); // plus de fantôme
  assert.equal(g.paused('app-a'), true);
  assert.equal(g.submit('supervisor', { tag: 'ResumeApp', appId: 'app-a' }, 4).k, 'applied'); // son propre armement

  // r5-F5 : le périmètre d'un coupe-circuit SUPERVISEUR-émis est réévalué À LA QUESTION —
  // figé à l'armement, il déclarait « tué » un LM enregistré APRÈS (r4 n'avait corrigé que
  // le cas du SECOND armement, alors que §8.4 ne pose aucune condition d'ordre).
  let apps = ['app-a', 'sup'];
  const gk = G(REG({ isApp: (i) => apps.includes(i), allApps: () => apps }));
  gk.submit('supervisor', { tag: 'KillSwitch' }, 1);
  apps = ['app-a', 'sup', 'lm', 'dsp'];
  assert.equal(gk.killed('lm'), false); //   le LM apparaît APRÈS : hors périmètre quand même
  assert.equal(gk.killed('dsp'), false);
  assert.equal(gk.killed('app-a'), true);
  // un coupe-circuit RACINE, lui, garde son périmètre littéral (la racine gouverne tout)
  const gr = G(REG({ isApp: (i) => apps.includes(i), allApps: () => apps }));
  gr.submit('user', { tag: 'KillSwitch' }, 1);
  for (const a of ['lm', 'sup', 'dsp', 'app-a']) assert.equal(gr.killed(a), true, a);

  // r5-F7 : `perSec` fractionnaire était arrondi au SUPÉRIEUR par le compteur entier —
  // 0,1 laissait passer 1 requête/s, DIX fois la limite déclarée, et audité « applied »
  for (const bad of [0.1, 0.5, 2.5, NaN, -1]) {
    assert.ok('err' in validateGovern({ tag: 'SetRateLimit', domaine: 'd', perSec: bad }), lbl(bad));
  }
  assert.ok('ok' in validateGovern({ tag: 'SetRateLimit', domaine: 'd', perSec: 0 }));

  // r5-F6 : PEEKS sans débit — la doctrine two-phase de N12 étendue aux TROIS étages que
  // N14 ajoute au même transit. Sans eux, un transit refusé par l'un avait déjà BRÛLÉ les
  // autres : le compteur de coût facturait des octets jamais partis.
  const gp = G();
  gp.submit('user', { tag: 'SetShape', appId: 'app-a', domaine: 'd', shape: { ceilBytesPerSec: 0, burstBytes: 100 } }, 0);
  gp.submit('user', { tag: 'SetRateLimit', domaine: 'd', perSec: 1 }, 0);
  gp.submit('user', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'req', costPerUnit: 10, cap: 20 } }, 0);
  // le PEEK dit non pour 200 octets — et n'a RIEN débité nulle part
  assert.equal(gp.wouldShape('app-a', 'd', 200, 1000), false);
  assert.equal(gp.wouldRate('d', 1000), true);
  assert.equal(gp.wouldMeter('d', 1), true);
  assert.deepEqual(gp.meterState('d'), { unit: 'req', spent: 0, cap: 20 }); // AUCUNE facturation
  // le peek COÏNCIDE avec le commit (sinon la garde two-phase mentirait)
  assert.equal(gp.wouldShape('app-a', 'd', 100, 1000), true);
  assert.equal(gp.shapeAllows('app-a', 'd', 100, 1000), true);
  assert.equal(gp.wouldShape('app-a', 'd', 1, 1000), false);
  assert.equal(gp.shapeAllows('app-a', 'd', 1, 1000), false);
  for (const bad of [null, 42, {}]) { assert.equal(gp.wouldShape(bad, bad, bad, bad), false); assert.equal(gp.wouldRate(bad, bad), false); assert.equal(gp.wouldMeter(bad, bad), false); }

  // r5-F10 : le périmètre n'est gravé QUE là où il a un sens — `Resume` n'en porte pas
  const ga = G();
  ga.submit('supervisor', { tag: 'Resume' }, 1);
  assert.equal(ga.drainAudit()[0].detail.includes('périmètre exclu'), false);
  ga.submit('supervisor', { tag: 'KillSwitch' }, 2);
  assert.ok(ga.drainAudit()[0].detail.includes('périmètre exclu')); // …mais KillSwitch, si
});

test('govern — r6 : exemption sur privilège PROUVÉ et purement LIVE, cible résolue UNE fois et bornée, killed() total', () => {
  // r6-F2 (MAJEUR) : `isPrivileged` biaise hors-contrat vers TRUE — fail-CLOSED pour la
  // garde (refuser) mais fail-OPEN pour le PÉRIMÈTRE (exempter) : un appId que le registre
  // ne sait pas classer était rendu « non tué » sous un coupe-circuit GLOBAL, en
  // contradiction avec l'effet killAll{except} que l'hôte avait déjà exécuté.
  const flou = REG({ isApp: (i) => ['sup', 'app-a'].includes(i), isLayoutManager: (i) => ((i === 'sup' || i === 'app-a') ? false : undefined), capsOf: (i) => (i === 'sup' ? ['net:govern'] : i === 'app-a' ? [] : undefined), allApps: () => ['sup', 'app-a'] });
  const gf = G(flou);
  gf.submit('supervisor', { tag: 'KillSwitch' }, 1);
  assert.equal(gf.killed('fantome'), true); //   inclassable ⇒ TUÉ (le doute ne dispense pas)
  assert.equal(gf.killed('app-a'), true);
  assert.equal(gf.killed('sup'), false); //      privilège PROUVÉ ⇒ exempté

  // r6-F3 : l'exemption est purement LIVE — l'union avec la liste d'armement la rendait
  // ADD-ONLY, si bien qu'une app AYANT PERDU son privilège la gardait pour toujours.
  let caps = ['display:govern'];
  const gl = G(REG({ capsOf: (i) => (i === 'dsp' ? caps : i === 'sup' ? ['net:govern'] : []) }));
  gl.submit('supervisor', { tag: 'KillSwitch' }, 1);
  assert.equal(gl.killed('dsp'), false); //      privilégié à l'armement
  caps = ['net:fetch']; //                       l'opérateur RÉVOQUE la capacité
  assert.equal(gl.killed('dsp'), true); //       …et il retombe sous le coupe-circuit
  caps = ['display:govern'];
  assert.equal(gl.killed('dsp'), false); //      réversible dans les deux sens

  // r6-F7 : `killed()` interroge un collaborateur — au POINT D'APPLICATION, consulté à
  // chaque transit. Un throw y abortait la vérification de l'hôte (ou, avalé, laissait
  // passer le transit que le coupe-circuit existe pour arrêter).
  // (armé par le SUPERVISEUR : c'est la seule branche qui interroge le registre à la
  // question — un kill RACINE lit la liste figée et ne touche aucun collaborateur)
  // Le registre doit ARMER normalement puis casser : un registre qui jette DÈS le submit
  // fait échouer la soumission (fail-closed, r2-F4) et n'arme rien — ce n'est donc pas ce
  // chemin-là qui exerce la garde de `killed()`.
  let casse = false;
  const gt = G(REG({ isLayoutManager: (i) => { if (casse) throw new Error('registre HS'); return i === 'lm'; } }));
  gt.submit('supervisor', { tag: 'KillSwitch' }, 1);
  assert.equal(gt.killed('app-a'), true);
  casse = true; //                               le registre tombe APRÈS l'armement
  assert.doesNotThrow(() => gt.killed('app-a'));
  assert.equal(gt.killed('app-a'), true); //     sous le doute : TUÉ (jamais un throw au point d'application)
  assert.equal(gt.killed('sup'), true); //       …y compris pour un privilégié devenu inclassable
  let casse2 = false;
  const gt2 = G(REG({ capsOf: (i) => { if (casse2) throw new Error('HS'); return i === 'sup' ? ['net:govern'] : []; } }));
  gt2.submit('supervisor', { tag: 'KillSwitch' }, 1);
  casse2 = true;
  assert.doesNotThrow(() => gt2.killed('app-a'));
  assert.equal(gt2.killed('app-a'), true);

  // r6-F5 : la réponse d'un collaborateur atterrit au JOURNAL — non bornée, elle rendait
  // la ligne d'audit illimitée malgré les caps r4 sur tag/detail.
  const glong = G(REG({ appOfConn: () => 'X'.repeat(200_000) }));
  glong.submit('supervisor', { tag: 'ForceClose', connId: 'c1' }, 1);
  const dl = glong.drainAudit()[0];
  assert.ok((dl.target?.length ?? 0) <= APP_ID_LEN, `target ${dl.target?.length}`);

  // r6-F6 : la cible était RÉSOLUE DEUX FOIS — la garde jugeait la première réponse, le
  // journal imputait l'action à la seconde (un ForceClose autorisé sur une app ordinaire
  // s'inscrivait « appliqué contre le LM »). Une seule résolution, partagée.
  let appels = 0;
  const gd = G(REG({ appOfConn: () => { appels++; return appels === 1 ? 'app-a' : 'lm'; } }));
  const od = gd.submit('supervisor', { tag: 'ForceClose', connId: 'c1' }, 1);
  assert.equal(appels, 1);
  assert.equal(od.k, 'applied');
  assert.equal(gd.drainAudit()[0].target, 'app-a'); //  CELUI qui a été jugé

  // r6-F8 : deux fautes DISTINCTES ne se confondent plus — « ce reqId ne nomme rien » vs
  // « ce déploiement n'a injecté aucun routeur »
  const gn = G();
  const rn = gn.submit('user', { tag: 'Approve', reqId: 3 }, 1);
  assert.ok(rn.reason.includes('aucun routeur'));
  const gr = G(REG(), { consent: { ownerOf: () => null, decide: () => true } });
  assert.ok(gr.submit('user', { tag: 'Approve', reqId: 3 }, 1).reason.includes('sans propriétaire résolu'));
});

test('govern — r7 : le PÉRIMÈTRE remis à l\'hôte et la RÉPONSE au point d\'application disent la MÊME chose ; RevokeCap pose sa borne ; les peeks épinglés à leurs frontières', () => {
  // r7-F1 (MAJEUR) : r6 n'avait corrigé qu'UN des deux sites — la contradiction avait donc
  // changé de SENS, pas disparu. Le périmètre remis à l'hôte se calculait avec
  // `isPrivileged` (doute ⇒ EXEMPTÉ, fail-OPEN) pendant que `killed()` répondait avec
  // `provablyPrivileged` (doute ⇒ TUÉ). Un registre dont `isLayoutManager` est un lookup
  // Map — donc `undefined` hors LM, la réponse hors-contrat que les deux prédicats
  // modélisent — faisait EXEMPTER toutes les apps du coupe-circuit, fd compris.
  const LM = new Map([['lm', true]]);
  const CAPS = new Map([['sup', ['net:govern']], ['app-a', ['net:fetch']], ['app-b', ['net:fetch']], ['lm', []]]);
  const flou = REG({ isApp: (i) => CAPS.has(i), isLayoutManager: (i) => LM.get(i), capsOf: (i) => CAPS.get(i) ?? [], allApps: () => ['sup', 'app-a', 'app-b', 'lm'] });
  const g = G(flou);
  const eff = g.submit('supervisor', { tag: 'KillSwitch' }, 1).effects[0];
  // PROPRIÉTÉ : pour CHAQUE app connue, l'appartenance au périmètre remis à l'hôte et la
  // réponse au point d'application COÏNCIDENT. C'est la même décision, prise deux fois.
  for (const a of ['sup', 'app-a', 'app-b', 'lm']) {
    assert.equal(eff.except.includes(a), !g.killed(a), `${a} : périmètre ${eff.except.includes(a)} vs killed ${g.killed(a)}`);
  }
  assert.deepEqual([...eff.except].sort(), ['lm', 'sup']); //  SEULS les privilégiés PROUVÉS
  assert.equal(g.killed('app-a'), true);
  assert.equal(g.killed('app-b'), true);
  // la coïncidence vaut aussi sur un registre EN CONTRAT (rien n'a régressé)
  const gc = G();
  const ec = gc.submit('supervisor', { tag: 'KillSwitch' }, 1).effects[0];
  for (const a of ['sup', 'lm', 'dsp', 'app-a', 'app-b']) assert.equal(ec.except.includes(a), !gc.killed(a), a);

  // r7-F2 : §8.4 — « une révocation RevokeCap … journalise la borne CapRevoked dans le
  // gouverné », EXACTEMENT comme Pause/Resume. Sans elle, un re-fold du [msg] recréerait la
  // membrane au scope du manifeste NON révoqué et un Cmd post-révocation réussirait.
  const gv = G();
  const rv = gv.submit('user', { tag: 'RevokeCap', appId: 'app-a', capRef: 'net:fetch' }, 1);
  assert.deepEqual(rv.effects, [
    { k: 'journalBound', appId: 'app-a', bound: 'CapRevoked' },
    { k: 'revokeCap', appId: 'app-a', capRef: 'net:fetch' },
  ]);
  assert.equal(rv.effects[0].k, 'journalBound'); //  la BORNE d'abord, comme pour Pause

  // r7-F3 : les peeks sont POSTÉRIEURS au balayage des 61 gardes — leurs frontières de
  // décision n'étaient épinglées nulle part. `peek ≡ commit` est la propriété ENTIÈRE de
  // ces trois fonctions : on l'épingle là où elle peut ROMPRE.
  const gp = G();
  gp.submit('user', { tag: 'SetShape', appId: 'app-a', domaine: 'd', shape: { ceilBytesPerSec: 1000, burstBytes: 1000 } }, 10_000);
  gp.submit('user', { tag: 'SetRateLimit', domaine: 'd', perSec: 2 }, 10_000);
  gp.submit('user', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'u', costPerUnit: 10, cap: 20 } }, 10_000);
  const coincide = (etiq, peek, commit) => assert.equal(peek, commit, `${etiq} : peek=${peek} commit=${commit}`);
  // (a) horloge qui RECULE — le peek doit voir le seau INCHANGÉ, comme le commit
  coincide('shape recul', gp.wouldShape('app-a', 'd', 1000, 0), gp.shapeAllows('app-a', 'd', 1000, 0));
  // (b) domaine NON armé — le défaut « rien d'armé ⇒ vrai » des deux côtés
  coincide('shape absent', gp.wouldShape('app-a', 'zzz', 1, 10_000), gp.shapeAllows('app-a', 'zzz', 1, 10_000));
  coincide('rate absent', gp.wouldRate('zzz', 10_000), gp.rateAllows('zzz', 10_000));
  coincide('meter absent', gp.wouldMeter('zzz', 1), gp.meterCharge('zzz', 1));
  // (c) fenêtre TOURNÉE sur un compteur saturé
  gp.rateAllows('d', 11_000); gp.rateAllows('d', 11_000); //  saturé dans SA fenêtre
  coincide('rate saturé', gp.wouldRate('d', 11_000), gp.rateAllows('d', 11_000));
  coincide('rate tournée', gp.wouldRate('d', 12_000), gp.rateAllows('d', 12_000));
  // (d) meter à la frontière EXACTE du cap, puis AU-DESSUS
  const gm = G();
  gm.submit('user', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'u', costPerUnit: 10, cap: 20 } }, 0);
  coincide('meter next<cap', gm.wouldMeter('d', 1), gm.meterCharge('d', 1)); //   10 ≤ 20
  coincide('meter next=cap', gm.wouldMeter('d', 1), gm.meterCharge('d', 1)); //   20 = 20 PILE
  assert.equal(gm.wouldMeter('d', 1), false); //                                  au-dessus : NON
  assert.equal(gm.meterCharge('d', 1), false);
  assert.deepEqual(gm.meterState('d'), { unit: 'u', spent: 20, cap: 20 }); //     le peek n'a rien débité
  // (e) le peek ne DÉBITE jamais — mille peeks laissent l'état intact
  const gz = G();
  gz.submit('user', { tag: 'SetShape', appId: 'app-a', domaine: 'd', shape: { ceilBytesPerSec: 0, burstBytes: 100 } }, 0);
  gz.submit('user', { tag: 'SetRateLimit', domaine: 'd', perSec: 1 }, 0);
  gz.submit('user', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'u', costPerUnit: 1, cap: 5 } }, 0);
  for (let i = 0; i < 1000; i++) { gz.wouldShape('app-a', 'd', 50, 0); gz.wouldRate('d', 0); gz.wouldMeter('d', 1); }
  assert.equal(gz.shapeAllows('app-a', 'd', 100, 0), true); //  le seau est encore PLEIN
  assert.equal(gz.rateAllows('d', 0), true); //                 la fenêtre est encore VIERGE
  assert.deepEqual(gz.meterState('d'), { unit: 'u', spent: 0, cap: 5 });
});

test('govern — r8 : le journal grave le périmètre APPLIQUÉ (pas le demandé) ; la garde publique refuse un routeur malformé au lieu de jeter', () => {
  // r8-F1 : sur le chemin d'INTERSECTION (un superviseur ré-armant par-dessus un
  // coupe-circuit RACINE) le périmètre retenu est VIDE — journaliser la DEMANDE faisait
  // lire à un auditeur que le LM, le superviseur et le gouverneur d'affichage avaient
  // survécu au mode avion, alors que `killed()` dit le contraire. C'est la classe r2-F2
  // (« le verdict journalisé est CELUI QUI A EU LIEU ») sur le chemin même que la règle
  // anti-boucle existe pour attraper.
  const g = G();
  g.submit('user', { tag: 'KillSwitch' }, 1);
  const e = g.submit('supervisor', { tag: 'KillSwitch' }, 2);
  assert.deepEqual([...e.effects[0].except], []); //          rien n'est épargné
  const j = g.drainAudit();
  const ligne = j[j.length - 1];
  assert.ok(ligne.detail.includes('AUCUN'), ligne.detail); // …et le journal le DIT
  assert.equal(ligne.detail.includes('lm'), false);
  for (const a of ['lm', 'sup', 'dsp']) assert.equal(g.killed(a), true, a); // cohérent avec l'état
  // un kill superviseur SEUL grave, lui, le périmètre réel (non vide)
  const g2 = G();
  g2.submit('supervisor', { tag: 'KillSwitch' }, 1);
  assert.ok(g2.drainAudit()[0].detail.includes('dsp,lm,sup'));
  // PROPRIÉTÉ : ce qui est GRAVÉ est toujours ce que l'EFFET portait
  for (const suite of [['user', 'supervisor'], ['supervisor', 'supervisor'], ['supervisor', 'user']]) {
    const gp = G();
    let dernier = null;
    for (const [i, em] of suite.entries()) dernier = gp.submit(em, { tag: 'KillSwitch' }, i + 1);
    const lignes = gp.drainAudit().filter((l) => l.tag === 'KillSwitch');
    const grave = lignes[lignes.length - 1].detail;
    const reel = [...dernier.effects[0].except];
    assert.equal(grave.includes('AUCUN'), reel.length === 0, suite.join('→') + ' gravé=' + grave);
    for (const a of reel) assert.ok(grave.includes(a), suite.join('→') + ' : ' + a + ' absent du journal');
  }

  // r8-F2 : la garde PUBLIQUE accepte le même collaborateur que le constructeur — elle doit
  // le vérifier pareil (r1-F2 : « jamais un throw différé »). Le correctif n'avait été posé
  // que sur UN des deux points d'entrée publics.
  for (const bad of [{}, { decide: () => true }, { ownerOf: 'x', decide: () => true }, { ownerOf: () => 'a' }]) {
    let v;
    assert.doesNotThrow(() => { v = roleGuard('supervisor', { tag: 'Approve', reqId: 1 }, REG(), bad); }, lbl(bad));
    assert.equal(v.k, 'refuse', lbl(bad));
    assert.ok(v.reason.includes('routeur'), lbl(bad));
  }
  // un routeur VALIDE (ou absent) reste accepté
  assert.equal(roleGuard('user', { tag: 'Approve', reqId: 1 }, REG(), { ownerOf: () => 'app-a', decide: () => true }).k, 'allow');
  assert.equal(roleGuard('user', { tag: 'PauseApp', appId: 'app-a' }, REG()).k, 'allow');
  assert.equal(roleGuard('user', { tag: 'PauseApp', appId: 'app-a' }, REG(), null).k, 'allow');
});

test('govern — le catalogue clos est EXHAUSTIF : chaque bras du type est validé, et validé bras-par-bras (aucun oublié en silence)', () => {
  // Oracle d'EXHAUSTIVITÉ : la liste des tags acceptés par validateGovern DOIT être
  // exactement celle du catalogue §8.4 — 25 bras. Sans cet ancrage, un bras retiré du
  // `switch` deviendrait « hors catalogue » sans qu'aucun test ne bronche.
  const CATALOGUE = [
    'ForceClose', 'RevokeCap', 'PauseApp', 'ResumeApp', 'KillSwitch', 'Resume',
    'SetQuota', 'SetRateLimit', 'SetEgress', 'SetShape', 'SetBreaker', 'SetSchedule',
    'Approve', 'DenyReq', 'SetMeter',
    'ForceRaise', 'ForceFocus', 'ForceMinimize', 'ForceHide', 'ForceQuit',
    'Relaunch', 'Snapshot', 'SetSceneBudget', 'SetTickQuota', 'SetKeepAlive',
  ];
  assert.equal(CATALOGUE.length, 25);
  assert.equal(new Set(CATALOGUE).size, 25); //  aucun doublon dans l'oracle lui-même
  const charge = {
    ForceClose: { connId: 'c1' }, RevokeCap: { appId: 'app-a', capRef: 'r' },
    SetQuota: { appId: 'app-a', quota: { bytesPerSec: 1, totalBytes: 1, maxConns: 1, msgRate: 1 } },
    SetRateLimit: { domaine: 'd' }, SetEgress: { appId: 'app-a', domaine: 'd', mode: 'Allow' },
    SetShape: { appId: 'app-a', domaine: 'd', shape: { ceilBytesPerSec: 1, burstBytes: 1 } },
    SetBreaker: { appId: 'app-a', domaine: 'd', breaker: { errWindowMs: 1, errMax: 1, reopenAfterMs: 1 } },
    SetSchedule: { appId: 'app-a', domaine: 'd', schedule: { tag: 'Always' } },
    Approve: { reqId: 1 }, DenyReq: { reqId: 1 },
    SetMeter: { domaine: 'd', meter: { unit: 'u', costPerUnit: 1, cap: 1 } },
    Relaunch: { appId: 'app-a', snap: null },
    SetSceneBudget: { appId: 'app-a', scene: { maxDrawOps: 1, maxInstances: 1 } },
    SetTickQuota: { appId: 'app-a', maxTps: 1 }, SetKeepAlive: { appId: 'app-a', keepAlive: 'Allow' },
  };
  for (const tag of CATALOGUE) {
    const r = validateGovern({ tag, perSec: 1, ...(charge[tag] ?? { appId: 'app-a' }) });
    assert.ok('ok' in r, `${tag} doit être DANS le catalogue : ${JSON.stringify(r.err ?? '')}`);
    assert.equal(r.ok.tag, tag);
  }
  // et rien d'autre n'y entre
  for (const hors of ['ForceReboot', 'SetAnything', 'Govern', 'forceClose', 'KILLSWITCH']) {
    assert.ok('err' in validateGovern({ tag: hors, appId: 'app-a' }), hors);
  }
});

test('govern — le déclencheur de politique passe par LA porte de telemetry (pas une 2e table) ; constructeur gardé ; totalité', () => {
  const g = G();
  // §8.3/§8.5 : un déclencheur CLASSÉ ne lit qu'un compte ou un ratio de budget
  assert.equal(g.triggerFieldOk('budgetUse.bytesPct'), true);
  assert.equal(g.triggerFieldOk('dataQuality.decodeErrors'), true);
  assert.equal(g.triggerFieldOk('bytesIn'), true);
  // r16 : `openedAtMs` avec eux — §8.3 énumère DEUX termes (« un COMPTE ou un RATIO-de-budget
  // server-reproductible ») et une ESTAMPILLE n'est ni l'un ni l'autre. Ce chemin n'était
  // épinglé dans AUCUN des deux sens ici, si bien que la porte disait OUI à la lecture brute
  // de l'horloge hôte tout en disant NON à sa dérivée `stalenessBars`.
  for (const m of ['byteRate', 'msgRate', 'queueDepth', 'stalenessBars', 'openedAtMs']) assert.equal(g.triggerFieldOk(m), false, m);
  assert.equal(g.triggerFieldRecord('openedAtMs'), 'conn'); //  refusé à l'oracle, mais bien PORTÉ (présentation)
  for (const bad of ['inventé', 'toString', '', null, 42, {}]) assert.equal(g.triggerFieldOk(bad), false, String(bad));
  // constructeur : registre incomplet refusé D'EMBLÉE (jamais un throw différé — N12-r2)
  for (const bad of [null, undefined, 42, {}, { isApp: () => true }, { ...REG(), capsOf: undefined }]) {
    assert.ok('err' in makeGovernor(bad), String(bad));
  }
  assert.ok('ok' in makeGovernor(REG()));
  assert.ok('ok' in makeGovernor(REG(), {}));
  assert.ok('ok' in makeGovernor(REG(), { consent: null }));
  // totalité : aucune entrée plate ne fait jeter submit ni les interrogations
  for (const bad of [null, undefined, 42, 'x', [], {}, { tag: null }, Object.create(null)]) {
    assert.doesNotThrow(() => g.submit('supervisor', bad, 0), lbl(bad));
    assert.doesNotThrow(() => g.submit(bad, { tag: 'KillSwitch' }, 0), lbl(bad));
  }
  for (const bad of [null, 42, {}, []]) {
    assert.doesNotThrow(() => g.egressMode(bad, bad));
    assert.doesNotThrow(() => g.shapeAllows(bad, bad, bad, bad));
    assert.doesNotThrow(() => g.rateAllows(bad, bad));
    assert.doesNotThrow(() => g.breakerAllows(bad, bad, bad));
    assert.doesNotThrow(() => g.meterCharge(bad, bad));
    assert.doesNotThrow(() => g.killed(bad));
    assert.doesNotThrow(() => g.paused(bad));
    assert.doesNotThrow(() => g.effectiveBudget(bad, { bytesPerSec: 1, totalBytes: 1, maxConns: 1, maxConnsPerDomaine: 1, msgPerSec: 1, maxPages: 1 }));
  }
  // DÉTERMINISME I7 : deux gouverneurs nourris de la même suite rendent le même audit
  const suite = [['supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'd', mode: 'Allow' }, 1], ['supervisor', { tag: 'ForceQuit', appId: 'sup' }, 2], ['user', { tag: 'KillSwitch' }, 3]];
  const a = G(), b = G();
  for (const [e, act, t] of suite) { a.submit(e, act, t); b.submit(e, act, t); }
  assert.deepEqual(a.drainAudit(), b.drainAudit());
  assert.deepEqual(a.counters(), b.counters());
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. Propriétés PERMANENTES — la classe de défaut « corrigé sur UN des deux sites »
// ════════════════════════════════════════════════════════════════════════════════════════

test('govern — PROPRIÉTÉ : les deux moitiés de chaque décision jumelée coïncident (peek≡commit, périmètre≡killed) sur un balayage aléatoire déterministe', () => {
  // SEPT des correctifs de cette étape ont été posés sur UN des deux sites qui en avaient
  // besoin (killed sans le périmètre, garde sans la publique, journal sans l'effet…), et
  // chaque fois le round suivant l'a démonté. Un test ponctuel par correctif ne ferme pas
  // la CLASSE : ces deux propriétés la ferment, parce qu'elles échouent quel que soit le
  // site oublié. PRNG déterministe (I7) — jamais Math.random.
  let graine = 0x2545f491;
  const rnd = (n) => { graine = (graine * 1103515245 + 12345) & 0x7fffffff; return graine % n; };

  // (a) peek ≡ commit : le peek ne doit JAMAIS différer du commit qui le suit — ni dans un
  // sens (le compteur de coût facturerait un transit refusé) ni dans l'autre (un peek
  // permissif rouvrirait la déchirure que la loi two-phase ferme).
  for (let essai = 0; essai < 400; essai++) {
    const g = G();
    const t0 = rnd(3) * 1000;
    g.submit('user', { tag: 'SetShape', appId: 'app-a', domaine: 'd', shape: { ceilBytesPerSec: rnd(500), burstBytes: rnd(500) } }, t0);
    g.submit('user', { tag: 'SetRateLimit', domaine: 'd', perSec: rnd(4) }, t0);
    g.submit('user', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'u', costPerUnit: rnd(5), cap: rnd(50) } }, t0);
    for (let pas = 0; pas < 8; pas++) {
      const t = [0, 500, 1000, 1500, 2000, 999_999][rnd(6)]; //  dont des RECULS
      const n = rnd(400);
      assert.equal(g.wouldShape('app-a', 'd', n, t), g.shapeAllows('app-a', 'd', n, t), `shape essai=${essai} pas=${pas} t=${t} n=${n}`);
      assert.equal(g.wouldRate('d', t), g.rateAllows('d', t), `rate essai=${essai} pas=${pas} t=${t}`);
      const u = rnd(10);
      assert.equal(g.wouldMeter('d', u), g.meterCharge('d', u), `meter essai=${essai} pas=${pas} u=${u}`);
    }
  }

  // (b) périmètre ≡ killed : ce que l'HÔTE reçoit et ce que le POINT D'APPLICATION répond
  // sont la même décision — y compris sur des registres HORS CONTRAT, où les deux
  // prédicats à polarité opposée pourraient diverger.
  const horsContrat = [
    () => undefined, () => null, () => 'peut-être', () => 0, () => ({}), () => true, () => false,
  ];
  for (let essai = 0; essai < 200; essai++) {
    const apps = ['sup', 'lm', 'dsp', 'app-a', 'app-b'];
    const lmRep = horsContrat[rnd(horsContrat.length)];
    const capsRep = [() => ['net:govern'], () => ['display:govern'], () => [], () => undefined, () => 'net:fetch'][rnd(5)];
    const reg = REG({
      isApp: () => true,
      isLayoutManager: (i) => (i === 'lm' ? true : lmRep(i)),
      capsOf: (i) => (i === 'sup' ? ['net:govern'] : capsRep(i)),
      allApps: () => apps,
    });
    const g = G(reg);
    const em = ['user', 'supervisor', 'host'][rnd(3)];
    const out = g.submit(em, { tag: 'KillSwitch' }, essai + 1);
    if (out.k !== 'applied') continue;
    const perimetre = new Set(out.effects[0].except);
    for (const a of apps) {
      assert.equal(perimetre.has(a), !g.killed(a), `essai=${essai} em=${em} app=${a} : périmètre=${perimetre.has(a)} killed=${g.killed(a)}`);
    }
  }
});


test('govern — PROPRIÉTÉ : le journal porte les VOLUMES de CHAQUE bras, et nomme la CIBLE sur CHAQUE verdict', () => {
  // r9 : l'oracle « QUELS VOLUMES » n'épinglait que 5 bras sur 18 — 9 pouvaient perdre
  // toutes leurs valeurs en une édition, suite verte. Et `SetSceneBudget`, c'est-à-dire la
  // MOITIÉ du correctif r3-F4, était nue quand sa jumelle `SetTickQuota` était pinnée : le
  // patron « corrigé sur un des deux sites », cette fois dans le TEST. On ferme donc la
  // classe par un oracle EXHAUSTIF : pour chaque bras, CHAQUE valeur de sa charge validée
  // doit apparaître dans la ligne d'audit (§8.4 « qui a fermé/révoqué/plafonné QUOI, quand,
  // QUELS VOLUMES »).
  const CAS = [
    [{ tag: 'ForceClose', connId: 'c1' }, ['c1']],
    [{ tag: 'RevokeCap', appId: 'app-a', capRef: 'net:fetch' }, ['app-a', 'net:fetch']],
    [{ tag: 'PauseApp', appId: 'app-a' }, ['app-a']],
    [{ tag: 'ResumeApp', appId: 'app-a' }, ['app-a']],
    [{ tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 111, totalBytes: 222, maxConns: 3, msgRate: 44 } }, ['app-a', '111', '222', '3', '44']],
    [{ tag: 'SetRateLimit', domaine: 'd.com', perSec: 7 }, ['d.com', '7']],
    [{ tag: 'SetEgress', appId: 'app-a', domaine: 'd.com', mode: 'ProxyOnly' }, ['app-a', 'd.com', 'ProxyOnly']],
    [{ tag: 'SetShape', appId: 'app-a', domaine: 'd.com', shape: { ceilBytesPerSec: 555, burstBytes: 666 } }, ['app-a', 'd.com', '555', '666']],
    [{ tag: 'SetBreaker', appId: 'app-a', domaine: 'd.com', breaker: { errWindowMs: 777, errMax: 8, reopenAfterMs: 999 } }, ['app-a', 'd.com', '777', '8', '999']],
    [{ tag: 'SetSchedule', appId: 'app-a', domaine: 'd.com', schedule: { tag: 'Window', sinceMs: 1234, toMs: 5678 } }, ['app-a', 'd.com', '1234', '5678']],
    [{ tag: 'SetSchedule', appId: 'app-a', domaine: 'd.com', schedule: { tag: 'Always' } }, ['app-a', 'd.com', 'Always']],
    [{ tag: 'SetMeter', domaine: 'd.com', meter: { unit: 'octet', costPerUnit: 12, cap: 345 } }, ['d.com', 'octet', '12', '345']],
    [{ tag: 'SetSceneBudget', appId: 'app-a', scene: { maxDrawOps: 1357, maxInstances: 246 } }, ['app-a', '1357', '246']],
    [{ tag: 'SetTickQuota', appId: 'app-a', maxTps: 59 }, ['app-a', '59']],
    [{ tag: 'SetKeepAlive', appId: 'app-a', keepAlive: 'Deny' }, ['app-a', 'Deny']],
    [{ tag: 'Relaunch', appId: 'app-a', snap: 4242 }, ['app-a', '4242']],
    [{ tag: 'Relaunch', appId: 'app-a', snap: null }, ['app-a', 'na']],
    [{ tag: 'Snapshot', appId: 'app-a' }, ['app-a']],
    [{ tag: 'ForceRaise', appId: 'app-a' }, ['app-a']],
    [{ tag: 'ForceFocus', appId: 'app-a' }, ['app-a']],
    [{ tag: 'ForceMinimize', appId: 'app-a' }, ['app-a']],
    [{ tag: 'ForceHide', appId: 'app-a' }, ['app-a']],
    [{ tag: 'ForceQuit', appId: 'app-a' }, ['app-a']],
  ];
  for (const [action, valeurs] of CAS) {
    const g = G(REG(), { consent: { ownerOf: () => 'app-a', decide: () => true } });
    const out = g.submit('user', action, 42);
    assert.notEqual(out.k, 'refused', action.tag + ' : ' + (out.reason ?? ''));
    const l = g.drainAudit().find((e) => e.tag === action.tag);
    assert.ok(l !== undefined, action.tag + ' absent du journal');
    for (const v of valeurs) assert.ok(l.detail.includes(v), action.tag + ' : valeur "' + v + '" absente de « ' + l.detail + ' »');
  }
  // Approve/DenyReq portent leur reqId (le routeur les résout vers une app ordinaire)
  for (const tag of ['Approve', 'DenyReq']) {
    const g = G(REG(), { consent: { ownerOf: () => 'app-a', decide: () => true } });
    g.submit('user', { tag, reqId: 8642 }, 1);
    assert.ok(g.drainAudit()[0].detail.includes('8642'), tag);
  }
  // …et les deux bras GLOBAUX disent leur portée
  const gg = G();
  gg.submit('user', { tag: 'KillSwitch' }, 1);
  gg.submit('user', { tag: 'Resume' }, 2);
  for (const l of gg.drainAudit()) assert.ok(l.detail.includes('globale'), l.tag);

  // r9-F2 : sur le chemin de refus d'`apply`, `target` est la SEULE chose qui distingue
  // deux refus — le `detail` y est un message de LOI, identique d'une app à l'autre. Nu,
  // il rendait N refus contre N apps byte-identiques modulo seq/tsMs : la régression
  // r2-F6 verbatim, sur le seul verdict où le detail ne porte pas l'identifiant.
  const gt = G();
  gt.submit('user', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 1, totalBytes: 1, maxConns: 1, msgRate: 1 } }, 1);
  gt.submit('user', { tag: 'SetQuota', appId: 'app-b', quota: { bytesPerSec: 1, totalBytes: 1, maxConns: 1, msgRate: 1 } }, 2);
  gt.submit('supervisor', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 9, totalBytes: 9, maxConns: 9, msgRate: 9 } }, 3);
  gt.submit('supervisor', { tag: 'SetQuota', appId: 'app-b', quota: { bytesPerSec: 9, totalBytes: 9, maxConns: 9, msgRate: 9 } }, 4);
  const refus = gt.drainAudit().filter((e) => e.verdict === 'refused');
  assert.equal(refus.length, 2);
  assert.equal(refus[0].detail, refus[1].detail); //   le message de LOI est le même…
  assert.deepEqual(refus.map((e) => e.target), ['app-a', 'app-b']); // …la CIBLE distingue
  // la cible est nommée sur les TROIS verdicts (appliqué, refusé-par-garde, refusé-par-apply)
  const gv = G();
  gv.submit('user', { tag: 'PauseApp', appId: 'app-a' }, 1); //            applied
  gv.submit('supervisor', { tag: 'ForceQuit', appId: 'lm' }, 2); //        refusé par la GARDE
  gv.submit('supervisor', { tag: 'ResumeApp', appId: 'app-a' }, 3); //     refusé par APPLY
  const trois = gv.drainAudit();
  assert.deepEqual(trois.map((e) => [e.verdict, e.target]), [['applied', 'app-a'], ['refused', 'lm'], ['refused', 'app-a']]);
});


test('govern — r10 : le DOMAINE est le troisième identifiant que §8.4 exige EXISTANT (les six bras domaine-portants)', () => {
  // §8.4 : « données inertes validées (appId/**domaine**/connId existants) ». appId et
  // connId étaient vérifiés, `domaine` ne l'était pas : une COQUILLE armait la politique
  // sur un domaine fantôme, était auditée « applied », et laissait l'app NON gouvernée sur
  // son VRAI domaine — « audité applied, effet nul » (classe r1-F3), et fail-OPEN pour
  // cinq des six bras (rate/shape/breaker/schedule/meter autorisent en l'absence de règle).
  const g = G();
  const faux = 'inconnu.example.com';
  const BRAS = [
    { tag: 'SetRateLimit', domaine: faux, perSec: 1 },
    { tag: 'SetMeter', domaine: faux, meter: { unit: 'u', costPerUnit: 1, cap: 1 } },
    { tag: 'SetEgress', appId: 'app-a', domaine: faux, mode: 'Deny' },
    { tag: 'SetShape', appId: 'app-a', domaine: faux, shape: { ceilBytesPerSec: 1, burstBytes: 1 } },
    { tag: 'SetBreaker', appId: 'app-a', domaine: faux, breaker: { errWindowMs: 1000, errMax: 0, reopenAfterMs: 1 } },
    { tag: 'SetSchedule', appId: 'app-a', domaine: faux, schedule: { tag: 'Always' } },
  ];
  assert.equal(BRAS.length, 6); //  les SIX bras qui portent un domaine
  for (const a of BRAS) {
    const r = g.submit('user', a, 1); //   vrai de TOUT émetteur, comme appId/connId
    assert.equal(r.k, 'refused', a.tag);
    assert.ok(r.reason.includes('hors allowlist'), a.tag + ' : ' + r.reason);
    assert.equal(g.submit('supervisor', a, 2).k, 'refused', a.tag + ' (superviseur)');
    assert.equal(g.submit('host', a, 3).k, 'refused', a.tag + ' (hôte)');
  }
  // …et RIEN n'a été armé : aucune ligne « applied », aucun état
  const j = g.drainAudit();
  assert.equal(j.filter((e) => e.verdict === 'applied').length, 0);
  for (const e of j) assert.ok(e.detail.includes('hors allowlist'), e.tag);
  assert.equal(g.rateAllows(faux, 0), true); //        aucune politique posée
  assert.equal(g.egressMode('app-a', faux), 'Deny'); // (default-deny, pas une politique armée)
  assert.equal(g.meterState(faux), null);

  // un domaine CONNU passe toujours (la garde n'a pas fermé la porte)
  const gk = G();
  for (const a of BRAS) assert.equal(gk.submit('user', { ...a, domaine: 'api.exchange.com' }, 1).k, 'applied', a.tag);

  // le registre EXIGE la méthode au constructeur (jamais un throw différé — leçon N12-r2)
  assert.ok('err' in makeGovernor({ isApp: () => true, isLayoutManager: () => false, capsOf: () => [], appOfConn: () => null, allApps: () => [] }));
  // un registre hors-contrat sur isDomain resserre (doute ⇒ refus)
  for (const rep of [() => undefined, () => null, () => 'oui', () => 1, () => ({})]) {
    const gr = G(REG({ isDomain: rep }));
    assert.equal(gr.submit('user', { tag: 'SetRateLimit', domaine: 'api.exchange.com', perSec: 1 }, 1).k, 'refused', String(rep()));
  }
  // les bras SANS domaine ne sont pas affectés
  const gs = G();
  for (const a of [{ tag: 'PauseApp', appId: 'app-a' }, { tag: 'ForceClose', connId: 'c1' }, { tag: 'KillSwitch' }]) {
    assert.equal(gs.submit('user', a, 1).k, 'applied', a.tag);
  }
});


test('govern — r11 : le sentinelle de domaine, la borne du detail, la stricte du routeur, et le cloisonnement des tables de rang', () => {
  // r11-F2 : `domaineOf` rendait la valeur BRUTE, si bien que `null` était à la fois le
  // sentinelle « ce bras ne porte pas de domaine » et une VALEUR possible — un
  // `domaine: null` sautait donc la vérification d'existence au point d'entrée PUBLIC
  // (submit était protégé par validateGovern en amont, la garde publique ne l'était pas).
  const reg = REG({ isDomain: (d) => d === 'api.exchange.com' });
  for (const tag of ['SetRateLimit', 'SetMeter', 'SetEgress', 'SetShape', 'SetBreaker', 'SetSchedule']) {
    for (const mauvais of [null, undefined, 42, {}, [], '', 'inconnu.com']) {
      const v = roleGuard('supervisor', { tag, appId: 'app-a', domaine: mauvais, perSec: 1 }, reg);
      assert.equal(v.k, 'refuse', tag + ' domaine=' + lbl(mauvais));
      assert.ok(v.reason.includes('hors allowlist'), tag + ' : ' + v.reason);
    }
    assert.equal(roleGuard('user', { tag, appId: 'app-a', domaine: 'api.exchange.com', perSec: 1 }, reg).k, 'allow', tag);
  }

  // r11-F3 : la borne de TAILLE du `detail` n'était exercée par aucun test — la ligne de
  // périmètre d'un KillSwitch est le SEUL producteur de detail non borné, et l'assertion
  // r4 qui prétendait la couvrir ne drainait que des lignes de quelques dizaines de chars.
  const nombreuses = Array.from({ length: 200 }, (_, i) => 'privilegiee-' + String(i).padStart(4, '0') + '-' + 'x'.repeat(60));
  const gp = G(REG({ isApp: () => true, isLayoutManager: (i) => i.startsWith('privilegiee'), allApps: () => nombreuses }));
  gp.submit('supervisor', { tag: 'KillSwitch' }, 1);
  const lg = gp.drainAudit()[0];
  assert.ok(lg.detail.length <= DETAIL_LEN + 1, 'detail ' + lg.detail.length + ' > ' + DETAIL_LEN);
  assert.ok(lg.detail.length > 100, 'le cas doit VRAIMENT produire une ligne longue');

  // r11-F4 : le `!== true` sur le retour du routeur — un retour TRUTHY hors contrat
  // (1, 'oui', {}) ne vaut pas « la porte a pris la décision » (§8.4 : le journal dit ce
  // qui a eu lieu ; classe r2-F2)
  for (const rep of [1, 'oui', {}, [], 'true']) {
    const gr = G(REG(), { consent: { ownerOf: () => 'app-a', decide: () => rep } });
    const o = gr.submit('user', { tag: 'Approve', reqId: 5 }, 1);
    assert.equal(o.k, 'refused', lbl(rep));
    assert.ok(o.reason.includes('IGNORÉE'), lbl(rep));
    assert.equal(gr.drainAudit()[0].verdict, 'refused', lbl(rep));
  }
  const gok = G(REG(), { consent: { ownerOf: () => 'app-a', decide: () => true } });
  assert.equal(gok.submit('user', { tag: 'Approve', reqId: 5 }, 1).k, 'applied'); // seul `true` vaut oui

  // r11-F5 : les huit tables partagent UNE carte de rangs — sans le préfixe de table, le
  // quota RACINE d'une app rendait cette app INPAUSABLE par le superviseur (deux politiques
  // indépendantes se marchant dessus), ce qui contredit la réversibilité §8.4.
  const gt = G();
  gt.submit('user', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 1, totalBytes: 1, maxConns: 1, msgRate: 1 } }, 1);
  assert.equal(gt.submit('supervisor', { tag: 'PauseApp', appId: 'app-a' }, 2).k, 'applied'); // AUTRE table
  assert.equal(gt.paused('app-a'), true);
  // …et le cloisonnement vaut dans les deux sens
  const gt2 = G();
  gt2.submit('user', { tag: 'PauseApp', appId: 'app-a' }, 1);
  assert.equal(gt2.submit('supervisor', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 1, totalBytes: 1, maxConns: 1, msgRate: 1 } }, 2).k, 'applied');
  // …tandis que la MÊME table reste protégée (rien n'a régressé)
  const gt3 = G();
  gt3.submit('user', { tag: 'PauseApp', appId: 'app-a' }, 1);
  gt3.submit('user', { tag: 'ResumeApp', appId: 'app-a' }, 2);
  gt3.submit('user', { tag: 'PauseApp', appId: 'app-a' }, 3);
  assert.equal(gt3.submit('supervisor', { tag: 'ResumeApp', appId: 'app-a' }, 4).k, 'refused');
  // couples (app, domaine) distincts, même table : indépendants eux aussi
  const gt4 = G();
  gt4.submit('user', { tag: 'SetEgress', appId: 'app-a', domaine: 'api.exchange.com', mode: 'Deny' }, 1);
  assert.equal(gt4.submit('supervisor', { tag: 'SetEgress', appId: 'app-b', domaine: 'api.exchange.com', mode: 'Allow' }, 2).k, 'applied');
  assert.equal(gt4.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'autre.com', mode: 'Allow' }, 3).k, 'applied');
  assert.equal(gt4.submit('supervisor', { tag: 'SetEgress', appId: 'app-a', domaine: 'api.exchange.com', mode: 'Allow' }, 4).k, 'refused');

  // r11-F1 : la porte dit AUSSI quel record fournit le chemin — un déclencheur pane est
  // CLASSÉ (§8.3 le nomme) mais aucun instantané de CONNEXION ne le porte ; sans cette
  // réponse l'opérateur armait un déclencheur définitivement inerte.
  const g = G();
  for (const p of ['drawOps', 'instances', 'msgCount']) {
    assert.equal(g.triggerFieldOk(p), true, p); //           classé…
    assert.equal(g.triggerFieldRecord(p), 'pane', p); //      …mais servi par le plan d'affichage
  }
  for (const p of ['bytesIn', 'budgetUse.bytesPct', 'dataQuality.decodeErrors']) {
    assert.equal(g.triggerFieldRecord(p), 'conn', p);
  }
  for (const p of ['cpuPct', 'ram']) assert.equal(g.triggerFieldRecord(p), 'pane', p);
  for (const p of ['inexistant', '', null, 42, {}]) assert.equal(g.triggerFieldRecord(p), null, lbl(p));
});


test('govern — r12 : la RAISON de la garde publique est bornée pour les QUATRE identifiants, et les polarités fail-closed sont épinglées', () => {
  // r12-F1 : `submit` tronque au journal, mais la garde PUBLIQUE rend sa raison à
  // l'APPELANT — un connId/appId/reqId de 2 Mo y produisait 2 Mo de chaîne. r11 avait posé
  // cette borne pour `domaine` sur CE MÊME chemin ; les trois frères étaient restés bruts.
  const long = 'X'.repeat(200_000);
  const cas = [
    { tag: 'ForceClose', connId: long },
    { tag: 'PauseApp', appId: long },
    { tag: 'ForceQuit', appId: long },
    { tag: 'Approve', reqId: long },
    { tag: 'SetRateLimit', domaine: long, perSec: 1 },
  ];
  for (const a of cas) {
    for (const em of ['supervisor', 'user']) {
      const v = roleGuard(em, a, REG());
      assert.equal(v.k, 'refuse', a.tag);
      assert.ok(v.reason.length < 1000, a.tag + '/' + em + ' : raison de ' + v.reason.length + ' chars');
    }
  }
  // …et l'anti-boucle borne la sienne aussi
  const priv = roleGuard('supervisor', { tag: 'ForceQuit', appId: 'lm' }, REG());
  assert.ok(priv.reason.includes('anti-boucle') && priv.reason.length < 1000);

  // r12-F2 : la polarité `isApp(...) !== true` — un registre à lookup Map rend `undefined`
  // pour une clé absente (la forme canonique) ; avec `=== false` un superviseur gouvernait
  // une app INEXISTANTE. Aucun test ne fournissait un retour non booléen pour isApp, seule
  // des six méthodes du registre dans ce cas.
  const carte = new Map([['app-a', true], ['sup', true], ['lm', true]]);
  const flou = REG({ isApp: (i) => carte.get(i) }); //  undefined hors carte
  for (const em of ['supervisor', 'user', 'host']) {
    assert.equal(roleGuard(em, { tag: 'ForceQuit', appId: 'fantome' }, flou).k, 'refuse', em);
    assert.equal(roleGuard(em, { tag: 'PauseApp', appId: 'fantome' }, flou).k, 'refuse', em);
  }
  const gf = G(flou);
  assert.equal(gf.submit('user', { tag: 'PauseApp', appId: 'fantome' }, 1).k, 'refused');
  assert.equal(gf.paused('fantome'), false);
  assert.equal(gf.submit('user', { tag: 'PauseApp', appId: 'app-a' }, 2).k, 'applied'); // le connu passe

  // r12-F3 : la borne APP_ID_LEN sur la réponse de `ownerOf` — le jumeau Approve/DenyReq du
  // site `appOfConn` déjà épinglé en r6 (une réponse non bornée atterrit au JOURNAL)
  const gr = G(REG(), { consent: { ownerOf: () => long, decide: () => true } });
  const o = gr.submit('supervisor', { tag: 'Approve', reqId: 5 }, 1);
  assert.equal(o.k, 'refused');
  const l = gr.drainAudit()[0];
  assert.ok((l.target?.length ?? 0) <= APP_ID_LEN, 'target ' + l.target?.length);
  assert.ok(l.detail.length <= DETAIL_LEN + 1);

  // r12-F4 : la moitié `isStr` de la vérification de domaine — avec une allowlist
  // PERMISSIVE (isDomain: () => true), c'est elle SEULE qui décide, et sans elle un
  // `domaine: null/42/{}` repassait à l'entrée publique (le bypass que r11 fermait).
  const permissif = REG({ isDomain: () => true });
  for (const mauvais of [null, undefined, 42, {}, [], '', long]) {
    const v = roleGuard('supervisor', { tag: 'SetRateLimit', domaine: mauvais, perSec: 1 }, permissif);
    assert.equal(v.k, 'refuse', 'domaine=' + lbl(mauvais));
    assert.ok(v.reason.includes('hors allowlist'), lbl(mauvais));
  }
  assert.equal(roleGuard('supervisor', { tag: 'SetRateLimit', domaine: 'quoi.que.ce.soit', perSec: 1 }, permissif).k, 'allow');
});


test('govern — r13 : la garde publique est TOTALE sur objet-plat (aucune coercition) et re-type ses identifiants', () => {
  // r13 : `String(v)` JETTE sur un objet plat sans `toString` — `Object.create(null)`, ou
  // un `{"toString": null}` sorti d'un JSON.parse. Ce sont des DONNÉES plates, pas des
  // accesseurs piégés : le modèle de menace les met DANS le périmètre, et l'en-tête promet
  // « 0 throw sur toute entrée objet-plat ». La garde publique — point d'entrée MÊME de
  // l'anti-escalade — renvoyait donc une exception au lieu d'un refus, laissant la décision
  // ni refusée ni auditable (la classe payée en r8 sur ce même chemin). Et mon propre
  // helper `lbl` de ce fichier documentait le piège…
  const REG_PERMISSIF = REG({ isApp: () => true, isDomain: () => true });
  const hostiles = [
    Object.create(null),
    JSON.parse('{"toString":null}'),
    JSON.parse('{"valueOf":null,"toString":null}'),
    { toString: () => { throw new Error('x'); } }, // (hors-modèle, mais ne doit pas passer)
  ];
  for (const h of hostiles) {
    for (const a of [{ tag: 'ForceQuit', appId: h }, { tag: 'PauseApp', appId: h }, { tag: 'ForceClose', connId: h }, { tag: 'Approve', reqId: h }, { tag: 'SetRateLimit', domaine: h, perSec: 1 }]) {
      for (const em of ['supervisor', 'user', 42, null]) {
        let v;
        assert.doesNotThrow(() => { v = roleGuard(em, a, REG_PERMISSIF); }, a.tag);
        assert.equal(v.k, 'refuse', a.tag); //  refus TYPÉ, jamais une exception
      }
    }
  }
  // …et l'identifiant d'app est RE-TYPÉ comme le sont déjà connId/reqId/domaine : sinon un
  // appId non-string arrivait brut à `reg.isApp`, qu'un registre permissif laissait passer
  for (const mauvais of [42, {}, [], '', null, undefined, true]) {
    assert.equal(roleGuard('supervisor', { tag: 'PauseApp', appId: mauvais }, REG_PERMISSIF).k, 'refuse', lbl(mauvais));
    assert.equal(roleGuard('user', { tag: 'ForceQuit', appId: mauvais }, REG_PERMISSIF).k, 'refuse', lbl(mauvais));
  }
  assert.equal(roleGuard('user', { tag: 'PauseApp', appId: 'app-a' }, REG_PERMISSIF).k, 'allow'); // le valide passe
  assert.equal(roleGuard('user', { tag: 'PauseApp', appId: 'a'.repeat(APP_ID_LEN) }, REG_PERMISSIF).k, 'allow');
  assert.equal(roleGuard('user', { tag: 'PauseApp', appId: 'a'.repeat(APP_ID_LEN + 1) }, REG_PERMISSIF).k, 'refuse');
  // …et le reqId est re-typé AVANT d'atteindre le routeur : lui passer le brut ferait
  // porter à SON code la totalité que ce module promet (un routeur à lookup objet jette
  // sur une clé null-prototype, exactement comme le registre le faisait pour connId)
  const routeurFragile = { ownerOf: (id) => ({ 1: 'app-a' })[id] ?? null, decide: () => true };
  for (const h of [...hostiles, 0, -1, 1.5, 'x', null]) {
    let v;
    assert.doesNotThrow(() => { v = roleGuard('supervisor', { tag: 'Approve', reqId: h }, REG_PERMISSIF, routeurFragile); }, lbl(h));
    assert.equal(v.k, 'refuse', lbl(h));
  }
  assert.equal(roleGuard('user', { tag: 'Approve', reqId: 1 }, REG_PERMISSIF, routeurFragile).k, 'allow');
  // submit reste total lui aussi sur les mêmes entrées (il l'était déjà via validateGovern)
  const g = G(REG_PERMISSIF);
  for (const h of hostiles) assert.doesNotThrow(() => g.submit('supervisor', { tag: 'PauseApp', appId: h }, 1));
});

// ════════════════════════════════════════════════════════════════════════════════════════
// r14 — la totalité face à un COLLABORATEUR QUI JETTE, sur TOUTE la surface publique ;
//       et le domaine de SetQuota confronté à celui de son collaborateur N12.
// ════════════════════════════════════════════════════════════════════════════════════════

test('govern — r14 : un collaborateur qui JETTE ne traverse AUCUN point d\'entrée public', () => {
  // r14-F1 : `submit` (r2-F4) puis `killed()` (r6-F7) absorbaient chacun un collaborateur
  // défaillant. La garde PUBLIQUE — TROISIÈME site de la même classe — laissait l'exception
  // traverser ses SEPT points d'appel (les 6 méthodes du registre + `ownerOf`), sur le point
  // d'entrée MÊME de l'anti-escalade : un hôte qui interroge la garde avant d'agir recevait
  // une exception là où §8.4 exige un refus TYPÉ (un throw ne RÉFUTE aucun privilège).
  // Épingler ce seul site rejouerait le patron « un site sur N » (r7, r8, r12, r13) : on
  // balaie donc TOUTE la surface publique, méthode de collaborateur par méthode.
  const HS = () => { throw new Error('collaborateur HS'); };
  const METHODES = ['isApp', 'isLayoutManager', 'capsOf', 'appOfConn', 'allApps', 'isDomain'];
  const ROUTEUR = { ownerOf: () => 'app-a', decide: () => true };
  // une action par SORTE de résolution de cible : app / app PRIVILÉGIÉE / conn / global /
  // domaine seul / (app, domaine) / reqId
  const ACTIONS = [
    { tag: 'PauseApp', appId: 'app-a' },
    { tag: 'ForceQuit', appId: 'sup' },
    { tag: 'ForceClose', connId: 'c1' },
    { tag: 'KillSwitch' },
    { tag: 'SetRateLimit', domaine: 'api.exchange.com', perSec: 1 },
    { tag: 'SetEgress', appId: 'app-a', domaine: 'api.exchange.com', mode: 'Deny' },
    { tag: 'Approve', reqId: 3 },
  ];
  for (const m of [...METHODES, 'TOUTES']) {
    const patch = m === 'TOUTES' ? Object.fromEntries(METHODES.map((k) => [k, HS])) : { [m]: HS };
    const reg = REG(patch);
    for (const em of ['user', 'supervisor', 'host']) {
      for (const a of ACTIONS) {
        let v;
        assert.doesNotThrow(() => { v = roleGuard(em, a, reg, ROUTEUR); }, `roleGuard ${em}/${a.tag} · ${m} jette`);
        assert.ok(['allow', 'allowExcept', 'refuse'].includes(v.k), `${em}/${a.tag} · ${m} : verdict ${v.k}`);
        // …et les DEUX points d'entrée publics répondent pareil (jamais l'un total et
        // l'autre pas — c'est la divergence exacte que ce finding décrit)
        assert.doesNotThrow(() => G(reg, { consent: ROUTEUR }).submit(em, a, 1), `submit ${em}/${a.tag} · ${m}`);
      }
    }
  }
  // Le routeur est le SEPTIÈME collaborateur — même loi.
  assert.doesNotThrow(() => roleGuard('user', { tag: 'Approve', reqId: 3 }, REG(), { ownerOf: HS, decide: () => true }));
  assert.equal(roleGuard('user', { tag: 'Approve', reqId: 3 }, REG(), { ownerOf: HS, decide: () => true }).k, 'refuse');

  // Fail-CLOSED, pas seulement « sans throw » : sur chacun des 7 couples où la méthode
  // défaillante est SUR le chemin de décision, le verdict doit être un REFUS.
  const surLeChemin = [
    ['capsOf', 'supervisor', { tag: 'PauseApp', appId: 'sup' }],
    ['isLayoutManager', 'supervisor', { tag: 'ForceQuit', appId: 'app-a' }],
    ['isApp', 'user', { tag: 'PauseApp', appId: 'app-a' }],
    ['appOfConn', 'user', { tag: 'ForceClose', connId: 'c1' }],
    ['isDomain', 'user', { tag: 'SetRateLimit', domaine: 'api.exchange.com', perSec: 1 }],
  ];
  for (const [m, em, a] of surLeChemin) {
    const v = roleGuard(em, a, REG({ [m]: HS }));
    assert.equal(v.k, 'refuse', `${m} jette sur le chemin ${em}/${a.tag} : attendu refuse, obtenu ${v.k}`);
    assert.ok(v.reason.includes('défaillant'), v.reason);
  }
  // `allApps` jette sous un verbe GLOBAL : le périmètre d'exemption n'est pas calculable,
  // donc le coupe-circuit ne s'arme pas avec un périmètre INVENTÉ (§8.4 : « exclus du
  // périmètre » suppose un périmètre CONNU).
  assert.equal(roleGuard('supervisor', { tag: 'KillSwitch' }, REG({ allApps: HS })).k, 'refuse');

  // …et le reste de la surface publique (les interrogations du POINT D'APPLICATION) reste
  // total lui aussi, registre ENTIÈREMENT défaillant.
  const mort = REG(Object.fromEntries(METHODES.map((k) => [k, HS])));
  const g = G(mort, { consent: { ownerOf: HS, decide: HS } });
  const scelle = { bytesPerSec: 1000, totalBytes: 1000, maxConns: 4, maxConnsPerDomaine: 2, msgPerSec: 50, maxPages: 10 };
  assert.doesNotThrow(() => {
    g.submit('user', { tag: 'SetQuota', appId: 'app-a', quota: { bytesPerSec: 1, totalBytes: 1, maxConns: 1, msgRate: 1 } }, 1);
    g.egressMode('app-a', 'api.exchange.com'); g.effectiveBudget('app-a', scelle);
    g.shapeAllows('app-a', 'api.exchange.com', 1, 1); g.wouldShape('app-a', 'api.exchange.com', 1, 1);
    g.rateAllows('api.exchange.com', 1); g.wouldRate('api.exchange.com', 1);
    g.meterCharge('api.exchange.com', 1); g.wouldMeter('api.exchange.com', 1); g.meterState('api.exchange.com');
    g.breakerAllows('app-a', 'api.exchange.com', 1); g.breakerRecordError('app-a', 'api.exchange.com', 1);
    g.scheduleAllowsAt('app-a', 'api.exchange.com', 1);
    g.killed('app-a'); g.paused('app-a');
    g.triggerFieldOk('bytesIn'); g.triggerFieldRecord('bytesIn');
    g.drainAudit(); g.counters();
  });
  // Un verbe global dont le PÉRIMÈTRE n'est pas calculable ne s'arme pas non plus par
  // `submit` : on ne grave pas une exemption INVENTÉE (§8.4 suppose un périmètre CONNU).
  assert.equal(G(REG({ capsOf: HS })).submit('supervisor', { tag: 'KillSwitch' }, 1).k, 'refused');
  // …et le site frère de polarité INVERSE (r6-F7) : `killed()` est interrogé au POINT
  // D'APPLICATION, longtemps APRÈS l'armement — le registre peut s'être dégradé entre les
  // deux, et le doute n'EXEMPTE alors personne (sous coupe-circuit, tué par défaut).
  let sain = true;
  const gk = G(REG({ capsOf: (id) => { if (!sain) throw new Error('collaborateur HS'); return id === 'sup' ? ['net:govern'] : ['net:fetch']; } }));
  assert.equal(gk.submit('supervisor', { tag: 'KillSwitch' }, 1).k, 'applied'); // armé, registre SAIN
  assert.equal(gk.killed('app-a'), true);
  assert.equal(gk.killed('sup'), false); //                                        privilège PROUVÉ ⇒ exempté
  sain = false; //                                                                 …puis le registre lâche
  assert.doesNotThrow(() => gk.killed('sup'));
  assert.equal(gk.killed('sup'), true); //                                         le doute n'exempte plus
});

test('govern — r14 : le domaine de SetQuota est EXACTEMENT celui de tightenBudget', () => {
  // r14-F2 : r1 avait fait coïncider la FORME des quatre champs (entier, jamais fractionnaire),
  // pas leur DOMAINE. `maxConns` était borné à RATE_CAP (1e6) quand `tightenBudget` (N12)
  // n'honore un resserrement que dans 0..MAX_CONNS_CAP (4096) et ÉCARTE SILENCIEUSEMENT tout
  // ce qui dépasse : un `maxConns: 1_000_000` était accepté, audité « applied … maxConns=
  // 1000000 » — pour un effet NUL. C'est la classe r1-F3 (« audité applied, effet nul ») sur
  // le champ FRÈRE que le correctif d'alors n'avait pas couvert.
  // L'oracle n'est PAS une comparaison de constantes (deux littéraux re-divergent au premier
  // changement) mais la PROPRIÉTÉ : tout ce que `validateGovern` ACCEPTE, `tightenBudget`
  // l'HONORE. Les bornes viennent de `grant.ts` lui-même, jamais d'une copie locale.
  const CHAMPS = [
    ['bytesPerSec', 'bytesPerSec', Number.MAX_SAFE_INTEGER],
    ['totalBytes', 'totalBytes', Number.MAX_SAFE_INTEGER],
    ['maxConns', 'maxConns', MAX_CONNS_CAP],
    ['msgRate', 'msgPerSec', MSG_PER_SEC_CAP],
  ];
  //  base au MAXIMUM de chaque domaine : tout resserrement légal doit donc se VOIR
  const base = { bytesPerSec: Number.MAX_SAFE_INTEGER, totalBytes: Number.MAX_SAFE_INTEGER, maxConns: MAX_CONNS_CAP, maxConnsPerDomaine: MAX_CONNS_CAP, msgPerSec: MSG_PER_SEC_CAP, maxPages: 10 };
  const NEUTRE = { bytesPerSec: Number.MAX_SAFE_INTEGER, totalBytes: Number.MAX_SAFE_INTEGER, maxConns: MAX_CONNS_CAP, msgRate: MSG_PER_SEC_CAP };
  let vus = 0;
  for (const [champ, champScelle, borne] of CHAMPS) {
    for (const v of [0, 1, 1000, borne - 1, borne, borne + 1, RATE_CAP, Number.MAX_SAFE_INTEGER]) {
      const quota = { ...NEUTRE, [champ]: v };
      if (!('ok' in validateGovern({ tag: 'SetQuota', appId: 'app-a', quota }))) continue;
      vus++;
      const g = G();
      assert.equal(g.submit('user', { tag: 'SetQuota', appId: 'app-a', quota }, 1).k, 'applied', `${champ}=${v}`);
      const eff = g.effectiveBudget('app-a', base);
      assert.equal(eff[champScelle], Math.min(base[champScelle], v),
        `${champ}=${v} : ACCEPTÉ et audité « applied », mais effectiveBudget.${champScelle}=${eff[champScelle]} — resserrement ÉCARTÉ en silence (les deux domaines DIVERGENT)`);
    }
    // la borne elle-même est épinglée : un cran au-dessus est REFUSÉ à la validation, jamais
    // accepté-puis-écarté (le mode d'échec que ce test existe pour interdire)
    assert.ok('err' in validateGovern({ tag: 'SetQuota', appId: 'app-a', quota: { ...NEUTRE, [champ]: borne + 1 } }), `${champ} : ${borne}+1 doit être REFUSÉ`);
  }
  assert.ok(vus >= 20, `le balayage doit VRAIMENT exercer des valeurs acceptées (vus=${vus})`);
  // La borne de `msgRate` coïncide AUJOURD'HUI avec RATE_CAP — d'où le mutant équivalent
  // enregistré en tête de fichier. On l'épingle pour que la journée où elle DIVERGERA
  // (comme `maxConns` l'avait fait) soit une journée où ce test parle.
  assert.equal(MSG_PER_SEC_CAP, RATE_CAP, 'coïncidence ACCIDENTELLE — si elle tombe, la borne importée est la bonne');
  assert.notEqual(MAX_CONNS_CAP, RATE_CAP, 'le champ frère qui avait DÉJÀ dérivé (r14-F2)');
  // …et l'AUDIT ne grave donc plus qu'un volume atteignable (§8.4 « quels VOLUMES »)
  const g = G();
  g.submit('user', { tag: 'SetQuota', appId: 'app-a', quota: { ...NEUTRE, maxConns: MAX_CONNS_CAP } }, 1);
  assert.ok(g.drainAudit()[0].detail.includes(`maxConns=${MAX_CONNS_CAP}`));
});

// ════════════════════════════════════════════════════════════════════════════════════════
// r18 — AUCUNE ressource BORNÉE partagée n'est starvable par le rang INFÉRIEUR. Les NEUF.
// ════════════════════════════════════════════════════════════════════════════════════════

test('govern — r18 : les NEUF ressources bornées partagées ont toutes leur RÉSERVE racine', () => {
  // r18-F1 : r2-F5 avait posé la loi — « un plafond COMMUN rend l'attaquant capable de
  // PRÉ-SATURER puis de refuser le geste RACINE, la réponse même que §8.4 lui réserve » —
  // mais ne l'avait appliquée qu'aux 8 tables de politique (`mayWrite`). Le JOURNAL est la
  // 9ᵉ ressource bornée partagée, et gardait un plafond nu. Épingler ce seul site rejouerait
  // le patron « un site sur N » : on ÉNUMÈRE donc les neuf et on exige la même loi de chacune.
  const OUVERT = REG({ isApp: () => true, isLayoutManager: () => false, capsOf: () => [], isDomain: () => true });
  const ARM = {
    quotas: (i) => ({ tag: 'SetQuota', appId: `a${i}`, quota: { bytesPerSec: 1, totalBytes: 1, maxConns: 1, msgRate: 1 } }),
    rates: (i) => ({ tag: 'SetRateLimit', domaine: `d${i}.com`, perSec: 1 }),
    egress: (i) => ({ tag: 'SetEgress', appId: `a${i}`, domaine: 'x.com', mode: 'Deny' }),
    shapes: (i) => ({ tag: 'SetShape', appId: `a${i}`, domaine: 'x.com', shape: { ceilBytesPerSec: 1, burstBytes: 1 } }),
    breakers: (i) => ({ tag: 'SetBreaker', appId: `a${i}`, domaine: 'x.com', breaker: { errWindowMs: 1, errMax: 1, reopenAfterMs: 1 } }),
    schedules: (i) => ({ tag: 'SetSchedule', appId: `a${i}`, domaine: 'x.com', schedule: { tag: 'Always' } }),
    meters: (i) => ({ tag: 'SetMeter', domaine: `m${i}.com`, meter: { unit: 'req', costPerUnit: 1, cap: 1 } }),
    pausedApps: (i) => ({ tag: 'PauseApp', appId: `a${i}` }),
  };
  // — les HUIT tables de politique (la loi r2-F5, re-vérifiée comme LIGNE DE BASE du frère) —
  for (const [nom, arm] of Object.entries(ARM)) {
    const g = G(OUVERT);
    let sup = 0;
    for (let i = 0; i < POLICY_CAP + POLICY_ROOT_RESERVE + 20; i++) if (g.submit('supervisor', arm(i), i).k === 'applied') sup++;
    let racine = 0;
    for (let i = 0; i < POLICY_ROOT_RESERVE + 20; i++) if (g.submit('user', arm(100_000 + i), i).k === 'applied') racine++;
    assert.equal(sup, POLICY_CAP, `${nom} : le superviseur doit s'arrêter PILE au plafond`);
    assert.equal(racine, POLICY_ROOT_RESERVE, `${nom} : la racine doit disposer de sa réserve ENTIÈRE par-dessus`);
    g.drainAudit();
  }
  // — la NEUVIÈME : le journal —
  {
    const g = G(OUVERT);
    //  saturation par des actions APPLIQUÉES sur UNE SEULE clé : aucune table ne se remplit,
    //  aucune action n'est malformée — l'attaque ne laisse rien de suspect derrière elle
    for (let i = 0; i < AUDIT_CAP + 50; i++) g.submit('supervisor', { tag: 'SetEgress', appId: 'a1', domaine: 'x.com', mode: 'Deny' }, i);
    for (let i = 0; i < AUDIT_ROOT_RESERVE + 50; i++) g.submit('user', { tag: 'SetEgress', appId: 'a1', domaine: 'x.com', mode: 'Allow' }, i);
    const j = g.drainAudit();
    const par = j.reduce((a, e) => (a[e.emitter] = (a[e.emitter] ?? 0) + 1, a), {});
    assert.equal(par.supervisor, AUDIT_CAP, `le superviseur doit s'arrêter PILE au plafond (obtenu ${par.supervisor})`);
    assert.equal(par.user, AUDIT_ROOT_RESERVE, `la racine doit disposer de sa réserve ENTIÈRE (obtenu ${par.user})`);
    assert.equal(j[j.length - 1].tag, 'auditOverflow'); //  et la perte reste GRAVÉE, en queue
  }

  // — le scénario que la loi existe pour interdire, de bout en bout —
  {
    const g = G(); //  registre nominal : `sup` détient net:govern, `lm` est le LM
    //  le superviseur compromis inonde avec ses PROPRES tentatives d'escalade, REFUSÉES —
    //  chacune légitimement journalisée (§8.4 : « une tentative d'escalade est précisément
    //  ce qu'un audit existe pour retenir »)
    for (let i = 0; i < AUDIT_CAP + 50; i++) g.submit('supervisor', { tag: 'ForceQuit', appId: 'lm' }, i);
    //  …puis l'OPÉRATEUR répond, comme §8.4 le lui réserve (ocap racine, priorité 1)
    const reponse = [
      { tag: 'KillSwitch' },
      { tag: 'RevokeCap', appId: 'sup', capRef: 'net:govern' },
      { tag: 'ForceClose', connId: 'c1' },
      { tag: 'PauseApp', appId: 'lm' },
      { tag: 'SetEgress', appId: 'sup', domaine: 'api.exchange.com', mode: 'Deny' },
    ];
    for (const a of reponse) assert.equal(g.submit('user', a, 9000).k, 'applied', a.tag);
    //  l'état a RÉELLEMENT changé…
    assert.equal(g.killed('app-a'), true);
    assert.equal(g.paused('lm'), true);
    assert.equal(g.egressMode('sup', 'api.exchange.com'), 'Deny');
    //  …et l'auditeur peut le PROUVER : les cinq gestes sont au journal.
    const j = g.drainAudit();
    for (const a of reponse) {
      assert.ok(j.some((e) => e.emitter === 'user' && e.tag === a.tag && e.verdict === 'applied'),
        `le geste RACINE '${a.tag}' est absent du journal — l'opérateur ne peut pas prouver sa propre réponse`);
    }
    //  …et les tentatives d'escalade, elles, n'ont pas été effacées pour autant
    assert.equal(j.filter((e) => e.emitter === 'supervisor' && e.tag === 'ForceQuit').length, AUDIT_CAP);
  }

  // — et l'ORDRE ne décide plus de rien : racine d'abord ou en dernier, même journal —
  {
    const compte = (dabord) => {
      const g = G();
      const inonde = () => { for (let i = 0; i < AUDIT_CAP + 50; i++) g.submit('supervisor', { tag: 'ForceQuit', appId: 'lm' }, i); };
      const racine = () => { g.submit('user', { tag: 'KillSwitch' }, 1); g.submit('user', { tag: 'PauseApp', appId: 'lm' }, 2); };
      if (dabord) { racine(); inonde(); } else { inonde(); racine(); }
      return g.drainAudit().filter((e) => e.emitter === 'user').length;
    };
    assert.equal(compte(true), 2);
    assert.equal(compte(false), 2, "l'ORDRE seul décidait de la survie des lignes racine");
  }

  // — le rang INVALIDE n'entame pas la réserve (il n'est pas la racine) —
  {
    const g = G(OUVERT);
    for (let i = 0; i < AUDIT_CAP + 50; i++) g.submit('supervisor', { tag: 'SetEgress', appId: 'a1', domaine: 'x.com', mode: 'Deny' }, i);
    for (let i = 0; i < 50; i++) g.submit('émetteur-inventé', { tag: 'PauseApp', appId: 'a1' }, i);
    const j = g.drainAudit();
    assert.equal(j.filter((e) => e.emitter === 'invalide' && e.tag === 'PauseApp').length, 0);
  }
});

test('govern — r19 : l\'instant d\'OUVERTURE du disjoncteur est clampé sur l\'horloge DÉJÀ VUE', () => {
  // r19-F1 : les quatre instants hôte que ce module STOCKE — `shapes.lastMs`, `rates.win`,
  // `breakers.win` et `breakers.openedAtMs` — trois étaient clampés monotones (r4/r5), le
  // quatrième était le `nowMs` BRUT. Le cas visé est ÉTROIT et il faut le nommer : une
  // erreur légitimement ANCIENNE doit laisser le disjoncteur refermé (cas A ci-dessous) ; ce
  // qui était cassé est la NON-MONOTONIE relative à ce que CE disjoncteur a déjà OBSERVÉ.
  const REG_O = REG({ isApp: () => true, isDomain: () => true });
  const A = 'app-a', D = 'api.exchange.com', REOPEN = 60_000, T = 1_000_000;
  const neuf = () => {
    const g = G(REG_O);
    g.submit('user', { tag: 'SetBreaker', appId: A, domaine: D, breaker: { errWindowMs: 1000, errMax: 1, reopenAfterMs: REOPEN } }, T - 200_000);
    return g;
  };

  // CAS A — BÉNIN : la tempête est réellement survenue il y a `reopenAfter`. La coupure a
  // EXPIRÉ, et le clamp ne doit RIEN y changer (sinon il transformerait une erreur ancienne
  // en coupure perpétuelle — la sur-correction que ce test interdit).
  {
    const g = neuf();
    g.breakerRecordError(A, D, T - REOPEN); g.breakerRecordError(A, D, T - REOPEN);
    assert.equal(g.breakerAllows(A, D, T), true, 'une tempête vieille de reopenAfter a EXPIRÉ');
  }

  // CAS B — LE DÉFAUT : un transit est OBSERVÉ à T (le disjoncteur voit donc l'horloge à T),
  // PUIS elle recule et la tempête est estampillée T − reopenAfter. Sans clamp,
  // `openedAtMs = T − reopenAfter` : le disjoncteur s'ouvrait, s'auditait armé, et ne
  // refusait PAS UN transit — même à T+1, juste après la tempête. Fail-OUVERT.
  {
    const g = neuf();
    assert.equal(g.breakerAllows(A, D, T), true); //     l'observation qui fixe le MAX
    g.breakerRecordError(A, D, T - REOPEN); g.breakerRecordError(A, D, T - REOPEN);
    assert.equal(g.breakerAllows(A, D, T + 1), false, 'la tempête vient d\'être vue — le disjoncteur DOIT refuser');
    assert.equal(g.breakerAllows(A, D, T + REOPEN - 1), false, 'la coupure doit courir PLEINE depuis T');
    assert.equal(g.breakerAllows(A, D, T + REOPEN), true, '…et ré-ouvrir APRÈS reopenAfter, pas plus tard (§8.4)');
  }

  // CAS C — une horloge qui recule VRAIMENT (tempête en HAUT, transit en BAS) RALLONGE la
  // coupure : le temps ne coule jamais en notre faveur, dans les DEUX sens.
  {
    const g = neuf();
    g.breakerRecordError(A, D, T); g.breakerRecordError(A, D, T);
    assert.equal(g.breakerAllows(A, D, T - REOPEN), false);
    assert.equal(g.breakerAllows(A, D, T + REOPEN), true);
  }

  // r21 : `reopenAfterMs = 0` — la FRONTIÈRE du paramètre, et le seul point où le test de
  // réouverture distingue le `nowMs` brut de `b.lastMs` (le seuil ÉGALE alors `lastMs`, et
  // la comparaison est `>=`). Sans ce cas, la garde de la ligne de réouverture survit à
  // toute mutation — c'est ce que la revendication d'équivalence r19, fausse, masquait.
  {
    const g = G(REG_O);
    g.submit('user', { tag: 'SetBreaker', appId: A, domaine: D, breaker: { errWindowMs: 1000, errMax: 0, reopenAfterMs: 0 } }, T);
    assert.equal(g.breakerAllows(A, D, T), true); //          fixe le MAX à T
    g.breakerRecordError(A, D, T - 1000); //                  tempête sous horloge RECULÉE
    assert.equal(g.breakerAllows(A, D, T - 1000), false, 'reopenAfter=0 : un recul ne RÉ-OUVRE pas');
    assert.equal(g.breakerAllows(A, D, T), true, '…et à l\'instant MAX, reopenAfter=0 ré-ouvre bien');
  }

  // LES QUATRE instants stockés, sous la MÊME anomalie (observation, puis recul) — le
  // balayage FRÈRE, pour que le prochain instant ajouté au module se heurte à cette loi.
  {
    const g = G(REG_O);
    g.submit('user', { tag: 'SetShape', appId: A, domaine: D, shape: { ceilBytesPerSec: 1, burstBytes: 100 } }, T);
    assert.equal(g.shapeAllows(A, D, 100, T), true); //  vide le seau
    assert.equal(g.shapeAllows(A, D, 100, T - REOPEN), false, 'shapes.lastMs : un recul ne MINTE aucun jeton');
  }
  {
    const g = G(REG_O);
    g.submit('user', { tag: 'SetRateLimit', domaine: D, perSec: 1 }, T);
    assert.equal(g.rateAllows(D, T), true);
    assert.equal(g.rateAllows(D, T - REOPEN), false, 'rates.win : un recul ne REMET PAS le compteur');
  }
  {
    const g = G(REG_O);
    g.submit('user', { tag: 'SetBreaker', appId: A, domaine: D, breaker: { errWindowMs: 1000, errMax: 2, reopenAfterMs: REOPEN } }, T);
    g.breakerRecordError(A, D, T);
    g.breakerRecordError(A, D, T - REOPEN); //  une erreur RECULÉE au milieu de la fenêtre
    g.breakerRecordError(A, D, T);
    assert.equal(g.breakerAllows(A, D, T), false, 'breakers.win : un recul n\'EFFACE PAS le compte d\'erreurs');
  }
});

// ════════════════════════════════════════════════════════════════════════════════════════
// r23 — BALAYAGE DE MUTATION FRAIS : les gardes ajoutées APRÈS le sweep r4, jamais tuées.
// 257 gardes énumérées, 191 tuées, 74 survivantes → 23 prouvées équivalentes, 47 SANS TEST.
// Le code était correct sur les 47 : ce sont des trous de TEST, et un trou de test est ce
// par quoi un défaut revient (r16 a survécu quinze rounds derrière une classification que
// personne n'exerçait ; r21, derrière une revendication d'équivalence fausse).
// ════════════════════════════════════════════════════════════════════════════════════════

test('govern — r23 : la garde PUBLIQUE refuse les trois classes d\'entrée qui la faisaient passer en allow', () => {
  // Les trois gardes dont le retrait fait basculer le verdict de `refuse` à `allow` sur le
  // point d'entrée de l'anti-escalade — aucune n'était exercée. Les tests r13 ne pouvaient
  // pas les voir : leurs hostiles se résolvaient tous à `null` ou jetaient, si bien que le
  // try/catch de r14 MASQUAIT la garde r13.
  const OUVERT = REG({ isApp: () => true, isDomain: () => true, appOfConn: () => 'app-a' });
  const ROUTEUR = { ownerOf: () => 'app-a', decide: () => true };
  // (a) forme de l'action : un `tag` non-string atteignait le `default` de targetOf, y
  //     résolvait l'appId, et repartait béni
  // …sur une cible ORDINAIRE : viser un privilégié laissait l'anti-boucle refuser de toute
  // façon, si bien que le test passait SANS exercer la garde de forme (vérifié : le mutant
  // survivait). L'isoler exige une cible que rien d'autre ne fait refuser.
  for (const tag of [5, null, undefined, {}, [], true, Symbol.iterator, 1.5, -0]) {
    const v = roleGuard('supervisor', { tag, appId: 'app-a' }, OUVERT);
    assert.equal(v.k, 'refuse', `tag=${lbl(tag)}`);
    assert.ok(v.reason.includes('malformée'), `tag=${lbl(tag)} refusé pour une AUTRE raison : ${v.reason}`);
  }
  for (const a of [null, undefined, 42, 'x', [], Object.create(null), () => 0]) {
    assert.equal(roleGuard('supervisor', a, OUVERT).k, 'refuse', `action=${lbl(a)}`);
  }
  assert.equal(roleGuard('supervisor', { tag: 'PauseApp', appId: 'app-a' }, OUVERT).k, 'allow'); // la forme LÉGALE passe
  // (b) `reqId` hors domaine N12 — un routeur PERMISSIF (qui répond pour toute clé) est ce
  //     qu'il fallait pour l'exercer ; celui des tests r13 rendait null hors de sa carte
  for (const reqId of [0, -1, 1.5, '1', null, undefined, {}, NaN, Infinity]) {
    assert.equal(roleGuard('supervisor', { tag: 'Approve', reqId }, OUVERT, ROUTEUR).k, 'refuse', `reqId=${lbl(reqId)}`);
    assert.equal(roleGuard('supervisor', { tag: 'DenyReq', reqId }, OUVERT, ROUTEUR).k, 'refuse', `DenyReq reqId=${lbl(reqId)}`);
  }
  assert.equal(roleGuard('user', { tag: 'Approve', reqId: 1 }, OUVERT, ROUTEUR).k, 'allow'); // le domaine LÉGAL passe
  // (c) `connId` non-string remis à un collaborateur COERCITIF — le registre des tests
  //     convertissait l'objet et rendait un propriétaire, donc la garde r13 restait muette
  const COERCITIF = REG({ isApp: () => true, appOfConn: (c) => (String(c) === 'c1' ? 'app-a' : null) });
  for (const connId of [{ toString: () => 'c1' }, ['c1'], 5, null, undefined, true]) {
    assert.equal(roleGuard('supervisor', { tag: 'ForceClose', connId }, COERCITIF).k, 'refuse', `connId=${lbl(connId)}`);
  }
  assert.equal(roleGuard('supervisor', { tag: 'ForceClose', connId: 'c1' }, COERCITIF).k, 'allow');
});

test('govern — r23 : les charges RECORD sont gardées sur les CINQ bras (une seule l\'était)', () => {
  // Sans `isObj`, une charge `null` fait JETER `validateGovern` — sur l'en-tête même du
  // module (« 0 throw sur toute entrée objet-plat »). Seul `SetQuota` était épinglé.
  const CHARGES = {
    SetQuota: (v) => ({ tag: 'SetQuota', appId: 'a', quota: v }),
    SetShape: (v) => ({ tag: 'SetShape', appId: 'a', domaine: 'd', shape: v }),
    SetBreaker: (v) => ({ tag: 'SetBreaker', appId: 'a', domaine: 'd', breaker: v }),
    SetMeter: (v) => ({ tag: 'SetMeter', domaine: 'd', meter: v }),
    SetSceneBudget: (v) => ({ tag: 'SetSceneBudget', appId: 'a', scene: v }),
    SetSchedule: (v) => ({ tag: 'SetSchedule', appId: 'a', domaine: 'd', schedule: v }),
  };
  for (const [tag, faire] of Object.entries(CHARGES)) {
    for (const v of [null, undefined, 42, 'x', true, [], Object.create(null), () => 0]) {
      let r;
      assert.doesNotThrow(() => { r = validateGovern(faire(v)); }, `${tag} charge=${lbl(v)}`);
      assert.ok('err' in r, `${tag} charge=${lbl(v)} ACCEPTÉE`);
    }
  }
  // …et une charge ARRAY portant les bons indices n'est pas un record (isObj exclut Array)
  assert.ok('err' in validateGovern({ tag: 'SetShape', appId: 'a', domaine: 'd', shape: Object.assign([], { ceilBytesPerSec: 1, burstBytes: 1 }) }));
  assert.ok('err' in validateGovern([]));
  assert.ok('err' in validateGovern({ tag: 'SetQuota', appId: 'a', quota: Object.assign([], { bytesPerSec: 1, totalBytes: 1, maxConns: 1, msgRate: 1 }) }));
});

test('govern — r23 : les bornes HAUTES déclarées (A12) refusent VRAIMENT, et la raison RENDUE est bornée', () => {
  // Sept bornes déclarées n'étaient exercées que du côté ACCEPTANT : un `maxTps` de 1e12
  // était FORWARDÉ, un `ceilBytesPerSec` de 1e300 APPLIQUÉ, un `cap` de compteur non
  // numérique ARMÉ (et `meterState` rendait alors `{spent: 1e9, cap: 'x'}`, disjoncteur de
  // coût qui ne se déclenche jamais).
  const hors = [
    ['SetTickQuota', { tag: 'SetTickQuota', appId: 'a', maxTps: RATE_CAP + 1 }],
    ['SetTickQuota', { tag: 'SetTickQuota', appId: 'a', maxTps: 1e12 }],
    ['SetRateLimit', { tag: 'SetRateLimit', domaine: 'd', perSec: RATE_CAP + 1 }],
    ['SetShape', { tag: 'SetShape', appId: 'a', domaine: 'd', shape: { ceilBytesPerSec: 1e300, burstBytes: 1 } }],
    ['SetShape', { tag: 'SetShape', appId: 'a', domaine: 'd', shape: { ceilBytesPerSec: 1, burstBytes: 1e300 } }],
    ['SetBreaker', { tag: 'SetBreaker', appId: 'a', domaine: 'd', breaker: { errWindowMs: 1, errMax: 0, reopenAfterMs: DURATION_CAP + 1 } }],
    ['SetBreaker', { tag: 'SetBreaker', appId: 'a', domaine: 'd', breaker: { errWindowMs: DURATION_CAP + 1, errMax: 0, reopenAfterMs: 1 } }],
    ['SetBreaker', { tag: 'SetBreaker', appId: 'a', domaine: 'd', breaker: { errWindowMs: 1, errMax: 1.5, reopenAfterMs: 1 } }],
    ['SetBreaker', { tag: 'SetBreaker', appId: 'a', domaine: 'd', breaker: { errWindowMs: 0, errMax: 0, reopenAfterMs: 1 } }], // errWindowMs ≥ 1
    ['SetMeter', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'r', costPerUnit: 1, cap: 'x' } }],
    ['SetMeter', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'r', costPerUnit: 'x', cap: 1 } }],
    ['SetMeter', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'r'.repeat(UNIT_LEN + 1), costPerUnit: 1, cap: 1 } }],
    ['SetSchedule', { tag: 'SetSchedule', appId: 'a', domaine: 'd', schedule: { tag: 'Window', sinceMs: 0, toMs: 'x' } }],
    ['SetSchedule', { tag: 'SetSchedule', appId: 'a', domaine: 'd', schedule: { tag: 'Window', sinceMs: 'x', toMs: 1 } }],
    ['SetSceneBudget', { tag: 'SetSceneBudget', appId: 'a', scene: { maxDrawOps: 1.5, maxInstances: 1 } }],
    ['Relaunch', { tag: 'Relaunch', appId: 'a', snap: -1 }],
    ['RevokeCap', { tag: 'RevokeCap', appId: 'a', capRef: 'c'.repeat(CAP_REF_LEN + 1) }],
  ];
  for (const [tag, a] of hors) assert.ok('err' in validateGovern(a), `${tag} : ${JSON.stringify(a).slice(0, 90)} ACCEPTÉ`);
  //  …et rien de tout cela n'atteint le plan d'affichage ni l'état armé
  const g = G(REG({ isApp: () => true, isDomain: () => true }));
  assert.equal(g.submit('user', { tag: 'SetTickQuota', appId: 'a', maxTps: 1e12 }, 1).k, 'refused');
  assert.equal(g.submit('user', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'r', costPerUnit: 1, cap: 'x' } }, 1).k, 'refused');
  assert.equal(g.meterState('d'), null);
  // TAG_LEN : la raison RENDUE À L'APPELANT est bornée (le `clip` ne borne que le JOURNAL —
  // le bras `default` interpolait `t` brut, 5053 chars mesurés pour un tag de 5000)
  const v = validateGovern({ tag: 'X'.repeat(5000), appId: 'a' });
  assert.ok('err' in v && v.err[0].length < 200, `raison de ${'err' in v ? v.err[0].length : '?'} chars`);
});

test('govern — r23 : le registre est vérifié AU CONSTRUCTEUR pour ses SIX méthodes (une seule l\'était)', () => {
  // « jamais un throw différé » (N12-r2) : un registre SANS `appOfConn` construisait un
  // gouverneur et jetait au premier ForceClose. Seules `capsOf` et `isDomain` étaient testées.
  for (const m of ['isApp', 'isLayoutManager', 'capsOf', 'appOfConn', 'allApps', 'isDomain']) {
    const partiel = { ...REG() };
    delete partiel[m];
    assert.ok('err' in makeGovernor(partiel), `registre sans ${m} : construction ACCEPTÉE`);
    assert.equal(roleGuard('user', { tag: 'PauseApp', appId: 'app-a' }, partiel).k, 'refuse', `garde publique sans ${m}`);
    //  …et une méthode présente mais NON appelable ne vaut pas mieux
    assert.ok('err' in makeGovernor({ ...REG(), [m]: 'pas-une-fonction' }), `${m} non-fonction`);
  }
  assert.ok('ok' in makeGovernor(REG()));
});

test('govern — r23 : le disjoncteur ne se PROLONGE pas lui-même, et les peeks sont fail-closed', () => {
  const OUVERT = REG({ isApp: () => true, isDomain: () => true });
  // Sans `b.openedAtMs !== null`, chaque erreur ré-estampille l'ouverture : la coupure
  // s'étend SANS BORNE tant que le flux d'erreurs dure — §8.4 dit « ré-ouvre APRÈS
  // reopenAfter », pas « après la dernière erreur ».
  {
    const g = G(OUVERT);
    g.submit('user', { tag: 'SetBreaker', appId: 'a', domaine: 'd', breaker: { errWindowMs: 10_000, errMax: 0, reopenAfterMs: 1000 } }, 0);
    g.breakerRecordError('a', 'd', 0); //     ouvre à 0
    for (const t of [200, 400, 600, 800, 999]) g.breakerRecordError('a', 'd', t); //  ne prolongent RIEN
    assert.equal(g.breakerAllows('a', 'd', 999), false);
    assert.equal(g.breakerAllows('a', 'd', 1000), true, 'la coupure a été PROLONGÉE par des erreurs postérieures');
  }
  // Les trois peeks et leurs jumeaux COMMIT s'accordent aussi sur les entrées MALFORMÉES —
  // la propriété permanente peek≡commit ne balayait que des `n`/`nowMs` bien formés.
  {
    const g = G(OUVERT);
    g.submit('user', { tag: 'SetShape', appId: 'a', domaine: 'd', shape: { ceilBytesPerSec: 100, burstBytes: 100 } }, 0);
    g.submit('user', { tag: 'SetRateLimit', domaine: 'd', perSec: 5 }, 0);
    g.submit('user', { tag: 'SetMeter', domaine: 'd', meter: { unit: 'r', costPerUnit: 1, cap: 100 } }, 0);
    g.submit('user', { tag: 'SetBreaker', appId: 'a', domaine: 'd', breaker: { errWindowMs: 1000, errMax: 5, reopenAfterMs: 1000 } }, 0);
    // deux DOMAINES distincts, à ne pas confondre : un VOLUME est un fini 0..BYTES_CAP
    // (donc -1 et 1e300 sont malformés), un INSTANT est n'importe quel fini (donc -1 et
    // 1e300 sont LÉGAUX — le temps injecté n'a ni origine ni borne imposées).
    for (const n of [-1, NaN, Infinity, -Infinity, '5', null, undefined, {}, 1e300, -0.5]) {
      assert.equal(g.wouldShape('a', 'd', n, 0), false, `wouldShape n=${lbl(n)}`);
      assert.equal(g.shapeAllows('a', 'd', n, 0), false, `shapeAllows n=${lbl(n)}`);
      assert.equal(g.wouldMeter('d', n), false, `wouldMeter units=${lbl(n)}`);
      assert.equal(g.meterCharge('d', n), false, `meterCharge units=${lbl(n)}`);
    }
    for (const t of [NaN, Infinity, -Infinity, '5', null, undefined, {}, []]) {
      assert.equal(g.wouldShape('a', 'd', 1, t), false, `wouldShape now=${lbl(t)}`);
      assert.equal(g.shapeAllows('a', 'd', 1, t), false, `shapeAllows now=${lbl(t)}`);
      assert.equal(g.wouldRate('d', t), false, `wouldRate now=${lbl(t)}`);
      assert.equal(g.rateAllows('d', t), false, `rateAllows now=${lbl(t)}`);
      assert.equal(g.breakerAllows('a', 'd', t), false, `breakerAllows now=${lbl(t)}`);
      assert.equal(g.scheduleAllowsAt('a', 'd', t), false, `scheduleAllowsAt now=${lbl(t)}`);
      assert.doesNotThrow(() => g.breakerRecordError('a', 'd', t));
    }
    //  …et un instant NÉGATIF ou ÉNORME reste légal (il ne relâche ni ne bloque rien)
    assert.equal(g.wouldShape('a', 'd', 1, -1), true);
    assert.equal(g.wouldShape('a', 'd', 1, 1e300), true);
    //  …et rien de tout cela n'a débité quoi que ce soit
    assert.equal(g.meterState('d').spent, 0);
    assert.equal(g.wouldShape('a', 'd', 100, 0), true);
  }
});

test('govern — r23 : les invariants du JOURNAL et des collections rendues', () => {
  const OUVERT = REG({ isApp: () => true, isDomain: () => true });
  // (a) un `nowMs` malformé ne met JAMAIS un NaN dans le journal — une entrée d'audit dont
  //     l'horodatage est NaN n'est comparable à rien, donc inexploitable par un auditeur.
  {
    const g = G(OUVERT);
    for (const bad of [NaN, Infinity, -Infinity, 'x', null, undefined, {}]) {
      g.submit('user', { tag: 'PauseApp', appId: 'a' }, bad);
    }
    for (const e of g.drainAudit()) {
      assert.equal(Number.isFinite(e.tsMs), true, `tsMs=${e.tsMs}`);
      assert.equal(e.tsMs, 0);
      assert.equal(e.verdict, 'refused');
    }
  }
  // (b) UNE SEULE entrée perdue est gravée — sinon la perte est silencieuse ET DÉFINITIVE
  //     (le marqueur ne se redéclencherait jamais pour elle).
  {
    const g = G(OUVERT);
    for (let i = 0; i < AUDIT_CAP; i++) g.submit('supervisor', { tag: 'PauseApp', appId: 'a' }, i);
    g.submit('supervisor', { tag: 'PauseApp', appId: 'a' }, AUDIT_CAP); //  la 1re perdue
    const j = g.drainAudit();
    assert.equal(j.length, AUDIT_CAP + 1);
    assert.equal(j[j.length - 1].tag, 'auditOverflow');
    assert.ok(j[j.length - 1].detail.startsWith('1 entrée'), j[j.length - 1].detail);
    //  …et le marqueur ne se REDÉCLENCHE pas au drain suivant
    assert.equal(g.drainAudit().length, 0);
  }
  // (c) tout ce que le module REND est gelé — un appelant ne réécrit pas l'état vivant
  {
    const g = G(OUVERT);
    g.submit('user', { tag: 'PauseApp', appId: 'a' }, 1);
    assert.throws(() => g.drainAudit().push({}), TypeError);
    const c = g.counters();
    c.applied = 999999;
    assert.notEqual(g.counters().applied, 999999, 'counters() rend un ALIAS du compteur vivant');
    assert.throws(() => PRIVILEGED_CAPS.push('net:tout'), TypeError); //  lu À L'EXÉCUTION par les 2 prédicats
    const k = G(REG()).submit('supervisor', { tag: 'KillSwitch' }, 1);
    assert.throws(() => k.effects[0].except.push('lm'), TypeError); //  le PÉRIMÈTRE remis à l'hôte
  }
});

test('govern — r23 : le PÉRIMÈTRE d\'exemption est fail-closed sur un registre hors contrat', () => {
  // `allApps()` hors contrat : le périmètre n'est pas calculable, donc VIDE — et non une
  // exemption inventée. La garde était le seul écart entre `allowExcept` et `refuse`.
  for (const rep of ['pas-un-tableau', null, undefined, 42, {}, new Set(['lm'])]) {
    const v = roleGuard('supervisor', { tag: 'KillSwitch' }, REG({ allApps: () => rep }));
    assert.equal(v.k, 'allowExcept', lbl(rep));
    assert.deepEqual([...v.excluded], [], `périmètre INVENTÉ pour allApps=${lbl(rep)}`);
  }
  // …et un identifiant hors borne ne PART PAS dans l'effet remis à l'hôte (classe r6 :
  // la réponse d'un collaborateur atterrit dans un effet ET dans le journal)
  const long = 'x'.repeat(APP_ID_LEN + 100);
  const v = roleGuard('supervisor', { tag: 'KillSwitch' }, REG({
    allApps: () => [long, 'lm'], isLayoutManager: (i) => i === 'lm' || i === long,
  }));
  assert.deepEqual([...v.excluded], ['lm'], 'un appId non borné est parti dans le périmètre');
});
