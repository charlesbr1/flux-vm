#!/usr/bin/env node
// scripts/flux-mutate.mjs — T2 mechanized mutation-testing harness (test-only infra, no prod change).
//
// Converts "the suite bites" from a NARRATIVE claim into a MEASURED number. For each mutant in
// scripts/flux-mutants.mjs: patch ONE production file textually → run the scoped test file(s) →
// the suite MUST go RED (fault detected = "killed"). A GREEN run = SURVIVOR (a fault the suite
// cannot see). Every scoped survivor is re-run against the FULL suite to tell a real adequacy
// gap from a too-narrow scope. Sources are snapshotted (current WORKING-TREE bytes — NOT HEAD,
// which would clobber the T0/T1 changes) and restored after every mutant + on any signal/crash.
//
// Usage:
//   node --experimental-strip-types scripts/flux-mutate.mjs            # run the catalog (scoped)
//   node ... scripts/flux-mutate.mjs --only=IL         # filter by id/target/tag substring
//   node ... scripts/flux-mutate.mjs --full            # run the WHOLE test:flux per mutant (slow, authoritative)
//   node ... scripts/flux-mutate.mjs --list            # print the catalog, run nothing
//   node ... scripts/flux-mutate.mjs --json            # machine-readable summary on stdout
//   node ... scripts/flux-mutate.mjs --jobs=N          # N workers ISOLÉS (répertoires jetables) — voir ci-dessous
//   node ... scripts/flux-mutate.mjs --no-cache        # ignorer le cache de noms de tests (§ pruning)
//   node ... scripts/flux-mutate.mjs --changed[=REF]   # only mutants whose target OR suite differs vs REF
//                                                      # (default HEAD = uncommitted work); a catalog edit reruns
//                                                      # everything. For slice work: skip nets nobody touched.
//                                                      # predeploy keeps the FULL run — this never weakens it.
// ── PARALLÉLISME (`--jobs=N`) ─────────────────────────────────────────────────────────────────
// Le harnais patche une source EN PLACE : deux mutants concurrents dans le même arbre se
// marcheraient dessus. Chaque worker reçoit donc un RÉPERTOIRE JETABLE — une copie de l'arbre de
// travail (rsync, sans .git ni node_modules) avec `node_modules` et `.git` en liens symboliques.
// ⚠ COÛT RÉEL, re-mesuré au round 20 : **~107 Mo** par worker (`rsync --stats` : 4 616 fichiers,
// 102 Mo ; `du -sh` d'un worker : 107 Mo), contre 334 Mo si on copiait les dépendances. Le « ~16
// Mo » qui figurait ici était faux d'un facteur 6,7 — et ce fichier se contredisait lui-même deux
// écrans plus bas (« sans ces exclusions un worker pèse 171 Mo », « scratchpad = 64,6 Mo » ⇒
// 171 − 64,6 = 106, pas 16). À `--jobs=8` c'est donc ~0,9 Go de temporaire, pas 130 Mo.
// ⚠ EFFET DE BORD QUI VAUT À LUI SEUL LE DÉTOUR : en `--jobs>1`, l'ARBRE PRINCIPAL N'EST JAMAIS
// MUTÉ. Le risque « le run meurt et laisse une source patchée » — qui a réellement produit un
// commit contenant une mutation — disparaît par construction, puisque les mutations ne vivent que
// dans des répertoires qu'on jette. `restoreAll` reste pour le mode séquentiel.
//
// ── ÉLAGAGE DES SUITES (cache de noms de tests) ───────────────────────────────────────────────
// Mesuré : 38 % des mutants pèsent 75 % du temps, parce qu'un mutant relance sa suite ENTIÈRE
// alors qu'un ou deux tests suffisent à le tuer. Quand un mutant est tué, on retient LE NOM des
// tests qui ont rougi ; au run suivant on tente d'abord `--test-name-pattern` sur ces seuls noms.
// ⚠ SÛR PAR CONSTRUCTION : un passage étroit qui ROUGIT est définitif (un test rouge = faute
// détectée) ; un passage étroit qui reste VERT ne conclut rien et retombe sur la suite complète.
// Le cache ne peut donc coûter que du temps, jamais un faux « survivant ».
//
// Sortie non nulle SI ET SEULEMENT SI : un survivant INATTENDU, un mutant invalide, une erreur de
// run, une mutation restée dans l'arbre, ou une cible modifiée PENDANT le run (verdicts mesurés
// contre des octets qui ont bougé — ininterprétables, même si rien n'a été écrasé).

import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { STANDALONE_MUTANTS as MUTANTS } from './flux-mutants.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const FULL = has('--full');
const LIST = has('--list');
const JSON_OUT = has('--json');
const onlyArg = argv.find((a) => a.startsWith('--only='));
const ONLY = onlyArg ? onlyArg.slice('--only='.length) : null;
const jobsArg = argv.find((a) => a.startsWith('--jobs='));
const JOBS = Math.max(1, Math.min(32, jobsArg ? Number(jobsArg.slice('--jobs='.length)) || 1 : 1));
const NO_CACHE = has('--no-cache');
const changedArg = argv.find((a) => a === '--changed' || a.startsWith('--changed='));
const CHANGED_REF = changedArg ? (changedArg.startsWith('--changed=') ? changedArg.slice('--changed='.length) : 'HEAD') : null;
// Clôture T7 : GARDE-FOU flag-inconnu — 4 incidents de session (« --help » etc. ⇒ run
// catalogue FULL qui MUTE LES SOURCES in-place pendant qu'un humain/agent regarde ailleurs).
// Un flag non reconnu = REFUS NET avec l'usage, jamais un run surprise.
{
  const known = (a) => a === '--full' || a === '--list' || a === '--json' || a.startsWith('--only=')
    || a === '--changed' || a.startsWith('--changed=') || a.startsWith('--jobs=') || a === '--no-cache';
  const bad = argv.find((a) => !known(a));
  if (bad !== undefined) {
    console.error(`flux-mutate : flag inconnu « ${bad} » — REFUS (un run non-scopé mute les sources in-place).`);
    console.error('Usage : --only=<substr> | --changed[=REF] | --jobs=N | --no-cache | --full | --list | --json');
    process.exit(2);
  }
}

