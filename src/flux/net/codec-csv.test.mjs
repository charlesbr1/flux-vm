// src/flux/net/codec-csv.test.mjs — N4 : les codecs Csv/Tsv (RFC 4180, §4.4).
//
// Axes : matrice de feuilles (kind × forme de cellule) ; liaison en-tête (wireKey, colonnes
// inconnues, dupliquées, absentes, required) vs positionnelle ; grammaire RFC 4180 (quoting,
// "" échappées, CRLF/LF/CR, lignes vides) ; CONTENU (cellule na + diag, la ligne survit) vs
// STRUCTUREL (quote non terminée, required → DecodeError) ; TRONCATURE de lignes au cardinal
// (§4.4 l.167 — l'ASYMÉTRIE voulue avec le vec Json qui rend na) ; caps A12 ; ENCODE
// symétrique (goldens byte-exacts, quoting minimal, na ↔ cellule vide, débord → encErr) ;
// DIFFÉRENTIEL numérique contre les MÊMES oracles que codec-json (Number / parseDec+rescale) ;
// totalité (fuzz — 0 throw) ; idempotence canonique decode∘encode∘decode.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitView, isFresh } from './bytes.ts';
import { decodeFrame, encodeFrame } from './codec.ts';
import { decodeCsv, encodeCsv } from './codec-csv.ts';
import { validateWireSchema, promoteValue } from './schema.ts';
import { record, vec, STRING, SIGNAL, DIR, NUM, TIME, namedKind, decimalLit, osc } from '../lang/kinds.ts';
import { parseDec, rescale } from '../lang/decimal.ts';

const enc = new TextEncoder();
const SRC = { gen: 0 };
const view = (s) => {
  const b = typeof s === 'string' ? enc.encode(s) : Uint8Array.from(s);
  return emitView(SRC, b, 0, b.length);
};
const DEC2 = namedKind('decimal', [2]);
const DEC8 = namedKind('decimal', [8]);
const dec = (lit) => parseDec(lit + 'd');

const ok = (r) => { assert.ok('ok' in r, `attendu ok, reçu err: ${JSON.stringify('err' in r ? r.err : null)}`); return r.ok; };
const er = (r) => { assert.ok('err' in r, `attendu err, reçu ok: ${JSON.stringify('ok' in r ? r.ok : null)}`); return r.err; };
const COMMA = 0x2c, TAB = 0x09;
const dc = (schema, wire) => decodeCsv(schema, view(wire), COMMA);
const POS = { fields: { '[]': { positional: true } } };

// wireString locale : une cellule string propre sort en VUE zéro-copie
const str = (v) => (typeof v === 'string' ? v : Buffer.from(v.buf.slice(v.off, v.off + v.len)).toString('utf8'));

