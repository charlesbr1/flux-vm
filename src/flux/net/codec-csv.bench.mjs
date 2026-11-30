// src/flux/net/codec-csv.bench.mjs — N4 : banc MANUEL des codecs Csv/Tsv (hors glob de test).
// Usage : node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types src/flux/net/codec-csv.bench.mjs
//
// Trames représentatives du « format d'échange n°1 des dashboards » (§4.4) : un export
// klines 100 lignes (en-tête + decimals) et le même en positionnel. Mesure ns/op-TRAME et
// ns/ligne + octets de tas par op (approximatif — le chemin heureux ne doit allouer que
// les valeurs livrées : records + Dec + vues, jamais des strings de cellules propres).

import { emitView } from './bytes.ts';
import { decodeCsv, encodeCsv } from './codec-csv.ts';
import { record, vec, NUM, STRING, namedKind, TIME } from '../lang/kinds.ts';

const enc = new TextEncoder();
const DEC2 = namedKind('decimal', [2]);
const DEC8 = namedKind('decimal', [8]);
const COMMA = 0x2c;

const ROW = record([
  { name: 'openTime', kind: TIME }, { name: 'sym', kind: STRING },
  { name: 'open', kind: DEC2 }, { name: 'high', kind: DEC2 },
  { name: 'low', kind: DEC2 }, { name: 'close', kind: DEC2 },
  { name: 'volume', kind: DEC8 }, { name: 'trades', kind: NUM },
]);
const N = 100;
const HEAD = { kind: vec(ROW, N) };
const POS = { kind: vec(ROW, N), meta: { fields: { '[]': { positional: true } } } };

let csv = 'openTime,sym,open,high,low,close,volume,trades\r\n';
let rowsTxt = '';
for (let i = 0; i < N; i++) {
  rowsTxt += `${1499040000000 + i * 60000},BTCUSDT,${(107 + i * 0.01).toFixed(2)},${(108 + i * 0.01).toFixed(2)},${(106 + i * 0.01).toFixed(2)},${(107.5 + i * 0.01).toFixed(2)},${(148976.11427815 + i).toFixed(8)},${300 + i}\r\n`;
}
const headWire = enc.encode(csv + rowsTxt);
const posWire = enc.encode(rowsTxt);

function bench(name, fn, iters) {
  for (let i = 0; i < 2000; i++) fn(); // warmup (JIT + compile du schéma)
  const m0 = process.memoryUsage().heapUsed;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < iters; i++) fn();
  const t1 = process.hrtime.bigint();
  const m1 = process.memoryUsage().heapUsed;
  const nsOp = Number(t1 - t0) / iters;
  const bOp = Math.max(0, m1 - m0) / iters;
  console.log(`${name.padEnd(24)} ${nsOp.toFixed(0).padStart(8)} ns/trame   ${(nsOp / N).toFixed(0).padStart(5)} ns/ligne   ~${bOp.toFixed(0).padStart(6)} B/op   ${(1e9 / (nsOp / N) / 1e6).toFixed(1)}M lignes/s`);
}

const src = { gen: 0 };
const hv = emitView(src, headWire, 0, headWire.length);
const pv = emitView(src, posWire, 0, posWire.length);
const decoded = decodeCsv(POS, pv, COMMA).ok;

console.log(`N4 codec-csv — ${N} lignes/trame :`);
bench('decode en-tête', () => decodeCsv(HEAD, hv, COMMA), 20000);
bench('decode positionnel', () => decodeCsv(POS, pv, COMMA), 20000);
bench('encode positionnel', () => encodeCsv(POS, decoded, COMMA), 20000);
