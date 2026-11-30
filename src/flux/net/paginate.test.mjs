// src/flux/net/paginate.test.mjs — N9 : pagination bornée + Link RFC 8288 + batch + pace (§5.2).
//
// Axes : (1) parseLinkHeader — matrice RFC 8288 (quoted/token, rel case/multi-mots/previous,
// premier-gagne, params surnuméraires, malformés+resync, caps, O(len), 0 throw) ;
// (2) makePaginate — dépliage (régimes curseur, plafond DUR maxPages sans consulter next,
// augmentation links, [ErrField] schéma+runtime, PROVENANCE des curseurs-lien anti-forge,
// curseur-app borné, recette qui lève/décisions malformées, session close) ; (3) makeBatch —
// id-match (ordre de requête, unknown/dup, '1'≠1, [ErrInflight], unicité) ; (4) makePace —
// token-bucket (espacement, poids, Retry-After jamais-avancé, monotonie) ; (5) I7 + totalité.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  parseLinkHeader, validatePageSchema, makePaginate, makeBatch, makePace,
  LINK_HEADER_CAP, LINK_URL_CAP, MAX_PAGES_CAP, BATCH_CAP,
} from './paginate.ts';

const okOf = (r) => { if (!('ok' in r)) assert.fail('attendu ok, reçu err: ' + JSON.stringify(r.err)); return r.ok; };
const errOf = (r) => { assert.ok('err' in r, 'attendu err'); return r.err; };

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. parseLinkHeader
// ════════════════════════════════════════════════════════════════════════════════════════

test('link — nominal : next/prev, quoted et token, ordre des params', () => {
  assert.deepEqual(parseLinkHeader('<https://api/x?page=2>; rel="next"'), { next: 'https://api/x?page=2', prev: null });
  assert.deepEqual(parseLinkHeader('<https://a/p2>; rel="next", <https://a/p0>; rel="prev"'), { next: 'https://a/p2', prev: 'https://a/p0' });
  assert.deepEqual(parseLinkHeader('<https://a/n>; rel=next'), { next: 'https://a/n', prev: null }); // token non quoté
  assert.deepEqual(parseLinkHeader('<https://a/n>; title="Page 2"; rel="next"'), { next: 'https://a/n', prev: null }); // param avant rel
  assert.deepEqual(parseLinkHeader('  <https://a/n>   ;   rel="next"  '), { next: 'https://a/n', prev: null }); // OWS
});

test('link — rel : case-insensitive, multi-mots, previous, autres rels ignorés, sans-rel ignoré', () => {
  assert.equal(parseLinkHeader('<https://a/n>; REL="Next"').next, 'https://a/n');
  assert.equal(parseLinkHeader('<https://a/n>; rel="next page"').next, 'https://a/n'); // liste de relations
  assert.equal(parseLinkHeader('<https://a/p>; rel="previous"').prev, 'https://a/p'); //  alias
  assert.deepEqual(parseLinkHeader('<https://a/l>; rel="last", <https://a/f>; rel="first"'), { next: null, prev: null });
  assert.deepEqual(parseLinkHeader('<https://a/x>; title="sans rel"'), { next: null, prev: null });
});

test('link — premier-gagne par relation ; guillemets échappés ; virgule DANS une quoted-string', () => {
  assert.equal(parseLinkHeader('<https://a/1>; rel="next", <https://a/2>; rel="next"').next, 'https://a/1');
  assert.equal(parseLinkHeader('<https://a/n>; title="a\\"b"; rel="next"').next, 'https://a/n');
  assert.equal(parseLinkHeader('<https://a/n>; title="x, y"; rel="next"').next, 'https://a/n'); // la virgule quotée ne coupe pas
});

