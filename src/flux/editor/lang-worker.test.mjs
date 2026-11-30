// src/flux/editor/lang-worker.test.mjs — P5 : les LOIS du service hors-thread.
//   LOI-EQ    : handleLangRequest ≡ analyze ∖ tree (deep-strict) — corpus entier + matrice
//   LOI-CLONE : round-trip worker_threads RÉEL ≡ sync — la clone structurée ne perd RIEN
//               (worker_threads implémente le même algorithme HTML que postMessage navigateur)
//   LOI-TREE  : le tree réhydraté est paresseux, caché, non-énumérable, ISO au sync
//   + ceintures : requêtes malformées (réponse totale, zéro throw), écho de gen aux bornes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { analyze } from './lang-service.ts';
import { handleLangRequest, rehydrateAnalysis } from './lang-worker-impl.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORPUS_DIR = path.join(HERE, '../lang/corpus');
const corpus = fs.readdirSync(CORPUS_DIR).filter((f) => f.endsWith('.flux'))
  .map((f) => [f, fs.readFileSync(path.join(CORPUS_DIR, f), 'utf8')]);

// matrice ciblée : les recoins que le corpus ne force pas forcément (erreurs → diagnostics +
// fixes did-you-mean peuplés, fragment parse-error zéro-largeur, inputs à bornes, unicode
// [spans UTF-16], CRLF, gros doc généré). La loi est l'ÉQUIVALENCE worker ≡ sync — un doc en
// erreur est un cas de première classe, pas un cas dégradé.
const MATRIX = [
  ['vide', ''],
  ['commentaire-seul', '// rien à analyser\n'],
  ['blancs', '   \n\n  \n'],
  ['sain-minimal', 'plot rsi(close, 14)'],
  ['ufcs', 'x = close.ema(20)\nplot x'],
  ['erreur-kind', 'plot close + volume'],
  ['unbound-fixes', 'x = emaa(close, 20)\nplot x'],
  ['fragment-parse', 'def f(\n'],
  ['input-range', 'n = input(14, 2..100)\nplot rsi(close, n)'],
  ['unicode', '// é🎉 accents\nx = close\nplot x'],
  ['crlf', 'x = close\r\nplot x'],
  ['gros-doc', Array.from({ length: 300 }, (_, i) => `v${i} = close`).join('\n') + '\nplot v299'],
  ['unbound-canvas', 'on hover -> set p.glow = slef'],       // P8(0) : le champ d.canvas voyage par clone — APPENDU (R-B : jamais décaler les index MATRIX[n] de LOI-TREE)
];
const ALL = [...corpus, ...MATRIX];

const stripTree = (a) => { const { tree, ...rest } = a; return rest; };

test('P5 LOI-EQ — handleLangRequest ≡ analyze ∖ tree (corpus + matrice)', () => {
  assert.ok(corpus.length >= 30, `corpus présent (${corpus.length})`);
  for (const [name, src] of ALL) {
    const res = handleLangRequest({ gen: 7, source: src });
    assert.equal(res.gen, 7, name);
    assert.deepStrictEqual(res.analysis, stripTree(analyze(src)), name);
  }
});

test('P5 LOI-CLONE — round-trip worker_threads réel ≡ sync (rien perdu à la clone)', async () => {
  const w = new Worker(new URL('./lang-worker-thread-shim.mjs', import.meta.url));
  try {
    let seq = 0;
    const ask = (source) => new Promise((resolve, reject) => {
      const gen = ++seq;
      const onMsg = (m) => { if (m && m.gen === gen) { w.off('message', onMsg); w.off('error', reject); resolve(m); } };
      w.on('message', onMsg);
      w.once('error', reject);
      w.postMessage({ gen, source });
    });
    for (const [name, src] of ALL) {
      const res = await ask(src);
      assert.deepStrictEqual(res.analysis, stripTree(analyze(src)), name);
    }
  } finally { await w.terminate(); }
});

test('P5 LOI-TREE — tree réhydraté : paresseux, caché, non-énumérable, ISO au sync', () => {
  const walk = (tree) => {
    const parts = [];
    const cur = tree.cursor();
    do { parts.push(`${cur.name}@${cur.from}-${cur.to}`); } while (cur.next());
    return parts.join(';');
  };
  for (const [name, src] of [MATRIX[3], MATRIX[5], MATRIX[7], corpus[0], corpus[Math.min(10, corpus.length - 1)]]) {
    const rest = handleLangRequest({ gen: 1, source: src }).analysis;
    assert.ok(!('tree' in rest), `${name} : pas de tree transféré`);
    const a = rehydrateAnalysis(rest);
    assert.ok(!Object.keys(a).includes('tree'), `${name} : non-énumérable`);
    assert.ok('tree' in a, `${name} : présent (getter)`);
    const t1 = a.tree;
    assert.equal(a.tree, t1, `${name} : caché (même objet)`);
    assert.equal(walk(t1), walk(analyze(src).tree), `${name} : ISO au sync`);
  }
});

test('P5 ceintures — requête malformée : réponse totale, jamais un throw ; écho gen aux bornes', () => {
  for (const bad of [null, undefined, {}, { gen: 'x' }, { source: 5 }, { gen: 1 }, 42, 'zut']) {
    const r = handleLangRequest(bad);
    assert.equal(typeof r.gen, 'number', String(bad));
    assert.equal(typeof r.analysis, 'object', String(bad));
    assert.equal(r.analysis.source, typeof bad?.source === 'string' ? bad.source : '', String(bad));
  }
  for (const g of [0, -1, Number.MAX_SAFE_INTEGER]) {
    assert.equal(handleLangRequest({ gen: g, source: 'x = close' }).gen, g);
  }
});

test('P5 — importer lang-worker.ts hors realm worker est un no-op sûr', async () => {
  const m = await import('./lang-worker.ts');
  assert.equal(typeof m, 'object'); // wrapper : aucun effet de bord sous node (self absent)
});
