// src/flux/display/scene-video.test.mjs — T5V.b : le module hôte VIDÉO (scene-video.ts).
// Matrices M1-M10 : chemin zéro-copie nominal · grâce initiale · copy-path (import
// absent) · bascule import-throw · frames synthétiques · animated (décodage à la
// demande, durées, wrap, plancher) · animated indisponible/erreurs · erreurs vidéo/
// remplacement/dispose · autoplay-policy reject · wire tardif (drain). Tout est piloté
// PAR INJECTION (timers + ImageDecoderCtor + fakes structurels) — zéro vrai timer,
// zéro DOM : les battements se tirent à la main, déterministes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createSceneVideo } = await import('./scene-video.ts');

// ── fakes structurels ───────────────────────────────────────────────────────────
function fakeDevice(mode = {}) {
  const made = { textures: [], imports: 0, copies: [] };
  const dev = {
    createTexture(d) { const t = { d, destroyed: false, destroy() { this.destroyed = true; } }; made.textures.push(t); return t; },
    queue: { copyExternalImageToTexture(src, dst, size) { if (mode.copyThrows) throw new Error('copy'); made.copies.push({ src: src.source, tex: dst.texture, size }); } },
  };
  if (!mode.noImport) dev.importExternalTexture = (d) => { made.imports++; if (mode.importThrows) throw new Error('imp'); return { __ext: made.imports, src: d.source }; };
  return { dev, made };
}
function fakeTimers() {
  let seq = 0;
  const pending = new Map();
  return {
    timers: { set(fn, ms) { const id = ++seq; pending.set(id, { fn, ms }); return id; }, clear(id) { pending.delete(id); } },
    fireNext() { const id = [...pending.keys()][0]; const t = pending.get(id); pending.delete(id); t?.fn(); },
    count: () => pending.size,
    nextMs: () => [...pending.values()][0]?.ms,
  };
}
function fakeVideoEl(o = {}) {
  const listeners = new Map();
  let rvfcSeq = 0;
  const rvfcCbs = new Map();
  const el = {
    videoWidth: o.w ?? 0, videoHeight: o.h ?? 0, paused: true,
    muted: false, loop: false, playsInline: false, playCalls: 0, pauseCalls: 0,
    play() { this.playCalls++; if (o.playRejects) return Promise.reject(new Error('policy')); this.paused = false; return Promise.resolve(); },
    pause() { this.pauseCalls++; this.paused = true; },
    addEventListener(t, cb) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(cb); },
    removeEventListener(t, cb) { listeners.get(t)?.delete(cb); },
    fire(t) { for (const cb of [...(listeners.get(t) ?? [])]) cb(); },
    listenerCount(t) { return listeners.get(t)?.size ?? 0; },
    beat() { const entries = [...rvfcCbs.values()]; rvfcCbs.clear(); for (const cb of entries) cb(); },
    rvfcArmed() { return rvfcCbs.size; },
  };
  if (!o.noRvfc) {
    el.requestVideoFrameCallback = (cb) => { const id = ++rvfcSeq; rvfcCbs.set(id, cb); return id; };
    el.cancelVideoFrameCallback = (id) => { rvfcCbs.delete(id); };
  }
  return el;
}
const fakeFrame = (w = 4, h = 2, durUs = 50_000) => {
  const f = { displayWidth: w, displayHeight: h, duration: durUs, closed: false, close() { f.closed = true; } };
  return f;
};
function fakeDecoderCtor(frames, mode = {}) {
  const state = { decoded: [], instances: [] };
  class Dec {
    constructor() {
      state.instances.push(this);
      this.closed = false;
      this.tracks = {
        ready: mode.trackRejects ? Promise.reject(new Error('bad')) : Promise.resolve(),
        selectedTrack: { frameCount: frames.length },
      };
    }
    decode({ frameIndex }) {
      state.decoded.push(frameIndex);
      if (mode.decodeRejects) return Promise.reject(new Error('dec'));
      const spec = frames[frameIndex];
      const image = fakeFrame(spec.w, spec.h, spec.durUs);
      state.frames = state.frames ?? [];
      state.frames.push(image);
      return Promise.resolve({ image });
    }
    close() { this.closed = true; }
  }
  return { Ctor: Dec, state };
}
function wired(sv) {
  const w = { schedules: 0, readies: [] };
  sv.wire({ schedule: () => { w.schedules++; }, onReady: (k) => { w.readies.push(k); } });
  return w;
}
const tick = () => new Promise((r) => setTimeout(r, 0));   // drainer les micro-tâches des chemins async

