// src/flux/lang/infer.test.mjs — P1 gate: kind inference + type-level totality (§3.2.3/§3.2.9).
//
// POSITIVE cases assert the synthesized (principal) kind of named binds; NEGATIVE cases
// assert the expected diagnostic CODE (and that exactly the wanted faults fire — anti-cascade
// means one root fault = one message). The P0 parse corpus additionally runs through the
// checker as a totality smoke (never throws; grammar-clean files may carry type diagnostics
// since they exercise syntax with free identifiers).

import { test } from 'node:test';
import { MAX_NODES } from './limits.ts'; // garde AST ×64 : fixture RELATIVE au budget
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram, BUILTIN_NAMES, BUILTIN_PARAM_SPECS, HOST_REF_CANVAS_NAMES, ANALYSIS_HOOK_PURE_KINDS } from './infer.ts';
import { CANVAS_BUILTIN_NAMES } from './canvas.ts';

function analyze(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors in test source:\n${src}`);
  return inferProgram(lowerProgram(src, tree));
}

/** kind of bind `name` from the summary lines `name: kind`. */
function kindOf(res, name) {
  const line = res.summary.find((l) => l.startsWith(`${name}: `));
  return line ? line.slice(name.length + 2) : null;
}
const errors = (res) => res.diagnostics.filter((d) => d.severity === 'error');
const codes = (res) => errors(res).map((d) => d.code);
const warnCodes = (res) => res.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code);

test('positive kinds — indicator pipeline, α-families, records', () => {
  const res = analyze(`
x = ema(close, 20)
y = ema(rsi(close, 14), 9)
d = close - open
r = close / open
z = rsi(close, 14) - 50
st = superTrend(10, 3)
b = barssince(close > open)
lr = lrSlope(close, 14)
pvv = close * volume
vw = pvv / volume
n = count(close > open, 20)
htf = ema(close, 50)@"1d"
s = close cross_up ema(close, 20)
delta = change(close, 1)
plot y
color bars: st.dir
`);
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics, null, 1));
  assert.equal(kindOf(res, 'x'), 'price');
  assert.equal(kindOf(res, 'y'), 'osc(0,100)');
  assert.equal(kindOf(res, 'd'), 'level');
  assert.equal(kindOf(res, 'r'), 'ratio');
  assert.equal(kindOf(res, 'z'), 'osc(-50,50)');
  assert.equal(kindOf(res, 'st'), 'record{st: price, dir: dir}');
  assert.equal(kindOf(res, 'b'), 'barspan');
  assert.equal(kindOf(res, 'lr'), 'slope');
  assert.equal(kindOf(res, 'pvv'), 'pv');
  assert.equal(kindOf(res, 'vw'), 'price', 'pv÷volume→price (A2)');
  assert.equal(kindOf(res, 'n'), 'osc(0,20)');
  assert.equal(kindOf(res, 'htf'), 'price', '[At] kind-preserving');
  assert.equal(kindOf(res, 's'), 'signal');
  assert.equal(kindOf(res, 'delta'), 'level', 'change(price)→δ(price)=level');
});

test('positive — [Affine] Σλ: hl2, dema, bands (A7)', () => {
  const res = analyze(`
hl = (high + low) / 2
dema2 = 2 * ema(close, 20) - ema(ema(close, 20), 20)
up = sma(close, 20) + 2 * stdev(close, 20)
w = high + low
`);
  assert.equal(kindOf(res, 'hl'), 'price', 'Σλ=1 → price');
  assert.equal(kindOf(res, 'dema2'), 'price', 'dema: 2·ema − ema∘ema, Σλ=1');
  assert.equal(kindOf(res, 'up'), 'price', 'sma + 2·stdev (pt + λ·vec)');
  assert.equal(kindOf(res, 'w'), 'quantity', 'high+low nu: Σλ=2');
  assert.deepEqual(codes(res), []);
  assert.ok(warnCodes(res).includes('WarnAffine'), 'high+low nu → [WarnAffine]');
});

test('positive — records: proj, destructure, with, fill', () => {
  const res = analyze(`
bb = bollinger(close, 20)
u = bb.upper
{upper, lower} = bollinger(close, 20)
m = {a: 1, b: close}
m2 = m with {a: 2}
fill bb.upper..bb.lower
plot bb
`);
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics, null, 1));
  assert.equal(kindOf(res, 'u'), 'price');
  assert.equal(kindOf(res, 'm2'), 'record{a: lit, b: price}');
});

test('positive — user defs typed per site, match on variants, time A10', () => {
  const res = analyze(`
def zscore(x, n=20) = (x - sma(x, n)) / stdev(x, n)
zs = zscore(close, 20)
zr = zscore(rsi(close, 14))
variant Phase { ask | suspense | revealed }
p = suspense
nextp = match p { ask -> suspense; suspense -> revealed; revealed -> ask }
t2 = time + time.months(1)
td = time - time
`);
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics, null, 1));
  assert.equal(kindOf(res, 'zs'), 'ratio', 'level/level → ratio');
  assert.equal(kindOf(res, 'zr'), 'ratio');
  assert.equal(kindOf(res, 'nextp'), 'Phase');
  assert.equal(kindOf(res, 't2'), 'time', 't+period légal (A10)');
  assert.equal(kindOf(res, 'td'), 'duration');
});

test('négatifs — les 4 imposés + causalité/totalité (bons codes, anti-cascade)', () => {
  for (const [src, expected] of [
    ['bad = close + rsi(close, 14)', ['ErrDim']],
    ['bad = close < rsi(close, 14)', ['ErrDim']],
    ['fill close..rsi(close, 14)', ['ErrDim']],
    ['plot tf("1d")', ['ErrPlot']],
    ['prev = close[-1]', ['ErrCausal']],
    ['w = window(close, 20000)', ['ErrTotal']],
    ['n = input(14)\nw = window(close, n)', ['ErrTotal']],
    ['bad = unknownIdent + 1', ['ErrUnbound']],
    ['bad = close + 1.50d', ['ErrRepr']],
    ['bad = if close > open then close else 1.50d', ['ErrRepr']],
    ['bad = "a" - "b"', ['ErrDim']],
    ['bad = not close', ['ErrArg']],
    ['bad = close and open', ['ErrArg', 'ErrArg']],
    ['record Node { next: Node }', ['ErrTotalType']],
  ]) {
    const res = analyze(src);
    assert.deepEqual(codes(res), expected, `${src}\n→ ${JSON.stringify(res.diagnostics)}`);
  }
});

test('négatifs — récursion def, match non exhaustif, match sur non-variant', () => {
  let res = analyze('def a(x) = b(x)\ndef b(x) = a(x)\nplot a(close)');
  assert.ok(codes(res).includes('ErrTotalRec'), JSON.stringify(res.diagnostics));

  res = analyze('variant P { on | off }\nq = match P.on { on -> 1 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], JSON.stringify(res.diagnostics));

  // D4 : `match` sur un SCALAIRE est l'ÉLIMINATEUR DE NA (§4.1.2 « éliminateur de variant et
  // de na ») — légal. A6 (« dir se discrimine par ==, jamais par match ») porte sur la
  // discrimination des VALEURS (+1/0/−1), qui reste STRUCTURELLEMENT impossible : les motifs
  // v1 sont `_` / `na` / ctor / record / liaison — aucun LITTÉRAL. Les deux tiennent.
  res = analyze('st = superTrend(10, 3)\nd = match st.dir { _ -> 1 }');
  assert.deepEqual(codes(res), [], 'wildcard sur un scalaire : légal (na-éliminateur)');
  res = analyze('st = superTrend(10, 3)\nd = match st.dir { na -> 0, v -> v }');
  assert.deepEqual(codes(res), [], 'na-éliminateur sur dir : légal');
  res = analyze('st = superTrend(10, 3)\nd = match st.dir { na -> 0 }');
  assert.ok(codes(res).includes('ErrTotalMatch'), 'exhaustivité : un attrape-tout est requis');
});

test('warnings — WarnBranchDim (dimensions ≠ réconciliées en quantity, PAS une erreur)', () => {
  const res = analyze('mix = if close > open then close else volume\nplot mix');
  assert.deepEqual(codes(res), []);
  assert.ok(warnCodes(res).includes('WarnBranchDim'), JSON.stringify(res.diagnostics));
  assert.equal(kindOf(res, 'mix'), 'quantity');
});

test('anti-cascade : 1 faute racine = 1 message (§3.2.5)', () => {
  const res = analyze('bad = unknownIdent + close\nworse = bad * 2\nplot worse');
  assert.deepEqual(codes(res), ['ErrUnbound'], JSON.stringify(res.diagnostics));
});

test('input : défauts typés + plage bornée = pire cas alloué (§3.2.4c)', () => {
  const res = analyze(`
len = input(14, 2..200)
w = window(close, len)
src = input(close)
lbl = input("fast", title: "Label")
onoff = input(true)
mode = input(["ema", "sma", "wma"])
k = 20
cnt = count(close > open, input(k))
plot ema(src, len)
`);
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics, null, 1));
  assert.equal(kindOf(res, 'src'), 'price');
  assert.equal(kindOf(res, 'lbl'), 'string');
  assert.equal(kindOf(res, 'onoff'), 'signal');
  // M86/M86b (balayage exhaustif) : asserter le KIND PRODUIT d'une énum (mapping étiquette→ctor), pas juste le
  // code d'erreur — muter `name` (labels perdus) ou `name:null`→'X' passait invisible aux tests de code seuls.
  assert.equal(kindOf(res, 'mode'), 'variant{ema | sma | wma}');
  // FUITE RÉFÉRENTIELLE : `input(k)` (k=20 const) DOIT être ≡ `input(20)` → cvMax strippé → count NON borné osc(0,∞)
  // (la fuite donnait osc(0,20)). Observateur de VALEUR (cvMax dans le kind), pas juste accept/reject.
  assert.equal(kindOf(res, 'cnt'), 'osc(0,∞)');
});

test('interpolation → string ; mark/alert/assert vérifiés ⇐', () => {
  const res = analyze(`
mark close > open "up {close} vs {open}"
alert close cross_up ema(close, 20) "crossed"
assert rsi(close, 14) <= 100 "rsi borné"
`);
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics, null, 1));
});

test('corpus P0 : checker total + DIAGNOSTICS goldenés (l’oracle doesNotThrow seul a masqué le fantôme plot-alias 5 passes)', async () => {
  const { writeFileSync, mkdirSync, existsSync } = await import('node:fs');
  const corpusDir = fileURLToPath(new URL('./corpus/', import.meta.url));
  const diagDir = fileURLToPath(new URL('./corpus/golden-diag/', import.meta.url));
  mkdirSync(diagDir, { recursive: true });
  const UPDATE = process.env.GOLDEN_UPDATE === '1';
  for (const f of readdirSync(corpusDir).filter((f) => f.endsWith('.flux')).sort()) {
    const src = readFileSync(corpusDir + f, 'utf8');
    const { tree } = parseFlux(src);
    const prog = lowerProgram(src, tree);
    let res;
    assert.doesNotThrow(() => { res = inferProgram(prog); }, `${f} must not crash the checker`);
    const rendered = JSON.stringify(res.diagnostics.map((d) => ({ code: d.code, from: d.from })), null, 1) + '\n';
    const goldenPath = diagDir + f.replace(/\.flux$/, '.diag.json');
    if (UPDATE) writeFileSync(goldenPath, rendered);
    // [R22] un golden ABSENT doit ÉCHOUER (pas être régénéré en silence) : un fichier perdu
    // convertissait le test de non-régression en tautologie, et un corpus NEUF figeait le
    // comportement courant sans revue — GOLDEN_UPDATE=1 est l'acte conscient
    assert.ok(existsSync(goldenPath), `golden ABSENT pour ${f} — GOLDEN_UPDATE=1 pour le (re)créer`);
    assert.equal(rendered, readFileSync(goldenPath, 'utf8'), `diagnostic drift for ${f} (GOLDEN_UPDATE=1 après revue)`);
  }
});

test('revue P1 régressions — plot 1 seul diagnostic ; WarnAffine au site de consommation', () => {
  let res = analyze('plot close + rsi(close, 14)');
  assert.deepEqual(codes(res), ['ErrDim'], 'plot ne double pas les diagnostics');

  res = analyze('hl2b = (high + low) / 2\nplot hl2b');
  assert.deepEqual(res.diagnostics, [], 'la forme NORMALISÉE ne warn jamais');

  res = analyze('x = (2 * high + low + close) / 4');
  assert.deepEqual(res.diagnostics, [], '(2h+l+c)/4 normalisé — 0 warn');

  res = analyze('w = high + low');
  assert.deepEqual(warnCodes(res), ['WarnAffine', 'WarnTop'], 'le nu warne au bind + WarnTop (quantity jamais consommé)');
});

test('revue P1 régressions — nz = join de branches ([Nz] ErrRepr + WarnBranchDim + A8)', () => {
  let res = analyze('bad = nz(close, 1.50d)');
  assert.deepEqual(codes(res), ['ErrRepr'], JSON.stringify(res.diagnostics));

  res = analyze('mix = nz(close, volume)');
  assert.deepEqual(codes(res), []);
  assert.ok(warnCodes(res).includes('WarnBranchDim'), JSON.stringify(res.diagnostics));

  res = analyze('ok = nz(rsi(close, 14), 50)\nplot ok');
  assert.deepEqual(codes(res), []);
  assert.equal(kindOf(res, 'ok'), 'osc(0,100)');
});

test('revue P1 régressions — capacités strictes, délai entier, α littéral non élargi', () => {
  let res = analyze('w = window(close, 0)');
  assert.deepEqual(codes(res), ['ErrTotal'], 'N=0 rejeté (0<N)');

  res = analyze('p = close[1.5]');
  assert.deepEqual(codes(res), ['ErrTotal'], 'délai non entier rejeté (const-nat)');

  res = analyze('e5 = ema(5, 3) + close\nplot e5');
  assert.deepEqual(codes(res), [], 'α=lit reste lit (pas d’élargissement en synthèse)');
  assert.equal(kindOf(res, 'e5'), 'price');
});

test('revue P1 — na dans un binaire : arithmétique propage, comparaison reste signal', () => {
  const res = analyze('s = close == na\nt = na + close\nu = na < close');
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics));
  assert.equal(kindOf(res, 's'), 'signal');
  assert.equal(kindOf(res, 't'), 'price');
  assert.equal(kindOf(res, 'u'), 'signal');
});

test('revue P1 — UFCS : x.ema(20).rsi(14) ≡ rsi(ema(x,20),14) (§4.6)', () => {
  const res = analyze('u = close.ema(20).rsi(14)\nplot u');
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics));
  assert.equal(kindOf(res, 'u'), 'osc(0,100)');
});

test('revue P1 pass-2 — HO : le corps de lambda porte le kind (map/fold/loop/scan/topK)', () => {
  let res = analyze('m = map(window(close, 5), (x) -> x > 50)');
  assert.equal(kindOf(res, 'm'), 'vec(signal, 5)', 'map = vec du CORPS');
  assert.deepEqual(codes(res), []);

  res = analyze('f = fold(window(close, 20), 0, (acc, x) -> acc + x)');
  assert.equal(kindOf(res, 'f'), 'price', 'fold = join(seed, corps)');

  res = analyze('l = loop(5, 0, (x) -> x + close)');
  assert.equal(kindOf(res, 'l'), 'price');

  res = analyze('e0 = scan(close, (prev) -> 0.1 * close + 0.9 * prev)');
  assert.equal(kindOf(res, 'e0'), 'price', 'scan ema idiom');
  assert.deepEqual(codes(res), []);

  res = analyze('s2 = scan(close - open, (p) -> close)');
  assert.ok(warnCodes(res).includes('WarnBranchDim'), 'seed level vs pas price → réconciliation quantity + warn');

  res = analyze('t3 = vec.topK(window(close, 5), (x) -> x, 3)');
  assert.deepEqual(codes(res), [], 'topK accepte sa keyFn lambda');

  res = analyze('bad = map(window(close, 5), (a, b) -> a)');
  assert.deepEqual(codes(res), ['ErrArg'], 'arité de lambda vérifiée');
});

test('revue P1 pass-2 — WarnAffine UNE fois par racine ; 2·high ne contourne pas [Affine]', () => {
  let res = analyze('w = high + low\nx = w\nplot w');
  assert.deepEqual(warnCodes(res), ['WarnAffine'], '1 racine = 1 warn (pas 3)');

  res = analyze('two = 2 * high');
  assert.equal(kindOf(res, 'two'), 'quantity', '2·high = Σλ=2 → quantity (le ×-spelling ne contourne pas)');
  assert.ok(warnCodes(res).includes('WarnAffine'));

  res = analyze('ok = (2 * high) / 2\nplot ok');
  assert.equal(kindOf(res, 'ok'), 'price', 're-normalisation par ÷');
  assert.deepEqual(res.diagnostics, [], 'normalisé ⇒ silencieux');
});

test('revue P1 pass-2 — na vacuously aux sinks ; α(na) → na ; cvMax survit à + et ×', () => {
  let res = analyze('{u, l} = na\nplot u\nmark l');
  assert.deepEqual(codes(res), [], 'un champ na satisfait plot/mark (na : ∀κ.κ)');

  res = analyze('e = ema(na, 20)\nplot e');
  assert.deepEqual(codes(res), [], 'ema(na) → ⊥ (A8), pas ⊤');

  res = analyze('w = window(close, input(20, 2..100) + 0)\nw2 = window(close, input(10, 1..50) * 2)');
  assert.deepEqual(codes(res), [], 'la borne pire-cas traverse + et × (§3.2.4c)');
  assert.equal(kindOf(res, 'w'), 'vec(price, 100)');
  assert.equal(kindOf(res, 'w2'), 'vec(price, 100)');
});

test('revue P1 pass-3 — Neg propage les bornes osc (loi métamorphique −x ≡ 0−x ≡ (−1)·x)', () => {
  const res = analyze('a = -rsi(close, 14)\nb = 0 - rsi(close, 14)\nc = (-1) * rsi(close, 14)\nd = (-rsi(close, 14)) + 100\ne = (0 - close) + close');
  assert.equal(kindOf(res, 'a'), 'osc(-100,0)');
  assert.equal(kindOf(res, 'b'), 'osc(-100,0)');
  assert.equal(kindOf(res, 'c'), 'osc(-100,0)');
  assert.equal(kindOf(res, 'd'), 'osc(0,100)');
  assert.equal(kindOf(res, 'e'), 'level', '0−close garde λ=−1 (Σ=0)');
});

test('revue P1 pass-3 — WarnLit (rsi>150), WarnTop (quantity jamais consommé)', () => {
  let res = analyze('s = rsi(close, 14) > 150\nplot s');
  assert.ok(warnCodes(res).includes('WarnLit'), JSON.stringify(res.diagnostics));

  res = analyze('ok = rsi(close, 14) > 70\nplot ok');
  assert.ok(!warnCodes(res).includes('WarnLit'), '70 ∈ [0,100] — pas de warn');

  res = analyze('x = high\ny = low\njunk = x + y');
  assert.ok(warnCodes(res).includes('WarnTop'), JSON.stringify(res.diagnostics));

  res = analyze('mix2 = if close > open then close else volume\nplot mix2');
  assert.ok(!warnCodes(res).includes('WarnTop'), 'quantity TRACÉ = pas de WarnTop');
});

test('revue P1 pass-3 — budget maxNodes + imbrication pathologique = rejet propre', () => {
  // Q4 (owner 2026-07-02) : le budget 1024 se juge au GRAPHE (DAG post-CSE/DCE) — un
  // source verbeux mais compact-en-graphe est LÉGAL ; la garde AST d'infer = anti-DoS ×64
  const many = Array.from({ length: 600 }, (_, i) => `x${i} = close + open`).join('\n') + '\nplot x0';
  let res = analyze(many);
  assert.deepEqual(codes(res), [], '600 binds CSE-ables : infer ne juge plus le budget');
  // lignes GRASSES (~18 nœuds abaissés chacune) ⇒ dépasse MAX_NODES×64 avec ~4× moins de
  // lignes que l'ancienne fixture épinglée — RELATIF au budget (bump-proof), marge ≥ 25 %
  const degenerate = Array.from({ length: Math.ceil((MAX_NODES * 64) / 14) }, (_, i) => `y${i} = close + open + high + low + close + open + high + low + ${i}`).join('\n');
  res = analyze(degenerate);
  assert.deepEqual(codes(res), ['ErrTotal'], 'source dégénéré (>×64) : anti-DoS du vérificateur');

  // Chaîne de parens PURS = grouping : collapsée ITÉRATIVEMENT en UN nœud Paren à l'abaissement
  // ⇒ légale à toute profondeur parsable, à FROID comme à chaud (mesuré CLEAN en processus 100 %
  // interprété, entrée +300 frames). Pré-fix, la légalité de 900 parens dépendait du tiering JIT
  // (ErrTotal à froid, propre à chaud) ⇒ flaky sous charge — le verdict est désormais structurel.
  const deep = 'd = ' + '('.repeat(900) + 'close' + ')'.repeat(900);
  const res900 = analyze(deep);
  assert.deepEqual(codes(res900), [], '900 parens = 1 nœud Paren : PROPRES indépendamment de l’état JIT');

  // Garde DÉTERMINISTE MAX_EXPR_DEPTH (lhs-flat) : frontière exacte À L'UNITÉ — paren+contenu
  // compte 2 niveaux par niveau source (Paren + Binary), 2·126+4 = 256 passe, 2·127+4 = 258 rejette.
  const nest = (d) => 'd = ' + '(0 + '.repeat(d) + 'close' + ')'.repeat(d);
  assert.deepEqual(codes(analyze(nest(126))), [], 'profondeur 256 = AU cap : légale (marge pile ≥ 2,3× mesurée à froid)');
  assert.deepEqual(codes(analyze(nest(127))), ['ErrTotal'], 'profondeur 258 > cap : rejet DÉTERMINISTE, plus de frontière JIT');

  // Spine GAUCHE (chain() : a+b+c+…) : abaissement itératif + inférence mesurée CLEAN à froid à
  // 6 000 termes — la métrique lhs-flat ne la cape pas ; son juge est le budget de GRAPHE (Q4).
  const spine = 'd = close' + ' + close'.repeat(6000);
  assert.deepEqual(codes(analyze(spine)), [], 'somme plate 6 000 termes : la profondeur ne juge pas une spine');

  // Bande PATHOLOGIQUE (au-delà du plafond du PARSEUR, ~2200 niveaux CST) : TOTALITÉ — jamais un
  // throw. Le CHEMIN de dégradation varie avec l'état JIT de Lezer (nœuds d'erreur OU débordement
  // → wrapper parseFlux = 1 erreur synthétique ; l'arbre résiduel peut porter ErrArg/ErrTotal),
  // mais le VERDICT (rejet) est déterministe — on épingle le CONTRAT, pas l'artefact de chemin.
  for (const junk of ['d = ' + '('.repeat(20000) + 'close' + ')'.repeat(20000), 'd = ' + '- '.repeat(20000) + 'close']) {
    const { tree: tj, errors: ej } = parseFlux(junk); // ne throw JAMAIS (wrapper RangeError, totalité d'en-tête)
    const rj = inferProgram(lowerProgram(junk, tj));  // idem : garde de profondeur + filets RangeError
    assert.ok(ej.length + errors(rj).length > 0, 'profondeur pathologique : REJET total, jamais un crash');
  }
});

test('batch — Neg valide son opérande (versant rejet de −x ≡ 0−x)', () => {
  for (const src of ['bad = -"hi"', 'bad = -(close > open)', 'bad = -tf("1d")', 'bad = -up']) {
    const res = analyze(src);
    assert.deepEqual(codes(res), ['ErrDim'], src);
  }
  const ok = analyze('a = -close\nb = -(high + low) / 2\nplot b');
  assert.deepEqual(codes(ok), [], JSON.stringify(ok.diagnostics));
});

test('batch — cap gate le kind (window(close, true) rejeté) ; % = δ(gauche) même-dim', () => {
  let res = analyze('w = window(close, true)');
  assert.deepEqual(codes(res), ['ErrArg']);
  res = analyze('w = window(close, 200 bars)');
  assert.deepEqual(codes(res), ['ErrArg'], 'n:lit strict (barspan rejeté, as-built §U7)');

  res = analyze('r = close % open\ns = rsi(close, 14) % 10\nbad = close % rsi(close, 14)');
  assert.equal(kindOf(res, 'r'), 'level', 'price % price → δ(price) = level');
  assert.deepEqual(codes(res), ['ErrDim'], 'dims ≠ rejetées comme ±');
});

test('batch — RATE → T⁻¹ ; DEC sci-notation scale', () => {
  const res = analyze('v = 40/s\nd1 = 1.50d\nd2 = 1.5e3d\nd3 = 15e-2d');
  assert.ok(kindOf(res, 'v').includes('T^-1'), kindOf(res, 'v'));
  assert.equal(kindOf(res, 'd1'), 'lit·decimal(2)');
  assert.equal(kindOf(res, 'd2'), 'lit·decimal(0)', '1500 entier');
  assert.equal(kindOf(res, 'd3'), 'lit·decimal(2)', '0.15');
  assert.deepEqual(codes(res), [], 'formes DANS le domaine : zéro bruit');
});

test('batch — R10-Z6 : littéral décimal HORS DOMAINE ⇒ [ErrRepr] AU SITE (plus de repli decVal silencieux)', () => {
  // AVANT : parseDec null ⇒ repli decVal (parseFloat) SILENCIEUX — le programme filait
  // jusqu'au decOverflow du lowering, au message « invalide ou hors borne » trompeur.
  assert.deepEqual(codes(analyze('d = 1e-39d')), ['ErrRepr'], 's = 39 via exposant');
  assert.deepEqual(codes(analyze('d = 0.' + '0'.repeat(38) + '5d')), ['ErrRepr'], '39 décimales écrites');
  assert.deepEqual(codes(analyze('d = 2e38d')), ['ErrRepr'], 'i128 débordé via exposant');
  assert.deepEqual(codes(analyze('d = 1e999999d')), ['ErrRepr'], 'exposant géant : rejet net, zéro BigInt transitoire');
});

test('batch — maybeNa : match exige le bras na (la preuve pass-2 F6)', () => {
  let res = analyze('variant P { on | off }\nq = match (if close > open then P.on else na) { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], JSON.stringify(res.diagnostics));

  res = analyze('variant P { on | off }\nq = match (if close > open then P.on else na) { on -> 1; off -> 2; na -> 0 }');
  assert.deepEqual(codes(res), [], 'bras na fourni');

  res = analyze('variant P { on | off }\nq = match P.on { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), [], 'scrutinee sûr : pas de bras na exigé');
});

test('batch — firewall U7/U8 : CANVAS-only refusés en ANALYSE, admis en CANVAS', () => {
  for (const src of ['x = bar.isLast', 'y = chart.lastBar', 'z = self.opacity', 'p = screen.w']) {
    const res = analyze(src);
    assert.deepEqual(codes(res), ['ErrFirewall'], src);
  }
  // P3-T1 : la cible d'un set est un chemin self.* (v1) — la fixture `set p.x` de l'ère
  // permissive devient self.x (l'intention du test est le PARE-FEU : lecture canvas légale).
  // P3-T2 (A-I5) : at requis — les prims de la fixture prennent une position (hors-sujet ici).
  const ok = analyze('on click -> set self.x = self.opacity\ndot { at: (bar.i, close), r: screen.w / 100 }\ngroup { text "last" { at: (screen.cx, screen.cy) } when bar.isLast }');
  assert.deepEqual(codes(ok), [], JSON.stringify(ok.diagnostics));
});

test('batch — cv d’un littéral Span = source unique litSpanBars (purge T2.a r7, clôture de classe)', () => {
  // close[2e2bars] : le lexer accepte l'exposant — le cv DOIT lire 200 (la regex
  // chiffres-de-tête lisait 2 : maxLen du manifeste FAUX par 100×, direction dangereuse)
  const res = analyze('plot close[2e2bars]');
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics));
  assert.equal(res.maxLen, 200, 'maxLen = 200 (jamais 2)');
  // 9e9 bars : lu 9e9 → dépasse nMax ⇒ REJET net (lu 9, il passait en silence)
  const big = analyze('plot close[9e9bars]');
  assert.ok(codes(big).length >= 1, JSON.stringify(big.diagnostics));
  // .5bars : demi-barre — cv 0.5 PRÉSENT mais non-ENTIER ⇒ indice [Delay] rejeté
  const half = analyze('plot close[.5bars]');
  assert.ok(codes(half).length >= 1, JSON.stringify(half.diagnostics));
  // ceinture dépassement (post-sceau r17) : 1e400bars → litSpanBars null → cv ABSENT
  // ⇒ indice non-const rejeté — le chemin « illisible » du commentaire infer.ts:Span
  const over = analyze('plot close[1e400bars]');
  assert.ok(codes(over).length >= 1, JSON.stringify(over.diagnostics));
});

test('batch — DefStmt.doc rattaché + frags d’interpolation déséchappés', () => {
  const src = '/// z-score docline\ndef zs(x) = x\nlbl = "brace \\{x\\} ok {close}"';
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, []);
  const prog = lowerProgram(src, tree);
  const def = prog.stmts[0];
  assert.equal(def.kind, 'Def');
  assert.equal(def.doc, 'z-score docline');
  const interp = prog.stmts[1].value;
  assert.equal(interp.kind, 'Interp');
  assert.equal(interp.frags[0], 'brace {x} ok ', 'unescape \\{ \\}');
});

test('revue P1 pass-5 — maybeNa : nz/?? remèdent (A8), @clock transporte, poison traverse applySig', () => {
  let res = analyze('variant Side { buy | sell }\nsig = if close > open then Side.buy else na\nresolved = sig ?? Side.sell\naction = match resolved { buy -> 1; sell -> 2 }');
  assert.deepEqual(codes(res), [], '?? Side.sell ne peut plus être na — pas de bras na exigé');

  res = analyze('variant P { on | off }\nq = match nz(na, P.off) { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), [], 'nz(na, défaut sûr) remède');

  res = analyze('variant P { on | off }\nx = if close > open then P.on else na\ny = x@"1d"\nq = match y { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], '@clock transporte la provenance na');

  res = analyze('plot ema(unknownIdent, 20)');
  assert.deepEqual(codes(res), ['ErrUnbound'], '1 faute racine = 1 message à travers une α-famille');

  res = analyze('x = ema(unknownIdent, 20)');
  assert.deepEqual(codes(res), ['ErrUnbound'], '1 seule erreur racine');
  assert.deepEqual(warnCodes(res), [], 'pas de WarnTop parasite sur un bind empoisonné');
});

test('revue P1 pass-5 — unescape restreint aux échappements documentés', () => {
  const src = 'lbl = "a\\nb {close}"';
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, []);
  const prog = lowerProgram(src, tree);
  assert.equal(prog.stmts[0].value.frags[0], 'a\\nb ', 'le backslash-n survit tel quel (seuls \\{ \\} \\\\ se déséchappent)');
});

test('revue P1 pass-6 — plot alias : jamais une série fantôme', () => {
  let res = analyze('plot close as z');
  assert.deepEqual(res.diagnostics, [], 'alias non lié ≠ ErrUnbound');
  assert.ok(res.summary.some((l) => l === 'plot: price'), JSON.stringify(res.summary));

  res = analyze('x = 1\nplot close as x');
  assert.ok(res.summary.some((l) => l === 'plot: price'), 'alias lié par hasard ≠ série parasite');

  res = analyze('m = macd(close)\nplot m.hist as histogram');
  assert.deepEqual(codes(res), [], JSON.stringify(res.diagnostics));
});

test('revue P1 pass-7 — @clock transporte poison ; bras ctor étranger = ErrArg', () => {
  let res = analyze('plot (unknownIdent + close)@"1d"');
  assert.deepEqual(codes(res), ['ErrUnbound'], 'anti-cascade à travers [At]');

  res = analyze('mark (unknownIdent > close)@"1d"');
  assert.deepEqual(codes(res), ['ErrUnbound']);

  res = analyze('variant A { X | Y }\nvariant B { W | Z }\nq = A.X\nr = match q { X -> 1; Y -> 2; W -> 3 }');
  assert.deepEqual(codes(res), ['ErrArg'], 'ctor nullaire ÉTRANGER = bras mort diagnostiqué');

  res = analyze('variant A { X | Y }\nq = A.X\nr = match q { X -> 1; Y -> 2 }');
  assert.deepEqual(codes(res), [], 'couverture propre inchangée');
});

test('revue P1 pass-8 — la classe « flag perdu à l’éliminateur » fermée (matrice)', () => {
  const pre = 'variant P { on | off }\nr0 = {tag: P.on}\nv = vec.fill(3, r0)\ni = count(close > open, 20)\n';
  let res = analyze(pre + 'q = match v[i].tag { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], 'Proj transporte maybeNa');

  res = analyze(pre + 'q = let {tag} = v[i] in match tag { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], 'destructure transporte maybeNa');

  res = analyze(pre + 'q = match (v[i] with {tag: P.off}).tag { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], 'With transporte maybeNa');

  res = analyze('bb2 = bollinger(close, 20)\nu = bb2.upper\nq2 = u - close\nplot q2');
  assert.deepEqual(res.diagnostics, [], 'récepteur sûr : pas de faux maybeNa, Σλ=0 propre');

  res = analyze('p = close[unknownIdent]');
  assert.deepEqual(codes(res), ['ErrUnbound'], 'delay-scalaire garde le poison de l’indice');

  res = analyze('l = [unknownIdent, close]');
  assert.deepEqual(codes(res), ['ErrUnbound'], 'ListLit court-circuite les éléments empoisonnés');

  res = analyze('l = [close, tf("1d")]');
  assert.deepEqual(codes(res), ['ErrDim'], 'le vrai mismatch reste flaggé');
});

test('revue P1 pass-9 — fold/loop/vec.fold portent maybeNa sur un résultat variant', () => {
  const pre = 'variant P { on | off }\n';
  for (const call of [
    'loop(3, P.off, (x) -> if close > open then P.on else na)',
    'fold(window(close, 5), P.off, (acc, x) -> if x > 50 then P.on else na)',
    'vec.fold(window(close, 5), P.off, (acc, x) -> if x > 50 then P.on else na)',
  ]) {
    const res = analyze(pre + 'q = match ' + call + ' { on -> 1; off -> 2 }');
    assert.deepEqual(codes(res), ['ErrTotalMatch'], call);
  }
  let res = analyze(pre + 'q = match loop(3, P.off, (x) -> if close > open then P.on else na) { on -> 1; off -> 2; na -> 0 }');
  assert.deepEqual(codes(res), [], 'bras na fourni');
  res = analyze(pre + 'q = match loop(3, P.off, (x) -> if close > open then P.on else P.off) { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), [], 'corps sûr : pas de bras na exigé');
});

test('revue P1 pass-10 — maybeNa porté À TRAVERS un record (introducteurs : RecordLit/With/applySig)', () => {
  const pre = 'variant P { on | off }\nx = if close > open then P.on else na\n';
  let res = analyze(pre + 'r = {tag: x}\nq = match r.tag { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], 'RecordLit porte la provenance du champ');

  res = analyze(pre + 'r = {tag: x}\nq = match r.tag { on -> 1; off -> 2; na -> 0 }');
  assert.deepEqual(codes(res), [], 'bras na fourni');

  res = analyze(pre + 'r0 = {tag: P.off}\nr = r0 with {tag: x}\nq = match r.tag { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], 'With porte la provenance de la valeur neuve');

  res = analyze(pre + 'r = {tag: x}\nq = let {tag} = r in match tag { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], 'destructure hérite via le record entier');

  res = analyze(pre + 'r = {tag: x}\nq = match nz(r.tag, P.off) { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), [], 'nz remédie');

  res = analyze('variant P { on | off }\nq = match fold(window(close, 5), {tag: P.off}, (acc, x) -> if x > 50 then {tag: P.on} else na).tag { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], 'résultat RECORD de fold hérite (applySig élargi)');

  res = analyze('variant P { on | off }\nr0 = {tag: P.off}\nq = match r0.tag { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), [], 'record entièrement sûr : rien d’exigé');

  res = analyze('variant P { on | off }\nx = if close > open then P.on else na\nr = {tag: x, safe: P.off}\nq = match r.safe { on -> 1; off -> 2 }');
  assert.deepEqual(codes(res), ['ErrTotalMatch'], 'sur-approximation record-entier ACTÉE (as-built) : le frère hérite — P2 na-flow raffinera');
});

test('revue P1 pass-11 — un contrôle de paramètre en échec poisonne (anti-cascade complet)', () => {
  let res = analyze('x = ema(tf("1d"), 20)');
  assert.deepEqual(codes(res), ['ErrArg'], '1 seule erreur racine');
  assert.deepEqual(warnCodes(res), [], 'pas de WarnTop parasite trompeur');

  res = analyze('plot ema(tf("1d"), 20)');
  assert.deepEqual(codes(res), ['ErrArg'], 'pas d’ErrPlot en cascade');

  res = analyze('x = ema(tf("1d"), 20)\ny = ema(x, 5)\nplot y');
  assert.deepEqual(codes(res), ['ErrArg'], 'chaîne : 1 faute racine = 1 message');

  res = analyze('x = ema()');
  assert.deepEqual(codes(res), ['ErrArg'], 'arité aussi');
  res = analyze('x = clamp(up, 0, 1)\nplot x');
  assert.deepEqual(codes(res), ['ErrArg']);

  res = analyze('w = window(close, 20000)\nplot sma(close, 14)');
  assert.deepEqual(codes(res), ['ErrTotal'], 'cap > N_max poisonne, la 2e racine saine vit');
});

test('revue P1 pass-12 — étiquettes distinctes imposées (variant/record/with), first-wins', () => {
  let res = analyze('variant P { C(price) | C(level) }\nq = P.C(close)');
  assert.deepEqual(codes(res), ['ErrTotalType'], 'le doublon est LA racine ; C(close) valide vit (first-wins)');

  res = analyze('variant P { on | on }');
  assert.deepEqual(codes(res), ['ErrTotalType']);

  res = analyze('record R { p: price, p: level }');
  assert.deepEqual(codes(res), ['ErrTotalType']);

  res = analyze('m = {a: 1, a: close}\nplot m.a + 1');
  assert.deepEqual(codes(res), ['ErrField'], 'RecordLit : doublon signalé, .a = premier (lit) utilisable');

  res = analyze('r0 = {a: 1}\nr = r0 with {a: 2, a: 3}');
  assert.deepEqual(codes(res), ['ErrField']);

  res = analyze('variant P { C(price) | D(level) }\nq = P.C(close)');
  assert.deepEqual(codes(res), [], 'étiquettes distinctes : rien');
});

test('#14a — kind-checks des overrides de présentation (§3.2.6 règle 6) : 1 erreur = 1 message', () => {
  // overrides valides ⇒ aucun diagnostic
  assert.deepEqual(codes(analyze('plot rsi(close, 14) { pane; scale: own; style: histogram; title: "F"; precision: 1; width: 2; offset: 3; guides: [20, 80] }')), []);
  assert.deepEqual(codes(analyze('plot ema(close, 20) { overlay }')), []);
  // chaque violation ⇒ exactement un ErrPresent
  assert.deepEqual(codes(analyze('plot ema(close, 20) { scale: middle }')), ['ErrPresent'], 'scale hors own|shared');
  assert.deepEqual(codes(analyze('plot ema(close, 20) { style: candles }')), ['ErrPresent'], 'glyphe hors enum');
  assert.deepEqual(codes(analyze('plot ema(close, 20) { offset: -1 }')), [], 'offset SIGNÉ accepté (#8 — un offset d’affichage n’est jamais non-causal)');
  assert.deepEqual(codes(analyze('plot ema(close, 20) { offset: -501 }')), ['ErrPresent'], 'offset < −MAX_OFFSET_BARS');
  assert.deepEqual(codes(analyze('plot ema(close, 20) { precision: close }')), ['ErrPresent'], 'precision non-littérale');
  assert.deepEqual(codes(analyze('plot ema(close, 20) { title: 42 }')), ['ErrPresent'], 'title non-chaîne');
  assert.deepEqual(codes(analyze('plot ema(close, 20) { guides: [30, close] }')), ['ErrPresent'], 'guide non-littéral');
  assert.deepEqual(codes(analyze('plot ema(close, 20) { overlay; pane }')), ['ErrPresent'], 'overlay/pane exclusifs');
});

test('#14a — overrides sur mark/fill ; props host inconnues (size) restent silencieuses', () => {
  assert.deepEqual(codes(analyze('mark close cross_up open "x" { style: cross; title: "sig" }')), []);
  assert.deepEqual(codes(analyze('mark close cross_up open "x" { size: 8 }')), [], 'size = cosmétique host, ignoré');
  assert.deepEqual(codes(analyze('fill open .. close { overlay; guides: [0] }')), []);
  assert.deepEqual(codes(analyze('fill open .. close { style: nope }')), ['ErrPresent']);
});

test('anti-prototype (revue Q3-B) : les noms hérités d\'Object.prototype ne résolvent RIEN — diagnostic propre, jamais un throw', () => {
  // avant le fix : NAMESPACES.math['constructor'] rendait le CONSTRUCTEUR HÉRITÉ (truthy)
  // ⇒ applySig recevait une fonction au lieu d'un Sig ⇒ TypeError non attrapée dans
  // l'éditeur. Tables à prototype null : le lookup rend undefined, ErrUnbound tombe.
  const HOSTILE = [
    'plot math.constructor(1)', 'plot math.toString(1)', 'plot math.hasOwnProperty(1)',
    'plot math.valueOf(1)', 'plot math.__proto__(1)', 'plot vec.constructor(1)',
    'plot stat.toString(1)', 'plot fmt.constructor(1)', 'plot time.constructor(1)',
    'plot constructor(5)', 'plot toString(5)', 'plot hasOwnProperty(5)', 'plot valueOf(5)',
  ];
  for (const src of HOSTILE) {
    const res = analyze(src); // ne doit JAMAIS jeter
    assert.ok(errors(res).length >= 1, `${src} : un diagnostic d'erreur PROPRE est exigé`);
    assert.ok(codes(res).every((c) => c.startsWith('Err')), `${src} : codes Err*, pas un crash`);
  }
});

