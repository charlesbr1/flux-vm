// src/flux/editor/cone.test.mjs — P4 : le cône typable (matrice + LOIS métamorphiques).
// LOIS : (L1 soundness) cône ≠ null ⇒ analyze(cône).ok — la garantie que le gate de preview
// ne se replie jamais sur un cône construit ici ; (L2 subset) chaque slice gardée est
// VERBATIM dans le source ; (L4 totalité) analyse saine ⇒ tout gardé ; (L5 idempotence)
// cône(cône) = tout gardé. + fuzz SEEDÉ : casser 1 statement au hasard dans le corpus.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coneOf } from './cone.ts';
import { analyze } from './lang-service.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const corpus = fs.readdirSync(path.join(HERE, '../lang/corpus')).filter((f) => f.endsWith('.flux'))
  .map((f) => [f, fs.readFileSync(path.join(HERE, '../lang/corpus', f), 'utf8')]);

/** LOIS communes sur un cône NON-nul. */
function LAWS(name, src, cone) {
  const ca = analyze(cone.source);
  assert.equal(ca.ok, true, `L1 soundness ${name} : le cône re-analyse SAIN\n---\n${cone.source}\n---\n${ca.diagnostics.map((d) => d.code).join(',')}`);
  for (const line of cone.source.split('\n')) {
    if (line.trim() === '') continue;
    assert.ok(src.includes(line), `L2 subset ${name} : slice verbatim ${JSON.stringify(line.slice(0, 40))}`);
  }
  const again = coneOf(ca);
  assert.ok(again && again.kept === again.total, `L5 idempotence ${name} : cône(cône) = tout gardé`);
}

// ── matrice ──────────────────────────────────────────────────────────────────

test('P4 cône — erreur en TÊTE / MILIEU / QUEUE : les statements sains restent', () => {
  const M = [
    // [source, keptAttendus (sous-chaînes), droppedAttendus]
    ['x = nope(1)\na = ema(close, 9)\nplot a', ['a = ema', 'plot a'], ['x']],
    ['a = ema(close, 9)\nx = nope(1)\nplot a', ['a = ema', 'plot a'], ['x']],
    ['a = ema(close, 9)\nplot a\nx = nope(1)', ['a = ema', 'plot a'], ['x']],
  ];
  for (const [src, wants, dropped] of M) {
    const a = analyze(src);
    assert.equal(a.ok, false, `sanity : ${src} est cassé`);
    const cone = coneOf(a);
    assert.ok(cone, src);
    for (const w of wants) assert.ok(cone.source.includes(w), `${src} garde ${w}`);
    assert.deepEqual(cone.dropped, dropped, src);
    assert.equal(cone.kept, 2);
    assert.equal(cone.total, 3);
    LAWS(src, src, cone);
  }
});

test('P4 cône — fermeture TRANSITIVE : qui référence un nom cassé tombe (point fixe à 2 niveaux)', () => {
  const src = 'n = nope(1)\nm = n + 1\nplot m\nplot close';
  const a = analyze(src);
  const cone = coneOf(a);
  assert.ok(cone);
  assert.equal(cone.kept, 1, 'seul `plot close` survit');
  assert.equal(cone.source, 'plot close');
  assert.deepEqual(cone.dropped, ['m', 'n'], 'n (cassé) + m (transitif)');
  LAWS('transitif', src, cone);
});

test('P4 cône — DIAMANT : la branche cassée tombe, la branche saine vit', () => {
  const src = 'x = nope(1)\nb = x + 1\nc = ema(close, 9)\nplot b\nplot c';
  const cone = coneOf(analyze(src));
  assert.ok(cone);
  assert.equal(cone.source, 'c = ema(close, 9)\nplot c');
  LAWS('diamant', src, cone);
});

