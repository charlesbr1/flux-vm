// HARNAIS DE NON-RÉGRESSION (ruling owner 2026-07-28) — corpus fixe, verdict+valeur,
// différentiel contre la baseline de la tête poussée précédente. Usage :
//   node harnais.mjs baseline <arbre>   → écrit baseline.json
//   node harnais.mjs diff <arbre>       → compare, liste les diffs, exit = #diffs
import { writeFileSync, readFileSync } from 'node:fs';
const [, , mode, tree] = process.argv;
const T = tree ?? new URL('../../', import.meta.url).pathname;
const [pa, as_, inf, dg, ip] = await Promise.all([
  import(T + '/src/flux/lang/parse.ts'), import(T + '/src/flux/lang/ast.ts'),
  import(T + '/src/flux/lang/infer.ts'), import(T + '/src/flux/lang/dag.ts'), import(T + '/src/flux/lang/interp.ts'),
]);
const BYTE_WITNESS = new Set([
  'w = window(close, 2)\nplot vec.sortBy(w, order.by(fn.id))[0]',
  'def sc9(f9, k9) = (x) -> f9(x) * k9\nplot vec.map([2], sc9(k9: 10, _ + 1))[0] + close * 0',
]);
const dagHash = (dag) => { const t = JSON.stringify(dag).replace(/"from":\d+,"to":\d+/g, 'S'); let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0; return h.toString(36); };
const verdict = (src) => {
  try {
    const { tree: t, errors } = pa.parseFlux(src);
    if (errors.length) return 'PARSE';
    const prog = as_.lowerProgram(src, t);
    const i = inf.inferProgram(prog);
    const ie = i.diagnostics.filter((d) => d.severity === 'error');
    if (ie.length) return 'IE:' + ie.map((d) => d.code).sort().join(',') + '§' + (ie[0].message ?? '').slice(0, 48); // b26-F-2 : 2 causes ≠ ne s'écrasent plus en un même verdict
    const res = dg.lowerToDag(prog, i);
    if (!res.dag) return 'UNSUP';
    const col = (v) => Float64Array.from(v);
    const cols = { time: col([0, 0]), open: col([0, 0]), high: col([0, 0]), low: col([0, 0]), close: col([2, 8]), volume: col([3, 7]) };
    const r = ip.runDag(res.dag, cols).sinks[0].columns[0];
    return 'VAL:' + r[0] + ',' + r[1] + (BYTE_WITNESS.has(src) ? '#' + dagHash(res.dag) : ''); // b26-F-2 : témoins D-B2/A14 aux octets
  } catch (e) { return 'THROW:' + String(e).slice(0, 40); }
};
// ── le corpus : l'espace des 12 dernières vagues (échelle, carve, D14, prélude) ──
const C = [];
const add = (s) => C.push(s);
// échelle du callee × natures
for (const pre of ['', 'q7 = 3\n', 'q7 = (a) -> a + 1\n', 'q7 = close\n', 'q7 = zz9 + 1\n'])
  for (const post of ['', 'def q7(x9, y9) = x9 * 2\n'])
    for (const call of ['y = q7(close, 2)\nplot y', 'plot close.q7(2)', 'y = q7(2, 3)\nplot y + close * 0'])
      add(pre + post + call);
for (const b of ['rsi', 'sma', 'count', 'window', 'map', 'nz'])
  for (const pre of ['', b + ' = 3\n'])
    add(pre + 'def ' + b + '(a9, b9) = a9 * 2\ny = ' + b + '(close, 2)\nplot y');
// ctor × liaisons × defs
for (const li of ['', 'A9 = 3\n', 'A9 = (z) -> z * 5\n'])
  for (const df of ['', 'def A9(f9) = 7\n'])
    add('variant V9 { A9(a: num) | B9 }\n' + li + df + 'g9 = A9(1)\nplot (match g9 { A9(l) -> l, B9 -> 99 })');
add('variant W9 { m9(a: num) | z9 }\ndef m9(v9, k9) = v9 * k9\nplot close.m9(2)');
// carve/confinement × formes
const DEFS = {
  'def sc9(f9, k9) = (x) -> f9(x) * k9': ['sc9(_ + 1, 10)', 'sc9((z) -> z + 1, 10)', 'sc9(f9: _ + 1, k9: 10)', 'sc9(k9: 10, f9: _ + 1)', 'sc9(k9: 10, _ + 1)', 'sc9(_ + 1, _ * 2)'],
  'def not9(p) = (x) -> not (p(x))': ['not9(_ > 1)', 'not9((z) -> z > 1)'],
  'def id9(x) = x': ['id9(_) + 1'],
  'def comp9(f, g) = (x) -> f(g(x))': ['comp9(_ + 1, _ * 2)'],
  'def s9(k) = (x) -> (let k = fn.id in k(x))': ['s9(_ * 2)'],
  'def m0(f, k = 2) = (x) -> f(x) * k': ['m0(_ + 1)'],
};
for (const [d, calls] of Object.entries(DEFS))
  for (const c of calls) {
    add(d + '\nv9 = [3, 1, 2]\nplot vec.map(v9, ' + c + ')[0] + close * 0');
    add(d + '\nv9 = [3, 1, 2]\nplot vec.where(v9, ' + c + ')[1] + close * 0');
    add(d + '\ndef ap9(f) = f(3)\nplot ap9(' + c + ') + close * 0');
    add(d + '\nzz7 = 3\nv9 = [3, 1, 2]\nplot vec.map(v9, ' + c + ')[0] + close * 0'); // b26-F-2 hygiène : le replace inerte corrigé (liaison NEUTRE zz7)
  }
