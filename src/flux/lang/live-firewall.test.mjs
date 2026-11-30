// src/flux/lang/live-firewall.test.mjs — #8.1 (T7-item8) : host-symbol `live()` + taint de
// provenance « en formation » + pare-feu ErrFirewall (design scratchpad/T7-item8-design.md §3).
//
// INFER-LEVEL SEULEMENT : live() n'est PAS lowered avant #8.2 — on n'assert que les codes de
// diagnostic de l'inférence (jamais un compile/run). Matrice §3f : registration (arité/labels/
// κ-préservation/poison), PROPAGATION (chaque combinateur pointwise prouvé par la PAIRE
// « plot <composé> clean » × « sma(<composé>, n) → ErrFirewall » — le rejet aval est l'unique
// observable du taint), REJET fail-closed (applySig/tableVerb/delay/@-LHS/alert/assert +
// scan/stateful hors-applySig), ALLOW (sinks d'affichage + @-clock live = route own-HTF),
// idempotence, shadowing def, bare ident.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';

function analyze(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors in test source:\n${src}`);
  return inferProgram(lowerProgram(src, tree));
}
const errors = (res) => res.diagnostics.filter((d) => d.severity === 'error');
const codes = (res) => errors(res).map((d) => d.code);
/** positif : zéro erreur. */
function clean(src, label = src) {
  const res = analyze(src);
  assert.deepEqual(codes(res), [], `${label}\n${JSON.stringify(res.diagnostics)}`);
}
/** négatif : EXACTEMENT les codes attendus (anti-cascade : 1 faute racine = 1 message). */
function rejects(src, expected, label = src) {
  const res = analyze(src);
  assert.deepEqual(codes(res), Array.isArray(expected) ? expected : [expected], `${label}\n${JSON.stringify(res.diagnostics)}`);
}
/** le composé PORTE le taint : affichable librement, MAIS rejeté à l'entrée d'analyse. */
function taints(expr, label = expr) {
  clean(`plot ${expr}`, `[allow] plot ${label}`);
  rejects(`plot sma(${expr}, 10)`, 'ErrFirewall', `[taint] sma(${label}, 10)`);
}

// ── 1. registration (§3a) : arité, labels, κ-préservation, poison, idempotence ──

test('live #8.1 — registration : arité 1, labels D16, κ(live(e)) = κ(e), poison passe', () => {
  clean('plot live(close)');
  clean('plot live(rsi(close, 14))'); // rsi sur CONFIRMÉ, PUIS tag — légal (§3f)
  rejects('plot live()', 'ErrArg', 'zéro arg');
  rejects('plot live(close, open)', 'ErrArg', 'deux args');
  rejects('plot live(title: close)', 'ErrArg', 'étiquette → liaison positionnelle (gate D16)');
  // κ PRÉSERVÉ : live(close) reste price — l'addition inter-dimension meurt ErrDim comme close+volume
  rejects('plot live(close) + volume', 'ErrDim', 'κ price préservé à travers live');
  // κ PRÉSERVÉ : mark exige un signal — live(close) reste price
  rejects('mark live(close)', 'ErrArg', 'κ price ≠ signal');
  // poison passthrough (anti-cascade : la racine a déjà son message, live n'ajoute RIEN)
  rejects('plot live(nosuchident)', 'ErrUnbound', 'poison traverse');
  // idempotence : live(live(e)) = live(e) — pas d'erreur, et le taint TIENT
  clean('plot live(live(close))');
  rejects('plot sma(live(live(close)), 10)', 'ErrFirewall', 'idempotent ET toujours taggé');
});

test('live #8.1 — shadowing : un def utilisateur GAGNE (noms jamais réservés) ; bare = ErrUnbound', () => {
  // def live(x) = x + 1 : le def SHADOW le host-symbol — aucun taint, aucun pare-feu
  clean('def live(x) = x + 1\nplot live(close)');
  clean('def live(x) = x + 1\nplot sma(live(close), 10)', 'def-live dans sma : PAS de pare-feu (c est le def)');
  // bare ident (pas d'appel) : identifiant non lié, comme avant #8.1
  rejects('plot live', 'ErrUnbound', 'bare live');
});

// ── 2. PROPAGATION (§3b) : le taint RIDE chaque combinateur pointwise ───────
//    (chaque site prouvé par la paire plot-clean × sma-reject ; sma(live(x)+1, 10)
//    est LA sonde-clé : elle mord tout site de propagation raté)

test('live #8.1 — propagation : binaire arith/cmp/logique (choke-point)', () => {
  taints('live(rsi(close, 14)) + 5'); // LA sonde-clé §3f (composé arith)
  taints('live(close) * 2');
  taints('close - live(open)');
  clean('mark live(rsi(close, 14)) > 50', 'cmp porte live, mark ALLOW');
  rejects('plot barssince(live(close) > open)', 'ErrFirewall', 'cmp PORTE live → kernel signal rejette');
  rejects('alert live(close) > open and volume > 0 "x"', 'ErrFirewall', 'and porte live');
});

test('live #8.1 — propagation : unaire neg / not', () => {
  taints('-live(close)');
  rejects('alert not live(close > open) "x"', 'ErrFirewall', 'not porte live (extension fail-closed)');
});

test('live #8.1 — propagation : joins if/ternaire/nz/?? (les DEUX modes portent a∨b)', () => {
  taints('close > open ? live(close) : close', 'branche live');
  taints('nz(live(close), 0)', 'nz mode rhs — le remède purge le NA, PAS le live (§3b déviation assumée)');
  taints('live(close) ?? 0', '?? mode rhs');
  // condition « en formation » : la SÉLECTION rend le résultat formant (extension fail-closed)
  rejects('plot sma(live(close) > open ? close : open, 10)', 'ErrFirewall', 'cond live → résultat live');
});

test('live #8.1 — propagation : record/member/safe-nav/with/destructure/list/vec-index', () => {
  taints('{f: live(close)}.f', 'record littéral + membre');
  taints('live(series("BTC-USD"))?.close', 'safe-nav sur record formant');
  taints('({a: close} with {a: live(close)}).a', 'with (record-builder)');
  rejects('{high, low} = live(series("ETH-USD"))\nplot sma(high, 10)', 'ErrFirewall', 'destructure lie le live');
  rejects('v = [live(close), open]\nplot sma(v[0], 10)', 'ErrFirewall', 'vec littéral + lecture v[i]');
  rejects('plot sma(window(close, 10)[live(1)], 5)', 'ErrFirewall', 'indice de LECTURE vec live → élément live (§3h propagé)');
});

test('live #8.1 — propagation : def-boundary (le taint traverse les defs, DEUX sens)', () => {
  // arg → corps : def f(x) = x + 1 ; f(live(close)) PORTE live (test-clé §3f)
  clean('def f(x) = x + 1\nplot f(live(close))');
  rejects('def f(x) = x + 1\nplot sma(f(live(close)), 10)', 'ErrFirewall', 'taint IN via param');
  // corps → résultat : un def qui TAGUE
  rejects('def g(x) = live(x) + 1\nplot sma(g(close), 10)', 'ErrFirewall', 'taint OUT du corps');
});

test('live #8.1 — propagation : routes meas (unit.* / meas.value / toUnit) + match', () => {
  rejects('plot sma(meas.value(unit.m(live(rsi(close, 14)))), 10)', 'ErrFirewall', 'unit ctor + strip portent live');
  rejects('plot sma(toUnit(unit.m(live(rsi(close, 14))), km), 10)', 'ErrFirewall', 'toUnit porte live');
  rejects('plot sma(match live(close) { na -> open, v -> v }, 10)', 'ErrFirewall', 'match : scrutinee formant → résultat formant');
});

// ── 3. REJET fail-closed (§3c) : les 5 familles + les formes kernel hors-applySig ──

test('live #8.1 — pare-feu applySig : TOUT kernel nommé, TOUS les args, ZÉRO whitelist', () => {
  rejects('plot sma(live(close), 10)', 'ErrFirewall');
  rejects('plot rsi(live(close), 14)', 'ErrFirewall');
  rejects('plot window(live(close), 10)', 'ErrFirewall');
  rejects('plot sma(live(close) + 1, 10)', 'ErrFirewall', 'LA sonde-clé : un site de propagation raté la ferait passer');
  rejects('plot highest(live(high), 10)', 'ErrFirewall');
  rejects('plot math.abs(live(close))', 'ErrFirewall', 'pas de whitelist pointwise v1 — réécrire live(abs(x)) (§3h)');
  rejects('plot sma(close, live(10))', 'ErrFirewall', 'position longueur AUSSI (tous les args)');
  // le CORPS d une lambda de kernel livre du live → même faute (fail-closed)
  rejects('plot fold(close, 0, (acc, x) -> acc + live(close))', 'ErrFirewall', 'lambda-corps live');
});

test('live #8.1 — pare-feu verbes-table / delay / @-LHS / alert / assert', () => {
  rejects('plot live(close).toTable(5)', 'ErrFirewall', 'toTable (récepteur)');
  rejects('t = live(series("BTC-USD")).toTable(8)\nplot t.count', 'ErrFirewall', 'toTable récepteur record formant');
  rejects('plot live(close)[1]', 'ErrFirewall', 'delay : live(e)[n] rejeté (live(e[n]) reste légal)');
  clean('plot live(close[1])', 'tag APRÈS le délai = légal');
  rejects('plot close[live(2)]', 'ErrFirewall', 'indice de délai live — live() PRÉSERVE cv, le rejet est EXPLICITE (§3c-3 corrigé)');
  rejects('plot live(close) @ tf("1h")', 'ErrFirewall', '@-LHS : resampler une série formante = repaint');
  rejects('alert live(rsi(close, 14)) > 50 "hot"', 'ErrFirewall', 'alert');
  rejects('assert live(close) > 0', 'ErrFirewall', 'assert');
});

test('live #8.1 — pare-feu scan/stateful (formes kernel HORS applySig — extension fail-closed)', () => {
  rejects('plot scan(live(close), (prev) -> prev)', 'ErrFirewall', 'seed de scan');
  rejects('plot scan(close, (prev) -> live(close))', 'ErrFirewall', 'pas de scan');
  rejects('s = stateful({v: live(close)}, (st, bar) -> st)\nplot s.v', 'ErrFirewall', 'seed record de stateful');
  rejects('s = stateful({v: close}, (st, bar) -> {v: live(bar.close)})\nplot s.v', 'ErrFirewall', 'pas de stateful');
});

// ── 4. ALLOW (§3d/§3e) : sinks d'affichage libres + @-clock live = own-HTF sanctionné ──

test('live #8.1 — allow : les sinks d affichage acceptent live librement', () => {
  clean('plot live(rsi(close, 14))');
  clean('plot live(rsi(close, 14)) + 5');
  clean('mark live(rsi(close, 14)) > 50');
  clean('fill live(close)..live(open)');
  clean('color bars: live(close) > open');
  clean('dot { at: (bar.i, live(close)), r: 3 }', 'coordonnée canvas live = affichage');
});

test('live #8.1 — allow @-clock live (§3d) : la route own-HTF est TYPÉE, jamais rejetée, et PORTE live', () => {
  clean('plot close @ live(tf("1h"))', 'clock live via expr');
  rejects('plot sma(close @ live(tf("1h")), 10)', 'ErrFirewall', 'le résultat own-HTF PORTE live');
  // clock live BIND-é (arrive en tag ref — le design supposait expr-only, le bind est légal)
  clean('c = live(tf("1h"))\nplot close @ c');
  rejects('c = live(tf("1h"))\nplot sma(close @ c, 10)', 'ErrFirewall', 'clock ref-bind porte live');
  // un clock NON-live reste non-live (résultat consommable)
  clean('plot sma(close @ tf("1h"), 10)', 'clock confirmé : résultat NON taggé');
});

// ── 5. PURGE F1 (revue A) : containers — routes DÉDIÉES hors applySig. REJECT-ALL à
//    l'ENTRÉE (un container ne CONTIENT jamais de live ⇒ les lectures sont saines par
//    construction) + ceinture RÉCEPTEUR (live(container) direct). `live` est un FLAG PUR :
//    sans ces gates, chaque route fabriquait des Synth frais et BLANCHISSAIT le taint. ──

test('live #8.1 purge — F1 Deque : entrées, ctor Deque.of, lambda, ceinture récepteur', () => {
  rejects('plot sma(Deque.of([close]).pushBack(live(close)).peekBack(), 10)', 'ErrFirewall', 'pushBack(live) — base concrète, lecture aval poison-propre');
  rejects('plot sma(Deque.of([live(close), close]).peekBack(), 10)', 'ErrFirewall', 'Deque.of lavait le taint du vec-littéral');
  rejects('plot sma(Deque.of([close]).fold(0, (a, x) -> a + live(close)), 10)', 'ErrFirewall', 'corps de lambda container');
  rejects('plot live(Deque.of([close])).peekBack()', 'ErrFirewall', 'ceinture récepteur deque');
  // baseline NON-live : zéro régression sur la même forme
  clean('plot sma(Deque.empty(2).pushBack(close).peekBack(), 10)');
  clean('plot sma(Deque.of([close]).fold(0, (a, x) -> a + x), 10)');
});

test('live #8.1 purge — F1 Map/Set : insert/add (valeur ET clé), ceintures', () => {
  rejects('plot sma(Map.of([{key: 1, val: close}]).insert(1, live(close)).get(1), 10)', 'ErrFirewall', 'insert VALEUR live');
  rejects('m = Map.of([{key: 1, val: close}]).insert(live(1), close)\nplot m.count()', 'ErrFirewall', 'insert CLÉ live');
  rejects('plot sma(Set.of([close]).add(live(close)).toVec()[0], 10)', 'ErrFirewall', 'add(live)');
  rejects('m = live(Map.empty(2).insert(1, close))\nplot m.get(1)', 'ErrFirewall', 'ceinture récepteur map');
  rejects('plot [live(close)].toSet().count()', 'ErrFirewall', 'toSet : source vec live');
  clean('plot sma(Map.empty(2).insert(1, close).get(1), 10)', 'baseline map');
  clean('plot sma(Set.empty(2).add(close).toVec()[0], 10)', 'baseline set');
});

test('live #8.1 purge — F1 Tree : ctor donneur + ceinture', () => {
  rejects('t = Tree.node(live(close))\nplot t.cap()', 'ErrFirewall', 'Tree.node(live) — le ctor donneur rejette à l entrée');
  rejects('plot live(Tree.node(close)).root()', 'ErrFirewall', 'ceinture récepteur tree');
  clean('plot sma(Tree.node(close).flatten()[0], 10)', 'baseline tree');
});

// ── 6. PURGE F2 : namespaces mat/fin/stat/dist (dispatch dédié hors applySig) ──

test('live #8.1 purge — F2 : fin/stat/mat/dist rejettent tout arg live', () => {
  rejects('plot sma(fin.drawdown(live(close)), 10)', 'ErrFirewall', 'fin');
  rejects('plot sma(stat.mean([live(close), open]), 10)', 'ErrFirewall', 'stat (a0 vec-littéral live)');
  rejects('plot sma(mat.dotProd([live(close), open], [1, 1]), 10)', 'ErrFirewall', 'mat vecArg');
  rejects('plot sma(mat.norm([live(close), open]), 10)', 'ErrFirewall', 'mat.norm');
  rejects('plot dist.normCdf(live(close) / open)', 'ErrFirewall', 'dist');
  clean('plot sma(fin.drawdown(close), 10)', 'baseline fin');
  clean('plot sma(stat.mean([close, open]), 10)', 'baseline stat');
  clean('plot sma(mat.dotProd([close, open], [1, 1]), 10)', 'baseline mat');
  clean('plot dist.normCdf(close / open)', 'baseline dist');
});

// ── 7. PURGE audit : verbes-table (args VALEUR/λ — la borne v1 du round 1 FERMÉE),
//    positions const (cv PRÉSERVÉ par live), table droite des joins, variant ctor ──

test('live #8.1 purge — audit : verbes-table (ix/λ/cap), join droit, variant, F3 carve-out', () => {
  rejects('w = window(close, 8)\nx = w.gather([live(1), 1])\nplot x[0]', 'ErrFirewall', 'gather ix live');
  rejects('t = {c: close}.toTable(4)\nplot t.sortBy((r) -> live(close)).count', 'ErrFirewall', 'sortBy λ live');
  rejects('x = {c: close}.toTable(live(8))\nplot x.count', 'ErrFirewall', 'capacité live (cv préservé — miroir delay-index)');
  rejects('l = {t: time, px: close}.toTable(4)\nrt = {t: time, q: open}.toTable(4)\nj = l.asofJoin(live(rt), key: t, take: q)\nplot j.count', 'ErrFirewall', 'table DROITE live');
  // variant : la CHARGE est un wrapper pointwise — PROPAGE (pas rejet), le match re-taggue
  clean('variant Opt { some(price) | none }\nplot match some(live(close)) { some(x) -> x, none -> close }', 'variant live AFFICHABLE');
  rejects('variant Opt { some(price) | none }\nv = some(live(close))\nplot sma(match v { some(x) -> x, none -> close }, 10)', 'ErrFirewall', 'variant ne blanchit plus');
  // F3 (consigné, PAS un trou) : une CLÉ const-string taggée live ne rend pas la série formante
  clean('plot sma(series(live("BTC-USD")).close, 10)', 'F3 : clé de résolution compile-time — série CONFIRMÉE');
});

// ── 8. AUDIT de complétude (revue A) : les PASS-THROUGH ne strippent pas le flag (live est
//    un flag PUR — chaque forme qui rend le Synth d'une sous-expression doit le porter tel
//    quel : BlockExpr / Paren / let / bind+ident / userCall sont des retours DIRECTS d'objet). ──

test('live #8.1 audit — pass-through : BlockExpr / Paren / let / bind ne strippent JAMAIS', () => {
  rejects('x = { a = live(close); a }\nplot sma(x, 10)', 'ErrFirewall', 'BlockExpr (bind interne + résultat)');
  rejects('plot sma(if close > open then { a = live(close); a } else close, 10)', 'ErrFirewall', 'BlockExpr en branche de if');
  rejects('plot sma((live(close)), 10)', 'ErrFirewall', 'Paren mono-item');
  rejects('plot sma(let a = live(close) in a, 10)', 'ErrFirewall', 'let-in');
  rejects('q = live(close)\nplot sma(q, 10)', 'ErrFirewall', 'bind + ident (env.lookup rend l objet lié)');
  // terminal presentation : une coordonnée canvas live sous un event reste de l'AFFICHAGE
  clean('on every(2 bars) -> burst(4) dot { at: (bar.i, live(close)), life: 1s }', 'canvas sous event : allow (§3e)');
});

// ── 9. PURGE-2 (revue A finale) : liaison de charge variant (la porte-arrière du wrap-
//    résultat), anti-cascade base-⊥ (1 faute = 1 message), compte de repeat (classe capValue).
//    Consigné v1 (FIX 3, zéro code) : geom/layout REJECT-ALL inline — une coordonnée formante
//    s'écrit via le hoist `live(geom.op(x))` ; relâchable plus tard (appel owner). ──

test('live #8.1 purge-2 — variant : la LIAISON de charge porte le taint (backdoor in-arm fermée)', () => {
  rejects('variant Opt { some(price) | none }\nplot match some(live(close)) { some(y) -> sma(y, 10), none -> close }', 'ErrFirewall', 'kernel DANS le bras sur la charge liée');
  clean('variant Opt { some(price) | none }\nplot match some(close) { some(y) -> sma(y, 10), none -> close }', 'baseline non-live');
  clean('variant Opt { some(price) | none }\nplot match some(live(close)) { some(y) -> y, none -> close }', 'affichage de la charge : zéro sur-rejet');
});

test('live #8.1 purge-2 — anti-cascade base ⊥ (UN message) + compte de repeat', () => {
  rejects('plot sma(Deque.empty(2).pushBack(live(close)).peekBack(), 10)', 'ErrFirewall', 'base vide deque : ErrFirewall SEUL');
  rejects('plot sma(Map.empty(2).insert(1, live(close)).get(1), 10)', 'ErrFirewall', 'base vide map : ErrFirewall SEUL');
  rejects('plot sma(Tree.node(live(close)).flatten()[0], 10)', 'ErrFirewall', 'vecteur revue original : lecture aval poison-propre');
  rejects('repeat live(2) as i { plot ema(close, 8) }', 'ErrFirewall', 'compte de repeat live — position const qui déroule des sinks (cv préservé)');
  clean('repeat 2 as i { plot ema(close, 8 * (i + 1)) }', 'baseline repeat poly-plan');
});
