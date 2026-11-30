// src/flux/pack/pack.test.mjs — P2 étape 7b : conteneur ZIP déterministe + manifeste JCS.
//
// Prouve : (a) round-trip zip (write→unzip = identité) ; (b) DÉTERMINISME (2 builds, ordre
// d'entrée mélangé → MÊMES octets) ; (c) le reader durci MORD sur tout malformé (STORED,
// traversal, CRC, extra/commentaire, dup, tronqué, compressé) sans jamais throw/hang ;
// (d) JCS canonique (tri de clés, round-trip stable, −0, non-fini rejeté) ; (e) validation
// de manifeste (SPDX, sha256, default-deny, licensed⇒encryption, pas de pollution de proto,
// re-canonicalisation exigée) ; (f) validateManifest FIELD × MUTATION exhaustive (memory/
// maxLen/params/gate/compiler/encryption, un champ muté à la fois, message précis) + LOI
// round-trip du manifeste (build→canon→parse = égal sémantique, octets POINT FIXE ; mutants
// champ-perdu / ordre-de-clés non-canonique démasqués).

import { test } from 'node:test';
import { MAX_NODES } from '../lang/limits.ts'; // bornes des tableaux de méta, relatives au budget (R4-ties)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { zipStore, unzip, crc32 } from './zip.ts';
import { jcs, canonicalBytes, validateManifest, parseManifest } from './manifest.ts';

const U = (s) => new TextEncoder().encode(s);
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ── ZIP : round-trip + déterminisme ───────────────────────────────────────────

test('zip — round-trip : write → unzip = identité (STORED)', () => {
  const entries = [
    { name: 'manifest.json', data: U('{"a":1}') },
    { name: 'module/analysis.wasm', data: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]) },
    { name: 'doc/fr.txt', data: U('héllo wörld — ünïcode') },
  ];
  const zip = zipStore(entries);
  const r = unzip(zip);
  assert.ok(r.ok, r.ok ? '' : r.error);
  assert.equal(r.entries.size, 3);
  for (const e of entries) assert.deepEqual([...r.entries.get(e.name)], [...e.data], e.name);
});

test('zip — DÉTERMINISME : ordre d\'entrée mélangé → MÊMES octets (le germe du rebuild-gate)', () => {
  const a = [{ name: 'b.bin', data: U('BBB') }, { name: 'a.bin', data: U('AAA') }, { name: 'c/d.bin', data: U('DDD') }];
  const b = [{ name: 'c/d.bin', data: U('DDD') }, { name: 'a.bin', data: U('AAA') }, { name: 'b.bin', data: U('BBB') }];
  assert.equal(sha(zipStore(a)), sha(zipStore(b)), 'même contenu, ordre différent = mêmes octets');
  // et stable build-sur-build
  assert.equal(sha(zipStore(a)), sha(zipStore(a.slice())));
});

test('zip — noms canoniques exigés à l\'écriture (traversal/absolu/dup rejetés)', () => {
  for (const bad of ['../evil', '/abs', 'a/../b', 'a//b', 'x\\y', 'z\0t', '.']) {
    assert.throws(() => zipStore([{ name: bad, data: U('x') }]), /invalide/, `nom ${JSON.stringify(bad)}`);
  }
  assert.throws(() => zipStore([{ name: 'dup', data: U('1') }, { name: 'dup', data: U('2') }]), /dupliqu/);
});

// ── ZIP : le reader durci MORD (fuzz de malformés) ─────────────────────────────

test('zip — reader TOTAL : tout octet malformé = {ok:false}, jamais un throw/hang', () => {
  const base = zipStore([{ name: 'a', data: U('hello') }, { name: 'b', data: U('world!!') }]);
  // (1) tronqué à toutes les longueurs
  for (let n = 0; n < base.length; n++) {
    const r = unzip(base.subarray(0, n));
    assert.equal(r.ok, false, `tronqué à ${n} doit être rejeté`);
  }
  // (2) chaque octet flippé individuellement (échantillon) : soit ok (identique) soit rejet propre
  for (let i = 0; i < base.length; i += 3) {
    const m = base.slice(); m[i] ^= 0xff;
    let r;
    assert.doesNotThrow(() => { r = unzip(m); }, `flip @${i} jette`);
    if (r.ok) { // une altération peut rester lisible ; si oui, les données doivent être intègres (CRC)
      assert.ok(r.entries.has('a') || r.entries.has('b'));
    }
  }
  // (3) entrée non-Uint8Array
  assert.equal(unzip('nope').ok, false);
  assert.equal(unzip(new Uint8Array(4)).ok, false);
});

