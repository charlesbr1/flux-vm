// src/flux/lang/parser.test.mjs — P0 gates: 0-conflict build + corpus goldens + reject-propre.
//
// The grammar build IS the machine-check of §4.5 "non ambiguë" (any conflict throws in
// fluxParser). The corpus locks tree shapes as goldens (GOLDEN_UPDATE=1 refreshes); reject/
// cases must produce error nodes WITHOUT throwing (total parser: accept-one-tree or
// reject-clean, §4.5 "Correcte").

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseFlux, fluxParser, treeToString } from './parse.ts';
import { perfTest } from '../../../tests/perf-guard.mjs';
import { buildFluxParserFromSource } from './parse-gate.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { slowTest } from '../../../tests/slow-guard.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const UPDATE = process.env.GOLDEN_UPDATE === '1';

// SLOW (~3s): regenerates the Lezer parser from grammar source to machine-check §4.5 (0 LR conflicts). Hermetic
// but only meaningful when the grammar/generator changes → opt-in via RUN_SLOW=1, always run by predeploy. See
// tests/slow-guard.mjs. The corpus/reject/AST tests below use the pre-built parseFlux and stay on the fast loop.
slowTest('grammar builds with 0 conflicts (§4.5 machine-check)', () => {
  assert.ok(buildFluxParserFromSource());
});

const corpusDir = here('./corpus/');
const goldenDir = here('./corpus/golden/');
mkdirSync(goldenDir, { recursive: true });

for (const f of readdirSync(corpusDir).filter((f) => f.endsWith('.flux')).sort()) {
  test(`corpus ${f} parses clean + matches golden`, () => {
    const src = readFileSync(corpusDir + f, 'utf8');
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `parse errors in ${f}: ${JSON.stringify(errors)}\n--- tree:\n${treeToString(src, tree)}`);
    const rendered = treeToString(src, tree) + '\n';
    const goldenPath = goldenDir + f.replace(/\.flux$/, '.tree');
    if (UPDATE) writeFileSync(goldenPath, rendered);
    // [R22] un golden ABSENT doit ÉCHOUER (pas être régénéré en silence) : un fichier perdu
    // convertissait le test de non-régression en tautologie, et un corpus NEUF figeait le
    // comportement courant sans revue — GOLDEN_UPDATE=1 est l'acte conscient
    assert.ok(existsSync(goldenPath), `golden ABSENT pour ${f} — GOLDEN_UPDATE=1 pour le (re)créer`);
    assert.equal(rendered, readFileSync(goldenPath, 'utf8'), `golden drift for ${f} (GOLDEN_UPDATE=1 to refresh)`);
  });
}

const rejectDir = here('./corpus/reject/');
for (const f of readdirSync(rejectDir).filter((f) => f.endsWith('.flux')).sort()) {
  test(`reject ${f} errors without throwing (parser total)`, () => {
    const src = readFileSync(rejectDir + f, 'utf8');
    const { errors } = parseFlux(src);
    assert.ok(errors.length > 0, `${f} should NOT parse clean`);
  });
}

// ── typed AST lowering (P0: parse → AST typé) ───────────────────────────────

const goldenAstDir = here('./corpus/golden-ast/');
mkdirSync(goldenAstDir, { recursive: true });

test('every corpus file lowers to a typed AST without throwing + matches AST golden', () => {
  for (const f of readdirSync(corpusDir).filter((f) => f.endsWith('.flux')).sort()) {
    const src = readFileSync(corpusDir + f, 'utf8');
    const { tree } = parseFlux(src);
    const prog = lowerProgram(src, tree);
    assert.equal(prog.kind, 'Program', f);
    assert.ok(prog.stmts.length > 0, `${f}: no statements lowered`);
    const bad = JSON.stringify(prog).match(/"kind":"Error(Expr|Stmt)"/g) ?? [];
    assert.equal(bad.length, 0, `${f}: ${bad.length} Error nodes in AST for a clean parse`);
    const rendered = JSON.stringify(prog, null, 1) + '\n';
    const goldenPath = goldenAstDir + f.replace(/\.flux$/, '.ast.json');
    if (UPDATE) writeFileSync(goldenPath, rendered);
    // [R22] un golden ABSENT doit ÉCHOUER (pas être régénéré en silence) : un fichier perdu
    // convertissait le test de non-régression en tautologie, et un corpus NEUF figeait le
    // comportement courant sans revue — GOLDEN_UPDATE=1 est l'acte conscient
    assert.ok(existsSync(goldenPath), `golden ABSENT pour ${f} — GOLDEN_UPDATE=1 pour le (re)créer`);
    assert.equal(rendered, readFileSync(goldenPath, 'utf8'), `AST golden drift for ${f} (GOLDEN_UPDATE=1 to refresh)`);
  }
});

// ── review regressions (P0 pass-1: 7 lowering findings, each proven by execution) ──

test('review F1/F2: WhenChild child + ForStmt landmark split', () => {
  const src = 'row { when m.on: text "on" }\npanel(slot: side) { for s in slots { renderSlot(s) }}';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const when = prog.stmts[0].children[0];
  assert.equal(when.tag, 'when');
  assert.equal(when.cond.kind, 'Member');
  assert.equal(when.child.tag, 'prim', 'the when-child is the primitive, not the condition');
  const forChild = prog.stmts[1].children[0];
  assert.equal(forChild.tag, 'for');
  assert.equal(forChild.stmt.binder, 's');
  assert.equal(forChild.stmt.coll.kind, 'Ident');
  assert.equal(forChild.stmt.coll.name, 'slots');
  assert.equal(forChild.stmt.children.length, 1, 'la flèche = le cas à UN enfant (S2)');
  assert.equal(forChild.stmt.children[0].tag, 'expr');
  assert.equal(forChild.stmt.children[0].expr.kind, 'Call');
});

test('review F3/F4: operator recovery is comment-proof', () => {
  const src = 'x = a //-\n + b\ny = a //x\n <= b';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  assert.equal(prog.stmts[0].value.op, '+');
  assert.equal(prog.stmts[1].value.op, '<=');
});

test('review F5: nested kind args with negative bounds', () => {
  const src = 'record R { bands: vec(osc(-100, 100), 4) }';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const band = prog.stmts[0].fields[0].kind;
  assert.equal(band.name, 'vec');
  assert.equal(band.args.length, 2);
  const osc = band.args[0];
  assert.equal(osc.tag, 'kind');
  assert.equal(osc.kind.name, 'osc');
  assert.deepEqual(osc.kind.args, [{ tag: 'num', value: -100 }, { tag: 'num', value: 100 }]);
  assert.deepEqual(band.args[1], { tag: 'num', value: 4 });
});

test('review F6/F7: paren range via RANGE node + labeled args comment-proof', () => {
  const src = 'p = (a //..\n, b)\nz = f(x: //c\n y)';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const items = prog.stmts[0].value.items;
  assert.equal(items.length, 2, 'a comment ".." must not create a range');
  assert.equal(items[0].rangeTo, null);
  const args = prog.stmts[1].value.args;
  assert.equal(args.length, 1);
  assert.equal(args[0].label, 'x');
  assert.equal(args[0].value.name, 'y');
});

test('AST shapes: indicator pipeline', () => {
  const src = 'plot rsi(close, input(14))';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const plot = prog.stmts[0];
  assert.equal(plot.kind, 'Plot');
  const call = plot.exprs[0];
  assert.equal(call.kind, 'Call');
  assert.equal(call.callee.name, 'rsi');
  assert.equal(call.args.length, 2);
  assert.equal(call.args[0].value.name, 'close');
  assert.equal(call.args[1].value.kind, 'Input');
  assert.equal(call.args[1].value.def.value, 14);
});

