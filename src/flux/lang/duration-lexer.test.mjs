// src/flux/lang/duration-lexer.test.mjs — T4 (conformité item 14) : durées `m`/`h` au LEXER,
// alignées sur la grammaire @clock (TF_TOKEN_RE : w/d/m/h). `d` RESTE Dec (C12 GELÉ) — le
// jour s'écrit en @clock ("1d") ou days(1) ; un Dec consommé où une durée est attendue reçoit
// le HINT ciblé. Full-rigor (directive owner 23/07) : matrice boundary EXHAUSTIVE, valeurs
// exactes (source unique litDurMs), consommateurs (every/over/life), miroir formatteur,
// témoins directionnels par garde (les mutants M-NO-MH / M-ORDER-MS / M-VALUE rougissent ici).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { litDurMs } from './canvas.ts';
import { formatFlux } from '../editor/formatter.ts';

function analyze(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors:\n${src}`);
  return inferProgram(lowerProgram(src, tree));
}
const parses = (src) => parseFlux(src).errors.length === 0;
const errsOf = (r) => r.diagnostics.filter((d) => d.severity === 'error');

// ── §1 MATRICE BOUNDARY du munch (le lexer accepte GLUÉ + borne d'ident, jamais au-delà) ──
test('T4 §1 — matrice boundary : m/h durées GLUÉES ; ms garde la priorité ; d reste Dec ; identifiants intacts', () => {
  // chaque cellule : [source, parse-ok attendu, note]
  const M = [
    ['x = 5m\nplot close', true, '5m = durée minutes (était PARSE-ERR — additif strict)'],
    ['x = 2h\nplot close', true, '2h = durée heures'],
    ['x = 1.5m\nplot close', true, 'mantisse décimale'],
    ['x = .5h\nplot close', true, 'point-de-tête (même grammaire numérique que ms/s)'],
    ['x = 5e1m\nplot close', true, 'exposant'],
    ['x = 5ms\nplot close', true, 'ms PRIORITAIRE sur m (ordre du munch)'],
    ['x = 5s\nplot close', true, 's inchangé'],
    ['x = 1d\nplot close', true, 'd = Dec (C12 gelé, PAS une durée)'],
    ['x = 5m2\nplot close', false, 'borne d\'ident : m2 n\'est pas un suffixe'],
    ['x = 5mx\nplot close', false, 'borne : mx idem'],
    ['x = 5hz\nplot close', false, 'borne : hz idem'],
    ['x = 5 m\nplot close', false, 'ESPACÉ : jamais une durée (m = ident nu, juxtaposition invalide)'],
    ['x = 5 h\nplot close', false, 'idem h'],
    ['m = close\nx = 5 * m\nplot close', true, 'm reste un IDENT parfaitement légal'],
    ['h = close\nx = h + 1\nplot close', true, 'h idem'],
  ];
  for (const [src, ok, note] of M) {
    assert.equal(parses(src), ok, `${JSON.stringify(src.split('\n')[0])} : ${note}`);
  }
});

// ── §2 VALEURS EXACTES (source unique litDurMs — la même lecture infer/lowering) ──────────
test('T4 §2 — litDurMs : m=60 000 ms, h=3 600 000 ms exacts ; alternance ms avant m ; formes numériques complètes', () => {
  const V = [
    ['5m', 300_000], ['2h', 7_200_000], ['1m', 60_000], ['1h', 3_600_000],
    ['1.5m', 90_000], ['.5h', 1_800_000], ['5e1m', 3_000_000],
    ['5ms', 5], ['5s', 5000], ['0m', 0], ['0h', 0],
  ];
  for (const [raw, ms] of V) assert.equal(litDurMs(raw), ms, `litDurMs(${raw})`);
  assert.equal(litDurMs('5x'), null, 'suffixe inconnu = null');
  assert.equal(litDurMs('1E308h'), null, 'débordement du PRODUIT = null (purge B-F1)');
});

// ── §3 CONSOMMATEURS : every/over/life acceptent m/h comme ms/s (kind DURATION) ───────────
test('T4 §3 — consommateurs : every(5m)/every(2h) CLEAN ; valeur positive exigée ; kinds duration', () => {
  for (const d of ['5m', '2h', '1.5m', '.5h']) {
    assert.deepEqual(errsOf(analyze(`on every(${d}) -> pulse\nplot close`)).map((e) => e.code), [], `every(${d}) : clean`);
  }
  assert.deepEqual(errsOf(analyze('on close > open -> spawn dot { at: (bar.i, close), life: 5m }\nplot close')).map((e) => e.code), [], 'life: 5m clean');
  // cadence nulle rejetée (même règle que 0s — la valeur se juge à litDurMs)
  const r0 = analyze('on every(0m) -> pulse\nplot close');
  assert.ok(errsOf(r0).some((e) => e.message.includes('STRICTEMENT positive')), 'every(0m) : cadence nulle rejetée');
  // kind : une durée littérale m/h EST une duration (leq safe — sinon every l\'aurait rejetée)
  assert.deepEqual(errsOf(analyze('x = 5m\nplot close')).map((e) => e.code), [], 'bind durée m : infer clean');
});

// ── §4 LE HINT Dec-où-durée (item 14 : « 1d est un décimal ») ────────────────────────────
test('T4 §4 — hint ciblé : un Dec consommé où une durée est attendue nomme C12 + les deux remèdes', () => {
  const rEvery = analyze('on every(1.5d) -> pulse\nplot close');
  const mEvery = errsOf(rEvery).map((e) => e.message).join(' | ');
  assert.ok(mEvery.includes('est un décimal') && mEvery.includes('24h') && mEvery.includes('days(1)'),
    `every(1.5d) : le hint C12 complet — vu : ${mEvery}`);
  const rLife = analyze('on close > open -> spawn dot { at: (bar.i, close), life: 2.0d }\nplot close');
  const mLife = errsOf(rLife).map((e) => e.message).join(' | ');
  assert.ok(mLife.includes('est un décimal') && mLife.includes('days(1)'),
    `life: 2.0d : le hint sur la route checkDurSpan — vu : ${mLife}`);
  // témoin directionnel : un kind NON-Dec garde le message générique (pas le hint menteur)
  const rNum = analyze('on every(close) -> pulse\nplot close');
  assert.ok(errsOf(rNum).some((e) => !e.message.includes('décimal')), 'non-Dec : message générique');
});

// ── §5 MIROIR FORMATTEUR : le munch de l'éditeur colle au lexer (les 2 tables identiques —
//    un suffixe cassé insérerait une espace DANS le littéral au reformat) ─────────────────
test('T4 §5 — formatteur : 5m/2h restent COLLÉS au reformat (le miroir tokens.ts)', () => {
  for (const lit of ['5m', '2h', '1.5m', '.5h', '5ms', '5s', '1d']) {
    const out = formatFlux(`x=${lit}\nplot close`);
    assert.ok(out.includes(lit), `formatFlux garde « ${lit} » entier — sortie : ${JSON.stringify(out.split('\n')[0])}`);
    assert.ok(!out.includes(lit.slice(0, -1) + ' ' + lit.slice(-1)), `pas d'espace insérée dans « ${lit} »`);
  }
});

