// src/flux/net/codec-json.test.mjs — N3 : le codec Json schema-directed (§4.1-§4.4).
//
// Axes : matrice de feuilles (kind × forme de fil) ; EXACTITUDE décimale A11 (parseDec +
// rescale half-even, jamais f64) ; tolerant-reader (§189) absent/null/incompatible/extra ;
// required → DecodeError(field) ; liaisons rename/positionnel (klines) ; strings (vue
// ASCII zéro-copie, échappements, surrogates, caps A12) ; variants external-tag ;
// PROPRIÉTÉ structurelle : tout PRÉFIXE strict d'une trame valide → err, jamais un throw ;
// skip borné ; goldens d'encodage byte-exacts + aller-retour décode∘encode.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitView, promote, isFresh } from './bytes.ts';
import { decodeFrame, encodeFrame } from './codec.ts';
import { decodeJson, encodeJson, SKIP_DEPTH_CAP } from './codec-json.ts';
import { promoteValue, wireString, isView } from './schema.ts';
import { record, vec, STRING, SIGNAL, DIR, NUM, PRICE, TIME, namedKind } from '../lang/kinds.ts';
import { parseDec } from '../lang/decimal.ts';

const enc = new TextEncoder();
const SRC = { gen: 0 };
const view = (s) => emitView(SRC, typeof s === 'string' ? enc.encode(s) : Uint8Array.from(s), 0, (typeof s === 'string' ? enc.encode(s) : s).length);
const DEC2 = namedKind('decimal', [2]);
const DEC8 = namedKind('decimal', [8]);
const dec = (lit) => parseDec(lit + 'd');

const ok = (r) => { assert.ok('ok' in r, `attendu ok, reçu err: ${JSON.stringify('err' in r ? r.err : null)}`); return r.ok; };
const er = (r) => { assert.ok('err' in r, `attendu err, reçu ok: ${JSON.stringify('ok' in r ? r.ok : null)}`); return r.err; };
const dj = (schema, wire) => decodeJson(schema, view(wire));

// ── matrice de feuilles : kind × forme de fil ───────────────────────────────
test('feuilles — matrice kind × forme (nombre, string-wrappé, bool, texte, null, composite)', () => {
  const K = { price: PRICE, num: NUM, sig: SIGNAL, dir: DIR, str: STRING, d2: DEC2, time: TIME };
  const S = (kind) => ({ kind });
  // price/num : nombre nu ET string-wrappé (« les prix Binance voyagent quotés »)
  assert.equal(ok(dj(S(K.price), '107.25')), 107.25);
  assert.equal(ok(dj(S(K.price), '"107.25"')), 107.25);
  assert.equal(ok(dj(S(K.num), '-3e2')), -300);
  assert.equal(ok(dj(S(K.num), '"1.5e-3"')), 0.0015);
  // signal : booléens STRICTS (1/0 → na + diag, déterminisme documenté)
  assert.equal(ok(dj(S(K.sig), 'true')), true);
  assert.equal(ok(dj(S(K.sig), 'false')), false);
  let r = dj(S(K.sig), '1');
  assert.equal(ok(r), null);
  assert.equal(r.diags.length, 1);
  // dir : {-1,0,1} exacts
  assert.equal(ok(dj(S(K.dir), '-1')), -1);
  assert.equal(ok(dj(S(K.dir), '0')), 0);
  r = dj(S(K.dir), '2');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /dir hors domaine/);
  // time : époque ms en nombre ; time-string CÂBLÉE N6 (parseTimeText — ISO puis RFC-822)
  assert.equal(ok(dj(S(K.time), '1499040000000')), 1499040000000);
  r = dj(S(K.time), '"2017-07-03T00:00:00Z"');
  assert.equal(ok(r), 1499040000000); // le point pré-déclaré « na en attendant » est câblé
  assert.equal(r.diags.length, 0);
  assert.equal(ok(dj(S(K.time), '"Mon, 03 Jul 2017 00:00:00 GMT"')), 1499040000000);
  assert.equal(ok(dj(S(K.time), '"2017-07-03T02:00:00\u002b02:00"')), 1499040000000); // échappement RFC-légal
  r = dj(S(K.time), '"not a date"');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /time-string invalide/);
  r = dj(S(K.time), '"' + '2017-07-03T00:00:00Z'.padEnd(80, ' ') + '"'); // > MAX_TIME_TEXT
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /time-string invalide/);
  // null → na pour TOUT kind
  for (const k of Object.values(K)) assert.equal(ok(dj(S(k), 'null')), null);
  // incompatibles → na + diag, la trame survit
  r = dj(S(K.num), '"abc"');
  assert.equal(ok(r), null);
  r = dj(S(K.num), '{"a":1}');
  assert.equal(ok(r), null);
  r = dj(S(K.num), '[1,2]');
  assert.equal(ok(r), null);
});

test('nombres — grammaire RFC stricte : 01, .5, 1., +1, 1e, hex → malformé/na', () => {
  // structurels (token nu malformé = trame cassée : on ne sait plus où on en est)
  for (const bad of ['01', '1.', '- 1', '+1', '1e', '0x10', '.5']) {
    const r = dj({ kind: NUM }, bad);
    assert.ok('err' in r, `« ${bad} » devrait être structurel`);
  }
  // string-wrappés malformés = CONTENU → na + diag (la trame survit)
  for (const bad of ['"01"', '".5"', '"+1"', '"1e"', '""']) {
    const r = dj({ kind: NUM }, bad);
    assert.equal(ok(r), null, bad);
    assert.ok(r.diags.length > 0);
  }
  // -0 : légal, préservé
  assert.equal(ok(dj({ kind: NUM }, '-0')), -0);
  // hors domaine f64
  const r = dj({ kind: NUM }, '1e999');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /hors domaine/);
});

