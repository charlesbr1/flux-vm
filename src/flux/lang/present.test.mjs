// src/flux/lang/present.test.mjs — P2 étape 4a : le registry D2 kind→présentation (§3.2.6).
// La table ligne par ligne + A3/A4/A5 + merge opMeta (règle 4) + scaleJoin (règle 2)
// + l'éclatement record au sink (dag.ts) prouvé sur le pipeline réel.
import test from 'node:test';
import assert from 'node:assert/strict';

import { presentationFor, dimLabel, scaleJoin, applyOverride, OP_META } from './present.ts';
import {
  PRICE, LEVEL, VOLUME, PV, SLOPE, ANGLE, BARINDEX, BARSPAN, TIME, DURATION,
  RATIO, SIGNAL, DIR, NUM, QUANTITY, STRING, COLOR, CLOCK, TOP, BOT, LIT, DEPTH, UI,
  osc, OSC_FULL, vec, record, decimalLit, DIM0,
} from './kinds.ts';
import { measNum } from './kinds.ts';
import { measTagOf } from './units.ts';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { toDisplaySinks } from './sink-f32.ts';

test('§3.2.6 — la table, kind par kind (mode/échelle/refLines/cssClass)', () => {
  const t = (k, mode, scaleT, refs, css) => {
    const p = presentationFor(k);
    assert.equal(p.mode, mode, css + ' mode');
    assert.equal(p.scale.t, scaleT, css + ' scale');
    assert.deepEqual(p.refLines, refs, css + ' refLines');
    assert.equal(p.cssClass, css);
  };
  t(PRICE, 'overlay', 'shared-price', [], 'flux-price');
  t(LEVEL, 'pane', 'sym0', [0], 'flux-level');
  t(osc(0, 100), 'pane', 'fixed', [50], 'flux-osc');
  t(RATIO, 'pane', 'around1', [1], 'flux-ratio');
  t(VOLUME, 'pane', 'signed-auto', [0], 'flux-volume');
  t(PV, 'pane', 'auto', [0], 'flux-pv');
  t(SIGNAL, 'marks', 'none', [], 'flux-signal');
  t(DIR, 'colorbars', 'none', [], 'flux-dir');
  t(SLOPE, 'pane', 'sym0', [0], 'flux-slope');
  t(BARSPAN, 'pane', 'zero-max', [0], 'flux-barspan');
  t(NUM, 'pane', 'auto', [], 'flux-num');
  t(QUANTITY, 'pane', 'auto', [], 'flux-num'); // l'utilisateur VOIT l'effacement
  t(ANGLE, 'pane', 'fixed', [0], 'flux-angle');
  // jamais des séries Y : consommés / axes
  for (const k of [BARINDEX, TIME, DURATION, STRING, COLOR, CLOCK, TOP, BOT]) {
    assert.equal(presentationFor(k).mode, 'none', k.k + ' → none');
  }
  // angle = DEGRÉS (A8/§558 : le seul producteur, chopZone, est angle@deg borné ±90° par atan — l'échelle
  // radian [−π,π] clipperait ~93 % du signal ; [−180°,180°] = la même demi-rotation dans l'unité @deg)
  const a = presentationFor(ANGLE);
  assert.equal(a.scale.lo, -180);
  assert.equal(a.scale.hi, 180);
  const r = presentationFor(osc(0, 100));
  assert.equal(r.scale.lo, 0);
  assert.equal(r.scale.hi, 100);
});

test('A4/A5 — osc à bornes infinies : DOUBLEMENT ouvert = sym0 (± symétrique, ≡ natif — owner 2026-07-09), semi-ouvert = auto', () => {
  const full = presentationFor(OSC_FULL);
  assert.equal(full.mode, 'pane');
  assert.equal(full.scale.t, 'sym0'); // centré ZÉRO → auto-absmax (l'auto-minmax décentrait le zéro)
  assert.deepEqual(full.refLines, [0]); // A4 : centré 0
  const semi = presentationFor(osc(0, Infinity));
  assert.equal(semi.scale.t, 'auto'); // SEMI-borné : pas centré → auto inchangé
  assert.deepEqual(semi.refLines, [0]); // la borne finie
  const semiHi = presentationFor(osc(-Infinity, 100));
  assert.deepEqual(semiHi.refLines, [100]);
});

test('A3 — dimension composée non-nommée : pane auto étiquetée par ses exposants', () => {
  const eom = { k: 'dim', dim: { ...DIM0, P: 2, V: -1 }, pt: false, repr: { r: 'f64' }, trepr: 'machine' };
  const p = presentationFor(eom);
  assert.equal(p.mode, 'pane');
  assert.equal(p.scale.t, 'auto');
  assert.equal(p.cssClass, 'flux-dim');
  assert.equal(p.dimLabel, 'P²·V⁻¹'); // étiquette d'exposants
  assert.equal(dimLabel({ ...DIM0, P: 1, I: -1, T: 2 }), 'P·T²·I⁻¹');
});

test('règle 4 — merge opMeta : rsi = 50 (kind) ∪ 30/70 (op), trié ; pas de raffinement hors-pane', () => {
  const rsi = presentationFor(osc(0, 100), OP_META['rsi']);
  assert.deepEqual(rsi.refLines, [30, 50, 70]); // « (lo+hi)/2 + raffiné (rsi 30/70) »
  // S5 : cci = OSC_FULL (auto centré 0) ∪ ±100 (op, zones « étirées » convention CCI, ≡ natif), trié
  const cci = presentationFor(OSC_FULL, OP_META['cci']);
  assert.deepEqual(cci.refLines, [-100, 0, 100]);
  const price = presentationFor(PRICE, { refLines: [42] });
  assert.deepEqual(price.refLines, [], 'un overlay ne prend pas de refLines opMeta');
});

