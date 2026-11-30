// src/flux/lang/collections-map-set.test.mjs — S2 flux-collections : Map/Set
// (DESIGN-flux-collections §3.3/§3.4/§4/§6, note as-built §3-§8). Harnais = celui de
// vec-completions.test.mjs (3 moteurs u64, oracles JS indépendants embarqués).
// S2.0 : kinds + treillis (join/meet N-ÉGAL), admissibilité §4 (motifs nommés), grammaire
// des noms de cellules (injectivité F5), gate de déclaration à l'infer.
// Run : node --test --experimental-strip-types src/flux/lang/collections-map-set.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { makeLive } from './interp-live.ts';
import { compileDagWasm } from './wasm.ts';
import {
  kindEq, leq, join, meet, showKind,
  TOP, BOT, NUM, PRICE, VOLUME, SIGNAL, LIT, CLOCK, vec, record,
} from './kinds.ts';
import { cellCountOf, keyReject, mapCellNames, setCellNames, emptyMarkerName, parseEmptyMarker, containerSigOf } from './collections.ts';

// ── harnais decl-level ───────────────────────────────────────────────────────

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { prog, inf, errs: inf.diagnostics.filter((d) => d.severity === 'error') };
}
function inferErrsOf(src) {
  const { errs } = compile(src);
  assert.ok(errs.length > 0, `infer devait rejeter : ${src}`);
  return errs.map((d) => `[${d.code}] ${d.message}`).join(' | ');
}
function cleanDecl(src) {
  const { errs } = compile(src + '\nplot close');
  assert.deepEqual(errs, [], `décl attendue propre : ${src}`);
}
function dagOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.deepEqual(res.unsupported, [], `lowering : ${src}`);
  assert.ok(res.dag, `dag : ${src}`);
  return res.dag;
}
function unsupOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null, `dag null attendu : ${src}`);
  return res.unsupported.map((u) => u.what).join(' | ') + ' ' + res.diagnostics.map((d) => d.message).join(' | ');
}
/** warnings infer + lowering (le programme compile) — pour WarnFloatKey/WarnNaUpdate. */
function warnsOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.ok(res.dag, `dag : ${src}`);
  return [...inf.diagnostics, ...res.diagnostics].filter((d) => d.severity === 'warning').map((d) => d.message).join(' | ');
}
const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColBytes(got, want, what) {
  const ug = u64(got), uw = u64(want);
  assert.equal(ug.length, uw.length, `${what} : longueurs`);
  for (let i = 0; i < ug.length; i++) assert.equal(ug[i], uw[i], `${what} (barre ${i}) : ${got[i]} ≠ ${want[i]}`);
}
function run3(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const c = compileDagWasm(dag, { capacity: data.close.length });
  assert.ok(c.ok, `wasm compile (${what}) : ${c.ok ? '' : c.error}`);
  const w = c.mod.run(data);
  assert.ok(w.ok, `wasm run (${what})`);
  const live = makeLive(dag);
  assert.ok(!('error' in live), `live (${what})`);
  for (let i = 0; i < data.close.length; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  }
  const lc = live.sinkColumns();
  for (let s = 0; s < r.sinks.length; s++) {
    for (let col = 0; col < r.sinks[s].columns.length; col++) {
      assertColBytes(w.sinks[s].columns[col], r.sinks[s].columns[col], `${what} sink ${s} col ${col} (wasm≡batch)`);
      assertColBytes(lc[s].columns[col], r.sinks[s].columns[col], `${what} sink ${s} col ${col} (live≡batch)`);
    }
  }
  return r;
}
function mkData(n, { holes = false } = {}) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * 1200;
    d.close[i] = 100 + i; d.open[i] = 99 + i; d.high[i] = 102 + i; d.low[i] = 98 + i; d.volume[i] = 10;
    if (holes && i % 7 === 3) d.close[i] = NaN;
    if (holes && i % 13 === 8) d.close[i] = Infinity;
    if (holes && i % 11 === 5) d.open[i] = NaN;
  }
  return d;
}
const F64 = new Float64Array(1);
const bitsOf = (v) => { F64[0] = v; return u64(F64)[0]; };
/** round HALF-EVEN (la sémantique ÉPINGLÉE de math.round — jamais Math.round demi-haut). */
const roundHE = (x) => { const f = Math.floor(x); const d = x - f; if (d > 0.5) return f + 1; if (d < 0.5) return f; return f % 2 === 0 ? f : f + 1; };

/** ORACLE indépendant : Map triée de référence (ordre canonique §4 : total-sur-na, na en
 *  queue — les clés stockées ne sont jamais na), lois épinglées §3.3 (na⇔absence, clé na
 *  sautée, −0→+0, remplacement légal à plein, clé neuve à plein rejetée). */
class RefMap {
  constructor(n) { this.n = n; this.es = []; } // es : [k, v] triés par k croissant
  static canon(k) { return k + 0 === 0 ? 0 : k; } // −0 → +0
  insert(k, v) {
    if (Number.isNaN(k)) return this;
    const kk = RefMap.canon(k);
    const out = new RefMap(this.n);
    out.es = this.es.filter(([ek]) => ek !== kk).map((e) => e.slice());
    const had = out.es.length < this.es.length;
    if (Number.isNaN(v)) return out; // insert(k, na) ≡ remove(k)
    if (!had && this.es.length >= this.n) { out.es = this.es.map((e) => e.slice()); return out; } // clé NEUVE à plein : inchangé
    out.es.push([kk, v]);
    out.es.sort((a, b) => a[0] - b[0]);
    return out;
  }
  remove(k) { return this.insert(k, NaN); }
  get(k) { const kk = RefMap.canon(k); const hit = this.es.find(([ek]) => ek === kk); return hit ? hit[1] : NaN; }
  has(k) { return Number.isNaN(this.get(k)) ? 0 : 1; }
  count() { return this.es.length; }
}

const MAP_PN8 = { k: 'map', key: PRICE, val: NUM, n: 8 };
const SET_P8 = { k: 'set', key: PRICE, n: 8 };

// ═════════════════════════════════════════════════════════════════════════════
// S2.0 — kinds & treillis
// ═════════════════════════════════════════════════════════════════════════════

test('S2.0 treillis — kindEq structurel (jamais le default:true), showKind lisible', () => {
  assert.ok(kindEq(MAP_PN8, { k: 'map', key: PRICE, val: NUM, n: 8 }));
  assert.ok(!kindEq(MAP_PN8, { k: 'map', key: PRICE, val: NUM, n: 4 }), 'n ≠');
  assert.ok(!kindEq(MAP_PN8, { k: 'map', key: VOLUME, val: NUM, n: 8 }), 'clé ≠');
  assert.ok(!kindEq(MAP_PN8, { k: 'map', key: PRICE, val: PRICE, n: 8 }), 'valeur ≠');
  assert.ok(!kindEq(SET_P8, { k: 'set', key: PRICE, n: 4 }), 'set n ≠');
  assert.ok(!kindEq(MAP_PN8, SET_P8), 'map ≠ set');
  assert.equal(showKind(MAP_PN8), 'Map(price, num, 8)');
  assert.equal(showKind(SET_P8), 'Set(price, 8)');
});

test('S2.0 treillis — join/meet composante-à-composante à N ÉGAL, sinon ⊤/⊥ (déviation vec VOULUE)', () => {
  // N égal : composante-à-composante
  assert.ok(kindEq(join(MAP_PN8, { k: 'map', key: PRICE, val: LIT, n: 8 }), MAP_PN8), 'join val lit ⊔ num = num');
  // N ≠ : ⊤ (JAMAIS l'élargissement max(n) du patron vec)
  assert.equal(join(MAP_PN8, { k: 'map', key: PRICE, val: NUM, n: 4 }).k, 'top', 'join N≠ = ⊤');
  assert.equal(meet(MAP_PN8, { k: 'map', key: PRICE, val: NUM, n: 4 }).k, 'bot', 'meet N≠ = ⊥');
  // le patron vec, LUI, élargit (contrôle de non-contamination)
  assert.equal(join(vec(NUM, 4), vec(NUM, 8)).n, 8, 'vec garde son élargissement');
  // composantes scalaires : le join suit le treillis (L2 : price ⊔ signal = quantity — la
  // clé s'efface, kind LÉGAL) ; inconciliables INTER-SORTE (price ⊔ string) ⇒ ⊤ profond
  assert.equal(join(MAP_PN8, { k: 'map', key: SIGNAL, val: NUM, n: 8 }).key?.k, 'quantity', 'clé effacée en quantity (L2)');
  assert.equal(join(MAP_PN8, { k: 'map', key: { k: 'string' }, val: NUM, n: 8 }).k, 'top', 'clé inter-sorte ⇒ ⊤ profond');
  // inter-sorte : map ⊔ set = ⊤
  assert.equal(join(MAP_PN8, SET_P8).k, 'top');
  // ⊥-forme (C.empty) : Map(⊥, ⊥, N) est le BAS de la famille à N fixé — join la concrétise
  const empty8 = { k: 'map', key: BOT, val: BOT, n: 8 };
  assert.ok(kindEq(join(empty8, MAP_PN8), MAP_PN8), 'join(⊥-forme, concret) = concret');
  assert.equal(leq(empty8, MAP_PN8), 'safe', '⊥-forme ≤ concret');
  assert.ok(kindEq(meet(empty8, MAP_PN8), empty8), 'meet = la ⊥-forme (PAS ⊥ global — le kind de C.empty)');
  // leq : composante-covariant à N égal seulement
  assert.equal(leq(MAP_PN8, { k: 'map', key: PRICE, val: NUM, n: 16 }), false, 'jamais d\'élargissement N');
  assert.equal(leq({ k: 'set', key: LIT, n: 8 }, SET_P8), 'safe', 'lit ≤ price par composante');
});

test('S2.0 cellules — cellCountOf : scalaires, composites récursifs, variant (tag + slots max), containers', () => {
  assert.equal(cellCountOf(NUM), 1);
  assert.equal(cellCountOf(PRICE), 1);
  assert.equal(cellCountOf(BOT), 0, '⊥ = 0 cellule (forme C.empty)');
  assert.equal(cellCountOf(vec(NUM, 3)), 3);
  assert.equal(cellCountOf(record([{ name: 'a', kind: PRICE }, { name: 'b', kind: vec(NUM, 2) }])), 3);
  assert.equal(cellCountOf({ k: 'variant', name: 'V', ctors: [{ name: 'A', payload: [] }, { name: 'B', payload: [] }] }), 1, 'nullaire = tag seul');
  assert.equal(cellCountOf({ k: 'variant', name: 'V', ctors: [{ name: 'A', payload: [PRICE] }, { name: 'B', payload: [] }] }), 2, 'tag + slot max');
  assert.equal(cellCountOf({ k: 'variant', name: 'V', ctors: [{ name: 'A', payload: [vec(NUM, 2)] }, { name: 'B', payload: [PRICE] }] }), null, 'slots discordants (2 vs 1) : pas de forme plate');
  assert.equal(cellCountOf(MAP_PN8), 8 * 2, 'Map = N × (|K| + |G|)');
  assert.equal(cellCountOf(SET_P8), 8);
  assert.equal(cellCountOf({ k: 'map', key: record([{ name: 'x', kind: NUM }, { name: 'y', kind: NUM }]), val: vec(NUM, 2), n: 4 }), 4 * (2 + 2), 'composites');
  assert.equal(cellCountOf(CLOCK), null, 'clock : hors cellules');
  assert.equal(cellCountOf({ k: 'string' }), null, 'string : pas de string-dataflow');
  assert.equal(cellCountOf(TOP), null);
});

test('S2.0 admissibilité §4 — motifs DISTINCTS par cellule, récursif', () => {
  const show = showKind;
  assert.equal(keyReject(PRICE, show), null);
  assert.equal(keyReject(NUM, show), null);
  assert.equal(keyReject({ k: 'dir' }, show), null, 'dir : ordre énuméré');
  assert.equal(keyReject({ k: 'color' }, show), null, 'color : ordre énuméré');
  assert.equal(keyReject({ k: 'variant', name: 'S', ctors: [{ name: 'A', payload: [] }, { name: 'B', payload: [] }] }, show), null, 'variant NULLAIRE admis (index de ctor)');
  assert.equal(keyReject(record([{ name: 'a', kind: PRICE }, { name: 'b', kind: vec(NUM, 2) }]), show), null, 'composite récursif admis');
  assert.equal(keyReject({ k: 'string' }, show), null, 'string passe la DÉCL (tranche aux ops)');
  assert.equal(keyReject(CLOCK, show)?.motif, 'no-eq');
  assert.equal(keyReject({ k: 'ui' }, show)?.motif, 'no-eq');
  assert.equal(keyReject({ k: 'opaque', name: 'Handle' }, show)?.motif, 'no-eq');
  assert.equal(keyReject(SIGNAL, show)?.motif, 'no-order', 'signal hors liste §6');
  assert.equal(keyReject({ k: 'variant', name: 'P', ctors: [{ name: 'A', payload: [PRICE] }, { name: 'B', payload: [] }] }, show)?.motif, 'no-order', 'variant à charge');
  assert.equal(keyReject(record([{ name: 'ok', kind: NUM }, { name: 'bad', kind: CLOCK }]), show)?.motif, 'no-eq', 'récursif : la cellule fautive remonte');
  assert.equal(keyReject(MAP_PN8, show)?.motif, 'hidden', 'container-clé : représentation cachée');
});

test('S2.0 noms de cellules — grammaire injective (F5) : layout slot-majeur, marqueur inforgeable, sig structurelle', () => {
  assert.deepEqual(mapCellNames(1, 1, 2), ['k0@0', 'k1@0', 'v0@0', 'v1@0'], 'bloc clés PUIS bloc valeurs');
  assert.deepEqual(mapCellNames(2, 1, 2), ['k0@0', 'k0@1', 'k1@0', 'k1@1', 'v0@0', 'v1@0'], 'slot-majeur dans le bloc');
  assert.deepEqual(setCellNames(1, 3), ['k0@0', 'k1@0', 'k2@0']);
  assert.equal(emptyMarkerName('map', 8), 'empty@map@8');
  assert.deepEqual(parseEmptyMarker('empty@set@4'), { fam: 'set', n: 4 });
  assert.equal(parseEmptyMarker('empty@heap@4'), null, 'famille inconnue : inforgeable');
  assert.equal(parseEmptyMarker('empty@map@'), null);
  // dispatch structurel : la signature se relit depuis les CHAMPS (jamais une annotation)
  assert.deepEqual(containerSigOf(mapCellNames(2, 3, 4)), { fam: 'map', n: 4, kCells: 2, vCells: 3 });
  assert.deepEqual(containerSigOf(setCellNames(1, 8)), { fam: 'set', n: 8, kCells: 1, vCells: null });
  assert.deepEqual(containerSigOf(['empty@map@8']), { fam: 'map', n: 8, kCells: null, vCells: null });
  assert.equal(containerSigOf(['a', 'b']), null, 'record utilisateur : pas une sig container');
  assert.equal(containerSigOf(['k0@0', 'k1@0', 'v0@0']), null, 'géométrie incohérente (v tronqué)');
  assert.equal(containerSigOf(['k0@0', 'k2@0']), null, 'trou de slot : rejeté');
  assert.deepEqual(containerSigOf(['k0@0', 'k0@1']), { fam: 'set', n: 1, kCells: 2, vCells: null }, 'Set(clé 2-cellules, 1) : géométrie valide');
});

