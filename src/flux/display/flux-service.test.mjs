// src/flux/display/flux-service.test.mjs — P2 étape 6 : le service de compilation navigateur.
//
// Transport de test = handleCompile DIRECT (compile + gate I7 RÉELLES, en-process — le
// worker n'ajoute que le postMessage, testé en E2E browser). IDB = fake-indexeddb.
// Les invariants prouvés : upgrade interp→wasm INVISIBLE (mêmes octets, I7), caches
// étagés (mem/IDB/inflight) avec témoins de COMPTAGE, échec de compile mémoïsé et
// dégradation propre, adaptateur REC ≡ batch à l'octet f32, checkpoint via scratch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { indexedDB as fakeIDB, IDBFactory } from 'fake-indexeddb';
import { createFluxService, workerTransport, compilePoolSize } from './flux-service.ts';
import { handleCompile } from './flux-compile-impl.ts';
import { compileFluxIndicator, registerFluxIndicator, sourceToDag } from './indicator.ts';
import { runDag } from '../lang/interp.ts';
import { attachCompiledFlux } from '../lang/wasm-run.ts';
import { runTask } from '../lang/mw-core.ts';
import { THRESHOLD_CU, N_MAX, toolchainCacheKey } from '../lang/limits.ts';

const directTransport = (counters = { calls: 0 }) => {
  const t = async (req) => {
    counters.calls++;
    return handleCompile({ ...req, reqId: 1 });
  };
  t.counters = counters;
  return t;
};

function hostCols(n, seed = 42) {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n);
  const close = new Float64Array(n), volume = new Float64Array(n);
  let p = 500;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(1, p + (rnd() - 0.5) * 4);
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 100 + rnd() * 300;
  }
  return { open, high, low, close, volume, timeAt: (i) => 1700000000 + i * 60, length: n };
}
const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

const SRC = 'k = input(14, 2..50)\nplot rsi(close, k)\nplot ema(close, 20)';

test('service — upgrade interp→wasm INVISIBLE : mêmes octets avant/après (I7), témoins de comptage', async () => {
  const t = directTransport();
  const svc = createFluxService({ transport: t, idb: null });
  const registry = {};
  const r = svc.register(registry, SRC, { id: 's1' });
  assert.ok(r.ok);
  assert.equal(r.types.length, 2);
  const def = registry[r.types[0]];
  const cols = hostCols(300, 7);
  cols.rev = 1;
  // AVANT la fin de compile : l'interpréteur sert (runner miss)
  const before = def.compute(cols, def.defaults);
  assert.ok(svc.stats().runnerMisses >= 1);
  await svc.whenIdle();
  assert.ok(svc.stats().compiles >= 1, 'compile par défaut lancée au register');
  // APRÈS : le wasm sert — et les octets sont IDENTIQUES (upgrade invisible par I7)
  cols.rev = 2; // invalide le memo de run (sinon le hit resservirait l'interp)
  const after = def.compute(cols, def.defaults);
  assert.ok(svc.stats().runnerServes >= 1, 'le module gaté sert');
  const nm = def.series[0].name;
  assert.deepEqual(bytes(after[nm]), bytes(before[nm]), 'wasm ≡ interpréteur à l\'octet');
  // les DEUX defs du script partagent l'artefact (même entry) : def 2 sert wasm direct
  const def2 = registry[r.types[1]];
  const out2 = def2.compute(cols, def2.defaults);
  const base2 = compileFluxIndicator(SRC, { id: 'oracle' });
  const oracleOut2 = base2.defs[1].def.compute(cols, def2.defaults);
  assert.deepEqual(bytes(out2[def2.series[0].name]), bytes(oracleOut2[base2.defs[1].def.series[0].name]));
  svc.dispose();
});

test('service — knob change : compile distincte par cfg, overrides transmis, échec MÉMOÏSÉ + dégradation propre', async () => {
  const t = directTransport();
  const svc = createFluxService({ transport: t, idb: null });
  const registry = {};
  const r = svc.register(registry, SRC, { id: 's2' });
  assert.ok(r.ok);
  const def = registry[r.types[0]];
  const cols = hostCols(200, 9);
  cols.rev = 1;
  await svc.whenIdle();
  const c0 = svc.stats().compiles;
  // knob 21 : nouveau slot → compile kickée au premier compute
  const kId = Object.keys(def.defaults)[0];
  def.compute(cols, { ...def.defaults, [kId]: 21 });
  await svc.whenIdle();
  assert.equal(svc.stats().compiles, c0 + 1, 'une compile par cfg NOUVELLE');
  cols.rev = 2;
  const out21 = def.compute(cols, { ...def.defaults, [kId]: 21 });
  const oracle = compileFluxIndicator(SRC, { id: 'o' });
  const want21 = oracle.defs[0].def.compute(cols, { ...def.defaults, [kId]: 21 });
  assert.deepEqual(bytes(out21[def.series[0].name]), bytes(want21[oracle.defs[0].def.series[0].name]), 'override knob ≡ interp');
  // knob INVALIDE à l'instanciation (20.5 = longueur fractionnaire) : compile échoue,
  // l'échec est mémoïsé, l'interpréteur CONTINUE de servir (colonnes na, jamais un throw)
  cols.rev = 3;
  const outBad = def.compute(cols, { ...def.defaults, [kId]: 20.5 });
  await svc.whenIdle();
  const f0 = svc.stats().failed;
  assert.ok(f0 >= 1, 'échec compté');
  cols.rev = 4;
  def.compute(cols, { ...def.defaults, [kId]: 20.5 });
  await svc.whenIdle();
  assert.equal(svc.stats().failed, f0, 'échec MÉMOÏSÉ : jamais re-tenté sur la même clé');
  assert.ok([...outBad[def.series[0].name]].every(Number.isNaN), 'dégradation propre : séries na');
  svc.dispose();
});

test('service — cache IDB étagé : une session FRAÎCHE réattache depuis le disque, 0 recompile', async () => {
  const idb = new IDBFactory(); // base isolée pour ce test
  const t1 = directTransport();
  const svc1 = createFluxService({ transport: t1, idb });
  const reg1 = {};
  svc1.register(reg1, SRC, { id: 's3' });
  await svc1.whenIdle();
  assert.equal(svc1.stats().compiles, 1);
  svc1.dispose();
  // « session » neuve : même IDB, transport neuf — l'artefact gaté revient du disque
  const t2 = directTransport();
  const svc2 = createFluxService({ transport: t2, idb });
  const reg2 = {};
  svc2.register(reg2, SRC, { id: 's3' });
  await svc2.whenIdle();
  assert.equal(t2.counters.calls, 0, '0 appel transport : l\'IDB a servi');
  assert.equal(svc2.stats().idbHits, 1);
  const def = reg2[Object.keys(reg2)[0]];
  const cols = hostCols(150, 5);
  cols.rev = 1;
  const out = def.compute(cols, def.defaults);
  assert.ok(svc2.stats().runnerServes >= 1, 'le module réattaché SERT');
  const oracle = compileFluxIndicator(SRC, { id: 'o' });
  const want = oracle.defs[0].def.compute(cols, def.defaults);
  assert.deepEqual(bytes(out[def.series[0].name]), bytes(want[oracle.defs[0].def.series[0].name]), 'IDB-réattaché ≡ interp à l\'octet');
  svc2.dispose();
});

test('service — adaptateur REC (def.live) : make null avant compile, puis advance ≡ batch f32 + checkpoint scratch', async () => {
  const t = directTransport();
  const svc = createFluxService({ transport: t, idb: null });
  const registry = {};
  const r = svc.register(registry, 'plot ema(close, 10)\nplot rsi(close, 7)', { id: 'live1' });
  assert.ok(r.ok);
  const def = registry[r.types[0]];
  assert.ok(def.live && def.live.kind === 'recursive', 'descripteur REC attaché');
  await svc.whenIdle();
  const sp = def.live.make(def.defaults);
  assert.ok(sp, 'make prêt après compile');
  // bundle-like engine-core : advance barre à barre, compare au BATCH f32 du def
  const n = 260;
  const cols = hostCols(n, 77);
  cols.rev = 1;
  const batch = def.compute(cols, def.defaults);
  const closeF32 = new Float32Array(n);
  for (let i = 0; i < n; i++) closeF32[i] = cols.close[i];
  const bundle = { cols: { open: cols.open, timeAt: cols.timeAt }, high: cols.high, low: cols.low, closeF32, volume: cols.volume };
  let st = sp.seed0();
  const gotEma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const ret = def.live.advance(sp, st, bundle, i);
    gotEma[i] = ret; // série UNIQUE du def 0 : le retour = state[names[0]]
  }
  // ⚠ le batch lit closeF32 élargi f64 (contrat host) — le live lit closeF32[i] : MÊMES valeurs
  const colsF32 = { ...cols, close: closeF32 };
  colsF32.rev = 9;
  const batchF32 = def.compute(colsF32, def.defaults);
  assert.deepEqual(bytes(gotEma), bytes(batchF32[def.series[0].name]), 'REC advance ≡ batch à l\'octet f32');
  // checkpoint : snapshot à 150 dans un scratch offsetté, restore, re-advance ⇒ mêmes octets
  st = sp.seed0();
  const scratch = new Float64Array(sp.stateWidth + 16);
  for (let i = 0; i < 150; i++) def.live.advance(sp, st, bundle, i);
  sp.snapshot(st, scratch, 16);
  for (let i = 150; i < n; i++) def.live.advance(sp, st, bundle, i);
  const st2 = sp.restore(scratch, 16);
  const resumed = new Float32Array(n);
  for (let i = 150; i < n; i++) resumed[i] = def.live.advance(sp, st2, bundle, i);
  for (let i = 150; i < n; i++) assert.equal(resumed[i], gotEma[i], `reprise checkpoint barre ${i}`);
  // désync (i ≠ bars) = na, jamais un throw
  const stD = sp.seed0();
  assert.ok(Number.isNaN(def.live.advance(sp, stD, bundle, 5)));
  svc.dispose();
});

test('service — make(cfg) inconnu = null (fallback batch par instance)', async () => {
  const idb = new IDBFactory();
  const t = directTransport();
  const svc = createFluxService({ transport: t, idb });
  const registry = {};
  const r = svc.register(registry, 'plot sma(close, input(9, 2..30))', { id: 'live2' });
  assert.ok(r.ok);
  const def = registry[r.types[0]];
  await svc.whenIdle();
  const kId = Object.keys(def.defaults)[0];
  const spNull = def.live.make({ [kId]: 27 }); // cfg jamais compilée
  assert.equal(spNull, null, 'cfg inconnue : null → engine-core retombe en batch');
  await svc.whenIdle(); // le make a kické la compile
  const sp = def.live.make({ [kId]: 27 });
  assert.ok(sp, 'prête au second make');
  svc.dispose();
});

test('service — verrou L2 : la clé IDB STOCKÉE ≡ toolchainCacheKey canonique (toolchain entière dedans)', async () => {
  const idb = new IDBFactory();
  const src = 'plot sma(close, input(9, 2..30))';
  const svc = createFluxService({ transport: directTransport(), idb });
  const registry = {};
  const r = svc.register(registry, src, { id: 'l2key' });
  assert.ok(r.ok);
  await svc.whenIdle(); // compile par défaut kickée au register → écrite en IDB post-gate
  // clé ATTENDUE, reconstruite des mêmes primitives que le service : programme =
  // sha256(source)·inputs-défauts triés, mode const (worker), bucket 2048 (bucketOf(1)),
  // nMax navigateur. Si le câblage perd UNE composante (le trou historique : DETMATH_ID
  // absent de l'ex-FLUX_ABI), l'égalité casse.
  const def = registry[r.types[0]];
  const inputsKey = Object.entries(def.defaults)
    .map(([k, v]) => [Number(k.slice(1)), v])
    .sort((a, b) => a[0] - b[0])
    .map(([id, v]) => `${id}:${v}`)
    .join('|');
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src));
  const srcSha = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const want = await toolchainCacheKey({ programId: `${srcSha}|${inputsKey}`, mode: 'const', capacity: 2048, nMax: N_MAX });
  const keys = await new Promise((resolve) => {
    const req = idb.open('flux-wasm', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('modules');
    req.onsuccess = () => {
      const q = req.result.transaction('modules', 'readonly').objectStore('modules').getAllKeys();
      q.onsuccess = () => resolve(q.result);
    };
  });
  assert.deepEqual(keys, [want], 'la clé stockée doit être exactement la clé canonique L2');
  svc.dispose();
});

test('service — verrou L2 (SET) : la clé IDB du module de set ≡ toolchainCacheKey canonique', async () => {
  // le site SET (acquireSet) est l'AUTRE construction de clé — sans cette assertion, une
  // régression qui y perdrait une composante (la classe ex-FLUX_ABI : DETMATH_ID absent)
  // passerait : le round-trip cross-session est auto-cohérent (write et read partagent le
  // même code, fût-il faux). Finding MED de la revue adverse pass-A.
  const idb = new IDBFactory();
  const svc = createFluxService({ transport: directTransport(), idb });
  const members = [{ source: 'plot sma(close, 8)' }, { source: 'plot ema(close, 5)' }];
  const h = svc.acquireSet(members);
  assert.equal(await h.whenReady(), true);
  await svc.whenIdle(); // l'écriture IDB du record de set est asynchrone
  // clé ATTENDUE, reconstruite des mêmes primitives : base = 'set|' + (sha(source)+'|'+inputsKey)
  // TRIÉS (ordre canonique, inputs vides ici), bucket 2048, mode const, nMax navigateur
  const shaOf = async (s) => {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  };
  const tags = (await Promise.all(members.map((m) => shaOf(m.source)))).map((h2) => `${h2}|`).sort();
  const want = await toolchainCacheKey({ programId: 'set|' + tags.join('+'), mode: 'const', capacity: 2048, nMax: N_MAX });
  const keys = await new Promise((resolve) => {
    const req = idb.open('flux-wasm', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('modules');
    req.onsuccess = () => {
      const q = req.result.transaction('modules', 'readonly').objectStore('modules').getAllKeys();
      q.onsuccess = () => resolve(q.result);
    };
  });
  assert.deepEqual(keys, [want], 'la clé de SET stockée doit être exactement la clé canonique L2');
  svc.dispose();
});

test('service — pass-1 : handleCompile null/forgé = rejet propre (jamais un throw) + garde source non-string', () => {
  for (const forged of [null, undefined, 42, false, {}, { source: 42, inputs: [] }, { source: 'x', inputs: 'nope' }]) {
    let r;
    assert.doesNotThrow(() => { r = handleCompile(forged); }, `handleCompile(${JSON.stringify(forged)}) : throw`);
    assert.equal(r.ok, false);
    assert.equal(typeof r.reqId, 'number');
  }
  // le round-trip valide passe toujours
  const ok = handleCompile({ reqId: 7, source: 'plot ema(close, 5)', inputs: [], capacity: 128 });
  assert.equal(ok.ok, true);
  assert.equal(ok.reqId, 7);
});

test('service — pass-1 : panne de transport TRANSITOIRE re-kickable (jamais mémoïsée comme un rejet de gate)', async () => {
  let fail = true;
  const flaky = async (req) => {
    if (fail) return { reqId: 1, ok: false, error: 'worker de compilation indisponible', transient: true };
    return handleCompile({ ...req, reqId: 1 });
  };
  const svc = createFluxService({ transport: flaky, idb: null });
  const registry = {};
  const r = svc.register(registry, SRC, { id: 'flaky' });
  assert.ok(r.ok);
  await svc.whenIdle();
  assert.equal(svc.stats().failed, 0, 'panne transitoire NON comptée comme échec');
  // le worker « revient » : un nouveau compute re-kicke la MÊME cfg (slot retiré, pas mémoïsé)
  fail = false;
  const def = registry[r.types[0]];
  const cols = hostCols(200, 3);
  cols.rev = 1;
  def.compute(cols, def.defaults); // readySlot → re-kick
  await svc.whenIdle();
  cols.rev = 2;
  def.compute(cols, def.defaults);
  assert.ok(svc.stats().runnerServes >= 1, 'après retour du worker, le module gaté SERT (re-kick réussi)');
  // contraste : un rejet de GATE (déterministe) reste mémoïsé
  const kId = Object.keys(def.defaults)[0];
  cols.rev = 3;
  def.compute(cols, { [kId]: 20.5 }); // longueur fractionnaire → gate rejette
  await svc.whenIdle();
  const f = svc.stats().failed;
  assert.ok(f >= 1, 'rejet de gate compté');
  cols.rev = 4;
  def.compute(cols, { [kId]: 20.5 });
  await svc.whenIdle();
  assert.equal(svc.stats().failed, f, 'rejet de gate MÉMOÏSÉ (jamais re-tenté)');
  svc.dispose();
});

test('service — pass-2 : un transport qui JETTE = transitoire (re-kickable), jamais un rejet non-géré ni whenIdle qui jette', async () => {
  // capture des rejets non-gérés pendant le test
  const rejections = [];
  const onRej = (e) => rejections.push(e);
  process.on('unhandledRejection', onRej);
  try {
    let throwing = true;
    let created = 0;
    const throwyTransport = async (req) => {
      if (throwing) { created++; throw new Error('worker-src bloqué par CSP (SecurityError simulée)'); } // new Worker jette SYNCHRONEMENT
      return handleCompile({ ...req, reqId: 1 });
    };
    const svc = createFluxService({ transport: throwyTransport, idb: null });
    const registry = {};
    const r = svc.register(registry, SRC, { id: 'throwy' });
    assert.ok(r.ok);
    // whenIdle NE DOIT PAS jeter malgré le transport qui throw
    await assert.doesNotReject(() => svc.whenIdle(), 'whenIdle ne jette jamais sur un transport qui throw');
    assert.equal(svc.stats().failed, 0, 'un throw transitoire n\'est PAS un échec de gate');
    // l'interpréteur sert des octets identiques pendant la panne (I7)
    const def = registry[r.types[0]];
    const cols = hostCols(200, 4);
    cols.rev = 1;
    const viaInterp = def.compute(cols, def.defaults);
    const oracle = compileFluxIndicator(SRC, { id: 'o' });
    assert.deepEqual(bytes(viaInterp[def.series[0].name]), bytes(oracle.defs[0].def.compute(cols, def.defaults)[oracle.defs[0].def.series[0].name]), 'interp sert pendant la panne');
    // le worker « revient » : re-kick RÉUSSI (le slot a été retiré, pas mémoïsé failed)
    throwing = false;
    cols.rev = 2;
    def.compute(cols, def.defaults);
    await svc.whenIdle();
    cols.rev = 3;
    def.compute(cols, def.defaults);
    assert.ok(svc.stats().runnerServes >= 1, 'après retour, le module gaté SERT (re-kick réussi)');
    svc.dispose();
    // laisse les microtasks se vider avant de compter les rejets
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rejections.length, 0, `${rejections.length} rejet(s) non-géré(s) — le throw doit être capturé`);
  } finally {
    process.off('unhandledRejection', onRej);
  }
});

test('service — pass-3 : un transport qui RÉSOUT null/undefined (viole son type) = transitoire, jamais un rejet non-géré', async () => {
  const rejections = [];
  const onRej = (e) => rejections.push(e);
  process.on('unhandledRejection', onRej);
  try {
    for (const bad of [null, undefined]) {
      let malformed = true;
      const transport = async (req) => {
        if (malformed) return bad; // VIOLE Promise<FluxCompileResponse>
        return handleCompile({ ...req, reqId: 1 });
      };
      const svc = createFluxService({ transport, idb: null });
      const registry = {};
      const r = svc.register(registry, SRC, { id: 'malf-' + String(bad) });
      assert.ok(r.ok);
      await assert.doesNotReject(() => svc.whenIdle(), `whenIdle ne jette pas sur résolution ${bad}`);
      assert.equal(svc.stats().failed, 0, 'résolution malformée n\'est PAS un échec de gate');
      // re-kickable au « retour » (résolution correcte)
      malformed = false;
      const def = registry[r.types[0]];
      const cols = hostCols(150, 6); cols.rev = 1;
      def.compute(cols, def.defaults);
      await svc.whenIdle();
      cols.rev = 2;
      def.compute(cols, def.defaults);
      assert.ok(svc.stats().runnerServes >= 1, `re-kick réussi après résolution ${bad}`);
      svc.dispose();
    }
    // les formes malformées NON-null (déjà couvertes) restent des échecs propres, pas des throws
    for (const bad of [42, 'x', {}, { ok: false, error: 'boom' }]) {
      const svc = createFluxService({ transport: async () => bad, idb: null });
      const r = svc.register({}, SRC, { id: 'nn' });
      assert.ok(r.ok);
      await assert.doesNotReject(() => svc.whenIdle());
      svc.dispose();
    }
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rejections.length, 0, `${rejections.length} rejet(s) non-géré(s)`);
  } finally {
    process.off('unhandledRejection', onRej);
  }
});

