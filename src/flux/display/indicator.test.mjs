// src/flux/display/indicator.test.mjs — P2 étape 4b : script Flux → def registry citoyen-identique.
// La preuve centrale : def.compute(cols-HÔTE) ≡ byte les kernels natifs (mêmes colonnes que
// ce que le host de rendu recevrait d'un indicateur natif).
import test from 'node:test';
import assert from 'node:assert/strict';

import { compileFluxIndicator, registerFluxIndicator, derivePackPresentation, sourceToDag, firstPlotLabel } from './indicator.ts';
import { COLOR_CONSTS } from '../lang/color-value.ts';
import { runDag } from '../lang/interp.ts';
import { toDisplaySinks } from '../lang/sink-f32.ts';
import { ema, sma, wma } from '../../indicators/lib/ma.ts';
import { rsi, cci, roc } from '../../indicators/lib/oscillators.ts';
import { bollinger, stddev } from '../../indicators/lib/volatility.ts';
// testkit PARTAGÉ (coverage-lock : MATRICE compute≡natif + loi métamorphique ×2, réutilisant les
// fixtures HOSTILES walk/holes/plateau au lieu du seul RNG mono-seed local à ce fichier).
import { mkWalk, scalePrices, assertScaleLaw, hostileDatasets } from '../../../tests/flux-lawkit.mjs';

/** cols à la forme HÔTE (indicators/registry.ts IndicatorCols) : close = COPIE f32, o/h/l f64. */
function hostCols(n, seed) {
  let a = seed >>> 0;
  const rnd = () => ((a = (a * 1664525 + 1013904223) >>> 0), a / 2 ** 32);
  const open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n),
    closeF64 = new Float64Array(n), volume = new Float64Array(n);
  let px = 100;
  for (let i = 0; i < n; i++) {
    open[i] = px;
    px = Math.max(1, px + (rnd() - 0.5) * 4);
    closeF64[i] = px;
    high[i] = Math.max(open[i], closeF64[i]) + rnd();
    low[i] = Math.min(open[i], closeF64[i]) - rnd();
    volume[i] = 1000 + rnd() * 500;
  }
  const close = new Float32Array(n);
  close.set(closeF64);
  return { open, high, low, close, volume, timeAt: (i) => 1700000000 + i * 3600 };
}

const bytes = (ta) => Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength);

/** adapte un dataset TESTKIT (mkWalk/hostileDatasets — BarData f64 : time/open/high/low/close/
 * volume) à la forme HÔTE ci-dessus (close COPIE f32, o/h/l f64, timeAt) : le pont vers les
 * fixtures HOSTILES PARTAGÉES (walk/holes/plateau) pour les locks compute≡natif/métamorphique
 * ci-dessous, au lieu du seul RNG mono-seed de hostCols(). */
function hostColsOf(d) {
  const close = new Float32Array(d.close.length);
  close.set(d.close);
  return { open: d.open, high: d.high, low: d.low, close, volume: d.volume, timeAt: (i) => d.time[i] };
}

