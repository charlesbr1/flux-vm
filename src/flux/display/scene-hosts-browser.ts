// src/flux/display/scene-hosts-browser.ts — P3-T3.c : les HOSTS navigateur du packer
// (SceneHosts de scene-pack.ts — la prod ; les tests unitaires utilisent des fakes).
//
// · GLYPHES (texte SDF — la décision SOTA T3.b2) : OffscreenCanvas 2D rastérise le
//   CLUSTER à 2× la taille (le rasterizer NATIF de la plateforme — toute fonte que le
//   navigateur sert, webfonts FontFace comprises), edt8 (scene-geom) convertit la
//   couverture ANTIALIASÉE en SDF 8-bit (seeds fractionnaires ⇒ contour sous-pixel),
//   posé dans des PAGES d'atlas R8 par un allocateur SHELF (pur, testé à part) ; le
//   kernel sceneTex (mode 1) rend par smoothstep — net à tout zoom/DPR. Un cluster
//   EMOJI COULEUR (le SDF mono-canal perdrait la couleur) va dans une page RGBA rendue
//   en mode image (0). Cache par (cluster, bucket de taille) — les étiquettes de chart
//   réutilisent ~15 glyphes chauds (chiffres + ponctuation des fmt.*).
// · ASSETS (image/svg par CLÉ — jamais une string SVG inline, ocap §10.6) : un registre
//   clé → texture ALIMENTÉ par l'hôte (loadAsset(key, ImageBitmap)) ; asset() rend null
//   tant que rien n'est chargé (le packer saute, l'hôte re-packe au chargement).
//   Vidéo/animé = l'upgrade zéro-copie consigné (T5 mécanique / T6 politique).
// · TOKENS : palette u32 0xRRGGBBAA (défauts chart : up/down/neutral/accent/grid),
//   surchageable — la POLITIQUE d'allowlist reste T6.
//
// Couche display (T4 — impur : DOM/GPU légaux ici). L'allocateur shelf est exporté PUR.

import { edt8 } from './scene-geom.ts';
import { createSceneVideo } from './scene-video.ts';
import type { SceneVideo, SceneVideoWire, VideoElLike, VideoDeviceLike } from './scene-video.ts';
import type { GlyphSlot, SceneHosts } from './scene-pack.ts';
import { shelfAlloc, createAtlasPager } from '../../chart-3d/webgpu/text/glyph-atlas.ts';
import type { ShelfPage, AtlasPagerOpts, AtlasPlacement } from '../../chart-3d/webgpu/text/glyph-atlas.ts';

// ── §1 / §1bis — SHELF + PAGER : PROMUS au tier moteur (TEXT-UNIFY S-A) ─────
// L'allocateur shelf et le pager LRU (T6R.c c3) vivent désormais dans
// chart-3d/webgpu/text/glyph-atlas.ts (LE module texte de la plateforme — une seule
// source, algorithmes VERBATIM) ; ces re-exports gardent l'API flux et ses tests
// BYTE-identiques. La POLITIQUE d'éviction (budgets, hooks) reste ICI (domaine T6R.c).

export { shelfAlloc, createAtlasPager };
export type { ShelfPage, AtlasPagerOpts, AtlasPlacement };

// ── §2 — les hosts navigateur ───────────────────────────────────────────────

const DEFAULT_PALETTE: Readonly<Record<string, number>> = Object.assign(Object.create(null), {
  up: 0x21a685ff, down: 0xed5454ff, neutral: 0x8899aaff, accent: 0xe6b840ff, grid: 0x3a4150ff,
});

// ── T6R.c c3 — les BUDGETS mémoire des hosts (exportés : pins de tests) ─────
/** pages d'atlas par famille — 8 × 256 Ko (R8 512²) + 4 × 1 Mo (RGBA) = 6 Mo max. */
export const MAX_SDF_PAGES = 8;
export const MAX_RGBA_PAGES = 4;
/** entrées de cache glyph/run (chacun) — le filet des labels DYNAMIQUES (clé par texte). */
export const GLYPH_CACHE_CAP = 4096;
/** budget OCTETS des assets (textures mipées ≈ w·h·4·1,34) — le cap par COMPTE ne
 * bornerait pas la mémoire (64 logos 512² mipés ≈ 90 Mo). LRU jusqu'à repasser sous. */
export const ASSET_BYTES_CAP = 64 << 20;

export interface BrowserSceneHostsOpts {
  /** famille de fonte (défaut : la pile UI du chart). L'hôte charge ses webfonts AVANT
   * (document.fonts.load) — un glyphe baké ne se re-bake pas au chargement tardif. */
  font?: string;
  palette?: Record<string, number>;
  /** taille de page d'atlas (défaut 512 — ~85 glyphes 24px SDF par page R8 de 256 Ko). */
  pageSize?: number;
}