test('service — pass-4 : {ok:true, bytes non-coercible} = transitoire (4e frère : new Uint8Array jetait hors garde)', async () => {
  const rejections = [];
  const onRej = (e) => rejections.push(e);
  process.on('unhandledRejection', onRej);
  try {
    // bigint et symbol = les SEULS types que new Uint8Array(x) ne coerce pas → throw
    for (const badBytes of [2n, Symbol('x')]) {
      let malformed = true;
      const transport = async (req) => {
        if (malformed) return { reqId: 1, ok: true, bytes: badBytes, meta: {}, gate: {} }; // viole bytes:ArrayBuffer
        return handleCompile({ ...req, reqId: 1 });
      };
      const svc = createFluxService({ transport, idb: null });
      const registry = {};
      const r = svc.register(registry, SRC, { id: 'gb-' + String(badBytes.toString?.() ?? 'sym') });
      assert.ok(r.ok);
      await assert.doesNotReject(() => svc.whenIdle(), 'whenIdle ne jette pas sur bytes garbage');
      assert.equal(svc.stats().failed, 0, 'bytes garbage = transitoire, pas un échec de gate');
      // re-kickable au retour
      malformed = false;
      const def = registry[r.types[0]];
      const cols = hostCols(150, 8); cols.rev = 1;
      def.compute(cols, def.defaults);
      await svc.whenIdle();
      cols.rev = 2;
      def.compute(cols, def.defaults);
      assert.ok(svc.stats().runnerServes >= 1, 're-kick réussi après bytes garbage');
      svc.dispose();
    }
    // un enregistrement IDB ALTÉRÉ (bytes non-coercible) = miss propre → fall-through compile
    const idb = new IDBFactory();
    const db = await new Promise((res) => { const rq = idb.open('flux-wasm', 1); rq.onupgradeneeded = () => rq.result.createObjectStore('modules'); rq.onsuccess = () => res(rq.result); });
    await new Promise((res) => { const tx = db.transaction('modules', 'readwrite').objectStore('modules').put({ bytes: 2n, meta: {}, gate: {} }, 'junk'); tx.onsuccess = () => res(); });
    const svc = createFluxService({ transport: directTransport(), idb });
    const r = svc.register({}, SRC, { id: 'idbjunk' });
    assert.ok(r.ok);
    await assert.doesNotReject(() => svc.whenIdle(), 'un enregistrement IDB altéré = miss propre, pas un throw');
    svc.dispose();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rejections.length, 0, `${rejections.length} rejet(s) non-géré(s)`);
  } finally {
    process.off('unhandledRejection', onRej);
  }
});

test('service — pass-5 : source non-string (Symbol / toString qui jette) = ErrParse propre, 0 rejet non-géré (entry.hash court-circuité)', async () => {
  const rejections = [];
  const onRej = (e) => rejections.push(e);
  process.on('unhandledRejection', onRej);
  try {
    const svc = createFluxService({ transport: directTransport(), idb: null });
    const evil = { [Symbol.toPrimitive]() { throw new Error('evil toPrimitive'); } };
    for (const bad of [Symbol('s'), evil, 42, {}, null, undefined]) {
      const r = svc.register({}, bad, { id: 'ns' });
      assert.equal(r.ok, false, `register(${String(bad?.toString?.() ?? bad)}) = {ok:false}`);
      assert.equal(r.diagnostics[0].code, 'ErrParse');
    }
    // une source VALIDE fonctionne toujours après (pas d'état corrompu)
    const ok = svc.register({}, 'plot ema(close, 5)', { id: 'good' });
    assert.ok(ok.ok);
    await svc.whenIdle();
    svc.dispose();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rejections.length, 0, `${rejections.length} rejet(s) non-géré(s) — le hash d'une source non-string ne doit jamais fuir`);
  } finally {
    process.off('unhandledRejection', onRej);
  }
});

test('service — étape-8 : worker MUET (impl qui ne répond jamais) = timeout TRANSITOIRE, pas de hang ; interp sert', async () => {
  const orig = globalThis.Worker;
  // Worker mock : accepte onmessage/onerror mais ne poste JAMAIS de réponse (simule un
  // dynamic-import d'impl qui échoue à charger côté worker sans jamais répondre)
  class MuteWorker { constructor() { this.onmessage = null; this.onerror = null; } postMessage() {} terminate() {} }
  globalThis.Worker = MuteWorker;
  try {
    const svc = createFluxService({ idb: null, workerReqTimeoutMs: 60, workerUrl: new URL('file:///noop.js') });
    const registry = {};
    const r = svc.register(registry, SRC, { id: 'mute' });
    assert.ok(r.ok);
    // whenIdle NE DOIT PAS hang : le timeout par-requête (60 ms) résout transitoire
    await assert.doesNotReject(
      () => Promise.race([svc.whenIdle(), new Promise((_res, rej) => setTimeout(() => rej(new Error('HANG: whenIdle jamais résolu (pas de timeout)')), 3000))]),
      'whenIdle doit résoudre via le timeout, jamais hang',
    );
    assert.equal(svc.stats().failed, 0, 'timeout = transitoire (re-kickable), PAS un échec de gate');
    // l'interpréteur sert des octets identiques pendant ce temps
    const def = registry[r.types[0]];
    const cols = hostCols(150, 3); cols.rev = 1;
    const viaInterp = def.compute(cols, def.defaults);
    const oracle = compileFluxIndicator(SRC, { id: 'o' });
    assert.deepEqual(bytes(viaInterp[def.series[0].name]), bytes(oracle.defs[0].def.compute(cols, def.defaults)[oracle.defs[0].def.series[0].name]), 'interp sert pendant le worker muet');
    svc.dispose();
  } finally { globalThis.Worker = orig; }
});

test('service M1 — optDiag ABSENT sur le chemin worker nominal (contrat « loud in CI », programme à motif compris)', () => {
  // design optimiseur §2 : tout fallback = FAIL en suite. Le worker propage désormais
  // optDiag (FluxCompileResponse) — sur la toolchain nominale il doit être ABSENT, y
  // compris pour un programme que T1 réécrit réellement (close*1 → mul-one).
  for (const source of ['plot ema(close, 20)', 'plot close * 1\nplot sma(close, 14)']) {
    const res = handleCompile({ reqId: 7, source, inputs: [], capacity: 256 });
    assert.ok(res.ok, res.ok ? '' : res.error);
    assert.equal(res.optDiag, undefined, `optimiseur nominal — aucun fallback (${source.split('\n')[0]})`);
  }
});

// ── M2b-2 : acquireSet — le SET co-actif servi par UN module démuxé ──────────

function mkSetData(n, seed) {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const close = new Float64Array(n), open = new Float64Array(n);
  const high = new Float64Array(n), low = new Float64Array(n);
  const volume = new Float64Array(n), time = new Float64Array(n);
  let p = 480;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.02));
    open[i] = o; close[i] = p;
    high[i] = Math.max(o, p) + rnd(); low[i] = Math.min(o, p) - rnd();
    volume[i] = 100 + rnd() * 900; time[i] = 1700000000 + i * 60;
  }
  return { time, open, high, low, close, volume };
}

test('service M2b-2 — acquireSet : UN module pour le set, tranches ≡ interp solo, état PARTAGÉ', async () => {
  const svc = createFluxService({ transport: directTransport(), idb: null });
  const A = 'plot sma(close, 20)';
  const B = 'plot sum(close, 20)\nplot ema(close, 9)';
  const h = svc.acquireSet([{ source: A }, { source: B }]);
  assert.equal(await h.whenReady(), true);
  assert.equal(h.stateWidth(), 1 + 23 + 3 + 6 + 1, 'UN ring partagé sma|sum (23) + ema (3) + header + scratch É0 + barrière R6');
  const data = mkSetData(300, 0xe1);
  const dagA = sourceToDag(A).dag, dagB = sourceToDag(B).dag;
  const tick7 = { rev: 7, cols: {} };
  for (const [i, dag, src] of [[0, dagA, A], [1, dagB, B]]) {
    const runner = h.runnerFor(i);
    const ds = runner(dag, data, new Map(), 'k', tick7);
    assert.ok(ds, `${src} : tranche servie`);
    const solo = runDag(dag, data);
    assert.ok(solo.ok);
    assert.equal(ds.length, solo.sinks.length, `${src} : compte de sinks`);
    for (let sk = 0; sk < solo.sinks.length; sk++) {
      for (let c = 0; c < solo.sinks[sk].columns.length; c++) {
        const oracle = solo.sinks[sk].columns[c];
        const got = ds[sk].columns[c];
        for (let k = 0; k < oracle.length; k++) {
          const o32 = Math.fround(oracle[k]);
          const g = got[k];
          if (!(Object.is(g, o32) || (Number.isNaN(g) && Number.isNaN(o32)))) {
            assert.fail(`${src} sink ${sk} col ${c} barre ${k} : ${g} ≠ ${o32}`);
          }
        }
      }
    }
  }
  svc.dispose();
});

test('service — revue S1 passe-3 : whenIdle() couvre la compile différée du set (symétrie avec register)', async () => {
  const svc = createFluxService({ transport: directTransport(), idb: null });
  // register track sa compile SYNCHRONEMENT ; acquireSet la diffère derrière keyP (sha256 async).
  // whenIdle — le barrier « attends toutes les compiles » — DOIT couvrir les deux, sans whenReady.
  const h = svc.acquireSet([{ source: 'plot sma(close, 20)' }, { source: 'plot ema(close, 9)' }]);
  await svc.whenIdle();
  // sans le fix : whenIdle retourne avant la résolution de keyP (inflight vide) → resolved null → stateWidth null.
  assert.notEqual(h.stateWidth(), null, 'le set est compilé après le seul whenIdle (pas de whenReady préalable)');
  const data = mkSetData(64, 0xf3);
  const ds = h.runnerFor(0)(sourceToDag('plot sma(close, 20)').dag, data, new Map(), 'k', { rev: 1, cols: {} });
  assert.ok(ds, 'la tranche 0 est immédiatement servable (module prêt après whenIdle)');
  svc.dispose();
});

test('service M2b-2 — run MUTUALISÉ : N membres au même (rev, n) = 1 seul run du module', async () => {
  const svc = createFluxService({ transport: directTransport(), idb: null });
  const h = svc.acquireSet([{ source: 'plot ema(close, 12)' }, { source: 'plot rsi(close, 14)' }, { source: 'plot wma(close, 9)' }]);
  assert.equal(await h.whenReady(), true);
  const data = mkSetData(256, 0xe2);
  const d0 = sourceToDag('plot ema(close, 12)').dag;
  const before = svc.stats().setRuns;
  const cols = {};
  const t42 = { rev: 42, cols };
  for (let i = 0; i < 3; i++) assert.ok(h.runnerFor(i)(d0, data, new Map(), 'k', t42), `membre ${i}`);
  assert.equal(svc.stats().setRuns, before + 1, 'UN run pour trois tranches au même tick');
  // rev suivant (même bundle) : un nouveau run (les données ont muté côté host)
  h.runnerFor(0)(d0, data, new Map(), 'k', { rev: 43, cols });
  assert.equal(svc.stats().setRuns, before + 2);
  // sans tick : pas de partage (re-run correct)
  h.runnerFor(1)(d0, data, new Map(), 'k', undefined);
  assert.equal(svc.stats().setRuns, before + 3);
  svc.dispose();
});

test('service M2b-2 — clé CANONIQUE : le même ensemble dans un autre ordre réutilise le module', async () => {
  const svc = createFluxService({ transport: directTransport(), idb: null });
  const A = { source: 'plot sma(close, 16)' };
  const B = { source: 'plot highest(high, 5)' };
  const h1 = svc.acquireSet([A, B]);
  assert.equal(await h1.whenReady(), true);
  const compiles = svc.stats().compiles;
  const h2 = svc.acquireSet([B, A]); // ordre inversé — même clé canonique
  assert.equal(await h2.whenReady(), true);
  assert.equal(svc.stats().compiles, compiles, 'aucune recompile (mem hit du set canonique)');
  // et chaque handle sert SES indices d'acquisition : h2 membre 0 = B (highest)
  const data = mkSetData(200, 0xe3);
  const dagB = sourceToDag(B.source).dag;
  const ds = h2.runnerFor(0)(dagB, data, new Map(), 'k', { rev: 1, cols: {} });
  assert.ok(ds);
  const solo = runDag(dagB, data);
  assert.equal(ds.length, solo.sinks.length);
  assert.ok(Math.abs(ds[0].columns[0][199] - Math.fround(solo.sinks[0].columns[0][199])) === 0, 'h2[0] sert bien highest');
  svc.dispose();
});

test('service M2b-2 — garde de RÉGLAGES : un pull à cfg ≠ déclaré retombe (null, fallback solo)', async () => {
  const svc = createFluxService({ transport: directTransport(), idb: null });
  const src = 'k = input(14, 2..50)\nplot ema(close, k)';
  const dag = sourceToDag(src).dag;
  const knobId = dag.nodes.find((n) => n.o.op === 'input').id;
  const h = svc.acquireSet([{ source: src, inputs: new Map([[knobId, 20]]) }]);
  assert.equal(await h.whenReady(), true);
  const data = mkSetData(180, 0xe4);
  assert.ok(h.runnerFor(0)(dag, data, new Map([[knobId, 20]]), 'k', { rev: 1, cols: {} }), 'cfg déclaré : servi');
  assert.equal(h.runnerFor(0)(dag, data, new Map([[knobId, 33]]), 'k', { rev: 2, cols: {} }), null, 'cfg divergent : null (solo sert)');
  svc.dispose();
});

test('service M2b-2 — membre invalide / set vide / trop de membres : dégradation propre', async () => {
  const svc = createFluxService({ transport: directTransport(), idb: null });
  const bad = svc.acquireSet([{ source: 'plot close +' }]); // parse error
  assert.equal(await bad.whenReady(), false, 'refus déterministe mémoïsé');
  const empty = svc.acquireSet([]);
  assert.equal(await empty.whenReady(), false);
  assert.equal(empty.runnerFor(0)(null, mkSetData(10, 1), new Map(), 'k', { rev: 1, cols: {} }), null);
  const many = svc.acquireSet(new Array(17).fill({ source: 'plot close' }));
  assert.equal(await many.whenReady(), false, '> N_ACTIVE_MAX');
  // revue S1 passe-4 : un `inputs` présent non-itérable-en-paires (appelant JS type-violant) DÉGRADE
  // en handle no-op — jamais un throw synchrone (new Map(m.inputs) jetterait, même en prod neutralisée).
  for (const badInputs of [5, true, { k1: 2 }, 'ab', [1, 2, 3]]) {
    let h;
    assert.doesNotThrow(() => { h = svc.acquireSet([{ source: 'plot close', inputs: badInputs }]); }, `inputs ${JSON.stringify(badInputs)} : acquireSet ne jette pas`);
    assert.equal(await h.whenReady(), false, `inputs ${JSON.stringify(badInputs)} : handle no-op`);
  }
  // contrôle : un inputs VALIDE (Map itérable de paires) reste accepté
  const okInputs = svc.acquireSet([{ source: 'plot ema(close, 20)', inputs: new Map([[0, 20]]) }]);
  assert.equal(await okInputs.whenReady(), true, 'inputs Map valide : accepté');
  svc.dispose();
});

test('service M2b-2 — optDiag ABSENT sur un set nominal À MOTIFS (contrat loud-in-CI du set)', async () => {
  let sawOptDiag = false;
  const t = directTransport();
  const spy = async (req) => {
    const res = await t(req);
    if (res.ok && res.optDiag !== undefined) sawOptDiag = true;
    return res;
  };
  const svc = createFluxService({ transport: spy, idb: null });
  const h = svc.acquireSet([{ source: 'plot sma(close, 20) * 1' }, { source: 'plot sum(close, 20)' }]);
  assert.equal(await h.whenReady(), true);
  assert.equal(sawOptDiag, false, 'toolchain nominale : aucun fallback sur le chemin set');
  svc.dispose();
});

test('service M2b-2 — finding pass-1 MED : rev RÉUTILISÉ sur des données NEUVES ⇒ jamais de stale (identité de close dans la clé)', async () => {
  // switch d'actif : engine-core crée un bundle NEUF dont rev repart à 1 — un handle de
  // set survivant voyait (rev=1, n identique) et servait les colonnes de l'ANCIEN actif.
  // La clé porte désormais l'identité de data.close : re-run + colonnes justes.
  const svc = createFluxService({ transport: directTransport(), idb: null });
  const src = 'plot ema(close, 10)';
  const dag = sourceToDag(src).dag;
  const h = svc.acquireSet([{ source: src }]);
  assert.equal(await h.whenReady(), true);
  const asset1 = mkSetData(200, 0xf1);
  const asset2 = mkSetData(200, 0xf2); // MÊME n, données différentes (autre actif)
  const runner = h.runnerFor(0);
  const bundle1 = {}, bundle2 = {}; // deux BUNDLES host distincts (switch d'actif)
  const ds1 = runner(dag, asset1, new Map(), 'k', { rev: 1, cols: bundle1 }); // rev=1 sur l'actif 1
  assert.ok(ds1);
  const before = svc.stats().setRuns;
  const ds2 = runner(dag, asset2, new Map(), 'k', { rev: 1, cols: bundle2 }); // rev=1 RÉUTILISÉ, bundle NEUF
  assert.ok(ds2);
  assert.equal(svc.stats().setRuns, before + 1, 'bundle neuf ⇒ re-run (pas de hit stale)');
  const solo2 = runDag(dag, asset2);
  assert.ok(solo2.ok);
  const last = 199;
  assert.ok(Object.is(ds2[0].columns[0][last], Math.fround(solo2.sinks[0].columns[0][last])), 'colonnes de l’actif 2, pas du 1');
  // et le partage au MÊME (bundle, rev, n) tient toujours
  const b2 = svc.stats().setRuns;
  runner(dag, asset2, new Map(), 'k', { rev: 1, cols: bundle2 });
  assert.equal(svc.stats().setRuns, b2, 'même bundle+rev+n ⇒ hit (mutualisation intacte)');
  svc.dispose();
});

