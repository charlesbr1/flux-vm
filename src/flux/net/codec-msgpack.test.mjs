// src/flux/net/codec-msgpack.test.mjs — N5 : le codec MsgPack (spec msgpack, subset).
//
// Axes : goldens de la spec (fixint/negfixint, uint8-64, int8-64, f32/f64, nil/bools,
// fixstr/str8-16, bin, fixarray/16, fixmap) ; doctrine décimale A11 (int/u64-bigint exact,
// texte parseDec, float REFUSÉ) ; tolerant-reader (clés inconnues/non-str sautées, dup
// dernier-gagne, required §189) ; tuple ; vec débord→na+drain ; bin→vec(num,N) vue ;
// variant miroir Json ; subset (ext/fixext → na+diag+saut ; 0xc1 → STRUCTUREL) ; saut
// itératif (bombe 60k-deep, cap 512) ; encode canonique (formes les plus courtes, goldens,
// I7 ×2) ; aller-retour property ; CROSS-CODEC ≡ Cbor (mêmes valeurs, deux fils) ; fuzz.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitView } from './bytes.ts';
import { decodeFrame } from './codec.ts';
import { decodeMsgPack, encodeMsgPack } from './codec-msgpack.ts';
import { decodeCbor, encodeCbor } from './codec-cbor.ts';
import { promoteValue } from './schema.ts';
import { record, vec, STRING, SIGNAL, DIR, NUM, TIME, namedKind, decimalLit, osc } from '../lang/kinds.ts';
import { parseDec, rescale } from '../lang/decimal.ts';

const enc = new TextEncoder();
const SRC = { gen: 0 };
const view = (b) => {
  const u = typeof b === 'string' ? enc.encode(b) : Uint8Array.from(b);
  return emitView(SRC, u, 0, u.length);
};
const hex = (s) => Uint8Array.from(s.replace(/\s/g, '').match(/../g) ?? [], (h) => parseInt(h, 16));
const vhex = (s) => view(hex(s));
const DEC2 = namedKind('decimal', [2]);
const DEC0 = namedKind('decimal', [0]);
const ok = (r) => { assert.ok('ok' in r, `attendu ok, reçu err: ${JSON.stringify('err' in r ? r.err : null)}`); return r.ok; };
const er = (r) => { assert.ok('err' in r, `attendu err, reçu ok: ${JSON.stringify('ok' in r ? r.ok : null)}`); return r.err; };
const S = (kind, meta) => ({ kind, meta });
const dm = (schema, hx) => decodeMsgPack(schema, vhex(hx));
const bytesOf = (r) => { assert.ok('bytes' in r, JSON.stringify(r)); return Buffer.from(r.bytes).toString('hex'); };
const dec = (lit) => parseDec(lit + 'd');
const str = (v) => (typeof v === 'string' ? v
  : v instanceof Uint8Array ? Buffer.from(v).toString('utf8')
  : Buffer.from(v.buf.slice(v.off, v.off + v.len)).toString('utf8'));

// ── goldens spec msgpack (décode) ───────────────────────────────────────────
test('spec — entiers : fixint/negfixint, uint8-64, int8-64 ; u64/i64 arrondi déterministe cible f64', () => {
  for (const [hx, want] of [
    ['00', 0], ['07', 7], ['7f', 127], ['cc80', 128], ['ccff', 255], ['cd0100', 256],
    ['cdffff', 65535], ['ce00010000', 65536], ['ceffffffff', 4294967295],
    ['cf0000000100000000', 4294967296], ['cf000000e8d4a51000', 1000000000000],
    ['ff', -1], ['e0', -32], ['d0df', -33], ['d080', -128], ['d1ff7f', -129], ['d18000', -32768],
    ['d2ffff7fff', -32769], ['d280000000', -2147483648], ['d3fffffffeffffffff', -4294967297],
  ]) {
    assert.equal(ok(dm(S(NUM), hx)), want, hx);
  }
  assert.equal(ok(dm(S(NUM), 'cfffffffffffffffff')), 18446744073709551616); // ≡ Number(BigInt)
  assert.equal(ok(dm(S(NUM), 'd38000000000000000')), -9223372036854775808);
});