// WarnLossy — le bord [Sub] « effacement dimensionnel D→quantity » (DESIGN-flux-lang §3.2.3 :
// une arête ≤lossy ⇒ COMPILE + WARNING). BUG de bord non câblé (investigation owner) : ctorCall
// (infer.ts) et with-update AVALAIENT le lossy EN SILENCE (contraste applySig qui warnait déjà) —
// prouvé : `variant V{C(quantity)}` + `V.C(close)` ne produisait AUCUN diagnostic. Ce test couvre
// enfin WarnLossy (jamais asserté) et prouve la MORSURE par contraste lossy/safe/incoercible.
test('WarnLossy — effacement D→quantity au bord [Sub] : ctor + with warnent (safe non, incoercible = ErrArg)', () => {
  const hasLossy = (res) => warnCodes(res).includes('WarnLossy');
  // (1) LOSSY : un payload/champ `quantity` reçoit un `price` (dimension effacée) ⇒ WarnLossy, sans erreur.
  const ctorL = analyze('variant V { C(quantity) }\nx = V.C(close)\nplot close');
  assert.ok(hasLossy(ctorL), 'ctor quantity←price ⇒ WarnLossy');
  assert.deepEqual(codes(ctorL), [], 'ctor lossy : compile (aucune erreur, juste le warning)');
  const withL = analyze('m = {a: 2 * high}\ny = m with {a: close}\nplot y.a');
  assert.ok(hasLossy(withL), 'with quantity←price ⇒ WarnLossy');
  // (2) SAFE (anti-faux-positif) : `price`←`price` ne warne PAS.
  assert.ok(!hasLossy(analyze('variant V { C(price) }\nx = V.C(close)\nplot close')), 'ctor price←price safe : pas de WarnLossy');
  assert.ok(!hasLossy(analyze('m = {a: high}\ny = m with {a: close}\nplot y.a')), 'with price←price safe : pas de WarnLossy');
  // (3) INCOERCIBLE (leq===false) : `num`←`price` ⇒ ErrArg, JAMAIS WarnLossy (la branche lossy ne mord que sur ≤lossy).
  const incoercible = analyze('variant V { C(num) }\nx = V.C(close)\nplot close');
  assert.ok(codes(incoercible).includes('ErrArg'), 'ctor num←price ⇒ ErrArg');
  assert.ok(!hasLossy(incoercible), 'incoercible ≠ lossy');
});

