// src/flux/pack/rebuild.test.mjs — P2 étape 7d : LA gate rebuild (§2.6).
//
// La CLI flux-pack build DEUX FOIS en PROCESS SÉPARÉS sur la même (source, toolchain) →
// archives byte-identiques ≡ le GOLDEN scellé (review-gated : bump si l'émetteur/format/
// toolchain change). Le déterminisme de l'émetteur (étape 5, cross-process prouvé) + la
// discipline conteneur (7b, STORED/trié/epoch-0) rendent ça vrai par construction — cette
// gate le VERROUILLE contre toute régression silencieuse.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SRC = 'plot rsi(close, input(14, 2..100))\n';
// review-gated : le hash scellé du pack RSI de référence (toolchain binaryen 130 + fluxc 1 +
// detmath-v1). Un changement d'émetteur/format/toolchain le CASSE — mise à jour = revue.
// BUMP délibéré (#14b) : ajout du flag `period` aux ParamCells de PÉRIODE (validation de la valeur
// entière au run/reset, §3.2.7, interp≡wasm) — changement de FORMAT du meta sérialisé.
// BUMP délibéré (N_max dynamique étape 2) : ajout du champ `maxLen` au manifeste (§3.2.7 : la période
// réelle max = 100 ici, pour le loader-gate nMax(env) ≥ maxLen) — changement de FORMAT du manifeste.
// BUMP délibéré (audit forgeable — sécurité) : un pack `open` ne livre PLUS l'IR compilé (ir/dag.json),
// SEULEMENT la source (verifyPack re-dérive l'IR localement) — une entrée de moins dans l'archive.
// CHANGEMENTS D'OCTETS intra-v1 tracés ici (la toolchain reste fluxc '1' pendant TOUTE la
// construction de la v1 — décision owner, design optimiseur §5 ; le bump lockstep démarre au
// premier artefact PUBLIÉ) : (a) optimiseur §7.1 T1 actif (un programme à motif x·1/sma…
// change son wasmHash ; le rsi de CE golden ne matche rien) ; (b) fenêtrage M5 §8 — header
// writeIdx@4 + step gardé + exports warmup/beginWindow ⇒ les octets de TOUT module changent.
// (c) fix pass-4 M5 : la sentinelle warmup devient cap+1 (distincte du buffer plein) —
// les octets du warmup de tout module changent (toolchain toujours '1', §5).
// BUMP délibéré (Q3, P1.3 — fold det-const) : DETMATH_ID 'detmath-v1' → 'detmath-v1-cfold'
// (la libm s'exécute désormais À LA COMPILATION, ses résultats entrent dans les octets) —
// le manifeste porte pinnedRoutines.detMath = sha(DETMATH_ID) ⇒ packHash de TOUT pack
// change, même sans site foldé (le rsi de CE golden n'en a pas ; ses octets wasm sont
// inchangés — vérifié : seule la composante manifeste bouge).
// BUMP délibéré (O4b É0, P1.1 — stepRange) : le corps par-barre step(i, t..v) devient le
// corps par-PLAGE stepRange(i0, i1, cbBase, colStride) (boucle interne, colonnes lues par
// bases-en-locals) ; run/advance/warmup = coutures vers ce corps unique (advance/warmup via
// un scratch barre-live de 6 cellules en QUEUE d'état — stateWidth+6, barBase===stateBytes
// préservé, SNAP_LAYOUT_VER v2). Les octets de TOUT module changent (types/fonctions) ;
// SORTIES byte-identiques (oracle 663/0 prouvé avant/après — refactor pur ±0).
// BUMP délibéré (O4b É1) : colonnes UTILISÉES seules (bases/loads/dépôts scratch filtrés
// aux src du dag — le rsi ne charge que close) + writeIdx HISSÉ en local par plage
// (chargé au préambule, garde/incrément en local, spillé i32@4 à l'épilogue). Octets de
// tout module changent ; SORTIES byte-identiques (oracle 663/0 avant/après).
// BUMP délibéré (O4b É3b) : rsi INLINÉ (ring de variations en mémoire, 6 scalaires
// hissés à adresse dynamique So = base + pPI·8 — le rsi de CE golden est runtime-mode).
// Octets du module RSI changent ; SORTIES byte-identiques (oracle 663/0 avant/après).
// BUMP délibéré (O4b É4) : params preamble — les dérivations runtime (clamp [1,bound],
// pI/pF/alpha/oneM/denom/M1, sx/sx2/dd) sont calculées UNE fois par plage dans des
// locals (mémo par cellule), et les nœuds bar-invariants (support ⊆ {const, input})
// remontent au préambule. Le module RSI runtime change ; mode CONST bit-identique
// (oracle 663/0) ; contrat L6 préservé (re-dérivation à chaque plage-de-1).
// BUMP délibéré (O4b É6) : export warmupRange(n) — warmup BATCH sur le corps de plage
// (P2.6) ; TOUT module gagne l'export (octets changent) ; sorties byte-identiques
// (oracle 663/0), packs pré-É6 toujours valides (EXPORT_ALLOW seul, jamais REQUIRED).
// BUMP délibéré (P2.1) : DETMATH_ID 'detmath-v1-cfold' → 'detmath-v2-fmod' (le `%` se lie
// DIRECT à la libm AS — dernier trampoline JS mort). MANIFESTE SEUL : les octets émis sont
// STRICTEMENT inchangés (oracle 663/0 avant/après — seule la liaison d'import change),
// bit-identité % JS ≡ det_fmod AS prouvée (matrice 1M paires + gate I7 par compile).
// BUMP délibéré (P2.4 reset-vif) : le reset RUNTIME zéroe PAR NŒUD, borné par la
// géométrie runtime-p (têtes vives des rings + scalaires) au lieu du plein
// [stateStart, stateBytes) — les octets du module rsi RUNTIME de ce golden changent ;
// mode CONST bit-identique (oracle 663/0) ; SORTIES byte-identiques (gate sweep + suite).
// bump délibéré phase-finale R6 (review-gated) : layout wasm +8 (cellule barrière de chaîne,
// wasm.ts chainCell) — les octets de TOUT module changent ; re-dérivé build déterministe ×2.
const GOLDEN_PACKHASH = 'ed95e4757b2254c3f48bb05b90765387d67f636bcf01ad141adfde3a2a87ab95'; // bump consigné-3 (warmupRange scratchZero — octets-module)
// GOLDEN-2 (P2.5, revue P3-B F5) : le TRACEUR de la classe « bornes implicites ». Le golden
// RSI ci-dessus (bornes DÉCLARÉES 2..100) est INSENSIBLE à P2.5 par construction — le
// mécanisme owner « intra-v1 tracé aux goldens » (FLUXC épinglé '1', limits.ts) ne traçait
// donc PAS cette classe de changements d'octets. Celui-ci épingle un knob de LONGUEUR NON
// BORNÉ : rings aux octets de la borne implicite (500), méta paramCells.hi=500, manifeste
// maxLen=500 (tracking infer P3-B F1). Toute évolution future de la borne (formule
// K/FLOOR/cap/ceinture-lo, table des slots, tracking) CASSE ce hash — bump = revue.
// Rappel opérationnel (P3-B F5) : les caches IDB de dev pré-P2.5 sont jetables (ruling) —
// purger après pull d'un changement de borne (clé toolchain inchangée intra-v1).
const GOLDEN2_SRC = 'plot rsi(close, input(14))\n';
const GOLDEN2_PACKHASH = '7c57cc8837a29595459a33ddc94cc4eb67bac2b9f61ee8111e56b42ea5062b85'; // bump consigné-3 (warmupRange scratchZero — octets-module) // bump R6 (chainCell)
// GOLDEN-3 (scellage P S1-A obs 1) : le traceur d'octets de la famille DÉQUE en RUNTIME.
// Les goldens 1+2 sont des rsi — famille CONTIG : un changement d'octets du chemin déque
// (géométrie ringB du reset-vif P2.4, +1 d'aroon compris) laissait les DEUX goldens verts
// (prouvé au scellage : le mutant « ringB sans +1 » ne cassait ni golden ni sortie — ses
// bornes se recalculaient sans OOB). highest = extremum simple ; aroonup = le chemin p+1.
// Knobs NON bornés (implicite 500) : la classe P2.5 reste tracée ici aussi, sur déque.
const GOLDEN3_SRC = 'plot highest(close, input(14))\nplot aroonup(high, input(25))\n';
const GOLDEN3_PACKHASH = '6cb67b1f85b286cab6d6da75b34726a2a7ce482f97cee120af7c92aca97ec05c'; // bump consigné-3 (warmupRange scratchZero — octets-module) // bump R6 (chainCell)
// GOLDEN-4 (scellage P S1-A obs 1, par SYMÉTRIE) : la 3ᵉ famille du reset-vif P2.4 — WINW
// (fenêtres à poids : alma + hammingMa, les DEUX kernels de WINW_IDS). CONTIG est tracée par
// les goldens 1+2 (rsi), DÉQUE par le golden-3 — un changement d'octets WINW-only ne cassait
// AUCUN traceur. Knobs non bornés (implicite 500) : même patron que le golden-3.
const GOLDEN4_SRC = 'plot alma(close, input(9))\nplot hammingMa(close, input(20))\n';
const GOLDEN4_PACKHASH = '9423f7745e88aa5194f23d288cf4b7707f4b3b9e1860b0a0a875be74f2819a52'; // bump consigné-3 (warmupRange scratchZero — octets-module) // bump R6 (chainCell)
const ARGS = ['--name', 'RSI', '--version', '1.0.0', '--license', 'MIT', '--author', 'm0', '--distribution', 'open', '--seal'];

