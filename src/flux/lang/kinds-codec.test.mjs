// src/flux/lang/kinds-codec.test.mjs — N1 flux-net : les sortes plates paramétrées
// `codec<κ>` / `Sink<μ>` (net §3/§10, C31 amdt#1, précision post-scellage 2026-07-13).
//
// Lois scellées vérifiées ici, par énumération (edge + corner + matrice) :
//   (1) POSITION PLATE — statut exact de `clock` : join inter-sorte = ⊤, meet = ⊥,
//       aucun ordre interne (leq = identité seule), jamais scalaire, jamais présentable,
//       jamais comparable (== ⇒ [ErrArg] comme clock/ui).
//   (2) PARAMÈTRE INVARIANT — codec<κ> ⊔ codec<λ≠κ> = ⊤ MÊME quand κ ≤ λ (le corner qui
//       distingue INVARIANT de covariant : une covariance en ferait une sorte structurelle,
//       interdite par net §3 scellé) ; identité structurelle profonde du paramètre.
//   (3) Les lois de treillis (réflexivité/antisymétrie/transitivité de ≤ ; commutativité/
//       idempotence/absorption ⊤⊥ de ⊔/⊓ ; ⊔ borne sup / ⊓ borne inf) TIENNENT sur la
//       population étendue — l'ajout est strictement additif (0 hauteur).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TOP, BOT, LIT, NUM, STRING, CLOCK, UI, SIGNAL, TIME, VOLUME,
  vec, record, codec, sink, decimalLit, namedKind,
  kindEq, showKind, leq, join, meet, cmpOrd, cmpEq, presentable, isScalar, consumedEqSort,
} from './kinds.ts';

// ── population ──────────────────────────────────────────────────────────────
const REC_PQ = record([{ name: 'p', kind: decimalLit(2) }, { name: 'q', kind: VOLUME }]);
const REC_PQ2 = record([{ name: 'p', kind: decimalLit(2) }, { name: 'q', kind: VOLUME }]); // frais, structurellement ≡
const REC_PX = record([{ name: 'p', kind: decimalLit(2) }, { name: 'x', kind: VOLUME }]); // nom de champ ≠
const V2 = vec(NUM, 2), V4 = vec(NUM, 4); // V2 ≤safe V4 (élargissement de capacité)

const C_NUM = codec(NUM), C_STR = codec(STRING), C_REC = codec(REC_PQ), C_REC2 = codec(REC_PQ2);
const C_V2 = codec(V2), C_V4 = codec(V4);
const S_NUM = sink(NUM), S_REC = sink(REC_PQ), S_V2 = sink(V2);
const HANDLE = namedKind('Handle', null);

// r2 : population durcie — paramètres DÉGÉNÉRÉS (⊤/⊥, codec imbriqué), dim taggé A9 (params
// ordonnés par ≤ du tag), decimal-dim, variant — les membres que la revue r2 a énumérés à la
// main ; les lois ci-dessous les tiennent désormais EN CI (harnais de mutation compris).
const PRICE_BTC = { k: 'dim', dim: { P: 1, V: 0, T: 0, I: 0, rad: 0 }, pt: true, repr: { r: 'f64' }, trepr: 'machine', asset: { base: 'BTC', quote: 'USD' } };
const PRICE_TOPQ = { ...PRICE_BTC, asset: { base: 'BTC', quote: null } }; // PRICE_BTC ≤safe PRICE_TOPQ (⊤quote)
const VAR_AB = { k: 'variant', name: 'AB', ctors: [{ name: 'A', payload: [NUM] }, { name: 'B', payload: [] }] };
const DEGEN = [codec(TOP), codec(BOT), codec(C_NUM), codec(PRICE_BTC), codec(PRICE_TOPQ), codec(VAR_AB), codec(decimalLit(2)), sink(PRICE_BTC)];

const CODEC_POP = [C_NUM, C_STR, C_REC, C_V2, C_V4, S_NUM, S_REC, S_V2, ...DEGEN];
const CONTRAST = [TOP, BOT, LIT, NUM, STRING, CLOCK, UI, TIME, HANDLE, V2, REC_PQ, VAR_AB, PRICE_BTC];
const POP = [...CODEC_POP, ...CONTRAST];