// ── M1 — zéro-copie vidéo : chemin nominal complet ─────────────────────────────
test('M1 vidéo zéro-copie : politique forcée, ready→onReady, import par (clé, TÂCHE), battements/schedule, gating idle=2, wake par extFrame', async () => {
  const { dev, made } = fakeDevice();
  const { timers } = fakeTimers();
  const sv = createSceneVideo(dev, { timers });
  const w = wired(sv);
  const el = fakeVideoEl();
  sv.loadVideo('k', el);
  assert.equal(el.muted && el.loop && el.playsInline, true, 'ruling ③ : muted+loop+playsInline FORCÉS par l\'hôte');
  assert.equal(el.playCalls, 1, 'play() au chargement');
  assert.equal(el.rvfcArmed(), 1, 'rVFC armé dès le load');
  assert.equal(sv.asset('k'), null, 'asset null avant metadata (le packer saute)');
  el.videoWidth = 640; el.videoHeight = 360; el.fire('loadedmetadata');
  assert.deepEqual(w.readies, ['k'], 'onReady au metadata (le mount re-feed)');
  assert.deepEqual(sv.asset('k'), { texture: null, w: 640, h: 360, ext: 'k' }, 'asset = dims + clé ext, texture null (pur zéro-copie — aucun résident)');
  const e1 = sv.extFrame('k');
  const e2 = sv.extFrame('k');
  assert.equal(made.imports, 1, 'T5V.c multiinst : 1 import par (clé, TÂCHE) — les N draws d\'une même frame PARTAGENT l\'objet');
  assert.equal(sv.counters().extImports, 1, 'le compteur MODULE suit (l\'observabilité V5 ne ment pas)');
  assert.ok(e1 === e2 && e1.src === el, 'même tâche ⇒ MÊME objet (le memo intra-tâche)');
  await tick();                                     // flush microtâches = LA frontière d'expiry
  const e2b = sv.extFrame('k');
  assert.ok(e2b !== e1, 'TÂCHE SUIVANTE ⇒ NOUVEL import — jamais un objet EXPIRÉ re-servi (la frontière du brief, le cache cross-tâche reste interdit)');
  assert.equal(made.imports, 2, '2e import à la tâche suivante');
  el.beat();
  assert.equal(w.schedules, 1, 'le battement rVFC planifie par le schedule coalescé du mount');
  assert.equal(el.rvfcArmed(), 1, 're-armé (source consommée)');
  el.beat();                                        // battement 1 sans usage → idle 1, encore armé
  assert.equal(el.rvfcArmed(), 1, 'idle 1 : encore armé');
  el.beat();                                        // battement 2 sans usage → idle 2 ⇒ pause + AUCUN re-arm
  assert.equal(el.pauseCalls, 1, 'idle 2 ⇒ pause()');
  assert.equal(el.rvfcArmed(), 0, 'repos TOTAL : zéro rVFC armé (0 rAF induit)');
  assert.equal(sv.counters().idlePauses, 1, 'compté');
  const e3 = sv.extFrame('k');                      // le WAKE : la vidéo re-entre au plan
  assert.ok(e3 != null, 'extFrame sert pendant le wake');
  assert.equal(el.playCalls, 2, 'wake ⇒ play() re-appelé');
  assert.equal(el.rvfcArmed(), 1, 'wake ⇒ rVFC re-armé');
  assert.equal(sv.counters().wakeUps, 1, 'wake compté');
  // purge c-r5 (A-r5 F1) : le ZÉRO-copie est VRAIMENT zéro-copie — le terme !extOk du
  // beat est porteur (sinon : tex résidente FANTÔME + copyExternal plein cadre PAR
  // battement par-dessus l'import — le bénéfice silencieusement annulé, asset() menteur)
  assert.equal(sv.counters().copyFrames, 0, 'source ext-vivante : JAMAIS une copie de battement');
  assert.equal(made.textures.length, 0, 'aucune fallbackTex résidente créée');
  assert.equal(sv.asset('k').texture, null, 'asset() reste pur zéro-copie (texture null) après tous les battements');
});

// ── M2 — grâce initiale : jamais affichée ⇒ s'endort seule à IDLE_GRACE ────────
test('M2 grâce initiale : sans AUCUN usage, la vidéo bat 9 fois puis s\'endort au 10e battement (jamais avant le re-feed/pack)', () => {
  const { dev } = fakeDevice();
  const { timers } = fakeTimers();
  const sv = createSceneVideo(dev, { timers });
  wired(sv);
  const el = fakeVideoEl({ w: 8, h: 8 });
  sv.loadVideo('k', el);
  for (let i = 0; i < 9; i++) { el.beat(); assert.equal(el.rvfcArmed(), 1, `battement ${i + 1}/9 : encore armé (grâce)`); }
  el.beat();
  assert.equal(el.rvfcArmed(), 0, '10e battement sans usage ⇒ endormie (IDLE_GRACE)');
  assert.equal(el.pauseCalls, 1, 'pausée');
});

// ── M3 — copy-path : importExternalTexture ABSENT du device ────────────────────
test('M3 copy-path (import absent) : extFrame null + usage noté ; le battement copie el→fallbackTex lazy (size/usage/label exacts) ; asset sert la résidente', () => {
  const { dev, made } = fakeDevice({ noImport: true });
  const { timers } = fakeTimers();
  const sv = createSceneVideo(dev, { timers });
  wired(sv);
  const el = fakeVideoEl({ w: 320, h: 200 });
  sv.loadVideo('k', el);
  assert.equal(sv.extFrame('k'), null, 'pas de chemin ext — null (l\'overlay servira d.texture)');
  el.beat();
  assert.equal(made.textures.length, 1, 'fallbackTex créée LAZY à la 1re copie');
  assert.deepEqual(made.textures[0].d, { size: [320, 200], format: 'rgba8unorm', usage: 0x16, label: 'flux-video:k' }, 'rgba8, TEXTURE_BINDING|COPY_DST|RENDER_ATTACHMENT (copyExternal l\'exige), label clé');
  assert.equal(made.copies.length, 1, '1 copie par battement');
  assert.equal(made.copies[0].src, el, 'source = l\'élément vidéo');
  assert.deepEqual(made.copies[0].size, { width: 320, height: 200 }, 'size EXACTE (sweep ⑦ : un swap w/h tronquerait/déborderait la copie au réel)');
  sv.extFrame('k');
  el.beat();
  assert.equal(made.copies.length, 2, 'battement suivant : 2e copie (per-frame)');
  assert.equal(sv.counters().copyFrames, 2, 'purge r1 A-r1-4 : le compteur module suit les copies');
  assert.equal(made.textures.length, 1, 'MÊME texture résidente (jamais re-créée)');
  assert.equal(sv.asset('k').texture, made.textures[0], 'asset() sert la fallbackTex');
});

