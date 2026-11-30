// src/flux/lang/live-lowering.test.mjs — #8.2 (T7-item8 §6) : lowering base-TF de `live()`
// (PASSTHROUGH pur) + flag programme `hasLive` (fil du badge #8.4) + own-HTF interim
// `e @ live(tf("1h"))` (resample CLOSED-bucket ≡ `e @ "1h"` — le bucket FORMANT = #8.3b).
// FOLD #8.3a (CONFIRMATION frontière) : le sink display lit DÉJÀ la barre formante n−1 ⇒
// `plot live(rsi(…))` ≡ `plot rsi(…)` EN VALEUR — prouvé ici par IDENTITÉ de dag (spans
// exclus : from/to sont du diagnostic, shiftés mécaniquement de la largeur du wrapper) ET
// par byte-identité des colonnes sur les 3 moteurs (interp ≡ wasm ≡ live ≡ jumeau sans
// live — I6/I7 intacts par CONSTRUCTION : aucun nœud neuf, aucun marqueur de nœud [hazard
// CSE : nodeKey exclut la métadonnée], le flag est PROGRAMME-niveau seul).
// Le pare-feu repaint (taint/ErrFirewall) est l'affaire d'INFER — voir live-firewall.test.mjs (#8.1).
// Run : node --test --experimental-strip-types src/flux/lang/live-lowering.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';
import { makeLive } from './interp-live.ts';

// ── harnais (idiome def-precedence.test) ────────────────────────────────────

function compile(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse propre attendu : ${src}`);
  const prog = lowerProgram(src, tree);
  const inf = inferProgram(prog);
  return { prog, inf, errs: inf.diagnostics.filter((d) => d.severity === 'error') };
}
/** DagResult d'une source infer-PROPRE (le chemin de prod). */
function resOf(src) {
  const { prog, inf, errs } = compile(src);
  assert.deepEqual(errs, [], `infer : ${src}`);
  return lowerToDag(prog, inf);
}
function dagResOf(src) {
  const res = resOf(src);
  assert.deepEqual(res.unsupported, [], `lowering : ${src}`);
  assert.ok(res.dag, `dag : ${src}`);
  return res;
}
/** ceinture dag-FORCÉ : source infer-DIRTY acceptée (lowerToDag reste TOTAL — jamais de throw). */
function forcedResOf(src) {
  const { prog, inf } = compile(src);
  return lowerToDag(prog, inf);
}
/** IDENTITÉ structurelle : la loi du CSE (nodeKey = op + deps + paramDeps, §7.1) — les spans
 * from/to sont du DIAGNOSTIC, jamais de la sémantique (ils shiftent mécaniquement de la
 * largeur du wrapper « live( »). Tout le RESTE est comparé : ops, deps, paramDeps, naClass,
 * kinds, sinks (opNames/offsets/present/colorIdx compris), memPlan. */
const stripSpans = (dag) => ({
  nodes: dag.nodes.map(({ from, to, ...n }) => n),
  sinks: dag.sinks.map(({ from, to, ...s }) => s),
  memPlan: dag.memPlan,
});
/** LE témoin passthrough : le script live() abaisse un dag IDENTIQUE au jumeau SANS live
 * (le wrapper s'évapore) + hasLive true/false de part et d'autre. */
function assertTwinDag(srcLive, srcPlain, what) {
  const a = dagResOf(srcLive);
  const b = dagResOf(srcPlain);
  assert.equal(a.hasLive, true, `${what} : hasLive attendu sur le script live()`);
  assert.equal(b.hasLive, false, `${what} : jumeau sans live() — hasLive false`);
  // T7-PSL : les deltas LÉGAUX du passthrough = hasLive (programme) + SinkSpec.live
  // (métadonnée display PER-SINK, classe opNames — les runtimes l'ignorent). Les NŒUDS
  // restent identiques (I6/I7 : le live ne pèse RIEN au moteur) : prouvé par le strip.
  assert.ok(b.dag.sinks.every((s) => s.live === undefined), `${what} : jumeau sans live — champ ABSENT (byte-identité des dags d'avant)`);
  assert.ok(a.dag.sinks.some((s) => s.live === true), `${what} : la variante live PORTE la métadonnée sur ≥1 sink consommateur`);
  const stripLive = (d) => ({ ...d, sinks: d.sinks.map(({ live: _psl, ...rest }) => rest) });
  assert.deepEqual(stripSpans(stripLive(a.dag)), stripSpans(stripLive(b.dag)), `${what} : dag IDENTIQUE hors métadonnée live (spans exclus)`);
  return { a, b };
}

const u64 = (a) => new BigUint64Array(a.buffer, a.byteOffset, a.length);
function assertColBytes(got, want, what) {
  const ug = u64(got), uw = u64(want);
  assert.equal(ug.length, uw.length, `${what} : longueurs`);
  for (let i = 0; i < ug.length; i++) assert.equal(ug[i], uw[i], `${what} (barre ${i}) : ${got[i]} ≠ ${want[i]}`);
}
/** les 3 moteurs sur UN dag — interp ≡ wasm ≡ live à l'octet (I7), rend le run interp. */
function run3(dag, data, what) {
  const r = runDag(dag, data);
  assert.ok(r.ok, `interp (${what}) : ${r.ok ? '' : r.error}`);
  const c = compileDagWasm(dag, { capacity: data.close.length });
  assert.ok(c.ok, `wasm compile (${what}) : ${c.ok ? '' : c.error}`);
  const w = c.mod.run(data);
  assert.ok(w.ok, `wasm run (${what})`);
  const live = makeLive(dag);
  assert.ok(!('error' in live), `live (${what})`);
  for (let i = 0; i < data.close.length; i++) {
    live.advance({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i] });
  }
  const lc = live.sinkColumns();
  for (let s = 0; s < r.sinks.length; s++) {
    for (let col = 0; col < r.sinks[s].columns.length; col++) {
      assertColBytes(w.sinks[s].columns[col], r.sinks[s].columns[col], `${what} sink ${s} col ${col} (wasm≡batch)`);
      assertColBytes(lc[s].columns[col], r.sinks[s].columns[col], `${what} sink ${s} col ${col} (live≡batch)`);
    }
  }
  return r;
}
function mkData(n) {
  const d = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    d.time[i] = 1700000000 + i * 1200; // 20 min, départ NON aligné heure (idiome clock.test)
    d.close[i] = 100 + Math.sin(i * 0.7) * 4;
    d.open[i] = 99 + (i % 3); d.high[i] = 105 + (i % 2); d.low[i] = 95; d.volume[i] = 10 + (i % 5);
  }
  return d;
}
const DATA = mkData(64);

