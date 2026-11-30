// src/flux/editor/interp-context.test.mjs — P8a : l'automate StrScan + les contexts dans les
// interpolations. L'ORACLE ROI est métamorphique : sur toute source parse-CLEAN, les régions
// TEXTE de l'automate ≡ l'intérieur des tokens String/StrHead/StrMid/StrTail du VRAI arbre
// Lezer (le lexer est LA vérité — corpus entier + générateur seedé). La divergence \⏎ (coupe
// de frappe héritée H2-R-B/R-C) est exclue de l'oracle (sources sans \⏎) et testée à part.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StrScan, callContextAt, analyze } from './lang-service.ts';
import { textContextAt, completionsAt } from './completions.ts';
import { parseFlux } from '../lang/parse.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** l'état de l'automate au CURSEUR p = après consommation de [0,p) — la sémantique de
 * suppression (les commentaires, affaire des appelants, sont absents des sources d'oracle). */
const inTextAt = (source, pos) => {
  const scan = new StrScan();
  for (let i = 0; i < pos && i < source.length; ) i += scan.feed(source, i).consumed;
  return scan.inText();
};

// ── matrice StrScan (positions calibrées à la main) ─────────────────────────

test('P8a StrScan — matrice : texte/code/interp, échappements, quotes mixtes, imbrication', () => {
  const T = (src, pos, expected, label) => assert.equal(inTextAt(src, pos), expected, `${label} @${pos} dans ${JSON.stringify(src)}`);
  const s1 = 'x = "a{close}b"';
  T(s1, 5, true, 'après quote ouvrante');                    // |a
  T(s1, 6, true, 'avant {');                                 // a|{
  T(s1, 7, false, 'après { : CODE d’interpolation');         // {|close
  T(s1, 12, false, 'fin du code');                           // close|}
  T(s1, 13, true, 'après } : retour texte');                 // }|b
  T(s1, 14, true, 'avant quote fermante');                   // b|"
  T(s1, 15, false, 'après fermeture : code top');
  // échappements : \{ n'ouvre PAS ; \\ est un backslash littéral puis { OUVRE ; \" ne ferme pas
  T('y = "a\\{b}c"', 9, true, '\\{ échappé : toujours texte');
  T('y = "a\\\\{b}c"', 10, false, '\\\\ littéral puis { ouvre');
  T('z = "a\\"b"', 9, true, '\\" échappée : la chaîne continue');
  // single quotes (fix P8a : le lexer accepte les deux)
  T("q = 'a{f(1)}b'", 5, true, 'texte single-quote');
  T("q = 'a{f(1)}b'", 8, false, 'code dans single-quote');
  // la MÊME quote ferme : un ' dans une chaîne " est du texte
  T('m = "a\'b"', 8, true, "l'apostrophe est du texte en chaîne double");
  // imbrication : chaîne dans interp dans chaîne (2 frames)
  const s2 = '\'a{f("x{y}z")}b\'';
  const src2 = `p = ${s2}`;
  T(src2, 9, false, 'code interp niveau 1');                 // f(|"
  T(src2, 10, true, 'texte de la chaîne IMBRIQUÉE');         // "|x
  T(src2, 13, false, 'code interp niveau 2 ({y})');          // {|y
  T(src2, 15, true, 'retour texte imbriqué');                // }|z
  T(src2, 17, false, 'chaîne imbriquée fermée : code interp niveau 1');
  T(src2, 19, true, 'interp fermée : texte externe');        // }|b
  // braces INTERNES au code d'interp : seul le } d'équilibre referme
  const s3 = 'r = "v{ {a: close}.a }w"';
  T(s3, 9, false, 'code interp (record ouvert)');
  T(s3, 14, false, 'dans le record : toujours code');
  T(s3, 21, false, 'record fermé, interp encore ouverte');
  T(s3, 23, true, 'interp fermée au } d’équilibre : texte'); // }|w
  // récupération \n : TOUTE la pile vidée
  const s4 = 'a = "t{f(\nplot close';
  T(s4, 12, false, 'après \\n : re-code (récup de frappe)');
  // EOF en plein états : pas de throw, états stables
  assert.equal(inTextAt('e = "abc', 8), true, 'EOF en texte');
  assert.equal(inTextAt('e = "a{f(', 9), false, 'EOF en interp-code');
});

test('P8a StrScan — les COMMENTAIRES sont à l’automate (S1/candidat C) : quote inerte, bloc multi-ligne', () => {
  // avant S1 le saut de commentaire vivait chez les DEUX appelants, en copies divergentes, et
  // ne connaissait que `//` : une apostrophe dans un commentaire poussait un cadre de chaîne
  // FANTÔME qui basculait tout le reste du fichier en « texte » (complétion morte partout).
  const line = "// d'arbre\nplot close";
  assert.equal(inTextAt(line, line.length), false, 'apostrophe dans un // : inerte');
  const block = "/* d'arbre */ plot close";
  assert.equal(inTextAt(block, block.length), false, 'apostrophe dans un /* */ : inerte');
  const multi = "x = 1\n/* a\n   d'arbre\n   b */\nplot close";
  assert.equal(inTextAt(multi, multi.length), false, 'bloc MULTI-LIGNE traversé sans état résiduel');
  // …et une VRAIE chaîne juste après reste détectée (le saut ne mange pas la suite)
  const after = '/* c */ x = "ab';
  assert.equal(inTextAt(after, after.length), true, 'la chaîne qui suit le commentaire ouvre bien');
  // un `/*` DANS une chaîne n'ouvre aucun commentaire (l'ordre des états est le bon)
  const inStr = 'x = "a /* b" + clo';
  assert.equal(inTextAt(inStr, inStr.length), false, 'le `/*` de la chaîne n’a pas ouvert de commentaire');
  assert.equal(inTextAt(inStr, 9), true, 'et l’intérieur de la chaîne reste du texte');
  // la complétion est SUPPRIMÉE dans un commentaire de bloc, comme dans un `//`
  assert.equal(textContextAt('plot clo /* no', 14).suppressed, true, 'pas de complétion dans un bloc');
  assert.equal(textContextAt('/* c */ plot clo', 16).suppressed, false, 'et elle revient après');
});

test('P8a StrScan — divergence \\⏎ héritée (coupe de frappe) : la ligne suivante est du code', () => {
  const src = 's = "a\\\nplot clo';
  assert.equal(inTextAt(src, src.length), false, 'après \\⏎ : code (récup), MÊME si le lexer, lui, continuerait la chaîne');
  assert.equal(textContextAt(src, src.length).suppressed, false, 'complétion vivante sur la ligne suivante');
});

// ── ORACLE MÉTAMORPHIQUE : automate ≡ tokens du VRAI lexer ──────────────────
// une position p est « texte » pour le lexer ssi p ∈ (from, to-1] d'un String, ou
// p ∈ (from, to-1] d'un StrHead/StrMid/StrTail (les délimiteurs — quotes, { , } — sont
// AUX bornes : from = quote/}, to-1 = {/quote ; l'état-curseur bascule APRÈS le délimiteur).
const STR_TOKENS = new Set(['String', 'StrHead', 'StrMid', 'StrTail']);
function lexerTextPositions(source) {
  const marks = new Array(source.length + 1).fill(false);
  const cur = parseFlux(source).tree.cursor();
  do {
    if (STR_TOKENS.has(cur.name)) {
      for (let p = cur.from + 1; p <= cur.to - 1; p++) marks[p] = true;
    }
  } while (cur.next());
  return marks;
}
function assertMirror(source, label) {
  const marks = lexerTextPositions(source);
  for (let p = 0; p <= source.length; p++) {
    assert.equal(inTextAt(source, p), marks[p], `${label} @${p} ${JSON.stringify(source.slice(Math.max(0, p - 12), p + 6))}`);
  }
}

test('P8a ORACLE — le corpus entier : automate ≡ lexer position par position', () => {
  const dir = path.join(HERE, '../lang/corpus');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.flux'));
  assert.ok(files.length >= 30, `corpus présent (${files.length})`);
  let scanned = 0;
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    if (parseFlux(src).errors.length > 0) continue;          // l'oracle exige parse-clean
    if (/\\\n/.test(src)) continue;                          // divergence \⏎ documentée, testée à part
    assertMirror(src, f);
    scanned++;
  }
  assert.ok(scanned >= 25, `assez de fichiers balayés (${scanned})`);
});

