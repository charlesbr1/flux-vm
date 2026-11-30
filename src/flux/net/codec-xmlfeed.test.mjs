// src/flux/net/codec-xmlfeed.test.mjs — N6 : le codec XmlFeed (RSS/Atom, subset §4.4 l.165).
//
// Axes : RSS 2.0 (rss>channel>item) et Atom (feed>entry) — tête de feed (record) ET items
// (vec) ; liaison QName intégral (wireKey, préfixes dans la clé) ; pubDate RFC-822 /
// updated ISO via parseTimeText (N6a) ; entités (5 nommées + numériques, inconnue → na) ;
// CDATA ; Atom <link href="…"/> (élément vide → href) ; contenu mixte → na ; caps A12 ;
// dup dernier-gagne ; required §189 ; items > n → na + drain ; SUBSET (DOCTYPE → na,
// encoding ≠ UTF-8 → na, racine inconnue → na) ; STRUCTUREL (fermeture dépareillée, tag
// non fermé, attribut sans quote → err) ; ENCODE → encErr documenté (codec d'ENTRÉE) ;
// totalité (fuzz 0-throw) ; decodeFrame (BOM document strippé — codec TEXTE).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitView } from './bytes.ts';
import { decodeFrame, encodeFrame } from './codec.ts';
import { decodeXmlFeed, encodeXmlFeed } from './codec-xmlfeed.ts';
import { validateWireSchema, promoteValue } from './schema.ts';
import { record, vec, STRING, NUM, TIME, namedKind } from '../lang/kinds.ts';
import { parseDec } from '../lang/decimal.ts';

const enc = new TextEncoder();
const SRC = { gen: 0 };
const view = (s) => {
  const b = typeof s === 'string' ? enc.encode(s) : Uint8Array.from(s);
  return emitView(SRC, b, 0, b.length);
};
const DEC2 = namedKind('decimal', [2]);
const ok = (r) => { assert.ok('ok' in r, `attendu ok, reçu err: ${JSON.stringify('err' in r ? r.err : null)}`); return r.ok; };
const er = (r) => { assert.ok('err' in r, `attendu err, reçu ok: ${JSON.stringify('ok' in r ? r.ok : null)}`); return r.err; };
const dx = (schema, wire) => decodeXmlFeed(schema, view(wire));
const dec = (lit) => parseDec(lit + 'd');

const ITEM = record([
  { name: 'title', kind: STRING },
  { name: 'link', kind: STRING },
  { name: 'pubDate', kind: TIME },
  { name: 'px', kind: DEC2 },
]);
const ITEMS = (n = 8, meta) => ({ kind: vec(ITEM, n), meta });
const HEAD = (meta) => ({ kind: record([{ name: 'title', kind: STRING }, { name: 'link', kind: STRING }]), meta });

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>Chan</title><link>https://ex.com</link>
<item><title>A &amp; B</title><link>https://ex.com/a</link><pubDate>Mon, 03 Jul 2017 00:00:00 GMT</pubDate><px>1.50</px></item>
<item><title><![CDATA[Raw <b> ok]]></title><pubDate>2017-07-03T02:00:00+02:00</pubDate><px>2.25</px></item>
</channel></rss>`;

test('RSS 2.0 — items : QName, entités, CDATA, pubDate RFC-822 ET ISO, decimal, absent → na', () => {
  const r = dx(ITEMS(), RSS);
  const rows = ok(r);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, 'A & B');
  assert.equal(rows[0].link, 'https://ex.com/a');
  assert.equal(rows[0].pubDate, 1499040000000);
  assert.deepEqual(rows[0].px, dec('1.50'));
  assert.equal(rows[1].title, 'Raw <b> ok'); // CDATA verbatim
  assert.equal(rows[1].pubDate, 1499040000000); // ISO +02:00
  assert.equal(rows[1].link, null); // absent → na (§4.1)
  assert.equal(r.diags.length, 0);
});

test('RSS — tête de feed (record) : les enfants de channel ; item = enfant inconnu sauté', () => {
  const h = ok(dx(HEAD(), RSS));
  assert.equal(h.title, 'Chan');
  assert.equal(h.link, 'https://ex.com');
});

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom">
<title>AFeed</title><link href="https://ex.com/feed"/>
<entry><title>E1</title><link href="https://ex.com/1?a=1&amp;b=2"/><pubDate>2017-07-03T00:00:00Z</pubDate></entry>
<entry><title>E2</title><link>https://text.link</link></entry>
</feed>`;

