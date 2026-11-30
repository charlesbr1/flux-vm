// scripts/check-mutant-anchors.mjs — contrôle STATIQUE d'intégrité d'ancre du catalogue de mutation.
//
// LE prédicat de l'« invalid » du harnais (`flux-mutate.mjs` refuse de muter si `find` n'est pas
// unique dans `target`) — calculé ICI en STATIQUE, en une fraction de seconde, au lieu des ~3 h que
// coûte le catalogue exécuté. Ce que ça prouve : aucun co-lane n'a désynchronisé une ancre (le cas
// « invalid ÉTRANGER » vécu deux fois — une cible refactorée sous un mutant resté figé, découvert
// des heures plus tard au milieu d'un run). Câblé dans `npm run check` ; à relancer à chaque tranche.
//
// Trois prédicats, tous fail-closed :
//   1. `find` matche EXACTEMENT 1× dans `target` (0× = ancre morte, ≥2× = site de patch ambigu) ;
//   2. `replace` ≠ `find` (un mutant NUL ne mute rien et se compte « killed » à tort) ;
//   3. les `id` sont uniques (deux mutants homonymes : `--only` en sélectionne un au hasard).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import process from 'node:process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { STANDALONE_MUTANTS: MUTANTS } = await import(join(ROOT, 'scripts/flux-mutants.mjs'));

const cache = new Map();
const readTarget = (t) => {
  if (!cache.has(t)) {
    try { cache.set(t, readFileSync(join(ROOT, t), 'utf8')); } catch { cache.set(t, null); }
  }
  return cache.get(t);
};
/** occurrences CHEVAUCHANTES de `needle` (une ancre auto-recouvrante est ambiguë elle aussi). */
const countOf = (hay, needle) => {
  let n = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) n++;
  return n;
};

