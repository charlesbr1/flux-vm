// grammar-fuzz.test.mjs — P2.9 : fuzzing différentiel de grammaire, 3 moteurs (§catalogue).
//
// GÉNÉRATEUR SEEDÉ de sources valides TYPE-CORRECTES PAR CONSTRUCTION : le corpus
// hostile couvre les VALEURS ; rien d'autre ne couvre l'espace des FORMES — le risque
// réel du programme T1 (Q3/Q4+) est la cascade de règles sur des compositions qu'aucun
// humain n'écrit (les masques `x + 0·vec`, not(not(cmp)), select(b,1,0)·y, chaînes
// div-par-2^k… sont exactement la classe qu'un générateur trouve et qu'une règle naïve
// casse). Chaque échantillon passe compileDagWasm : la gate I7 EMBARQUÉE est le
// différentiel interp≡wasm≡live sur corpus hostile — un échantillon qui compile SANS
// optDiag a été PROUVÉ équivalent sur les 3 moteurs, ARTEFACT OPTIMISÉ COMPRIS (optDiag
// posé = l'optimiseur a divergé et le fallback O0 a servi : ROUGE ici, revue A r2).
// Une fraction knobée passe AUSSI compileDagWasmPack (runtime + sweep des bornes).
//
// TYPE-CORRECTION PAR CONSTRUCTION — l'algèbre dimensionnelle de flux a été SONDÉE SUR
// PIÈCES (matrices cmp/add 23×23 + algèbre de résultat, scripts de sonde en scratchpad
// de session ; échantillon : pt−pt=vec, pt+vec=pt, pt+pt=quantity, pt×lit=quantity,
// pt×num=pt, pt/pt=ratio, −pt=pt, %=règle du ±). Le générateur porte le treillis :
//   pt  — points-prix : close/open/high/low/hl2/hlc3, ma/hilo/sum(pt), champs de bandes
//         (bollinger/donchian/keltner), superTrend.st, typical/median, pt±vec, pt±lit
//         (un lit ADDITIF s'adapte : close+7 reste price — revue A F2), pt×num-série,
//         pt[k], ternaire(pt,pt|lit), abs/floor/ceil/sqrt/min/max(pt) ;
//   vec — vecteurs/deltas prix : stdev/change/stderr(pt), momentum/dpo (LEVEL ∀ entrée),
//         atr/tr, champs macd, pt−pt, pt%lit (→level — revue A F2), vec±vec, ma(vec),
//         abs(vec), vec[k] ;
//   num — sans dimension : littéraux, osc (rsi/cmo/roc/trix/cci/percentrank), choppiness,
//         williamsR, aroon.up/down, stochastic.k/d, math.log/exp/pow, num±num, ma(num) ;
//   qty/ratio — dimension opaque ou ratio (pt+pt=quantity, pt×÷lit, pt/pt=ratio,
//         négations) : PLOT-ONLY ici (le ratio est cmp-num-compatible mais volontairement
//         non composé — formes T1 div-par-2^k, neg, abs∘neg) ;
//   vol — sum/cum(volume) : plot direct (÷ lit toléré → qty).
// Règles : + − cmp cross bras-ternaire = MÊME classe (pt+vec→pt et pt−pt→vec en prime) ;
// × ÷ trans-dimensionnels (résultat qty sauf pt×num→pt) ; % = règle du ± (résultat qty
// pour pt%lit). Les kernels à période : knobbables SAUF hma/dpo/roc (fenêtres dérivées ⇒
// delay à indice const — sondé sur la whitelist entière) ; `avg` infère mais ne lower
// pas (hors tranche wasm) — exclu.
//
// DÉTERMINISME (politique zéro-flaky) : seed de base FIXE ; FUZZ_SEED=<n> pour explorer
// d'autres régions (jamais en CI). Sur échec : seed + source imprimés = repro exacte.
// Volume : N=40 rapide (toujours) ; N=2000 derrière RUN_SLOW (tests/slow-guard.mjs).

import test from 'node:test';
import assert from 'node:assert/strict';
import { slowTest } from '../../../tests/slow-guard.mjs';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { compileDagWasm, compileDagWasmPack } from './wasm.ts';

// ── RNG seedé (mulberry32, patron du repo) ───────────────────────────────────
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const rint = (rnd, lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length)];

