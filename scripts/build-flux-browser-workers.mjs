import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const buildOptions = {
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  outdir: 'dist/browser-workers',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  minify: true,
};

await Promise.all([
  build({
    ...buildOptions,
    entryPoints: ['src/flux/display/mw-worker-browser.ts'],
    target: 'es2020',
  }),
  build({
    ...buildOptions,
    entryPoints: ['src/flux/display/flux-compiler-worker.ts'],
    target: 'esnext',
    // Binaryen's Node-only import branch stays unreachable in browsers.
    external: ['node:module', 'node:fs', 'node:path', 'node:url', 'node:crypto'],
  }),
]);
