// src/flux/net/telemetry.test.mjs — N14 : la télémétrie (§8.3) — deux familles disjointes
// par statut d'ORACLE, les deux portes jamais divergentes, projection en liste blanche
// (métadonnées seules), anneau LOD borné/déterministe, isolation per-app stricte.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIELD_FAMILY, FIELDS, COUNTED_PATHS, MEASURED_PATHS, CONN_COUNTED_PATHS, CONN_MEASURED_PATHS, familyOf,
  buildSnapshot, makeClassedReader, presentationRead, seriesPoint,
  makeTelemetryRing, viewFor, CAP_OBSERVE, CAP_GOVERN, CONN_MEASURED_BLOCK, recordOf,
  APP_ID_LEN, CONN_ID_LEN, DOMAIN_LEN, RING_FINE_CAP, RING_COARSE_CAP, DECIM_CAP,
} from './telemetry.ts';
// r15 : l'oracle du domaine de l'estampille est la VRAIE chaîne amont, pas une constante.
import { makeMembrane } from './membrane.ts';
import { buildGrantNet, makeBudget } from './grant.ts';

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
// 56 tuées. Les 4 survivantes de CE module sont PROUVÉES sémantiquement équivalentes :
//   • `isObj(budgetUse)` / `isObj(dataQuality)` — les retirer laisse la boucle de champs
//     s'exécuter sur un local VIDE (la lecture unique ne remplit `buV`/`dqV` que si le
//     record est un objet) : les 3 (resp. 5) gardes de champ échouent alors et l'instantané
//     est refusé pareil. Même VERDICT, message différent.
//   • la garde de trou de `seriesPoint` et le second étage `num()` — INATTEIGNABLES : seul
//     un objet INSCRIT au registre franchit `isSnapshot`, l'inscription n'a lieu qu'après
//     validation, et le GEL interdit d'altérer les valeurs ensuite. On les garde (coût nul,
//     défense en couches) ; l'équivalence est CONDITIONNÉE à l'attestation + au gel, que
//     les tests r3 tuent directement.
// Ne pas les re-reporter comme trous de test.
const okOf = (r) => { if (!('ok' in r)) assert.fail('attendu ok: ' + JSON.stringify(r.err)); return r.ok; };
/** Étiquette SÛRE : `String(Object.create(null))` jette (aucun toString hérité) — un
 * message de test ne doit pas faire échouer le test qu'il décrit. */
const lbl = (v) => { try { return String(v); } catch { return Object.prototype.toString.call(v); } };
const IN = (o = {}) => ({
  connId: 'c1', appId: 'app-a', domaine: 'api.exchange.com', profil: 'Stream', state: 'Ready',
  bytesIn: 1000, bytesOut: 250, msgs: 42, errors: 1, reconnects: 2, openedAtMs: 1_700_000_000_000,
  budgetUse: { bytesPct: 0.5, connsPct: 0.25, msgPct: 0 },
  dataQuality: { lateDropped: 3, gapsDetected: 0, ticksRejected: 1, decodeErrors: 7, schemaMismatches: 0 },
  measured: { byteRate: 12.5, msgRate: 3.5, stalenessBars: 0, queueDepth: 9 },
  ...o,
});
const SNAP = (o = {}) => okOf(buildSnapshot(IN(o)));

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. La table SSOT + les DEUX portes — la loi §8.3 rendue structurelle
// ════════════════════════════════════════════════════════════════════════════════════════

test('télémétrie — la table de familles est l\'UNIQUE SSOT : partition exacte, totale, hasOwn (jamais le prototype)', () => {
  const tous = Object.keys(FIELD_FAMILY);
  // partition : comptés ⊎ mesurés = la table entière, sans recouvrement ni reste
  assert.equal(COUNTED_PATHS.length + MEASURED_PATHS.length, tous.length);
  assert.equal(new Set([...COUNTED_PATHS, ...MEASURED_PATHS]).size, tous.length);
  for (const p of COUNTED_PATHS) assert.equal(familyOf(p), 'counted');
  for (const p of MEASURED_PATHS) assert.equal(familyOf(p), 'measured');
  // les 4 champs device-variables NOMMÉS par §8.3 sont mesurés…
  for (const m of ['byteRate', 'msgRate', 'queueDepth', 'stalenessBars']) assert.equal(familyOf(m), 'measured', m);
  // …et `openedAtMs` avec eux (r16) : §8.3 pose la loi en ÉNUMÉRATION FERMÉE — « un
  // déclencheur CLASSÉ ne lit qu'un COMPTE ou un RATIO-de-budget server-reproductible » — et
  // une ESTAMPILLE n'est ni l'un ni l'autre (le record du design l'écrit `openedAt: time`
  // quand tout compté y est `num`, et n'annote « byte-identiques → net:source » que sur
  // bytesIn/bytesOut et dataQuality.*). Le classer compté servait à l'oracle la lecture
  // BRUTE de l'horloge hôte pendant que sa DÉRIVÉE `stalenessBars` était refusée.
  assert.deepEqual([...CONN_MEASURED_PATHS].sort(), ['byteRate', 'msgRate', 'openedAtMs', 'queueDepth', 'stalenessBars']);
  // …mais il reste au SOMMET du record (§8.3 l'y déclare, REQUIS) — le bloc `measured`
  // OPTIONNEL n'en porte que quatre : la FORME du record ne suit pas la décision d'ORACLE.
  assert.deepEqual([...CONN_MEASURED_BLOCK].sort(), ['byteRate', 'msgRate', 'queueDepth', 'stalenessBars']);
  // §8.3 classe AUSSI les champs PaneTelemetry — la table les porte (le déclencheur canonique
  // du design, « drawOps > plafond », doit être recevable), et le champ `rec` dit lequel des
  // deux records les porte : un instantané de CONNEXION n'a pas de drawOps.
  assert.deepEqual([...CONN_COUNTED_PATHS].filter((p) => FIELDS[p].rec !== 'conn'), []);
  assert.equal(familyOf('drawOps'), 'counted'); //   §8.3 famille (i) — REJOUABLE
  assert.equal(familyOf('instances'), 'counted');
  assert.equal(familyOf('msgCount'), 'counted');
  for (const m of ['cpuPct', 'gpuPct', 'lastFrameMs', 'ram']) assert.equal(familyOf(m), 'measured', m); // famille (ii) — JAMAIS l'oracle
  assert.equal(new Set(Object.values(FIELDS).map((f) => f.rec)).size, 2); //  exactement deux records
  // r22 : la loi « un mesuré, un comptable » est vérifiée sur TOUS les mesurés, plus
  // seulement sur les deux qui la satisfont — l'énumération qui « prouvait » l'universelle
  // en codant en dur ses instances satisfaisantes était exactement la classe r21. Un mesuré
  // NEUF doit désormais déclarer son comptable OU être inscrit ORPHELIN ; et un orphelin
  // n'est pas un défaut mais un fait à porter — aucune route server-reproductible n'existe
  // pour lui, donc une politique §8.5 sur ce champ exige un CHAMP COMPTÉ NEUF, jamais un
  // reclassement (l'erreur r16 à l'envers).
  const COMPTABLE = {
    msgRate: ['msgs'], byteRate: ['bytesIn', 'bytesOut'], //  les DEUX couples réels
    openedAtMs: [], stalenessBars: [], queueDepth: [], //      orphelins ASSUMÉS (conn)
    cpuPct: [], gpuPct: [], lastFrameMs: [], ram: [], //       orphelins ASSUMÉS (pane)
  };
  assert.deepEqual([...MEASURED_PATHS].sort(), Object.keys(COMPTABLE).sort(),
    'un mesuré NEUF doit déclarer ici son comptable, ou son orphelinat');
  for (const [mes, cpts] of Object.entries(COMPTABLE)) {
    assert.equal(familyOf(mes), 'measured', mes);
    for (const c of cpts) assert.equal(familyOf(c), 'counted', `${mes} -> ${c}`);
  }
  //  …et les ratios de budget, la SECONDE route rejouable de §8.5, sont bien comptés
  for (const r of ['budgetUse.bytesPct', 'budgetUse.connsPct', 'budgetUse.msgPct']) assert.equal(familyOf(r), 'counted', r);
  // TOTAL + fail-closed : hors table, forgé, hérité ⇒ null (aucune porte ne s'ouvre)
  for (const bad of ['inconnu', 'toString', 'constructor', '__proto__', '', 42, null, undefined, {}, []]) {
    assert.equal(familyOf(bad), null, String(bad));
  }
});