// ── 1. PASSTHROUGH base-TF (le CŒUR #8.2) : le wrapper s'évapore, dag IDENTIQUE ──

test('live #8.2 — passthrough : plot live(rsi) ≡ plot rsi (dag identique, hasLive seul delta)', () => {
  const { a, b } = assertTwinDag('plot live(rsi(close, 14))', 'plot rsi(close, 14)', 'rsi direct');
  // le stamp #7 voit À TRAVERS live (présentation OP_META intacte : refLines 30/70 du rsi) —
  // sans la transparence, opNames vaudrait ['live'] et le pane perdrait sa présentation
  assert.deepEqual(a.dag.sinks[0].opNames, ['rsi'], 'stamp opNames À TRAVERS live');
  assert.deepEqual(b.dag.sinks[0].opNames, ['rsi'], 'jumeau : même stamp');
});

test('live #8.2 — passthrough : composé, record éclaté, mark, fill, color bars', () => {
  assertTwinDag('plot live(rsi(close, 14)) + 5', 'plot rsi(close, 14) + 5', 'composé arith');
  assertTwinDag('plot live(bollinger(close, 5))', 'plot bollinger(close, 5)', 'record éclaté (3 colonnes)');
  assertTwinDag('mark live(rsi(close, 14)) > 50', 'mark rsi(close, 14) > 50', 'mark');
  assertTwinDag('fill live(close)..live(open)', 'fill close..open', 'fill (2 wrappers)');
  assertTwinDag('color bars: live(close) > open', 'color bars: close > open', 'color bars');
  // idempotence au lowering : live(live(e)) s'évapore DEUX fois
  assertTwinDag('plot live(live(rsi(close, 14)))', 'plot rsi(close, 14)', 'double wrapper');
  // r2-B1 : SinkSpec.offsets (présentation xShift −26/+26) voient À TRAVERS live — offTableOf
  // suit le même dégroupage que le stamp ; sans lui le chikou perdrait son décalage authoré
  assertTwinDag('plot live(ichimoku(9, 26, 52).chikou)', 'plot ichimoku(9, 26, 52).chikou', 'offsets chikou');
});

