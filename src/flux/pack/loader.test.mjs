// src/flux/pack/loader.test.mjs — P2 étape 7c : le chargement SÉCURISÉ + la gate à SWEEP.
//
// Prouve : (a) compileDagWasmPack GATE tout le sweep à l'octet (batch+live+mixte par combo)
// et la gate MORD (import det saboté = bloqué) ; (b) checkModuleSafety accepte un vrai
// module de pack et REJETTE toute violation §2.5 (import interdit, export interdit/manquant,
// mémoire growable, pages ≠ manifeste) sans jamais throw ; (c) loadPackModule bout-en-bout =
// le chemin consommateur (octets+méta → module) sert ≡ interp sur le sweep.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import binaryen from 'binaryen';
import { parseFlux } from '../lang/parse.ts';
import { lowerProgram } from '../lang/ast.ts';
import { inferProgram } from '../lang/infer.ts';
import { lowerToDag } from '../lang/dag.ts';
import { runDag } from '../lang/interp.ts';
import { compileDagWasmPack, buildParamSweep } from '../lang/wasm.ts';
import { attachCompiledFlux } from '../lang/wasm-run.ts';
import { checkModuleSafety, loadPackModule } from './loader.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe : ' + src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  return res.dag;
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColsEqual(a, b, what) {
  for (let s = 0; s < a.sinks.length; s++) for (let c = 0; c < a.sinks[s].columns.length; c++) {
    const ua = u64(a.sinks[s].columns[c]), ub = u64(b.sinks[s].columns[c]);
    for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) assert.fail(`${what} sink ${s} col ${c} barre ${i}`);
  }
}

// ── (a) la gate à sweep du compilateur de pack ────────────────────────────────

test('pack — compileDagWasmPack GATE tout le sweep (byte-à-byte batch+live+mixte par combo)', () => {
  for (const src of ['plot rsi(close, input(14, 2..100))', 'plot macd(close, input(12,2..80), input(26,2..120), input(9,2..60))', 'plot bollinger(close, input(20,2..120), input(2,1..5))']) {
    const c = compileDagWasmPack(dagOf(src));
    assert.ok(c.ok, c.ok ? '' : `${src} → ${c.error}`);
    assert.ok(c.sweep >= 3, `${src} : sweep ${c.sweep} combos gatés`);
    assert.equal(c.mod.gate.liveChecked, true);
    assert.ok(c.mod.meta.paramCells.length >= 1);
  }
});

test('pack — la gate MORD : un import det saboté d\'un LSB = compilation BLOQUÉE', () => {
  const dag = dagOf('plot ema(math.log(close), input(20, 2..100))'); // log = import det
  const bad = { log: (x) => { const r = Math.log(x); return r + (r === 0 ? 1e-300 : r * 2 ** -52); } }; // ~1 LSB
  const c = compileDagWasmPack(dag, { _imports: bad });
  assert.equal(c.ok, false, 'un det saboté doit bloquer la gate');
});

test('pack — buildParamSweep : int arrondi, float brut, capé à 32, knobs multiples cartésiens', () => {
  const one = buildParamSweep([{ id: 0, cell: 0, lo: 2, hi: 100, def: 14, bound: 100, kind: 'int' }]);
  assert.ok(one.every((m) => Number.isInteger(m.get(0))), 'int : échantillons entiers');
  assert.ok(one.some((m) => m.get(0) === 2) && one.some((m) => m.get(0) === 100), 'lo et hi présents');
  const flo = buildParamSweep([{ id: 3, cell: 0, lo: 0.1, hi: 3, def: 0.5, bound: 3, kind: 'float' }]);
  assert.ok(flo.some((m) => m.get(3) === 0.5), 'float : défaut brut présent');
  // deux knobs → cartésien capé
  const two = buildParamSweep([{ id: 0, cell: 0, lo: 2, hi: 50, def: 10, bound: 50, kind: 'int' }, { id: 1, cell: 1, lo: 2, hi: 50, def: 20, bound: 50, kind: 'int' }]);
  assert.ok(two.length <= 32 && two.length > 1);
});

// ── (b) checkModuleSafety : accepte le vrai, rejette les violations §2.5 ───────

function craft(build) { const m = new binaryen.Module(); build(m); if (!m.validate()) { m.dispose(); throw new Error('module de test invalide'); } const b = m.emitBinary(); m.dispose(); return b; }