test('P4 cône — FRAGMENTS en cours de frappe (le cas UX roi) : tout le complet reste, quel que soit le fragment', () => {
  // matrice R-A : `def f(`/`plot a {` n'émettent qu'un ErrParse ZÉRO-LARGEUR pile à la fin
  // du statement — l'attache inclusive est la seule qui les retire (sinon gate→repli)
  for (const frag of ['pl', 'plot (', 'x = ema(', 'plot a {', 'x = "abc', 'def f(', 'q =']) {
    const src = `a = ema(close, 9)\nplot a\n${frag}`;
    const a = analyze(src);
    if (a.ok) continue;                                      // un fragment qui parse (improbable)
    const cone = coneOf(a);
    assert.ok(cone, `cône existe pour ${JSON.stringify(frag)}`);
    assert.equal(cone.source, 'a = ema(close, 9)\nplot a', `complets seuls pour ${JSON.stringify(frag)}`);
    LAWS(`fragment ${frag}`, src, cone);
  }
});

test('P4 cône — TOUT cassé → null ; plus AUCUN sink survivant → null', () => {
  assert.equal(coneOf(analyze('x = nope(1)\nplot x')), null, 'tout tombe (transitif)');
  assert.equal(coneOf(analyze('a = ema(close, 9)\nplot nope(a)')), null, 'le seul sink est cassé');
  assert.equal(coneOf(analyze('')), null, 'vide');
});

test('P4 cône — les WARNINGS ne retirent JAMAIS un statement', () => {
  // un source avec warning mais zéro erreur est SAIN (ok=true) : coneOf est TOTAL (L4)
  const src = 'a = ema(close, 9)\nplot a';
  const a = analyze(src);
  assert.equal(a.ok, true);
  const cone = coneOf(a);
  assert.ok(cone && cone.kept === cone.total, 'L4 totalité : analyse saine ⇒ tout gardé');
});

test('P4 cône — déstructuration record cassée : TOUS ses champs contaminent', () => {
  const src = '{upper, lower} = nope(close)\nplot upper\nplot lower\nplot close';
  const cone = coneOf(analyze(src));
  assert.ok(cone);
  assert.equal(cone.source, 'plot close');
  assert.ok(cone.dropped.includes('upper') && cone.dropped.includes('lower'));
  LAWS('destructure', src, cone);
});

test('P4 cône — def cassé : ses APPELANTS tombent ; def sain : reste', () => {
  const src = 'def f(x) = nope(x)\ndef g(x) = ema(x, 9)\nplot f(close)\nplot g(close)';
  const cone = coneOf(analyze(src));
  assert.ok(cone);
  assert.equal(cone.source, 'def g(x) = ema(x, 9)\nplot g(close)');
  LAWS('def', src, cone);
});

test('P4 cône — SHADOWING local : sur-retrait ASSUMÉ (direction sûre, documentée)', () => {
  // `let n = 1 in n + 1` n'utilise PAS le n top-level cassé — mais la marche générique
  // collecte tous les Idents : le statement tombe quand même (cône plus petit, jamais faux)
  const src = 'n = nope(1)\nm = let n = 1 in n + 1\nplot m\nplot close';
  const a = analyze(src);
  const cone = coneOf(a);
  assert.ok(cone);
  assert.equal(cone.source, 'plot close', 'm sur-retiré (assumé)');
  LAWS('shadowing', src, cone);
});

test('P4 cône — statement MULTI-LIGNE gardé d’un bloc (slice verbatim avec ses \\n)', () => {
  const src = 'x = nope(1)\na = f(\n  close,\n  9\n)\nplot a';
  // f n'existe pas → a casse aussi ; version avec ema :
  const good = 'x = nope(1)\na = ema(\n  close,\n  9\n)\nplot a';
  const cone = coneOf(analyze(good));
  assert.ok(cone);
  assert.ok(cone.source.includes('a = ema(\n  close,\n  9\n)'), 'slice multi-ligne verbatim');
  LAWS('multiligne', good, cone);
  void src;
});

