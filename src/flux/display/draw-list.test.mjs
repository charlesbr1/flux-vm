// src/flux/display/draw-list.test.mjs — T3.a : matrices du DRAW-LIST RUNTIME.
//
// Doctrine (T2, gravée) : chaque assertion numérique est dérivée par une ARITHMÉTIQUE
// INDÉPENDANTE écrite dans le test (jamais un ré-appel du module — anti-tautologie) ;
// chaque plan bâti à la main passe par validateScenePlanShape AVANT compile (honnêteté
// de forme — les forges qui la CONTOURNENT le documentent) ; les frontières se testent
// À LA BORNE EXACTE (leçon r10 : l'off-by-one ne mord qu'à v === length).
//
// Goldens : corpus dérivé des plans scellés T2 (scene-goldens.json) × feeds LCG
// déterministes → draw-list-goldens.json. Régénération : UPDATE_DRAWLIST_GOLDENS=1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

import { validateScenePlanShape } from '../lang/draw.ts';
import { SCENE_FMT_NAMES } from '../lang/canvas.ts';
import { MAX_SCENE_INSTANCES, MAX_SCENE_OPS, SCENE_VALUE_DEPTH_MAX } from '../lang/limits.ts';
import {
  DRAW_LIST_VER, compileDrawProgram, materializeDrawScene, advanceDrawScene,
  encodeDrawList, evalScalarPV, evalFmt, drawPVPerBar, drawPVUsesSubPane, programUsesSubPane, drawPVUsesNonPriceAxis, programUsesNonPriceAxis,
} from './draw-list.ts';

test('T7.b b3b — drawPVUsesSubPane / programUsesSubPane : le signal d\'extension du clip (coord d\'axe sous-pane)', () => {
  const cd = (yAxis) => ({ r: 'coord', x: { r: 'bar', dx: 0 }, y: { r: 'col', c: 0 }, space: 'data', ...(yAxis ? { yAxis } : {}) });
  assert.equal(drawPVUsesSubPane(cd({ a: 'pane', s: { t: 'fixed', lo: 0, hi: 100 } })), true, 'coord pane ⇒ true');
  assert.equal(drawPVUsesSubPane(cd({ a: 'vol' })), false, 'coord VOLUME ⇒ false (bande dans le rect prix, pas d\'extension)');
  assert.equal(drawPVUsesSubPane(cd(null)), false, 'coord prix ⇒ false');
  assert.equal(drawPVUsesSubPane({ r: 'pair', a: cd(null), b: cd({ a: 'pane', s: { t: 'sym0' } }) }), true, 'segment avec extrémité pane ⇒ true');
  assert.equal(drawPVUsesSubPane({ r: 'per', vals: [cd(null), cd({ a: 'pane', s: { t: 'auto' } })] }), true, 'per avec val pane ⇒ true');
  // au PROGRAMME compilé : un plan avec at pane ⇒ true ; volume/prix ⇒ false
  const mk = (at) => mkPlan({ feeds: 1, nodes: [{ t: 'dot', parent: -1, key: null, when: null, count: null, props: { at } }] });
  const sAt = (yAxis) => ({ p: 'coord', x: { p: 'bar', dx: 0 }, y: { p: 'feed', col: 0 }, space: 'data', ...(yAxis ? { yAxis } : {}) });
  assert.equal(programUsesSubPane(compileDrawProgram(mk(sAt({ a: 'pane', s: { t: 'sym0' } })))), true, 'programme avec coord pane ⇒ true (clip étendu)');
  assert.equal(programUsesSubPane(compileDrawProgram(mk(sAt({ a: 'vol' })))), false, 'programme volume-seul ⇒ false (pas d\'extension)');
  assert.equal(programUsesSubPane(compileDrawProgram(mk(sAt(null)))), false, 'programme prix-seul ⇒ false (clip prix exact)');
  // drawPVUsesNonPriceAxis (purge A-r1) : vol OU pane (le signal du repack-gate anti-staleness)
  assert.equal(drawPVUsesNonPriceAxis(cd({ a: 'pane', s: { t: 'sym0' } })), true, 'pane ⇒ true (fp)');
  assert.equal(drawPVUsesNonPriceAxis(cd({ a: 'vol' })), true, 'VOLUME ⇒ true (fp — pixel-baké, dépend de maxV)');
  assert.equal(drawPVUsesNonPriceAxis(cd(null)), false, 'prix ⇒ false');
  assert.equal(programUsesNonPriceAxis(compileDrawProgram(mk(sAt({ a: 'vol' })))), true, 'programme volume ⇒ true (arme le repack-gate fp)');
  assert.equal(programUsesNonPriceAxis(compileDrawProgram(mk(sAt(null)))), false, 'programme prix-seul ⇒ false');
});

// ── outillage ───────────────────────────────────────────────────────────────

/** plan minimal shape-valide ; chaque champ surchargé par `p`. Budgets recomptés
 * (ops = nœuds + pools, instances = Σ(count ?? 1) + Σ caps — le compte producteur T2). */
function mkPlan(p = {}) {
  const nodes = p.nodes ?? [];
  const pools = p.pools ?? [];
  const plan = {
    v: 'scene-plan-v1',
    nodes,
    events: p.events ?? [],
    pools,
    ambient: p.ambient ?? [],
    feeds: p.feeds ?? 0,
    // budgets = MIROIR EXACT de finish() (T6 : le validateur re-compte — instances = Σ prims
    // × Π counts du chemin, groupes/repeats non comptés ; pools = cap − 1, la prim compte 1)
    budgets: p.budgets ?? (() => {
      const mult = [];
      let instances = 0;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const m = (n.parent >= 0 ? mult[n.parent] : 1) * (n.t === 'repeat' && n.count !== null ? n.count : 1);
        mult.push(m);
        if (n.t !== 'group' && n.t !== 'repeat') instances += m;
      }
      instances += pools.reduce((s, pl) => s + pl.cap - 1, 0);
      return { ops: nodes.length + pools.length, instances };
    })(),
  };
  return plan;
}

/** nœud minimal (dot racine) ; props/when/key/count surchargés. */
function mkNode(props = {}, extra = {}) {
  return { t: extra.t ?? 'dot', parent: extra.parent ?? -1, key: extra.key ?? null, when: extra.when ?? null, count: extra.count ?? null, props };
}

const C = (v) => ({ p: 'const', v });
const F = (col) => ({ p: 'feed', col });
const BAR = (dx) => ({ p: 'bar', dx });
const LASTBAR = { p: 'lastBar' };
const ISLAST = { p: 'gen', g: 'isLast', args: [] };
const MOD = (op, a, b) => ({ p: 'mod', op, a, b });
const NEG = (a) => ({ p: 'neg', a });

/** valide (honnêteté de forme) puis compile. forge:true (T7.a) = pin de DÉFENSE EN
 * PROFONDEUR (classe DG-guard4) : la frontière refuse désormais la forme (clôture
 * magnitude — ex. ÷0 pur-const) ; le pin prouve la TOTALITÉ du fold indépendamment. */
function compileValid(plan, forge = false) {
  if (!forge) {
    const v = validateScenePlanShape(plan, plan.feeds);
    assert.equal(v.ok, true, `plan de test shape-INVALIDE : ${v.ok ? '' : v.error}`);
  }
  return compileDrawProgram(plan);
}

/** feeds LCG déterministes (seed committée) — na (NaN) semé aux i ≡ 5 (mod 7) de la
 * colonne 1+ (la colonne 0 reste dense : les coordonnées y des goldens restent lisibles). */
function lcgFeeds(feeds, n, seed = 0xe001) {
  const cols = [];
  let s = seed >>> 0;
  const next = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s; };
  for (let k = 0; k < feeds; k++) {
    const col = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = next();
      col[i] = k >= 1 && i % 7 === 5 ? NaN : 100 + (r % 100000) / 100 - k * 10;
    }
    cols.push(col);
  }
  return cols;
}

function matValid(plan, n, seed) {
  const prog = compileValid(plan);
  const feeds = lcgFeeds(plan.feeds, n, seed);
  return { prog, feeds, scene: materializeDrawScene(prog, feeds, n) };
}

/** colonne d'un DrawPV {r:'col'} (assert la forme au passage). */
function colOf(scene, pv) {
  assert.equal(pv.r, 'col', `attendu une colonne dérivée, reçu ${JSON.stringify(pv)}`);
  return scene.cols[pv.c];
}

// ── M1 — matrice de fold : ops × formes d'opérandes (valeurs IEEE exactes) ──

test('M1 fold : 5 ops × col⊕col / col⊕const / const⊕col — valeurs IEEE exactes par barre', () => {
  const n = 16;
  for (const op of ['+', '-', '*', '/', '%']) {
    const plan = mkPlan({
      feeds: 2,
      nodes: [mkNode({
        size: MOD(op, F(0), F(1)), // col ⊕ col
        w: MOD(op, F(0), C(3.5)), // col ⊕ const
        h: MOD(op, C(3.5), F(0)), // const ⊕ col
      })],
    });
    const { scene, feeds, prog } = matValid(plan, n);
    const nd = prog.nodes[0];
    const ref = (a, b) => (op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '/' ? a / b : a % b);
    const cc = colOf(scene, nd.props.size), ck = colOf(scene, nd.props.w), kc = colOf(scene, nd.props.h);
    for (let i = 0; i < n; i++) {
      const a = feeds[0][i], b = feeds[1][i];
      assert.ok(Object.is(cc[i], ref(a, b)), `${op} col⊕col @${i} : ${cc[i]} ≠ ${ref(a, b)}`);
      assert.ok(Object.is(ck[i], ref(a, 3.5)), `${op} col⊕const @${i}`);
      assert.ok(Object.is(kc[i], ref(3.5, a)), `${op} const⊕col @${i}`);
    }
    assert.equal(nd.perBar, true);
  }
});

test('M1 fold : bar (ramp-colonne) vs isLast/lastBar (résidus n-dépendants — JAMAIS des colonnes)', () => {
  const n = 9;
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({
      size: MOD('+', BAR(2), C(0.5)), // ramp i+2 ⊕ const → COLONNE (n-indépendant)
      w: MOD('*', ISLAST, C(4)), // i===last ⊕ const → RÉSIDU (n-dépendant, § COÛT)
      h: MOD('-', F(0), LASTBAR), // col ⊕ lastBar → RÉSIDU (le sous-feed reste col)
      r: MOD('-', LASTBAR, C(10)), // lastBar-seul → RÉSIDU scalaire
      opacity: MOD('/', C(1), C(4)), // const-seul : foldé num
      glow: NEG(F(0)), // neg colonne
    })],
  });
  const { scene, feeds, prog } = matValid(plan, n);
  const nd = prog.nodes[0];
  const size = colOf(scene, nd.props.size), g = colOf(scene, nd.props.glow);
  for (let i = 0; i < n; i++) {
    assert.equal(size[i], i + 2 + 0.5);
    assert.ok(Object.is(g[i], -feeds[0][i]));
  }
  // isLast/lastBar : résidus STRUCTURELS — zéro colonne allouée pour eux, évalués per-barre
  assert.deepEqual(nd.props.w, { r: 'mod', op: '*', a: { r: 'isLast' }, b: { r: 'num', v: 4 } });
  assert.deepEqual(nd.props.h, { r: 'mod', op: '-', a: { r: 'col', c: 0 }, b: { r: 'lastBar' } });
  assert.deepEqual(nd.props.r, { r: 'mod', op: '-', a: { r: 'lastBar' }, b: { r: 'num', v: 10 } });
  for (let i = 0; i < n; i++) {
    assert.equal(evalScalarPV(nd.props.w, scene, i), (i === n - 1 ? 1 : 0) * 4);
    assert.equal(evalScalarPV(nd.props.h, scene, i), feeds[0][i] - (n - 1));
  }
  assert.equal(evalScalarPV(nd.props.r, scene, -1), n - 1 - 10);
  // const-seul : foldé au compile
  assert.deepEqual(nd.props.opacity, { r: 'num', v: 0.25 });
  // le compte de colonnes dérivées : ramp(B2) + (ramp+0.5) + neg(F0) = 3 — AUCUNE pour isLast/lastBar
  assert.equal(prog.colCount - prog.feeds, 3);
});