// liaisons sur le def du carve — c15-F-7b : le cas SANS liaison ('') sort (la boucle DEFS
// ligne ~60 génère déjà ce programme à l'octet — c'était LE doublon de génération)
for (const li of ['sc9 = 3\n', 'sc9 = (a) -> a\n'])
  add('def sc9(f9, k9) = (x) -> f9(x) * k9\n' + li + 'v9 = [3, 1, 2]\nplot vec.map(v9, sc9(_ + 1, 10))[0] + close * 0');
// c15-F-4 : LES RÉVÉLATEURS de b28-F-4 au corpus (le harnais était aveugle à nocnt1/noctor
// — les jumeaux VERBATIM des cellules fns qui flippent sous CES ablations)
add('def count(f9) = (x) -> f9(x) * 3\nplot vec.map([2], count(_ + 1))[0] + close * 0'); // nocnt1 ⇒ le fantôme « _ » revient
add('variant V9 { c9(a: num) | z9 }\ndef c9(f9) = (x) -> f9(x) * 3\ndef ap9(g9) = g9(2)\nplot ap9(c9(_ + 1)) + close * 0'); // noctor ⇒ ErrDim → ErrUnbound,ErrArg
// v15 partie 2 : le corpus absorbe les cellules de la vague (F-5 scalaire, F-6a méthode≠référence, F-6b démotion TRIPLE)
add('plot vec.sortBy([3, 1, 2], (x9) -> {a: x9, b: x9})[0] + close * 0'); // F-5 : refus NOMMÉ à l'infer (hier UNSUP)
add('plot vec.sortBy([3, 1, 2], order.by((x9) -> {a: x9}))[0] + close * 0'); // F-5 funnel
add('A8 = (z9) -> z9 * 5\ndef A8(x9) = x9 * 2\nplot close.A8(2)'); // F-6a : l'arité DU DEF parle à l'infer (hier muet)
add('rsi = (z9) -> z9 * 5\nplot close.rsi(14) + close'); // F-6a : sorte fantôme morte (l'infer type le BUILTIN — osc+price refuse)
add('variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(x9) = x9 * 2\ny = A8(1)\nplot y + close * 0'); // F-6b : le def exécute (hier « + sur un record/variant »)
add('variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(x9) = x9 * 2\nplot vec.map([2], A8(_ + 1))[0] + close * 0'); // F-6b 3e lecteur (def-inline du corps-λ)
// b30-F-1 ≡ c16-F-1 : `_` ≡ λ sous le TRIPLE — LA PAIRE (le harnais était aveugle à la
// classe : fixcarve = 0 diff sur 199 ; ces 2 cellules la lui font voir)
add('variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(f9, k9) = (x) -> f9(x) * k9\nplot vec.map([2], A8(_ + 1, 10))[0] + close * 0');
add('variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(f9, k9) = (x) -> f9(x) * k9\nplot vec.map([2], A8((z9) -> z9 + 1, 10))[0] + close * 0');
// c18-LOW : le harnais absorbe les vagues v17/v18 (noall = 0 diff hier — chaque classe SA cellule)
add('plot vec.where(close, (x9) -> x9 > 0)[0]'); // v18 R2 : gate récepteur route QUALIFIÉE
add('plot close.where(zz8 + 1)'); // v18 R1 : les DEUX causes (récepteur + arg) parlent
add('plot [[1, 2], [3, 4]].slice(0, 2)[0][0] + close * 0'); // v18 R2 : ceinture d'ÉLÉMENTS
add('plot vec.sortBy([3, 1, 2], order.by((x9) -> toDecimal(x9, 2)))[0] + close * 0'); // v17 Q3 : décimal DÉRIVÉ au funnel (elExact)
add('d9 = Deque.of([3, 1, 2])\nplot d9.where((x9) -> "s").fold(0, agg.sum) + close * 0'); // v17 Q2 : bras string container
// v21 U1 (b35-F-1 ≡ c21-F-1 HIGH) : la faute PROPRE d'une clé parle sur récepteur ⊥
add('def kl9(x9) = live(close)\nz9 = vec.sortBy(na, order.by(kl9))\nplot close');
// v23 W1 (b37-F-1 ≡ c23-F-1) : la MESURE PENDANTE d'une clé traverse le skip
add('plot vec.sortBy([{a9: 1}], order.by((x9) -> unit.tempC(20) + unit.tempC(30)))[0].a9 + close * 0');
// v22/v23 : une-décl-par-nom aux 3 familles
add('variant V8 { A8 }\nvariant V8 { B8 }\nplot 1 + close * 0');
add('type T9 = num\ntype T9 = signal\nplot 1 + close * 0');
// v25 (b39-F-4/F-5, c25-F-5) : les cellules DISCRIMINANTES de la vague (chacune vérifiée
// contre SON ablation par b-39 p19-recos, 5/5) — le harnais 216 était AVEUGLE sur v24
add('s9 = series("BTC-USD")\nzz9 = 3\nplot vec.sortBy(zz9, order.by((x9) -> s9.high + s9.low))[0] + close * 0'); // branche PRIX du skip (pend2 ré-émet)
add('record R9 { a9: num }\nrecord R9 { b9: signal }\nrecord W9 { s: Set(R9, 4) }\nplot 1 + close * 0'); // continue RECORD : la 1re décl GOUVERNE l'usage
add('record N9 { a9: num }\ntype N9 = num\nplot 1 + close * 0'); // clé par NOM inter-familles
add('zz9 = 3\nplot vec.sortBy(zz9, order.by((x9) -> zzINCONNU9))[0] + close * 0'); // dette remT2 CONSIGNÉE (gate seul) — la cellule DATE la dette
add('record R9 { a9: num }\nrecord R9 { b9: NOPE9 }\nplot 1 + close * 0'); // b39-F-5 : les fautes PROPRES de la décl refusée parlent
// v26 (b40/c26) : le miroir COMPLET gate↔skip + le canal poison-élément + remCYC/maxLen
add('plot vec.sortBy({f9: (x9) -> x9}, order.by((x9) -> zzINCONNU9))[0] + close * 0'); // b40-F-1 : récepteur POISON à kind parlant — la clé parle
add('zz9 = 3\nplot vec.sortBy(zz9, order.by((x9) -> (let q9 = 1 + "s" in 1)))[0] + close * 0'); // canal : faute const INDÉPENDANTE de l'élément
add('zz9 = 3\nplot vec.topK(zz9, order.by((x9) -> zzINCONNU9))[0] + close * 0'); // la route topK 2-args (l'arité que le corpus 8a ratait)
add('zz9 = 3\nplot vec.sortBy(zz9, order.by((x9) -> x9.zzCHAMP9))[0] + close * 0'); // élément-dépendant : gate SEUL (anti-cascade statuée)
add('type R9 = num\nrecord R9 { b9: R9 }\nplot 1 + close * 0'); // b40-F-4 : plus de cycle FABRIQUÉ (message = refus de redécl seul)
add('r9 = {f9: order.asc}\nplot vec.sortBy(r9, order.by((x9) -> "s"))[0] + close * 0'); // b40-F-1 discriminant POST-canal : récepteur poison ⇒ funnel NORMAL ⇒ CmpOrd parle (le skip la tairait)
// v27 (b41-F-2 ≡ c27-F-2) : la condition COMPLÈTE aux 4 lecteurs — parité des orthographes
add('plot vec.sortBy({f9: fn.id}, (x9) -> "s")[0] + close * 0'); // lambda NUE sur poison : la clé string parle (v26 : personne)
add('plot vec.where({f9: fn.id}, (x9) -> "s")[0] + close * 0'); // le prédicat where, même contrat
add('record R9 { a9: num }\ntype R9 = NOPE9\nplot 1 + close * 0'); // c27-F-3 : alias mort MUET (paresse par design, ≡ precamp — pin daté)
// v28 (b42-F-2, remW2) : la parité des ORTHOGRAPHES — l'angle mort du corpus (il n'écrivait que la qualifiée)
add('r9 = {f9: fn.id}\nplot r9.sortBy((x9) -> "s")[0] + close * 0'); // UFCS sur poison : la clé string parle
add('r9 = {f9: fn.id}\nplot sortBy(r9, (x9) -> "s")[0] + close * 0'); // forme NUE : idem
add('r9 = {f9: fn.id}\nplot r9.where((x9) -> "s")[0] + close * 0'); // résidu where-UFCS CONSIGNÉ (≡ PRE — pin daté)
add('record Set { a9: num }\nzz = Set.of([1.0])\nplot 1 + close * 0'); // c28 : ns cédé — le langage refuse (« Set » est une fonction)
// P1-d : les records de config (D-D1/D-D2) — VALEURS et refus nommés
add('cfg = {tol: 2, cmp: order.asc}\nw = window(close, 2)\nplot vec.sortBy(w, cfg.cmp)[0] + cfg.tol'); // projection data+fn, VAL:4,4
add('def srt(c9) = vec.sortBy(window(close, 2), c9.cmp)[0]\ncfg = {cmp: order.asc}\nplot srt(cfg)'); // clés composées à travers le def
add('cfg = if close > open then {cmp: order.asc} else {cmp: order.desc}\nw = window(close, 2)\nplot vec.sortBy(w, cfg.cmp)[0]'); // sel par champ
add('f = (x) -> x + 1\nr = { a: f }\nplot r.a(close)'); // l'appel d'une projection
add('cfg = {tol: 2, cmp: order.asc}\nplot cfg'); // matérialisation refusée NOMMÉE (plot)
// P1-d.2 (b-43×c-29) : jonctions/sorties/masquage/échelle — les cellules de la vague
add('cfg = {tol: 1, cmp: order.asc}\ncfgB = {tol: 2, cmp: order.desc}\nplot (cfg ?? cfgB).tol + close * 0'); // c29-F-1 : la porte ?? fermée
add('cfg = {cmp: order.asc}\nrr9 = {a9: {tol: 1}}\nx9 = rr9 with {a9: cfg}\nplot 1 + close * 0'); // c29-F-2 : with ne niche pas
add('a9 = {tol: 2, cmp: order.asc}\nb9 = {tol: 2, cmp: order.desc}\nplot (if a9 == b9 then 1 else 0) + close * 0'); // c29-F-3 : == refuse
add('def mk9() = {cmp: order.asc}\ncfg = mk9()\nplot 1 + close * 0'); // b43-F-1 : refus de SORTIE
add('cfg = {cmp: order.desc}\nplot { cfg = {cmp: order.asc}; vec.sortBy(window(close, 2), cfg.cmp)[0] }'); // b43-F-2 : masquage composite (2,2)
add('def f9(a9, b9) = 1000\ncfg = {f9: (x9) -> x9 + 1}\nplot cfg.f9(close)'); // b43-F-3 : échelle alignée (3,9)
add('cfg = {cmp: order.asc}\nplot vec.sortBy(window(close, 2), (cfg).cmp)[0]'); // c29-F-4 : fixPAREN
add('cfg = {tol: 1, cmp: order.asc}\nt9 = cfg.toTable(2)\nplot 1 + close * 0'); // b43-F-4 : tableVerb refuse
add('plot vec.sortBy({inner: {cmp: order.asc}}, (x9) -> "s")[0] + close * 0'); // b43-F-5 : le poison∧parlant VIVANT (la clé parle)
add('cfg = {tol: 1, cmp: order.asc}\nplot (cfg @ "1d").tol'); // c29-F-5 : la cellule @
// P1-d.3 (b-44×c-30) : précédences du rung, masquage composite 3e lieur, sorties restantes
add('unit = {m: (x9) -> x9 * 100}\nplot unit.m(close)'); // b44-F-1 : unit RÉSERVÉ gagne (la valeur fausse est morte)
add('cfg = {cmp: order.asc}\nw = window(close, 2)\ndef ap9(g9) = g9({tol: 9, cmp: 5})\nplot ap9((cfg) -> vec.sortBy(w, cfg.cmp)[0])'); // b44-F-2 : le param décide (na,2)
add('def srt(c9) = vec.sortBy(window(close, 2), c9.cmp)[0]\nplot srt(if close > open then {cmp: order.asc} else {cmp: order.desc})'); // b44-F-3 : if-arg direct
add('cfg = {cmp: order.asc}\nzz9 = 1\nx9 = match zz9 { _ -> cfg }\nplot 1 + close * 0'); // b44-F-4 : match ne REND pas
add('cfg = {tol: 1, cmp: order.desc}\nf9 = (let {cmp} = cfg in 1)\nplot vec.sortBy(window(close, 2), cfg.cmp)[0] + f9'); // c30-F-1 : let-destructure mode-VALEUR
add('def f9(a9) = a9 * 100\ncfg = {f9: (x9) -> x9 + 1}\nplot cfg.f9(close)'); // ablRUNG : arité-1 discriminante
add('cfg = {f9: (x9) -> x9 + 1}\nplot (cfg).f9(close)'); // ablPARENCALL
add('cfg = {tol: 1, cmp: order.asc}\nplot live(cfg).tol + close * 0'); // ablLIVE
add('plot ((c9) -> {cmp: order.asc})(1).tol + close * 0'); // ablLAMRES
add('cfg = {tol: 3, cmp: order.asc}\nplot { cfg = {tol: 9, cmp: 5}; vec.sortBy(window(close, 2), cfg.cmp)[0] }'); // ablBLKMASK : champ DATA homonyme (na,2)
// P1-d.4 (b-45×c-31) : rung sans ceinture, dispatch NU unit/meas, 7e lieur, LA LOI aux valeurs-fn
add('math = {abs: (x9) -> x9 + 1}\nplot math.abs(close)'); // b45-F-1 : config gagne le ns non-réservé (3,9 — les 18 refus menteurs morts)
add('unit = {m: (x9) -> x9 * 100}\nplot (unit).m(close)'); // b45-F-3 : la forme parenthésée = voie config (200,800)
add('meas = {value: (x9) -> x9 * 100}\nx9 = meas.value(unit.px(3))\nplot close * x9'); // c31-F-2 (fixVAL) : 6,24 ≡ mode donnée
add('cfg = {cmp: order.asc}\nw9 = window(close, 2)\nzz9 = {cfg: {cmp: 5}}\nplot (match zz9 { {cfg} -> vec.sortBy(w9, cfg.cmp)[0] })'); // c31-F-3 : 7e lieur masqué (na,2)
add('cfg = {cmp: order.asc}\nw9 = window(close, 2)\nv9 = (let {cfg} = {cfg: {cmp: 5}} in vec.sortBy(w9, cfg.cmp)[0])\nplot v9'); // c31-F-4 (fixLETD2)
add('def d1(c9) = 1\ndef d2(c9) = 2\ncfg = {cmp: order.asc}\nplot (if close > open then d1 else d2)(cfg) + close * 0'); // b45-F-2 : LA LOI aux valeurs-fonctions
add('cfg = {cmp: order.asc}\nzz9 = {a9: 1}\nx9 = match zz9 { {a9} -> cfg }\nplot 1 + close * 0'); // b45-F-4 (ablB1) : le chemin record-destructure de fixB
// P1-d.5 (b-46×c-32) : le 3e lecteur NU, la GARDE masquée, les bornes consignées
add('record R8 { cmp: num }\nvariant V8 { A9(R8) | B9 }\ncfg = {cmp: order.desc}\nw9 = window(close, 3)\nv8 = V8.A9({cmp: 5})\nplot (match v8 { A9(cfg) if vec.sortBy(w9, cfg.cmp)[0] > -99 -> 1, B9 -> 0, _ -> 0 })'); // fixGUARD : garde masquée (≡ témoin)
add('def d9(c9) = c9.tol\ncfg = {tol: 7, cmp: order.asc}\nplot (if close > open then d9 else d9)(cfg) + close * 0'); // b46-F-3 consigné : borne v1 datée
add('def mk(c9) = (x9) -> vec.sortBy(window(close, 2), c9.cmp)[0] + x9\ncfg = {cmp: order.asc}\nplot mk(cfg)(0)'); // b46-F-4 consigné : curry UNSUP daté
// P1-d.6 (b-47×c-33) : la paire fixC2 RÉELLE, la garde scalaire, fixWARN/fixMSG, def-1re-classe
add('unit = {abs: (x9) -> x9 + 1}\nplot (unit).abs(close)'); // b47-F-1 : LA paire (abs collisionne l'hôte — m était neutre)
add('f9 = order.asc\nplot (match close { f9 if vec.sortBy([2, 1], f9)[0] > 1 -> 111, z9 -> 222 }) + close * 0'); // c33-F-1 : la garde du match SCALAIRE (rail fn)
add('unit = {m: order.asc}\nw9 = window(close, 2)\nplot vec.sortBy(w9, unit.m)[0]'); // fixMSG : le refus nomme LA RÉSERVE
add('def d9(c9) = c9.tol\ncfg = {tol: 7, cmp: order.asc}\ndd = d9\nplot dd(cfg) + close * 0'); // c32-F-6.3 épinglé : def-1re-classe VIT (7,7)
// P1-d.8 (b-49×c-35) : les hunks message-seuls gardés au harnais aussi
add('unit = {m: order.asc}\nw9 = window(close, 2)\nplot vec.sortBy(w9, unit?.m)[0]'); // fixSN : le SafeNav du réservé nomme la réserve (b-49 : cette ligne discrimine ablSN)
add('unit = {m: order.asc, cmp: order.desc}\nplot unit.zzABS9 + close * 0'); // b51-F-2, amendé c39-F-5 : NON inerte — témoin corpus du carve-out « le champ EST un champ-fn » du refus réservé. N'est PLUS le SEUL depuis d.11 : la ligne suivante (LOI-face-DATA) le discrimine aussi — mesuré à HEAD, ablCARVE = 2 diffs, 1 seul si l'une des deux est retirée. Le HINT, lui, tombe au-delà de la troncature 48 — sa cellule vit dans fns.test
add('unit = {tol: 7, m: order.asc}\nplot unit.tol + close * 0'); // c38-F-3 : le témoin CORPUS de la LOI-face-DATA — le hint PROMET « les champs DATA se projettent normalement » et le harnais n'en avait AUCUN témoin (regLOI passait 0 diff sur 291)
// prélude : 24 membres × formes clés
const MEMBERS = ['order.asc', 'order.desc', 'order.by', 'order.byDesc', 'order.then', 'order.reverse', 'pred.above', 'pred.below', 'pred.between', 'pred.outside', 'pred.isNa', 'pred.not', 'pred.all', 'pred.any', 'fn.id', 'fn.const', 'fn.compose', 'fn.pipe', 'agg.sum', 'agg.lowest', 'agg.highest', 'agg.first', 'agg.last', 'agg.count'];
for (const m of MEMBERS) add('w = window(close, 2)\nplot vec.sortBy(w, ' + m + ')[0]');
add('w = window(close, 2)\nplot vec.sortBy(w, order.by(fn.id))[0]');
add('w = window(close, 2)\nplot vec.sortBy(w, order.by(p: fn.id))[0]');
add('def by(zz9) = 999\nw = window(close, 2)\nplot vec.sortBy(w, order.by(p: fn.id))[0]');
add('v = [3, 1, 2]\nplot vec.where(v, pred.not(_ > 1))[1] + close * 0');
add('plot vec.map([3], fn.compose(_ + 1, _ * 2))[0] + close * 0');
add('def ap9(f) = f(3)\nplot ap9(fn.id(_) + 1) + close * 0');
for (const seed of ['0', 'na', '10', 'close * 0'])
  for (const agg of ['agg.sum', 'agg.lowest'])
    add('v = [3, 1, 2]\nplot vec.fold(v, ' + seed + ', ' + agg + ') + close * 0');
