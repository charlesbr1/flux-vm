// src/flux/display/scene-pack.test.mjs — T3.c : le packer scène → draws neutres.
// Hosts FAKES déterministes ; plans bâtis main (shape-validés) → compile → materialize
// → pack ; assertions de LAYOUT exactes (positions, couleurs LE, classification
// data/px, filtres when/na, décimation, runs de glyphes, parité packer ⇄ draw-list).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateScenePlanShape } from '../lang/draw.ts';
import { SCREEN_FIELDS } from '../lang/canvas.ts';
import { compileDrawProgram, materializeDrawScene } from './draw-list.ts';
import { packScene, rgbaToLE } from './scene-pack.ts';
import { packSel, ANIM_CH, ANIM_KIND, ANIM_EASE, SEL_AUXBASE, RAMP_MS } from './scene-anim.ts'; // T7E8 — le contrat de fil des slots mix ; T7EC — bit 13 (base aux) ; T7J2N — la durée défaut du sweep implicite
import { oklabMix } from '../lang/color-value.ts'; // T7E8 — la référence CPU du fold/settle colorMix

const C = (v) => ({ p: 'const', v });
const F = (col) => ({ p: 'feed', col });
const BAR = (dx) => ({ p: 'bar', dx });
const MOD = (op, a, b) => ({ p: 'mod', op, a, b });
const COORD = (x, y, space = 'data') => ({ p: 'coord', x, y, space });
const COLOR = (v) => ({ p: 'color', v });

function mkPlan(p = {}) {
  const nodes = p.nodes ?? [];
  // budgets = le MIROIR EXACT de finish() (T6 : le validateur re-compte — ops = nœuds +
  // pools ; instances = Σ prims × Π counts du chemin, groupes/repeats non comptés)
  const mult = [];
  let instances = 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const m = (n.parent >= 0 ? mult[n.parent] : 1) * (n.t === 'repeat' && n.count !== null ? n.count : 1);
    mult.push(m);
    if (n.t !== 'group' && n.t !== 'repeat') instances += m;
  }
  return {
    v: 'scene-plan-v1', nodes, events: [], pools: [], ambient: [], feeds: p.feeds ?? 0,
    budgets: { ops: nodes.length, instances },
  };
}
const mkNode = (props = {}, extra = {}) => ({ t: extra.t ?? 'dot', parent: extra.parent ?? -1, key: null, when: extra.when ?? null, count: extra.count ?? null, props });

const HOSTS = {
  glyph(cluster, sizePx) {
    if (cluster === '?') return null; // glyphe indisponible
    const code = cluster.codePointAt(0);
    return { u0: (code % 16) / 16, v0: 0, u1: (code % 16) / 16 + 0.0625, v1: 1, w: sizePx * 0.6, h: sizePx, dx: 0, dy: 0, advance: sizePx * 0.62, texture: 'ATLAS', sdf: 1 };
  },
  asset(key) { return key === 'logo' ? { texture: 'LOGO', w: 24, h: 16 } : null; },
  token(name) { return name === 'up' ? 0x11aa55ff : name === 'down' ? 0xee3344ff : 0x8899aaff; },
};
const VIEW = { i0: 0, i1: 64, sx: 10, tx: 40, sy: -2, ty: 400, rect: { x: 40, y: 20, w: 600, h: 300 } };

function pack(planPartial, feeds, n, opts = {}) {
  const plan = mkPlan(planPartial);
  // forge:true (T7.a) = pin de DÉFENSE EN PROFONDEUR (classe DG-guard4) : la frontière
  // refuse désormais ces formes (schémas d'args/magnitude) — le pin prouve que le
  // RUNTIME reste TOTAL indépendamment (« la frontière est la ligne AVANT », T6R.a).
  if (!opts.forge) {
    const v = validateScenePlanShape(plan, plan.feeds);
    assert.equal(v.ok, true, v.ok ? '' : v.error);
  }
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, feeds, n);
  return { scene, draws: packScene(scene, opts.view ?? VIEW, opts.hosts ?? HOSTS) };
}

test('P1 : dot per-barre PUR-DATA — stream data-space (le vp GPU projettera), when/na filtrent, couleurs LE', () => {
  const y = Float64Array.from([10, 20, NaN, 40, 50, 60]);
  const w = Float64Array.from([1, 1, 1, 0, 1, NaN]); // when : 0 et na = skip
  const { draws } = pack({
    feeds: 2,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }, { when: F(1) })],
  }, [y, w], 6);
  assert.equal(draws.length, 1);
  const d = draws[0];
  assert.equal(d.k, 'shape');
  assert.equal(d.shape, 0);
  assert.equal(d.space, 'data', 'coord data pure ⇒ stream DATA-SPACE (pan/zoom sans repack)');
  // barres retenues : 0, 1, 4 (2 = na coord skip ; 3 = when 0 ; 5 = when na)
  assert.equal(d.count, 3);
  const f = d.data;
  const u = new Uint32Array(f.buffer);
  assert.deepEqual([f[0], f[1]], [0, 10], 'instance 0 : coords DATA brutes (barre, valeur)');
  assert.deepEqual([f[10], f[11]], [1, 20]); // T7.d #10 : stride shape 9→10, inst 1 @ 10
  assert.deepEqual([f[20], f[21]], [4, 50]); // inst 2 @ 20
  assert.equal(f[2], 4, 'half = r');
  assert.equal(u[5], rgbaToLE(0x11aa55ff, 1), 'fill unorm8x4 LE');
  assert.equal(u[6], 0, 'pas de stroke');
});

test('P2 : ancre ±Npx / screen ⇒ stream PX (résolu contre la vue), token via palette hôte', () => {
  const y = Float64Array.from([100, 110]);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({
      at: COORD({ p: 'anchor', base: BAR(0), dxPx: 3 }, { p: 'anchor', base: F(0), dxPx: -8 }),
      size: C(6), fill: { p: 'token', t: 'up' },
    }, { t: 'square' })],
  }, [y], 2);
  const d = draws[0];
  assert.equal(d.space, 'px', 'une ancre casse la classe pure-data');
  // barre 1 : x = 10·1+40+3 = 53 ; y = −2·110+400−8 = 172
  assert.deepEqual([d.data[10], d.data[11]], [53, 172]); // T7.d #10 : stride shape 9→10, inst 1 @ 10
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(HOSTS.token('up'), 1));
});

test('P3 : line 1-point = ligne de NIVEAU pleine largeur ; 2-points = segment ; backdrop couvre le rect', () => {
  const y = Float64Array.from([50]);
  const { draws } = pack({
    feeds: 1,
    nodes: [
      mkNode({ at: COORD(null, C(100), 'data'), stroke: COLOR(0xff0000ff), width: C(2) }, { t: 'line' }),
      mkNode({ at: { p: 'pair', a: COORD(C(0), C(100)), b: COORD(C(3), C(130)) }, color: COLOR(0x00ff00ff) }, { t: 'line' }),
      mkNode({ fill: COLOR(0x11223344) }, { t: 'backdrop' }),
    ],
  }, [y], 1);
  const [level, seg, back] = draws;
  assert.equal(level.k, 'seg');
  assert.deepEqual(Array.from(level.data.slice(0, 5)), [40, 200, 640, 200, 2], 'niveau : y = −2·100+400, pleine largeur du rect');
  assert.deepEqual(Array.from(seg.data.slice(0, 4)), [40, 200, 70, 140], 'segment 2-points projeté');
  assert.equal(back.k, 'shape');
  assert.deepEqual(Array.from(back.data.slice(0, 4)), [340, 170, 300, 150], 'backdrop : centre + demi-rect');
});

test('P4 : path — fill tessellé (mesh) + contour AUTO 1 px self-colored ; stroke déclaré remplace', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 0,
    nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path' })],
  }, [], 0);
  const mesh = draws.find((d) => d.k === 'mesh');
  const outline = draws.find((d) => d.k === 'seg');
  assert.ok(mesh && outline, 'fill ⇒ mesh + contour auto');
  assert.equal(mesh.vertCount, 3, 'triangle = 1 tri earclip');
  assert.equal(mesh.count, 1);
  assert.deepEqual(Array.from(mesh.insts.slice(0, 2)), [90, 200], 'ancre projetée');
  assert.equal(outline.count, 3, 'contour : 3 côtés fermés');
  assert.equal(outline.data[4], 1, 'contour auto = 1 px');
  assert.equal(new Uint32Array(outline.data.buffer)[5], rgbaToLE(0x8844ffff, 1), 'self-colored');
});

test('P4b : dédup du sommet terminal (r4 A-INFO-1) — un tracé fermé REVENANT sur son M perd son triangle dégénéré, aire intacte', () => {
  // triangle avec retour EXPLICITE au point de départ (L final == M) puis Z
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'L', xs: [0, -10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 0,
    nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path' })],
  }, [], 0);
  const mesh = draws.find((d) => d.k === 'mesh');
  assert.equal(mesh.vertCount, 3, 'dédup : 1 tri (pas de dégénéré du sommet dupliqué)');
});

test('P5 : sparkline — décimation MIN-MAX (barres verticales par bin + liaison), fenêtre de vue', () => {
  const n = 256;
  const col = new Float64Array(n);
  for (let i = 0; i < n; i++) col[i] = Math.sin(i / 5) * 50 + (i % 17 === 0 ? 40 : 0);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ content: F(0), at: COORD({ p: 'screen', f: 'cx' }, { p: 'screen', f: 'cy' }, 'screen'), w: C(64), h: C(24) }, { t: 'sparkline' })],
  }, [col], n);
  const d = draws[0];
  assert.equal(d.k, 'seg');
  // VIEW.i1=64 barres visibles sur 64 px ⇒ 64 bins ; chaque bin ≈ 1 barre ⇒ peu de min-max mais liaison n−1
  assert.ok(d.count >= 63 && d.count <= 130, `décimation bornée par les px (${d.count})`);
  for (let s = 0; s < d.count; s++) {
    const x0 = d.data[s * 9], x1 = d.data[s * 9 + 2];
    assert.ok(x0 >= 340 - 32 - 1 && x1 <= 340 + 32 + 1, 'contenu DANS la boîte');
  }
});

test('P6 : text — run de glyphes via l\'atlas hôte (avances, uv, mode SDF), fmt per-barre, cluster manquant = avance neutre', () => {
  const y = Float64Array.from([100, 42.5]);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({
      content: { p: 'fmt', f: 'price', args: [F(0)] },
      at: COORD(BAR(0), F(0)),
      size: C(10), color: COLOR(0xffffffff),
    }, { t: 'text', when: { p: 'gen', g: 'isLast', args: [] } })],
  }, [y], 2);
  // when isLast ⇒ seule la barre 1 (label « 42.50 » = 5 clusters)
  assert.equal(draws.length, 1);
  const d = draws[0];
  assert.equal(d.k, 'tex');
  assert.equal(d.mode, 1, 'page SDF ⇒ mode glyphe');
  assert.equal(d.texture, 'ATLAS');
  assert.equal(d.count, 5, '« 42.50 » = 5 quads');
  const adv = 10 * 0.62;
  assert.ok(Math.abs(d.data[10] - (d.data[0] + adv)) < 1e-4, 'le pen avance de advance (tolérance f32)');
});

test('P7 : image par CLÉ d\'asset (résolue/absente), opacity foldée dans les couleurs', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      mkNode({ content: { p: 'str', v: 'logo' }, at: COORD(C(2), C(100)), opacity: C(0.5) }, { t: 'image' }),
      mkNode({ content: { p: 'str', v: 'absent' }, at: COORD(C(3), C(100)) }, { t: 'image' }),
    ],
  }, [], 0);
  assert.equal(draws.length, 1, 'asset absent ⇒ AUCUN draw (l\'hôte re-packera au chargement)');
  const d = draws[0];
  assert.equal(d.k, 'tex');
  assert.equal(d.texture, 'LOGO');
  const tint = new Uint32Array(d.data.buffer)[9];
  assert.equal(tint >>> 24, 128, 'opacity 0.5 foldée dans l\'alpha du tint');
});

test('P8 : PARITÉ packer ⇄ draw-list — les valeurs peintes = les colonnes du draw-list (jamais une 2e arithmétique)', () => {
  const y = Float64Array.from([10, 20, 30, 40]);
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), MOD('*', F(0), C(2))), r: C(3) })] });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [y], 4);
  const draws = packScene(scene, VIEW, HOSTS);
  const d = draws[0];
  assert.equal(d.space, 'data');
  const yPV = prog.nodes[0].props.at.y;
  assert.equal(yPV.r, 'col', 'l\'arbre folde en colonne dérivée');
  for (let i = 0; i < 4; i++) {
    assert.equal(d.data[i * 10 + 1], scene.cols[yPV.c][i], `instance ${i} : la valeur packée EST la colonne du draw-list`);
  }
});

test('P9 : opacité de GROUPE héritée multiplicative ; group lui-même non dessiné', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      mkNode({ opacity: C(0.5) }, { t: 'group' }),
      mkNode({ at: COORD(C(1), C(100)), size: C(4), fill: COLOR(0xff0000ff), opacity: C(0.5) }, { parent: 0 }),
    ],
  }, [], 0);
  assert.equal(draws.length, 1);
  const u = new Uint32Array(draws[0].data.buffer);
  assert.equal(u[5] >>> 24, Math.round(255 * 0.25), 'opacity nœud × groupe = 0.25');
});

test('P10 : repeat — expansion des RANGÉES (per[row] sélectionné à toute position, when per-row, 1 draw/rangée)', () => {
  const y0 = Float64Array.from([10, 20, 30]);
  const y1 = Float64Array.from([100, 200, 300]);
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({
        at: COORD(BAR(0), { p: 'per', vals: [F(0), F(1)] }),
        r: { p: 'per', vals: [C(3), C(7)] },
        fill: COLOR(0x11aa55ff),
      }, { parent: 0 }),
    ],
  }, [y0, y1], 3);
  assert.equal(draws.length, 2, '1 draw par rangée de repeat');
  const [r0, r1] = draws;
  assert.equal(r0.space, 'data', 'per de feeds purs reste DATA-space');
  assert.equal(r0.count, 3);
  assert.equal(r1.count, 3);
  for (let i = 0; i < 3; i++) {
    assert.equal(r0.data[i * 10 + 1], y0[i], `rangée 0 barre ${i} : feed0`);
    assert.equal(r1.data[i * 10 + 1], y1[i], `rangée 1 barre ${i} : feed1`);
  }
  assert.equal(r0.data[2], 3, 'r rangée 0 = per[0]');
  assert.equal(r1.data[2], 7, 'r rangée 1 = per[1]');
});

test('P11 : mode LOG (yProject) — le fast-path data-space est DÉSACTIVÉ, le projecteur exact route les y', () => {
  const y = Float64Array.from([10, 100]);
  const logView = { ...VIEW, yProject: (v) => 300 - Math.log10(v) * 100 };
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4) })] });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [y], 2);
  const { packScene: ps } = { packScene };
  const draws = ps(scene, logView, HOSTS);
  const d = draws[0];
  assert.equal(d.space, 'px', 'log : JAMAIS data-space (le vp affine serait faux)');
  assert.equal(d.data[1], 300 - Math.log10(10) * 100, 'y via le projecteur EXACT');
  assert.equal(d.data[11], 300 - Math.log10(100) * 100); // T7.d #10 : inst 1 y @ 11
  // linéaire (sans yProject) : le même plan reste data-space
  assert.equal(ps(scene, VIEW, HOSTS)[0].space, 'data');
});

// ── T7.b — projection MULTI-ÉCHELLE Y : volume / sous-pane + skip-fallback ───

const COORD_YA = (x, y, yAxis) => ({ p: 'coord', x, y, space: 'data', yAxis });

test('T7.b — axe volume : la projection route via view.yVol (bande hôte), px-space', () => {
  const y = Float64Array.from([1000, 5000]);
  const volView = { ...VIEW, yVol: (v) => 500 - v / 20 }; // bande synthétique 0→maxV
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD_YA(BAR(0), F(0), { a: 'vol' }), r: C(4) })] });
  assert.equal(validateScenePlanShape(plan, 1).ok, true, 'plan volume shape-valide');
  const scene = materializeDrawScene(compileDrawProgram(plan), [y], 2);
  const d = packScene(scene, volView, HOSTS)[0];
  assert.equal(d.space, 'px', 'axe volume : px-space (jamais le fast-path prix)');
  assert.equal(d.data[1], 500 - 1000 / 20, 'barre 0 : y via yVol');
  assert.equal(d.data[11], 500 - 5000 / 20, 'barre 1 : y via yVol'); // T7.d #10 : inst 1 y @ 11
});

test('T7.b — axe sous-pane : route via view.yPane(raw, ÉCHELLE) — l\'échelle du kind EST l\'adressage', () => {
  const y = Float64Array.from([30, 70]);
  const seen = [];
  const paneView = { ...VIEW, yPane: (v, s) => { seen.push(s); return 200 + (100 - v); } };
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD_YA(BAR(0), F(0), { a: 'pane', s: { t: 'fixed', lo: 0, hi: 100 } }), r: C(4) })] });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [y], 2);
  const d = packScene(scene, paneView, HOSTS)[0];
  assert.equal(d.data[1], 200 + (100 - 30), 'barre 0 (rsi 30) via yPane');
  assert.equal(d.data[11], 200 + (100 - 70), 'barre 1 (rsi 70) via yPane'); // T7.d #10 : inst 1 y @ 11
  assert.deepEqual(seen[0], { t: 'fixed', lo: 0, hi: 100 }, 'yPane REÇOIT l\'échelle du kind (adressage §4.5)');
});

test('T7.b — skip-fallback : projecteur d\'axe ABSENT ⇒ instance OMISE (jamais un mis-render prix)', () => {
  const y = Float64Array.from([1000, 5000]);
  const planV = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD_YA(BAR(0), F(0), { a: 'vol' }), r: C(4) })] });
  const sceneV = materializeDrawScene(compileDrawProgram(planV), [y], 2);
  assert.equal(packScene(sceneV, VIEW, HOSTS).length, 0, 'volume sans yVol : les 2 instances omises (patron T6R.a) — 0 draw');
  const planP = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD_YA(BAR(0), F(0), { a: 'pane', s: { t: 'sym0' } }), r: C(4) })] });
  const sceneP = materializeDrawScene(compileDrawProgram(planP), [y], 2);
  assert.equal(packScene(sceneP, VIEW, HOSTS).length, 0, 'pane sans yPane : omise');
  // ib aligné : une seule barre projetable (yVol partiel) ⇒ l\'autre omise, identité pick intacte
  const partial = { ...VIEW, yVol: (v) => (v < 2000 ? 300 - v / 20 : NaN) }; // barre 1 (5000) → NaN
  const dP = packScene(sceneV, partial, HOSTS)[0];
  assert.equal(dP.data.length / 10, 1, 'yVol NaN sur barre 1 ⇒ 1 instance servie');
  assert.deepEqual(dP.ib, [0], 'ib aligné à la barre projetable');
});

test('T7.b — l\'axe PRIX est byte-NEUTRE : yVol/yPane dans la vue ne le touchent pas', () => {
  const y = Float64Array.from([10, 100]);
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4) })] }); // coord prix (pas de yAxis)
  const scene = materializeDrawScene(compileDrawProgram(plan), [y], 2);
  const base = packScene(scene, VIEW, HOSTS);
  const withProj = packScene(scene, { ...VIEW, yVol: () => 999, yPane: () => 999 }, HOSTS);
  assert.equal(base[0].space, 'data', 'prix linéaire : fast-path data-space intact');
  assert.deepEqual([...withProj[0].data], [...base[0].data], 'octets IDENTIQUES : les projecteurs d\'autres axes ne touchent pas le prix');
});

test('T7.b — pureData EXCLUT les axes non-prix (linéaire) : un coord volume packe PX, pas data', () => {
  const y = Float64Array.from([1000, 5000]);
  const volView = { ...VIEW, yVol: (v) => 300 - v / 50 };
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD_YA(BAR(0), F(0), { a: 'vol' }), r: C(4) })] });
  const scene = materializeDrawScene(compileDrawProgram(plan), [y], 2);
  // en linéaire (pas de yProject) un coord PRIX packe 'data' (P11) ; le volume est FORCÉ px
  assert.equal(packScene(scene, volView, HOSTS)[0].space, 'px', 'volume : px-space même en linéaire (coordIsPureData l\'exclut)');
});

test('P12 : group rotate — composition PER-CHILD (le corpus scellé l\'exerce) : shapes/tex/mesh tournent, l\'outline de path tourne sa géométrie locale autour de l\'ancre', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: C(0.5) } },
      mkNode({ at: COORD(C(1), C(100)), size: C(6), rotate: C(0.25), fill: COLOR(0xff0000ff) }, { parent: 0, t: 'square' }),
      mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { parent: 0, t: 'path' }),
    ],
  }, [], 0);
  const sq = draws.find((d) => d.k === 'shape');
  assert.ok(Math.abs(sq.data[4] - 0.75) < 1e-6, 'rot du square = propre 0.25 + groupe 0.5');
  const mesh = draws.find((d) => d.k === 'mesh');
  assert.ok(Math.abs(mesh.insts[2] - 0.5) < 1e-6, 'rot des instances mesh = groupe');
  const outline = draws.find((d) => d.k === 'seg');
  // le sommet local (0, −10) tourné de 0.5 rad autour de l'ancre (90, 200)
  const cr = Math.cos(0.5), sr = Math.sin(0.5);
  const ex = 90 + (cr * 0 - sr * -10), ey = 200 + (sr * 0 + cr * -10);
  assert.ok(Math.abs(outline.data[0] - ex) < 1e-4 && Math.abs(outline.data[1] - ey) < 1e-4, 'outline tourné EXACTEMENT comme le mesh (pas de couture fill/contour)');
});

test('P13 : group at/scale — pivot scene-graph EXACT (p′ = pivot + R·S·(p − pivot)), tailles × scale, pivot ⇒ px-space', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: COORD(C(2), C(100)), rotate: C(1.5707963267948966), scale: C(2) } },
      mkNode({ at: COORD(C(3), C(100)), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
      mkNode({ at: COORD(BAR(0), F(0)), r: C(2), fill: COLOR(0x00ff00ff) }, { parent: 0 }),
    ],
  }, [Float64Array.from([100])], 1);
  const [d1, d2] = draws;
  // pivot px = (2·10+40, −2·100+400) = (60, 200) ; enfant px (70, 200) → δ=(10,0)·2=(20,0),
  // rot π/2 → (0,20) ⇒ p′ = (60, 220) ; r = 4×2 = 8
  assert.equal(d1.space, 'px', 'pivot ancêtre ⇒ px-space (l affine vp ne porte pas un pivot)');
  assert.ok(Math.abs(d1.data[0] - 60) < 1e-4 && Math.abs(d1.data[1] - 220) < 1e-4, `pivot exact (${d1.data[0]}, ${d1.data[1]})`);
  assert.equal(d1.data[2], 8, 'r × scale');
  assert.equal(d2.space, 'px', 'même le per-barre pur-data bascule px sous pivot');
});

test('P13b : rotate/scale SANS pivot — per-child (position INTACTE, data-space conservé, tailles/rot propres)', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: C(0.5), scale: C(3) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
    ],
  }, [Float64Array.from([100, 110])], 2);
  const d = draws[0];
  assert.equal(d.space, 'data', 'sans pivot : les positions ne bougent pas ⇒ data-space conservé');
  assert.deepEqual([d.data[0], d.data[1]], [0, 100], 'coords DATA intactes');
  assert.equal(d.data[2], 12, 'r × scale');
  assert.ok(Math.abs(d.data[4] - 0.5) < 1e-9, 'rot hérité');
});

// ── T7.c #2 — GARDE F3 des résolveurs fx-conteneur ──────────────────────────
// Une échelle/rotation de CONTENEUR = colonne FINIE mais ≥ f32-max (~3,4028e38)
// casterait ±Inf au buffer (échelle : EXPLOSION plein écran ; rot : cos/sin=NaN).
// f32z retombe à 0 : échelle 0 = collapse INVISIBLE (loi na→omise) ; rot 0 = base.
// PÉRIMÈTRE = le RÉSOLVEUR (le produit géométrie×taille sur-large = durcissement T7.k).

test('F3fx-1 : échelle de conteneur DATA ≥ f32-max → collapse per-ancre (le cas RUNTIME — la frontière ne voit pas la donnée ⇒ pas de forge)', () => {
  const sc = Float64Array.from([2, 1e39, -1e39, 1e10]); // normale, déborde+, déborde−, grande-mais-OK
  const { draws } = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(0) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [sc], 4);
  const d = draws[0];
  assert.equal(d.k, 'shape');
  assert.equal(d.count, 4, 'les 4 barres restent (collapse ≠ skip — ib reste aligné)');
  assert.equal(d.data[2], 8, 'barre 0 : échelle 2 → hw 8 (garde INERTE)');
  assert.equal(d.data[12], 0, 'barre 1 : 1e39 ≥ f32-max → f32z → 0 → hw 0 (collapse)'); // T7.d #10 : inst 1 hw @ 12
  assert.equal(d.data[22], 0, 'barre 2 : −1e39 → Math.fround=−Inf → f32z → 0'); // T7.d #10 : inst 2 hw @ 22
  assert.ok(Math.abs(d.data[32] - 4e10) / 4e10 < 1e-6, 'barre 3 : 1e10 grande mais f32-finie ⇒ PASSE (hw=4e10) — la garde ne SUR-déclenche pas'); // T7.d #10 : inst 3 hw @ 32
  for (let k = 0; k < d.count * 10; k++) assert.ok(Number.isFinite(d.data[k]), `slot ${k} fini (aucun Inf/NaN au buffer)`);
});

test('F3fx-2 : rotation de conteneur DATA ≥ f32-max → orientation de BASE (0), pas cos/sin(Inf)=NaN', () => {
  const rot = Float64Array.from([0.5, 1e39]);
  const { draws } = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: F(0) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [rot], 2);
  const d = draws[0];
  assert.ok(Math.abs(d.data[4] - 0.5) < 1e-9, 'barre 0 : rot 0.5 (garde inerte)');
  assert.equal(d.data[14], 0, 'barre 1 : 1e39 → f32z → 0 (base) ; NaN interdit'); // T7.d #10 : inst 1 rot @ 14
  for (let k = 0; k < d.count * 10; k++) assert.ok(Number.isFinite(d.data[k]), `slot ${k} fini`);
});

test('F3fx-3 : PRODUIT dynamique de deux échelles de conteneur déborde (1e20 × 1e20 = 1e40) → 0 (la garde du return dynamique, pas seulement groupScale)', () => {
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(1) } },
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { scale: F(0) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 1 }),
    ],
  }, [Float64Array.from([1e20]), Float64Array.from([1e20])], 1);
  const d = draws[0];
  assert.equal(d.data[2], 0, 'produit 1e40 ≥ f32-max → f32z(s) → 0 → hw 0');
});

test('F3fx-4 : CONST ≥ f32-max injectée par-dessus la frontière (forge, classe DG-guard4) — échelle→collapse, rot→base ; le RUNTIME reste total', () => {
  const s = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: C(1e39) } },
      mkNode({ at: COORD(C(1), C(100)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [], 1, { forge: true }).draws[0];
  assert.equal(s.data[2], 0, 'groupScale statique 1e39 → f32z → 0 → hw 0');
  const r = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: C(1e39) } },
      mkNode({ at: COORD(C(1), C(100)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [], 1, { forge: true }).draws[0];
  assert.equal(r.data[4], 0, 'groupRot statique 1e39 → f32z → 0 (base)');
});

// ── P14 — batch de pins EXACT-VALUE (blindage T3.c : les régions à assertions faibles
// que le sweep a exposées — layouts de quads complets, outline intégral, décimation
// exacte, genBase, SHAPE_OF) ──

test('P14a : SHAPE_OF — chaque prim va à SON kernel kind (ids épinglés un à un)', () => {
  const at = COORD(C(1), C(100));
  const mk = (t) => pack({ feeds: 0, nodes: [mkNode({ at, size: C(6), r: C(6), fill: COLOR(0xff0000ff), ...(t === 'poly' ? { n: C(5) } : {}) }, { t })] }, [], 0).draws[0];
  assert.equal(mk('dot').shape, 0);
  assert.equal(mk('circle').shape, 0);
  assert.equal(mk('ring').shape, 1);
  assert.equal(mk('square').shape, 2);
  assert.equal(mk('triangle').shape, 3);
  assert.equal(mk('poly').shape, 4);
  const back = pack({ feeds: 0, nodes: [mkNode({ fill: COLOR(0x11223344) }, { t: 'backdrop' })] }, [], 0).draws[0];
  assert.equal(back.shape, 2);
});

test('P14b : genBase — matrice des bases strate-b (lerp interpolé, spring/hold=arg, sweep/tween=b, ramp=1, autres=0)', () => {
  const gen = (g, args) => ({ p: 'gen', g, args });
  // chaque base pinnée par la voie size d'un nœud dédié (hw = size/2 ⇒ ×2 restitue)
  const one = (pv) => pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(0), C(0)), size: pv, fill: COLOR(0xffffffff) }, { t: 'square' })] }, [], 0).draws[0].data[2] * 2;
  assert.equal(one(gen('lerp', [C(10), C(20), C(0.25)])), 12.5, 'lerp interpolé (10→20 @0.25)');
  assert.equal(one(gen('spring', [C(7)])), 7);
  assert.equal(one(gen('hold', [C(9), { p: 'dur', ms: 100 }])), 9);
  // T5.a (fix ruling ④) : forme PRODUCTEUR-VRAIE args = [pair, durée] — l'ancien code
  // rendait args[1] = la DURÉE (« size: sweep(6->24, 2s) » packait 2000) ; le settle
  // est le côté b de la pair, JAMAIS la durée.
  assert.equal(one(gen('sweep', [{ p: 'pair', a: C(3), b: C(11) }, { p: 'dur', ms: 2000 }])), 11, 'sweep settle = pair.b (jamais la durée)');
  assert.equal(one(gen('tween', [{ p: 'pair', a: C(2), b: C(8) }])), 8, 'tween settle = pair.b');
  assert.equal(one(gen('tween', [{ p: 'pair', a: C(2), b: C(8) }, { p: 'dur', ms: 500 }, gen('outBack', [])])), 8, 'tween settle = pair.b (durée + ease présentes)');
  assert.equal(one(gen('ramp', [])), 1);
  assert.equal(one(gen('throb', [C(0.4)])), 0);
  assert.equal(one(gen('rand', [])), 0);
});

test('P14c : text — layout de quad COMPLET (10 slots exacts par glyphe : pen+dx+w/2, y+dy, halfs, rot, uv, tint)', () => {
  const y = Float64Array.from([42.5]);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: '42' }, at: COORD(C(0), F(0)), size: C(10), color: COLOR(0x11aa55ff) }, { t: 'text' })],
  }, [y], 1);
  const d = draws[0];
  assert.equal(d.count, 2);
  const f = d.data;
  const u = new Uint32Array(f.buffer);
  const g4 = HOSTS.glyph('4', 10), g2 = HOSTS.glyph('2', 10);
  const cx = 0 * 10 + 40; // bar 0 → px
  const cy = -2 * 42.5 + 400;
  // glyphe '4' : x = pen(cx) + dx + w/2 ; y = cy + dy ; halfs w/2,h/2 ; rot 0 ; uv du host
  assert.ok(Math.abs(f[0] - (cx + g4.dx + g4.w / 2)) < 1e-4);
  assert.ok(Math.abs(f[1] - (cy + g4.dy)) < 1e-4);
  assert.ok(Math.abs(f[2] - g4.w / 2) < 1e-4 && Math.abs(f[3] - g4.h / 2) < 1e-4);
  assert.equal(f[4], 0);
  assert.ok(Math.abs(f[5] - g4.u0) < 1e-6 && Math.abs(f[6] - g4.v0) < 1e-6 && Math.abs(f[7] - g4.u1) < 1e-6 && Math.abs(f[8] - g4.v1) < 1e-6);
  assert.equal(u[9], rgbaToLE(0x11aa55ff, 1));
  // glyphe '2' : le pen a avancé de advance('4')
  assert.ok(Math.abs(f[10] - (cx + g4.advance + g2.dx + g2.w / 2)) < 1e-4);
});

test('T7C1 : cluster NUMÉRIQUE tourné — les avances de plume tournent autour de l\'ancre (centre = c + R(rotT)·local ET quad = rotT) ; le run le faisait, le cluster poussait rot=0', () => {
  const rot = Math.PI / 6; // 30°
  // glyphe à dx/dy NON nuls ⇒ exerce les DEUX composantes (baseline lx ET perpendiculaire ly)
  const HDY = { ...HOSTS, glyph: (c, s) => { const g = HOSTS.glyph(c, s); return g && { ...g, dx: 1, dy: -3 }; } };
  const { draws } = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: C(rot) } },
      mkNode({ content: { p: 'str', v: '42' }, at: COORD(C(0), F(0)), size: C(10), color: COLOR(0x11aa55ff) }, { t: 'text', parent: 0 }),
    ],
  }, [Float64Array.from([42.5])], 1, { hosts: HDY });
  const d = draws[0];
  assert.equal(d.count, 2, '2 glyphes (4, 2)');
  const f = d.data;
  const g = HDY.glyph('4', 10), g2 = HDY.glyph('2', 10);
  const cx = 0 * 10 + 40, cy = -2 * 42.5 + 400;
  const cr = Math.cos(rot), sr = Math.sin(rot); // detMath ≤1 ULP vs Math ⇒ tolérance 2e-3
  const lx4 = 0 + g.dx + g.w / 2, ly4 = g.dy; // '4' : penX local = 0
  assert.ok(Math.abs(f[0] - (cx + cr * lx4 - sr * ly4)) < 2e-3, '4.x = c.x + cos·lx − sin·ly (baseline ET perpendiculaire tournent)');
  assert.ok(Math.abs(f[1] - (cy + sr * lx4 + cr * ly4)) < 2e-3, '4.y = c.y + sin·lx + cos·ly');
  assert.ok(Math.abs(f[4] - rot) < 1e-6, 'le quad du glyphe PORTE rotT (n\'est plus 0)');
  const lx2 = g.advance + g2.dx + g2.w / 2, ly2 = g2.dy; // '2' : pen avancé de advance(4)
  assert.ok(Math.abs(f[10] - (cx + cr * lx2 - sr * ly2)) < 2e-3, '2.x : avance LE LONG de la baseline tournée');
  assert.ok(Math.abs(f[11] - (cy + sr * lx2 + cr * ly2)) < 2e-3, '2.y : la baseline tournée a une composante Y');
  assert.ok(Math.abs(f[14] - rot) < 1e-6, 'rot du 2e glyphe = rotT');
});

test('T7C1b : cluster à rot 0 — BYTE-IDENTIQUE au chemin non-tourné (crT=1/srT=0 : penX local + c.x ≡ ancien pen partant de c.x)', () => {
  const base = pack({ feeds: 1, nodes: [mkNode({ content: { p: 'str', v: '42' }, at: COORD(C(0), F(0)), size: C(10), color: COLOR(0x11aa55ff) }, { t: 'text' })] }, [Float64Array.from([42.5])], 1).draws[0];
  const withZero = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: C(0) } },
      mkNode({ content: { p: 'str', v: '42' }, at: COORD(C(0), F(0)), size: C(10), color: COLOR(0x11aa55ff) }, { t: 'text', parent: 0 }),
    ],
  }, [Float64Array.from([42.5])], 1).draws[0];
  assert.deepEqual(Array.from(withZero.data), Array.from(base.data), 'rot 0 ⇒ layout IDENTIQUE (aucune régression du chemin chaud)');
});

const RUN_HOSTS = { ...HOSTS, run: (label, s) => ({ dx: 2, dy: -8, w: label.length * s * 0.6, h: s, u0: 0.1, v0: 0.2, u1: 0.9, v1: 0.8, texture: 'RUN', sdf: 1 }) };

test('T7C1c : run (label NON numérique via hosts.run) tourné — pivote autour de l\'ANCRE c COMME le cluster (il tournait autour de son centre-boîte : incohérence A-r1 levée)', () => {
  const rot = Math.PI / 3; // 60°
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: C(rot) } },
      mkNode({ content: { p: 'str', v: 'Buy' }, at: COORD(C(2), C(100)), size: C(10), color: COLOR(0x11aa55ff) }, { t: 'text', parent: 0 }),
    ],
  }, [], 1, { hosts: RUN_HOSTS });
  const d = draws[0];
  assert.equal(d.k, 'tex');
  assert.equal(d.count, 1, 'le run = UN quad');
  const f = d.data, rg = RUN_HOSTS.run('Buy', 10);
  const cx = 2 * 10 + 40, cy = -2 * 100 + 400;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const rlx = rg.dx + rg.w / 2, rly = rg.dy + rg.h / 2;
  assert.ok(Math.abs(f[0] - (cx + cr * rlx - sr * rly)) < 2e-3, 'centre.x = c.x + R·offset (pivot ANCRE, pas centre-boîte)');
  assert.ok(Math.abs(f[1] - (cy + sr * rlx + cr * rly)) < 2e-3, 'centre.y = c.y + R·offset');
  assert.ok(Math.abs(f[4] - rot) < 1e-6, 'le quad porte rotT');
});

test('T7C1d : run à rot 0 — BYTE-IDENTIQUE (crR=1/srR=0 ⇒ c + offset boîte inchangé)', () => {
  const base = pack({ feeds: 0, nodes: [mkNode({ content: { p: 'str', v: 'Buy' }, at: COORD(C(2), C(100)), size: C(10), color: COLOR(0x11aa55ff) }, { t: 'text' })] }, [], 1, { hosts: RUN_HOSTS }).draws[0];
  const z = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: C(0) } },
      mkNode({ content: { p: 'str', v: 'Buy' }, at: COORD(C(2), C(100)), size: C(10), color: COLOR(0x11aa55ff) }, { t: 'text', parent: 0 }),
    ],
  }, [], 1, { hosts: RUN_HOSTS }).draws[0];
  assert.deepEqual(Array.from(z.data), Array.from(base.data), 'run rot 0 = layout identique (aucune régression)');
});

