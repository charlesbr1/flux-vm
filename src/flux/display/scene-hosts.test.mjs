// src/flux/display/scene-hosts.test.mjs — T3.c : l'allocateur SHELF (la seule logique
// PURE des hosts navigateur — la glue OffscreenCanvas/GPUTexture est fine et couverte
// par l'e2e T3.c-ii). Matrices : remplissage exact, étagères par hauteur, débordements.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shelfAlloc } from './scene-hosts-browser.ts';

test('S1 shelf : remplissage d\'une étagère, retour à la ligne, hauteur quantifiée ×4', () => {
  const page = { w: 100, h: 40, shelves: [] };
  const a = shelfAlloc(page, 30, 10);
  const b = shelfAlloc(page, 30, 10);
  const c = shelfAlloc(page, 30, 9); // même étagère (h 12 ≥ 9, quantum partagé)
  assert.deepEqual([a, b, c], [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 60, y: 0 }]);
  const d = shelfAlloc(page, 30, 10); // 90+30 > 100 ⇒ nouvelle étagère
  assert.deepEqual(d, { x: 0, y: 12 }, 'étagère 1 : y = hauteur quantifiée (10→12)');
  // une hauteur TRÈS différente n'entre pas dans une étagère 2× plus haute
  const e = shelfAlloc(page, 10, 3);
  assert.equal(e.y, 24, 'h 3 (quantum 4) ne réutilise pas l\'étagère h 12 (> 2×)');
});

test('S2 shelf : débordements — plus large que la page, page pleine, exactement plein', () => {
  const page = { w: 64, h: 16, shelves: [] };
  assert.equal(shelfAlloc(page, 65, 8), null, 'plus large que la page');
  assert.equal(shelfAlloc(page, 8, 17), null, 'plus haut que la page');
  assert.deepEqual(shelfAlloc(page, 64, 8), { x: 0, y: 0 }, 'exactement la largeur');
  assert.deepEqual(shelfAlloc(page, 64, 8), { x: 0, y: 8 }, 'seconde étagère pile');
  assert.equal(shelfAlloc(page, 1, 1), null, 'page PLEINE (2×8 = 16) — refus propre');
});

test('S3 shelf : la séquence chart réaliste (chiffres 12-14 px + un label 24 px) tient en 1 page 512', () => {
  const page = { w: 512, h: 512, shelves: [] };
  let placed = 0;
  for (let i = 0; i < 40; i++) if (shelfAlloc(page, 16 + (i % 5), 26)) placed++;
  for (let i = 0; i < 10; i++) if (shelfAlloc(page, 30, 52)) placed++;
  assert.equal(placed, 50, 'les 50 glyphes 2× tiennent largement dans une page');
  for (const s of page.shelves) assert.ok(s.y + s.h <= 512 && s.x <= 512, 'jamais hors page');
});

// ── T6R.c c3 — le PAGER d'atlas (budget + éviction-recyclage LRU, pur) ──────

import { createAtlasPager, MAX_SDF_PAGES, MAX_RGBA_PAGES, ASSET_BYTES_CAP, GLYPH_CACHE_CAP } from './scene-hosts-browser.ts';

const mkPager = (maxSdf = 2, maxRgba = 1, pageSize = 64) => {
  let n = 0;
  const made = [];
  const pager = createAtlasPager({ pageSize, maxSdf, maxRgba, create: (rgba) => { const t = { id: n++, rgba }; made.push(t); return t; } });
  return { pager, made };
};

test('SH-C3-1 : cap de pages + RECYCLAGE LRU — la page la moins servie se vide, recycled est signalé UNE fois, jamais un destroy', () => {
  const { pager, made } = mkPager(2, 1, 64);
  // page 0 : 2 étagères de 32 → pleine avec 2 allocs 64×32
  const a = pager.place(false, 64, 32);
  const b = pager.place(false, 64, 32);
  assert.equal(a.tex.id, 0); assert.equal(b.tex.id, 0);
  assert.equal(a.recycled, null);
  // page 1 (cap 2)
  const c = pager.place(false, 64, 32);
  assert.equal(c.tex.id, 1, 'page neuve sous le cap');
  pager.place(false, 64, 32); // page 1 pleine
  // saturation : le prochain RECYCLE la LRU = page 0 (la page 1 vient d'être servie)
  const e = pager.place(false, 64, 32);
  assert.equal(e.tex.id, 0, 'recyclage EN PLACE de la page LRU (même texture — jamais un destroy)');
  assert.equal(e.recycled, made[0], 'le host est prévenu UNE fois (purge de ses caches)');
  assert.deepEqual({ x: e.x, y: e.y }, { x: 0, y: 0 }, 'les étagères repartent de zéro');
  const f = pager.place(false, 64, 32);
  assert.equal(f.recycled, null, 'la suite remplit la page recyclée SANS re-signal');
  assert.equal(made.length, 2, 'le cap tient : deux textures créées EN TOUT');
  assert.deepEqual(pager.counters(), { sdfPages: 2, rgbaPages: 0, recycles: 1 });
});

