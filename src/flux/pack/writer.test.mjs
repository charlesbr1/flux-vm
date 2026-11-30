// src/flux/pack/writer.test.mjs — P2 étape 7d : l'assemblage .fluxpack + la gate rebuild.
//
// Prouve : (a) buildFluxPack est DÉTERMINISTE — même (source, toolchain) ⇒ MÊMES octets +
// même packHash/wasmHash (LE cœur de la gate rebuild §2.6) ; (b) round-trip build→openFluxPack
// → run ≡ interp sur le sweep, manifeste correct (params/presentation D2/memory Q1) ;
// (c) le consommateur MORD : module altéré (wasmHash scellé), det-math drift, entrée absente,
// manifeste non canonique — tous rejetés sans throw ; (d) 'open' livre la SOURCE (jamais l'IR
// compilé, que verifyPack re-dérive), 'closed' omet tout.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseFlux } from '../lang/parse.ts';
import { lowerProgram } from '../lang/ast.ts';
import { inferProgram, BUILTIN_FIELD_NAMES } from '../lang/infer.ts';
import { lowerToDag } from '../lang/dag.ts';
import { runDag } from '../lang/interp.ts';
import { buildFluxPack } from './writer.ts';
import { openFluxPack } from './loader.ts';
import { verifyPack } from './verify.ts';
import { unzip, zipStore } from './zip.ts';
import { parseManifest, canonicalBytes, jcs } from './manifest.ts';
import { N_MAX_SERVER } from '../lang/limits.ts';
import { encodeScenePlan } from '../lang/draw.ts'; // P3-T2.c : LA forme canonique des goldens scène
import { SNAP_LAYOUT_VER } from '../lang/wasm-run.ts'; // P3-T2.c : pin NON-bump (plan = méta, pas layout d'état)

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe : ' + src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  return { dag: res.dag, prog, inf, maxLen: inf.maxLen };
}
const sha = (b) => createHash('sha256').update(b).digest('hex');
const META = { name: 'RSI', version: '1.0.0', license: 'MIT', author: 'm0' };
const SRC = 'plot rsi(close, input(14, 2..100))';

// ── (a) DÉTERMINISME = la gate rebuild ────────────────────────────────────────

test('writer — buildFluxPack DÉTERMINISTE : 2 builds = MÊMES octets (la gate rebuild §2.6)', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const a = await buildFluxPack(dag, { ...META, maxLen, source: SRC });
  const b = await buildFluxPack(dagOf(SRC).dag, { ...META, maxLen, source: SRC });
  assert.ok(a.ok && b.ok, a.ok ? '' : a.error);
  assert.equal(sha(a.pack), sha(b.pack), 'archives byte-identiques');
  assert.equal(a.packHash, b.packHash, 'packHash scellé stable');
  assert.equal(a.wasmHash, b.wasmHash, 'wasmHash scellé stable');
});

// ── (b) round-trip consommateur ≡ interp + manifeste ──────────────────────────

test('writer — round-trip : build → openFluxPack → run ≡ interp sur le sweep, manifeste D2 correct', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC });
  assert.ok(built.ok);
  const opened = await openFluxPack(built.pack);
  assert.ok(opened.ok, opened.ok ? '' : opened.error);
  const { mod, manifest } = opened;
  // manifeste : params (k<id>, int 2..100) + presentation D2 (rsi = pane fixe, refLine 50) + memory Q1
  assert.equal(manifest.params.length, 1);
  assert.equal(manifest.params[0].kind, 'int');
  assert.deepEqual([manifest.params[0].lo, manifest.params[0].hi], [2, 100]);
  assert.equal(manifest.presentation[0].mode, 'pane');
  assert.equal(manifest.presentation[0].paneScale, 'fixed');
  assert.ok(manifest.presentation[0].refLines.includes(50), 'refLine 50 (rsi)');
  assert.ok(manifest.memory.pages >= 1 && manifest.memory.capacityMax >= 1053);
  assert.equal(manifest.distribution, 'open');
  // exécution consommateur ≡ interp sur plusieurs knobs
  const n = Math.min(mod.capacity, 800);
  const cols = ['time', 'open', 'high', 'low', 'close', 'volume'].reduce((o, k) => ((o[k] = new Float64Array(n)), o), {});
  let p = 500; for (let i = 0; i < n; i++) { cols.open[i] = p; p = Math.max(1, p + ((i * 2654435761 % 1000) / 1000 - 0.5) * 10); cols.close[i] = p; cols.high[i] = Math.max(cols.open[i], p) + 1; cols.low[i] = Math.min(cols.open[i], p) - 1; cols.volume[i] = 1e3; cols.time[i] = i; }
  const id = mod.paramInputIds()[0];
  for (const k of [14, 2, 100, 33]) {
    mod.setParams(new Map([[id, k]]));
    const got = mod.run(cols), oracle = runDag(dag, cols, new Map([[id, k]]));
    assert.ok(got.ok && oracle.ok);
    const gc = got.sinks[0].columns[0], oc = oracle.sinks[0].columns[0];
    // P3.2 : la colonne wasm est une VUE flyweight — .buffer est TOUTE la mémoire du module ⇒ byteOffset+length OBLIGATOIRES (sinon lecture depuis l'offset 0 = header/état). Census-gap : NON listé dans les 15 sites de rétention.
    const ga = new BigUint64Array(gc.buffer, gc.byteOffset, gc.length), oa = new BigUint64Array(oc.buffer, oc.byteOffset, oc.length);
    for (let i = 0; i < ga.length; i++) assert.equal(ga[i], oa[i], `k=${k} barre ${i}`);
  }
});

test('writer — round-trip osc non-fini (cci/roc/returns tout-∞ + ulcerIndex MIXTE) : bornes → null PAR BORNE, pack + verify OK', async () => {
  // cci/roc (S5) : kind osc(±Infinity) brut ⇒ jcs refusait ⇒ pack impossible → borne non finie sérialisée null.
  // ulcerIndex (revue C passe-C HIGH) : le MIXTE osc(0,∞) gardait hi=Infinity (l'ancien fix ne traitait que le
  // tout-∞) ⇒ même panne sur l'usage NOMINAL — désormais null PAR BORNE, la borne FINIE survit.
  for (const [src, expLoHi] of [
    ['plot cci(hlc3, input(20, 2..100))', [null, null]],
    ['plot roc(close, 12)', [null, null]],
    ['plot returns(close)', [null, null]],
    ['plot ulcerIndex(close)', [0, null]],
  ]) {
    const { dag, maxLen } = dagOf(src);
    const built = await buildFluxPack(dag, { ...META, name: 'OSC', maxLen, source: src });
    assert.ok(built.ok, `build osc-∞ « ${src} » : ${built.ok ? '' : built.error}`);
    const opened = await openFluxPack(built.pack);
    assert.ok(opened.ok, opened.ok ? '' : opened.error);
    const k0 = opened.mod.meta.sinks[0].kinds[0];
    assert.equal(k0.k, 'osc');
    assert.deepEqual([k0.lo, k0.hi], expLoHi, `bornes osc non-finies → null par borne (${src})`);
    const pres = opened.manifest.presentation[0]; // présentation dérivée du kind ORIGINAL (present.ts pilote par isFinite)
    assert.equal(pres.mode, 'pane');
    if (expLoHi[0] === null && expLoHi[1] === null) {
      assert.equal(pres.paneScale, 'auto-absmax', 'OSC_FULL = pane ± symétrique autour de zéro (sym0 — décision owner 2026-07-09, ≡ natif)');
      assert.ok(pres.refLines.includes(0), 'refLine 0 (oscillateur centré zéro)');
    }
    const ver = await verifyPack(built.pack, undefined, { nMax: N_MAX_SERVER }); // verify re-dérive : le fix couvre build ET verify
    assert.ok(ver.ok, ver.ok ? '' : ver.error);
  }
});

// ── (c) le consommateur MORD ──────────────────────────────────────────────────

test('writer — openFluxPack MORD : wasmHash scellé, det-math drift, entrée absente, non-canonique', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC });
  assert.ok(built.ok);
  const uz = unzip(built.pack); assert.ok(uz.ok);

  // (1) module ALTÉRÉ : remplacer le wasm par CELUI D'UN AUTRE pack (hash ≠ manifeste)
  const otherD = dagOf('plot ema(close, input(20, 2..100))');
  const other = await buildFluxPack(otherD.dag, { ...META, maxLen: otherD.maxLen });
  assert.ok(other.ok);
  const otherWasm = unzip(other.pack).entries.get('module/analysis.wasm');
  const tampered = zipStore([...uz.entries].map(([name, data]) => name === 'module/analysis.wasm' ? { name, data: otherWasm } : { name, data }));
  const r1 = await openFluxPack(tampered);
  assert.equal(r1.ok, false); assert.match(r1.error, /wasmHash|altéré/);

  // (2) det-math DRIFT : manifeste avec pinnedRoutines.detMath faux (wasm intact)
  const mf = parseManifest(uz.entries.get('manifest.json')); assert.ok(mf.ok);
  const drift = { ...mf.manifest, pinnedRoutines: { detMath: 'b'.repeat(64) } };
  const zDrift = zipStore([...uz.entries].map(([name, data]) => name === 'manifest.json' ? { name, data: canonicalBytes(drift) } : { name, data }));
  const r2 = await openFluxPack(zDrift);
  assert.equal(r2.ok, false); assert.match(r2.error, /det-math|drift|routines/);

  // (3) entrée ABSENTE (module retiré)
  const zGone = zipStore([...uz.entries].filter(([name]) => name !== 'module/analysis.wasm').map(([name, data]) => ({ name, data })));
  const r3 = await openFluxPack(zGone);
  assert.equal(r3.ok, false); assert.match(r3.error, /absent/);

  // (4) manifeste NON CANONIQUE (espaces) → parseManifest rejette
  const noisy = new TextEncoder().encode(JSON.stringify(JSON.parse(new TextDecoder().decode(uz.entries.get('manifest.json'))), null, 2));
  const zNoisy = zipStore([...uz.entries].map(([name, data]) => name === 'manifest.json' ? { name, data: noisy } : { name, data }));
  const r4 = await openFluxPack(zNoisy);
  assert.equal(r4.ok, false); assert.match(r4.error, /canonique|JCS/);

  // (5) octets non-zip → rejet propre
  assert.equal((await openFluxPack(new Uint8Array([1, 2, 3]))).ok, false);
});

// SCHÉMA FERMÉ de meta.json (fix D2 — audit T5). Avant : openFluxPack fermait le MANIFESTE
// (MANIFEST_KEYS) mais PAS meta.json — une clé OWN inconnue (`{...meta, evilExtra}`) traversait
// recanon+__proto__+JCS et SURVIVAIT jusqu'au consommateur (`opened.mod.meta.evilExtra`). verifyPack
// la rejetait, mais c'est le chemin node/worker, PAS le chargement navigateur par défaut. Ce test
// exige le refus sur openFluxPack lui-même.
test('writer/loader — openFluxPack MORD : meta.json à CLÉ inconnue REFUSÉ (schéma fermé D2, miroir manifeste)', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC });
  assert.ok(built.ok, built.ok ? '' : built.error);
  const uz = unzip(built.pack); assert.ok(uz.ok);
  // méta VALIDE + une clé OWN inattendue, RE-CANONICALISÉE (jcs trie/préserve les clés OWN) pour passer
  // wasmHash/det-math/JCS et ATTEINDRE la fermeture de schéma (sinon rejet « non canonique » en amont).
  const meta = JSON.parse(new TextDecoder().decode(uz.entries.get('module/meta.json')));
  const forged = canonicalBytes({ ...meta, evilExtra: 42 });
  const tampered = zipStore([...uz.entries].map(([name, data]) => (name === 'module/meta.json' ? { name, data: forged } : { name, data })));
  const r = await openFluxPack(tampered);
  assert.equal(r.ok, false, 'une clé de meta.json inconnue DOIT être refusée (sinon elle survit au consommateur mod.meta.evilExtra)');
  assert.match(r.error, /clé.*inconnue|schéma fermé/, `rejet schéma fermé attendu, vu « ${r.error} »`);
  // anti-faux-positif : le MÊME pack SANS la clé forgée s'ouvre proprement (la garde ne mord que l'extra).
  const clean = zipStore([...uz.entries].map(([name, data]) => ({ name, data })));
  assert.equal((await openFluxPack(clean)).ok, true, 'le pack non forgé s\'ouvre (la fermeture ne casse pas le valide)');
});