test('AST shapes: input — défaut CONST négatif (input(-5)) ET calculé (input(1+2)) : grammaire addExpr → foldConst', () => {
  const inpOf = (s) => lowerProgram(s, parseFlux(s).tree).stmts[0].exprs[0];
  const inp = inpOf('plot input(-5)');
  assert.equal(inp.kind, 'Input', 'input(-5) = InputExpr, PAS un Call (le bug le faisait tomber en Call → ErrUnbound)');
  assert.equal(inp.def.kind, 'Number', 'le défaut Neg(Number) est const-foldé en un Number littéral');
  assert.equal(inp.def.value, -5, 'valeur = -5 (un mutant `-value → value` donnerait +5)');
  assert.equal(inpOf('plot input(-5.5)').def.value, -5.5, 'float négatif');
  assert.equal(inpOf('plot input(128)').def.value, 128, 'positif INTACT');
  // toutes les formes d'input PARSENT proprement (0 erreur de parse) — défaut négatif, plage négative, énum, non-const
  for (const s of ['plot input(-5)', 'plot input(5, -10..10)', 'plot input(-5, -10..0)', 'plot input(["a","b"])', 'plot input(-close)', 'plot input(true)']) {
    assert.equal(parseFlux(s).errors.length, 0, `parse propre : ${s}`);
  }
  // SÉMANTIQUE : infer PROPRE (le bug donnait [ErrUnbound] « input ») ; défaut non-const → ErrArg
  const errs = (s) => inferProgram(lowerProgram(s, parseFlux(s).tree)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
  const dagInp = (s) => lowerToDag(lowerProgram(s, parseFlux(s).tree), inferProgram(lowerProgram(s, parseFlux(s).tree))).dag.nodes.find((nd) => nd.o.op === 'input').o;
  assert.deepEqual(errs('plot input(-5)'), [], 'input(-5) infère proprement (plus d’ErrUnbound)');
  assert.deepEqual(errs('plot input(-5.5) + close'), [], 'float négatif infère proprement');
  assert.deepEqual(errs('plot input(-close)'), ['ErrArg'], 'défaut négatif NON-const → ErrArg (pas un crash)');
  assert.equal(inpOf('plot input(--5)').def.value, 5, 'double négation const-foldée récursivement : --5 = 5 (valide)');
  // défaut CONST calculé (input(1+2)/input(60*24)) : foldé en Number ; non-const → ErrArg
  assert.equal(inpOf('plot input(1 + 2)').def.value, 3, 'input(1+2) = 3');
  assert.equal(inpOf('plot input(60 * 24)').def.value, 1440, 'input(60*24) = 1440');
  assert.equal(inpOf('plot input(2 * 3 + 4)').def.value, 10, 'précédence via nesting : 2*3+4 = 10');
  assert.deepEqual(errs('plot input(1 + 2)'), [], 'const calculé infère proprement (LIT)');
  assert.deepEqual(errs('plot input(close + 5)'), ['ErrArg'], 'défaut calculé NON-const → ErrArg');
  assert.deepEqual(errs('plot input(sma(close, 20))'), ['ErrArg'], 'défaut = appel non-const → ErrArg');
  // Paren déballé par foldConst (défaut ET bornes) — sans quoi la borne parenthésée était droppée du dag
  assert.equal(inpOf('plot input((2 + 3) * 4)').def.value, 20, 'Paren défaut : (2+3)*4 = 20');
  assert.equal(inpOf('plot input(-(3 * 4))').def.value, -12, 'Paren dans Neg : -(3*4) = -12');
  const rngP = dagInp('plot input(5, (1 + 2)..(4 * 3))');
  assert.equal(rngP.lo, 3, 'borne LO parenthésée foldée + LUE par dag (le [MED] : sinon droppée)');
  assert.equal(rngP.hi, 12, 'borne HI parenthésée');
  // non-fini (Infinity/NaN) → non foldé → reste Binary → ErrArg (un défaut non-fini est invalide)
  assert.deepEqual(errs('plot input(1 / 0)'), ['ErrArg'], 'défaut Infinity → ErrArg');
  assert.deepEqual(errs('plot input(0 / 0)'), ['ErrArg'], 'défaut NaN → ErrArg');
  assert.deepEqual(errs('plot input(1 / 0 + 2)'), ['ErrArg'], 'sous-terme non-fini ⇒ + pas foldé → reste Binary → ErrArg');
  // défaut LITTÉRAL débordant (1e400 → Number(±Infinity) via le lexer) : le garde du cas Input d'infer
  // ferme le contrat (le garde Number.isFinite de foldConst ne vivait QUE dans la branche Binary).
  assert.deepEqual(errs('plot input(1e400)'), ['ErrArg'], 'défaut littéral non-fini (1e400→Infinity) → ErrArg');
  assert.deepEqual(errs('plot input(-1e400)'), ['ErrArg'], 'défaut littéral -Infinity (Neg foldé) → ErrArg');
  // % modulo (Binary, ESPACÉ) foldé comme +−*/ ; `10%` (Pct) est un pourcentage, jamais touché par foldConst
  assert.equal(inpOf('plot input(10 % 3)').def.value, 1, 'modulo espacé foldé : 10 % 3 = 1');
  // BORNES de plage NÉGATIVES (même famille de fold) : dag DOIT les lire, sinon le clamp du knob est non-borné bas
  assert.deepEqual(errs('plot input(5, -10..10)'), [], 'plage à borne négative infère proprement');
  assert.deepEqual(errs('plot input(5, -100..-10)'), ['ErrArg'], 'défaut 5 ∉ [-100,-10]');
  assert.deepEqual(errs('plot input(-5, -10..-1)'), [], '-5 ∈ [-10,-1]');
  const rng = dagInp('plot input(5, -10..10)');
  assert.equal(rng.lo, -10, 'dag LIT la borne basse négative (sans le fold sur les extras, droppée → clamp non-borné)');
  assert.equal(rng.hi, 10);
  assert.equal(dagInp('plot input(-5)').def, -5, 'dag def = -5');
  // clamp runtime end-to-end : un override SOUS la borne basse négative est bien clampé (interp≡wasm)
  const dag = lowerToDag(lowerProgram('plot input(5, -10..10)', parseFlux('plot input(5, -10..10)').tree), inferProgram(lowerProgram('plot input(5, -10..10)', parseFlux('plot input(5, -10..10)').tree))).dag;
  const id = dag.nodes.find((nd) => nd.o.op === 'input').id;
  const z = () => new Float64Array(2);
  const got = runDag(dag, { time: z(), open: z(), high: z(), low: z(), close: z(), volume: z() }, new Map([[id, -1000]])).sinks[0].columns[0][0];
  assert.equal(got, -10, 'override -1000 clampé à la borne basse -10 (le bug : borne droppée → -1000 non-clampé)');
  // BRAS HI du fold (asymétrie corrigée) : une borne HAUTE négative doit aussi être lue par dag + clamper
  const rngH = dagInp('plot input(-5, -10..-1)');
  assert.equal(rngH.hi, -1, 'dag LIT la borne HAUTE négative (mutant foldNeg(es[1])→es[1] la dropperait → clamp haut non-borné)');
  assert.equal(rngH.lo, -10);
  const dagH = lowerToDag(lowerProgram('plot input(-5, -10..-1)', parseFlux('plot input(-5, -10..-1)').tree), inferProgram(lowerProgram('plot input(-5, -10..-1)', parseFlux('plot input(-5, -10..-1)').tree))).dag;
  const idH = dagH.nodes.find((nd) => nd.o.op === 'input').id;
  assert.equal(runDag(dagH, { time: z(), open: z(), high: z(), low: z(), close: z(), volume: z() }, new Map([[idH, 1000]])).sinks[0].columns[0][0], -1, 'override +1000 clampé à la borne HAUTE négative -1');
  // Follow-up #12 (+ revue passe-1) : une BORNE de plage lo..hi doit être un NOMBRE CONSTANT FINI (nœud
  // `Number` AST — le contrat exact que dag.ts lit). Sinon elle était DROPPÉE SILENCIEUSEMENT du dag → knob
  // non-borné sans diagnostic. Rejetée désormais dans les 3 cas : non-const (`close`, `1/0`→Binary), autre
  // TYPE (Bool/Pct/Span portent un synth cv mais kind≠Number ⇒ le dag les droppe aussi), ou non-finie
  // (`1e400`→Number(Infinity)). UNE erreur par borne (pas de cascade inverted).
  assert.deepEqual(errs('plot input(5, close..10)'), ['ErrArg'], 'borne LO non-const (close = données live) → ErrArg');
  assert.deepEqual(errs('plot input(5, 2..(close))'), ['ErrArg'], 'borne HI non-const (close) → ErrArg');
  assert.deepEqual(errs('plot input(5, 0..(1 / 0))'), ['ErrArg'], 'borne HI non-const (1/0 reste Binary) → ErrArg (avant : droppée en silence)');
  assert.deepEqual(errs('plot input(5, (1 / 0)..10)'), ['ErrArg'], 'borne LO non-const (1/0) → ErrArg (UNE fois, pas de cascade inverted)');
  assert.deepEqual(errs('plot input(5, 0..1e400)'), ['ErrArg'], 'borne HI Number NON-FINIE (1e400→Infinity) → ErrArg');
  assert.deepEqual(errs('plot input(1, true..10)'), ['ErrArg'], 'borne LO Bool (true : cv=1 mais kind≠Number) → ErrArg (bypassait une garde cv-only — revue passe-1)');
  assert.deepEqual(errs('plot input(1, 2..false)'), ['ErrArg'], 'borne HI Bool (false) → ErrArg');
  // contrôle : une plage CONST FINIE (nœuds Number, arithmétique foldée comprise) reste acceptée
  assert.deepEqual(errs('plot input(20, 2..200)'), [], 'plage const finie 2..200 → OK');
  assert.deepEqual(errs('plot input(5, -10..10)'), [], 'plage const négative finie → OK');
  assert.deepEqual(errs('plot input(5, (1 + 2)..(4 * 3))'), [], 'plage arithmétique foldée en Number 3..12 → OK (pas de sur-rejet)');
  // revue sceau : une borne LONE half-open `input(d, x)` (dag.ts:496 lit x.value comme `lo` MÊME sans `..`) —
  // le check est hoisté hors `if (x.rangeTo)` pour la valider aussi. Malformée → ErrArg (`input(5, 1e400)`
  // était PIRE que le bug origine : lo=Infinity dans l'IR → override empoisonné au runtime) ; bien formée → OK.
  assert.deepEqual(errs('plot input(5, close)'), ['ErrArg'], 'borne LONE non-const (close) → ErrArg (le symptôme #12 origine, en forme lone)');
  assert.deepEqual(errs('plot input(5, 1e400)'), ['ErrArg'], 'borne LONE non-finie (1e400 → lo=Infinity) → ErrArg (empoisonnait le knob au runtime)');
  assert.deepEqual(errs('plot input(5, true)'), ['ErrArg'], 'borne LONE Bool → ErrArg');
  assert.deepEqual(errs('plot input(5, (1 / 0))'), ['ErrArg'], 'borne LONE non-const (1/0) → ErrArg');
  // #13 : une borne LONE `input(d, lo)` = un PLANCHER — le défaut doit être ≥ lo (cohérence avec les plages).
  assert.deepEqual(errs('plot input(5, 7)'), ['ErrArg'], 'borne LONE : défaut 5 SOUS le plancher 7 → ErrArg (#13 ; avant : clampé en silence)');
  assert.deepEqual(errs('plot input(10, 7)'), [], 'borne LONE bien formée : défaut 10 ≥ plancher 7 → OK (Number fini accepté)');
  assert.deepEqual(errs('plot input(7, 7)'), [], 'borne LONE : défaut 7 = plancher 7 → OK');
  // #14 : une borne/plage exige un défaut NUMÉRIQUE — un défaut bool (signal)/source (dim)/string avec une
  // borne était SILENCIEUSEMENT accepté (borne dénuée de sens sur un knob non-numérique). Distinct de #12/#13.
  assert.deepEqual(errs('plot input(true, 2..200)'), ['ErrArg'], 'défaut Bool + plage numérique → ErrArg (#14 ; avant : accepté en silence)');
  assert.deepEqual(errs('plot input(close, 2..200)'), ['ErrArg'], 'défaut source (close) + plage → ErrArg');
  assert.deepEqual(errs('plot input(true, 7)'), ['ErrArg'], 'défaut Bool + borne lone → ErrArg');
  assert.deepEqual(errs('plot input(close, 7)'), ['ErrArg'], 'défaut source + borne lone → ErrArg');
  // contrôle : un défaut non-numérique SANS borne reste OK (inchangé)
  assert.deepEqual(errs('plot input(true)'), [], 'défaut Bool SANS borne → OK (inchangé)');
  assert.deepEqual(errs('plot input(close)'), [], 'défaut source SANS borne → OK (inchangé)');
  // ── Batch durcissement input() (audit exhaustif) ──
  // H3 : un défaut Dec est borné comme un Number (plage + plancher lone) — les checks testaient d.kind Number seul.
  assert.deepEqual(errs('x = input(1.5d, 3..200)\nplot close'), ['ErrArg'], 'H3 défaut Dec 1.5 SOUS la plage 3..200 → ErrArg');
  assert.deepEqual(errs('x = input(5.0d, 3..200)\nplot close'), [], 'H3 défaut Dec 5.0 dans la plage → OK');
  assert.deepEqual(errs('x = input(1.5d, 5)\nplot close'), ['ErrArg'], 'H3 défaut Dec 1.5 SOUS le plancher lone 5 → ErrArg');
  // H8 : le défaut IDENT est jugé sur le KIND RÉSOLU (§3.2.4c l.167) — color/record/série-num-non-const rejetés
  // (subsume #15), source/const/horloge/énum admis. Référentiel : bind ≡ forme directe.
  assert.deepEqual(errs('x = input(up)\nplot close'), ['ErrArg'], 'H8 défaut color (up) → ErrArg');
  assert.deepEqual(errs('x = input(bar)\nplot close'), ['ErrArg'], 'H8 défaut record (bar) → ErrArg');
  // la famille des SCALAIRES CALCULÉS (dimension annulée/erasée) est rejetée — chacun un kind DISTINCT (pins de
  // couverture-mutation, revue passe-2) : ratio (÷), num (dimensionless), quantity (±), osc (oscillateur). subsume #15.
  assert.deepEqual(errs('s = close / open\nx = input(s)\nplot close'), ['ErrArg'], 'H8 défaut ratio (close/open, bind) → ErrArg');
  assert.deepEqual(errs('s = close / open\nx = input(s, 0..1)\nplot close'), ['ErrArg'], 'H8 ratio + borne → UNE ErrArg (H8→top, #14 skippé : pas de double)');
  assert.deepEqual(errs('s = math.log(close)\nx = input(s)\nplot close'), ['ErrArg'], 'H8 défaut num (math.log, dimensionless) → ErrArg (LE cas #15 headline)');
  assert.deepEqual(errs('s = close + open\nx = input(s)\nplot close'), ['ErrArg'], 'H8 défaut quantity (close+open, dim erasée) → ErrArg');
  assert.deepEqual(errs('s = rsi(close, 14)\nx = input(s)\nplot close'), ['ErrArg'], 'H8 défaut osc (rsi, oscillateur) → ErrArg');
  // + les AUTRES kinds non-admissibles ATTEIGNABLES (couverture-mutation AIRTIGHT de l'allowlist — passe-3) :
  assert.deepEqual(errs('o = ["a", "b"]\nx = input(o)\nplot close'), ['ErrArg'], 'H8 défaut vec (liste via bind, refactor énum) → ErrArg');
  assert.deepEqual(errs('s = superTrend(14).dir\nx = input(s)\nplot close'), ['ErrArg'], 'H8 défaut dir (direction) → ErrArg');
  assert.deepEqual(errs('sc = scene {}\nx = input(sc)\nplot close'), ['ErrArg'], 'H8 défaut ui (scene) → ErrArg');
  assert.deepEqual(errs('r = (1..2)\nx = input(r)\nplot close'), ['ErrArg'], 'H8 défaut opaque (range nu) → ErrArg');
  // depth (le 19ᵉ et dernier kind du lattice) : ATTEIGNABLE via un payload de variant (annotation de TYPE
  // `variant R { C(depth) }`, destructuré par match) — PAS via une expression de valeur (d'où ma 1ʳᵉ croyance
  // erronée « inatteignable » : je n'avais sondé que les producteurs d'expression). Correctement REJETÉ :
  assert.deepEqual(errs('variant R { C(depth) }\nr = C(5)\ny = match r { C(v) -> input(v) }\nplot close'), ['ErrArg'], 'H8 défaut depth (payload de variant) → ErrArg (tue le DERNIER widen-mutant)');
  // ADMIT-side (narrow-mutants) : un défaut const via BIND passe par la gate H8 (le const DIRECT passe par sa
  // branche dédiée Bool/String) — retirer signal/string de l'allowlist les sur-rejetterait sans qu'un test tombe.
  assert.deepEqual(errs('k = true\ny = input(k)\nplot close'), [], 'H8 admet signal via bind const (k=true) → OK (tue le narrow-mutant retire-signal)');
  assert.deepEqual(errs('t = "x"\ny = input(t)\nplot close'), [], 'H8 admet string via bind const (t="x") → OK (tue le narrow-mutant retire-string)');
  assert.deepEqual(errs('sel = input(["a", "b"])\ny = input(sel)\nplot close'), [], 'H8 admet variant via bind (sel=input([...])→variant) → OK (tue le narrow-mutant retire-variant)');
  // `top` = sentinelle anti-double-erreur : un défaut ident DÉJÀ en erreur (close+volume → ErrDim) est SKIPPÉ par
  // la gate → UNE seule erreur (pas de 2ᵉ ErrArg redondante). Retirer `top` de l'allowlist doublerait l'erreur.
  assert.deepEqual(errs('s = close + volume\ny = input(s)\nplot close'), ['ErrDim'], 'H8 skip `top` (défaut ident errored) → UNE erreur (tue le narrow-mutant retire-top : pas de double)');
  assert.deepEqual(errs('x = input(close)\nplot close'), [], 'H8 défaut source (close) → OK');
  assert.deepEqual(errs('k = 20\nx = input(k)\nplot close'), [], 'H8 défaut const via bind (k=20→lit) → OK (référentiel)');
  assert.deepEqual(errs('c = tf("1d")\nx = input(c)\nplot close'), [], 'H8 défaut horloge (bind) → OK (§3.2.4c l.216)');
  // DIM-source (choix owner : `input(source)` = SÉLECTEUR de sources-FEUILLES, façon PineScript input.source) : SEULES les
  // sources-feuilles HOST_REF price/volume/time (close/open/high/low/hl2/hlc3/ohlc4/volume/time) sont un défaut valide —
  // l'UI d'input les sélectionne dans un dropdown, elle ne peut PAS représenter une formule (ema, (high+low)/2). PROVENANCE
  // via un WeakSet keyed sur l'IDENTITÉ du synth (infer.ts :319) : un bind (env.bind stocke l'objet) + un Paren (retour
  // direct) préservent l'identité ⇒ restent sources ; TOUTE opération (Neg/Binary/join/ema…) crée un NOUVEL objet ⇒
  // auto-non-source. RÉFÉRENTIEL TOTAL : `input(<expr>)` littéral ≡ `x=<expr>; input(x)` bind (dispatch route les 2 par synthExpr+H8).
  // — sources-feuilles + ALIASING PUR → ADMIS :
  assert.deepEqual(errs('x = input(volume)\nplot close'), [], 'source-feuille : volume');
  assert.deepEqual(errs('x = input(time)\nplot close'), [], 'source-feuille : time (≠ duration, même dim {T:1})');
  assert.deepEqual(errs('s = close\nx = input(s)\nplot close'), [], 'aliasing : bind s=close (identité du synth préservée)');
  assert.deepEqual(errs('a = close\nb = a\nx = input(b)\nplot close'), [], 'aliasing : bind 2 niveaux');
  assert.deepEqual(errs('x = input((close))\nplot close'), [], 'aliasing : Paren (close) (retour direct)');
  // — toute VALEUR CALCULÉE (même kind price/vol/time) → REJETÉE ≡ son littéral (nouvel objet ⇒ hors WeakSet) :
  assert.deepEqual(errs('e = ema(close, 20)\nx = input(e)\nplot close'), ['ErrArg'], 'calculé : ema-bind (Call → PRICE mais PAS source-feuille)');
  assert.deepEqual(errs('x = input(ema(close, 20))\nplot close'), ['ErrArg'], 'calculé LITTÉRAL : input(ema(…)) ≡ son bind (RÉFÉRENTIEL — plus de dispatch-else asymétrique)');
  assert.deepEqual(errs('hl = (high + low) / 2\nx = input(hl)\nplot close'), ['ErrArg'], 'calculé : (high+low)/2 (Binary → synth frais)');
  assert.deepEqual(errs('d = close - open\nx = input(d)\nplot close'), ['ErrArg'], 'calculé : close-open (level)');
  assert.deepEqual(errs('x = input(-close)\nplot close'), ['ErrArg'], 'calculé : Neg -close (spread {...v} ⇒ nouvel objet — FERME le leak de propagation)');
  assert.deepEqual(errs('x = input(close + na)\nplot close'), ['ErrArg'], 'calculé : close+na (binary na-shortcut, b=na → COPIE {...a} ⇒ hors WeakSet)');
  assert.deepEqual(errs('x = input(na + close)\nplot close'), ['ErrArg'], 'calculé : na+close (binary na-shortcut SYMÉTRIQUE, a=na → COPIE {...b} — pin l’AUTRE branche du na-shortcut)');
  assert.deepEqual(errs('x = input(if close > open then close else open)\nplot close'), ['ErrArg'], 'calculé : conditionnel (joinBranches → synth frais)');
  assert.deepEqual(errs('sp = 200 bars\nx = input(sp)\nplot close'), ['ErrArg'], 'non-série : span (barspan I:1)');
  assert.deepEqual(errs('td = time - time\nx = input(td)\nplot close'), ['ErrArg'], 'non-série : durée (time-time→DURATION)');
  // leaks de RETOUR-PAR-IDENTITÉ trouvés au sceau pass-1 (nz 1-arg + match mono-branche retournaient l'opérande-source
  // par identité) → COPIÉS {...} (infer.ts :1435, :1645) ⇒ hors WeakSet. Twins (2-arg/2-bras via joinBranches) = contrôles.
  assert.deepEqual(errs('x = input(nz(close))\nplot close'), ['ErrArg'], 'calculé : nz(close) 1-arg (na→0, opération) — leak retour-identité fermé (COPIE {...a0})');
  assert.deepEqual(errs('x = input(nz(close, 0))\nplot close'), ['ErrArg'], 'contrôle : nz(close,0) 2-arg → joinBranches (synth frais, déjà non-source)');
  assert.deepEqual(errs('variant R { C }\nr = C\nx = input(match r { C -> close })\nplot close'), ['ErrArg'], 'calculé : match mono-branche (sélection) — leak retour-identité fermé (COPIE {...bodyK})');
  // H10/H11 : une énum = liste NON VIDE d'étiquettes DISTINCTES.
  assert.deepEqual(errs('x = input(["a","a"])\nplot close'), ['ErrArg'], 'H10 énum à étiquettes DUPLIQUÉES → ErrArg');
  assert.deepEqual(errs('x = input([1, 2])\nplot close'), ['ErrArg'], 'H10/H11 énum à étiquettes NON-STRING (num DISTINCTES, échappent au check distinct) → ErrArg (garde all-string :1027)');
  assert.deepEqual(errs('x = input([1, "a"])\nplot close'), ['ErrArg'], 'H10/H11 énum à étiquettes MIXTES (num + string) → ErrArg');
  assert.deepEqual(errs('x = input([])\nplot close'), ['ErrArg'], 'H11 énum VIDE → ErrArg');
  assert.deepEqual(errs('x = input(["only"])\nplot close'), [], 'H11 énum mono-choix → OK (by-design)');
  assert.deepEqual(errs('x = input(["a","b"])\nplot close'), [], 'énum valide → OK (contrôle)');
  // >1 plage (:1083) : deux plages lo..hi → la 2ᵉ masque la 1ʳᵉ → ErrArg (une seule plage/input). Def valide dans
  // les DEUX plages pour isoler cette erreur du check def-hors-plage (branche trouvée par énumération, pas le sceau).
  assert.deepEqual(errs('plot input(50, 20..200, 30..400)'), ['ErrArg'], '>1 plage (2 ranges, def valide dans les 2) → UNE ErrArg (masquage :1083)');
  // frontières INCLUSIVES de plage (archétype `<` vs `<=`) : def==lo, def==hi, et plage dégénérée lo==hi sont
  // VALIDES (§3.2.4c : val ∈ [lo,hi], lo ≤ hi) — épingle les opérateurs `<`/`>` contre un refactor `<=`/`>=` muet.
  assert.deepEqual(errs('plot input(2, 2..200)'), [], 'frontière def == borne BASSE (inclusif) → OK (:1062, tue le mutant <→<=)');
  assert.deepEqual(errs('plot input(200, 2..200)'), [], 'frontière def == borne HAUTE (inclusif) → OK (:1062, tue le mutant >→>=)');
  assert.deepEqual(errs('plot input(5, 5..5)'), [], 'plage dégénérée lo==hi (lo ≤ hi admis) → OK (:1061, tue le mutant >→>=)');
  // plage INVERSÉE (:1061) — AUCUN test ne la feed (tous lo<hi ou lo==hi). Distinguée du mutant `:1061→false`
  // SEULEMENT par un défaut NON-numérique : defVal undefined → :1062 ne fire PAS, mais :1061 (inversée) ET #14
  // (non-num + borne) firent ADDITIVEMENT → 2 diagnostics. (Défaut numérique = équivalent : :1062 remplace :1061.)
  assert.deepEqual(errs('x = input("x", 200..2)\nplot close'), ['ErrArg', 'ErrArg'], 'plage inversée + défaut NON-num → inversée(:1061) ET #14 = 2 diagnostics (tue le mutant :1061→false)');
  assert.deepEqual(errs('plot input(5, 200..2)'), ['ErrArg'], 'plage inversée + défaut num → 1 seul (:1062 ombre :1061, cas équivalent — contrôle)');
  // le PAYLOAD des ctors d'énum (`[]`, nullaire) est OBSERVABLE via un match : un ctor nullaire est un member-tag
  // (pilote l'exhaustivité) ; un payload non-vide en ferait un binding/wildcard → exhaustivité bypassée EN SILENCE.
  assert.deepEqual(errs('mode = input(["ema","sma","wma"])\ny = match mode { ema -> 1 }\nplot close'), ['ErrTotalMatch'], 'match NON-exhaustif sur énum-input → ErrTotalMatch (tue le mutant payload []→[LIT])');
  assert.deepEqual(errs('mode = input(["ema","sma","wma"])\ny = match mode { ema -> 1; sma -> 2; wma -> 3 }\nplot close'), [], 'match exhaustif sur énum-input → OK (contrôle)');
  // Finding-sceau 1 : un knob à PLAGE porte cvMax (capacité) mais PAS cv (non-const) — c'est ce qui le rend illégal
  // en position COMPILE-TIME-CONST. Observateur = l'index de delay `close[k]` (:906) exige un const. Muter
  // `:1058 cvMax:hi.cv`→`cv:hi.cv` faisait accepter `close[input(0,0..5)]` (se fige à 5, ignore le knob → mis-compile).
  assert.deepEqual(errs('plot close[input(0, 0..5)]'), ['ErrTotal'], 'knob à plage (SANS cv) en index de delay = position const → ErrTotal (tue le mutant cvMax→cv)');
  // Finding-sceau 2 : badLo non-fini (:1050) d'une borne LONE — un lo Infinity qui fuit N'est PAS re-attrapé si le
  // défaut est NON-num (pas de check plancher). `input(close, 1e400)` : badLo(∞) + #14(non-num) = 2 diagnostics.
  assert.deepEqual(errs('plot input(close, 1e400)'), ['ErrArg', 'ErrArg'], 'borne LONE non-finie + défaut non-num → badLo(:1050) ET #14 = 2 (tue le mutant isFinite→null)');
  // FUITE RÉFÉRENTIELLE (revue observateurs) : un défaut Ident CONST (`k=5; input(k)`) DOIT être ≡ `input(5)` —
  // runtime-ajustable, PAS const-folable. La branche Ident strip cv/cvMax (le bind les portait, d'où la fuite).
  assert.deepEqual(errs('k = 0\np = close[input(k)]\nplot p'), ['ErrTotal'], 'input(k) en index de delay → ErrTotal comme input(0) (cv strippé — tue la fuite cv)');
  assert.deepEqual(errs('k = 20\nw = window(close, input(k))\nplot w'), ['ErrTotal'], 'input(k) en capacité window → ErrTotal comme input(20) (cvMax strippé — tue la fuite cvMax)');
  // #13-Ident : le check plancher/plage lit maintenant la valeur CONST d'un défaut Ident (capturée AVANT le strip
  // cv) → un défaut const-bind est référentiel avec un défaut littéral. Une source (cv undefined) saute le check.
  assert.deepEqual(errs('k = 5\nx = input(k, 7)\nplot close'), ['ErrArg'], '#13-Ident : défaut const-bind 5 SOUS le plancher 7 → ErrArg (référentiel avec input(5,7))');
  assert.deepEqual(errs('k = 300\nx = input(k, 5..200)\nplot close'), ['ErrArg'], '#13-Ident : défaut const-bind 300 HORS plage 5..200 → ErrArg');
  assert.deepEqual(errs('k = 10\nx = input(k, 7)\nplot close'), [], '#13-Ident : défaut const-bind 10 ≥ plancher 7 → OK (contrôle, pas de sur-rejet)');
  assert.deepEqual(errs('s = close\nx = input(s, 7)\nplot close'), ['ErrArg'], '#13-Ident : défaut SOURCE (cv undefined) + borne → #14 seul, check plancher SAUTÉ (correct)');
  // #13-Ident/Finding-A : un const-bind NON-lit (bool→signal cv=0/1, pct→ratio cv=0.5) porte un cv NUMÉRIQUE mais
  // n'est PAS un nombre → NE DOIT PAS cascader un plancher/plage PARASITE (garde base.kind.k==='lit', :1013). Le
  // pré-fix donnait 2 diagnostics (le #14/H8 correct + un plancher menteur « défaut 1 » pour `true`).
  assert.deepEqual(errs('b = true\nx = input(b, 7)\nplot close'), ['ErrArg'], '#13-Ident/A : bool-bind (signal cv=1) + borne → #14 SEUL, pas de plancher parasite (≡ input(true,7))');
  assert.deepEqual(errs('k = 50%\nx = input(k, 7)\nplot close'), ['ErrArg'], '#13-Ident/A : pct-bind (ratio cv=0.5) + borne → H8 SEUL, pas de plancher parasite (≡ input(50%,7))');
  // #13-Ident/OVERFLOW-BIND : un bind Number débordé (`k=1e400` → cv=Infinity) résout en `lit` mais échappait au garde
  // de finitude du littéral (:1006). MAINTENANT rejeté (:1023, non-fini) → référentiel avec input(1e400).
  assert.deepEqual(errs('k = 1e400\nx = input(k)\nplot close'), ['ErrArg'], '#13-Ident/overflow : bind Number débordé (cv=Infinity) → ErrArg non-fini (≡ input(1e400))');
  assert.deepEqual(errs('k = 1e400\nx = input(k, 7)\nplot close'), ['ErrArg'], '#13-Ident/overflow : bind débordé + borne → 1 ErrArg non-fini (pas de cascade)');
  assert.deepEqual(errs('k = -1e400\nx = input(k)\nplot close'), ['ErrArg'], '#13-Ident/overflow : bind −Infinity → ErrArg (jumeau NÉGATIF de input(-1e400):180 — tue le mutant `!isFinite`→`===Infinity` qui raterait le signe −)');
  // #13-Ident/B (CLOS) : un Dec-bind (`k=1.5d`) résout en `lit` ; le synth Dec porte sa valeur dans `decVal` (infer.ts case
  // 'Dec', lu par identDefVal `cv ?? decVal`), PAS dans `cv` — le check plancher/plage marche donc pour un Dec-bind SANS
  // toucher le const-fold (qui lit `cv`, resté undefined pour Dec : `close[1.5d]`=ErrTotal, cf. le dernier assert). Littéral ≡ bind.
  assert.deepEqual(errs('k = 1.5d\nx = input(k, 3..200)\nplot close'), ['ErrArg'], '#13-Ident/B : Dec-bind 1.5 SOUS le plancher 3 → ErrArg (via decVal, ≡ input(1.5d,3..200))');
  assert.deepEqual(errs('k = 5.5d\nx = input(k, 3..200)\nplot close'), [], '#13-Ident/B : Dec-bind 5.5 DANS [3,200] → OK (contrôle, pas de sur-rejet)');
  assert.deepEqual(errs('k = 1e400d\nx = input(k)\nplot close'), ['ErrRepr'], '#13-Ident/B (R10-Z6) : Dec-bind hors domaine → UN SEUL ErrRepr à la RACINE (le littéral) — plus de cascade « non-fini (Infinity) » artefact parseFloat (≡ input(1e400d))');
  assert.deepEqual(errs('x = input(1e400d)\nplot close'), ['ErrRepr'], '#13-Ident/B (R10-Z6) : littéral direct ≡ bind — même code, même site (référentiel)');
  assert.deepEqual(errs('k = 1.5d\np = close[input(k)]\nplot p'), ['ErrTotal'], '#13-Ident/B : decVal NE fuit PAS dans le const-fold — un Dec-bind knob reste non-folable en index (cv undefined → ErrTotal)');
  assert.deepEqual(errs('p = close[2d]\nplot p'), ['ErrTotal'], '#13-Ident/B : un décimal ENTIER (2d) en index reste non-const-folable → ErrTotal (pin le sous-cas décimal-entier — un mutant decVal→cv folderait 2d en index 2 valide ; `1.5d` seul ne le distingue pas, ErrTotal via naturalness)');
  // #13-Ident/B (arithmétique DÉCIMALE calculée, obs sceau pass-2) : un défaut d'input CALCULÉ en décimal (`0d-5.5d`)
  // propage `decVal` via combineBinary (le wrapper, si les 2 opérandes portent decVal) → plancher marche (littéral≡bind≡calculé).
  // defRaw lit `identDefVal` pour TOUT le général-else (plus juste Ident). Le const-fold (cv) reste intact (dernier assert).
  assert.deepEqual(errs('x = input(0d - 5.5d, 3..200)\nplot close'), ['ErrArg'], '#13-Ident/B : décimal calculé (0d-5.5d=-5.5) SOUS le plancher 3 → ErrArg (decVal propagé par combineBinary)');
  assert.deepEqual(errs('x = input(2.5d * 2d, 10..200)\nplot close'), ['ErrArg'], '#13-Ident/B : décimal calculé (2.5d*2d=5) SOUS le plancher 10 → ErrArg');
  assert.deepEqual(errs('x = input(1.5d + 1.5d, 3..200)\nplot close'), [], '#13-Ident/B : décimal calculé (1.5d+1.5d=3) == borne inf → OK (inclusif, contrôle, pas de sur-rejet)');
  assert.deepEqual(errs('p = close[1d + 1d]\nplot p'), ['ErrTotal'], '#13-Ident/B : arith décimale (1d+1d) en index reste non-const-folable → ErrTotal (decVal ne fuit PAS dans cv — containment du wrapper)');
  // H2 : les args META sont allowlistés {title,group,tooltip,inline}, DISTINCTS, valeur STRING littérale (pas interp).
  assert.deepEqual(errs('plot input(20, wat:"x")'), ['ErrArg'], 'H2 clé meta INCONNUE → ErrArg');
  assert.deepEqual(errs('plot input(20, title:"a", title:"b")'), ['ErrArg'], 'H2 clé meta DUPLIQUÉE → ErrArg');
  assert.deepEqual(errs('plot input(20, title:"a{close}b")'), ['ErrArg'], 'H2 valeur meta INTERPOLÉE → ErrArg (miroir present-override:76)');
  assert.deepEqual(errs('plot input(20, title:"x", group:"g")'), [], 'H2 metas valides distinctes → OK');
  assert.deepEqual(errs('plot input(20, 2..200, tooltip:"t")'), [], 'H2 range + meta → OK (meta exclue du comptage >1)');
  assert.deepEqual(errs('plot input(20, title:"a", group:"b", tooltip:"c", inline:"d")'), [], 'H2 les 4 clés allowlistées (title/group/tooltip/inline) → OK — épingle CHAQUE clé (retirer une de l\'allowlist → ErrArg)');
  // H5/H6 : un input() MAL FORMÉ (valeur meta non-string, zéro-arg, sans défaut) → message ORIENTÉ (ErrArg) au lieu
  // du trompeur « fonction inconnue input » ; un vrai nom inconnu garde ErrUnbound.
  assert.deepEqual(errs('plot input(20, title:5)'), ['ErrArg'], 'H5 valeur meta non-string → ErrArg orienté (pas « fonction inconnue »)');
  assert.deepEqual(errs('plot input()'), ['ErrArg'], 'H6 input() zéro-arg → ErrArg orienté');
  assert.deepEqual(errs('plot input(title:"x")'), ['ErrArg'], 'H6 input sans défaut → ErrArg orienté');
  assert.deepEqual(errs('plot foobar(1)'), ['ErrUnbound'], 'contrôle : un vrai nom de fonction inconnu garde ErrUnbound');
  // F1 (revue batch) : un défaut Dec NON-FINI est rejeté comme un Number non-fini (parseFloat('1e400d')=Infinity) ;
  // defVal est fini-only → pas de cascade dans les checks plage/plancher (une seule erreur).
  assert.deepEqual(errs('x = input(1e400d)\nplot close'), ['ErrRepr'], 'F1→R10-Z6 : défaut Dec hors domaine (1e400d) → ErrRepr à la RACINE (le littéral, A11) — le « non-fini » Number reste ErrArg (:1208), un f64 n’a pas de domaine de repr');
  assert.deepEqual(errs('x = input(1e400d, 3..1000)\nplot close'), ['ErrRepr'], 'F1→R10-Z6 : Dec hors domaine + range → UNE SEULE ErrRepr (defRaw gaté sur parseDec — la valeur artefact ne cascade pas dans la plage)');
  assert.deepEqual(errs('plot input(1e400, 3..1000)'), ['ErrArg'], 'F1 Number non-fini + range → UNE ErrArg (pas de double)');
  // F2 (revue batch) : un na-bind est rejeté comme `input(na)` direct (`bot` retiré de l'allowlist H8 — référentiel).
  assert.deepEqual(errs('nn = na\nx = input(nn)\nplot close'), ['ErrArg'], 'F2 défaut na via bind → ErrArg (aligné sur input(na) direct)');
});

// MATRICE EXHAUSTIVE input() — chaque POSITION (défaut · borne · meta) × chaque KIND × chaque FORME (littéral · bind ·
// paren · calculé). Le contrat complet en un seul endroit : tout ce qui n'est pas ici EST une régression. Le défaut ET
// les bornes sont jugés RÉFÉRENTIELLEMENT (kind résolu `lit` + valeur `cv ?? decVal`), donc littéral ≡ bind ≡ calculé.
test('input() — matrice EXHAUSTIVE (défaut × borne × meta, chaque kind × forme)', () => {
  const errs = (s) => inferProgram(lowerProgram(s, parseFlux(s).tree)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
  const M = [
    // A. DÉFAUT const-kinds → admis
    ['A num', 'x=input(5)', []], ['A float', 'x=input(5.5)', []], ['A neg', 'x=input(-5)', []], ['A dec', 'x=input(1.5d)', []],
    ['A bool-t', 'x=input(true)', []], ['A bool-f', 'x=input(false)', []], ['A str', 'x=input("x")', []], ['A enum', 'x=input(["a","b"])', []],
    ['A calc-num', 'x=input(1+1)', []], ['A calc-dec', 'x=input(5d-1d)', []],
    // B. DÉFAUT sources-feuilles + aliasing → admis
    ['B close', 'x=input(close)', []], ['B open', 'x=input(open)', []], ['B high', 'x=input(high)', []], ['B low', 'x=input(low)', []],
    ['B hl2', 'x=input(hl2)', []], ['B hlc3', 'x=input(hlc3)', []], ['B ohlc4', 'x=input(ohlc4)', []], ['B volume', 'x=input(volume)', []],
    ['B time', 'x=input(time)', []], ['B bind', 's=close\nx=input(s)', []], ['B bind2', 'a=close\nb=a\nx=input(b)', []],
    ['B paren', 'x=input((close))', []], ['B clock', 'c=tf("1d")\nx=input(c)', []],
    // C. DÉFAUT calculé/non-source → rejeté (littéral ≡ bind)
    ['C ema', 'x=input(ema(close,20))', ['ErrArg']], ['C ema-bind', 'e=ema(close,20)\nx=input(e)', ['ErrArg']],
    ['C hl2calc', 'x=input((high+low)/2)', ['ErrArg']], ['C level', 'x=input(close-open)', ['ErrArg']], ['C negsrc', 'x=input(-close)', ['ErrArg']],
    ['C src+na', 'x=input(close+na)', ['ErrArg']], ['C span', 'x=input(200 bars)', ['ErrArg']], ['C dur', 'x=input(time-time)', ['ErrArg']],
    ['C osc', 'x=input(rsi(close,14))', ['ErrArg']], ['C ratio', 'x=input(close/open)', ['ErrArg']], ['C num', 'x=input(math.log(close))', ['ErrArg']],
    ['C qty', 'x=input(close+open)', ['ErrArg']], ['C color', 'x=input(up)', ['ErrArg']], ['C record', 'x=input(bar)', ['ErrArg']],
    ['C nz', 'x=input(nz(close))', ['ErrArg']], ['C mtf', 'x=input(close@"1d")', ['ErrArg']], ['C delay', 'x=input(close[1])', ['ErrArg']], ['C scaled', 'x=input(close*2)', ['ErrArg']],
    // D. DÉFAUT non-fini / na → rejeté
    ['D ovf-num', 'x=input(1e400)', ['ErrArg']], ['D ovf-dec', 'x=input(1e400d)', ['ErrRepr']], ['D ovf-numb', 'k=1e400\nx=input(k)', ['ErrArg']],
    ['D ovf-decb', 'k=1e400d\nx=input(k)', ['ErrRepr']], ['D ovf-dec-lit', 'x=input(1e400d)', ['ErrRepr']], ['D na', 'x=input(na)', ['ErrArg']], ['D nab', 'nn=na\nx=input(nn)', ['ErrArg']],
    // E. BORNES valides
    ['E range', 'x=input(50, 2..200)', []], ['E lone', 'x=input(50, 7)', []], ['E float-b', 'x=input(50, 2.5..200)', []],
    ['E incl-lo', 'x=input(2, 2..200)', []], ['E incl-hi', 'x=input(200, 2..200)', []],
    // F. BORNES const autres FORMES (décimale/bind/calculée) → admises RÉFÉRENTIELLEMENT
    ['F dec-lo', 'x=input(50, 1.5d..200)', []], ['F dec-hi', 'x=input(50, 2..200.5d)', []], ['F dec-both', 'x=input(2.5d, 1d..5d)', []],
    ['F dec-floor', 'x=input(0.5d, 1d..5d)', ['ErrArg']], ['F const-bind-b', 'k=2\nx=input(5, k..200)', []], ['F computed-b', 'x=input(5, (1+1)..200)', []],
    ['F dec-calc-b', 'x=input(50, (1d+1d)..200)', []], ['F dec-bind-b', 'k=1.5d\nx=input(50, k..200)', []],
    // G. BORNES rejetées (non-const, non-fini, inversée, ET bool/pct/span : kind ≠ lit malgré leur cv)
    ['G non-const', 'x=input(5, close..200)', ['ErrArg']], ['G ovf-lo', 'x=input(5, 1e400..200)', ['ErrArg']], ['G inverted', 'x=input(5, 200..2)', ['ErrArg']],
    ['G ovf-hi', 'x=input(5, 2..1e400)', ['ErrArg']], ['G bool-b', 'x=input(5, true..200)', ['ErrArg']], ['G pct-b', 'x=input(5, 50%..200)', ['ErrArg']], ['G span-b', 'x=input(5, 200 bars..200)', ['ErrArg']],
    // H. DÉFAUT × BORNE : plancher/plage
    ['H floor', 'x=input(5, 7)', ['ErrArg']], ['H over-hi', 'x=input(300, 5..200)', ['ErrArg']], ['H under-lo', 'x=input(1, 2..200)', ['ErrArg']],
    ['H dec-floor', 'x=input(1.5d, 3..200)', ['ErrArg']], ['H dec-calc', 'x=input(0d-5.5d, 3..200)', ['ErrArg']], ['H bind-floor', 'k=5\nx=input(k, 7)', ['ErrArg']],
    // I. #14 : défaut NON-numérique + borne → 1 ErrArg
    ['I src+b', 'x=input(close, 7)', ['ErrArg']], ['I bool+b', 'x=input(true, 7)', ['ErrArg']], ['I str+b', 'x=input("x", 7)', ['ErrArg']], ['I pct+b', 'k=50%\nx=input(k, 7)', ['ErrArg']],
    // J. META
    ['J title', 'x=input(20, title:"x")', []], ['J group', 'x=input(20, group:"g")', []], ['J tooltip', 'x=input(20, tooltip:"t")', []], ['J inline', 'x=input(20, inline:"i")', []],
    ['J unknown', 'x=input(20, wat:"x")', ['ErrArg']], ['J dup', 'x=input(20, title:"a", title:"b")', ['ErrArg']], ['J non-str', 'x=input(20, title:close)', ['ErrArg']],
    // K. CHAÎNES d'opérateurs — foldConst (Number) + le wrapper décimal CHAÎNENT : chaque intermédiaire porte cv/decVal
    ['K num-chain', 'x=input(1+2+3, 10..200)', ['ErrArg']], ['K dec-chain', 'x=input(1d+2d+3d, 10..200)', ['ErrArg']],
    ['K dec-div-chain', 'x=input(decimal.div(decimal.div(10d, 2d, 2), 2d, 2), 10..200)', ['ErrArg']], ['K dec-div-nu (A11 : ÷ NON-FERMÉ)', 'x=input(10d / 2d, 10..200)', ['ErrRepr']], ['K dec-prec', 'x=input(2d * 3d + 4d, 20..200)', ['ErrArg']],
    ['K dec-chain-ok', 'x=input(50d + 50d, 3..200)', []], ['K chain-bound', 'x=input(2, (1d+1d+1d)..200)', ['ErrArg']],
    ['K num-chain-ok', 'x=input(1+2+3, 3..200)', []], ['K dec-chain-mul', 'x=input(2d*2d*2d, 10..200)', ['ErrArg']],
    // L. KNOB NON-CONST : un input(...) est runtime-ajustable → JAMAIS const-folable en aval (borne OU défaut d'un AUTRE
    // input), pour LES DEUX reprs — `cv` (Number) ET `decVal` (décimal) strippés au retour du knob. Angle-mort matrice +
    // métamorphique avant pass-B : un BIND `k=1.5d` (const) porte decVal, mais un KNOB `k=input(1.5d)` ne DOIT pas — sinon
    // faux négatif (knob accepté comme borne const) ET faux positif (`input(y+1d,3..200)` rejeté « défaut 2.5 hors plage »).
    ['L knob-num-bound', 'k=input(5)\nx=input(50, k..200)', ['ErrArg']], ['L knob-dec-bound', 'k=input(1.5d)\nx=input(50, k..200)', ['ErrArg']],
    ['L knob-deccalc-bound', 'k=input(5d-3.5d)\nx=input(50, k..200)', ['ErrArg']], ['L knob-dec-lone', 'k=input(1.5d)\nx=input(50, k)', ['ErrArg']],
    ['L knob-num-def', 'y=input(1.5)\nz=input(y+1, 3..200)', []], ['L knob-dec-def', 'y=input(1.5d)\nz=input(y+1d, 3..200)', []],
    ['L knob-hi-bound', 'k=input(150)\nx=input(50, 2..k)', ['ErrArg']], ['L knob-dechi-bound', 'k=input(1.5d)\nx=input(50, 2..k)', ['ErrArg']], ['L bind-vs-knob', 'k=1.5d\nx=input(50, k..200)', []],
  ];
  for (const [l, prog, exp] of M) assert.deepEqual(errs(prog + '\nplot close'), exp, `matrice input() — ${l} : ${prog.replace(/\n/g, ' ; ')}`);
});

// MÉTAMORPHIQUE : toute FORME syntaxique produisant la valeur V ≡ le littéral V (form-agnostic — synthExpr uniformise).
// Prouve COMBINATOIREMENT que chaînes/parens/imbrications/binds/ops-mixtes se comportent comme leur valeur — plus besoin
// de les énumérer une par une. On teste input(<forme de V>, borne) : la borne fixe, seule la forme varie ⇒ même code.
test('input() — MÉTAMORPHIQUE (toute forme produisant V ≡ le littéral V, en défaut ET en borne)', () => {
  const errs = (s) => inferProgram(lowerProgram(s, parseFlux(s).tree)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
  const G = [ // [valeur, [formes], borneQuiREJETTE (V hors plage), borneQuiPASSE (V dans plage) | null]
    ['6', ['6','1+2+3','3+2+1','(1+2)+3','1+(2+3)','2*3','(2*3)','12/2','(12/2)','((6))','(((6)))','3+3','1+1+1+1+1+1','8-2','2+2+2','(1+2)*2','2*2+2','2+2*2','4*3/2','24/4','6d','1d+2d+3d','(1d+2d)+3d','2d*3d','(2d*3d)','decimal.div(12d, 2d, 0)','((6d))','3d+3d','2d*2d+2d','decimal.div(12d, 4d, 0)*2d'], '10..200', '3..200'],
    ['3', ['3','1+2','(1+2)','1+1+1','6/2','(6/2)','9/3','((3))','3d','1d+2d','(1d+1d+1d)','decimal.div(6d, 2d, 0)','decimal.div(9d, 3d, 0)','(decimal.div(9d, 3d, 0))'], '5..200', '2..200'],
    ['0.25', ['0.25','1/4','(1/2)/2','1/2/2','0.5/2','(0.5)/2','2/8','0.25d','decimal.div(1d, 4d, 2)','decimal.div(decimal.div(1d, 2d, 2), 2d, 2)','decimal.div(0.5d, 2d, 2)'], '3..200', '0.1..1'],
    ['-5.5', ['-5.5','0-5.5','(0-5.5)','-11/2','(-11)/2','0d-5.5d','(0d-5.5d)','0d-1d-4.5d','0d-decimal.div(11d, 2d, 1)','decimal.div(0d-11d, 2d, 1)'], '3..200', null],
  ];
  for (const [v, forms, bRej, bPass] of G) for (const f of forms) {
    assert.deepEqual(errs(`x=input(${f}, ${bRej})\nplot close`), ['ErrArg'], `défaut forme de ${v} sous plancher : ${f}`);
    if (bPass) assert.deepEqual(errs(`x=input(${f}, ${bPass})\nplot close`), [], `défaut forme de ${v} dans plage : ${f}`);
  }
  // idem en position BORNE : input(2, <forme de 3>..200) → ErrArg (2<3) ; input(5, …) → [] (5 dans [3,200])
  for (const f of ['3','1+2','(1+2)','6/2','(6/2)','1+1+1','3d','1d+2d','(1d+1d+1d)','decimal.div(6d, 2d, 0)','(decimal.div(6d, 2d, 0))']) {
    assert.deepEqual(errs(`x=input(2, (${f})..200)\nplot close`), ['ErrArg'], `borne forme de 3, def 2 sous : ${f}`);
    assert.deepEqual(errs(`x=input(5, (${f})..200)\nplot close`), [], `borne forme de 3, def 5 dans : ${f}`);
  }
  // T7a (A11) : la négation DÉCIMALE est LÉGALE et EXACTE — le zéro de la loi `−x ≡ 0−x`
  // porte désormais la REPRÉSENTATION de l'opérande (un `0` f64 face à un décimal était un
  // mélange [ErrRepr] et rejetait `-1.25d` à tort). `-11d/2d` reste rejeté : le `÷` décimal
  // est NON-FERMÉ (scale cible explicite exigé — `decimal.div`).
  for (const f of ['-5.5d', '-1d', '-0.5d']) assert.deepEqual(errs(`x=input(${f})\nplot close`), [], `négation décimale ${f} : légale (A11)`);
  assert.ok(errs('x=input(-11d/2d)\nplot close').length > 0, '÷ décimal non-fermé : rejeté (decimal.div exigé)');
});

test('AST shapes: precedence tree (a - b * c == (a - (b*c)))', () => {
  const src = 'x = a - b * c';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const bind = prog.stmts[0];
  assert.equal(bind.kind, 'Bind');
  assert.equal(bind.value.kind, 'Binary');
  assert.equal(bind.value.op, '-');
  assert.equal(bind.value.rhs.kind, 'Binary');
  assert.equal(bind.value.rhs.op, '*');
});

test('AST shapes: match arms + with-update + clock', () => {
  const src = 'r = match t { Event(k) -> k; _ -> na }\nu = m with {a: 1}\nh = ema(close, 50)@"1d"';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const m = prog.stmts[0].value;
  assert.equal(m.kind, 'Match');
  assert.equal(m.arms.length, 2);
  assert.equal(m.arms[0].patterns.length, 1, 'un motif simple = la liste à un élément (S3)');
  assert.equal(m.arms[0].guard, null, 'pas de garde ⇒ null');
  assert.deepEqual(m.arms[0].patterns[0].tag, 'ctor');
  // F/β : la charge est un MOTIF récursif — une liaison est un pattern {tag:'bind'} à span propre
  assert.deepEqual(m.arms[0].patterns[0].args.map((a) => ({ tag: a.tag, name: a.name })), [{ tag: 'bind', name: 'k' }]);
  const w = prog.stmts[1].value;
  assert.equal(w.kind, 'With');
  assert.equal(w.fields[0].name, 'a');
  const c = prog.stmts[2].value;
  assert.equal(c.kind, 'Clock');
  assert.deepEqual(c.operand, { tag: 'str', value: '1d' });
});

// ── fuzz (gate F1 §7.4: parser/checker TOTAL — accept-one-tree or reject-clean) ──

test('fuzz seedé : pipeline parse→lower→infer ne throw JAMAIS', async () => {
  const { lowerProgram } = await import('./ast.ts');
  const { inferProgram } = await import('./infer.ts');
  let a = 0x5eed;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const alphabet = 'abz_ADZ019 \t\n(){}[]<>=+-*/%.,:;\'"@~|?!→é🙂\\';
  const corpus = readdirSync(corpusDir).filter((f) => f.endsWith('.flux'))
    .map((f) => readFileSync(corpusDir + f, 'utf8'));
  const cases = [];
  for (let i = 0; i < 120; i++) {
    const len = Math.floor(rnd() * 200);
    cases.push(Array.from({ length: len }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join(''));
  }
  for (let i = 0; i < 120; i++) {
    const base = corpus[Math.floor(rnd() * corpus.length)];
    const at = Math.floor(rnd() * base.length);
    const mode = Math.floor(rnd() * 3);
    cases.push(
      mode === 0 ? base.slice(0, at) + base.slice(at + 1 + Math.floor(rnd() * 5)) // delete
      : mode === 1 ? base.slice(0, at) + alphabet[Math.floor(rnd() * alphabet.length)] + base.slice(at) // insert
      : base.slice(at) + base.slice(0, at), // rotate
    );
  }
  for (const src of cases) {
    assert.doesNotThrow(() => {
      const { tree } = parseFlux(src);
      inferProgram(lowerProgram(src, tree));
    }, `pipeline crash on: ${JSON.stringify(src.slice(0, 80))}`);
  }
});

// ÉNUMÉRATION de REJET (fix G5/G6 — audit T3). Le fuzzer ci-dessus n'ASSERTE que doesNotThrow
// (jamais le REJET) ⇒ un parser SUR-PERMISSIF (accepte du charabia) passerait chaque test rapide.
// Ici : un corpus de CLASSES malformées (parser) + de bords sémantiques (infer/ast — bords G6),
// chacun DOIT être refusé (erreur de parse OU diagnostic d'erreur, avec le code exact quand donné).
// Une garde relâchée = un cas ACCEPTÉ = ROUGE ; les cas sémantiques MORDENT les gardes d'infer.ts.
// ⚠ BORD DÉCOUVERT (T3, en attente décision owner — PAS un bug de correction) : la détection de
// cycle de type n'est COMPLÈTE que pour l'auto-inclusion DIRECTE (`variant V { C(V) }` → ErrTotalType,
// asserté ci-dessous). La récursion MUTUELLE (`variant V{C(W)}` + `variant W{D(V)}`) et l'alias
// cyclique INUTILISÉ (`type T = T`) sont ACCEPTÉS — types INHABITABLES, résolution qui TERMINE
// (aucun hang), donc aucune unsoundness runtime ; enforcement INCOMPLET de « hauteur de type finie ».
// Non asserté ici (le durcir = changement de production, threader la pile de résolution entre défs).
test('parser/infer — ÉNUMÉRATION de REJET : chaque classe malformée est REFUSÉE (jamais silencieusement acceptée)', () => {
  const analyze = (src) => {
    const { tree, errors } = parseFlux(src);
    if (errors.length) return { rejected: true, where: 'parse', codes: [] };
    const codes = inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    return { rejected: codes.length > 0, where: 'infer', codes };
  };
  const PARSE_MALFORMED = [
    ['paren non fermée', 'plot sma(close'], ['accolade non fermée', 'x = {a: 1\nplot close'],
    ['crochet non fermé', 'plot close[3'], ['double opérateur binaire', 'plot close + * open'],
    ['opérateur en fin', 'plot close +'], ['jetons charabia', 'plot ~~~ close'],
    ['chaîne non fermée', 'plot "abc\nplot close'], ['nombre malformé', 'plot 1.2.3'],
    ['flèche isolée', 'plot -> close'], ['appel charabia', 'plot @@@'],
    ['indice non-vec', 'plot close.5'], ['vec longueur fractionnaire', 'x: vec(num, 2.5) = [1, 2]\nplot close'],
    ['match motif non-variant', 'match close { A -> plot close }'],
  ];
  const SEMANTIC_REJECT = [
    ['ctor sur-arité', 'variant V { C(num) }\nx = V.C(1, 2)\nplot close', 'ErrArg'],
    ['ctor sous-arité', 'variant V { C(num, num) }\nx = V.C(1)\nplot close', 'ErrArg'],
    ['nom inconnu', 'plot notAThing(5)', 'ErrUnbound'],
    ['champ inconnu', 'plot close.nope', 'ErrField'],
    ['mot-clé en expression', 'plot plot', 'ErrUnbound'],
    ['not sur un nombre', 'plot not close', 'ErrArg'],
    ['builtin sous-arité', 'plot correl(close)', 'ErrArg'],
    ['mauvais kind alpha', 'plot sma("x", 9)', 'ErrArg'],
    ['auto-variant (cycle DIRECT)', 'variant V { C(V) }\nplot close', 'ErrTotalType'],
    ['auto-variant via vec', 'variant R { M(vec(R, 2)) }\nplot close', 'ErrTotalType'],
  ];
  const miss = [];
  for (const [name, src] of PARSE_MALFORMED) if (!analyze(src).rejected) miss.push(`${name} (rejet parse attendu) : ACCEPTÉ`);
  for (const [name, src, code] of SEMANTIC_REJECT) {
    const r = analyze(src);
    if (!r.rejected) miss.push(`${name} : ACCEPTÉ`);
    else if (code && !r.codes.includes(code)) miss.push(`${name} : rejeté mais code ${code} absent (vu ${r.codes.join(',') || r.where})`);
  }
  assert.deepEqual(miss, [], `classes malformées NON refusées (parser sur-permissif / garde d'infer relâchée) : ${miss.join(' ; ')}`);
});

// GATE de FRAÎCHEUR grammaire↔artefact RAPIDE (fix G2 — audit X2/T3). La régénération complète du
// parser (~3 s) + le diff byte-identique de l'artefact sont RUN_SLOW (predeploy SEUL) : per-PR, une
// édition de flux.grammar SANS `npm run build:flux-parser` (ou un artefact bricolé) reste INVISIBLE
// jusqu'au predeploy — un conflit LR ou un drift de tables passe la boucle rapide. Ce pin de hash
// (~0 ms, tourne dans `npm run check`) tire ROUGE dès qu'UN des trois fichiers bouge : grammaire et
// artefact DOIVENT bouger ENSEMBLE. Il n'ANNULE PAS le diff byte-identique (qui prouve la SÉMANTIQUE
// 0-conflit) — il l'AVANCE au per-PR. Régénérer = mettre à jour ces pins dans le MÊME diff.
test('parse-gate G2 — fraîcheur grammaire↔artefact (pin de hash rapide per-PR ; tout drift = ROUGE)', () => {
  const h = (rel) => createHash('sha256').update(readFileSync(fileURLToPath(new URL(rel, import.meta.url)))).digest('hex').slice(0, 32);
  const PINS = {
    './grammar/flux.grammar': '574bdbee22869c32fb866dbd51d4c09a',
    './grammar/flux-parser.js': 'ab249ee77f2d135c9779a42d7b76b924',
    './grammar/flux-parser.terms.js': 'c8d25e7802853c152690151a1e1782c3',
  };
  for (const [rel, pin] of Object.entries(PINS)) {
    assert.equal(h(rel), pin, `${rel} a dérivé — si INTENTIONNEL : relancer « npm run build:flux-parser » ET mettre à jour ce pin dans le MÊME diff (la grammaire et son artefact bougent ENSEMBLE, §4.5)`);
  }
});

test('§4.1.1 — `test` RÉSERVÉ dès v1 (anti-shadowing) : le lexer bloque le mot PARTOUT ; bloc différé post-v1 §4.6.4', () => {
  // hard keyword @specialize (`kw<"test">`) ⇒ IDENT libre NULLE PART — anti-shadowing complet, quelle que
  // soit la sorte (kw/ckw) du futur bloc `test "…" { … }`. Aucune production du bloc n'est figée (ship-only).
  for (const src of ['test = 5', 'def test(x) = x', 'plot test', 'x = test', 'test', 'test = close\nplot test']) {
    assert.ok(parseFlux(src).errors.length > 0, `« test » DOIT être rejeté (mot réservé) : ${JSON.stringify(src)}`);
  }
  // en tête d'énoncé ⇒ nœud ReservedStmt ⇒ message ACTIONNABLE (les autres positions = nœud d'erreur Lezer).
  assert.match(parseFlux('test = 5').errors.find((e) => e.reason)?.reason ?? '', /mot réservé.*post-v1/, 'reason claire au head');
  // EXACT-WORD only (mutant substring) : un IDENT qui CONTIENT « test » reste LIBRE — préfixe (testing),
  // suffixe (la+test = latest), infixe. Sinon @specialize matcherait une sous-chaîne = régression.
  for (const src of ['testing = 5', 'latest = close', 'x = testing', 'contest = 3', 'plot sma(close, 20)']) {
    assert.deepEqual(parseFlux(src).errors, [], `faux positif substring « test » : ${JSON.stringify(src)}`);
  }
});

test('revue P1 pass-13 (obs P0) — mot-clé Tier-1 en position de champ ne rend pas la ligne pending', async () => {
  const { lowerProgram } = await import('./ast.ts');
  const { inferProgram } = await import('./infer.ts');
  for (const src of [
    'variant P { on | off }\nx = P.on\ny = 1',
    'x = r.on\ny = 1',
    'x = r.set\ny = 2',
    'x = r?.when\ny = 3',
  ]) {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], src);
    assert.doesNotThrow(() => inferProgram(lowerProgram(src, tree)));
  }
  // l'usage tête-de-clause reste pending / fonctionnel
  const ok = parseFlux('on click -> set p.x = 1\ny = 2');
  assert.deepEqual(ok.errors, [], 'on tête de clause intact');
});

// ── #8 : encodage binaire PLAT — le test de sortie (ex-dégradation Rec.CutDepth ~500 termes) ──

test('#8 — expressions plates : 800/5000/20000 termes parsent sans erreur (stack LR constante)', () => {
  for (const n of [800, 5000, 20000]) {
    const src = 'x = ' + Array.from({ length: n }, (_, i) => 'a' + (i % 7)).join(' + ');
    const { errors } = parseFlux(src);
    assert.deepEqual(errors, [], n + ' termes +');
  }
  const srcAnd = 'y = ' + Array.from({ length: 3000 }, (_, i) => 'c' + (i % 5)).join(' and ');
  assert.deepEqual(parseFlux(srcAnd).errors, [], '3000 termes and');
  const srcMul = 'z = ' + Array.from({ length: 3000 }, (_, i) => 'm' + (i % 5)).join(' * ');
  assert.deepEqual(parseFlux(srcMul).errors, [], '3000 termes *');
});

test('#8 — hors-budget : parse PROPRE, infer passe (Q4 : le DAG est l’autorité), DAG → UN ErrTotal', async () => {
  const { lowerProgram } = await import('./ast.ts');
  const { inferProgram } = await import('./infer.ts');
  const { lowerToDag } = await import('./dag.ts');
  const { MAX_NODES } = await import('./limits.ts');
  // source COMPACTE, graphe ÉNORME : n réseaux de tri n=32 à clés ≠ (~2,1 k nœuds chacun,
  // le CSE ne partage qu'à clé identique) — dépasse MAX_NODES quel que soit le budget
  // (fixture bump-proof), là où l'ancienne somme plate de 2000 `close +` était à la fois
  // épinglée sous l'ancien budget ET quadratique à l'infer (10 s).
  const nets = Math.ceil((MAX_NODES + 200) / 2000);
  const outs = (e) => Array.from({ length: 32 }, (_, i) => `${e}[${i}]`).join(', ');
  const src = 'w = window(close, 32)\n' + Array.from({ length: nets }, (_, j) => `plot ${outs(`vec.sortBy(w, (x) -> x * ${j + 2} - open)`)}`).join('\n');
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'parse total');
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  assert.ok(!inf.diagnostics.some((d) => d.code === 'ErrTotal'), 'la garde AST ne juge plus le budget (anti-DoS ×64 seul)');
  const res = lowerToDag(prog, inf);
  assert.equal(res.dag, null);
  assert.deepEqual(res.diagnostics.map((d) => d.code), ['ErrTotal'], 'le budget se juge au graphe');
});

// ── #8b : parser pré-généré — gate de FRAÎCHEUR (l'artefact committé = re-génération exacte) ──

// SLOW (~3s): regenerates the committed flux-parser.js artifact to pin it byte-identical (stale-artifact guard,
// npm run build:flux-parser). Same RUN_SLOW gate as the 0-conflict build above — only bites when the grammar moves.
slowTest('#8b — artefact flux-parser.js frais (régénération byte-identique, émission déterministe)', async () => {
  const { generateFluxParser } = await import('../../../scripts/build-flux-parser.mjs');
  const dir = fileURLToPath(new URL('./grammar/', import.meta.url));
  const { parser, terms } = generateFluxParser();
  assert.equal(parser, readFileSync(dir + 'flux-parser.js', 'utf8'),
    'flux-parser.js PÉRIMÉ — lancer: npm run build:flux-parser (puis re-revoir les goldens)');
  assert.equal(terms, readFileSync(dir + 'flux-parser.terms.js', 'utf8'),
    'flux-parser.terms.js PÉRIMÉ — npm run build:flux-parser');
});

test('boucle P0 pass-1 — `.`+chiffre n’est PAS un continuateur (.5 = NUMBER, tête d’item)', () => {
  const src = 'col {\n  x\n  .5\n}';
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], 'deux items distincts, pas de fusion x.5');
  const dump = treeToString(src, tree);
  assert.ok(dump.includes('Number ".5"'), dump);
  assert.ok(!dump.includes('MemberExpr'), 'pas de MemberExpr fantôme');

  // les vrais continuateurs `.m` / `..` restent des continuations
  const cont = parseFlux('y = bb\n.upper\nz = 1');
  assert.deepEqual(cont.errors, [], '.upper continue la ligne');
  const range = parseFlux('r = window(close, 5)\nfill 2..200 { }');
  assert.deepEqual(range.errors, [], 'RANGE intact');
});

