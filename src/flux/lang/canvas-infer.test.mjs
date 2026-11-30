// src/flux/lang/canvas-infer.test.mjs — P3-T1 : typage COMPLET du plan CANVAS (§5 / §4.5 / §7.3 display).
//
// MATRICES data-driven : positifs (la galerie §15 type CLEAN) + négatifs (chaque classe de
// faute → SON code, anti-cascade : 1 faute racine = 1 message). Couvre : schémas de props
// (set CLOS §4.1), coordonnées (kind→axe, espaces, ancre ±Npx const), générateurs canvas-only
// (pare-feu §3.2.5 dans les DEUX sens), politique de conteneur (sinks d'ANALYSE jamais sous un
// événement de présentation ; repeat POLY-PLAN — le ruban 8-EMA de §15), events→actions,
// chemins self.*, budgets de scène const-foldés ([ErrSceneBudget]).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlux } from './parse.ts';
import { lowerProgram } from './ast.ts';
import { inferProgram } from './infer.ts';
import { CANVAS_BUILTIN_NAMES, CANVAS_BUILTINS, PRIM_PROPS, propsForPrim, splitAnchor, sceneBudget, litDurMs, litSpanBars, litPxValue } from './canvas.ts';
import { MAX_SCENE_INSTANCES, SPAWN_POOL_CAP, MAX_SCENE_OPS, POLY_N_MAX } from './limits.ts';

