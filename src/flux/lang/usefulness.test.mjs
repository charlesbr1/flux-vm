// src/flux/lang/usefulness.test.mjs — le moteur matriciel (F, sceau α) contre son ORACLE.
//
// La référence `refUseful` est la seconde implémentation VOLONTAIREMENT BÊTE (famille
// algorithmique différente : énumération de l'espace abstrait fini, pas spécialisation) —
// le patron interp≡wasm appliqué à l'exhaustivité. Elle est PERMANENTE : elle survivra à la
// migration des traqueurs et jugera le fragment profond (β) que les traqueurs n'ont jamais
// su juger. Bi-implication sur le verdict + SOUNDNESS du témoin (sa vérité, pas son
// identité — le choix de témoin est une heuristique, sa non-couverture est un théorème).
//
// L'espace abstrait est FINI parce que les littéraux sont différés (Q5) : un scalaire est
// {PLAIN} ∪ {NA?}, un variant ses constructeurs (monde clos F1) ∪ {NA?}, `open` ajoute
// OTHER (« une valeur innommable » — seul wild la matche). Les kinds sont non récursifs
// (cellCountOf récurse sans garde), la profondeur est donc structurellement bornée — la
// garde de profondeur de l'énumérateur est un assert défensif, jamais atteint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  usefulness, nonExhaustiveWitness, useful1, wilds,
  WILD, NA_P, PLAIN_P, WILD_ROW, NA_ROW, ctorP, recP, showPat,
} from './usefulness.ts';

// ── constructeurs de ColTy (concision des fixtures) ─────────────────────────
const ct = (name, ...args) => ({ name, args });
const vt = (maybeNa, ...ctors) => ({ k: 'variant', ctors, maybeNa });
const sc = (maybeNa = false) => ({ k: 'scalar', maybeNa });
const rec = (...fields) => ({ k: 'record', fields });
const open = (maybeNa = false) => ({ k: 'open', maybeNa });
const A = ctorP('A', []); const B = ctorP('B', []); const C = ctorP('C', []);

// ── LA RÉFÉRENCE ÉNUMÉRATIVE (l'oracle permanent) ───────────────────────────
function enumValues(ty, depth = 0) {
  assert.ok(depth <= 8, 'référence : profondeur pathologique — les kinds sont censés être non récursifs');
  switch (ty.k) {
    case 'variant': {
      const out = ty.ctors.flatMap((c) => productOf(c.args, depth + 1).map((args) => ({ v: 'ctor', name: c.name, args })));
      if (ty.maybeNa) out.push({ v: 'na' });
      return out;
    }
    case 'scalar': return ty.maybeNa ? [{ v: 'plain' }, { v: 'na' }] : [{ v: 'plain' }];
    case 'record': return productOf(ty.fields, depth + 1).map((fields) => ({ v: 'rec', fields }));
    case 'open': return ty.maybeNa ? [{ v: 'other' }, { v: 'na' }] : [{ v: 'other' }];
  }
}
function productOf(tys, depth) {
  let acc = [[]];
  for (const ty of tys) {
    const vals = enumValues(ty, depth);
    const next = [];
    for (const pre of acc) for (const v of vals) next.push([...pre, v]);
    acc = next;
  }
  return acc;
}
function vMatches(p, val) {
  switch (p.p) {
    case 'wild': return true;
    case 'na': return val.v === 'na';
    case 'plain': return val.v === 'plain';
    case 'ctor': return val.v === 'ctor' && val.name === p.name && p.args.length === val.args.length && p.args.every((q, i) => vMatches(q, val.args[i]));
    case 'rec': return val.v === 'rec' && p.fields.length === val.fields.length && p.fields.every((q, i) => vMatches(q, val.fields[i]));
  }
}
const vecMatches = (pats, vec) => pats.every((p, i) => vMatches(p, vec[i]));
/** ∃ v⃗ : matche q⃗, échappe à toutes les lignes — retourne v⃗ ou null. */
function refUseful(tys, rows, q) {
  for (const vec of productOf(tys, 0)) {
    if (vecMatches(q, vec) && !rows.some((r) => vecMatches(r, vec))) return vec;
  }
  return null;
}

// ── LOIS UNITAIRES ──────────────────────────────────────────────────────────

test('F/moteur — lignes vides : tout est utile, témoin = première tête de Σ', () => {
  const TY = vt(false, ct('A'), ct('B'));
  assert.deepEqual(nonExhaustiveWitness([TY], []).map(showPat), ['A'], 'ordre de déclaration');
  assert.deepEqual(nonExhaustiveWitness([sc(false)], []).map(showPat), ['_'], 'scalaire : PLAIN s’écrit « _ »');
  assert.deepEqual(nonExhaustiveWitness([open(true)], []).map(showPat), ['na'], 'open maybe-na : NA est la seule tête NOMMABLE');
});