test('Atom — feed>entry ; <link href="…"/> élément VIDE → le href EST le texte (entités décodées)', () => {
  const rows = ok(dx(ITEMS(), ATOM));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, 'E1');
  assert.equal(rows[0].link, 'https://ex.com/1?a=1&b=2'); // href + entité décodée
  assert.equal(rows[0].pubDate, 1499040000000);
  assert.equal(rows[1].link, 'https://text.link'); // élément non-vide : le texte prime
  const h = ok(dx(HEAD(), ATOM));
  assert.equal(h.title, 'AFeed');
  assert.equal(h.link, 'https://ex.com/feed'); // href de la tête
});

test('liaison — wireKey QName INTÉGRAL (préfixe dans la clé) ; dup → dernier-gagne', () => {
  const S2 = {
    kind: vec(record([{ name: 'body', kind: STRING }]), 4),
    meta: { fields: { '[]': { fields: { body: { wireKey: 'content:encoded' } } } } },
  };
  const w = '<rss><channel><item><content:encoded>Hello</content:encoded></item></channel></rss>';
  assert.equal(ok(dx(S2, w))[0].body, 'Hello');
  const wd = '<rss><channel><item><title>a</title><title>b</title><px>1.00</px><pubDate>1</pubDate><link>l</link></item></channel></rss>';
  assert.equal(ok(dx(ITEMS(), wd))[0].title, 'b'); // dernier-gagne (miroir Json)
});

test('entités — numériques bornées, inconnue → champ na + diag (le frère survit), &#xD800 → na', () => {
  const w = (t) => `<rss><channel><item><title>${t}</title><px>1.00</px></item></channel></rss>`;
  assert.equal(ok(dx(ITEMS(), w('&#233;&#x1F600;')))[0].title, 'é😀');
  let r = dx(ITEMS(), w('bad &foo; ent'));
  assert.equal(ok(r)[0].title, null);
  assert.deepEqual(ok(r)[0].px, dec('1.00')); // le frère survit
  assert.match(r.diags[0].reason, /entité inconnue/);
  r = dx(ITEMS(), w('surr &#xD800;'));
  assert.equal(ok(r)[0].title, null);
  r = dx(ITEMS(), w('big &#x110000;'));
  assert.equal(ok(r)[0].title, null);
});

test('contenu MIXTE dans une feuille liée → na + diag (hors subset — le type=html échappé passe)', () => {
  const w = '<rss><channel><item><title>a<b>c</b>d</title><px>3.00</px></item></channel></rss>';
  const r = dx(ITEMS(), w);
  assert.equal(ok(r)[0].title, null);
  assert.deepEqual(ok(r)[0].px, dec('3.00'));
  assert.match(r.diags[0].reason, /contenu mixte/);
  // type=html ÉCHAPPÉ : des entités, pas des balises → passe
  const w2 = '<rss><channel><item><title>&lt;b&gt;gras&lt;/b&gt;</title></item></channel></rss>';
  assert.equal(ok(dx(ITEMS(), w2))[0].title, '<b>gras</b>');
});

