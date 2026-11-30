// src/flux/net/codec-url.test.mjs — N4 : le codec Url (WHATWG-subset) + resolveUrl + encodeForm.
//
// Axes : matrice de composantes (scheme/host/port/path/query/fragment × formes) ;
// normalisation canonique (casse, port par défaut élidé, dot-segments, racine []) ;
// percent-décodage BORNÉ (%xx invalide, UTF-8 strict, caps A12, + = espace query-only) ;
// CONTENU (identité structurelle pourrie → URL na ; composante pourrie → composante na)
// vs STRUCTUREL (required → DecodeError, base de résolution invalide → err) ; PROJECTION
// (composantes non déclarées sautées structurellement — jamais jugées) ; résolution
// relative RFC 3986 §5.2 épinglée sur LES VECTEURS §5.4 (normaux + anormaux) ; DIFFÉRENTIEL
// contre new URL() (WHATWG) sur le corpus de recouvrement sûr — parse ET résolution ;
// encode canonique (goldens, aller-retours, inexprimables → encErr) ; encodeForm (WHATWG
// urlencoded) ; portes validateWireSchema (forme canonique, metas inertes r6-F-B) ;
// totalité (fuzz — 0 throw).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitView } from './bytes.ts';
import { decodeFrame, encodeFrame } from './codec.ts';
import { decodeUrl, encodeUrl, resolveUrl, encodeForm } from './codec-url.ts';
import { validateWireSchema } from './schema.ts';
import { record, vec, STRING, NUM, SIGNAL, namedKind } from '../lang/kinds.ts';
import { parseDec } from '../lang/decimal.ts';

const enc = new TextEncoder();
const SRC = { gen: 0 };
const view = (s) => {
  const b = typeof s === 'string' ? enc.encode(s) : Uint8Array.from(s);
  return emitView(SRC, b, 0, b.length);
};
const DEC2 = namedKind('decimal', [2]);
const dec = (lit) => parseDec(lit + 'd');

const KV = record([{ name: 'k', kind: STRING }, { name: 'v', kind: STRING }]);
const URLK = record([
  { name: 'scheme', kind: STRING }, { name: 'host', kind: STRING }, { name: 'port', kind: NUM },
  { name: 'path', kind: vec(STRING, 32) }, { name: 'query', kind: vec(KV, 32) }, { name: 'fragment', kind: STRING },
]);
const US = { kind: URLK };

const ok = (r) => { assert.ok('ok' in r, `attendu ok, reçu err: ${JSON.stringify('err' in r ? r.err : null)}`); return r.ok; };
const er = (r) => { assert.ok('err' in r, `attendu err, reçu ok: ${JSON.stringify('ok' in r ? r.ok : null)}`); return r.err; };
const du = (wire, schema = US) => decodeUrl(schema, view(wire));
const eu = (v, schema = US) => {
  const r = encodeUrl(schema, v);
  assert.ok('bytes' in r, `encErr: ${JSON.stringify('encErr' in r ? r.encErr : null)}`);
  return Buffer.from(r.bytes).toString('utf8');
};
const canon = (wire) => eu(ok(du(wire)));
const res = (base, ref, schema = US) => resolveUrl(schema, ok(du(base)), view(ref));
const rcanon = (base, ref) => eu(ok(res(base, ref)));

// ── décodage nominal + normalisation ────────────────────────────────────────
test('composantes — décodage nominal complet, données DÉCODÉES, casse normalisée', () => {
  const u = ok(du('HTTPS://Ex.COM:8443/a/b%20c/%C3%A9?k=v&flag&x=1%2B1+2#fr%2Fag'));
  assert.equal(u.scheme, 'https');
  assert.equal(u.host, 'ex.com');
  assert.equal(u.port, 8443);
  assert.deepEqual(u.path, ['a', 'b c', 'é']);
  assert.deepEqual(u.query, [{ k: 'k', v: 'v' }, { k: 'flag', v: '' }, { k: 'x', v: '1+1 2' }]);
  assert.equal(u.fragment, 'fr/ag');
});

test('normalisation — ports par défaut ÉLIDÉS (http/ws 80, https/wss 443, ftp 21), vide → na', () => {
  assert.equal(ok(du('http://h:80/')).port, null);
  assert.equal(ok(du('ws://h:80/')).port, null);
  assert.equal(ok(du('https://h:443/')).port, null);
  assert.equal(ok(du('wss://h:443/')).port, null);
  assert.equal(ok(du('ftp://h:21/')).port, null);
  assert.equal(ok(du('https://h:80/')).port, 80); // 80 n'est pas le défaut d'https
  assert.equal(ok(du('http://h:/x')).port, null); // port vide = na (WHATWG)
  assert.equal(ok(du('http://h:0000080/')).port, null); // zéros de tête légaux (WHATWG)
});

