// src/flux/editor/preview.test.mjs — H4 : le contrôleur de live-preview (bridge fake).
// Matrices : cycle ok/erreur/vide, stabilité d'instances (in-place vs diff), debounce +
// génération, last-valid, addToChart, bridge fautif, dispose. Horloge MANUELLE injectée.

import test from 'node:test';
import assert from 'node:assert/strict';
import { showForged, showForgedLong } from '../lang/show-forged.ts';
import { createPreviewController } from './preview.ts';

/** horloge manuelle : les timers ne tirent qu'à tick() */
function manualClock() {
  let seq = 0;
  const pending = new Map();
  return {
    setTimer: (fn) => { const id = ++seq; pending.set(id, fn); return id; },
    clearTimer: (id) => { pending.delete(id); },
    tick: () => { const fns = [...pending.values()]; pending.clear(); for (const f of fns) f(); },
    count: () => pending.size,
  };
}

/** bridge fake : registre + instances en mémoire, journal des appels ; typesOf/paramsOf pilotables */
function fakeBridge(typesOf = () => ['t0'], paramsOf = null) {
  let iSeq = 0;
  const live = new Set();
  const calls = { register: [], add: [], remove: [], update: [], invalidate: 0 };
  const b = {
    live, calls,
    register(source, id) { calls.register.push({ source, id }); return { ok: true, types: typesOf(source), skipped: [] }; },
    addInstance(type, cfg) { const id = `${type}#${++iSeq}`; live.add(id); calls.add.push({ type, id, cfg }); return id; },
    removeInstance(id) { live.delete(id); calls.remove.push(id); },
    updateInstance(id, patch) { calls.update.push({ id, patch }); },
    invalidate() { calls.invalidate++; },
  };
  if (paramsOf) b.inputParamsOf = paramsOf;                   // P1 : optionnel (les vieux fakes restent valides)
  return b;
}

const mk = (bridge, clock, opts = {}) => createPreviewController(bridge, { setTimer: clock.setTimer, clearTimer: clock.clearTimer, ...opts });

test('H4 cycle nominal — setSource → checking → tick idle → ok + register/add/invalidate', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot rsi(close, 14)');
  assert.equal(c.state().status, 'checking');
  assert.equal(b.calls.register.length, 0, 'rien avant l’idle');
  clock.tick();
  const st = c.state();
  assert.equal(st.status, 'ok');
  assert.deepEqual(st.types, ['t0']);
  assert.equal(st.instances.length, 1);
  assert.equal(b.calls.register[0].id, '__preview');
  assert.equal(b.calls.invalidate, 1);
  assert.ok(st.guarantees.includes('No-repaint'), 'garanties statiques affichées');
});

test('H4 stabilité — même set de types : update IN-PLACE (0 churn), re-register + invalidate', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot rsi(close, 14)'); clock.tick();
  const before = [...c.state().instances];
  c.setSource('plot rsi(close, 21)'); clock.tick();
  assert.deepEqual([...c.state().instances], before, 'instances IDENTIQUES (état chart préservé)');
  assert.equal(b.calls.register.length, 2);
  assert.equal(b.calls.remove.length, 0);
  assert.equal(b.calls.add.length, 1);
  assert.equal(b.calls.invalidate, 2);
});

test('H4 diff — le set de types change : remove des disparus, add des nouveaux, conservés stables', () => {
  const clock = manualClock();
  let types = ['a', 'b'];
  const b = fakeBridge(() => types); const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  const instA = c.state().instances[0];
  types = ['a', 'c'];                                       // b disparaît, c apparaît
  c.setSource('plot open'); clock.tick();
  const st = c.state();
  assert.deepEqual(st.types, ['a', 'c']);
  assert.ok(st.instances.includes(instA), 'l’instance de a conservée');
  assert.equal(b.calls.remove.length, 1, 'b retirée');
  assert.equal(b.calls.add.length, 3, '2 initiales + c');
});

test('H4 erreur — la DERNIÈRE VALIDE reste (stale), comptes exposés, retour à ok', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot rsi(close, 14)'); clock.tick();
  const kept = [...c.state().instances];
  c.setSource('plot nope(close)'); clock.tick();            // ErrUnbound
  let st = c.state();
  assert.equal(st.status, 'error');
  assert.ok(st.errorCount >= 1);
  assert.deepEqual([...st.instances], kept, 'preview précédente conservée');
  assert.equal(st.lastValidStale, true, 'chip « stale »');
  c.setSource('plot rsi(close, 9)'); clock.tick();
  st = c.state();
  assert.equal(st.status, 'ok');
  assert.equal(st.lastValidStale, false);
});

test('H4 vide — source vide : preview nettoyée, idle', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  assert.equal(c.state().instances.length, 1);
  c.setSource('   '); clock.tick();
  const st = c.state();
  assert.equal(st.status, 'idle');
  assert.equal(st.instances.length, 0);
  assert.equal(b.live.size, 0, 'instances retirées du chart');
});

test('H4 debounce + génération — 3 frappes rapides = UN run ; un tick périmé est ignoré', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('a'); c.setSource('ab'); c.setSource('plot close');
  assert.equal(clock.count(), 1, 'un seul timer pendant la rafale');
  clock.tick();
  assert.equal(b.calls.register.length, 1, 'un seul register');
  assert.equal(b.calls.register[0].source, 'plot close', 'la DERNIÈRE source');
});

test('H4 refus service — bridge.register !ok : error, dernière valide conservée', () => {
  const clock = manualClock();
  let refuse = false;
  const b = fakeBridge();
  const reg = b.register.bind(b);
  b.register = (s, id) => refuse ? { ok: false, diagnostics: [{ code: 'ErrPack', severity: 'error', message: 'x', from: 0, to: 0 }] } : reg(s, id);
  const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  refuse = true;
  c.setSource('plot open'); clock.tick();
  const st = c.state();
  assert.equal(st.status, 'error');
  assert.equal(st.instances.length, 1, 'dernière valide conservée');
});

test('H4 bridge FAUTIF — un throw du bridge ne sort JAMAIS du contrôleur', () => {
  const clock = manualClock();
  const b = fakeBridge();
  b.register = () => { throw new Error('boom'); };
  const c = mk(b, clock);
  c.setSource('plot close');
  clock.tick();                                             // ne doit pas jeter
  assert.equal(c.state().status, 'error');
  // addToChart pareil
  const r = c.addToChart('user-1');
  assert.equal(r.ok, false);
  assert.equal(r.diagnostics[0].code, 'ErrHost');
});

test('H4 addToChart — commit sous id utilisateur, la preview est REMPLACÉE', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot rsi(close, 14)'); clock.tick();
  const r = c.addToChart('user-42');
  assert.equal(r.ok, true);
  assert.equal(b.calls.register.at(-1).id, 'user-42');
  assert.equal(r.instances.length, 1);
  assert.equal(c.state().instances.length, 0, 'instances de preview retirées');
  assert.equal(b.live.size, 1, 'l’instance UTILISATEUR vit');
});

test('H4 addToChart — source vide / jamais tickée : ErrEmpty propre', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  const r = c.addToChart('u');
  assert.equal(r.ok, false);
  assert.equal(r.diagnostics[0].code, 'ErrEmpty');
});