test('caps A12 — troncature à frontière de scalaire + diag ; time trimé aux bords (pretty-print)', () => {
  const meta = { fields: { '[]': { fields: { title: { stringCapBytes: 4 } } } } };
  const w = '<rss><channel><item><title>abéé</title></item></channel></rss>';
  const r = dx(ITEMS(8, meta), w);
  assert.equal(ok(r)[0].title, 'abé'); // 6 octets → cap 4 → recul frontière
  assert.match(r.diags[0].reason, /tronquée au cap/);
  const wt = '<rss><channel><item><pubDate>\n  Mon, 03 Jul 2017 00:00:00 GMT\n</pubDate></item></channel></rss>';
  assert.equal(ok(dx(ITEMS(), wt))[0].pubDate, 1499040000000); // trim des non-string
  const ws = '<rss><channel><item><title>  pad  </title></item></channel></rss>';
  assert.equal(ok(dx(ITEMS(), ws))[0].title, '  pad  '); // string VERBATIM
});

test('required §189 — élément absent/na → DecodeError ; items > n → na + drain (doctrine vec Json)', () => {
  const req = { fields: { '[]': { fields: { pubDate: { required: true } } } } };
  const w = '<rss><channel><item><title>x</title></item></channel></rss>';
  assert.match(er(dx(ITEMS(8, req), w)).reason, /required : élément absent/);
  const wn = '<rss><channel><item><pubDate>junk</pubDate></item></channel></rss>';
  assert.match(er(dx(ITEMS(8, req), wn)).reason, /required : élément na/);
  // débord d'items → na (jamais de troncature silencieuse) + les diags le disent
  const many = '<rss><channel>' + '<item><title>t</title></item>'.repeat(3) + '</channel></rss>';
  const r = dx(ITEMS(2), many);
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /déborde le cardinal 2/);
});

test('SUBSET — DOCTYPE → na ; encoding ≠ UTF-8 → na ; racine inconnue → na ; required racine → err', () => {
  let r = dx(ITEMS(), '<!DOCTYPE rss [<!ENTITY x "y">]><rss><channel></channel></rss>');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /DOCTYPE/);
  r = dx(ITEMS(), '<?xml version="1.0" encoding="ISO-8859-1"?><rss><channel></channel></rss>');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /encoding/);
  r = dx(ITEMS(), '<html><body/></html>');
  assert.equal(ok(r), null);
  assert.match(r.diags[0].reason, /racine ni <rss> ni <feed>/);
  // r3-F1 : <channel/> ≡ <channel></channel> → vec VIDE (le self-close n'est qu'une écriture)
  assert.deepEqual(ok(dx(ITEMS(), '<?xml version="1.0" encoding="utf-8"?><rss><channel/></rss>')), []);
  const e = er(decodeXmlFeed({ ...ITEMS(), meta: { required: true } }, view('<html/>')));
  assert.match(e.reason, /required : valeur racine na/);
});

test('r1-F1 — « <!- » au prologue (commentaire tronqué / non-commentaire) : na, JAMAIS un hang', () => {
  // AVANT le fix : boucle infinie (skipSpecial rendait 0 sans avancer, continue sans progrès)
  for (const w of ['<!-', '<!-X><rss/>', '<!- <rss/>', '<!-!', '<!-\n<rss/>']) {
    const r = dx(ITEMS(), w);
    assert.ok('ok' in r || 'err' in r, w); // termine — la totalité tient
    assert.equal(ok(r), null, w); // <! non-commentaire → na (DTD jamais parsée)
  }
  // le commentaire BIEN formé passe toujours
  assert.equal(ok(dx(ITEMS(), '<!--ok--><rss><channel><item><title>x</title></item></channel></rss>'))[0].title, 'x');
});