// ── matrice de feuilles : kind × forme de cellule ───────────────────────────
test('feuilles — matrice kind × forme (nu, quoté, vide, vide-quotée, incompatible)', () => {
  const S1 = (kind) => ({ kind: vec(record([{ name: 'v', kind }]), 4), meta: POS });
  // num : nu et quoté (les prix voyagent quotés) ; STRICT (pas de trim)
  assert.equal(ok(dc(S1(NUM), '107.25\n')) [0].v, 107.25);
  assert.equal(ok(dc(S1(NUM), '"107.25"\n'))[0].v, 107.25);
  assert.equal(ok(dc(S1(NUM), '-3e2\n'))[0].v, -300);
  let r = dc(S1(NUM), ' 42\n'); // espace = contenu → token pourri (jamais de trim)
  assert.equal(ok(r)[0].v, null);
  assert.match(r.diags[0].reason, /nombre attendu/);
  // vide non quotée = absent → na SILENCIEUX ; vide quotée = délibérée → na + diag
  r = dc(S1(NUM), '\u{22}\u{22}\n'); // ""
  assert.equal(ok(r)[0].v, null);
  assert.equal(r.diags.length, 1);
  r = dc(S1(NUM), ',x\n'); // 1ʳᵉ cellule vide non-quotée (ligne à 2 cellules, extra sautée)
  assert.equal(ok(r)[0].v, null);
  // decimal : exactitude A11 (jamais f64) + half-even
  assert.deepEqual(ok(dc(S1(DEC2), '107.25\n'))[0].v, dec('107.25'));
  assert.deepEqual(ok(dc(S1(DEC2), '"1.005"\n'))[0].v, rescale(dec('1.005'), 2, null));
  assert.deepEqual(ok(dc(S1(DEC2), '-0.005\n'))[0].v, rescale(dec('-0.005'), 2, null)); // → 0n half-even
  // signal strict
  assert.equal(ok(dc(S1(SIGNAL), 'true\n'))[0].v, true);
  assert.equal(ok(dc(S1(SIGNAL), 'false\n'))[0].v, false);
  r = dc(S1(SIGNAL), '1\n');
  assert.equal(ok(r)[0].v, null);
  assert.match(r.diags[0].reason, /signal attendu/);
  // dir {-1,0,1}
  assert.equal(ok(dc(S1(DIR), '-1\n'))[0].v, -1);
  r = dc(S1(DIR), '2\n');
  assert.equal(ok(r)[0].v, null);
  assert.match(r.diags[0].reason, /dir hors domaine/);
  // osc : domaine du treillis opposé au fil (r4-F2)
  const O = osc(0, 100);
  assert.equal(ok(dc(S1(O), '55\n'))[0].v, 55);
  r = dc(S1(O), '101\n');
  assert.equal(ok(r)[0].v, null);
  assert.match(r.diags[0].reason, /osc hors domaine/);
  // time : époque ms ; time-string CÂBLÉE N6 (parseTimeText — ISO puis RFC-822)
  assert.equal(ok(dc(S1(TIME), '1499040000000\n'))[0].v, 1499040000000);
  r = dc(S1(TIME), '2017-07-03\n');
  assert.equal(ok(r)[0].v, 1499040000000); // le point pré-déclaré est câblé
  assert.equal(ok(dc(S1(TIME), '"Mon, 03 Jul 2017 00:00:00 GMT"\n'))[0].v, 1499040000000);
  r = dc(S1(TIME), 'pas-une-date\n');
  assert.equal(ok(r)[0].v, null);
  assert.match(r.diags[0].reason, /time-string invalide/);
  // string : '' pour les deux formes vides ; contenu texte
  assert.equal(ok(dc(S1(STRING), 'abc\n'))[0].v.len, 3); // vue zéro-copie
  assert.equal(str(ok(dc(S1(STRING), 'abc\n'))[0].v), 'abc');
  assert.equal(ok(dc(S1(STRING), '\u{22}\u{22}\n'))[0].v, '');
  assert.equal(ok(dc(S1(STRING), ',x\n'))[0].v, '');
});

// ── liaison par EN-TÊTE (mode défaut) ───────────────────────────────────────
const TRADE = record([
  { name: 'sym', kind: STRING },
  { name: 'px', kind: DEC2 },
  { name: 'qty', kind: NUM },
]);
const HS = (n = 8, meta) => ({ kind: vec(TRADE, n), meta });

test('en-tête — liaison nominale, colonnes inconnues sautées, ordre du fil libre', () => {
  const r = dc(HS(), 'qty,ignored,sym,px\r\n3,zzz,BTC,107.25\r\n2,yyy,ETH,54.10\r\n');
  const rows = ok(r);
  assert.equal(rows.length, 2);
  assert.equal(str(rows[0].sym), 'BTC');
  assert.deepEqual(rows[0].px, dec('107.25'));
  assert.equal(rows[0].qty, 3);
  assert.equal(str(rows[1].sym), 'ETH');
  assert.equal(r.diags.length, 0); // colonne inconnue = projection silencieuse (§4.1)
});

test('en-tête — wireKey (renommage §4.4), en-tête quoté, dupliqué dernier-gagne', () => {
  const meta = { fields: { '[]': { fields: { px: { wireKey: 'p' }, sym: { wireKey: 's' } } } } };
  const rows = ok(dc(HS(8, meta), '"s",p,qty\ns=BTC?,1.50,7\n'));
  assert.equal(str(rows[0].sym), 's=BTC?');
  assert.deepEqual(rows[0].px, dec('1.50'));
  // en-tête dupliqué : les deux colonnes lient le même champ, la cellule de DROITE gagne
  const rows2 = ok(dc(HS(), 'sym,px,qty,px\nBTC,1.00,3,2.00\n'));
  assert.deepEqual(rows2[0].px, dec('2.00'));
});

test('en-tête — colonne déclarée absente : na + UNE diag (pas par ligne) ; required absente : DecodeError', () => {
  const r = dc(HS(), 'sym,qty\nBTC,3\nETH,2\nXRP,1\n');
  const rows = ok(r);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].px, null);
  assert.equal(r.diags.filter((d) => /absente de l'en-tête/.test(d.reason)).length, 1);
  const reqMeta = { fields: { '[]': { fields: { px: { required: true } } } } };
  const e = er(dc(HS(8, reqMeta), 'sym,qty\nBTC,3\n'));
  assert.equal(e.field, '$.px');
  assert.match(e.reason, /required : colonne absente/);
});

