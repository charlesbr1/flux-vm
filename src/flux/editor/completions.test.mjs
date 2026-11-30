// src/flux/editor/completions.test.mjs — H2 : la complétion kind-aware.
// Matrices data-driven : contexte texte / membre par nom / membre par kind (expr) /
// namespace / tête de statement / boost par argument / suppression / métamorphique.

import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from './lang-service.ts';
import { textContextAt, completionsAt } from './completions.ts';

const labels = (r) => (r ? r.options.map((o) => o.label) : []);
const opt = (r, label) => r?.options.find((o) => o.label === label) ?? null;
/** complète à la FIN de `src` (le cas d'usage : frappe en cours) */
const complete = (src) => completionsAt(analyze(src), src, src.length);

// ── textContextAt : la matrice du scanner ───────────────────────────────────
const TC = [
  // [source, attendu partiel]
  ['plot clo', { suppressed: false, word: 'clo', dotReceiver: null, atStmtHead: false }],
  ['plo', { suppressed: false, word: 'plo', dotReceiver: null, atStmtHead: true }],
  ['  plo', { suppressed: false, word: 'plo', atStmtHead: true }],
  ['x = close.', { suppressed: false, word: '', dotReceiver: 'close' }],
  ['x = close.e', { suppressed: false, word: 'e', dotReceiver: 'close' }],
  ['x = a.b.', { suppressed: false, dotReceiver: 'a.b' }],
  ['x = macd(close).', { suppressed: false, dotReceiver: null }],       // expr-dot : routé par kind
  ['x = xs[0].', { suppressed: false, dotReceiver: null }],             // idem après ]
  ['x = 1.', { suppressed: true }],                                     // décimal en frappe
  ['x = 12', { suppressed: true }],                                     // dans un littéral numérique
  ['x = + .', { suppressed: true }],                                    // point orphelin
  ['s = "dans une cha', { suppressed: true }],                          // chaîne ouverte
  ['// commen', { suppressed: true }],                                  // commentaire
  ['s = "a" ', { suppressed: false }],                                  // APRÈS la chaîne fermée
  // R-B MAJOR : les chaînes Flux sont MONO-LIGNE (lexer) — un « " » non fermé ne supprime
  // JAMAIS les lignes suivantes ; l'échappé \⏎ n'avale pas le retour non plus
  ['mark up "note\nplot clo', { suppressed: false, word: 'clo' }],
  ['s = "a\\\nplot clo', { suppressed: false, word: 'clo' }],
];
test('H2 textContextAt — matrice du scanner (chaînes/commentaires/nombres/points)', () => {
  for (const [src, exp] of TC) {
    const got = textContextAt(src, src.length);
    for (const [k, v] of Object.entries(exp)) assert.deepEqual(got[k], v, `${JSON.stringify(src)} .${k}`);
  }
});

// ── membre par NOM (host ref / binding) — le kind filtre l'UFCS ─────────────
test('H2 membre — close. : UFCS filtré par kind (ema oui, renko non), jamais la liste générale', () => {
  const r = complete('x = close.');
  const ls = labels(r);
  assert.ok(ls.includes('ema'), 'ema (α accepte price)');
  assert.ok(ls.includes('rsi'), 'rsi (α accepte price)');
  assert.ok(!ls.includes('renko'), 'renko exclu (1er param level, price rejeté)');
  assert.ok(!ls.includes('plot'), 'pas de verbe de statement après un point');
  assert.ok(!ls.includes('close'), 'pas de host ref après un point');
  assert.equal(r.options.filter((o) => o.type === 'property').length, 0, 'price ≠ record : ZÉRO champ (R-B)');
});

test('H2 membre — binding record : b. offre les CHAMPS avec leur kind', () => {
  const r = complete('b = macd(close)\nc = b.');
  for (const f of ['macd', 'signal', 'hist']) {
    const o = opt(r, f);
    assert.ok(o, `champ ${f}`);
    assert.equal(o.type, 'property');
  }
});

test('H2 membre — bar. offre le champ i (host ref record)', () => {
  const r = complete('x = bar.');
  assert.ok(opt(r, 'i'), 'champ i');
});

test('H2 membre — EXPR-dot : macd(close). offre les champs via kindAt (analyse fraîche)', () => {
  const r = complete('x = macd(close).');
  for (const f of ['macd', 'signal', 'hist']) assert.ok(opt(r, f), `champ ${f}`);
});

test('H2 membre — analyse PÉRIMÉE après expr-dot : null (dégradation honnête, jamais la liste générale)', () => {
  const a = analyze('x = close');                            // analyse d'un AUTRE source
  const live = 'x = macd(close).';
  const r = completionsAt(a, live, live.length);
  assert.equal(r, null);
});

