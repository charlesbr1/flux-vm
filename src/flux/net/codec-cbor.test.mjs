// src/flux/net/codec-cbor.test.mjs — N5 : le codec Cbor (RFC 8949, subset déterministe).
//
// Axes : goldens RFC 8949 Appendix A (ints/floats f16-f32-f64/bools/null/strings/arrays/
// maps) ; doctrine décimale A11 (int exact — bigint 64-bit compris —, texte parseDec,
// FLOAT REFUSÉ) + différentiel texte ≡ Number/parseDec (les lanes N3/N4) ; tolerant-reader
// (clés inconnues/int sautées, dup dernier-gagne, required §189) ; tuple positionnel ;
// vec débord→na+drain (frères survivent) ; bytes→vec(num,N) vue bornée ; variant 4 formes
// miroir Json ; subset (indéfini/tags/simples → na+diag, resync PROUVÉ) ; saut itératif
// (bombe 100k-deep SANS récursion, cap 512 en imbrication de CONTENU sauté) ; encode
// canonique (formes les plus courtes, goldens byte-exacts, ordre schéma, I7 ×2) ;
// aller-retour property ; totalité (fuzz 0-throw) ; cross-codec ≡ Json (mêmes valeurs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitView } from './bytes.ts';
import { decodeFrame, encodeFrame } from './codec.ts';
import { decodeCbor, encodeCbor } from './codec-cbor.ts';
import { decodeJson } from './codec-json.ts';
import { promoteValue, validateWireSchema } from './schema.ts';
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
const dc = (schema, hx) => decodeCbor(schema, vhex(hx));
const bytesOf = (r) => { assert.ok('bytes' in r, JSON.stringify(r)); return Buffer.from(r.bytes).toString('hex'); };
const dec = (lit) => parseDec(lit + 'd');
const str = (v) => (typeof v === 'string' ? v
  : v instanceof Uint8Array ? Buffer.from(v).toString('utf8')
  : Buffer.from(v.buf.slice(v.off, v.off + v.len)).toString('utf8'));

// ── goldens RFC 8949 Appendix A (décode) ────────────────────────────────────
test('RFC 8949 A — entiers : formes 0..23/u8/u16/u32/u64, négatifs major 1', () => {
  for (const [hx, want] of [
    ['00', 0], ['01', 1], ['0a', 10], ['17', 23], ['1818', 24], ['1819', 25], ['1864', 100],
    ['1903e8', 1000], ['1a000f4240', 1000000], ['1b000000e8d4a51000', 1000000000000],
    ['20', -1], ['29', -10], ['3863', -100], ['3903e7', -1000],
  ]) {
    assert.equal(ok(dc(S(NUM), hx)), want, hx);
  }
  // u64 max → arrondi IEEE déterministe (≡ Number(BigInt)) pour une cible f64
  assert.equal(ok(dc(S(NUM), '1bffffffffffffffff')), 18446744073709551616);
  assert.equal(ok(dc(S(NUM), '3bffffffffffffffff')), -18446744073709551616);
});

test('RFC 8949 A — floats f16/f32/f64 (élargissement exact) ; NaN/±Inf → na + diag', () => {
  for (const [hx, want] of [
    ['f90000', 0.0], ['f93c00', 1.0], ['f93e00', 1.5], ['f97bff', 65504.0],
    ['f90001', 5.960464477539063e-8], ['f90400', 0.00006103515625], ['f9c400', -4.0],
    ['fa47c35000', 100000.0], ['fa7f7fffff', 3.4028234663852886e38],
    ['fb3ff199999999999a', 1.1], ['fbc010666666666666', -4.1], ['fb7e37e43c8800759c', 1.0e300],
  ]) {
    assert.equal(ok(dc(S(NUM), hx)), want, hx);
  }
  assert.ok(Object.is(ok(dc(S(NUM), 'f98000')), -0)); // -0 f16 préservé au décode
  for (const hx of ['f97c00', 'f9fc00', 'f97e00', 'fa7f800000', 'fb7ff0000000000000']) {
    const r = dc(S(NUM), hx); // +Inf/-Inf/NaN (f16/f32/f64)
    assert.equal(ok(r), null, hx);
    assert.match(r.diags[0].reason, /NaN|Inf/i);
  }
});