test('S2.0 gate de DÉCL à l\'infer — admissibilité aux motifs nommés, N borné, garde user-decl', () => {
  // admis
  cleanDecl('record W { m: Map(price, num, 8) }');
  cleanDecl('record W { s: Set(num, 4) }');
  cleanDecl('variant Side { Bid | Ask }\nrecord W { m: Map(Side, volume, 2) }'); // variant nullaire natif
  cleanDecl('record K2 { x: num, y: num }\nrecord W { m: Map(K2, num, 4) }'); // composite lexicographique
  cleanDecl('record W { m: Map(vec(num, 2), num, 4) }'); // clé vec (points)
  cleanDecl('record W { m: Map(price, Map(num, num, 2), 2) }'); // valeur container (compositions §8)
  cleanDecl('record W { m: Map(string, num, 4) }'); // string : tranche aux OPS, la décl passe
  // rejets, motifs distincts
  assert.match(inferErrsOf('record W { m: Map(clock, num, 4) }\nplot close'), /pas d'égalité décidable/);
  assert.match(inferErrsOf('variant P { A(price) | B }\nrecord W { m: Map(P, num, 4) }\nplot close'), /pas d'ordre canonique SSOT.*NULLAIRE/s);
  assert.match(inferErrsOf('record W { s: Set(signal, 4) }\nplot close'), /pas d'ordre canonique/);
  assert.match(inferErrsOf('record W { m: Map(Map(num, num, 2), num, 4) }\nplot close'), /représentation CACHÉE/);
  assert.match(inferErrsOf('variant P { A(price) | B }\nrecord K { tag: P, x: num }\nrecord W { s: Set(K, 4) }\nplot close'), /pas d'ordre canonique/); // récursif
  // N : const 0 < N ≤ N_max
  assert.match(inferErrsOf('record W { m: Map(price, num, 0) }\nplot close'), /0 < N/);
  assert.match(inferErrsOf('record W { m: Map(price, num, 10001) }\nplot close'), /0 < N ≤ 10000/);
  cleanDecl('record W { m: Map(price, num, 1) }');
  // arités
  assert.match(inferErrsOf('record W { m: Map(price, 8) }\nplot close'), /attend 3 arguments/);
  assert.match(inferErrsOf('record W { s: Set(price, num, 8) }\nplot close'), /attend 2 arguments/);
  // garde user-decl : un variant nommé Map garde le nom (back-compat CANVAS_BUILTINS)
  cleanDecl('variant Map { A | B }\nrecord W { m: Map }');
});

// ═════════════════════════════════════════════════════════════════════════════
// S2.2 — ctors empty + point-ops Map/Set (insert/get/has/remove/getOr/update,
//         occupation, hygiène −0/na, WarnFloatKey/WarnNaUpdate) — 3 moteurs
// ═════════════════════════════════════════════════════════════════════════════

test('S2.2 L-lois §3.3 — na⇔absence, entry-API, has ≡ is_some∘get, remplacement/plein (3 moteurs)', () => {
  const data = mkData(4);
  const r = run3(dagOf([
    'm = Map.empty(3).insert(1, 11).insert(2, 22)',
    // L-na-absence : insert(k, na) ≡ remove(k) — get non-ambigu
    'plot m.insert(1, na).get(1), m.insert(1, na).count(), m.remove(9).count(),',
    // L-entry-API : update(k, f) ≡ insert(k, f(get(k))) — compteur en une op
    '  m.update(1, (v) -> nz(v, 0) + 1).get(1), m.update(7, (v) -> nz(v, 0) + 1).get(7),',
    // L-has-get : has ≡ is_some(get)
    '  m.has(1), is_some(m.get(1)), m.has(9), is_some(m.get(9)),',
    // L-plein : remplacement LÉGAL à plein ; clé NEUVE à plein ⇒ inchangé
    '  m.insert(3, 33).insert(1, 99).get(1), m.insert(3, 33).insert(4, 44).has(4), m.insert(3, 33).insert(4, 44).count()',
  ].join('\n')), data, 'lois-3.3');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.ok(Number.isNaN(c[0]), 'insert(k,na) : get = na (absent, jamais présent-à-na)');
  assert.equal(c[1], 1, 'insert(k,na) ≡ remove');
  assert.equal(c[2], 2, 'remove(absent) : inchangé silencieux');
  assert.equal(c[3], 12, 'update sur PRÉSENTE : f(11) = 12');
  assert.equal(c[4], 1, 'update sur ABSENTE : insert-or-update (f(na) = 1)');
  assert.equal(c[5], 1, 'has(présente)');
  assert.equal(c[6], 1, 'is_some(get(présente)) ≡ has');
  assert.equal(c[7], 0, 'has(absente)');
  assert.equal(c[8], 0, 'is_some(get(absente)) ≡ has');
  assert.equal(c[9], 99, 'remplacement à PLEIN : légal');
  assert.equal(c[10], 0, 'clé neuve à plein : REJETÉE (has = 0)');
  assert.equal(c[11], 3, 'clé neuve à plein : count inchangé');
});

test('S2.2 L-hygiène — clé na SAUTÉE, −0 ≡ +0 (canonKey), ±Inf clés LÉGALES, clé composite partiellement-na sautée (F4a)', () => {
  const data = mkData(4, { holes: true }); // close na à la barre 3
  const r = run3(dagOf([
    'm = Map.empty(4).insert(close, 1).insert(5, 2)', // close na barre 3 ⇒ clé sautée
    's2 = Map.empty(2).insert({ a: close, b: 1 }, 42)', // composite : close na ⇒ UNE cellule na ⇒ sautée
    'plot m.count(),',
    '  Map.empty(2).insert(-0, 7).get(0), Map.empty(2).insert(0, 7).get(-0),', // −0 ≡ +0 aux DEUX bouts
    '  Map.empty(2).insert(1/0, 9).get(1/0), Map.empty(2).insert(-1/0, 8).has(-1/0)', // ±Inf = clés légales
    'plot s2.count()',
  ].join('\n')), data, 'hygiène');
  const cnt = r.sinks[0].columns[0];
  assert.equal(cnt[0], 2, 'clé close valide : 2 entrées');
  assert.equal(cnt[3], 1, 'clé na (close troué) SAUTÉE : 1 entrée');
  assert.equal(r.sinks[0].columns[1][0], 7, 'insert(−0) trouvé par get(+0)');
  assert.equal(r.sinks[0].columns[2][0], 7, 'insert(+0) trouvé par get(−0)');
  assert.equal(r.sinks[0].columns[3][0], 9, '+Inf clé légale');
  assert.equal(r.sinks[0].columns[4][0], 1, '−Inf clé légale');
  const cnt2 = r.sinks[1].columns[0];
  assert.equal(cnt2[0], 1, 'clé composite valide insérée');
  assert.equal(cnt2[3], 0, 'clé composite PARTIELLEMENT na : sautée (F4a)');
});

test('S2.2 M1 — préfixe DENSE TRIÉ par clé : inserts désordonnés, remove interne re-compacte (occupation cohérente)', () => {
  const data = mkData(2);
  // ordre d'insertion 30/10/20 ; remove(20) re-compacte ; réinsertion possible
  const r = run3(dagOf([
    'm = Map.empty(3).insert(30, 3).insert(10, 1).insert(20, 2)',
    'plot m.isFull(), m.remove(20).count(), m.remove(20).isFull(), m.remove(20).insert(25, 9).get(25), m.remove(20).insert(25, 9).count(),',
    '  m.get(10), m.get(20), m.get(30)',
  ].join('\n')), data, 'M1-dense');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.deepEqual(c, [1, 2, 0, 9, 3, 1, 2, 3], 'plein→remove→réinsert : préfixe dense maintenu');
});

test('S2.2 Set — add idempotent, has/count/isFull, clé na sautée, ±0 unifiées', () => {
  const data = mkData(4, { holes: true });
  const r = run3(dagOf([
    's = Set.empty(3).add(5).add(2).add(5)',
    'plot s.count(), s.has(5), s.has(3), s.add(9).isFull(), s.remove(5).count(), s.remove(99).count(),',
    '  Set.empty(2).add(close).count(), Set.empty(2).add(-0).has(0)',
  ].join('\n')), data, 'set-base');
  const c = r.sinks[0].columns;
  assert.equal(c[0][0], 2, 'add(5) bis : idempotent');
  assert.equal(c[1][0], 1);
  assert.equal(c[2][0], 0);
  assert.equal(c[3][0], 1, '3 clés distinctes sur N=3 : plein');
  assert.equal(c[4][0], 1, 'remove');
  assert.equal(c[5][0], 2, 'remove(absente) : inchangé');
  assert.equal(c[6][0], 1, 'add(close) barre saine');
  assert.equal(c[6][3], 0, 'add(close na) : sautée');
  assert.equal(c[7][0], 1, '−0 ≡ +0');
});

test('S2.2 getOr — scalaire (get + nz) ET composite (le défaut PORTE la forme — résurrection structurelle)', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    'm = Map.empty(3).insert(1, 11)',
    // valeur COMPOSITE : stockée par cellules positionnelles ; getOr rend la FORME du défaut
    'mc = Map.empty(2).insert(1, { lo: 10, hi: 20 })',
    'r1 = mc.getOr(1, { lo: -1, hi: -2 })',
    'r2 = mc.getOr(9, { lo: -1, hi: -2 })',
    'plot m.getOr(1, -1), m.getOr(9, -1)',
    'plot r1.lo, r1.hi, r2.lo, r2.hi',
  ].join('\n')), data, 'getOr');
  assert.equal(r.sinks[0].columns[0][0], 11);
  assert.equal(r.sinks[0].columns[1][0], -1);
  assert.deepEqual(r.sinks[1].columns.map((c) => c[0]), [10, 20, -1, -2], 'composite : trouvé = cellules du map, absent = cellules du défaut, FORME du template');
});

test('S2.2 warnings — [WarnFloatKey] provenance (AST + nœud, jamais les nominales) ; [WarnNaUpdate] sonde f(na)', () => {
  // clé CALCULÉE (0.1+0.2 const-foldée : la provenance AST la voit quand même)
  assert.match(warnsOf('plot Map.empty(2).insert(0.1 + 0.2, 1).count()'), /WarnFloatKey/);
  // composition runtime (close * 2 — nœud bin)
  assert.match(warnsOf('plot Set.empty(2).add(close * 2).count()'), /WarnFloatKey/);
  // clés NOMINALES : src / const / input / delay / floor — JAMAIS de spam (R1 F4)
  assert.equal(warnsOf('plot Map.empty(2).insert(close, 1).count()'), '', 'src nominal');
  assert.equal(warnsOf('plot Map.empty(2).insert(1.5, 1).count()'), '', 'const littéral (même fractionnaire)');
  assert.equal(warnsOf('k = input(3, 1..9)\nplot Map.empty(2).insert(k, 1).count()'), '', 'knob');
  assert.equal(warnsOf('plot Map.empty(2).insert(close[1], 1).count()'), '', 'delay');
  assert.equal(warnsOf('plot Map.empty(2).insert(math.round(close * 4), 1).count()'), '', 'math.round : la quantification EST le quick-fix');
  // WarnNaUpdate : f naïve (v) -> v + 1 dégénère en update-only (f(na) statiquement na)
  assert.match(warnsOf('m = Map.empty(2).insert(1, 1)\nplot m.update(1, (v) -> v + 1).get(1)'), /WarnNaUpdate/);
  assert.equal(warnsOf('m = Map.empty(2).insert(1, 1)\nplot m.update(1, (v) -> nz(v, 0) + 1).get(1)'), '', 'f coalescée : pas de warn');
});

test('S2.2 diagnostics infer — ⊥-crispe enseignée, arités, kinds, admissibilité des clés VALUE-DRIVEN, méthodes croisées', () => {
  // ⊥-crispe : lire un container jamais écrit = ErrArg à l'INFER (jamais une surprise dag)
  assert.match(inferErrsOf('plot Map.empty(4).get(1)'), /kind encore ⊥.*première écriture/s);
  assert.match(inferErrsOf('plot Map.empty(4).count()'), /kind encore ⊥/);
  assert.match(inferErrsOf('plot Set.empty(4).has(1)'), /kind encore ⊥/);
  assert.match(inferErrsOf('plot Map.empty(4).remove(1).count()'), /kind encore ⊥/); // remove ne DONNE pas la forme
  // cap : légal sur ⊥ (const du kind)
  const { errs } = compile('plot Map.empty(4).cap()');
  assert.deepEqual(errs, [], 'cap sur ⊥ : const du kind');
  // méthodes croisées Map/Set
  assert.match(inferErrsOf('plot Set.empty(2).add(1).insert(2, 3).count()'), /insert.*méthode Map/);
  assert.match(inferErrsOf('plot Map.empty(2).insert(1, 2).add(3).count()'), /add.*méthode Set/);
  assert.match(inferErrsOf('plot Set.empty(2).add(1).get(1)'), /get.*méthode Map/);
  // arités
  assert.match(inferErrsOf('plot Map.empty(2).insert(1).count()'), /attend \(clé, valeur\)/);
  assert.match(inferErrsOf('plot Map.empty(2).insert(1, 2).count(9)'), /sans argument|reçu 1/);
  // clé VALUE-DRIVEN inadmissible (la décl n'a jamais vu cette clé)
  assert.match(inferErrsOf('plot Map.empty(2).insert(tf("1h"), 1).count()'), /clé de « insert » inadmissible/);
  // clé signal : INADMISSIBLE dès l'insert (gate value-driven, même motif que la décl)
  assert.match(inferErrsOf('plot Map.empty(4).insert(close > 0, 2).count()'), /clé de « insert » inadmissible.*ordre canonique/s);
  // dimensions ≠ ADMISSIBLES (price puis volume) : la composante s'efface en quantity — WARN
  assert.match(warnsOf('m = Map.empty(4).insert(close, 1).insert(volume, 2)\nplot m.count()'), /WarnBranchDim.*quantity/);
});