test('H4 onChange — notifié à chaque transition ; désabonnement ; listener fautif absorbé', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  let n = 0;
  const off = c.onChange(() => n++);
  c.onChange(() => { throw new Error('listener cassé'); }); // absorbé
  c.setSource('plot close');                                 // checking → +1
  clock.tick();                                              // ok → +1
  assert.equal(n, 2);
  off();
  c.setSource('plot open'); clock.tick();
  assert.equal(n, 2, 'désabonné');
});

test('H4 commit pendant « checking » — le tick en vol N’EST PAS re-préviewé (double affichage, R-A)', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot rsi(close, 14)');                        // timer EN VOL
  const r = c.addToChart('user-9');
  assert.equal(r.ok, true);
  clock.tick();                                              // le tick en vol ne doit RIEN faire
  const st = c.state();
  assert.equal(st.status, 'idle');
  assert.equal(st.instances.length, 0, 'aucune preview re-créée à côté du commit');
  assert.equal(b.live.size, 1, 'seule l’instance utilisateur vit');
  // la frappe SUIVANTE ré-arme la preview normalement
  c.setSource('plot open'); clock.tick();
  assert.equal(c.state().status, 'ok');
  assert.equal(b.live.size, 2);
});

test('H4 dispose TERMINAL — setSource après dispose = no-op (R-A)', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  c.dispose();
  c.setSource('plot open'); clock.tick();
  assert.equal(c.state().status, 'idle');
  assert.equal(b.live.size, 0, 'un contrôleur mort ne recrée rien');
});

test('H4 rollback — addInstance jette en plein multi-type : ZÉRO orpheline (preview ET commit, R-D)', () => {
  // preview : le 2e type jette (cas réel : sink unsupportedOn le type de série)
  {
    const clock = manualClock();
    const b = fakeBridge(() => ['a', 'b']);
    const real = b.addInstance.bind(b);
    b.addInstance = (t) => { if (t === 'b') throw new Error('unsupportedOn'); return real(t); };
    const c = mk(b, clock);
    c.setSource('plot close'); clock.tick();                 // ne jette pas hors du contrôleur
    assert.equal(c.state().status, 'error');
    assert.equal(b.live.size, 0, 'l’instance a#1 ROLLBACKÉE (aucune orpheline)');
    c.dispose();
    assert.equal(b.live.size, 0);
  }
  // commit : même forme
  {
    const clock = manualClock();
    const b = fakeBridge(() => ['a', 'b']);
    const real = b.addInstance.bind(b);
    let boom = false;
    b.addInstance = (t) => { if (boom && t === 'b') throw new Error('unsupportedOn'); return real(t); };
    const c = mk(b, clock);
    c.setSource('plot close'); clock.tick();                 // preview ok (2 instances)
    boom = true;
    const r = c.addToChart('u1');
    assert.equal(r.ok, false);
    assert.equal(r.diagnostics[0].code, 'ErrHost');
    assert.equal(b.live.size, 2, 'preview intacte, le commit partiel ROLLBACKÉ');
  }
  // ★ R-F : le rollback est SCOPED à freshlyAdded — une instance CONSERVÉE survit au throw
  // (tue le mutant « rollback trop large » qui retirerait AUSSI les conservées)
  {
    const clock = manualClock();
    let types = ['a'];
    const b = fakeBridge(() => types);
    const real = b.addInstance.bind(b);
    b.addInstance = (t) => { if (t === 'b') throw new Error('unsupportedOn'); return real(t); };
    const c = mk(b, clock);
    c.setSource('plot close'); clock.tick();                 // preview ok : a#1 CONSERVÉE ensuite
    const instA = c.state().instances[0];
    types = ['a', 'b'];                                      // b (nouveau) jette
    c.setSource('plot open'); clock.tick();
    assert.equal(c.state().status, 'error');
    assert.ok(b.live.has(instA), 'l’instance CONSERVÉE a#1 vit toujours');
    assert.equal(b.calls.remove.length, 0, 'aucun remove : le rollback ne touche que freshlyAdded');
    assert.deepEqual([...c.state().instances], [instA], 'dernière-valide intacte');
  }
});

test('H4 skipped — sinks non présentables surfacés (chip + retour de commit, R-D)', () => {
  const clock = manualClock();
  const b = fakeBridge();
  b.register = (source, id) => ({ ok: true, types: ['t0'], skipped: ['s1', 's2'] });
  const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  assert.equal(c.state().skippedCount, 2, 'chip : 2 sinks ignorés');
  const r = c.addToChart('u');
  assert.equal(r.ok, true);
  assert.deepEqual(r.skipped, ['s1', 's2'], 'le commit rapporte les ignorés (parité panel)');
});

test('H4 chemins EXPLICITES terminaux — flush()/addToChart() post-dispose et flush() post-commit (R-B)', () => {
  // (a) flush après dispose : rien ne ressuscite
  {
    const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
    c.setSource('plot close'); c.dispose();
    c.flush();
    assert.equal(b.calls.register.length, 0, 'aucun register post-dispose');
    assert.equal(b.live.size, 0);
  }
  // (b) addToChart après dispose : refus propre
  {
    const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
    c.setSource('plot close'); clock.tick(); c.dispose();
    const r = c.addToChart('u');
    assert.equal(r.ok, false);
    assert.equal(r.diagnostics[0].code, 'ErrDisposed');
    assert.equal(b.live.size, 0);
  }
  // (c) flush après un commit RÉUSSI : pas de re-preview (double affichage)
  {
    const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
    c.setSource('plot close'); clock.tick();
    assert.equal(c.addToChart('u1').ok, true);
    const regs = b.calls.register.length;
    c.flush();
    assert.equal(b.calls.register.length, regs, 'flush post-commit = no-op');
    assert.equal(b.live.size, 1, 'seule l’instance committée vit');
  }
});

test('H4 dispose — instances retirées, tick en vol invalidé', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  c.setSource('plot open');                                 // timer en vol
  c.dispose();
  assert.equal(b.live.size, 0, 'chart nettoyé');
  clock.tick();                                             // le tick en vol ne fait RIEN
  assert.equal(c.state().status, 'idle');
  assert.equal(b.calls.register.length, 1, 'pas de register post-dispose');
});

// ── P1 : knobs input() — inputParams / updateParams / commit avec cfg ────────

const KNOB = (key, from, over = {}) => ({ key, def: 14, min: 1, max: 500, step: 1, from, to: from + 9, ...over });

test('P1 inputParams — dédup par clé à travers les types, tri (from, id NUMÉRIQUE)', () => {
  const clock = manualClock();
  // 2 types du même script : MÊMES knobs (l'indicateur partage defaults/params entre defs) ;
  // ids k2/k10 au même from = tri NUMÉRIQUE (k2 < k10 — le tri lexicographique se tromperait)
  const params = { a: [KNOB('k10', 30), KNOB('k2', 30), KNOB('k0', 4)], b: [KNOB('k2', 30), KNOB('k0', 4)] };
  const b = fakeBridge(() => ['a', 'b'], (t) => params[t] ?? null);
  const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  const got = c.inputParams();
  assert.deepEqual(got.map((p) => p.key), ['k0', 'k2', 'k10'], 'dédup + tri (from, id numérique)');
  assert.equal(got[0].from, 4);
  c.dispose();
  assert.deepEqual(c.inputParams(), [], 'disposé ⇒ []');
});

