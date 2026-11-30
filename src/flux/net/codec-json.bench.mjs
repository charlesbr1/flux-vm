// src/flux/net/codec-json.bench.mjs — N3 : banc MANUEL du chemin chaud (hors glob de test).
// Usage : node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types src/flux/net/codec-json.bench.mjs
//
// Trames représentatives : trade Binance (objet, clés cryptiques renommées, decimal quoté)
// et kline positionnelle (array, 6 decimals quotés). Mesure ns/op + octets de tas par op
// (approximatif, GC non forcé — l'ordre de grandeur est ce qui compte : le chemin heureux
// ne doit allouer que la valeur livrée, jamais des strings de clés/tokens).

import { emitView } from './bytes.ts';
import { decodeJson } from './codec-json.ts';
import { record, NUM, STRING, SIGNAL, namedKind, TIME } from '../lang/kinds.ts';

const enc = new TextEncoder();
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
const tradeWire = enc.encode('{"e":"trade","E":1499405254326,"s":"BTCUSDT","t":12345678,"p":"107.25","q":"0.00150000","b":88,"a":50,"T":1499405254324,"m":true,"M":true}');

const KLINE = {
  kind: record([
    { name: 'openTime', kind: TIME }, { name: 'open', kind: DEC2 }, { name: 'high', kind: DEC2 },
    { name: 'low', kind: DEC2 }, { name: 'close', kind: DEC2 }, { name: 'volume', kind: DEC8 },
  ]),
  meta: { positional: true },
};
const klineWire = enc.encode('[1499040000000,"0.01634790","0.80000000","0.01575800","0.01577100","148976.11427815",1499644799999,"2434.19",308,"1756.87","28.46",""]');

function bench(name, schema, wire, iters) {
  const src = { gen: 0 };
  const view = emitView(src, wire, 0, wire.length);
  // warmup (JIT + compile du schéma)
  for (let i = 0; i < 20000; i++) decodeJson(schema, view);
  const m0 = process.memoryUsage().heapUsed;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < iters; i++) decodeJson(schema, view);
  const t1 = process.hrtime.bigint();
  const m1 = process.memoryUsage().heapUsed;
  const nsOp = Number(t1 - t0) / iters;
  const bOp = Math.max(0, m1 - m0) / iters;
  console.log(`${name.padEnd(18)} ${nsOp.toFixed(0).padStart(6)} ns/op   ~${bOp.toFixed(0).padStart(5)} B/op (tas, approx)   ${(1e9 / nsOp / 1000).toFixed(0)}k msg/s`);
}

console.log('N3 codec-json — chemin chaud (decode) :');
bench('trade (objet)', TRADE, tradeWire, 300000);
bench('kline (position)', KLINE, klineWire, 300000);