test('r1-F2 — collectText borné en MÉMOIRE : 4 Mo de texte → cap appliqué PENDANT, pas ×16 après', () => {
  const meta = { fields: { '[]': { fields: { title: { stringCapBytes: 16 } } } } };
  const big = 'a'.repeat(4 * 1024 * 1024);
  const w = `<rss><channel><item><title>${big}</title><px>1.00</px></item></channel></rss>`;
  const r = dx(ITEMS(8, meta), w); // ne DOIT pas allouer ~64 Mo de number[] (borné xtCap+4)
  assert.equal(ok(r)[0].title, 'aaaaaaaaaaaaaaaa'); // 16 octets
  assert.match(r.diags[0].reason, /tronquée au cap/);
  assert.deepEqual(ok(r)[0].px, dec('1.00')); // le frère survit
  // CDATA idem (le contenu verbatim est capé pendant la collecte)
  const wc = `<rss><channel><item><title><![CDATA[${big}]]></title></item></channel></rss>`;
  assert.equal(ok(dx(ITEMS(8, meta), wc))[0].title.length, 16);
});

test('r1-F1p — contrôle nu (brut, CDATA ou &#N;) illégal XML → champ na + diag (miroir Json/Csv)', () => {
  const w = (t) => `<rss><channel><item><title>${t}</title><px>1.00</px></item></channel></rss>`;
  let r = dx(ITEMS(), w('a\u{01}b')); // contrôle brut
  assert.equal(ok(r)[0].title, null);
  assert.deepEqual(ok(r)[0].px, dec('1.00')); // le frère survit
  r = dx(ITEMS(), w('a&#0;b')); // &#0; NUL — anti-injection
  assert.equal(ok(r)[0].title, null);
  r = dx(ITEMS(), w('a&#x1b;b')); // ESC
  assert.equal(ok(r)[0].title, null);
  // tab / newline / CR RESTENT légaux (production Char XML)
  assert.equal(ok(dx(ITEMS(), w('a\tb\nc')))[0].title, 'a\tb\nc');
  // r2-F1 : les NON-CARACTÈRES (U+FFFE/FFFF) passent des DEUX voies (brute ≡ entité) — cohérence
  assert.equal(ok(dx(ITEMS(), w('a\u{fffe}b')))[0].title, 'a\u{fffe}b'); // brut
  assert.equal(ok(dx(ITEMS(), w('a&#xFFFE;b')))[0].title, 'a\u{fffe}b'); // entité (avant : na — asymétrie)
  assert.equal(ok(dx(ITEMS(), w('a&#xFFFF;b')))[0].title, 'a\u{ffff}b');
  // mais le surrogate reste refusé des deux côtés
  assert.equal(ok(dx(ITEMS(), w('x&#xD800;')))[0].title, null);
});

test('r2-F2 — <link href="x"></link> (élément vide PAIRÉ) lit le href (= self-close) ; contenu → texte', () => {
  const paired = '<feed><entry><title>E</title><link href="https://ex.com/1"></link></entry></feed>';
  assert.equal(ok(dx(ITEMS(), paired))[0].link, 'https://ex.com/1'); // AVANT : '' (href perdu)
  const selfc = '<feed><entry><title>E</title><link href="https://ex.com/1"/></entry></feed>';
  assert.equal(ok(dx(ITEMS(), selfc))[0].link, 'https://ex.com/1'); // self-close : inchangé
  // href + entité dans une paire vide
  const ent = '<feed><entry><link href="https://ex.com/1?a=1&amp;b=2"></link></entry></feed>';
  assert.equal(ok(dx(ITEMS(), ent))[0].link, 'https://ex.com/1?a=1&b=2');
  // avec du CONTENU : le texte prime (href ignoré, documenté)
  const withText = '<feed><entry><link href="https://href.x">https://text.x</link></entry></feed>';
  assert.equal(ok(dx(ITEMS(), withText))[0].link, 'https://text.x');
  // whitespace = contenu verbatim (pas vide)
  const ws = '<feed><entry><link href="https://href.x"> </link></entry></feed>';
  assert.equal(ok(dx(ITEMS(), ws))[0].link, ' ');
});