test('T7-PSL — attribution PER-SINK : direct, via LET, LE PIÈGE CSE, canal couleur, mark/fill/colorBars, @ live — l\'infer (pré-CSE) est LA source', () => {
  // LE PIÈGE CSE (le théorème de placement du design) : live(close) est un PASSTHROUGH pur
  // ⇒ il rend LE MÊME nœud que close (hash-consing) — un marquage POST-HOC du dag teinterait
  // le 2e sink (faux positif structurel). L'attribution INFER (Synth.live par nœud AST,
  // PRÉ-CSE) reste exacte.
  const s1 = dagResOf('plot live(close)\nplot close');
  assert.equal(s1.dag.sinks[0].live, true, 'sink 0 : live direct');
  assert.equal(s1.dag.sinks[1].live, undefined, 'sink 1 : close NU — jamais teinté malgré le nœud PARTAGÉ');
  assert.equal(s1.dag.sinks[0].deps[0], s1.dag.sinks[1].deps[0], 'la preuve du partage : MÊME id de nœud (le hash-consing est intact — I6)');
  // via LET : la teinte ride le bind (Synth.live à travers l'env, #8.1)
  const s2 = dagResOf('x = live(rsi(close, 14))\nplot x\nplot sma(close, 5)');
  assert.equal(s2.dag.sinks[0].live, true, 'via LET : teinté');
  assert.equal(s2.dag.sinks[1].live, undefined, 'sink sans live : champ ABSENT');
  assert.equal(s2.hasLive, true, 'invariant s.live ⇒ hasLive');
  // canal COULEUR live ⇒ le SINK est live (la couleur peinte ride la frontière formante)
  const s3 = dagResOf('plot sma(close, 5) { color: live(close) > open ? up : down }');
  assert.equal(s3.dag.sinks[0].live, true, 'canal couleur live teinte le sink');
  // les 3 autres kinds de sinks display
  const s4 = dagResOf('mark live(close) > open\nfill close..open\ncolor bars: live(close) > open');
  assert.equal(s4.dag.sinks[0].live, true, 'mark live');
  assert.equal(s4.dag.sinks[1].live, undefined, 'fill non-live : absent');
  assert.equal(s4.dag.sinks[2].live, true, 'colorBars live');
  // S10.1 (§10) : le canal couleur teinte AUSSI un mark et un fill (il en sort, il ne sort pas
  // du contrat live). Sans ce fil, une couleur FORMANTE serait rejouée comme replayable — un
  // badge faux, la classe d'erreur la plus coûteuse : silencieuse et crédible.
  const s5 = dagResOf('mark close > open { color: live(close) > open ? up : down }\nfill close..open { color: live(close) > open ? up : down }');
  assert.equal(s5.dag.sinks[0].live, true, 'canal couleur live teinte le MARK (la cond, elle, est propre)');
  assert.equal(s5.dag.sinks[1].live, true, 'canal couleur live teinte le FILL (les deux bornes sont propres)');
  const s5b = dagResOf('mark close > open { color: up }\nfill close..open { color: down }');
  assert.equal(s5b.dag.sinks[0].live, undefined, 'canal couleur NON-live : mark propre (pas de sur-teinte)');
  assert.equal(s5b.dag.sinks[1].live, undefined, 'canal couleur NON-live : fill propre');
  // own-HTF : `@ live(tf)` rend le RECEIVER formant — le sink l'est
  const s6 = dagResOf('plot close @ live(tf("1h"))\nplot close');
  assert.equal(s6.dag.sinks[0].live, true, '@ live(tf) own-HTF : sink formant');
  assert.equal(s6.dag.sinks[1].live, undefined, 'le voisin nu reste propre');
});