test('E1b — @clock : rsi@"1h" via def garde ses refLines 30/50/70 (opMetaOf → gkernel — revue T1 F1)', () => {
  // le kernel RACINE d'un sink @clock est un gkernel (nom perdu par la def, v1) : le méta
  // doit se résoudre à travers lui exactement comme à travers un kernel chart-domaine
  const r = compileFluxIndicator('def f() = rsi(close, 5)\nplot f()@"1h"', { id: 'rsi-clk', label: 'RSI 1h' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.deepEqual(r.defs[0].def.refLines.map((x) => x.value), [30, 50, 70], 'opMeta rsi à travers gkernel');
  const d = compileFluxIndicator('def f() = cci(hlc3, 5)\nplot f()@"1h"', { id: 'cci-clk', label: 'CCI 1h' });
  assert.ok(d.ok);
  assert.deepEqual(d.defs[0].def.refLines.map((x) => x.value), [-100, 0, 100], 'opMeta cci à travers gkernel');
});

test('E1 — « RSI » : def pane fixed [0,100], refLines 30/50/70, knob k<id>, compute ≡ natif (byte)', () => {
  const r = compileFluxIndicator('plot rsi(close, input(14, 2..100))', { id: 'my-rsi', label: 'Mon RSI' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.equal(r.defs.length, 1);
  const { type, def } = r.defs[0];
  assert.equal(type, 'flux:my-rsi');
  assert.equal(def.mode, 'pane');
  assert.equal(def.paneScale, 'fixed');
  assert.deepEqual(def.paneRange, [0, 100]);
  assert.deepEqual(def.refLines.map((x) => x.value), [30, 50, 70]); // opMeta rsi ∪ (lo+hi)/2
  assert.ok(def.inThread, 'routé moteur sync (le Worker ne connaît pas ce def)');
  const kKeys = Object.keys(def.params);
  assert.equal(kKeys.length, 1, 'un knob = un nœud input');
  assert.deepEqual(def.params[kKeys[0]], { min: 2, max: 100, step: 1 });
  assert.equal(def.defaults[kKeys[0]], 14);
  assert.equal(def.paneLabel(def.defaults), 'Mon RSI (14)');
  assert.equal(def.series.length, 1);
  assert.equal(def.series[0].type, 'line');
  assert.equal(def.series[0].cssClass, 'flux-osc');

  const cols = hostCols(300, 42);
  const out = def.compute(cols, def.defaults);
  const col = out[def.series[0].name];
  assert.ok(col instanceof Float32Array);
  assert.notEqual(def.compute(cols, def.defaults)[def.series[0].name], col, 'colonnes FRAÎCHES à chaque compute (contrat registry)');
  assert.deepEqual(bytes(col), bytes(rsi(cols.close, 14)), 'compute ≡ rsi natif à l’octet');
  // le knob agit : cfg 21 ≡ natif 21
  assert.deepEqual(bytes(def.compute(cols, { [kKeys[0]]: 21 })[def.series[0].name]), bytes(rsi(cols.close, 21)), 'knob k<id> → period 21');
});

test('E1 — « EMA » : def overlay (kind price → axe prix partagé), compute ≡ natif (byte)', () => {
  const r = compileFluxIndicator('plot ema(close, input(20, 2..500))', { id: 'my-ema' });
  assert.ok(r.ok);
  const { def } = r.defs[0];
  assert.equal(def.mode, 'overlay');
  assert.equal(def.paneScale, undefined, 'un overlay n’a pas d’échelle de pane');
  assert.equal(def.series[0].cssClass, 'flux-price');
  const cols = hostCols(250, 7);
  const out = def.compute(cols, def.defaults);
  assert.deepEqual(bytes(out[def.series[0].name]), bytes(ema(cols.close, 20)), 'compute ≡ ema natif');
});

test('T7-PSL — register : liveSeries NOMME les séries des sinks live (l\'attribution EXACTE, pas le OR) ; series[j].live posé ; sink live sans série nommé par espèce', () => {
  const registry = {};
  const r = registerFluxIndicator(registry, 'plot live(ema(close, 9)) as emaL\nplot sma(close, 5)\nmark live(close) > open', { id: 'psl' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.equal(r.hasLive, true, 'badge programme');
  // le def du sink LIVE : toutes ses séries portent live ; le def du sink NU : aucune
  const dLive = registry[r.types[0]], dPlain = registry[r.types[1]];
  assert.ok(dLive.series.every((s) => s.live === true), 'series[j].live posé sur le def du sink live');
  assert.ok(dPlain.series.every((s) => s.live === undefined), 'le def nu : champ ABSENT');
  // nommage : alias `as` du plot live + l'ESPÈCE du mark (sink sans série tracée)
  assert.deepEqual(r.liveSeries, ['emaL', 'mark'], 'attribution nommée : alias > noms > espèce');
  // fold r3 LOW-C + r23 (revue A) : un label de mark SANS CONTENU (`""`, blancs, TAB, NBSP)
  // retombe sur l'espèce — jamais un nom BLANC ni un blanc BRUT au panneau. Le TROISIÈME lecteur
  // de sink.label passait la truthiness sur le BRUT quand r22 normalisait les deux autres :
  // `"\t"` affichait « séries live : 	 » (showForged échappe les C0). `texteNet` aligne tout.
  for (const [srcE, quoi] of [['mark live(close) > open ""', 'VIDE'], ['mark live(close) > open " "', 'BLANC'],
    ['mark live(close) > open "\t"', 'TAB'], ['mark live(close) > open " "', 'NBSP']]) {
    const regE = {};
    const rE = registerFluxIndicator(regE, srcE, { id: 'pslE' });
    assert.ok(rE.ok, JSON.stringify(!rE.ok && rE.diagnostics));
    assert.deepEqual(rE.liveSeries, ['mark'], `label ${quoi} ⇒ espèce (texteNet — jamais un nom blanc au panneau)`);
  }
  // le miroir sans live : liveSeries VIDE (jamais un OR programme)
  const reg2 = {};
  const r2 = registerFluxIndicator(reg2, 'plot ema(close, 9)', { id: 'psl2' });
  assert.ok(r2.ok);
  assert.deepEqual(r2.liveSeries, [], 'zéro live ⇒ liste vide');
  assert.equal(r2.hasLive, false);
});

test('T7-PSL — la VALEUR d\'un label plein est NORMALISÉE au panneau, comme dans def.label', () => {
  // r28 (revue B, MOY) : cette jambe vivait en QUEUE du test register — jamais évaluée sous les
  // mutants qui mouraient plus haut, et AUCUN mutant ne la gardait (supprimable à 100 %). SON
  // test ; son gardien est la normalisation de stmtLbl au compile (stmtVoice porte la valeur).
  const regH = {};
  const rH = registerFluxIndicator(regH, 'mark live(close) > open "  h  "', { id: 'pslH' });
  assert.ok(rH.ok, JSON.stringify(!rH.ok && rH.diagnostics));
  assert.deepEqual(rH.liveSeries, ['h'], 'bords rognés au panneau (LA valeur du compile, pas une re-dérivation)');
});

test('def.label — un `opts.label` LÉGAL et long n\'est PAS tronqué (la borne de showForged est celle d\'un DIAGNOSTIC)', () => {
  // `showForged` est un formateur de messages de REJET : sa borne par défaut (64) y est juste.
  // L\'importer telle quelle sur un libellé d\'AFFICHAGE le couperait en plein mot, sans ellipse,
  // sur une entrée parfaitement légale — et cette branche-ci n\'a JAMAIS vu l\'ellipse de
  // `firstPlotLabel`, qui est l\'alternative du `||`. On échappe donc sans borner.
  const L = 'Croisement haussier confirmé par un volume supérieur à la moyenne mobile lente';
  assert.ok(L.length > 64, 'le témoin dépasse la borne de diagnostic');
  const c = compileFluxIndicator('plot close', { id: 'x', label: L });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  assert.equal(c.defs[0].def.label, L, 'le libellé d\'hôte voyage ENTIER');
  // et ses blancs sont normalisés comme sur l'autre bras du `||` : sans ça une tabulation
  // ressortirait en `\\u0009` à l'écran — l'artefact exact que la normalisation évite ailleurs.
  const t = compileFluxIndicator('plot close', { id: 'x', label: 'a\u0009b   c' });
  assert.ok(t.ok, JSON.stringify(!t.ok && t.diagnostics));
  assert.equal(t.defs[0].def.label, 'a b c', 'blancs normalisés, aucun échappement visible');
});

test('firstPlotLabel — aucun texte de COMMENTAIRE ni de LITTÉRAL ne peut se faire passer pour une ligne `plot`', () => {
  // ⚠ CE TEST A CHANGÉ DE FONDEMENT (round 18). Il gardait une DÉCOUPE à la regex, dont il fallait
  // prouver qu'elle n'était « ni trop large ni trop étroite ». Le libellé vient désormais du SPAN
  // que rend le PARSEUR : la question ne se pose plus par construction — le parseur sait ce qu'est
  // un commentaire et ce qu'est un littéral. Les jambes restent, comme NON-RÉGRESSION de la
  // propriété qui compte : un texte que le crible n'a JAMAIS vu (il ne lit que l'AST) ne doit pas
  // pouvoir devenir la voix affichée.
  assert.equal(firstPlotLabel('x = 1 // note\rplot FORGE\nplot close'), 'close', 'CR dans un commentaire : inerte');
  assert.equal(firstPlotLabel('x = "\u2028plot FORGE"\nplot close'), 'close', 'U+2028 dans un littéral : inerte');
  assert.equal(firstPlotLabel('x = 1 // note\u2029plot FORGE\nplot close'), 'close', 'U+2029 : inerte');
  // LA JAMBE QUI MANQUAIT, et qui a coûté le round : un commentaire de BLOC multi-ligne. Le `\n`
  // n'est PAS une frontière d'instruction à l'intérieur d'un bloc, donc l'ancienne découpe forgeait
  // une ligne `plot` depuis le commentaire — la source traçait `ema(close, 9)` et la légende
  // affichait `FORGE`. Aucun test du fichier n'employait de commentaire de bloc : il y en avait ZÉRO.
  assert.equal(firstPlotLabel('x = 1 /*\nplot FORGE\n*/\nplot ema(close, 9)'), 'ema(close, 9)',
    'bloc multi-ligne contenant le mot `plot` : la voix reste l\'expression RÉELLEMENT tracée');
  // et les DEUX séparateurs réels du langage restent servis
  assert.equal(firstPlotLabel('plot ema(close, 9)\r\nplot open'), 'ema(close, 9)', 'CRLF sert');
  assert.equal(firstPlotLabel('plot ema(close, 9)\nplot open'), 'ema(close, 9)', 'LF sert');
});

test('firstPlotLabel — `mark` et `fill` portent AUSSI la voix (sinon ils peignent l\'id MACHINE)', () => {
  // ⚠ TROUVAILLE DU ROUND 20. Le repli ne regardait que `plot`. Or `mark`, `fill` et `color bars`
  // sont des sinks d'ANALYSE : ils installent un def dont le LABEL atteint la LÉGENDE
  // (`indicator-legend.ts` : `base = (def && def.label) ? def.label : inst.type` — une TRUTHINESS,
  // pas un `??` : c'est elle qui transforme un label VIDE en ID machine ; la version r21 de cette
  // ligne citait `??` et masquait le bug — r22. Le « paneLabel PEINT » d'une version antérieure
  // était l'autre mauvais mécanisme, r21).
  // Un script d'une ligne — `mark close > open` — affichait donc « e2eprobe » en légende, le bug
  // exact que ce repli existe pour supprimer.
  assert.equal(firstPlotLabel('mark close > open'), 'close > open', '`mark` : sa CONDITION est sa voix');
  assert.equal(firstPlotLabel('fill 0 .. close'), '0 .. close', '`fill` : ses deux BORNES, telles qu\'écrites');
});

test('firstPlotLabel — un `mark` LIBELLÉ rend la VALEUR d\'auteur, sans ses délimiteurs (r20)', () => {
  // r31 (revue B) : éclaté — le r30 avait déclaré « le trou de SURVEILLANCE est fermé, il ne
  // reste que l'observabilité » : faux dans les deux sens, les jambes de l'ombre sont ROUGES
  // sous les mutants voisins, jamais atteintes. ⚠ r32 : l'éclatement SÉMANTIQUE livré ici
  // convertit QUATRE jambes de cette bande, et `LBL-sink-voice` y passe de 1 à SIX jambes
  // observables (19 sur le fichier entier) — une version r31 gravait ici 7 et 11, qui sont les
  // chiffres de l'éclatement MAXIMAL mesuré comme BORNE HAUTE, jamais livré. Le chiffre d'une
  // borne ne se cite pas comme celui du livré.
  assert.equal(firstPlotLabel('mark close > open "hausse"'), 'hausse',
    'un `mark` LIBELLÉ rend sa valeur, pas `"hausse"` guillemets compris');
  // ⚠ LES DEUX FORMES DE CHAÎNE. Le premier correctif ne testait que le littéral simple : un
  // libellé INTERPOLÉ retombait sur la tranche de source et ressortait `"a{close}b"`, guillemets
  // compris — le bug d'à côté, rouvert sur la forme voisine (trouvé au round 21 en sondant les
  // cas dégénérés, pas en relisant).
  assert.equal(firstPlotLabel('mark close > open "a{close}b"'), 'a{close}b',
    'un libellé INTERPOLÉ perd aussi ses délimiteurs');
  // ⚠ ET LA VALEUR D'AUTEUR, PAS LA TRANCHE (r21, revue A) : le correctif des délimiteurs
  // laissait les ÉCHAPPEMENTS A12 dans la voix — `C:\dossier` s'affichait `C:\\dossier`,
  // antislash doublé, un artefact visible sur une entrée valide. La reconstruction AST (frags
  // déséchappés + source des trous) rend ce que l'auteur a écrit. (Fixtures en échappements JS :
  // `\\\\` dans la source du test = `\\` dans la source Flux = `\` dans la valeur.)
  assert.equal(firstPlotLabel('mark close > open "C:\\\\dossier {close}"'), 'C:\\dossier {close}',
    'un libellé INTERPOLÉ défait AUSSI les échappements — frags AST, pas tranche moins guillemets');
});

test('firstPlotLabel — l\'accolade ÉCHAPPÉE redevient littérale dans la voix (r21)', () => {
  // r31 : SA jambe — elle vivait en queue et n'était le point de mort d'aucun mutant.
  assert.equal(firstPlotLabel('mark close > open "a\\{b {close}"'), 'a{b {close}',
    'l\'accolade échappée \\{ redevient une accolade LITTÉRALE dans la voix');
  // ⚠ un libellé SANS CONTENU n'est pas une voix (r21, revue A) : poussé tel quel il était JETÉ
  // par le filtre aval et le def retombait sur l'ID MACHINE (« e2eprobe · mark 0 » en légende).
  // Vide ⇒ la CONDITION reprend, comme si le libellé était absent.
  assert.equal(firstPlotLabel('mark close > open ""'), 'close > open', 'libellé VIDE ⇒ la voix est la condition');
});

test('firstPlotLabel — un libellé BLANC, TAB ou NBSP n\'est pas une voix : la CONDITION reprend (r21)', () => {
  // r31 : les trois orthographes vivaient en queue du test cumulé — jamais évaluées, donc
  // supprimables à catalogue 100 % (mesuré). La normalisation `\s` couvre NBSP.
  for (const [src, quoi] of [['mark close > open " "', 'BLANC'], ['mark close > open "\t"', 'TAB'],
    ['mark close > open "\u00a0"', 'NBSP']]) {
    assert.equal(firstPlotLabel(src), 'close > open', `libellé ${quoi} ⇒ la voix est la CONDITION`);
  }
});

test('firstPlotLabel — ORDRE SOURCE : le premier sink d\'analyse gagne, quel que soit son genre (r20)', () => {
  // r31 : SA jambe (elle vivait en queue ; LBL-sink-voice la rougit, mesuré sous éclatement).
  assert.equal(firstPlotLabel('mark close > open\nplot ema(close, 9)'), 'close > open', 'le premier DANS LA SOURCE');
  assert.equal(firstPlotLabel('plot ema(close, 9)\nmark close > open'), 'ema(close, 9)', 'et réciproquement');
});

test('firstPlotLabel — bout-en-bout : plus jamais l\'id machine sur un script d\'analyse (r20)', () => {
  const c = compileFluxIndicator('mark close > open', { id: 'flux:machine' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  assert.ok(!String(c.defs[0].def.label).includes('flux:machine'), 'jamais l\'id machine');
});

test('def.label — « vide ≡ absent » vaut AUSSI pour la COMPOSITION, pas seulement firstPlotLabel (r22)', () => {
  // Le r21 avait corrigé firstPlotLabel ; un étage plus bas, `sink.label || 'mark 0'` et le `??`
  // de loneAlias voyaient encore le '' : la légende disait « close > open · mark 0 » — le jeton
  // POSITIONNEL MACHINE sur un def UNIQUE — et un TAB de libellé voyageait BRUT dans le suffixe
  // (la doctrine de normalisation ne couvrait qu'un bras). Cible : byte-identique à l'ABSENT.
  const absent = compileFluxIndicator('mark close > open', { id: 'e2eprobe' });
  const vide = compileFluxIndicator('mark close > open ""', { id: 'e2eprobe' });
  const blanc = compileFluxIndicator('mark close > open " "', { id: 'e2eprobe' });
  const tab = compileFluxIndicator('mark close > open "\t"', { id: 'e2eprobe' });
  assert.ok(absent.ok && vide.ok && blanc.ok && tab.ok, 'les quatre formes compilent');
  assert.equal(absent.defs[0].def.label, 'close > open', 'témoin : la forme ABSENTE est nue');
  assert.equal(vide.defs[0].def.label, 'close > open', 'libellé VIDE ⇒ byte-identique à la forme absente — jamais « · mark 0 »');
});

test('def.label — « vide ≡ absent » : le critère est NET (BLANC, TAB, NBSP ⇒ la condition reprend, r22-r29)', () => {
  // r29 (revue B) : éclaté — les orthographes BLANC/TAB/NBSP vivaient en queue et n'étaient le
  // point de mort d'AUCUN mutant (supprimables à catalogue 100 %), alors que la régression
  // « égalité BRUTE » (`texte === ''` au lieu de `texteNet(texte) === ''`) est l'orthographe-
  // pour-classe que ce volet a corrigée sur les TROIS autres sites de vacuité. Mutant
  // LBL-empty-blank.
  const absent = compileFluxIndicator('mark close > open', { id: 'e2eprobe' });
  assert.ok(absent.ok, 'témoin');
  // ⚠ r30 (revue A) : l'ANCRE ABSOLUE, sans quoi l'oracle est purement RELATIF — « blanc ≡
  // absent » serait satisfait par « les deux valent l'ID MACHINE », c'est-à-dire par le bug r21
  // que cette jambe existe pour interdire (mesuré sous LBL-sink-voice : les deux sorties
  // tombaient à « e2eprobe » et le tronc restait VERT).
  assert.equal(absent.defs[0].def.label, 'close > open', 'témoin ANCRÉ : la CONDITION est la voix, jamais l\'id machine');
  for (const [src, quoi] of [['mark close > open " "', 'BLANC'], ['mark close > open "\t"', 'TAB'],
    ['mark close > open " "', 'NBSP']]) {
    const c = compileFluxIndicator(src, { id: 'e2eprobe' });
    assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
    assert.equal(c.defs[0].def.label, absent.defs[0].def.label, `libellé ${quoi} ⇒ byte-identique à la forme ABSENTE`);
  }
});

test('def.label — l\'écho reste fermé sous les DEUX transformations de la voix (r22)', () => {
  // r28 (revue B) : cette jambe vivait en QUEUE du test « vide ≡ absent » — jamais évaluée
  // quand une assertion antérieure mourait d'abord, et la note de LBL-stmt-voice annonçait
  // deux jambes rouges à tort. SON test (doctrine r26/r27).
  const multi = compileFluxIndicator('mark close > open "hausse   forte"', { id: 'e2eprobe' });
  assert.ok(multi.ok, JSON.stringify(!multi.ok && multi.diagnostics));
  assert.equal(multi.defs[0].def.label, 'hausse forte', 'blancs multiples ⇒ nu et NORMALISÉ (pas « hausse forte · hausse   forte »)');
  const long = compileFluxIndicator(`mark close > open "${'a'.repeat(49)}"`, { id: 'e2eprobe' });
  assert.ok(long.ok, JSON.stringify(!long.ok && long.diagnostics));
  assert.equal(long.defs[0].def.label, 'a'.repeat(49), '49 caractères ⇒ nu et ENTIER (l\'écho se détecte en voix d\'affichage, mais le label EXPLICITE ne se tronque jamais — pas « élidé · entier »)');
});

test('def.label — un `title:` authoré n\'est JAMAIS écrasé par la ré-écriture nue (r21-r22)', () => {
  // r30 (revue A) : le nom avait gardé « et un title: VIDE est ABSENT », propriété DÉMÉNAGÉE au
  // tronc voisin par l'éclatement r29 — un test qui nomme la décision d'un autre.
  // régression r21 : pour un mark libellé, label === loneAlias est TOUJOURS vrai ⇒ la clause
  // d'écho écrasait le title — légende « hausse », a11y « Signal … » : surfaces divergentes
  // (le paneLabel d'un mark, lui, n'est jamais peint : overlay par construction, r21).
  const t = compileFluxIndicator('mark close > open "hausse" { title: "Signal de retournement" }', { id: 'e2eprobe' });
  assert.ok(t.ok, JSON.stringify(!t.ok && t.diagnostics));
  assert.equal(t.defs[0].def.label, 'Signal de retournement', 'le title est la voix de la LÉGENDE aussi — jamais écrasé par la ré-écriture nue');
});

test('def.label — un `title:` VIDE ou BLANC est ABSENT : la voix sert, jamais \'\' (r22)', () => {
  // r29 (revue B) : éclaté du test title, qui cumulait CINQ propriétés pour DEUX points de mort
  // — trois jambes n'étaient jamais évaluées, et la note de LBL-empty-title promettait les
  // quatre. La doctrine « une assertion par fixture » (r18) était écrite deux lignes plus bas
  // et appliquée à la seule voie hôte.
  // la classe « vide ≡ absent », orthographe title : '' n'est pas nullish ⇒ def.label=''
  // traversait le `??`, et la TRUTHINESS de la légende rendait inst.type — l'ID MACHINE.
  const v = compileFluxIndicator('plot rsi(close, 14) { pane; title: "" }', { id: 'e2eprobe' });
  assert.ok(v.ok, JSON.stringify(!v.ok && v.diagnostics));
  assert.equal(v.defs[0].def.label, 'rsi(close, 14)', 'title VIDE ⇒ absent : la voix sert, jamais \'\' (que la légende lit ID machine)');
  const b = compileFluxIndicator('plot close { title: " " }', { id: 'e2eprobe' });
  assert.ok(b.ok, JSON.stringify(!b.ok && b.diagnostics));
  assert.equal(b.defs[0].def.label, 'close', 'title BLANC ⇒ idem');
});

test('def.label — la VALEUR du `title:` est NETTE : TAB normalisé, bords rognés, jamais tronquée (r23)', () => {
  // r23 (revue A) : la VALEUR du title est NETTE — r22 partageait le critère de vide mais
  // laissait TAB/bords voyager vers label, paneLabel ET descripteur a11y (la seule orthographe
  // restée brute). Jamais tronquée : le contrat « label explicite entier » vaut pour le title.
  const n = compileFluxIndicator('plot close { title: "a\tb" }', { id: 'e2eprobe' });
  assert.ok(n.ok, JSON.stringify(!n.ok && n.diagnostics));
  assert.equal(n.defs[0].def.label, 'a b', 'un TAB dans le title est NORMALISÉ (plus de brut vers la légende)');
  const bords = compileFluxIndicator('plot close { title: "  T  " }', { id: 'e2eprobe' });
  assert.ok(bords.ok, JSON.stringify(!bords.ok && bords.diagnostics));
  assert.equal(bords.defs[0].def.label, 'T', 'les bords du title sont rognés');
});

// ⚠ r25 (revue B) : les décisions de la voie hôte vivent dans des tests SÉPARÉS — un test qui
// en cumulait trois mourait à sa première assertion et rendait les suivantes INOBSERVABLES par
// mutant (« UNE FIXTURE PAR ORTHOGRAPHE, ET UNE ASSERTION PAR FIXTURE », doctrine r18).
test('def.label — opts.label BLANC ≡ absent (r23 : la voie hôte partage le critère)', () => {
  // LOW-4 : `''` retombait déjà sur la voix (le `||`), un BLANC non — ligne de légende BLANCHE.
  for (const [lbl, quoi] of [[' ', 'BLANC'], ['\t', 'TAB'], [' ', 'NBSP']]) {
    const c = compileFluxIndicator('plot close', { id: 'e2eprobe', label: lbl });
    assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
    assert.equal(c.defs[0].def.label, 'close', `opts.label ${quoi} ⇒ absent : la voix sert, jamais une ligne blanche`);
  }
});

// r27 (revue A) : l'éclatement r26 avait gardé l'ANCIEN nom cumulé sur ce tronc — « paires
// distinctes » et « collision de PRODUCTION » vivent chacune dans LEUR test ci-dessous, et un
// audit par NOM concluait à une couverture que ce test n'a plus.
test('def.label — l\'écho hôte : matrice opts.label ≡ libellé ⇒ forme nue (r22-r24)', () => {
  // La matrice : opts.label ≡ libellé sous 8 formes ⇒ toujours nu (r23 fermait l'écho hôte).
  const cas =[['hausse', 'propre'], [' hausse', 'espace de tête'], ['hausse ', 'espace de queue'],
    ['hausse  forte', 'double interne'], ['hausse\tforte', 'TAB interne'],
    ['c'.repeat(48), '48 caractères'], ['a'.repeat(49), '49 caractères'], ['b'.repeat(60), '60 caractères']];
  for (const [lbl, quoi] of cas) {
    const c = compileFluxIndicator(`mark close > open "${lbl}"`, { id: 'e2eprobe', label: lbl });
    assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
    assert.ok(!String(c.defs[0].def.label).includes(' · '),
      `${quoi} : opts.label ≡ libellé ⇒ forme nue, jamais « X · X » (obtenu : ${JSON.stringify(c.defs[0].def.label)})`);
  }
});

test('def.label — paire hôte DISTINCTE (préfixe 45 partagé) ⇒ PAS un écho (r24)', () => {
  // r26 (revues A+B) : chaque décision d'écho vit dans SON test — en queue d'un test cumulé,
  // une jambe n'est JAMAIS évaluée quand une antérieure meurt d'abord (node:test s'arrête à la
  // première assertion), et le mutant censé la garder meurt ailleurs.
  const hostL = 'a'.repeat(60);
  const sinkL = 'a'.repeat(61);
  const coll = compileFluxIndicator(`mark close > open "${sinkL}"`, { id: 'e2eprobe', label: hostL });
  assert.ok(coll.ok, JSON.stringify(!coll.ok && coll.diagnostics));
  assert.equal(coll.defs[0].def.label, `${hostL} · ${sinkL}`,
    'deux textes DISTINCTS (préfixe 45 partagé) ne sont PAS un écho — le label hôte reste en légende');
  const echoL = compileFluxIndicator(`mark close > open "${hostL}"`, { id: 'e2eprobe', label: hostL });
  assert.ok(echoL.ok, JSON.stringify(!echoL.ok && echoL.diagnostics));
  assert.equal(echoL.defs[0].def.label, hostL, 'témoin : la même paire IDENTIQUE longue reste un écho — nu et ENTIER');
});

test('def.label — la COLLISION DE PRODUCTION est composée, jamais un faux écho (r25)', () => {
  // ⚠ LA COLLISION DE PRODUCTION (r25, revue A) : SANS aucun opts.label. La voix dérivée vient
  // d'un AUTRE statement que le lone plottable (`color bars` est filtré de plottable) et partage
  // son préfixe net de 45 avec le libellé du mark — les formes r23/r24 égalisaient deux ÉLISIONS
  // et le label du mark écrasait tout en légende pendant que description/paneLabel affichaient
  // la voix du color bars (surfaces divergentes). L'écho entier-à-entier COMPOSE.
  const condL = 'close > open and close > open and close > open and high > low';
  const markL = 'close > open and close > open and close > opeTOUT AUTRE TEXTE D AUTEUR';
  const prod = compileFluxIndicator(`color bars: ${condL}\nmark close > open "${markL}"`, { id: 'e2eprobe' });
  assert.ok(prod.ok, JSON.stringify(!prod.ok && prod.diagnostics));
  const markDef = prod.defs.find((d) => d.def.mode !== 'barcolor');
  assert.ok(markDef, 'le def du mark existe');
  assert.ok(String(markDef.def.label).includes(' · '),
    `voix d'un AUTRE statement + préfixe 45 partagé ⇒ COMPOSÉ, jamais un faux écho (obtenu : ${JSON.stringify(markDef.def.label)})`);
  // témoin : le MÊME mark, SEUL (la voix dérivée est la SIENNE) ⇒ écho vrai, nu et ENTIER
  const seul = compileFluxIndicator(`mark close > open "${markL}"`, { id: 'e2eprobe' });
  assert.ok(seul.ok, JSON.stringify(!seul.ok && seul.diagnostics));
  assert.equal(seul.defs[0].def.label, markL, 'témoin : seul, le libellé long est un écho vrai — nu et entier');
});

test('def.label — la VALEUR de la voie hôte est NETTE (r24 : bords/TAB rognés, alignée title/liveSeries)', () => {
  const vb = compileFluxIndicator('plot close', { id: 'e2eprobe', label: '  Mon Indic  ' });
  assert.ok(vb.ok, JSON.stringify(!vb.ok && vb.diagnostics));
  assert.equal(vb.defs[0].def.label, 'Mon Indic', 'les bords d\'un opts.label sont rognés (texteNet)');
});

// r27 (revue A) : même classe que le tronc d'écho — le nom cumulé r25 restait sur un test qui
// ne couvre plus QUE le co-tracé (la source ⊤ vit dans SON test ci-dessous).
test('description a11y — unités MIXTES co-tracées : la phrase s\'AJOUTE, et le WarnUnits parle la même langue (r25-r26)', () => {
  // r24 REMPLAÇAIT l'a11y meneuse par « unités co-tracées incompatibles » — FAUX sur la 2ᵉ
  // source d'unitMixed (⊤-composante A9 : une SEULE colonne, rien de co-tracé) et destructeur
  // d'information (l'a11y remplacée ne nommait parfois aucune unité). r25 : patron du paneLabel,
  // la phrase se SUFFIXE — vraie pour les deux sources — et l'a11y meneuse reste entière.
  const mix = compileFluxIndicator('r = close / open\nplot { d: unit.km(r), w: unit.kg(r) }', { id: 'e2eprobe' });
  assert.ok(mix.ok, JSON.stringify(!mix.ok && mix.diagnostics));
  assert.ok(String(mix.defs[0].def.description).includes('mesure en km'),
    `l'a11y meneuse SURVIT (obtenu : ${mix.defs[0].def.description})`);
  assert.ok(String(mix.defs[0].def.description).includes('unités d’axe mixtes ou indéterminées'),
    `et la décision du pane s'y AJOUTE (obtenu : ${mix.defs[0].def.description})`);
  // r26 (revue A) : le WarnUnits porte le MÊME libellé de classe (« co-tracées » était faux sur
  // la source ⊤ — la même orthographe que la description corrigée r25, restée à 120 lignes)
  assert.ok((mix.warnings ?? []).some((w) => String(w.message).includes('mixtes ou indéterminées')),
    'le WarnUnits parle la même langue que la description');
});

test('description a11y — la source ⊤ (une SEULE colonne) porte le suffixe sans prétendre un co-tracé (r25-r26)', () => {
  // la 2ᵉ source : ⊤-composante par-colonne (nz de deux séries d'unités ≠) — une seule colonne
  const top = compileFluxIndicator('plot nz(series("BTC-USD").close, series("BTC-EUR").close)', { id: 'e2eprobe' });
  assert.ok(top.ok, JSON.stringify(!top.ok && top.diagnostics));
  assert.equal(top.defs[0].def.unitMixed, true, 'prémisse : la ⊤-composante pose unitMixed sur UNE colonne');
  assert.ok(String(top.defs[0].def.description).includes('unités d’axe mixtes ou indéterminées'),
    `la phrase vaut aussi pour la source ⊤ (obtenu : ${top.defs[0].def.description})`);
  assert.ok(!String(top.defs[0].def.description).includes('co-tracées'),
    'et ne prétend plus un co-tracé inexistant');
  // r26 : le WarnUnits de la source ⊤ non plus (2 témoins colonne-unique de la revue A)
  assert.ok((top.warnings ?? []).some((w) => w.code === 'WarnUnits' && !String(w.message).includes('co-tracées')),
    `le WarnUnits ⊤ ne prétend pas un co-tracé (obtenu : ${JSON.stringify((top.warnings ?? []).map((w) => w.message))})`);
});

test('description a11y — témoin : une unité SEULE est nommée, sans suffixe mixte', () => {
  const km = compileFluxIndicator('plot unit.km(close / open)', { id: 'e2eprobe' });
  assert.ok(km.ok, JSON.stringify(!km.ok && km.diagnostics));
  assert.ok(String(km.defs[0].def.description).includes('mesure en km'), 'témoin : unité unique nommée');
  assert.ok(!String(km.defs[0].def.description).includes('mixtes'), 'témoin : pas de suffixe mixte');
});

test('def.label — l\'écho se supprime PAR-DEF : le multi-def ne bégaie plus (r26)', () => {
  // r21 fermait le bégaiement pour le def UNIQUE ; à PLUSIEURS defs, `mark "hausse"` + `plot`
  // rendait ["hausse · hausse", "hausse · plot 1"] — l'universel « le suffixe distingue quand
  // il y a plusieurs defs » était réfuté par un script de deux lignes (revue A r26).
  const c = compileFluxIndicator('mark close > open "hausse"\nplot ema(close, 9)', { id: 'e2eprobe' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  assert.equal(c.defs[0].def.label, 'hausse', 'le def dont le libellé EST la voix : nu, même en multi-def');
  assert.ok(String(c.defs[1].def.label).includes(' · '), 'l\'autre def garde son suffixe distinguant');
});

test('def.label — jumeaux assumés : deux sinks au MÊME libellé rendent deux lignes identiques (r26, résidu déclaré)', () => {
  // r27 (revue B) : cette jambe vivait en QUEUE du test multi-def — jamais évaluée quand la
  // première mourait d'abord, et la note du mutant annonçait deux jambes rouges (faux). SON test.
  const twins = compileFluxIndicator('mark close > open "hausse"\nmark close < open "hausse"', { id: 'e2eprobe' });
  assert.ok(twins.ok, JSON.stringify(!twins.ok && twins.diagnostics));
  assert.deepEqual(twins.defs.map((d) => d.def.label), ['hausse', 'hausse'],
    'jumeaux assumés : nus tous les deux, jamais « hausse · hausse »');
});

test('def.label — l\'écho PAR-DEF se juge ENTIER-à-ENTIER : à 49 unités, l\'ENTIER nu, jamais « élidé · entier » (r27)', () => {
  // r27 (revue A) : la forme r26 comparait le libellé ENTIER à `label` ÉLIDÉ — dès 49 unités
  // l'égalité tombait par la troncature SEULE et la composition collait l'élision et l'entier du
  // MÊME texte (98 unités mesurées), pendant que pane/description n'affichaient que l'élision
  // (surfaces divergentes — le mode d'échec r23/r25, rejoué par le correctif r26 lui-même).
  const long = 'a'.repeat(49);
  const c = compileFluxIndicator(`mark close > open "${long}"\nplot ema(close, 9)`, { id: 'e2eprobe' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  assert.equal(c.defs[0].def.label, long, 'le porteur de la voix : son libellé ENTIER, nu');
  assert.ok(String(c.defs[1].def.label).includes(' · '), 'témoin : l\'autre def garde son suffixe distinguant');
});

test('def.label — le libellé INTERPOLÉ parle comme le String : formes IDENTIQUES en multi-def (r27)', () => {
  // r27 (revue A) : `sink.label` (lowering) est null pour un Interp — la composition retombait
  // sur le jeton machine (« v {close} u · mark 0 ») quand l'orthographe String rendait la forme
  // nue. Même intention d'auteur, deux orthographes, deux sorties. La voix du libellé vient de
  // LA table (même dérivation que firstPlotVoix), pour les DEUX orthographes.
  const c = compileFluxIndicator('mark close > open "v {close} u"\nplot ema(close, 9)', { id: 'e2eprobe' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  assert.deepEqual(c.defs.map((d) => d.def.label), ['v {close} u', 'v {close} u · plot 1'],
    'l\'orthographe interpolée rend EXACTEMENT les formes de l\'orthographe String');
});

test('def.label — libellé INTERPOLÉ avec un opts.label HÔTE : la voix d\'auteur distingue, jamais le jeton machine (r27)', () => {
  // La combinaison interp × hôte a SA régression naturelle : conditionner la table des voix à
  // « pas d'hôte » (la voix dérivée ne sert pas côté hôte, les libellés per-def SI).
  const h = compileFluxIndicator('mark close > open "v {close} u"\nplot ema(close, 9)', { id: 'e2eprobe', label: 'hote' });
  assert.ok(h.ok, JSON.stringify(!h.ok && h.diagnostics));
  assert.equal(h.defs[0].def.label, 'hote · v {close} u', 'le suffixe est la voix d\'auteur, pas « mark 0 »');
});

test('liveSeries — le 3ᵉ lecteur parle l\'orthographe INTERPOLÉE aussi (r27)', () => {
  // r27 (revue A, classe du multi-def) : un mark live au libellé Interp était nommé par son
  // ESPÈCE (« mark ») au panneau quand l'orthographe String donnait la voix d'auteur.
  const reg = {};
  const r = registerFluxIndicator(reg, 'mark live(close) > open "v {close} u"', { id: 'lv-interp' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.deepEqual(r.liveSeries, ['v {close} u'], 'la voix d\'auteur du libellé interpolé, pas l\'espèce');
});

test('def.label — l\'écho compare des textes ÉCHAPPÉS DES DEUX CÔTÉS : la détente de safeLabel ne rouvre pas le bégaiement (r29)', () => {
  // r29 (revue A) : `estEcho` compare `texteNet(safeLabel(brut))` à la voix — le safeLabel de la
  // DROITE (voixEntiere) est PORTEUR, pas une ceinture : safeLabel DÉTEND (un RLO de commentaire
  // devient \uXXXX ×6), donc sans lui la gauche est échappée et la droite brute, l'égalité tombe
  // et le bégaiement « élidé… · entier » revient. Voix > 48 unités pour que ce soit la clause
  // voixEntiere qui décide (le label est alors élidé). Mutant LBL-echo-detente.
  const RLO = String.fromCharCode(0x202e);
  const c = compileFluxIndicator(`mark close > open "${'a'.repeat(30)} {ema(close /*${RLO}*/, 9)} uuuu"`, { id: 'e2eprobe' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  assert.ok(!String(c.defs[0].def.label).includes(' · '), `écho reconnu ⇒ forme NUE, jamais « élidé · entier » (obtenu : ${JSON.stringify(c.defs[0].def.label)})`);
});

test('def.label — un TROU d\'interpolation portant un commentaire : la classe invisible voyage ÉCHAPPÉE, jamais brute (r28)', () => {
  // r28 (revue A, MOY) : le `texte` d'un Interp recoud la TRANCHE DE SOURCE des trous — que le
  // crible ne voit JAMAIS (AST seul). Sans la ceinture safeLabel sur la voie table, un U+202E
  // écrit dans un commentaire de bloc D'UN TROU voyageait BRUT jusqu'à def.label composé
  // (régression r27 mesurée ; avant r27 la sortie était le jeton machine, inoffensif).
  const RLO = String.fromCharCode(0x202e); // construit, jamais écrit brut dans cette source
  const c = compileFluxIndicator(`mark close > open "aaa"\nmark close < open "v {ema(close /*${RLO}*/, 9)} u"`, { id: 'e2eprobe' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  const lbl = String(c.defs[1].def.label);
  assert.ok(!lbl.includes(RLO), 'l\'octet U+202E ne ressort JAMAIS brut dans la légende');
  assert.ok(/\\u202e/i.test(lbl), 'il ressort en TEXTE échappé (showForged), lisible et inoffensif');
});

test('liveSeries — même ceinture au panneau : le commentaire d\'un trou ressort échappé (r28)', () => {
  const RLO = String.fromCharCode(0x202e);
  const r = registerFluxIndicator({}, `mark live(close) > open "v {ema(close /*${RLO}*/, 9)} u"`, { id: 'lv-belt' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.ok(!r.liveSeries[0].includes(RLO), 'l\'octet ne ressort pas au panneau');
  assert.ok(/\\u202e/i.test(r.liveSeries[0]), 'le texte échappé, si');
});

test('def.label — un `mark` LIBELLÉ seul ne bégaie pas (r21 : « hausse · hausse » n\'informe personne)', () => {
  // label (firstPlotLabel ⇒ la valeur du libellé) et sink.label (stmtLabel ⇒ la même) sont
  // IDENTIQUES pour un mark libellé : composer « label · sink.label » bégayait, visible en
  // légende et en aria-label. Un label explicite ÉGAL au label entier n'est pas une information —
  // la forme nue sert. Le suffixe reste dû quand il DISTINGUE (alias ≠ label, ou plusieurs defs).
  const c = compileFluxIndicator('mark close > open "hausse"', { id: 'e2eprobe' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  assert.equal(c.defs[0].def.label, 'hausse', 'la voix UNE fois — pas « hausse · hausse »');
  // témoin : l'alias d'un plot, lui, garde son suffixe (il nomme la SÉRIE, information distincte)
  const t = compileFluxIndicator('plot close as z', { id: 'e2eprobe' });
  assert.ok(t.ok, JSON.stringify(!t.ok && t.diagnostics));
  assert.equal(t.defs[0].def.label, 'close as z · z', 'témoin : un alias distinct compose toujours');
});

test('firstPlotLabel — un `plot` NICHÉ dans un `repeat` porte la voix (sinon la légende retombe sur l\'id MACHINE)', () => {
  // ⚠ LA JAMBE QUI MANQUAIT AU ROUND 18. `repeat n as i { plot … }` est le SEUL conteneur qui
  // héberge légalement un sink d'ANALYSE — et c'est le ruban de N moyennes, le script le plus
  // emblématique du langage (`corpus/29-spawn-family.flux` en est un). Une première version du
  // libellé-par-span ne lisait que les statements de PREMIER NIVEAU : elle rendait `null`, et
  // `def.label` retombait sur « flux:<id> · plot 0 » — le bug MÊME que ce repli existe pour
  // supprimer, réintroduit par le correctif qui devait l'améliorer.
  assert.equal(firstPlotLabel('repeat 8 as i {\n  plot ema(close, 8 * (i + 1))\n}'), 'ema(close, 8 * (i + 1))',
    'ruban multi-ligne : la voix est celle du plot niché');
});

test('firstPlotLabel — le ruban sur UNE LIGNE (la forme du parc) porte la même voix (r22)', () => {
  // r31 (revue B) : éclaté — cette jambe et les deux suivantes vivaient en queue et n'étaient le
  // point de mort d'aucun mutant. Mesuré sur le découpage LIVRÉ (4 tests) : LBL-nested-plot passe
  // de 1 à 4 jambes rouges — le « 6 » d'une version r31 était la borne de l'éclatement MAXIMAL.
  // (L'ancienne découpe par LIGNES ne voyait pas cette forme.)
  assert.equal(firstPlotLabel('repeat 8 as i { plot ema(close, 8 * (i + 1)) }'), 'ema(close, 8 * (i + 1))',
    'ruban sur UNE ligne : la voix est celle du plot niché');
});

test('firstPlotLabel — repeat IMBRIQUÉ : la descente est RÉCURSIVE (r22)', () => {
  // gardée aussi par LBL-repeat-flat (r30) — ici elle est ÉVALUÉE, donc observable sous les
  // mutants voisins qui mouraient plus haut.
  assert.equal(firstPlotLabel('repeat 2 as i {\n  repeat 2 as j {\n    plot ema(close, 9)\n  }\n}'), 'ema(close, 9)',
    'repeat IMBRIQUÉ : la descente est récursive');
  // ORDRE SOURCE : « le premier plot gagne » n'a de sens que si « premier » ne dépend pas de la
  // profondeur. ⚠ cette jambe disait « sans le tri, le plot de premier niveau volait la voix » :
  // FAUX, mesuré par contraste — le tri était un no-op et il a été retiré. Ce que cette jambe
  // garde réellement, c'est que le parcours reste PRÉFIXE : s'il visitait les statements de
  // premier niveau avant de descendre, elle rougirait.
  assert.equal(firstPlotLabel('repeat 2 as i {\n  plot sma(close, 5)\n}\nplot rsi(close, 14) { pane }'), 'sma(close, 5)',
    'un repeat AVANT un plot top-level : la voix reste au premier DANS LA SOURCE');
});

test('firstPlotLabel — le ruban bout-en-bout : 8 sinks, la voix humaine, jamais l\'id machine (r22)', () => {
  // r31 : SON test — le dé-roulage en 8 sinks est, dans CE fichier, le seul observateur d'une
  // régression d'off-by-one du dé-roulage (revue B r30/r31 : la propriété est gardée ailleurs —
  // draw.test.mjs 9 fois, dag.test.mjs 1 fois — mais ici elle vivait en queue).
  const c = compileFluxIndicator('repeat 8 as i {\n  plot ema(close, 8 * (i + 1))\n}', { id: 'flux:machine' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  assert.equal(c.defs.length, 8, 'le ruban se dé-roule bien en 8 sinks');
  assert.ok(!String(c.defs[0].def.label).includes('flux:machine'), 'jamais l\'id machine dans la légende');
  assert.ok(String(c.defs[0].def.label).startsWith('ema(close, 8 * (i + 1))'), 'la voix humaine sert');
});

test('firstPlotLabel — un commentaire de BLOC ne devient pas le libellé, et une URL ne le tronque pas', () => {
  // Les trois fautes que l'implémentation à la regex produisait sur du source ORDINAIRE — mesurées
  // au round 18, aucune ne demandait le moindre attaquant :
  assert.equal(firstPlotLabel('plot ema(close, 9) /* rapide */'), 'ema(close, 9)',
    'un commentaire de bloc de FIN ne s\'affiche pas dans la légende (le strip ne connaissait que //)');
  assert.equal(firstPlotLabel('plot close /* voir http://exemple.org/doc */'), 'close',
    'le `//` d\'une URL DANS un bloc ne tronque plus le libellé (rendait « close /* voir http: »)');
  assert.equal(firstPlotLabel('plot series("a/*b").close'), 'series("a/*b").close',
    'un `/*` DANS un littéral n\'amorce rien — c\'est le piège qui a fait rejeter le strip par regex');
  // témoin : la forme `//`, qui elle a toujours marché, se comporte pareil
  assert.equal(firstPlotLabel('plot ema(close, 9) // rapide'), 'ema(close, 9)', 'témoin `//`');
  // r21 (revue B) : le SEUL cas où un commentaire MÉDIAN pourrait entrer est devant un bloc de
  // STYLE — il vit alors entre les expressions et le bloc, dans le span du STATEMENT mais hors de
  // celui des EXPRESSIONS. Aucune jambe ne l'assertait : le mutant LBL-split-toolarge rougissait
  // neuf jambes SAUF celle de son dégât réel.
  assert.equal(firstPlotLabel('plot ema(close, 9) /* x */ { pane }'), 'ema(close, 9)',
    'un commentaire AVANT le bloc de style reste hors de la voix');
  // et la voix de l'auteur est préservée là où elle compte
  assert.equal(firstPlotLabel('plot zscore(close, 20) as z'), 'zscore(close, 20) as z',
    'l\'ALIAS fait partie de la voix : le span des expressions seul le perdrait');
  assert.equal(firstPlotLabel('plot rsi(close, 14) { pane; title: "x" }'), 'rsi(close, 14)',
    'le bloc de STYLE est de la configuration, pas la voix de l\'expression (changement DÉCLARÉ)');
});

test('firstPlotLabel — une source CRLF garde sa voix (sinon la légende retombe sur l\'id MACHINE)', () => {
  // `.` d\'une regex JS n\'accepte AUCUN terminateur de ligne : sur une source CRLF, `(.+)$`
  // échouait et le libellé retombait sur `opts.id` — le bug même que le fallback « voix humaine »
  // avait été écrit pour supprimer.
  assert.equal(firstPlotLabel('plot ema(close, 9)\r\n'), 'ema(close, 9)', 'CRLF');
  // et un CR INTERNE : c'est un blanc LÉGAL du langage (`space` accepte \r), donc la source
  // compile — mais `.` le refusait et la légende retombait sur l'id machine.
  assert.equal(firstPlotLabel('plot ema(close,\r9)'), 'ema(close, 9)', 'CR interne — normalisé, pas perdu');
  // ⚠ PAS de séparateur Unicode ici : U+2028/2029 ne sont PAS des fins de statement Flux, et les
  // traiter comme telles promouvait la queue d'un commentaire au rang de ligne `plot` (cf. la
  // jambe « la découpe suit EXACTEMENT le langage »). Une source qui en contient est de toute
  // façon rejetée COMME SÉPARATEUR (ErrParse) — mais attention, un U+2028 DANS un littéral,
  // lui, parse très bien : c'est justement pour ça que la découpe doit rester celle du langage.
  assert.equal(firstPlotLabel('plot ema(close, 9)\n'), 'ema(close, 9)', 'LF — non régressé');
  const c = compileFluxIndicator('plot ema(close, 9)\r\n', { id: 'machine-id' });
  assert.ok(c.ok && !String(c.defs[0].def.label).includes('machine-id'), 'jamais l\'id machine dans la légende');
});

test('crible — un COMMENTAIRE n\'est pas du contenu d\'affichage : `///` accepte ce que `//` accepte', () => {
  // Le crible voit `DefStmt.doc` (texte d\'un `///`) mais PAS un `//`, qui n\'entre pas dans l\'AST.
  // Sans exception, les mêmes octets sont refusés en `///` et acceptés en `//`.
  // ⚠ le motif « une TABULATION d\'alignement ferait rejeter le programme » a été écrit quand le
  // crible appelait encore le prédicat du PLAN ; il était vrai alors, il ne l\'est plus : depuis le
  // dédoublement, `authoredCharViolation` exempte TAB/LF/CR, donc retirer l\'exemption ne changerait
  // RIEN pour une tabulation. Seuls le bidi, les C0 non-blancs et les substituts isolés
  // discriminent — c\'est ce que la jambe ci-dessous exerce.
  const defSrc = (doc) => `${doc}\ndef ma(x, n=9) = ema(x, n)\nplot ma(close)`;
  // ⚠ PAS de jambe « tabulation » ici : les blancs passent DÉJÀ par le prédicat authoré, donc
  // elle serait INERTE (verte avec ET sans l'exemption). Seul le bidi discrimine.
  assert.ok(registerFluxIndicator({}, defSrc('/// note \u202Ealignée'), { id: 'd2' }).ok, 'bidi dans une doc : traité comme dans un //');
  assert.ok(registerFluxIndicator({}, 'plot close // note \u202Ealignée', { id: 'd3' }).ok, 'le // de référence');
  // ⚠ mais le CONTENU du programme reste criblé — l\'exception ne concerne QUE les commentaires
  const d4 = registerFluxIndicator({}, defSrc('/// ok') + '\nmark close > open "a\u202Eb"', { id: 'd4' });
  assert.equal(d4.ok, false, 'un label hostile reste refusé, doc propre ou non');
  // CIBLÉ, et pas seulement `ok === false` : on exige que ce soit LE CRIBLE qui refuse. Une fixture
  // MALFORMÉE serait refusée elle aussi — par ErrParse — et « confirmerait » la garde sans rien
  // prouver (c'est arrivé trois fois sur cette classe). Le témoin ferme la boucle : même source,
  // bidi en moins, elle compile.
  assert.equal(d4.diagnostics[0].code, 'ErrArg');
  assert.match(String(d4.diagnostics[0].message), /U\+202E/);
  assert.ok(registerFluxIndicator({}, defSrc('/// ok') + '\nmark close > open "ab"', { id: 'd4t' }).ok,
    'témoin : le refus vient du CARACTÈRE, pas de la syntaxe de la fixture');
});

test('def.label — un `"` PEUT entrer par un littéral en guillemets SIMPLES (le lexer accepte les deux)', () => {
  // MESURÉ, pas déduit : le lexer Flux accepte `'…'` autant que `"…"`, donc `title: 'x" onload=…'`
  // dépose un guillemet BRUT dans def.label — lequel est interpolé dans l'attribut aria-label du
  // pane-label (cf. src/chart/indicators-host.test.mjs pour la moitié « puits »).
  // Ce test existe pour qu'on ne puisse plus jamais justifier de retirer cet échappement par
  // « de toute façon la grammaire interdit le guillemet » : elle ne l'interdit pas.
  const reg = {};
  const r = registerFluxIndicator(reg, "plot ema(close, 20) { pane; title: 'x\" onload=alert(1)' }", { id: 'sq' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.ok(String(reg[r.types[0]].label).includes('\"'), 'le def PORTE un guillemet brut — la frontière aval ne peut pas s\'en remettre au lexer');
});

test('def.label — la voie HÔTE `opts.label` reste assainie (le langage ne la voit pas)', () => {
  // La règle de langage (le crible d'infer, `astScan`) rejette tout littéral String hostile du SOURCE.
  // ⚠ ELLE N'EST PAS TOTALE, et cette ligne a longtemps affirmé le contraire — « mesuré, aucune
  // source compilable ne produit un `firstPlotLabel` hostile (hors d'une chaîne le parseur refuse,
  // dans un commentaire firstPlotLabel strippe) ». La justification n'énumérait que les commentaires
  // `//` ; le langage a AUSSI le commentaire de BLOC, qui n'entre pas dans l'AST — donc que le
  // crible ne voit jamais. La jambe qui suit ce test le mesure et le tient.
  // `opts.label`, lui, est fourni par l'HÔTE à l'API de compilation : hors du langage, hors de sa
  // garde, en toutes circonstances. C'est cette voie-là que la jambe ci-dessous couvre.
  const c = compileFluxIndicator('plot close', { id: 'h', label: 'a\u202Eb' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  assert.ok(!c.defs[0].def.label.includes('\u202E'), 'aucun bidi BRUT venu de l\'hôte');
  assert.ok(c.defs[0].def.label.includes('\\u202E'), 'il voyage ÉCHAPPÉ');

  // et la voie SOURCE, elle, ne compile tout simplement plus — rien à assainir en aval
  const sSrc = registerFluxIndicator({}, 'plot series("a\u202Eb").close', { id: 's' });
  assert.equal(sSrc.ok, false, 'un littéral hostile du source est refusé AU COMPILE');
  assert.equal(sSrc.diagnostics[0].code, 'ErrArg');           // le CRIBLE, pas un ErrParse
  assert.match(String(sSrc.diagnostics[0].message), /U\+202E/);
  assert.ok(registerFluxIndicator({}, 'plot series("ab").close', { id: 's-t' }).ok,
    'témoin : la même source sans le bidi compile');
});

test('def.label — la ceinture couvre AUSSI `firstPlotLabel` : un bloc INTERNE porte du texte jamais criblé', () => {
  // ⚠ LA JAMBE QUI MANQUAIT AU VOLET, et qui rendait `LBL-hostbelt-narrow` faussement « équivalent ».
  // Un commentaire de BLOC écrit À L'INTÉRIEUR de l'expression tracée vit DANS le span de cette
  // expression — le parseur ferme la classe « commentaire de FIN », pas celle-ci. Or un commentaire
  // n'entre JAMAIS dans l'AST, donc `astScan` ne l'a jamais vu : sans la ceinture, l'octet hostile
  // atteint `def.label` tel quel. La source compile parfaitement, ce n'est pas un cas limite.
  // C'est ce qui rend l'enveloppe `safeLabel(a || b || c)` PORTEUSE et non défensive : la rétrécir
  // aux deux arguments d'hôte laisse cette voie nue (mesuré — ceinture intacte : U+202E échappé ;
  // ceinture rétrécie : l'octet BRUT).
  // ⚠ le bidi s'écrit en SÉQUENCE D'ÉCHAPPEMENT, jamais en brut : un U+202E littéral ferait porter
  // à NOTRE PROPRE source le vecteur trojan-source qu'elle décrit (déjà corrigé une fois dans ce
  // volet, sur `wasm-run.ts`).
  const src = 'plot ema(close /* la \u202Eclôture */, 9)';
  const c = compileFluxIndicator(src, { id: 'bloc' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));   // le programme compile : aucun diagnostic
  assert.ok(!c.defs[0].def.label.includes('\u202E'), 'aucun bidi BRUT venu d\'un commentaire de bloc interne');
  assert.ok(c.defs[0].def.label.includes('\\u202E'), 'il voyage ÉCHAPPÉ');
  // TÉMOIN : la MÊME source sans le bidi — elle compile aussi, et son libellé est intact. Sans lui,
  // un `ok === false` ou un libellé vide « confirmerait » la garde sans rien prouver.
  const t = compileFluxIndicator('plot ema(close /* la clôture */, 9)', { id: 'bloc-t' });
  assert.ok(t.ok, JSON.stringify(!t.ok && t.diagnostics));
  assert.equal(t.defs[0].def.label, 'ema(close /* la clôture */, 9)',
    'témoin : le refus vient du CARACTÈRE, pas de la présence d\'un commentaire');
});

test('firstPlotLabel — le commentaire de fin est strippé MÊME s\'il porte un terminateur de ligne', () => {
  // L'ORDRE est porteur : `.` d'une regex JS ne franchit ni CR ni U+2028/2029, donc stripper AVANT
  // de normaliser échouait ENTIÈREMENT dès qu'un de ces caractères était dans le commentaire — et la
  // queue du commentaire devenait le libellé. Deux conséquences : un texte JAMAIS criblé (le crible
  // ne voit que l'AST) atteignait def.label, et un simple fichier CRLF avec un commentaire de fin
  // ordinaire gardait son commentaire à l'écran.
  assert.equal(firstPlotLabel('plot ema(close, 9) // ma moyenne rapide\r\nplot open'), 'ema(close, 9)',
    'CRLF + commentaire de fin : strippé (cas LÉGAL)');
  assert.equal(firstPlotLabel('plot close // note\r\u202Eevil'), 'close', 'CR dans le commentaire : strippé');
  assert.equal(firstPlotLabel('plot close // note\u2028suite'), 'close', 'U+2028 dans le commentaire : strippé');
  assert.equal(firstPlotLabel('plot close // note ordinaire'), 'close', 'témoin LF : non régressé');
});

test('firstPlotLabel — les blancs INTERNES sont normalisés (une tabulation légale ne doit pas ressortir échappée)', () => {
  // Sans normalisation, une tabulation du source atteint `safeLabel` et ressort en `\\u0009` dans
  // la légende : un artefact visible sur une source parfaitement légale. La transformation est
  // AVEC PERTE et ne concerne QUE le label d'affichage — jamais la donnée ni le programme.
  assert.equal(firstPlotLabel('plot ema(close,\t20)'), 'ema(close, 20)', 'tabulation → espace simple');
  assert.equal(firstPlotLabel('plot ema(close,   20)'), 'ema(close, 20)', 'espaces multiples repliés');
  assert.ok(!/\\u0009|\t/.test(firstPlotLabel('plot ema(close,\t20)')), 'aucun caractère de contrôle ne survit');
});

test('firstPlotLabel — la troncature à 48 ne scinde JAMAIS une paire de substituts', () => {
  // slice() compte en unités UTF-16 : couper au milieu d'une paire émet un surrogate ISOLÉ —
  // le défaut exact que show-forged.ts documente avoir corrigé, à ne pas réintroduire ici.
  // ⚠ l'emoji doit être dans l'EXPRESSION, pas dans un commentaire de FIN — celui-ci est hors du
  // span des expressions, donc absent du libellé. (Cette ligne disait « firstPlotLabel strippe
  // `//` » : FAUX depuis que le libellé vient du parseur — il ne strippe plus rien, les trois
  // regexes ont disparu. Un commentaire INTERNE à l'expression, lui, entre bien dans le span.)
  // Les DEUX côtés de la garde sont exercés : bourrage 7 ⇒ HAUT substitut à l'index de coupe
  // (la garde doit reculer) ; bourrage 6 ⇒ BAS substitut à cet index (elle ne doit PAS reculer,
  // sinon elle coupe la paire précédente et émet l'orphelin qu'elle prétend éviter).
  const paires = (s) => {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) assert.ok(s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff, `haut substitut apparié en ${i} de ${JSON.stringify(s)}`);
      if (c >= 0xdc00 && c <= 0xdfff) assert.ok(i > 0 && s.charCodeAt(i - 1) >= 0xd800 && s.charCodeAt(i - 1) <= 0xdbff, `bas substitut apparié en ${i} de ${JSON.stringify(s)}`);
    }
  };
  for (const pad of [6, 7]) {
    const lbl = firstPlotLabel(`plot ema(close, input(14, 2..100, title: "${'a'.repeat(pad)}😀 suite longue pour depasser quarante-huit"))`);
    assert.ok(lbl, `un label est produit (pad=${pad})`);
    assert.ok(lbl.endsWith('…'), `la troncature a bien eu lieu (pad=${pad}) — sinon le test ne prouve rien`);
    paires(lbl);
  }
});

test('def.label — un label de statement LONG et légal n\'est JAMAIS tronqué (le rejet remplace l\'assainissement)', () => {
  // Le contrat d\'affichage : puisque le contenu hostile est REJETÉ au compile (cf. infer.test.mjs),
  // rien ne doit être borné ni échappé en aval. Un assainisseur posé ici aurait dû BORNER — et
  // borner un label le coupe en plein mot, sans ellipse, sur une entrée parfaitement légale.
  const long = 'Croisement haussier confirmé par un volume supérieur à la moyenne mobile · 移動平均';
  assert.ok(long.length > 64, 'le témoin dépasse la borne d\'un formateur de diagnostic');
  const reg = {};
  const r = registerFluxIndicator(reg, `plot rsi(close, 14) { pane }\nmark close > open "${long}"`, { id: 'lg' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.ok(r.types.map((t) => reg[t].label).some((l) => l.includes(long)), 'le label voyage ENTIER');
});

test('multi-sinks mixte — ema overlay + rsi pane = 2 defs co-enregistrés, knobs PARTAGÉS dupliqués', () => {
  const src = 'n = input(20, 2..500)\nplot ema(close, n)\nplot rsi(close, 14)';
  const registry = {};
  const r = registerFluxIndicator(registry, src, { id: 'combo' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.deepEqual(r.types, ['flux:combo', 'flux:combo:1']);
  assert.equal(registry['flux:combo'].mode, 'overlay');
  assert.equal(registry['flux:combo:1'].mode, 'pane');
  // les DEUX defs portent le knob du script (frontière v1 : duplication assumée)
  const k = Object.keys(registry['flux:combo'].params)[0];
  assert.deepEqual(Object.keys(registry['flux:combo:1'].params), [k]);
  const cols = hostCols(200, 13);
  assert.deepEqual(
    bytes(registry['flux:combo'].compute(cols, registry['flux:combo'].defaults).v),
    bytes(ema(cols.close, 20)),
  );
  assert.deepEqual(
    bytes(registry['flux:combo:1'].compute(cols, registry['flux:combo:1'].defaults).v),
    bytes(rsi(cols.close, 14)),
  );
});

test('record éclaté + fill — bollinger : 3 séries price nommées ; fill upper..lower → band', () => {
  const src = 'b = bollinger(close, 20)\nplot b\nfill b.upper .. b.lower';
  const r = compileFluxIndicator(src, { id: 'bb' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.equal(r.defs.length, 2);
  const plot = r.defs[0].def, fill = r.defs[1].def;
  assert.equal(plot.mode, 'overlay');
  assert.deepEqual(plot.series.map((s) => s.name), ['upper', 'middle', 'lower']);
  assert.deepEqual(fill.band, { upper: 'upper', lower: 'lower', cssClass: 'flux-fill' });
  const cols = hostCols(160, 3);
  const out = plot.compute(cols, {});
  const nat = bollinger(cols.close, 20, 2);
  for (const f of ['upper', 'middle', 'lower']) {
    assert.deepEqual(bytes(out[f]), bytes(nat[f]), 'champ ' + f + ' ≡ natif');
  }
});

test('mark (signal) → série markers sur l’overlay ; erreurs de compilation = diagnostics, pas un throw', () => {
  const r = compileFluxIndicator('mark close cross_up sma(close, 50)', { id: 'x' });
  assert.ok(r.ok);
  assert.equal(r.defs[0].def.mode, 'overlay');
  assert.equal(r.defs[0].def.series[0].type, 'markers');
  assert.equal(r.defs[0].def.series[0].shape, 'dot', 'dot = la seule forme point du host (cross rendrait d vide)');
  assert.equal(r.defs[0].def.series[0].cssClass, 'flux-signal');

  // colorBars (§14b étape E) : produit un def « barcolor » (le host recolore les bougies), plus un skip
  const cb = compileFluxIndicator('color bars: close > open', { id: 'cb' });
  assert.ok(cb.ok);
  assert.equal(cb.defs.length, 1);
  assert.equal(cb.defs[0].def.mode, 'barcolor');

  const bad = compileFluxIndicator('plot close + volume', { id: 'bad' }); // ErrDim (P+V)
  assert.equal(bad.ok, false);
  assert.ok(bad.diagnostics.length >= 1, 'diagnostics rendus au caller éditeur');
});

test('sans volume (cols.volume=null) : les séries à volume rendent na, jamais un faux 0', () => {
  const r = compileFluxIndicator('plot sma(volume, 10)', { id: 'v' });
  assert.ok(r.ok);
  const cols = hostCols(80, 5);
  cols.volume = null;
  const out = r.defs[0].def.compute(cols, {});
  const col = out[r.defs[0].def.series[0].name];
  assert.ok([...col].every(Number.isNaN), 'volume absent = na partout');
});

test('revue étape-4 pass-2 + audit — knob FLOTTANT intact (step 0.01), label nu si un seul def survit, usesTime, a11y', async () => {
  // MED (audit) : input flottant — step=1 aurait fait clampCfg ARRONDIR 0.5→1 (défaut compris)
  const { clampCfg } = await import('../../indicators/param-bounds.ts');
  const r = compileFluxIndicator('plot close * input(0.5, 0.1..2.0)', { id: 'f' });
  assert.ok(r.ok);
  const def = r.defs[0].def;
  const k = Object.keys(def.params)[0];
  assert.equal(def.params[k].step, 0.01, 'domaine flottant → step 0.01 (fclamp, pas d’arrondi)');
  assert.deepEqual(clampCfg(def, { [k]: 0.5 }), { [k]: 0.5 }, '0.5 SURVIT au clamp');
  const cols = hostCols(60, 9);
  const out = def.compute(cols, clampCfg(def, def.defaults));
  for (let i = 0; i < 60; i++) {
    assert.equal(out[def.series[0].name][i], Math.fround(cols.close[i] * 0.5), `close*0.5 exact @${i}`);
  }
  const ri = compileFluxIndicator('plot sma(close, input(20, 5..50))', { id: 'i' });
  assert.equal(ri.defs[0].def.params[Object.keys(ri.defs[0].def.params)[0]].step, 1, 'bornes entières → step 1 (arrondi)');
  // P2.5 : le slider reflète la borne EFFECTIVE du moteur — knob de LONGUEUR non borné →
  // max = implicitLenHi(def) (500) ; knob-VALEUR non borné → défaut UI historique (10000).
  // (Offrir 10000 sur une longueur clampée à 500 = un haut de course qui ne change plus rien.)
  const rb = compileFluxIndicator('plot sma(close, input(20))', { id: 'b' });
  assert.equal(rb.defs[0].def.params[Object.keys(rb.defs[0].def.params)[0]].max, 500, 'longueur non bornée → max = borne implicite');
  const rv = compileFluxIndicator('plot close * input(2)', { id: 'v' });
  assert.equal(rv.defs[0].def.params[Object.keys(rv.defs[0].def.params)[0]].max, 10000, 'valeur non bornée → défaut UI inchangé');
  // Régime K·⌈def⌉ > plancher (scellage P S1-A F1) : le swap des args implicitLenHi(def, lo)
  // → (lo, def) offrait un slider à 500 sur une borne moteur de 750 (le haut de course mentait).
  const rk = compileFluxIndicator('plot sma(close, input(150, 10))', { id: 'k150' });
  assert.equal(rk.defs[0].def.params[Object.keys(rk.defs[0].def.params)[0]].max, 750, 'def>100 : max UI = borne implicite 750');
  // pass-4 : le DÉFAUT flottant dans des bornes entières suffit (sinon clampCfg arrondirait 1.5→2)
  const rf = compileFluxIndicator('plot close * input(1.5, 1..3)', { id: 'f2' });
  const kf = Object.keys(rf.defs[0].def.params)[0];
  assert.equal(rf.defs[0].def.params[kf].step, 0.01, 'défaut flottant + bornes entières → domaine flottant');
  assert.deepEqual(clampCfg(rf.defs[0].def, rf.defs[0].def.defaults), rf.defs[0].def.defaults, 'le défaut 1.5 SURVIT');

  // LOW pass-2 (maj §14b) : un sink AUXILIAIRE (barcolor) ne pollue PAS le label du def PLOTTABLE solitaire
  const lone = compileFluxIndicator('plot rsi(close, 14)\ncolor bars: close > open', { id: 'x', label: 'MyInd' });
  assert.ok(lone.ok);
  assert.equal(lone.defs.length, 2, 'rsi (pane) + barcolor');
  const rsiDef = lone.defs.find((d) => d.def.mode === 'pane');
  assert.equal(rsiDef.def.label, 'MyInd', 'label NU (le barcolor auxiliaire ne compte pas)');

  // LOW pass-2 : usesTime témoigné — time lu de cols.timeAt ; sans timeAt → na
  const t = compileFluxIndicator('plot time / time', { id: 't' });
  assert.ok(t.ok);
  const tc = hostCols(20, 3);
  const outT = t.defs[0].def.compute(tc, {});
  assert.ok([...outT[t.defs[0].def.series[0].name]].every((v) => v === 1), 'time lu du timeAt hôte (time/time = 1)');
  tc.timeAt = null;
  const outNa = t.defs[0].def.compute(tc, {});
  assert.ok([...outNa[t.defs[0].def.series[0].name]].every(Number.isNaN), 'sans timeAt : time = na, jamais un faux 0');

  // a11y D2 (audit — le 4e membre de la tâche #13) : description inférée du kind + seuils
  const a = compileFluxIndicator('plot rsi(close, 14)', { id: 'a', label: 'RSI' });
  assert.match(a.defs[0].def.description, /oscillateur borné de 0 à 100/, 'a11y inférée du kind');
  assert.match(a.defs[0].def.description, /seuils 30, 50, 70/, 'les refLines finales dans le descripteur');
  const e = compileFluxIndicator('plot ema(close, 20)', { id: 'e' });
  assert.match(e.defs[0].def.description, /axe des prix partagé/, 'a11y price');
  // GARDE du fix revue-A stdError (revue C : un revert de « stderr: delta » vers PRICE
  // repassait la gate VERTE — aucun test ne verrouillait la présentation) : une erreur-type
  // est une DISPERSION qui suit la dimension de l'entrée (≡ stdev), JAMAIS un point-prix
  const sv = compileFluxIndicator('plot stderr(volume, 14)', { id: 'sv' });
  assert.ok(sv.ok, 'stderr(volume) compile');
  assert.equal(sv.defs[0].def.mode, 'pane', 'stderr(volume) : PANE (pas overlay prix)');
  assert.match(sv.defs[0].def.series[0].cssClass, /volume/, 'stderr(volume) : classe volume');
  const sc = compileFluxIndicator('plot stderr(close, 14)', { id: 'sc' });
  assert.equal(sc.defs[0].def.mode, 'pane', 'stderr(close) : pane (dispersion = level, pas price)');
  assert.ok(!/flux-price/.test(sc.defs[0].def.series[0].cssClass), 'stderr(close) : jamais flux-price');
  // GARDE de la décision owner 2026-07-09 (paneScale famille OSC_FULL alignée natif) :
  // doublement non-borné → auto-absmax ; SEMI-borné et ratio → auto-minmax inchangés
  // GARDE du fix UX 2026-07-09 : le nom de série d'un champ DESTRUCTURÉ / d'un .field survit
  const dk = compileFluxIndicator('{k, d} = stochastic(14, 3)\nplot k\nplot stochastic(14, 3).d', { id: 'dk' });
  assert.ok(dk.ok, 'destructure compile');
  assert.equal(dk.defs[0].def.series[0].name, 'k', 'plot d\'un Ident destructuré : étiqueté du nom de variable');
  assert.equal(dk.defs[1].def.series[0].name, 'd', 'plot d\'un .field : étiqueté du nom de champ');
  for (const [src, want] of [
    ['plot cci(close, 20)', 'auto-absmax'], // OSC_FULL ≡ natif registry
    ['plot fisher(9)', 'auto-absmax'],
    ['plot trix(close, 14)', 'auto-absmax'],
    ['plot ulcerIndex(close)', 'auto-minmax'], // osc(0, ∞) SEMI-borné : pas centré zéro
    ['plot close / close[1]', 'auto-minmax'], // ratio (around1) : jamais absmax
  ]) {
    const r = compileFluxIndicator(src, { id: 'ps' });
    assert.ok(r.ok, src);
    assert.equal(r.defs[0].def.paneScale, want, `${src} → ${want}`);
  }
});

test('A14 (units §6) — INTÉGRATION display : le tag meas atteint le descripteur d’indicateur (a11y → def.description), end-to-end', () => {
  // le pont lang→display du descripteur est LIVE (present.ts lit le tag → indicator.ts le
  // met dans def.description) ; §6 axe-visuel + warning « mixed units » restent display-pillar.
  const km = compileFluxIndicator('plot unit.km(close / open)', { id: 'u-km' });
  assert.ok(km.ok, 'plot d’une mesure compile');
  assert.equal(km.defs[0].def.mode, 'pane', 'une mesure = pane (num sans-dim taggé)');
  assert.match(km.defs[0].def.description, /mesure en km/, 'la description lit l’unité du tag (§6)');
  // les mesures affines : le bit figure dans l’étiquette
  const cpt = compileFluxIndicator('plot unit.tempC(close / open + 20)', { id: 'u-c' });
  assert.match(cpt.defs[0].def.description, /mesure en °C·point/, 'point affine étiqueté');
  const cdl = compileFluxIndicator('plot unit.tempCDelta(close / open)', { id: 'u-cd' });
  assert.match(cdl.defs[0].def.description, /mesure en °C·delta/, 'delta affine étiqueté');
  // un composite (aire) : la map complète dans l’étiquette
  const area = compileFluxIndicator('r = close / open\nplot unit.m(r) * unit.m(r)', { id: 'u-m2' });
  assert.ok(area.ok);
  assert.match(area.defs[0].def.description, /mesure en m²/, 'composite m² étiqueté');
  // une mesure convertie garde son étiquette de cible
  const conv = compileFluxIndicator('plot toUnit(unit.km(close / open), m)', { id: 'u-conv' });
  assert.match(conv.defs[0].def.description, /mesure en m/, 'toUnit → l’unité cible dans le descripteur');
  // un num NU (non-mesure) ne dit PAS « mesure en » (garde de non-régression)
  const bare = compileFluxIndicator('plot close / open', { id: 'u-bare' });
  assert.ok(!/mesure en/.test(bare.defs[0].def.description), 'un ratio nu n’est pas étiqueté « mesure »');
});

test('U-D1.a — l’ÉTIQUETTE D’AXE atteint le def ET le manifeste (`unit`), OMISE hors mesure (I7)', () => {
  const km = compileFluxIndicator('plot unit.km(close / open)', { id: 'x-km' });
  assert.equal(km.defs[0].def.unit, 'km', 'le def porte l’unité d’axe lue au tag (§6)');
  assert.equal(km.defs[0].def.unitMixed, undefined, 'jamais mixte sur une unité seule');
  // le bit ne fuit PAS dans l’étiquette d’axe (il reste dans le descripteur a11y)
  const cpt = compileFluxIndicator('plot unit.tempC(close / open + 20)', { id: 'x-c' });
  assert.equal(cpt.defs[0].def.unit, '°C', 'un point affine s’étiquette « °C », pas « °C·point »');
  assert.match(cpt.defs[0].def.description, /°C·point/, 'le bit reste dans l’a11y');
  // ABSENCE = byte-identité : aucun def non-taggé ne gagne de champ
  for (const src of ['plot rsi(close, 14)', 'plot ema(close, 20)', 'plot volume', 'plot close / open']) {
    const r = compileFluxIndicator(src, { id: 'x-n' });
    assert.ok(r.ok, src);
    assert.ok(!('unit' in r.defs[0].def), `${src} : AUCUN champ unit (pack/def byte-identiques)`);
    assert.ok(!('unitMixed' in r.defs[0].def), `${src} : AUCUN champ unitMixed`);
  }
  // le manifeste .fluxpack : même dérivation single-source, même omission
  const pk = packOf('plot unit.km(close / open)').find((p) => p.s === 'plot');
  assert.equal(pk.unit, 'km', 'le manifeste porte l’unité (le consommateur rend SANS ré-inférer)');
  assert.ok(!('unitMixed' in pk));
  const pkBare = packOf('plot rsi(close, 14)').find((p) => p.s === 'plot');
  assert.ok(!('unit' in pkBare) && !('unitMixed' in pkBare), 'pack non-taggé : AUCUN champ neuf (byte-identique)');
});

test('U-D1.c — l’unité devient VISIBLE au LABEL DU PANE ; un def non-taggé reste byte-identique', () => {
  const lbl = (src, label) => compileFluxIndicator(src, { id: 'c', label }).defs[0].def.paneLabel({});
  assert.equal(lbl('plot unit.km(close / open)', 'Distance'), 'Distance · km');
  assert.equal(lbl('plot unit.tempC(close / open + 20)', 'Temp'), 'Temp · °C', 'le bit point|delta ne fuit PAS au label');
  assert.equal(lbl('plot series("BTC-USD").volume', 'Vol'), 'Vol · BTC', 'A9 : un pane de volume s’étiquette en BASE');
  assert.equal(lbl('plot series("BTC-USD").close', 'Prix'), 'Prix · USD', 'A9 : la quote');
  assert.equal(lbl('r = close / open\nplot { d: unit.km(r), w: unit.kg(r) }', 'Mix'), 'Mix · unités mixtes');
  // le suffixe vient APRÈS la parenthèse de paramètres (jamais entre le nom et ses params)
  const withParams = compileFluxIndicator('plot unit.km(sma(close, input(20, 2..200)) / open)', { id: 'cp', label: 'D' });
  assert.equal(withParams.defs[0].def.paneLabel(withParams.defs[0].def.defaults), 'D (20) · km');
  // NON-TAGGÉ : le label est EXACTEMENT celui d’avant — aucun séparateur parasite. C’est la
  // garde de non-régression des ~40 defs natifs et de tout le corpus flux existant.
  assert.equal(lbl('plot rsi(close, 14)', 'RSI'), 'RSI');
  assert.equal(lbl('plot close / open', 'Ratio'), 'Ratio');
  assert.equal(lbl('plot volume', 'V'), 'V', 'volume sans tag d’actif : muet');
});

test('U-D1.b — INTÉGRATION A9 : la quote/base atteint le def end-to-end, l’implicite reste muet', () => {
  const p = compileFluxIndicator('plot series("BTC-USD").close', { id: 'a9-p' });
  assert.ok(p.ok, 'un plot d’actif taggé compile');
  assert.equal(p.defs[0].def.unit, 'USD', 'l’axe des prix lit la QUOTE (§6.5 pt 1)');
  const v = compileFluxIndicator('plot series("BTC-USD").volume', { id: 'a9-v' });
  assert.equal(v.defs[0].def.unit, 'BTC', 'un pane de volume lit la BASE — jamais une devise');
  // le chart implicite (`close` nu = primaire/#baseccy) ne gagne AUCUN champ : byte-identité
  const bare = compileFluxIndicator('plot close', { id: 'a9-b' });
  assert.ok(!('unit' in bare.defs[0].def), 'programme mono-actif implicite : def inchangé');
  assert.ok(!('unitMixed' in bare.defs[0].def));
  // deux quotes co-tracées sur UN pane : avertissement de PRÉSENTATION (le lang reste silencieux)
  const mix = compileFluxIndicator('plot { a: series("BTC-USD").close, b: series("BTC-EUR").close }', { id: 'a9-m' });
  assert.ok(mix.ok, 'le langage AUTORISE le co-tracé multi-devises (§6.5 pt 3)');
  assert.equal(mix.defs[0].def.unitMixed, true);
  assert.equal(mix.defs[0].def.unit, undefined);
  assert.ok((mix.warnings ?? []).some((w) => w.code === 'WarnUnits'), '[WarnUnits] au pane');
});

test('U-D1.a — « unités mixtes » : l’avertissement vit au PANE, jamais dans le type (units §6)', () => {
  // `meas[m] ⊔ meas[ft]` droppe le tag (num nu) : il n’existe AUCUN ⊤meas à lire dans un kind.
  // Le mixte n’est donc détectable qu’au JOINT des colonnes co-tracées — ici, au sink.
  const mix = compileFluxIndicator('r = close / open\nplot { d: unit.km(r), w: unit.kg(r) }', { id: 'x-mix' });
  assert.ok(mix.ok, 'le LANGAGE autorise le co-tracé en silence (avertissement de PRÉSENTATION)');
  assert.equal(mix.defs[0].def.unitMixed, true, 'l’axe est marqué mixte');
  assert.equal(mix.defs[0].def.unit, undefined, 'invariant : aucun symbole honnête pour un axe mixte');
  assert.ok((mix.warnings ?? []).some((w) => w.code === 'WarnUnits'), '[WarnUnits] émis à l’abaissement');
  const pk = packOf('r = close / open\nplot { d: unit.km(r), w: unit.kg(r) }').find((p) => p.s === 'plot');
  assert.equal(pk.unitMixed, true, 'le fait voyage au manifeste');
  assert.ok(!('unit' in pk), 'et jamais avec un symbole');
  // MÊME unité sur deux colonnes : PAS mixte (le joint absorbe l’égalité)
  const same = compileFluxIndicator('r = close / open\nplot { a: unit.km(r), b: unit.km(r) }', { id: 'x-same' });
  assert.equal(same.defs[0].def.unit, 'km');
  assert.equal(same.defs[0].def.unitMixed, undefined);
  assert.ok(!(same.warnings ?? []).some((w) => w.code === 'WarnUnits'));
  // point + delta de la MÊME échelle : PAS mixte — le bit n’est pas une unité, l’axe est °C
  const pd = compileFluxIndicator('r = close / open\nplot { a: unit.tempC(r + 20), b: unit.tempCDelta(r) }', { id: 'x-pd' });
  assert.equal(pd.defs[0].def.unit, '°C', 'co-tracer un relevé et un écart °C est légitime');
  assert.equal(pd.defs[0].def.unitMixed, undefined);
  // une colonne SANS unité n’en impose aucune (null absorbé par le joint)
  const half = compileFluxIndicator('r = close / open\nplot { a: unit.km(r), b: r }', { id: 'x-half' });
  assert.equal(half.defs[0].def.unit, 'km');
  assert.equal(half.defs[0].def.unitMixed, undefined);
});

test('revue étape-4 pass-3 — contrat d’erreurs TENU (parse + hors-tranche), alias `as` jamais écrasé, paneScale sym0', () => {
  // F1a : un script syntaxiquement INVALIDE ne « réussit » plus silencieusement
  const parse = compileFluxIndicator('plot', { id: 'p' });
  assert.equal(parse.ok, false);
  assert.equal(parse.diagnostics[0].code, 'ErrParse');
  // F1b : hors-TRANCHE → diagnostics NON-VIDES (barssince = tranche LANGAGE, non-catalogue —
  // témoin DURABLE : tout le catalogue kernel-neuf est porté ; stdErrorBands/kama/cci le sont)
  const oob = compileFluxIndicator('plot barssince(close > open)', { id: 'c' });
  assert.equal(oob.ok, false);
  assert.equal(oob.diagnostics[0].code, 'ErrUnsupported');
  assert.match(oob.diagnostics[0].message, /barssince/);
  // hors-tranche PARTIEL : contrat étape-1 = dag null pour TOUT le script (conservateur)
  // → erreur NOMMÉE, jamais un demi-succès silencieux
  const part = compileFluxIndicator('plot ema(close, 20)\nplot barssince(close > open)', { id: 'pt' });
  assert.equal(part.ok, false);
  assert.equal(part.diagnostics[0].code, 'ErrUnsupported', 'le partiel rejette AVEC la cause');

  // F2 : l'alias authoré SURVIT à la ré-écriture mono-def
  const al = compileFluxIndicator('plot ema(close, 20) as fast', { id: 'a', label: 'Lbl' });
  assert.ok(al.ok);
  assert.match(al.defs[0].def.label, /fast/, 'l’alias `as` n’est jamais écrasé');
  const bare = compileFluxIndicator('plot ema(close, 20)', { id: 'b', label: 'Lbl' });
  assert.equal(bare.defs[0].def.label, 'Lbl', 'sans alias : label nu');

  // NIT : le paneScale d'un level (sym0) = auto-absmax (zéro-centré, modèle macd natif)
  const m = compileFluxIndicator('plot macd(close)', { id: 'm' });
  assert.equal(m.defs[0].def.paneScale, 'auto-absmax', 'sym0 → auto-absmax (pane zéro-centré)');
});

test('revue étape-4 pass-5 — plot composé à noms dupliqués : AUCUNE série perdue (dédup #index)', () => {
  const r = compileFluxIndicator('plot bollinger(close, 20).upper, bollinger(close, 50).upper', { id: 'dup' });
  assert.ok(r.ok);
  const def = r.defs[0].def;
  assert.deepEqual(def.series.map((s) => s.name), ['upper', 'upper#1'], 'la répétition est suffixée');
  const cols = hostCols(200, 21);
  const out = def.compute(cols, {});
  const nat20 = bollinger(cols.close, 20, 2), nat50 = bollinger(cols.close, 50, 2);
  assert.deepEqual(bytes(out['upper']), bytes(nat20.upper), 'BB20.upper PRÉSENT (plus écrasé)');
  assert.deepEqual(bytes(out['upper#1']), bytes(nat50.upper), 'BB50.upper distinct');
  // le fill dégénéré du même œil : band pointe deux clés DISTINCTES
  const f = compileFluxIndicator('fill bollinger(close, 20).upper .. bollinger(close, 50).upper', { id: 'df' });
  assert.ok(f.ok);
  assert.deepEqual(f.defs[0].def.band, { upper: 'upper', lower: 'upper#1', cssClass: 'flux-fill' }, 'band non-dégénéré');
});

test('post-clôture étape-4 — hardening pass-6/7 : composé hétérogène lossless, paneScale ratio, a11y overlay sans seuils', () => {
  // M1 : plot composé hétérogène (ema+rsi) — mode cosmétique, AUCUNE colonne perdue
  const h = compileFluxIndicator('plot ema(close, 20), rsi(close, 14)', { id: 'h' });
  assert.ok(h.ok);
  const def = h.defs[0].def;
  assert.equal(def.series.length, 2);
  const cols = hostCols(150, 33);
  const out = def.compute(cols, {});
  assert.deepEqual(bytes(out[def.series[0].name]), bytes(ema(cols.close, 20)), 'ema présent');
  assert.deepEqual(bytes(out[def.series[1].name]), bytes(rsi(cols.close, 14)), 'rsi présent');
  // divulgation pass-7 : les seuils de l'osc mêlé ne fuient PLUS dans la description d'un overlay
  assert.ok(!/seuils/.test(def.description), 'overlay hétérogène : pas de « seuils » hors-pane');
  // M2 : un ratio (close/open sans-dim multiplicatif ? close/close[1] = ratio) → pane auto-minmax
  const rt = compileFluxIndicator('plot close / open', { id: 'rt' });
  assert.ok(rt.ok);
  assert.equal(rt.defs[0].def.paneScale, 'auto-minmax', 'ratio → auto-minmax (jamais absmax)');
});

test('étape 6 — CACHE DE RUN PARTAGÉ (opt-in par cols.rev) : 1 run pour N defs, hit ≡ recompute à l\'octet, mutation invalidée par rev', () => {
  // script multi-sinks : 3 defs partagent la closure runFor
  const r = compileFluxIndicator('plot ema(close, 20)\nplot rsi(close, 14)\nmark close cross_up open', { id: 'mc' });
  assert.ok(r.ok);
  assert.equal(r.defs.length, 3);
  const cols = hostCols(200, 91);
  cols.rev = 1; // le host DÉCLARE sa discipline de révision (le moteur chart le fait — 6c)
  const outs1 = r.defs.map(({ def }) => def.compute(cols, def.defaults));
  assert.equal(r.stats.runs, 1, '1 SEUL run pour 3 defs (frontière étape-4 purgée)');
  assert.equal(r.stats.cacheHits, 2, 'les 2 autres defs servis du cache');
  // hit ≡ recompute à l'octet + FRAÎCHEUR (instances distinctes malgré le cache)
  const again = r.defs[0].def.compute(cols, r.defs[0].def.defaults);
  assert.equal(r.stats.runs, 1, 'repull même rev = 0 run de plus');
  const nm = r.defs[0].def.series[0].name;
  assert.notEqual(again[nm], outs1[0][nm], 'colonnes FRAÎCHES même sur hit (contrat registry/mip)');
  assert.deepEqual(bytes(again[nm]), bytes(outs1[0][nm]), 'hit ≡ recompute à l\'octet');
  // mutation in-place + bump de rev = invalidation (le tick live du moteur)
  cols.close[199] = cols.close[199] + 1;
  cols.rev = 2;
  r.defs[0].def.compute(cols, r.defs[0].def.defaults);
  assert.equal(r.stats.runs, 2, 'rev bumpé = recompute');
  // cfg DIFFÉRENTE = run distinct (jamais mélangé)
  const k = Object.keys(r.defs[0].def.defaults)[0];
  if (k) {
    r.defs[0].def.compute(cols, { [k]: 33 });
    assert.equal(r.stats.runs, 3, 'cfg distincte = run distinct');
  }
  // SANS rev : aucun cache (mutation synchrone légale — comportement d'origine)
  const raw = hostCols(50, 7);
  const r2 = compileFluxIndicator('plot ema(close, 5)\nplot sma(close, 5)', { id: 'nr' });
  r2.defs[0].def.compute(raw, {});
  r2.defs[1].def.compute(raw, {});
  assert.equal(r2.stats.runs, 2, 'sans cols.rev : pas de memo (opt-in strict)');
});

test('étape 6 — wasmRunner injecté : honoré quand il rend des sinks, fallback interpréteur sur null', () => {
  const calls = [];
  let mode = 'null';
  const runner = (dag, data, overrides, cfgKey) => {
    calls.push({ n: data.close.length, cfgKey, ov: [...overrides.entries()] });
    if (mode === 'null') return null; // « pas de module prêt » → l'interpréteur sert
    // renvoie les sinks INTERP convertis (simule le module gaté : mêmes octets par I7)
    const run = runDag(dag, data, overrides);
    assert.ok(run.ok);
    return toDisplaySinks(run);
  };
  const r = compileFluxIndicator('k = input(14, 2..50)\nplot rsi(close, k)', { id: 'w', wasmRunner: runner });
  assert.ok(r.ok);
  const def = r.defs[0].def;
  const cols = hostCols(120, 55);
  const viaInterp = def.compute(cols, def.defaults);
  assert.equal(calls.length, 1, 'runner consulté');
  mode = 'sinks';
  const viaRunner = def.compute(cols, def.defaults); // pas de rev → recompute → runner sert
  assert.equal(calls.length, 2);
  const nm = def.series[0].name;
  assert.deepEqual(bytes(viaRunner[nm]), bytes(viaInterp[nm]), 'runner ≡ interpréteur à l\'octet (I7)');
  // la cfg knob traverse en overrides
  const kId = Object.keys(def.defaults)[0];
  def.compute(cols, { [kId]: 21 });
  assert.deepEqual(calls[2].ov, [[Number(kId.slice(1)), 21]], 'override knob transmis au runner');
});

// ── #14a : overrides de présentation authorés (§3.2.6 règle 6) ──────────────────
const packOf = (src) => { const r = sourceToDag(src); assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics)); return derivePackPresentation(r.dag); };

test('#14a — cosmétiques sur un pane : guides ∪ refLines, title→label, precision→def, paneLabel', () => {
  const r = compileFluxIndicator('plot rsi(close, 14) { guides: [20, 80]; title: "Force RSI"; precision: 1; width: 2 }', { id: 'ov', label: 'Base' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  const { def } = r.defs[0];
  assert.equal(def.mode, 'pane');
  assert.deepEqual(def.refLines.map((x) => x.value), [20, 30, 50, 70, 80], 'guides fusionnés aux refLines du kind');
  assert.equal(def.label, 'Force RSI', 'title supplante le label composé');
  assert.equal(def.paneLabel(def.defaults), 'Force RSI', 'paneLabel suit le title');
  assert.equal(def.precision, 1);
  assert.equal(def.series[0].width, 2, 'width authorée sur la série');
});

test('#14a — placement : price forcé pane ; level forcé overlay (axe propre en pack)', () => {
  const pane = compileFluxIndicator('plot ema(close, 20) { pane }', { id: 'p' });
  assert.equal(pane.defs[0].def.mode, 'pane', 'price forcé pane = ligne auto-échelle');
  assert.equal(pane.defs[0].def.paneScale, 'auto-minmax');

  const ovl = compileFluxIndicator('plot close - open { overlay }', { id: 'o' }); // close-open = level
  assert.equal(ovl.defs[0].def.mode, 'overlay', 'level forcé overlay');
  // le pack porte l'ÉCHELLE PROPRE (axe secondaire) : overlay mais paneScale non-null
  const pp = packOf('plot close - open { overlay }');
  assert.equal(pp[0].mode, 'overlay');
  assert.equal(pp[0].paneScale, 'auto-absmax', 'level (sym0) garde son échelle propre malgré l’overlay');
});

test('#14a — glyphe : histogram = type host ; autres = métadonnée glyphStyle (type line)', () => {
  const h = compileFluxIndicator('plot ema(close, 20) { style: histogram }', { id: 'h' });
  assert.equal(h.defs[0].def.series[0].type, 'histogram');
  assert.equal(h.defs[0].def.series[0].glyphStyle, 'histogram');
  const a = compileFluxIndicator('plot ema(close, 20) { style: area }', { id: 'a' });
  assert.equal(a.defs[0].def.series[0].type, 'line', 'glyphe non-natif reste line…');
  assert.equal(a.defs[0].def.series[0].glyphStyle, 'area', '…+ métadonnée passthrough');
  const plain = compileFluxIndicator('plot ema(close, 20)', { id: 'pl' });
  assert.equal(plain.defs[0].def.series[0].glyphStyle, undefined, 'sans override : pas de glyphStyle (byte-identique)');
});

test('#14a — scale: shared sur un level ⇒ [WarnScale] (warning, pas un rejet) + overlay', () => {
  const r = compileFluxIndicator('plot close - open { scale: shared }', { id: 'ws' });
  assert.ok(r.ok, 'warning ne rejette pas la compilation');
  assert.deepEqual(r.warnings.map((w) => w.code), ['WarnScale']);
  assert.equal(r.defs[0].def.mode, 'overlay', 'shared ⇒ axe prix ⇒ overlay');
  // un price (déjà prix partagé) ne déclenche AUCUN WarnScale
  assert.deepEqual(compileFluxIndicator('plot ema(close, 20) { scale: shared }', { id: 'ok' }).warnings.map((w) => w.code), []);
});

test('#14a — offset passthrough ; guides sur overlay = refLines chart prix', () => {
  const o = compileFluxIndicator('plot ema(close, 20) { offset: 3 }', { id: 'of' });
  assert.equal(o.defs[0].def.offset, 3);
  const g = compileFluxIndicator('plot ema(close, 20) { guides: [100] }', { id: 'g' });
  assert.equal(g.defs[0].def.mode, 'overlay');
  assert.deepEqual(g.defs[0].def.refLines.map((x) => x.value), [100], 'guides authorées rendues même en overlay');
});

test('#14a — offset BORNÉ : fini + entier + [0, 500] (finding revue : emit-X non borné → NaN/flou)', () => {
  assert.ok(compileFluxIndicator('plot ema(close, 20) { offset: 3 }', { id: 'ob' }).ok, 'offset entier valide OK');
  assert.ok(compileFluxIndicator('plot ema(close, 20) { offset: 500 }', { id: 'ob' }).ok, 'borne haute 500 acceptée');
  const bad = (s) => { const r = compileFluxIndicator(s, { id: 'ob' }); return !r.ok && r.diagnostics.some((d) => d.code === 'ErrPresent'); };
  assert.ok(bad('plot ema(close, 20) { offset: 2.5 }'), 'fractionnaire rejeté (désalignement sous-barre)');
  assert.ok(bad('plot ema(close, 20) { offset: 5000 }'), 'hors borne (>500) rejeté (flou du calque partagé)');
  assert.ok(bad('plot ema(close, 20) { offset: 1e999 }'), 'non-fini (Infinity) rejeté (coords NaN → erreur DOM)');
  // Le garde isFinite protège AUSSI precision/width (même case) — testé ici pour qu'il soit load-bearing.
  assert.ok(bad('plot rsi(close, 14) { precision: 1e999 }'), 'precision non-finie rejetée');
  assert.ok(bad('plot ema(close, 20) { width: 1e999 }'), 'width non-finie rejetée');
});

test('#14a — PackPresentation : cosmétiques OMIS quand par défaut (pack sans override byte-identique)', () => {
  const plain = packOf('plot rsi(close, 14)')[0];
  for (const k of ['glyph', 'title', 'width', 'offset', 'precision']) assert.equal(plain[k], undefined, `${k} absent sans override`);
  const ov = packOf('plot rsi(close, 14) { style: histogram; title: "T"; width: 2; offset: 1; precision: 3; guides: [40] }')[0];
  assert.equal(ov.glyph, 'histogram');
  assert.equal(ov.title, 'T');
  assert.equal(ov.width, 2);
  assert.equal(ov.offset, 1);
  assert.equal(ov.precision, 3);
  assert.deepEqual(ov.refLines, [30, 40, 50, 70], 'guides ∪ refLines dans le pack');
});

// ── #14b étape E : color bars: → def « barcolor » (colonne couleur par-barre) ──────
test('#14b E — color bars: (color) → def barcolor u32, skip levé', () => {
  const r = compileFluxIndicator('color bars: if close > open then up else down', { id: 'bc', label: 'BC' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.equal(r.defs.length, 1);
  const { def } = r.defs[0];
  assert.equal(def.mode, 'barcolor', 'ni overlay ni pane → le host bougies le consomme');
  assert.equal(def.barColorKind, 'color');
  assert.deepEqual(def.series, [], 'aucune série tracée');
  const cols = hostCols(40, 9);
  const bc = def.barColors(cols, def.defaults);
  assert.ok(bc instanceof Uint32Array, 'colonne u32 (RGBA lossless)');
  for (let i = 0; i < cols.close.length; i++) {
    assert.equal(bc[i], cols.close[i] > cols.open[i] ? COLOR_CONSTS.up : COLOR_CONSTS.down, `barre ${i}`);
  }
  assert.notEqual(def.barColors(cols, def.defaults), bc, 'colonnes FRAÎCHES (contrat registry)');
});

test('#14b E — color bars: (signal/rgb) — signal→f32, rgb const-fold', () => {
  const sig = compileFluxIndicator('color bars: close > open', { id: 'sg' });
  assert.equal(sig.defs[0].def.mode, 'barcolor');
  assert.equal(sig.defs[0].def.barColorKind, 'signal');
  const cols = hostCols(20, 3);
  const col = sig.defs[0].def.barColors(cols, {});
  assert.ok(col instanceof Uint32Array, 'toujours u32 (dir/signal mappés sémantiquement par le def)');
  for (let i = 0; i < cols.close.length; i++) assert.equal(col[i], cols.close[i] > cols.open[i] ? COLOR_CONSTS.up : COLOR_CONSTS.down, `signal→up/down @${i}`);
  // couleur explicite via ctor
  const rc = compileFluxIndicator('color bars: if close > open then rgb(255,0,0) else hex("#00f")', { id: 'rc' });
  const bc = rc.defs[0].def.barColors(cols, {});
  assert.ok([...bc].every((v) => v === 0xff0000ff || v === 0x0000ffff));
});

test('#14b E — plot + color bars = 2 defs indépendants (série + barcolor)', () => {
  const r = compileFluxIndicator('plot ema(close, 20)\ncolor bars: if close > open then up else down', { id: 'both', label: 'B' });
  assert.ok(r.ok);
  assert.equal(r.defs.length, 2);
  assert.equal(r.defs[0].def.mode, 'overlay', 'ema');
  assert.equal(r.defs[1].def.mode, 'barcolor', 'color bars');
  assert.equal(typeof r.defs[1].def.barColors, 'function');
});

// ── #14b étape G : plot { color: <par-barre> } → def.perBarColor (série colorée) ─────
test('#14b G — plot { color: } → def.perBarColor u32 ; la couleur n’est PAS une série', () => {
  const r = compileFluxIndicator('hist = close - open\nplot hist { style: histogram, color: if hist > 0 then up else down }', { id: 'macdh', label: 'Hist' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  assert.equal(r.defs.length, 1, 'un seul def (le canal couleur ≠ un def)');
  const { def } = r.defs[0];
  assert.equal(def.series.length, 1, 'une seule série (hist) — le canal couleur n’est pas une série');
  assert.equal(def.series[0].type, 'histogram');
  assert.equal(typeof def.perBarColor, 'function', 'le host colore la série par-barre');
  const cols = hostCols(40, 7);
  const pbc = def.perBarColor(cols, def.defaults);
  assert.ok(pbc instanceof Uint32Array, 'colonne u32 PLEINE (RGBA lossless) indexée par barre');
  assert.equal(pbc.length, cols.close.length);
  for (let i = 0; i < cols.close.length; i++) {
    assert.equal(pbc[i], cols.close[i] - cols.open[i] > 0 ? COLOR_CONSTS.up : COLOR_CONSTS.down, `barre ${i}`);
  }
  assert.notEqual(def.perBarColor(cols, def.defaults), pbc, 'colonnes FRAÎCHES (contrat registry)');
  const out = def.compute(cols, def.defaults);
  assert.deepEqual(Object.keys(out).sort(), def.series.map((s) => s.name).sort(), 'compute ne renvoie QUE les séries, jamais le canal couleur');
});

test('#14b G — un plot SANS canal color n’a pas de perBarColor', () => {
  const r = compileFluxIndicator('plot ema(close, 20)', { id: 'e' });
  assert.equal(typeof r.defs[0].def.perBarColor, 'undefined', 'pas de canal { color: } → pas de perBarColor (byte-inerte)');
});

test('#14b G — plot PANE multi-séries + { color: } : toutes les séries + UN canal couleur partagé', () => {
  // deux séries level (close-open, high-low) ⇒ pane co-tracé, un seul canal couleur partagé
  const r = compileFluxIndicator('plot close - open, high - low { color: if close > open then up else down }', { id: 'm' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  const { def } = r.defs[0];
  assert.equal(def.mode, 'pane');
  assert.equal(def.series.length, 2, 'close-open + high-low (le canal couleur n’est pas une 3e série)');
  assert.equal(typeof def.perBarColor, 'function');
  const cols = hostCols(24, 5);
  assert.equal(Object.keys(def.compute(cols, def.defaults)).length, 2, 'compute = 2 séries, jamais le canal couleur');
  const pbc = def.perBarColor(cols, def.defaults);
  for (let i = 0; i < cols.close.length; i++) assert.equal(pbc[i], cols.close[i] > cols.open[i] ? COLOR_CONSTS.up : COLOR_CONSTS.down, `barre ${i}`);
});

test('#14b G — { color: } sur une série OVERLAY (MA colorée par tendance) → perBarColor (pane ET overlay)', () => {
  const r = compileFluxIndicator('plot ema(close, 20) { color: if close > ema(close, 20) then up else down }', { id: 'ov' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  const { def } = r.defs[0];
  assert.equal(def.mode, 'overlay', 'ema = prix → overlay');
  assert.equal(typeof def.perBarColor, 'function', 'overlay colorée par-barre (le host la rend en segments)');
  const cols = hostCols(30, 4);
  const pbc = def.perBarColor(cols, def.defaults);
  assert.ok(pbc instanceof Uint32Array, 'colonne u32 pleine');
  assert.equal(pbc.length, cols.close.length);
});

test('S10.2 (§10) — la frontière marks TOMBE : { color: } sur des marqueurs → perBarColor, plus de skip', () => {
  // Différé §10 n°4. L'abaissement produisait DÉJÀ la colonne (colorIdx) ; seul l'étage display
  // la jetait avec un skip nommé. Le mutant qui remettrait le skip meurt sur les deux assertions.
  for (const [tag, src] of [
    ['plot <signal>', 'plot close cross_up open { color: up }'],
    ['mark', 'mark close cross_up open { color: if close > open then up else down }'],
  ]) {
    const r = compileFluxIndicator(src, { id: 'mk' });
    assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
    const { def } = r.defs[0];
    assert.equal(typeof def.perBarColor, 'function', `${tag} : les points sont colorés par-barre`);
    assert.ok(def.series.every((s) => s.type === 'markers'), `${tag} : ce sont bien des marqueurs`);
    assert.deepEqual(r.skipped, [], `${tag} : plus rien à skipper`);
    const cols = hostCols(30, 4);
    const pbc = def.perBarColor(cols, def.defaults);
    assert.ok(pbc instanceof Uint32Array && pbc.length === cols.close.length, `${tag} : colonne u32 pleine`);
  }
});

test('S10.2 (§10) — un `mark <dir>` skippe pour SA raison, et le dit : le message ne parle plus de « coloration non rendue »', () => {
  // Trouvé au round 4 du scellage. Le comportement ne bouge PAS (un `dir` n'a pas de géométrie
  // propre — c'est pré-existant). C'est le MESSAGE qui était devenu faux : « coloration hors
  // colorBars non rendue » n'est plus vrai depuis que la couleur sort du plot, et sur un
  // `mark <dir> { color: … }` il laissait croire que le canal de l'auteur avait été jeté.
  // Aucun test ne le lisait — c'est précisément pour ça qu'il a pu dériver.
  for (const src of ['st = superTrend()\nmark st.dir', 'st = superTrend()\nmark st.dir { color: up }']) {
    const r = compileFluxIndicator(src, { id: 'dm' });
    assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
    assert.equal(r.defs.length, 0, 'un dir ne produit pas de def hors color bars:');
    assert.equal(r.skipped.length, 1, 'exactement un skip, nommé');
    const m = r.skipped[0];
    assert.match(m, /dir/, 'le skip nomme la CAUSE : le kind dir');
    assert.match(m, /color bars:/, 'et il nomme le SEUL canal qui rend un dir');
    assert.doesNotMatch(m, /coloration hors colorBars/, 'plus la vieille phrase — elle est devenue fausse (la couleur EST rendue hors colorBars)');
  }
});

test('S10.2 (§10) — un fill COLORÉ garde SA BANDE (le prédicat porte sur les séries, pas sur deps)', () => {
  // Le piège que l'audit cherchait : `def.band` était conditionné par `sink.deps.length === 2`,
  // et un canal { color: } donne TROIS deps à un fill ⇒ la bande aurait disparu SANS UN MOT.
  // Un mutant qui remet `deps.length` meurt ici.
  const plain = compileFluxIndicator('fill ema(close, 5) .. ema(close, 20)', { id: 'f0' });
  const colored = compileFluxIndicator('fill ema(close, 5) .. ema(close, 20) { color: if close > open then up else down }', { id: 'f1' });
  assert.ok(plain.ok && colored.ok, JSON.stringify([plain.diagnostics, colored.diagnostics]));
  const a = plain.defs[0].def, b = colored.defs[0].def;
  assert.deepEqual(b.band, a.band, 'la bande d’un fill coloré est IDENTIQUE à celle d’un fill nu');
  assert.deepEqual(b.series.map((s) => s.name), a.series.map((s) => s.name), 'les deux bornes restent les deux SEULES séries — la couleur n’en est jamais une');
  assert.equal(typeof a.perBarColor, 'undefined', 'fill nu : aucun canal');
  assert.equal(typeof b.perBarColor, 'function', 'fill coloré : le canal voyage à l’hôte');
  const cols = hostCols(30, 4);
  assert.equal(b.perBarColor(cols, b.defaults).length, cols.close.length, 'colonne u32 pleine');
});

test('#14b G — manifeste pack : SÉRIES seules (pas de série fantôme couleur) + colorIdx (finding revue)', () => {
  const r = sourceToDag('hist = close - open\nplot hist { style: histogram, color: if hist > 0 then up else down }');
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  const plot = derivePackPresentation(r.dag).find((p) => p.s === 'plot');
  assert.equal(plot.names.length, 1, 'une série (hist) — la colonne couleur exclue des names (pas de série fantôme null)');
  assert.equal(plot.colorIdx, 1, 'la capacité couleur voyage dans le manifeste (index de la colonne u32)');
  const plot2 = derivePackPresentation(sourceToDag('plot rsi(close, 14)').dag).find((p) => p.s === 'plot');
  assert.equal(plot2.colorIdx, undefined, 'un plot sans couleur → colorIdx absent (manifeste byte-identique)');
  // P4-A (rulings closed) : sous 'neutral', les jetons couvrent les SÉRIES SEULES [0, colorIdx)
  // — jamais de série fantôme pour la colonne couleur (kill MUT-I) ; colorIdx voyage inchangé.
  const pcN = derivePackPresentation(r.dag, 'neutral').find((p) => p.s === 'plot');
  assert.deepEqual(pcN.names, ['s0.a'], 'neutral : UN jeton pour UNE série — pas de fantôme couleur');
  assert.equal(pcN.colorIdx, 1);
});

test('P4-A — jetons neutres : totalité au-delà de z (≥ 26 séries → indice nu, kill MUT-A)', () => {
  const src = 'plot ' + Array.from({ length: 28 }, (_, i) => `close + ${i + 1}`).join(', ');
  const r = sourceToDag(src);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  const p = derivePackPresentation(r.dag, 'neutral').find((x) => x.s === 'plot');
  assert.equal(p.names.length, 28);
  assert.equal(p.names[0], 's0.a');
  assert.equal(p.names[25], 's0.z', 'la 26ᵉ série épuise l\'alphabet');
  assert.equal(p.names[26], 's0.26', 'au-delà : indice nu (totalité du fallback)');
  assert.equal(p.names[27], 's0.27');
});

test('#14b G — perBarColor pioche la BONNE colonne (record éclaté : colorIdx APRÈS N séries) — obs. revue', () => {
  // bollinger → 3 séries (upper/middle/lower) ⇒ colorIdx=3 ; un mutant columns[colorIdx-1] renverrait
  // la série `lower` (des prix) au lieu de la couleur u32. Ce test node garde le column-picking (couvert
  // jusqu'ici seulement en browser + probes — observation LOW de la revue finale pass-2).
  const r = compileFluxIndicator('plot bollinger(close, 20) { color: if close > open then up else down }', { id: 'bbc', label: 'BB' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  const { def } = r.defs[0];
  assert.equal(def.series.length, 3, 'upper/middle/lower — le canal couleur n’est pas une 4e série');
  const cols = hostCols(30, 6);
  const pbc = def.perBarColor(cols, def.defaults);
  assert.ok(pbc instanceof Uint32Array, 'colonne u32 (pas une série price f32)');
  for (let i = 0; i < cols.close.length; i++) {
    assert.equal(pbc[i], cols.close[i] > cols.open[i] ? COLOR_CONSTS.up : COLOR_CONSTS.down, `barre ${i} : la VRAIE couleur (colonne 3), jamais une série bollinger`);
  }
});

// ── S4 (activation flotte) : tick.drop — l'invalidation chirurgicale du cache de run ────────
// Le contrat push+repaint repose dessus : au lot flotte résolu, le service retire EXACTEMENT
// l'entrée (cols, rev, cfg) des membres servis mono pendant le vol, pour que le re-pull du
// repaint re-traverse le runner (et lise le memo flotte). Ici la mécanique runFor PURE, via
// un wasmRunner factice qui capture le tick — aucun service, aucun worker.

test('S4 — tick.drop : clé exacte, re-traversée après drop, idempotence, stale-rev = no-op', () => {
  let calls = 0;
  let seen = null;
  const runner = (_dag, _data, _overrides, _key, tick) => { calls++; seen = tick; return null; }; // null → l'interpréteur sert (chemin total)
  const reg = {};
  assert.ok(registerFluxIndicator(reg, 'plot ema(close, 9)', { id: 'd', wasmRunner: runner }).ok);
  const def = reg['flux:d'];
  const cols = { ...hostCols(64, 0xd401), rev: 1 }; // rev présent : cache de run ACTIF (opt-in)

  const out1 = def.compute(cols, {});   // miss → runner traversé (1), résultat interp caché
  def.compute(cols, {});                // même (cols, rev, cfg) → HIT : runner PAS rappelé
  assert.equal(calls, 1, 'le cache de run sert le re-pull (le masquage que S4 doit percer)');
  assert.ok(seen && typeof seen.drop === 'function', 'runFor pose un drop sur le tick');
  assert.equal(seen.rev, 1);
  assert.equal(seen.cols, cols, 'l’identité du tick est l’OBJET cols');

  const dropRev1 = seen.drop;
  dropRev1();                           // l'invalidation du contrat push
  def.compute(cols, {});
  assert.equal(calls, 2, 'après drop, runFor re-traverse le runner (le memo flotte servirait ici)');
  dropRev1();
  dropRev1();                           // re-appelable SANS DANGER : re-invalide l'entrée re-cachée de la MÊME révision
  def.compute(cols, {});
  assert.equal(calls, 3, 'un drop répété à la même révision re-invalide (clé (cols, rev, cfg), pas une génération) — sûr : le service ne l’appelle qu’une fois au règlement');

  cols.rev = 2;                         // le tick vit (le moteur bump rev à chaque mutation)
  def.compute(cols, {});
  assert.equal(calls, 4, 'nouvelle révision → nouvelle entrée (runner re-traversé)');
  const dropRev2 = seen.drop;
  dropRev1();                           // drop PÉRIMÉ (rev 1) : la révision a tourné → no-op
  def.compute(cols, {});
  assert.equal(calls, 4, 'un drop périmé n’invalide JAMAIS la révision courante');
  dropRev2();
  def.compute(cols, {});
  assert.equal(calls, 5, 'le drop de la révision courante, lui, invalide');

  // sans rev (host sans discipline de révision) : pas de cache → pas de drop (rien à invalider)
  seen = null;
  const bare = hostCols(64, 0xd402);
  def.compute(bare, {});
  assert.equal(seen, undefined, 'cols sans rev → tick absent (pas de cache, pas de drop)');

  // et le résultat re-servi après drop reste BYTE-identique (pureté I7 : drop ne change que QUI recalcule)
  const nm = Object.keys(out1)[0];
  const out2 = def.compute({ ...hostCols(64, 0xd401), rev: 7 }, {});
  assert.deepEqual([...out2[nm]], [...out1[nm]], 'mêmes octets quel que soit le chemin re-traversé');
});

test('#7 — opMeta des COMPOSITIONS via le stamp : eom/ASI gagnent la refLine 0, kernels et non-stampés INCHANGÉS (matrice)', () => {
  const CASES = [
    // [source, refLines attendues du sink 0]
    ['plot eom()', [0]], // composition stampée + OP_META.eom (racine sma : la règle 4 seule ne la voyait pas)
    ['plot accumulativeSwingIndex()', [0]], // composition stampée + OP_META.accumulativeSwingIndex
    ['plot connorsRsi(close)', [10, 50, 90]], // composition stampée + OP_META.connorsRsi (bandes 10/90 signature ≡ natif ; 50 = médiane du kind, fusion — revue B connors)
    ['plot rsi(close, 14)', [30, 50, 70]], // kernel : stamp ≡ racine (inertie)
    ['plot cci(close, 20)', [-100, 0, 100]], // kernel : inertie
    ['plot sma(close, 20)', []], // kernel sans OP_META : rien (inertie)
    ['e = eom()\nplot e', []], // Ident-bound : nom perdu ⇒ pas de raffinement (v1 documenté — racine sma muette)
    ['def monEom(n) = eom(n, 10000)\nplot monEom(14)', []], // def utilisateur : jamais le méta du builtin interne SAUF via racine kernel (sma : muette)
    ['def monRsi(x) = rsi(x, 14)\nplot monRsi(close)', [30, 50, 70]], // def enveloppant un kernel NU : stamp null ⇒ la règle 4 (racine kernel) s'applique ENCORE (revue A, MED)
    ['plot keltner(close, 20).middle', []], // stamp « keltner » SANS entrée OP_META : aucun méta — la racine ema ne fuit PAS (no-fallback)
  ];
  for (const [src, want] of CASES) {
    const r = sourceToDag(src);
    assert.ok(r.ok, src);
    assert.deepEqual(derivePackPresentation(r.dag)[0].refLines, want, src);
  }
});

test('#7 — compileFluxIndicator : le def registry d’eom porte la refLine 0 (pane), description a11y intacte', () => {
  const r = compileFluxIndicator('plot eom()', { id: 'eom-test' });
  assert.ok(r.ok);
  const def = r.defs[0].def;
  assert.equal(def.mode, 'pane');
  assert.deepEqual(def.refLines, [{ value: 0, cssClass: 'pane-band' }]);
});

test('#8 — def registry : xShiftConst PAR SÉRIE (ichimoku overlay, fractal markers) ; l’authoré `offset` SUPPLANTE', () => {
  const r = compileFluxIndicator('plot ichimoku()', { id: 'ichi' });
  assert.ok(r.ok);
  const def = r.defs[0].def;
  assert.equal(def.mode, 'overlay', '5×PRICE ⇒ overlay prix');
  assert.deepEqual(def.series.map((s) => ({ name: s.name, sh: s.xShiftConst ?? 0 })), [
    { name: 'tenkan', sh: 0 }, { name: 'kijun', sh: 0 },
    { name: 'senkouA', sh: 26 }, { name: 'senkouB', sh: 26 }, { name: 'chikou', sh: -26 },
  ], 'offsets de définition → sd.xShiftConst (le host E6 les rend, senkou clippé ≡ natif)');
  const f = compileFluxIndicator('plot williamsFractal()', { id: 'wf' });
  assert.ok(f.ok);
  const fd = f.defs[0].def;
  assert.equal(fd.mode, 'overlay', 'marks = overlay prix');
  assert.deepEqual(fd.series.map((s) => ({ t: s.type, sh: s.xShiftConst ?? 0 })), [
    { t: 'markers', sh: -2 }, { t: 'markers', sh: -2 },
  ], 'fractal : marqueurs reposés SUR la barre du fractal (−2)');
  // l'authoré supplante : offset sink-level UNIFORME, AUCUN xShiftConst résiduel
  const a = compileFluxIndicator('plot ichimoku() { offset: 3 }', { id: 'ao' });
  assert.equal(a.defs[0].def.offset, 3);
  assert.ok(a.defs[0].def.series.every((s) => s.xShiftConst === undefined), 'authoré ⇒ offsets de définition écartés');
  // authoré SIGNÉ passe jusqu'au def
  const n = compileFluxIndicator('plot close { offset: -3 }', { id: 'no' });
  assert.equal(n.defs[0].def.offset, -3, 'offset signé (#8) au def');
  // `offset: 0` EXPLICITE supplante AUSSI (l'annulation — revue A : « sans décalage »)
  const z = compileFluxIndicator('plot ichimoku() { offset: 0 }', { id: 'zo' });
  assert.equal(z.defs[0].def.offset, undefined, 'offset 0 = aucun décalage uniforme');
  assert.ok(z.defs[0].def.series.every((s) => s.xShiftConst === undefined), 'offset: 0 explicite ANNULE les offsets de définition');
  const zr = sourceToDag('plot ichimoku() { offset: 0 }');
  const zp = derivePackPresentation(zr.dag)[0];
  assert.equal(zp.offsets, undefined, 'manifeste : annulation cohérente');
  assert.equal(zp.offset, undefined, 'manifeste : offset 0 jamais émis (byte-identité)');
});

// ── coverage-lock (audit revue finale D2/#14b) : « parité compute≡natif mono-seed mono-moteur,
// 0 mutant, 0 métamorphique data-driven ; mutant colorIdx nommé LOW non exécuté ». Les single-
// examples E1/etc. ci-dessus restent (ils pinnent le CONTRAT def au complet — paneScale/refLines/
// knob/label) ; ce qui suit HISSE la parité en MATRICE data-driven + MATÉRIALISE les mutants
// argués-mais-jamais-écrits (colorIdx, paneScaleOf). ──────────────────────────────────────────

test('compute≡natif — MATRICE catalogue×périodes{lo,défaut,hi}×fixtures HOSTILES (walk/holes/plateau) : def.compute ≡ kernel natif à l’octet (audit : la parité n’était prouvée que mono-exemple/mono-seed)', () => {
  // 7 kernels, 4 familles du catalogue (MA / oscillateur borné / oscillateur sym0 / oscillateur
  // invariant / volatilité) — signature native uniforme (input, period), même idiome i6/goldens ;
  // « stdev » est le nom FLUX du kernel natif `stddev` (goldens.test.mjs MAP.stddev).
  const KERNELS = [
    ['sma', sma], ['ema', ema], ['wma', wma],
    ['rsi', rsi], ['cci', cci], ['roc', roc], ['stdev', stddev],
  ];
  const PERIODS = { lo: 2, default: 14, hi: 100 }; // lo = frontière basse INCLUSIVE (≡ parser.test.mjs :1062)
  let cells = 0;
  for (const [fluxName, nativeFn] of KERNELS) {
    for (const period of Object.values(PERIODS)) {
      const r = compileFluxIndicator(`plot ${fluxName}(close, ${period})`, { id: 'mx' });
      assert.ok(r.ok, `${fluxName}(${period}) compile: ${JSON.stringify(!r.ok && r.diagnostics)}`);
      const { def } = r.defs[0];
      for (const [fixtureName, dataset] of hostileDatasets()) {
        const cols = hostColsOf(dataset);
        const out = def.compute(cols, def.defaults);
        const nat = nativeFn(cols.close, period);
        assert.deepEqual(bytes(out[def.series[0].name]), bytes(nat), `${fluxName}(${period}) sur ${fixtureName} : compute ≡ natif à l’octet`);
        cells++;
      }
    }
  }
  assert.equal(cells, KERNELS.length * 3 * 3, 'TOTALITÉ : la matrice a tourné sur CHAQUE cellule (aucun skip silencieux)');

  // MUTANT-BITE (période) : la comparaison à l'octet DOIT discriminer, pas seulement « les deux
  // sont NaN partout ». Mutant plausible : un off-by-one sur la constante lowerée / le mapping du
  // knob (period → period+1). S'il coïncidait avec le vrai compute, la matrice ci-dessus serait
  // vide de sens (elle passerait même cassée) — prouvé séparé ici.
  const rMut = compileFluxIndicator('plot ema(close, 14)', { id: 'mxmut' });
  const colsMut = hostColsOf(hostileDatasets()[0][1]); // 'walk'
  const real = rMut.defs[0].def.compute(colsMut, rMut.defs[0].def.defaults)[rMut.defs[0].def.series[0].name];
  const mutant = ema(colsMut.close, 15); // period+1
  assert.notDeepEqual(bytes(real), bytes(mutant), 'mutant period+1 séparé : la parité à l’octet discrimine réellement');
});

test('métamorphique — loi d’échelle ×2 (testkit) SURVIT à l’adaptateur HostCols : équivariant (ema/sma/wma) et invariant (rsi/cci/roc) à travers def.compute, pas seulement l’interpréteur nu (audit : 0 métamorphique data-driven)', () => {
  const base = mkWalk(0x51ca1e, 240);
  const scaled = scalePrices(base, 2); // ×k sur o/h/l/c seulement (volume/time inchangés)
  const CASES = [['ema', true], ['sma', true], ['wma', true], ['rsi', false], ['cci', false], ['roc', false]];
  for (const [fluxName, equi] of CASES) {
    const r = compileFluxIndicator(`plot ${fluxName}(close, 14)`, { id: 'sl' });
    assert.ok(r.ok, fluxName);
    const { def } = r.defs[0];
    const c1 = def.compute(hostColsOf(base), def.defaults)[def.series[0].name];
    const c2 = def.compute(hostColsOf(scaled), def.defaults)[def.series[0].name];
    const n = assertScaleLaw(c1, c2, equi, `${fluxName} via def.compute`);
    assert.ok(n > 100, `${fluxName}: assez de points comparés (${n}/${c1.length})`);
  }
  // MUTANT-BITE : la loi discrimine réellement — réclamer le MAUVAIS sens (ema « invariant », rsi
  // « équivariant ») DOIT échouer. Un wiring cassé plausible (ex. le cache runFor mal-clé par cfg
  // SEUL, pas par cols → recopie les MÊMES colonnes pour base et scaled) ferait passer les DEUX
  // sens trivialement ; ce garde-fou l'exclurait.
  const rE = compileFluxIndicator('plot ema(close, 14)', { id: 'sl-e' });
  const cE1 = rE.defs[0].def.compute(hostColsOf(base), rE.defs[0].def.defaults)[rE.defs[0].def.series[0].name];
  const cE2 = rE.defs[0].def.compute(hostColsOf(scaled), rE.defs[0].def.defaults)[rE.defs[0].def.series[0].name];
  assert.throws(() => assertScaleLaw(cE1, cE2, false, 'ema-mutant-invariant-claim'), 'ema n’est PAS invariant (un mutant qui le prétendrait serait démasqué)');
  const rR = compileFluxIndicator('plot rsi(close, 14)', { id: 'sl-r' });
  const cR1 = rR.defs[0].def.compute(hostColsOf(base), rR.defs[0].def.defaults)[rR.defs[0].def.series[0].name];
  const cR2 = rR.defs[0].def.compute(hostColsOf(scaled), rR.defs[0].def.defaults)[rR.defs[0].def.series[0].name];
  assert.throws(() => assertScaleLaw(cR1, cR2, true, 'rsi-mutant-equivariant-claim'), 'rsi n’est PAS équivariant (un mutant qui le prétendrait serait démasqué)');
});

test('#14b G — MUTANT-BITE colorIdx (MATÉRIALISE le LOW argué-mais-inexécuté) : derivePackPresentation.nSeries EXCLUT la colonne canal couleur — mutant « couleur comptée comme série » et off-by-one séparés (indicator.ts ~192)', () => {
  // 3 séries level (P, non-pt) + 1 canal couleur ⇒ colorIdx doit valoir 3 (après les 3 séries) ;
  // le sink BRUT porte 4 entrées `names` (3 séries + le slot null poussé pour la colonne couleur,
  // dag.ts:2673 `names.push(null)`) — derivePackPresentation doit s'arrêter à colorIdx, PAS à
  // names.length (le bug argué : `nSeries = sink.names.length` compterait la couleur EN PLUS).
  const src = 'plot close - open, high - low, close - close[1] { color: if close > open then up else down }';
  const r = sourceToDag(src);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.diagnostics));
  const sink = r.dag.sinks.find((s) => s.s === 'plot');
  assert.equal(sink.colorIdx, 3, 'témoin BRUT : colorIdx = index de la 4e colonne (après les 3 séries)');
  assert.equal(sink.names.length, 4, 'témoin BRUT : 3 séries + le slot null de la colonne couleur');

  const pack = derivePackPresentation(r.dag).find((p) => p.s === 'plot');
  assert.equal(pack.colorIdx, 3, 'colorIdx voyage intact dans le pack');
  assert.equal(pack.names.length, 3, 'names = SÉRIES seules ([0, colorIdx)) — la couleur exclue, pas de série fantôme');
  assert.deepEqual(pack.names, sink.names.slice(0, 3));

  // MUTANT A (le LOW argué) : `nSeries = sink.names.length` — ignore colorIdx ⇒ compte la
  // colonne canal couleur comme une 4e série FANTÔME (null).
  const mutantA_nSeries = sink.names.length;
  assert.notEqual(pack.names.length, mutantA_nSeries, 'mutant A (couleur comptée comme série) séparé : 3 ≠ 4');
  const mutantA_names = sink.names.slice(0, mutantA_nSeries);
  assert.notDeepEqual(pack.names, mutantA_names, 'mutant A ajouterait un null fantôme en 4e position');
  assert.equal(mutantA_names[3], null, 'témoin : validation du mutant lui-même (il introduit bien un null fantôme)');

  // MUTANT B (off-by-one, -1) : nSeries = colorIdx-1 — DROP une vraie série (la 3e, close-close[1]).
  assert.notEqual(pack.names.length, sink.colorIdx - 1, 'mutant B (off-by-one −1) séparé : 3 ≠ 2');
  // MUTANT C (off-by-one, +1) : nSeries = colorIdx+1 — avale le slot couleur DANS les séries.
  assert.notEqual(pack.names.length, sink.colorIdx + 1, 'mutant C (off-by-one +1) séparé : 3 ≠ 4');

  // compileFluxIndicator (le def REGISTRY consommé par le host) reste EN PHASE avec le pack :
  // mêmes 3 séries ; le canal couleur voyage EXCLUSIVEMENT via perBarColor, jamais compute().
  const ci = compileFluxIndicator(src, { id: 'mc3' });
  assert.ok(ci.ok, JSON.stringify(!ci.ok && ci.diagnostics));
  assert.equal(ci.defs[0].def.series.length, 3, 'def registry : 3 séries (jamais la 4e phantom couleur)');
  assert.equal(typeof ci.defs[0].def.perBarColor, 'function');
  assert.equal(Object.keys(ci.defs[0].def.compute(hostCols(20, 1), ci.defs[0].def.defaults)).length, 3, 'compute() : 3 clés, jamais le canal couleur');
});

test('paneScaleOf — MATRICE scale-kind→{paneScale,paneRange} (fixed / sym0→auto-absmax / else→auto-minmax) : mutant sym0→auto-minmax et mutant paneRange-DROPPÉ-sur-fixed séparés (indicator.ts ~107)', () => {
  const CASES = [
    // [source, scale-kind d’origine, paneScale attendu, paneRange attendu]
    ['plot rsi(close, 14)', 'fixed (osc borné [0,100])', 'fixed', [0, 100]],
    ['plot chopZone(34)', 'fixed (angle [-180,180])', 'fixed', [-180, 180]],
    ['plot close - open', 'sym0 (level)', 'auto-absmax', undefined],
    ['plot cci(close, 14)', 'sym0 (osc doublement non-borné)', 'auto-absmax', undefined],
    ['plot close / close[1]', 'around1 (ratio)', 'auto-minmax', undefined],
    ['plot sma(volume, 5)', 'signed-auto (volume)', 'auto-minmax', undefined],
    ['plot close * volume', 'auto (pv)', 'auto-minmax', undefined],
    // zero-max (barspan) omis : son seul producteur catalogue (barssince) est hors-tranche
    // (ErrUnsupported — cf. test « revue étape-4 pass-3 » ci-dessus) ; AUCUN script supporté
    // n'atteint cette branche — rien à matérialiser sans franchir le mandat (ne pas éditer .ts).
  ];
  for (const [src, origin, wantScale, wantRange] of CASES) {
    const r = compileFluxIndicator(src, { id: 'ps' });
    assert.ok(r.ok, `${src}: ${JSON.stringify(!r.ok && r.diagnostics)}`);
    const def = r.defs[0].def;
    assert.equal(def.mode, 'pane', `${src} (${origin}) : pane par défaut`);
    assert.equal(def.paneScale, wantScale, `${src} (${origin}) → paneScale`);
    if (wantRange) assert.deepEqual(def.paneRange, wantRange, `${src} (${origin}) → paneRange`);
    else assert.equal(def.paneRange, undefined, `${src} (${origin}) : pas de paneRange hors 'fixed'`);
  }

  // MUTANT-BITE 1 : sym0 → 'auto-minmax' (au lieu de 'auto-absmax') — le swap nommé par la tâche,
  // plausible en copié-collé du `default`. Rendrait un level/osc-sym0 INDISTINGUABLE d'un
  // ratio/volume/pv (qui, eux, SONT vraiment auto-minmax, verrouillé ci-dessus).
  const paneScaleOf_mutantSym0 = (t) => (t === 'fixed' ? 'fixed' : t === 'sym0' ? 'auto-minmax' : 'auto-minmax');
  for (const src of ['plot close - open', 'plot cci(close, 14)']) {
    const real = compileFluxIndicator(src, { id: 'ps' }).defs[0].def.paneScale;
    assert.equal(real, 'auto-absmax'); // re-témoin du vrai comportement (verrouillé dans la boucle ci-dessus)
    assert.notEqual(real, paneScaleOf_mutantSym0('sym0'), `${src} : mutant sym0→auto-minmax séparé`);
  }
  // contrôle (le mutant reste PLAUSIBLE/localisé, pas juste tout-cassé) : sur les cas DÉJÀ
  // auto-minmax, le mutant sym0-only est un NO-OP — même verdict que le vrai code.
  assert.equal(paneScaleOf_mutantSym0('around1'), 'auto-minmax');
  assert.equal(paneScaleOf_mutantSym0('signed-auto'), 'auto-minmax');

  // MUTANT-BITE 2 : 'fixed' qui DROP paneRange (`return { paneScale: 'fixed' }`, sans lo/hi).
  const paneScaleOf_mutantNoPaneRange = (t) => (t === 'fixed' ? { paneScale: 'fixed' } : t === 'sym0' ? { paneScale: 'auto-absmax' } : { paneScale: 'auto-minmax' });
  assert.equal(paneScaleOf_mutantNoPaneRange('fixed').paneRange, undefined, 'témoin : le mutant ne porte JAMAIS paneRange');
  for (const src of ['plot rsi(close, 14)', 'plot chopZone(34)']) {
    const def = compileFluxIndicator(src, { id: 'ps' }).defs[0].def;
    assert.ok(Array.isArray(def.paneRange) && def.paneRange.length === 2, `${src} : le VRAI code porte paneRange (mutant séparé : il ne le ferait jamais)`);
  }
});

test('the first plot expression IS the label voice; id only as the last resort', () => {
    assert.equal(firstPlotLabel('plot ema(close, 9)'), 'ema(close, 9)');
    // ⚠ la fixture disait `let k = 3` — une syntaxe que le langage N'A PAS (mesuré : ErrParse).
    // L'implémentation à la regex « marchait » dessus parce qu'elle ne parsait rien : le test
    // épinglait donc un comportement sur une source qui ne peut pas exister. Depuis que le
    // libellé vient du PARSEUR, la fixture doit être du Flux réel — et c'est tant mieux, un test
    // qui passe sur une source impossible n'éprouve rien.
    assert.equal(firstPlotLabel('k = 3\nplot sma(close, k)\nplot rsi(close, 14)'), 'sma(close, k)', 'FIRST plot wins');
    assert.equal(firstPlotLabel('  plot   wma(close, 5)   // lissage'), 'wma(close, 5)', 'indent + trailing comment stripped');
    // ⚠ « scene-only » veut dire AUCUN sink d'analyse — pas « pas de `plot` ». Cette jambe
    // n'échantillonnait que le cas scène pure et laissait croire que tout script sans `plot`
    // était dans ce cas : un `mark` ou un `fill` seul installe pourtant un def PEINT, et il
    // affichait l'id machine. Les jambes des autres sinks sont juste en dessous.
    assert.equal(firstPlotLabel('dot { at: (screen.cx, screen.cy); r: 4; fill: up }'), null, 'scène PURE → null (id fallback)');
    assert.equal(firstPlotLabel(''), null);
    const long = 'plot ' + 'e'.repeat(60) + '(close)';
    assert.equal(firstPlotLabel(long).length, 46, 'ellipsized past 48');
    assert.ok(firstPlotLabel(long).endsWith('…'));
});

test('registerFluxIndicator: the INSTALLED def label = plot voice, never the machine id (the legend bug)', () => {
    const reg = {};
    const r = registerFluxIndicator(reg, 'plot ema(close, 9)', { id: 'e2eprobe' });
    assert.equal(r.ok, true);
    assert.equal(reg['flux:e2eprobe'].label, 'ema(close, 9)', 'the legend reads the HUMAN voice, not « e2eprobe »');
    const reg2 = {};
    registerFluxIndicator(reg2, 'plot ema(close, 9)', { id: 'x', label: 'Ma moyenne' });
    assert.equal(reg2['flux:x'].label, 'Ma moyenne', 'an explicit label still wins');
});

test('#8.4 hasLive — sourceToDag/CompileResult/fluxMeta/register : live base-TF + own-HTF true ; plain + def-live false', () => {
  const live = compileFluxIndicator('plot live(rsi(close, 14))', { id: 'lv' });
  assert.ok(live.ok);
  assert.equal(live.hasLive, true, 'CompileResult.hasLive (fil badge §10.2)');
  assert.equal(live.defs[0].def.fluxMeta.hasLive, true, 'fluxMeta.hasLive (méta durable per-def)');
  const htf = compileFluxIndicator('plot close @ live(tf("1h"))', { id: 'lvh' });
  assert.ok(htf.ok);
  assert.equal(htf.hasLive, true, 'own-HTF forming (#8.3b) porte le badge');
  const plain = compileFluxIndicator('plot rsi(close, 14)', { id: 'pl' });
  assert.ok(plain.ok);
  assert.equal(plain.hasLive, false, 'sans live : false (champ requis, jamais absent)');
  assert.equal(plain.defs[0].def.fluxMeta.hasLive, false);
  const shadow = compileFluxIndicator('def live(x) = x + 1\nplot live(close)', { id: 'sh' });
  assert.ok(shadow.ok);
  assert.equal(shadow.hasLive, false, 'def-live : le shadow ne badge JAMAIS');
  const reg = {};
  const rr = registerFluxIndicator(reg, 'plot live(ema(close, 20))', { id: 'rlv' });
  assert.ok(rr.ok);
  assert.equal(rr.hasLive, true, 'register : le badge remonte au retour (chemin panneau)');
  const sc = sourceToDag('dot { at: (bar.i, live(close)), r: 3 }');
  assert.ok(sc.ok);
  assert.equal(sc.hasLive, true, 'sourceToDag expose hasLive (coordonnée de scène comprise)');
});

test('#8.4 hasLive — site BARCOLOR + multi-def programme-niveau (r1-C1/C2)', () => {
  // C1 : le def AUXILIAIRE barcolor porte le flag aussi (2e site de construction fluxMeta)
  const bc = compileFluxIndicator('color bars: live(close) > open', { id: 'bclv' });
  assert.ok(bc.ok);
  assert.equal(bc.hasLive, true);
  assert.equal(bc.defs[0].def.fluxMeta.hasLive, true, 'fluxMeta du def barcolor : flag porté (site :506)');
  // C2 (borne v1 consignée §6ter) : le flag est PROGRAMME-niveau — dans un script multi-defs,
  // le def NON-live le porte AUSSI (badge programme ; per-sink = raffinement futur)
  const multi = compileFluxIndicator('plot rsi(close, 14)\nplot live(ema(close, 20))', { id: 'mlv' });
  assert.ok(multi.ok);
  assert.equal(multi.defs.length, 2, '2 defs');
  for (const { def } of multi.defs) assert.equal(def.fluxMeta.hasLive, true, 'programme-niveau : TOUS les defs du script live portent le flag (consigné)');
});

test('Q6-opt2 — un composite SI atteint l’écran sous son NOM dérivé (N/J/W/Pa), bout-en-bout', () => {
  // La preuve de RÉACHABILITÉ : ces maps sont produites par l'algèbre réelle (masse × longueur
  // ÷ durée²), pas fabriquées à la main — donc aucune entrée de la table n'est du code mort.
  const D = 'd = time - time[1]\nr = close / open\n';
  const u = (expr, label) => {
    const c = compileFluxIndicator(D + 'plot ' + expr, { id: 'q6', label });
    assert.ok(c.ok, `${expr} compile`);
    return { unit: c.defs[0].def.unit, label: c.defs[0].def.paneLabel({}) };
  };
  assert.deepEqual(u('unit.kg(r) * unit.m(r) / d / d', 'F'), { unit: 'N', label: 'F · N' }, 'force');
  assert.equal(u('unit.kg(r) * unit.m(r) * unit.m(r) / d / d', 'E').unit, 'J', 'énergie');
  assert.equal(u('unit.kg(r) * unit.m(r) * unit.m(r) / d / d / d', 'P').unit, 'W', 'puissance');
  assert.equal(u('unit.kg(r) / unit.m(r) / d / d', 'p').unit, 'Pa', 'pression');
  // ANTI-RE-CALIBRAGE bout-en-bout : la même forme en GRAMMES est un milli-newton — elle NE
  // prend PAS le nom « N » (ce serait une valeur fausse d'un facteur 1000 à l'écran).
  assert.deepEqual(u('unit.g(r) * unit.m(r) / d / d', 'F'), { unit: 'g·m·s⁻²', label: 'F · g·m·s⁻²' });
  // et le descripteur a11y suit le MÊME point de vérité (showMeasTag délègue à showMeasUnits)
  const f = compileFluxIndicator(D + 'plot unit.kg(r) * unit.m(r) / d / d', { id: 'q6a', label: 'F' });
  assert.match(f.defs[0].def.description, /mesure en N/, 'l’a11y lit le nom dérivé, pas la map');
});