// ── vocabulaire ──────────────────────────────────────────────────────────────
const SRC_PT = ['close', 'open', 'high', 'low', 'hl2', 'hlc3'];
// littéraux : pool BIAISÉ vers les formes T1-sensibles (pow2 pour div→mul, 0 pour les
// masques ×0, fractions pour les folds Q3, négatifs pour les signes)
const LITS = ['0', '1', '2', '3', '4', '8', '16', '0.5', '1.01', '2.5', '100', '-1', '-2.5', '0.000001', '7'];
const MA = ['sma', 'ema', 'wma', 'smma', 'hma', 'kama', 'mcginleyDynamic', 'dema', 'tema', 'lsma'];
const VEC_K = ['stdev', 'change', 'stderr']; // delta(α-src) — vec sur entrée pt
const VEC_LEVEL = ['momentum', 'dpo']; // fixed(LEVEL) ∀ entrée — vec
const OSC = ['rsi', 'cmo', 'roc', 'trix', 'cci', 'percentrank']; // (src, per) → num
const CMPS = ['>', '<', '>=', '<=', '==', '!='];
const KNOB_FORBIDDEN = new Set(['hma', 'dpo', 'roc']); // fenêtres dérivées : période CONST exigée (sondé)

function mkCtx(rnd, wantKnob) { return { rnd, nodes: 0, knobs: 0, wantKnob, names: 0, tern: 0 }; }
// ── item 4 panier post-P (échantillon #1538, seed 1291, S5-A obs 1) : budget de PILE du parser lezer ──
// CAUSE RACINE (mesurée round 1, affinée round 2 sur questions owner) : le parser lezer (LR + GLR
// borné) a un BUDGET DE PILE d'analyse — ~100-125 nœuds dans UNE SEULE chaîne d'imbrication — et
// rejette au DERNIER `)` (nœud d'erreur à EOF, col 427 pour #1538) quand la chaîne le dépasse. Le
// moteur n'est NI le « conditionnel » NI la FORME de l'expression mais la PROFONDEUR de
// PARENTHÉSAGE imbriqué ; chaque forme épuise le budget à un COÛT/niveau différent :
//   • parenthèses nues `(((…)))`          ~125 niveaux  (~1 nœud/niveau)
//   • `(x+0)` imbriqué                    ~42  niveaux  (~3 nœuds/niveau)
//   • ternaire `a?b:c` imbriqué           ~21  niveaux  (~6 nœuds/niveau)
//   • `if a then b else c` EMBALLÉ `(…)`  ~14  niveaux  (~9 nœuds/niveau : 3 mots-clés + parens)
//   • `if … then … else …` SANS parens    ≥200 niveaux  (aucun `)` empilé ⇒ hors budget de pile)
// Le COMPTE de nœuds au point de rupture est ~constant ; le seuil de PROFONDEUR chute quand le
// coût/niveau monte — d'où les illusions round-1 « seul l'équilibré » et « if à 14 » (l'« if à 14 »
// ne vaut que pour la forme EMBALLÉE ; nue elle va >200). Le fuzzer EMBALLE chaque ternaire entre
// `(` `)` (genExpr) ⇒ ternaires imbriqués = parenthèses imbriquées : c'est CETTE chaîne qui atteint
// le budget sur #1538.
// CONSTRUCTION LÉGALE (grammar : `expr` aux deux bras, flux.grammar:198) : LIMITE D'IMPLÉMENTATION
// du parser (pile finie), PAS du langage — et sans conséquence d'USAGE (aucun humain n'imbrique
// 20+ conditionnels dans UNE expression ; l'idiome `let`/`match` factorise, chaque ligne restant
// courte et peu parenthésée). Seul un flux MACHINE-GÉNÉRÉ (ce fuzzer) l'atteint. Décision (owner GO
// côté GÉNÉRATEUR, parser INTOUCHÉ ⇒ oracle/goldens/re-green-seeds évités) : borner l'imbrication
// des ternaires — le SEUL conditionnel émis par le générateur, et (emballé) le contributeur de pile
// le plus DENSE par niveau ; combiné au plafond ctx.nodes ≤ 35 les expressions générées restent
// sous le budget. Repli = bras NON-ternaire du même tag ⇒ couverture T1 (select) intacte (ternaires
// simples + doubles toujours émis, ⅕ knobbés ; META presence-test vert ; 10 seeds neufs sans échec
// parse, revue A round 1).
const TERN_MAX_NEST = 2; // ternaires imbriqués ≤ 2 : garde la chaîne de parenthèses loin du budget de pile ~100-125 nœuds (avec ctx.nodes ≤ 35)
const ternOK = (ctx) => ctx.tern < TERN_MAX_NEST;
function period(ctx, kernel) {
  const def = rint(ctx.rnd, 2, 60);
  if (ctx.wantKnob && ctx.knobs < 2 && !KNOB_FORBIDDEN.has(kernel) && ctx.rnd() < 0.45) {
    ctx.knobs++;
    const hi = Math.min(120, Math.max(def + 10, def * 3));
    return `input(${def}, 2..${hi})`;
  }
  return String(def);
}

