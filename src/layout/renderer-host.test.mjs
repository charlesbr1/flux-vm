// src/layout/renderer-host.test.mjs — the RendererHost guard battery (B3 · D5 tests b/c):
// the canonical revocation semantics over injected spies — commands no-op after destroy, the
// region assignment throws, destroy is idempotent-once, instances are independent, and the
// guard is TRANSPARENT before destroy (no policy of its own). Hermetic node:test (npm run check).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRendererHostGuard, RendererHostStateError } from './renderer-host.ts';

function spies() {
  const calls = { invalidate: 0, region: [], resize: 0, destroy: 0 };
  const providers = {
    invalidate: () => { calls.invalidate++; },
    region: (list) => { calls.region.push(list); },
    resize: () => { calls.resize++; },
    destroy: () => { calls.destroy++; },
  };
  return { calls, providers };
}

test('pre-destroy: every op forwards transparently (region passes the exact list, incl. null teardown)', () => {
  const { calls, providers } = spies();
  const host = makeRendererHostGuard(providers);
  host.invalidate();
  host.resize();
  const cells = [{ id: 'main', rect: { x: 0, y: 0, w: 640, h: 360 } }];
  host.region(cells);
  host.region(null);
  assert.equal(calls.invalidate, 1);
  assert.equal(calls.resize, 1);
  assert.equal(calls.region[0], cells, 'the cell list passes by IDENTITY (the renderer treats it as authoritative)');
  assert.equal(calls.region[1], null, 'null = tear down to the base cell');
  assert.equal(host.destroyed(), false);
});

test('the guard adds NO coalescing: repeated invalidates all forward (the rAF latch is the provider’s job)', () => {
  const { calls, providers } = spies();
  const host = makeRendererHostGuard(providers);
  host.invalidate(); host.invalidate(); host.invalidate();
  assert.equal(calls.invalidate, 3);
});

test('provider errors propagate pre-destroy (transparency — the guard never swallows)', () => {
  const host = makeRendererHostGuard({
    invalidate: () => { throw new Error('sink gone'); },
    region: () => { throw new Error('no sink'); },
    resize: () => {},
    destroy: () => {},
  });
  assert.throws(() => host.invalidate(), /sink gone/);
  assert.throws(() => host.region(null), /no sink/);
});

test('destroy: provider runs EXACTLY once; idempotent; destroyed() flips', () => {
  const { calls, providers } = spies();
  const host = makeRendererHostGuard(providers);
  host.destroy();
  host.destroy();
  host.destroy();
  assert.equal(calls.destroy, 1);
  assert.equal(host.destroyed(), true);
});

test('re-entrant destroy from INSIDE the provider teardown is a no-op (flag flips first)', () => {
  let host;
  let reentries = 0;
  host = makeRendererHostGuard({
    invalidate: () => {}, region: () => {}, resize: () => {},
    destroy: () => { reentries++; if (reentries === 1) host.destroy(); },
  });
  host.destroy();
  assert.equal(reentries, 1, 'the cascade cannot recurse');
  assert.equal(host.destroyed(), true);
});

test('post-destroy: commands (invalidate/resize) are SILENT no-ops — provider not called, nothing thrown', () => {
  const { calls, providers } = spies();
  const host = makeRendererHostGuard(providers);
  host.destroy();
  host.invalidate();
  host.resize();
  assert.equal(calls.invalidate, 0, 'a trailing frame request after teardown must not reach the sink');
  assert.equal(calls.resize, 0);
});

test('post-destroy: region THROWS RendererHostStateError (producer bug, deterministic) — provider not called', () => {
  const { calls, providers } = spies();
  const host = makeRendererHostGuard(providers);
  host.destroy();
  assert.throws(() => host.region([{ id: 'a', rect: { x: 0, y: 0, w: 1, h: 1 } }]), (e) => {
    assert.ok(e instanceof RendererHostStateError);
    assert.ok(e instanceof Error);
    assert.equal(e.op, 'region', 'carries the op so handlers branch without parsing messages');
    assert.equal(e.name, 'RendererHostStateError');
    assert.match(e.message, /rendererHost\.region: destroyed/);
    return true;
  });
  assert.equal(calls.region.length, 0);
});

test('two guards are INDEPENDENT: destroy(A) leaves B fully live; no module-singleton state', () => {
  const a = spies(), b = spies();
  const hostA = makeRendererHostGuard(a.providers);
  const hostB = makeRendererHostGuard(b.providers);
  hostA.destroy();
  hostB.invalidate();
  hostB.region(null);
  hostB.resize();
  assert.equal(hostA.destroyed(), true);
  assert.equal(hostB.destroyed(), false);
  assert.equal(b.calls.invalidate, 1);
  assert.equal(b.calls.region.length, 1);
  assert.equal(b.calls.resize, 1);
  assert.equal(a.calls.destroy, 1);
  assert.equal(b.calls.destroy, 0);
  hostB.destroy();
  assert.equal(b.calls.destroy, 1, 'B’s own destroy still runs after A’s');
});

test('destroy during an in-flight command chain: a provider invalidate that destroys mid-call finishes, later calls gate', () => {
  let host;
  const seen = [];
  host = makeRendererHostGuard({
    invalidate: () => { seen.push('inv'); host.destroy(); },
    region: () => { seen.push('region'); },
    resize: () => { seen.push('resize'); },
    destroy: () => { seen.push('destroy'); },
  });
  host.invalidate();          // triggers destroy from inside the sink
  host.invalidate();          // now gated
  host.resize();              // gated
  assert.deepEqual(seen, ['inv', 'destroy'], 'the teardown ran once; every later command was a silent no-op');
  assert.throws(() => host.region(null), RendererHostStateError);
});