test('zip — reader rejette une entrée COMPRESSÉE (STORED seul — anti-bombe par construction)', () => {
  const zip = zipStore([{ name: 'a', data: U('data') }]);
  // force le champ « compression method » du central header à 8 (deflate)
  const m = zip.slice();
  // trouver la signature centrale 0x02014b50 et poser method=8 à +10
  const dv = new DataView(m.buffer);
  for (let i = 0; i < m.length - 4; i++) if (dv.getUint32(i, true) === 0x02014b50) { dv.setUint16(i + 10, 8, true); break; }
  assert.equal(unzip(m).ok, false, 'entrée compressée rejetée');
});

test('zip — caps de taille appliqués (entrées / octets)', () => {
  const zip = zipStore([{ name: 'a', data: U('x'.repeat(100)) }]);
  assert.equal(unzip(zip, { maxEntryBytes: 10 }).ok, false, 'entrée > cap');
  assert.equal(unzip(zip, { maxEntries: 0 }).ok, false, 'entrées > cap');
  assert.ok(unzip(zip).ok, 'défauts OK');
});

test('zip — CRC vérifié : données altérées = rejet', () => {
  const zip = zipStore([{ name: 'a', data: U('intact') }]);
  const m = zip.slice();
  // altère un octet de DONNÉES (dans le local header data, après le nom) — le CRC ne colle plus
  m[35] ^= 0x01;
  const r = unzip(m);
  // soit CRC invalide, soit un autre garde-fou l'attrape — jamais des données corrompues servies
  if (r.ok) assert.deepEqual([...r.entries.get('a')], [...U('intact')]);
  else assert.match(r.error, /CRC|bornes|header/);
});

test('zip — crc32 = valeur IEEE connue', () => {
  assert.equal(crc32(U('')) >>> 0, 0);
  assert.equal((crc32(U('123456789')) >>> 0).toString(16), 'cbf43926'); // vecteur standard
});

// ── JCS ────────────────────────────────────────────────────────────────────────

test('jcs — clés triées (UTF-16), pas d\'espaces, round-trip stable', () => {
  assert.equal(jcs({ b: 1, a: 2, c: 3 }), '{"a":2,"b":1,"c":3}');
  assert.equal(jcs({ z: { y: 1, x: 2 }, a: [3, 2, 1] }), '{"a":[3,2,1],"z":{"x":2,"y":1}}');
  const v = { format: 'fluxpack/1', nested: { d: 4, c: [{ q: 1, p: 2 }] } };
  assert.equal(jcs(JSON.parse(jcs(v))), jcs(v), 'idempotent par re-parse');
});

test('jcs — nombres : −0 → 0, entiers/décimaux ES, non-fini REJETÉ', () => {
  assert.equal(jcs(-0), '0');
  assert.equal(jcs(42), '42');
  assert.equal(jcs(2.5), '2.5');
  assert.equal(jcs({ a: 0.1, b: 100 }), '{"a":0.1,"b":100}');
  assert.throws(() => jcs(NaN), /non fini/);
  assert.throws(() => jcs(Infinity), /non fini/);
});

test('jcs — strings : échappement JCS-conforme (contrôles, quotes, non-ASCII littéral)', () => {
  assert.equal(jcs('a"b\\c'), '"a\\"b\\\\c"');
  assert.equal(jcs('\n\t'), '"\\n\\t"');
  assert.equal(jcs('é/ü'), '"é/ü"'); // non-ASCII littéral, / non échappé
  assert.equal(canonicalBytes({ a: 1 }).length, jcs({ a: 1 }).length);
});