// ── EXACTITUDE décimale (A11 — jamais via f64) ──────────────────────────────
test('decimal — parseDec verbatim + rescale half-even au scale déclaré, nombre OU string', () => {
  const S2 = { kind: DEC2 };
  assert.deepEqual(ok(dj(S2, '107.25')), dec('107.25'));
  assert.deepEqual(ok(dj(S2, '"107.25"')), dec('107.25')); // quoté = le cas REST dominant
  assert.deepEqual(ok(dj(S2, '0.1')), { unscaled: 10n, scale: 2, precision: null }); // 0.10 EXACT
  assert.deepEqual(ok(dj(S2, '0.3')), { unscaled: 30n, scale: 2, precision: null }); // pas de 0.30000000000000004
  // half-even au rescale (A11)
  assert.deepEqual(ok(dj(S2, '107.255')), { unscaled: 10726n, scale: 2, precision: null });
  assert.deepEqual(ok(dj(S2, '107.245')), { unscaled: 10724n, scale: 2, precision: null });
  assert.deepEqual(ok(dj(S2, '107.2451')), { unscaled: 10725n, scale: 2, precision: null }); // > demi ⇒ up
  // sci-notation (spécifiée parseDec) ; négatifs ; gros
  assert.deepEqual(ok(dj(S2, '1.5e3')), { unscaled: 150000n, scale: 2, precision: null });
  assert.deepEqual(ok(dj(S2, '"-0.005"')), { unscaled: 0n, scale: 2, precision: null }); // |demi| exact → pair (0) — half-even, jamais away-from-zero
  const big = ok(dj({ kind: DEC8 }, '"92233720368.54775807"'));
  assert.deepEqual(big, dec('92233720368.54775807'));
});

test('decimal — pin du demi exact négatif (half-even, jamais away-from-zero)', () => {
  // -0.005 au scale 2 : |demi| exact → vers le pair (0 est pair) ⇒ -0.00 = 0
  const r = ok(dj({ kind: DEC2 }, '-0.005'));
  assert.deepEqual(r, { unscaled: 0n, scale: 2, precision: null });
});

// ── tolerant-reader + required (§189) ───────────────────────────────────────
const TRADE = record([
  { name: 'p', kind: DEC2 },
  { name: 'q', kind: NUM },
  { name: 'id', kind: STRING },
]);

test('tolerant-reader — absent→na, extra sauté (objets profonds), incompatible→na+diag, dup dernier-gagne', () => {
  const S = { kind: TRADE };
  let v = ok(dj(S, '{"p":"1.50","junk":{"deep":[1,{"x":[[]]}]},"q":3}'));
  assert.deepEqual(v.p, dec('1.50'));
  assert.equal(v.q, 3);
  assert.equal(v.id, null); // absent → na déterministe
  // incompatible : q string non-numérique → na + diag, les AUTRES champs vivent
  const r = dj(S, '{"p":"1.50","q":true,"id":"x"}');
  v = ok(r);
  assert.equal(v.q, null);
  assert.equal(wireString(v.id), 'x');
  assert.equal(r.diags.length, 1);
  assert.equal(r.diags[0].path, '$.q');
  // clés dupliquées : dernier-gagne (façon JSON.parse)
  v = ok(dj(S, '{"q":1,"q":2}'));
  assert.equal(v.q, 2);
});

test('required — absent/null/incompatible → DecodeError(field, reason), la trame est sautée', () => {
  const S = { kind: TRADE, meta: { fields: { p: { required: true } } } };
  let e = er(dj(S, '{"q":3}'));
  assert.equal(e.field, '$.p');
  assert.match(e.reason, /absent/);
  e = er(dj(S, '{"p":null,"q":3}'));
  assert.equal(e.field, '$.p');
  e = er(dj(S, '{"p":"abc","q":3}'));
  assert.equal(e.field, '$.p');
  // racine required sur trame vide / valeur na
  e = er(decodeJson({ kind: TRADE, meta: { required: true } }, view('')));
  assert.match(e.reason, /vide/);
  e = er(dj({ kind: NUM, meta: { required: true } }, 'null'));
  assert.match(e.reason, /na/);
});

// ── liaisons (§4.4) : renommage + positionnel ───────────────────────────────
test('rename — clés cryptiques {"E":…} ↦ eventTime, y compris IMBRIQUÉ', () => {
  const K = record([
    { name: 'eventTime', kind: TIME },
    { name: 'inner', kind: record([{ name: 'price', kind: DEC2 }]) },
  ]);
  const S = { kind: K, meta: { fields: { eventTime: { wireKey: 'E' }, inner: { wireKey: 'k', fields: { price: { wireKey: 'c' } } } } } };
  const v = ok(dj(S, '{"E":1499040000000,"k":{"c":"0.10"}}'));
  assert.equal(v.eventTime, 1499040000000);
  assert.deepEqual(v.inner.price, dec('0.10'));
  // la clé-CIBLE ne matche PAS quand une wireKey est déclarée (le renommage est total)
  const v2 = ok(dj(S, '{"eventTime":5}'));
  assert.equal(v2.eventTime, null);
});

test('positionnel — la kline Binance : [time,"o","h","l","c","v"], queue manquante→na, extra sauté', () => {
  const KLINE = record([
    { name: 'openTime', kind: TIME },
    { name: 'open', kind: DEC2 },
    { name: 'high', kind: DEC2 },
    { name: 'low', kind: DEC2 },
    { name: 'close', kind: DEC2 },
    { name: 'volume', kind: DEC8 },
  ]);
  const S = { kind: KLINE, meta: { positional: true } };
  const wire = '[1499040000000,"0.01634790","0.80000000","0.01575800","0.01577100","148976.11427815",1499644799999,"ignored"]';
  const r = dj(S, wire);
  const v = ok(r);
  assert.equal(v.openTime, 1499040000000);
  assert.deepEqual(v.open, dec('0.02')); // 0.01634790 → scale 2 half-even → 0.02
  assert.deepEqual(v.volume, dec('148976.11427815'));
  assert.ok(r.diags.some((d) => /surnuméraires/.test(d.reason))); // 2 éléments au-delà : sautés + comptés UNE fois
  // queue manquante → na ; required positionnel absent → err
  const v2 = ok(dj(S, '[1499040000000,"0.01"]'));
  assert.equal(v2.close, null);
  const S3 = { kind: KLINE, meta: { positional: true, fields: { close: { required: true } } } };
  const e = er(dj(S3, '[1499040000000,"0.01"]'));
  assert.match(e.field, /\[4\]/);
});

// ── strings : vue zéro-copie, échappements, caps ────────────────────────────
test('string — ASCII pur = VUE zéro-copie (arène) ; promoteValue la possède', () => {
  const S = { kind: record([{ name: 'id', kind: STRING }]) };
  const r = dj(S, '{"id":"BTCUSDT"}');
  const v = ok(r);
  assert.ok(isView(v.id), 'ASCII sans échappement doit rester une vue');
  assert.equal(wireString(v.id), 'BTCUSDT');
  const { value: p, stale } = promoteValue(v);
  assert.equal(stale, 0);
  assert.ok(p.id instanceof Uint8Array);
  assert.equal(wireString(p.id), 'BTCUSDT');
});