test('P1 inputParams — bridge muet / fautif / types vides ⇒ [] (jamais un throw)', () => {
  const clock = manualClock();
  { const c = mk(fakeBridge(), clock); c.setSource('plot close'); clock.tick(); assert.deepEqual(c.inputParams(), [], 'bridge sans inputParamsOf'); }
  { const b = fakeBridge(() => ['a'], () => { throw new Error('boom'); }); const c = mk(b, clock); c.setSource('plot close'); clock.tick(); assert.deepEqual(c.inputParams(), [], 'bridge fautif absorbé'); }
  { const b = fakeBridge(() => ['a'], () => null); const c = mk(b, clock); assert.deepEqual(c.inputParams(), [], 'aucun type previewé'); }
});

test('P1 updateParams — patch sur TOUTES les instances vivantes, ZÉRO re-register (l’invariant central)', () => {
  const clock = manualClock();
  const b = fakeBridge(() => ['a', 'b']);
  const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  const regs = b.calls.register.length;
  const live = [...c.state().instances];
  c.updateParams({ k0: 42 });
  assert.equal(b.calls.register.length, regs, 'JAMAIS un re-register sur un drag');
  assert.deepEqual(b.calls.update.map((u) => u.id).sort(), live.sort(), 'toutes les instances patchées');
  assert.deepEqual(b.calls.update[0].patch, { k0: 42 });
  // patch vide / disposé = no-op
  c.updateParams({});
  assert.equal(b.calls.update.length, 2);
  c.dispose();
  c.updateParams({ k0: 7 });
  assert.equal(b.calls.update.length, 2, 'disposé ⇒ no-op');
});

test('P1 updateParams — bridge sans updateInstance / updateInstance fautif : absorbé', () => {
  const clock = manualClock();
  { const b = fakeBridge(); delete b.updateInstance; const c = mk(b, clock); c.setSource('plot close'); clock.tick(); c.updateParams({ k0: 1 }); assert.equal(c.state().status, 'ok'); }
  { const b = fakeBridge(); b.updateInstance = () => { throw new Error('boom'); }; const c = mk(b, clock); c.setSource('plot close'); clock.tick(); c.updateParams({ k0: 1 }); assert.equal(c.state().status, 'ok', 'throw absorbé'); }
});

test('P1 addToChart(cfg) — les instances committées PORTENT les valeurs réglées ; {} ⇒ défauts purs', () => {
  const clock = manualClock(); const b = fakeBridge(() => ['a', 'b']); const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  const r = c.addToChart('u1', { k0: 42, k3: 2.5 });
  assert.equal(r.ok, true);
  const committed = b.calls.add.slice(-2);
  assert.deepEqual(committed.map((a) => a.cfg), [{ k0: 42, k3: 2.5 }, { k0: 42, k3: 2.5 }], 'cfg porté par CHAQUE type');
  // cfg vide ⇒ undefined (défauts purs, pas un objet vide au chart)
  c.setSource('plot open'); clock.tick();
  const r2 = c.addToChart('u2', {});
  assert.equal(r2.ok, true);
  assert.equal(b.calls.add.at(-1).cfg, undefined, '{} normalisé en undefined');
});

test('P1 preview — les instances FRAÎCHES de preview bootent aux DÉFAUTS (cfg re-posé par l’overlay ensuite)', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  assert.equal(b.calls.add[0].cfg, undefined, 'la preview n’invente pas de cfg');
});

test('P3 anti-echo — l’analyse tardive post-commit (MÊME source) est avalée UNE fois : jamais de double affichage', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  const SRC = 'plot rsi(close, 14)';
  c.setSource(SRC); clock.tick();
  assert.equal(c.addToChart('u1').ok, true);
  assert.equal(b.live.size, 1, 'seule l’instance committée vit');
  const regs = b.calls.register.length;
  // l'ECHO : le debounce core (armé AVANT le clic) atterrit avec la MÊME source
  c.setSource(SRC);
  clock.tick();
  assert.equal(b.calls.register.length, regs, 'echo avalé : aucun re-register');
  assert.equal(b.live.size, 1, 'JAMAIS une preview à côté du commit');
  assert.equal(c.state().status, 'idle');
  // la garde est ONE-SHOT : une VRAIE re-frappe du même texte re-préviewe (sémantique v1)
  c.setSource(SRC);
  clock.tick();
  assert.equal(b.live.size, 2, 'après l’echo, la vie normale reprend');
  // et une source DIFFÉRENTE n'est jamais avalée
  const clock2 = manualClock(); const b2 = fakeBridge(); const c2 = mk(b2, clock2);
  c2.setSource(SRC); clock2.tick();
  assert.equal(c2.addToChart('u2').ok, true);
  c2.setSource('plot ema(close, 20)');
  clock2.tick();
  assert.equal(b2.live.size, 2, 'source différente : préviewée normalement');
});

// ── P4 : le cône typable ─────────────────────────────────────────────────────
// typesOf par SOURCE : un type par ligne `plot` — le cône (moins de plots) rend moins de types
const plotTypes = (src) => src.split('\n').filter((l) => l.trim().startsWith('plot')).map((_, i) => `p${i}`);
const TWO = 'a = ema(close, 9)\nplot a\nb = rsi(close, 14)\nplot b';
const TWO_B_BROKEN = 'a = ema(close, 9)\nplot a\nb = nope(close, 14)\nplot b';

test('P4 cône — casser 1 chaîne sur 2 : la saine RESTE VIVANTE (register du cône, instance conservée)', () => {
  const clock = manualClock(); const b = fakeBridge(plotTypes); const c = mk(b, clock);
  c.setSource(TWO); clock.tick();
  assert.equal(c.state().instances.length, 2, 'les 2 chaînes previewées');
  const keptInst = c.state().instances[0];                   // p0 = plot a
  c.setSource(TWO_B_BROKEN); clock.tick();
  const st = c.state();
  assert.equal(st.status, 'error', 'le chip reste ROUGE (les comptes du source réel)');
  assert.ok(st.errorCount >= 1);
  assert.equal(st.cone, true, 'cône actif');
  assert.equal(st.lastValidStale, false, 'pas « stale » : le cône est FRAIS');
  assert.equal(st.instances.length, 1, 'seule la chaîne saine vit');
  assert.equal(st.instances[0], keptInst, 'l’instance saine CONSERVÉE (update in-place)');
  assert.equal(b.calls.register.at(-1).source, 'a = ema(close, 9)\nplot a', 'le register porte le CÔNE');
  // réparation → retour complet
  c.setSource(TWO); clock.tick();
  const st2 = c.state();
  assert.equal(st2.status, 'ok');
  assert.equal(st2.cone, false);
  assert.equal(st2.instances.length, 2, 'la chaîne réparée revient');
  c.dispose();
});