test('link — malformés : resync au prochain lien, jamais un throw, fail-closed', () => {
  assert.deepEqual(parseLinkHeader('garbage, <https://a/n>; rel="next"'), { next: 'https://a/n', prev: null });
  assert.deepEqual(parseLinkHeader('<https://a/unclosed'), { next: null, prev: null }); //     '<' non fermé
  assert.deepEqual(parseLinkHeader('<https://a/n>; rel="next'), { next: 'https://a/n', prev: null }); // quote non fermée : valeur tronquée tolérée
  assert.deepEqual(parseLinkHeader(''), { next: null, prev: null });
  assert.deepEqual(parseLinkHeader(',,,'), { next: null, prev: null });
  assert.deepEqual(parseLinkHeader('x'.repeat(LINK_HEADER_CAP + 1)), { next: null, prev: null }); // cap header
  assert.deepEqual(parseLinkHeader(`<${'u'.repeat(LINK_URL_CAP + 1)}>; rel="next"`), { next: null, prev: null }); // cap url
  for (const bad of [null, undefined, 42, {}]) assert.doesNotThrow(() => parseLinkHeader(bad));
});

test('link — O(len) et totalité (fuzz 2000, 0 throw)', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const chars = '<>;,"= relnextprv\\ab';
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 2000; i++) {
    let s = '';
    const len = Math.floor(rnd() * 200);
    for (let j = 0; j < len; j++) s += chars[Math.floor(rnd() * chars.length)];
    assert.doesNotThrow(() => parseLinkHeader(s));
  }
  const big = ('<https://a/n>; rel="next", ').repeat(300); // > MAX_LINKS : ignorés au-delà, borné
  assert.doesNotThrow(() => parseLinkHeader(big.slice(0, LINK_HEADER_CAP)));
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 1000);
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. makePaginate
// ════════════════════════════════════════════════════════════════════════════════════════

test('paginate — validation totale (next fn, maxPages const-foldé)', () => {
  okOf(makePaginate(() => ({ tag: 'Done' }), 10));
  errOf(makePaginate('nope', 10));
  errOf(makePaginate(() => ({ tag: 'Done' }), 0));
  errOf(makePaginate(() => ({ tag: 'Done' }), 2.5));
  errOf(makePaginate(() => ({ tag: 'Done' }), MAX_PAGES_CAP + 1));
});

test('paginate — régime curseur-app : chaîne request → Done ; pages comptées', () => {
  const next = (p) => (p.cursor === null ? { tag: 'Done' } : { tag: 'More', cursor: { tag: 'app', value: { c: p.cursor } } });
  const s = okOf(makePaginate(next, 100));
  let r = s.onPage({ items: [1], cursor: 'abc' }, null);
  assert.equal(r.tag, 'request');
  assert.deepEqual(r.cursor, { tag: 'app', value: { c: 'abc' } });
  assert.deepEqual(r.page.links, { next: null, prev: null }); // header absent → na
  r = s.onPage({ items: [2], cursor: null }, null);
  assert.equal(r.tag, 'done');
  assert.equal(r.reason, 'next-done');
  assert.equal(s.pages(), 2);
  assert.ok(s.isDone());
  assert.equal(s.onPage({ items: [3], cursor: null }, null).tag, 'err'); // session close
});

test('paginate — plafond DUR maxPages : done(max-pages) SANS consulter next (l\'infini borné)', () => {
  let calls = 0;
  const next = () => { calls++; return { tag: 'More', cursor: { tag: 'app', value: { n: calls } } }; }; // curseur INFINI (le piège JS)
  const s = okOf(makePaginate(next, 3));
  assert.equal(s.onPage({ a: 1 }, null).tag, 'request');
  assert.equal(s.onPage({ a: 2 }, null).tag, 'request');
  const last = s.onPage({ a: 3 }, null);
  assert.equal(last.tag, 'done');
  assert.equal(last.reason, 'max-pages');
  assert.equal(calls, 2); //  next PAS consulté sur la page-plafond (le plafond est HÔTE)
  assert.equal(s.pages(), 3);
});

