// src/flux/editor/lang-service.test.mjs — H1 : le service de langage (le cœur sémantique).
// Matrice data-driven par fonctionnalité + loi métamorphique (préfixe-commentaire) + edges.

import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, kindAt, callContextAt, acceptsKind, nearestNames, editDistance } from './lang-service.ts';
import { PRICE, LEVEL, VOLUME, SIGNAL, NUM, LIT, COLOR, STRING, osc, QUANTITY, TOP } from '../lang/kinds.ts';
import { NAMESPACE_NAMES, NAMESPACE_MEMBER_NAMES, NAMESPACE_PARAM_SPECS } from '../lang/infer.ts';

// ── contrat consommateur : la surface de namespaces UPSTREAM que l'éditeur consomme ─
// (P3/P4 ont livré NAMESPACE_NAMES/MEMBER_NAMES/PARAM_SPECS dans infer.ts — l'éditeur les
// consomme telles quelles, zéro projection à nous ; ce test grave NOTRE contrat de lecture.)
test('H1 surface namespaces — roots + noms plats + specs plats cohérents (contrat éditeur)', () => {
  for (const ns of ['math', 'vec', 'stat', 'fmt', 'time']) assert.ok(NAMESPACE_NAMES.includes(ns), `root ${ns}`);
  // chaque nom plat `ns.m` a son spec plat, et son root est déclaré
  assert.deepEqual([...NAMESPACE_MEMBER_NAMES].sort(), Object.keys(NAMESPACE_PARAM_SPECS).sort(), 'noms ⟺ specs');
  for (const flat of NAMESPACE_MEMBER_NAMES) {
    const root = flat.split('.')[0];
    assert.ok(NAMESPACE_NAMES.includes(root), `root de ${flat}`);
    for (const s of NAMESPACE_PARAM_SPECS[flat]) assert.equal(typeof s.p, 'string', `${flat} param.p`);
  }
  // sondes ancrées : math.sqrt = 1 param alpha ; math.atan2 = 2 ; fmt.time[1] = string optionnel
  assert.equal(NAMESPACE_PARAM_SPECS['math.sqrt'].length, 1);
  assert.equal(NAMESPACE_PARAM_SPECS['math.atan2'].length, 2);
  assert.deepEqual(NAMESPACE_PARAM_SPECS['fmt.time'][1], { p: 'kind', opt: true, kindTag: 'string' });
});

const kindOf = (a, pos) => { const k = kindAt(a, pos); return k ? k.kind : null; };
const at = (src, sub, occ = 0) => { let i = -1; for (let n = 0; n <= occ; n++) i = src.indexOf(sub, i + 1); return i; };

// ── analyze : forme du POJO ─────────────────────────────────────────────────
test('H1 analyze — script valide : ok, bindings, kindIndex, summary', () => {
  const a = analyze('r = rsi(close, 14)\nplot r');
  assert.equal(a.ok, true);
  assert.equal(a.errorCount, 0);
  assert.ok(a.kindIndex.length > 0, 'kindIndex non vide');
  assert.ok(a.bindings.some((b) => b.name === 'r'), 'binding r présent');
  assert.equal(a.bindings.find((b) => b.name === 'r').kind.k, 'osc'); // rsi → osc(0,100)
});

test('H1 analyze — jamais un throw sur source cassé (contrat éditeur)', () => {
  for (const src of ['', '   ', 'plot', 'x =', 'ema(', ')(}{', 'plot @#$', 'def', 'match {']) {
    const a = analyze(src);
    assert.equal(typeof a.ok, 'boolean', src);
    assert.ok(Array.isArray(a.diagnostics), src);
  }
});

