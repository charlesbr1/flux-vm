// tests/browser/flux-coi-fleet.spec.mjs — S1f : LA flotte multi-worker Flux RÉELLE dans le
// navigateur (design §10.5) : de VRAIS Web Workers + un VRAI SharedArrayBuffer sous
// crossOriginIsolated réel, prouvés **1≡N byte-exact**. Chaîne complète in-browser : le
// compiler-worker bundlé (binaryen) compile un set de scripts INDÉPENDANTS en mode partitionné
// (S1e, {set, partition:true}) → tâches ; la flotte browser (spawnFleetBrowser, seam workerUrl
// S1c) exécute le MÊME lot avec N=1 puis N=4 workers ; les colonnes de sinks sont comparées en
// bits u64 (payloads NaN compris). Le 1≡N tient pour TOUTE assignation valide (§10.3) — celle
// d'ici est triviale (tout au worker 0, puis i%4), pas besoin de planSchedule.
//
// Hermétique : page + scripts servis par page.route (COOP/COEP). Sous COEP:require-corp, TOUTE sous-ressource porte
// CORP, et les scripts de WORKER portent en plus leur PROPRE COEP (un dedicated worker sous un
// propriétaire require-corp doit répondre avec un COEP compatible, sinon chargement bloqué).
// Le fallback N=1 sans isolation est couvert par flux-coi-activation.spec.mjs.
// ⚠ runner node sans strip-types : AUCUN import flux .ts ici — tout passe par les workers
// bundlés de dist/browser-workers + un bundle esbuild de mw-fleet-browser fait dans le setup.
import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const desktopOnly = ({ browserName, viewport }) => browserName !== 'chromium' || !viewport || viewport.width < 1100;

const workerDir = new URL('../../dist/browser-workers/', import.meta.url);
function builtWorker(name) {
  return readFileSync(new URL(`${name}.js`, workerDir));
}

// la flotte browser bundlée À LA VOLÉE (esm self-contained, browser : l'`import type` de
// workers.ts est effacé — zéro node:*, zéro binaryen ; mw-core/wasm-run inlinés)
function bundledFleet() {
  const entry = fileURLToPath(new URL('../../src/flux/display/mw-fleet-browser.ts', import.meta.url));
  const out = buildSync({ entryPoints: [entry], bundle: true, format: 'esm', target: 'es2020', platform: 'browser', write: false });
  return out.outputFiles[0].text;
}

// COOP/COEP = les 2 en-têtes du contexte isolé (⇒ crossOriginIsolated) ; CORP = requis sur
// CHAQUE sous-ressource servie sous COEP:require-corp (script module, worker)
const COI = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' };
const CORP = { 'cross-origin-resource-policy': 'cross-origin' };
const JS = 'text/javascript; charset=utf-8';

// page harnais : importe la flotte en <script type=module> (top-level await) — succès → __fleet,
// échec de chargement → __fleetErr NOMMÉ (jamais un timeout muet sur un blocage COEP)
const PAGE = `<!doctype html><meta charset=utf-8><title>coi-fleet</title>
<script type="module">
try { window.__fleet = await import('/fleet.js'); } catch (e) { window.__fleetErr = String(e); }
</script>`;

