// src/flux/lang/dag.test.mjs — P2 étape 1 : le DAG IR (lowering, CSE/DCE, const-fold,
// inlining par site, budget réel, plan mémoire A13 minimal-réel, totalité).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag, stateCellsOf, KERNEL_IDS } from './dag.ts';
import { encodeScenePlan } from './draw.ts';
// testkit partagé (NON modifié) : `dagOf` y est aliasé (lawDagOf) — le fichier a déjà son propre
// `dagOf` local (retourne {res,inf,prog}, pas le Dag nu) ; SCALE_EQUI/SCALE_INV servent de MATRICE
// de programmes-kernels déjà validés (consommés ailleurs avec de vraies données, metamorphic.test.mjs)
// pour les lois de bien-formation structurelle ci-dessous — zéro valeur numérique testée ici.
import { dagOf as lawDagOf, SCALE_EQUI, SCALE_INV } from '../../../tests/flux-lawkit.mjs';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'parse propre attendu');
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { res: lowerToDag(prog, inf), inf, prog };
}
const ops = (res) => res.dag.nodes.map((n) => n.o.op);

test('dag — pipeline RSI : src → input → kernel → sink, kinds de sink annotés', () => {
  const { res } = dagOf('plot rsi(close, input(14))');
  assert.equal(res.dag !== null, true, JSON.stringify(res));
  assert.deepEqual(ops(res), ['src', 'input', 'kernel']);
  const k = res.dag.nodes[2];
  assert.equal(k.o.id, 'rsi');
  assert.deepEqual(k.deps, [0], 'série = close');
  assert.deepEqual(k.paramDeps, [1], 'longueur = le nœud input');
  assert.equal(k.naClass, 'warmup');
  assert.equal(res.dag.sinks.length, 1);
  assert.equal(res.dag.sinks[0].s, 'plot');
  assert.equal(res.dag.sinks[0].kinds[0].k, 'osc', 'kind du sink via annotations');
});

test('dag — CSE global : deux ema(close,20) = UN nœud kernel', () => {
  const { res } = dagOf('a = ema(close, 20)\nb = ema(close, 20)\nplot a - b');
  const kernels = res.dag.nodes.filter((n) => n.o.op === 'kernel');
  assert.equal(kernels.length, 1, JSON.stringify(ops(res)));
  const bin = res.dag.nodes.find((n) => n.o.op === 'bin');
  assert.deepEqual(bin.deps, [kernels[0].id, kernels[0].id], 'a−b lit deux fois le même nœud');
});

test('dag — DCE : un bind non consommé disparaît du graphe', () => {
  const { res } = dagOf('dead = sma(close, 50)\nplot ema(close, 20)');
  assert.equal(res.dag.nodes.filter((n) => n.o.op === 'kernel').length, 1);
  assert.equal(res.dag.nodes.some((n) => n.o.op === 'kernel' && n.o.id === 'sma'), false, 'sma mort éliminé');
});

test('dag — const-fold bit-sûr : close * (2 + 3) plie vers const 5', () => {
  const { res } = dagOf('plot close * (2 + 3)');
  const consts = res.dag.nodes.filter((n) => n.o.op === 'const').map((n) => n.o.v);
  assert.deepEqual(consts, [5], 'un seul const, déjà plié');
  assert.equal(res.dag.nodes.some((n) => n.o.op === 'bin' && n.o.o === '+'), false);
});

test('dag — inlining par SITE : f(12)/f(26) = deux kernels, close[k] correct par site', () => {
  const { res } = dagOf('def f(n) = ema(close, n)\nplot f(12) - f(26)');
  const kernels = res.dag.nodes.filter((n) => n.o.op === 'kernel');
  assert.equal(kernels.length, 2);
  const lens = kernels.map((k) => res.dag.nodes[k.paramDeps[0]].o.v).sort((a, b) => a - b);
  assert.deepEqual(lens, [12, 26]);

  const { res: res2 } = dagOf('def d(k) = close[k]\nplot d(1) - d(2)');
  const delays = res2.dag.nodes.filter((n) => n.o.op === 'delay').map((n) => n.o.n).sort();
  assert.deepEqual(delays, [1, 2], 'délai résolu au site d’appel via const-fold');
});

test('dag — records de kernel : projection ET destructure → nœuds proj', () => {
  const { res } = dagOf('m = macd(close)\nplot m.hist');
  assert.deepEqual(ops(res), ['src', 'kernel', 'proj']);
  assert.equal(res.dag.nodes[2].o.field, 'hist');

  const { res: res2 } = dagOf('{macd, signal} = macd(close)\nplot macd - signal');
  const projs = res2.dag.nodes.filter((n) => n.o.op === 'proj').map((n) => n.o.field).sort();
  assert.deepEqual(projs, ['macd', 'signal']);
});

test('dag — budget RÉEL post-inlining : le graphe > maxNodes rejette net [ErrTotal]', () => {
  const big = 'plot ' + Array.from({ length: 1100 }, (_, i) => `close + ${i}`).join(' + ');
  const { res } = dagOf(big);
  assert.equal(res.dag, null);
  assert.deepEqual(res.diagnostics.map((d) => d.code), ['ErrTotal']);
});

test('dag — hors-tranche = unsupported PROPRE (pas un diagnostic de langage)', () => {
  // R9-Z4 : le match variant à bras `na` est désormais EN TRANCHE (abaissé, couverture na) —
  // la preuve « hors-tranche PROPRE » passe par une construction encore différée : la clock
  // de PRIX (plan REPRÉSENTATION), unsup structurel sans faute de langage.
  const { res } = dagOf('plot close@renko(2)');
  assert.equal(res.dag, null);
  assert.equal(res.diagnostics.length, 0, 'zéro faute de langage');
  assert.ok(res.unsupported.length > 0, 'clock de prix : unsup propre');
  // et l'ANCIEN témoin (match variant + bras na, maybeNa) est LOWERÉ + total (R9-Z4)
  const { res: r2 } = dagOf('variant P { on | off }\nx = if close > open then P.on else na\nq = match x { on -> 1; off -> 2; na -> 0 }\nplot q');
  assert.notEqual(r2.dag, null, 'match variant + bras na : EN tranche (R9-Z4)');
  assert.deepEqual(r2.unsupported, []);
});

test('dag — plan présentation compté + tranche scène ABAISSÉE (T2.b), jamais un nœud compute', () => {
  const { res } = dagOf('plot ema(close, 20)\non click -> set self.x = 1\ndot { at: (bar.i, close), r: 4 }');
  assert.notEqual(res.dag, null);
  assert.equal(res.presentationStmts, 2, 'le compteur INCHANGÉ : les canvas routés restent comptés');
  assert.notEqual(res.scenePlan, null, 'T2.b : la tranche scène est abaissée au ScenePlan');
  assert.deepEqual(ops(res), ['src', 'const', 'kernel'], 'toujours AUCUN nœud compute pour le canvas — le feed close PARTAGE le src du kernel');
});

test('dag — plan mémoire A13 : slots par vivacité réutilisés, état par nœud chiffré', () => {
  const { res } = dagOf('a = close + open\nb = a * 2\nc = b - close\nplot c');
  const { memPlan, nodes } = res.dag;
  assert.ok(memPlan.valueSlots <= nodes.length, 'pic ≤ N');
  assert.ok(memPlan.valueSlots < nodes.length, 'au moins un slot réutilisé sur la chaîne');
  assert.equal(memPlan.slotOf.length, nodes.length);

  const { res: res2 } = dagOf('plot close[3] + ema(close, 20) cross_up sma(close, 50) ? 1 : 0');
  const st = new Map(res2.dag.memPlan.statePerNode.map((x) => [res2.dag.nodes[x.id].o.op + (res2.dag.nodes[x.id].o.n ?? ''), x.cells]));
  assert.equal(st.get('delay3'), 4, 'ring n+1');
  assert.equal(st.get('cross'), 2, 'paire précédente');
  assert.equal(typeof res2.dag.memPlan.stateCells, 'number');

  const { res: res3 } = dagOf('plot sma(close, input(20, 5..200))');
  const kst = res3.dag.memPlan.statePerNode.find((x) => res3.dag.nodes[x.id].o.op === 'kernel');
  assert.equal(kst.cells, 203, 'input borné : état dimensionné au hi de la plage (A13, sma = n+3)');

  const { res: res4 } = dagOf('plot sma(close, input(20))');
  const kst4 = res4.dag.memPlan.statePerNode.find((x) => res4.dag.nodes[x.id].o.op === 'kernel');
  assert.equal(kst4.cells, 'dyn', 'input non-borné : résolu à l’instanciation');
});