// ── M4 — bascule silencieuse : import PRÉSENT mais jette ───────────────────────
test('M4 import jette ⇒ bascule copy one-shot (extOk tombé, compteur, la frame suivante copie) — jamais un crash', () => {
  const { dev, made } = fakeDevice({ importThrows: true });
  const { timers } = fakeTimers();
  const sv = createSceneVideo(dev, { timers });
  wired(sv);
  const el = fakeVideoEl({ w: 16, h: 16 });
  sv.loadVideo('k', el);
  assert.equal(sv.extFrame('k'), null, 'l\'import a jeté ⇒ null (draw sauté CETTE frame)');
  assert.equal(sv.counters().extFallbacks, 1, 'bascule comptée');
  el.beat();
  assert.equal(made.copies.length, 1, 'dès le battement suivant : copy-path actif');
  assert.equal(sv.extFrame('k'), null, 'extOk resté tombé (one-shot, pas de re-essai par frame)');
  assert.equal(made.imports, 1, 'un SEUL essai d\'import (le compteur d\'essais ne re-monte plus)');
});

// ── M5 — frames synthétiques (la source e2e) ───────────────────────────────────
test('M5 frames : ready immédiat, cadence fps, close À LA RELÈVE, next()=null conserve, gating + wake, import de la VideoFrame courante', async () => {
  const { dev, made } = fakeDevice();
  const ft = fakeTimers();
  const sv = createSceneVideo(dev, { timers: ft.timers });
  const w = wired(sv);
  const f1 = fakeFrame(10, 5), f2 = fakeFrame(10, 5);
  const seq = [f1, f2, null];
  let i = 0;
  sv.loadFrames('s', { w: 10, h: 5, next: () => seq[Math.min(i++, seq.length - 1)], fps: 25 });
  assert.deepEqual(w.readies, ['s'], 'ready IMMÉDIAT (dims fournies)');
  assert.equal(ft.count(), 1, 'timer de cadence armé');
  assert.ok(Math.abs(ft.nextMs() - 40) < 1e-9, '1000/25 = 40 ms');
  assert.equal(sv.extFrame('s'), null, 'pas encore de VideoFrame ⇒ null (draw sauté)');
  ft.fireNext();                                    // battement 1 : sert f1
  const e1 = sv.extFrame('s');
  assert.equal(e1.src, f1, 'import de la VideoFrame COURANTE');
  ft.fireNext();                                    // battement 2 : relève f2
  assert.equal(f1.closed, true, 'l\'ancienne frame se FERME à la relève (ownership module)');
  assert.equal(f2.closed, false, 'la courante vit');
  await tick();                                     // frontière de tâche (au réel, un battement = une tâche — le memo intra-tâche expire)
  sv.extFrame('s');
  ft.fireNext();                                    // battement 3 : next() null ⇒ conserve f2
  assert.equal(f2.closed, false, 'null = inchangé, pas de close');
  await tick();                                     // idem : nouvelle tâche avant la lecture
  assert.equal(sv.extFrame('s').src, f2, 'f2 toujours servie');
  ft.fireNext();                                    // battement post-usage : idle 0, re-armé
  ft.fireNext(); ft.fireNext();                     // 2 battements SANS usage ⇒ idle 2 ⇒ stop
  assert.equal(ft.count(), 0, 'gating : timer NON re-armé (repos total)');
  sv.extFrame('s');                                 // wake
  assert.equal(ft.count(), 1, 'wake ⇒ timer re-posé');
  assert.ok(made.imports >= 3, 'imports par appel');
  // purge c-r5 (A-r5, le jumeau frames du terme !extOk) : les VideoFrames ext-vivantes
  // ne sont JAMAIS copiées aux battements
  assert.equal(made.copies.length, 0, 'frames ext-vivante : zéro copie de battement');
  assert.equal(sv.counters().copyFrames, 0, 'compteur conforme (jamais menteur)');
});

// ── M6 — animated : décodage à la demande, durées, wrap, plancher ──────────────
test('M6 animated : décode frame-par-frame (mémoire bornée), copy TOUJOURS (lettre V5), avance aux durées µs→ms, wrap loop, plancher 16 ms, gating/wake', async () => {
  const { dev, made } = fakeDevice();
  const ft = fakeTimers();
  const { Ctor, state } = fakeDecoderCtor([
    { w: 12, h: 6, durUs: 50_000 }, { w: 12, h: 6, durUs: 20_000 }, { w: 12, h: 6, durUs: 1_000 },
  ]);
  const sv = createSceneVideo(dev, { timers: ft.timers, ImageDecoderCtor: Ctor });
  const w = wired(sv);
  sv.loadAnimated('g', new ArrayBuffer(4), 'image/gif');
  await tick(); await tick();                       // tracks.ready puis decode(0)
  assert.deepEqual(state.decoded, [0], 'SEULE la frame 0 décodée (à la demande — jamais le GIF entier)');
  assert.deepEqual(w.readies, ['g'], 'ready à la 1re frame décodée');
  assert.deepEqual(sv.asset('g'), { texture: made.textures[0], w: 12, h: 6, ext: 'g' }, 'asset = dims + fallbackTex (copy-path par design)');
  assert.equal(made.copies.length, 1, 'frame 0 copiée');
  assert.equal(state.frames[0].closed, true, 'la VideoFrame décodée est FERMÉE après copie');
  assert.equal(ft.nextMs(), 50, 'durée 50 000 µs → 50 ms');
  assert.equal(sv.extFrame('g'), null, 'animated = jamais ext (copy toujours) — mais l\'usage est noté');
  ft.fireNext(); await tick();
  assert.deepEqual(state.decoded, [0, 1], 'frame 1 décodée à l\'échéance');
  assert.equal(ft.nextMs(), 20, '20 000 µs → 20 ms');
  sv.extFrame('g');
  ft.fireNext(); await tick();
  assert.equal(ft.nextMs(), 16, 'plancher 16 ms (durée 1 000 µs)');
  sv.extFrame('g');
  ft.fireNext(); await tick();
  assert.deepEqual(state.decoded, [0, 1, 2, 0], 'WRAP : après la dernière, frame 0 (loop — ruling ③)');
  ft.fireNext(); await tick();                      // battement sans usage (everUsed) → idle 1
  ft.fireNext(); await tick();                      // idle 2 ⇒ STOP
  assert.equal(ft.count(), 0, 'gating : plus de timer (repos total)');
  sv.extFrame('g');                                 // wake ⇒ advance immédiat
  await tick();
  assert.ok(state.decoded.length >= 5 && ft.count() === 1, 'wake ⇒ décodage repart + timer re-posé');
});

