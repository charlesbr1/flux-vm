// src/flux/net/codec-cbor.bench.mjs — N5 : banc MANUEL des codecs binaires (hors glob).
// Usage : node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types src/flux/net/codec-cbor.bench.mjs
//
// Trame trade représentative (map 6 champs, decimal texte, clés courtes renommées) encodée
// par les codecs eux-mêmes — mesure décode Cbor ET MsgPack (ns/op, B/op approx, msg/s) :
// « binaire, garbage-less idéal » (§4.4) — l'ordre de grandeur attendu est celui du Json
// N3 (700-850 ns/op) ou mieux (pas de scan de délimiteurs, longueurs préfixées).

import { emitView } from './bytes.ts';
import { decodeCbor, encodeCbor } from './codec-cbor.ts';
import { decodeMsgPack, encodeMsgPack } from './codec-msgpack.ts';
import { record, NUM, STRING, SIGNAL, namedKind, TIME } from '../lang/kinds.ts';
import { parseDec } from '../lang/decimal.ts';

const DEC2 = namedKind('decimal', [2]);
const DEC8 = namedKind('decimal', [8]);

const TRADE = {
  kind: record([
    { name: 'eventTime', kind: TIME },
    { name: 'symbol', kind: STRING },
    { name: 'price', kind: DEC2 },
    { name: 'qty', kind: DEC8 },
    { name: 'isMaker', kind: SIGNAL },
    { name: 'tradeId', kind: NUM },
  ]),
  meta: {
    fields: {
      eventTime: { wireKey: 'E' }, symbol: { wireKey: 's' }, price: { wireKey: 'p' },
      qty: { wireKey: 'q' }, isMaker: { wireKey: 'm' }, tradeId: { wireKey: 't' },
    },
  },
};
const VALUE = {
  eventTime: 1499405254326, symbol: 'BTCUSDT', price: parseDec('107.25d'),
  qty: parseDec('0.00150000d'), isMaker: true, tradeId: 12345678,
};

const src = { gen: 0 };
const cborBytes = encodeCbor(TRADE, VALUE).bytes;
const mpBytes = encodeMsgPack(TRADE, VALUE).bytes;
const cborView = emitView(src, cborBytes, 0, cborBytes.length);
const mpView = emitView(src, mpBytes, 0, mpBytes.length);

function bench(name, fn, iters) {
  for (let i = 0; i < 20000; i++) fn();
  const m0 = process.memoryUsage().heapUsed;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < iters; i++) fn();
  const t1 = process.hrtime.bigint();
  const m1 = process.memoryUsage().heapUsed;
  const nsOp = Number(t1 - t0) / iters;
  const bOp = Math.max(0, m1 - m0) / iters;
  console.log(`${name.padEnd(22)} ${nsOp.toFixed(0).padStart(6)} ns/op   ~${bOp.toFixed(0).padStart(5)} B/op (tas, approx)   ${(1e9 / nsOp / 1000).toFixed(0)}k msg/s`);
}

console.log(`N5 codecs binaires — trade (${cborBytes.length}o cbor, ${mpBytes.length}o msgpack) :`);
bench('decode Cbor', () => decodeCbor(TRADE, cborView), 300000);
bench('decode MsgPack', () => decodeMsgPack(TRADE, mpView), 300000);
bench('encode Cbor', () => encodeCbor(TRADE, VALUE), 300000);
bench('encode MsgPack', () => encodeMsgPack(TRADE, VALUE), 300000);
