// src/flux/net/schema-cursor.test.mjs — N3 : WireSchema (validation, promotion, caps) +
// curseur d'octets (lecteurs binaires N5-ready). Matrices totales : jamais un throw.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitView } from './bytes.ts';
import { openCursor, peek, peekAt, take, eat, readU8, readU16be, readU32be, readF64be, remaining, atEnd, sliceFrom } from './cursor.ts';
import {
  validateWireSchema, sanitizeCap, promoteValue, wireString,
  DEFAULT_STRING_CAP, MAX_DIAGS,
} from './schema.ts';
import { record, vec, STRING, NUM, CLOCK, UI, TOP, codec, namedKind } from '../lang/kinds.ts';
import { HARD_FRAME_CAP, makeFramer } from './framing.ts';

const SRC = { gen: 0 };
const mkv = (arr) => emitView(SRC, Uint8Array.from(arr), 0, arr.length);

// ── validateWireSchema : matrice ────────────────────────────────────────────
test('validateWireSchema — sain : record imbriqué + rename + positionnel + vec + variant', () => {
  const K = record([
    { name: 'a', kind: namedKind('decimal', [2]) },
    { name: 'b', kind: vec(record([{ name: 'x', kind: NUM }]), 4) },
    { name: 'v', kind: { k: 'variant', name: 'V', ctors: [{ name: 'C', payload: [NUM, STRING] }] } },
  ]);
  const s = {
    kind: K,
    meta: { fields: { a: { wireKey: 'p', required: true }, b: { fields: { '[]': { fields: { x: { wireKey: 'X' } } } } } } },
    accepts: { lo: 1, hi: 3 },
  };
  assert.deepEqual(validateWireSchema(s), []);
});

test('validateWireSchema — refus : wireKey dupliquée, meta inconnue, positional sur feuille, kinds hors-fil, accepts', () => {
  const K = record([{ name: 'a', kind: NUM }, { name: 'b', kind: NUM }]);
  let out = validateWireSchema({ kind: K, meta: { fields: { a: { wireKey: 'b' } } } });
  assert.ok(out.some((r) => /dupliquée/.test(r))); // a→'b' collisionne avec le champ b
  out = validateWireSchema({ kind: K, meta: { fields: { zz: {} } } });
  assert.ok(out.some((r) => /champ inconnu/.test(r)));
  out = validateWireSchema({ kind: NUM, meta: { positional: true } });
  assert.ok(out.some((r) => /positional sur un non-record/.test(r)));
  out = validateWireSchema({ kind: NUM, meta: { fields: {} } });
  assert.ok(out.some((r) => /feuille/.test(r)));
  for (const bad of [CLOCK, UI, TOP, codec(NUM), namedKind('Handle', null)]) {
    out = validateWireSchema({ kind: bad });
    assert.ok(out.some((r) => /hors-fil/.test(r)), bad.k);
  }
  out = validateWireSchema({ kind: NUM, accepts: { lo: 3, hi: 1 } });
  assert.ok(out.some((r) => /accepts/.test(r)));
  out = validateWireSchema({ kind: NUM, accepts: { lo: 0.5, hi: 2 } });
  assert.ok(out.some((r) => /accepts/.test(r)));
});

// ── sanitizeCap : la matrice r6-N2 (jamais un cap insensé au runtime) ───────
test('sanitizeCap — undefined→défaut, NaN/négatif/0→1, fraction→floor, ∞/excès→HARD', () => {
  assert.equal(sanitizeCap(undefined, 64), 64);
  assert.equal(sanitizeCap(NaN, 64), 1);
  assert.equal(sanitizeCap(-5, 64), 1);
  assert.equal(sanitizeCap(0, 64), 1);
  assert.equal(sanitizeCap(2.9, 64), 2);
  assert.equal(sanitizeCap(Infinity, 64), HARD_FRAME_CAP);
  assert.equal(sanitizeCap(HARD_FRAME_CAP + 1, 64), HARD_FRAME_CAP);
  assert.equal(sanitizeCap(17, 64), 17);
});