test('P14d : image — quad EXACT (centre, halfs, rot, uv 0..1, tint blanc par défaut) ; run-slot du kerning idem', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [mkNode({ content: { p: 'str', v: 'logo' }, at: COORD(C(2), C(100)), rotate: C(0.3) }, { t: 'image' })],
  }, [], 0);
  const d = draws[0];
  const f = d.data;
  const u = new Uint32Array(f.buffer);
  assert.deepEqual([f[0], f[1]], [60, 200], 'centre projeté');
  assert.deepEqual([f[2], f[3]], [12, 8], 'halfs = asset.w/2, h/2');
  assert.ok(Math.abs(f[4] - 0.3) < 1e-6, 'rotate propre');
  assert.deepEqual([f[5], f[6], f[7], f[8]], [0, 0, 1, 1], 'uv pleine texture');
  assert.equal(u[9], rgbaToLE(0xffffffff, 1), 'tint blanc défaut');
  // run-slot (hosts.run) : layout du quad unique = dx+w/2 / dy+h/2 / halfs / uv / tint
  const HR = { ...HOSTS, run: (text, size) => ({ u0: 0.1, v0: 0.2, u1: 0.3, v1: 0.4, w: 40, h: 14, dx: 1, dy: -11, advance: 41, texture: 'RUNTEX', sdf: 1 }) };
  const plan2 = { v: 'scene-plan-v1', nodes: [mkNode({ content: { p: 'str', v: 'Année' }, at: COORD(C(1), C(100)), size: C(12) }, { t: 'text' })], events: [], pools: [], ambient: [], feeds: 0, budgets: { ops: 1, instances: 1 } };
  assert.equal(validateScenePlanShape(plan2, 0).ok, true);
  const prog2 = compileDrawProgram(plan2);
  const scene2 = materializeDrawScene(prog2, [], 0);
  const dr = packScene(scene2, VIEW, HR);
  const rq = dr[0];
  assert.equal(rq.mode, 1);
  assert.equal(rq.texture, 'RUNTEX');
  const rf = rq.data;
  assert.deepEqual([rf[0], rf[1]], [50 + 1 + 20, 200 + -11 + 7], 'quad du run : centre = ancre + d + demi');
  for (const [k, exp] of [[5, 0.1], [6, 0.2], [7, 0.3], [8, 0.4]]) assert.ok(Math.abs(rf[k] - exp) < 1e-6, `uv[${k}] f32`);
});

test('P14e : path outline INTÉGRAL — chaque segment (côtés + fermeture) aux coordonnées exactes', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path' })] }, [], 0);
  const o = draws.find((d) => d.k === 'seg').data;
  const A = [90 + 0, 200 - 10], B = [90 + 10, 200 + 10], Cc = [90 - 10, 200 + 10];
  const segs = [[...A, ...B], [...B, ...Cc], [...Cc, ...A]];
  for (let s = 0; s < 3; s++) {
    for (let k = 0; k < 4; k++) assert.ok(Math.abs(o[s * 9 + k] - segs[s][k]) < 1e-4, `seg ${s} composant ${k}`);
  }
});

test('P14f : sparkline — décimation EXACTE sur cas déterministe (bins, min-max, liaison, yAt affine)', () => {
  const col = Float64Array.from([0, 10, 5, 10, 0, 10, 5, 0]); // n=8, lo=0, hi=10
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ content: F(0), at: COORD({ p: 'screen', f: 'cx' }, { p: 'screen', f: 'cy' }, 'screen'), w: C(4), h: C(20), stroke: COLOR(0xffffffff) }, { t: 'sparkline' })],
  }, [col], 8);
  // VIEW.i1 = 64 > n ⇒ fenêtre [0,8) ; w=4 ⇒ px=4 bins de 2 barres : [0,10] [5,10] [0,10] [5,0]
  const d = draws[0];
  // par bin : 1 barre min-max verticale + liaison au précédent ⇒ 4 + 3 = 7 segments
  assert.equal(d.count, 7);
  const f = d.data;
  const yTop = 170 - 20 / 2 + 20; // cy=170, h=20 → yAt(0) = 180, yAt(10) = 160
  assert.equal(f[1], 180, 'bin 0 : min 0 → y bas');
  assert.equal(f[3], 160, 'bin 0 : max 10 → y haut');
  // liaison bin0→bin1 : last(bin0)=10 → y 160 ; x centres = 338±… (cx=340, w=4 → x(0.125)=338.5)
  assert.ok(Math.abs(f[9 + 9 + 0] - 338.5) < 1e-4 || Math.abs(f[9] - 338.5) < 1e-4, 'x du centre de bin'); // T7.d #10 : stride seg 8→9
});

test('P14g : when PER-ROW — une rangée de repeat s\'éteint SEULE (per dans when)', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({ at: COORD(C(1), C(100)), size: C(4), fill: COLOR(0xff0000ff) }, { parent: 0, when: { p: 'per', vals: [C(1), C(0)] } }),
    ],
  }, [], 0);
  assert.equal(draws.length, 1, 'rangée 1 (when 0) éteinte, rangée 0 dessinée');
});

// ── P15 — 2e batch de pins (résidu du sweep : ops paint-path, per-fill, rect, ring/poly
// sous scale, chaîne pivot, mesh scalé aux sommets, fermeture TOURNÉE, sparkline lo>0,
// run halfs/tint, sweep→0) ──

test('P15a : scalarAt paint-path — matrice des 5 ops de mod (chemin PEINT, distinct d\'evalScalarPV)', () => {
  const mod = (a, op, b) => ({ p: 'mod', a, op, b });
  const one = (pv) => pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(0), C(0)), size: pv, fill: COLOR(0xffffffff) }, { t: 'square' })] }, [], 0).draws[0].data[2] * 2;
  assert.equal(one(mod(C(7), '+', C(3))), 10);
  assert.equal(one(mod(C(7), '-', C(3))), 4);
  assert.equal(one(mod(C(7), '*', C(3))), 21);
  assert.equal(one(mod(C(7), '/', C(2))), 3.5);
  assert.equal(one(mod(C(7), '%', C(3))), 1);
  const gen = (g, args) => ({ p: 'gen', g, args });
  // T5.a : forme producteur-vraie [pair, dur] — le pin garde son intention d'origine
  // (un settle à 0 est HONORÉ : ?? pas ||), le côté b nul ne retombe jamais sur a.
  assert.equal(one(gen('sweep', [{ p: 'pair', a: C(3), b: C(0) }, { p: 'dur', ms: 100 }])), 0, 'sweep 3→0 : settle = 0 (?? pas ||)');
});

test('P15b : per sur FILL (paintAt per-row) — chaque rangée son tint exact', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({ at: COORD(C(1), C(100)), size: C(4), fill: { p: 'per', vals: [COLOR(0xff0000ff), COLOR(0x00ff00ff)] } }, { parent: 0 }),
    ],
  }, [], 0);
  assert.equal(draws.length, 2, '1 draw par rangée (v1)');
  const u0 = new Uint32Array(draws[0].data.buffer);
  const u1 = new Uint32Array(draws[1].data.buffer);
  assert.equal(u0[5], rgbaToLE(0xff0000ff, 1), 'rangée 0 : rouge');
  assert.equal(u1[5], rgbaToLE(0x00ff00ff, 1), 'rangée 1 : vert');
});

test('P15c : rect — pair coin-à-coin EXACT (centre/halfs), 1-point w/h × groupScale, radius param, px-space', () => {
  // pair : a=(barre 1, prix 100) b=(barre 3, prix 150) → px a=(50,200) b=(70,100)
  // (les DEUX y non-nuls — un b.y=0 rendrait le ± de cy invisible, leçon du sweep)
  const { draws } = pack({
    feeds: 0,
    nodes: [mkNode({ at: { p: 'pair', a: COORD(C(1), C(100)), b: COORD(C(3), C(150)) }, fill: COLOR(0x336699ff) }, { t: 'rect' })],
  }, [], 0);
  const d = draws[0];
  assert.equal(d.k, 'shape');
  assert.equal(d.shape, 2);
  assert.equal(d.space, 'px', 'rect = px-space (pair transformable)');
  const f = d.data;
  assert.deepEqual([f[0], f[1], f[2], f[3]], [60, 150, 10, 50], 'centre=(moyennes), halfs=|Δ|/2');
  assert.equal(f[8], 0, 'radius absent (clé HORS modèle rect — fermée T6) → param 0');
  // pin DIRECT-PACKER (compile SANS le validateur — voulu) : le param radius du kernel box
  // reste servi si la clé arrive un jour au plan — capacité packer v1 SANS producteur
  // (aucune grammaire/design ne l'émet ; réactivation = tranche grammaire+design+modèle).
  const progR = compileDrawProgram(mkPlan({
    feeds: 0,
    nodes: [mkNode({ at: { p: 'pair', a: COORD(C(1), C(100)), b: COORD(C(3), C(150)) }, fill: COLOR(0x336699ff), radius: C(4) }, { t: 'rect' })],
  }));
  const dR = packScene(materializeDrawScene(progR, [], 0), VIEW, HOSTS)[0];
  assert.equal(dR.data[8], 4, 'param = radius (capacité packer, pin direct)');
  // 1-point + w/h sous scale de groupe ×2 : hw=(w/2)·2, hh=(h/2)·2
  const { draws: d2 } = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: C(2) } },
      mkNode({ at: COORD(C(1), C(100)), w: C(6), h: C(4), fill: COLOR(0xffffffff) }, { t: 'rect', parent: 0 }),
    ],
  }, [], 0);
  assert.deepEqual([d2[0].data[2], d2[0].data[3]], [6, 4], 'halfs = (w/2)·scale, (h/2)·scale');
});

test('P15d : ring/poly/square sous groupScale ×2 — r, param anneau (r − width·scale), n poly NON scalé, hw carré', () => {
  const grp = (child) => pack({
    feeds: 0,
    nodes: [{ t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: C(2) } }, { ...child, parent: 0 }],
  }, [], 0).draws[0];
  const ring = grp(mkNode({ at: COORD(C(1), C(100)), r: C(6), width: C(2), stroke: COLOR(0xffffffff) }, { t: 'ring' }));
  assert.equal(ring.data[2], 12, 'r scalé ×2');
  assert.equal(ring.data[8], 8, 'param anneau = r·s − width·s = 12 − 4');
  const poly = grp(mkNode({ at: COORD(C(1), C(100)), r: C(5), n: C(7), fill: COLOR(0xffffffff) }, { t: 'poly' }));
  assert.equal(poly.data[8], 7, 'n = compte de côtés, JAMAIS scalé');
  const sq = grp(mkNode({ at: COORD(C(1), C(100)), size: C(10), fill: COLOR(0xffffffff) }, { t: 'square' }));
  assert.deepEqual([sq.data[2], sq.data[3]], [10, 10], 'hw=hh=(size/2)·scale');
});

test('P15e : chaîne pivot — groupe at+rotate π/2 ORBITE l\'enfant autour du pivot (scene-graph exact)', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: COORD(C(0), C(0)), rotate: C(Math.PI / 2) } },
      mkNode({ at: COORD(C(1), C(0)), size: C(4), fill: COLOR(0xffffffff) }, { parent: 0 }),
    ],
  }, [], 0);
  const f = draws[0].data;
  // pivot px=(40,400), enfant px=(50,400) → rotation π/2 (y-bas : sens horaire visuel) → (40,410)
  assert.ok(Math.abs(f[0] - 40) < 1e-3 && Math.abs(f[1] - 410) < 1e-3, `orbité exact (${f[0]},${f[1]})`);
  assert.equal(draws[0].space, 'px', 'pivot ⇒ px-space');
});

test('P15f : path FILL sous groupScale ×2 — sommets UNITÉ + i_scale=2 (T7.c #3 : tessellé à l\'unité, l\'échelle vit au slot GPU)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: C(2) } },
      mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path', parent: 0 }),
    ],
  }, [], 0);
  const m = draws.find((d) => d.k === 'mesh');
  assert.ok(m, 'mesh présent');
  assert.equal(m.vertCount, 3, 'triangle = 3 sommets');
  const got = [];
  for (let i = 0; i < 6; i += 2) got.push([m.verts[i], m.verts[i + 1]]);
  got.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  assert.deepEqual(got, [[-10, 10], [0, -10], [10, 10]], 'sommets à l\'UNITÉ (T7.c #3 : l\'échelle n\'est plus bakée aux sommets)');
  assert.equal(m.count, 1);
  const fi = m.insts;
  assert.deepEqual([fi[0], fi[1]], [90, 200], 'ancre de l\'instance');
  assert.equal(fi[4], 2, 'i_scale = groupScale ×2 (slot [4] — le GPU scale les sommets unité)');
  // T7.c #3 — le CONTOUR (auto-1px) scale AUSSI ×2 (SYNC avec le fill i_scale) : M=(0,−10) → c(90,200)+2·(0,−10)
  const seg = draws.find((d) => d.k === 'seg');
  assert.ok(Math.abs(seg.data[0] - 90) < 1e-4 && Math.abs(seg.data[1] - 180) < 1e-4, 'contour statique ×2 (sync fill)');
});

test('T7C3 : échelle du path PER-ANCRE (multi-ancres, scale conteneur per-barre) — le FILL (i_scale) ET le CONTOUR scalent du MÊME facteur scaleI(b) ⇒ SYNC', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(0) } },
      mkNode({ d: { p: 'path', cmds }, at: COORD(BAR(0), C(100)), fill: COLOR(0x8844ffff), stroke: COLOR(0xff0000ff), width: C(2) }, { t: 'path', parent: 0 }),
    ],
  }, [Float64Array.from([1, 3])], 2); // échelles per-ancre : 1 (barre 0), 3 (barre 1)
  const mesh = draws.find((d) => d.k === 'mesh');
  assert.equal(mesh.count, 2, '2 ancres');
  // FILL : sommets UNITÉ PARTAGÉS (une seule tessellation) + i_scale per-ancre (slot [4], stride 5)
  const got = []; for (let i = 0; i < 6; i += 2) got.push([mesh.verts[i], mesh.verts[i + 1]]); got.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  assert.deepEqual(got, [[-10, 10], [0, -10], [10, 10]], 'sommets UNITÉ partagés');
  assert.equal(mesh.insts[4], 1, 'ancre 0 : i_scale = scaleI(0) = 1');
  assert.equal(mesh.insts[9], 3, 'ancre 1 : i_scale = scaleI(1) = 3');
  // CONTOUR : le 1er endpoint (point M=(0,−10), rot 0) scale du MÊME facteur per-ancre
  const seg = draws.find((d) => d.k === 'seg');
  assert.equal(seg.count, 6, '3 segs × 2 ancres');
  assert.ok(Math.abs(seg.data[0] - 40) < 1e-4 && Math.abs(seg.data[1] - 190) < 1e-4, 'contour ancre 0 (px 40,200) : ×1 → (40,190)');
  assert.ok(Math.abs(seg.data[27] - 50) < 1e-4 && Math.abs(seg.data[28] - 170) < 1e-4, 'contour ancre 1 (px 50,200) : ×3 → (50,170) — MÊME facteur que le fill (T7.d #10 stride 9 : ancre 1 seg 0 @ 3×9=27)');
  assert.equal((seg.data[28] - 200) / (seg.data[1] - 200), mesh.insts[9] / mesh.insts[4], 'ratio contour == ratio i_scale (fill+contour SYNC)');
});

test('T7C3b : path à scale 1 — sommets UNITÉ, i_scale=1, contour ×1 : BYTE-IDENTIQUE au path sans groupe (aucune régression)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const child = mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff), stroke: COLOR(0xff0000ff), width: C(2) }, { t: 'path' });
  const base = pack({ feeds: 0, nodes: [child] }, [], 0).draws;
  const g1 = pack({ feeds: 0, nodes: [{ t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: C(1) } }, { ...child, parent: 0 }] }, [], 0).draws;
  const bm = base.find((d) => d.k === 'mesh'), gm = g1.find((d) => d.k === 'mesh');
  assert.deepEqual(Array.from(gm.verts), Array.from(bm.verts), 'sommets IDENTIQUES (unité)');
  assert.deepEqual(Array.from(gm.insts), Array.from(bm.insts), 'insts IDENTIQUES (i_scale=1)');
  assert.deepEqual(Array.from(g1.find((d) => d.k === 'seg').data), Array.from(base.find((d) => d.k === 'seg').data), 'contour IDENTIQUE (×1)');
  assert.equal(gm.insts[4], 1, 'i_scale = 1');
});

test('T7C3c : la tolérance de tessellation suit maxScale — un path COURBE à scale 8 est tessellé PLUS FIN (plus de sommets) qu\'à scale 1', () => {
  const cmds = [{ c: 'M', xs: [0, 0] }, { c: 'C', xs: [14, 0, 14, 14, 0, 14] }, { c: 'L', xs: [-14, 7] }, { c: 'Z', xs: [] }];
  const vc = (s) => pack({
    feeds: 0,
    nodes: [{ t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: C(s) } }, mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path', parent: 0 })],
  }, [], 0).draws.find((d) => d.k === 'mesh').vertCount;
  const v1 = vc(1), v8 = vc(8);
  assert.ok(v8 > v1, `scale 8 tessellé plus fin (${v8} sommets > ${v1} à scale 1) — la courbe suit la tolérance 0.25/maxScale`);
});

test('T7C3d : une ancre à échelle f32-nulle (0 exact OU denormal 1e-300) est OMISE du fill ET du contour (collapse invisible + ib aligné)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(0) } },
      mkNode({ d: { p: 'path', cmds }, at: COORD(BAR(0), C(100)), fill: COLOR(0x8844ffff), stroke: COLOR(0xff0000ff), width: C(2) }, { t: 'path', parent: 0 }),
    ],
  }, [Float64Array.from([2, 0, 3, 1e-300])], 4); // ancre 1 : échelle 0 exacte ; ancre 3 : 1e-300 (denormal → f32 0) ⇒ TOUTES DEUX OMISES
  const mesh = draws.find((d) => d.k === 'mesh');
  assert.equal(mesh.count, 2, 'ancres 1 (0) ET 3 (1e-300 f32-nulle) OMISES du fill');
  assert.deepEqual(mesh.ib, [0, 2], 'ib fill = ancres SERVIES (0 et 2)');
  assert.deepEqual([...new Set(draws.find((d) => d.k === 'seg').ib)], [0, 2], 'ib contour = MÊMES ancres — fill+contour alignés');
  assert.equal(mesh.insts[4], 2, 'ancre 0 : i_scale = 2');
  assert.equal(mesh.insts[9], 3, 'ancre 2 : i_scale = 3 (ancres 1 et 3 omises, PAS de trou dans les insts)');
});

test('T7C4 : contour de path multi-ancre — i_anchor per-instance = l\'ancre px (seg data [6][7], DISTINCT par ancre, ≡ i_pos du fill) + segMode 1', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(BAR(0), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path' })],
  }, [Float64Array.from([10, 20])], 2); // 2 ancres : bar 0 px (40,200), bar 1 px (50,200)
  const seg = draws.find((d) => d.k === 'seg');
  const mesh = draws.find((d) => d.k === 'mesh');
  assert.equal(seg.segMode, 1, 'contour = mode 1 (rot animé autour de i_anchor PER-INSTANCE)');
  assert.deepEqual([seg.data[6], seg.data[7]], [40, 200], 'seg 0 (ancre 0) i_anchor = px (40,200)');
  assert.deepEqual([seg.data[3 * 9 + 6], seg.data[3 * 9 + 7]], [50, 200], 'seg 3 (ancre 1) i_anchor = px (50,200) — DISTINCT par ancre (borne levée)');
  assert.ok(Math.abs(seg.data[6] - mesh.insts[0]) < 1e-9 && Math.abs(seg.data[7] - mesh.insts[1]) < 1e-9, 'i_anchor ancre 0 ≡ i_pos du fill mesh (le MÊME pivot que le fill tourne)');
});

test('P15g : fermeture d\'outline TOURNÉE π/2 — rx/ry appliqués au segment de fermeture (les y comptent)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 0,
    nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), rotate: C(Math.PI / 2), fill: COLOR(0x8844ffff) }, { t: 'path' })],
  }, [], 0);
  const o = draws.find((d) => d.k === 'seg').data;
  // rot π/2 : R(x,y) = (−y, x). A(0,−10)→(10,0) B(10,10)→(−10,10) C(−10,10)→(−10,−10) ; ancre (90,200)
  const P = (x, y) => [90 - y, 200 + x];
  const A = P(0, -10), B = P(10, 10), Cc = P(-10, 10);
  const segs = [[...A, ...B], [...B, ...Cc], [...Cc, ...A]];
  assert.equal(o.length / 9, 3, '3 segments (2 côtés + fermeture)');
  for (let s = 0; s < 3; s++) for (let k = 0; k < 4; k++) assert.ok(Math.abs(o[s * 9 + k] - segs[s][k]) < 1e-3, `seg ${s}[${k}]`);
});

test('P15h : sparkline lo>0 + trou na — normalisation sur [lo,hi] RÉELS (jamais 0), bins sans barre morte', () => {
  const col = Float64Array.from([5, 10, 5, 10, NaN, 10, 5, 5]); // lo=5 hi=10 (na ignoré)
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ content: F(0), at: COORD({ p: 'screen', f: 'cx' }, { p: 'screen', f: 'cy' }, 'screen'), w: C(4), h: C(20), stroke: COLOR(0xffffffff) }, { t: 'sparkline' })],
  }, [col], 8);
  const d = draws[0];
  // 4 bins de 2 : [5,10] [5,10] [na,10] [5,5] → barres verticales bins 0,1 seulement + 3 liaisons = 5
  assert.equal(d.count, 5);
  const f = d.data;
  assert.equal(f[1], 180, 'min RÉEL 5 → bas de boîte (cy=170, h=20) — lo n\'est PAS 0');
  assert.equal(f[3], 160, 'max 10 → haut de boîte');
});

test('P15i : run kerning — halfs et tint du quad unique exacts', () => {
  const HR = { ...HOSTS, run: (text, size) => ({ u0: 0.1, v0: 0.2, u1: 0.3, v1: 0.4, w: 40, h: 14, dx: 1, dy: -11, advance: 41, texture: 'RUNTEX', sdf: 1 }) };
  const plan2 = { v: 'scene-plan-v1', nodes: [mkNode({ content: { p: 'str', v: 'Année' }, at: COORD(C(1), C(100)), size: C(12), color: COLOR(0x11aa55ff) }, { t: 'text' })], events: [], pools: [], ambient: [], feeds: 0, budgets: { ops: 1, instances: 1 } };
  assert.equal(validateScenePlanShape(plan2, 0).ok, true);
  const dr = packScene(materializeDrawScene(compileDrawProgram(plan2), [], 0), VIEW, HR);
  const rf = dr[0].data;
  const ru = new Uint32Array(rf.buffer);
  assert.deepEqual([rf[2], rf[3]], [20, 7], 'halfs = w/2, h/2');
  assert.equal(ru[9], rgbaToLE(0x11aa55ff, 1), 'tint du run');
});

// ── P16 — 3e batch (leçon du sweep : le fold strate-a absorbe les const AVANT le pack —
// les chaînes pack-side ne s'exercent que par screen/gen/per/anchor ; rgbaToLE pinné en
// LITTÉRAUX indépendants ; ??-chaînes paint au bord couleur-0 ; orbite π/6 pleine) ──

const SCR = (f) => ({ p: 'screen', f });
const oneSize = (pv, forge = false) => pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(0), C(0)), size: pv, fill: COLOR(0xffffffff) }, { t: 'square' })] }, [], 0, { forge }).draws[0].data[2] * 2;

test('P16a : rgbaToLE — littéraux INDÉPENDANTS (jamais la fonction contre elle-même)', () => {
  assert.equal(rgbaToLE(0x11aa55ff, 1), 0xFF55AA11 >>> 0, 'plan RGBA→mémoire LE ABGR');
  assert.equal(rgbaToLE(0x102030ff, 0.5), 0x80302010 >>> 0, 'alphaMul 0.5 → a=0x80 (round)');
  assert.equal(rgbaToLE(0xffffffff, -1), 0x00ffffff >>> 0, 'alphaMul clampé bas');
  assert.equal(rgbaToLE(0x000000ff, 9), 0xff000000 >>> 0, 'alphaMul clampé haut');
});

test('P16b : scalarAt pack-side — matrice ops via SCREEN (non foldable), neg, /0→na→défaut, dur/span/color scalaires', () => {
  // screen.h = 300 (rect du VIEW)
  assert.equal(oneSize(MOD('+', SCR('h'), C(3))), 303);
  assert.equal(oneSize(MOD('-', SCR('h'), C(3))), 297);
  assert.equal(oneSize(MOD('*', SCR('h'), C(0.1))), 30);
  assert.equal(oneSize(MOD('/', SCR('h'), C(4))), 75);
  assert.equal(oneSize(MOD('%', SCR('h'), C(7))), 6, '300 % 7');
  assert.equal(oneSize({ p: 'neg', a: MOD('-', SCR('h'), C(310)) }), 10, 'neg(−10) = 10');
  assert.equal(oneSize(MOD('/', SCR('h'), C(0))), 8, '/0 = non-fini → na → défaut size 8');
  assert.equal(oneSize({ p: 'dur', ms: 500 }), 500, 'dur scalaire = ms');
  assert.equal(oneSize({ p: 'span', bars: 5 }), 5, 'span scalaire = bars');
  assert.equal(oneSize(MOD('+', SCR('left'), SCR('top'))), 60, 'screen left+top = 40+20');
  assert.equal(oneSize(MOD('-', SCR('right'), SCR('bottom'))), 320, 'right−bottom = 640−320');
});

test('P16c : gens à ARITÉ COURTE — fallback 0 exact (jamais 1, jamais ||-décalé)', () => {
  // forge (T7.a) : l'arité courte est morte à la FRONTIÈRE (schémas d'args — hold 2..2,
  // sweep 2..2, lerp 3..3) ; le fallback genBase reste la DÉFENSE totale du pack
  // (classe DG-guard4 — un pack pré-schémas/hostile ne fait jamais jeter le paint)
  const gen = (g, args) => ({ p: 'gen', g, args });
  assert.equal(oneSize(gen('hold', []), true), 0);
  assert.equal(oneSize(gen('sweep', []), true), 0);
  assert.equal(oneSize(gen('lerp', []), true), 0);
});

// ═══ T7.a a3 — RATIFICATIONS : nesting-at (ordre xfPoint), group-per-freeze, ceinture n-gons ═══

test('P13c (RATIFIÉ T7.a) : nesting-at — pivots IMBRIQUÉS, ordre inner→outer PINNÉ (IV-group-nesting-at)', () => {
  // G1 pivot (60,200) scale 2 ; G2 pivot (80,200) rot π/2 ; enfant (90,200).
  // inner→outer : G2 d'abord → (80,210) ; puis G1 ×2 → (100,220).
  // L'ordre INVERSE donnerait (80,240) — le pin discrimine (dérivation r1 A-F2 T3
  // ratifiée : le comportement réel EST inner→outer, gelé ici).
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: COORD(C(2), C(100)), scale: C(2) } },
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { at: COORD(C(4), C(100)), rotate: C(1.5707963267948966) } },
      mkNode({ at: COORD(C(5), C(100)), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 1 }),
    ],
  }, [], 1);
  const d = draws[0];
  assert.equal(d.space, 'px', 'pivots ancêtres ⇒ px-space');
  assert.ok(Math.abs(d.data[0] - 100) < 1e-4 && Math.abs(d.data[1] - 220) < 1e-4,
    `inner→outer exact — reçu (${d.data[0]}, ${d.data[1]}), l'ordre inverse donnerait (80, 240)`);
  assert.equal(d.data[2], 8, 'tailles × Π scales de la chaîne');
});

test('IV-group-per-freeze (RATIFIÉ T7.a) : les per des props de CONTENEUR gèlent à la rangée 0', () => {
  // Limitation v1 CONSIGNÉE (T3, adjugée C10 r3 T4.c) et RATIFIÉE ici : groupFx lit les
  // props du conteneur à row 0 — les DEUX rangées du repeat portent l'opacité vals[0],
  // jamais vals[1] (le jour où la loi change, ce pin force la décision consciente).
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { opacity: { p: 'per', vals: [C(0.25), C(0.75)] } } },
      mkNode({ at: COORD(C(1), C(100)), r: C(4), fill: COLOR(0xffffffff) }, { parent: 1 }),
    ],
  }, [], 1);
  assert.equal(draws.length, 2, 'deux rangées');
  const a0 = new Uint32Array(draws[0].data.buffer)[5];
  const a1 = new Uint32Array(draws[1].data.buffer)[5];
  assert.equal(a0, rgbaToLE(0xffffffff, 0.25), 'rangée 0 : opacité de groupe vals[0]');
  assert.equal(a1, rgbaToLE(0xffffffff, 0.25), 'rangée 1 : GELÉE à vals[0] (jamais 0.75 — la loi row-0)');
});

test('T7.a a3 : ceinture n-gons au pack — n FORGÉ fractionnaire/hors-bornes round+clamp (pick ≡ fs)', () => {
  // La frontière refuse désormais (geomN const-int 3..64 au validateur) — la ceinture
  // pack reste la défense (classe DG-guard4) : un pack forgé rond/clampe, jamais un
  // n-gon fractionnaire au fs pendant que le pick arrondit (INFO r8 T4.a, fermée).
  const polyParam = (npv, feeds = [], n = 0) => pack({
    feeds: feeds.length,
    nodes: [mkNode({ at: n > 0 ? COORD(BAR(0), C(0)) : COORD(C(0), C(0)), r: C(4), fill: COLOR(0xffffffff), n: npv }, { t: 'poly' })],
  }, feeds, n, { forge: true }).draws[0].data[8];
  // chemin HISSÉ (n const — le seul légal-forgeable en const)
  assert.equal(polyParam(C(5.5)), 6, 'n 5.5 forgé → 6 (round, ≡ pick)');
  assert.equal(polyParam(C(700)), 64, 'n 700 forgé → POLY_N_MAX (clamp)');
  assert.equal(polyParam(C(1)), 3, 'n 1 forgé → 3 (plancher)');
  assert.equal(polyParam(C(5)), 5, 'n légal INTACT (byte-neutre)');
  // chemin PER-INSTANCE (n forgé NON-const : feed → la ceinture par-instance mord)
  assert.equal(polyParam(F(0), [Float64Array.from([5.5])], 1), 6, 'n feed 5.5 forgé → 6 (ceinture per-instance)');
});

test('P16d : paintAt — token via per (rangées), pair settle b, chaîne ??-fallback au bord COULEUR-0', () => {
  // per de tokens dans un repeat : chaque rangée SA couleur de palette
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({ at: COORD(C(1), C(100)), size: C(4), fill: { p: 'per', vals: [{ p: 'token', t: 'up' }, { p: 'token', t: 'down' }] } }, { parent: 0 }),
    ],
  }, [], 0);
  assert.equal(new Uint32Array(draws[0].data.buffer)[5], rgbaToLE(0x11aa55ff, 1), 'rangée 0 : token up');
  assert.equal(new Uint32Array(draws[1].data.buffer)[5], rgbaToLE(0xee3344ff, 1), 'rangée 1 : token down');
  // pair de couleurs : settle = côté b
  const { draws: d2 } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(1), C(100)), size: C(4), fill: { p: 'pair', a: COLOR(0xff0000ff), b: COLOR(0x00ff00ff) } })] }, [], 0);
  assert.equal(new Uint32Array(d2[0].data.buffer)[5], rgbaToLE(0x00ff00ff, 1), 'pair : b (settle)');
  // stroke = COULEUR 0 (transparent noir VALIDE) — la chaîne ?? ne doit PAS retomber sur color
  const { draws: d3 } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(1), C(100)), size: C(4), fill: COLOR(0xffffffff), stroke: COLOR(0x00000000), width: C(2), color: COLOR(0xff0000ff) })] }, [], 0);
  const u3 = new Uint32Array(d3[0].data.buffer);
  assert.equal(u3[6], 0, 'stroke déclaré 0x00000000 TIENT (?? distingue null de 0)');
  // image : color 0 explicite ≠ blanc défaut
  const { draws: d4 } = pack({ feeds: 0, nodes: [mkNode({ content: { p: 'str', v: 'logo' }, at: COORD(C(2), C(100)), color: COLOR(0x00000000) }, { t: 'image' })] }, [], 0);
  assert.equal(new Uint32Array(d4[0].data.buffer)[9], 0, 'tint image = couleur 0 déclarée, PAS 0xffffffff');
});

test('P16e : circle = stroke-only — fill ABSENT (null), stroke retombe sur color, width défaut 1.5', () => {
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(1), C(100)), r: C(5), color: COLOR(0x2266ccff) }, { t: 'circle' })] }, [], 0);
  const d = draws[0];
  const u = new Uint32Array(d.data.buffer);
  assert.equal(u[5], 0, 'circle : fill null (jamais via color)');
  assert.equal(u[6], rgbaToLE(0x2266ccff, 1), 'stroke ← color');
  assert.equal(d.data[7], 1.5, 'width défaut 1.5');
});

test('P16f : opacité — foldée par la CHAÎNE de groupes, clamp [0,1], zéro EXPLICITE éteint, na neutre', () => {
  const nest = (opGroup, opNode) => pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: opGroup } },
      mkNode({ at: COORD(C(1), C(100)), size: C(4), fill: COLOR(0xffffffff), ...(opNode !== undefined ? { opacity: opNode } : {}) }, { parent: 0 }),
    ],
  }, [], 0).draws[0];
  assert.equal(new Uint32Array(nest(C(0.5)).data.buffer)[5] >>> 24, 128, 'groupe 0.5 → a=0x80');
  assert.equal(new Uint32Array(nest(C(3)).data.buffer)[5] >>> 24, 255, 'sur-1 clampé');
  assert.equal(new Uint32Array(nest(C(-2)).data.buffer)[5] >>> 24, 0, 'négatif clampé 0');
  assert.equal(new Uint32Array(nest(C(0.5), C(0)).data.buffer)[5] >>> 24, 0, 'nœud opacity 0 EXPLICITE éteint (?? pas ||)');
  assert.equal(new Uint32Array(nest(MOD('/', C(0), C(0))).data.buffer)[5] >>> 24, 255, 'opacité na (0/0 foldé) = neutre');
});

test('P16g : xfPoint π/6 — les QUATRE termes de la rotation vivent (fixture non-dégénérée)', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: COORD(C(0), C(0)), rotate: C(Math.PI / 6), scale: C(2) } },
      mkNode({ at: COORD(C(2), C(50)), size: C(4), fill: COLOR(0xffffffff) }, { parent: 0 }),
    ],
  }, [], 0);
  // pivot px=(40,400) ; enfant px=(60,300) → d=(20,−100)·2=(40,−200) ; R30° : x=40+cos·40−sin·(−200), y=400+sin·40+cos·(−200)
  const cr = Math.cos(Math.PI / 6), sr = Math.sin(Math.PI / 6);
  const ex = 40 + cr * 40 - sr * -200, ey = 400 + sr * 40 + cr * -200;
  const f = draws[0].data;
  assert.ok(Math.abs(f[0] - ex) < 1e-3 && Math.abs(f[1] - ey) < 1e-3, `orbite π/6+scale (${f[0]},${f[1]}) ≠ (${ex},${ey})`);
});

test('P16h : classification pair MIXTE — une jambe ancre ⇒ px (jamais data), les 2 jambes data ⇒ data', () => {
  const mk = (a, b) => pack({ feeds: 1, nodes: [mkNode({ at: { p: 'pair', a, b }, color: COLOR(0xffffffff) }, { t: 'line' })] }, [Float64Array.from([100, 110])], 2).draws[0];
  assert.equal(mk(COORD(C(0), C(100)), COORD({ p: 'anchor', base: C(1), dxPx: 5 }, C(110))).space, 'px', 'jambe ancre ⇒ px');
  const { draws } = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff) })] }, [Float64Array.from([100, 110])], 2);
  assert.equal(draws[0].space, 'data', 'contrôle : pur-data reste data');
});

test('P16i : backdrop — sans fill NI color = AUCUN draw ; via color = dessiné', () => {
  const none = pack({ feeds: 0, nodes: [mkNode({}, { t: 'backdrop' })] }, [], 0);
  assert.equal(none.draws.length, 0, 'backdrop sans peinture : rien (pas de quad fantôme)');
  const viaColor = pack({ feeds: 0, nodes: [mkNode({ color: COLOR(0x11223344) }, { t: 'backdrop' })] }, [], 0);
  assert.equal(viaColor.draws.length, 1);
  assert.equal(new Uint32Array(viaColor.draws[0].data.buffer)[5], rgbaToLE(0x11223344, 1), 'fallback ?? color');
});

test('P16i-b (T6) : anti-dérive SCREEN_FIELDS — le switch screen de scalarAt couvre CHAQUE champ clos, valeurs exactes au rect', () => {
  // le validateur clôt les champs sur SCREEN_FIELDS (canvas.ts) ; le switch de scalarAt est
  // une COPIE INDÉPENDANTE — ce pin les rive : chaque champ résout sa valeur px EXACTE
  // (VIEW.rect = {x:40, y:20, w:600, h:300}), jamais le bras mort (null → r absent → défaut)
  const exact = { w: 600, h: 300, cx: 340, cy: 170, left: 40, right: 640, top: 20, bottom: 320 };
  assert.deepEqual(Object.keys(exact).sort(), [...SCREEN_FIELDS].sort(), 'la table du pin suit la source unique');
  for (const f of SCREEN_FIELDS) {
    const { draws } = pack({
      feeds: 0,
      nodes: [mkNode({ at: COORD(C(1), C(100)), r: { p: 'screen', f }, fill: COLOR(0xffffffff) })],
    }, [], 0);
    assert.equal(draws[0].data[2], exact[f], `screen.${f} → ${exact[f]}`);
  }
});

test('P16j : sparkline — gardes fenêtre<2 et série PLATE = aucun draw ; X des bins exacts', () => {
  const spark = (col, n, w = 4) => pack({
    feeds: 1,
    nodes: [mkNode({ content: F(0), at: COORD(SCR('cx'), SCR('cy'), 'screen'), w: C(w), h: C(20), stroke: COLOR(0xffffffff) }, { t: 'sparkline' })],
  }, [col], n).draws;
  assert.equal(spark(Float64Array.from([5]), 1).length, 0, 'fenêtre < 2 barres : rien');
  assert.equal(spark(Float64Array.from([7, 7, 7, 7]), 4).length, 0, 'série plate (hi==lo) : rien');
  const d = spark(Float64Array.from([0, 10, 5, 10, 0, 10, 5, 0]), 8)[0];
  const f = d.data;
  // w=4, cx=340 → x(t)=338+4t ; bin p : t=(p+0.5)/4 → x = 338.5, 339.5, 340.5, 341.5
  assert.ok(Math.abs(f[0] - 338.5) < 1e-4 && Math.abs(f[2] - 338.5) < 1e-4, 'barre min-max bin 0 : x vertical exact');
  // liaison bin0→bin1 : (338.5, y(10)) → (339.5, y(10)) ; f = [bar0, liaison?...] — la 2e barre est un seg vertical à 339.5
  const xs = [];
  for (let s = 0; s < d.count; s++) xs.push(f[s * 9], f[s * 9 + 2]);
  for (const x of xs) assert.ok(x >= 338.5 - 1e-4 && x <= 341.5 + 1e-4, 'tous les x dans les centres de bins');
});