test('RFC 8949 A — bools/null/undefined/strings/arrays/maps', () => {
  assert.equal(ok(dc(S(SIGNAL), 'f4')), false);
  assert.equal(ok(dc(S(SIGNAL), 'f5')), true);
  assert.equal(ok(dc(S(NUM), 'f6')), null); // null → na silencieux
  assert.equal(ok(dc(S(NUM), 'f7')), null); // undefined → na silencieux
  assert.equal(ok(dc(S(STRING), '60')), '');
  assert.equal(str(ok(dc(S(STRING), '6161'))), 'a');
  assert.equal(str(ok(dc(S(STRING), '6449455446'))), 'IETF');
  assert.equal(ok(dc(S(STRING), '62c3bc')), 'ü'); // non-ASCII → string décodée stricte
  assert.equal(ok(dc(S(STRING), '63e6b0b4')), '水');
  assert.equal(ok(dc(S(STRING), '64f0908591')), '𐅑');
  assert.deepEqual(ok(dc(S(vec(NUM, 4)), '80')), []);
  assert.deepEqual(ok(dc(S(vec(NUM, 4)), '83010203')), [1, 2, 3]);
  const R = record([{ name: 'a', kind: NUM }, { name: 'b', kind: vec(NUM, 4) }]);
  assert.deepEqual(ok(dc(S(R), 'a26161016162820203')), { a: 1, b: [2, 3] });
});

// ── doctrine décimale A11 ───────────────────────────────────────────────────
test('decimal — int de fil = route EXACTE (u64 bigint compris) ; float REFUSÉ ; texte = parseDec', () => {
  assert.deepEqual(ok(dc(S(DEC2), '1864')), dec('100.00')); // int 100 → 10000n scale 2
  assert.deepEqual(ok(dc(S(DEC2), '20')), dec('-1.00'));
  // 2^60 vers decimal(0) : bigint EXACT (Number arrondirait)
  assert.deepEqual(ok(dc(S(DEC0), '1b1000000000000000')), { unscaled: 1152921504606846976n, scale: 0, precision: null });
  assert.deepEqual(ok(dc(S(DEC0), '3b0fffffffffffffff')), { unscaled: -1152921504606846976n, scale: 0, precision: null });
  // float → decimal : REFUSÉ (A11)
  let r = dc(S(DEC2), 'fb3ff199999999999a');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /decimal via f64 interdit/);
  // texte "107.25" → parseDec/fast-path (le string-wrappé binaire)
  assert.deepEqual(ok(dc(S(DEC2), '663130372e3235')), dec('107.25'));
  assert.deepEqual(ok(dc(S(DEC2), '65312e303035')), rescale(dec('1.005'), 2, null)); // half-even
  // precision gardée (miroir mkDecChecked) — 100.00 déborde decimal(2,4)
  r = dc(S(decimalLit(2, 4)), '1864');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /decimal-overflow/);
});

test('différentiel texte — 12k tokens × 3 lanes ≡ Number / parseDec+rescale (le miroir wire-tree)', () => {
  let a = 0x9e37;
  const rng = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const tok = () => {
    let s = rng() < 0.3 ? '-' : '';
    const il = 1 + Math.floor(rng() * (rng() < 0.8 ? 8 : 19));
    s += il === 1 ? String(Math.floor(rng() * 10)) : String(1 + Math.floor(rng() * 9));
    for (let i = 1; i < il; i++) s += String(Math.floor(rng() * 10));
    if (rng() < 0.5) { s += '.'; const fl = 1 + Math.floor(rng() * 10); for (let i = 0; i < fl; i++) s += String(Math.floor(rng() * 10)); }
    if (rng() < 0.25) s += 'e' + (rng() < 0.5 ? '-' : '') + String(Math.floor(rng() * 40));
    return s;
  };
  const tItem = (t) => { const b = enc.encode(t); assert.ok(b.length < 24 || b.length < 256); return b.length < 24 ? [0x60 | b.length, ...b] : [0x78, b.length, ...b]; };
  const LANES = [
    { kind: NUM, oracle: (t) => { const n = Number(t); return Number.isFinite(n) ? n : null; } },
    { kind: DEC2, oracle: (t) => { const d0 = parseDec(t + 'd'); return d0 === null ? null : rescale(d0, 2, null); } },
    { kind: decimalLit(2, 6), oracle: (t) => { const d0 = parseDec(t + 'd'); return d0 === null ? null : rescale(d0, 2, 6); } },
  ].map((l) => ({ ...l, schema: S(l.kind) }));
  for (let i = 0; i < 12000; i++) {
    const t = tok();
    const frame = view(tItem(t));
    for (const lane of LANES) {
      const got = ok(decodeCbor(lane.schema, frame));
      const want = lane.oracle(t);
      if (want === null) assert.equal(got, null, t);
      else if (typeof want === 'number') assert.ok(Object.is(got, want), `${t}: ${got} ≠ ${want}`);
      else assert.ok(got !== null && got.unscaled === want.unscaled && got.scale === want.scale, t);
    }
  }
});

