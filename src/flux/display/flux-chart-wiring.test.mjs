// src/flux/display/flux-chart-wiring.test.mjs — S4 : la glue chart ⇄ service (activation flotte).
// Unités PURES sur bridge/service factices (le chemin prod complet register → setActive →
// compute → flotte est gaté dans flux-service.test.mjs ; ici : câblage, coalescence,
// dégradations totales, ordre du repaint).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wireFluxToChart, chartRepaintOf } from './flux-chart-wiring.ts';

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

/** service factice : capture les déclarations setActive. */
function fakeService() {
  const calls = [];
  return { calls, setActive: (insts) => calls.push(insts) };
}

/** bridge factice : bus 1-événement + instances mutables. */
function fakeBridge(instances = []) {
  const subs = new Set();
  return {
    instances,
    listCalls: 0,
    emit() { for (const cb of [...subs]) cb(); },
    subscribers: () => subs.size,
    listInstances() { this.listCalls++; return this.instances; },
    subscribe(event, cb) {
      assert.equal(event, 'instancesChanged', 'la glue n’écoute QUE instancesChanged');
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

test('wiring S4 — sync initial + re-déclaration à chaque instancesChanged, rafales COALESCÉES', async () => {
  const svc = fakeService();
  const bridge = fakeBridge([{ type: 'flux:a', cfg: {}, visible: true }]);
  const unwire = wireFluxToChart(svc, bridge, { debounceMs: 0 });
  assert.equal(svc.calls.length, 0, 'la déclaration initiale est différée (debounce trailing — jamais synchrone dans le constructeur)');
  await flushMicrotasks();
  assert.equal(svc.calls.length, 1, 'sync initial : l’état présent AVANT le câblage est déclaré');
  assert.deepEqual(svc.calls[0], bridge.instances);
  // rafale (applyLayout émet N fois) : UNE déclaration par flush
  bridge.instances = [{ type: 'flux:a', cfg: {}, visible: true }, { type: 'flux:b', cfg: {}, visible: true }];
  bridge.emit();
  bridge.emit();
  bridge.emit();
  await flushMicrotasks();
  assert.equal(svc.calls.length, 2, 'trois émissions synchrones ⇒ UNE déclaration (debounce trailing)');
  assert.deepEqual(svc.calls[1], bridge.instances);
  // décâblage : désabonné + set relâché
  unwire();
  assert.equal(bridge.subscribers(), 0, 'désabonné');
  assert.equal(svc.calls.length, 3, 'le décâblage relâche le set (setActive([]))');
  assert.deepEqual(svc.calls[2], []);
  bridge.emit();
  await flushMicrotasks();
  assert.equal(svc.calls.length, 3, 'plus AUCUNE déclaration après décâblage');
  unwire(); // idempotent
  assert.equal(svc.calls.length, 3);
});

test('wiring S4 — bridges PARTIELS/dégénérés : null (re-tentable), jamais un throw', async () => {
  const svc = fakeService();
  for (const bad of [undefined, {}, { listInstances: () => [] }, { subscribe: () => () => {} }]) {
    assert.equal(wireFluxToChart(svc, bad, { debounceMs: 0 }), null, 'rien câblé ⇒ null — un `unwire ??=` re-tentera');
  }
  // subscribe qui JETTE : câblage abandonné proprement (null aussi)
  const throwing = { listInstances: () => [], subscribe: () => { throw new Error('bus cassé'); } };
  assert.equal(wireFluxToChart(svc, throwing, { debounceMs: 0 }), null);
  await flushMicrotasks();
  assert.equal(svc.calls.length, 0, 'aucune déclaration sur bridge inutilisable');
});

test('wiring S4 — listInstances qui JETTE : émission absorbée, la suivante re-synchronise', async () => {
  const svc = fakeService();
  let throwNext = true;
  const subs = new Set();
  const bridge = {
    listInstances() {
      if (throwNext) { throwNext = false; throw new Error('hôte en vrac'); }
      return [{ type: 'flux:a', cfg: {}, visible: true }];
    },
    subscribe(_e, cb) { subs.add(cb); return () => subs.delete(cb); },
  };
  const unwire = wireFluxToChart(svc, bridge, { debounceMs: 0 });
  await flushMicrotasks(); // sync initial : listInstances jette → absorbé
  assert.equal(svc.calls.length, 0, 'le throw hôte est absorbé (pas de déclaration corrompue)');
  for (const cb of subs) cb();
  await flushMicrotasks();
  assert.equal(svc.calls.length, 1, 'l’émission suivante re-synchronise');
  unwire();
});

test('wiring S4 — un setActive qui JETTE ne casse ni le bus ni le décâblage', async () => {
  const bridge = fakeBridge([{ type: 'flux:a', cfg: {}, visible: true }]);
  const svc = { setActive: () => { throw new Error('service en vrac'); } };
  const unwire = wireFluxToChart(svc, bridge, { debounceMs: 0 });
  await flushMicrotasks(); // sync initial : setActive jette → absorbé
  bridge.emit();
  await flushMicrotasks();
  unwire(); // le setActive([]) du décâblage jette aussi → absorbé
  assert.equal(bridge.subscribers(), 0, 'désabonné malgré les throws service');
});

test('repaint S4 — invalidate PUIS resize (l’ordre du port.reRender), getter résolu à l’appel, total', () => {
  const seq = [];
  let chart = { invalidate: () => seq.push('invalidate'), resize: () => seq.push('resize') };
  const repaint = chartRepaintOf(() => chart);
  repaint();
  assert.deepEqual(seq, ['invalidate', 'resize'], 'frame invalidé AVANT le render planifié — le re-pull est un full render');
  // le chart est REMPLACÉ après la création du service : le getter suit
  const seq2 = [];
  chart = { invalidate: () => seq2.push('invalidate'), resize: () => seq2.push('resize') };
  repaint();
  assert.deepEqual(seq2, ['invalidate', 'resize'], 'résolu à l’appel, pas à la création');
  // bridges partiels / démontés / jetants : jamais un throw
  chart = undefined;
  repaint();
  chart = {};
  repaint();
  chart = { invalidate: () => { throw new Error('démonté'); }, resize: () => seq.push('resize-après-throw') };
  repaint();
  assert.equal(seq.includes('resize-après-throw'), false, 'un invalidate qui jette court-circuite le resize (paire atomique, absorbée)');
});

test('wiring S4 — DEBOUNCE trailing : une rafale espacée repousse le timer, l\'accalmie déclare UNE fois', (t) => {
  // DÉFLAKE (audit F5) : l'ancienne version misait des `setTimeout` réels (20+20 ms) contre un
  // debounce de 50 ms puis ASSERTAIT UN NÉGATIF (calls.length===0) — une pause boucle-d'événements
  // > 50 ms entre la 1re émission et l'assert faisait tirer le timer trop tôt → 1, faux-rouge. Le
  // `sync` et l'`unwire` du module sont SYNCHRONES (seul le debounce est un setTimeout) ⇒ des timers
  // simulés rendent la rafale DÉTERMINISTE (temps virtuel, aucune horloge murale).
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const svc = fakeService();
  const bridge = fakeBridge([{ type: 'flux:a', cfg: {}, visible: true }]);
  const unwire = wireFluxToChart(svc, bridge, { debounceMs: 50 });
  // le schedule initial (au wire) est PURGÉ par la 1re émission avant d'avoir pu déclarer.
  // rafale : 3 émissions espacées SOUS le debounce — chaque émission repousse le timer.
  bridge.emit();                 // timer → tir @ +50
  t.mock.timers.tick(20);        // t=20 : rien
  bridge.emit();                 // clear + timer → tir @ +50
  t.mock.timers.tick(20);        // t=40 : rien
  bridge.emit();                 // clear + timer → tir @ +50
  assert.equal(svc.calls.length, 0, 'pendant la rafale : AUCUNE déclaration (chaque émission a repoussé le timer)');
  t.mock.timers.tick(50);        // accalmie : le trailing déclare UNE fois
  assert.equal(svc.calls.length, 1, 'l\'accalmie déclare UNE fois');
  // le décâblage ANNULE un timer en vol : jamais une déclaration posthume
  bridge.emit();                 // timer en vol → tir @ +50
  unwire();                      // annule le timer en vol + setActive([]) SYNCHRONE
  t.mock.timers.tick(500);       // large : aucun timer posthume ne doit tirer
  assert.equal(svc.calls.length, 2, 'unwire : le setActive([]) final, PAS la déclaration en vol annulée');
  assert.deepEqual(svc.calls[1], []);
  unwire();
});