test('dag — nz absorbe, select plie sur cond const, na-classes posées', () => {
  const { res } = dagOf('plot nz(close[1], close)');
  const nz = res.dag.nodes.find((n) => n.o.op === 'nz');
  assert.equal(nz.naClass, 'absorb');

  const { res: res2 } = dagOf('plot if true then close else open');
  assert.deepEqual(ops(res2), ['src'], 'branche pliée : seul close survit (DCE de open)');

  const { res: res3 } = dagOf('plot math.abs(close - open)');
  const m = res3.dag.nodes.find((n) => n.o.op === 'math');
  assert.equal(m.o.fn, 'abs');
  assert.equal(m.naClass, 'propagate');
});

test('dag — UFCS : close.ema(20).rsi(14) = chaîne de kernels', () => {
  const { res } = dagOf('plot close.ema(20).rsi(14)');
  const ids = res.dag.nodes.filter((n) => n.o.op === 'kernel').map((n) => n.o.id);
  assert.deepEqual(ids, ['ema', 'rsi']);
  const rsiNode = res.dag.nodes.find((n) => n.o.op === 'kernel' && n.o.id === 'rsi');
  assert.equal(res.dag.nodes[rsiNode.deps[0]].o.id, 'ema', 'le récepteur UFCS est la série');
});

test('dag — déterminisme : double lowering byte-identique', () => {
  const src = 'def z(x,n) = (x - sma(x,n)) / stdev(x,n)\nplot z(close, 20)\nmark z(close, 20) > 2 "spike"';
  const a = JSON.stringify(dagOf(src).res);
  const b = JSON.stringify(dagOf(src).res);
  assert.equal(a, b);
});

test('dag — totalité : le lowering ne throw sur AUCUN programme accepté (corpus + hostiles)', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const dir = fileURLToPath(new URL('./corpus/', import.meta.url));
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.flux'))) {
    const src = readFileSync(dir + f, 'utf8');
    const { tree } = parseFlux(src);
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    let res;
    assert.doesNotThrow(() => { res = lowerToDag(prog, inf); }, f);
    if (res.dag) {
      // structure saine (leçon d'oracle : doesNotThrow seul ne mord pas)
      const N = res.dag.nodes.length;
      for (const n of res.dag.nodes) {
        for (const d of [...n.deps, ...n.paramDeps]) assert.ok(d >= 0 && d < n.id, `${f}: dep topo`);
      }
      assert.equal(res.dag.memPlan.slotOf.length, N);
      for (const sl of res.dag.memPlan.slotOf) assert.ok(sl >= 0 && sl < res.dag.memPlan.valueSlots);
      for (const k of res.dag.sinks) for (const d of k.deps) assert.ok(d >= 0 && d < N);
    }
  }
});

test('revue étape-1 pass-4 — délai BORNÉ (le seul tampon qui échappait à N_max) + destructure déférée', () => {
  // F1 : e[n>N_max] = ErrTotal aux DEUX niveaux (infer racine + dag miroir)
  let { res, inf } = dagOf('plot close[10001]');
  assert.ok(inf.diagnostics.some((d) => d.code === 'ErrTotal'), 'infer borne (§3.2.7)');
  ({ res, inf } = dagOf('plot close[10000]'));
  assert.deepEqual(inf.diagnostics, [], 'N_max exact accepté');
  assert.notEqual(res.dag, null);
  assert.equal(res.dag.memPlan.stateCells, 10001, 'ring n+1');

  // F2 : RecordLit + destructure — désormais SUPPORTÉ (mécanisme record-composition, §catalogue F) : le bundle se
  // destructure (proj résolu au lowering) ; consommé ⇒ dag VALIDE (x+y = close+open). [Avant : record hors tranche.]
  ({ res } = dagOf('{x, y} = {x: close, y: open}\nplot close'));
  assert.notEqual(res.dag, null, 'RecordLit destructuré, non consommé = dag valide');
  assert.equal(res.unsupported.length, 0);
  ({ res } = dagOf('{x, y} = {x: close, y: open}\nplot x + y'));
  assert.notEqual(res.dag, null, 'RecordLit destructuré + consommé = dag valide (record-composition)');
  assert.equal(res.unsupported.length, 0);
});

test('revue étape-1 pass-1 — les 5 findings purgés', () => {
  // F1 : labels d'arguments honorés à l'inlining (sub(b:10, a:3) = 3−10 = −7)
  let { res } = dagOf('def sub(a, b) = a - b\nplot sub(b: 10, a: 3)');
  assert.deepEqual(res.dag.nodes.filter((n) => n.o.op === 'const').map((n) => n.o.v), [-7]);

  // F2 : deux input() = deux réglages UI, JAMAIS fusionnés
  ({ res } = dagOf('plot ema(close, input(14)) + sma(close, input(14))'));
  assert.equal(res.dag.nodes.filter((n) => n.o.op === 'input').length, 2);

  // F3 : clé CSE bit-exacte (na ne devient jamais +Inf ; −0 et −Inf distincts)
  ({ res } = dagOf('plot (1/0) + (0/0)'));
  assert.ok(Number.isNaN(res.dag.nodes.find((n) => n.o.op === 'const').o.v), 'Inf + NaN = na');
  ({ res } = dagOf('plot 1 / (0 * -1)'));
  assert.equal(res.dag.nodes.find((n) => n.o.op === 'const').o.v, -Infinity, '1/−0 = −Inf');
  ({ res } = dagOf('plot (1/0) - (1/0)'));
  assert.ok(Number.isNaN(res.dag.nodes.find((n) => n.o.op === 'const').o.v), 'Inf − Inf = na');

  // F4 : min/max/clamp ABSORBENT na (A8)
  ({ res } = dagOf('plot math.max(close, open)\nfill clamp(close, 0, 100)..open'));
  for (const m of res.dag.nodes.filter((n) => n.o.op === 'math')) {
    assert.equal(m.naClass, 'absorb', m.o.fn);
  }

  // F5a : la branche morte hors-tranche n'invalide plus (cond constante pliée d'abord)
  ({ res } = dagOf('plot if 1 > 0 then rsi(close, 14) else count(close > open, 14)')); // count = tranche LANGAGE non-catalogue (témoin DURABLE — tout le catalogue kernel-neuf est porté, stdErrorBands compris §11)
  assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
  assert.equal(res.unsupported.length, 0);

  // F5b : un bind hors-tranche jamais consommé n'invalide plus
  ({ res } = dagOf('x = [1, 2, 3]\nplot close'));
  assert.notEqual(res.dag, null);
  assert.equal(res.unsupported.length, 0);
  // …et consommé, il LOWERE désormais (T3 collections : vec littéral + [Index] const)
  ({ res } = dagOf('x = [1, 2, 3]\nplot x[0] + close'));
  assert.notEqual(res.dag, null, 'T3 : vec littéral consommé = supporté');
  assert.equal(res.unsupported.length, 0);
});

test('revue étape-1 pass-1 — budget RÉEL exercé (proxy AST passe, le DAG rejette)', () => {
  const body = Array.from({ length: 60 }, (_, i) => `x * ${i + 1}`).join(' + ');
  const calls = Array.from({ length: 30 }, (_, i) => `big(close + ${i})`).join(' + ');
  const { res, inf } = dagOf(`def big(x) = ${body}\nplot ${calls}`);
  assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), 'le proxy AST de l’inférence PASSE');
  assert.equal(res.dag, null);
  assert.deepEqual(res.diagnostics.map((d) => d.code), ['ErrTotal'], 'le budget RÉEL post-inlining rejette');
});

test('revue étape-1 pass-1 — lowerOverflow honoré (verdict autonome, jamais un dag vide trompeur)', () => {
  // Le flag est l'honneur du filet RangeError du Lowerer : un programme qui l'arbore doit
  // produire un verdict AUTONOME à chaque étage (infer ErrTotal, dag null + ErrTotal), jamais
  // un dag vide silencieux. Depuis le collapse des chaînes de parens + la garde MAX_EXPR_DEPTH,
  // les parens profonds n'atteignent PLUS ce filet (le Lowerer survit par construction) — le
  // contrat du flag s'épingle donc PAR CONSTRUCTION, puis la totalité pipeline sur le junk réel.
  const flagged = { kind: 'Program', from: 0, to: 0, stmts: [], lowerOverflow: true };
  const infF = inferProgram(flagged);
  assert.deepEqual(infF.diagnostics.map((d) => d.code), ['ErrTotal'], 'infer honore le flag');
  const resF = lowerToDag(flagged, infF);
  assert.equal(resF.dag, null);
  assert.deepEqual(resF.diagnostics.map((d) => d.code), ['ErrTotal'], 'dag : verdict autonome');

  // Totalité pipeline sur parens-20000 (dégradés par le plafond du parseur, ~2200 niveaux CST) :
  // le REJET est porté par le parse (milliers de nœuds d'erreur) et l'inférence du reliquat ;
  // le dag du rump est FAIL-CLOSED (null ou vide — rien ne tourne), jamais un crash.
  const src = 'd = ' + '('.repeat(20000) + 'close' + ')'.repeat(20000);
  const { tree, errors } = parseFlux(src);
  assert.ok(errors.length > 0, 'le parseur porte le rejet du junk');
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const res = lowerToDag(prog, inf);
  assert.ok(inf.diagnostics.some((d) => d.severity === 'error') || res.dag === null, 'reliquat rejeté');
  assert.ok(res.dag === null || res.dag.nodes.length === 0, 'fail-closed : rien ne tourne');
});