test('P16k : text — contenu COLONNE na ⇒ label "na" dessiné (total), size défaut 12 aux métriques glyphe', () => {
  const col = Float64Array.from([NaN, 42]);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ content: F(0), at: COORD(BAR(0), C(100)) }, { t: 'text' })],
  }, [col], 2);
  // barre 0 : na → 'na' (2 glyphes) ; barre 1 : '42' (2 glyphes) — batch par texture = 1 draw/barre
  const total = draws.reduce((s, d) => s + d.count, 0);
  assert.equal(total, 4, "'na' + '42' = 4 quads");
  const g = HOSTS.glyph('n', 12);
  assert.ok(Math.abs(draws[0].data[2] - g.w / 2) < 1e-4, 'métriques à size DÉFAUT 12');
});

// ── P17 — batch final (adjudication du sweep : paint SCALAIRE légal, coords screen à
// composantes num, comète x-absent, pureté mod/axes mixtes, screen.w, fenêtre=2,
// repeat count 0, stroke-0 du path, sparkline pair-at dégradé) ──

test('P17a : paint par SCALAIRE (expression u32) — fill C(num) ≡ COLOR (le case colonne-couleur)', () => {
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(1), C(100)), size: C(4), fill: C(0x2266ccff) })] }, [], 0);
  assert.equal(new Uint32Array(draws[0].data.buffer)[5], rgbaToLE(0x2266ccff, 1), 'num → >>>0 → couleur');
});

test('P17b : coord space SCREEN à composantes NUM = px BRUTS (jamais l\'affine data)', () => {
  const { draws } = pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(340), C(170), 'screen'), size: C(4), fill: COLOR(0xffffffff) })] }, [], 0);
  assert.equal(draws[0].space, 'px');
  assert.deepEqual([draws[0].data[0], draws[0].data[1]], [340, 170], 'px logiques directs');
});

test('P17c : x ABSENT en px-space = barre LIVE (comète) — sx·lastBar+tx exact', () => {
  const y = Float64Array.from([100, 110, 120]);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(null, { p: 'anchor', base: F(0), dxPx: -8 }), size: C(4), fill: COLOR(0xffffffff) })],
  }, [y], 3);
  // lastBar = 2 → x = 10·2+40 = 60 ; l'ancre force px
  assert.equal(draws[0].space, 'px');
  assert.equal(draws[0].data[0], 60, 'comète : x = sx·lastBar+tx');
});

test('P17d : pureté — mod à jambe SCREEN et axe y SCREEN cassent la classe data', () => {
  const y = Float64Array.from([100, 110]);
  const mk = (at) => pack({ feeds: 1, nodes: [mkNode({ at, r: C(3), fill: COLOR(0xffffffff) })] }, [y], 2).draws[0];
  assert.equal(mk(COORD(MOD('+', BAR(0), SCR('w')), F(0))).space, 'px', 'mod(bar, screen) ⇒ px');
  assert.equal(mk(COORD(BAR(0), SCR('cy'))).space, 'px', 'axe y screen ⇒ px');
});

test('P17e : screen.w scalaire + fenêtre sparkline EXACTEMENT 2 barres = dessinée', () => {
  const oneS = (pv) => pack({ feeds: 0, nodes: [mkNode({ at: COORD(C(0), C(0)), size: pv, fill: COLOR(0xffffffff) }, { t: 'square' })] }, [], 0).draws[0].data[2] * 2;
  assert.equal(oneS({ p: 'screen', f: 'w' }), 600);
  const d = pack({
    feeds: 1,
    nodes: [mkNode({ content: F(0), at: COORD(SCR('cx'), SCR('cy'), 'screen'), w: C(4), h: C(20), stroke: COLOR(0xffffffff) }, { t: 'sparkline' })],
  }, [Float64Array.from([5, 10])], 2).draws;
  assert.ok(d.length === 1 && d[0].count >= 1, 'fenêtre = 2 (la borne) : dessinée');
});

test('P17f : repeat count 0 — ZÉRO rangée (l\'invariant per ≡ produit ; jamais « 1 par défaut »)', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 0, props: {} },
      mkNode({ at: COORD(C(1), C(100)), size: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
    ],
  }, [], 0);
  assert.equal(draws.length, 0, 'count 0 = éteint');
});

test('P17g : path stroke COULEUR-0 explicite tient (?? au site path) ; sparkline at=pair = dégradé silencieux', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 0,
    nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0xff0000ff), stroke: COLOR(0x00000000), width: C(2), color: COLOR(0x00ff00ff) }, { t: 'path' })],
  }, [], 0);
  const outline = draws.find((dd) => dd.k === 'seg');
  assert.equal(new Uint32Array(outline.data.buffer)[5], 0, 'stroke 0x00000000 déclaré ≠ retombée color');
  const spark = pack({
    feeds: 1,
    nodes: [mkNode({ content: F(0), at: { p: 'pair', a: COORD(C(0), C(0)), b: COORD(C(1), C(1)) }, w: C(4), h: C(20) }, { t: 'sparkline' })],
  }, [Float64Array.from([5, 10, 7])], 3).draws;
  assert.equal(spark.length, 0, 'at=pair sur sparkline : aucun draw, aucun throw');
});

// ── P18 — purge r1 (A-F1 MEDIUM) : les 4 sites per-row du fix RESTÉS sans pin — text
// (wrapper + per-unwrap textAt), pathRot, val sparkline — chacun tué par valeur exacte
// par-rangée ; + fenêtre ZOOMÉE (A-F3 : la borne i<i1 n'était « équivalente » que par
// fixture i1 ≥ n — sous zoom la barre ajoutée est RÉELLE ⇒ pinnée, classe 6 retirée) ──

test('P18a : per-row TEXT — content per[str] : chaque rangée SES glyphes (wrapper text + per-unwrap textAt)', () => {
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({ content: { p: 'per', vals: [{ p: 'str', v: 'A' }, { p: 'str', v: 'B' }] }, at: COORD(C(1), C(100)), size: C(10) }, { t: 'text', parent: 0 }),
    ],
  }, [], 0);
  assert.equal(draws.length, 2, '1 draw texte par rangée');
  const gA = HOSTS.glyph('A', 10), gB = HOSTS.glyph('B', 10);
  assert.ok(Math.abs(draws[0].data[5] - gA.u0) < 1e-6, 'rangée 0 : uv du glyphe A');
  assert.ok(Math.abs(draws[1].data[5] - gB.u0) < 1e-6, 'rangée 1 : uv du glyphe B (per-unwrap AU ROW)');
});

test('P18b : per-row PATH ROTATE — rangée 0 droite, rangée 1 tournée π/2 (pathRot lit row)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 0,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), rotate: { p: 'per', vals: [C(0), C(Math.PI / 2)] }, fill: COLOR(0x8844ffff) }, { t: 'path', parent: 0 }),
    ],
  }, [], 0);
  const segs = draws.filter((d) => d.k === 'seg');
  assert.equal(segs.length, 2, '1 outline par rangée');
  // rangée 0 : A=(0,−10) brut → (90,190) ; rangée 1 : R(π/2)(x,y)=(−y,x) → A→(10,0) → (100,200)
  assert.ok(Math.abs(segs[0].data[0] - 90) < 1e-3 && Math.abs(segs[0].data[1] - 190) < 1e-3, 'rangée 0 droite');
  assert.ok(Math.abs(segs[1].data[0] - 100) < 1e-3 && Math.abs(segs[1].data[1] - 200) < 1e-3, 'rangée 1 tournée');
});

test('P18c : per-row SPARKLINE — content per[col] : chaque rangée SA série (val lit row)', () => {
  const colA = Float64Array.from([0, 10, 0, 10]); // dents
  const colB = Float64Array.from([5, 5, 5, 20]); // plat + pic final
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({ content: { p: 'per', vals: [F(0), F(1)] }, at: COORD(SCR('cx'), SCR('cy'), 'screen'), w: C(4), h: C(20), stroke: COLOR(0xffffffff) }, { t: 'sparkline', parent: 0 }),
    ],
  }, [colA, colB], 4);
  assert.equal(draws.length, 2, '1 sparkline par rangée');
  // bins de 1 barre (w=4, n=4) ⇒ que des liaisons. Rangée 0 (dents [0,10]) : 1re liaison
  // y(0)=180 → y(10)=160 ; rangée 1 (plat 5 sur [5,20]) : y(5)=180 → y(5)=180.
  assert.equal(draws[0].data[1], 180, 'rangée 0 : départ bas (0)');
  assert.equal(draws[0].data[3], 160, 'rangée 0 : arrivée haut (10)');
  assert.equal(draws[1].data[3], 180, 'rangée 1 : PLAT — la série de SA colonne (val lit row)');
});

test('P18d : fenêtre ZOOMÉE (i1 < n) — la barre i1 est EXCLUE (borne stricte [i0,i1) sur données réelles)', () => {
  const y = Float64Array.from([10, 20, 30, 40, 50, 60]);
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) })] });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [y], 6);
  const zoom = { ...VIEW, i0: 1, i1: 4 };
  const d = packScene(scene, zoom, HOSTS)[0];
  assert.equal(d.count, 3, 'barres 1,2,3 — la barre 4 (réelle, y=50) reste HORS fenêtre');
  assert.deepEqual([d.data[20], d.data[21]], [3, 40], 'dernière instance = barre 3'); // T7.d #10 : stride shape 9→10, inst 2 @ 20
});

// ── P19 — purge r2 (A2-F1 LOW) : le cache de tessellation est keyé PAR NŒUD (nd.op) —
// deux paths DISTINCTS du même plan gardent chacun SA géométrie (un mis-key servirait
// le mesh du premier aux deux : toutes les fixtures n'avaient qu'UN path) ──

test('P19 : 2 paths distincts — chacun SON mesh (triangle 3 sommets ≠ pentagone 9), cache par nd.op', () => {
  const tri = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const pent = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [9.5, -3] }, { c: 'L', xs: [6, 8] }, { c: 'L', xs: [-6, 8] }, { c: 'L', xs: [-9.5, -3] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 0,
    nodes: [
      mkNode({ d: { p: 'path', cmds: tri }, at: COORD(C(1), C(100)), fill: COLOR(0xff0000ff) }, { t: 'path' }),
      mkNode({ d: { p: 'path', cmds: pent }, at: COORD(C(4), C(100)), fill: COLOR(0x00ff00ff) }, { t: 'path' }),
    ],
  }, [], 0);
  const meshes = draws.filter((d) => d.k === 'mesh');
  assert.equal(meshes.length, 2);
  assert.equal(meshes[0].vertCount, 3, 'triangle = 1 tri');
  assert.equal(meshes[1].vertCount, 9, 'pentagone = 3 tris — JAMAIS le mesh du triangle');
  assert.deepEqual([meshes[0].insts[0], meshes[1].insts[0]], [50, 80], 'chacun à SON ancre');
});

// ── P20 — purge r3 (A3-F1 LOW) : le fold d'OPACITÉ dans les tints, TOUTE la classe —
// r3 a trouvé le texte non-pinné (l'image l'était par P7) ; audit des 11 sites
// rgbaToLE(…, opacity) ⇒ un pin matrice couvre chaque site non-image (fill+stroke
// shapes, line, mesh insts, outline+fermeture, sparkline barre+liaison, cluster, run) ──

test('P20 : opacité de groupe 0.5 — byte alpha 128 sur CHAQUE tint de CHAQUE prim (la classe entière)', () => {
  const A = (u32) => u32 >>> 24;
  const wrap = (child) => pack({
    feeds: child.feeds ?? 0,
    nodes: [{ t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: C(0.5) } }, { ...child.node, parent: 0 }],
  }, child.cols ?? [], child.n ?? 0).draws;
  // square fill+stroke (pushShape L246/247)
  const sq = wrap({ node: mkNode({ at: COORD(C(1), C(100)), size: C(6), fill: COLOR(0xff0000ff), stroke: COLOR(0x00ff00ff), width: C(1) }, { t: 'square' }) })[0];
  const uSq = new Uint32Array(sq.data.buffer);
  assert.equal(A(uSq[5]), 128, 'fill shape');
  assert.equal(A(uSq[6]), 128, 'stroke shape');
  // line (L444)
  const ln = wrap({ node: mkNode({ at: { p: 'pair', a: COORD(C(0), C(100)), b: COORD(C(2), C(120)) }, color: COLOR(0xffffffff) }, { t: 'line' }) })[0];
  assert.equal(A(new Uint32Array(ln.data.buffer)[5]), 128, 'line');
  // path fill : mesh insts (L487) + outline dont FERMETURE (L505/510)
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const pd = wrap({ node: mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path' }) });
  const mesh = pd.find((d) => d.k === 'mesh');
  assert.equal(A(new Uint32Array(mesh.insts.buffer)[3]), 128, 'mesh inst');
  const outl = pd.find((d) => d.k === 'seg');
  const uO = new Uint32Array(outl.data.buffer);
  for (let s = 0; s < outl.count; s++) assert.equal(A(uO[s * 9 + 5]), 128, `outline seg ${s} (dont fermeture)`);
  // sparkline : barre min-max ET liaison (L552/558)
  const sp = wrap({
    node: mkNode({ content: F(0), at: COORD(SCR('cx'), SCR('cy'), 'screen'), w: C(4), h: C(20), stroke: COLOR(0xffffffff) }, { t: 'sparkline' }),
    feeds: 1, cols: [Float64Array.from([0, 10, 5, 10, 0, 10, 5, 0])], n: 8,
  })[0];
  const uSp = new Uint32Array(sp.data.buffer);
  for (let s = 0; s < sp.count; s++) assert.equal(A(uSp[s * 9 + 5]), 128, `sparkline seg ${s} (barres + liaisons)`);
  // text cluster (L601)
  const tx = wrap({ node: mkNode({ content: { p: 'str', v: '4' }, at: COORD(C(1), C(100)), size: C(10), color: COLOR(0x11aa55ff) }, { t: 'text' }) })[0];
  assert.equal(A(new Uint32Array(tx.data.buffer)[9]), 128, 'glyphe cluster');
  // text RUN (L586) — hôte run
  const HR = { ...HOSTS, run: () => ({ u0: 0, v0: 0, u1: 1, v1: 1, w: 40, h: 14, dx: 0, dy: 0, advance: 41, texture: 'RUNTEX', sdf: 1 }) };
  const planR = mkPlan({ feeds: 0, nodes: [{ t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: C(0.5) } }, mkNode({ content: { p: 'str', v: 'Année' }, at: COORD(C(1), C(100)), size: C(12), color: COLOR(0x11aa55ff) }, { t: 'text', parent: 0 })] });
  assert.equal(validateScenePlanShape(planR, 0).ok, true);
  const rn = packScene(materializeDrawScene(compileDrawProgram(planR), [], 0), VIEW, HR)[0];
  assert.equal(A(new Uint32Array(rn.data.buffer)[9]), 128, 'run kerning');
});

test('chaîne de groupes ×2 — l opacité COMPOSE (×) et la rotation COMPOSE (+), jamais écrasées par l ancêtre', () => {
  // A r3 T4.c (M-NEW-1/2) : aucune fixture n imbriquait 2 groupes d opacité/rotation —
  // « o *= » et « rot += » (groupFx) survivaient mués en « o = » / « rot = » (l ANCÊTRE
  // écraserait la composition de l enfant).
  const { draws } = pack({
    nodes: [
      mkNode({ opacity: C(0.5) }, { t: 'group' }),
      mkNode({ opacity: C(0.5) }, { t: 'group', parent: 0 }),
      mkNode({ at: COORD(C(1), C(100)), r: C(4), fill: COLOR(0xffffffff) }, { parent: 1 }),
    ],
  }, [], 0);
  const shape = draws.find((d) => d.k === 'shape');
  const u32 = new Uint32Array(shape.data.buffer, shape.data.byteOffset, shape.data.length);
  assert.equal(u32[5] >>> 24, 64, 'opacité 0,5 × 0,5 → round(255·0,25) = 64 (un écrasement par l ancêtre rendrait 128)');
  const { draws: dr } = pack({
    nodes: [
      mkNode({ rotate: C(0.5235987755982988) }, { t: 'group' }), // π/6
      mkNode({ rotate: C(0.5235987755982988) }, { t: 'group', parent: 0 }),
      mkNode({ at: COORD(C(1), C(100)), r: C(4), fill: COLOR(0xffffffff) }, { parent: 1 }),
    ],
  }, [], 0);
  const rs = dr.find((d) => d.k === 'shape');
  assert.ok(Math.abs(rs.data[4] - 1.0471975511965976) < 1e-6, `rotation π/6 + π/6 → π/3 packée en f32 (un écrasement rendrait π/6) ; réel ${rs.data[4]}`);
  // r4 T4.c (A-r4-2) : la 3e SŒUR du même idiome — sc *= gs — n était pas pinnée
  // (l omission-de-sœur, encore : opacity et rotate l étaient, pas scale)
  const { draws: ds } = pack({
    nodes: [
      mkNode({ scale: C(2) }, { t: 'group' }),
      mkNode({ scale: C(3) }, { t: 'group', parent: 0 }),
      mkNode({ at: COORD(C(1), C(100)), r: C(4), fill: COLOR(0xffffffff) }, { parent: 1 }),
    ],
  }, [], 0);
  const ss = ds.find((d) => d.k === 'shape');
  assert.equal(ss.data[2], 24, 'échelle 2 × 3 → rayon packé 4·6 = 24 (un écrasement par l ancêtre rendrait 8)');
});

test('comète data-space — x ABSENT = barre LIVE (lastBar), y absent ≠ live', () => {
  // T4.d blindage (INFO-r6-1 T4.c) : la branche x=null de coordData (comp(v.x, true))
  // n était couverte nulle part — un swap des flags live survivait. La comète = un
  // marqueur ancré à la DERNIÈRE barre (x live), y obligatoire.
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: { p: 'coord', x: null, y: F(0), space: 'data' }, r: C(4), fill: COLOR(0x11aa55ff) })],
  }, [Float64Array.from([100, 110, 120])], 3);
  const d = draws.find((x) => x.k === 'shape');
  assert.ok(d && d.space === 'data', 'précondition : la comète reste data-space');
  assert.equal(d.data[0], 2, 'x = lastBar (n−1 = 2) — la barre LIVE, jamais 0/null');
  assert.equal(d.data[1], 100, 'y RESTE per-instance (la barre 0 de l instance — SEUL x est live)');
});

// ── T6R.a — TOTALITÉ RUNTIME : la défense en profondeur DERRIÈRE la frontière ──────
// (registre §6ter items 1+3 + clamps de valeurs). Les plans forgés ci-dessous BYPASSENT
// validateScenePlanShape À DESSEIN : si la frontière glissait (table désynchronisée,
// forge du meta), le paint reste TOTAL — na mort-visible, JAMAIS un throw ni un NaN
// aux octets GPU. packScene(pres) est PUBLIC : le provider hostile est une entrée réelle.

// slots 5/6 du SHAPE = couleurs u32 BIT-CASTÉES (lues en f32 = NaN par construction) —
// la finitude s'asserte sur les slots GÉOMÉTRIQUES seuls.
const assertShapeFinite = (d) => {
  for (let j = 0; j < d.data.length; j++) {
    const s = j % 9;
    if (s === 5 || s === 6) continue;
    assert.ok(Number.isFinite(d.data[j]), `slot ${j} fini`);
  }
};

test('T6R-1 : per-barre FORGÉ à une position statique RESTANTE (rotate de path) — pack servi, valeur neutre, jamais « col en contexte statique »', () => {
  // T6R.b b1 : `opacity` (l'ancien porteur du pin) est ROUVERTE per-instance — le témoin
  // migre vers path.rotate, statique v1 GRAVÉ (per-barre forgé ⇒ na T6R.a ⇒ rotation 0).
  // NB l'ancien assert (alpha=1 sur opacity forgée [1,2,3]) passerait ENCORE par accident
  // (clamp ≥1 → 255) : sens mort — consigné TRIAGE t6rb, le pin per-instance vit en T6RB-1.
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), rotate: F(0), fill: COLOR(0x8844ffff) }, { t: 'path' })] });
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [Float64Array.from([1, 2, 3])], 3);
  const draws = packScene(scene, VIEW, HOSTS); // avant T6R.a : throw au paint (overlay mort, scene-overlay:82)
  const segs = draws.filter((d) => d.k === 'seg');
  assert.equal(segs.length, 1, 'mesh + contour servis (le path vit)');
  // rotate per-barre forgé → na → 0 : le sommet M=(0,−10) NON tourné → px (90, 190)
  assert.ok(Math.abs(segs[0].data[0] - 90) < 1e-3 && Math.abs(segs[0].data[1] - 190) < 1e-3, 'rotation MORTE-NEUTRE (0) — géométrie droite, jamais un garbage');
  for (const d of draws) {
    const [arr, stride, colorSlot] = d.k === 'mesh' ? [d.insts, 5, 3] : [d.data, 9, 5]; // T7.c #3 mesh stride 5 ; T7.d #10 seg stride 8→9 (+i_amp [8]), colorSlot reste 5 (i_amp [8] est un float fini, vérifié)
    for (let j = 0; j < arr.length; j++) {
      if (j % stride === colorSlot) continue; // couleur u32 bit-castée
      assert.ok(Number.isFinite(arr[j]), `slot ${j} fini (${d.k})`);
    }
  }
});

test('T6R-2 : classe FORGÉE en slot scalaire (token en size) — défaut servi, jamais « résidu non scalaire » au paint', () => {
  const plan = mkPlan({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(10), 'screen'), size: { p: 'token', t: 'up' }, fill: COLOR(0xffffffff) })] });
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [], 1);
  const draws = packScene(scene, VIEW, HOSTS);
  assert.equal(draws.length, 1);
  assertShapeFinite(draws[0]); // size mort → défaut fini
  // PURGE r1 (A-F1) : « na ≡ prop ABSENTE » aux OCTETS — la finitude seule laissait
  // survivre un null→0 vierge (size 0 est fini) ; le contrôle épingle LA sémantique.
  const ctl = mkPlan({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(10), 'screen'), fill: COLOR(0xffffffff) })] });
  const dctl = packScene(materializeDrawScene(compileDrawProgram(ctl), [], 1), VIEW, HOSTS);
  assert.deepEqual(Array.from(draws[0].data), Array.from(dctl[0].data), 'octets ≡ plan sans size');
});

test('T6R-3 : provider pres HOSTILE (self/hover → NaN) — gates de feuilles : na → défauts, octets FINIS', () => {
  const plan = mkPlan({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(10), 'screen'), size: { p: 'self', f: 'x' }, glow: { p: 'gen', g: 'hover', args: [] }, fill: COLOR(0xffffffff) })] });
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [], 1);
  const evil = { self: () => NaN, hover: () => NaN };
  const draws = packScene(scene, VIEW, HOSTS, undefined, evil);
  assert.equal(draws.length, 1);
  assertShapeFinite(draws[0]); // NaN provider ⇒ défauts, jamais un NaN au stream
  // PURGE r1 (A-F1) : na ≡ props ABSENTES aux octets (size/glow morts = défauts EXACTS)
  const ctl = mkPlan({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(10), 'screen'), fill: COLOR(0xffffffff) })] });
  const dctl = packScene(materializeDrawScene(compileDrawProgram(ctl), [], 1), VIEW, HOSTS);
  assert.deepEqual(Array.from(draws[0].data), Array.from(dctl[0].data), 'octets ≡ plan sans size/glow');
  // PURGE r2 (A-F3) : la moitié ±INF du domaine — un gate NaN-seul (isFinite→!isNaN) laisserait fuir −Inf
  const evil2 = { self: () => -Infinity, hover: () => Infinity };
  const dinf = packScene(materializeDrawScene(compileDrawProgram(mkPlan({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(10), 'screen'), size: { p: 'self', f: 'x' }, glow: { p: 'gen', g: 'hover', args: [] }, fill: COLOR(0xffffffff) })] })), [], 1), VIEW, HOSTS, undefined, evil2);
  assert.deepEqual(Array.from(dinf[0].data), Array.from(dctl[0].data), '±Inf provider ⇒ mêmes octets que plan sans props');
});

test('T6R-4 : lerp sur feeds finis EXTRÊMES (±Inf/NaN intermédiaires) — gate de sortie gen : na → défaut, octets finis', () => {
  const plan = mkPlan({ feeds: 3, nodes: [mkNode({ at: COORD(BAR(0), C(10)), size: { p: 'gen', g: 'lerp', args: [F(0), F(1), F(2)] }, fill: COLOR(0xffffffff) })] });
  const prog = compileDrawProgram(plan);
  const feeds = [Float64Array.from([1e308]), Float64Array.from([-1e308]), Float64Array.from([0])];
  const scene = materializeDrawScene(prog, feeds, 1); // 1e308 + (−1e308 − 1e308)·0 = 1e308 + NaN — l'arithmétique déborde
  const draws = packScene(scene, VIEW, HOSTS);
  assert.equal(draws.length, 1);
  assertShapeFinite(draws[0]); // lerp débordé ⇒ na ⇒ défaut, jamais un NaN au stream
  // PURGE r1 (A-F1) : na ≡ prop ABSENTE aux octets
  const ctl = mkPlan({ feeds: 3, nodes: [mkNode({ at: COORD(BAR(0), C(10)), fill: COLOR(0xffffffff) })] });
  const dctl = packScene(materializeDrawScene(compileDrawProgram(ctl), feeds, 1), VIEW, HOSTS);
  assert.deepEqual(Array.from(draws[0].data), Array.from(dctl[0].data), 'octets ≡ plan sans size');
  // PURGE r2 (A-F3) : lerp(1e308, −1e308, 0.5) = −Inf (PAS NaN — l'autre moitié du domaine)
  const planInf = mkPlan({ feeds: 3, nodes: [mkNode({ at: COORD(BAR(0), C(10)), size: { p: 'gen', g: 'lerp', args: [F(0), F(1), { p: 'const', v: 0.5 }] }, fill: COLOR(0xffffffff) })] });
  const dinf = packScene(materializeDrawScene(compileDrawProgram(planInf), feeds, 1), VIEW, HOSTS);
  assert.deepEqual(Array.from(dinf[0].data), Array.from(dctl[0].data), '−Inf du lerp ⇒ mêmes octets que plan sans size');
});

test('T6R-5 : yProject HÔTE rendant NaN (log × prix ≤ 0) — composante morte ⇒ instance SKIPPÉE, ib aligné, octets finis', () => {
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), size: C(4), fill: COLOR(0xffffffff) })] });
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [Float64Array.from([10, -5, 20])], 3);
  const vlog = { ...VIEW, yProject: (p) => (p > 0 ? 400 - p : NaN) };
  const draws = packScene(scene, vlog, HOSTS);
  assert.equal(draws.length, 1);
  assert.equal(draws[0].data.length / 10, 2, 'la barre au prix ≤ 0 (yProject NaN) est SKIPPÉE — les 2 autres servies');
  assertShapeFinite(draws[0]); // jamais un NaN au stream
  assert.deepEqual(draws[0].ib, [0, 2], 'ib aligné aux barres SERVIES (identité pick intacte)');
});

test('T6R-6 : ancre sur base data DÉBORDANTE (affine ±Inf) — na propagé, instance skippée, la barre saine servie', () => {
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), { p: 'anchor', base: F(0), dxPx: 5 }), size: C(4), fill: COLOR(0xffffffff) })] });
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [Float64Array.from([1e308, 10])], 2);
  const draws = packScene(scene, VIEW, HOSTS); // sy·1e308 déborde −Inf → gate affine → null → l'ancre s'abstient
  assert.equal(draws.length, 1);
  assert.equal(draws[0].data.length / 10, 1, 'barre débordante skippée, la saine servie');
  assert.deepEqual(draws[0].ib, [1]);
  assertShapeFinite(draws[0]);
});

test('T6R-6b : ancre à base screen FINIE + dxPx extrême (le débordement naît À l\'ancre) — na, instance skippée', () => {
  const plan = mkPlan({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), { p: 'anchor', base: C(10), dxPx: 1.7976931348623157e308 }, 'screen'), size: C(4), fill: COLOR(0xffffffff) })] });
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [], 1);
  const draws = packScene(scene, VIEW, HOSTS); // 10 + MAX ≈ MAX (fini) ? non : base 10 finie, +MAX = MAX fini… on force : base MAX + dxPx MAX
  const plan2 = mkPlan({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), { p: 'anchor', base: C(1.7976931348623157e308), dxPx: 1.7976931348623157e308 }, 'screen'), size: C(4), fill: COLOR(0xffffffff) })] });
  const prog2 = compileDrawProgram(plan2);
  const scene2 = materializeDrawScene(prog2, [], 1);
  const draws2 = packScene(scene2, VIEW, HOSTS); // MAX + MAX = +Inf — le gate d'ANCRE seul peut l'attraper (pas d'affine en screen-space)
  // T7.k (RULING owner 2026-07-24) : le contrat BOUGE — MAX est f64-fini mais NON-f32 ;
  // l'ancien pin le servait (→ +Inf écrit au stream f32, sommet clippé) ; pxOrNull l'OMET
  // désormais (jamais un ±Inf au buffer). La borne « vivante » (f32-représentable) est
  // pinée par T7K-1/2 (1e38 et 3,2e38 PASSENT — pas de sur-déclenchement).
  assert.equal(draws.length, 0, 'base 10 + MAX = fini-f64 mais NON-f32 : OMISE (T7.k ferme la fenêtre)');
  assert.equal(draws2.length, 0, 'base MAX + MAX = +Inf : l\'ancre s\'abstient, zéro draw');
});

test('T6R-5b : gate AFFINE data — la moitié ±INF isolée (yProject sans NaN force la route px ; PAS d\'ancre : seul le gate affine attrape sx·raw = +Inf) — purge r4, A-r4-F2', () => {
  const plan = mkPlan({ feeds: 2, nodes: [mkNode({ at: COORD(F(0), F(1)), size: C(4), fill: COLOR(0xffffffff) })] });
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [Float64Array.from([1e308, 3]), Float64Array.from([50, 60])], 2);
  const vlog = { ...VIEW, yProject: (p) => 400 - p }; // px-route SANS NaN — le débordement vient de X (affine)
  const draws = packScene(scene, vlog, HOSTS);
  assert.equal(draws.length, 1);
  assert.equal(draws[0].data.length / 10, 1, 'barre à x = sx·1e308 = +Inf SKIPPÉE par le gate affine (un !isNaN la laisserait fuir)');
  assert.deepEqual(draws[0].ib, [1], 'la barre saine seule servie — ib aligné');
  assertShapeFinite(draws[0]);
});

// ── T6R.b — RÉOUVERTURE PER-BARRE (b1 : opacity per-instance ; ruling B' mono) ──────
// b1 rouvre `opacity` de TOUTE prim : opacAt résout à LA barre de l'instance (l'ANCRE
// pour path, bornBar pour l'éphémère, la barre LIVE pour backdrop/sparkline — ruling B'
// owner 2026-07-17 : les prims MONO-instance évaluent leurs feuilles per-barre, props
// ET when, à scene.lastBar — stable au scroll, JAMAIS la fenêtre). Un plan sans
// opacité per-barre garde le hoist per-rangée (parité T6R.a à l'octet près).

test('T6RB-1 : opacity per-barre (dot) — alpha PAR INSTANCE aux octets, trou na → défaut 1, clamp [0,1] au fold, classe data-space CONSERVÉE', () => {
  const y = Float64Array.from([10, 20, 30, 40, 50]);
  const o = Float64Array.from([0.5, NaN, 0.25, 2, -1]); // na → 1 ; 2 → clamp 1 ; −1 → clamp 0
  const { draws } = pack({
    feeds: 2,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff), opacity: F(1) })],
  }, [y, o], 5);
  assert.equal(draws.length, 1);
  const d = draws[0];
  assert.equal(d.space, 'data', 'opacity per-barre ne casse PAS la classe data-space (fold per-instance au stream)');
  assert.equal(d.count, 5);
  const u = new Uint32Array(d.data.buffer);
  assert.deepEqual([0, 1, 2, 3, 4].map((k) => u[k * 10 + 5]),
    [rgbaToLE(0x11aa55ff, 0.5), rgbaToLE(0x11aa55ff, 1), rgbaToLE(0x11aa55ff, 0.25), rgbaToLE(0x11aa55ff, 1), rgbaToLE(0x11aa55ff, 0)],
    'chaque instance SA barre : 0.5 / na→1 / 0.25 / clamp haut / clamp bas');
  assert.equal(d.alpha, 1, 'alphaDraw reste 1 (route couleurs — jamais alphaRoute sur per-barre)');
});

test('T6RB-2 : opacity per-barre — matrice des sites de fold (line, rect, text, image) : chaque instance SA barre', () => {
  const y = Float64Array.from([10, 20]);
  const o = Float64Array.from([0.5, 0.25]);
  const nodes = [
    mkNode({ at: COORD(BAR(0), F(0)), width: C(2), color: COLOR(0xffffffff), opacity: F(1) }, { t: 'line' }),
    mkNode({ at: COORD(BAR(0), F(0)), w: C(6), h: C(4), fill: COLOR(0xffffffff), opacity: F(1) }, { t: 'rect' }),
    mkNode({ content: { p: 'str', v: 'ab' }, at: COORD(BAR(0), F(0)), size: C(10), color: COLOR(0xffffffff), opacity: F(1) }, { t: 'text' }),
    mkNode({ content: { p: 'str', v: 'logo' }, at: COORD(BAR(0), F(0)), opacity: F(1) }, { t: 'image' }),
  ];
  const { draws } = pack({ feeds: 2, nodes }, [y, o], 2);
  const A = (v) => rgbaToLE(0xffffffff, v);
  const line = draws.find((d) => d.op === 0);
  const lu = new Uint32Array(line.data.buffer);
  assert.deepEqual([lu[5], lu[14]], [A(0.5), A(0.25)], 'line : alpha par seg-instance (T7.d #10 stride 9 : seg 1 @ 9+5=14)');
  const rect = draws.find((d) => d.op === 1);
  const ru = new Uint32Array(rect.data.buffer);
  assert.deepEqual([ru[5], ru[15]], [A(0.5), A(0.25)], 'rect : alpha par instance'); // T7.d #10 : stride shape 10, inst 1 fill @ 15
  const texts = draws.filter((d) => d.op === 2);
  assert.equal(texts.length, 2, 'un draw tex par instance-barre');
  assert.deepEqual(texts.map((d) => new Uint32Array(d.data.buffer)[9]), [A(0.5), A(0.25)], 'text : tint glyphe par instance');
  const imgs = draws.filter((d) => d.op === 3);
  assert.deepEqual(imgs.map((d) => new Uint32Array(d.data.buffer)[9]), [A(0.5), A(0.25)], 'image : tint par instance');
});

test('T6RB-3 : opacity per-barre au PATH — mesh ET contour suivent l\'ANCRE (per-instance), ib alignés aux deux draws', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const y = Float64Array.from([10, 20, 30]);
  const o = Float64Array.from([0.5, NaN, 0.25]);
  const { draws } = pack({ feeds: 2, nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(BAR(0), F(0)), fill: COLOR(0x8844ffff), opacity: F(1) }, { t: 'path' })] }, [y, o], 3);
  const A = (v) => rgbaToLE(0x8844ffff, v);
  const mesh = draws.find((d) => d.k === 'mesh');
  assert.equal(mesh.count, 3, '3 ancres = 3 instances de mesh');
  const mu = new Uint32Array(mesh.insts.buffer);
  assert.deepEqual([mu[3], mu[8], mu[13]], [A(0.5), A(1), A(0.25)], 'mesh : alpha par ANCRE (na → 1) — stride 5 (T7.c #3 +i_scale)');
  assert.deepEqual(mesh.ib, [0, 1, 2], 'ib mesh aligné');
  const seg = draws.find((d) => d.k === 'seg');
  assert.equal(seg.count, 9, '3 segs de contour × 3 ancres');
  const su = new Uint32Array(seg.data.buffer);
  assert.deepEqual([0, 3, 6].map((k) => su[k * 9 + 5]), [A(0.5), A(1), A(0.25)], 'contour : alpha par ANCRE (blocs de 3 segs)');
  assert.deepEqual(seg.ib, [0, 0, 0, 1, 1, 1, 2, 2, 2], 'ib contour aligné par ancre');
});

test('T6RB-4 : B\' (ruling owner) — mono-instance backdrop/sparkline : per-barre à la barre LIVE, stable au SCROLL ; when per-barre = présence ssi when(lastBar) ; n=0 total', () => {
  const o = Float64Array.from([0.2, 0.9]);
  const wA = Float64Array.from([1, 0]); // matche bar 0 SEULE (pas lastBar)
  const wB = Float64Array.from([0, 1]); // matche lastBar SEULE
  const s = Float64Array.from([5, 9]);
  const build = (nodes, feeds, n) => {
    const plan = mkPlan({ feeds: feeds.length, nodes });
    const v = validateScenePlanShape(plan, plan.feeds);
    assert.equal(v.ok, true, v.ok ? '' : v.error);
    return materializeDrawScene(compileDrawProgram(plan), feeds, n);
  };
  const SCROLLED = { ...VIEW, i0: 0, i1: 1 }; // scroll-back : bar 0 seule visible
  const sc1 = build([mkNode({ fill: COLOR(0xffffffff), opacity: F(0) }, { t: 'backdrop' })], [o, wA, wB, s], 2);
  for (const [view, why] of [[VIEW, 'vue pleine'], [SCROLLED, 'vue SCROLLÉE']]) {
    const draws = packScene(sc1, view, HOSTS);
    assert.equal(draws.length, 1, why);
    assert.equal(new Uint32Array(draws[0].data.buffer)[5], rgbaToLE(0xffffffff, 0.9), `${why} : opacité à lastBar (0.9) — JAMAIS la fenêtre`);
  }
  const sc2 = build([mkNode({ fill: COLOR(0xffffffff) }, { t: 'backdrop', when: F(1) })], [o, wA, wB, s], 2);
  assert.equal(packScene(sc2, VIEW, HOSTS).length, 0, 'when=[1,0] : bar 0 visible matche mais lastBar NON ⇒ ABSENT (l\'any-match legacy est mort)');
  const sc3 = build([mkNode({ fill: COLOR(0xffffffff) }, { t: 'backdrop', when: F(2) })], [o, wA, wB, s], 2);
  assert.equal(packScene(sc3, SCROLLED, HOSTS).length, 1, 'when=[0,1] scrollé HORS lastBar : lastBar matche ⇒ PRÉSENT (stabilité B\')');
  const sc4 = build([mkNode({ content: F(3), at: COORD(C(100), C(100), 'screen'), w: C(20), h: C(10), color: COLOR(0xffffffff), opacity: F(0) }, { t: 'sparkline' })], [o, wA, wB, s], 2);
  const sp = packScene(sc4, VIEW, HOSTS);
  assert.equal(sp.length, 1, 'sparkline servie (content FENÊTRE-décimé, inchangé)');
  const su = new Uint32Array(sp[0].data.buffer);
  for (let k = 0; k < sp[0].count; k++) assert.equal(su[k * 9 + 5], rgbaToLE(0xffffffff, 0.9), `sparkline seg ${k} : opacité à lastBar`);
  const Z = new Float64Array(0);
  const sc5 = build([mkNode({ fill: COLOR(0xffffffff), opacity: F(0) }, { t: 'backdrop' })], [Z, Z, Z, Z], 0);
  const d5 = packScene(sc5, VIEW, HOSTS);
  assert.equal(d5.length, 1, 'n=0 : servi (lastBar=−1 ⇒ na — jamais un throw)');
  assert.equal(new Uint32Array(d5[0].data.buffer)[5], rgbaToLE(0xffffffff, 1), 'na ⇒ défaut 1 (mort-visible)');
});

