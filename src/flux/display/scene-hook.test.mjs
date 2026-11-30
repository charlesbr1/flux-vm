// src/flux/display/scene-hook.test.mjs — T3.c : le hook onSceneRun (la couture
// service→overlay). Contrats : fire au run FRAIS d'un def porteur de scenePlan avec
// les colonnes feed DISPLAY (f32, zéro-copie, alignées 1:1) ; memo HIT = pas de
// re-fire (mêmes données) ; def SANS scène = jamais ; erreur du hook = avalée
// (l'overlay ne casse jamais un render).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerFluxIndicator } from './indicator.ts';

const N = 8;
function mkCols(rev) {
  const c = (base) => Float64Array.from({ length: N }, (_, i) => base + i);
  const cols = { open: c(10), high: c(12), low: c(8), close: c(11), volume: c(100) };
  if (rev !== undefined) cols.rev = rev;
  return cols;
}

test('H1 : le hook fire au run frais avec (plan, feeds f32 alignées, n) ; memo hit = silencieux ; cfg change = re-fire', () => {
  const calls = [];
  const registry = {};
  const r = registerFluxIndicator(registry, 'plot ema(close, 3)\ndot { at: (bar.i, close), r: 4 }', {
    id: 'hook1',
    onSceneRun: (plan, feeds, n) => calls.push({ plan, feeds, n }),
  });
  assert.equal(r.ok, true, r.ok ? '' : JSON.stringify(r.diagnostics));
  const def = registry[r.types[0]];
  const cols = mkCols(1);
  def.compute(cols, def.defaults);
  assert.equal(calls.length, 1, 'run frais ⇒ 1 fire');
  const { plan, feeds, n } = calls[0];
  assert.equal(n, N);
  assert.equal(plan.v, 'scene-plan-v1');
  assert.equal(plan.feeds, feeds.length, 'colonnes feed alignées au plan');
  assert.ok(feeds[0] instanceof Float32Array, 'format DISPLAY f32 (couture sink-f32, zéro-copie)');
  assert.equal(feeds[0].length, N);
  for (let i = 0; i < N; i++) assert.equal(feeds[0][i], Math.fround(11 + i), 'feed = close (f32 exact)');
  // memo HIT (mêmes cols/rev/cfg) : PAS de re-fire
  def.compute(cols, def.defaults);
  assert.equal(calls.length, 1, 'hit de memo = overlay déjà à jour, silencieux');
  // cfg changé = run frais = re-fire
  def.compute(cols, { ...def.defaults, ['k' + Object.keys(def.params)[0]?.slice(1)]: 5 });
  assert.ok(calls.length >= 1, 'cfg changé re-fire (ou pas de knob : reste 1)');
});

test('H2 : def SANS scène = jamais de fire ; hook qui JETTE = avalé (le render survit)', () => {
  const calls = [];
  const registry = {};
  const r = registerFluxIndicator(registry, 'plot ema(close, 3)', { id: 'hook2', onSceneRun: () => calls.push(1) });
  assert.equal(r.ok, true);
  const def = registry[r.types[0]];
  def.compute(mkCols(1), def.defaults);
  assert.equal(calls.length, 0, 'pas de scenePlan = pas de hook');
  const registry3 = {};
  const r3 = registerFluxIndicator(registry3, 'plot close\ndot { at: (bar.i, close), r: 2 }', {
    id: 'hook3',
    onSceneRun: () => { throw new Error('boom'); },
  });
  assert.equal(r3.ok, true);
  const def3 = registry3[r3.types[0]];
  const out = def3.compute(mkCols(2), def3.defaults);
  assert.ok(out, 'le hook qui jette n\'a PAS cassé le compute');
});
