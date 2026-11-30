// flux-u-spike.mjs — SPIKE Slice U (catalogue P2.3) : plafond réel du full-unroll des
// scans const-période, et part du gain déjà prise par le cloning const-p (inline binaryen).
//
// Trois variantes par (famille, p), pipeline binaryen O3 ≡ émetteur réel :
//   S  (shared)     : scan = FONCTION PARTAGÉE à p RUNTIME (p/pF/denom/sx/dd chargés de la
//                     mémoire au préambule) — l'état des modules MERGÉS aujourd'hui.
//   CL (const-loop) : scan INLINÉ dans la boucle de barres, p CONST partout — l'état d'un
//                     module mono-script aujourd'hui, ET l'état post-CLONING d'un mergé
//                     (caller unique ⇒ binaryen inline + propage, vérifié au catalogue).
//   UR (unroll)     : corps du scan émis p fois EN LIGNE DROITE — mêmes loads, mêmes
//                     f64-ops, même ordre ; seuls le compteur i32 et le branch disparaissent,
//                     les poids (pF−k) / j deviennent des consts (sous-exacte : légal) ;
//                     les early-outs na restent aux mêmes points de flot.
//   Δ(S→CL) = gain CLONING (modules mergés) ; Δ(CL→UR) = gain UNROLL au-delà de V8.
//
// Familles = les 5 cibles à vraie pente O(p) de cost.ts : wma 4.57, cci 8.85, stderr 7.59,
// percentrank 2.83, alma (winw dot) 5.14. Parité BYTE inter-variantes : sorties CAPTURÉES
// au 1er run (avant les timings), COMPARÉES avant toute PUBLICATION — exit(1) sur écart
// (mini-preuve byte du transform sur 50k barres réelles ; libellé précisé revue B-F3).
// Taille binaire par module (courbe octets/site pour U_MAX face au budget 16/64 Ko).
//
// Usage : node scripts/flux-u-spike.mjs <worktree> [--n 50000] [--runs 11] [--fam wma,cci,...] [--ps 5,9,14,...]
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const WT = process.argv[2];
if (!WT) { console.error('usage: node flux-u-spike.mjs <worktree> [--n N] [--runs R] [--fam a,b] [--ps 5,9,14]'); process.exit(2); }
const argOf = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const require = createRequire(path.join(WT, 'package.json'));
const binaryen = (await import(pathToFileURL(require.resolve('binaryen')).href)).default;

const N = Number(argOf('--n', 50_000));
const RUNS = Number(argOf('--runs', 11)), WARMUP = 3;
const PS = String(argOf('--ps', '5,9,14,20,32,50,100,200')).split(',').map(Number);
const FAMS = String(argOf('--fam', 'wma,cci,stderr,percentrank,alma')).split(',');
const CANON_BITS = 0x7ff8000000000000n;
const PAGE = 65536;

// ── layout : ring/table @0 (512 cellules — p ≤ 200 + table alma 200 + wSum), cellules
//    params @4096 (p i32 ; pF/denom/sx/dd f64), close @8192, out ensuite ──
const STATE = 0;
const PCELLS = 4096;
const IN0 = 8192;
const COLB = 8 * N;
const OUT = IN0 + COLB;
const TOTAL = OUT + COLB;
const pages = Math.ceil(TOTAL / PAGE);

// mêmes données que les benchs (walk mulberry seed 77), SANS trous : le chemin chaud
// mesuré est le chemin arithmétique (les early-outs na ne tirent jamais — représentatif
// du régime permanent, et les slopes de cost.ts sont calibrées pareil).
const closeCol = new Float64Array(N);
{
  let a = 77 >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  let px = 4321.5;
  for (let i = 0; i < N; i++) { px = Math.max(0.5, px * (1 + (rnd() - 0.5) * 0.02)); closeCol[i] = px; }
}
// table de poids « alma-shape » (valeurs sans importance pour le timing ; IDENTIQUES entre
// variantes ⇒ la parité tient) — posée en mémoire comme le reset réel pose la vraie table.
const almaW = (p) => {
  const m0 = 0.85 * (p - 1), s = p / 6, w = new Float64Array(p);
  for (let j = 0; j < p; j++) w[j] = Math.exp(-((j - m0) * (j - m0)) / (2 * s * s));
  return w;
};

// consts EXACTES (entiers < 2^53 pour p ≤ 200 ⇒ folds légaux, mêmes octets que le calcul)
const wmaDenom = (p) => (p * (p + 1)) / 2;
const sxOf = (p) => (p * (p - 1)) / 2;
const ddOf = (p) => p * (((p - 1) * p * (2 * p - 1)) / 6) - sxOf(p) * sxOf(p);