// ── (2) invariance du paramètre — la loi scellée, corners compris ───────────
test('codec<κ> ⊔ codec<κ> = codec<κ> (identité) ; ⊓ idem', () => {
  for (const c of CODEC_POP) {
    assert.equal(join(c, c), c);
    assert.equal(meet(c, c), c);
  }
  assert.ok(kindEq(join(C_REC, C_REC2), C_REC)); // identité STRUCTURELLE (objets frais)
  assert.ok(kindEq(C_REC, C_REC2));
  assert.equal(leq(C_REC, C_REC2), 'safe');
});

test('codec<κ> ⊔ codec<λ≠κ> = ⊤, meet = ⊥ — y compris κ ≤ λ (INVARIANT, pas covariant)', () => {
  assert.equal(leq(V2, V4), 'safe'); // pré-condition du corner : les params SONT ordonnés
  for (const [a, b] of [[C_NUM, C_STR], [C_V2, C_V4], [C_REC, codec(REC_PX)], [S_NUM, S_REC], [S_V2, sink(V4)]]) {
    assert.equal(join(a, b).k, 'top', `${showKind(a)} ⊔ ${showKind(b)}`);
    assert.equal(join(b, a).k, 'top');
    assert.equal(meet(a, b).k, 'bot');
    assert.equal(leq(a, b), false); // aucun ordre interne — même params emboîtés
    assert.equal(leq(b, a), false);
  }
});

test('cross-sorte : codec vs Sink vs clock vs scalaires = ⊤/⊥ (position plate sous ⊤)', () => {
  const cross = [[C_NUM, S_NUM], [C_NUM, CLOCK], [S_NUM, UI], [C_NUM, NUM], [S_NUM, STRING], [C_NUM, HANDLE], [C_REC, REC_PQ]];
  for (const [a, b] of cross) {
    assert.equal(join(a, b).k, 'top', `${showKind(a)} ⊔ ${showKind(b)}`);
    assert.equal(join(b, a).k, 'top');
    assert.equal(meet(a, b).k, 'bot');
    assert.equal(meet(b, a).k, 'bot');
    assert.equal(leq(a, b), false);
    assert.equal(leq(b, a), false);
  }
  assert.equal(join(C_NUM, LIT).k, 'top'); // lit ne traverse que les scalaires (§3.2.1)
  assert.equal(join(LIT, S_NUM).k, 'top');
});

test('⊤/⊥ absorbent/neutralisent (bornes du treillis)', () => {
  for (const c of CODEC_POP) {
    assert.equal(join(c, TOP).k, 'top');
    assert.equal(join(TOP, c).k, 'top');
    assert.equal(join(c, BOT), c);
    assert.equal(join(BOT, c), c);
    assert.equal(meet(c, BOT).k, 'bot');
    assert.equal(meet(c, TOP), c);
    assert.equal(leq(c, TOP), 'safe');
    assert.equal(leq(BOT, c), 'safe');
    assert.equal(leq(TOP, c), false);
    assert.equal(leq(c, BOT), false);
  }
});

// ── (1) position plate : consommée, jamais scalaire/présentable/comparable ──
test('codec/Sink : hors arithmétique, hors ==, hors plot (statut de clock)', () => {
  for (const c of [C_NUM, C_REC, S_NUM]) {
    assert.equal(isScalar(c), false);
    assert.equal(presentable(c), false);
    assert.equal(cmpOrd(c, NUM).k, 'top'); // [ErrDim]
    assert.equal(cmpEq(c, c).k, 'top'); // [ErrArg] — sorte consommée, même à param égal (comme clock)
    assert.equal(cmpEq(c, STRING).k, 'top');
    assert.equal(cmpEq(SIGNAL, c).k, 'top');
  }
  // corner : un record PORTANT un codec n'est pas présentable (la règle champ-à-champ)
  assert.equal(presentable(record([{ name: 'c', kind: C_NUM }, { name: 'v', kind: VOLUME }])), false);
});