test('revue étape-1 pass-2 — plan A13 post-DCE, re-bind échoué, assert complet, lens validées', () => {
  // F1 : les cells d'état se lisent sur le graphe REMAPPÉ — le code mort ne décale plus rien
  let { res } = dagOf('dead = sma(close, 3)\nplot sma(close, 200)');
  const k = res.dag.memPlan.statePerNode.find((x) => res.dag.nodes[x.id].o.op === 'kernel');
  assert.equal(k.cells, 203, 'SMA-200 = 203 cells (n+3), pas celles du mort');
  ({ res } = dagOf('dead = sma(close, 7)\nplot sma(close, input(20, 5..200))'));
  const k2 = res.dag.memPlan.statePerNode.find((x) => res.dag.nodes[x.id].o.op === 'kernel');
  assert.equal(k2.cells, 203, 'chemin hi de l’input intact');

  // F2 : le dernier bind gagne MÊME en échec (jamais de valeur périmée) — RHS hors-tranche
  // PERMANENT (@renko = clock-prix du plan REPRÉSENTATION ; scan est supporté depuis T5)
  ({ res } = dagOf('x = ema(close, 20)\nx = close@renko(2)\nplot x'));
  assert.equal(res.dag, null, 'le re-bind hors-tranche ne régresse pas vers l’ema périmé');
  assert.ok(res.unsupported.length > 0);
  // T3 : le re-bind vers un VEC supporté gagne aussi — plot x éclate les 3 éléments,
  // l'ema périmé est DCE'd (aucun kernel dans le graphe)
  ({ res } = dagOf('x = ema(close, 20)\nx = [1, 2, 3]\nplot x'));
  assert.notEqual(res.dag, null);
  assert.equal(res.dag.sinks[0].deps.length, 3, 'le vec éclate en 3 colonnes');
  assert.ok(!res.dag.nodes.some((n) => n.o.op === 'kernel'), 'l’ema périmé est mort (dernier bind gagne)');

  // F3 : assert garde son message ; `at` = SUCRE supporté (T4 : select(bar.i == at, cond, na))
  ({ res } = dagOf('assert close > 0 "price must be positive"'));
  assert.equal(res.dag.sinks[0].label, 'price must be positive');
  ({ res } = dagOf('assert close > 0 "x" at 100'));
  assert.notEqual(res.dag, null, 'T4 : assert … at supporté');
  assert.equal(res.dag.sinks[0].label, 'x');
  assert.ok(res.dag.nodes.some((n) => n.o.op === 'select'), 'le gating par barre est un select');

  // Note-3 : longueur const fractionnaire/nulle = ErrArg net (chiffre d’allocation sain)
  ({ res } = dagOf('plot sma(close, 20.5)'));
  assert.deepEqual(res.diagnostics.map((d) => d.code), ['ErrArg']);
  ({ res } = dagOf('plot sma(close, 0)'));
  assert.deepEqual(res.diagnostics.map((d) => d.code), ['ErrArg']);

  // Note-4 : la racine de sink porte son kind (champ debug promis par l’en-tête)
  ({ res } = dagOf('plot rsi(close, 14)'));
  const root = res.dag.nodes[res.dag.sinks[0].deps[0]];
  assert.equal(root.kind?.k, 'osc');
});

test('revue étape-1 pass-5 + Q2 — l’inlining exponentiel rejette NET par COMPTEURS (jamais OOM ni gel)', () => {
  const defs = ['def f0(x) = x + 1'];
  for (let i = 1; i <= 24; i++) defs.push(`def f${i}(x) = f${i - 1}(x) + f${i - 1}(x + ${i})`);
  // temps CPU (~70ms mesuré), pas horloge murale : hermétique sous contention d'agents parallèles
  const t0 = process.cpuUsage();
  const { res, inf } = dagOf(defs.join('\n') + '\nplot f24(close)');
  const u0 = process.cpuUsage(t0);
  assert.ok((u0.user + u0.system) / 1000 < 5000, 'borné en TEMPS par compteur (Q2), pas par chrono');
  assert.ok(inf.diagnostics.some((d) => d.code === 'ErrTotal'), 'budget d’expansion infer (Q2) → ErrTotal net');
  assert.equal(res.dag, null);
  assert.deepEqual(res.diagnostics.map((d) => d.code), ['ErrTotal'], 'plafond de construction DAG → rejet net aussi');
});

test('revue étape-1 pass-6 — contrats de deps ÉPINGLÉS + plage d’input validée', () => {
  let { res } = dagOf('plot (close > open) ? high : low');
  const sel = res.dag.nodes.find((n) => n.o.op === 'select');
  assert.equal(res.dag.nodes[sel.deps[0]].o.op, 'cmp');
  assert.equal(res.dag.nodes[sel.deps[1]].o.name, 'high', 'deps[1] = THEN');
  assert.equal(res.dag.nodes[sel.deps[2]].o.name, 'low', 'deps[2] = ELSE');
  ({ res } = dagOf('plot nz(high, low)'));
  const nz = res.dag.nodes.find((n) => n.o.op === 'nz');
  assert.equal(res.dag.nodes[nz.deps[0]].o.name, 'high', 'deps[0] = x');
  assert.equal(res.dag.nodes[nz.deps[1]].o.name, 'low', 'deps[1] = défaut');

  let { inf } = dagOf('plot sma(close, input(20, 200..5))');
  assert.ok(inf.diagnostics.some((d) => d.code === 'ErrArg'), 'plage inversée rejetée (racine infer)');
  ({ inf } = dagOf('plot sma(close, input(300, 5..200))'));
  assert.ok(inf.diagnostics.some((d) => d.code === 'ErrArg'), 'défaut hors-plage rejeté');
  ({ res, inf } = dagOf('plot sma(close, input(20, 5..200))'));
  assert.deepEqual(inf.diagnostics, []);
  const k = res.dag.memPlan.statePerNode.find((x) => res.dag.nodes[x.id].o.op === 'kernel');
  assert.equal(k.cells, 203, 'belt : jamais sous max(def, hi)');
});

test('clôture étape-1 — hi fractionnaire : stateCells entier (arrondi sup)', () => {
  const { res, inf } = dagOf('plot sma(close, input(20, 5..200.5))');
  assert.deepEqual(inf.diagnostics, []);
  const k = res.dag.memPlan.statePerNode.find((x) => res.dag.nodes[x.id].o.op === 'kernel');
  assert.equal(k.cells, 204, 'ceil(200.5 + 3)');
});

test('#20 — borne d’input DÉCIMALE : acceptée en infer, unsup EXPLICITE au lowering (pas de silent-drop → knob unclamped)', () => {
  // infer accepte une borne décimale (range-check référentiel `cv ?? decVal`) mais le dag ne la lowering pas (P2+/S3,
  // comme un défaut décimal) : la DROPPER en silence laissait le knob NON borné au runtime (classe #12). unsup explicite.
  let { res, inf } = dagOf('plot sma(close, input(20, 1.5d..200))');
  assert.deepEqual(inf.diagnostics, [], 'borne-lo décimale ACCEPTÉE en infer');
  assert.ok(res.unsupported.some((u) => u.what.includes('borne')), 'borne-lo décimale → unsup au dag (pas silent-drop) : ' + JSON.stringify(res.unsupported));
  ({ res, inf } = dagOf('plot sma(close, input(20, 5..200.5d))'));
  assert.ok(res.unsupported.some((u) => u.what.includes('borne')), 'borne-hi décimale (half-open partiel) → unsup : ' + JSON.stringify(res.unsupported));
  // CONTRASTE : une borne FLOAT (Number, ex. 200.5) reste lowerée — le fix ne sur-rejette pas
  ({ res } = dagOf('plot sma(close, input(20, 5..200.5))'));
  assert.equal(res.unsupported.filter((u) => u.what.includes('borne')).length, 0, 'borne float (Number) reste supportée');
});

