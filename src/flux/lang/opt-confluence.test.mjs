// src/flux/lang/opt-confluence.test.mjs — M4 ÉVIDENCE (design §6) : le go/no-go e-graph.
//
// THÉORIE : la table T1 est ORTHOGONALE — les LHS des règles sont structurellement
// DISJOINTS (mul-one ↔ bin·, div-one ↔ bin÷, neg-neg ↔ neg, sma-to-sum ↔ kernel sma)
// et left-linear ⇒ système de réécriture confluent (Rosen 1973) ⇒ le point fixe du
// pipeline direct atteint LA forme normale UNIQUE ⇒ une saturation d'égalités
// (e-graph) ne peut découvrir AUCUNE forme meilleure sur cette table. Le NO-GO M4
// n'est pas une opinion : c'est un théorème conditionné par l'orthogonalité — et CE
// FICHIER teste la condition. Si une règle future MATCHE un nœud qu'une autre matche
// déjà (recouvrement), le test 1 ÉCHOUE et le no-go M4 est automatiquement INVALIDÉ :
// rouvrir §6 M4 (e-graph + extraction au coût M3a + tie-break lexical épinglé §7.4).
//
// EMPIRIE : le test 2 applique les règles dans des ORDRES adversariaux seedés
// (stratégies singleton séquentielles) et vérifie que toute stratégie converge vers
// une forme normale d'ÉGAL coût/taille que le pipeline — une stratégie qui trouverait
// PLUS PETIT prouverait une opportunité ratée (signal GO).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, KERNEL_IDS } from './dag.ts';
import { optimizeDag, T1_RULES } from './opt.ts';
import { costOfDag } from './cost.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'syntaxe : ' + src.split('\n')[0]);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.notEqual(res.dag, null);
  return res.dag;
}
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// corpus riche en motifs T1 (chaque règle + combinaisons + cas neutres)
const CORPUS = [
  'plot ema(close, 9) * 1',
  'plot (close + open) / 1',
  'plot -(-(close))',
  'plot -(-(-(-(close))))',
  'plot sma(close, 5)',
  'plot sma(close, 1)', // cascade : sma→sum÷1 → div-one → sum (profondeur 2)
  'plot sma(close, 5) * 1 / 1',
  'plot sma(close + 0.5, 8) + sma(close + 0.5, 8) * 1', // CSE × règles
  'plot -(-(sma(close, 3))) / 1 * 1',
  'i = input(9, 2..30)\nplot sma(close, i) * 1',
  'plot wma(close, 7) + highest(high, 4) * 1',
  'plot macd(close).hist / 1',
  'plot bollinger(close, 12).upper * 1 - (-(-(lowest(low, 6))))',
  'plot cum(volume) * 1 / 1',
  'plot close[3] * 1 + stdev(close, 5) / 1',
  'plot rsi(close, 14)',
  'plot close + open * 2 - low / 3',
  's0 = close > open\nplot s0 ? close * 1 : open / 1',
  'plot ema(close, 5) + ema(close, 8) + ema(close, 13) + wma(close, 4) * 1 + sum(volume, 6) / 1 - (-(-(change(close, 3))))',
  'a = sma(hl2, 4) * 1\nb = a / 1 + ema(close, 9)\nplot -(-(b)) + math.min(a, b)',
];

test('M4 évidence 1 — ORTHOGONALITÉ de la table : au plus UNE règle matche chaque nœud (la CONDITION du no-go)', () => {
  // exercer chaque nœud de chaque dag du corpus contre TOUTES les règles via une
  // vue minimale — un recouvrement (≥ 2 matches) invalide le théorème de confluence
  let probed = 0;
  for (const src of CORPUS) {
    const dag = dagOf(src);
    for (const node of dag.nodes) {
      const view = {
        node,
        deps: node.deps,
        paramDeps: node.paramDeps,
        nodeAt: (id) => dag.nodes[id],
      };
      let fresh = dag.nodes.length + 1000; // sentinelles FRAÎCHES (finding pass-1 F3 :
      // node()=>0 permettait à une règle forgée de relire nodeAt(0) et de se dédire)
      const builderProbe = {
        // un builder INERTE : les règles qui matchent structurellement appellent le
        // builder pour CONSTRUIRE — on compte le MATCH (retour non-null) sans muter
        nodeAt: (id) => dag.nodes[id],
        add: () => fresh++,
        addNode: () => fresh++,
        node: () => fresh++,
        keep: () => fresh++,
      };
      let matches = 0;
      const names = [];
      for (const rule of T1_RULES) {
        let hit = null;
        try {
          hit = rule.rewrite(view, builderProbe);
        } catch {
          // un builder inerte peut faire échouer la CONSTRUCTION d'un match réel —
          // un throw signifie que la règle a MATCHÉ et tenté de construire
          hit = {};
        }
        if (hit !== null && hit !== undefined) { matches++; names.push(rule.name); }
      }
      assert.ok(matches <= 1, `RECOUVREMENT sur ${JSON.stringify(node.o)} : [${names.join(', ')}] — l'orthogonalité est cassée, le NO-GO M4 est INVALIDÉ : rouvrir design §6 M4`);
      probed++;
    }
  }
  assert.ok(probed > 120, `corpus trop maigre (${probed} nœuds sondés)`);
});

