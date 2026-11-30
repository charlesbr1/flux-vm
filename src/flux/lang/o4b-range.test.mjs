// src/flux/lang/o4b-range.test.mjs — O4b É0 (catalogue P1.1) : stepRange, LA preuve ±0.
//
// CE QUI A CHANGÉ (É0, refactor PUR — kernels = fonctions, état = mémoire, hoist/spill
// vides) : step(i, t..v) → stepRange(i0, i1, cbBase, colStride) avec boucle interne
// (j = 0..i1−i0, i = i0+j rebâti par add, colonnes lues à cb_k + (j<<3), bases cb_k =
// cbBase + k·colStride en locals) ; run(n) = garde + reset + stepRange(0, n, barBase,
// cap·8) ; advance/warmup = dépôt de la barre (params f64) dans un SCRATCH de 6 cellules
// en QUEUE d'état (48 o, DANS le snapshot, barBase === stateBytes préservé) puis
// stepRange(bc, bc+1, scratchBase, 8) + re-zéro d'ÉPILOGUE ; SNAP_LAYOUT_VER v1 → v2.
//
// PREUVE BYTE (écrite AVANT le code, méthode du programme) :
//  (a) batch — mêmes 6 loads par barre (adresses = mêmes constantes de layout, décalées
//      uniformément de +48 AVEC les colonnes elles-mêmes), même corps par-barre modulo
//      renumérotation de locals (pur renommage de registres, aucun op f64 ajouté/retiré/
//      réordonné), mêmes stores état/sinks ⇒ trajectoire mémoire et colonnes bit-identiques.
//  (b) live — le transport param → f64.store(scratch) → f64.load est BIT-PRÉSERVANT
//      (la spec wasm ne canonicalise pas les NaN au store/load) ⇒ le corps voit les mêmes
//      64 bits qu'en pré-É0 (params directs).
//  (c) scratch INERTE — écrit-avant-lu par advance/warmup (jamais lu par run), re-zéroé en
//      épilogue ⇒ TOUT export return laisse scratch = 0 : l'état est memcmp-identique
//      entre chemin batch et chemin live (les verrous L4/L5 mordent dessus), et un blob
//      restauré au scratch forgé est sans effet.
//
// MUTANTS É0 (obligatoires, handoff §2.5) — chacun APPLIQUÉ à la main, kill VÉRIFIÉ sur ce
// fichier (+ gate I7 embarquée dans chaque compile), puis RESTAURÉ :
//  M-A scratch non-écrit (store v sauté dans advance)   → parité état/sinks ROUGE (+ I7 live).
//  M-B re-zéro d'épilogue sauté                          → queue-zéro + parité état ROUGES (+ L4/L5).
//  M-C colStride faux en batch (8 au lieu de cap·8)      → gate I7 batch ROUGE (compile refuse).
//  M-D i absolu cassé (i = j, i0 ignoré)                 → gate I7 live ROUGE (compile refuse).
//  M-E préambule-avant-reset (stepRange AVANT reset dans run) → gate I7 batch ROUGE.
//
// MUTANTS É1 (writeIdx hissé WL + used-columns) — mêmes règles :
//  M-F spill WL en i64 @4 (clobber [4,12))          → gate I7 live REFUSE (divergence
//      SÉMANTIQUE barre 28 — carry ema corrompu par la moitié haute, pas un crash ;
//      un premier M-F à l'API binaryen invalide [TypeError émetteur] a été REJETÉ
//      comme non-probant et remplacé).
//  M-G spill WL i32 à +8 (offset 12)                → parité état ROUGE.
//  M-H spill WL SAUTÉ                                → parité ROUGE (header divergent).
//  M-I hoist WL SAUTÉ (WL part de 0)                 → M5/fenêtrage ROUGE ×14 (sentinelle
//      warmup violée : écritures de colonnes pendant warmup).
//  M-J hl2 sous-couvert (L jamais chargée)           → gate I7 ROUGE (wasm.test hl2).
//
// MUTANTS É2 (cellules d'état hissées — ema/smma/macd/mcginley/streak/cum/iirhalf/
// emadaptive/fisherv/kdjs/kvf/supertrend/psar/cross) :
//  M-K spill f64 d'une cellule i32 (convert_s — confusion de type : run=3 → 3.0 bits) → parité ROUGE.
//  M-L spill f64 à +8 (clobber de la cellule voisine) → parité ROUGE.
//  M-M hoist remplacé par zéro (ema carry part 0.0 au lieu de CANON-NaN ⇒ graine sautée) → gate REFUSE.
//  M-N spill des cellules hissées SAUTÉ               → parité/L4/L5 ROUGES.
//  M-O site supertrend relisant la CELLULE mémoire lastDir au lieu de la local hissée
//      (la classe « consommateur externe d'une cellule hissée ») → wasm.test supertrend ROUGE.
//  ÉQUIVALENT PROUVÉ — PÉRIMÈTRE É2 SEUL (revue A inter-step, finding LOW fixé) : spill
//  i64 extend_u d'une cellule i32 hissée É2 (run/seeded/init/flags, toutes ∈ {0..p} ≥ 0
//  ⇒ extension haute = 0 = pattern reset ; pas de débordement de cellule). ⚠ Depuis É3a
//  la prémisse « toutes ≥ 0 » est FAUSSE : les cellules anch (slide/stdev/boll) valent
//  M1 = −1 au reset/ré-ancrage ⇒ extend_s(−1) = 0xFFFF…FFFF (motif NaN, canonicalisé
//  par snapshot) ≠ M1 (0x00000000FFFFFFFF, non canonicalisé). extend_u RESTE équivalent
//  (haute = 0 ∀ valeur) ; extend_s est DIVERGENT sur anch :
//  M-P spill i64 extend_s des cellules i32 dynamiques É3a → TUÉ par la matrice
//      état-parité (sma k=0, cellule 15) — la gate I7 ne le voit PAS (sorties intactes,
//      anch se recharge en i32.load : divergence snapshot-only). C'est exactement la
//      classe que cette matrice existe pour attraper (mutant exécuté par la revue A,
//      restauré). Les formes DIVERGENTES de la classe : confusion de type f64 (M-K,
//      tuée) et extend_s sur cellule négative (M-P, tuée).
//
// MUTANTS É3 (groupes dynamiques + déques — slide/stdev/boll É3a, rsi/winw É3b
// [So = base + pPI·8, wSum ro], hilo/aroon É3c) :
//  M-Q adresse dynamique +8 au préambule            → parité/gate ROUGES (2 fails).
//  M-R (équivalent PAR CONSTRUCTION, non exécuté) : spiller une cellule `ro` (wSum) —
//      jamais modifiée en local, le spill ré-écrirait la même valeur ; le flag ro est
//      une OPTIMISATION (économie d'un store), pas une condition de correction.
//  M-S persist de tête de déque sauté (hilo)        → gate I7 ROUGE (2 fails).
//  M-T (candidat ÉCARTÉ, non exécuté) : branche naUntil supprimée — kill trivial par
//      construction : le corpus hostile de la gate I7 est troué (dentelle/±Inf), une
//      fenêtre trouée émettrait l'extremum périmé dès la première dent → oracle rouge.
//  M-U wSum lu au mauvais offset (winw/alma)        → gate I7 ROUGE (2 fails).
//  (Lettrage CHRONOLOGIQUE de campagne — chaque lettre est définie ci-dessus, exécutée
//  ou justifiée ; complété au finding LOW #3 de la revue B2.)
//  MUTANTS É4 (params preamble — mémo (cellule,dérivation) + nœuds bar-invariants) :
//  M-V collision de clé mémo (alpha stocké sous la clé de oneM) → L6/runtime ROUGES
//      (2 fails locks) — la 1re dérivation gagne, ema runtime diverge.
//  M-W classification trop large ('src' marqué invariant → close lu au préambule,
//      P_C = 0.0 sur toute la plage) → runtime ROUGE (3 fails locks). ⚠ LEÇON DE
//      VÉHICULE : le 1er essai sur CE fichier (mode CONST) était INERTE — le garde
//      `res.mode === 'runtime'` désarme la classification en const ; un mutant scopé
//      runtime exige un véhicule de kill RUNTIME (locks/L6/sweeps), pas l'oracle const.
//  M-X dérivations spliceés APRÈS les groupes dynamiques (les addrE liraient des
//      locals de params encore à 0 → scalaires au slot 0 du ring) → runtime ROUGE
//      (3 fails locks).
//  M-STATE (revue A2, exécuté par le reviewer) : éviction hilo gt→ge (tie-break
//      dernière→première occurrence) → TUÉ par la fixture zerosign de l'oracle (±0
//      co-occurrents : le tie-break choisit QUEL zéro remonte — bits +0/−0 divergents,
//      3 échecs). Le gt strict est PORTEUR DE BITS sur ±0, ≡ interp.
//
// La continuité mixte run(k)+advance×j ≡ run(k+j) et la coupe run(k)+advance(reste) ≡
// run(n) restent couvertes par L4/L5 (locks.test.mjs) — CE fichier ajoute la matrice
// état-parité (les DEUX chemins purs au même k) et l'inertie du scratch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { compileDagWasm, buildGateCorpus } from './wasm.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  return res.dag;
}
function compile(src, opts) {
  const c = compileDagWasm(dagOf(src), opts);
  assert.ok(c.ok, c.ok ? '' : `${src.split('\n')[0]} → ${c.error}`);
  return c.mod;
}
const u64of = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
const barAt = (d, i) => ({ time: d.time[i], open: d.open[i], high: d.high[i], low: d.low[i], close: d.close[i], volume: d.volume[i] });
const headOf = (d, k) => ({ time: d.time.subarray(0, k), open: d.open.subarray(0, k), high: d.high.subarray(0, k), low: d.low.subarray(0, k), close: d.close.subarray(0, k), volume: d.volume.subarray(0, k) });

