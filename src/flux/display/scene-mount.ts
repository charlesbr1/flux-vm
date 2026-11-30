// src/flux/display/scene-mount.ts — P3-T3.c-ii : le MONTAGE de l'overlay scène sur le
// chart RÉEL (la couture chartView overlay: — canal sanctionné CANVAS→pane, §4.3).
//
// ZÉRO changement côté chart : la vue vient de la surface privilégiée EXISTANTE
// (internalOf(api).chartCoords() — le contexte que les overlays chrome #90 consomment
// déjà) + des transforms PURS T0 (barToX/priceToY/makePriceToY, chart-render) ; les
// rafraîchissements viennent du bus du chart ('rendered' + 'viewportChange'). flux (T4)
// importe chart-render (T0) et internal-registry (précédent flux-chart-wiring) — jamais
// un edge montant.
//
// Le canvas est TRANSPARENT, pointer-events:none, posé sur le SVG du chart (le patron
// du chart 3D lui-même : clear α=0, « the 2D SVG shows through ») ; le renderer est le
// createGpuShared/createCanvasRenderer T2 (arènes DP-4, pipelines scène T3.b) ; les
// hosts navigateur (atlas SDF/assets) et l'overlay runtime (politique upload skip)
// viennent de T3.c-i.
//
// ÉCHELLE Y : linéaire = affine EXACTE (sy·v+ty — le fast-path data-space du packer,
// pan/zoom sans repack) ; LOG = affine FAUSSE ⇒ le mount la DÉTECTE par sonde (un 3e
// point hors de l'affine des 2 premiers) et fournit view.yProject = makePriceToY(c)
// (projecteur exact, tout packe en px — la classification du packer suit). La sonde est
// mode-agnostique : aucun import du knob global de scale.
//
// Dégradés TOTAUX (jamais un throw au chart) : WebGPU absent → mount null ; coords
// null (pré-render/blanked) → frame sautée ; plan null → rien.

import { createGpuShared, createCanvasRenderer } from '../../chart-3d/webgpu/renderer.ts';
import { createSurface } from '../../chart-3d/webgpu/surface.ts';
import { makeCamera } from '../../chart-3d/camera.ts';
import { PANE_INSET } from '../../chart-3d/mode3d-core.ts';
import { internalOf } from '../../chart/internal-registry.ts';
import { barToX, priceToY, makePriceToY } from '../../chart-render/chart-coords.ts';
import type { ChartCoords } from '../../chart-render/chart-coords.ts';
import { createBrowserSceneHosts } from './scene-hosts-browser.ts';
import type { BrowserSceneHosts } from './scene-hosts-browser.ts';
import { createFluxSceneOverlay } from './scene-overlay.ts';
import type { FluxSceneOverlay } from './scene-overlay.ts';
import { wireSceneInput } from './scene-events.ts';
import type { InputTargetLike } from './scene-events.ts';
import type { SceneViewBox } from './scene-pack.ts';
import type { ScenePlan, YAxisScale } from '../lang/draw.ts';
import type { FeedCol } from './draw-list.ts';

/** T7.b b3b — une sous-pane publiée par l'hôte (get3DPaneInfo → PaneRenderInfo). */
type PaneInfo = { key: string; top: number; h: number; vMin: number | null; vMax: number | null; paneScale: string };

/** T7.b b3b — matche l'ÉCHELLE d'un coord (déduite du kind, present.ts) à une sous-pane
 * physique. CONSERVATEUR v1 : fixed → bande EXACTE [lo,hi] (rsi[0,100]→pane RSI) ; sym0 →
 * pane à échelle 'auto-absmax' (centrée zéro : cci) ; around1/auto/zero-max → pas de match
 * propre au chart ⇒ null (skip, T6R.a). 1er-match ; ambiguïté doublon-échelle documentée
 * (deux panes [0,100] ⇒ la 1ʳᵉ). Gardes buildPaneViewport (overlay-geom-provider). */
function matchPane(scale: YAxisScale, panes: readonly PaneInfo[]): PaneInfo | null {
  for (const p of panes) {
    if (p.vMin === null || p.vMax === null) continue; // ribbon (catégoriel) — pas de bande de valeur
    if (!(p.vMax > p.vMin) || !(p.h - 2 * PANE_INSET > 0) || !Number.isFinite(p.top)) continue; // gardes de projection
    if (scale.t === 'fixed') { if (p.vMin === scale.lo && p.vMax === scale.hi) return p; }
    else if (scale.t === 'sym0') { if (p.paneScale === 'auto-absmax') return p; }
    // around1/auto/zero-max : aucune correspondance de chart fiable en v1 → null
  }
  return null;
}