test('télémétrie — les DEUX portes lisent la MÊME table : classedRead ⟺ counted ⟺ seriesPoint (jamais de divergence)', () => {
  const s = SNAP();
  const cr = makeClassedReader();
  const enSeries = new Set(seriesPoint(s).map((p) => p.path));
  // propriété PHARE : pour CHAQUE chemin de la table, les trois verdicts coïncident
  for (const path of Object.keys(FIELD_FAMILY)) {
    const porte = FIELDS[path].rec === 'conn'; //  ce record-ci porte-t-il le champ ?
    const compte = familyOf(path) === 'counted';
    assert.equal(cr.read(s, path) !== null, compte && porte, `classedRead(${path})`);
    assert.equal(enSeries.has(path), compte && porte, `seriesPoint(${path})`);
    // la lecture PRÉSENTATION voit les DEUX familles — mais pas un champ d'un AUTRE record
    assert.equal(presentationRead(s, path) !== null, porte, `presentationRead(${path})`);
  }
  // un chemin PaneTelemetry est CLASSÉ (la porte l'accepte) mais ABSENT d'un instantané de
  // connexion : la lecture rend null sans que ce soit un refus de famille
  assert.equal(familyOf('drawOps'), 'counted');
  assert.equal(cr.read(s, 'drawOps'), null);
  // et la valeur rendue est bien CELLE du champ (pas un placeholder)
  assert.equal(cr.read(s, 'bytesIn'), 1000);
  assert.equal(cr.read(s, 'budgetUse.bytesPct'), 0.5);
  assert.equal(cr.read(s, 'dataQuality.decodeErrors'), 7);
  assert.equal(presentationRead(s, 'byteRate'), 12.5);
});

test('télémétrie — un déclencheur CLASSÉ ne tire JAMAIS sur un device-variable : refus + COMPTE (jamais silencieux)', () => {
  const cr = makeClassedReader();
  const s = SNAP();
  for (const m of MEASURED_PATHS) assert.equal(cr.read(s, m), null, m);
  assert.equal(cr.counters().measuredRefused, MEASURED_PATHS.length); // la tentative est OBSERVABLE
  assert.equal(cr.counters().reads, 0);
  // hors table / forgé / instantané malformé : trois compteurs DISTINCTS (l'oracle du test
  // doit distinguer les trois lois — sinon un mutant échangerait deux refus sans être vu)
  assert.equal(cr.read(s, 'byteRateXX'), null);
  assert.equal(cr.counters().unknownPath, 1);
  for (const bad of [null, 42, 'x', {}, { budgetUse: {} }, []]) assert.equal(cr.read(bad, 'bytesIn'), null, String(bad));
  assert.equal(cr.counters().malformed, 6);
  assert.equal(cr.counters().reads, 0); // aucune de ces tentatives n'a compté pour une lecture
  // une lecture LÉGITIME compte, elle
  assert.equal(cr.read(s, 'msgs'), 42);
  assert.equal(cr.counters().reads, 1);
});