test('M1 fold : arbre à feuille strate-b — résidu structurel, sous-arbre foldable FOLDÉ', () => {
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({
      // 5 + gen·(close*2) : le mod EXTERNE est résidu (gen), le sous-arbre close*2 FOLDE
      glow: MOD('+', C(5), MOD('*', { p: 'gen', g: 'noise', args: [] }, MOD('*', F(0), C(2)))),
    })],
  });
  const { scene, prog } = matValid(plan, 8);
  const g = prog.nodes[0].props.glow;
  assert.equal(g.r, 'mod');
  assert.deepEqual(g.a, { r: 'num', v: 5 });
  assert.equal(g.b.r, 'mod');
  assert.equal(g.b.a.r, 'gen');
  assert.equal(g.b.b.r, 'col'); // close*2 → colonne dérivée
  const col = colOf(scene, g.b.b);
  assert.ok(Object.is(col[3], scene.cols[0][3] * 2));
  // résidu strate-b : l'évaluation scalaire rend na (T6R.a TOTALE — le refus de classe
  // vit au producteur/validateur ; avant : throw « non scalaire » au paint)
  assert.equal(evalScalarPV(g, scene, 2), null);
});

test('M1b const-fold : les 5 ops au compile (valeurs exactes), imbriqué, neg d\'arbre, na, sous-arbre const d\'un fold colonne', () => {
  const cases = [
    [MOD('+', C(2), C(3.5)), 5.5], [MOD('-', C(2), C(3.5)), -1.5], [MOD('*', C(2), C(3.5)), 7],
    [MOD('/', C(2), C(0.5)), 4], [MOD('%', C(-5), C(3)), -5 % 3],
    [MOD('+', MOD('*', C(2), C(3)), NEG(C(4))), 2], // imbriqué + neg feuille
    [NEG(MOD('-', C(1), C(4))), 3], // neg d'ARBRE const
  ];
  for (const [pv, expected] of cases) {
    const prog = compileValid(mkPlan({ feeds: 0, nodes: [mkNode({ size: pv })] }));
    assert.deepEqual(prog.nodes[0].props.size, { r: 'num', v: expected }, JSON.stringify(pv));
    assert.equal(prog.steps.length, 0, 'const-fold : AUCUNE étape');
  }
  // na const dans un fold const : NaN IEEE → na ; 1/0 const → Inf → na (règle totale).
  // forge (T7.a purge r1') : la frontière refuse désormais le ÷0 PUR (clôture F64,
  // éval exacte → Inf) — le fold TOTAL reste la défense sur pack forgé (DG-guard4)
  assert.deepEqual(compileValid(mkPlan({ feeds: 0, nodes: [mkNode({ size: MOD('+', C(null), C(1)) })] })).nodes[0].props.size, { r: 'na' });
  assert.deepEqual(compileValid(mkPlan({ feeds: 0, nodes: [mkNode({ size: MOD('/', C(1), C(0)) })] }), true).nodes[0].props.size, { r: 'na' });
  // sous-arbre CONST d'un fold per-barre : foldé en OPÉRANDE constante (1 seule étape)
  const p = compileValid(mkPlan({ feeds: 1, nodes: [mkNode({ size: MOD('*', F(0), MOD('+', C(2), C(3))) })] }));
  assert.equal(p.steps.length, 1, 'le sous-arbre const devient une constante d\'étape, pas une colonne');
  const scene = materializeDrawScene(p, [Float64Array.from([1.5, -2])], 2);
  assert.equal(colOf(scene, p.nodes[0].props.size)[0], 1.5 * 5);
  assert.equal(colOf(scene, p.nodes[0].props.size)[1], -2 * 5);
});

// ── M14 — profondeur : borne EXACTE légale, forges cap+1 par constructeur ───

test('M14 profondeur : chaîne LÉGALE à profondeur exacte compile ; forge cap+1 jette proprement (chaque constructeur récursif)', () => {
  // chaînes homogènes : depth du validateur ≡ depth du compile (0 à la prop, +1 par niveau)
  const mkChain = (mk, leaf, levels) => { let v = leaf; for (let i = 0; i < levels; i++) v = mk(v); return v; };
  // {mk, leaf, feeds} : la FEUILLE choisit la CLASSE du fold (const → evalConst ;
  // F(0) → foldToCol/operand ; lastBar → foldOrResidue résidu) et le CÔTÉ de la
  // récursion (a ET b de mod — les deux depth+1 comptent)
  const CTORS = {
    modConstB: { mk: (v) => MOD('+', C(1), v), leaf: C(7) },
    modConstA: { mk: (v) => MOD('+', v, C(1)), leaf: C(7) },
    modFoldB: { mk: (v) => MOD('+', F(0), v), leaf: C(7), feeds: 1 },
    modFoldA: { mk: (v) => MOD('+', v, F(0)), leaf: C(7), feeds: 1 },
    modResB: { mk: (v) => MOD('+', LASTBAR, v), leaf: C(7) },
    modResA: { mk: (v) => MOD('+', v, LASTBAR), leaf: C(7) },
    negConst: { mk: (v) => NEG(v), leaf: C(7) },
    negRes: { mk: (v) => NEG(v), leaf: LASTBAR },
    negFold: { mk: (v) => NEG(v), leaf: F(0), feeds: 1 },
    pairB: { mk: (v) => ({ p: 'pair', a: C(0), b: v }), leaf: C(7) },
    pairA: { mk: (v) => ({ p: 'pair', a: v, b: C(0) }), leaf: C(7) },
    gen: { mk: (v) => ({ p: 'gen', g: 'noise', args: [v] }), leaf: C(7) },
    // fmt SORT de la boucle homogène depuis V0-r1 : fmt-in-fmt = arg non scalaire
    // (interdit par CONTENU — crasher au pack) ; sa borne de profondeur se teste
    // ci-dessous avec un root fmt + mod-chaîne scalaire dessous (même parité +1)
  };
  for (const [name, { mk, leaf, feeds = 0 }] of Object.entries(CTORS)) {
    // LÉGAL : feuille à depth exactement SCENE_VALUE_DEPTH_MAX (validée PUIS compilée)
    const legal = mkPlan({ feeds, nodes: [mkNode({ size: mkChain(mk, leaf, SCENE_VALUE_DEPTH_MAX) })] });
    assert.equal(validateScenePlanShape(legal, feeds).ok, true, `${name} : chaîne à la borne rejetée par la FORME ?`);
    compileDrawProgram(legal); // ne jette pas — borne exacte légale
    // FORGE : un niveau de trop (le validateur la rejette ; compile = défense fail-closed)
    const forged = mkPlan({ feeds, nodes: [mkNode({ size: mkChain(mk, leaf, SCENE_VALUE_DEPTH_MAX + 1) })] });
    assert.equal(validateScenePlanShape(forged, feeds).ok, false);
    assert.throws(() => compileDrawProgram(forged), /valeur trop profonde/, `${name} : cap+1`);
  }
  // fmt : +1 au root, chaîne SCALAIRE dessous — borne exacte puis cap+1
  // (porté au CONTENT d'un text depuis V1 : fmt à une racine scalaire = hors classe)
  const fmtLegal = mkPlan({ feeds: 0, nodes: [mkNode({ content: { p: 'fmt', f: 'cat', args: [mkChain(CTORS.modConstB.mk, C(7), SCENE_VALUE_DEPTH_MAX - 1)] } }, { t: 'text' })] });
  assert.equal(validateScenePlanShape(fmtLegal, 0).ok, true, 'fmt : chaîne à la borne rejetée par la FORME ?');
  compileDrawProgram(fmtLegal);
  const fmtForged = mkPlan({ feeds: 0, nodes: [mkNode({ content: { p: 'fmt', f: 'cat', args: [mkChain(CTORS.modConstB.mk, C(7), SCENE_VALUE_DEPTH_MAX)] } }, { t: 'text' })] });
  assert.equal(validateScenePlanShape(fmtForged, 0).ok, false);
  assert.throws(() => compileDrawProgram(fmtForged), /valeur trop profonde/, 'fmt : cap+1');
  // key/when démarrent à depth 0 EUX AUSSI (résolution alignée sur les props)
  const keyChain = mkChain(CTORS.modConstB.mk, C(7), SCENE_VALUE_DEPTH_MAX);
  const legalKW = mkPlan({ feeds: 0, nodes: [mkNode({}, { key: keyChain, when: keyChain })] });
  assert.equal(validateScenePlanShape(legalKW, 0).ok, true);
  compileDrawProgram(legalKW); // borne exacte légale en position key/when
  // constructeurs interdits d'imbrication à la FORME (anchor/coord/per) : la défense
  // compile tient quand même sur une forge profonde — message PROPRE, jamais un débordement de pile
  const FORGE_ONLY = {
    anchor: (v) => ({ p: 'anchor', base: v, dxPx: 0 }),
    coord: (v) => ({ p: 'coord', x: null, y: v, space: 'neutral' }),
    coordX: (v) => ({ p: 'coord', x: v, y: C(0), space: 'neutral' }), // récursion côté x aussi
    per: (v) => ({ p: 'per', vals: [v] }),
  };
  for (const [name, mk] of Object.entries(FORGE_ONLY)) {
    const forged = mkPlan({ feeds: 0, nodes: [mkNode({ size: mkChain(mk, C(7), SCENE_VALUE_DEPTH_MAX + 8) }, { t: 'repeat', count: 1 })] });
    // fail-closed PROPRE requis (jamais un débordement de pile) — la forge per tombe
    // désormais sur le check per/repeat (amendement T3.c) AVANT la garde de profondeur
    assert.throws(() => compileDrawProgram(forged), /valeur trop profonde|per hors repeat|per .* rangées/, `${name} : forge profonde`);
  }
});

// ── M2 — spéciaux IEEE : na, ±Inf, -0, signes de % ─────────────────────────