function analyze(src) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors in test source:\n${src}`);
  return inferProgram(lowerProgram(src, tree));
}
const errors = (res) => res.diagnostics.filter((d) => d.severity === 'error');
const codes = (res) => errors(res).map((d) => d.code);
/** positif : zéro erreur. */
function clean(src, label = src) {
  const res = analyze(src);
  assert.deepEqual(codes(res), [], `${label}\n${JSON.stringify(res.diagnostics)}`);
}
/** négatif : EXACTEMENT les codes attendus (ordre du source — anti-cascade vérifiée). */
function rejects(src, expected, label = src) {
  const res = analyze(src);
  assert.deepEqual(codes(res), Array.isArray(expected) ? expected : [expected], `${label}\n${JSON.stringify(res.diagnostics)}`);
}

// ── 1. la galerie §15 (wow + composés) type CLEAN ───────────────────────────

test('canvas T1 — galerie §15 : les idiomes wow typent CLEAN', () => {
  // comète (§15) — at y-seul = barre live ; glow/trail scalaires
  clean('circle { at: (spring(close)), glow: 16, trail: 24 }');
  // marqueurs when per-barre (display §4.2) — throb cosmétique, position oracle
  clean('dot { at: (bar.i, high), r: 4, fill: up, glow: throb(0.4) } when volume > sma(volume, 20) * 2');
  // feu d'artifice — bord de signal → burst poolé
  clean('on close > highest(close, 250)[1] -> burst(40) dot { at: (bar.i, close), life: 2s }');
  // battement — cadence barre → spawn ring animé par paire
  clean('on every(1 bars) -> spawn ring { at: (bar.i, close), r: 6 -> 24, life: 900ms }');
  // aurore — fond mixé par l'analyse, opacité modulée noise (forme MIXTE §2.2 display)
  clean('backdrop { fill: mix(down, up, norm(ema(close, 50) - ema(close, 200))), opacity: 5% + 4% * noise() }');
  // météo — émetteur à taux data-dépendant (clampé au pool)
  clean('emit rate(norm(volume) * 40) dot { at: (bar.i, close), r: 2, life: 3s }');
  // playhead — sweep sur x (scalaire espace-neutre)
  clean('line { at: (sweep(0 -> 100, 2s), close), width: 1 }');
  // mini-carte HTF — sparkline série @clock en screen-space
  clean('sparkline close@"1d" { at: (screen.right - 8px, screen.top + 8px), w: 60, h: 20 }');
  // composite 3-plans (§15) : flèche analyse + carré écran + cercle prix/canvas
  clean('sig = ema(close, 9) cross_up ema(close, 21)\nmark sig "croisement"\nsquare { at: (screen.cx, screen.cy), size: 12, fill: neutral }\ncircle { at: (bar.i, close), fill: pick([up, down]), r: 5 } when sig');
  // ruban 8-EMA (§15) — repeat POLY-PLAN : des sinks d'ANALYSE paramétrés par i
  clean('repeat 8 as i { plot ema(close, 8 * (i + 1)) }');
  // S/R auto — spawn à vie en barres (cross_up est l'INFIXE gelé)
  clean('on close cross_up highest(high, 50)[1] -> spawn line { at: (bar.i, close), life: 200 bars }');
  // événements hôte + actions cosmétiques
  clean('on click -> tween self.opacity 0.2 -> 1.0 over 300ms');
  clean('on hover -> set self.glow = 12');
  clean('on drag -> flash { color: up, over: 200ms }');
  // groupe avec transform + enfants + drapeau
  clean('group { rotate: 45, opacity: 0.8, stagger\n  dot { at: (bar.i, close), r: 3 }\n  triangle { at: (bar.i, low), r: 6, fill: down } when close < open\n}');
  // scène-valeur [SceneLit] (kind ui) — composable via def
  clean('def marks() = scene { dot { at: (bar.i, high), r: 3 } }\nplot close');
});

// ── 2. coordonnées : kind→axe, espaces, ancre (§4.5) ────────────────────────

test('canvas T1 — matrice coordonnées : axes par kind, espaces, ancre ±Npx', () => {
  // x légaux : barindex / time / lit / scalaire neutre / screen.*
  clean('dot { at: (bar.i, close) }');
  clean('dot { at: (chart.lastBar, close) }');
  clean('dot { at: (100, close) }');
  clean('dot { at: (time, close) }');
  clean('dot { at: (screen.w, screen.h) }');
  // y légaux : price/level/volume/osc/ratio/num/depth
  clean('dot { at: (bar.i, rsi(close, 14)) }');
  clean('dot { at: (bar.i, volume) }');
  clean('dot { at: (bar.i, norm(close)) }');
  // y-seul (idiome comète) : parens ou nu
  clean('dot { at: (close) }');
  clean('dot { at: close }');
  // ancre composite : dataExpr ± Npx (CONST) — les DEUX sens, x et y
  clean('text "hi" { at: (bar.i, high + 8px) }');
  clean('text "lo" { at: (bar.i, low - 8px) }');
  clean('dot { at: (bar.i + 4px, close) }');
  clean('dot { at: (screen.cx + 10px, screen.cy - 10px) }');
  // x illégaux : dimensionné (price/volume)
  rejects('dot { at: (close, close) }', 'ErrDim', 'x=price');
  rejects('dot { at: (volume, close) }', 'ErrDim', 'x=volume');
  // y illégaux : time/barindex/color/string
  rejects('dot { at: (bar.i, time) }', 'ErrDim', 'y=time');
  rejects('dot { at: (bar.i, bar.i) }', 'ErrDim', 'y=barindex');
  rejects('dot { at: (bar.i, up) }', 'ErrDim', 'y=color');
  // mélange d'espaces (§4.5 : « il n'existe pas de scène géométriquement incohérente »)
  rejects('dot { at: (screen.cx, close) }', 'ErrDim', 'x écran / y donnée');
  rejects('dot { at: (bar.i, screen.cy) }', 'ErrDim', 'x donnée / y écran');
  // purge A-F1 (round 1) : la provenance écran se PROPAGE à travers l'arithmétique pure —
  // le « % de viewport » idiomatique reste de l'espace écran, le mélange se voit toujours
  rejects('dot { at: (screen.w * 0.5, close) }', 'ErrDim', 'screen-arith x / y donnée');
  rejects('dot { at: (bar.i, screen.h * 0.5) }', 'ErrDim', 'x donnée / screen-arith y');
  rejects('dot { at: (screen.cx + 5, close) }', 'ErrDim', 'screen + nombre nu / y donnée');
  clean('dot { at: (screen.w * 0.5, screen.h * 0.5) }');
  clean('circle { at: (screen.cx + 5, screen.cy - 5), r: 4 }');
  clean('dot { at: (norm(screen.w) * 100, screen.h) }');
  // LIMITE v1 ÉPINGLÉE (doc hasScreenLeaf) : le taint INFER est SYNTAXIQUE — un alias du
  // record ou une route def y échappent ; ces pins restent CLEAN à l'inférence PAR DESIGN.
  // T2.b a posé le taint de niveau VALEUR au DAG : les 3 mêmes programmes y sont REJETÉS
  // ErrDim post-inline (dag.test « FLIP des limites v1 ») — le flip promis est réalisé LÀ.
  clean('group { s = screen\n dot { at: (s.w * 0.5, close) } }', 'limite v1 : alias du record échappe au taint (T2)');
  clean('def sw() = screen.w\ndot { at: (sw() * 0.5, close) }', 'limite v1 : route def échappe au taint (T2)');
  clean('def sw() = screen.w\nline { at: (sw(), close) -> (bar.i, high) }', 'limite v1 : même mécanisme en extrémité de segment (A2-F1, pré-purgé c55963a0b)');
  // ancre : UN seul décalage ; px à DROITE (forme canonique, hint A-I3) ; hors coordonnée
  // l'addition px reste [ErrDim] (règle gelée)
  rejects('dot { at: (bar.i, high + 8px + 2px) }', 'ErrArg', 'double décalage');
  rejects('dot { at: (8px + high, close) }', 'ErrArg', 'px à gauche = hint forme canonique');
  rejects('x = high + 8px\nplot x', 'ErrDim', 'hors coordonnée : PAS une addition légale');
  // plage dans une coordonnée : message dédié (A-I6 — plus de « axe y : reçu Range »)
  rejects('dot { at: (2..8, close) }', 'ErrArg', 'plage en coordonnée');
  // formes : 3 composantes / paire sur at (non animable HORS segmentPrims)
  rejects('dot { at: (bar.i, close, 3) }', 'ErrArg', '3 composantes');
  rejects('dot { at: (bar.i, low) -> (bar.i, high) }', 'ErrArg', 'at non pairable sur dot');
  // GÉOMÉTRIE 2-POINTS (line/rect) : at pairable = segment / boîte coin-à-coin (§15 boîte de position)
  clean('line { at: (bar.i - 20, low) -> (bar.i, high), width: 1 }');
  clean('rect { at: (bar.i - 10, low) -> (bar.i, high), fill: fade(up, 0.2) }');
  clean('line { at: (screen.left, screen.cy) -> (screen.right, screen.cy) }');
  rejects('line { at: (bar.i, low) -> (screen.cx, screen.cy) }', 'ErrDim', 'segment data -> screen');
  rejects('line { at: (bar.i, close) -> (bar.i, time) }', 'ErrDim', 'extrémité y=time (une seule faute, la racine)');
  // A2-F2 (accepté round 2) : DEUX fautes INDÉPENDANTES = deux messages — l'axe x fautif
  // (price) ET le mélange d'espaces inter-extrémités survivent chacun à la correction de
  // l'autre (≠ cascade : corriger x en bar.i laisse le mélange data->screen)
  rejects('line { at: (close, close) -> (screen.cx, screen.cy) }', ['ErrDim', 'ErrDim'], 'axe fautif + mélange = 2 fautes réelles');
  // shadowing : un bind local `screen` NEUTRALISE la détection structurelle
  rejects('screen = close\ndot { at: (screen.w, close) }', 'ErrField', 'screen shadowé = record price sans champ w');
});

test('canvas T7#7 — diagnostic ± Npx hors coordonnée : même code ErrDim, message COORDONNÉE §4.5', () => {
  // comportement INCHANGÉ (owner ruling #7) : hors coordonnée reste [ErrDim], UNE seule
  // erreur (anti-cascade — le plot du bind empoisonné ne ré-erre pas) ; seul le MESSAGE
  // nomme désormais la règle (l'ancre composite = constructeur de coordonnée, légale en
  // `at:` seulement) au lieu du générique « dimensions incompatibles » qui montrait
  // « price + num » sans sortie.
  const anchorMsg = (src, label) => {
    const res = analyze(src);
    assert.deepEqual(codes(res), ['ErrDim'], `${label} : le code reste ErrDim\n${JSON.stringify(res.diagnostics)}`);
    const msg = errors(res)[0].message;
    assert.ok(msg.includes('COORDONNÉE « at: … » (§4.5)'), `${label} : le message pointe la coordonnée + §4.5\n${msg}`);
    assert.ok(msg.includes('addition inter-sorte'), `${label} : le message nomme l'addition inter-sorte\n${msg}`);
    assert.ok(!msg.includes('dimensions incompatibles'), `${label} : plus le générique\n${msg}`);
  };
  anchorMsg('plot close + 8px', 'plot direct');
  anchorMsg('x = high + 8px\nplot x', 'via bind (le pin :121 — même code, message dédié)');
  anchorMsg('x = high - 8px\nplot x', 'sens −');
  anchorMsg('x = 8px + high\nplot x', 'px à GAUCHE (même funnel ; en coordonnée, ErrArg forme canonique prend le relais)');
  // le GÉNÉRIQUE survit pour un mismatch SANS px — la branche dédiée ne l'a pas mangé
  const gen = analyze('x = close + volume\nplot x');
  assert.deepEqual(codes(gen), ['ErrDim'], 'mismatch sans px : toujours ErrDim');
  assert.ok(errors(gen)[0].message.includes('dimensions incompatibles'), `mismatch sans px : message générique intact\n${errors(gen)[0].message}`);
  // et l'ancre EN coordonnée reste CLEAN (§4.5 — la moitié légale du pont, intouchée)
  clean('dot { at: (bar.i, close + 8px), r: 2 }');
  clean('dot { at: (screen.right - 8px, screen.top + 8px) }');
});

