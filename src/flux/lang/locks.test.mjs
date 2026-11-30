// src/flux/lang/locks.test.mjs — Slice L : les VERROUS de la campagne d'optimisation
// (DESIGN-flux-wasm-opt-catalog §P1.2). Chaque verrou conditionne les tranches de layout/
// cache/plage à venir (O4b É0+, reset-vif, hot/cold…) : il doit exister et MORDRE AVANT.
//   L1 SNAP-VER : blob de snapshot versionné [magic, identité-de-layout, …état] — un blob
//      périmé/forgé/cross-layout est REJETÉ net par restore() (l'état silencieusement
//      permuté est la classe d'erreur que la gate ne peut structurellement pas voir).
//      L'identité EXCLUT la capacité (le G1 inter-buckets reste un droit) et INCLUT
//      SNAP_LAYOUT_VER (à bumper à chaque re-layout d'état de l'émetteur) + DETMATH_ID +
//      la largeur + le bloc de knobs.
//   L2 TOOLCHAIN-KEY : UNE clé canonique de cache (limits.ts) = sha-256 d'une préimage
//      auto-descriptive portant la toolchain ENTIÈRE (fluxc | binaryen | detmath | features)
//      + les composantes variables (mode | capacity | nMax | programId). Sans FLUXC_VERSION,
//      un bump d'émetteur sert des octets périmés ; sans DETMATH_ID, un module en cache se
//      lie à une libm jamais gatée avec lui. Épinglée champ par champ ICI ; le câblage IDB
//      réel est prouvé dans flux-service.test.mjs (clé stockée ≡ clé canonique).
//   L3 FEATURES-BYTE-GUARD : chaque binaire émis (corpus par famille de codegen, const ET
//      runtime, plus mergé) (1) se re-valide sous binaryen.Features.MVP et (2) contient
//      ZÉRO custom section (scan LEB des sections : id 0 interdit, ids ∈ [1..11] — 12 =
//      DataCount serait une dérive bulk-memory). Verrouille la politique features (toute
//      ouverture = bump FEATURESET versionné) ET la baseline d'obfuscation gratuite
//      (pas de name/producers/target_features).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import binaryen from 'binaryen';
import { toolchainCacheKey, toolchainCachePreimage, FLUXC_VERSION, BINARYEN_PIN, DETMATH_ID, FEATURESET } from './limits.ts';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { compileDagWasm, compileDagWasmPack, compileMergedDagWasm, buildGateCorpus } from './wasm.ts';
import { attachCompiledFlux } from './wasm-run.ts';
import { runDag } from './interp.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  return res.dag;
}
function compile(src, opts) {
  const c = compileDagWasm(dagOf(src), opts);
  assert.ok(c.ok, c.ok ? '' : `${src.split('\n')[0]} → ${c.error}`);
  return c.mod;
}
/** module param-RUNTIME (bloc de knobs + setParams) — LE chemin pack nominal, sweep gate compris.
 * compileDagWasm est const-only (son type refuse `mode` — piège vécu : il était ignoré). */
function compilePack(src, opts) {
  const c = compileDagWasmPack(dagOf(src), opts);
  assert.ok(c.ok, c.ok ? '' : `${src.split('\n')[0]} → ${c.error}`);
  return c.mod;
}
function mkData(n, seed = 0x10c5) {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const close = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n), volume = new Float64Array(n), time = new Float64Array(n);
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(1, p + (rnd() - 0.5) * 4);
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 1000 + rnd() * 500; time[i] = 1700000000 + i * 60;
  }
  return { time, open, high, low, close, volume };
}
const barAt = (d, i) => ({ time: d.time[i], open: d.open[i], high: d.high[i], low: d.low[i], close: d.close[i], volume: d.volume[i] });

const SRC = 'plot ema(close, 12)\nplot highest(close, 7)';