/** T7.b b3b — le clip ÉTENDU : le rect prix, prolongé vers le bas jusqu'au bas de la
 * sous-pane la plus basse (union bbox). Appliqué SEULEMENT si la scène a un coord sous-pane
 * (sinon le clip prix EXACT — prix-seul byte-identique). x/y/w = ceux du plot. */
export function subPaneClip(rect: { x: number; y: number; w: number; h: number }, panes: readonly PaneInfo[]): { x: number; y: number; w: number; h: number } {
  let bottom = rect.y + rect.h;
  for (const p of panes) { const b = p.top + p.h; if (Number.isFinite(b) && b > bottom) bottom = b; }
  return { x: rect.x, y: rect.y, w: rect.w, h: bottom - rect.y };
}

/** T7.b b3b — le projecteur de sous-pane : résout la pane (mémoïsée par échelle, 1×/frame),
 * projette y(v) = top+4+((vMax−v)/(vMax−vMin))·(h−8) borné [top−2h, top+3h] (≡ le yOf hôte
 * peint, overlay-geom-provider). null si aucune pane ne matche ⇒ le coord SKIPPE (T6R.a). */
function makeYPane(panes: readonly PaneInfo[]): (v: number, scale: YAxisScale) => number | null {
  const memo = new Map<string, PaneInfo | null>();
  return (v, scale) => {
    const key = scale.t === 'fixed' ? `f:${scale.lo}:${scale.hi}` : scale.t;
    let p = memo.get(key);
    if (p === undefined) { p = matchPane(scale, panes); memo.set(key, p); }
    if (!p || p.vMin === null || p.vMax === null) return null;
    const usable = p.h - 2 * PANE_INSET;
    const y = p.top + PANE_INSET + ((p.vMax - v) / (p.vMax - p.vMin)) * usable;
    const yLo = p.top - 2 * p.h, yHi = p.top + 3 * p.h;
    const cl = y < yLo ? yLo : (y > yHi ? yHi : y);
    return Number.isFinite(cl) ? cl : null;
  };
}

export interface FluxSceneMount {
  /** (re)charge le plan + les colonnes feed (f64 maîtres ou f32/u32 display). */
  setPlan(plan: ScenePlan | null, feeds: readonly FeedCol[], n: number): void;
  advance(feeds: readonly FeedCol[], n2: number): void;
  /** LE point d'entrée du hook onSceneRun : même plan ⇒ re-matérialise (cfg/données
   * changées) ; plan neuf ⇒ recompile — setPlan gère l'identité. */
  feed(plan: ScenePlan, feeds: readonly FeedCol[], n: number): void;
  /** planifie une frame (le mount s'auto-planifie déjà sur rendered/viewportChange). */
  schedule(): void;
  hosts: BrowserSceneHosts;
  dispose(): void;
}

/** la vue du pane depuis le contexte chrome-overlay du chart (null = pas prêt). Exportée pour le test (pur).
 *
 * T7.b b3 — `axes` câble le substrat multi-échelle §4.5 dans la vue :
 *   • volBand (indicators-host.volumeBand) → closure `yVol` (projette dans la bande volume) ;
 *   • panes  (get3DPaneInfo → PaneRenderInfo) → closure `yPane(v,scale)` (matchPane + affine) ;
 *   • yAxisFp = fingerprint des domaines non-prix (maxV + bornes de panes) — lu par le repack
 *     gate de l'overlay pour re-projeter les coords vol/pane pixel-bakés quand la bande bouge
 *     SANS que la vue prix (sy/ty) change (la classe staleness du r1 b3, miroir du fix LOG-pan).
 * `axes` absent ou vide ⇒ ni yVol ni yPane ⇒ le RENDU reste byte-identique au chemin prix. */