// ── M7 — animated : indisponible + erreurs de décodage ─────────────────────────
test('M7 animated dégradés : ImageDecoder absent = no-op compté ; decode reject = frame gelée + wake retente ; tracks reject = source morte', async () => {
  { // ImageDecoder absent (ni injecté ni global — node n'en a pas)
    const { dev } = fakeDevice();
    const sv = createSceneVideo(dev, { timers: fakeTimers().timers });
    wired(sv);
    sv.loadAnimated('g', new ArrayBuffer(1));
    assert.equal(sv.counters().unsupported, 1, 'no-op COMPTÉ');
    assert.equal(sv.asset('g'), null, 'asset null à jamais (le packer saute — dégradé total)');
  }
  { // decode reject : gelée, le wake retente
    const ft = fakeTimers();
    const { Ctor, state } = fakeDecoderCtor([{ w: 2, h: 2, durUs: 30_000 }], { decodeRejects: true });
    const sv = createSceneVideo(fakeDevice().dev, { timers: ft.timers, ImageDecoderCtor: Ctor });
    wired(sv);
    sv.loadAnimated('g', new ArrayBuffer(1));
    await tick(); await tick();
    assert.equal(sv.counters().decodeErrors, 1, 'échec compté');
    assert.equal(ft.count(), 0, 'timers morts (frame gelée)');
    sv.extFrame('g');                               // wake ⇒ retente le décodage
    await tick();
    assert.equal(state.decoded.length, 2, 'retenté au wake');
  }
  { // tracks.ready reject : morte proprement
    const { Ctor } = fakeDecoderCtor([{ w: 2, h: 2, durUs: 1 }], { trackRejects: true });
    const sv = createSceneVideo(fakeDevice().dev, { timers: fakeTimers().timers, ImageDecoderCtor: Ctor });
    wired(sv);
    sv.loadAnimated('g', new ArrayBuffer(1));
    await tick(); await tick();
    assert.equal(sv.counters().dead, 1, 'source morte comptée');
    assert.equal(sv.asset('g'), null, 'asset null');
  }
});

// ── M8 — erreurs vidéo, remplacement, dispose TOTAL ────────────────────────────
test('M8 error/remplacement/dispose : error ⇒ morte (cancel+pause) ; loadVideo remplace (0 listener résiduel) ; dispose éteint TOUT', () => {
  const { dev, made } = fakeDevice({ noImport: true });
  const ft = fakeTimers();
  const sv = createSceneVideo(dev, { timers: ft.timers });
  wired(sv);
  const el1 = fakeVideoEl({ w: 4, h: 4 });
  sv.loadVideo('k', el1);
  el1.beat();                                       // crée la fallbackTex (copy-path)
  el1.fire('error');
  assert.equal(sv.asset('k'), null, 'source en erreur ⇒ asset null (dégradé total)');
  assert.equal(el1.rvfcArmed(), 0, 'rVFC annulé');
  assert.equal(made.textures[0].destroyed, true, 'fallbackTex détruite à la mort');
  const el2 = fakeVideoEl({ w: 4, h: 4 });
  sv.loadVideo('k', el2);                           // remplace la morte
  assert.equal(el2.rvfcArmed(), 1, 'nouvelle source armée');
  sv.loadVideo('k', fakeVideoEl({ w: 4, h: 4 }));   // remplacement d'une VIVANTE
  assert.equal(el2.rvfcArmed(), 0, 'l\'ancienne débranchée (cancel)');
  assert.equal(el2.listenerCount('error'), 0, 'zéro listener résiduel (le pin 0-fuite)');
  const f = fakeFrame(2, 2);
  sv.loadFrames('s', { w: 2, h: 2, next: () => f, fps: 50 });
  ft.fireNext();                                    // s sert f
  sv.dispose();
  assert.equal(ft.count(), 0, 'dispose : timers purgés');
  assert.equal(f.closed, true, 'dispose : VideoFrame courante fermée');
  assert.equal(sv.extFrame('k'), null, 'extFrame inerte post-dispose');
  sv.loadVideo('k2', fakeVideoEl());                // no-op silencieux
  assert.equal(sv.asset('k2'), null, 'load post-dispose = no-op');
  assert.equal(sv.dispose(), undefined, 'dispose idempotent');
});

