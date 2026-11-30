// src/flux/display/scene-video.ts — T5V.b : le module hôte VIDÉO (sources/lifecycle)
// de la scène flux (brief V5 — DESIGN-flux-scene-video.md §3).
//
// TROIS genres de source, UNE clé d'asset (la directive ④ — aucune grammaire neuve) :
// · 'video'  — HTMLVideoElement : le chemin ZÉRO-COPIE (importExternalTexture par
//   frame → kernel sceneTexExt), cadencé requestVideoFrameCallback ;
// · 'frames' — générateur de VideoFrame SYNTHÉTIQUE (l'e2e déterministe T5V.c ; aussi
//   zéro-copie), cadencé par timer fps ;
// · 'animated' — GIF/APNG/WebP via ImageDecoder : le chemin COPY TOUJOURS (la lettre
//   V5 : « FALLBACK copyExternalImageToTexture → ImageDecoder »), décodé À LA DEMANDE
//   frame par frame (mémoire bornée — jamais un GIF entier décodé), avancé aux durées.
//
// LIFECYCLE (ruling owner ③ — muted+loop, pause si invisible, repos = 0 rAF) :
// le gating est LOGIQUE PUR, par battements (zéro horloge) — chaque battement de
// source (rVFC / timer) compte `idle` si personne n'a consommé depuis le précédent ;
// `extFrame(clé)` est LE signal d'usage UNIVERSEL (appelé par l'overlay pour TOUT
// draw ext, chemin zéro-copie OU copy) : il remet idle à zéro et RÉVEILLE une source
// pausée (play() + re-arm). idle ≥ IDLE_TICKS ⇒ pause() + AUCUN re-arm — plus aucun
// battement, plus aucun schedule : le repos est total. La grâce initiale (avant le
// tout premier usage) est plus longue — le temps que le plan re-packe au onReady.
//
// DÉGRADÉ TOTAL (jamais un crash au paint) : élément en erreur ⇒ source morte
// (asset() null, le packer saute) ; importExternalTexture absent/jette ⇒ bascule
// copy silencieuse + compteur ; ImageDecoder absent ⇒ loadAnimated no-op compté ;
// decode rejeté ⇒ frame gelée + compteur. Chaque marche descend d'un cran.
//
// TESTABILITÉ (node, zéro DOM) : types STRUCTURELS locaux (VideoElLike/DeviceLike/
// FrameLike) + INJECTION des timers et du constructeur ImageDecoder — les tests
// pilotent les battements à la main, déterministes sans vrais timers.
//
// Couche display (T4 — impur : DOM/GPU légaux ici). Le renderer reste aveugle
// (il reçoit la GPUExternalTexture en objet neutre) ; la politique assets/eviction
// appartient à T6R.c (contrat V5) — la fallbackTex est un asset ÉVINÇABLE re-créable
// (lazy), les textures externes sont hors-eviction par nature.

// ── types structurels (fakes triviaux en test — jamais de dépendance lib DOM dure) ──

export interface VideoElLike {
  videoWidth: number; videoHeight: number; paused: boolean;
  muted: boolean; loop: boolean;
  /** HTMLMediaElement.readyState (0..4) — optionnel structurel : un fake sans le champ
   * est réputé avoir une frame dès que dimensionné (le modèle historique des tests). */
  readyState?: number;
  play(): Promise<void> | void; pause(): void;
  addEventListener(t: string, cb: () => void, o?: unknown): void;
  removeEventListener(t: string, cb: () => void): void;
  requestVideoFrameCallback?(cb: () => void): number;
  cancelVideoFrameCallback?(id: number): void;
}
export interface FrameLike { displayWidth?: number; displayHeight?: number; duration?: number | null; close?(): void }
interface TexLike { destroy?(): void }
export interface VideoDeviceLike {
  importExternalTexture?(d: { source: unknown }): unknown;
  createTexture(d: unknown): TexLike;
  queue: { copyExternalImageToTexture(src: unknown, dst: unknown, size: unknown): void };
}
export interface SceneVideoTimers { set(fn: () => void, ms: number): unknown; clear(id: unknown): void }
export interface SceneVideoWire { schedule(): void; onReady(key: string): void }
interface DecoderLike {
  tracks: { ready: Promise<unknown>; selectedTrack?: { frameCount?: number } | null };
  decode(o: { frameIndex: number }): Promise<{ image: FrameLike }>;
  close?(): void;
}

