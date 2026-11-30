// src/flux/net/framing.test.mjs — N2 : cadrage Whole/Lines/WsFrames + vues générationnées.
//
// La propriété REINE (déterminisme de découpe, §4.2/§4.3) : la suite de trames émise est
// IDENTIQUE quel que soit le découpage en chunks — testée par MATRICE EXHAUSTIVE de points
// de coupe (toutes les coupes 2-way, échantillon 3-way) sur un corpus qui croise les formes
// de lignes (vide, 1 octet, CRLF, exactement-cap, cap+1, UTF-8 multi-octets, queue non
// terminée). Les vues mourant à chaque push, on PROMEUT à l'émission pour comparer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFramer, HARD_FRAME_CAP } from './framing.ts';
import { promote, viewUtf8, isFresh, viewEqAscii, subView, emitView, scalarBoundary, stripLeadingBom } from './bytes.ts';

const enc = new TextEncoder();
const bytes = (s) => enc.encode(s);

/** Pousse les chunks, matérialise chaque événement (promotion immédiate) — la forme
 * comparable inter-découpages. `end` : appelle flush(). */
function run(kind, cap, chunks, end = true) {
  const f = makeFramer(kind, cap);
  const out = [];
  for (const c of chunks) {
    for (const ev of f.push(c)) {
      out.push(ev.t === 'frame' ? { t: 'frame', body: Buffer.from(promote(ev.view)).toString('latin1') } : { t: 'err', dropped: ev.dropped });
    }
  }
  if (end) for (const ev of f.flush()) {
    out.push(ev.t === 'frame' ? { t: 'frame', body: Buffer.from(promote(ev.view)).toString('latin1') } : { t: 'err', dropped: ev.dropped });
  }
  return out;
}

// ── Lines : nominal + edge ──────────────────────────────────────────────────
test('Lines — nominal NDJSON : lignes zéro-copie, CRLF trimé, vide émise, queue au flush', () => {
  const out = run('Lines', 64, [bytes('a\nbb\r\n\ncc')]);
  assert.deepEqual(out, [
    { t: 'frame', body: 'a' },
    { t: 'frame', body: 'bb' }, // \r terminal retiré
    { t: 'frame', body: '' }, // ligne vide SIGNIFIANTE (délimiteur SSE) — jamais avalée
    { t: 'frame', body: 'cc' }, // queue non terminée, émise au flush
  ]);
});

test('Lines — \\r seul en fin de ligne = ligne vide après trim ; \\r INTERNE préservé', () => {
  const out = run('Lines', 64, [bytes('\r\na\rb\n')]);
  assert.deepEqual(out, [{ t: 'frame', body: '' }, { t: 'frame', body: 'a\rb' }]);
});

test('Lines — caps : exactement-cap passe, cap+1 erre (in-chunk ET à-cheval), resync', () => {
  const okLine = 'x'.repeat(8), bigLine = 'y'.repeat(9); // cap = 8
  // in-chunk : la ligne oversized entière dans un chunk (le trou attrapé en design N2)
  let out = run('Lines', 8, [bytes(`${okLine}\n${bigLine}\nz\n`)]);
  assert.deepEqual(out, [
    { t: 'frame', body: okLine },
    { t: 'err', dropped: 9 },
    { t: 'frame', body: 'z' }, // resync à la frontière — le flux continue (erreur par-trame)
  ]);
  // à-cheval : mêmes octets, coupés en plein milieu de la ligne fautive
  out = run('Lines', 8, [bytes(`${okLine}\n${'y'.repeat(4)}`), bytes(`${'y'.repeat(5)}\nz\n`)]);
  assert.deepEqual(out, [{ t: 'frame', body: okLine }, { t: 'err', dropped: 9 }, { t: 'frame', body: 'z' }]);
});

test('Lines — oversize sur 3 chunks : UNE erreur, compte exact, carry jamais > cap', () => {
  const out = run('Lines', 4, [bytes('abcd'), bytes('efgh'), bytes('ij\nok\n')]);
  assert.deepEqual(out, [{ t: 'err', dropped: 10 }, { t: 'frame', body: 'ok' }]);
});

test('Lines — drop-mode à cheval sur flush : erreur comptée, pas de trame fantôme', () => {
  const out = run('Lines', 4, [bytes('abcdefgh')]); // jamais de \n
  assert.deepEqual(out, [{ t: 'err', dropped: 8 }]);
});