test('P4 cône — CLOCK-REF `@ c` (R-B MAJOR) : la dépendance par NOM-chaîne entre dans la fermeture ; jamais de sur-retrait du c sain', () => {
  // le nom d'une clock-ref est une CHAÎNE ({tag:'ref'}), pas un nœud Ident — l'angle mort L1
  const M = [
    ['c = tf(nope)\nplot close @ c\nplot open', 'plot open'],                       // def de c cassée → consommateur tombe
    ['base = nope(1)\nc = tf(str(base))\nplot close @ c\nplot open', 'plot open'],  // transitif à 2 niveaux
  ];
  for (const [src, want] of M) {
    const a = analyze(src);
    if (a.ok) continue;
    const cone = coneOf(a);
    assert.ok(cone, src);
    assert.equal(cone.source, want, src);
    LAWS(`clockref ${src.slice(0, 20)}`, src, cone);
  }
  // canonique minimal : le SEUL sink dépend du c cassé → null (repli)
  const only = analyze('c = tf(nope)\nplot close @ c');
  if (!only.ok) assert.equal(coneOf(only), null, 'consommateur unique → null');
  // PAS de sur-retrait : un c VALIDE survit avec son consommateur
  const okSide = 'c = tf("4h")\nx = nope(1)\nplot close @ c\nplot x';
  const a2 = analyze(okSide);
  if (!a2.ok) {
    const cone2 = coneOf(a2);
    assert.ok(cone2);
    assert.equal(cone2.source, 'c = tf("4h")\nplot close @ c', 'le c sain et son @ survivent');
    LAWS('clockref-sain', okSide, cone2);
  }
});

test('P4 cône — REFS DE TYPE {tag:name} sous .kind (R-D MAJOR) : record/type/variant cassés contaminent leurs consommateurs', () => {
  // la ref de type vit SOUS la propriété `kind` (FieldDecl.kind/CtorField.kind) que la marche
  // sautait, et son nom est {tag:'name'} — la 3e porte de la classe L1 nom-chaîne
  const M = [
    ['type Bad = nope(1)\nrecord R { x: Bad }\nplot close', 'plot close'],
    ['record Bad { x: nope(1) }\nrecord U { y: Bad }\nplot close', 'plot close'],
    ['type Bad = nope(1)\nvariant V { A(Bad) }\nplot close', 'plot close'],
  ];
  for (const [src, want] of M) {
    const a = analyze(src);
    if (a.ok) continue;
    const cone = coneOf(a);
    assert.ok(cone, src);
    assert.equal(cone.source, want, src);
    LAWS(`typeref ${src.slice(0, 24)}`, src, cone);
  }
  // pas de sur-retrait : une décl de type SAINE et son consommateur survivent
  const okSide = 'type Osc = osc(0, 100)\nrecord R { x: Osc }\nz = nope(1)\nplot close';
  const a2 = analyze(okSide);
  if (!a2.ok) {
    const cone2 = coneOf(a2);
    assert.ok(cone2);
    assert.ok(cone2.source.includes('record R { x: Osc }'), 'la chaîne de types saine survit');
    LAWS('typeref-sain', okSide, cone2);
  }
});

test('P4 cône — PATTERNS DE MATCH {tag:ctor/bind} (R-F MAJOR) : le variant cassé contamine ses matchs', () => {
  const M = [
    // variant cassé + consommateur par PATTERN ctor `At(p) ->`
    ['variant Tool { Event(nope) | At(price) }\nt = na\nwhich = match t { At(p) -> p\n_ -> na }\nplot which\nplot close', 'plot close'],
    // à travers un corps de def
    ['variant Tool { Event(nope) | At(price) }\ndef pick(t) = match t { At(p) -> p\n_ -> na }\nplot pick(na)\nplot close', 'plot close'],
  ];
  for (const [src, want] of M) {
    const a = analyze(src);
    if (a.ok) continue;
    const cone = coneOf(a);
    assert.ok(cone, src);
    const kept = cone.source.split('\n').filter((l) => l.startsWith('plot'));
    assert.deepEqual(kept, [want], src);
    LAWS(`pattern ${src.slice(0, 24)}`, src, cone);
  }
});

