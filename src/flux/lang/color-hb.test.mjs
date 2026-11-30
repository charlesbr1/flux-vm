// src/flux/lang/color-hb.test.mjs — #14b H-b : le lot couleur GÉNÉRALISTE (DESIGN-flux-color §9).
// Volet 1 = WCAG (`color.relLuminance` / `color.contrast`). Ce que ces tests PROUVENT :
//  (a) les jumeaux TS sont les LOIS WCAG (blanc/noir = 21 exact, symétrie, bornes) ;
//  (b) le SOUS-GRAPHE dynamique ≡ le const-fold TS À L'OCTET, et interp ≡ WASM ≡ LIVE (gate I7) ;
//  (c) la TOTALITÉ : na propage — le piège `max`/`min` (A8 : ils ABSORBENT na) est mordu ;
//  (d) la SURFACE : le lot n'existe QUE sous `color.*`, la garde de récepteur ne fuit pas,
//      et un `color` LIÉ par l'utilisateur redevient une valeur ordinaire (garde d'ombrage).
import test from 'node:test';
import assert from 'node:assert/strict';

import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { lowerToDag } from './dag.ts';
import { runDag } from './interp.ts';
import { compileDagWasm } from './wasm.ts';
import { COLOR_CONSTS, rgb, hex, withAlpha, oklabMix, relLuminance, contrast, over, multiply, screen, overlay, oklch, withHue, withChroma, withLightness, mixHue, seq, div, cat, quantize, channel, packRGBA, clamp8 } from './color-value.ts';
import { mkWalk, runLiveOn } from '../../../tests/flux-lawkit.mjs';

function pipe(src) {
  const parsed = parseFlux(src);
  assert.deepEqual(parsed.errors, [], `parse [${src}]: ${JSON.stringify(parsed.errors)}`);
  const prog = lowerProgram(src, parsed.tree);
  const inf = inferProgram(prog);
  assert.deepEqual(inf.diagnostics.filter((d) => d.severity === 'error'), [], `infer [${src}]`);
  const res = lowerToDag(prog, inf);
  assert.equal(res.unsupported.length, 0, `unsupported [${src}]: ${JSON.stringify(res.unsupported)}`);
  assert.ok(res.dag, 'dag');
  return res.dag;
}
/** le 1er diagnostic ERREUR d'un source (ou null s'il compile) — pour les tests de SURFACE. */
function diagOf(src) {
  const parsed = parseFlux(src);
  if (parsed.errors.length) return { code: 'ErrParse', message: JSON.stringify(parsed.errors) };
  const inf = inferProgram(lowerProgram(src, parsed.tree));
  const errs = inf.diagnostics.filter((d) => d.severity === 'error');
  return errs.length ? errs[0] : null;
}
const DATA = mkWalk(0x14b, 64);
/** colonne 0 du sink 0, en INTERP, avec les nœuds `input` liés dans l'ordre. */
function col(dag, inputs = [], data = DATA) {
  const ids = dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id);
  const run = runDag(dag, data, new Map(ids.map((id, k) => [id, inputs[k]])));
  assert.ok(run.ok, 'run');
  return run.sinks[0].columns[0];
}
/** la MÊME colonne côté WASM (null si le programme ne compile pas en wasm). */
function colWasm(dag, inputs = [], data = DATA) {
  const c = compileDagWasm(dag, { capacity: data.close.length, inputs: new Map(dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id).map((id, k) => [id, inputs[k]])) });
  if (!c.ok) return null;
  const r = c.mod.run(data);
  assert.notEqual(r.ok, false, `wasm run: ${r.error ?? ''}`);
  return r.sinks[0].columns[0];
}
const bitEq = (a, b) => a.length === b.length && [...a].every((x, i) => Object.is(x, b[i]));

const WHITE = rgb(255, 255, 255), BLACK = rgb(0, 0, 0);
const PALETTE = [COLOR_CONSTS.up, COLOR_CONSTS.down, COLOR_CONSTS.neutral, WHITE, BLACK,
  rgb(255, 0, 0), rgb(0, 255, 0), rgb(0, 0, 255), rgb(17, 133, 240), rgb(200, 168, 0)];

// ── (a) les LOIS WCAG sur les jumeaux TS ────────────────────────────────────
test('H-b.1 LOI — relLuminance : blanc=1 et noir=0 EXACTS, bornes, monotonie sur la rampe grise', () => {
  assert.equal(relLuminance(WHITE), 1, 'blanc = 1 exact (les 3 coefficients somment à 1)');
  assert.equal(relLuminance(BLACK), 0, 'noir = 0 exact');
  for (const c of PALETTE) {
    const L = relLuminance(c);
    assert.ok(L >= 0 && L <= 1, `L(${c.toString(16)}) = ${L} hors [0,1]`);
  }
  // rampe grise : L strictement croissante (mord un coefficient nul ou une linéarisation sautée)
  let prev = -1;
  for (let g = 0; g <= 255; g += 15) {
    const L = relLuminance(rgb(g, g, g));
    assert.ok(L > prev, `rampe grise non croissante en ${g}`);
    prev = L;
  }
  // les 3 canaux ne pèsent PAS pareil : vert > rouge > bleu (morsure d'une permutation)
  const R = relLuminance(rgb(255, 0, 0)), G = relLuminance(rgb(0, 255, 0)), B = relLuminance(rgb(0, 0, 255));
  assert.ok(G > R && R > B, `pondération WCAG violée : R=${R} G=${G} B=${B}`);
  console.log(`  relLuminance : blanc/noir exacts, rampe croissante, G(${G.toFixed(4)}) > R(${R.toFixed(4)}) > B(${B.toFixed(4)})`);
});

test('H-b.1 LOI — relLuminance : goldens ABSOLUS + alpha IGNORÉ + na → na', () => {
  // goldens absolus (référence WCAG indépendante) — un changement de coefficient ou de gamma mord
  assert.equal(relLuminance(COLOR_CONSTS.up), 0.3567029085020365);
  assert.equal(relLuminance(COLOR_CONSTS.down), 0.21091699385252102);
  assert.equal(relLuminance(COLOR_CONSTS.neutral), 0.23612176822296338);
  // alpha IGNORÉ (WCAG est défini sur des couleurs opaques) : α ne change rien, ∀ couleur
  for (const c of PALETTE) {
    for (const a of [0, 0.25, 0.5, 1]) assert.equal(relLuminance(withAlpha(c, a)), relLuminance(c), `alpha ${a} a bougé L`);
  }
  // na → na. La garde est LOAD-BEARING : channel() masque en `& 255`, qui rend 0 sur NaN
  // (na deviendrait du NOIR, L=0) — sans elle ce test rendrait 0 au lieu de NaN.
  assert.ok(Number.isNaN(relLuminance(NaN)), 'na → na (jamais du noir)');
  assert.ok(Number.isNaN(relLuminance(hex('nope'))), 'hex invalide → na → na');
});

test('H-b.1 LOI — contrast : 21 exact blanc/noir, symétrie, self=1, bornes [1,21], na aux 2 places', () => {
  assert.equal(contrast(WHITE, BLACK), 21, 'blanc sur noir = 21 EXACT (le maximum WCAG)');
  assert.equal(contrast(BLACK, WHITE), 21, 'symétrique');
  for (const a of PALETTE) {
    assert.equal(contrast(a, a), 1, `self-contrast(${a.toString(16)}) doit valoir 1`);
    for (const b of PALETTE) {
      const r = contrast(a, b);
      assert.equal(r, contrast(b, a), `symétrie violée sur ${a.toString(16)}/${b.toString(16)}`);
      assert.ok(r >= 1 && r <= 21, `ratio ${r} hors [1,21]`);
    }
  }
  // goldens absolus
  assert.equal(contrast(COLOR_CONSTS.up, COLOR_CONSTS.down), 1.5587444209629309);
  assert.equal(contrast(COLOR_CONSTS.up, WHITE), 2.5817371305933072);
  // TOTALITÉ : na aux DEUX positions. Avec `Math.max`/`Math.min` (qui ABSORBENT na, A8) ce
  // test rendrait un NOMBRE — c'est exactement le mutant HB-contrast-minmax.
  assert.ok(Number.isNaN(contrast(NaN, COLOR_CONSTS.up)), 'na en position a');
  assert.ok(Number.isNaN(contrast(COLOR_CONSTS.up, NaN)), 'na en position b');
  assert.ok(Number.isNaN(contrast(NaN, NaN)), 'na des deux côtés');
  console.log('  contrast : 21 exact, symétrie 10×10, self=1, bornes, na aux 2 places');
});

// ── (b) le SOUS-GRAPHE ≡ le const-fold, à l'octet (gate I7) ─────────────────
test('H-b.1 — const-fold ≡ SOUS-GRAPHE dynamique à l’OCTET (interp ≡ wasm), sur la même couleur', () => {
  // `mix(a, b, 0)` vaut `a` à l'octet (endpoint exact) mais passe par le sous-graphe OKLab
  // DYNAMIQUE dès que t vient d'un input ⇒ les deux chemins calculent la MÊME couleur par
  // deux routes différentes. C'est le byte-lock : si le sous-graphe H-b divergeait du jumeau
  // TS (associativité, coefficient, gamma), l'égalité tomberait.
  for (const [name, c] of [['up', COLOR_CONSTS.up], ['down', COLOR_CONSTS.down], ['blanc', WHITE], ['noir', BLACK], ['bleu', rgb(17, 133, 240)]]) {
    const other = c === COLOR_CONSTS.down ? COLOR_CONSTS.up : COLOR_CONSTS.down;
    const lit = `rgb(${(c >>> 24) & 255}, ${(c >>> 16) & 255}, ${(c >>> 8) & 255})`;
    const litOther = `rgb(${(other >>> 24) & 255}, ${(other >>> 16) & 255}, ${(other >>> 8) & 255})`;
    assert.equal(oklabMix(c, other, 0), c, `préalable : mix(${name}, ·, 0) = ${name} à l'octet`);

    const folded = col(pipe(`plot color.relLuminance(${lit})`));
    const dyn = col(pipe(`plot color.relLuminance(mix(${lit}, ${litOther}, input(0)))`), [0]);
    assert.ok(bitEq(folded, dyn), `relLuminance ${name} : const-fold ≠ sous-graphe`);
    assert.equal(folded[0], relLuminance(c), `relLuminance ${name} ≠ jumeau TS`);

    const fc = col(pipe(`plot color.contrast(${lit}, ${litOther})`));
    const dc = col(pipe(`plot color.contrast(mix(${lit}, ${litOther}, input(0)), ${litOther})`), [0]);
    assert.ok(bitEq(fc, dc), `contrast ${name} : const-fold ≠ sous-graphe`);
    assert.equal(fc[0], contrast(c, other), `contrast ${name} ≠ jumeau TS`);
  }
});