test('Lines — chunks vides, chunk=\\n seul, flush idempotent, push-après-flush inerte', () => {
  const f = makeFramer('Lines', 8);
  assert.deepEqual(f.push(new Uint8Array(0)), []);
  const evs = f.push(bytes('\n'));
  assert.equal(evs.length, 1);
  assert.equal(viewUtf8(evs[0].view), '');
  assert.deepEqual(f.flush(), []);
  assert.deepEqual(f.flush(), []); // idempotent
  assert.deepEqual(f.push(bytes('late\n')), []); // terminal
});

// ── la MATRICE reine : déterminisme de découpe ──────────────────────────────
test('Lines — matrice exhaustive des points de coupe (2-way + 3-way) : émission identique', () => {
  const cap = 6;
  // corpus : vide · 1-octet · CRLF · exactement-cap · cap+1 (oversize) · UTF-8 3-octets · queue
  const corpus = bytes('\na\nbb\r\nxxxxxx\nyyyyyyy\n€uro\ntail');
  const ref = run('Lines', cap, [corpus]);
  for (let i = 0; i <= corpus.length; i++) {
    const two = run('Lines', cap, [corpus.subarray(0, i), corpus.subarray(i)]);
    assert.deepEqual(two, ref, `coupe 2-way @${i}`);
  }
  for (let i = 0; i <= corpus.length; i += 3) {
    for (let j = i; j <= corpus.length; j += 4) {
      const three = run('Lines', cap, [corpus.subarray(0, i), corpus.subarray(i, j), corpus.subarray(j)]);
      assert.deepEqual(three, ref, `coupe 3-way @${i},${j}`);
    }
  }
});

// ── générations : les vues meurent au push suivant (arène par-tick, §4.2) ───
test('générations — vue du tick k illisible au tick k+1 ; promotion = copie possédée', () => {
  const f = makeFramer('Lines', 32);
  const chunk = bytes('live\n');
  const [ev] = f.push(chunk);
  assert.ok(isFresh(ev.view));
  assert.equal(viewUtf8(ev.view), 'live');
  // zéro-copie prouvée : muter le chunk SE VOIT à travers la vue (avant le tick suivant)
  chunk[0] = 0x4c; // 'L'
  assert.equal(viewUtf8(ev.view), 'Live');
  const owned = promote(ev.view); // photographie 'Live'
  chunk[1] = 0x49; // 'I' — après promotion : la copie ne bouge plus, la vue si
  assert.deepEqual(Array.from(owned), Array.from(bytes('Live')));
  assert.equal(viewUtf8(ev.view), 'LIve'); // la vue, elle, suit le tampon (zéro-copie)
  f.push(bytes('next\n')); // tick suivant — l'arène est « réinitialisée »
  assert.equal(isFresh(ev.view), false);
  assert.equal(viewUtf8(ev.view), null); // lecture périmée → null, JAMAIS des octets recyclés
  assert.equal(promote(ev.view), null);
});

test('générations — trame à-cheval (carry) : périmée dès le push suivant (le carry est réécrit)', () => {
  const f = makeFramer('Lines', 16);
  f.push(bytes('ab'));
  const [ev] = f.push(bytes('cd\n'));
  assert.equal(viewUtf8(ev.view), 'abcd');
  f.push(bytes('efgh\n'));
  assert.equal(viewUtf8(ev.view), null); // le carry a pu être réécrit — la géné le rend SÛRE
});

// ── Whole ───────────────────────────────────────────────────────────────────
test('Whole — multi-chunk : concat exacte au flush ; corps vide = trame vide (204)', () => {
  assert.deepEqual(run('Whole', 32, [bytes('ab'), bytes(''), bytes('cdef')]),
    [{ t: 'frame', body: 'abcdef' }]);
  assert.deepEqual(run('Whole', 32, []), [{ t: 'frame', body: '' }]);
});

test('Whole — fast-path un-chunk : vue zéro-copie dans le chunk', () => {
  const f = makeFramer('Whole', 32);
  const chunk = bytes('body');
  f.push(chunk);
  const [ev] = f.flush();
  chunk[0] = 0x42; // 'B' — la vue voit la mutation ⇒ pas de copie
  assert.equal(viewUtf8(ev.view), 'Body');
});