// ÉNUMÉRATION de la TABLE DE SIGNATURES (audit §3.4) : par CONSTRUCTION sur les BUILTIN_NAMES
// (source unique = clés de BUILTINS), pas par échantillon de ~25 comme avant. (a) sur-arité :
// aucun builtin flux n'est variadic ⇒ 8 args = Err* propre ; un SILENCE = arité non gardée.
// (b) TOTALITÉ (§3.2.9) : le checker ne JETTE JAMAIS sur une forme malformée ; un crash = totalité
// violée. Les deux MORDENT : un builtin neuf sans garde d'arité, ou un chemin qui throw, casse ici.
test(`infer — ÉNUMÉRATION table sigs : ${BUILTIN_NAMES.length} builtins × sur-arité (Err*) + totalité (jamais un crash)`, () => {
  const infOf = (src) => {
    const { tree, errors } = parseFlux(src);
    return errors.length ? null : inferProgram(lowerProgram(src, tree));
  };
  // (a) sur-arité : 8 args ⇒ au moins une erreur Err* propre
  let over = 0;
  for (const name of BUILTIN_NAMES) {
    const res = infOf(`plot ${name}(${Array(8).fill('close').join(', ')})`);
    assert.ok(res, `${name}(8×close) : parse attendu OK`);
    const errs = res.diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `${name}(8×close) : la SUR-ARITÉ doit être une erreur (silence = arité non gardée)`);
    assert.ok(errs.every((d) => d.code.startsWith('Err')), `${name}(8×close) : codes Err* propres, vu ${errs.map((d) => d.code)}`);
    over++;
  }
  assert.equal(over, BUILTIN_NAMES.length, 'tous les builtins couverts en sur-arité');
  assert.ok(over > 120, `population builtins attendue (${over})`);
  // (b) totalité : aucune forme malformée ne JETTE le checker (kind faux, arg négatif, décimal, couleur…)
  const FORMS = ['()', '(close)', '("x")', '(close > open)', '(close, 0-5)', '(1.5d)', '(up)'];
  let checks = 0;
  for (const name of BUILTIN_NAMES) for (const f of FORMS) {
    assert.doesNotThrow(() => infOf(`plot ${name}${f}`), `le checker JETTE sur ${name}${f} — totalité §3.2.9 violée`);
    checks++;
  }
  assert.ok(checks > 900, `totalité : ${checks} formes vérifiées`);
});

