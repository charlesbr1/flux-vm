// src/chart-3d/webgpu/pipeline-descriptors.test.mjs — D3-c (the pipelineKeyOf structural cache-key) + D3-i (the
// pre-existing pack.pipelineKey format, a regression golden). Proves the compiler's cache key is collision-free +
// canonical + sorted, and that it stays DECOUPLED from the representation-space pack.pipelineKey (DESIGN-b2 §5).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { PIPELINE_DESCRIPTORS, pipelineKeyOf, KERNELS, SCENE_SHAPE_INST_FLOATS, SCENE_SEG_INST_FLOATS, SCENE_MESH_INST_FLOATS } = await import('./pipeline-descriptors.ts');
const { CANDLE_PIPELINE_KEY } = await import('../../chart-render/candle-representation.ts');
const { PACK_KINDS } = await import('../../chart-render/representation.ts');

const byKey = (k) => { const d = PIPELINE_DESCRIPTORS.find((x) => x.key === k); assert.ok(d, `descriptor ${k} exists`); return d; };

test('D3-c: pipelineKeyOf is collision-free over the 52 pipelines (the apichart CM ambiguity, killed structurally)', () => {
  // union pin (dp5-catalog × scene flank × T6R.c EphA merge): 28 base + the 14 DP-5 rows + the 6 P3-T3/P5/T5V scene
  // rows + the 2 T6R.c c2.b EphA rows (horloge per-instance des éphémères batchés). NB the pre-merge dp5 pin (40)
  // was STALE — the D14 polarHeat/polarHeatFlat rows had landed in the array without moving it.
  assert.equal(PIPELINE_DESCRIPTORS.length, 52, 'exactly 52 descriptors (20 + the 3 flip flat variants + the 2 A2a-2 shadow rows + the T4 pfGlyph row + the 2 item-C arc rows + the DP-5 dotsSized/dots3d rows + the P5 heat/heatFlat/image/imageFlat + the D14 polarHeat/polarHeatFlat + the P9 surface + the P8 radialPartition/-Flat/wedge + the D13 star/starFlat rows + the 4 P3-T3 scene rows + the P5 panequad row + the T5V sceneTexExt row + the 2 T6R.c EphA rows + the §6.4 quadAA row + the TEXT-UNIFY text row)');
  const keys = PIPELINE_DESCRIPTORS.map(pipelineKeyOf);
  assert.equal(new Set(keys).size, 52, 'every pipeline gets a DISTINCT structural key — no two descriptors collide');
});

test('D3-c: the canonical key format — kernel + sorted axis:value, golden per example', () => {
  // the RELIEF axis (§8) is encoded for the four relief kernels (candle/column/box/lineExpand); the non-relief
  // kernels (line/dots/tri/tube) omit it, so their keys are UNCHANGED (no drift for the pre-flip pipelines).
  assert.equal(pipelineKeyOf(byKey('candle')), 'candle|blend:opaque|cull:none|relief:1|test:less|write:1');
  assert.equal(pipelineKeyOf(byKey('candleFlat')), 'candle|blend:opaque|cull:none|relief:0|test:less|write:1');
  assert.equal(pipelineKeyOf(byKey('candleFading')), 'candle|blend:premult|cull:none|relief:1|test:less|write:0');
  assert.equal(pipelineKeyOf(byKey('footprint')), 'triList|blend:premult|cull:none|test:less|write:0');
  assert.equal(pipelineKeyOf(byKey('triList')), 'triList|blend:premult|cull:none|test:less-equal|write:0');
  assert.equal(pipelineKeyOf(byKey('columnExtrude')), 'column|blend:premult|cull:back|face:cw|relief:1|test:less-equal|write:0');
  assert.equal(pipelineKeyOf(byKey('tubeBack')), 'tube|blend:premult|cull:front|face:cw|test:less|write:0');
  assert.equal(pipelineKeyOf(byKey('post')), 'post|blend:opaque|ms:one');
  assert.equal(pipelineKeyOf(byKey('doomfire')), 'doomfire|blend:premult|ms:surface');
});