test('STRUCTUREL — fermeture dépareillée / tag non fermé / attribut sans quote / trailing → err', () => {
  assert.match(er(dx(ITEMS(), '<rss><channel><item><title>x</wrong></item></channel></rss>')).reason, /dépareillée/);
  assert.match(er(dx(ITEMS(), '<rss><channel><item><title>x')).reason, /non fermé|fin de trame/);
  assert.match(er(dx(ITEMS(), '<rss><channel><item a=b></item></channel></rss>')).reason, /quote/);
  assert.match(er(dx(ITEMS(), '<rss><channel></channel></rss>junk')).reason, /trailing/);
  assert.match(er(dx(ITEMS(), '<rss><channel><item><title>a</title>< bad/></item></channel></rss>')).reason, /orphelin/);
  // imbrication > 512 dans du contenu SAUTÉ (l'élément inconnu profond)
  const deep = '<rss><channel><item>' + '<u>'.repeat(600) + '</u>'.repeat(600) + '<title>x</title></item></channel></rss>';
  assert.match(er(dx(ITEMS(), deep)).reason, /imbrication > 512/);
});

test('r3-F1 — self-close ≡ paire-vide À TOUS LES NIVEAUX : item, channel, feed (§189 non contournable)', () => {
  // item : <item/> = enregistrement tous-na (comme <item></item>) — le CARDINAL ne change plus
  const w1 = '<rss><channel><item><title>A</title></item><item/><item><title>B</title></item></channel></rss>';
  const rows = ok(dx(ITEMS(), w1));
  assert.equal(rows.length, 3); // AVANT : 2 (le <item/> était JETÉ)
  assert.equal(rows[1].title, null);
  // §189 : required NON contournable en auto-fermant l'item
  const req = { fields: { '[]': { fields: { title: { required: true } } } } };
  assert.match(er(dx(ITEMS(8, req), '<rss><channel><item/></channel></rss>')).reason, /required : élément absent/);
  const e = er(dx(ITEMS(8, req), '<feed><entry/></feed>'));
  assert.equal(e.field, '$[0].title'); // path exact
  // channel/feed vides self-close ≡ paire-vide : vec []
  assert.deepEqual(ok(dx(ITEMS(), '<rss><channel/></rss>')), []);
  assert.deepEqual(ok(dx(ITEMS(), '<rss><channel></channel></rss>')), []);
  assert.deepEqual(ok(dx(ITEMS(), '<feed/>')), []);
  assert.deepEqual(ok(dx(ITEMS(), '<feed></feed>')), []);
  // tête de feed : <feed/> → record tous-na
  assert.deepEqual(ok(dx(HEAD(), '<feed/>')), { title: null, link: null });
});

test('r4-F1 — self-close ≡ paire-vide au niveau FEUILLE : <title/> ≡ <title></title> (string \'\', §189)', () => {
  // string : les deux écritures XML-identiques donnent '' (avant : self-close → null)
  const sc = '<rss><channel><item><title/><px>1.00</px></item></channel></rss>';
  const pe = '<rss><channel><item><title></title><px>1.00</px></item></channel></rss>';
  assert.equal(ok(dx(ITEMS(), sc))[0].title, '');
  assert.equal(ok(dx(ITEMS(), pe))[0].title, '');
  // §189 : un champ STRING required NE bascule PLUS entre les deux écritures (les DEUX passent)
  const req = { fields: { '[]': { fields: { title: { required: true } } } } };
  assert.equal(ok(dx(ITEMS(8, req), sc))[0].title, ''); // '' n'est pas na → required satisfait
  assert.equal(ok(dx(ITEMS(8, req), pe))[0].title, '');
  // feuille TIME self-close ≡ paire-vide : na des deux côtés (inchangé)
  const scT = '<rss><channel><item><pubDate/></item></channel></rss>';
  assert.equal(ok(dx(ITEMS(), scT))[0].pubDate, null);
  // tête de feed : <title/> → '' (comme <title></title>)
  assert.equal(ok(dx(HEAD(), '<feed><title/></feed>')).title, '');
  // href prime toujours sur un self-close lié
  assert.equal(ok(dx(ITEMS(), '<feed><entry><link href="https://ex/1"/></entry></feed>'))[0].link, 'https://ex/1');
});

