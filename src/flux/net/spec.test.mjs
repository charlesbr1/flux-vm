// src/flux/net/spec.test.mjs — N7 : la description de connexion INERTE (§2.3).
//
// Axes : (1) le SCANNER DE TEMPLATE d'url (§2.3 params) — matrice de POSITION du {var}
// (schéma/autorité/port/chemin/clé/valeur/fragment), syntaxe Niveau-1 (opérateurs/
// modificateurs/listes/points), bijection {var}⟺params, types clos, schéma↔transport ;
// (2) le VALIDATEUR total (caps assainis de CHAQUE feuille, attestation codec↔schema via la
// porte scellée N3, collecte multi-raisons, 0 throw) ; (3) les PRESETS §6.2 (contenu des
// défauts sûrs) ; (4) la CLASSIFICATION Hot/Reopen (table SSOT + walk transport, l'asymétrie
// Ws.subscribe AJOUT/RETRAIT) et la RÉCONCILIATION par connKey (per-key + set, tri
// déterministe) ; (5) totalité + déterminisme (I7).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNetSpec, validateUrlTemplate, reconcileSpec, reconcileSet, LEAF_TABLE, CAPS,
  net, rest, post, ws, sse, rss, jsonfeed, rpc, wt, withSpec,
  Http, Ws, Wt, Sse, Poll, Method, CacheMode, DedupField, FeedKind,
} from './spec.ts';
import { record, vec, STRING, NUM } from '../lang/kinds.ts';

// ── helpers ─────────────────────────────────────────────────────────────────────────────
const okOf = (r) => { if (!('ok' in r)) assert.fail('attendu ok, reçu err: ' + JSON.stringify(r.err)); return r.ok; }; // msg LAZY : ne stringifie que r.err (string[], jamais l'objet ok qui peut porter un junk cyclique)
const errOf = (r) => { assert.ok('err' in r, 'attendu err, reçu ok'); return r.err; };
const seal = (input) => okOf(buildNetSpec(input));
const numSchema = () => ({ kind: record([{ name: 'a', kind: NUM }]) });
const strSchema = () => ({ kind: record([{ name: 'a', kind: STRING }]) });
const tpl = (url, params = null, tag = 'Http') => validateUrlTemplate(url, params, tag);

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. SCANNER DE TEMPLATE — la garantie de sécurité « pas de forge de destination ».
// ════════════════════════════════════════════════════════════════════════════════════════

test('template — url absolue simple (sans var) valide', () => {
  assert.deepEqual(tpl('https://api.example/v1'), []);
  assert.deepEqual(tpl('http://api.example/v1?a=1&b=2'), []);
  assert.deepEqual(tpl('https://api.example:8443/v1/x?a=1#frag'), []);
});

test('template — {var} en position QUERY/VALEUR : SEULE position légale', () => {
  assert.deepEqual(tpl('https://x.example/a?k={v}', { v: 'string' }), []);
  assert.deepEqual(tpl('https://x.example/a?k=pre-{v}', { v: 'string' }), []); // var comme SOUS-chaîne de valeur
  assert.deepEqual(tpl('https://x.example/a?k={a}{b}', { a: 'string', b: 'num' }), []); // deux vars, une valeur
  assert.deepEqual(tpl('https://x.example/a?j=1&k={v}', { v: 'string' }), []); // 2e paire
});

test('template — {var} REFUSÉ en position autorité/chemin/clé/fragment (matrice)', () => {
  // scheme
  assert.ok(tpl('{s}://x.example/a', { s: 'string' }).length > 0);
  // host (autorité)
  assert.ok(tpl('https://{h}/a', { h: 'string' }).length > 0);
  // port (autorité)
  assert.ok(tpl('https://x.example:{p}/a', { p: 'num' }).length > 0);
  // userinfo (autorité)
  assert.ok(tpl('https://{u}@x.example/a', { u: 'string' }).length > 0);
  // chemin
  assert.ok(tpl('https://x.example/{seg}', { seg: 'string' }).length > 0);
  assert.ok(tpl('https://x.example/a/{id}/b', { id: 'string' }).length > 0);
  // clé de query (VALEUR seule permise)
  assert.ok(tpl('https://x.example/a?{k}=v', { k: 'string' }).length > 0);
  assert.ok(tpl('https://x.example/a?j=1&{k}=v', { k: 'string' }).length > 0);
  // fragment
  assert.ok(tpl('https://x.example/a#{f}', { f: 'string' }).length > 0);
  assert.ok(tpl('https://x.example/a?k=v#{f}', { f: 'string' }).length > 0);
});

test('template — syntaxe Niveau-1 STRICTE (opérateurs/modificateurs/listes/points rejetés)', () => {
  const params = { v: 'string', a: 'string', b: 'string' };
  for (const bad of ['{+v}', '{#v}', '{/v}', '{.v}', '{;v}', '{?v}', '{&v}', '{=v}', '{v*}', '{v:3}', '{a,b}', '{}', '{ v}', '{v }', '{-v}', '{.}', '{v.}', '{a..b}', '{a b}']) {
    assert.ok(tpl('https://x.example/a?k=' + bad, params).length > 0, `devrait rejeter ${bad}`);
  }
  // varname valides
  assert.deepEqual(tpl('https://x.example/a?k={my_var}', { my_var: 'string' }), []);
  assert.deepEqual(tpl('https://x.example/a?k={a1}', { a1: 'num' }), []);
  assert.deepEqual(tpl('https://x.example/a?k={a.b}', { 'a.b': 'string' }), []); // point INTERNE légal (RFC 6570)
});

test('template — {var} non terminé', () => {
  assert.ok(tpl('https://x.example/a?k={v', { v: 'string' }).length > 0);
  assert.ok(tpl('https://x.example/{v', { v: 'string' }).length > 0); // non terminé en position interdite aussi
});

test('template — bijection {var} ⟺ params ([ErrArg] réciproque §2.3)', () => {
  assert.ok(tpl('https://x.example/a?k={v}', null).length > 0); //           var sans params
  assert.ok(tpl('https://x.example/a?k={v}', {}).length > 0); //             var sans champ
  assert.ok(tpl('https://x.example/a', { extra: 'string' }).length > 0); //  champ inutilisé
  assert.ok(tpl('https://x.example/a?k={v}', { v: 'string', x: 'num' }).length > 0); // champ x en trop
  assert.deepEqual(tpl('https://x.example/a?k={v}&m={v}', { v: 'string' }), []); // DUP var, un champ → ok
  assert.deepEqual(tpl('https://x.example/a?k={a}&m={b}', { a: 'string', b: 'num' }), []); // deux vars
});