test('T6RB-5 : opacity per-barre d\'une instance ÉPHÉMÈRE — contexte GELÉ à bornBar (jamais la fenêtre, jamais lastBar)', () => {
  const y = Float64Array.from([10, 20, 30, 40]);
  const o = Float64Array.from([0.25, 0.5, 0.75, 1]);
  const plan = mkPlan({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff), opacity: F(1) })] });
  plan.pools = [{ prim: 0, mode: { m: 'spawn' }, cap: 256 }];
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [y, o], 4);
  const eph = { instancesOf: (root) => (root === 0 ? [{ bar: 1 }, { bar: 3 }] : []), effects: () => [] };
  const draws = packScene(scene, VIEW, HOSTS, undefined, undefined, eph);
  assert.equal(draws.length, 1, 'c2.a : UN draw batché (2 instances)');
  assert.deepEqual([draws[0].count, draws[0].rows, draws[0].ib], [2, [0, 1], [1, 3]], 'rows/ib per-instance');
  const ub5 = new Uint32Array(draws[0].data.buffer);
  assert.deepEqual([ub5[5], ub5[10 + 5]],
    [rgbaToLE(0xffffffff, 0.5), rgbaToLE(0xffffffff, 1)], 'chaque instance SON bornBar (0.5@bar1, 1@bar3) — T7.d #10 stride shape 10 : inst 1 @ 15');
});

test('T6RB-6 : anim × per-barre (vacuité par construction) — K non-const = base COMPTÉE per-instance ; alpha ARMÉ = fold-à-1 ; per-barre pur hors pk.alpha', () => {
  const y = Float64Array.from([10, 20]);
  const o = Float64Array.from([0.5, 0.25]);
  // (1) `feed × ramp()` : matchTimeTerm exige K CONST ⇒ AUCUN programme — dropped
  // compté, le pack sert feed(i) × genBase(ramp)=1 PER-INSTANCE (jamais tu, jamais armé).
  const { scene: s1, draws: d1 } = pack({
    feeds: 2,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff), opacity: MOD('*', F(1), { p: 'gen', g: 'ramp', args: [] }) })],
  }, [y, o], 2);
  assert.ok(s1.prog.anim[0] && s1.prog.anim[0].progs.length === 0 && s1.prog.anim[0].dropped >= 1, 'porteur de temps NON transportable = BASE COMPTÉE');
  const u1 = new Uint32Array(d1[0].data.buffer);
  assert.deepEqual([u1[5], u1[15]], [rgbaToLE(0xffffffff, 0.5), rgbaToLE(0xffffffff, 0.25)], 'base per-instance : feed(i) × genBase(ramp)=1'); // T7.d #10 : inst 1 fill @ 15
  // (2) alpha ARMÉ (0.5·ramp, la forme légale — K const ⇒ ZÉRO feuille per-barre
  // possible) : fold-à-1 + slot attaché — les deux mondes sont DISJOINTS par construction.
  const plan2 = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff), opacity: MOD('*', C(0.5), { p: 'gen', g: 'ramp', args: [] }) })] });
  assert.equal(validateScenePlanShape(plan2, 1).ok, true);
  const scene2 = materializeDrawScene(compileDrawProgram(plan2), [y], 2);
  const animCtx = { settled: new Map(), springFrom: new Map() };
  const draws2 = packScene(scene2, VIEW, HOSTS, undefined, undefined, undefined, undefined, animCtx);
  const u2 = new Uint32Array(draws2[0].data.buffer);
  assert.deepEqual([u2[5], u2[15]], [rgbaToLE(0xffffffff, 1), rgbaToLE(0xffffffff, 1)], 'fold-à-1 : animA porte la courbe (multiplicatif)'); // T7.d #10 : inst 1 fill @ 15
  assert.equal(draws2[0].anim?.slots.length, 1, 'slot alpha attaché');
  // (3) opacité per-barre PURE sous animCtx armé AILLEURS : reste per-instance (∉ pk.alpha).
  const plan3 = mkPlan({
    feeds: 2,
    nodes: [
      mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff), opacity: MOD('*', C(0.5), { p: 'gen', g: 'ramp', args: [] }) }),
      mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff), opacity: F(1) }),
    ],
  });
  assert.equal(validateScenePlanShape(plan3, 2).ok, true);
  const scene3 = materializeDrawScene(compileDrawProgram(plan3), [y, o], 2);
  const draws3 = packScene(scene3, VIEW, HOSTS, undefined, undefined, undefined, undefined, { settled: new Map(), springFrom: new Map() });
  const pb = draws3.find((d) => d.op === 1);
  const u3 = new Uint32Array(pb.data.buffer);
  assert.deepEqual([u3[5], u3[15]], [rgbaToLE(0xffffffff, 0.5), rgbaToLE(0xffffffff, 0.25)], 'per-barre pur : per-instance INTACT sous animCtx (jamais foldé-à-1)'); // T7.d #10 : inst 1 fill @ 15
});

test('T6RB-7 : parité provider — PV sans feuille per-barre : l\'arg bar reste −1 (mono ET hissé), le refactor ne bouge JAMAIS l\'existant', () => {
  const seen = [];
  const pres = { self: (f, op, row, bar) => { seen.push(bar); return 0.5; }, hover: () => 0 };
  const wB = Float64Array.from([0, 1]);
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ fill: COLOR(0xffffffff), opacity: { p: 'self', f: 'opacity' } }, { t: 'backdrop', when: F(0) })] });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [wB], 2);
  const draws = packScene(scene, VIEW, HOSTS, undefined, pres);
  assert.equal(draws.length, 1, 'when(lastBar)=1 : présent (branche mono B\')');
  assert.ok(seen.length > 0 && seen.every((b) => b === -1), `mono + self.opacity SANS feuille per-barre : bar=−1 partout — reçu [${seen}]`);
  seen.length = 0;
  const y = Float64Array.from([10, 20]);
  const plan2 = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff), opacity: { p: 'self', f: 'opacity' } })] });
  assert.equal(validateScenePlanShape(plan2, 1).ok, true);
  const scene2 = materializeDrawScene(compileDrawProgram(plan2), [y], 2);
  packScene(scene2, VIEW, HOSTS, undefined, pres);
  assert.ok(seen.length > 0 && seen.every((b) => b === -1), `nœud INSTANCIÉ + opacity self : le hoist per-rangée garde bar=−1 — reçu [${seen}]`);
});

test('T6RB-8 : per (rangées) × per-barre — per[F, const] d\'opacity : la rangée SA val, la val per-barre SON instance', () => {
  const y = Float64Array.from([10, 20]);
  const o = Float64Array.from([0.5, 0.25]);
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff), opacity: { p: 'per', vals: [F(1), C(0.75)] } }, { parent: 0 }),
    ],
  }, [y, o], 2);
  assert.equal(draws.length, 2, 'une rangée par count');
  const a = (d, k) => new Uint32Array(d.data.buffer)[k * 10 + 5];
  assert.deepEqual([a(draws[0], 0), a(draws[0], 1)], [rgbaToLE(0xffffffff, 0.5), rgbaToLE(0xffffffff, 0.25)], 'rangée 0 : F(1) PER-INSTANCE');
  assert.deepEqual([a(draws[1], 0), a(draws[1], 1)], [rgbaToLE(0xffffffff, 0.75), rgbaToLE(0xffffffff, 0.75)], 'rangée 1 : const 0.75 aux 2 instances');
});

// ── T6R.b — b2 : COULEURS per-barre (text per-instance · path per-ancre · mono B') ──

test('T6RB-9 : couleur per-barre du TEXTE — tint par instance, na → chaîne ?? → token neutre ; le côté STATIQUE de la chaîne garde bar=−1', () => {
  const y = Float64Array.from([10, 20, 30]);
  const c = Float64Array.from([0xff0000ff, NaN, 0x0000ffff]); // colonne COULEUR (u32-en-f64), trou na
  const seen = [];
  const pres = { self: (f, op, row, bar) => { seen.push(bar); return Number.NaN; }, hover: () => 0 };
  const plan = mkPlan({ feeds: 2, nodes: [mkNode({ content: { p: 'str', v: 'ab' }, at: COORD(BAR(0), F(0)), size: C(10), color: F(1), fill: { p: 'self', f: 'glow' } }, { t: 'text' })] });
  assert.equal(validateScenePlanShape(plan, 2).ok, true);
  const sc = materializeDrawScene(compileDrawProgram(plan), [y, c], 3);
  const draws = packScene(sc, VIEW, HOSTS, undefined, pres);
  assert.equal(draws.length, 3, 'un draw tex par instance-barre');
  const tint = (d) => new Uint32Array(d.data.buffer)[9];
  assert.deepEqual(draws.map(tint), [rgbaToLE(0xff0000ff, 1), rgbaToLE(HOSTS.token('neutral'), 1), rgbaToLE(0x0000ffff, 1)],
    'per-instance ; trou na → fallback fill (self na) → token neutre (mort-visible)');
  assert.ok(seen.length > 0 && seen.every((b) => b === -1), `fill self (côté STATIQUE de la chaîne ??) : bar=−1 même en per-instance — reçu [${seen}]`);
});

test('T6RB-10 : couleurs per-barre au PATH — trou na de fill ⇒ instance mesh SKIPPÉE ib-alignée ; stroke na PAR ANCRE ⇒ auto-contour self-colored sw 1', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const y = Float64Array.from([10, 20, 30]);
  const fills = Float64Array.from([0x11223344, NaN, 0x55667788]);
  const strokes = Float64Array.from([0xaabbccdd, 0x99887766, NaN]);
  const { draws } = pack({ feeds: 3, nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(BAR(0), F(0)), fill: F(1), stroke: F(2), width: C(3) }, { t: 'path' })] }, [y, fills, strokes], 3);
  const mesh = draws.find((d) => d.k === 'mesh');
  assert.equal(mesh.count, 2, 'ancre 1 (fill na) SKIPPÉE au mesh');
  assert.deepEqual(mesh.ib, [0, 2], 'ib mesh aligné aux instances SERVIES (loi per-ib)');
  const mu = new Uint32Array(mesh.insts.buffer);
  assert.deepEqual([mu[3], mu[8]], [rgbaToLE(0x11223344, 1), rgbaToLE(0x55667788, 1)], 'fill PAR ANCRE — stride 5 (T7.c #3 +i_scale)');
  const seg = draws.find((d) => d.k === 'seg');
  assert.equal(seg.count, 9, 'contour aux 3 ancres (ancre 2 : stroke na → fallback fill)');
  const su = new Uint32Array(seg.data.buffer);
  assert.deepEqual([0, 3, 6].map((k) => su[k * 9 + 5]), [rgbaToLE(0xaabbccdd, 1), rgbaToLE(0x99887766, 1), rgbaToLE(0x55667788, 1)],
    'stroke PAR ANCRE ; ancre 2 self-colored (fill)');
  assert.deepEqual([0, 3, 6].map((k) => seg.data[k * 9 + 4]), [3, 3, 1], 'largeur PAR ANCRE : déclarée 3 / 3 / auto 1 (stroke na)');
  assert.deepEqual(seg.ib, [0, 0, 0, 1, 1, 1, 2, 2, 2], 'ib contour aligné');
  // fill INTÉGRALEMENT na + stroke absent ⇒ AUCUN draw (mort-visible propre)
  const allNa = Float64Array.from([NaN, NaN, NaN]);
  const { draws: d2 } = pack({ feeds: 2, nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(BAR(0), F(0)), fill: F(1) }, { t: 'path' })] }, [y, allNa], 3);
  assert.equal(d2.length, 0, 'fill all-na : ni mesh ni contour');
  // b3 : width DÉCLARÉE per-ANCRE — na ⇒ défaut 1.5 (la largeur suit l'ancre, la loi valeur)
  const widths = Float64Array.from([2, NaN, 4]);
  const { draws: d3 } = pack({ feeds: 3, nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(BAR(0), F(0)), stroke: COLOR(0xffffffff), width: F(2) }, { t: 'path' })] }, [y, fills, widths], 3);
  const seg3 = d3.find((x) => x.k === 'seg');
  assert.deepEqual([0, 3, 6].map((k) => seg3.data[k * 9 + 4]), [2, 1.5, 4], 'width PAR ANCRE : 2 / na→défaut 1.5 / 4');
});

test('T6RB-11 : B\' couleurs — l\'AURORE : backdrop fill = colonne couleur à la barre LIVE (stable au scroll) ; fallback per-prop ; sparkline stroke idem', () => {
  const tint = Float64Array.from([0x11111111, 0x22222222]);
  const s = Float64Array.from([5, 9]);
  const build = (nodes, feeds, n) => {
    const plan = mkPlan({ feeds: feeds.length, nodes });
    const v = validateScenePlanShape(plan, plan.feeds);
    assert.equal(v.ok, true, v.ok ? '' : v.error);
    return materializeDrawScene(compileDrawProgram(plan), feeds, n);
  };
  const SCROLLED = { ...VIEW, i0: 0, i1: 1 };
  const sc = build([mkNode({ fill: F(0) }, { t: 'backdrop' })], [tint, s], 2);
  for (const [view, why] of [[VIEW, 'pleine'], [SCROLLED, 'scrollée']]) {
    const draws = packScene(sc, view, HOSTS);
    assert.equal(draws.length, 1, `vue ${why}`);
    assert.equal(new Uint32Array(draws[0].data.buffer)[5], rgbaToLE(0x22222222, 1), `vue ${why} : teinte à lastBar — JAMAIS la fenêtre`);
  }
  // fallback per-prop : fill per-barre na à lastBar → color CONST prend le relais (−1)
  const naCol = Float64Array.from([NaN, NaN]);
  const sc2 = build([mkNode({ fill: F(0), color: COLOR(0x33445566) }, { t: 'backdrop' })], [naCol, s], 2);
  const d2 = packScene(sc2, VIEW, HOSTS);
  assert.equal(new Uint32Array(d2[0].data.buffer)[5], rgbaToLE(0x33445566, 1), 'fill na@lastBar → color statique (chaîne ?? per-prop)');
  const sc3 = build([mkNode({ content: F(1), at: COORD(C(100), C(100), 'screen'), w: C(20), h: C(10), stroke: F(0) }, { t: 'sparkline' })], [tint, s], 2);
  const sp = packScene(sc3, VIEW, HOSTS)[0];
  const su = new Uint32Array(sp.data.buffer);
  for (let k = 0; k < sp.count; k++) assert.equal(su[k * 9 + 5], rgbaToLE(0x22222222, 1), `sparkline seg ${k} : stroke à lastBar`);
});

// ── T6R.b — b3 : TAILLES per-barre (text per-instance · path width per-ancre · mono B') ──

test('T6RB-12 : taille per-barre du TEXTE — métriques glyphe PAR INSTANCE, trou na → défaut 12', () => {
  const y = Float64Array.from([10, 20, 30]);
  const sz = Float64Array.from([10, NaN, 20]);
  const { draws } = pack({ feeds: 2, nodes: [mkNode({ content: { p: 'str', v: '5' }, at: COORD(BAR(0), F(0)), size: F(1), color: COLOR(0xffffffff) }, { t: 'text' })] }, [y, sz], 3);
  assert.equal(draws.length, 3, 'un draw glyphes par instance');
  assert.deepEqual(draws.map((d) => d.data[3]), [5, 6, 10], 'h/2 du quad par instance : 10/2, na→défaut 12/2, 20/2');
});

test('T6RB-13 : taille per-barre × anim ADDITIVE (la commutation) — base per-instance packée + slot uniforme ; armé = côté a, nu = settle b', () => {
  const y = Float64Array.from([10, 20]);
  const s = Float64Array.from([3, 5]);
  const tween = { p: 'gen', g: 'tween', args: [{ p: 'pair', a: { p: 'const', v: 2 }, b: { p: 'const', v: 6 } }, { p: 'dur', ms: 1000 }] };
  const plan = mkPlan({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), size: MOD('+', F(1), tween), fill: COLOR(0xffffffff) })] });
  assert.equal(validateScenePlanShape(plan, 2).ok, true);
  const sc = materializeDrawScene(compileDrawProgram(plan), [y, s], 2);
  const nu = packScene(sc, VIEW, HOSTS);
  assert.deepEqual([nu[0].data[2], nu[0].data[12]], [3 + 6, 5 + 6], 'pack NU : halves = feed(i) + settle (côté b=6) PER-INSTANCE'); // T7.d #10 : inst 1 hw @ 12
  const armed = packScene(sc, VIEW, HOSTS, undefined, undefined, undefined, undefined, { settled: new Map(), springFrom: new Map() });
  assert.deepEqual([armed[0].data[2], armed[0].data[12]], [3 + 2, 5 + 2], 'pack ARMÉ : halves = feed(i) + côté a (2) — la courbe K·c voyage en UNIFORME (commutation)'); // T7.d #10 : inst 1 hw @ 12
  assert.equal(armed[0].anim?.slots.length, 1, 'slot half attaché');
});

test('T7D10 : amp:feed — i_amp PER-INSTANCE = la colonne d\'amplitude ; bit sel 12 armé ; K amp-LIBRE ; amp const/non-fini = guard ; SEG aussi', () => {
  const y = Float64Array.from([10, 20, 30]);
  const amp = Float64Array.from([1.5, 0.3, 2.0]); // amplitudes DISTINCTES par barre
  const wave = (ampPV) => ({ p: 'gen', g: 'wave', args: [{ p: 'gen', g: 'sin', args: [] }, ampPV, { p: 'dur', ms: 1500 }] });
  // ① SHAPE (dot, size) : amp = COLONNE feed ⇒ i_amp per-instance (slot [9]), bit 12, K amp-LIBRE
  const { draws } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), size: wave(F(1)), fill: COLOR(0xffffffff) })] }, [y, amp], 3);
  const d = draws.find((x) => x.k === 'shape');
  assert.equal(d.count, 3, '3 instances');
  assert.deepEqual([d.data[9], d.data[10 + 9], d.data[20 + 9]], [1.5, 0.3, 2.0].map(Math.fround), 'i_amp [9] PER-INSTANCE = la colonne d\'amplitude (distinct par barre ; f32)');
  assert.equal(d.anim?.slots.length, 1, 'slot half attaché');
  assert.equal(Math.floor(d.anim.slots[0].sel / 4096) % 2, 1, 'bit 12 (amp-fed) armé dans le sel');
  assert.equal(d.anim.slots[0].k, 1, 'K amp-LIBRE (1) — l\'amplitude chevauche i_amp au kernel, PAS K');
  // ② amp CONST : i_amp = 1 partout (byte-identique), bit 12 OFF, K = k·amp (l\'amplitude est repliée dans K)
  const { draws: dc } = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), size: wave(C(4)), fill: COLOR(0xffffffff) })] }, [y], 3);
  const dd = dc.find((x) => x.k === 'shape');
  assert.deepEqual([dd.data[9], dd.data[10 + 9], dd.data[20 + 9]], [1, 1, 1], 'amp const ⇒ i_amp = 1 partout (render byte-identique)');
  assert.equal(Math.floor(dd.anim.slots[0].sel / 4096) % 2, 0, 'amp const ⇒ bit 12 NON armé');
  assert.equal(dd.anim.slots[0].k, 4, 'amp const ⇒ K = k·amp (4)');
  // ③ GUARD : amp non-fini (Inf/NaN) → i_amp = 1 (jamais NaN/Inf au buffer) ; fini → la valeur
  const ampBad = Float64Array.from([Infinity, NaN, 5]);
  const { draws: dg } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), size: wave(F(1)), fill: COLOR(0xffffffff) })] }, [y, ampBad], 3);
  const dgd = dg.find((x) => x.k === 'shape');
  assert.deepEqual([dgd.data[9], dgd.data[10 + 9], dgd.data[20 + 9]], [1, 1, 5], 'amp Inf/NaN → i_amp = 1 (guard f32z-like) ; fini → la valeur');
  for (let k = 0; k < dgd.data.length; k++) { if (k % 10 === 5 || k % 10 === 6) continue; assert.ok(Number.isFinite(dgd.data[k]), `slot ${k} fini (total-fini au buffer GPU ; couleurs u32 [5][6] exclues)`); } // i_amp [9] compris
  // ④ SEG (line, width) : i_amp au slot [8] per-instance = la colonne (le chemin seg 969)
  const { draws: dl } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(C(1), F(0)), color: COLOR(0xffffffff), width: wave(F(1)) }, { t: 'line' })] }, [y, amp], 3);
  const seg = dl.find((x) => x.k === 'seg');
  assert.equal(seg.count, 3, '3 segs per-barre');
  assert.deepEqual([seg.data[8], seg.data[9 + 8], seg.data[18 + 8]], [1.5, 0.3, 2.0].map(Math.fround), 'seg (line) : i_amp [8] per-instance = feed d\'amplitude (f32)');
  assert.equal(Math.floor(seg.anim.slots[0].sel / 4096) % 2, 1, 'seg : bit 12 armé');
  // ⑤ MÊME colonne amp sur DEUX canaux d'un même draw (purge relecteur A r1) : size ET rotate =
  // wave(feed(1)) ⇒ LES DEUX slots armés (bit 12), un seul i_amp partagé. AVANT le fix (=== identité
  // d'objet ; le compilateur forge un {r:'col'} FRAIS par occurrence feed ⇒ 2 refs distinctes) seul
  // le 1er slot était armé, le 2e jouait amp 1 SILENCIEUSEMENT. Le fix compare la colonne (index c).
  const { draws: dm } = pack({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), size: wave(F(1)), rotate: wave(F(1)), fill: COLOR(0xffffffff) })] }, [y, amp], 3);
  const dmd = dm.find((x) => x.k === 'shape');
  assert.ok(dmd.anim.slots.length >= 2, 'deux slots d\'anim (half via size + rot via rotate)');
  for (const sl of dmd.anim.slots) assert.equal(Math.floor(sl.sel / 4096) % 2, 1, 'MÊME colonne sur les 2 canaux ⇒ TOUS les slots amp-fed armés (fix A r1 : comparer la colonne c, pas l\'identité d\'objet)');
  assert.deepEqual([dmd.data[9], dmd.data[10 + 9], dmd.data[20 + 9]], [1.5, 0.3, 2.0].map(Math.fround), 'un seul i_amp partagé = la colonne (per-instance)');
});

test('T6RB-14 : B\' tailles — sparkline h/width per-barre à la barre LIVE (géométrie et graisse suivent les DONNÉES, jamais la fenêtre)', () => {
  const s = Float64Array.from([5, 9]);
  const hs = Float64Array.from([10, 30]);
  const ws = Float64Array.from([2, 4]);
  const build = (nodes, feeds, n) => {
    const plan = mkPlan({ feeds: feeds.length, nodes });
    const v = validateScenePlanShape(plan, plan.feeds);
    assert.equal(v.ok, true, v.ok ? '' : v.error);
    return materializeDrawScene(compileDrawProgram(plan), feeds, n);
  };
  const sc = build([mkNode({ content: F(0), at: COORD(C(100), C(100), 'screen'), w: C(20), h: F(1), width: F(2), color: COLOR(0xffffffff) }, { t: 'sparkline' })], [s, hs, ws], 2);
  const sp = packScene(sc, VIEW, HOSTS)[0];
  assert.ok(sp, 'vignette servie');
  for (let k = 0; k < sp.count; k++) assert.equal(sp.data[k * 9 + 4], 4, `seg ${k} : width à lastBar (4, jamais 2)`);
  const ys = [];
  for (let k = 0; k < sp.count; k++) ys.push(sp.data[k * 9 + 1], sp.data[k * 9 + 3]);
  assert.equal(Math.min(...ys), 85, 'yAt(max=9) avec h=30 (lastBar) : 100+15−30 — jamais 95 (h=10 de la barre 0)');
  assert.equal(Math.max(...ys), 115, 'yAt(min=5) avec h=30 : 100+15');
});

// ── T6R.b — b4 : FX DE CONTENEUR per-barre (fxDyn — dimmer/rotate/scale per-instance) ──

test('T6RB-15 : « master dimmer » — group opacity per-barre : enfant per-barre dim PAR BARRE (clamp+na per-instance), enfant STATIQUE à la barre LIVE (extension B\'), groupes imbriqués composent ×', () => {
  const y = Float64Array.from([10, 20, 30, 40]);
  const g = Float64Array.from([0.5, NaN, 2, 0.4]); // na → facteur SAUTÉ (neutre) ; 2 → clamp 1
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: F(1) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff), opacity: C(0.8) }, { parent: 0 }),
      mkNode({ at: COORD(C(2), C(50), 'screen'), r: C(3), fill: COLOR(0xffffffff) }, { parent: 0 }),
    ],
  }, [y, g], 4);
  const A = (v) => rgbaToLE(0xffffffff, v);
  const child = draws.find((d) => d.op === 1);
  const cu = new Uint32Array(child.data.buffer);
  assert.deepEqual([cu[5], cu[15], cu[25], cu[35]], [A(0.8 * 0.5), A(0.8), A(0.8), A(0.8 * 0.4)], // T7.d #10 : stride shape 10, insts 0-3 fill @ 5/15/25/35
    'per-barre : ×0.5 / na→neutre / 2→clamp 1 / ×0.4 — chaque instance SA barre');
  const stat = draws.find((d) => d.op === 2);
  assert.equal(new Uint32Array(stat.data.buffer)[5], A(0.4), 'enfant STATIQUE : facteur à la barre LIVE (0.4) — extension B\', le dimmer agit sur les const');
  // imbrication : group(F) > group(0.5) > dot per-barre — composition ×
  const { draws: d2 } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: F(1) } },
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { opacity: C(0.5) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff) }, { parent: 1 }),
    ],
  }, [y, g], 4);
  const nu = new Uint32Array(d2[0].data.buffer);
  assert.deepEqual([nu[5], nu[35]], [A(0.5 * 0.5), A(0.4 * 0.5)], 'imbriqué : dynamique × statique (part hissée) composent'); // T7.d #10 : stride shape 10, inst 3 fill @ 35
});

test('T6RB-16 : group ROTATE per-barre — slot rot per-instance (data-space CONSERVÉ sans pivot) ; avec PIVOT statique : positions transformées per-instance', () => {
  const y = Float64Array.from([10, 20]);
  const rots = Float64Array.from([0, Math.PI / 2]);
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: F(1) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff) }, { parent: 0 }),
    ],
  }, [y, rots], 2);
  const d = draws[0];
  assert.equal(d.space, 'data', 'rotate per-barre SANS pivot : la classe data-space survit (rot = slot per-instance)');
  assert.ok(Math.abs(d.data[4] - 0) < 1e-6 && Math.abs(d.data[14] - Math.PI / 2) < 1e-6, 'slot rot par instance : 0 / π/2 (tolérance f32)'); // T7.d #10 : inst 1 rot @ 14
  // pivot CONST + rotate per-barre : chaque instance tourne autour du pivot à SA barre
  const { draws: dp } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: F(1), at: COORD(C(100), C(100), 'screen') } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff) }, { parent: 0 }),
    ],
  }, [y, rots], 2);
  const p = dp[0];
  assert.equal(p.space, 'px', 'pivot ⇒ route px (l\'affine vp ne porte pas un pivot)');
  // bar0 : (10·0+40, −2·10+400) = (40, 380), rot 0 ⇒ inchangé ; bar1 : (50, 360),
  // R(π/2) autour de (100,100) : d=(−50, 260) ⇒ (100−260, 100−50) = (−160, 50)
  assert.ok(Math.abs(p.data[0] - 40) < 1e-6 && Math.abs(p.data[1] - 380) < 1e-6, 'instance 0 : rot 0, position intacte');
  assert.ok(Math.abs(p.data[10] - -160) < 1e-6 && Math.abs(p.data[11] - 50) < 1e-6, 'instance 1 : tournée π/2 autour du pivot À SA barre'); // T7.d #10 : inst 1 x,y @ 10,11
});

test('T6RB-17 : group SCALE per-barre — halves per-instance ; GÉOMÉTRIE de path CONST-ancre = scale(lastBar) B\' (via le slot i_scale + contour ×sb — T7.c #3 ; le per-ancre RÉEL est en T7C3)', () => {
  const y = Float64Array.from([10, 20]);
  const scales = Float64Array.from([2, 3]);
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(1) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xffffffff) }, { parent: 0 }),
    ],
  }, [y, scales], 2);
  assert.deepEqual([draws[0].data[2], draws[0].data[12]], [8, 12], 'halves = r × scale(i) : 4×2 / 4×3'); // T7.d #10 : inst 1 hw @ 12
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws: dp } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(1) } },
      mkNode({ d: { p: 'path', cmds }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path', parent: 0 }),
    ],
  }, [y, scales], 2);
  const seg = dp.find((x) => x.k === 'seg');
  // géométrie ×3 (lastBar) : M(0,−10) → ancre (90,200) + (0,−30) = (90, 170) — jamais ×2
  assert.ok(Math.abs(seg.data[0] - 90) < 1e-3 && Math.abs(seg.data[1] - 170) < 1e-3, 'path : géométrie à scale(lastBar)=3 (consigné B\' node-level)');
});

test('T6RB-18 : conteneur × anim = AUCUN transport (vacuité pinnée) ; alphaRoute × fxDyn : couleurs foldent le fx per-instance, alphaDraw porte le self', () => {
  const y = Float64Array.from([10, 20]);
  const g = Float64Array.from([0.5, 0.25]);
  // (1) group opacity porteur de temps + per-barre : dropped COMPTÉ, zéro programme —
  // le fold dynamique sert feed(ctx) × genBase(ramp)=1 (total, jamais armé)
  const plan1 = mkPlan({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: MOD('*', F(1), { p: 'gen', g: 'ramp', args: [] }) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan1, 2).ok, true);
  const sc1 = materializeDrawScene(compileDrawProgram(plan1), [y, g], 2);
  assert.ok(sc1.prog.anim[0] && sc1.prog.anim[0].progs.length === 0 && sc1.prog.anim[0].dropped >= 1, 'conteneur : porteur de temps COMPTÉ, jamais transporté (scene-anim isContainer)');
  const d1 = packScene(sc1, VIEW, HOSTS, undefined, undefined, undefined, undefined, { settled: new Map(), springFrom: new Map() });
  const u1 = new Uint32Array(d1[0].data.buffer);
  assert.deepEqual([u1[5], u1[15]], [rgbaToLE(0xffffffff, 0.5), rgbaToLE(0xffffffff, 0.25)], 'fold dynamique : feed(i) × genBase(ramp)=1 — même armé ailleurs, jamais foldé-à-1'); // T7.d #10 : inst 1 fill @ 15
  // (2) alphaRoute (self.opacity nue) sous group per-barre : les COULEURS foldent le
  // fx per-instance seul, l'uniforme alphaDraw porte le self — les deux canaux composent
  const pres = { self: (f) => (f === 'opacity' ? 0.5 : 0), hover: () => 0 };
  const plan2 = mkPlan({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: F(1) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(3), fill: COLOR(0xffffffff), opacity: { p: 'self', f: 'opacity' } }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan2, 2).ok, true);
  const sc2 = materializeDrawScene(compileDrawProgram(plan2), [y, g], 2);
  const d2 = packScene(sc2, VIEW, HOSTS, undefined, pres);
  assert.equal(d2[0].alpha, 0.5, 'alphaDraw = self (route uniforme intacte)');
  const u2 = new Uint32Array(d2[0].data.buffer);
  assert.deepEqual([u2[5], u2[15]], [rgbaToLE(0xffffffff, 0.5), rgbaToLE(0xffffffff, 0.25)], 'couleurs : fx per-instance SEUL (le self ne double-folde jamais)'); // T7.d #10 : inst 1 fill @ 15
});

// ── T5V.b — coutures VIDÉO du packer : l'asset ext propage sa clé au draw, les images
//    classiques restent SANS la clé (jamais un ext:undefined — les deepEqual de draws). ──

test('T5VB-P1 : asset {ext} ⇒ le draw tex porte ext (texture null tolérée — pur zéro-copie) ; asset classique ⇒ PAS de clé ext', () => {
  const HV = {
    glyph: () => null,
    token: () => 0x8899aaff,
    asset: (key) => key === 'vid' ? { texture: null, w: 32, h: 18, ext: 'vid' }
      : key === 'logo' ? { texture: 'LOGO', w: 24, h: 16 } : null,
  };
  const plan = mkPlan({
    feeds: 0,
    nodes: [
      mkNode({ content: { p: 'str', v: 'vid' }, at: COORD(C(2), C(100)) }, { t: 'image' }),
      mkNode({ content: { p: 'str', v: 'logo' }, at: COORD(C(3), C(100)) }, { t: 'image' }),
    ],
    budgets: { ops: 2, instances: 2 },
  });
  assert.equal(validateScenePlanShape(plan, plan.feeds).ok, true);
  const prog = compileDrawProgram(plan);
  const scene = materializeDrawScene(prog, [], 0);
  const draws = packScene(scene, VIEW, HV);
  assert.equal(draws.length, 2, 'les deux images packées');
  const vid = draws.find((d) => d.ext === 'vid');
  const img = draws.find((d) => d.ext === undefined);
  assert.ok(vid && vid.k === 'tex', 'draw vidéo : k tex + ext = la clé');
  assert.equal(vid.texture, null, 'texture null tolérée (l\'overlay résout per-frame, fallback absent)');
  assert.deepEqual([vid.data[2], vid.data[3]], [16, 9], 'halfs = w/2, h/2 des dims vidéo (32×18)');
  assert.ok(img && img.k === 'tex' && img.texture === 'LOGO', 'draw image classique intact');
  assert.equal('ext' in img, false, 'JAMAIS une clé ext sur un draw image (ext:undefined interdit — deepEqual des draws)');
});

test('T5VB-P2 : asset vidéo PAS PRÊT (null) ⇒ aucun draw (le packer saute — l\'hôte re-feed au ready)', () => {
  const HV = { glyph: () => null, token: () => 0x8899aaff, asset: () => null };
  const plan = mkPlan({
    feeds: 0,
    nodes: [mkNode({ content: { p: 'str', v: 'vid' }, at: COORD(C(2), C(100)) }, { t: 'image' })],
    budgets: { ops: 1, instances: 1 },
  });
  assert.equal(validateScenePlanShape(plan, plan.feeds).ok, true);
  const draws = packScene(materializeDrawScene(compileDrawProgram(plan), [], 0), VIEW, HV);
  assert.equal(draws.length, 0, 'zéro draw, zéro crash (dégradé total)');
});

// ═══ T7E8 — colorMix (#8) : A bakée + B → uniforme p0.z/w + slot canal 8/9 ═══

const TOKP = (t) => ({ p: 'token', t });
const GENP = (g, args = []) => ({ p: 'gen', g, args });
const DURP = (ms) => ({ p: 'dur', ms });
const MIXP = (a, b, curve) => GENP('mix', [a, b, curve]);
const UP = HOSTS.token('up'), DOWN = HOSTS.token('down'); // 0x11aa55ff / 0xee3344ff (plans u32)

test('T7E8 ① : fill mix(up, down, throb()) — A bakée i_fill, B_fill = rgbaToLE(down, 1) au mixB[0], slot canal 8 armé', () => {
  const { scene, draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: MIXP(TOKP('up'), TOKP('down'), GENP('throb')) })],
  }, [Float64Array.from([10, 20])], 2);
  const d = draws[0];
  const u = new Uint32Array(d.data.buffer);
  // A = LA couleur d'instance (bake normal — pack NU : throb au repos = t 0 = A EXACT, zéro aller-retour CPU)
  assert.equal(u[5], rgbaToLE(UP, 1), 'i_fill = A (le gen mix résout à A — jamais na/garbage)');
  assert.equal(u[6], 0, 'pas de stroke');
  // le slot mix : sel = packSel(mixFill=8, throb, linear), K = 1 (la courbe pilote t)
  assert.ok(d.anim, 'DrawAnim attaché');
  assert.equal(d.anim.slots.length, 1);
  assert.deepEqual([d.anim.slots[0].sel, d.anim.slots[0].k, d.anim.slots[0].fin], [packSel(ANIM_CH.mixFill, ANIM_KIND.throb, ANIM_EASE.linear), 1, false]);
  assert.equal(d.anim.slots[0].sel & 15, 8, 'canal 8 = mixFill (littéral)');
  // B dans l'uniforme : mixB = [B_fill, B_stroke] u32 LE, opacité 1 (contrat p0.z/w)
  assert.ok(d.anim.mixB instanceof Uint32Array);
  assert.deepEqual([...d.anim.mixB], [rgbaToLE(DOWN, 1), 0], 'B_fill au [0] (p0.z), stroke vide');
  assert.equal(scene.prog.anim[0].dropped, 0);
});

test('T7E8 ② : stroke mix(#f00, #00f, ramp 500 ms) — canal 9, B_stroke au mixB[1] (p0.w) ; pack NU = photographie du repos (fold B)', () => {
  const A = 0xff0000ff, B = 0x0000ffff;
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff), stroke: MIXP({ p: 'color', v: A }, { p: 'color', v: B }, GENP('ramp', [DURP(500)])) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  const u = new Uint32Array(d.data.buffer);
  // pack NU (tests/pick) = le SETTLE photographié : fin k=1 ⇒ t_repos = 1 ⇒ le fold CPU
  // oklabMix (color-value — LA référence ; le kernel au c(1) retombe < 1 LSB dessus)
  assert.equal(u[6], rgbaToLE(oklabMix(A, B, 1) >>> 0, 1), 'stroke = oklabMix(A, B, 1) — la photographie du repos');
  assert.equal(u[5], rgbaToLE(0x11aa55ff, 1), 'fill non-mix INTACT');
  assert.deepEqual([d.anim.slots[0].sel & 15, d.anim.slots[0].fin, d.anim.slots[0].ms], [9, true, 500], 'canal 9 = mixStroke, fin 500 ms');
  assert.deepEqual([...d.anim.mixB], [0, rgbaToLE(B, 1)], 'B_stroke au [1] (p0.w), fill vide');
});