test('r3-F2 — un « encoding » leurre (dans version=…) ne contourne plus le gate encoding≠UTF-8', () => {
  const r = dx(ITEMS(), '<?xml version="encodingX" encoding="ISO-8859-1"?><rss><channel><item><title>hi</title></item></channel></rss>');
  assert.equal(ok(r), null); // AVANT : parsé (le scan abandonnait au 1er « encoding » sans quote)
  assert.match(r.diags[0].reason, /encoding/);
  // un vrai UTF-8 après un leurre : toujours accepté
  assert.equal(ok(dx(ITEMS(), '<?xml version="encodingX" encoding="utf-8"?><rss><channel><item><title>hi</title></item></channel></rss>'))[0].title, 'hi');
});

test('r6-F1 — href self-close borné à SON cap (jamais au cap d\'un champ voisin) — déterministe', () => {
  // le href (long) et un champ VOISIN à petit cap : la voie self-close prenait le cap voisin
  const meta = { fields: { '[]': { fields: { summary: { stringCapBytes: 8 }, link: { stringCapBytes: 40 } } } } };
  const SCH = { kind: vec(record([{ name: 'summary', kind: STRING }, { name: 'link', kind: STRING }]), 4), meta };
  const url = 'https://news.example.com/2017/07/03/slug'; // 41 octets
  const w = `<feed><entry><summary>short</summary><link href="${url}"/></entry></feed>`;
  const r = ok(dx(SCH, w));
  assert.equal(r[0].link, url.slice(0, 40)); // borné à SON cap (40), PAS 8+4 du voisin
  assert.equal(r[0].summary, 'short'); // 5 < 8, intact
  // ordre des champs inversé : le cap du link ne dépend JAMAIS du champ décodé avant
  const meta2 = { fields: { '[]': { fields: { link: { stringCapBytes: 40 }, summary: { stringCapBytes: 8 } } } } };
  const SCH2 = { kind: vec(record([{ name: 'link', kind: STRING }, { name: 'summary', kind: STRING }]), 4), meta: meta2 };
  assert.equal(ok(dx(SCH2, `<feed><entry><link href="${url}"/><summary>short</summary></entry></feed>`))[0].link, url.slice(0, 40));
  // DÉTERMINISME (I7) : self-close ≡ paire-vide, byte-identique quel que soit l'historique
  const scW = `<feed><entry><link href="${url}"/></entry></feed>`;
  const peW = `<feed><entry><link href="${url}"></link></entry></feed>`;
  const S3 = { kind: vec(record([{ name: 'link', kind: STRING }]), 4) }; // cap défaut (grand)
  // un décodage "à cap voisin" AVANT ne change plus rien
  dx(SCH, w); // pollue xtCap avec 8/40
  assert.equal(ok(dx(S3, scW))[0].link, url); // href COMPLET (avant : tronqué au résidu)
  assert.equal(ok(dx(S3, scW))[0].link, ok(dx(S3, peW))[0].link); // self-close ≡ paire-vide
});