test('P4 cône — INCHANGÉ entre deux ticks d’erreur : UN SEUL register (skip), état stable', () => {
  const clock = manualClock(); const b = fakeBridge(plotTypes); const c = mk(b, clock);
  c.setSource(TWO); clock.tick();
  c.setSource(TWO_B_BROKEN); clock.tick();
  const regs = b.calls.register.length;
  // une frappe DANS le statement cassé : le cône (chaîne a) est identique
  c.setSource(TWO_B_BROKEN.replace('nope(close, 14)', 'nope(close, 15)')); clock.tick();
  assert.equal(b.calls.register.length, regs, 'cône identique ⇒ zéro re-register');
  assert.equal(c.state().cone, true);
  assert.equal(c.state().instances.length, 1);
  c.dispose();
});

test('P4 cône — VIDE (tout contaminé) : repli dernière-valide (sémantique v1 intacte)', () => {
  const clock = manualClock(); const b = fakeBridge(plotTypes); const c = mk(b, clock);
  c.setSource('plot rsi(close, 14)'); clock.tick();
  const kept = [...c.state().instances];
  c.setSource('plot nope(close)'); clock.tick();             // l'unique sink cassé → cône null
  const st = c.state();
  assert.equal(st.status, 'error');
  assert.equal(st.cone, false);
  assert.equal(st.lastValidStale, true, 'repli dernière-valide');
  assert.deepEqual([...st.instances], kept, 'la dernière valide reste');
  c.dispose();
});

test('P4 cône — register du cône REFUSÉ / addInstance JETTE : repli, dernière-valide INTACTE, zéro orpheline', () => {
  { // refus service sur le CÔNE seulement
    const clock = manualClock(); const b = fakeBridge(plotTypes); const c = mk(b, clock);
    c.setSource(TWO); clock.tick();
    const kept = [...c.state().instances];
    const real = b.register.bind(b);
    b.register = (src, id) => (src.includes('nope') || !src.includes('rsi') ? { ok: false, diagnostics: [{ code: 'ErrPack', severity: 'error', message: 'x', from: 0, to: 0 }] } : real(src, id));
    c.setSource(TWO_B_BROKEN); clock.tick();                 // le cône (sans rsi) est refusé
    const st = c.state();
    assert.equal(st.cone, false, 'repli');
    assert.equal(st.lastValidStale, true);
    assert.deepEqual([...st.instances], kept, 'dernière-valide intacte');
    c.dispose();
  }
  { // addInstance jette pendant l'apply du cône
    const clock = manualClock();
    let boom = false;
    const b = fakeBridge((src) => (src.includes('rsi') ? ['a', 'b'] : ['a', 'c']));   // le cône introduit c (nouveau type)
    const real = b.addInstance.bind(b);
    b.addInstance = (t, cfg) => { if (boom && t === 'c') throw new Error('unsupportedOn'); return real(t, cfg); };
    const c = mk(b, clock);
    c.setSource(TWO); clock.tick();
    assert.equal(b.live.size, 2);
    boom = true;
    c.setSource(TWO_B_BROKEN); clock.tick();                 // l'apply du cône jette sur c
    const st = c.state();
    assert.equal(st.cone, false, 'repli après throw');
    assert.equal(st.lastValidStale, true);
    assert.equal(b.live.size, 2, 'zéro orpheline, conservées intactes');
    c.dispose();
  }
});

test('P4 cône — addToChart PENDANT le cône : le commit porte le source RÉEL (refusé par le service), le cône reste affiché', () => {
  const clock = manualClock(); const b = fakeBridge(plotTypes); const c = mk(b, clock);
  // frontière service : un source cassé est REFUSÉ au register (comme le vrai compile)
  const real = b.register.bind(b);
  b.register = (src, id) => (src.includes('nope') ? { ok: false, diagnostics: [{ code: 'ErrUnbound', severity: 'error', message: 'nope', from: 0, to: 0 }] } : real(src, id));
  c.setSource(TWO); clock.tick();
  c.setSource(TWO_B_BROKEN); clock.tick();
  assert.equal(c.state().cone, true, 'le cône (sans nope) est previewé');
  const before = [...c.state().instances];
  const r = c.addToChart('u1');
  assert.equal(r.ok, false, 'le commit porte le source RÉEL — refusé');
  assert.equal(r.ok === false && r.diagnostics[0].code, 'ErrUnbound');
  assert.deepEqual([...c.state().instances], before, 'le cône reste affiché');
  c.dispose();
});

test('P4 cône — source vide puis erreur : états propres (cone remis à zéro)', () => {
  const clock = manualClock(); const b = fakeBridge(plotTypes); const c = mk(b, clock);
  c.setSource(TWO_B_BROKEN); clock.tick();
  assert.equal(c.state().cone, true);
  c.setSource('   '); clock.tick();
  assert.equal(c.state().cone, false, 'vide ⇒ cône éteint');
  assert.equal(c.state().status, 'idle');
  c.dispose();
});

test('P3 anti-echo ONE-SHOT (R-F, mutation) — DEUX échos identiques DANS la fenêtre : seul le 1er est avalé', () => {
  // tue le mutant « clearEcho() retiré de la garde » : sans lui, TOUT setSource identique
  // serait avalé tant que la fenêtre (800 ms) est ouverte — le 2e doit re-préviewer
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  const SRC = 'plot rsi(close, 14)';
  c.setSource(SRC); clock.tick();
  assert.equal(c.addToChart('u1').ok, true);
  c.setSource(SRC);                                          // echo 1 — avalé (AUCUN tick : la fenêtre reste ouverte)
  c.setSource(SRC);                                          // « echo » 2 — la garde est consommée : previewé
  clock.tick();
  assert.equal(b.live.size, 2, 'le 2e identique re-préviewe (one-shot, même fenêtre ouverte)');
});

test('P3 anti-echo FENÊTRÉ (R-D) — passée la fenêtre, une re-frappe IDENTIQUE re-préviewe (jamais avalée à froid)', () => {
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  const SRC = 'plot rsi(close, 14)';
  c.setSource(SRC); clock.tick();
  assert.equal(c.addToChart('u1').ok, true);
  clock.tick();                                              // la FENÊTRE d'echo expire (aucun echo n'est venu)
  c.setSource(SRC);                                          // vraie re-frappe identique, bien après
  clock.tick();
  assert.equal(b.live.size, 2, 'plus d’echo à avaler : la preview revit');
  // un commit ÉCHOUÉ ne pose jamais lastCommitted (l'analyse suivante préviewe normalement)
  const clock2 = manualClock(); const b2 = fakeBridge(); const c2 = mk(b2, clock2);
  b2.register = () => ({ ok: false, diagnostics: [{ code: 'ErrPack', severity: 'error', message: 'x', from: 0, to: 0 }] });
  const c2src = 'plot close';
  c2.setSource(c2src); clock2.tick();                        // preview en erreur (register refuse)
  assert.equal(c2.addToChart('u').ok, false);
  c2.setSource(c2src);                                       // PAS un echo : rien n'a été committé
  clock2.tick();
  assert.equal(c2.state().status, 'error', 'toujours préviewé (refusé) — jamais avalé');
});