test('service M2b-2 — finding pass-1 LOW : record IDB à tranches PERMUTÉES ⇒ miss propre + recompile', async () => {
  // un record de set corrompu (tranches permutées, chacune dans les bornes) servirait les
  // colonnes du MAUVAIS membre — la validation exige désormais l'invariante du merge :
  // contiguës depuis 0, couverture exacte.
  const idb = new IDBFactory();
  const t1 = directTransport();
  const svc1 = createFluxService({ transport: t1, idb });
  const members = [{ source: 'plot sma(close, 8)' }, { source: 'plot highest(high, 4)\nplot lowest(low, 4)' }];
  const h1 = svc1.acquireSet(members);
  assert.equal(await h1.whenReady(), true);
  await svc1.whenIdle(); // l'écriture IDB du record sain est asynchrone
  svc1.dispose();
  // corrompre le record IN PLACE : permuter les tranches (bornes toujours valides)
  const db = await new Promise((res) => { const r = idb.open('flux-wasm', 1); r.onsuccess = () => res(r.result); });
  const keys = await new Promise((res) => { const tx = db.transaction('modules', 'readonly').objectStore('modules').getAllKeys(); tx.onsuccess = () => res(tx.result); });
  // clé canonique L2 (sha opaque) : le SEUL record de ce scénario est le module de set
  assert.equal(keys.length, 1, 'record de set écrit');
  const setKey = keys[0];
  const rec = await new Promise((res) => { const tx = db.transaction('modules', 'readonly').objectStore('modules').get(setKey); tx.onsuccess = () => res(tx.result); });
  assert.equal(rec.slices.length, 2);
  const forged = { ...rec, slices: [rec.slices[1], rec.slices[0]] }; // PERMUTÉES
  await new Promise((res) => { const tx = db.transaction('modules', 'readwrite').objectStore('modules').put(forged, setKey); tx.onsuccess = () => res(undefined); });
  db.close();
  // service NEUF sur le même IDB : le record corrompu doit être ÉCARTÉ (recompile, pas de démux faux)
  const t2 = directTransport();
  const svc2 = createFluxService({ transport: t2, idb });
  const h2 = svc2.acquireSet(members);
  assert.equal(await h2.whenReady(), true);
  assert.equal(svc2.stats().compiles, 1, 'tranches permutées ⇒ miss propre ⇒ recompile');
  assert.equal(svc2.stats().idbHits, 0);
  const data = mkSetData(160, 0xf3);
  const dag0 = sourceToDag(members[0].source).dag;
  const ds = h2.runnerFor(0)(dag0, data, new Map(), 'k', { rev: 1, cols: {} });
  assert.ok(ds);
  assert.equal(ds.length, 1, 'membre 0 = SA tranche (1 sink), pas celle du membre 1');
  svc2.dispose();
});

test('service M2b-2 — finding pass-2 MED : mutualisation via le CHEMIN HOST RÉEL (compute, cols f32)', async () => {
  // Le contrat host : cols.close est un Float32Array ⇒ runFor fabrique une COPIE f64
  // FRAÎCHE par membre — une clé sur data.close ne matchait JAMAIS (4 membres = 4 runs,
  // pire que solo). La clé = l'OBJET cols (via tick) : N defs pilotés par compute() au
  // même (cols, rev) ⇒ UN SEUL run du module de set.
  const svc = createFluxService({ transport: directTransport(), idb: null });
  const sources = ['plot ema(close, 12)', 'plot rsi(close, 14)', 'plot wma(close, 9)'];
  const h = svc.acquireSet(sources.map((source) => ({ source })));
  assert.equal(await h.whenReady(), true);
  // enregistre chaque membre comme def chart avec le runner du SET (le câblage host cible)
  const registry = {};
  for (let i = 0; i < sources.length; i++) {
    const r = registerFluxIndicator(registry, sources[i], { id: `set-m${i}`, wasmRunner: h.runnerFor(i) });
    assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.diagnostics));
  }
  // le VRAI shape host (registry) : close Float32Array + rev — c'est ce contrat qui rendait
  // toute clé sur data.close inopérante (copie f64 fraîche par membre)
  const base = hostCols(220, 0xf7);
  const cols = { ...base, close: Float32Array.from(base.close), rev: 5 };
  const before = svc.stats().setRuns;
  const defs = Object.values(registry);
  assert.equal(defs.length, 3);
  const outs = defs.map((def) => def.compute(cols, def.defaults ?? {}));
  assert.equal(svc.stats().setRuns, before + 1, 'UN run du module pour TROIS defs au même tick host');
  // et les VALEURS servies par le chemin réel sont bit-exactes vs interp solo (couture
  // f32 : compute lit close en f32 — l'oracle solo mange les MÊMES données que runFor)
  const closeF64 = Float64Array.from(cols.close);
  const time = new Float64Array(220);
  for (let i = 0; i < 220; i++) time[i] = cols.timeAt(i);
  const oracleData = { time, open: cols.open, high: cols.high, low: cols.low, close: closeF64, volume: cols.volume };
  for (let i = 0; i < sources.length; i++) {
    const solo = runDag(sourceToDag(sources[i]).dag, oracleData);
    assert.ok(solo.ok);
    const out = outs[i];
    const names = Object.keys(out);
    for (let c = 0; c < solo.sinks[0].columns.length; c++) {
      const oracle = solo.sinks[0].columns[c];
      const got = out[names[c]];
      for (let k = 0; k < 220; k++) {
        const o32 = Math.fround(oracle[k]);
        if (!(Object.is(got[k], o32) || (Number.isNaN(got[k]) && Number.isNaN(o32)))) {
          assert.fail(`${sources[i]} col ${c} barre ${k} : ${got[k]} ≠ ${o32}`);
        }
      }
    }
  }
  // tick suivant (mutation live) : rev bump ⇒ un nouveau run, pas plus
  cols.rev++;
  defs.forEach((def) => def.compute(cols, def.defaults ?? {}));
  assert.equal(svc.stats().setRuns, before + 2, 'rev bump ⇒ exactement un run de plus');
  svc.dispose();
});

// ── S1e : mode compile PARTITIONNÉ du worker ({set, partition:true}) ─────────

const u64of = (c) => new BigUint64Array(c.buffer, c.byteOffset, c.length);

/** exécute une tâche partitionnée comme runTask le ferait (attach frais → reset →
 * setParams(knobs) → run) et rend ses colonnes par sink local. */
function runPartTask(t, data) {
  const a = attachCompiledFlux(new Uint8Array(t.bytes), t.meta);
  assert.ok(a.ok, a.ok ? '' : a.error);
  a.mod.reset();
  a.mod.setParams(new Map(t.knobs)); // contrat FleetTask : à CHAQUE run (no-op sur module const)
  const st = a.mod.run(data);
  assert.ok(st.ok !== false, st.ok === false ? st.error : '');
  return a.mod.sinkColumns();
}

/** le témoin : le module de SET mergé-mono (mode {set} existant) sur les MÊMES membres. */
function mergedWitness(set, capacity, data) {
  const res = handleCompile({ reqId: 1, source: '', inputs: [], capacity, set });
  assert.ok(res.ok, res.ok ? '' : res.error);
  const a = attachCompiledFlux(new Uint8Array(res.bytes), res.meta);
  assert.ok(a.ok, a.ok ? '' : a.error);
  a.mod.reset();
  const st = a.mod.run(data);
  assert.ok(st.ok !== false);
  return { sinks: a.mod.sinkColumns(), slices: res.slices };
}

test('service S1e — {set, partition:true} : tâches par composante, sinks couverts EXACTEMENT une fois, slices ≡ mode set, byte-exact vs mergé', () => {
  const bars = 200;
  const data = mkSetData(bars, 0x51e1);
  const set = [
    { source: 'plot ema(close, 9)', inputs: [] },
    { source: 'plot sma(volume, 14)', inputs: [] },
    { source: 'plot rsi(close, 7)\nplot wma(close, 5)', inputs: [] },
  ];
  const res = handleCompile({ reqId: 3, source: '', inputs: [], capacity: bars, set, partition: true });
  assert.ok(res.ok, res.ok ? '' : res.error);
  assert.equal(res.reqId, 3);
  assert.ok(Array.isArray(res.tasks) && res.tasks.length >= 2, 'scripts indépendants ⇒ plusieurs tâches');
  assert.equal(res.optDiag, undefined, 'toolchain nominale : aucun fallback optimiseur');
  // slices par membre ≡ le mode set (mêmes bornes : l'optimiseur ne réordonne pas les sinks)
  const witness = mergedWitness(set, bars, data);
  assert.deepEqual(res.slices, witness.slices, 'slices identiques au mode set');
  // couverture : chaque sink du mergé appartient à EXACTEMENT une tâche, ordre croissant
  const totalSinks = res.slices.reduce((s, sl) => s + sl.sinkCount, 0);
  const owner = new Map();
  for (let t = 0; t < res.tasks.length; t++) {
    const idxs = res.tasks[t].sinkIdxs;
    assert.ok(idxs.length > 0, `tâche ${t} : au moins un sink`);
    for (let j = 0; j < idxs.length; j++) {
      if (j > 0) assert.ok(idxs[j] > idxs[j - 1], `tâche ${t} : sinkIdxs croissants`);
      assert.ok(!owner.has(idxs[j]), `sink ${idxs[j]} : une seule tâche`);
      owner.set(idxs[j], t);
    }
    assert.ok(Number.isFinite(res.tasks[t].cost) && res.tasks[t].cost > 0, `tâche ${t} : coût M3a fini`);
  }
  assert.equal(owner.size, totalSinks, 'tous les sinks du mergé couverts');
  // byte-exact PAR SINK : colonnes de la tâche propriétaire ≡ colonnes du module mergé
  const perTask = res.tasks.map((t) => runPartTask(t, data));
  for (let s = 0; s < totalSinks; s++) {
    const t = owner.get(s);
    const local = res.tasks[t].sinkIdxs.indexOf(s);
    const got = perTask[t][local];
    const want = witness.sinks[s];
    assert.equal(got.columns.length, want.columns.length, `sink ${s} arité`);
    assert.equal(got.s, want.s, `sink ${s} : même espèce`);
    for (let c = 0; c < got.columns.length; c++) {
      const ga = u64of(got.columns[c]), wa = u64of(want.columns[c]);
      for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `sink ${s} col ${c} barre ${i}`);
    }
  }
});

test('service S1e — {set, partition:true} : le CSE inter-scripts COLLE les cônes partagés en une tâche', () => {
  const bars = 96;
  const set = [
    { source: 'plot ema(close, 21) + wma(close, 5)', inputs: [] },
    { source: 'plot ema(close, 21) * 2', inputs: [] }, // partage le cône ema(close,21) avec le membre 0
    { source: 'plot highest(high, 10)', inputs: [] },  // indépendant
  ];
  const res = handleCompile({ reqId: 4, source: '', inputs: [], capacity: bars, set, partition: true });
  assert.ok(res.ok, res.ok ? '' : res.error);
  assert.equal(res.tasks.length, 2, 'membres 0+1 collés (état partagé), membre 2 séparé');
  const glued = res.tasks.find((t) => t.sinkIdxs.length === 2);
  assert.deepEqual(glued.sinkIdxs, [0, 1], 'la tâche collée porte les sinks des membres 0 et 1');
});

test('service S1e — KNOBS threadés : input DUPLIQUÉ dans deux composantes ⇒ appliqué aux DEUX tâches, byte-exact vs mergé', () => {
  const bars = 128;
  const data = mkSetData(bars, 0x51e2);
  // k est une FEUILLE dupliquable lue par DEUX cônes indépendants (close, volume) : la
  // partition la re-matérialise dans chaque tâche — l'override doit suivre dans les deux.
  const src = 'k = input(10, 2..30)\nplot sma(close, k)\nplot sma(volume, k)';
  const knobId = sourceToDag(src).dag.nodes.find((n) => n.o.op === 'input').id;
  const set = [
    { source: src, inputs: [[knobId, 7]] },
    { source: 'plot ema(close, 12)', inputs: [] },
  ];
  const res = handleCompile({ reqId: 5, source: '', inputs: [], capacity: bars, set, partition: true });
  assert.ok(res.ok, res.ok ? '' : res.error);
  assert.equal(res.tasks.length, 3, 'deux cônes du membre 0 + le membre 1');
  const withKnob = res.tasks.filter((t) => t.knobs.length === 1);
  assert.equal(withKnob.length, 2, 'l\'override suit la feuille dupliquée dans SES deux tâches');
  for (const t of withKnob) assert.equal(t.knobs[0][1], 7, 'valeur threadée intacte');
  // byte-exact vs le mergé compilé aux MÊMES réglages (fold const identique)
  const witness = mergedWitness(set, bars, data);
  const owner = new Map();
  for (let t = 0; t < res.tasks.length; t++) for (const s of res.tasks[t].sinkIdxs) owner.set(s, t);
  const perTask = res.tasks.map((t) => runPartTask(t, data));
  const totalSinks = res.slices.reduce((s, sl) => s + sl.sinkCount, 0);
  for (let s = 0; s < totalSinks; s++) {
    const t = owner.get(s);
    const got = perTask[t][res.tasks[t].sinkIdxs.indexOf(s)];
    for (let c = 0; c < got.columns.length; c++) {
      const ga = u64of(got.columns[c]), wa = u64of(witness.sinks[s].columns[c]);
      for (let i = 0; i < ga.length; i++) assert.equal(ga[i], wa[i], `knob sink ${s} col ${c} barre ${i}`);
    }
  }
});

test('service S1e — {set, partition:true} : requêtes forgées nommées (membre invalide, set vide), jamais un throw', () => {
  const bad = handleCompile({ reqId: 6, source: '', inputs: [], capacity: 64, set: [{ source: 'plot close +', inputs: [] }], partition: true });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /membre 0/);
  const empty = handleCompile({ reqId: 7, source: '', inputs: [], capacity: 64, set: [], partition: true });
  assert.equal(empty.ok, false);
  const forged = handleCompile({ reqId: 8, source: '', inputs: [], capacity: 64, set: [{ source: 'plot close', inputs: 'nope' }], partition: true });
  assert.equal(forged.ok, false);
  assert.match(forged.error, /membre 0/);
});

// ── S1e : la BRANCHE FLOTTE du service (capacité injectée, mock Workers du harnais) ──

/** mulberry seedé (recette mw-fleet-browser.test.mjs) — zéro aléa non seedé. */
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** RUCHE de mock Workers (recette mw-fleet-browser.test.mjs, réduite aux options utiles
 * ici) : chaque postMessage exécute le VRAI runTask et livre le done en asynchrone
 * (setTimeout 0..8 ms seedé) ; hangOnce = la tâche PEND une fois (⇒ timeout de lot). */
function mkHive(seed, opts = {}) {
  const rnd = mulberry(seed);
  const spawned = [];
  const hive = { spawned, hangOnce: opts.hangOnce ?? null };
  hive.Ctor = class MockWorker {
    constructor(url, o) {
      this.url = url;
      this.moduleType = o && o.type;
      this.terminated = false;
      this.onmessage = null;
      this.onerror = null;
      spawned.push(this);
    }
    postMessage(msg) {
      if (this.terminated) return;
      if (hive.hangOnce && hive.hangOnce.has(msg.taskId)) { hive.hangOnce.delete(msg.taskId); return; }
      setTimeout(() => {
        if (this.terminated) return;
        const r = runTask(msg);
        this.onmessage?.({ data: r.msg });
      }, Math.floor(rnd() * 9));
    }
    terminate() { this.terminated = true; }
  };
  return hive;
}

/** DisplaySink[] byte-exacts : colonnes f32/u32 comparées en bits u32 (payloads NaN compris). */
function assertDisplayExact(got, want, tag) {
  assert.equal(got.length, want.length, `${tag} : nombre de sinks`);
  for (let s = 0; s < got.length; s++) {
    assert.equal(got[s].s, want[s].s, `${tag} sink ${s} espèce`);
    assert.deepEqual(got[s].names, want[s].names, `${tag} sink ${s} names`);
    assert.equal(got[s].columns.length, want[s].columns.length, `${tag} sink ${s} arité`);
    for (let c = 0; c < got[s].columns.length; c++) {
      const g = got[s].columns[c], w = want[s].columns[c];
      assert.equal(g.constructor, w.constructor, `${tag} sink ${s} col ${c} : même famille typée`);
      assert.equal(g.length, w.length, `${tag} sink ${s} col ${c} longueur`);
      const gu = new Uint32Array(g.buffer, g.byteOffset, g.length);
      const wu = new Uint32Array(w.buffer, w.byteOffset, w.length);
      for (let i = 0; i < gu.length; i++) assert.equal(gu[i], wu[i], `${tag} sink ${s} col ${c} barre ${i}`);
    }
  }
}

/** service à flotte FORCÉE (capacité injectée : mock Workers + seuil 0) — la voie de test. */
function fleetSvc(hive, workers, extra = {}) {
  return createFluxService({
    transport: directTransport(), idb: null,
    fleet: { enabled: true, workers, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor, ...extra },
  });
}

/** pull des N membres d'un handle au même tick — rend les DisplaySink[] par membre. */
function pullAll(h, members, dags, data, tick, declared = null) {
  return members.map((_m, i) => h.runnerFor(i)(dags[i], data, declared ? declared[i] : new Map(), 'k', tick));
}

test('service S1e — 1≡N SERVICE : flotte ≡ mergé-mono byte-exact (sets × workers ∈ {1,2,4,8}), UN lot par tick', async () => {
  const SETS = [
    ['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)'],
    ['plot ema(close, 21) + wma(close, 5)', 'plot ema(close, 21) * 2', 'plot highest(high, 10) - lowest(low, 10)', 'plot macd(close).hist'],
  ];
  for (let si = 0; si < SETS.length; si++) {
    const members = SETS[si].map((source) => ({ source }));
    const dags = SETS[si].map((s) => sourceToDag(s).dag);
    for (const workers of [1, 2, 4, 8]) {
      const seed = 0x51e5 + si * 31 + workers;
      const hive = mkHive(seed);
      const svc = fleetSvc(hive, workers);
      const ref = createFluxService({ transport: directTransport(), idb: null, fleet: { enabled: false, workers: 1 } });
      try {
        const h = svc.acquireSet(members);
        const hr = ref.acquireSet(members);
        assert.equal(await h.whenReady(), true, `[seed ${seed}]`);
        assert.equal(await hr.whenReady(), true);
        await svc.whenIdle(); // compile PARTITIONNÉE anticipée réglée aussi
        const data = mkSetData(220, seed ^ 0xfa11);
        const tick = { rev: 1, cols: {} };
        // 1er passage du tick : le lot flotte PART (async), le mergé-mono sert ces hits
        const viaMono = pullAll(h, members, dags, data, tick);
        viaMono.forEach((ds, i) => assert.ok(ds, `[seed ${seed}] mono membre ${i}`));
        await svc.whenIdle(); // le runBatch tracké aboutit
        assert.equal(svc.stats().fleetRuns, 1, `[seed ${seed}] UN lot flotte pour le tick`);
        assert.equal(svc.stats().fleetFallbacks, 0, `[seed ${seed}]`);
        assert.equal(hive.spawned.length, workers, `[seed ${seed}] un Worker par slot`);
        // re-pull du MÊME tick : le memo FLOTTE sert — byte-exact au service SANS flotte
        const viaFleet = pullAll(h, members, dags, data, tick);
        assert.equal(svc.stats().fleetServes, members.length, `[seed ${seed}] chaque tranche vient du memo FLOTTE (témoin non-vacueux)`);
        const tickRef = { rev: 1, cols: {} };
        const wanted = pullAll(hr, members, dags, data, tickRef);
        for (let i = 0; i < members.length; i++) {
          assert.ok(viaFleet[i] && wanted[i], `[seed ${seed}] membre ${i} servi`);
          assertDisplayExact(viaFleet[i], wanted[i], `[seed ${seed}] workers=${workers} membre ${i}`);
          assertDisplayExact(viaMono[i], wanted[i], `[seed ${seed}] mono membre ${i}`);
        }
        assert.equal(svc.stats().fleetRuns, 1, `[seed ${seed}] le memo a servi — pas de 2e lot`);
      } finally {
        svc.dispose();
        ref.dispose();
      }
    }
  }
});