test('#14a — SinkSpec.present : overrides survivent jusqu’au sink (plot/fill/mark) ; absent = undefined', () => {
  const { res } = dagOf('plot rsi(close, 14) { pane; guides: [20, 80]; title: "Force" }\nplot ema(close, 20)\nmark close cross_up open { style: cross }\nfill open .. close { overlay }');
  assert.ok(res.dag, 'dag');
  assert.deepEqual(res.dag.sinks[0].present, { placement: 'pane', guides: [20, 80], title: 'Force' }, 'plot override');
  assert.equal(res.dag.sinks[1].present, undefined, 'plot sans override = present absent (sink byte-identique)');
  assert.deepEqual(res.dag.sinks[2].present, { glyph: 'cross' }, 'mark override');
  assert.deepEqual(res.dag.sinks[3].present, { placement: 'overlay' }, 'fill override');
});

test('#14a — bloc vide / sink sans dep : present absent (DCE remap préserve present)', () => {
  const { res } = dagOf('plot ema(close, 20) { }\nplot sma(close, 10) { offset: 3 }');
  assert.equal(res.dag.sinks[0].present, undefined, 'bloc vide = pas d’override');
  assert.deepEqual(res.dag.sinks[1].present, { offset: 3 }, 'override préservé à travers le remap DCE');
});

test('#7 — stamp opNames PAR COLONNE : appel direct stampé, nom perdu = null, champ ABSENT si aucune (matrice)', () => {
  const CASES = [
    // [source, opNames attendus du sink 0 — '(absent)' = champ omis (byte-identité)]
    ['plot eom()', ['eom']], // appel direct (défauts)
    ['plot close.ema(20)', ['ema']], // UFCS → le field est le nom
    ['plot (eom())', ['eom']], // paren dégroupé comme expr()
    ['plot keltner(close, 20).middle', ['keltner']], // .field d'un record-COMPOSITION → nom du record
    ['plot macd(close).hist', ['macd']], // .field d'un kernel-RECORD → nom du record
    ['plot macd(close).macd', ['macd']], // field HOMONYME du record : aucune confusion field/record (revue A)
    ['plot close.ema(20).ema(5)', ['ema']], // UFCS chaîné : le stamp est l'appel EXTERNE (revue A)
    ['def kk() = keltner(close, 20)\nplot kk()', '(absent)'], // record RENDU par un def : éclaté SANS stamp (revue A)
    ['plot stochastic(14, 3)', ['stochastic', 'stochastic']], // record éclaté : le nom sur CHAQUE champ
    ['plot eom(), rsi(close, 9)', ['eom', 'rsi']], // multi-exprs : stamp par colonne
    ['e = eom()\nplot e', '(absent)'], // Ident-bound : nom perdu (v1 documenté)
    ['{k, d} = stochastic(14, 3)\nplot k', '(absent)'], // destructure : nom perdu (v1)
    ['m = macd(close)\nplot m.hist', '(absent)'], // .field d'un IDENT (pas d'un call)
    ['def monEom(n) = eom(n, 10000)\nplot monEom(14)', '(absent)'], // def utilisateur : jamais un stamp
    // H-b.5 — un MEMBRE DE NAMESPACE se stampe QUALIFIÉ : le stamp doit être le nom qui
    // DÉSIGNE l'op dans le langage, et la forme nue n'en désigne pas la même (ou aucune).
    ['plot color.contrast(up, down)', ['color.contrast']], // `contrast` nu = [ErrUnbound] : le stamp nu nommait un fantôme
    ['plot vec.count([1, 2, 3])', ['vec.count']], // `count` nu = un builtin DIFFÉRENT (ta.count) : ambiguïté fermée
    ['plot math.sqrt(close)', ['math.sqrt']], // qualifié même quand le nu désigne le MÊME op…
    ['plot sqrt(close)', ['sqrt']], // …car la forme du PRÉLUDE PLAT garde, elle, son nom nu
    ['plot rsi(close, 14) + 0', '(absent)'], // expression composée
    ['mark rsi(close, 14) > 70', '(absent)'], // mark : stamp plot-only (v1)
    ['fill sma(close, 5) .. sma(close, 20)', '(absent)'], // fill : stamp plot-only (v1)
  ];
  for (const [src, want] of CASES) {
    const { res } = dagOf(src);
    assert.notEqual(res.dag, null, `${src} → ${JSON.stringify(res.diagnostics)}${JSON.stringify(res.unsupported)}`);
    assert.deepEqual(res.dag.sinks[0].opNames ?? '(absent)', want, src);
    // byte-identité STRICTE (revue B, NIT) : « absent » = la CLÉ n'existe pas (pas un undefined
    // explicite) — un futur refactor qui émettrait opNames: undefined casserait ce verrou.
    if (want === '(absent)') assert.ok(!JSON.stringify(res.dag.sinks).includes('"opNames"'), `${src} : sinks sans la clé opNames`);
  }
});

test('#7 — canal couleur : opNames reste ALIGNÉ sur deps (null au colorIdx), stamp de la série préservé', () => {
  const { res } = dagOf('plot eom() { color: close > open ? up : down }');
  const sink = res.dag.sinks[0];
  assert.equal(sink.colorIdx, 1);
  assert.deepEqual(sink.opNames, ['eom', null], 'la colonne couleur n’est pas une série → jamais un stamp');
});

test('#7 — le stamp vit au SINK, jamais au nœud : chaikinOscillator ≡ sa forme manuelle CSE-ent ensemble', () => {
  const solo = dagOf('plot chaikinOscillator()').res;
  const both = dagOf('plot chaikinOscillator()\nplot ema(ad(), 3) - ema(ad(), 10)').res;
  assert.equal(both.dag.nodes.length, solo.dag.nodes.length, 'la forme manuelle n’ajoute AUCUN nœud (partage total du graphe)');
  assert.deepEqual(both.dag.sinks[0].opNames, ['chaikinOscillator']);
  assert.equal(both.dag.sinks[1].opNames, undefined, 'forme manuelle : pas de stamp');
  assert.deepEqual(both.dag.sinks[0].deps, both.dag.sinks[1].deps, 'les deux sinks pointent le MÊME nœud racine');
});

test('#7 — opNames préservé à travers le remap DCE (bind mort balayé avant le sink)', () => {
  const { res } = dagOf('x = rsi(close, 99)\nplot eom()');
  assert.equal(res.dag.nodes.some((n) => n.o.op === 'kernel' && n.o.id === 'rsi'), false, 'le rsi mort est balayé');
  assert.deepEqual(res.dag.sinks[0].opNames, ['eom'], 'stamp intact après renumérotation');
});

test('#8 — offsets de DÉFINITION par colonne : ichimoku/fractal les portent, nom perdu = perdus, ABSENT sinon (matrice)', () => {
  const CASES = [
    // [source, offsets attendus du sink 0 — '(absent)' = champ omis (byte-identité)]
    ['plot ichimoku()', [0, 0, 26, 26, -26]], // défauts 9/26/52 ⇒ disp = kijun = 26
    ['plot ichimoku(9, 26, 52, 10)', [0, 0, 10, 10, -10]], // disp explicite
    ['plot ichimoku().chikou', [-26]], // .field d'un record-call → l'offset de SON champ
    ['plot (ichimoku()).senkouA', [26]], // paren dégroupé
    ['plot williamsFractal()', [-2, -2]], // marqueurs reposés SUR la barre du fractal
    ['plot close, ichimoku().chikou', [0, -26]], // multi-exprs : par colonne
    ['plot close', '(absent)'],
    ['plot donchian(20)', '(absent)'], // record SANS offsets de définition
    ['i = ichimoku()\nplot i', '(absent)'], // Ident-bound : perdu (v1, même veine que opNames)
    ['{chikou} = ichimoku()\nplot chikou', '(absent)'], // destructure : perdu (v1)
    ['plot ichimoku().chikou + 0', '(absent)'], // expression composée
    // dette P2 (post-T3) : les bras restés hors matrice — .field d'un record SANS table
    // d'offsets (le ?? 0 du bras Member) et l'éclatement VEC (offsets.push(0) par élément)
    ['plot donchian(20).upper', '(absent)'],
    ['plot [close, open]', '(absent)'],
  ];
  for (const [src, want] of CASES) {
    const { res } = dagOf(src);
    assert.notEqual(res.dag, null, `${src} → ${JSON.stringify(res.diagnostics)}${JSON.stringify(res.unsupported)}`);
    assert.deepEqual(res.dag.sinks[0].offsets ?? '(absent)', want, src);
    if (want === '(absent)') assert.ok(!JSON.stringify(res.dag.sinks).includes('"offsets"'), `${src} : sinks sans la clé offsets`);
  }
});