test('L1 SNAP-VER — blob forgé/périmé REJETÉ net ; round-trip et inter-capacité intacts', () => {
  const data = mkData(96);
  const mod = compile(SRC, { capacity: 96 });
  mod.reset();
  for (let i = 0; i < 40; i++) mod.advance(barAt(data, i));
  const snap = mod.snapshot();

  // (a) magic corrompu → rejet CONTRÔLÉ, message dédié
  const badMagic = snap.slice();
  new BigUint64Array(badMagic.buffer)[0] ^= 1n;
  assert.throws(() => mod.restore(badMagic), /magic/, 'un blob sans magic doit être rejeté');

  // (b) identité corrompue (≡ blob d'une AUTRE toolchain/layout, même largeur) → rejet —
  // c'est LE cas que la garde de largeur seule laissait passer en état permuté silencieux
  const badId = snap.slice();
  new BigUint64Array(badId.buffer)[1] ^= 0xdeadbeefn;
  assert.throws(() => mod.restore(badId), /identité/, 'un blob cross-layout doit être rejeté');

  // (c) l'ANCIEN format (état nu, sans header) → rejet par la largeur
  assert.throws(() => mod.restore(snap.slice(2)), /cellules/, 'l\'ancien format sans header doit être rejeté');

  // (d) round-trip : le blob légitime restaure et poursuit à l'octet
  mod.restore(snap);
  assert.equal(mod.bars(), 40, 'restore reprend le compteur de barre');
  for (let i = 40; i < 96; i++) mod.advance(barAt(data, i));
  const colsA = mod.sinkColumns().map((s) => s.columns.map((c) => c.slice()));
  const full = compile(SRC, { capacity: 96 });
  const r = full.run(data);
  assert.ok(r.ok);
  for (let s = 0; s < colsA.length; s++) {
    for (let c = 0; c < colsA[s].length; c++) {
      const a = new BigUint64Array(colsA[s][c].buffer), b = new BigUint64Array(r.sinks[s].columns[c].buffer, r.sinks[s].columns[c].byteOffset, r.sinks[s].columns[c].length);
      for (let i = 40; i < 96; i++) assert.equal(a[i], b[i], `reprise sink ${s} col ${c} barre ${i}`);
    }
  }

  // (e) INTER-CAPACITÉ (le droit G1) : même dag, capacité différente ⇒ MÊME identité de
  // layout (l'état ne dépend pas des colonnes de barres) — le blob passe
  const other = compile(SRC, { capacity: 192 });
  other.restore(snap);
  assert.equal(other.bars(), 40, 'inter-capacité : le blob du petit restaure dans le grand');
});

// ── L2 TOOLCHAIN-KEY ─────────────────────────────────────────────────────────

const K0 = { programId: 'aaaa|7:12', mode: 'const', capacity: 2048, nMax: 10_000 };

test('L2 TOOLCHAIN-KEY — la préimage porte CHAQUE composante toolchain dans SON champ', () => {
  const pre = toolchainCachePreimage(K0);
  const fields = pre.split('|');
  // 7 champs fixes (jamais de `|` dedans) puis programId (dernier, peut en contenir) :
  // l'injectivité du format tient à ça — épinglé position par position.
  assert.equal(fields[0], `fluxc:${FLUXC_VERSION}`, 'FLUXC_VERSION absent de la clé = octets périmés servis après bump émetteur');
  assert.equal(fields[1], `binaryen:${BINARYEN_PIN}`);
  assert.equal(fields[2], `detmath:${DETMATH_ID}`, 'DETMATH_ID absent = module lié à une libm jamais gatée avec lui');
  assert.equal(fields[3], `features:${FEATURESET}`);
  assert.equal(fields[4], 'mode:const');
  assert.equal(fields[5], 'cap:2048');
  assert.equal(fields[6], 'nmax:10000');
  assert.equal(fields.slice(7).join('|'), 'prog:aaaa|7:12', 'programId = queue de préimage, verbatim');
});

test('L2 TOOLCHAIN-KEY — clé = sha-256(préimage), stable, sensible à CHAQUE composante variable', async () => {
  const key = await toolchainCacheKey(K0);
  // dérivation épinglée : la clé EST le sha de la préimage canonique (recalcul indépendant)
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(toolchainCachePreimage(K0)));
  const want = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(key, want, 'la clé doit être exactement sha256hex(préimage canonique)');
  assert.equal(await toolchainCacheKey({ ...K0 }), key, 'stabilité : mêmes composantes ⇒ même clé');
  // preuve DIRECTE que les composantes toolchain vivent DANS le haché (pas seulement dans
  // la préimage épinglée) : le sha d'une préimage au champ detmath altéré ≠ la clé — un
  // refactor de toolchainCacheKey qui cesserait de hacher la préimage entière casserait ici
  const altered = toolchainCachePreimage(K0).replace(`detmath:${DETMATH_ID}`, 'detmath:autre-libm');
  const dAlt = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(altered));
  const keyAlt = [...new Uint8Array(dAlt)].map((b) => b.toString(16).padStart(2, '0')).join('');
  assert.notEqual(keyAlt, key, 'une libm différente DOIT produire une clé différente');
  // sensibilité : UNE composante variée ⇒ clé DIFFÉRENTE (les composantes toolchain sont
  // couvertes par le test de préimage : champ dédié + résistance aux collisions du sha)
  const variants = await Promise.all([
    toolchainCacheKey({ ...K0, programId: 'aaaa|7:13' }),
    toolchainCacheKey({ ...K0, mode: 'runtime' }),
    toolchainCacheKey({ ...K0, capacity: 4096 }),
    toolchainCacheKey({ ...K0, nMax: 100_000 }),
  ]);
  const all = new Set([key, ...variants]);
  assert.equal(all.size, 5, 'chaque composante variée doit produire une clé distincte');
});

