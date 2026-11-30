// src/flux/lang/parse-gate.ts — the §4.5 0-conflict machine gate (NODE-ONLY).
//
// Builds the LR parser from the NORMATIVE flux.grammar source: any conflict or generator
// warning throws — kept alive by parser.test.mjs (which also byte-compares against the
// pre-generated artifact = the freshness gate). Split from parse.ts so the production
// parse path stays browser-safe (no node:fs / @lezer/generator in its import graph).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildParser } from '@lezer/generator';
import type { LRParser } from '@lezer/lr';
import { externalTokenizer, makeContextTracker, type Terms } from './grammar/tokens.ts';

let cached: LRParser | null = null;

/** Build the LR parser from flux.grammar SOURCE. Throws on ANY conflict or warning. */
export function buildFluxParserFromSource(): LRParser {
  if (cached) return cached;
  const path = fileURLToPath(new URL('./grammar/flux.grammar', import.meta.url));
  const grammar = readFileSync(path, 'utf8');
  cached = buildParser(grammar, {
    fileName: path,
    externalTokenizer,
    contextTracker: (terms: Terms) => makeContextTracker(terms),
    warn: (message: string) => {
      throw new Error(`flux.grammar warning (0-conflict gate): ${message}`);
    },
  });
  return cached;
}