test('#8 — AUCUNE fuite au nœud : chikou EST le nœud close — un plot de close ailleurs reste sans offset', () => {
  const { res } = dagOf('plot ichimoku().chikou\nplot close');
  assert.deepEqual(res.dag.sinks[0].offsets, [-26]);
  assert.equal(res.dag.sinks[1].offsets, undefined, 'close nu JAMAIS décalé (les offsets vivent au SINK, pas au nœud)');
  assert.equal(res.dag.sinks[0].deps[0], res.dag.sinks[1].deps[0], 'MÊME nœud src close (CSE intact) — la preuve du non-stamp-au-nœud');
});

test('#8 — offsets alignés avec le canal couleur (colorIdx → 0) + préservés au remap DCE', () => {
  const { res } = dagOf('x = rsi(close, 99)\nplot ichimoku() { color: close > open ? up : down }');
  const sink = res.dag.sinks[0];
  assert.equal(sink.colorIdx, 5);
  assert.deepEqual(sink.offsets, [0, 0, 26, 26, -26, 0], 'couleur jamais décalée + alignement post-DCE');
  assert.equal(res.dag.nodes.some((n) => n.o.op === 'kernel' && n.o.id === 'rsi'), false, 'le rsi mort est balayé');
});

// ── retrofit couverture — matrice KERNEL×PROGRAMME + stateCellsOf ────────────────────────────
// La matrice réutilise SCALE_EQUI/SCALE_INV (testkit partagé) : ~66 programmes indicateurs déjà
// validés ailleurs avec de VRAIES données (metamorphic.test.mjs) — ici on ne teste AUCUNE valeur,
// seulement la STRUCTURE produite par lowerToDag (bien-formation, CSE, DCE, déterminisme, invariant
// record). BARE_EXPRS = l'appel nu (pour plot direct / bind mort — les records s'y éclatent tout
// seuls) ; SCALAR_EXPRS = qualifié `.field` quand la loi testée exige un scalaire (ex. soustraction).
const MATRIX = [...SCALE_EQUI, ...SCALE_INV];
const BARE_EXPRS = [...new Set(MATRIX.map(([src]) => src.replace(/^plot /, '')))];
const SCALAR_EXPRS = [...new Set(MATRIX.map(([src, field]) => {
  const e = src.replace(/^plot /, '');
  return field ? `${e}.${field}` : e;
}))];

test(`dag — matrice KERNEL×PROGRAMME (${BARE_EXPRS.length} expr, SCALE_EQUI∪SCALE_INV) : bien-formation TOTALE — chaque dep (deps ET paramDeps) in-bounds ET strictement ARRIÈRE (0≤dep<id ⇒ topologique/acyclique), aucun sink dep pendouillant`, () => {
  let nodesSeen = 0, sinkDepsSeen = 0;
  for (const expr of BARE_EXPRS) {
    const dag = lawDagOf(`plot ${expr}`);
    for (const n of dag.nodes) {
      for (const d of [...n.deps, ...n.paramDeps]) {
        assert.ok(Number.isInteger(d) && d >= 0 && d < n.id, `${expr}: nœud #${n.id} (${n.o.op}) dep ${d} hors-bornes ou non-arrière`);
      }
      nodesSeen++;
    }
    for (const sink of dag.sinks) {
      for (const d of sink.deps) { assert.ok(Number.isInteger(d) && d >= 0 && d < dag.nodes.length, `${expr}: sink « ${sink.s} » dep ${d} pendouille (N=${dag.nodes.length})`); sinkDepsSeen++; }
    }
  }
  assert.ok(nodesSeen > 200, `matrice trop petite pour être significative (${nodesSeen} nœuds vus)`);
  assert.ok(sinkDepsSeen > 0);
});

test(`dag — matrice KERNEL×PROGRAMME : record NE SURVIT JAMAIS (invariant dag.ts §record — un nœud record survit ⟺ infer aurait dû rejeter) sur les ${BARE_EXPRS.length} programmes infer-ACCEPTÉS`, () => {
  for (const expr of BARE_EXPRS) {
    const dag = lawDagOf(`plot ${expr}`);
    assert.ok(dag.nodes.every((n) => n.o.op !== 'record'), `${expr}: un nœud op==='record' a survécu au DCE`);
  }
});

test(`dag — matrice DÉTERMINISME : chaque expression lowerée deux fois est STRUCTURELLEMENT IDENTIQUE (op-sequence + node count + deep-compare nodes/sinks/memPlan) sur les ${BARE_EXPRS.length} programmes`, () => {
  for (const expr of BARE_EXPRS) {
    const a = lawDagOf(`plot ${expr}`);
    const b = lawDagOf(`plot ${expr}`);
    assert.deepEqual(a.nodes.map((n) => n.o.op), b.nodes.map((n) => n.o.op), `${expr}: op-sequence divergente`);
    assert.equal(a.nodes.length, b.nodes.length, expr);
    assert.deepEqual(a, b, `${expr}: lowering non-déterministe (deep-compare nodes+sinks+memPlan)`);
  }
});

test(`dag — matrice DCE : un bind MORT (n'importe quel kernel/composition de la matrice, jamais lu) disparaît ENTIÈREMENT — seul le src close survit, sur les ${BARE_EXPRS.length} programmes`, () => {
  for (const expr of BARE_EXPRS) {
    const dag = lawDagOf(`dead = ${expr}\nplot close`);
    assert.equal(dag.nodes.length, 1, `${expr}: DCE incomplet — nœuds survivants ${JSON.stringify(dag.nodes.map((n) => n.o.op))}`);
    assert.equal(dag.nodes[0].o.op, 'src');
    assert.equal(dag.nodes[0].o.name, 'close');
  }
});

test(`dag — matrice CSE : X − X (même sous-expression RÉPÉTÉE, ${SCALAR_EXPRS.length} expr scalaires — record→.field qualifié) ajoute EXACTEMENT +1 nœud (le bin) — MUTANT bite : sans hash-consing, CHAQUE occurrence ré-émettrait tout son sous-graphe (deux visites indépendantes de expr()) ⇒ 2·solo+1 nœuds, jamais observé ici`, () => {
  for (const expr of SCALAR_EXPRS) {
    const solo = lawDagOf(`plot ${expr}`);
    const doubled = lawDagOf(`plot ${expr} - ${expr}`);
    assert.equal(doubled.nodes.length, solo.nodes.length + 1, `${expr}: attendu solo+1 (le seul bin neuf), vu solo=${solo.nodes.length} doublé=${doubled.nodes.length}`);
    // mutant-bite EXPLICITE : un lowering qui NE hash-conse PAS revisiterait `expr` deux fois
    // (deux sites AST distincts) et recréerait CHAQUE nœud de son sous-graphe pour le second
    // opérande, avant le bin qui les combine → 2·solo.nodes.length + 1.
    const mutantPrediction = 2 * solo.nodes.length + 1;
    assert.notEqual(doubled.nodes.length, mutantPrediction, `${expr}: vu ${doubled.nodes.length}, attendu ≠ prédiction mutante sans-CSE ${mutantPrediction}`);
  }
});

test('dag — CSE IDEMPOTENCE : 4 répétitions de la même sous-expression restent UN seul nœud kernel (pas seulement 2 — mutant : dédup PAIRWISE/adjacente, pas GLOBALE)', () => {
  const solo = lawDagOf('plot ema(close, 20)');
  const four = lawDagOf('plot ema(close, 20) + ema(close, 20) + ema(close, 20) + ema(close, 20)');
  assert.equal(four.nodes.filter((n) => n.o.op === 'kernel').length, 1, JSON.stringify(four.nodes.map((n) => n.o.op)));
  // solo = [src close, const 20, kernel ema] (3 nœuds) ; 4 occurrences combinées par 3 `+` binaires
  // partageant TOUTES le même sous-graphe ema ⇒ solo + 3 nœuds bin, JAMAIS solo×4 (mutant pairwise
  // laisserait ≥2 kernels : le 3e/4e opérande re-comparerait à un résultat intermédiaire déjà fusionné
  // mais une dédup non-globale sur les FEUILLES pourrait quand même dupliquer src/const).
  assert.equal(four.nodes.length, solo.nodes.length + 3, JSON.stringify(four.nodes.map((n) => n.o.op)));
});