test('F/moteur — un wild couvre TOUT, na compris (« na est une valeur »)', () => {
  assert.equal(nonExhaustiveWitness([vt(true, ct('A'), ct('B'))], [WILD_ROW]), null);
  assert.equal(nonExhaustiveWitness([sc(true)], [WILD_ROW]), null);
  assert.equal(nonExhaustiveWitness([open(true)], [WILD_ROW]), null);
});

test('F/moteur — le bras na ne couvre QUE na (la forme de l’émission scalaire)', () => {
  const w = nonExhaustiveWitness([sc(true)], [NA_ROW]);
  assert.deepEqual(w, [PLAIN_P], 'PLAIN reste découvert');
  assert.equal(useful1(sc(true), [NA_ROW], NA_P), false, 'NA est couvert');
  assert.equal(useful1(sc(true), [NA_ROW], PLAIN_P), true);
});

test('F/moteur — variant : union close, témoin déterministe, NA DERNIER', () => {
  const TY = vt(true, ct('A'), ct('B'), ct('C'));
  assert.equal(nonExhaustiveWitness([TY], [[A], [B], [C], NA_ROW]), null, 'union + na = total');
  assert.deepEqual(nonExhaustiveWitness([TY], [[B]]).map(showPat), ['A'], 'premier manquant en ordre de déclaration');
  assert.deepEqual(nonExhaustiveWitness([TY], [[A], [B], [C]]).map(showPat), ['na'], 'na n’apparaît que tout couvert');
  assert.equal(nonExhaustiveWitness([vt(false, ct('A'), ct('B'))], [[A], [B]]), null, 'sans maybe-na, l’union suffit');
});

test('F/moteur — une ligne de tag ÉTRANGER ne couvre rien et ne complète rien', () => {
  const TY = vt(false, ct('A'), ct('B'));
  const X = ctorP('X', []);
  assert.deepEqual(nonExhaustiveWitness([TY], [[X]]).map(showPat), ['A']);
  assert.deepEqual(nonExhaustiveWitness([TY], [[A], [X]]).map(showPat), ['B'], 'X n’est pas B');
  assert.equal(useful1(TY, [[A], [X], [B]], NA_P), false, 'pas de NA dans Σ(non-maybe-na) : rien à couvrir');
});

test('F/moteur — profondeur : la charge est une colonne comme une autre', () => {
  // W { S(x: num maybe-na) | N } — l'espace de S est {PLAIN, NA}
  const W = vt(false, ct('S', sc(true)), ct('N'));
  const S = (p) => ctorP('S', [p]);
  assert.equal(nonExhaustiveWitness([W], [[S(WILD)], [ctorP('N', [])]]), null, 'S(_) couvre S(na) aussi');
  assert.deepEqual(nonExhaustiveWitness([W], [[S(NA_P)], [ctorP('N', [])]]).map(showPat), ['S(_)'], 'S(na) laisse S(PLAIN)');
  assert.deepEqual(nonExhaustiveWitness([W], [[S(PLAIN_P)], [ctorP('N', [])]]).map(showPat), ['S(na)'], 'S(plain) laisse S(na) — le témoin na-en-profondeur du plan');
  // trois niveaux : Out { W(In) }, In { A | B }
  const In = vt(false, ct('A'), ct('B'));
  const Out = vt(false, ct('W', In));
  assert.deepEqual(nonExhaustiveWitness([Out], [[ctorP('W', [A])]]).map(showPat), ['W(B)']);
});

test('F/moteur — record : produit de champs, un seul constructeur implicite', () => {
  const R = rec(sc(false), vt(false, ct('A'), ct('B')));
  assert.equal(nonExhaustiveWitness([R], [[recP([WILD, WILD])]]), null);
  assert.deepEqual(nonExhaustiveWitness([R], [[recP([WILD, A])]]).map(showPat), ['{ _, B }']);
});

test('F/moteur — open n’est JAMAIS complet : après na, l’innommable reste', () => {
  const w = nonExhaustiveWitness([open(true)], [NA_ROW]);
  assert.deepEqual(w, [WILD], 'témoin wild : « une valeur qu’aucun motif ne nomme »');
  assert.equal(nonExhaustiveWitness([open(true)], [NA_ROW, WILD_ROW]), null);
});

test('F/moteur — q CONTRAINT : l’utilité d’une question concrète (les 3 requêtes α)', () => {
  const TY = vt(true, ct('A'), ct('B'));
  const rows = [[A]];
  assert.equal(useful1(TY, rows, ctorP('A', [])), false, 'A couvert');
  assert.equal(useful1(TY, rows, ctorP('B', [])), true, 'B manquant');
  assert.equal(useful1(TY, rows, NA_P), true, 'na manquant');
  assert.equal(useful1(TY, [WILD_ROW], ctorP('B', [])), false, 'wild répond aux trois');
  assert.equal(useful1(TY, [WILD_ROW], NA_P), false);
});