test('P8a ORACLE — générateur SEMÉ de chaînes interpolées (4 graines × 60, parse-clean)', () => {
  const mulberry = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (const seed of [11, 2024, 777777, 31337]) {
    const rnd = mulberry(seed);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const textAtom = () => pick(['a', 'bc', ' ', 'é', '\\\\', '\\{', '\\"', "\\'", '}', ':', '.']);
    const codeAtom = () => pick(['close', 'volume', 'ema(close, 9)', 'f', '1 + 2', 'x']);
    const mkString = (quote, depth) => {
      let s = quote;
      const frags = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < frags; k++) {
        for (let t = 0, n = Math.floor(rnd() * 4); t < n; t++) {
          const a = textAtom();
          s += a === quote ? 'q' : a;                        // jamais la quote NUE du niveau courant
        }
        if (k < frags - 1) {
          s += '{';
          s += rnd() < 0.3 && depth < 2 ? mkString(pick(['"', "'"]), depth + 1) : codeAtom();
          if (rnd() < 0.3) s += ` + ${rnd() < 0.5 ? '{' + codeAtom() + '}' : codeAtom()}`; // braces internes ? pas une syntaxe sûre — garder simple
          s += '}';
        }
      }
      return s + quote;
    };
    let scanned = 0;
    for (let n = 0; n < 60; n++) {
      const src = `x = ${mkString(pick(['"', "'"]), 0)}\nplot close`;
      if (parseFlux(src).errors.length > 0) continue;        // les générations non-grammaticales sont écartées
      assertMirror(src, `seed ${seed} #${n}`);
      scanned++;
    }
    assert.ok(scanned >= 20, `seed ${seed} : assez de sources valides (${scanned})`);
  }
});

