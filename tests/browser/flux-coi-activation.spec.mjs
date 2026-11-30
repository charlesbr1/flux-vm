// tests/browser/flux-coi-activation.spec.mjs — S4 : l'ACTIVATION FLOTTE réelle in-browser.
// Le gate du contrat push+repaint sur le VRAI chemin prod : createFluxService (sonde RÉELLE
// probeFleetCapability — crossOriginIsolated && cœurs>1), register → setActive → def.compute
// (cols avec rev — le cache de run en jeu), compile RÉELLE (binaryen dans le compiler-worker
// bundlé), flotte RÉELLE (Web Workers + SAB). Chorégraphie prouvée : mono sert le tick ; au
// lot résolu le service drop les caches par-membre + appelle repaint ; le re-pull sert le
// memo flotte (fleetServes = le témoin) — byte-exact vs un service SANS flotte (1≡N).
// Seul le SEUIL de coût est forcé à 0 (knob de perf, pas la décision d'activation — elle
// vient de la sonde réelle). Et SANS les en-têtes : la sonde dit false, la flotte n'existe
// jamais (fleetRuns=0), le service sert quand même.
//
// Hermétique : page + scripts servis par page.route avec les en-têtes COOP/COEP ;
// sous COEP:require-corp chaque sous-ressource porte CORP et les scripts de WORKER leur propre
// COEP (mécanisme prouvé par flux-coi-fleet.spec.mjs). ⚠ runner node sans strip-types : aucun
// import flux .ts ici — le service est bundlé esbuild au setup, les workers viennent de dist/browser-workers.
import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const desktopOnly = ({ browserName, viewport }) => browserName !== 'chromium' || !viewport || viewport.width < 1100;

const workerDir = new URL('../../dist/browser-workers/', import.meta.url);
function builtWorker(name) {
  return readFileSync(new URL(`${name}.js`, workerDir));
}

// le SERVICE bundlé à la volée (esm self-contained browser : lezer résolu de node_modules,
// zéro binaryen — il vit dans le compiler-worker) + la sonde réelle, même bundle.
function bundledService() {
  const dir = fileURLToPath(new URL('../../src/flux/display/', import.meta.url));
  const out = buildSync({
    stdin: {
      contents: "export { createFluxService } from './flux-service.ts';\nexport { probeFleetCapability } from './fleet-probe.ts';",
      resolveDir: dir,
      loader: 'ts',
    },
    bundle: true, format: 'esm', target: 'es2020', platform: 'browser', write: false,
  });
  return out.outputFiles[0].text;
}

const COI = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' };
const CORP = { 'cross-origin-resource-policy': 'cross-origin' };
const JS = 'text/javascript; charset=utf-8';

const PAGE = `<!doctype html><meta charset=utf-8><title>coi-activation</title>
<script type="module">
try { window.__svc = await import('/svc.js'); } catch (e) { window.__svcErr = String(e); }
</script>`;