test('string — échappements : courts, \\u, paire de surrogates ; contenu pourri = na+diag (la trame SURVIT)', () => {
  const S = { kind: STRING };
  assert.equal(ok(dj(S, '"a\\"b\\\\c\\/d\\ne\\tf"')), 'a"b\\c/d\ne\tf');
  assert.equal(ok(dj(S, '"\\u0041\\u00e9"')), 'Aé');
  assert.equal(ok(dj(S, '"\\ud834\\udd1e"')), '𝄞'); // paire → U+1D11E
  for (const bad of ['"\\ud834"', '"\\udd1e"', '"\\q"', '"\\u12g4"']) {
    const r = dj(S, bad);
    assert.equal(ok(r), null, bad); // contenu → na, jamais une DecodeError
    assert.ok(r.diags.length > 0, bad);
  }
  // contrôle nu : idem contenu (RFC-invalide, structure intacte)
  const r = decodeJson({ kind: STRING }, view([0x22, 0x61, 0x07, 0x62, 0x22]));
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /contrôle/);
  // structurels : string non terminée / \u tronqué en FIN de trame
  assert.ok('err' in dj(S, '"abc'));
  assert.ok('err' in dj(S, '"ab\\u00'));
});

test('string — caps A12 : ASCII coupe nette ; multi-octets à frontière de scalaire ; diag compté', () => {
  const S = (cap) => ({ kind: STRING, meta: { stringCapBytes: cap } });
  let r = dj(S(4), '"abcdef"');
  assert.equal(wireString(ok(r)), 'abcd');
  assert.match(r.diags[0].reason, /tronquée/);
  // é = 2 octets : cap 3 coupe après 'a'+é (3 octets) ; cap 2 retire é entier
  r = dj(S(3), '"aéb"');
  assert.equal(ok(r), 'aé');
  r = dj(S(2), '"aéb"');
  assert.equal(ok(r), 'a');
  // échappé : le cap compte les octets UTF-8 de SORTIE
  r = dj(S(3), '"\\u00e9\\u00e9"'); // 2+2 octets → cap 3 garde UN é
  assert.equal(ok(r), 'é');
});

// ── vec / variant ───────────────────────────────────────────────────────────
test('vec — cardinal : n exact passe, n+1 → na + diag + RESYNC (le champ suivant vit)', () => {
  const K = record([{ name: 'xs', kind: vec(NUM, 3) }, { name: 'after', kind: NUM }]);
  const S = { kind: K };
  let v = ok(dj(S, '{"xs":[1,2,3],"after":9}'));
  assert.deepEqual(v.xs, [1, 2, 3]);
  const r = dj(S, '{"xs":[1,2,3,4],"after":9}');
  v = ok(r);
  assert.equal(v.xs, null); // débord → na, JAMAIS une troncature silencieuse (§4.4)
  assert.equal(v.after, 9); // resync structurel prouvé
  assert.ok(r.diags.some((d) => /déborde/.test(d.reason)));
  // vec vide, vec de records
  assert.deepEqual(ok(dj({ kind: vec(NUM, 2) }, '[]')), []);
  const vr = ok(dj({ kind: vec(record([{ name: 'a', kind: NUM }]), 2) }, '[{"a":1},{"a":2}]'));
  assert.deepEqual(vr, [{ a: 1 }, { a: 2 }]);
});

const AB = { k: 'variant', name: 'AB', ctors: [{ name: 'More', payload: [NUM] }, { name: 'Done', payload: [] }, { name: 'Pair', payload: [NUM, STRING] }] };

test('variant — external tag : "Done", {"More":5}, {"Pair":[1,"x"]} ; inconnu/arité → na+diag', () => {
  const S = { kind: AB };
  assert.deepEqual(ok(dj(S, '"Done"')), { tag: 'Done', payload: [] });
  assert.deepEqual(ok(dj(S, '{"More":5}')), { tag: 'More', payload: [5] });
  const p = ok(dj(S, '{"Pair":[7,"x"]}'));
  assert.equal(p.tag, 'Pair');
  assert.equal(p.payload[0], 7);
  assert.equal(wireString(p.payload[1]), 'x');
  for (const bad of ['"Unknown"', '{"Unknown":{"deep":[1]}}', '"More"', '{"Done":1}', '{"Pair":[1]}', '5']) {
    const r = dj(S, bad);
    assert.equal(ok(r), null, bad);
    assert.ok(r.diags.length > 0, bad);
  }
});

// ── PROPRIÉTÉ structurelle : préfixes stricts → err, jamais un throw ────────
test('structurel — TOUT préfixe strict d\'une trame valide rend err (total, jamais de throw)', () => {
  const wire = enc.encode('{"p":"1.50","q":[1,2],"s":"a\\u0041é","v":{"More":5},"b":true}');
  const K = record([
    { name: 'p', kind: DEC2 }, { name: 'q', kind: vec(NUM, 4) },
    { name: 's', kind: STRING }, { name: 'v', kind: AB }, { name: 'b', kind: SIGNAL },
  ]);
  const S = { kind: K };
  assert.ok('ok' in decodeJson(S, emitView(SRC, wire, 0, wire.length)));
  for (let i = 0; i < wire.length; i++) {
    const r = decodeJson(S, emitView(SRC, wire.subarray(0, i), 0, i));
    if (i === 0) assert.ok('ok' in r); // trame vide = na tolérant
    else assert.ok('err' in r, `préfixe ${i} devrait être err`);
  }
});

test('structurel — trailing, séparateurs cassés, imbrication sautée > cap', () => {
  assert.match(er(dj({ kind: NUM }, '1 2')).reason, /trailing/);
  assert.ok('err' in dj({ kind: TRADE }, '{"p":1 "q":2}'));
  assert.ok('err' in dj({ kind: TRADE }, '{"p":}'));
  // skip profond : 500 OK, > SKIP_DEPTH_CAP err
  const deep = (n) => '{"junk":' + '['.repeat(n) + ']'.repeat(n) + ',"q":1}';
  const S = { kind: record([{ name: 'q', kind: NUM }]) };
  assert.equal(ok(dj(S, deep(500))).q, 1);
  const e = er(dj(S, deep(SKIP_DEPTH_CAP + 1)));
  assert.match(e.reason, /imbrication/);
});