test('en-tête — cellule d\'en-tête pourrie : colonne non liée + diag, la trame survit', () => {
  const r = dc(HS(), 'sym,"px\u{22}broken,qty\nBTC,1.50,3\n');
  // "px"broken → contenu après quote fermante → cellule d'en-tête pourrie → non liée
  const rows = ok(r);
  assert.equal(str(rows[0].sym), 'BTC');
  assert.equal(rows[0].px, null); // px jamais lié
  assert.ok(r.diags.some((d) => /en-tête : cellule .* pourrie/.test(d.reason)));
});

// ── liaison POSITIONNELLE ───────────────────────────────────────────────────
test('positionnel — liaison par position, surnuméraires sautées + diag, ligne courte → na', () => {
  const r = dc(HS(8, POS), 'BTC,107.25,3,EXTRA,MORE\nETH,54.10\n');
  const rows = ok(r);
  assert.equal(str(rows[0].sym), 'BTC');
  assert.equal(rows[0].qty, 3);
  assert.equal(r.diags.filter((d) => /surnuméraires/.test(d.reason)).length, 1);
  assert.equal(rows[1].qty, null); // ligne courte → na (§4.1)
});

test('positionnel — required : position absente / cellule na → DecodeError (§189)', () => {
  const meta = { fields: { '[]': { positional: true, fields: { qty: { required: true } } } } };
  let e = er(dc(HS(8, meta), 'BTC,1.50\n'));
  assert.equal(e.field, '$[0].qty');
  assert.match(e.reason, /required : position absente/);
  e = er(dc(HS(8, meta), 'BTC,1.50,abc\n'));
  assert.match(e.reason, /required : cellule na\/incompatible/);
});

// ── grammaire RFC 4180 ──────────────────────────────────────────────────────
test('quoting — délimiteur/CRLF/quotes DANS les cellules quotées, "" échappée', () => {
  const rows = ok(dc(HS(8, POS), '"a,b",1.50,3\r\n"li\r\nne","2.00",7\r\n"quo""te",3.00,9\r\n'));
  assert.equal(str(rows[0].sym), 'a,b');
  assert.equal(str(rows[1].sym), 'li\r\nne');
  assert.deepEqual(rows[1].px, dec('2.00')); // nombre quoté propre
  assert.equal(rows[2].sym, 'quo"te'); // "" → " (chemin build)
  assert.deepEqual(rows[2].px, dec('3.00'));
});

test('contenu pourri — quote nue / contenu après quote fermante : cellule na + diag, la LIGNE survit', () => {
  let r = dc(HS(8, POS), 'a"b,1.50,3\n');
  let rows = ok(r);
  assert.equal(rows[0].sym, null);
  assert.deepEqual(rows[0].px, dec('1.50')); // les cellules sœurs survivent
  assert.match(r.diags[0].reason, /quote nue en cellule non-quotée/);
  r = dc(HS(8, POS), '"ab"junk,1.50,3\n');
  rows = ok(r);
  assert.equal(rows[0].sym, null);
  assert.deepEqual(rows[0].px, dec('1.50')); // resync verbatim au délimiteur
  assert.match(r.diags[0].reason, /contenu après la quote fermante/);
  // resync : les quotes ont perdu leur sens — un délim dans la queue pourrie coupe LÀ
  r = dc(HS(8, POS), '"ab"j"u,nk",1.50,3\n');
  rows = ok(r);
  assert.equal(rows[0].sym, null); // cellule 0 : junk post-quote
  assert.equal(rows[0].px, null); // cellule 1 `nk"` : quote nue → pourrie aussi
  assert.equal(rows[0].qty, 1.5); // cellule 2 `1.50` : saine — la ligne survit
  assert.ok(r.diags.length >= 2);
});

test('STRUCTUREL — quote non terminée → DecodeError (miroir « string non terminée » Json)', () => {
  const e = er(dc(HS(8, POS), 'BTC,1.50,3\n"jamais fermée\nx,y,z\n'));
  assert.match(e.reason, /cellule quotée non terminée/);
});