test('canvas T1 — T7.b : osc/ratio sont DATA (sous-pane §4.5), mélange écran = [ErrDim] à l\'INFÉRENCE', () => {
  // reclassement neutral→data (MIROIR du lowering) : un oscillateur/ratio vit sur une
  // sous-pane DATA, pas en px ⇒ le mélanger à l'écran est [ErrDim] DÈS l'inférence.
  clean('dot { at: (bar.i, rsi(close, 14)) }'); // osc-y data : légal
  clean('dot { at: (bar.i, close / open) }');   // ratio-y data : légal
  rejects('dot { at: (screen.cx, rsi(close, 14)) }', 'ErrDim', 'screen x / osc y — sous-pane ≠ écran');
  rejects('dot { at: (screen.cx, close / open) }', 'ErrDim', 'screen x / ratio y');
  // symétrie d'axe : osc/ratio en X restent NEUTRES (un oscillateur n'est pas un barindex) —
  // `at: (rsi, screen.cy)` = scalaire-x neutre + y écran ⇒ CLEAN (mirror lowering, pas de divergence)
  clean('dot { at: (rsi(close, 14), screen.cy) }', 'osc-x neutre × screen-y');
});

// ── 3. schémas de props (set CLOS §4.1) ─────────────────────────────────────

test('canvas T1 — matrice props : classes, paires, drapeaux, inconnues', () => {
  // scalaires de style : lit/num/ratio/osc/signal + tween — jamais un dimensionné
  clean('dot { at: (bar.i, close), r: 4, opacity: 40%, glow: wave(sin, 4, 2s), width: 2 }');
  clean('dot { at: (bar.i, close), opacity: if bar.isLast then 1 else 0 }');
  clean('ring { at: (bar.i, close), r: tween(6 -> 24, 300ms) }');
  rejects('dot { at: (bar.i, close), r: close }', 'ErrDim', 'r=price');
  rejects('dot { at: (bar.i, close), r: "big" }', 'ErrDim', 'r=string');
  rejects('dot { at: (bar.i, close), opacity: since(close > open) }', 'ErrDim', 'opacity=barspan (norm() requis)');
  // paint : color only — jamais une string CSS (§10.1 display)
  clean('dot { at: (bar.i, close), fill: mix(down, up, 0.5), stroke: rgba(255, 0, 0, 0.5) }');
  rejects('dot { at: (bar.i, close), fill: "red" }', 'ErrArg', 'fill=string CSS');
  rejects('dot { at: (bar.i, close), fill: 5 }', 'ErrArg', 'fill=num');
  // blend : enum structurel host-allowlisté
  clean('dot { at: (bar.i, close), blend: add }');
  rejects('dot { at: (bar.i, close), blend: fancy }', 'ErrArg', 'blend hors allowlist');
  rejects('dot { at: (bar.i, close), blend: 3 }', 'ErrArg', 'blend non-ident');
  // life : duration | barspan — jamais un nombre nu (quick-fix)
  clean('dot { at: (bar.i, close), life: 2s }');
  clean('dot { at: (bar.i, close), life: 200 bars }');
  rejects('dot { at: (bar.i, close), life: 200 }', 'ErrArg', 'life=lit nu');
  rejects('dot { at: (bar.i, close), life: close }', 'ErrArg', 'life=price');
  // z : tout scalaire (auto-normalisé §3.2.4d)
  clean('circle { at: (bar.i, close), z: norm(rsi(close, 14)) }');
  clean('circle { at: (bar.i, close), z: volume }');
  rejects('circle { at: (bar.i, close), z: up }', 'ErrArg', 'z=color');
  // paires animables ssi pairable ; plages jamais (v1)
  clean('ring { at: (bar.i, close), r: 6 -> 24, opacity: 1 -> 0 }');
  rejects('dot { at: (bar.i, close), trail: 6 -> 24 }', 'ErrArg', 'trail non pairable');
  rejects('dot { at: (bar.i, close), r: 2..8 }', 'ErrArg', 'plage sur prop');
  // inconnues + drapeaux + duplicats (last-wins silencieux = footgun)
  rejects('dot { at: (bar.i, close), wobble: 3 }', 'ErrArg', 'prop inconnue');
  rejects('dot { at: (bar.i, close), r }', 'ErrArg', 'r nu (pas un drapeau)');
  rejects('dot { at: (bar.i, close), r: 4, r: 6 }', 'ErrArg', 'prop dupliquée sur prim');
  rejects('group { opacity: 0.5, opacity: 0.8\n dot { at: (bar.i, close) } }', 'ErrArg', 'prop dupliquée sur group');
  rejects('flash { color: up, color: down }', 'ErrArg', 'prop dupliquée sur effet (B2-INFO-1 : site containerBlock partagé, testé EXPLICITEMENT)');
  // A2-F3 : la ré-occurrence d'une prop INCONNUE est SILENCIEUSE (la racine suffit) ;
  // N occurrences d'une prop CONNUE = N−1 duplicats (chaque ré-écriture est une faute réelle)
  rejects('dot { at: (bar.i, close), bogus: 1, bogus: 2 }', 'ErrArg', 'inconnue dupliquée = 1 seul message (la racine)');
  rejects('dot { at: (bar.i, close), r: 1, r: 2, r: 3 }', ['ErrArg', 'ErrArg'], 'triple r = 2 duplicats');
  clean('group { stagger\n dot { at: (bar.i, close) } }');
  // key (identité de diff §4.6 display)
  clean('dot { at: (bar.i, close), key: bar.i }');
  rejects('dot { at: (bar.i, close), key: up }', 'ErrArg', 'key=color');
  // §4.5 : paintOrder OU z, jamais les deux (A3-INFO-1 — ordre 2D ≠ profondeur 3D)
  rejects('dot { at: (bar.i, close), z: 3, paintOrder: 5 }', 'ErrArg', 'z + paintOrder co-présents');
  // A3-F1 : un littéral px n'est JAMAIS const-foldable — il fuyait dans le plan ANALYSE
  // (délais/compteurs) ; ces trois-là étaient REJETÉS à la base et doivent le rester
  rejects('plot close[8px]', 'ErrTotal', 'px comme délai');
  rejects('repeat 8px as i { dot { at: (bar.i, close) } }', 'ErrSceneBudget', 'px comme compte de repeat');
  rejects('on click -> burst(8px) dot { at: (bar.i, close), life: 1s }', 'ErrSceneBudget', 'px comme burst');
});

// ── 4. générateurs canvas-only : pare-feu §3.2.5 dans les DEUX sens ─────────