test('diags bornés — 100 feuilles pourries : 64 gardés + diagsDropped exact', () => {
  const fields = Array.from({ length: 100 }, (_, i) => ({ name: `f${i}`, kind: NUM }));
  const S = { kind: record(fields) };
  const wire = '{' + fields.map((f) => `"${f.name}":"x"`).join(',') + '}';
  const r = dj(S, wire);
  ok(r);
  assert.equal(r.diags.length, 64);
  assert.equal(r.diagsDropped, 36);
});

// ── decodeFrame (catalogue) : BOM document-level, Utf8, Raw ─────────────────
test('decodeFrame — Json : BOM de tête strippé (acte document) ; Utf8 ; Raw zéro-copie', () => {
  const bom = [0xef, 0xbb, 0xbf, ...enc.encode('{"q":1}')];
  const r = decodeFrame('Json', { kind: record([{ name: 'q', kind: NUM }]) }, view(bom));
  assert.equal(ok(r).q, 1);
  // Utf8 : cap + invalide
  assert.equal(ok(decodeFrame('Utf8', { kind: STRING }, view('héllo'))), 'héllo');
  let u = decodeFrame('Utf8', { kind: STRING, meta: { stringCapBytes: 3 } }, view('aéb'));
  assert.equal(ok(u), 'aé');
  u = decodeFrame('Utf8', { kind: STRING }, view([0x61, 0xff]));
  assert.equal(ok(u), null);
  assert.ok('err' in decodeFrame('Utf8', { kind: STRING, meta: { required: true } }, view([0xff])));
  // Raw : vue telle quelle (zéro-copie), cap
  const raw = decodeFrame('Raw', { kind: vec(NUM, 8) }, view([1, 2, 3]));
  const rv = ok(raw);
  assert.ok(isView(rv));
  assert.deepEqual(Array.from(promote(rv)), [1, 2, 3]);
  assert.equal(ok(decodeFrame('Raw', { kind: vec(NUM, 8), meta: { rawCapBytes: 2 } }, view([1, 2, 3]))), null);
});

// ── ENCODE : goldens byte-exacts + aller-retour ─────────────────────────────
test('encode — goldens : ordre du SCHÉMA, zéro espace, decimal canonique, na→null, échappements', () => {
  const K = record([
    { name: 'p', kind: DEC2 }, { name: 'q', kind: NUM }, { name: 'id', kind: STRING },
    { name: 'ok', kind: SIGNAL }, { name: 'v', kind: AB }, { name: 'xs', kind: vec(NUM, 3) },
  ]);
  const S = { kind: K, meta: { fields: { id: { wireKey: 'i' } } } };
  const val = { p: dec('1.50'), q: 3, id: 'a"b\né', ok: true, v: { tag: 'More', payload: [5] }, xs: [1, 2] };
  const r = encodeJson(S, val);
  assert.ok('bytes' in r);
  const txt = new TextDecoder().decode(r.bytes);
  assert.equal(txt, '{"p":1.50,"q":3,"i":"a\\"b\\né","ok":true,"v":{"More":5},"xs":[1,2]}');
  // déterminisme : deux encodes = octets identiques
  const r2 = encodeJson(S, val);
  assert.deepEqual(Array.from(r.bytes), Array.from(r2.bytes));
  // na → null ; variant payload 0 → string nue ; positionnel → array
  const r3 = encodeJson({ kind: K }, { p: null, q: null, id: null, ok: null, v: { tag: 'Done', payload: [] }, xs: null });
  assert.equal(new TextDecoder().decode(r3.bytes), '{"p":null,"q":null,"id":null,"ok":null,"v":"Done","xs":null}');
  const r4 = encodeJson({ kind: record([{ name: 'a', kind: NUM }, { name: 'b', kind: STRING }]), meta: { positional: true } }, { a: 1, b: 'x' });
  assert.equal(new TextDecoder().decode(r4.bytes), '[1,"x"]');
});

test('encode — refus totaux : NaN/Inf, vec > n, dir hors domaine, Dec requis sur decimal', () => {
  assert.ok('encErr' in encodeJson({ kind: NUM }, NaN));
  assert.ok('encErr' in encodeJson({ kind: NUM }, Infinity));
  assert.ok('encErr' in encodeJson({ kind: vec(NUM, 2) }, [1, 2, 3]));
  assert.ok('encErr' in encodeJson({ kind: DIR }, 2));
  assert.ok('encErr' in encodeJson({ kind: DEC2 }, 1.5)); // un f64 nu sur un champ decimal : REFUSÉ (A11)
});

test('aller-retour — decode(encode(v)) ≡ v (post-promotion) sur un corpus mixte', () => {
  const K = record([
    { name: 'p', kind: DEC2 }, { name: 't', kind: TIME }, { name: 'id', kind: STRING },
    { name: 'up', kind: DIR }, { name: 'v', kind: AB }, { name: 'xs', kind: vec(DEC8, 3) },
  ]);
  const S = { kind: K };
  const vals = [
    { p: dec('107.25'), t: 1499040000000, id: 'BTC"é\n𝄞', up: -1, v: { tag: 'Pair', payload: [2, 'x'] }, xs: [dec('0.00000001'), null] },
    { p: null, t: null, id: '', up: 0, v: null, xs: [] },
  ];
  for (const val of vals) {
    const e = encodeJson(S, val);
    assert.ok('bytes' in e);
    const r = decodeJson(S, emitView(SRC, e.bytes, 0, e.bytes.length));
    const got = promoteValue(ok(r)).value;
    // normalise : strings décodées vs promues (bytes) — compare via wireString champ à champ
    assert.deepEqual(got.p, val.p);
    assert.equal(got.t, val.t);
    assert.equal(typeof val.id === 'string' ? wireString(got.id) : got.id, val.id);
    assert.equal(got.up, val.up);
    if (val.v === null) assert.equal(got.v, null);
    else {
      assert.equal(got.v.tag, val.v.tag);
      if (val.v.tag === 'Pair') {
        assert.equal(got.v.payload[0], val.v.payload[0]);
        assert.equal(wireString(got.v.payload[1]), val.v.payload[1]);
      }
    }
    if (val.xs === null) assert.equal(got.xs, null);
    else assert.deepEqual(got.xs, val.xs);
  }
});