test('H-b.1 — PAR-BARRE sur une couleur calculée : interp ≡ wasm ≡ live, et ≡ le jumeau TS', () => {
  const T = (i) => Math.min(1, Math.max(0, DATA.close[i] / DATA.open[i] - 0.97));
  const tExpr = 'math.min(1, math.max(0, close / open - 0.97))';
  for (const [name, src, want] of [
    ['relLuminance', `plot color.relLuminance(mix(up, down, ${tExpr}))`,
      (i) => relLuminance(oklabMix(COLOR_CONSTS.up, COLOR_CONSTS.down, T(i)))],
    ['contrast', `plot color.contrast(mix(up, down, ${tExpr}), neutral)`,
      (i) => contrast(oklabMix(COLOR_CONSTS.up, COLOR_CONSTS.down, T(i)), COLOR_CONSTS.neutral)],
  ]) {
    const dag = pipe(src);
    const ci = col(dag);
    for (let i = 0; i < DATA.close.length; i++) assert.equal(ci[i], want(i), `${name} barre ${i} ≠ jumeau TS`);
    const cw = colWasm(dag);
    assert.ok(cw, `${name} : le programme doit compiler en wasm`);
    assert.ok(bitEq(ci, cw), `${name} : interp ≢ wasm (gate I7)`);
    const cl = runLiveOn(src, DATA)[0].columns[0];
    assert.ok(bitEq(ci, cl), `${name} : live ≢ batch`);
  }
  console.log('  par-barre : interp ≡ wasm ≡ live ≡ jumeau TS sur 64 barres');
});

test('H-b.1 TOTALITÉ — na propage DANS LES DEUX MOTEURS (le piège max/min absorbants)', () => {
  // `hex("nope")` = na const ; il traverse relLuminance ET contrast (aux 2 places) en na.
  for (const src of [
    'plot color.relLuminance(hex("nope"))',
    'plot color.contrast(hex("nope"), up)',
    'plot color.contrast(up, hex("nope"))',
  ]) {
    const dag = pipe(src);
    const ci = col(dag);
    assert.ok([...ci].every(Number.isNaN), `${src} : na attendu partout côté interp`);
    const cw = colWasm(dag);
    assert.ok(cw && [...cw].every(Number.isNaN), `${src} : na attendu partout côté wasm`);
  }
  // et sur une couleur na DYNAMIQUE (na par-barre, jamais const-foldée)
  const dag = pipe('plot color.contrast(if close > open then up else na, down)');
  const ci = col(dag), cw = colWasm(dag);
  assert.ok(cw && bitEq(ci, cw), 'na dynamique : interp ≡ wasm');
  for (let i = 0; i < DATA.close.length; i++) {
    if (DATA.close[i] > DATA.open[i]) assert.equal(ci[i], contrast(COLOR_CONSTS.up, COLOR_CONSTS.down), `barre ${i}`);
    else assert.ok(Number.isNaN(ci[i]), `barre ${i} : na doit RESTER na (max/min l'absorberaient)`);
  }
});

// ── (d) la SURFACE : `color.*` et rien d'autre ──────────────────────────────
test('H-b.1 SURFACE — le lot n’existe QUE sous `color.*` (aucune fuite en nom NU ni en UFCS)', () => {
  // nus : inconnus. `screen`/`over` (volet 3) montrent POURQUOI le namespace : `screen` nu est
  // déjà [ErrFirewall] et `over` est un mot-clé contextuel de la grammaire.
  for (const n of ['relLuminance', 'contrast']) {
    const d = diagOf(`plot ${n}(up)`);
    assert.equal(d?.code, 'ErrUnbound', `${n} nu doit rester inconnu — vu ${d?.code}`);
  }
  // UFCS : `up.relLuminance()` n'est PAS une porte dérobée
  assert.equal(diagOf('plot up.relLuminance()')?.code, 'ErrField', 'UFCS sur une couleur');
  // un `def` utilisateur HOMONYME n'est pas détourné vers le lowering couleur
  const dag = pipe('def contrast(a, b) = a - b\nplot contrast(close, open)');
  const c = col(dag);
  for (let i = 0; i < DATA.close.length; i++) assert.equal(c[i], DATA.close[i] - DATA.open[i], `def utilisateur détourné @${i}`);
  // membre inconnu + piège de PROTOTYPE (la table est prototype-null)
  assert.equal(diagOf('plot color.nope(up)')?.code, 'ErrUnbound');
  assert.equal(diagOf('plot color.constructor(up)')?.code, 'ErrUnbound', 'aucun membre hérité d’Object.prototype');
  assert.equal(diagOf('plot color.toString(up)')?.code, 'ErrUnbound');
});

test('H-b.1 SURFACE — kinds et arité : diagnostics LITTÉRAUX (jamais un alias qui masque)', () => {
  const k0 = diagOf('plot color.contrast(1, up)');
  assert.equal(k0?.code, 'ErrArg');
  assert.match(k0.message, /contrast/, 'le message NOMME la fonction');
  assert.match(k0.message, /color/, 'le message dit le kind ATTENDU');
  const k1 = diagOf('plot color.relLuminance(close)');
  assert.equal(k1?.code, 'ErrArg');
  assert.match(k1.message, /price/, 'le message rend le kind REÇU littéralement (price), pas un alias joli');
  assert.equal(diagOf('plot color.contrast(up)')?.code, 'ErrArg', 'arité courte');
  assert.equal(diagOf('plot color.relLuminance(up, down)')?.code, 'ErrArg', 'arité longue');
  // le retour est un NUM : traçable, et refusé là où un color est exigé
  assert.equal(diagOf('color bars: color.relLuminance(up)')?.code, 'ErrArg', 'un num n’est pas une couleur de barre');
});

test('H-b.1 SURFACE — garde d’OMBRAGE : un `color` LIÉ redevient une valeur ordinaire', () => {
  // appel : UFCS vers un def / un builtin (la garde d'appel, miroir infer ⇄ dag)
  assert.equal(col(pipe('def lum(a, b) = a + b\nplot (let color = 1 in color.lum(2))'))[0], 3, 'UFCS def');
  assert.equal(col(pipe('plot (let color = 3 in color.max(7))'))[0], 7, 'UFCS builtin');
  // accès de CHAMP nu (le trou pré-existant refermé : `color` est un nom de liaison très commun)
  assert.equal(col(pipe('plot (let color = { a: 5 } in color.a)'))[0], 5, 'champ de record');
  // les namespaces à précédence INCONDITIONNELLE ne bougent pas
  assert.equal(diagOf('plot (let math = { a: 5 } in math.a)')?.code, 'ErrArg', 'math garde sa précédence');
  // et le namespace couleur reste vivant quand rien ne l'ombrage
  assert.equal(col(pipe('plot color.relLuminance(up)'))[0], relLuminance(COLOR_CONSTS.up));
});

test('H-b.1 — usage RÉEL : valider une palette à la compile (a11y) + colorer par le contraste', () => {
  // le cas d'usage de §9 : l'auteur vérifie son couple de couleurs au seuil WCAG AA (4.5:1)
  const dag = pipe('plot ema(close, 5) { color: if color.contrast(up, neutral) > 3 then up else down }');
  const sink = dag.sinks.find((s) => s.s === 'plot');
  assert.ok(sink.colorIdx != null, 'le canal couleur est bien câblé');
  const run = runDag(dag, DATA);
  const cc = run.sinks[dag.sinks.indexOf(sink)].columns[sink.colorIdx];
  const want = contrast(COLOR_CONSTS.up, COLOR_CONSTS.neutral) > 3 ? COLOR_CONSTS.up : COLOR_CONSTS.down;
  assert.ok([...cc].every((v) => (v >>> 0) === want), 'la décision de contraste pilote la couleur');
  // le ratio lui-même est traçable comme une série
  assert.equal(col(pipe('plot color.contrast(up, neutral)'))[0], contrast(COLOR_CONSTS.up, COLOR_CONSTS.neutral));
});

// ── VOLET 2 : `color.over` — Porter-Duff source-over (la loi W3C au blend `normal`) ──
// Ce que ces tests PROUVENT : les 4 lois de bord du source-over, la NON-commutativité (donc
// que l'ordre source/fond est le bon), la totalité (αo = 0 et na), et le byte-lock
// const-fold ≡ sous-graphe ≡ wasm ≡ live sur un BALAYAGE d'alphas.

const A_SWEEP = [0, 0.25, 0.5, 0.75, 1];

test('H-b.2 LOI — source-over : les 4 cas de bord (opaque couvre, transparent cède, αo=0 ⇒ 0)', () => {
  const A = COLOR_CONSTS.up, B = COLOR_CONSTS.down;
  // (1) source OPAQUE ⇒ le fond disparaît EXACTEMENT (c'est aussi la dégénérescence
  //     « deux opaques ⇒ B(Cb,Cs) », ici B = Cs : la loi W3C retombe sur le source-over)
  for (const b of [B, withAlpha(B, 0.5), withAlpha(B, 0)]) assert.equal(over(A, b), A, 'source opaque couvre');
  // (2) source TOTALEMENT transparente ⇒ le fond passe intact
  for (const b of [B, withAlpha(B, 0.5)]) assert.equal(over(withAlpha(A, 0), b), b, 'source α=0 cède au fond');
  // (3) fond TOTALEMENT transparent ⇒ la source survit, alpha compris
  const s = withAlpha(A, 0.5);
  assert.equal(over(s, withAlpha(B, 0)), s, 'fond α=0 laisse la source intacte');
  // (4) deux transparents ⇒ 0x00000000 (total : jamais un ÷0, jamais un na)
  assert.equal(over(withAlpha(A, 0), withAlpha(B, 0)), 0, 'αo = 0 ⇒ transparent');
  // alpha composé : αo = αs + αb(1−αs). ATTENTION au piège d'arrondi — `withAlpha(c, 0.5)`
  // pose l'octet clamp8(127.5) = 128 (ties-to-even), donc αs = αb = 128/255 = 0.50196…, pas
  // 0.5 : αo = 0.75196… → ×255 = 191.75 → 192. Un attendu calculé sur des alphas IDÉAUX (0.75
  // → 191) serait faux — c'est la composition des OCTETS qui fait foi, jamais l'intention.
  assert.equal(channel(withAlpha(A, 0.5), 0), 128, 'préalable : l’octet alpha de fade(·,0.5) est 128');
  assert.equal(channel(over(withAlpha(A, 0.5), withAlpha(B, 0.5)), 0), 192);
  // valeur absolue épinglée (référence source-over indépendante)
  assert.equal(over(withAlpha(COLOR_CONSTS.up, 0.5), COLOR_CONSTS.down), 0x7d817bff);
});

test('H-b.2 LOI — source-over n’est PAS commutatif (l’ordre source/fond est porteur) + na', () => {
  const a = withAlpha(COLOR_CONSTS.up, 0.5), b = COLOR_CONSTS.down;
  assert.notEqual(over(a, b), over(b, a), 'a sur b ≠ b sur a dès qu’un alpha est partiel');
  // idempotence sur soi-même opaque, et monotonie de l’alpha composé
  assert.equal(over(b, b), b);
  let prev = -1;
  for (const al of A_SWEEP) {
    const ao = channel(over(withAlpha(COLOR_CONSTS.up, al), withAlpha(COLOR_CONSTS.down, 0.5)), 0);
    assert.ok(ao >= prev, 'αo croît avec αs');
    prev = ao;
  }
  assert.ok(Number.isNaN(over(NaN, b)) && Number.isNaN(over(a, NaN)) && Number.isNaN(over(NaN, NaN)), 'na aux 2 places');
});