// ── M9 — autoplay policy : play() rejette ──────────────────────────────────────
test('M9 play() rejeté (policy) : compté, la source VIT (battements ok), le wake RETENTE play', async () => {
  const { dev } = fakeDevice();
  const sv = createSceneVideo(dev, { timers: fakeTimers().timers });
  wired(sv);
  const el = fakeVideoEl({ w: 6, h: 6, playRejects: true });
  sv.loadVideo('k', el);
  await tick();
  assert.equal(sv.counters().playRejected, 1, 'reject compté (jamais un throw)');
  sv.extFrame('k');                                 // usage sur source PAUSÉE (policy) ⇒ retente play — reject 2
  await tick();
  assert.equal(sv.counters().playRejected, 2, 'chaque usage-sur-pausée retente play (le wake systématique voulu)');
  el.beat(); el.beat(); el.beat();                  // idle ⇒ pause (paused déjà true — pause() tolérant)
  assert.equal(el.rvfcArmed(), 0, 'endormie');
  sv.extFrame('k');                                 // wake ⇒ RETENTE play — reject 3
  await tick();
  assert.equal(sv.counters().playRejected, 3, 'le wake a retenté (et compté le nouveau reject)');
  assert.equal(el.rvfcArmed(), 1, 'battements repartis malgré la policy');
});

// ── M10 — wire tardif : les ready se drainent, une seule fois ──────────────────
test('M10 wire tardif : sources prêtes AVANT wire ⇒ onReady drainés au wire (ordre, une fois) ; schedule no-op avant wire (zéro crash)', () => {
  const { dev } = fakeDevice();
  const sv = createSceneVideo(dev, { timers: fakeTimers().timers });
  const elA = fakeVideoEl({ w: 2, h: 2 });
  const elB = fakeVideoEl({ w: 3, h: 3 });
  sv.loadVideo('a', elA);
  sv.loadVideo('b', elB);
  elA.beat();                                       // battement sans wire : schedule no-op — ne jette pas
  const w = { schedules: 0, readies: [] };
  sv.wire({ schedule: () => { w.schedules++; }, onReady: (k) => { w.readies.push(k); } });
  assert.deepEqual(w.readies, ['a', 'b'], 'drain au wire, dans l\'ordre de chargement');
  sv.wire({ schedule: () => {}, onReady: (k) => { w.readies.push(k); } });
  assert.deepEqual(w.readies, ['a', 'b'], 'pas de double-émission au re-wire');
});

// ── M11 — purge r1 A-r1-1 : le drain de wire ne fabrique pas de vidéo ZOMBIE ────
test('M11 zombie-drain : clé re-chargée par une source NON-prête avant wire ⇒ AUCUN onReady prématuré, et le VRAI ready arrive ensuite', () => {
  const { dev } = fakeDevice();
  const sv = createSceneVideo(dev, { timers: fakeTimers().timers });
  sv.loadVideo('k', fakeVideoEl({ w: 4, h: 4 }));       // prête ⇒ pendingReady=['k']
  const el2 = fakeVideoEl();                             // PAS prête (w=0)
  sv.loadVideo('k', el2);                                // remplace AVANT wire
  const w = { schedules: 0, readies: [] };
  sv.wire({ schedule: () => { w.schedules++; }, onReady: (k) => { w.readies.push(k); } });
  assert.deepEqual(w.readies, [], 'PAS d\'onReady prématuré (asset null au re-feed = bruit) ni de readySent volé');
  el2.videoWidth = 8; el2.videoHeight = 8; el2.fire('loadedmetadata');
  assert.deepEqual(w.readies, ['k'], 'le VRAI ready émet (la vidéo n\'est plus zombie)');
  assert.deepEqual(sv.asset('k'), { texture: null, w: 8, h: 8, ext: 'k' }, 'asset servi');
});

// ── M12 — purge r1 A-r1-2 : mort/replace = INVALIDATION + le zéro-copie préservé ─
test('M12 mort/replace : notifyChanged (onReady+schedule) à error/replace/tracks-reject ; extFrame d\'une source NON-prête = null (extOk PRÉSERVÉ — jamais d\'import sans frame)', async () => {
  const { dev, made } = fakeDevice();
  const ft = fakeTimers();
  const sv = createSceneVideo(dev, { timers: ft.timers });
  const w = { schedules: 0, readies: [] };
  sv.wire({ schedule: () => { w.schedules++; }, onReady: (k) => { w.readies.push(k); } });
  const el1 = fakeVideoEl({ w: 4, h: 4 });
  sv.loadVideo('k', el1);
  assert.deepEqual(w.readies, ['k'], 'ready initial');
  el1.fire('error');
  assert.deepEqual(w.readies, ['k', 'k'], 'la MORT notifie (le re-feed repacke — le draw stale à texture détruite ne survit pas au prochain render)');
  assert.ok(w.schedules >= 1, 'et planifie');
  const el2 = fakeVideoEl();                             // remplaçante SANS metadata
  const before = w.readies.length;
  sv.loadVideo('k', el2);
  assert.equal(w.readies.length, before + 1, 'le REPLACE d\'une morte notifie aussi (invalidation)');
  assert.equal(sv.extFrame('k'), null, 'extFrame d\'une source PAS PRÊTE = null — jamais un import sans frame');
  assert.equal(made.imports, 0, 'zéro essai d\'import (le throw aurait tué extOk À JAMAIS pour la source fraîche)');
  el2.videoWidth = 6; el2.videoHeight = 6; el2.fire('loadedmetadata');
  assert.ok(sv.extFrame('k') != null, 'ready ⇒ le zéro-copie SERT (extOk préservé)');
  assert.equal(made.imports, 1, 'l\'import n\'a couru qu\'une fois prête');
  { // tracks-reject notifie aussi
    const { Ctor } = fakeDecoderCtor([{ w: 2, h: 2, durUs: 1 }], { trackRejects: true });
    const sv2 = createSceneVideo(fakeDevice().dev, { timers: fakeTimers().timers, ImageDecoderCtor: Ctor });
    const w2 = { schedules: 0, readies: [] };
    sv2.wire({ schedule: () => { w2.schedules++; }, onReady: (k) => { w2.readies.push(k); } });
    sv2.loadAnimated('g', new ArrayBuffer(1));
    await tick(); await tick();
    assert.deepEqual(w2.readies, ['g'], 'la mort au tracks-reject NOTIFIE (invalidation, pas un ready)');
  }
});