test('SH-C3-2 : le CHAUD survit — touch (les hits de cache) protège sa page du recyclage', () => {
  const { pager, made } = mkPager(2, 1, 64);
  pager.place(false, 64, 32); pager.place(false, 64, 32); // page 0 pleine
  pager.place(false, 64, 32); pager.place(false, 64, 32); // page 1 pleine
  pager.touch(made[0]); // la page 0 porte les glyphes CHAUDS (chiffres re-servis du cache)
  const e = pager.place(false, 64, 32);
  assert.equal(e.tex.id, 1, 'c\'est la page 1 (non touchée) qui recycle — le chaud survit');
  assert.equal(e.recycled, made[1]);
});

test('SH-C3-3 : familles SDF/RGBA séparées — caps indépendants, jamais un recyclage croisé', () => {
  const { pager, made } = mkPager(1, 1, 64);
  const s = pager.place(false, 64, 64); // page SDF pleine d'un coup
  const r = pager.place(true, 64, 64);  // page RGBA pleine
  assert.equal(made.length, 2);
  assert.notEqual(s.tex, r.tex);
  const s2 = pager.place(false, 64, 64); // sature SDF : recycle la page SDF, jamais la RGBA
  assert.equal(s2.recycled, s.tex, 'le recyclage reste dans SA famille');
  assert.deepEqual(pager.counters(), { sdfPages: 1, rgbaPages: 1, recycles: 1 });
});

test('SH-C3-4 : un géant (> page) rend null SANS recycler ni créer — la politique clamp-packer inchangée', () => {
  const { pager, made } = mkPager(1, 1, 64);
  pager.place(false, 64, 64); // pleine
  assert.equal(pager.place(false, 65, 8), null, 'plus large que la page');
  assert.equal(pager.place(false, 8, 65), null, 'plus haut');
  assert.equal(pager.counters().recycles, 0, 'JAMAIS un recyclage pour rien (la page pleine reste intacte)');
  assert.equal(made.length, 1);
});

test('SH-C3-5 : les budgets exportés — les pins des caps (8 SDF ≈ 2 Mo + 4 RGBA ≈ 4 Mo, assets 64 Mo)', () => {
  assert.equal(MAX_SDF_PAGES, 8);
  assert.equal(MAX_RGBA_PAGES, 4);
  assert.equal(ASSET_BYTES_CAP, 64 << 20);
});

// ── T6R.c c3 — la GLUE HOST (gap d'adéquation streak-tranche r1-A : purgeRecycled,
// evictAssets, LRU asset, dispose — globals navigateur STUBÉS, patron sonde r1-A) ──

let rasters = 0;
class FakeCtx {
  set font(_) {} set textBaseline(_) {} set fillStyle(_) {}
  measureText() { return { width: 40, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 52, actualBoundingBoxAscent: 24, actualBoundingBoxDescent: 0 }; }
  clearRect() {} fillText() {} drawImage() {}
  getImageData(x, y, w, h) { rasters++; return { data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4) }; }
}
globalThis.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return new FakeCtx(); } };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4 };
function fakeDevice() {
  const made = { textures: [] };
  return {
    made,
    dev: {
      createTexture(d) { const t = { d, destroyed: false, destroy() { this.destroyed = true; } }; made.textures.push(t); return t; },
      queue: { writeTexture() {}, copyExternalImageToTexture() {} },
      importExternalTexture: (d) => ({ __ext: 1, src: d.source }),
    },
  };
}
const bmp = (w, h) => ({ width: w, height: h });
const { createBrowserSceneHosts } = await import('./scene-hosts-browser.ts');

test('SH-C3-6 : purgeRecycled (LE point critique) — les slots de la page recyclée MEURENT, le stale RE-BAKE au lieu de servir des UV écrasées', () => {
  const { dev } = fakeDevice();
  const h = createBrowserSceneHosts(dev, { pageSize: 64 }); // glyphe fake 60×32 ⇒ 2/page × 8 pages SDF = 16, le 17e recycle
  for (let i = 0; i < 16; i++) h.glyph(String.fromCharCode(65 + i), 24);
  assert.equal(h.atlasCounters().pageRecycles, 0, '16 glyphes remplissent PILE la capacité');
  assert.equal(h.atlasCounters().glyphEntries, 16);
  h.glyph('q', 24); // le 17e : recycle la page LRU (glyphes A et B — les plus vieux jamais re-servis)
  const c = h.atlasCounters();
  assert.equal(c.pageRecycles, 1);
  assert.equal(c.glyphEntries, 15, 'les 2 slots de la page recyclée sont PURGÉS (17 − 2 morts)');
  const before = rasters;
  h.glyph('A', 24); // le stale re-demande : il doit RE-BAKER (pré-purge il servirait des UV du contenu de q)
  assert.equal(rasters, before + 1, 'le stale purgé re-rasterise — jamais des UV écrasées');
});

