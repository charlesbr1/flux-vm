// src/flux/lang/color.test.mjs — #14b étape A : la sorte color a un RUNTIME.
// up/down/neutral lowerés en consts (u32-en-f64) ⇒ `if cond then c1 else c2` (select f64
// existant) CALCULE une colonne couleur, IDENTIQUE interp≡wasm (gate I7).
import test from 'node:test';
import assert from 'node:assert/strict';

import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';
import { toDisplaySinks } from './sink-f32.ts';
import { COLOR_CONSTS, oklabMix, rgb, rgba, hsl, withAlpha, lighten, darken, channel, clamp8 } from './color-value.ts';
// testkit partagé (RETROFIT) : le 3ᵉ moteur (interp-live.ts, INDÉPENDANT du handle live du wasm
// gate.liveChecked) + les datasets hostiles seedés — cf. audit "« live » = non-vacuité, pas 3ᵉ moteur".
import { mkWalk, hostileDatasets, runRawOn, runLiveOn, runWasmOn, assertRawColBytes } from '../../../tests/flux-lawkit.mjs';

function mkData(n) {
  const f = () => new Float64Array(n);
  const open = f(), high = f(), low = f(), close = f(), volume = f(), time = f();
  let px = 100;
  for (let i = 0; i < n; i++) {
    open[i] = px; px += i % 3 === 0 ? 2 : -1.5; close[i] = px;
    high[i] = Math.max(open[i], close[i]) + 1; low[i] = Math.min(open[i], close[i]) - 1;
    volume[i] = 1000; time[i] = 1700000000 + i * 3600;
  }
  return { time, open, high, low, close, volume };
}
function pipe(src) {
  const parsed = parseFlux(src);
  assert.deepEqual(parsed.errors, [], 'parse: ' + JSON.stringify(parsed.errors));
  const prog = lowerProgram(src, parsed.tree);
  const inf = inferProgram(prog);
  assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], 'infer: ' + JSON.stringify(inf.diagnostics));
  const res = lowerToDag(prog, inf);
  assert.equal(res.unsupported.length, 0, 'unsupported: ' + JSON.stringify(res.unsupported));
  assert.ok(res.dag, 'dag');
  return res.dag;
}
const u32 = (v) => v >>> 0;

test('étape A — up/down/neutral lowerés en consts couleur (u32) ; PAS unsupported', () => {
  const dag = pipe('color bars: if close > open then up else down');
  const consts = dag.nodes.filter((n) => n.o.op === 'const').map((n) => u32(n.o.v));
  assert.ok(consts.includes(COLOR_CONSTS.up), 'up const présent');
  assert.ok(consts.includes(COLOR_CONSTS.down), 'down const présent');
  const sel = dag.nodes.find((n) => n.o.op === 'select');
  assert.ok(sel, 'plan couleur = un select');
  assert.equal(dag.sinks[0].s, 'colorBars');
  assert.equal(dag.sinks[0].kinds[0].k, 'color', 'sink kindé color');
});

test('étape A — la colonne couleur = up/down sélectionnés par la condition', () => {
  const dag = pipe('color bars: if close > open then up else down');
  const data = mkData(40);
  const run = runDag(dag, data);
  assert.ok(run.ok);
  const col = run.sinks[0].columns[0];
  for (let i = 0; i < data.close.length; i++) {
    const want = data.close[i] > data.open[i] ? COLOR_CONSTS.up : COLOR_CONSTS.down;
    assert.equal(u32(col[i]), want, `barre ${i}`);
  }
  assert.deepEqual([...new Set([...col].map(u32))].sort(), [COLOR_CONSTS.up, COLOR_CONSTS.down].sort());
});

test('étape A — neutral (dir==0) + une constante nue tracent aussi', () => {
  const dag = pipe('color bars: if close > open then up else neutral');
  const run = runDag(dag, mkData(30));
  assert.ok(run.ok);
  const vals = new Set([...run.sinks[0].columns[0]].map(u32));
  assert.ok(vals.has(COLOR_CONSTS.neutral), 'neutral tracé');
  assert.ok(vals.has(COLOR_CONSTS.up));
});

test('étape A — color == color → signal au RUNTIME (bit-égalité)', () => {
  const dag = pipe('c = if close > open then up else down\ncolor bars: c == up');
  const run = runDag(dag, mkData(24));
  assert.ok(run.ok);
  const data = mkData(24);
  const col = run.sinks[0].columns[0];
  for (let i = 0; i < 24; i++) assert.equal(col[i], data.close[i] > data.open[i] ? 1 : 0, `== barre ${i}`);
});

test('étape D — colonne couleur sérialisée en Uint32Array LOSSLESS (na → 0 transparent)', () => {
  // else = na ⇒ les barres non-haussières portent une couleur na
  const dag = pipe('color bars: if close > open then up else na');
  const data = mkData(20);
  const run = runDag(dag, data);
  assert.ok(run.ok);
  const ds = toDisplaySinks(run);
  const col = ds[0].columns[0];
  assert.ok(col instanceof Uint32Array, 'canal couleur = Uint32Array (jamais f32 tronqué)');
  for (let i = 0; i < data.close.length; i++) {
    if (data.close[i] > data.open[i]) assert.equal(col[i], COLOR_CONSTS.up, `bar ${i} up`);
    else assert.equal(col[i], 0, `bar ${i} : couleur na ⇒ u32 0 (transparent)`);
  }
});

test('étape D — down (0xDB4B68FF > 2³¹) préservé EXACT (un f32 l’aurait tronqué)', () => {
  const run = runDag(pipe('color bars: if open > close then down else up'), mkData(16));
  const col = toDisplaySinks(run)[0].columns[0];
  assert.ok([...col].includes(COLOR_CONSTS.down), 'down u32 exact survit à la sérialisation');
  assert.ok([...col].every((v) => v === COLOR_CONSTS.up || v === COLOR_CONSTS.down));
  // RETROFIT — MORD mécanisé de « un f32 l'aurait tronqué » : Math.fround (mutant f32) CORROMPT
  // down (au-delà de 2²⁴, un f32 perd des bits de mantisse) ; la colonne réelle (Uint32Array,
  // asserts ci-dessus) ne contient JAMAIS la valeur f32-tronquée — sépare d'une régression f32.
  assert.notEqual(Math.fround(COLOR_CONSTS.down), COLOR_CONSTS.down, 'mutant f32 : down serait corrompu (0xdb4b6900 ≠ 0xdb4b68ff)');
  assert.ok(![...col].includes(Math.fround(COLOR_CONSTS.down)), 'un stockage f32 aurait produit 0xdb4b6900 dans la colonne — absent ici');
});

test('étape B — ctors couleur à args littéraux CONST-FOLDÉS (un const u32), pas unsupported', () => {
  const dag = pipe('color bars: if close > open then rgb(255, 0, 0) else hex("#00f")');
  const consts = dag.nodes.filter((n) => n.o.op === 'const').map((n) => u32(n.o.v));
  assert.ok(consts.includes(0xff0000ff), 'rgb(255,0,0) folded');
  assert.ok(consts.includes(0x0000ffff), 'hex("#00f") folded');
  const run = runDag(dag, mkData(20));
  const vals = new Set([...run.sinks[0].columns[0]].map(u32));
  assert.ok(vals.has(0xff0000ff) && vals.has(0x0000ffff));
});