test('A11 — decimal suit sa dimension et porte la précision de formatage', () => {
  const decPrice = { k: 'dim', dim: { ...DIM0, P: 1 }, pt: true, repr: { r: 'decimal', scale: 2, precision: null }, trepr: 'machine' };
  const p = presentationFor(decPrice);
  assert.equal(p.mode, 'overlay'); // decimal price → overlay (la dimension décide)
  assert.equal(p.precision, 2);
  assert.equal(presentationFor(decimalLit(3)).precision, 3);
  assert.equal(presentationFor(LIT).precision, null);
});

test('vec hérite κ (cssClass flux-vec) ; record = fallback défensif (le DAG éclate en amont)', () => {
  const v = presentationFor(vec(osc(0, 100), 5));
  assert.equal(v.mode, 'pane');
  assert.equal(v.scale.t, 'fixed');
  assert.equal(v.cssClass, 'flux-vec');
  const rec = presentationFor(record([{ name: 'a', kind: PRICE }]));
  assert.equal(rec.mode, 'pane'); // total, jamais de throw
});

test('#14a — Presentation porte glyph/title/width/offset (défauts line/null/null/0)', () => {
  const p = presentationFor(LEVEL);
  assert.equal(p.glyph, 'line');
  assert.equal(p.title, null);
  assert.equal(p.width, null);
  assert.equal(p.offset, 0);
});

test('#14a applyOverride — override absent = base inchangée', () => {
  const base = presentationFor(LEVEL);
  const { pres, warnScale } = applyOverride(base, undefined);
  assert.equal(pres, base);
  assert.equal(warnScale, false);
});

test('#14a applyOverride — placement INTELLIGENT (§3.2.6 règle 6)', () => {
  // level forcé overlay ⇒ overlay MAIS garde sa propre échelle (axe secondaire), pas d’avertissement
  const lvl = applyOverride(presentationFor(LEVEL), { placement: 'overlay' });
  assert.equal(lvl.pres.mode, 'overlay');
  assert.equal(lvl.pres.scale.t, 'sym0', 'échelle propre conservée (invisible sinon)');
  assert.equal(lvl.warnScale, false);
  // price forcé pane ⇒ ligne auto-échelle, sans souci
  const pr = applyOverride(presentationFor(PRICE), { placement: 'pane' });
  assert.equal(pr.pres.mode, 'pane');
  assert.equal(pr.pres.scale.t, 'auto');
  assert.equal(pr.warnScale, false);
});

test('#14a applyOverride — scale own|shared + [WarnScale] sur non-prix', () => {
  // shared sur un level ⇒ axe prix partagé + warnScale
  const sh = applyOverride(presentationFor(LEVEL), { scale: 'shared' });
  assert.equal(sh.pres.mode, 'overlay');
  assert.equal(sh.pres.scale.t, 'shared-price');
  assert.equal(sh.warnScale, true);
  // shared sur un price (déjà prix partagé) ⇒ pas de warn
  assert.equal(applyOverride(presentationFor(PRICE), { scale: 'shared' }).warnScale, false);
  // own sur un price ⇒ échelle propre auto
  const own = applyOverride(presentationFor(PRICE), { scale: 'own' });
  assert.equal(own.pres.scale.t, 'auto');
  assert.equal(own.warnScale, false);
});

test('#14a applyOverride — cosmétiques passthrough + guides fusionnés aux refLines', () => {
  const base = presentationFor(osc(0, 100), OP_META['rsi']); // refLines [30,50,70]
  const { pres } = applyOverride(base, {
    glyph: 'histogram', title: 'RSI', width: 2, offset: 3, precision: 1, guides: [80, 20],
  });
  assert.equal(pres.glyph, 'histogram');
  assert.equal(pres.title, 'RSI');
  assert.equal(pres.width, 2);
  assert.equal(pres.offset, 3);
  assert.equal(pres.precision, 1);
  assert.deepEqual(pres.refLines, [20, 30, 50, 70, 80], 'guides ∪ refLines du kind, triés dédupliqués');
});

test('#14a applyOverride — marks/consommés ignorent placement & échelle', () => {
  const sig = applyOverride(presentationFor(SIGNAL), { placement: 'pane', scale: 'shared' });
  assert.equal(sig.pres.mode, 'marks', 'un signal ne devient pas une ligne');
  assert.equal(sig.warnScale, false, 'pas de warnScale hors série traçable');
});

test('règle 2 — scaleJoin : enveloppe des fixed, X⊔X=X, mismatch→auto, none absorbe', () => {
  assert.deepEqual(scaleJoin({ t: 'fixed', lo: 0, hi: 100 }, { t: 'fixed', lo: -100, hi: 50 }), { t: 'fixed', lo: -100, hi: 100 });
  assert.deepEqual(scaleJoin({ t: 'sym0' }, { t: 'sym0' }), { t: 'sym0' });
  assert.deepEqual(scaleJoin({ t: 'sym0' }, { t: 'around1' }), { t: 'auto' });
  assert.deepEqual(scaleJoin({ t: 'none' }, { t: 'sym0' }), { t: 'sym0' });
  assert.deepEqual(scaleJoin({ t: 'shared-price' }, { t: 'none' }), { t: 'shared-price' });
});