test('safety — un vrai module de pack PASSE ; violations §2.5 REJETÉES (jamais un throw)', () => {
  const c = compileDagWasmPack(dagOf('plot rsi(close, input(14, 2..100))'));
  assert.ok(c.ok);
  assert.equal(checkModuleSafety(c.mod.bytes, { expectedPages: c.mod.meta.pages }).ok, true, 'vrai module OK');

  // mémoire GROWABLE (min ≠ max) → rejet
  const grow = craft((m) => { m.setMemory(1, 4, 'memory'); });
  const rg = checkModuleSafety(grow);
  assert.equal(rg.ok, false); assert.match(rg.error, /growable|min.*max/);

  // import INTERDIT (env.*) → rejet
  const imp = craft((m) => { m.setMemory(2, 2, 'memory'); m.addFunctionImport('x', 'env', 'y', binaryen.createType([]), binaryen.none); });
  const ri = checkModuleSafety(imp);
  assert.equal(ri.ok, false); assert.match(ri.error, /import interdit|env/);

  // export INTERDIT → rejet
  const exp = craft((m) => { m.setMemory(2, 2, 'memory'); m.addFunction('evil', binaryen.createType([]), binaryen.none, [], m.nop()); m.addFunctionExport('evil', 'evil'); });
  const re = checkModuleSafety(exp);
  assert.equal(re.ok, false); assert.match(re.error, /export/);

  // pages ≠ manifeste → rejet
  const rp = checkModuleSafety(c.mod.bytes, { expectedPages: c.mod.meta.pages + 1 });
  assert.equal(rp.ok, false); assert.match(rp.error, /manifeste|Q1/);

  // octets forgés (non-wasm, vides) → rejet propre, jamais un throw
  for (const junk of [new Uint8Array(0), new Uint8Array([1, 2, 3]), new Uint8Array(8)]) {
    let r; assert.doesNotThrow(() => { r = checkModuleSafety(junk); });
    assert.equal(r.ok, false);
  }
  assert.equal(checkModuleSafety('nope').ok, false);
});

test('safety — pass-1 HIGH : allowlist de sections (table/start/global/multi-mémoire REJETÉS)', () => {
  const real = compileDagWasmPack(dagOf('plot rsi(close, input(14, 2..100))'));
  assert.ok(real.ok);
  assert.equal(checkModuleSafety(real.mod.bytes, { expectedPages: real.mod.meta.pages }).ok, true, 'vrai module (sections 1,3,5,7,10) OK');
  // TABLE (id 4) — vecteur funcref-bomb
  const withTable = craft((m) => { m.setMemory(2, 2, 'memory'); m.addTable('t', 1, 1, binaryen.funcref); });
  const rt = checkModuleSafety(withTable); assert.equal(rt.ok, false); assert.match(rt.error, /section id 4|interdite/);
  // START (id 8) — CODE exécuté à l'instanciation
  const withStart = craft((m) => { m.setMemory(2, 2, 'memory'); m.addFunction('s', binaryen.createType([]), binaryen.none, [], m.nop()); m.setStart(m.getFunction('s')); });
  const rs = checkModuleSafety(withStart); assert.equal(rs.ok, false); assert.match(rs.error, /section id 8|interdite/);
  // GLOBAL (id 6)
  const withGlobal = craft((m) => { m.setMemory(2, 2, 'memory'); m.addGlobal('g', binaryen.i32, true, m.i32.const(0)); });
  assert.equal(checkModuleSafety(withGlobal).ok, false);
});

test('safety — pass-3 HIGH : Σ colOffsets bornée (readSinks alloc-par-élément) — méta forgée rejetée O(1)', () => {
  const c = compileDagWasmPack(dagOf('plot rsi(close, input(14, 2..100))'));
  assert.ok(c.ok);
  assert.equal(attachCompiledFlux(c.mod.bytes, c.mod.meta).ok, true, 'méta légitime attache');
  const off0 = c.mod.meta.sinks[0].colOffsets[0];
  const forged = { ...c.mod.meta, sinks: [{ ...c.mod.meta.sinks[0], colOffsets: new Array(5_000_000).fill(off0) }] };
  // temps CPU, pas horloge murale : sous contention (agents parallèles) le mur gonfle sans borne
  // alors que cpuUsage ne compte que les cycles réellement brûlés — hermétique sous charge
  const t = process.cpuUsage();
  const r = attachCompiledFlux(c.mod.bytes, forged);
  assert.equal(r.ok, false, '5M colOffsets rejeté'); assert.match(r.error, /colOffsets/);
  const u = process.cpuUsage(t);
  assert.ok((u.user + u.system) / 1000 < 500, 'rejet O(1) (pas d\'allocation par élément)');
});

test('safety — pass-5 : borne autonome capacity↔layout (sinks vides + capacity gonflée = rejet, pas de throw à run)', () => {
  const c = compileDagWasmPack(dagOf('plot rsi(close, input(14, 2..100))'));
  assert.ok(c.ok);
  const forged = { ...c.mod.meta, capacity: 1_000_000_000, sinks: [] };
  const a = attachCompiledFlux(c.mod.bytes, forged);
  assert.equal(a.ok, false, 'capacity hors layout rejetée AVANT run (sinon RangeError)');
  assert.match(a.error, /capacity.*hors layout/);
  assert.ok(attachCompiledFlux(c.mod.bytes, c.mod.meta).ok, 'méta légitime attache');
});