test('path — racine [], slash terminal, segments vides, dot-removal (%2e EST un point)', () => {
  assert.deepEqual(ok(du('http://h')).path, []);
  assert.deepEqual(ok(du('http://h/')).path, []);
  assert.deepEqual(ok(du('http://h/a/')).path, ['a', '']);
  assert.deepEqual(ok(du('http://h/a//b')).path, ['a', '', 'b']);
  assert.deepEqual(ok(du('http://h/a/./b/../c')).path, ['a', 'c']);
  assert.deepEqual(ok(du('http://h/a/%2e%2E/c')).path, ['c']); // %2e%2E = '..' décodé
  assert.deepEqual(ok(du('http://h/..')).path, []); // clamp à la racine
  assert.deepEqual(ok(du('http://h/a%2Fb')).path, ['a/b']); // %2F = slash de DONNÉE (un seul segment)
});

test('path — %xx invalide / UTF-8 invalide → ÉLÉMENT na + diag (le reste survit) ; cap S → path na', () => {
  let r = du('http://h/ok/%zz/fin');
  let u = ok(r);
  assert.deepEqual(u.path, ['ok', null, 'fin']);
  assert.match(r.diags[0].reason, /percent-encoding invalide/);
  r = du('http://h/a/%FF/b');
  assert.deepEqual(ok(r).path, ['a', null, 'b']);
  assert.match(r.diags[0].reason, /UTF-8 invalides/);
  const S2 = { kind: record([{ name: 'path', kind: vec(STRING, 2) }]) };
  r = du('http://h/a/b/c', S2);
  assert.equal(ok(r).path, null);
  assert.match(r.diags[0].reason, /déborde le cardinal 2/);
  // espace/contrôle NU dans un segment = pourri par-composante (l'auteur %-encode)
  r = du('http://h/a b');
  assert.deepEqual(ok(r).path, [null]);
  assert.match(r.diags[0].reason, /caractère nu interdit/);
});

test('r2-F1 — dots AVANT caps : une borne ne fabrique/détruit JAMAIS un dot-segment ; identités na, jamais tronquées', () => {
  const SP = (cap) => ({
    kind: record([{ name: 'path', kind: vec(STRING, 32) }]),
    meta: { fields: { path: { fields: { '[]': { stringCapBytes: cap } } } } },
  });
  // AVANT le fix : '..evil' cap=2 → tronqué '..' → dot-removal MANGEAIT 'keep' → ['ta']
  let r = du('http://h/keep/..evil/tail', SP(4));
  assert.deepEqual(ok(r).path, ['keep', null, 'tail']); // na EN PLACE — structure intacte
  assert.ok(r.diags.some((d) => /identité non tronquable/.test(d.reason)));
  // '.git' cap=6 : plus jamais tronqué '.', plus jamais supprimé — décodé PLEIN
  assert.deepEqual(ok(du('http://h/repo/.git/config', SP(6))).path, ['repo', '.git', 'config']);
  // un VRAI dot-segment est STRUCTUREL : immunisé du cap (%2e%2e décodé '..' AVANT l'épreuve)
  assert.deepEqual(ok(du('http://h/x/%2e%2e', SP(1))).path, []);
  // structure préservée même quand TOUT déborde (3 éléments, pas ['ta'])
  r = du('http://h/keep/..evil/tail', SP(2));
  assert.equal(ok(r).path.length, 3);
  assert.deepEqual(ok(r).path, [null, null, null]);
  // resolveUrl : même pipeline — un ref '..bar' sur-cap ne REMONTE jamais
  const out = ok(resolveUrl(SP(4), { scheme: 'http', host: 'h', path: ['base', 'dir'] }, view('..bar')));
  assert.deepEqual(out.path, ['base', null]);
});

test('r2-F2 — symétrie r5-F2 : l\'encode refuse (encErr) TOUT ce que le décode du même schéma na-ise', () => {
  const B = { scheme: 'http', host: 'h', port: null, path: [], query: null, fragment: null };
  // cardinal Q — des deux côtés
  const SQ = { kind: record([{ name: 'scheme', kind: STRING }, { name: 'host', kind: STRING }, { name: 'query', kind: vec(KV, 2) }]) };
  assert.match(encodeUrl(SQ, { scheme: 'http', host: 'h', query: [{ k: 'a', v: '1' }, { k: 'b', v: '2' }, { k: 'c', v: '3' }] }).encErr,
    /vec de 3 > cardinal 2/);
  assert.equal(ok(du('http://h?a=1&b=2&c=3', SQ)).query, null);
  // cap host — des deux côtés (« identité non tronquable »)
  const SH = { kind: URLK, meta: { fields: { host: { stringCapBytes: 3 } } } };
  assert.match(encodeUrl(SH, { ...B, host: 'example.com' }).encErr, /host : déborde le cap \(3\)/);
  assert.equal(ok(du('http://example.com/', SH)), null);
  // cap scheme — des deux côtés
  const SS = { kind: URLK, meta: { fields: { scheme: { stringCapBytes: 2 } } } };
  assert.match(encodeUrl(SS, { ...B, scheme: 'https' }).encErr, /scheme : déborde le cap \(2\)/);
  assert.equal(ok(du('https://h/', SS)), null);
  // cap k — décode : élément na (identité) ; encode : encErr
  const SK = { kind: URLK, meta: { fields: { query: { fields: { '[]': { fields: { k: { stringCapBytes: 2 } } } } } } } };
  const rk = du('http://h?abc=1&ok=2', SK);
  assert.deepEqual(ok(rk).query, [null, { k: 'ok', v: '2' }]);
  assert.ok(rk.diags.some((d) => /k déborde le cap \(2\)/.test(d.reason)));
  assert.match(encodeUrl(SK, { ...B, query: [{ k: 'abc', v: '1' }] }).encErr, /k : déborde le cap \(2\)/);
  // cap segment — encode : encErr (le décode na-ise, r2-F1 ci-dessus)
  const SP = { kind: URLK, meta: { fields: { path: { fields: { '[]': { stringCapBytes: 2 } } } } } };
  assert.match(encodeUrl(SP, { ...B, path: ['abcd'] }).encErr, /segment déborde le cap \(2\)/);
});