test('M2 IEEE : na propage, /0 → ±Inf, %0 → NaN — TOUS null à l\'encodage (règle totale)', () => {
  const n = 4;
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({
      size: MOD('/', C(1), MOD('-', F(0), F(0))), // 1/(x−x) = 1/0 = +Inf (x fini) ; NaN si x na
      w: MOD('%', F(0), C(0)), // x % 0 = NaN
      h: MOD('+', C(null), F(0)), // na + x = NaN
    })],
  });
  const prog = compileValid(plan);
  const feeds = [Float64Array.from([2, -3, NaN, 0.5])];
  const scene = materializeDrawScene(prog, feeds, n);
  const nd = prog.nodes[0];
  const size = colOf(scene, nd.props.size), w = colOf(scene, nd.props.w), h = colOf(scene, nd.props.h);
  assert.equal(size[0], Infinity);
  assert.ok(Number.isNaN(w[1]));
  assert.ok(Number.isNaN(h[2]));
  const dec = JSON.parse(encodeDrawList(scene));
  const sizeCol = dec.cols[nd.props.size.c], wCol = dec.cols[nd.props.w.c], hCol = dec.cols[nd.props.h.c];
  assert.deepEqual(sizeCol, [null, null, null, null]); // ±Inf → null partout (dont NaN de la barre na)
  assert.deepEqual(wCol, [null, null, null, null]);
  assert.deepEqual(hCol, [null, null, null, null]);
});

test('M2 IEEE : signes de % (≡ det_fmod), fractionnaire, Inf en dividende', () => {
  const cases = [
    [5, 3, 5 % 3], [-5, 3, -5 % 3], [5, -3, 5 % -3], [-5, -3, -5 % -3],
    [5.5, 2, 5.5 % 2], [1e308, 7, 1e308 % 7],
  ];
  const n = cases.length;
  const plan = mkPlan({ feeds: 2, nodes: [mkNode({ size: MOD('%', F(0), F(1)) })] });
  const prog = compileValid(plan);
  const a = Float64Array.from(cases.map((c) => c[0]));
  const b = Float64Array.from(cases.map((c) => c[1]));
  const scene = materializeDrawScene(prog, [a, b], n);
  const col = colOf(scene, prog.nodes[0].props.size);
  for (let i = 0; i < n; i++) assert.ok(Object.is(col[i], cases[i][2]), `%@${i} : ${col[i]} ≠ ${cases[i][2]}`);
  // Inf % k = NaN → null à l'encodage
  const scene2 = materializeDrawScene(prog, [Float64Array.from([Infinity]), Float64Array.from([2])], 1);
  assert.equal(JSON.parse(encodeDrawList(scene2)).cols[prog.nodes[0].props.size.c][0], null);
});

test('M2 IEEE : -0 — neg(0) vaut -0 en colonne, s\'encode « 0 » (JCS)', () => {
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ size: NEG(F(0)) })] });
  const prog = compileValid(plan);
  const scene = materializeDrawScene(prog, [Float64Array.from([0, 5])], 2);
  const col = colOf(scene, prog.nodes[0].props.size);
  assert.ok(Object.is(col[0], -0), 'la colonne porte -0 (IEEE vrai neg)');
  const enc = encodeDrawList(scene);
  assert.ok(!enc.includes('-0'), `l'encodage ne porte jamais -0 : ${enc.slice(0, 120)}…`);
  assert.equal(JSON.parse(enc).cols[prog.nodes[0].props.size.c][0], 0);
  // fold const : neg(const 0) → num -0 → encodé 0 aussi (au template)
  const plan2 = mkPlan({ feeds: 0, nodes: [mkNode({ size: NEG(C(0)) })] });
  const prog2 = compileValid(plan2);
  const scene2 = materializeDrawScene(prog2, [], 0);
  assert.ok(Object.is(prog2.nodes[0].props.size.v, -0));
  assert.ok(!encodeDrawList(scene2).includes('-0'));
});

// ── M3 — advance ≡ full (l'ABSOLU [DiffAbsolute], octet à octet) ────────────

/** matrice de programmes × motifs d'avance : les octets de l'advance DOIVENT égaler la
 * matérialisation pleine au même n. Couvre les taints usesN (lastBar/isLast). */
test('M3 advance ≡ full : programmes × motifs (+1×k, saut, no-op) — octets identiques', () => {
  const programs = [
    ['col pur', mkPlan({ feeds: 1, nodes: [mkNode({ size: MOD('*', F(0), C(2)) })] })],
    ['ramp bar', mkPlan({ feeds: 1, nodes: [mkNode({ size: MOD('+', BAR(-3), F(0)) })] })],
    ['isLast nu (when)', mkPlan({ feeds: 1, nodes: [mkNode({ size: F(0) }, { when: ISLAST })] })],
    ['isLast en arithmétique (résidu)', mkPlan({ feeds: 1, nodes: [mkNode({ w: MOD('*', ISLAST, F(0)) })] })],
    ['lastBar résidu', mkPlan({ feeds: 1, nodes: [mkNode({ size: F(0), r: MOD('-', LASTBAR, C(1)) })] })],
    ['lastBar × col (résidu)', mkPlan({ feeds: 1, nodes: [mkNode({ h: MOD('-', F(0), LASTBAR) })] })],
    ['fmt à arg col', mkPlan({ feeds: 1, nodes: [mkNode({ content: { p: 'fmt', f: 'price', args: [F(0)] } }, { t: 'text' })] })],
    ['per + repeat', mkPlan({ feeds: 1, nodes: [{ t: 'repeat', parent: -1, key: null, when: null, count: 3, props: {} }, mkNode({ size: { p: 'per', vals: [C(1), C(2), C(3)] }, w: F(0) }, { parent: 0 })] })],
    ['chaîne profonde', mkPlan({ feeds: 2, nodes: [mkNode({ size: MOD('%', MOD('*', MOD('+', F(0), F(1)), BAR(0)), MOD('+', C(7), ISLAST)) })] })],
  ];
  const nFinal = 13;
  for (const [name, plan] of programs) {
    const prog = compileValid(plan);
    const feedsAll = lcgFeeds(plan.feeds, nFinal);
    const full = encodeDrawList(materializeDrawScene(prog, feedsAll, nFinal));
    // motif +1 : 1 barre à la fois depuis 3
    {
      const scene = materializeDrawScene(prog, feedsAll.map((c) => c.subarray(0, 3)), 3);
      for (let k = 4; k <= nFinal; k++) advanceDrawScene(scene, feedsAll.map((c) => c.subarray(0, k)), k);
      assert.equal(encodeDrawList(scene), full, `${name} : +1×k ≠ full`);
    }
    // motif saut : 0 → 2 → 13
    {
      const scene = materializeDrawScene(prog, feedsAll.map((c) => c.subarray(0, 0)), 0);
      advanceDrawScene(scene, feedsAll.map((c) => c.subarray(0, 2)), 2);
      advanceDrawScene(scene, feedsAll, nFinal);
      assert.equal(encodeDrawList(scene), full, `${name} : saut ≠ full`);
    }
    // motif no-op : advance à n identique = octets stables — ET les feeds sont RE-LIÉS
    // même à n2 == n (purge A-F2 r1 : une croissance mémoire WASM d'un AUTRE sink
    // invalide toutes les vues readSinks sans barre neuve — le no-op est le rebind)
    {
      const scene = materializeDrawScene(prog, feedsAll, nFinal);
      const fresh = feedsAll.map((c) => Float64Array.from(c));
      advanceDrawScene(scene, fresh, nFinal);
      for (let k = 0; k < plan.feeds; k++) assert.equal(scene.cols[k], fresh[k], `${name} : le no-op RE-LIE le feed ${k} (vue fraîche)`);
      assert.equal(encodeDrawList(scene), full, `${name} : no-op a bougé les octets`);
    }
  }
});

test('M3 n-dépendance : l\'ancienne dernière barre PERD son drapeau isLast à l\'advance (résidu, zéro recompute)', () => {
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ w: MOD('*', ISLAST, C(1)) })] });
  const prog = compileValid(plan);
  assert.equal(prog.steps.length, 0, 'isLast ne coûte AUCUNE étape de colonne');
  const feeds5 = lcgFeeds(1, 5);
  const scene = materializeDrawScene(prog, feeds5.map((c) => c.subarray(0, 4)), 4);
  const w = prog.nodes[0].props.w;
  assert.equal(evalScalarPV(w, scene, 3), 1, 'barre 3 = dernière à n=4');
  advanceDrawScene(scene, feeds5, 5);
  assert.equal(evalScalarPV(w, scene, 3), 0, 'barre 3 n\'est PLUS dernière à n=5');
  assert.equal(evalScalarPV(w, scene, 4), 1);
});

// ── M4 — zéro-copie / zéro-alloc ────────────────────────────────────────────

test('M4 : feeds zéro-copie (identité), advance re-lie, dérivées grow-only stables sous capacité', () => {
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ size: MOD('*', F(0), C(2)) })] });
  const prog = compileValid(plan);
  const f4 = lcgFeeds(1, 4);
  const scene = materializeDrawScene(prog, f4, 4);
  assert.equal(scene.cols[0], f4[0], 'cols[0] EST le tableau passé — jamais copié');
  const derived = colOf(scene, prog.nodes[0].props.size);
  // advance sous capacité (pow2 ≥ 4 = 8) : MÊME buffer dérivé, feed RE-LIÉ (nouvel objet)
  const f6 = lcgFeeds(1, 6);
  advanceDrawScene(scene, f6, 6);
  assert.equal(scene.cols[0], f6[0], 'advance re-lie le feed (vues WASM invalidées à la croissance)');
  assert.equal(colOf(scene, prog.nodes[0].props.size), derived, 'zéro-alloc : buffer dérivé identique sous capacité');
  // croissance au-delà : nouveau buffer, préfixe préservé (octets ≡ full — M3 le prouve aussi)
  const f20 = lcgFeeds(1, 20);
  advanceDrawScene(scene, f20, 20);
  assert.notEqual(colOf(scene, prog.nodes[0].props.size), derived);
  const full = materializeDrawScene(prog, f20, 20);
  assert.equal(encodeDrawList(scene), encodeDrawList(full));
});

test('M4b : advance à la capacité EXACTE — même buffer (la borne ne re-alloue pas)', () => {
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ size: MOD('*', F(0), C(2)) })] });
  const prog = compileValid(plan);
  const f8 = lcgFeeds(1, 8);
  const scene = materializeDrawScene(prog, f8.map((c) => c.subarray(0, 5)), 5); // capacité pow2 = 8
  const buf = colOf(scene, prog.nodes[0].props.size);
  assert.equal(buf.length, 8);
  advanceDrawScene(scene, f8, 8); // n2 == capacité : PAS de croissance
  assert.equal(colOf(scene, prog.nodes[0].props.size), buf, 'n2 == length : aucune ré-allocation');
  assert.equal(encodeDrawList(scene), encodeDrawList(materializeDrawScene(prog, f8, 8)));
});

// ── M5 — CSE (partage des colonnes dérivées) ────────────────────────────────

