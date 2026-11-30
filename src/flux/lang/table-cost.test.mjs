// src/flux/lang/table-cost.test.mjs — pilier CALCUL S8 : exécution paresseuse + coût (§4)
// (DESIGN-flux-compute §4 ; campagne flux-compute-impl).
//
// Sous A1 les REVENDICATIONS de §4 tombent PAR CONSTRUCTION — cette tranche les ÉPINGLE en
// tests de comportement (le « théorème d'exécution » §4.2 rendu exécutable) :
//   • §4.1 paresse : un verbe n'alloue RIEN — un bind de table non consommé disparaît (DCE
//     total, coût idle nul) ;
//   • §4.2 pushdowns = les passes GELÉES : projection (DCE — colonne non lue JAMAIS
//     matérialisée, égalité EXACTE de comptes de nœuds), prédicat (masque fusionné — seules
//     les colonnes consommées portent leurs selects), slice (const-fold — le préfixe seul),
//     CSE (deux requêtes identiques = UN graphe, inter-binds) ;
//   • §4.5 coût statique : chaque verbe émet des ops gelés INDIVIDUELLEMENT pricés
//     (OP_COST) ⇒ costOfDag ADDITIF-EXACT capture les W super-linéaires par construction
//     (réseau de tri = O(N·log²N) comparateurs pricés ; rolling fold-frais = O(N·n) ;
//     médiane par groupe = G×M×#agg nœuds) — pas de timeout runtime, TOUT rejeté au
//     compile ([ErrTotal] MAX_NODES / caps T1) ;
//   • §4.5/§3.5 : l'empreinte G×M [ErrState] est SUBSUMÉE par MAX_NODES sous A1 (les
//     valeurs retenues SONT des nœuds comptés) — loi handoff §4-17 ;
//   • A13 : valueSlots (pic-de-vivant) < nœuds sur un pipeline à briseur (partage de slots).
// Run : node --test --experimental-strip-types src/flux/lang/table-cost.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { costOfDag } from './cost.ts';

function dagOf(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  assert.deepEqual(errs, [], `infer : ${src}`);
  const res = lowerToDag(prog, inf);
  assert.deepEqual(res.unsupported, [], `lowering : ${src}`);
  assert.ok(res.dag, `dag : ${src}`);
  return res.dag;
}
const nodesOf = (src) => dagOf(src).nodes.length;

// ── §1 paresse (§4.1) ───────────────────────────────────────────────────────

test('S8 §1 — paresse : un bind de table NON consommé disparaît en TOTALITÉ (DCE, coût idle nul)', () => {
  const base = nodesOf('plot close');
  assert.equal(nodesOf('t = {c: close, v: volume}.toTable(8)\nplot close'), base, 'toTable non consommé = 0 nœud résiduel');
  assert.equal(
    nodesOf('t = {c: close, v: volume}.toTable(8)\ng = t.groupBy((r) -> r.c, maxGroups: 3).agg((x) -> { s: x.v.sum() })\nplot close'),
    base,
    'groupBy/agg non consommé = 0 nœud résiduel',
  );
  assert.equal(
    nodesOf('l = {t: time, c: close}.toTable(4)\nrt = {t: time, v: volume}.toTable(4)\nj = l.asofJoin(rt, key: t, take: v)\nplot close'),
    base,
    'asofJoin non consommé = 0 nœud résiduel',
  );
});

// ── §2 projection pushdown (§4.2) ───────────────────────────────────────────

test('S8 §2 — projection pushdown : une colonne jamais lue n\'est JAMAIS matérialisée (égalité EXACTE)', () => {
  // le même consommateur sur une table 4-colonnes vs 1-colonne : comptes IDENTIQUES
  assert.equal(
    nodesOf('t = {a: close, b: open, c: high, d: low}.toTable(6)\nplot t.a[2]'),
    nodesOf('t = {a: close}.toTable(6)\nplot t.a[2]'),
    'les colonnes b/c/d (fenêtres + délais) n\'existent pas dans le graphe',
  );
  // à travers UN verbe : select/where ne matérialisent que les colonnes consommées
  assert.equal(
    nodesOf('t = {a: close, b: open, c: high}.toTable(4)\nw = t.where(t.a > 0)\nplot w.a[0]'),
    nodesOf('t = {a: close}.toTable(4)\nw = t.where(t.a > 0)\nplot w.a[0]'),
    'where : le masque partagé, les colonnes non lues élaguées',
  );
  // à travers un TRI (briseur) : le gather des colonnes non lues est élagué
  assert.equal(
    nodesOf('t = {a: close, b: open, c: high}.toTable(4)\ns = t.sortBy((r) -> r.a)\nplot s.a[0]'),
    nodesOf('t = {a: close}.toTable(4)\ns = t.sortBy((r) -> r.a)\nplot s.a[0]'),
    'sortBy : un argsort, les gathers des colonnes non lues élagués',
  );
});