test('T7E8 ③ : la LOI DU PEINT — EN VOL (animCtx armé) = A EXACT ; rangée SETTLÉE = fold B + slot éteint ; les 2 canaux ensemble', () => {
  const A = 0xff0000ff, B = 0x00ff00ff, A2 = 0x0000ffff, B2 = 0xffff00ff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({
      at: COORD(BAR(0), F(0)), r: C(4),
      fill: MIXP({ p: 'color', v: A }, { p: 'color', v: B }, GENP('ramp', [DURP(300)])),
      stroke: MIXP({ p: 'color', v: A2 }, { p: 'color', v: B2 }, GENP('ramp', [DURP(300)])),
      width: C(2),
    })],
  });
  assert.equal(validateScenePlanShape(plan, plan.feeds).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  const animCtx = { settled: new Map(), springFrom: new Map(), springLive: new Set() };
  // EN VOL : le bake s'arme (pk) — les octets = côté a EXACT (« peint = packé + mix(t) »)
  const flying = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, animCtx);
  const uf = new Uint32Array(flying[0].data.buffer);
  assert.deepEqual([uf[5], uf[6]], [rgbaToLE(A, 1), rgbaToLE(A2, 1)], 'EN VOL : A/A2 exacts (le GPU porte le mélange)');
  assert.equal(flying[0].anim.slots.length, 2, 'les 2 canaux armés');
  assert.deepEqual([...flying[0].anim.mixB], [rgbaToLE(B, 1), rgbaToLE(B2, 1)], 'B_fill + B_stroke');
  // SETTLÉE (rangée 0 marquée) : les octets re-bakent au fold B (pick exact post-settle), les slots s'éteignent
  const progs = scene.prog.anim[0].progs;
  for (const pr of progs) animCtx.settled.set(pr.genRef, new Map([[0, 42]]));
  const settled = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, animCtx);
  const us = new Uint32Array(settled[0].data.buffer);
  assert.deepEqual([us[5], us[6]], [rgbaToLE(oklabMix(A, B, 1) >>> 0, 1), rgbaToLE(oklabMix(A2, B2, 1) >>> 0, 1)], 'settlée : fold CPU des 2 jambes');
  assert.equal(settled[0].anim, undefined, 'plus AUCUN slot (le repos EST le bake)');
});

test('T7E8 ④ : mix t CONST (forge — le lang fold en amont) : AUCUN canal, la couleur FOLD CPU (sémantique const du lang)', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  const { scene, draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: MIXP({ p: 'color', v: A }, { p: 'color', v: B }, C(0.5)) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.equal(d.anim, undefined, 't const : jamais un canal');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(oklabMix(A, B, 0.5) >>> 0, 1), 'fold oklabMix(A, B, 0.5)');
  assert.equal(scene.prog.anim[0], null, 'aucun NodeAnim (pas de temporel reconnu)');
});

test('T7E8 ⑤ : TOTALITÉ forge — A non-couleur = na (transparent, zéro crash) ; B non-couleur = « pas de mix » (couleur A)', () => {
  // A = const nu (admis au validateur — const-at-paint-root ; le rejet de type vit à l'infer)
  const { scene, draws } = pack({
    feeds: 1,
    nodes: [
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: MIXP(C(3), TOKP('down'), GENP('throb')) }),
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: MIXP(TOKP('up'), C(3), GENP('throb')) }),
    ],
  }, [Float64Array.from([10])], 1);
  assert.equal(draws.length, 2, 'zéro crash — les 2 nœuds packent');
  const u0 = new Uint32Array(draws[0].data.buffer);
  assert.equal(u0[5], 0, 'A garbage : peinture na (0 transparent — jamais un u32 garbage lu comme couleur)');
  assert.equal(draws[0].anim, undefined, 'aucun slot armé');
  const u1 = new Uint32Array(draws[1].data.buffer);
  assert.equal(u1[5], rgbaToLE(UP, 1), 'B garbage : « pas de mix » — couleur A statique');
  assert.equal(draws[1].anim, undefined);
  assert.deepEqual([scene.prog.anim[0].dropped, scene.prog.anim[1].dropped], [1, 1], 'refus COMPTÉS (jamais silencieux)');
});

test('T7E8 ⑥ (T7EK) : un mix sur la peinture d\'un SEG (line color) est ARMÉ — canal 9 (mixStroke), B_stroke au mixB[1] (p0.w), couleur = A', () => {
  // T7EK : le mix/fade est ÉTENDU à seg/mesh/tex — KCH.seg porte désormais 9/11 ⇒ le mix
  // s'ARME au lieu d'être droppé-compté (le kernel seg APPELLE animMix(9u) sur i_color).
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: { p: 'pair', a: COORD(C(0), C(10)), b: COORD(C(3), C(40)) }, width: C(2), color: MIXP(TOKP('up'), TOKP('down'), GENP('throb')) }, { t: 'line' })],
  }, [Float64Array.from([10, 20, 30, 40])], 4);
  const d = draws[0];
  assert.equal(d.k, 'seg');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(UP, 1), 'i_color = A (throb au repos — le GPU porte le mélange)');
  assert.ok(d.anim, 'DrawAnim attaché');
  assert.equal(d.anim.slots.length, 1, 'T7EK : le mix seg est ARMÉ (canal 9 ∈ KCH.seg)');
  assert.equal(d.anim.slots[0].sel & 15, ANIM_CH.mixStroke, 'canal 9 = mixStroke (color/stroke → stroke-leg)');
  assert.deepEqual([...d.anim.mixB], [0, rgbaToLE(DOWN, 1)], 'B au [1] (p0.w) — le leg stroke du seg (miroir du VS : unpackU(u.p0.w))');
  assert.equal(d.anim.dropped, 0, 'armé sur la bonne lane, non droppé');
});

test('T7E8 ⑥bis : color mix sur DOT (non-circle) — color BAKE dans i_fill ⇒ arme mixFill(8), PAS mixStroke (Finding 1 relecteur A r1)', () => {
  // scene-pack:954 : non-circle `fill = paint(fill) ?? paint(color)` ⇒ color→FILL. L'extraction
  // route color→mixStroke par défaut (elle ignore le kernel) ; le pack CORRIGE au leg du baking.
  const { scene, draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), color: MIXP(TOKP('up'), TOKP('down'), GENP('throb')) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  const u = new Uint32Array(d.data.buffer);
  assert.equal(u[5], rgbaToLE(UP, 1), 'color→fill (non-circle) : i_fill = A (throb au repos)');
  assert.equal(u[6], 0, 'pas de stroke');
  assert.equal(d.anim.slots.length, 1);
  assert.equal(d.anim.slots[0].sel & 15, ANIM_CH.mixFill, 'canal 8 = mixFill — le `color` suit le baking (→ fill), PAS mixStroke (sinon le fill restait A statique)');
  assert.deepEqual([...d.anim.mixB], [rgbaToLE(DOWN, 1), 0], 'B au [0] (p0.z fill), stroke vide');
  assert.equal(scene.prog.anim[0].dropped, 0, 'armé sur la BONNE jambe, non droppé (dropped=0 HONNÊTE)');
});

test('T7E8 ⑥ter : color mix sur CIRCLE — color BAKE dans i_stroke ⇒ arme mixStroke(9)', () => {
  // scene-pack:955 : circle `stroke = paint(stroke) ?? paint(color)` ⇒ color→STROKE (le seul kernel ainsi).
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff), color: MIXP(TOKP('up'), TOKP('down'), GENP('throb')) }, { t: 'circle' })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  const u = new Uint32Array(d.data.buffer);
  assert.equal(u[6], rgbaToLE(UP, 1), 'color→stroke (circle) : i_stroke = A');
  assert.equal(u[5], rgbaToLE(0x11aa55ff, 1), 'fill explicite intact');
  assert.equal(d.anim.slots[0].sel & 15, ANIM_CH.mixStroke, 'canal 9 = mixStroke (circle : color→stroke)');
  assert.deepEqual([...d.anim.mixB], [0, rgbaToLE(DOWN, 1)], 'B au [1] (p0.w stroke)');
});

test('T7E8 ⑥quater : `color` mix SHADOWÉ par un fill:mix explicite (précédence ?? présence) — color DROPPÉ, le fill garde SA courbe (purge r2 relecteur A)', () => {
  // baking non-circle : `fill = paint(fill) ?? paint(color)` ⇒ fill PRÉSENT gagne, color bake NULLE PART.
  // Régression r1 : les 2 armaient ch8 ⇒ le fill mixait sur la courbe du COLOR (animMix 1er slot), B du color écrasait.
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4),
      fill: MIXP(TOKP('up'), TOKP('down'), GENP('throb')),
      color: MIXP(COLOR(0xaabbccff), COLOR(0x11223344), GENP('ramp', [DURP(700)])) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.equal(d.anim.slots.length, 1, 'UN seul slot : le fill:mix (le color:mix shadowé est droppé)');
  assert.equal(d.anim.slots[0].sel, packSel(ANIM_CH.mixFill, ANIM_KIND.throb, ANIM_EASE.linear), 'le slot = le FILL:mix (canal 8, courbe THROB) — jamais la ramp du color');
  assert.deepEqual([...d.anim.mixB], [rgbaToLE(DOWN, 1), 0], 'B = le B du FILL (down) ; le color:mix n\'écrase RIEN');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(UP, 1), 'i_fill = A du fill (up)');
  assert.equal(d.anim.dropped, 1, 'le color:mix shadowé = DROPPÉ-COMPTÉ au PACK (honnête, jamais un hijack)');
});

test('T7E8 ⑥quinquies : `color` mix sur un fill STATIQUE explicite — le fill N\'est PAS hijacké (statique respecté), color droppé', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xff0000ff), color: MIXP(TOKP('up'), TOKP('down'), GENP('throb')) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(0xff0000ff, 1), 'fill statique #f00 RESPECTÉ (aucun mix armé dessus)');
  assert.deepEqual([d.anim.slots.length, d.anim.dropped], [0, 1], 'le DrawAnim PORTE le drop (0 slot, dropped=1 — jamais tu) ; le fill statique n\'anime PAS');
});

test('T7E8 ⑥sexies : CIRCLE stroke:mix + color:mix — color shadowé par le stroke explicite (précédence présence, corrige aussi la collision PRÉ-existante ch9↔ch9)', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4),
      stroke: MIXP(TOKP('up'), TOKP('down'), GENP('throb')),
      color: MIXP(COLOR(0x00ff00ff), COLOR(0x0000ffff), GENP('ramp', [DURP(500)])) }, { t: 'circle' })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.equal(d.anim.slots.length, 1, 'UN seul slot : le stroke:mix (canal 9)');
  assert.equal(d.anim.slots[0].sel, packSel(ANIM_CH.mixStroke, ANIM_KIND.throb, ANIM_EASE.linear), 'le stroke:mix (canal 9, throb)');
  assert.equal(d.anim.dropped, 1, 'le color:mix shadowé (stroke présent) = droppé-compté au PACK');
});

test('T7E8 ⑦ : byte-inertie non-mix — un nœud à anim SCALAIRE garde mixB null ; un nœud statique n\'a AUCUN DrawAnim', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [
      mkNode({ at: COORD(BAR(0), F(0)), r: MOD('+', C(4), GENP('throb')), fill: COLOR(0x11aa55ff) }),
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }),
    ],
  }, [Float64Array.from([10])], 1);
  assert.ok(draws[0].anim && draws[0].anim.slots.length === 1, 'anim scalaire armée (half)');
  assert.equal(draws[0].anim.mixB, null, 'mixB null (aucun canal mix) — le renderer laisse p0.z/w à 0');
  assert.equal(draws[1].anim, undefined, 'statique : aucun DrawAnim (chemin inchangé)');
});

// ═══ T7E9 — fade (#9) : alpha PER-JAMBE animé — A@255 bakée + slot canal 10/11 ═══

const FADEP = (a, curve) => GENP('fade', [a, curve]);

test('T7E9 ① : fill fade(#f00@80, throb()) — alpha PROPRE de A REMPLACÉ (A@255 baké), slot canal 10 armé, AUCUN mixB', () => {
  const { scene, draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP({ p: 'color', v: 0xff000080 }, GENP('throb')) })],
  }, [Float64Array.from([10, 20])], 2);
  const d = draws[0];
  const u = new Uint32Array(d.data.buffer);
  // A@255 : l'alpha 0x80 de A est JETÉ (la courbe le remplace — canal 10) ; bake normal ensuite
  assert.equal(u[5], rgbaToLE(0xff0000ff, 1), 'i_fill = A alpha FORCÉ 255 (0x80 remplacé par la courbe)');
  assert.equal(u[6], 0, 'pas de stroke');
  assert.ok(d.anim, 'DrawAnim attaché');
  assert.equal(d.anim.slots.length, 1);
  assert.deepEqual([d.anim.slots[0].sel, d.anim.slots[0].k, d.anim.slots[0].fin], [packSel(ANIM_CH.alphaFillLeg, ANIM_KIND.throb, ANIM_EASE.linear), 1, false]);
  assert.equal(d.anim.slots[0].sel & 15, 10, 'canal 10 = alphaFillLeg (littéral)');
  assert.equal(d.anim.mixB, null, 'mixB null — le fade ne transporte AUCUN uniforme (p0.z/w restent 0)');
  assert.equal(scene.prog.anim[0].dropped, 0);
});

test('T7E9 ② : stroke fade(A, ramp) — canal 11 armé ; le bake × opacité-draw (opacAt) : alpha jambe = opac (la courbe composera au FS)', () => {
  const A = 0x0000ff40; // bleu, alpha propre 0x40 (sera REMPLACÉ)
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff), stroke: FADEP({ p: 'color', v: A }, GENP('ramp', [DURP(500)])), width: C(2), opacity: C(0.5) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  const u = new Uint32Array(d.data.buffer);
  // rgbaToLE(A@255, 0.5) : l'octet alpha packé = round(255·0,5) = 128 — le contrat
  // « i_stroke.a = opacAt » (le FS ×animAlphaLeg(courbe) donnera opac·courbe)
  assert.equal(u[6], rgbaToLE(0x0000ffff, 0.5), 'i_stroke = A@255 × opacité-draw (alpha 128)');
  assert.equal(u[5], rgbaToLE(0x11aa55ff, 0.5), 'fill statique × opacité-draw');
  assert.deepEqual([d.anim.slots[0].sel & 15, d.anim.slots[0].fin, d.anim.slots[0].ms], [11, true, 500], 'canal 11 = alphaStrokeLeg, fin 500 ms');
  assert.equal(d.anim.mixB, null);
});

test('T7E9 ③ : `color` fade suit le baking (kind + présence — le bloc legCh PARTAGÉ avec le mix #8)', () => {
  // a. dot {color: fade} SOLO — color bake dans i_fill ⇒ canal 10 (fill-leg), jamais 11
  const a = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), color: FADEP({ p: 'color', v: 0x11aa5580 }, GENP('throb')) })],
  }, [Float64Array.from([10])], 1);
  const da = a.draws[0];
  assert.equal(new Uint32Array(da.data.buffer)[5], rgbaToLE(0x11aa55ff, 1), 'color→fill (non-circle) : i_fill = A@255');
  assert.equal(da.anim.slots.length, 1);
  assert.equal(da.anim.slots[0].sel & 15, ANIM_CH.alphaFillLeg, 'canal 10 — le `color` fade suit le baking (→ fill)');
  assert.equal(a.scene.prog.anim[0].dropped, 0, 'armé sur la BONNE jambe (dropped=0 honnête)');
  // b. circle {fill, color: fade} — color bake dans i_stroke ⇒ canal 11
  const b = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff), color: FADEP({ p: 'color', v: 0xff000080 }, GENP('throb')) }, { t: 'circle' })],
  }, [Float64Array.from([10])], 1);
  const db = b.draws[0];
  assert.equal(new Uint32Array(db.data.buffer)[6], rgbaToLE(0xff0000ff, 1), 'color→stroke (circle) : i_stroke = A@255');
  assert.equal(db.anim.slots[0].sel & 15, ANIM_CH.alphaStrokeLeg, 'canal 11 (circle : color→stroke)');
  // c. dot {fill statique, color: fade} — jambe explicite PRÉSENTE ⇒ color bake NULLE PART ⇒ fade DROPPÉ-COMPTÉ
  const c = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xff0000ff), color: FADEP(TOKP('up'), GENP('throb')) })],
  }, [Float64Array.from([10])], 1);
  const dc = c.draws[0];
  assert.equal(new Uint32Array(dc.data.buffer)[5], rgbaToLE(0xff0000ff, 1), 'fill statique RESPECTÉ (jamais hijacké)');
  assert.deepEqual([dc.anim.slots.length, dc.anim.dropped], [0, 1], 'color fade shadowé = droppé-compté (précédence de présence)');
  // d. circle {stroke: fade, color: fade} — color shadowé par le stroke explicite ⇒ 1 slot (le stroke), pas de collision 11↔11
  const dd = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4),
      stroke: FADEP({ p: 'color', v: 0x0000ffff }, GENP('throb')),
      color: FADEP({ p: 'color', v: 0x00ff00ff }, GENP('ramp', [DURP(700)])) }, { t: 'circle' })],
  }, [Float64Array.from([10])], 1);
  const d4 = dd.draws[0];
  assert.equal(d4.anim.slots.length, 1, 'UN slot : le stroke:fade');
  assert.equal(d4.anim.slots[0].sel, packSel(ANIM_CH.alphaStrokeLeg, ANIM_KIND.throb, ANIM_EASE.linear), 'le slot = le STROKE:fade (throb) — jamais la ramp du color');
  assert.equal(d4.anim.dropped, 1, 'le color:fade shadowé = droppé-compté');
});

test('T7E9 ③bis : mix ⊗ fade sur UN draw — stroke:mix(9) + color:fade→fill-leg(10) : 2 canaux DISJOINTS, mixB au stroke seul', () => {
  // dot {stroke: mix, color: fade} : le stroke explicite occupe la jambe stroke (mix ch9) ;
  // le color fade bake dans le FILL (absent) ⇒ ch10 — les familles se croisent SANS collision.
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), width: C(2),
      stroke: MIXP(TOKP('up'), TOKP('down'), GENP('throb')),
      color: FADEP({ p: 'color', v: 0xff000080 }, GENP('ramp', [DURP(300)])) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  const u = new Uint32Array(d.data.buffer);
  assert.equal(u[5], rgbaToLE(0xff0000ff, 1), 'i_fill = A@255 du fade (color→fill)');
  assert.equal(u[6], rgbaToLE(UP, 1), 'i_stroke = A du mix');
  assert.deepEqual(d.anim.slots.map((s) => s.sel & 15).sort((x, y) => x - y), [9, 10], '2 canaux : mixStroke(9) + alphaFillLeg(10)');
  assert.deepEqual([...d.anim.mixB], [0, rgbaToLE(DOWN, 1)], 'mixB = [0, B_stroke] — le fade n\'écrit JAMAIS la lane B');
  // symétrique : fill:fade explicite + color:mix — le fill explicite shadow le color:mix ⇒ 1 slot fade
  const s = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4),
      fill: FADEP({ p: 'color', v: 0x11aa55ff }, GENP('throb')),
      color: MIXP(TOKP('up'), TOKP('down'), GENP('ramp', [DURP(300)])) })],
  }, [Float64Array.from([10])], 1);
  assert.deepEqual([s.draws[0].anim.slots.length, s.draws[0].anim.slots[0].sel & 15, s.draws[0].anim.dropped], [1, 10, 1], 'fill:fade garde SA jambe ; color:mix shadowé droppé-compté');
});

test('T7E9 ④ : NON-FADE BYTE-IDENTIQUE au stream — un fade bake les MÊMES octets d\'instance qu\'un statique A@255 (seul le slot diffère)', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP({ p: 'color', v: 0xff000080 }, GENP('throb')) }),
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xff0000ff) }),
    ],
  }, [Float64Array.from([10])], 1);
  assert.equal(Buffer.compare(Buffer.from(draws[0].data.buffer), Buffer.from(draws[1].data.buffer)), 0,
    'octets d\'instance IDENTIQUES (le fade vit dans le slot, jamais dans le stream — non-fade byte-identique par construction)');
  assert.ok(draws[0].anim && draws[0].anim.slots.length === 1, 'le fade = 1 slot canal 10');
  assert.equal(draws[1].anim, undefined, 'le statique : AUCUN DrawAnim (chemin inchangé)');
});

test('T7E9 ⑤ (T7EK) : TOTALITÉ — A non-couleur = na (transparent, zéro crash) ; fade sur peinture de SEG = ARMÉ (canal 11), peint A@255', () => {
  // A = const nu (forge const-at-paint-root)
  const g = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP(C(3), GENP('throb')) })],
  }, [Float64Array.from([10])], 1);
  assert.equal(g.draws.length, 1, 'zéro crash');
  assert.equal(new Uint32Array(g.draws[0].data.buffer)[5], 0, 'A garbage : peinture na (0 transparent)');
  assert.equal(g.draws[0].anim, undefined, 'aucun slot armé');
  assert.equal(g.scene.prog.anim[0].dropped, 1, 'refus COMPTÉ');
  // T7EK : line {color: fade} — canal 11 ∈ KCH.seg ⇒ ARMÉ ; la peinture = A@255 (le fade vit au canal 11, le GPU module l'alpha)
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: { p: 'pair', a: COORD(C(0), C(10)), b: COORD(C(3), C(40)) }, width: C(2), color: FADEP({ p: 'color', v: 0x11aa5580 }, GENP('throb')) }, { t: 'line' })],
  }, [Float64Array.from([10, 20, 30, 40])], 4);
  const d = draws[0];
  assert.equal(d.k, 'seg');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(0x11aa55ff, 1), 'peinture seg = A@255 (l\'alpha propre remplacé — la courbe pilote l\'alpha au FS)');
  assert.ok(d.anim, 'DrawAnim attaché');
  assert.equal(d.anim.slots.length, 1, 'T7EK : le fade seg est ARMÉ (canal 11 ∈ KCH.seg)');
  assert.equal(d.anim.slots[0].sel & 15, ANIM_CH.alphaStrokeLeg, 'canal 11 = alphaStrokeLeg (color/stroke → stroke-leg)');
  assert.deepEqual([d.anim.dropped, d.anim.mixB], [0, null], 'armé, non droppé ; throb (base null) ⇒ mixB null (fade-in byte-identique)');
});

test('T7E9 ⑥ : fade t CONST (forge — le lang fold en amont) : AUCUN canal, peinture = A@255 STATIQUE (la loi display)', () => {
  const { scene, draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP({ p: 'color', v: 0xff000080 }, C(0.5)) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.equal(d.anim, undefined, 't const : jamais un canal');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(0xff0000ff, 1), 'A@255 statique (fade(A, const) réel est foldé withAlpha par le LANG — ceci pinne la totalité display du forge)');
  assert.equal(scene.prog.anim[0], null, 'aucun NodeAnim');
});

test('T7E9 ⑦ : fade ⊗ opacité ANIMÉE (ch0) — 2 slots {0, 10} : le per-jambe s\'ajoute, l\'opacité-draw reste sur SON canal composite', () => {
  const plan = mkPlan({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4),
      fill: FADEP({ p: 'color', v: 0xff0000ff }, GENP('throb')),
      opacity: GENP('throb') })],
  });
  assert.equal(validateScenePlanShape(plan, plan.feeds).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  const animCtx = { settled: new Map(), springFrom: new Map(), springLive: new Set() };
  const flying = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, animCtx);
  const d = flying[0];
  assert.deepEqual(d.anim.slots.map((s) => s.sel & 15).sort((x, y) => x - y), [0, 10], '2 canaux : alpha-draw (0) + alpha-jambe fill (10)');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(0xff0000ff, 1), 'EN VOL : couleurs bakées à opacité 1 (la route alpha) × A@255 (fade)');
});

// ═══ T7E9out — fade-OUT (#9-out) : le TERME DE BASE per-jambe (k·α) → p0.z/w en bits f32 ═══
// sweep/tween ADMIS : baseA ≠ null ⇒ mixB[leg] = f32bits(base) (le MÊME emplacement que le
// colorB #8, libre car la jambe est mix XOR fade). fade-in base-0 (ramp/throb) ⇒ mixB NON
// touché (byte-identique). Encodage ANCRÉ aux bits IEEE-754 connus (f32bits(1.0) = 0x3F800000).

const f32bits = (x) => new Uint32Array(new Float32Array([x]).buffer)[0];

test('T7E9out ① : fill fade(A, sweep(1→0)) — base 1 → mixB[0] = f32bits(1.0) (0x3F800000) ; slot canal 10 K=−1 ; A@255 baké (l\'alpha vit au canal)', () => {
  assert.equal(f32bits(1.0), 0x3f800000, 'ancrage IEEE-754 : les bits de 1.0f = 0x3F800000 (le round-trip pokeU32→p0.z→f32 est bit-exact)');
  const { scene, draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP({ p: 'color', v: 0xff000080 }, GENP('sweep', [{ p: 'pair', a: C(1), b: C(0) }, DURP(400)])) })],
  }, [Float64Array.from([10, 20])], 2);
  const d = draws[0];
  assert.ok(d.anim.mixB instanceof Uint32Array, 'mixB ALLOUÉ (le fade-out porte une base — plus null)');
  assert.deepEqual([...d.anim.mixB], [f32bits(1.0), 0], 'mixB[0] (p0.z) = bits f32 de la base 1 ; la lane stroke (p0.w) reste 0');
  assert.equal(d.anim.slots.length, 1);
  assert.equal(d.anim.slots[0].sel & 15, ANIM_CH.alphaFillLeg, 'canal 10 = alphaFillLeg');
  assert.equal(d.anim.slots[0].k, -1, 'K = k·(β−α) = −1 (WGSL : clamp(1 + (−1)·c) = fade-OUT)');
  // A@255 STATIQUE au stream : l'alpha vit au CANAL (base + courbe), le pack ne bake JAMAIS la
  // base (animMeta.z/alphaBase = le canal ch0 SEUL) — la photographie du repos = A@255
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(0xff0000ff, 1), 'i_fill = A@255 (l\'alpha 0x80 remplacé — le canal pilote)');
  assert.equal(scene.prog.anim[0].dropped, 0);
});

test('T7E9out ② : fade-in NE touche PAS mixB — ramp/throb (baseA null) ⇒ mixB null (byte-id) ; sweep(0→1) (baseA 0) ⇒ mixB[0]=0 (render-identique)', () => {
  // ramp (base 0, baseA null) ⇒ mixB reste null : p0.z/w = 0 par défaut ⇒ clamp(0 + K·c)
  // byte-IDENTIQUE au transport fade-in T5 (le gate `baseA ≠ null` protège la non-régression)
  const r = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP({ p: 'color', v: 0xff0000ff }, GENP('ramp', [DURP(400)])) })],
  }, [Float64Array.from([10])], 1);
  assert.equal(r.draws[0].anim.mixB, null, 'ramp (base 0) : mixB NON alloué (byte-identique au fade-in T5)');
  // sweep(0→1) = fade-in par sweep : baseA = 0 (≠ null) ⇒ mixB[0] = f32bits(0) = 0 (ALLOUÉ mais
  // bit-identique au défaut p0.z=0 : le RENDU reste byte-identique, seule l'allocation diffère —
  // le gate est `baseA ≠ null`, PAS `baseA truthy`)
  const s = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP({ p: 'color', v: 0xff0000ff }, GENP('sweep', [{ p: 'pair', a: C(0), b: C(1) }, DURP(400)])) })],
  }, [Float64Array.from([10])], 1);
  assert.deepEqual([...s.draws[0].anim.mixB], [f32bits(0), 0], 'sweep(0→1) : mixB[0] = bits de 0.0 = 0 (rendu p0.z=0 identique au défaut)');
  assert.equal(s.draws[0].anim.slots[0].k, 1, 'K = 1 (fade-in)');
});

test('T7E9out ③ : DEUX jambes fade-out (fill + stroke) → mixB = [f32bits(baseFill), f32bits(baseStroke)] (bases per-jambe DISJOINTES)', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), width: C(2),
      fill: FADEP({ p: 'color', v: 0xff0000ff }, GENP('sweep', [{ p: 'pair', a: C(1), b: C(0) }, DURP(400)])),
      stroke: FADEP({ p: 'color', v: 0x0000ffff }, GENP('sweep', [{ p: 'pair', a: C(0.5), b: C(0) }, DURP(400)])) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.deepEqual([...d.anim.mixB], [f32bits(1.0), f32bits(0.5)], 'mixB = [base fill 1 → p0.z, base stroke 0,5 → p0.w] — jambes disjointes');
  assert.deepEqual(d.anim.slots.map((sl) => sl.sel & 15).sort((a, b) => a - b), [ANIM_CH.alphaFillLeg, ANIM_CH.alphaStrokeLeg], '2 slots : canaux 10 + 11');
});

test('T7E9out ④ : mix ⊗ fade-out COEXISTENT (jambes différentes) → mixB = [colorB (mix #8, u32), f32bits(base) (fade #9-out)]', () => {
  // fill:mix (canal 8 → mixB[0] = colorB u32 LE) + stroke:fade-out (canal 11 → mixB[1] = f32bits(base)) :
  // un SEUL emplacement p0.z/w, DEUX interprétations (le canal armé décide — mix XOR fade par jambe)
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), width: C(2),
      fill: MIXP({ p: 'color', v: 0xff0000ff }, { p: 'color', v: 0x00ff00ff }, GENP('throb')),
      stroke: FADEP({ p: 'color', v: 0x0000ffff }, GENP('sweep', [{ p: 'pair', a: C(1), b: C(0) }, DURP(400)])) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.deepEqual([...d.anim.mixB], [rgbaToLE(0x00ff00ff, 1), f32bits(1.0)], 'mixB[0] = B du mix (colorB u32) ; mixB[1] = base du fade (bits f32)');
  assert.deepEqual(d.anim.slots.map((sl) => sl.sel & 15).sort((a, b) => a - b), [ANIM_CH.mixFill, ANIM_CH.alphaStrokeLeg], '2 slots : mixFill(8) + alphaStrokeLeg(11)');
});

// ═══ T7EK — colorMix (#8) + fade (#9) ÉTENDUS à mesh/seg/tex : le pack ARME sur le leg du kernel ═══
// mesh (path FILL, prop fill) → mixFill 8 / alphaFillLeg 10 → mixB[0] (p0.z) ; tex (glyph/image,
// prop color) → mixStroke 9 / alphaStrokeLeg 11 → mixB[1] (p0.w). Le seg (line/contour) est couvert
// par T7E8 ⑥ (T7EK) + T7E9 ⑤ (T7EK). La LANE p0.z|w suit le canal du leg (miroir EXACT du VS wgsl).
const TRI_CMDS = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];

test('T7EK mesh ① : path fill mix(up, down, throb()) — canal 8 (mixFill), B_fill au mixB[0] (p0.z), A bakée i_tint', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ d: { p: 'path', cmds: TRI_CMDS }, at: COORD(C(5), C(100)), fill: MIXP(TOKP('up'), TOKP('down'), GENP('throb')) }, { t: 'path' })],
  }, [Float64Array.from([10])], 1);
  const mesh = draws.find((d) => d.k === 'mesh');
  assert.ok(mesh && mesh.anim, 'draw mesh + DrawAnim');
  assert.equal(new Uint32Array(mesh.insts.buffer)[3], rgbaToLE(UP, 1), 'i_tint (inst @3) = A (throb au repos — le GPU porte le mélange)');
  assert.equal(mesh.anim.slots.length, 1, 'mix ARMÉ (canal 8 ∈ KCH.mesh)');
  assert.equal(mesh.anim.slots[0].sel & 15, ANIM_CH.mixFill, 'canal 8 = mixFill (fill → fill-leg)');
  assert.deepEqual([...mesh.anim.mixB], [rgbaToLE(DOWN, 1), 0], 'B au [0] (p0.z) — le leg FILL du mesh (miroir VS : unpackU(u.p0.z))');
});

test('T7EK mesh ② : path fill fade(A, sweep(1→0)) — canal 10, base 1 → mixB[0] = f32bits(1.0) (p0.z, JAMAIS p0.w)', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ d: { p: 'path', cmds: TRI_CMDS }, at: COORD(C(5), C(100)), fill: FADEP({ p: 'color', v: 0xff000080 }, GENP('sweep', [{ p: 'pair', a: C(1), b: C(0) }, DURP(400)])) }, { t: 'path' })],
  }, [Float64Array.from([10])], 1);
  const mesh = draws.find((d) => d.k === 'mesh');
  assert.ok(mesh && mesh.anim, 'draw mesh + DrawAnim');
  assert.equal(mesh.anim.slots[0].sel & 15, ANIM_CH.alphaFillLeg, 'canal 10 = alphaFillLeg (fade fill du path)');
  assert.deepEqual([...mesh.anim.mixB], [f32bits(1.0), 0], 'base fade-OUT au mixB[0] (p0.z) — le mesh lit sa base à p0.z (animAlphaLeg ch10)');
});

test('T7EK tex ① : text color mix(up, down, throb()) — canal 9 (mixStroke), B au mixB[1] (p0.w), A@255 bakée i_tint', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: '42' }, at: COORD(C(0), F(0)), size: C(10), color: MIXP(TOKP('up'), TOKP('down'), GENP('throb')) }, { t: 'text' })],
  }, [Float64Array.from([42.5])], 1);
  const d = draws.find((x) => x.k === 'tex');
  assert.ok(d && d.anim, 'draw tex + DrawAnim');
  assert.equal(new Uint32Array(d.data.buffer)[9], rgbaToLE(UP, 1), 'i_tint (glyphe @9) = A (throb au repos)');
  assert.equal(d.anim.slots.length, 1, 'mix ARMÉ (canal 9 ∈ KCH.tex)');
  assert.equal(d.anim.slots[0].sel & 15, ANIM_CH.mixStroke, 'canal 9 = mixStroke (color → stroke-leg, comme le seg)');
  assert.deepEqual([...d.anim.mixB], [0, rgbaToLE(DOWN, 1)], 'B au [1] (p0.w) — le leg du tex (miroir VS partagé : unpackU(u.p0.w))');
});

test('T7EK tex ② : text color fade(A, throb) — canal 11 (alphaStrokeLeg), throb (base null) ⇒ mixB null (fade-in byte-identique)', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: '42' }, at: COORD(C(0), F(0)), size: C(10), color: FADEP(TOKP('up'), GENP('throb')) }, { t: 'text' })],
  }, [Float64Array.from([42.5])], 1);
  const d = draws.find((x) => x.k === 'tex');
  assert.ok(d && d.anim, 'draw tex + DrawAnim');
  assert.equal(d.anim.slots[0].sel & 15, ANIM_CH.alphaStrokeLeg, 'canal 11 = alphaStrokeLeg (fade color du glyphe)');
  assert.equal(d.anim.mixB, null, 'throb (base null) ⇒ mixB null — p0.z/w restent 0, byte-identique au non-fade');
});

test('T7EK ③ : byte-inertie — mesh/tex à peinture STATIQUE : aucun DrawAnim (mixB jamais alloué ⇒ p0.z/w = 0)', () => {
  const m = pack({
    feeds: 1,
    nodes: [mkNode({ d: { p: 'path', cmds: TRI_CMDS }, at: COORD(C(5), C(100)), fill: COLOR(0x8844ffff) }, { t: 'path' })],
  }, [Float64Array.from([10])], 1);
  const mesh = m.draws.find((d) => d.k === 'mesh');
  assert.equal(mesh.anim, undefined, 'mesh : fill statique ⇒ aucun DrawAnim (le renderer laisse p0.z/w à 0, byte-identique)');
  const t = pack({
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: '42' }, at: COORD(C(0), F(0)), size: C(10), color: COLOR(0x11aa55ff) }, { t: 'text' })],
  }, [Float64Array.from([42.5])], 1);
  const tex = t.draws.find((x) => x.k === 'tex');
  assert.equal(tex.anim, undefined, 'tex : peinture statique ⇒ aucun DrawAnim (byte-identique au monde non-mix)');
});

// ═══ T7EC — `sweep-du-t-de-mix` + `fade(mix)` : la BASE aux (animMeta.w, bit 13) au PACK ═══
// Un mix PARTIEL (base du t) et un fade(mix) NICHÉ (base de l'α pendant que la jambe mixe) posent
// leur base dans animMeta.w (auxB, unorm16 fill|stroke) + le bit 13 sur le slot — car p0.z/w tient
// déjà le colorB du mix. Byte-inertie : les cas #8/#9/#9out/kernels gardent auxB null (animMeta.w
// jamais poké) + aucun bit 13. Le TRIPLE (fade d'un mix partiel) est base-compté (2 bases ≠ 1 jambe).
const SWP = (a, b, ms = 300) => GENP('sweep', [{ p: 'pair', a: C(a), b: C(b) }, DURP(ms)]);
const packAuxRef = (f, s) => (Math.round(f * 65535) | (Math.round(s * 65535) << 16)) >>> 0;

test('T7EC ① : sweep-mix-t fill mix(a,b,sweep(0.2,0.8)) — mixB[0]=LE(b) (p0.z), auxB fill=round(0.2·65535), bit 13 sur le slot ch8', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: MIXP({ p: 'color', v: A }, { p: 'color', v: B }, SWP(0.2, 0.8)) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.equal(d.anim.slots.length, 1);
  assert.equal(d.anim.slots[0].sel & 15, ANIM_CH.mixFill, 'canal 8 = mixFill');
  assert.ok((d.anim.slots[0].sel & SEL_AUXBASE) !== 0, 'bit 13 SET (le t-base vit dans l\'aux, p0.z tient le colorB)');
  assert.deepEqual([...d.anim.mixB], [rgbaToLE(B, 1), 0], 'mixB[0] = colorB (p0.z) INCHANGÉ — la base va à l\'aux, jamais à p0.z');
  assert.equal(d.anim.auxB, packAuxRef(0.2, 0), 'auxB : moitié fill = round(0.2·65535) = 13107, moitié stroke 0');
});

test('T7EC ② : fade(mix) fade-IN fill fade(mix(a,b,throb()),ramp()) — 2 slots {ch8 SANS bit13, ch10 bit13}, mixB[0]=LE(b), auxB fill=0', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP(MIXP({ p: 'color', v: A }, { p: 'color', v: B }, GENP('throb')), GENP('ramp', [DURP(300)])) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.equal(d.anim.slots.length, 2, 'le fade(mix) arme les 2 canaux de la jambe (mix 8 + fade 10)');
  const bySel = Object.fromEntries(d.anim.slots.map((sl) => [sl.sel & 15, sl]));
  assert.ok(bySel[ANIM_CH.mixFill] && (bySel[ANIM_CH.mixFill].sel & SEL_AUXBASE) === 0, 'le mix (ch8) : PAS de bit 13 (mix plein, lit p0.z = colorB)');
  assert.ok(bySel[ANIM_CH.alphaFillLeg] && (bySel[ANIM_CH.alphaFillLeg].sel & SEL_AUXBASE) !== 0, 'le fade (ch10) : bit 13 SET (base α depuis l\'aux car p0.z tient le colorB)');
  assert.deepEqual([...d.anim.mixB], [rgbaToLE(B, 1), 0], 'mixB[0] = colorB du mix (p0.z)');
  assert.equal(d.anim.auxB, 0, 'auxB = 0 (fade-in : base α 0) — NON-null car la jambe mixe (le bit 13 lit l\'aux=0, pas p0.z)');
});