test('canvas T1 — générateurs : la table ENTIÈRE refusée en ANALYSE, admise en CANVAS', () => {
  // chaque générateur, appelé avec une forme légale — matrice mécanique sur la table
  const legalCall = {
    sweep: 'sweep(0 -> 100, 2s)', wave: 'wave(sin, 4, 2s)', spring: 'spring(close)',
    noise: 'noise()', ramp: 'ramp(2s)', throb: 'throb(0.4)', rand: 'rand()',
    pick: 'pick([up, down])', lerp: 'lerp(2, 8, 0.5)', since: 'since(close > open)',
    hold: 'hold(4, 2s)', now: 'now()',
  };
  assert.deepEqual(Object.keys(legalCall).sort(), [...CANVAS_BUILTIN_NAMES], 'la matrice couvre TOUTE la table');
  for (const [name, call] of Object.entries(legalCall)) {
    // en ANALYSE (top-level bind) : ErrFirewall au SITE de lecture (convention screen.w as-built)
    rejects(`x = ${call}\nplot close`, 'ErrFirewall', `${name} en analyse`);
    // en CANVAS (prop) : légal — via un slot tolérant à chaque kind de retour
    const slot = name === 'pick' ? 'fill' : name === 'since' || name === 'now' || name === 'spring' ? 'z' : 'glow';
    clean(`dot { at: (bar.i, close), ${slot}: ${call} }`, `${name} en canvas`);
  }
  // tween-signal : générateur aussi (forme grammaire dédiée)
  rejects('x = tween(0 -> 1, 2s)\nplot close', 'ErrFirewall', 'tween en analyse');
  // via un def : le corps se synthétise AU SITE d'appel — composable côté canvas
  clean('def g() = throb(0.4)\ndot { at: (bar.i, close), glow: g() }');
  rejects('def g() = throb(0.4)\nx = g()\nplot x', 'ErrFirewall', 'def→analyse refusé');
  // UFCS (§4.6.1) : les générateurs se chaînent comme les builtins — et le pare-feu suit
  clean('dot { at: (bar.i, close.spring()) }');
  clean('dot { at: (bar.i, close), glow: norm(volume).lerp(2, 0.5) }'); // T2 : at requis (A-I5)
  rejects('x = close.spring()\nplot x', 'ErrFirewall', 'UFCS générateur en analyse');
  // un def UTILISATEUR nommé comme un générateur reste prioritaire (noms jamais réservés)
  clean('def rand(x) = x * 2\ny = rand(close)\nplot y');
  // arités + formes
  rejects('dot { at: (bar.i, close), glow: wave(4, 2s) }', 'ErrArg', 'wave sans forme');
  rejects('dot { at: (bar.i, close), glow: wave(square, 4, 2s) }', 'ErrArg', 'forme hors enum');
  rejects('dot { at: (bar.i, close), glow: throb(0.4, 2) }', 'ErrArg', 'throb sur-arité');
  rejects('dot { at: (bar.i, close), glow: sweep(4, 2s) }', 'ErrArg', 'sweep sans paire');
  rejects('dot { at: (bar.i, close), glow: hold(4, close) }', 'ErrArg', 'hold durée=price');
  rejects('dot { at: (bar.i, close), fill: pick(close) }', 'ErrArg', 'pick sans vec');
  rejects('dot { at: (bar.i, close), glow: noise(s: 2) }', 'ErrArg', 'arg nommé');
});

// ── 5. politique de conteneur (§3.2.5 — sinks/déclarations sous présentation) ──

test('canvas T1 — conteneurs : sinks d’ANALYSE et déclarations jamais sous un événement', () => {
  for (const sink of ['plot close', 'mark close > open', 'fill high..low', 'color bars: close > open', 'alert close > 100 "hi"', 'assert close > 0']) {
    rejects(`on click -> ${sink}`, 'ErrFirewall', `${sink} sous on`);
  }
  rejects('group { plot close }', 'ErrFirewall', 'plot sous group');
  rejects('on click -> { x = close\n alert x > 100 }', 'ErrFirewall', 'sink en bloc d’action');
  rejects('on click -> def f(x) = x', 'ErrArg', 'déclaration sous on');
  // binds locaux LÉGAUX dans une action / un groupe
  clean('on click -> { lvl = close\n spawn dot { at: (bar.i, lvl), life: 2s } }');
  // bloc de primitive = props seulement
  rejects('dot { at: (bar.i, close)\n circle { at: (bar.i, close) } }', 'ErrArg', 'stmt dans un bloc de prim');
  // effets : props d’effet seulement
  rejects('flash { color: up\n dot { at: (bar.i, close) } }', 'ErrArg', 'stmt dans un bloc d’effet');
  rejects('flash { dur: 200ms }', 'ErrArg', 'prop d’effet inconnue (over)');
  // action = statements, pas des props
  rejects('on click -> { opacity: 0.5 }', 'ErrArg', 'prop nue en action');
  // repeat POLY-PLAN : sinks paramétrés LÉGAUX (ruban §15) — et canvas aussi
  clean('repeat 4 as i { plot sma(close, 10 * (i + 1)) }');
  clean('repeat 4 as i { dot { at: (bar.i, close), r: i } }');
});

// ── 6. events : formes d’every, cond signal ─────────────────────────────────

test('canvas T1 — events : every(durée|span|N const), cond signal', () => {
  clean('on every(2s) -> pulse');
  clean('on every(~ 500ms) -> pulse');
  clean('on every(10 bars) -> pulse');
  clean('on every(3) -> pulse');
  rejects('on every(close) -> pulse', 'ErrArg', 'every(price)');
  rejects('on every(0) -> pulse', 'ErrArg', 'every(0)');
  // ceinture-bretelles post-sceau (A7-INFO) : les SOUS-clauses numériques ont chacune leur
  // négatif — un drop isolé d'isInteger/[<1]/[<0] ne survit plus à la suite
  rejects('on every(2.5) -> pulse', 'ErrArg', 'every fractionnaire');
  // purge A-F2 (round 3 T2.a) : un LITTÉRAL durée/span à valeur NULLE passait le kind-check
  // (le validateur de plan exige q > 0 — l'inférence porte le check de VALEUR, source
  // unique litDurMs/litSpanBars de canvas.ts)
  rejects('on every(0ms) -> pulse', 'ErrArg', 'every(0ms)');
  rejects('on every(0.0s) -> pulse', 'ErrArg', 'every(0.0s)');
  rejects('on every(0 bars) -> pulse', 'ErrArg', 'every(0 bars)');
  clean('on every(1ms) -> pulse');
  clean('on every(0.5s) -> pulse');
  // purge A-F1 (round 4 T2.a) : la lecture couvre TOUTE la grammaire numérique du lexer
  // (mantisse point-de-tête, exposant signé) — mêmes valeurs, formes non-canoniques
  clean('on every(.5s) -> pulse');
  clean('on every(1e3ms) -> pulse');
  clean('on every(5e-1s) -> pulse');
  rejects('on every(0e5s) -> pulse', 'ErrArg', 'every(0e5s) — zéro en notation scientifique');
  // purge A-F1 (round 5 T2.a) : une cadence en BARRES est un ENTIER ≥ 1 — le VRAI miroir
  // du chemin nombre-nu (every(2.5) et every(2.5 bars) se rejettent PAREIL)
  rejects('on every(2.5 bars) -> pulse', 'ErrArg', 'every(2.5 bars) fractionnaire');
  rejects('on every(0.5 bars) -> pulse', 'ErrArg', 'every(0.5 bars) < 1 barre');
  rejects('on every(2.5e0 bars) -> pulse', 'ErrArg', 'every(2.5e0 bars) — exposant fractionnaire');
  clean('on every(2 bars) -> pulse');
  // purge B-F1 (round 5 T2.a) : la finitude se juge sur le PRODUIT — un littéral en
  // dépassement f64 est ILLISIBLE (ErrArg net, jamais l'auto-check du plan)
  rejects('on every(1E308s) -> pulse', 'ErrArg', 'every(1E308s) — mantisse finie × 1000 déborde');
  rejects('on every(1e309ms) -> pulse', 'ErrArg', 'every(1e309ms) — mantisse Infinity');
});