function mkData(n, seed) {
  let a = seed >>> 0;
  const rnd = () => ((a = (a * 1664525 + 1013904223) >>> 0), a / 2 ** 32);
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n),
    low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  let px = 100;
  for (let i = 0; i < n; i++) {
    time[i] = 1700000000 + i * 3600;
    open[i] = px;
    px = Math.max(1, px + (rnd() - 0.5) * 4);
    close[i] = px;
    high[i] = Math.max(open[i], close[i]) + rnd();
    low[i] = Math.min(open[i], close[i]) - rnd();
    volume[i] = 1000 + rnd() * 500;
  }
  return { time, open, high, low, close, volume };
}

function pipe(src, data) {
  const parsed = parseFlux(src);
  assert.equal(parsed.errors.length, 0, 'syntaxe: ' + JSON.stringify(parsed.errors));
  const prog = lowerProgram(src, parsed.tree);
  const inf = inferProgram(prog);
  assert.equal(inf.diagnostics.filter((d) => d.sev === 'error').length, 0, 'diags: ' + JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.ok(res.dag, 'dag');
  const run = runDag(res.dag, data);
  assert.ok(run.ok, 'run');
  return { dag: res.dag, run };
}

test('§3.2.6 ligne record — plot d’un record ÉCLATÉ par champ (bollinger→3×price, byte ≡ proj explicites)', () => {
  const D = mkData(120, 7);
  const { dag, run } = pipe('plot bollinger(close, 20)', D);
  const sink = dag.sinks[0];
  assert.equal(sink.deps.length, 3, '3 colonnes');
  assert.deepEqual(sink.names, ['upper', 'middle', 'lower']);
  assert.deepEqual(sink.kinds.map((k) => k && k.k), ['dim', 'dim', 'dim']); // 3×price
  assert.ok(sink.kinds.every((k) => k && k.dim.P === 1 && k.pt), 'chaque champ est un price');
  // les colonnes éclatées ≡ les proj EXPLICITES (mêmes octets)
  const src2 = 'b = bollinger(close, 20)\nplot b.upper\nplot b.middle\nplot b.lower';
  const { run: r2 } = pipe(src2, D);
  for (let i = 0; i < 3; i++) {
    const a = run.sinks[0].columns[i], b = r2.sinks[i].columns[0];
    assert.deepEqual(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength), `champ ${sink.names[i]}`);
  }
  // macd : record{macd,signal,hist} → 3 colonnes level (pane centré 0)
  const { dag: dm } = pipe('plot macd(close)', D);
  assert.deepEqual(dm.sinks[0].names, ['macd', 'signal', 'hist']);
  const pm = presentationFor(dm.sinks[0].kinds[0]);
  assert.equal(pm.mode, 'pane');
  assert.equal(pm.scale.t, 'sym0');
});

test('names traverse le pipeline jusqu’au DisplaySink ; CSE : record éclaté + proj explicite = mêmes nœuds', () => {
  const D = mkData(80, 11);
  const { dag, run } = pipe('b = bollinger(close, 20)\nplot b.upper\nplot bollinger(close, 20)', D);
  const ds = toDisplaySinks(run);
  assert.deepEqual(ds[0].names, ['upper'], 'plot b.upper : étiqueté du nom de champ (fix UX 2026-07-09 — un .field/Ident simple porte son nom, une expr composée reste null)');
  assert.deepEqual(ds[1].names, ['upper', 'middle', 'lower']);
  assert.ok(ds[1].columns[0] instanceof Float32Array);
  // CSE : le proj 'upper' du record éclaté EST le nœud du b.upper explicite (pas de duplication)
  assert.equal(dag.sinks[0].deps[0], dag.sinks[1].deps[0], 'proj upper hash-consé');
});

test('plot simple garde sa forme (1 dep, name null) ; mark/fill/colorBars portent names', () => {
  const D = mkData(60, 13);
  const { dag } = pipe('plot rsi(close, 14)\nmark close cross_up open\nfill open .. close', D);
  assert.deepEqual(dag.sinks[0].names, [null]);
  assert.deepEqual(dag.sinks[1].names, [null]);
  assert.deepEqual(dag.sinks[2].names, [null, null]);
});

test('A5 (revue étape-4 pass-1) — claim : bornes conventionnelles = auto-échelle + guides, jamais un axe menotté', () => {
  const correl = presentationFor(osc(-1, 1), { claim: true });
  assert.equal(correl.scale.t, 'auto', 'claim ⇒ auto (seul clamp rend une borne réelle)');
  assert.deepEqual(correl.refLines, [-1, 0, 1], 'les bornes conventionnelles deviennent des guides');
  const adx = presentationFor(osc(0, 100), { claim: true, refLines: [25] });
  assert.equal(adx.scale.t, 'auto');
  assert.deepEqual(adx.refLines, [0, 25, 50, 100], 'claim-guides ∪ opMeta.refLines');
  const clamped = presentationFor(osc(0, 100));
  assert.equal(clamped.scale.t, 'fixed', 'sans claim : borné par CONSTRUCTION = axe fixe (rsi)');
});