// graine aux autres sites
add('d = Deque.of([3, 1, 2])\nplot d.fold(na, agg.lowest) + close * 0');
add('d = Deque.of([3, 1, 2])\nplot d.fold(0, agg.lowest) + close * 0');
add('plot stateful(na, agg.count) + close * 0'); // b28-F-4
// c14-F-5 : le TRIPLE (contrat)
add('variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(x9, y9) = x9 * 2\ny = A8(close, 2)\nplot y');
add('variant V8 { A8(a: num) | B8 }\nA8 = 3\ndef A8(x9, y9) = x9 * 2\ny9 = A8(1)\nplot y9 + close * 0');
// bornes
const v33 = '[' + Array.from({ length: 33 }, (_, i) => 33 - i).join(', ') + ']';
add('v = ' + v33 + '\nplot vec.sortBy(v, (x9) -> x9)[0] + close * 0');
add('v = ' + v33 + '\nplot vec.sortBy(v, order.by(3))[0] + close * 0');
// ST13/défauts, param-vs-def, hoisting, poison
add('def k(x, y = 2) = x + y\nplot vec.sortBy([3, 1, 2], k)[0] + close * 0');
add('def c(a, b = 0) = if a < b then -1 else if a > b then 1 else 0\nplot vec.sortBy([3, 1, 2], c)[0] + close * 0');
add('def h9(x) = x * 100\ndef g9(h9) = h9(2)\nplot g9(5) + close * 0');
add('def h9(x) = x * 100\ndef g9(h9) = h9 + h9(2)\nplot g9(5) + close * 0');
add('y9 = f9(1)\ndef f9(x) = x + 1\nplot y9 + close * 0');
add('c7 = zz7 + 1\ndef c7(x) = x\ny7 = c7(1)\nplot y7 + close * 0');
add('def c9(f, g) = (x) -> f(g(x))\nc9 = 3\ny9 = c9((a) -> a + 1, (a) -> a * 2)\nplot y9(2) + close * 0');
// match-fn ST12, `_` binds b-16
add('def ap9(f) = f(3)\nq9 = match 1 { _ -> (z9) -> z9 }\nplot ap9(q9) + close * 0');
add('def twice(f) = (x) -> f(f(x))\ndef ap(f) = f(3)\nq = twice(_ * 2)\nplot ap(q) + close * 0');
add('def mk9(f) = f\nplot (mk9(_ + 1))(3) + close * 0');
// b-25 : D14 au scan (étiquettes × branches prélude/def)
add('def ho9(q9) = q9(2)(3)\nplot ho9(fn.const(k: _ * 2)) + close * 0');
add('def ap9(f) = f(3)\nplot close * ap9(fn.id(x: _) + 1)');
add('def sc9(f9, k9) = (x) -> f9(x) * k9\ndef ap9(g) = g(2)\nplot ap9(sc9(k9: 10, _ + 1)) + close * 0');
add('w = window(close, 2)\nplot vec.sortBy(w, order.by(p: _ * 1))[0]');
// b26-F-2 : la branche DEF discriminée (le `_` étiqueté à une position DONNÉE d'un def)
add('def sc9(f9, k9) = (x) -> f9(x) * k9\ndef ho2(q9) = q9(2)(3)\nplot ho2(sc9(f9: fn.id, k9: _ * 2)) + close * 0');
add('def sc9(f9, k9) = (x) -> f9(x) * k9\ndef ho9(q9) = q9(2)(3)\nplot ho9(sc9(k9: _ + 1, fn.id)) + close * 0');
// b26-F-2 : du na dans les DONNÉES (ST10/11 atteignables)
add('plot vec.sortBy([2, 1, na, 3], order.by(fn.id))[0] + close * 0');
add('plot vec.fold([10, na, 5], 0, agg.sum) + close * 0');