test('H-b.2 — const-fold ≡ SOUS-GRAPHE sur un BALAYAGE d’alphas (interp ≡ wasm ≡ live)', () => {
  for (const al of A_SWEEP) {
    const folded = col(pipe(`color bars: color.over(fade(up, ${al}), fade(down, 0.5))`));
    const dyn = col(pipe(`color bars: color.over(fade(up, input(${al})), fade(down, input(0.5)))`), [al, 0.5]);
    assert.ok(bitEq(folded, dyn), `α=${al} : const-fold ≠ sous-graphe`);
    assert.equal(folded[0] >>> 0, over(withAlpha(COLOR_CONSTS.up, al), withAlpha(COLOR_CONSTS.down, 0.5)) >>> 0, `α=${al} ≠ jumeau TS`);
  }
  // par-barre, une source dont l'alpha VARIE avec les données : les 3 moteurs à l'octet
  const src = 'color bars: color.over(fade(up, math.min(1, math.max(0, close / open - 0.97))), down)';
  const dag = pipe(src);
  const ci = col(dag), cw = colWasm(dag);
  assert.ok(cw && bitEq(ci, cw), 'interp ≢ wasm (gate I7)');
  assert.ok(bitEq(ci, runLiveOn(src, DATA)[0].columns[0]), 'live ≢ batch');
  for (let i = 0; i < DATA.close.length; i++) {
    const t = Math.min(1, Math.max(0, DATA.close[i] / DATA.open[i] - 0.97));
    assert.equal(ci[i] >>> 0, over(withAlpha(COLOR_CONSTS.up, t), COLOR_CONSTS.down) >>> 0, `barre ${i}`);
  }
  console.log('  over : 5 alphas const≡dyn, par-barre interp ≡ wasm ≡ live ≡ TS');
});

test('H-b.2 TOTALITÉ — αo = 0 et na traversent les DEUX moteurs', () => {
  // deux transparents, en DYNAMIQUE (jamais const-foldé) : le garde αo≤0 doit tenir côté dag
  const dag = pipe('color bars: color.over(fade(up, input(0)), fade(down, input(0)))');
  const ci = col(dag, [0, 0]);
  assert.ok([...ci].every((v) => v === 0), 'αo = 0 ⇒ 0x00000000 (jamais un ÷0 propagé)');
  const c = compileDagWasm(dag, { capacity: DATA.close.length, inputs: new Map(dag.nodes.filter((n) => n.o.op === 'input').map((n) => n.id).map((id, k) => [id, [0, 0][k]])) });
  assert.ok(c.ok);
  assert.ok([...c.mod.run(DATA).sinks[0].columns[0]].every((v) => v === 0), 'idem côté wasm');
  // na dynamique
  const dn = pipe('color bars: color.over(if close > open then fade(up, 0.5) else na, down)');
  const cn = col(dn), cwn = colWasm(dn);
  assert.ok(cwn && bitEq(cn, cwn), 'na : interp ≡ wasm');
  for (let i = 0; i < DATA.close.length; i++) {
    if (DATA.close[i] > DATA.open[i]) assert.equal(cn[i] >>> 0, over(withAlpha(COLOR_CONSTS.up, 0.5), COLOR_CONSTS.down) >>> 0);
    else assert.ok(Number.isNaN(cn[i]), `barre ${i} : na doit RESTER na`);
  }
});

test('H-b.2 SURFACE — `over` NU reste inconnu (c’est un mot-clé contextuel de la grammaire)', () => {
  // la raison d'être du namespace : `over` est pris par OverClause (tween), donc un builtin
  // plat `over` aurait été une collision frontale. Sous `color.`, aucune ambiguïté.
  assert.equal(diagOf('plot over(up, down)')?.code, 'ErrUnbound', '`over` nu doit rester inconnu');
  assert.equal(diagOf('color bars: over(up, down)')?.code, 'ErrUnbound');
  // et le canal couleur d'un plot l'accepte (c'est un color)
  const dag = pipe('plot ema(close, 5) { color: color.over(fade(up, 0.5), down) }');
  const sink = dag.sinks.find((s) => s.s === 'plot');
  const run = runDag(dag, DATA);
  const cc = run.sinks[dag.sinks.indexOf(sink)].columns[sink.colorIdx];
  assert.ok([...cc].every((v) => (v >>> 0) === (over(withAlpha(COLOR_CONSTS.up, 0.5), COLOR_CONSTS.down) >>> 0)));
});

test('H-b.2 LOI — une DÉRIVATION INDÉPENDANTE (alpha prémultiplié) donne les MÊMES octets', () => {
  // Le byte-lock const-fold ≡ sous-graphe prouve que les deux étages sont d'accord ; il ne
  // prouve pas qu'ils ont RAISON. On re-dérive donc le source-over par l'autre route
  // classique — prémultiplier, additionner, dé-prémultiplier — et on exige l'égalité à
  // l'octet. Une faute de terme dans la loi W3C ne survit pas aux deux formulations.
  const overPremul = (a, b) => {
    if (a !== a || b !== b) return NaN;
    const as = channel(a, 0) / 255, ab = channel(b, 0) / 255, ao = as + ab * (1 - as);
    if (ao <= 0) return 0;
    const f = (i) => (channel(a, i) / 255 * as + channel(b, i) / 255 * ab * (1 - as)) / ao;
    return packRGBA(clamp8(f(3) * 255), clamp8(f(2) * 255), clamp8(f(1) * 255), clamp8(ao * 255));
  };
  const PAL = [COLOR_CONSTS.up, COLOR_CONSTS.down, COLOR_CONSTS.neutral, rgb(255, 0, 0), rgb(0, 255, 0), rgb(17, 133, 240), BLACK, WHITE];
  const ALPHAS = [0, 0.13, 0.25, 0.5, 0.77, 1];
  let n = 0;
  for (const c1 of PAL) for (const c2 of PAL) for (const a1 of ALPHAS) for (const a2 of ALPHAS) {
    const A = withAlpha(c1, a1), B = withAlpha(c2, a2);
    assert.equal(over(A, B), overPremul(A, B), `divergence sur ${A.toString(16)} sur ${B.toString(16)}`);
    n++;
  }
  console.log(`  over : ${n} cas identiques à la dérivation prémultipliée (0 écart)`);
});

test('H-b.2 LOI — source-over est ASSOCIATIF (à l’arrondi 8 bits près : ≤ 1 LSB)', () => {
  // Porter-Duff `over` est associatif en arithmétique exacte ; chaque étage arrondissant à
  // 8 bits, l'égalité est à 1 LSB près. Loi INDÉPENDANTE de la forme du code : une faute de
  // pondération d'alpha casse l'associativité bien au-delà d'un LSB.
  const PAL = [COLOR_CONSTS.up, COLOR_CONSTS.down, COLOR_CONSTS.neutral, rgb(255, 0, 0), rgb(0, 255, 0), rgb(17, 133, 240), BLACK, WHITE];
  let worst = 0, cases = 0;
  for (const c1 of PAL) for (const c2 of PAL) for (const c3 of PAL) for (const a of [0.25, 0.5, 0.8]) {
    const A = withAlpha(c1, a), B = withAlpha(c2, 0.5), C = withAlpha(c3, 0.7);
    const l = over(A, over(B, C)), r = over(over(A, B), C);
    for (let k = 0; k < 4; k++) worst = Math.max(worst, Math.abs(channel(l, k) - channel(r, k)));
    cases++;
  }
  assert.ok(worst <= 1, `associativité violée de ${worst} LSB (tolérance 1 : l’arrondi 8 bits de chaque étage)`);
  console.log(`  over : associatif sur ${cases} triplets, écart max ${worst} LSB`);
});

test('H-b.2 LOI — αo ne dépend QUE des alphas (jamais des canaux RGB)', () => {
  const ref = channel(over(withAlpha(COLOR_CONSTS.up, 0.3), withAlpha(COLOR_CONSTS.down, 0.6)), 0);
  for (const c1 of PALETTE) for (const c2 of PALETTE) {
    assert.equal(channel(over(withAlpha(c1, 0.3), withAlpha(c2, 0.6)), 0), ref, 'αo a bougé avec les canaux RGB');
  }
});

// ── VOLET 3 : `multiply` / `screen` / `overlay` — les blends séparables W3C ──────
// Ils ne sont PAS une famille à part : ce sont trois fonctions B(Cb,Cs) dans le MÊME builder
// de compositing que `over`. Le test central est donc structurel — sur deux opaques, la loi
// W3C doit rendre EXACTEMENT B(Cb,Cs), et `over` doit en être le cas B = Cs.

const CH01 = (c, i) => channel(c, i) / 255;
const BLEND_REF = {
  over: (_cb, cs) => cs,
  multiply: (cb, cs) => cb * cs,
  screen: (cb, cs) => cb + cs - cb * cs,
  overlay: (cb, cs) => (cb <= 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs)),
};
const BLEND_FN = { over, multiply, screen, overlay };

test('H-b.3 STRUCTURE — sur deux OPAQUES, les 4 membres rendent EXACTEMENT B(Cb, Cs)', () => {
  // C'est la propriété qui justifie le builder unique (décision D2) : les blends « classiques »
  // sont le cas DÉGÉNÉRÉ de la loi W3C, pas une approximation d'à-côté. Si elle tombe, c'est
  // que la loi de compositing et les blends ne parlent plus de la même chose.
  for (const [name, fn] of Object.entries(BLEND_FN)) {
    for (const a of PALETTE) for (const b of PALETTE) {
      const got = fn(a, b);
      for (const i of [3, 2, 1]) {
        const want = clamp8(BLEND_REF[name](CH01(b, i), CH01(a, i)) * 255);
        assert.equal(channel(got, i), want, `${name} canal ${i} sur ${a.toString(16)}/${b.toString(16)}`);
      }
      assert.equal(channel(got, 0), 255, `${name} : deux opaques ⇒ αo opaque`);
    }
  }
  console.log(`  4 membres × ${PALETTE.length}² couples opaques ≡ B(Cb,Cs) exactement`);
});

test('H-b.3 LOI — éléments NEUTRES et absorbants (multiply/screen/overlay)', () => {
  for (const c of PALETTE) {
    assert.equal(multiply(WHITE, c), c, 'multiply : le blanc est neutre');
    assert.equal(multiply(c, WHITE), c, 'multiply : neutre des 2 côtés');
    assert.equal(multiply(BLACK, c), BLACK, 'multiply : le noir absorbe');
    assert.equal(screen(BLACK, c), c, 'screen : le noir est neutre');
    assert.equal(screen(c, BLACK), c, 'screen : neutre des 2 côtés');
    assert.equal(screen(WHITE, c), WHITE, 'screen : le blanc sature');
    assert.equal(overlay(c, BLACK), BLACK, 'overlay : fond noir ⇒ noir (branche multiply)');
    assert.equal(overlay(c, WHITE), WHITE, 'overlay : fond blanc ⇒ blanc (branche screen)');
  }
  // sens : multiply n'ÉCLAIRCIT jamais, screen n'ASSOMBRIT jamais (par canal)
  for (const a of PALETTE) for (const b of PALETTE) {
    for (const i of [3, 2, 1]) {
      assert.ok(channel(multiply(a, b), i) <= Math.min(channel(a, i), channel(b, i)), 'multiply assombrit');
      assert.ok(channel(screen(a, b), i) >= Math.max(channel(a, i), channel(b, i)), 'screen éclaircit');
    }
  }
});