// ── (e2) MULTI-ACTIFS (O1, différé T2 comblé) : la tranche PACK de `series()` ─────────────────
// Le writer émettait DÉJÀ meta.assetKeys (CompiledMeta, seul usedCols est strippé) mais le schéma
// FERMÉ du loader ne connaissait pas la clé ⇒ TOUT pack multi-actifs était inchargeable (« clé de
// premier niveau inconnue »). O1 admet la clé au schéma ; la VALIDATION du champ reste à
// validateMeta (gardes Z7 R54/R55/R56 + borne layout 6+6K), exercée ici sur le chemin
// CONSOMMATEUR complet openFluxPack — le schéma admet, l'attache refuse.

const SRC_ASSET = 'plot series("ETH-USD").close / close'; // force relative vs le chart — le cas n°1 (§8.5)
/** 6 colonnes déterministes (graine LCG) — l'idiome mkBars d'asset.test, réduit. Distinct du
 * mkCols(n) mono-signature plus bas : ici la GRAINE différencie les séries des actifs. */
function mkColsSeeded(n, seed, base) {
  const c = ['time', 'open', 'high', 'low', 'close', 'volume'].reduce((o, k) => ((o[k] = new Float64Array(n)), o), {});
  let p = base;
  for (let i = 0; i < n; i++) {
    p = Math.max(1e-6, p + ((((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 1000) / 1000 - 0.5) * base * 0.02));
    c.time[i] = 1700000000 + i * 60; c.open[i] = p; c.close[i] = p * 1.001;
    c.high[i] = p * 1.01; c.low[i] = p * 0.99; c.volume[i] = 1000 + (seed % 500);
  }
  return c;
}
const u64of = (col) => new BigUint64Array(col.buffer, col.byteOffset, col.length); // P3.2 : colonne wasm = VUE flyweight (byteOffset+length obligatoires)

test('writer/loader — O1 multi-actifs : build déterministe → meta.assetKeys exact → openFluxPack OK → run(assets) ≡ interp ; sans assets = na', async () => {
  const { dag, maxLen } = dagOf(SRC_ASSET);
  const built = await buildFluxPack(dag, { ...META, name: 'REL', maxLen, source: SRC_ASSET });
  assert.ok(built.ok, built.ok ? '' : built.error);
  const again = await buildFluxPack(dagOf(SRC_ASSET).dag, { ...META, name: 'REL', maxLen, source: SRC_ASSET });
  assert.ok(again.ok && built.packHash === again.packHash, 'la loi rebuild (2 builds = mêmes octets) tient pour un pack multi-actifs');
  // meta.json PORTE les clés TRIÉES — l'ordre EST le layout des colonnes d'actifs (contrat T2)
  const uz = unzip(built.pack); assert.ok(uz.ok);
  const shipped = JSON.parse(new TextDecoder().decode(uz.entries.get('module/meta.json')));
  assert.deepEqual(shipped.assetKeys, ['ETH-USD'], 'assetKeys au meta.json');
  const opened = await openFluxPack(built.pack);
  assert.ok(opened.ok, opened.ok ? '' : opened.error);
  assert.deepEqual(opened.mod.meta.assetKeys, ['ETH-USD'], 'surface consommateur : mod.meta.assetKeys (découverte post-open — pas de duplication manifeste, décision O1 no-dup)');
  // run AVEC colonnes d'actif alignées ≡ interp à l'octet (I7 au niveau PACK) — knobs aux défauts
  const n = 64;
  const data = mkColsSeeded(n, 0xbead, 100);
  data.assets = { 'ETH-USD': mkColsSeeded(n, 0xe7f, 2000) };
  const got = opened.mod.run(data), oracle = runDag(dag, data, new Map());
  assert.ok(got.ok && oracle.ok, `${got.ok ? '' : got.error} ${oracle.ok ? '' : oracle.error}`);
  const ga = u64of(got.sinks[0].columns[0]), oa = u64of(oracle.sinks[0].columns[0]);
  for (let i = 0; i < ga.length; i++) assert.equal(ga[i], oa[i], `pack ≡ interp barre ${i}`);
  assert.ok([...got.sinks[0].columns[0]].some((v) => Number.isFinite(v)), 'des valeurs FINIES existent (le test ne compare pas du na≡na)');
  // actif ABSENT = na partout (le contrat moteur « pas de donnée », inchangé par la tranche pack)
  const bare = opened.mod.run(mkColsSeeded(n, 0xbead, 100));
  assert.ok(bare.ok, bare.ok ? '' : bare.error);
  for (let i = 0; i < n; i++) assert.ok(Number.isNaN(bare.sinks[0].columns[0][i]), `sans assets : na à la barre ${i}`);
});

test('writer/loader — O1 forges assetKeys au meta.json : non-array / élément non-string / clé greffée sur un pack mono = REFUS à l\'attache', async () => {
  const { dag, maxLen } = dagOf(SRC_ASSET);
  const built = await buildFluxPack(dag, { ...META, name: 'REL', maxLen, source: SRC_ASSET });
  assert.ok(built.ok, built.ok ? '' : built.error);
  const uz = unzip(built.pack); assert.ok(uz.ok);
  const reforge = (mut, base = uz) => {
    const meta = JSON.parse(new TextDecoder().decode(base.entries.get('module/meta.json')));
    const forged = canonicalBytes(mut(meta));
    return openFluxPack(zipStore([...base.entries].map(([name, data]) => (name === 'module/meta.json' ? { name, data: forged } : { name, data }))));
  };
  // à K CONSTANT (le pack multi K=1) le layout reste cohérent ⇒ les gardes de TYPE mordent (R55/R56)
  const r1 = await reforge((m) => ({ ...m, assetKeys: 'ETH-USD' })); // porteur de .length NON-array (R55-Z7)
  assert.equal(r1.ok, false); assert.match(r1.error, /doit être un tableau/, `R55 attendu, vu « ${r1.ok ? '' : r1.error} »`);
  const r2 = await reforge((m) => ({ ...m, assetKeys: [42] })); // property-key non-string (R56-Z7)
  assert.equal(r2.ok, false); assert.match(r2.error, /non-string/, `R56 attendu, vu « ${r2.ok ? '' : r2.error} »`);
  // clé d'actif GREFFÉE sur un pack MONO : nCols 6→12 ⇒ les octets n'ont pas ces colonnes — la
  // borne capacity↔layout de validateMeta démasque la divergence méta↔module
  const mono = dagOf(SRC);
  const builtMono = await buildFluxPack(mono.dag, { ...META, maxLen: mono.maxLen, source: SRC });
  assert.ok(builtMono.ok);
  const uzMono = unzip(builtMono.pack); assert.ok(uzMono.ok);
  const r3 = await reforge((m) => ({ ...m, assetKeys: ['ETH-USD'] }), uzMono);
  assert.equal(r3.ok, false); assert.match(r3.error, /hors layout/, `borne layout attendue, vu « ${r3.ok ? '' : r3.error} »`);
});

test('verify — O1 : une clé d\'actif PERMUTÉE au meta.json (layout intact, types légaux) passe l\'attache mais verify DÉMASQUE (provenance)', async () => {
  // le module wasm stage l'actif par INDEX — une méta à clé permutée ferait lire data.assets["BTC-USD"]
  // dans les colonnes compilées pour ETH-USD : indécidable à l'attache (forme cohérente), mensonge
  // sémantique que SEULE la recompile-provenance attrape (jcs meta ≠ jcs rebuilt).
  const { dag, maxLen } = dagOf(SRC_ASSET);
  const built = await buildFluxPack(dag, { ...META, name: 'REL', maxLen, source: SRC_ASSET });
  assert.ok(built.ok);
  const uz = unzip(built.pack); assert.ok(uz.ok);
  const meta = JSON.parse(new TextDecoder().decode(uz.entries.get('module/meta.json')));
  const forged = canonicalBytes({ ...meta, assetKeys: ['BTC-USD'] });
  const tampered = zipStore([...uz.entries].map(([name, data]) => (name === 'module/meta.json' ? { name, data: forged } : { name, data })));
  const at = await openFluxPack(tampered);
  assert.ok(at.ok, `l'attache ne peut PAS décider (méta cohérente en forme) : ${at.ok ? '' : at.error}`);
  const v = await verifyPack(tampered);
  assert.equal(v.ok, false, 'verify DOIT démasquer la permutation');
  assert.match(v.error, /méta forgée|≠ recompilation/, `provenance attendue, vu « ${v.ok ? '' : v.error} »`);
});

test('loader — O1 trojan-source : une clé meta.json inconnue à BIDI est présentée ÉCHAPPÉE dans le rejet (jamais le caractère brut)', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC });
  assert.ok(built.ok);
  const uz = unzip(built.pack); assert.ok(uz.ok);
  const meta = JSON.parse(new TextDecoder().decode(uz.entries.get('module/meta.json')));
  const forged = canonicalBytes({ ...meta, ['evil' + '‮' + 'artxe']: 1 }); // U+202E RLO — la classe planStrViolation exacte
  const tampered = zipStore([...uz.entries].map(([name, data]) => (name === 'module/meta.json' ? { name, data: forged } : { name, data })));
  const r = await openFluxPack(tampered);
  assert.equal(r.ok, false, 'clé inconnue = refus (schéma fermé)');
  assert.match(r.error, /\\u202E/, `le bidi voyage ÉCHAPPÉ \\u202E, vu « ${r.ok ? '' : r.error} »`);
  assert.ok(!r.error.includes('‮'), 'le caractère bidi BRUT ne voyage jamais dans un message (trojan-source, patron show T6)');
});

test('loader/run — O1 (streak r1-A) : une VALEUR d\'assetKey bidi (string R56-légale, K constant) charge — le rejet de désalignement la présente ÉCHAPPÉE', async () => {
  // La classe trojan-source s'étend à la VALEUR d'actif que l'admission O1 rend vivante :
  // 'ET‮H-USD' passe validateMeta (string, layout K=1 intact) ⇒ le pack SE CHARGE ;
  // l'hôte qui itère mod.meta.assetKeys et fournit une colonne désalignée (violation du
  // contrat asofAlign) reçoit le rejet — la clé y voyage échappée, jamais brute.
  const { dag, maxLen } = dagOf(SRC_ASSET);
  const built = await buildFluxPack(dag, { ...META, name: 'REL', maxLen, source: SRC_ASSET });
  assert.ok(built.ok);
  const uz = unzip(built.pack); assert.ok(uz.ok);
  const meta = JSON.parse(new TextDecoder().decode(uz.entries.get('module/meta.json')));
  const bidiKey = 'ET' + '‮' + 'H-USD'; // U+202E RLO au milieu d'une clé par ailleurs légale
  const forged = canonicalBytes({ ...meta, assetKeys: [bidiKey] });
  const tampered = zipStore([...uz.entries].map(([name, data]) => (name === 'module/meta.json' ? { name, data: forged } : { name, data })));
  const at = await openFluxPack(tampered);
  assert.ok(at.ok, `string R56-légale à K constant : l'attache accepte — ${at.ok ? '' : at.error}`);
  const n = 32;
  const data = mkColsSeeded(n, 0xbead, 100);
  data.assets = { [bidiKey]: mkColsSeeded(n - 1, 0xe7f, 2000) }; // colonnes DÉSALIGNÉES → le rejet nommé
  const r = at.mod.run(data);
  assert.equal(r.ok, false, 'désalignement = rejet (contrat asofAlign)');
  assert.match(r.error, /\\u202E/, `la clé d'actif voyage ÉCHAPPÉE, vu « ${r.ok ? '' : r.error} »`);
  assert.ok(!r.error.includes('‮'), 'jamais le bidi BRUT dans le rejet de run (même classe que la clé meta.json)');
});