function build(fam, variant, p) {
  const m = new binaryen.Module();
  const { i32, f64, none } = binaryen;
  const t = (xs) => binaryen.createType(xs);
  m.setMemory(pages, pages, 'memory');
  const I = (v) => m.i32.const(v);
  const F = (v) => m.f64.const(v);
  const NAN = () => m.f64.reinterpret(m.i64.const(CANON_BITS));
  const finite = (x) => m.f64.lt(m.f64.abs(x()), F(Infinity));
  const notFinite = (x) => m.i32.eqz(finite(x));

  // ── run(n) : préambule params (S : loads mémoire ; CL/UR : consts), boucle de barres,
  //    scan selon variante, store sink. Locals communes : 0 n, 1 i, 2 x, 3 res.
  const locals = [i32, f64, f64]; // i, x, res — puis extras par famille
  const nL = 0, iL = 1, xL = 2, resL = 3;
  const nn = () => m.local.get(nL, i32), i = () => m.local.get(iL, i32);
  const x = () => m.local.get(xL, f64), res = () => m.local.get(resL, f64);
  let nextLocal = 4;
  const newLocal = (ty) => { locals.push(ty); return nextLocal++; };

  // params selon variante : S = locals chargées au préambule ; CL/UR = consts
  const preamble = [];
  let P, PF, DENOM, SX, DD, P_IS_CONST;
  if (variant === 'S') {
    const pI = newLocal(i32), pF = newLocal(f64), dn = newLocal(f64), sx = newLocal(f64), dd = newLocal(f64);
    preamble.push(
      m.local.set(pI, m.i32.load(0, 4, I(PCELLS))),
      m.local.set(pF, m.f64.load(0, 8, I(PCELLS + 8))),
      m.local.set(dn, m.f64.load(0, 8, I(PCELLS + 16))),
      m.local.set(sx, m.f64.load(0, 8, I(PCELLS + 24))),
      m.local.set(dd, m.f64.load(0, 8, I(PCELLS + 32))),
    );
    P = () => m.local.get(pI, i32); PF = () => m.local.get(pF, f64);
    DENOM = () => m.local.get(dn, f64); SX = () => m.local.get(sx, f64); DD = () => m.local.get(dd, f64);
    P_IS_CONST = false;
  } else {
    P = () => I(p); PF = () => F(p); DENOM = () => F(wmaDenom(p)); SX = () => F(sxOf(p)); DD = () => F(ddOf(p));
    P_IS_CONST = true;
  }
  const ringAt = (k) => m.i32.add(I(STATE), m.i32.shl(m.i32.rem_u(k(), P()), I(3)));

  // ── corps de scan par famille — S émet la FONCTION PARTAGÉE (copie verbatim de
  //    l'émetteur réel) + call ; CL émet le MÊME corps inliné avec consts ; UR déroule. ──

  // wrap-décrément (wma/cci) et wrap-incrément (stderr/alma) — formes réelles
  const selDec = (posGet) => m.select(m.i32.eqz(posGet()), m.i32.sub(P(), I(1)), m.i32.sub(posGet(), I(1)));
  const selInc = (posGet) => m.select(m.i32.eq(m.i32.add(posGet(), I(1)), P()), I(0), m.i32.add(posGet(), I(1)));

  const perBar = []; // exprs du corps de barre, res ← résultat
  const lbl = 'bar1'; // label de sortie du scan inliné (≡ ret() d'inlineWinw)
  const ret = (v) => m.block(null, [m.local.set(resL, v), m.br(lbl)]);

  if (fam === 'wma') {
    if (variant === 'S') {
      // copie verbatim k_wma (params: 0 base, 1 i, 2 pI, 3 pF, 4 denom, 5 x)
      const B = () => m.local.get(0, i32), Ix = () => m.local.get(1, i32), Pp = () => m.local.get(2, i32);
      const PFp = () => m.local.get(3, f64), DN = () => m.local.get(4, f64), X = () => m.local.get(5, f64);
      const k = () => m.local.get(6, i32), acc = () => m.local.get(7, f64), v = () => m.local.get(8, f64);
      const pos = () => m.local.get(9, i32);
      const rAt = (kk) => m.i32.add(B(), m.i32.shl(m.i32.rem_u(kk(), Pp()), I(3)));
      m.addFunction('k_wma', t([i32, i32, i32, f64, f64, f64]), f64, [i32, f64, f64, i32],
        m.block(null, [
          m.f64.store(0, 8, rAt(Ix), X()),
          m.if(m.i32.lt_s(Ix(), m.i32.sub(Pp(), I(1))), m.return(NAN())),
          m.local.set(7, F(0)),
          m.local.set(6, I(0)),
          m.local.set(9, m.i32.rem_u(Ix(), Pp())),
          m.block('wx', [m.loop('wl', m.block(null, [
            m.br('wx', m.i32.ge_s(k(), Pp())),
            m.local.set(8, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3))))),
            m.if(notFinite(v), m.return(NAN())),
            m.local.set(7, m.f64.add(acc(), m.f64.mul(v(), m.f64.sub(PFp(), m.f64.convert_s.i32(k()))))),
            m.local.set(6, m.i32.add(k(), I(1))),
            m.local.set(9, m.select(m.i32.eqz(pos()), m.i32.sub(Pp(), I(1)), m.i32.sub(pos(), I(1)))),
            m.br('wl'),
          ]))]),
          m.return(m.f64.div(acc(), DN())),
        ]));
      perBar.push(m.local.set(resL, m.call('k_wma', [I(STATE), i(), P(), PF(), DENOM(), x()], f64)));
    } else if (variant === 'CL') {
      const kk = newLocal(i32), aacc = newLocal(f64), vv = newLocal(f64), ppos = newLocal(i32);
      const k = () => m.local.get(kk, i32), acc = () => m.local.get(aacc, f64), v = () => m.local.get(vv, f64), pos = () => m.local.get(ppos, i32);
      perBar.push(m.block(lbl, [
        m.f64.store(0, 8, ringAt(i), x()),
        m.if(m.i32.lt_s(i(), I(p - 1)), ret(NAN())),
        m.local.set(aacc, F(0)),
        m.local.set(kk, I(0)),
        m.local.set(ppos, m.i32.rem_u(i(), P())),
        m.block('wx', [m.loop('wl', m.block(null, [
          m.br('wx', m.i32.ge_s(k(), P())),
          m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))),
          m.if(notFinite(v), ret(NAN())),
          m.local.set(aacc, m.f64.add(acc(), m.f64.mul(v(), m.f64.sub(PF(), m.f64.convert_s.i32(k()))))),
          m.local.set(kk, m.i32.add(k(), I(1))),
          m.local.set(ppos, selDec(pos)),
          m.br('wl'),
        ]))]),
        ret(m.f64.div(acc(), DENOM())),
      ]));
    } else { // UR
      const aacc = newLocal(f64), vv = newLocal(f64), ppos = newLocal(i32);
      const acc = () => m.local.get(aacc, f64), v = () => m.local.get(vv, f64), pos = () => m.local.get(ppos, i32);
      const body = [
        m.f64.store(0, 8, ringAt(i), x()),
        m.if(m.i32.lt_s(i(), I(p - 1)), ret(NAN())),
        m.local.set(aacc, F(0)),
        m.local.set(ppos, m.i32.rem_u(i(), P())),
      ];
      for (let k = 0; k < p; k++) {
        body.push(m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))));
        body.push(m.if(notFinite(v), ret(NAN())));
        // (pF − k) : entiers exacts ⇒ const = mêmes octets que le sub runtime
        body.push(m.local.set(aacc, m.f64.add(acc(), m.f64.mul(v(), F(p - k)))));
        if (k < p - 1) body.push(m.local.set(ppos, selDec(pos)));
      }
      body.push(ret(m.f64.div(acc(), DENOM())));
      perBar.push(m.block(lbl, body));
    }
  }

  if (fam === 'cci') {
    if (variant === 'S') {
      // copie verbatim k_cci (params: 0 base, 1 i, 2 pI, 3 pF, 4 x)
      const B = () => m.local.get(0, i32), Ix = () => m.local.get(1, i32), Pp = () => m.local.get(2, i32);
      const PFp = () => m.local.get(3, f64), X = () => m.local.get(4, f64);
      const k = () => m.local.get(5, i32), sum = () => m.local.get(6, f64), v = () => m.local.get(7, f64);
      const mean = () => m.local.get(8, f64), mad = () => m.local.get(9, f64);
      const pos = () => m.local.get(10, i32);
      const posDec = () => m.local.set(10, m.select(m.i32.eqz(pos()), m.i32.sub(Pp(), I(1)), m.i32.sub(pos(), I(1))));
      const rAt = (kk) => m.i32.add(B(), m.i32.shl(m.i32.rem_u(kk(), Pp()), I(3)));
      m.addFunction('k_cci', t([i32, i32, i32, f64, f64]), f64, [i32, f64, f64, f64, f64, i32],
        m.block(null, [
          m.f64.store(0, 8, rAt(Ix), X()),
          m.if(m.i32.lt_s(Ix(), m.i32.sub(Pp(), I(1))), m.return(NAN())),
          m.local.set(6, F(0)),
          m.local.set(5, I(0)),
          m.local.set(10, m.i32.rem_u(Ix(), Pp())),
          m.block('cx', [m.loop('cl', m.block(null, [
            m.br('cx', m.i32.ge_s(k(), Pp())),
            m.local.set(7, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3))))),
            m.if(notFinite(v), m.return(NAN())),
            m.local.set(6, m.f64.add(sum(), v())),
            m.local.set(5, m.i32.add(k(), I(1))),
            posDec(),
            m.br('cl'),
          ]))]),
          m.local.set(8, m.f64.div(sum(), PFp())),
          m.local.set(9, F(0)),
          m.local.set(5, I(0)),
          m.local.set(10, m.i32.rem_u(Ix(), Pp())),
          m.block('dx', [m.loop('dl', m.block(null, [
            m.br('dx', m.i32.ge_s(k(), Pp())),
            m.local.set(7, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3))))),
            m.local.set(9, m.f64.add(mad(), m.f64.abs(m.f64.sub(v(), mean())))),
            m.local.set(5, m.i32.add(k(), I(1))),
            posDec(),
            m.br('dl'),
          ]))]),
          m.local.set(9, m.f64.div(mad(), PFp())),
          m.return(m.select(m.f64.lt(mad(), F(1e-6)), F(0),
            m.f64.div(m.f64.sub(X(), mean()), m.f64.mul(F(0.015), mad())))),
        ]));
      perBar.push(m.local.set(resL, m.call('k_cci', [I(STATE), i(), P(), PF(), x()], f64)));
    } else {
      const kk = variant === 'CL' ? newLocal(i32) : -1;
      const ssum = newLocal(f64), vv = newLocal(f64), mmean = newLocal(f64), mmad = newLocal(f64), ppos = newLocal(i32);
      const k = () => m.local.get(kk, i32), sum = () => m.local.get(ssum, f64), v = () => m.local.get(vv, f64);
      const mean = () => m.local.get(mmean, f64), mad = () => m.local.get(mmad, f64), pos = () => m.local.get(ppos, i32);
      const head = [
        m.f64.store(0, 8, ringAt(i), x()),
        m.if(m.i32.lt_s(i(), I(p - 1)), ret(NAN())),
      ];
      const tail = [
        m.local.set(mmad, m.f64.div(mad(), PF())),
        ret(m.select(m.f64.lt(mad(), F(1e-6)), F(0),
          m.f64.div(m.f64.sub(x(), mean()), m.f64.mul(F(0.015), mad())))),
      ];
      if (variant === 'CL') {
        perBar.push(m.block(lbl, [
          ...head,
          m.local.set(ssum, F(0)), m.local.set(kk, I(0)), m.local.set(ppos, m.i32.rem_u(i(), P())),
          m.block('cx', [m.loop('cl', m.block(null, [
            m.br('cx', m.i32.ge_s(k(), P())),
            m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))),
            m.if(notFinite(v), ret(NAN())),
            m.local.set(ssum, m.f64.add(sum(), v())),
            m.local.set(kk, m.i32.add(k(), I(1))),
            m.local.set(ppos, selDec(pos)),
            m.br('cl'),
          ]))]),
          m.local.set(mmean, m.f64.div(sum(), PF())),
          m.local.set(mmad, F(0)), m.local.set(kk, I(0)), m.local.set(ppos, m.i32.rem_u(i(), P())),
          m.block('dx', [m.loop('dl', m.block(null, [
            m.br('dx', m.i32.ge_s(k(), P())),
            m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))),
            m.local.set(mmad, m.f64.add(mad(), m.f64.abs(m.f64.sub(v(), mean())))),
            m.local.set(kk, m.i32.add(k(), I(1))),
            m.local.set(ppos, selDec(pos)),
            m.br('dl'),
          ]))]),
          ...tail,
        ]));
      } else { // UR
        const body = [...head, m.local.set(ssum, F(0)), m.local.set(ppos, m.i32.rem_u(i(), P()))];
        for (let k = 0; k < p; k++) {
          body.push(m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))));
          body.push(m.if(notFinite(v), ret(NAN())));
          body.push(m.local.set(ssum, m.f64.add(sum(), v())));
          if (k < p - 1) body.push(m.local.set(ppos, selDec(pos)));
        }
        body.push(m.local.set(mmean, m.f64.div(sum(), PF())));
        body.push(m.local.set(mmad, F(0)), m.local.set(ppos, m.i32.rem_u(i(), P())));
        for (let k = 0; k < p; k++) {
          body.push(m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))));
          body.push(m.local.set(mmad, m.f64.add(mad(), m.f64.abs(m.f64.sub(v(), mean())))));
          if (k < p - 1) body.push(m.local.set(ppos, selDec(pos)));
        }
        body.push(...tail);
        perBar.push(m.block(lbl, body));
      }
    }
  }

  if (fam === 'stderr') {
    const posInitE = () => m.i32.rem_u(m.i32.add(m.i32.sub(i(), P()), I(1)), P());
    if (variant === 'S') {
      // copie verbatim k_stderr (params: 0 base, 1 i, 2 pI, 3 pF, 4 sx, 5 dd, 6 x)
      const B = () => m.local.get(0, i32), Ix = () => m.local.get(1, i32), Pp = () => m.local.get(2, i32), PFp = () => m.local.get(3, f64);
      const SXp = () => m.local.get(4, f64), DDp = () => m.local.get(5, f64), X = () => m.local.get(6, f64);
      const j = () => m.local.get(7, i32), sy = () => m.local.get(8, f64), sxy = () => m.local.get(9, f64);
      const v = () => m.local.get(10, f64), sl = () => m.local.get(11, f64), ic = () => m.local.get(12, f64), sse = () => m.local.get(13, f64);
      const pos = () => m.local.get(14, i32);
      const posInit = () => m.local.set(14, m.i32.rem_u(m.i32.add(m.i32.sub(Ix(), Pp()), I(1)), Pp()));
      const posInc = () => m.local.set(14, m.select(m.i32.eq(m.i32.add(pos(), I(1)), Pp()), I(0), m.i32.add(pos(), I(1))));
      const rAt = (kk) => m.i32.add(B(), m.i32.shl(m.i32.rem_u(kk(), Pp()), I(3)));
      m.addFunction('k_stderr', t([i32, i32, i32, f64, f64, f64, f64]), f64, [i32, f64, f64, f64, f64, f64, f64, i32],
        m.block(null, [
          m.f64.store(0, 8, rAt(Ix), X()),
          m.if(m.i32.lt_s(Ix(), m.i32.sub(Pp(), I(1))), m.return(NAN())),
          m.local.set(8, F(0)), m.local.set(9, F(0)), m.local.set(7, I(0)),
          posInit(),
          m.block('s1x', [m.loop('s1l', m.block(null, [
            m.br('s1x', m.i32.ge_s(j(), Pp())),
            m.local.set(10, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3))))),
            m.if(notFinite(v), m.return(NAN())),
            m.local.set(8, m.f64.add(sy(), v())),
            m.local.set(9, m.f64.add(sxy(), m.f64.mul(m.f64.convert_s.i32(j()), v()))),
            m.local.set(7, m.i32.add(j(), I(1))),
            posInc(),
            m.br('s1l'),
          ]))]),
          m.if(m.f64.lt(m.f64.abs(DDp()), F(1e-10)), m.return(NAN())),
          m.local.set(11, m.f64.div(m.f64.sub(m.f64.mul(PFp(), sxy()), m.f64.mul(SXp(), sy())), DDp())),
          m.local.set(12, m.f64.div(m.f64.sub(sy(), m.f64.mul(sl(), SXp())), PFp())),
          m.local.set(13, F(0)), m.local.set(7, I(0)),
          posInit(),
          m.block('s2x', [m.loop('s2l', m.block(null, [
            m.br('s2x', m.i32.ge_s(j(), Pp())),
            m.local.set(10, m.f64.sub(m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(pos(), I(3)))), m.f64.add(ic(), m.f64.mul(sl(), m.f64.convert_s.i32(j()))))),
            m.local.set(13, m.f64.add(sse(), m.f64.mul(v(), v()))),
            m.local.set(7, m.i32.add(j(), I(1))),
            posInc(),
            m.br('s2l'),
          ]))]),
          m.return(m.f64.sqrt(m.f64.div(sse(), m.f64.sub(PFp(), F(2))))),
        ]));
      perBar.push(m.local.set(resL, m.call('k_stderr', [I(STATE), i(), P(), PF(), SX(), DD(), x()], f64)));
    } else {
      const jj = variant === 'CL' ? newLocal(i32) : -1;
      const ssy = newLocal(f64), ssxy = newLocal(f64), vv = newLocal(f64);
      const ssl = newLocal(f64), iic = newLocal(f64), ssse = newLocal(f64), ppos = newLocal(i32);
      const j = () => m.local.get(jj, i32), sy = () => m.local.get(ssy, f64), sxy = () => m.local.get(ssxy, f64);
      const v = () => m.local.get(vv, f64), sl = () => m.local.get(ssl, f64), ic = () => m.local.get(iic, f64), sse = () => m.local.get(ssse, f64);
      const pos = () => m.local.get(ppos, i32);
      const head = [
        m.f64.store(0, 8, ringAt(i), x()),
        m.if(m.i32.lt_s(i(), I(p - 1)), ret(NAN())),
        m.local.set(ssy, F(0)), m.local.set(ssxy, F(0)),
      ];
      const mid = [
        // |dd| < 1e-10 : const-foldable en CL/UR (dd const) — jamais vrai pour p ≥ 3, l'if disparaît (légal : même flot)
        m.if(m.f64.lt(m.f64.abs(DD()), F(1e-10)), ret(NAN())),
        m.local.set(ssl, m.f64.div(m.f64.sub(m.f64.mul(PF(), sxy()), m.f64.mul(SX(), sy())), DD())),
        m.local.set(iic, m.f64.div(m.f64.sub(sy(), m.f64.mul(sl(), SX())), PF())),
        m.local.set(ssse, F(0)),
      ];
      const tail = [ret(m.f64.sqrt(m.f64.div(sse(), m.f64.sub(PF(), F(2)))))];
      if (variant === 'CL') {
        perBar.push(m.block(lbl, [
          ...head, m.local.set(jj, I(0)), m.local.set(ppos, posInitE()),
          m.block('s1x', [m.loop('s1l', m.block(null, [
            m.br('s1x', m.i32.ge_s(j(), P())),
            m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))),
            m.if(notFinite(v), ret(NAN())),
            m.local.set(ssy, m.f64.add(sy(), v())),
            m.local.set(ssxy, m.f64.add(sxy(), m.f64.mul(m.f64.convert_s.i32(j()), v()))),
            m.local.set(jj, m.i32.add(j(), I(1))),
            m.local.set(ppos, selInc(pos)),
            m.br('s1l'),
          ]))]),
          ...mid, m.local.set(jj, I(0)), m.local.set(ppos, posInitE()),
          m.block('s2x', [m.loop('s2l', m.block(null, [
            m.br('s2x', m.i32.ge_s(j(), P())),
            m.local.set(vv, m.f64.sub(m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3)))), m.f64.add(ic(), m.f64.mul(sl(), m.f64.convert_s.i32(j()))))),
            m.local.set(ssse, m.f64.add(sse(), m.f64.mul(v(), v()))),
            m.local.set(jj, m.i32.add(j(), I(1))),
            m.local.set(ppos, selInc(pos)),
            m.br('s2l'),
          ]))]),
          ...tail,
        ]));
      } else { // UR
        const body = [...head, m.local.set(ppos, posInitE())];
        for (let j2 = 0; j2 < p; j2++) {
          body.push(m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))));
          body.push(m.if(notFinite(v), ret(NAN())));
          body.push(m.local.set(ssy, m.f64.add(sy(), v())));
          body.push(m.local.set(ssxy, m.f64.add(sxy(), m.f64.mul(F(j2), v()))));
          if (j2 < p - 1) body.push(m.local.set(ppos, selInc(pos)));
        }
        body.push(...mid, m.local.set(ppos, posInitE()));
        for (let j2 = 0; j2 < p; j2++) {
          body.push(m.local.set(vv, m.f64.sub(m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3)))), m.f64.add(ic(), m.f64.mul(sl(), F(j2))))));
          body.push(m.local.set(ssse, m.f64.add(sse(), m.f64.mul(v(), v()))));
          if (j2 < p - 1) body.push(m.local.set(ppos, selInc(pos)));
        }
        body.push(...tail);
        perBar.push(m.block(lbl, body));
      }
    }
  }

  if (fam === 'percentrank') {
    // lecture AVANT push, adresses LINÉAIRES j·8 (pas de chaîne pos) — verbatim k_percentrank
    if (variant === 'S') {
      const B = () => m.local.get(0, i32), Ix = () => m.local.get(1, i32), Pp = () => m.local.get(2, i32), PFp = () => m.local.get(3, f64), X = () => m.local.get(4, f64);
      const j = () => m.local.get(5, i32), cnt = () => m.local.get(6, i32), v = () => m.local.get(7, f64), rr = () => m.local.get(8, f64);
      const rAt = (kk) => m.i32.add(B(), m.i32.shl(m.i32.rem_u(kk(), Pp()), I(3)));
      m.addFunction('k_percentrank', t([i32, i32, i32, f64, f64]), f64, [i32, i32, f64, f64],
        m.block(null, [
          m.local.set(8, NAN()),
          m.if(m.i32.and(m.i32.ge_s(Ix(), Pp()), finite(X)),
            m.block(null, [
              m.local.set(6, I(0)), m.local.set(5, I(0)),
              m.block('px', [m.loop('pl', m.block(null, [
                m.br('px', m.i32.ge_s(j(), Pp())),
                m.local.set(7, m.f64.load(0, 8, m.i32.add(B(), m.i32.shl(j(), I(3))))),
                m.local.set(6, m.i32.add(cnt(), m.i32.and(finite(v), m.f64.lt(v(), X())))),
                m.local.set(5, m.i32.add(j(), I(1))),
                m.br('pl'),
              ]))]),
              m.local.set(8, m.f64.mul(m.f64.div(m.f64.convert_s.i32(cnt()), PFp()), F(100))),
            ])),
          m.f64.store(0, 8, rAt(Ix), X()),
          m.return(rr()),
        ]));
      perBar.push(m.local.set(resL, m.call('k_percentrank', [I(STATE), i(), P(), PF(), x()], f64)));
    } else {
      const ccnt = newLocal(i32), vv = newLocal(f64);
      const cnt = () => m.local.get(ccnt, i32), v = () => m.local.get(vv, f64);
      const scan = [];
      if (variant === 'CL') {
        const jj = newLocal(i32); const j = () => m.local.get(jj, i32);
        scan.push(m.local.set(jj, I(0)), m.block('px', [m.loop('pl', m.block(null, [
          m.br('px', m.i32.ge_s(j(), P())),
          m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(j(), I(3))))),
          m.local.set(ccnt, m.i32.add(cnt(), m.i32.and(finite(v), m.f64.lt(v(), x())))),
          m.local.set(jj, m.i32.add(j(), I(1))),
          m.br('pl'),
        ]))]));
      } else { // UR : adresses PURES consts
        for (let j = 0; j < p; j++) {
          scan.push(m.local.set(vv, m.f64.load(0, 8, I(STATE + j * 8))));
          scan.push(m.local.set(ccnt, m.i32.add(cnt(), m.i32.and(finite(v), m.f64.lt(v(), x())))));
        }
      }
      perBar.push(m.block(lbl, [
        m.local.set(resL, NAN()),
        m.if(m.i32.and(m.i32.ge_s(i(), P()), finite(x)),
          m.block(null, [
            m.local.set(ccnt, I(0)),
            ...scan,
            m.local.set(resL, m.f64.mul(m.f64.div(m.f64.convert_s.i32(cnt()), PF()), F(100))),
          ])),
        m.f64.store(0, 8, ringAt(i), x()),
      ]));
    }
  }

  if (fam === 'alma') {
    // inlineWinw verbatim : dot chronologique ring × table, div wSum — DÉJÀ inliné en réel
    // ⇒ la variante S le garde inliné mais à p RUNTIME (fidèle : pPI est une local runtime).
    const wBase = STATE + 256 * 8, sumAddr = STATE + 520 * 8; // 520 : hors cellules params @4096
    const jj = variant !== 'UR' ? newLocal(i32) : -1;
    const aacc = newLocal(f64), vv = newLocal(f64), ppos = newLocal(i32);
    const j = () => m.local.get(jj, i32), acc = () => m.local.get(aacc, f64), v = () => m.local.get(vv, f64), pos = () => m.local.get(ppos, i32);
    const head = [
      m.f64.store(0, 8, ringAt(i), x()),
      m.if(m.i32.lt_s(i(), m.i32.sub(P(), I(1))), ret(NAN())),
      m.local.set(ppos, m.i32.rem_u(m.i32.sub(m.i32.add(i(), I(1)), P()), P())),
      m.local.set(aacc, F(0)),
    ];
    const tail = [ret(m.f64.div(acc(), m.f64.load(0, 8, I(sumAddr))))];
    if (variant !== 'UR') {
      perBar.push(m.block(lbl, [
        ...head, m.local.set(jj, I(0)),
        m.block('ax', [m.loop('al', m.block(null, [
          m.br('ax', m.i32.ge_s(j(), P())),
          m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))),
          m.if(notFinite(v), ret(NAN())),
          m.local.set(aacc, m.f64.add(acc(), m.f64.mul(m.f64.load(0, 8, m.i32.add(I(wBase), m.i32.shl(j(), I(3)))), v()))),
          m.local.set(jj, m.i32.add(j(), I(1))),
          m.local.set(ppos, selInc(pos)),
          m.br('al'),
        ]))]),
        ...tail,
      ]));
    } else { // UR : poids à adresses CONSTS, chaîne pos const-p
      const body = [...head];
      for (let j2 = 0; j2 < p; j2++) {
        body.push(m.local.set(vv, m.f64.load(0, 8, m.i32.add(I(STATE), m.i32.shl(pos(), I(3))))));
        body.push(m.if(notFinite(v), ret(NAN())));
        body.push(m.local.set(aacc, m.f64.add(acc(), m.f64.mul(m.f64.load(0, 8, I(wBase + j2 * 8)), v()))));
        if (j2 < p - 1) body.push(m.local.set(ppos, selInc(pos)));
      }
      body.push(...tail);
      perBar.push(m.block(lbl, body));
    }
  }

  // ── poke : SECOND call site des fonctions partagées (S) — binaryen inline les fonctions
  //    à caller UNIQUE même avec boucle (vérifié, catalogue P2.3) ; le partage multi-site
  //    des modules mergés est ce qui bloque la propagation. Exporté, JAMAIS invoqué. ──
  if (variant === 'S' && fam !== 'alma') {
    const fname = { wma: 'k_wma', cci: 'k_cci', stderr: 'k_stderr', percentrank: 'k_percentrank' }[fam];
    const args = {
      wma: [I(STATE), I(0), I(2), F(2), F(3), F(1)],
      cci: [I(STATE), I(0), I(2), F(2), F(1)],
      stderr: [I(STATE), I(0), I(3), F(3), F(3), F(6), F(1)],
      percentrank: [I(STATE), I(0), I(2), F(2), F(1)],
    }[fam];
    m.addFunction('poke', t([]), f64, [], m.call(fname, args, f64));
    m.addFunctionExport('poke', 'poke');
  }

  // ── run(n) : reset état (ring seulement — les poids alma restent), boucle de barres ──
  const zA = newLocal(i32);
  const za = () => m.local.get(zA, i32);
  m.addFunction('run', t([i32]), none, locals,
    m.block(null, [
      // zéro du ring (256 cellules — couvre p ≤ 200 ; PAS la table de poids @256+)
      m.local.set(zA, I(0)),
      m.block('zx', [m.loop('zl', m.block(null, [
        m.br('zx', m.i32.ge_u(za(), I(256 * 8))),
        m.i64.store(0, 8, za(), m.i64.const(0n)),
        m.local.set(zA, m.i32.add(za(), I(8))),
        m.br('zl'),
      ]))]),
      ...preamble,
      m.local.set(iL, I(0)),
      m.block('bx', [m.loop('bl', m.block(null, [
        m.br('bx', m.i32.ge_s(i(), nn())),
        m.local.set(xL, m.f64.load(0, 8, m.i32.add(I(IN0), m.i32.shl(i(), I(3))))),
        ...perBar,
        m.f64.store(0, 8, m.i32.add(I(OUT), m.i32.shl(i(), I(3))), res()),
        m.local.set(iL, m.i32.add(i(), I(1))),
        m.br('bl'),
      ]))]),
    ]));
  m.addFunctionExport('run', 'run');
  if (!m.validate()) throw new Error(`module invalide : ${fam}/${variant}/p=${p}`);
  binaryen.setOptimizeLevel(3);
  m.optimize();
  const bytes = m.emitBinary();
  m.dispose();
  return bytes;
}