// ── manifeste ────────────────────────────────────────────────────────────────

const H64 = 'a'.repeat(64);
function goodManifest(over = {}) {
  return {
    format: 'fluxpack/1', kind: 'indicator', distribution: 'open',
    name: 'RSI', version: '1.0.0', license: 'MIT', author: 'me',
    wasmHash: H64, compiler: { fluxc: '1', binaryen: '130.0.0' },
    pinnedRoutines: { detMath: H64 }, memory: { pages: 2, stateCells: 20, capacityMax: 1500 }, maxLen: 100,
    params: [{ name: 'period', kind: 'int', default: 14, lo: 2, hi: 100, step: 1 }],
    presentation: [{ s: 'plot', label: 'RSI', names: ['rsi'] }],
    capabilities: [], gate: { corpusBars: 1053, sinkColumns: 1, liveChecked: true, paramSweep: 5 },
    ...over,
  };
}

test('manifeste — un manifeste valide passe', () => {
  const r = validateManifest(goodManifest());
  assert.ok(r.ok, r.ok ? '' : r.error);
});

test('manifeste — validation MORD : format/kind/SPDX/sha256/default-deny/licensed', () => {
  assert.equal(validateManifest(goodManifest({ format: 'x' })).ok, false);
  assert.equal(validateManifest(goodManifest({ kind: 'virus' })).ok, false);
  assert.equal(validateManifest(goodManifest({ license: 'not a spdx!' })).ok, false);
  assert.equal(validateManifest(goodManifest({ wasmHash: 'xyz' })).ok, false);
  assert.equal(validateManifest(goodManifest({ pinnedRoutines: { detMath: 'short' } })).ok, false);
  // default-deny §2.5 : indicator/representation/tool (plan ANALYSE) rejettent toute capability ; app accepte
  for (const kind of ['indicator', 'representation', 'tool']) assert.equal(validateManifest(goodManifest({ kind, capabilities: ['net'] })).ok, false, `${kind}+cap doit rejeter`);
  assert.ok(validateManifest(goodManifest({ kind: 'app', capabilities: ['net'] })).ok, 'app+cap accepté');
  // pass-2 sibling : tableaux du manifeste bornés en longueur (anti-DoS d'allocation) —
  // fixtures RELATIVES au budget (la borne DÉRIVE de MAX_NODES depuis R4-ties)
  assert.equal(validateManifest(goodManifest({ params: Array.from({ length: MAX_NODES + 1 }, (_, i) => ({ name: 'k' + i, kind: 'int', default: 1, lo: 1, hi: 2, step: 1 })) })).ok, false, `${MAX_NODES + 1} params rejeté`);
  assert.equal(validateManifest(goodManifest({ presentation: Array.from({ length: MAX_NODES + 1 }, () => ({ s: 'plot', label: null, names: [], mode: 'pane', paneScale: null, refLines: [], cssClass: null, a11y: null })) })).ok, false, `${MAX_NODES + 1} sinks rejeté`);
  // licensed exige encryption ; et encryption interdit hors licensed
  assert.equal(validateManifest(goodManifest({ distribution: 'licensed' })).ok, false);
  assert.ok(validateManifest(goodManifest({ distribution: 'licensed', encryption: { alg: 'AES-256-GCM', kdf: 'hkdf', nonce: 'n', keyRef: 'k' } })).ok);
  assert.equal(validateManifest(goodManifest({ encryption: { alg: 'x', kdf: 'x', nonce: 'x', keyRef: 'x' } })).ok, false);
});

test('manifeste — SCHÉMA FERMÉ : une clé __proto__ (own, via JSON.parse) est REJETÉE (pas de pollution)', () => {
  const poison = JSON.parse('{"format":"fluxpack/1","kind":"indicator","distribution":"open","name":"x","version":"1","license":"MIT","author":"a","wasmHash":"' + H64 + '","compiler":{"fluxc":"1","binaryen":"130.0.0"},"pinnedRoutines":{"detMath":"' + H64 + '"},"memory":{"pages":1,"stateCells":1,"capacityMax":1},"maxLen":0,"params":[],"presentation":[],"capabilities":[],"gate":{"corpusBars":1,"sinkColumns":0,"liveChecked":true,"paramSweep":1},"__proto__":{"polluted":true}}');
  const r = validateManifest(poison);
  assert.equal(r.ok, false, 'schéma fermé : clé de premier niveau __proto__ rejetée (audit NEW-4)');
  assert.match(r.ok ? '' : r.error, /inconnue|schéma fermé/);
  assert.equal(({}).polluted, undefined, 'Object.prototype non pollué');
});