test('r3-F1 — les diags de path indexent la position DE FIL (pré-dot) — convention UNIQUE des deux sources', () => {
  // source splitSegs (%xx pourri) : '/a/./b/./%zz' = fil a(0) .(1) b(2) .(3) %zz(4)
  let r = du('http://h/a/./b/./%zz');
  assert.deepEqual(ok(r).path, ['a', 'b', null]); // valeur : indices livrés 0..2
  assert.equal(r.diags[0].path, '$.path[4]'); // diag : position de FIL du %zz
  // source finishPath (cap d'identité) : MÊME convention de fil — '/./abcdef' = .(0) abcdef(1)
  const SP = { kind: record([{ name: 'path', kind: vec(STRING, 32) }]), meta: { fields: { path: { fields: { '[]': { stringCapBytes: 3 } } } } } };
  r = du('http://h/./abcdef', SP);
  assert.deepEqual(ok(r).path, [null]);
  assert.equal(r.diags[0].path, '$.path[1]'); // fil — PAS l'index livré 0
});

test('r3-F2 — base de résolution : jamais ce que decodeUrl(même schéma) n\'aurait pu produire → err (câblage)', () => {
  const B = { scheme: 'http', host: 'h' };
  assert.match(er(resolveUrl(US, { ...B, path: ['a', '.', 'b'] }, view(''))).reason, /non canonique \(dot-segment\)/);
  assert.match(er(resolveUrl(US, { ...B, path: [''] }, view(''))).reason, /non canonique/);
  const SH = { kind: URLK, meta: { fields: { host: { stringCapBytes: 3 } } } };
  assert.match(er(resolveUrl(SH, { scheme: 'http', host: 'example.com' }, view(''))).reason, /host hors cap/);
  const SQ = { kind: record([{ name: 'scheme', kind: STRING }, { name: 'host', kind: STRING }, { name: 'query', kind: vec(KV, 2) }]) };
  assert.match(er(resolveUrl(SQ, { ...B, query: [{ k: 'a', v: '1' }, { k: 'b', v: '2' }, { k: 'c', v: '3' }] }, view(''))).reason, /query déborde le cardinal/);
  const SK = { kind: URLK, meta: { fields: { query: { fields: { '[]': { fields: { k: { stringCapBytes: 2 } } } } } } } };
  assert.match(er(resolveUrl(SK, { ...B, query: [{ k: 'abc', v: '1' }] }, view(''))).reason, /k hors cap/);
  assert.match(er(resolveUrl({ kind: record([{ name: 'path', kind: vec(STRING, 2) }]) },
    { scheme: 'http', host: 'h', path: ['a', 'b', 'c'] }, view(''))).reason, /path déborde le cardinal/);
  const SPC = { kind: record([{ name: 'path', kind: vec(STRING, 32) }]), meta: { fields: { path: { fields: { '[]': { stringCapBytes: 2 } } } } } };
  assert.match(er(resolveUrl(SPC, { scheme: 'http', host: 'h', path: ['abcd'] }, view(''))).reason, /hors cap du schéma/);
  // …mais la classe que decode PEUT produire reste copiable : une paire na de base passe
  const out = ok(resolveUrl(US, { ...B, query: [null, { k: 'a', v: '1' }] }, view('')));
  assert.deepEqual(out.query, [null, { k: 'a', v: '1' }]);
  // le passthrough ne livre plus QUE du schéma-conforme : l'encode ne refuse plus (r5-F2 clos)
  const legit = ok(resolveUrl(US, { scheme: 'http', host: 'h', path: ['a', 'b'], query: [{ k: 'x', v: '1' }] }, view('#f')));
  assert.equal(eu(legit), 'http://h/a/b?x=1#f');
});