export interface BrowserSceneHosts extends SceneHosts {
  /** publie un asset (clé → bitmap décodé par l'hôte). Remplace silencieusement. */
  loadAsset(key: string, bmp: ImageBitmap): void;
  /** T6R.c c3 — l'observabilité mémoire (patron counters DP4-0) : pages par famille,
   * recyclages d'atlas, tailles de caches, évictions d'assets. ADDITIF (V5 non figé). */
  atlasCounters(): { sdfPages: number; rgbaPages: number; pageRecycles: number; glyphEntries: number; runEntries: number; assetCount: number; assetBytes: number; assetEvictions: number };
  // T5V.b — sources VIDÉO (ruling owner : délégations ICI, le lifecycle vit dans
  // scene-video.ts). MÊME espace de clés que loadAsset ; une clé vidéo PRIME.
  // purge c-r1 finding B : le POSTER traverse la façade (l'e2e n'atteint la prod qu'en
  // .mjs non typé — seule la SIGNATURE ici rend la feature atteignable aux consommateurs).
  loadVideo(key: string, el: HTMLVideoElement, opts?: { poster?: ImageBitmap }): void;
  loadFrames(key: string, src: { w: number; h: number; next(): VideoFrame | null; fps?: number; poster?: ImageBitmap }): void;
  loadAnimated(key: string, data: ArrayBuffer | Blob, type?: string): void;
  /** câblage mount (schedule coalescé + re-feed au video-ready). */
  videoWire(w: SceneVideoWire): void;
  videoCounters(): Readonly<Record<string, number>>;
  /** textures d'atlas vivantes (pour l'instrumentation/dispose). */
  dispose(): void;
}

/** bake d'un cluster → couverture alpha 2× + métriques logiques. EXTRAIT pour rester
 * lisible ; browser-only (OffscreenCanvas). */
function rasterCluster(ctx: OffscreenCanvasRenderingContext2D, cluster: string, px2: number, color: boolean): { alpha: Uint8ClampedArray | null; rgba: ImageData | null; w: number; h: number; dx: number; dy: number; advance: number } {
  const m = ctx.measureText(cluster);
  const left = Math.ceil(m.actualBoundingBoxLeft ?? 0) + 4;
  const right = Math.ceil(m.actualBoundingBoxRight ?? px2) + 4;
  const asc = Math.ceil(m.actualBoundingBoxAscent ?? px2) + 4;
  const desc = Math.ceil(m.actualBoundingBoxDescent ?? 0) + 4;
  const w = Math.max(1, left + right);
  const h = Math.max(1, asc + desc);
  ctx.clearRect(0, 0, w + 2, h + 2);
  ctx.fillText(cluster, left, asc);
  const img = ctx.getImageData(0, 0, w, h);
  if (color) return { alpha: null, rgba: img, w, h, dx: -left, dy: -asc, advance: m.width };
  const a = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) a[i] = img.data[i * 4 + 3];
  return { alpha: a, rgba: null, w, h, dx: -left, dy: -asc, advance: m.width };
}

/** un cluster est-il un émoji COULEUR (page RGBA, mode image) ? Heuristique v1 : tout
 * code point des plans émoji/pictogrammes ou une séquence multi-CP avec VS16/ZWJ. */
function isColorEmoji(cluster: string): boolean {
  if (cluster.includes('‍') || cluster.includes('️')) return true;
  const cp = cluster.codePointAt(0) ?? 0;
  return (cp >= 0x1f000 && cp <= 0x1ffff) || (cp >= 0x2600 && cp <= 0x27bf);
}