// finding scellage S1-A (MEDIUM) : kickPart reconstruisait les PartTask SANS copier
// raw.module — le forward de kickFleetRun était du code MORT, chaque worker MW
// recompilait les octets. Single et set-mono étaient couverts ; ICI le chemin
// PARTITIONNÉ de bout en bout : chaque RunMsg reçu par la ruche porte le Module
// (clone structuré) ET zéro compile worker pendant le lot (couture 2 API).
// MUTANT M-S1a (spread raw.module retiré de kickPart) : TUÉ ici, RESTAURÉ.
test('service S1e — P2.12 flotte : chaque RunMsg porte le Module transporté, ZÉRO recompile worker', async () => {
  const members = [{ source: 'plot ema(close, 9)' }, { source: 'plot sma(volume, 14)' }, { source: 'plot rsi(close, 7)' }];
  const dags = members.map((m) => sourceToDag(m.source).dag);
  const hive = mkHive(0x512a);
  const seen = [];
  const BaseCtor = hive.Ctor;
  hive.Ctor = class extends BaseCtor {
    postMessage(msg) { seen.push(msg); super.postMessage(msg); }
  };
  const svc = fleetSvc(hive, 2);
  const RealModule = WebAssembly.Module;
  const RealCompile = WebAssembly.compile;
  try {
    const h = svc.acquireSet(members);
    assert.equal(await h.whenReady(), true);
    await svc.whenIdle(); // compiles set + partitionnée anticipée RÉGLÉES avant la couture
    let compiles = 0;
    WebAssembly.Module = class extends RealModule { constructor(b) { compiles++; super(b); } };
    WebAssembly.compile = (b) => { compiles++; return RealCompile.call(WebAssembly, b); };
    const data = mkSetData(220, 0xfa12);
    const tick = { rev: 1, cols: {} };
    pullAll(h, members, dags, data, tick); // kicke le lot flotte
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 1, 'un lot flotte a tourné');
    assert.ok(seen.length >= 1, 'la ruche a reçu des RunMsg');
    for (const m of seen) assert.ok(m.module instanceof RealModule, `RunMsg taskId=${m.taskId} : le Module transporté DOIT arriver au worker (kickPart le copie)`);
    assert.equal(compiles, 0, 'ZÉRO compile worker pendant le lot — le Module transporté sert (sync ET async comptés)');
  } finally {
    WebAssembly.Module = RealModule;
    WebAssembly.compile = RealCompile;
    svc.dispose();
  }
});

test('service S1e — KNOBS threadés bout-en-bout : input overridé (dont feuille DUPLIQUÉE 2 cônes) ⇒ flotte ≡ mergé-mono byte-exact', async () => {
  const src = 'k = input(10, 2..30)\nplot sma(close, k)\nplot sma(volume, k)';
  const knobId = sourceToDag(src).dag.nodes.find((n) => n.o.op === 'input').id;
  const members = [{ source: src, inputs: new Map([[knobId, 7]]) }, { source: 'plot ema(close, 12)' }];
  const dags = [sourceToDag(src).dag, sourceToDag(members[1].source).dag];
  const declared = [new Map([[knobId, 7]]), new Map()];
  const hive = mkHive(0x6b0d);
  const svc = fleetSvc(hive, 4);
  const ref = createFluxService({ transport: directTransport(), idb: null, fleet: { enabled: false, workers: 1 } });
  try {
    const h = svc.acquireSet(members);
    const hr = ref.acquireSet(members);
    assert.equal(await h.whenReady(), true);
    assert.equal(await hr.whenReady(), true);
    await svc.whenIdle();
    const data = mkSetData(180, 0x6b0e);
    const tick = { rev: 1, cols: {} };
    pullAll(h, members, dags, data, tick, declared); // le lot part
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 1, 'lot knobs abouti');
    const viaFleet = pullAll(h, members, dags, data, tick, declared);
    assert.equal(svc.stats().fleetServes, members.length, 'les tranches viennent du memo FLOTTE');
    const wanted = pullAll(hr, members, dags, data, { rev: 1, cols: {} }, declared);
    for (let i = 0; i < members.length; i++) {
      assert.ok(viaFleet[i] && wanted[i], `membre ${i} servi`);
      assertDisplayExact(viaFleet[i], wanted[i], `knobs membre ${i}`);
    }
  } finally {
    svc.dispose();
    ref.dispose();
  }
});

test('service S1e — FALLBACK : lot expiré (tâche pendue) ⇒ mergé-mono sert, fleetFallbacks compte, zéro throw, self-healing au tick suivant', async () => {
  const rejections = [];
  const onRej = (e) => rejections.push(e);
  process.on('unhandledRejection', onRej);
  try {
    const members = [{ source: 'plot ema(close, 9)' }, { source: 'plot sma(volume, 14)' }, { source: 'plot rsi(close, 7)' }];
    const dags = members.map((m) => sourceToDag(m.source).dag);
    const hive = mkHive(0xa13, { hangOnce: new Set([0]) }); // la tâche 0 PEND une fois ⇒ le lot expire
    const svc = fleetSvc(hive, 2, { batchTimeoutMs: 400 });
    try {
      const h = svc.acquireSet(members);
      assert.equal(await h.whenReady(), true);
      await svc.whenIdle();
      const data = mkSetData(160, 0xa14);
      const tick1 = { rev: 1, cols: {} };
      const served = pullAll(h, members, dags, data, tick1); // le lot (condamné) part — le mono sert
      served.forEach((ds, i) => assert.ok(ds, `mono sert le membre ${i} malgré la flotte en panne`));
      await svc.whenIdle(); // le timeout du lot se règle (400 ms)
      assert.equal(svc.stats().fleetRuns, 0, 'aucun lot abouti');
      assert.equal(svc.stats().fleetFallbacks, 1, 'la panne est comptée (bruyante en stats)');
      const again = pullAll(h, members, dags, data, tick1);
      again.forEach((ds, i) => assert.ok(ds, `le tick reste servi (mono) membre ${i}`));
      // tick SUIVANT : le hang était one-shot et la flotte s'est re-spawnée (reset global)
      const tick2 = { rev: 2, cols: tick1.cols };
      pullAll(h, members, dags, data, tick2);
      await svc.whenIdle();
      assert.equal(svc.stats().fleetRuns, 1, 'le tick suivant aboutit sur la flotte re-spawnée');
      assert.ok(hive.spawned.length >= 4, 'reset global : les workers ont été remplacés');
    } finally {
      svc.dispose();
    }
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rejections.length, 0, `${rejections.length} rejet(s) non-géré(s)`);
  } finally {
    process.off('unhandledRejection', onRej);
  }
});

test('service S1e — SEUIL : sous THRESHOLD_CU (défaut) ou flotte désactivée ⇒ AUCUN worker spawné ; capacité-fonction honorée', async () => {
  assert.ok(Number.isFinite(THRESHOLD_CU) && THRESHOLD_CU > 0, 'la constante produit existe');
  const members = [{ source: 'plot ema(close, 9)' }, { source: 'plot sma(volume, 14)' }];
  const dags = members.map((m) => sourceToDag(m.source).dag);
  const data = mkSetData(200, 0x5e01);
  // (a) capable mais SOUS le seuil produit (2 petits scripts × 200 barres ≈ 7 k cu ≪ 38 M cu)
  {
    const hive = mkHive(0x5e02);
    const svc = createFluxService({
      transport: directTransport(), idb: null,
      fleet: { enabled: true, workers: 4, WorkerCtor: hive.Ctor }, // thresholdCu = THRESHOLD_CU (défaut)
    });
    const h = svc.acquireSet(members);
    assert.equal(await h.whenReady(), true);
    const t = { rev: 1, cols: {} };
    pullAll(h, members, dags, data, t);
    await svc.whenIdle();
    assert.equal(hive.spawned.length, 0, 'sous le seuil : aucun Worker spawné');
    assert.equal(svc.stats().fleetRuns, 0);
    assert.equal(svc.stats().compiles, 1, 'une SEULE compile (mono) — pas de compile partitionnée');
    svc.dispose();
  }
  // (b) flotte DÉSACTIVÉE (capacité sondée absente) : chemin mono pur
  {
    const hive = mkHive(0x5e03);
    const svc = createFluxService({
      transport: directTransport(), idb: null,
      fleet: { enabled: false, workers: 4, thresholdCu: 0, WorkerCtor: hive.Ctor },
    });
    const h = svc.acquireSet(members);
    assert.equal(await h.whenReady(), true);
    pullAll(h, members, dags, data, { rev: 1, cols: {} });
    await svc.whenIdle();
    assert.equal(hive.spawned.length, 0, 'désactivée : aucun Worker');
    assert.equal(svc.stats().fleetRuns, 0);
    svc.dispose();
  }
  // (c) capacité fournie en FONCTION (sonde paresseuse) : honorée
  {
    const hive = mkHive(0x5e04);
    let probed = 0;
    const svc = createFluxService({
      transport: directTransport(), idb: null,
      fleet: () => { probed++; return { enabled: true, workers: 2, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor }; },
    });
    const h = svc.acquireSet(members);
    assert.equal(await h.whenReady(), true);
    await svc.whenIdle();
    const t = { rev: 1, cols: {} };
    pullAll(h, members, dags, data, t);
    await svc.whenIdle();
    assert.equal(probed, 1, 'sonde évaluée UNE fois (paresseuse)');
    assert.equal(svc.stats().fleetRuns, 1, 'flotte active via la sonde-fonction');
    assert.equal(hive.spawned.length, 2);
    svc.dispose();
  }
});

test('service S1e — TICK partagé : N membres ⇒ UN runBatch ; rev suivant ⇒ un nouveau lot ; sans tick ⇒ jamais de flotte', async () => {
  const members = [{ source: 'plot ema(close, 12)' }, { source: 'plot rsi(close, 14)' }, { source: 'plot wma(close, 9)' }];
  const dags = members.map((m) => sourceToDag(m.source).dag);
  const hive = mkHive(0x7e01);
  const svc = fleetSvc(hive, 4);
  try {
    const h = svc.acquireSet(members);
    assert.equal(await h.whenReady(), true);
    await svc.whenIdle();
    const data = mkSetData(240, 0x7e02);
    const cols = {};
    const tick1 = { rev: 1, cols };
    pullAll(h, members, dags, data, tick1);
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 1, 'UN lot pour les trois membres du tick');
    // les trois tranches lisent le MÊME memo (aucun lot de plus)
    const outs = pullAll(h, members, dags, data, tick1);
    outs.forEach((ds, i) => assert.ok(ds, `membre ${i}`));
    assert.equal(svc.stats().fleetRuns, 1, 'memo partagé — pas de 2e lot au même tick');
    assert.equal(svc.stats().fleetServes, 3, 'les TROIS tranches servies depuis le memo flotte');
    // rev bump (mutation live) : un NOUVEAU lot exactement
    const tick2 = { rev: 2, cols };
    pullAll(h, members, dags, data, tick2);
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 2, 'rev bump ⇒ exactement un lot de plus');
    // pull SANS tick : la mutualisation est impossible — jamais de lot flotte lancé
    const runsBefore = svc.stats().fleetRuns;
    assert.ok(h.runnerFor(0)(dags[0], data, new Map(), 'k', undefined), 'sans tick : le mono sert');
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, runsBefore, 'sans tick : aucun lot flotte');
  } finally {
    svc.dispose();
  }
});

test('service S1e — timeout DÉRIVÉ du coût : un travail plus gros re-spawne la flotte avec un timeout couvrant (l\'ancienne disposée)', async () => {
  // transport-espion : GONFLE les coûts des tâches (×1e9) — le timeout dérivé (coût×n×
  // 0.22 ns ×20, plancher 500 ms) dépasse alors le plancher et CROÎT avec n : le tick à
  // n double doit re-spawner une flotte au timeout supérieur (ensureFleet), l'ancienne
  // étant terminée. Les coûts n'entrent QUE dans le plan LPT et le timeout — jamais les
  // octets (1≡N intact).
  const inflate = async (req) => {
    const res = handleCompile({ ...req, reqId: 1 });
    if (res.ok && 'tasks' in res) return { ...res, tasks: res.tasks.map((t) => ({ ...t, cost: t.cost * 1e9 })) };
    return res;
  };
  const members = [{ source: 'plot ema(close, 9)' }, { source: 'plot sma(volume, 14)' }];
  const dags = members.map((m) => sourceToDag(m.source).dag);
  const hive = mkHive(0x0e5b);
  const svc = createFluxService({
    transport: inflate, idb: null,
    fleet: { enabled: true, workers: 2, thresholdCu: 0, WorkerCtor: hive.Ctor }, // PAS de batchTimeoutMs : dérivation réelle
  });
  try {
    const h = svc.acquireSet(members);
    assert.equal(await h.whenReady(), true);
    await svc.whenIdle();
    const d1 = mkSetData(140, 0x0e5c);
    pullAll(h, members, dags, d1, { rev: 1, cols: {} });
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 1);
    assert.equal(hive.spawned.length, 2, 'première flotte : 2 workers');
    // n DOUBLE ⇒ timeout requis double ⇒ ensureFleet remplace la flotte (2 workers neufs)
    const d2 = mkSetData(280, 0x0e5d);
    pullAll(h, members, dags, d2, { rev: 2, cols: {} });
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 2, 'le lot du grand tick aboutit');
    assert.equal(hive.spawned.length, 4, 're-spawn : 2 workers de plus');
    assert.ok(hive.spawned[0].terminated && hive.spawned[1].terminated, 'l\'ancienne flotte est disposée');
    assert.ok(!hive.spawned[2].terminated && !hive.spawned[3].terminated, 'la nouvelle est vivante');
    // un tick REVENANT à un petit n réutilise la flotte en place (timeout couvrant)
    pullAll(h, members, dags, d1, { rev: 3, cols: {} });
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 3);
    assert.equal(hive.spawned.length, 4, 'timeout en place suffisant : aucun re-spawn');
  } finally {
    svc.dispose();
  }
});

test('service S1e — réponse partitionnée NON-FIABLE : ownership corrompu / bytes garbage / réponse non-partitionnée ⇒ refus mémoïsé, mono sert, zéro throw', async () => {
  const members = [{ source: 'plot ema(close, 9)' }, { source: 'plot sma(volume, 14)' }];
  const dags = members.map((m) => sourceToDag(m.source).dag);
  const data = mkSetData(150, 0xbad0);
  // trois corruptions : sinkIdxs DUPLIQUÉS entre tâches (démux faux garanti sans la
  // garde), bytes non-coercible (4e frère), et une réponse de set MONO à partition:true
  const corruptions = [
    (res) => ({ ...res, tasks: res.tasks.map((t) => ({ ...t, sinkIdxs: [0] })) }),
    (res) => ({ ...res, tasks: res.tasks.map((t, i) => (i === 0 ? { ...t, bytes: 2n } : t)) }),
    (res, req) => handleCompile({ ...req, reqId: 1, partition: undefined }),
  ];
  for (let ci = 0; ci < corruptions.length; ci++) {
    const corrupt = async (req) => {
      const res = handleCompile({ ...req, reqId: 1 });
      if (res.ok && 'tasks' in res) return corruptions[ci](res, req);
      return res;
    };
    const hive = mkHive(0xbad1 + ci);
    const svc = createFluxService({
      transport: corrupt, idb: null,
      fleet: { enabled: true, workers: 2, thresholdCu: 0, batchTimeoutMs: 5_000, WorkerCtor: hive.Ctor },
    });
    try {
      const h = svc.acquireSet(members);
      assert.equal(await h.whenReady(), true, `[corruption ${ci}] le MONO reste sain`);
      await svc.whenIdle();
      const failedBefore = svc.stats().failed;
      assert.ok(failedBefore >= 1, `[corruption ${ci}] le refus partitionné est compté failed`);
      const tick = { rev: 1, cols: {} };
      const served = pullAll(h, members, dags, data, tick);
      served.forEach((ds, i) => assert.ok(ds, `[corruption ${ci}] mono sert le membre ${i}`));
      await svc.whenIdle();
      assert.equal(svc.stats().fleetRuns, 0, `[corruption ${ci}] JAMAIS un lot sur artefacts corrompus`);
      assert.equal(svc.stats().fleetServes, 0, `[corruption ${ci}] jamais un démux flotte`);
      // refus DÉTERMINISTE mémoïsé : un re-pull ne re-kicke pas la compile partitionnée
      pullAll(h, members, dags, data, { rev: 2, cols: tick.cols });
      await svc.whenIdle();
      assert.equal(svc.stats().failed, failedBefore, `[corruption ${ci}] pas de re-kick en boucle`);
    } finally {
      svc.dispose();
    }
  }
});

test('service S1e — dispose PENDANT un lot en vol : reject synchrone attrapé (fallback compté), zéro rejet non-géré', async () => {
  const rejections = [];
  const onRej = (e) => rejections.push(e);
  process.on('unhandledRejection', onRej);
  try {
    const members = [{ source: 'plot ema(close, 9)' }, { source: 'plot sma(volume, 14)' }];
    const dags = members.map((m) => sourceToDag(m.source).dag);
    const hive = mkHive(0xd15);
    const svc = fleetSvc(hive, 2);
    const h = svc.acquireSet(members);
    assert.equal(await h.whenReady(), true);
    await svc.whenIdle();
    const data = mkSetData(140, 0xd16);
    pullAll(h, members, dags, data, { rev: 1, cols: {} }); // le lot part
    svc.dispose(); // ⚠ le reject du lot en vol part SYNCHRONEMENT pendant cet appel
    await new Promise((r) => setTimeout(r, 30)); // drain des livraisons mock + microtasks
    assert.equal(svc.stats().fleetRuns, 0, 'lot interrompu : jamais compté abouti');
    assert.equal(svc.stats().fleetFallbacks, 1, 'l\'interruption est comptée');
    assert.equal(rejections.length, 0, `${rejections.length} rejet(s) non-géré(s) — le reject synchrone doit être attrapé`);
  } finally {
    process.off('unhandledRejection', onRej);
  }
});

// ── S4 : ACTIVATION FLOTTE — le contrat push+repaint via le VRAI chemin compute → runFor ────
// La revue S1 passe-1 (finding HIGH) : via le compute des defs, le cache de run de runFor
// mettait le mono du 1er pull en cache et MASQUAIT le memo flotte pour la même clé
// (cols, rev, cfg) ⇒ fleetServes=0 en prod. Le contrat S4 : au lot résolu, le service
// invalide l'entrée de CHAQUE membre servi mono pendant le vol (tick.drop) puis appelle
// opts.repaint ; le re-pull de l'hôte re-traverse runFor et le memo sert. Ces tests
// pilotent les defs RÉELS (registerFluxIndicator + def.compute, cols avec rev) — JAMAIS
// runnerFor direct : c'est le chemin du chart, celui que la neutralisation S1 protégeait.

/** cols à la forme HÔTE (chemin compute des defs) + la discipline de révision du moteur
 * chart (cols.rev). Dérivées de mkSetData pour rester sur les mêmes corpus seedés. */
function mkHostCols(n, seed) {
  const d = mkSetData(n, seed);
  return { open: d.open, high: d.high, low: d.low, close: d.close, volume: d.volume, timeAt: null, rev: 1 };
}

/** { série: colonne } byte-exacts (bits u32 — payloads NaN compris). */
function assertOutExact(got, want, tag) {
  assert.deepEqual(Object.keys(got), Object.keys(want), `${tag} : mêmes séries`);
  for (const k of Object.keys(got)) {
    const g = got[k], w = want[k];
    assert.equal(g.constructor, w.constructor, `${tag} ${k} : même famille typée`);
    assert.equal(g.length, w.length, `${tag} ${k} : longueur`);
    const gu = new Uint32Array(g.buffer, g.byteOffset, g.length);
    const wu = new Uint32Array(w.buffer, w.byteOffset, w.length);
    for (let i = 0; i < gu.length; i++) assert.equal(gu[i], wu[i], `${tag} ${k} barre ${i}`);
  }
}

/** deux services (flotte forcée + référence sans flotte) et leurs registries de defs RÉELS
 * câblés membre-à-membre sur le MÊME set (composition wasmRunner = runnerFor(i) du handle).
 * N'ATTEND RIEN : `ready()` (whenReady des 2 handles) est à la main du test — la chorégraphie
 * froide pulle AVANT toute résolution, la chaude après ready + whenIdle. */