// ── §3 prédicat + slice pushdown (§4.2) ─────────────────────────────────────

test('S8 §3 — prédicat fusionné + slice const-fold : le préfixe const seul existe', () => {
  // take(k) : seuls les k slots du préfixe survivent — un take plus court coûte moins
  const t4 = nodesOf('t = {a: close}.toTable(8)\nplot t.take(4).a[3], t.take(4).count');
  const t2 = nodesOf('t = {a: close}.toTable(8)\nplot t.take(2).a[1], t.take(2).count');
  assert.ok(t2 < t4, `take(2) (${t2} nœuds) < take(4) (${t4} nœuds) — slice pushdown`);
  // le masque where consommé sur UNE colonne n'émet pas les selects des autres
  const w1 = nodesOf('t = {a: close, b: open}.toTable(4)\nw = t.where(t.a > 2)\nplot w.a[0]');
  const w2 = nodesOf('t = {a: close, b: open}.toTable(4)\nw = t.where(t.a > 2)\nplot w.a[0], w.b[0]');
  assert.ok(w1 < w2, `1 colonne masquée (${w1}) < 2 colonnes (${w2}) — masque par colonne consommée`);
});

// ── §4 CSE inter-binds (§4.2) ───────────────────────────────────────────────

test('S8 §4 — CSE : deux requêtes IDENTIQUES = un seul graphe ; sous-expression partagée = un nœud', () => {
  assert.equal(
    nodesOf('t = {c: close}.toTable(6)\na = t.sortBy((r) -> r.c)\nb = t.sortBy((r) -> r.c)\nplot a.c[0], b.c[1]'),
    nodesOf('t = {c: close}.toTable(6)\na = t.sortBy((r) -> r.c)\nplot a.c[0], a.c[1]'),
    'deux sortBy identiques = UN réseau (hash-consing global)',
  );
  // un kernel partagé entre deux colonnes dérivées = UN nœud kernel
  const d = dagOf('t0 = {c: close}.toTable(4)\nt1 = t0.derive(x: ema(close, 20))\nt2 = t1.derive(y: ema(close, 20) + 1)\nplot t2.x[0], t2.y[0]');
  assert.equal(d.nodes.filter((nd) => nd.o.op === 'kernel').length, 1, 'ema(close,20) partagé = un seul kernel');
});

// ── §5 coût statique additif (§4.5/4.6) ─────────────────────────────────────

test('S8 §5 — costOfDag ADDITIF capture les W super-linéaires PAR CONSTRUCTION (tri, rolling, médiane)', () => {
  const cost = (src) => costOfDag(dagOf(src));
  // tri : O(N·log²N) — sur la colonne triée ENTIÈREMENT CONSOMMÉE (revue r1 M1 : ne
  // consommer que [0] laisse le DCE réduire le réseau à un cône-min LINÉAIRE — le ratio
  // « > 2 » passait sur l'artefact d'ordonnée négative ; consommation pleine ⇒ ratio ≈ 3.5)
  const sortAll = (N) => `t = {c: close}.toTable(${N})\ns = t.sortBy((r) -> r.c)\nplot ${Array.from({ length: N }, (_, i) => `s.c[${i}]`).join(', ')}`;
  const s8 = cost(sortAll(8));
  const s16 = cost(sortAll(16));
  assert.ok(s16 / s8 > 3, `tri plein 16/8 = ${(s16 / s8).toFixed(2)} > 3 (O(N·log²N), réseau épinglé §4.6 — un tri linéarisé donnerait ≈ 2)`);
  // rolling fold-frais : O(N·n) — le coût croît avec n (jamais un ring O(1))
  const r2 = cost('t = {v: volume}.toTable(8)\nplot t.rolling(v, 2, sum)[7]');
  const r6 = cost('t = {v: volume}.toTable(8)\nplot t.rolling(v, 6, sum)[7]');
  assert.ok(r6 > r2 * 1.5, `rolling n=6 (${Math.round(r6)}) ≫ n=2 (${Math.round(r2)}) — fold frais §4.5`);
  // agrégat d'ordre : le cône d'UN groupe (plot g.m[0] ⇒ DCE garde un groupe — revue r2
  // F1b) : son réseau d'ordre croît avec M ; l'empreinte PLEINEMENT consommée est LINÉAIRE
  // en G (un cône par groupe) et super-linéaire en M — mesures r2, loi §4-17
  const m2 = cost('t = {c: close, v: volume}.toTable(6)\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { m: x.v.median(maxPerGroup: 2) })\nplot g.m[0]');
  const m4 = cost('t = {c: close, v: volume}.toTable(6)\ng = t.groupBy((r) -> r.c, maxGroups: 2).agg((x) -> { m: x.v.median(maxPerGroup: 4) })\nplot g.m[0]');
  assert.ok(m4 > m2 * 1.2, `médiane M=4 (${Math.round(m4)}) > M=2 (${Math.round(m2)}) — le réseau d'ordre par groupe croît avec M (§4.6)`);
  // totalité du modèle (I-M3-5) : tout programme-table a un coût fini > 0
  for (const src of [
    't = {c: close, v: volume}.toTable(4)\nplot t.rankBy((r) -> r.c)[0]',
    't = {time: time, c: close}.toTable(4)\ns = t.toSeries()\nplot s.c',
    'a = {k: close, v: volume}.toTable(3)\nb = {k: open, v: volume}.toTable(3)\nplot a.concat(b).count',
  ]) {
    const c = cost(src);
    assert.ok(Number.isFinite(c) && c > 0, `coût fini > 0 : ${src.split('\n').pop()} → ${c}`);
  }
});