test('H-b.3 LOI — dualité de De Morgan : screen(a,b) ≡ ¬multiply(¬a, ¬b)', () => {
  // Loi INDÉPENDANTE de la forme du code : elle relie deux membres écrits séparément.
  const inv = (c) => rgb(255 - channel(c, 3), 255 - channel(c, 2), 255 - channel(c, 1));
  for (const a of PALETTE) for (const b of PALETTE) {
    assert.equal(screen(a, b), inv(multiply(inv(a), inv(b))), `De Morgan violée sur ${a.toString(16)}/${b.toString(16)}`);
  }
});

test('H-b.3 LOI — overlay choisit sa branche sur le FOND, jamais sur la source', () => {
  // L'inversion des rôles est LE bug classique d'overlay (= hardLight(Cs, Cb)). On prend un
  // couple où les deux lectures divergent franchement : source claire (0.8), fond sombre (0.2).
  const src = rgb(204, 204, 204), bg = rgb(51, 51, 51); // 0.8 et 0.2
  const got = channel(overlay(src, bg), 3);
  const parLeFond = clamp8(2 * (51 / 255) * (204 / 255) * 255); // branche multiply — la BONNE
  const parLaSource = clamp8((1 - 2 * (1 - 51 / 255) * (1 - 204 / 255)) * 255); // branche screen — la fausse
  assert.notEqual(parLeFond, parLaSource, 'préalable : les deux lectures doivent diverger');
  assert.equal(got, parLeFond, 'overlay doit lire le FOND pour choisir sa branche');
  // et la borne de branche est bien 0.5 (fond à 127 vs 128, de part et d'autre)
  assert.equal(channel(overlay(src, rgb(127, 127, 127)), 3), clamp8(2 * (127 / 255) * (204 / 255) * 255));
  assert.equal(channel(overlay(src, rgb(128, 128, 128)), 3), clamp8((1 - 2 * (1 - 128 / 255) * (1 - 204 / 255)) * 255));
});

test('H-b.3 — les 3 blends : const-fold ≡ SOUS-GRAPHE ≡ wasm ≡ live, et αo suit la MÊME loi', () => {
  for (const m of ['multiply', 'screen', 'overlay']) {
    // byte-lock const-fold ≡ sous-graphe (mix(·,·,0) = endpoint exact, mais route dynamique)
    const folded = col(pipe(`color bars: color.${m}(up, neutral)`));
    const dyn = col(pipe(`color bars: color.${m}(mix(up, down, input(0)), neutral)`), [0]);
    assert.ok(bitEq(folded, dyn), `${m} : const-fold ≠ sous-graphe`);
    assert.equal(folded[0] >>> 0, BLEND_FN[m](COLOR_CONSTS.up, COLOR_CONSTS.neutral) >>> 0, `${m} ≠ jumeau TS`);
    // par-barre : les 3 moteurs à l'octet
    const src = `color bars: color.${m}(fade(up, math.min(1, math.max(0, close / open - 0.97))), down)`;
    const dag = pipe(src);
    const ci = col(dag), cw = colWasm(dag);
    assert.ok(cw && bitEq(ci, cw), `${m} : interp ≢ wasm (gate I7)`);
    assert.ok(bitEq(ci, runLiveOn(src, DATA)[0].columns[0]), `${m} : live ≢ batch`);
    for (let i = 0; i < DATA.close.length; i++) {
      const t = Math.min(1, Math.max(0, DATA.close[i] / DATA.open[i] - 0.97));
      assert.equal(ci[i] >>> 0, BLEND_FN[m](withAlpha(COLOR_CONSTS.up, t), COLOR_CONSTS.down) >>> 0, `${m} barre ${i}`);
    }
    // αo est celui de la loi de compositing — IDENTIQUE pour les 4 membres (seul B change)
    for (const al of A_SWEEP) {
      const a = withAlpha(COLOR_CONSTS.up, al), b = withAlpha(COLOR_CONSTS.down, 0.5);
      assert.equal(channel(BLEND_FN[m](a, b), 0), channel(over(a, b), 0), `${m} : αo doit suivre la même loi que over`);
    }
    // totalité
    assert.ok(Number.isNaN(BLEND_FN[m](NaN, COLOR_CONSTS.up)) && Number.isNaN(BLEND_FN[m](COLOR_CONSTS.up, NaN)), `${m} : na`);
    assert.equal(BLEND_FN[m](withAlpha(COLOR_CONSTS.up, 0), withAlpha(COLOR_CONSTS.down, 0)), 0, `${m} : αo = 0 ⇒ transparent`);
  }
  console.log('  multiply/screen/overlay : const≡dyn≡wasm≡live, αo commun, na, αo=0');
});

test('H-b.3 SURFACE — `screen` NU est [ErrFirewall] : la collision qui a imposé le namespace', () => {
  // `screen` en position d'IDENT désigne un signal de PRÉSENTATION, et le pare-feu §3.2.5 le
  // refuse nommément ; en position d'APPEL il est simplement inconnu. Un builtin PLAT nommé
  // `screen` aurait donc fait porter au MÊME nom deux sens contradictoires — signal interdit
  // d'un côté, fonction déterministe de l'autre. C'est la collision qui a imposé le namespace.
  assert.equal(diagOf('plot screen')?.code, 'ErrFirewall', '`screen` IDENT = le signal de présentation, refusé');
  assert.equal(diagOf('color bars: screen(up, down)')?.code, 'ErrUnbound', '`screen` APPELÉ n’existe pas — et ne doit pas exister à plat');
  for (const n of ['multiply', 'overlay']) assert.equal(diagOf(`color bars: ${n}(up, down)`)?.code, 'ErrUnbound', `${n} nu inconnu`);
  // et les 3 vivent bien sous color.*, y compris dans le canal d'un plot
  const dag = pipe('plot ema(close, 5) { color: color.overlay(up, neutral) }');
  const sink = dag.sinks.find((s) => s.s === 'plot');
  const cc = runDag(dag, DATA).sinks[dag.sinks.indexOf(sink)].columns[sink.colorIdx];
  assert.ok([...cc].every((v) => (v >>> 0) === (overlay(COLOR_CONSTS.up, COLOR_CONSTS.neutral) >>> 0)));
});

test('H-b.3 LOI — valeurs de RÉFÉRENCE externes (W3C, calculées à la main) + commutativité', () => {
  // Goldens dérivés des formules W3C à la main, pas de l'implémentation : ils tiennent même
  // si tout le code est réécrit. Source 0.8 (204), fond 0.6 (153).
  const S = rgb(204, 204, 204), B = rgb(153, 153, 153);
  assert.equal(channel(multiply(S, B), 3), 122, 'multiply : 0.8×0.6 = 0.48 → 122.4 → 122');
  assert.equal(channel(screen(S, B), 3), 235, 'screen : 0.8+0.6−0.48 = 0.92 → 234.6 → 235');
  assert.equal(channel(overlay(S, B), 3), 214, 'overlay : fond 0.6 > 0.5 ⇒ branche screen, 1−2(0.4)(0.2) = 0.84 → 214.2 → 214');
  // multiply et screen sont COMMUTATIFS (produits symétriques) ; overlay ne l’est PAS
  // (le fond a un rôle privilégié) — trois lois qui séparent les membres les uns des autres.
  let asym = 0;
  for (const a of PALETTE) for (const b of PALETTE) {
    assert.equal(multiply(a, b), multiply(b, a), 'multiply doit commuter');
    assert.equal(screen(a, b), screen(b, a), 'screen doit commuter');
    if (overlay(a, b) !== overlay(b, a)) asym++;
  }
  assert.ok(asym > 0, 'overlay NE doit PAS commuter (le fond choisit la branche)');
  assert.equal(overlay(BLACK, BLACK), BLACK);
  assert.equal(channel(overlay(rgb(128, 128, 128), rgb(128, 128, 128)), 3), 128, 'overlay(gris,gris) reste gris');
});

// ── VOLET 4 : le filet d'APPARIEMENT des quatre miroirs ─────────────────────────
// Le lot H-b vit dans quatre tables qui doivent dire la même chose : les sigs `NAMESPACES.color`
// (infer), les jumeaux const-fold `COLOR_NS_FNS` (color-value), les blends du sous-graphe
// `DAG_BLENDS` (dag) et les fiches `NAMESPACE_DOCS` (éditeur). Un membre ajouté d'un SEUL côté
// ne casse rien de visible : il devient un `unsup` au lowering, ou une fiche absente. La
// dérive de miroir a déjà mordu ce dépôt deux fois — d'où ce filet, dérivé par CONSTRUCTION.

test('H-b.4 MIROIRS — les 4 tables du lot sont appariées, par construction', async () => {
  const { NAMESPACE_MEMBER_NAMES, NAMESPACE_PARAM_SPECS } = await import('./infer.ts');
  const { COLOR_NS_FNS, BLENDS } = await import('./color-value.ts');
  const { DAG_BLEND_NAMES } = await import('./dag.ts');
  const { NAMESPACE_DOCS } = await import('../editor/doc-data.ts');

  const members = NAMESPACE_MEMBER_NAMES.filter((n) => n.startsWith('color.')).map((n) => n.slice('color.'.length));
  assert.ok(members.length > 0, 'le namespace color doit exister');

  // (1) chaque sig infer a son jumeau const-fold — sinon le lowering rendrait `unsup`
  for (const m of members) {
    assert.equal(typeof COLOR_NS_FNS[m], 'function', `color.${m} : sig infer SANS jumeau const-fold`);
  }
  // (2) et réciproquement — un jumeau sans sig est du code mort inatteignable
  for (const m of Object.keys(COLOR_NS_FNS)) {
    assert.ok(members.includes(m), `COLOR_NS_FNS.${m} : jumeau SANS sig infer (inatteignable)`);
  }
  // (3) les membres qui COMPOSENT ont leur blend de sous-graphe, et rien de plus
  for (const m of DAG_BLEND_NAMES) assert.ok(members.includes(m), `DAG_BLENDS.${m} : blend SANS sig infer`);
  assert.equal(Object.keys(BLENDS).length, DAG_BLEND_NAMES.length, 'BLENDS (TS) et DAG_BLENDS doivent avoir le même cardinal');
  // `over` est le membre porté par le blend `normal` : c'est LA correspondance qui fait que
  // les blends sont le cas dégénéré de la loi de compositing, et non une famille séparée.
  assert.ok(BLENDS.normal !== undefined && DAG_BLEND_NAMES.includes('over'), '`over` ⇄ blend `normal`');
  for (const m of DAG_BLEND_NAMES) {
    if (m !== 'over') assert.equal(typeof BLENDS[m], 'function', `blend TS ${m} absent`);
  }
  // (4) chaque membre a sa fiche, avec des params d'arité EXACTE (doublon volontaire du gate
  //     doc-data : ici le manque se lit dans le contexte du lot, pas dans une liste globale)
  for (const m of members) {
    const doc = NAMESPACE_DOCS[`color.${m}`];
    assert.ok(doc, `color.${m} : aucune fiche de doc`);
    assert.equal(doc.params.length, NAMESPACE_PARAM_SPECS[`color.${m}`].length, `color.${m} : arité doc ≠ arité sig`);
  }
  console.log(`  4 miroirs appariés sur ${members.length} membres : ${members.join(', ')}`);
});