// le corpus de la GATE (trous de tête, graine interrompue, plat, dentelle, ±Inf) — les
// points singuliers k tombent dans les régimes hostiles (même socle que L4/L5)
const GATE_DATA = buildGateCorpus(40);

// familles d'état : carry (ema/macd) + ring (sma/stdev/boll) + déque (hilo/aroon) + table
// au reset (alma) + cum/delay/cross — le mégamix duplique la couverture L4/L5 exprès
const STATE_PROGRAMS = [
  { src: 'plot ema(close, 12)', p: 12 },
  { src: 'plot sma(close, 10)\nplot stdev(close, 7)', p: 10 },
  { src: 'plot bollinger(close, 20, 2)', p: 20 },
  { src: 'plot highest(close, 7)\nplot lowest(low, 7)', p: 7 },
  { src: 'plot alma(close, 9)', p: 9 },
  { src: 'plot ema(close, 12)\nplot bollinger(close, 20, 2)\nplot aroon(9)\nplot cum(volume)\nplot close[5]\nplot close cross_up open ? 1 : 0', p: 20 },
];

// ── matrice ÉTAT-PARITÉ (handoff §2.5) : run(k) ≡ reset + advance×k, snapshot memcmp ────
// L5 compare run(k)+advance(reste) à run(n) ; ICI on compare les DEUX CHEMINS PURS au même
// k — l'asymétrie exactement à la frontière (scratch non re-zéroé, header divergent, i
// absolu décalé d'un chemin) mord AVANT de se diluer dans une continuation.
test('É0 état-parité — run(k) ≡ reset + advance×k (snapshot memcmp + sinks), k singuliers × hostile', () => {
  const data = GATE_DATA;
  const N = data.close.length;
  for (const { src, p } of STATE_PROGRAMS) {
    const label = src.split('\n')[0];
    const mod = compile(src, { capacity: N });
    const KS = [...new Set([0, 1, p - 1, p, 2 * p + 1, N])];
    for (const k of KS) {
      const rb = mod.run(headOf(data, k));
      assert.ok(rb.ok, `${label} : run(${k})`);
      const snapRun = mod.snapshot();
      const colsRun = mod.sinkColumns().map((s) => s.columns.map((c) => c.slice()));
      mod.reset();
      for (let i = 0; i < k; i++) assert.ok(mod.advance(barAt(data, i)), `${label} : advance ${i}`);
      const snapAdv = mod.snapshot();
      assert.equal(snapAdv.length, snapRun.length, `${label} k=${k} : largeur de blob`);
      const a = u64of(snapAdv), r = u64of(snapRun);
      for (let w = 0; w < a.length; w++) assert.equal(a[w], r[w], `${label} k=${k} : état cellule ${w}`);
      const colsAdv = mod.sinkColumns();
      for (let s = 0; s < colsRun.length; s++) {
        for (let c = 0; c < colsRun[s].length; c++) {
          const ga = u64of(colsAdv[s].columns[c]), ra = u64of(colsRun[s][c]);
          for (let i = 0; i < k; i++) assert.equal(ga[i], ra[i], `${label} k=${k} : sink ${s} col ${c} barre ${i}`);
        }
      }
    }
  }
});