// ═══════════════════════════════════════════════════════════════════════════════════════════
// RETROFIT a11y — l'audit affirmait « a11y jamais asserté ». VÉRIFIÉ VRAI par lecture de tous les
// tests ci-dessus : Presentation.a11y (descripteur FR, §3.2.6/§4.3 — « la base de def.description »)
// EXISTE et est peuplé pour chaque kind présentable, mais AUCUN test n'en lit la valeur (la table
// §3.2.6 n'asserte que mode/scale/refLines/cssClass). Verrouillé ici kind par kind, texte EXACT.
// ═══════════════════════════════════════════════════════════════════════════════════════════
test('a11y — descripteur FR verrouillé par kind (finding d’audit confirmé : le champ existe, non testé jusqu’ici)', () => {
  assert.equal(presentationFor(PRICE).a11y, 'série de prix, tracée sur l’axe des prix partagé');
  assert.equal(presentationFor(LEVEL).a11y, 'écart de prix, pane centré sur zéro');
  assert.equal(presentationFor(VOLUME).a11y, 'volume, échelle signée');
  assert.equal(presentationFor(PV).a11y, 'flux prix-volume, centré sur zéro');
  assert.equal(presentationFor(SLOPE).a11y, 'pente (prix par barre), centrée sur zéro');
  assert.equal(presentationFor(ANGLE).a11y, 'angle en degrés, de −180° à 180°');
  assert.equal(presentationFor(BARSPAN).a11y, 'décompte de barres');
  assert.equal(presentationFor(osc(0, 100)).a11y, 'oscillateur borné de 0 à 100');
  assert.equal(presentationFor(osc(-1, 1)).a11y, 'oscillateur borné de -1 à 1');
  assert.equal(presentationFor(OSC_FULL).a11y, 'oscillateur centré sur zéro, échelle symétrique');
  assert.equal(presentationFor(osc(0, Infinity)).a11y, 'oscillateur à borne ouverte, échelle automatique');
  assert.equal(presentationFor(osc(-Infinity, 100)).a11y, 'oscillateur à borne ouverte, échelle automatique');
  assert.equal(presentationFor(RATIO).a11y, 'rapport multiplicatif, autour de 1');
  assert.equal(presentationFor(SIGNAL).a11y, 'marqueurs d’événements');
  assert.equal(presentationFor(DIR).a11y, 'direction discrète (−1, 0, +1)');
  assert.equal(presentationFor(NUM).a11y, 'valeur sans dimension, échelle automatique');
  assert.equal(presentationFor(QUANTITY).a11y, 'valeur à dimension effacée, échelle automatique');
  assert.equal(presentationFor(LIT).a11y, 'constante, échelle automatique');
  assert.equal(presentationFor(decimalLit(3)).a11y, 'constante, échelle automatique');
  // A3 composite : la dimension EST le descripteur (« grandeur P²·V⁻¹ »)
  const eom = { k: 'dim', dim: { ...DIM0, P: 2, V: -1 }, pt: false, repr: { r: 'f64' }, trepr: 'machine' };
  assert.equal(presentationFor(eom).a11y, 'grandeur P²·V⁻¹, échelle automatique');
  // vec HÉRITE l'a11y de son élément (le spread « ...el » de basePresentation garde el.a11y ;
  // seul cssClass est réécrit en 'flux-vec' — cf. commentaire cssClass de present.ts)
  assert.equal(presentationFor(vec(osc(0, 100), 5)).a11y, presentationFor(osc(0, 100)).a11y);
  // record éclaté = fallback DÉFENSIF total (jamais atteint en pratique : dag.ts éclate les
  // records au sink AVANT présentation) : mode reste 'pane' mais a11y='' — asymétrie documentée
  // dans le commentaire source (« le DAG éclate en amont »), pas un vrai kind présentable.
  assert.equal(presentationFor(record([{ name: 'a', kind: PRICE }])).a11y, '');
  assert.equal(presentationFor(undefined).a11y, '');

  // canaux CONSOMMÉS (mode 'none', switch present.ts, 9 arms) : la boucle §3.2.6 du 1er test de ce
  // fichier n'en couvre que 8/9 et OUBLIE depth/ui/variant/opaque. Aucun n'est jamais rendu ⇒
  // a11y='' pour LES 9 (un descripteur FR n'a de sens que pour une série effectivement tracée).
  for (const k of [
    BARINDEX, TIME, DURATION, STRING, COLOR, CLOCK, TOP, BOT,
    DEPTH, UI, { k: 'opaque', name: 'Handle' }, { k: 'variant', name: null, ctors: [] },
  ]) {
    assert.equal(presentationFor(k).mode, 'none', `${k.k} → mode none`);
    assert.equal(presentationFor(k).a11y, '', `${k.k} → a11y vide (jamais rendu)`);
  }

  // ── MUTANT-BITE : chaque ligne prouve que le lock EXACT ci-dessus SÉPARE une régression
  // plausible de switch kind→texte (copié-collé, label dropé, gabarit lo/hi inversé, mauvaise unité). ──
  assert.notEqual(presentationFor(PRICE).a11y, presentationFor(LEVEL).a11y, 'mutant copié-collé price↔level (pt confondu) séparé');
  assert.notEqual(presentationFor(DIR).a11y, presentationFor(SIGNAL).a11y, 'mutant colorbars/marks conflatés séparé');
  assert.notEqual(presentationFor(VOLUME).a11y, '', 'mutant label DROPPÉ (chaîne vide) séparé');
  assert.notEqual(presentationFor(osc(0, 100)).a11y, 'oscillateur borné de 100 à 0', 'mutant bornes lo/hi INVERSÉES dans le gabarit séparé');
  assert.notEqual(presentationFor(ANGLE).a11y, 'angle en radians, de −π à π', 'mutant mauvaise UNITÉ (rad au lieu de deg) séparé');
});