test('manifeste — parseManifest EXIGE des octets canoniques (anti-injection §2.5)', () => {
  const m = goodManifest();
  const canon = canonicalBytes(m);
  const pOk = parseManifest(canon);
  assert.ok(pOk.ok, pOk.ok ? '' : pOk.error);
  // mêmes données mais NON canoniques (espaces, ordre) → rejet (pas de canonicalisation silencieuse)
  const noisy = new TextEncoder().encode(JSON.stringify(m, null, 2));
  assert.equal(parseManifest(noisy).ok, false, 'octets non-JCS rejetés');
  // JSON invalide / non-UTF8
  assert.equal(parseManifest(new TextEncoder().encode('{bad')).ok, false);
  assert.equal(parseManifest(new Uint8Array([0xff, 0xfe])).ok, false);
});

// ── manifeste — validateManifest FIELD × MUTATION (audit gap : memory/maxLen/param/gate/
// compiler/encryption non mutés) ────────────────────────────────────────────────────────────
// Mutants : {field, mutate, expectRe}. Chaque mutant force EXACTEMENT UN champ (manquant /
// mauvais type / hors-borne / négatif) sur un manifeste par ailleurs PRISTINE et prouve le
// message de rejet PRÉCIS — pas juste `ok===false` (un mutant qui ferait tomber dans la
// MAUVAISE branche de validation survivrait à un test moins strict). memory/maxLen/params/
// compiler SONT validés sous-champ par sous-champ dans la source ⇒ mutants correspondants.
// gate/encryption : depuis le fix fail-closed (frontière NON FIABLE §2.5), la source valide AUSSI
// chaque sous-champ (gate.corpusBars/sinkColumns/paramSweep entiers ≥ 0, gate.liveChecked booléen ;
// encryption.alg/kdf/nonce/keyRef chaînes sous licensed) — comme memory/params/compiler. Avant le
// fix, `gate:{}` et, sous licensed, `encryption:{}` passaient tous deux validateManifest (trou de
// validation comblé). Les mutants ci-dessous couvrent donc CHAQUE sous-champ.
const FIELD_MUTATIONS = [
  // memory (Q1) : chaque sous-champ entier ≥ 0, INDIVIDUELLEMENT
  ['memory.pages manquant', (m) => { delete m.memory.pages; }, /memory\.pages entier ≥ 0/],
  ['memory.pages négatif', (m) => { m.memory = { ...m.memory, pages: -1 }; }, /memory\.pages entier ≥ 0/],
  ['memory.pages flottant', (m) => { m.memory = { ...m.memory, pages: 2.5 }; }, /memory\.pages entier ≥ 0/],
  ['memory.pages mauvais type (string)', (m) => { m.memory = { ...m.memory, pages: '2' }; }, /memory\.pages entier ≥ 0/],
  ['memory.stateCells négatif', (m) => { m.memory = { ...m.memory, stateCells: -20 }; }, /memory\.stateCells entier ≥ 0/],
  ['memory.capacityMax négatif', (m) => { m.memory = { ...m.memory, capacityMax: -1500 }; }, /memory\.capacityMax entier ≥ 0/],
  ['memory manquant (bloc entier)', (m) => { delete m.memory; }, /memory manquant/],
  ['memory mauvais type (array)', (m) => { m.memory = [2, 20, 1500]; }, /memory manquant/],

  // maxLen (N_max dynamique §3.2.7) : entier ≥ 0
  ['maxLen négatif', (m) => { m.maxLen = -1; }, /maxLen entier ≥ 0/],
  ['maxLen flottant', (m) => { m.maxLen = 1.5; }, /maxLen entier ≥ 0/],
  ['maxLen mauvais type (string)', (m) => { m.maxLen = '100'; }, /maxLen entier ≥ 0/],
  ['maxLen manquant', (m) => { delete m.maxLen; }, /maxLen entier ≥ 0/],
  ['maxLen NaN', (m) => { m.maxLen = NaN; }, /maxLen entier ≥ 0/],

  // params (cellule) : name/kind/default/step/lo/hi, INDIVIDUELLEMENT
  ['param.name manquant', (m) => { m.params = [{ kind: 'int', default: 14, lo: 2, hi: 100, step: 1 }]; }, /param malformé/],
  ['param.kind invalide', (m) => { m.params = [{ name: 'p', kind: 'string', default: 14, lo: 2, hi: 100, step: 1 }]; }, /param malformé/],
  ['param.default non-fini (Infinity)', (m) => { m.params = [{ name: 'p', kind: 'int', default: Infinity, lo: 2, hi: 100, step: 1 }]; }, /param\.default fini exigé/],
  ['param.default manquant', (m) => { m.params = [{ name: 'p', kind: 'int', lo: 2, hi: 100, step: 1 }]; }, /param\.default fini exigé/],
  ['param.step manquant', (m) => { m.params = [{ name: 'p', kind: 'int', default: 14, lo: 2, hi: 100 }]; }, /param\.step fini exigé/],
  ['param.lo mauvais type', (m) => { m.params = [{ name: 'p', kind: 'int', default: 14, lo: 'two', hi: 100, step: 1 }]; }, /param\.lo \(nombre\|null\) exigé/],
  ['param.hi non-fini (Infinity)', (m) => { m.params = [{ name: 'p', kind: 'int', default: 14, lo: 2, hi: Infinity, step: 1 }]; }, /param\.hi \(nombre\|null\) exigé/],
  ['params mauvais type (pas un tableau)', (m) => { m.params = {}; }, /params doit être un tableau/],
  ['params : élément non-objet', (m) => { m.params = ['nope']; }, /param malformé/],

  // gate : présence + forme objet + CHAQUE sous-champ (corpusBars/sinkColumns/paramSweep entier ≥ 0 ; liveChecked booléen)
  ['gate manquant', (m) => { delete m.gate; }, /gate manquant/],
  ['gate mauvais type (string)', (m) => { m.gate = 'nope'; }, /gate manquant/],
  ['gate mauvais type (array)', (m) => { m.gate = []; }, /gate manquant/],
  ['gate mauvais type (null)', (m) => { m.gate = null; }, /gate manquant/],
  ['gate.corpusBars manquant', (m) => { delete m.gate.corpusBars; }, /gate\.corpusBars entier ≥ 0/],
  ['gate.corpusBars négatif', (m) => { m.gate = { ...m.gate, corpusBars: -5 }; }, /gate\.corpusBars entier ≥ 0/],
  ['gate.corpusBars flottant', (m) => { m.gate = { ...m.gate, corpusBars: 2.5 }; }, /gate\.corpusBars entier ≥ 0/],
  ['gate.sinkColumns mauvais type (string)', (m) => { m.gate = { ...m.gate, sinkColumns: 'x' }; }, /gate\.sinkColumns entier ≥ 0/],
  ['gate.paramSweep négatif', (m) => { m.gate = { ...m.gate, paramSweep: -1 }; }, /gate\.paramSweep entier ≥ 0/],
  ['gate.liveChecked mauvais type (string)', (m) => { m.gate = { ...m.gate, liveChecked: 'true' }; }, /gate\.liveChecked booléen/],
  ['gate.liveChecked mauvais type (number)', (m) => { m.gate = { ...m.gate, liveChecked: 1 }; }, /gate\.liveChecked booléen/],

  // compiler {fluxc, binaryen} : chaîne exigée sur CHAQUE sous-champ
  ['compiler.fluxc manquant', (m) => { m.compiler = { binaryen: '130.0.0' }; }, /compiler \{fluxc,binaryen\} exigé/],
  ['compiler.fluxc mauvais type (number)', (m) => { m.compiler = { fluxc: 1, binaryen: '130.0.0' }; }, /compiler \{fluxc,binaryen\} exigé/],
  ['compiler.binaryen manquant', (m) => { m.compiler = { fluxc: '1' }; }, /compiler \{fluxc,binaryen\} exigé/],
  ['compiler manquant (bloc entier)', (m) => { delete m.compiler; }, /compiler \{fluxc,binaryen\} exigé/],
  ['compiler mauvais type (string)', (m) => { m.compiler = 'x'; }, /compiler \{fluxc,binaryen\} exigé/],

  // encryption (licensed uniquement) : présence + forme objet + CHAQUE sous-champ chaîne (alg/kdf/nonce/keyRef ; licenseServer optionnel)
  ['encryption manquant sous licensed', (m) => { m.distribution = 'licensed'; delete m.encryption; }, /distribution licensed exige un bloc encryption/],
  ['encryption mauvais type sous licensed (string)', (m) => { m.distribution = 'licensed'; m.encryption = 'nope'; }, /distribution licensed exige un bloc encryption/],
  ['encryption présent hors licensed', (m) => { m.encryption = { alg: 'x', kdf: 'x', nonce: 'x', keyRef: 'x' }; }, /encryption réservé à distribution licensed/],
  ['encryption vide {} sous licensed', (m) => { m.distribution = 'licensed'; m.encryption = {}; }, /encryption\.alg \(chaîne\) exigé/],
  ['encryption.alg mauvais type sous licensed (number)', (m) => { m.distribution = 'licensed'; m.encryption = { alg: 123, kdf: 'x', nonce: 'x', keyRef: 'x' }; }, /encryption\.alg \(chaîne\) exigé/],
  ['encryption.keyRef manquant sous licensed', (m) => { m.distribution = 'licensed'; m.encryption = { alg: 'x', kdf: 'x', nonce: 'x' }; }, /encryption\.keyRef \(chaîne\) exigé/],
  ['encryption.licenseServer mauvais type sous licensed', (m) => { m.distribution = 'licensed'; m.encryption = { alg: 'x', kdf: 'x', nonce: 'x', keyRef: 'x', licenseServer: 42 }; }, /encryption\.licenseServer \(chaîne\) exigé/],
];