test('L2 TOOLCHAIN-KEY — capacity/nMax non entiers ou ≤ 0 : rejet net (jamais une clé « NaN »)', () => {
  for (const bad of [0, -1, 1.5, NaN, Infinity]) {
    assert.throws(() => toolchainCachePreimage({ ...K0, capacity: bad }), /capacity/);
    assert.throws(() => toolchainCachePreimage({ ...K0, nMax: bad }), /nMax/);
  }
});

// ── L3 FEATURES-BYTE-GUARD ───────────────────────────────────────────────────

/** scan LEB des sections d'un binaire wasm : [id, taille] par section, et la preuve que
 * l'enchaînement couvre EXACTEMENT le buffer (un scan qui déborde/laisse un reste = binaire
 * malformé ou scanner faux — l'assert doit hurler, pas conclure « zéro custom »). */
function wasmSections(bytes) {
  assert.equal(bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24), 0x6d736100, 'magic \\0asm');
  assert.equal(bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24), 1, 'version 1');
  let p = 8;
  const sections = [];
  while (p < bytes.length) {
    const id = bytes[p++];
    let size = 0, shift = 0, b, n = 0;
    do {
      assert.ok(n < 5, 'LEB u32 : 5 octets max');
      b = bytes[p++];
      size |= (b & 0x7f) << shift;
      shift += 7; n++;
    } while (b & 0x80);
    size >>>= 0;
    sections.push([id, size]);
    p += size;
    assert.ok(p <= bytes.length, `section id ${id} déborde le buffer`);
  }
  assert.equal(p, bytes.length, 'les sections doivent couvrir exactement le binaire');
  return sections;
}

// corpus d'ÉMISSION : une source par famille de codegen — carry, rings+extraOf, déques,
// scans O(w), composition, transcendantaux det_* (section import présente), delay+cross+
// select. Chacune compilée en const ET en runtime (bloc de knobs + clamps par lecture).
const L3_SOURCES = [
  'plot ema(close, 12)',
  'plot sma(close, 20)\nplot stdev(close, 14)',
  'plot bollinger(close, input(20, 2..120), input(2, 1..5))',
  'plot highest(high, input(10, 1..120))\nplot aroon(14)',
  'plot wma(close, 14)\nplot cci(close, 20)',
  'plot macd(close, input(12, 2..80), input(26, 2..120), input(9, 2..60))',
  'plot fisher(14)\nplot choppiness(14)',
  'plot close[3] + 0\nplot (close cross_up open) ? 1 : 0',
];