test('r5-F1 — isTime dérivé de la SSOT classifyLeaf : un dim·decimal·T·pt décode Dec (≡ Csv/Json), jamais un f64-temps', () => {
  // dim{T:1, pt:true, repr:decimal(2)} : la précédence décimale prime — Dec partout
  const TDEC = { k: 'dim', dim: { P: 0, V: 0, T: 1, I: 0, rad: 0 }, pt: true, repr: { r: 'decimal', scale: 2, precision: null } };
  const S = { kind: vec(record([{ name: 'px', kind: TDEC }]), 4) };
  assert.equal(validateWireSchema(S, 'XmlFeed').length, 0); // gate-valide
  const num = '<rss><channel><item><px>1.50</px></item></channel></rss>';
  assert.deepEqual(ok(dx(S, num))[0].px, dec('1.50')); // AVANT : 1.5 (f64 nu — viole A11)
  // une DATE dans ce champ n'est PAS un temps (c'est un decimal) → na, comme Csv/Json
  const date = '<rss><channel><item><px>2017-07-03T00:00:00Z</px></item></channel></rss>';
  assert.equal(ok(dx(S, date))[0].px, null); // AVANT : 1499040000000 (parsé comme temps)
  // un VRAI time (dim·f64·T·pt) reste un temps
  const ST = { kind: vec(record([{ name: 't', kind: TIME }]), 4) };
  assert.equal(ok(dx(ST, '<rss><channel><item><t>2017-07-03T00:00:00Z</t></item></channel></rss>'))[0].t, 1499040000000);
});

test('validateWireSchema — gates XmlFeed : record/vec(record) feuilles, ≥ 1 champ', () => {
  assert.equal(validateWireSchema(ITEMS(), 'XmlFeed').length, 0);
  assert.equal(validateWireSchema(HEAD(), 'XmlFeed').length, 0);
  assert.ok(validateWireSchema({ kind: STRING }, 'XmlFeed').some((m) => /record\{…\}/.test(m)));
  assert.ok(validateWireSchema({ kind: record([]) }, 'XmlFeed').some((m) => /≥ 1 champ/.test(m)));
  assert.ok(validateWireSchema({ kind: vec(record([{ name: 'a', kind: vec(NUM, 2) }]), 4) }, 'XmlFeed')
    .some((m) => /non-feuille/.test(m)));
});

test('ENCODE — refus LOUD documenté (codec d\'ENTRÉE — précédent inverse de Form)', () => {
  assert.match(encodeXmlFeed(ITEMS(), []).encErr, /codec d'ENTRÉE/);
  assert.match(encodeFrame('XmlFeed', ITEMS(), []).encErr, /codec d'ENTRÉE/);
});

test('decodeFrame — BOM document strippé (codec TEXTE) ; vue périmée → err', () => {
  const rows = ok(decodeFrame('XmlFeed', ITEMS(), view('\u{feff}<rss><channel><item><title>b</title></item></channel></rss>')));
  assert.equal(rows[0].title, 'b');
  const src = { gen: 0 };
  const stale = emitView(src, enc.encode('<rss/>'), 0, 6);
  src.gen = 1;
  assert.match(er(decodeFrame('XmlFeed', ITEMS(), stale)).reason, /vue périmée/);
});

test('fuzz totalité — 15k documents hostiles : jamais un throw, toujours ok|err', () => {
  let a = 0x8f3e;
  const rng = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const SOUP = ['<rss>', '</rss>', '<channel>', '<item>', '</item>', '<title>', '&amp;', '&#x41;', '&bad;',
    '<![CDATA[', ']]>', '<!--', '-->', '<?pi?>', '<a b="c">', 'text', 'é', '<', '>', '"', '/', '=', '<feed>', '<entry>'];
  const SCHEMAS = [ITEMS(4), HEAD(), ITEMS(2, { fields: { '[]': { fields: { title: { required: true } } } } })];
  for (let i = 0; i < 15000; i++) {
    let s = '';
    const n = Math.floor(rng() * 24);
    for (let j = 0; j < n; j++) s += SOUP[Math.floor(rng() * SOUP.length)];
    const r = decodeXmlFeed(SCHEMAS[Math.floor(rng() * SCHEMAS.length)], view(s));
    assert.ok('ok' in r || 'err' in r);
  }
  // promotion : les strings sortent en STRINGS (bâties — entités/scratch), promoteValue idempotent
  const v = promoteValue(ok(dx(ITEMS(), RSS))).value;
  assert.equal(typeof v[0].title, 'string');
});