// ── c12-F-3 : section ÉDITEUR (le harnais était aveugle à la moitié des vagues) ──
const [ls, sh, co, dd, st, cn, hv] = await Promise.all([
  import(T + '/src/flux/editor/lang-service.ts'), import(T + '/src/flux/editor/signature-help.ts'),
  import(T + '/src/flux/editor/completions.ts'), import(T + '/src/flux/editor/doc-data.ts'),
  import(T + '/src/flux/editor/semantic-tokens.ts'), // v25 (c25-F-5) : 5e surface, jamais couverte
  import(T + '/src/flux/editor/cone.ts'), // v26 (b40-F-7) : le 6e lecteur
  import(T + '/src/flux/editor/ide-extensions.ts'), // v28 (c28-F-2) : le hover doc-ns
]);
const ED = [];
const sigV = (src, pos) => { try { const s2 = sh.signatureAt(ls.analyze(src), src, pos ?? src.length); return 'SIG:' + (s2 ? s2.callee + '(' + s2.params.map((p) => p.label).join(',') + ')@' + s2.activeIndex : 'null'); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } };
const complV = (src) => { try { const r = co.completionsAt(ls.analyze(src), src, src.length); return 'CPL:' + (r ? r.options.slice(0, 6).map((o) => o.label + (o.detail ?? '')).join('|') : 'null'); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } };
const docV = (name) => { try { const d = dd.docOf(name); return 'DOC:' + (d ? d.summary.fr.slice(0, 40) + '|' + (d.params ?? []).join(',') : 'null'); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } };
// c15-F-4 (mesures fns-v15p2/p6-cells sur head + 7 ablations rc15) : les CONTRÔLES sont
// nommés contrôles — leurs frontières appartiennent à des fixes SANS arbre d'ablation ici
// (multiligne = b-27 StrScan ; B9D4/arrow-local = contrats stables sous les 7 leviers) ;
// les cellules DISCRIMINANTES portent chacune SON ablation, vérifiée une par une.
ED.push(['SIG count-B9D4 (contrôle)', () => sigV('def count(p9, q9) = p9\ns9 = close > 0\nx = count(s9)', 'def count(p9, q9) = p9\ns9 = close > 0\nx = count(s9)'.length - 1)]);
ED.push(['SIG count-multiligne (contrôle)', () => { const s2 = 'def count(p9, q9) = p9\nx = count(1,\n  2)'; return sigV(s2, s2.lastIndexOf('count(') + 6); }]); // b28 : la POSITION est l'appel (pas la liste de params du def)
ED.push(['SIG count-interp-frontière', () => { const s2 = 'def count(p9, q9) = p9\nx = count("a{g(1)}b", 2)'; return sigV(s2, s2.lastIndexOf('count(') + 6); }]); // c15-F-4 : LA frontière (i2) — virgule top-level À CÔTÉ d'une interp sans virgule interne ; noevent ⇒ signal,n
ED.push(['SIG innermost-data', () => { const s2 = 'def f7(a9, b9) = a9\ny = (let f7 = (q) -> q in (let f7 = close in f7(2)))'; return sigV(s2, s2.lastIndexOf('f7(2)') + 3); }]); // c15-F-4 : noinner ⇒ null (l'arrow externe reprendrait la main)
ED.push(['SIG let-fn.id-nature', () => { const s2 = 'def f7(a9, b9) = a9\ny = (let f7 = fn.id in f7(2))'; return sigV(s2, s2.indexOf('f7(2)') + 3); }]);
ED.push(['SIG count-vecteur', () => sigV('def count(p9, q9) = p9\nx = count([1, 2])', 'def count(p9, q9) = p9\nx = count([1, 2])'.length - 1)]);
ED.push(['SIG param-data-def', () => { const s2 = 'def h8(x9) = x9\ndef g8(h8) = h8(2)'; return sigV(s2, s2.indexOf('h8(2)') + 3); }]); // b-29 : pin = null (ambigu par preuve 202)
ED.push(['SIG let-rhs-application', () => { const s2 = 'def f6(a9, b9) = a9\ny = (let f6 = ((x) -> x)(2) in f6(1, 2))'; return sigV(s2, s2.indexOf('f6(1') + 3); }]); // b29-F-1 : le RHS est une APPLICATION (lit) — kindAt-à-from rendait fn (la tête)
ED.push(['SIG let-arrow-local (contrôle)', () => { const s2 = 'def f7(a9, b9) = a9\ny = (let f7 = (q) -> q in f7(2))'; return sigV(s2, s2.indexOf('f7(2)') + 3); }]); // null stable : l'Arrow supprime sous nature RÉSOLUE comme sous le repli syntaxique — la discrimination nature vit dans let-fn.id-nature
for (const src of ['x = ema(', 'x = order.by(', 'x = pred.all(', 'def rsi(x9, n9) = x9 * 2\nplot rsi(', 'def map(a9, b9) = a9\nx = map(', 'def count(p9, q9) = p9\nx = count(1, ', 'def by9(p) = (a, b) -> p(a)\nx = by9(', 'f8 = (a) -> a\ndef f8(x9, y9) = x9\nx = f8(', 'variant V9 { A9(a: num) | B9 }\ndef A9(f9) = 7\nx = A9(', 'agg = 3\nx = agg.sum(', 'fn = fn.compose(', 'tool t9(agg) { on click -> agg.sum('])
  ED.push(['SIG ' + src.split('\n').join('⏎'), () => sigV(src)]);