// ── (f) N_max dynamique : le loader-gate nMax(env) ≥ maxLen (§3.2.7 étape 2) ───

test('writer — N_max loader-gate : un pack dont maxLen > nMax(cible) est REFUSÉ (early) au chargement', async () => {
  // On teste la LOGIQUE du gate loader indépendamment de la construction d'un vrai pack 50000-période
  // (qui exige le threading runtime du gate, étape 2c) : on bâtit un pack modeste puis on RÉÉCRIT
  // maxLen=50000 dans son manifeste (JCS) — simule un pack compilé pour une cible plus permissive.
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen });
  assert.ok(built.ok, built.ok ? '' : built.error);
  const uz = unzip(built.pack); assert.ok(uz.ok);
  const mf = parseManifest(uz.entries.get('manifest.json')); assert.ok(mf.ok);
  const serverMf = { ...mf.manifest, maxLen: 50000 }; // pack « serveur » : période réelle 50000
  const serverPack = zipStore([...uz.entries].map(([n, d]) => n === 'manifest.json' ? { name: n, data: canonicalBytes(serverMf) } : { name: n, data: d }));

  // NAVIGATEUR (défaut nMax=10000) : REFUS NET au CHARGEMENT (early), erreur claire — pas un crash tardif
  const atBrowser = await openFluxPack(serverPack);
  assert.equal(atBrowser.ok, false, 'navigateur REFUSE (maxLen 50000 > nMax 10000)');
  assert.match(atBrowser.error, /50000/, `erreur claire, reçu : ${atBrowser.error}`);

  // SERVEUR (nMax=100000) : le gate PASSE ; le manifeste porte maxLen
  const atServer = await openFluxPack(serverPack, undefined, { nMax: N_MAX_SERVER });
  assert.ok(atServer.ok, atServer.ok ? '' : atServer.error);
  assert.equal(atServer.manifest.maxLen, 50000, 'le manifeste enregistre maxLen');

  // item 3 panier (round 2 scellage — finding A round 2, 6ᵉ lecteur `> nMax`) : un nMax FORGÉ NaN
  // ne doit PAS désarmer le gate. `opts.nMax ?? N_MAX` ne capte PAS NaN (?? ne filtre que null/undefined)
  // ⇒ `maxLen > NaN` = false aurait CHARGÉ le pack serveur 50000 sur cible navigateur (module 2,8 Mo).
  // Le `Number.isFinite` round-2 replie sur N_MAX conservateur ⇒ REFUS, comme le défaut navigateur.
  const atForged = await openFluxPack(serverPack, undefined, { nMax: NaN });
  assert.equal(atForged.ok, false, 'nMax forgé NaN REFUSE (repli N_MAX ; mutant MI-loader : sans Number.isFinite ⇒ chargé)');
  assert.match(atForged.error, /50000/, `erreur claire sous nMax forgé, reçu : ${atForged.error}`);
});

test('writer — N_max étape 2c END-TO-END : un VRAI pack serveur (KNOB-période jusqu\'à 50000) BÂTIT + charge serveur / refusé navigateur', async () => {
  // Cas COMMUN (knob de période) : le GATE (compileDagWasmPack) balaie les params ⇒ handle.setParams(50000)
  // → wasm-run badPeriod. N'ACCEPTE 50000 que si le handle porte nMax=serveur (attachCompiledFlux threadé,
  // étape 2c). Prouve la chaîne complète : infer+dag+émission+oracle interp+SWEEP wasm au nMax de la cible.
  const src = 'plot ema(close, input(200, 2..50000))';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog, N_MAX_SERVER);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), 'serveur : infer accepte période 50000');
  assert.equal(inf.maxLen, 50000, 'maxLen = 50000');
  const res = lowerToDag(prog, inf, N_MAX_SERVER);
  assert.notEqual(res.dag, null);
  // BÂTIT pour la cible SERVEUR : le gate I7 (interp≡wasm) doit PASSER à période 50000
  const built = await buildFluxPack(res.dag, { ...META, maxLen: inf.maxLen, nMax: N_MAX_SERVER });
  assert.ok(built.ok, built.ok ? '' : `gate a rejeté période 50000 : ${built.error}`);

  // NAVIGATEUR (nMax=10000) : le loader REFUSE (maxLen 50000 > 10000)
  assert.equal((await openFluxPack(built.pack)).ok, false, 'navigateur refuse le pack serveur');
  // SERVEUR (nMax=100000) : CHARGE
  const atServer = await openFluxPack(built.pack, undefined, { nMax: N_MAX_SERVER });
  assert.ok(atServer.ok, atServer.ok ? '' : atServer.error);
  assert.equal(atServer.manifest.maxLen, 50000);
});

test('writer — N_max 2c : un pack serveur avec DÉLAI > 10000 BÂTIT (finding pass-1 : emitDagWasm re-validait la forme au défaut navigateur)', async () => {
  // le délai est la SEULE borne nMax-dépendante de validateDagShape ; emitDagWasm l'appelait SANS threader
  // opts.nMax ⇒ un délai serveur > 10000 était faux-rejeté à l'émission malgré infer/dag/pack-shape OK.
  const src = 'plot close - close[20000]';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog, N_MAX_SERVER);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), 'serveur : infer accepte délai 20000');
  assert.equal(inf.maxLen, 20000, 'maxLen capte le délai');
  const res = lowerToDag(prog, inf, N_MAX_SERVER);
  assert.notEqual(res.dag, null);
  const built = await buildFluxPack(res.dag, { ...META, maxLen: inf.maxLen, nMax: N_MAX_SERVER });
  assert.ok(built.ok, built.ok ? '' : `emitDagWasm a re-rejeté le délai serveur : ${built.error}`);
  assert.equal((await openFluxPack(built.pack)).ok, false, 'navigateur refuse (maxLen 20000 > 10000)');
  assert.ok((await openFluxPack(built.pack, undefined, { nMax: N_MAX_SERVER })).ok, 'serveur charge');
});

test('writer — N_max 2d : verifyPack VÉRIFIE un pack OPEN serveur (passthrough nMax) ; capacité ≥ maxLen', async () => {
  const src = 'plot ema(close, input(200, 2..50000))';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog, N_MAX_SERVER);
  const res = lowerToDag(prog, inf, N_MAX_SERVER);
  const built = await buildFluxPack(res.dag, { ...META, maxLen: inf.maxLen, nMax: N_MAX_SERVER, source: src });
  assert.ok(built.ok, built.ok ? '' : built.error);

  // verifyPack SANS nMax (défaut navigateur) : rejeté au gate openFluxPack (maxLen 50000 > 10000)
  assert.equal((await verifyPack(built.pack)).ok, false, 'verify navigateur refuse (gate maxLen)');
  // verifyPack AVEC nMax serveur : VÉRIFIE (recompile-provenance : recompile à nMax serveur == wasm livré)
  const v = await verifyPack(built.pack, undefined, { nMax: N_MAX_SERVER });
  assert.ok(v.ok, v.ok ? '' : v.error);
  assert.equal(v.verifiable, true, 'pack open serveur VÉRIFIABLE');

  // capacité ≥ maxLen : le kernel période-50000 peut produire un vrai résultat (pas que du na)
  const opened = await openFluxPack(built.pack, undefined, { nMax: N_MAX_SERVER });
  assert.ok(opened.ok && opened.manifest.memory.capacityMax >= 50000, `capacité ${opened.ok && opened.manifest.memory.capacityMax} ≥ maxLen 50000`);
});

test('writer — N_max 2d : verifyPack d\'un pack OPEN serveur à DÉLAI > 10000 exerce validateDagShape:197 threadé', async () => {
  // ferme l'angle mort (revue pass-1) : le threading de validateDagShape:197 (borne de DÉLAI à la cible)
  // n'est exercé QUE par un pack OPEN à délai serveur — un knob de PÉRIODE ne route jamais par la borne
  // delay de validateDagShape ⇒ sans ce test, le mutant `validateDagShape(dag)` survit à la suite.
  const src = 'plot close - close[20000]';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog, N_MAX_SERVER);
  const res = lowerToDag(prog, inf, N_MAX_SERVER);
  const built = await buildFluxPack(res.dag, { ...META, maxLen: inf.maxLen, nMax: N_MAX_SERVER, source: src });
  assert.ok(built.ok, built.ok ? '' : built.error);
  // serveur : le délai 20000 passe validateDagShape(dag, nMax=serveur) [via la recompilation] ⇒ VÉRIFIABLE
  const v = await verifyPack(built.pack, undefined, { nMax: N_MAX_SERVER });
  assert.ok(v.ok, v.ok ? '' : v.error);
  assert.equal(v.verifiable, true, 'pack open serveur DÉLAI vérifiable (validateDagShape:197 threadé load-bearing)');
  // navigateur : refusé au gate openFluxPack (maxLen 20000 > 10000)
  assert.equal((await verifyPack(built.pack)).ok, false, 'navigateur refuse (gate maxLen)');
});

test('writer — borne d\'affichage NON FINIE (débordement) : null PAR BORNE, pack OK, jamais un throw (contrat révisé revue C)', async () => {
  // `rsi ∈ [0,100] × 1e308` ⇒ la borne osc dérivée = Infinity. Contrat S5 d\'origine : rejet propre (aucun
  // mixte nominal n\'existait). RÉVISÉ (revue C passe-C HIGH — osc(0,∞) est devenu NOMINAL avec ulcerIndex) :
  // borne non finie → null PAR BORNE, le pack ABOUTIT (programme légal ; ses valeurs débordées sont des trous
  // ±Inf au runtime) ; la TOTALITÉ (jamais un throw de canonicalBytes) tient toujours.
  const src = 'plot rsi(close, 14) * 1e308';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const res = lowerToDag(prog, inf);
  assert.ok(res.dag, 'le programme COMPILE (le débordement est dans la borne d\'affichage, pas la structure)');
  const built = await buildFluxPack(res.dag, { ...META, maxLen: inf.maxLen, source: src });
  assert.ok(built.ok, `pack OK malgré la borne débordée : ${built.ok ? '' : built.error}`);
  const opened = await openFluxPack(built.pack);
  assert.ok(opened.ok, opened.ok ? '' : opened.error);
  const k0 = opened.mod.meta.sinks[0].kinds[0];
  assert.deepEqual([k0.k, k0.lo, k0.hi], ['osc', 0, null], 'borne débordée → null, la borne finie SURVIT');
});