test('template — types de params clos {string|num|decimal|time}', () => {
  for (const t of ['string', 'num', 'decimal', 'time']) assert.deepEqual(tpl('https://x.example/a?k={v}', { v: t }), []);
  assert.ok(tpl('https://x.example/a?k={v}', { v: 'bogus' }).length > 0);
  assert.ok(tpl('https://x.example/a?k={v}', { v: 'record' }).length > 0);
});

test('template — schéma ↔ transport (réalité navigateur §6.3)', () => {
  assert.deepEqual(tpl('https://x.example/a', null, 'Http'), []);
  assert.deepEqual(tpl('http://x.example/a', null, 'Http'), []);
  assert.deepEqual(tpl('http://x.example/a', null, 'Sse'), []);
  assert.deepEqual(tpl('https://x.example/a', null, 'Poll'), []);
  assert.deepEqual(tpl('ws://x.example/a', null, 'Ws'), []);
  assert.deepEqual(tpl('wss://x.example/a', null, 'Ws'), []);
  assert.deepEqual(tpl('https://x.example/a', null, 'Wt'), []);
  // mismatches
  assert.ok(tpl('ws://x.example/a', null, 'Http').length > 0);
  assert.ok(tpl('http://x.example/a', null, 'Ws').length > 0);
  assert.ok(tpl('http://x.example/a', null, 'Wt').length > 0); // Wt exige https
  assert.ok(tpl('wss://x.example/a', null, 'Sse').length > 0);
});