test('L3 FEATURES-BYTE-GUARD — zéro custom section + re-validation MVP sur chaque binaire émis', () => {
  // la constante DÉCLARÉE (clé de cache L2) et le verrou BYTE bougent ensemble : toute
  // ouverture de l'enveloppe est UN bump versionné (FEATURESET-V2) qui doit toucher ce test.
  assert.equal(FEATURESET, 'mvp', 'enveloppe déclarée ≠ mvp ⇒ ce verrou doit être re-décidé (FEATURESET-V2)');
  const binaries = [];
  for (const src of L3_SOURCES) {
    const cc = compileDagWasm(dagOf(src), { capacity: 128 });
    assert.ok(cc.ok, cc.ok ? '' : `${src.split('\n')[0]} [const] → ${cc.error}`);
    binaries.push([`${src.split('\n')[0]} [const]`, cc.mod.bytes]);
    // runtime = LE chemin pack (bloc de knobs + clamps par lecture + sweep gate)
    const cr = compileDagWasmPack(dagOf(src), { capacity: 128 });
    assert.ok(cr.ok, cr.ok ? '' : `${src.split('\n')[0]} [runtime] → ${cr.error}`);
    binaries.push([`${src.split('\n')[0]} [runtime]`, cr.mod.bytes]);
  }
  // le module MERGÉ (CSE inter-scripts) passe par la même émission — verrouillé aussi
  const cm = compileMergedDagWasm([dagOf('plot sma(close, 20)'), dagOf('plot rsi(close, 14)')], { capacity: 128 });
  assert.ok(cm.ok, cm.ok ? '' : cm.error);
  binaries.push(['mergé sma+rsi', cm.mod.bytes]);

  for (const [label, bytes] of binaries) {
    // (2) scan BYTE : id 0 (custom — noms/producers/target_features) INTERDIT ; ids ∈ [1..11]
    // (12 = DataCount ⇒ bulk-memory a fui dans l'émission : dérive de toolchain)
    for (const [id, size] of wasmSections(bytes)) {
      assert.notEqual(id, 0, `${label} : custom section (${size} o) — la baseline d'obfuscation gratuite est morte`);
      assert.ok(id >= 1 && id <= 11, `${label} : section id ${id} hors MVP`);
    }
    // (1) re-parse + re-validation sous l'enveloppe MVP épinglée
    const mod = binaryen.readBinary(bytes);
    try {
      mod.setFeatures(binaryen.Features.MVP);
      assert.ok(mod.validate(), `${label} : validation MVP-strict échouée`);
    } finally {
      mod.dispose();
    }
  }

  // le DÉTECTEUR mord (mutants) : une custom section APPENDUE est vue ; une section
  // tronquée fait hurler le scan (jamais un « zéro custom » conclu sur un scan faux)
  const [, clean] = binaries[0];
  const name = [...'evil'].map((c) => c.charCodeAt(0));
  const payload = [name.length, ...name, 1, 2, 3];
  const forged = new Uint8Array([...clean, 0, payload.length, ...payload]);
  assert.ok(wasmSections(forged).some(([id]) => id === 0), 'custom section forgée NON détectée — scanner mort');
  const truncated = new Uint8Array([...clean, 0, 200, 1, 2]); // taille 200, 2 octets présents
  assert.throws(() => wasmSections(truncated), /déborde|couvrir/, 'section tronquée non détectée');
});

// ── L4/L5 — le socle partagé des matrices de coupe ──────────────────────────
// LE corpus de la gate (trous de tête, graine interrompue, plat, dentelle, ±Inf, ties…) :
// les points singuliers {0, 1, p−1, p, 2p+1} tombent DANS les régimes hostiles de tête
// (trous 0-7, interruption de graine, plat), et deux ancrages SCANNÉS tombent dentelle /
// ±Inf (indépendants des offsets internes du corpus — re-scannés à chaque run).

const u64of = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
const headOf = (d, k) => ({ time: d.time.subarray(0, k), open: d.open.subarray(0, k), high: d.high.subarray(0, k), low: d.low.subarray(0, k), close: d.close.subarray(0, k), volume: d.volume.subarray(0, k) });

const GATE_DATA = buildGateCorpus(40);
const [KC, KD] = (() => {
  let kC = -1, kD = -1;
  for (let i = 200; i < GATE_DATA.close.length; i++) {
    if (kC < 0 && Number.isNaN(GATE_DATA.close[i]) && Number.isNaN(GATE_DATA.open[i])) kC = i + 3; // dentelle (trou pleine-barre)
    if (kD < 0 && (GATE_DATA.close[i] === Infinity || GATE_DATA.close[i] === -Infinity)) kD = i + 2; // zone ±Inf
    if (kC >= 0 && kD >= 0) break;
  }
  return [kC, kD];
})();

// couverture des familles d'ÉTAT : carry (ema/macd) + ring (sma/stdev/bollinger) +
// déque (highest/lowest/aroon) + records (macd/bollinger/aroon multi-champs) + table
// dérivée-au-reset (alma/winw — LE témoin « table re-posée » des claims L4/L5) + cum/delay/cross
const STATE_PROGRAMS = [
  { src: 'plot ema(close, 12)', p: 12 },
  { src: '{macd, signal, hist} = macd(close)\nplot hist\nplot signal', p: 26 },
  { src: 'plot sma(close, 10)\nplot stdev(close, 7)', p: 10 },
  { src: 'plot bollinger(close, 20, 2)', p: 20 },
  { src: 'plot highest(close, 7)\nplot lowest(low, 7)', p: 7 },
  { src: 'plot aroon(9)', p: 9 },
  { src: 'plot alma(close, 9)', p: 9 },
  { src: 'plot ema(close, 12)\nplot bollinger(close, 20, 2)\nplot aroon(9)\nplot cum(volume)\nplot close[5]\nplot close cross_up open ? 1 : 0', p: 20 },
];