for (const src of ['plot order.', 'agg = 3\nplot agg.', 'x = or'])
  ED.push(['CPL ' + src.split('\n').join('⏎'), () => complV(src)]);
for (const n of ['order.by', 'agg.sum', 'pred.not', 'fn.compose', 'zz.zz'])
  ED.push(['DOC ' + n, () => docV(n)]);
// c19-F-3 : les 3 paiements v18 que le harnais ne voyait pas (ablations = 0 diff)
const msgV = (src) => { try { return 'MSG:' + (ls.analyze(src).diagnostics.find((d) => d.severity === 'error')?.message ?? 'none'); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } };
ED.push(['MSG remède-toVec (container nu)', () => msgV('d9 = Deque.of([3, 1, 2])\nplot where(d9, (x9) -> x9 > 1)[0] + close * 0')]);
ED.push(['OVF ctor-0-aire@idx1 (badge vrai)', () => { const s2 = 'variant V8 { A8 | B8 }\ny = V8.A8(1, 2)\nplot 1 + close * 0'; try { const r = sh.signatureAt(ls.analyze(s2), s2, s2.indexOf('V8.A8(1') + 9); return 'OVF:' + (r ? String(r.overflow) : 'null'); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } }]);
ED.push(['CPL V8. = ctors', () => complV('variant V8 { A8(a: num) | B8 }\nx = V8.')]);
// b33-F-1 : la garde du texte PAR-VERBE de rowKey (rankBy = « clé décimale »)
ED.push(['MSG rankBy-par-verbe', () => msgV('t9 = {c: close}.toTable(2)\nplot t9.rankBy((r9) -> (let x9 = r9.c in 1.50d)).c[0] + close * 0')]);
// v22 (b36-F-2 supersède b35-F-2) : récupération ⇒ null ; homonymes = FIRST-WINS (redécl refusée)
ED.push(['CPL V8. récupération (non-fermé)', () => complV('variant V8 {\nx = V8.')]);
ED.push(['CPL V8. homonymes cumulés', () => complV('variant V8 { A8 }\nvariant V8 { B8 }\nx = V8.')]);
// v25 (b39-F-4 × b38-F-2) : nullaryCtors first-wins — la liaison du motif C9(zz9) n'est
// PAS repeinte fxe-ctor par le ctor fantôme `zz9` d'une redécl V8 MORTE (ablSEM = fxe-ctor)
ED.push(['SEM C9(zz9) liaison vs ctor-fantôme', () => { const s2 = 'variant W9 { C9(z: num) }\nvariant V8 { A8 }\nvariant V8 { zz9 }\nplot (match W9.C9(1) { C9(zz9) -> zz9 }) + close * 0'; try { const at = s2.indexOf('zz9) ->'); const m = st.semanticMarks(ls.analyze(s2)).find((x) => x.from <= at && at < x.to); return 'SEM:' + (m ? m.cls : 'none'); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } }]);
// v26 (c25-F-4 L1-L5 + b40-F-2 remFT + b40-F-7) : les cellules INTER-FAMILLES — celles
// qui discriminent le par-NOM (les cellules v25 étaient toutes intra-famille, aveugles)
ED.push(['CPL V8. inter-familles = null (remFT)', () => complV('record V8 { a9: num }\nvariant V8 { Zz9(p: num) }\nx = V8.')]);
ED.push(['CPL order. prélude VIT inter-familles', () => complV('record Zk { a9: num }\nvariant Zk { order }\nplot vec.sortBy([3, 1], order.')]);
ED.push(['SIG V8.C8( fiche fantôme muette', () => { const s2 = 'record V8 { a9: num }\nvariant V8 { C8(z: num) }\nplot V8.C8('; return sigV(s2); }]);
ED.push(['SIG def ordre9 vit (ctorHom par NOM)', () => { const s2 = 'record W7 { a9: num }\nvariant W7 { ordre9(z: num) }\ndef ordre9(f9, g9) = 7\nx = ordre9('; return sigV(s2); }]);
ED.push(['SEM C9(zz9) inter-familles', () => { const s2 = 'variant W9 { C9(z: num) }\nrecord V8 { a9: num }\nvariant V8 { zz9 }\nplot (match W9.C9(1) { C9(zz9) -> zz9 }) + close * 0'; try { const at = s2.indexOf('zz9) ->'); const m = st.semanticMarks(ls.analyze(s2)).find((x) => x.from <= at && at < x.to); return 'SEM:' + (m ? m.cls : 'none'); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } }]);
ED.push(['CONE prélude survivant (6e lecteur)', () => { try { const c = cn.coneOf(ls.analyze('record V8 { a9: num }\nvariant V8 { order }\nplot vec.sortBy([2, 1], order.asc)[0] + close * 0')); return 'CONE:' + (c === null ? 'null' : c.kept + '/' + c.total); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } }]);
// v27 (b41-F-1 ≡ c27-F-1, fixFT) : une décl de TYPE ne shadow ni le ns ni une liaison
ED.push(['CPL math. ns servi sous record math', () => complV('record math { a9: num }\nplot math.abs(close)\nx = math.')]);
ED.push(['CPL V8. liaison homonyme servie', () => complV('record V8 { a9: num }\nV8 = [1, 2]\nx = V8.')]);
// v28 (b42-F-1 leçon) : complFullV = COMPTE + liste ENTIÈRE (la troncature à 6 labels
// est ce qui a laissé la 5e résurgence du junk passer inaperçue)
const complFullV = (src) => { try { const r = co.completionsAt(ls.analyze(src), src, src.length); return 'CPLF:' + (r ? r.options.length + '=' + r.options.map((o) => o.label).join('|') : 'null'); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } };
ED.push(['CPLF math. LISTE ENTIÈRE sous record math', () => complFullV('record math { a9: num }\nplot math.abs(close)\nx = math.')]);
ED.push(['CPLF vec. LISTE ENTIÈRE sous record vec', () => complFullV('record vec { a9: num }\nx = vec.')]);
ED.push(['CPLF Set. cédé (record Set)', () => complFullV('record Set { a9: num }\nx = Set.')]);
ED.push(['CPLF Map. liaison (UFCS, jamais of)', () => complFullV('Map = [1.0, 2.0]\nx = Map.')]);
ED.push(['SIG Set.of( cédé', () => sigV('record Set { a9: num }\nzz = Set.of(')]);
ED.push(['CPL cfg. data-seuls (fn consigné v1)', () => complV('cfg = {tol: 2, cmp: order.asc}\nx = cfg.')]);
ED.push(['HOV Set.of cédé ≠ doc', () => { try { const s2 = 'record Set { a9: num }\nzz = Set.of([1.0])\nplot 1 + close * 0'; const h = hv.hoverDataAt(ls.analyze(s2), s2, s2.indexOf('of([') + 1); return 'HOV:' + (h ? h.tag : 'null'); } catch (e) { return 'THROW:' + String(e).slice(0, 30); } }]);

