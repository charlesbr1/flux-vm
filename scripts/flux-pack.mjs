#!/usr/bin/env node
// scripts/flux-pack.mjs — P2 étape 7d : la CLI de build .fluxpack + la gate rebuild (§2.6).
//
//   node scripts/flux-pack.mjs build <src.flux> [--out pack.fluxpack] [--name N] [--version V]
//        [--license SPDX] [--author A] [--distribution open|closed] [--seal]
//
// Producteur CANONIQUE des octets scellés : parse→infer→dag→buildFluxPack (compile param-
// runtime + gate à sweep + assemblage ZIP déterministe). --seal imprime packHash/wasmHash.
// La gate rebuild (flux/pack/rebuild.test.mjs) build DEUX FOIS en process séparés et exige
// des archives byte-identiques ≡ le golden — le déterminisme de l'émetteur (étape 5) + la
// discipline conteneur (7b) rendent ça vrai par construction.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseFlux } from '../src/flux/lang/parse.ts';
import { lowerProgram } from '../src/flux/lang/ast.ts';
import { inferProgram } from '../src/flux/lang/infer.ts';
import { lowerToDag } from '../src/flux/lang/dag.ts';
import { buildFluxPack } from '../src/flux/pack/writer.ts';

function flag(argv, name, dflt) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt;
}

async function main() {
  const argv = process.argv.slice(2);
  const [cmd, srcPath] = argv;
  if (cmd !== 'build' || !srcPath) {
    console.error('usage : flux-pack build <src.flux> [--out f] [--name N] [--version V] [--license SPDX] [--author A] [--distribution open|closed] [--label-policy authored|neutral] [--sealed-settings] [--seal]');
    process.exit(2);
  }
  const source = readFileSync(srcPath, 'utf8');
  const { tree, errors } = parseFlux(source);
  if (errors.length) { console.error('parse : ' + JSON.stringify(errors)); process.exit(1); }
  const prog = lowerProgram(source, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  if (errs.length) { console.error('infer : ' + JSON.stringify(errs)); process.exit(1); }
  const lowered = lowerToDag(prog, inf);
  if (!lowered.dag) { console.error('lower : ' + JSON.stringify(lowered.unsupported)); process.exit(1); }

  const distribution = flag(argv, '--distribution', 'open');
  // rulings closed-pack : la CLI est la frontière JS non-typée — valider les valeurs ICI.
  // Item 1 panier post-P : une typo `--distribution close` était coercée EN SILENCE vers
  // 'open' (livrant src/main.flux dans le pack — fuite de source, classe P4-F1). Refus
  // strict AVANT toute construction, patron identique à --label-policy ci-dessous.
  if (distribution !== 'open' && distribution !== 'closed') {
    console.error(`--distribution « ${distribution} » invalide (open|closed)`); process.exit(2);
  }
  const labelPolicy = flag(argv, '--label-policy', undefined);
  if (labelPolicy !== undefined && labelPolicy !== 'authored' && labelPolicy !== 'neutral') {
    console.error(`--label-policy « ${labelPolicy} » invalide (authored|neutral)`); process.exit(2);
  }
  const built = await buildFluxPack(lowered.dag, {
    name: flag(argv, '--name', 'flux-indicator'),
    version: flag(argv, '--version', '1.0.0'),
    license: flag(argv, '--license', 'MIT'),
    author: flag(argv, '--author', 'unknown'),
    maxLen: inf.maxLen, // N_max dynamique (§3.2.7) : période réelle max → loader-gate
    scenePlan: lowered.scenePlan, // P3-T2.c : le plan canvas voyage au meta (null = compute-seul, clé absente)
    distribution, // validé open|closed à la frontière (plus de coercition silencieuse d'une typo)
    source: distribution === 'closed' ? undefined : source, // JAMAIS d'IR livré : verifyPack re-dérive de la source
    ...(labelPolicy !== undefined ? { labelPolicy } : {}),
    ...(argv.includes('--sealed-settings') ? { sealedSettings: true } : {}),
  });
  if (!built.ok) { console.error('build : ' + built.error); process.exit(1); }
  // lints (closed) : AVERTISSEMENTS sur STDERR — jamais mêlés au JSON de --seal (stdout),
  // que la gate rebuild parse en dernière ligne.
  for (const l of built.lints) console.error('lint : ' + l);

  const out = flag(argv, '--out', srcPath.replace(/\.flux$/, '') + '.fluxpack');
  writeFileSync(out, built.pack);
  const report = { out, bytes: built.pack.length, packHash: built.packHash, wasmHash: built.wasmHash, sweep: built.sweep, ...(built.lints.length ? { lints: built.lints } : {}) };
  if (argv.includes('--seal')) console.log(JSON.stringify(report));
  else console.log(`écrit ${out} (${built.pack.length} o) — sweep ${built.sweep} combos gatés${built.lints.length ? ` — ${built.lints.length} lint(s)` : ''}`);
}

main().catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