const NODE_FLAGS = ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--test', '--experimental-strip-types'];
// ⚠ ÉCART ASSUMÉ AVEC `test:flux`, ET C'EST UN CHOIX, PAS UN OUBLI. La gate de référence porte
// `--test-concurrency=1` depuis l'incident consigné en `c51408d19` (« LE "SÉRIEL" N'EN ÉTAIT PAS
// UN … identité de flake MOUVANTE sous forte contention, ~80 tests display apparemment sautés sous
// famine … une gate de référence se doit d'être déterministe avant d'être rapide »). Le harnais,
// lui, lance des MILLIERS d'invocations : mesuré, le sériel coûte ≈4× (44 s → 173 s sur la suite
// complète), ce qui porterait le catalogue de ~30 min à plusieurs heures.
// Le risque que ce flag écarte — un verdict qui vient de la MACHINE et non de la mutation — est
// donc traité autrement, et par des gardes qui coûtent ~0 : baseline dans CHAQUE worker + égalité
// des COMPTES entre workers · baseline À VIDE de la suite complète avant d'interpréter un
// « scope-gap » · rejeu d'un kill de suite complète · refus de conclure sur deux dépassements.
// ⚠ RÉSIDU : les runs SCOPÉS restent en profil parallèle. Un flake y est possible ; il produit un
// KILLED, donc un faux « détecté » — pas un faux survivant. Si la classe se manifeste, la sortie
// est d'ajouter le flag AU CHEMIN SCOPÉ, pas de le mettre partout.
// ⚠ les délais SUIVENT la contention. Mesuré au sceau : le mutant scopé le plus lent passe de
// ≤ 11,9 s en séquentiel à 97,8 s à `--jobs=8` — 1,53× de marge seulement sur 150 s. Or un
// dépassement est scoré KILLED (« un hang EST une détection ») : sur une machine plus lente ou à
// `--jobs` plus haut, un mutant serait déclaré tué par pure lenteur. On met donc la marge à
// l'échelle du parallélisme, ET on rend tout dépassement VISIBLE (jamais silencieux).
const SCOPE_TIMEOUT = 150_000 * Math.max(1, JOBS / 2);
const FULL_TIMEOUT = 300_000 * Math.max(1, JOBS / 2);

const say = (...a) => { if (!JSON_OUT) console.log(...a); };

// ── the full test:flux surface (globs are shell-expanded by npm; we expand by hand for direct spawn)
function fullSuiteFiles() {
  const out = [];
  // ⚠ CETTE LISTE SE DÉRIVE DU CATALOGUE, ELLE NE S'ÉNUMÈRE PLUS À LA MAIN. Deux fois elle a été
  // trop étroite, et chaque fois pour la même raison — un répertoire oublié :
  //   · `src/flux/editor` manquait (15 mutants y sont scopés UNIQUEMENT) ;
  //   · `src/chart` manquait, alors que `src/chart/indicators-host.test.mjs` porte les CONTRÔLES
  //     du gate markup-escape-fence — et que `LBL-mafill-raw` n'est tué QUE par eux. Mesuré au
  //     round 18 : un mutant re-scopé hors de son tueur ressortait « SURVIVED » de la
  //     confirmation, parce que la « suite complète » ne contenait pas le fichier qui le tue.
  // Or cette fonction sert à répondre « un test HORS de la portée du mutant le tuerait-il ? » :
  // une suite plus étroite que le catalogue lui-même rend cette question sans objet, en silence.
  // On prend donc l'union des répertoires flux ET de TOUT répertoire qu'un mutant cite dans ses
  // `tests` — la liste ne peut plus être en retard sur le catalogue.
  const dirs = new Set(['src/flux/lang', 'src/flux/display', 'src/flux/pack', 'src/flux/editor', 'src/flux/net']);
  // ⚠ `lastIndexOf('/')` rend −1 sur un chemin SANS `/`, et `slice(0, -1)` ampute alors le chemin
  // de son dernier caractère : `readdirSync` lève, le harnais meurt en `FATAL`. Aucun mutant n'est
  // dans ce cas aujourd'hui (mesuré : 0 test sans `/`, 0 hors `src/`, 0 répertoire inexistant) —
  // c'est donc une garde, pas un correctif de bug observé, et elle coûte deux comparaisons.
  for (const m of MUTANTS) {
    for (const t of m.tests) {
      const i = t.lastIndexOf('/');
      if (i > 0 && existsSync(join(ROOT, t.slice(0, i)))) dirs.add(t.slice(0, i));
    }
  }
  for (const d of [...dirs].sort()) {
    for (const f of readdirSync(join(ROOT, d))) if (f.endsWith('.test.mjs')) out.push(`${d}/${f}`);
  }
  return out.sort();
}

// ── la suite complète, baselinée À VIDE — une seule fois, et seulement si on en a besoin ──
// C'est `fullSuiteFiles()` qui tranche chaque SURVIVANT (voie « scope-gap »), et en mode scopé
// elle n'était couverte par AUCUNE baseline : un rouge systématique qui y traîne se lit alors
// « la mutation a été détectée ». On la mesure donc à vide, en MÉMO — sur un run où rien ne
// survit, elle n'est jamais lancée, donc elle ne coûte rien.
let baseFullMemo = null;
function baselineComplete(dir) {
  if (!baseFullMemo) {
    baseFullMemo = runTests(fullSuiteFiles(), FULL_TIMEOUT, dir)
      // ⚠ UN DÉPASSEMENT N'EST PAS « LA SUITE ÉTAIT DÉJÀ ROUGE ». `verdict()` compte `timedOut`
      // comme un kill ; l'utiliser tel quel ici faisait dire à la baseline « répare la suite
      // d'abord » sur une suite parfaitement VERTE que la machine n'avait pas eu le temps de
      // finir — et comme c'est un MÉMO, un seul dépassement empoisonnait tout le run. C'est le
      // miroir exact de la doctrine gravée quinze lignes plus bas pour le rejeu : une mesure
      // qu'on n'a pas su faire n'est pas une mesure. On distingue donc les deux cas.
      .then((r) => ({ ok: !r.timedOut && verdict(r) === 'survived', timedOut: !!r.timedOut, fail: r.fail ?? '?', tests: r.tests }));
  }
  return baseFullMemo;
}