/** le scénario in-page, partagé par les 2 tests (avec/sans COI) — rend stats+témoins. */
async function runActivation(page) {
  return page.evaluate(async () => {
    if (window.__svcErr !== undefined) return { svcErr: window.__svcErr };
    const { createFluxService, probeFleetCapability } = window.__svc;
    const probe = probeFleetCapability();
    const coi = crossOriginIsolated;
    try {
      // colonnes hôtes déterministes (LCG seedé), la forme HostCols du chart + discipline rev
      const bars = 1500;
      const mkCols = () => {
        let s = 0x5EED54 >>> 0;
        const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
        const open = new Float64Array(bars), high = new Float64Array(bars), low = new Float64Array(bars),
          closeF64 = new Float64Array(bars), volume = new Float64Array(bars);
        let px = 100;
        for (let i = 0; i < bars; i++) {
          const o = px, c = Math.max(1, o + (rnd() - 0.5) * 4);
          open[i] = o; closeF64[i] = c;
          high[i] = Math.max(o, c) + rnd(); low[i] = Math.min(o, c) - rnd();
          volume[i] = 1000 + Math.round(rnd() * 5000);
          px = c;
        }
        const close = new Float32Array(bars);
        close.set(closeF64); // le contrat host : close = extraction f32
        return { open, high, low, close, volume, timeAt: null, rev: 1 };
      };
      let repaints = 0;
      const svc = createFluxService({
        idb: null,
        workerUrl: new URL('/cw.js', location.href),
        // sonde RÉELLE (enabled décidé par COI+cœurs) ; seul le seuil de coût est forcé —
        // le corpus de test est des ordres de grandeur sous THRESHOLD_CU (calibré prod)
        fleet: () => ({ ...probeFleetCapability(), thresholdCu: 0, batchTimeoutMs: 30_000, workerUrl: '/mw.js' }),
        repaint: () => { repaints++; },
      });
      const ref = createFluxService({
        idb: null,
        workerUrl: new URL('/cw.js', location.href),
        fleet: { enabled: false, workers: 1 },
      });
      const sources = ['plot ema(close, 9)', 'plot sma(volume, 14)'];
      const reg = {}, regRef = {};
      for (let i = 0; i < sources.length; i++) {
        const r = svc.register(reg, sources[i], { id: 'g' + i });
        const rr = ref.register(regRef, sources[i], { id: 'g' + i });
        if (!r.ok || !rr.ok) return { coi, probe, error: 'register: ' + JSON.stringify(r.ok ? rr : r) };
      }
      // la déclaration de la glue chart (instances co-actives) — LE branchement prod
      svc.setActive(sources.map((_s, i) => ({ type: 'flux:g' + i, cfg: {}, visible: true })));
      await svc.whenIdle(); // compiles réelles : solos + set (+ partition si flotte voulue)
      await ref.whenIdle();
      const cols = mkCols();
      const types = sources.map((_s, i) => 'flux:g' + i);
      const mono = types.map((t) => reg[t].compute(cols, {}));       // tick 1 : mono sert, le lot part (si capacité)
      const repaintsAvantLot = repaints;
      await svc.whenIdle();                                          // règlement du lot (memo → drops → repaint)
      const viaFleet = types.map((t) => reg[t].compute(cols, {}));   // le re-pull du repaint
      const statsFleet = svc.stats();
      const colsRef = mkCols();
      const wanted = types.map((t) => regRef[t].compute(colsRef, {}));
      // byte-exact (bits u32, NaN warm-up compris) : flotte ≡ mono ≡ référence sans flotte
      let equal = true, cells = 0;
      for (let i = 0; equal && i < types.length; i++) {
        for (const pair of [[viaFleet[i], wanted[i]], [mono[i], wanted[i]]]) {
          const [got, want] = pair;
          const gk = Object.keys(got), wk = Object.keys(want);
          equal = gk.length === wk.length && gk.every((k, j) => k === wk[j]);
          for (const k of gk) {
            if (!equal) break;
            const g = got[k], w = want[k];
            equal = g.constructor === w.constructor && g.length === w.length;
            if (!equal) break;
            const gu = new Uint32Array(g.buffer, g.byteOffset, g.length);
            const wu = new Uint32Array(w.buffer, w.byteOffset, w.length);
            for (let b = 0; equal && b < gu.length; b++) equal = gu[b] === wu[b];
            cells += gu.length;
          }
        }
      }
      svc.dispose();
      ref.dispose();
      return {
        coi, probe, repaints, repaintsAvantLot, equal, cells,
        fleetRuns: statsFleet.fleetRuns, fleetServes: statsFleet.fleetServes, fleetFallbacks: statsFleet.fleetFallbacks,
      };
    } catch (e) {
      return { coi, probe, error: e instanceof Error ? (e.message + '\n' + e.stack) : String(e) };
    }
  });
}