const broken = [];
const EXPECT_VALIDES = new Set(['killed', 'survives', 'probe']);
for (const m of MUTANTS) {
  const src = readTarget(m.target);
  if (src === null) { broken.push({ m, reason: 'CIBLE ABSENTE (fichier introuvable)' }); continue; }
  for (const test of m.tests ?? []) {
    if (readTarget(test) === null) broken.push({ m, reason: `TEST ABSENT (${test})` });
  }
  const n = countOf(src, m.find);
  if (n !== 1) broken.push({ m, reason: n === 0 ? 'ANCRE MORTE (0 occurrence)' : `ANCRE AMBIGUË (${n} occurrences)`, find: m.find });
  if (m.replace === m.find) broken.push({ m, reason: 'MUTANT NUL (replace ≡ find — ne mute rien, « killed » de complaisance)' });
  // ⚠ `expect` doit appartenir à un ensemble CLOS. Le harnais ne teste que `expect === 'killed'` :
  // TOUTE autre valeur vaut « attendu survivant ». Une faute de frappe (`'kiled'`) transformerait
  // donc un mutant à tuer en survivant ATTENDU, et masquerait un vrai survivant inattendu — en
  // silence, avec le catalogue à 100 % d'adéquation. Mesuré au round 19 : le catalogue portait
  // DÉJÀ deux orthographes pour la même intention (`survives` 8× et `survived` 1×), et rien ne le
  // disait. Ce n'est pas une coquetterie de style : c'est le champ dont dépend tout le verdict.
  if (!EXPECT_VALIDES.has(m.expect)) broken.push({ m, reason: `expect INVALIDE « ${m.expect} » — attendu : ${[...EXPECT_VALIDES].join(' | ')} (toute autre valeur vaut « survivant ATTENDU » en silence)` });
}
// ── HYGIÈNE DE NOTE : une jambe PROMISE doit exister quelque part dans la suite qui la juge ──
// ⚠ CE QUE CE GATE EST, ET CE QU'IL N'EST PAS (chantier ②, 2026-07-27 — moitié STATIQUE du
// verdict `expectLeg`, mesurée aux rounds 32-34). Une note de mutant qui écrit « la jambe
// « … » rougit » fait une PROMESSE vérifiable ; six rounds de la campagne def.label ont payé la
// classe « une note promet une jambe qui n'est jamais évaluée », et le round 34 a mesuré que
// 14 prédictions sur 42 nommaient une formule qui n'existe dans AUCUN fichier de test — donc
// qu'aucune machine ne pourrait jamais vérifier. Ce prédicat-ci les attrape SANS exécuter un
// seul test : le texte cité existe-t-il, littéralement, dans l'un des fichiers de `m.tests` ?
// ⚠ C'est un gate d'HYGIÈNE DE NOTE, pas de sûreté. Il ne dit PAS que la jambe rougit sous CE
// mutant — ça, c'est la moitié DYNAMIQUE (non écrite : elle ne vaut que si elle est EXHAUSTIVE
// et court-circuite le cache d'élagage, qui rend la vue des jambes PARTIELLE — 9 mutants sur 37
// tuent avec strictement moins de jambes, mesuré r33). Il dit seulement : la promesse est
// FALSIFIABLE. Une note dont la formule n'est nulle part est une promesse qu'on ne peut ni
// tenir ni réfuter.
// Coût mesuré : ~78 ms sur 1 05x mutants (foin mémoïsé par jeu de `tests`), ZÉRO exécution.
const foin = new Map();
const foinDe = (tests) => {
  const cle = tests.join('|');
  let v = foin.get(cle);
  if (v === undefined) {
    v = emousse(tests.map((t) => { try { return readFileSync(join(ROOT, t), 'utf8'); } catch { return ''; } }).join('\n'));
    // même émoussage des deux côtés : la note écrit « un opts.label légal » là où le titre porte
    // « un `opts.label` LÉGAL » — on compare le SQUELETTE (minuscules, sans accents/ponctuation
    // décorative, blancs repliés), jamais l'orthographe exacte, sinon le gate rougit sur du style.
    foin.set(cle, v);
  }
  return v;
};
const emousse = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[`*_«»"'’‘“”\\]/g, '').replace(/\s+/g, ' ');
const promesses = [];
for (const m of MUTANTS) {
  if (typeof m.note !== 'string' || !Array.isArray(m.tests) || !m.tests.length) continue;
  // une PRÉDICTION = un texte entre guillemets français DANS une phrase qui parle de « jambe »
  for (const phrase of m.note.split(/(?<=[.;])\s+/)) {
    const iJambe = phrase.search(/jambes?\b/i);
    if (iJambe === -1) continue;
    // ⚠ la citation doit SUIVRE le mot « jambe » : l'idiome est « la jambe « X » rougit ». Une
    // citation qui le PRÉCÈDE est presque toujours une VALEUR attendue (« USD/#baseccy »), pas
    // un libellé d'assertion — la ramasser ferait rougir le gate sur de la prose exacte.
    for (const cit of phrase.slice(iJambe).matchAll(/«\s*([^»]{6,})\s*»/g)) {
      const t = emousse(cit[1]).trim();
      if (t.length < 6) continue;
      if (!foinDe(m.tests).includes(t)) promesses.push({ id: m.id, texte: cit[1].trim(), tests: m.tests });
    }
  }
}
if (promesses.length) {
  console.error(`\n✗ MUTANT ANCHORS FAILED — ${promesses.length} promesse(s) de note INTROUVABLE(S) dans la suite qui les juge :`);
  for (const p of promesses) console.error(`     ${p.id.padEnd(26)} « ${p.texte.slice(0, 70)} »\n       cherché dans : ${p.tests.join(', ')}`);
  console.error('\n  Une note qui nomme une jambe fait une promesse VÉRIFIABLE. Si la formule n\'existe dans');
  console.error('  aucun fichier de `tests`, la promesse n\'est ni tenable ni réfutable — c\'est de la prose.');
  console.error('  Corriger : citer le libellé RÉEL de l\'assertion (ou son titre de test), ou dire « le log');
  console.error('  d\'un run `--no-cache` fait foi » — la forme honnête que la campagne a fini par adopter.\n');
  process.exit(1);
}

const ids = MUTANTS.map((m) => m.id);
const dupIds = [...new Set(ids.filter((v, i) => ids.indexOf(v) !== i))];

if (broken.length || dupIds.length) {
  console.error(`\n✗ MUTANT ANCHORS FAILED — ${broken.length} ancre(s) cassée(s)${dupIds.length ? `, ${dupIds.length} id(s) dupliqué(s)` : ''} sur ${MUTANTS.length} mutants :`);
  for (const b of broken) {
    console.error(`     ${b.m.id.padEnd(26)} ${b.m.target.padEnd(36)} ${b.reason}`);
    if (b.find) console.error(`       find = «${b.find.length > 100 ? `${b.find.slice(0, 100)}…` : b.find}»`);
  }
  for (const id of dupIds) console.error(`     ${id.padEnd(26)} ID DUPLIQUÉ`);
  console.error('\n  Une ancre casse quand sa CIBLE bouge sans que le mutant suive (refactor d\'un co-lane).');
  console.error('  Réancrer le `find` sur le code actuel — ou retirer le mutant si sa garde a disparu.\n');
  process.exit(1);
}

console.log(`✓ mutant anchors: ${MUTANTS.length} mutants, ${cache.size} cibles — chaque \`find\` unique, chaque \`replace\` mute, ids uniques`);