test('consumedEqSort — la SSOT du canal [ErrArg] (cmpEq ET le site jumeau d\'infer la lisent)', () => {
  // N1-r1 : le classifieur d'infer (« égalité indéfinie » → ErrArg vs ErrDim) dupliquait la
  // liste clock/ui et aurait émis [ErrDim] pour codec==codec — la liste vit désormais ICI seule.
  for (const k of [CLOCK, UI, C_NUM, C_REC, S_NUM, S_V2]) assert.equal(consumedEqSort(k), true, showKind(k));
  for (const k of [NUM, STRING, LIT, TIME, HANDLE, V2, REC_PQ, TOP, BOT]) assert.equal(consumedEqSort(k), false, showKind(k));
});

// r4 (trou d'oracle) : la moitié [ErrArg] du site jumeau d'infer n'était tuée par AUCUN test —
// la mutation « ternaire → 'ErrDim' » passait la suite entière. Le canal est atteignable
// AUJOURD'HUI par une égalité de clocks : on l'épingle bout-en-bout ici (pipeline réel
// parse→infer), sans toucher infer.test.mjs (revue analyse concurrente). Le pendant
// codec==codec restera infabricable jusqu'à la surface verbe (liste BLOQUÉE-TEA, handoff).
test('site jumeau infer : sorte consommée == ⇒ [ErrArg] (clock aujourd\'hui ; codec dès N2+)', async () => {
  const { parseFlux } = await import('./parse.ts');
  const { lowerProgram } = await import('./ast.ts');
  const { inferProgram } = await import('./infer.ts');
  const analyze = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `parse errors:\n${src}`);
    return inferProgram(lowerProgram(src, tree));
  };
  const errCodes = (res) => res.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
  const eqClock = analyze('x = tf("1h") == tf("1h")');
  assert.deepEqual(errCodes(eqClock), ['ErrArg'], 'clock == clock → canal [ErrArg] (sorte consommée)');
  const eqMixte = analyze('x = close == tf("4h")');
  assert.deepEqual(errCodes(eqMixte), ['ErrArg'], 'scalaire == clock → [ErrArg] (un côté consommé suffit)');
  const eqDim = analyze('x = close == volume');
  assert.deepEqual(errCodes(eqDim), ['ErrDim'], 'dims incompatibles NON consommées → [ErrDim] (l\'autre moitié du ternaire)');
});

// ── structurel : codec DANS vec/record — l'invariance remonte (deep-⊤) ──────
test('vec/record portant codec : join = deep-⊤ si params ≠, capacité sinon', () => {
  assert.equal(join(vec(C_NUM, 2), vec(C_STR, 2)).k, 'top'); // el ⊤ ⇒ vec ⊤ (réduction deep-⊤)
  const j = join(vec(C_NUM, 2), vec(C_NUM, 4));
  assert.ok(kindEq(j, vec(C_NUM, 4))); // capacité s'élargit, param intact
  assert.equal(leq(vec(C_NUM, 2), vec(C_NUM, 4)), 'safe'); // covariance vec = identité d'élément ici
  assert.equal(leq(vec(C_NUM, 2), vec(C_STR, 4)), false);
  assert.equal(join(record([{ name: 'c', kind: C_NUM }]), record([{ name: 'c', kind: C_STR }])).k, 'top');
  assert.ok(kindEq(join(record([{ name: 'c', kind: C_NUM }]), record([{ name: 'c', kind: C_NUM }])), record([{ name: 'c', kind: C_NUM }])));
});