test('étape B — hsl/withAlpha folded ; hex invalide → na (couleur absente)', () => {
  const dag = pipe('color bars: if close > open then hsl(120, 1, 0.5) else withAlpha(down, 0.5)');
  const consts = dag.nodes.filter((n) => n.o.op === 'const').map((n) => u32(n.o.v));
  assert.ok(consts.includes(0x00ff00ff), 'hsl vert');
  assert.ok(consts.includes(0xdb4b6880), 'withAlpha(down, .5)');
  // hex invalide ⇒ const na ; toDisplaySinks → 0 (transparent)
  const col = toDisplaySinks(runDag(pipe('color bars: if close > open then hex("nope") else up'), mkData(12)))[0].columns[0];
  assert.ok([...col].includes(0), 'hex invalide → na → u32 0');
});

test('étape C — construction DYNAMIQUE (rgb/rgba/withAlpha/hsl à canaux CALCULÉS) ≡ fonction TS + gate I7', () => {
  const run1 = (src, inputs) => {
    const dag = pipe(src);
    const ids = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
    return u32(runDag(dag, mkData(8), new Map(ids.map((id, k) => [id, inputs[k]]))).sinks[0].columns[0][0]);
  };
  // rgb/rgba/withAlpha : le sous-graphe MIROITE la fonction TS (endpoints, clamp de canal)
  assert.equal(run1('color bars: rgb(input(128), input(64), input(200))', [128, 64, 200]), u32(rgb(128, 64, 200)));
  // clamp canaux hors [0,255] : canal négatif via input(-5) littéral (défaut négatif désormais supporté)
  assert.equal(run1('color bars: rgb(input(300), input(-5), input(128))', [300, -5, 128]), u32(rgb(300, -5, 128)), 'clamp canaux hors [0,255]');
  assert.equal(run1('color bars: rgba(input(255), input(0), input(0), input(0.5))', [255, 0, 0, 0.5]), u32(rgba(255, 0, 0, 0.5)));
  assert.equal(run1('color bars: withAlpha(up, input(0.5))', [0.5]), u32(withAlpha(COLOR_CONSTS.up, 0.5)));
  // hsl : la roue piecewise ≡ TS — bornes de secteur (0/60/120/180/240/300/360) ET INTÉRIEURS
  // (90/150/210/270/330 avec s=1,l=.5 : c/x/z tous DISTINCTS ⇒ un échange c↔x de n'importe quel
  // secteur est mordu ; aux bornes x∈{0,c}, un échange y serait invisible).
  for (const [h, s, l] of [[120, 1, 0.5], [0, 1, 0.5], [240, 1, 0.5], [30, 0.5, 0.6], [300, 0.8, 0.4], [60, 1, 0.5], [180, 1, 0.5], [360, 1, 0.5],
    [90, 1, 0.5], [150, 1, 0.5], [210, 1, 0.5], [270, 1, 0.5], [330, 1, 0.5],
    // dette P2 (post-T3) : la roue est CONTINUE aux bornes de secteur ⇒ un seuil décalé de
    // +1 ne diverge que sur la bande OUVERTE (k, k+1) — jamais échantillonnée en entiers ;
    // les h MI-BANDE mordent chaque seuil (60/120/180/240/300) sur les 3 chaînes r/g/b
    [60.5, 1, 0.4], [120.5, 1, 0.4], [180.5, 1, 0.4], [240.5, 1, 0.4], [300.5, 1, 0.4]]) {
    assert.equal(run1('color bars: hsl(input(0), input(0), input(0))', [h, s, l]), u32(hsl(h, s, l)), `hsl(${h},${s},${l})`);
  }
  // dette P2 : hsla DYNAMIQUE (la jambe hsla + l'arité ≥4 + argNs[3] n'étaient JAMAIS
  // exercées — miroir TS = withAlpha(hsl(…), a)) ; darken/lighten dynamiques (le signe ±1
  // du L-delta OKLab n'était tenu que par le fold const)
  assert.equal(run1('color bars: hsla(input(0), input(0), input(0), input(0))', [200.5, 0.7, 0.45, 0.5]),
    u32(withAlpha(hsl(200.5, 0.7, 0.45), 0.5)), 'hsla dynamique ≡ withAlpha(hsl)');
  assert.equal(run1('color bars: hsla(input(0), input(0), input(0), input(0))', [90, 1, 0.5, 0]),
    u32(withAlpha(hsl(90, 1, 0.5), 0)), 'hsla alpha 0 exact');
  assert.equal(run1('color bars: darken(up, input(0.3))', [0.3]), u32(darken(COLOR_CONSTS.up, 0.3)), 'darken dynamique ≡ TS');
  assert.equal(run1('color bars: lighten(up, input(0.3))', [0.3]), u32(lighten(COLOR_CONSTS.up, 0.3)), 'lighten dynamique ≡ TS');
  // per-barre : un canal R piloté par la position du close dans la barre (num) ≡ TS chaque barre
  const g = pipe('color bars: rgb((close - low) / (high - low) * 255, 0, 0)');
  const data = mkData(8), col = runDag(g, data).sinks[0].columns[0];
  for (let i = 0; i < 8; i++) assert.equal(u32(col[i]), u32(rgb((data.close[i] - data.low[i]) / (data.high[i] - data.low[i]) * 255, 0, 0)), `rgb par-barre ${i}`);
  // gate I7 (interp≡wasm) + canal DIMENSIONNÉ (close=price) rejeté ErrArg (les canaux sont num)
  const c = compileDagWasm(pipe('color bars: rgb(input(128), input(64), input(200))'), {});
  assert.ok(c.ok && c.mod.gate.liveChecked, 'gate I7 sur la construction dynamique');
  assert.deepEqual(inferProgram(lowerProgram('color bars: rgb(close, 0, 0)', parseFlux('color bars: rgb(close, 0, 0)').tree)).diagnostics.map((d) => d.code), ['ErrArg'], 'canal price rejeté');
});

test('étape C — const-fold mix OKLab (args const → un const OKLab) + gate I7', () => {
  const dag = pipe('color bars: if close > open then mix(up, down, 0.5) else up');
  const want = u32(oklabMix(COLOR_CONSTS.up, COLOR_CONSTS.down, 0.5));
  assert.ok(dag.nodes.filter((n) => n.o.op === 'const').map((n) => u32(n.o.v)).includes(want), 'mix const-foldé en un const OKLab (PAS un sous-graphe)');
  const c = compileDagWasm(dag, {});
  assert.ok(c.ok && c.mod.gate.liveChecked, 'gate I7 sur le const mix');
  // t dimensionné (close = price-point / scalaire = quantity) rejeté par les params raffinés [color,color,num]
  assert.deepEqual(inferProgram(lowerProgram('color bars: mix(up, down, close / 200)', parseFlux('color bars: mix(up, down, close / 200)').tree)).diagnostics.map((d) => d.code), ['ErrArg'], 'mix attend un t sans-dimension');
});

