// src/flux/pack/loader-firewall.test.mjs — verrou de browser-safety du chemin de chargement.
//
// loader.ts (openFluxPack : unzip → sceau → safety gauntlet → attach) est le chemin de chargement
// LÉGER, importé par le navigateur. Il NE DOIT JAMAIS atteindre binaryen (~2,5 Mo gz) — ni
// directement ni transitivement — sinon le compilateur fuit dans le bundle chart par défaut. La
// vérification de sémantique (recompile-provenance) vit dans verify.ts, node/worker, PRÉCISÉMENT
// pour garder cette frontière. Le layer-linter ne l'attrape pas (tout flux/** partage le tier T4),
// donc ce test verrouille l'invariant : la clôture d'imports RUNTIME de loader.ts est binaryen-free.
//
// Le parcours couvre TOUTES les formes d'import qui chargent un module au runtime (revue) : import/
// export … from (mono- ET multi-ligne), re-export `export * from`, `import()` dynamique, `import 'x'`
// side-effect, `require('x')` — et EXCLUT `import type … from` (erasé). Un self-test le prouve.
//
// Le résolveur d'imports relatifs essaie le specifier EXACT avant de retomber sur +'.ts' (convention
// extensionless de ce dépôt, ex. loader.ts → './zip.ts') — un résolveur .ts-only STRICT manquerait
// toute fuite logée derrière un import relatif non-.ts (pattern RÉEL dans ce dépôt, pas hypothétique :
// flux/lang/parse.ts → './grammar/flux-parser.js'). Des fixtures synthétiques (répertoires temporaires,
// nettoyés après coup) prouvent par mutation : (a) que ce résolveur atteint bien un import relatif .js
// / extensionless, sans faux positif sur un import relatif introuvable ; (b) que le câblage du parcours
// suit la fermeture TRANSITIVE (fuite à 2 sauts attrapée), pas seulement les imports directs de la racine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));

// specifiers de module d'un source, avec `value` = chargé au runtime (≠ `import type`, erasé).
// STATIC gère le multi-ligne ([^;'"()] traverse les sauts de ligne, borné par ; " ' ( ) ).
const STATIC = /\b(?:import|export)\b(\s+type\b)?[^;'"()]*?\bfrom\s*['"]([^'"]+)['"]/g; // import/export … from '…'
const SIDE = /\bimport\s+['"]([^'"]+)['"]/g;                                            // import '…' (side-effect)
const DYN = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;                                   // import('…') dynamique
const REQ = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;                                  // require('…')

function specsOf(src) {
  const out = [];
  for (const m of src.matchAll(STATIC)) out.push({ spec: m[2], value: !m[1] });
  for (const m of src.matchAll(SIDE)) out.push({ spec: m[1], value: true });
  for (const m of src.matchAll(DYN)) out.push({ spec: m[1], value: true });
  for (const m of src.matchAll(REQ)) out.push({ spec: m[1], value: true });
  return out;
}
const reachesBinaryen = (spec) => spec === 'binaryen' || spec.startsWith('binaryen/');

// résout un specifier relatif → chemin de fichier : essaie le chemin EXACT d'abord (couvre un
// import relatif déjà suffixé .js/.mjs/.json/… écrit tel quel), PUIS retombe sur +'.ts' (la
// convention extensionless de ce dépôt). Si ni l'un ni l'autre n'existe, renvoie le chemin exact
// tel quel : visit() échouera proprement dessus (readFileSync catch → return), jamais un throw.
function resolveRelative(fromFile, spec) {
  const exact = resolve(dirname(fromFile), spec);
  if (existsSync(exact)) return exact;
  if (!spec.endsWith('.ts')) {
    const withTs = resolve(dirname(fromFile), spec + '.ts');
    if (existsSync(withTs)) return withTs;
  }
  return exact;
}

// parcourt la clôture d'imports RUNTIME depuis `entryFile` : lit chaque fichier, en extrait les
// specifiers (specsOf), suit récursivement les imports relatifs (résolveur ci-dessus), et note
// toute atteinte de binaryen. TOTAL — ne lève jamais (fichier illisible ⇒ branche abandonnée).
function scanClosure(entryFile) {
  const seen = new Set();
  const reaches = [];
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    let src;
    try { src = readFileSync(file, 'utf8'); } catch { return; }
    for (const { spec, value } of specsOf(src)) {
      if (!value) continue; // import type : erasé au runtime, ne charge rien
      if (reachesBinaryen(spec)) { reaches.push(file); return; }
      if (spec.startsWith('.')) visit(resolveRelative(file, spec));
    }
  };
  visit(entryFile);
  return { seen, reaches };
}

