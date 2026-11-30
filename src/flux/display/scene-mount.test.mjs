// src/flux/display/scene-mount.test.mjs — T3.c-ii : viewFrom (la SEULE logique pure du
// mount — la glue canvas/device est browser-only, couverte par l'e2e). La SONDE
// d'affinité (linéaire vs LOG) est LE point porteur : une affine fausse en log
// déplacerait chaque marqueur data-space. Le mode global (render-singletons, défaut
// 'log') est fixé EXPLICITEMENT par le test — jamais dépendant de l'ambiant.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewFrom, subPaneClip } from './scene-mount.ts';
import { setDefaultScaleMode, getDefaultScaleMode } from '../../chart-render/render-singletons.ts';

const LIN = { svg: null, padX: 40, padR: 60, padT: 20, chartH: 300, slot: 10, viewStart: 100, viewEnd: 160, priceMin: 0, priceMax: 300 };

test('V1 viewFrom : la sonde d affinité route linéaire (affine data-space) vs LOG (projecteur exact)', () => {
  const prev = getDefaultScaleMode();
  try {
    setDefaultScaleMode('linear');
    const v = viewFrom(LIN, 800);
    assert.ok(v);
    assert.equal(v.yProject, undefined, 'linéaire : PAS de projecteur (fast-path data-space)');
    assert.equal(v.sx, 10, 'sx = slot');
    assert.ok(Number.isFinite(v.sy) && v.sy < 0, 'sy affine (y-bas : prix haut = y bas)');
    assert.deepEqual([v.i0, v.i1], [92, 168], 'fenêtre = vue ± marge 8');
    assert.deepEqual(v.rect, { x: 40, y: 20, w: 700, h: 300 });
    // LOG : la sonde (3e point hors affine ; y(0) = NaN en log) bascule au projecteur exact
    setDefaultScaleMode('log');
    const vl = viewFrom({ ...LIN, priceMin: 1 }, 800);
    assert.ok(vl && typeof vl.yProject === 'function', 'log : projecteur EXACT fourni');
    const d1 = vl.yProject(10) - vl.yProject(1);
    const d2 = vl.yProject(100) - vl.yProject(10);
    assert.ok(Math.abs(d2 - d1) < 1e-9, 'décades équidistantes = la signature log');
  } finally {
    setDefaultScaleMode(prev);
  }
});

test('V2 viewFrom : garde-fous — slot 0 / largeur 0 = null (pré-render, jamais un NaN)', () => {
  assert.equal(viewFrom({ ...LIN, slot: 0 }, 800), null);
  assert.equal(viewFrom(LIN, 0), null);
});

// ── V3 — blindage T3.c : pins EXACTS de viewFrom (le contrat affine que le packer
// consomme, bornes des gardes, branche LOG neutre) ──

import { barToX, priceToY } from '../../chart-render/chart-coords.ts';

test('V3 viewFrom : le CONTRAT affine exact — barToX ≡ sx·k+tx, priceToY ≡ sy·p+ty (linéaire)', () => {
  const prev = getDefaultScaleMode();
  try {
    setDefaultScaleMode('linear');
    const v = viewFrom(LIN, 800);
    for (const k of [0, 1, 7]) assert.ok(Math.abs(barToX(LIN, k) - (v.sx * k + v.tx)) < 1e-9, `x(${k})`);
    for (const p of [0, 1, 2, 150]) assert.ok(Math.abs(priceToY(LIN, p) - (v.sy * p + v.ty)) < 1e-9, `y(${p})`);
    // bornes des gardes : svgW et slot juste au-dessus de 0 restent SERVIS
    assert.ok(viewFrom(LIN, 1), 'svgW=1 > 0 : vue servie');
    assert.ok(viewFrom({ ...LIN, slot: 0.5 }, 800), 'slot=0.5 > 0 : vue servie');
    // i0 clampe à 0 (viewStart − marge < 0)
    assert.equal(viewFrom({ ...LIN, viewStart: 3, viewEnd: 20 }, 800).i0, 0, 'i0 = max(0, …)');
    // branche LOG : sy/ty = FINGERPRINT priceMax/priceMin (amendé au blindage T4.d,
    // ruling owner — l affine neutre 1/0 rendait le pan vertical INVISIBLE à viewEq)
    setDefaultScaleMode('log');
    const vl = viewFrom({ ...LIN, priceMin: 1 }, 800);
    assert.equal(vl.sy, 300, 'log : sy = priceMax (fingerprint, inerte au vp)');
    assert.equal(vl.ty, 1, 'log : ty = priceMin');
    assert.equal(typeof vl.yProject, 'function');
  } finally {
    setDefaultScaleMode(prev);
  }
});