test('T7EC ③ : fade(mix) fade-OUT fill fade(mix(a,b,throb()),sweep(1→0)) — auxB fill=65535 (base α 1 dans l\'aux, PAS p0.z)', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP(MIXP({ p: 'color', v: A }, { p: 'color', v: B }, GENP('throb')), SWP(1, 0)) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  const fadeSlot = d.anim.slots.find((sl) => (sl.sel & 15) === ANIM_CH.alphaFillLeg);
  assert.ok((fadeSlot.sel & SEL_AUXBASE) !== 0, 'le fade (ch10) : bit 13 SET');
  assert.deepEqual([...d.anim.mixB], [rgbaToLE(B, 1), 0], 'mixB[0] = colorB du mix (p0.z) INCHANGÉ — l\'α NE l\'écrase PAS (bit 13 la route à l\'aux)');
  assert.equal(d.anim.auxB, packAuxRef(1, 0), 'auxB fill = round(1·65535) = 65535 (la base α du fade-out va à l\'aux, PAS à p0.z qui tient le colorB)');
});

test('T7EC ④ : 2 jambes mix PARTIEL (fill + stroke) — auxB fill ET stroke (t-bases DISJOINTES), 2 slots, 2 bit13 (8 + 9)', () => {
  const A = 0xff0000ff, B = 0x00ff00ff, C2 = 0x0000ffff, D2 = 0xffff00ff;
  // 2 jambes de fade(mix) = 4 slots anim > ANIM_SLOTS(3) : AU-DESSUS du cap (la 4e jambe droppe).
  // On prouve les 2 MOITIÉS aux DISJOINTES (le pack unpack2x16 fill|stroke) par 2 mix PARTIELS = 2 slots
  // (chaque t-base part en aux car le colorB occupe p0.z/w) — sous le cap. Le fade-aux moitié-fill est
  // couvert par ② (fill fade(mix)) ; ici le mix-aux couvre les DEUX moitiés (.x fill / .y stroke).
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), width: C(2),
      fill: MIXP({ p: 'color', v: A }, { p: 'color', v: B }, SWP(0.2, 0.8)),
      stroke: MIXP({ p: 'color', v: C2 }, { p: 'color', v: D2 }, SWP(0.3, 0.7)) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.equal(d.anim.slots.length, 2, 'mix fill(8) + mix stroke(9) — 2 slots partiels (sous le cap 3)');
  assert.deepEqual([...d.anim.mixB], [rgbaToLE(B, 1), rgbaToLE(D2, 1)], 'mixB = [colorB fill, colorB stroke] (p0.z/w INCHANGÉ)');
  assert.equal(d.anim.auxB, packAuxRef(0.2, 0.3), 'auxB = fill round(0.2·65535) | (stroke round(0.3·65535) << 16) — t-bases per-jambe DISJOINTES (unpack2x16 .x/.y)');
  const aux = d.anim.slots.filter((sl) => (sl.sel & SEL_AUXBASE) !== 0).map((sl) => sl.sel & 15).sort((a, b) => a - b);
  assert.deepEqual(aux, [ANIM_CH.mixFill, ANIM_CH.mixStroke], 'bit 13 sur les 2 slots MIX partiels (8 + 9), jamais ailleurs');
});

test('T7EC ⑤ : byte-inertie — mix plain / fade-in / fade-out-sans-mix / mesh : auxB NULL, aucun bit 13, mixB INCHANGÉ (#8/#9/#9out/kernel)', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  // mix plain (throb) : auxB null, mixB[0]=colorB, pas de bit 13 (#8 intact)
  const mp = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: MIXP({ p: 'color', v: A }, { p: 'color', v: B }, GENP('throb')) })] }, [Float64Array.from([10])], 1).draws[0];
  assert.equal(mp.anim.auxB, null, 'mix plain : auxB NULL (animMeta.w jamais poké — byte-identique #8)');
  assert.equal(mp.anim.slots[0].sel & SEL_AUXBASE, 0, 'mix plain : PAS de bit 13');
  assert.deepEqual([...mp.anim.mixB], [rgbaToLE(B, 1), 0], 'mixB #8 INCHANGÉ');
  // fade-in (throb, SANS mix) : auxB null, mixB null, pas de bit 13 (#9 intact)
  const fi = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP({ p: 'color', v: A }, GENP('throb')) })] }, [Float64Array.from([10])], 1).draws[0];
  assert.deepEqual([fi.anim.auxB, fi.anim.mixB, fi.anim.slots[0].sel & SEL_AUXBASE], [null, null, 0], 'fade-in : auxB null, mixB null, pas de bit 13 (#9 byte-identique)');
  // fade-out SANS mix (sweep 1→0) : auxB null, mixB[0]=f32bits(1) (#9-out p0.z), pas de bit 13
  const fo = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP({ p: 'color', v: A }, SWP(1, 0)) })] }, [Float64Array.from([10])], 1).draws[0];
  assert.equal(fo.anim.auxB, null, 'fade-out SANS mix : auxB NULL (la base reste en p0.z bits f32, #9-out INCHANGÉ)');
  assert.equal(fo.anim.slots[0].sel & SEL_AUXBASE, 0, 'fade-out sans mix : PAS de bit 13 (animAlphaLeg lit pzw)');
  assert.deepEqual([...fo.anim.mixB], [f32bits(1.0), 0], 'mixB[0] = f32bits(1) — #9-out p0.z INCHANGÉ');
  // mesh mix (kernel) : auxB null
  const me = pack({ feeds: 1, nodes: [mkNode({ d: { p: 'path', cmds: TRI_CMDS }, at: COORD(C(5), C(100)), fill: MIXP(TOKP('up'), TOKP('down'), GENP('throb')) }, { t: 'path' })] }, [Float64Array.from([10])], 1).draws.find((x) => x.k === 'mesh');
  assert.equal(me.anim.auxB, null, 'mesh mix : auxB NULL (kernel #8 byte-identique)');
});

test('T7EC ⑥ : le TRIPLE (fade d\'un mix PARTIEL) — base-compté (dropped=1), aucun DrawAnim, photographie STATIQUE oklabMix(a,b,0.8)@255', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  const { scene, draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP(MIXP({ p: 'color', v: A }, { p: 'color', v: B }, SWP(0.2, 0.8)), GENP('ramp', [DURP(100)])) })],
  }, [Float64Array.from([10])], 1);
  const d = draws[0];
  assert.equal(d.anim, undefined, 'TRIPLE : aucun slot armé (base-compté, jamais un canal — 2 bases ≠ 1 jambe)');
  assert.equal(scene.prog.anim[0].dropped, 1, 'le TRIPLE est COMPTÉ (dropped=1, jamais silencieux)');
  // photographie STATIQUE : la couleur mixée-settle (t=clamp(0.2+0.6)=0.8) @ alpha forcé 255 — jamais un garbage
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE((oklabMix(A, B, 0.8) | 0xff) >>> 0, 1), 'photo = oklabMix(a,b,0.8) @ α255 (dégradation gracieuse, couleur composée réelle)');
});

test('T7EC ⑦ : paintAt (photographie du repos) — sweep-mix-t settle t = clamp(baseA+k)=0.75 ; fade(mix) settle = oklabMix(a,b,tEnd)|0xff', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  // sweep-mix-t : t de repos = clamp(baseA 0.25 + k 0.5) = 0.75 (côté b) — valeurs f64-exactes
  const st = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: MIXP({ p: 'color', v: A }, { p: 'color', v: B }, SWP(0.25, 0.75)) })] }, [Float64Array.from([10])], 1).draws[0];
  assert.equal(new Uint32Array(st.data.buffer)[5], rgbaToLE(oklabMix(A, B, 0.75) >>> 0, 1), 'sweep-mix-t : settle t = clamp(0.25+0.5) = 0.75 (la BASE décale le settle — sans elle, 0.5)');
  // fade(mix) : la photo = mix interne @ settle (ramp tEnd=1 → B) | 0xff (alpha forcé 255)
  const fm = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: FADEP(MIXP({ p: 'color', v: A }, { p: 'color', v: B }, GENP('ramp', [DURP(300)])), GENP('ramp', [DURP(100)])) })] }, [Float64Array.from([10])], 1).draws[0];
  assert.equal(new Uint32Array(fm.data.buffer)[5], rgbaToLE((oklabMix(A, B, 1) | 0xff) >>> 0, 1), 'fade(mix) : photo du mix interne @ settle (ramp tEnd=1 → vert) @ α255');
});

test('T7EC ⑧ : mix-t FORGÉ hors-[0,1] (arbitre owner) — baseA CLAMPÉE [0,1] au settle CPU = MIROIR de l\'aux GPU (unorm16), plus de settle-pop', () => {
  const A = 0xff0000ff, B = 0x00ff00ff;
  // sweep(-0.2, 0.8) : baseA=-0.2 (k=1.0). Settle CPU = clamp(clamp(-0.2)+1.0) = clamp(0+1.0) = 1.0 → B PUR,
  // MIROIR du GPU (base clampée 0 par unorm16 ⇒ clamp(0 + 1.0·c(1)) = 1.0). SANS le clamp interne : clamp(-0.2+1.0)=0.8 ≠ 1.0 = POP.
  const lo = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: MIXP({ p: 'color', v: A }, { p: 'color', v: B }, SWP(-0.2, 0.8)) })] }, [Float64Array.from([10])], 1).draws[0];
  assert.equal(new Uint32Array(lo.data.buffer)[5], rgbaToLE(oklabMix(A, B, 1) >>> 0, 1), 'sweep(-0.2,0.8) : baseA clampée 0 ⇒ settle t = 1.0 (B pur) = GPU, PAS 0.8 (le pop d\'avant le fix)');
  // sweep(1.5, 0.5) : baseA=1.5→clamp 1.0 (k=-1.0). Settle = clamp(1.0-1.0) = 0.0 → A EXACT (paintAt t=0 rend A sans aller-retour), MIROIR du GPU. SANS clamp : clamp(1.5-1.0)=0.5 → olive = POP.
  const hi = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: MIXP({ p: 'color', v: A }, { p: 'color', v: B }, SWP(1.5, 0.5)) })] }, [Float64Array.from([10])], 1).draws[0];
  assert.equal(new Uint32Array(hi.data.buffer)[5], rgbaToLE(A >>> 0, 1), 'sweep(1.5,0.5) : baseA clampée 1 ⇒ settle t = 0.0 (A exact) = GPU, PAS 0.5 (olive)');
});

// ═══ T7F2 — #7 opacity de CONTENEUR (fan-out ch0) : slots hérités, anti-double-compte ═══
// Le prog d'opacity d'un conteneur est HÉRITÉ par chaque feuille (scene-anim) ; ICI on
// pinne le PACK : le slot ch0 émis (sel canal 0, stag = 0), l'armement pk.alpha sous LA
// PV du conteneur (fromOp — jamais l'opacity propre de la feuille), et l'ANTI-DOUBLE-
// COMPTE de groupFx : ARMÉ = fold skippé (le slot porte la courbe) ; NU = fold genBase
// (photographie du settle, l'ancien monde byte-exact).

const T7F2_CTX = () => ({ settled: new Map(), springFrom: new Map(), springLive: new Set() });

test('T7F2-P1 : group{opacity: throb()} > [dot, line] — slots ch0 émis (stag 0) ; ARMÉ : fold skippé (repos PAS compté 2×) ; NU : fold genBase (photo du settle)', () => {
  const FILL = 0x11aa55ff, LINE = 0xff8800ff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: GENP('throb') } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL) }, { parent: 0 }),
      mkNode({ at: { p: 'pair', a: COORD(C(0), C(100)), b: COORD(C(3), C(130)) }, color: COLOR(LINE) }, { t: 'line', parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10, 20])], 2);
  // ARMÉ (le monde overlay) : le slot porte la courbe — le fold NE compte PAS le repos
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const dDot = armed.find((d) => d.k === 'shape');
  const dSeg = armed.find((d) => d.k === 'seg');
  for (const [d, col, ui] of [[dDot, FILL, 5], [dSeg, LINE, 5]]) {
    assert.ok(d.anim, 'DrawAnim attaché (le prog hérité EST dans na.progs)');
    assert.equal(d.anim.slots.length, 1, 'UN slot ch0 hérité');
    assert.equal(d.anim.slots[0].sel, packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear), 'sel = canal 0 (alpha), throb, linear');
    assert.equal(d.anim.slots[0].k, 1, 'K = 1 (l\'échelle opacity est 1)');
    assert.equal(d.anim.slots[0].settleZero, true, 'settleZero : le slot hérité ne settle-marque jamais');
    assert.equal(d.anim.stag, 0, 'stag = 0 — PHASE UNIFORME (le groupe fond ENSEMBLE, jamais le stagger per-instance)');
    assert.equal(d.anim.alphaBase, null, 'throb : pas de terme de base (fa[14] restera 0)');
    assert.equal(new Uint32Array(d.data.buffer)[ui], rgbaToLE(col, 1), 'ANTI-DOUBLE-COMPTE : couleurs foldées SANS le repos du throb (fold skippé — seul le slot porte la courbe)');
  }
  // NU (tests/pick/parité — pas d'animCtx) : l'ancien monde EXACT — fold genBase(throb) = 0
  const nu = packScene(scene, VIEW, HOSTS);
  const nDot = nu.find((d) => d.k === 'shape');
  assert.equal(new Uint32Array(nDot.data.buffer)[5], rgbaToLE(FILL, 0), 'pack NU : fold genBase (throb repos 0) — la photographie du settle, byte-identique à l\'ancien monde');
  assert.equal(nDot.anim.slots.length, 1, 'le slot est attaché au nu aussi (attachAnim lit prog.anim — l\'overlay armera)');
});

test('T7F2-P2 : opacity conteneur STATIQUE (0.5) — fold INCHANGÉ armé comme nu (byte-inertie), AUCUN slot', () => {
  const FILL = 0xffffffff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: C(0.5) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  const nu = packScene(scene, VIEW, HOSTS);
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  assert.equal(new Uint32Array(nu[0].data.buffer)[5], rgbaToLE(FILL, 0.5), 'fold statique 0,5 (le chemin actuel)');
  assert.deepEqual(armed, nu, 'armé ≡ nu à l\'objet près (aucun prog nulle part ⇒ pk null — byte-inertie du volet)');
  assert.equal(nu[0].anim, undefined, 'aucun slot (const n\'est pas time-gen)');
  // conteneur STATIQUE sous un pack ARMÉ AILLEURS (une feuille sœur à opacity ch0 propre ⇒
  // pk.alpha NON-null) : la PV du conteneur N'est PAS armée ⇒ rows undefined ⇒ le fold 0,5
  // TIENT — la garde ne skippe JAMAIS un fold statique (le chemin rows-undefined pinné).
  const plan2 = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: C(0.5) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL) }, { parent: 0 }),
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xff0000ff), opacity: GENP('ramp', [DURP(300)]) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan2, 1).ok, true);
  const sc2 = materializeDrawScene(compileDrawProgram(plan2), [Float64Array.from([10])], 1);
  const armed2 = packScene(sc2, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  assert.equal(new Uint32Array(armed2[0].data.buffer)[5], rgbaToLE(FILL, 0.5), 'conteneur statique sous pk.alpha non-null (armé ailleurs) : fold 0,5 INTACT (rows undefined ⇒ jamais skippé)');
});

test('T7F2-P3 : MULTIPLICATIF — opacity PROPRE (ramp) × conteneur (throb) = 2 slots ch0 ; l\'opacity STATIQUE propre survit au fold (fromOp arme LA PV du conteneur)', () => {
  const FILL = 0x11aa55ff;
  // (a) propre ANIMÉE + conteneur : 2 slots ch0 (animAlpha les multiplie), couleurs foldées à 1 (les 2 en vol)
  const planA = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: GENP('throb') } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL), opacity: GENP('ramp', [DURP(300)]) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(planA, 1).ok, true);
  const scA = materializeDrawScene(compileDrawProgram(planA), [Float64Array.from([10])], 1);
  const dA = packScene(scA, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(dA.anim.slots.length, 2, 'DEUX slots ch0 (propre + conteneur) — animAlpha compose feuille × conteneur');
  assert.deepEqual(dA.anim.slots.map((s) => s.sel), [
    packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear),
    packSel(ANIM_CH.alpha, ANIM_KIND.fin, ANIM_EASE.linear),
  ], 'ordre : HÉRITÉ d\'abord (purge r2 — il GAGNE le cap, owner), propre ensuite (multiplicatif : l\'ordre est neutre au kernel)');
  assert.equal(dA.anim.alphaBase, null, 'les deux base-free ⇒ animMeta.z = 0 (aucune pollution croisée)');
  assert.equal(dA.anim.stag, 0);
  assert.equal(new Uint32Array(dA.data.buffer)[5], rgbaToLE(FILL, 1), 'les 2 opacités en vol ⇒ couleurs foldées à 1 (chaque courbe vit dans SON slot)');
  // (b) propre STATIQUE 0,5 + conteneur animé : le fold garde 0,5 (l'armement hérité vise
  // LA PV du CONTENEUR — l'opacity propre de la feuille n'est JAMAIS foldée-à-1 à tort)
  const planB = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: GENP('throb') } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL), opacity: C(0.5) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(planB, 1).ok, true);
  const scB = materializeDrawScene(compileDrawProgram(planB), [Float64Array.from([10])], 1);
  const dB = packScene(scB, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(dB.anim.slots.length, 1, 'un slot (conteneur seul)');
  assert.equal(new Uint32Array(dB.data.buffer)[5], rgbaToLE(FILL, 0.5), 'l\'opacity STATIQUE propre (0,5) SURVIT — seul le fold du CONTENEUR est skippé (pk.alpha sous SA PV, via fromOp)');
});

test('T7F2-P4 : conteneur sweep(0.3→1) SEUL — alphaBase = 0,3 posé sur le draw (animMeta.z) ; NU : fold settle côté b (1)', () => {
  const FILL = 0xff0000ff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: GENP('sweep', [{ p: 'pair', a: C(0.3), b: C(1) }, DURP(400)]) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  const d = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(d.anim.slots.length, 1);
  assert.equal(d.anim.slots[0].sel, packSel(ANIM_CH.alpha, ANIM_KIND.fin, ANIM_EASE.smooth), 'sweep : fin smooth');
  assert.ok(Math.abs(d.anim.alphaBase - 0.3) < 1e-12, 'alphaBase = k·a = 0,3 (animMeta.z — clamp(0,3 + 0,7·c))');
  assert.ok(Math.abs(d.anim.slots[0].k - 0.7) < 1e-12, 'K = k·(b−a) = 0,7');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(FILL, 1), 'armé : fold skippé');
  const nu = packScene(scene, VIEW, HOSTS)[0];
  assert.equal(new Uint32Array(nu.data.buffer)[5], rgbaToLE(FILL, 1), 'NU : fold genBase(sweep) = côté b = 1 (photo du settle)');
});

test('T7F2-P5 : stagger ⊗ opacity-conteneur — le slot hérité est REFUSÉ (compté à l\'extraction), le fold RE-PREND (jamais un trou silencieux)', () => {
  const FILL = 0x11aa55ff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: GENP('throb'), stagger: C(1) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10, 20])], 2);
  assert.deepEqual([scene.prog.anim[1].progs.length, scene.prog.anim[1].dropped], [0, 1], 'feuille staggée : héritage refusé-COMPTÉ (extraction)');
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const d = armed[0];
  assert.ok(!d.anim || d.anim.slots.every((s) => (s.sel & 15) !== 0), 'AUCUN slot ch0 (pas de fondu désynchronisé)');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(FILL, 0), 'le fold RE-PREND (genBase throb = 0 — fromOp ∉ progs ⇒ groupFx re-folde) : l\'ancien monde, compté');
});

test('T7F2-P6 : nesting — group{throb} > group{ramp} > dot = 2 slots ch0 hérités sur UN draw (cap-3 intact ailleurs)', () => {
  const FILL = 0x2255ccff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: GENP('throb') } },
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { opacity: GENP('ramp', [DURP(200)]) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL) }, { parent: 1 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  const d = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(d.anim.slots.length, 2, '2 conteneurs animés ⇒ 2 slots ch0 (animAlpha multiplie tous)');
  assert.deepEqual(d.anim.slots.map((s) => [s.sel & 15, (s.sel >> 4) & 15]), [[0, ANIM_KIND.fin], [0, ANIM_KIND.throb]], 'proche (ramp) puis racine (throb), tous canal 0');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(FILL, 1), 'fold skippé pour LES DEUX (chaque PV armée)');
  assert.equal(d.anim.stag, 0);
});

// ── T7F2 MIXTE accepte/refuse × gen FINI (purge A r1 HIGH — le trou de couverture) ──
// Le poison bakeMap : une opacity conteneur fin-time-gen ACCEPTÉE par UNE feuille bake
// son genRef PARTAGÉ à 0 (settleZero saute la branche côté-a) ; le frère qui REFUSE
// (base/stagger) RE-FOLD via scalarAt et lisait ce 0 ⇒ packé alpha 0, INVISIBLE. Le fix :
// une PV ARMÉE (pk.alpha) mais non transportée par CETTE feuille fold son genBASE
// (pk=null = photo du settle). Ces pins rougissent AVANT-fix (alpha 0 servi).

test('T7F2-P7 : MIXTE base-refuse — group{opacity: ramp} > [X{opacity: sweep(0.2→1)}, Y{}] : X fold genBase 1 (VISIBLE), jamais le bake 0 du frère acceptant', () => {
  const FILL = 0x55aa11ff, FILL2 = 0x2255ccff;
  const mk = (withY) => mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: GENP('ramp', [DURP(400)]) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL), opacity: SWP(0.2, 1) }, { parent: 0 }),
      ...(withY ? [mkNode({ at: COORD(BAR(0), F(0)), r: C(6), fill: COLOR(FILL2) }, { parent: 0 })] : []),
    ],
  });
  const plan = mk(true);
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  // extraction : X refuse l'hérité (opacity PROPRE à base 0,2 ≠ 0 — animMeta.z partagée), COMPTÉ ; Y transporte
  assert.deepEqual([scene.prog.anim[1].progs.length, scene.prog.anim[1].dropped], [1, 1], 'X : SON sweep seul + refus hérité COMPTÉ');
  assert.equal(scene.prog.anim[1].progs[0].fromOp, undefined, 'le prog de X est le PROPRE');
  assert.equal(scene.prog.anim[2].progs[0].fromOp, 0, 'Y : le prog hérité (il ARME le genRef partagé)');
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const [dX, dY] = armed;
  // LE PIN DU BUG : X (refusante) fold le genBASE du ramp (settle 1) — AVANT-fix scalarAt
  // lisait le bake armé 0 (settleZero) du frère acceptant ⇒ rgbaToLE(FILL, 0), invisible.
  assert.equal(new Uint32Array(dX.data.buffer)[5], rgbaToLE(FILL, 1), 'X VISIBLE : fold genBase(ramp)=1 × propre armé foldé-à-1 — PAS le bake 0 empoisonné');
  assert.equal(dX.anim.slots.length, 1, 'X : un seul slot (son sweep)');
  assert.equal(dX.anim.slots[0].sel, packSel(ANIM_CH.alpha, ANIM_KIND.fin, ANIM_EASE.smooth), 'le slot de X = SON sweep');
  assert.ok(Math.abs(dX.anim.alphaBase - 0.2) < 1e-12, 'X garde SA base 0,2 (animMeta.z)');
  assert.equal(new Uint32Array(dY.data.buffer)[5], rgbaToLE(FILL2, 1), 'Y (acceptante) : fold skippé, le slot porte la courbe — INCHANGÉ');
  assert.equal(dY.anim.slots[0].settleZero, true, 'le slot hérité de Y ne settle-marque jamais');
  // INVARIANCE (la preuve empirique du brief) : les octets de X ne dépendent PAS de l'existence de Y
  const planSolo = mk(false);
  assert.equal(validateScenePlanShape(planSolo, 1).ok, true);
  const scSolo = materializeDrawScene(compileDrawProgram(planSolo), [Float64Array.from([10])], 1);
  const dSolo = packScene(scSolo, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(new Uint32Array(dSolo.data.buffer)[5], new Uint32Array(dX.data.buffer)[5], 'X packe les MÊMES octets avec ou sans le frère acceptant (le bug : ils divergeaient)');
});

test('T7F2-P8 : MIXTE stagger-refuse — group{opacity: ramp} > [Y{}, group{stagger:1} > Z{}] : Z fold genBase 1 (VISIBLE), zéro slot ch0', () => {
  const FILL = 0x55aa11ff, FILL2 = 0x2255ccff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: GENP('ramp', [DURP(400)]) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(6), fill: COLOR(FILL2) }, { parent: 0 }),
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { stagger: C(1) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL) }, { parent: 2 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  assert.deepEqual([scene.prog.anim[3].progs.length, scene.prog.anim[3].dropped], [0, 1], 'Z (staggée) : refus COMPTÉ, aucun prog');
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const [dY, dZ] = armed;
  assert.equal(new Uint32Array(dZ.data.buffer)[5], rgbaToLE(FILL, 1), 'Z VISIBLE : fold genBase(ramp)=1 — AVANT-fix le bake 0 armé par Y la rendait invisible');
  assert.ok(!dZ.anim || dZ.anim.slots.every((s) => (s.sel & 15) !== 0), 'Z : aucun slot ch0 (le refus est réel)');
  assert.equal(new Uint32Array(dY.data.buffer)[5], rgbaToLE(FILL2, 1), 'Y (acceptante) : fold skippé — INCHANGÉ');
  assert.equal(dY.anim.slots[0].sel, packSel(ANIM_CH.alpha, ANIM_KIND.fin, ANIM_EASE.linear), 'Y porte le slot hérité (ramp fin linear)');
});

test('T7F2-P9 : MIXTE fade-out — group{opacity: sweep(1→0)} > [X{opacity: throb}, Y{}] : X refusée fold le settle côté b = 0 (COMPTÉ, la dégradation v1 assumée)', () => {
  const FILL = 0x55aa11ff, FILL2 = 0x2255ccff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: SWP(1, 0, 500) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL), opacity: GENP('throb') }, { parent: 0 }),
      mkNode({ at: COORD(BAR(0), F(0)), r: C(6), fill: COLOR(FILL2) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  // X : sweep-à-base hérité ⊗ throb propre ⇒ l'hérité cède (base animMeta.z partagée), COMPTÉ
  assert.deepEqual([scene.prog.anim[1].progs.length, scene.prog.anim[1].dropped], [1, 1], 'X : refus hérité compté, throb propre gardé');
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const [dX, dY] = armed;
  // le REFUSÉ montre le SETTLE du groupe : genBase(sweep 1→0) = côté b = 0 — invisible AU REPOS
  // (l'état settlé, cohérent et COMPTÉ — jamais un garbage), PAS un accident de bake.
  assert.equal(new Uint32Array(dX.data.buffer)[5], rgbaToLE(FILL, 0), 'X : fold settle côté b (0) — la sémantique v1 du refusé (= le repos du groupe), drop compté');
  assert.equal(new Uint32Array(dY.data.buffer)[5], rgbaToLE(FILL2, 1), 'Y (acceptante) : fold skippé, courbe au slot');
  assert.ok(Math.abs(dY.anim.alphaBase - 1) < 1e-12, 'Y : alphaBase = k·a = 1 (le fondu-net vit dans animMeta.z)');
});

// ── T7F2 purge r2 (relecteur A MEDIUM, décision owner « GROUP OPACITY WINS THE CAP ») ──
// Le bug byte-prouvé : une feuille RICHE (≥3 anims propres) sous un fondu de groupe —
// l'hérité APPENDU était droppé par le cap-3 de l'attache PENDANT que le skip groupFx
// (décidé pré-cap sur fromOp ∈ progs) supprimait le fold compensateur ⇒ la feuille
// restait PLEINE (0xff…) quand ses sœurs fondaient. Owner : le fondu de groupe atteint
// TOUJOURS chaque feuille — l'hérité PRÉPENDÉ gagne le cap, une anim PROPRE droppe
// (bénin, compté) ; le résidu ≥4-nichés est refusé à l'EXTRACTION et folde son genBASE.

test('T7F2-P10 (purge r2) : group{opacity: sweep(1→0)} > [richDot(3 anims propres), plainDot] — la RICHE FOND (slot ch0 hérité SURVIT au cap, 1 anim propre droppée-comptée), UNIFORME avec la sœur', () => {
  const FILL = 0x11aa55ff, FILL2 = 0x2255ccff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: SWP(1, 0, 500) } },
      mkNode({ at: COORD(BAR(0), MOD('+', F(0), MOD('*', C(20), GENP('ramp', [DURP(300)])))), r: MOD('+', C(4), MOD('*', C(2), GENP('ramp', [DURP(300)]))), rotate: GENP('ramp', [DURP(300)]), fill: COLOR(FILL) }, { parent: 0 }),
      mkNode({ at: COORD(BAR(0), F(0)), r: C(6), fill: COLOR(FILL2) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  // extraction : l'hérité PRÉPENDÉ (progs[0]), les 3 propres suivent — rien de compté ici
  assert.deepEqual([scene.prog.anim[1].progs.length, scene.prog.anim[1].dropped], [4, 0], 'riche : 4 progs extraits (1 hérité + 3 propres), le cap tranchera à l\'attache');
  assert.equal(scene.prog.anim[1].progs[0].fromOp, 0, 'l\'hérité est progs[0] (prépendé — il gagne le cap)');
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const [dRich, dPlain] = armed;
  // LE PIN DU BUG : le slot ch0 hérité est ÉMIS sur la riche (avant-fix : appendé 4e, droppé
  // par le cap ⇒ AUCUN slot ch0 + fold skippé ⇒ 0xff… PLEIN pendant que la sœur fondait)
  assert.equal(dRich.anim.slots.length, 3, 'riche : 3 slots (le cap-3 uniforme)');
  assert.deepEqual(dRich.anim.slots.map((s) => s.sel & 15), [ANIM_CH.alpha, ANIM_CH.y, ANIM_CH.half], 'slots = [ch0 HÉRITÉ, y, half] — l\'hérité a GAGNÉ le cap, le rot PROPRE a droppé (owner : la feuille trop riche perd UNE anim propre)');
  assert.equal(dRich.anim.dropped, 1, 'l\'anim propre droppée est COMPTÉE (la perte cap-3 bénigne pré-déclarée, jamais silencieuse)');
  assert.equal(dRich.anim.slots[0].settleZero, true, 'le slot hérité ne settle-marque jamais');
  assert.ok(Math.abs(dRich.anim.alphaBase - 1) < 1e-12, 'alphaBase = k·a = 1 (le fondu-net 1→0 vit dans animMeta.z)');
  assert.ok(Math.abs(dRich.anim.slots[0].k - (-1)) < 1e-12, 'K = k·(b−a) = −1 (animA = clamp(1 − c) : 1 → 0)');
  assert.equal(new Uint32Array(dRich.data.buffer)[5], rgbaToLE(FILL, 1), 'riche EN VOL : couleurs foldées à 1 (fold skippé — LE SLOT porte la courbe du groupe)');
  assert.equal(new Uint32Array(dPlain.data.buffer)[5], rgbaToLE(FILL2, 1), 'sœur nue : pareil — le groupe fond UNIFORMÉMENT (même slot ch0, même horloge)');
  assert.deepEqual(dPlain.anim.slots.map((s) => s.sel & 15), [ANIM_CH.alpha], 'sœur : le seul slot = l\'hérité');
  // au REPOS (pack NU = photographie du settle) : le groupe ENTIER à alpha 0 — la riche
  // n\'est PLUS pleine (avant-fix elle photographiait… pareil au nu, mais restait pleine
  // EN VOL armé : le monde overlay ci-dessus est le pin discriminant)
  const nu = packScene(scene, VIEW, HOSTS);
  assert.equal(new Uint32Array(nu[0].data.buffer)[5], rgbaToLE(FILL, 0), 'NU riche : fold genBase(sweep 1→0) = côté b = 0 (settle uniforme)');
  assert.equal(new Uint32Array(nu[1].data.buffer)[5], rgbaToLE(FILL2, 0), 'NU sœur : idem — uniforme au repos');
});

test('T7F2-P11 (purge r2, cap-survie) : ≥4 conteneurs-à-opacity nichés — le plus LOINTAIN (refusé au cap-hérités) folde son genBASE, JAMAIS le skip-plein ni le bake empoisonné', () => {
  const FILL = 0x55aa11ff, FILL2 = 0x2255ccff;
  // (i) racine = THROB (genBase 0 ≠ plein 1 — le discriminant du skip-plein) ; une sœur
  // directement sous la racine ACCEPTE son prog (elle ARME la PV — le chemin refusedArmed)
  const mk = (rootGen) => mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: rootGen } },
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { opacity: GENP('ramp', [DURP(200)]) } },
      { t: 'group', parent: 1, key: null, when: null, count: null, props: { opacity: GENP('ramp', [DURP(300)]) } },
      { t: 'group', parent: 2, key: null, when: null, count: null, props: { opacity: GENP('ramp', [DURP(400)]) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(FILL) }, { parent: 3 }),
      mkNode({ at: COORD(BAR(0), F(0)), r: C(6), fill: COLOR(FILL2) }, { parent: 0 }),
    ],
  });
  const plan = mk(GENP('throb'));
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  assert.deepEqual([scene.prog.anim[4].progs.length, scene.prog.anim[4].dropped], [3, 1], 'feuille profonde : 3 hérités PROCHES + le 4e (racine) refusé-COMPTÉ à l\'extraction');
  assert.deepEqual(scene.prog.anim[4].progs.map((p) => p.fromOp), [3, 2, 1], 'les survivants = les 3 proches ; la racine (0) est le refusé');
  assert.equal(scene.prog.anim[5].progs[0].fromOp, 0, 'la sœur directe transporte la racine (elle ARME sa PV — le poison guette)');
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const [dDeep, dNear] = armed;
  assert.equal(dDeep.anim.slots.length, 3, 'profonde : 3 slots ch0 (les hérités survivants)');
  assert.ok(dDeep.anim.slots.every((s) => (s.sel & 15) === 0), 'tous ch0');
  // LE PIN : la racine refusée folde son genBASE (throb repos 0) — le skip pré-cap d\'avant
  // aurait renvoyé PLEIN (fold supprimé) ; le bake armé (0 aussi pour throb) est doublé par
  // la variante (ii) ramp ci-dessous qui sépare genBase (1) du poison (0).
  assert.equal(new Uint32Array(dDeep.data.buffer)[5], rgbaToLE(FILL, 0), 'profonde : fold genBase(throb) = 0 — le résidu ≥4 FOND au repos du groupe (uniforme), JAMAIS plein');
  assert.equal(new Uint32Array(dNear.data.buffer)[5], rgbaToLE(FILL2, 1), 'sœur directe (acceptante) : fold skippé, la courbe au slot');
  // (ii) racine = RAMP (genBase 1 ≠ bake armé 0) : la refusée doit lire le genBASE via
  // refusedArmed (pk=null), PAS le bake empoisonné par la sœur acceptante (invisible)
  const plan2 = mk(GENP('ramp', [DURP(600)]));
  assert.equal(validateScenePlanShape(plan2, 1).ok, true);
  const sc2 = materializeDrawScene(compileDrawProgram(plan2), [Float64Array.from([10])], 1);
  const armed2 = packScene(sc2, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  assert.equal(new Uint32Array(armed2[0].data.buffer)[5], rgbaToLE(FILL, 1), 'racine ramp ARMÉE par la sœur : la profonde folde le genBASE (1, visible) — jamais le bake 0 empoisonné (r1) ni le skip-plein (r2)');
  // au repos (NU) : tout le monde au settle — uniforme (3 ramps=1 × throb=0 ⇒ 0 partout)
  const nu = packScene(scene, VIEW, HOSTS);
  assert.equal(new Uint32Array(nu[0].data.buffer)[5], rgbaToLE(FILL, 0), 'NU profonde : 1·1·1·genBase(throb 0) = 0');
  assert.equal(new Uint32Array(nu[1].data.buffer)[5], rgbaToLE(FILL2, 0), 'NU sœur : genBase(throb) = 0 — uniforme au repos');
});

test('T7F2-P12 (purge r2, byte-inertie) : feuille riche SANS conteneur time-gen — zéro ch0 hérité, ordre des slots PROPRES intact, fold statique inchangé', () => {
  const FILL = 0x11aa55ff;
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { opacity: C(0.5) } },
      mkNode({ at: COORD(BAR(0), MOD('+', F(0), MOD('*', C(20), GENP('ramp', [DURP(300)])))), r: MOD('+', C(4), MOD('*', C(2), GENP('ramp', [DURP(300)]))), rotate: GENP('ramp', [DURP(300)]), fill: COLOR(FILL) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const scene = materializeDrawScene(compileDrawProgram(plan), [Float64Array.from([10])], 1);
  const d = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.deepEqual(d.anim.slots.map((s) => s.sel & 15), [ANIM_CH.y, ANIM_CH.half, ANIM_CH.rot], 'sans conteneur animé : les 3 slots PROPRES dans l\'ordre d\'extraction (aucun re-ordre, aucun ch0)');
  assert.equal(d.anim.dropped, 0, 'rien de droppé (le cap n\'est pas atteint)');
  assert.equal(new Uint32Array(d.data.buffer)[5], rgbaToLE(FILL, 0.5), 'fold statique 0,5 INTACT (le chemin actuel, byte-identique)');
});

// ═══ T7F3 — #7 rotate/scale de CONTENEUR (affine-VS autour de P) : slots ch12/13, P, split du fold ═══
// L'extraction (scene-anim) hérite les progs ch12/13 aux feuilles ; ICI on pinne le PACK :
// le slot émis (sel canal 12/13, stag 0), le P per-draw (d.anim.parent — pivot `at` px du
// groupe OU centre-feuille xf'd), le SPLIT du fold groupFx (rot transporté ⇒ fold au bake
// [résidu statique/côté a] ; scale transporté ⇒ fold neutralisé 1 ; refusé ⇒ genBase ; NU ⇒
// genBase = photo du settle), le poison centre-feuille (P non-uniforme ⇒ drop-compté), et
// la borne seg (centre-feuille ⊗ self-spin refusé ; contour segMode 1 admis, SYNC au mesh).

const SCRC = (x, y) => COORD(C(x), C(y), 'screen');

test('T7F3-P1 : group{at, rotate: ramp} — slot ch12 (K=1, stag 0, settleZero) + parent = pivot px ; ARMÉ : fold au bake 0 (position INTACTE) ; NU : fold genBase 1 rad (photo du settle)', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: SCRC(100, 200), rotate: GENP('ramp', [DURP(400)]) } },
      mkNode({ at: SCRC(160, 200), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
    ],
  };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10])], 1);
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const dA = armed[0];
  assert.ok(dA.anim, 'DrawAnim attaché');
  assert.equal(dA.anim.slots.length, 1, 'UN slot ch12 hérité');
  assert.equal(dA.anim.slots[0].sel, packSel(ANIM_CH.containerRot, ANIM_KIND.fin, ANIM_EASE.linear), 'sel = canal 12 (containerRot), fin, linear');
  assert.equal(dA.anim.slots[0].k, 1, 'K = 1 (radians — l\'échelle rotate est 1, scaleOf neutre)');
  assert.equal(dA.anim.slots[0].settleZero, true, 'settleZero : le slot hérité ne settle-marque jamais (θ = K au fil = le settle)');
  assert.equal(dA.anim.stag, 0, 'stag 0 — PHASE UNIFORME (le groupe tourne ENSEMBLE)');
  assert.ok(dA.anim.parent instanceof Float32Array, 'parent émis (le P de l\'affine)');
  assert.deepEqual(Array.from(dA.anim.parent), [100, 200, 0, 0], 'P = le pivot `at` du groupe en px (flags/spare 0)');
  assert.deepEqual([dA.data[0], dA.data[1]], [160, 200], 'ANTI-DOUBLE-COMPTE : position packée INTACTE (le fold lit le bake ramp→0 ; θ vit au slot SEUL)');
  // NU (tests/pick/parité — pas d'animCtx) : la photographie du settle — genBase(ramp) = 1 rad
  const dN = nu[0];
  assert.ok(Math.abs(dN.data[0] - (100 + Math.cos(1) * 60)) < 1e-4, `NU : x tourné de 1 rad autour du pivot (${dN.data[0]})`);
  assert.ok(Math.abs(dN.data[1] - (200 + Math.sin(1) * 60)) < 1e-4, 'NU : y tourné pareil (le monde statique exact)');
  assert.equal(dN.anim.slots.length, 1, 'le slot est attaché au nu aussi (attachAnim lit prog.anim — l\'overlay armera)');
  assert.deepEqual(Array.from(dN.anim.parent), [100, 200, 0, 0], 'parent au nu aussi (P est pack-static)');
});