// ── tolerant-reader / record / tuple / vec / variant ────────────────────────
const TRADE = record([
  { name: 'px', kind: DEC2 }, { name: 'qty', kind: NUM }, { name: 'sym', kind: STRING },
]);
const TMETA = { fields: { px: { wireKey: 'p' } } };

test('record — wireKey, clés inconnues/INT sautées en silence, dup dernier-gagne, required §189', () => {
  // {"p": "1.50", "qty": 3, "zz": [1,{"x":2}], 7: "int-key", "sym": "BTC"}
  const wire = 'a5 6170 64312e3530 63717479 03 627a7a 8201a1617802 07 67696e742d6b6579 6373796d 63425443';
  const r = decodeCbor(S(TRADE, TMETA), vhex(wire));
  const v = ok(r);
  assert.deepEqual(v.px, dec('1.50'));
  assert.equal(v.qty, 3);
  assert.equal(str(v.sym), 'BTC');
  assert.equal(r.diags.length, 0); // projection §4.1 : sauté SANS diag (int key comprise)
  // dup dernier-gagne
  assert.equal(ok(dc(S(record([{ name: 'a', kind: NUM }])), 'a26161016161182a')).a, 42);
  // required absent / na (§189)
  const REQ = { fields: { qty: { required: true } } };
  assert.match(er(dc(S(TRADE, REQ), 'a1 6373796d 63425443')).reason, /required : champ absent/);
  assert.match(er(dc(S(TRADE, REQ), 'a1 63717479 6378787a')).reason, /required : champ na\/incompatible/);
});

test('tuple positionnel (§4.4 l.185) — surnuméraires sautés + diag, court → na, required', () => {
  const PM = { positional: true };
  const v = ok(dc(S(TRADE, PM), '84 64322e3530 05 63455448 f4')); // [d"2.50", 5, "ETH", extra]
  assert.deepEqual(v.px, dec('2.50'));
  assert.equal(v.qty, 5);
  const short = ok(dc(S(TRADE, PM), '81 64322e3530'));
  assert.equal(short.qty, null);
  assert.match(er(dc(S(TRADE, { positional: true, fields: { qty: { required: true } } }), '81 64322e3530')).reason, /required : position absente/);
});

test('vec — débord → na + drain (les FRÈRES survivent) ; bytes → vec(num,N) vue bornée', () => {
  const R = record([{ name: 'v', kind: vec(NUM, 2) }, { name: 'w', kind: NUM }]);
  const r = decodeCbor(S(R), vhex('a2 6176 83010203 6177 07')); // {v:[1,2,3], w:7}
  const v = ok(r);
  assert.equal(v.v, null); // débord (3 > 2) → na
  assert.equal(v.w, 7); // le frère SURVIT (drain propre)
  assert.match(r.diags[0].reason, /déborde le cardinal 2/);
  // bytes → vec(num, N) : vue zéro-copie bornée min(n, rawCap)
  const BV = ok(dc(S(vec(NUM, 8)), '43010203'));
  assert.equal(BV.len, 3);
  const over = dc(S(vec(NUM, 2)), '43010203');
  assert.equal(ok(over), null);
  assert.match(over.diags[0].reason, /bytes débordent le cap/);
});

const MSG = { k: 'variant', name: 'Msg', ctors: [
  { name: 'Ping', payload: [] },
  { name: 'Px', payload: [DEC2] },
  { name: 'Pair', payload: [NUM, STRING] },
] };