// ── L4 GATE-RESTORE-RESUME ───────────────────────────────────────────────────
// run(k) → snapshot → restore dans une instance FRAÎCHE des MÊMES octets (le chemin
// IDB/cross-session réel — pas le restore in-place déjà testé) → advance×j ⇒ sinks [k, k+j)
// ≡ run(k+j) de l'instance d'origine, À L'OCTET, et état FINAL memcmp-identique. Attrape ce
// que la comparaison de blob ne voit pas : cellule périmée relue après reprise, scratch
// non-inerte, moitié haute i32 écrasée, table dérivée non re-posée.

test('L4 GATE-RESTORE-RESUME — matrice (k, j) singuliers × corpus hostile, instance fraîche', () => {
  const data = GATE_DATA;
  const L = data.close.length;
  const kC = KC, kD = KD;
  assert.ok(kC > 0 && kD > kC, 'ancrages hostiles introuvables — la forme du corpus de gate a changé, ré-ancrer');
  for (const { src, p } of STATE_PROGRAMS) {
    const label = src.split('\n')[0];
    const mod = compile(src, { capacity: L });
    const KS = [...new Set([0, 1, p - 1, p, 2 * p + 1, kC, kD])];
    const JS = [...new Set([0, 1, p - 1, p, 2 * p + 1])];
    for (const k of KS) {
      assert.ok(mod.run(headOf(data, k)).ok, `${label} : run(${k})`);
      const snapK = mod.snapshot();
      for (const j of JS) {
        const ref = mod.run(headOf(data, k + j)); // la référence : UN run(k+j) de l'instance A
        assert.ok(ref.ok, `${label} : run(${k + j})`);
        const refSnap = mod.snapshot();
        // instance FRAÎCHE des mêmes octets (attache complète, mémoire vierge)
        const b = attachCompiledFlux(mod.bytes, mod.meta);
        assert.ok(b.ok, b.ok ? '' : `${label} : réattache — ${b.error}`);
        const B = b.mod;
        B.restore(snapK);
        assert.equal(B.bars(), k, `${label} k=${k} : compteur après restore`);
        for (let i = k; i < k + j; i++) assert.ok(B.advance(barAt(data, i)), `${label} : advance barre ${i}`);
        assert.equal(B.bars(), k + j);
        const got = B.sinkColumns();
        for (let s = 0; s < ref.sinks.length; s++) {
          for (let c = 0; c < ref.sinks[s].columns.length; c++) {
            const ga = u64of(got[s].columns[c]), ra = u64of(ref.sinks[s].columns[c]);
            for (let i = k; i < k + j; i++) {
              assert.equal(ga[i], ra[i], `${label} k=${k} j=${j} : sink ${s} col ${c} barre ${i}`);
            }
          }
        }
        // l'état FINAL de la reprise ≡ l'état du run direct — memcmp (divergence d'état
        // pas encore visible aux sinks = la classe que les colonnes seules ratent)
        const gotSnap = B.snapshot();
        assert.equal(gotSnap.length, refSnap.length);
        const gs = u64of(gotSnap), rs = u64of(refSnap);
        for (let w = 0; w < gs.length; w++) assert.equal(gs[w], rs[w], `${label} k=${k} j=${j} : état cellule ${w}`);
      }
    }
  }
});

// ── L5 GATE-CHUNK-INVARIANCE ─────────────────────────────────────────────────
// Test métamorphique de COUPE, même instance, sans snapshot : run(k) + advance(reste)
// ≡ run(n) à l'octet — sinks ENTIERS [0, n) et état final comparés. Généralise le test de
// continuation existant (mono-point k=250) en matrice systématique ; prouve qu'aucune
// dérivation hissée ne dépend de la coupe (curseurs re-dérivés, ancres en i absolu,
// positions de déque, sentinelle writeIdx). Deviendra LE test de coupe de stepRange à É0.