// série num GARANTIE non-littérale (l'algèbre pt×num→pt ne vaut que pour une vraie
// série — pt×lit = quantity) : env num, osc, ou repli rsi
function numSeries(ctx, depth, env) {
  const r = ctx.rnd;
  const vars = env.filter((v) => v.tag === 'num');
  if (vars.length && r() < 0.4) return pick(r, vars).name;
  if (depth > 0 && r() < 0.5) { const k = pick(r, OSC); return `${k}(${genExpr(ctx, depth - 1, 'pt', env)}, ${period(ctx, k)})`; }
  return `rsi(close, ${period(ctx)})`;
}
// expression num ANCRÉE par une vraie série en tête (le join lit⊔num = num absorbe les
// littéraux internes — un composite purement-lit dériverait en kind lit/quantity et
// casserait cmp/ma : classe trouvée par le fuzzer sur (0.000001+0·16) < tema(3, 53))
function numAnchored(ctx, depth, env) {
  const r = ctx.rnd;
  if (depth <= 0 || r() < 0.5) return numSeries(ctx, depth, env);
  return `(${numSeries(ctx, depth - 1, env)} ${pick(r, ['+', '-', '*', '/'])} ${genExpr(ctx, depth - 1, 'num', env)})`;
}

// terminal du tag demandé (depth 0 ou budget épuisé)
function terminal(ctx, tag, env) {
  const r = ctx.rnd;
  const vars = env.filter((v) => v.tag === tag);
  if (vars.length && r() < 0.35) return pick(r, vars).name;
  if (tag === 'pt') return pick(r, SRC_PT);
  if (tag === 'vec') return `change(${pick(r, SRC_PT)}, ${rint(r, 1, 9)})`;
  if (tag === 'num') return r() < 0.5 ? pick(r, LITS) : `rsi(close, ${period(ctx)})`;
  return pick(r, LITS); // qty dégénéré
}