test('variant — les 4 formes de fil miroir Json ; {} → na ; additives drainées valeur GARDÉE', () => {
  assert.deepEqual(ok(dc(S(MSG), '6450696e67')), { tag: 'Ping', payload: [] }); // "Ping"
  assert.deepEqual(ok(dc(S(MSG), 'a1625078 64312e3235')), { tag: 'Px', payload: [dec('1.25')] });
  const pair = promoteValue(ok(dc(S(MSG), 'a16450616972 82 07 626869'))).value;
  assert.deepEqual({ ...pair, payload: [pair.payload[0], str(pair.payload[1])] }, { tag: 'Pair', payload: [7, 'hi'] });
  let r = dc(S(MSG), 'a0'); // {} — r8-F2
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /variant vide/);
  r = dc(S(MSG), 'a2 625078 64312e3235 6165 07'); // clés additives → drainées, valeur GARDÉE
  assert.deepEqual(ok(r), { tag: 'Px', payload: [dec('1.25')] });
  assert.match(r.diags[0].reason, /clés additives/);
  r = dc(S(MSG), 'a1 62587a 07'); // ctor inconnu
  assert.equal(ok(r), null);
  r = dc(S(MSG), 'a16450616972 83 07 626869 f4'); // arité 3 ≠ 2 → na (drainé proprement)
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /arité/);
});

// ── subset : indéfini / tags / simples — na + diag + RESYNC prouvé ──────────
test('subset — indéfini/tag/simple → na + diag, le FRÈRE suivant décode (resync)', () => {
  const R = record([{ name: 'a', kind: NUM }, { name: 'b', kind: NUM }]);
  // {"a": [_ 1, 2], "b": 5} — array indéfini 9f...ff
  let r = decodeCbor(S(R), vhex('a2 6161 9f0102ff 6162 05'));
  let v = ok(r);
  assert.equal(v.a, null);
  assert.equal(v.b, 5);
  assert.match(r.diags[0].reason, /indéfini/);
  // {"a": 1(1363896240), "b": 5} — tag 1 epoch
  r = decodeCbor(S(R), vhex('a2 6161 c11a514b67b0 6162 05'));
  v = ok(r);
  assert.equal(v.a, null);
  assert.equal(v.b, 5);
  assert.match(r.diags[0].reason, /tag CBOR/);
  // simple value 16
  r = decodeCbor(S(R), vhex('a2 6161 f0 6162 05'));
  assert.equal(ok(r).b, 5);
  assert.match(r.diags[0].reason, /simple value/);
  // text indéfini (streaming "strea"+"ming")
  r = decodeCbor(S(STRING), vhex('7f 657374726561 646d696e67 ff'));
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /indéfini/);
});

test('r1-F1 — clé/tag/charge FLOTTANTE (major 7 différé) : sautée proprement, JAMAIS un désalignement', () => {
  const R = record([{ name: 'a', kind: NUM }]);
  // {0.0f16: 1, "a": 5} / f32 / f64 — clé flottante LÉGALE RFC 8949 §3.1 = champ inconnu §4.1
  for (const key of ['f90000', 'fa47c35000', 'fb3ff199999999999a']) {
    const r = decodeCbor(S(R), vhex(`a2 ${key} 01 6161 05`));
    assert.deepEqual(ok(r), { a: 5 }, key); // AVANT le fix : DecodeError « trailing » (7/7)
    assert.equal(r.diags.length, 0); // saut SILENCIEUX (classe champ-inconnu)
  }
  // tag de variant flottant → na + diag (la trame survit — ok:null, jamais err)
  const rv = decodeCbor(S(MSG), vhex('a1 f90000 01'));
  assert.equal(ok(rv), null);
  assert.match(rv.diags[0].reason, /tag illisible/);
  // charge k non-array FLOTTANTE → na + diag arité, fin propre
  const rk = decodeCbor(S(MSG), vhex('a1 6450616972 f93c00'));
  assert.equal(ok(rk), null);
  assert.match(rk.diags[0].reason, /array de 2 attendu/);
  // la trame MALFORMÉE qui se RÉALIGNAIT silencieusement (f16 mangeait '1818' comme item) :
  // désormais les octets du float sont consommés → 'xy' devient une CLÉ sans valeur → err
  assert.ok('err' in decodeCbor(S(record([{ name: 'a', kind: STRING }])), vhex('a2 f9 1818 6161 627879')));
});

test('STRUCTUREL — ai 28-30, break nu, longueurs menteuses, trailing, args tronqués → err', () => {
  assert.match(er(dc(S(NUM), '1c')).reason, /ai 28-30/);
  assert.match(er(dc(S(NUM), 'ff')).reason, /break inattendu/);
  assert.match(er(dc(S(STRING), '6a616263')).reason, /fin de trame/); // text(10) mais 3 octets
  assert.match(er(dc(S(NUM), '1b00000001')).reason, /fin de trame/); // u64 tronqué
  assert.match(er(dc(S(NUM), '01 02')).reason, /trailing/);
  assert.match(er(dc(S(vec(NUM, 9)), '9f01')).reason, /fin de trame/); // indéfini jamais fermé (au SKIP)
  // trame vide → na tolérant ; required racine → err
  assert.equal(ok(decodeCbor(S(NUM), view([]))), null);
  assert.match(er(decodeCbor(S(NUM, { required: true }), view([]))).reason, /trame vide/);
});