function s4Rig(sources, hive, opts = {}) {
  const state = { repaints: 0 };
  const svc = createFluxService({
    transport: directTransport(), idb: null,
    fleet: { enabled: true, workers: opts.workers ?? 4, thresholdCu: 0, batchTimeoutMs: opts.batchTimeoutMs ?? 10_000, WorkerCtor: hive.Ctor },
    repaint: () => { state.repaints++; },
  });
  const ref = createFluxService({ transport: directTransport(), idb: null, fleet: { enabled: false, workers: 1 } });
  const members = sources.map((source) => ({ source }));
  const h = svc.acquireSet(members);
  const hr = ref.acquireSet(members);
  const reg = {}, regRef = {};
  for (let i = 0; i < sources.length; i++) {
    assert.ok(registerFluxIndicator(reg, sources[i], { id: 'g' + i, wasmRunner: h.runnerFor(i) }).ok);
    assert.ok(registerFluxIndicator(regRef, sources[i], { id: 'g' + i, wasmRunner: hr.runnerFor(i) }).ok);
  }
  const defs = sources.map((_s, i) => reg['flux:g' + i]);
  const defsRef = sources.map((_s, i) => regRef['flux:g' + i]);
  const ready = async () => {
    assert.equal(await h.whenReady(), true);
    assert.equal(await hr.whenReady(), true);
  };
  return { svc, ref, state, defs, defsRef, ready };
}

test('service S4 — GATE : fleetServes > 0 via compute → runFor (push+repaint, byte-exact vs sans-flotte)', async () => {
  const sources = ['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)'];
  const hive = mkHive(0x54a1);
  const { svc, ref, state, defs, defsRef, ready } = s4Rig(sources, hive);
  try {
    await ready();
    await svc.whenIdle(); // chorégraphie CHAUDE : set + partition prêts avant le 1er pull
    await ref.whenIdle();
    const cols = mkHostCols(220, 0x54a2);
    // 1er pull du tick : le lot part (async), le mergé-mono sert, runFor CACHE le mono
    const viaMono = defs.map((d) => d.compute(cols, {}));
    viaMono.forEach((out, i) => assert.ok(out && Object.keys(out).length, `mono membre ${i}`));
    assert.equal(svc.stats().fleetServes, 0, 'lot en vol : rien encore servi par la flotte');
    assert.equal(state.repaints, 0, 'pas de repaint avant le règlement');
    await svc.whenIdle(); // le lot aboutit : memo posé → drops par-membre → repaint hôte
    assert.equal(svc.stats().fleetRuns, 1, 'UN lot flotte pour le tick');
    assert.equal(svc.stats().fleetFallbacks, 0);
    assert.equal(state.repaints, 1, 'repaint hôte appelé au lot résolu');
    // le re-pull du repaint : le cache de run a été invalidé PAR MEMBRE pour (cols, rev)
    // → compute re-traverse runFor → le memo flotte sert les tranches. LE témoin du gate.
    const viaFleet = defs.map((d) => d.compute(cols, {}));
    assert.equal(svc.stats().fleetServes, sources.length, 'GATE S4 : fleetServes > 0 via compute → runFor');
    const colsRef = mkHostCols(220, 0x54a2);
    const wanted = defsRef.map((d) => d.compute(colsRef, {}));
    for (let i = 0; i < sources.length; i++) {
      assertOutExact(viaFleet[i], wanted[i], `flotte membre ${i}`);
      assertOutExact(viaMono[i], wanted[i], `mono membre ${i}`);
    }
    // et le pull SUIVANT est re-servi par le cache de run (le memo y a été re-caché) :
    // ni lot ni serve flotte en plus — le repaint ne crée JAMAIS de boucle de recalcul
    defs.forEach((d) => d.compute(cols, {}));
    assert.equal(svc.stats().fleetServes, sources.length, 'le cache de run re-sert (pas de re-serve flotte)');
    assert.equal(svc.stats().fleetRuns, 1, 'pas de 2e lot au même tick');
    assert.equal(state.repaints, 1, 'pas de 2e repaint');
  } finally {
    svc.dispose();
    ref.dispose();
  }
});

test('service S4 — chorégraphie FROIDE : interp caché au tick 1 (correct par pureté), la flotte prend le tick SUIVANT', async () => {
  const sources = ['plot ema(close, 21) + wma(close, 5)', 'plot highest(high, 10) - lowest(low, 10)'];
  const hive = mkHive(0x54b1);
  const { svc, ref, state, defs, defsRef, ready } = s4Rig(sources, hive);
  try {
    // pull IMMÉDIAT (même la clé canonique du set est encore en vol) : l'interpréteur sert,
    // runFor cache — le VRAI cold start du chart (addInstance puis premier render)
    const cols = mkHostCols(180, 0x54b2);
    const out1 = defs.map((d) => d.compute(cols, {}));
    assert.equal(svc.stats().fleetRuns, 0, 'rien de prêt : aucun lot');
    await ready();
    await svc.whenIdle(); // set + partition compilent — mais AUCUN pull ne les a vus : pas de lot
    assert.equal(svc.stats().fleetRuns, 0, 'pas de lot sans pull');
    assert.equal(state.repaints, 0);
    // même (cols, rev) : le cache de run sert l'interp — CORRECT par pureté (mêmes octets I7),
    // c'est le tick VIVANT qui donne sa chance à la flotte, pas une invalidation spontanée
    const again = defs.map((d) => d.compute(cols, {}));
    for (let i = 0; i < sources.length; i++) assertOutExact(again[i], out1[i], `cache tick 1 membre ${i}`);
    assert.equal(svc.stats().fleetServes, 0);
    // le tick vit (le moteur chart bump rev à chaque mutation du bundle)
    cols.rev = 2;
    defs.forEach((d) => d.compute(cols, {})); // mono set sert, le lot part
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 1, 'le lot du tick 2 aboutit');
    assert.equal(state.repaints, 1, 'repaint au règlement');
    const viaFleet = defs.map((d) => d.compute(cols, {}));
    assert.equal(svc.stats().fleetServes, sources.length, 'la flotte sert le tick vivant après push+repaint');
    await ref.whenIdle();
    const colsRef = mkHostCols(180, 0x54b2);
    colsRef.rev = 2;
    const wanted = defsRef.map((d) => d.compute(colsRef, {}));
    for (let i = 0; i < sources.length; i++) assertOutExact(viaFleet[i], wanted[i], `tick 2 membre ${i}`);
  } finally {
    svc.dispose();
    ref.dispose();
  }
});

test('service S4 — lot ÉCHOUÉ : ni drop ni repaint (le mono en cache reste le service) ; self-healing au tick suivant', async () => {
  const sources = ['plot ema(close, 9)', 'plot sma(volume, 14)'];
  const hive = mkHive(0x54c1, { hangOnce: new Set([0]) }); // la tâche 0 PEND une fois ⇒ le lot expire
  const { svc, state, defs, ref, ready } = s4Rig(sources, hive, { workers: 2, batchTimeoutMs: 400 });
  try {
    await ready();
    await svc.whenIdle();
    const cols = mkHostCols(140, 0x54c2);
    const setRunsOf = () => svc.stats().setRuns;
    defs.forEach((d) => d.compute(cols, {})); // mono sert (caché), le lot part et PEND
    const runsAfterTick1 = setRunsOf();
    await svc.whenIdle(); // timeout du lot
    assert.equal(svc.stats().fleetRuns, 0, 'aucun lot abouti');
    assert.equal(svc.stats().fleetFallbacks, 1, 'la panne est comptée');
    assert.equal(state.repaints, 0, 'JAMAIS de repaint sur un lot échoué');
    // le cache de run n'a PAS été invalidé : le re-pull re-sert le mono caché sans recalcul
    defs.forEach((d) => d.compute(cols, {}));
    assert.equal(setRunsOf(), runsAfterTick1, 'échec ⇒ zéro drop : le mono caché sert tel quel');
    assert.equal(svc.stats().fleetServes, 0);
    // self-healing : le hang était one-shot — le tick suivant aboutit sur la flotte re-spawnée
    cols.rev = 2;
    defs.forEach((d) => d.compute(cols, {}));
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 1, 'le tick suivant aboutit');
    assert.equal(state.repaints, 1, 'et pousse son repaint');
    defs.forEach((d) => d.compute(cols, {}));
    assert.equal(svc.stats().fleetServes, sources.length, 'memo servi après le règlement du tick 2');
  } finally {
    svc.dispose();
    ref.dispose();
  }
});

test('service S4 — dispose PENDANT le vol : lot rejeté (fallback), AUCUN repaint post-dispose, zéro rejet non-géré', async () => {
  const rejections = [];
  const onRej = (e) => rejections.push(e);
  process.on('unhandledRejection', onRej);
  try {
    const sources = ['plot ema(close, 9)', 'plot sma(volume, 14)'];
    const hive = mkHive(0x54d1);
    const { svc, state, defs, ref, ready } = s4Rig(sources, hive, { workers: 2 });
    await ready();
    await svc.whenIdle();
    const cols = mkHostCols(120, 0x54d2);
    defs.forEach((d) => d.compute(cols, {})); // le lot part
    svc.dispose(); // reject synchrone du lot en vol
    ref.dispose();
    await new Promise((r) => setTimeout(r, 30)); // drain mock + microtasks
    assert.equal(svc.stats().fleetRuns, 0, 'lot interrompu');
    assert.equal(svc.stats().fleetFallbacks, 1, 'compté en fallback');
    assert.equal(state.repaints, 0, 'aucun repaint après dispose');
    assert.equal(rejections.length, 0, 'zéro rejet non-géré');
  } finally {
    process.off('unhandledRejection', onRej);
  }
});

// ── S4 : setActive — LE branchement prod d'acquireSet (register → setActive → compute) ──────

test('service S4 — setActive : le chemin PROD complet sert la flotte (aucune composition manuelle)', async () => {
  const sources = ['plot ema(close, 9)', 'plot sma(volume, 14)'];
  const hive = mkHive(0x54e1);
  let repaints = 0;
  const svc = createFluxService({
    transport: directTransport(), idb: null,
    fleet: { enabled: true, workers: 4, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor },
    repaint: () => { repaints++; },
  });
  const ref = createFluxService({ transport: directTransport(), idb: null, fleet: { enabled: false, workers: 1 } });
  try {
    const reg = {}, regRef = {};
    sources.forEach((src, i) => {
      assert.ok(svc.register(reg, src, { id: 'p' + i }).ok);
      assert.ok(ref.register(regRef, src, { id: 'p' + i }).ok);
    });
    // la glue chart (flux-chart-wiring) déclare l'ensemble co-actif à chaque instancesChanged
    svc.setActive(sources.map((_s, i) => ({ type: 'flux:p' + i, cfg: {}, visible: true })));
    await svc.whenIdle(); // solos (register) + set + partition compilent
    await ref.whenIdle();
    const cols = mkHostCols(200, 0x54e2);
    const viaMono = sources.map((_s, i) => reg['flux:p' + i].compute(cols, {}));
    assert.equal(svc.stats().setRuns, 1, 'les pulls du tick sont MUTUALISÉS sur le module de set (routage makeRunner)');
    assert.equal(svc.stats().fleetServes, 0, 'lot en vol');
    await svc.whenIdle(); // règlement : memo → drops → repaint
    assert.equal(svc.stats().fleetRuns, 1);
    assert.equal(repaints, 1, 'repaint hôte au règlement');
    const viaFleet = sources.map((_s, i) => reg['flux:p' + i].compute(cols, {}));
    assert.equal(svc.stats().fleetServes, sources.length, 'GATE S4 prod : fleetServes > 0 via register → setActive → compute');
    const colsRef = mkHostCols(200, 0x54e2);
    const wanted = sources.map((_s, i) => regRef['flux:p' + i].compute(colsRef, {}));
    for (let i = 0; i < sources.length; i++) {
      assertOutExact(viaFleet[i], wanted[i], `prod flotte membre ${i}`);
      assertOutExact(viaMono[i], wanted[i], `prod mono membre ${i}`);
    }
  } finally {
    svc.dispose();
    ref.dispose();
  }
});

test('service S4 — setActive : dédup + clé canonique (permutation no-op), <2 membres = pas de set, retrait = solo, totalité', async () => {
  const sources = ['plot ema(close, 9)', 'plot rsi(close, 7)'];
  const hive = mkHive(0x54f1);
  const t = directTransport();
  const svc = createFluxService({
    transport: t, idb: null,
    fleet: { enabled: true, workers: 2, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor },
  });
  try {
    const reg = {};
    sources.forEach((src, i) => assert.ok(svc.register(reg, src, { id: 'q' + i }).ok));
    // 3 instances dont un DOUBLON exact (même type, même cfg) : dédup ⇒ 2 membres
    svc.setActive([
      { type: 'flux:q0', cfg: {}, visible: true },
      { type: 'flux:q0', cfg: {}, visible: true },
      { type: 'flux:q1', cfg: {}, visible: true },
    ]);
    await svc.whenIdle();
    const compiles = svc.stats().compiles; // 2 solos (register) + set + partition
    // ré-déclaration PERMUTÉE du même ensemble : clé canonique identique ⇒ no-op total
    svc.setActive([
      { type: 'flux:q1', cfg: {}, visible: true },
      { type: 'flux:q0', cfg: {}, visible: true },
    ]);
    await svc.whenIdle();
    assert.equal(svc.stats().compiles, compiles, 'même ensemble (permuté/dédupliqué) : AUCUNE ré-acquisition');
    // le set sert ce tick
    const cols = mkHostCols(160, 0x54f2);
    reg['flux:q0'].compute(cols, {});
    reg['flux:q1'].compute(cols, {});
    assert.equal(svc.stats().setRuns, 1, 'tick mutualisé sur le set');
    // RETRAIT d'un membre (1 seul co-actif) : pas de set — le tick suivant sert SOLO
    svc.setActive([{ type: 'flux:q0', cfg: {}, visible: true }]);
    cols.rev = 2;
    const out = reg['flux:q0'].compute(cols, {});
    assert.ok(out && Object.keys(out).length, 'servi (solo/interp) sans set');
    assert.equal(svc.stats().setRuns, 1, 'plus AUCUN run de set après le retrait');
    // instances invisibles filtrées ; retrait TOTAL ; formes inattendues = jamais un throw
    svc.setActive([{ type: 'flux:q0', cfg: {}, visible: false }, { type: 'flux:q1', visible: false }]);
    svc.setActive([]);
    svc.setActive(null);
    svc.setActive(42);
    svc.setActive([null, 5, {}, { type: 42 }, { type: 'flux:q0', cfg: 17 }, { type: 'inconnu' }]);
    cols.rev = 3;
    assert.ok(reg['flux:q0'].compute(cols, {}), 'toujours servi après les déclarations dégénérées');
    assert.equal(svc.stats().setRuns, 1);
  } finally {
    svc.dispose();
  }
});

test('service S4 — setActive : réglages DÉCLARÉS par instance (2 cfgs du même script = 2 membres) ; cfg non-déclarée = fallback solo', async () => {
  const srcK = 'k = input(10, 2..30)\nplot sma(close, k)';
  const srcB = 'plot ema(close, 12)';
  const knobId = sourceToDag(srcK).dag.nodes.find((n) => n.o.op === 'input').id;
  const kKey = 'k' + knobId;
  const hive = mkHive(0x5501);
  let repaints = 0;
  const svc = createFluxService({
    transport: directTransport(), idb: null,
    fleet: { enabled: true, workers: 4, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor },
    repaint: () => { repaints++; },
  });
  const ref = createFluxService({ transport: directTransport(), idb: null, fleet: { enabled: false, workers: 1 } });
  try {
    const reg = {}, regRef = {};
    assert.ok(svc.register(reg, srcK, { id: 'k' }).ok);
    assert.ok(svc.register(reg, srcB, { id: 'b' }).ok);
    assert.ok(ref.register(regRef, srcK, { id: 'k' }).ok);
    assert.ok(ref.register(regRef, srcB, { id: 'b' }).ok);
    // 2 instances du MÊME script à réglages ≠ (7 et 9) + un 2e script : 3 membres déclarés
    svc.setActive([
      { type: 'flux:k', cfg: { [kKey]: 7 }, visible: true },
      { type: 'flux:k', cfg: { [kKey]: 9 }, visible: true },
      { type: 'flux:b', cfg: {}, visible: true },
    ]);
    await svc.whenIdle();
    const cols = mkHostCols(180, 0x5502);
    const m7 = reg['flux:k'].compute(cols, { [kKey]: 7 });
    const m9 = reg['flux:k'].compute(cols, { [kKey]: 9 });
    const mb = reg['flux:b'].compute(cols, {});
    assert.equal(svc.stats().setRuns, 1, 'les 3 pulls du tick (2 cfgs + 2e script) mutualisés sur UN run de set');
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 1);
    assert.equal(repaints, 1);
    const f7 = reg['flux:k'].compute(cols, { [kKey]: 7 });
    const f9 = reg['flux:k'].compute(cols, { [kKey]: 9 });
    const fb = reg['flux:b'].compute(cols, {});
    assert.equal(svc.stats().fleetServes, 3, 'les 3 membres servis du memo flotte');
    await ref.whenIdle();
    const colsRef = mkHostCols(180, 0x5502);
    assertOutExact(f7, regRef['flux:k'].compute(colsRef, { [kKey]: 7 }), 'membre k=7');
    assertOutExact(f9, regRef['flux:k'].compute(colsRef, { [kKey]: 9 }), 'membre k=9');
    assertOutExact(fb, regRef['flux:b'].compute(colsRef, {}), 'membre b');
    assertOutExact(m7, f7, 'mono ≡ flotte (k=7)');
    assertOutExact(m9, f9, 'mono ≡ flotte (k=9)');
    assertOutExact(mb, fb, 'mono ≡ flotte (b)');
    // une cfg NON déclarée (édition de knob pas encore re-déclarée) : manque le set, sert quand même
    cols.rev = 2;
    const m21 = reg['flux:k'].compute(cols, { [kKey]: 21 });
    assert.ok(m21 && Object.keys(m21).length, 'cfg hors set : servie (solo/interp), jamais un trou');
    const colsRef2 = mkHostCols(180, 0x5502);
    colsRef2.rev = 2;
    assertOutExact(m21, regRef['flux:k'].compute(colsRef2, { [kKey]: 21 }), 'cfg hors set byte-exacte');
  } finally {
    svc.dispose();
    ref.dispose();
  }
});

test('service S4 — TEMPÊTE d\'éditions (revue passe-1 MED) : le cache de sets est BORNÉ (LRU), l\'ensemble ACTIF jamais évincé', async () => {
  const srcK = 'k = input(10, 2..30)\nplot sma(close, k)';
  const srcB = 'plot ema(close, 12)';
  const knobId = sourceToDag(srcK).dag.nodes.find((n) => n.o.op === 'input').id;
  const kKey = 'k' + knobId;
  const hive = mkHive(0x5601);
  let repaints = 0;
  const svc = createFluxService({
    transport: directTransport(), idb: null,
    fleet: { enabled: true, workers: 2, thresholdCu: 0, batchTimeoutMs: 10_000, WorkerCtor: hive.Ctor },
    repaint: () => { repaints++; },
  });
  try {
    const reg = {};
    assert.ok(svc.register(reg, srcK, { id: 'k' }).ok);
    assert.ok(svc.register(reg, srcB, { id: 'b' }).ok);
    // le drag de knob : 12 valeurs transitoires — 12 ensembles co-actifs distincts déclarés
    for (let v = 2; v <= 13; v++) {
      svc.setActive([
        { type: 'flux:k', cfg: { [kKey]: v }, visible: true },
        { type: 'flux:b', cfg: {}, visible: true },
      ]);
    }
    await svc.whenIdle();
    assert.ok(svc.stats().setEntries <= 8, `SetEntry retenues bornées LRU (${svc.stats().setEntries} ≤ 8) — jamais une croissance à vie`);
    // l'ensemble ACTIF (dernier déclaré, k=13) reste pleinement servi par la flotte :
    // récence rafraîchie à chaque pull ⇒ jamais évincé sous les pulls du chart
    const cols = mkHostCols(150, 0x5602);
    reg['flux:k'].compute(cols, { [kKey]: 13 });
    reg['flux:b'].compute(cols, {});
    await svc.whenIdle(); // règlement du lot du tick
    reg['flux:k'].compute(cols, { [kKey]: 13 });
    reg['flux:b'].compute(cols, {});
    assert.equal(svc.stats().fleetServes, 2, 'l\'ensemble actif sert du memo flotte après la tempête');
    assert.equal(repaints >= 1, true, 'le règlement a poussé son repaint');
    assert.ok(svc.stats().setEntries <= 8, 'la borne tient aussi après les pulls');
    // un ensemble ÉVINCÉ re-déclaré : se re-kicke et RE-SERT (self-healing, jamais un trou)
    svc.setActive([
      { type: 'flux:k', cfg: { [kKey]: 2 }, visible: true },
      { type: 'flux:b', cfg: {}, visible: true },
    ]);
    await svc.whenIdle();
    cols.rev = 2;
    const out = reg['flux:k'].compute(cols, { [kKey]: 2 });
    assert.ok(out && Object.keys(out).length, 'ensemble ré-acquis servi (set/solo/interp — total)');
  } finally {
    svc.dispose();
  }
});