test('#8.4 badge live — hasLive du register ⇒ ⚠ non-replayable au panneau ; retiré à l’édition ; bridge legacy sans le champ = statiques seules', () => {
  const clock = manualClock();
  const b = fakeBridge();
  // fake #8.4 : le bridge rapporte hasLive selon la source (le service réel le tire du compile —
  // registerFluxIndicator → CompileResult.hasLive → retour register)
  b.register = (source, id) => { b.calls.register.push({ source, id }); return { ok: true, types: ['t0'], skipped: [], hasLive: source.includes('live(') }; };
  const c = mk(b, clock);
  c.setSource('plot live(rsi(close, 14))'); clock.tick();
  let st = c.state();
  assert.equal(st.status, 'ok');
  assert.ok(st.guarantees.includes('⚠ contient live() → non-replayable'), 'badge affiché (5ᵉ ligne conditionnelle §10.2)');
  assert.ok(st.guarantees.includes('No-repaint'), 'les statiques restent (leur CONTENU est épinglé par son propre test)');
  // édition vers un source SANS live : le badge TOMBE au register suivant
  c.setSource('plot rsi(close, 14)'); clock.tick();
  st = c.state();
  assert.equal(st.status, 'ok');
  assert.ok(!st.guarantees.some((g) => g.includes('live()')), 'badge retiré');
  // vieux bridge SANS le champ (fake par défaut) : optionnel rétro-compatible, jamais de badge
  const clock2 = manualClock();
  const c2 = mk(fakeBridge(), clock2);
  c2.setSource('plot live(rsi(close, 14))'); clock2.tick();
  assert.equal(c2.state().status, 'ok');
  assert.ok(!c2.state().guarantees.some((g) => g.includes('live()')), 'bridge legacy : statiques seules');
});

test('T7-PSL — la ligne ADDITIVE « séries live » : nommée quand le bridge rapporte liveSeries ; le badge #8.4 reste INCHANGÉ (pin stable) ; retirée à l\'édition', () => {
  const clock = manualClock();
  const b = fakeBridge();
  b.register = (source, id) => {
    b.calls.register.push({ source, id });
    const live = source.includes('live(');
    return { ok: true, types: ['t0'], skipped: [], hasLive: live, ...(live ? { liveSeries: ['ema_live', 'x2'] } : {}) };
  };
  const c = mk(b, clock);
  c.setSource('plot live(ema(close, 9))\nplot live(sma(close, 5))'); clock.tick();
  let st = c.state();
  assert.equal(st.status, 'ok');
  assert.ok(st.guarantees.includes('⚠ contient live() → non-replayable'), 'le badge programme #8.4 est INCHANGÉ (la ligne séries est ADDITIVE)');
  assert.ok(st.guarantees.includes('séries live : ema_live, x2'), 'la ligne per-série nomme les coupables');
  c.setSource('plot ema(close, 9)'); clock.tick();
  st = c.state();
  assert.ok(!st.guarantees.some((g) => g.startsWith('séries live')), 'ligne retirée quand le live tombe');
  assert.ok(!st.guarantees.some((g) => g.includes('live()')), 'badge retiré aussi');
  // rev-r1 B-1 (patron loader.test:229 — « un revert showForged→brut passait toute la
  // suite ») : un nom à BIDI (label String d'un mark, texte utilisateur libre) est échappé
  // À LA CONSTRUCTION de la ligne — le brut U+202E n'atteint jamais le panneau (chip.title
  // DOM en aval, editor-shell). La ligne guarantees était 100 % statique avant T7-PSL :
  // cette jambe garde la PREMIÈRE interpolation utilisateur de la surface.
  const clock3 = manualClock();
  const b3 = fakeBridge();
  b3.register = () => ({ ok: true, types: ['t0'], skipped: [], hasLive: true, liveSeries: ['danger‮evil'] });
  const c3 = mk(b3, clock3);
  c3.setSource('plot live(close)'); clock3.tick();
  const line = c3.state().guarantees.find((g) => g.startsWith('séries live'));
  assert.ok(line, 'ligne présente');
  assert.ok(!line.includes('‮'), 'le bidi BRUT n\'atteint JAMAIS le panneau');
  assert.ok(line.includes('danger\\u202Eevil'), 'échappement visible \\u202E (showForged)');
});

test('showForged — ARITÉ FIXE : le panneau l\'emploie en POINT-FREE, un 2ᵉ paramètre serait l\'index de map', () => {
  // `liveSeriesNames.map(showForged)` : `map` passe (élément, INDEX, tableau). Un paramètre
  // optionnel de borne y recevrait 0, 1, 2… et tronquerait les noms — régression réellement vécue,
  // la ligne « séries live » sortait VIDE. La borne se choisit par le NOM, jamais par un argument.
  // ⚠ `Function.length` ne COMPTE PAS les paramètres à valeur par défaut : `(v, max = 64) => …`
  // rend 1 lui aussi. Cette paire n'attrape donc qu'un second paramètre REQUIS — c'est l'assertion
  // point-free ci-dessous qui tue la régression réelle (la borne recevrait l'INDEX du `map`).
  assert.equal(showForged.length, 1, 'aucun second paramètre REQUIS');
  assert.equal(showForgedLong.length, 1, 'sa variante non bornée non plus');
  // la preuve par l'usage : point-free sur un tableau, les noms sortent entiers
  assert.deepEqual(['alpha', 'beta', 'gamma'].map(showForged), ['alpha', 'beta', 'gamma']);
  // et les deux échappent EXACTEMENT la même classe (source unique, zéro dérive)
  assert.equal(showForged('a\u202Eb'), showForgedLong('a\u202Eb'));
  // seule la BORNE diffère
  const long = 'x'.repeat(512);   // très au-delà de toute borne plausible, pas juste au-delà de 64
  assert.equal(showForged(long).length, 64, 'bornée à 64 (message de rejet)');
  // égalité au TEXTE, pas à la longueur : prouve qu'aucune troncature n'a lieu, à AUCUNE borne
  assert.equal(showForgedLong(long), long, 'non bornée : le texte d\'affichage sort ENTIER');
});

test('panneau de garanties — le CONTENU des statiques est ÉPINGLÉ, dans l\'ORDRE de la spec (item #2)', async () => {
  // ⚠ ITEM #2 (2026-07-27) : cette liste n'avait AUCUN gardien — ni test ni mutant. Mesuré : les
  // 11 usages de `guarantees` du dépôt sont des `.includes`/`.some` sur le badge live ou la ligne
  // per-série, les 3 mutants T7I84 visent le badge, et « les 4 statiques restent » vivait dans un
  // MESSAGE, pas dans une assertion — ajouter une entrée laissait la suite éditeur 336/336 VERTE.
  // C'est le défaut du round 34 de l'item #1 : une propriété que rien ne tient. Le panneau
  // AFFIRME des propriétés démontrées ; ce que la liste dit doit donc être épinglé à l'octet.
  const clock = manualClock(); const b = fakeBridge(); const c = mk(b, clock);
  c.setSource('plot rsi(close, 14)'); clock.tick();
  const st = c.state();
  assert.equal(st.status, 'ok');
  assert.deepEqual(st.guarantees, ['No-repaint', 'No-lookahead', 'Déterministe', 'Mémoire bornée'],
    'CONTENU et ORDRE exacts — la langue MIXTE EN/FR est celle de DESIGN-flux-lang.md (:999 et :1240), franciser serait s\'écarter de la spec');
  // ⚠ RÉSOLUTION B (GO owner 2026-07-27) : la 5ᵉ entrée de la spec, `Byte-identique`, est un
  // FAIT DE GATE conditionnel (bridge.gateFact), JAMAIS une entrée de cette liste statique —
  // un bridge sans gateFact (celui-ci) n'affiche donc jamais la ligne. Le deepEqual ci-dessus
  // tue l'ajout inconditionnel (mutant GUAR-byte-unproven) ; la matrice conditionnelle vit au
  // test « panneau — la 5ᵉ ligne Byte-identique… » ci-dessous.
  assert.ok(!st.guarantees.some((g) => g.includes('Byte-identique')),
    'sans fait de gate (bridge legacy/fake), JAMAIS la ligne — fail-closed (rés. B item #2)');
});