test('writer — TOTALITÉ : un icon.path dupliqué/invalide = {ok:false}, jamais un throw (zipStore enveloppé)', async () => {
  // zipStore REFUSE un nom d'entrée dupliqué ; le contrat de buildFluxPack exige {ok:false}, pas un throw.
  // (Non atteignable depuis un programme Flux — icon.path est une option d'appelant — mais la totalité vaut
  // pour TOUTE entrée : robustesse du contrat.)
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC, icon: { path: 'manifest.json', bytes: new Uint8Array([1, 2, 3]) } });
  assert.equal(built.ok, false, 'nom d\'entrée dupliqué rejeté proprement');
  assert.match(built.error, /assemblage|invalide|nom/);
});

// ── (e) verifyPack : recompile-provenance consommateur (§2.4) ────────────

test('verify — un pack OPEN honnête se VÉRIFIE (recompile-provenance : wasm == recompilation de la source)', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC }); // pas d'IR : verify recompile depuis la source
  assert.ok(built.ok);
  const v = await verifyPack(built.pack);
  assert.ok(v.ok, v.ok ? '' : v.error);
  assert.equal(v.verifiable, true, 'vérifiable via recompile-provenance');
});

test('verify — un pack CLOSED (sans source) = verifiable:false (confiance = signature+sandbox)', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen, distribution: 'closed' });
  assert.ok(built.ok);
  const v = await verifyPack(built.pack);
  assert.ok(v.ok && v.verifiable === false, 'closed : non vérifiable (pas de source), mais chargeable');
});

test('verify — un pack qui MENT (source ≠ wasm, sceau INTACT) est DÉMASQUÉ par le différentiel', async () => {
  // pack rsi(close) honnête, puis on REMPLACE la source par rsi(OPEN) — même kernel/période (donc même
  // maxLen : le couplage maxLen passe), mais calcul sur une AUTRE colonne ⇒ interp(source) ≠ wasm au sweep.
  const rsi = await buildFluxPack(dagOf(SRC).dag, { ...META, maxLen: dagOf(SRC).maxLen, source: SRC });
  assert.ok(rsi.ok);
  const openSrc = new TextEncoder().encode('plot rsi(open, input(14, 2..100))');
  const uz = unzip(rsi.pack);
  const lying = zipStore([...uz.entries].map(([name, data]) => name === 'src/main.flux' ? { name, data: openSrc } : { name, data }));
  // openFluxPack SEUL passe (sceau intact) — c'est verifyPack qui attrape le mensonge
  assert.ok((await openFluxPack(lying)).ok, 'le sceau reste valide (le wasm n’a pas bougé)');
  const v = await verifyPack(lying);
  assert.equal(v.ok, false); assert.match(v.error, /ment|wasm|≠/);
});

test('verify — mensonge sur un DÉLAI CONST long (2000 barres) DÉMASQUÉ (corpus par capacity SCELLÉE)', async () => {
  // le corpus par mod.capacity (≥ maxLen, scellée) ATTEINT les longues périodes : un mensonge à la barre
  // 2000 ne peut pas se cacher au-delà d'un corpus trop court. Source + wasm honnêtes close-close[2000].
  const honest = dagOf('plot close - close[2000]');
  const built = await buildFluxPack(honest.dag, { ...META, maxLen: honest.maxLen, source: 'plot close - close[2000]' });
  assert.ok(built.ok, built.ok ? '' : built.error);
  // SOURCE MENTEUSE : open-open[2000] — même délai/maxLen (couplage maxLen OK) mais AUTRE colonne ⇒
  // divergent à toutes les barres ≥ 2000 (le corpus pleine-capacité les atteint ; un corpus court non).
  const lyingSrc = new TextEncoder().encode('plot open - open[2000]');
  const uz = unzip(built.pack);
  const lying = zipStore([...uz.entries].map(([n, d]) => n === 'src/main.flux' ? { name: n, data: lyingSrc } : { name: n, data: d }));
  assert.ok((await openFluxPack(lying)).ok, 'sceau intact (wasm inchangé)');
  const v = await verifyPack(lying);
  assert.equal(v.ok, false, 'mensonge sur délai-2000 DÉMASQUÉ (le corpus atteint le délai)');
  assert.match(v.error, /ment|wasm|≠/);
});

test('verify — manifest.maxLen FORGÉ (≠ source) est DÉMASQUÉ (couplage maxLen ↔ source)', async () => {
  // le manifeste d'un pack OPEN n'a AUCUNE intégrité au load (packHash jamais re-vérifié) ⇒ un attaquant
  // pourrait forger maxLen bas pour faire passer un pack serveur au gate navigateur. La SOURCE fait autorité :
  // verify recalcule la période RÉELLE (parse/lower) et exige manifest.maxLen == source.
  const honest = dagOf('plot close - close[2000]');
  const built = await buildFluxPack(honest.dag, { ...META, maxLen: honest.maxLen, source: 'plot close - close[2000]' });
  assert.ok(built.ok, built.ok ? '' : built.error);
  const uz = unzip(built.pack);
  const mf = parseManifest(uz.entries.get('manifest.json')); assert.ok(mf.ok);
  // ATTAQUE : maxLen FORGÉ 0 (memory + wasmHash INTACTS ⇒ sceau valide, gate navigateur passé)
  const forged = { ...mf.manifest, maxLen: 0 };
  const attack = zipStore([...uz.entries].map(([n, d]) => n === 'manifest.json' ? { name: n, data: canonicalBytes(forged) } : { name: n, data: d }));
  assert.ok((await openFluxPack(attack)).ok, 'sceau + maxLen=0 acceptés (manifeste non signé)');
  const v = await verifyPack(attack);
  assert.equal(v.ok, false, 'maxLen=0 forgé DÉMASQUÉ (couplage maxLen ↔ source)');
  assert.match(v.error, /maxLen|période|source/);
});

test('verify — un META forgé (sink SUR-ENSEMBLE / noms tronqués) est DÉMASQUÉ', async () => {
  // le meta.json (forgeable) est ce que LIT le consommateur via readSinks ; recompile-provenance le dérive
  // de la source (rebuilt.mod.meta) et exige l'égalité JCS ⇒ un meta qui ment sur la forme du sink est démasqué.
  const macdSrc = 'plot macd(close, input(12,2..80), input(26,2..120), input(9,2..60))';
  const pack = await buildFluxPack(dagOf(macdSrc).dag, { ...META, maxLen: dagOf(macdSrc).maxLen, source: macdSrc });
  assert.ok(pack.ok);
  assert.ok((await verifyPack(pack.pack)).ok, 'macd honnête (3 col == 3 col) se vérifie');
  const uz = unzip(pack.pack);
  const meta = JSON.parse(new TextDecoder().decode(uz.entries.get('module/meta.json')));
  // FORGE 1 : le meta ne DÉCLARE qu'une colonne là où la source recompilée en dit 3 → méta ≠ recompilation
  const oneCol = structuredClone(meta);
  oneCol.sinks[0].colOffsets = oneCol.sinks[0].colOffsets.slice(0, 1);
  oneCol.sinks[0].names = oneCol.sinks[0].names.slice(0, 1);
  oneCol.sinks[0].kinds = oneCol.sinks[0].kinds.slice(0, 1);
  const lie = zipStore([...uz.entries].map(([n, d]) => n === 'module/meta.json' ? { name: n, data: canonicalBytes(oneCol) } : { name: n, data: d }));
  const v = await verifyPack(lie);
  assert.equal(v.ok, false); assert.match(v.error, /méta|meta|forgée/);
  // FORGE 2 : NOMS tronqués (1 nom pour 3 colonnes) — le wasm étiquette des séries que la source n'audite pas
  const truncNames = structuredClone(meta);
  truncNames.sinks[0].names = truncNames.sinks[0].names.slice(0, 1);
  const lie2 = zipStore([...uz.entries].map(([n, d]) => n === 'module/meta.json' ? { name: n, data: canonicalBytes(truncNames) } : { name: n, data: d }));
  const v2 = await verifyPack(lie2);
  assert.equal(v2.ok, false); assert.match(v2.error, /méta|meta|forgée/);
});

test('verify — source ou meta forgé/invalide = rejet propre, jamais un throw (totalité)', async () => {
  const rsi = await buildFluxPack(dagOf(SRC).dag, { ...META, maxLen: dagOf(SRC).maxLen, source: SRC });
  assert.ok(rsi.ok);
  const uz = unzip(rsi.pack);
  // SOURCES hostiles : non-parsables, non-flux, énormes, délai-bombe — sourceToDag est TOTAL
  // (parse/infer linéaires et bornés ; un délai > nMax est rejeté par infer/le couplage maxLen AVANT toute recompilation)
  for (const junk of ['', 'not flux $$$', 'plot rsi(', 'plot inconnu(close)', 'x'.repeat(200000), 'plot close - close[999999999]']) {
    const forged = zipStore([...uz.entries].map(([name, data]) => name === 'src/main.flux' ? { name, data: new TextEncoder().encode(junk) } : { name, data }));
    const v = await verifyPack(forged); // total : ne jette jamais, même sur une source hostile
    assert.equal(v.ok, false, `source forgée « ${junk.slice(0, 24)} » = rejet propre`);
  }
  // METAS hostiles : JSON invalide, non-objet, non canonique, __proto__ — openFluxPack est TOTAL
  for (const junk of ['{"nope":1}', 'null', '42', 'not json', '{"__proto__":{"x":1}}', ' {"a":1}']) {
    const forged = zipStore([...uz.entries].map(([name, data]) => name === 'module/meta.json' ? { name, data: new TextEncoder().encode(junk) } : { name, data }));
    const v = await verifyPack(forged);
    assert.equal(v.ok, false, `meta forgé « ${junk} » = rejet propre`);
  }
});

test('verify — un manifeste à PRÉSENTATION forgée (≠ source) est DÉMASQUÉ (couplage présentation ↔ source)', async () => {
  // manifest.presentation est DÉRIVÉE de l'IR au build et forgeable dans un pack open (manifeste non signé).
  // verify la re-dérive de la source ⇒ une présentation menteuse (pane/refLines/label/couleur) est démasquée.
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC });
  assert.ok(built.ok);
  const uz = unzip(built.pack);
  const mf = parseManifest(uz.entries.get('manifest.json')); assert.ok(mf.ok);
  // FORGE : un label cosmétique menteur (le manifeste, non signé, l'autorise ; re-canon OK)
  const pres = structuredClone(mf.manifest.presentation);
  pres[0] = { ...pres[0], label: 'FORGÉ' };
  const forgedMf = { ...mf.manifest, presentation: pres };
  const forged = zipStore([...uz.entries].map(([n, d]) => n === 'manifest.json' ? { name: n, data: canonicalBytes(forgedMf) } : { name: n, data: d }));
  assert.ok((await openFluxPack(forged)).ok, 'le manifeste forgé ouvre (non signé, re-canon OK)');
  const v = await verifyPack(forged);
  assert.equal(v.ok, false); assert.match(v.error, /présentation|presentation/);
});

// ── (d) distribution open vs closed ───────────────────────────────────────────

test('writer — distribution : open livre la SOURCE (jamais l’IR), closed omet tout', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const open = await buildFluxPack(dag, { ...META, maxLen, distribution: 'open', source: SRC });
  const closed = await buildFluxPack(dag, { ...META, maxLen, distribution: 'closed', source: SRC });
  assert.ok(open.ok && closed.ok);
  const eo = unzip(open.pack).entries, ec = unzip(closed.pack).entries;
  assert.ok(eo.has('src/main.flux') && !eo.has('ir/dag.json'), 'open : src présent, IR JAMAIS livré');
  assert.ok(!ec.has('src/main.flux') && !ec.has('ir/dag.json'), 'closed : ni src ni ir');
  // le manifeste closed le déclare
  const mc = parseManifest(ec.get('manifest.json'));
  assert.ok(mc.ok && mc.manifest.distribution === 'closed');
});