test('live #8.2 — multi-sink : 2 sinks live ≡ jumeaux, 3 moteurs par sink (r2-B3)', () => {
  const { a } = assertTwinDag(
    'plot live(rsi(close, 14))\nplot live(sma(close, 10))',
    'plot rsi(close, 14)\nplot sma(close, 10)',
    'multi-sink',
  );
  run3(a.dag, DATA, 'multi-sink live'); // run3 boucle TOUS les sinks — wasm≡batch≡live sur chacun
});

test('live #8.2 — passthrough : def-body, bind-source, live-autour-d-un-@ (durcissement r1-B1)', () => {
  // live DANS un corps de def (l'inlining def abaisse le corps → la branche host fire dedans)
  assertTwinDag('def f(x) = live(x) + 1\nplot f(close)', 'def f(x) = x + 1\nplot f(close)', 'def-body');
  // live à la SOURCE d'un bind (x porte le passthrough ; le sink lit x)
  assertTwinDag('x = live(rsi(close, 14))\nplot x', 'x = rsi(close, 14)\nplot x', 'bind-source');
  // live autour d'un RÉSULTAT resamplé (LHS non-live légal ; le tag enveloppe APRÈS le @ —
  // stampOf descend live → Clock → receiver, présentation intacte)
  assertTwinDag('plot live(close @ "1h")', 'plot close @ "1h"', 'live-autour-@');
});

test('live #8.2 — passthrough bind-forme : nœuds byte-identiques SPANS COMPRIS', () => {
  // la 1re ligne est IDENTIQUE dans les deux sources ⇒ tous les nœuds (issus du bind) portent
  // les MÊMES spans — l'identité tient sans exclusion (le sink seul diffère en `to`)
  const a = dagResOf('x = rsi(close, 14)\nplot live(x)');
  const b = dagResOf('x = rsi(close, 14)\nplot x');
  assert.equal(a.hasLive, true);
  assert.equal(b.hasLive, false);
  assert.deepEqual(a.dag.nodes, b.dag.nodes, 'nodes identiques, from/to COMPRIS');
  assert.deepEqual(a.dag.memPlan, b.dag.memPlan, 'memPlan identique');
});

// ── 2. I6/I7 (fold #8.3a — CONFIRMATION) : la série est byte-identique au jumeau sans
//    live, sur les 3 moteurs (aucun tag oracle : le nœud live N'EXISTE PAS au dag) ──

test('live #8.2 — valeur : interp ≡ wasm ≡ live ≡ jumeau sans live (byte-identité, I6/I7)', () => {
  const L = dagResOf('plot live(rsi(close, 14))');
  const P = dagResOf('plot rsi(close, 14)');
  const rL = run3(L.dag, DATA, 'live(rsi)'); // I7 : les 3 moteurs d'accord sur le script live()
  const rP = run3(P.dag, DATA, 'rsi');
  // I6 : la série CONFIRMÉE est byte-identique — `plot live(rsi)` EST `plot rsi` en valeur
  assertColBytes(rL.sinks[0].columns[0], rP.sinks[0].columns[0], 'live(rsi) ≡ rsi (I6)');
});

// ── 3. own-HTF (#8.3b — SUPERSÈDE l'interim #8.2 « ≡ @ "1h" », contrat interim documenté) :
//    `e @ live(tf("1h"))` = bucket FORMANT (clkaggfm, CSE-distinct par l'op), gate/bstart
//    PARTAGÉS avec le closed, hasLive ; les VALEURS formantes = live-forming.test.mjs ──