test('service S4 — TEMPÊTE de knob SOLO (même classe, pré-existant) : CfgSlots bornés LRU, la cfg active reste au chaud', async () => {
  const src = 'k = input(10, 2..40)\nplot sma(close, k)';
  const knobId = sourceToDag(src).dag.nodes.find((n) => n.o.op === 'input').id;
  const kKey = 'k' + knobId;
  const svc = createFluxService({ transport: directTransport(), idb: null, fleet: { enabled: false, workers: 1 } });
  try {
    const reg = {};
    assert.ok(svc.register(reg, src, { id: 's' }).ok);
    const cols = mkHostCols(120, 0x5701);
    // drag : 14 valeurs transitoires — chaque pull kicke la compile de SA cfg
    for (let v = 2; v <= 15; v++) reg['flux:s'].compute(cols, { [kKey]: v });
    await svc.whenIdle();
    assert.ok(svc.stats().cfgSlots <= 8, `CfgSlots bornés LRU (${svc.stats().cfgSlots} ≤ 8) — jamais une croissance à vie`);
    // la cfg FINALE (active) sert en wasm et sa récence la garde au chaud sous les pulls
    cols.rev = 2;
    const served = reg['flux:s'].compute(cols, { [kKey]: 15 });
    assert.ok(served && Object.keys(served).length);
    const missesAvant = svc.stats().runnerMisses;
    cols.rev = 3;
    reg['flux:s'].compute(cols, { [kKey]: 15 });
    assert.equal(svc.stats().runnerMisses, missesAvant, 'cfg active servie du slot wasm (récence) — pas un miss/re-kick');
    // une cfg ÉVINCÉE re-pullée : re-kick + interp sert pendant ce temps (total, self-healing)
    cols.rev = 4;
    const old = reg['flux:s'].compute(cols, { [kKey]: 2 });
    assert.ok(old && Object.keys(old).length, 'cfg évincée re-pullée : servie (interp) puis re-compilée');
  } finally {
    svc.dispose();
  }
});

test('service S4 — whenReady sous TEMPÊTE d\'acquisitions (éviction LRU) : booléen TOTAL, membres toujours servis', async () => {
  const svc = createFluxService({ transport: directTransport(), idb: null, fleet: { enabled: false, workers: 1 } });
  try {
    // le handle ATTENDU d'abord, puis 9 acquisitions qui poussent la LRU pendant sa compile
    const A = { source: 'plot ema(close, 9)' };
    const B = { source: 'plot sma(volume, 14)' };
    const h = svc.acquireSet([A, B]);
    const storm = [];
    for (let v = 0; v < 9; v++) storm.push(svc.acquireSet([{ source: `plot sma(close, ${v + 3})` }, B]));
    const r = await h.whenReady();
    assert.equal(typeof r, 'boolean', 'whenReady rend TOUJOURS un booléen (jamais un hang/throw sous éviction)');
    await svc.whenIdle();
    // quel que soit le verdict (récence ré-ancrée ⇒ true attendu ; false = contrat respecté),
    // les membres SERVENT : le chemin runnerFor re-kicke une base évincée et sert solo/interp
    const dags = [sourceToDag(A.source).dag, sourceToDag(B.source).dag];
    const data = mkSetData(120, 0x5801);
    const served = [h.runnerFor(0)(dags[0], data, new Map(), 'k', { rev: 1, cols: {} }), h.runnerFor(1)(dags[1], data, new Map(), 'k', { rev: 1, cols: {} })];
    await svc.whenIdle();
    const again = [h.runnerFor(0)(dags[0], data, new Map(), 'k', { rev: 2, cols: {} }), h.runnerFor(1)(dags[1], data, new Map(), 'k', { rev: 2, cols: {} })];
    assert.ok((served[0] || again[0]) && (served[1] || again[1]), 'membres servis pendant/après la tempête (self-healing)');
    assert.ok(svc.stats().setEntries <= 8, 'la borne LRU tient sous la tempête d\'acquisitions');
  } finally {
    svc.dispose();
  }
});

test('service S4 — règlement TRANSITOIRE d\'un slot ÉVINCÉ (revue passe-3) : le slot NEUF sous la même clé SURVIT', async () => {
  const src = 'k = input(10, 2..40)\nplot sma(close, k)';
  const knobId = sourceToDag(src).dag.nodes.find((n) => n.o.op === 'input').id;
  const kKey = 'k' + knobId;
  // transport : la PREMIÈRE compile (la cfg par défaut, kickée par register) reste EN VOL
  // derrière un portillon puis se règle TRANSITOIRE (mort de worker) ; toutes les autres
  // compilent réellement (handleCompile direct).
  let releaseFirst;
  const firstGate = new Promise((r) => { releaseFirst = r; });
  let first = true;
  const t = async (req) => {
    if (first) {
      first = false;
      await firstGate;
      return { reqId: 1, ok: false, error: 'worker de compilation indisponible', transient: true };
    }
    return handleCompile({ ...req, reqId: 1 });
  };
  const svc = createFluxService({ transport: t, idb: null, fleet: { enabled: false, workers: 1 } });
  try {
    const reg = {};
    assert.ok(svc.register(reg, src, { id: 's' }).ok); // kicke la cfg par défaut (k=10) → EN VOL, portillon fermé
    const cols = mkHostCols(120, 0x5901);
    // tempête : 9 autres cfgs — le slot par défaut PENDING est évincé de la LRU pendant son vol
    for (let v = 2; v <= 10; v++) { if (v !== 10) reg['flux:s'].compute(cols, { [kKey]: v }); }
    // re-pull de la cfg par défaut : un slot NEUF est kické sous la MÊME clé, compile réelle
    reg['flux:s'].compute(cols, { [kKey]: 10 });
    // borne : attendre que le slot neuf soit prêt et SERVE en wasm (memHits croît) — drains bornés
    const memBefore = svc.stats().memHits;
    for (let i = 0; i < 100 && svc.stats().memHits === memBefore; i++) {
      await new Promise((r) => setTimeout(r, 0));
      cols.rev++;
      reg['flux:s'].compute(cols, { [kKey]: 10 });
    }
    assert.ok(svc.stats().memHits > memBefore, 'le slot NEUF (même clé que l\'évincé) sert en wasm');
    // le règlement TARDIF de l'orphelin (transitoire) NE DOIT PAS effacer le slot neuf
    releaseFirst();
    await svc.whenIdle();
    const memAvant = svc.stats().memHits;
    const missesAvant = svc.stats().runnerMisses;
    cols.rev++;
    reg['flux:s'].compute(cols, { [kKey]: 10 });
    assert.equal(svc.stats().memHits, memAvant + 1, 'le slot neuf SURVIT au règlement de l\'orphelin (delete par IDENTITÉ, jamais par clé)');
    assert.equal(svc.stats().runnerMisses, missesAvant, 'aucun miss/re-kick : la cfg active n\'a jamais disparu');
  } finally {
    svc.dispose();
  }
});

test('service S4 — set MIXTE time/non-time (revue passe-4 MED) : la mutualisation sert les VRAIS temps quel que soit l\'ordre de pull', async () => {
  // le bug : data.time dépendait du usesTime PAR-DEF — un membre non-time pullé en PREMIER
  // faisait tourner le module MERGÉ avec time=0 ⇒ la tranche du membre time-using était
  // silencieusement corrompue (ordre-dépendant). Witness : `plot time` (epoch f32) — zéros
  // avec le bug, ~1.7e9 sans. Chemin PROD complet (register → setActive → compute), les 2 ordres.
  const nonTime = 'plot ema(close, 9)';
  const timeUser = 'plot time / time'; // ratio adimensionnel traçable — witness : 1 partout (bug ⇒ 0/0 = NaN)
  for (const firstPull of ['nonTime', 'timeUser']) {
    const svc = createFluxService({ transport: directTransport(), idb: null, fleet: { enabled: false, workers: 1 } });
    const ref = createFluxService({ transport: directTransport(), idb: null, fleet: { enabled: false, workers: 1 } });
    try {
      const reg = {}, regRef = {};
      assert.ok(svc.register(reg, nonTime, { id: 'nt' }).ok);
      assert.ok(svc.register(reg, timeUser, { id: 'tu' }).ok);
      assert.ok(ref.register(regRef, nonTime, { id: 'nt' }).ok);
      assert.ok(ref.register(regRef, timeUser, { id: 'tu' }).ok);
      svc.setActive([{ type: 'flux:nt', cfg: {}, visible: true }, { type: 'flux:tu', cfg: {}, visible: true }]);
      await svc.whenIdle();
      await ref.whenIdle();
      const timeAt = (i) => 1700000000 + i * 60;
      const cols = { ...mkHostCols(140, 0x5a01), timeAt };
      const colsRef = { ...mkHostCols(140, 0x5a01), timeAt };
      const order = firstPull === 'nonTime' ? ['flux:nt', 'flux:tu'] : ['flux:tu', 'flux:nt'];
      const out = {};
      for (const t of order) out[t] = reg[t].compute(cols, {});
      assert.equal(svc.stats().setRuns, 1, `[${firstPull} d'abord] tick mutualisé sur UN run de set`);
      // la référence SOLO (jamais de set) — la vérité byte du membre time-using
      const wantedTu = regRef['flux:tu'].compute(colsRef, {});
      const wantedNt = regRef['flux:nt'].compute(colsRef, {});
      assertOutExact(out['flux:tu'], wantedTu, `[${firstPull} d'abord] membre time-using ≡ solo`);
      assertOutExact(out['flux:nt'], wantedNt, `[${firstPull} d'abord] membre non-time ≡ solo`);
      const tuCol = out['flux:tu'][Object.keys(out['flux:tu'])[0]];
      assert.equal(tuCol[0], 1, `[${firstPull} d'abord] time/time = 1 (le bug servait 0/0 = NaN)`);
    } finally {
      svc.dispose();
      ref.dispose();
    }
  }
});

test('service S4 — set MIXTE time/non-time sur la FLOTTE : memo ≡ solo (les vrais temps traversent le lot)', async () => {
  const sources = ['plot ema(close, 9)', 'plot time / time'];
  const hive = mkHive(0x5b01);
  const { svc, ref, state, defs, defsRef, ready } = s4Rig(sources, hive);
  try {
    await ready();
    await svc.whenIdle();
    await ref.whenIdle();
    const timeAt = (i) => 1700000000 + i * 60;
    const cols = { ...mkHostCols(160, 0x5b02), timeAt };
    // l'ordre du bug : le membre NON-time pull en premier (son data mutualisé porte time)
    defs[0].compute(cols, {});
    defs[1].compute(cols, {});
    await svc.whenIdle(); // règlement du lot → drops → repaint
    assert.equal(state.repaints, 1);
    const viaFleet = defs.map((d) => d.compute(cols, {}));
    assert.equal(svc.stats().fleetServes, 2, 'les 2 membres servis du memo flotte');
    const colsRef = { ...mkHostCols(160, 0x5b02), timeAt };
    const wanted = defsRef.map((d) => d.compute(colsRef, {}));
    for (let i = 0; i < 2; i++) assertOutExact(viaFleet[i], wanted[i], `flotte mixte membre ${i}`);
    const tuCol = viaFleet[1][Object.keys(viaFleet[1])[0]];
    assert.equal(tuCol[0], 1, `le memo flotte porte les VRAIS temps — time/time = 1 (bug ⇒ NaN)`);
  } finally {
    svc.dispose();
    ref.dispose();
  }
});

test('service S4 — lot réglé sur un tick PÉRIMÉ (rev-live) : ni drop ni repaint gaspillés ; le tick courant reprend', async () => {
  const sources = ['plot ema(close, 9)', 'plot sma(volume, 14)'];
  const hive = mkHive(0x5c01);
  const { svc, ref, state, defs, ready } = s4Rig(sources, hive);
  try {
    await ready();
    await svc.whenIdle();
    const cols = mkHostCols(150, 0x5c02);
    defs.forEach((d) => d.compute(cols, {})); // tick rev=1 : mono sert, le lot part
    cols.rev = 2;                             // le tick VIT pendant le vol (mutation host)
    await svc.whenIdle();                     // règlement : le lot rev=1 est PÉRIMÉ
    assert.equal(svc.stats().fleetRuns, 1, 'le lot a bien abouti (memo posé)');
    assert.equal(state.repaints, 0, 'tick périmé ⇒ AUCUN repaint (full-render gaspillé éliminé — revue passe-1)');
    assert.equal(svc.stats().fleetServes, 0, 'le memo périmé ne sert jamais (clé stricte)');
    // le tick COURANT (rev=2) reprend le cycle complet : lot → push → memo sert
    defs.forEach((d) => d.compute(cols, {}));
    await svc.whenIdle();
    assert.equal(svc.stats().fleetRuns, 2, 'le lot du tick courant aboutit');
    assert.equal(state.repaints, 1, 'et pousse SON repaint');
    defs.forEach((d) => d.compute(cols, {}));
    assert.equal(svc.stats().fleetServes, sources.length, 'le memo du tick courant sert');
  } finally {
    svc.dispose();
    ref.dispose();
  }
});

// ── Q2 : cache de MODULES in-process (P1.4) ──────────────────────────────────

test('service — Q2 : UN seul WebAssembly.Module par artefact (session IDB), live-attach servi du cache', async () => {
  const idb = new IDBFactory();
  const src = 'plot sma(close, input(9, 2..30))';
  const svc1 = createFluxService({ transport: directTransport(), idb });
  const reg1 = {};
  svc1.register(reg1, src, { id: 'q2a' });
  await svc1.whenIdle();
  svc1.dispose();
  // session 2 : compter les CONSTRUCTIONS RÉELLES de WebAssembly.Module pendant tout le flux
  const RealModule = WebAssembly.Module;
  const RealCompile = WebAssembly.compile;
  let constructions = 0;
  // la couture compte LES DEUX API de compilation : le constructeur sync (gate, worker)
  // ET WebAssembly.compile async (P3.4 — le chemin IDB compile hors-gel désormais)
  WebAssembly.Module = class extends RealModule { constructor(b) { constructions++; super(b); } };
  WebAssembly.compile = (b) => { constructions++; return RealCompile.call(WebAssembly, b); };
  try {
    const svc2 = createFluxService({ transport: directTransport(), idb });
    const reg2 = {};
    const r = svc2.register(reg2, src, { id: 'q2a' });
    assert.ok(r.ok);
    await svc2.whenIdle();
    assert.equal(svc2.stats().idbHits, 1, 'artefact revenu du disque');
    assert.equal(constructions, 1, 'le Module est compilé UNE fois au hit IDB');
    // l'attache LIVE ré-instancie depuis le CACHE (Module chaud) — zéro compile en plus
    const def = reg2[r.types[0]];
    const sp = def.live.make(def.defaults);
    assert.ok(sp, 'live prêt (slot ready)');
    assert.equal(constructions, 1, 'live-attach : AUCUNE recompilation de Module');
    assert.equal(svc2.stats().moduleCacheHits, 1, 'le hit du cache de modules est compté');
    svc2.dispose();
  } finally {
    WebAssembly.Module = RealModule;
    WebAssembly.compile = RealCompile;
  }
});

test('service — Q2 : étage modules AVANT IDB (ré-acquisition post-éviction SetEntry) + borne LRU', async () => {
  // 9 sets acquis (MAX_SET_ENTRIES=8) ⇒ le 1er est évincé ; sa ré-acquisition doit servir
  // du CACHE DE MODULES (zéro transport, zéro Module recompilé) — l'étage avant IDB.
  const mkMembers = (i) => [{ source: `plot sma(close, ${5 + i})` }, { source: `plot ema(close, ${3 + i})` }];
  const svc = createFluxService({ transport: directTransport(), idb: null }); // idb NULL : l'étage modules porte seul
  const first = svc.acquireSet(mkMembers(0));
  assert.equal(await first.whenReady(), true);
  const c0 = svc.stats().compiles;
  for (let i = 1; i <= 8; i++) assert.equal(await svc.acquireSet(mkMembers(i)).whenReady(), true, `set ${i}`);
  // ré-acquisition du 1er (évincé des SetEntries mais PAS du cache de modules)
  const again = svc.acquireSet(mkMembers(0));
  assert.equal(await again.whenReady(), true);
  assert.equal(svc.stats().compiles, c0 + 8, 'ré-acquisition : AUCUNE compile en plus');
  assert.ok(svc.stats().moduleCacheHits >= 1, 'servie par l\'étage modules');
  svc.dispose();
  // borne LRU : cap 1 ⇒ après l'éviction MEM (9 sets > MAX_SET_ENTRIES=8, comme la jambe
  // ci-dessus) le 1er set est AUSSI évincé du cache de modules ⇒ la ré-acquisition
  // RE-TRANSPORTE — le contraste avec le cap par défaut, où elle servait du cache
  const svc2 = createFluxService({ transport: directTransport(), idb: null, moduleCacheCap: 1 });
  for (let i = 0; i <= 8; i++) assert.equal(await svc2.acquireSet(mkMembers(i)).whenReady(), true, `cap1 set ${i}`);
  const c2 = svc2.stats().compiles;
  assert.equal(await svc2.acquireSet(mkMembers(0)).whenReady(), true);
  assert.equal(svc2.stats().compiles, c2 + 1, 'cap 1 : l\'évincé recompile (LRU réelle)');
  assert.equal(svc2.stats().moduleCacheHits, 0, 'cap 1 : jamais servi de l\'étage modules');
  svc2.dispose();
});

test('service — Q2 : récence LRU au GET (un hit rafraîchit l\'entrée — pas un FIFO)', async () => {
  // Revue A mutant e : sans la ré-insertion de récence dans modCacheGet, le cache devient
  // FIFO — indiscernable des tests cap-défaut (aucune éviction) et cap-1 (récence sans
  // objet). Séquence distinguante à divergence d'UNE position (cap 9, MAX_SET_ENTRIES=8,
  // idb null) : T0+F1..F7 compilés (cache = les 8), F8 évince la SetEntry de T0 (cache = 9
  // = cap, T0 encore dedans), la ré-acquisition de T0 passe par modCacheGet (HIT) et le
  // REMONTE en MRU — ordre correct [F1..F8,T0], ordre mutant-FIFO [T0,F1..F8]. L'insert
  // suivant (X) évince la tête : F1 (correct) vs T0 (mutant). SONDE : ré-acquérir F1
  // (SetEntry morte) — correct = MISS (recompile, hits inchangés) ; mutant = HIT.
  const mkMembers = (i) => [{ source: `plot wma(close, ${5 + i})` }, { source: `plot rsi(close, ${3 + i})` }];
  const svc = createFluxService({ transport: directTransport(), idb: null, moduleCacheCap: 9 });
  for (let i = 0; i <= 7; i++) assert.equal(await svc.acquireSet(mkMembers(i)).whenReady(), true, `set ${i}`); // T0=set0, F1..F7
  assert.equal(await svc.acquireSet(mkMembers(8)).whenReady(), true, 'F8'); // évince la SetEntry T0
  const c9 = svc.stats().compiles;
  assert.equal(await svc.acquireSet(mkMembers(0)).whenReady(), true, 're-T0'); // GET → HIT + récence
  assert.equal(svc.stats().compiles, c9, 're-T0 : zéro compile (hit du cache de modules)');
  assert.equal(svc.stats().moduleCacheHits, 1, 're-T0 : hit compté');
  assert.equal(await svc.acquireSet(mkMembers(9)).whenReady(), true, 'X'); // 10e module : évince la tête LRU
  const c10 = svc.stats().compiles;
  assert.equal(c10, c9 + 1, 'X compile');
  assert.equal(await svc.acquireSet(mkMembers(1)).whenReady(), true, 'sonde F1'); // SetEntry F1 évincée depuis
  assert.equal(svc.stats().compiles, c10 + 1, 'sonde F1 : MISS ⇒ recompile — F1 était la tête LRU (T0 rafraîchi a survécu)');
  assert.equal(svc.stats().moduleCacheHits, 1, 'sonde F1 : aucun hit en plus (un FIFO l\'aurait servie)');
  svc.dispose();
});