// CONTRAT DE TYPE par builtin (fix G1 — audit T4). L'énumération ci-dessus ne couvrait que la
// SUR-arité (Err* générique) + totalité ; le harnais de mutation T2 a PROUVÉ le trou G1 : relâcher
// la case kind/alpha/cap/litNat d'UN builtin en 'any' passait au vert (ni sous-arité ni mauvais-kind
// n'étaient assertés PAR builtin — seulement les gardes GLOBALES d'applySig). Ici, par CONSTRUCTION
// sur BUILTIN_PARAM_SPECS (projection de BUILTINS, source unique) : (a) arité-exacte → propre,
// (b) sous-arité (requis−1) → erreur d'ARITÉ, (c) mauvais-kind à CHAQUE position TYPÉE → erreur.
// Relâcher une case ⇒ la position ne rejette plus ⇒ ROUGE ici (tue le mutant INF-percentrank-anytype).
// Args VALIDE/MAUVAIS par type. NB : un LITTÉRAL coerce vers signal (leq(LIT,SIGNAL)='safe',
// INTENTIONNEL — un const peut servir de signal constant) ⇒ le mauvais-signal est une SÉRIE price,
// pas un littéral (exploré+classé T4 : coercion voulue, pas un trou).
test(`infer — CONTRAT DE TYPE par builtin (G1) : sous-arité + mauvais-kind par position typée (${BUILTIN_NAMES.length} builtins)`, () => {
  const infOf = (src) => { const { tree, errors } = parseFlux(src); return errors.length ? { parse: true } : inferProgram(lowerProgram(src, tree)); };
  const errsOf = (res) => (res.parse ? [{ code: 'ErrParse', message: 'parse' }] : res.diagnostics.filter((d) => d.severity === 'error'));
  const VALID = { alpha: 'close', litNat: '9', dscale: '2', cap: '8', any: 'close', 'kind:num': '2', 'kind:signal': '(close > 0)', 'kind:string': '"x"', 'kind:color': 'up', 'kind:level': '10' };
  const WRONG = { alpha: '"x"', litNat: '"x"', dscale: '"x"', cap: 'close', 'kind:num': '"x"', 'kind:signal': 'close', 'kind:string': '2', 'kind:color': '2', 'kind:level': '"x"' };
  const keyOf = (p) => (p.p === 'kind' ? `kind:${p.kindTag}` : p.p);
  const validArg = (p) => (p.p === 'lambda' ? (p.arity === 1 ? '(a) -> a' : '(a, b) -> a') : VALID[keyOf(p)]);
  const wrongArg = (p) => (p.p === 'lambda' ? 'close' : WRONG[keyOf(p)]);
  const typed = (p) => p.p === 'alpha' || p.p === 'litNat' || p.p === 'dscale' || p.p === 'cap' || p.p === 'kind';
  const exactMiss = [], underMiss = [], wrongMiss = [];
  let posChecks = 0;
  for (const [name, params] of Object.entries(BUILTIN_PARAM_SPECS)) {
    const required = params.filter((p) => !p.opt).length;
    const valid = params.map(validArg);
    // (a) arité-exacte : l'appel minimal valide ne porte AUCUNE erreur d'arité/kind
    const exact = errsOf(infOf(`x = ${name}(${valid.slice(0, required).join(', ')})\nplot close`));
    if (exact.some((d) => d.code === 'ErrArg' || d.code === 'ErrTotal' || d.code === 'ErrParse')) exactMiss.push(`${name} → ${exact.map((d) => d.code).join(',')}`);
    // (b) sous-arité : requis−1 args ⇒ erreur d'ARITÉ (message « attend … argument(s) »)
    if (required >= 1) {
      const under = errsOf(infOf(`x = ${name}(${valid.slice(0, required - 1).join(', ')})\nplot close`));
      if (!under.some((d) => /attend[^]*argument/.test(d.message))) underMiss.push(`${name}/${required}`);
    }
    // (c) mauvais-kind à CHAQUE position typée (requise OU optionnelle) ⇒ ≥1 erreur
    for (let i = 0; i < params.length; i++) {
      if (!typed(params[i])) continue;
      const len = Math.max(required, i + 1);
      const args = Array.from({ length: len }, (_, j) => (j === i ? wrongArg(params[j]) : validArg(params[j])));
      posChecks++;
      if (errsOf(infOf(`x = ${name}(${args.join(', ')})\nplot close`)).length === 0) wrongMiss.push(`${name}[${i}:${keyOf(params[i])}]`);
    }
  }
  assert.deepEqual(exactMiss, [], `arité-exacte : appels valides rejetés (garde trop stricte) : ${exactMiss.join(' ; ')}`);
  assert.deepEqual(underMiss, [], `sous-arité NON gardée par builtin (silence = arité relâchée) : ${underMiss.join(' ; ')}`);
  assert.deepEqual(wrongMiss, [], `mauvais-kind ACCEPTÉ par builtin (case de type relâchée en 'any' ?) : ${wrongMiss.join(' ; ')}`);
  assert.ok(posChecks > 200, `couverture des positions typées attendue (vu ${posChecks})`);
});