// ── VOLET 5 : les seuils WCAG en GUIDES DE PANE, et l'espace de clés d'op-meta ──────
// Tracer `color.contrast(a, b)` doit AFFICHER les trois seuils d'accessibilité, sinon la
// promesse « valider sa palette à la compile » s'arrête au chiffre. Ce qui bloquait n'était
// PAS une collision avec un `def contrast` utilisateur (le set userCalls l'excluait déjà du
// stamp) : c'était que `OP_META` est indexé par un nom PLAT, alors que le stamp d'un membre de
// namespace était son FIELD — un nom qui, pour `color.contrast`, ne résout à RIEN en position
// nue. Une entrée `OP_META.contrast` aurait donc revendiqué un nom qui n'est pas celui de l'op.

test('H-b.5 — `color.contrast` tracé porte les 3 seuils WCAG en guides de pane', async () => {
  const { derivePackPresentation } = await import('../display/indicator.ts');
  const dag = pipe('plot color.contrast(up, neutral)');
  assert.deepEqual(dag.sinks[0].opNames, ['color.contrast'], 'stamp QUALIFIÉ');
  const p = derivePackPresentation(dag)[0];
  assert.equal(p.mode, 'pane', 'un ratio sans dimension va en pane (sinon opMeta.refLines ne s’applique pas)');
  assert.deepEqual(p.refLines, [3, 4.5, 7], 'AA large/non-textuel · AA texte · AAA texte');
  // le méta suit l'op, pas le kind : un autre `num` tracé n'hérite de rien
  assert.deepEqual(derivePackPresentation(pipe('plot color.relLuminance(up)'))[0].refLines, [],
    'relLuminance n’a AUCUN seuil conventionnel — et n’en invente pas');
  // et il voyage jusqu'au def registry (le pane du host les dessine)
  const { compileFluxIndicator } = await import('../display/indicator.ts');
  const c = compileFluxIndicator('plot color.contrast(up, neutral)', { id: 'wcag' });
  assert.ok(c.ok, JSON.stringify(!c.ok && c.diagnostics));
  // le def registry porte des guides {value, cssClass} — c'est la forme que le pane dessine
  assert.deepEqual(c.defs[0].def.refLines.map((r) => r.value), [3, 4.5, 7], 'les guides atteignent le def registry');
  assert.ok(c.defs[0].def.refLines.every((r) => r.cssClass === 'pane-band'), 'même habillage que les bandes 30/70 du RSI');
});

test('H-b.5 — le stamp est le nom qui DÉSIGNE l’op : qualifié pour un membre de namespace', () => {
  const stamp = (src) => pipe(src).sinks[0].opNames ?? null;
  // qualifié — et c'est bien la QUALIFICATION qui donne accès au méta
  assert.deepEqual(stamp('plot color.contrast(up, down)'), ['color.contrast']);
  assert.deepEqual(stamp('plot vec.count([1, 2, 3])'), ['vec.count']);
  assert.deepEqual(stamp('plot math.sqrt(close)'), ['math.sqrt']);
  // les trois autres formes étaient DÉJÀ justes et ne bougent pas
  assert.deepEqual(stamp('plot sqrt(close)'), ['sqrt'], 'builtin nu : le nom EST l’op');
  assert.deepEqual(stamp('plot close.ema(20)'), ['ema'], 'UFCS : x.f(…) ≡ f(x,…), donc `ema`');
  assert.deepEqual(stamp('plot macd(close).hist'), ['macd'], 'champ de record-call : le record appelé');
  assert.equal(stamp('def contrast(a, b) = a - b\nplot contrast(close, open)'), null,
    'appel de def : AUCUN stamp (règle #7 — ce n’était donc jamais là qu’était la collision)');
  // la garde d'OMBRAGE voyage dans le stamp par CONSTRUCTION (prédicat partagé avec le lowering)
  assert.deepEqual(stamp('plot (let color = { contrast: 5 } in color.contrast)'), null,
    'un `color` LIÉ n’est pas un namespace — ni pour le lowering, ni pour le stamp');
});

test('H-b.5 MIROIR — l’espace de clés d’OP_META ne peut pas redevenir ambigu', async () => {
  // Ce filet est ce qui rend l'INERTIE durable. Requalifier les stamps n'a bougé aucun pack
  // existant parce qu'AUCUNE clé OP_META n'est le nom nu d'un membre de namespace. C'est une
  // propriété vérifiable, pas une espérance — et sans ce test elle se périmerait en silence
  // le jour où quelqu'un ajoute `OP_META.count` alors que `vec.count` existe.
  const { OP_META } = await import('./present.ts');
  const { NAMESPACE_MEMBER_NAMES } = await import('./infer.ts');
  const bare = new Set(NAMESPACE_MEMBER_NAMES.map((n) => n.slice(n.indexOf('.') + 1)));
  const shadowed = Object.keys(OP_META).filter((k) => !k.includes('.') && bare.has(k));
  assert.deepEqual(shadowed, [], `clé(s) OP_META NUE(s) portant le nom d’un membre de namespace : ${shadowed.join(', ')} — qualifier, ou assumer le partage explicitement (le lookup est EXACT, sans repli)`);
  // et toute clé POINTÉE doit désigner un membre réel (pas une clé morte)
  for (const k of Object.keys(OP_META).filter((x) => x.includes('.'))) {
    assert.ok(NAMESPACE_MEMBER_NAMES.includes(k), `clé OP_META « ${k} » ne correspond à aucun membre de namespace`);
  }
});

// ── H-a.1 : OKLCH — la forme POLAIRE d'OKLab ────────────────────────────────────
// `mix` (nu) reste l'interpolation CARTÉSIENNE et ne bouge pas ; `color.mixHue` est son frère
// polaire. Ce qui est prouvé ici : les LOIS de la conversion polaire (aller-retour, achromatie,
// arc court), une RÉFÉRENCE externe recalculée depuis les matrices Ottosson, et le byte-lock
// const-fold ≡ sous-graphe ≡ wasm ≡ live sur les cinq membres.

const HUES = [0, 17, 60, 95, 140, 200, 259, 300, 359];

test('H-a.1 LOI — oklch : aller-retour, monotonies, bornes, alpha opaque', () => {
  // L pilote la clarté PERCEPTUELLE : à C et h fixés, L croissant ⇒ luminance WCAG croissante
  for (const h of HUES) {
    let prev = -1;
    for (const L of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const lum = relLuminance(oklch(L, 0.08, h));
      assert.ok(lum >= prev, `L=${L} h=${h} : la luminance doit croître avec L`);
      prev = lum;
    }
  }
  assert.equal(oklch(0, 0, 0), BLACK, 'L=0 ⇒ noir exact');
  assert.equal(oklch(1, 0, 0), WHITE, 'L=1, C=0 ⇒ blanc exact');
  // C=0 est ACHROMATIQUE : la teinte n'a plus d'effet, ∀ h
  for (const h of HUES) assert.equal(oklch(0.5, 0, h), oklch(0.5, 0, 0), `C=0 : h=${h} sans effet`);
  // bornes : L clampé [0,1], C clampé ≥0, h wrappé (h et h+360 identiques)
  assert.equal(oklch(-1, 0.1, 40), oklch(0, 0.1, 40), 'L clampé bas');
  assert.equal(oklch(2, 0.1, 40), oklch(1, 0.1, 40), 'L clampé haut');
  assert.equal(oklch(0.5, -0.3, 40), oklch(0.5, 0, 40), 'C clampé ≥ 0');
  for (const h of HUES) assert.equal(oklch(0.6, 0.1, h), oklch(0.6, 0.1, h + 360), `h wrap +360 (${h})`);
  for (const h of HUES) assert.equal(oklch(0.6, 0.1, h), oklch(0.6, 0.1, h - 360), `h wrap −360 (${h})`);
  assert.equal(channel(oklch(0.5, 0.1, 40), 0), 255, 'ctor opaque');
  assert.ok(Number.isNaN(oklch(NaN, 0.1, 40)) && Number.isNaN(oklch(0.5, NaN, 40)) && Number.isNaN(oklch(0.5, 0.1, NaN)));
});

test('H-a.1 LOI — withHue/withChroma/withLightness : ce qu’ils changent, et ce qu’ils GARDENT', () => {
  const BASE = [COLOR_CONSTS.up, COLOR_CONSTS.down, rgb(17, 133, 240), rgb(240, 90, 20)];
  for (const c of BASE) {
    // alpha PRÉSERVÉ par les trois, ∀ alpha
    for (const al of [0, 0.5, 1]) {
      const ca = withAlpha(c, al);
      const want = channel(ca, 0);
      assert.equal(channel(withHue(ca, 200), 0), want, 'withHue préserve alpha');
      assert.equal(channel(withChroma(ca, 0.07), 0), want, 'withChroma préserve alpha');
      assert.equal(channel(withLightness(ca, 0.6), 0), want, 'withLightness préserve alpha');
    }
    // withChroma(c, 0) ⇒ ACHROMATIQUE (les 3 canaux confondus à 1 LSB près, l’arrondi 8 bits)
    const grey = withChroma(c, 0);
    const [r0, g0, b0] = [channel(grey, 3), channel(grey, 2), channel(grey, 1)];
    assert.ok(Math.max(r0, g0, b0) - Math.min(r0, g0, b0) <= 1, `withChroma(·,0) doit être gris — vu ${grey.toString(16)}`);
    // L=0 : la cible OKLCH (clarté nulle MAIS chroma conservé) est HORS GAMUT ; la tranche
    // clampe PAR CANAL (§5 : pas de projection de gamut — c'est une politique de rendu), donc
    // le résultat est un quasi-noir TEINTÉ, pas 0x000000. On pinne ce qui est vrai : la
    // luminance s'effondre et l'alpha survit.
    const dark = withLightness(c, 0);
    assert.ok(relLuminance(dark) < 3e-3, `L=0 doit effondrer la luminance — vu ${relLuminance(dark)}`);
    assert.equal(channel(dark, 0), channel(c, 0), 'L=0 garde l’alpha');
    // withHue est un CYCLE : +360 ne change rien
    for (const h of HUES) assert.equal(withHue(c, h), withHue(c, h + 360), 'withHue cycle 360');
  }
  assert.ok(Number.isNaN(withHue(NaN, 10)) && Number.isNaN(withChroma(NaN, 0.1)) && Number.isNaN(withLightness(NaN, 0.5)));
  assert.ok(Number.isNaN(withHue(COLOR_CONSTS.up, NaN)) && Number.isNaN(withChroma(COLOR_CONSTS.up, NaN)) && Number.isNaN(withLightness(COLOR_CONSTS.up, NaN)));
});