// ── M13 — purge r1 A-r1-4 : les observables des dégradés épinglés ───────────────
test('M13 dégradés observables : dispose-PENDANT-decode ferme la frame orpheline ; copyExternal qui jette = compté, JAMAIS un throw', async () => {
  { // dispose pendant un decode en vol — la frame décodée orpheline DOIT être fermée
    let resolveDecode;
    const img = fakeFrame(2, 2, 30_000);
    class SlowDec {
      constructor() { this.tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 1 } }; }
      decode() { return new Promise((r) => { resolveDecode = () => r({ image: img }); }); }
      close() {}
    }
    const sv = createSceneVideo(fakeDevice().dev, { timers: fakeTimers().timers, ImageDecoderCtor: SlowDec });
    wired(sv);
    sv.loadAnimated('g', new ArrayBuffer(1));
    await tick();                                        // tracks.ready → decode(0) EN VOL
    sv.dispose();
    resolveDecode();                                     // le decode aboutit APRÈS le dispose
    await tick();
    assert.equal(img.closed, true, 'la frame orpheline est FERMÉE (le pool décodeur ne fuit pas au dispose)');
  }
  { // copyExternalImageToTexture jette (device perdu/format) : compté, la frame reste gelée
    const { dev } = fakeDevice({ noImport: true, copyThrows: true });
    const sv = createSceneVideo(dev, { timers: fakeTimers().timers });
    wired(sv);
    const el = fakeVideoEl({ w: 4, h: 4 });
    sv.loadVideo('k', el);
    el.beat();                                           // copie ⇒ throw interne ⇒ compté
    assert.equal(sv.counters().copyErrors, 1, 'copyErrors compté — jamais un throw au battement');
  }
});

// ── M14 — T5V.c poster : le quad s'affiche AVANT toute frame ──────────────────
test('M14 poster vidéo : ready IMMÉDIAT aux dims poster + copie ; metadata même-dims silencieux ; dims DIVERGENTES ⇒ re-cadrage notifié + tex détruite (vidéo autoritaire)', () => {
  const { dev, made } = fakeDevice({ noImport: true });   // copy-path : le poster vit dans la fallback
  const sv = createSceneVideo(dev, { timers: fakeTimers().timers });
  const w = wired(sv);
  const el = fakeVideoEl();                                // AUCUNE metadata encore
  const poster = { width: 32, height: 18, close() {} };
  sv.loadVideo('k', el, { poster });
  assert.deepEqual(w.readies, ['k'], 'ready IMMÉDIAT (le poster suffit — le mount re-feed, le quad apparaît)');
  assert.deepEqual(made.textures[0].d.size, [32, 18], 'fallbackTex aux dims POSTER');
  assert.equal(made.copies.length, 1, 'poster copié');
  assert.deepEqual([made.copies[0].src, made.copies[0].size], [poster, { width: 32, height: 18 }], 'source = le poster, size exacte');
  assert.equal(sv.asset('k').texture, made.textures[0], 'asset sert le poster (branche fallback — l\'externe PRIMERA à la 1re frame, pin O4)');
  el.videoWidth = 32; el.videoHeight = 18; el.fire('loadedmetadata');
  assert.deepEqual(w.readies, ['k'], 'metadata MÊME-dims : SILENCIEUX (zéro double-notify)');
  // scénario DIVERGENT : poster 32×18 mais la vidéo réelle fait 64×36
  const el2 = fakeVideoEl();
  sv.loadVideo('k2', el2, { poster });
  el2.videoWidth = 64; el2.videoHeight = 36; el2.fire('loadedmetadata');
  assert.deepEqual(sv.asset('k2'), { texture: null, w: 64, h: 36, ext: 'k2' }, 'dims VIDÉO autoritaires ; la tex poster divergente DÉTRUITE (re-créée au besoin — 1 frame de vide consignée)');
  assert.equal(w.readies.filter((k) => k === 'k2').length, 2, 'ready(poster) + NOTIFY(re-cadrage) = 2 émissions exactement');
  assert.equal(made.textures.filter((t) => t.destroyed).length, 1, 'la tex divergente est détruite (celle de k vit)');
  // purge c-r3 F1 : CHAQUE terme du OU de divergence re-cadre SEUL (les jumeaux du clamp —
  // un poster au bon w mais mauvais h ne re-cadrerait jamais : copie tronquée à jamais)
  const el3 = fakeVideoEl();
  sv.loadVideo('k3', el3, { poster });                     // poster 32×18
  el3.videoWidth = 32; el3.videoHeight = 44; el3.fire('loadedmetadata');   // MÊME largeur, hauteur ≠
  assert.deepEqual(sv.asset('k3'), { texture: null, w: 32, h: 44, ext: 'k3' }, 'hauteur SEULE divergente ⇒ re-cadrage (le terme h du OU est porteur)');
  assert.equal(w.readies.filter((k) => k === 'k3').length, 2, 'ready(poster) + notify(re-cadrage h)');
  const el4 = fakeVideoEl();
  sv.loadVideo('k4', el4, { poster });
  el4.videoWidth = 80; el4.videoHeight = 18; el4.fire('loadedmetadata');   // largeur ≠, MÊME hauteur
  assert.deepEqual(sv.asset('k4'), { texture: null, w: 80, h: 18, ext: 'k4' }, 'largeur SEULE divergente ⇒ re-cadrage (le terme w du OU est porteur)');
  assert.equal(w.readies.filter((k) => k === 'k4').length, 2, 'ready(poster) + notify(re-cadrage w)');
  // purge c-r3 F2 : la garde dims du poster loadVideo (le jumeau de la garde frames D)
  const el5 = fakeVideoEl();
  const before5 = { copies: made.copies.length, tex: made.textures.length };
  sv.loadVideo('k5', el5, { poster: { width: 0, height: 0, close() {} } });
  assert.deepEqual(w.readies.filter((k) => k === 'k5'), [], 'poster 0-dim IGNORÉ : pas de ready poster (la source attendra son metadata — jamais une tex [0,0])');
  assert.equal(made.copies.length, before5.copies, 'zéro copie du poster invalide');
  assert.equal(made.textures.length, before5.tex, 'zéro texture créée');
  // purge c-r4 (A-r4 G1/G2) : chaque TERME de la garde ET rejette SEUL — le cas {0,0}
  // fait échouer les DEUX termes à la fois et ne discrimine pas les jumeaux ; un poster
  // asymétrique type-légal {32,0}/{0,18} passerait sinon (tex [32,0] + copyExternal =
  // validation GPU au réel)
  const el6 = fakeVideoEl();
  const before6 = { copies: made.copies.length, tex: made.textures.length };
  sv.loadVideo('k6', el6, { poster: { width: 32, height: 0, close() {} } });
  assert.deepEqual([w.readies.filter((k) => k === 'k6'), made.copies.length - before6.copies, made.textures.length - before6.tex], [[], 0, 0], 'poster {32,0} REJETÉ (le terme height rejette SEUL)');
  const el7 = fakeVideoEl();
  sv.loadVideo('k7', el7, { poster: { width: 0, height: 18, close() {} } });
  assert.deepEqual([w.readies.filter((k) => k === 'k7'), made.copies.length - before6.copies, made.textures.length - before6.tex], [[], 0, 0], 'poster {0,18} REJETÉ (le terme width rejette SEUL)');
});