test('T7F3-P2 : le RÉSIDU additif du rot folde (sweep(0,2→0,9) : côté a au bake) — position tournée de 0,2 rad, slot K = 0,7', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: SCRC(100, 200), rotate: GENP('sweep', [{ p: 'pair', a: C(0.2), b: C(0.9) }, DURP(300)]) } },
      mkNode({ at: SCRC(160, 200), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
    ],
  };
  const { scene } = pack(plan, [Float64Array.from([10])], 1);
  const d = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.ok(Math.abs(d.anim.slots[0].k - 0.7) < 1e-12, 'K = b − a = 0,7 (le slot porte le DELTA)');
  assert.ok(Math.abs(d.data[0] - (100 + Math.cos(0.2) * 60)) < 1e-4, 'le côté a (0,2 rad) FOLDE au bake — peint = foldé + K·c, l\'invariant additif');
  assert.ok(Math.abs(d.data[1] - (200 + Math.sin(0.2) * 60)) < 1e-4);
  assert.deepEqual(Array.from(d.anim.parent), [100, 200, 0, 0]);
});

test('T7F3-P3 : group{scale: throb} — fold NEUTRALISÉ à 1 (r packé intact, le facteur vit au slot ch13) ; NU : genBase 0 (collapse — l\'ancien monde) ; parent = centre-feuille', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: GENP('throb') } },
      mkNode({ at: SCRC(300, 100), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
    ],
  };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10])], 1);
  const dA = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(dA.anim.slots.length, 1);
  assert.equal(dA.anim.slots[0].sel, packSel(ANIM_CH.containerScale, ANIM_KIND.throb, ANIM_EASE.linear), 'sel = canal 13 (containerScale), throb');
  assert.equal(dA.anim.slots[0].k, 1, 'K = 1 (facteur — scaleOf neutre sur `scale`)');
  assert.equal(dA.data[2], 4, 'ARMÉ : r packé INTACT (fold scale neutralisé 1 — un bake 0 collapserait ; s = Π K·c vit au kernel)');
  assert.deepEqual(Array.from(dA.anim.parent), [300, 100, 0, 0], 'parent = le CENTRE PROPRE de la feuille (pas d\'`at` au groupe) — l\'affine scale autour de lui');
  assert.equal(nu[0].data[2], 0, 'NU : fold genBase(throb) = 0 — le collapse statique de l\'ancien monde (photographie du settle)');
  assert.equal(nu[0].data[0], 300, 'NU : la position ne bouge pas (un scale no-pivot ne transforme pas les positions — chain sans entrée)');
});

test('T7F3-P4 : MIXTE accepte/refuse — la feuille STAGGÉE re-folde le genBase (ramp → 1 rad, position tournée) pendant que sa sœur transporte (intacte + slot)', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: SCRC(100, 200), rotate: GENP('ramp', [DURP(400)]) } },
      mkNode({ at: SCRC(160, 200), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { stagger: C(1) } },
      mkNode({ at: SCRC(160, 200), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 2 }),
    ],
  };
  const { scene } = pack(plan, [Float64Array.from([10])], 1);
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const [dX, dZ] = armed;
  assert.deepEqual([dX.data[0], dX.data[1]], [160, 200], 'X (accepte) : position INTACTE + slot ch12');
  assert.equal(dX.anim.slots.length, 1);
  assert.ok(Math.abs(dZ.data[0] - (100 + Math.cos(1) * 60)) < 1e-4, 'Z (stagger-refuse) : re-fold genBASE (1 rad — la photo du settle), JAMAIS le bake 0 du frère acceptant');
  assert.equal((dZ.anim?.slots ?? []).filter((s) => (s.sel & 15) === ANIM_CH.containerRot).length, 0, 'Z : aucun slot ch12');
  assert.equal(scene.prog.anim[3].dropped, 1, 'le refus est COMPTÉ à la feuille (extraction)');
});

test('T7F3-P5 : POISON centre-feuille — un draw multi-instances à ancres ≠ (perBar 2 barres) : P non-uniforme ⇒ ch12 drop-compté (slots 0, parent null) + classe du REFUSÉ (data conservé)', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: GENP('throb') } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
    ],
  };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10, 20])], 2);
  const d = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(d.count, 2, '2 instances (perBar)');
  // purge r1 F1 : la feuille droppée-à-l'attache re-packe NOT-CARRIED = le REFUSÉ exact —
  // zéro P baké ⇒ la raison du px forcé (P px périmé au pan) DISPARAÎT avec le slot : la
  // classe data survit, comme le contrôle sans conteneur (avant purge : px forcé + fold
  // bake/neutre orphelin — le bug masqué par throb, bake ≡ genBase ≡ 0).
  assert.equal(d.space, 'data', 'droppé ⇒ classe du REFUSÉ : data-space conservé (rien d\'orbitable — pan/zoom sans repack)');
  assert.equal(d.anim.slots.length, 0, 'AUCUN slot ch12 (le P per-draw ne peut porter 2 centres — jamais un P faux silencieux)');
  assert.equal(d.anim.dropped, 1, 'drop COMPTÉ à l\'attache');
  assert.equal(d.anim.parent, null, 'parent null (rien d\'armé)');
  assert.equal(nu[0].space, 'data', 'NU pareil (la classification est pack-static — armé ≡ nu)');
  // CONTRÔLE : la même feuille SANS conteneur animé reste data-space (byte-inertie de la classe)
  const { draws: free } = pack({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xff0000ff) })] }, [Float64Array.from([10, 20])], 2);
  assert.equal(free[0].space, 'data', 'sans conteneur animé : data-space INTACT');
});

test('T7F3-P6 : SEG — centre-feuille ⊗ line self-spin (segMode ≠ 1) REFUSÉ-compté ; le contour de path (segMode 1) TRANSPORTE avec le MÊME P que son fill mesh (SYNC)', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: GENP('throb') } },
      mkNode({ at: SCRC(200, 150), d: { p: 'path', cmds: [{ c: 'M', xs: [-10, -10] }, { c: 'L', xs: [10, -10] }, { c: 'L', xs: [0, 10] }, { c: 'Z', xs: [] }] }, fill: COLOR(0x11aa55ff) }, { t: 'path', parent: 0 }),
      mkNode({ at: { p: 'pair', a: SCRC(300, 100), b: SCRC(400, 100) }, color: COLOR(0xff8800ff) }, { t: 'line', parent: 0 }),
      mkNode({ at: SCRC(0, 260), color: COLOR(0x2266ffff) }, { t: 'line', parent: 0 }), // ligne de NIVEAU 1-point : ancre UNIFORME (1 xf) — SEULE la borne seg self-spin peut la refuser
    ],
  };
  const { scene } = pack(plan, [Float64Array.from([10])], 1);
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const mesh = armed.find((d) => d.k === 'mesh');
  const contour = armed.find((d) => d.k === 'seg' && d.segMode === 1);
  const segs = armed.filter((d) => d.k === 'seg' && d.segMode !== 1);
  assert.ok(mesh && contour && segs.length === 2, 'les 4 draws présents (mesh + contour + 2 lines)');
  assert.equal(mesh.anim.slots.length, 1, 'fill mesh : slot ch12');
  assert.equal(contour.anim.slots.length, 1, 'contour (segMode 1) : slot ch12 AUSSI');
  assert.deepEqual(Array.from(mesh.anim.parent), Array.from(contour.anim.parent), 'MÊME P (l\'ancre du path) — fill + contour tournent SYNC');
  assert.deepEqual(Array.from(mesh.anim.parent), [200, 150, 0, 0], 'P = l\'ancre xf\'d');
  const [pair, level] = segs;
  assert.deepEqual([pair.anim.slots.length, pair.anim.dropped], [0, 1], 'line 2-points (PAIR → 2 ancres xf ⇒ POISON) : refusée-COMPTÉE');
  // la ligne de NIVEAU : ancre UNIFORME (le poison ne la touche pas) — c'est LA BORNE seg
  // self-spin (segMode ≠ 1) qui refuse : son fold statique n'a JAMAIS eu d'ancre-rotate
  // (l'animé suit le statique) ; sans la borne elle recevrait le slot (le mutant la tue).
  assert.deepEqual([level.anim.slots.length, level.anim.dropped], [0, 1], 'ligne de niveau (ancre uniforme, segMode 0) : refusée par la BORNE self-spin, COMPTÉE');
  assert.equal(level.anim.parent, null, 'aucun parent armé sur la ligne de niveau');
});

test('T7F3-P7 : le P d\'un pivot NICHÉ mappe par la chaîne EXTÉRIEURE (P\' = Outer(P) — l\'affine s\'applique en DERNIER, commutation 2D)', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: SCRC(0, 100), rotate: C(Math.PI / 2) } },
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { at: SCRC(60, 100), rotate: GENP('throb') } },
      mkNode({ at: SCRC(90, 100), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 1 }),
    ],
  };
  const { scene } = pack(plan, [Float64Array.from([10])], 1);
  const d = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(d.anim.slots.length, 1, 'slot ch12 du groupe INTÉRIEUR (le proche)');
  // P = Outer(60,100) : autour de (0,100), rot π/2 ⇒ (0 + cos·60, 100 + sin·60) = (≈0, 160)
  assert.ok(Math.abs(d.anim.parent[0] - 0) < 1e-4, `P.x mappé ≈ 0 (${d.anim.parent[0]})`);
  assert.ok(Math.abs(d.anim.parent[1] - 160) < 1e-4, `P.y mappé = 160 (${d.anim.parent[1]})`);
  // la position packée suit la MÊME chaîne : (90,100) → outer π/2 → (≈0, 190)
  assert.ok(Math.abs(d.data[0] - 0) < 1e-4 && Math.abs(d.data[1] - 190) < 1e-4, 'position : chaîne outer appliquée (inner = identité au bake)');
});

test('T7F3-P8 : byte-INERTIE — rotate/scale conteneur STATIQUES : armé ≡ nu, AUCUN slot/parent, fold INCHANGÉ ; tex sous pivot animé transporte (KCH.tex)', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: SCRC(100, 200), rotate: C(0.5), scale: C(2) } },
      mkNode({ at: SCRC(160, 200), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
    ],
  };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10])], 1);
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  assert.deepEqual(armed, nu, 'statique : armé ≡ nu à l\'objet près (aucun prog nulle part — byte-inertie du volet)');
  assert.equal(nu[0].anim, undefined, 'aucun slot (const n\'est pas time-gen)');
  assert.equal(nu[0].data[2], 8, 'r × scale statique 2 = 8 (le fold actuel INTACT)');
  // tex : une image sous le pivot animé transporte (l'affine couvre le kernel tex)
  const planT = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: SCRC(100, 200), rotate: GENP('throb') } },
      mkNode({ at: SCRC(160, 200), content: { p: 'str', v: 'logo' } }, { t: 'image', parent: 0 }),
    ],
  };
  const { scene: scT } = pack(planT, [Float64Array.from([10])], 1);
  const dT = packScene(scT, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(dT.k, 'tex');
  assert.equal(dT.anim.slots.length, 1, 'tex : slot ch12 (12 ∈ KCH.tex — le glyphe/image orbite le pivot en bloc)');
  assert.deepEqual(Array.from(dT.anim.parent), [100, 200, 0, 0]);
});

// ── purge r1 (relecteur A) — le FOLD d'un slot ch12/13 CARRIED mais DROPPÉ-À-L'ATTACHE ──
// P5/P6 (throb : bake ≡ genBase ≡ 0) n'assertaient jamais la VALEUR du fold — le trou qui a
// masqué le finding 1 : accepté à l'extraction (fold bake/neutre, le slot est supposé porter
// l'anim) puis droppé à l'attache (poison/self-spin/P-résidu) ⇒ rendu bake/neutre ORPHELIN.
// Ces quatre tests pinnent : droppé-à-l'attache folde le genBASE — IDENTIQUE au refusé.

test('T7F3-P9 : purge F1 (rot) — poison sous group{rotate: sweep(0,2→1)} : slot droppé ET fold data = genBase côté-b (1 rad), JAMAIS le bake côté-a (0,2)', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: GENP('sweep', [{ p: 'pair', a: C(0.2), b: C(1) }, DURP(300)]) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
    ],
  };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10, 20])], 2);
  const d = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(d.anim.slots.length, 0, 'poison : slot ch12 droppé');
  assert.equal(d.anim.dropped, 1, 'drop compté à l\'attache');
  assert.ok(Math.abs(d.data[4] - 1) < 1e-6, `fold rot = genBASE côté-b (1 rad — la photo du settle), PAS le bake côté-a 0,2 orphelin (${d.data[4]})`);
  assert.ok(Math.abs(nu[0].data[4] - 1) < 1e-6, 'NU pareil — armé ≡ nu : le droppé re-packe le monde du REFUSÉ exact');
});

test('T7F3-P10 : purge F1 (scale — LE cas byte du relecteur A) — poison sous group{scale: sweep(0→2)} : rayon 8 (genBase ×2) et NON 4 (neutre orphelin) ; le REFUSÉ (frère staggé) folde 8 AUSSI — les deux chemins non-transportables CONVERGENT', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: GENP('sweep', [{ p: 'pair', a: C(0), b: C(2) }, DURP(300)]) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 0 }),
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { stagger: C(1) } },
      mkNode({ at: SCRC(300, 100), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 2 }),
    ],
  };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10, 20])], 2);
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const dP = armed.find((x) => x.op === 1), dR = armed.find((x) => x.op === 3);
  assert.equal(dP.anim.slots.length, 0, 'poison : slot ch13 droppé');
  assert.equal(dP.anim.dropped, 1, 'drop compté à l\'attache');
  assert.equal(dP.anim.parent, null, 'parent null (rien d\'armé)');
  assert.equal(dP.data[2], 8, 'POISON : rayon = 4 × genBase(sweep 0→2) = 8 — PAS 4 (le fold neutre-1 orphelin, TAILLE DIVISÉE PAR 2 : le bug byte-prouvé)');
  assert.equal(dR.data[2], 8, 'REFUSÉ (stagger, extraction) : rayon 8 aussi — non-régression du chemin refusé');
  assert.equal(scene.prog.anim[3].dropped, 1, 'le refus du frère est compté à l\'extraction');
  assert.equal(nu.find((x) => x.op === 1).data[2], 8, 'NU : 8 pareil (armé ≡ nu ≡ refusé — la photographie du settle)');
});

test('T7F3-P11 : purge F1 (seg self-spin) — ligne de NIVEAU (ancre UNIFORME, segMode 0) sous group{scale: sweep(0→2)} : la borne self-spin droppe ET la width folde le genBase (4), pas le neutre (2)', () => {
  const plan = {
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: GENP('sweep', [{ p: 'pair', a: C(0), b: C(2) }, DURP(300)]) } },
      mkNode({ at: SCRC(0, 260), color: COLOR(0x2266ffff), width: C(2) }, { t: 'line', parent: 0 }),
    ],
  };
  const { scene } = pack(plan, [Float64Array.from([10])], 1);
  const d = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(d.k, 'seg');
  assert.notEqual(d.segMode, 1, 'self-spin (pas un contour)');
  assert.deepEqual([d.anim.slots.length, d.anim.dropped], [0, 1], 'borne seg self-spin : droppé-compté (P uniforme mais un seg mode 0 n\'a pas d\'ancre-scale statique)');
  assert.equal(d.anim.parent, null, 'aucun parent armé');
  assert.equal(d.data[4], 4, 'width = 2 × genBASE 2 = 4 — PAS 2 (le neutre-1 orphelin) : le drop self-spin re-folde le refusé aussi');
});

test('T7F3-P12 : purge F2 — group{at, rotate: per-barre} > group{at, rotate: sweep} > feuille : le P mapperait au RÉSIDU statique de l\'ancêtre per-barre (orbite déplacée) ⇒ DROP-compté, fold genBase — JAMAIS un P faux rendu', () => {
  const plan = {
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: SCRC(100, 100), rotate: F(1) } },
      { t: 'group', parent: 0, key: null, when: null, count: null, props: { at: SCRC(60, 100), rotate: GENP('sweep', [{ p: 'pair', a: C(0.2), b: C(1) }, DURP(300)]) } },
      mkNode({ at: SCRC(90, 100), r: C(4), fill: COLOR(0xff0000ff) }, { parent: 1 }),
    ],
  };
  const { scene } = pack(plan, [Float64Array.from([10]), Float64Array.from([Math.PI / 2])], 1);
  const d = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  // AVANT purge : slot ch12 ÉMIS avec P = (60,100) mappé par le résidu STATIQUE 0 de l'outer,
  // pendant que la POSITION est mappée par sa valeur DYNAMIQUE π/2 (xfPoint per-instance) —
  // la feuille orbiterait un centre déplacé : un P FAUX silencieux (author-consigné, incohérent
  // avec le principe « drop-compté, JAMAIS un P faux »).
  assert.equal(d.anim.slots.length, 0, 'ch12 DROPPÉ (l\'ancêtre du chemin-P est per-barre-dynamique — pas de P fiable)');
  assert.equal(d.anim.dropped, 1, 'drop COMPTÉ à l\'attache');
  assert.equal(d.anim.parent, null, 'parent null — plus JAMAIS le P résidu-statique (60,100)');
  // le fold de l'inner re-tombe au genBASE (1 rad autour de (60,100)), puis l'outer mappe la
  // position à SA valeur per-barre π/2 autour de (100,100) — la position reste JUSTE, seule
  // l'anim intérieure ne joue pas (borne v1 DROP, cohérente poison/multi-pivot/stagger).
  const ix = 60 + Math.cos(1) * 30, iy = 100 + Math.sin(1) * 30;
  const ex = 100 - (iy - 100), ey = 100 + (ix - 100); // rotation π/2 exacte autour de (100,100)
  assert.ok(Math.abs(d.data[0] - ex) < 1e-4 && Math.abs(d.data[1] - ey) < 1e-4,
    `position = genBase inner PUIS per-barre outer — (${d.data[0].toFixed(3)}, ${d.data[1].toFixed(3)}) ≈ (${ex.toFixed(3)}, ${ey.toFixed(3)})`);
});

// ═══ §T7J2N — NAISSANCE bare-pair : bake côté a EN VOL (LE byte-flip du volet) + settle côté b ═══
// Une paire NUE `size: 6->24` (r 'pair' DIRECT, sans gen) sur canal scalaire-prop est extraite
// en sweep(a→b) implicite (genRef = LE PV pair). Le pack ARMÉ bake côté a (case 'pair' de
// scalarAt consulte pk.bake — la clé = l'identité objet du pair) ; le pack NU et la rangée
// SETTLÉE restent côté b (le settle historique) : byte-identique au repos post-settle.

test('SP-T7J2N-1 : bare-pair scalaire — ARMÉ bake côté a (byte-flip) + slot sweep a→b (ref = LE pair, smooth/fin/RAMP_MS) ; NU et SETTLÉ côté b (byte-id repos)', () => {
  const y = Float64Array.from([10, 20]);
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), size: { p: 'pair', a: C(6), b: C(24) }, fill: COLOR(0xffffffff) })] });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const sc = materializeDrawScene(compileDrawProgram(plan), [y], 2);
  // NU (tests/pick/parité — pas d'animCtx) : la photographie du SETTLE = côté b, le monde d'avant
  const nu = packScene(sc, VIEW, HOSTS);
  assert.deepEqual([nu[0].data[2], nu[0].data[12]], [24, 24], 'pack NU : halves = côté b (24) PER-INSTANCE — le repos historique INCHANGÉ');
  // ARMÉ (animCtx — le chemin overlay) : bake côté a = 6 (LE byte-flip de la naissance)
  const animCtx = { settled: new Map(), springFrom: new Map(), springLive: new Set() };
  const armed = packScene(sc, VIEW, HOSTS, undefined, undefined, undefined, undefined, animCtx);
  assert.deepEqual([armed[0].data[2], armed[0].data[12]], [6, 6], 'pack ARMÉ : halves = côté a (6) — l\'entrée part du départ, « peint = packé + K·c »');
  // le slot = un sweep authoré aux défauts (smooth, fin, RAMP_MS), K = b−a, ref = LE PV pair
  assert.equal(armed[0].anim.slots.length, 1, 'un slot half attaché');
  const sl = armed[0].anim.slots[0];
  assert.deepEqual(
    [sl.sel, sl.k, sl.unit, sl.ms, sl.fin, sl.settleZero, sl.pre, sl.seed, sl.pickArgs],
    [packSel(ANIM_CH.half, ANIM_KIND.fin, ANIM_EASE.smooth), 18, 0, RAMP_MS, true, false, null, null, null],
    'slot sweep implicite : sel(half/fin/smooth), K = 24−6 = 18, durée défaut RAMP_MS');
  const pairPV = sc.prog.nodes[0].props.size;
  assert.equal(pairPV.r, 'pair', 'la prop est bien LE pair du draw-list');
  assert.equal(sl.ref, pairPV, 'ref = LE PV pair (identité objet — le fil du settle per-rangée)');
  assert.equal(sc.prog.anim[0].progs[0].genRef, pairPV, 'genRef d\'extraction = le même objet (la clé du bake)');
  // SETTLÉ (rangée 0 marquée) : re-bake côté b + slot éteint — BYTE-IDENTIQUE au pack NU
  animCtx.settled.set(pairPV, new Map([[0, 42]]));
  const settled = packScene(sc, VIEW, HOSTS, undefined, undefined, undefined, undefined, animCtx);
  assert.deepEqual([settled[0].data[2], settled[0].data[12]], [24, 24], 'settlé : côté b — pick exact post-settle');
  assert.equal(settled[0].anim, undefined, 'plus AUCUN slot (le repos EST le bake)');
  assert.deepEqual(Array.from(settled[0].data), Array.from(nu[0].data), 'repos post-settle BYTE-IDENTIQUE au pack nu (la loi §2)');
});

test('SP-T7J2N-2 : settle PER-RANGÉE — repeat 2 rangées, rangée 0 settlée : elle re-bake côté b pendant que la rangée 1 VOLE côté a (bake.rows)', () => {
  const y = Float64Array.from([10]);
  const plan = mkPlan({
    feeds: 1,
    nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      mkNode({ at: COORD(BAR(0), F(0)), size: { p: 'pair', a: C(6), b: C(24) }, fill: COLOR(0xffffffff) }, { parent: 0 }),
    ],
  });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const sc = materializeDrawScene(compileDrawProgram(plan), [y], 1);
  const pairPV = sc.prog.nodes[1].props.size;
  const animCtx = { settled: new Map([[pairPV, new Map([[0, 42]])]]), springFrom: new Map(), springLive: new Set() };
  const draws = packScene(sc, VIEW, HOSTS, undefined, undefined, undefined, undefined, animCtx);
  const r0 = draws.find((d) => d.row === 0);
  const r1 = draws.find((d) => d.row === 1);
  assert.equal(r0.data[2], 24, 'rangée 0 SETTLÉE : côté b (le repos per-rangée)');
  assert.equal(r0.anim, undefined, 'rangée 0 : slot éteint');
  assert.equal(r1.data[2], 6, 'rangée 1 EN VOL : côté a (bake.rows — les cadettes volent encore)');
  assert.equal(r1.anim.slots.length, 1, 'rangée 1 : slot vivant');
});

test('SP-T7J2N-3 : opacity bare-pair — EN VOL couleurs foldées à 1 + alphaBase = a (animMeta.z) ; settle → opacité NATURELLE b (byte-id nu)', () => {
  const y = Float64Array.from([10]);
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0xffffffff), opacity: { p: 'pair', a: C(0.2), b: C(0.9) } })] });
  assert.equal(validateScenePlanShape(plan, 1).ok, true);
  const sc = materializeDrawScene(compileDrawProgram(plan), [y], 1);
  const nu = packScene(sc, VIEW, HOSTS);
  assert.equal(new Uint32Array(nu[0].data.buffer)[5], rgbaToLE(0xffffffff, 0.9), 'NU : opacité naturelle côté b (0,9) foldée aux couleurs — inchangé');
  const animCtx = { settled: new Map(), springFrom: new Map(), springLive: new Set() };
  const armed = packScene(sc, VIEW, HOSTS, undefined, undefined, undefined, undefined, animCtx);
  assert.equal(new Uint32Array(armed[0].data.buffer)[5], rgbaToLE(0xffffffff, 1), 'EN VOL : couleurs foldées à 1 (le canal MULTIPLICATIF porte la courbe)');
  assert.equal(armed[0].anim.slots[0].sel, packSel(ANIM_CH.alpha, ANIM_KIND.fin, ANIM_EASE.smooth), 'slot ch0 fin smooth');
  assert.equal(armed[0].anim.slots[0].k, 0.9 - 0.2, 'K = b−a');
  assert.equal(armed[0].anim.alphaBase, 0.2, 'alphaBase = côté a (animMeta.z — animA = clamp(0,2 + 0,7·c), à u=1 exactement 0,9)');
  const pairPV = sc.prog.nodes[0].props.opacity;
  animCtx.settled.set(pairPV, new Map([[0, 42]]));
  const settled = packScene(sc, VIEW, HOSTS, undefined, undefined, undefined, undefined, animCtx);
  assert.deepEqual(Array.from(settled[0].data), Array.from(nu[0].data), 'settlé : opacité naturelle 0,9 re-foldée — byte-identique au nu');
  assert.equal(settled[0].anim, undefined, 'slot éteint');
});

test('SP-T7J2N-4 : SCOPE au pack — segment `at: p0->p1` et peinture `fill: A->B` : ARMÉ ≡ NU byte-identique, AUCUN slot (la naissance ne les touche JAMAIS)', () => {
  const y = Float64Array.from([50]);
  // ① segment 2-points (le pin du design : un line p0->p1 ne sweep JAMAIS ses endpoints)
  const planSeg = mkPlan({
    feeds: 1,
    nodes: [mkNode({ at: { p: 'pair', a: COORD(C(0), C(100)), b: COORD(C(3), C(130)) }, color: COLOR(0x00ff00ff) }, { t: 'line' })],
  });
  assert.equal(validateScenePlanShape(planSeg, 1).ok, true);
  const scSeg = materializeDrawScene(compileDrawProgram(planSeg), [y], 1);
  const nuSeg = packScene(scSeg, VIEW, HOSTS);
  const armedSeg = packScene(scSeg, VIEW, HOSTS, undefined, undefined, undefined, undefined, { settled: new Map(), springFrom: new Map(), springLive: new Set() });
  assert.deepEqual(Array.from(armedSeg[0].data), Array.from(nuSeg[0].data), 'segment : ARMÉ ≡ NU (endpoints INTACTS — coin-à-coin, jamais animés)');
  assert.equal(armedSeg[0].anim, undefined, 'segment : AUCUN slot');
  assert.deepEqual(Array.from(nuSeg[0].data.slice(0, 4)), [40, 200, 70, 140], 'les endpoints projetés du monde d\'avant (le pin P3)');
  // ② peinture : fill A->B = le `->` de colorMix (paintAt settle côté b) — jamais un canal scalaire
  const planPaint = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: { p: 'pair', a: COLOR(0xff0000ff), b: COLOR(0x00ff00ff) } })] });
  assert.equal(validateScenePlanShape(planPaint, 1).ok, true);
  const scPaint = materializeDrawScene(compileDrawProgram(planPaint), [y], 1);
  const nuPaint = packScene(scPaint, VIEW, HOSTS);
  const armedPaint = packScene(scPaint, VIEW, HOSTS, undefined, undefined, undefined, undefined, { settled: new Map(), springFrom: new Map(), springLive: new Set() });
  assert.deepEqual(Array.from(armedPaint[0].data), Array.from(nuPaint[0].data), 'peinture : ARMÉ ≡ NU (couleur = côté b settle, JAMAIS un sweep)');
  assert.equal(armedPaint[0].anim, undefined, 'peinture : AUCUN slot');
  assert.equal(new Uint32Array(nuPaint[0].data.buffer)[5], rgbaToLE(0x00ff00ff, 1), 'la couleur = côté b (paintAt settle — inchangé)');
});

// ═══ T7.j.3 — anim-de-when : le nœud when-alpha-gaté PACKE (le kernel gate per-frame) ═══

test('SP-T7J3-1 : nœud when-gaté (forme-signe) — PACKÉ (plus jamais hidden au pack-time), slot ch0 aux bits sel 14/15, K = seuil', () => {
  const y = Float64Array.from([50]);
  const gen = (g, args = []) => ({ p: 'gen', g, args });
  // `throb() − 0` (⟺ throb > 0) : l'ANCIEN monde le CACHAIT (scalarAt = genBase 0 − 0 = 0 ⇒
  // continue) — LE témoin observable du skip pack-time. Gaté : packé + slot gate.
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }, { when: MOD('-', gen('throb'), C(0)) })] });
  assert.equal(validateScenePlanShape(plan, 1).ok, true, 'la forme-signe est un plan VALIDE (mod \'-\' — la frontière du drain)');
  const sc = materializeDrawScene(compileDrawProgram(plan), [y], 1);
  const draws = packScene(sc, VIEW, HOSTS);
  assert.equal(draws.length, 1, 'PACKÉ — le hide pack-time est skippé (la visibilité vit au kernel)');
  assert.equal(draws[0].count, 1);
  assert.ok(draws[0].anim, 'le draw porte son programme');
  assert.equal(draws[0].anim.slots.length, 1);
  assert.equal(draws[0].anim.slots[0].sel, packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear) + 16384 + 32768, 'sel = ch0·throb·linear + GATE(bit 14) + DIR \'>\'(bit 15) — le contrat de fil');
  assert.equal(draws[0].anim.slots[0].k, 0, 'K = LE SEUIL (0 — throb > 0)');
  assert.equal(draws[0].anim.alphaBase, null, 'jamais de base alpha (le gate ignore animMeta.z)');
  // la direction '<' : `0.3 − throb()` — bit 15 UNSET
  const plan2 = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }, { when: MOD('-', C(0.3), gen('throb')) })] });
  const d2 = packScene(materializeDrawScene(compileDrawProgram(plan2), [y], 1), VIEW, HOSTS);
  assert.equal(d2[0].anim.slots[0].sel, packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear) + 16384, 'dir \'<\' : bit 15 UNSET (bit 14 seul)');
  assert.equal(d2[0].anim.slots[0].k, 0.3);
  // per-barre : le when gaté ne filtre PLUS aucune barre (chaque instance packe, le gate est per-draw)
  const y3 = Float64Array.from([10, 20, 30]);
  const plan3 = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }, { when: MOD('-', gen('throb'), C(0.5)) })] });
  const d3 = packScene(materializeDrawScene(compileDrawProgram(plan3), [y3], 3), VIEW, HOSTS);
  assert.equal(d3[0].count, 3, 'per-barre gaté : TOUTES les barres packées (site per-bar skippé aussi)');
  // SOLO (contexte −1, nœud SANS feuille per-barre — coord écran) : même skip, même témoin
  // `throb() − 0` (l'ancien monde cachait la rangée : w = 0 − 0 = 0 ⇒ continue)
  const planS = mkPlan({ feeds: 0, nodes: [mkNode({ at: COORD(C(2), C(10), 'screen'), r: C(4), fill: COLOR(0x11aa55ff) }, { when: MOD('-', gen('throb'), C(0)) })] });
  const dS = packScene(materializeDrawScene(compileDrawProgram(planS), [], 1), VIEW, HOSTS);
  assert.equal(dS.length, 1, 'solo gaté : PACKÉ (le site −1 skippé — l\'ancien monde rendait 0 draw)');
  assert.equal(dS[0].anim.slots[0].sel, packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear) + 16384 + 32768);
});

test('SP-T7J3-2 : l\'opacité STATIQUE d\'un nœud gaté reste foldée aux couleurs — ARMÉ ≡ NU byte-identique (l\'armement du fold est SKIPPÉ pour un gate)', () => {
  const y = Float64Array.from([50]);
  const gen = (g, args = []) => ({ p: 'gen', g, args });
  const plan = mkPlan({ feeds: 1, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), opacity: C(0.8), fill: COLOR(0xffffffff) }, { when: MOD('-', gen('throb'), C(0.5)) })] });
  const sc = materializeDrawScene(compileDrawProgram(plan), [y], 1);
  const nu = packScene(sc, VIEW, HOSTS);
  assert.equal(new Uint32Array(nu[0].data.buffer)[5], rgbaToLE(0xffffffff, 0.8), 'NU : opacité 0,8 foldée aux couleurs (le gate multiplie 0/1 PAR-DESSUS — jamais un fold à 1)');
  const armed = packScene(sc, VIEW, HOSTS, undefined, undefined, undefined, undefined, { settled: new Map(), springFrom: new Map(), springLive: new Set() });
  assert.deepEqual(Array.from(armed[0].data), Array.from(nu[0].data), 'ARMÉ ≡ NU (le prog gate n\'arme NI bake NI fold alpha — un fold à 1 aurait peint 255 au repos)');
  assert.equal(armed[0].anim.slots[0].sel, packSel(ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear) + 16384 + 32768, 'le slot gate est LÀ dans les deux mondes');
});

test('SP-T7J3-3 : LE SPLIT au pack — data-when TOUJOURS hidden ; composé (data ⊗ gen) TOUJOURS pack-time (jamais gaté)', () => {
  const y = Float64Array.from([10, 20, 30]);
  const w = Float64Array.from([1, 0, 1]);
  const gen = (g, args = []) => ({ p: 'gen', g, args });
  // data-when : hide pack-time INCHANGÉ (barre 1 filtrée), AUCUN slot
  const planD = mkPlan({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }, { when: F(1) })] });
  const dD = packScene(materializeDrawScene(compileDrawProgram(planD), [y, w], 3), VIEW, HOSTS);
  assert.deepEqual([dD[0].count, dD[0].anim], [2, undefined], 'data-when : 2/3 barres (le 0 filtre), zéro programme — byte-identique');
  // COMPOSÉ `col − throb()` : drop-compté à l'extraction (pas de gate) ⇒ le pack-time actuel —
  // w = col − genBase(0) = col : la barre à 0 filtre EXACTEMENT comme avant. La part DONNÉES vit.
  const planC = mkPlan({ feeds: 2, nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }, { when: MOD('-', F(1), gen('throb')) })] });
  const dC = packScene(materializeDrawScene(compileDrawProgram(planC), [y, w], 3), VIEW, HOSTS);
  assert.deepEqual([dC[0].count, dC[0].anim], [2, undefined], 'composé : pack-time (barre w=0 filtrée), JAMAIS un slot gate — la régression du split serait ici');
});

// ═══ §T7J4G — glow Tier 2 (canal 14) au PACK : la base per-draw (d.glow → u.parent.w)
// + l'attache des slots ch14. La loi additive de half/rot : « peint = packé + K·c » —
// la BASE (valeur statique du prop, gen EN VOL baké à c = 0 via pk) voyage par le draw
// (d.glow), le DELTA par le slot. g ≤ 0 / absent ⇒ d.glow undefined (lane 0, byte-id). ═══

test('T7J4G-P1 : glow STATIQUE — d.glow = la valeur (aucun slot, aucun anim) ; absent/0/négatif → undefined (byte-identique)', () => {
  const { draws } = pack({
    feeds: 1,
    nodes: [
      mkNode({ at: SCRC(100, 100), r: C(4), fill: COLOR(0xff0000ff), glow: C(0.5) }),
      mkNode({ at: SCRC(200, 100), r: C(4), fill: COLOR(0x00ff00ff) }),
      mkNode({ at: SCRC(300, 100), r: C(4), fill: COLOR(0x0000ffff), glow: C(0) }),
      mkNode({ at: SCRC(400, 100), r: C(4), fill: COLOR(0xffffffff), glow: { p: 'neg', a: C(0.3) } }),
    ],
  }, [Float64Array.from([10])], 1);
  assert.equal(draws[0].glow, 0.5, 'glow: 0.5 → d.glow = 0.5 (la base per-draw — le renderer l\'écrit à u.parent.w)');
  assert.equal(draws[0].anim, undefined, 'statique : AUCUN programme (zéro slot, zéro rAF)');
  assert.equal(draws[1].glow, undefined, 'sans glow : undefined (la lane reste 0 — byte-identique)');
  assert.equal(draws[2].glow, undefined, 'glow: 0 : undefined (0 ≡ absent)');
  assert.equal(draws[3].glow, undefined, 'glow négatif : clampé — jamais un halo négatif');
});

test('T7J4G-P2 : glow ANIMÉ pur (throb) — ARMÉ : d.glow undefined (bake 0) + slot ch14 (sel/K/unit exacts) ; NU : genBase 0 (photo du repos)', () => {
  const plan = { feeds: 1, nodes: [mkNode({ at: SCRC(100, 100), r: C(4), fill: COLOR(0xff0000ff), glow: GENP('throb') })] };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10])], 1);
  const dA = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(dA.glow, undefined, 'ARMÉ : base 0 (throb bake à c = 0 — le halo vit au slot SEUL)');
  assert.equal(dA.anim.slots.length, 1, 'UN slot ch14');
  assert.equal(dA.anim.slots[0].sel, packSel(ANIM_CH.glow, ANIM_KIND.throb, ANIM_EASE.linear), 'sel = canal 14 (glow), throb, linear — le contrat de fil');
  assert.deepEqual([dA.anim.slots[0].k, dA.anim.slots[0].unit, dA.anim.slots[0].settleZero], [1, 0, false], 'K = 1 (scaleOf neutre sur glow), unit 0 (sans dimension), settle normal');
  assert.equal(nu[0].glow, undefined, 'NU : genBase(throb) = 0 — repos/replay/oracle sans halo');
  assert.equal(nu[0].anim.slots.length, 1, 'le slot est attaché au nu aussi (attachAnim lit prog.anim — l\'overlay armera)');
});