test('Whole — overflow : UNE erreur au dépassement, flush muet, cap exact passe', () => {
  assert.deepEqual(run('Whole', 4, [bytes('abcd')]), [{ t: 'frame', body: 'abcd' }]);
  assert.deepEqual(run('Whole', 4, [bytes('abc'), bytes('de'), bytes('f')]),
    [{ t: 'err', dropped: 5 }]); // dropped = octets reçus AU MOMENT du dépassement ; le driver avorte sur err (contrat N15)
});

// ── WsFrames ────────────────────────────────────────────────────────────────
test('WsFrames — un push = une trame ; vide légale ; oversize erre ; flush inerte', () => {
  assert.deepEqual(run('WsFrames', 4, [bytes('abcd'), bytes(''), bytes('abcde'), bytes('ok')]),
    [{ t: 'frame', body: 'abcd' }, { t: 'frame', body: '' }, { t: 'err', dropped: 5 }, { t: 'frame', body: 'ok' }]);
});

// ── caps dégénérés ──────────────────────────────────────────────────────────
test('caps — clamp : cap<1 → 1 ; cap>HARD → HARD ; NaN/∞ → 1 (total, jamais de throw)', () => {
  assert.deepEqual(run('Lines', 0, [bytes('a\nbb\n')]),
    [{ t: 'frame', body: 'a' }, { t: 'err', dropped: 2 }]);
  assert.deepEqual(run('WsFrames', NaN, [bytes('ab')]), [{ t: 'err', dropped: 2 }]);
  assert.deepEqual(run('WsFrames', Infinity, [bytes('ab')]), [{ t: 'frame', body: 'ab' }]);
  assert.ok(HARD_FRAME_CAP >= 1 << 20);
});

// ── bytes.ts : scalarBoundary + viewUtf8 (matrice A12) ──────────────────────
test('scalarBoundary — matrice 1/2/3/4 octets : la coupe recule au scalaire entier', () => {
  // "aé€𝄞" = 1 + 2 + 3 + 4 = 10 octets ; frontières légales : 0,1,3,6,10
  const s = bytes('aé€𝄞');
  assert.equal(s.length, 10);
  const legal = [0, 1, 1, 3, 3, 3, 6, 6, 6, 6, 10];
  for (let cap = 0; cap <= 10; cap++) {
    assert.equal(scalarBoundary(s, 0, cap), legal[cap], `cap=${cap}`);
  }
  // et le décode tronqué ne casse JAMAIS (aucun scalaire coupé)
  const src = { gen: 0 };
  const v = emitView(src, s, 0, s.length);
  for (let cap = 0; cap <= 10; cap++) {
    const out = viewUtf8(v, cap);
    assert.notEqual(out, null, `cap=${cap}`);
    assert.ok('aé€𝄞'.startsWith(out), `cap=${cap} → ${out}`);
  }
});

test('viewUtf8 — invalides → null : 0xFF, overlong C0 80, surrogate CESU ED A0 80 ; BOM passe', () => {
  const src = { gen: 0 };
  const mk = (arr) => emitView(src, Uint8Array.from(arr), 0, arr.length);
  assert.equal(viewUtf8(mk([0x61, 0xff, 0x62])), null);
  assert.equal(viewUtf8(mk([0xc0, 0x80])), null); // overlong NUL
  assert.equal(viewUtf8(mk([0xed, 0xa0, 0x80])), null); // moitié de surrogate
  // r1-F2 : le décodeur générique est FIDÈLE — U+FEFF PRÉSERVÉ partout (clé/feuille) ;
  // la tolérance BOM est l'acte DOCUMENT stripLeadingBom (codecs, tête de trame).
  assert.equal(viewUtf8(mk([0xef, 0xbb, 0xbf, 0x61])), '\ufeffa');
  assert.equal(viewUtf8(mk([0x61, 0xef, 0xbb, 0xbf, 0x62])), 'a\ufeffb');
  const bomKey = mk([0xef, 0xbb, 0xbf, 0x70]); // "<BOM>p" — viewUtf8 et viewEqAscii CONVERGENT désormais
  assert.notEqual(viewUtf8(bomKey), 'p');
  assert.equal(viewEqAscii(bomKey, 'p'), false);
  assert.equal(viewUtf8(stripLeadingBom(bomKey)), 'p'); // l'acte document, explicite
  assert.equal(viewUtf8(stripLeadingBom(mk([0x61, 0xef, 0xbb, 0xbf]))), 'a\ufeff'); // pas de strip interne
  assert.equal(viewUtf8(stripLeadingBom(mk([0xef, 0xbb]))), null); // préfixe BOM incomplet : NON strippé (2 octets, séquence invalide ⇒ null)
  assert.equal(viewUtf8(mk([])), '');
});