test('saut — bombe 100k-deep ITÉRATIVE (0 récursion) ; imbrication > 512 en contenu sauté → err', () => {
  const R = record([{ name: 'x', kind: NUM }]);
  // {"zz": [[[[…100k…]]]], "x": 1} — le contenu sauté est une bombe de nesting
  const deep = new Uint8Array(100000);
  deep.fill(0x81); // array(1) imbriqué 100k fois…
  const frame = new Uint8Array(4 + 100000 + 1 + 4);
  frame.set(hex('a2627a7a'), 0);
  frame.set(deep, 4);
  frame[4 + 100000] = 0x01;
  frame.set(hex('61780f'), 4 + 100000 + 1);
  const r = decodeCbor(S(R), view(frame)); // ne DOIT pas exploser la pile
  assert.match(er(r).reason, /imbrication > 512/); // le cap tire (bombe) — jamais un crash
  // 500-deep : sous le cap → sauté proprement, le frère survit
  const okDeep = new Uint8Array(500 + 1);
  okDeep.fill(0x81);
  okDeep[500] = 0x01;
  const f2 = new Uint8Array(4 + okDeep.length + 3);
  f2.set(hex('a2627a7a'), 0);
  f2.set(okDeep, 4);
  f2.set(hex('617810'), 4 + okDeep.length);
  assert.equal(ok(decodeCbor(S(R), view(f2))).x, 16);
});

// ── ENCODE canonique ────────────────────────────────────────────────────────
test('encode — formes les plus courtes (goldens RFC), na → f6, ordre schéma, déterminisme ×2', () => {
  assert.equal(bytesOf(encodeCbor(S(NUM), 0)), '00');
  assert.equal(bytesOf(encodeCbor(S(NUM), 23)), '17');
  assert.equal(bytesOf(encodeCbor(S(NUM), 24)), '1818');
  assert.equal(bytesOf(encodeCbor(S(NUM), 255)), '18ff');
  assert.equal(bytesOf(encodeCbor(S(NUM), 256)), '190100');
  assert.equal(bytesOf(encodeCbor(S(NUM), 65536)), '1a00010000');
  assert.equal(bytesOf(encodeCbor(S(NUM), 4294967296)), '1b0000000100000000');
  assert.equal(bytesOf(encodeCbor(S(NUM), -1)), '20');
  assert.equal(bytesOf(encodeCbor(S(NUM), -256)), '38ff');
  assert.equal(bytesOf(encodeCbor(S(NUM), 1.5)), 'fb3ff8000000000000');
  assert.equal(bytesOf(encodeCbor(S(NUM), -0)), '00'); // -0 → int 0 (canon inter-codecs)
  assert.equal(bytesOf(encodeCbor(S(NUM), null)), 'f6');
  assert.equal(bytesOf(encodeCbor(S(SIGNAL), true)), 'f5');
  assert.equal(bytesOf(encodeCbor(S(STRING), 'IETF')), '6449455446');
  assert.equal(bytesOf(encodeCbor(S(DEC2), dec('1.50'))), '64312e3530'); // Dec → text "1.50"
  const v = { px: dec('1.50'), qty: 3, sym: 'BTC' };
  const b1 = bytesOf(encodeFrame('Cbor', S(TRADE, TMETA), v));
  assert.equal(b1, 'a3' + '6170' + '64312e3530' + '63717479' + '03' + '6373796d' + '63425443');
  assert.equal(bytesOf(encodeCbor(S(TRADE, TMETA), v)), b1); // ×2 : mêmes octets (I7)
  const rt = promoteValue(ok(dc(S(MSG), bytesOf(encodeCbor(S(MSG), { tag: 'Pair', payload: [7, 'hi'] }))))).value;
  assert.deepEqual({ ...rt, payload: [rt.payload[0], str(rt.payload[1])] }, { tag: 'Pair', payload: [7, 'hi'] });
});