// GOLDEN-LOCK des TYPES de paramètres des builtins (fix G1 — audit T4). L'énumération de contrat
// ci-dessus est DATA-DRIVEN sur BUILTIN_PARAM_SPECS : relâcher UNE case en 'any' change AUSSI la
// projection ⇒ la position n'est plus « typée » ⇒ l'énumération devient aveugle à SA PROPRE mutation
// (le mutant INF-percentrank-anytype survivait). Ce lock ABSOLU épingle la STRUCTURE de types : la
// signature de percentrank est "alpha,litNat" ; la relâcher en "any,litNat" ⇒ ROUGE. C'est le pendant
// exact du golden de coût (B1). Modifier la table de sigs = mettre CE golden à jour dans le MÊME diff
// (le changement devient un diff de TEST visible). Généré mécaniquement depuis BUILTIN_PARAM_SPECS.
test('infer — GOLDEN-LOCK des types de paramètres des builtins (G1 : relâcher une case kind/alpha/cap/litNat = ROUGE)', () => {
  const sigOf = (ps) => ps.map((p) => (p.p === 'kind' ? `kind:${p.kindTag}` : p.p) + (p.opt ? '?' : '')).join(',');
  const actual = {};
  for (const n of Object.keys(BUILTIN_PARAM_SPECS).sort()) actual[n] = sigOf(BUILTIN_PARAM_SPECS[n]);
  const GOLDEN = {
    "accelerator": "", "accumulativeSwingIndex": "kind:num?", "ad": "", "adx": "litNat",
    "alma": "alpha,litNat?,kind:num?,kind:num?", "aroon": "litNat?", "aroondown": "alpha,litNat", "aroonup": "alpha,litNat",
    "atr": "litNat?", "avg": "alpha,litNat", "awesome": "", "balanceOfPower": "",
    "barssince": "kind:signal", "bbPctB": "alpha,litNat?,kind:num?", "bbw": "alpha,litNat?,kind:num?", "bollinger": "alpha,litNat?,kind:num?",
    "cci": "alpha,litNat?", "chaikinOscillator": "litNat?,litNat?", "chaikinVolatility": "litNat", "chandeKrollStop": "litNat,kind:num,litNat",
    "change": "alpha,litNat", "chopZone": "litNat?", "choppiness": "litNat", "clamp": "alpha,alpha,alpha", // R4-Z6 : bornes RESSERRÉES any→alpha (gate décimal, miroir transcendantes R3)
    "cmf": "litNat", "cmo": "alpha,litNat", "connorsRsi": "alpha,litNat?,litNat?,litNat?", "coppock": "alpha,litNat,litNat,litNat",
    "correl": "alpha,alpha,litNat", "count": "kind:signal,litNat", "cum": "alpha", "cumSince": "kind:signal,alpha",
    "darken": "kind:color,kind:num", "dema": "alpha,litNat?", "directionalMovement": "", "donchian": "litNat",
    "dpo": "alpha,litNat", "eldersForceIndex": "alpha,litNat", "ema": "alpha,litNat?", "emadaptive": "alpha,alpha",
    "envelopes": "alpha,litNat,kind:num", "eom": "litNat?,kind:num?", "fade": "kind:color,kind:num", "falling": "alpha,litNat?",
    "fiftyTwoWeek": "litNat?", "fisher": "litNat?", "fisherv": "alpha", "fold": "any,any,lambda",
    "gmma": "alpha", "hammingMa": "alpha,litNat?", "hex": "kind:string", "highest": "alpha,litNat",
    "historicalVolatility": "alpha,litNat", "hma": "alpha,litNat?", "hsl": "kind:num,kind:num,kind:num", "hsla": "kind:num,kind:num,kind:num,kind:num",
    "ichimoku": "litNat?,litNat?,litNat?,litNat?", "iirhalf": "alpha", "in_session": "kind:string?", "is_na": "any",
    "is_some": "any", "kama": "alpha,litNat?", "kdj": "litNat?,litNat?,litNat?", "kdjs": "alpha,litNat",
    "keltner": "alpha,litNat,kind:num?,litNat?", "klingerOscillator": "litNat?,litNat?,litNat?", "kst": "alpha", "lighten": "kind:color,kind:num",
    "loop": "cap,any,lambda,lambda?", "lowest": "alpha,litNat", "lrSlope": "alpha,litNat", "lsma": "alpha,litNat",
    "macd": "alpha,litNat?,litNat?,litNat?", "map": "any,lambda", "massIndex": "litNat,litNat", "mcginleyDynamic": "alpha,litNat?",
    "median": "", "mfi": "litNat?", "mix": "kind:color,kind:color,kind:num", "momentum": "alpha,litNat",
    "netVolume": "", "norm": "any", "obv": "", "parabolicSar": "kind:num?,kind:num?,kind:num?",
    "percentrank": "alpha,litNat", "pivotStandard": "", "pivot_high": "alpha,litNat,litNat", "pivot_low": "alpha,litNat,litNat",
    "pnf": "kind:level,litNat", "priceOscillator": "alpha,litNat,litNat", "pvt": "", "range": "kind:level",
    "renko": "kind:level", "returns": "alpha,litNat?", "rgb": "kind:num,kind:num,kind:num", "rgba": "kind:num,kind:num,kind:num,kind:num",
    "rising": "alpha,litNat?", "roc": "alpha,litNat", "rsi": "alpha,litNat?", "rvi": "litNat",
    "sma": "alpha,litNat?", "smiErgodic": "alpha,litNat,litNat,litNat", "smma": "alpha,litNat?",
    "stdErrorBands": "alpha,litNat?,kind:num?", "stderr": "alpha,litNat", "stdev": "alpha,litNat", "stochRsi": "alpha,litNat,litNat,litNat?,litNat?",
    "stochastic": "litNat,litNat", "str": "any", "streak": "alpha", "sum": "alpha,litNat",
    "superTrend": "litNat?,kind:num?", "tema": "alpha,litNat?", "tf": "kind:string", "tr": "",
    "trix": "alpha,litNat", "trueRange": "", "tsi": "alpha,litNat,litNat",
    // T7a (A11) : les DEUX ponts de représentation, EXPLICITES (jamais de coercition silencieuse)
    "toDecimal": "alpha,dscale", "toFloat": "any", "typical": "",
    "ulcerIndex": "alpha,litNat?", "ultimateOscillator": "litNat,litNat,litNat", "valuewhen": "kind:signal,alpha", "volumeOscillator": "litNat,litNat",
    "vortex": "litNat", "vwap": "", "vwma": "alpha,litNat", "williamsAlligator": "",
    "williamsFractal": "", "williamsR": "litNat?", "window": "alpha,cap", "withAlpha": "kind:color,kind:num",
    "wma": "alpha,litNat?",
  };
  assert.deepEqual(actual, GOLDEN, 'la table de types des builtins a dérivé — si INTENTIONNEL, mettre à jour ce golden dans le MÊME diff ; relâcher une case kind/alpha/cap/litNat en any = un trou G1');
});

// ALGÈBRE DIMENSIONNELLE (audit §3.4 : addClass/mulClass/divClass étaient échantillonnés) — vérifiée
// par COMPORTEMENT OBSERVABLE (dimension inférée) : LOIS de commutativité ×, inverse ×/÷, et les
// résultats de produit/quotient/delta (P·V, P², ratio, δ→level). Une régression d'algèbre mord ici.
test('infer — algèbre dimensionnelle : commutativité ×, inverse ×/÷, produits/quotients/deltas', () => {
  const res = analyze('pv1 = close * volume\npv2 = volume * close\ninv = (close * volume) / volume\np2 = close * close\nr1 = close / close\nr2 = close / open\nd1 = close - close\nd2 = high - low');
  const K = (n) => kindOf(res, n);
  assert.equal(K('pv1'), K('pv2'), '× COMMUTATIF : close*volume ≡ volume*close');
  assert.equal(K('pv1'), 'pv', 'close*volume = pv (P·V)');
  assert.equal(K('inv'), 'price', 'INVERSE ×/÷ : (close*volume)/volume = price (P·V/V=P)');
  assert.equal(K('p2'), 'dim[P^2]', 'close*close = P² (dimension composée plottable, A3)');
  assert.equal(K('r1'), 'ratio', 'close/close = ratio (sans dimension)');
  assert.equal(K('r2'), 'ratio', 'close/open = ratio');
  assert.equal(K('d1'), 'level', 'close−close = level (δ d\'un price)');
  assert.equal(K('d2'), 'level', 'high−low = level');
});

test('R42 (routé Z2) — emadaptive est α-preserving sur x : un α-SÉRIE n’efface plus la dimension (parité ema/kama)', () => {
  // Le ret ridait le JOIN des 2 alphas : `emadaptive(close, rsi/100)` (usage documenté)
  // rendait QUANTITY — la dimension price effacée SANS diagnostic, pendant qu'ema/kama
  // préservent. Le ret ride x seul ; les gates alpha des 2 params restent (dec rejeté).
  const errOf = (src) => { const { tree } = parseFlux(src); const inf = inferProgram(lowerProgram(src, tree)); return inf.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code).join(','); };
  assert.equal(errOf('y = emadaptive(close, rsi(close, 5) / 100) - volume\nplot close'), 'ErrDim', 'α-série : price préservé (price − volume = ErrDim, comme ema/kama)');
  assert.equal(errOf('y = emadaptive(close, 0.5) - volume\nplot close'), 'ErrDim', 'α-const : inchangé');
  assert.equal(errOf('y = emadaptive(close, rsi(close, 5) / 100) - open\nplot close'), '', 'price − price : légal (la préservation ne sur-rejette pas)');
  assert.match(errOf('y = emadaptive(close, 1.50d)\nplot close'), /ErrArg/, 'gate alpha : le décimal reste rejeté (les params n’ont pas bougé)');
});

