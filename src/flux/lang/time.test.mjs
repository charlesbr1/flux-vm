// src/flux/lang/time.test.mjs — N6 : routines temps ÉPINGLÉES (A10, tranche fil).
//
// Axes : goldens epoch connus ; DIFFÉRENTIEL Date.UTC sur le domaine VALIDE (l'oracle JS
// sert au TEST seulement — le runtime n'appelle jamais Date, A10) ; bissextiles exactes
// (2000 oui, 1900 non, 2400 oui) ; bornes de mois/champs ; offsets ± ; fraction tronquée
// ms ; heure sans offset REJETÉE ; :60 REJETÉE ; zones RFC (table close + militaires +
// ±HHMM) ; années 2/3 chiffres RFC ; ordre composite ISO→RFC ; totalité (fuzz 0-throw).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIso8601, parseRfc822, parseTimeText } from './time.ts';

test('ISO-8601 — goldens : date seule, T/t/espace, secondes, fraction tronquée ms, Z/z/offsets', () => {
  assert.equal(parseIso8601('1970-01-01'), 0);
  assert.equal(parseIso8601('2017-07-03'), 1499040000000);
  assert.equal(parseIso8601('2017-07-03T00:00:00Z'), 1499040000000);
  assert.equal(parseIso8601('2017-07-03t00:00:00z'), 1499040000000);
  assert.equal(parseIso8601('2017-07-03 00:00:00Z'), 1499040000000);
  assert.equal(parseIso8601('2017-07-03T02:30Z'), 1499040000000 + 150 * 60000);
  assert.equal(parseIso8601('2017-07-03T00:00:00.5Z'), 1499040000500);
  assert.equal(parseIso8601('2017-07-03T00:00:00.123Z'), 1499040000123);
  assert.equal(parseIso8601('2017-07-03T00:00:00.123456789Z'), 1499040000123); // tronquée ms
  assert.equal(parseIso8601('2017-07-03T02:00:00+02:00'), 1499040000000);
  assert.equal(parseIso8601('2017-07-03T02:00:00+0200'), 1499040000000);
  assert.equal(parseIso8601('2017-07-02T22:00:00-02'), 1499040000000);
  assert.equal(parseIso8601('0001-01-01T00:00:00Z'), -62135596800000); // borne basse (Date.UTC(1,…) mapperait 1901 — littéral épinglé)
  assert.equal(parseIso8601('9999-12-31T23:59:59Z'), Date.UTC(9999, 11, 31, 23, 59, 59));
});

test('ISO-8601 — rejets : heure sans offset, champs hors-bornes, :60, année 0, malformés', () => {
  for (const s of [
    '2017-07-03T12:00:00', // heure sans offset = ambiguë (subset strict)
    '2017-07-03T12:00', '2017-13-01', '2017-00-10', '2017-02-29', '1900-02-29',
    '2017-07-32', '2017-07-00', '0000-01-01', '2017-07-03T24:00:00Z',
    '2017-07-03T12:60:00Z', '2017-07-03T12:00:60Z', // :60 intercalaire REJETÉE
    '2017-07-03T12:00:00.Z', '2017-07-03T12:00:00.1234567890Z',
    '2017-07-03T12:00:00+24:00', '2017-07-03T12:00:00+02:60',
    '2017-7-03', '17-07-03', '2017/07/03', '', 'garbage', '1499040000000',
    '2017-07-03T12:00:00Zjunk', '2017-07-03T12:00:00+02:000',
  ]) {
    assert.equal(parseIso8601(s), null, s);
  }
});

test('bissextiles EXACTES — 2000 oui (%400), 1900 non (%100), 2400 oui, 2016 oui (%4)', () => {
  assert.equal(parseIso8601('2000-02-29'), Date.UTC(2000, 1, 29));
  assert.equal(parseIso8601('1900-02-29'), null);
  assert.equal(parseIso8601('2400-02-29'), Date.UTC(2400, 1, 29));
  assert.equal(parseIso8601('2016-02-29'), Date.UTC(2016, 1, 29));
  assert.equal(parseIso8601('2100-02-29'), null);
});