test('terminateurs — CRLF/LF/CR mixtes, lignes vides sautées, queue CRLF sans ligne fantôme', () => {
  const rows = ok(dc(HS(8, POS), 'a,1.00,1\rb,2.00,2\nc,3.00,3\r\n\r\n\nd,4.00,4'));
  assert.equal(rows.length, 4);
  assert.equal(str(rows[0].sym), 'a');
  assert.equal(str(rows[3].sym), 'd'); // dernière ligne sans terminateur
});

test('trame vide / terminateurs seuls → na tolérant ; required racine → err', () => {
  assert.equal(ok(dc(HS(), '')), null);
  assert.equal(ok(dc(HS(), '\r\n\n')), null);
  const e = er(dc(HS(8, { required: true }), '')); // meta racine required
  assert.match(e.reason, /trame vide sur cible required/);
  // en-tête seul → table liée VIDE ([]), pas na
  assert.deepEqual(ok(dc(HS(), 'sym,px,qty\r\n')), []);
});

// ── Tsv ─────────────────────────────────────────────────────────────────────
test('Tsv — délimiteur tabulation, même quoting ; tab = CONTENU en Csv', () => {
  const rows = ok(decodeCsv({ kind: vec(TRADE, 8), meta: POS }, view('BTC\t107.25\t3\n"a\tb"\t1.00\t2\n'), TAB));
  assert.equal(str(rows[0].sym), 'BTC');
  assert.equal(str(rows[1].sym), 'a\tb'); // tab quoté = contenu en Tsv aussi
  // en Csv, le tab est du contenu LÉGAL non quoté (déviation documentée)
  const r2 = ok(dc(HS(8, POS), 'a\tb,1.50,3\n'));
  assert.equal(str(r2[0].sym), 'a\tb');
});

// ── caps : lignes (TRONCATURE §4.4) et strings (A12) ────────────────────────
test('débord de lignes = TRONCATURE + diag avec compte — l\'ASYMÉTRIE voulue vs vec Json (na)', () => {
  const r = dc({ kind: vec(TRADE, 2), meta: POS }, 'a,1.00,1\nb,2.00,2\nc,3.00,3\nd,4.00,4\n');
  const rows = ok(r); // les 2 premières lignes LIVRÉES (≠ Json : débord → na)
  assert.equal(rows.length, 2);
  assert.equal(str(rows[1].sym), 'b');
  assert.match(r.diags[0].reason, /troncature \(2 ligne\(s\) ignorée\(s\)\)/);
  // le compte respecte les CRLF quotés (une ligne multi-physique = UNE ligne logique)
  const r2 = dc({ kind: vec(TRADE, 1), meta: POS }, 'a,1.00,1\n"x\ny",2.00,2\n');
  assert.equal(ok(r2).length, 1);
  assert.match(r2.diags[0].reason, /1 ligne\(s\) ignorée/);
});

test('caps string — troncature à frontière de scalaire (A12) + diag ; UTF-8 invalide → na', () => {
  const meta = { fields: { '[]': { positional: true, fields: { sym: { stringCapBytes: 4 } } } } };
  let r = dc(HS(8, meta), 'abcdef,1.00,1\n');
  let rows = ok(r);
  assert.equal(str(rows[0].sym), 'abcd'); // ASCII : coupe nette
  assert.match(r.diags[0].reason, /tronquée au cap \(4\)/);
  r = dc(HS(8, meta), 'ab\u{e9}\u{e9},1.00,1\n'); // 'abéé' = 6 octets UTF-8 → cap 4 coupe é en deux → recul
  rows = ok(r);
  assert.equal(rows[0].sym, 'abé');
  const bad = ok(dc(HS(8, POS), [0x61, 0xff, 0x62, 0x2c, 0x31, 0x2c, 0x31, 0x0a])); // a<FF>b,1,1
  assert.equal(bad[0].sym, null); // octets UTF-8 invalides → na + diag
  // contrôle nu (hors tab) → na
  const ctl = dc(HS(8, POS), 'a\u{01}b,1.00,1\n');
  assert.equal(ok(ctl)[0].sym, null);
  assert.match(ctl.diags[0].reason, /contrôle nu/);
});

test('nombres — cellule quotée avec échappement/non-ASCII n\'est jamais un token', () => {
  const S1 = { kind: vec(record([{ name: 'v', kind: NUM }]), 2), meta: POS };
  const r = decodeCsv(S1, view('"1""2"\n'), COMMA); // contenu 1"2 — la quote n'est pas un chiffre
  assert.equal(ok(r)[0].v, null);
  assert.match(r.diags[0].reason, /nombre attendu/);
});