test('boucle P0 pass-2 — strings ATOMIQUES déséchappées comme les frags (A12, helper unique)', async () => {
  const { lowerProgram } = await import('./ast.ts');
  const low = (src) => lowerProgram(src, parseFlux(src).tree);

  let prog = low('x = "\\{"');
  assert.equal(prog.stmts[0].value.value, '{', 'atomique \\{ → {');
  prog = low('x = "a\\\\b"');
  assert.equal(prog.stmts[0].value.value, 'a\\b', 'a\\\\b → a\\b');
  prog = low('x = "a\\nb"');
  assert.equal(prog.stmts[0].value.value, 'a\\nb', 'backslash-n passe tel quel (A12)');
  prog = low('z = close@"a\\{b"');
  assert.equal(prog.stmts[0].value.operand.value, 'a{b', 'clock-string déséchappée');
  prog = low('y = "\\{{close}"');
  assert.equal(prog.stmts[0].value.frags[0], '{', 'frag interp inchangé (contrôle)');
});

// parseFlux : la collecte d'erreurs PRÉ-CALCULE les débuts de ligne (positions des '\n') ⇒ line/col par nœud
// en O(log n) (recherche binaire) — line/col IDENTIQUES à l'ancien `src.slice(0,from).split('\n')` / lastIndexOf.
test('parse — line/col des erreurs ≡ formule split/lastIndexOf (multi-ligne, multi-erreurs)', () => {
  const src = 'plot @@\nfoo @@\n\n  bar @@ qux\n@@\nplot ((((\n  @@ end\n\n\n@@';
  const res = parseFlux(src);
  assert.ok(res.errors.length >= 5, 'plusieurs nœuds d\'erreur sur plusieurs lignes');
  for (const e of res.errors) {
    const upTo = src.slice(0, e.from);
    assert.equal(e.line, upTo.split('\n').length, `line @${e.from} ≡ split('\\n').length`);
    assert.equal(e.col, e.from - (upTo.lastIndexOf('\n') + 1) + 1, `col @${e.from} ≡ from − lastIndexOf`);
  }
});

// PERF (opt-in RUN_PERF=1) : la collecte des erreurs pré-calcule les débuts de ligne O(n) ⇒ line/col par nœud
// O(log n) ; l'ancien `src.slice(0,from).split('\n')` PAR nœud était O(erreurs × n) = O(n²) sur une entrée à des
// milliers de nœuds d'erreur (parse.ts chargé LIVE par la page chart). Overhead LINÉAIRE (borne 30× + 50 ms).
perfTest('parse — collecte d\'erreurs O(n) : line/col LINÉAIRE sur entrée à milliers d\'erreurs', () => {
  const s = 'plot ' + '@@ '.repeat(16000); // ~16700 nœuds d'erreur
  const t2 = performance.now(); fluxParser().parse(s); const raw = performance.now() - t2;
  const t0 = performance.now(); parseFlux(s); const diag = performance.now() - t0;
  assert.ok(diag < 30 * raw + 50, `overhead LINÉAIRE attendu ; parseFlux=${diag.toFixed(0)}ms vs raw=${raw.toFixed(0)}ms — régression O(n²) ?`);
});