// ── item #2 RÉSOLUTION B (GO owner 2026-07-27) : la 5ᵉ ligne = un FAIT DE GATE conditionnel ──

test('panneau — la 5ᵉ ligne `Byte-identique` : présente ssi la gate I7 a CONCLU NON-VIDE ; gate vide/fait null/malformé/throw ⇒ jamais', () => {
  const clock = manualClock(); const b = fakeBridge();
  let fact = null;
  const idsVus = new Set();
  b.gateFact = (id) => { idsVus.add(id); return fact; };
  // r3A-1 : previewId CUSTOM ('p7') EXPRÈS — épinglé au DÉFAUT ('__preview'), la forme
  // « id propre codé en dur » (gateFact('__preview') — la diaphonie A-F6 exacte le jour où
  // chaque shell reçoit son id) SURVIVAIT. Prouvé par la revue : custom ⇒ elle meurt.
  const c = mk(b, clock, { previewId: 'p7' });
  c.setSource('plot rsi(close, 14)'); clock.tick();
  assert.equal(c.state().status, 'ok');
  c.state();
  // r2B-3 — byteLine interroge l'id de CE contrôleur (la jambe qui attrape la diaphonie
  // A-F6 : id étranger OU '__preview' codé en dur, les deux formes rougissent ici)
  assert.deepEqual([...idsVus], ['p7'], 'gateFact reçoit le previewId de CE contrôleur, jamais un autre');
  assert.deepEqual(c.state().guarantees, ['No-repaint', 'No-lookahead', 'Déterministe', 'Mémoire bornée'],
    'gate pas encore conclue (fait null) : les 4 statiques seules — rien n\'est affirmé avant d\'être établi');
  fact = { bars: 1961, mixedBars: 34, sinkColumns: 2, liveChecked: true, realDataChecked: false }; // mixedBars RÉEL (r1 A-F8 : le corpus mixte est court — 1961/34 mesuré ; mixedBars ≥ bars n'existe pas)
  assert.deepEqual(c.state().guarantees,
    ['No-repaint', 'No-lookahead', 'Déterministe', 'Mémoire bornée', 'Byte-identique (interp ≡ WASM : 1961 barres × 2 col)'],
    'fait établi : la 5ᵉ ligne, en 5ᵉ position (ORDRE de la spec :999), et elle DIT ce qui a été prouvé — N barres × M colonnes, pas plus');
  fact = { bars: 1961, mixedBars: 1961, sinkColumns: 0, liveChecked: true, realDataChecked: false };
  assert.deepEqual(c.state().guarantees, ['No-repaint', 'No-lookahead', 'Déterministe', 'Mémoire bornée'],
    'gate VIDE (sinkColumns 0 = zéro octet comparé — 150/272 du corpus doc) : ok:true ne PROUVE rien, jamais la ligne');
  fact = { bars: NaN, mixedBars: 0, sinkColumns: 3, liveChecked: false, realDataChecked: false };
  assert.equal(c.state().guarantees.length, 4, 'fait malformé (bars non-fini) : absorbé, pas de ligne');
  // r1 A-F3/B-B8 — la garde est SYMÉTRIQUE : « 0 barres × 2 col » serait une preuve affichée
  // sur ZÉRO barre (le littéral {bars:0, sinkColumns>0} existe : la gate par défaut d'un
  // handle attaché) ; et un champ NON-number (toString hostile) ne doit JAMAIS atteindre le
  // template — Number.isFinite refuse sans coercition.
  fact = { bars: 0, mixedBars: 0, sinkColumns: 2, liveChecked: true, realDataChecked: false };
  assert.equal(c.state().guarantees.length, 4, 'bars 0 (rien comparé sur l\'axe barres) : jamais la ligne — les DEUX axes sont gardés');
  fact = { bars: -7, mixedBars: 0, sinkColumns: 2, liveChecked: true, realDataChecked: false };
  assert.equal(c.state().guarantees.length, 4, 'bars négatif : jamais la ligne');
  fact = { bars: 1961, mixedBars: 0, sinkColumns: { valueOf: () => 1, toString: () => 'a\u202Eb' }, liveChecked: true, realDataChecked: false };
  assert.equal(c.state().guarantees.length, 4, 'sinkColumns NON-number (toString hostile à bidi) : refusé SANS coercition — rien n\'atteint le template');
  // r2B-2 — la SYMÉTRIE vaut aussi pour le TEST : le côté bars a ses propres fixtures
  // hostiles (le code était symétrique, le test ne l'était pas — Number.isFinite retiré
  // côté bars SURVIVAIT).
  fact = { bars: Infinity, mixedBars: 0, sinkColumns: 2, liveChecked: true, realDataChecked: false };
  assert.equal(c.state().guarantees.length, 4, 'bars Infinity : jamais la ligne');
  fact = { bars: '1961', mixedBars: 0, sinkColumns: 2, liveChecked: true, realDataChecked: false };
  assert.equal(c.state().guarantees.length, 4, 'bars STRING (« 1961 ») : refusé sans coercition');
  fact = { bars: { valueOf: () => 1961, toString: () => 'x\u202Ey' }, mixedBars: 0, sinkColumns: 2, liveChecked: true, realDataChecked: false };
  assert.equal(c.state().guarantees.length, 4, 'bars toString-hostile : le bidi n\'atteint JAMAIS le template — côté bars aussi');
  // r3B-1 — la symétrie avait CHANGÉ DE CÔTÉ à la purge r2 (bars gardé, sinkColumns nu) :
  // « × Infinity col » s'affichait sous mutation isFinite(sinkColumns)→typeof.
  fact = { bars: 1961, mixedBars: 34, sinkColumns: Infinity, liveChecked: true, realDataChecked: false };
  assert.equal(c.state().guarantees.length, 4, 'sinkColumns Infinity : jamais la ligne — la symétrie tient des DEUX côtés');
  // r4 A-2 : la garde a DEUX prédicats par axe — r3 n'avait symétrisé qu'isFinite, et
  // « > 0 → !== 0 » côté colonnes survivait (« × -3 col » affichable). Le jumeau du -7 de bars.
  fact = { bars: 1961, mixedBars: 34, sinkColumns: -3, liveChecked: true, realDataChecked: false };
  assert.equal(c.state().guarantees.length, 4, 'sinkColumns négatif : jamais la ligne — les DEUX prédicats des DEUX côtés');
  b.gateFact = () => { throw new Error('bridge fautif'); };
  assert.deepEqual(c.state().guarantees, ['No-repaint', 'No-lookahead', 'Déterministe', 'Mémoire bornée'],
    'gateFact qui jette : absorbé — le contrôleur ne laisse JAMAIS sortir un throw');
  // pull-on-read : status error ⇒ [] même avec un fait établi (le panneau ne parle que sur ok)
  b.gateFact = () => ({ bars: 1961, mixedBars: 1961, sinkColumns: 2, liveChecked: true, realDataChecked: false });
  c.setSource('plot ('); clock.tick();
  assert.deepEqual(c.state().guarantees, [], 'status error : AUCUNE garantie, fait ou pas');
  // r4 A-1/B-1 (convergence des deux jambes) : la classe « id codé en dur » était fermée en
  // LECTURE (gateFact — jambe 'p7' r3) et OUVERTE en ÉCRITURE — register(source, '__preview')
  // dur survivait toute la suite ; en prod : écrit '__preview', lu 'p7' ⇒ fait éternellement
  // null, la 5ᵉ ligne ne naît JAMAIS (la diaphonie par son mécanisme d'écriture). Le CÔNE
  // aussi (2ᵉ site d'écriture — une seule assertion nominale le laissait passer, mesuré r4-B).
  c.setSource(TWO_B_BROKEN); clock.tick();                  // → cône : register(cone.source, previewId)
  assert.equal(c.state().cone, true, 'précondition ARMÉE : le cône a registré');
  assert.ok(b.calls.register.length >= 2 && b.calls.register.every((x) => x.id === 'p7'),
    'TOUTE écriture porte l\'id de CE contrôleur — nominal ET cône, jamais un littéral');
  c.dispose();
});