test('S2.2 FUZZ-ORACLE — séquences d\'ops seedées ≡ RefMap (état observable get/has/count, 3 moteurs, barres hostiles)', () => {
  const rnd = (() => { let s = 0x52a11; return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const N = 4;
  const KEYS = [1, 2, 3, 5, 8, -0, 1 / 0]; // ±0 / +Inf dans le pool
  // 3 séquences d'ops aléatoires, chacune rejouée sur RefMap ET compilée en chaîne flux
  for (let seq = 0; seq < 3; seq++) {
    let ref = new RefMap(N);
    let expr = `Map.empty(${N})`;
    // primer : la 1re op est un INSERT (remove/get sur la ⊥-forme = ⊥-crispe à l'infer, voulu)
    ref = ref.insert(2, 20);
    expr = `${expr}.insert(2, 20)`;
    const opsCount = 6 + Math.floor(rnd() * 5);
    for (let o = 0; o < opsCount; o++) {
      const roll = rnd();
      const k = KEYS[Math.floor(rnd() * KEYS.length)];
      const kSrc = Object.is(k, -0) ? '-0' : k === 1 / 0 ? '1/0' : String(k);
      if (roll < 0.55) {
        const v = Math.floor(rnd() * 90) + 1;
        ref = ref.insert(k, v);
        expr = `${expr}.insert(${kSrc}, ${v})`;
      } else if (roll < 0.8) {
        ref = ref.remove(k);
        expr = `${expr}.remove(${kSrc})`;
      } else {
        ref = ref.insert(k, NaN); // insert(k, na) ≡ remove
        expr = `${expr}.insert(${kSrc}, na)`;
      }
    }
    const probes = KEYS.map((k) => (Object.is(k, -0) ? '-0' : k === 1 / 0 ? '1/0' : String(k)));
    const src = `m = ${expr}\nplot ${probes.map((p) => `m.get(${p}), m.has(${p})`).join(', ')}, m.count(), m.isEmpty(), m.isFull()`;
    const data = mkData(3);
    const r = run3(dagOf(src), data, `fuzz-seq${seq}`);
    KEYS.forEach((k, i) => {
      assert.equal(u64(r.sinks[0].columns[2 * i])[0], bitsOf(ref.get(k)), `seq${seq} get(${k})`);
      assert.equal(r.sinks[0].columns[2 * i + 1][0], ref.has(k), `seq${seq} has(${k})`);
    });
    assert.equal(r.sinks[0].columns[2 * KEYS.length][0], ref.count(), `seq${seq} count`);
    assert.equal(r.sinks[0].columns[2 * KEYS.length + 1][0], ref.count() === 0 ? 1 : 0, `seq${seq} isEmpty`);
    assert.equal(r.sinks[0].columns[2 * KEYS.length + 2][0], ref.count() === N ? 1 : 0, `seq${seq} isFull`);
  }
});

test('S2.2 clés RUNTIME par barre — la map RECALCULÉE chaque barre suit l\'oracle barre à barre (fold de window)', () => {
  const n = 30;
  const data = mkData(n, { holes: true });
  // une map re-construite PAR BARRE d'un fold sur la fenêtre : clé = close[j] arrondi
  // (grille), valeur = compteur d'occurrences — l'idiome compteur de la spec (§3.3)
  const r = run3(dagOf([
    'w = window(close, 4)',
    'm = vec.fold(w, Map.empty(4), (acc, x) -> acc.update(math.round(x), (v) -> nz(v, 0) + 1))',
    'plot m.count(), m.getOr(math.round(close), -1)',
  ].join('\n')), data, 'fold-build');
  for (let b = 0; b < n; b++) {
    let ref = new RefMap(4);
    for (let j = 3; j >= 0; j--) {
      const x = b - j >= 0 ? data.close[b - j] : NaN;
      const k = Math.round(x);
      const cur = ref.get(k);
      ref = ref.insert(k, (Number.isNaN(cur) ? 0 : cur) + 1); // update ≡ insert∘f∘get ; clé na sautée par insert
    }
    assert.equal(r.sinks[0].columns[0][b], ref.count(), `count (barre ${b})`);
    const probe = Math.round(data.close[b]);
    const want = Number.isNaN(data.close[b]) ? -1 : (Number.isNaN(ref.get(probe)) ? -1 : ref.get(probe));
    assert.equal(u64(r.sinks[0].columns[1])[b], bitsOf(want), `getOr(close arrondi) (barre ${b})`);
  }
});

test('S2.2 goldens COMPTE DE NŒUDS — les formules §6 sont des régressions détectables', () => {
  const nodesOf = (src) => dagOf(src).nodes.length;
  // has sur N=4 scalaire : ~3|K|/slot + OR — borne serrée (dérive = régression)
  const hasN = nodesOf('m = Map.empty(4).insert(1, 2)\nplot m.has(3)') - nodesOf('m = Map.empty(4).insert(1, 2)\nplot m.count()');
  assert.ok(hasN < 40, `has ≈ 3/slot au-dessus du socle count (delta ${hasN})`);
  // insert N=4 scalaire : le programme entier (empty→insert→count) borné par la formule
  const insertProg = nodesOf('plot Map.empty(4).insert(close, volume).count()');
  assert.ok(insertProg >= 40 && insertProg <= 130, `empty→insert→count N=4 : ${insertProg} nœuds (≈(5+2+4)×4 + probes + count)`);
  // cap = const seule
  assert.equal(nodesOf('plot Map.empty(8).cap()'), 1, 'cap(⊥) = 1 const');
  // budget : insert(64) ≈ 700 vit (flagship L2 §5) — le point-op à N=64 reste praticable
  const l2 = nodesOf('plot Map.empty(64).insert(close, volume).count()');
  assert.ok(l2 <= 1400, `insert N=64 : ${l2} nœuds — le régime point-ops ≤64 tient (§6)`);
});

// ═════════════════════════════════════════════════════════════════════════════
// S2.3 — NavigableMap (bouts/voisins/plages, §3.3) + ponts keys/values/entries + fold
// ═════════════════════════════════════════════════════════════════════════════

test('S2.3 NavigableMap — minKey (slot 0), maxKey, floorKey/ceilKey (bornes exactes + voisins), probe na → na', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    'm = Map.empty(4).insert(30, 3).insert(10, 1).insert(20, 2)',
    'e = Map.empty(2).insert(1, 1).remove(1)',
    'plot m.minKey(), m.maxKey(), m.floorKey(25), m.floorKey(20), m.floorKey(5), m.ceilKey(15), m.ceilKey(30), m.ceilKey(31),',
    '  e.minKey(), e.maxKey(), m.floorKey(na), m.ceilKey(na)',
  ].join('\n')), data, 'navigable');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.equal(c[0], 10, 'minKey = slot 0 (M1)');
  assert.equal(c[1], 30, 'maxKey = dernier occupé');
  assert.equal(c[2], 20, 'floorKey(25) : la plus grande ≤ 25');
  assert.equal(c[3], 20, 'floorKey(20) : bornes INCLUSES (la clé elle-même)');
  assert.ok(Number.isNaN(c[4]), 'floorKey(5) : rien en-dessous ⇒ na');
  assert.equal(c[5], 20, 'ceilKey(15)');
  assert.equal(c[6], 30, 'ceilKey(30) : inclus');
  assert.ok(Number.isNaN(c[7]), 'ceilKey(31) : rien au-dessus ⇒ na');
  assert.ok(Number.isNaN(c[8]) && Number.isNaN(c[9]), 'map VIDE : bouts na');
  assert.ok(Number.isNaN(c[10]) && Number.isNaN(c[11]), 'probe na ⇒ na (hygiène uniforme des lectures)');
});

test('S2.3 range/rangeDesc — bornes INCLUSES, k = cap (troncature VOULUE), queue na ; rangeDesc = top-K bid (flagship L2)', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    'book = Map.empty(6).insert(101, 5).insert(103, 7).insert(99, 2).insert(105, 1).insert(97, 4)',
    'r1 = book.range(99, 104, 3)', //  [99, 101, 103] — les 3 PREMIÈRES de la plage
    'r2 = book.range(99, 104, 2)', //  troncature voulue : [99, 101]
    'r3 = book.rangeDesc(0, 104, 2)', // top-2 DESC ≤ 104 : [103, 101] — le top-of-book bid
    'r4 = book.range(200, 300, 2)', // plage vide : queue na
    'plot r1[0].key, r1[1].key, r1[2].key, r1[0].val, r2[1].key, vec.count(vec.map(r2, (p) -> p.key)),',
    '  r3[0].key, r3[1].key, r3[0].val, r4[0].key, is_some(r4[0])',
  ].join('\n')), data, 'range');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.deepEqual(c.slice(0, 4), [99, 101, 103, 2], 'range croissant, bornes incluses, val alignée');
  assert.equal(c[4], 101, 'k=2 : troncature aux 2 premières');
  assert.equal(c[5], 2, 'occupation du résultat = 2 (composable avec l\'algèbre vec)');
  assert.deepEqual(c.slice(6, 9), [103, 101, 7], 'rangeDesc : les k DERNIÈRES en ordre DÉCROISSANT');
  assert.ok(Number.isNaN(c[9]), 'plage vide : cellules na');
  assert.equal(c[10], 0, 'is_some(paire absente) = 0 (F4)');
});

test('S2.3 ponts keys/values/entries (0 nœud) — l\'algèbre vec s\'applique ; ordre = clé croissante ; fold gardé-occupation', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    'm = Map.empty(4).insert(30, 3).insert(10, 1).insert(20, 2)',
    'plot m.keys()[0], m.keys()[1], m.keys()[2], is_na(m.keys()[3]),', //  ordre de clé, queue na
    '  m.values()[0], vec.count(m.keys()), vec.first(m.values()), m.entries()[1].key, m.entries()[1].val,',
    // fold : élément plié record{key, val}, slots libres SAUTÉS, ordre M1 (croissant)
    '  m.fold(0, (acc, p) -> acc + p.val), m.fold(0, (acc, p) -> acc * 10 + p.key),',
    // Set.fold : élément plié = K
    '  Set.empty(3).add(7).add(3).fold(0, (acc, k) -> acc * 100 + k)',
  ].join('\n')), data, 'ponts-fold');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.deepEqual(c.slice(0, 4), [10, 20, 30, 1], 'keys triées, queue na');
  assert.equal(c[4], 1, 'values alignées aux clés');
  assert.equal(c[5], 3, 'vec.count(keys) = occupation');
  assert.equal(c[6], 1, 'vec.first(values)');
  assert.deepEqual(c.slice(7, 9), [20, 2], 'entries()[1] = la 2e paire');
  assert.equal(c[9], 6, 'fold Σ val (1+2+3)');
  assert.equal(c[10], 1230, 'fold ordre M1 : ((0·10+10)·10+20)·10+30 — clés croissantes');
  assert.equal(c[11], 307, 'Set.fold en ordre de clé : 3 puis 7');
});

test('S2.3 oracle par barre — carnet L2 reconstruit chaque barre (fold window→update), floor/range suivent RefMap', () => {
  const n = 24;
  const data = mkData(n, { holes: true });
  const r = run3(dagOf([
    'w = window(close, 3)',
    'book = vec.fold(w, Map.empty(3), (acc, x) -> acc.update(math.round(x), (v) -> nz(v, 0) + 1))',
    'plot book.minKey(), book.maxKey(), book.floorKey(math.round(close)), book.count()',
  ].join('\n')), data, 'L2-oracle');
  for (let b = 0; b < n; b++) {
    let ref = new RefMap(3);
    for (let j = 2; j >= 0; j--) {
      const x = b - j >= 0 ? data.close[b - j] : NaN;
      const k = Math.round(x);
      const cur = ref.get(k);
      ref = ref.insert(k, (Number.isNaN(cur) ? 0 : cur) + 1);
    }
    const ks = ref.es.map(([k]) => k);
    const want = (v) => bitsOf(v);
    assert.equal(u64(r.sinks[0].columns[0])[b], want(ks.length ? ks[0] : NaN), `minKey (barre ${b})`);
    assert.equal(u64(r.sinks[0].columns[1])[b], want(ks.length ? ks[ks.length - 1] : NaN), `maxKey (barre ${b})`);
    const probe = Math.round(data.close[b]);
    const floor = Number.isNaN(probe) ? NaN : (ks.filter((k) => k <= probe).pop() ?? NaN);
    assert.equal(u64(r.sinks[0].columns[2])[b], want(floor), `floorKey (barre ${b})`);
    assert.equal(r.sinks[0].columns[3][b], ks.length, `count (barre ${b})`);
  }
});

test('S2.3 diagnostics — range k const, ⊥-crispe des lecteurs S2.3, croisées Set, dispatch range préservé (clock/vec)', () => {
  // k input BORNÉ : passe l'infer (lit+cvMax, miroir cap §3.2.4c) puis meurt à la tranche
  // const-only du lowering (précédent vec.fill/slice)
  assert.match(unsupOf('m = Map.empty(2).insert(1, 2)\nk = input(2, 1..3)\nplot m.range(0, 9, k)[0].key'), /k de range : entier CONST/);
  assert.match(inferErrsOf('m = Map.empty(2).insert(1, 2)\nplot m.range(0, 9, close)[0].key'), /cap de résultat CONST/);
  assert.match(inferErrsOf('plot Map.empty(2).minKey()'), /kind encore ⊥/);
  assert.match(inferErrsOf('plot Map.empty(2).entries()[0].key'), /kind encore ⊥/);
  assert.match(inferErrsOf('s = Set.empty(2).add(1)\nplot s.values()[0]'), /méthode Map/);
  assert.match(inferErrsOf('s = Set.empty(2).add(1)\nplot s.range(0, 9, 2)[0].key'), /méthode Map/);
  // les AUTRES range ne bougent pas : vec.range qualifié + ctor clock bare
  const data = mkData(3);
  const r = run3(dagOf('plot vec.range(3)[2]'), data, 'vec.range');
  assert.equal(r.sinks[0].columns[0][0], 2, 'vec.range intact');
  const { errs } = compile('plot close @ range(10)');
  assert.deepEqual(errs, [], 'ctor clock range(level) intact (forme @)');
});

// ═════════════════════════════════════════════════════════════════════════════
// S2.4 — where (RETIRE, par-face §4) / map (purge §3.3) / Set.map (re-clé) / algèbre §3.4
// ═════════════════════════════════════════════════════════════════════════════

test('S2.4 L-where/L-map — where RETIRE (cap inchangé, occupation baisse) ; map = VALEURS + loi purge f(v)=na', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    'm = Map.empty(4).insert(10, 1).insert(20, 2).insert(30, 3)',
    'w = m.where((p) -> p.val > 1)',
    'plot w.count(), w.cap(), w.minKey(), w.has(10),',
    '  m.map((v) -> v * 10).get(20), m.map((v) -> v * 10).count(),',
    '  m.map((v) -> if v == 2 then na else v).count(), m.map((v) -> if v == 2 then na else v).has(20),',
    '  m.map((v) -> if v == 2 then na else v).minKey(), m.where((p) -> p.key > 99).isEmpty(),',
    // Set.where (élément plié = K)
    '  Set.empty(3).add(1).add(5).add(9).where((k) -> k > 3).count()',
  ].join('\n')), data, 'where-map');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.deepEqual(c.slice(0, 4), [2, 4, 20, 0], 'where : occupation 2, CAP 4 inchangé (A13), min 20, 10 retirée');
  assert.deepEqual(c.slice(4, 6), [20, 3], 'map : valeurs ×10, clés inchangées');
  assert.deepEqual(c.slice(6, 9), [2, 0, 10], 'purge : f(2)=na RETIRE la clé 20 — jamais une valeur na retenue');
  assert.equal(c[9], 1, 'where tout-faux ⇒ vide');
  assert.equal(c[10], 2, 'Set.where');
});

test('S2.4 L-Set.map — RE-CLÉE : image canonisée, dédup, l\'occupation peut rétrécir (cap conservé)', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    's = Set.empty(4).add(1).add(2).add(3)',
    'plot s.map((k) -> k * 0 + 7).count(), s.map((k) -> k * 0 + 7).minKey(), s.map((k) -> k * 0 + 7).cap(),',
    '  s.map((k) -> k * 2).count(), s.map((k) -> k * 2).maxKey(),',
    '  s.map((k) -> if k == 2 then na else k).count()', // image na = clé sautée
  ].join('\n')), data, 'set-map');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.deepEqual(c.slice(0, 3), [1, 7, 4], 'image constante : dédup à 1, cap conservé');
  assert.deepEqual(c.slice(3, 5), [3, 6], 'image injective : occupation conservée, clés triées');
  assert.equal(c[5], 2, 'image na sautée (hygiène)');
});

test('S2.4 L-algèbre §3.4 — union (dedup, tri, cap Na+Nb), intersect (min), diff (Na), subset ; vides et hostiles', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    'a = Set.empty(3).add(1).add(5).add(9)',
    'b = Set.empty(2).add(5).add(7)',
    'e = Set.empty(2).add(1).remove(1)', // vide CONCRET
    'u = a.union(b)',
    'plot u.count(), u.minKey(), u.maxKey(), u.cap(), u.has(7), u.has(2),',
    '  a.intersect(b).count(), a.intersect(b).cap(), a.diff(b).count(), a.diff(b).has(5),',
    '  b.subset(a), Set.empty(2).add(5).subset(a), e.subset(a), a.union(e).count(),',
    '  e.intersect(a).count(), a.diff(e).count(),',
    // hostiles : ±0 unifiées à travers l'algèbre, ±Inf légales
    '  Set.empty(2).add(-0).union(Set.empty(2).add(0)).count(),',
    '  Set.empty(2).add(1/0).intersect(Set.empty(2).add(1/0)).count()',
  ].join('\n')), data, 'algèbre');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.deepEqual(c.slice(0, 6), [4, 1, 9, 5, 1, 0], 'union : {1,5,7,9}, cap 3+2');
  assert.deepEqual(c.slice(6, 10), [1, 2, 2, 0], 'intersect {5} cap min ; diff {1,9}');
  assert.deepEqual(c.slice(10, 16), [0, 1, 1, 3, 0, 3], 'subset (vide ⊆ tout) ; algèbre avec vide');
  assert.equal(c[16], 1, '−0 ∪ +0 = une seule clé (canonKey)');
  assert.equal(c[17], 1, '+Inf ∩ +Inf = {+Inf}');
});