test('SH-C3-7 : assets — LRU au service, éviction par OCTETS du plus vieux, remplacement destroy + comptabilité exacte', () => {
  const side = 2600; // bytes ≈ 36 Mo — deux tiennent presque (72 Mo > 64) : le 2e évince le 1er
  const { dev } = fakeDevice();
  const h = createBrowserSceneHosts(dev, {});
  h.loadAsset('a', bmp(side, side));
  h.loadAsset('b', bmp(side, side));
  assert.equal(h.atlasCounters().assetCount, 1, 'a évincé (72 Mo > 64)');
  assert.ok(h.asset('b') && !h.asset('a'), 'le plus VIEUX part');
  // LRU AU SERVICE (le pin discriminant) : 3 assets ~19 Mo tiennent (57 < 64) ; on SERT
  // le premier ; le 4e (76 > 64) doit évincer le plus vieux NON-SERVI (v) — pas u.
  const { dev: d3 } = fakeDevice();
  const h3 = createBrowserSceneHosts(d3, {});
  const s3 = 1900; // ≈ 19 Mo
  h3.loadAsset('u', bmp(s3, s3));
  h3.loadAsset('v', bmp(s3, s3));
  h3.loadAsset('w', bmp(s3, s3));
  h3.asset('u'); // u servi — protégé du LRU
  h3.loadAsset('x', bmp(s3, s3));
  assert.ok(h3.asset('u'), 'u SERVI survit (asset() ré-insère — le LRU au service)');
  assert.equal(h3.asset('v'), null, 'v (le plus vieux non-servi) évincé');
  assert.ok(h3.asset('w') && h3.asset('x'), 'w et x vivants');
  // remplacement même-clé : destroy + bytes soustraits (jamais un double-compte)
  const { dev: d2, made: m2 } = fakeDevice();
  const h2 = createBrowserSceneHosts(d2, {});
  h2.loadAsset('logo', bmp(256, 256));
  const b1 = h2.atlasCounters().assetBytes;
  h2.loadAsset('logo', bmp(256, 256));
  assert.equal(h2.atlasCounters().assetBytes, b1, 'remplacement : bytes STABLES (prev soustrait — pas de double-compte)');
  const prev = m2.textures.find((t) => String(t.d.label).includes('logo'));
  assert.equal(prev.destroyed, true, 'le remplacement DÉTRUIT l\'ancienne (contrat re-pack au load)');
});

test('SH-C3-8 : un asset unique > budget s\'auto-évince GRACIEUX (comportement consigné — pas de crash, texture au GC)', () => {
  const { dev, made } = fakeDevice();
  const h = createBrowserSceneHosts(dev, {});
  h.loadAsset('huge', bmp(4096, 4096)); // ≈ 89 Mo > 64
  assert.equal(h.atlasCounters().assetCount, 0);
  assert.equal(h.asset('huge'), null);
  assert.equal(h.atlasCounters().assetEvictions, 1, 'compté — jamais silencieux');
  const t = made.textures.find((x) => String(x.d.label).includes('huge'));
  assert.equal(t.destroyed, false, 'l\'éviction ne détruit jamais (GC — la politique draws-steady)');
});

test('SH-C3-9 : dispose — TOUTES les textures détruites (pages du pager + assets), caches vidés', () => {
  const { dev, made } = fakeDevice();
  const h = createBrowserSceneHosts(dev, { pageSize: 64 });
  h.glyph('A', 24); h.glyph('B', 24); h.glyph('C', 24); // 2 pages
  h.loadAsset('logo', bmp(64, 64));
  h.dispose();
  assert.ok(made.textures.length >= 3);
  assert.ok(made.textures.every((t) => t.destroyed), 'dispose EST le canal du destroy');
  assert.equal(h.atlasCounters().glyphEntries + h.atlasCounters().assetCount, 0);
});

test('SH-C3-10 : le cap d\'entrées des caches (GLYPH_CACHE_CAP) — le filet des NULL (LOW scellant-tranche r2 fermé)', () => {
  // les entrées VIVANTES sont bornées ~2×pages par la purge-au-recyclage (sonde r1-A) ;
  // le cap 4096 est le filet des entrées NULL (géants > page — JAMAIS purgées par page,
  // elles s'accumuleraient sans borne : un plan hostile à labels-géants dynamiques).
  const { dev } = fakeDevice();
  const h = createBrowserSceneHosts(dev, { pageSize: 32 }); // le glyphe fake 60×32 est GÉANT partout ⇒ tout run → null caché
  for (let i = 0; i < GLYPH_CACHE_CAP + 50; i++) h.run(`label-${i}`, 24);
  const c = h.atlasCounters();
  assert.equal(c.runEntries, GLYPH_CACHE_CAP, 'le cap tient PILE — jamais une croissance sans borne du heap');
  assert.equal(c.pageRecycles, 0, 'aucune page en jeu (le chemin null pur)');
});