test('étape C-dyn — mix OKLab DYNAMIQUE (sous-graphe) ≡ oklabMix à l’octet + gradient par-barre + gate I7', () => {
  const dag = pipe('color bars: mix(up, down, input(0.5))');
  const inputId = dag.nodes.find((n) => n.o.op === 'input').id;
  for (const t of [0, 0.5, 0.3, 0.8, 1, -1, 2]) { // dont hors [0,1] (clampé) et endpoints exacts
    const run = runDag(dag, mkData(16), new Map([[inputId, t]]));
    assert.equal(u32(run.sinks[0].columns[0][0]), u32(oklabMix(COLOR_CONSTS.up, COLOR_CONSTS.down, t)), `mix dynamique t=${t} ≡ oklabMix (le sous-graphe MIROITE la référence)`);
  }
  // GRADIENT par-barre (t varie) — le vrai usage SOTA ; t sans-dim = level/level (position dans la barre, 0-1)
  const g = pipe('color bars: mix(rgb(0, 0, 255), rgb(255, 0, 0), (close - low) / (high - low))');
  const data = mkData(16), col = runDag(g, data).sinks[0].columns[0];
  for (let i = 0; i < 16; i++) {
    const t = (data.close[i] - data.low[i]) / (data.high[i] - data.low[i]);
    assert.equal(u32(col[i]), u32(oklabMix(0x0000ffff, 0xff0000ff, t)), `gradient barre ${i}`);
  }
  // COINS porteurs : débordement de gamut MORD le retrait du clamp ; tie-paire alpha MORD round half-up
  const ov = pipe('color bars: mix(rgb(0, 255, 0), rgb(0, 0, 255), input(0.25))'); // green→blue @ .25 : R≈−222 pré-clamp
  const ovId = ov.nodes.find((n) => n.o.op === 'input').id;
  assert.equal(u32(runDag(ov, mkData(4), new Map([[ovId, 0.25]])).sinks[0].columns[0][0]), u32(oklabMix(0x00ff00ff, 0x0000ffff, 0.25)), 'gamut hors-bornes clampé ≡ oklabMix (sans clamp, repack corrompu)');
  const tie = pipe('color bars: mix(hex("#00000001"), hex("#000000fc"), input(0.5))'); // alpha 1→252 @ .5 = 126.5
  const tieId = tie.nodes.find((n) => n.o.op === 'input').id;
  assert.equal(u32(runDag(tie, mkData(4), new Map([[tieId, 0.5]])).sinks[0].columns[0][0]) & 255, 126, 'alpha tie 126.5 → ties-to-even 126 (sous-graphe)');
  const c = compileDagWasm(dag, {});
  assert.ok(c.ok && c.mod.gate.liveChecked, 'gate I7 (interp≡wasm) sur le sous-graphe OKLab');
});

test('§3 — fade/lighten/darken : const-fold ≡ TS + DYNAMIQUE (sous-graphe OKLab) ≡ TS à l’octet + gate I7', () => {
  const consts = (src) => pipe(src).nodes.filter((n) => n.o.op === 'const').map((n) => u32(n.o.v));
  // fade = alias de withAlpha (§3) ; lighten/darken = OKLab L± (const-fold perceptuel)
  assert.ok(consts('color bars: fade(up, 0.5)').includes(u32(withAlpha(COLOR_CONSTS.up, 0.5))), 'fade const-foldé = withAlpha');
  assert.ok(consts('color bars: lighten(up, 0.2)').includes(u32(lighten(COLOR_CONSTS.up, 0.2))), 'lighten const OKLab');
  assert.ok(consts('color bars: darken(down, 0.3)').includes(u32(darken(COLOR_CONSTS.down, 0.3))), 'darken const OKLab');
  assert.notEqual(u32(lighten(COLOR_CONSTS.down, 0.2)), COLOR_CONSTS.down, 'lighten éclaircit vraiment');
  assert.notEqual(u32(darken(COLOR_CONSTS.up, 0.2)), COLOR_CONSTS.up, 'darken assombrit vraiment');
  // DYNAMIQUE (canal calculé) : le sous-graphe MIROITE la fonction TS ⇒ ≡ à l'octet (dont clamp L∈[0,1] et alpha∈[0,1])
  const run1 = (src, inp) => { const d = pipe(src); const id = d.nodes.find((n) => n.o.op === 'input').id; return u32(runDag(d, mkData(6), new Map([[id, inp]])).sinks[0].columns[0][0]); };
  for (const amt of [0, 0.1, 0.5, 0.9, 1, -0.5, 1.5]) {
    assert.equal(run1('color bars: fade(up, input(0.5))', amt), u32(withAlpha(COLOR_CONSTS.up, amt)), `fade dyn amt=${amt} (alpha clampé)`);
    assert.equal(run1('color bars: lighten(up, input(0.2))', amt), u32(lighten(COLOR_CONSTS.up, amt)), `lighten dyn amt=${amt} (L clampé)`);
    assert.equal(run1('color bars: darken(down, input(0.3))', amt), u32(darken(COLOR_CONSTS.down, amt)), `darken dyn amt=${amt}`);
  }
  // gradient par-barre + couleur dynamique (darken d'un mix) : composition OKLab profonde
  const g = pipe('color bars: lighten(mix(down, up, (close - low) / (high - low)), 0.1)');
  const data = mkData(8), col = runDag(g, data).sinks[0].columns[0];
  for (let i = 0; i < 8; i++) {
    const t = (data.close[i] - data.low[i]) / (data.high[i] - data.low[i]);
    assert.equal(u32(col[i]), u32(lighten(oklabMix(COLOR_CONSTS.down, COLOR_CONSTS.up, t), 0.1)), `lighten(mix) par-barre ${i}`);
  }
  for (const src of ['color bars: fade(up, input(0.5))', 'color bars: lighten(up, input(0.2))', 'color bars: darken(down, input(0.3))', 'color bars: lighten(mix(down, up, (close - low) / (high - low)), 0.1)']) {
    const c = compileDagWasm(pipe(src), {});
    assert.ok(c.ok && c.mod.gate.liveChecked, `gate I7 ${src}`);
  }
});

test('étape A/B — GATE I7 : les programmes couleur sont IDENTIQUES interp≡wasm à l’octet', () => {
  for (const src of [
    'color bars: if close > open then up else down',
    'color bars: if close > open then up else neutral',
    'c = if high > low then up else down\ncolor bars: c == up',
    'color bars: if close > open then rgb(255, 0, 0) else hex("#00f")',
    'color bars: if close > open then hsl(120, 1, 0.5) else withAlpha(up, 0.5)',
  ]) {
    const c = compileDagWasm(pipe(src), {});
    assert.ok(c.ok, c.ok ? '' : `${src} → ${c.error}`);
    assert.ok(c.mod.gate.liveChecked, 'gate batch+live exécutée sur le canal couleur');
  }
});