// ── astScan, le crible (GO owner 2026-07-25) : TOUT littéral String est du texte AUTHORÉ ──
// La garde vit à la RACINE et non par consommateur, parce que les valeurs de bloc, les metaArgs
// d'`input()` et les arguments d'actif sont lus STRUCTURELLEMENT : ils ne traversent JAMAIS la
// synthèse d'expression. Une garde par site rouvrirait un trou à chaque production ajoutée.
test('astScan — la classe invisible est rejetée dans TOUT littéral String, quelle que soit la production', () => {
  const B = '\u202E'; // bidi trojan-source (échappement : un littéral de contrôle ne survit pas à une édition)
  const VECTEURS = [
    ['label de mark', `plot close\nmark close > open "a${B}b"`],
    ['label d alert', `plot close\nalert close > open "a${B}b"`],
    ['override title:', `plot rsi(close, 14) { pane; title: "a${B}b" }`],
    ['metaArg d input', `plot rsi(close, input(14, 2..100, title: "a${B}b"))`],
    ['defaut String d input', `lbl = input("a${B}b", title: "ok")\nplot close`],
    ['nom d actif', `plot series("a${B}b").close`],
  ];
  for (const [nom, src] of VECTEURS) {
    const res = analyze(src);
    assert.ok(codes(res).includes('ErrArg'), `${nom} : rejeté`);
    // Portée ÉLARGIE : on compte tout diagnostic qui parle du MÊME défaut, quel que soit son
    // libellé. Filtrer sur le préfixe `chaîne : ` ne voyait qu'une garde dédoublée qui se
    // formulerait À L'IDENTIQUE — c'est-à-dire pas celle qu'on craint. (Un `d:` fautif émet bien
    // DEUX diagnostics, mais pour DEUX fautes réelles : le bidi, puis la donnée de path invalide ;
    // le second ne nomme pas le point de code, il ne compte donc pas ici.)
    const m = errors(res).filter((d) => /U\+202E/.test(d.message));
    assert.equal(m.length, 1, `${nom} : UN seul diagnostic pour UNE faute (pas de garde dédoublée)`);
    assert.match(m[0].message, /cha\u00eene : .*bidi U\+202E/, `${nom} : c'est bien le CRIBLE, et la raison est NOMMÉE`);
    assert.ok(!m[0].message.includes(B), `${nom} : le message ne REJOUE pas la charge`);
  }

  // les autres classes du prédicat
  for (const [nom, ch] of [['contrôle C0', '\u0001'], ['DEL/C1', '\u007F'], ['surrogate isolé', '\uD800']]) {
    assert.ok(codes(analyze(`plot close\nmark close > open "a${ch}b"`)).includes('ErrArg'), `${nom} rejeté`);
  }
  // ⚠ la LONGUEUR n'est PAS de ce ressort : c'est une politique par PRODUCTION (une string de
  // plan est bornée à MAX_PLAN_STR_LEN, une donnée de path `d:` légitimement bien plus longue).
  // Les confondre rejetait un path légal — cf. canvas-infer « coordonnée de path d: hors gamme ».
  assert.deepEqual(codes(analyze(`plot close\nmark close > open "${'x'.repeat(300)}"`)), [], 'un label LONG reste légal ici');

  // ⚠ TÉMOINS — la règle ne doit RIEN casser de légitime : méta-caractères de balisage (leur
  // sûreté appartient au puits d'affichage), accents, CJK, séparateur médian, et un label LONG
  // (aucune troncature : le rejet remplace l'assainissement, il ne le déguise pas).
  const legit = 'plot series("BTC-USD").close @ "1h" { pane; title: "RSI < 30 & plus · 移動平均" }';
  assert.deepEqual(codes(analyze(legit)), [], 'le témoin légal compile');
  const long = 'Croisement haussier confirmé par un volume supérieur à la moyenne mobile · 移動平均';
  assert.ok(long.length > 64);
  assert.deepEqual(codes(analyze(`plot close\nmark close > open "${long}"`)), [], 'un label long et légal compile');
});

test('astScan — la TABULATION est un BLANC, pas une classe hostile (les autres C0 le restent)', () => {
  // Deux préoccupations distinctes : les strings de PLAN refusent tout C0 pour la canonicité JCS
  // mono-ligne ; le crible, lui, protège l'AFFICHAGE. U+0009 n'est pas un vecteur de spoofing —
  // c'est un blanc, et `wsp` LÉGITIME dans de vraies productions : mesuré, `parsePathData`
  // l'accepte exactement comme un espace. Le refuser aurait été un faux positif sur du SVG valide.
  assert.deepEqual(codes(analyze('plot close\nmark close > open "a\u0009b"')), [], 'TAB dans un label : légale');
  // ⚠ le LF est ATTEIGNABLE dans un littéral : le scanner saute le caractère qui suit un
  // antislash AVANT de tester la fin de ligne, donc `"a\\<LF>b"` porte un vrai LF. La jambe LF
  // du prédicat est donc VIVANTE — elle est épinglée juste après, hors de la boucle `d:` (un LF
  // ne peut pas s'écrire dans une donnée de path sans antislash).
  for (const [nom, ws] of [['TAB', '\u0009'], ['CR', '\u000D']]) {
    assert.deepEqual(codes(analyze(`plot close\npath { at: (screen.cx, screen.cy), d: "M0 0${ws}L10 10" }`)), [],
      `${nom} dans une donnée de path : légal — ce sont EXACTEMENT les trois blancs que parsePathData saute`);
  }
  // ⚠ n'en exempter qu'un serait arbitraire : le raisonnement vaut pour les trois, et ne prendre
  // que la TABULATION avait produit un faux positif sur CR.
  // le LF est ATTEIGNABLE (antislash antéposé) ⇒ la jambe LF du prédicat est VIVANTE
  assert.deepEqual(codes(analyze('plot close\nmark close > open "a\\\nb"')), [], 'LF littéral : blanc légal');
  // ⚠ le CONTRAIRE reste verrouillé : les C0 INVISIBLES sont de la même famille que le bidi
  assert.ok(codes(analyze('plot close\nmark close > open "a\u0001b"')).includes('ErrArg'), 'U+0001 reste refusé');
  assert.ok(codes(analyze('plot close\nmark close > open "a\u007Fb"')).includes('ErrArg'), 'DEL reste refusé');
  // ⚠ la carve-out est EXACTEMENT les trois blancs que parsePathData saute — ni plus : VT et FF
  // sont des C0 invisibles, pas des blancs de ces productions. L'élargir doit rougir ici.
  assert.ok(codes(analyze('plot close\nmark close > open "a\u000Bb"')).includes('ErrArg'), 'VT (U+000B) refusé');
  assert.ok(codes(analyze('plot close\nmark close > open "a\u000Cb"')).includes('ErrArg'), 'FF (U+000C) refusé');
});

test('astScan — le crible porte sur TOUT texte authoré, pas sur les nœuds `kind===String`', () => {
  const B = '\u202E';
  // Ces deux productions portent leur texte dans des champs `string` NUS, sans nœud englobant :
  //   ClockOperand = { tag:'str', value }   ·   InterpStr = { frags: string[] }
  // Un crible indexé sur `kind === 'String'` les rate — c'est le trou qu'une garde « à la racine »
  // est précisément censée fermer, et il ne se voit que si on le teste.
  const horloge = analyze(`plot ema(close, 9) @ "1${B}h"`);
  assert.ok(errors(horloge).some((d) => /cha\u00eene : .*bidi/.test(d.message)),
    'jeton d\'horloge : champ NU d\'un ClockOperand, criblé quand même');

  const interp = analyze(`plot close\nmark close > open "a{close}${B}b"`);
  assert.ok(errors(interp).some((d) => /cha\u00eene : .*bidi/.test(d.message)),
    'fragment d\'interpolation : élément de tableau `string`, criblé quand même');
});

test('astScan — le diagnostic pointe le littéral, pas la racine du programme', () => {
  const B = '\u202E';
  const src = `plot close\nmark close > open "a${B}b"`;
  const d = errors(analyze(src)).find((x) => /cha\u00eene : /.test(x.message));
  assert.ok(d, 'un diagnostic est émis');
  // le span DOIT être serré sur la chaîne fautive : c'est lui qui surligne dans l'éditeur.
  assert.ok(d.to - d.from < src.length, 'span SERRÉ, jamais toute la source (le repli sur la racine)');
  assert.ok(d.from > 0, 'ne commence pas au début du programme');
  assert.ok(src.slice(d.from, d.to).includes(B), 'le span couvre bien le littéral fautif');
});

test('astScan — ordre SOURCE des diagnostics (le parcours est en pile : sans tri, les messages dériveraient)', () => {
  const B = '\u202E';
  const res = analyze(`plot series("z${B}1").close\nmark close > open "z${B}2"`);
  const m = errors(res).filter((d) => /cha\u00eene : /.test(d.message));
  assert.equal(m.length, 2, 'les DEUX littéraux hostiles sont signalés');
  assert.ok(m[0].from < m[1].from, 'ordre SOURCE, pas ordre de pile');
});

// ── [R33] : un bloc de STYLE ne porte que des props — un statement d'ANALYSE y est REFUSÉ ──
test('[R33] — statement d\'analyse dans un bloc de style plot/mark/fill : refus nommé (avant : perdu en silence ×5 moteurs, jamais typé)', () => {
  const errs = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], 'parse');
    return inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
  };
  // les 5 formes mesurées R33 : chacune produisait 1 sink et 0 diagnostic
  for (const src of [
    'plot ema(close, 9) {\n  plot rsi(close, 14)\n}',
    'plot ema(close, 9) {\n  assert close < 0.0 "impossible"\n}',
    'plot ema(close, 9) {\n  alert close > open "up"\n}',
    'mark close > open {\n  plot rsi(close, 14)\n}',
    'fill ema(close, 5)..ema(close, 20) {\n  plot rsi(close, 14)\n}',
  ]) {
    const e = errs(src);
    assert.ok(e.some((d) => d.code === 'ErrPresent' && /statement d’ANALYSE/.test(d.message)), `refus attendu — reçu [${e.map((d) => d.code).join(',')}] pour « ${src.slice(0, 40)} »`);
  }
  // non-surrejet : props seules, plot nu, frères — 0 diagnostic ; la prop FAUSSE erre encore
  assert.deepEqual(errs('plot ema(close, 9) {\n  width: 2\n}'), [], 'props pures intactes');
  assert.deepEqual(errs('plot ema(close, 9)\nplot rsi(close, 14)'), [], 'frères intacts');
  assert.ok(errs('plot ema(close, 9) {\n  width: pasUnIdent\n}').some((d) => d.code === 'ErrPresent'), 'prop fausse erre toujours');
});

test('[R34] — un sink d\'analyse dans un hook repr/tool est REFUSÉ par le pare-feu (avant : typé puis avalé, mism 0 ×5)', () => {
  const errs = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], 'parse');
    return inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
  };
  const e1 = errs('representation R() {\n  render: {\n    assert 1 > 2 "toujours faux"\n  }\n}\nplot close');
  assert.ok(e1.some((d) => d.code === 'ErrFirewall'), `ErrFirewall attendu — reçu [${e1.map((d) => d.code).join(',')}]`);
  const e2 = errs('tool T() {\n  render: {\n    plot close\n  }\n}\nplot close');
  assert.ok(e2.some((d) => d.code === 'ErrFirewall'), `tool : ErrFirewall attendu — reçu [${e2.map((d) => d.code).join(',')}]`);
  // non-surrejet : une prim de scène LÉGITIME dans le hook reste acceptée
  assert.deepEqual(errs('representation R2() {\n  render: {\n    circle { at: (1.0, 2.0) }\n  }\n}\nplot close'), [], 'prim légitime intacte');
});

test('[R35] — la CLÉ décide : transform:/barExtent: gardent le pare-feu, render: garde le canvas', () => {
  const errs = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], 'parse');
    return inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
  };
  const eT = errs('representation R(box) {\n  transform: {\n    w: rand()\n  }\n}\nplot close');
  assert.ok(eT.some((d) => d.code === 'ErrFirewall'), `transform+rand : ErrFirewall attendu — reçu [${eT.map((d) => d.code).join(',')}] (R34 l'ÉTEIGNAIT : canvas posé sur la forme, pas la clé)`);
  const eB = errs('tool T() {\n  barExtent: {\n    w: now()\n  }\n}\nplot close');
  assert.ok(eB.some((d) => d.code === 'ErrFirewall'), `barExtent+now : ErrFirewall attendu — reçu [${eB.map((d) => d.code).join(',')}]`);
  assert.deepEqual(errs('representation R2() {\n  render: {\n    circle { at: (1.0, 2.0) }\n  }\n}\nplot close'), [], 'render: bloc reste canvas (prim légitime)');
});