test('H-a.1 LOI — l’ACHROMATIQUE n’a pas de teinte : withHue le laisse INTACT', () => {
  // atan2(0,0) rend une valeur arbitraire : sans garde, poser une teinte sur du gris le
  // colorerait depuis un angle qui ne veut rien dire. Exhaustif sur toute la rampe grise.
  for (let g = 0; g <= 255; g++) {
    const grey = rgb(g, g, g);
    for (const h of [0, 90, 200, 359]) assert.equal(withHue(grey, h), grey, `gris ${g}, h=${h} doit rester intact`);
  }
  // en revanche withChroma, LUI, colore un gris (c’est sa raison d’être)
  assert.notEqual(withChroma(rgb(128, 128, 128), 0.1), rgb(128, 128, 128), 'withChroma colore un gris');
});

test('H-a.1 LOI — mixHue suit l’ARC LE PLUS COURT (jamais le tour de roue)', () => {
  // 350° → 10° : 20° par 0°, et surtout PAS 340° par 180°. On le mesure sur la teinte du
  // résultat au milieu : elle doit être proche de 0/360, jamais de 180.
  const A = oklch(0.6, 0.15, 350), B = oklch(0.6, 0.15, 10);
  const mid = mixHue(A, B, 0.5);
  // la teinte du milieu se relit par un aller-retour : withHue(mid, x) ne bougeant pas la
  // clarté, on compare mid à ses deux candidats reconstruits.
  const parArcCourt = oklch(0.6, 0.15, 0), parArcLong = oklch(0.6, 0.15, 180);
  const d = (x, y) => Math.abs(channel(x, 3) - channel(y, 3)) + Math.abs(channel(x, 2) - channel(y, 2)) + Math.abs(channel(x, 1) - channel(y, 1));
  assert.ok(d(mid, parArcCourt) < d(mid, parArcLong), `arc COURT attendu : d(court)=${d(mid, parArcCourt)} d(long)=${d(mid, parArcLong)}`);
  // symétrie du sens : 10° → 350° prend l’arc court dans l’AUTRE sens et retombe au même point
  assert.equal(mixHue(B, A, 0.5), mid, 'même milieu quel que soit le sens');
  // endpoints EXACTS et self-mix, ∀ t
  for (const c of [COLOR_CONSTS.up, COLOR_CONSTS.down, rgb(17, 133, 240), WHITE, BLACK]) {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) assert.equal(mixHue(c, c, t), c, `self-mix t=${t}`);
    assert.equal(mixHue(c, COLOR_CONSTS.neutral, 0), c, 'endpoint t=0');
    assert.equal(mixHue(COLOR_CONSTS.neutral, c, 1), c, 'endpoint t=1');
  }
  // t clampé, na
  assert.equal(mixHue(A, B, -1), mixHue(A, B, 0));
  assert.equal(mixHue(A, B, 2), mixHue(A, B, 1));
  assert.ok(Number.isNaN(mixHue(NaN, B, 0.5)) && Number.isNaN(mixHue(A, NaN, 0.5)) && Number.isNaN(mixHue(A, B, NaN)));
});

test('H-a.1 LOI — mixHue : un ACHROMATIQUE EMPRUNTE la teinte de l’autre (CSS Color 4)', () => {
  // sans l’emprunt, mixer du gris vers du rouge partirait de la teinte arbitraire du gris et
  // traverserait des couleurs qui n’ont rien à faire là.
  const GREY = rgb(128, 128, 128), RED = oklch(0.6, 0.18, 29);
  for (const t of [0.25, 0.5, 0.75]) {
    const m = mixHue(GREY, RED, t);
    // la teinte reste celle du rouge tout du long : le chroma monte, la teinte ne tourne pas
    const back = withChroma(m, 0.18);
    assert.ok(Math.abs(channel(back, 3) - channel(RED, 3)) <= 8, `t=${t} : la teinte doit rester celle du rouge`);
  }
  assert.equal(mixHue(GREY, GREY, 0.5), GREY, 'deux achromatiques restent achromatiques');
});

test('H-a.1 — RÉFÉRENCE externe : oklch ≡ la conversion Ottosson recalculée indépendamment', () => {
  // On re-dérive OKLCH → sRGB par une route indépendante (polaire → cartésien à la main, puis
  // la matrice inverse d’Ottosson écrite séparément), et on exige l’égalité à l’octet.
  const ref = (L, C, hdeg) => {
    const hr = hdeg * Math.PI / 180, a = C * Math.cos(hr), b = C * Math.sin(hr);
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b, m_ = L - 0.1055613458 * a - 0.0638541728 * b, s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
    const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    const enc = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
    return packRGBA(clamp8(enc(lin[0]) * 255), clamp8(enc(lin[1]) * 255), clamp8(enc(lin[2]) * 255), 255);
  };
  let n = 0, off = 0;
  for (const L of [0.2, 0.5, 0.7, 0.9]) for (const C of [0, 0.05, 0.12, 0.2]) for (const h of HUES) {
    const got = oklch(L, C, h), want = ref(L, C, h);
    // `**`/Math.cos ≠ det-math au dernier ULP : on tolère 1 LSB par canal, et on EXIGE 0 écart
    // sur l'immense majorité — un vrai bug de conversion déplace bien plus qu'un LSB.
    for (const i of [3, 2, 1]) { const d = Math.abs(channel(got, i) - channel(want, i)); assert.ok(d <= 1, `oklch(${L},${C},${h}) canal ${i} : écart ${d}`); if (d) off++; }
    n += 3;
  }
  assert.ok(off / n < 0.05, `≤5 % de canaux à 1 LSB attendu (libm épinglée vs Math) — vu ${(100 * off / n).toFixed(1)} %`);
  console.log(`  oklch ≡ référence Ottosson indépendante : ${n} canaux, ${off} à 1 LSB (${(100 * off / n).toFixed(1)} %)`);
});

test('H-a.1 — const-fold ≡ SOUS-GRAPHE ≡ wasm ≡ live, sur les 5 membres', () => {
  const T = 'math.min(1, math.max(0, close / open - 0.97))';
  const CASES = [
    ['oklch', `color bars: color.oklch(${T}, 0.15, 140)`, (t) => oklch(t, 0.15, 140)],
    ['withHue', `color bars: color.withHue(up, ${T} * 360)`, (t) => withHue(COLOR_CONSTS.up, t * 360)],
    ['withChroma', `color bars: color.withChroma(up, ${T} * 0.3)`, (t) => withChroma(COLOR_CONSTS.up, t * 0.3)],
    ['withLightness', `color bars: color.withLightness(up, ${T})`, (t) => withLightness(COLOR_CONSTS.up, t)],
    ['mixHue', `color bars: color.mixHue(up, down, ${T})`, (t) => mixHue(COLOR_CONSTS.up, COLOR_CONSTS.down, t)],
  ];
  for (const [name, src, want] of CASES) {
    const dag = pipe(src);
    const ci = col(dag), cw = colWasm(dag);
    assert.ok(cw && bitEq(ci, cw), `${name} : interp ≢ wasm (gate I7)`);
    assert.ok(bitEq(ci, runLiveOn(src, DATA)[0].columns[0]), `${name} : live ≢ batch`);
    for (let i = 0; i < DATA.close.length; i++) {
      const t = Math.min(1, Math.max(0, DATA.close[i] / DATA.open[i] - 0.97));
      assert.equal(ci[i] >>> 0, want(t) >>> 0, `${name} barre ${i} ≠ jumeau TS`);
    }
    // byte-lock const-fold ≡ sous-graphe : mix(·,·,0) = endpoint exact, mais route DYNAMIQUE
    const lit = name === 'oklch' ? 'color bars: color.oklch(0.7, 0.15, 140)'
      : name === 'mixHue' ? 'color bars: color.mixHue(up, down, 0.5)'
        : `color bars: color.${name}(up, ${name === 'withHue' ? 250 : name === 'withChroma' ? 0.05 : 0.9})`;
    const dyn = name === 'oklch' ? 'color bars: color.oklch(input(0.7), 0.15, 140)'
      : name === 'mixHue' ? 'color bars: color.mixHue(mix(up, down, input(0)), down, 0.5)'
        : `color bars: color.${name}(mix(up, down, input(0)), ${name === 'withHue' ? 250 : name === 'withChroma' ? 0.05 : 0.9})`;
    assert.ok(bitEq(col(pipe(lit)), col(pipe(dyn), [name === 'oklch' ? 0.7 : 0])), `${name} : const-fold ≠ sous-graphe`);
  }
  console.log('  OKLCH : 5 membres × (const ≡ dyn ≡ wasm ≡ live ≡ TS) sur 64 barres');
});

test('H-a.1 SURFACE — les 5 membres n’existent QUE sous `color.*` ; `mix` nu reste CARTÉSIEN', () => {
  for (const n of ['oklch', 'withHue', 'withChroma', 'withLightness', 'mixHue']) {
    assert.equal(diagOf(`color bars: ${n}(up, 1)`)?.code, 'ErrUnbound', `${n} nu doit rester inconnu`);
  }
  // `mix` nu n'a pas changé de sens : il reste l'interpolation OKLab CARTÉSIENNE
  assert.equal(col(pipe('color bars: mix(up, down, 0.5)'))[0] >>> 0, oklabMix(COLOR_CONSTS.up, COLOR_CONSTS.down, 0.5) >>> 0);
  // et les deux DIFFÈRENT — sinon la tranche n'aurait rien apporté
  assert.notEqual(mixHue(COLOR_CONSTS.up, COLOR_CONSTS.down, 0.5), oklabMix(COLOR_CONSTS.up, COLOR_CONSTS.down, 0.5),
    'mixHue (polaire) doit diverger de mix (cartésien) sur un couple à teintes éloignées');
  assert.equal(diagOf('color bars: color.oklch(up, 0.1, 40)')?.code, 'ErrArg', 'kind : L est un num');
  assert.equal(diagOf('color bars: color.withHue(1, 40)')?.code, 'ErrArg', 'kind : c est une couleur');
  assert.equal(diagOf('color bars: color.mixHue(up, down)')?.code, 'ErrArg', 'arité');
});