// ── 14. purge A-F1 (round 6 T2.a) : Px = MÊME grammaire numérique que le lexer ──

test('canvas T2 — px : exposant/point-de-tête lus, dépassement rejeté à l’ancre', () => {
  // le lexer accepte 1e3px/.5px comme Px — l'ancre les lit désormais (litPxValue partagé)
  clean('dot { at: (bar.i, high + 1e3px) }');
  clean('dot { at: (bar.i, high + .5px) }');
  clean('dot { at: (bar.i, low - 2E-1px) }');
  clean('dot { at: (bar.i, close), r: 1e2px }');
  // dépassement f64 = décalage ILLISIBLE — ErrArg net à l'inférence (jamais l'auto-check)
  rejects('dot { at: (bar.i, high + 1e309px) }', 'ErrArg', 'ancre 1e309px');
  rejects('dot { at: (bar.i, low - 1e400px) }', 'ErrArg', 'ancre -1e400px');
  rejects('on click -> burst(0) dot { at: (bar.i, close), life: 1s }', 'ErrSceneBudget', 'burst(0)');
  rejects('repeat -3 as i { dot { at: (bar.i, close) } }', 'ErrSceneBudget', 'repeat négatif');
  rejects('on close -> pulse', 'ErrArg', 'cond non-signal (price)');
  clean('on close > open -> flash');
});

// ── 7. tween/set : chemins self.*, durées, ease ─────────────────────────────

test('canvas T1 — tween/set : cibles self.*, over, ease du catalogue', () => {
  for (const f of ['opacity', 'x', 'y', 'glow']) clean(`on click -> set self.${f} = 1`, `self.${f}`);
  rejects('on click -> set self.r = 1', 'ErrArg', 'champ hors self');
  rejects('on click -> set halo.r = 1', 'ErrArg', 'tête non-self');
  rejects('on click -> set self.opacity = close', 'ErrArg', 'valeur dimensionnée');
  rejects('on click -> tween self.opacity 0 -> close over 1s', 'ErrArg', 'borne dimensionnée');
  rejects('on click -> tween self.opacity 0 -> 1 over 5', 'ErrArg', 'over=lit nu');
  clean('on click -> tween self.opacity 0 -> 1 over 10 bars');
  // tween-signal : durée + ease (nu / appliqué à params const)
  clean('dot { at: (bar.i, close), opacity: tween(0.2 -> 1, 300ms, inOutCubic) }');
  clean('dot { at: (bar.i, close), opacity: tween(0.2 -> 1, 300ms, outBack(1.2)) }');
  clean('dot { at: (bar.i, close), opacity: tween(0.2 -> 1, 300ms, cubicBezier(0.25, 0.1, 0.25, 1)) }');
  rejects('dot { at: (bar.i, close), opacity: tween(0.2 -> 1, 300ms, zigzag) }', 'ErrArg', 'ease hors catalogue');
  rejects('dot { at: (bar.i, close), opacity: tween(0.2 -> 1, 300ms, outBack) }', 'ErrArg', 'outBack nu (param requis)');
  rejects('dot { at: (bar.i, close), opacity: tween(0.2 -> 1, 300ms, outBack(1.2, 3)) }', 'ErrArg', 'outBack sur-arité');
  rejects('dot { at: (bar.i, close), opacity: tween(0.2 -> 1, 300ms, outBack(close)) }', 'ErrArg', 'param d’ease non-const');
  rejects('dot { at: (bar.i, close), opacity: tween(0.2 -> 1, 300ms, linear(2)) }', 'ErrArg', 'linear appliqué');
  // une borne DIMENSIONNÉE est LÉGALE (animer une position entre deux prix — l'idiome comète)
  // et un tween de COULEURS anime la paint ; une borne string reste rejetée (poison anti-cascade)
  clean('dot { at: (bar.i, tween(low -> high, 900ms)) }');
  clean('dot { at: (bar.i, close), fill: tween(up -> down, 300ms) }');
  rejects('dot { at: (bar.i, close), fill: tween("a" -> "b", 300ms) }', ['ErrArg', 'ErrArg'], 'bornes string');
});

// ── 8. budgets de scène ([ErrSceneBudget] §7.3 display) ─────────────────────