// ── optimiseur §7.1 M1 : provenance sous fallback + diagnostic toolchain ──────

test('writer M1 — provenance : un pack sous optDiag (optimiseur écarté) N’EST PAS scellable', async () => {
  // règle MENTEUSE injectée (patron _imports) : la gate l'écarte ⇒ fallback O0 ⇒ optDiag ⇒
  // buildFluxPack DOIT refuser (un artefact de secours n'est pas la sortie nominale de la
  // toolchain — un verify sain le rejetterait, design optimiseur §5).
  const LIAR = {
    name: 'liar', why: 'témoin',
    rewrite(v, b) {
      if (v.node.o.op !== 'bin' || v.node.o.o !== '*') return null;
      const r = b.nodeAt(v.deps[1]);
      return r.o.op === 'const' && r.o.v === 2 ? b.cst(42, { from: 0, to: 0 }) : null;
    },
  };
  const src = 'plot close * 2';
  const { dag, maxLen } = dagOf(src);
  const p = await buildFluxPack(dag, { ...META, maxLen, source: src, _optRules: [LIAR] });
  assert.equal(p.ok, false, 'refus de sceller');
  assert.match(p.error, /non scellable/);
  // nominal (table T1 réelle) : le MÊME programme scelle proprement
  const nominal = await buildFluxPack(dagOf(src).dag, { ...META, maxLen, source: src });
  assert.ok(nominal.ok, nominal.ok ? '' : nominal.error);
});

test('writer/verify M1 — pack d’une toolchain ANTÉRIEURE (wasm O0) : diagnostic PRÉCIS, pas « ment »', async () => {
  // un pack dont le wasm est la compilation O0 d'un programme À MOTIF (close*1) : la
  // recompilation nominale (T1) diverge ⇒ verify doit dire « toolchain antérieure », pas
  // accuser le pack de mentir (le hash O0 re-dérivé matche le wasm livré).
  const src = 'plot close * 1';
  const { dag, maxLen } = dagOf(src);
  const oldPack = await buildFluxPack(dag, { ...META, maxLen, source: src, optLevel: 0 });
  assert.ok(oldPack.ok, oldPack.ok ? '' : oldPack.error);
  const v = await verifyPack(oldPack.pack);
  assert.equal(v.ok, false);
  assert.match(v.error, /toolchain antérieure/, `diagnostic précis attendu — reçu : ${v.error}`);
  // et un pack NOMINAL du même programme vérifie ✓ (round-trip sain)
  const fresh = await buildFluxPack(dagOf(src).dag, { ...META, maxLen, source: src });
  assert.ok(fresh.ok);
  const v2 = await verifyPack(fresh.pack);
  assert.ok(v2.ok, v2.ok ? '' : v2.error);
  assert.equal(v2.verifiable, true);
});

test('writer M1 — LOCKSTEP manifeste ↔ clé de cache (design optimiseur §5, jamais de drift silencieux)', async () => {
  // Historique : FLUXC_VERSION (writer) et FLUX_ABI (service) étaient deux littéraux à
  // maintenir en lockstep à la main. Le verrou L2 les a UNIFIÉS dans limits.ts (source
  // unique) : le drift est mort PAR CONSTRUCTION. Ce test épingle ce qui reste falsifiable :
  // (a) la ré-export de writer est bien LA constante de limits (un writer qui re-déclarerait
  // localement recréerait la classe de drift) ; (b) la préimage de la clé canonique porte
  // fluxc ET binaryen dans leurs champs dédiés — ce que le manifeste estampille, la clé
  // l'invalide.
  const writer = await import('./writer.ts');
  const limits = await import('../lang/limits.ts');
  assert.equal(writer.FLUXC_VERSION, limits.FLUXC_VERSION, 'writer DOIT ré-exporter la constante de limits.ts');
  const pre = limits.toolchainCachePreimage({ programId: 'x', mode: 'runtime', capacity: 2048, nMax: 10_000 });
  assert.ok(pre.startsWith(`fluxc:${limits.FLUXC_VERSION}|binaryen:${limits.BINARYEN_PIN}|`), `${pre} doit porter fluxc et binaryen en tête`);
});

test('#7 — pack d’une COMPOSITION stampée (eom) : refLine 0 au manifeste, verify re-dérive et COUPLE (round-trip)', async () => {
  const src = 'plot eom()';
  const { dag, maxLen } = dagOf(src);
  const built = await buildFluxPack(dag, { ...META, name: 'EOM', maxLen, source: src });
  assert.ok(built.ok, built.ok ? '' : built.error);
  const mf = parseManifest(unzip(built.pack).entries.get('manifest.json'));
  assert.ok(mf.ok);
  assert.deepEqual(mf.manifest.presentation[0].refLines, [0], 'OP_META.eom voyage au manifeste (le consommateur rend SANS inférer)');
  const v = await verifyPack(built.pack);
  assert.deepEqual(v, { ok: true, verifiable: true }, 'verify re-lowere la source ⇒ re-stampe ⇒ présentation ÉGALE (couplage intact)');
});

test('#8 — pack ichimoku : offsets PAR SÉRIE au manifeste (byte-absent sinon) + offset authoré SIGNÉ + verify couple', async () => {
  const src = 'plot ichimoku()';
  const { dag, maxLen } = dagOf(src);
  const built = await buildFluxPack(dag, { ...META, name: 'ICHI', maxLen, source: src });
  assert.ok(built.ok, built.ok ? '' : built.error);
  const mf = parseManifest(unzip(built.pack).entries.get('manifest.json'));
  assert.ok(mf.ok);
  const pres = mf.manifest.presentation[0];
  assert.deepEqual(pres.offsets, [0, 0, 26, 26, -26], 'offsets de définition voyagent (le consommateur rend SANS inférer)');
  assert.equal(pres.offset, undefined, 'pas d’authoré ⇒ offset sink-level absent');
  const v = await verifyPack(built.pack);
  assert.deepEqual(v, { ok: true, verifiable: true }, 'verify re-lowere ⇒ mêmes offsets ⇒ couplage intact');
  // authoré SIGNÉ : supplante les offsets de définition au manifeste aussi
  const src2 = 'plot ichimoku() { offset: -3 }';
  const b2 = await buildFluxPack(dagOf(src2).dag, { ...META, name: 'ICHI2', maxLen: dagOf(src2).maxLen, source: src2 });
  assert.ok(b2.ok);
  const p2 = parseManifest(unzip(b2.pack).entries.get('manifest.json')).manifest.presentation[0];
  assert.equal(p2.offset, -3, 'offset authoré signé au manifeste');
  assert.equal(p2.offsets, undefined, 'l’authoré supplante ⇒ offsets de définition ABSENTS');
});

// ── rulings closed-pack (décisions owner §5) : labels NEUTRES par défaut + sealedSettings ──

/** barres synthétiques déterministes (patron du round-trip (b)). */
function mkCols(n) {
  const cols = ['time', 'open', 'high', 'low', 'close', 'volume'].reduce((o, k) => ((o[k] = new Float64Array(n)), o), {});
  let p = 500;
  for (let i = 0; i < n; i++) { cols.open[i] = p; p = Math.max(1, p + ((i * 2654435761 % 1000) / 1000 - 0.5) * 10); cols.close[i] = p; cols.high[i] = Math.max(cols.open[i], p) + 1; cols.low[i] = Math.min(cols.open[i], p) - 1; cols.volume[i] = 1e3; cols.time[i] = i; }
  return cols;
}

test('writer — closed : labelPolicy NEUTRAL par défaut (jetons s0/s0.a), open authoré inchangé, alias vanity gardé + LINT catalogue', async () => {
  const src = 'plot macd(close, 12, 26, 9)'; // record → names dérivés macd/signal/hist = STRUCTURE
  const { dag, maxLen } = dagOf(src);
  const closed = await buildFluxPack(dag, { ...META, name: 'X', maxLen, distribution: 'closed' });
  assert.ok(closed.ok, closed.ok ? '' : closed.error);
  const mc = parseManifest(unzip(closed.pack).entries.get('manifest.json'));
  assert.ok(mc.ok);
  assert.equal(mc.manifest.presentation[0].label, 's0', 'sans alias → jeton positionnel');
  assert.deepEqual(mc.manifest.presentation[0].names, ['s0.a', 's0.b', 's0.c'], 'names (champs de record) → jetons');
  assert.deepEqual(closed.lints, [], 'aucun label authoré = aucun lint');
  assert.equal(mc.manifest.presentation[0].mode, 'pane', 'présentation FONCTIONNELLE (kinds) intacte');
  // P4-A F1 (HIGH) : le méta LIVRÉ est neutralisé — manifeste ≡ méta ≡ API runtime, UNE vérité
  // (sans ça, module/meta.json portait label/names BRUTS dans le MÊME artefact, et l'API
  // supportée openFluxPack(...).run().sinks[].names ressortait macd/signal/hist).
  const metaC = JSON.parse(new TextDecoder().decode(unzip(closed.pack).entries.get('module/meta.json')));
  assert.equal(metaC.sinks[0].label, 's0', 'méta livré : label neutralisé');
  assert.deepEqual(metaC.sinks[0].names, ['s0.a', 's0.b', 's0.c'], 'méta livré : names = jetons (AUCUN nom de structure dans l\'artefact)');
  const opC = await openFluxPack(closed.pack);
  assert.ok(opC.ok, opC.ok ? '' : opC.error);
  const runC = opC.mod.run(mkCols(Math.min(opC.mod.capacity, 120)));
  assert.ok(runC.ok);
  assert.deepEqual(runC.sinks[0].names, ['s0.a', 's0.b', 's0.c'], 'API consommateur : run().sinks[].names = jetons');
  const closed2 = await buildFluxPack(dagOf(src).dag, { ...META, name: 'X', maxLen, distribution: 'closed' });
  assert.ok(closed2.ok);
  assert.equal(closed.packHash, closed2.packHash, 'neutral déterministe (2 builds = mêmes octets)');
  // open par défaut : AUTHORÉ — la source est livrée, les names dérivés voyagent (byte-identité goldens)
  const open = await buildFluxPack(dagOf(src).dag, { ...META, name: 'X', maxLen, source: src });
  assert.ok(open.ok);
  assert.deepEqual(parseManifest(unzip(open.pack).entries.get('manifest.json')).manifest.presentation[0].names, ['macd', 'signal', 'hist'], 'open : dérivés inchangés');
  assert.deepEqual(open.lints, [], 'lint = closed seulement');
  // alias vanity : GARDÉ sous neutral (copy d'auteur souveraine) ; nom du catalogue → LINT, jamais un refus
  const srcV = 'plot macd(close, 12, 26, 9) as macd';
  const v = await buildFluxPack(dagOf(srcV).dag, { ...META, name: 'X', maxLen: dagOf(srcV).maxLen, distribution: 'closed' });
  assert.ok(v.ok, v.ok ? '' : v.error);
  assert.equal(parseManifest(unzip(v.pack).entries.get('manifest.json')).manifest.presentation[0].label, 'macd', 'alias authoré gardé');
  assert.equal(v.lints.length, 1, 'UN lint nom-de-catalogue');
  assert.match(v.lints[0], /catalogue/);
  // Scellage P S8-A F1 : la portée closed-only n'était épinglée QUE par un open SANS alias —
  // label null n'est jamais linté, l'assert « lint = closed seulement » passait VACUEUSEMENT
  // (le mutant « lint étendu à open » survivait à la suite entière). Le pendant EXACT du cas
  // closed `v` ci-dessus : MÊME source aliasée-catalogue, en OPEN → zéro lint (un pack open
  // LIVRE sa source, il n'a aucune structure à cacher — linter serait un avertissement absurde).
  const vOpen = await buildFluxPack(dagOf(srcV).dag, { ...META, name: 'X', maxLen: dagOf(srcV).maxLen, source: srcV });
  assert.ok(vOpen.ok, vOpen.ok ? '' : vOpen.error);
  assert.deepEqual(vOpen.lints, [], 'alias-catalogue en OPEN : zéro lint (portée closed-only DISCRIMINANTE)');
  const w = await buildFluxPack(dagOf('plot macd(close, 12, 26, 9) as tendanceMaison').dag, { ...META, name: 'X', maxLen, distribution: 'closed' });
  assert.ok(w.ok);
  assert.equal(parseManifest(unzip(w.pack).entries.get('manifest.json')).manifest.presentation[0].label, 'tendanceMaison');
  assert.deepEqual(w.lints, [], 'alias hors catalogue : zéro lint');
});

