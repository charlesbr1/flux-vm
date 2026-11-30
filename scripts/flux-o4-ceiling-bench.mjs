// o4-ceiling.mjs — plafond RÉEL du hoisting d'état (O4b) et de la taxe params (O4a).
// Trois modules binaryen (pipeline O3 identique au vrai émetteur) calculant sma(14) :
//   A  : step(i, x) par barre, état (S/fin/anch) en MÉMOIRE (≡ k_slide réel)
//   B  : boucle run() avec état S/fin/anch en LOCALS (ring reste mémoire) — le plafond O4b
//   C  : step(i, t,o,h,l,c,v) 7 params + 6 loads de colonnes par barre — la taxe O4a
// Usage : node o4-ceiling.mjs <worktree>
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const WT = process.argv[2];
const require = createRequire(path.join(WT, 'package.json'));
const binaryen = (await import(pathToFileURL(require.resolve('binaryen')).href)).default;

const N = 50_000, P = 14, RUNS = 11, WARMUP = 3;
const CANON_BITS = 0x7ff8000000000000n;

const PAGE = 65536;
const STATE = 0;                 // ring 14 + S@14 + fin@15 + anch@16 (cells de 8)
const IN0 = 256;                 // 6 colonnes d'entrée
const COLB = 8 * N;
const OUT = IN0 + 6 * COLB;
const TOTAL = OUT + COLB;
const pages = Math.ceil(TOTAL / PAGE);

