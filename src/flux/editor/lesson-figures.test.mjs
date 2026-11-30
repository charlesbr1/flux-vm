// src/flux/editor/lesson-figures.test.mjs — P12 : figures des leçons (parité + forme).
// La parité est la LOI : une leçon publiée sans figure casse ici, jamais chez l'utilisateur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LESSONS } from './lessons.ts';
import { lessonFigure, figureParity } from './lesson-figures.ts';

test('P12 figures — PARITÉ bidirectionnelle : chaque leçon a sa figure, chaque figure a sa leçon', () => {
  assert.deepEqual(figureParity(), { missing: [], orphans: [] }, 'ni leçon sans figure, ni figure morte');
});

test('P12 figures — forme : svg inline aria-hidden, viewBox fixe, classes stylables, balises équilibrées', () => {
  for (const l of LESSONS) {
    const f = lessonFigure(l.id);
    assert.ok(f, l.id);
    assert.equal(f.id, l.id);
    assert.ok(f.label.length > 10, `${l.id} : libellé accessible réel (aria-label du conteneur)`);
    assert.match(f.svg, /^<svg class="fxe-fig fxe-fig-/, l.id);
    assert.match(f.svg, /aria-hidden="true"/, `${l.id} : décoratif — l'a11y vit sur le conteneur`);
    assert.match(f.svg, /viewBox="0 0 120 44"/, l.id);
    assert.ok(f.svg.endsWith('</svg>'), l.id);
    assert.match(f.svg, /fxe-fig-line/, `${l.id} : au moins une ligne de série`);
    // ceinture anti-typo (source interne, pas un parseur) : chaque élément est auto-fermé,
    // la racine est la seule paire — ouvrants ≡ fermants
    const open = (f.svg.match(/<(svg|polyline|line|circle|rect|path|polygon)\b/g) ?? []).length;
    const close = (f.svg.match(/\/>/g) ?? []).length + (f.svg.match(/<\/svg>/g) ?? []).length;
    assert.equal(open, close, `${l.id} : balises équilibrées`);
  }
});

test('P12 figures — DÉTERMINISME : deux builds rendent des octets identiques', () => {
  for (const l of LESSONS) {
    assert.equal(lessonFigure(l.id).svg, lessonFigure(l.id).svg, l.id);
  }
});

test('P12 figures — id inconnu → null (le shell n’affiche rien, jamais un throw)', () => {
  assert.equal(lessonFigure('leçon-inexistante'), null);
});