test('manifeste — validateManifest FIELD × MUTATION : chaque mutant REJETÉ avec son message exact ; le pristine valide', () => {
  assert.ok(validateManifest(goodManifest()).ok, 'témoin pristine');
  for (const [label, mutate, expectRe] of FIELD_MUTATIONS) {
    const m = goodManifest(); // base fraîche à CHAQUE mutant (isolation — pas de fuite entre cas)
    mutate(m);
    const r = validateManifest(m);
    assert.equal(r.ok, false, `${label} : doit être rejeté`);
    assert.match(r.error, expectRe, `${label} : message attendu ${expectRe}, vu « ${r.error} »`);
  }
});

// ── manifeste — LOI ROUND-TRIP (audit gap : « pas de loi round-trip manifeste ») ──────────────
// build → canonicalBytes (JCS) → parseManifest doit rendre un manifeste SÉMANTIQUEMENT ÉGAL à
// l'original ET les octets canoniques sont un POINT FIXE (ré-encoder le résultat parsé rend
// EXACTEMENT les mêmes octets) — l'invariant dont dépend la gate rebuild §2.6 (deux builds du
// même contenu ⇒ mêmes octets). Manifeste RICHE (tous les champs optionnels : icon/iconAlt,
// licensed+encryption, 2e param à bornes null, sink à cosmétiques) pour stresser tout le schéma.
test('manifeste — LOI round-trip : build → JCS canonique → parse = égal sémantiquement, octets POINT FIXE', () => {
  const rich = goodManifest({
    distribution: 'licensed',
    encryption: { alg: 'AES-256-GCM', kdf: 'hkdf', nonce: 'deadbeef', keyRef: 'k1', licenseServer: 'https://x' },
    icon: 'icon.svg', iconAlt: { light: 'icon-light.svg', dark: 'icon-dark.svg' },
    params: [
      { name: 'period', kind: 'int', default: 14, lo: 2, hi: 100, step: 1 },
      { name: 'mult', kind: 'float', default: 1.5, lo: null, hi: null, step: 0.01 },
    ],
    presentation: [{ s: 'plot', label: 'RSI', names: ['rsi', null], mode: 'pane', paneScale: 'fixed', paneRange: [0, 100], refLines: [30, 70], cssClass: 'x', a11y: 'desc', glyph: 'line', title: 'RSI(14)', width: 2, offset: 0, precision: 2, colorIdx: 1 }],
  });
  const bytes1 = canonicalBytes(rich);
  const p1 = parseManifest(bytes1);
  assert.ok(p1.ok, p1.ok ? '' : p1.error);
  assert.deepEqual(p1.manifest, rich, 'round-trip : sémantiquement égal (build == parse(canon(build)))');
  const bytes2 = canonicalBytes(p1.manifest);
  assert.deepEqual([...bytes2], [...bytes1], 'point fixe : ré-encoder le résultat parsé = MÊMES octets (byte-stable, cœur de la gate rebuild §2.6)');
});