export function viewFrom(c: ChartCoords, svgW: number, axes?: { volBand?: { maxV: number; volBottom: number; volH: number } | null; panes?: readonly PaneInfo[] }): SceneViewBox | null {
  if (!(svgW > 0) || !(c.slot > 0)) return null;
  // T7.b b3a — projecteur de l'axe VOLUME (§4.5) : la bande hôte 0→maxV (22% bas du plot),
  // y(v) = volBottom − min((v/maxV)·volH, chartH·2) [≡ le yOf peint, indicators-host]. ABSENT
  // (aucun indicateur volume ce frame ou maxV≤0) ⇒ les coords d'axe volume skippent (T6R.a).
  const vb = axes?.volBand;
  const yVol = vb && vb.maxV > 0
    ? (v: number): number | null => { const y = vb.volBottom - Math.min((v / vb.maxV) * vb.volH, c.chartH * 2); return Number.isFinite(y) ? y : null; }
    : undefined;
  // T7.b b3b — projecteur des SOUS-PANES (osc/ratio, §4.5) : matche l'échelle du coord à une
  // pane hôte (get3DPaneInfo) ; absent/non-matché ⇒ skip. Le clip est étendu par la frame.
  const yPane = axes?.panes && axes.panes.length ? makeYPane(axes.panes) : undefined;
  // T7.b b3 (purge A-r1) — FINGERPRINT du domaine des axes NON-PRIX : maxV (volume) + bande/rect
  // de chaque sous-pane. Un coord vol/pane est PIXEL-BAKÉ au pack ; le repack gate (overlay) le
  // compare POUR une scène qui utilise ces axes — sinon la bande peut changer (tick intra-barre
  // qui monte maxV, ou pane auto-échelle) SANS que viewEq (prix seul : sx/tx/sy/ty/rect) le voie,
  // et le coord resterait PÉRIMÉ (MÊME classe que le pan-log, ruling owner = FIX). yVol dérive
  // volBottom/volH de rect (déjà comparé) : seul maxV manque ; yPane est entièrement hors-rect.
  let yAxisFp = vb && vb.maxV > 0 ? vb.maxV : 0;
  if (axes?.panes) for (const p of axes.panes) if (p.vMin !== null && p.vMax !== null) yAxisFp += p.top * 1.1 + p.h * 2.3 + p.vMin * 3.7 + p.vMax * 5.9;
  if (!Number.isFinite(yAxisFp)) yAxisFp = 0; // A2-r2 défense : une pane non-finie (inatteignable — H fini ⇒ top/h finis) donnerait NaN ⇒ repack chaque frame ; 0 = valeur STABLE (le coord skippe via matchPane de toute façon)
  const sx = barToX(c, 1) - barToX(c, 0);
  const tx = barToX(c, 0);
  const y0 = priceToY(c, 0);
  const y1 = priceToY(c, 1);
  const sy = y1 - y0;
  // sonde d'affinité : un 3e point qui dévie ⇒ échelle non-linéaire (LOG) ⇒ projecteur exact
  const probe = priceToY(c, 2);
  const affine = Number.isFinite(y0) && Number.isFinite(sy) && Math.abs(probe - (y0 + 2 * sy)) < 1e-6;
  const margin = 8; // barres de marge (le pan proche re-sert le pack)
  return {
    i0: Math.max(0, Math.floor(c.viewStart) - margin),
    i1: Math.ceil(c.viewEnd) + margin,
    sx, tx,
    // LOG : sy/ty sont INERTES au vp (le packer route TOUT en px — P11) ⇒ ils portent
    // le FINGERPRINT du domaine y (priceMax/priceMin), que viewEq compare déjà — sans
    // quoi un pan/zoom VERTICAL en log ne changeait AUCUN champ comparé (yProject
    // seul bougeait) → zéro repack → marques à y périmé (r7 T4.c, ruling owner).
    sy: affine ? sy : c.priceMax,
    ty: affine ? y0 : c.priceMin,
    rect: { x: c.padX, y: c.padT, w: Math.max(0, svgW - c.padX - c.padR), h: c.chartH },
    ...(affine ? {} : { yProject: makePriceToY(c) }),
    ...(yVol ? { yVol } : {}), // T7.b b3a — absent ⇒ pas de yVol (le RENDU reste byte-identique : yVol/yPane
    ...(yPane ? { yPane } : {}), // T7.b b3b — inertes au pack, yAxisFp ignoré par viewEq — l'OBJET box porte yAxisFp:0, B2-r2)
    yAxisFp, // T7.b b3 purge A-r1 — le fingerprint du domaine non-prix (lu par le repack gate, PAS par viewEq)
  };
}

/** monte l'overlay scène flux sur un chart vivant. `chartApi` = l'api createChart de la
 * page (internalOf y résout chartCoords) ; `events` = le bus du chart (subscribe →
 * unsubscribe). Rend null si WebGPU est indisponible (dégradé propre — zéro overlay). */