test('a11y — invariant sous opMeta/overrides ; OP_META jamais muté en place (pas de fuite d’état inter-appels)', () => {
  // a11y ne dépend QUE du kind — le raffinement opMeta (règle 4, refLines) et les overrides
  // cosmétiques (#14a) ne le touchent jamais : c'est le descripteur du KIND, pas de l'op ni du style.
  assert.equal(presentationFor(osc(0, 100), OP_META['rsi']).a11y, presentationFor(osc(0, 100)).a11y, 'opMeta rsi ne change pas a11y');
  assert.equal(presentationFor(OSC_FULL, OP_META['cci']).a11y, presentationFor(OSC_FULL).a11y, 'opMeta cci ne change pas a11y');
  const base = presentationFor(osc(0, 100), OP_META['rsi']);
  const { pres } = applyOverride(base, { title: 'RSI custom', glyph: 'histogram', precision: 1, width: 2, offset: 3, guides: [80, 20] });
  assert.equal(pres.a11y, base.a11y, 'les overrides cosmétiques (#14a) ne touchent jamais a11y');

  // fuite d'état : OP_META est un objet MODULE-LEVEL partagé entre TOUS les appels. mergeRefs doit
  // renvoyer un tableau NEUF (spread+Set+filter+sort) — jamais muter opMeta.refLines en place, sinon
  // l'ORDRE des appels deviendrait observable (un 2e appel verrait les refLines corrompues par le 1er).
  const rsiBefore = JSON.stringify(OP_META['rsi']);
  const cciBefore = JSON.stringify(OP_META['cci']);
  for (let i = 0; i < 5; i++) {
    presentationFor(osc(0, 100), OP_META['rsi']);
    presentationFor(OSC_FULL, OP_META['cci']);
    applyOverride(presentationFor(osc(0, 100), OP_META['rsi']), { guides: [1, 2, 3] });
  }
  assert.equal(JSON.stringify(OP_META['rsi']), rsiBefore, 'OP_META.rsi non muté après appels répétés');
  assert.equal(JSON.stringify(OP_META['cci']), cciBefore, 'OP_META.cci non muté après appels répétés');

  // MUTANT-BITE : une réimplémentation plausible de merge (push+sort EN PLACE au lieu de
  // spread+Set+sort) corromprait un tableau partagé — démontré ici sur une paire structurellement
  // ANALOGUE à (kind-défaut, OP_META['rsi']), SANS toucher present.ts :
  const sharedDefault = { refLines: [50] }; // simule le refLines par défaut d'un kind
  const sharedOpMeta = { refLines: [30, 70] }; // simule OP_META['rsi']
  const mutantMergeInPlace = (kindRefs, opRefs) => { kindRefs.push(...opRefs); return kindRefs.sort((x, y) => x - y); };
  const merged = mutantMergeInPlace(sharedDefault.refLines, sharedOpMeta.refLines);
  assert.deepEqual(merged, [30, 50, 70]); // le RÉSULTAT a l'air correct…
  assert.deepEqual(sharedDefault.refLines, [30, 50, 70], 'mais le mutant a corrompu SA SOURCE en place (sharedDefault ≠ [50] initial) — la vraie mergeRefs (prouvé ci-dessus sur OP_META) ne le fait JAMAIS');
});

test('A3+ — dimLabel bordures : ∅ (dimension nulle) et exposant multi-chiffres (mutant : table SUP tronquée à 1 chiffre)', () => {
  assert.equal(dimLabel(DIM0), '∅', 'dimension nulle → ∅ explicite (jamais une chaîne vide silencieuse)');
  assert.equal(dimLabel({ ...DIM0, V: -10 }), 'V⁻¹⁰', 'exposant 2 chiffres : CHAQUE chiffre mappé (pas seulement le premier)');
  assert.equal(dimLabel({ ...DIM0, P: 12 }), 'P¹²');
  // MUTANT-BITE : un mapping qui s'arrêterait au 1er chiffre donnerait 'V⁻¹' (tronqué, plausible
  // si sup() indexait un seul caractère au lieu d'itérer split('')) — séparé du vrai résultat.
  assert.notEqual(dimLabel({ ...DIM0, V: -10 }), 'V⁻¹', 'mutant troncature 1-chiffre séparé');
});