test('encode — portes : NaN/débord/vue périmée/hors-domaine → encErr (r5-F2 symétrique)', () => {
  assert.match(encodeCbor(S(NUM), NaN).encErr, /NaN/);
  assert.match(encodeCbor(S(vec(NUM, 2)), [1, 2, 3]).encErr, /cardinal 2/);
  assert.match(encodeCbor(S(vec(NUM, 2)), Uint8Array.from([1, 2, 3])).encErr, /bytes débordent/);
  assert.match(encodeCbor(S(DEC2), 1.5).encErr, /Dec attendu/);
  assert.match(encodeCbor(S(osc(0, 10)), 11).encErr, /osc hors domaine/);
  const src = { gen: 0 };
  const stale = emitView(src, enc.encode('x'), 0, 1);
  src.gen = 1;
  assert.match(encodeCbor(S(STRING), stale).encErr, /vue périmée/);
  assert.match(encodeCbor(S(vec(NUM, 8)), stale).encErr, /vue périmée/);
});

// ── aller-retour property + cross-codec ≡ Json ──────────────────────────────
const RICH = record([
  { name: 'px', kind: DEC2 }, { name: 'qty', kind: NUM }, { name: 'sym', kind: STRING },
  { name: 'ok', kind: SIGNAL }, { name: 'dir', kind: DIR }, { name: 't', kind: TIME },
  { name: 'tags', kind: vec(STRING, 4) }, { name: 'msg', kind: MSG },
]);

/** Canonicalise pour comparaison : les strings ASCII re-décodées sortent en VUES (promues
 * Uint8Array) là où la valeur d'origine porte des STRINGS — même donnée, deux formes. */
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

test('aller-retour — 3000 valeurs riches : decode(encode(v)) ≡ v (AUCUNE perte documentée en binaire)', () => {
  let a = 0x51ce;
  const rng = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rstr = () => ['', 'a', 'é水𐅑', 'x'.repeat(40), '\u{feff}mid', 'ctrl\u{01}ok'][Math.floor(rng() * 6)];
  for (let i = 0; i < 3000; i++) {
    const v = {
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
    const b = encodeCbor(S(RICH), v);
    assert.ok('bytes' in b, JSON.stringify(b));
    const back = promoteValue(ok(decodeCbor(S(RICH), view(b.bytes)))).value;
    assert.deepEqual(canon(back), canon(promoteValue(v).value));
  }
});

test('cross-codec — le MÊME fil logique décodé par Json et re-voyagé par Cbor : valeurs ≡', () => {
  const jsonWire = '{"p":"107.25","qty":3,"sym":"BTCé","ok":true,"dir":-1,"t":1499040000000,"tags":["a","水"],"msg":{"Pair":[7,"hi"]}}';
  const v1 = promoteValue(ok(decodeJson(S(RICH, TMETA), view(jsonWire)))).value;
  const b = encodeCbor(S(RICH, TMETA), v1);
  const v2 = promoteValue(ok(decodeCbor(S(RICH, TMETA), view(b.bytes)))).value;
  assert.deepEqual(v2, v1);
  // et les gates hash : Cbor = cibles récursives pleines, aucune porte de forme
  assert.equal(validateWireSchema(S(RICH, TMETA), 'Cbor').length, 0);
});

test('fuzz totalité — 25k trames aléatoires : jamais un throw, toujours ok|err', () => {
  let a = 0xcb0f;
  const rng = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const SCHEMAS = [S(RICH), S(TRADE, TMETA), S(NUM), S(STRING), S(vec(NUM, 4)), S(MSG), S(DEC2)];
  for (let i = 0; i < 25000; i++) {
    const len = Math.floor(rng() * 48);
    const b = new Uint8Array(len);
    for (let j = 0; j < len; j++) b[j] = Math.floor(rng() * 256);
    const r = decodeCbor(SCHEMAS[Math.floor(rng() * SCHEMAS.length)], view(b));
    assert.ok('ok' in r || 'err' in r);
  }
});

test('decodeFrame Cbor — PAS de strip BOM (binaire) ; vue périmée → err (openCursor)', () => {
  // EF BB BF = major 7 simple 15 + junk → jamais interprété comme un BOM à stripper
  const r = decodeFrame('Cbor', S(NUM), view([0xef, 0xbb, 0xbf]));
  assert.ok('err' in r || ('ok' in r && r.ok === null));
  const src = { gen: 0 };
  const stale = emitView(src, hex('01'), 0, 1);
  src.gen = 1;
  assert.match(er(decodeFrame('Cbor', S(NUM), stale)).reason, /vue périmée/);
});