test('canvas T1 — budgets : const-fold, caps, produits imbriqués, pools', () => {
  // repeat : const requis (entier ≥ 0)
  rejects('repeat close as i { dot { at: (bar.i, close) } }', 'ErrSceneBudget', 'repeat non-const');
  rejects('repeat rand() as i { dot { at: (bar.i, close) } }', ['ErrFirewall'], 'repeat rand() : firewall analyse (site top-level)');
  rejects('repeat 2.5 as i { dot { at: (bar.i, close) } }', 'ErrSceneBudget', 'repeat float');
  clean('repeat 0 as i { dot { at: (bar.i, close) } }');
  // cap instances : simple et PRODUIT imbriqué (l’agrégat voit ce que le par-cas ne voit pas)
  clean(`repeat 64 as i { repeat 64 as j { dot { at: (bar.i, close) } } }`);
  rejects(`repeat 65 as i { repeat 64 as j { dot { at: (bar.i, close) } } }`, 'ErrSceneBudget', 'produit 65×64 > 4096');
  rejects(`repeat ${MAX_SCENE_INSTANCES + 1} as i { dot { at: (bar.i, close) } }`, 'ErrSceneBudget', 'repeat > cap');
  // burst : const ≥ 1, ≤ pool
  clean(`on click -> burst(${SPAWN_POOL_CAP}) dot { at: (bar.i, close), life: 1s }`);
  rejects(`on click -> burst(${SPAWN_POOL_CAP + 1}) dot { at: (bar.i, close), life: 1s }`, 'ErrSceneBudget', 'burst > pool');
  rejects('on click -> burst(volume) dot { at: (bar.i, close), life: 1s }', 'ErrSceneBudget', 'burst non-const');
  // emit rate(...) : taux scalaire sans dimension ou N/s — JAMAIS un dimensionné/color
  // (purge A5-F1 : la garde existait sans AUCUN négatif — son désarmement survivait à
  // toute la suite ; les frères set/tween étaient couverts, c'était un oubli)
  rejects('emit rate(close) dot { at: (bar.i, close), life: 1s }', 'ErrArg', 'rate=price');
  rejects('emit rate(up) dot { at: (bar.i, close), life: 1s }', 'ErrArg', 'rate=color');
  // for canvas : collection bornée (vec) requise
  rejects('for x in close { dot { at: (bar.i, x) } }', 'ErrSceneBudget', 'for sur série non bornée');
  clean('for x in window(close, 16) { dot { at: (bar.i, x), r: 2 } }');
  // budget d'OPS : 256 nœuds de template max
  const many = Array.from({ length: MAX_SCENE_OPS + 1 }, () => 'dot { at: (bar.i, close) }').join('\n');
  rejects(many, 'ErrSceneBudget', 'ops > cap');
  // purge A-F2 (round 1) : la composition par SCÈNE-VALEUR est budgétée —
  // (a) un littéral de scène se budgète À SA SYNTHÈSE (bind, ou def AU SITE D’APPEL)…
  const dots = (n) => Array.from({ length: n }, () => 'dot { at: (bar.i, close) }').join('\n');
  const bigScene = 'x = scene {\n' + dots(MAX_SCENE_OPS + 1) + '\n}';
  rejects(bigScene, 'ErrSceneBudget', 'scène-valeur > ops cap');
  rejects('def s() = scene {\n' + dots(MAX_SCENE_OPS + 1) + '\n}\nfor x in window(close, 4) { s() }', 'ErrSceneBudget', 'def-scène sur-budget AU SITE D APPEL');
  // (b) … et le MULTIPLICATEUR d'un splice compte (5000 itérations × ≥1 op > 4096)
  rejects('def s() = scene { dot { at: (bar.i, close) } }\nfor x in window(close, 5000) { s() }', 'ErrSceneBudget', 'splice × for > instances cap');
  clean('def s() = scene { dot { at: (bar.i, close), r: 2 } }\nfor x in window(close, 16) { s() }');
  // doctrine [Def] : un def JAMAIS APPELÉ = code mort, non vérifié (typé par site d'appel)
  clean('def dead() = scene {\n' + dots(MAX_SCENE_OPS + 1) + '\n}\nplot close');
});

// ── 9. contenu des contentPrims + refs hôte canvas ──────────────────────────

test('canvas T1 — contenu : positionnel/prop, jamais les deux ; refs hôte', () => {
  clean('text "hello" { at: (bar.i, high + 8px), size: 12 }');
  clean('text { at: (bar.i, high), content: "hi" }');
  rejects('text "a" { at: (bar.i, high), content: "b" }', 'ErrArg', 'contenu en double');
  rejects('text { at: (bar.i, high) }', 'ErrArg', 'text sans contenu');
  rejects('text 42 { at: (bar.i, high) }', 'ErrArg', 'contenu non-string');
  clean('sparkline close { at: (screen.cx, screen.cy), w: 60, h: 20 }');
  // refs hôte : canvas OK / analyse ErrFirewall (complète la surface U7/U8)
  clean('dot { at: (bar.i, close), opacity: if bar.isLast then 1 else 0.4 }');
  rejects('x = if bar.isLast then 1 else 0\nplot x', 'ErrFirewall', 'bar.isLast en analyse');
  clean('dot { at: (chart.lastBar, close), r: 3 }');
  rejects('x = chart.lastBar\nplot close', 'ErrFirewall', 'chart.lastBar en analyse');
  for (const f of ['w', 'h', 'cx', 'cy', 'left', 'right', 'top', 'bottom']) {
    clean(`dot { at: (screen.${f}, screen.h), r: 2 }`, `screen.${f}`);
  }
});

// ── 10. tables canvas.ts : cohérence structurelle (anti-drift) ──────────────

test('canvas T1 — tables : props partagées, contentPrims, splitAnchor, sceneBudget pur', () => {
  // le modèle de props partagé couvre exactement le set gelé §5 + additifs display
  assert.deepEqual(
    Object.keys(PRIM_PROPS).sort(),
    ['at', 'blend', 'color', 'fill', 'glow', 'h', 'key', 'life', 'opacity', 'paintOrder', 'r', 'rotate', 'size', 'stroke', 'trail', 'w', 'width', 'z'],
    'modèle de props gelé',
  );
  // contentPrims : + content ; shapePrims : jamais
  assert.ok(propsForPrim('text').content, 'text a content');
  assert.ok(!propsForPrim('dot').content, 'dot n’a pas content');
  // chaque générateur a une signature bien formée (params optionnels en QUEUE seulement)
  for (const [name, sig] of Object.entries(CANVAS_BUILTINS)) {
    let seenOpt = false;
    for (const p of sig.params) {
      if (p.opt) seenOpt = true;
      else assert.ok(!seenOpt, `${name} : param requis après un optionnel`);
    }
  }
  // splitAnchor : pur, partagé T1⇄T2
  const at = (src) => {
    const { tree } = parseFlux(src);
    const prog = lowerProgram(src, tree);
    // dot { at: <expr> } → l'expr de la prop
    return prog.stmts[0].style[0].prop.value.expr;
  };
  const a1 = splitAnchor(at('dot { at: high + 8px }'));
  assert.equal(a1.dxPx, 8);
  assert.equal(a1.base.kind, 'Ident');
  const a2 = splitAnchor(at('dot { at: low - 12px }'));
  assert.equal(a2.dxPx, -12);
  assert.equal(splitAnchor(at('dot { at: high + 8px + 2px }')), 'double');
  const a3 = splitAnchor(at('dot { at: close }'));
  assert.equal(a3.dxPx, 0);
  // sceneBudget : oracle pur (spawn compte le PLAFOND de pool, pas le n de burst)
  const src = 'on click -> burst(40) dot { at: (bar.i, close), life: 1s }';
  const { tree } = parseFlux(src);
  const prog = lowerProgram(src, tree);
  const b = sceneBudget(prog.stmts, { cvOf: () => undefined, vecLenOf: () => undefined });
  assert.equal(b.instances, SPAWN_POOL_CAP, 'le plafond entre au budget (§7.3)');
  assert.equal(b.unbounded, null);
});

// ── 11. T2/A-I5 (décision owner) : `at` REQUIS — rejet net, jamais une position devinée ──