test('spec — floats/nil/bools/strings/bin/arrays/maps ; NaN/±Inf → na + diag', () => {
  assert.equal(ok(dm(S(NUM), 'ca42f60000')), 123.0); // f32
  assert.equal(ok(dm(S(NUM), 'cb3ff199999999999a')), 1.1);
  assert.ok(Object.is(ok(dm(S(NUM), 'cb8000000000000000')), -0)); // -0 préservé au décode
  let r = dm(S(NUM), 'cb7ff0000000000000');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /NaN|Inf/i);
  assert.equal(ok(dm(S(NUM), 'c0')), null); // nil → na silencieux
  assert.equal(ok(dm(S(SIGNAL), 'c2')), false);
  assert.equal(ok(dm(S(SIGNAL), 'c3')), true);
  assert.equal(ok(dm(S(STRING), 'a0')), '');
  assert.equal(str(ok(dm(S(STRING), 'a161'))), 'a');
  assert.equal(ok(dm(S(STRING), 'a2c3bc')), 'ü');
  assert.equal(str(ok(dm(S(STRING), 'd9203030303030303030303030303030303030303030303030303030303030303030'.slice(0, 4) + '61'.repeat(32)))), 'a'.repeat(32)); // str8
  assert.deepEqual(ok(dm(S(vec(NUM, 4)), '90')), []);
  assert.deepEqual(ok(dm(S(vec(NUM, 4)), '93010203')), [1, 2, 3]);
  const bv = ok(dm(S(vec(NUM, 8)), 'c403010203')); // bin8 → vue bornée
  assert.equal(bv.len, 3);
  const R = record([{ name: 'a', kind: NUM }, { name: 'b', kind: vec(NUM, 4) }]);
  assert.deepEqual(ok(dm(S(R), '82a16101a16292 0203')), { a: 1, b: [2, 3] });
});

// ── doctrine décimale A11 ───────────────────────────────────────────────────
test('decimal — int/u64-bigint = route EXACTE ; float REFUSÉ ; texte = parseDec (half-even)', () => {
  assert.deepEqual(ok(dm(S(DEC2), '64')), dec('100.00'));
  assert.deepEqual(ok(dm(S(DEC0), 'cf1000000000000000')), { unscaled: 1152921504606846976n, scale: 0, precision: null });
  assert.deepEqual(ok(dm(S(DEC0), 'd3f000000000000000')), { unscaled: -1152921504606846976n, scale: 0, precision: null });
  let r = dm(S(DEC2), 'cb3ff199999999999a');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /decimal via f64 interdit/);
  assert.deepEqual(ok(dm(S(DEC2), 'a6' + Buffer.from('107.25').toString('hex'))), dec('107.25'));
  assert.deepEqual(ok(dm(S(DEC2), 'a5' + Buffer.from('1.005').toString('hex'))), rescale(dec('1.005'), 2, null));
});

// ── tolerant-reader / composites ────────────────────────────────────────────
const TRADE = record([
  { name: 'px', kind: DEC2 }, { name: 'qty', kind: NUM }, { name: 'sym', kind: STRING },
]);
const TMETA = { fields: { px: { wireKey: 'p' } } };
const MSG = { k: 'variant', name: 'Msg', ctors: [
  { name: 'Ping', payload: [] },
  { name: 'Px', payload: [DEC2] },
  { name: 'Pair', payload: [NUM, STRING] },
] };

test('record — wireKey, clés inconnues/INT sautées, dup dernier-gagne, required §189 ; tuple', () => {
  // {"p":"1.50", 7:"intkey", "zz":{"x":[1,2]}, "qty":3, "sym":"BTC"}
  const wire = '85 a170 a4312e3530 07 a6696e746b6579 a27a7a 81a17892 0102 a3717479 03 a373796d a3425443';
  const r = decodeMsgPack(S(TRADE, TMETA), vhex(wire));
  const v = ok(r);
  assert.deepEqual(v.px, dec('1.50'));
  assert.equal(v.qty, 3);
  assert.equal(str(v.sym), 'BTC');
  assert.equal(r.diags.length, 0); // projection silencieuse §4.1
  assert.equal(ok(dm(S(record([{ name: 'a', kind: NUM }])), '82a16101a1612a')).a, 42); // dup dernier-gagne
  const REQ = { fields: { qty: { required: true } } };
  assert.match(er(dm(S(TRADE, REQ), '81a373796da3425443')).reason, /required : champ absent/);
  assert.match(er(dm(S(TRADE, REQ), '81a3717479a178')).reason, /required : champ na\/incompatible/);
  // tuple positionnel
  const PM = { positional: true };
  const tv = ok(dm(S(TRADE, PM), '94 a4322e3530 05 a3455448 c2')); // 4 éléments : extra sauté + diag
  assert.deepEqual(tv.px, dec('2.50'));
  assert.equal(tv.qty, 5);
});