test('A2a-2: the SHADOW axis — encoded iff present, RUNTIME pin: no descriptor combines shadow with flat1x', () => {
  // the two shadow rows: shadowMax + shadow:1 + relief:1, sorted-canonical keys
  assert.equal(pipelineKeyOf(byKey('candleShadow')), 'candle|blend:shadowMax|cull:none|relief:1|shadow:1|test:less-equal|write:0');
  assert.equal(pipelineKeyOf(byKey('columnShadow')), 'column|blend:shadowMax|cull:none|relief:1|shadow:1|test:less-equal|write:0');
  for (const d of PIPELINE_DESCRIPTORS) {
    if (d.key === 'candleShadow' || d.key === 'columnShadow') {
      assert.equal(d.shadow, 1, `${d.key} carries shadow:1`);
      // ★ the EXECUTED runtime pin (DESIGN-a2a §2.5/§4.1 — api-check is tsc-only and hosts no runtime asserts):
      // shadows are RELIEF-only msaa:4 — a flat1x twin of a shadow row must be unauthorable in practice.
      assert.ok(!d.flat1x, `${d.key}: a shadow row NEVER carries flat1x (flat frames draw no shadows)`);
      assert.equal(d.relief, 1, `${d.key} is relief:1`);
    } else {
      assert.equal(d.cat === 'geom' ? d.shadow : undefined, undefined, `${d.key} carries NO shadow axis — its cache key is unchanged`);
    }
  }
});

test('D3-c (flip): the RELIEF axis distinguishes the flat/relief variants of one kernel+state (else they collide to one key)', () => {
  // candle vs candleFlat: IDENTICAL blend/depth/cull/write — ONLY relief differs. Without the axis they would share a
  // key and the compiler cache would build one where two are needed. WITH it, they are distinct + sorted-canonical.
  assert.notEqual(pipelineKeyOf(byKey('candle')), pipelineKeyOf(byKey('candleFlat')), 'candle (relief:1) ≠ candleFlat (relief:0)');
  assert.notEqual(pipelineKeyOf(byKey('candleFading')), pipelineKeyOf(byKey('candleFadingFlat')), 'candleFading ≠ candleFadingFlat');
  assert.notEqual(pipelineKeyOf(byKey('lineExpand')), pipelineKeyOf(byKey('lineExpandFlat')), 'lineExpand ≠ lineExpandFlat');
  // column/box: the relief axis co-varies with cull (already distinct) — the relief token is present + correct.
  assert.match(pipelineKeyOf(byKey('column')), /\|relief:0\|/);
  assert.match(pipelineKeyOf(byKey('columnExtrude')), /\|relief:1\|/);
  assert.match(pipelineKeyOf(byKey('box')), /\|relief:0\|/);
  assert.match(pipelineKeyOf(byKey('boxExtrude')), /\|relief:1\|/);
  // the non-relief kernels carry NO relief token (their pipelines have no `override RELIEF`).
  for (const k of ['triList', 'footprint', 'dots', 'tri', 'tubeBack', 'tubeFront']) assert.doesNotMatch(pipelineKeyOf(byKey(k)), /relief:/, `${k} has no relief axis`);
});

test('D3-c: the axis tokens are alphabetically sorted (composition order cannot mint a 2nd key)', () => {
  for (const d of PIPELINE_DESCRIPTORS) {
    const [, ...axes] = pipelineKeyOf(d).split('|');
    assert.deepEqual(axes, [...axes].sort(), `${d.key}: axes are sorted`);
  }
});

test('D3-c canonical: `face` is encoded IFF cull != none (WebGPU ignores frontFace under cull:none)', () => {
  assert.match(pipelineKeyOf(byKey('columnExtrude')), /\|face:cw\|/);
  assert.doesNotMatch(pipelineKeyOf(byKey('column')), /face:/);
  // a cull:none descriptor with a stray frontFace maps to the SAME key as without it (frontFace inert under cull:none).
  const base = byKey('candle');
  assert.equal(pipelineKeyOf({ ...base, frontFace: 'cw' }), pipelineKeyOf(base), 'frontFace under cull:none does not change the key');
});

test('D3-c dedupe: same kernel+state but a different `key` field → the SAME pipeline key (the cache dedupes on identity, not name)', () => {
  const a = byKey('triList');
  assert.equal(pipelineKeyOf({ ...a, key: 'lineAlias', gpuLabel: 'whatever' }), pipelineKeyOf(a));
});