test('H2 membre — param de def (corps instancié) : s.em| offre l’UFCS du kind d’appel (R-A)', () => {
  // source VALIDE (l'UFCS `s.ema(9)` parse) ; le corps du def APPELÉ est annoté (dernière
  // instanciation : s = price) ⇒ kindOfName échoue (pas top-level) mais le REPLI kindAt mord.
  const src = 'def band(s) = s.ema(9)\nplot band(close)';
  const at = src.indexOf('.ema') + 3;                        // curseur au milieu de « em| »
  const r = completionsAt(analyze(src), src, at);
  assert.ok(r, 'complétion en corps de def');
  assert.ok(r.options.some((o) => o.label === 'ema'), 'ema offert (α accepte price instancié)');
  assert.ok(!r.options.some((o) => o.label === 'renko'), 'renko exclu (level rejette price)');
});

// ── namespace ────────────────────────────────────────────────────────────────
test('H2 namespace — math. offre ses membres boostés avec signature courte', () => {
  const r = complete('x = math.');
  const log = opt(r, 'log');
  assert.ok(log, 'math.log présent');
  assert.equal(log.type, 'function');
  assert.ok((log.boost ?? 0) >= 3, 'membre de namespace boosté');
  assert.ok(opt(r, 'atan2'), 'atan2 présent');
});

test('H2 namespace — time. : membres ns PRIORITAIRES (time est aussi un host ref)', () => {
  const r = complete('x = time.');
  const days = opt(r, 'days');
  assert.ok(days, 'time.days présent');
  assert.ok((days.boost ?? 0) >= 3);
});

// ── tête de statement (§10.1 : la découvrabilité de plot) ───────────────────
test('H2 tête de statement — les verbes proposés et boostés ; pas en milieu d’expression', () => {
  const head = complete('');
  for (const kw of ['plot', 'def', 'mark', 'alert']) {
    const o = opt(head, kw);
    assert.ok(o, `${kw} en tête`);
    assert.ok((o.boost ?? 0) >= 4, `${kw} boosté`);
  }
  const mid = complete('plot ');
  assert.equal(opt(mid, 'plot'), null, 'plot absent en milieu de statement (mot-clé de tête)');
  assert.ok(opt(mid, 'close'), 'les valeurs restent offertes');
  assert.ok(opt(mid, 'if'), 'les mots-expression restent offerts');
});

test('H2 tête de statement — 2e ligne (après \\n) = tête à nouveau', () => {
  const r = complete('x = close\n');
  assert.ok(opt(r, 'plot'));
});

// ── boost par argument (le kind du param actif) ─────────────────────────────
test('H2 boost — dans count( : un binding signal monte, un binding price descend', () => {
  const src = 's = close > open\np = close\nx = count(';
  const r = complete(src);
  const sig = opt(r, 's'), price = opt(r, 'p');
  assert.ok(sig && price, 'les deux bindings offerts (jamais cachés)');
  assert.ok((sig.boost ?? 0) > (price.boost ?? 0), `boost signal (${sig.boost}) > price (${price.boost})`);
});

// ── suppression ──────────────────────────────────────────────────────────────
test('H2 suppression — chaîne / commentaire / nombre → null', () => {
  for (const src of ['m = mark close > open "sur', '// une note pl', 'x = 42']) {
    assert.equal(complete(src), null, JSON.stringify(src));
  }
});

// ── dedupe : time (host ref) ∪ time (namespace) = UNE option ────────────────
test('H2 dedupe — « time » apparaît une seule fois dans la liste générale', () => {
  const r = complete('plot ');
  assert.equal(r.options.filter((o) => o.label === 'time').length, 1);
});

// ── métamorphique : préfixe-commentaire ─────────────────────────────────────
test('H2 métamorphique — un commentaire préfixe translate from, mêmes options', () => {
  const prefix = '// en-tête\n';
  for (const src of ['x = close.', 'x = math.', 'plot ']) {
    const base = complete(src);
    const pre = completionsAt(analyze(prefix + src), prefix + src, (prefix + src).length);
    assert.equal(pre.from - prefix.length, base.from, `from ${src}`);
    assert.deepEqual(labels(pre).sort(), labels(base).sort(), `options ${src}`);
  }
});

// ── jamais un throw (mini-fuzz positions × sources) ─────────────────────────
test('H2 robustesse — completionsAt ne jette jamais (toutes positions, sources cassées)', () => {
  const SRCS = ['', 'x = ', 'x = close.', 'plot ema(close, ', '"', '// c', 'x = macd(close).', 'def f(a) = a.', '{a, b} = macd(close)\na.'];
  for (const src of SRCS) {
    const a = analyze(src);
    for (let p = 0; p <= src.length; p++) completionsAt(a, src, p);   // ne doit pas jeter
  }
  assert.ok(true);
});