test('V4 viewFrom : LOG — sy/ty portent le FINGERPRINT du domaine y (le pan vertical repacke)', () => {
  // r7 T4.c (hors-scope adjugé) → RULING owner : fix au blindage T4.d. viewEq ne
  // compare pas yProject et l ancien viewFrom gelait sy:1/ty:0 en log ⇒ un pan/zoom
  // VERTICAL en log ne changeait AUCUN champ comparé → pas de repack → y périmé.
  // Fix : sy/ty inertes en log (packer tout-px) = fingerprint priceMax/priceMin.
  const prev = getDefaultScaleMode();
  try {
    setDefaultScaleMode('log');
    const a = viewFrom({ ...LIN, priceMin: 1, priceMax: 300 }, 800);
    const b = viewFrom({ ...LIN, priceMin: 2, priceMax: 600 }, 800); // pan/zoom vertical
    assert.ok(a && typeof a.yProject === 'function' && b && typeof b.yProject === 'function', 'précondition ARMÉE : mode log aux deux vues');
    assert.deepEqual([a.sy, a.ty], [300, 1], 'sy/ty = priceMax/priceMin (le fingerprint, inertes au vp en log)');
    assert.ok(a.sy !== b.sy && a.ty !== b.ty, 'le pan vertical CHANGE le fingerprint — viewEq le voit, le repack suit');
    setDefaultScaleMode('linear');
    const l = viewFrom(LIN, 800);
    assert.ok(l && l.sy < 0 && l.yProject === undefined, 'contrôle : le linéaire garde l affine réelle (pas de fingerprint)');
  } finally {
    setDefaultScaleMode(prev);
  }
});

// ── V5 — T7.b b3a : l'axe VOLUME — yVol projette la bande hôte, absent ⇒ byte-neutre ──

test('V5 viewFrom : axe VOLUME — yVol projette la bande hôte 0→maxV ; absent/maxV≤0 ⇒ pas de yVol', () => {
  const prev = getDefaultScaleMode();
  try {
    setDefaultScaleMode('linear'); // yVol est INDÉPENDANT du mode prix, mais on fixe l'ambiant (discipline du fichier)
    // la bande : volBottom = bas du plot (padT+chartH), volH = 22% ; y(v) = volBottom − min((v/maxV)·volH, chartH·2)
    const vb = { maxV: 1000, volBottom: 320, volH: 66 };
    const v = viewFrom(LIN, 800, { volBand: vb });
    assert.ok(v && typeof v.yVol === 'function', 'volBand fourni ⇒ yVol présent');
    assert.equal(v.yVol(0), 320, 'v=0 → bas de la bande (volBottom)');
    assert.equal(v.yVol(1000), 320 - 66, 'v=maxV → haut de la bande (volBottom − volH)');
    assert.equal(v.yVol(500), 320 - 33, 'v=maxV/2 → milieu');
    assert.equal(v.yVol(1e9), 320 - Math.min((1e9 / 1000) * 66, 300 * 2), 'v ≫ maxV → clampé chartH·2 (anti-flou)');
    assert.equal(v.yVol(NaN), null, 'v non-fini → null (fini-ou-null défensif, patron T6R.a)');
    // ABSENT ⇒ SceneViewBox byte-identique (pas de champ yVol) : le coord volume skippera
    assert.equal(viewFrom(LIN, 800).yVol, undefined, 'pas d\'axes ⇒ pas de yVol');
    assert.equal(viewFrom(LIN, 800, {}).yVol, undefined, 'axes sans volBand ⇒ pas de yVol');
    assert.equal(viewFrom(LIN, 800, { volBand: null }).yVol, undefined, 'volBand null (aucun indicateur volume) ⇒ pas de yVol');
    assert.equal(viewFrom(LIN, 800, { volBand: { maxV: 0, volBottom: 320, volH: 66 } }).yVol, undefined, 'maxV≤0 (bande dégénérée) ⇒ pas de yVol');
  } finally {
    setDefaultScaleMode(prev);
  }
});

// ── V6/V7 — T7.b b3b : l'axe SOUS-PANE (yPane scale-match) + le clip-union ──────