// ── (c) loadPackModule bout-en-bout : le chemin consommateur ≡ interp ─────────

test('pack — loadPackModule (chemin consommateur) sert ≡ interp sur le sweep, à l\'octet', () => {
  const dag = dagOf('plot ema(close, input(20, 2..200))\nplot rsi(close, input(14, 2..100))');
  const c = compileDagWasmPack(dag);
  assert.ok(c.ok);
  // le consommateur ne reçoit que octets + méta (sérialisables) : re-charge via le loader durci
  const loaded = loadPackModule(c.mod.bytes, c.mod.meta);
  assert.ok(loaded.ok, loaded.ok ? '' : loaded.error);
  const mod = loaded.mod;
  // corpus court, sweep de knobs
  const n = Math.min(mod.capacity, 900);
  const rnd = (() => { let a = 0x1010; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; })();
  const cols = ['time', 'open', 'high', 'low', 'close', 'volume'].reduce((o, k) => ((o[k] = new Float64Array(n)), o), {});
  let p = 100; for (let i = 0; i < n; i++) { cols.open[i] = p; p = Math.max(1, p + (rnd() - 0.5) * 8); cols.close[i] = p; cols.high[i] = Math.max(cols.open[i], p) + rnd(); cols.low[i] = Math.min(cols.open[i], p) - rnd(); cols.volume[i] = 1e3; cols.time[i] = i; if (i % 41 === 7) cols.close[i] = NaN; }
  const ids = mod.paramInputIds();
  for (const [ema, rsi] of [[20, 14], [2, 2], [200, 100], [50, 30]]) {
    const inputs = new Map([[ids[0], ema], [ids[1], rsi]]);
    mod.setParams(inputs);
    const got = mod.run(cols);
    assert.ok(got.ok);
    const oracle = runDag(dag, cols, inputs);
    assert.ok(oracle.ok);
    assertColsEqual(oracle, got, `consommateur ema=${ema} rsi=${rsi}`);
  }
});