// ── inertie du SCRATCH (les 6 dernières cellules d'état) ────────────────────────────────
// (1) tout export return laisse la queue à ZÉRO (run, advance, warmup, beginWindow) ;
// (2) un blob restauré à la queue FORGÉE produit la MÊME continuation (écrit-avant-lu) et
//     le premier advance re-zéroe la queue.
test('É0 scratch inerte — queue d\'état = 0 à chaque export return ; queue forgée SANS effet', () => {
  const data = GATE_DATA;
  const N = data.close.length;
  for (const { src, p } of STATE_PROGRAMS) {
    const label = src.split('\n')[0];
    const mod = compile(src, { capacity: N });
    const tailZero = (what) => {
      const u = u64of(mod.snapshot());
      for (let w = u.length - 6; w < u.length; w++) assert.equal(u[w], 0n, `${label} : scratch ≠ 0 après ${what} (cellule ${w})`);
    };
    assert.ok(mod.run(headOf(data, 2 * p + 1)).ok, `${label} : run`);
    tailZero('run');
    mod.advance(barAt(data, 2 * p + 1));
    tailZero('advance');
    mod.reset();
    tailZero('reset');
    for (let i = 0; i < p; i++) mod.warmup(barAt(data, i));
    tailZero('warmup×p');
    mod.beginWindow();
    mod.advance(barAt(data, p));
    tailZero('beginWindow+advance');

    // queue FORGÉE : deux instances jumelles, blob de l'une poussé à l'autre — une copie
    // avec la queue intacte, une avec la queue saccagée ⇒ continuations IDENTIQUES
    const k = 2 * p + 1;
    assert.ok(mod.run(headOf(data, k)).ok);
    const snap = mod.snapshot();
    const forged = snap.slice();
    const fu = u64of(forged);
    for (let w = fu.length - 6; w < fu.length; w++) fu[w] = 0x4045_0000_dead_beefn; // f64 fini quelconque
    const twin = compile(src, { capacity: N });
    mod.restore(snap);
    twin.restore(forged);
    for (let i = k; i < k + p + 2; i++) {
      assert.ok(mod.advance(barAt(data, i)) && twin.advance(barAt(data, i)), `${label} : advance ${i}`);
    }
    const sa = mod.snapshot(), sb = twin.snapshot();
    const ua = u64of(sa), ub = u64of(sb);
    for (let w = 0; w < ua.length; w++) assert.equal(ub[w], ua[w], `${label} : queue forgée a divergé (cellule ${w})`);
    // colonnes : SEULE la continuation [k, k+p+2) est contractuelle après restore (les
    // colonnes ne font pas partie du blob — le préfixe du twin garde les restes du corpus
    // de GATE, hors contrat : même fenêtre que le verrou L4)
    const ca = mod.sinkColumns(), cb = twin.sinkColumns();
    for (let s = 0; s < ca.length; s++) {
      for (let c = 0; c < ca[s].columns.length; c++) {
        const xa = u64of(ca[s].columns[c]), xb = u64of(cb[s].columns[c]);
        for (let i = k; i < k + p + 2; i++) assert.equal(xb[i], xa[i], `${label} : sink ${s} col ${c} barre ${i}`);
      }
    }
  }
});

// ── largeur : le scratch est DANS le snapshot, la relation layout est exacte ─────────────
test('É0 largeur — stateWidth porte les 6 cellules scratch ; barBase === stateBytes (anti-forge)', () => {
  const mod = compile('plot ema(close, 5)', { capacity: 64 });
  assert.equal(mod.meta.barBase, mod.meta.stateBytes, 'couplage anti-forge préservé');
  assert.equal(mod.stateWidth * 8, mod.meta.stateBytes, 'largeur ↔ octets');
  assert.equal(mod.snapshot().length, 2 + mod.stateWidth, 'blob = [magic, identité] + état (scratch compris)');
});