test('L5 GATE-CHUNK-INVARIANCE — run(k) + advance(reste) ≡ run(n) à l\'octet, k singuliers × hostile', () => {
  assert.ok(KC > 0 && KD > KC, 'ancrages hostiles introuvables — la forme du corpus de gate a changé, ré-ancrer');
  for (const { src, p } of STATE_PROGRAMS) {
    const label = src.split('\n')[0];
    const n = KD + 2 * p + 2; // toutes les coupes (KD comprise) sont INTÉRIEURES à [0, n)
    const mod = compile(src, { capacity: n });
    const full = mod.run(headOf(GATE_DATA, n));
    assert.ok(full.ok, `${label} : run(${n})`);
    for (const sk of full.sinks) sk.columns = sk.columns.map((col) => col.slice()); // P3.2 : fige le run(n) (VUES) — les run(k)+advance de la boucle ci-dessous ré-écrivent la mémoire
    const fullSnap = mod.snapshot();
    const KS = [...new Set([0, 1, p - 1, p, 2 * p + 1, KC, KD])];
    for (const k of KS) {
      assert.ok(mod.run(headOf(GATE_DATA, k)).ok, `${label} : run(${k})`);
      for (let i = k; i < n; i++) assert.ok(mod.advance(barAt(GATE_DATA, i)), `${label} : advance barre ${i}`);
      assert.equal(mod.bars(), n, `${label} k=${k} : compteur final`);
      // sinks ENTIERS — le préfixe [0, k) re-écrit par run(k) doit être LE même aussi
      const got = mod.sinkColumns();
      for (let s = 0; s < full.sinks.length; s++) {
        for (let c = 0; c < full.sinks[s].columns.length; c++) {
          const ga = u64of(got[s].columns[c]), ra = u64of(full.sinks[s].columns[c]);
          for (let i = 0; i < n; i++) assert.equal(ga[i], ra[i], `${label} k=${k} : sink ${s} col ${c} barre ${i}`);
        }
      }
      const gotSnap = mod.snapshot();
      assert.equal(gotSnap.length, fullSnap.length);
      const gs = u64of(gotSnap), fs = u64of(fullSnap);
      for (let w = 0; w < gs.length; w++) assert.equal(gs[w], fs[w], `${label} k=${k} : état cellule ${w}`);
    }
  }
});

// ── L6 SETPARAMS-MATRIX ──────────────────────────────────────────────────────
// LA ligne de contrat RATIFIÉE (catalogue v1, Decision record « setParams contract ») :
//   (1) setParams SANS reset ⇒ les barres suivantes RE-LISENT la cellule (par barre) ;
//   (2) sûreté [1, bound] appliquée PAR LECTURE (NaN/<1 → 1 ; > bound → bound) ;
//   (3) le clamp lo/hi déclaré ne s'applique QU'AU RESET (miroir inputVal).
// Témoins : ema (carry — alpha re-dérivé de la cellule à chaque barre), highest (déque —
// fenêtre re-lue par barre), bollinger-mult (knob-VALEUR — lecture BRUTE, ni [1,bound]
// ni lo/hi par lecture). Recoupés vs interp là où constructible : bandes stateless
// (basis/dev indépendants du mult), déque CONVERGÉE (= f(V dernières barres) dès k+V —
// la transition elle-même est mécanisme-définie, positions dérivées mod p re-basées) ;
// ≡ close pour p=1 (α=1 ⇒ identité). Modules via compileDagWasmPack (LE chemin runtime).

const inputIdOf = (dag) => dag.nodes.find((nd) => nd.o.op === 'input').id;