test('writer — épingle BUILTIN_FIELD_NAMES : 55 champs dérivés + sous-ensemble NON-premier (scellage P S9-A F2)', () => {
  // S9-A F2 : le catalogue de champs n'était épinglé qu'en UN point — tenkan, un PREMIER champ
  // (ichimoku[0]) : le mutant « slice(0,1) » (corruption préservant les premiers champs) réduisait
  // le catalogue à 18 noms et rouvrait la fuite vanity-alias P4-F2 (kijun/senkouA/d… ne lintaient
  // plus) SANS UN ROUGE. Épingle du patron KERNEL_LEN_SLOTS : le COMPTE dérivé + des champs
  // NON-premiers de DEUX records distincts (ichimoku 2e/4e, stochastic 2e — S10-B).
  assert.equal(BUILTIN_FIELD_NAMES.length, 55, 'compte dérivé (éditer un record de surface = rouge CONSCIENT ici)');
  for (const f of ['kijun', 'senkouB', 'd']) {
    assert.ok(BUILTIN_FIELD_NAMES.includes(f), `champ NON-premier « ${f} » présent (kill du mutant tail-drop)`);
  }
});

test('writer — LINT : surface du langage (P4-A F2), casse, title, fns math, alias en forme de jeton (F3)', async () => {
  const lintsOf = async (src) => {
    const d = dagOf(src);
    const b = await buildFluxPack(d.dag, { ...META, name: 'X', maxLen: d.maxLen, distribution: 'closed' });
    assert.ok(b.ok, b.ok ? '' : b.error);
    return b.lints;
  };
  // F2 : les BUILTINS de surface (compositions dissoutes au lowering — absents de KERNEL_IDS)
  // sont EXACTEMENT les vanity-aliases probables : ils lintent désormais.
  assert.equal((await lintsOf('plot rsi(close, 14) as stochastic')).length, 1, 'builtin de surface (stochastic) → lint');
  assert.equal((await lintsOf('plot rsi(close, 14) as tenkan')).length, 1, 'champ de record de surface (tenkan/ichimoku) → lint');
  // MUT-G : insensible à la casse ; MUT-C : fns math au catalogue ; MUT-D : le chemin title
  assert.equal((await lintsOf('plot rsi(close, 14) as MACD')).length, 1, 'casse mixte (MACD) → lint');
  assert.equal((await lintsOf('plot rsi(close, 14) as log')).length, 1, 'fn math (log) → lint');
  assert.equal((await lintsOf('plot rsi(close, 14) { title: "rsi" }')).length, 1, 'title authoré = nom de catalogue → lint');
  // HOST REFS (OBS validation-P « hl2/hlc3/ohlc4 hors catalogue », owner GO 2026-07-12,
  // élargi aux frères de la table U7/U8 — HOST_REF_NAMES dérivé d'infer). MUTANT M-HR1 :
  // retirer `...HOST_REF_NAMES` de l'union writer → les 3 asserts suivants ROUGES.
  assert.equal((await lintsOf('plot rsi(close, 14) as hl2')).length, 1, 'composite source (hl2) → lint (M-HR1)');
  assert.equal((await lintsOf('plot rsi(close, 14) { title: "ohlc4" }')).length, 1, 'title = composite (ohlc4) → lint');
  assert.equal((await lintsOf('plot rsi(close, 14) as close')).length, 1, 'host ref frère (close) → lint — même classe de fuite');
  assert.equal((await lintsOf('plot rsi(close, 14) as monPrix')).length, 0, 'alias librement authoré : ZÉRO lint (contrôle)');
  // scellage U R1 OBS-2 : les ESPACES ne contournent plus le lint (comparaison trimmée) —
  // MUTANT M-HR2 : retirer le .trim() de vt → les 2 asserts suivants ROUGES.
  assert.equal((await lintsOf('plot rsi(close, 14) { title: " hl2" }')).length, 1, 'title « hl2 » préfixé d\'espace → lint quand même (M-HR2)');
  // un alias espacé est IMPARSABLE (identifiant) — la voie espace-sur-F3 n'existe que par dag
  // FORGÉ (le lint tourne sur la présentation dérivée du dag ; patron du test TOTALITÉ) :
  {
    const df = dagOf('plot rsi(close, 14)\nplot close');
    df.dag.sinks[0].label = ' s1'; // forge : jeton positionnel préfixé d'espace
    const bf = await buildFluxPack(df.dag, { ...META, name: 'X', maxLen: df.maxLen, distribution: 'closed' });
    assert.ok(bf.ok, bf.ok ? '' : bf.error);
    assert.equal(bf.lints.length, 1, 'label forgé «  s1 » espacé → F3 quand même (M-HR2)');
    assert.match(bf.lints[0], /jeton positionnel/);
  }
  // scellage U R2 A2-F2 : le chemin LABEL × CATALOGUE espacé n'était piné par rien (le trim
  // n'était verrouillé que sur title-catalogue et label-F3 — mutant « trim retiré du seul
  // chemin label×catalogue » survivant). Kill : label FORGÉ espacé/tabulé → lint catalogue.
  for (const bad of [' hl2', '\thl2']) {
    const dfl = dagOf('plot rsi(close, 14)');
    dfl.dag.sinks[0].label = bad;
    const bfl = await buildFluxPack(dfl.dag, { ...META, name: 'X', maxLen: dfl.maxLen, distribution: 'closed' });
    assert.ok(bfl.ok, bfl.ok ? '' : bfl.error);
    assert.equal(bfl.lints.length, 1, `label forgé « ${JSON.stringify(bad)} » → lint catalogue (M-HR2, chemin label)`);
    assert.match(bfl.lints[0], /répète un nom du catalogue/);
  }
  // F3 : alias EN FORME de jeton positionnel — collision silencieuse avec le jeton d'un autre sink
  const f3 = await lintsOf('plot rsi(close, 14)\nplot sma(close, 20) as s0');
  assert.equal(f3.length, 1, 'alias « s0 » sur le sink 1 → lint collision');
  assert.match(f3[0], /jeton positionnel/);
  assert.equal((await lintsOf('plot rsi(close, 14) as s0')).length, 0, 'alias = son PROPRE jeton (s0 sur sink 0) : inerte, pas de lint');
  // Scellage P S2-B F1 : les jetons AUTO ne se lintent JAMAIS — même quand ils matchent le
  // registre (pivotStandard.s1/s2/s3 ∈ BUILTIN_FIELD_NAMES, casse-piège découverte au round 2 :
  // tout pack closed ≥ 2 sinks sans alias émettait « s1 répète un nom du catalogue »).
  assert.deepEqual(await lintsOf('plot rsi(close, 14)\nplot sma(close, 20)'), [],
    'jetons auto s0/s1 (s1 ∈ registre via pivotStandard) : ZÉRO lint');
  // … et l'alias EN FORME de jeton qui matche AUSSI le registre reçoit le diagnostic UTILE :
  // la collision (F3), pas la fuite-catalogue (l'ordre des branches est porteur).
  const sAlias = await lintsOf('plot rsi(close, 14) as s1\nplot close');
  assert.equal(sAlias.length, 1, 'alias « s1 » (registre ET forme-jeton) → UN seul lint');
  assert.match(sAlias[0], /jeton positionnel/, 'le diagnostic est la COLLISION, pas le catalogue');
});

test('writer — rulings closed-only : sealedSettings/neutral sur OPEN = refus TOTAL ; closed+authored explicite = souverain', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const sealedOpen = await buildFluxPack(dag, { ...META, maxLen, source: SRC, sealedSettings: true });
  assert.equal(sealedOpen.ok, false, 'open scellé refusé (verify recompile en NOMINAL)');
  assert.match(sealedOpen.error, /réservé aux packs closed/);
  const neutralOpen = await buildFluxPack(dagOf(SRC).dag, { ...META, maxLen, source: SRC, labelPolicy: 'neutral' });
  assert.equal(neutralOpen.ok, false, 'open neutre refusé (verify re-dérive la présentation authorée)');
  assert.match(neutralOpen.error, /réservé aux packs closed/);
  // closed + authored EXPLICITE : souverain (labels dérivés assumés par l'auteur)
  const srcM = 'plot macd(close, 12, 26, 9)';
  const auth = await buildFluxPack(dagOf(srcM).dag, { ...META, name: 'X', maxLen: dagOf(srcM).maxLen, distribution: 'closed', labelPolicy: 'authored' });
  assert.ok(auth.ok, auth.ok ? '' : auth.error);
  assert.deepEqual(parseManifest(unzip(auth.pack).entries.get('manifest.json')).manifest.presentation[0].names, ['macd', 'signal', 'hist']);
});

test('writer — sealedSettings (closed) : CONST aux défauts — params [], sweep 1, méta sans paramCells, octets ≠ runtime, run ≡ interp à l\'octet', async () => {
  const src = 'plot rsi(close, input(14, 2..100))';
  const { dag, maxLen } = dagOf(src);
  const sealed = await buildFluxPack(dag, { ...META, name: 'X', maxLen, distribution: 'closed', sealedSettings: true });
  assert.ok(sealed.ok, sealed.ok ? '' : sealed.error);
  assert.equal(sealed.sweep, 1, 'UNE configuration gatée');
  const sealed2 = await buildFluxPack(dagOf(src).dag, { ...META, name: 'X', maxLen, distribution: 'closed', sealedSettings: true });
  assert.ok(sealed2.ok);
  assert.equal(sealed.packHash, sealed2.packHash, 'scellé déterministe');
  const uz = unzip(sealed.pack);
  assert.ok(uz.ok);
  const m = parseManifest(uz.entries.get('manifest.json'));
  assert.ok(m.ok);
  assert.deepEqual(m.manifest.params, [], 'AUCUN knob exposé (réglage ni fingerprintable ni ajustable)');
  assert.equal(m.manifest.gate.paramSweep, 1);
  const meta = JSON.parse(new TextDecoder().decode(uz.entries.get('module/meta.json')));
  assert.equal(meta.paramCells, undefined, 'méta CONST : pas de bloc de params');
  assert.equal(uz.entries.has('src/main.flux'), false, 'closed : source jamais livrée');
  // P4-A F4 : le manifeste enregistre le maxLen du programme RÉSOLU aux défauts (14) — pas la
  // borne du knob que le scellage vient d'EFFACER (100 : loader-gate sur-exigeant + fuite résiduelle)
  assert.equal(m.manifest.maxLen, 14, 'maxLen scellé = période réelle aux défauts, pas la borne effacée');
  // le scellé n'est PAS l'artefact runtime : émissions distinctes (const foldé vs bloc de params)
  const rt = await buildFluxPack(dagOf(src).dag, { ...META, name: 'X', maxLen, distribution: 'closed' });
  assert.ok(rt.ok);
  assert.notEqual(sealed.wasmHash, rt.wasmHash, 'const scellé ≠ runtime');
  // consommateur : open + run ≡ interp AUX DÉFAUTS, à l'octet — et aucune surface setParams
  const opened = await openFluxPack(sealed.pack);
  assert.ok(opened.ok, opened.ok ? '' : opened.error);
  const mod = opened.mod;
  assert.deepEqual(mod.paramInputIds(), [], 'aucune surface setParams');
  const n = Math.min(mod.capacity, 600);
  const cols = mkCols(n);
  const got = mod.run(cols), oracle = runDag(dag, cols); // défauts des DEUX côtés
  assert.ok(got.ok && oracle.ok);
  const gc = got.sinks[0].columns[0], oc = oracle.sinks[0].columns[0];
  // P3.2 : colonne wasm = VUE flyweight ; .buffer = toute la mémoire du module ⇒ byteOffset+length OBLIGATOIRES (sinon offset 0 = header/état). Census-gap : NON listé dans les 15 sites de rétention.
  const ga = new BigUint64Array(gc.buffer, gc.byteOffset, gc.length), oa = new BigUint64Array(oc.buffer, oc.byteOffset, oc.length);
  for (let i = 0; i < ga.length; i++) assert.equal(ga[i], oa[i], `barre ${i}`);
});