test('decimal — precision A11 gardée (miroir mkDecChecked) : débord → na + diag', () => {
  const S1 = { kind: vec(record([{ name: 'v', kind: decimalLit(2, 4) }]), 2), meta: POS };
  assert.deepEqual(ok(decodeCsv(S1, view('99.99\n'), COMMA))[0].v, { unscaled: 9999n, scale: 2, precision: 4 });
  const r = decodeCsv(S1, view('100.00\n'), COMMA);
  assert.equal(ok(r)[0].v, null);
  assert.match(r.diags[0].reason, /decimal-overflow/);
});

// ── decodeFrame : câblage catalogue + BOM document ──────────────────────────
test('decodeFrame Csv/Tsv — BOM strippé en tête de document ; porte kind (câblage) → err', () => {
  const rows = ok(decodeFrame('Csv', HS(8, POS), view('\u{feff}BTC,1.50,3\n')));
  assert.equal(str(rows[0].sym), 'BTC');
  const e = er(decodeFrame('Csv', { kind: STRING }, view('x\n')));
  assert.match(e.reason, /schéma Csv : cible vec\(record/);
  const e2 = er(decodeFrame('Tsv', { kind: vec(NUM, 3) }, view('1\n')));
  assert.match(e2.reason, /schéma Tsv/);
  // vue périmée = câblage → err (r5-F3)
  const src = { gen: 0 };
  const stale = emitView(src, enc.encode('a,1,2\n'), 0, 6);
  src.gen = 1;
  assert.match(er(decodeFrame('Csv', HS(8, POS), stale)).reason, /vue périmée/);
});

test('validateWireSchema — portes Csv/Tsv au hash : vec(record) exigé, colonnes FEUILLES', () => {
  assert.equal(validateWireSchema({ kind: vec(TRADE, 8) }, 'Csv').length, 0);
  assert.ok(validateWireSchema({ kind: STRING }, 'Csv').some((m) => /vec\(record/.test(m)));
  assert.ok(validateWireSchema({ kind: vec(NUM, 4) }, 'Tsv').some((m) => /vec\(record/.test(m)));
  const NESTED = record([{ name: 'a', kind: vec(NUM, 2) }]);
  assert.ok(validateWireSchema({ kind: vec(NESTED, 4) }, 'Csv').some((m) => /non-feuille .*CSV est PLAT/.test(m)));
});

// ── ENCODE symétrique ───────────────────────────────────────────────────────
test('encode — golden byte-exact : en-tête wireKeys, quoting minimal, na → vide, CRLF partout', () => {
  const meta = { fields: { '[]': { fields: { sym: { wireKey: 's,ym' } } } } };
  const rows = [
    { sym: 'a,b', px: dec('1.50'), qty: 3 },
    { sym: null, px: null, qty: null },
    { sym: 'quo"te', px: rescale(dec('2'), 2, null), qty: -0.5 },
  ];
  const r = encodeCsv(HS(8, meta), rows, COMMA);
  assert.ok('bytes' in r, JSON.stringify(r));
  assert.equal(Buffer.from(r.bytes).toString('utf8'),
    '"s,ym",px,qty\r\n"a,b",1.50,3\r\n,,\r\n"quo""te",2.00,-0.5\r\n');
  // déterminisme I7 : deux encodes → mêmes octets
  const r2 = encodeCsv(HS(8, meta), rows, COMMA);
  assert.deepEqual(r.bytes, r2.bytes);
  // positionnel : pas d'en-tête
  const p = encodeCsv(HS(8, POS), [{ sym: 'x', px: dec('9.99'), qty: 1 }], COMMA);
  assert.equal(Buffer.from(p.bytes).toString('utf8'), 'x,9.99,1\r\n');
});

test('encode — portes strictes : débord → encErr (jamais de troncature à l\'ENCODE), NaN, ligne na, kinds', () => {
  const S2 = { kind: vec(TRADE, 1), meta: POS };
  assert.match(encodeCsv(S2, [{ sym: 'a', px: null, qty: 1 }, { sym: 'b', px: null, qty: 2 }], COMMA).encErr, /vec de 2 > cardinal 1/);
  assert.match(encodeCsv(HS(8, POS), [{ sym: 'a', px: null, qty: NaN }], COMMA).encErr, /NaN|Inf/);
  assert.match(encodeCsv(HS(8, POS), [null], COMMA).encErr, /ligne na inexprimable/);
  assert.match(encodeCsv(HS(8, POS), [{ sym: 'a', px: 1.5, qty: 1 }], COMMA).encErr, /Dec attendu/);
  assert.match(encodeCsv(HS(8, POS), ['x'], COMMA).encErr, /record attendu/);
  assert.match(encodeCsv(HS(8, POS), { rows: [] }, COMMA).encErr, /vec attendu/);
  assert.match(encodeCsv({ kind: NUM }, [], COMMA).encErr, /vec\(record/);
  // vue périmée à l'encodage → encErr (r5-F3 symétrique)
  const src = { gen: 0 };
  const v = emitView(src, enc.encode('BTC'), 0, 3);
  src.gen = 1;
  assert.match(encodeCsv(HS(8, POS), [{ sym: v, px: null, qty: 1 }], COMMA).encErr, /vue périmée/);
});

test('r6-F1 — record de colonnes VIDE : refusé au hash + mort-sûr aux deux portes (classe zéro-octet)', () => {
  const S0 = { kind: vec(record([]), 3) };
  // hash : ≥ 1 colonne (une ligne 0-colonne = CRLF nu = ligne vide sautée au re-décodage)
  assert.ok(validateWireSchema(S0, 'Csv').some((m) => /≥ 1 colonne/.test(m)));
  assert.ok(validateWireSchema(S0, 'Tsv').some((m) => /≥ 1 colonne/.test(m)));
  // défense compile : les DEUX portes refusent (avant : encode "\r\n\r\n\r\n" → decode na SILENCIEUX)
  assert.match(er(decodeFrame('Csv', S0, view('\r\n'))).reason, /vec\(record/);
  assert.match(encodeFrame('Csv', S0, [{}, {}, {}]).encErr, /vec\(record/);
});

test('r6-F2 — U+FEFF en tête de cellule (0,0) positionnelle : quoting FORCÉ (stripLeadingBom ne mord plus)', () => {
  const S2 = { kind: vec(record([{ name: 's', kind: STRING }, { name: 'n', kind: NUM }]), 8), meta: POS };
  const rows = [{ s: '\u{feff}AAPL', n: 1 }, { s: '\u{feff}x', n: 2 }];
  const b = encodeCsv(S2, rows, COMMA);
  const txt = Buffer.from(b.bytes).toString('utf8');
  assert.equal(txt, '"\u{feff}AAPL",1\r\n\u{feff}x,2\r\n'); // (0,0) quotée ; interne inchangé
  // via la porte publique (stripLeadingBom actif) : le BOM de DONNÉE survit au round-trip
  const back = promoteValue(ok(decodeFrame('Csv', S2, view(txt)))).value;
  assert.equal(Buffer.from(back[0].s).toString('utf8'), '\u{feff}AAPL'); // AVANT : 'AAPL' (mangé)
  assert.equal(Buffer.from(back[1].s).toString('utf8'), '\u{feff}x');
});

test('r5-F1 — table positionnelle VIDE : aucune forme de fil → encErr ; le mode en-tête transporte []', () => {
  // positionnel [] : 0 octet re-décoderait na (et DecodeError sous required racine) → fail-loud
  assert.match(encodeCsv(HS(8, POS), [], COMMA).encErr, /table positionnelle vide inexprimable/);
  // en-tête [] : l'en-tête seul EST la forme de fil de la table vide — round-trip exact
  const b = encodeCsv(HS(8), [], COMMA);
  assert.equal(Buffer.from(b.bytes).toString('utf8'), 'sym,px,qty\r\n');
  assert.deepEqual(ok(decodeCsv(HS(8), view(Buffer.from(b.bytes).toString('utf8')), COMMA)), []);
  // …y compris sous required racine (le split-brain §189 que le positionnel aurait créé)
  const SR = { kind: vec(TRADE, 8), meta: { required: true } };
  const br = encodeCsv(SR, [], COMMA);
  assert.deepEqual(ok(decodeCsv(SR, view(Buffer.from(br.bytes).toString('utf8')), COMMA)), []);
});

test('r4-F1 — mono-colonne : la cellule unique vide/na s\'écrit `""` (jamais une ligne vide sautée)', () => {
  const S1S = { kind: vec(record([{ name: 'sym', kind: STRING }]), 8) };
  const rows = [{ sym: 'AAPL' }, { sym: '' }, { sym: 'MSFT' }];
  const b = encodeCsv(S1S, rows, COMMA);
  assert.equal(Buffer.from(b.bytes).toString('utf8'), 'sym\r\nAAPL\r\n""\r\nMSFT\r\n');
  const back = ok(decodeCsv(S1S, view(Buffer.from(b.bytes).toString('utf8')), COMMA));
  assert.equal(back.length, 3); // AVANT le fix : 2 (la ligne vide était SAUTÉE en silence)
  assert.equal(back[1].sym, '');
  // na numérique mono-colonne : `""` = l'unique forme de fil — re-décode na (+ diag documentée)
  const S1N = { kind: vec(record([{ name: 'v', kind: NUM }]), 8), meta: POS };
  const bn = encodeCsv(S1N, [{ v: null }, { v: 2 }], COMMA);
  assert.equal(Buffer.from(bn.bytes).toString('utf8'), '""\r\n2\r\n');
  const rn = decodeCsv(S1N, view(Buffer.from(bn.bytes).toString('utf8')), COMMA);
  assert.deepEqual(ok(rn), [{ v: null }, { v: 2 }]); // le COMPTE et les valeurs round-trippent
  // required mono-colonne na : la ligne SURVIT → la porte §189 tire (avant : avalée avec la ligne)
  const S1R = { kind: vec(record([{ name: 'v', kind: NUM }]), 8), meta: { fields: { '[]': { positional: true, fields: { v: { required: true } } } } } };
  const br = encodeCsv({ kind: S1R.kind, meta: POS }, [{ v: null }], COMMA);
  assert.match(er(decodeCsv(S1R, view(Buffer.from(br.bytes).toString('utf8')), COMMA)).reason, /required/);
  // en-tête mono-colonne à wireKey vide : `""` — la 1ʳᵉ ligne de données ne devient pas l'en-tête
  const S1W = { kind: vec(record([{ name: 'sym', kind: STRING }]), 8), meta: { fields: { '[]': { fields: { sym: { wireKey: '' } } } } } };
  const bw = encodeCsv(S1W, [{ sym: 'x' }], COMMA);
  assert.equal(Buffer.from(bw.bytes).toString('utf8'), '""\r\nx\r\n');
  assert.equal(str(ok(decodeCsv(S1W, view(Buffer.from(bw.bytes).toString('utf8')), COMMA))[0].sym), 'x');
});

test('encode∘decode — aller-retour sur valeurs représentables (string na → \'\' documenté)', () => {
  const wire = 'sym,px,qty\r\n"a,b",1.50,3\r\n,,\r\n';
  const v1 = promoteValue(ok(dc(HS(), wire))).value;
  const bytes = encodeCsv(HS(), v1, COMMA);
  assert.ok('bytes' in bytes);
  const v2 = promoteValue(ok(decodeCsv(HS(), view(Buffer.from(bytes.bytes).toString('utf8')), COMMA))).value;
  // ligne 2 : sym na → cellule vide → re-décode '' (l'asymétrie documentée du CSV)
  assert.deepEqual(v2[0], v1[0]);
  assert.deepEqual(v2[1], { ...v1[1], sym: '' });
});

// ── DIFFÉRENTIEL numérique : les MÊMES oracles que codec-json ───────────────
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function genToken(rng) {
  let s = rng() < 0.3 ? '-' : '';
  const ilen = 1 + Math.floor(rng() * (rng() < 0.8 ? 8 : 19));
  if (ilen === 1) s += String(Math.floor(rng() * 10));
  else {
    s += String(1 + Math.floor(rng() * 9));
    for (let i = 1; i < ilen; i++) s += String(Math.floor(rng() * 10));
  }
  if (rng() < 0.5) {
    const fl = 1 + Math.floor(rng() * 10);
    s += '.';
    for (let i = 0; i < fl; i++) s += String(Math.floor(rng() * 10));
  }
  if (rng() < 0.25) s += (rng() < 0.5 ? 'e' : 'E') + (rng() < 0.34 ? '+' : rng() < 0.5 ? '-' : '') + String(Math.floor(rng() * 40));
  return s;
}

test('différentiel — 20k tokens × 4 lanes ≡ Number / parseDec+rescale (Object.is, miroir codec-json-diff)', () => {
  const rng = mulberry32(0x4e34); // graine fixe
  const LANES = [
    { kind: NUM, oracle: (t) => { const n = Number(t); return Number.isFinite(n) ? n : null; } },
    { kind: DEC2, oracle: (t) => { const d = parseDec(t + 'd'); return d === null ? null : rescale(d, 2, null); } },
    { kind: DEC8, oracle: (t) => { const d = parseDec(t + 'd'); return d === null ? null : rescale(d, 8, null); } },
    { kind: decimalLit(2, 6), oracle: (t) => { const d = parseDec(t + 'd'); return d === null ? null : rescale(d, 2, 6); } },
  ].map((l) => ({ ...l, schema: { kind: vec(record([{ name: 'v', kind: l.kind }]), 1), meta: POS } }));
  for (let i = 0; i < 20000; i++) {
    const t = genToken(rng);
    for (const lane of LANES) {
      const got = ok(decodeCsv(lane.schema, view(t + '\n'), COMMA))[0].v;
      const want = lane.oracle(t);
      if (want === null) assert.equal(got, null, `token ${t} : attendu na`);
      else if (typeof want === 'number') assert.ok(Object.is(got, want), `token ${t} : ${got} ≠ ${want}`);
      else {
        assert.ok(got !== null && got.unscaled === want.unscaled && got.scale === want.scale,
          `token ${t} : ${got && got.unscaled} ≠ ${want.unscaled}`);
      }
    }
  }
});

// ── totalité (fuzz — 0 throw) + idempotence canonique ───────────────────────
test('fuzz totalité — 20k trames aléatoires (octets bruts + soupe CSV) : jamais un throw', () => {
  const rng = mulberry32(0xc5f);
  const SCHEMAS = [
    HS(4), HS(4, POS),
    { kind: vec(record([{ name: 'a', kind: NUM }, { name: 'b', kind: STRING }]), 2) },
    { kind: vec(record([{ name: 'a', kind: DEC2 }]), 3), meta: { fields: { '[]': { positional: true, fields: { a: { required: true } } } } } },
  ];
  const SOUP = ['"', ',', '\n', '\r', 'a', '0', '.', '-', 'é', '\t', '""', 'true', '', '1.5', 'sym'];
  for (let i = 0; i < 20000; i++) {
    const schema = SCHEMAS[Math.floor(rng() * SCHEMAS.length)];
    let frame;
    if (rng() < 0.4) {
      const len = Math.floor(rng() * 40);
      const b = new Uint8Array(len);
      for (let j = 0; j < len; j++) b[j] = Math.floor(rng() * 256);
      frame = view(b);
    } else {
      let s = '';
      const n = Math.floor(rng() * 24);
      for (let j = 0; j < n; j++) s += SOUP[Math.floor(rng() * SOUP.length)];
      frame = view(s);
    }
    const r = decodeCsv(schema, frame, rng() < 0.5 ? COMMA : TAB);
    assert.ok('ok' in r || 'err' in r);
  }
});

test('idempotence canonique — decode∘encode∘decode ≡ decode (500 tables aléatoires sans string)', () => {
  const rng = mulberry32(0x1d3);
  const K = record([{ name: 'p', kind: DEC2 }, { name: 'q', kind: NUM }, { name: 's', kind: SIGNAL }, { name: 'd', kind: DIR }]);
  const SCH = { kind: vec(K, 8), meta: POS };
  const SCHH = { kind: vec(K, 8) }; // mode en-tête
  for (let i = 0; i < 500; i++) {
    const rows = [];
    const nr = 1 + Math.floor(rng() * 5); // ≥ 1 : la table POS vide est REFUSÉE à l'encode (r5-F1, encErr épinglé plus haut)
    for (let r = 0; r < nr; r++) {
      rows.push({
        p: rng() < 0.2 ? null : { unscaled: BigInt(Math.floor(rng() * 20001) - 10000), scale: 2, precision: null },
        q: rng() < 0.2 ? null : Math.floor(rng() * 2000001 - 1000000) / 100 || 0,
        s: rng() < 0.2 ? null : rng() < 0.5,
        d: rng() < 0.2 ? null : [-1, 0, 1][Math.floor(rng() * 3)],
      });
    }
    for (const schema of [SCH, SCHH]) {
      const b1 = encodeCsv(schema, rows, COMMA);
      assert.ok('bytes' in b1, JSON.stringify(b1));
      const v1 = ok(decodeCsv(schema, view(Buffer.from(b1.bytes).toString('utf8')), COMMA));
      assert.deepEqual(v1, rows);
      const b2 = encodeCsv(schema, v1, COMMA);
      assert.deepEqual(b2.bytes, b1.bytes); // point fixe canonique
    }
  }
});

test('déterminisme — même trame décodée deux fois ≡ (structures profondes)', () => {
  const wire = 'sym,px,qty\r\n"a""b",1.50,3\r\né,2.25,-7\r\n';
  const a = promoteValue(ok(dc(HS(), wire))).value;
  const b = promoteValue(ok(dc(HS(), wire))).value;
  assert.deepEqual(a, b);
});