// ── M15 — T5V.c memo intra-tâche : la matrice multi-clés ──────────────────────
test('M15 memo intra-tâche : 2 clés = 2 imports (JAMAIS unifiées), même clé ×N = 1, frontière de tâche ré-importe, poster-frames servi avant la 1re VideoFrame', async () => {
  const { dev, made } = fakeDevice();
  const ft = fakeTimers();
  const sv = createSceneVideo(dev, { timers: ft.timers });
  wired(sv);
  const elA = fakeVideoEl({ w: 2, h: 2 });
  const elB = fakeVideoEl({ w: 3, h: 3 });
  sv.loadVideo('a', elA);
  sv.loadVideo('b', elB);
  const a1 = sv.extFrame('a');
  const a2 = sv.extFrame('a');
  const b1 = sv.extFrame('b');
  assert.equal(made.imports, 2, '2 clés = 2 imports ; même clé ×2 = 1 (le memo est PAR CLÉ)');
  assert.ok(a1 === a2 && b1 !== a1 && a1.src === elA && b1.src === elB, 'chaque clé SON objet, SA source — jamais un mélange');
  await tick();
  const a3 = sv.extFrame('a');
  assert.ok(a3 !== a1, 'tâche suivante : ré-import');
  assert.equal(made.imports, 3, 'compte exact');
  // poster côté frames : servi via fallback jusqu'à la 1re VideoFrame
  const { dev: d2, made: m2 } = fakeDevice({ noImport: true });
  const sv2 = createSceneVideo(d2, { timers: fakeTimers().timers });
  wired(sv2);
  sv2.loadFrames('s', { w: 8, h: 4, next: () => null, poster: { width: 8, height: 4, close() {} } });
  assert.equal(m2.copies.length, 1, 'poster frames copié à la fallback (dims fournies AUTORITAIRES)');
  assert.equal(sv2.asset('s').texture, m2.textures[0], 'servi via fallback jusqu\'à la 1re VideoFrame');
});

// ── M16 — purge c-r1 finding A : jamais un import/une copie SANS frame présentée ──
test('M16 poster×zéro-copie : readyState<2 ⇒ AUCUN import (extOk préservé), l\'ext prime à la 1re frame PRÉSENTÉE ; copy-path : pas de copie sans frame (le poster reste)', () => {
  const { dev, made } = fakeDevice();
  const sv = createSceneVideo(dev, { timers: fakeTimers().timers });
  const w = wired(sv);
  const el = fakeVideoEl();                                // AUCUNE frame — et l'élément EXPOSE readyState (modèle réel)
  el.readyState = 0;
  const poster = { width: 16, height: 9, close() {} };
  sv.loadVideo('k', el, { poster });
  assert.deepEqual(w.readies, ['k'], 'poster ⇒ ready immédiat (le DRAW est disponible)');
  assert.equal(sv.extFrame('k'), null, 'prêt MAIS aucune frame vidéo : null (le quad vit sur la fallback poster)');
  assert.equal(made.imports, 0, 'ZÉRO essai d\'import — au réel il JETTE sur un élément sans frame et le catch tuerait extOk À JAMAIS (finding A c-r1 : le zéro-copie serait perdu dans le scénario CIBLE du poster)');
  assert.equal(sv.counters().extFallbacks, 0, 'extOk PRÉSERVÉ (aucune bascule copy)');
  el.videoWidth = 16; el.videoHeight = 9; el.readyState = 1; el.fire('loadedmetadata');
  assert.equal(sv.extFrame('k'), null, 'metadata (HAVE_METADATA=1) : dims connues mais toujours PAS de frame — toujours null');
  assert.equal(made.imports, 0, 'toujours zéro import (le gate est readyState≥2, pas les dims)');
  el.readyState = 2;                                       // HAVE_CURRENT_DATA : une frame est présentée
  const e = sv.extFrame('k');
  assert.ok(e != null && e.src === el, '1re frame PRÉSENTÉE ⇒ l\'import court — l\'ext PRIME sur le poster (pin O4 côté unités)');
  assert.equal(made.imports, 1, 'l\'import à la frame, jamais avant');
  { // jambe copy-path : le MÊME gate protège la copie (poster jamais écrasé par du vide)
    const { dev: d2, made: m2 } = fakeDevice({ noImport: true });
    const sv2 = createSceneVideo(d2, { timers: fakeTimers().timers });
    wired(sv2);
    const el2 = fakeVideoEl();
    el2.readyState = 0;
    sv2.loadVideo('k', el2, { poster });
    assert.equal(m2.copies.length, 1, 'la copie POSTER seule au chargement');
    el2.beat();
    assert.equal(m2.copies.length, 1, 'battement SANS frame : pas de copie (ni écrasement du poster ni copyError gratuite)');
    el2.videoWidth = 16; el2.videoHeight = 9; el2.readyState = 2;
    el2.beat();
    assert.equal(m2.copies.length, 2, 'frame présentée ⇒ le copy-path repart');
  }
});