test('batch-C UFCS — après `.` sur une série : le prélude math est offert (avec les kernels)', () => {
  const src = 'x = close.';
  const r = completionsAt(analyze(src), src, src.length);
  assert.ok(r !== null, 'complétions présentes après le point');
  const labels = r.options.map((o) => o.label);
  assert.ok(labels.includes('abs'), `abs offert — vu ${labels.filter((l) => /^a/.test(l)).join(',')}`);
  assert.ok(labels.includes('log') && labels.includes('atan2'), 'log/atan2 offerts (les 15 scalaires)');
  assert.ok(labels.includes('rsi'), 'les kernels restent offerts (pré-existant)');
});

test('rc3 F-6 — complétions : un ns du prélude SHADOWÉ n’offre plus ses membres ni son option namespace (info fausse) ; non-shadowé, membres boostés avec signature', () => {
  const shadowed = complete('agg = 3\nplot agg.');
  // le `sum` restant est le VERBE TABLE en UFCS (agg = num — l'aide RÉELLE) : c'est son
  // detail builtin qui le prouve ; hier le prélude répondait « (acc, x) » par-dessus
  assert.equal(opt(shadowed, 'sum')?.detail, '(α, n)');
  assert.ok(!labels(shadowed).includes('lowest') || opt(shadowed, 'lowest')?.detail !== '(acc, x)', 'plus aucune fiche du prélude sous shadow');
  const top = complete('order = 1\nx = or');
  assert.ok(!top.options.some((o) => o.label === 'order' && o.type === 'namespace'), 'order lié ⇒ pas l’option namespace');
  const sane = complete('plot order.');
  assert.equal(opt(sane, 'by')?.detail, '(p)'); // c-1 LOW-6 : noms source
  assert.ok(labels(sane).slice(0, 6).join(' ').includes('then'), 'membres boostés en tête');
});

test('c-4 F-3/F-4 — complétions : le prélude vit AVANT un bind qui le shadow (séquentiel) ; un record TYPE homonyme shadow partout', () => {
  const before = 'y = agg.';
  const r = completionsAt(analyze(before + '\nagg = 3'), before + '\nagg = 3', before.length);
  assert.ok(r !== null && r.options.some((o) => o.label === 'sum' && o.detail === '(acc, x)'), 'avant le bind : le prélude répond');
  const r2 = complete('record agg { a: num }\nplot agg.');
  assert.ok(!(r2?.options ?? []).some((o) => o.detail === '(acc, x)'), 'type homonyme ⇒ plus de fiche prélude');
});

test('c18-LOW (jumeau b31-F-3) — après « V8. » d\'un VARIANT : SES ctors, jamais les builtins UFCS que le langage refusera', () => {
  const r = complete('variant V8 { A8(a: num) | B8 }\nx = V8.');
  const ls = (r?.options ?? []).map((o) => o.label);
  assert.ok(ls.includes('A8') && ls.includes('B8'), `les ctors proposés — vu ${ls.slice(0, 8).join(',')}`);
  assert.ok(!ls.includes('rsi') && !ls.includes('sma') && ls.length <= 4, `jamais les builtins (« constructeur inconnu » au langage) — vu ${ls.length} options`);
});

test('b34-F-2/F-3 ≡ c20-F-3 — la branche variant DÉCIDE toujours : récupération = null (jamais le repli 132-builtins), hoisting = SES ctors (le langage hoiste, prouvé VAL)', () => {
  // récupération : la décl englobe pos (variant non fermé / vide) ⇒ null
  const r1 = complete('variant V8 {\nx = V8.');
  assert.equal(r1, null, `variant non fermé : null — vu ${JSON.stringify(r1?.options?.slice(0, 3))}`);
  assert.equal(complete('variant V8 { }\nx = V8.'), null, 'variant vide : null');
  // hoisting : quand la décl SURVIT au parse elle sert ses ctors quel que soit l'ordre —
  // mais une ligne courante à POINT PENDANT détruit la décl-après (récupération :
  // stmts = Bind[0,18] sans VariantDecl, mesuré) : rien à servir, le repli générique
  // pré-existant s'applique (PRE0 ≡ PRE ≡ HEAD — hors périmètre, sonde rb34/p4).
  // Le cas ATTEIGNABLE (décl avant, curseur après) est épinglé par la cellule c18-LOW.
  const src2 = 'x = V8.\nvariant V8 { A8(a: num) | B8 }';
  const r2 = completionsAt(analyze(src2), src2, 'x = V8.'.length);
  assert.ok(!analyze(src2).program.stmts.some((s) => s.kind === 'VariantDecl'), 'précondition : la récupération détruit la décl (si ceci casse, servir les ctors ici)');
  assert.ok(r2 !== null, 'le repli générique pré-existant (≡ PRE0/PRE)');
});