// audit (gap coverage) : le golden ci-dessus ne prouve qu'UN SEUL programme matche sa valeur scellée —
// sans témoin qu'un AUTRE programme la MANQUE, un golden constant (ou un émetteur qui renverrait une
// constante) passerait cette gate à vide. MUTANT MINIMAL (rsi 14→15, un seul caractère de SRC) : ni
// scellé, ni comparé au golden pour ÉGALITÉ — seulement pour INÉGALITÉ (anti-vacuité, §2.6). Ne PAS en
// sceller le hash : la valeur exacte n'a aucune importance, seul compte qu'elle DIFFÈRE + soit stable.
const SRC_MUTANT = 'plot rsi(close, input(15, 2..100))\n';

// vérif INDÉPENDANTE (node:crypto, hors du chemin sha256hex/crypto.subtle du writer) : sert à prouver
// que packHash = fonction PURE des octets canoniques de l'archive (mêmes octets ⇒ même hash), pas une
// valeur auto-rapportée déconnectée de ce qui a été réellement écrit sur disque.
const sha256hexOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

function buildOnce(source = SRC) {
  const dir = mkdtempSync(join(tmpdir(), 'fluxpack-'));
  const src = join(dir, 'x.flux'), out = join(dir, 'x.fluxpack');
  writeFileSync(src, source);
  const stdout = execFileSync('node', ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/flux-pack.mjs', 'build', src, '--out', out, ...ARGS], { cwd: ROOT }).toString();
  return { pack: readFileSync(out), rep: JSON.parse(stdout.trim().split('\n').pop()) };
}

test('rebuild — 2 builds CROSS-PROCESS = archives byte-identiques ≡ golden scellé (§2.6)', () => {
  const a = buildOnce(), b = buildOnce();
  assert.deepEqual([...a.pack], [...b.pack], 'archives byte-identiques cross-process');
  assert.equal(a.rep.packHash, b.rep.packHash, 'packHash stable cross-process');
  assert.equal(a.rep.packHash, GOLDEN_PACKHASH, 'packHash ≡ golden (review-gated : bump délibéré si émetteur/format/toolchain change)');
  assert.equal(a.rep.sweep, 5, 'sweep de params gaté');
  // packHash = fonction PURE des octets canoniques (mêmes octets ⇒ même hash), vérifié via les sorties
  // de build DÉJÀ produites ci-dessus (aucun build supplémentaire) par un chemin de hash indépendant.
  assert.equal(sha256hexOf(a.pack), a.rep.packHash, 'packHash rapporté (build a) ≡ sha256(octets archive) — fonction pure des octets');
  assert.equal(sha256hexOf(b.pack), b.rep.packHash, 'packHash rapporté (build b) ≡ sha256(octets archive) — fonction pure des octets');
});

test('rebuild — MUTANT-PROOF anti-vacuité : programme minimalement perturbé (rsi 14→15) diffère du golden ET reste auto-reproductible cross-process (§2.6)', () => {
  const a = buildOnce(SRC_MUTANT), b = buildOnce(SRC_MUTANT);
  // reproductibilité D'ABORD : la discrimination vs golden doit venir du CONTENU, pas d'un aléa
  // cross-process (sinon une inégalité vs golden ne prouverait rien — elle pourrait tout aussi bien
  // venir de nondéterminisme que d'un vrai écart de contenu).
  assert.deepEqual([...a.pack], [...b.pack], 'mutant : archives byte-identiques cross-process (pas de nondéterminisme)');
  assert.equal(a.rep.packHash, b.rep.packHash, 'mutant : packHash stable cross-process');
  // packHash = fonction pure des octets, revérifié sur CE contenu (différent du golden) — même chemin
  // de vérification indépendante que le test golden ci-dessus.
  assert.equal(sha256hexOf(a.pack), a.rep.packHash, 'mutant : packHash rapporté ≡ sha256(octets archive) — fonction pure des octets');
  // ANTI-VACUITÉ : le golden DOIT discriminer ce programme — une seule unité (14→15) suffit à le faire
  // sortir du hash scellé. Si cette assertion échouait, GOLDEN_PACKHASH serait une constante passe-partout
  // (ou l'émetteur ignorerait le contenu) et la gate rebuild ne prouverait RIEN sur le programme RSI réel.
  assert.notEqual(a.rep.packHash, GOLDEN_PACKHASH, 'mutant : packHash DOIT différer du golden — preuve que le golden MORD (pas une constante passe-partout)');
  assert.notEqual(b.rep.packHash, GOLDEN_PACKHASH, 'mutant (2e build) : packHash DOIT différer du golden');
});

test('rebuild — golden-2 : knob de longueur NON BORNÉ, le traceur de la classe bornes implicites (P2.5)', () => {
  const a = buildOnce(GOLDEN2_SRC);
  assert.equal(a.rep.packHash, GOLDEN2_PACKHASH, 'packHash ≡ golden-2 (toute évolution de la borne implicite casse ICI — bump = revue)');
});

test('rebuild — golden-3 : famille DÉQUE runtime knobbée (highest + aroonup p+1), le traceur d\'octets déque (scellage P S1-A)', () => {
  const a = buildOnce(GOLDEN3_SRC);
  assert.equal(a.rep.packHash, GOLDEN3_PACKHASH, 'packHash ≡ golden-3 (un changement d\'octets du chemin déque casse ICI — bump = revue)');
  assert.equal(a.rep.sweep, 25, 'sweep 5×5 : les DEUX knobs sont gatés');
});

test('rebuild — golden-4 : famille WINW runtime knobbée (alma + hammingMa), le traceur d\'octets fenêtres-à-poids (scellage P S1-A, symétrie)', () => {
  const a = buildOnce(GOLDEN4_SRC);
  assert.equal(a.rep.packHash, GOLDEN4_PACKHASH, 'packHash ≡ golden-4 (un changement d\'octets du chemin WINW casse ICI — bump = revue)');
  assert.equal(a.rep.sweep, 25, 'sweep 5×5 : les DEUX knobs sont gatés');
});

test('rebuild — CLI --out route vers le chemin DEMANDÉ, pas le défaut dérivé de la source (item 2 panier)', () => {
  // item 2 panier post-P (S5-A obs 4) : buildOnce demande --out x.fluxpack qui COÏNCIDE avec le
  // défaut dérivé de x.flux — un mutant qui ignore --out (out = srcPath.replace(…)) survivait, la
  // suite verte. Kill : --out vers un nom SANS rapport avec la source + assert le pack AU CHEMIN
  // DEMANDÉ ET son ABSENCE au défaut dérivé (sinon --out ignoré). Mutant (--out débranché) → rouge.
  const dir = mkdtempSync(join(tmpdir(), 'fluxpack-'));
  const src = join(dir, 'x.flux');
  writeFileSync(src, SRC);
  const requested = join(dir, 'autre-nom.fluxpack');   // nom SANS rapport avec x.flux
  const derivedDefault = join(dir, 'x.fluxpack');       // le défaut que --out doit SUPPLANTER
  const r = spawnSync('node', ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/flux-pack.mjs', 'build', src, '--out', requested, ...ARGS], { cwd: ROOT });
  assert.equal(r.status, 0, r.stderr.toString());
  assert.ok(existsSync(requested), 'le pack existe AU CHEMIN DEMANDÉ par --out');
  assert.ok(!existsSync(derivedDefault), 'et PAS au défaut dérivé de la source (sinon --out serait ignoré)');
});

test('rebuild — CLI frontière rulings : --distribution/--label-policy invalides = exit 2 ; lints sur STDERR, stdout = JSON seul (scellage P S5-A F1 + item 1 panier)', () => {
  // S5-A F1 : ces deux contrats des rulings (validation à la frontière JS non-typée + lints
  // JAMAIS mêlés au JSON de --seal) étaient shipés SANS kill — une typo « --label-policy
  // neutre » traversait en exit 0 vers un manifeste closed AUTHORED (labels/names en clair :
  // la fuite de structure P4-F1, rouverte derrière une faute de frappe), et des lints
  // déroutés sur stdout ne cassaient rien (la gate rebuild ne survivait que par pop()).
  const dir = mkdtempSync(join(tmpdir(), 'fluxpack-'));
  const src = join(dir, 'x.flux');
  writeFileSync(src, 'plot rsi(close, 14) as stochastic\n');
  const argsBase = ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/flux-pack.mjs', 'build', src,
    '--out', join(dir, 'x.fluxpack'), '--name', 'X', '--version', '1.0.0', '--license', 'MIT',
    '--author', 'm0', '--distribution', 'closed', '--seal'];
  // (1) valeur bogus → exit 2 AVANT toute construction (jamais un pack authored silencieux)
  const bad = spawnSync('node', [...argsBase, '--label-policy', 'neutre'], { cwd: ROOT });
  assert.equal(bad.status, 2, 'typo --label-policy → exit 2');
  assert.match(bad.stderr.toString(), /label-policy.*invalide/);
  // (1bis) item 1 panier post-P : --distribution invalide (typo « close » pour « closed ») →
  //   exit 2 AVANT build. Sans la validation, la coercition silencieuse en 'open' livrait
  //   src/main.flux dans le pack (fuite de source, classe P4-F1). Mutant (garde retirée) → rouge.
  const badDist = spawnSync('node', argsBase.map((a) => (a === 'closed' ? 'close' : a)), { cwd: ROOT });
  assert.equal(badDist.status, 2, 'typo --distribution « close » → exit 2');
  assert.match(badDist.stderr.toString(), /distribution.*invalide/);
  const okOpen = spawnSync('node', argsBase.map((a) => (a === 'closed' ? 'open' : a)), { cwd: ROOT });
  assert.equal(okOpen.status, 0, 'explicite --distribution open → exit 0 (pas de régression) : ' + okOpen.stderr.toString());
  // (2) closed + alias catalogue (stochastic ∈ BUILTIN_SURFACE_NAMES) → lint sur STDERR ;
  //     stdout = les lignes de rapport dont la DERNIÈRE est le JSON --seal, sans aucun lint
  const ok = spawnSync('node', argsBase, { cwd: ROOT });
  assert.equal(ok.status, 0, ok.stderr.toString());
  assert.match(ok.stderr.toString(), /lint : .*catalogue/, 'les lints vivent sur STDERR');
  const lines = ok.stdout.toString().trim().split('\n');
  const rep = JSON.parse(lines[lines.length - 1]);
  assert.ok(rep.packHash, 'dernière ligne stdout = le JSON de --seal, parseable');
  assert.ok(!lines.some((l) => l.startsWith('lint : ')), 'stdout JAMAIS pollué par les lints');
  assert.equal(rep.lints.length, 1, 'le rapport JSON porte AUSSI le lint (canal machine)');
  // (3) S6-A F2 : les PASSTHROUGHS eux-mêmes (le câblage CLI→writer, pas la validation) —
  //     débranchés, ils livraient en exit 0 silencieux l'artefact RUNTIME (au lieu de sealed :
  //     la promesse défauts-foldés/params-[]/sweep-1 perdue) ou NEUTRAL (au lieu du souverain
  //     authored). Source à KNOB + RECORD : les deux effets sont observables au rapport seul.
  const src2 = join(dir, 'y.flux');
  writeFileSync(src2, 'plot macd(close, input(12, 2..80), 26, 9) as m\n');
  const args2 = ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/flux-pack.mjs', 'build', src2,
    '--out', join(dir, 'y.fluxpack'), '--name', 'Y', '--version', '1.0.0', '--license', 'MIT',
    '--author', 'm0', '--distribution', 'closed', '--seal'];
  const runNeutral = spawnSync('node', args2, { cwd: ROOT });
  assert.equal(runNeutral.status, 0, runNeutral.stderr.toString());
  const repNeutral = JSON.parse(runNeutral.stdout.toString().trim().split('\n').pop());
  assert.equal(repNeutral.sweep, 5, 'runtime par défaut : le knob est sweepé');
  const sealed = spawnSync('node', [...args2, '--sealed-settings'], { cwd: ROOT });
  assert.equal(sealed.status, 0, sealed.stderr.toString());
  const repSealed = JSON.parse(sealed.stdout.toString().trim().split('\n').pop());
  assert.equal(repSealed.sweep, 1, '--sealed-settings CÂBLÉ : défauts foldés, gate paramSweep 1');
  const auth = spawnSync('node', [...args2, '--label-policy', 'authored'], { cwd: ROOT });
  assert.equal(auth.status, 0, auth.stderr.toString());
  const repAuth = JSON.parse(auth.stdout.toString().trim().split('\n').pop());
  assert.notEqual(repAuth.packHash, repNeutral.packHash, '--label-policy CÂBLÉ : manifeste authored ≠ neutral (names macd/signal/hist vs jetons)');
});
