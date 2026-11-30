// src/flux/editor/doc-data.test.mjs — M-doc : le GATE anti-dérive (§10.5 « vérifié machine »).
// La complétude n'est pas une intention : chaque surface du langage a sa fiche, la parité
// d'arité tient, et CHAQUE exemple parse + infère 0 erreur — la doc ne peut pas pourrir.

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { BUILTIN_DOCS, NAMESPACE_DOCS, HOST_REF_DOCS, KEYWORD_DOCS, docOf } from './doc-data.ts';
import { signatureLine, specsOf, renderDocCard } from './doc-render.ts';
import { analyze } from './lang-service.ts';
import {
  BUILTIN_SURFACE_NAMES, NAMESPACE_MEMBER_NAMES, HOST_REF_NAMES, HOST_REF_CANVAS_NAMES,
  BUILTIN_PARAM_SPECS, NAMESPACE_PARAM_SPECS,
} from '../lang/infer.ts';

// ── COMPLÉTUDE : chaque surface a sa fiche ──────────────────────────────────
test('M-doc complétude — chaque BUILTIN a sa fiche (résumé fr+en non vides)', () => {
  const missing = BUILTIN_SURFACE_NAMES.filter((n) => !BUILTIN_DOCS[n]);
  assert.deepEqual(missing, [], `builtins sans fiche (${missing.length}) : ${missing.join(', ')}`);
});

test('M-doc complétude — chaque MEMBRE DE NAMESPACE a sa fiche', () => {
  const missing = NAMESPACE_MEMBER_NAMES.filter((n) => !NAMESPACE_DOCS[n]);
  assert.deepEqual(missing, [], `membres sans fiche (${missing.length}) : ${missing.join(', ')}`);
});

test('M-doc complétude — chaque HOST REF (analyse + canvas) a sa fiche', () => {
  const missing = [...HOST_REF_NAMES, ...HOST_REF_CANVAS_NAMES].filter((n) => !HOST_REF_DOCS[n]);
  assert.deepEqual(missing, [], `host refs sans fiche : ${missing.join(', ')}`);
});

test('M-doc complétude — chaque mot-clé de l’éditeur (têtes + expression) a sa fiche', () => {
  // la même liste que la complétion (source : completions.ts) — gravée ici pour le gate
  const KW = ['plot', 'mark', 'fill', 'alert', 'assert', 'def', 'let', 'type', 'variant', 'record',
    'representation', 'tool', 'app', 'import', 'on', 'group', 'repeat', 'for', 'color',
    'if', 'match', 'input', 'tween', 'true', 'false', 'na', 'not'];
  const missing = KW.filter((n) => !KEYWORD_DOCS[n]);
  assert.deepEqual(missing, [], `mots-clés sans fiche : ${missing.join(', ')}`);
});

// ── QUALITÉ : résumés non vides, fr ≠ en ────────────────────────────────────
test('M-doc qualité — résumés fr+en non vides sur TOUTES les fiches', () => {
  for (const [table, docs] of [['builtin', BUILTIN_DOCS], ['ns', NAMESPACE_DOCS], ['host', HOST_REF_DOCS], ['kw', KEYWORD_DOCS]]) {
    for (const [name, rec] of Object.entries(docs)) {
      assert.ok(rec.summary?.fr?.trim().length >= 10, `${table}:${name} résumé fr trop court`);
      assert.ok(rec.summary?.en?.trim().length >= 10, `${table}:${name} résumé en trop court`);
    }
  }
});

// ── PARITÉ : params authorés ⟺ arité des specs dérivées ────────────────────
test('M-doc parité — params nommés = arité EXACTE des specs (jamais de dérive)', () => {
  const bad = [];
  for (const [name, rec] of [...Object.entries(BUILTIN_DOCS), ...Object.entries(NAMESPACE_DOCS)]) {
    if (!rec.params) continue;
    const specs = BUILTIN_PARAM_SPECS[name] ?? NAMESPACE_PARAM_SPECS[name];
    if (!Array.isArray(specs)) { bad.push(`${name}: specs absentes`); continue; }
    if (rec.params.length !== specs.length) bad.push(`${name}: ${rec.params.length} noms vs ${specs.length} specs`);
  }
  assert.deepEqual(bad, [], bad.join(' | '));
});