// ── Batch B items a+b (contreseing owner 2026-07-24) : les DEUX dernières routes durée
//    rejoignent la discipline T4 — morph/replay `over` passaient par synthExpr NU (`over
//    close` ACCEPTÉ : une série price comme durée) ; la route inline des générateurs canvas
//    (canvasCall 'duration' — hold/tween…) disait « jamais un nombre nu » sur un DEC
//    (mensonge : 1.5d n'est pas un nombre nu, hint C12 dû comme aux 2 autres routes T4).
//    Mutants : M-MORPH-NODUR (checkDurSpan retiré de Morph → rangée over-close rouge) ·
//    M-GEN-NODEC (branche Dec inline retirée → rangée hold-Dec rouge). ─────────────────────
test('batch-B a+b — morph/replay over gatés (série/Dec/nu) ; générateurs : hint C12 sur Dec', () => {
  const first = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `parse:\n${src}`);
    const inf = inferProgram(lowerProgram(src, tree));
    return inf.diagnostics.find((d) => d.severity === 'error') ?? null;
  };
  // 9a — les 3 axes du gate sur les DEUX routes neuves
  const em = first('plot close\nmorph chart over close');
  assert.ok(em !== null && em.message.includes('attend une durée') && em.message.includes('price'), `morph over close : gaté, kind nommé — vu ${em?.message}`);
  const emd = first('plot close\nmorph chart over 1.5d');
  assert.ok(emd !== null && emd.message.includes('décimal (C12)'), `morph over Dec : hint C12 — vu ${emd?.message}`);
  const emn = first('plot close\nmorph chart over 5');
  assert.ok(emn !== null && emn.message.includes('nombre nu'), `morph over nu : règle nombre-nu — vu ${emn?.message}`);
  assert.equal(first('plot close\nmorph chart over 500ms'), null, 'morph over durée : CLEAN (inchangé)');
  assert.equal(first('plot close\nmorph chart over 200 bars'), null, 'morph over span : CLEAN');
  const er = first('plot close\nreplay from close > open over close');
  assert.ok(er !== null && er.message.includes('attend une durée'), `replay over close : gaté — vu ${er?.message}`);
  assert.equal(first('plot close\nreplay from close > open over 2s'), null, 'replay over durée : CLEAN');
  // 9b — la route inline des générateurs
  const eh = first('spawn dot { at: (bar.i, close), opacity: hold(4, 1.5d) }\nplot close');
  assert.ok(eh !== null && eh.message.includes('décimal (C12)') && !eh.message.includes('nombre nu'), `hold(4, Dec) : hint C12, plus le mensonge nombre-nu — vu ${eh?.message}`);
  const ehn = first('spawn dot { at: (bar.i, close), opacity: hold(4, 2) }\nplot close');
  assert.ok(ehn !== null && ehn.message.includes('nombre nu'), `hold(4, 2) nu : règle inchangée — vu ${ehn?.message}`);
  assert.equal(first('spawn dot { at: (bar.i, close), opacity: hold(4, 2s) }\nplot close'), null, 'hold(4, 2s) : CLEAN');
});

// ── Batch B item h (épingle) : la continuation par mot-clé (`5mwith` collé) reste une
//    parse-error — la preuve T4 d'équivalence-inerte tient (aucun parse VALIDE ne change,
//    l'espace suffit toujours). Épinglé contre un « fix » de boundary qui ÉLARGIRAIT la
//    grammaire par accident. ────────────────────────────────────────────────────────────────
test('batch-B h — boundary tokenizer : `5mwith` collé = parse-error (inertie T4 épinglée) ; espacé légal', () => {
  assert.ok(parseFlux('x = 5mwith\nplot close').errors.length > 0, '5mwith collé : parse-error (inerte)');
  assert.deepEqual(parseFlux('x = 5m\nplot close').errors, [], '5m espacé : légal');
});