// ── diagnostics : union parse ∪ infer, triés ────────────────────────────────
test('H1 diagnostics — parse ∪ infer, triés par position', () => {
  const a = analyze('plot nope\nx = close +'); // nope = unbound (infer) ; ligne 2 = parse error
  assert.ok(a.diagnostics.length >= 2);
  for (let i = 1; i < a.diagnostics.length; i++) assert.ok(a.diagnostics[i].from >= a.diagnostics[i - 1].from, 'trié par from');
  assert.ok(a.diagnostics.some((d) => d.code === 'ErrUnbound'), 'unbound détecté');
  assert.ok(a.diagnostics.some((d) => d.code === 'ErrParse'), 'parse error détecté');
  assert.equal(a.ok, false);
});

// ── kindAt : innermost + approx ─────────────────────────────────────────────
test('H1 kindAt — le PLUS PETIT intervalle contenant pos gagne', () => {
  const src = 'x = ema(close, 20)';
  assert.equal(kindOf(analyze(src), at(src, 'close')).k, 'dim');   // close → price (dim)
  assert.equal(kindOf(analyze(src), at(src, '20')).k, 'lit');      // le littéral 20
  // sur l'ensemble ema(...) : le kind de retour d'ema = price (dim)
  assert.equal(kindOf(analyze(src), at(src, 'ema')).k, 'dim');
});

test('H1 kindAt — nœud dans un corps de def = approx', () => {
  const src = 'def band(s) = ema(s, 20)\nplot band(close)';
  const a = analyze(src);
  const inBody = a.kindIndex.find((k) => k.from >= at(src, '= ema') && k.to <= src.indexOf('\n'));
  assert.ok(inBody, 'un nœud du corps de def existe');
  assert.equal(inBody.approx, true, 'corps de def marqué approx');
  // hors def : non-approx
  const outside = a.kindIndex.find((k) => k.from >= src.indexOf('plot'));
  assert.equal(outside.approx, false);
});

// ── bindings ────────────────────────────────────────────────────────────────
test('H1 bindings — Bind + Def top-level, kind + spans + label', () => {
  const src = 'v = close\ndef f(a) = a + 1';
  const a = analyze(src);
  const v = a.bindings.find((b) => b.name === 'v');
  assert.equal(v.kind.k, 'dim'); assert.equal(v.isDef, false);
  assert.equal(src.slice(v.nameSpan.from, v.nameSpan.to), 'v');
  const f = a.bindings.find((b) => b.name === 'f');
  assert.equal(f.isDef, true);
  assert.equal(src.slice(f.nameSpan.from, f.nameSpan.to), 'f');
  assert.ok(f.label.includes('f(a)'), 'label de def = signature');
});

test('H1 bindings — déstructuration record : chaque champ lié avec son kind précis (R-E)', () => {
  const src = '{upper, middle, lower} = bollinger(close)\nplot upper';
  const a = analyze(src);
  assert.equal(a.ok, true);
  for (const name of ['upper', 'middle', 'lower']) {
    const b = a.bindings.find((x) => x.name === name);
    assert.ok(b, `binding « ${name} » présent`);
    assert.equal(b.kind.k, 'dim', `${name} : kind price attendu`);
    assert.equal(src.slice(b.nameSpan.from, b.nameSpan.to), name);
    assert.ok(b.nameSpan.from < src.indexOf('='), `${name} : span DANS le motif, pas dans la valeur`);
  }
  // champ absent du record → ⊤ (miroir infer), jamais un throw
  const bad = analyze('{upper, nope} = bollinger(close)');
  const nope = bad.bindings.find((x) => x.name === 'nope');
  assert.ok(nope, 'champ absent quand même lié (⊤)');
  assert.equal(nope.kind.k, 'top');
});

test('H1 bindings — nameSpan MOT ENTIER : un nom préfixe d’un mot-clé n’est pas mal placé (R-A A12)', () => {
  // `def de(x)` — le nom « de » ne doit PAS pointer sur le « de » de « def »
  for (const [src, name, wantAt] of [['def de(x) = x', 'de', 4], ['def ema(s) = s', 'ema', 4], ['in0 = close', 'in0', 0]]) {
    const b = analyze(src).bindings.find((x) => x.name === name);
    assert.equal(b.nameSpan.from, wantAt, `${src} : nameSpan mal placé`);
    assert.equal(src.slice(b.nameSpan.from, b.nameSpan.to), name);
  }
});