test('M5 CSE : même sous-arbre ⇒ même colonne (intra-nœud, inter-nœuds, when/key) ; dx distincts ⇒ colonnes distinctes', () => {
  const twice = MOD('*', F(0), C(2));
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      mkNode({ size: twice, w: MOD('*', F(0), C(2)) }, { when: MOD('*', F(0), C(2)) }),
      mkNode({ h: MOD('*', F(0), C(2)), size: MOD('+', BAR(1), C(0)), w: MOD('+', BAR(2), C(0)) }),
    ],
  });
  const prog = compileValid(plan);
  const n0 = prog.nodes[0], n1 = prog.nodes[1];
  assert.equal(n0.props.size.c, n0.props.w.c, 'intra-nœud');
  assert.equal(n0.props.size.c, n0.when.c, 'prop ⇄ when');
  assert.equal(n0.props.size.c, n1.props.h.c, 'inter-nœuds');
  assert.notEqual(n1.props.size.c, n1.props.w.c, 'ramps dx 1 ≠ 2 : colonnes DISTINCTES');
  // compte exact : close*2, ramp1, ramp2 (les +0 foldent sur la ramp… non : (+ B1 #0) est
  // UNE étape bin — 2 arbres distincts) ⇒ dérivées = 1 (×2) + 2 (ramps) + 2 (+0) = 5
  assert.equal(prog.colCount - prog.feeds, 5, `dérivées attendues 5, reçu ${prog.colCount - prog.feeds}`);
});

test('M5c CSE : OPS distinctes sur les MÊMES opérandes ⇒ colonnes distinctes (le discriminant d\'op de la clé — purge A-F1 r1)', () => {
  // h+l / h-l (le mid/range réel d'une bougie) : même paire d'opérandes, ops différentes —
  // une clé CSE qui perd l'op fusionnerait diff dans sum (valeurs FAUSSES en silence)
  const plan = mkPlan({
    feeds: 2,
    nodes: [mkNode({ size: MOD('+', F(0), F(1)), w: MOD('-', F(0), F(1)), h: MOD('*', F(0), F(1)), r: MOD('/', F(0), F(1)), glow: MOD('%', F(0), F(1)) })],
  });
  const { scene, feeds, prog } = matValid(plan, 5);
  const nd = prog.nodes[0];
  const cols = [nd.props.size, nd.props.w, nd.props.h, nd.props.r, nd.props.glow].map((v) => v.c);
  assert.equal(new Set(cols).size, 5, 'les 5 ops donnent 5 colonnes DISTINCTES');
  for (let i = 0; i < 5; i++) {
    const a = feeds[0][i], b = feeds[1][i];
    assert.ok(Object.is(colOf(scene, nd.props.size)[i], a + b));
    assert.ok(Object.is(colOf(scene, nd.props.w)[i], a - b), 'diff ≠ sum (le survivant qu\'aurait laissé une clé sans op)');
    assert.ok(Object.is(colOf(scene, nd.props.h)[i], a * b));
    assert.ok(Object.is(colOf(scene, nd.props.r)[i], a / b));
    assert.ok(Object.is(colOf(scene, nd.props.glow)[i], a % b));
  }
});

test('M5b CSE : consts DISTINCTES ⇒ colonnes distinctes (la clé porte la VALEUR), na-const keyé à part', () => {
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({ size: MOD('*', F(0), C(2)), w: MOD('*', F(0), C(3)), h: MOD('*', F(0), C(null)) })],
  });
  const { scene, feeds, prog } = matValid(plan, 4);
  const nd = prog.nodes[0];
  assert.notEqual(nd.props.size.c, nd.props.w.c, 'C(2) ≠ C(3) : jamais la même colonne');
  assert.notEqual(nd.props.size.c, nd.props.h.c, 'C(na) keyée à part');
  for (let i = 0; i < 4; i++) {
    assert.ok(Object.is(colOf(scene, nd.props.size)[i], feeds[0][i] * 2));
    assert.ok(Object.is(colOf(scene, nd.props.w)[i], feeds[0][i] * 3));
    assert.ok(Number.isNaN(colOf(scene, nd.props.h)[i]));
  }
});

// ── M6 — canonicité de l'encodage ───────────────────────────────────────────

test('M6 : ordre d\'insertion des props SANS effet — mêmes octets (frontière canonique)', () => {
  const propsAB = { size: MOD('*', F(0), C(2)), w: MOD('+', F(0), C(1)) };
  const propsBA = { w: MOD('+', F(0), C(1)), size: MOD('*', F(0), C(2)) };
  const mk = (props) => mkPlan({ feeds: 1, nodes: [mkNode(props)] });
  const n = 6;
  const feeds = () => lcgFeeds(1, n);
  const encA = encodeDrawList(materializeDrawScene(compileValid(mk(propsAB)), feeds(), n));
  const encB = encodeDrawList(materializeDrawScene(compileValid(mk(propsBA)), feeds(), n));
  assert.equal(encA, encB, 'l\'allocation des colonnes doit être insertion-indépendante (tri des clés)');
});

test('M6 : encodage — clés triées, fixpoint JSON, unicode préservé, version en tête d\'objet', () => {
  // T6 : un contrôle (U+0000) ne franchit plus la FRONTIÈRE (planStrViolation) — le plan
  // VALIDÉ porte de l'unicode LÉGAL exotique (accent, astral, RTL naturel, guillemet/
  // backslash) ; la préservation d'un CONTRÔLE par l'encodeur générique est pinnée en
  // DIRECT plus bas (la politique vit à la frontière, jamais dans l'encodeur).
  const HOT = 'é🎯"\\fin — سلام';
  // purge A r1 (historique) : `size` de text ÉTAIT une position statique du pack —
  // ROUVERTE per-instance à T6R.b b3 ; le feed de la fixture voyage par `glow`
  // (position légale des deux mondes, même tri JCS content<fill<glow — record B-r1 O-1)
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: HOT }, fill: { p: 'token', t: 'up' }, glow: F(0) }, { t: 'text' })],
  });
  const { scene } = matValid(plan, 3);
  const enc = encodeDrawList(scene);
  const dec = JSON.parse(enc);
  assert.equal(dec.v, DRAW_LIST_VER);
  assert.equal(dec.plan, 'scene-plan-v1');
  assert.equal(dec.nodes[0].props.content.v, HOT);
  const raw = mkPlan({ feeds: 0, nodes: [mkNode({ content: { p: 'str', v: 'a\u0000b' } }, { t: 'text' })] });
  const encRaw = encodeDrawList(materializeDrawScene(compileDrawProgram(raw), [], 0));
  assert.equal(JSON.parse(encRaw).nodes[0].props.content.v, 'a\u0000b', 'encodeur : U+0000 préservé au round-trip (pin direct, sans validateur)');
  // fixpoint : parse ∘ encode re-sérialisé en JCS local du test = mêmes octets
  const jcsRef = (x) => {
    if (x === null) return 'null';
    if (typeof x === 'boolean') return x ? 'true' : 'false';
    if (typeof x === 'number') return Object.is(x, -0) ? '0' : String(x);
    if (typeof x === 'string') return JSON.stringify(x);
    if (Array.isArray(x)) return '[' + x.map(jcsRef).join(',') + ']';
    const keys = Object.keys(x).filter((k) => x[k] !== undefined).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + jcsRef(x[k])).join(',') + '}';
  };
  assert.equal(jcsRef(dec), enc, 'fixpoint JCS (référence indépendante du test)');
  // clés du top-level en ordre trié dans les octets
  const topKeys = [...enc.matchAll(/"(ambient|budgets|cols|events|feeds|lastBar|n|nodes|plan|pools|v)":/g)].map((m) => m[1]);
  assert.deepEqual(topKeys.slice(0, 4), ['ambient', 'budgets', 'cols', 'events']);
});

test('M6b : tri JCS ADVERSARIAL — clés insérées en ordre inverse, l\'encodage les trie (signe du comparateur)', () => {
  // 8 props insérées en ordre STRICTEMENT DÉCROISSANT : tout affaiblissement du
  // comparateur (signe perdu, 0 pour a<b) laisse au moins une paire inversée.
  // (clés du MODÈLE dot — T6 ferme les clés de props ; multi-caractères, SANS collision
  // avec les clés internes des DrawPV — « r »/« v »/« op »…)
  const names = ['width', 'stroke', 'rotate', 'opacity', 'life', 'glow', 'fill', 'color'];
  const rev = [...names].sort((a, b) => (a < b ? 1 : -1));
  const props = {};
  for (const k of rev) props[k] = C(names.indexOf(k) + 1);
  const plan = mkPlan({ feeds: 0, nodes: [mkNode(props)] });
  const enc = encodeDrawList(materializeDrawScene(compileValid(plan), [], 0));
  const sorted = [...names].sort((a, b) => (a < b ? -1 : 1));
  let last = -1;
  for (const k of sorted) {
    const at = enc.indexOf(`"${k}":`);
    assert.ok(at > last, `« ${k} » hors d'ordre dans les octets (comparateur JCS affaibli ?)`);
    last = at;
  }
});

test('M6 : déterminisme — deux matérialisations fraîches ⇒ octets identiques', () => {
  const plan = mkPlan({
    feeds: 2,
    nodes: [
      mkNode({ at: { p: 'coord', x: BAR(0), y: F(0), space: 'data' }, size: MOD('+', F(1), C(1)) }),
      mkNode({ glow: { p: 'gen', g: 'throb', args: [C(0.4)] } }),
    ],
  });
  const a = encodeDrawList(matValid(plan, 11).scene);
  const b = encodeDrawList(matValid(plan, 11).scene);
  assert.equal(a, b);
});

// ── M7 — fmt.* épinglé v1 (matrice exhaustive du catalogue) ─────────────────

test('M7 fmt.num : shortest round-trip / digits clampés / na / -0 / non-finis', () => {
  assert.equal(evalFmt('num', [0.1]), '0.1');
  assert.equal(evalFmt('num', [-0]), '0');
  assert.equal(evalFmt('num', [1e21]), '1e+21'); // ECMA Number::toString
  assert.equal(evalFmt('num', [-2.5]), '-2.5');
  assert.equal(evalFmt('num', [null]), 'na');
  assert.equal(evalFmt('num', [NaN]), 'na');
  assert.equal(evalFmt('num', [Infinity]), 'na');
  assert.equal(evalFmt('num', [3.14159, 2]), '3.14');
  assert.equal(evalFmt('num', [3.14159, 0]), '3');
  assert.equal(evalFmt('num', [1.5, 2.9]), '1.50', 'digits fractionnaire TRONQUÉ (2.9 → 2)');
  assert.equal(evalFmt('num', [1.5, -3]), '2', 'digits négatif clampé 0 (toFixed(0) arrondit)');
  assert.equal(evalFmt('num', [1 / 3, 25]), (1 / 3).toFixed(20), 'digits > 20 clampé 20');
  assert.equal(evalFmt('num', [2, null]), '2', 'digits na → shortest');
  assert.equal(evalFmt('num', [null, 2]), 'na', 'na AVEC digits → na (jamais null.toFixed)');
  assert.equal(evalFmt('num', [Infinity, 2]), 'na');
});