test('applyOverride — placement+scale COMBINÉS (pane + shared) : warnScale suit la DEMANDE explicite, pas l’état final (mutant : le brancher sur scale.t final le supprimerait à tort)', () => {
  // doc de applyOverride (§3.2.6 règle 6) : « scale: shared sur une série non-prix ⇒ warnScale » —
  // INCONDITIONNEL, même si `pane` est AUSSI demandé et fait retomber l'échelle finale à 'auto'
  // (une échelle shared-price n'a pas de sens dans un pane séparé — garde finale
  // mode==='pane'&&scale.t==='shared-price'). Combo jamais exercé ci-dessus (les tests existants
  // isolent placement SEUL et scale SEUL, jamais les deux ensemble).
  const r = applyOverride(presentationFor(LEVEL), { placement: 'pane', scale: 'shared' });
  assert.equal(r.pres.mode, 'pane', 'placement pane honoré');
  assert.equal(r.pres.scale.t, 'auto', 'shared-price retombe à auto DANS un pane (pas de sens sinon)');
  assert.equal(r.warnScale, true, 'le warning suit la DEMANDE scale:shared, pas la résolution finale');
  // même combo sur un OSC déjà pane/fixed (rsi-like) : même résolution
  const r2 = applyOverride(presentationFor(osc(0, 100)), { placement: 'pane', scale: 'shared' });
  assert.equal(r2.pres.mode, 'pane');
  assert.equal(r2.pres.scale.t, 'auto');
  assert.equal(r2.warnScale, true);
  // MUTANT-BITE : une variante qui calculerait warnScale APRÈS la garde finale (sur l'état
  // RÉSOLU) le manquerait ici puisque scale.t final = 'auto' ≠ 'shared-price'.
  const mutantWarnScaleFromFinalState = (base, ov) => applyOverride(base, ov).pres.scale.t === 'shared-price';
  assert.notEqual(r.warnScale, mutantWarnScaleFromFinalState(presentationFor(LEVEL), { placement: 'pane', scale: 'shared' }), 'mutant post-résolution séparé (aurait dit false)');
  // contrôle : overlay+shared (déjà couvert isolément par un test existant) reste cohérent en combo explicite
  const r3 = applyOverride(presentationFor(LEVEL), { placement: 'overlay', scale: 'shared' });
  assert.equal(r3.pres.mode, 'overlay');
  assert.equal(r3.pres.scale.t, 'shared-price');
  assert.equal(r3.warnScale, true);
});

test('presentation-spec invariants — programme composite réel (7 statements, opMeta∘override∘record-éclaté) : #sinks = #statements, kinds hétérogènes → présentation exacte, bout-en-bout déterministe', () => {
  const D = mkData(90, 23);
  const src = 'plot sma(close, 14)\nplot rsi(close, 14) { guides: [80, 20] }\nplot momentum(close, 14)\nplot obv()\nplot superTrend()\nmark close cross_up open\nfill open .. close';
  const { dag } = pipe(src, D);
  // #sinks = #statements de présentation (1 sink par plot/mark/fill — invariant §3.2.6, chaque
  // statement produit EXACTEMENT un sink même quand il éclate en plusieurs colonnes/record)
  assert.equal(dag.sinks.length, 7, '7 statements → 7 sinks (1:1, indépendamment du nombre de colonnes par sink)');

  // dérive la présentation RÉELLE d'un sink comme le ferait le host consommateur (§3.2.6 :
  // registry := merge(reg(κ), opMeta(e)), puis applyOverride du bloc authoré)
  const presOf = (sink, col) => {
    const opName = sink.opNames?.[col] ?? null;
    const base = presentationFor(sink.kinds[col], opName ? OP_META[opName] : undefined);
    return applyOverride(base, sink.present).pres;
  };

  const [sma, rsi, mom, obv, st, mk, fl] = dag.sinks;

  // overlay (prix) : sma partage l'axe prix
  assert.deepEqual([presOf(sma, 0).mode, presOf(sma, 0).cssClass], ['overlay', 'flux-price']);
  assert.equal(presOf(sma, 0).a11y, 'série de prix, tracée sur l’axe des prix partagé');

  // pane fixed + opMeta(rsi) ∪ guides authorées ; le DOMAINE de l'échelle reste celui du kind
  const rp = presOf(rsi, 0);
  assert.deepEqual(rp.scale, { t: 'fixed', lo: 0, hi: 100 }, 'échelle fixe 0..100 — domaine documenté du kind');
  assert.deepEqual(rp.refLines, [20, 30, 50, 70, 80], 'kind-défaut [50] ∪ opMeta rsi [30,70] ∪ guides authorées [20,80], triées dédupliquées');
  assert.equal(rp.cssClass, 'flux-osc');

  // pane sym0 (level) : momentum — PAS le même type d'échelle que le volume (mutant plausible :
  // confondre deux dims "écart" auto-échelle)
  assert.deepEqual([presOf(mom, 0).mode, presOf(mom, 0).scale.t, presOf(mom, 0).cssClass], ['pane', 'sym0', 'flux-level']);
  assert.equal(presOf(mom, 0).a11y, 'écart de prix, pane centré sur zéro');
  assert.notEqual(presOf(mom, 0).scale.t, 'signed-auto', 'mutant level→signed-auto (confondu avec volume) séparé');

  // pane signed-auto (volume) : obv
  assert.deepEqual([presOf(obv, 0).mode, presOf(obv, 0).scale.t, presOf(obv, 0).cssClass], ['pane', 'signed-auto', 'flux-volume']);
  assert.notEqual(presOf(obv, 0).scale.t, 'sym0', 'mutant volume→sym0 (confondu avec level) séparé');

  // superTrend = record ÉCLATÉ {st: price, dir: dir} → 2 colonnes, 2 présentations DISTINCTES
  // dans le MÊME sink (overlay ET colorbars cohabitent sans se contaminer l'une l'autre)
  assert.deepEqual(st.names, ['st', 'dir']);
  assert.deepEqual([presOf(st, 0).mode, presOf(st, 0).cssClass], ['overlay', 'flux-price']);
  assert.deepEqual([presOf(st, 1).mode, presOf(st, 1).cssClass], ['colorbars', 'flux-dir']);
  assert.equal(presOf(st, 1).a11y, 'direction discrète (−1, 0, +1)');
  assert.notEqual(presOf(st, 0).a11y, presOf(st, 1).a11y, 'les 2 colonnes du même sink NE PARTAGENT PAS leur a11y (pas de duplication inter-champ)');

  // marks (signal) : mark
  assert.deepEqual([presOf(mk, 0).mode, presOf(mk, 0).cssClass], ['marks', 'flux-signal']);

  // fill : 2 colonnes overlay (même rôle que sma, mais sink DISTINCT)
  assert.deepEqual([presOf(fl, 0).mode, presOf(fl, 1).mode], ['overlay', 'overlay']);

  // domaine de l'échelle FIXE jamais étiré par des guides hors-borne (mutant plausible : élargir
  // l'axe pour « englober » les refLines demandées) — le domaine reste celui du KIND, verrouillé ;
  // seules les refLines, elles, portent les valeurs hors-domaine (cosmétique ≠ domaine).
  const { dag: dagOOB } = pipe('plot rsi(close, 14) { guides: [110, -10] }', D);
  const oob = presOf(dagOOB.sinks[0], 0);
  assert.deepEqual(oob.scale, { t: 'fixed', lo: 0, hi: 100 }, 'guides hors [0,100] ne changent PAS le domaine de l’échelle');
  assert.deepEqual(oob.refLines, [-10, 30, 50, 70, 110], 'mais les refLines hors-domaine sont bien portées (cosmétique)');

  // déterminisme bout-en-bout : re-parser/re-lower/re-run la MÊME source ⇒ présentations dérivées
  // BYTE-identiques (aucun état caché entre deux pipelines indépendants — cf. test OP_META ci-dessus)
  const { dag: dag2 } = pipe(src, D);
  for (let i = 0; i < dag.sinks.length; i++) {
    for (let c = 0; c < dag.sinks[i].kinds.length; c++) {
      assert.deepEqual(presOf(dag2.sinks[i], c), presOf(dag.sinks[i], c), `sink ${i} col ${c} déterministe entre 2 pipelines indépendants`);
    }
  }
});