test('service — Q2 : intégrité IDB différée — sha mismatch ET record pré-Q2 ⇒ ÉVICTION hors chemin critique', async () => {
  const src = 'plot ema(close, 7)';
  for (const forge of ['mismatch', 'legacy']) {
    const idb = new IDBFactory();
    const svc1 = createFluxService({ transport: directTransport(), idb });
    const reg1 = {};
    svc1.register(reg1, src, { id: 'q2c' });
    await svc1.whenIdle();
    svc1.dispose();
    // forger le record : sha faux (corruption silencieuse) OU champ absent (record pré-Q2)
    const db = await new Promise((res) => { const r = idb.open('flux-wasm', 1); r.onsuccess = () => res(r.result); });
    const keys = await new Promise((res) => { const tx = db.transaction('modules', 'readonly').objectStore('modules').getAllKeys(); tx.onsuccess = () => res(tx.result); });
    assert.equal(keys.length, 1);
    const rec = await new Promise((res) => { const tx = db.transaction('modules', 'readonly').objectStore('modules').get(keys[0]); tx.onsuccess = () => res(tx.result); });
    assert.ok(typeof rec.bytesSha === 'string' && rec.bytesSha.length === 64, 'le record porte bytesSha à l\'écriture');
    const forged = { ...rec };
    if (forge === 'mismatch') forged.bytesSha = 'deadbeef'.repeat(8);
    else delete forged.bytesSha;
    await new Promise((res) => { const tx = db.transaction('modules', 'readwrite').objectStore('modules').put(forged, keys[0]); tx.onsuccess = () => res(undefined); });
    db.close();
    // session 2 : le hit SERT (hors chemin critique) mais la vérification différée ÉVINCE
    const svc2 = createFluxService({ transport: directTransport(), idb });
    const reg2 = {};
    svc2.register(reg2, src, { id: 'q2c' });
    await svc2.whenIdle();
    assert.equal(svc2.stats().idbHits, 1, `${forge} : le hit sert d'abord (différé ≠ bloquant)`);
    assert.equal(svc2.stats().integrityEvictions, 1, `${forge} : éviction comptée`);
    svc2.dispose();
    // le record est PARTI : la session 3 recompile
    const t3 = directTransport();
    const svc3 = createFluxService({ transport: t3, idb });
    const reg3 = {};
    svc3.register(reg3, src, { id: 'q2c' });
    await svc3.whenIdle();
    assert.equal(t3.counters.calls, 1, `${forge} : le record évincé force la recompile`);
    svc3.dispose();
  }
});

// ── P2.12 (Slice F) : transport du Module — le main n'en compile AUCUN ──────────────────
// La réponse de compile porte LE Module de l'instance gatée (clone structuré : NativeModule
// V8 partagé, code TurboFan de la gate compris) ; le service le préfère aux octets. Preuve
// par compteur RÉEL de constructions (patron Q2) : sur le chemin compile-frais, TOUTES les
// constructions de Module ont lieu côté « worker » (ici in-thread : la gate) — ZÉRO au
// service. Les octets restent portés (provenance, IDB).
test('service — P2.12 : la réponse transporte le Module de la gate, le service ne compile RIEN', async () => {
  const src = 'plot ema(close, input(12, 2..50))';
  const RealModule = WebAssembly.Module;
  const RealCompile = WebAssembly.compile;
  // revue F1-A : compter LES DEUX API — un service qui ignore res.module retombe sur
  // WebAssembly.compile (P3.4), invisible à un compteur constructeur-seul ; la preuve
  // « zéro compile post-réponse » doit couvrir sync ET async. MUTANT M-F1a (l.726
  // `res.module ??` retiré) : TUÉ ici (compiles post-réponse > gate), RESTAURÉ.
  let constructions = 0;
  let gateConstructions = -1;
  WebAssembly.Module = class extends RealModule { constructor(b) { constructions++; super(b); } };
  WebAssembly.compile = (b) => { constructions++; return RealCompile.call(WebAssembly, b); };
  try {
    const t = directTransport();
    const wrapped = async (req) => {
      const res = await t(req);
      gateConstructions = constructions; // tout ce qui précède = côté compile/gate
      assert.ok(res.ok && res.module instanceof RealModule, 'la réponse porte module (P2.12)');
      return res;
    };
    const svc = createFluxService({ transport: wrapped });
    const reg = {};
    const r = svc.register(reg, src, { id: 'p212' });
    assert.ok(r.ok);
    await svc.whenIdle();
    assert.ok(gateConstructions >= 1, 'la gate a compilé au moins un Module (côté worker)');
    assert.equal(constructions, gateConstructions, 'service : ZÉRO compile post-réponse, sync OU async (le transporté sert)');
    // l'attache LIVE aussi (cache Q2 alimenté par le Module transporté)
    const def = reg[r.types[0]];
    const sp = def.live.make(def.defaults);
    assert.ok(sp, 'live prêt');
    assert.equal(constructions, gateConstructions, 'live-attach : toujours zéro compile au main');
    svc.dispose();
  } finally {
    WebAssembly.Module = RealModule;
    WebAssembly.compile = RealCompile;
  }
});

// ── P3.4 (Slice F) : le main ne compile JAMAIS en SYNC — la distinction sync/async est
// PINNÉE (revue F1-A : la couture Q2 fusionne les deux API en un compteur, un revert de
// safeModuleAsync vers le constructeur sync restait vert — gel main 5-30 ms non gardé).
// Deux jambes : (1) chemin IDB = async exclusivement ; (2) attache live sous ÉVICTION du
// modCache = zéro compile TOUT COURT (slot.mod.wasmModule, P2.12, sert).
// MUTANT M-F1b (safeModuleAsync → constructeur sync) : TUÉ jambe 1 (ctorSync=1), RESTAURÉ.
// MUTANT M-F1c (attache live : revert branche octets sur miss) : TUÉ jambe 2, RESTAURÉ.
test('service — P3.4 : IDB compile en ASYNC jamais sync ; attache live sous éviction = zéro compile', async () => {
  const src = 'plot sma(close, input(9, 2..30))';
  const RealModule = WebAssembly.Module;
  const RealCompile = WebAssembly.compile;
  let ctorSync = 0, compAsync = 0;
  WebAssembly.Module = class extends RealModule { constructor(b) { ctorSync++; super(b); } };
  WebAssembly.compile = (b) => { compAsync++; return RealCompile.call(WebAssembly, b); };
  try {
    // ── jambe 1 : hit IDB (session 2) — la seule compile service est WebAssembly.compile
    const idb = new IDBFactory();
    const svc1 = createFluxService({ transport: directTransport(), idb });
    svc1.register({}, src, { id: 'p34' });
    await svc1.whenIdle();
    svc1.dispose();
    ctorSync = 0; compAsync = 0; // ne compter QUE la session 2 (zéro transport : idbHits=1)
    const svc2 = createFluxService({ transport: directTransport(), idb });
    const reg2 = {};
    const r2 = svc2.register(reg2, src, { id: 'p34' });
    assert.ok(r2.ok);
    await svc2.whenIdle();
    assert.equal(svc2.stats().idbHits, 1, 'artefact revenu du disque');
    assert.equal(compAsync, 1, 'P3.4 : le chemin IDB compile via WebAssembly.compile (hors-gel)');
    assert.equal(ctorSync, 0, 'P3.4 : JAMAIS le constructeur sync au main');
    svc2.dispose();
    // ── jambe 2 : éviction du modCache (cap=1) — le 1er make live d'une cfg dont le Module
    // est évincé attache depuis slot.mod.wasmModule : zéro compile, sync comme async
    const t = directTransport();
    const svc3 = createFluxService({ transport: t, moduleCacheCap: 1 });
    const reg3 = {};
    const r3 = svc3.register(reg3, src, { id: 'p34b' });
    assert.ok(r3.ok);
    const def = reg3[r3.types[0]];
    await svc3.whenIdle();
    const kId = Object.keys(def.defaults)[0];
    def.live.make({ [kId]: 10 }); await svc3.whenIdle(); // cfg A prête (Module A au cache)
    def.live.make({ [kId]: 20 }); await svc3.whenIdle(); // cfg B compile ⇒ ÉVINCE A (cap 1)
    ctorSync = 0; compAsync = 0;
    const sp = def.live.make({ [kId]: 10 }); // 1er attach RÉEL de A : modCache miss
    assert.ok(sp, 'live A prêt malgré l\'éviction');
    assert.equal(svc3.stats().moduleCacheHits, 0, 'le miss est réel (A évincé, jamais servi du cache)');
    assert.equal(ctorSync, 0, 'éviction : PAS de constructeur sync au main (P3.4)');
    assert.equal(compAsync, 0, 'éviction : pas non plus d\'async — le Module du slot (P2.12) sert');
    svc3.dispose();
  } finally {
    WebAssembly.Module = RealModule;
    WebAssembly.compile = RealCompile;
  }
});

// ── P3.5 (Slice F) : POOL de compile-workers — lazy, croissance sur contention ──────────
// Politique verrouillée : (1) charge séquentielle = UN worker vivant réutilisé (zéro heap
// binaryen gratuit) ; (2) burst = croissance jusqu'au cap, jobs distribués ; (3) routage
// des réponses par reqId (l'ordre d'arrivée est libre) ; (4) l'erreur d'UN worker n'échoue
// que SES requêtes (les autres continuent, le slot respawne à la demande) ; (5) l'idle
// termine le POOL ENTIER ; (6) dispose règle tout et interdit le respawn.
// MUTANT M-F2b (pick : `bestLive >= 0` avant le slot froid — plus de croissance, tout
// s'empile sur w0) : TUÉ (jambe burst : spawned reste 1), RESTAURÉ.

function mkCompileHive() {
  const spawned = [];
  class W {
    constructor(url) { this.url = String(url); this.onmessage = null; this.onerror = null; this.posted = []; this.dead = false; spawned.push(this); }
    postMessage(msg) { this.posted.push(msg); }
    terminate() { this.dead = true; }
    /** répond au k-ième message posté (contrôle total de l'ordre par le test). */
    reply(k, over) { const m = this.posted[k]; this.onmessage?.({ data: { reqId: m.reqId, ok: false, error: 'contrôlé', transient: true, ...over } }); }
  }
  return { W, spawned };
}
const POOL_URL = new URL('file:///pool-test.js');

test('transport P3.5 — pool lazy : séquentiel = 1 worker réutilisé ; burst = croissance au cap ; routage par reqId', async () => {
  const { W, spawned } = mkCompileHive();
  const t = workerTransport(POOL_URL, 60_000, 90_000, 3, W);
  // séquentiel : A spawne w0, B (post-règlement) RÉUTILISE w0 au repos
  const pA = t({ source: 'A' });
  assert.equal(spawned.length, 1, 'A : un seul worker');
  spawned[0].reply(0, { error: 'rA' });
  assert.equal((await pA).error, 'rA');
  const pB = t({ source: 'B' });
  assert.equal(spawned.length, 1, 'B séquentiel : le worker vivant au repos sert — AUCUN spawn');
  spawned[0].reply(1, { error: 'rB' });
  assert.equal((await pB).error, 'rB');
  // burst : C/D/E sans règlement — croissance à 3, un job chacun
  const pC = t({ source: 'C' }), pD = t({ source: 'D' }), pE = t({ source: 'E' });
  assert.equal(spawned.length, 3, 'burst de 3 : le pool grandit au cap');
  assert.deepEqual(spawned.map((w) => w.posted.length), [3, 1, 1], 'C sur w0 (2 réglés avant), D/E sur w1/w2 froids');
  // routage : réponses dans le DÉSORDRE (E, C, D) — chaque promesse reçoit LA sienne
  spawned[2].reply(0, { error: 'rE' });
  spawned[0].reply(2, { error: 'rC' });
  spawned[1].reply(0, { error: 'rD' });
  assert.equal((await pE).error, 'rE');
  assert.equal((await pC).error, 'rC');
  assert.equal((await pD).error, 'rD');
  t.dispose();
});

test('transport P3.5 — l\'erreur d\'UN worker n\'échoue que SES requêtes ; le slot mort respawne à la demande', async () => {
  const { W, spawned } = mkCompileHive();
  const t = workerTransport(POOL_URL, 60_000, 90_000, 2, W);
  const pA = t({ source: 'A' }), pB = t({ source: 'B' }); // A sur w0, B sur w1 (contention)
  assert.equal(spawned.length, 2);
  spawned[0].onerror();
  const rA = await pA;
  assert.equal(rA.ok, false);
  assert.equal(rA.transient, true, 'A : transitoire (re-kickable), jamais mémoïsé comme un rejet de gate');
  assert.ok(spawned[0].dead, 'w0 terminé');
  spawned[1].reply(0, { error: 'rB' });
  assert.equal((await pB).error, 'rB', 'B (autre slot) NON affecté par la mort de w0');
  // le slot mort respawne à la demande (w1 vivant mais occupé ? non — au repos : réutilisé)
  const pC = t({ source: 'C' });
  assert.equal(spawned.length, 2, 'C : w1 au repos sert (pas de spawn)');
  const pD = t({ source: 'D' }); // w1 occupé + slot 0 froid ⇒ respawn
  assert.equal(spawned.length, 3, 'D : le slot mort respawne sous contention');
  spawned[1].reply(1, {}); spawned[2].reply(0, {});
  await pC; await pD;
  t.dispose();
});

test('transport P3.5 — idle : le POOL ENTIER termine ; dispose : tout réglé, respawn interdit', async () => {
  const { W, spawned } = mkCompileHive();
  const t = workerTransport(POOL_URL, 5, 90_000, 2, W); // idle 5 ms
  const pA = t({ source: 'A' }), pB = t({ source: 'B' });
  spawned[0].reply(0, {}); spawned[1].reply(0, {});
  await pA; await pB;
  await new Promise((r) => setTimeout(r, 25));
  assert.ok(spawned[0].dead && spawned[1].dead, 'idle : les DEUX workers terminés');
  const pC = t({ source: 'C' }); // respawn frais post-idle
  assert.equal(spawned.length, 3, 'post-idle : respawn à la demande');
  spawned[2].reply(0, {});
  await pC;
  // dispose : une requête en vol est réglée en transitoire, puis plus AUCUN spawn
  const pD = t({ source: 'D' }); // w2 (respawné) au repos ⇒ RÉUTILISÉ, pas de 4e spawn
  assert.equal(spawned.length, 3, 'D : le worker post-idle au repos sert');
  t.dispose();
  const rD = await pD;
  assert.equal(rD.transient, true, 'dispose : le vol est réglé transitoire');
  assert.ok(spawned.every((w) => w.dead), 'dispose : tous terminés');
  const rE = await t({ source: 'E' });
  assert.equal(rE.transient, true, 'post-dispose : transitoire immédiat');
  assert.equal(spawned.length, 3, 'post-dispose : AUCUN spawn');
  t.dispose(); // idempotent
});

// revue S2-A (mutant M2a-4 SURVIVANT → verrou, garde pré-existante hors-diff) : l'idle ne
// doit JAMAIS s'armer pendant un vol — sinon une compile lente (> idleMs, ex. mergé) se
// ferait TERMINER son worker sous elle (échec transitoire à retardement, re-kick en
// boucle possible). MUTANT M2a-4 (armIdle sans la garde pending.size===0) : TUÉ, RESTAURÉ.
test('transport P3.5 — l\'idle ne s\'arme PAS tant qu\'un vol reste : le settle d\'une requête ne condamne pas l\'autre', async () => {
  const { W, spawned } = mkCompileHive();
  const t = workerTransport(POOL_URL, 10, 90_000, 2, W); // idleMs 10 ms ≪ la « compile » en vol
  const pA = t({ source: 'A' }), pB = t({ source: 'B' }); // 2 vols (contention : w0, w1)
  spawned[0].reply(0, { error: 'rA' }); // A se règle ⇒ armIdle est APPELÉ avec B encore en vol
  assert.equal((await pA).error, 'rA');
  await new Promise((r) => setTimeout(r, 45)); // ≫ idleMs
  assert.ok(!spawned[1].dead, 'le worker de B (EN VOL) survit — armIdle refuse d\'armer avec pending > 0');
  spawned[1].reply(0, { error: 'rB' });
  assert.equal((await pB).error, 'rB', 'la compile lente aboutit sur le MÊME worker');
  await new Promise((r) => setTimeout(r, 30)); // au repos : l'idle reprend ses droits
  assert.ok(spawned[1].dead, 'au repos, l\'idle termine le pool (le contraste isole la garde)');
  t.dispose();
});

// revue F2-A (mutant M-e SURVIVANT → verrou) : `settle` sans clearTimeout ne faisait
// AUCUN rouge — chaque compile réglée laissait un timer reqTimeoutMs (90 s réels) armé,
// la suite HANGAIT au lieu d'échouer (mal triable). Spy sur les timers globaux, signature
// de délai unique (77 777 ms) pour n'observer QUE les timers de requête de ce test.
test('transport P3.5 — settle DÉSARME le timer de timeout (mutant M-e : fuite de timers = hang, pas un rouge)', async () => {
  const { W, spawned } = mkCompileHive();
  const RealSet = globalThis.setTimeout, RealClear = globalThis.clearTimeout;
  const REQ_MS = 77_777;
  const armed = new Set();
  globalThis.setTimeout = (fn, ms, ...a) => { const id = RealSet(fn, ms, ...a); if (ms === REQ_MS) armed.add(id); return id; };
  globalThis.clearTimeout = (id) => { armed.delete(id); return RealClear(id); };
  try {
    const t = workerTransport(POOL_URL, 60_000, REQ_MS, 2, W);
    const pA = t({ source: 'A' }), pB = t({ source: 'B' });
    assert.equal(armed.size, 2, 'deux vols = deux timers de requête armés');
    spawned[0].reply(0, {}); spawned[1].reply(0, {});
    await pA; await pB;
    assert.equal(armed.size, 0, 'settle NORMAL désarme son timer (sinon : fuite, event-loop retenu 90 s par compile)');
    const pC = t({ source: 'C' });
    assert.equal(armed.size, 1);
    t.dispose();
    await pC;
    assert.equal(armed.size, 0, 'dispose désarme aussi le timer du vol');
  } finally {
    globalThis.setTimeout = RealSet;
    globalThis.clearTimeout = RealClear;
  }
});