// ── inputs ───────────────────────────────────────────────────────────────────
// matrice P1 : def/lo/hi const-foldés + defSpan (cible du Bake) + name (étiquette panneau)
// bakeVals = des valeurs ATTEIGNABLES PAR LE SLIDER de ce knob (bornes registre ⊆ lo..hi
// déclarés) — la loi du bake vaut pour ce que l'overlay peut écrire ; un défaut HORS bornes
// est une ERREUR d'infer (appris ici : c'est le langage qui borne, l'overlay clamp d'abord).
const INPUTS = [
  ['n = input(14, 2..200)', { def: 14, lo: 2, hi: 200, defSlice: '14', name: 'n', bakeVals: [2, 37, 200] }],
  ['n = input(9)', { def: 9, lo: null, hi: null, defSlice: '9', name: 'n', bakeVals: [1, 37, 500] }],
  ['n = input(0 - 5)', { def: -5, lo: null, hi: null, defSlice: '0 - 5', name: 'n', bakeVals: [-3, 7] }],
  ['w = input(2.5, 0.5..9.5)', { def: 2.5, lo: 0.5, hi: 9.5, defSlice: '2.5', name: 'w', bakeVals: [0.5, 0.75, 9.5] }],
  ['plot ema(close, input(20))', { def: 20, lo: null, hi: null, defSlice: '20', name: null, bakeVals: [1, 37] }],   // niché : pas de nom
  ['def f(x) = ema(x, input(9))\nplot f(close)\nplot f(open)', { def: 9, lo: null, hi: null, defSlice: '9', name: null, bakeVals: [1, 37] }], // dans un def : 1 SITE source
];
test('H1/P1 inputs — défaut/lo/hi const-foldés + defSpan + name', () => {
  for (const [src, exp] of INPUTS) {
    const got = analyze(src).inputs;
    assert.equal(got.length, 1, src);
    const i = got[0];
    assert.deepEqual({ def: i.def, lo: i.lo, hi: i.hi }, { def: exp.def, lo: exp.lo, hi: exp.hi }, src);
    assert.equal(src.slice(i.defSpan.from, i.defSpan.to), exp.defSlice, `defSpan ${src}`);
    assert.ok(i.defSpan.from >= i.from && i.defSpan.to <= i.to, `defSpan ⊂ span ${src}`);
    assert.equal(i.name, exp.name, `name ${src}`);
  }
});

test('P1 inputs — LOI DU BAKE (métamorphique) : remplacer defSpan par un littéral ⇒ def relu ≡, reste intact', () => {
  for (const [src, exp] of INPUTS) {
    const base = analyze(src);
    const i0 = base.inputs[0];
    for (const v of exp.bakeVals) {
      const next = src.slice(0, i0.defSpan.from) + String(v) + src.slice(i0.defSpan.to);
      const a = analyze(next);
      assert.equal(a.inputs.length, base.inputs.length, `bake ${src} → ${v}`);
      assert.equal(a.inputs[0].def, v, `def relu ${src} → ${v}`);
      assert.deepEqual({ lo: a.inputs[0].lo, hi: a.inputs[0].hi, name: a.inputs[0].name },
        { lo: i0.lo, hi: i0.hi, name: i0.name }, `bornes/nom intacts ${src} → ${v}`);
      assert.equal(a.errorCount, base.errorCount, `aucune erreur introduite ${src} → ${v}`);
    }
  }
});

test('P1 inputs — plusieurs inputs : tri par position, noms distincts, defSpans disjoints', () => {
  const src = 'a = input(10)\nb = input(2.5, 0.5..9.5)\nplot ema(close, a) + b';
  const got = analyze(src).inputs;
  assert.equal(got.length, 2);
  assert.deepEqual(got.map((x) => x.name), ['a', 'b']);
  assert.ok(got[0].from < got[1].from, 'tri par from');
  assert.ok(got[0].defSpan.to <= got[1].defSpan.from, 'defSpans disjoints');
  assert.equal(src.slice(got[1].defSpan.from, got[1].defSpan.to), '2.5');
});

