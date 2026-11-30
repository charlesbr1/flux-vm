// scripts/check-det-math.mjs — the DET-MATH gate (DESIGN-foundation.md invariant 6). Fails (exit 1) if any
// AUTHORITATIVE-compute module (src/indicators/ + src/flux/) reads a banned `Math.<transcendental>` / Math.random
// directly instead of routing through det-math's pinned libm-WASM. Wired into `npm run check` + CI. The logic +
// scope live in scripts/lib/det-math-linter.mjs (unit-tested in det-math-linter.test.mjs); this is the thin runner.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDetMathTarget, findMathTranscendentals } from './lib/det-math-linter.mjs';

const listesD = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'src/indicators', 'src/flux'], { encoding: 'utf8' })
  .split('\0').filter(Boolean);
// ⚠ ÉCHEC FERMÉ DU PÉRIMÈTRE (chantier ③, 2026-07-27 — la classe mesurée au round 27 de la
// campagne def.label, différée owner depuis). Ce gate passait VERT sur un pathspec entièrement
// NEUTRALISÉ : une faute de frappe dans le glob l'éteignait sans un mot, en imprimant « 0 » là
// où le lecteur lit une preuve. Patron des cinq gates du volet (r19/r26/r27/r34) : un TÉMOIN
// connu doit être au périmètre, sinon rien n'a été vérifié et le gate REFUSE en le NOMMANT.
// ⚠ `-z` : `git ls-files` CITE et échappe tout chemin non-ASCII (`core.quotePath`) — sans lui
// un `parité.mjs` sort du scan en silence (mesuré r33/r34 sur les gates frères).
const TEMOIN_PERIMETRE = 'src/flux/lang/infer.ts';
if (!listesD.includes(TEMOIN_PERIMETRE)) {
  console.error(`\n\u2717 DET-MATH FAILED \u2014 P\u00c9RIM\u00c8TRE MORT : le t\u00e9moin ${TEMOIN_PERIMETRE} est absent de la liste (${listesD.length} fichier(s)) \u2014 pathspec cass\u00e9 ; rien n'a \u00e9t\u00e9 v\u00e9rifi\u00e9.`);
  process.exit(1);
}
const files = listesD.filter(isDetMathTarget);

const violations = [];
for (const f of files) {
  let src;
  try { src = readFileSync(f, 'utf8'); } catch { continue; } // deleted-but-still-indexed (rm/mv/interrupted rebase) — not a violation
  let hits;
  try { hits = findMathTranscendentals(src); } // a committed .ts must compile; a parse throw (e.g. TS's own deep-nest
  catch (e) { console.error(`\n✗ DET-MATH CHECK FAILED — could not parse ${f} (${e.message}) — fail-closed, never a silent pass.`); process.exit(1); } // stack-overflow) fails CLOSED, not silently
  for (const h of hits) violations.push({ f, ...h });
}

if (violations.length) {
  console.error(`\n✗ DET-MATH CHECK FAILED — ${violations.length} authoritative-tier non-deterministic read(s) (Math transcendental / ** / crypto entropy — break cross-machine determinism):`);
  const label = (n) => (n === '**' || n === '**=') ? `the ${n} operator` : (n === 'getRandomValues' || n === 'randomUUID') ? `crypto.${n}` : `Math.${n}`;
  for (const v of violations) console.error(`     ${v.f}:${v.line}   ${label(v.name)}`);
  console.error('\n  Authoritative compute (indicators / flux) is replayed + graded cross-machine, so it must use');
  console.error("  det-math's pinned libm (import from src/indicators/lib/det-math.ts), not `Math.<transcendental>`");
  console.error('  (V8/JSC diverge ≥1 ULP) or `Math.random` (non-deterministic). Display geometry is exempt — but');
  console.error('  this file is in a det-math contract tier, so route the kernel through det-math.');
  process.exit(1);
}

console.log(`✓ det-math: ${files.length} authoritative modules, 0 direct Math.<transcendental> (cross-machine determinism holds)`);