// ── (d) T5b RETROFIT — le safety-gauntlet §2.5 MORD sur TOUTES ses branches fail-closed. L'audit
// avait relevé que detmath-mauvais-nom, export-requis-manquant, sections 0/9/11, 2-mémoires, sans-max,
// >8192, hors-bornes et LEB-overflow n'étaient PAS mordues (un mutant les affaiblissant survivait).
// Matrice {octets → regex de rejet} — octets BRUTS pour couvrir parseMemoryLimits (LEB128 fait-main)
// que binaryen n'émet pas (2-mémoires, sans-max, sections nues). Totalité : jamais un throw. ──
test('safety — MATRICE fail-closed : chaque violation §2.5 REJETÉE avec son message (jamais acceptée/throw)', () => {
  const H = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]; // \0asm + version 1
  const raw = (...s) => new Uint8Array([...H, ...s]);
  const CASES = [
    // imports/exports (binaryen) — les 2 opérandes de la garde d'import, et un export REQUIS absent
    ['detmath mauvais-nom (2ᵉ opérande OR)', craft((m) => { m.setMemory(2, 2, 'memory'); m.addFunctionImport('x', 'detmath', 'badfn', binaryen.createType([]), binaryen.none); }), /import interdit detmath\.badfn/],
    ['export requis MANQUANT (memory seul)', craft((m) => { m.setMemory(2, 2, 'memory'); }), /export run manquant/],
    // sections interdites (octets bruts : id ∉ {1,2,3,5,7,10})
    ['section custom (id 0)', raw(0, 2, 1, 65), /section id 0 interdite/],
    ['section element (id 9)', raw(9, 1, 0), /section id 9 interdite/],
    ['section data (id 11)', raw(11, 1, 0), /section id 11 interdite/],
    // frontières de parseMemoryLimits (LEB128 fait-main)
    ['mémoire SANS max (flags=0)', raw(5, 3, 1, 0, 2), /sans max|growable/],
    ['2 mémoires (count≠1)', raw(5, 4, 2, 1, 2, 2), /2 mémoires ≠ 1/],
    ['> 8192 pages (9000)', raw(5, 6, 1, 1, 0xa8, 0x46, 0xa8, 0x46), /9000 pages > plafond 8192/],
    ['section hors bornes (sz > reste)', raw(5, 50, 1, 1, 2, 2), /hors bornes/],
    ['LEB overflow (> 5 octets)', raw(5, 8, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00), /illisible/],
    ['magic invalide', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), /magic/],
    ['version ≠ 1', new Uint8Array([0, 0x61, 0x73, 0x6d, 2, 0, 0, 0]), /version/],
    ['section memory ABSENTE', raw(1, 1, 0), /memory absente/],
    // GARDE COMPILE (loader.ts:52-53, fix D1 — audit T2) : mémoire + sections TOUTES valides au
    // byte-parse (id 5 min=max=1, id 10 ∈ allowlist), mais le CONTENU de la section code est corrompu
    // (1 corps déclaré, 0 fourni) ⇒ passe parseMemoryLimits + min=max + SECTION_ALLOW, rejeté SEULEMENT
    // par `new WebAssembly.Module()`. Tous les autres cas de la matrice MEURENT à parseMemoryLimits
    // AVANT compile ; celui-ci est le SEUL qui exerce la garde compile (le dernier rempart vs un
    // contenu de section forgé). Tue le mutant T2 LD-compile-guard (catch neutralisé → survivait).
    ['CODE corrompu, mémoire+sections VALIDES (garde compile :52-53)', raw(5, 4, 1, 1, 1, 1, 10, 1, 1), /module invalide/],
    // LEB128 TRONQUÉ à CHAQUE site de lecture (fix D4 — audit T4). La matrice ne couvrait le
    // LEB qu'au site COUNT (via « LEB overflow »). Ici : troncature (0x80 final sans suite) aux 4
    // autres sites — taille de section, flags, min, max — chacun DOIT rendre « illisible », jamais
    // une valeur POUBELLE acceptée. Tue le mutant LD-leb-trunc (garde de troncature de u32 relâchée).
    ['LEB tronqué : taille de section', raw(5, 0x80), /taille de section illisible/],
    ['LEB tronqué : flags mémoire', raw(5, 2, 1, 0x80), /flags memory illisibles/],
    ['LEB tronqué : min mémoire', raw(5, 3, 1, 1, 0x80), /min memory illisible/],
    ['LEB tronqué : max mémoire', raw(5, 4, 1, 1, 1, 0x80), /max memory illisible/],
    // dépassement de section EXACTEMENT +1 (audit D4 : la garde `end > bytes.length` est off-by-one-
    // sensible ; le cas « hors bornes » existant est un dépassement GROSSIER, byte-identique sous un
    // mutant `+1`). Ici end = length+1 EXACT ⇒ /hors bornes/ sur l'original, autre message sous le
    // mutant off-by-one. Tue LD-section-bound.
    ['section dépassement EXACT +1', raw(5, 3, 1, 0x80), /hors bornes/],
  ];
  for (const [label, bytes, re] of CASES) {
    let r;
    assert.doesNotThrow(() => { r = checkModuleSafety(bytes); }, `${label} : checkModuleSafety ne doit JAMAIS throw (totalité §2.5)`);
    assert.equal(r.ok, false, `${label} : DOIT être rejeté (accepté = FAILLE §2.5)`);
    assert.match(r.error, re, `${label} : message de rejet attendu, vu « ${r.error} »`);
  }
});

test('safety — O1 (streak r2-A) : noms d\'IMPORT et d\'EXPORT forgés à BIDI présentés ÉCHAPPÉS dans les rejets (jamais bruts)', () => {
  // Les noms wasm sont de l'UTF-8 arbitraire : un module forgé peut importer/exporter des noms
  // à U+202E (RLO). Les gardes :70/:75 les interpolent — la CLASSE trojan-source du loader exige
  // qu'ils voyagent échappés. Sans CE test, un revert showForged→brut sur ces 2 sites passait
  // toute la suite pack (prouvé au streak O1.a r2-A par reversion) — le trou de garde-régression.
  const bidi = '‮'; // U+202E
  const imp = craft((m) => { m.setMemory(2, 2, 'memory'); m.addFunctionImport('x', 'det' + bidi + 'math', 'bad' + bidi + 'fn', binaryen.createType([]), binaryen.none); });
  const ri = checkModuleSafety(imp);
  assert.equal(ri.ok, false, 'import à module/nom bidi = rejeté (allowlist)');
  assert.match(ri.error, /det\\u202Emath\.bad\\u202Efn/, `module ET nom échappés, vu « ${ri.error} »`);
  assert.ok(!ri.error.includes(bidi), 'jamais le bidi BRUT dans le rejet d\'import');
  const exp = craft((m) => {
    m.setMemory(2, 2, 'memory');
    m.addFunction('f', binaryen.createType([]), binaryen.none, [], m.nop());
    m.addFunctionExport('f', 'ev' + bidi + 'il');
  });
  const re2 = checkModuleSafety(exp);
  assert.equal(re2.ok, false, 'export à nom bidi = rejeté (allowlist)');
  assert.match(re2.error, /export interdit ev\\u202Eil/, `nom d'export échappé, vu « ${re2.error} »`);
  assert.ok(!re2.error.includes(bidi), 'jamais le bidi BRUT dans le rejet d\'export');
});