const out = {};
const seen = new Set();
let dup = 0;
for (const src of C) { if (seen.has(src)) { dup++; console.error('DOUBLON corpus :', src.slice(0, 60)); continue; } seen.add(src); out[src] = verdict(src); } // b26-F-2 rév. c13-F-2 : le doublon SAUTE (une clé = un programme) et le compte s'affiche
if (dup > 0) console.error('(' + dup + ' doublon(s) de génération — dédupliqués, à nettoyer à la source)');
for (const [key, f] of ED) out['«ED» ' + key] = f();
const BASE = new URL('./baseline.json', import.meta.url).pathname;
if (mode === 'baseline') {
  writeFileSync(BASE, JSON.stringify(out, null, 1));
  console.log('baseline écrite :', Object.keys(out).length, 'programmes');
} else {
  const base = JSON.parse(readFileSync(BASE, 'utf8'));
  let diffs = 0;
  for (const [src, v] of Object.entries(out)) {
    if (base[src] !== undefined && base[src] !== v) {
      diffs++;
      console.log('DIFF [' + base[src] + ' → ' + v + '] :: ' + src.split('\n').join(' ⏎ ').slice(0, 110));
    }
  }
  for (const src of Object.keys(base)) if (!(src in out)) { diffs++; console.log('ABSENT :: ' + src.slice(0, 80)); }
  console.log(diffs === 0 ? '✓ NON-RÉGRESSION : 0 diff sur ' + Object.keys(out).length + ' programmes' : '✗ ' + diffs + ' diff(s) — chaque diff doit être un fix VOULU');
  process.exit(diffs);
}