test('M7 fmt.price / fmt.pct : épinglés toFixed', () => {
  assert.equal(evalFmt('price', [1234.5]), '1234.50');
  assert.equal(evalFmt('price', [-0.005]), (-0.005).toFixed(2)); // la sémantique EXACTE de toFixed (spec)
  assert.equal(evalFmt('price', [null]), 'na');
  assert.equal(evalFmt('pct', [0.05123]), '5.1%');
  assert.equal(evalFmt('pct', [-0.5]), '-50.0%');
  assert.equal(evalFmt('pct', [-0]), '0.0%');
  assert.equal(evalFmt('pct', [3]), '300.0%');
  assert.equal(evalFmt('pct', [NaN]), 'na');
});

test('M7 fmt.time : UTC épinglé, motif par défaut, jetons, bissextile, bornes Date', () => {
  assert.equal(evalFmt('time', [0]), '1970-01-01 00:00');
  assert.equal(evalFmt('time', [Date.UTC(2026, 6, 16, 9, 5, 7)]), '2026-07-16 09:05');
  assert.equal(evalFmt('time', [Date.UTC(2024, 1, 29, 23, 59, 59), 'YYYY-MM-DD HH:mm:ss']), '2024-02-29 23:59:59');
  assert.equal(evalFmt('time', [Date.UTC(999, 0, 1), 'YYYY']), '0999', 'année < 1000 paddée à 4');
  assert.equal(evalFmt('time', [Date.UTC(2026, 6, 16), 'HH:mm|DD']), '00:00|16', 'littéraux hors-jeton verbatim');
  assert.equal(evalFmt('time', [8.65e15]), 'na', 'epoch hors bornes Date → na');
  assert.equal(evalFmt('time', [null]), 'na');
});

test('M7 fmt.cat : concaténation — nombres en shortest, strings verbatim, null → na', () => {
  assert.equal(evalFmt('cat', ['p=', 42.5, null, '!']), 'p=42.5na!');
  assert.equal(evalFmt('cat', [-0]), '0');
  assert.equal(evalFmt('cat', []), '');
  assert.equal(evalFmt('cat', [Infinity, ' x']), 'na x');
});

test('M7b fmt.time : composante = 10 (frontière EXACTE du padding 2 chiffres)', () => {
  assert.equal(evalFmt('time', [Date.UTC(2026, 9, 10, 10, 10, 10), 'YYYY-MM-DD HH:mm:ss']), '2026-10-10 10:10:10');
  assert.equal(evalFmt('time', [Date.UTC(2026, 9, 9, 9, 9, 9), 'MM DD HH mm ss']), '10 09 09 09 09', 'mois 10 (index 9) vs padding des 9');
});

test('M7c encode : une valeur de TEMPLATE non finie (forge) jette proprement — jamais du JSON invalide', () => {
  // le validateur borne dur/dxPx à isNum (finis) — la forge contourne : la garde jcs
  // est la DERNIÈRE ligne (sinon String(Infinity) = « Infinity » = JSON corrompu)
  const forged = mkPlan({ feeds: 0, nodes: [mkNode({ over: { p: 'dur', ms: Infinity } })] });
  assert.equal(validateScenePlanShape(forged, 0).ok, false, 'la forme rejette dur non fini');
  const scene = materializeDrawScene(compileDrawProgram(forged), [], 0);
  assert.throws(() => encodeDrawList(scene), /nombre non fini/);
});

test('M7 fmt : anti-dérive T6 — CHAQUE nom du catalogue clos est IMPLÉMENTÉ (jamais le bras na)', () => {
  // SCENE_FMT_NAMES (canvas.ts) ferme le validateur ; le switch d'evalFmt est une COPIE
  // INDÉPENDANTE — ce pin les rive : un nom admis à la frontière rend TOUJOURS un format
  // réel (un nom du catalogue qui tomberait sur default/'na' = dérive entre les deux tables)
  const rendered = {};
  for (const f of SCENE_FMT_NAMES) rendered[f] = evalFmt(f, [1]);
  // U-D1.d : `meas` rejoint le catalogue clos. Sous cette sonde à UN argument il rend la
  // valeur NUE (« 1 ») — son symbole est le 2ᵉ arg épinglé, que le producteur matérialise
  // depuis le tag ; c'est bien un format RÉEL, pas le bras na que ce pin traque.
  assert.deepEqual(rendered, { num: '1', price: '1.00', pct: '100.0%', time: '1970-01-01 00:00', cat: '1', meas: '1' });
});

test('M7 fmt : nom INCONNU — catalogue CLOS T6 (forge au validateur), routine TOTALE (na, jamais un throw)', () => {
  // FLIP T6 (ruling owner 2026-07-16) : l'as-built T2 « nom ouvert ≡ cat » (fmt.p2) est
  // refermé — SCENE_FMT_NAMES forge le nom à la frontière ; evalFmt reste TOTALE mais
  // rend 'na' mort-visible (plus le cat-neutre qui maquillait l'inconnu en valeur).
  assert.equal(evalFmt('p2', [42.5]), 'na', 'inconnu → na (plus cat-neutre)');
  assert.equal(evalFmt('nope', [1, ' u']), 'na');
  assert.equal(evalFmt('nope', [null]), 'na');
  const open = mkPlan({ feeds: 0, nodes: [mkNode({ content: { p: 'fmt', f: 'p2', args: [C(3)] } }, { t: 'text' })] });
  const v = validateScenePlanShape(open, 0);
  assert.equal(v.ok, false, 'fmt.p2 forge à la frontière du plan');
  assert.match(v.error, /fmt : nom « p2 » hors catalogue/);
  const prog = compileDrawProgram(open); // la compile reste TOTALE (défense en profondeur : jamais un throw)
  assert.deepEqual(prog.nodes[0].props.content, { r: 'fmt', f: 'p2', args: [{ r: 'num', v: 3 }] });
});

// ── M8 — défenses fail-closed (frontières que la forme ne porte pas) ────────

test('M8 : feeds — compte ≠ plan.feeds, colonne trop courte (index 0 ET 1), n invalide', () => {
  const plan = mkPlan({ feeds: 2, nodes: [mkNode({ size: F(0), w: F(1) })] });
  const prog = compileValid(plan);
  assert.throws(() => materializeDrawScene(prog, [new Float64Array(4)], 4), /colonnes feed ≠ plan\.feeds/);
  assert.throws(() => materializeDrawScene(prog, [new Float64Array(4), new Float64Array(3)], 4), /feed\[1\] : 3 barres < n \(4\)/);
  assert.throws(() => materializeDrawScene(prog, [new Float64Array(3), new Float64Array(4)], 4), /feed\[0\] : 3 barres < n \(4\)/, 'la PREMIÈRE colonne est vérifiée aussi (borne k=0)');
  assert.throws(() => materializeDrawScene(prog, [new Float64Array(4), new Float64Array(4)], -1), /n invalide/);
  assert.throws(() => materializeDrawScene(prog, [new Float64Array(4), new Float64Array(4)], 2.5), /n invalide/);
  const scene = materializeDrawScene(prog, [new Float64Array(4), new Float64Array(4)], 4);
  assert.throws(() => advanceDrawScene(scene, [new Float64Array(3), new Float64Array(3)], 3), /advance : n2 \(3\) < n \(4\)/);
});

test('M8 : per/count — per sans count, per.len ≠ count (forge shape-valide) ; version inconnue', () => {
  // T6 : la FORME attrape désormais ces forges (per ssi rangées ≥ 2, len ≡ produit exact —
  // miroir dataBoundary) — la défense COMPILE reste pinnée en DIRECT (défense en profondeur,
  // la classe exacte qu'un pack altéré porte si un chemin contournait le validateur)
  const p1 = mkPlan({ feeds: 0, nodes: [mkNode({ size: { p: 'per', vals: [C(1), C(2)] } })] });
  const v1 = validateScenePlanShape(p1, 0);
  assert.equal(v1.ok, false, 'T6 : per hors dé-roulage forge à la frontière');
  assert.match(v1.error, /per : hors contexte per-instance/);
  assert.throws(() => compileDrawProgram(p1), /per hors repeat/);
  const rep = (count, child) => [{ t: 'repeat', parent: -1, key: null, when: null, count, props: {} }, { ...child, parent: 0 }];
  const p2 = mkPlan({ feeds: 0, nodes: rep(3, mkNode({ size: { p: 'per', vals: [C(1), C(2)] } })) });
  const v2 = validateScenePlanShape(p2, 0);
  assert.equal(v2.ok, false);
  assert.match(v2.error, /per : 2 vals ≠ 3 rangées/);
  assert.throws(() => compileDrawProgram(p2), /per 2 vals ≠ rangées de repeat 3/);
  const p2b = mkPlan({ feeds: 0, nodes: rep(3, mkNode({ size: { p: 'per', vals: [C(1), C(2), C(3), C(4)] } })) });
  const v2b = validateScenePlanShape(p2b, 0);
  assert.equal(v2b.ok, false, 'bilatéral');
  assert.match(v2b.error, /per : 4 vals ≠ 3 rangées/);
  assert.throws(() => compileDrawProgram(p2b), /per 4 vals ≠ rangées de repeat 3/, 'bilatéral');
  // per NICHÉ (coord.y — la position as-built) : vérifié aussi, et le cas LÉGAL compile
  const p3 = mkPlan({ feeds: 0, nodes: rep(2, mkNode({ at: { p: 'coord', x: C(0), y: { p: 'per', vals: [C(1)] }, space: 'neutral' } })) });
  const v3 = validateScenePlanShape(p3, 0);
  assert.equal(v3.ok, false, 'niché dans coord : vu par la forme');
  assert.match(v3.error, /per : 1 vals ≠ 2 rangées/);
  assert.throws(() => compileDrawProgram(p3), /per 1 vals ≠ rangées de repeat 2/, 'niché dans coord : vu');
  const ok = mkPlan({ feeds: 0, nodes: rep(2, mkNode({ at: { p: 'coord', x: C(0), y: { p: 'per', vals: [C(1), C(2)] }, space: 'neutral' } })) });
  assert.equal(validateScenePlanShape(ok, 0).ok, true);
  compileDrawProgram(ok); // légal
  const pv = mkPlan({ feeds: 0, nodes: [mkNode({})] });
  pv.v = 'scene-plan-v0'; // forge : contourne la validation (elle rejette) — défense compile
  assert.throws(() => compileDrawProgram(pv), /version de plan/);
});

test('M8c : cap de nœuds — 256 exact compile, forge 257 jette (défense compile, la forme rejette déjà)', () => {
  const mkN = (n) => mkPlan({ feeds: 0, nodes: Array.from({ length: n }, () => mkNode({ size: C(1) })) });
  const ok = mkN(MAX_SCENE_OPS);
  assert.equal(validateScenePlanShape(ok, 0).ok, true);
  assert.equal(compileDrawProgram(ok).nodes.length, MAX_SCENE_OPS);
  const forged = mkN(MAX_SCENE_OPS + 1);
  assert.equal(validateScenePlanShape(forged, 0).ok, false);
  assert.throws(() => compileDrawProgram(forged), /257 nœuds > 256/);
});