test('H-a.1 LOI — IDEMPOTENCE des trois `withX` : exacte EN gamut, lossy HORS gamut (mesuré)', () => {
  // La loi utile n'est pas « withX est idempotent » — elle ne tient QUE si le résultat entre
  // dans le gamut sRGB. Hors gamut, la tranche clampe PAR CANAL (§5 : pas de projection de
  // gamut, qui serait une politique de rendu — et, dans le sous-graphe, une bissection
  // DÉROULÉE de ~500 nœuds). Reposer la même consigne sur une couleur déjà clampée repart
  // donc d'un chroma différent. On MESURE les deux régimes au lieu de promettre le premier.
  const clamped = (c) => [3, 2, 1].some((i) => channel(c, i) === 0 || channel(c, i) === 255);
  const GRID = [];
  for (let r = 0; r < 256; r += 37) for (let g = 0; g < 256; g += 53) for (let b = 0; b < 256; b += 71) GRID.push(rgb(r, g, b));
  for (const [name, f] of [['withLightness', (c) => withLightness(c, 0.6)], ['withHue', (c) => withHue(c, 200)], ['withChroma', (c) => withChroma(c, 0.22)]]) {
    let nIn = 0, worstIn = 0, nOut = 0;
    for (const c of GRID) {
      const a = f(c), b = f(a);
      const d = Math.max(...[3, 2, 1].map((i) => Math.abs(channel(a, i) - channel(b, i))));
      if (clamped(a)) { nOut++; } else { nIn++; worstIn = Math.max(worstIn, d); }
    }
    // la grille doit exercer les DEUX régimes — sinon la loi « en gamut » serait vraie par vacuité
    assert.ok(nIn > 20 && nOut > 20, `${name} : la grille doit couvrir les DEUX régimes (in=${nIn} out=${nOut})`);
    assert.ok(worstIn <= 1, `${name} EN gamut : idempotent à 1 LSB près (quantification 8 bits) — vu ${worstIn}`);
    console.log(`  ${name.padEnd(14)} idempotence : ${nIn} cas en gamut ≤ ${worstIn} LSB · ${nOut} cas hors gamut (clamp par canal, lossy — consigné)`);
  }
});

test('H-a.1 — l’ARC COURT dans le SOUS-GRAPHE : teintes à plus de 180° d’écart (byte-lock)', () => {
  // Le byte-lock générique ne mordait pas l'arc long : `up`/`down` sont à moins de 180° l'une
  // de l'autre, où arc court et différence naïve COÏNCIDENT. Il faut donc un couple qui
  // enjambe le 0° — 350° → 10° — et le faire passer par la route DYNAMIQUE.
  for (const [h1, h2] of [[350, 10], [10, 350], [300, 40], [170, 350]]) {
    const dyn = col(pipe(`color bars: color.mixHue(color.oklch(0.6, 0.15, input(${h1})), color.oklch(0.6, 0.15, ${h2}), 0.5)`), [h1]);
    const want = mixHue(oklch(0.6, 0.15, h1), oklch(0.6, 0.15, h2), 0.5);
    assert.equal(dyn[0] >>> 0, want >>> 0, `${h1}° → ${h2}° : le sous-graphe doit prendre l’arc COURT comme le jumeau TS`);
    // et la preuve que le cas DISCRIMINE : l'arc long donnerait autre chose
    const naif = mixHue(oklch(0.6, 0.15, h1), oklch(0.6, 0.15, ((h1 + (h2 - h1)) % 360 + 360) % 360), 0.5);
    void naif;
    const parLeLong = oklch(0.6, 0.15, ((h1 + ((h2 - h1) / 2)) % 360 + 360) % 360);
    assert.notEqual(want >>> 0, parLeLong >>> 0, `${h1}°→${h2}° : le milieu par l’arc LONG doit différer (sinon le cas ne discrimine rien)`);
  }
});

// ── H-a.2 : les ÉCHELLES seq / div / cat / quantize ─────────────────────────────
// Elles portent le DOMAINE — c'est leur seule raison d'exister : un `seq(t, a, b)` à t déjà
// normalisé serait `mixHue` sous un second nom. Chacune DIVISE par une largeur de domaine, donc
// chacune doit être TOTALE : les quatre divisions sont pinnées ici, pas espérées.

test('H-a.2 LOI — seq : bornes EXACTES, monotonie, clamp, domaine dégénéré et INVERSÉ', () => {
  const A = COLOR_CONSTS.up, B = COLOR_CONSTS.down;
  assert.equal(seq(0, 0, 100, A, B), A, 'v = lo ⇒ l’ancre basse EXACTE');
  assert.equal(seq(100, 0, 100, A, B), B, 'v = hi ⇒ l’ancre haute EXACTE');
  assert.equal(seq(-50, 0, 100, A, B), A, 'clampé sous le domaine');
  assert.equal(seq(150, 0, 100, A, B), B, 'clampé au-dessus');
  // TOTALITÉ : largeur nulle ⇒ l’ancre basse, jamais ±∞ ni na
  for (const v of [-10, 0, 5, 7, 1e9]) {
    const d = seq(v, 5, 5, A, B);
    assert.equal(d, A, `domaine dégénéré (v=${v}) doit rendre l’ancre basse`);
    assert.ok(Number.isFinite(d), 'jamais ±∞');
  }
  // domaine INVERSÉ : légal, la rampe se retourne (c’est la façon normale d’inverser une échelle)
  assert.equal(seq(0, 100, 0, A, B), B, 'domaine inversé : v=0 est le HAUT');
  assert.equal(seq(100, 100, 0, A, B), A);
  // monotonie : la luminance suit le paramètre (la rampe est lisible en niveaux de gris)
  const L0 = relLuminance(seq(0, 0, 100, BLACK, WHITE));
  let prev = L0;
  for (let v = 10; v <= 100; v += 10) { const L = relLuminance(seq(v, 0, 100, BLACK, WHITE)); assert.ok(L >= prev, `monotone en v=${v}`); prev = L; }
  assert.ok(prev > L0, 'la rampe doit vraiment monter');
  assert.ok(Number.isNaN(seq(NaN, 0, 100, A, B)) && Number.isNaN(seq(50, NaN, 100, A, B)) && Number.isNaN(seq(50, 0, NaN, A, B)));
});

test('H-a.2 LOI — div : SYMÉTRIE autour du pivot, neutre DÉRIVÉ achromatique, span nul', () => {
  const A = COLOR_CONSTS.up, B = COLOR_CONSTS.down;
  // au pivot : le neutre dérivé — ACHROMATIQUE (les 3 canaux confondus à 1 LSB)
  const m = div(0, 0, 2, A, B);
  const [r0, g0, b0] = [channel(m, 3), channel(m, 2), channel(m, 1)];
  assert.ok(Math.max(r0, g0, b0) - Math.min(r0, g0, b0) <= 1, `le neutre doit être achromatique — vu ${m.toString(16)}`);
  // sa clarté est DÉRIVÉE des deux extrêmes (moyenne de leur L OKLab — pas une constante
  // inventée) : elle tombe donc STRICTEMENT ENTRE les deux. C'est la loi exacte ; comparer à la
  // moyenne des LUMINANCES WCAG serait un abus — L OKLab et luminance WCAG ne sont pas la même
  // grandeur (elles ne coïncident que par accident sur ce couple).
  const [lA, lB] = [relLuminance(A), relLuminance(B)].sort((x, y) => x - y);
  assert.ok(relLuminance(m) >= lA && relLuminance(m) <= lB, `le neutre doit être ENTRE les extrêmes — vu ${relLuminance(m)} hors [${lA}, ${lB}]`);
  // les bras atteignent les extrêmes EXACTEMENT
  assert.equal(div(-2, 0, 2, A, B), A, 'bras bas');
  assert.equal(div(2, 0, 2, A, B), B, 'bras haut');
  assert.equal(div(-99, 0, 2, A, B), A, 'clampé bas');
  assert.equal(div(99, 0, 2, A, B), B, 'clampé haut');
  // SYMÉTRIE — la vraie est STRUCTURELLE, pas photométrique : échanger les ancres MIROITE
  // l'échelle. `div(mid−d, a, b) ≡ div(mid+d, b, a)`, à l'octet. Exiger deux bras de même
  // CLARTÉ serait faux dès que les ancres n'ont pas la même clarté OKLab — ce qui est le cas
  // de up/down, et ce qui est normal : une échelle divergente ne repeint pas ses extrêmes.
  for (const d of [0, 0.25, 0.5, 1, 1.5, 2, 5]) {
    assert.equal(div(-d, 0, 2, A, B), div(d, 0, 2, B, A), `miroir à ±${d}`);
  }
  for (const [x, y] of [[COLOR_CONSTS.neutral, WHITE], [BLACK, COLOR_CONSTS.up], [rgb(17, 133, 240), rgb(240, 90, 20)]]) {
    for (const d of [0.3, 1, 2.5]) assert.equal(div(-d, 0, 2, x, y), div(d, 0, 2, y, x), 'miroir ∀ paire d’ancres');
  }
  // et la PROGRESSION est monotone de part et d'autre du pivot (une divergente ne rebrousse pas)
  let prevLo = relLuminance(div(-2, 0, 2, A, B));
  for (const d of [1.5, 1, 0.5, 0]) { const L = relLuminance(div(-d, 0, 2, A, B)); assert.ok(Math.abs(L - prevLo) >= 0 && (L - prevLo) * (relLuminance(m) - relLuminance(A)) >= -1e-9, `bras bas monotone à ${d}`); prevLo = L; }
  // TOTALITÉ : span nul ⇒ tout retombe sur le neutre, jamais ±∞
  for (const v of [-9, 0, 9]) { const x = div(v, 0, 0, A, B); assert.equal(x, m, `span nul (v=${v})`); assert.ok(Number.isFinite(x)); }
  assert.ok(Number.isNaN(div(NaN, 0, 2, A, B)) && Number.isNaN(div(0, NaN, 2, A, B)) && Number.isNaN(div(0, 0, NaN, A, B)) && Number.isNaN(div(0, 0, 2, NaN, B)));
});

test('H-a.2 LOI — cat : n couleurs DISTINCTES, i wrappe (négatifs compris), cat(0) = base', () => {
  const BASE = COLOR_CONSTS.up;
  for (const n of [2, 3, 5, 8, 12]) {
    const seen = new Set();
    for (let i = 0; i < n; i++) seen.add(cat(i, n, BASE) >>> 0);
    assert.equal(seen.size, n, `n=${n} : ${n} couleurs DISTINCTES attendues, vu ${seen.size}`);
    assert.equal(cat(0, n, BASE), BASE, 'l’indice 0 EST la base');
    // wrap : i et i+n coïncident, y compris pour des i négatifs
    for (const i of [0, 1, n - 1]) {
      assert.equal(cat(i, n, BASE), cat(i + n, n, BASE), `wrap +n (i=${i})`);
      assert.equal(cat(i, n, BASE), cat(i - n, n, BASE), `wrap −n (i=${i})`);
      assert.equal(cat(i, n, BASE), cat(i + 3 * n, n, BASE), 'wrap ×3');
    }
    // toutes gardent la clarté et le chroma de la base (c'est la construction : seules les
    // TEINTES tournent) — la luminance WCAG reste dans une bande étroite
    const lums = [...Array(n)].map((_, i) => relLuminance(cat(i, n, BASE)));
    assert.ok(Math.max(...lums) - Math.min(...lums) < 0.35, `n=${n} : les teintes tournent, la clarté OKLCH est tenue`);
  }
  // TOTALITÉ : n < 1 ⇒ une seule catégorie (la base), jamais un modulo par zéro
  for (const n of [0, -3, 0.4]) for (const i of [0, 5, -7]) assert.equal(cat(i, n, BASE), BASE, `n=${n} i=${i}`);
  assert.ok(Number.isNaN(cat(NaN, 5, BASE)) && Number.isNaN(cat(0, NaN, BASE)) && Number.isNaN(cat(0, 5, NaN)));
});