test('A14 (units §6) — la présentation d’une mesure LIT le tag (pane num, descriptif au symbole)', () => {
  const pm = presentationFor(measNum(measTagOf('km')));
  assert.equal(pm.mode, 'pane');
  assert.deepEqual(pm.scale, { t: 'auto' });
  assert.equal(pm.cssClass, 'flux-num');
  assert.match(pm.a11y, /mesure en km/, 'l’étiquette lit le tag (précédent display §6.5)');
  const pt = presentationFor(measNum(measTagOf('C', 'point')));
  assert.match(pt.a11y, /mesure en °C·point/);
  const bare = presentationFor({ k: 'num' });
  assert.match(bare.a11y, /sans dimension/, 'num nu inchangé');
});

// ── U-D1.a : l'ÉTIQUETTE D'AXE lue au tag (units §6 « Axis/legend labeling reads the tag ») ──

test('U-D1.a — `unit` porte la map d’unités, SANS le bit point|delta (l’a11y, elle, le garde)', () => {
  assert.equal(presentationFor(measNum(measTagOf('km'))).unit, 'km');
  // le bit est un fait de TYPE, pas une unité : l'axe d'un relevé °C et celui d'un écart °C
  // portent tous deux « °C » (l'unité d'une différence en Celsius EST le degré Celsius).
  const pt = presentationFor(measNum(measTagOf('C', 'point')));
  const dl = presentationFor(measNum(measTagOf('C', 'delta')));
  assert.equal(pt.unit, '°C', 'un POINT s’étiquette °C (pas °C·point)');
  assert.equal(dl.unit, '°C', 'un DELTA s’étiquette °C aussi — même axe');
  assert.match(pt.a11y, /°C·point/, 'le descripteur a11y GARDE le bit (descripteur de type)');
  assert.match(dl.a11y, /°C·delta/);
  // un composite garde sa forme d'affichage (numérateur avant dénominateur, exposants).
  assert.equal(presentationFor(measNum({ units: [{ sym: 'm', exp: 1 }, { sym: 's', exp: -1 }] })).unit, 'm·s⁻¹');
});

test('U-D1.a — `unit` est ABSENTE hors mesure : tout kind non-taggé reste byte-identique (I7)', () => {
  for (const [name, k] of [['num nu', NUM], ['price', PRICE], ['level', LEVEL], ['volume', VOLUME],
    ['pv', PV], ['ratio', RATIO], ['osc', osc(0, 100)], ['signal', SIGNAL], ['dir', DIR],
    ['quantity', QUANTITY], ['lit', LIT], ['angle', ANGLE], ['barspan', BARSPAN]]) {
    const p = presentationFor(k);
    assert.equal(p.unit, null, `${name} : aucune unité nommée`);
    assert.equal(p.unitMixed, false, `${name} : jamais mixte`);
  }
});

test('U-D1.a — l’invariant `unitMixed ⇒ unit === null` tient sur toute la table', () => {
  for (const k of [NUM, PRICE, LEVEL, VOLUME, PV, SLOPE, RATIO, SIGNAL, DIR, QUANTITY, LIT,
    TOP, BOT, STRING, COLOR, CLOCK, UI, DEPTH, TIME, DURATION, BARINDEX, ANGLE, BARSPAN,
    osc(0, 100), OSC_FULL, measNum(measTagOf('km')), measNum(measTagOf('C', 'point'))]) {
    const p = presentationFor(k);
    if (p.unitMixed) assert.equal(p.unit, null, 'un axe mixte n’a AUCUN symbole honnête');
  }
});