test.describe('Flux S4 — activation flotte réelle (push+repaint) via compute → runFor', () => {
  test.skip(desktopOnly, 'desktop chromium');

  let compilerJs, mwJs, svcJs;
  test.beforeAll(() => {
    compilerJs = builtWorker('flux-compiler-worker');
    mwJs = builtWorker('mw-worker-browser');
    svcJs = bundledService();
  });

  test('AVEC COI : sonde réelle enabled ⇒ mono au tick 1, push+repaint au lot, memo flotte au re-pull, byte-exact', async ({ page }) => {
    test.setTimeout(120_000); // binaryen in-browser (solos + set + partition gatés I7) + un lot de flotte réelle
    await page.route('**/coi-activation.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', headers: { ...COI, ...CORP }, body: PAGE }));
    await page.route('**/svc.js', (r) => r.fulfill({ contentType: JS, headers: CORP, body: svcJs }));
    await page.route('**/cw.js', (r) => r.fulfill({ contentType: JS, headers: { ...CORP, 'cross-origin-embedder-policy': 'require-corp' }, body: compilerJs }));
    await page.route('**/mw.js', (r) => r.fulfill({ contentType: JS, headers: { ...CORP, 'cross-origin-embedder-policy': 'require-corp' }, body: mwJs }));
    await page.goto('/coi-activation.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__svc !== undefined || window.__svcErr !== undefined, undefined, { timeout: 10_000 });

    // dépendance d'environnement CONTRÔLÉE (revue passe-2 LOW) : la flotte exige ≥2 cœurs —
    // sur un runner mono-cœur la sonde dit false PAR DESIGN (on l'asserte cohérente) et le
    // gate flotte est SKIPPÉ visiblement (jamais un échec d'environnement déguisé en rouge).
    const hc = await page.evaluate(() => navigator.hardwareConcurrency ?? 1);
    if (hc < 2) {
      const probeMono = await page.evaluate(() => window.__svc.probeFleetCapability());
      expect(probeMono.enabled, 'mono-cœur : la sonde réelle dit false même sous COI').toBe(false);
      test.skip(true, `flotte requiert ≥2 cœurs (runner : ${hc})`);
    }

    const res = await runActivation(page);
    expect(res.svcErr, 'le bundle service doit se charger sous COEP').toBeUndefined();
    expect(res.error, 'la chaîne register → setActive → compute doit aboutir').toBeUndefined();
    expect(res.coi, 'crossOriginIsolated réel').toBe(true);
    expect(res.probe.enabled, 'la sonde RÉELLE dit enabled (COI + cœurs>1)').toBe(true);
    expect(res.probe.workers, 'workers = cœurs−1 clampé 1..8').toBeGreaterThanOrEqual(1);
    expect(res.probe.workers).toBeLessThanOrEqual(8);
    expect(res.fleetRuns, 'UN lot flotte réel abouti pour le tick').toBe(1);
    expect(res.fleetFallbacks, 'zéro retombée').toBe(0);
    expect(res.repaintsAvantLot, 'jamais un repaint avant le règlement').toBe(0);
    expect(res.repaints, 'repaint hôte appelé au lot résolu').toBe(1);
    expect(res.fleetServes, 'GATE S4 : fleetServes > 0 via le VRAI chemin compute → runFor').toBe(2);
    expect(res.cells, 'des cellules comparées (jamais un equal vacueux)').toBeGreaterThan(0);
    expect(res.equal, 'flotte ≡ mono ≡ référence sans flotte, à l’octet (1≡N)').toBe(true);
  });

  test('SANS les en-têtes : la sonde dit false ⇒ la flotte n’existe JAMAIS, le service sert quand même', async ({ page }) => {
    test.setTimeout(120_000); // compiles binaryen réelles aussi (solos + set), sans flotte
    await page.route('**/coi-activation.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGE }));
    await page.route('**/svc.js', (r) => r.fulfill({ contentType: JS, body: svcJs }));
    await page.route('**/cw.js', (r) => r.fulfill({ contentType: JS, body: compilerJs }));
    await page.route('**/mw.js', (r) => r.fulfill({ contentType: JS, body: mwJs }));
    await page.goto('/coi-activation.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__svc !== undefined || window.__svcErr !== undefined, undefined, { timeout: 10_000 });

    const res = await runActivation(page);
    expect(res.svcErr).toBeUndefined();
    expect(res.error).toBeUndefined();
    expect(res.coi, 'pas d’en-têtes ⇒ pas de COI').toBe(false);
    expect(res.probe.enabled, 'la sonde réelle dit false sans COI').toBe(false);
    expect(res.fleetRuns, 'JAMAIS un lot sans capacité').toBe(0);
    expect(res.fleetServes).toBe(0);
    expect(res.repaints, 'jamais un repaint sans lot').toBe(0);
    expect(res.cells).toBeGreaterThan(0);
    expect(res.equal, 'le service sert (set mergé-mono), byte-exact à la référence').toBe(true);
  });
});