export interface SceneVideoOpts {
  timers?: SceneVideoTimers;
  /** injection test — défaut globalThis.ImageDecoder (absent ⇒ loadAnimated no-op compté). */
  ImageDecoderCtor?: new (o: { data: unknown; type: string }) => DecoderLike;
}

// battements consécutifs sans consommation ⇒ pause/stop (2 = la frame de trop + la marge)
const IDLE_TICKS = 2;
// grâce AVANT le premier usage (le temps du onReady → re-feed → pack → render)
const IDLE_GRACE = 10;
// usages de texture WebGPU (valeurs spec, stables — pas de global GPUTextureUsage en node)
const USAGE_COPY_DST = 0x02, USAGE_TEXTURE_BINDING = 0x04, USAGE_RENDER_ATTACHMENT = 0x10;
const FALLBACK_USAGE = USAGE_TEXTURE_BINDING | USAGE_COPY_DST | USAGE_RENDER_ATTACHMENT;

interface SrcBase {
  key: string;
  ready: boolean; readySent: boolean; dead: boolean;
  w: number; h: number;
  /** le chemin importExternalTexture est vivant ('animated' : false PAR DESIGN — lettre V5 copy). */
  extOk: boolean;
  used: boolean; everUsed: boolean; idle: number;
  fallbackTex: TexLike | null;
}
interface VideoSrc extends SrcBase { kind: 'video'; el: VideoElLike; rvfcId: number | null; pollTimer: unknown | null; onMeta: (() => void) | null; onErr: (() => void) | null }
interface FramesSrc extends SrcBase { kind: 'frames'; next(): FrameLike | null; fps: number; cur: FrameLike | null; timer: unknown | null }
interface AnimSrc extends SrcBase { kind: 'animated'; dec: DecoderLike; frameCount: number; index: number; timer: unknown | null; decoding: boolean }
type Src = VideoSrc | FramesSrc | AnimSrc;

export interface SceneVideo {
  /** T5V.c — opts.poster : image fixe copiée dans la fallbackTex DÈS le chargement (le
   * quad s'affiche au poster via la branche fallback ; la bascule poster→vidéo est
   * GRATUITE : l'externe PRIME dès la 1re frame — le pin O4). Convention : un poster
   * aux dims de la source ; plus petit = coin haut-gauche (reste transparent) ; dims
   * VIDÉO divergentes au metadata ⇒ re-cadrage notifié (1 frame de vide possible). */
  loadVideo(key: string, el: VideoElLike, opts?: { poster?: FrameLike & { width?: number; height?: number } }): void;
  loadFrames(key: string, src: { w: number; h: number; next(): FrameLike | null; fps?: number; poster?: FrameLike & { width?: number; height?: number } }): void;
  loadAnimated(key: string, data: unknown, type?: string): void;
  /** métadonnées d'asset pour le packer (null = pas prêt/mort — le packer saute).
   * texture = la fallbackTex résidente (copy-path) ou null (pur zéro-copie). */
  asset(key: string): { texture: unknown; w: number; h: number; ext: string } | null;
  /** LE point per-frame : rend la GPUExternalTexture COURANTE (import PAR APPEL —
   * l'objet EXPIRE en fin de tâche, jamais de cache) ou null (copy-path/pas prêt) ;
   * note TOUJOURS l'usage (gating) et RÉVEILLE une source pausée. */
  extFrame(key: string): unknown;
  wire(w: SceneVideoWire): void;
  counters(): Readonly<Record<string, number>>;
  dispose(): void;
}