test('vec — débord → na + drain (frères survivent) ; variant 4 formes + additives + {}', () => {
  const R = record([{ name: 'v', kind: vec(NUM, 2) }, { name: 'w', kind: NUM }]);
  const r = decodeMsgPack(S(R), vhex('82 a176 93010203 a177 07'));
  const v = ok(r);
  assert.equal(v.v, null);
  assert.equal(v.w, 7);
  assert.match(r.diags[0].reason, /déborde le cardinal 2/);
  assert.deepEqual(ok(dm(S(MSG), 'a450696e67')), { tag: 'Ping', payload: [] });
  assert.deepEqual(ok(dm(S(MSG), '81a25078a4312e3235')), { tag: 'Px', payload: [dec('1.25')] });
  const pair = promoteValue(ok(dm(S(MSG), '81a45061697292 07 a26869'))).value;
  assert.deepEqual({ ...pair, payload: [pair.payload[0], str(pair.payload[1])] }, { tag: 'Pair', payload: [7, 'hi'] });
  let rr = dm(S(MSG), '80'); // {} → na (r8-F2)
  assert.equal(ok(rr), null);
  assert.match(rr.diags[0].reason, /variant vide/);
  rr = dm(S(MSG), '82 a25078 a4312e3235 a165 07'); // additives → valeur GARDÉE (r1-F3)
  assert.deepEqual(ok(rr), { tag: 'Px', payload: [dec('1.25')] });
  assert.match(rr.diags[0].reason, /clés additives/);
  rr = dm(S(MSG), '81a450616972 93 07 a26869 c2'); // arité 3 ≠ 2 → na
  assert.equal(ok(rr), null);
  assert.match(rr.diags[0].reason, /arité/);
});

// ── subset : ext/0xc1 ; structurel ; saut ───────────────────────────────────
test('subset — ext/fixext → na + diag + RESYNC ; 0xc1 → STRUCTUREL ; longueurs menteuses', () => {
  const R = record([{ name: 'a', kind: NUM }, { name: 'b', kind: NUM }]);
  // {"a": fixext4(type=-1, payload 4o), "b": 5} — timestamp ext
  let r = decodeMsgPack(S(R), vhex('82 a161 d6ff514b67b0 a162 05'));
  let v = ok(r);
  assert.equal(v.a, null);
  assert.equal(v.b, 5);
  assert.match(r.diags[0].reason, /ext MsgPack/);
  r = decodeMsgPack(S(R), vhex('82 a161 c7 02 05 abcd a162 07')); // ext8(2, type 5)
  v = ok(r);
  assert.equal(v.a, null);
  assert.equal(v.b, 7);
  assert.match(er(dm(S(NUM), 'c1')).reason, /0xc1/);
  assert.match(er(dm(S(STRING), 'aa6162')).reason, /fin de trame/); // fixstr(10) mais 2 octets
  assert.match(er(dm(S(NUM), 'cf00000001')).reason, /fin de trame/); // u64 tronqué
  assert.match(er(dm(S(NUM), '01 02')).reason, /trailing/);
  assert.equal(ok(decodeMsgPack(S(NUM), view([]))), null); // trame vide → na
  assert.match(er(decodeMsgPack(S(NUM, { required: true }), view([]))).reason, /trame vide/);
});

test('saut — bombe 60k-deep ITÉRATIVE ; cap 512 en contenu sauté ; 500-deep passe', () => {
  const R = record([{ name: 'x', kind: NUM }]);
  const deep = new Uint8Array(60000);
  deep.fill(0x91); // array(1) imbriqué
  const frame = new Uint8Array(4 + 60000 + 1 + 3);
  frame.set(hex('82a27a7a'), 0);
  frame.set(deep, 4);
  frame[4 + 60000] = 0x01;
  frame.set(hex('a17810'), 4 + 60000 + 1);
  assert.match(er(decodeMsgPack(S(R), view(frame))).reason, /imbrication > 512/);
  const okd = new Uint8Array(500 + 1);
  okd.fill(0x91);
  okd[500] = 0x01;
  const f2 = new Uint8Array(4 + okd.length + 3);
  f2.set(hex('82a27a7a'), 0);
  f2.set(okd, 4);
  f2.set(hex('a17811'), 4 + okd.length);
  assert.equal(ok(decodeMsgPack(S(R), view(f2))).x, 17);
});