test('service P3.5 — câblage : compileWorkers + ctor injecté, 2 registers en burst = 2 workers, compiles RÉELLES', async () => {
  // taille auto (ruling owner « 2-4, cap 2 mobile ») — la fonction pure est le contrat
  assert.equal(compilePoolSize(4), 2);
  assert.equal(compilePoolSize(7), 2);
  assert.equal(compilePoolSize(8), 4);
  assert.equal(compilePoolSize(16), 4);
  assert.equal(compilePoolSize(undefined), 2, 'navigator absent ⇒ plancher sûr');
  const spawned = [];
  // réponses RETENUES par le test (déterministe : les kicks du service traversent des
  // awaits sha/clé AVANT le transport — on draine jusqu'aux 2 posts, on assertit la
  // contention, PUIS on relâche les vraies réponses compile+gate)
  class RealW {
    constructor(url) { this.url = String(url); this.onmessage = null; this.onerror = null; this.dead = false; this.posted = []; spawned.push(this); }
    postMessage(msg) { this.posted.push(msg); }
    terminate() { this.dead = true; }
  }
  const svc = createFluxService({ idb: null, compileWorkers: 2, compileWorkerCtor: RealW });
  const reg = {};
  const r1 = svc.register(reg, 'plot ema(close, 9)', { id: 'p35a' });
  const r2 = svc.register(reg, 'plot sma(close, 14)', { id: 'p35b' }); // 2e kick même tick ⇒ contention au transport
  assert.ok(r1.ok && r2.ok);
  for (let k = 0; k < 200 && spawned.reduce((a, w) => a + w.posted.length, 0) < 2; k++) await new Promise((r) => setTimeout(r, 1));
  assert.equal(spawned.length, 2, 'burst de 2 compiles ⇒ 2 workers du pool (un job chacun)');
  assert.deepEqual(spawned.map((w) => w.posted.length), [1, 1], 'distribution 1+1, jamais 2 sur le même');
  for (const w of spawned) w.onmessage?.({ data: handleCompile(w.posted[0]) }); // le VRAI compile+gate
  await svc.whenIdle();
  assert.equal(svc.stats().compiles, 2, 'les deux compiles ont abouti (gate réelle via le pool)');
  assert.equal(svc.stats().failed, 0, 'aucun échec');
  svc.dispose();
  assert.ok(spawned.every((w) => w.dead), 'dispose du service : le pool est terminé');
});

// ── micro-item hérité du scellage F (observation S4-A) : garde moduleCacheCap non-fini ──
// Avant la garde : Math.max(1, NaN) = NaN ⇒ `size > NaN` toujours faux ⇒ l'éviction LRU
// était DÉSARMÉE en silence (croissance sans borne). Seam de test de confiance, mais la
// totalité ne coûte rien. Discriminant : 33 modules sous cap NaN — le 1er doit être ÉVINCÉ
// (retombée au défaut 32) ; sans garde il survivrait (hit). MUTANT M-P0 (revert de la
// garde) : TUÉ ici, RESTAURÉ.
test('service — Q2 : moduleCacheCap NON-FINI (forgé) retombe au défaut — l\'éviction LRU reste armée', async () => {
  const svc = createFluxService({ transport: directTransport(), idb: null, moduleCacheCap: NaN });
  const reg = {};
  const rs = [];
  for (let k = 0; k < 33; k++) {
    const r = svc.register(reg, `plot ema(close, ${k + 2})`, { id: `nf${k}` });
    assert.ok(r.ok);
    rs.push(r);
  }
  await svc.whenIdle(); // 33 compiles ⇒ 33 modCachePut ⇒ sous cap 32 (défaut), UN module est évincé
  // S6-A F1 : l'ancien discriminant (« le 1er ENREGISTRÉ est évincé ⇒ make(rs[0]) misse »)
  // était NON DÉTERMINISTE — l'ordre d'insertion LRU est l'ordre de COMPLÉTION des chaînes
  // async de compile (2 awaits crypto.subtle par tâche, flux-service:710), pas l'ordre
  // d'enregistrement (~5 % de rouge mesuré, scellage round 6). Discriminant ORDRE-INSENSIBLE :
  // make UNE fois chacun des 33 — make consulte le cache SANS re-put (le miss sert par
  // slot.mod.wasmModule, revue F1-A : zéro recompile, zéro cascade) ⇒ hits = le NOMBRE de
  // modules encore en cache = EXACTEMENT 32 sous la garde (un seul évincé, QUEL qu'il soit) ;
  // 33 sous le mutant M-P0 (size > NaN toujours faux : éviction DÉSARMÉE) ; 1 si le défaut
  // se dérègle. MUTANT M-P0 re-tué ici, RESTAURÉ.
  for (const r of rs) {
    const d = reg[r.types[0]];
    assert.ok(d.live.make(d.defaults), 'le make sert toujours (cache chaud OU slot.mod.wasmModule)');
  }
  assert.equal(svc.stats().moduleCacheHits, 32, 'cap NaN ⇒ défaut 32 ⇒ EXACTEMENT un évincé sur 33 (LRU armée, ordre-insensible)');
  svc.dispose();
});

// ── item 7 panier post-P (observation S7-A obs 1, OWNER GO 2026-07-11) : ceinture cap < 1 ──
// flux-service.ts:553 planche le cap à Math.max(1, ·) : un cap FORGÉ < 1 (ex. 0.5) est ramené à
// 1 (un module reste en cache) ; SANS le plancher, `size > 0.5` est toujours vrai ⇒ le cache
// s'auto-vide à CHAQUE put ⇒ ZÉRO module retenu (cache désactivé en silence, perf-only — le make
// sert toujours par slot.mod.wasmModule). Le plancher n'avait AUCUN kill (mutant survivant S7-A).
// Discriminant ORDRE-INSENSIBLE (leçon S6-A F1, comme la garde NON-FINI ci-dessus) : make chacun
// ⇒ hits = le NOMBRE en cache = EXACTEMENT 1 sous le plancher (quel que soit le survivant), 0 sous
// le mutant. MUTANT MI-7 (Math.max(1,·) retiré) : TUÉ ici, RESTAURÉ.
test('service — Q2 : moduleCacheCap FORGÉ < 1 (0.5) planché à 1 — le cache retient UN module (item 7 panier)', async () => {
  const svc = createFluxService({ transport: directTransport(), idb: null, moduleCacheCap: 0.5 });
  const reg = {};
  const rs = [];
  for (let k = 0; k < 4; k++) {
    const r = svc.register(reg, `plot ema(close, ${k + 2})`, { id: `cb${k}` });
    assert.ok(r.ok);
    rs.push(r);
  }
  await svc.whenIdle(); // 4 compiles ⇒ 4 modCachePut ⇒ sous le cap planché (1), 3 évincés, 1 retenu
  for (const r of rs) {
    const d = reg[r.types[0]];
    assert.ok(d.live.make(d.defaults), 'le make sert toujours (cache chaud OU slot.mod.wasmModule)');
  }
  assert.equal(svc.stats().moduleCacheHits, 1, 'cap 0.5 planché à 1 ⇒ EXACTEMENT un module en cache (1 hit sur 4, ordre-insensible) ; 0 sous le mutant plancher-retiré');
  svc.dispose();
});

test('service Q1 (P1.5, retrofit vague-2) — jeton dataRev du COUPLE (cols, rev) : le piège bundle-switch NE PEUT PAS mordre', async () => {
  // Le jeton passé à mod.run dérive du COUPLE (identité de l'objet cols, rev) — JAMAIS rev
  // seul : un bundle NEUF repart à rev=1 ; rev seul ferait sauter le bitCopy sur les colonnes
  // STALE du bundle précédent DANS LE MODULE (sorties fausses invisibles à la gate — la
  // classe interdite « never auto-detect » du catalogue). MUTANT M-Q1 : dataRevOf → tick.rev
  // (identité cols ignorée) → la jambe « bundle B » ROUGE (stale de A servi).
  const svc = createFluxService({ transport: directTransport(), idb: null });
  const A = 'plot sma(close, 4)';
  const B2 = 'plot sum(close, 4)';
  const h = svc.acquireSet([{ source: A }, { source: B2 }]);
  assert.equal(await h.whenReady(), true);
  const dagA = sourceToDag(A).dag;
  const runner = h.runnerFor(0);
  const before = svc.stats().dataRevRuns;
  // bundle A, rev 1
  const dA = mkSetData(60, 0xb01);
  const colsA = {};
  const dsA = runner(dagA, dA, new Map(), 'k', { rev: 1, cols: colsA });
  assert.ok(dsA);
  const oracleA = runDag(dagA, dA);
  assert.ok(oracleA.ok);
  assert.equal(dsA[0].columns[0][30], Math.fround(oracleA.sinks[0].columns[0][30]), 'bundle A rev 1 : servi ≡ interp');
  // SWITCH DE BUNDLE : objet cols NEUF, rev REPART À 1, données DIFFÉRENTES (même n)
  const dB = mkSetData(60, 0xb02);
  const colsB = {};
  const dsB = runner(dagA, dB, new Map(), 'k', { rev: 1, cols: colsB });
  assert.ok(dsB);
  const oracleB = runDag(dagA, dB);
  assert.ok(oracleB.ok);
  assert.equal(dsB[0].columns[0][30], Math.fround(oracleB.sinks[0].columns[0][30]), 'bundle B rev 1 : les colonnes du module ONT été re-copiées (M-Q1 : stale de A ici)');
  assert.notEqual(dsB[0].columns[0][30], dsA[0].columns[0][30], 'les deux bundles produisent des valeurs distinctes (le test discrimine)');
  assert.equal(svc.stats().dataRevRuns, before + 2, 'câblage : les 2 runs sont partis AVEC un jeton');
});

test('service télémétrie VISIBILITÉ step-0 (retrofit vague-2, catalogue item 18) — comptes FLUX seuls, versés à CHAQUE setActive', async () => {
  // Step 0 du partial-run : « do layouts really hide 50-75% of scripts ? » — la donnée de
  // décision. Comptes = instances FLUX de CE service seulement (natifs/inconnus ignorés) ;
  // versés AVANT l'early-return « même ensemble » (un toggle de visibilité peut laisser
  // l'ensemble des membres identique). MUTANT M-VIS : compter AVANT le lookup
  // registeredTypes (les natifs cachés gonfleraient visActiveHidden) → jambe native ROUGE.
  const svc = createFluxService({ transport: directTransport(), idb: null });
  const registry = {};
  const reg = svc.register(registry, 'plot sma(close, 4)', { id: 'visA' });
  assert.ok(reg.ok);
  const reg2 = svc.register(registry, 'plot ema(close, 3)', { id: 'visB' });
  assert.ok(reg2.ok);
  const tA = reg.types[0], tB = reg2.types[0];
  svc.setActive([
    { type: tA, visible: true },
    { type: tB, visible: false },
    { type: 'nativeThing', visible: false }, // PAS un def flux : ne compte NI en total NI en caché
    { type: tA }, // visible par défaut (dédupé côté membres, mais l'INSTANCE compte)
  ]);
  let st = svc.stats();
  assert.equal(st.visActiveTotal, 3, '3 instances FLUX déclarées (le natif ignoré — M-VIS rougit ici)');
  assert.equal(st.visActiveHidden, 1, '1 cachée (visible === false)');
  assert.equal(st.visSamples, 1);
  assert.equal(st.visTotalAccum, 3);
  assert.equal(st.visHiddenAccum, 1);
  // second setActive : instantané REMPLACÉ, cumulés ADDITIONNÉS
  svc.setActive([{ type: tA, visible: false }]);
  st = svc.stats();
  assert.equal(st.visActiveTotal, 1);
  assert.equal(st.visActiveHidden, 1, 'tout caché ce coup-ci');
  assert.equal(st.visSamples, 2);
  assert.equal(st.visTotalAccum, 4);
  assert.equal(st.visHiddenAccum, 2);
  // setActive vide : instantané à zéro, cumulés INCHANGÉS (pas d'échantillon sans instance flux)
  svc.setActive([]);
  st = svc.stats();
  assert.equal(st.visActiveTotal, 0);
  assert.equal(st.visActiveHidden, 0);
  assert.equal(st.visSamples, 2, 'échantillon non compté à zéro instance');
  assert.equal(st.visTotalAccum, 4);
});

// ── item #2 RÉSOLUTION B (GO owner 2026-07-27) : le FAIT de gate + le bus de règlement ──

test('rés. B — gateFactOf : null avant règlement, le FAIT complet après ; id inconnu = null ; settle notifie puis se désabonne', async () => {
  const t = directTransport();
  const svc = createFluxService({ transport: t, idb: null });
  let settles = 0;
  const off = svc.onCompileSettled(() => settles++);
  assert.equal(svc.gateFactOf('sB'), null, 'id jamais registré : null');
  const r = svc.register({}, SRC, { id: 'sB' });
  assert.ok(r.ok);
  assert.equal(svc.gateFactOf('sB'), null, 'compile en vol (le kick est asynchrone) : pas encore de fait');
  await svc.whenIdle();
  const f = svc.gateFactOf('sB');
  assert.ok(f, 'la gate a conclu : le fait est là');
  assert.ok(f.bars >= 1953, `corpus hostile entier (${f.bars} barres ≥ 1953)`);
  assert.equal(f.sinkColumns, 2, 'les 2 plots de SRC comparés à l\'octet');
  assert.equal(f.liveChecked, true, 'passe live incluse');
  assert.equal(f.realDataChecked, false, 'jamais les données utilisateur au navigateur (la requête ne porte pas data — GUAR-i7-mesure §2.2)');
  assert.equal(f.optDiag, undefined, 'pas d\'optimiseur écarté sur ce script');
  assert.ok(settles >= 1, 'le règlement a notifié (le bus est dans track : TOUT chemin terminal y passe)');
  const n0 = settles;
  off();
  svc.register({}, 'plot sma(close, 5)', { id: 'autre' });
  await svc.whenIdle();
  assert.equal(settles, n0, 'désabonné : plus aucune notification');
  svc.dispose();
});

test('rés. B — la course d\'identité meurt à l\'entrée COURANTE : re-register même id / source neuve ⇒ le fait est celui de la NOUVELLE entrée', async () => {
  const t = directTransport();
  const svc = createFluxService({ transport: t, idb: null });
  svc.register({}, 'plot sma(close, 5)', { id: 'p' });
  await svc.whenIdle();
  const f1 = svc.gateFactOf('p');
  assert.ok(f1 && f1.sinkColumns === 1, 'source 1 : 1 colonne');
  svc.register({}, 'plot sma(close, 5)\nplot ema(close, 9)\nplot rsi(close, 14)', { id: 'p' });
  assert.equal(svc.gateFactOf('p'), null, 'source neuve : le VIEUX fait ne ressort JAMAIS (entrée neuve, compile en vol) — un règlement tardif de la vieille compile relirait ceci aussi');
  await svc.whenIdle();
  const f2 = svc.gateFactOf('p');
  assert.ok(f2 && f2.sinkColumns === 3, 'le fait est celui de la source NEUVE (3 colonnes)');
  svc.dispose();
});

test('rés. B — optDiag REMONTE enfin : un transport qui rapporte « optimiseur écarté » le voit ressortir au fait (avant B : expédié par le worker, PERDU au service — GUAR-i7-mesure §2.3)', async () => {
  const inner = directTransport();
  const t = async (req) => ({ ...(await inner(req)), optDiag: 'optimiseur écarté (gate) : test' });
  const svc = createFluxService({ transport: t, idb: null });
  svc.register({}, 'plot sma(close, 7)', { id: 'd' });
  await svc.whenIdle();
  const f = svc.gateFactOf('d');
  assert.ok(f, 'fait présent');
  assert.equal(f.optDiag, 'optimiseur écarté (gate) : test', 'le diagnostic voyage worker → slot → fait — et il n\'est JAMAIS persisté (IDB/modCache : diagnostic par-compile)');
  svc.dispose();
});

test('rés. B r1-B4 — « au SEUL chemin ok » : un register REFUSÉ laisse l\'id sur sa dernière entrée SERVIE (le fait ne meurt pas sous une frappe cassée)', async () => {
  const t = directTransport();
  const svc = createFluxService({ transport: t, idb: null });
  svc.register({}, 'plot sma(close, 5)', { id: 'q' });
  await svc.whenIdle();
  const f1 = svc.gateFactOf('q');
  assert.ok(f1, 'fait établi');
  const r = svc.register({}, 'plot ???', { id: 'q' });      // refus à la frontière (parse)
  assert.equal(r.ok, false, 'register refusé');
  const f2 = svc.gateFactOf('q');
  assert.ok(f2 && f2.bars === f1.bars && f2.sinkColumns === f1.sinkColumns, 'l\'id pointe ENCORE l\'entrée servie — le refus ne remappe rien (le panneau est masqué là, status error)');
  svc.dispose();
});

test('rés. B r1-F5 — le fait est ÉPINGLÉ aux DÉFAUTS du register : une compile d\'une AUTRE cfg (drag de knob) ne fait pas dériver la ligne', async () => {
  const t = directTransport();
  const svc = createFluxService({ transport: t, idb: null });
  const registry = {};
  const r = svc.register(registry, 'k = input(14, 2..300)\nplot sma(close, k)', { id: 'pin' });
  assert.ok(r.ok);
  await svc.whenIdle();
  const f1 = svc.gateFactOf('pin');
  assert.ok(f1, 'fait des DÉFAUTS (k=14) établi');
  // un drag de knob : compute sous une cfg ≠ défauts ⇒ readySlot miss ⇒ kick d'une compile
  // pour CETTE cfg. k=140 EXPRÈS (r2 R-1/B-1) : la clé cfg des défauts ('…14') est un
  // PRÉFIXE de celle du drag ('…140') — sans le TERMINATEUR '@' de l'épinglage,
  // startsWith matcherait la slot k=140 (corpus plus long, bars ≠) et la ligne dériverait
  // (2009 → 2513 re-mesuré r2). Le k=40 du premier jet ne pouvait RIEN discriminer là.
  const def = registry[r.types[0]];
  const key = Object.keys(def.defaults)[0];
  const cols = hostCols(300, 11); cols.rev = 1;
  def.compute(cols, { ...def.defaults, [key]: 140 });
  await svc.whenIdle();
  // ARMER le piège LRU : servir les DÉFAUTS une fois — readySlot les délete+re-set ⇒ ils
  // passent en FIN de Map, la slot DRAGUÉE (k=140) devient « première prête » à l'itération.
  // Sans l'épinglage `ik`, gateFactOf rendrait ALORS son fait (corpus plus long, bars ≠).
  cols.rev = 2;
  def.compute(cols, def.defaults);
  const f2 = svc.gateFactOf('pin');
  assert.ok(f2, 'fait toujours là');
  assert.equal(f2.bars, f1.bars, 'la ligne reste celle des DÉFAUTS — jamais « première slot prête » (r1 A-F5 : la dérive LRU ; son écart au k courant vit dans le log de CE run)');
  svc.dispose();
});

test('rés. B — dispose() éteint le bus : un règlement encore EN VOL ne notifie plus personne (la ceinture B-B6 gagne sa jambe — zéro différé)', async () => {
  const t = directTransport();
  const svc = createFluxService({ transport: t, idb: null });
  let settles = 0;
  svc.onCompileSettled(() => settles++);
  svc.register({}, 'plot sma(close, 9)', { id: 'z' });      // compile EN VOL
  svc.dispose();                                            // settleCbs.clear() AVANT le règlement
  await svc.whenIdle();                                     // r5 A-F3 : whenIdle discrimine à l'identique (mesuré) et un dépassement ne rend JAMAIS l'assertion verte-vacueuse comme un sleep
  assert.equal(settles, 0, 'aucune notification après dispose — le règlement en vol tire dans le vide');
  // r5 A-F1, la MOITIÉ JUMELLE : s'abonner APRÈS dispose est mort-né (la garde svcDisposed —
  // sans elle, un abonné tardif était notifié par tout règlement encore tracké, et un
  // register post-dispose faisait même renaître un fait complet)
  let tard = 0;
  svc.onCompileSettled(() => tard++);
  svc.register({}, 'plot ema(close, 5)', { id: 'z2' });
  await svc.whenIdle();
  assert.equal(tard, 0, 'abonnement POST-dispose : jamais notifié — les deux moitiés du bus sont fermées');
  assert.equal(svc.gateFactOf('z2'), null, 'et le fait est MORT post-dispose (la surface B entière, pas la moitié)');
});
