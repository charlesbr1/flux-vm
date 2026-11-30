// flux-browser-compile.spec.mjs — P2 étape 8 : binaryen COMPILE dans le NAVIGATEUR.
//
// Le dernier inconnu de « compiler depuis le navigateur » : le worker de compilation bundlé
// (self-contained : binaryen inliné, branche node:* morte) instancie-t-il binaryen ET
// fait-il tourner la gate I7 dans un vrai navigateur ? On route le worker BUNDLÉ (pas les
// sources — serve-sources ne résout pas binaryen), on le spawn, on compile un script Flux.
// Si la réponse est ok:true, c'est que binaryen A COMPILÉ + interp(dag) ≡ wasm à l'octet
// (la gate embarquée) ONT TOURNÉ dans le worker navigateur. Les octets doivent en plus
// s'instancier en WebAssembly.Module côté page (wasm valide que le navigateur accepte).
import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';

const desktopOnly = ({ browserName, viewport }) => browserName !== 'chromium' || !viewport || viewport.width < 1100;

const workerBundle = new URL('../../dist/browser-workers/flux-compiler-worker.js', import.meta.url);

test.describe('Flux → compile dans le navigateur (étape 8, binaryen in-browser)', () => {
  test.skip(desktopOnly, 'desktop chromium');

  let workerJs;
  test.beforeEach(async ({ page }) => {
    workerJs = readFileSync(workerBundle);
    // page minimale + le worker bundlé, servis sous une origine localhost virtuelle (route hermétique)
    await page.route('**/flux-ct.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset=utf-8><title>flux-ct</title>' }));
    await page.route('**/flux-ct-worker.js', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: workerJs }));
    await page.goto('/flux-ct.html', { waitUntil: 'domcontentloaded' });
  });

  test('binaryen compile + gate I7 dans le worker navigateur → ok:true + octets wasm valides', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const w = new Worker('/flux-ct-worker.js', { type: 'module' });
      // PAS de délai : le wrapper worker pose onmessage SYNC + bufferise (étape 8) — un message
      // posté pendant le chargement de binaryen ne doit PAS être perdu
      const compile = (req) => new Promise((resolve, reject) => {
        const to = setTimeout(() => reject(new Error('timeout worker (binaryen non chargé ?)')), 25000);
        w.onmessage = (e) => { clearTimeout(to); resolve(e.data); };
        w.onerror = (e) => { clearTimeout(to); reject(new Error('worker error: ' + (e.message || e.filename))); };
        w.postMessage(req);
      });
      // rsi (pas d'import det) — compile + gate I7 embarquée (interp vs wasm à l'octet), tout in-browser
      const r = await compile({ reqId: 1, source: 'plot rsi(close, input(14, 2..100))', inputs: [], capacity: 1500 });
      let instantiates = false, importsOk = false;
      if (r.ok) {
        const mod = await WebAssembly.compile(r.bytes);   // octets = un vrai module wasm que le navigateur accepte
        instantiates = mod instanceof WebAssembly.Module;
        importsOk = WebAssembly.Module.imports(mod).every((i) => i.module === 'detmath');  // aucune surface hors detmath
      }
      // un 2e script AVEC un import det (log) — prouve le chemin transcendantaux
      const r2 = await compile({ reqId: 2, source: 'plot ema(math.log(close), input(20, 2..80))', inputs: [], capacity: 1500 });
      w.terminate();
      return { ok: r.ok, err: r.error, bytes: r.ok ? r.bytes.byteLength : 0, gate: r.gate, instantiates, importsOk, ok2: r2.ok };
    });
    expect(res.ok, `compile in-browser doit réussir (binaryen chargé + gate passée) — ${res.err || ''}`).toBe(true);
    expect(res.bytes, 'octets wasm non vides').toBeGreaterThan(200);
    expect(res.gate.liveChecked, 'la gate I7 (batch+live) a tourné dans le navigateur').toBe(true);
    expect(res.instantiates, 'les octets s\'instancient en WebAssembly.Module').toBe(true);
    expect(res.importsOk, 'aucun import hors detmath (sandbox)').toBe(true);
    expect(res.ok2, 'un script avec import det (log) compile aussi').toBe(true);
  });
});