test('U-D1.a — une mesure FORCÉE sur l’axe des prix cesse de l’étiqueter (la condition warnScale)', () => {
  const km = presentationFor(measNum(measTagOf('km')));
  assert.equal(km.unit, 'km');
  const forced = applyOverride(km, { scale: 'shared' });
  assert.equal(forced.warnScale, true, 'forcer une mesure sur l’axe prix avertit déjà (§3.2.6 règle 6)');
  assert.equal(forced.pres.unit, null, 'et l’axe des PRIX ne se met JAMAIS à lire « km »');
  // les overrides qui laissent la série sur SON axe gardent l'unité
  assert.equal(applyOverride(km, { scale: 'own' }).pres.unit, 'km', 'axe propre : unité gardée');
  assert.equal(applyOverride(km, { placement: 'overlay' }).pres.unit, 'km', 'axe secondaire : unité gardée');
  assert.equal(applyOverride(km, { title: 'Distance' }).pres.unit, 'km', 'cosmétique : unité gardée');
  // un PRICE est shared-price PAR NATURE : aucun warnScale, rien à effacer (garde A9 pour U-D1.b)
  assert.equal(applyOverride(presentationFor(PRICE), { scale: 'shared' }).warnScale, false);
});

// ── U-D1.b : le producteur A9 sur le MÊME champ (display §6.5 — l'identité d'instrument) ──

const at = (base, quote) => ({ base, quote });

test('U-D1.b — la QUOTE est l’unité de l’axe des prix ; le VOLUME s’étiquette en BASE (§6.5 pt 1)', () => {
  assert.equal(presentationFor({ ...PRICE, asset: at('BTC', 'USD') }).unit, 'USD');
  assert.equal(presentationFor({ ...LEVEL, asset: at('BTC', 'EUR') }).unit, 'EUR', 'un écart de prix garde la quote');
  assert.equal(presentationFor({ ...PV, asset: at('BTC', 'USD') }).unit, 'USD', 'pv/money : base droppée, quote survit');
  // « un pane de volume est étiqueté en BASE (coins/actions), JAMAIS en devise »
  assert.equal(presentationFor({ ...VOLUME, asset: at('BTC', 'USD') }).unit, 'BTC');
  // liste ÉNUMÉRÉE : rien au-delà. Un slope (P·I⁻¹) n'a pas d'unité nommée.
  assert.equal(presentationFor({ ...SLOPE, asset: at('BTC', 'USD') }).unit, null);
});

test('U-D1.b — les SENTINELLES ne s’affichent jamais : un programme mono-actif reste byte-identique (I7)', () => {
  // `#baseccy`/`#primary` = l'actif/devise IMPLICITE du chart, pas un symbole hôte réel
  assert.equal(presentationFor({ ...PRICE, asset: at('BTC', '#baseccy') }).unit, null, 'series("BTC") → aucune étiquette');
  assert.equal(presentationFor({ ...VOLUME, asset: at('#primary', 'USD') }).unit, null);
  assert.equal(presentationFor(PRICE).unit, null, 'tag ABSENT (primaire implicite) → aucune étiquette');
  // et aucun de ces cas n'est « mixte »
  for (const k of [{ ...PRICE, asset: at('BTC', '#baseccy') }, { ...VOLUME, asset: at('#primary', 'USD') }, PRICE]) {
    assert.equal(presentationFor(k).unitMixed, false);
  }
});

test('U-D1.b — ⊤quote = MIXTE, mais un tag tout-⊤ est un FRAGMENT, pas un élargissement (R71)', () => {
  // quote élargie sur un tag d'actif RÉEL : co-tracé multi-devises → avertissement (§6.5 pt 3)
  const w = presentationFor({ ...PRICE, asset: at('BTC', null) });
  assert.equal(w.unitMixed, true, 'price[BTC,⊤quote] : l’axe est mixte');
  assert.equal(w.unit, null, 'et ne porte aucun symbole (l’invariant)');
  assert.equal(presentationFor({ ...VOLUME, asset: at(null, 'USD') }).unitMixed, true, '⊤base sur un tag réel');
  // tag tout-⊤/sentinelle = FRAGMENT de l'implicite du chart (R71) — PAS un mélange de devises
  const frag = presentationFor({ ...PRICE, asset: at(null, null) });
  assert.equal(frag.unitMixed, false, 'un fragment R71 n’est pas un axe mixte');
  assert.equal(frag.unit, null);
});

test('U-D1.b — `fx[Q1/Q2]` s’étiquette comme un TAUX, jamais comme un prix (§6.5 pt 5)', () => {
  assert.equal(presentationFor({ k: 'ratio', fx: { num: 'USD', den: 'EUR' } }).unit, 'USD/EUR', 'la paire est ORDONNÉE');
  assert.equal(presentationFor({ k: 'ratio', fx: { num: 'EUR', den: 'USD' } }).unit, 'EUR/USD', 'directionnel : l’inverse diffère');
  // une composante sentinelle nomme la devise implicite, pas une paire réelle (garde I7)
  assert.equal(presentationFor({ k: 'ratio', fx: { num: 'USD', den: '#baseccy' } }).unit, null);
  assert.equal(presentationFor(RATIO).unit, null, 'un ratio NU n’a pas d’unité');
});

test('U-D1.a — un `vec` de mesures HÉRITE l’unité de son élément (patron « hérite κ »)', () => {
  const v = presentationFor(vec(measNum(measTagOf('km')), 4));
  assert.equal(v.unit, 'km', 'l’unité ride le composite comme le reste de la présentation');
  assert.equal(v.cssClass, 'flux-vec');
});