test('aller-retour inverse — encode(decode(wire)) = forme canonique stable (double encode idempotent)', () => {
  const S = { kind: TRADE };
  const wire = ' { "id" : "x" , "q" : 2.5 , "p" : "0.1" } ';
  const v1 = promoteValue(ok(dj(S, wire))).value;
  const e1 = encodeJson(S, v1);
  assert.ok('bytes' in e1);
  assert.equal(new TextDecoder().decode(e1.bytes), '{"p":0.10,"q":2.5,"id":"x"}'); // canonique : ordre schéma, 0.10 exact
  const v2 = promoteValue(ok(decodeJson(S, emitView(SRC, e1.bytes, 0, e1.bytes.length)))).value;
  const e2 = encodeJson(S, v2);
  assert.deepEqual(Array.from(e1.bytes), Array.from(e2.bytes)); // point fixe atteint en 1 pas
});

// ── r1 : les sept findings épinglés ─────────────────────────────────────────
test('r1-F1 — feuille string ← non-string DÉLIMITÉ : na+diag (jamais DecodeError hors required)', () => {
  const S = { kind: TRADE };
  for (const wire of ['{"p":"1.50","q":1,"id":42}', '{"id":true}', '{"id":{"a":1}}', '{"id":[1]}']) {
    const r = dj(S, wire);
    const v = ok(r);
    assert.equal(v.id, null, wire);
    assert.ok(r.diags.some((g) => g.path === '$.id'), wire);
  }
  // …mais required + non-string → DecodeError (le canal §189)
  const e = er(dj({ kind: TRADE, meta: { fields: { id: { required: true } } } }, '{"id":42}'));
  assert.equal(e.field, '$.id');
});

test('r1-F2 — record de données {buf, gen, off, src} : décode, promeut, encode SANS throw', async () => {
  const { record: rec2, NUM: N2 } = await import('../lang/kinds.ts');
  const K = rec2([{ name: 'buf', kind: N2 }, { name: 'gen', kind: N2 }, { name: 'off', kind: N2 }, { name: 'src', kind: N2 }]);
  const S = { kind: K };
  const r = dj(S, '{"buf":1,"gen":2,"off":3,"src":4}');
  const v = ok(r);
  const { value: p, stale } = promoteValue(v);
  assert.equal(stale, 0);
  assert.deepEqual(p, { buf: 1, gen: 2, off: 3, src: 4 });
  const e = encodeJson(S, v);
  assert.ok('bytes' in e);
  assert.equal(new TextDecoder().decode(e.bytes), '{"buf":1,"gen":2,"off":3,"src":4}');
});

test('r1-F3 — variant multi-clés : additif §189 — tag = 1ʳᵉ clé, extras drainés, VALEUR GARDÉE', () => {
  const S = { kind: AB };
  let r = dj(S, '{"More":5,"meta":{"deep":[1]},"x":2}');
  assert.deepEqual(ok(r), { tag: 'More', payload: [5] });
  assert.ok(r.diags.some((g) => /additives/.test(g.reason)));
  r = dj(S, '{"Pair":[1,"s"],"z":0}');
  assert.equal(ok(r).tag, 'Pair');
  // inconnu multi-clés : drainé + na (jamais err)
  r = dj(S, '{"Unknown":{"a":1},"v":2}');
  assert.equal(ok(r), null);
});

test('r1-F4 — wireKey/ctor non-ASCII : REFUSÉS à la validation (inappariables byte-à-byte)', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  const K = record([{ name: 'a', kind: NUM }]);
  let out = validateWireSchema({ kind: K, meta: { fields: { a: { wireKey: 'é' } } } });
  assert.ok(out.some((x) => /illégale/.test(x))); // message unifié r2-F-3 (non-ASCII ⊂ illégale)
  out = validateWireSchema({ kind: { k: 'variant', name: 'V', ctors: [{ name: 'Été', payload: [] }] } });
  assert.ok(out.some((x) => /non-ASCII/.test(x)));
});

test('r1-F5 — precision : miroir EXACT de guard (p=0 admet 0 ; |u| ≤ 10^p−1)', () => {
  const P0S2 = { kind: namedKind('decimal', [0, 2]) }; // precision 0, scale 2 — seul 0.00 passe
  assert.deepEqual(ok(dj(P0S2, '0')), { unscaled: 0n, scale: 2, precision: 0 });
  assert.deepEqual(ok(dj(P0S2, '0.00')), { unscaled: 0n, scale: 2, precision: 0 });
  assert.deepEqual(ok(dj(P0S2, '-0.005')), { unscaled: 0n, scale: 2, precision: 0 }); // half-even → 0 : passe la borne
  let r = dj(P0S2, '0.01');
  assert.equal(ok(r), null); // 1n > 10^0−1 → overflow
  assert.match(r.diags[0].reason, /overflow/);
  const P3S2 = { kind: namedKind('decimal', [3, 2]) };
  assert.deepEqual(ok(dj(P3S2, '9.99')), { unscaled: 999n, scale: 2, precision: 3 });
  r = dj(P3S2, '10.00');
  assert.equal(ok(r), null); // 1000n > 999
  // le zéro long (repli parseDec, 17 chiffres) DOIT rendre le même verdict que le court
  assert.deepEqual(ok(dj(P0S2, '0.0000000000000000')), { unscaled: 0n, scale: 2, precision: 0 });
});

test('r1-F6 — virgule terminale STRUCTURELLE partout (RFC), y compris charge de variant', () => {
  assert.ok('err' in dj({ kind: vec(NUM, 4) }, '[1,]'));
  assert.ok('err' in dj({ kind: TRADE }, '{"q":1,}'));
  assert.ok('err' in dj({ kind: AB }, '{"Pair":[1,"s",]}')); // arité BONNE + virgule terminale → err
  // arité courte SANS virgule terminale reste du contenu (na)
  const r = dj({ kind: AB }, '{"Pair":[1]}');
  assert.equal(ok(r), null);
});

test('r1-F7 — tag de variant ÉCHAPPÉ RFC-valide : apparié comme une clé de record', () => {
  const S = { kind: AB };
  assert.deepEqual(ok(dj(S, '{"M\\u006fre":5}')), { tag: 'More', payload: [5] });
  assert.deepEqual(ok(dj(S, '"D\\u006fne"')), { tag: 'Done', payload: [] });
});