// ── callContextAt DANS les interpolations ───────────────────────────────────

test('P8a callContextAt — signature DANS l’interpolation ; les virgules ne fuient pas', () => {
  // le cas produit roi : un appel en cours de frappe dans une interpolation
  const c1 = callContextAt('plot ema(close, "p {sma(close, ', 31);
  assert.equal(c1?.callee, 'sma');
  assert.equal(c1?.argIndex, 1);
  // une virgule DANS l'interp (au niveau de l'interp, pas d'un appel) n'incrémente pas l'externe
  const s2 = 'plot ema(close, "a{f(1)}b", ';
  const c2 = callContextAt(s2, s2.length);
  assert.equal(c2?.callee, 'ema');
  assert.equal(c2?.argIndex, 2, 'l’argIndex externe reprend après la chaîne interpolée');
  // à L'INTÉRIEUR du texte : le cadre externe est l'appel englobant, figé à son argIndex
  const s3 = 'plot ema(close, "abc';
  const c3 = callContextAt(s3, s3.length);
  assert.equal(c3?.callee, 'ema');
  assert.equal(c3?.argIndex, 1, 'dans le texte : l’appel externe reste le contexte');
  // single-quote (fix P8a)
  const s4 = "plot fill('a{rsi(close, ";
  const c4 = callContextAt(s4, s4.length);
  assert.equal(c4?.callee, 'rsi');
  assert.equal(c4?.argIndex, 1);
  // imbriqué : appel dans une chaîne dans une interp dans une chaîne
  const s5 = 'x = "l1 {g("l2 {h(1, ';
  const c5 = callContextAt(s5, s5.length);
  assert.equal(c5?.callee, 'h');
  assert.equal(c5?.argIndex, 1);
  // récupération \n : l'appel de la ligne suivante gagne, l'interp orpheline est inerte
  const s6 = 'x = "a{f(1\nplot g(2, ';
  const c6 = callContextAt(s6, s6.length);
  assert.equal(c6?.callee, 'g');
  assert.equal(c6?.argIndex, 1);
  // un commentaire contenant une quote reste inerte
  const s7 = '// la "doc\nplot ema(close, ';
  const c7 = callContextAt(s7, s7.length);
  assert.equal(c7?.callee, 'ema');
  assert.equal(c7?.argIndex, 1);
});

// ── textContextAt / complétion DANS les interpolations ──────────────────────

test('P8a textContextAt — le code d’interpolation N’EST PAS supprimé ; le texte l’est (les 2 quotes)', () => {
  const src = 'x = "prix {clo}fin"';
  assert.equal(textContextAt(src, 8).suppressed, true, 'texte double-quote');
  const tc = textContextAt(src, 14);                         // après clo
  assert.equal(tc.suppressed, false, 'code d’interpolation : complétion vivante');
  assert.equal(tc.word, 'clo', 'le mot partiel est vu');
  assert.equal(textContextAt("y = 'ab", 7).suppressed, true, 'texte single-quote (fix P8a — avant : angle mort)');
  assert.equal(textContextAt(src, src.length).suppressed, false, 'après la chaîne : code');
  // dotReceiver dans l'interp : l'UFCS vit
  const src2 = 'x = "v {close.em';
  const tc2 = textContextAt(src2, src2.length);
  assert.equal(tc2.suppressed, false);
  assert.equal(tc2.dotReceiver, 'close');
  assert.equal(tc2.word, 'em');
});