// ── ENCODE canonique ────────────────────────────────────────────────────────
test('encode — formes les plus courtes (goldens spec), nil, ordre schéma, I7 ×2, portes', () => {
  assert.equal(bytesOf(encodeMsgPack(S(NUM), 0)), '00');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), 127)), '7f');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), 128)), 'cc80');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), 256)), 'cd0100');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), 65536)), 'ce00010000');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), 4294967296)), 'cf0000000100000000');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), -1)), 'ff');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), -32)), 'e0');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), -33)), 'd0df');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), -129)), 'd1ff7f');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), -32769)), 'd2ffff7fff');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), -4294967297)), 'd3fffffffeffffffff');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), 1.5)), 'cb3ff8000000000000');
  assert.equal(bytesOf(encodeMsgPack(S(NUM), -0)), '00'); // -0 → int 0 (canon)
  assert.equal(bytesOf(encodeMsgPack(S(NUM), null)), 'c0');
  assert.equal(bytesOf(encodeMsgPack(S(STRING), 'a')), 'a161');
  assert.equal(bytesOf(encodeMsgPack(S(STRING), 'x'.repeat(32))), 'd920' + '78'.repeat(32));
  assert.equal(bytesOf(encodeMsgPack(S(DEC2), dec('1.50'))), 'a4' + Buffer.from('1.50').toString('hex'));
  const v = { px: dec('1.50'), qty: 3, sym: 'BTC' };
  const b1 = bytesOf(encodeMsgPack(S(TRADE, TMETA), v));
  assert.equal(b1, '83' + 'a170' + 'a4312e3530' + 'a3717479' + '03' + 'a373796d' + 'a3425443');
  assert.equal(bytesOf(encodeMsgPack(S(TRADE, TMETA), v)), b1);
  assert.match(encodeMsgPack(S(NUM), NaN).encErr, /NaN/);
  assert.match(encodeMsgPack(S(vec(NUM, 2)), [1, 2, 3]).encErr, /cardinal 2/);
  assert.match(encodeMsgPack(S(vec(NUM, 2)), Uint8Array.from([1, 2, 3])).encErr, /bytes débordent/);
  assert.match(encodeMsgPack(S(DEC2), 1.5).encErr, /Dec attendu/);
  assert.equal(bytesOf(encodeMsgPack(S(vec(NUM, 8)), Uint8Array.from([1, 2, 3]))), 'c403010203'); // bin8
});

// ── aller-retour + CROSS-CODEC ≡ Cbor + fuzz ────────────────────────────────
const RICH = record([
  { name: 'px', kind: DEC2 }, { name: 'qty', kind: NUM }, { name: 'sym', kind: STRING },
  { name: 'ok', kind: SIGNAL }, { name: 'dir', kind: DIR }, { name: 't', kind: TIME },
  { name: 'tags', kind: vec(STRING, 4) }, { name: 'msg', kind: MSG },
]);