test('S2.4 FUZZ-ALGÈBRE — union/intersect/diff/subset ≡ Sets JS (3 séquences seedées, pool ±0/±Inf)', () => {
  const rnd = (() => { let s = 0xa15e; return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const data = mkData(2);
  const KEYS = [1, 2, 3, 5, 8, -0, 1 / 0];
  const kSrc = (k) => (Object.is(k, -0) ? '-0' : k === 1 / 0 ? '1/0' : String(k));
  for (let seq = 0; seq < 3; seq++) {
    const NA = 4, NB = 3;
    const asKeys = [], bsKeys = [];
    let aExpr = `Set.empty(${NA})`, bExpr = `Set.empty(${NB})`;
    for (let i = 0; i < 5; i++) {
      const ka = KEYS[Math.floor(rnd() * KEYS.length)];
      const kb = KEYS[Math.floor(rnd() * KEYS.length)];
      // oracle : add sur PLEIN = rejeté (clé neuve) — idempotent sinon
      const kaC = ka + 0 === 0 ? 0 : ka;
      const kbC = kb + 0 === 0 ? 0 : kb;
      if (asKeys.includes(kaC) || asKeys.length < NA) { if (!asKeys.includes(kaC)) asKeys.push(kaC); aExpr += `.add(${kSrc(ka)})`; }
      if (bsKeys.includes(kbC) || bsKeys.length < NB) { if (!bsKeys.includes(kbC)) bsKeys.push(kbC); bExpr += `.add(${kSrc(kb)})`; }
    }
    const A = new Set(asKeys), B = new Set(bsKeys);
    const uni = [...new Set([...A, ...B])], inter = [...A].filter((k) => B.has(k)), dif = [...A].filter((k) => !B.has(k));
    const sub = [...B].every((k) => A.has(k)) ? 1 : 0;
    const src = `a = ${aExpr}\nb = ${bExpr}\nplot a.union(b).count(), a.intersect(b).count(), a.diff(b).count(), b.subset(a), a.union(b).minKey()`;
    const r = run3(dagOf(src), data, `fuzz-alg${seq}`);
    const c = r.sinks[0].columns.map((col) => col[0]);
    assert.equal(c[0], uni.length, `seq${seq} union.count`);
    assert.equal(c[1], inter.length, `seq${seq} intersect.count`);
    assert.equal(c[2], dif.length, `seq${seq} diff.count`);
    assert.equal(c[3], sub, `seq${seq} subset`);
    assert.equal(u64(r.sinks[0].columns[4])[0], bitsOf(uni.length ? Math.min(...uni) : NaN), `seq${seq} union.minKey`);
  }
});

test('S2.4 budget — frontière MESURÉE : union 4×4/6×6 via add-chains VIT, 8×8 = ErrTotal STRUCTURÉ (§6)', () => {
  // v1 : les sets se construisent par CHAÎNES d'add (≈100 nœuds/add) — c'est la moitié du
  // budget ; Set.of(vec) (S5, conversions §8) construira par tri direct et relèvera la
  // frontière (la table §6 se RE-MESURE à S5 contre ces goldens).
  const addN = (base, n, off) => base + Array.from({ length: n }, (_, i) => `.add(${off + i})`).join('');
  const small = dagOf(`a = ${addN('Set.empty(4)', 4, 0)}\nb = ${addN('Set.empty(4)', 4, 2)}\nplot a.union(b).count()`);
  assert.ok(small.nodes.length <= 1500, `union 4×4 vit (mesuré 1395 — reçu ${small.nodes.length})`);
  const mid = dagOf(`a = ${addN('Set.empty(6)', 5, 0)}\nb = ${addN('Set.empty(6)', 5, 3)}\nplot a.union(b).count()`);
  assert.ok(mid.nodes.length <= 3072, `union cap-6 vit (mesuré 2815 — reçu ${mid.nodes.length})`);
  // 8×8 via add-chains : déborde — rejet HONNÊTE, jamais un déroulé silencieux
  const { prog, inf, errs } = compile(`a = ${addN('Set.empty(8)', 8, 0)}\nb = ${addN('Set.empty(8)', 8, 4)}\nplot a.union(b).count()`);
  assert.deepEqual(errs, [], 'infer OK (cap 16 ≤ N_max — le budget est un filet de LOWERING)');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null);
  assert.ok(res.diagnostics.some((d) => d.code === 'ErrTotal'), 'union 8×8 add-chains : ErrTotal structuré');
});

test('S2.4 diagnostics — union cap > N_max à l\'INFER, arg non-Set, clés inconciliables, dual-home vec préservé', () => {
  assert.match(inferErrsOf('a = Set.empty(6000).add(1)\nb = Set.empty(6000).add(2)\nplot a.union(b).count()'), /cap dérivé 6000\+6000.*N_max/);
  assert.match(inferErrsOf('a = Set.empty(2).add(1)\nplot a.union(5).count()'), /union attend un Set/);
  assert.match(inferErrsOf('m = Map.empty(2).insert(1, 2)\nplot m.union(m).count()'), /algèbre Set/);
  // dual-home : vec.map / vec.where inchangés sur receveur vec
  const data = mkData(3);
  const r = run3(dagOf('w = window(close, 3)\nplot vec.count(w.where((x) -> x > 100)), w.map((x) -> x * 2)[2]'), data, 'vec-dual');
  assert.equal(r.sinks[0].columns[1][0], 200, 'vec.map intact (length-preserving, trous na)');
});

// ═════════════════════════════════════════════════════════════════════════════
// S2.5 — état container INTER-BARRES (note §7, les 4 portes) + passe-SONDE
// ═════════════════════════════════════════════════════════════════════════════

test('S2.5 Map COMPTEUSE inter-barres — seed MARQUEUR sondé + état mixte {Map, scalaire} ≡ oracle 100 barres (3 moteurs)', () => {
  const n = 100;
  const data = mkData(n, { holes: true });
  const r = run3(dagOf([
    'st = stateful({m: Map.empty(6), n: 0}, (p, bar) -> {m: p.m.update(math.round(bar.close / 2), (v) -> nz(v, 0) + 1), n: p.n + 1})',
    'plot st.m.count(), st.n, st.m.getOr(math.round(close / 2), -1), st.m.minKey(), st.m.maxKey()',
  ].join('\n')), data, 'compteuse');
  let ref = new RefMap(6);
  for (let b = 0; b < n; b++) {
    const k = roundHE(data.close[b] / 2);
    const cur = ref.get(k);
    ref = ref.insert(k, (Number.isNaN(cur) ? 0 : cur) + 1); // update ≡ insert∘f∘get ; clé na sautée
    const ks = ref.es.map(([kk]) => kk);
    assert.equal(r.sinks[0].columns[0][b], ref.count(), `count (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], b + 1, `n (barre ${b})`);
    const probe = roundHE(data.close[b] / 2);
    const want = Number.isNaN(probe) ? -1 : (Number.isNaN(ref.get(probe)) ? -1 : ref.get(probe));
    assert.equal(u64(r.sinks[0].columns[2])[b], bitsOf(want), `getOr (barre ${b})`);
    assert.equal(u64(r.sinks[0].columns[3])[b], bitsOf(ks.length ? ks[0] : NaN), `minKey (barre ${b})`);
    assert.equal(u64(r.sinks[0].columns[4])[b], bitsOf(ks.length ? ks[ks.length - 1] : NaN), `maxKey (barre ${b})`);
  }
});

test('S2.5 scan à seed CONTAINER ENTIER — prev = le container re-bundlé ; rejet-à-plein inter-barres exact', () => {
  const n = 10;
  const data = mkData(n);
  for (let i = 0; i < n; i++) data.close[i] = 100 + (i % 3);
  const r = run3(dagOf([
    's = scan(Map.empty(3).insert(999, 0), (prev) -> prev.insert(close, volume))',
    'plot s.count(), s.has(close), s.has(999)',
  ].join('\n')), data, 'scan-container');
  // seed {999} ; barres : insert(100), insert(101), insert(102 — PLEIN, rejetée), 100 (replace)…
  const wantCount = [2, 3, 3, 3, 3, 3, 3, 3, 3, 3];
  const wantHas = [1, 1, 0, 1, 1, 0, 1, 1, 0, 1]; // close=102 jamais entrée (map pleine)
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], wantCount[b], `count (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], wantHas[b], `has(close) (barre ${b})`);
    assert.equal(r.sinks[0].columns[2][b], 1, `has(999) — le seed survit (barre ${b})`);
  }
});

test('S2.5 record-de-records LÉGALISÉ (R2 F12a) + destructuration {m, k} = st (bindPat par préfixe, porte 4)', () => {
  const n = 8;
  const data = mkData(n);
  const r = run3(dagOf([
    'st = stateful({a: {x: 0, y: 5}, b: 0}, (p, bar) -> {a: {x: p.a.x + 1, y: p.a.y}, b: p.b + 2})',
    'plot st.a.x, st.a.y, st.b',
    'st2 = stateful({m: Map.empty(3), k: 0}, (p, bar) -> {m: p.m.insert(bar.close, 1), k: p.k + 1})',
    '{m, k} = st2',
    'plot m.count(), k, m.has(close)',
  ].join('\n')), data, 'rec-de-rec');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], b + 1, `a.x (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 5, 'a.y stable');
    assert.equal(r.sinks[0].columns[2][b], (b + 1) * 2, 'b');
    assert.equal(r.sinks[1].columns[0][b], Math.min(b + 1, 3), `m.count destructuré (barre ${b})`);
    assert.equal(r.sinks[1].columns[1][b], b + 1, 'k destructuré');
    // cap 3 : la clé de la barre entre jusqu'à plein, puis REJETÉE (clé neuve à plein)
    assert.equal(r.sinks[1].columns[2][b], b < 3 ? 1 : 0, `has(close) (barre ${b})`);
  }
});

test('S2.5 @clock — état container par UNITÉS (gscan) : la map n\'avance qu\'aux commits', () => {
  const n = 12;
  const data = mkData(n); // unités 1h de 3 barres, commits aux barres 3, 6, 9
  const r = run3(dagOf([
    'st = stateful({m: Map.empty(8), k: 0}, (p, bar) -> {m: p.m.insert(bar.close, 1), k: p.k + 1}) @ "1h"',
    'plot st.m.count(), st.k',
  ].join('\n')), data, 'état@clock');
  for (let b = 0; b < n; b++) {
    const units = Math.floor(b / 3);
    // AVANT le 1er commit : l'état gscan est na — les lectures container COALESCENT
    // (count crisp = 0) quand le scalaire nu k reste na (sémantique gscan héritée)
    assert.equal(r.sinks[0].columns[0][b], units, `count = nb d'unités CLOSES (barre ${b})`);
    if (units === 0) assert.ok(Number.isNaN(r.sinks[0].columns[1][b]), `k na en warm-up (barre ${b})`);
    else assert.equal(r.sinks[0].columns[1][b], units, `k (barre ${b})`);
  }
});

test('S2.5 belts + sonde — vec/variant en état UNSUP (F5), marqueur NESTÉ unsup, pas-sans-écriture ENSEIGNÉ, formes ≠', () => {
  assert.match(unsupOf('st = stateful({v: [1, 2], k: 0}, (p, bar) -> {v: p.v, k: p.k})\nplot st.k'), /SCALAIRE.*VEC en état.*F5/);
  assert.match(unsupOf('variant D { A | B }\nst = stateful({d: D.A, k: 0}, (p, bar) -> {d: p.d, k: p.k})\nplot st.k'), /SCALAIRE.*VARIANT en état/);
  assert.match(unsupOf('st = stateful({a: {m: Map.empty(2)}, k: 0}, (p, bar) -> {a: p.a, k: p.k})\nplot st.k'), /marqueur C.empty NESTÉ/);
  assert.match(unsupOf('st = stateful({m: Map.empty(2), k: 0}, (p, bar) -> {m: p.m, k: p.k})\nplot st.k'), /ne CONCRÉTISE pas.*première écriture/s);
  // le pas rend une FORME ≠ du seed : le join N-RIGIDE (S2.0) l'attrape dès l'INFER —
  // c'est LA raison de la déviation vec (jamais la couture infer-accepte/lowering-rejette)
  assert.match(inferErrsOf([
    'a = Map.empty(2).insert(1, 2)',
    'b = Map.empty(3).insert(1, 2)',
    'st = stateful({m: a, k: 0}, (p, bar) -> {m: b, k: p.k})',
    'plot st.k',
  ].join('\n')), /inconciliables|seed et le pas/);
});

test('S2.5 sonde 3 pins — les diagnostics du corps ne sortent JAMAIS en double (swap-restore)', () => {
  // un corps qui émet un WARNING (WarnFloatKey) : la sonde le lower UNE fois de plus —
  // sans le swap-restore, le warning sortirait deux fois
  const w = warnsOf([
    'st = stateful({m: Map.empty(3), k: 0}, (p, bar) -> {m: p.m.insert(bar.close * 2, 1), k: p.k})',
    'plot st.m.count()',
  ].join('\n'));
  const hits = (w.match(/WarnFloatKey/g) ?? []).length;
  assert.equal(hits, 1, `WarnFloatKey émis UNE fois (sonde jetée) — reçu ${hits} : ${w}`);
});

// ═════════════════════════════════════════════════════════════════════════════
// S2 revue R1 — fixes MAJOR/MINOR + kill-vectors des mutants survivants
// ═════════════════════════════════════════════════════════════════════════════