test('L6 SETPARAMS-MATRIX — re-lecture par barre + [1,bound] par lecture + lo/hi au reset seul', () => {
  const n = 220, k = 100;
  const data = mkData(n, 0x5e7a);
  const closeBits = u64of(data.close);

  // — ema : PLANCHER par lecture (1 < lo=2, 0, −3, NaN ⇒ p=1 ⇒ α=1 ⇒ sink ≡ close bit à bit)
  //   — prouve à la fois la re-lecture par barre (un alpha caché au reset ne bougerait pas)
  //   et que lo N'EST PAS appliqué par lecture (1 vit sous lo)
  const srcE = 'plot ema(close, input(12, 2..50))';
  const dagE = dagOf(srcE);
  for (const v of [1, 0, -3, NaN]) {
    const mod = compilePack(srcE, { capacity: n });
    const id = mod.paramInputIds()[0];
    assert.ok(mod.run(headOf(data, k)).ok);
    assert.equal(mod.setParams(new Map([[id, v]])), 1, 'setParams doit écrire la cellule');
    for (let i = k; i < n; i++) assert.ok(mod.advance(barAt(data, i)));
    const col = u64of(mod.sinkColumns()[0].columns[0]);
    for (let i = k; i < n; i++) assert.equal(col[i], closeBits[i], `ema setParams(${v}) : barre ${i} ≡ close attendu (p=1 par lecture)`);
    // (3) AU RESET : lo=2 reprend ses droits pour les valeurs clampables ; NaN n'est PAS
    // clampé par lo/hi (comparaisons fausses) ⇒ période invalide = REJET CONTRÔLÉ §3.2.7
    if (Number.isNaN(v)) {
      assert.throws(() => mod.reset(), /longueur|invalide/, 'reset après setParams(NaN) : rejet contrôlé §3.2.7');
    } else {
      mod.reset();
      const r2 = mod.run(headOf(data, n));
      assert.ok(r2.ok);
      const oracle = runDag(dagE, headOf(data, n), new Map([[id, 2]]));
      assert.ok(oracle.ok);
      const oc = u64of(oracle.sinks[0].columns[0]), gc = u64of(r2.sinks[0].columns[0]);
      for (let i = 0; i < n; i++) assert.equal(gc[i], oc[i], `ema reset après setParams(${v}) ≡ interp(lo=2), barre ${i}`);
    }
  }
  // — ema : PLAFOND bound par lecture (1e9 ↦ bound=50 ≡ jumeau setParams(50), même état à k)
  {
    const A = compilePack(srcE, { capacity: n });
    const T = compilePack(srcE, { capacity: n });
    const id = A.paramInputIds()[0];
    assert.ok(A.run(headOf(data, k)).ok);
    assert.ok(T.run(headOf(data, k)).ok);
    A.setParams(new Map([[id, 1e9]]));
    T.setParams(new Map([[id, 50]]));
    for (let i = k; i < n; i++) { assert.ok(A.advance(barAt(data, i))); assert.ok(T.advance(barAt(data, i))); }
    const a = u64of(A.sinkColumns()[0].columns[0]), t = u64of(T.sinkColumns()[0].columns[0]);
    for (let i = k; i < n; i++) assert.equal(a[i], t[i], `ema setParams(1e9) ↦ bound 50, barre ${i}`);
  }

  // — highest : SHRINK 12→3 et GROW 12→21 — la cellule est RE-LUE (la transition diverge
  //   du jumeau resté à 12) ; le contenu de fenêtre se RE-BASE au changement de p (les
  //   positions de déque sont DÉRIVÉES mod p — A13 cursorless) : la transition est
  //   mécanisme-définie (déterministe, non interp-constructible — sondée : redémarrage de
  //   fenêtre), puis CONVERGENCE byte ≡ interp(V) dès k+V (la déque redevient f(V dernières))
  const srcH = 'plot highest(close, input(12, 1..60))';
  const dagH = dagOf(srcH);
  for (const V of [3, 21]) {
    const A = compilePack(srcH, { capacity: n });
    const T = compilePack(srcH, { capacity: n }); // jumeau : défaut 12, jamais touché
    const id = A.paramInputIds()[0];
    assert.ok(A.run(headOf(data, k)).ok);
    assert.ok(T.run(headOf(data, k)).ok);
    assert.equal(A.setParams(new Map([[id, V]])), 1);
    for (let i = k; i < n; i++) { assert.ok(A.advance(barAt(data, i))); assert.ok(T.advance(barAt(data, i))); }
    const a = u64of(A.sinkColumns()[0].columns[0]), t = u64of(T.sinkColumns()[0].columns[0]);
    let differs = false;
    for (let i = k; i < k + V && !differs; i++) differs = a[i] !== t[i];
    assert.ok(differs, `highest 12→${V} : la transition doit diverger du jumeau (cellule re-lue par barre)`);
    const oracle = runDag(dagH, headOf(data, n), new Map([[id, V]]));
    assert.ok(oracle.ok);
    const oc = u64of(oracle.sinks[0].columns[0]);
    for (let i = k + V; i < n; i++) assert.equal(a[i], oc[i], `highest 12→${V} convergé ≡ interp(${V}), barre ${i}`);
  }

  // — bollinger-mult (knob-VALEUR) : lecture BRUTE par barre — 9 > hi=5 PASSE tel quel
  //   sans reset ; référence constructible = interp du DAG JUMEAU déclaré 1..9 à mult=9
  //   (l'arithmétique de bande est stateless : basis/dev indépendants du mult)
  const srcM5 = 'plot bollinger(close, 20, input(2, 1..5))';
  const srcM9 = 'plot bollinger(close, 20, input(2, 1..9))';
  {
    const m5 = compilePack(srcM5, { capacity: n });
    const dag5 = dagOf(srcM5), dag9 = dagOf(srcM9);
    const id5 = m5.paramInputIds()[0];
    assert.ok(m5.run(headOf(data, k)).ok);
    assert.equal(m5.setParams(new Map([[id5, 9]])), 1);
    for (let i = k; i < n; i++) assert.ok(m5.advance(barAt(data, i)));
    const got = m5.sinkColumns();
    const o9 = runDag(dag9, headOf(data, n), new Map([[inputIdOf(dag9), 9]]));
    const o5 = runDag(dag5, headOf(data, n), new Map([[inputIdOf(dag5), 5]]));
    assert.ok(o9.ok && o5.ok);
    let raw9Differs5 = false;
    for (let s = 0; s < got.length; s++) {
      for (let c = 0; c < got[s].columns.length; c++) {
        const g = u64of(got[s].columns[c]), r9 = u64of(o9.sinks[s].columns[c]), r5 = u64of(o5.sinks[s].columns[c]);
        for (let i = k; i < n; i++) {
          assert.equal(g[i], r9[i], `bollinger mult 9 BRUT (au-delà de hi=5) ≡ interp jumeau(9), sink ${s} col ${c} barre ${i}`);
          if (g[i] !== r5[i]) raw9Differs5 = true;
        }
      }
    }
    assert.ok(raw9Differs5, 'mult 9 sans reset devrait DIFFÉRER du monde clampé à 5 (sinon hi mordrait par lecture)');
    // (3) AU RESET : la cellule 9 est clampée hi=5 — run complet ≡ interp(5)
    m5.reset();
    const rr = m5.run(headOf(data, n));
    assert.ok(rr.ok);
    for (let s = 0; s < rr.sinks.length; s++) {
      for (let c = 0; c < rr.sinks[s].columns.length; c++) {
        const g = u64of(rr.sinks[s].columns[c]), r5 = u64of(o5.sinks[s].columns[c]);
        for (let i = 0; i < n; i++) assert.equal(g[i], r5[i], `bollinger reset après mult 9 ≡ interp(hi=5), sink ${s} col ${c} barre ${i}`);
      }
    }
  }
});