test('paginate — augmentation links + régime Link-header : provenance VÉRIFIÉE (anti-forge)', () => {
  const s = okOf(makePaginate((p) => (p.links.next === null ? { tag: 'Done' } : { tag: 'More', cursor: p.links.next }), 100));
  const r1 = s.onPage({ items: [] }, '<https://a/p2>; rel="next", <https://a/p0>; rel="prev"');
  assert.equal(r1.tag, 'request');
  assert.deepEqual(r1.cursor, { tag: 'link', url: 'https://a/p2' });
  assert.deepEqual(r1.page.links, { next: { tag: 'link', url: 'https://a/p2' }, prev: { tag: 'link', url: 'https://a/p0' } });
  const r2 = s.onPage({ items: [] }, null); //           dernière page : plus de next
  assert.equal(r2.tag, 'done');
  // forge : une url-lien jamais émise par la session → err + session morte
  const f = okOf(makePaginate(() => ({ tag: 'More', cursor: { tag: 'link', url: 'https://EVIL/x' } }), 100));
  const rf = f.onPage({ items: [] }, '<https://a/p2>; rel="next"');
  assert.equal(rf.tag, 'err');
  assert.ok(f.isDone());
  // le PREV émis est une provenance valide (backfill arrière §7.3)
  const b = okOf(makePaginate((p) => ({ tag: 'More', cursor: p.links.prev }), 100));
  assert.equal(b.onPage({ items: [] }, '<https://a/p2>; rel="next", <https://a/p0>; rel="prev"').tag, 'request');
  // un lien d'une page PRÉCÉDENTE (périmé) n'est plus une provenance valide
  const st = okOf(makePaginate((p) => ({ tag: 'More', cursor: { tag: 'link', url: 'https://a/p2' } }), 100));
  assert.equal(st.onPage({ items: [] }, '<https://a/p2>; rel="next"').tag, 'request'); // page 1 : p2 émis
  assert.equal(st.onPage({ items: [] }, '<https://a/p3>; rel="next"').tag, 'err'); //    page 2 : p2 PÉRIMÉ
});

test('paginate — [ErrField] links : gate SCHÉMA + gate RUNTIME', () => {
  assert.ok(validatePageSchema({ k: 'record', fields: [{ name: 'items' }, { name: 'links' }] }).length > 0);
  assert.deepEqual(validatePageSchema({ k: 'record', fields: [{ name: 'items' }] }), []);
  assert.deepEqual(validatePageSchema({ k: 'num' }), []); // hors-forme : autres portes
  const s = okOf(makePaginate(() => ({ tag: 'Done' }), 10));
  assert.equal(s.onPage({ items: [], links: 'contrebande' }, null).tag, 'err'); // runtime fail-closed
});