function build() {
  const m = new binaryen.Module();
  const { i32, f64, none } = binaryen;
  const t = (xs) => binaryen.createType(xs);
  m.setMemory(pages, pages, 'memory');
  const I = (v) => m.i32.const(v);
  const NAN = () => m.f64.reinterpret(m.i64.const(CANON_BITS));
  const finite = (x) => m.f64.lt(m.f64.abs(x()), m.f64.const(Infinity));
  const ringAt = (k) => m.i32.add(I(STATE), m.i32.shl(m.i32.rem_u(k(), I(P)), I(3)));

  // ── A/C partagé : step état-mémoire (clone k_slide, période constante 14) ──
  const emitStepMem = (name, xIndex, nParams) => {
    const params = [i32, ...Array(nParams).fill(f64)];
    const Ix = () => m.local.get(0, i32), X = () => m.local.get(xIndex, i32 && f64);
    const L0 = params.length;
    const ev = () => m.local.get(L0, f64), j = () => m.local.get(L0 + 1, i32), v = () => m.local.get(L0 + 2, f64);
    const So = () => I(STATE + P * 8);
    const S = () => m.f64.load(0, 8, So()), fin = () => m.i32.load(8, 4, So()), anch = () => m.i32.load(16, 4, So());
    m.addFunction(name, t(params), f64, [f64, i32, f64],
      m.block(null, [
        m.local.set(L0, m.select(m.i32.ge_s(Ix(), I(P)), m.f64.load(0, 8, ringAt(Ix)), NAN())),
        m.f64.store(0, 8, ringAt(Ix), X()),
        m.if(m.i32.lt_s(Ix(), I(P - 1)), m.return(NAN())),
        m.if(m.i32.or(m.i32.lt_s(anch(), I(0)), m.i32.ge_s(m.i32.sub(Ix(), anch()), I(P))),
          m.block(null, [
            m.f64.store(0, 8, So(), m.f64.const(0)),
            m.i32.store(8, 4, So(), I(0)),
            m.local.set(L0 + 1, m.i32.add(m.i32.sub(Ix(), I(P)), I(1))),
            m.block('sx', [m.loop('sl', m.block(null, [
              m.br('sx', m.i32.gt_s(j(), Ix())),
              m.local.set(L0 + 2, m.f64.load(0, 8, ringAt(j))),
              m.if(finite(v), m.block(null, [
                m.f64.store(0, 8, So(), m.f64.add(S(), v())),
                m.i32.store(8, 4, So(), m.i32.add(fin(), I(1))),
              ])),
              m.local.set(L0 + 1, m.i32.add(j(), I(1))),
              m.br('sl'),
            ]))]),
            m.i32.store(16, 4, So(), Ix()),
          ]),
          m.block(null, [
            m.if(finite(X), m.block(null, [
              m.f64.store(0, 8, So(), m.f64.add(S(), X())),
              m.i32.store(8, 4, So(), m.i32.add(fin(), I(1))),
            ])),
            m.if(finite(ev), m.block(null, [
              m.f64.store(0, 8, So(), m.f64.sub(S(), ev())),
              m.i32.store(8, 4, So(), m.i32.sub(fin(), I(1))),
            ])),
          ])),
        m.if(m.i32.lt_s(fin(), I(P)), m.return(NAN())),
        m.return(S()),
      ]));
  };
  emitStepMem('stepA', 1, 1);
  emitStepMem('stepC', 5, 6); // x = close (param 5 sur i,t,o,h,l,c,v)

  const resetBody = (idx) => {
    const a = () => m.local.get(idx, i32);
    return m.block(null, [
      m.local.set(idx, I(0)),
      m.block('zx', [m.loop('zl', m.block(null, [
        m.br('zx', m.i32.ge_u(a(), I(256))),
        m.i64.store(0, 8, a(), m.i64.const(0n)),
        m.local.set(idx, m.i32.add(a(), I(8))),
        m.br('zl'),
      ]))]),
      m.i64.store(0, 8, I(STATE + (P + 2) * 8), m.i64.const(0xbff0000000000000n)), // anch = -1... i32 lu : on écrit -1 i32
      m.i32.store(0, 4, I(STATE + (P + 2) * 8), I(-1)),
    ]);
  };

  // runA : step état-mémoire, 1 source
  {
    const n = () => m.local.get(0, i32), i = () => m.local.get(1, i32), s = () => m.local.get(2, f64);
    m.addFunction('runA', t([i32]), none, [i32, f64],
      m.block(null, [
        resetBody(1),
        m.local.set(1, I(0)),
        m.block('bx', [m.loop('bl', m.block(null, [
          m.br('bx', m.i32.ge_s(i(), n())),
          m.local.set(2, m.call('stepA', [i(), m.f64.load(0, 8, m.i32.add(I(IN0 + 4 * COLB), m.i32.shl(i(), I(3))))], f64)),
          m.f64.store(0, 8, m.i32.add(I(OUT), m.i32.shl(i(), I(3))),
            m.select(m.f64.ne(s(), s()), NAN(), m.f64.div(s(), m.f64.const(P)))),
          m.local.set(1, m.i32.add(i(), I(1))),
          m.br('bl'),
        ]))]),
      ]));
  }
  // runC : step 7 params, 6 loads de colonnes par barre
  {
    const n = () => m.local.get(0, i32), i = () => m.local.get(1, i32), s = () => m.local.get(2, f64);
    const col = (k) => m.f64.load(0, 8, m.i32.add(I(IN0 + k * COLB), m.i32.shl(i(), I(3))));
    m.addFunction('runC', t([i32]), none, [i32, f64],
      m.block(null, [
        resetBody(1),
        m.local.set(1, I(0)),
        m.block('bx', [m.loop('bl', m.block(null, [
          m.br('bx', m.i32.ge_s(i(), n())),
          m.local.set(2, m.call('stepC', [i(), col(0), col(1), col(2), col(3), col(4), col(5)], f64)),
          m.f64.store(0, 8, m.i32.add(I(OUT), m.i32.shl(i(), I(3))),
            m.select(m.f64.ne(s(), s()), NAN(), m.f64.div(s(), m.f64.const(P)))),
          m.local.set(1, m.i32.add(i(), I(1))),
          m.br('bl'),
        ]))]),
      ]));
  }
  // runB : boucle avec S/fin/anch en LOCALS (ring en mémoire) — spill en sortie
  {
    const n = () => m.local.get(0, i32), i = () => m.local.get(1, i32);
    const S = () => m.local.get(2, f64), fin = () => m.local.get(3, i32), anch = () => m.local.get(4, i32);
    const x = () => m.local.get(5, f64), ev = () => m.local.get(6, f64), s = () => m.local.get(7, f64);
    const j = () => m.local.get(8, i32), v = () => m.local.get(9, f64);
    const ringAtL = (k) => m.i32.add(I(STATE), m.i32.shl(m.i32.rem_u(k(), I(P)), I(3)));
    m.addFunction('runB', t([i32]), none, [i32, f64, i32, i32, f64, f64, f64, i32, f64],
      m.block(null, [
        resetBody(1),
        m.local.set(1, I(0)),
        m.local.set(2, m.f64.const(0)),
        m.local.set(3, I(0)),
        m.local.set(4, I(-1)),
        m.block('bx', [m.loop('bl', m.block(null, [
          m.br('bx', m.i32.ge_s(i(), n())),
          m.local.set(5, m.f64.load(0, 8, m.i32.add(I(IN0 + 4 * COLB), m.i32.shl(i(), I(3))))),
          m.local.set(6, m.select(m.i32.ge_s(i(), I(P)), m.f64.load(0, 8, ringAtL(i)), NAN())),
          m.f64.store(0, 8, ringAtL(i), x()),
          m.local.set(7, NAN()),
          m.if(m.i32.ge_s(i(), I(P - 1)), m.block(null, [
            m.if(m.i32.or(m.i32.lt_s(anch(), I(0)), m.i32.ge_s(m.i32.sub(i(), anch()), I(P))),
              m.block(null, [
                m.local.set(2, m.f64.const(0)),
                m.local.set(3, I(0)),
                m.local.set(8, m.i32.add(m.i32.sub(i(), I(P)), I(1))),
                m.block('sx', [m.loop('sl', m.block(null, [
                  m.br('sx', m.i32.gt_s(j(), i())),
                  m.local.set(9, m.f64.load(0, 8, ringAtL(j))),
                  m.if(finite(v), m.block(null, [
                    m.local.set(2, m.f64.add(S(), v())),
                    m.local.set(3, m.i32.add(fin(), I(1))),
                  ])),
                  m.local.set(8, m.i32.add(j(), I(1))),
                  m.br('sl'),
                ]))]),
                m.local.set(4, i()),
              ]),
              m.block(null, [
                m.if(finite(x), m.block(null, [
                  m.local.set(2, m.f64.add(S(), x())),
                  m.local.set(3, m.i32.add(fin(), I(1))),
                ])),
                m.if(finite(ev), m.block(null, [
                  m.local.set(2, m.f64.sub(S(), ev())),
                  m.local.set(3, m.i32.sub(fin(), I(1))),
                ])),
              ])),
            m.if(m.i32.ge_s(fin(), I(P)), m.local.set(7, S())),
          ])),
          m.f64.store(0, 8, m.i32.add(I(OUT), m.i32.shl(i(), I(3))),
            m.select(m.f64.ne(s(), s()), NAN(), m.f64.div(s(), m.f64.const(P)))),
          m.local.set(1, m.i32.add(i(), I(1))),
          m.br('bl'),
        ]))]),
        m.f64.store(0, 8, I(STATE + P * 8), S()), // spill (fidélité O4b)
        m.i32.store(0, 4, I(STATE + (P + 1) * 8), fin()),
        m.i32.store(0, 4, I(STATE + (P + 2) * 8), anch()),
      ]));
  }

  m.addFunctionExport('runA', 'runA');
  m.addFunctionExport('runB', 'runB');
  m.addFunctionExport('runC', 'runC');
  if (!m.validate()) throw new Error('module invalide');
  binaryen.setOptimizeLevel(3);
  m.optimize();
  const bytes = m.emitBinary();
  m.dispose();
  return bytes;
}