test('P8a complétion — options VIVANTES dans l’interpolation (scope + UFCS), nulles dans le texte', () => {
  const a = analyze('plot close');
  const src = 'x = "v {clo';
  const r = completionsAt(a, src, src.length);
  assert.ok(r && r.options.some((o) => o.label === 'close'), 'le scope est proposé dans l’interp');
  const src2 = 'x = "v {close.';
  const r2 = completionsAt(a, src2, src2.length);
  assert.ok(r2 && r2.options.some((o) => o.label === 'ema'), 'l’UFCS vit dans l’interp');
  assert.ok(r2 && !r2.options.some((o) => o.label === 'renko'), 'kind-aware même dans l’interp');
  assert.equal(completionsAt(a, 'x = "val', 8), null, 'texte pur : silence');
});

test('P8a callContextAt — R-B MAJOR : AUCUN cadre fantôme ne survit aux bornes d’interpolation', () => {
  // (1) le \n tue les cadres nés dans l'interp — pas de signature fantôme SANS appel masquant
  assert.equal(callContextAt('y = "a{f(\nplot ', 15), null, 'fantôme f( mort au \\n');
  assert.equal(callContextAt('y = "a{f(1, 2\nx + 1', 19), null, 'fantôme profond (argIndex 2) mort');
  assert.equal(callContextAt('y = "a{f(\nq = 1\nw = 2', 21), null, 'mort DEUX lignes plus bas aussi');
  // (2) …en PRÉSERVANT l'appel multi-ligne top-level légitime (comportement historique)
  const multi = 'plot ema(\nclose, ';
  const cm = callContextAt(multi, multi.length);
  assert.equal(cm?.callee, 'ema', 'l’appel multi-ligne top-level survit au \\n');
  assert.equal(cm?.argIndex, 1);
  // (3) closeInterp TRONQUE : un appel interne abandonné meurt avec l'interp (le lexer ne
  // compte que les braces — `}` ferme même avec un `(` ouvert)
  const s1 = 'plot ema(close, "a{f(}b", ';
  const c1 = callContextAt(s1, s1.length);
  assert.equal(c1?.callee, 'ema', 'l’externe reprend après l’interp avortée');
  assert.equal(c1?.argIndex, 2, 'la virgule externe compte pour ema, pas pour un orphelin');
  // (4) parens déséquilibrées DANS l'interp : le tronquage par longueur auto-répare
  const s2 = 'plot ema(close, "a{)}b", ';
  const c2 = callContextAt(s2, s2.length);
  assert.equal(c2?.callee, 'ema');
  assert.equal(c2?.argIndex, 2);
  // (5) imbriqué : \n au fond de 2 niveaux — tout meurt, le top reprend
  const s3 = 'x = "a{g("b{h(\nplot ema(close, ';
  const c3 = callContextAt(s3, s3.length);
  assert.equal(c3?.callee, 'ema');
  assert.equal(c3?.argIndex, 1);
});

test('P8a callContextAt — R-D MAJOR : fermeurs EXCÉDENTAIRES en interp — jamais un trou, jamais un throw', async () => {
  const { signatureAt } = await import('./signature-help.ts');
  const a = analyze('plot close');
  // la classe du crash : ≥2 fermeurs dépilaient SOUS le plancher, closeInterp re-grandissait
  // la pile (trou undefined) → TypeError au premier .call — chaque cas doit rendre l'appel
  // EXTERNE intact, sans jeter
  for (const inner of ['))', ']]', ')))))', ')]', '} )'.replace(' ', '')]) {
    const src = `plot ema(close, "a{${inner}}b", `;
    const c = callContextAt(src, src.length);
    assert.equal(c?.callee, 'ema', `externe intact pour {${inner}}`);
    assert.equal(c?.argIndex, 2, `argIndex externe juste pour {${inner}}`);
    assert.doesNotThrow(() => signatureAt(a, src, src.length), `signatureAt ne jette pas pour {${inner}}`);
    assert.doesNotThrow(() => completionsAt(a, src, src.length), `completionsAt ne jette pas pour {${inner}}`);
  }
  // interps vides / doubles / mixtes : états sains
  const s1 = 'plot ema(close, "{}", ';
  assert.equal(callContextAt(s1, s1.length)?.argIndex, 2, 'interp vide');
  const s2 = 'plot ema(close, "{}{f(}", ';
  assert.equal(callContextAt(s2, s2.length)?.argIndex, 2, 'double interp, appel interne abandonné');
  // fermeurs excédentaires TOP-LEVEL : comportement historique (no-op sur pile vide)
  const s3 = ')) plot ema(close, ';
  assert.equal(callContextAt(s3, s3.length)?.callee, 'ema', 'fermeurs fous top-level inertes');
});