test('télémétrie — seriesPoint : chemins comptés SEULS, ORDRE STABLE (I7 byte-identique), refus d\'un forgé', () => {
  const s = SNAP();
  const a = seriesPoint(s), b = seriesPoint(s);
  assert.deepEqual(a, b); //                                   déterminisme
  assert.deepEqual(a.map((p) => p.path), [...CONN_COUNTED_PATHS]); // ordre = celui de la table
  for (const p of a) assert.equal(MEASURED_PATHS.includes(p.path), false); // aucun device-variable
  assert.equal(a.length, CONN_COUNTED_PATHS.length);
  // un instantané FORGÉ ne devient jamais une Series (elle ne porte pas de trou)
  for (const bad of [null, 42, {}, { connId: 'c', appId: 'a', budgetUse: {}, dataQuality: {} }]) assert.equal(seriesPoint(bad), null, String(bad));
  // …y compris s'il ment sur UN seul compté (le null de rawRead se propage en refus TOTAL)
  const troue = { ...s, budgetUse: { bytesPct: 0.5, connsPct: 0.25 } }; // msgPct absent
  assert.equal(seriesPoint({ ...troue, measured: s.measured }), null);
  // Défense EN COUCHES du bord de lecture : `isSnapshot` prouve que le déréférencement est
  // SÛR, la garde numérique prouve que la valeur EN EST une. Sans la seconde, un compté
  // ABSENT/NaN d'un instantané forgé rendait `undefined` — ni un nombre ni le `null` du
  // contrat : un TROU entrait dans la Series et un déclencheur comparait de l'undefined.
  const cr = makeClassedReader();
  for (const trou of [undefined, NaN, Infinity, -Infinity, '0.5', null, {}]) {
    const forge = { ...s, budgetUse: { ...s.budgetUse, msgPct: trou } };
    assert.equal(seriesPoint(forge), null, `series ${String(trou)}`);
    assert.equal(cr.read(forge, 'budgetUse.msgPct'), null, `classed ${String(trou)}`);
    assert.equal(presentationRead(forge, 'budgetUse.msgPct'), null, `présentation ${String(trou)}`);
  }
  // un MESURÉ absent/NaN rend null lui aussi (le contrat est number|null des deux côtés)
  assert.equal(presentationRead({ ...s, measured: { ...s.measured, byteRate: NaN } }, 'byteRate'), null);
  assert.equal(presentationRead({ ...s, measured: {} }, 'queueDepth'), null);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. buildSnapshot — attestation des comptés, tolérance des mesurés, LISTE BLANCHE
// ════════════════════════════════════════════════════════════════════════════════════════

test('télémétrie — instantané : comptés REQUIS et attestés (jamais un 0 fabriqué), discriminants clos fail-closed', () => {
  assert.equal(okOf(buildSnapshot(IN())).bytesIn, 1000);
  assert.equal(okOf(buildSnapshot(IN({ bytesIn: Number.MAX_SAFE_INTEGER }))).bytesIn, Number.MAX_SAFE_INTEGER); // borne haute PILE légale
  assert.equal(2 ** 53 === 2 ** 53 + 1, true); // …et au-delà, l'entier n'est plus distinguable de son successeur
  // chaque compté, un par un : malformé ⇒ REFUS de l'instantané entier
  for (const k of ['bytesIn', 'bytesOut', 'msgs', 'errors', 'reconnects']) {
    for (const bad of [-1, 1.5, NaN, Infinity, '5', null, undefined, {}, [], 2n, 2 ** 53, 2 ** 53 + 2, 1e300]) { // r12 : la borne HAUTE aussi — au-delà de MAX_SAFE_INTEGER, n et n+1 sont le MÊME double, donc la Series ne serait plus byte-identique (§8.3)
      const r = buildSnapshot(IN({ [k]: bad }));
      assert.ok('err' in r && r.err[0].includes(k), `${k}=${String(bad)}`);
    }
  }
  // r15 : `openedAtMs` est une ESTAMPILLE, pas un compteur — son domaine est celui de son
  // PRODUCTEUR (isFin), et il refuse tout ce qui n'est pas un nombre fini.
  for (const bad of [NaN, Infinity, -Infinity, '5', null, undefined, {}, [], 2n]) {
    const r = buildSnapshot(IN({ openedAtMs: bad }));
    assert.ok('err' in r && r.err[0].includes('openedAtMs'), `openedAtMs=${String(bad)}`);
  }
  // ratios : bornés 0..1 aux DEUX faces (un pourcentage > 1 n'est pas un ratio)
  for (const k of ['bytesPct', 'connsPct', 'msgPct']) {
    for (const bad of [-0.01, 1.01, NaN, Infinity, '0.5', null]) {
      assert.ok('err' in buildSnapshot(IN({ budgetUse: { bytesPct: 0.5, connsPct: 0.5, msgPct: 0.5, [k]: bad } })), `${k}=${String(bad)}`);
    }
    assert.ok('ok' in buildSnapshot(IN({ budgetUse: { bytesPct: 0, connsPct: 1, msgPct: 0.5, [k]: 0 } }))); // 0 et 1 PILE légaux
  }
  for (const k of ['lateDropped', 'gapsDetected', 'ticksRejected', 'decodeErrors', 'schemaMismatches']) {
    const dq = { lateDropped: 0, gapsDetected: 0, ticksRejected: 0, decodeErrors: 0, schemaMismatches: 0, [k]: -1 };
    assert.ok('err' in buildSnapshot(IN({ dataQuality: dq })), k);
  }
  // discriminants CLOS confrontés à leur set ENTIER
  for (const p of ['Fetch', 'Stream', 'Source']) assert.ok('ok' in buildSnapshot(IN({ profil: p })));
  for (const st of ['Connecting', 'Ready', 'Resuming', 'Down', 'Revoked']) assert.ok('ok' in buildSnapshot(IN({ state: st })));
  for (const bad of ['fetch', 'Tcp', '', null, 42, {}]) assert.ok('err' in buildSnapshot(IN({ profil: bad })), String(bad));
  for (const bad of ['ready', '', null, 42]) assert.ok('err' in buildSnapshot(IN({ state: bad })), String(bad));
  // r5 : 'Idle' est le 6ᵉ inhabitant de SessionState (N11) et §8.3 n'en liste que cinq — le
  // TYPE le dit désormais (`ReportedState`) au lieu de promettre SessionState puis d'en
  // refuser un membre à l'exécution. Un hôte qui passait `session.state()` perdait
  // l'instantané ENTIER (la famille comptée est tout-ou-rien) dès qu'un flux était déclaré
  // mais pas encore composé. Le refus RESTE (une session sans connexion n'a rien à décrire),
  // mais il est maintenant visible à la compilation.
  assert.ok('err' in buildSnapshot(IN({ state: 'Idle' })));
  // étiquettes : bornes A12 aux deux faces
  assert.ok('ok' in buildSnapshot(IN({ connId: 'c'.repeat(CONN_ID_LEN), appId: 'a'.repeat(APP_ID_LEN), domaine: 'd'.repeat(DOMAIN_LEN) })));
  assert.ok('err' in buildSnapshot(IN({ connId: 'c'.repeat(CONN_ID_LEN + 1) })));
  assert.ok('err' in buildSnapshot(IN({ appId: 'a'.repeat(APP_ID_LEN + 1) })));
  assert.ok('err' in buildSnapshot(IN({ domaine: 'd'.repeat(DOMAIN_LEN + 1) })));
  for (const bad of ['', null, 42, {}, []]) assert.ok('err' in buildSnapshot(IN({ connId: bad })), String(bad));
  // totalité : 0 throw sur n'importe quel objet plat
  for (const bad of [null, undefined, 42, 'x', [], {}, Object.create(null)]) assert.doesNotThrow(() => buildSnapshot(bad));
  assert.ok('err' in buildSnapshot({}));
  // budgetUse/dataQuality manquants ou non-record
  for (const bad of [null, 42, 'x', []]) {
    assert.ok('err' in buildSnapshot(IN({ budgetUse: bad })), String(bad));
    assert.ok('err' in buildSnapshot(IN({ dataQuality: bad })), String(bad));
  }
});

test('télémétrie — mesurés OPTIONNELS : malformés ⇒ null (présentation dégradée), JAMAIS un refus d\'instantané', () => {
  // bloc absent / non-record ⇒ les 4 nulles, mais l'instantané EXISTE (l'affichage n'est pas l'oracle)
  for (const m of [undefined, null, 42, 'x', []]) {
    const s = okOf(buildSnapshot(IN({ measured: m })));
    assert.deepEqual(s.measured, { byteRate: null, msgRate: null, stalenessBars: null, queueDepth: null }, String(m));
  }
  // champ par champ : un mesuré pourri devient null, les autres SURVIVENT (pas de contagion)
  const s = okOf(buildSnapshot(IN({ measured: { byteRate: -1, msgRate: NaN, stalenessBars: 5, queueDepth: 'x' } })));
  assert.deepEqual(s.measured, { byteRate: null, msgRate: null, stalenessBars: 5, queueDepth: null });
  // 0 est une mesure LÉGALE (≠ absente) — la distinction compte pour l'affichage
  assert.equal(okOf(buildSnapshot(IN({ measured: { byteRate: 0, msgRate: 0, stalenessBars: 0, queueDepth: 0 } }))).measured.byteRate, 0);
  // et un mesuré null ne casse JAMAIS la Series (elle ne lit que les comptés)
  assert.equal(seriesPoint(okOf(buildSnapshot(IN({ measured: null })))).length, CONN_COUNTED_PATHS.length);
});

test('télémétrie — MÉTADONNÉES SEULES : la projection est une LISTE BLANCHE, jamais un spread (aucune charge utile ne transite)', () => {
  // une entrée qui porte une charge utile (le cas que §8.3 interdit de laisser fuir)
  const s = okOf(buildSnapshot(IN({
    payload: 'SECRET-DES-AUTRES', body: new Uint8Array([1, 2, 3]), headers: { authorization: 'Bearer x' },
    __proto__: { injecte: 1 },
  })));
  assert.deepEqual(Object.keys(s).sort(), [
    'appId', 'budgetUse', 'bytesIn', 'bytesOut', 'connId', 'dataQuality', 'domaine',
    'errors', 'measured', 'msgs', 'openedAtMs', 'profil', 'reconnects', 'state',
  ]);
  assert.equal('payload' in s, false);
  assert.equal('body' in s, false);
  assert.equal('headers' in s, false);
  assert.equal(s.injecte, undefined);
  // les sous-records aussi sont projetés champ par champ
  const s2 = okOf(buildSnapshot(IN({
    budgetUse: { bytesPct: 0.1, connsPct: 0.1, msgPct: 0.1, fuite: 'X' },
    dataQuality: { lateDropped: 0, gapsDetected: 0, ticksRejected: 0, decodeErrors: 0, schemaMismatches: 0, fuite: 'X' },
    measured: { byteRate: 1, msgRate: 1, stalenessBars: 1, queueDepth: 1, fuite: 'X' },
  })));
  assert.deepEqual(Object.keys(s2.budgetUse).sort(), ['bytesPct', 'connsPct', 'msgPct']);
  assert.deepEqual(Object.keys(s2.dataQuality).sort(), ['decodeErrors', 'gapsDetected', 'lateDropped', 'schemaMismatches', 'ticksRejected']);
  assert.deepEqual(Object.keys(s2.measured).sort(), ['byteRate', 'msgRate', 'queueDepth', 'stalenessBars']);
  // déterminisme I7 : même entrée ⇒ même sortie byte-identique
  assert.equal(JSON.stringify(SNAP()), JSON.stringify(SNAP()));
  // r4 : le jeu de clés est un oracle NÉCESSAIRE mais PAS SUFFISANT — il ne dit rien des
  // VALEURS. On vérifie donc aussi que chaque champ projeté est DANS SON DOMAINE, sur la
  // SORTIE (c'est ce qu'un déclencheur §8.5 lira, et ce qu'une Series promouvra).
  const s3 = SNAP();
  for (const k of ['connId', 'appId', 'domaine', 'profil', 'state']) assert.equal(typeof s3[k], 'string', k);
  for (const k of ['bytesIn', 'bytesOut', 'msgs', 'errors', 'reconnects']) {
    assert.ok(Number.isInteger(s3[k]) && s3[k] >= 0, `${k}=${s3[k]}`);
  }
  assert.ok(Number.isFinite(s3.openedAtMs), `openedAtMs=${s3.openedAtMs}`); // r15 : une estampille, pas un compte
  for (const k of ['bytesPct', 'connsPct', 'msgPct']) {
    assert.ok(Number.isFinite(s3.budgetUse[k]) && s3.budgetUse[k] >= 0 && s3.budgetUse[k] <= 1, `budgetUse.${k}`);
  }
  for (const v of Object.values(s3.dataQuality)) assert.ok(Number.isInteger(v) && v >= 0);
  for (const v of Object.values(s3.measured)) assert.ok(v === null || (Number.isFinite(v) && v >= 0));
  // r4-F1 : LECTURE UNIQUE — une source rendant deux valeurs successives différentes faisait
  // ATTESTER ce que le validateur venait de refuser (mécanisme hors-modèle : accesseur
  // piégé), et l'anneau la RE-projetait à l'identique. La projection lit désormais un LOCAL
  // validé : la promesse « aucun octet de charge utile n'entre » ne dépend plus de la clause.
  let n = 0;
  const bu = { connsPct: 0.1, msgPct: 0.1 };
  Object.defineProperty(bu, 'bytesPct', { enumerable: true, get() { n++; return n === 1 ? 0.5 : 42; } });
  const piege = okOf(buildSnapshot(IN({ budgetUse: bu })));
  assert.equal(piege.budgetUse.bytesPct, 0.5); //  la valeur VALIDÉE, jamais la seconde lecture
  assert.equal(makeClassedReader().read(piege, 'budgetUse.bytesPct'), 0.5);
  let m = 0;
  const cid = {};
  Object.defineProperty(cid, 'toString', { value: () => 'c1' });
  const idPiege = IN();
  Object.defineProperty(idPiege, 'connId', { enumerable: true, get() { m++; return m === 1 ? 'c1' : { payload: 'AUTRUI' }; } });
  const s4 = buildSnapshot(idPiege);
  assert.equal(okOf(s4).connId, 'c1'); //           l'étiquette VALIDÉE, jamais l'objet
  assert.equal(typeof okOf(s4).connId, 'string');
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. L'anneau LOD — borné, décimé, déterministe
// ════════════════════════════════════════════════════════════════════════════════════════

test('anneau LOD — borné fine+coarse, décimation 1-sur-N DÉTERMINISTE, ordre ancien→récent, pertes COMPTÉES', () => {
  const r = okOf(makeTelemetryRing({ fine: 4, coarse: 3, decim: 2 }));
  for (let i = 0; i < 20; i++) assert.equal(r.push(SNAP({ msgs: i })), true);
  // borne DURE : jamais plus que fine+coarse, quoi qu'il entre
  assert.ok(r.size() <= 7, `size=${r.size()}`);
  const snaps = r.snapshots();
  assert.equal(snaps.length, r.size());
  // les `fine` derniers sont en PLEINE résolution et en queue (les plus récents)
  assert.deepEqual(snaps.slice(-4).map((s) => s.msgs), [16, 17, 18, 19]);
  // l'étage grossier ne garde que les rangs ≡ 0 [decim] — 1 sur 2, du plus ancien au plus récent
  assert.deepEqual(snaps.slice(0, -4).map((s) => s.msgs), [10, 12, 14]);
  const c = r.counters();
  assert.equal(c.pushed, 20);
  assert.equal(c.promoted + c.decimated, 16); //   16 sortis du fin
  assert.equal(c.decimated, 8); //                 la moitié jetée (decim=2) — COMPTÉE, jamais muette
  assert.ok(c.evicted > 0); //                     le grossier a lui aussi débordé
  // DÉTERMINISME I7 : deux anneaux nourris de la même suite sont identiques
  const r2 = okOf(makeTelemetryRing({ fine: 4, coarse: 3, decim: 2 }));
  for (let i = 0; i < 20; i++) r2.push(SNAP({ msgs: i }));
  assert.deepEqual(r2.snapshots().map((s) => s.msgs), snaps.map((s) => s.msgs));
  assert.deepEqual(r2.counters(), c);
});

test('anneau LOD — options gardées aux DEUX faces, coarse:0 légal (fin pur), forgé refusé+compté', () => {
  assert.ok('ok' in makeTelemetryRing({ fine: 1, coarse: 0, decim: 2 })); //                bornes basses PILE
  assert.ok('ok' in makeTelemetryRing({ fine: RING_FINE_CAP, coarse: RING_COARSE_CAP, decim: DECIM_CAP })); // hautes PILE
  assert.ok('err' in makeTelemetryRing({ fine: 0, coarse: 1, decim: 2 })); //               fine ≥ 1
  assert.ok('err' in makeTelemetryRing({ fine: RING_FINE_CAP + 1, coarse: 1, decim: 2 }));
  assert.ok('err' in makeTelemetryRing({ fine: 1, coarse: -1, decim: 2 }));
  assert.ok('err' in makeTelemetryRing({ fine: 1, coarse: RING_COARSE_CAP + 1, decim: 2 }));
  assert.ok('err' in makeTelemetryRing({ fine: 1, coarse: 1, decim: 1 })); //               1 ne DÉCIME pas
  assert.ok('err' in makeTelemetryRing({ fine: 1, coarse: 1, decim: DECIM_CAP + 1 }));
  for (const bad of [null, undefined, 42, 'x', [], {}, { fine: 1.5, coarse: 1, decim: 2 }, { fine: NaN, coarse: 1, decim: 2 }]) {
    assert.ok('err' in makeTelemetryRing(bad), String(bad));
  }
  // coarse:0 ⇒ fenêtre glissante pure : tout ce qui sort du fin est DÉCIMÉ (rien promu)
  const pur = okOf(makeTelemetryRing({ fine: 2, coarse: 0, decim: 2 }));
  for (let i = 0; i < 5; i++) pur.push(SNAP({ msgs: i }));
  assert.deepEqual(pur.snapshots().map((s) => s.msgs), [3, 4]);
  assert.equal(pur.counters().promoted, 0);
  assert.equal(pur.counters().decimated, 3);
  // un instantané FORGÉ n'entre jamais dans l'anneau (et c'est compté)
  const r = okOf(makeTelemetryRing({ fine: 4, coarse: 2, decim: 2 }));
  for (const bad of [null, 42, {}, { connId: 'c' }, []]) assert.equal(r.push(bad), false, String(bad));
  assert.equal(r.size(), 0);
  assert.equal(r.counters().malformed, 5);
  assert.equal(r.counters().pushed, 0);
  // r1-F5 : le bord d'ÉCRITURE RE-PROJETTE. Un objet qui PASSE la garde de forme mais ment
  // sur son contenu (profil/state hors set clos, compté string) et porte une charge utile
  // entrait tel quel et ressortait VERBATIM — l'en-tête promet qu'AUCUN chemin ne laisse
  // entrer un octet de charge utile : l'écriture doit être aussi forte que buildSnapshot.
  const menteur = { connId: 'c1', appId: 'victime', domaine: 'x', profil: 'Nope', state: 'Nope', bytesIn: 'beaucoup', budgetUse: {}, dataQuality: {}, measured: {}, payload: 'SECRET-DES-AUTRES', headers: { authorization: 'Bearer x' } };
  assert.equal(r.push(menteur), false);
  assert.equal(r.size(), 0);
  assert.equal(r.counters().malformed, 6);
  // …et un instantané VALIDE mais porteur d'extras est PROJETÉ (les extras n'entrent pas)
  assert.equal(r.push(IN({ payload: 'SECRET', headers: { a: 1 } })), true);
  const stocke = r.snapshots()[0];
  assert.equal('payload' in stocke, false);
  assert.equal('headers' in stocke, false);
  assert.deepEqual(Object.keys(stocke).sort(), Object.keys(SNAP()).sort());
});

test('anneau LOD — le rang voyage AVEC l\'élément : pousser le MÊME objet ne corrompt pas la décimation (I7)', () => {
  // r1-F4 : le rang était lu dans une table indexée par IDENTITÉ — pousser deux fois le
  // même objet écrasait son rang, et le repli `?? 0` le promouvait systématiquement. Deux
  // hôtes poussant la même SUITE DE VALEURS obtenaient alors des anneaux DIFFÉRENTS, ce
  // que l'invariant I7 de l'en-tête interdit noir sur blanc.
  const mk = () => okOf(makeTelemetryRing({ fine: 1, coarse: 10, decim: 3 }));
  const distincts = mk(); const repete = mk();
  const meme = SNAP({ msgs: 1 });
  for (let i = 0; i < 5; i++) { distincts.push(SNAP({ msgs: 1 })); repete.push(meme); }
  assert.deepEqual(repete.counters(), distincts.counters()); //  MÊME suite de valeurs ⇒ MÊME anneau
  assert.equal(repete.size(), distincts.size());
  assert.deepEqual(repete.snapshots(), distincts.snapshots());
  // le set promu est bien « 1 sur decim » des rangs SORTANTS (0, 3, …), pas « tout »
  const r = okOf(makeTelemetryRing({ fine: 1, coarse: 10, decim: 3 }));
  for (let i = 0; i < 10; i++) r.push(SNAP({ msgs: i }));
  assert.deepEqual(r.snapshots().map((s) => s.msgs), [0, 3, 6, 9]); // 9 est le fin courant
  assert.equal(r.counters().promoted, 3);
  assert.equal(r.counters().decimated, 6);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Isolation per-app — voir ≠ contrôler
// ════════════════════════════════════════════════════════════════════════════════════════

test('télémétrie — isolation STRICTE : superviseur=global, observe-seul=SIENNE, govern-seul=RIEN, malformé=RIEN', () => {
  const snaps = [SNAP({ appId: 'app-a', connId: 'c1' }), SNAP({ appId: 'app-b', connId: 'c2' }), SNAP({ appId: 'app-a', connId: 'c3' })];
  const vue = (v) => viewFor(v, snaps).map((s) => s.connId);
  // superviseur (les DEUX capacités) ⇒ vue GLOBALE, toutes apps, ordre d'entrée préservé
  assert.deepEqual(vue({ appId: 'sup', caps: [CAP_OBSERVE, CAP_GOVERN] }), ['c1', 'c2', 'c3']);
  assert.deepEqual(vue({ appId: 'sup', caps: [CAP_GOVERN, CAP_OBSERVE] }), ['c1', 'c2', 'c3']); // ordre des caps indifférent
  // net:observe SEUL ⇒ la SIENNE, rien d'autre — la cloison per-app
  assert.deepEqual(vue({ appId: 'app-a', caps: [CAP_OBSERVE] }), ['c1', 'c3']);
  assert.deepEqual(vue({ appId: 'app-b', caps: [CAP_OBSERVE] }), ['c2']);
  assert.deepEqual(vue({ appId: 'app-z', caps: [CAP_OBSERVE] }), []); //  aucune connexion : vue vide, pas une erreur
  // net:govern SEUL ⇒ RIEN : « voir ≠ contrôler, deux capacités distinctes » (§8.3)
  assert.deepEqual(vue({ appId: 'sup', caps: [CAP_GOVERN] }), []);
  // aucune capacité / capacités forgées ⇒ RIEN
  assert.deepEqual(vue({ appId: 'app-a', caps: [] }), []);
  assert.deepEqual(vue({ appId: 'app-a', caps: ['net:observe '] }), []); //  pas de match approximatif
  assert.deepEqual(vue({ appId: 'app-a', caps: ['display:observe', 'net:fetch'] }), []);
  // observateur MALFORMÉ ⇒ vue VIDE (sans appId attesté, « sien » n'a pas de sens)
  for (const bad of [null, undefined, 42, 'x', [], {}, { appId: '', caps: [CAP_OBSERVE] }, { appId: 'a' }, { appId: 'a', caps: 'net:observe' }, { appId: 'a'.repeat(APP_ID_LEN + 1), caps: [CAP_OBSERVE] }]) {
    assert.deepEqual(viewFor(bad, snaps), [], String(bad));
  }
  // balayage : un SUPERVISEUR à appId malformé n'obtient PAS la vue globale — sans la garde
  // d'appId, `govern` court-circuitait la comparaison et livrait TOUTE la télémétrie à un
  // observateur qu'on ne peut même pas nommer (le cas observe-seul, lui, sortait vide par
  // simple non-égalité : c'est pourquoi le trou ne se voyait pas)
  for (const bad of ['', null, undefined, 42, 'a'.repeat(APP_ID_LEN + 1)]) {
    assert.deepEqual(viewFor({ appId: bad, caps: [CAP_OBSERVE, CAP_GOVERN] }, snaps), [], `superviseur appId=${String(bad)}`);
  }
  // instantanés malformés : ni throw ni entrée dans une vue
  assert.deepEqual(viewFor({ appId: 'sup', caps: [CAP_OBSERVE, CAP_GOVERN] }, [null, 42, {}, snaps[0]]).map((s) => s.connId), ['c1']);
  for (const bad of [null, 42, 'x', {}]) assert.deepEqual(viewFor({ appId: 'a', caps: [CAP_OBSERVE] }, bad), [], String(bad));
  // un app-id qui est un PRÉFIXE d'un autre ne fuit pas (égalité stricte, jamais startsWith)
  const s2 = [SNAP({ appId: 'app', connId: 'x' }), SNAP({ appId: 'app-a', connId: 'y' })];
  assert.deepEqual(viewFor({ appId: 'app', caps: [CAP_OBSERVE] }, s2).map((s) => s.connId), ['x']);
});

test('télémétrie — l\'ATTESTATION est une marque posée à la source : un forgé BIEN FORMÉ ne traverse aucun bord (viewFor compris)', () => {
  // r2-F3 : `viewFor` est le SECOND bord host-form du module, et il ne faisait qu'une garde
  // de FORME — un objet à la bonne SILHOUETTE mais porteur d'une charge utile (et de
  // discriminants hors set clos) était remis aux observateurs VERBATIM, faisant mentir le
  // « aucun chemin par lequel un octet de charge utile entre » de l'en-tête. La marque
  // (posée par buildSnapshot SEUL, non énumérable, Symbol non exporté) rend les TROIS
  // bords forts d'un coup — et elle est INFALSIFIABLE depuis du host-form.
  const forge = {
    connId: 'c9', appId: 'app-a', domaine: 'd', profil: 'Nope', state: 'Nope', bytesIn: 'x',
    budgetUse: {}, dataQuality: {}, measured: {},
    payload: 'SECRET-DES-AUTRES', headers: { authorization: 'Bearer x' },
  };
  assert.deepEqual(viewFor({ appId: 'app-a', caps: [CAP_OBSERVE] }, [forge]), []); //  n'entre PAS dans une vue
  assert.deepEqual(viewFor({ appId: 's', caps: [CAP_OBSERVE, CAP_GOVERN] }, [forge]), []); // pas même pour le superviseur
  assert.equal(seriesPoint(forge), null);
  assert.equal(presentationRead(forge, 'bytesIn'), null);
  assert.equal(makeClassedReader().read(forge, 'bytesIn'), null);
  assert.equal(okOf(makeTelemetryRing({ fine: 2, coarse: 1, decim: 2 })).push(forge), false);
  // …et un instantané ATTESTÉ mais RETOUCHÉ par un spread PERD son attestation : une copie
  // modifiée n'est plus ce que buildSnapshot a projeté (la marque est non énumérable, donc
  // un spread ne l'emporte pas — c'est la propriété qui rend la retouche détectable)
  const vrai = SNAP({ bytesIn: 10 });
  assert.equal(presentationRead(vrai, 'bytesIn'), 10);
  const retouche = { ...vrai, bytesIn: 999_999 };
  assert.equal(presentationRead(retouche, 'bytesIn'), null);
  assert.equal(seriesPoint(retouche), null);
  assert.deepEqual(viewFor({ appId: 'app-a', caps: [CAP_OBSERVE] }, [retouche]), []);
  // la marque n'apparaît NI dans les clés, NI dans JSON (le jeu de clés reste la liste blanche)
  assert.equal(Object.keys(vrai).includes('measured'), true);
  assert.equal(Object.getOwnPropertyNames(vrai).length, Object.keys(vrai).length);
  assert.equal(JSON.parse(JSON.stringify(vrai)).bytesIn, 10);
  assert.equal(Object.getOwnPropertySymbols(JSON.parse(JSON.stringify(vrai))).length, 0);
});

test('télémétrie — r3 : l\'attestation est un REGISTRE de portée module (non récupérable), l\'instantané est GELÉ, la table SSOT aussi', () => {
  const s = SNAP({ bytesIn: 1000 });
  // r3-F1 : la marque r2 était un Symbol POSÉ SUR L'OBJET — `getOwnPropertySymbols` ignore
  // `enumerable:false` (la non-énumérabilité cache d'Object.keys/JSON, jamais de la
  // RÉFLEXION), donc un appelant la récupérait sur un instantané rendu et la REPOSAIT sur
  // un forgé : le contournement de viewFor remarchait verbatim. Un WeakSet de portée module
  // renverse la propriété — on ne s'inscrit pas dans un ensemble qu'on ne peut pas nommer.
  assert.deepEqual(Object.getOwnPropertySymbols(s), []); //  RIEN à récupérer sur l'objet
  const forge = { connId: 'c9', appId: 'app-a', domaine: 'd', profil: 'Nope', state: 'Nope', bytesIn: 'x', budgetUse: {}, dataQuality: {}, measured: {}, payload: 'SECRET-DES-AUTRES' };
  for (const sym of [Symbol('flux.net.telemetry.attested'), Symbol.for('flux.net.telemetry.attested')]) {
    Object.defineProperty(forge, sym, { value: true }); //  toute marque DEVINÉE est inopérante
  }
  assert.deepEqual(viewFor({ appId: 'sup', caps: [CAP_OBSERVE, CAP_GOVERN] }, [forge]), []);
  assert.equal(seriesPoint(forge), null);
  assert.equal(presentationRead(forge, 'bytesIn'), null);

  // r3-F3 : l'instantané est GELÉ (racine ET sous-records) — sans quoi `viewFor`/`snapshots`
  // rendent des ALIAS VIVANTS et une retouche EN PLACE gardait l'attestation : un
  // déclencheur §8.5 cessait de tirer, la Series promouvait la valeur réécrite, et un
  // `payload` ajouté après coup ressortait par la vue.
  assert.equal(Object.isFrozen(s), true);
  for (const k of ['budgetUse', 'dataQuality', 'measured']) assert.equal(Object.isFrozen(s[k]), true, k);
  assert.throws(() => { s.budgetUse.bytesPct = 0; }, TypeError);
  assert.throws(() => { s.payload = 'SECRET'; }, TypeError);
  assert.throws(() => { s.appId = 'app-b'; }, TypeError); //  ni la ré-étiquette (isolation per-app)
  assert.equal(makeClassedReader().read(s, 'bytesIn'), 1000); // la valeur reste CELLE d'origine
  // l'alias rendu par une vue est donc inerte, même sur sa propre télémétrie
  const vue = viewFor({ appId: 'app-a', caps: [CAP_OBSERVE] }, [s]);
  assert.throws(() => { vue[0].budgetUse.bytesPct = 0; }, TypeError);

  // r3-F5 : `isSnapshot` ayant cessé d'être une garde de FORME, un sous-record manquant
  // faisait JETER `rawRead` — l'invariant « 0 throw » ne peut pas dépendre du fait
  // qu'aucun chemin n'y mène AUJOURD'HUI ; la lecture de sous-record est tolérante.
  assert.doesNotThrow(() => presentationRead(s, 'budgetUse.bytesPct'));
  assert.doesNotThrow(() => makeClassedReader().read(s, 'dataQuality.gapsDetected'));

  // r3-F6 : la table SSOT est GELÉE — mutable, une affectation faisait DIVERGER les deux
  // portes (classedRead livrait le taux wall-clock que §8.3 interdit à l'oracle, tandis que
  // COUNTED_PATHS, figée au chargement, l'excluait toujours).
  assert.equal(Object.isFrozen(FIELD_FAMILY), true);
  assert.throws(() => { FIELD_FAMILY.byteRate = 'counted'; }, TypeError);
  assert.equal(familyOf('byteRate'), 'measured');
  assert.equal(makeClassedReader().read(s, 'byteRate'), null);
});

test('télémétrie — r6 : la table est gelée EN PROFONDEUR, et un chemin classé mais NON PORTÉ n\'est pas une lecture', () => {
  // r6-F1 (MAJEUR, régression de MON r5) : `Object.freeze` est SUPERFICIEL. Passer les
  // valeurs de la table de CHAÎNES à OBJETS {fam, rec} a ROUVERT le trou fermé en r3 — la
  // racine restait gelée, mais `FIELDS.byteRate.fam = 'counted'` passait et livrait à
  // classedRead le taux wall-clock que §8.3 interdit à l'oracle, pendant que COUNTED_PATHS
  // (figée au chargement) l'excluait toujours. Le test r3 ne l'a pas vu parce qu'il
  // vérifiait la vue DÉRIVÉE, pas la table que les gardes LISENT.
  assert.equal(Object.isFrozen(FIELDS), true);
  for (const k of Object.keys(FIELDS)) assert.equal(Object.isFrozen(FIELDS[k]), true, `sous-record ${k}`);
  assert.throws(() => { FIELDS.byteRate.fam = 'counted'; }, TypeError);
  assert.throws(() => { FIELDS.bytesIn.rec = 'pane'; }, TypeError);
  assert.equal(familyOf('byteRate'), 'measured');
  assert.equal(makeClassedReader().read(SNAP(), 'byteRate'), null);

  // r6-F4 : un chemin COMPTÉ que CE record ne porte pas (les champs PaneTelemetry sur un
  // instantané de connexion) était compté `reads` tout en rendant null — un déclencheur que
  // l'opérateur croit armé restait inerte SANS trace distinctive. Compteur PROPRE désormais.
  const cr = makeClassedReader();
  for (const p of ['drawOps', 'instances', 'msgCount']) assert.equal(cr.read(SNAP(), p), null, p);
  assert.deepEqual(cr.counters(), { reads: 0, measuredRefused: 0, notCarried: 3, unknownPath: 0, malformed: 0 });
  cr.read(SNAP(), 'cpuPct'); //      mesuré : refus de FAMILLE, un autre compteur
  cr.read(SNAP(), 'inexistant'); //  hors table : un TROISIÈME
  cr.read(SNAP(), 'bytesIn'); //     porté + compté : la seule VRAIE lecture
  assert.deepEqual(cr.counters(), { reads: 1, measuredRefused: 1, notCarried: 3, unknownPath: 1, malformed: 0 });
});

test('télémétrie — la liste de projection des MESURÉS est la table SSOT, pas une copie parallèle', () => {
  // r2-F7 : une seconde liste des clés de la famille (ii) vivait à côté de FIELD_FAMILY,
  // déclarée-non-lue — la classe même du défaut payé sur PRESENTATION_ARMS. Elle PILOTE
  // désormais la projection ; ce test verrouille la COHÉRENCE des deux (un champ mesuré
  // ajouté à la table mais oublié dans la projection casse ici, pas en production).
  const s = SNAP();
  // r16 : la projection suit le BLOC (`loc`), pas la FAMILLE — `openedAtMs` est mesuré ET
  // au sommet, donc en dériver la forme depuis `fam` fabriquait un `measured.openedAtMs`
  // que le design ne déclare pas et que `rawRead` ne lit pas là.
  assert.deepEqual(Object.keys(s.measured).sort(), [...CONN_MEASURED_BLOCK].sort());
  assert.equal(Object.hasOwn(s.measured, 'openedAtMs'), false);
  assert.equal(s.openedAtMs, 1_700_000_000_000); //  au SOMMET, et REQUIS
  // et un mesuré que CE record porte est bien LU par le bord présentation
  for (const m of CONN_MEASURED_PATHS) assert.notEqual(presentationRead(s, m), undefined, m);
  // NB couverture de mutation : remplacer `MEASURE_KEYS` par une littérale IDENTIQUE est un
  // mutant ÉQUIVALENT (même liste, même comportement) — il survit, à raison. La régression
  // qui COMPTE (un champ mesuré ajouté à FIELD_FAMILY mais oublié dans la projection) est,
  // elle, tuée par l'égalité ci-dessus : c'est la loi qu'il fallait verrouiller.
  //
  // Second ÉQUIVALENT prouvé (r3) : ôter la garde de type de `sub` (lecture de sous-record)
  // survit — et c'est correct. PREUVE : un objet n'est attesté que si `buildSnapshot` l'a
  // inscrit au registre ; buildSnapshot construit TOUJOURS les trois sous-records ; le GEL
  // interdit ensuite de les remplacer par null. Aucun attesté ne peut donc avoir de
  // sous-record manquant, et la garde protège un état INATTEIGNABLE. On la GARDE quand même
  // (coût nul, défense en couches) — mais l'équivalence est CONDITIONNÉE au gel : retirer
  // `Object.freeze` la rend de nouveau porteuse, ce que les tests de gel ci-dessus tuent.
});

// ════════════════════════════════════════════════════════════════════════════════════════
// r15 — le domaine de l'ESTAMPILLE coïncide avec celui de son PRODUCTEUR, vérifié sur la
//       VRAIE chaîne (membrane N12 scellée → ConnView → instantané), pas sur des constantes.
// ════════════════════════════════════════════════════════════════════════════════════════

test('télémétrie — r15 : `openedAtMs` est une ESTAMPILLE (isFin), le domaine EXACT de ConnView — pas un compteur', () => {
  // r15 : la membrane N12 (SCELLÉE) ne garde son `now` que par `isFin` et pose
  // `openedAtMs: now` VERBATIM ; le juger ici par `isCount` (entier ≥ 0 ≤ 2^53-1) faisait
  // diverger deux domaines qui se touchent (règle r14-F2). Et la famille comptée étant
  // TOUT-OU-RIEN, la divergence ne dégradait pas un champ : elle perdait l'instantané
  // ENTIER — déclencheur §8.5 muet sur une connexion à 99 % de son budget, anneau vide,
  // connexion absente de la vue du superviseur (classe r5 : `Idle` faisant perdre le tout).
  // L'oracle est la CHAÎNE RÉELLE : ce que la membrane produit, la télémétrie doit le sceller.
  const grant = okOf(buildGrantNet({
    scope: ['api.exchange.com'], profil: 'Source',
    budget: { bytesPerSec: 1000, totalBytes: 10_000, maxConns: 8, maxConnsPerDomaine: 8, msgPerSec: 5, maxPages: 10 },
    trust: { tag: 'Public' }, schedule: { tag: 'Always' }, cache: null,
  }));
  const m = okOf(makeMembrane(grant));
  { const v = m.open('__warm', 'api.exchange.com', null, 'Http', 0); if (v.k === 'consentAsk') m.consentDecide(v.reqId, true); }
  // Une horloge hôte sous-milliseconde (forme `performance.now`), une horloge à origine
  // NÉGATIVE, une horloge énorme : les TROIS sont acceptées par le producteur scellé.
  const horloges = [1234.5, -5, 0, 1e300, Number.EPSILON];
  for (const now of horloges) {
    const id = 'c' + String(now);
    assert.equal(m.open(id, 'api.exchange.com', null, 'Http', now).k, 'ok', `membrane refuse now=${now} ?`);
    const vue = m.conn(id);
    assert.equal(vue.openedAtMs, now, 'la membrane stocke le temps VERBATIM');
    // …et ce que le producteur produit, le consommateur doit le sceller.
    const r = buildSnapshot(IN({ connId: id, openedAtMs: vue.openedAtMs }));
    assert.ok('ok' in r, `openedAtMs=${now} produit par ConnView mais REFUSÉ par buildSnapshot : ${'err' in r ? r.err[0] : ''}`);
    assert.equal(r.ok.openedAtMs, now);
  }
  // La conséquence qu'on interdit : à 99 % du budget, le déclencheur §8.5 doit TIRER.
  const chaud = okOf(buildSnapshot(IN({ openedAtMs: 1234.5, budgetUse: { bytesPct: 0.99, connsPct: 0.2, msgPct: 0.1 } })));
  const rd = makeClassedReader();
  assert.equal(rd.read(chaud, 'budgetUse.bytesPct'), 0.99);
  assert.equal(rd.counters().malformed, 0);
  assert.equal(okOf(makeTelemetryRing({ fine: 4, coarse: 2, decim: 2 })).push(chaud), true);
  assert.equal(viewFor({ appId: 'sup', caps: [CAP_OBSERVE, CAP_GOVERN] }, [chaud]).length, 1);
  // …et l'estampille N'est PAS promue en Series (r16 : elle est MESURÉE — la lecture brute
  // de l'horloge hôte n'est ni un COMPTE ni un RATIO), tout en restant projetée au sommet
  // et lisible par le tableau de bord.
  assert.equal(seriesPoint(chaud).some((p) => p.path === 'openedAtMs'), false);
  assert.equal(chaud.openedAtMs, 1234.5);
  assert.equal(presentationRead(chaud, 'openedAtMs'), 1234.5);

  // La coïncidence vaut dans les DEUX sens : ce que le producteur REFUSE (isFin), le
  // consommateur le refuse aussi — l'estampille ne devient pas un fourre-tout.
  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.equal(m.open('bad' + String(bad), 'api.exchange.com', null, 'Http', bad).k, 'malformed', `membrane accepte ${bad} ?`);
    assert.ok('err' in buildSnapshot(IN({ openedAtMs: bad })), `buildSnapshot accepte ${bad} ?`);
  }

  // BALAYAGE DES FRÈRES : aucun AUTRE champ compté n'a un producteur plus large que sa
  // garde. Les cinq vrais compteurs sont des `++` entiers (membrane transitBytes/msgs,
  // session errors/reconnects, source dataQuality) et gardent donc `isCount` — un
  // fractionnaire y reste un REFUS, c'est le point.
  for (const k of ['bytesIn', 'bytesOut', 'msgs', 'errors', 'reconnects']) {
    assert.ok('err' in buildSnapshot(IN({ [k]: 1.5 })), `${k} : un COMPTE fractionnaire doit rester refusé`);
    assert.ok('err' in buildSnapshot(IN({ [k]: -1 })), `${k} : un COMPTE négatif doit rester refusé`);
  }
  // …et les ratios `budgetUse.*` : leur producteur (`usage()`, grant N12) garde lui-même la
  // division par zéro (`b.totalBytes === 0 ? 1 : …`), donc son image est bien [0,1] = isRatio.
  const bm = okOf(makeBudget({ bytesPerSec: 0, totalBytes: 0, maxConns: 0, maxConnsPerDomaine: 0, msgPerSec: 0, maxPages: 0 }));
  const u = bm.usage(0);
  for (const k of ['bytesPct', 'connsPct', 'msgPct']) {
    assert.ok(Number.isFinite(u[k]) && u[k] >= 0 && u[k] <= 1, `usage().${k}=${u[k]} hors [0,1] — isRatio refuserait l'instantané entier`);
  }
  assert.ok('ok' in buildSnapshot(IN({ budgetUse: { bytesPct: u.bytesPct, connsPct: u.connsPct, msgPct: u.msgPct } })));
});

// ════════════════════════════════════════════════════════════════════════════════════════
// r23 — les gardes que le balayage de mutation FRAIS a trouvées sans aucun test.
// ════════════════════════════════════════════════════════════════════════════════════════

test('télémétrie — r23 : la porte §8.3 exige un chemin STRING, et `hasOwn` vaut pour les DEUX jumelles', () => {
  // Sans `typeof path !== 'string'`, un objet qui se DIT `bytesIn` obtenait une famille —
  // et `triggerFieldOk`, dont le type promet `path is CountedPath`, MENTAIT à l'opérateur
  // qui arme un déclencheur. La garde de `familyOf` était testée, celle de `recordOf` non.
  const forge = { toString: () => 'bytesIn' };
  for (const bad of [forge, ['bytesIn'], 5, null, undefined, true, {}, Object.create(null)]) {
    assert.equal(familyOf(bad), null, `familyOf(${lbl(bad)})`);
    assert.equal(recordOf(bad), null, `recordOf(${lbl(bad)})`);
  }
  // `hasOwn` : jamais l'accesseur PROTOTYPE (doctrine N4) — épinglé sur familyOf depuis r1,
  // jamais sur son jumeau `recordOf`, qui sert la MÊME décision côté gouvernance.
  for (const herite of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__']) {
    assert.equal(familyOf(herite), null, `familyOf(${herite})`);
    assert.equal(recordOf(herite), null, `recordOf(${herite})`);
  }
  //  …et le chemin LÉGAL passe bien par les deux
  assert.equal(familyOf('bytesIn'), 'counted');
  assert.equal(recordOf('bytesIn'), 'conn');
});

test('télémétrie — r23 : `Infinity` n\'entre pas dans un instantané ATTESTÉ, et un ARRAY n\'est pas un record', () => {
  // La suite testait `-1` et `NaN` sur les mesurés — tous deux déjà rejetés par `v >= 0`.
  // `Number.isFinite` est la SEULE chose qui rejette `Infinity`, et rien ne l'exerçait :
  // un `byteRate: Infinity` serait entré dans l'instantané scellé et serait ressorti tel
  // quel par `presentationRead` (un affichage n'a pas à recevoir un ∞ fabriqué).
  const s = SNAP({ measured: { byteRate: Infinity, msgRate: -Infinity, stalenessBars: NaN, queueDepth: 5 } });
  assert.deepEqual({ ...s.measured }, { byteRate: null, msgRate: null, stalenessBars: null, queueDepth: 5 });
  assert.equal(presentationRead(s, 'byteRate'), null);
  //  …et la borne BASSE reste, elle aussi
  assert.equal(SNAP({ measured: { byteRate: -1, msgRate: 0, stalenessBars: 0, queueDepth: 0 } }).measured.byteRate, null);

  // `isObj` exclut les ARRAYS : un tableau portant les bonnes propriétés nommées n'est pas
  // un record. Aucun test ne l'exerçait, ni à la racine ni sur les sous-records.
  const faux = (o) => Object.assign([], o);
  assert.ok('err' in buildSnapshot(faux(IN())), 'un ARRAY racine accepté comme instantané');
  assert.ok('err' in buildSnapshot(IN({ budgetUse: faux({ bytesPct: 0, connsPct: 0, msgPct: 0 }) })));
  assert.ok('err' in buildSnapshot(IN({ dataQuality: faux({ lateDropped: 0, gapsDetected: 0, ticksRejected: 0, decodeErrors: 0, schemaMismatches: 0 }) })));
  //  le bloc `measured` est FACULTATIF : un array y dégrade sans refuser (il n'est pas l'oracle)
  const m = SNAP({ measured: faux({ byteRate: 1, msgRate: 1, stalenessBars: 1, queueDepth: 1 }) });
  assert.deepEqual({ ...m.measured }, { byteRate: null, msgRate: null, stalenessBars: null, queueDepth: null });
  //  …et l'anneau, dont l'écriture RE-PROJETTE, refuse le même array racine
  const anneau = okOf(makeTelemetryRing({ fine: 2, coarse: 1, decim: 2 }));
  assert.equal(anneau.push(faux(IN())), false);
  assert.equal(anneau.counters().malformed, 1);
});

test('télémétrie — r23 : TOUTE collection dérivée ou rendue est GELÉE (elles sont lues à l\'exécution)', () => {
  // `CONN_MEASURED_BLOCK` est le cas tranchant : `buildSnapshot` le lit à CHAQUE appel — non
  // gelé, un `push('drawOps')` ajoutait une clé `drawOps` au sous-record `measured` de TOUS
  // les instantanés suivants, c.-à-d. une clé hors liste blanche dans une projection dont
  // l'en-tête promet que le jeu de clés est EXACTEMENT celui de la table.
  for (const [nom, c] of [
    ['COUNTED_PATHS', COUNTED_PATHS], ['MEASURED_PATHS', MEASURED_PATHS],
    ['CONN_COUNTED_PATHS', CONN_COUNTED_PATHS], ['CONN_MEASURED_PATHS', CONN_MEASURED_PATHS],
    ['CONN_MEASURED_BLOCK', CONN_MEASURED_BLOCK],
  ]) {
    assert.equal(Object.isFrozen(c), true, `${nom} n'est pas gelée`);
    assert.throws(() => c.push('drawOps'), TypeError, nom);
  }
  assert.equal(Object.isFrozen(FIELDS), true);
  assert.equal(Object.isFrozen(FIELD_FAMILY), true);
  for (const k of Object.keys(FIELDS)) assert.equal(Object.isFrozen(FIELDS[k]), true, `FIELDS.${k}`); // gel PROFOND (r6)
  // …et tout ce que le module REND l'est aussi
  const s = SNAP();
  const anneau = okOf(makeTelemetryRing({ fine: 2, coarse: 1, decim: 2 }));
  anneau.push(IN());
  assert.throws(() => anneau.snapshots().push(s), TypeError);
  assert.throws(() => viewFor({ appId: 'app-a', caps: [CAP_OBSERVE] }, [s]).push(s), TypeError);
  assert.throws(() => viewFor({ appId: 'x', caps: [] }, [s]).push(s), TypeError); //  la vue VIDE aussi
  const c = anneau.counters();
  c.pushed = 999999;
  assert.notEqual(anneau.counters().pushed, 999999, 'counters() rend un ALIAS du compteur vivant');
  const rd = makeClassedReader();
  const rc = rd.counters();
  rc.reads = 999999;
  assert.notEqual(rd.counters().reads, 999999);
});