test('live #8.3b — own-HTF : close @ live(tf("1h")) = FORMANT (clkaggfm), DISTINCT du closed, hasLive', () => {
  const a = dagResOf('plot close @ live(tf("1h"))');
  const b = dagResOf('plot close @ "1h"');
  assert.equal(a.hasLive, true, 'own-HTF : hasLive');
  assert.equal(b.hasLive, false, 'closed : pas de flag');
  assert.ok(a.dag.nodes.some((n) => n.o.op === 'clkaggfm'), 'forming : clkaggfm émis');
  assert.ok(!a.dag.nodes.some((n) => n.o.op === 'clkagg'), 'forming : aucun clkagg closed résiduel');
  assert.ok(b.dag.nodes.some((n) => n.o.op === 'clkagg') && !b.dag.nodes.some((n) => n.o.op === 'clkaggfm'), 'closed : clkagg seul');
  assert.notDeepEqual(stripSpans(a.dag), stripSpans(b.dag), 'dags DISTINCTS (le forming n’est plus l’interim closed)');
  // la forme PARENTHÉSÉE (expr-forme — miroir de l'allow infer §3d) lowe au MÊME dag forming
  const p = dagResOf('plot close @ (live(tf("1h")))');
  assert.equal(p.hasLive, true, 'paren-forme : hasLive');
  assert.deepEqual(stripSpans(p.dag), stripSpans(a.dag), 'paren-forme ≡ ref-forme (forming)');
});

test('live #8.2 — own-HTF : INERTIE non-live + bornes v1 de la route live (tranche inchangée)', () => {
  // le jumeau NON-live `@ tf("1h")` reste HORS TRANCHE (unsup byte-au-même qu'avant #8.2 —
  // pin B10 def-precedence : la position @ token est def-invisible ; live n'y change RIEN)
  const t = resOf('plot close @ tf("1h")');
  assert.equal(t.dag, null, '@ tf(…) non-live : hors tranche (inchangé)');
  assert.ok(t.unsupported.some((u) => u.what.includes('clock non-token')), 'unsup non-token INCHANGÉ');
  assert.equal(t.hasLive, false, 'aucun live : flag false');
  // DANS live() : seule la forme tf(<littéral>) est servie — renko/pnf/range restent la
  // tranche d'avant (le wrapper n'élargit JAMAIS la tranche clock)
  const r = resOf('plot close @ live(renko(2))');
  assert.equal(r.dag, null, 'live(renko) : hors tranche v1');
  assert.ok(r.unsupported.some((u) => u.what.includes('clock non-token')), 'unsup non-token (borne consignée)');
  // clock live BIND-é (infer l'ALLOW #8.1) : hors tranche dag v1 — même classe que le bind
  // non-live `c = tf("1h") ; e @ c` (le bind clock-valeur n'a jamais été dans la tranche)
  const c = resOf('c = live(tf("1h"))\nplot close @ c');
  assert.equal(c.dag, null, 'clock ref-bind : hors tranche v1 (consigné)');
  assert.ok(c.unsupported.some((u) => u.what.includes('clock non-token')), 'unsup non-token (classe pré-existante)');
  // live IMBRIQUÉ sur le clock (r1-B2, consigné) : infer-CLEAN (idempotence) mais dag-unsup —
  // liveClockToken ne récurse pas ; asymétrie FAIL-SAFE (même classe hors-tranche que le bind),
  // ZÉRO valeur réelle à la forme double-tag ⇒ borne v1, jamais un faux dag
  const nn = resOf('plot close @ live(live(tf("1h")))');
  assert.equal(nn.dag, null, 'live(live(tf)) clock : hors tranche v1 (consigné r1-B2)');
  assert.ok(nn.unsupported.some((u) => u.what.includes('clock non-token')), 'unsup non-token (fail-safe)');
  assert.equal(nn.hasLive, false, 'route refusée : pas de flag');
});

// ── 4. SHADOW + inertie : un def utilisateur gagne, un script sans live() ne bouge pas ──

test('live #8.2 — shadow : def live(x) = x + 1 abaisse le DEF (pas de hasLive), valeurs prouvées', () => {
  const res = dagResOf('def live(x) = x + 1\nplot live(close)');
  assert.equal(res.hasLive, false, 'def-live : JAMAIS le host-symbol — pas de flag');
  const r = run3(res.dag, DATA, 'def-live');
  for (let i = 0; i < DATA.close.length; i++) {
    assert.equal(r.sinks[0].columns[0][i], DATA.close[i] + 1, `def-live barre ${i} : close+1 (le def calcule)`);
  }
  // r1-B3 : le stamp d'un appel def-live reste OPAQUE (userCalls) — liveWrap ne descend JAMAIS
  // dans un def utilisateur (sinon le pane afficherait la présentation du rsi INTERNE : OP_META
  // 30/70 d'un calcul que le def a pu transformer) ; opNames ABSENT = aucun stamp, comme tout def
  const res2 = dagResOf('def live(x) = x + 1\nplot live(rsi(close, 14))');
  assert.equal(res2.hasLive, false, 'def-live(kernel) : pas de flag');
  assert.equal(res2.dag.sinks[0].opNames, undefined, 'stamp def-live OPAQUE (jamais la transparence host)');
});