// ── [R36] GARDE PERMANENTE du pare-feu de déterminisme (leçon 28) ────────────
// L'invariant porteur du dépôt (CLAUDE.md : « P&F/Renko/VPVR binning, the reducer …
// bit-identical cross-machine ») n'avait AUCUN témoin négatif par surface : une seule
// clé de hook était testée, et une garde posée sur la FORME au lieu de la CLÉ (R34) a
// éteint le pare-feu dans les 6 hooks d'ANALYSE pendant un round entier — rand()/now()/
// hover acceptés dans le binning, 18 fuites, découvertes par un round adverse et non par
// la suite. Cette garde ÉNUMÈRE le produit (noms canvas × clés d'analyse × formes) depuis
// les listes SOURCE (jamais recopiées à la main) : toute nouvelle strate ou tout nouveau
// nom hérite du témoin d'office. M-R35-HOOKCANVAS-KEYBLIND ne peut plus vivre.
// [R37] le titre promettait TROIS formes, le corps n'en balayait que DEUX — et la
// troisième (prim) fuyait 96/96 : primStmt() ouvre canvas() lui-même, la branche `prim`
// du visiteur de hooks était aveugle à la clé (8e « défaut dans le fix »). La forme PRIM
// entre au produit ; et le NON-SURREJET de render: se pin aux trois formes aussi (la
// forme EXPR de render: était sur-rejetée 16/16). M-R37-PRIM-KEYBLIND · M-R37-RENDER-EXPR.
// [R38] la clé décide pour tout le CORPS, à toute PROFONDEUR : le belt [R37] jugeait le
// TAG AST de la valeur, donc une primitive UN NIVEAU PLUS BAS — dans le bloc, sous un
// group, sous une scene en position d'expr — ouvrait SON canvas() et rallumait la
// présentation (42/112 noms servis sans AUCUN diagnostic, 9e « défaut dans le fix »).
// Les formes IMBRIQUÉES entrent au produit ; et `persistKey` entre à la liste des clés
// (grammar.md §reprKey la nomme, la garde ne la balayait pas — dimension non épinglée,
// finding L4). M-R38-PRIM-CTX.
test('[R36] GARDE — tout nom CANVAS est refusé dans TOUTE clé de hook d\'ANALYSE, aux formes de valeur ET aux formes imbriquées', () => {
  const errs = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `parse: ${src}`);
    return inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
  };
  // les listes viennent du SOURCE : ajouter un builtin canvas étend la garde sans y toucher
  const names = [...new Set([...HOST_REF_CANVAS_NAMES, ...CANVAS_BUILTIN_NAMES])];
  assert.ok(names.length >= 15, `l'inventaire canvas doit être peuplé — ${names.length}`);
  // toute clé de hook SAUF `render` est de l'ANALYSE (§3.2.5 · DESIGN-display : transform/
  // reduce restent purs et renderer-agnostiques ; seul renderPrimitive change). Les clés
  // n'ont PAS de liste source (le code traite toute clé ≠ render en analyse) : la liste
  // suit grammar.md — reprKey SANS render, plus les clés tool.
  const ANALYSIS = [
    ['representation R(box)', 'transform'], ['representation R(box)', 'reduce'],
    ['representation R(box)', 'liveReduce'], ['representation R(box)', 'updateLastUnit'],
    ['representation R(box)', 'persistKey'], // [R38] grammar.md la nomme, la garde l'omettait (L4)
    ['tool T()', 'barExtent'], ['tool T()', 'priceExtent'],
  ];
  let checked = 0;
  for (const [head, key] of ANALYSIS) {
    for (const n of names) {
      const call = /^(hover|pane|screen|self)$/.test(n) || n.includes('.') ? n : `${n}()`;
      for (const src of [
        `${head} {\n  ${key}: ${call}\n}\nplot close`,               // forme EXPR
        `${head} {\n  ${key}: {\n    w: ${call}\n  }\n}\nplot close`, // forme BLOC (le trou R34)
        `${head} {\n  ${key}: circle { at: (${call}, 2.0) }\n}\nplot close`, // forme PRIM (le trou R36 : primStmt ouvre canvas lui-même)
        `${head} {\n  ${key}: {\n    circle { at: (${call}, 2.0) }\n  }\n}\nplot close`, // [R38] BLOC>PRIM (le trou R37 : la garde lisait le tag de la VALEUR)
        `${head} {\n  ${key}: {\n    group {\n      circle { at: (${call}, 2.0) }\n    }\n  }\n}\nplot close`, // [R38] BLOC>GROUP>PRIM
        `${head} {\n  ${key}: scene { circle { at: (${call}, 2.0) } }\n}\nplot close`, // [R38] EXPR>SCENE>PRIM (la scene ouvre canvas — le contexte d'analyse doit gagner)
      ]) {
        const e = errs(src);
        assert.ok(e.some((d) => d.code === 'ErrFirewall'),
          `« ${n} » doit être refusé dans ${key} — reçu [${e.map((d) => d.code).join(',') || 'RIEN'}]`);
        checked++;
      }
    }
  }
  assert.ok(checked >= 630, `la garde doit couvrir le produit entier — ${checked} cas`);
  // NON-SURREJET, l'autre moitié de la loi : `render` EST de la présentation — AUX TROIS FORMES
  // (la forme EXPR était sur-rejetée ErrFirewall 16/16 avant [R37] ; tween() discrimine seul :
  // générateur de présentation, ErrFirewall garanti à canvasDepth 0)
  assert.deepEqual(errs('representation R2() {\n  render: {\n    circle { at: (1.0, 2.0) }\n  }\n}\nplot close'), [], 'render: bloc reste canvas');
  assert.deepEqual(errs('representation R3() {\n  render: circle { at: (rand(), 2.0) }\n}\nplot close'), [], 'render: prim reste canvas');
  const eRX = errs('representation R4() {\n  render: tween(1.0 -> 2.0, 300ms)\n}\nplot close');
  assert.ok(!eRX.some((d) => d.code === 'ErrFirewall'),
    `render: EXPR est de la présentation — reçu [${eRX.map((d) => d.code).join(',') || 'RIEN'}]`);
  const eHX = errs('representation R5() {\n  render: hover\n}\nplot close');
  assert.ok(!eHX.some((d) => d.code === 'ErrFirewall'),
    `render: EXPR (nom hôte canvas) est de la présentation — reçu [${eHX.map((d) => d.code).join(',') || 'RIEN'}]`);
  // [R38] …et le non-surrejet suit la garde EN PROFONDEUR : sous render, les mêmes formes
  // imbriquées restent de la présentation (la barrière est le contexte d'ANALYSE, pas la
  // profondeur)
  assert.deepEqual(errs('representation R6() {\n  render: {\n    group {\n      circle { at: (rand(), 2.0) }\n    }\n  }\n}\nplot close'), [], 'render: BLOC>GROUP>PRIM reste canvas');
  assert.deepEqual(errs('representation R7() {\n  render: scene { circle { at: (rand(), 2.0) } }\n}\nplot close'), [], 'render: EXPR>SCENE>PRIM reste canvas');
});

// ── [R38] le DUAL de la même loi : un SINK d'ANALYSE dans un hook d'analyse ──
// Le dag ne route JAMAIS les hooks de repr/tool — un `assert close > 0.0` posé dans
// `transform: { … }` était typé, compté au summary, et jamais abaissé : l'invariant qui
// devait tenir à chaque barre disparaissait SANS UN MOT (la moitié VALEUR de la leçon 24 ;
// 35/35 formes servies muettes, driver ok=true). Le belt canvasDepth d'à côté mordait sous
// render: et manquait là où la loi §3.2.5 vit. Produit : clés d'analyse × les 6 sinks.
// M-R38-ANALYSIS-SINK.
test('[R38] GARDE — tout SINK d\'analyse est refusé NET (ErrFirewall) dans toute clé de hook d\'ANALYSE — jamais avalé en silence', () => {
  const errs = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `parse: ${src}`);
    return inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
  };
  const ANALYSIS = [
    ['representation R(box)', 'transform'], ['representation R(box)', 'reduce'],
    ['representation R(box)', 'liveReduce'], ['representation R(box)', 'updateLastUnit'],
    ['representation R(box)', 'persistKey'],
    ['tool T()', 'barExtent'], ['tool T()', 'priceExtent'],
  ];
  const SINKS = ['plot close', 'mark close > open', 'fill high..low', 'color bars: close > open', 'alert close > 100 "hi"', 'assert close > 0'];
  let checked = 0;
  for (const [head, key] of ANALYSIS) {
    for (const sink of SINKS) {
      const e = errs(`${head} {\n  ${key}: {\n    ${sink}\n  }\n}\nplot close`);
      assert.ok(e.some((d) => d.code === 'ErrFirewall'),
        `« ${sink} » doit être refusé dans ${key} — reçu [${e.map((d) => d.code).join(',') || 'RIEN'}]`);
      checked++;
    }
  }
  assert.ok(checked >= 42, `le produit clés × sinks doit être couvert — ${checked} cas`);
  // NON-SURREJET : les mêmes sinks au NIVEAU DU SCRIPT restent la voie légale
  assert.deepEqual(errs('assert close > 0\nmark close > open\nplot close'), [], 'sinks script-level intacts');
  // …et le drapeau `canvas` des ErrUnbound suit le SSOT presentationAllowed() (R35 : un
  // drapeau qui duplique la condition MENT à l'éditeur) : sous une re-entrée canvas DANS un
  // hook d'analyse, la présentation n'est PAS lisible — le drapeau doit dire false ; sous
  // render, true. [R39 re-adjugé : la prim sous scene est désormais refusée NET avant toute
  // lecture (ceinture de contexte) — le vecteur qui atteint encore canvasDepth>0 en analyse
  // est la tête d'élément UI ordinaire non-liée, que canvas() synthétise.]
  // [R40 re-adjugé : la ceinture refuse désormais TOUTE re-entrée canvas AVANT de descendre
  // (conteneurs compris, F5) — le drapeau ne peut plus diverger de canvasDepth>0 sur une
  // lecture atteignable ; le vecteur devient l'unbound ORDINAIRE du hook, et la puissance
  // discriminante vit dans les formes de re-entrée de la garde.]
  const eA = errs('representation R(box) {\n  transform: {\n    w: mystere_x\n  }\n}\nplot close');
  assert.ok(eA.some((d) => d.code === 'ErrUnbound' && d.canvas === false),
    `ErrUnbound sous analyse : canvas doit être false — reçu ${JSON.stringify(eA.map((d) => [d.code, d.canvas]))}`);
  const eR = errs('representation R2() {\n  render: {\n    dot { at: (mystere_x, 2.0) }\n  }\n}\nplot close');
  assert.ok(eR.some((d) => d.code === 'ErrUnbound' && d.canvas === true),
    `ErrUnbound sous render : canvas doit rester true — reçu ${JSON.stringify(eR.map((d) => [d.code, d.canvas]))}`);
});