// crée un répertoire temporaire peuplé de `files` ({nom: contenu}), appelle fn(dir), PUIS nettoie
// — même si fn lève (finally). Isole les fixtures des sondes résolveur/câblage du vrai arbre source.
function withFixture(files, fn) {
  const dir = mkdtempSync(resolve(tmpdir(), 'firewall-fixture-'));
  try {
    for (const [name, content] of Object.entries(files)) writeFileSync(resolve(dir, name), content, 'utf8');
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('firewall — le parcours d\'imports attrape TOUTE forme de fuite binaryen (self-test)', () => {
  const LEAKS = {
    'single-line': "import binaryen from 'binaryen';",
    'multi-line': 'import {\n  parseText,\n  readBinary,\n} from \'binaryen\';',
    'export-from': "export { readBinary } from 'binaryen';",
    'export-star': "export * from 'binaryen';",
    'dynamic': "const b = await import('binaryen');",
    'side-effect': "import 'binaryen';",
    'require': "const b = require('binaryen');",
    'subpath': "import x from 'binaryen/index.js';",
    'no-space': "import{x}from'binaryen';",
  };
  for (const [name, src] of Object.entries(LEAKS)) {
    assert.ok(specsOf(src).some((s) => s.value && reachesBinaryen(s.spec)), `parcours AVEUGLE à la forme « ${name} » : ${src}`);
  }
  // `import type … from 'binaryen'` est erasé au runtime ⇒ NE doit PAS être flaggé (sinon faux positif)
  assert.ok(!specsOf("import type { Module } from 'binaryen';").some((s) => s.value && reachesBinaryen(s.spec)), 'import type binaryen ne doit pas compter (erasé)');
});

test('firewall browser-safety : la clôture d\'imports de loader.ts n\'atteint JAMAIS binaryen', () => {
  const { seen, reaches } = scanClosure(resolve(HERE, 'loader.ts'));
  assert.deepEqual(reaches, [], `browser-safety CASSÉE : binaryen atteint depuis loader.ts via ${reaches.join(', ')}`);
  assert.ok(seen.size >= 4, `clôture suspecte (${seen.size} fichiers visités) — la résolution d'imports .ts a-t-elle marché ?`);
});

test('firewall — câblage du parcours : une fuite à 2 sauts (transitive) est attrapée, pas seulement les imports directs de la racine', () => {
  withFixture({
    'entry.ts': "import { m } from './mid.ts';\nexport const e = m;\n",
    'mid.ts': "import { d } from './deep.ts';\nexport const m = d;\n",
    'deep.ts': "import binaryen from 'binaryen';\nexport const d = binaryen;\n",
  }, (dir) => {
    const { seen, reaches } = scanClosure(resolve(dir, 'entry.ts'));
    assert.ok(reaches.length > 0, 'fuite à 2 sauts (entry → mid → deep → binaryen) non détectée : le câblage ne suit pas la fermeture transitive');
    assert.ok(seen.size >= 3, `clôture incomplète (${seen.size} fichiers visités) — mid.ts/deep.ts jamais ouverts`);
  });
});

test('firewall — câblage du parcours : chaîne transitive propre (sans binaryen) ⇒ aucun faux positif', () => {
  withFixture({
    'entry.ts': "import { m } from './mid.ts';\nexport const e = m;\n",
    'mid.ts': "import { d } from './deep.ts';\nexport const m = d;\n",
    'deep.ts': "export const d = 1;\n",
  }, (dir) => {
    const { seen, reaches } = scanClosure(resolve(dir, 'entry.ts'));
    assert.deepEqual(reaches, [], 'faux positif : chaîne propre signalée comme atteignant binaryen');
    assert.ok(seen.size >= 3, `clôture incomplète (${seen.size} fichiers visités)`);
  });
});

test('firewall — résolveur : un import relatif NON-.ts (.js) est résolu et scanné (fuite non manquée)', () => {
  withFixture({
    'entry.ts': "import { leak } from './leak.js';\nexport const e = leak;\n",
    'leak.js': "import binaryen from 'binaryen';\nexport const leak = binaryen;\n",
  }, (dir) => {
    const { reaches } = scanClosure(resolve(dir, 'entry.ts'));
    assert.ok(reaches.length > 0, "résolveur .ts-only : fuite via specifier relatif .js manquée (leak.js jamais lu) — pattern réel dans ce dépôt (flux/lang/parse.ts → './grammar/flux-parser.js')");
  });
});

test('firewall — résolveur : un import relatif extensionless retombe sur .ts (convention du dépôt)', () => {
  withFixture({
    'entry.ts': "import { leak } from './leak';\nexport const e = leak;\n",
    'leak.ts': "import binaryen from 'binaryen';\nexport const leak = binaryen;\n",
  }, (dir) => {
    const { reaches } = scanClosure(resolve(dir, 'entry.ts'));
    assert.ok(reaches.length > 0, 'résolveur : fallback extensionless → .ts cassé');
  });
});

test('firewall — résolveur : import relatif introuvable (ni exact ni +.ts) ⇒ TOTAL, pas de crash ni faux positif', () => {
  withFixture({
    'entry.ts': "import { x } from './does-not-exist';\nexport const e = x;\n",
  }, (dir) => {
    const { reaches } = scanClosure(resolve(dir, 'entry.ts'));
    assert.deepEqual(reaches, [], 'import relatif introuvable : ne doit jamais être signalé comme fuite');
  });
});