test('dag — stateCellsOf(delay) : MATRICE n → n+1 (ring [Delay]) — MUTANT bite : retourne n (sans +1) sous-allouerait le ring d’une cell', () => {
  for (const n of [0, 1, 2, 3, 5, 100, 9999, 10000]) {
    const got = stateCellsOf({ op: 'delay', n }, null);
    assert.equal(got, n + 1, `delay(${n})`);
    assert.notEqual(got, n, `mutant : stateCellsOf(delay ${n}) === n (sans +1) — le ring serait sous-alloué d’une cell`);
  }
});

test('dag — stateCellsOf(cross) : TOUJOURS 2 (paire précédente) — indépendant de la direction (up/down) ET de len (mutant : coupler cross à len serait une fuite de la longueur)', () => {
  assert.equal(stateCellsOf({ op: 'cross', o: 'up' }, null), 2);
  assert.equal(stateCellsOf({ op: 'cross', o: 'down' }, null), 2);
  assert.equal(stateCellsOf({ op: 'cross', o: 'down' }, 999), 2, 'len totalement ignoré par cross');
});

test('dag — stateCellsOf(kernel) : MATRICE EXHAUSTIVE sur KERNEL_IDS (registre↔table-miroir SYNCHRONISÉS, style M3a) — len fini→formule EXACTE (périodes SINGULIÈRES {1,2,3} incluses), len null→\'dyn\' SSI la formule dépend de n (sinon constante — ema/kdjs/supertrend/psar/mcginleyDynamic/kvf/streak/fisherv/iirhalf/emadaptive/cum/macd IGNORENT n)', () => {
  const FORMULA = {
    // longueur-INDÉPENDANTS (state() ignore n — len=null reste FINI, jamais 'dyn')
    ema: () => 3, smma: () => 3, kdjs: () => 2, supertrend: () => 3, psar: () => 8,
    mcginleyDynamic: () => 3, kvf: () => 4, streak: () => 2, fisherv: () => 1, iirhalf: () => 1,
    emadaptive: () => 2, cum: () => 1, macd: () => 9,
    // longueur-DÉPENDANTS (state(n) — len=null ⇒ 'dyn')
    sma: (n) => (n === null ? 'dyn' : n + 3), wma: (n) => (n === null ? 'dyn' : n), cci: (n) => (n === null ? 'dyn' : n),
    rsi: (n) => (n === null ? 'dyn' : n + 6), stdev: (n) => (n === null ? 'dyn' : n + 5), sum: (n) => (n === null ? 'dyn' : n + 3),
    change: (n) => (n === null ? 'dyn' : n), highest: (n) => (n === null ? 'dyn' : 2 * n + 3), lowest: (n) => (n === null ? 'dyn' : 2 * n + 3),
    aroonup: (n) => (n === null ? 'dyn' : 2 * n + 5), aroondown: (n) => (n === null ? 'dyn' : 2 * n + 5),
    alma: (n) => (n === null ? 'dyn' : 2 * n + 1), hammingMa: (n) => (n === null ? 'dyn' : 2 * n + 1),
    stderr: (n) => (n === null ? 'dyn' : n), percentrank: (n) => (n === null ? 'dyn' : n),
    bollinger: (n) => (n === null ? 'dyn' : n + 6),
  };
  // totalité (miroir M3a du test de coût) : le registre KERNELS et cette table ne doivent JAMAIS
  // diverger — un kernel neuf sans entrée ici ferait échouer ce deepEqual (jamais un silent-skip).
  assert.deepEqual([...KERNEL_IDS].sort(), Object.keys(FORMULA).sort(), 'KERNEL_IDS ↔ table miroir désynchronisés — kernel neuf sans formule ici');
  for (const id of KERNEL_IDS) {
    for (const n of [1, 2, 3, 7, 20]) {
      assert.equal(stateCellsOf({ op: 'kernel', id, field: null }, n), FORMULA[id](n), `${id}(len=${n})`);
    }
    assert.equal(stateCellsOf({ op: 'kernel', id, field: null }, null), FORMULA[id](null), `${id}(len=null)`);
  }
});

test('dag — stateCellsOf(kernel) : arrondi ENTIER par CEIL sur longueur FRACTIONNAIRE (hi d’input décimal, §A13) — MUTANT bite : round/floor sous-allouerait', () => {
  assert.equal(stateCellsOf({ op: 'kernel', id: 'sma', field: null }, 20.5), 24, 'ceil(20.5+3)=24');
  assert.equal(stateCellsOf({ op: 'kernel', id: 'sma', field: null }, 20.1), 24, 'ceil(23.1)=24 — round(23.1)=23 sous-allouerait (mutant)');
  assert.notEqual(stateCellsOf({ op: 'kernel', id: 'sma', field: null }, 20.1), Math.round(20.1 + 3), 'mutant round : 23 ≠ ceil 24');
  assert.equal(stateCellsOf({ op: 'kernel', id: 'highest', field: null }, 4.1), Math.ceil(2 * 4.1 + 3));
});

test('dag — stateCellsOf : TOUTES les autres ops (ni delay/cross/kernel — src/const/input/bin/neg/not/cmp/logic/select/nz/math/proj/record) → 0 cell (balayage du DagOp union)', () => {
  const zeros = [
    { op: 'src', name: 'close' }, { op: 'const', v: 1 }, { op: 'input', def: 1 },
    { op: 'bin', o: '+' }, { op: 'neg' }, { op: 'not' }, { op: 'cmp', o: '<' },
    { op: 'logic', o: 'and' }, { op: 'select' }, { op: 'nz' }, { op: 'math', fn: 'abs' },
    { op: 'proj', field: 'hist' }, { op: 'record', fields: [] },
  ];
  for (const o of zeros) assert.equal(stateCellsOf(o, null), 0, JSON.stringify(o));
});

test('dag — périodes SINGULIÈRES {1,2,3} au lowering RÉEL (pas la formule pure isolée) — sma/highest/delay : planMemory lit bien paramDeps[0] à ces bornes, sans off-by-one', () => {
  for (const n of [1, 2, 3]) {
    let { res } = dagOf(`plot sma(close, ${n})`);
    let k = res.dag.memPlan.statePerNode.find((x) => res.dag.nodes[x.id].o.op === 'kernel');
    assert.equal(k.cells, n + 3, `sma(close,${n})`);

    ({ res } = dagOf(`plot highest(close, ${n})`));
    k = res.dag.memPlan.statePerNode.find((x) => res.dag.nodes[x.id].o.op === 'kernel');
    assert.equal(k.cells, 2 * n + 3, `highest(close,${n})`);

    ({ res } = dagOf(`plot close[${n}]`));
    const d = res.dag.memPlan.statePerNode.find((x) => res.dag.nodes[x.id].o.op === 'delay');
    assert.equal(d.cells, n + 1, `close[${n}]`);
  }
});

// ── T2.b : le SceneLowerer branché aux hooks RÉELS du Lower ──────────────────

test('dag T2.b — sink feed AVANT le DCE : colonnes PARTAGÉES feed↔plot (hash-consing)', () => {
  const { res } = dagOf('plot ema(close, 9)\ndot { at: (bar.i, ema(close, 9)), r: 2 }');
  assert.notEqual(res.dag, null);
  assert.notEqual(res.scenePlan, null);
  const feed = res.dag.sinks.find((k) => k.s === 'feed');
  const plot = res.dag.sinks.find((k) => k.s === 'plot');
  assert.ok(feed && plot);
  assert.deepEqual(feed.deps, plot.deps, 'même expr = MÊME nœud — la colonne wasm (uniqueDeps) sera partagée');
  assert.equal(res.scenePlan.feeds, 1);
  assert.deepEqual([feed.label, feed.names], [null, [null]]);
});

test('dag T2.b — analyse PURE : scenePlan null, aucun sink feed, zéro alloc scène (lazy)', () => {
  const { res } = dagOf('plot ema(close, 9)');
  assert.notEqual(res.dag, null);
  assert.equal(res.scenePlan, null);
  assert.ok(res.dag.sinks.every((k) => k.s !== 'feed'));
});

test('dag T2.b — constValueOf NaN-PRÉSERVÉ (purge review, finding A) : const-NA reste const-null, JAMAIS une colonne feed', () => {
  // hypothèse mock A14 ③ pinnée AU RÉEL : un na const (0/0) traverse constValueOf en NaN
  // (o.v tel quel, jamais undefined) → NA_PV {p:'const',v:null} et feeds 0 ; une régression
  // undefined re-classerait la coordonnée en colonne feed per-bar (const→feed, +1 colonne wasm).
  const { res } = dagOf('dot { at: (bar.i, 0/0), r: 2 }');
  assert.notEqual(res.scenePlan, null);
  assert.deepEqual(res.scenePlan.nodes[0].props.at.y, { p: 'const', v: null });
  assert.equal(res.scenePlan.feeds, 0);
  assert.ok(res.dag.sinks.every((k) => k.s !== 'feed'), 'aucune colonne feed pour un const-NA');
});