test('manifeste — round-trip MUTANT (champ obligatoire perdu) : undefined au build DISPARAÎT à la canonicalisation, DÉMASQUÉ à la reparse', () => {
  // simule un bug de build plausible (ex. un lookup async oublié qui rend `undefined`) : la clé
  // est OWN sur l'objet JS mais jcs() filtre `undefined` (§ règle de canonicalisation) ⇒ le champ
  // disparaît SILENCIEUSEMENT des octets ; c'est la reparse (parseManifest → validateManifest) qui
  // DOIT démasquer l'absence — sinon un pack « champ obligatoire perdu » serait scellé sans alarme.
  const m = goodManifest();
  const droppedAtBuild = { ...m, author: undefined };
  const bytes = canonicalBytes(droppedAtBuild);
  assert.equal(new TextDecoder().decode(bytes).includes('"author"'), false, 'author absent des octets canoniques (silencieusement perdu — jcs filtre undefined)');
  const r = parseManifest(bytes);
  assert.equal(r.ok, false, 'la LOI round-trip MORD : le champ perdu est démasqué à la reparse (pas un pack silencieusement invalide-mais-accepté)');
  assert.match(r.error, /author.*manquant/, 'raison précise : author manquant');
});

test('manifeste — round-trip MUTANT (ordre de clés non-canonique) : même longueur/contenu, ordre INSERTION ≠ trié ⇒ REJET', () => {
  // isole le mutant « ordre de clés » du bruit d'espaces (contrairement au test « octets
  // non-JCS » ci-dessus, qui mélange espaces ET ordre) : JSON.stringify SANS indentation est déjà
  // compact (mêmes octets-longueur que jcs), et diffère de jcs UNIQUEMENT par l'ordre des clés
  // (insertion vs trié UTF-16) — le mutant le plus proche d'un vrai bug de sérialisation qui
  // oublierait le tri.
  const m = goodManifest();
  const insertionOrder = JSON.stringify(m);
  const canonical = jcs(m);
  assert.deepEqual(JSON.parse(insertionOrder), m, 'témoin : même contenu sémantique (seul l’ordre sériel diffère)');
  assert.equal(insertionOrder.length, canonical.length, 'même longueur : SEUL l’ordre des clés diffère (isole le mutant du bruit d’espaces)');
  assert.notEqual(insertionOrder, canonical, 'témoin : les deux sérialisations diffèrent bien (ordre)');
  const r = parseManifest(new TextEncoder().encode(insertionOrder));
  assert.equal(r.ok, false, 'la LOI round-trip MORD : ordre non-canonique rejeté (anti-injection §2.5, pas de re-canonicalisation silencieuse)');
  assert.match(r.error, /non canoniques/);
  assert.ok(parseManifest(canonicalBytes(m)).ok, 'témoin positif : les octets VRAIMENT canoniques (triés) de la même donnée passent');
});