test('r2-F3 — backslash nu : séparateur WHATWG en PATH → segment na (jamais une traversée) ; donnée en query/fragment', () => {
  let r = du('http://h/a\\b');
  assert.deepEqual(ok(r).path, [null]);
  assert.ok(r.diags.some((d) => /backslash nu/.test(d.reason)));
  // '..\..\s' : WHATWG remonterait — ici le segment est na, AUCUNE remontée
  assert.deepEqual(ok(du('http://h/x/..\\..\\s')).path, ['x', null]);
  const out = ok(resolveUrl(US, { scheme: 'http', host: 'h', path: ['base', 'dir'] }, view('..\\..\\s')));
  assert.deepEqual(out.path, ['base', null]);
  // en query/fragment : donnée verbatim (WHATWG n'y sépare pas) — ré-encodée %5C
  const u = ok(du('http://h?a=b\\c#d\\e'));
  assert.deepEqual(u.query, [{ k: 'a', v: 'b\\c' }]);
  assert.equal(u.fragment, 'd\\e');
  assert.equal(eu(u), 'http://h/?a=b%5Cc#d%5Ce');
});

test('query — absent na, `?` seul [], +/= formes, paires vides sautées, k identité / v donnée', () => {
  assert.equal(ok(du('http://h/p')).query, null);
  assert.deepEqual(ok(du('http://h/p?')).query, []);
  assert.deepEqual(ok(du('http://h?a+b=c%20d')).query, [{ k: 'a b', v: 'c d' }]);
  assert.deepEqual(ok(du('http://h?=v')).query, [{ k: '', v: 'v' }]);
  assert.deepEqual(ok(du('http://h?k=')).query, [{ k: 'k', v: '' }]);
  assert.deepEqual(ok(du('http://h?a=1&&b=2&')).query, [{ k: 'a', v: '1' }, { k: 'b', v: '2' }]);
  assert.deepEqual(ok(du('http://h?a=1&a=2')).query, [{ k: 'a', v: '1' }, { k: 'a', v: '2' }]); // liste, jamais une map
  assert.deepEqual(ok(du('http://h?k=a=b')).query, [{ k: 'k', v: 'a=b' }]); // split au PREMIER '='
  // r1-F1 : la paire {k:'',v:''} a une forme de fil (`=`) — elle ROUND-TRIPPE, jamais perdue
  assert.deepEqual(ok(du('http://h?a=1&=&b=2')).query, [{ k: 'a', v: '1' }, { k: '', v: '' }, { k: 'b', v: '2' }]);
  assert.equal(canon('http://h?a=1&=&b=2'), 'http://h/?a=1&=&b=2');
  assert.equal(canon('http://h?='), new URL('http://h?=').href); // parité WHATWG restaurée
  let r = du('http://h?%zz=1&ok=2');
  assert.deepEqual(ok(r).query, [null, { k: 'ok', v: '2' }]); // k pourri = l'IDENTITÉ → élément na
  r = du('http://h?k=%zz&ok=2');
  assert.deepEqual(ok(r).query, [{ k: 'k', v: null }, { k: 'ok', v: '2' }]); // v pourri → v na, élément survit
  const S2 = { kind: record([{ name: 'query', kind: vec(KV, 2) }]) };
  r = du('http://h?a=1&b=2&c=3', S2);
  assert.equal(ok(r).query, null); // débord Q → na (doctrine vec Json, ≠ troncature Csv)
  assert.match(r.diags[0].reason, /déborde le cardinal 2/);
});

test('fragment — absent na, `#` seul \'\', décodé, + LITTÉRAL (espace = query seule)', () => {
  assert.equal(ok(du('http://h/p')).fragment, null);
  assert.equal(ok(du('http://h/p#')).fragment, '');
  assert.equal(ok(du('http://h/p#a%20b')).fragment, 'a b');
  assert.equal(ok(du('http://h/p#a+b')).fragment, 'a+b');
  const r = du('http://h/p#%zz');
  assert.equal(ok(r).fragment, null);
  assert.match(r.diags[0].reason, /percent-encoding invalide/);
});

test('identité structurelle pourrie → URL ENTIÈRE na + diag (la trame survit)', () => {
  for (const [wire, why] of [
    ['noscheme', /scheme absent/],
    ['1http://h/', /scheme absent/],
    ['http:', /non hiérarchique/],
    ['http:/x', /non hiérarchique/],
    ['http:x', /non hiérarchique/],
    ['mailto:a.b', /non hiérarchique/],
    ['http://u:p@h/', /userinfo non supporté/],
    ['http://u@h/', /userinfo non supporté/],
    ['http:///', /host vide/],
    ['http://:8080/', /host vide/],
    ['http://h\u{e9}x/', /IDNA hors subset/],
    ['http://h%41/', /percent-encoding dans le host/],
    ['http://h^x/', /caractère interdit/],
    ['http://h:8a/', /port invalide/],
    ['http://h:99999/', /port hors domaine/],
    ['http://[::1/', /IPv6 non terminé/],
    ['http://[]/', /IPv6 vide/],
    ['http://[zz]/', /hors classe/],
    ['http://[::1]x/', /octets après/],
  ]) {
    const r = du(wire);
    assert.equal(ok(r), null, wire);
    assert.ok(r.diags.some((d) => why.test(d.reason)), `${wire} : ${JSON.stringify(r.diags)}`);
  }
});