test('M8 : re-compte d\'instances template — LA BORNE EXACTE (4096 passe, 4097 jette)', () => {
  const at = () => ({ p: 'coord', x: C(0), y: C(1), space: 'neutral' });
  const mkBig = (total) => mkPlan({
    feeds: 0,
    nodes: [
      // V2 : repeat = TRIO fx seul (at = clé hors modèle) — le remplissage `at` ne va
      // qu'aux prims ; l'intention de M8 (borne du re-compte) est indépendante des props
      mkNode({ opacity: C(1) }, { t: 'repeat', count: 2000 }),
      mkNode({}, { t: 'repeat', count: total - 2001 }),
      mkNode({ at: at() }), // +1 (count null)
      mkNode({}, { t: 'repeat', count: 0 }), // +0 — count:0 COMPTE 0 (?? 1 seulement sur null)
    ],
  });
  const okPlan = mkBig(MAX_SCENE_INSTANCES);
  assert.equal(validateScenePlanShape(okPlan, 0).ok, true);
  assert.equal(compileDrawProgram(okPlan).templateInstances, MAX_SCENE_INSTANCES);
  // 4097 : T6 — les budgets MENTEURS ne sont PLUS shape-valides (le validateur re-compte,
  // miroir de finish()) ; la défense compile se teste en DIRECT (contournement du validateur)
  const over = mkBig(MAX_SCENE_INSTANCES + 1);
  over.budgets = { ops: 3, instances: MAX_SCENE_INSTANCES }; // mensonge : ops réel 4, instances re-compte ≠ claim
  const vOver = validateScenePlanShape(over, 0);
  assert.equal(vOver.ok, false, 'T6 : budgets menteurs forgés à la frontière');
  assert.match(vOver.error, /budgets .* ≠ re-compte/);
  // NB divergence CONSIGNÉE : templateInstances (compile) compte les repeat SANS enfants
  // (× count) — sur-compte fail-closed ; finish()/validateur comptent les PRIMS seules.
  assert.throws(() => compileDrawProgram(over), /4097 instances template > 4096/);
});

// ── M9 — évaluation scalaire partagée ───────────────────────────────────────

test('M9 evalScalarPV : col@i, bar@i, isLast@i, lastBar, na→null, contexte statique = na (T6R.a totale)', () => {
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ size: F(0), w: BAR(2) }, { when: ISLAST })] });
  const { scene, prog, feeds } = matValid(plan, 5);
  const nd = prog.nodes[0];
  assert.equal(evalScalarPV(nd.props.size, scene, 3), feeds[0][3]);
  assert.equal(evalScalarPV(nd.props.w, scene, 3), 5);
  assert.equal(evalScalarPV(nd.when, scene, 4), 1);
  assert.equal(evalScalarPV(nd.when, scene, 3), 0);
  // borne i = 0 (la première barre est LÉGALE — un « i < 1 » défensif faux la rejetterait)
  assert.equal(evalScalarPV(nd.props.size, scene, 0), feeds[0][0]);
  assert.equal(evalScalarPV(nd.props.w, scene, 0), 2);
  assert.equal(evalScalarPV(nd.when, scene, 0), 0);
  assert.equal(evalScalarPV({ r: 'lastBar' }, scene, -1), 4);
  assert.equal(evalScalarPV({ r: 'na' }, scene, -1), null);
  assert.equal(evalScalarPV({ r: 'num', v: 7 }, scene, -1), 7);
  // T6R.a — TOTALE : le contexte statique (i < 0) rend null (na mort-visible), JAMAIS un
  // throw au paint (la frontière staticPosPV producteur⇄validateur reste la ligne AVANT ;
  // ceci est la défense en profondeur, registre §6ter item 1)
  assert.equal(evalScalarPV(nd.props.size, scene, -1), null);
  assert.equal(evalScalarPV(nd.props.w, scene, -1), null);
  assert.equal(evalScalarPV(nd.when, scene, -1), null);
  // classe non scalaire (strate b / forge) : na aussi, à tout i (item 3 — garde valeur-kind)
  assert.equal(evalScalarPV({ r: 'screen', f: 'cx' }, scene, 2), null);
});

test('M9c T6R.a TOTALITÉ : matrice contexte-statique × classes forgées × col hors-plage × composites sur mort — jamais un throw, na mort-visible', () => {
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ size: F(0) })] });
  const { scene } = matValid(plan, 5);
  // résidus PROGRAM-side (r: — la forme que consomme l'évaluateur partagé ; les helpers
  // du fichier sont plan-side p:, compilés par matValid — ici on forge la forme compilée)
  const rCol = (c) => ({ r: 'col', c });
  const rBar = (dx) => ({ r: 'bar', dx });
  const rIsLast = { r: 'isLast' };
  const rNum = (v) => ({ r: 'num', v });
  const rMod = (op, a, b) => ({ r: 'mod', op, a, b });
  const rNeg = (a) => ({ r: 'neg', a });
  // 1) compositions au-dessus d'une feuille morte en contexte statique (mod/neg closent la mort)
  assert.equal(evalScalarPV(rMod('+', rCol(0), rNum(1)), scene, -1), null); // col mort sous mod
  assert.equal(evalScalarPV(rNeg(rBar(0)), scene, -1), null); // bar mort sous neg
  assert.equal(evalScalarPV(rMod('*', rIsLast, rNum(2)), scene, -1), null); // isLast mort sous mod
  // 2) classes NON SCALAIRES forgées (strate b / mauvaise classe) : na à TOUT i — la garde
  //    valeur-kind (§6ter item 3) ; l'ancien monde jetait « résidu non scalaire » au paint
  for (const forged of [
    { r: 'screen', f: 'cx' }, { r: 'self', f: 'opacity' }, { r: 'gen', g: 'ramp', args: [] },
    { r: 'per', vals: [rNum(1)] }, { r: 'pair', a: rNum(1), b: rNum(2) }, { r: 'token', t: 'up' },
    { r: 'str', v: 'x' }, { r: 'fmt', f: 'num', args: [] }, { r: 'nope' },
  ]) {
    for (const i of [-1, 0, 2]) assert.equal(evalScalarPV(forged, scene, i), null, `${forged.r}@${i}`);
  }
  // 2b) ±Inf DANS la colonne (LÉGAL — les kernels div du moteur émettent Inf) : na total
  //     (matrice de clôture r4 : la direction !isNaN du top-map :654 doit mourir ici)
  scene.cols[0][2] = Infinity;
  assert.equal(evalScalarPV(rCol(0), scene, 2), null, '+Inf en colonne → na');
  scene.cols[0][2] = -Infinity;
  assert.equal(evalScalarPV(rMod('+', rCol(0), rNum(1)), scene, 2), null, '−Inf sous mod → na');
  scene.cols[0][2] = 3;
  // 3) col FORGÉ hors-plage (c ≥ feeds) : na, pas un TypeError ; i hors-borne : na aussi
  assert.equal(evalScalarPV(rCol(99), scene, 2), null);
  assert.equal(evalScalarPV(rCol(0), scene, 999), null); // lecture OOB → undefined → non-fini → null
  // 4) un composite de morts reste mort (NaN − NaN = NaN → null, jamais un 0 « vivant »)
  assert.equal(evalScalarPV(rMod('-', rCol(99), rCol(99)), scene, 2), null);
  // 5) bornes vivantes intactes : i = 0 et i = lastBar restent servis exacts
  assert.equal(evalScalarPV(rBar(0), scene, 0), 0);
  assert.equal(evalScalarPV(rIsLast, scene, 4), 1);
});

test('M9b evalScalarPV : les 5 ops des résidus (valeurs IEEE exactes), na en FEUILLE (jamais une coercition null)', () => {
  const n = 6;
  const mkResidue = (op) => MOD(op, F(0), LASTBAR); // col ⊕ lastBar ⇒ résidu par construction
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({
      size: mkResidue('+'), w: mkResidue('-'), h: mkResidue('*'), r: mkResidue('/'), glow: mkResidue('%'),
      opacity: MOD('+', C(null), LASTBAR), // na feuille : NaN IEEE propage — null+5=5 serait le BUG de coercition
      trail: NEG(MOD('+', F(0), LASTBAR)), // neg de résidu
    })],
  });
  const { scene, feeds, prog } = matValid(plan, n);
  const nd = prog.nodes[0];
  const L = n - 1;
  for (let i = 0; i < n; i++) {
    const x = feeds[0][i];
    assert.equal(evalScalarPV(nd.props.size, scene, i), x + L);
    assert.equal(evalScalarPV(nd.props.w, scene, i), x - L);
    assert.equal(evalScalarPV(nd.props.h, scene, i), x * L);
    assert.equal(evalScalarPV(nd.props.r, scene, i), x / L);
    assert.equal(evalScalarPV(nd.props.glow, scene, i), x % L);
    assert.equal(evalScalarPV(nd.props.trail, scene, i), -(x + L));
  }
  assert.equal(evalScalarPV(nd.props.opacity, scene, 2), null, 'na + lastBar = na (JAMAIS null-coercé en 0+5)');
});

// ── M10 — perBar / classification ───────────────────────────────────────────

test('M10 perBar : chaque position de feuille per-barre arme le nœud ; résidu gen à arg col AUSSI', () => {
  const cases = [
    [mkNode({ size: C(4) }), false],
    [mkNode({ size: F(0) }), true],
    [mkNode({ size: C(4) }, { when: F(0) }), true],
    [mkNode({ size: C(4) }, { key: F(0) }), true],
    [mkNode({ at: { p: 'coord', x: BAR(0), y: C(1), space: 'data' } }), true],
    [mkNode({ size: C(4) }, { when: ISLAST }), true],
    [mkNode({ glow: { p: 'gen', g: 'spring', args: [F(0)] } }), true, 'arg de gen = col ⇒ per-barre'],
    [mkNode({ content: { p: 'fmt', f: 'price', args: [F(0)] } }, { t: 'text' }), true],
    [mkNode({ size: MOD('-', LASTBAR, C(1)) }), false, 'lastBar-seul : scalaire, PAS per-barre'],
    [mkNode({ h: MOD('-', F(0), LASTBAR) }), true, 'mod résidu à UN SEUL côté per-barre (|| pas &&)'],
    [mkNode({ at: { p: 'coord', x: { p: 'screen', f: 'cx' }, y: { p: 'screen', f: 'cy' }, space: 'screen' } }), false],
    [mkNode({ at: { p: 'anchor', base: F(0), dxPx: -8 } }), true, 'ancre à base feed'],
    [mkNode({ size: { p: 'pair', a: C(0), b: F(0) } }), true, 'pair côté b'],
  ];
  for (const [node, expected, why] of cases) {
    const plan = mkPlan({ feeds: 1, nodes: [node] });
    const prog = compileValid(plan);
    assert.equal(prog.nodes[0].perBar, expected, why ?? JSON.stringify(node));
  }
  // per HÉTÉROGÈNE (une seule rangée feed arme le nœud — some, pas every ; purge A-F3 r1)
  const het = mkPlan({ feeds: 1, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
    mkNode({ size: { p: 'per', vals: [F(0), C(1)] } }, { parent: 0 }),
  ] });
  assert.equal(compileValid(het).nodes[1].perBar, true, 'per hétérogène arme perBar');
});