test('S2-R1 MAJOR1 — marqueur en bras de select/if : ÉTENDU au frère concret (site donneur §5.2) + idiome RESET', () => {
  const n = 10;
  const data = mkData(n);
  const r = run3(dagOf([
    'm = Map.empty(2).insert(1, 2)',
    'x = if close > 101 then Map.empty(2) else m',
    'plot x.count(), x.getOr(1, -1),',
    '  (if close > 101 then m else Map.empty(2)).count()', // symétrique
  ].join('\n')), data, 'marqueur-select');
  for (let b = 0; b < n; b++) {
    const emptySide = data.close[b] > 101;
    assert.equal(r.sinks[0].columns[0][b], emptySide ? 0 : 1, `count (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], emptySide ? -1 : 2, `getOr (barre ${b})`);
    assert.equal(r.sinks[0].columns[2][b], emptySide ? 1 : 0, `symétrique (barre ${b})`);
  }
  // l'idiome RESET inter-barres : la map se vide quand la condition tire
  const r2 = run3(dagOf([
    'st = stateful({m: Map.empty(3), k: 0}, (p, bar) -> {m: if bar.close > 104 then Map.empty(3) else p.m.insert(bar.close, 1), k: p.k + 1})',
    'plot st.m.count()',
  ].join('\n')), data, 'reset');
  // closes 100..104 s'insèrent (count 1..3 plafonné cap 3) ; dès close 105 (barre 5) : RESET → 0
  const want = [1, 2, 3, 3, 3, 0, 0, 0, 0, 0];
  for (let b = 0; b < n; b++) assert.equal(r2.sinks[0].columns[0][b], want[b], `reset (barre ${b})`);
});

test('S2-R1 MAJOR2 — l\'ARGUMENT d\'algèbre est matérialisé : un Set-résultat-de-scan est légal des DEUX côtés', () => {
  const n = 8;
  const data = mkData(n);
  for (let i = 0; i < n; i++) data.close[i] = 100 + (i % 2);
  const r = run3(dagOf([
    's = scan(Set.empty(3).add(1), (p) -> p.add(close))',
    'a = Set.empty(3).add(1).add(100)',
    'plot a.union(s).count(), s.union(a).count(), a.intersect(s).count(), s.subset(a), a.diff(s).count()',
  ].join('\n')), data, 'algèbre-scan-arg');
  // s accumule {1, 100, 101} dès la barre 1 ; a = {1, 100}
  for (let b = 1; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 3, `union arg-scan (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 3, 'union recv-scan (symétrie)');
    assert.equal(r.sinks[0].columns[2][b], 2, 'intersect');
    assert.equal(r.sinks[0].columns[3][b], 0, 's ⊄ a (101 manque)');
    assert.equal(r.sinks[0].columns[4][b], 0, 'a ⊆ s ⇒ diff vide');
  }
});

test('S2-R1 MINOR3 — la sonde WarnNaUpdate ne DOUBLE plus les warnings du corps de f (swap-restore, pin i)', () => {
  const w = warnsOf([
    'm = Map.empty(3).insert(1, 1)',
    'plot m.update(1, (v) -> nz(v, 0) + Map.empty(2).insert(close * 2, 1).count()).get(1)',
  ].join('\n'));
  const hits = (w.match(/WarnFloatKey/g) ?? []).length;
  assert.equal(hits, 1, `WarnFloatKey ×1 (sonde jetée) — reçu ${hits} : ${w}`);
});

test('S2-R1 MINOR4 (kill lexLessNet/allEq) — union de sets DÉSORDONNÉS aux mêmes clés : dedup à travers le tri', () => {
  const data = mkData(2);
  // les vecteurs quasi-triés de la suite laissaient survivre le mutant sans chaîne allEq —
  // ce kill-vector exige l'ordre lexicographique EXACT (tri désordonné + doublons croisés)
  const r = run3(dagOf([
    'a = Set.empty(3).add(4).add(2).add(3)',
    'b = Set.empty(3).add(3).add(2).add(4)',
    'plot a.union(b).count(), a.union(b).minKey(), a.union(b).maxKey(), a.intersect(b).count()',
  ].join('\n')), data, 'kill-lexless');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.deepEqual(c, [3, 2, 4, 3], 'mêmes clés des deux côtés : union = 3 (le mutant sans allEq rend 5)');
});

test('S2-R1 MINOR5 (kill sampled-lectures) — un container lié HORS @ se LIT à l\'unité close (jamais la barre en formation)', () => {
  const n = 12;
  const data = mkData(n); // unités 1h de 3 barres, commits aux barres 3, 6, 9
  const r = run3(dagOf([
    'm = Map.empty(4).insert(close, volume)',
    's = Set.empty(4).add(close)',
    'plot m.has(100) @ "1h", m.count() @ "1h", s.count() @ "1h", m.minKey() @ "1h"',
  ].join('\n')), data, 'lectures@clock');
  for (let b = 0; b < n; b++) {
    const committed = b >= 3; // la 1re unité close au commit de la barre 3 (close[2] = 102)
    assert.equal(r.sinks[0].columns[0][b], committed ? 0 : 0, `has(100)@1h : close[2]=102 ⇒ jamais 100 (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], committed ? 1 : 0, `count@1h (barre ${b}) — 0 avant le 1er commit (cellules na)`);
    assert.equal(r.sinks[0].columns[2][b], committed ? 1 : 0, `set count@1h (barre ${b})`);
  }
});

test('S2-R1 MINOR6 — bornes na de range/rangeDesc ⇒ plage VIDE (hygiène uniforme, pinnée)', () => {
  const data = mkData(3);
  const r = run3(dagOf([
    'm = Map.empty(4).insert(10, 1).insert(20, 2).insert(30, 3)',
    'r1 = m.range(na, 25, 3)',
    'r2 = m.range(15, na, 3)',
    'r3 = m.rangeDesc(na, na, 2)',
    'plot is_some(r1[0]), is_some(r2[0]), is_some(r3[0]), vec.count(vec.map(r2, (p) -> p.key))',
  ].join('\n')), data, 'range-na');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.deepEqual(c, [0, 0, 0, 0], 'lo/hi na ⇒ VIDE (jamais une borne +∞ silencieuse en warm-up)');
});

test('S2-R1 NITs — message stateful-container oriente vers scan ; un binding utilisateur nommé Set garde le nom (garde env)', () => {
  assert.match(inferErrsOf('st = stateful(Map.empty(4), (p, bar) -> p)\nplot close'), /container NU passent par scan/);
  // garde ENV : `Set` lié à une VALEUR — le binding utilisateur GAGNE le nom, et l'UFCS
  // s'applique dessus normalement (Set.get(1) = le get du map lié — jamais le namespace)
  const data = mkData(2);
  const r = run3(dagOf('Set = Map.empty(2).insert(1, 9)\nplot Set.getOr(1, -1)'), data, 'env-guard');
  assert.equal(r.sinks[0].columns[0][0], 9, 'le binding utilisateur nommé Set fonctionne en receveur UFCS');
});

// ═════════════════════════════════════════════════════════════════════════════
// S2 revue R2 — ?? whole-value, warnings idempotents, canonicité cellules-mortes
// ═════════════════════════════════════════════════════════════════════════════

test('S2-R2 MAJOR — ?? / nz entre containers : WHOLE-VALUE gardé sur l\'OCCUPATION (jamais le par-champ Frankenstein)', () => {
  const n = 4;
  const data = mkData(n);
  const r = run3(dagOf([
    'e1 = Map.empty(2).insert(5, 50)',
    'm = Map.empty(2).insert(1, 7).insert(2, 8)',
    'x = e1 ?? m',
    'v = Map.empty(2).insert(1, 1).remove(1) ?? m', // lhs VIDE concret ⇒ le défaut ENTIER
    'plot x.count(), x.minKey(), x.maxKey(), x.getOr(1, -1), x.getOr(5, -1),',
    '  v.count(), v.getOr(1, -1), v.getOr(2, -1),',
    '  nz(Map.empty(2).insert(9, 9), m).minKey(),', //     nz = la 2e orthographe, même loi
    '  (Map.empty(2) ?? m).count(), (m ?? Map.empty(2)).count()', // marqueurs des DEUX côtés (expandMarker via selectBundles)
  ].join('\n')), data, '??-containers');
  const c = r.sinks[0].columns.map((col) => col[0]);
  assert.deepEqual(c.slice(0, 5), [1, 5, 5, -1, 50], 'lhs NON-vide ⇒ lhs ENTIER (jamais un mélange ; minKey ≤ maxKey)');
  assert.deepEqual(c.slice(5, 8), [2, 7, 8], 'lhs VIDE ⇒ rhs ENTIER (le vide EST le na-de-la-forme)');
  assert.equal(c[8], 9, 'nz(container, container) : même loi whole-value');
  assert.equal(c[9], 2, 'Map.empty ?? m = m (marqueur = vide)');
  assert.equal(c[10], 2, 'm ?? Map.empty = m (non-vide gagne — 2 entrées)');
});

test('S2-R2 MINOR — warnings IDEMPOTENTS : le fallthrough du pré-dispatch ne double plus WarnFloatKey/WarnNaUpdate', () => {
  const w1 = warnsOf('plot Map.empty(2).insert(close * 2, 1).keys().count()');
  assert.equal((w1.match(/WarnFloatKey/g) ?? []).length, 1, `FloatKey ×1 — reçu : ${w1}`);
  const w2 = warnsOf('plot Map.empty(2).update(close, (v) -> v + 1).keys().count()');
  assert.equal((w2.match(/WarnNaUpdate/g) ?? []).length, 1, `NaUpdate ×1 — reçu : ${w2}`);
  // (revue R3, kill FM-A) : la dédup ne fusionne QUE les vrais duplicats — deux SITES
  // distincts (spans ≠) gardent leurs DEUX warnings
  const w3 = warnsOf('m = Map.empty(4).insert(close * 2, 1).insert(open * 3, 2)\nplot m.count()');
  assert.equal((w3.match(/WarnFloatKey/g) ?? []).length, 2, `2 sites = 2 warnings — reçu : ${w3}`);
});

test('S2-R4 MINOR (kill sampled-seed) — un seed container CONCRET data-dépendant lié sous @ s\'échantillonne PAR CELLULE (R2 F12b)', () => {
  // Les seeds MARQUEUR (cellules na constantes) rendaient le sampled() du seed invisible ;
  // ici le seed porte close[1] (data-dépendant-délayé) : sous @1h, la cellule doit lire
  // l'AGRÉGAT d'unité (convention STATEFUL) — le mutant sans sampled lit la barre brute à
  // l'ouverture d'unité (104 vs 108, chaque côté auto-cohérent 3 moteurs : seule une
  // VALEUR épinglée l'attrape).
  const n = 12;
  const data = mkData(n); // barres 20 min, commits aux barres 3, 6, 9
  const r = run3(dagOf([
    'base = Map.empty(4).insert(close[1], 2)',
    'st = scan(base, (prev) -> prev.insert(close, 1)) @ "1h"',
    'plot st.minKey()',
  ].join('\n')), data, 'sampled-seed@');
  // au 1er commit (barre 3) : la cellule-seed close[1] ÉCHANTILLONNÉE = close[1]@barre-2
  // = 101 ; les inserts d'unités ajoutent 102, 105, 108… ⇒ minKey = 101, STABLE. Le mutant
  // sans sampled lit close[1] brut à l'ouverture d'unité (≠ 101) — valeur ÉPINGLÉE.
  for (let b = 0; b < n; b++) {
    if (b < 3) assert.ok(Number.isNaN(r.sinks[0].columns[0][b]), `warm-up (barre ${b})`);
    else assert.equal(r.sinks[0].columns[0][b], 101, `minKey épinglé = close[1] échantillonné (barre ${b})`);
  }
});

test('S2-R5 F1 — clé VARIANT-nullaire : écriture/probe NATIFS ; les lectures qui RENDENT la clé = tranche ENSEIGNÉE à l\'infer', () => {
  const n = 4;
  const data = mkData(n);
  // le natif §6 : le variant nu EST la clé — insert/has/get/count, ordre = index de ctor
  const r = run3(dagOf([
    'variant Side { Bid | Ask }',
    'm = Map.empty(2).insert(Side.Ask, 20).insert(Side.Bid, 10)',
    'plot m.has(Side.Bid), m.get(Side.Ask), m.count(), m.get(Side.Bid)',
  ].join('\n')), data, 'variant-clé-natif');
  assert.deepEqual(r.sinks[0].columns.map((c) => c[0]), [1, 20, 2, 10], 'Map(Side, …) natif : Bid(0) < Ask(1)');
  // les lectures qui SORTENT la clé : tranche enseignée à l'INFER (jamais l'unsup défensif)
  assert.match(inferErrsOf('variant Side { Bid | Ask }\nm = Map.empty(2).insert(Side.Bid, 1)\nplot match m.minKey() { Bid -> 1, Ask -> 2, na -> 0 }'), /clé STRUCTURÉE.*hors tranche S2.*has\(k\)/s);
  assert.match(inferErrsOf('variant Side { Bid | Ask }\nm = Map.empty(2).insert(Side.Bid, 1)\nplot m.entries()[0].val'), /clé STRUCTURÉE.*hors tranche/s);
  assert.match(inferErrsOf('variant Side { Bid | Ask }\ns = Set.empty(2).add(Side.Bid)\nplot s.fold(0, (a, k) -> a + 1)'), /clé STRUCTURÉE.*discriminant/s);
  // values() reste LÉGAL (ne rend pas la clé)
  const r2 = run3(dagOf('variant Side { Bid | Ask }\nm = Map.empty(2).insert(Side.Ask, 20).insert(Side.Bid, 10)\nplot m.values()[0]'), data, 'variant-values');
  assert.equal(r2.sinks[0].columns[0][0], 10, 'values[0] = la valeur de Bid (slot 0, index de ctor)');
});

test('S2-R5 F2 (kill projField-record) — état 3-NIVEAUX {a: {b: Map, c}, d} : le regroupement préfixe traverse la branche RECORD', () => {
  const n = 8;
  const data = mkData(n);
  const r = run3(dagOf([
    'st = stateful({a: {b: Map.empty(3).insert(999, 0), c: 0}, d: 5}, (p, bar) -> {a: {b: p.a.b.insert(bar.close, 1), c: p.a.c + 1}, d: p.d})',
    'plot st.a.b.count(), st.a.c, st.d',
    'sub = st.a',
    'plot sub.b.has(close), sub.c',
    '{b, c} = st.a',
    'plot b.count(), c',
  ].join('\n')), data, '3-niveaux');
  for (let bIdx = 0; bIdx < n; bIdx++) {
    const cnt = Math.min(bIdx + 2, 3); // seed CONCRET {999} + 1 close/barre, cap 3
    assert.equal(r.sinks[0].columns[0][bIdx], cnt, `st.a.b.count (barre ${bIdx})`);
    assert.equal(r.sinks[0].columns[1][bIdx], bIdx + 1, 'st.a.c');
    assert.equal(r.sinks[0].columns[2][bIdx], 5, 'st.d');
    assert.equal(r.sinks[1].columns[0][bIdx], bIdx < 2 ? 1 : 0, `sub.b.has(close) (barre ${bIdx}) — plein dès la barre 2`);
    assert.equal(r.sinks[1].columns[1][bIdx], bIdx + 1, 'sub.c (projection intermédiaire = branche RECORD)');
    assert.equal(r.sinks[2].columns[0][bIdx], cnt, 'destructuration {b, c} = st.a');
    assert.equal(r.sinks[2].columns[1][bIdx], bIdx + 1, 'c destructuré');
  }
});

test('S2-R6 F1 — règle UNIFORME clé/valeur STRUCTURÉE : where/Set.map gatés, composites MONO-cellule enseignés, getOr mono-cellule RESSUSCITE', () => {
  // (a) les routes lambda sont gatées comme fold (cohérence R5)
  assert.match(inferErrsOf('variant Side { Bid | Ask }\ns = Set.empty(2).add(Side.Bid)\nplot s.where((x) -> true).count()'), /clé STRUCTURÉE.*hors tranche/s);
  assert.match(inferErrsOf('variant Side { Bid | Ask }\ns = Set.empty(2).add(Side.Bid)\nplot s.map((x) -> x).count()'), /clé STRUCTURÉE/);
  assert.match(inferErrsOf('variant Side { Bid | Ask }\nm = Map.empty(2).insert(Side.Bid, 1)\nplot m.where((e) -> e.val > 0).count()'), /clé STRUCTURÉE/);
  // (b) composite MONO-cellule (record{a} = 1 cellule) : enseigné, plus jamais le défensif
  assert.match(inferErrsOf('m = Map.empty(2).insert({ a: 1 }, 10)\nplot m.minKey().a'), /clé STRUCTURÉE.*has\(k\)/s);
  assert.match(inferErrsOf('m = Map.empty(2).insert({ a: 1 }, 10)\nplot m.keys()[0].a'), /clé STRUCTURÉE/);
  assert.match(inferErrsOf('m = Map.empty(2).insert(1, { a: 10 })\nplot m.get(1).a'), /valeur STRUCTURÉE.*getOr/s);
  assert.match(inferErrsOf('m = Map.empty(2).insert(1, { a: 10 })\nplot m.values()[0].a'), /valeur STRUCTURÉE/);
  assert.match(inferErrsOf('m = Map.empty(2).insert(1, { a: 10 })\nplot m.update(1, (v) -> v).count()'), /valeur STRUCTURÉE/);
  assert.match(inferErrsOf('m = Map.empty(2).insert(1, { a: 10 })\nplot m.map((v) -> v).count()'), /valeur STRUCTURÉE/);
  // getOr mono-cellule composite : le défaut PORTE la forme — RESSUSCITE (fix positif)
  const data = mkData(3);
  const r = run3(dagOf([
    'm = Map.empty(2).insert(1, { a: 10 })',
    'r1 = m.getOr(1, { a: -1 })',
    'r2 = m.getOr(9, { a: -1 })',
    'plot r1.a, r2.a',
  ].join('\n')), data, 'getOr-mono-cellule');
  assert.equal(r.sinks[0].columns[0][0], 10, 'trouvé : la cellule du map, FORME du template');
  assert.equal(r.sinks[0].columns[1][0], -1, 'absent : le défaut entier');
});

test('S2-R6 F2 — anti-cascade : un receveur container-POISON n\'émet plus d\'erreurs dérivées mensongères', () => {
  // racine : union(close) est une vraie erreur ; la chaîne .add(2).count() ne doit RIEN ajouter
  const { errs } = compile('s1 = Set.empty(2).add(1).union(close)\nplot s1.add(2).count()');
  assert.equal(errs.length, 1, `UNE erreur racine, zéro dérivée — reçu : ${errs.map((d) => d.message).join(' | ')}`);
  assert.match(errs[0].message, /union attend un Set/);
});

test('S2-R8 MINOR — if/match entre littéral NESTÉ et stateful APLATI : selectBundles désaplatit (4e route, idiome RESET top-level)', () => {
  const n = 6;
  const data = mkData(n);
  const r = run3(dagOf([
    'st1 = stateful({m: Map.empty(4).insert(100, 1), seen: 0}, (p, bar) -> {m: p.m.insert(101, 2), seen: p.seen + 1})',
    'sel = if close > 102 then {m: Map.empty(4).insert(7, 9), seen: 0} else st1',
    'plot sel.m.count(), sel.m.minKey(), sel.seen',
    'pur = if close > 102 then {r: {x: 10, y: 20}, s: 30} else stateful({r: {x: 1, y: 2}, s: 3}, (p, bar) -> {r: {x: p.r.x + 1, y: p.r.y}, s: p.s})',
    'plot pur.r.x, pur.r.y, pur.s',
  ].join('\n')), data, 'if-nesté-vs-aplati');
  for (let b = 0; b < n; b++) {
    const lit = data.close[b] > 102; // barres 3+ : le littéral RESET gagne
    assert.equal(r.sinks[0].columns[0][b], lit ? 1 : 2, `sel.m.count (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], lit ? 7 : 100, 'sel.m.minKey — jamais un mélange');
    assert.equal(r.sinks[0].columns[2][b], lit ? 0 : b + 1, 'sel.seen');
    assert.equal(r.sinks[1].columns[0][b], lit ? 10 : b + 2, 'pur.r.x (scalaire nesté aplati)');
    assert.equal(r.sinks[1].columns[1][b], lit ? 20 : 2, 'pur.r.y');
    assert.equal(r.sinks[1].columns[2][b], lit ? 30 : 3, 'pur.s');
  }
});

test('S2-R7 MAJOR — ?? entre stateful MIXTES {m: Map, x} : les préfixes container se DÉSAPLATISSENT (whole-value par champ)', () => {
  const n = 6;
  const data = mkData(n);
  const r = run3(dagOf([
    'st1 = stateful({m: Map.empty(4).insert(100, 1), seen: 0}, (p, bar) -> {m: p.m.insert(101, 2), seen: p.seen + 1})',
    'st2 = stateful({m: Map.empty(4).insert(150, 5).insert(151, 6), seen: 10}, (p, bar) -> {m: p.m.insert(152, 7).insert(153, 8), seen: p.seen + 1})',
    'merged = st1 ?? st2',
    'plot merged.m.count(), merged.m.minKey(), merged.m.maxKey(), merged.m.has(152), merged.seen',
  ].join('\n')), data, '??-stateful-mixte');
  for (let b = 0; b < n; b++) {
    // st1.m non-vide ⇒ le champ m = st1.m ENTIER {100, 101} — JAMAIS un mélange ; le champ
    // scalaire seen garde son nz par-champ (st1.seen jamais na ⇒ st1.seen)
    assert.equal(r.sinks[0].columns[0][b], 2, `count (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 100, 'minKey — jamais une clé de st2');
    assert.equal(r.sinks[0].columns[2][b], 101, 'maxKey ≥ minKey (M1 canonique)');
    assert.equal(r.sinks[0].columns[3][b], 0, 'has(152) = 0 (aucune fuite de st2)');
    assert.equal(r.sinks[0].columns[4][b], b + 1, 'seen = le champ scalaire de st1 (par-champ)');
  }
});

test('S2-R9 MINOR — == / != entre stateful APLATI et littéral NESTÉ : bundleEq désaplatit (5e route représentation-mixte)', () => {
  const n = 6;
  const data = mkData(n);
  // les 4 variantes prouvées cassées en R9 : état==littéral, état ÉVOLUANT, !=, if-résultat==état
  const r = run3(dagOf([
    'st = stateful({r: {x: 1, y: 2}, s: 3}, (p, bar) -> {r: {x: p.r.x + 1, y: p.r.y}, s: p.s})',
    'plot if st == {r: {x: 2, y: 2}, s: 3} then 1 else 0',
    'plot if st != {r: {x: 2, y: 2}, s: 3} then 1 else 0',
    'frozen = stateful({r: {x: 10, y: 20}, s: 30}, (p, bar) -> p)',
    'sel = if close > 102 then frozen else st',
    'plot if sel == frozen then 1 else 0',
  ].join('\n')), data, 'eq-nesté-vs-aplati');
  for (let b = 0; b < n; b++) {
    // st.r.x = b+2 (seed 1, pas +1 dès la barre 0) ⇒ égal au littéral {x: 2} à la barre 0 SEULE
    assert.equal(r.sinks[0].columns[0][b], b === 0 ? 1 : 0, `st == littéral nesté (barre ${b})`);
    assert.equal(r.sinks[1].columns[0][b], b === 0 ? 0 : 1, '!= = négation exacte du ==');
    // sel (NESTÉ post-R8 selectBundles) == frozen (APLATI) : mixte DANS bundleEq même
    assert.equal(r.sinks[2].columns[0][b], data.close[b] > 102 ? 1 : 0, 'if-résultat == état aplati');
  }
});

test('S2-R9 MINOR (kill-vectors harnais) — mixte MULTI-feuilles {x, m, y} et feuille-AVANT-container {seen, m} : appariement par NOM, ordre DÉCLARÉ', () => {
  const n = 6;
  const data = mkData(n);
  const r = run3(dagOf([
    // (a) kill leaves.find→leaves[0] : DEUX feuilles scalaires autour du container, valeurs
    // divergentes (x=101…, y=202…) — le mutant recâble y sur x ou rejette { x, m, y } vs { x, m, x }
    'st1 = stateful({x: 100, m: Map.empty(3).insert(1, 1), y: 200}, (p, bar) -> {x: p.x + 1, m: p.m, y: p.y + 2})',
    'sela = if close > 102 then {x: -1, m: Map.empty(3), y: -2} else st1',
    'plot sela.x, sela.y, sela.m.count()',
    'merged = st1 ?? st1',
    'plot merged.y',
    // (b) kill itération order→groups-first : la feuille est déclarée AVANT le container —
    // le mutant émet { m, seen } face au littéral { seen, m } et rejette
    'sb = stateful({seen: 0, m: Map.empty(2).insert(5, 5)}, (p, bar) -> {seen: p.seen + 1, m: p.m})',
    'selb = if close > 102 then {seen: 0, m: Map.empty(2)} else sb',
    'plot selb.seen, selb.m.count()',
  ].join('\n')), data, 'kill-unflatten-mutants');
  for (let b = 0; b < n; b++) {
    const lit = data.close[b] > 102;
    assert.equal(r.sinks[0].columns[0][b], lit ? -1 : 101 + b, `sela.x (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], lit ? -2 : 202 + 2 * b, 'sela.y ≠ sela.x — apparié par NOM');
    assert.equal(r.sinks[0].columns[2][b], lit ? 0 : 1, 'sela.m.count — container entier');
    assert.equal(r.sinks[1].columns[0][b], 202 + 2 * b, 'merged.y (route ?? state-state, 2 feuilles)');
    assert.equal(r.sinks[2].columns[0][b], lit ? 0 : b + 1, 'selb.seen = [1,2,3,0,0,0] — feuille avant container');
    assert.equal(r.sinks[2].columns[1][b], lit ? 0 : 1, 'selb.m.count');
  }
});

test('S2-R10 MINOR — `with` sur un résultat de stateful (6e route représentation-mixte) : scalaire pur, nesté, champ scalaire/container d\'un mixte', () => {
  const n = 6;
  const data = mkData(n);
  const r = run3(dagOf([
    // A1 : pur scalaire plat
    'sa = stateful({a: 1, b: 2}, (p, bar) -> {a: p.a + 1, b: p.b})',
    'xa = sa with { a: 0 }',
    'plot xa.a, xa.b',
    // A1bis : record-de-records (champs aplatis r@x…) — remplacer la feuille ET le sous-record
    'sr = stateful({r: {x: 1, y: 2}, s: 3}, (p, bar) -> {r: {x: p.r.x + 1, y: p.r.y}, s: p.s})',
    'xr = sr with { s: 9 }',
    'yr = sr with { r: {x: 7, y: 8} }',
    'plot xr.s, xr.r.x, yr.r.x, yr.r.y, yr.s',
    // A2/A3 : mixte {m: Map, seen} — champ scalaire remplacé ; container ENTIER remplacé
    'st = stateful({m: Map.empty(3).insert(5, 1), seen: 0}, (p, bar) -> {m: p.m, seen: p.seen + 1})',
    'xs = st with { seen: 99 }',
    'plot xs.seen, xs.m.count(), xs.m.minKey()',
    'xm = st with { m: Map.empty(3).insert(7, 2).insert(8, 3) }',
    'plot xm.m.count(), xm.m.minKey(), xm.seen',
  ].join('\n')), data, 'with-sur-état');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 0, `xa.a remplacé (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 2, 'xa.b repris');
    assert.equal(r.sinks[1].columns[0][b], 9, 'xr.s remplacé (nesté)');
    assert.equal(r.sinks[1].columns[1][b], b + 2, 'xr.r.x repris ÉVOLUANT');
    assert.equal(r.sinks[1].columns[2][b], 7, 'yr.r.x — sous-record remplacé entier');
    assert.equal(r.sinks[1].columns[3][b], 8, 'yr.r.y');
    assert.equal(r.sinks[1].columns[4][b], 3, 'yr.s repris');
    assert.equal(r.sinks[2].columns[0][b], 99, 'xs.seen remplacé');
    assert.equal(r.sinks[2].columns[1][b], 1, 'xs.m.count — container repris ENTIER');
    assert.equal(r.sinks[2].columns[2][b], 5, 'xs.m.minKey');
    assert.equal(r.sinks[3].columns[0][b], 2, 'xm.m.count — container remplacé ENTIER');
    assert.equal(r.sinks[3].columns[1][b], 7, 'xm.m.minKey');
    assert.equal(r.sinks[3].columns[2][b], b + 1, 'xm.seen repris (état évoluant)');
  }
});

test('S2-R11 F1 MAJOR — match SCALAIRE à bras na + corps BUNDLES : selectBundles (7e route), plus jamais un select forgé', () => {
  const n = 6;
  // le kill-vector du MAJOR : is_some(r) rendait 0 silencieux 3 moteurs (select forgé sur scan-records)
  const data = mkData(n);
  const r = run3(dagOf([
    'stna = stateful({a: na, b: 2}, (p, bar) -> {a: p.a, b: p.b})',
    'r1 = match close { na -> stna, v -> stna }',
    'plot if is_some(r1) then 1 else 0, if is_na(r1) then 1 else 0',
  ].join('\n')), data, 'match-na-scan-issome');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 1, `is_some(r1) = 1 (b=2 présent, barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 0, 'is_na(r1) = 0');
  }
  // routage na RÉEL (close trouée barre 3) : records littéraux par bras + mixte whole-value + jumeau if ≡ match
  const data2 = mkData(n, { holes: true }); // close na barre 3
  const r2 = run3(dagOf([
    'rl = match close { na -> {a: 1, b: 10}, v -> {a: 2, b: 20} }',
    'plot rl.a, rl.b',
    'stA = stateful({m: Map.empty(3).insert(5, 1), seen: 0}, (p, bar) -> {m: p.m, seen: p.seen + 1})',
    'stB = stateful({m: Map.empty(3).insert(70, 7).insert(80, 8), seen: 100}, (p, bar) -> p)',
    'rm = match close { na -> stA, v -> stB }',
    'plot rm.m.count(), rm.m.minKey(), rm.seen',
    'rif = if is_na(close) then stA else stB',
    'plot rif.m.count(), rif.m.minKey(), rif.seen',
  ].join('\n')), data2, 'match-na-routage');
  for (let b = 0; b < n; b++) {
    const hole = b === 3;
    assert.equal(r2.sinks[0].columns[0][b], hole ? 1 : 2, `rl.a (barre ${b})`);
    assert.equal(r2.sinks[0].columns[1][b], hole ? 10 : 20, 'rl.b — la tranche « bras record » est LEVÉE (alignée if/T6b)');
    assert.equal(r2.sinks[1].columns[0][b], hole ? 1 : 2, 'rm.m.count — whole-value, jamais un mélange');
    assert.equal(r2.sinks[1].columns[1][b], hole ? 5 : 70, 'rm.m.minKey');
    assert.equal(r2.sinks[1].columns[2][b], hole ? b + 1 : 100, 'rm.seen');
    for (let s = 0; s < 3; s++) {
      assert.equal(r2.sinks[2].columns[s][b], r2.sinks[1].columns[s][b], `jumeau if ≡ match (colonne ${s}, barre ${b})`);
    }
  }
});