test.describe('Flux flotte browser — 1≡N réel sous crossOriginIsolated (S1f)', () => {
  test.skip(desktopOnly, 'desktop chromium');

  test('vrais Web Workers + vrai SAB : compile partitionné puis N=1 ≡ N=4 byte-exact (u64)', async ({ page }) => {
    test.setTimeout(120_000); // binaryen in-browser + compiles gatées I7 par tâche + 2 lots de flotte
    const compilerJs = builtWorker('flux-compiler-worker');
    const mwJs = builtWorker('mw-worker-browser');
    const fleetJs = bundledFleet();
    await page.route('**/coi-fleet.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', headers: { ...COI, ...CORP }, body: PAGE }));
    await page.route('**/fleet.js', (r) => r.fulfill({ contentType: JS, headers: CORP, body: fleetJs }));
    // ⚠ COEP sur les scripts de worker : VÉRIFIÉ nécessaire (sans lui, spawn bloqué → onerror
    // « error: undefined ») — un dedicated worker sous un propriétaire require-corp doit répondre
    // avec son propre COEP compatible ; CORP seul ne suffit pas.
    await page.route('**/cw.js', (r) => r.fulfill({ contentType: JS, headers: { ...CORP, 'cross-origin-embedder-policy': 'require-corp' }, body: compilerJs }));
    await page.route('**/mw.js', (r) => r.fulfill({ contentType: JS, headers: { ...CORP, 'cross-origin-embedder-policy': 'require-corp' }, body: mwJs }));
    await page.goto('/coi-fleet.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__fleet !== undefined || window.__fleetErr !== undefined, undefined, { timeout: 10_000 });

    const res = await page.evaluate(async () => {
      if (window.__fleetErr !== undefined) return { fleetErr: window.__fleetErr };
      const coi = crossOriginIsolated;
      try {
        // 1) compile PARTITIONNÉ dans le compiler-worker bundlé (binaryen in-browser) — handler
        // posé SYNC + buffer côté worker : PAS de délai nécessaire avant le postMessage
        const cw = new Worker('/cw.js', { type: 'module' });
        const compile = (req) => new Promise((resolve, reject) => {
          const to = setTimeout(() => reject(new Error('timeout compiler-worker (binaryen non chargé ?)')), 60_000);
          cw.onmessage = (e) => { clearTimeout(to); resolve(e.data); };
          cw.onerror = (e) => { clearTimeout(to); reject(new Error('compiler-worker error: ' + (e.message || e.filename))); };
          cw.postMessage(req);
        });
        // 4 scripts INDÉPENDANTS (aucun nœud INTERNE partagé — les feuilles src sont dupliquables,
        // scheduler.ts) : le dag mergé se partitionne en PLUSIEURS composantes ⇒ tasks > 1
        const set = ['plot ema(close, 9)', 'plot sma(volume, 14)', 'plot rsi(close, 7)', 'plot wma(high, 10)']
          .map((source) => ({ source, inputs: [] }));
        const r = await compile({ reqId: 1, set, partition: true, capacity: 1500 });
        cw.terminate();
        if (!r.ok) return { coi, error: 'compile partitionné : ' + r.error };
        // FluxCompiledTask → FleetTask (bytes TRANSFÉRÉS en ArrayBuffer → Uint8Array) ; la flotte
        // les reposte en CLONE structurel (jamais détachés) ⇒ le MÊME lot sert aux deux runs
        const tasks = r.tasks.map((t, i) => ({ taskId: i, bytes: new Uint8Array(t.bytes), meta: t.meta, knobs: t.knobs }));

        // 2) colonnes hôtes déterministes (LCG seedé) — 96 barres suffisent
        const bars = 96;
        let s = 0x5EED1234 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
        const time = new Float64Array(bars), open = new Float64Array(bars), high = new Float64Array(bars),
          low = new Float64Array(bars), close = new Float64Array(bars), volume = new Float64Array(bars);
        let px = 100;
        for (let i = 0; i < bars; i++) {
          const o = px, c = o + (rnd() - 0.5) * 4;
          time[i] = 1_700_000_000 + i * 60;
          open[i] = o; close[i] = c;
          high[i] = Math.max(o, c) + rnd() * 2;
          low[i] = Math.min(o, c) - rnd() * 2;
          volume[i] = 1000 + Math.round(rnd() * 5000);
          px = c;
        }
        const data = { time, open, high, low, close, volume };

        // 3) la flotte RÉELLE (seam workerUrl → le worker bundlé servi ici) : N=1 puis N=4,
        // même lot — le SAB des colonnes hôtes part en postMessage (possible que sous COI)
        const { spawnFleetBrowser } = window.__fleet;
        const f1 = spawnFleetBrowser(1, { batchTimeoutMs: 15_000, workerUrl: '/mw.js' });
        const res1 = await f1.runBatch(tasks, tasks.map(() => 0), data);
        await f1.dispose();
        const f4 = spawnFleetBrowser(4, { batchTimeoutMs: 15_000, workerUrl: '/mw.js' });
        const res4 = await f4.runBatch(tasks, tasks.map((_, i) => i % 4), data);
        await f4.dispose();

        // 4) byte-exact : mêmes tâches, mêmes sinks, mêmes colonnes, mêmes BITS u64 (NaN compris)
        let equal = res1.length === res4.length;
        let cells = 0;
        for (let t = 0; equal && t < res1.length; t++) {
          const a = res1[t], b = res4[t];
          equal = a.taskId === b.taskId && a.columns.length === b.columns.length;
          for (let si = 0; equal && si < a.columns.length; si++) {
            const ca = a.columns[si], cb = b.columns[si];
            equal = ca.length === cb.length;
            for (let c = 0; equal && c < ca.length; c++) {
              const ua = new BigUint64Array(ca[c].buffer, ca[c].byteOffset, ca[c].length);
              const ub = new BigUint64Array(cb[c].buffer, cb[c].byteOffset, cb[c].length);
              equal = ua.length === ub.length;
              for (let i = 0; equal && i < ua.length; i++) equal = ua[i] === ub[i];
              cells += ua.length;
            }
          }
        }
        return { coi, tasks: r.tasks.length, n1: res1.length, n4: res4.length, cells, equal };
      } catch (e) {
        return { coi, error: e instanceof Error ? e.message : String(e) };
      }
    });

    expect(res.fleetErr, 'le bundle de flotte doit se charger sous COEP (CORP servi)').toBeUndefined();
    expect(res.error, 'la chaîne in-browser (compile → flotte × 2) doit aboutir').toBeUndefined();
    expect(res.coi, 'crossOriginIsolated réel (COOP/COEP servis)').toBe(true);
    expect(res.tasks, 'le set s\'est partitionné en PLUSIEURS tâches (sinon le 1≡N serait vacueux)').toBeGreaterThan(1);
    expect(res.n1, 'N=1 : un résultat par tâche').toBe(res.tasks);
    expect(res.n4, 'N=4 : un résultat par tâche').toBe(res.tasks);
    expect(res.cells, 'des cellules u64 comparées (jamais un equal sur zéro donnée)').toBeGreaterThan(0);
    expect(res.equal, 'N=1 ≡ N=4 en bits u64 (payloads NaN compris) — le 1≡N sur flotte réelle').toBe(true);
  });
});