test('viewUtf8 cappé sur vue INVALIDE : null quel que soit le cap (r3-F2 — la tranche n\'est jamais vidée)', () => {
  const src = { gen: 0 };
  const inv = emitView(src, Uint8Array.from([0x80, 0x80, 0x80, 0x80]), 0, 4); // continuations orphelines
  assert.equal(viewUtf8(inv), null);
  for (const cap of [1, 2, 3, 4]) assert.equal(viewUtf8(inv, cap), null, `cap=${cap}`);
  assert.equal(viewUtf8(inv, 0), ''); // cap=0 = demande EXPLICITE de préfixe vide (documenté)
});

test('viewEqAscii / subView — matrice bords', () => {
  const src = { gen: 0 };
  const v = emitView(src, bytes('"price"'), 1, 5); // la vue "price" DANS les quotes
  assert.equal(viewEqAscii(v, 'price'), true);
  assert.equal(viewEqAscii(v, 'pricf'), false);
  assert.equal(viewEqAscii(v, 'pric'), false); // longueur ≠
  const sv = subView(v, 1, 3);
  assert.equal(viewUtf8(sv), 'ric');
  assert.equal(viewUtf8(subView(v, -2, 99)), 'price'); // clamp des deux bords
  assert.equal(viewUtf8(subView(v, 5, 1)), '');
  assert.equal(viewUtf8(subView(v, 2, -1)), '');
});

// ── r1 : les trois cas nommés manquants ─────────────────────────────────────
test('stripLeadingBom sur vue périmée : INCHANGÉE (r2-F1) — oracle DISCRIMINANT (r3-F1)', () => {
  const f = makeFramer('Lines', 16);
  f.push(bytes('ab'));
  const [ev] = f.push(bytes('c\n')); // à-cheval → la vue vit dans le carry (off 0, len 3)
  assert.equal(viewUtf8(ev.view), 'abc');
  // tick suivant : QUEUE sans \n, VRAIS octets BOM (Uint8Array.from — r3-F1 : bytes('\xef')
  // encoderait U+00EF en C3 AF !) ⇒ le carry est RÉÉCRIT : EF BB BF 7A sous la vue périmée.
  f.push(Uint8Array.from([0xef, 0xbb, 0xbf, 0x7a]));
  assert.deepEqual(Array.from(ev.view.buf.subarray(0, 4)), [0xef, 0xbb, 0xbf, 0x7a]); // réécriture PROUVÉE
  const stale = stripLeadingBom(ev.view);
  // sans la garde isFresh, les octets recyclés EF BB BF déclencheraient le strip (len 3→0) :
  // c'est LE mutant que cet oracle tue (vérifié par mutation en r3).
  assert.equal(stale.len, ev.view.len);
  assert.equal(stale.off, ev.view.off);
  assert.equal(viewUtf8(stale), null); // et toujours illisible
});

test('subView préserve la PÉREMPTION (jamais une résurrection) — emitView est émetteur-seul', () => {
  const f = makeFramer('Lines', 16);
  f.push(bytes('ab'));
  const [ev] = f.push(bytes('cd\n')); // vue à-cheval, dans le carry
  const sv = subView(ev.view, 1, 2);
  assert.equal(viewUtf8(sv), 'bc');
  f.push(bytes('zz')); // tick suivant, queue SANS \n : réécrit le carry ('zz' sur 'abcd')
  assert.equal(isFresh(sv), false); // la sous-vue PORTE la génération d'origine
  assert.equal(viewUtf8(sv), null);
  assert.equal(viewUtf8(subView(ev.view, 0, 4)), null); // dériver d'une périmée reste périmé
  // le danger F3, PROUVÉ : emitView re-fabrique au gen COURANT (résurrection) — c'est
  // exactement pourquoi il est émetteur-seul ; le carry ayant été réécrit, la ressuscitée
  // lit des octets RECYCLÉS ('zzcd'), pas le message d'origine.
  const resurrected = emitView(ev.view.src, ev.view.buf, ev.view.off, ev.view.len);
  assert.equal(isFresh(resurrected), true); // ressuscitée…
  assert.equal(viewUtf8(resurrected), 'zzcd'); // …sur des octets mêlés frais/recyclés — le bug qu'interdit le contrat
});

