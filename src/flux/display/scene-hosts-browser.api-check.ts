// src/flux/display/scene-hosts-browser.api-check.ts — probes de TYPE (jamais exécuté,
// le patron pipeline-descriptors.api-check). Purge c-r1 finding B : la façade hosts est
// LE seul point typé de la vidéo (l'e2e passe en .mjs non typé — un argument re-perdu y
// resterait invisible) ; tsc garde ici la SIGNATURE de bout en bout.
import type { BrowserSceneHosts } from './scene-hosts-browser.ts';

declare const hosts: BrowserSceneHosts;
declare const el: HTMLVideoElement;
declare const bmp: ImageBitmap;

// #1 — loadVideo accepte et forwarde un poster (TS2554 si la façade re-perd le 3e argument)
hosts.loadVideo('k', el, { poster: bmp });
// #2 — loadFrames accepte poster dans src (TS2353 si le champ re-disparaît du type)
hosts.loadFrames('k', { w: 1, h: 1, next: () => null, poster: bmp });

export {};