// ── M17 — purge c-r1 2a/D : memo × replace même-tâche + gardes poster frames ─────
test('M17 memo×replace même-tâche : l\'objet de l\'ANCIENNE source JAMAIS re-servi (clé purgée du memo) ; poster frames 0-dim ignoré ; poster plus grand BORNÉ à la tex', () => {
  const { dev, made } = fakeDevice();
  const ft = fakeTimers();
  const sv = createSceneVideo(dev, { timers: ft.timers });
  wired(sv);
  const f1 = fakeFrame(4, 2);
  sv.loadFrames('k', { w: 4, h: 2, next: () => f1, fps: 30 });
  ft.fireNext();                                           // sert f1
  const e1 = sv.extFrame('k');
  assert.equal(e1.src, f1, 'source A servie (import 1)');
  const f2 = fakeFrame(4, 2);
  sv.loadFrames('k', { w: 4, h: 2, next: () => f2, fps: 30 });   // REPLACE dans la MÊME tâche
  assert.equal(sv.extFrame('k'), null, 'même tâche post-replace : null — JAMAIS l\'import de l\'ancienne source (le memo est purgé de la clé ; finding 2a c-r1 : sinon 1 frame de l\'ANCIENNE vidéo servie à la nouvelle)');
  ft.fireNext();                                           // la remplaçante sert f2
  const e2 = sv.extFrame('k');
  assert.ok(e2 != null && e2.src === f2 && e2 !== e1, 'la NOUVELLE source sert SON objet');
  assert.equal(made.imports, 2, '2 imports réels (jamais un hit trans-source)');
  { // garde D : un poster sans dims n'entre JAMAIS dans copyExternal (size ≤ 0 = erreur GPU au réel)
    const { dev: d2, made: m2 } = fakeDevice({ noImport: true });
    const sv2 = createSceneVideo(d2, { timers: fakeTimers().timers });
    wired(sv2);
    sv2.loadFrames('z', { w: 8, h: 4, next: () => null, poster: { width: 0, height: 0, close() {} } });
    assert.equal(m2.copies.length, 0, 'poster 0-dim IGNORÉ (garde symétrique loadVideo/loadFrames)');
    assert.deepEqual(sv2.asset('z'), { texture: null, w: 8, h: 4, ext: 'z' }, 'la source VIT (seul le poster invalide est écarté)');
  }
  { // clamp (mutant T5VC-poster-clamp) : la copie d'un poster 9×7 sur une tex 4×2 est BORNÉE
    const { dev: d3, made: m3 } = fakeDevice({ noImport: true });
    const sv3 = createSceneVideo(d3, { timers: fakeTimers().timers });
    wired(sv3);
    sv3.loadFrames('c', { w: 4, h: 2, next: () => null, poster: { width: 9, height: 7, close() {} } });
    assert.deepEqual(m3.copies[0].size, { width: 4, height: 2 }, 'poster PLUS GRAND que la tex : copie bornée aux dims tex — jamais hors-bornes (au réel : validation error copyExternal)');
  }
  { // purge c-r4 (A-r4 G3/G4) : les jumeaux de la garde frames — chaque terme rejette SEUL
    const { dev: d5, made: m5 } = fakeDevice({ noImport: true });
    const sv5 = createSceneVideo(d5, { timers: fakeTimers().timers });
    wired(sv5);
    sv5.loadFrames('w0', { w: 8, h: 4, next: () => null, poster: { width: 9, height: 0, close() {} } });
    assert.equal(m5.copies.length, 0, 'poster frames {9,0} REJETÉ (le terme height rejette SEUL — sinon copie {8,0} au réel)');
    sv5.loadFrames('h0', { w: 8, h: 4, next: () => null, poster: { width: 0, height: 5, close() {} } });
    assert.equal(m5.copies.length, 0, 'poster frames {0,5} REJETÉ (le terme width rejette SEUL)');
  }
  { // la garde ready d'extFrame reste LOAD-BEARING côté frames (framePresented la subsume côté video)
    const { dev: d4, made: m4 } = fakeDevice();
    const ft4 = fakeTimers();
    const sv4 = createSceneVideo(d4, { timers: ft4.timers });
    wired(sv4);
    const fz = fakeFrame(2, 2);
    sv4.loadFrames('u', { w: 0, h: 0, next: () => fz, fps: 30 });
    ft4.fireNext();                                        // cur se peuple MÊME sans ready (dims 0)
    assert.equal(sv4.extFrame('u'), null, 'source JAMAIS prête (dims 0) : extFrame null même avec une frame vivante — asset() null ⇒ aucun draw, l\'ext ne sert pas non plus (mutant ready-guard)');
    assert.equal(m4.imports, 0, 'zéro import d\'une source non-prête');
  }
});