test('M10 : formes structurelles préservées — path verbatim, anchor dxPx signé, coord space, isLast nu SANS colonne', () => {
  const cmds = [{ c: 'M', xs: [0, 0] }, { c: 'Q', xs: [1, 2, 3, 4] }, { c: 'Z', xs: [] }];
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({
      d: { p: 'path', cmds },
      at: { p: 'coord', x: { p: 'anchor', base: BAR(0), dxPx: -8.5 }, y: { p: 'anchor', base: F(0), dxPx: 12 }, space: 'data' },
      life: { p: 'span', bars: 200 },
      glow: { p: 'dur', ms: 350 }, // porteur du dur-PV (clé du MODÈLE — T6 ferme les clés ; le typage par-clé = T7)
      fill: { p: 'color', v: 0xff0080ff },
      w: ISLAST,
    }, { t: 'path' })],
  });
  const prog = compileValid(plan);
  const nd = prog.nodes[0];
  assert.deepEqual(nd.props.d, { r: 'path', cmds });
  assert.deepEqual(nd.props.at.x, { r: 'anchor', base: { r: 'bar', dx: 0 }, dxPx: -8.5 });
  assert.deepEqual(nd.props.at.y, { r: 'anchor', base: { r: 'col', c: 0 }, dxPx: 12 });
  assert.deepEqual(nd.props.life, { r: 'span', bars: 200 });
  assert.deepEqual(nd.props.glow, { r: 'dur', ms: 350 });
  assert.deepEqual(nd.props.fill, { r: 'color', v: 0xff0080ff });
  assert.deepEqual(nd.props.w, { r: 'isLast' }, 'isLast NU reste symbolique (zéro colonne)');
  assert.equal(prog.colCount, prog.feeds, 'aucune colonne dérivée pour les formes nues');
});

// ── M11 — n = 0 / n = 1 (bords du domaine) ──────────────────────────────────

test('M11 : n=0 (scène vide légale, lastBar −1) et n=1 (l\'unique barre est dernière)', () => {
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ size: F(0), w: MOD('*', ISLAST, C(2)) })] });
  const prog = compileValid(plan);
  const s0 = materializeDrawScene(prog, [new Float64Array(0)], 0);
  assert.equal(s0.lastBar, -1);
  const d0 = JSON.parse(encodeDrawList(s0));
  assert.deepEqual(d0.cols.map((c) => c.length), new Array(prog.colCount).fill(0));
  const s1 = materializeDrawScene(prog, [Float64Array.from([42])], 1);
  assert.equal(evalScalarPV(prog.nodes[0].props.w, s1, 0), 2, 'l\'unique barre est dernière (résidu isLast)');
});

// ── M12 — events/pools/ambient portés VERBATIM (T4/T5) ─────────────────────

test('M12 : events/pools/ambient traversent tels quels (aucune évaluation T3.a)', () => {
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({ size: C(3) })],
    pools: [{ prim: 0, mode: { m: 'burst', n: 12 }, cap: 256 }],
    events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'pool', pool: 0 }] }],
    ambient: [{ a: 'set', path: 'self.glow', v: C(1) }], // path self.<f> (T6 : SELF_PATH_SET — n0.* n'a jamais été producible)
  });
  const { scene, prog } = matValid(plan, 3);
  assert.deepEqual(prog.events, plan.events);
  assert.deepEqual(prog.pools, plan.pools);
  assert.deepEqual(prog.ambient, plan.ambient);
  const dec = JSON.parse(encodeDrawList(scene));
  assert.deepEqual(dec.pools, plan.pools);
  assert.deepEqual(dec.events, plan.events);
  assert.deepEqual(dec.ambient, plan.ambient);
});

// ── M13 — goldens corpus (les plans scellés T2 × feeds LCG) ─────────────────

const GOLDENS_URL = new URL('./corpus/draw-list-goldens.json', import.meta.url);
const SCENE_GOLDENS_URL = new URL('../lang/corpus/scene-goldens.json', import.meta.url);

test('M13 goldens : chaque plan T2 propre (0 unsup / 0 diag) matérialisé n=12 — octets épinglés', () => {
  const sceneGoldens = JSON.parse(readFileSync(SCENE_GOLDENS_URL, 'utf8'));
  const out = [];
  for (const g of sceneGoldens) {
    if ((g.u?.length ?? 0) > 0 || (g.d?.length ?? 0) > 0) continue; // plans avec unsup/diags : pas de plan servi
    if (!g.p) continue; // golden sans plan (cas de guard/diagnostic pur)
    const plan = JSON.parse(g.p);
    const v = validateScenePlanShape(plan, plan.feeds);
    assert.equal(v.ok, true, `golden « ${g.src} » : plan scellé invalide ?! ${v.ok ? '' : v.error}`);
    const prog = compileDrawProgram(plan);
    const scene = materializeDrawScene(prog, lcgFeeds(plan.feeds, 12), 12);
    out.push({ src: g.src, dl: encodeDrawList(scene) });
  }
  assert.ok(out.length >= 60, `corpus trop maigre (${out.length}) — le filtre a-t-il dérivé ?`);
  if (process.env.UPDATE_DRAWLIST_GOLDENS) {
    writeFileSync(GOLDENS_URL, JSON.stringify(out, null, 1) + '\n');
    return;
  }
  const committed = JSON.parse(readFileSync(GOLDENS_URL, 'utf8'));
  assert.equal(out.length, committed.length, 'cardinal du corpus draw-list');
  for (let i = 0; i < out.length; i++) {
    assert.equal(out[i].src, committed[i].src, `désalignement du corpus @${i}`);
    assert.equal(out[i].dl, committed[i].dl, `octets draw-list dérivés : « ${out[i].src} »`);
  }
});

// ── T6R.d d1 — la GARDE compile cible×kind des effets (fail-closed) ─────────
// EFFECT_CH : bounce=y(5), pulse=half(1), shake=x(4). KCH (post-d3) : shape{0..6},
// seg{0,4,5,6,7}, tex{0,4,5,6}, mesh{0,4,5,6}. Un canal transportable sur AUCUN
// kernel du nœud visé (cible STATIQUE key) = plan REJETÉ au compile ; les
// cibles dynamiques (hit/pane/scene) restent au drop runtime r6-A.

const FX = (fx, key) => ({ a: 'effect', fx, target: key ? { p: 'str', v: key } : null, props: {} });
const EV = (...actions) => [{ on: { e: 'host', name: 'click' }, do: actions }];
const KEYED = (t, key, props = {}) => mkNode({ at: { p: 'coord', x: BAR(0), y: C(5), space: 'data' }, ...props }, { t, key: { p: 'str', v: key } });

test('DL-T6RD-1 : pulse (half) sur une LINE (seg — half hors-kernel) → REJET compile ; sur un DOT (shape) → légal', () => {
  const bad = mkPlan({ nodes: [KEYED('line', 'l1', { width: C(1) })], events: EV(FX('pulse', 'l1')) });
  assert.throws(() => compileValid(bad), /canal hors-kernel/); // [R21-F2] refus migré à la FRONTIÈRE (validateur)
  const good = mkPlan({ nodes: [KEYED('dot', 'd1', { r: C(3) })], events: EV(FX('pulse', 'd1')) });
  compileValid(good); // half ∈ KCH.shape
});

test('DL-T6RD-2 : la MATRIX fx×kind — bounce/shake transportables partout (y/x aux 4 kernels), pulse half = shape seul', () => {
  const SAT = { p: 'coord', x: C(2), y: C(5), space: 'data' }; // sparkline/text : position STATIQUE (table T6)
  for (const [t, props] of [['line', { width: C(1) }], ['text', { at: SAT, content: { p: 'str', v: 'x' }, size: C(10) }], ['sparkline', { at: SAT, content: F(0), w: C(20), h: C(8) }], ['svg', { at: SAT, content: { p: 'str', v: 'logo' }, w: C(20), h: C(8) }]]) {
    const nd = (k) => t === 'line' ? KEYED(t, k, props) : mkNode(props, { t, key: { p: 'str', v: k } });
    compileValid(mkPlan({ feeds: 1, nodes: [nd('k')], events: EV(FX('bounce', 'k')) }));
    compileValid(mkPlan({ feeds: 1, nodes: [nd('k')], events: EV(FX('shake', 'k')) }));
    assert.throws(() => compileValid(mkPlan({ feeds: 1, nodes: [nd('k')], events: EV(FX('pulse', 'k')) })), /canal hors-kernel/, `pulse sur ${t} doit rejeter`);
  }
});

test('DL-T6RD-3 : path (mesh+seg) — bounce (y ∈ les deux) légal ; pulse (half nulle part) rejeté ; l\'UNION des kernels juge', () => {
  const P = { d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [10, 0] }, { c: 'L', xs: [5, 8] }, { c: 'Z', xs: [] }] }, fill: { p: 'color', v: 0x11aa55ff } };
  compileValid(mkPlan({ nodes: [KEYED('path', 'p1', P)], events: EV(FX('bounce', 'p1')) }));
  assert.throws(() => compileValid(mkPlan({ nodes: [KEYED('path', 'p1', P)], events: EV(FX('pulse', 'p1')) })), /path.*canal hors-kernel/);
});

test('DL-T6RD-4 : key INCONNUE — le VALIDATEUR frontière la rejette (T5) ET le compile la re-jette en forge (défense en profondeur) ; flash JAMAIS gardé ; dynamique passe', () => {
  const badPlan = mkPlan({ nodes: [KEYED('dot', 'd1', { r: C(3) })], events: EV(FX('bounce', 'zz')) });
  assert.equal(validateScenePlanShape(badPlan, badPlan.feeds).ok, false, 'frontière : cible sans nœud rejetée (T5)');
  assert.throws(() => compileDrawProgram(badPlan), /cible 'zz' inconnue/, 'compile FORGÉ (bypass frontière) : la garde re-jette');
  compileValid(mkPlan({ nodes: [KEYED('line', 'l1', { width: C(1) })], events: EV({ a: 'effect', fx: 'flash', target: null, props: {} }) })); // flash = voile pane SANS cible (frontière l'impose), jamais jugé par la garde
  compileValid(mkPlan({ nodes: [KEYED('line', 'l1', { width: C(1) })], events: EV(FX('pulse', null)) })); // dynamique : r6-A runtime
});

test('DL-T6RD-5 : cible CONTENEUR (group à key) — résolue à ses feuilles T7.f.1 (le dot descendant porte half ⇒ légal) ; l\'AMBIENT est gardé pareil', () => {
  const g = mkNode({}, { t: 'group', key: { p: 'str', v: 'grp' } });
  const child = mkNode({ at: { p: 'coord', x: BAR(0), y: C(5), space: 'data' }, r: C(3) }, { parent: 0 });
  compileValid(mkPlan({ nodes: [g, child], events: EV(FX('pulse', 'grp')) })); // pré-#11 : skip-consigné ; post-#11 : jugé PAR LA FEUILLE (dot, shape ∋ half) — même verdict, plus jamais un skip
  assert.throws(() => compileValid(mkPlan({ nodes: [KEYED('line', 'l1', { width: C(1) })], ambient: [FX('pulse', 'l1')] })), /canal hors-kernel/, 'ambient gardé');
});