// ── #14b étape G : le canal { color: <par-barre> } d'un bloc plot ─────────────────────
// L'expr couleur = un DATAFLOW lowerée en une colonne u32 APPENDUE aux séries du sink plot ;
// `colorIdx` la repère. La colonne ride `deps` ⇒ sérialisation u32 + gate I7 gratuits.
const inferErrs = (src) => {
  const parsed = parseFlux(src);
  assert.deepEqual(parsed.errors, [], 'parse: ' + JSON.stringify(parsed.errors));
  return inferProgram(lowerProgram(src, parsed.tree)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
};

test('étape G — colorIdx repère une colonne couleur u32 par-barre ; les séries restent INTACTES', () => {
  const dag = pipe('hist = close - open\nplot hist { style: histogram, color: if hist > 0 then up else down }');
  const sink = dag.sinks.find((s) => s.s === 'plot');
  assert.equal(sink.deps.length, 2, 'série hist + canal couleur');
  assert.equal(sink.colorIdx, 1, 'le canal couleur = la DERNIÈRE colonne (appendue après les séries)');
  assert.equal(sink.kinds[0].k, 'dim', 'série hist = level (dim)');
  assert.equal(sink.kinds[1].k, 'color', 'canal couleur kindé color');
  const data = mkData(30), ds = toDisplaySinks(runDag(dag, data));
  const ps = ds.find((s) => s.s === 'plot');
  assert.ok(ps.columns[0] instanceof Float32Array, 'la SÉRIE reste f32 (traçable)');
  assert.ok(ps.columns[1] instanceof Uint32Array, 'le CANAL couleur = u32 lossless');
  for (let i = 0; i < data.close.length; i++) {
    const want = data.close[i] - data.open[i] > 0 ? COLOR_CONSTS.up : COLOR_CONSTS.down;
    assert.equal(u32(ps.columns[1][i]), want, `barre ${i} : couleur = if hist>0 then up else down`);
  }
});

test('étape G — type-check du canal : color: attend une expression COULEUR', () => {
  // color est traité comme une prop de dataflow — jamais confondu avec `color bars:` (stmt)
  assert.deepEqual(inferErrs('plot close'), [], 'plot sans color = OK');
  assert.deepEqual(inferErrs('hist = close - open\nplot hist { color: if hist > 0 then up else down }'), [], 'color: <expr color> = OK');
  assert.deepEqual(inferErrs('plot close { color: close }'), ['ErrArg'], 'color: <price> rejeté (les canaux sont color)');
  assert.deepEqual(inferErrs('plot close { color: rsi(close, 14) }'), ['ErrArg'], 'color: <osc> rejeté');
  assert.deepEqual(inferErrs('plot close { color: 30..70 }'), ['ErrArg'], 'color: <range> rejeté (pas une expr)');
});

test('étape G — canal couleur DYNAMIQUE (gradient mix OKLab par-barre) ; gate I7 non-vacuous', () => {
  const dag = pipe('r = (close - low) / (high - low)\nplot close { color: mix(down, up, r) }');
  const sink = dag.sinks.find((s) => s.s === 'plot');
  const data = mkData(24), ds = toDisplaySinks(runDag(dag, data));
  const col = ds.find((s) => s.s === 'plot').columns[sink.colorIdx];
  for (let i = 0; i < data.close.length; i++) {
    const t = (data.close[i] - data.low[i]) / (data.high[i] - data.low[i]);
    assert.equal(u32(col[i]), u32(oklabMix(COLOR_CONSTS.down, COLOR_CONSTS.up, t)), `gradient barre ${i} ≡ oklabMix`);
  }
  const c = compileDagWasm(dag, {}); // le canal couleur ride deps ⇒ la gate le compare comme colonne
  assert.ok(c.ok && c.mod.gate.liveChecked, 'gate I7 (interp≡wasm) sur le canal couleur du plot');
});

test('étape G — GATE I7 : plots avec canal { color: } IDENTIQUES interp≡wasm à l’octet', () => {
  for (const src of [
    'hist = close - open\nplot hist { color: if hist > 0 then up else down }',
    'plot close { color: mix(down, up, (close - low) / (high - low)) }',
    'plot close, open { color: if close > open then rgb(0, 255, 0) else hex("#f00") }',
  ]) {
    const c = compileDagWasm(pipe(src), {});
    assert.ok(c.ok, c.ok ? '' : `${src} → ${c.error}`);
    assert.ok(c.mod.gate.liveChecked, 'gate batch+live sur le canal couleur du plot');
  }
});

test('étape G — byte-identité : un plot SANS canal color n’ajoute rien au sink (colorIdx absent)', () => {
  const dag = pipe('plot close');
  const sink = dag.sinks.find((s) => s.s === 'plot');
  assert.equal(sink.colorIdx, undefined, 'colorIdx undefined');
  assert.ok(!JSON.stringify(sink).includes('colorIdx'), 'colorIdx droppé à la sérialisation (sink byte-identique à avant G)');
});

test('étape G — un canal color STATIQUEMENT na reste u32 (DESIGN §1), jamais f32 (finding revue)', () => {
  // `color: na` a le kind `bot` (na : ∀κ) — on force `color` sur la colonne canal pour que
  // sink-f32 sérialise en Uint32Array (un bot laisserait un f32, incohérent avec §1).
  const dag = pipe('plot close - open { color: na }');
  const sink = dag.sinks.find((s) => s.s === 'plot');
  assert.equal(sink.kinds[sink.colorIdx].k, 'color', 'canal forcé kind color même si l’expr est na (bot)');
  const col = toDisplaySinks(runDag(dag, mkData(12))).find((s) => s.s === 'plot').columns[sink.colorIdx];
  assert.ok(col instanceof Uint32Array, 'colonne u32 (jamais f32 tronqué)');
  assert.ok([...col].every((v) => v === 0), 'toutes les barres na → 0 (transparent)');
});

test('S10.1 (§10) — color: SORT du plot : fill et mark le portent ; le garbage reste rejeté', () => {
  // La garde plot-only de l'étape G est LEVÉE (§10 différé n°3). Ce qu'elle protégeait — un
  // `color:` avalé en silence, ou un `color: 30..70` accepté — reste protégé, par le type-check
  // du canal au lieu de la garde : MÊME code d'erreur, autre message, jamais un silence.
  assert.deepEqual(inferErrs('fill open .. close { color: up }'), [], 'color: sur fill ACCEPTÉ');
  assert.deepEqual(inferErrs('mark close cross_up open { color: up }'), [], 'color: sur mark ACCEPTÉ');
  assert.deepEqual(inferErrs('fill open .. close { color: 30..70 }'), ['ErrArg'], 'garbage color: sur fill toujours rejeté (jamais un no-op muet)');
  assert.deepEqual(inferErrs('mark close cross_up open { color: 30..70 }'), ['ErrArg'], 'garbage color: sur mark toujours rejeté');
  assert.deepEqual(inferErrs('fill open .. close { color: close }'), ['ErrArg'], 'une expr NON-couleur reste rejetée (le canal est type-checké, pas passthrough)');
  assert.deepEqual(inferErrs('fill open .. close { overlay }'), [], 'un fill SANS color: reste intact (pas de sur-rejet)');
});

test('S10.1 (§10) — le canal couleur d’un mark/fill = une colonne u32 APPENDUE ; sans canal, sink byte-identique', () => {
  const D = mkData(12);
  // mark : cond puis couleur ⇒ colorIdx 1 · fill : lo, hi puis couleur ⇒ colorIdx 2.
  // Le mutant qui poserait colorIdx = deps.length − 1 (la DERNIÈRE colonne au lieu de la
  // PROCHAINE) rendrait la cond/le hi comme couleur et la couleur comme série : il meurt ici.
  for (const [src, n, sk] of [
    ['mark close cross_up open { color: if close > open then up else down }', 1, 'mark'],
    ['fill open .. close { color: if close > open then up else down }', 2, 'fill'],
  ]) {
    const dag = pipe(src);
    const sink = dag.sinks.find((s) => s.s === sk);
    assert.equal(sink.colorIdx, n, `${sk} : le canal couleur = la colonne appendue APRÈS les ${n} colonne(s) de données`);
    assert.equal(sink.deps.length, n + 1, `${sk} : une colonne de plus, pas une de moins`);
    assert.equal(sink.kinds[n].k, 'color', `${sk} : la colonne appendue est bien de kind color`);
    const col = toDisplaySinks(runDag(dag, D)).find((s) => s.s === sk).columns[n];
    assert.ok(col instanceof Uint32Array, `${sk} : sérialisée u32 (jamais f32 tronqué — DESIGN §1)`);
    assert.ok([...col].some((v) => v !== 0), `${sk} : la colonne porte de vraies couleurs`);
  }
  // byte-identité : sans canal, aucune trace de colorIdx à la sérialisation (le sink des scripts
  // existants ne bouge pas d'un octet — c'est ce que `colorIdx: undefined` garantit)
  for (const [src, sk] of [['mark close cross_up open', 'mark'], ['fill open .. close', 'fill']]) {
    const sink = pipe(src).sinks.find((s) => s.s === sk);
    assert.equal(sink.colorIdx, undefined, `${sk} sans canal : colorIdx absent`);
    assert.ok(!JSON.stringify(sink).includes('colorIdx'), `${sk} sans canal : sink byte-identique à avant S10`);
  }
});

test('S10.1 (§10) — un canal na sur mark/fill : colonne transparente, jamais un rejet ni un ∞', () => {
  for (const [src, n, sk] of [['mark close cross_up open { color: na }', 1, 'mark'], ['fill open .. close { color: na }', 2, 'fill']]) {
    const dag = pipe(src);
    const sink = dag.sinks.find((s) => s.s === sk);
    assert.equal(sink.kinds[n].k, 'color', `${sk} : canal forcé kind color même si l’expr est na (bot)`);
    const col = toDisplaySinks(runDag(dag, mkData(12))).find((s) => s.s === sk).columns[n];
    assert.ok(col instanceof Uint32Array && [...col].every((v) => v === 0), `${sk} : toutes les barres na → 0 (transparent)`);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════════════════
// RETROFIT — audit gap : « morsures ARGUMENTÉES non exécutées ; lois mix/hsl non systématiques ;
// "live" = non-vacuité, pas 3ᵉ moteur ». Ce bloc (1) MATÉRIALISE mécaniquement les mutants déjà
// ARGUMENTÉS en commentaire ci-dessus (forge-and-detect : on pose la variante plausible-FAUSSE,
// on prouve que le SOUS-GRAPHE DAG réel en diverge — pas juste l'oracle color-value.ts), (2)
// SYSTÉMATISE les lois hsl/mix en matrices data-driven (au lieu d'exemples ponctuels), (3) ajoute
// un VRAI 3ᵉ moteur (interp-live.ts via runLiveOn du testkit) aux comparaisons octet : jusqu'ici
// seule `gate.liveChecked` (le handle live INTERNE au module wasm) était vérifiée non-vacuous —
// jamais comparée à l'octet à un moteur JS indépendant dans ce fichier.
// ═══════════════════════════════════════════════════════════════════════════════════════════

// ── mutants MORD (forge-and-detect mécanique) ──────────────────────────────────────────────

test('color MORD — hsl c↔x : mordu aux degrés INTÉRIEURS ; invisible PRÉCISÉMENT aux bornes x=c (60/180/300)', () => {
  // mutant plausible (copier-coller inversé) : confusion c/x dans CHAQUE secteur. Avec s=1,l=.5,
  // c=1 partout ⇒ x=0 aux multiples PAIRS de 60° (0/120/240/360) et x=c=1 aux multiples IMPAIRS
  // (60/180/300). Le commentaire de l'étape C-dyn argue « aux bornes x∈{0,c}, un échange serait
  // invisible » — VÉRIFIÉ ici plutôt que supposé : ce n'est vrai QUE quand x=c (l'échange
  // (c,x)→(x,c) est alors un no-op) ; aux bornes x=0 (0/120/240/360) l'échange reste VISIBLE
  // (0≠c), donc SEULS 60/180/300 sont le vrai angle mort — les degrés intérieurs (c/x/z tous
  // distincts) restent le test fiable.
  function hslSwapCX(h, s, l) {
    const hh = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (hh < 60) { r = x; g = c; } else if (hh < 120) { r = c; g = x; } else if (hh < 180) { g = x; b = c; } else if (hh < 240) { g = c; b = x; } else if (hh < 300) { r = c; b = x; } else { r = x; b = c; }
    return u32(rgb((r + m) * 255, (g + m) * 255, (b + m) * 255));
  }
  const dag = pipe('color bars: hsl(input(0), input(1), input(2))');
  const ids = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  const run1 = (h, s, l) => u32(runDag(dag, mkData(4), new Map([[ids[0], h], [ids[1], s], [ids[2], l]])).sinks[0].columns[0][0]);
  for (const h of [30, 90, 150, 210, 270, 330]) {
    const got = run1(h, 1, 0.5);
    assert.equal(got, u32(hsl(h, 1, 0.5)), `hsl(${h},1,.5) le sous-graphe reste correct`);
    assert.notEqual(got, hslSwapCX(h, 1, 0.5), `h=${h} intérieur : le mutant c↔x est MORDU (séparé)`);
  }
  for (const h of [60, 180, 300]) {
    const got = run1(h, 1, 0.5);
    assert.equal(got, u32(hsl(h, 1, 0.5)));
    assert.equal(got, hslSwapCX(h, 1, 0.5), `h=${h} borne x=c : le mutant c↔x est INVISIBLE (confirme le commentaire)`);
  }
});

test('color MORD — mix OKLab : débordement de gamut mord le retrait du clamp8 (sous-graphe)', () => {
  // à mix(vert,bleu,.25) le canal R PRÉ-clamp vaut ≈−222 (hors gamut, cf. commentaire étape
  // C-dyn). Réimplémentation locale du pipeline OKLab (mêmes matrices Ottosson que
  // color-value.ts ; Math.pow au lieu de detPow — l'écart qualitatif [34 vs 0] est très
  // supérieur à l'ULP de pow, donc robuste au choix d'implémentation de pow) avec le clamp8
  // final REMPLACÉ par un wrap modulo-256 (mutant plausible : « on a oublié le clamp, il ne
  // reste que le masque &255 de packRGBA »).
  function srgbToLinear(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function linearToSrgbWrap(c) { const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; const r = Math.round(v * 255); return ((r % 256) + 256) % 256; }
  function cbrt(x) { return x < 0 ? -Math.pow(-x, 1 / 3) : Math.pow(x, 1 / 3); }
  function linearToOklab(r, g, b) {
    const l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function oklabToLinear(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b, m_ = L - 0.1055613458 * a - 0.0638541728 * b, s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    return [4.0767416621 * l_ ** 3 - 3.3077115913 * m_ ** 3 + 0.2309699292 * s_ ** 3, -1.2684380046 * l_ ** 3 + 2.6097574011 * m_ ** 3 - 0.3413193965 * s_ ** 3, -0.0041960863 * l_ ** 3 - 0.7034186147 * m_ ** 3 + 1.7076147010 * s_ ** 3];
  }
  function mixWrapMutant(ca, cb, t) {
    const tt = Math.min(1, Math.max(0, t));
    const A = linearToOklab(srgbToLinear(channel(ca, 3) / 255), srgbToLinear(channel(ca, 2) / 255), srgbToLinear(channel(ca, 1) / 255));
    const B = linearToOklab(srgbToLinear(channel(cb, 3) / 255), srgbToLinear(channel(cb, 2) / 255), srgbToLinear(channel(cb, 1) / 255));
    const lin = oklabToLinear(A[0] + tt * (B[0] - A[0]), A[1] + tt * (B[1] - A[1]), A[2] + tt * (B[2] - A[2]));
    const alpha = clamp8(channel(ca, 0) + tt * (channel(cb, 0) - channel(ca, 0)));
    return linearToSrgbWrap(lin[0]) * 0x1000000 + linearToSrgbWrap(lin[1]) * 0x10000 + linearToSrgbWrap(lin[2]) * 0x100 + alpha;
  }
  const dag = pipe('color bars: mix(rgb(0, 255, 0), rgb(0, 0, 255), input(0))');
  const id = dag.nodes.find((n) => n.o.op === 'input').id;
  const got = u32(runDag(dag, mkData(4), new Map([[id, 0.25]])).sinks[0].columns[0][0]);
  const mutant = u32(mixWrapMutant(rgb(0, 255, 0), rgb(0, 0, 255), 0.25));
  assert.equal(got, u32(oklabMix(rgb(0, 255, 0), rgb(0, 0, 255), 0.25)), 'byte-lock : le sous-graphe ≡ oklabMix');
  assert.equal(channel(got, 3), 0, 'R réel SATURÉ à 0 (hors-gamut, clamp8)');
  assert.equal(channel(mutant, 3), 34, 'R mutant WRAP à 34 (=−222 mod 256) — documente le débordement pré-clamp');
  assert.notEqual(got, mutant, 'mutant sans-clamp MORDU : le sous-graphe (clampé) diverge du wrap modulo-256');
});

test('color MORD — mix OKLab : tie alpha 126.5 mord round half-up (sous-graphe)', () => {
  // hex("#00000001")=alpha 1, hex("#000000fc")=alpha 252 ; à t=.5 l'alpha lerp = 126.5 (tie EXACT).
  const dag = pipe('color bars: mix(hex("#00000001"), hex("#000000fc"), input(0))');
  const id = dag.nodes.find((n) => n.o.op === 'input').id;
  const got = u32(runDag(dag, mkData(4), new Map([[id, 0.5]])).sinks[0].columns[0][0]) & 255;
  const halfUp = (x) => Math.min(255, Math.max(0, Math.round(x))); // mutant : Math.round arrondit .5 vers +∞ (half-up), pas ties-to-even
  assert.equal(got, 126, 'byte-lock : ties-to-even (le sous-graphe MF round ≡ WASM nearest)');
  assert.equal(halfUp(126.5), 127, 'documente le mutant : JS Math.round(126.5)=127 (half-up)');
  assert.notEqual(got, halfUp(126.5), 'mutant half-up MORDU : 127 ≠ 126');
});

test('color MORD — rgb dynamique : clamp canal mord le wrap modulo-256 (canaux hors [0,255])', () => {
  const dag = pipe('color bars: rgb(input(0), input(1), input(2))');
  const ids = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  const got = u32(runDag(dag, mkData(4), new Map([[ids[0], 300], [ids[1], -5], [ids[2], 128]])).sinks[0].columns[0][0]);
  const wrapByte = (x) => { const r = Math.round(x); return ((r % 256) + 256) % 256; }; // mutant : wrap au lieu de saturer
  assert.equal(got, u32(rgb(300, -5, 128)), 'byte-lock : le sous-graphe SATURE (clamp8) comme rgb() TS');
  assert.equal(channel(got, 3), 255, 'R saturé à 255 (300 hors-borne)');
  assert.equal(channel(got, 2), 0, 'G saturé à 0 (-5 hors-borne)');
  assert.notEqual(channel(got, 3), wrapByte(300), `mutant wrap MORDU sur R : wrap(300)=${wrapByte(300)} ≠ 255`);
  assert.notEqual(channel(got, 2), wrapByte(-5), `mutant wrap MORDU sur G : wrap(-5)=${wrapByte(-5)} ≠ 0`);
});

// ── LOIS systématiques (matrices data-driven, remplacent les exemples ponctuels) ────────────

test('color LOI — hsl roue : grille hue×sat×lum (900 combos) byte-exacte via le sous-graphe + périodicité + achromatie', () => {
  const dag = pipe('color bars: hsl(input(0), input(1), input(2))');
  const ids = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  const data = mkData(4);
  const run1 = (h, s, l) => u32(runDag(dag, data, new Map([[ids[0], h], [ids[1], s], [ids[2], l]])).sinks[0].columns[0][0]);
  let n = 0;
  for (let h = 0; h < 360; h += 10) for (const s of [0, 0.25, 0.5, 0.75, 1]) for (const l of [0, 0.25, 0.5, 0.75, 1]) {
    assert.equal(run1(h, s, l), u32(hsl(h, s, l)), `hsl(${h},${s},${l})`);
    n++;
  }
  assert.equal(n, 900, 'grille 36 hues × 5 sat × 5 lum, byte-exacte');
  // LOI périodicité MÉTAMORPHIQUE via le SOUS-GRAPHE (pas seulement l'oracle TS) : hsl(h) ≡ hsl(h±360)
  for (const h of [0, 17, 60, 123, 240, 359]) for (const s of [0.3, 1]) for (const l of [0.2, 0.5, 0.8]) {
    const base = run1(h, s, l);
    assert.equal(run1(h + 360, s, l), base, `sous-graphe périodicité h+360 (h=${h})`);
    assert.equal(run1(h - 360, s, l), base, `sous-graphe périodicité h-360 (h=${h})`);
  }
  // LOI achromatie via le SOUS-GRAPHE : s=0 ⇒ indépendant de h
  for (const l of [0, 0.25, 0.5, 0.75, 1]) {
    const gray = run1(0, 0, l);
    for (const h of [37, 90, 180, 271, 359]) assert.equal(run1(h, 0, l), gray, `sous-graphe achromatie l=${l} h=${h}`);
  }
});

test('color LOI — mix OKLab : grille couleur×couleur×t (448 combos) byte-exacte via le sous-graphe + endpoints stricts', () => {
  const dag = pipe('color bars: mix(rgb(input(0), input(1), input(2)), rgb(input(3), input(4), input(5)), input(6))');
  const ids = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  const data = mkData(4);
  const run1 = (r1, g1, b1, r2, g2, b2, t) => u32(runDag(dag, data, new Map([[ids[0], r1], [ids[1], g1], [ids[2], b1], [ids[3], r2], [ids[4], g2], [ids[5], b2], [ids[6], t]])).sinks[0].columns[0][0]);
  const COLORS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [31, 182, 141], [219, 75, 104], [0, 0, 0], [255, 255, 255], [128, 128, 128]];
  const TS = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];
  let n = 0;
  for (const [r1, g1, b1] of COLORS) for (const [r2, g2, b2] of COLORS) for (const t of TS) {
    assert.equal(run1(r1, g1, b1, r2, g2, b2, t), u32(oklabMix(rgb(r1, g1, b1), rgb(r2, g2, b2), t)), `mix((${r1},${g1},${b1}),(${r2},${g2},${b2}),${t})`);
    n++;
  }
  assert.equal(n, 448, 'grille 8×8 couleurs × 7 t, byte-exacte');
  // endpoints STRICTS via le SOUS-GRAPHE (pas seulement « ≡ oracle ») : mix(a,b,0)==a, mix(a,b,1)==b à l'octet
  for (const [r1, g1, b1] of COLORS) for (const [r2, g2, b2] of COLORS) {
    assert.equal(run1(r1, g1, b1, r2, g2, b2, 0), u32(rgb(r1, g1, b1)), 't=0 EXACT = a');
    assert.equal(run1(r1, g1, b1, r2, g2, b2, 1), u32(rgb(r2, g2, b2)), 't=1 EXACT = b');
  }
});

test('color LOI — mix OKLab : monotonie du dégradé via le sous-graphe (paires ÉTABLIES EMPIRIQUEMENT ; rouge→bleu est un CONTRE-EXEMPLE exclu)', () => {
  // Le dégradé OKLab N'EST PAS monotone en général (lerp linéaire en L,a,b puis cube+matrice :
  // une somme de termes monotones de signes opposés PEUT avoir un extremum interne) — même
  // méthode que testkit SCALE_EQUI/SCALE_INV (« ÉTABLIES EMPIRIQUEMENT », pas supposées) : on
  // VÉRIFIE la loi sur un corpus de paires, et on PROUVE (scan, pas affirmation) qu'elle ne
  // généralise pas à rouge→bleu avant de l'exclure.
  const dag = pipe('color bars: mix(rgb(input(0), input(1), input(2)), rgb(input(3), input(4), input(5)), input(6))');
  const ids = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  const data = mkData(4);
  const run1 = (ca, cb, t) => u32(runDag(dag, data, new Map([[ids[0], channel(ca, 3)], [ids[1], channel(ca, 2)], [ids[2], channel(ca, 1)], [ids[3], channel(cb, 3)], [ids[4], channel(cb, 2)], [ids[5], channel(cb, 1)], [ids[6], t]])).sinks[0].columns[0][0]);
  const PAIRS = [
    ['up→down', COLOR_CONSTS.up, COLOR_CONSTS.down], ['down→up', COLOR_CONSTS.down, COLOR_CONSTS.up],
    ['red→green', rgb(255, 0, 0), rgb(0, 255, 0)], ['green→blue', rgb(0, 255, 0), rgb(0, 0, 255)],
    ['black→white', rgb(0, 0, 0), rgb(255, 255, 255)], ['up→neutral', COLOR_CONSTS.up, COLOR_CONSTS.neutral],
    ['neutral→down', COLOR_CONSTS.neutral, COLOR_CONSTS.down], ['orange→purple', rgb(255, 128, 0), rgb(128, 0, 255)],
  ];
  for (const [name, ca, cb] of PAIRS) {
    let prev = null, dir = [0, 0, 0];
    for (let i = 0; i <= 50; i++) {
      const t = i / 50, c = run1(ca, cb, t), cur = [channel(c, 3), channel(c, 2), channel(c, 1)];
      if (prev) for (let k = 0; k < 3; k++) { const d = Math.sign(cur[k] - prev[k]); if (d !== 0) { assert.ok(dir[k] === 0 || d === dir[k], `${name} canal ${k} : inversion de sens à t=${t} (NON monotone)`); dir[k] = d; } }
      prev = cur;
    }
  }
  // CONTRE-EXEMPLE (justifie l'exclusion de rouge→bleu ci-dessus) : SCAN qui PROUVE au moins une
  // inversion de sens sur le canal G — pas une affirmation non vérifiée.
  const RED = rgb(255, 0, 0), BLUE = rgb(0, 0, 255);
  let prevG = null, dirG = 0, reversals = 0;
  for (let i = 0; i <= 100; i++) {
    const g = channel(run1(RED, BLUE, i / 100), 2);
    if (prevG !== null) { const d = Math.sign(g - prevG); if (d !== 0) { if (dirG !== 0 && d !== dirG) reversals++; dirG = d; } }
    prevG = g;
  }
  assert.ok(reversals >= 1, 'rouge→bleu : au moins une inversion de sens sur G (contre-exemple réel, pas supposé)');
});

test('color LOI — pack∘channel round-trip via le sous-graphe : withAlpha/rgba dynamiques (grille)', () => {
  // withAlpha(rgb(r,g,b), a) DÉCOMPOSE (byte() sur le canal packé) puis REPACKE — round-trip du
  // SOUS-GRAPHE lui-même (pas juste « ≡ oracle ») : R/G/B doivent survivre EXACTS, alpha remplacé.
  const dagWA = pipe('color bars: withAlpha(rgb(input(0), input(1), input(2)), input(3))');
  const idsWA = dagWA.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  const data = mkData(4);
  let n = 0;
  for (const r of [0, 1, 128, 254, 255, 219, 31]) for (const g of [0, 128, 255]) for (const b of [0, 128, 255]) for (const a of [0, 0.25, 0.5, 0.75, 1]) {
    const got = u32(runDag(dagWA, data, new Map([[idsWA[0], r], [idsWA[1], g], [idsWA[2], b], [idsWA[3], a]])).sinks[0].columns[0][0]);
    const baseRGB = rgb(r, g, b);
    assert.equal(channel(got, 3), channel(baseRGB, 3), `R préservé (r=${r})`);
    assert.equal(channel(got, 2), channel(baseRGB, 2), `G préservé (g=${g})`);
    assert.equal(channel(got, 1), channel(baseRGB, 1), `B préservé (b=${b})`);
    assert.equal(channel(got, 0), clamp8(Math.min(1, Math.max(0, a)) * 255), `alpha remplacé (a=${a})`);
    assert.equal(got, u32(withAlpha(baseRGB, a)), 'byte-lock global');
    n++;
  }
  assert.equal(n, 315, 'grille 7 R × 3 G × 3 B × 5 alpha');

  // rgba(r,g,b,a) dynamique : grille étendue (dépasse l'unique exemple ponctuel de l'étape C)
  const dagRGBA = pipe('color bars: rgba(input(0), input(1), input(2), input(3))');
  const idsRGBA = dagRGBA.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  n = 0;
  for (const r of [-5, 0, 127.5, 128, 255, 300, 219]) for (const g of [-5, 0, 127.5, 128, 255, 300, 219]) for (const b of [0, 128, 255]) for (const a of [-1, 0, 0.5, 1, 2]) {
    const got = u32(runDag(dagRGBA, data, new Map([[idsRGBA[0], r], [idsRGBA[1], g], [idsRGBA[2], b], [idsRGBA[3], a]])).sinks[0].columns[0][0]);
    assert.equal(got, u32(rgba(r, g, b, a)), `rgba(${r},${g},${b},${a})`);
    n++;
  }
  assert.equal(n, 735, 'grille 7×7×3×5');
});

// ── 3ᵉ moteur : interp≡wasm≡live à l'octet (interp-live.ts INDÉPENDANT, pas gate.liveChecked) ──

test('color 3e moteur — interp≡wasm≡live à l’octet : colorBars (const-fold + dynamique) sur les 3 datasets hostiles', () => {
  // gate.liveChecked (déjà asserté partout ci-dessus) compare interp à son PROPRE handle wasm
  // live-steppé — toujours le moteur WASM. Ici : un moteur JS TIERS et INDÉPENDANT
  // (interp-live.ts, runLiveOn) comparé À L'OCTET, sur des données HOSTILES seedées (pas juste
  // mkData synthétique) — walk propre, trous NaN, plateau (ties massives).
  const PROGRAMS = [
    'color bars: if close > open then up else down',
    'color bars: if close > open then up else neutral',
    'color bars: rgb((close - low) / (high - low) * 255, 0, 0)',
    'color bars: mix(up, down, (close - low) / (high - low))',
    'color bars: hsl((close - low) / (high - low) * 360, (close - low) / (high - low), 0.5)',
    'color bars: lighten(mix(down, up, (close - low) / (high - low)), 0.1)',
    'color bars: withAlpha(up, (close - low) / (high - low))',
  ];
  let checked = 0;
  for (const [dsName, data] of hostileDatasets()) {
    for (const src of PROGRAMS) {
      const raw = runRawOn(src, data), live = runLiveOn(src, data), wasm = runWasmOn(src, data);
      assertRawColBytes(live[0].columns[0], raw[0].columns[0], `live≡interp [${dsName}] ${src}`);
      assert.ok(wasm, `wasm doit compiler [${dsName}] ${src}`);
      assertRawColBytes(wasm[0].columns[0], raw[0].columns[0], `wasm≡interp [${dsName}] ${src}`);
      checked++;
    }
  }
  assert.equal(checked, 21, '7 programmes couleur × 3 datasets hostiles (walk/holes/plateau)');
});

test('color 3e moteur — interp≡wasm≡live à l’octet : canal plot{color:} (const + dynamique)', () => {
  const PROGRAMS = [
    'hist = close - open\nplot hist { style: histogram, color: if hist > 0 then up else down }',
    'plot close { color: mix(down, up, (close - low) / (high - low)) }',
    'plot close, open { color: if close > open then rgb(0, 255, 0) else hex("#f00") }',
  ];
  const data = mkWalk(0x5ca1e0, 200);
  for (const src of PROGRAMS) {
    const colorIdx = pipe(src).sinks.find((s) => s.s === 'plot').colorIdx;
    assert.ok(colorIdx !== undefined, `colorIdx présent [${src}]`);
    const raw = runRawOn(src, data), live = runLiveOn(src, data), wasm = runWasmOn(src, data);
    assertRawColBytes(live[0].columns[colorIdx], raw[0].columns[colorIdx], `live≡interp canal color [${src}]`);
    assert.ok(wasm, `wasm doit compiler [${src}]`);
    assertRawColBytes(wasm[0].columns[colorIdx], raw[0].columns[colorIdx], `wasm≡interp canal color [${src}]`);
  }
});

test('S10.1 (§10) — 3e moteur : le canal couleur d’un MARK et d’un FILL passe I7 (interp≡wasm≡live à l’octet)', () => {
  // I7 est LA loi du langage, et la tranche ajoute DEUX formes de sink. Le canal n'est pas un
  // cas particulier de plot : il ride `deps` comme n'importe quelle colonne, donc l'équivalence
  // devrait tomber gratuitement — « devrait » n'est pas une preuve, d'où ce test.
  const PROGRAMS = [
    ['mark', 'mark close > open { color: mix(down, up, (close - low) / (high - low)) }'],
    ['mark', 'mark close cross_up ema(close, 5) { color: if volume > sma(volume, 10) then rgb(0, 255, 0) else hex("#f00") }'],
    ['fill', 'fill ema(close, 3) .. ema(close, 8) { color: if close > open then up else down }'],
    ['fill', 'fill low .. high { color: hsl((close - low) / (high - low) * 360, 0.6, 0.5) }'],
  ];
  let checked = 0;
  for (const [dsName, data] of hostileDatasets()) {
    for (const [sk, src] of PROGRAMS) {
      const sink = pipe(src).sinks.find((s) => s.s === sk);
      const colorIdx = sink.colorIdx;
      assert.ok(colorIdx !== undefined, `colorIdx présent [${src}]`);
      const raw = runRawOn(src, data), live = runLiveOn(src, data), wasm = runWasmOn(src, data);
      assertRawColBytes(live[0].columns[colorIdx], raw[0].columns[colorIdx], `live≡interp canal ${sk} [${dsName}] ${src}`);
      assert.ok(wasm, `wasm doit compiler [${dsName}] ${src}`);
      assertRawColBytes(wasm[0].columns[colorIdx], raw[0].columns[colorIdx], `wasm≡interp canal ${sk} [${dsName}] ${src}`);
      // les colonnes de DONNÉES du sink restent intactes sous les 3 moteurs (le canal ne
      // déplace ni ne corrompt ce qu'il colore — le mutant colorIdx-shifted meurt aussi ici)
      for (let j = 0; j < colorIdx; j++) {
        assertRawColBytes(live[0].columns[j], raw[0].columns[j], `live≡interp colonne ${j} [${dsName}] ${src}`);
        assertRawColBytes(wasm[0].columns[j], raw[0].columns[j], `wasm≡interp colonne ${j} [${dsName}] ${src}`);
      }
      checked++;
    }
  }
  assert.equal(checked, 12, '4 programmes × 3 datasets hostiles (walk/holes/plateau)');
});