export function createSceneVideo(device: VideoDeviceLike, opts: SceneVideoOpts = {}): SceneVideo {
  const timers: SceneVideoTimers = opts.timers ?? {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  };
  const DecoderCtor = opts.ImageDecoderCtor ?? (globalThis as { ImageDecoder?: SceneVideoOpts['ImageDecoderCtor'] }).ImageDecoder;
  const canImport = typeof device.importExternalTexture === 'function';

  const sources = new Map<string, Src>();
  let wire: SceneVideoWire | null = null;
  const pendingReady: string[] = [];
  let disposed = false;
  // T5V.c (multiinst) — memo d'import INTRA-TÂCHE : N draws de la MÊME clé dans une
  // même frame partagent UN import ; le memo se vide en microtâche (= la fin de la
  // tâche courante, la frontière d'expiry d'une GPUExternalTexture) — le cache
  // CROSS-tâche reste interdit (l'objet expiré re-servi = le bug du brief).
  let extMemo: Map<string, unknown> | null = null;
  const n = { extImports: 0, extFallbacks: 0, copyFrames: 0, copyErrors: 0, decodeErrors: 0, idlePauses: 0, wakeUps: 0, playRejected: 0, dead: 0, unsupported: 0 };

  // purge c-r1 finding A : une frame vidéo est PRÉSENTEMENT servable — dims connues ET
  // readyState ≥ HAVE_CURRENT_DATA (2) quand l'élément l'expose. Évalué LIVE à chaque
  // tentative (poster avant toute frame, stall/seek qui redescend readyState) : on SAUTE
  // la frame au lieu d'importer/copier depuis un élément sans frame — l'import y JETTE
  // au réel et le catch tuerait extOk À JAMAIS (le zéro-copie perdu pour toujours).
  const framePresented = (el: VideoElLike): boolean => el.videoWidth > 0 && (el.readyState ?? 2) >= 2;

  const fireReady = (s: Src): void => {
    if (s.readySent) return;
    if (!wire) { if (!pendingReady.includes(s.key)) pendingReady.push(s.key); return; }
    s.readySent = true;
    wire.onReady(s.key);
  };
  // purge r1 A-r1-2 : la MORT/le REMPLACEMENT d'une source notifie le mount (le MÊME
  // canal que ready — sémantiquement « l'asset a changé » : le re-feed repacke, le draw
  // stale disparaît AVANT tout render suivant [single-thread : l'événement pose
  // dataDirty + schedule ; le prochain render repacke PUIS dessine] — le destroy
  // immédiat de la fallbackTex redevient sûr, plus jamais une texture détruite servie).
  const notifyChanged = (key: string): void => {
    if (!wire) return;
    wire.onReady(key);
    wire.schedule();
  };

  const ensureFallback = (s: Src): TexLike | null => {
    if (s.fallbackTex || !s.ready) return s.fallbackTex;
    // rgba8 résidente — COPY_DST + RENDER_ATTACHMENT REQUIS par copyExternalImageToTexture ;
    // 1 niveau (frames changeantes — les mips par frame coûteraient plus que la bilinéaire).
    s.fallbackTex = device.createTexture({
      size: [s.w, s.h], format: 'rgba8unorm', usage: FALLBACK_USAGE, label: `flux-video:${s.key}`,
    });
    return s.fallbackTex;
  };

  const copyFrame = (s: Src, source: unknown, sw?: number, sh?: number): void => {
    const tex = ensureFallback(s);
    if (!tex || source == null) return;
    try {
      // sw/sh (poster) : bornés aux dims de la tex — un poster plus petit peuple le
      // coin haut-gauche (reste transparent), jamais une copie hors-bornes.
      device.queue.copyExternalImageToTexture({ source }, { texture: tex }, { width: Math.min(s.w, sw ?? s.w), height: Math.min(s.h, sh ?? s.h) });
      n.copyFrames++;
    } catch { n.copyErrors++; }   // frame gelée (la précédente reste servie) — jamais un crash
  };

  /** un battement de source : idle++ si non-consommée depuis le précédent ; le seuil
   * pausé/stoppe TOUT (aucun re-arm — repos total, le wake vit dans extFrame). Rend
   * true si la source doit continuer à battre. */
  const beatGate = (s: Src): boolean => {
    if (s.used) { s.idle = 0; s.used = false; return true; }
    s.idle++;
    const limit = s.everUsed ? IDLE_TICKS : IDLE_GRACE;
    if (s.idle < limit) return true;
    n.idlePauses++;
    if (s.kind === 'video') { try { s.el.pause(); } catch { /* dégradé */ } }
    return false;   // pas de re-arm — 0 battement, 0 rAF
  };

  // ── 'video' : rVFC (ou poll-timer si absent) ──────────────────────────────────
  const videoBeat = (s: VideoSrc): void => {
    s.rvfcId = null; s.pollTimer = null;
    if (s.dead || disposed) return;
    if (!s.ready && s.el.videoWidth > 0) { s.w = s.el.videoWidth; s.h = s.el.videoHeight; s.ready = true; fireReady(s); }
    if (!beatGate(s)) return;
    if (!s.extOk && framePresented(s.el)) copyFrame(s, s.el);   // copy-path vidéo (import indisponible/tombé) — jamais une copie sans frame (le poster resterait écrasé/erreur comptée pour rien)
    wire?.schedule();                    // repeint — coalescé par le rAF du mount (discipline T4.c)
    armVideo(s);
  };
  const armVideo = (s: VideoSrc): void => {
    if (s.dead || disposed || s.rvfcId != null || s.pollTimer != null) return;
    if (typeof s.el.requestVideoFrameCallback === 'function') s.rvfcId = s.el.requestVideoFrameCallback(() => videoBeat(s));
    else s.pollTimer = timers.set(() => videoBeat(s), 33);   // dégradé sans rVFC : ~30 Hz
  };

  // ── 'frames' : timer fps (la source synthétique de l'e2e — zéro-copie aussi) ──
  const framesBeat = (s: FramesSrc): void => {
    s.timer = null;
    if (s.dead || disposed) return;
    if (!beatGate(s)) return;
    const f = s.next();
    if (f) {
      s.cur?.close?.();   // l'ancienne VideoFrame se ferme À LA RELÈVE (ownership module)
      s.cur = f;
      if (!s.extOk) copyFrame(s, f);
    }
    wire?.schedule();
    s.timer = timers.set(() => framesBeat(s), 1000 / s.fps);
  };

  // ── 'animated' : décode à la demande, avance aux durées, copy TOUJOURS ────────
  const animAdvance = (s: AnimSrc): void => {
    if (s.dead || disposed || s.decoding || s.timer != null) return;
    s.decoding = true;
    s.dec.decode({ frameIndex: s.index }).then(({ image }) => {
      s.decoding = false;
      if (s.dead || disposed) { image.close?.(); return; }
      if (!s.ready) { s.w = image.displayWidth ?? 1; s.h = image.displayHeight ?? 1; s.ready = true; fireReady(s); }
      copyFrame(s, image);
      const durMs = Math.max(16, ((image.duration ?? 100_000) as number) / 1000);   // duration µs → ms, plancher 16
      image.close?.();
      s.index = s.frameCount > 0 ? (s.index + 1) % s.frameCount : 0;   // loop (ruling ③)
      if (!beatGate(s)) return;   // stoppé : le wake re-lancera advance
      wire?.schedule();
      s.timer = timers.set(() => { s.timer = null; animAdvance(s); }, durMs);
    }).catch(() => { s.decoding = false; n.decodeErrors++; });   // frame gelée, timers morts — le wake retentera
  };

  const wake = (s: Src): void => {
    if (s.dead || disposed) return;
    if (s.kind === 'video') {
      if (s.el.paused) { n.wakeUps++; try { void (s.el.play() as Promise<void> | undefined)?.catch?.(() => { n.playRejected++; }); } catch { n.playRejected++; } }
      armVideo(s);
    } else if (s.kind === 'frames') {
      if (s.timer == null) { n.wakeUps++; s.timer = timers.set(() => framesBeat(s), 1000 / s.fps); }
    } else if (s.timer == null && !s.decoding) { n.wakeUps++; animAdvance(s); }
  };

  const disposeSource = (s: Src): void => {
    s.dead = true;
    if (s.kind === 'video') {
      if (s.rvfcId != null && typeof s.el.cancelVideoFrameCallback === 'function') s.el.cancelVideoFrameCallback(s.rvfcId);
      if (s.pollTimer != null) timers.clear(s.pollTimer);
      if (s.onMeta) s.el.removeEventListener('loadedmetadata', s.onMeta);
      if (s.onErr) s.el.removeEventListener('error', s.onErr);
      try { s.el.pause(); } catch { /* dégradé */ }
    } else if (s.kind === 'frames') {
      if (s.timer != null) timers.clear(s.timer);
      s.cur?.close?.(); s.cur = null;
    } else {
      if (s.timer != null) timers.clear(s.timer);
      s.dec.close?.();
    }
    s.fallbackTex?.destroy?.(); s.fallbackTex = null;
  };

  const replace = (key: string): void => {
    const old = sources.get(key);
    if (!old) return;
    disposeSource(old);
    extMemo?.delete(key);   // purge c-r1 2a : l'import de l'ANCIENNE source ne doit JAMAIS être re-servi à la remplaçante (même clé, même tâche)
    notifyChanged(key);   // purge r1 A-r1-2 : le draw stale de l'ancienne disparaît au repack AVANT tout render
  };

  return {
    loadVideo(key, el, opts) {
      if (disposed) return;
      replace(key);
      // ruling ③ : l'hôte force la politique de lecture décorative
      el.muted = true; el.loop = true; (el as { playsInline?: boolean }).playsInline = true;
      const s: VideoSrc = { kind: 'video', key, el, ready: false, readySent: false, dead: false, w: 0, h: 0, extOk: canImport, used: false, everUsed: false, idle: 0, fallbackTex: null, rvfcId: null, pollTimer: null, onMeta: null, onErr: null };
      sources.set(key, s);
      // T5V.c — POSTER : ready IMMÉDIAT aux dims du poster, copié dans la fallbackTex
      // (le quad s'affiche tout de suite via la branche fallback ; l'externe PRIMERA
      // dès la 1re vraie frame — la bascule est structurelle, pin O4).
      const p = opts?.poster;
      if (p && (p.width ?? 0) > 0 && (p.height ?? 0) > 0) {
        s.w = p.width as number; s.h = p.height as number; s.ready = true;
        copyFrame(s, p, p.width, p.height);
        fireReady(s);
      }
      const meta = (): void => {
        const vw = el.videoWidth, vh = el.videoHeight;
        if (!(vw > 0)) return;
        if (!s.ready) { s.w = vw; s.h = vh; s.ready = true; fireReady(s); return; }
        if (s.w !== vw || s.h !== vh) {
          // T5V.c — poster à dims DIVERGENTES : re-cadrage aux dims VIDÉO (autoritaires).
          // destroy PUIS notify = le même argument de sûreté que la mort (repack avant
          // tout render) ; consigné : 1 frame de vide possible dans cette fenêtre.
          s.w = vw; s.h = vh;
          s.fallbackTex?.destroy?.(); s.fallbackTex = null;
          notifyChanged(key);
        }
      };
      const onErr = (): void => { n.dead++; disposeSource(s); notifyChanged(key); };   // asset() null + INVALIDATION (le draw stale à texture détruite ne survit pas au prochain render) — dégradé total
      s.onMeta = meta; s.onErr = onErr;
      el.addEventListener('error', onErr);
      if (el.videoWidth > 0) meta(); else el.addEventListener('loadedmetadata', meta, { once: true });
      try { void (el.play() as Promise<void> | undefined)?.catch?.(() => { n.playRejected++; }); } catch { n.playRejected++; }
      armVideo(s);
    },
    loadFrames(key, src) {
      if (disposed) return;
      replace(key);
      const s: FramesSrc = { kind: 'frames', key, next: src.next, fps: src.fps ?? 30, cur: null, timer: null, ready: src.w > 0 && src.h > 0, readySent: false, dead: false, w: src.w, h: src.h, extOk: canImport, used: false, everUsed: false, idle: 0, fallbackTex: null };
      sources.set(key, s);
      // T5V.c — POSTER frames : les dims FOURNIES restent autoritaires ; le poster
      // peuple la fallbackTex (affiché jusqu'à la 1re VideoFrame — puis ext prime).
      // Garde symétrique loadVideo (purge c-r1 D) : jamais une size ≤ 0 vers copyExternal.
      const p = src.poster;
      if (s.ready && p && (p.width ?? 0) > 0 && (p.height ?? 0) > 0) copyFrame(s, p, p.width, p.height);
      if (s.ready) fireReady(s);
      s.timer = timers.set(() => framesBeat(s), 1000 / s.fps);
    },
    loadAnimated(key, data, type = 'image/gif') {
      if (disposed) return;
      if (!DecoderCtor) { n.unsupported++; return; }   // dégradé : asset null à jamais, compté
      replace(key);
      const dec = new DecoderCtor({ data, type });
      const s: AnimSrc = { kind: 'animated', key, dec, frameCount: 0, index: 0, timer: null, decoding: false, ready: false, readySent: false, dead: false, w: 0, h: 0, extOk: false /* lettre V5 : copy TOUJOURS */, used: false, everUsed: false, idle: 0, fallbackTex: null };
      sources.set(key, s);
      void Promise.resolve(dec.tracks.ready).then(() => {
        if (s.dead || disposed) return;
        s.frameCount = dec.tracks.selectedTrack?.frameCount ?? 1;
        animAdvance(s);
      }).catch(() => { n.dead++; disposeSource(s); notifyChanged(key); });
    },
    asset(key) {
      const s = sources.get(key);
      if (!s || s.dead || !s.ready) return null;
      return { texture: s.fallbackTex, w: s.w, h: s.h, ext: s.key };
    },
    extFrame(key) {
      const s = sources.get(key);
      if (!s || s.dead || disposed) return null;
      s.used = true; s.everUsed = true; s.idle = 0;
      wake(s);
      if (!s.extOk || !s.ready) return null;   // copy-path OU source pas prête (purge r1 A-r1-2 sœur)
      // purge c-r1 finding A : le ready ne suffit PLUS depuis le poster (il rend le DRAW
      // disponible sans frame) — l'import exige une frame PRÉSENTÉE, jugée LIVE.
      const source = s.kind === 'video' ? (framePresented(s.el) ? s.el : null) : s.kind === 'frames' ? s.cur : null;
      if (source == null) return null;   // vidéo sans frame présentée (poster/stall — draw via fallback, extOk PRÉSERVÉ) ; frames : pas encore de VideoFrame
      // T5V.c (multiinst) — memo INTRA-tâche : 1 import par (clé, tâche), N draws de la
      // même vidéo partagent l'objet ; le clear en microtâche = la frontière d'expiry.
      if (!extMemo) {
        const m = new Map<string, unknown>();
        extMemo = m;
        queueMicrotask(() => { if (extMemo === m) extMemo = null; });
      }
      const hit = extMemo.get(key);
      if (hit != null) return hit;
      try {
        n.extImports++;
        const et = device.importExternalTexture!({ source });   // 1×/(clé,tâche) — l'objet EXPIRE en fin de tâche, JAMAIS de cache cross-tâche
        extMemo.set(key, et);
        return et;
      } catch {
        s.extOk = false; n.extFallbacks++;   // bascule copy SILENCIEUSE — le prochain battement copiera
        return null;
      }
    },
    wire(w) {
      wire = w;
      for (const key of pendingReady.splice(0)) {
        const s = sources.get(key);
        // purge r1 A-r1-1 : ne drainer que les sources ENCORE PRÊTES — une clé re-chargée
        // par une source pas-encore-prête ne doit NI émettre un onReady prématuré
        // (asset() null au re-feed) NI se marquer readySent (le VRAI ready serait
        // supprimé = vidéo zombie). Non-prête ⇒ sort du buffer sans marque : son
        // metadata futur passera par fireReady → wire.onReady direct.
        if (s && !s.dead && !s.readySent && s.ready) { s.readySent = true; w.onReady(key); }
      }
    },
    counters() { return { ...n }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const s of sources.values()) disposeSource(s);
      sources.clear();
      pendingReady.length = 0;
      extMemo = null;   // T5V.c — memo intra-tâche éteint (les objets expirés ne re-sortent jamais)
      wire = null;
    },
  };
}
