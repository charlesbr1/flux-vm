// src/flux/lang/limits.test.mjs — N_max dynamique PAR-CIBLE (§3.2.7, étape 2).
//
// Invariant central : nMax n'apparaît QUE dans la validation (rejet-si-dépasse), jamais dans un
// octet calculé ⇒ un programme accepté sous deux cibles produit un DAG identique. Seule
// l'ACCEPTATION varie ; le compilateur enregistre maxLen (période réelle max) pour le loader-gate.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceToDag } from '../display/indicator.ts';
import { TARGET_BROWSER, TARGET_SERVER, N_MAX, N_MAX_SERVER } from './limits.ts';

test('N_max par-cible : le SERVEUR accepte une période que le NAVIGATEUR rejette', () => {
  const src = 'plot ema(close, 50000)'; // 10 000 < 50 000 ≤ 100 000
  const browser = sourceToDag(src, TARGET_BROWSER);
  const server = sourceToDag(src, TARGET_SERVER);
  assert.equal(browser.ok, false, `navigateur (nMax=${N_MAX}) doit REJETER période 50000`);
  assert.ok(browser.diagnostics.some((d) => /N_max/.test(d.message)), 'diagnostic mentionne N_max');
  assert.equal(server.ok, true, `serveur (nMax=${N_MAX_SERVER}) doit ACCEPTER période 50000`);
});

test('N_max par-cible : DÉFAUT = navigateur (rétrocompatible, byte-identique)', () => {
  // sans cible explicite ⇒ TARGET_BROWSER ; période 50000 rejetée comme avant l'étape 2.
  assert.equal(sourceToDag('plot ema(close, 50000)').ok, false);
  assert.equal(sourceToDag('plot ema(close, 200)').ok, true);
});

test('N_max par-cible : maxLen = période RÉELLE max (borne-haute de knob comprise)', () => {
  const constPeriod = sourceToDag('plot ema(close, 200)', TARGET_BROWSER);
  assert.ok(constPeriod.ok); assert.equal(constPeriod.maxLen, 200, 'const → maxLen = la période');

  const knob = sourceToDag('plot ema(close, input(14, 2..500))', TARGET_BROWSER);
  assert.ok(knob.ok); assert.equal(knob.maxLen, 500, 'knob → maxLen = la borne HAUTE (hi), pas le défaut');

  const noKernel = sourceToDag('plot close', TARGET_BROWSER);
  assert.ok(noKernel.ok); assert.equal(noKernel.maxLen, 0, 'aucun kernel → maxLen 0');

  const twoKernels = sourceToDag('plot ema(close, 30)\nplot sma(close, 90)', TARGET_BROWSER);
  assert.ok(twoKernels.ok); assert.equal(twoKernels.maxLen, 90, 'maxLen = MAX sur tous les kernels');

  // finding revue pass-1, RÉÉCRIT en P2.5 (revue P3-B F1) : le plafond RÉEL d'un knob de longueur
  // NON borné n'est plus nMax mais la borne IMPLICITE implicitLenHi(def, lo) — l'allocation wasm
  // est `effHi ?? nMax` et effHi est TOUJOURS défini pour un slot de longueur. maxLen la suit
  // (manifeste/loader-gate justes : un pack `input(14)` serveur chargeait à maxLen=100000 → refus
  // browser injustifié). maxLen=0 (l'ancien bug pass-1) resterait le pire : jamais 0 ici.
  const unbounded = sourceToDag('plot sma(close, input(14))', TARGET_BROWSER);
  assert.ok(unbounded.ok); assert.equal(unbounded.maxLen, 500, 'knob de longueur NON borné → maxLen = borne implicite (500)');
  const unboundedServer = sourceToDag('plot sma(close, input(14))', TARGET_SERVER);
  assert.ok(unboundedServer.ok); assert.equal(unboundedServer.maxLen, 500, 'idem SERVEUR — cap = CONSTANTE N_MAX, indépendant de la cible (invariant §3.2.7)');
  assert.equal(sourceToDag('plot sma(close, input(14, 1))', TARGET_BROWSER).maxLen,
    sourceToDag('plot sma(close, input(14, 1..500))', TARGET_BROWSER).maxLen,
    'implicite ≡ déclaré jusqu\'au manifeste (pack-niveau, P3-B F1)');
  // Régime K·⌈def⌉ > plancher (scellage P S1-A F1) : le swap des args implicitLenHi(def, lo)
  // → (lo, def) rendait 500 ici — tous les cas de CE test vivent au plancher (def ≤ 100).
  // def=150, lo=10 → 5·150 = 750, browser ≡ serveur (le tracking infer lenHiImplicit suit).
  assert.equal(sourceToDag('plot sma(close, input(150, 10))', TARGET_BROWSER).maxLen, 750, 'def>100 : maxLen = 5·⌈def⌉ = 750');
  assert.equal(sourceToDag('plot sma(close, input(150, 10))', TARGET_SERVER).maxLen, 750, 'def>100 : idem SERVEUR (invariant §3.2.7)');
  // knob-VALEUR non borné : PAS de borne implicite — maxLen vient des seuls kernels (ema 20)
  assert.equal(sourceToDag('plot ema(close, 20) * input(600)', TARGET_BROWSER).maxLen, 20, 'knob-VALEUR : maxLen intouché');
  // chemin RÉFÉRENTIEL (`k = input(…) ; sma(close, k)`) : lenHiImplicit doit SURVIVRE au bind.
  // Précision P3bis-A : ce chemin ne passe par AUCUN strip (Let et Ident sont des IDENTITÉS de
  // synth) — le strip cv/cvMax (« FUITE RÉFÉRENTIELLE ») ne concerne que la forme `input(<ident>)`
  // en position de DÉFAUT. L'épingle garde sa valeur : elle attraperait un futur re-strip du lookup.
  assert.equal(sourceToDag('k = input(14)\nplot sma(close, k)', TARGET_BROWSER).maxLen, 500, 'binding : borne implicite propagée');
  assert.equal(sourceToDag('k = input(600)\nplot ema(close, 20) * k', TARGET_BROWSER).maxLen, 20, 'binding : knob-VALEUR intouché');
  // CEIL (P3bis-A obs 2, pré-existant fixé) : hi déclaré FRACTIONNAIRE légal → maxLen = ⌈hi⌉
  // (= l'allocation réelle ; manifest.ts exige un maxLen ENTIER — 200.5 invalidait le pack au load)
  assert.equal(sourceToDag('plot sma(close, input(20, 5..200.5))', TARGET_BROWSER).maxLen, 201, 'hi fractionnaire → maxLen = ⌈hi⌉ = allocation');
});

test('N_max par-cible : DÉTERMINISME — un programme accepté sous 2 cibles → DAG identique', () => {
  const src = 'plot ema(close, 100)'; // accepté sous les deux
  const browser = sourceToDag(src, TARGET_BROWSER);
  const server = sourceToDag(src, TARGET_SERVER);
  assert.ok(browser.ok && server.ok);
  // nMax ne touche AUCUN octet calculé : le graphe est identique (gate I7 indépendant de la cible).
  assert.deepEqual(browser.dag.nodes, server.dag.nodes, 'nMax ne change pas le graphe d’un programme accepté');
  assert.equal(browser.maxLen, server.maxLen, 'maxLen (période réelle) indépendant de la cible');
});