// ── mesure ──
const median = (xs) => [...xs].sort((a, b) => a - b)[(xs.length - 1) >> 1];
function instantiate(bytes, p) {
  const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), {});
  const f64m = new Float64Array(inst.exports.memory.buffer);
  const i32m = new Int32Array(inst.exports.memory.buffer);
  f64m.set(closeCol, IN0 / 8);
  i32m[PCELLS / 4] = p;
  f64m[(PCELLS + 8) / 8] = p;
  f64m[(PCELLS + 16) / 8] = wmaDenom(p);
  f64m[(PCELLS + 24) / 8] = sxOf(p);
  f64m[(PCELLS + 32) / 8] = ddOf(p);
  const w = almaW(p);
  f64m.set(w, (STATE + 256 * 8) / 8);
  f64m[(STATE + 520 * 8) / 8] = w.reduce((s2, v) => s2 + v, 0);
  return inst;
}
const out = [];
for (const fam of FAMS) {
  for (const p of PS) {
    const row = { fam, p, bytes: {}, ns: {} };
    const snaps = {};
    for (const variant of ['S', 'CL', 'UR']) {
      const bytes = build(fam, variant, p);
      row.bytes[variant] = bytes.length;
      // AUTO-ASSERT (scellage U R4 A/N-E) : la variante S doit CONSERVER sa fonction
      // partagée post-optimize — si le poke anti-inline saute (ou cesse de bloquer),
      // binaryen inline le caller unique et S ≡ CL EN SILENCE (Δ cloning menti à 0).
      // Timing-agnostique : on compte les FONCTIONS du binaire final.
      if (variant === 'S' && fam !== 'alma') {
        const mm = binaryen.readBinary(bytes);
        const n = mm.getNumFunctions();
        mm.dispose();
        if (n < 3) { // attendu : run + k_<fam> + poke (≥ 3) ; CL/UR : run seul
          console.error(`AUTO-ASSERT S ÉCHOUÉ : ${fam}/p=${p} — ${n} fonction(s) au binaire S (poke inopérant, S serait ≡ CL)`);
          process.exit(1);
        }
      }
      const inst = instantiate(bytes, p);
      inst.exports.run(N);
      snaps[variant] = new BigUint64Array(inst.exports.memory.buffer).slice(OUT / 8, OUT / 8 + N);
      const ts = [];
      for (let r = 0; r < RUNS + WARMUP; r++) {
        const t0 = performance.now();
        inst.exports.run(N);
        const t1 = performance.now();
        if (r >= WARMUP) ts.push(((t1 - t0) * 1e6) / N);
      }
      row.ns[variant] = median(ts);
    }
    // parité BYTE inter-variantes (mini-preuve du transform sur données réelles)
    for (let i = 0; i < N; i++) {
      if (snaps.S[i] !== snaps.CL[i]) { console.error(`PARITÉ S≠CL ${fam} p=${p} barre ${i}`); process.exit(1); }
      if (snaps.S[i] !== snaps.UR[i]) { console.error(`PARITÉ S≠UR ${fam} p=${p} barre ${i}`); process.exit(1); }
    }
    out.push(row);
    const d1 = row.ns.S - row.ns.CL, d2 = row.ns.CL - row.ns.UR;
    console.log(`${fam.padEnd(12)} p=${String(p).padStart(3)}  S ${row.ns.S.toFixed(2).padStart(7)}  CL ${row.ns.CL.toFixed(2).padStart(7)}  UR ${row.ns.UR.toFixed(2).padStart(7)} ns/barre  | clone ${d1 >= 0 ? '−' : '+'}${Math.abs(d1).toFixed(2)}  unroll ${d2 >= 0 ? '−' : '+'}${Math.abs(d2).toFixed(2)}  | UR ${(row.bytes.UR / 1024).toFixed(1)} Ko (CL ${(row.bytes.CL / 1024).toFixed(1)})`);
  }
}
console.log('\nparité byte S ≡ CL ≡ UR sur toutes les cases ✓');
console.log(JSON.stringify(out));