// ── r2 : défauts-dans-les-fixes épinglés ────────────────────────────────────
test('r2-F-1 — MARQUE de vue : record {buf:string,off,src,gen} → promote IDEMPOTENT + encode OK', () => {
  const K = record([{ name: 'buf', kind: STRING }, { name: 'off', kind: NUM }, { name: 'src', kind: NUM }, { name: 'gen', kind: NUM }]);
  const S = { kind: K };
  const r = dj(S, '{"buf":"hello","off":1,"src":2,"gen":3}');
  const v = ok(r);
  const p1 = promoteValue(v);
  assert.equal(p1.stale, 0);
  assert.ok(p1.value.buf instanceof Uint8Array); // la sortie légitime qui cassait le duck-typing r1
  const p2 = promoteValue(p1.value); // IDEMPOTENCE : jamais annihilé, jamais stale fantôme
  assert.equal(p2.stale, 0);
  assert.deepEqual(p2.value, p1.value);
  const e = encodeJson(S, p1.value); // aller-retour §4.3 post-promotion
  assert.ok('bytes' in e, JSON.stringify(e));
  assert.equal(new TextDecoder().decode(e.bytes), '{"buf":"hello","off":1,"src":2,"gen":3}');
});

test('r2-F-2 — variant k-aire, charge non-array + clés additives : na + frères VIVANTS', () => {
  const K = record([{ name: 'v', kind: AB }, { name: 'q', kind: NUM }]);
  for (const wire of ['{"v":{"Pair":5,"x":1},"q":7}', '{"v":{"Pair":"oops","v2":2},"q":7}', '{"v":{"Pair":{"a":1},"z":3},"q":7}']) {
    const r = dj({ kind: K }, wire);
    const val = ok(r);
    assert.equal(val.v, null, wire);
    assert.equal(val.q, 7, wire); // le champ frère SURVIT (§4.1)
    assert.ok(r.diags.length > 0, wire);
  }
});

test('r2-F-3 — wireKey quote/backslash/contrôle : REFUSÉES au hash (émission brute)', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  const K = record([{ name: 'a', kind: NUM }]);
  for (const bad of ['a"b', 'a\\b', 'a\nb', 'a\tb', '\x07x']) {
    const out = validateWireSchema({ kind: K, meta: { fields: { a: { wireKey: bad } } } });
    assert.ok(out.some((x) => /illégale/.test(x)), JSON.stringify(bad));
  }
  // l'ASCII imprimable ordinaire passe
  assert.deepEqual(validateWireSchema({ kind: K, meta: { fields: { a: { wireKey: 'E_9~x' } } } }), []);
});

test('r2-F-4 — virgule terminale dans une charge de variant : STRUCTURELLE quelle que soit l\'arité', () => {
  assert.ok('err' in dj({ kind: AB }, '{"Pair":[1,]}')); // arité COURTE + ,] → err (plus jamais « arité »)
  assert.ok('err' in dj({ kind: AB }, '{"Pair":[1,"s",]}')); // arité BONNE + ,] → err (déjà pinné r1)
  // arité courte SANS virgule terminale : reste du contenu (na)
  assert.equal(ok(dj({ kind: AB }, '{"Pair":[1]}')), null);
});

test('r3 — encodeFrame Raw : record {buf,gen} de données → encErr PROPRE (jamais un throw)', async () => {
  const { encodeFrame } = await import('./codec.ts');
  const S = { kind: vec(NUM, 64) };
  for (const v of [{ buf: new Uint8Array(2), gen: 0 }, { buf: new Uint8Array(2), gen: 0, off: 0, len: 2 }, { buf: 1, gen: 2 }]) {
    const r = encodeFrame('Raw', S, v);
    assert.ok('encErr' in r, JSON.stringify(Object.keys(v)));
  }
  // une VRAIE vue marquée passe toujours
  const view = emitView({ gen: 0 }, Uint8Array.from([9, 8]), 0, 2);
  const okr = encodeFrame('Raw', S, view);
  assert.ok('bytes' in okr);
  assert.deepEqual(Array.from(okr.bytes), [9, 8]);
});

// ── r4 : codec↔kind + domaine osc + composition ─────────────────────────────
test('r4-F1 — codec↔kind : Utf8 exige string, Raw exige vec (validation ET décodage) ; n = la borne', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  const { decodeFrame } = await import('./codec.ts');
  assert.ok(validateWireSchema({ kind: record([{ name: 'x', kind: NUM }]) }, 'Utf8').some((x) => /Utf8/.test(x)));
  assert.ok(validateWireSchema({ kind: STRING }, 'Raw').some((x) => /Raw/.test(x)));
  assert.deepEqual(validateWireSchema({ kind: STRING }, 'Utf8'), []);
  assert.deepEqual(validateWireSchema({ kind: vec(NUM, 8) }, 'Raw'), []);
  // décodage : mismatch → err propre (défense en profondeur)
  assert.ok('err' in decodeFrame('Utf8', { kind: record([{ name: 'x', kind: NUM }]) }, view('hello')));
  assert.ok('err' in decodeFrame('Raw', { kind: STRING }, view([1, 2])));
  // le cardinal n du vec EST la borne (§4.1) : 5 octets vers vec(num,4) → na+diag
  const r = decodeFrame('Raw', { kind: vec(NUM, 4) }, view([1, 2, 3, 4, 5]));
  assert.equal(ok(r), null);
  assert.ok(r.diags.some((g) => /déborde/.test(g.reason)));
  assert.ok('ok' in decodeFrame('Raw', { kind: vec(NUM, 8) }, view([1, 2, 3])));
});

test('r4-F2 — osc(lo,hi) : le domaine du treillis s\'oppose au fil (miroir dir), encode symétrique', async () => {
  const { osc } = await import('../lang/kinds.ts');
  const S = { kind: osc(0, 100) };
  assert.equal(ok(dj(S, '55.5')), 55.5);
  assert.equal(ok(dj(S, '0')), 0);
  assert.equal(ok(dj(S, '100')), 100);
  for (const bad of ['250', '-3', '"101"']) {
    const r = dj(S, bad);
    assert.equal(ok(r), null, bad);
    assert.ok(r.diags.some((g) => /osc hors domaine/.test(g.reason)), bad);
  }
  const SF = { kind: osc(-Infinity, Infinity) }; // bornes ouvertes : tout f64 fini passe
  assert.equal(ok(dj(SF, '-1e300')), -1e300);
  assert.ok('encErr' in encodeJson(S, 250));
  assert.ok('bytes' in encodeJson(S, 50));
});

