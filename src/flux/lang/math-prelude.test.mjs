// src/flux/lang/math-prelude.test.mjs — T2 (conformité item 1) : PRÉLUDE PLAT des scalaires
// math. `log(x)` ≡ `math.log(x)` : même Sig au lookup (infer), même route MATH_FNS (dag) —
// mêmes verdicts, mêmes nœuds (CSE bare≡qualifié). Un def utilisateur homonyme SHADOW (D7/D9).
// vec./fmt./econ./fin. restent QUALIFIÉS (erratum §4.6.3). Chasse aux collisions VIDE (15
// noms × builtins nus × mots réservés × sources × canvas). Mutants : M-NOFALL (fallback infer
// retiré → §1 rouge) · M-TOPMATH (TOP_MATH réduit → §2 rouge).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';

const MATH15 = ['log', 'exp', 'sin', 'cos', 'tan', 'atan', 'atan2', 'pow', 'sqrt', 'abs', 'floor', 'ceil', 'round', 'min', 'max'];
const UNARY = new Set(['log', 'exp', 'sin', 'cos', 'tan', 'atan', 'sqrt', 'abs', 'floor', 'ceil', 'round']);

function full(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse:\n${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const res = inf.diagnostics.some((d) => d.severity === 'error') ? null : lowerToDag(prog, inf);
  return { inf, res };
}
const errCodes = (inf) => inf.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

// ── §1 ÉQUIVALENCE nu ≡ qualifié : verdict + kind + DAG byte-identique + valeur I7 ────────
test('T2 §1 — les 15 scalaires : forme nue ≡ math.* (kinds, nœuds du dag, valeur interp≡wasm)', () => {
  for (const f of MATH15) {
    const call = UNARY.has(f) ? `${f}(close / open)` : `${f}(close / open, 2)`;
    const qcall = UNARY.has(f) ? `math.${f}(close / open)` : `math.${f}(close / open, 2)`;
    const b = full(`x = ${call}\nplot x`);
    const q = full(`x = ${qcall}\nplot x`);
    assert.deepEqual(errCodes(b.inf), [], `${f} nu : infer clean`);
    assert.deepEqual(errCodes(q.inf), [], `math.${f} : infer clean`);
    assert.equal(b.inf.summary.find((l) => l.startsWith('x:')), q.inf.summary.find((l) => l.startsWith('x:')), `${f} : même kind`);
    assert.notEqual(b.res.dag, null, `${f} nu : dag non-null`);
    // CSE-identité : les DEUX formes produisent le MÊME graphe (mêmes ops, même ordre)
    assert.equal(JSON.stringify(b.res.dag.nodes.map((n) => n.o)), JSON.stringify(q.res.dag.nodes.map((n) => n.o)), `${f} : nœuds identiques nu vs qualifié`);
  }
  // valeur I7 sur un composé (bare partout)
  const n = 8;
  const mk = () => new Float64Array(n).map((_, i) => 4000 + i * 3.25);
  const data = { time: mk(), open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
  const { res } = full('x = round(min(sqrt(abs(close / open)), pow(2, 3)))\nplot x');
  const o = runDag(res.dag, data);
  const c = compileDagWasm(res.dag, { capacity: n });
  assert.ok(o.ok && c.ok, 'run ok');
  const w = c.mod.run(data);
  assert.ok(Object.is(o.sinks[0].columns[0][n - 1], w.sinks[0].columns[0][n - 1]), 'I7 composé bare');
});

// ── §2 dag : la forme nue abaisse par la MÊME route (un seul nœud math par appel) ─────────
test('T2 §2 — dag : sin(x) nu produit le nœud {op:math, fn:sin} (route MATH_FNS partagée)', () => {
  const { res } = full('x = sin(close / open)\nplot x');
  assert.ok(res.dag.nodes.some((nd) => nd.o.op === 'math' && nd.o.fn === 'sin'), 'nœud math/sin présent');
});

// ── §3 SHADOW : un def utilisateur homonyme gagne (D7 infer / D9 dag) ─────────────────────
test('T2 §3 — def utilisateur `sqrt` shadow le prélude (les deux étages d\'accord)', () => {
  const { inf, res } = full('def sqrt(a) = a + 1\nx = sqrt(close)\nplot x');
  assert.deepEqual(errCodes(inf), [], 'shadow : infer clean');
  assert.equal(inf.summary.find((l) => l.startsWith('x:')), 'x: price', 'le def (price+1) a gagné — pas math.sqrt');
  assert.ok(!res.dag.nodes.some((nd) => nd.o.op === 'math' && nd.o.fn === 'sqrt'), 'aucun nœud math/sqrt : le def est inliné');
});

// ── §4 les familles de PILIER restent QUALIFIÉES (erratum §4.6.3) ─────────────────────────
test('T2 §4 — vec./fmt. restent qualifiés : `fill(5, 7.0)` nu n\'est PAS vec.fill', () => {
  const r = full('v = vec.fill(5, 7.0)\nplot close');
  assert.deepEqual(errCodes(r.inf), [], 'vec.fill qualifié : clean');
  // `fill` nu est un mot-clé/anim de scène — jamais vec.fill (le prélude plat = scalaires math SEULS)
  const b = parseFlux('v = fill(5, 7.0)\nplot close');
  const binf = b.errors.length ? null : inferProgram(lowerProgram('v = fill(5, 7.0)\nplot close', b.tree));
  assert.ok(b.errors.length > 0 || binf.diagnostics.some((d) => d.severity === 'error'), 'fill nu ≠ vec.fill (rejeté parse ou infer)');
});

// ── §5 messages : la forme nue erre au NOM NU (byte-parité avec la route qualifiée) ───────
test('T2 §5 — un mauvais arg au nu porte le même message que le qualifié (nom du membre)', () => {
  const b = full('x = sqrt(1.5d)\nplot close');
  const q = full('x = math.sqrt(1.5d)\nplot close');
  const bm = b.inf.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('|');
  const qm = q.inf.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('|');
  assert.equal(bm, qm, `messages identiques nu vs qualifié — nu: ${bm} / qualifié: ${qm}`);
});

// ── §6 SURFACES ÉDITEUR (round-1 finding MINOR) : did-you-mean + complétions portent le
//    prélude plat via la SSOT MATH_PRELUDE_NAMES (avant : abz → « adx » !) ─────────────────
test('T2 §6 — éditeur : abz suggère « abs » en premier ; les complétions listent les 15 nus', async () => {
  const { analyze: edAnalyze } = await import('../editor/lang-service.ts');
  const { completionsAt } = await import('../editor/completions.ts');
  const r = edAnalyze('x = abz(close)\nplot x');
  const fixes = (r.fixes ?? []).map((f) => f.insert); // les quick-fixes vivent sur l'analyse (diagIndex)
  assert.equal(fixes[0], 'abs', `abz : « abs » en 1er — vus [${fixes.slice(0, 4)}]`);
  const { MATH_PRELUDE_NAMES } = await import('./infer.ts');
  assert.equal(MATH_PRELUDE_NAMES.length, 15, 'SSOT : 15 scalaires');
  const src = 'plot sma';
  const c = completionsAt(edAnalyze(src), src, src.length);
  const labels = new Set((c?.options ?? []).map((o) => o.label));
  for (const n of ['abs', 'sqrt', 'min', 'log']) assert.ok(labels.has(n), `complétions : « ${n} » présent`);
});

// ── §7 SURFACES ÉDITEUR, round-2 finding MINOR : signature-help + hover-doc portaient
//    encore la désync (log( → aucun indice ; survol log → aucune fiche — math.log avait les
//    deux). Pin : les 15 nus rendent LA MÊME signature et LA MÊME fiche que le qualifié.
//    Mutants : M-SIGFALL (pont signature retiré → rouge) · M-DOCFALL (pont docOf → rouge). ──
test('T2 §7 — éditeur : signature et fiche-doc du nu ≡ celles de math.* (les 15)', async () => {
  const { analyze: edAnalyze } = await import('../editor/lang-service.ts');
  const { signatureAt } = await import('../editor/signature-help.ts');
  const { docOf } = await import('../editor/doc-data.ts');
  for (const f of MATH15) {
    const bare = `x = ${f}(`;
    const qual = `x = math.${f}(`;
    const sb = signatureAt(edAnalyze(bare), bare, bare.length);
    const sq = signatureAt(edAnalyze(qual), qual, qual.length);
    assert.ok(sb !== null, `${f} nu : une signature s'affiche`);
    assert.deepEqual(sb.params, sq.params, `${f} : labels de params nu ≡ qualifié`);
    const db = docOf(f);
    const dq = docOf(`math.${f}`);
    assert.ok(db !== null, `${f} nu : fiche-doc présente`);
    assert.equal(db, dq, `${f} : la fiche du nu EST celle du qualifié (même enregistrement, 0 duplication)`);
  }
  // précédence intacte : un def utilisateur homonyme garde sa signature de def (noms réels)
  const src2 = 'def sqrt(a, b) = a + b\nx = sqrt(';
  const sd = signatureAt(edAnalyze(src2), src2, src2.length);
  assert.ok(sd !== null && sd.params.length === 2 && sd.params[0].label === 'a', `def shadow : signature du def — vu ${JSON.stringify(sd?.params)}`);
});

// ── §8 SURFACES ÉDITEUR, round-3 finding MINOR : le TITRE de carte (doc-render specsOf),
//    le boost par-argument (completions rawSpecs) et le detail de complétion dérivaient
//    encore par nom BRUT — le nu sortait « log » sans params là où math.log(x) les a, et
//    valueBoost était mort dans un appel nu. Espace des consommateurs CLOS (7 fichiers
//    audités : infer source ; doc-data/signature-help pontés r2 ; doc-render/completions
//    pontés ici ; ide-extensions via docOf ; editor-shell = catalogue par tables, hors
//    résolution de nom). Mutants : M-CARDFALL · M-BOOSTFALL · M-DETAILREV → rouges ici. ──
test('T2 §8 — éditeur : titre de carte, boost par-argument et detail du nu ≡ qualifié (les 15)', async () => {
  const { analyze: edAnalyze } = await import('../editor/lang-service.ts');
  const { completionsAt, sigDetail } = await import('../editor/completions.ts');
  const { signatureLine, specsOf } = await import('../editor/doc-render.ts');
  const { docOf } = await import('../editor/doc-data.ts');
  for (const f of MATH15) {
    assert.deepEqual(specsOf(f), specsOf(`math.${f}`), `${f} : specsOf nu ≡ qualifié`);
    const slB = signatureLine(f, docOf(f));
    const slQ = signatureLine(`math.${f}`, docOf(`math.${f}`));
    assert.equal(slB, slQ.replace(/^math\./, ''), `${f} : titre de carte nu ≡ qualifié (préfixe ôté) — vu « ${slB} » vs « ${slQ} »`);
    assert.ok(slB.includes('('), `${f} : le titre nu porte ses params — vu « ${slB} »`);
  }
  // detail de complétion : la signature, comme les builtins (plus jamais un texte à part)
  const src = 'plot sma';
  const c = completionsAt(edAnalyze(src), src, src.length);
  const byLabel = new Map((c?.options ?? []).map((o) => [o.label, o]));
  for (const f of ['abs', 'min', 'atan2']) {
    assert.equal(byLabel.get(f)?.detail, sigDetail(specsOf(f)), `detail de « ${f} » = sa signature`);
  }
  // boost par-argument VIVANT dans un appel nu : « close » booste pareil dans log( et math.log(
  const bBare = 'x = log(cl';
  const bQual = 'x = math.log(cl';
  const ob = completionsAt(edAnalyze(bBare), bBare, bBare.length)?.options.find((o) => o.label === 'close');
  const oq = completionsAt(edAnalyze(bQual), bQual, bQual.length)?.options.find((o) => o.label === 'close');
  assert.ok(ob !== undefined && oq !== undefined, 'option close présente des deux côtés');
  assert.equal(ob.boost, oq.boost, `boost par-argument nu ≡ qualifié — vu ${ob.boost} vs ${oq.boost}`);
  assert.ok((ob.boost ?? 0) > 1, `le boost par-argument TIRE dans l'appel nu (close accepte α) — vu ${ob.boost}`);
});

// ── §9 POSITION VALEUR (round-4 finding MINOR) : le reconnaisseur « est une fonction »
//    d'infer (:~2363) omettait le prélude — `x = log` (args oubliés) disait « identifiant
//    non lié » et le did-you-mean proposait low/avg/cos (une CORRECTION fausse). Parité
//    exigée : nu ≡ qualifié ≡ builtin (ErrArg nommé), 0 quick-fix parasite. Le bras builtin
//    est verrouillé au passage (M-BUILTINVALUE, survivant pré-existant du round). Mutant :
//    M-VALPRELUDE (bras math retiré → rouge). ────────────────────────────────────────────
test('T2 §9 — `x = log` ≡ `x = math.log` ≡ `x = ema` : ErrArg « est une fonction », 0 did-you-mean', async () => {
  for (const [src, label] of [['x = log\nplot close', 'log nu'], ['x = math.log\nplot close', 'math.log'], ['x = ema\nplot close', 'ema builtin']]) {
    const { inf } = full(src);
    const errs = inf.diagnostics.filter((d) => d.severity === 'error');
    assert.equal(errs.length, 1, `${label} : 1 seul diagnostic`);
    assert.equal(errs[0].code, 'ErrArg', `${label} : ErrArg (jamais ErrUnbound) — vu ${errs[0].code}`);
    assert.ok(errs[0].message.includes('est une fonction'), `${label} : message fonction — vu ${errs[0].message}`);
  }
  const { analyze: edAnalyze } = await import('../editor/lang-service.ts');
  const r = edAnalyze('x = log\nplot close');
  const fixes = (r.fixes ?? []).map((f) => f.insert);
  assert.equal(fixes.length, 0, `0 did-you-mean sur une fonction de prélude valide — vus [${fixes}]`);
});

// ── §UFCS (batch C, contreseing flag 4 « il faut tout inclure ») : le prélude MATH est le
//    3ᵉ HABIT du même nom — nu ≡ qualifié ≡ UFCS (§4.6.3 : `close.rsi(14).abs()`). Le bras
//    infer route par NAMESPACES.math (SSOT, decFold miroir) APRÈS builtins/defs (D7) ; le
//    DAG acceptait DÉJÀ par construction (préfixe UFCS Member + branche MATH_FNS Member,
//    précédence def D9 en amont). Chasse collisions VIDE (math ∩ vec/TABLE_VERBS/
//    CONTAINER_METHODS = ∅). Mutant M-UFCS-NOMATH (bras infer retiré → rangées rouges). ────
test('§UFCS — nu ≡ qualifié ≡ UFCS (kind + valeur I7) ; chaînage promis ; D7 def-gagne ; erreurs propres', () => {
  const N = 8;
  const mk = () => new Float64Array(N).map((_, i) => 4000 + ((i * 37) % 11) * 3.25);
  const data = { time: new Float64Array(N).map((_, i) => i * 60), open: mk(), high: mk(), low: mk(), close: mk(), volume: mk() };
  const runU = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `parse:\n${src}`);
    const prog = lowerProgram(src, tree);
    const inf = inferProgram(prog);
    assert.ok(!inf.diagnostics.some((d) => d.severity === 'error'), JSON.stringify(inf.diagnostics));
    const res = lowerToDag(prog, inf);
    assert.notEqual(res.dag, null, JSON.stringify(res.unsupported));
    const o = runDag(res.dag, data);
    assert.ok(o.ok);
    const c = compileDagWasm(res.dag, { capacity: N });
    assert.ok(c.ok, c.ok ? '' : c.error);
    const w = c.mod.run(data);
    assert.ok(w.ok);
    for (let i = 0; i < N; i++) assert.ok(Object.is(o.sinks[0].columns[0][i], w.sinks[0].columns[0][i]), `I7 barre ${i}`);
    return o.sinks[0].columns[0];
  };
  // la forme PROMISE par le design, et l'équivalence des 3 habits au byte
  const a = runU('x = (close / open).log().abs()\nplot x');
  const b = runU('x = abs(log(close / open))\nplot x');
  const c2 = runU('x = math.abs(math.log(close / open))\nplot x');
  for (let i = 0; i < N; i++) {
    assert.ok(Object.is(a[i], b[i]) && Object.is(b[i], c2[i]), `3 habits byte-identiques à la barre ${i}`);
  }
  runU('x = close.rsi(14).abs()\nplot x');
  // 2-aire : le receveur est l'argument 0
  const d = runU('x = close.atan2(open)\nplot x');
  const e = runU('x = atan2(close, open)\nplot x');
  for (let i = 0; i < N; i++) assert.ok(Object.is(d[i], e[i]), `atan2 UFCS ≡ nu à la barre ${i}`);
  // D7 : un def homonyme GAGNE (aux 2 étages — le dag inline le def, miroir prouvé)
  const f = runU('def abs(q) = q + 1.0\nx = close.abs()\nplot x');
  assert.equal(f[N - 1], 4000 + ((7 * 37) % 11) * 3.25 + 1, 'def abs gagne : close + 1');
  // erreurs propres : receveur vec → le gate scalaire du prélude (jamais un ErrField projection)
  const { tree: tv } = parseFlux('v = window(close, 4)\nx = v.abs()\nplot close');
  const iv = inferProgram(lowerProgram('v = window(close, 4)\nx = v.abs()\nplot close', tv));
  const ev = iv.diagnostics.find((dd) => dd.severity === 'error');
  assert.ok(ev !== null && ev.code === 'ErrArg' && ev.message.includes('scalaire'), `v.abs() : gate scalaire nommé — vu ${ev?.code} ${ev?.message}`);
});