test('writer — méta livré neutral : MULTI-SINK apparié 1:1 sous réécriture T1 + canal couleur (longueur + null) — kills P4bis-A MUT-1/MUT-2', async () => {
  // 4 sinks : sma·1 (T1 réécrit : sma-to-sum + mul-one — l'appariement doit tenir SUR LE DAG
  // RÉÉCRIT), macd (3 séries), plot coloré (1 série + colonne couleur), plot simple.
  const src = 'plot sma(close, input(14, 2..100)) * 1\nplot macd(close, 12, 26, 9)\nhist = close - open\nplot hist { style: histogram, color: if hist > 0 then up else down }\nplot close';
  const d = dagOf(src);
  const b = await buildFluxPack(d.dag, { ...META, name: 'X', maxLen: d.maxLen, distribution: 'closed' });
  assert.ok(b.ok, b.ok ? '' : b.error);
  // Scellage P S2-B F1 (O1) : les jetons AUTO s1/s2/s3 matchent le registre (pivotStandard) —
  // sans l'exemption own-token de la branche catalogue, CE pack lintait ses propres jetons
  // (3 faux-positifs silencieux ici même). Le kill naturel de la classe registre↔jetons.
  assert.deepEqual(b.lints, [], 'multi-sink sans alias : ZÉRO lint (les jetons propres ne se lintent jamais)');
  const uz = unzip(b.pack);
  const man = parseManifest(uz.entries.get('manifest.json'));
  assert.ok(man.ok);
  const meta = JSON.parse(new TextDecoder().decode(uz.entries.get('module/meta.json')));
  assert.equal(meta.sinks.length, 4);
  assert.deepEqual(man.manifest.presentation.map((p) => p.label), ['s0', 's1', 's2', 's3']);
  // APPARIEMENT par indice (kill MUT-2 : un décalage i+1 casse ces égalités) :
  for (let i = 0; i < 4; i++) {
    assert.equal(meta.sinks[i].label, man.manifest.presentation[i].label, `sink ${i} : label méta ≡ manifeste`);
    const nS = man.manifest.presentation[i].names.length;
    assert.deepEqual(meta.sinks[i].names.slice(0, nS), man.manifest.presentation[i].names, `sink ${i} : names méta ≡ manifeste sur les séries`);
  }
  assert.deepEqual(man.manifest.presentation[1].names, ['s1.a', 's1.b', 's1.c'], 'macd : 3 jetons');
  // CANAL COULEUR (kill MUT-1 : names-direct rendrait une longueur 1 — la colonne couleur perdrait
  // son emplacement null et run().sinks serait difforme) :
  assert.equal(man.manifest.presentation[2].colorIdx, 1);
  assert.deepEqual(meta.sinks[2].names, ['s2.a', null], 'méta couleur : jeton de série + null en position couleur (longueur EXACTE)');
  // API consommateur de bout en bout :
  const op = await openFluxPack(b.pack);
  assert.ok(op.ok, op.ok ? '' : op.error);
  const run = op.mod.run(mkCols(Math.min(op.mod.capacity, 100)));
  assert.ok(run.ok);
  assert.deepEqual(run.sinks[2].names, ['s2.a', null], 'run() : mêmes names que le méta livré');
  assert.equal(run.sinks[1].label, 's1');
});

test('writer — TOTALITÉ : dag forgé (names/kinds) → {ok:false} PROPRE sur les 3 VOIES de présentation (P4bis-A LOW + scellage P S1-A F2 + S2-A F2)', async () => {
  // P4bis-A F2 avait mis shippedMeta sous le try — la voie NEUTRAL seule. S1-A F2 : en AUTHORED
  // (open par défaut, closed+authored explicite) le TypeError partait de derivePackPresentation
  // (sink.names.slice), calculée HORS du try. S2-A F2 : la jambe COMPILE (metaSafeKinds lit
  // sinks[].kinds) s'exécute AVANT les deux — `kinds: 42` / `kinds: [null]` jetaient encore sur
  // LES TROIS voies. Chaque jambe a désormais sa totalité : même dag forgé, même contrat.
  const d = dagOf('plot rsi(close, 14)');
  const VOIES = [
    ['closed-neutral (défaut closed)', { distribution: 'closed' }],
    ['open-authored (défaut open)', { distribution: 'open' }],
    ['closed-authored (explicite, ruling souverain)', { distribution: 'closed', labelPolicy: 'authored' }],
  ];
  const FORGERIES = [
    ['names = 42 (présentation/méta)', { names: 42 }, /assemblage/],
    ['kinds = 42 (jambe compile)', { kinds: 42 }, /compile/],
    ['kinds = [null] (jambe compile, garde !== undefined)', { kinds: [null] }, /compile/],
  ];
  for (const [fWhat, patch, msgRe] of FORGERIES) {
    const forged = { ...d.dag, sinks: [{ ...d.dag.sinks[0], ...patch }] };
    for (const [vWhat, o] of VOIES) {
      const r = await buildFluxPack(forged, { ...META, name: 'X', maxLen: d.maxLen, ...o });
      assert.equal(r.ok, false, `${fWhat} × ${vWhat} : rejet propre, jamais un throw`);
      assert.match(r.error, msgRe, `${fWhat} × ${vWhat}`);
    }
  }
});

// ── (f) T5c RETROFIT — verify DÉMASQUE une forge CANONIQUE des champs méta sensibles. L'audit :
// meta.stateBytes/paramCells/colOffsets « annoncés couverts par égalité JCS » (verify.ts:79) mais
// JAMAIS forgés individuellement (le côté opt forge colOffsets ; ici stateBytes/paramCells en plus).
// Forge re-CANONICALISÉE (passe la garde JCS d'openFluxPack) ⇒ seule la comparaison SÉMANTIQUE
// jcs(shipped)≠jcs(recompilé) de verify la démasque. Un {ok:true} sur une forge = TROU d'intégrité.
test('verify — forge CANONIQUE de meta.stateBytes/paramCells/colOffsets DÉMASQUÉE (recompile-provenance)', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC });
  assert.ok(built.ok);
  assert.ok((await verifyPack(built.pack)).ok, 'témoin : le pack honnête vérifie');
  const uz = unzip(built.pack); assert.ok(uz.ok);
  const meta0 = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(uz.entries.get('module/meta.json')));
  const forges = [];
  if (typeof meta0.stateBytes === 'number') forges.push(['stateBytes', (m) => { m.stateBytes += 8; }]);
  if (Array.isArray(meta0.paramCells)) forges.push(['paramCells', (m) => { m.paramCells = [...m.paramCells, { inputId: 9999, cell: 0 }]; }]);
  if (meta0.sinks?.[0] && Array.isArray(meta0.sinks[0].colOffsets)) forges.push(['sinks[0].colOffsets', (m) => { m.sinks[0].colOffsets = [...m.sinks[0].colOffsets, m.sinks[0].colOffsets[0] ?? 0]; }]);
  assert.ok(forges.length >= 2, `champs meta sensibles presents a forger : ${forges.map((f) => f[0]).join(', ')}`);
  for (const [name, forge] of forges) {
    const m = JSON.parse(JSON.stringify(meta0)); forge(m);
    const forgedPack = zipStore([...uz.entries].map(([n, d]) => (n === 'module/meta.json' ? { name: n, data: canonicalBytes(m) } : { name: n, data: d })));
    const v = await verifyPack(forgedPack);
    assert.equal(v.ok, false, `meta.${name} forge (canonique) DOIT etre demasquee — {ok:true} = trou d'integrite`);
  }
});

// ── P3-T2.c : le ScenePlan au pack — writer (meta.json) → loader (frontière) → verify (provenance) ──

const SRC_SCENE = 'plot ema(close, 9)\ndot { at: (bar.i, ema(close, 9)), r: 2 }';
const SRC_STATIC = 'plot close\ndot { at: (bar.i, 0/0), r: 2 }'; // scène STATIQUE : feeds 0, aucun sink feed

/** dagOf (helper scellé) n'expose pas le plan — variante T2.c. */
function dagPlanOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe : ' + src);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  assert.notEqual(res.scenePlan, null, 'source à scène attendue');
  return { dag: res.dag, scenePlan: res.scenePlan, maxLen: inf.maxLen };
}

/** re-zip du pack avec meta.json muté puis RE-CANONICALISÉ (le pattern des forges meta ci-dessus —
 * la forge reste JCS-canonique : elle passe le check « jcs(meta) ≡ livré » et n'est démasquée que
 * par la couche visée). */
function forgeMeta(pack, mutate) {
  const uz = unzip(pack);
  assert.ok(uz.ok);
  const m = JSON.parse(new TextDecoder().decode(uz.entries.get('module/meta.json')));
  mutate(m);
  return zipStore([...uz.entries].map(([n, d]) => (n === 'module/meta.json' ? { name: n, data: canonicalBytes(m) } : { name: n, data: d })));
}

test('pack T2.c — plan embarqué en OBJET : octets meta ≡ encodeScenePlan (goldens), round-trip loader VALIDÉ, déterministe', async () => {
  const { dag, scenePlan, maxLen } = dagPlanOf(SRC_SCENE);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC_SCENE, scenePlan });
  assert.ok(built.ok, built.ok ? '' : built.error);
  const metaParsed = JSON.parse(new TextDecoder().decode(unzip(built.pack).entries.get('module/meta.json')));
  assert.ok(Object.hasOwn(metaParsed, 'scenePlan'), 'clé scenePlan au meta');
  assert.equal(jcs(metaParsed.scenePlan), encodeScenePlan(scenePlan), 'JCS récursif du meta ≡ LA forme canonique des goldens (aucun double-échappement)');
  const opened = await openFluxPack(built.pack);
  assert.ok(opened.ok, opened.ok ? '' : opened.error);
  assert.equal(jcs(opened.scenePlan), encodeScenePlan(scenePlan), 'round-trip : plan rendu (validé) ≡ plan produit');
  assert.ok(!Object.hasOwn(opened.mod.meta, 'scenePlan'), 'CompiledMeta jamais gonflé — plan STRIPPÉ de la méta compute (cache IDB/transport worker ; pin T2.d, finding A-r2 β)');
  const again = dagPlanOf(SRC_SCENE); // reproductibilité par VALEUR (autre instance du plan), gate rebuild §2.6
  const built2 = await buildFluxPack(again.dag, { ...META, maxLen: again.maxLen, source: SRC_SCENE, scenePlan: again.scenePlan });
  assert.ok(built2.ok);
  assert.equal(built.packHash, built2.packHash, 'pack à scène DÉTERMINISTE');
});