test('canvas T2 — at requis : toute primitive positionnelle sans at est rejetée ; backdrop exempt', () => {
  // négatifs : shape, content, spawn, action d'on, groupe — chacun UN ErrArg net
  rejects('dot { r: 4 }', 'ErrArg', 'shapePrim sans at');
  rejects('text "hi" { size: 12 }', 'ErrArg', 'contentPrim sans at');
  rejects('spawn ring { r: 6 -> 24, life: 900ms }', 'ErrArg', 'prim poolée sans at');
  rejects('on click -> dot { r: 2 }', 'ErrArg', 'prim d’action sans at');
  rejects('group { dot { r: 3 } }', 'ErrArg', 'prim de groupe sans at');
  // positifs : backdrop n'a pas de position ; les formes at (x,y) / (y) / y-nu suffisent
  clean('backdrop { fill: neutral, opacity: 10% }');
  clean('dot { at: (bar.i, close), r: 4 }');
  clean('dot { at: (close) }');
  clean('dot { at: close }');
  // anti-cascade : 1 faute racine = 1 message (pas de re-signal par les autres props)
  rejects('circle { r: 4, glow: 8, fill: up }', 'ErrArg', 'une seule faute at-manquant');
});

// ── 12. T2/A0 (owner GO « implémenter les 2 ») : poly n: + path d: ─────────

test('canvas T2 — poly n: : compte de sommets CONST kind-aware 3..POLY_N_MAX', () => {
  clean('poly { at: (bar.i, close), n: 3 }');
  clean('poly { at: (bar.i, close), n: 6, r: 8, fill: up }');
  clean(`poly { at: (bar.i, close), n: ${POLY_N_MAX} }`);
  rejects('poly { at: (bar.i, close), n: 2 }', 'ErrArg', 'n < 3');
  rejects(`poly { at: (bar.i, close), n: ${POLY_N_MAX + 1} }`, 'ErrArg', 'n > cap');
  rejects('poly { at: (bar.i, close), n: 6.5 }', 'ErrArg', 'n non entier');
  rejects('poly { at: (bar.i, close), n: norm(close) }', 'ErrArg', 'n non const');
  // kind-aware (A4-INFO-2 étendu) : un % ou un span à cv entier n'est PAS un compte
  rejects('poly { at: (bar.i, close), n: 300% }', 'ErrArg', 'ratio ≠ compte');
  rejects('poly { at: (bar.i, close), n: 3 bars }', 'ErrArg', 'span ≠ compte');
  // n reste hors modèle des AUTRES prims (le set clos ne fuit pas)
  rejects('dot { at: (bar.i, close), n: 6 }', 'ErrArg', 'n inconnu sur dot');
});

test('canvas T2 — path d: : LITTÉRAL du sous-ensemble clos M/L/Q/C/Z (jamais calculé)', () => {
  clean('path { at: (screen.cx, screen.cy), d: "M 0 0 L 10 5 Z" }');
  clean('path { at: (bar.i, close), d: "M0,0Q4 4 8 8C1 2 3 4 5 6Z" }');
  rejects('path { at: (bar.i, close), d: "L 0 0" }', 'ErrArg', 'ne commence pas par M');
  rejects('path { at: (bar.i, close), d: "M 0 0 l 1 1" }', 'ErrArg', 'relatif (minuscule) hors sous-ensemble');
  rejects('path { at: (bar.i, close), d: "M 0 0 A 1 1 0 0 0 5 5" }', 'ErrArg', 'arc hors sous-ensemble');
  rejects('path { at: (bar.i, close), d: "M 0 0 L 1e3 0" }', 'ErrArg', 'exposant interdit');
  rejects('path { at: (bar.i, close), d: "" }', 'ErrArg', 'tracé vide');
  // JAMAIS une string calculée — la surface d'injection est fermée par construction
  rejects('s = "M 0 0 Z"\npath { at: (bar.i, close), d: s }', 'ErrArg', 'd: lié (non littéral)');
  // d reste hors modèle des autres prims
  rejects('rect { at: (bar.i, close), d: "M 0 0 Z" }', 'ErrArg', 'd inconnu sur rect');
});

// ── 13. T2/A4-INFO-2 : comptes repeat/burst kind-aware (comme every) ────────

test('canvas T2 — comptes kind-aware : un %/span à cv entier n’est pas un compte', () => {
  rejects('repeat 300% as i { dot { at: (bar.i, close) } }', 'ErrSceneBudget', 'repeat ratio');
  rejects('repeat 3 bars as i { dot { at: (bar.i, close) } }', 'ErrSceneBudget', 'repeat span');
  rejects('on click -> burst(200%) dot { at: (bar.i, close) }', 'ErrSceneBudget', 'burst ratio');
  rejects('on click -> burst(4 bars) dot { at: (bar.i, close) }', 'ErrSceneBudget', 'burst span');
  // contrôles : les comptes nus restent verts (0 admis sur repeat, 1 sur burst)
  clean('repeat 3 as i { dot { at: (bar.i, close) } }');
  clean('repeat 0 as i { dot { at: (bar.i, close) } }');
  clean('on click -> burst(1) dot { at: (bar.i, close) }');
});

// ── BLINDAGE r18 : bornes/branches débusquées par le balayage de mutation ────
// (sweep exhaustif pré-round-18 : chaque site ci-dessous avait un mutant SURVIVANT)

test('canvas T2 — blindage r18 : propsForPrim — n:/d:/content par CLASSE, jamais ailleurs', () => {
  assert.ok(propsForPrim('poly').n && !propsForPrim('poly').d, 'poly : n sans d');
  assert.ok(propsForPrim('path').d && !propsForPrim('path').n, 'path : d sans n');
  for (const p of ['text', 'image', 'svg']) {
    const t = propsForPrim(p);
    assert.ok(t.content && !t.n && !t.d, `${p} : content, jamais n:/d:`);
  }
  assert.ok(propsForPrim('line').at.pairable && !propsForPrim('line').n && !propsForPrim('line').d, 'line : segment pur');
  const dot = propsForPrim('dot');
  assert.ok(!dot.n && !dot.d && !dot.content, 'dot : table de base');
});

test('canvas T2 — blindage r18 : litDurMs/litSpanBars/litPxValue — bornes exactes + illisibles', () => {
  assert.equal(litDurMs('0s'), 0, 'durée 0 LISIBLE (la politique > 0 vit à l’inférence)');
  assert.equal(litDurMs('0.5ms'), 0.5);
  assert.equal(litDurMs('5px'), null, 'suffixe absent — le garde !m ne throw JAMAIS');
  assert.equal(litDurMs('bars'), null, 'mantisse illisible (matche via le suffixe s)');
  assert.equal(litDurMs('1e309s'), null, 'dépassement jugé sur le produit');
  assert.equal(litSpanBars('0 bars'), 0);
  assert.equal(litSpanBars('3 bar'), 3, 'singulier accepté (bars?)');
  assert.equal(litSpanBars('5px'), null, 'suffixe absent — le garde !m ne throw JAMAIS');
  assert.equal(litSpanBars('1e309 bars'), null);
  assert.equal(litPxValue('0px'), 0);
  assert.equal(litPxValue('-1px'), null, 'non-signé par construction (le signe vient de l’ancre)');
  assert.equal(litPxValue('1e309px'), null);
});