test('V6 viewFrom : axe SOUS-PANE — yPane matche l\'échelle à une pane hôte + projette ; sinon skip', () => {
  const panes = [
    { key: 'rsi#0', top: 340, h: 100, vMin: 0, vMax: 100, paneScale: 'fixed' },
    { key: 'cci#0', top: 460, h: 80, vMin: -200, vMax: 200, paneScale: 'auto-absmax' },
  ];
  const v = viewFrom(LIN, 800, { panes });
  assert.ok(v && typeof v.yPane === 'function', 'panes fournies ⇒ yPane présent');
  const rsiY = (val) => 340 + 4 + ((100 - val) / 100) * (100 - 8); // top+4+((vMax−v)/(vMax−vMin))·(h−8)
  assert.equal(v.yPane(70, { t: 'fixed', lo: 0, hi: 100 }), rsiY(70), 'fixed[0,100] → pane RSI (bande EXACTE), val 70');
  assert.equal(v.yPane(30, { t: 'fixed', lo: 0, hi: 100 }), rsiY(30), 'fixed[0,100] → pane RSI, val 30');
  const cciY = (val) => 460 + 4 + ((200 - val) / 400) * (80 - 8);
  assert.equal(v.yPane(50, { t: 'sym0' }), cciY(50), 'sym0 → pane auto-absmax (CCI)');
  // 1er-match si doublon d'échelle (ambiguïté documentée)
  const dup = viewFrom(LIN, 800, { panes: [panes[0], { key: 'stoch#0', top: 600, h: 100, vMin: 0, vMax: 100, paneScale: 'fixed' }] });
  assert.equal(dup.yPane(70, { t: 'fixed', lo: 0, hi: 100 }), rsiY(70), 'doublon [0,100] ⇒ la 1ʳᵉ pane (rsi), pas stoch');
  // AUCUN match ⇒ skip (null)
  assert.equal(v.yPane(25, { t: 'fixed', lo: 0, hi: 50 }), null, 'fixed[0,50] sans pane ⇒ skip');
  assert.equal(v.yPane(1, { t: 'around1' }), null, 'around1 ⇒ pas de match chart v1 (skip)');
  assert.equal(v.yPane(5, { t: 'auto' }), null, 'auto ⇒ skip');
  // ribbon (vMin null) ignorée au match
  assert.equal(viewFrom(LIN, 800, { panes: [{ key: 'rib', top: 340, h: 100, vMin: null, vMax: null, paneScale: 'ribbon' }] }).yPane(50, { t: 'sym0' }), null, 'ribbon (pas de bande) ⇒ pas de match');
  // ABSENT ⇒ pas de yPane (byte-neutre)
  assert.equal(viewFrom(LIN, 800).yPane, undefined, 'pas de panes ⇒ pas de yPane');
  assert.equal(viewFrom(LIN, 800, { panes: [] }).yPane, undefined, 'panes vides ⇒ pas de yPane');
});

test('V7 subPaneClip : le clip s\'étend au bas de la sous-pane la plus basse (union), x/y/w du plot', () => {
  const rect = { x: 40, y: 20, w: 700, h: 300 }; // plot : bas = 320
  const panes = [
    { key: 'a', top: 340, h: 100, vMin: 0, vMax: 100, paneScale: 'fixed' }, // bas = 440
    { key: 'b', top: 460, h: 80, vMin: -1, vMax: 1, paneScale: 'auto-absmax' }, // bas = 540 (le plus bas)
  ];
  const clip = subPaneClip(rect, panes);
  assert.deepEqual({ x: clip.x, y: clip.y, w: clip.w }, { x: 40, y: 20, w: 700 }, 'x/y/w = ceux du plot');
  assert.equal(clip.h, 540 - 20, 'h étendu jusqu\'au bas de la pane la plus basse (540) − y (20)');
  assert.equal(subPaneClip(rect, []).h, 300, 'aucune pane ⇒ clip = plot (h inchangé)');
  assert.equal(subPaneClip(rect, [{ key: 'x', top: 100, h: 50, vMin: 0, vMax: 1, paneScale: 'fixed' }]).h, 300, 'pane AU-DESSUS du bas du plot ⇒ h inchangé');
});

test('V8 viewFrom (purge A-r1) : yAxisFp fingerprint le DOMAINE non-prix (maxV + bandes de panes) — change avec la bande', () => {
  assert.equal(viewFrom(LIN, 800).yAxisFp, 0, 'aucun axe non-prix ⇒ fp = 0');
  assert.equal(viewFrom(LIN, 800, { volBand: { maxV: 1000, volBottom: 320, volH: 66 } }).yAxisFp, 1000, 'la bande volume (maxV) EST le fp');
  assert.notEqual(
    viewFrom(LIN, 800, { volBand: { maxV: 2000, volBottom: 320, volH: 66 } }).yAxisFp,
    viewFrom(LIN, 800, { volBand: { maxV: 1000, volBottom: 320, volH: 66 } }).yAxisFp,
    'maxV différent ⇒ fp différent (⇒ repack des coords vol pixel-bakés)');
  const p1 = viewFrom(LIN, 800, { panes: [{ key: 'r', top: 340, h: 100, vMin: 0, vMax: 100, paneScale: 'fixed' }] }).yAxisFp;
  const p2 = viewFrom(LIN, 800, { panes: [{ key: 'r', top: 340, h: 100, vMin: -50, vMax: 100, paneScale: 'auto-absmax' }] }).yAxisFp;
  assert.notEqual(p1, p2, 'un changement de bande de pane (vMin) change le fp');
  assert.equal(viewFrom(LIN, 800, { panes: [{ key: 'r', top: 340, h: 100, vMin: null, vMax: null, paneScale: 'ribbon' }] }).yAxisFp, 0, 'ribbon (pas de bande) ⇒ pas de contribution');
});