test('S2-R11 F2/F3 — seed et pas d\'un stateful nourris par un AUTRE stateful NU : matérialisés+désaplatis (8e/9e positions du patron)', () => {
  const n = 6;
  const data = mkData(n);
  const r = run3(dagOf([
    // F2 pur : le seed = st1 GELÉ à la barre 0 ({a: 2, b: 2}), puis le pas évolue b
    'st1 = stateful({a: 1, b: 2}, (p, bar) -> {a: p.a + 1, b: p.b})',
    'st2 = stateful(st1, (p, bar) -> {a: p.a, b: p.b + 1})',
    'plot st2.a, st2.b',
    // F2 mixte : seed = stm gelé barre 0 ({m: {5: 1}, seen: 1}) puis insert(9)
    'stm = stateful({m: Map.empty(3).insert(5, 1), seen: 0}, (p, bar) -> {m: p.m, seen: p.seen + 1})',
    'st3 = stateful(stm, (p, bar) -> {m: p.m.insert(9, 9), seen: p.seen})',
    'plot st3.m.count(), st3.m.minKey(), st3.m.has(9), st3.seen',
    // pin régression : scan 1-arg à seed scan-résultat (marchait déjà — A3)
    's1 = scan(Map.empty(2).insert(1, 7), (m) -> m.insert(2, 8))',
    's2 = scan(s1, (m) -> m)',
    'plot s2.count()',
    // F3 : pas rendant un stateful NU (pur et mixte)
    'other = stateful({a: 9}, (p, bar) -> p)',
    'stf3 = stateful({a: 0}, (p, bar) -> other)',
    'plot stf3.a',
    'otherM = stateful({m: Map.empty(2).insert(1, 1), k: 5}, (p, bar) -> p)',
    'stf4 = stateful({m: Map.empty(2).insert(3, 3), k: 0}, (p, bar) -> otherM)',
    'plot stf4.m.count(), stf4.k',
    // 10e position (sonde) : seed-MARQUEUR + pas rendant un stateful NU — la sonde lit la
    // forme sur la racine normalisée (le jumeau littéral {m: otherM.m, k: …} compilait déjà)
    'stf5 = stateful({m: Map.empty(2), k: 0}, (p, bar) -> otherM)',
    'plot stf5.m.count(), stf5.k',
    'stf6 = stateful({m: Map.empty(2), k: 0}, (p, bar) -> {m: otherM.m, k: otherM.k})',
    'plot stf6.m.count(), stf6.k',
  ].join('\n')), data, 'seed-step-nus');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 2, `st2.a = st1.a gelé barre 0 (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], b + 3, 'st2.b = seed 2 + pas dès la barre 0');
    assert.equal(r.sinks[1].columns[0][b], 2, 'st3.m.count = {5, 9}');
    assert.equal(r.sinks[1].columns[1][b], 5, 'st3.m.minKey');
    assert.equal(r.sinks[1].columns[2][b], 1, 'st3.m.has(9) — le pas a écrit sur le seed gelé');
    assert.equal(r.sinks[1].columns[3][b], 1, 'st3.seen = stm.seen gelé barre 0');
    assert.equal(r.sinks[2].columns[0][b], 2, 's2.count (régression scan-1-arg)');
    assert.equal(r.sinks[3].columns[0][b], 9, 'stf3.a = other entier');
    assert.equal(r.sinks[4].columns[0][b], 1, 'stf4.m.count = otherM.m entier');
    assert.equal(r.sinks[4].columns[1][b], 5, 'stf4.k');
    assert.equal(r.sinks[5].columns[0][b], 1, 'stf5 (seed-marqueur + pas NU) : sonde sur racine normalisée');
    assert.equal(r.sinks[5].columns[1][b], 5, 'stf5.k');
    assert.equal(r.sinks[6].columns[0][b], 1, 'stf6 jumeau littéral ≡ stf5');
    assert.equal(r.sinks[6].columns[1][b], 5, 'stf6.k');
  }
});

test('S2-R11 F4 — `with` à remplaçant MARQUEUR : site DONNEUR (RESET par with), écriture post-reset, N discordant rejeté à l\'infer', () => {
  const n = 6;
  const data = mkData(n);
  const r = run3(dagOf([
    'stf = stateful({m: Map.empty(3).insert(5, 1), seen: 0}, (p, bar) -> {m: p.m.insert(bar.close, 2), seen: p.seen + 1})',
    'w = stf with { m: Map.empty(3) }',
    'plot w.m.count(), w.seen, stf.m.count()',
    'plot w.m.insert(7, 7).count(), w.m.insert(7, 7).minKey()',
  ].join('\n')), data, 'with-marqueur-reset');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 0, `w.m.count = 0 — champ m remis au VIDE canonique (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], b + 1, 'w.seen repris');
    assert.equal(r.sinks[0].columns[2][b], Math.min(2 + b, 3), 'stf.m.count intact (aucun aliasing)');
    assert.equal(r.sinks[1].columns[0][b], 1, 'écriture sur le container reseté');
    assert.equal(r.sinks[1].columns[1][b], 7, 'minKey post-reset');
  }
  // N discordant : Map.empty(4) ⊄ Map(·,·,3) — l'infer N-rigide parle (jamais le lowering)
  assert.match(inferErrsOf([
    'stf = stateful({m: Map.empty(3).insert(5, 1), seen: 0}, (p, bar) -> {m: p.m, seen: p.seen})',
    'w = stf with { m: Map.empty(4) }',
    'plot w.seen',
  ].join('\n')), /./);
});