export function createBrowserSceneHosts(device: GPUDevice, opts: BrowserSceneHostsOpts = {}): BrowserSceneHosts {
  const font = opts.font ?? "-apple-system, 'Segoe UI', Roboto, sans-serif";
  const palette = Object.assign(Object.create(null) as Record<string, number>, DEFAULT_PALETTE, opts.palette);
  const PAGE = opts.pageSize ?? 512;
  const SDF_RANGE = 8; // px de rampe au bake 2× (≈ 4 px logiques — la plage du smoothstep)

  const canvas = new OffscreenCanvas(256, 256);
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;

  // T6R.c c3 — le budget d'atlas vit au PAGER pur (éviction-recyclage LRU) ; la glue
  // GPU ne fait que créer les textures et purger les caches au recyclage.
  const allTex: GPUTexture[] = []; // pour dispose (le pager ne détruit jamais)
  const pager = createAtlasPager<GPUTexture>({
    pageSize: PAGE, maxSdf: MAX_SDF_PAGES, maxRgba: MAX_RGBA_PAGES,
    create: (rgba) => {
      const tex = device.createTexture({
        size: [PAGE, PAGE], format: rgba ? 'rgba8unorm' : 'r8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        label: rgba ? 'flux-atlas-rgba' : 'flux-atlas-sdf',
      });
      allTex.push(tex);
      return tex;
    },
  });

  const glyphCache = new Map<string, GlyphSlot | null>();
  const sizeBucket = (px: number): number => Math.max(6, Math.min(64, Math.round(px / 2) * 2));
  /** c3 — purge des slots pointant une page RECYCLÉE (des UV d'un contenu écrasé
   * serviraient un glyphe FAUX à jamais) — O(caches), rare (au recyclage seul). */
  const purgeRecycled = (tex: GPUTexture): void => {
    for (const [k, s] of glyphCache) if (s && s.texture === tex) glyphCache.delete(k);
    for (const [k, s] of runCache) if (s && s.texture === tex) runCache.delete(k);
  };
  /** c3 — cap d'entrées (filet : les clés run sont par TEXTE — un flux de labels
   * dynamiques croît sans borne) : LRU vrai (delete+set au hit, ordre de Map). */
  const lruSet = <V>(m: Map<string, V>, k: string, v: V): void => {
    if (m.size >= GLYPH_CACHE_CAP && !m.has(k)) { const first = m.keys().next(); if (!first.done) m.delete(first.value); }
    m.set(k, v);
  };

  const assets = new Map<string, { texture: GPUTexture; w: number; h: number; bytes: number }>();
  let assetBytes = 0;
  let nAssetEvictions = 0;
  /** c3 — éviction LRU par OCTETS au loadAsset : delete SANS destroy immédiat (les
   * draws steady peuvent référencer la texture — le GC JS libère le wrapper ; le
   * remplacement même-clé GARDE son destroy : le contrat « l'hôte re-packe au
   * chargement » couvre CE chemin-là, pas l'éviction). L'ordre de Map = LRU (asset()
   * re-insère au hit). La vidéo vit HORS-éviction (lifecycle scene-video). */
  const evictAssets = (): void => {
    for (const [k, a] of assets) {
      if (assetBytes <= ASSET_BYTES_CAP) break;
      assets.delete(k);
      assetBytes -= a.bytes;
      nAssetEvictions++;
    }
  };
  // T5V.b — le sous-module vidéo (sources/lifecycle/rVFC/fallback — scene-video.ts) ;
  // le device GPU réel satisfait VideoDeviceLike structurellement.
  const video: SceneVideo = createSceneVideo(device as unknown as VideoDeviceLike);

  const bake = (text: string, bucket: number): GlyphSlot | null => {
    const color = isColorEmoji(text) || /\p{Extended_Pictographic}/u.test(text);
    const px2 = bucket * 2; // bake 2× — le SDF absorbe zoom/DPR
    ctx.font = `${px2}px ${font}`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#fff';
    const r = rasterCluster(ctx, text, px2, color);
    const at = pager.place(color, r.w, r.h);
    if (!at) return null;
    if (at.recycled) purgeRecycled(at.recycled); // c3 — les slots de la page recyclée meurent AVANT que ses octets soient réécrits
    if (color && r.rgba) {
      device.queue.writeTexture({ texture: at.tex, origin: [at.x, at.y] }, r.rgba.data, { bytesPerRow: r.w * 4 }, { width: r.w, height: r.h });
    } else if (r.alpha) {
      const sdf = edt8(r.alpha, r.w, r.h, SDF_RANGE);
      device.queue.writeTexture({ texture: at.tex, origin: [at.x, at.y] }, sdf, { bytesPerRow: r.w }, { width: r.w, height: r.h });
    }
    const k = bucket / px2;
    return {
      u0: at.x / PAGE, v0: at.y / PAGE, u1: (at.x + r.w) / PAGE, v1: (at.y + r.h) / PAGE,
      w: r.w * k, h: r.h * k, dx: r.dx * k, dy: r.dy * k, advance: r.advance * k,
      texture: at.tex, sdf: color ? 0 : 1,
    };
  };
  const runCache = new Map<string, GlyphSlot | null>();

  return {
    run(text, sizePx) {
      // shaping NATIF du run entier (kerning/ligatures/écritures complexes) — un slot
      // par (texte, bucket) ; c3 : cap LRU (les labels DYNAMIQUES ne tiennent pas).
      const bucket = sizeBucket(sizePx);
      const key = `${bucket}:${text}`;
      const hit = runCache.get(key);
      if (hit !== undefined) {
        if (hit) { pager.touch(hit.texture as GPUTexture); runCache.delete(key); runCache.set(key, hit); } // LRU : le chaud reste protégé (pager + cache) — cast : les slots du host portent SES textures (opaque au core)
        return hit;
      }
      const slot = bake(text, bucket);
      lruSet(runCache, key, slot);
      return slot;
    },
    glyph(cluster, sizePx) {
      const bucket = sizeBucket(sizePx);
      const key = `${bucket}:${cluster}`;
      const hit = glyphCache.get(key);
      if (hit !== undefined) {
        if (hit) { pager.touch(hit.texture as GPUTexture); glyphCache.delete(key); glyphCache.set(key, hit); }
        return hit;
      }
      const slot = bake(cluster, bucket);
      lruSet(glyphCache, key, slot);
      return slot;
    },
    asset(key) {
      const v = video.asset(key);   // T5V.b — une clé VIDÉO prime (collision consignée : la vidéo gagne)
      if (v) return v;
      const a = assets.get(key);
      if (!a) return null;
      assets.delete(key); assets.set(key, a); // c3 — LRU : le servi se protège de l'éviction
      return a;
    },
    extFrame(key) { return video.extFrame(key); },
    loadVideo(key, el, opts) { video.loadVideo(key, el as unknown as VideoElLike, opts); },   // purge c-r1 B : le 3e argument (poster) FORWARDÉ — il était avalé
    loadFrames(key, src) { video.loadFrames(key, src); },
    loadAnimated(key, data, type) { video.loadAnimated(key, data, type); },
    videoWire(w) { video.wire(w); },
    videoCounters() { return video.counters(); },
    token(name) { return palette[name] ?? palette.neutral; },
    loadAsset(key, bmp) {
      // chaîne de MIPS (qualité en minification — un logo 512px posé à 24px sans mips
      // scintille) : demi-taille par niveau via OffscreenCanvas (filtrage bilinéaire du
      // navigateur ≈ box — la qualité standard), copyExternalImageToTexture par niveau.
      const levels = 32 - Math.clz32(Math.max(1, Math.max(bmp.width, bmp.height))); // log2 ENTIER (clz32 — déterministe, zéro libm) : 1+floor(log2(d))
      const tex = device.createTexture({
        size: [bmp.width, bmp.height], format: 'rgba8unorm', mipLevelCount: levels,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        label: `flux-asset:${key}`,
      });
      device.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex }, { width: bmp.width, height: bmp.height });
      let src: ImageBitmap | OffscreenCanvas = bmp;
      let w = bmp.width, h = bmp.height;
      for (let level = 1; level < levels; level++) {
        const w2 = Math.max(1, w >> 1), h2 = Math.max(1, h >> 1);
        const cv = new OffscreenCanvas(w2, h2);
        const c2 = cv.getContext('2d') as OffscreenCanvasRenderingContext2D;
        c2.drawImage(src, 0, 0, w2, h2);
        device.queue.copyExternalImageToTexture({ source: cv }, { texture: tex, mipLevel: level }, { width: w2, height: h2 });
        src = cv; w = w2; h = h2;
      }
      const prev = assets.get(key);
      if (prev) { prev.texture.destroy(); assetBytes -= prev.bytes; } // remplacement : destroy gardé (contrat re-pack au load)
      const bytes = Math.ceil(bmp.width * bmp.height * 4 * 4 / 3); // mips ≈ ×4/3
      assets.set(key, { texture: tex, w: bmp.width, h: bmp.height, bytes });
      assetBytes += bytes;
      evictAssets(); // c3 — le budget octets s'applique au chargement (jamais au service)
    },
    atlasCounters() {
      const pc = pager.counters();
      return {
        sdfPages: pc.sdfPages, rgbaPages: pc.rgbaPages, pageRecycles: pc.recycles,
        glyphEntries: glyphCache.size, runEntries: runCache.size,
        assetCount: assets.size, assetBytes, assetEvictions: nAssetEvictions,
      };
    },
    dispose() {
      video.dispose();   // T5V.b — rVFC/timers/textures/VideoFrames éteints (0 battement résiduel)
      for (const t of allTex) t.destroy(); // c3 — dispose EST le canal légitime du destroy (plus de draws après)
      allTex.length = 0;
      for (const a of assets.values()) a.texture.destroy();
      assets.clear();
      assetBytes = 0;
      glyphCache.clear();
      runCache.clear();
    },
  };
}