test('template — url structurellement invalide', () => {
  assert.ok(tpl('').length > 0); //                     vide
  assert.ok(tpl('x'.repeat(CAPS.URL_LEN + 1)).length > 0); // trop longue
  assert.ok(tpl('not-absolute/x').length > 0); //       pas de schéma
  assert.ok(tpl('https:/x.example/a').length > 0); //   un seul slash (pas //)
  assert.ok(tpl('https://').length > 0); //             hôte manquant
  assert.ok(tpl('https://x y/a').length > 0); //        espace dans l'autorité
  assert.ok(tpl('1ttp://x.example/a').length > 0); //   schéma commençant par un chiffre
  assert.ok(tpl('://x.example/a').length > 0); //       schéma vide
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. VALIDATEUR — caps de CHAQUE feuille (fail-closed), attestation, multi-raisons, 0 throw.
// ════════════════════════════════════════════════════════════════════════════════════════

test('build — codec ∈ set CLOS', () => {
  okOf(buildNetSpec(rest('https://x.example/a')));
  assert.ok(errOf(buildNetSpec(withSpec(rest('https://x.example/a'), { codec: 'Bogus' }))).length > 0);
});

test('build — attestation codec↔schema (porte scellée N3)', () => {
  okOf(buildNetSpec(withSpec(rest('https://x.example/a'), { codec: 'Utf8', schema: { kind: STRING } })));
  assert.ok(errOf(buildNetSpec(withSpec(rest('https://x.example/a'), { codec: 'Utf8', schema: { kind: NUM } }))).length > 0);
  okOf(buildNetSpec(withSpec(rest('https://x.example/a'), { codec: 'Json', schema: numSchema() })));
});

test('build — transport Wt.poolMax bornes (0/1/64/65)', () => {
  const mk = (n) => buildNetSpec(withSpec(wt('https://x.example/a'), { protocol: Wt({ poolMax: n }) }));
  assert.ok(errOf(mk(0)).length > 0);
  okOf(mk(1));
  okOf(mk(CAPS.POOL_MAX));
  assert.ok(errOf(mk(CAPS.POOL_MAX + 1)).length > 0);
  assert.ok(errOf(mk(2.5)).length > 0);
  assert.ok(errOf(mk(NaN)).length > 0);
});

test('build — transport Ws caps (subprotocols, subscribe count/len)', () => {
  const mk = (r) => buildNetSpec(withSpec(ws('wss://x.example/a'), { protocol: Ws(r) }));
  okOf(mk({ subprotocols: ['json', 'v2'], subscribe: ['{"op":"sub"}'] }));
  assert.ok(errOf(mk({ subprotocols: Array(CAPS.SUBPROTOCOLS + 1).fill('x'), subscribe: [] })).length > 0);
  assert.ok(errOf(mk({ subprotocols: [''], subscribe: [] })).length > 0); // token vide
  assert.ok(errOf(mk({ subprotocols: ['x'.repeat(CAPS.SUBPROTOCOL_LEN + 1)], subscribe: [] })).length > 0);
  assert.ok(errOf(mk({ subprotocols: [], subscribe: Array(CAPS.SUBSCRIBE + 1).fill('f') })).length > 0);
  assert.ok(errOf(mk({ subprotocols: [], subscribe: ['x'.repeat(CAPS.FRAME_LEN + 1)] })).length > 0);
});

test('build — Http body (Empty/Json/Form record≥1, Bytes, Text, Multipart)', () => {
  const mkBody = (body) => buildNetSpec(withSpec(rest('https://x.example/a'),
    { protocol: Http({ method: Method.Post, body, follow: { tag: 'FollowSameOrigin' }, cache: CacheMode.NoStore }) }));
  okOf(mkBody({ tag: 'Empty' }));
  okOf(mkBody({ tag: 'Json', schema: numSchema() }));
  okOf(mkBody({ tag: 'Form', schema: numSchema() }));
  assert.ok(errOf(mkBody({ tag: 'Json', schema: { kind: NUM } })).length > 0); //          non-record
  assert.ok(errOf(mkBody({ tag: 'Json', schema: { kind: record([]) } })).length > 0); //   record vide
  okOf(mkBody({ tag: 'Bytes', max: 1024 }));
  assert.ok(errOf(mkBody({ tag: 'Bytes', max: -1 })).length > 0);
  okOf(mkBody({ tag: 'Text', text: 'hello' }));
  assert.ok(errOf(mkBody({ tag: 'Text', text: 'x'.repeat(CAPS.FRAME_LEN + 1) })).length > 0);
  okOf(mkBody({ tag: 'Multipart', parts: [{ field: 'f', value: { tag: 'Text', text: 'v' } }, { field: 'file', value: { tag: 'File', handle: 'file:abc' } }] }));
  assert.ok(errOf(mkBody({ tag: 'Multipart', parts: [{ field: '', value: { tag: 'Text', text: 'v' } }] })).length > 0); // champ vide
  assert.ok(errOf(mkBody({ tag: 'Multipart', parts: [{ field: 'f', value: { tag: 'File', handle: '' } }] })).length > 0); // handle vide
  assert.ok(errOf(mkBody({ tag: 'Multipart', parts: Array(CAPS.MULTIPART_PARTS + 1).fill({ field: 'f', value: { tag: 'Text', text: 'v' } }) })).length > 0);
});

test('build — framing (Whole/Lines/WsFrames OK ; LenPrefixed width bornée)', () => {
  const mk = (framing) => buildNetSpec(withSpec(rest('https://x.example/a'), { framing }));
  okOf(mk({ tag: 'Whole' }));
  okOf(mk({ tag: 'Lines' }));
  okOf(mk({ tag: 'WsFrames' }));
  okOf(mk({ tag: 'LenPrefixed', width: 4 }));
  assert.ok(errOf(mk({ tag: 'LenPrefixed', width: 0 })).length > 0);
  assert.ok(errOf(mk({ tag: 'LenPrefixed', width: 9 })).length > 0);
});

test('build — auth (Public/TierA/TierB, refs bornées)', () => {
  const mk = (auth) => buildNetSpec(withSpec(rest('https://x.example/a'), { auth }));
  okOf(mk({ tag: 'Public' }));
  okOf(mk({ tag: 'TierA', keyRef: 'binance-key' }));
  okOf(mk({ tag: 'TierB', oauthScope: 'read:feed' }));
  assert.ok(errOf(mk({ tag: 'TierA', keyRef: '' })).length > 0);
  assert.ok(errOf(mk({ tag: 'TierB', oauthScope: 'x'.repeat(CAPS.AUTH_REF_LEN + 1) })).length > 0);
});

test('build — reconnect Backoff (base≤max, factor≥1, jitter≥0, maxRetries)', () => {
  const mk = (rc) => buildNetSpec(withSpec(ws('wss://x.example/a'), { reconnect: rc }));
  okOf(mk({ tag: 'NoReconnect' }));
  okOf(mk({ tag: 'Backoff', base: 500, max: 30000, factor: 2, jitter: 1, maxRetries: 8 }));
  assert.ok(errOf(mk({ tag: 'Backoff', base: 40000, max: 30000, factor: 2, jitter: 1, maxRetries: 8 })).length > 0); // base>max
  assert.ok(errOf(mk({ tag: 'Backoff', base: 500, max: 30000, factor: 0.5, jitter: 1, maxRetries: 8 })).length > 0); // factor<1
  assert.ok(errOf(mk({ tag: 'Backoff', base: 500, max: 30000, factor: 2, jitter: -1, maxRetries: 8 })).length > 0); // jitter<0
  assert.ok(errOf(mk({ tag: 'Backoff', base: 500, max: 30000, factor: 2, jitter: 1, maxRetries: CAPS.BACKOFF_RETRIES + 1 })).length > 0);
});

test('build — durées (heartbeat/timeout) : NaN/négatif/fraction/dépassement', () => {
  for (const bad of [NaN, -1, 1.5, Infinity, CAPS.DURATION_MS + 1]) {
    assert.ok(errOf(buildNetSpec(withSpec(rest('https://x.example/a'), { timeout: bad }))).length > 0, `timeout=${bad}`);
    assert.ok(errOf(buildNetSpec(withSpec(rest('https://x.example/a'), { heartbeat: bad }))).length > 0, `heartbeat=${bad}`);
  }
  okOf(buildNetSpec(withSpec(rest('https://x.example/a'), { timeout: 0 })));
  okOf(buildNetSpec(withSpec(rest('https://x.example/a'), { heartbeat: CAPS.DURATION_MS })));
});

test('build — retry (codes 100..599, count, max) + pace + back + accepts + range + progress', () => {
  const S = (p) => buildNetSpec(withSpec(rest('https://x.example/a'), p));
  assert.ok(errOf(S({ retry: { codes: [99], max: 1 } })).length > 0);
  assert.ok(errOf(S({ retry: { codes: [600], max: 1 } })).length > 0);
  assert.ok(errOf(S({ retry: { codes: [502], max: CAPS.RETRY_MAX + 1 } })).length > 0);
  okOf(S({ retry: { codes: [429, 503], max: 3 } }));
  assert.ok(errOf(S({ pace: { minInterval: -1, weight: 1 } })).length > 0);
  assert.ok(errOf(S({ pace: { minInterval: 100, weight: 0 } })).length > 0);
  okOf(S({ pace: { minInterval: 100, weight: 5 } }));
  assert.ok(errOf(S({ back: { tag: 'Latest', n: 0 } })).length > 0);
  assert.ok(errOf(S({ back: { tag: 'Sample', tfMs: 0 } })).length > 0);
  okOf(S({ back: { tag: 'Block', cap: 1024 } }));
  assert.ok(errOf(S({ accepts: { lo: 5, hi: 2 } })).length > 0); // lo>hi
  okOf(S({ accepts: { lo: 1, hi: 3 } }));
  assert.ok(errOf(S({ range: { from: 100, to: 50 } })).length > 0); // from>to
  assert.ok(errOf(S({ range: { from: -1, to: 50 } })).length > 0);
  okOf(S({ range: { from: 0, to: 1000 } }));
  assert.ok(errOf(S({ maxBarsPerRequest: 0 })).length > 0);
  assert.ok(errOf(S({ maxBarsPerRequest: CAPS.MAX_BARS + 1 })).length > 0);
  assert.ok(errOf(S({ progressEveryMs: CAPS.PROGRESS_MIN_MS - 1 })).length > 0);
  okOf(S({ progressEveryMs: CAPS.PROGRESS_MIN_MS }));
});

test('build — collecte MULTI-raisons (pas fail-fast) + 0 throw', () => {
  const e = errOf(buildNetSpec(withSpec(rest('not-a-url'), { timeout: -1, heartbeat: -1, codec: 'Bogus' })));
  assert.ok(e.length >= 3, 'attendu ≥3 raisons, reçu ' + e.length);
  // 0 throw sur des entrées pathologiques
  const garbage = [
    withSpec(rest('https://x.example/a'), { timeout: NaN, heartbeat: Infinity, pace: { minInterval: -5, weight: -5 } }),
    withSpec(rest('https://x.example/a'), { back: { tag: 'Latest', n: -1 }, accepts: { lo: NaN, hi: NaN } }),
    { ...rest('https://x.example/a'), protocol: Wt({ poolMax: NaN }) },
  ];
  for (const g of garbage) assert.doesNotThrow(() => buildNetSpec(g));
});

test('build — protocol.tag hors set clos ⇒ err (jamais un throw) [r1]', () => {
  let r;
  assert.doesNotThrow(() => { r = buildNetSpec(withSpec(rest('https://x.example/a'), { protocol: { tag: 'Bogus' } })); });
  assert.ok('err' in r);
  assert.ok(r.err.some((m) => m.includes('hors du set clos')), 'raison de tag manquante');
  // validateUrlTemplate appelé DIRECTEMENT sur un tag inconnu ne plante pas non plus (SCHEMES gardé)
  assert.doesNotThrow(() => validateUrlTemplate('https://x.example/a', null, 'Bogus'));
});

test('build — input non-objet (null/undefined/primitif/array) ⇒ err (jamais throw) [r5]', () => {
  for (const bad of [null, undefined, 42, 'str', true, [], [1, 2, 3], NaN]) {
    let r;
    assert.doesNotThrow(() => { r = buildNetSpec(bad); }, String(bad));
    assert.ok('err' in r, 'attendu err pour ' + String(bad));
  }
});

test('build/reconcile — DAG à PARTAGE de références borné en TEMPS (0 hang, fail-safe) [r5]', () => {
  // « diamant » : profondeur 24 finie, 2^24 chemins SANS mémo — un budget de VISITES borne le coût
  const dagKind = (d) => { let k = { k: 'num' }; for (let i = 0; i < d; i++) k = { k: 'record', fields: [{ name: 'a', kind: k }, { name: 'b', kind: k }] }; return k; };
  let r;
  assert.doesNotThrow(() => { r = buildNetSpec(withSpec(rest('https://x.example/a'), { schema: { kind: dagKind(24) }, codec: 'Json' })); });
  assert.ok('err' in r, 'DAG-kind rejeté au build (budget de visites — sinon validateWireSchema le scelle en 2^24)');
  // DAG dans un champ DONNÉE extra (survit au scellage) → reconcile deepEq borné → verdict FAIL-SAFE :
  // budget épuisé sur le junk ⇒ « différent » ⇒ hot (jamais un nochange muet ; sans borne ⇒ nochange car structurellement égal)
  const dagData = (d) => { let o = { leaf: 1 }; for (let i = 0; i < d; i++) o = { a: o, b: o }; return o; };
  const a = seal(withSpec(FULL(), { back: { tag: 'Latest', n: 256, junk: dagData(24) } }));
  const b = seal(withSpec(FULL(), { back: { tag: 'Latest', n: 256, junk: dagData(24) } }));
  assert.equal(reconcileSpec(a, b).kind, 'hot');
  // un arbre LÉGITIME (profondeur 20, sans partage) scelle toujours (0 faux-rejet)
  const treeKind = (d) => { let k = { k: 'num' }; for (let i = 0; i < d; i++) k = { k: 'record', fields: [{ name: 'x', kind: k }] }; return k; };
  assert.ok('ok' in buildNetSpec(withSpec(rest('https://x.example/a'), { schema: { kind: treeKind(20) }, codec: 'Json' })));
});

test('build — TOTALITÉ structurelle : protocol/url/champ interne malformé ⇒ err (jamais throw) [r2]', () => {
  const base = () => rest('https://x.example/a');
  const bads = [
    { protocol: { tag: 'Http', method: 'Get', follow: { tag: 'FollowSameOrigin' }, cache: 'Default' } }, // body absent
    { protocol: { tag: 'Http', method: 'Get', body: { tag: 'Empty' }, cache: 'Default' } }, //               follow absent
    { protocol: { tag: 'Ws' } }, //                                   subprotocols/subscribe absents
    { protocol: { tag: 'Ws', subprotocols: 'x', subscribe: [] } }, // subprotocols non-liste
    { protocol: { tag: 'Sse' } }, //                                 lastEventId absent
    { protocol: { tag: 'Poll', interval: 1000, dedupBy: 'Id' } }, //  kind absent
    { protocol: null }, { protocol: undefined }, { protocol: 42 }, { protocol: {} },
    { url: null }, { url: undefined }, { url: 42 },
  ];
  for (const patch of bads) {
    let r;
    assert.doesNotThrow(() => { r = buildNetSpec({ ...base(), ...patch }); }, JSON.stringify(patch));
    assert.ok('err' in r, 'attendu err pour ' + JSON.stringify(patch));
  }
  // Multipart : part/valeur malformée ⇒ err sans throw
  for (const parts of [[{ field: 'f', value: { tag: 'File' } }], [{ field: 'f', value: { tag: 'Bogus' } }], [{ value: { tag: 'Text', text: 'v' } }], ['x']]) {
    let r;
    assert.doesNotThrow(() => { r = buildNetSpec(withSpec(base(), { protocol: Http({ method: Method.Post, body: { tag: 'Multipart', parts }, follow: { tag: 'FollowSameOrigin' }, cache: CacheMode.NoStore }) })); });
    assert.ok('err' in r);
  }
});

test('build — TOTALITÉ : schema.kind structurellement incomplet ⇒ err (jamais throw) [r3]', () => {
  // kinds à SOUS-STRUCTURE manquante : validateWireSchema throw (k.fields/el/ctors/repr) ⇒ enrobé en err ;
  // kind sans `k` ⇒ err par le garde de forme
  for (const kind of [{ k: 'record' }, { k: 'vec' }, { k: 'variant' }, { k: 'lit' }, {}]) {
    let r;
    assert.doesNotThrow(() => { r = buildNetSpec(withSpec(rest('https://x.example/a'), { schema: { kind }, codec: 'Json' })); }, JSON.stringify(kind));
    assert.ok('err' in r, 'attendu err pour kind ' + JSON.stringify(kind));
  }
  // kinds FEUILLE bornés (osc/dim) : validateWireSchema les ACCEPTE — l'invariant est SEULEMENT « pas de throw »
  for (const kind of [{ k: 'osc' }, { k: 'dim' }]) {
    assert.doesNotThrow(() => buildNetSpec(withSpec(rest('https://x.example/a'), { schema: { kind }, codec: 'Json' })), JSON.stringify(kind));
  }
  // idem via corps Http.Json (chemin validateBody)
  let r;
  assert.doesNotThrow(() => { r = buildNetSpec(withSpec(rest('https://x.example/a'), { protocol: Http({ method: Method.Post, body: { tag: 'Json', schema: { kind: { k: 'record' } } }, follow: { tag: 'FollowSameOrigin' }, cache: CacheMode.NoStore }) })); });
  assert.ok('err' in r);
});

test('build — TOTALITÉ + fail-closed : params undefined (absent) / non-Record [r3]', () => {
  // undefined + url SANS var = absent ⇒ ok (jamais un throw sur Object.keys(undefined))
  let r;
  assert.doesNotThrow(() => { r = buildNetSpec({ ...rest('https://x.example/a'), params: undefined }); });
  assert.ok('ok' in r, 'params undefined + url sans var ⇒ ok (absent)');
  // non-Record ⇒ fail-closed err (jamais scellé)
  for (const bad of [42, [], true, 'x']) {
    let rr;
    assert.doesNotThrow(() => { rr = buildNetSpec({ ...rest('https://x.example/a'), params: bad }); }, JSON.stringify(bad));
    assert.ok('err' in rr, 'params non-Record ⇒ err : ' + JSON.stringify(bad));
  }
  // validateUrlTemplate DIRECT sur params non-object ne throw pas
  assert.doesNotThrow(() => validateUrlTemplate('https://x.example/a?k={v}', undefined, 'Http'));
  assert.doesNotThrow(() => validateUrlTemplate('https://x.example/a', 42, 'Http'));
});

test('build — schema kind trop profond / cyclique ⇒ err au build (reconcile jamais non-total via kindEq) [r5]', () => {
  const deepKind = (n) => { let k = { k: 'num' }; for (let i = 0; i < n; i++) k = { k: 'record', fields: [{ name: 'x', kind: k }] }; return k; };
  // ≤ cap : scelle normalement
  assert.ok('ok' in buildNetSpec(withSpec(rest('https://x.example/a'), { schema: { kind: deepKind(50) }, codec: 'Json' })));
  // > cap : rejeté AU BUILD (donc jamais scellé ⇒ reconcile→schemaEq→kindEq ne peut pas déborder)
  for (const n of [300, 2000]) {
    let r;
    assert.doesNotThrow(() => { r = buildNetSpec(withSpec(rest('https://x.example/a'), { schema: { kind: deepKind(n) }, codec: 'Json' })); });
    assert.ok('err' in r, 'depth ' + n);
  }
  // kind CYCLIQUE (objet host vivant) : la sonde bornée TERMINE → err (jamais un hang)
  const cyc = { k: 'record', fields: [] }; cyc.fields.push({ name: 'x', kind: cyc });
  let r;
  assert.doesNotThrow(() => { r = buildNetSpec(withSpec(rest('https://x.example/a'), { schema: { kind: cyc }, codec: 'Json' })); });
  assert.ok('err' in r);
  // même gate via corps Http.Json (chemin validateBody)
  let rb;
  assert.doesNotThrow(() => { rb = buildNetSpec(withSpec(rest('https://x.example/a'), { protocol: Http({ method: Method.Post, body: { tag: 'Json', schema: { kind: deepKind(2000) } }, follow: { tag: 'FollowSameOrigin' }, cache: CacheMode.NoStore }) })); });
  assert.ok('err' in rb);
});

test('build — TOTALITÉ : objet à prototype nul en valeur d\'enum ⇒ err (String() throw) [r3]', () => {
  const NP = () => Object.create(null);
  const cases = [
    { ...rest('https://x.example/a'), codec: NP() },
    withSpec(rest('https://x.example/a'), { protocol: Http({ method: NP(), body: { tag: 'Empty' }, follow: { tag: 'FollowSameOrigin' }, cache: CacheMode.Default }) }),
    withSpec(rest('https://x.example/a'), { protocol: Http({ method: Method.Get, body: { tag: 'Empty' }, follow: { tag: 'FollowSameOrigin' }, cache: NP() }) }),
    withSpec(rest('https://x.example/a'), { protocol: Poll({ interval: 1000, dedupBy: NP(), kind: FeedKind.RssAtom }) }),
    withSpec(rest('https://x.example/a'), { retry: { codes: [NP()], max: 1 } }),
    withSpec(rest('https://x.example/a?q={v}'), { params: { v: NP() } }),
  ];
  for (const c of cases) {
    let r;
    assert.doesNotThrow(() => { r = buildNetSpec(c); });
    assert.ok('err' in r);
  }
});

test('build — show() total sur getter Symbol.toStringTag piégé (r4, defense-in-depth)', () => {
  const trap = {};
  Object.defineProperty(trap, Symbol.toStringTag, { get() { throw new Error('trap'); } });
  let r;
  assert.doesNotThrow(() => { r = buildNetSpec({ ...rest('https://x.example/a'), codec: trap }); });
  assert.ok('err' in r);
});

test('build — FAIL-CLOSED : tag de variant IMBRIQUÉ / enum hors set clos ⇒ err (jamais scellé) [r2]', () => {
  const base = () => rest('https://x.example/a');
  const bads = [
    { framing: { tag: 'Bogus' } }, { auth: { tag: 'Bogus' } }, { reconnect: { tag: 'Bogus' } },
    { idempotencyKey: { tag: 'Bogus' } }, { back: { tag: 'Bogus' } }, { dest: { tag: 'Bogus' } },
    { protocol: Http({ method: 'BOGUS', body: { tag: 'Empty' }, follow: { tag: 'FollowSameOrigin' }, cache: 'Default' }) },
    { protocol: Http({ method: 'Get', body: { tag: 'Empty' }, follow: { tag: 'FollowSameOrigin' }, cache: 'BOGUS' }) },
    { protocol: Http({ method: 'Get', body: { tag: 'BogusBody' }, follow: { tag: 'FollowSameOrigin' }, cache: 'Default' }) },
    { protocol: Http({ method: 'Get', body: { tag: 'Empty' }, follow: { tag: 'Bogus' }, cache: 'Default' }) },
    { protocol: Poll({ interval: 1000, dedupBy: 'BOGUS', kind: 'RssAtom' }) },
    { protocol: Poll({ interval: 1000, dedupBy: 'Id', kind: 'BOGUS' }) },
  ];
  for (const patch of bads) {
    const r = buildNetSpec({ ...base(), ...patch });
    assert.ok('err' in r, 'attendu err (fail-closed) pour ' + JSON.stringify(patch));
  }
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. PRESETS (§6.2) — le contenu des défauts sûrs.
// ════════════════════════════════════════════════════════════════════════════════════════

test('presets — tous scellables sur une url compatible', () => {
  okOf(buildNetSpec(rest('https://api.example/v1')));
  okOf(buildNetSpec(post('https://api.example/v1', numSchema())));
  okOf(buildNetSpec(ws('wss://api.example/stream')));
  okOf(buildNetSpec(sse('https://api.example/events')));
  okOf(buildNetSpec(rss('https://example/feed.xml', 300_000)));
  okOf(buildNetSpec(jsonfeed('https://example/feed.json', 300_000)));
  okOf(buildNetSpec(rpc('https://api.example/rpc', numSchema())));
  okOf(buildNetSpec(wt('https://api.example/wt')));
});

test('presets — défauts §6.2 exacts', () => {
  const r = seal(rest('https://api.example/v1'));
  assert.equal(r.codec, 'Json');
  assert.equal(r.timeout, 10_000);
  assert.deepEqual(r.retry, { codes: [502, 503, 504], max: 3 });
  assert.equal(r.protocol.tag, 'Http');
  assert.equal(r.protocol.method, 'Get');
  assert.equal(r.protocol.cache, 'Default');
  assert.deepEqual(r.protocol.body, { tag: 'Empty' });

  const p = seal(post('https://api.example/v1', numSchema()));
  assert.equal(p.protocol.method, 'Post');
  assert.equal(p.protocol.cache, 'NoStore');
  assert.equal(p.retry, null); // POST n'hérite PAS du retry (mutation rejouée = doublon)

  const w = seal(ws('wss://api.example/stream'));
  assert.deepEqual(w.reconnect, { tag: 'Backoff', base: 500, max: 30_000, factor: 2, jitter: 1, maxRetries: 8 });
  assert.equal(w.heartbeat, 20_000);
  assert.deepEqual(w.back, { tag: 'Latest', n: 256 });

  assert.deepEqual(seal(sse('https://api.example/events')).back, { tag: 'Latest', n: 256 });

  const rs = seal(rss('https://example/feed.xml', 300_000));
  assert.equal(rs.codec, 'XmlFeed');
  assert.deepEqual(rs.back, { tag: 'Latest', n: 64 });
  assert.equal(rs.protocol.tag, 'Poll');
  assert.equal(rs.protocol.kind, 'RssAtom');
  assert.equal(rs.protocol.dedupBy, 'Id');

  const jf = seal(jsonfeed('https://example/feed.json', 300_000));
  assert.equal(jf.codec, 'Json');
  assert.equal(jf.protocol.kind, 'JsonFeed');

  assert.equal(seal(rpc('https://api.example/rpc', numSchema())).codec, 'Json');

  const wtd = seal(wt('https://api.example/wt'));
  assert.equal(wtd.codec, 'Cbor');
  assert.equal(wtd.protocol.tag, 'Wt');
  assert.equal(wtd.protocol.poolMax, 4);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. CLASSIFICATION Hot/Reopen + RÉCONCILIATION.
// ════════════════════════════════════════════════════════════════════════════════════════

// base pleinement peuplée (chaque feuille porte une valeur ≠ na, changeable)
const FULL = () => ({
  url: 'https://api.example/v1',
  protocol: Http({ method: Method.Get, body: { tag: 'Empty' }, follow: { tag: 'FollowSameOrigin' }, cache: CacheMode.Default }),
  codec: 'Json',
  schema: numSchema(),
  framing: { tag: 'Whole' },
  auth: { tag: 'TierA', keyRef: 'k1' },
  reconnect: { tag: 'Backoff', base: 500, max: 30_000, factor: 2, jitter: 1, maxRetries: 8 },
  heartbeat: 20_000,
  timeout: 10_000,
  retry: { codes: [502], max: 3 },
  idempotencyKey: { tag: 'Auto' },
  pace: { minInterval: 1000, weight: 1 },
  back: { tag: 'Latest', n: 256 },
  accepts: { lo: 1, hi: 2 },
  maxBarsPerRequest: 1000,
  params: null,
  range: { from: 0, to: 100 },
  dest: { tag: 'Value' },
  progressEveryMs: 100,
});

test('classif — LEAF_TABLE est la SSOT (partition 9 reopen / 9 hot ; a1 : idempotencyKey=hot)', () => {
  const cls = Object.fromEntries(LEAF_TABLE.map((l) => [l.name, l.cls]));
  const reopen = ['url', 'codec', 'schema', 'framing', 'auth', 'accepts', 'params', 'range', 'dest'];
  // a1 (résolution owner-déléguée) : idempotencyKey = en-tête de retry-dedup PAR-REQUÊTE,
  // INERTE sur un type réconcilié persistant ⇒ Hot (Reopen = drop spurious à effet live nul)
  const hot = ['heartbeat', 'timeout', 'back', 'pace', 'retry', 'reconnect', 'maxBarsPerRequest', 'idempotencyKey', 'progressEveryMs'];
  for (const n of reopen) assert.equal(cls[n], 'reopen', n);
  for (const n of hot) assert.equal(cls[n], 'hot', n);
  assert.equal(LEAF_TABLE.filter((l) => l.cls === 'reopen').length, 9);
  assert.equal(LEAF_TABLE.filter((l) => l.cls === 'hot').length, 9);
});

test('reconcile — identique ⇒ nochange', () => {
  assert.deepEqual(reconcileSpec(seal(FULL()), seal(FULL())), { kind: 'nochange' });
});

test('reconcile — matrice de feuille top-level (chaque feuille → sa classe)', () => {
  const cases = [
    ['url', { url: 'https://api.example/v2' }, 'reopen'],
    ['codec', { codec: 'Cbor' }, 'reopen'],
    ['schema', { schema: strSchema() }, 'reopen'],
    ['framing', { framing: { tag: 'Lines' } }, 'reopen'],
    ['auth', { auth: { tag: 'Public' } }, 'reopen'],
    ['accepts', { accepts: { lo: 1, hi: 3 } }, 'reopen'],
    ['range', { range: { from: 0, to: 200 } }, 'reopen'],
    ['dest', { dest: { tag: 'File' } }, 'reopen'],
    ['idempotencyKey', { idempotencyKey: { tag: 'Header', name: 'X-Idem' } }, 'hot'], // a1
    ['heartbeat', { heartbeat: 5000 }, 'hot'],
    ['timeout', { timeout: 5000 }, 'hot'],
    ['back', { back: { tag: 'Latest', n: 128 } }, 'hot'],
    ['pace', { pace: { minInterval: 2000, weight: 1 } }, 'hot'],
    ['retry', { retry: { codes: [503], max: 2 } }, 'hot'],
    ['reconnect', { reconnect: { tag: 'NoReconnect' } }, 'hot'],
    ['maxBarsPerRequest', { maxBarsPerRequest: 500 }, 'hot'],
    ['progressEveryMs', { progressEveryMs: 200 }, 'hot'],
  ];
  for (const [leaf, patch, kind] of cases) {
    const r = reconcileSpec(seal(FULL()), seal(withSpec(FULL(), patch)));
    assert.equal(r.kind, kind, `${leaf} attendu ${kind}, reçu ${r.kind}`);
    if (kind === 'reopen') assert.ok(r.reasons.includes(leaf), `${leaf} absent des raisons`);
    else assert.ok(r.changes.some((c) => c.leaf === leaf), `${leaf} absent des changements`);
  }
});

test('reconcile — na ⇄ valeur compte comme un changement', () => {
  assert.equal(reconcileSpec(seal(FULL()), seal(withSpec(FULL(), { auth: null }))).kind, 'reopen'); // valeur → na (reopen)
  assert.equal(reconcileSpec(seal(FULL()), seal(withSpec(FULL(), { heartbeat: null }))).kind, 'hot'); // valeur → na (hot)
});

test('reconcile — schemaEq STRUCTUREL par kindEq (r1 : showKind aveugle aux charges de variant)', () => {
  const wrap = (k) => ({ kind: record([{ name: 'x', kind: k }]) });
  const varK = (name, payload) => ({ k: 'variant', name, ctors: [{ name: 'A', payload }] });
  const mk = (schema) => seal(withSpec(FULL(), { schema, codec: 'Json' }));
  // structure identique, objet DIFFÉRENT → nochange (pas de reopen inutile)
  assert.equal(reconcileSpec(mk(numSchema()), mk(numSchema())).kind, 'nochange');
  // feuilles scalaires (l'ancien cas faible) → reopen
  assert.equal(reconcileSpec(mk(numSchema()), mk(strSchema())).kind, 'reopen');
  // CHARGE de variant différente (num→string) : showKind rend « record{x: Tag} » pour LES DEUX,
  // kindEq distingue → reopen (sinon décodeur périmé silencieux)
  assert.equal(reconcileSpec(mk(wrap(varK('Tag', [NUM]))), mk(wrap(varK('Tag', [STRING])))).kind, 'reopen');
  assert.equal(reconcileSpec(mk(wrap(varK('Tag', [NUM]))), mk(wrap(varK('Tag', [NUM])))).kind, 'nochange');
  // variant NOMMÉ, ctors entièrement différents : showKind ne montre que le nom → reopen requis
  const vFooA = { k: 'variant', name: 'Foo', ctors: [{ name: 'A', payload: [NUM] }] };
  const vFooB = { k: 'variant', name: 'Foo', ctors: [{ name: 'B', payload: [STRING] }, { name: 'C', payload: [] }] };
  assert.equal(reconcileSpec(mk(wrap(vFooA)), mk(wrap(vFooB))).kind, 'reopen');
  // meta différentiel (même kind) → reopen ; identique → nochange
  const sMeta = (cap) => ({ kind: record([{ name: 'a', kind: STRING }]), meta: { fields: { a: { stringCapBytes: cap } } } });
  assert.equal(reconcileSpec(mk(sMeta(100)), mk(sMeta(200))).kind, 'reopen');
  assert.equal(reconcileSpec(mk(sMeta(100)), mk(sMeta(100))).kind, 'nochange');
  // accepts différentiel (même kind) → reopen
  const sAcc = (hi) => ({ kind: record([{ name: 'a', kind: NUM }]), accepts: { lo: 1, hi } });
  assert.equal(reconcileSpec(mk(sAcc(2)), mk(sAcc(3))).kind, 'reopen');
});

test('reconcile — précédence : Reopen l\'emporte sur Hot', () => {
  const r = reconcileSpec(seal(FULL()), seal(withSpec(FULL(), { heartbeat: 5000, url: 'https://api.example/v2' })));
  assert.equal(r.kind, 'reopen');
  assert.ok(r.reasons.includes('url'));
});

test('reconcile — protocol : changement de CONSTRUCTEUR ⇒ reopen', () => {
  const a = seal(FULL()); // Http
  const b = seal(withSpec(FULL(), { protocol: Poll({ interval: 60_000, dedupBy: DedupField.Id, kind: FeedKind.RssAtom }) }));
  assert.deepEqual(reconcileSpec(a, b), { kind: 'reopen', reasons: ['protocol'] });
});

test('reconcile — Http.* interne ⇒ reopen (method/body/follow/cache)', () => {
  const base = FULL();
  const H = (o) => withSpec(base, { protocol: Http({ method: Method.Get, body: { tag: 'Empty' }, follow: { tag: 'FollowSameOrigin' }, cache: CacheMode.Default, ...o }) });
  const chk = (patch, reason) => {
    const r = reconcileSpec(seal(base), seal(patch));
    assert.equal(r.kind, 'reopen');
    assert.ok(r.reasons.includes(reason), reason);
  };
  chk(H({ method: Method.Post }), 'protocol.Http.method');
  chk(H({ body: { tag: 'Json', schema: numSchema() } }), 'protocol.Http.body');
  chk(H({ follow: { tag: 'Manual' } }), 'protocol.Http.follow');
  chk(H({ cache: CacheMode.NoStore }), 'protocol.Http.cache');
});

test('reconcile — Ws.subscribe : AJOUT=hot(suffixe) / RETRAIT/réordre/modif=reopen', () => {
  const mk = (subs) => seal(withSpec(ws('wss://x.example/f'), { protocol: Ws({ subprotocols: [], subscribe: subs }) }));
  // AJOUT pur (préfixe) → hot, frames ajoutées portées
  let r = reconcileSpec(mk(['s1']), mk(['s1', 's2', 's3']));
  assert.deepEqual(r, { kind: 'hot', changes: [{ leaf: 'protocol.Ws.subscribe', addedFrames: ['s2', 's3'] }] });
  r = reconcileSpec(mk([]), mk(['s1'])); // depuis vide
  assert.deepEqual(r.changes, [{ leaf: 'protocol.Ws.subscribe', addedFrames: ['s1'] }]);
  // RETRAIT → reopen
  assert.equal(reconcileSpec(mk(['s1', 's2']), mk(['s1'])).kind, 'reopen');
  // réordonnancement → reopen
  assert.equal(reconcileSpec(mk(['s1', 's2']), mk(['s2', 's1'])).kind, 'reopen');
  // modification en place d'une frame existante → reopen
  assert.equal(reconcileSpec(mk(['s1', 's2']), mk(['sX', 's2'])).kind, 'reopen');
  // insertion au milieu (pas un suffixe) → reopen
  assert.equal(reconcileSpec(mk(['s1', 's2']), mk(['s1', 'sMid', 's2'])).kind, 'reopen');
  // identique → nochange
  assert.equal(reconcileSpec(mk(['s1']), mk(['s1'])).kind, 'nochange');
});

test('reconcile — Ws.subprotocols ⇒ reopen', () => {
  const mk = (sp) => seal(withSpec(ws('wss://x.example/f'), { protocol: Ws({ subprotocols: sp, subscribe: [] }) }));
  const r = reconcileSpec(mk(['a']), mk(['a', 'b']));
  assert.equal(r.kind, 'reopen');
  assert.ok(r.reasons.includes('protocol.Ws.subprotocols'));
});

test('reconcile — Poll : interval=hot ; dedupBy/kind=reopen', () => {
  const mk = (o) => seal(withSpec(rss('https://x.example/f', 60_000), { protocol: Poll({ interval: 60_000, dedupBy: DedupField.Id, kind: FeedKind.RssAtom, ...o }) }));
  assert.deepEqual(reconcileSpec(mk({}), mk({ interval: 120_000 })), { kind: 'hot', changes: [{ leaf: 'protocol.Poll.interval' }] });
  assert.equal(reconcileSpec(mk({}), mk({ dedupBy: DedupField.Guid })).kind, 'reopen');
  assert.equal(reconcileSpec(mk({}), mk({ kind: FeedKind.JsonFeed })).kind, 'reopen');
});

test('reconcile — Sse.lastEventId=hot ; Wt.poolMax=reopen', () => {
  const mkSse = (id) => seal(withSpec(sse('https://x.example/e'), { protocol: Sse({ lastEventId: id }) }));
  assert.deepEqual(reconcileSpec(mkSse('a'), mkSse('b')), { kind: 'hot', changes: [{ leaf: 'protocol.Sse.lastEventId' }] });
  const mkWt = (n) => seal(withSpec(wt('https://x.example/w'), { protocol: Wt({ poolMax: n }) }));
  assert.equal(reconcileSpec(mkWt(4), mkWt(8)).kind, 'reopen');
});

test('reconcile — params (avec vars d\'url) ⇒ reopen', () => {
  const mk = (t) => seal(withSpec(rest('https://x.example/s?q={v}'), { params: { v: t } }));
  const r = reconcileSpec(mk('string'), mk('num'));
  assert.equal(r.kind, 'reopen');
  assert.ok(r.reasons.includes('params'));
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. RÉCONCILIATION D'ENSEMBLE (diff Elm keyé) + déterminisme.
// ════════════════════════════════════════════════════════════════════════════════════════

test('reconcileSet — start/stop/update + nochange OMIS', () => {
  const s1 = seal(rest('https://x.example/1'));
  const s2 = seal(rest('https://x.example/2'));
  const s2b = seal(withSpec(rest('https://x.example/2'), { timeout: 5000 })); // k2 change (hot)
  const s3 = seal(rest('https://x.example/3'));
  const old = new Map([['k1', s1], ['k2', s2]]);
  const next = new Map([['k2', s2b], ['k3', s3]]);
  const d = reconcileSet(old, next);
  assert.deepEqual(d.stop, ['k1']);
  assert.equal(d.start.length, 1);
  assert.equal(d.start[0].key, 'k3');
  assert.equal(d.update.length, 1);
  assert.equal(d.update[0].key, 'k2');
  assert.equal(d.update[0].rec.kind, 'hot');
});

test('reconcileSet — clé partagée INCHANGÉE omise de update', () => {
  const s = seal(rest('https://x.example/1'));
  const d = reconcileSet(new Map([['k', s]]), new Map([['k', seal(rest('https://x.example/1'))]]));
  assert.equal(d.update.length, 0); // structurellement identique → nochange → omis
  assert.equal(d.start.length, 0);
  assert.equal(d.stop.length, 0);
});

test('reconcileSet — ordre de clé TRIÉ (déterminisme I7)', () => {
  const s = seal(rest('https://x.example/1'));
  const next = new Map([['z', s], ['a', s], ['m', s]]);
  const d = reconcileSet(new Map(), next);
  assert.deepEqual(d.start.map((x) => x.key), ['a', 'm', 'z']);
  const old = new Map([['z', s], ['a', s], ['m', s]]);
  const d2 = reconcileSet(old, new Map());
  assert.deepEqual(d2.stop, ['a', 'm', 'z']);
});

test('reconcileSet — maps vides', () => {
  const d = reconcileSet(new Map(), new Map());
  assert.deepEqual(d, { start: [], stop: [], update: [] });
});

test('déterminisme — reconcileSpec pur (même entrée → même sortie)', () => {
  const a = seal(FULL());
  const b = seal(withSpec(FULL(), { heartbeat: 1, url: 'https://api.example/z' }));
  assert.deepEqual(reconcileSpec(a, b), reconcileSpec(a, b));
});

test('reconcile — deepEq BORNÉ : champ extra profond / cycle ⇒ total (0 throw/hang) [r4]', () => {
  const deep = (n) => { let o = { leaf: 1 }; for (let i = 0; i < n; i++) o = { nested: o }; return o; };
  // champ extra PROFOND (donnée plate JSON-constructible) survit au scellage (build ne dépouille pas)
  const a = seal(withSpec(FULL(), { back: { tag: 'Latest', n: 256, junk: deep(6000) } }));
  const b = seal(withSpec(FULL(), { back: { tag: 'Latest', n: 256, junk: deep(6000) } }));
  let r;
  assert.doesNotThrow(() => { r = reconcileSpec(a, b); });
  assert.ok(['nochange', 'hot', 'reopen'].includes(r.kind)); // total quel que soit le verdict (fail-safe)
  assert.doesNotThrow(() => reconcileSet(new Map([['k', a]]), new Map([['k', b]]))); // ce que N15 exécute
  // cycles DISTINCTS (objet host vivant) : la borne TERMINE sans WeakSet
  const cycA = {}; cycA.self = cycA; const cycB = {}; cycB.self = cycB;
  const c = seal(withSpec(FULL(), { range: { from: 0, to: 1, junk: cycA } }));
  const d = seal(withSpec(FULL(), { range: { from: 0, to: 1, junk: cycB } }));
  assert.doesNotThrow(() => reconcileSpec(c, d));
});