test('S2-R12 MINOR — `with` donneur RÉCURSIF : marqueur NESTÉ dans le littéral de remplacement (état {a: {b: Map, c}, d})', () => {
  const n = 6;
  const data = mkData(n);
  const r = run3(dagOf([
    'st3 = stateful({a: {b: Map.empty(2).insert(1, 10), c: 0}, d: 0}, (p, bar) -> {a: {b: p.a.b, c: p.a.c + 1}, d: p.d + 2})',
    // (i) reset nesté par LITTÉRAL — le marqueur profond s\'étend contre l\'ancien a.b
    'w = st3 with { a: { b: Map.empty(2), c: 5 } }',
    'plot w.a.b.count(), w.a.c, w.d',
    // (ii) écriture post-reset sur le container nesté reseté
    'plot w.a.b.insert(9, 9).count(), w.a.b.insert(9, 9).minKey()',
    // (iii) jumeau if ≡ with (selectBundles récursif = la référence)
    'tw = if close > 0 then {a: {b: Map.empty(2), c: 5}, d: st3.d} else st3',
    'plot tw.a.b.count(), tw.a.c',
    // workaround chaîné (déjà vert en R12) : reste vert
    'wc = st3 with { a: st3.a with { b: Map.empty(2) } }',
    'plot wc.a.b.count(), wc.a.c',
  ].join('\n')), data, 'with-marqueur-nesté');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 0, `w.a.b.count = 0 — marqueur NESTÉ étendu (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 5, 'w.a.c = feuille remplacée du littéral');
    assert.equal(r.sinks[0].columns[2][b], 2 * (b + 1), 'w.d repris ÉVOLUANT');
    assert.equal(r.sinks[1].columns[0][b], 1, 'écriture post-reset (count)');
    assert.equal(r.sinks[1].columns[1][b], 9, 'écriture post-reset (minKey)');
    assert.equal(r.sinks[2].columns[0][b], 0, 'jumeau if : count 0');
    assert.equal(r.sinks[2].columns[1][b], 5, 'jumeau if : c = 5 — with ≡ if');
    assert.equal(r.sinks[3].columns[0][b], 0, 'workaround chaîné : count 0');
    assert.equal(r.sinks[3].columns[1][b], b + 1, 'workaround chaîné : c repris évoluant');
  }
});

test('S2-R13 F1 — const-fold du if/ternaire : le bras pris MARQUEUR reçoit la forme du frère (sonde), cond-na statique = VIDE canonique', () => {
  const n = 6;
  const data = mkData(n);
  const r = run3(dagOf([
    'm = Map.empty(2).insert(1, 10)',
    // 3 formes × bras pris marqueur — le frère (code mort) donne la forme par SONDE
    'r1 = if 1 > 0 then Map.empty(2) else m',
    'r2 = if 1 > 2 then m else Map.empty(2)',
    'r3 = 1 > 0 ? Map.empty(2) : m',
    'plot r1.count(), r2.count(), r3.count()',
    // nesté : littéral avec marqueur profond vs stateful (jumeau du runtime R12)
    'st = stateful({a: {b: Map.empty(2).insert(1, 10), c: 0}, d: 0}, (p, bar) -> p)',
    'r4 = if 1 > 0 then {a: {b: Map.empty(2), c: 5}, d: 0} else st',
    'plot r4.a.b.count(), r4.a.c',
    // cond STATIQUEMENT na : dégrade en VIDE canonique (containers) / record tout-na (purs)
    'r5 = if na > 0 then Map.empty(2) else m',
    'plot r5.count()',
    'r6 = if na > 0 then {a: 1} else {a: 2}',
    'plot if is_na(r6.a) then 1 else 0',
    // régression : 2 bras marqueurs foldés → marqueur VIVANT, donneur aval concrétise
    'r7 = if 1 > 0 then Map.empty(2) else Map.empty(2)',
    'plot r7.insert(5, 5).count()',
  ].join('\n')), data, 'fold-if-marqueur');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 0, `r1 (then marqueur, barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 0, 'r2 (else marqueur)');
    assert.equal(r.sinks[0].columns[2][b], 0, 'r3 (ternaire)');
    assert.equal(r.sinks[1].columns[0][b], 0, 'r4.a.b — marqueur NESTÉ foldé étendu');
    assert.equal(r.sinks[1].columns[1][b], 5, 'r4.a.c');
    assert.equal(r.sinks[2].columns[0][b], 0, 'r5 — cond na statique = vide canonique (règle scellée, chemin statique)');
    assert.equal(r.sinks[3].columns[0][b], 1, 'r6.a = na (record pur tout-na ≡ select per-cell runtime)');
    assert.equal(r.sinks[4].columns[0][b], 1, 'r7 — 2 marqueurs foldés : vivant, insert concrétise');
  }
});

test('S2-R13 S13b — charge de ctor variant MARQUEUR : le ctor est DONNEUR (kind déclaré), nue et nestée ; concrète et donneur aval intacts', () => {
  const n = 4;
  const data = mkData(n);
  const r = run3(dagOf([
    'variant V { C(Map(lit, lit, 2)) | D }',
    'y1 = V.C(Map.empty(2))',
    'plot match y1 { C(mm) -> mm.count(), D -> 0-1, na -> 0-2 }',
    'y2 = V.C(Map.empty(2).insert(1, 10))',
    'plot match y2 { C(mm) -> mm.count(), D -> 0-1, na -> 0-2 }',
    'plot match y1 { C(mm) -> mm.insert(5, 50).count(), D -> 0-1, na -> 0-2 }',
    // charge RECORD contenant un marqueur nesté : expansion récursive par le kind déclaré
    'variant W { C2(record{m: Map(lit, lit, 2), x: lit}) | D2 }',
    'y3 = W.C2({m: Map.empty(2), x: 7})',
    'plot match y3 { C2(pp) -> pp.m.count() + pp.x, D2 -> 0-1, na -> 0-2 }',
  ].join('\n')), data, 'ctor-charge-marqueur');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 0, `y1 : charge marqueur étendue par le kind DÉCLARÉ (barre ${b})`);
    assert.equal(r.sinks[1].columns[0][b], 1, 'y2 : charge concrète intacte');
    assert.equal(r.sinks[2].columns[0][b], 1, 'donneur aval sur charge étendue');
    assert.equal(r.sinks[3].columns[0][b], 7, 'charge record-avec-marqueur : récursif par kind (0 + 7)');
  }
});

test('S2-R14 F1 — cond-na statique + marqueur NESTÉ : expansion CROISÉE avant naLike (le jumeau runtime rendait déjà le vide)', () => {
  const n = 4;
  const data = mkData(n);
  const r = run3(dagOf([
    'st = stateful({a: {b: Map.empty(2).insert(1, 10), c: 0}, d: 0}, (p, bar) -> p)',
    'r1 = if na > 0 then {a: {b: Map.empty(2), c: 5}, d: 0} else st',
    'plot r1.a.b.count(), if is_na(r1.a.c) then 1 else 0',
    // Set nesté + marqueur à 2 niveaux de records
    'ss = stateful({u: {s: Set.empty(2).add(7), t: 1}}, (p, bar) -> p)',
    'r2 = if na > 0 then {u: {s: Set.empty(2), t: 9}} else ss',
    'plot r2.u.s.count()',
    // 2 marqueurs au MÊME champ nesté : VIVANT (miroir runtime), donneur aval concrétise
    'r3 = if na > 0 then {m: Map.empty(2), k: 1} else {m: Map.empty(2), k: 2}',
    'plot r3.m.insert(4, 4).count(), if is_na(r3.k) then 1 else 0',
  ].join('\n')), data, 'cond-na-marqueur-nesté');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 0, `r1.a.b.count = 0 — vide canonique (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 1, 'r1.a.c = na (record tout-na)');
    assert.equal(r.sinks[1].columns[0][b], 0, 'r2.u.s.count = 0 (Set nesté)');
    assert.equal(r.sinks[2].columns[0][b], 1, 'r3 : 2 marqueurs même champ = VIVANT, insert concrétise');
    assert.equal(r.sinks[2].columns[1][b], 1, 'r3.k = na (scalaire sous cond na)');
  }
});

test('S2-R14 F2 — charge de ctor container à clé/valeur STRING : tranche NOMMÉE au lowering (plus jamais le défensif mensonger)', () => {
  assert.match(unsupOf([
    'variant V { C(Map(string, lit, 2)) | D }',
    'y = V.C(Map.empty(2))',
    'plot match y { C(mm) -> mm.count(), D -> 0-1, na -> 0-2 }',
  ].join('\n')), /string-dataflow|string/);
  assert.match(unsupOf([
    'variant V2 { C2(Map(lit, string, 2)) | D2 }',
    'y = V2.C2(Map.empty(2))',
    'plot match y { C2(mm) -> mm.count(), D2 -> 0-1, na -> 0-2 }',
  ].join('\n')), /string/);
  assert.match(unsupOf([
    'variant V3 { C3(Set(string, 2)) | D3 }',
    'y = V3.C3(Set.empty(2))',
    'plot match y { C3(ss) -> ss.count(), D3 -> 0-1, na -> 0-2 }',
  ].join('\n')), /string/);
});

test('S2-R14 F3 (kill-vectors sonde) — sonde ÉCHOUÉE du fold : diags du code mort JETÉS (swap-restore) et cause F5 PRÉSERVÉE (inProbe)', () => {
  const n = 4;
  const data = mkData(n);
  // (i) frère infer-légal mais dag-unsup (F5 vec-en-état) : la sonde échoue, ses diags
  // sont JETÉS — le programme compile 0-unsup, marqueur vivant, donneur aval concrétise
  const r = run3(dagOf([
    'stv = stateful({v: [1, 2], m: Map.empty(2).insert(1, 10)}, (p, bar) -> p)',
    'r = if 1 > 0 then Map.empty(2) else stv.m',
    'plot r.insert(5, 5).count()',
  ].join('\n')), data, 'sonde-échouée-jetée');
  for (let b = 0; b < n; b++) assert.equal(r.sinks[0].columns[0][b], 1, `insert post-fold (barre ${b})`);
  // (ii) le MÊME bind échoué re-référencé POUR DE VRAI : la cause F5 doit survivre à la
  // sonde (inProbe — pin iii) et parler nommément à la vraie référence
  assert.match(unsupOf([
    'stv = stateful({v: [1, 2], m: Map.empty(2).insert(1, 10)}, (p, bar) -> p)',
    'r = if 1 > 0 then Map.empty(2) else stv.m',
    'q = r.insert(5, 5).count()',
    'plot q, stv.m.count()',
  ].join('\n')), /VEC|SCALAIRE exigée/);
});

test('F4-LOI par-run (ruling owner) — un container CONST sous @ est visible dès la barre 0, toutes ROUTES identiques ; bar-dep INCHANGÉ', () => {
  const n = 12;
  const data = mkData(n); // barres 20 min, commits aux barres 3, 6, 9
  const r = run3(dagOf([
    // route MARQUEUR (le kill-vector R14 F4 : rendait [0,0,0,1,…])
    'plot Map.empty(2).insert(5, 5).count() @ "1h", Map.empty(2).insert(5, 5).get(5) @ "1h"',
    // jumeaux de route : écrit-retiré et via fold-if — IDENTIQUES (la dépendance à la route est morte)
    'plot Map.empty(2).insert(1, 10).remove(1).insert(5, 5).count() @ "1h"',
    'mf = if 1 > 0 then Map.empty(2).insert(5, 5) else Map.empty(2)',
    'plot mf.count() @ "1h"',
    // knob : la politique feuille EXISTANTE (input = par-run) devient transitive
    'k = input(5, 1..10)',
    'plot Map.empty(2).insert(k, k + 1).get(k) @ "1h"',
    // Set par-run
    's = Set.empty(2).add(3).add(9)',
    'plot s.count() @ "1h", s.has(9) @ "1h"',
    // BAR-DEP inchangés : clé close (src) et clé sma (kernel) suivent le régime clkagg
    'plot Map.empty(2).insert(close, 1).count() @ "1h"',
    'plot Map.empty(4).insert(sma(close, 2), 1).count() @ "1h"',
    // scalaire const nu : loi historique intacte
    'plot 7 @ "1h"',
  ].join('\n')), data, 'F4-loi-par-run');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 1, `count const visible dès la barre 0 (barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 5, 'get(5) const');
    assert.equal(r.sinks[1].columns[0][b], 1, 'jumeau écrit-retiré ≡ marqueur');
    assert.equal(r.sinks[2].columns[0][b], 1, 'jumeau fold-if ≡ marqueur');
    assert.equal(r.sinks[3].columns[0][b], 6, 'knob : insert(k, k+1).get(k) = 6 dès la barre 0');
    assert.equal(r.sinks[4].columns[0][b], 2, 'Set.count const');
    assert.equal(r.sinks[4].columns[1][b], 1, 'Set.has const');
    assert.equal(r.sinks[5].columns[0][b], b < 3 ? 0 : 1, 'clé close = bar-dep : warm-up 0 puis 1 au commit');
    // sma(close, 2) = 2 UNITÉS requises : na à l'unité 1 (insert sauté), some dès l'unité 2
    assert.equal(r.sinks[6].columns[0][b], b < 6 ? 0 : 1, 'clé sma = bar-dep (2 unités)');
    assert.equal(r.sinks[7].columns[0][b], 7, 'scalaire const nu inchangé');
  }
});