test('panneau — ORDRE spec complet : les ✓ statiques · ✓ Byte-identique · ⚠ live · séries live', () => {
  const clock = manualClock(); const b = fakeBridge();
  b.register = (source, id) => { b.calls.register.push({ source, id }); return { ok: true, types: ['t0'], skipped: [], hasLive: true, liveSeries: ['s1'] }; };
  b.gateFact = () => ({ bars: 2033, mixedBars: 52, sinkColumns: 1, liveChecked: true, realDataChecked: false }); // mixedBars réel (A-F8)
  const c = mk(b, clock);
  c.setSource('plot live(close)'); clock.tick();
  assert.deepEqual(c.state().guarantees, [
    'No-repaint', 'No-lookahead', 'Déterministe', 'Mémoire bornée',
    'Byte-identique (interp ≡ WASM : 2033 barres × 1 col)',
    '⚠ contient live() → non-replayable',
    'séries live : s1',
  ], 'le fait s\'insère ENTRE les statiques et le badge — les ✓ avant le ⚠ (spec :999)');
  c.dispose();
});

test('panneau — le RÈGLEMENT re-rend le chip : abonnement PARESSEUX au 1er ok (jamais à la création), notify ssi ok, idempotent, désabonné au dispose', () => {
  const clock = manualClock(); const b = fakeBridge();
  let fact = null;
  const subs = new Set();
  b.gateFact = () => fact;
  b.onCompileSettled = (cb) => { subs.add(cb); return () => subs.delete(cb); };
  const c = mk(b, clock);
  assert.equal(subs.size, 0, 'PAS d\'abonnement à la création — le bridge réel créerait son service au boot du shell (contrat « rien ne se charge au boot »)');
  c.setSource('plot sma(close, 20)'); clock.tick();
  assert.equal(subs.size, 1, 'abonné au 1er register ok — le service existe alors par construction');
  let renders = 0; c.onChange(() => renders++);
  fact = { bars: 1961, mixedBars: 1961, sinkColumns: 1, liveChecked: true, realDataChecked: false };
  for (const cb of subs) cb();                              // le règlement arrive
  assert.equal(renders, 1, 'règlement pendant ok → notify (le chip relira state, la ligne est née)');
  assert.ok(c.state().guarantees.some((g) => g.startsWith('Byte-identique')), 'la ligne est là au re-read (pull-on-read, zéro état caché)');
  // r1 A-F1 — le DELTA-GUARD : notify() est le canal GÉNÉRAL (params-overlay y reconstruit
  // son panneau innerHTML='' et y purge le patch de knob en vol ; la sonde y ré-arme 12
  // relectures). Un règlement qui ne change PAS la ligne affichée — lot de FLOTTE
  // (potentiellement par tick), autre script, même fait re-réglé — ne doit RIEN tirer.
  for (const cb of subs) cb();
  for (const cb of subs) cb();
  assert.equal(renders, 1, 'fait INCHANGÉ re-réglé ×2 : ZÉRO notify — le delta-guard filtre (un slider en cours de drag n\'est pas démoli)');
  fact = { bars: 1961, mixedBars: 1961, sinkColumns: 1, liveChecked: true, realDataChecked: false, optDiag: 'optimiseur écarté (gate) : x' };
  for (const cb of subs) cb();
  assert.equal(renders, 2, 'la LIGNE change (optDiag né) : notify repart');
  c.setSource('plot ('); clock.tick();                      // → status error
  const r0 = renders;
  for (const cb of subs) cb();
  assert.equal(renders, r0, 'règlement pendant status error : PAS de notify (state() rend [] là — rien à redessiner)');
  c.setSource('plot sma(close, 20)'); clock.tick();         // re-ok : l'abonnement ne se DOUBLE pas
  assert.equal(subs.size, 1, 'idempotent : UN abonnement pour N registers ok');
  c.dispose();
  // r8B-3 : le dégât RÉEL d'un désabonnement manquant est la RÉTENTION (contrôleur mort
  // retenu dans le bus du service + coût par règlement) — PAS un re-render fantôme : le cb
  // est doublement fermé (garde disposed + listeners.clear()). Le message dit le vrai dégât.
  assert.equal(subs.size, 0, 'dispose désabonne (offSettle) — le contrôleur mort n\'est plus RETENU par le bus');
  // r8A (:213) : un bridge dont l'ABONNEMENT jette ne doit PAS basculer ok→error — le catch
  // d'ensureSettleSub absorbe (sans lui, le throw remonte dans run() et flippe le status).
  const clockT = manualClock(); const bT = fakeBridge();
  bT.gateFact = () => null;
  bT.onCompileSettled = () => { throw new Error('bus hôte défaillant'); };
  const cT = mk(bT, clockT);
  cT.setSource('plot close'); clockT.tick();
  assert.equal(cT.state().status, 'ok', 'abonnement qui JETTE : absorbé — le panneau reste ok (le fait n\'arrivera que tiré par un autre re-render)');
  cT.dispose();
  // r9 A-1 — le JUMEAU du :213 côté dispose : un off() qui JETTE ne doit pas AVORTER
  // dispose() (sans le catch, clearPending/gen++/removeAll sont sautés — le tick idle armé
  // AVANT dispose survit, et un contrôleur DISPOSÉ re-registre : l'instance fuit au chart).
  const clockD = manualClock(); const bD = fakeBridge();
  bD.gateFact = () => null;
  bD.onCompileSettled = () => () => { throw new Error('off boom'); };
  const cD = mk(bD, clockD);
  cD.setSource('plot close'); clockD.tick();                // ok + abonné (off jettera)
  const regAvant = bD.calls.register.length;
  cD.setSource('plot open');                                // tick idle ARMÉ, pas tiré
  // r10 B-1 : le test ENVELOPPE le dispose — sinon un mutant qui PROPAGE meurt ICI et les
  // jambes de fuite ne sont jamais évaluées (la fuite restait sans gardien pour un appelant
  // enveloppant, mesuré M6). La fuite se mesure D'ABORD, la propagation ENSUITE.
  let aJete = false;
  try { cD.dispose(); } catch { aJete = true; }
  clockD.tick();                                            // le timer aurait survécu à un dispose avorté
  assert.equal(bD.calls.register.length, regAvant, 'off() qui jette au dispose : AUCUN register post-dispose — le tick armé est mort, rien ne fuit');
  assert.equal(bD.live.size, 0, 'et les instances sont retirées — dispose est allé au bout');
  assert.equal(aJete, false, 'et le throw n\'est JAMAIS sorti de dispose (le contrat « jamais un throw » tient au teardown)');
  // r1 B-B3 — la paresse est « au 1er register OK », pas « au 1er register » : un register
  // REFUSÉ ne doit PAS s'abonner (le bridge réel passerait par ensureService pour rien).
  const clockR = manualClock(); const bR = fakeBridge(); const subsR = new Set();
  bR.register = () => ({ ok: false, diagnostics: [{ code: 'ErrPack', severity: 'error', message: 'x', from: 0, to: 0 }] });
  bR.gateFact = () => null;
  bR.onCompileSettled = (cb) => { subsR.add(cb); return () => subsR.delete(cb); };
  const cR = mk(bR, clockR);
  cR.setSource('plot close'); clockR.tick();                // analyse OK, register REFUSÉ → status error
  assert.equal(cR.state().status, 'error');
  assert.equal(subsR.size, 0, 'register refusé : AUCUN abonnement (le chemin ok est le SEUL à s\'abonner)');
  cR.dispose();
});