test('F/moteur — vecteurs multi-colonnes (la forme générale, prête pour β)', () => {
  const tys = [vt(false, ct('A'), ct('B')), sc(true)];
  const w = usefulness(tys, [[A, WILD]], wilds(2));
  assert.deepEqual(w.map(showPat), ['B', '_']);
  assert.equal(usefulness(tys, [[A, WILD], [B, WILD]], wilds(2)), null);
  const w2 = usefulness(tys, [[A, WILD], [B, NA_P]], wilds(2));
  assert.deepEqual(w2.map(showPat), ['B', '_'], 'B(plain) reste découvert');
});

test('F/moteur — contrats : arité normalisée (assert défensif) et atomes internés', () => {
  const W = vt(false, ct('S', sc(false)), ct('N'));
  assert.throws(() => useful1(W, [[ctorP('S', [])]], ctorP('S', [WILD])), /normaliser à l/);
  assert.equal(wilds(3), wilds(3), 'vecteurs wild internés');
  assert.ok(Object.isFrozen(WILD_ROW) && Object.isFrozen(wilds(2)));
  assert.throws(() => usefulness([sc(false)], [], [WILD, WILD]), /désalignés/);
});

// ── PROPRIÉTÉS SEEDÉES : moteur ≡ référence, témoin SOUND ───────────────────
// LCG déterministe (pas de Math.random : reproductibilité — le message d'échec porte la
// graine et l'itération). Générateur BIAISÉ collisions : petits pools, arités 0-2,
// profondeur ≤ 2, tags étrangers et na-sur-non-maybe-na inclus (lignes inertes).
function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
}
function genTy(rnd, depth) {
  const r = rnd();
  if (depth >= 2 || r < 0.35) return sc(rnd() < 0.5);
  if (r < 0.75) {
    const n = 1 + Math.floor(rnd() * 3);
    const names = ['A', 'B', 'C'].slice(0, n);
    return vt(rnd() < 0.4, ...names.map((nm) => ct(nm, ...(rnd() < 0.4 ? [genTy(rnd, depth + 1)] : []))));
  }
  if (r < 0.9) return rec(genTy(rnd, depth + 1), ...(rnd() < 0.5 ? [genTy(rnd, depth + 1)] : []));
  return open(rnd() < 0.5);
}
function genPat(rnd, ty) {
  const r = rnd();
  if (r < 0.3) return WILD;
  if (ty.k === 'variant') {
    if (r < 0.38) return NA_P;                       // inerte si !maybeNa — stress voulu
    if (r < 0.45) return ctorP('X', []);             // tag étranger — inerte toujours
    const c = ty.ctors[Math.floor(rnd() * ty.ctors.length)];
    return ctorP(c.name, c.args.map((a) => genPat(rnd, a)));
  }
  if (ty.k === 'record') return rnd() < 0.5 ? WILD : recP(ty.fields.map((f) => genPat(rnd, f)));
  if (ty.k === 'scalar') return r < 0.6 ? NA_P : PLAIN_P;
  return r < 0.6 ? NA_P : WILD;                      // open
}
test('F/propriété — bi-implication moteur ⟺ référence + soundness du témoin (400 cas seedés)', () => {
  const rnd = lcg(0xf1ce5);
  for (let it = 0; it < 400; it++) {
    const nCols = 1 + (rnd() < 0.3 ? 1 : 0);
    const tys = Array.from({ length: nCols }, () => genTy(rnd, 0));
    if (productOf(tys, 0).length > 500) continue;    // borne l'oracle, pas le moteur
    const rows = Array.from({ length: Math.floor(rnd() * 5) }, () => tys.map((t) => genPat(rnd, t)));
    const q = rnd() < 0.5 ? wilds(nCols) : tys.map((t) => genPat(rnd, t));
    const w = usefulness(tys, rows, q);
    const r = refUseful(tys, rows, q);
    const tag = `seed=0xf1ce5 it=${it} q=[${q.map(showPat)}] rows=[${rows.map((x) => x.map(showPat)).join(' ; ')}]`;
    assert.equal(w !== null, r !== null, `bi-implication rompue — ${tag}`);
    if (w !== null) {
      const hit = productOf(tys, 0).some((vec) => vecMatches(w, vec) && vecMatches(q, vec) && !rows.some((row) => vecMatches(row, vec)));
      assert.ok(hit, `témoin UNSOUND (aucune valeur : matche témoin ∧ matche q ∧ échappe aux lignes) — témoin=[${w.map(showPat)}] ${tag}`);
    }
  }
});

test('F/propriété — l’exhaustivité elle-même : witness null ⟺ la référence ne trouve pas de trou', () => {
  const rnd = lcg(0xba5c);
  for (let it = 0; it < 200; it++) {
    const tys = [genTy(rnd, 0)];
    if (productOf(tys, 0).length > 500) continue;
    const rows = Array.from({ length: Math.floor(rnd() * 4) }, () => tys.map((t) => genPat(rnd, t)));
    const w = nonExhaustiveWitness(tys, rows);
    const hole = refUseful(tys, rows, wilds(1));
    assert.equal(w === null, hole === null, `seed=0xba5c it=${it} rows=[${rows.map((x) => x.map(showPat)).join(' ; ')}]`);
  }
});