test('pack T2.c — compute-seul : clé ABSENTE du meta (packs pré-T2.c byte-identiques), loader rend null ; scenePlan:null ≡ omis', async () => {
  const { dag, maxLen } = dagOf(SRC);
  const a = await buildFluxPack(dag, { ...META, maxLen, source: SRC });
  const b = await buildFluxPack(dagOf(SRC).dag, { ...META, maxLen, source: SRC, scenePlan: null });
  assert.ok(a.ok && b.ok);
  assert.ok(!Object.hasOwn(JSON.parse(new TextDecoder().decode(unzip(a.pack).entries.get('module/meta.json'))), 'scenePlan'), 'aucune clé sur un pack compute');
  assert.equal(a.packHash, b.packHash, 'scenePlan:null ≡ omis : mêmes octets');
  const opened = await openFluxPack(a.pack);
  assert.ok(opened.ok);
  assert.equal(opened.scenePlan, null);
});

test('pack T2.c — WRITER fail-closed : le plan d’un AUTRE script ≠ module compilé est refusé à la source (A-LOW-2)', async () => {
  const foreign = dagPlanOf(SRC_SCENE).scenePlan; // feeds 1
  const { dag, maxLen } = dagOf(SRC); // module compute : 0 colonne feed
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC, scenePlan: foreign });
  assert.equal(built.ok, false);
  assert.match(built.error, /scenePlan/);
});

test('pack T2.c — LOADER frontière non-fiable : plan forgé REJETÉ nommément, omission LOADABLE (la provenance = verify)', async () => {
  const { dag, scenePlan, maxLen } = dagPlanOf(SRC_SCENE);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC_SCENE, scenePlan });
  assert.ok(built.ok);
  const rejects = [
    ['non-objet', (m) => { m.scenePlan = 42; }],
    ['clé étrangère', (m) => { m.scenePlan.zzz = 1; }],
    ['version', (m) => { m.scenePlan.v = 'scene-99'; }],
    ['feeds ≠ colonnes réelles du sink feed', (m) => { m.scenePlan.feeds = 7; }],
  ];
  for (const [name, forge] of rejects) {
    const r = await openFluxPack(forgeMeta(built.pack, forge));
    assert.equal(r.ok, false, `forge « ${name} » : le loader DOIT refuser`);
    assert.match(r.error, /scenePlan/, `forge « ${name} » : cause nommée`);
  }
  const omitted = await openFluxPack(forgeMeta(built.pack, (m) => { delete m.scenePlan; }));
  assert.ok(omitted.ok, 'l’omission passe le LOADER (forme légale — legacy/compute)');
  assert.equal(omitted.scenePlan, null);
});

test('pack T2.c — VERIFY provenance TOTALE du plan : altération, omission ET injection démasquées', async () => {
  const { dag, scenePlan, maxLen } = dagPlanOf(SRC_SCENE);
  const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC_SCENE, scenePlan });
  assert.ok(built.ok);
  assert.deepEqual(await verifyPack(built.pack), { ok: true, verifiable: true }, 'pack honnête à scène = vérifiable');
  // ALTÉRATION bien-formée : passe le loader (schéma-valide), démasquée par ≠ recompilation
  const altered = forgeMeta(built.pack, (m) => { m.scenePlan.nodes[0].props.r = { p: 'const', v: 9 }; });
  assert.ok((await openFluxPack(altered)).ok, 'préalable : la forge est schéma-valide');
  const vAlt = await verifyPack(altered);
  assert.equal(vAlt.ok, false);
  assert.match(vAlt.error, /plan forgé/);
  // OMISSION : loadable, INVÉRIFIABLE (le display muet d’une source à scène est une forge)
  const vOm = await verifyPack(forgeMeta(built.pack, (m) => { delete m.scenePlan; }));
  assert.equal(vOm.ok, false);
  assert.match(vOm.error, /présence|omission/);
  // INJECTION (l’autre sens) : plan STATIQUE (feeds 0 — passe la forme d’un pack sans sink feed)
  // greffé sur un pack compute-seul : loadable, invérifiable
  const staticPlan = dagPlanOf(SRC_STATIC).scenePlan;
  const cd = dagOf(SRC);
  const computeBuilt = await buildFluxPack(cd.dag, { ...META, maxLen: cd.maxLen, source: SRC });
  assert.ok(computeBuilt.ok);
  const injected = forgeMeta(computeBuilt.pack, (m) => { m.scenePlan = staticPlan; });
  assert.ok((await openFluxPack(injected)).ok, 'préalable : le plan statique passe la forme (0 colonne feed)');
  const vInj = await verifyPack(injected);
  assert.equal(vInj.ok, false);
  assert.match(vInj.error, /présence|omission/);
});

test('pack T2.c — SNAP_LAYOUT_VER NON bumpé : le plan est du MÉTA de pack, jamais du layout d’état snapshot', () => {
  // T2.c n’ajoute RIEN à la région d’état wasm (les colonnes feed sont des colonnes sink
  // ORDINAIRES, au layout depuis T2.b) — bumper invaliderait les snapshots IDB de TOUS les
  // packs pour rien. Si ce pin rougit : quelqu’un a re-layouté l’état — vérifier que c’est
  // VOULU et INDÉPENDANT du plan (le scenePlan ne doit JAMAIS exiger un bump).
  assert.equal(SNAP_LAYOUT_VER, 'snap-layout-v2');
});

// R92-Z2 (lane assets) — le miroir writer↔loader pour les packs D'ACTIF (A9).
test('S10.1 (§10) — pack : un MARK et un FILL COLORÉS round-trippent (colorIdx voyage, run ≡ interp, verify OK)', async () => {
  // La tranche ajoute DEUX formes de sink porteuses d'une colonne u32. Le pack est le
  // consommateur le plus éloigné du langage : manifeste (miroir PackPresentationSink), module
  // compilé, verify. Un canal qui compile mais ne SURVIT pas au pack serait un demi-produit.
  for (const [sk, src] of [
    ['mark', 'mark close > open { color: if close > open then up else down }'],
    ['fill', 'fill ema(close, 3) .. ema(close, 8) { color: mix(down, up, (close - low) / (high - low)) }'],
  ]) {
    const { dag, maxLen } = dagOf(src);
    const built = await buildFluxPack(dag, { ...META, maxLen, source: src });
    assert.ok(built.ok, built.ok ? '' : built.error);
    const op = await openFluxPack(built.pack);
    assert.ok(op.ok, op.ok ? '' : op.error);
    const p0 = op.manifest.presentation[0];
    assert.equal(p0.s, sk);
    const ci = sk === 'mark' ? 1 : 2;
    assert.equal(p0.colorIdx, ci, `${sk} : la capacité couleur voyage dans le manifeste`);
    // les `names` décrivent les SÉRIES SEULES — jamais de série FANTÔME pour la colonne couleur
    assert.equal(p0.names.length, ci, `${sk} : ${ci} jeton(s) de série, la couleur n'en est pas une`);
    // run() du module packé ≡ interp à l'octet, canal couleur COMPRIS (I7 au travers du pack)
    const n = Math.min(op.mod.capacity, 64);
    const run = op.mod.run(mkCols(n));
    assert.ok(run.ok, 'run du module packé');
    assert.equal(run.sinks[0].columns.length, ci + 1, `${sk} : le sink packé porte ses ${ci} colonne(s) + la couleur`);
    const ref = runDag(dag, mkCols(n));
    assert.ok(ref.ok);
    for (let j = 0; j <= ci; j++) {
      assert.deepEqual(Array.from(run.sinks[0].columns[j]), Array.from(ref.sinks[0].columns[j]), `${sk} : colonne ${j} du pack ≡ interp`);
    }
    const ver = await verifyPack(built.pack);
    assert.ok(ver.ok, ver.ok ? '' : ver.error);
  }
});

test('writer/loader R92-Z2 — pack D\'ACTIF : openFluxPack + verifyPack OK + run ≡ interp (assetKeys/stageAsset)', async () => {
  // FINDING [MED] : buildFluxPack émet `assetKeys` (meta.json, feature T2) + l'export wasm
  // `stageAsset`, mais le loader D2 ne les listait pas (schéma fermé META_KEYS + allowlist
  // EXPORT_ALLOW) ⇒ openFluxPack ET verifyPack REJETAIENT TOUT pack d'actif (« clé inconnue
  // assetKeys », puis « export interdit stageAsset » = 2ᵉ trou trouvé au balayage pilote). Le
  // writer croyait réussir (packHash rendu) → artefact corrompu de naissance. T2 a ajouté la
  // surface wasm sans étendre les 2 miroirs loader. Fix : assetKeys→META_KEYS,
  // stageAsset→EXPORT_ALLOW (ALLOW-seul, comme warmupRange — les packs non-actif intacts).
  const n = 40;
  const cols = ['time', 'open', 'high', 'low', 'close', 'volume'].reduce((o, k) => ((o[k] = new Float64Array(n)), o), {});
  for (let i = 0; i < n; i++) { cols.time[i] = i; cols.open[i] = 100 + i; cols.close[i] = 101 + i; cols.high[i] = 103 + i; cols.low[i] = 99 + i; cols.volume[i] = 1e3; }
  const av = (b) => { const a = {}; for (const k of ['open', 'high', 'low', 'close', 'volume']) { a[k] = new Float64Array(n); for (let i = 0; i < n; i++) a[k][i] = b + i + (k === 'high' ? 1 : k === 'low' ? -1 : 0); } return a; };
  cols.assets = { 'BTC-USD': av(60000), 'ETH-USD': av(3000) };
  for (const SRC of ['plot series("BTC-USD").close', 'plot series("BTC-USD").close / series("ETH-USD").close', 'plot ema(series("BTC-USD").close, 5)']) {
    const { dag, maxLen } = dagOf(SRC);
    const built = await buildFluxPack(dag, { ...META, maxLen, source: SRC });
    assert.ok(built.ok, `build ${SRC}`);
    const opened = await openFluxPack(built.pack);
    assert.ok(opened.ok, `openFluxPack REFUSAIT le pack d'actif [${SRC}] : ${opened.ok === false ? opened.error : ''}`);
    const verified = await verifyPack(built.pack);
    assert.ok(verified.ok, `verifyPack REFUSAIT le pack d'actif [${SRC}] : ${verified.ok === false ? verified.error : ''}`);
    const got = opened.mod.run(cols), oracle = runDag(dag, cols);
    assert.ok(got.ok && oracle.ok, `run ${SRC}: ${got.ok ? '' : got.error}${oracle.ok ? '' : oracle.error}`);
    const gc = got.sinks[0].columns[0], oc = oracle.sinks[0].columns[0];
    const ga = new BigUint64Array(gc.buffer, gc.byteOffset, gc.length), oa = new BigUint64Array(oc.buffer, oc.byteOffset, oc.length);
    for (let i = 0; i < ga.length; i++) assert.equal(ga[i], oa[i], `run(pack)≡interp barre ${i} (${SRC})`);
  }
});