// ── (3) lois de treillis sur la population étendue ──────────────────────────
test('lois : ≤ réflexif/antisymétrique/transitif ; ⊔/⊓ commutatifs/idempotents ; bornes', () => {
  for (const a of POP) assert.notEqual(leq(a, a), false, `≤ réflexif : ${showKind(a)}`);
  for (const a of POP) for (const b of POP) {
    if (leq(a, b) !== false && leq(b, a) !== false) {
      assert.ok(kindEq(a, b), `antisymétrie : ${showKind(a)} / ${showKind(b)}`);
    }
    assert.ok(kindEq(join(a, b), join(b, a)), `⊔ commutatif : ${showKind(a)} / ${showKind(b)}`);
    assert.ok(kindEq(meet(a, b), meet(b, a)), `⊓ commutatif : ${showKind(a)} / ${showKind(b)}`);
    // ⊔ est une borne SUP : a ≤ a⊔b et b ≤ a⊔b ; ⊓ une borne INF
    const j = join(a, b), m = meet(a, b);
    assert.notEqual(leq(a, j), false, `a ≤ a⊔b : ${showKind(a)} / ${showKind(b)} → ${showKind(j)}`);
    assert.notEqual(leq(b, j), false, `b ≤ a⊔b : ${showKind(a)} / ${showKind(b)}`);
    assert.notEqual(leq(m, a), false, `a⊓b ≤ a : ${showKind(a)} / ${showKind(b)} → ${showKind(m)}`);
    assert.notEqual(leq(m, b), false, `a⊓b ≤ b : ${showKind(a)} / ${showKind(b)}`);
  }
  for (const a of POP) for (const b of POP) for (const c of POP) {
    if (leq(a, b) !== false && leq(b, c) !== false) {
      assert.notEqual(leq(a, c), false, `≤ transitif : ${showKind(a)} ≤ ${showKind(b)} ≤ ${showKind(c)}`);
    }
  }
});

// r2 : les lois manquantes nommées en revue — absorption, cohérence ≤↔⊔⊓, et la
// MINIMALITÉ du LUB / MAXIMALITÉ du GLB sur la population (⊤ n'est le join de deux codecs
// distincts que parce qu'AUCUN majorant strictement plus petit n'existe — c'est ça, plat).
test('lois r2 : absorption ; a≤b ⇔ a⊔b≡b ∧ a⊓b≡a ; LUB minimal / GLB maximal sur POP', () => {
  for (const a of POP) for (const b of POP) {
    assert.ok(kindEq(join(a, meet(a, b)), a), `absorption ⊔⊓ : ${showKind(a)} / ${showKind(b)}`);
    assert.ok(kindEq(meet(a, join(a, b)), a), `absorption ⊓⊔ : ${showKind(a)} / ${showKind(b)}`);
    if (leq(a, b) !== false) {
      assert.ok(kindEq(join(a, b), b), `a≤b ⇒ a⊔b≡b : ${showKind(a)} / ${showKind(b)}`);
      assert.ok(kindEq(meet(a, b), a), `a≤b ⇒ a⊓b≡a : ${showKind(a)} / ${showKind(b)}`);
    }
    const j = join(a, b), m = meet(a, b);
    for (const u of POP) {
      if (leq(a, u) !== false && leq(b, u) !== false) {
        assert.notEqual(leq(j, u), false, `LUB minimal : ${showKind(u)} majore ${showKind(a)},${showKind(b)} mais pas leur ⊔ ${showKind(j)}`);
      }
      if (leq(u, a) !== false && leq(u, b) !== false) {
        assert.notEqual(leq(u, m), false, `GLB maximal : ${showKind(u)} minore ${showKind(a)},${showKind(b)} mais pas leur ⊓ ${showKind(m)}`);
      }
    }
  }
});

// ── surface ─────────────────────────────────────────────────────────────────
test('showKind : notation de la spec ; namedKind : pas de nom de surface v1', () => {
  assert.equal(showKind(C_NUM), 'codec<num>');
  assert.equal(showKind(S_NUM), 'Sink<num>');
  assert.equal(showKind(C_V4), 'codec<vec(num, 4)>');
  assert.equal(showKind(codec(REC_PQ)), 'codec<record{p: lit·decimal(2), q: volume}>');
  // v1 : le paramètre est inféré AU SITE de construction (verbe) — aucune écriture de surface
  // `codec<…>` dans kindExpr ; la résolution nommée arrive avec la surface verbe (TEA-bloqué).
  assert.equal(namedKind('codec', null), null);
  assert.equal(namedKind('Sink', null), null);
});