test('T7J4G-P3 : le RÉSIDU additif folde (P4 : 0,2 + 0,5·ramp) — ARMÉ : d.glow = 0,2 (ramp bake 0) + slot K = 0,5 ; NU : 0,7 (genBase ramp = 1, photo du settle)', () => {
  const plan = { feeds: 1, nodes: [mkNode({ at: SCRC(100, 100), r: C(4), fill: COLOR(0xff0000ff), glow: MOD('+', C(0.2), MOD('*', C(0.5), GENP('ramp', [DURP(400)]))) })] };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10])], 1);
  const dA = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.ok(Math.abs(dA.glow - 0.2) < 1e-12, 'ARMÉ : le résidu statique 0,2 FOLDE dans la base — peint = 0,2 + 0,5·c, l\'invariant additif');
  assert.ok(Math.abs(dA.anim.slots[0].k - 0.5) < 1e-12, 'le slot porte K = 0,5');
  assert.ok(Math.abs(nu[0].glow - 0.7) < 1e-12, 'NU : 0,2 + 0,5·genBase(ramp = 1) = 0,7 (la photographie du settle)');
});

test('T7J4G-P4 : sweep(0,2→0,8) — ARMÉ : base côté a (0,2) + slot K = 0,6 ; NU : côté b (0,8) — le settle-rebake réécrira la base (continuité exacte)', () => {
  const plan = { feeds: 1, nodes: [mkNode({ at: SCRC(100, 100), r: C(4), fill: COLOR(0xff0000ff), glow: GENP('sweep', [{ p: 'pair', a: C(0.2), b: C(0.8) }, DURP(300)]) })] };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10])], 1);
  const dA = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.ok(Math.abs(dA.glow - 0.2) < 1e-12, 'ARMÉ : côté a au vol (0,2 + 0,6·c — à c = 1 exactement 0,8)');
  assert.ok(Math.abs(dA.anim.slots[0].k - 0.6) < 1e-12, 'K = b − a');
  assert.ok(Math.abs(nu[0].glow - 0.8) < 1e-12, 'NU : côté b (genBase sweep — le repos)');
});

test('T7J4G-P5 : les 4 kernels — seg (line) et tex (text) portent d.glow + slot ch14 ; un path le porte sur SES DEUX draws (mesh fill + contour seg, même op même glow)', () => {
  const y = Float64Array.from([100, 130]);
  // line 2-points : draw seg
  const { scene: scL } = pack({ feeds: 1, nodes: [mkNode({ at: { p: 'pair', a: COORD(C(0), C(100)), b: COORD(C(3), C(130)) }, color: COLOR(0x00ff00ff), glow: MOD('+', C(0.3), GENP('throb')) }, { t: 'line' })] }, [y], 2);
  const dL = packScene(scL, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(dL.k, 'seg');
  assert.ok(Math.abs(dL.glow - 0.3) < 1e-12, 'seg : base 0,3 (throb bake 0)');
  assert.equal(dL.anim.slots[0].sel, packSel(ANIM_CH.glow, ANIM_KIND.throb, ANIM_EASE.linear), 'seg : slot ch14 attaché (KCH.seg ∋ 14)');
  // text : draw tex (glyphes SDF du HOSTS fake)
  const { scene: scT } = pack({ feeds: 1, nodes: [mkNode({ content: { p: 'str', v: 'ab' }, at: SCRC(100, 100), size: C(10), color: COLOR(0xffffffff), glow: GENP('throb') }, { t: 'text' })] }, [y], 2);
  const dT = packScene(scT, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX()).find((d) => d.k === 'tex');
  assert.ok(dT, 'draw tex émis');
  assert.equal(dT.anim.slots[0].sel, packSel(ANIM_CH.glow, ANIM_KIND.throb, ANIM_EASE.linear), 'tex : slot ch14 attaché (KCH.tex ∋ 14)');
  // path fermé : fill mesh + contour seg auto — les DEUX draws du MÊME op portent d.glow
  // (le halo extérieur du path vit sur le contour, le boost intérieur sur le mesh)
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 8] }, { c: 'L', xs: [-10, 8] }, { c: 'Z', xs: [] }];
  const { scene: scP } = pack({ feeds: 1, nodes: [mkNode({ d: { p: 'path', cmds }, at: SCRC(200, 150), fill: COLOR(0x11aa55ff) }, { t: 'path' })] }, [y], 2);
  // glow statique ajouté au même nœud (base seule — les deux draws la partagent)
  scP.prog.nodes[0].props.glow = { r: 'num', v: 0.4 };
  const dsP = packScene(scP, VIEW, HOSTS);
  const mesh = dsP.find((d) => d.k === 'mesh');
  const contour = dsP.find((d) => d.k === 'seg');
  assert.ok(mesh && contour, 'path : fill mesh + contour seg');
  assert.equal(mesh.glow, 0.4, 'mesh : d.glow (boost intérieur)');
  assert.equal(contour.glow, 0.4, 'contour seg : d.glow (le halo extérieur — même op, même glow)');
});

// ═══ T7J4T — text-size MIX au PACK : bake-max en vol, base aux (animMeta.w.x), P = ancre, settle-rebake natif ═══
// L'extraction (scene-anim T7J4T-*) route size-de-texte → ch13 normalisé (sizeBake = M) ;
// ICI on pinne le PACK : les glyphes CUISENT à M = max(a,b) en vol (minify — net les 2
// sens), le slot ch13 (sel | SEL_AUXBASE quand base ≠ 0, k = K/M), auxB = base unorm16
// lane FILL, parent = l'ANCRE du texte (jamais un centre-conteneur), la rangée settlée
// recuit NATIF (byte-id à un texte statique à la taille finale), et le POISON per-barre
// retombe au monde d'avant (retry NOT-CARRIED : côté a + drop-compté).

test('T7J4T-P1 : GROW sweep(12→24) — glyphes cuits à M = 24 EN VOL (bake-max ≠ côté a 12), slot ch13+bit13 (k = 0,5), auxB = 0,5 unorm16, parent = ANCRE ; NU : natif 24 (genBase)', () => {
  const plan = {
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: '42' }, at: SCRC(300, 80), size: GENP('sweep', [{ p: 'pair', a: C(12), b: C(24) }, DURP(300)]), color: COLOR(0x11aa55ff) }, { t: 'text' })],
  };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10])], 1);
  const dA = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(dA.k, 'tex');
  // EN VOL : cuits à M = 24 — le côté a (12 → w/2 = 3,6) serait l'ANCIEN monde figé ; la
  // MAGNIFICATION (bake 12 scalé ×2) flouterait — le MIX minifie (s ≤ 1) depuis 24.
  const g4 = HOSTS.glyph('4', 24);
  assert.equal(dA.data[2], Math.fround(g4.w / 2), 'glyphe 4 : half-w = (24·0,6)/2 = 7,2 (CUIT À M — bake-max)');
  assert.equal(dA.data[3], Math.fround(g4.h / 2), 'half-h = 12 (M/2)');
  assert.equal(dA.data[0], Math.fround(300 + g4.w / 2), 'pen à l\'ancre : x = 300 + w/2 (les avances à l\'échelle M)');
  assert.equal(dA.data[10], Math.fround(300 + g4.advance + g4.w / 2), 'glyphe 2 : le pen a avancé de advance(24) = 14,88 — le run ENTIER à M');
  // le SLOT : ch13 (containerScale) + SEL_AUXBASE (base 0,5 ≠ 0), fin/smooth, k = (b−a)/M
  assert.equal(dA.anim.slots.length, 1);
  const sl = dA.anim.slots[0];
  assert.equal(sl.sel, packSel(ANIM_CH.containerScale, ANIM_KIND.fin, ANIM_EASE.smooth) + SEL_AUXBASE, 'sel = ch13 fin smooth | bit 13 (la base aux du MIX)');
  assert.equal(sl.k, 0.5, 'K slot = (24−12)/24 (normalisé M — scaleOf(text, size) = 1, unité 0)');
  assert.deepEqual([sl.unit, sl.ms, sl.fin, sl.settleZero], [0, 300, true, false], 'fin NON-settleZero : le settle MARQUE → le rebake natif (≠ conteneur settleZero)');
  assert.equal(dA.anim.auxB, packAuxRef(0.5, 0), 'auxB = base a/M = 0,5 en unorm16 lane FILL (animMeta.w.x)');
  assert.equal(dA.anim.alphaBase, null, 'JAMAIS animMeta.z (la base alpha ch0 — aucune pollution)');
  assert.deepEqual(Array.from(dA.anim.parent), [300, 80, 0, 0], 'P = l\'ANCRE du texte en px (le pivot du scale-affine — jamais un centre-conteneur)');
  assert.equal(dA.anim.dropped, 0, 'DRAINÉ : zéro drop (l\'ancien monde comptait ch1 ici)');
  // NU (pas d'animCtx — photographie du settle) : glyphes au NATIF 24 (genBase côté b),
  // slot/parent attachés quand même (attachAnim lit prog.anim — l'overlay armerait)
  assert.equal(nu[0].data[2], Math.fround(g4.w / 2), 'NU : 24 natif (côté b — ici ≡ M, la provenance diffère)');
  assert.equal(nu[0].anim.slots.length, 1);
  assert.deepEqual(Array.from(nu[0].anim.parent), [300, 80, 0, 0]);
});

test('T7J4T-P2 : SHRINK sweep(24→12) — EN VOL cuits à M = 24 (base aux 1,0) ; rangée SETTLÉE : recuit NATIF 12 (genBase), ZÉRO slot/anim — BYTE-ID à un texte statique size 12', () => {
  const mkTextPlan = (sizePV) => ({
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: '42' }, at: SCRC(300, 80), size: sizePV, color: COLOR(0x11aa55ff) }, { t: 'text' })],
  });
  const { scene } = pack(mkTextPlan(GENP('sweep', [{ p: 'pair', a: C(24), b: C(12) }, DURP(300)])), [Float64Array.from([10])], 1);
  // EN VOL : M = max = 24 (le côté a EST la grande taille — minify pur en descendant)
  const dA = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  const g24 = HOSTS.glyph('4', 24);
  assert.equal(dA.data[2], Math.fround(g24.w / 2), 'vol : cuits à 24 (M)');
  assert.equal(dA.anim.slots[0].k, -0.5, 'K = (12−24)/24 — s : 1 → 0,5');
  assert.equal(dA.anim.auxB, packAuxRef(1, 0), 'base = a/M = 1,0 (65535 unorm16) — s(0) = 1 : le départ à la GRANDE taille');
  // SETTLÉE (rangée 0 marquée — le drain settle-rebake de l'overlay) : recuit NATIF 12
  const ctx = T7F2_CTX();
  ctx.settled.set(scene.prog.anim[0].progs[0].genRef, new Map([[0, 0]]));
  const dS = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, ctx)[0];
  const g12 = HOSTS.glyph('4', 12);
  assert.equal(dS.data[2], Math.fround(g12.w / 2), 'SETTLE-REBAKE : glyphes recuits à la taille finale NATIVE (12 — jamais « resté scalé » depuis 24)');
  assert.equal(dS.anim, undefined, 'plus AUCUN programme (slot skippé, dropped 0, parent absent — s = 1 implicite au kernel)');
  // BYTE-ID au texte STATIQUE size 12 (le contrat post-settle du MIX)
  const { draws: stat } = pack(mkTextPlan(C(12)), [Float64Array.from([10])], 1);
  assert.deepEqual(Array.from(dS.data), Array.from(stat[0].data), 'octets IDENTIQUES au statique (pick ≡ paint — le repos exact)');
  assert.equal(stat[0].anim, undefined);
});

test('T7J4T-P3 : chemin RUN (kerning natif) — le run ENTIER cuit à M (hosts.run(label, 24)), même slot/parent ; P = l\'ancre (le run scale EN BLOC autour d\'elle)', () => {
  const plan = {
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: 'Buy' }, at: SCRC(200, 150), size: GENP('sweep', [{ p: 'pair', a: C(12), b: C(24) }, DURP(300)]), color: COLOR(0x11aa55ff) }, { t: 'text' })],
  };
  const { scene } = pack(plan, [Float64Array.from([10])], 1, { hosts: RUN_HOSTS });
  const d = packScene(scene, VIEW, RUN_HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX())[0];
  assert.equal(d.count, 1, 'UN quad run (shaping natif)');
  assert.equal(d.data[2], Math.fround((3 * 24 * 0.6) / 2), 'la boîte du run est demandée à M = 24 (hosts.run(label, 24))');
  assert.equal(d.data[3], 12, 'half-h = M/2');
  assert.equal(d.anim.slots[0].sel, packSel(ANIM_CH.containerScale, ANIM_KIND.fin, ANIM_EASE.smooth) + SEL_AUXBASE);
  assert.deepEqual(Array.from(d.anim.parent), [200, 150, 0, 0], 'P = l\'ancre — positions ET tailles scalent ensemble (kerning INTACT par construction)');
});

test('T7J4T-P4 : POISON per-barre (ancres ≠) — retry NOT-CARRIED : bake CÔTÉ A (le monde d\'avant-volet figé), zéro slot/parent, drop-COMPTÉ à l\'attache ; jamais un P faux ni un M orphelin', () => {
  const plan = {
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: 'A' }, at: COORD(BAR(0), F(0)), size: GENP('sweep', [{ p: 'pair', a: C(12), b: C(24) }, DURP(300)]) }, { t: 'text' })],
  };
  const { scene } = pack(plan, [Float64Array.from([10, 20])], 2);
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  assert.equal(armed.length, 2, '2 draws (un par barre — 2 ancres DISTINCTES : P per-draw impossible)');
  const gA = HOSTS.glyph('A', 12);
  for (const d of armed) {
    assert.equal(d.data[2], Math.fround(gA.w / 2), 'retry : cuits au CÔTÉ A (12 — les glyphes NE restent PAS à M sans slot compensateur)');
    assert.equal(d.anim.slots.length, 0, 'aucun slot ch13 (P inutilisable)');
    assert.equal(d.anim.dropped, 1, 'drop COMPTÉ à l\'attache (jamais silencieux)');
    assert.equal(d.anim.parent, null, 'parent null (jamais un P faux)');
    assert.equal(d.anim.auxB, null, 'pas de base aux orpheline');
  }
});

test('T7J4T-P5 : byte-INERTIE — texte à size STATIQUE : armé ≡ nu (octets identiques, zéro slot/parent) ; un dot à size sweep garde le monde ch1 EXACT (K non-normalisé, pas d\'aux)', () => {
  const plan = {
    feeds: 1,
    nodes: [
      mkNode({ content: { p: 'str', v: '42' }, at: SCRC(120, 60), size: C(14), color: COLOR(0x11aa55ff) }, { t: 'text' }),
      mkNode({ at: SCRC(60, 200), size: GENP('sweep', [{ p: 'pair', a: C(6), b: C(24) }, DURP(300)]), fill: COLOR(0xff0000ff) }, { parent: -1 }),
    ],
  };
  const { scene, draws: nu } = pack(plan, [Float64Array.from([10])], 1);
  const armed = packScene(scene, VIEW, HOSTS, undefined, undefined, undefined, undefined, T7F2_CTX());
  const tA = armed.find((d) => d.k === 'tex');
  const tN = nu.find((d) => d.k === 'tex');
  assert.deepEqual(Array.from(tA.data), Array.from(tN.data), 'texte statique : octets armé ≡ nu (la route ne touche RIEN sans prog sizeBake)');
  assert.equal(tA.anim, undefined, 'zéro programme');
  const sA = armed.find((d) => d.k === 'shape');
  assert.equal(sA.anim.slots[0].sel, packSel(ANIM_CH.half, ANIM_KIND.fin, ANIM_EASE.smooth), 'dot : slot ch1 (half) INCHANGÉ — la route est TEXT-seule');
  assert.equal(sA.anim.slots[0].k, 18, 'K = b − a NON normalisé (le monde d\'avant, byte-stable)');
  assert.equal(sA.anim.auxB, null, 'jamais d\'aux sur le chemin ch1');
  assert.equal(sA.data[2], 6, 'bake côté a (le transport additif existant)');
});

// ── T7.k (registre #2) — clôture de la fenêtre f32 des COORDONNÉES (RULING owner 2026-07-24)
// Un px/data f64 FINI mais non-représentable f32 (|v| > ~3,4028e38) devenait ±Inf à l'écriture
// Float32 du stream (sommet clippé GPU — bénin mais Inf AU BUFFER). pxOrNull ferme la fenêtre
// aux DEUX chemins (coordData pur-data + componentPx px/anchor/screen) : instance OMISE (loi
// T6R.a), zéro Inf/NaN, la borne 1e38 PASSE (pas de sur-déclenchement). Le cas = FEEDS
// (runtime) — la frontière valide déjà la magnitude des CONST (T7.a, classe DG-guard4).

test('T7K-1 : coord pur-DATA (coordData) — y ≥ f32-max ⇒ instance OMISE, borne 1e38 passe, zéro Inf', () => {
  const ys = Float64Array.from([10, 1e39, 30, 1e38, -1e39]);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) })],
  }, [ys], 5);
  assert.equal(draws.length, 1);
  const d = draws[0];
  assert.equal(d.space, 'data', 'coord pur ⇒ stream data-space (fast-path coordData)');
  assert.equal(d.count, 3, 'barres 1 (+1e39) et 4 (−1e39) OMISES — 3 restent');
  assert.deepEqual([d.data[1], d.data[11], d.data[21]], [10, 30, Math.fround(1e38)], 'y survivants : 10, 30, et la BORNE 1e38 (f32-représentable) PASSE — stream déjà f32-arrondi');
  for (let k = 0; k < d.count * 10; k++) {
    assert.ok(Number.isFinite(Math.fround(d.data[k])), `slot ${k} f32-représentable (jamais un ±Inf au store)`);
  }
});

test('T7K-2 : chemin PX (componentPx) — x affine ≥ f32-max ET y ancre-data ≥ f32-max ⇒ omises ; la borne x 3,2e38 passe', () => {
  // coord IMPURE (ancre en y ⇒ coordPx) : x = bar·mult FEED affiné (sx 10 — la frontière
  // borne les CONST à 8,64e15, T7.a : l'énorme n'arrive que par la DONNÉE) → b2 = 3,2e38
  // PASSE, b3 = 4,8e38 OMISE (site data-x) ; y = ancre(base F(0)) − 8 px, base affinée
  // (sy −2) → b1 = 1e39 ⇒ py −2e39 OMISE (site data-y, à travers l'ancre). b0 = normal.
  const ys = Float64Array.from([100, 1e39, 100, 100]);
  const ms = Float64Array.from([1, 1, 1.6e37, 1.6e37]);
  const { draws } = pack({
    feeds: 2,
    nodes: [mkNode({ at: COORD(MOD('*', BAR(0), F(1)), { p: 'anchor', base: F(0), dxPx: -8 }), r: C(4), fill: COLOR(0x11aa55ff) })],
  }, [ys, ms], 4);
  assert.equal(draws.length, 1);
  const d = draws[0];
  assert.notEqual(d.space, 'data', 'ancre ⇒ chemin px');
  assert.equal(d.count, 2, 'b1 (y déborde) et b3 (x déborde) OMISES — b0 et b2 (borne) restent');
  assert.deepEqual([d.data[0], d.data[1]], [40, 192], 'b0 : x = 10·0+40 ; y = −2·100+400 − 8 (ancre appliquée)');
  assert.ok(Math.abs(d.data[10] - 3.2e38) / 3.2e38 < 1e-6, 'b2 : x = 3,2e38 — énorme mais f32-REPRÉSENTABLE ⇒ PASSE (pas de sur-déclenchement)');
  for (let k = 0; k < d.count * 10; k++) {
    assert.ok(Number.isFinite(Math.fround(d.data[k])), `slot ${k} f32-représentable`);
  }
  // le site data-Y SEUL (sans ancre au-dessus — l'ancre masquerait la mutation du site) :
  // x = champ screen (impur ⇒ coordPx), y = feed DATA direct → l'omission se décide AU site
  const ys2 = Float64Array.from([100, 1e39]);
  const p2 = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(SCR('cx'), F(0)), r: C(4), fill: COLOR(0x11aa55ff) })],
  }, [ys2], 2);
  const d2 = p2.draws[0];
  assert.equal(d2.count, 1, 'data-Y direct : b1 (1e39 ⇒ py −2e39) OMISE au site même');
  assert.equal(d2.data[1], 200, 'b0 : y = −2·100+400 (chemin px, affine data-y)');
});

test('T7K-3 : espace SCREEN — composante ≥ f32-max ⇒ omise (le site screen de componentPx)', () => {
  const ks = Float64Array.from([1, 3.5e32]);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(SCR('cx'), MOD('*', F(0), C(1e6)), 'screen'), r: C(4), fill: COLOR(0x11aa55ff) })],
  }, [ks], 2);
  assert.equal(draws.length, 1);
  const d = draws[0];
  assert.equal(d.count, 1, 'b1 (3,5e32 × 1e6 = 3,5e38 > f32-max) OMISE — b0 reste');
  assert.equal(d.data[1], 1e6, 'b0 : y screen = 1e6 (passe)');
});

test('T7K-4 : TAILLE directe ≥ f32-max → COLLAPSE 0 (la loi T7.c étendue au funnel sizeAt — count/ib intacts, zéro Inf)', () => {
  const rs = Float64Array.from([4, 1e39]);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ at: COORD(BAR(0), C(100)), r: F(0), fill: COLOR(0x11aa55ff) })],
  }, [rs], 2);
  assert.equal(draws.length, 1, 'pack TOTAL — jamais un throw');
  const d = draws[0];
  assert.equal(d.count, 2, 'les 2 instances restent (la taille COLLAPSE, ne gouverne jamais l’omission — ib aligné)');
  assert.equal(d.data[2], 4, 'b0 : hw normal (la garde ne sur-déclenche pas)');
  assert.equal(d.data[12], 0, 'b1 : 1e39 → f32z → hw 0 (collapse invisible — jamais ±Inf au stream)');
  for (let k = 0; k < d.count * 10; k++) {
    assert.ok(Number.isFinite(Math.fround(d.data[k])), `slot ${k} f32-représentable`);
  }
  // le funnel sizeAt vit AUSSI hors pushShape : la TAILLE TEXTE part chez hosts.glyph
  // (boîtes de quads dans le writer texte propre) — la garde résolveur est LOAD-BEARING ici
  const ts = Float64Array.from([1e39, 12]);
  const pt = pack({
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: '42' }, at: COORD(C(0), C(100)), size: F(0), color: COLOR(0x11aa55ff) }, { t: 'text' })],
  }, [ts], 2);
  // couleur à MOTIF FINI (idiome F3fx — les slots couleur sont des u32 bit-pokés : un blanc
  // 0xFFFFFFFF est un motif-NaN LÉGITIME [bit-copy T7.e], le sweep doit choisir sa couleur)
  for (const dt of pt.draws) {
    for (let k = 0; k < dt.data.length; k++) {
      assert.ok(Number.isFinite(Math.fround(dt.data[k])), `texte slot ${k} f32-représentable (size 1e39 collapsée AU RÉSOLVEUR)`);
    }
  }
});

// ── T7.k r1 (purge A/B) — les PRODUITS re-ouvraient la fenêtre : deux opérandes f32-sûrs
// débordent ENSEMBLE. Gates déplacés au COMPOSE/WRITE : pushShape collapse (tailles),
// xfBase → null (positions, omission), plafond du loop sparkline (DoS légal-énorme). ──

test('T7K-5 : PRODUIT taille×échelle (1e20 × 1e20) → collapse 0 au write (pushShape + seg), la borne passe', () => {
  const rs = Float64Array.from([4, 1e20]);
  const sc = Float64Array.from([2, 1e20]);
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(1) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: F(0), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [rs, sc], 2);
  const d = draws[0];
  assert.equal(d.count, 2, 'count intact (collapse ≠ skip)');
  assert.equal(d.data[2], 8, 'b0 : r 4 × scale 2 = 8 (les produits sains passent)');
  assert.equal(d.data[12], 0, 'b1 : 1e20 × 1e20 = 1e40 → collapse 0 AU WRITE (chaque opérande f32-sûr SEUL)');
  for (let k = 0; k < d.count * 10; k++) assert.ok(Number.isFinite(Math.fround(d.data[k])), `slot ${k} f32-représentable`);
  // le même produit au SEG (width×échelle — writer distinct)
  const ws = Float64Array.from([1e20]);
  const sc2 = Float64Array.from([1e20]);
  const p2 = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(1) } },
      mkNode({ at: COORD(BAR(0), C(100)), width: F(0), stroke: COLOR(0xffffffff) }, { parent: 0, t: 'line' }),
    ],
  }, [ws, sc2], 1);
  const dseg = p2.draws.find((x) => x.k === 'seg');
  assert.ok(dseg, 'draw seg servi');
  assert.equal(dseg.data[4], 0, 'width 1e20 × scale 1e20 → collapse 0 (slot width du seg)');
});

test('T7K-6 : POSITION transformée (pivot + delta×scale déborde) → instance OMISE (xfBase null — jamais un téléport ni un ±Inf)', () => {
  // delta px ≈ −1e19 (f32-légal, passe les gates coord) × scale feed 1e20 = −1e39 ⇒ xf null.
  // b1 sain (delta minuscule × même scale énorme ré-ancré ? non — scale per-barre) : scale
  // feed per-barre [1e20, 2] ⇒ b0 omise, b1 gardée (produit sain).
  const ys = Float64Array.from([5e18, 100]);
  const sc = Float64Array.from([1e20, 2]);
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: COORD(C(0), C(0)), scale: F(1) } },
      mkNode({ at: COORD(BAR(0), F(0)), r: C(4), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [ys, sc], 2);
  const d = draws[0];
  assert.equal(d.count, 1, 'b0 (delta×scale = 1e39) OMISE au funnel xf — b1 reste');
  for (let k = 0; k < d.count * 10; k++) assert.ok(Number.isFinite(Math.fround(d.data[k])), `slot ${k} f32-représentable`);
});

test('T7K-7 : sparkline largeur LÉGALE-énorme (1e6 px) → loop d’émission PLAFONNÉ (MAX_SPARK_PX), fini et terminé', () => {
  const vals = Float64Array.from({ length: 64 }, (_, i) => 100 + Math.sin(i));
  const ws = new Float64Array(64).fill(1e7);
  const { draws } = pack({
    feeds: 2,
    nodes: [mkNode({ content: F(0), at: COORD(SCR('cx'), SCR('cy'), 'screen'), w: F(1), h: C(20), stroke: COLOR(0xffffffff) }, { t: 'sparkline' })],
  }, [vals, ws], 64);
  const d = draws.find((x) => x.k === 'seg');
  assert.ok(d, 'vignette servie (pack TOTAL, loop terminé)');
  // borne SERRÉE : plafonné, ~64 bars → quelques centaines d'émissions ; SANS plafond, le
  // régime k=0 seul en émettrait ~w/64 (≈156k à w=1e7) — la marge est ×40 des deux côtés
  assert.ok(d.count > 0 && d.count < 4096, `émissions bornées par le plafond (count=${d.count})`);
});

// ── T7.k r2 (purge finale) — la classe « VERTEX/GRANDEUR COMPOSÉ » : opérandes tous gatés,
// la COMPOSITION (somme/produit une op plus loin) débordait encore en 4 écritures. Gates AU
// STORE : contour path (segment sauté, loi des trous), taille-texte (collapse), rotate-image
// (collapse), positions sparkline (point sauté, connecteur ré-ancré). Repros = rev7k probe4-6.

test('T7K-8 : CONTOUR path — vertex composé c±pt·échelle (opérandes f32-sûrs) ⇒ segments SAUTÉS, zéro Inf (fill mesh intact)', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(0) } },
      mkNode({ d: { p: 'path', cmds }, at: COORD(BAR(0), C(100)), fill: COLOR(0x11aa55ff), stroke: COLOR(0x2266bbff), width: C(2) }, { parent: 0, t: 'path' }),
    ],
  }, [Float64Array.from([1e38])], 1);
  for (const d of draws) {
    // sweep DÉFENSIF de tout tableau typé du draw (data seg [couleur slot 5/9 exclue],
    // verts/insts du mesh…) — la classe prouvée = ±Inf en POSITION, jamais un slot couleur
    for (const [fname, arr] of Object.entries(d)) {
      if (!ArrayBuffer.isView(arr) || arr instanceof Uint32Array) continue;
      for (let j = 0; j < arr.length; j++) {
        if (fname === 'data' && d.k === 'seg' && j % 9 === 5) continue;
        assert.ok(Number.isFinite(Math.fround(arr[j])), `${d.k}.${fname} slot ${j} f32-représentable (vertex composé gaté au store)`);
      }
    }
  }
});

test('T7K-9 : produits/somme composés restants — taille TEXTE (collapse) et rotate IMAGE (collapse), zéro Inf', () => {
  // texte : size feed 1e30 × scale conteneur feed 1e30 = 1e60 → collapse (boîtes 0).
  // SPY-host (r3) : le VRAI contrat du gate résolveur = la frontière HÔTE — hosts.glyph ne
  // reçoit JAMAIS une taille non-f32 (un 1e60 brut = raster-DoS chez l'hôte réel)
  const sizesSeen = [];
  const spyHosts = { ...HOSTS, glyph(cluster, sizePx) { sizesSeen.push(sizePx); return HOSTS.glyph(cluster, sizePx); } };
  const pt = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(0) } },
      mkNode({ content: { p: 'str', v: 'A' }, at: COORD(C(2), C(100)), size: F(1), color: COLOR(0x11aa55ff) }, { parent: 0, t: 'text' }),
    ],
  }, [new Float64Array(1).fill(1e30), new Float64Array(1).fill(1e30)], 1, { hosts: spyHosts });
  assert.ok(sizesSeen.length > 0, 'le spy a vu des shapes');
  for (const s of sizesSeen) assert.ok(Number.isFinite(Math.fround(s)), `hosts.glyph a reçu ${s} — la frontière hôte exige une taille f32-finie (anti raster-DoS)`);
  for (const d of pt.draws) {
    for (let j = 0; j < d.data.length; j++) {
      if (j % 10 === 9) continue; // slot couleur bit-poké
      assert.ok(Number.isFinite(Math.fround(d.data[j])), `texte slot ${j} f32-représentable (produit 1e60 collapsé)`);
    }
  }
  // image : DEUX rotations mi-portée (2e38 chacune — chaque opérande passe SA garde f32z)
  // ⇒ la SOMME 4e38 déborde f32 → collapsée au writer propre (hors pushShape)
  const pi = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: F(1) } },
      mkNode({ content: { p: 'str', v: 'logo' }, at: COORD(C(2), C(100)), rotate: F(0) }, { parent: 0, t: 'image' }),
    ],
  }, [new Float64Array(1).fill(2e38), new Float64Array(1).fill(2e38)], 1);
  const di = pi.draws.find((x) => x.k === 'tex');
  assert.ok(di, 'image servie');
  assert.equal(di.data[4], 0, 'rotate : 2e38 + 2e38 = 4e38 ≥ f32-max → collapse 0 (orientation de base)');
});

test('T7K-10 : POSITIONS sparkline — sommes xAt/yAt débordées ⇒ points sautés (connecteur ré-ancré), zéro Inf', () => {
  const series = Float64Array.from({ length: 64 }, (_, i) => Math.sin(i * 0.3) * 100 + 200);
  const S = new Float64Array(64).fill(1e30);
  const { draws } = pack({
    feeds: 2,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { at: COORD(C(0), C(0)), scale: F(1) } },
      mkNode({ content: F(0), at: COORD(C(3e7), C(3e7), 'data'), w: C(3e8), h: C(3e8), stroke: COLOR(0x11aa55ff) }, { parent: 0, t: 'sparkline' }),
    ],
  }, [series, S], 64);
  const d = draws.find((x) => x.k === 'seg');
  if (d) { // (selon les grandeurs, la vignette peut être entièrement sautée — TOTAL toujours)
    for (let j = 0; j < d.data.length; j++) {
      if (j % 9 === 5) continue; // couleur
      assert.ok(Number.isFinite(Math.fround(d.data[j])), `spark slot ${j} f32-représentable`);
    }
  }
});

// ── T7.k r3 — les 2 derniers composés : accumulation penX des glyphes (avance ∝ taille,
// LÉGAL par feed) et rotation de path (scalarAt hors funnel + somme — classe FORGE, la
// frontière borne les const ; pin runtime-total DG-guard4). + sw de contour double-gaté. ──

test('T7K-11 : TEXTE — penX accumule (taille 3e38 LÉGALE × 4 glyphes) ⇒ glyphes débordés SAUTÉS (troncature au bord), zéro Inf', () => {
  const ts = new Float64Array(1).fill(3e38);
  const { draws } = pack({
    feeds: 1,
    nodes: [mkNode({ content: { p: 'str', v: 'ABCD' }, at: COORD(C(0), C(100)), size: F(0), color: COLOR(0x11aa55ff) }, { t: 'text' })],
  }, [ts], 1);
  let quads = 0;
  for (const d of draws) {
    if (d.k !== 'tex') continue;
    quads += d.count;
    for (let j = 0; j < d.data.length; j++) {
      if (j % 10 === 9) continue; // couleur bit-pokée
      assert.ok(Number.isFinite(Math.fround(d.data[j])), `glyphe slot ${j} f32-représentable (penX composé gaté au write)`);
    }
  }
  assert.ok(quads >= 1 && quads < 4, `troncature au bord : 1-2 glyphes servis sur 4 (quads=${quads})`);
});

test('T7K-13 : SCALE-DOWN — f32z(a)·b ≠ f32z(a·b) : le gate RÉSOLVEUR est load-bearing pour les tailles RÉDUITES (r4-B)', () => {
  // r 1e39 (déborde f32) × scale 1e-30 : résolveur-gaté = f32z(1e39)·1e-30 = 0 (collapse
  // propagé — le débordement du PROP est définitif) ; sans lui = f32z(1e9) = 1e9 FINI
  // (un dot géant VISIBLE né d'une valeur hors-monde). Le write-gate ne voit que le produit.
  const rs = Float64Array.from([1e39]);
  const { draws } = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: C(1e-30) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: F(0), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [rs], 1);
  assert.equal(draws[0].data[2], 0, 'hw = 0 : le prop débordé collapse AVANT l\'échelle (jamais un 1e9 fantôme)');
});

test('T7K-12 : PATH rotate FORGÉ (lastBar/1e-300 — la frontière refuse, pin runtime-total DG-guard4) ⇒ slot rot du mesh COLLAPSE 0', () => {
  const cmds = [{ c: 'M', xs: [0, -10] }, { c: 'L', xs: [10, 10] }, { c: 'L', xs: [-10, 10] }, { c: 'Z', xs: [] }];
  const { draws } = pack({
    feeds: 0,
    nodes: [mkNode({ d: { p: 'path', cmds }, at: COORD(C(1), C(100)), fill: COLOR(0x11aa55ff), rotate: MOD('/', { p: 'lastBar' }, C(1e-300)) }, { t: 'path' })],
  }, [], 2, { forge: true });
  const m = draws.find((x) => x.k === 'mesh');
  assert.ok(m, 'mesh servi (runtime TOTAL sous forge)');
  assert.equal(m.insts[2], 0, 'slot rot [2] : 6,3e301 → f32z → 0 (orientation de base, jamais ±Inf)');
  for (let j = 0; j < m.insts.length; j++) {
    if (j % 5 === 3) continue; // tint patché (couleur)
    assert.ok(Number.isFinite(Math.fround(m.insts[j])), `mesh inst slot ${j} f32-représentable`);
  }
});

test('T7K-14 : les résolveurs CONTENEUR restent load-bearing (r5-A) — scale-down et rot-préservation distinguent (f32z(a)·b ≠ f32z(a·b) ; f32z(θ+HUGE) ≠ θ+f32z(HUGE))', () => {
  // groupScale : conteneur 1e39 (feed) × r 1e-30 → hw=0 gaté (brut : 1e9 VISIBLE)
  const pA = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(0) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: C(1e-30), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [Float64Array.from([1e39])], 1);
  assert.equal(pA.draws[0].data[2], 0, 'groupScale : le résolveur collapse AVANT le produit (jamais un 1e9 fantôme)');
  // scaleI (per-barre) : [1e39, 2] → b0 hw=0, b1 hw=2e-30 (le résolveur per-ancre vit)
  const pB = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: F(0) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: C(1e-30), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [Float64Array.from([1e39, 2])], 2);
  assert.equal(pB.draws[0].data[2], 0, 'scaleI b0 : collapse au résolveur');
  assert.ok(Math.abs(pB.draws[0].data[12] - 2e-30) < 1e-36, 'scaleI b1 : 2×1e-30 (le per-ancre sain vit)');
  // groupRot : θ propre 0.5 + conteneur 1e39 → rot = 0.5 gaté (brut : f32z(0.5+1e39) = 0 — θ PERDU)
  const pC = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: F(0) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: C(4), rotate: C(0.5), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [Float64Array.from([1e39])], 1);
  assert.ok(Math.abs(pC.draws[0].data[4] - 0.5) < 1e-9, 'groupRot : le résolveur collapse le conteneur SEUL — θ propre PRÉSERVÉ');
  // rotI (per-barre) : [1e39, 0.25] → b0 rot=0.5 (conteneur collapsé), b1 rot=0.75
  const pD = pack({
    feeds: 1,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: F(0) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: C(4), rotate: C(0.5), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [Float64Array.from([1e39, 0.25])], 2);
  assert.ok(Math.abs(pD.draws[0].data[4] - 0.5) < 1e-9, 'rotI b0 : conteneur débordé collapsé, θ préservé');
  assert.ok(Math.abs(pD.draws[0].data[14] - 0.75) < 1e-9, 'rotI b1 : 0.5+0.25 (le per-ancre sain vit)');
  // les résolveurs STATIQUES (const-hoistés — la frontière refuse ces const : FORGE, pin
  // runtime-total DG-guard4) : mêmes distingueurs scale-down / rot-préservée
  const pE = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: C(1e39) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: C(1e-30), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [], 1, { forge: true });
  assert.equal(pE.draws[0].data[2], 0, 'groupScale STATIQUE (forge) : collapse au résolveur — jamais un 1e9 fantôme');
  const pF = pack({
    feeds: 0,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { rotate: C(1e39) } },
      mkNode({ at: COORD(BAR(0), C(100)), r: C(4), rotate: C(0.5), fill: COLOR(0x11aa55ff) }, { parent: 0 }),
    ],
  }, [], 1, { forge: true });
  assert.ok(Math.abs(pF.draws[0].data[4] - 0.5) < 1e-9, 'groupRot STATIQUE (forge) : conteneur collapsé SEUL — θ propre préservé');
});
