// scripts/flux-syntax-audit.mjs — DESIGN-flux-syntax-refinements : les preuves empiriques.
// (1) état actuel des candidats A-G (parse/infer) ; (2) régénération Lezer 0-conflit sur les
// variantes de grammaire encore À L'ÉTUDE ; (3) instanciation RUNTIME des parsers patchés — en
// LOCKSTEP parser+terms+tokens (ajouter un token décale les ids ⇒ le tokenizer externe doit
// importer les terms régénérés, exactement ce que la gate de fraîcheur garantit en repo).
//
// ÉTAT DU CHANTIER (le script suit les tranches) : la tranche S1 a LIVRÉ B (séparateurs) et
// C (commentaires de bloc) — leurs sondes §1 disent donc « OK », et leur couverture vit
// désormais dans src/flux/lang/lexer-refinements.test.mjs (matrice de bornes + lois L1/L2/L3)
// et dans le corpus 34-lexer-refinements.flux. Leurs expériences de patch ont été retirées
// d'ici : la grammaire les PORTE, il n'y a plus rien à simuler.
// Run : node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/flux-syntax-audit.mjs
import { buildParserFile } from '@lezer/generator';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';

const dir = fileURLToPath(new URL('./', import.meta.url));
const gdir = fileURLToPath(new URL('../src/flux/lang/grammar/', import.meta.url));
const base = readFileSync(gdir + 'flux.grammar', 'utf8');
const NL = String.fromCharCode(92) + 'n'; // « \n » littéral (2 chars), sans piège d'escaping

console.log('── 1. état ACTUEL (parse/infer) ──');
function probe(label, src) {
  const { tree, errors } = parseFlux(src);
  if (errors.length) { console.log(label.padEnd(34), 'PARSE-ERR (absent aujourd’hui)'); return; }
  const errs = inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
  console.log(label.padEnd(34), errs.length === 0 ? 'OK (0 diag)' : `INFER-ERR [${errs[0].code}]`);
}
probe('A  for { } [LIVRÉ S2]', 'for c in window(close, 3) { dot { at: (bar.i, c) } }'); // (l'ancienne sonde vivait dans un hook de representation, contexte où un `for` n'a JAMAIS parsé — flèche comprise)
probe('D  garde de match [LIVRÉ S3]', 'variant T { A | B }\nplot match T.A { A if close > 0 -> 1\nA -> 2\nB -> 3 }');
probe('E  or-pattern [LIVRÉ S3]', 'variant T { A | B | C }\nplot match T.A { A | B -> 1\nC -> 2 }');
probe('F  nesting profond', 'variant P { Pt(x: num, y: num) }\nvariant W { Some(p: P) | None }\nplot match W.None { Some(Pt(x, y)) -> x\nNone -> 0 }');
probe('G  && alias', 'plot (close > 0 && close < 1e9) ? 1 : 0');
probe('B  1_000_000 [LIVRÉ S1]', 'plot close * 1_000');
probe('C  /* */ [LIVRÉ S1]', '/* c */\nplot close');
probe('C  bloc mi-ligne [LIVRÉ S1]', 'x = close /* mid */ + open\nplot x');
probe('fait: lambda paren-less', 'plot map([1, 2, 3], x -> x + 1)[0]');
probe('fait: placeholder _', 'plot map([1, 2, 3], _ + 1)[0]');
probe('fait: BlockExpr corps de def', 'def z(x) = { m = sma(x, 20)\n(x - m) / stdev(x, 20) }\nplot z(close)');

const PATCH = {
  F: (g) => g.replace('CtorPat { Ident "(" (Ident ("," Ident)*)? ")" }', 'CtorPat { Ident "(" (pattern ("," pattern)*)? ")" }'),
};

console.log('\n── 2. régénération Lezer (warn→throw = gate 0-conflit) ──');
const built = {};
for (const [k, patch] of [['baseline', (g) => g], ...Object.entries(PATCH)]) {
  try {
    built[k] = buildParserFile(patch(base), { fileName: 'flux.grammar', moduleStyle: 'es', warn: (m) => { throw new Error(m); } });
    console.log(String(k).padEnd(10), '0-CONFLIT ✅');
  } catch (e) { console.log(String(k).padEnd(10), '❌', String(e.message ?? e).slice(0, 160)); }
}

console.log('\n── 3. runtime des parsers patchés (lockstep parser+terms+tokens) ──');
const tmp = [];
async function runtime(key, cases) {
  const { parser, terms } = built[key];
  const t = `${dir}_syntaxaudit-terms-${key}.js`, k = `${dir}_syntaxaudit-tokens-${key}.ts`, p = `${dir}_syntaxaudit-parser-${key}.js`;
  writeFileSync(t, terms);
  writeFileSync(k, readFileSync(gdir + 'tokens.ts', 'utf8').replace(/\.\/flux-parser\.terms\.js/g, `./_syntaxaudit-terms-${key}.js`));
  writeFileSync(p, parser.replaceAll('from "./tokens"', `from "./_syntaxaudit-tokens-${key}.ts"`));
  tmp.push(t, k, p);
  const { parser: P } = await import(p);
  for (const [name, src, expectErr] of cases) {
    let errs = 0; P.parse(src).cursor().iterate((n) => { if (n.type.isError) errs++; });
    console.log(`${key} · ${name}`.padEnd(46), errs === 0 ? 'CLEAN' : `${errs} err`, (expectErr ? errs > 0 : errs === 0) ? '✅' : '❌ INATTENDU');
  }
}
for (const f of tmp) rmSync(f, { force: true });
console.log('\n(A/B/C/D/E sont LIVRÉS (S1-S3) : leurs formes vivent dans la grammaire et leurs lois');
console.log(' dans lexer-refinements / comprehension / match-guards.test.mjs. Seul F reste à l\'étude — sa');
console.log(' variante régénère toujours 0-conflit ci-dessus, et son coût reste le moteur matriciel (§3-F).');