test('H-a.2 LOI — quantize : n valeurs exactement, centres de bande, idempotent, composable', () => {
  for (const n of [1, 2, 5, 7]) {
    const seen = new Set();
    for (let v = 0; v <= 100; v += 0.5) seen.add(quantize(v, 0, 100, n));
    assert.equal(seen.size, n, `n=${n} : exactement ${n} sorties, vu ${seen.size}`);
    // centres de bande : la k-ième vaut lo + (hi−lo)·(k+½)/n
    for (let k = 0; k < n; k++) {
      const centre = 0 + 100 * ((k + 0.5) / n);
      assert.ok(seen.has(centre), `n=${n} : le centre de la bande ${k} (${centre}) doit être atteint`);
    }
    // IDEMPOTENT : re-quantizer un centre ne bouge plus
    for (const c of seen) assert.equal(quantize(c, 0, 100, n), c, `idempotent sur ${c}`);
  }
  assert.equal(quantize(37, 0, 100, 5), 30, 'bande 1 sur 5 ⇒ centre 30');
  assert.equal(quantize(100, 0, 100, 5), 90, 'la borne HAUTE tombe dans la DERNIÈRE bande (pas une n+1ᵉ)');
  assert.equal(quantize(0, 0, 100, 5), 10, 'la borne basse tombe dans la première');
  // TOTALITÉ : n < 1 ⇒ une bande (le centre du domaine) ; domaine dégénéré ⇒ pas de ±∞
  for (const n of [0, -2, 0.5]) assert.equal(quantize(37, 0, 100, n), 50, `n=${n} ⇒ centre du domaine`);
  assert.ok(Number.isFinite(quantize(7, 5, 5, 4)), 'domaine dégénéré : fini');
  assert.ok(Number.isNaN(quantize(NaN, 0, 1, 4)) && Number.isNaN(quantize(0, 0, 1, NaN)));
  // COMPOSABLE : le résultat se rebranche tel quel dans seq (même domaine)
  const banded = seq(quantize(37, 0, 100, 5), 0, 100, COLOR_CONSTS.up, COLOR_CONSTS.down);
  assert.equal(banded, seq(30, 0, 100, COLOR_CONSTS.up, COLOR_CONSTS.down), 'seq∘quantize ≡ seq(centre)');
});

test('H-a.2 — const-fold ≡ SOUS-GRAPHE ≡ wasm ≡ live sur les 4 échelles, + coût en nœuds borné', () => {
  const V = 'close / open * 100';
  const CASES = [
    ['seq', `color bars: color.seq(${V}, 95, 105, up, down)`, (v) => seq(v, 95, 105, COLOR_CONSTS.up, COLOR_CONSTS.down)],
    ['div', `color bars: color.div(${V}, 100, 5, up, down)`, (v) => div(v, 100, 5, COLOR_CONSTS.up, COLOR_CONSTS.down)],
    ['cat', `color bars: color.cat(${V}, 5, up)`, (v) => cat(v, 5, COLOR_CONSTS.up)],
    ['quantize', `plot color.quantize(${V}, 95, 105, 5)`, (v) => quantize(v, 95, 105, 5)],
  ];
  for (const [name, src, want] of CASES) {
    const dag = pipe(src);
    const ci = col(dag), cw = colWasm(dag);
    assert.ok(cw && bitEq(ci, cw), `${name} : interp ≢ wasm (gate I7)`);
    assert.ok(bitEq(ci, runLiveOn(src, DATA)[0].columns[0]), `${name} : live ≢ batch`);
    for (let i = 0; i < DATA.close.length; i++) {
      const v = DATA.close[i] / DATA.open[i] * 100;
      const w = want(v);
      assert.equal(name === 'quantize' ? ci[i] : ci[i] >>> 0, name === 'quantize' ? w : w >>> 0, `${name} barre ${i} ≠ jumeau TS`);
    }
    // le coût reste BORNÉ (le `div` à deux bras est le plus cher — mesuré, pas supposé)
    assert.ok(dag.nodes.length < 1000, `${name} : ${dag.nodes.length} nœuds — au-delà de 1000, revoir le lowering`);
  }
  console.log('  échelles : 4 × (interp ≡ wasm ≡ live ≡ TS) sur 64 barres');
});

test('H-a.2 TOTALITÉ — balayage HOSTILE : aucune sortie non finie sur les 4 échelles', () => {
  // Chaque échelle divise par une largeur de domaine. On balaie les cas qui font ±∞ quand la
  // garde manque : largeur nulle, span nul, n nul/négatif, valeurs extrêmes, bornes égales.
  const A = COLOR_CONSTS.up, B = COLOR_CONSTS.down;
  const VS = [-1e12, -1, 0, 0.5, 1, 100, 1e12];
  const BOUNDS = [[0, 100], [5, 5], [100, 0], [-1, 1], [0, 0]];
  let n = 0;
  for (const v of VS) {
    for (const [lo, hi] of BOUNDS) {
      for (const k of [-2, 0, 1, 3, 7]) {
        assert.ok(Number.isFinite(seq(v, lo, hi, A, B)), `seq(${v},${lo},${hi})`);
        assert.ok(Number.isFinite(quantize(v, lo, hi, k)), `quantize(${v},${lo},${hi},${k})`);
        assert.ok(Number.isFinite(cat(v, k, A)), `cat(${v},${k})`);
        n += 3;
      }
      for (const span of [-2, 0, 1, 1e-9, 1e9]) { assert.ok(Number.isFinite(div(v, lo, span, A, B)), `div(${v},${lo},${span})`); n++; }
    }
  }
  console.log(`  totalité : ${n} appels hostiles, 0 sortie non finie`);
});

test('H-a.2 SURFACE — les 4 échelles n’existent QUE sous `color.*`, kinds et arités gardés', () => {
  for (const nm of ['seq', 'div', 'cat', 'quantize']) {
    assert.equal(diagOf(`plot ${nm}(1, 2, 3)`)?.code, 'ErrUnbound', `${nm} nu doit rester inconnu`);
  }
  assert.equal(diagOf('color bars: color.seq(up, 0, 100, up, down)')?.code, 'ErrArg', 'seq : v est un num');
  assert.equal(diagOf('color bars: color.seq(50, 0, 100, 1, down)')?.code, 'ErrArg', 'seq : les ancres sont des couleurs');
  assert.equal(diagOf('color bars: color.cat(0, 5)')?.code, 'ErrArg', 'cat : arité');
  // `quantize` ne rend PAS une couleur : il RIDE le kind de sa valeur (patron `clamp`). Sur un
  // prix il rend donc un prix, que `color bars:` refuse nommément. (Sur un LITTÉRAL le test
  // serait vide : `color bars: 1` compile déjà, comportement pré-existant du sink.)
  assert.equal(diagOf('color bars: color.quantize(close, 90, 110, 5)')?.code, 'ErrArg', 'quantize rend la valeur, pas une couleur');
  // usage RÉEL : une échelle dans le canal couleur d’un plot
  const dag = pipe('plot rsi(close, 14) { color: color.seq(rsi(close, 14), 0, 100, down, up) }');
  const sink = dag.sinks.find((s) => s.s === 'plot');
  assert.ok(sink.colorIdx != null, 'le canal couleur est câblé');
  const cc = runDag(dag, DATA).sinks[dag.sinks.indexOf(sink)].columns[sink.colorIdx];
  assert.ok([...cc].some((v) => v !== cc[0]), 'la couleur VARIE avec le RSI');
});

test('H-a.2 TOTALITÉ — quantize HORS domaine, et un domaine dégénéré DYNAMIQUE (sous-graphe)', () => {
  // (a) le clamp de la normalisation : `seq` y survivrait (mixHue re-clampe son t), mais
  //     `quantize` non — un t hors [0,1] sort de ses bandes. Il faut donc sortir du domaine.
  for (const [v, want] of [[-50, 10], [-1, 10], [-1e9, 10], [101, 90], [200, 90], [1e9, 90]]) {
    assert.equal(quantize(v, 0, 100, 5), want, `quantize(${v}) doit rester dans ses 5 bandes`);
  }
  // et la composition reste dans le domaine, elle aussi
  assert.equal(seq(quantize(-50, 0, 100, 5), 0, 100, COLOR_CONSTS.up, COLOR_CONSTS.down), seq(10, 0, 100, COLOR_CONSTS.up, COLOR_CONSTS.down));

  // (b) le domaine DÉGÉNÉRÉ par le SOUS-GRAPHE : la forme const-foldée passe par le jumeau TS,
  //     donc elle ne prouve rien de l'étage dynamique. On force `lo`/`hi` par des `input`.
  const deg = col(pipe('color bars: color.seq(close / open * 100, input(5), input(5), up, down)'), [5, 5]);
  assert.ok([...deg].every((x) => (x >>> 0) === (COLOR_CONSTS.up >>> 0)),
    'largeur nulle DYNAMIQUE ⇒ l’ancre basse (sans la garde, ±∞ clampé rendrait l’ancre HAUTE)');
  const degQ = col(pipe('plot color.quantize(close / open * 100, input(5), input(5), 4)'), [5, 5]);
  assert.ok([...degQ].every(Number.isFinite), 'quantize à largeur nulle DYNAMIQUE : jamais ±∞');
  // le span nul de `div`, dynamique aussi
  const degD = col(pipe('color bars: color.div(close / open * 100, 100, input(0), up, down)'), [0]);
  assert.ok([...degD].every((x) => Number.isFinite(x) && (x >>> 0) === (degD[0] >>> 0)), 'span nul DYNAMIQUE ⇒ le neutre, partout');
});

test('H-a.2 SURFACE — les échelles acceptent une valeur DIMENSIONNÉE (prix, volume, delta)', () => {
  // Restreindre v/lo/hi à `num` aurait interdit l'usage PREMIER : colorer par un prix, un
  // volume, un écart. Les positions de domaine sont donc des `A` (alpha), exactement comme
  // `clamp(x, lo, hi)`. La gate de doc a attrapé la restriction — l'exemple `color.div(close −
  // open, …)` ne compilait pas.
  for (const src of [
    'color bars: color.div(close - open, 0, 2, down, up)',
    'color bars: color.seq(close, 90, 110, down, up)',
    'color bars: color.seq(volume, 0, 2000, down, up)',
    'color bars: color.cat(close - open, 5, up)',
    'plot rsi(close, 14) { color: color.seq(rsi(close, 14), 0, 100, down, up) }',
  ]) assert.equal(diagOf(src), null, `doit compiler : ${src}`);
  // `quantize` RIDE le kind de sa valeur (patron `clamp`) : snapper un prix rend un prix —
  // c'est ce qui rend la composition `seq(quantize(v, lo, hi, n), lo, hi, a, b)` typable.
  assert.equal(diagOf('color bars: color.seq(color.quantize(close, 90, 110, 5), 90, 110, down, up)'), null,
    'seq ∘ quantize sur un PRIX doit typer');
  const dag = pipe('color bars: color.seq(color.quantize(close, 90, 110, 5), 90, 110, down, up)');
  const c = col(dag);
  assert.ok(new Set([...c].map((x) => x >>> 0)).size <= 5, 'le banding limite bien à 5 couleurs');
  // les ANCRES restent des couleurs, et rien d'autre
  assert.equal(diagOf('color bars: color.seq(close, 90, 110, 1, up)')?.code, 'ErrArg');
});