// ── promoteValue / wireString ───────────────────────────────────────────────
test('promoteValue — vues imbriquées possédées ; périmées → na + compte stale', () => {
  const f = makeFramer('Lines', 64);
  const [ev] = f.push(Uint8Array.from([...new TextEncoder().encode('abc'), 0x0a]));
  const value = { s: ev.view, deep: [{ t: ev.view }], n: 7, d: { unscaled: 5n, scale: 2, precision: null } };
  const { value: p, stale } = promoteValue(value);
  assert.equal(stale, 0);
  assert.ok(p.s instanceof Uint8Array);
  assert.equal(wireString(p.s), 'abc');
  assert.ok(p.deep[0].t instanceof Uint8Array);
  assert.equal(p.n, 7);
  assert.deepEqual(p.d, { unscaled: 5n, scale: 2, precision: null }); // Dec passe tel quel
  // périmée : le tick suivant tue la vue → promotion tardive = na + stale compté
  f.push(Uint8Array.from([0x78, 0x0a]));
  const late = promoteValue({ s: ev.view });
  assert.equal(late.value.s, null);
  assert.equal(late.stale, 1);
});

test('wireString — string directe, vue fraîche, octets possédés, périmée/invalide → null', () => {
  assert.equal(wireString('x'), 'x');
  assert.equal(wireString(mkv([0x61, 0xc3, 0xa9])), 'aé');
  assert.equal(wireString(new TextEncoder().encode('ué')), 'ué');
  assert.equal(wireString(Uint8Array.from([0xff])), null);
  assert.equal(wireString(7), null);
  assert.equal(wireString(null), null);
});

// ── curseur : lecteurs binaires (N5-ready) — totaux, OOB ne bouge pas ───────
test('cursor — openCursor exige la fraîcheur ; peek/take/eat ; lecteurs BE nominal + OOB', () => {
  const f = makeFramer('WsFrames', 64);
  const [ev] = f.push(Uint8Array.from([0x01, 0x02, 0x03, 0x04, 0x40, 0x09, 0x21, 0xfb, 0x54, 0x44, 0x2d, 0x18]));
  const c = openCursor(ev.view);
  assert.notEqual(c, null);
  assert.equal(peek(c), 0x01);
  assert.equal(readU8(c), 0x01);
  assert.equal(readU16be(c), 0x0203);
  assert.equal(eat(c, 0x04), true);
  assert.equal(eat(c, 0x99), false);
  const pi = readF64be(c);
  assert.ok(Math.abs(pi - Math.PI) < 1e-15);
  assert.equal(remaining(c), 0);
  // OOB : null, position INCHANGÉE
  const posBefore = c.pos;
  assert.equal(readU8(c), null);
  assert.equal(readU16be(c), null);
  assert.equal(readU32be(c), null);
  assert.equal(readF64be(c), null);
  assert.equal(take(c), -1);
  assert.equal(c.pos, posBefore);
  // u32be non signé (bit haut)
  const c2 = openCursor(mkv([0xff, 0xff, 0xff, 0xfe]));
  assert.equal(peekAt(c2, 3), 0xfe);
  assert.equal(peekAt(c2, 4), -1);
  assert.equal(peekAt(c2, -1), -1);
  assert.equal(atEnd(c2), false);
  assert.equal(readU32be(c2), 0xfffffffe);
  assert.equal(atEnd(c2), true);
  // sliceFrom : tranche zéro-copie de même génération
  const c3 = openCursor(mkv([0x61, 0x62, 0x63]));
  readU8(c3); readU8(c3);
  const sv = sliceFrom(c3, 0);
  assert.equal(sv.len, 2);
  assert.equal(sv.gen, c3.view.gen);
  // périmée → null
  f.push(Uint8Array.from([0x00]));
  assert.equal(openCursor(ev.view), null);
});

// ── MAX_DIAGS exporté cohérent ──────────────────────────────────────────────
test('constantes — MAX_DIAGS/DEFAULT_STRING_CAP sains', () => {
  assert.ok(MAX_DIAGS >= 16 && MAX_DIAGS <= 1024);
  assert.ok(DEFAULT_STRING_CAP >= 1024);
});