function canon(x) {
  if (x instanceof Uint8Array) return Buffer.from(x).toString('utf8');
  if (Array.isArray(x)) return x.map(canon);
  if (x !== null && typeof x === 'object' && !('unscaled' in x)) {
    const o = {};
    for (const [k, v] of Object.entries(x)) o[k] = canon(v);
    return o;
  }
  return x;
}
const rngOf = (seed) => {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
function genRich(rng) {
  const rstr = () => ['', 'a', 'é水𐅑', 'x'.repeat(40), '\u{feff}mid', 'ctrl\u{01}ok'][Math.floor(rng() * 6)];
  return {
    px: rng() < 0.15 ? null : { unscaled: BigInt(Math.floor(rng() * 200001) - 100000), scale: 2, precision: null },
    qty: rng() < 0.15 ? null : (rng() < 0.5 ? Math.floor(rng() * 1e9) - 5e8 : (Math.floor(rng() * 2001) - 1000) / 8 || 0),
    sym: rng() < 0.15 ? null : rstr(),
    ok: rng() < 0.15 ? null : rng() < 0.5,
    dir: rng() < 0.15 ? null : [-1, 0, 1][Math.floor(rng() * 3)],
    t: rng() < 0.15 ? null : 1499040000000 + Math.floor(rng() * 1e6),
    tags: rng() < 0.15 ? null : Array.from({ length: Math.floor(rng() * 4) }, rstr),
    msg: rng() < 0.3 ? null : (rng() < 0.34 ? { tag: 'Ping', payload: [] } : rng() < 0.5
      ? { tag: 'Px', payload: [{ unscaled: BigInt(Math.floor(rng() * 2001) - 1000), scale: 2, precision: null }] }
      : { tag: 'Pair', payload: [Math.floor(rng() * 100), rstr()] }),
  };
}

test('aller-retour — 3000 valeurs riches : decode(encode(v)) ≡ v', () => {
  const rng = rngOf(0x3355);
  for (let i = 0; i < 3000; i++) {
    const v = genRich(rng);
    const b = encodeMsgPack(S(RICH), v);
    assert.ok('bytes' in b, JSON.stringify(b));
    const back = promoteValue(ok(decodeMsgPack(S(RICH), view(b.bytes)))).value;
    assert.deepEqual(canon(back), canon(promoteValue(v).value));
  }
});

test('CROSS-CODEC — 2000 valeurs : Cbor et MsgPack décodent la MÊME valeur (deux fils, un modèle)', () => {
  const rng = rngOf(0xcc0c);
  for (let i = 0; i < 2000; i++) {
    const v = genRich(rng);
    const bc = encodeCbor(S(RICH), v);
    const bm = encodeMsgPack(S(RICH), v);
    assert.ok('bytes' in bc && 'bytes' in bm);
    const vc = promoteValue(ok(decodeCbor(S(RICH), view(bc.bytes)))).value;
    const vm = promoteValue(ok(decodeMsgPack(S(RICH), view(bm.bytes)))).value;
    assert.deepEqual(canon(vc), canon(vm));
  }
});

test('r2-F1 — bigSeen >32 champs : round-trip 40 slots, required absent/na (LES DEUX codecs)', () => {
  const F = Array.from({ length: 40 }, (_, i) => ({ name: 'f' + i, kind: NUM }));
  const S40 = S(record(F));
  const val = Object.fromEntries(F.map((f, i) => [f.name, i]));
  const S39 = S(record(F.filter((f) => f.name !== 'f37')));
  const v39 = { ...val };
  delete v39.f37;
  const SREQ = S(record(F), { fields: { f37: { required: true } } });
  for (const [encf, decf] of [[encodeCbor, decodeCbor], [encodeMsgPack, decodeMsgPack]]) {
    const b = encf(S40, val);
    assert.ok('bytes' in b);
    assert.deepEqual(ok(decf(S40, view(b.bytes))), val); // les 40 slots VUS (tampon bigSeen)
    // required à l'index 37 (> 32) : ABSENT du fil → err (la branche unseen de bigSeen)
    const b39 = encf(S39, v39);
    assert.match(er(decf(SREQ, view(b39.bytes))).reason, /required : champ absent/);
    // na émis sur le champ required → err na/incompatible
    const bna = encf(S40, { ...val, f37: null });
    assert.match(er(decf(SREQ, view(bna.bytes))).reason, /required : champ na/);
  }
});

test('fuzz totalité — 25k trames aléatoires : jamais un throw ; decodeFrame sans strip BOM', () => {
  const rng = rngOf(0x9bac);
  const SCHEMAS = [S(RICH), S(TRADE, TMETA), S(NUM), S(STRING), S(vec(NUM, 4)), S(MSG), S(DEC2)];
  for (let i = 0; i < 25000; i++) {
    const len = Math.floor(rng() * 48);
    const b = new Uint8Array(len);
    for (let j = 0; j < len; j++) b[j] = Math.floor(rng() * 256);
    const r = decodeMsgPack(SCHEMAS[Math.floor(rng() * SCHEMAS.length)], view(b));
    assert.ok('ok' in r || 'err' in r);
  }
  const src = { gen: 0 };
  const stale = emitView(src, hex('01'), 0, 1);
  src.gen = 1;
  assert.match(er(decodeFrame('MsgPack', S(NUM), stale)).reason, /vue périmée/);
});
