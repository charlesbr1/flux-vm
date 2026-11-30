// #8b — pre-generated Flux parser artifact (flux-parser.js + flux-parser.terms.js).
// The 0-conflict gate stays alive at test time (runtime rebuild, warnings=throw) plus a
// FRESHNESS gate: regenerating must reproduce the committed artifact byte-for-byte.
import { buildParserFile } from '@lezer/generator';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../src/flux/lang/grammar/', import.meta.url));

/** Deterministic generation, shared by the build script and the freshness test. */
export function generateFluxParser() {
  const grammar = readFileSync(dir + 'flux.grammar', 'utf8');
  const { parser, terms } = buildParserFile(grammar, {
    fileName: 'flux.grammar',
    moduleStyle: 'es',
    warn: (msg) => { throw new Error(`grammar warning (0-conflict gate): ${msg}`); },
  });
  // node strip-only ESM needs explicit extensions (the generator emits "./tokens")
  return {
    parser: '// @ts-nocheck — generated artifact (see scripts/build-flux-parser.mjs)\n' +
      parser.replaceAll('from "./tokens"', 'from "./tokens.ts"'),
    terms,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { parser, terms } = generateFluxParser();
  writeFileSync(dir + 'flux-parser.js', parser);
  writeFileSync(dir + 'flux-parser.terms.js', terms);
  console.log('flux-parser.js', parser.length, 'bytes · terms', terms.length, 'bytes');
}