test('live #8.2 — inertie : un script NON-live est INCHANGÉ (hasLive false, dag servi)', () => {
  const res = dagResOf('plot sma(close, 10)');
  assert.equal(res.hasLive, false, 'non-live : false (champ TOUJOURS présent, jamais un marqueur de nœud)');
  run3(res.dag, DATA, 'non-live sma');
});

// ── 5. scène (T2.b) : live() dans une prop canvas lowe (le passthrough sert AUSSI les
//    hooks draw) — l'allow #8.1 « coordonnée canvas live = affichage » devient exécutable ──

test('live #8.2 — scène : dot { at: (bar.i, live(close)) } lowe + hasLive + plan servi', () => {
  const res = resOf('dot { at: (bar.i, live(close)), r: 3 }');
  assert.deepEqual(res.unsupported, [], 'scène live : lowering couvert');
  assert.ok(res.dag, 'dag servi');
  assert.equal(res.hasLive, true, 'hasLive porté (badge #8.4 : le programme contient du live)');
  assert.ok(res.scenePlan !== null, 'scenePlan servi (guard ④ intact)');
  // r2-B2 : le JUMEAU scène — dag ET scenePlan identiques au non-live (le passthrough sert
  // les hooks draw au même octet ; comparaison scenePlan DIRECTE, prouvée stable au probe r2)
  const plain = resOf('dot { at: (bar.i, close), r: 3 }');
  assert.equal(plain.hasLive, false, 'jumeau scène : pas de flag');
  assert.deepEqual(stripSpans(res.dag), stripSpans(plain.dag), 'scène : dag identique');
  assert.equal(JSON.stringify(res.scenePlan), JSON.stringify(plain.scenePlan), 'scène : scenePlan identique');
});

// ── 6. ceintures dag-FORCÉ (source infer-DIRTY — lowerToDag reste TOTAL, miroir des 2
//    étages : ce qu'infer rejette, le dag l'unsup PROPREMENT, jamais un throw/faux dag) ──

test('live #8.2 — ceintures : arité, formes Member (UFCS/qualifié), def tf sous live', () => {
  const z = forcedResOf('plot live()');
  assert.equal(z.dag, null);
  assert.ok(z.unsupported.some((u) => u.what.includes('live(e) attend UN argument')), 'arité 0 : unsup miroir infer');
  const two = forcedResOf('plot live(close, open)');
  assert.equal(two.dag, null);
  assert.ok(two.unsupported.some((u) => u.what.includes('live(e) attend UN argument')), 'arité 2 : unsup miroir infer');
  // Member NON routé (miroir infer : live n'est ni UFCS ni qualifié) — hors tranche, jamais le passthrough
  const ufcs = forcedResOf('plot close.live()');
  assert.equal(ufcs.dag, null, 'close.live() : jamais le host-symbol');
  assert.equal(ufcs.hasLive, false);
  const qual = forcedResOf('plot math.live(close)');
  assert.equal(qual.dag, null, 'math.live() : jamais le host-symbol');
  assert.equal(qual.hasLive, false);
  // def tf : le tf INTERNE de live(tf(…)) est une position VALEUR — le def le shadow (infer
  // rejette « @ attend un clock » ; le dag miroir refuse le token, unsup non-token)
  const dt = forcedResOf('def tf(a) = close\nplot close @ live(tf("1h"))');
  assert.equal(dt.dag, null);
  assert.ok(dt.unsupported.some((u) => u.what.includes('clock non-token')), 'def tf : la route token refuse (ceinture miroir)');
  assert.equal(dt.hasLive, false, 'route refusée : pas de flag');
});