test('dag T2.b — FLIP des limites v1 : le taint NIVEAU VALEUR rejette post-inline (infer T1 clean, dag ErrDim)', () => {
  for (const src of [
    'group { s = screen\n dot { at: (s.w * 0.5, close) } }',
    'def sw() = screen.w\ndot { at: (sw() * 0.5, close) }',
    'def sw() = screen.w\nline { at: (sw(), close) -> (bar.i, high) }',
  ]) {
    const { res, inf } = dagOf(src);
    assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], `infer T1 clean : ${src}`);
    assert.equal(res.dag, null, src);
    assert.equal(res.scenePlan, null);
    assert.ok(res.diagnostics.some((d) => d.code === 'ErrDim'), src);
  }
});

test('dag T2.b — witness mock ①-④ au RÉEL : (bar.i, sw()) rejeté par le kindAt réel (consigne B16)', () => {
  // sous le MOCK ce programme paraissait draw-clean (kindAt(bar.i) absent ⇒ x neutre) ;
  // en production le kind barindex arme le garde de point §4.5 → ErrDim
  const { res } = dagOf('def sw() = screen.w\ndot { at: (bar.i, sw()) }');
  assert.equal(res.dag, null);
  assert.ok(res.diagnostics.some((d) => d.code === 'ErrDim'));
});

test('dag T2.b — poly-plan RÉEL : plots déroulés par rangée, feed per-instance = LES nœuds des plots', () => {
  const { res } = dagOf('repeat 2 as i { x = ema(close, 10 * (i + 1))\n plot x\n dot { at: (bar.i, x), r: 1 } }');
  assert.notEqual(res.dag, null);
  const plots = res.dag.sinks.filter((k) => k.s === 'plot');
  const feed = res.dag.sinks.find((k) => k.s === 'feed');
  assert.equal(plots.length, 2, 'déroulé par rangée');
  assert.deepEqual(feed.deps, [plots[0].deps[0], plots[1].deps[0]], 'CSE inter-rangées : mêmes nœuds');
  assert.equal(res.scenePlan.feeds, 2);
  assert.equal(res.scenePlan.nodes.at(-1).props.at.y.p, 'per', 'template : y per-instance');
});

test('dag T2.b — zéro régression : morph/focus/replay COMPTÉS sans routage, le dag vit', () => {
  const { res } = dagOf('plot close\nmorph chart over 500ms');
  assert.notEqual(res.dag, null, 'morph compilait avant T2.b — il compile toujours');
  assert.equal(res.scenePlan, null);
  assert.equal(res.presentationStmts, 1);
});

test('dag T2.b — guard ④ : for-canvas = unsup NET ⇒ dag null, scenePlan null, pas de demi-état', () => {
  const { res } = dagOf('plot close\nfor u in [1, 2, 3] { dot { at: (bar.i, close), r: u } }');
  assert.equal(res.dag, null);
  assert.equal(res.scenePlan, null);
  assert.ok(res.unsupported.some((u) => u.what.includes('for-canvas')));
});

test('dag T2.b — golden : descripteur du pipeline RÉEL (statique + feed + ancre + when)', () => {
  const { res } = dagOf('dot { at: (bar.i, close + 8px), r: 4 } when close > open');
  assert.notEqual(res.scenePlan, null);
  const feed = res.dag.sinks.find((k) => k.s === 'feed');
  assert.equal(feed.deps.length, 2, 'close (base d’ancre) + cond du when');
  assert.equal(
    encodeScenePlan(res.scenePlan),
    '{"ambient":[],"budgets":{"instances":1,"ops":1},"events":[],"feeds":2,"nodes":[{"count":null,"key":null,"parent":-1,"props":{"at":{"p":"coord","space":"data","x":{"dx":0,"p":"bar"},"y":{"base":{"col":0,"p":"feed"},"dxPx":8,"p":"anchor"}},"r":{"p":"const","v":4}},"t":"dot","when":{"col":1,"p":"feed"}}],"pools":[],"v":"scene-plan-v1"}',
  );
});

test('dag T2.b — scène MULTI-statements : UN SceneLowerer pour tout le script (jamais re-créé par stmt)', () => {
  const { res } = dagOf('dot { at: (bar.i, close), r: 1 }\ncircle { at: (bar.i, open), r: 3 }\non click -> set self.glow = 8');
  assert.notEqual(res.scenePlan, null);
  assert.equal(res.scenePlan.nodes.length, 2, 'les DEUX prims au plan (mutant DG-scene-fresh)');
  assert.equal(res.scenePlan.events.length, 1, 'et l’événement du 3e statement');
});

test('dag T2.b — guard ④ bis : canvas VALIDE + unsup d’ANALYSE ⇒ scenePlan null (jamais servi d’un dag mort)', () => {
  const { res } = dagOf('dot { at: (bar.i, close), r: 1 }\nplot close@renko(2)');
  assert.equal(res.dag, null, 'la clock de PRIX (renko) est hors tranche moteur');
  assert.equal(res.scenePlan, null, 'le plan meurt AVEC le dag (mutants DG-guard4)');
});

test('dag T2.b — scène STATIQUE : zéro feed ⇒ AUCUN sink feed (jamais un sink à deps vides)', () => {
  const { res } = dagOf('square { at: (screen.cx, screen.cy), r: 8 }');
  assert.notEqual(res.scenePlan, null);
  assert.equal(res.scenePlan.feeds, 0);
  assert.ok(res.dag.sinks.every((k) => k.s !== 'feed'), 'mutant DG-feed-empty');
});

test('dag R23-Z2 — `ann.kind` per-inline : un def multi-inliné route vec/variant/record par la STRUCTURE du nœud vif (plus de « dernier inliné gagne »)', async () => {
  // AVANT [HIGH/MED] : kindOf (ann par-OBJET-AST, dernière-écriture-gagne — le contrat
  // d'infer exige des consommateurs top-level) routait [Index], Match et vecElems dans les
  // corps de def multi-inlinés avec le kind du DERNIER inline : bundle pris pour scalaire ⇒
  // dag PROPRE émis avec op `record` survivant (validate le déclare forgé, 3 moteurs !ok —
  // violation 4-voies) ; scalaire pris pour bundle ⇒ unsup d'une forme prouvée, dépendant de
  // l'ORDRE des appels. Fix : bundleRouteOf — en corps de def la STRUCTURE du nœud VIF
  // répond (marqueurs infabricables `_tag@…` / `0,1,…`), top-level l'ann reste la vérité.
  const { runDag } = await import('./interp.ts');
  const { compileDagWasm } = await import('./wasm.ts');
  const n = 4, mk = (f) => new Float64Array(n).fill(f);
  const data = { time: new Float64Array(n).map((_, i) => 1700000000 + i * 60), open: mk(7), high: mk(101), low: mk(99), close: new Float64Array([10, 11, 12, 13]), volume: mk(5) };
  const runOk = (src) => {
    const { res } = dagOf(src);
    assert.deepEqual(res.unsupported, [], src);
    const rb = runDag(res.dag, data);
    assert.ok(rb.ok, `batch : ${rb.ok ? '' : rb.error}`);
    const w = compileDagWasm(res.dag, { capacity: n });
    assert.ok(w.ok, `wasm : ${w.ok ? '' : w.error}`);
    const rw = w.mod.run(data);
    assert.ok(rw.ok, 'wasm run');
    for (let s = 0; s < rb.sinks.length; s++) {
      const bc = rb.sinks[s].columns[0], wc = rw.sinks[s].columns[0];
      const bi = new BigUint64Array(bc.buffer, bc.byteOffset, n), wi = new BigUint64Array(wc.buffer, wc.byteOffset, n);
      for (let i = 0; i < n; i++) assert.equal(bi[i], wi[i], `I7 (plot#${s}, barre ${i})`);
    }
    return rb.sinks.map((sk) => Array.from(sk.columns[0]));
  };
  // [Index] : les DEUX ordres, valeurs per-inline exactes (vec → élément ; série → délai)
  const [xa, ya] = runOk('def at(v) = v[1]\nx = at([close, open, close])\ny = at(close)\nplot x\nplot y');
  assert.deepEqual(xa, [7, 7, 7, 7], 'inline vec : élément 1 = open');
  assert.ok(Number.isNaN(ya[0]) && ya[1] === 10 && ya[3] === 12, 'inline série : délai close[1] (warm-up na)');
  const [xb, yb] = runOk('def at(v) = v[1]\nx = at(close)\ny = at([close, open, close])\nplot x\nplot y');
  assert.ok(Number.isNaN(xb[0]) && xb[2] === 11 && yb[1] === 7, 'ordre INVERSÉ : mêmes routes (plus de « dernier gagne »)');
  // Match : variant + scalaire dans les 2 ordres (avant : dag forgé émis OU unsup selon l'ordre)
  for (const src of [
    'variant Dir { Bull | Bear }\ndef pick(x) = match x { na -> 0, v -> 1 }\na = pick(Bull)\nb = pick(close)\nplot a\nplot b',
    'variant Dir { Bull | Bear }\ndef pick(x) = match x { na -> 0, v -> 1 }\na = pick(close)\nb = pick(Bull)\nplot a\nplot b',
  ]) {
    const [pa, pb] = runOk(src);
    assert.deepEqual([pa[0], pb[0]], [1, 1], 'variant et scalaire matchés per-inline (2 ordres)');
  }
  // route RECORD en corps : record-lit destructuré + kernel-record (bollinger) ×2 inlines
  const [rl] = runOk('def f(r) = match r { {a, b} -> a + b }\nplot f({a: close, b: open})');
  assert.deepEqual(rl, [17, 18, 19, 20], 'record-lit destructuré en corps');
  const [kx, ky] = runOk('def w(r) = match r { {upper, lower} -> upper - lower }\nx = w(bollinger(close, 3))\ny = w(bollinger(open, 3))\nplot x\nplot y');
  assert.ok(kx[3] > 0 && ky[3] === 0, 'kernel-record ×2 inlines : largeurs per-inline (open plat ⇒ 0)');
  // vecElems (map) : l'inline vec est routé, l'inline série reste un unsup HONNÊTE
  const bad = dagOf('def m(v) = map(v, (e) -> e * 2)\nx = m([close, open])\ny = m(close)\nplot x[0]\nplot y[0]');
  assert.equal(bad.res.dag, null, 'map(série) : unsup net (jamais un dag forgé émis)');
  assert.ok(bad.res.unsupported.some((u) => /attend un vec/.test(u.what)), 'message honnête');
  // témoins : mono-inline et top-level byte-stables (top-level = ann, chemin scellé intact)
  assert.deepEqual(runOk('def at(v) = v[1]\nplot at([close, open, close])')[0], [7, 7, 7, 7], 'mono-inline vec');
  assert.deepEqual(runOk('v = [close, open, close]\nplot v[1]')[0], [7, 7, 7, 7], 'top-level vec');
});