test('P4 cône — UFCS callee (R-F MAJOR) : `close.helper()` dépend du def helper ; la PROJECTION r.field reste libre', () => {
  // def cassé + consommateur UFCS — le field est une CHAÎNE en position callee
  const src = 'def helper(x) = nope(x)\nr = close.helper()\nplot r\nplot close';
  const a = analyze(src);
  if (!a.ok) {
    const cone = coneOf(a);
    assert.ok(cone, src);
    assert.equal(cone.source, 'plot close', 'r (UFCS du def cassé) tombe');
    LAWS('ufcs', src, cone);
  }
  // chaîné : close.ema(9).helper()
  const chained = 'def helper(x) = nope(x)\nq = close.ema(9).helper()\nplot q\nplot open';
  const a2 = analyze(chained);
  if (!a2.ok) {
    const cone2 = coneOf(a2);
    assert.ok(cone2, chained);
    assert.equal(cone2.source, 'plot open');
    LAWS('ufcs-chaîné', chained, cone2);
  }
  // PRÉCISION : une PROJECTION `.upper` (pas un appel) ne crée PAS d'arête vers un binding
  // top-level homonyme cassé — le stmt projection survit
  const proj = 'upper = nope(1)\n{upper2, lower} = bollinger(close)\nb = bollinger(close)\nplot b.upper\nplot close';
  const a3 = analyze(proj);
  if (!a3.ok) {
    const cone3 = coneOf(a3);
    assert.ok(cone3, proj);
    assert.ok(cone3.source.includes('plot b.upper'), 'la projection homonyme SURVIT (field hors-callee non collecté)');
    LAWS('projection', proj, cone3);
  }
});

test('P4 cône — erreurs de KIND (infer) retirent autant que les erreurs de PARSE', () => {
  const M = [
    'bad = close + volume\nplot bad\nplot close',            // ErrDim
    'bad = renko(close)\nplot bad\nplot close',              // ErrArg (kind)
  ];
  for (const src of M) {
    const a = analyze(src);
    if (a.ok) continue;                                      // au cas où la règle changerait
    const cone = coneOf(a);
    assert.ok(cone, src);
    assert.equal(cone.source, 'plot close', src);
    LAWS(src, src, cone);
  }
});

// ── fuzz SEEDÉ : casser 1 statement du corpus, les lois doivent tenir ────────

const lcg = (seed) => { let s = seed >>> 0; return () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 0x100000000; };

test('P4 cône — GÉNÉRATEUR à ORACLE EXACT (seedé) : chaînes indépendantes/dépendantes, casse aléatoire ⇒ cône ≡ attendu', () => {
  // structure CONNUE : n chaînes aᵢ (indépendantes) + m paires bⱼ = a_dep + 1 (dépendantes).
  // On casse un sous-ensemble aléatoire de aᵢ ; l'attendu se calcule par une MINI-référence
  // indépendante de coneOf (fermeture sur la structure connue) — oracle exact, pas juste des lois.
  const rnd = lcg(0xC0DE);
  let coned = 0;
  for (let round = 0; round < 40; round++) {
    const n = 2 + Math.floor(rnd() * 4);                     // 2..5 chaînes a
    const m = Math.floor(rnd() * 3);                         // 0..2 dépendants b
    const deps = Array.from({ length: m }, () => Math.floor(rnd() * n));
    const broken = new Set();
    for (let i = 0; i < n; i++) if (rnd() < 0.4) broken.add(i);
    if (broken.size === 0) broken.add(0);                    // toujours au moins une casse
    const lines = [];
    for (let i = 0; i < n; i++) {
      lines.push(broken.has(i) ? `a${i} = nope(${i + 1})` : `a${i} = ema(close, ${5 + i})`);
      lines.push(`plot a${i}`);
    }
    deps.forEach((d, j) => {
      lines.push(`b${j} = a${d} + 1`);
      lines.push(`plot b${j}`);
    });
    // chaînes CLOCK (R-B) et TYPE (R-D) : la dépendance passe par un NOM-CHAÎNE (`@ cⱼ` /
    // FieldDecl.kind {tag:'name'}) — le sous-langage de l'oracle doit exercer les deux
    // (sinon les angles morts L1 restent invisibles)
    const clockBroken = rnd() < 0.5;
    const hasClock = rnd() < 0.6;
    if (hasClock) {
      lines.push(clockBroken ? 'c0 = tf(nope)' : 'c0 = tf("4h")');
      lines.push('plot close @ c0');
    }
    const typeBroken = rnd() < 0.5;
    const hasType = rnd() < 0.5;
    if (hasType) {
      lines.push(typeBroken ? 'type T0 = nope(1)' : 'type T0 = osc(0, 100)');
      lines.push('record R0 { x: T0 }');
    }
    const src = lines.join('\n');
    const a = analyze(src);
    assert.equal(a.ok, false, `sanity round ${round}`);
    // mini-référence : survivants = chaînes non cassées + dépendants dont la cible survit
    const expected = [];
    for (let i = 0; i < n; i++) if (!broken.has(i)) { expected.push(`a${i} = ema(close, ${5 + i})`); expected.push(`plot a${i}`); }
    deps.forEach((d, j) => { if (!broken.has(d)) { expected.push(`b${j} = a${d} + 1`); expected.push(`plot b${j}`); } });
    if (hasClock && !clockBroken) { expected.push('c0 = tf("4h")'); expected.push('plot close @ c0'); }
    if (hasType && !typeBroken) { expected.push('type T0 = osc(0, 100)'); expected.push('record R0 { x: T0 }'); }
    const cone = coneOf(a);
    if (expected.length === 0 || !expected.some((l) => l.startsWith('plot'))) {
      assert.equal(cone, null, `round ${round} : tout contaminé ⇒ null`);
      continue;
    }
    assert.ok(cone, `round ${round}`);
    assert.equal(cone.source, expected.join('\n'), `round ${round} : cône ≡ ORACLE\nsrc:\n${src}`);
    coned++;
    LAWS(`gen#${round}`, src, cone);
  }
  assert.ok(coned >= 20, `assez de cônes non-vides exercés (${coned})`);
});