test('M4 évidence 2 — CONFLUENCE empirique : toute stratégie d\'ordre adversariale converge au MÊME coût/taille que le pipeline', () => {
  const rnd = mulberry(0x9040);
  let compared = 0;
  for (const src of CORPUS) {
    const dag = dagOf(src);
    const pipeline = optimizeDag(dag);
    const ref = pipeline.changed ? pipeline.dag : dag;
    const refCost = costOfDag(ref);
    const refNodes = ref.nodes.length;
    // 5 stratégies : appliquer les règles UNE PAR UNE dans un ordre seedé, en boucle,
    // jusqu'au point fixe global — si une stratégie atteint MOINS de nœuds/coût que le
    // pipeline, le pipeline RATE une opportunité (signal GO e-graph)
    for (let s = 0; s < 5; s++) {
      let cur = dag;
      let changedAny = true;
      let guard = 0;
      while (changedAny && guard++ < 40) {
        changedAny = false;
        const order = [...T1_RULES].sort(() => rnd() - 0.5);
        for (const rule of order) {
          const r = optimizeDag(cur, { rules: [rule] });
          assert.equal(r.stats.failed, undefined, `${src.split('\n')[0]} : ${rule.name}`);
          if (r.changed) { cur = r.dag; changedAny = true; }
        }
      }
      assert.ok(guard < 40, 'stratégie non terminante ?!');
      const c = costOfDag(cur);
      // ÉGALITÉ STRICTE (finding pass-1 F2) : la confluence + l'ordering M3b-2
      // (permutation pure, compte préservé) garantissent EXACTEMENT la même forme —
      // une divergence dans UN SENS OU L'AUTRE est un bug de confluence (< = le
      // pipeline rate une opportunité, signal GO ; > = la stratégie n'a pas convergé).
      // NOTE (F1) : on ne compare JAMAIS au coût de l'ORIGINAL — sma-to-sum est une
      // CANONICALISATION byte-neutre qui PEUT augmenter le coût statique M3a (l'émetteur
      // lower sma et sum÷p identiquement : le delta per-node n'est pas du coût émis).
      assert.equal(cur.nodes.length, refNodes, `${src.split('\n')[0]} stratégie ${s} : ${cur.nodes.length} nœuds ≠ pipeline ${refNodes} — CONFLUENCE CASSÉE`);
      assert.ok(Math.abs(c - refCost) < 1e-9, `${src.split('\n')[0]} stratégie ${s} : coût ${c} ≠ pipeline ${refCost} — CONFLUENCE CASSÉE`);
      compared++;
    }
  }
  assert.equal(compared, CORPUS.length * 5);
});

test('M4 évidence 3 — la PROFONDEUR de cascade réelle tient largement sous maxPasses (le point fixe ne tronque jamais)', () => {
  // la pire cascade du langage actuel : sma(x,1) → sum÷1 → sum (2 étages) ; ce test
  // borne empiriquement la profondeur observée — si une règle future crée des chaînes
  // proches de maxPasses (8), le point fixe risque la troncature silencieuse
  for (const src of CORPUS) {
    const dag = dagOf(src);
    const r = optimizeDag(dag, { maxPasses: 3 }); // 3 ≪ 8 : la marge est réelle
    const full = optimizeDag(dag);
    const a = r.changed ? r.dag : dag;
    const b = full.changed ? full.dag : dag;
    assert.equal(a.nodes.length, b.nodes.length, `${src.split('\n')[0]} : maxPasses 3 ≠ défaut — cascade plus profonde que prévu`);
  }
});
