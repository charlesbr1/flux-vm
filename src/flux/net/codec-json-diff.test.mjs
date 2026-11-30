// src/flux/net/codec-json-diff.test.mjs — N3 : PREUVES DIFFÉRENTIELLES des fast paths.
//
// Le décodeur porte deux fast paths numériques exacts (≤ 15 chiffres, sans exposant) qui
// évitent toute string sur le chemin chaud. Leur LICENCE est l'équivalence prouvée ici :
//   • f64  : fastPath(token) ≡ Number(token) — Object.is (le -0 compte), corpus seedé +
//     bornes construites (MAX_SAFE ±1, 15/16 chiffres, fracs longues).
//   • Dec  : décodage(token → decimal(s)) ≡ parseDec(token+'d') puis rescale(s) — la
//     routine ÉPINGLÉE A11 reste l'AUTORITÉ ; toute divergence = bug du fast path, jamais
//     une « tolérance ». Résultat na SSI la référence rend null.
// Génération DÉTERMINISTE (mulberry32 seedé — jamais Math.random : rejouable au bit).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitView } from './bytes.ts';
import { decodeJson } from './codec-json.ts';
import { NUM, namedKind } from '../lang/kinds.ts';
import { parseDec, rescale } from '../lang/decimal.ts';

const enc = new TextEncoder();
const SRC = { gen: 0 };
const dj = (schema, wire) => {
  const b = enc.encode(wire);
  return decodeJson(schema, emitView(SRC, b, 0, b.length));
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Token STRICT RFC 8259 seedé : int 1..19 chiffres (sans zéro de tête), frac 0..20, exp. */
function genToken(rnd) {
  const digits = '0123456789';
  const intLen = 1 + Math.floor(rnd() * 19);
  let int = digits[1 + Math.floor(rnd() * 9)];
  for (let i = 1; i < intLen; i++) int += digits[Math.floor(rnd() * 10)];
  if (rnd() < 0.15) int = '0'; // la forme 0.xxx
  let t = (rnd() < 0.4 ? '-' : '') + int;
  if (rnd() < 0.7) {
    const fracLen = 1 + Math.floor(rnd() * 20);
    let frac = '';
    for (let i = 0; i < fracLen; i++) frac += digits[Math.floor(rnd() * 10)];
    t += '.' + frac;
  }
  if (rnd() < 0.25) t += (rnd() < 0.5 ? 'e' : 'E') + (rnd() < 0.5 ? '-' : rnd() < 0.5 ? '+' : '') + (1 + Math.floor(rnd() * 3) === 3 ? '308' : String(1 + Math.floor(rnd() * 25)));
  return t;
}

const EDGE_TOKENS = [
  '9007199254740991', '9007199254740992', '9007199254740993', '-9007199254740991',
  '999999999999999', '1000000000000000', '0.999999999999999', '0.0000000000000001',
  '123456789012345.6', '1234567890123456', '0.1', '0.2', '0.3', '-0', '0', '1e15', '1e16',
  '2.5', '3.5', '-2.5', '0.125', '0.135', '107.255', '107.245', '-0.005', '0.005',
  '18446744073709551615', '0.00000001', '92233720368.54775807', '5e-324', '1.7976931348623157e308',
];

test('différentiel f64 — fast path ≡ Number(token) sur 20k tokens seedés + bornes (Object.is)', () => {
  const rnd = mulberry32(0x0f64d1ff);
  const S = { kind: NUM };
  const tokens = [...EDGE_TOKENS];
  for (let i = 0; i < 20000; i++) tokens.push(genToken(rnd));
  for (const t of tokens) {
    const ref = Number(t);
    const r = dj(S, t);
    assert.ok('ok' in r, t);
    if (!Number.isFinite(ref)) assert.equal(r.ok, null, `hors domaine : ${t}`); // 1e999 → na
    else assert.ok(Object.is(r.ok, ref), `${t} : fast=${r.ok} ref=${ref}`);
  }
});

test('différentiel Dec — décodage ≡ parseDec+rescale (l\'AUTORITÉ épinglée) × scales × PRECISIONS (r1-F5 : p=0/3/15 couvertes)', () => {
  const rnd = mulberry32(0xdecdec);
  const lanes = [
    { s: 0, p: null }, { s: 2, p: null }, { s: 8, p: null },
    { s: 2, p: 0 }, { s: 2, p: 3 }, { s: 0, p: 15 }, { s: 8, p: 10 }, { s: 0, p: 16 }, // p=16 : bande borne-sautée (miroir guard prouvé r2)
  ];
  const schemas = lanes.map((l) => ({ kind: namedKind('decimal', l.p === null ? [l.s] : [l.p, l.s]) }));
  const tokens = [...EDGE_TOKENS];
  for (let i = 0; i < 20000; i++) tokens.push(genToken(rnd));
  for (const t of tokens) {
    for (let li = 0; li < lanes.length; li++) {
      const parsed = parseDec(t + 'd');
      const ref = parsed === null ? null : rescale(parsed, lanes[li].s, lanes[li].p);
      const r = dj(schemas[li], t);
      assert.ok('ok' in r, t);
      if (ref === null) {
        assert.equal(r.ok, null, `réf null : ${t} @s${lanes[li].s}p${lanes[li].p} → ${JSON.stringify(r.ok, (k, v) => typeof v === 'bigint' ? v + 'n' : v)}`);
        assert.ok(r.diags.length > 0, `na sans diag : ${t}`);
      } else {
        assert.deepEqual(r.ok, ref, `${t} @s${lanes[li].s}p${lanes[li].p}`);
      }
    }
  }
});

test('différentiel — les MUTANTS plausibles du fast path sont tués par ce banc (méta-preuve)', () => {
  // pin de sensibilité : trois tokens dont CHAQUE composant du fast path est le seul à
  // donner le bon résultat (troncature vs half-even ; parité ; élargissement sûr)
  const S2 = { kind: namedKind('decimal', [2]) };
  assert.deepEqual(dj(S2, '0.125').ok, { unscaled: 12n, scale: 2, precision: null }); // half-even ↓ (12 pair)
  assert.deepEqual(dj(S2, '0.135').ok, { unscaled: 14n, scale: 2, precision: null }); // half-even ↑ (14 pair)
  assert.deepEqual(dj(S2, '0.1251').ok, { unscaled: 13n, scale: 2, precision: null }); // > demi ⇒ up (jamais trunc)
  assert.deepEqual(dj(S2, '-0.125').ok, { unscaled: -12n, scale: 2, precision: null }); // symétrie négative
  // frontière du fast path : 15 chiffres (fast) vs 16 (repli parseDec) — MÊME résultat
  const S0 = { kind: namedKind('decimal', [0]) };
  assert.deepEqual(dj(S0, '999999999999999').ok, { unscaled: 999999999999999n, scale: 0, precision: null });
  assert.deepEqual(dj(S0, '9999999999999999').ok, { unscaled: 9999999999999999n, scale: 0, precision: null });
});