const bytes = build();
const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), {});
const mem = new Float64Array(inst.exports.memory.buffer);

// données : même walk mulberry que les benchs
let a = 77 >>> 0;
const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
let px = 4321.5;
for (let i = 0; i < N; i++) {
  px = Math.max(0.5, px * (1 + (rnd() - 0.5) * 0.02));
  for (let k = 0; k < 6; k++) mem[(IN0 + k * COLB) / 8 + i] = px + k;
}

const median = (xs) => [...xs].sort((x, y) => x - y)[(xs.length - 1) >> 1];
const bench = (fn) => {
  const ts = [];
  for (let r = 0; r < RUNS + WARMUP; r++) {
    const t0 = performance.now();
    inst.exports[fn](N);
    const t1 = performance.now();
    if (r >= WARMUP) ts.push(((t1 - t0) * 1e6) / N);
  }
  return median(ts);
};

// parité de sortie A ≡ B ≡ C d'abord (mêmes octets)
const u64 = new BigUint64Array(inst.exports.memory.buffer);
const snap = (fn) => { inst.exports[fn](N); return u64.slice(OUT / 8, OUT / 8 + N); };
const sA = snap('runA'), sB = snap('runB'), sC = snap('runC');
for (let i = 0; i < N; i++) {
  if (sA[i] !== sB[i]) { console.log(`A≠B à ${i}`); process.exit(1); }
  if (sA[i] !== sC[i]) { console.log(`A≠C à ${i}`); process.exit(1); }
}
console.log('parité byte A ≡ B ≡ C sur 50k ✓');
const rA = bench('runA'), rB = bench('runB'), rC = bench('runC');
console.log(`A (état mémoire, 1 src)  : ${rA.toFixed(2)} ns/barre`);
console.log(`B (état LOCALS)          : ${rB.toFixed(2)} ns/barre  → plafond O4b = ${(rA - rB).toFixed(2)} ns/barre`);
console.log(`C (7 params, 6 loads)    : ${rC.toFixed(2)} ns/barre  → taxe O4a  = ${(rC - rA).toFixed(2)} ns/barre`);