test('panneau — PARESSE de gateFact (r1 A-F2) : jamais appelé avant le 1er ok — le status-guard de state() est load-bearing (realBridge.gateFact → ensureService → binaryen au boot)', () => {
  const clock = manualClock(); const b = fakeBridge();
  let pulls = 0;
  b.gateFact = () => { pulls++; return null; };
  const c = mk(b, clock);
  c.state(); c.state();                                     // lectures au BOOT (idle) — params-overlay et renderChip le font
  assert.equal(pulls, 0, 'idle : gateFact JAMAIS appelé — un state() au boot ne crée pas le service');
  c.setSource('plot close');                                // status checking
  c.state();
  assert.equal(pulls, 0, 'checking : toujours zéro appel');
  clock.tick();                                             // → ok
  c.state();
  assert.ok(pulls >= 1, 'ok : le pull démarre — et seulement là');
  c.dispose();
});

test('panneau — optDiag LONG (r1 B-B2) : la ligne sort ENTIÈRE — showForgedLong est NON BORNÉ, et c\'est gardé', () => {
  // les fixtures courtes (< 64) laissaient survivre showForgedLong → showForged (borne 64,
  // coupe au milieu d'un nom de série dans un « … » non refermé — la classe « ligne séries
  // live sortie VIDE » déjà payée, show-forged.ts). Fixture RÉALISTE : 161 unités.
  const diag = 'optimiseur écarté (gate) : gate I7 : écart sur la série « momentum_oscillator_long_name » à la barre 1937 (attendu 0x7FF8000000000001, obtenu 0x7FF8000000000002)';
  assert.ok(diag.length > 64 + 30, `précondition ARMÉE : ${diag.length} unités, loin au-delà de la borne 64 de showForged`);
  const clock = manualClock(); const b = fakeBridge();
  b.gateFact = () => ({ bars: 1961, mixedBars: 1961, sinkColumns: 1, liveChecked: true, realDataChecked: false, optDiag: diag });
  const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  const line = c.state().guarantees.find((g) => g.startsWith('Byte-identique'));
  assert.ok(line, 'ligne présente');
  assert.ok(line.endsWith(` — ${diag}`), 'le texte sort ENTIER — aucun guillemet orphelin, aucun mot tronqué (non borné : le texte d\'affichage sort ENTIER)');
  c.dispose();
});

test('panneau — optDiag (optimiseur écarté, O0 gaté servi) : APPENDU à la ligne et ÉCHAPPÉ (le texte de gate peut porter un nom de série utilisateur)', () => {
  const clock = manualClock(); const b = fakeBridge();
  // cas nominal : suffixe exact, texte moteur propre
  b.gateFact = () => ({ bars: 1961, mixedBars: 1961, sinkColumns: 1, liveChecked: true, realDataChecked: false, optDiag: 'optimiseur écarté (gate) : test' });
  const c = mk(b, clock);
  c.setSource('plot close'); clock.tick();
  const line = c.state().guarantees.find((g) => g.startsWith('Byte-identique'));
  assert.equal(line, 'Byte-identique (interp ≡ WASM : 1961 barres × 1 col) — optimiseur écarté (gate) : test',
    'le diagnostic REMONTE enfin au panneau (avant B il était PERDU — worker→service le laissait tomber, GUAR-i7-mesure §2.3)');
  c.dispose();
  // payload hostile : l'erreur de gate embarque un nom de sink (String utilisateur) à bidi
  const clock2 = manualClock(); const b2 = fakeBridge();
  b2.gateFact = () => ({ bars: 1961, mixedBars: 1961, sinkColumns: 1, liveChecked: true, realDataChecked: false, optDiag: 'sink a\u202Eb diverge' });
  const c2 = mk(b2, clock2);
  c2.setSource('plot close'); clock2.tick();
  const l2 = c2.state().guarantees.find((g) => g.startsWith('Byte-identique'));
  assert.ok(l2, 'ligne présente');
  assert.ok(!l2.includes('\u202E'), 'le bidi BRUT n\'atteint JAMAIS le panneau (showForgedLong à la construction — doctrine MT-SHOW, patron T7-PSL)');
  assert.ok(l2.includes('a\\u202Eb'), 'échappement visible \\u202E');
  // optDiag VIDE ('') ≡ absent : pas de suffixe pendouillant
  const clock3 = manualClock(); const b3 = fakeBridge();
  b3.gateFact = () => ({ bars: 10, mixedBars: 10, sinkColumns: 1, liveChecked: false, realDataChecked: false, optDiag: '' });
  const c3 = mk(b3, clock3);
  c3.setSource('plot close'); clock3.tick();
  assert.equal(c3.state().guarantees[4], 'Byte-identique (interp ≡ WASM : 10 barres × 1 col)', 'optDiag vide ≡ absent — jamais un «  —  » pendouillant');
  c3.dispose();
});