// ── [R41] F6 (= M2 consigné R40) — l'axe SINKS est borné au PRODUCTEUR ────────────────────────
test('[R41] F6 — 3073 plots ⇒ ErrTotal NET au producteur ; 3072 ⇒ un dag que le validateur ACCEPTE (fin du « légal ici, forgé à côté »)', async () => {
  // Mesuré (P9/P10) : `plot close` ×50 000 ⇒ nodes=1 (la CSE dédoublonne les expressions,
  // pas les sorties), sinks=50 000, ZÉRO diagnostic — pendant que dag-validate borne DÉJÀ
  // sinks ≤ maxNodes en l'appelant « dag forgé » (3072 OK / 3073 forgé) : une source LÉGALE
  // produisait un dag que le module d'à côté classait forgé. Le producteur refuse désormais
  // AVANT — même budget, même source unique (limits.ts), même geste que le budget de nœuds.
  // M-R41-SINK-CAP.
  const { validateDagShape } = await import('./dag-validate.ts');
  const over = Array.from({ length: 3073 }, () => 'plot close').join('\n');
  const { res } = dagOf(over);
  assert.equal(res.dag === null, true, 'sur-budget : pas de dag rendu');   // booléen, jamais l'OBJET : sérialiser un dag de 3073 sinks dans le diff d'assertion tuait le process (46 s + mort) — le kill du mutant doit être une assertion propre
  const total = res.diagnostics.filter((d) => d.code === 'ErrTotal');
  assert.ok(total.length >= 1 && total.some((d) => /sorties|sinks/.test(d.message) && d.message.includes('3073')),
    `le refus NOMME l'axe et le compte — reçu [${res.diagnostics.map((d) => d.code + ':' + d.message.slice(0, 40)).join(' | ')}]`);
  // CONTRÔLE (non-surrejet + ACCORD producteur/validateur) : 3072 compile, et le dag rendu
  // passe la porte « dag forgé » du validateur — le producteur n'émet plus jamais ce que
  // l'aval refuse comme forgerie.
  const okSrc = Array.from({ length: 3072 }, () => 'plot close').join('\n');
  const { res: ok } = dagOf(okSrc);
  assert.equal(ok.dag !== null, true, 'contrôle : 3072 sorties compilent');
  assert.deepEqual(ok.diagnostics.filter((d) => d.severity === 'error'), [], 'contrôle : zéro diagnostic');
  assert.equal(ok.dag.sinks.length, 3072, 'précondition : l\'axe est bien à la borne');
  assert.equal(validateDagShape(ok.dag), null, 'ACCORD : ce que le producteur rend à la borne, le validateur l\'accepte');
});

// ── [R42] F3 — le budget de sorties a DEUX axes : le NOMBRE et la Σ DES ARITÉS ────────────────
test('[R42] F3 — 1537 « fill » (Σ arités 3074) ⇒ ErrTotal au PRODUCTEUR ; 1536 (Σ 3072) compile — le no-man\'s-land ne survit pas une arité plus loin', async () => {
  // Mesuré : le cap [R41] F6 borne le NOMBRE de sorties, l'attache wasm borne la SOMME DES
  // ARITÉS (Σ colOffsets — une Float64Array PAR colonne). 1537 `fill a..b` = 1537 sorties
  // LÉGALES ici (zéro diagnostic, dag-validate null) mais Σ=3074 ⇒ « méta forgée : 3074
  // colOffsets au total > 3072 » à l'attache : la CLASSE que F6 venait de payer, sur l'axe
  // voisin. Et le commentaire de wasm-run justifiait sa borne par « Σ arités = uniqueDeps
  // .length » — une ÉGALITÉ FAUSSE (uniqueDeps DÉDOUBLONNE : mesuré uniqueDeps=2 pendant
  // que Σ=3074). M-R42-SINK-COLS.
  const { validateDagShape } = await import('./dag-validate.ts');
  const src = (n) => 'a = close\nb = open\n' + Array.from({ length: n }, () => 'fill a..b').join('\n');
  const { res } = dagOf(src(1537));
  assert.equal(res.dag === null, true, 'sur-budget d\'arités : pas de dag rendu');
  const total = res.diagnostics.filter((d) => d.code === 'ErrTotal');
  assert.ok(total.length >= 1 && total.some((d) => /colonnes de sortie/.test(d.message) && d.message.includes('3074')),
    `le refus NOMME l'axe ARITÉS et son total — reçu [${res.diagnostics.map((d) => d.code + ':' + d.message.slice(0, 50)).join(' | ')}]`);
  // CONTRÔLE (non-surrejet + ACCORD producteur/aval) : 1536 compile, Σ exactement à la borne
  const { res: ok } = dagOf(src(1536));
  assert.equal(ok.dag !== null, true, 'contrôle : 1536 fills compilent');
  assert.deepEqual(ok.diagnostics.filter((d) => d.severity === 'error'), [], 'contrôle : zéro diagnostic');
  const cols = ok.dag.sinks.reduce((n, k) => n + k.deps.length, 0);
  assert.equal(cols, 3072, 'précondition : Σ arités EXACTEMENT à la borne (1536 × 2)');
  assert.equal(ok.dag.sinks.length, 1536, 'et l\'axe NOMBRE est loin sous la sienne — les deux axes sont bien distincts');
  assert.equal(validateDagShape(ok.dag), null, 'ACCORD : le validateur accepte ce que le producteur rend à la borne');
  // le MIX bascule au même Σ : l'axe est bien la SOMME, pas une propriété du kind
  const mix = (p, f) => 'a = close\nb = open\n' + Array.from({ length: p }, () => 'plot close').concat(Array.from({ length: f }, () => 'fill a..b')).join('\n');
  assert.equal(dagOf(mix(2000, 536)).res.dag !== null, true, 'mix Σ=3072 : compile');
  assert.equal(dagOf(mix(2000, 537)).res.dag === null, true, 'mix Σ=3074 : refusé — la bascule suit la SOMME');
});