// ── acceptsKind : filtre/boost de complétion ────────────────────────────────
const P = (p, extra = {}) => ({ p, opt: false, ...extra });
const ACCEPT = [
  [P('any'), PRICE, true], [P('any'), SIGNAL, true],
  [P('alpha'), PRICE, true], [P('alpha'), osc(0, 100), true], [P('alpha'), STRING, false],
  [P('litNat'), NUM, true], [P('litNat'), LIT, true], [P('litNat'), PRICE, false],
  [P('kind', { kindTag: 'signal' }), SIGNAL, true], [P('kind', { kindTag: 'signal' }), PRICE, false],
  [P('kind', { kindTag: 'color' }), COLOR, true], [P('kind', { kindTag: 'color' }), NUM, false],
  [P('kind', { kindTag: 'num' }), LIT, true], [P('kind', { kindTag: 'num' }), STRING, false],
  // ★ R-B (MAJOR) : le treillis juge, pas l'égalité de sorte — LIT ≤ signal/level = safe
  // (l'infer accepte count(1,5) / renko(2)), et level REJETTE price/volume (renko(close)=ErrArg)
  [P('kind', { kindTag: 'signal' }), LIT, true],
  [P('kind', { kindTag: 'level' }), LIT, true],
  [P('kind', { kindTag: 'level' }), LEVEL, true],
  [P('kind', { kindTag: 'level' }), PRICE, false],
  [P('kind', { kindTag: 'level' }), VOLUME, false],
  // litNat/cap : positions numériques permissives (spine ≤ num = safe ; la const-ness = l'infer)
  [P('litNat'), SIGNAL, true], [P('cap'), NUM, true], [P('cap'), STRING, false],
  // R-C #3 : les cellules croisées inter-familles qu'une réécriture naïve inverserait
  [P('kind', { kindTag: 'level' }), osc(0, 100), false],  // spine ⊄ dim
  [P('kind', { kindTag: 'level' }), NUM, false],
  [P('kind', { kindTag: 'signal' }), NUM, false],          // num ⊄ signal (l'inverse est safe)
  [P('kind', { kindTag: 'num' }), SIGNAL, true],           // spine ≤ num = safe
  [P('kind', { kindTag: 'string' }), COLOR, false],
  [P('kind', { kindTag: 'color' }), STRING, false],
  // honnêteté : un kind inconnu (⊤) PASSE toujours
  [P('alpha'), TOP, true], [P('kind', { kindTag: 'signal' }), TOP, true], [P('kind', { kindTag: 'level' }), TOP, true],
];
test('H1 acceptsKind — leq par famille + jamais de faux négatif sur ⊤', () => {
  for (const [param, k, exp] of ACCEPT) assert.equal(acceptsKind(param, k), exp, `${param.p}/${param.kindTag ?? ''} vs ${k.k}`);
});