// expression série du TAG demandé ∈ {'pt','vec','num'} — depth borne la récursion ;
// le budget (compteur de PRODUCTIONS partagé programme-entier, seuil 35 testé à l'entrée
// ⇒ compteur final ≤ ~45 ; le DAG émis peut compter ~2-3× plus de nœuds, borné par la
// même coupe) force le fallback terminal sur les arbres larges
function genExpr(ctx, depth, tag, env) {
  ctx.nodes++;
  const r = ctx.rnd;
  if (depth <= 0 || ctx.nodes > 35) return terminal(ctx, tag, env);
  const w = r();
  if (w < 0.15) { // ma/hilo/sum — α-préservant sur les 3 tags (sondé : ma(vec), ma(num)) ;
    // l'inner num est ANCRÉ (ma d'un composite purement-lit dériverait en kind lit)
    const k = pick(r, [...MA, 'highest', 'lowest', 'sum']);
    const inner = tag === 'num' ? numAnchored(ctx, depth - 1, env) : genExpr(ctx, depth - 1, tag, env);
    return `${k}(${inner}, ${period(ctx, k)})`;
  }
  if (w < 0.27) { // binaires ± du treillis AFFINE (sondé) : pt±vec→pt et pt±LIT→pt (le lit
    // additif s'adapte — revue A F2 : close+7 composable partout) ; pt±pt N'EST PAS pt
    // (+→quantity, −→vec) ; vec±vec→vec, pt−pt→vec, pt%lit→vec ; num±num→num
    if (tag === 'pt') {
      const rhs = r() < 0.35 ? pick(r, LITS) : genExpr(ctx, depth - 1, 'vec', env);
      return `(${genExpr(ctx, depth - 1, 'pt', env)} ${pick(r, ['+', '-'])} ${rhs})`;
    }
    if (tag === 'vec' && r() < 0.25) return `(${genExpr(ctx, depth - 1, 'pt', env)} - ${genExpr(ctx, depth - 1, 'pt', env)})`;
    if (tag === 'vec' && r() < 0.2) return `(${genExpr(ctx, depth - 1, 'pt', env)} % ${pick(r, ['7', '2', '16', '3'])})`;
    const op = pick(r, ['+', '-']);
    return `(${genExpr(ctx, depth - 1, tag, env)} ${op} ${genExpr(ctx, depth - 1, tag, env)})`;
  }
  if (w < 0.35) { // pt×num-SÉRIE→pt (sondé — pt×LIT = quantity, un lit nu est son propre
    // kind : trouvé par le fuzzer) ; num×÷num→num ; vec : pas de × fermée → ternaire
    if (tag === 'pt') return `(${genExpr(ctx, depth - 1, 'pt', env)} * ${numSeries(ctx, depth - 1, env)})`;
    if (tag === 'num') return `(${genExpr(ctx, depth - 1, 'num', env)} ${pick(r, ['*', '/'])} ${genExpr(ctx, depth - 1, 'num', env)})`;
    if (!ternOK(ctx)) return `(${genExpr(ctx, depth - 1, 'pt', env)} - ${genExpr(ctx, depth - 1, 'pt', env)})`; // repli vec NON-ternaire au plafond (budget parser, item 4)
    ctx.tern++;
    const tv = `(${genSignal(ctx, depth - 1, env)} ? ${genExpr(ctx, depth - 1, 'vec', env)} : ${genExpr(ctx, depth - 1, 'vec', env)})`;
    ctx.tern--;
    return tv;
  }
  if (w < 0.44) { // ternaire : bras du même tag, OU bras lit (sondé pt:lit — l'arm lit s'adapte)
    if (!ternOK(ctx)) return genExpr(ctx, depth - 1, tag, env); // repli NON-ternaire au plafond (budget parser, item 4)
    ctx.tern++;
    const arm2 = r() < 0.2 ? pick(r, LITS) : genExpr(ctx, depth - 1, tag, env);
    const tg = `(${genSignal(ctx, depth - 1, env)} ? ${genExpr(ctx, depth - 1, tag, env)} : ${arm2})`;
    ctx.tern--;
    return tg;
  }
  if (w < 0.52) { // index temporel x[k] — classe-préservant (sondé pt et vec)
    const base = genExpr(ctx, depth - 1, tag, env);
    return `(${base})[${rint(r, 1, 5)}]`;
  }
  if (w < 0.62) { // math.* : abs/min/max/floor/ceil/sqrt classe-préservants ; log/exp/pow → num
    if (tag === 'num' && r() < 0.5) {
      const f = pick(r, ['log', 'exp', 'pow']);
      if (f === 'pow') return `math.pow(${genExpr(ctx, depth - 1, 'num', env)}, ${pick(r, ['2', '0.5', '3'])})`;
      return `math.${f}(${genExpr(ctx, depth - 1, r() < 0.5 ? 'num' : 'pt', env)})`;
    }
    if (r() < 0.3) return `math.${pick(r, ['min', 'max'])}(${genExpr(ctx, depth - 1, tag, env)}, ${genExpr(ctx, depth - 1, tag, env)})`;
    return `math.${pick(r, ['abs', 'floor', 'ceil', 'sqrt'])}(${genExpr(ctx, depth - 1, tag, env)})`; // sqrt : revue A F1 (voie f64.sqrt)
  }
  if (w < 0.70) { // masque T1 : x + 0·y (pt+0·vec sondé ; même classe sinon) — la variante
    // (b?1:0)·x vit en genPlotExpr : un ternaire de LITS reste kind lit ⇒ pt×(b?1:0) = quantity
    if (tag === 'pt') return `(${genExpr(ctx, depth - 1, 'pt', env)} + 0 * ${genExpr(ctx, depth - 1, 'vec', env)})`;
    if (tag === 'num') return `(${numAnchored(ctx, depth - 1, env)} + 0 * ${genExpr(ctx, depth - 1, 'num', env)})`;
    return `(${genExpr(ctx, depth - 1, tag, env)} + 0 * ${genExpr(ctx, depth - 1, tag, env)})`;
  }
  if (w < 0.78) { // second slot d'index temporel (la négation N'EST PAS composable : −pt
    // reste cmp-compatible pt mais (−pt)−vec = quantity — trouvé par le fuzzer ; les
    // formes neg vivent en genPlotExpr, plot-only)
    return `(${genExpr(ctx, depth - 1, tag, env)})[${rint(r, 1, 4)}]`;
  }
  // conversions/producteurs par tag
  if (tag === 'num') {
    const w2 = r();
    if (w2 < 0.45) { const k = pick(r, OSC); return `${k}(${genExpr(ctx, depth - 1, 'pt', env)}, ${period(ctx, k)})`; }
    if (w2 < 0.62) return pick(r, [`choppiness(${period(ctx)})`, `williamsR(${period(ctx)})`]);
    if (w2 < 0.80) return `aroon(${period(ctx)}).${pick(r, ['up', 'down'])}`;
    return `stochastic(${period(ctx)}, ${rint(r, 2, 9)}).${pick(r, ['k', 'd'])}`;
  }
  if (tag === 'vec') {
    const w2 = r();
    if (w2 < 0.4) { const k = pick(r, VEC_K); return `${k}(${genExpr(ctx, depth - 1, 'pt', env)}, ${period(ctx, k)})`; }
    if (w2 < 0.6) { const k = pick(r, VEC_LEVEL); return `${k}(${genExpr(ctx, depth - 1, 'pt', env)}, ${period(ctx, k)})`; }
    if (w2 < 0.8) return pick(r, [`atr(${period(ctx)})`, 'tr()']);
    return `macd(${genExpr(ctx, depth - 1, 'pt', env)}).${pick(r, ['macd', 'signal', 'hist'])}`;
  }
  // tag 'pt' : champs de bandes / sourceless points
  const w3 = r();
  if (w3 < 0.3) return `bollinger(${genExpr(ctx, depth - 1, 'pt', env)}, ${period(ctx)}, ${pick(r, ['1.5', '2', '2.5'])}).${pick(r, ['upper', 'middle', 'lower'])}`;
  if (w3 < 0.45) return `donchian(${period(ctx)}).${pick(r, ['upper', 'middle', 'lower'])}`;
  if (w3 < 0.6) return pick(r, ['typical()', 'median()']);
  if (w3 < 0.78) return `keltner(${genExpr(ctx, depth - 1, 'pt', env)}, ${period(ctx)}, 2, ${period(ctx)}).middle`;
  return `superTrend(${period(ctx)}, ${pick(r, ['2', '2.5', '3'])}).st`;
}