export async function mountFluxSceneOverlay(opts: {
  chartApi: object;
  /** optionnel : le SVG cible — sinon résolu LAZY depuis chartCoords().svg au premier
   * frame (le panel n'a que le bridge window.ChartPage ; le canvas se pose alors). */
  svg?: SVGSVGElement;
  events?: { subscribe(event: string, cb: () => void): () => void };
  font?: string;
  palette?: Record<string, number>;
}): Promise<FluxSceneMount | null> {
  const gpu = (navigator as { gpu?: GPU }).gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter().catch(() => null);
  if (!adapter) return null;
  const device = await adapter.requestDevice().catch(() => null);
  if (!device) return null;

  // ── le canvas overlay (le patron du canvas 3D : transparent, au-dessus du SVG) ──
  const canvas = document.createElement('canvas');
  canvas.className = 'flux-scene-overlay';
  canvas.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3;';
  let svgEl: SVGSVGElement | null = opts.svg ?? null;
  let surface: ReturnType<typeof createSurface> = null;
  let unwireInput: (() => void) | null = null;
  const format = gpu.getPreferredCanvasFormat();
  const attach = (svg: SVGSVGElement): boolean => {
    const parent = svg.parentElement;
    if (!parent) return false;
    parent.appendChild(canvas);
    // LA fabrique de surface expédiée (surface.ts — contrat RenderSurface COMPLET :
    // targetSize/ensure/releaseMsaa, clear transparent ; l'e2e a mordu la réplique
    // partielle : targetSize manquait) — releaseMsaa() = single-sample flat1x.
    surface = createSurface(canvas, device, format);
    if (!surface) { canvas.remove(); return false; }
    surface.releaseMsaa();
    svgEl = svg;
    // T4.a — la couture d'ENTRÉE : listeners sur le conteneur du chart (le canvas est
    // pointer-events:none ; clientX/Y sont déjà des px LOGIQUES CSS = le repère de
    // viewFrom — aucun ÷DPR). Le down en phase CAPTURE claime (stopPropagation) SEULEMENT
    // un drag armé sur une instance pickable — le pan/zoom du chart reste intact sinon.
    const rt = overlay.input();
    unwireInput = wireSceneInput(
      parent as unknown as InputTargetLike,
      window as unknown as InputTargetLike,
      (cx, cy) => {
        const s = svgEl;
        if (!s) return null;
        const r = s.getBoundingClientRect();
        return { x: cx - r.left, y: cy - r.top };
      },
      {
        down: (x, y) => rt.pointerDown(x, y),
        move: (x, y) => rt.pointerMove(x, y),
        up: (x, y) => rt.pointerUp(x, y),
        cancel: () => rt.pointerCancel(),
        leave: () => rt.pointerLeave(),
        wheel: (x, y, dy) => rt.wheel(x, y, dy),
      },
      schedule,
    );
    return true;
  };
  const sizeUp = (): void => {
    if (!svgEl) return;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const w = Math.max(1, Math.round(svgEl.clientWidth * dpr));
    const h = Math.max(1, Math.round(svgEl.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  };
  // le renderer se construit LAZY avec la surface (fabrique au premier attach)
  let shared: ReturnType<typeof createGpuShared> | null = null;
  let renderer: ReturnType<typeof createCanvasRenderer> | null = null;
  const ensureRenderer = (): boolean => {
    if (renderer) return true;
    if (!surface) return false;
    shared = createGpuShared(device, surface as never);
    renderer = createCanvasRenderer(shared, surface as never);
    return true;
  };
  const hosts = createBrowserSceneHosts(device, { font: opts.font, palette: opts.palette });
  const overlay: FluxSceneOverlay = createFluxSceneOverlay(hosts);
  // T5V.b — rétention du dernier feed : une source vidéo qui devient PRÊTE (dimensions
  // connues) re-feed le MÊME plan ⇒ re-matérialisation + repack (asset() ne rend plus
  // null, le draw ext apparaît) — le patron « l'hôte re-packe au chargement ».
  let last: { plan: ScenePlan; feeds: readonly FeedCol[]; n: number } | null = null;

  let raf = 0;
  let disposed = false;
  const frame = (ts = 0): void => {
    raf = 0;
    if (disposed) return;
    let c: ReturnType<NonNullable<ReturnType<typeof internalOf>['chartCoords']>> | null = null;
    try { c = internalOf(opts.chartApi).chartCoords?.() ?? null; } catch { c = null; }
    if (!c) return; // pré-render/blanked : frame sautée (le prochain rendered re-planifie)
    if (!svgEl || !surface) { if (!attach(c.svg)) return; } // montage LAZY au premier frame
    if (!svgEl || !surface || !ensureRenderer() || !renderer) return;
    sizeUp();
    // T7.b b3a — la bande volume du dernier render (miroir de chartCoords : lecture hôte
    // tolérante, un chart sans indicateur volume rend null ⇒ pas de projecteur yVol).
    let volBand: { maxV: number; volBottom: number; volH: number } | null = null;
    let panes: PaneInfo[] = []; // T7.b b3b — les sous-panes du chart (get3DPaneInfo)
    try { const I = internalOf(opts.chartApi); volBand = I.volumeBand?.() ?? null; panes = (I.get3DPaneInfo?.() as PaneInfo[]) ?? []; } catch { volBand = null; panes = []; }
    const view = viewFrom(c, svgEl.clientWidth, { volBand, panes });
    if (!view) return;
    const cam = makeCamera({ cw: svgEl.clientWidth, ch: svgEl.clientHeight, padX: 0, padR: 0, padT: 0, chartH: svgEl.clientHeight, betaDeg: 0, yawDeg: 0 });
    const dpr = canvas.width / Math.max(1, svgEl.clientWidth);
    // la machine d'événements se résout sur la frame AFFICHÉE (T4.a) puis applique
    // ses actions (T4.b) — l'horloge = le timestamp rAF (présentation pure) ; si
    // l'état de présentation a changé, il faut une frame de plus (TTL/cadences) :
    // re-planifiée ICI tant que des éphémères/effets vivent (discipline d'énergie
    // complète = T4.c ; un chart au repos sans éphémère reste à zéro frame)
    overlay.processInput(ts);
    renderer.beginFrame();
    // T7.b b3b — clip prix par défaut (byte-identique) ; ÉTENDU sous le plot (union avec
    // les sous-panes) ssi la scène a un coord d'axe sous-pane — sinon il serait clippé.
    const clip = overlay.usesSubPane() && panes.length ? subPaneClip(view.rect, panes) : view.rect;
    renderer.setClip({ x: Math.round(clip.x * dpr), y: Math.round(clip.y * dpr), w: Math.round(clip.w * dpr), h: Math.round(clip.h * dpr) });
    overlay.render(renderer, cam, view);
    renderer.endFrame();
    // T4.c — DISCIPLINE D'ÉNERGIE : la boucle rAF ne s'auto-entretient QUE si quelque
    // chose doit vivre sans input (TTL wall, effet, rate, every-ms) — un chart au repos
    // reste à ZÉRO frame (exactement T3) ; l'expiry d'un flash se peint tout seul.
    if (overlay.needsFrames()) schedule();
  };
  const schedule = (): void => { if (!raf && !disposed) raf = requestAnimationFrame(frame); };
  // T5V.b — câblage vidéo : les battements de source (rVFC/timers) planifient par LE
  // schedule coalescé (discipline T4.c intacte — no-op si une rAF est déjà pendante) ;
  // le video-ready re-feed le dernier plan retenu.
  hosts.videoWire({
    schedule,
    onReady: () => { if (last) overlay.setPlan(last.plan, last.feeds, last.n); schedule(); },
  });
  // attach EXPLICITE (opts.svg) — APRÈS overlay/schedule (la couture d'entrée les capture) ;
  // le chemin lazy (attach au premier frame) passait déjà après par construction.
  if (svgEl && !attach(svgEl)) { device.destroy(); return null; }
  if (svgEl) sizeUp();
  const unsubs: Array<() => void> = [];
  if (opts.events?.subscribe) {
    for (const ev of ['rendered', 'viewportChange']) {
      try { unsubs.push(opts.events.subscribe(ev, schedule)); } catch { /* bus partiel : dégradé */ }
    }
  }
  const onResize = (): void => schedule();
  window.addEventListener('resize', onResize);

  return {
    setPlan(plan, feeds, n) { last = plan ? { plan, feeds, n } : null; overlay.setPlan(plan, feeds, n); schedule(); },
    advance(feeds, n2) { if (last) { last = { plan: last.plan, feeds, n: n2 }; } overlay.advance(feeds, n2); schedule(); },
    feed(plan, feeds, n) { last = { plan, feeds, n }; overlay.setPlan(plan, feeds, n); schedule(); },
    schedule,
    hosts,
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      for (const u of unsubs) { try { u(); } catch { /* idempotent */ } }
      window.removeEventListener('resize', onResize);
      if (unwireInput) { unwireInput(); unwireInput = null; } // 0-listener (pin)
      overlay.dispose();
      hosts.dispose();
      renderer?.dispose();
      shared?.dispose();
      surface?.dispose();
      canvas.remove();
      device.destroy();
    },
  };
}