// ── callContextAt : LA matrice (scan texte robuste au code cassé) ────────────
const CALLS = [
  ['ema(', 4, 'ema', 0],
  ['ema(close', 9, 'ema', 0],                 // 1er arg en cours
  ['ema(close, ', 11, 'ema', 1],              // après la virgule
  ['ema(close, 20)', 9, 'ema', 0],            // curseur DANS le 1er arg (avant la virgule)
  ['ema(close, 20)', 11, 'ema', 1],           // curseur dans le 2e arg
  ['f(g(x), ', 5, 'g', 0],                    // appel imbriqué : dans g(
  ['f(g(x), ', 8, 'f', 1],                    // après g(x), dans le 2e arg de f
  ['ema(src: close, ', 16, 'ema', 1],         // arg étiqueté : le label n'ajoute pas de virgule
  ['fmt.cat("a,b", ', 15, 'fmt.cat', 1],      // virgule DANS une chaîne = ignorée
  ['f([1, 2], ', 10, 'f', 1],                 // virgule dans une liste [] = ignorée (cadre groupe)
  ['math.log(', 9, 'math.log', 0],            // appel de membre de namespace
  ['x = ema(close', 13, 'ema', 0],            // NON fermé (frappe en cours)
];
test('H1 callContextAt — appel + index d’argument, robuste au code cassé', () => {
  for (const [src, pos, callee, argIndex] of CALLS) {
    const cc = callContextAt(src, pos);
    assert.ok(cc, `contexte attendu pour ${JSON.stringify(src)}@${pos}`);
    assert.equal(cc.callee, callee, `callee ${JSON.stringify(src)}@${pos}`);
    assert.equal(cc.argIndex, argIndex, `argIndex ${JSON.stringify(src)}@${pos}`);
  }
});
test('H1 callContextAt — chaîne coupée au \\n : un « " » non fermé ne fausse pas les lignes suivantes (amendement H2-R-B)', () => {
  // un \n BRUT échoue la chaîne (lexer mono-ligne) et le lexer RÉCUPÈRE la ligne suivante
  // comme du code — le scanner reflète cette récupération (cas dominant en frappe), sinon
  // « mark up "note ⏎ x = ema( » n'avait AUCUN contexte d'appel sur la ligne 2
  const src = 'mark up "note\nx = ema(';
  const cc = callContextAt(src, src.length);
  assert.ok(cc, 'contexte attendu sous la chaîne non fermée');
  assert.equal(cc.callee, 'ema');
  const esc = 's = "a\\\nx = ema(';
  assert.equal(callContextAt(esc, esc.length)?.callee, 'ema', 'l’échappé \\⏎ n’avale pas le retour');
});

test('H1 callContextAt — hors appel = null (paren de groupe, top-level)', () => {
  assert.equal(callContextAt('x = (a + b)', 7), null);  // parenthèse de groupe
  assert.equal(callContextAt('x = close', 9), null);    // aucun appel
  assert.equal(callContextAt('ema(close)', 10), null);  // curseur APRÈS le ) fermant
  // R-B NIT : un chemin d'appelé MAL FORMÉ (`math.(`, `a..b(`) = groupe, pas un appel
  assert.equal(callContextAt('x = math.(', 10), null);
  assert.equal(callContextAt('x = a..b(', 9), null);
});

// ── did-you-mean ─────────────────────────────────────────────────────────────
test('H1 editDistance — borné + correct', () => {
  assert.equal(editDistance('close', 'close'), 0);
  assert.equal(editDistance('clse', 'close'), 1);
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.ok(editDistance('close', 'xyzzy', 2) > 2, 'early-out au-delà de max');
});
test('H1 nearestNames — suggère les proches, exclut l’exact, trie par distance', () => {
  assert.deepEqual(nearestNames('clse', ['close', 'open', 'high']), ['close']);
  assert.deepEqual(nearestNames('close', ['close', 'open']), []); // pas de self
  assert.ok(nearestNames('xyzzyx', ['close', 'open']).length === 0); // rien de proche
});

// ── quick-fixes ──────────────────────────────────────────────────────────────
test('H1 fixes — ErrUnbound → did-you-mean sur un host ref/builtin', () => {
  const src = 'plot clse';                    // clse ≈ close
  const a = analyze(src);
  const f = a.fixes.find((x) => x.insert === 'close');
  assert.ok(f, 'fix « close » proposé');
  assert.equal(src.slice(f.from, f.to), 'clse');
});
test('H1 fixes — ErrField → champ le plus proche du record', () => {
  const src = 'plot bollinger(close).uppr';   // uppr ≈ upper (record {upper,middle,lower})
  const a = analyze(src);
  const f = a.fixes.find((x) => x.insert === 'upper');
  assert.ok(f, 'fix « upper » proposé');
  assert.equal(src.slice(f.from, f.to), 'uppr');
});