// ── §6 la borne compile-time (§4.5 « jamais tué en cours ») ─────────────────

test('S8 §6 — l\'empreinte d\'ordre [ErrState] SUBSUMÉE par MAX_NODES ; M est le DRIVER prouvé — tout au COMPILE', () => {
  // revue r2 F1a : les médianes doivent être CONSOMMÉES (sinon le DCE les efface et la mort
  // vient du tri — même classe d'attribution que le cône-min du §5-tri r1). Paire témoin :
  // MÊME programme, seul M change — M=24 déborde [ErrTotal], M=4 passe ⇒ l'empreinte
  // d'agrégat d'ordre (les valeurs retenues SONT des nœuds comptés) est le driver.
  const lower = (M) => {
    const src = `t = {c: close, v: volume}.toTable(16)\ng = t.groupBy((r) -> r.c, maxGroups: 12).agg((x) -> { m1: x.v.median(maxPerGroup: ${M}), m2: x.v.quantile(0.75, maxPerGroup: ${M}) })\nplot g.m1[0], g.m2[0], g.count`;
    const { tree } = parseFlux(src);
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], 'infer passe (le budget est un fait du LOWERING)');
    return lowerToDag(prog, inf);
  };
  const big = lower(24);
  assert.equal(big.dag, null, 'M=24 : dag null (budget)');
  assert.match(big.diagnostics.map((d) => `${d.code} ${d.message}`).join(' | '), /ErrTotal/, 'M=24 : mort de budget PROPRE — jamais un kill runtime');
  const small = lower(4);
  assert.ok(small.dag, 'M=4 : MÊME programme, seul M réduit ⇒ compile (M est le driver)');
  // (« nodes < MAX_NODES sur un dag rendu » serait TAUTOLOGIQUE — revue r1 n2)
});

// ── §7 A13 : partage de slots par vivacité ──────────────────────────────────

test('S8 §7 — A13 : le BRISEUR de pipeline accroît le partage de slots (pic-de-vivant relatif plus bas)', () => {
  // revue r1 n4 + r2 F2 : « valueSlots < nodes » seul est vrai de presque tout dag — on
  // épingle que le RATIO pic-de-vivant/nœuds BAISSE avec un briseur (sortBy). Précision
  // r2 : valueSlots ABSOLU monte (le réseau ajoute du vivant), mais les nœuds montent plus
  // vite — le pic RELATIF baisse : c'est la revendication A13 observable (le briseur borne
  // la coexistence des transitoires par segment, §4.4).
  const ratio = (src) => {
    const d = dagOf(src);
    assert.ok(d.memPlan.valueSlots > 0, 'valueSlots > 0');
    return d.memPlan.valueSlots / d.nodes.length;
  };
  const sans = ratio([
    't0 = {c: close, v: volume}.toTable(8)',
    't1 = t0.where(t0.c > 0)',
    'g = t1.groupBy((r) -> r.c, maxGroups: 3).agg((x) -> { m: x.v.mean() })',
    'plot g.m[0], g.count',
  ].join('\n'));
  const avec = ratio([
    't0 = {c: close, v: volume}.toTable(8)',
    't1 = t0.where(t0.c > 0)',
    's = t1.sortBy((r) -> r.v)', // briseur : les transitoires de t1 et du gather ne coexistent pas
    'g = s.groupBy((r) -> r.c, maxGroups: 3).agg((x) -> { m: x.v.mean() })',
    'plot g.m[0], g.count',
  ].join('\n'));
  assert.ok(avec < sans, `ratio avec-briseur ${avec.toFixed(3)} < sans ${sans.toFixed(3)} (A13, §4.4)`);
});