test('IPv6 — accepté verbatim (classe hex/:/.), hex minusculé, port derrière ]', () => {
  const u = ok(du('http://[2001:DB8::1]:8080/x'));
  assert.equal(u.host, '[2001:db8::1]');
  assert.equal(u.port, 8080);
  assert.equal(ok(du('http://[::1]:80/')).port, null); // défaut élidé aussi
  assert.equal(ok(du('http://[::ffff:127.0.0.1]/')).host, '[::ffff:127.0.0.1]');
});

test('trim WHATWG des deux bouts + BOM document (decodeFrame) ; trame vide → na/required', () => {
  assert.equal(ok(du(' \t\r\n http://h/a \n ')).host, 'h');
  assert.equal(ok(decodeFrame('Url', US, view('\u{feff}http://h/'))).host, 'h');
  assert.equal(ok(du('   ')), null);
  const e = er(du('', { kind: URLK, meta: { required: true } }));
  assert.match(e.reason, /trame vide sur cible required/);
  // vue périmée = câblage → err
  const src = { gen: 0 };
  const stale = emitView(src, enc.encode('http://h/'), 0, 9);
  src.gen = 1;
  assert.match(er(decodeFrame('Url', US, stale)).reason, /vue périmée/);
});

test('required — composante na → DecodeError (§189) ; port ÉLIDÉ est na (documenté)', () => {
  const S2 = { kind: URLK, meta: { fields: { fragment: { required: true } } } };
  const e = er(du('http://h/p', S2));
  assert.equal(e.field, '$.fragment');
  const S3 = { kind: URLK, meta: { fields: { port: { required: true } } } };
  assert.equal(er(du('http://h:80/', S3)).field, '$.port'); // élidé ⇒ na ⇒ required casse
  assert.equal(ok(du('http://h:81/', S3)).port, 81);
  const S4 = { kind: URLK, meta: { required: true } };
  const e2 = er(du('http://u@h/', S4)); // URL pourrie + required racine
  assert.match(e2.reason, /required : valeur racine na/);
});

test('PROJECTION — composantes non déclarées sautées STRUCTURELLEMENT (jamais jugées)', () => {
  const S2 = { kind: record([{ name: 'host', kind: STRING }]) };
  const r = du('https://Ex.com:9999/%zz/%FF?%zz=%zz#%zz', S2);
  assert.deepEqual(ok(r), { host: 'ex.com' });
  assert.equal(r.diags.length, 0); // le pourri des composantes NON demandées n'existe pas
  // …mais l'identité structurelle reste TOUJOURS validée
  assert.equal(ok(du('http://u@h/x', S2)), null);
});