test('D3-i: pack.pipelineKey stays the pre-existing representation/KIND key, DECOUPLED from pipelineKeyOf', () => {
  // The candle PrimitivePack's key is kind-space ('prism:candle') — pinned so a later edit cannot reformat it to the
  // compiler grammar (which would silently break the pickRepresentation routing).
  assert.equal(CANDLE_PIPELINE_KEY, 'prism:candle');
  const [kind, name] = CANDLE_PIPELINE_KEY.split(':');
  assert.ok(PACK_KINDS.includes(kind), `pack.pipelineKey is kind-prefixed (${kind} in PACK_KINDS)`);
  assert.equal(name, 'candle');
  // the two keys are DIFFERENT strings — the compiler cache key for the candle pipeline is kernel-derived.
  assert.notEqual(pipelineKeyOf(byKey('candle')), CANDLE_PIPELINE_KEY, 'compiler key != representation key');
});

test('T7.c: seg/mesh instance stride — SOURCE UNIQUE (le layout GPU + tous les consommateurs dérivent de *_INST_FLOATS)', () => {
  // Le stride per-instance des kernels scene-seg/scene-mesh vit à UN endroit : renderer (count×N), pick
  // (scene-events j×N) et la fixture-oracle en DÉRIVENT tous. Ce pin verrouille (1) la VALEUR — bumper le
  // stride = éditer LA constante, le test force le geste délibéré — et (2) la COHÉRENCE du layout GPU :
  // arrayStride == N×4, et les attributs FERMENT exactement le stride (pas de trou/débordement). C'est
  // précisément la dérive attrapée au push T7.c (la fixture-oracle hard-codait un stride 6/4 périmé, le
  // byte-diff GPU l'a révélée) : désormais impossible par construction (source unique importée partout).
  assert.equal(SCENE_SHAPE_INST_FLOATS, 10, 'shape = 10 f32/inst : i_pos(2) i_half(2) i_rot(1) i_fill(1) i_stroke(1) i_sw(1) i_param(1) i_amp(1) — T7.d #10 +i_amp');
  assert.equal(SCENE_SEG_INST_FLOATS, 9, 'seg = 9 f32/inst : i_p0(2) i_p1(2) i_w(1) i_color(1) i_anchor(2) i_amp(1) — T7.d #10 +i_amp');
  assert.equal(SCENE_MESH_INST_FLOATS, 5, 'mesh = 5 f32/inst : i_pos(2) i_rot(1) i_tint(1) i_scale(1)');
  // le layout GPU dérive de la constante (arrayStride = N × 4 octets)
  assert.equal(KERNELS.sceneShape.buffers[1].arrayStride, SCENE_SHAPE_INST_FLOATS * 4, 'layout shape : arrayStride = N×4');
  assert.equal(KERNELS.sceneSeg.buffers[1].arrayStride, SCENE_SEG_INST_FLOATS * 4, 'layout seg : arrayStride = N×4');
  assert.equal(KERNELS.sceneMesh.buffers[1].arrayStride, SCENE_MESH_INST_FLOATS * 4, 'layout mesh : arrayStride = N×4');
  // les variantes EphA (horloge per-instance) PARTAGENT le layout d'instance — a_t0 est un buffer step SÉPARÉ (shape loc 9, seg loc 7 : T7.d #10 renumérote, i_amp prend loc 8/6)
  assert.equal(KERNELS.sceneShapeEphA.buffers[1].arrayStride, SCENE_SHAPE_INST_FLOATS * 4, 'shape-EphA réutilise le layout shape (a_t0 séparé)');
  assert.equal(KERNELS.sceneSegEphA.buffers[1].arrayStride, SCENE_SEG_INST_FLOATS * 4, 'seg-EphA réutilise le layout seg (a_t0 séparé)');
  // les attributs COUVRENT exactement le stride : dernier offset + taille du format == arrayStride
  const fmtBytes = { float32: 4, float32x2: 8, float32x4: 16, unorm8x4: 4 };
  for (const [name, floats] of [['sceneShape', SCENE_SHAPE_INST_FLOATS], ['sceneSeg', SCENE_SEG_INST_FLOATS], ['sceneMesh', SCENE_MESH_INST_FLOATS]]) {
    const attrs = KERNELS[name].buffers[1].attributes;
    const last = attrs.reduce((m, a) => (a.offset > m.offset ? a : m), attrs[0]);
    assert.equal(last.offset + fmtBytes[last.format], floats * 4, `${name} : le dernier attribut ferme le stride à ${floats * 4} B (aucun trou/débordement)`);
  }
});