test('r4-(c) — composition §186 : Raw décodé PUIS re-décodé Json (sous-décodage discriminé)', async () => {
  const { decodeFrame } = await import('./codec.ts');
  const inner = enc.encode('{"p":"1.50"}');
  const raw = decodeFrame('Raw', { kind: vec(NUM, 64) }, emitView(SRC, inner, 0, inner.length));
  const rawView = ok(raw);
  assert.ok(isView(rawView));
  const json = decodeFrame('Json', { kind: record([{ name: 'p', kind: DEC2 }]) }, rawView);
  assert.deepEqual(ok(json).p, dec('1.50'));
});

test('r4-(b) — encode Raw : COPIE possédée (muter l\'entrée après ne change pas les octets émis)', async () => {
  const { encodeFrame } = await import('./codec.ts');
  const src = Uint8Array.from([1, 2, 3]);
  const r = encodeFrame('Raw', { kind: vec(NUM, 8) }, src);
  assert.ok('bytes' in r);
  src[0] = 99;
  assert.deepEqual(Array.from(r.bytes), [1, 2, 3]);
});

// ── r5 : paramètres assainis + symétrie encode + verdicts périmés ───────────
test('r5-F1 — cardinal/domaine non-naturels REFUSÉS au hash + fail-closed au compile', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  const { osc } = await import('../lang/kinds.ts');
  for (const [k, re] of [
    [vec(NUM, NaN), /non-naturel/], [vec(NUM, -1), /non-naturel/], [vec(NUM, 2.5), /non-naturel/],
    [osc(100, 0), /osc invalide/], [osc(NaN, NaN), /osc invalide/],
  ]) {
    assert.ok(validateWireSchema({ kind: k }).some((x) => re.test(x)), JSON.stringify(k.k));
  }
  // required inerte refusé (élément de vec, charge de variant)
  assert.ok(validateWireSchema({ kind: vec(NUM, 4), meta: { fields: { '[]': { required: true } } } })
    .some((x) => /inerte/.test(x)));
  assert.ok(validateWireSchema({ kind: AB, meta: { fields: { 'More#0': { required: true } } } })
    .some((x) => /inerte/.test(x)));
  // défense au compile : n NaN → 0 (canal vide-seulement, jamais débridé)
  const r = dj({ kind: vec(NUM, NaN) }, '[1]');
  assert.equal(ok(r), null);
  assert.ok(r.diags.some((g) => /déborde/.test(g.reason)));
  assert.deepEqual(ok(dj({ kind: vec(NUM, NaN) }, '[]')), []);
});

test('r5-F2 — SYMÉTRIE : l\'encode porte les mêmes portes codec↔kind et la même borne n', async () => {
  const { encodeFrame, decodeFrame } = await import('./codec.ts');
  assert.ok('encErr' in encodeFrame('Raw', { kind: vec(NUM, 4) }, Uint8Array.from(Array(10).fill(1)))); // n=4 borne l'ÉMISSION aussi
  assert.ok('encErr' in encodeFrame('Raw', { kind: STRING }, Uint8Array.from([1])));
  assert.ok('encErr' in encodeFrame('Utf8', { kind: NUM }, 'hello'));
  // aller-retour : tout ce que l'encode émet, le décode du même schéma l'accepte
  const S = { kind: vec(NUM, 8) };
  const e = encodeFrame('Raw', S, Uint8Array.from([1, 2, 3]));
  assert.ok('bytes' in e);
  const d2 = decodeFrame('Raw', S, emitView(SRC, e.bytes, 0, e.bytes.length));
  assert.ok('ok' in d2 && d2.ok !== null);
});

test('r5-F3 — vue périmée : err « vue périmée » UNIFORME (Json/Utf8/Raw), jamais une accusation du fil', async () => {
  const { decodeFrame } = await import('./codec.ts');
  const { makeFramer } = await import('./framing.ts');
  const f = makeFramer('WsFrames', 64);
  const [ev] = f.push(enc.encode('{"q":1}'));
  f.push(enc.encode('x')); // tick suivant : ev.view périmée
  for (const [codec, schema] of [
    ['Json', { kind: record([{ name: 'q', kind: NUM }]) }],
    ['Utf8', { kind: STRING }],
    ['Raw', { kind: vec(NUM, 64) }],
  ]) {
    const r = decodeFrame(codec, schema, ev.view);
    assert.ok('err' in r, codec);
    assert.match(r.err.reason, /périmée/, codec);
  }
});

test('r5-F4 — Raw : vec(num,N) SEUL (el string/record refusés, validation ET décode) + required over-cap pinné', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  const { decodeFrame } = await import('./codec.ts');
  assert.ok(validateWireSchema({ kind: vec(STRING, 8) }, 'Raw').some((x) => /vec\(num/.test(x)));
  assert.ok('err' in decodeFrame('Raw', { kind: vec(STRING, 8) }, view([1, 2])));
  const r = decodeFrame('Raw', { kind: vec(NUM, 2), meta: { required: true } }, view([1, 2, 3]));
  assert.ok('err' in r); // over-cap + required → DecodeError (le canal §189)
});

// ── r6 : complétude de l'assainissement au hash ─────────────────────────────
test('r6-F-A — __proto__ : refusé au hash ; défense compile (les 6 preuves du round)', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  const KP = record([{ name: '__proto__', kind: record([{ name: 'x', kind: NUM }]) }, { name: 'q', kind: NUM }]);
  assert.ok(validateWireSchema({ kind: KP }).some((x) => /__proto__/.test(x)));
  assert.ok(validateWireSchema({ kind: { k: 'variant', name: 'V', ctors: [{ name: '__proto__', payload: [] }] } })
    .some((x) => /__proto__/.test(x)));
  // défense (appel non-validé) : la valeur livrée N'EST PAS polluée, le champ EXISTE en propre
  const S = { kind: KP };
  let v = ok(dj(S, '{"__proto__":{"x":1},"q":2}'));
  assert.ok(Object.hasOwn(v, '__proto__'));
  assert.deepEqual(Object.getPrototypeOf(v), Object.prototype); // JAMAIS l'objet du fil
  assert.deepEqual(v['__proto__'], { x: 1 });
  assert.equal(v.q, 2);
  v = ok(dj(S, '{"q":2}')); // absent → na en PROPRE, prototype intact
  assert.ok(Object.hasOwn(v, '__proto__'));
  assert.equal(v['__proto__'], null);
  // required + présent → honoré (le canal §189 ne ment plus)
  const SR = { kind: KP, meta: { fields: { '__proto__': { required: true } } } };
  assert.ok('ok' in dj(SR, '{"__proto__":{"x":1}}'));
  assert.ok('err' in dj(SR, '{"q":1}'));
  // encode : ne FABRIQUE jamais un champ depuis Object.prototype
  const e = encodeJson(S, { q: 2 });
  assert.ok('bytes' in e);
  assert.equal(new TextDecoder().decode(e.bytes), '{"__proto__":null,"q":2}');
  // promoteValue préserve la propriété PROPRE
  const p = promoteValue(ok(dj(S, '{"__proto__":{"x":1},"q":2}')));
  assert.deepEqual(p.value['__proto__'], { x: 1 });
});