test('b36-F-2 (HIGH, supersède b35-F-2) — la redéclaration homonyme est REFUSÉE au langage (valeur fausse : tags par-décl) ; la surface suit FIRST-WINS : la 1re décl sert, jamais le cumul', () => {
  const src9 = 'variant V8 { A8 }\nvariant V8 { B8(b: num) }\nx = V8.';
  const r = complete(src9);
  const ls = (r?.options ?? []).map((o) => o.label);
  assert.ok(ls.includes('A8') && !ls.includes('B8') && ls.length <= 2, `first-wins : A8 seul — vu ${ls.slice(0, 6).join(',')}`);
  const a9 = analyze('variant V8 { A8 }\nvariant V8 { B8(b: num) }\nplot 1 + close * 0');
  assert.ok(a9.diagnostics.some((d) => d.severity === 'error' && d.message.includes('déjà déclaré')), 'le langage REFUSE la redéclaration');
});

test('b36-F-4 — la GARDE du gate de fraîcheur (5e récidive close) : analyse PÉRIMÉE ⇒ service par NOM sans test de récupération (des spans figés qui englobent pos ne rendent jamais null)', () => {
  const a = analyze('variant V8 { A8(a: num) | B8 }\nplot 1 + close * 0'); // décl span ⊃ [0, ~29]
  const live = 'x = V8.\n// source ÉDITÉE (≠ analysis.source)';
  const r = completionsAt(a, live, 7); // pos 7 ∈ le span FIGÉ de la décl — freshVd doit l'ignorer
  const ls = (r?.options ?? []).map((o) => o.label);
  assert.ok(ls.includes('A8') && ls.includes('B8'), `périmée : service par nom — vu ${ls.slice(0, 4).join(',')}`);
});

test('b37-F-2/c23-F-2 — GARDE du hunk récupération-sur-vd0 : pos dans une décl REFUSÉE plus bas ⇒ les ctors de la décl PROPRIÉTAIRE servent (jamais null, jamais la refusée)', () => {
  const src = 'variant V8 { A8(a: num) }\nvariant V8 { B8';
  const r = completionsAt(analyze(src + '\nx = V8.'), src + '\nx = V8.', (src + '\nx = V8.').length);
  const ls = (r?.options ?? []).map((o) => o.label);
  assert.ok(ls.includes('A8') && !ls.includes('B8'), `vd0 sert — vu ${ls.slice(0, 4).join(',')}`);
});

test('b38-F-2 ≡ c24-F-4 — les 3 lecteurs de ctors FANTÔMES suivent first-wins : un ctor « order » d\'une redécl REFUSÉE ne tue plus le prélude ; GARDE remH réelle', () => {
  const src = 'variant V8 { A8 }\nvariant V8 { order }\nx = order.';
  const r = complete(src);
  assert.ok((r?.options ?? []).some((o) => o.label === 'by'), 'le prélude order.* VIT (le ctor fantôme est mort)');
});

test('c25-F-4 (L1/L3) × b40-F-2 (remFT) — INTER-familles : le variant MORT ne sert RIEN et la branche DÉCIDE (null, jamais le repli builtin) ; le prélude VIT', () => {
  // L3 + remFT : record/type possèdent le nom ⇒ null honnête — v25 tombait au repli
  // builtin (132 options TOUTES refusées par le langage, 4e résurgence)
  assert.equal(complete('record V8 { a9: num }\nvariant V8 { Zz9(p: num) }\nx = V8.'), null);
  assert.equal(complete('type V8 = num\nvariant V8 { Zz9(p: num) }\nx = V8.'), null);
  assert.equal(complete('record V8 { a9: num }\nx = V8.'), null); // un nom de TYPE n'est pas une valeur
  // L1 : redécl INTER-familles — le prélude order.* VIT (la cellule v24 était intra)
  const r = complete('record Zk { a9: num }\nvariant Zk { order }\nplot vec.sortBy([3, 1], order.');
  assert.ok((r?.options ?? []).some((o) => o.label === 'by'), 'le prélude VIT sous redécl inter-familles');
  // CTRL : variant PROPRIÉTAIRE ⇒ ses ctors ; les récepteurs-VALEUR inchangés
  assert.deepEqual((complete('variant V8 { A8(a: num) | B8 }\nx = V8.')?.options ?? []).map((o) => o.label), ['A8', 'B8']);
  assert.ok((complete('v9 = [1, 2]\nx = v9.')?.options ?? []).some((o) => o.label === 'map'), 'UFCS valeur intact');
});