test('paginate — recette qui lève / décisions malformées / page non-record / curseur-app borné', () => {
  const boom = okOf(makePaginate(() => { throw new Error('x'); }, 10));
  assert.equal(boom.onPage({ a: 1 }, null).tag, 'err');
  for (const bad of [null, 42, {}, { tag: 'X' }, { tag: 'More' }, { tag: 'More', cursor: null }, { tag: 'More', cursor: { tag: 'zzz' } }]) {
    const s = okOf(makePaginate(() => bad, 10));
    assert.equal(s.onPage({ a: 1 }, null).tag, 'err', JSON.stringify(bad));
  }
  const nr = okOf(makePaginate(() => ({ tag: 'Done' }), 10));
  assert.equal(nr.onPage([1, 2], null).tag, 'err'); //  page array
  assert.equal(okOf(makePaginate(() => ({ tag: 'Done' }), 10)).onPage(null, null).tag, 'err');
  // curseur-app trop profond → err (record borné §5.2)
  const deep = (n) => { let o = { x: 1 }; for (let i = 0; i < n; i++) o = { o }; return o; };
  const dc = okOf(makePaginate(() => ({ tag: 'More', cursor: { tag: 'app', value: deep(100) } }), 10));
  assert.equal(dc.onPage({ a: 1 }, null).tag, 'err');
  const okc = okOf(makePaginate(() => ({ tag: 'More', cursor: { tag: 'app', value: { offset: 50, token: 'x' } } }), 10));
  assert.equal(okc.onPage({ a: 1 }, null).tag, 'request');
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. makeBatch
// ════════════════════════════════════════════════════════════════════════════════════════

test('batch — validation : cardinal 1..cap ([ErrInflight]), unicité, ids valides, "1" ≠ 1', () => {
  okOf(makeBatch([1, 2, 3]));
  okOf(makeBatch(['a', 'b']));
  okOf(makeBatch(['1', 1])); //          clé canonique : jamais de collision string/num
  errOf(makeBatch([]));
  errOf(makeBatch(Array.from({ length: BATCH_CAP + 1 }, (_, i) => i)));
  errOf(makeBatch([1, 1])); //           dup
  errOf(makeBatch([NaN]));
  errOf(makeBatch([true]));
  assert.doesNotThrow(() => makeBatch('nope'));
});

test('batch — corrélation : ordre de REQUÊTE, unknown/dup comptés, trous = na', () => {
  const b = okOf(makeBatch([10, 'x', 30]));
  assert.deepEqual(b.onResponse('x', 'vx'), { tag: 'slot', slot: 1 }); // hors ordre
  assert.deepEqual(b.onResponse(30, 'v30'), { tag: 'slot', slot: 2 });
  assert.deepEqual(b.onResponse(99, 'v99'), { tag: 'unknown' }); //      id hors batch
  assert.deepEqual(b.onResponse('x', 'vx2'), { tag: 'dup' }); //         premier-gagne
  assert.equal(b.isComplete(), false);
  assert.deepEqual(b.result(), [null, 'vx', 'v30']); //                  trou en 0 = na
  assert.deepEqual(b.onResponse(10, 'v10'), { tag: 'slot', slot: 0 });
  assert.ok(b.isComplete());
  assert.deepEqual(b.result(), ['v10', 'vx', 'v30']); //                 ordre de requête
  assert.deepEqual(b.counters(), { dups: 1, unknowns: 1, filled: 3 });
  assert.equal(b.onResponse(10, 'again').tag, 'dup');
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. makePace
// ════════════════════════════════════════════════════════════════════════════════════════

test('pace — espacement minInterval, poids réservant w·min, poids hors-borne → 1 (fail-safe)', () => {
  const p = okOf(makePace(100));
  assert.deepEqual(p.ask(1000), { ok: true, nextAtMs: 1100 });
  assert.deepEqual(p.ask(1050), { ok: false, nextAtMs: 1100 }); // trop tôt : re-demander à 1100
  assert.deepEqual(p.ask(1100), { ok: true, nextAtMs: 1200 });
  assert.deepEqual(p.ask(1200, 5), { ok: true, nextAtMs: 1700 }); // poids 5 → réserve 500
  assert.deepEqual(p.ask(1300), { ok: false, nextAtMs: 1700 });
  const q = okOf(makePace(100));
  assert.deepEqual(q.ask(0, 0), { ok: true, nextAtMs: 100 }); //    poids 0 invalide → 1
  assert.deepEqual(q.ask(100, NaN), { ok: true, nextAtMs: 200 });
  errOf(makePace(-1));
  errOf(makePace(1.5));
});

test('pace — Retry-After honoré (jamais avancé), régression/NaN clampées', () => {
  const p = okOf(makePace(100));
  p.ask(1000);
  p.retryAfter(1000, 5000); //   429 : dispo repoussée à 6000
  assert.equal(p.nextFreeAt(), 6000);
  p.retryAfter(1000, 100); //    un RA plus court n'AVANCE jamais la dispo
  assert.equal(p.nextFreeAt(), 6000);
  assert.deepEqual(p.ask(3000), { ok: false, nextAtMs: 6000 });
  assert.deepEqual(p.ask(6000), { ok: true, nextAtMs: 6100 });
  p.retryAfter(6000, -50); //    RA négatif/NaN → 0 (no-op)
  assert.equal(p.nextFreeAt(), 6100);
  const q = okOf(makePace(10));
  q.ask(500);
  assert.deepEqual(q.ask(400), { ok: false, nextAtMs: 510 }); // régression clampée à last=500
  assert.doesNotThrow(() => q.ask(NaN));
  assert.doesNotThrow(() => q.retryAfter(NaN, NaN));
});

test('pace — minInterval=0 LÉGAL : aucun espacement (chaque ask part) [r1-NIT]', () => {
  const p = okOf(makePace(0));
  assert.deepEqual(p.ask(100), { ok: true, nextAtMs: 100 });
  assert.deepEqual(p.ask(100), { ok: true, nextAtMs: 100 }); // même instant : reparts (0 réservé)
  assert.deepEqual(p.ask(100, 50), { ok: true, nextAtMs: 100 });
  p.retryAfter(100, 500); // Retry-After s'applique MÊME sans espacement (le 429 gouverne)
  assert.deepEqual(p.ask(200), { ok: false, nextAtMs: 600 });
  assert.deepEqual(p.ask(600), { ok: true, nextAtMs: 600 });
});

test('batch — result() est une COPIE (muter le retour n\'affecte pas l\'état) [r1-NIT]', () => {
  const b = okOf(makeBatch([1, 2]));
  b.onResponse(1, 'v1');
  const r = b.result();
  r[0] = 'CORROMPU';
  r[1] = 'CORROMPU';
  assert.deepEqual(b.result(), ['v1', null]); // l'état interne est intact
});

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. I7 + totalité
// ════════════════════════════════════════════════════════════════════════════════════════

test('I7 — lockstep : même script (paginate+batch+pace) → sorties byte-identiques', () => {
  const run = () => {
    const log = [];
    let seed = 99;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const s = okOf(makePaginate((p) => (rnd() < 0.3 ? { tag: 'Done' } : { tag: 'More', cursor: { tag: 'app', value: { n: p.i } } }), 50));
    for (let i = 0; i < 60 && !s.isDone(); i++) log.push(s.onPage({ i }, rnd() < 0.5 ? '<https://a/n>; rel="next"' : null));
    const b = okOf(makeBatch([1, 2, 3, 4]));
    for (const id of [3, 1, 9, 3, 4, 2]) log.push(b.onResponse(id, 'v' + id));
    log.push(b.result(), b.counters());
    const pc = okOf(makePace(50));
    let t = 0;
    for (let i = 0; i < 40; i++) { t += Math.floor(rnd() * 80); log.push(pc.ask(t, 1 + Math.floor(rnd() * 3))); if (rnd() < 0.2) pc.retryAfter(t, Math.floor(rnd() * 300)); }
    return createHash('sha256').update(JSON.stringify(log)).digest('hex');
  };
  assert.equal(run(), run());
});

test('totalité — entrées hostiles partout : 0 throw', () => {
  const hostile = [null, undefined, 42, 'x', [], {}, { tag: 'link' }, { tag: 'app' }, Object.create(null), () => 0];
  assert.doesNotThrow(() => {
    for (const h of hostile) {
      makePaginate(h, h); makeBatch(h); makePace(h); validatePageSchema(h); parseLinkHeader(h);
      const s = makePaginate(() => ({ tag: 'Done' }), 5);
      if ('ok' in s) s.ok.onPage(h, h === undefined ? null : typeof h === 'string' ? h : null);
      const b = makeBatch([1]);
      if ('ok' in b) { b.ok.onResponse(h, h); b.ok.result(); }
      const p = makePace(10);
      if ('ok' in p) { p.ok.ask(h, h); p.ok.retryAfter(h, h); }
    }
  });
});