// signal : cmp/cross MÊME classe (pt-pt, vec-vec, num-num — sondé) | not/and/or
function genSignal(ctx, depth, env) {
  ctx.nodes++;
  const r = ctx.rnd;
  if (depth <= 0 || ctx.nodes > 35) return `(close ${pick(r, CMPS)} open)`;
  const w = r();
  if (w < 0.42) { // cmp même classe — les opérandes num sont ANCRÉS (jamais purement lit)
    const tag = pick(r, ['pt', 'pt', 'vec', 'num']);
    const side = () => (tag === 'num' ? numAnchored(ctx, depth - 1, env) : genExpr(ctx, depth - 1, tag, env));
    return `(${side()} ${pick(r, CMPS)} ${side()})`;
  }
  if (w < 0.55) { // cmp contre littéral (adaptation du lit — rsi>70, close>100)
    const tag = pick(r, ['pt', 'num']);
    const lhs = tag === 'num' ? numAnchored(ctx, depth - 1, env) : genExpr(ctx, depth - 1, 'pt', env);
    return `(${lhs} ${pick(r, CMPS)} ${pick(r, LITS)})`;
  }
  if (w < 0.68) {
    const tag = pick(r, ['pt', 'vec', 'num']);
    const side = () => (tag === 'num' ? numAnchored(ctx, depth - 1, env) : genExpr(ctx, depth - 1, tag, env));
    return `(${side()} ${pick(r, ['cross_up', 'cross_down'])} ${side()})`;
  }
  if (w < 0.82) return `(not ${genSignal(ctx, depth - 1, env)})`;
  return `(${genSignal(ctx, depth - 1, env)} ${pick(r, ['and', 'or'])} ${genSignal(ctx, depth - 1, env)})`;
}