// ── [R39] la ceinture d'analyse porte sur le CONTEXTE SEUL ───────────────────
// Le `&& canvasDepth === 0` de [R38] disait une AUTRE loi que le SSOT presentationAllowed()
// posé trois lignes plus haut dans le MÊME commit : toute RE-ENTRÉE canvas dans le hook
// (scene {…} en expression, élément UI à tête liée) rallumait canvasDepth et la garde
// cessait de mordre — 56/63 primitives servies avec ZÉRO diagnostic, scenePlan null
// (11e « défaut dans le fix » ; la garde [R36] passait au vert parce que ses formes
// n'instancient que des NOMS canvas — le pare-feu de noms, lui, tenait). Et les
// DÉCLARATIONS entrent au belt : une def imbriquée n'était JAMAIS enregistrée (summary
// fantôme, porte D14 contournée), une repr imbriquée voyait son render: sur-rejeté.
// M-R39-CTX-DEPTH · M-R39-DECL-BELT.
test('[R39] GARDE — la ceinture d\'analyse mord à TOUTE profondeur canvas (arguments INERTES, re-entrées) et refuse les DÉCLARATIONS', () => {
  const errs = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `parse: ${src}`);
    return inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
  };
  const ANALYSIS = [
    ['representation R(box)', 'transform'], ['representation R(box)', 'reduce'],
    ['representation R(box)', 'liveReduce'], ['representation R(box)', 'updateLastUnit'],
    ['representation R(box)', 'persistKey'],
    ['tool T()', 'barExtent'], ['tool T()', 'priceExtent'],
  ];
  let checked = 0;
  for (const [head, key] of ANALYSIS) {
    // les PRIMITIVES, aux arguments INERTES (aucun nom canvas : seule la ceinture de
    // CONTEXTE peut refuser), sous les trois routes de re-entrée
    for (const src of [
      `${head} {\n  ${key}: {\n    circle { at: (1.0, 2.0) }\n  }\n}\nplot close`,
      `${head} {\n  ${key}: scene { circle { at: (1.0, 2.0) } }\n}\nplot close`,
      `boite = 3.0\n${head} {\n  ${key}: {\n    boite { circle { at: (1.0, 2.0) } }\n  }\n}\nplot close`,
    ]) {
      const e = errs(src);
      assert.ok(e.some((d) => d.code === 'ErrFirewall'),
        `${key} : la re-entrée doit être refusée (contexte, pas noms) — reçu [${e.map((d) => d.code).join(',') || 'RIEN'}]`);
      checked++;
    }
    // les DÉCLARATIONS (le miroir du bras canvas) — refusées NET, plus jamais avalées
    for (const decl of ['def zorg(x) = x + 1', 'type Zorg = num', 'record ZorgR { a: num }', 'representation ZorgP(box) { transform: 1 }', 'tool ZorgT() { barExtent: 3 }', 'import alice/lib']) {
      const e = errs(`${head} {\n  ${key}: {\n    ${decl}\n  }\n}\nplot close`);
      assert.ok(e.some((d) => d.code === 'ErrArg'),
        `${key} : « ${decl.slice(0, 24)} » doit être refusée ErrArg — reçu [${e.map((d) => d.code).join(',') || 'RIEN'}]`);
      checked++;
    }
  }
  assert.ok(checked >= 63, `le produit re-entrées + déclarations doit être couvert — ${checked} cas`);
  // …et `on`/`spawn` (présentation : déclencheur, émetteur poolé) sont refusés NOMMÉS —
  // mesuré : `on click -> { x = close }` passait MUET (summary comptait "on", jamais routé)
  const eOn = errs('representation R(box) {\n  transform: {\n    on click -> { x = close }\n  }\n}\nplot close');
  assert.ok(eOn.some((d) => d.code === 'ErrFirewall'), `on dans un hook d'analyse : ErrFirewall — reçu [${eOn.map((d) => d.code).join(',') || 'RIEN'}]`);
  const eSp = errs('representation R(box) {\n  transform: {\n    spawn ring { at: (bar.i, close), r: 6 -> 24, life: 900ms }\n  }\n}\nplot close');
  assert.ok(eSp.some((d) => d.code === 'ErrFirewall'), `spawn dans un hook d'analyse : ErrFirewall — reçu [${eSp.map((d) => d.code).join(',') || 'RIEN'}]`);
  for (const [label, body] of [['tween', 'tween self.opacity 0.2 -> 1.0 over 300ms'], ['set', 'set self.glow = 12'], ['morph', 'morph R2']]) {
    const eK = errs(`representation R(box) {\n  transform: {\n    ${body}\n  }\n}\nplot close`);
    assert.ok(eK.some((d) => d.code === 'ErrFirewall'), `${label} nu dans un hook d'analyse : ErrFirewall — reçu [${eK.map((d) => d.code).join(',') || 'RIEN'}]`);
  }
  // …et les CONTENEURS de présentation, même NUS (F5 : 28/49 formes passaient muettes,
  // comptées au summary « group »/« repeat »/« ui » — l'auto-revue R39 avait balayé les
  // statements, pas les conteneurs)
  for (const [label, body] of [
    ['group nu', 'group { opacity: 0.5 }'],
    ['repeat props-seuls', 'repeat 3 as i { opacity: 0.5 }'],
    ['for expr-seul', 'for i in vec(3) { i }'],
    ['élément UI nu', 'zbox { }'],
  ]) {
    const eC = errs(`representation R(box) {\n  transform: {\n    ${body}\n  }\n}\nplot close`);
    assert.ok(eC.some((d) => d.code === 'ErrFirewall'), `${label} dans un hook d'analyse : ErrFirewall — reçu [${eC.map((d) => d.code).join(',') || 'RIEN'}]`);
  }
  // [R40] LA CEINTURE EST TOTALE PAR CONSTRUCTION : le bras est une LISTE BLANCHE, et ce
  // témoin ÉNUMÈRE l'union Stmt (une forme nue par kind, source ast.ts:108) — un kind ajouté
  // demain hérite du refus, ou ce test rougit. Trois vagues avaient énuméré les refus à la
  // main (R38 prims+sinks, R39 déclarations+présentation, R40 conteneurs) : chacune laissait
  // une moitié muette. Seules exceptions admises : celles NOMMÉES dans
  // ANALYSIS_HOOK_PURE_KINDS (Bind = liaison de travail, ErrorStmt = déjà diagnostiqué).
  const UNION_FORMS = {
    Bind: 'x = close',
    Def: 'def zorg(x) = x + 1', TypeDecl: 'type Zorg = num',
    RecordDecl: 'record ZorgR { a: num }', Repr: 'representation ZorgP(box) { transform: 1 }',
    Tool: 'tool ZorgT() { barExtent: 3 }', Import: 'import alice/lib',
    Plot: 'plot close', Mark: 'mark close > open', Fill: 'fill high..low',
    ColorBars: 'color bars: close > open', Alert: 'alert close > open', Assert: 'assert close > 0.0',
    On: 'on click -> { x = close }', Group: 'group { opacity: 0.5 }',
    Repeat: 'repeat 3 as i { opacity: 0.5 }', For: 'for i in vec(3) { i }',
    UiElement: 'zbox { }', Prim: 'circle { at: (1.0, 2.0) }',
    Spawn: 'spawn ring { at: (bar.i, close), r: 6 -> 24, life: 900ms }',
    Tween: 'tween self.opacity 0.2 -> 1.0 over 300ms', Set: 'set self.glow = 12',
    Morph: 'morph R2',
  };
  let swept = 0;
  for (const [kind, body] of Object.entries(UNION_FORMS)) {
    const e = errs(`representation R(box) {\n  transform: {\n    ${body}\n  }\n}\nplot close`);
    const refused = e.some((d) => d.code === 'ErrFirewall' || d.code === 'ErrArg');
    if (ANALYSIS_HOOK_PURE_KINDS.has(kind)) {
      assert.ok(!refused, `${kind} est sur la LISTE BLANCHE — il doit rester légal dans un hook`);
    } else {
      assert.ok(refused, `${kind} n'est PAS sur la liste blanche : il doit être refusé NET dans un hook d'analyse — reçu [${e.map((d) => d.code).join(',') || 'RIEN'}]`);
    }
    swept++;
  }
  assert.ok(swept >= 23, `le balayage doit couvrir l'union — ${swept} kinds (VariantDecl/Effect/Focus/Replay : forme nue non parsable dans un bloc de hook, leurs FAMILLES sont couvertes ; ErrorStmt : porte un diagnostic de PARSE par construction, témoin dédié ci-dessous)`);
  assert.deepEqual([...ANALYSIS_HOOK_PURE_KINDS].sort(), ['Bind', 'ErrorStmt'],
    'la liste blanche est NOMMÉE et courte — l\'élargir est une décision, pas un accident');
  // [R41] F1 — LE JUGE N'EST PLUS CIRCULAIRE : ce témoin décidait ses attentes en important
  // la liste (1245), donc un nom MORT dans la liste ('Error' — le tag réel est 'ErrorStmt')
  // était invisible : l'exemption annoncée n'était JAMAIS délivrée (double diagnostic + refus
  // BIDON « statement de PRÉSENTATION (errorstmt) … » sur un mot réservé). Chaque membre de
  // la liste doit être un kind RÉEL : une clé du balayage (dérivé d'ast.ts), ou le tag lu
  // SUR L'ARBRE d'une sonde — jamais la liste elle-même.
  const errorTag = (() => { const src = 'test\nplot close'; const { tree } = parseFlux(src); return lowerProgram(src, tree).stmts[0].kind; })();
  assert.strictEqual(errorTag, 'ErrorStmt', 'le tag réel d\'un statement en erreur, lu sur l\'arbre (mot réservé « test » → ErrorStmt)');
  for (const k of ANALYSIS_HOOK_PURE_KINDS) {
    assert.ok(Object.hasOwn(UNION_FORMS, k) || k === errorTag,
      `« ${k} » sur la liste blanche doit être un kind RÉEL de l'union — 'Error' était un nom mort que ce témoin ne pouvait pas voir`);
  }
  // …et l'exemption est DÉLIVRÉE : un ErrorStmt dans un hook d'analyse garde son unique
  // diagnostic de parse — zéro refus de ceinture par-dessus (le dommage F1 mesuré).
  {
    const src = 'representation R(box) {\n  transform: {\n    test\n  }\n}\nplot close';
    const { tree, errors } = parseFlux(src);
    assert.strictEqual(errors.length, 1, 'précondition : le diagnostic ORIGINAL (mot réservé) est présent');
    const ds = inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
    assert.deepEqual(ds.map((d) => d.code), [],
      `ErrorStmt exempté POUR DE VRAI — avant : ErrFirewall « statement de PRÉSENTATION (errorstmt) » doublait l'erreur de parse — reçu [${ds.map((d) => d.code).join(',')}]`);
  }
  // NON-SURREJET : la même prim inerte sous render, et la même def au SCRIPT, restent légales
  assert.deepEqual(errs('representation R2() {\n  render: scene { circle { at: (1.0, 2.0) } }\n}\nplot close'), [], 'render: scene inerte reste canvas');
  assert.deepEqual(errs('def zorg(x) = x + 1\nplot zorg(close)'), [], 'def au script reste la voie légale');
  // le DOMMAGE F2 fermé en face : la def imbriquée refusée n'est plus comptée — l'appel au
  // script voit un ErrArg (le refus) + son ErrUnbound naturel, jamais un zorg fantôme
  const eGhost = errs('representation R(box) {\n  transform: {\n    def zorg(x) = x + 1\n  }\n}\nplot zorg(close)');
  assert.ok(eGhost.some((d) => d.code === 'ErrArg') && eGhost.some((d) => d.code === 'ErrUnbound'),
    `def fantôme : refus DANS le hook + unbound au script — reçu [${eGhost.map((d) => d.code).join(',')}]`);
});

// ── [R38] M5 — la fourche de tête de statement sur « { » ────────────────────
// grammar.md promet « the parser never forks on `{` » ; mesuré : `assert { close, open }`
// se parse UiElement(Ident, UiBlock) quand les accolades LISENT comme des props — et avec
// `assert = 3.0` en scope (liaison Tier-1 légale), le programme compilait VERT (zéro
// diagnostic, driver ok=true) et L'ASSERT N'EXISTAIT PLUS : un invariant qui devait tenir à
// chaque barre disparaissait par une faute de frappe. La re-scellée de GRAMMAIRE est
// consignée owner (artefact généré, gate 0-conflit §4.5) ; cette ceinture ferme la moitié
// SILENCIEUSE : une tête d'élément UI ne porte jamais un nom de sink. M-R38-SINK-HEAD.
test('[R38] — la fourche de tête sur « { » ne peut plus AVALER un sink : un mot-clé de sink en tête d\'élément UI est refusé NOMMÉ', () => {
  const errs = (src) => {
    const { tree, errors } = parseFlux(src);
    assert.deepEqual(errors, [], `parse: ${src}`);
    return inferProgram(lowerProgram(src, tree)).diagnostics.filter((d) => d.severity === 'error');
  };
  for (const kw of ['plot', 'mark', 'fill', 'alert', 'assert']) {
    const eBound = errs(`${kw} = 3.0\n${kw} { close, open }\nplot close`);
    assert.ok(eBound.some((d) => d.code === 'ErrArg'),
      `${kw} LIÉ + {props} : le sink disparaissait en silence — refus attendu, reçu [${eBound.map((d) => d.code).join(',') || 'RIEN'}]`);
    const eFree = errs(`${kw} { close, open }\nplot close`);
    assert.ok(eFree.some((d) => d.code === 'ErrArg'),
      `${kw} non lié + {props} : refus NOMMÉ (avant : un ErrUnbound qui nommait le mot-clé) — reçu [${eFree.map((d) => d.code).join(',') || 'RIEN'}]`);
  }
  // NON-SURREJET, les deux moitiés : la forme CONDITION reste un AssertStmt (jamais UiElement)…
  assert.deepEqual(errs('assert { close < open }\nplot close'), [], 'assert { expr-cond } reste un sink accepté');
  // …et la ceinture est SPÉCIFIQUE aux sinks : une tête ordinaire garde son diagnostic naturel
  const eFoo = errs('foo { close, open }\nplot close');
  assert.ok(eFoo.some((d) => d.code === 'ErrUnbound') && !eFoo.some((d) => d.code === 'ErrArg'),
    `tête non-sink : ErrUnbound naturel, jamais la ceinture — reçu [${eFoo.map((d) => d.code).join(',')}]`);
});