test('DL-T6RD-6 : COMPLÉTUDE structurelle de TAG_KERNELS — chaque SCENE_PRIM non-conteneur a son entrée (le pin qui empêche une prim FUTURE de ré-ouvrir le trou svg en silence)', async () => {
  const { SCENE_PRIMS } = await import('../lang/canvas.ts');
  const { TAG_KERNELS: TK } = await import('./draw-list.ts');
  const CONTAINERS = new Set(['group', 'repeat']);
  for (const p of SCENE_PRIMS) {
    if (CONTAINERS.has(p)) { assert.equal(TK[p], undefined, `${p} : conteneur — jamais dans la table`); continue; }
    assert.ok(TK[p] !== undefined && TK[p].length > 0, `${p} : SCENE_PRIM sans entrée TAG_KERNELS — la garde d1 la traiterait en conteneur (effet mort silencieux, le déviant svg)`);
  }
});

// ── T7.f.1 (#11) — cible d'effet CONTENEUR : la garde juge les FEUILLES descendantes ──
// descendantPrimOps : group/repeat ciblé → ses prims descendantes (les conteneurs
// intermédiaires sont TRAVERSÉS, jamais émis). ≥1 feuille supporte le canal ⇒ légal (le
// runtime arme ces feuilles via keyOps ; KCH droppe les hors-support per-draw, r6-A) ;
// AUCUNE ne supporte ⇒ rejet cible×kind (comme un prim direct) ; conteneur VIDE ⇒
// skip-consigné (bénin — la non-régression du monde pré-#11, JAMAIS une erreur neuve).

const GROUPK = (key) => mkNode({}, { t: 'group', key: { p: 'str', v: key } });
const CHILD = (t, parent, props = {}) => mkNode({ at: { p: 'coord', x: BAR(0), y: C(5), space: 'data' }, ...props }, { t, parent });

test('DL-T7F1-1 : pulse sur GROUP — toutes les feuilles hors-support (line/seg) → REJET cible×kind nommant les feuilles ; une feuille shape suffit (mixte) → légal', () => {
  const bad = mkPlan({ nodes: [GROUPK('g'), CHILD('line', 0, { width: C(1) })], events: EV(FX('pulse', 'g')) });
  // `forge` : sans lui, `compileValid` bute d'abord sur `validateScenePlanShape` — le validateur
  // du LANGAGE, qui rejette la même fixture avec le MÊME libellé. Le test passait donc sans
  // jamais atteindre la garde du PACK qu'il prétend éprouver (mutant T7F1-judged-unexpanded :
  // survivant sur les 54 tests). La défense en profondeur n'a de valeur que testée SÉPARÉMENT.
  assert.throws(() => compileValid(bad, true), /\(line\).*canal hors-kernel/, 'half ∉ seg : le rejet juge LA feuille descendante (le message nomme line, pas group)');
  const mixed = mkPlan({ nodes: [GROUPK('g'), CHILD('line', 0, { width: C(1) }), CHILD('dot', 0, { r: C(3) })], events: EV(FX('pulse', 'g')) });
  compileValid(mixed); // ≥1 feuille (dot, shape ∋ half) ⇒ légal — la line sera KCH-droppée per-draw au runtime (r6-A)
});

test('DL-T7F1-2 : conteneurs IMBRIQUÉS C>D>P — la descente traverse D (P seul jugé) : P=dot ⇒ légal, P=line ⇒ rejet (la marche rate un niveau = trou silencieux)', () => {
  const D_ = mkNode({}, { t: 'group', parent: 0 }); // D sans key — conteneur intermédiaire pur
  compileValid(mkPlan({ nodes: [GROUPK('c'), D_, CHILD('dot', 1, { r: C(3) })], events: EV(FX('pulse', 'c')) }));
  assert.throws(
    () => compileValid(mkPlan({ nodes: [GROUPK('c'), D_, CHILD('line', 1, { width: C(1) })], events: EV(FX('pulse', 'c')) }), true),
    /canal hors-kernel/, 'P=line à 2 niveaux : le rejet PROUVE que la descente atteint P (une marche 1-niveau skiperait en silence)');
});

test('DL-T7F1-3 : conteneur VIDE (0 prim descendante) — skip-consigné COMME AVANT #11 (cible bénigne, keyOps ne résoudra rien) ; jamais une erreur neuve', () => {
  compileValid(mkPlan({ nodes: [GROUPK('g')], events: EV(FX('pulse', 'g')) })); // pas de throw — la non-régression exacte
  compileValid(mkPlan({ nodes: [GROUPK('g'), mkNode({}, { t: 'group', parent: 0 })], events: EV(FX('bounce', 'g')) })); // vide PROFOND (D sans prim) : pareil
});

test('DL-T7F1-4 : REPEAT ciblé — la prim descendante juge (bounce/y légal partout) ; cible PRIM directe INCHANGÉE (le monde d1)', () => {
  const rep = mkNode({}, { t: 'repeat', key: { p: 'str', v: 'r' }, count: 2 });
  compileValid(mkPlan({ nodes: [rep, CHILD('dot', 0, { r: C(3) })], events: EV(FX('bounce', 'r')) }));
  assert.throws(() => compileValid(mkPlan({ nodes: [KEYED('line', 'l1', { width: C(1) })], events: EV(FX('pulse', 'l1')) })), /canal hors-kernel/, 'prim direct : la garde d1 telle quelle');
});

test('DL-T7F1-5 : la garde est INVARIANTE à l\'éphémère-ness (fermeture différé eph-leaf) — group latché {line éph} + pulse ⇒ REJET cible×kind, {dot éph} ⇒ légal : judged juge le KERNEL de la feuille, aveugle à ephemeralOps — les MÊMES verdicts que DL-T7F1-1 statique', () => {
  const SELF = (f) => ({ p: 'self', f });
  const NC = () => ({ p: 'coord', x: SELF('x'), y: SELF('y'), space: 'neutral' });
  const EPH_LINE = () => mkNode({ at: { p: 'pair', a: NC(), b: NC() }, width: C(2), stroke: { p: 'color', v: 0x11aa55ff }, life: { p: 'dur', ms: 100000 } }, { t: 'line', parent: 0 });
  const EPH_DOT = () => mkNode({ at: NC(), r: C(5), fill: { p: 'color', v: 0x11aa55ff }, life: { p: 'dur', ms: 100000 } }, { parent: 0 });
  const LATCH = [{ a: 'nodes', nodes: [0] }]; // ambient latch sur le group 0 ⇒ clôture : la feuille est ÉPHÉMÈRE
  // pré-condition (anti-dégénérescence) : la clôture marque bien la feuille éphémère
  assert.ok(compileValid(mkPlan({ nodes: [GROUPK('g'), EPH_DOT()], ambient: LATCH })).ephemeralOps.has(1), 'fixture : la feuille EST éphémère (sinon ce test répète DL-T7F1-1)');
  // half ∉ seg : la feuille éph LINE rejette — la garde ne skippe pas un op éphémère
  assert.throws(
    () => compileValid(mkPlan({ nodes: [GROUPK('g'), EPH_LINE()], ambient: LATCH, events: EV(FX('pulse', 'g')) }), true),
    /\(line\).*canal hors-kernel/,
    'group{line ÉPH} + pulse : REJET identique au statique (une garde « éph ⇒ skip » laisserait un effet mort silencieux passer la compile)');
  // half ∋ shape : la feuille éph DOT passe — pas d'erreur NEUVE sur l'éphémère non plus
  compileValid(mkPlan({ nodes: [GROUPK('g'), EPH_DOT()], ambient: LATCH, events: EV(FX('pulse', 'g')) }));
});

// ── U-D1.d : evalFmt('meas') — valeur + symbole SI, TOTALE sur tout plan (même forgé) ───

test('U-D1.d — evalFmt meas : espacement SI, symbole ÉPINGLÉ du plan, totalité sur forge', () => {
  assert.equal(evalFmt('meas', [5, 'km']), '5 km', 'espacement SI : une espace (précédent fmtVolCompact « 1,2 M »)');
  assert.equal(evalFmt('meas', [20, '°C']), '20 °C');
  assert.equal(evalFmt('meas', [1.5, 'm·s⁻¹']), '1.5 m·s⁻¹', 'un composite voyage tel quel');
  assert.equal(evalFmt('meas', [-0, 'km']), '0 km', 'la valeur suit la voie fmtShortest (−0 → « 0 »)');
  // TOTALITÉ — evalFmt ne connaît AUCUN système de kinds et ne jette JAMAIS :
  assert.equal(evalFmt('meas', [NaN, 'km']), 'na', 'valeur non finie → na');
  assert.equal(evalFmt('meas', [Infinity, 'km']), 'na');
  assert.equal(evalFmt('meas', [5]), '5', 'symbole ABSENT (tag indisponible à la compile) → valeur nue');
  assert.equal(evalFmt('meas', [5, 42]), '5', 'symbole FORGÉ non-string → valeur nue, jamais un throw');
  assert.equal(evalFmt('meas', [5, null]), '5');
  assert.equal(evalFmt('meas', []), 'na');
});

// ── [R21-F2] parité de la table d'admission lang ↔ tables display ────────────
import { EFFECT_TAG_SUPPORT as parSupport } from '../lang/draw.ts';
import { EFFECT_CH as parEffCh, KCH as parKch } from './scene-anim.ts';
import { TAG_KERNELS as parTagK } from './draw-list.ts';

test('[R21-F2] EFFECT_TAG_SUPPORT (lang) ≡ EFFECT_CH × TAG_KERNELS × KCH (display) — drift-proof', () => {
  // la loi de couches interdit à lang d'importer les tables display : la table lang est
  // DÉRIVÉE à la main — ce test la ré-dérive et échoue si l'une des trois sources bouge
  for (const [fx, ch] of Object.entries(parEffCh)) {
    const sup = parSupport[fx];
    for (const [tag, kernels] of Object.entries(parTagK)) {
      const derived = kernels.some((k) => parKch[k].has(ch));
      const declared = sup === undefined ? true : sup.has(tag);
      assert.equal(declared, derived, `fx=${fx} tag=${tag} : lang=${declared} ≠ display=${derived}`);
    }
  }
});

test('[R21-F2] contrat MIGRÉ : le refus KCH vit à la FRONTIÈRE — le throw compile reste la défense en profondeur (forge bypass)', () => {
  const bad = mkPlan({ nodes: [KEYED('line', 'l1', { width: C(1) })], events: EV(FX('pulse', 'l1')) });
  const v = validateScenePlanShape(bad, bad.feeds);
  assert.equal(v.ok, false, 'frontière : refus AVANT compileDrawProgram');
  assert.match(v.error, /canal hors-kernel \(KCH\)/);
  assert.throws(() => compileDrawProgram(bad), /canal hors-kernel — cible×kind invalide/, 'forge (bypass frontière) : le throw d1 re-jette — plus JAMAIS atteignable par un plan validé');
});