// plot-only (qty toléré) : les formes T1 div/mul-par-lit interdites de cmp/± vivent ici
function genPlotExpr(ctx, depth, env) {
  const r = ctx.rnd;
  const w = r();
  if (w < 0.30) return genExpr(ctx, depth, 'pt', env);
  if (w < 0.48) return genExpr(ctx, depth, 'num', env);
  if (w < 0.58) return genExpr(ctx, depth, 'vec', env);
  if (w < 0.70) { // qty : pt ×÷% lit (div-par-2^k !), pt±lit, pt/pt, négations, abs∘neg
    const inner = genExpr(ctx, depth - 1, pick(r, ['pt', 'pt', 'vec']), env);
    const w2 = r();
    if (w2 < 0.35) return `(${inner} / ${pick(r, ['2', '4', '8', '3', '10'])})`;
    if (w2 < 0.55) return `(${inner} ${pick(r, ['*', '+', '-'])} ${pick(r, LITS)})`;
    if (w2 < 0.68) return `(${inner} % ${pick(r, ['7', '2', '16'])})`;
    if (w2 < 0.82) return r() < 0.5 ? `(-${inner})` : `math.abs((-${inner}))`; // formes neg/abs∘neg (T1 Q4)
    return `(${genExpr(ctx, depth - 1, 'pt', env)} / ${genExpr(ctx, depth - 1, 'pt', env)})`;
  }
  if (w < 0.80) { // DÉCLENCHEURS des règles T1 actives (revue A r3 : chaque règle doit
    // pouvoir MORDRE dès la fast-lane — neg-neg exige -(-x), structurellement absent
    // avant ce slot ; mul-one/div-one étaient à 8 et 1 hits/2000, invisibles du per-PR).
    // sma-to-sum est déjà dense (~400/2000 via la famille MA). 40 % = forme COMPOSÉE
    // qui déclenche 3 règles ET les deux côtés de mul-one à chaque occurrence ;
    // 30 % = DET-CONST FOLDABLE (revue Q3-A F2 : les math.* du générateur ne recevaient
    // que des séries — la règle det-const-fold n'était JAMAIS exercée par le fuzzer) ;
    // 30 % = une des 4 formes simples (diversité).
    const inner = genExpr(ctx, depth - 1, pick(r, ['pt', 'num', 'vec']), env);
    const w2 = r();
    if (w2 < 0.4) return `(-(-((1 * (${inner} * 1)) / 1)))`;
    if (w2 < 0.7) {
      const w3 = r();
      if (w3 < 0.3) return `math.log(${rint(r, 2, 99)})`;
      if (w3 < 0.5) return `math.exp(math.log(${rint(r, 2, 20)}))`; // cascade 2 plis
      if (w3 < 0.75) return `math.pow(${pick(r, ['2', '3', '0.5', '-2'])}, ${rint(r, 2, 10)})`;
      return `math.atan2(${pick(r, ['-0', '1', '-1'])}, ${pick(r, ['-1', '1'])})`;
    }
    return pick(r, [`(-(-${inner}))`, `(${inner} * 1)`, `(1 * ${inner})`, `(${inner} / 1)`]);
  }
  if (w < 0.88) return `${r() < 0.5 ? `sum(volume, ${period(ctx)})` : 'cum(volume)'}${r() < 0.4 ? ' / 1000' : ''}`;
  if (w < 0.95) return `((${genSignal(ctx, 2, env)} ? 1 : 0) * ${genExpr(ctx, depth - 1, pick(r, ['pt', 'num']), env)})`; // masque MULTIPLIÉ select(b,1,0)·x (revue A F3 — cible Q4)
  return `${genSignal(ctx, 2, env)} ? 1 : 0`;
}

// programme : 0-3 lets (chaînables, tags pt|vec|num) + 0-1 destructure + 1-4 plots
function genProgram(seed, wantKnob) {
  const rnd = mulberry(seed);
  const ctx = mkCtx(rnd, wantKnob);
  const env = [];
  const lines = [];
  const nLets = rint(rnd, 0, 3);
  for (let i = 0; i < nLets; i++) {
    const tag = pick(rnd, ['pt', 'pt', 'num', 'vec']);
    const name = `a${ctx.names++}`;
    // les lets num sont ANCRÉS sur une vraie série num (num±num reste num) : un let
    // lit-nu (`a0 = 4`) ou ternaire-de-lits garderait le kind lit et re-fuiterait en
    // quantity via pt×env — même classe que pt×lit (trouvé par le fuzzer)
    const ex = tag === 'num'
      ? (rnd() < 0.5 ? numSeries(ctx, 2, env) : `(${numSeries(ctx, 1, env)} + ${genExpr(ctx, rint(rnd, 1, 2), 'num', env)})`)
      : genExpr(ctx, rint(rnd, 1, 3), tag, env);
    lines.push(`${name} = ${ex}`);
    env.push({ name, tag });
  }
  if (rnd() < 0.3) { // au plus UN destructure (les noms liés SONT les champs — collision interdite)
    if (rnd() < 0.5) { lines.push(`{macd, signal, hist} = macd(${genExpr(ctx, 1, 'pt', env)})`); env.push({ name: 'macd', tag: 'vec' }, { name: 'signal', tag: 'vec' }, { name: 'hist', tag: 'vec' }); }
    else { lines.push(`{up, down} = aroon(${period(ctx)})`); env.push({ name: 'up', tag: 'num' }, { name: 'down', tag: 'num' }); }
  }
  const nPlots = rint(rnd, 1, 4);
  for (let i = 0; i < nPlots; i++) lines.push(`plot ${genPlotExpr(ctx, rint(rnd, 1, 4), env)}`);
  return lines.join('\n');
}