test('P4 cône — smoke corpus (mutation ciblée) : tout cône NON-nul respecte les LOIS ; null = repli légal', () => {
  const rnd = lcg(0xF00D);
  let tried = 0;
  for (const [name, src] of corpus) {
    const base = analyze(src);
    if (base.errorCount > 0 || base.program.stmts.length < 2) continue;
    const stmts = base.program.stmts;
    const i = Math.floor(rnd() * stmts.length);
    const s = stmts[i];
    const brokenSrc = src.slice(0, s.to) + ' + __nope__' + src.slice(s.to);
    const a = analyze(brokenSrc);
    tried++;
    if (a.ok) continue;
    const cone = coneOf(a);
    if (cone !== null) LAWS(`${name}#${i}`, brokenSrc, cone);   // null = contamination totale, légal
  }
  assert.ok(tried >= 5, `assez de fichiers exerçables (${tried})`);
});

test('b40-F-7 — 6e lecteur accordé : une décl de TYPE non-propriétaire ne DÉFINIT rien — le consommateur du prélude SURVIT au cône (le ctor fantôme ne le traîne plus dehors)', () => {
  // inter-familles : la redécl `variant V8 { order }` (morte) droppe SEULE — le sortBy
  // qui consomme le prélude order.* reste dans le cône (avant : cône null)
  const a1 = analyze('record V8 { a9: num }\nvariant V8 { order }\nplot vec.sortBy([2, 1], order.asc)[0] + close * 0');
  const c1 = coneOf(a1);
  assert.ok(c1 !== null && c1.kept === 2 && c1.source.includes('vec.sortBy'), `le consommateur survit — vu ${c1 === null ? 'null' : c1.source}`);
  // intra-famille : l'usage de A8 (défini par le PROPRIÉTAIRE) survit au drop de la morte
  const a2 = analyze('variant V8 { A8 }\nvariant V8 { A8 }\nzz = (match V8.A8 { A8 -> 1 }) + close * 0\nplot zz');
  const c2 = coneOf(a2);
  assert.ok(c2 !== null && c2.kept === 3 && c2.source.includes('match'), `l'usage du ctor propriétaire survit — vu ${c2 === null ? 'null' : c2.source}`);
});