test('b41-F-1 ≡ c27-F-1 (fixFT) — une décl de TYPE ne shadow NI le namespace de valeur NI une liaison homonyme : ce que le langage ACCEPTE, la complétion le sert ; le null reste pour le pur fantôme', () => {
  // le NAMESPACE vit (record math + math.abs(close) COMPILE) — le return-sec jetait les options déjà collectées
  assert.ok((complete('record math { a9: num }\nplot math.abs(close)\nx = math.')?.options ?? []).some((o) => o.label === 'log'), 'ns math servi');
  assert.ok((complete('record vec { a9: num }\nx = vec.')?.options ?? []).some((o) => o.label === 'sortBy'), 'ns vec servi');
  // une LIAISON-VALEUR homonyme vit (V8.map(...) COMPILE — VAL:2,2 prouvé par c-27)
  assert.ok((complete('record V8 { a9: num }\nV8 = [1, 2]\nx = V8.')?.options ?? []).some((o) => o.label === 'map'), 'UFCS de la liaison servi');
  assert.ok((complete('record close { a9: num }\nx = close.')?.options ?? []).some((o) => o.label === 'bollinger'), 'host-ref servi');
  // les 4 PAIEMENTS remFT restent null : record seul / type seul / variant MORT / def homonyme (⊤, pas une valeur v1)
  assert.equal(complete('record V8 { a9: num }\nx = V8.'), null);
  assert.equal(complete('type V8 = num\nx = V8.'), null);
  assert.equal(complete('record V8 { a9: num }\nvariant V8 { Zz9(p: num) }\nx = V8.'), null);
  assert.equal(complete('record W7 { a9: num }\ndef W7(x9) = x9\nx = W7.'), null);
});

test('b42-F-1 (remW1) — la porte sert les options COLLECTÉES SEULES et RETOURNE : jamais le repli UFCS des 132 (listes ENTIÈRES épinglées — la troncature des sondes est ce qui a laissé passer la classe)', () => {
  const labels = (src) => (complete(src)?.options ?? []).map((o) => o.label);
  const l1 = labels('record math { a9: num }\nplot math.abs(close)\nx = math.');
  assert.equal(l1.length, 15, `math. sous record math : 15 membres ns SEULS — vu ${l1.length}`);
  assert.ok(!l1.includes('accumulativeSwingIndex') && !l1.includes('sma'), 'zéro junk UFCS (math.sma est ErrUnbound au langage)');
  const l2 = labels('record vec { a9: num }\nx = vec.');
  assert.equal(l2.length, 22, `vec. sous record vec : 22 membres ns SEULS — vu ${l2.length}`);
  assert.ok(!l2.includes('accumulativeSwingIndex'), 'zéro junk');
});

test('c28-F-1/F-2 (fixNS/fixED) — les 6 ns OMBRABLES (SSOT SHADOWABLE_NS_NAMES) cèdent aux surfaces quand le langage les cède ; les non-ombrables et les ns sans décl sont INCHANGÉS', () => {
  // cédés par décl de TYPE ⇒ null (le langage refuse Set.of ici : « Set » est une fonction)
  assert.equal(complete('record Set { a9: num }\nx = Set.'), null);
  assert.equal(complete('type color = num\nx = color.'), null);
  // cédé par LIAISON ⇒ l'UFCS de la VALEUR (Map.map légal), jamais les membres ns
  const lm = (complete('Map = [1.0, 2.0]\nx = Map.')?.options ?? []).map((o) => o.label);
  assert.ok(lm.includes('map') && !lm.includes('of'), `liaison Map : UFCS servi, « of » mort — vu ${lm.slice(0, 6).join(',')}`);
  // cédé par VARIANT propriétaire ⇒ ses ctors seuls
  assert.deepEqual((complete('variant Map { Zz9(p: num) }\nx = Map.')?.options ?? []).map((o) => o.label), ['Zz9']);
  // contrôles : sans décl le ns ombrable vit (liste entière) ; non-ombrable jamais cédé
  assert.ok(((complete('x = Set.')?.options ?? []).map((o) => o.label)).includes('of'), 'Set. sans décl sert of');
  assert.ok(((complete('record math { a9: num }\nx = math.')?.options ?? []).length) === 15, 'math jamais cédé (non-ombrable)');
});