test('H1 fixes — ErrUnbound en POSITION D’APPEL : borné au nom, jamais la slice d’appel (R-C MAJOR)', () => {
  // (1) corruption : « x = e() » — le remplacement doit viser « e » SEUL (⇒ « x = ema() »),
  // jamais « e() » entier (⇒ « x = ema », parens détruites — le bug prouvé par sonde R-C)
  {
    const src = 'x = e()';
    const a = analyze(src);
    for (const f of a.fixes) {
      assert.equal(src.slice(f.from, f.to), 'e', `le fix vise le nom seul, pas ${JSON.stringify(src.slice(f.from, f.to))}`);
    }
  }
  // (2) silent-miss : « smaa(close, 5) » — la slice d'appel entière était trop loin de tout ;
  // borné au nom, « sma » (distance 1) est proposé
  {
    const src = 'plot smaa(close, 5)';
    const a = analyze(src);
    const f = a.fixes.find((x) => x.insert === 'sma');
    assert.ok(f, 'fix « sma » proposé');
    assert.equal(src.slice(f.from, f.to), 'smaa');
  }
});

test('H1 fixes — typo de MEMBRE de namespace : « math.lg » → « math.log » (R-D)', () => {
  const src = 'x = math.lg(close)';
  const a = analyze(src);
  const f = a.fixes.find((x) => x.insert === 'math.log');
  assert.ok(f, `fix « math.log » proposé — obtenus : ${a.fixes.map((x) => x.insert).join(', ') || '(aucun)'}`);
  assert.equal(src.slice(f.from, f.to), 'math.lg');
  // et le typo de RACINE marche toujours (span = la racine seule)
  const b = analyze('x = mth.log(close)');
  assert.ok(b.fixes.some((x) => x.insert === 'math'), 'fix racine « math » proposé');
});

test('H1 fixes — host refs CANVAS dans la portée did-you-mean (R-C : sef → self)', () => {
  const src = 'on click -> dot { opacity: sef.opacity }';
  const a = analyze(src);
  const f = a.fixes.find((x) => x.insert === 'self');
  assert.ok(f, `fix « self » proposé — obtenus : ${a.fixes.map((x) => x.insert).join(', ')}`);
  assert.equal(src.slice(f.from, f.to), 'sef');
});

// ── loi métamorphique : préfixer un commentaire translate TOUT de son offset ─
test('H1 métamorphique — un commentaire préfixe translate diagnostics + kindIndex + bindings', () => {
  const prefix = '// en-tête\n';
  for (const src of ['plot rsi(close, 14)', 'x = ema(close, 20)\nplot nope', 'n = input(14, 2..200)']) {
    const base = analyze(src);
    const pre = analyze(prefix + src);
    // diagnostics : mêmes codes, décalés
    assert.deepEqual(pre.diagnostics.map((d) => [d.code, d.from - prefix.length, d.to - prefix.length]),
      base.diagnostics.map((d) => [d.code, d.from, d.to]), `diags ${src}`);
    // bindings : mêmes noms/kinds, spans décalés
    assert.deepEqual(pre.bindings.map((b) => [b.name, showK(b.kind), b.nameSpan.from - prefix.length]),
      base.bindings.map((b) => [b.name, showK(b.kind), b.nameSpan.from]), `bindings ${src}`);
    // kindIndex : mêmes kinds/largeurs, spans décalés (échantillon = les 5 plus étroits)
    const ki = (an, off) => an.kindIndex.slice(0, 5).map((k) => [k.kind.k, k.to - k.from, k.from - off]);
    assert.deepEqual(ki(pre, prefix.length), ki(base, 0), `kindIndex ${src}`);
    // inputs : décalés
    assert.deepEqual(pre.inputs.map((x) => [x.def, x.lo, x.hi, x.from - prefix.length]),
      base.inputs.map((x) => [x.def, x.lo, x.hi, x.from]), `inputs ${src}`);
    assert.equal(pre.maxLen, base.maxLen, `maxLen ${src}`);
  }
});
function showK(k) { return k.k + (k.k === 'osc' ? `(${k.lo},${k.hi})` : ''); }
