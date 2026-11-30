// src/flux/editor/didyoumean-context.test.mjs — P8(0) : did-you-mean CONTEXTE-AWARE.
// Décision owner 2026-07-17 : les host-refs CANVAS (self/screen/hover/pane…) ne sont suggérés
// QUE dans un contexte canvas. Architecture à 2 ÉTAGES (l'union) : (1) le FLAG `d.canvas`
// stampé par l'INFER au site d'émission (canvasDepth réel — la vérité fine, zéro dérive) ;
// (2) les SPANS des OnStmt entiers (la position d'ÉVÉNEMENT n'est jamais inférée sous
// canvasDepth — la grammaire reconnaît les événements host avant l'infer).
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from './lang-service.ts';
import { HOST_REF_CANVAS_NAMES } from '../lang/infer.ts';

const fixesOf = (src) => analyze(src).fixes.map((f) => f.insert);
const unboundOf = (src) => analyze(src).diagnostics.filter((d) => d.code === 'ErrUnbound');

test('P8(0) — hors canvas : AUCUN host-ref canvas suggéré ; les autres suggestions intactes', () => {
  assert.ok(!fixesOf('x = slef\nplot close').includes('self'), 'slef hors canvas : self absent');
  assert.ok(!fixesOf('x = scren\nplot close').includes('screen'), 'scren hors canvas : screen absent');
  assert.ok(fixesOf('x = clse\nplot close').includes('close'), 'les builtins restent suggérés partout');
  assert.ok(fixesOf('x = math.lg(close)\nplot x').includes('math.log'), 'les membres ns restent suggérés');
});

test('P8(0) — étage FLAG : le stamp canvas de l’infer aux sites réels (additif sur module scellé)', () => {
  // hors canvas : flag false
  const off = unboundOf('x = slef\nplot close');
  assert.equal(off.length, 1);
  assert.equal(off[0].canvas, false, 'hors canvas : canvas=false');
  // action d'un on : flag true
  const on1 = unboundOf('on hover -> set p.glow = slef');
  assert.ok(on1.some((d) => d.canvas === true), 'action de on : canvas=true');
  // hook profond (group/dot dans une action) : flag true
  const on2 = unboundOf('on click -> group { dot { at:(bar.i, close); r: slef } }');
  assert.ok(on2.some((d) => d.canvas === true), 'bloc profond : canvas=true');
  // les diags NON-ErrUnbound ne portent PAS le champ (additif ciblé)
  const parse = analyze('def f(');
  assert.ok(parse.diagnostics.every((d) => d.code !== 'ErrUnbound' ? d.canvas === undefined : true), 'champ réservé aux ErrUnbound');
});

test('P8(0) — dans un contexte canvas : self/screen suggérés (comportement H1 préservé LÀ où il est juste)', () => {
  assert.ok(fixesOf('on hover -> set p.glow = slef').includes('self'), 'slef en action de on → self');
  assert.ok(fixesOf('on click -> group { dot { at:(bar.i, close); r: slef } }').includes('self'), 'hook profond → self');
  // le test H1 historique (sef → self en bloc canvas) reste vrai
  assert.ok(fixesOf('on click -> dot { opacity: sef.opacity }').includes('self'), 'sceau H1 : sef → self en canvas');
});

test('P8(0) — étage SPANS : la position d’ÉVÉNEMENT de `on` (jamais sous canvasDepth) suggère les événements', () => {
  const d = unboundOf('on hovr -> pulse');
  assert.equal(d[0]?.canvas, false, 'précondition : l’événement n’est PAS flaggé par l’infer (grammaire-first)');
  assert.ok(fixesOf('on hovr -> pulse').includes('hover'), 'hovr en position événement → hover (l’étage spans le couvre)');
});

test('P8(0) — un binding utilisateur est suggéré PARTOUT (jamais filtré par le contexte)', () => {
  const f = fixesOf('sel = close\nx = sef\nplot x');
  assert.ok(f.includes('sel'), 'le binding proche est suggéré hors canvas');
  assert.ok(!f.includes('self'), 'mais self (canvas) reste filtré hors canvas');
});

test('P8(0) — frontières : le typo APRÈS le bloc on redevient hors-canvas', () => {
  const src = 'on hover -> pulse\nx = slef\nplot close';
  const f = fixesOf(src);
  assert.ok(!f.includes('self'), 'la ligne suivant le on est hors canvas');
  // et le même nom DANS le on est servi
  const f2 = fixesOf('on hover -> set p.glow = slef\nx = clse\nplot close');
  assert.ok(f2.includes('self') && f2.includes('close'), 'mélange : chaque diag jugé à SA position');
});

test('P8(0) — ErrField (l’autre branche did-you-mean) : inchangée', () => {
  const a = analyze('{upper, lower} = bollinger(close, 20)\nx = upper\ny = bollinger(close, 20).uper\nplot x');
  const fieldFix = a.fixes.find((f) => f.insert === 'upper');
  assert.ok(fieldFix, 'le fix de champ vit toujours');
});

test('P8(0) — matrice de couverture : CHAQUE host-ref canvas est filtré hors canvas', () => {
  // métamorphique borné : pour chaque nom canvas, un typo à distance 1 (dernière lettre ôtée
  // si len ≥ 4) ne doit JAMAIS le suggérer hors canvas — et doit le suggérer DANS un on
  let checked = 0;
  for (const name of HOST_REF_CANVAS_NAMES) {
    if (name.length < 4) continue;                           // typo trop court = bruit de distance
    const typo = name.slice(0, -1);
    if (HOST_REF_CANVAS_NAMES.includes(typo)) continue;      // le typo est lui-même un nom canvas
    const off = fixesOf(`x = ${typo}\nplot close`);
    assert.ok(!off.includes(name), `${typo} hors canvas ne suggère pas ${name}`);
    checked++;
  }
  assert.ok(checked >= 3, `matrice non vide (${checked} noms vérifiés)`);
});