// ── run node --test over the given files; report {status,timedOut,tests,fail,pass,ms,tail,failed}
// ASYNCHRONE : c'est ce qui permet le pool de workers. `dir` = le répertoire du worker (l'arbre
// principal quand --jobs=1) ; `pattern` = un `--test-name-pattern` optionnel (élagage, §en-tête).
function runTests(files, timeout, dir = ROOT, pattern = null) {
  const t0 = Date.now();
  const args = [...NODE_FLAGS, ...(pattern ? [`--test-name-pattern=${pattern}`] : []), ...files];
  return new Promise((resolve) => {
    const ch = spawn('node', args, { cwd: dir, env: process.env });
    let out = '';
    let killed = false;
    const cap = (b) => { if (out.length < 8 * 1024 * 1024) out += b; };
    ch.stdout.on('data', cap); ch.stderr.on('data', cap);
    const tmr = setTimeout(() => { killed = true; ch.kill('SIGKILL'); }, timeout);
    ch.on('close', (status) => {
      clearTimeout(tmr);
      const num = (re) => { const m = out.match(re); return m ? Number(m[1]) : null; };
      // les NOMS des tests rouges — la matière du cache d'élagage. Le rapporteur par défaut écrit
      // « ✖ nom (1.23ms) » ; on dédoublonne (la section « failing tests: » les répète).
      const failed = [...new Set([...out.matchAll(/^\s*✖ (.+?) \(\d+(?:\.\d+)?ms\)\s*$/gm)].map((m) => m[1]))];
      resolve({
        status, timedOut: killed,
        tests: num(/^[\sℹ#]*tests (\d+)\s*$/m),
        fail: num(/^[\sℹ#]*fail (\d+)\s*$/m),
        pass: num(/^[\sℹ#]*pass (\d+)\s*$/m),
        ms: Date.now() - t0, failed, tail: out.slice(-1800),
      });
    });
  });
}

// ── répertoires de travail ISOLÉS (un par worker) ─────────────────────────────────────────────
// rsync sans .git ni node_modules (~107 Mo par worker, re-mesuré — voir « COÛT RÉEL » en tête ;
// un « 16 Mo » a traîné ICI après que l'en-tête a été rectifié, r21), puis node_modules en LIEN —
// copier 334 Mo par worker serait absurde. Les mutations ne vivent donc QUE là, jamais dans
// l'arbre principal.
const workDirs = [];
let workBase = null;
function makeWorkDirs(n) {
  if (n <= 1) return [ROOT];
  const base = join(tmpdir(), `flux-mutate-w-${process.pid}`);
  workBase = base;
  mkdirSync(base, { recursive: true });
  for (let i = 0; i < n; i++) {
    const d = join(base, `w${i}`);
    mkdirSync(d, { recursive: true });
    // `scratchpad` est le plus gros poste (64,6 Mo mesurés) et aucun test n'en dépend ; `dist`
    // et `.next` sont des sorties de build. Sans ces exclusions un worker pèse 171 Mo — 1,37 Go
    // à `--jobs=8`, dix fois le chiffre que j'avais annoncé de tête au premier jet.
    const r = spawnSync('rsync', ['-a', '--delete', '--exclude=.git', '--exclude=node_modules',
      '--exclude=scratchpad', '--exclude=dist', '--exclude=.next', `${ROOT}/`, `${d}/`], { encoding: 'utf8' });
    // ⚠ NETTOYER AVANT DE SORTIR : mesuré, un abandon ici laissait 215 Mo derrière lui. Le
    // chemin « baseline rouge » appelait bien `dropWorkDirs()` ; ces deux-ci l'oubliaient — et le
    // second est celui que le round 18 venait d'AJOUTER, en même temps que la garde.
    if (r.status !== 0) { console.error(`--jobs : rsync a échoué pour ${d}\n${r.stderr}`); dropWorkDirs(); process.exit(2); }
    try { symlinkSync(join(ROOT, 'node_modules'), join(d, 'node_modules'), 'dir'); } catch { /* déjà là */ }
    // `.git` EN LIEN, et ce n'est pas un détail de confort : sans lui, tout test qui interroge git
    // échoue dans le worker. MESURÉ — le gate `check-markup-escape-fence` fait `git ls-files`, donc
    // `indicators-host.test.mjs` rougissait sur un worker VIERGE, et les 7 mutants rattachés à ce
    // fichier étaient scorés KILLED sans qu'aucune mutation n'y soit pour rien (dont les 2 SEULS
    // que le gate tue : la surveillance du gate n'existait plus, en silence).
    // Le lien ne rend pas le worker plus permissif : le chemin SÉQUENTIEL tourne, lui, DANS le
    // dépôt principal avec son vrai `.git`. Le lien rétablit l'ÉQUIVALENCE, il ne l'élargit pas.
    try { symlinkSync(join(ROOT, '.git'), join(d, '.git'), 'dir'); } catch { /* déjà là */ }
    // ⚠ LES DEUX `catch` CI-DESSUS AVALENT TOUTE ERREUR, pas seulement `EEXIST` — et l'absence de
    // ces deux liens est la cause EXACTE du faux-KILLED historique. Le `rsync`, lui, est vérifié
    // (`r.status` ci-dessus) ; les liens ne l'étaient pas. On vérifie donc le RÉSULTAT, pas
    // l'absence d'exception : c'est la seule formulation qui survit à un `catch` trop large.
    for (const lien of ['node_modules', '.git']) {
      if (existsSync(join(d, lien))) continue;
      console.error(`--jobs : \`${lien}\` absent du worker ${d} — un worker incomplet rend des verdicts SANS INFORMATION (un « KILLED » y est indistinguable d'un vrai).`);
      dropWorkDirs();
      process.exit(2);
    }
    workDirs.push(d);
  }
  return workDirs;
}
function dropWorkDirs() {
  for (const d of workDirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } }
  workDirs.length = 0;
  // le PARENT aussi : sans ça il restait un répertoire vide par run (12 traînaient déjà).
  if (workBase) { try { rmSync(workBase, { recursive: true, force: true }); } catch { /* best effort */ } workBase = null; }
}

// ── cache d'ÉLAGAGE : mutant → noms des tests qui l'ont tué ────────────────────────────────────
const CACHE_PATH = join(ROOT, '.mutate-killcache.json');
let killCache = {};
if (!NO_CACHE && existsSync(CACHE_PATH)) {
  try { killCache = JSON.parse(readFileSync(CACHE_PATH, 'utf8')); } catch { killCache = {}; }
}
const rxEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const saveCache = () => { if (!NO_CACHE) { try { writeFileSync(CACHE_PATH, JSON.stringify(killCache, null, 0)); } catch { /* best effort */ } } };

// killed = the suite DETECTED the fault (non-zero exit, a failing test, or a hang).
// survived = clean green with tests actually run. error = ran 0 tests (inconclusive).
function verdict(res) {
  if (res.timedOut) return 'killed';
  if (res.status !== 0 || (res.fail ?? 0) > 0) return 'killed';
  if (res.tests === 0) return 'error';
  return 'survived';
}

// ── instantané des sources + filet de restauration (octets du worktree au DÉBUT du run) ──
// ⚠ PAS de copie disque « au cas où un kill -9 ». Il y en avait une : elle n'a JAMAIS été relue,
// par personne — code mort dont le commentaire promettait une protection qui n'existait pas. Ce
// qui récupère RÉELLEMENT une source restée mutée après un SIGKILL, c'est `git checkout -- <f>`
// (et `scratchpad/post-mutate-check.mjs` pour la DÉTECTER) : git est déjà la sauvegarde, une
// seconde à `$TMPDIR` n'ajoutait rien — sinon un chemin FIXE partagé entre runs concurrents.
const targets = [...new Set(MUTANTS.map((m) => m.target))];
const original = new Map();
for (const t of targets) original.set(t, readFileSync(join(ROOT, t)));

// Le discriminant entre « une mutation est restée » et « quelqu'un a édité ce fichier pendant le
// run ». Il doit être EXACT, pas heuristique :
//   · une première version demandait « le texte porte-t-il le `replace` d'un mutant, absent de
//     l'instantané ? », en affirmant que c'était le prédicat de `post-mutate-check`. C'ÉTAIT FAUX
//     (celui-ci teste `find` disparu ET `replace` présent), et surtout AVEUGLE sur **62 des 1 004
//     mutants — 6,2 %** : 12 ont un `replace` VIDE (`includes('')` est vrai des deux côtés), 50 ont
//     un `replace` qui figure DÉJÀ dans la cible pristine. Pour ceux-là, une mutation restée dans
//     l'arbre était classée « édition légitime » et le harnais affichait « Rien à faire : l'arbre
//     est à jour » — l'incident « mutate peut ne pas restaurer » rouvert, avec un message qui
//     décourage de vérifier.
//   · le prédicat de `post-mutate-check` AVAIT lui aussi un angle mort (un `replace` qui CONTIENT
//     le `find` — mutant ADDITIF — laisse `find` présent après mutation : mesuré,
//     `PF-served-decoded`, rejoint par `LBL-bypass-paren` au r21 — la classe comptait DEUX
//     membres quand cette ligne n'en nommait qu'un). FERMÉ au r22 : son prédicat est
//     additif-conscient (la signature devient la présence du REPLACE entier), `--self-test` à
//     l'appui.
// On ne devine donc pas : on RECONSTITUE. Le texte courant est-il exactement « l'instantané avec
// le mutant M appliqué » ? Cette question n'a aucun angle mort, et elle coûte quelques `replace`
// par cible sale — jamais sur le chemin chaud.
const mutantsParCible = new Map();
for (const m of MUTANTS) {
  if (!mutantsParCible.has(m.target)) mutantsParCible.set(m.target, []);
  mutantsParCible.get(m.target).push(m);
}
const porteUneMutation = (t, texte) => {
  const snap = original.get(t).toString('utf8');
  return (mutantsParCible.get(t) || []).some((m) => snap.includes(m.find) && snap.replace(m.find, m.replace) === texte);
};

let restoring = false, rapportFait = false;
/** Rend `{ restaurés, refusés }`. N'ÉCRIT QUE ce qu'il sait être une mutation. */
function restoreAll() {
  const restaurés = [], refusés = [];
  if (restoring) return { restaurés, refusés };
  restoring = true;
  // ⚠ EN `--jobs>1`, ROOT N'A JAMAIS ÉTÉ MUTÉ — les mutations ne vivent que dans les répertoires
  // jetables. Y réécrire l'instantané n'est donc PAS une restauration : c'est un ÉCRASEMENT, avec
  // des octets pris au DÉBUT du run. Si l'arbre a bougé depuis (un rebase, un pull, une édition),
  // on REVERT silencieusement le travail de quelqu'un d'autre.
  // MESURÉ, et pas en théorie : un run parallèle qui a survécu à un rebase a réécrit une version
  // périmée de `src/chart-3d/webgpu/renderer.ts` — un revert de commentaires du tronc, invisible
  // au `post-mutate-check` (qui cherche des MUTATIONS, pas des instantanés périmés) et repéré
  // seulement parce que `git status` ne collait pas.
  // ⚠ ET EN SÉQUENTIEL LE MÊME DANGER EXISTE : `npm run mutate` n'a PAS de `--jobs`, donc le
  // chemin de release (`predeploy`) est CELUI-CI, sur ≈1 h, et il réécrivait les 43 cibles sans
  // regarder. Mesuré au round 18 : une édition faite pendant le run disparaissait, annoncée
  // « SOURCES LEFT DIRTY » — un diagnostic FAUX, puisque la cause était une édition légitime.
  // On ne restaure donc QUE ce qui porte une mutation ; le reste est REFUSÉ, jamais écrasé.
  if (JOBS === 1) {
    for (const [t, buf] of original) {
      try {
        const cur = readFileSync(join(ROOT, t));
        if (cur.equals(buf)) continue;
        if (porteUneMutation(t, cur.toString('utf8'))) { writeFileSync(join(ROOT, t), buf); restaurés.push(t); }
        else refusés.push(t);
      } catch { /* best effort */ }
    }
  }
  restoring = false;
  // `restoreAll` est appelé plusieurs fois (fin de run, `process.on('exit')`, signaux) : la
  // CLASSIFICATION doit rester juste à chaque appel — un refusé le reste, puisqu'on ne l'écrit
  // pas — mais le RAPPORT, lui, ne se répète pas.
  if (rapportFait) return { restaurés, refusés };
  if (restaurés.length || refusés.length) rapportFait = true;
  if (restaurés.length) console.error(`\n\x1b[41m⚠ MUTATION RESTÉE\x1b[0m — restaurée depuis l'instantané : ${restaurés.join(', ')}`);
  if (refusés.length) {
    console.error(`\n\x1b[41m⚠ CIBLE MODIFIÉE PENDANT LE RUN\x1b[0m : ${refusés.join(', ')}`);
    console.error('   Ces fichiers diffèrent de l\'instantané SANS porter de mutation ⇒ édition/rebase légitime.');
    console.error('   NON ÉCRASÉS (les écraser reverterait ce travail). Rien à faire : l\'arbre est à jour.');
  }
  return { restaurés, refusés };
}
function restoreTarget(t, dir = ROOT) { writeFileSync(join(dir, t), original.get(t)); }
// ⚠ `dropWorkDirs` AUSSI, et pas seulement `restoreAll`. Le chemin `uncaughtException` était la
// SEULE des douze sorties à ne rien nettoyer — mesuré au round 20 : 427 Mo abandonnés par mort
// brutale à `--jobs=4`, et 1,5 Go de résidus des rounds 18/19 retrouvés dans `$TMPDIR`. Le round 19
// avait corrigé les deux sorties de `makeWorkDirs` sans regarder celle-ci.
// `dropWorkDirs` est idempotent (il teste `workBase`), donc l'enregistrer ici est sans risque.
process.on('exit', () => { restoreAll(); dropWorkDirs(); });
// ⚠ les workers aussi : un run interrompu laissait 1,37 Go derrière lui. (SIGKILL reste hors de
// portée par construction — c'est précisément pourquoi `--jobs>1` ne mute jamais l'arbre principal.)
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { restoreAll(); dropWorkDirs(); process.exit(130); });
process.on('uncaughtException', (e) => { restoreAll(); dropWorkDirs(); console.error('\nFATAL — sources restored from snapshot.', e); process.exit(1); });
// une promesse rejetée ne passait par AUCUN handler : même mort, mêmes répertoires abandonnés.
process.on('unhandledRejection', (e) => { restoreAll(); dropWorkDirs(); console.error('\nFATAL — promesse rejetée, sources restaurées.', e); process.exit(1); });

// ── apply exactly ONE occurrence, always from the pristine snapshot (mutants never compound) ──
function applyMutant(m, dir = ROOT) {
  const src = original.get(m.target).toString('utf8');
  const occ = src.split(m.find).length - 1;
  if (occ !== 1) return { ok: false, reason: `find matched ${occ}× in ${m.target} (need exactly 1)` };
  writeFileSync(join(dir, m.target), src.replace(m.find, m.replace));
  return { ok: true };
}

// ── selection / list ──
if (LIST) {
  for (const m of MUTANTS) console.log(`${m.id.padEnd(22)} ${m.target.padEnd(30)} expect=${m.expect}${m.tag ? ` [${m.tag}]` : ''}  ${m.note}`);
  process.exit(0);
}
let selected = ONLY ? MUTANTS.filter((m) => m.id.includes(ONLY) || m.target.includes(ONLY) || (m.tag || '').includes(ONLY)) : MUTANTS;
if (!selected.length) { console.error(`no mutants match --only=${ONLY}`); process.exit(2); }

// ── --changed: drop mutants whose target AND suite files are byte-identical to REF. A mutant's
// verdict can only regress through its mutated source or the tests that bite it — an untouched
// pair means the last green run still stands. An edit to the catalog itself reruns everything
// (entries may have moved/been added). Skipping is a SCHEDULING decision, not a waiver: replay
// a net whenever its target or suite changes; predeploy still runs the full catalog.
let skippedUnchanged = 0;
if (CHANGED_REF) {
  const d = spawnSync('git', ['diff', '--name-only', CHANGED_REF, '--'], { cwd: ROOT, encoding: 'utf8' });
  if (d.status !== 0) { console.error(`--changed: \`git diff --name-only ${CHANGED_REF}\` failed:\n${(d.stderr || '').trim()}`); process.exit(2); }
  const changed = new Set(d.stdout.split('\n').filter(Boolean));
  if (changed.has('scripts/flux-mutants.mjs')) {
    say(`--changed vs ${CHANGED_REF}: the CATALOG itself changed — running all ${selected.length} selected mutant(s)`);
  } else {
    const kept = selected.filter((m) => changed.has(m.target) || m.tests.some((t) => changed.has(t)));
    skippedUnchanged = selected.length - kept.length;
    selected = kept;
    if (!selected.length) {
      console.log(`--changed vs ${CHANGED_REF}: no selected mutant touches the ${changed.size} changed file(s) — ${skippedUnchanged} SKIPPED, 0 run.`);
      console.log('Replay a net whenever its target or suite changes; the full net stays `npm run mutate` (predeploy runs it).');
      process.exit(0);
    }
    say(`--changed vs ${CHANGED_REF}: ${selected.length} mutant(s) touch the diff, ${skippedUnchanged} SKIPPED (unchanged target+suite)`);
  }
}

// ── baseline: the scoped-test union (or full suite) MUST be green, else we cannot measure ──
say(`\n\x1b[1mFLUX MUTATION HARNESS\x1b[0m — ${selected.length} mutant(s), mode=${FULL ? 'FULL' : 'scoped+confirm'}`);
const scopeUnion = [...new Set(selected.flatMap((m) => m.tests))].sort();
const baseFiles = FULL ? fullSuiteFiles() : scopeUnion;
// ⚠ LA BASELINE TOURNE DANS CHAQUE WORKER, pas seulement le premier. C'est la garde structurelle :
// un worker dont l'environnement diverge (un `.git` manquant, un chemin, une variable) rend des
// verdicts SANS INFORMATION — et un « KILLED » sans information ne se distingue pas d'un vrai.
// Mesuré : c'est exactement ce qui est arrivé (7 mutants scorés KILLED sur un worker sans `.git`),
// et une baseline lancée à ROOT ne pouvait pas le voir.
// ⚠ ET UNE BASELINE LANCÉE DANS LE SEUL `dirs[0]` NON PLUS — c'est le défaut trouvé au round 18 :
// la garde existait, son commentaire l'affirmait, et elle ne couvrait QUE le worker 0. Injection
// mesurée (échec du lien `.git` pour i≥1) : baseline VERTE, et un mutant FAUX KILLED sur le
// worker 1, avec « adéquation 100 % » à l'écran. Une garde qui ne couvre qu'un huitième des
// workers est une garde qu'on croit avoir.
// ⚠ COÛT RÉEL, RE-MESURÉ SUR MES PROPRES LOGS — la première version de ce commentaire annonçait
// « ≈ le temps d'UNE baseline », en raisonnant « elles tournent en parallèle, donc même charge
// qu'une vague de mutants ». La prémisse est FAUSSE : une vague de mutants, c'est N runs de un ou
// deux fichiers ; N baselines, c'est N runs de l'union ENTIÈRE, et chaque `node --test` sature
// déjà plusieurs cœurs. Mesuré ici : **16,1 s à 1 worker (55 fichiers) contre 122–143 s à 8** —
// soit ≈8×, pas ≈1×. Sur un catalogue de ≈30 min c'est ≈7 % : le prix reste juste au regard de ce
// qu'il achète (un faux KILLED invalide TOUT le run), mais il fallait l'écrire vrai.
// ⚠ et sur le chemin de RELEASE ce correctif ne change rien : `npm run mutate` n'a pas de
// `--jobs`, donc `dirs = [ROOT]` et il n'y a qu'une baseline.
const dirs = makeWorkDirs(JOBS);
if (JOBS > 1) say(`${JOBS} workers isolés (répertoires jetables, node_modules + .git en lien)`);
say(`baseline: ${baseFiles.length} test file(s)${JOBS > 1 ? ` — DANS LES ${JOBS} workers` : ''}…`);
const bases = await Promise.all(dirs.map((d) => runTests(baseFiles, FULL ? FULL_TIMEOUT : SCOPE_TIMEOUT, d)));
// ⚠ VERT/ROUGE NE SUFFIT PAS : les N workers exécutent la MÊME liste de fichiers, donc leurs
// comptes DOIVENT coïncider. Un worker amputé (rsync partiel, fichier tronqué) rend une baseline
// parfaitement VERTE avec moins de tests — et le harnais accuse ensuite la SUITE (« UNEXPECTED
// SURVIVORS ») de ce qui est une faute d'environnement. Le dépôt a déjà un incident consigné de
// cette classe (~80 tests display « sautés » sous famine, 0 not-ok). La comparaison est gratuite.
const ecarts = bases.map((b, i) => [i, b]).filter(([, b]) => b.tests !== bases[0].tests || b.pass !== bases[0].pass);
if (ecarts.length) {
  console.error(`\nBASELINE INCOHÉRENTE ENTRE WORKERS — la même liste de ${baseFiles.length} fichiers ne rend pas les mêmes comptes :`);
  bases.forEach((b, i) => console.error(`   worker ${i} : ${b.tests} tests, ${b.pass} pass`));
  console.error('⚠ ce n\'est PAS le code : un worker exécute autre chose que les autres (rsync partiel, fichier tronqué).');
  dropWorkDirs();
  process.exit(2);
}
const rouges = bases.map((b, i) => [i, b]).filter(([, b]) => verdict(b) !== 'survived');
if (rouges.length) {
  for (const [i, b] of rouges) {
    console.error(`\nBASELINE NOT GREEN — worker ${i} (status=${b.status} fail=${b.fail} tests=${b.tests}) : impossible de mesurer une adéquation sur une baseline rouge.`);
    console.error(b.tail);
  }
  if (JOBS > 1 && rouges.length < dirs.length) {
    console.error(`\n⚠ ${rouges.length}/${dirs.length} worker(s) SEULEMENT sont rouges : ce n'est PAS le code, c'est l'ENVIRONNEMENT de ces workers-là qui diverge (lien manquant, rsync partiel, EMFILE…).`);
  } else if (JOBS > 1) {
    console.error('\n⚠ TOUS les workers sont rouges : si la suite est verte à ROOT, c\'est le mécanisme d\'isolation qui est en cause, pas un worker.');
  }
  dropWorkDirs();
  process.exit(2);
}
say(`baseline GREEN: ${bases[0].tests} tests, 0 fail${JOBS > 1 ? ` × ${JOBS} workers` : ''} (${(Math.max(...bases.map((b) => b.ms)) / 1000).toFixed(1)}s)\n`);

// ── run the catalog ──
// Un POOL de JOBS workers, chacun sur SON répertoire. `next` distribue : un worker qui finit
// enchaîne, donc les mutants lents ne bloquent pas la file (contrairement à un découpage a priori).
const results = new Array(selected.length);
let next = 0;

async function runOne(m, dir, i) {
  const tag = `[${String(i + 1).padStart(3)}/${selected.length}] ${m.id.padEnd(22)}`;
  const ap = applyMutant(m, dir);
  if (!ap.ok) { say(`${tag} \x1b[35mINVALID\x1b[0m  ${ap.reason}`); return { m, verdict: 'invalid', reason: ap.reason }; }

  let res = null, v = null, elague = false;
  try {
    // ── ÉLAGAGE : d'abord les seuls tests qui ont tué ce mutant la dernière fois ──────────
    const noms = !NO_CACHE && killCache[m.id];
    if (noms && noms.length) {
      const rq = await runTests(m.tests, SCOPE_TIMEOUT, dir, noms.map(rxEsc).join('|'));
      // ROUGE = concluant (un test rouge EST une faute détectée). Tout le reste ne conclut RIEN :
      // on retombe sur la suite complète. Le cache ne peut donc coûter que du temps.
      if (verdict(rq) === 'killed') { res = rq; v = 'killed'; elague = true; }
    }
    if (v === null) {
      res = await runTests(m.tests, SCOPE_TIMEOUT, dir);
      v = verdict(res);
      if (v === 'killed' && res.failed.length) killCache[m.id] = res.failed.slice(0, 6);
    }
  } finally { restoreTarget(m.target, dir); }

  let fullVerdict = null;
  if (v === 'survived') {
    applyMutant(m, dir);
    let fr;
    try { fr = await runTests(fullSuiteFiles(), FULL_TIMEOUT, dir); } finally { restoreTarget(m.target, dir); }
    fullVerdict = verdict(fr);
    // ⚠ UN KILL VENU DE LA SUITE COMPLÈTE SE CONFIRME AVANT D'ÊTRE CRU. Il arrive au bout d'un run
    // de plusieurs minutes, sous charge, sur une suite entière — et il est présenté comme
    // « SURPRISE KILL : audit pessimism overturned », c'est-à-dire comme une RÉFUTATION d'une
    // équivalence documentée à la main. MESURÉ au round 18 : `DR-genargs-cap`, équivalent
    // documenté par INATTEIGNABILITÉ, a été scoré tué par cette voie sur un run, puis a survécu
    // aux TROIS mesures suivantes. Un test instable — ou un simple dépassement de délai, que
    // `verdict()` compte aussi comme un kill — peut donc « démentir » une analyse. On rejoue
    // donc UNE fois avant de le croire : le coût ne se paie que sur les surprises, qui sont rares.
    // ⚠ ET LE REJEU NE SUFFIT PAS : il n'attrape que le NON REPRODUCTIBLE. En mode scopé — celui
    // de `npm run mutate`, donc de `predeploy` — la baseline ne couvre que l'union des tests
    // scopés, alors que CE verdict-ci se mesure contre `fullSuiteFiles()`, une surface bien plus
    // large qui n'est JAMAIS baselinée. Un rouge SYSTÉMATIQUE dans cette surface (un test
    // réellement cassé, une divergence d'environnement) est alors lu comme « la mutation a été
    // détectée », confirmé par le rejeu, présenté en « SURPRISE KILL : audit pessimism
    // overturned » — la réfutation d'une analyse écrite à la main — et le harnais sort 0.
    // On baseline donc la suite complète À VIDE, une seule fois, et SEULEMENT si un chemin de
    // confirmation s'ouvre : sur un run sans survivant, ça ne coûte rien.
    if (fullVerdict === 'killed') {
      const bf = await baselineComplete(dir);
      if (bf.timedOut) {
        // ni « détecté », ni « suite rouge » : on n'a pas su mesurer. Verdict REFUSÉ.
        // ⚠ on pose `fullVerdict`, PAS `v` : poser `v` directement laissait `fullVerdict` à
        // `'killed'`, donc le rejeu tournait pour rien PUIS `v` était écrasé en `'scope-only'`.
        fullVerdict = 'erreur';
        console.error(`\n\x1b[41m⚠ BASELINE COMPLÈTE EN DÉPASSEMENT\x1b[0m (${FULL_TIMEOUT / 1000}s, SANS aucune mutation)`
          + ` — impossible de trancher le kill de ${m.id} : on ne sait pas si la suite est verte. Verdict REFUSÉ (erreur).`);
      } else if (!bf.ok) {
        fullVerdict = 'survived';
        console.error(`\n\x1b[41m⚠ SUITE COMPLÈTE ROUGE À VIDE\x1b[0m (${bf.fail} échec(s) SANS aucune mutation)`
          + ` — le kill de ${m.id} par cette voie est ININTERPRÉTABLE : on ne peut pas distinguer « la mutation`
          + ' a été détectée » de « la suite était déjà rouge ». ⇒ compté SURVIVANT. Répare la suite d\'abord.');
      }
    }
    if (fullVerdict === 'killed') {
      applyMutant(m, dir);
      let fr2;
      try { fr2 = await runTests(fullSuiteFiles(), FULL_TIMEOUT, dir); } finally { restoreTarget(m.target, dir); }
      const v2 = verdict(fr2);
      if (fr.timedOut && fr2.timedOut) {
        // DEUX dépassements ne sont pas une détection : c'est une mesure qu'on n'a pas su faire.
        // `verdict()` les compte comme des kills — ici on refuse de conclure, et on le dit.
        fullVerdict = 'erreur';
        console.error(`\n\x1b[41m⚠ DÉPASSEMENT DE DÉLAI RÉPÉTÉ\x1b[0m ${m.id} : la suite complète a dépassé ${FULL_TIMEOUT / 1000}s DEUX fois.`
          + ' Un dépassement n\'est pas une détection — verdict REFUSÉ (compté en erreur), à re-mesurer au calme.');
      } else if (v2 !== 'killed') {
        fullVerdict = 'survived';
        console.error(`\n\x1b[43m\x1b[30m⚠ KILL NON REPRODUCTIBLE\x1b[0m ${m.id} : la suite complète l'a tué une fois, pas la seconde`
          + `${fr.timedOut || fr2.timedOut ? ' (dépassement de délai en cause — pas la mutation)' : ' (test instable)'}`
          + ' ⇒ compté SURVIVANT, et le verdict de ce mutant est à re-mesurer au calme.');
      }
    }
    if (fullVerdict === 'erreur') v = 'error';           // rejoint la sortie normale (label ERROR)
    else if (fullVerdict === 'killed') v = 'scope-only';
    res = { ...res, fullMs: fr.ms, fullTests: fr.tests };
  }

  const dur = `${(res.ms / 1000).toFixed(1)}s`;
  const label = {
    killed: '\x1b[32mKILLED\x1b[0m    ',
    survived: m.expect === 'killed' ? '\x1b[41m\x1b[37mSURVIVED!!\x1b[0m' : '\x1b[33mSURVIVED\x1b[0m  ',
    'scope-only': '\x1b[36mSCOPE-GAP\x1b[0m ',
    error: '\x1b[35mERROR\x1b[0m     ',
  }[v] || v;
  // un dépassement du run SCOPÉ compte comme tué (un hang EST une détection) mais il est SIGNALÉ :
  // sous contention c'est le seul verdict qui peut venir de la machine et non de la mutation.
  // ⚠ sur la SUITE COMPLÈTE, deux dépassements de suite ne concluent plus à un kill : ils rendent
  // `error`, parce qu'une mesure qu'on n'a pas su faire n'est pas une détection.
  const meta = v === 'survived' ? `expect=${m.expect}${m.tag ? ` [${m.tag}]` : ''}`
    : `fail=${res.fail ?? '?'}${res.timedOut ? ' ⏱DÉPASSEMENT' : ''}${elague ? ' ⚡' : ''}`;
  say(`${tag} ${label} ${dur.padStart(6)}  ${meta}  ${m.note}`);
  return { m, verdict: v, res, fullVerdict };
}

async function worker(dir) {
  for (;;) {
    const i = next++;
    if (i >= selected.length) return;
    results[i] = await runOne(selected[i], dir, i);
  }
}
await Promise.all(dirs.map((d) => worker(d)));
dropWorkDirs();
saveCache();

// ── restore sanity ──
// ⚠ ne vaut QU'EN SÉQUENTIEL : en `--jobs>1`, ROOT n'est jamais muté, donc un écart avec
// l'instantané ne peut être qu'une édition légitime — rien à restaurer, et surtout rien à écraser.
// `restoreAll` classe lui-même chaque cible : mutation restée ⇒ restaurée et annoncée ; simple
// écart ⇒ REFUSÉ et annoncé. Aucune écriture n'est faite « au cas où ».
const restauration = JOBS === 1 ? restoreAll() : { restaurés: [], refusés: [] };

// ── classify ──
const by = (p) => results.filter(p);
const killed = by((r) => r.verdict === 'killed');
const scopeOnly = by((r) => r.verdict === 'scope-only');
const trueSurv = by((r) => r.verdict === 'survived');
const invalid = by((r) => r.verdict === 'invalid');
const errored = by((r) => r.verdict === 'error');
const unexpectedSurv = trueSurv.filter((r) => r.m.expect === 'killed');     // FINDINGS
const confirmedGaps = trueSurv.filter((r) => r.m.expect === 'survives');    // measured known gaps
const probes = trueSurv.filter((r) => r.m.expect === 'probe');              // classify by hand
const surpriseKills = by((r) => (r.verdict === 'killed' || r.verdict === 'scope-only') && r.m.expect === 'survives');

if (JSON_OUT) {
  console.log(JSON.stringify({
    total: selected.length, killed: killed.length + scopeOnly.length, survived: trueSurv.length,
    changedRef: CHANGED_REF, skippedUnchanged,
    unexpectedSurvivors: unexpectedSurv.map((r) => r.m.id), confirmedGaps: confirmedGaps.map((r) => ({ id: r.m.id, tag: r.m.tag })),
    probes: probes.map((r) => ({ id: r.m.id, tag: r.m.tag })), scopeOnly: scopeOnly.map((r) => r.m.id),
    surpriseKills: surpriseKills.map((r) => r.m.id), invalid: invalid.map((r) => ({ id: r.m.id, reason: r.reason })), errored: errored.map((r) => r.m.id),
    results: results.map((r) => ({ id: r.m.id, target: r.m.target, expect: r.m.expect, tag: r.m.tag, verdict: r.verdict })),
  }, null, 2));
} else {
  const detected = killed.length + scopeOnly.length;
  const adequacyDenom = detected + unexpectedSurv.length; // exclude documented gaps + probes from the score
  say(`\n\x1b[1m──────── SUMMARY ────────\x1b[0m`);
  say(`${selected.length} mutants  |  \x1b[32m${detected} killed\x1b[0m  |  \x1b[33m${trueSurv.length} survived\x1b[0m  |  ${invalid.length} invalid  |  ${errored.length} error`);
// ⚠ un mutant en ERREUR sort du dénominateur d'adéquation — donc un run qui n'a RIEN su mesurer
// affichait « adequacy 100.0% (0/0) ». Le code de sortie était juste (1), le titre non. On le dit.
if (errored.length) say(`\x1b[35m⚠ ${errored.length} mutant(s) en ERREUR — l'adéquation ci-dessous les EXCLUT : elle porte sur ce qui a pu être mesuré, pas sur le catalogue.\x1b[0m`);
  say(`adequacy on load-bearing sites (excl. documented gaps + probes): ${adequacyDenom ? ((detected / adequacyDenom) * 100).toFixed(1) : '100.0'}%  (${detected}/${adequacyDenom})`);
  if (skippedUnchanged) say(`(${skippedUnchanged} mutant(s) SKIPPED by --changed vs ${CHANGED_REF} — replay on touch of their target/suite; full net = npm run mutate)`);
  if (scopeOnly.length) { say(`\n\x1b[36mSCOPE GAPS\x1b[0m (killed only by the FULL suite — catalog scope too narrow, not a suite hole):`); for (const r of scopeOnly) say(`  · ${r.m.id} — ${r.m.target}`); }
  if (confirmedGaps.length) { say(`\n\x1b[33mCONFIRMED DOCUMENTED GAPS\x1b[0m (survive the full suite — the audit finding is now MEASURED):`); for (const r of confirmedGaps) say(`  · ${r.m.id}  [${r.m.tag}]  ${r.m.note}`); }
  if (probes.length) { say(`\n\x1b[33mPROBES that survived\x1b[0m (classify per HANDOFF §1.2):`); for (const r of probes) say(`  · ${r.m.id}  [${r.m.tag}]  ${r.m.note}`); }
  if (surpriseKills.length) { say(`\n\x1b[36mSURPRISE KILLS\x1b[0m (expected to survive but the suite CAUGHT it — audit pessimism overturned):`); for (const r of surpriseKills) say(`  · ${r.m.id}  [${r.m.tag}]`); }
  if (unexpectedSurv.length) { say(`\n\x1b[41m\x1b[37m⚠ UNEXPECTED SURVIVORS (FINDINGS — deep-dive per §1.2)\x1b[0m:`); for (const r of unexpectedSurv) say(`  ✗ ${r.m.id} — ${r.m.target}\n      ${r.m.note}`); }
  if (invalid.length) { say(`\n\x1b[35mINVALID MUTANTS\x1b[0m (catalog needs a fix):`); for (const r of invalid) say(`  · ${r.m.id} — ${r.reason}`); }
  say('');
}

// Les DEUX issues de la restauration sortent en échec, pour des raisons différentes et toutes deux
// bonnes : une MUTATION RESTÉE veut dire qu'un `finally` n'a pas tourné (l'arbre a été sauvé de
// justesse) ; une CIBLE MODIFIÉE pendant le run veut dire que des verdicts ont été mesurés contre
// des octets qui ont changé sous eux — le run est alors ininterprétable, même si rien n'a été
// écrasé. Dans les deux cas on refuse de rendre un vert.
const bad = unexpectedSurv.length + invalid.length + errored.length
  + restauration.restaurés.length + restauration.refusés.length;
process.exit(bad ? 1 : 0);