// ── EXEMPLES : chaque exemple parse + infère 0 ERREUR (les warnings passent) ─
test('M-doc exemples — chaque exemple est un statement VALIDE (0 erreur d’inférence)', () => {
  const bad = [];
  for (const [table, docs] of [['builtin', BUILTIN_DOCS], ['ns', NAMESPACE_DOCS], ['host', HOST_REF_DOCS], ['kw', KEYWORD_DOCS]]) {
    for (const [name, rec] of Object.entries(docs)) {
      if (!rec.example) continue;
      const a = analyze(rec.example);
      if (a.errorCount > 0) bad.push(`${table}:${name} → ${a.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code).join(',')} dans ${JSON.stringify(rec.example)}`);
    }
  }
  assert.deepEqual(bad, [], `exemples invalides (${bad.length}) :\n${bad.join('\n')}`);
});

// ── seeAlso : chaque renvoi pointe une fiche existante ──────────────────────
test('M-doc seeAlso — zéro renvoi cassé', () => {
  const bad = [];
  for (const docs of [BUILTIN_DOCS, NAMESPACE_DOCS, HOST_REF_DOCS, KEYWORD_DOCS]) {
    for (const [name, rec] of Object.entries(docs)) {
      for (const ref of rec.seeAlso ?? []) if (!docOf(ref)) bad.push(`${name} → ${ref}`);
    }
  }
  assert.deepEqual(bad, [], `renvois cassés : ${bad.join(', ')}`);
});

// ── RENDERER : signature dérivée + carte DOM ────────────────────────────────
test('M-doc renderer — signatureLine : noms authorés si parité, tokens dérivés sinon', () => {
  assert.equal(signatureLine('ema', BUILTIN_DOCS.ema), 'ema(série, période?)');
  assert.equal(signatureLine('close', HOST_REF_DOCS.close), 'close');       // pas de specs
  const noParams = { summary: { fr: 'xxxxxxxxxxxx', en: 'xxxxxxxxxxxx' } };
  assert.equal(signatureLine('ema', noParams), 'ema(α, n?)');               // repli tokens
});

test('M-doc renderer — carte DOM complète (jsdom)', () => {
  const dom = new JSDOM('<body></body>');
  const saved = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const card = renderDocCard('ema');
    assert.ok(card, 'carte ema');
    assert.equal(card.querySelector('.fxe-doc-sig').textContent, 'ema(série, période?)');
    assert.ok(card.querySelector('.fxe-doc-summary').textContent.includes('exponentielle'));
    assert.ok(card.querySelector('.fxe-doc-example').textContent.includes('plot ema'));
    assert.equal(renderDocCard('nom-inconnu-xyz'), null);
    // EN
    const en = renderDocCard('ema', 'en');
    assert.ok(en.querySelector('.fxe-doc-summary').textContent.includes('Exponential'));
  } finally {
    globalThis.document = saved;
  }
});

test('M-doc specsOf — anti-prototype (toString → null, jamais une fonction)', () => {
  assert.equal(specsOf('toString'), null);
  assert.equal(specsOf('constructor'), null);
  assert.ok(Array.isArray(specsOf('ema')));
});

test('contreseing flag 7 — les fiches sortBy/topK portent la contrainte [CmpOrd] au vocabulaire du gate', () => {
  for (const name of ['vec.sortBy', 'vec.topK']) {
    const d = docOf(name);
    assert.ok(d !== null, `${name} : fiche présente`);
    for (const lang of ['fr', 'en']) {
      const s = d.summary[lang];
      assert.ok(s.includes('[CmpOrd]'), `${name}/${lang} : nomme [CmpOrd] — vu : ${s}`);
      assert.ok(/code-point/.test(s) && /Map\/Set/.test(s), `${name}/${lang} : le remède string est NOMMÉ — vu : ${s}`);
    }
  }
});

test('rc3 F-7 — le prélude fns est DOCUMENTÉ par sa source (les ///, D-C1) : docOf rend la fiche dérivée, parité params↔specs, renderDocCard va au DOM', () => {
  const by = docOf('order.by');
  assert.ok(by !== null && by.summary.fr.includes('trie par la CLÉ p'), 'la ligne /// de la source EST le summary');
  assert.deepEqual(by.params, ['p']);
  const sum = docOf('agg.sum');
  assert.ok(sum !== null && sum.summary.fr.includes('seed 0'));
  assert.deepEqual(sum.params, ['acc', 'x']);
  assert.equal(signatureLine('order.by', by), 'order.by(p)');
  assert.equal(docOf('zz.zz'), null);
  const dom = new JSDOM('<body></body>');
  globalThis.document = dom.window.document;
  try {
    assert.ok(renderDocCard('order.by') !== null, 'le hover du prélude rend une carte'); // hier : null (surface inerte)
  } finally { delete globalThis.document; }
});