test('RFC-822 — goldens : DoW optionnel, zones closes, ±HHMM, militaires → -0000, années 2/3 chiffres', () => {
  assert.equal(parseRfc822('Mon, 03 Jul 2017 00:00:00 GMT'), 1499040000000);
  assert.equal(parseRfc822('03 Jul 2017 00:00:00 GMT'), 1499040000000); // DoW optionnel
  assert.equal(parseRfc822('Mon, 3 Jul 2017 00:00 UT'), 1499040000000); // jour 1 chiffre, ss optionnel
  assert.equal(parseRfc822('Sun, 02 Jul 2017 19:00:00 EST'), 1499040000000); // -0500
  assert.equal(parseRfc822('Sun, 02 Jul 2017 20:00:00 EDT'), 1499040000000);
  assert.equal(parseRfc822('Sun, 02 Jul 2017 16:00:00 PST'), 1499040000000);
  assert.equal(parseRfc822('Mon, 03 Jul 2017 02:00:00 +0200'), 1499040000000);
  assert.equal(parseRfc822('Sun, 02 Jul 2017 22:00:00 -0200'), 1499040000000);
  assert.equal(parseRfc822('Mon, 03 Jul 2017 00:00:00 Z'), 1499040000000);
  assert.equal(parseRfc822('Mon, 03 Jul 2017 00:00:00 K'), 1499040000000); // militaire → -0000 épinglé
  assert.equal(parseRfc822('Mon,  03  Jul  2017  00:00:00  GMT'), 1499040000000); // FWS toléré
  assert.equal(parseRfc822('03 Jul 17 00:00:00 GMT'), 1499040000000); // 17 < 50 → 2017
  assert.equal(parseRfc822('03 Jul 99 00:00:00 GMT'), Date.UTC(1999, 6, 3)); // 99 ≥ 50 → 1999
  assert.equal(parseRfc822('03 Jul 117 00:00:00 GMT'), 1499040000000); // obs-year 3 chiffres +1900
});

test('RFC-822 — rejets : mois inconnu, zone inconnue/absente, J militaire, champs hors-bornes', () => {
  for (const s of [
    'Mon, 03 Xxx 2017 00:00:00 GMT', 'Mon, 03 Jul 2017 00:00:00',
    'Mon, 03 Jul 2017 00:00:00 XYZ', 'Mon, 03 Jul 2017 00:00:00 J',
    'Mon, 32 Jul 2017 00:00:00 GMT', 'Mon, 03 Jul 2017 25:00:00 GMT',
    'Mon, 03 Jul 2017 00:60:00 GMT', 'Mon, 03 Jul 2017 00:00:60 GMT',
    'Mon 03 Jul 2017 00:00:00 GMT', // virgule manquante après DoW → le '03' n'y est plus
    'Xxx, 03 Jul 2017 00:00:00 GMT', '29 Feb 2017 00:00:00 GMT',
    'Mon, 03 Jul 2017 00:00:00 +0260', '', '03 Jul 20170 00:00:00 GMT',
  ]) {
    assert.equal(parseRfc822(s), null, s);
  }
});

test('parseTimeText — ordre composite épinglé ISO d\'abord, RFC ensuite ; numérique pur ≠ temps', () => {
  assert.equal(parseTimeText('2017-07-03T00:00:00Z'), 1499040000000);
  assert.equal(parseTimeText('Mon, 03 Jul 2017 00:00:00 GMT'), 1499040000000);
  assert.equal(parseTimeText('1499040000000'), null); // l'epoch voyage en NOMBRE (documenté)
  assert.equal(parseTimeText(''), null);
  assert.equal(parseTimeText('not a date'), null);
});

test('différentiel — 20k civils VALIDES ≡ Date.UTC (oracle de TEST seulement, jamais runtime)', () => {
  let a = 0x71e0;
  const rng = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const p2 = (n) => String(n).padStart(2, '0');
  // oracle sans le piège Date.UTC(0..99 → 1900+) : setUTCFullYear couvre 1..9999
  const utc = (y, m, d, h, mi, s) => {
    const dt = new Date(0);
    dt.setUTCFullYear(y, m - 1, d);
    dt.setUTCHours(h, mi, s, 0);
    return dt.getTime();
  };
  const DIM = (y, m) => {
    const dt = new Date(0);
    dt.setUTCFullYear(y, m, 0);
    return dt.getUTCDate();
  };
  for (let i = 0; i < 20000; i++) {
    const y = 1 + Math.floor(rng() * 9999);
    const m = 1 + Math.floor(rng() * 12);
    const d = 1 + Math.floor(rng() * DIM(y, m));
    const h = Math.floor(rng() * 24), mi = Math.floor(rng() * 60), s = Math.floor(rng() * 60);
    const iso = `${String(y).padStart(4, '0')}-${p2(m)}-${p2(d)}T${p2(h)}:${p2(mi)}:${p2(s)}Z`;
    const want = utc(y, m, d, h, mi, s);
    assert.equal(parseIso8601(iso), want, iso);
    if (y >= 1000) { // RFC-822 : 4 chiffres seulement dans ce lane
      const rfc = `${p2(d)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y} ${p2(h)}:${p2(mi)}:${p2(s)} GMT`;
      assert.equal(parseRfc822(rfc), want, rfc);
    }
  }
});

test('fuzz totalité — 30k strings hostiles : jamais un throw, null|number seulement', () => {
  let a = 0x7f1e;
  const rng = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const CH = '0123456789-+:TZz. ,JulGMTESTabc\u{e9}\u{1f600}';
  const chars = Array.from(CH);
  for (let i = 0; i < 30000; i++) {
    let s = '';
    const n = Math.floor(rng() * 32);
    for (let j = 0; j < n; j++) s += chars[Math.floor(rng() * chars.length)];
    const r = parseTimeText(s);
    assert.ok(r === null || typeof r === 'number');
  }
});