test('Whole — matrice de coupes : trames et PRÉSENCE d\'erreur invariantes (le compte, non — borné inf. à la détection)', () => {
  const shape = (evs) => evs.map((e) => (e.t === 'frame' ? `f:${e.body}` : 'err'));
  // corps OK : toutes les coupes donnent LA même trame
  const okBody = bytes('abcdef');
  const refOk = run('Whole', 8, [okBody]);
  for (let i = 0; i <= okBody.length; i++) {
    assert.deepEqual(run('Whole', 8, [okBody.subarray(0, i), okBody.subarray(i)]), refOk, `ok @${i}`);
  }
  // corps overflow : structure invariante (une err, zéro trame), compte ≥ cap+1 et ≤ total
  const big = bytes('abcdefghij'); // cap 8, total 10
  const refBig = shape(run('Whole', 8, [big]));
  for (let i = 0; i <= big.length; i++) {
    const evs = run('Whole', 8, [big.subarray(0, i), big.subarray(i)]);
    assert.deepEqual(shape(evs), refBig, `overflow @${i}`);
    const err = evs.find((e) => e.t === 'err');
    assert.ok(err.dropped > 8 && err.dropped <= 10, `dropped ∈ (cap, total] @${i} : ${err.dropped}`);
  }
});

test('Lines — CRLF à la frontière du cap : le \\r compte dans le cap (uniforme, payload utile cap−1)', () => {
  // cap 4 : "abc\r\n" = raw 4 → passe (payload 'abc') ; "abcd\r\n" = raw 5 → erre, dropped 5
  assert.deepEqual(run('Lines', 4, [bytes('abc\r\nabcd\r\nok\n')]), [
    { t: 'frame', body: 'abc' },
    { t: 'err', dropped: 5 },
    { t: 'frame', body: 'ok' },
  ]);
  // et l'à-cheval donne le MÊME verdict (coupé entre \r et \n)
  assert.deepEqual(run('Lines', 4, [bytes('abc\r'), bytes('\nabcd\r'), bytes('\nok\n')]), [
    { t: 'frame', body: 'abc' },
    { t: 'err', dropped: 5 },
    { t: 'frame', body: 'ok' },
  ]);
});