test('canvas T2 — blindage r18 : every — médiation par bind, illisible, messages Dur/Span EXACTS', () => {
  clean('d = 2s\non every(d) -> pulse', 'durée MÉDIÉE par un bind : jamais la branche littérale');
  const ill = errors(analyze('on every(1e309s) -> pulse'));
  assert.equal(ill.length, 1);
  assert.ok(ill[0].message.includes('illisible'), ill[0].message);
  const dur0 = errors(analyze('on every(0s) -> pulse'));
  assert.ok(dur0[0].message.includes('STRICTEMENT positive'), `message DUR pour un Dur : ${dur0[0].message}`);
  const span0 = errors(analyze('on every(0 bars) -> pulse'));
  assert.ok(span0[0].message.includes('ENTIER ≥ 1'), `message SPAN pour un Span : ${span0[0].message}`);
});

test('canvas T2 — blindage r18 : poly n: — bornes 3..cap BILATÉRALES, anti-cascade, cv 0 affiché', () => {
  clean('poly { at: (bar.i, close), n: 3, r: 4 }');
  assert.equal(POLY_N_MAX, 64, 'borne pinnée EN DUR ci-dessous — bump conscient exigé');
  clean('poly { at: (bar.i, close), n: 64, r: 4 }', 'n = POLY_N_MAX exact accepté');
  rejects('poly { at: (bar.i, close), n: 2, r: 4 }', 'ErrArg');
  rejects('poly { at: (bar.i, close), n: 65, r: 4 }', 'ErrArg');
  rejects('poly { at: (bar.i, close), n: zz, r: 4 }', 'ErrUnbound', 'poison ⇒ SILENCE du check n (anti-cascade)');
  const n0 = errors(analyze('poly { at: (bar.i, close), n: 0, r: 4 }'));
  assert.ok(n0[0].message.includes('reçu 0'), `cv 0 affiché (?? — pas ||) : ${n0[0].message}`);
});

test('canvas T2 — blindage r18 : ancre + 0px — un décalage NUL est lisible (?? — pas ||)', () => {
  clean('dot { at: (bar.i, close + 0px), r: 2 }');
  clean('dot { at: (bar.i, close - 0px), r: 2 }');
});

test('canvas-infer V2-r2 — repeat : le TRIO s\'infère (schéma REPEAT_PROPS), le reste = ErrArg par-clé actionnable', () => {
  // HIGH A-r3 (lot T7F) : l'infer passait un schéma null ⇒ « repeat ne porte pas de
  // props » en bloc — la capacité V2 était PROD-INATTEIGNABLE (le driver gate sur les
  // diags avant le lowering). Désormais : trio accepté (props en contexte CANVAS,
  // parité group — gens cosmétiques légaux), autres clés = rejet PAR-CLÉ.
  clean('repeat 3 as k {\n  opacity: 0.5\n  rotate: 15\n  scale: 2\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  clean('repeat 3 as k {\n  opacity: 0.3 + k / 10\n  dot { at: (bar.i, close), r: 4 + k }\n}'); // k-dépendant
  clean('repeat 2 as k {\n  opacity: throb(0.4)\n  dot { at: (bar.i, close), r: 4 }\n}'); // gen cosmétique (contexte canvas)
  clean('repeat 3 as k {\n  stagger: 0.4\n  dot { at: (bar.i, close), r: 4 + k }\n}'); // stagger HONORÉ (union T5-CORE — AN-6)
  clean('repeat 3 as k {\n  stagger\n  dot { at: (bar.i, close), r: 4 + k }\n}'); // drapeau nu (flag)
  for (const [prop, src] of [
    ['at', 'at: (screen.cx, screen.cy)'], ['blend', 'blend: add'], ['clip', 'clip'],
  ]) {
    rejects(`repeat 2 as k {\n  ${src}\n  dot { at: (bar.i, close), r: 4 }\n}`, 'ErrArg', new RegExp(`prop inconnue « ${prop} » sur repeat — props légales : opacity rotate scale stagger`));
  }
  rejects('repeat 2 as k {\n  zz: 1\n  dot { at: (bar.i, close), r: 4 }\n}', 'ErrArg', /prop inconnue « zz » sur repeat/);
  rejects('repeat 2 as k {\n  opacity: 0.5\n  opacity: 0.8\n  dot { at: (bar.i, close), r: 4 }\n}', 'ErrArg', /dupliquée sur repeat/);
  // le poly-plan du corps reste INTACT (le ruban d'analyse ne force pas le canvas)
  clean('repeat 3 as k {\n  plot ema(close, 8 * (k + 1))\n}');
});

// ── T7.a a2 — 'animable' (ex-'any') : spring/hold/lerp typent leurs arguments ──

test('canvas T7.a — animable : scalaire (dimensionné compris) ∪ color, rien d’autre', () => {
  // positifs : le bord d'état (spring/hold de data — en POSITION DE COORDONNÉE, l'axe
  // accepte le dimensionné ; en scalaire de style, price ferait ErrDim par design),
  // la couleur (unsup propre au lowering v1 — réouverture colorMix T7.e), les
  // combinateurs scalaires
  clean('circle { at: (spring(close)), r: 4 }');
  clean('dot { at: (bar.i, hold(high, 2s)), r: 4 }');
  clean('dot { at: (bar.i, close), fill: spring(up) }');
  clean('dot { at: (bar.i, close), glow: lerp(2, 24, throb(0.4)) }');
  // négatifs : string/vec/scène ne sont JAMAIS animables — ErrArg net à la racine
  rejects('dot { at: (bar.i, close), r: spring("hello") }', 'ErrArg', 'spring(string)');
  rejects('dot { at: (bar.i, close), r: spring([1, 2]) }', 'ErrArg', 'spring(vec)');
  rejects('dot { at: (bar.i, close), glow: lerp("a", 24, 0.4) }', 'ErrArg', 'lerp(string, …)');
  assert.match(JSON.stringify(analyze('dot { at: (bar.i, close), r: spring("hello") }').diagnostics),
    /ANIMABLE/, 'le message nomme la classe attendue');
});

// ── T7.a purge r1'' — coords de path bornées à la SURFACE LÉGALE (choke parsePathData) ──

test('canvas T7.a purge r1\'\' : coordonnée de path d: hors gamme — ErrArg au parse (surface légale fermée)', () => {
  // A'' : une coord à ~300 chiffres est parseable (PATH_DATA_MAX_LEN 4096) ⇒ 1e300
  // fini au plan SANS aucun diag — la magnitude se borne au choke source-unique
  // parsePathData (typage ⇄ lowering ⇄ miroir validateur).
  const big = '9'.repeat(300);
  rejects(`path { at: (bar.i, close), d: "M 0 0 L ${big} 0 Z" }`, 'ErrArg', 'coord path ~1e300');
  assert.match(JSON.stringify(analyze(`path { at: (bar.i, close), d: "M 0 0 L ${big} 0 Z" }`).diagnostics),
    /hors gamme du plan/, 'le message nomme la gamme');
  clean('path { at: (bar.i, close), d: "M 0 0 L 10 5 Q 1 2 3 4 C 1 2 3 4 5 6 Z" }');
});