// ── l'assertion différentielle : un échantillon DOIT compiler ET passer la gate ─
// (générateur invalide ⇒ échec « generator » ; compile/gate rouge ⇒ échec différentiel —
// dans les deux cas la repro EXACTE est le couple seed+source imprimé)
function checkSample(seed, wantKnob, idx) {
  const src = genProgram(seed, wantKnob);
  // repro : la SOURCE ci-dessous est la repro exacte ; pour re-générer par la voie env,
  // c'est la RÉGION (BASE) qu'il faut poser — FUZZ_SEED alimente BASE et seedOf se
  // ré-applique (revue B : FUZZ_SEED=<seed dérivé> ne retombe jamais sur l'échantillon)
  const repro = () => `\n--- échantillon #${idx} (seed dérivé ${seed}${wantKnob ? ', knob' : ''}) — région FUZZ_SEED=${BASE >>> 0} ---\n${src}\n---`;
  // ParseError = {from,to,line,col} — AUCUN champ .message (`?.message` rendait « parse :
  // undefined ») : imprimer les champs structurés + l'extrait de source autour de l'offset.
  const fmtParse = (e) => e === undefined ? '(aucune erreur listée)'
    : `rejeté @[${e.from}..${e.to}] ligne ${e.line} col ${e.col} — …${JSON.stringify(src.slice(Math.max(0, e.from - 24), e.from))}⟨ICI⟩${JSON.stringify(src.slice(e.from, e.from + 24))}…`;
  const { tree, errors } = parseFlux(src);
  assert.equal(errors.length, 0, `générateur invalide (parse) : ${fmtParse(errors[0])}${repro()}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 0, `générateur invalide (infer) : ${errs[0]?.message}${repro()}`);
  const res = lowerToDag(prog, inf);
  const lowErr = res.dag ? '' : (res.unsupported.map((u) => u.what).join(' ; ') || res.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join(' ; '));
  assert.ok(res.dag, `générateur invalide (lower) : ${lowErr}${repro()}`);
  const c = compileDagWasm(res.dag, { capacity: 256 });
  assert.ok(c.ok, `DIFFÉRENTIEL ROUGE (compileDagWasm/gate I7) : ${c.ok ? '' : c.error}${repro()}`);
  // optDiag ⇒ l'artefact OPTIMISÉ a divergé et compileDagWasm est RETOMBÉ sur O0 en
  // silence ({ok:true}) — pour le fuzzer c'est un ROUGE : sa raison d'être est de
  // prouver les règles T1 sur l'espace des formes (revue A r2 : un mutant d'optimiseur
  // laissait le fuzzer vert par ce fallback pendant que 6/40 échantillons retombaient)
  assert.equal(c.optDiag, undefined, `DIFFÉRENTIEL ROUGE (optimiseur écarté — divergence T1 masquée par le fallback O0) : ${c.optDiag}${repro()}`);
  if (wantKnob && src.includes('input(')) {
    const p = compileDagWasmPack(res.dag, { capacity: 256 });
    assert.ok(p.ok, `DIFFÉRENTIEL ROUGE (pack runtime+sweep) : ${p.ok ? '' : p.error}${repro()}`);
    assert.equal(p.optDiag, undefined, `DIFFÉRENTIEL ROUGE (pack : optimiseur écarté) : ${p.optDiag}${repro()}`);
  }
}

// seed de base : FIXE (déterministe) ; FUZZ_SEED env = exploration manuelle d'une autre
// région (imprimée pour la repro) — jamais posée en CI. Garde : une valeur non-numérique
// JETTE (avant : Number('abc')>>>0 = région 0 silencieuse)
const BASE = (() => {
  const raw = process.env.FUZZ_SEED;
  if (raw === undefined || raw === '') return 0xf122d09a;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`FUZZ_SEED invalide (nombre exigé) : ${raw}`);
  return n >>> 0;
})();
const seedOf = (i) => (BASE ^ Math.imul(i + 1, 0x9e3779b9)) >>> 0;

test('fuzz grammaire P2.9 — 40 échantillons seedés : compile + gate I7 verte (⅕ en pack)', () => {
  for (let i = 0; i < 40; i++) checkSample(seedOf(i), i % 5 === 0, i);
});

test('fuzz grammaire P2.9 — MÉTA : les déclencheurs T1 sont PRÉSENTS dans la fast-lane (région défaut)', () => {
  // suspicion récurrente des revues (« marge fine ») : la présence des déclencheurs en
  // fast-lane n'était garantie par AUCUNE assertion — un futur tweak du générateur qui
  // les raréfiait laisserait la lane verte SANS protection. Ce méta-test échoue ALORS.
  // Région défaut seulement (une région FUZZ_SEED explore, elle ne garantit pas).
  if (process.env.FUZZ_SEED) return;
  const all = Array.from({ length: 40 }, (_, i) => genProgram(seedOf(i), i % 5 === 0)).join('\n');
  assert.match(all, /\(-\(-/, 'déclencheur neg-neg absent de la fast-lane');
  assert.match(all, /\* 1\)/, 'déclencheur mul-one (x·1) absent');
  assert.match(all, /\(1 \* /, 'déclencheur mul-one (1·x) absent');
  assert.match(all, / \/ 1\)/, 'déclencheur div-one absent');
  assert.match(all, /\bsma\(/, 'déclencheur sma-to-sum absent');
  assert.match(all, /math\.(log|exp|pow|atan2)\(-?[\d.]/, 'déclencheur det-const-fold absent (arg const)');
});

slowTest('fuzz grammaire P2.9 — volume 2000 (RUN_SLOW)', () => {
  for (let i = 0; i < 2000; i++) checkSample(seedOf(i), i % 5 === 0, i);
});

// ── S1 (syntax-refinements B+C) : le blanc ne change RIEN, à l'échelle du fuzzer ──
// Le générateur couvre l'espace des FORMES ; on le réutilise pour la loi L1 des candidats
// B/C : injecter des séparateurs `_` dans les entiers ET des commentaires `/* … */` en tête
// de ligne + après chaque `(` doit laisser l'AST STRICTEMENT identique (spans mis à part).
// Les 40 échantillons portent des compositions qu'aucun test à la main n'écrit — c'est là
// que les lectures de source BRUT (kids/gapScan/overlay) se font prendre.
// `12` → `1_2` hors identifiant/décimale ; un commentaire après chaque `(` et en tête de ligne.
// Le commentaire posé DEVANT chaque opérateur binaire est le piège : ses propres `/*` et `*/`
// SONT des opérateurs pour qui lirait le gap sans masquer (`a /* c */ / b` se lirait `a * b`).
const injectTrivia = (src) => src
  .replace(/(?<![\w.])(\d)(\d+)(?![\w.])/g, '$1_$2')
  .replace(/ (==|!=|<=|>=|[-+*/%<>]) /g, ' /* c */ $1 ')
  .replaceAll('(', '(/* c */ ')
  .split('\n').map((l) => `/* l */ ${l}`).join('\n');
// La variante qui exerce la moitié ARRIÈRE du scanner de newline : couper la ligne APRÈS
// chaque opérateur binaire (la ligne reste PENDING par son dernier jeton) et poser un
// commentaire traînant juste avant la coupe. Un scanner aveugle au bloc lirait cette ligne
// « blanche » (il tombe sur le `*/`), perdrait la continuation et couperait l'énoncé.
const injectBreaks = (src) => src.replace(/ (==|!=|<=|>=|[-+*/%<>]) /g, ' $1 /* t */\n  ');
const shapeOf = (src) => {
  const { tree, errors } = parseFlux(src);
  assert.equal(errors.length, 0, `parse : ${JSON.stringify(src)}`);
  return JSON.stringify(lowerProgram(src, tree), (k, v) => (k === 'from' || k === 'to' ? undefined : v));
};

test('fuzz S1 — séparateurs + commentaires injectés : AST byte-identique (candidats B/C)', () => {
  for (let i = 0; i < 40; i++) {
    const src = genProgram(seedOf(i), i % 5 === 0);
    // fail-CLOSED : l'injection n'est pas consciente des chaînes ; le générateur n'en émet
    // aucune aujourd'hui. Le jour où il en émet, ce test ROUGIT (au lieu de fuzzer du faux).
    assert.ok(!/["']/.test(src), `échantillon #${i} porte une chaîne — rendre injectTrivia conscient des chaînes`);
    const dirty = injectTrivia(src);
    assert.notEqual(dirty, src, `injection vide sur #${i}`);
    assert.equal(shapeOf(dirty), shapeOf(src), `#${i} : le blanc a changé l'AST\n--- propre ---\n${src}\n--- injecté ---\n${dirty}`);
    const broken = injectBreaks(src);
    if (broken !== src) {
      assert.equal(shapeOf(broken), shapeOf(src), `#${i} : la coupe après opérateur + commentaire traînant a changé l'AST\n--- propre ---\n${src}\n--- coupé ---\n${broken}`);
    }
  }
});