test('r6-F-B — méta fantôme sur vec/variant : clés inconnues et positional REFUSÉS (la typo ne rend plus la borne inerte)', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  assert.ok(validateWireSchema({ kind: vec(STRING, 4), meta: { fields: { '0': { stringCapBytes: 8 } } } })
    .some((x) => /clé inconnue/.test(x)));
  assert.ok(validateWireSchema({ kind: AB, meta: { fields: { 'More#7': {} } } }).some((x) => /clé inconnue/.test(x)));
  assert.ok(validateWireSchema({ kind: AB, meta: { fields: { 'Mor#0': {} } } }).some((x) => /clé inconnue/.test(x)));
  assert.ok(validateWireSchema({ kind: vec(NUM, 2), meta: { positional: true } }).some((x) => /positional/.test(x)));
  assert.ok(validateWireSchema({ kind: AB, meta: { positional: true } }).some((x) => /positional/.test(x)));
  // les formes légales passent toujours
  assert.deepEqual(validateWireSchema({ kind: vec(STRING, 4), meta: { fields: { '[]': { stringCapBytes: 8 } } } }), []);
  assert.deepEqual(validateWireSchema({ kind: AB, meta: { fields: { 'More#0': { stringCapBytes: 8 } } } }), []);
});

test('r6-F-C — osc sans AUCUN fini ([-∞,-∞], [+∞,+∞]) : refusé (canal mort) ; (-∞,+∞) vit', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  const { osc } = await import('../lang/kinds.ts');
  assert.ok(validateWireSchema({ kind: osc(-Infinity, -Infinity) }).some((x) => /mort/.test(x)));
  assert.ok(validateWireSchema({ kind: osc(Infinity, Infinity) }).some((x) => /mort/.test(x)));
  assert.deepEqual(validateWireSchema({ kind: osc(-Infinity, Infinity) }), []);
  assert.deepEqual(validateWireSchema({ kind: osc(5, 5) }), []); // singleton vivant
});

// ── r7 : la matrice d'assainissement COMPLÉTÉE (decimal + osc-NaN encode) ───
test('r7-F1 — decimal : scale/precision hors A11 refusés au hash ; compile MORT-SÛR (0 throw, 0 Dec hors-domaine)', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  for (const args of [[2.5], [-1], [NaN], [39], [2.5, 2], [NaN, 2], [-1, 2], [39, 2]]) {
    const k = namedKind('decimal', args.length === 1 ? args : [args[0], args[1]]);
    if (k === null) continue; // namedKind peut refuser — tant mieux
    assert.ok(validateWireSchema({ kind: k }).some((x) => /hors domaine A11/.test(x)), JSON.stringify(args));
  }
  // défense compile (schéma NON validé) : la trame banale ne THROW plus, ne livre plus de Dec pourri
  const bad = { kind: { k: 'dim', dim: { P: 0, V: 0, T: 0, I: 0, rad: 0 }, pt: false, repr: { r: 'decimal', scale: 2.5, precision: null }, trepr: 'machine' } };
  let r = dj(bad, '1.234');
  assert.equal(ok(r), null);
  assert.ok(r.diags.some((g) => /hors-fil/.test(g.reason)));
  const neg = { kind: { k: 'dim', dim: { P: 0, V: 0, T: 0, I: 0, rad: 0 }, pt: false, repr: { r: 'decimal', scale: -1, precision: null }, trepr: 'machine' } };
  r = dj(neg, '12.3');
  assert.equal(ok(r), null); // JAMAIS Dec{scale:-1} (toStringDec émettait « 1. » malformé)
  assert.ok('encErr' in encodeJson(neg, { unscaled: 1n, scale: -1, precision: null }));
});

test('r7-F2 — osc borne NaN : MORT-SÛR des deux côtés (le split décode-na/encode-émis fermé)', async () => {
  const { osc } = await import('../lang/kinds.ts');
  for (const k of [osc(NaN, NaN), osc(NaN, 5), osc(5, NaN)]) {
    const S = { kind: k };
    const r = dj(S, '42');
    assert.equal(ok(r), null);
    assert.ok('encErr' in encodeJson(S, 42)); // fail-open fermé : plus jamais « bytes 42 »
  }
});

// ── r8 : la queue de la racine ──────────────────────────────────────────────
test('r8-F2 — {} contre un variant : na+diag, frères VIVANTS (le dernier site sans peek)', () => {
  const K = record([{ name: 'v', kind: AB }, { name: 'q', kind: NUM }]);
  for (const wire of ['{"v":{},"q":7}', '{"v":{ },"q":7}']) {
    const r = dj({ kind: K }, wire);
    const val = ok(r);
    assert.equal(val.v, null, wire);
    assert.equal(val.q, 7, wire);
    assert.ok(r.diags.some((g) => /variant vide/.test(g.reason)), wire);
  }
  const r = dj({ kind: AB }, '{}');
  assert.equal(ok(r), null);
});

test('r8-F1 — variant : 0 ctors (canal mort) et ctors dupliqués refusés au hash', async () => {
  const { validateWireSchema } = await import('./schema.ts');
  assert.ok(validateWireSchema({ kind: { k: 'variant', name: 'V', ctors: [] } }).some((x) => /canal mort/.test(x)));
  assert.ok(validateWireSchema({ kind: { k: 'variant', name: 'V', ctors: [{ name: 'A', payload: [] }, { name: 'A', payload: [NUM] }] } })
    .some((x) => /dupliqué/.test(x)));
});