// ── r4-F1 : la classe COMPLÈTE « invalide dans le préfixe ⇒ null dès qu'il y entre » ──
test('viewUtf8 cappé — l\'invalidité rend null dès qu\'elle ENTRE dans le préfixe ; avant, verdict-préfixe', () => {
  const src = { gen: 0 };
  const mk = (arr) => emitView(src, Uint8Array.from(arr), 0, arr.length);
  // [octets, nullFrom] — nullFrom = premier cap où l'octet JAMAIS-VALIDE est DANS le préfixe
  // (lead C0/C1/F5+ : dès cap=1 ; 2ᵉ octet hors plage : dès cap=2 ; décalé de 1 après 'a').
  // En-DEÇÀ : la queue est une troncature PLAUSIBLE → éjectée → verdict-préfixe légitime
  // (la même règle que 61 FF cap=1 → 'a' : l'invalidité HORS préfixe est invisible).
  const rows = [
    [[0xc0, 0x80], 1],             // overlong 2-octets (lead jamais-valide)
    [[0xc1, 0xbf], 1],
    [[0xff, 0x80], 1],
    [[0xf5, 0x80, 0x80, 0x80], 1], // hors Unicode
    [[0xed, 0xa0, 0x80], 2],       // moitié de surrogate (2ᵉ octet hors plage ED)
    [[0xe0, 0x80, 0x80], 2],       // overlong 3-octets (2ᵉ octet hors plage E0)
    [[0xf0, 0x80, 0x80], 2],       // overlong 4-octets (2ᵉ octet hors plage F0)
    [[0xf4, 0x90, 0x80], 2],       // > U+10FFFF (2ᵉ octet hors plage F4)
    [[0x61, 0xc0, 0x80], 2],       // précédé d'un scalaire valide
    [[0x61, 0xed, 0xa0, 0x80], 3],
    // r5-F1 : séquence AVORTÉE par un non-continuation (3ᵉ octet C0) — l'early-return sur
    // buf[end] rendait le verdict non-local (null à cap=2 sur l'octet d'index 2, hors préfixe)
    [[0xf0, 0x90, 0xc0, 0x80], 3],
  ];
  for (const [arr, nullFrom] of rows) {
    const v = mk(arr);
    const hex = arr.map((b) => b.toString(16)).join(' ');
    assert.equal(viewUtf8(v), null, `sans cap : ${hex}`);
    for (let cap = 1; cap <= arr.length; cap++) {
      const got = viewUtf8(v, cap);
      if (cap >= nullFrom) assert.equal(got, null, `cap=${cap} : ${hex}`);
      else {
        // l'invalidité n'est pas encore entrée : verdict-préfixe PROPRE (jamais null ici —
        // le contraire signifierait un verdict cap-dépendant DANS la zone valide)
        assert.equal(got, arr[0] === 0x61 ? 'a' : '', `cap=${cap} (préfixe) : ${hex}`);
      }
    }
  }
  // positifs : queue VRAIMENT tronquée-valide éjectée (préfixe propre rendu). Le cap doit
  // COUPER (cap < len) : à cap ≥ len rien n'est éjecté — une vue FINISSANT mi-scalaire est
  // simplement invalide (null), et c'est voulu (un flux qui s'arrête mi-scalaire est corrompu).
  assert.equal(viewUtf8(mk([0x61, 0xed, 0x9f, 0xbf]), 3), 'a'); // coupe DANS U+D7FF (ED 9F BF) → tail ED 9F éjectée
  assert.equal(viewUtf8(mk([0xed, 0x9f, 0xbf])), '\ud7ff'); // la même séquence, entière : valide
  assert.equal(viewUtf8(mk([0x61, 0xed, 0x9f]), 3), null); // cap==len : pas de coupe — fin mi-scalaire = invalide
  assert.equal(viewUtf8(mk([0x61, 0xf4, 0x8f, 0xbf, 0xbf]), 3), 'a'); // coupe dans U+10FFFF → F4 8F éjectée
  assert.equal(viewUtf8(mk([0x61, 0xf5, 0x8f, 0xbf, 0xbf]), 3), null); // la PAIRE discriminante : F5 jamais-lead → gardé → null
  assert.equal(viewUtf8(mk([0xe0, 0xa0, 0x80]), 1), ''); // E0 seul = début plausible → éjecté (U+0800 coupé)
  assert.equal(viewUtf8(mk([0xf0, 0x90, 0x80, 0x80]), 2), ''); // F0 90 = préfixe plausible → éjecté
  // et l'invalidité À/APRÈS le cap reste invisible (verdict-préfixe légitime, r4)
  assert.equal(viewUtf8(mk([0x61, 0xff]), 1), 'a');
  assert.equal(viewUtf8(mk([0xf0, 0x90, 0x80, 0x80, 0x80]), 4), '\u{10000}');
  // r5-F1 : LOCALITÉ du verdict — même préfixe demandé, octet d'après ≠ continuation :
  // la queue plausible s'éjecte PAREIL (le verdict ne lit jamais au-delà de la coupe)
  assert.equal(viewUtf8(mk([0x61, 0xe2, 0x82, 0x41]), 3), 'a'); // E2 82 plausible, suivi d'ASCII
  assert.equal(viewUtf8(mk([0x61, 0xe2, 0x82, 0xac]), 3), 'a'); // …ou d'une continuation : IDEM
  assert.equal(viewUtf8(mk([0x61, 0xed, 0x9f, 0x41]), 3), 'a'); // paire miroir du positif ED 9F BF
  // coupe réellement SUR frontière, suivie d'un non-continuation : rien d'éjecté (have≥need)
  assert.equal(viewUtf8(mk([0xe2, 0x82, 0xac, 0x61]), 3), '€');
});