test('F4-R1 — holds BUNDLE §9 : cellules TEINTES (bloc ≡ lié, plus de clkagg parasite ni de valeur fabriquée) ; getOr dans l\'entonnoir §9', () => {
  const n = 12;
  const data = mkData(n); // commits aux barres 3, 6, 9
  const r = run3(dagOf([
    'k = input(5.0)',
    // MAJOR-1 : les 4 formes bundle — record ??, container ??, match-record, match-variant
    'plot ({a: k} ?? {a: 42.0}).a @ "1h"',
    'ra = {a: k} ?? {a: 42.0}',
    'plot ra.a @ "1h"',
    'plot (Map.empty(2).insert(5, 5) ?? Map.empty(2)).count() @ "1h"',
    'rc = Map.empty(2).insert(5, 5) ?? Map.empty(2)',
    'plot rc.count() @ "1h"',
    'plot (match k { na -> {a: 9.0}, v -> {a: v} }).a @ "1h"',
    'variant P { A(num) | B }',
    'q = P.A(k)',
    'plot (match (q ?? P.A(7.0)) { A(x) -> x, _ -> 0.0 }) @ "1h"',
    // MAJOR-2 : getOr ≡ nz(get) sous @ (les deux orthographes §6) + le défaut ne fuit JAMAIS
    'm = Map.empty(2).insert(5, 5)',
    'plot m.getOr(5, 0.0) @ "1h", nz(m.get(5), 0.0) @ "1h"',
    'mm = Map.empty(2).insert(math.round(close), 1.0)',
    'plot mm.getOr(math.round(close), 0.0 - 1.0) @ "1h"',
    // harnais : kernel-const DENIED du cône (le mutant kernel∈PURE perce les barres 1-2)
    's = sma(7.0, 2)',
    'plot s @ "1h"',
    // granularité : le tag ne poison pas les ancêtres non-tagués ; la forme taguée tient
    'a = k + 1.0',
    'plot (a + 2.0) @ "1h"',
    'b = (a + 2.0) ?? 9.9',
    'plot b @ "1h"',
  ].join('\n')), data, 'F4-R1-holds-bundle');
  const heldNa = (v, b) => (b < 3 ? Number.isNaN(v) : v);
  for (let b = 0; b < n; b++) {
    const wu = b < 3; // warm-up (aucune unité close)
    assert.ok(wu ? Number.isNaN(r.sinks[0].columns[0][b]) : r.sinks[0].columns[0][b] === 5, `record ?? bloc (barre ${b})`);
    assert.ok(wu ? Number.isNaN(r.sinks[1].columns[0][b]) : r.sinks[1].columns[0][b] === 5, 'record ?? lié ≡ bloc');
    assert.equal(r.sinks[2].columns[0][b], wu ? 0 : 1, 'container ?? bloc — cellules tenues, count 0 puis 1');
    assert.equal(r.sinks[3].columns[0][b], wu ? 0 : 1, 'container ?? lié ≡ bloc');
    assert.ok(wu ? Number.isNaN(r.sinks[4].columns[0][b]) : r.sinks[4].columns[0][b] === 5, 'match-record bloc');
    assert.ok(wu ? Number.isNaN(r.sinks[5].columns[0][b]) : r.sinks[5].columns[0][b] === 5, 'match-variant : JAMAIS le 0 fabriqué du bras _');
    assert.ok(wu ? Number.isNaN(r.sinks[6].columns[0][b]) : r.sinks[6].columns[0][b] === 5, 'getOr sous @');
    assert.ok(wu ? Number.isNaN(r.sinks[6].columns[1][b]) : r.sinks[6].columns[1][b] === 5, 'nz(get) ≡ getOr');
    assert.ok(wu ? Number.isNaN(r.sinks[7].columns[0][b]) : r.sinks[7].columns[0][b] === 1, 'getOr bloc clé calculée : le défaut −1 ne fuit JAMAIS');
    assert.ok(wu ? Number.isNaN(r.sinks[8].columns[0][b]) : r.sinks[8].columns[0][b] === 7, 'sma(const, 2) : kernel DENIED du cône par-run');
    assert.equal(r.sinks[9].columns[0][b], 8, 'ancêtre par-run non-tagué : visible barre 0');
    assert.ok(wu ? Number.isNaN(r.sinks[10].columns[0][b]) : r.sinks[10].columns[0][b] === 8, 'forme ?? taguée : na-tenue');
  }
});

test('F4-R2 (kill-vectors harnais) — hold bundle PROFOND, getOr COMPOSITE sous @, témoin CSE du clear (bord par-site gravé)', () => {
  const n = 12;
  const data = mkData(n); // commits aux barres 3, 6, 9
  const r = run3(dagOf([
    'k = input(5.0)',
    // H-1 : record-de-records sous ?? bloc @ — la teinte doit descendre à TOUTE profondeur
    // (mutant taintDomainDeep non-récursif : NaN à la barre 3, clkagg parasite +1 unité)
    'plot ({p: {x: k, y: 2.0}, q: 3.0} ?? {p: {x: 42.0, y: 43.0}, q: 44.0}).p.x @ "1h"',
    'rd = {p: {x: k, y: 2.0}, q: 3.0} ?? {p: {x: 42.0, y: 43.0}, q: 44.0}',
    'plot rd.p.x @ "1h"',
    // H-2 : getOr COMPOSITE (défaut template) — absent ET présent, bloc ≡ lié
    'm = Map.empty(2).insert(1.0, {u: 5.0, w: 6.0})',
    'plot m.getOr(9.0, {u: 77.0, w: 88.0}).u @ "1h", m.getOr(1.0, {u: 77.0, w: 88.0}).u @ "1h"',
    'ga = m.getOr(9.0, {u: 77.0, w: 88.0})',
    'plot ga.u @ "1h"',
    // H-3 : témoin CSE inter-provenances (le bord « par-site » GRAVÉ) — le nz interne
    // usable du map (canonKey k+0) est CSE-partagé avec la forme ?? utilisateur ; le plot
    // PRÉ-tag reste exempté (par-run), le plot POST-tag voit la barrière (clear
    // load-bearing : le mutant delete-only rend [1,1,1…] au post-tag)
    'plot Map.empty(2).insert(k, 1.0).count() @ "1h"',
    'g = ((k + 0.0) == (k + 0.0)) ?? 0.0',
    'plot g @ "1h"',
    'plot Map.empty(2).insert(k, 1.0).count() @ "1h"',
  ].join('\n')), data, 'F4-R2-kill-vectors');
  for (let b = 0; b < n; b++) {
    const wu = b < 3;
    assert.ok(wu ? Number.isNaN(r.sinks[0].columns[0][b]) : r.sinks[0].columns[0][b] === 5, `hold profond bloc (barre ${b})`);
    assert.ok(wu ? Number.isNaN(r.sinks[1].columns[0][b]) : r.sinks[1].columns[0][b] === 5, 'hold profond lié ≡ bloc');
    assert.ok(wu ? Number.isNaN(r.sinks[2].columns[0][b]) : r.sinks[2].columns[0][b] === 77, 'getOr composite ABSENT : template na-tenu');
    assert.ok(wu ? Number.isNaN(r.sinks[2].columns[1][b]) : r.sinks[2].columns[1][b] === 5, 'getOr composite PRÉSENT : valeur na-tenue');
    assert.ok(wu ? Number.isNaN(r.sinks[3].columns[0][b]) : r.sinks[3].columns[0][b] === 77, 'getOr composite lié ≡ bloc');
    assert.equal(r.sinks[4].columns[0][b], 1, 'count PRÉ-tag : exempté par-run (bord par-site)');
    assert.ok(wu ? Number.isNaN(r.sinks[5].columns[0][b]) : r.sinks[5].columns[0][b] === 1, 'forme ?? taguée na-tenue');
    assert.equal(r.sinks[6].columns[0][b], wu ? 0 : 1, 'count POST-tag : barrière VUE (clear load-bearing)');
  }
});

test('S2-R10 (jumeaux + @clock) — `with` : if-résultat ≡ état direct (A4) ; sous @ le stateful-with tient (byte-id 3 moteurs)', () => {
  const n = 12;
  const data = mkData(n); // barres 20 min, commits aux barres 3, 6, 9
  const r = run3(dagOf([
    'st = stateful({m: Map.empty(3).insert(5, 1), seen: 0}, (p, bar) -> {m: p.m, seen: p.seen + 1})',
    'sel = if close > 200 then {m: Map.empty(3), seen: 0} else st',
    'a = sel with { seen: 42 }',
    'b = st with { seen: 42 }',
    'plot a.seen, b.seen, a.m.count()',
    'sc = stateful({m: Map.empty(4), acc: 0}, (p, bar) -> {m: p.m.insert(bar.close, 1), acc: p.acc + 1}) @ "1h"',
    'w = sc with { acc: -1 }',
    'plot w.acc, w.m.count()',
  ].join('\n')), data, 'with-jumeaux-@');
  for (let b = 0; b < n; b++) {
    assert.equal(r.sinks[0].columns[0][b], 42, `a.seen (if-résultat, barre ${b})`);
    assert.equal(r.sinks[0].columns[1][b], 42, 'b.seen (état direct) ≡ jumeau');
    assert.equal(r.sinks[0].columns[2][b], 1, 'a.m.count — container traversé intact');
    assert.equal(r.sinks[1].columns[0][b], -1, 'w.acc = const remplacée (toutes barres, warm-up compris)');
    const units = b < 3 ? 0 : b < 6 ? 1 : b < 9 ? 2 : 3; // clés distinctes commitées
    assert.equal(r.sinks[1].columns[1][b], units, `w.m.count sous @1h (barre ${b}) — champ repris dans le domaine`);
  }
});

test('S2-R7 MINOR — where gate la VALEUR ; update-marqueur à résultat structuré ENSEIGNÉ ; kill-vector clé VEC (structured)', () => {
  // (a) where Map : l'élément lié = record{key, val} — valeur structurée gatée comme fold
  assert.match(inferErrsOf('m = Map.empty(4).insert(1, { a: 2, b: 3 })\nplot m.where((e) -> is_some(e.val)).count()'), /valeur STRUCTURÉE/);
  assert.match(inferErrsOf('m = Map.empty(4).insert(1, { a: 2 })\nplot m.where((e) -> e.val.a > 0).count()'), /valeur STRUCTURÉE/);
  // (b) update sur MARQUEUR à résultat structuré : enseigné à l'infer (la tranche dag est vc=1)
  assert.match(inferErrsOf('plot Map.empty(4).update(1, (v) -> { a: nz(v, 0) + 1 }).count()'), /valeur STRUCTURÉE/);
  // (c) kill-vector : clé VEC dans structured() (le mutant sans « vec » survivait)
  assert.match(inferErrsOf('s = Set.empty(3).add([close])\nplot s.minKey()[0]'), /clé STRUCTURÉE.*vec/s);
  assert.match(inferErrsOf('m = Map.empty(2).insert([1, 2], 9)\nplot m.keys()[0][0]'), /clé STRUCTURÉE/);
});

test('S2-R3 MAJOR — ?? entre DEUX états-scan containers : whole-value (les scan-records se matérialisent, porte 3)', () => {
  const n = 6;
  const data = mkData(n);
  const r = run3(dagOf([
    's1 = scan(Map.empty(2), (m) -> m.insert(10, 1))',
    's2 = scan(Map.empty(2).insert(1, 7).insert(2, 8), (m) -> m)',
    'x = s1 ?? s2',
    'plot x.count(), x.minKey(), x.maxKey(), x.getOr(10, -1), x.getOr(2, -1)',
  ].join('\n')), data, '??-scan-records');
  const c = r.sinks[0].columns.map((col) => col[0]);
  // s1 non-vide dès la barre 0 (insert(10, 1)) ⇒ s1 ENTIER — jamais un mélange
  assert.deepEqual(c, [1, 10, 10, 1, -1], 's1 ?? s2 = s1 entier (minKey ≤ maxKey, aucune clé étrangère)');
});

test('S2-R2 MINOR (kill-vectors canonicité) — les cellules MORTES sont na : values()/entries() après purge et après insert composite-partiel', () => {
  const n = 6;
  const data = mkData(n, { holes: true }); // close na barre 3
  const r = run3(dagOf([
    'm = Map.empty(3).insert(10, 1).insert(20, 2).insert(30, 3)',
    'p = m.map((v) -> if v == 2 then na else v * 2)', // purge la clé 20 ⇒ le slot 2 devient MORT
    // insert composite partiellement-na (close troué) : la clé est SAUTÉE — aucune cellule
    // mi-écrite ne doit fuir dans les slots (usable = AND des cellules, F4a)
    'mc = Map.empty(2).insert({ a: close, b: 1 }, 42).insert({ a: 5, b: 6 }, 7)',
    'plot p.values()[0], p.values()[1], is_na(p.values()[2]), is_na(p.keys()[2])',
    'plot mc.count(), mc.values()[0], is_na(mc.values()[1])',
  ].join('\n')), data, 'canonicité');
  assert.equal(r.sinks[0].columns[0][0], 2, 'values[0] = 1×2 (clé 10)');
  assert.equal(r.sinks[0].columns[1][0], 6, 'values[1] = 3×2 (clé 30, re-compactée)');
  assert.equal(r.sinks[0].columns[2][0], 1, 'slot mort : valeur na (JAMAIS f(na) fantôme)');
  assert.equal(r.sinks[0].columns[3][0], 1, 'slot mort : clé na');
  // barre 3 : close na ⇒ la clé composite {close, 1} sautée ⇒ 1 seule entrée, slot 1 MORT
  assert.equal(r.sinks[1].columns[0][3], 1, 'count = 1 (composite partiel sauté)');
  assert.equal(r.sinks[1].columns[1][3], 7, 'values[0] = 7 (la seule entrée)');
  assert.equal(r.sinks[1].columns[2][3], 1, 'slot 1 : valeur na (jamais 42 mi-écrit décalé)');
});

test('S2.2 sémantiques émergentes — select/if whole-value, ==/projection/plot REJETÉS, is_some(container) = occupation F4', () => {
  const data = mkData(4);
  // select whole-value par cond scalaire (selectBundles par cellule — légal §3)
  const r = run3(dagOf([
    'a = Map.empty(2).insert(1, 10)',
    'b = Map.empty(2).insert(2, 20)',
    'm = if close > 101 then a else b',
    'plot m.getOr(1, -1), m.getOr(2, -1),',
    // is_some/is_na sur container : émergent F4 — le vide (cellules toutes-na) EST le na-de-la-forme
    '  is_some(a), is_some(Map.empty(2).insert(1, na))',
  ].join('\n')), data, 'select-container');
  assert.equal(r.sinks[0].columns[0][0], -1, 'barre 0 : close 100 ≤ 101 ⇒ b');
  assert.equal(r.sinks[0].columns[1][0], 20);
  assert.equal(r.sinks[0].columns[0][2], 10, 'barre 2 : close 102 > 101 ⇒ a');
  assert.equal(r.sinks[0].columns[1][2], -1);
  assert.equal(r.sinks[0].columns[2][0], 1, 'is_some(map non-vide) = 1');
  assert.equal(r.sinks[0].columns[3][0], 0, 'is_some(map VIDE) = 0 — le na-de-la-forme EST le vide (règle 1)');
  // == entre containers : ⊤ [CmpEq] ⇒ ErrArg/ErrDim à l'infer
  assert.ok(compile('a = Map.empty(2).insert(1, 2)\nplot a == a').errs.length > 0, '== containers rejeté');
  // plot d'un container : presentable=false ⇒ erreur
  assert.ok(compile('plot Map.empty(2).insert(1, 2)').errs.length > 0, 'plot container rejeté');
});
test('c18-F-3 — la GARDE du belt Map/Set.where (jumeau du b31-F-5 deque) : dag-FORCÉ, chaque bras nomme SA cause — sans elle, l\'ablation du belt restait 371/371 verte et le programme LOWERAIT', () => {
  const dagForced = (src) => {
    const { prog, inf, errs } = compile(src);
    assert.ok(errs.length > 0, `dag-forcé exige un refus infer : ${src}`);
    const res = lowerToDag(prog, inf);
    assert.equal(res.dag, null, `la ceinture doit unsupper : ${src}`);
    return res.unsupported.map((u) => u.what).join(' | ');
  };
  assert.match(dagForced('s9 = Set.of([1, 2])\nplot s9.where((x9) -> {a: x9}).count() + close * 0'), /prédicat de where : SCALAIRE exigé \(un bundle record\/vec\/variant/);
  assert.match(dagForced('s9 = Set.of([1, 2])\nplot s9.where((x9) -> 1.00d).count() + close * 0'), /prédicat de where : SCALAIRE exigé \(décimal — convertir avec toFloat, A11\)/);
});