test('validateWireSchema — forme canonique Url : sous-ensemble légal, hors-canon/metas inertes refusés', () => {
  assert.equal(validateWireSchema(US, 'Url').length, 0);
  assert.equal(validateWireSchema({ kind: record([{ name: 'host', kind: STRING }]) }, 'Url').length, 0);
  assert.ok(validateWireSchema({ kind: STRING }, 'Url').some((m) => /cible record/.test(m)));
  assert.ok(validateWireSchema({ kind: record([{ name: 'user', kind: STRING }]) }, 'Url').some((m) => /hors forme canonique/.test(m)));
  assert.ok(validateWireSchema({ kind: record([{ name: 'port', kind: STRING }]) }, 'Url').some((m) => /num exigé/.test(m)));
  assert.ok(validateWireSchema({ kind: record([{ name: 'query', kind: vec(STRING, 4) }]) }, 'Url').some((m) => /vec\(record\{ k/.test(m)));
  const badKv = record([{ name: 'k', kind: STRING }, { name: 'w', kind: STRING }]);
  assert.ok(validateWireSchema({ kind: record([{ name: 'query', kind: vec(badKv, 4) }]) }, 'Url').some((m) => /vec\(record\{ k/.test(m)));
  // r6-F-B : metas inopérantes REFUSÉES (wireKey/positional ne pilotent rien sous Url)
  assert.ok(validateWireSchema({ kind: URLK, meta: { fields: { host: { wireKey: 'H' } } } }, 'Url')
    .some((m) => /wireKey inopérante/.test(m)));
  assert.ok(validateWireSchema({ kind: URLK, meta: { positional: true } }, 'Url')
    .some((m) => /positional inopérant/.test(m)));
  assert.ok(validateWireSchema({ kind: URLK, meta: { fields: { query: { fields: { '[]': { fields: { k: { wireKey: 'K' } } } } } } } }, 'Url')
    .some((m) => /wireKey inopérante/.test(m)));
});

// ── ENCODE canonique ────────────────────────────────────────────────────────
test('encode — golden : casse, port défaut élidé, %-minimal par composante, v \'\' → clé nue', () => {
  const s = eu({
    scheme: 'HTTPS', host: 'EX.com', port: 443,
    path: ['a', 'b c'], query: [{ k: 'k', v: 'v v' }, { k: 'flag', v: '' }, { k: 'x', v: 'a=b' }],
    fragment: 'x/y z',
  });
  assert.equal(s, 'https://ex.com/a/b%20c?k=v%20v&flag&x=a=b#x/y%20z');
  assert.equal(eu({ scheme: 'https', host: 'h', port: 8443, path: [], query: null, fragment: null }), 'https://h:8443/');
  assert.equal(eu({ scheme: 'http', host: 'h', port: null, path: [], query: [], fragment: '' }), 'http://h/?#');
  // + de DONNÉE ré-encodé %2B (le décode query mange '+' en espace) ; & et = dans k → %26/%3D
  assert.equal(eu({ scheme: 'http', host: 'h', port: null, path: [], query: [{ k: 'a+b&c=d', v: '1+2' }], fragment: null }),
    'http://h/?a%2Bb%26c%3Dd=1%2B2');
  // déterminisme I7
  const v = { scheme: 'ws', host: '[::1]', port: 80, path: ['é'], query: null, fragment: null };
  assert.equal(eu(v), 'ws://[::1]/%C3%A9');
  assert.equal(eu(v), eu(v));
});

test('encode — inexprimables/portes → encErr (fail-loud, jamais du lossy)', () => {
  const B = { scheme: 'http', host: 'h', port: null, path: [], query: null, fragment: null };
  assert.match(encodeUrl(US, { ...B, path: ['.'] }).encErr, /segment point non représentable/);
  assert.match(encodeUrl(US, { ...B, path: ['..'] }).encErr, /segment point non représentable/);
  assert.match(encodeUrl(US, { ...B, path: [''] }).encErr, /ambigu/);
  assert.match(encodeUrl(US, { ...B, path: null }).encErr, /na inexprimable/);
  assert.match(encodeUrl(US, { ...B, path: ['a', null] }).encErr, /path\[1\]/);
  assert.match(encodeUrl(US, { ...B, scheme: null }).encErr, /scheme : requis/);
  assert.match(encodeUrl(US, { ...B, host: null }).encErr, /host : requis/);
  assert.match(encodeUrl(US, { ...B, scheme: '1x' }).encErr, /hors grammaire/);
  assert.match(encodeUrl(US, { ...B, host: 'a@b' }).encErr, /hors grammaire/);
  assert.match(encodeUrl(US, { ...B, host: '' }).encErr, /hors grammaire/);
  assert.match(encodeUrl(US, { ...B, port: 65536 }).encErr, /0\.\.65535/);
  assert.match(encodeUrl(US, { ...B, port: 1.5 }).encErr, /0\.\.65535/);
  assert.match(encodeUrl(US, { ...B, query: [null] }).encErr, /paire na/);
  assert.match(encodeUrl(US, { ...B, query: [{ k: null, v: 'x' }] }).encErr, /na inexprimable|string attendue/);
  assert.match(encodeUrl(US, { ...B, query: [{ k: 'k', v: null }] }).encErr, /na inexprimable/);
  assert.match(encodeUrl(US, null).encErr, /na inexprimable/);
  assert.match(encodeUrl(US, 'x').encErr, /record Url attendu/);
  assert.match(encodeUrl({ kind: record([{ name: 'host', kind: STRING }]) }, { host: 'h' }).encErr, /DÉCLARÉS/);
  assert.match(encodeFrame('Url', US, 7).encErr, /record Url attendu/); // câblage catalogue
});

test('decode∘encode — idempotence canonique (le canon est un point fixe)', () => {
  for (const wire of [
    'HTTP://EX.COM:80/%61/../b%20c?a+b=c%26d&x#f%2Fg',
    'https://h/a//b/./c/%2e%2e/d?=v&k=',
    'ws://[2001:DB8::1]/x?a=1&a=2',
    'ftp://H:2121/p%C3%A9/q',
    'http://h?',
    'http://h#',
  ]) {
    const once = canon(wire);
    assert.equal(canon(once), once, wire);
  }
  // vérification en dur du premier (dot-removal + décodage + ré-encodage minimal)
  assert.equal(canon('HTTP://EX.COM:80/%61/../b%20c?a+b=c%26d&x#f%2Fg'), 'http://ex.com/b%20c?a%20b=c%26d&x#f/g');
});

// ── resolveUrl : LES VECTEURS RFC 3986 §5.4 (normaux + anormaux) ────────────
const BASE54 = 'http://a/b/c/d;p?q';
test('resolveUrl — RFC 3986 §5.4 vecteurs NORMAUX (base http://a/b/c/d;p?q)', () => {
  for (const [ref, want] of [
    ['g', 'http://a/b/c/g'],
    ['./g', 'http://a/b/c/g'],
    ['g/', 'http://a/b/c/g/'],
    ['/g', 'http://a/g'],
    ['//g', 'http://g/'], // canon WHATWG (RFC écrit http://g — le / racine est LE canon ici)
    ['?y', 'http://a/b/c/d;p?y'],
    ['g?y', 'http://a/b/c/g?y'],
    ['#s', 'http://a/b/c/d;p?q#s'],
    ['g#s', 'http://a/b/c/g#s'],
    ['g?y#s', 'http://a/b/c/g?y#s'],
    [';x', 'http://a/b/c/;x'],
    ['g;x', 'http://a/b/c/g;x'],
    ['g;x?y#s', 'http://a/b/c/g;x?y#s'],
    ['', 'http://a/b/c/d;p?q'],
    ['.', 'http://a/b/c/'],
    ['./', 'http://a/b/c/'],
    ['..', 'http://a/b/'],
    ['../', 'http://a/b/'],
    ['../g', 'http://a/b/g'],
    ['../..', 'http://a/'],
    ['../../', 'http://a/'],
    ['../../g', 'http://a/g'],
  ]) {
    assert.equal(rcanon(BASE54, ref), want, `ref « ${ref} »`);
  }
});

test('resolveUrl — RFC 3986 §5.4 vecteurs ANORMAUX + déviations subset épinglées', () => {
  for (const [ref, want] of [
    ['../../../g', 'http://a/g'],
    ['../../../../g', 'http://a/g'],
    ['/./g', 'http://a/g'],
    ['/../g', 'http://a/g'],
    ['g.', 'http://a/b/c/g.'],
    ['.g', 'http://a/b/c/.g'],
    ['g..', 'http://a/b/c/g..'],
    ['..g', 'http://a/b/c/..g'],
    ['./../g', 'http://a/b/g'],
    ['./g/.', 'http://a/b/c/g/'],
    ['g/./h', 'http://a/b/c/g/h'],
    ['g/../h', 'http://a/b/c/h'],
    ['g;x=1/./y', 'http://a/b/c/g;x=1/y'],
    ['g;x=1/../y', 'http://a/b/c/y'],
    ['g?y/./x', 'http://a/b/c/g?y/./x'],
    ['g?y/../x', 'http://a/b/c/g?y/../x'],
    ['g#s/./x', 'http://a/b/c/g#s/./x'],
    ['g#s/../x', 'http://a/b/c/g#s/../x'],
  ]) {
    assert.equal(rcanon(BASE54, ref), want, `ref « ${ref} »`);
  }
  // DÉVIATIONS SUBSET (documentées en tête de module) : les refs absolus NON hiérarchiques
  // (« g:h », « http:g » strict) sont hors subset → na (RFC rendrait g:h / http:g)
  assert.equal(ok(res(BASE54, 'g:h')), null);
  assert.equal(ok(res(BASE54, 'http:g')), null);
});

test('resolveUrl — base = CÂBLAGE : invalide → err ; formes de base', () => {
  assert.match(er(resolveUrl(US, 'x', view('g'))).reason, /record attendu/);
  assert.match(er(resolveUrl(US, { host: 'h' }, view('g'))).reason, /base insuffisante/);
  assert.match(er(resolveUrl(US, { scheme: 'http', host: 'h h' }, view('g'))).reason, /hors grammaire/);
  assert.match(er(resolveUrl(US, { scheme: 'http', host: 'h', path: null }, view('g'))).reason, /path na/);
  assert.match(er(resolveUrl(US, { scheme: 'http', host: 'h', port: 99999 }, view('g'))).reason, /port invalide/);
  // base PROJETÉE sans path : racine implicite (graceful) — jamais un err
  assert.equal(eu(ok(resolveUrl(US, { scheme: 'http', host: 'h' }, view('g')))), 'http://h/g');
  // le ref est du FIL : pourri → na (jamais un err)
  assert.equal(ok(resolveUrl(US, { scheme: 'http', host: 'h' }, view('//u@x/'))), null);
  // vue périmée du ref = câblage → err
  const src = { gen: 0 };
  const stale = emitView(src, enc.encode('g'), 0, 1);
  src.gen = 1;
  assert.match(er(resolveUrl(US, { scheme: 'http', host: 'h' }, stale)).reason, /vue périmée/);
});

// ── DIFFÉRENTIEL WHATWG : new URL() sur le corpus de recouvrement sûr ───────
test('différentiel parse — canon(u) ≡ new URL(u).href sur le corpus sûr (~7k)', () => {
  const SCHEMES = ['http', 'https', 'ws', 'wss'];
  const HOSTS = ['h', 'ex.com', 'XY.Z', '[::1]'];
  const PORTS = ['', ':80', ':443', ':8080'];
  const PATHS = ['', '/', '/a', '/a/', '/a/b.c', '/a//b', '/a/./b', '/a/../b', '/.', '/..', '/g.', '/.g'];
  const QUERIES = ['', '?', '?y', '?k=v', '?k=v&k2=v2', '?=']; // '?=' : le coin r1-F1
  const FRAGS = ['', '#', '#s'];
  let n = 0;
  for (const sc of SCHEMES) for (const ho of HOSTS) for (const po of PORTS) {
    for (const pa of PATHS) for (const qu of QUERIES) for (const fr of FRAGS) {
      if ((qu !== '' || fr !== '') && pa === '' && po === '' && ho === 'XY.Z') continue; // échantillon : borne le produit
      const u = `${sc}://${ho}${po}${pa}${qu}${fr}`;
      assert.equal(canon(u), new URL(u).href, u);
      n++;
    }
  }
  assert.ok(n > 5000);
});

test('différentiel résolution — rcanon(base, ref) ≡ new URL(ref, base).href (RFC ≡ WHATWG ici)', () => {
  const BASES = ['http://a/b/c/d', 'http://a/b/c/d/', 'http://a', 'https://a:8080/x/y?k=v'];
  const REFS = ['g', './g', 'g/', '/g', '//h2', '//h2/x', '?y', '?k=v', 'g?y', '#s', 'g#s', 'g?y#s',
    '../g', '../../g', '../../../g', '', '.', './', '..', '../', 'g.', '.g', 'g..', '..g',
    'g/./h', 'g/../h', 'a/../b', './g/.'];
  for (const b of BASES) for (const r of REFS) {
    assert.equal(rcanon(b, r), new URL(r, b).href, `${b} + ${r}`);
  }
});

// ── encodeForm (Body.Form §2.3 — sérialiseur WHATWG urlencoded) ─────────────
test('encodeForm — golden WHATWG : espace→+, set *-._ alphanum, %XX MAJ, wireKey, ordre schéma, na omis', () => {
  const FORM = {
    kind: record([
      { name: 'user', kind: STRING }, { name: 'px', kind: DEC2 }, { name: 'qty', kind: NUM },
      { name: 'live', kind: SIGNAL }, { name: 'note', kind: STRING },
    ]),
    meta: { fields: { user: { wireKey: 'u' } } },
  };
  const r = encodeForm(FORM, { note: null, qty: -3, user: 'jo hn&co', live: true, px: dec('1.50') });
  assert.ok('bytes' in r, JSON.stringify(r));
  // ordre du SCHÉMA (jamais l'ordre des clés de l'objet) ; na omis ; & = + encodés
  assert.equal(Buffer.from(r.bytes).toString('utf8'), 'u=jo+hn%26co&px=1.50&qty=-3&live=true');
  assert.equal(Buffer.from(encodeForm(FORM, { user: 'é~*', px: null, qty: null, live: null, note: '' }).bytes).toString('utf8'),
    'u=%C3%A9%7E*&note=');
  // déterminisme
  const v = { user: 'a b', px: dec('0.10'), qty: 1, live: false, note: 'x' };
  assert.deepEqual(encodeForm(FORM, v).bytes, encodeForm(FORM, v).bytes);
});

test('encodeForm — portes : record ≥ 1 champ, feuilles seulement, kinds respectés', () => {
  assert.match(encodeForm({ kind: STRING }, 'x').encErr, /record applicatif/);
  assert.match(encodeForm({ kind: record([]) }, {}).encErr, /record applicatif/);
  const NESTED = { kind: record([{ name: 'a', kind: vec(NUM, 2) }]) };
  assert.match(encodeForm(NESTED, { a: [1] }).encErr, /non-feuille/);
  const F = { kind: record([{ name: 'px', kind: DEC2 }]) };
  assert.match(encodeForm(F, { px: 1.5 }).encErr, /Dec attendu/);
  assert.match(encodeForm(F, 'nope').encErr, /record attendu/);
  assert.match(encodeForm(F, { px: NaN }).encErr, /Dec attendu/);
});

// ── totalité (fuzz — 0 throw) ───────────────────────────────────────────────
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('fuzz totalité — 15k trames aléatoires (octets bruts + soupe URL) : jamais un throw', () => {
  const rng = mulberry32(0x0b51);
  const SOUP = ['http', '://', 'h', '/', '?', '#', '%', '2', 'e', ':', '@', '[', ']', '&', '=', '+', ' ', 'é', ' ', '..', '//', 'FF'];
  const SCHEMAS = [US, { kind: record([{ name: 'host', kind: STRING }]) },
    { kind: record([{ name: 'path', kind: vec(STRING, 2) }]) }];
  for (let i = 0; i < 15000; i++) {
    const schema = SCHEMAS[Math.floor(rng() * SCHEMAS.length)];
    let frame;
    if (rng() < 0.35) {
      const len = Math.floor(rng() * 48);
      const b = new Uint8Array(len);
      for (let j = 0; j < len; j++) b[j] = Math.floor(rng() * 256);
      frame = view(b);
    } else {
      let s = '';
      const n = Math.floor(rng() * 20);
      for (let j = 0; j < n; j++) s += SOUP[Math.floor(rng() * SOUP.length)];
      frame = view(s);
    }
    const r = decodeUrl(schema, frame);
    assert.ok('ok' in r || 'err' in r);
    const r2 = resolveUrl(schema, { scheme: 'http', host: 'h', path: ['a', 'b'] }, frame);
    assert.ok('ok' in r2 || 'err' in r2);
  }
});