// ── L6bis — L'EXCEPTION au contrat : état dérivé des params posé AU RESET (winw) ──
// alma/hammingMa dérivent leur TABLE DE POIDS au reset() (emitWinwTable) : setParams(V)
// sans reset re-lit bien P par barre (compte de boucle, ring re-basé) mais la table reste
// celle de p0 ⇒ état HYBRIDE mécanisme-défini, JAMAIS convergent (ni interp(V) ni
// interp(p0)) jusqu'au prochain reset — finding LOW-1 de la revue de scellement, épinglé :
// un futur chemin knob-live qui ferait converger alma sans reset retourne CE verrou et
// doit être une décision consciente (reset des kernels winw, ou re-pose de table).

test('L6bis SETPARAMS — exception winw épinglée : table figée sans reset (hybride), re-posée au reset', () => {
  const n = 220, k = 100, V = 21;
  const data = mkData(n, 0x5e7a);
  const srcA = 'plot alma(close, input(12, 2..60))';
  const dagA = dagOf(srcA);
  const mod = compilePack(srcA, { capacity: n });
  const id = mod.paramInputIds()[0];
  assert.ok(mod.run(headOf(data, k)).ok);
  assert.equal(mod.setParams(new Map([[id, V]])), 1);
  for (let i = k; i < n; i++) assert.ok(mod.advance(barAt(data, i)));
  const got = u64of(mod.sinkColumns()[0].columns[0]);
  const oV = runDag(dagA, headOf(data, n), new Map([[id, V]]));
  const o0 = runDag(dagA, headOf(data, n), new Map([[id, 12]]));
  assert.ok(oV.ok && o0.ok);
  const cV = u64of(oV.sinks[0].columns[0]), c0 = u64of(o0.sinks[0].columns[0]);
  let neither = 0;
  for (let i = k + V; i < n; i++) { if (got[i] !== cV[i] && got[i] !== c0[i]) neither++; }
  assert.ok(neither > 0, 'alma sans reset devrait rester HYBRIDE (table figée p0) — convergence détectée : l\'exception du contrat est tombée, re-décider consciemment');
  // au RESET la table se RE-POSE : run complet ≡ interp(V) à l'octet
  mod.reset();
  const rr = mod.run(headOf(data, n));
  assert.ok(rr.ok);
  const g2 = u64of(rr.sinks[0].columns[0]);
  for (let i = 0; i < n; i++) assert.equal(g2[i], cV[i], `alma reset après setParams(${V}) ≡ interp(${V}), barre ${i}`);
});
