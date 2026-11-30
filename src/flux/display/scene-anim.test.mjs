// src/flux/display/scene-anim.test.mjs — P3-T5.a : le CONTRAT d'animation (courbes de
// référence + extraction compile). Matrices exactes aux BORNES (la loi du settle
// ease(1)=1, les frontières u=0/1/1+ε, les 4 patterns × canaux × wrappers) ; les
// valeurs de courbe intermédiaires se pinnent à BRACKET (jamais un byte-pin — §2.2
// hors-oracle), les bornes/settles se pinnent EXACT (===).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ANIM_SLOTS, ANIM_CH, ANIM_KIND, ANIM_EASE, packSel,
  RAMP_MS, THROB_S, SPRING_MS, SPRING_DECAY, NOISE_MS, NOISE_WRAP, NOW_WRAP, STAGGER_SPREAD, STAGGER_MAX,
  BOUNCE_PX, PULSE_PX, SHAKE_PX, SHAKE_CYC, EFFECT_KIND, EFFECT_CH,
  inOutCubic, cubicBezier01, springCurveEase, noiseHash, valueNoise, easeApply, curveValue,
  TIME_GENS, LIVE_GENS, pvHasTimeGen, extractSceneAnim, mixPaintProg, fadePaintProg, nestedFadeMix, SEL_AUXBASE, KCH,
  ephBatchAnimOK, SEL_WHENGATE, SEL_GATEDIR, GLOW_PX, GLOW_EXT,
} from './scene-anim.ts';
import { compileDrawProgram } from './draw-list.ts';

// ── helpers DrawPV (les r-formes du draw-list) ───────────────────────────────
const N = (v) => ({ r: 'num', v });
const COL = (c) => ({ r: 'col', c });
const DUR = (ms) => ({ r: 'dur', ms });
const GEN = (g, args = []) => ({ r: 'gen', g, args });
const MOD = (a, op, b) => ({ r: 'mod', op, a, b });
const NEG = (a) => ({ r: 'neg', a });
const PAIR = (a, b) => ({ r: 'pair', a, b });
const PER = (...vals) => ({ r: 'per', vals });
const COORD = (x, y, space = 'data') => ({ r: 'coord', x, y, space });
const ANCHOR = (base, dxPx) => ({ r: 'anchor', base, dxPx });
const ND = (props, o = {}) => ({ op: 0, t: 'dot', parent: -1, perBar: false, key: null, when: null, count: null, props, ...o });

const FIN = ANIM_KIND.fin;

// ═══ §A — courbes de référence ═══════════════════════════════════════════════

test('anim A1 : LA LOI DU SETTLE — toute finie vaut EXACTEMENT 1 à u ≥ 1, 0 à u ≤ 0 (4 eases × bornes)', () => {
  for (const ease of [ANIM_EASE.linear, ANIM_EASE.smooth, ANIM_EASE.inOutCubic, ANIM_EASE.outBack]) {
    assert.equal(curveValue(FIN, ease, 1), 1, `ease ${ease} : c(1) = 1 EXACT (le settle byte-exact du reveal)`);
    assert.equal(curveValue(FIN, ease, 1.5), 1, `ease ${ease} : c(1.5) = 1 (clamp haut)`);
    assert.equal(curveValue(FIN, ease, 0), 0, `ease ${ease} : c(0) = 0 EXACT`);
    assert.equal(curveValue(FIN, ease, -0.25), 0, `ease ${ease} : horloge négative = 0 (pré-naissance)`);
  }
  // spring settle EXACT aussi (finie amortie)
  assert.equal(curveValue(ANIM_KIND.spring, 0, 1), 1, 'spring : c(1) = 1 EXACT');
  assert.equal(curveValue(ANIM_KIND.spring, 0, 42), 1, 'spring : c(42) = 1');
  assert.equal(curveValue(ANIM_KIND.spring, 0, 0), 0, 'spring : c(0) = 0 (1 − e⁰·cos 0)');
});

test('anim A1bis (T7.d #6) : ease PRE = pass-through NON-CLAMPÉ — overshoot springCurve & anticipation survivent', () => {
  // #6 : `pre` = le CPU a déjà pré-easé la valeur EXACTE ; curveValue la renvoie telle quelle
  // (miroir du shader `if (e == 15u) return clock`). Le TEMPS d'entrée est clampé [0,1] à
  // l'overlay (scene-overlay:498) ; la VALEUR de sortie ne l'est PAS (sinon l'overshoot est écrasé).
  for (const x of [-0.3, -1e-9, 0, 0.5, 1, 1.164, 1.5, 2]) {
    assert.equal(curveValue(FIN, ANIM_EASE.pre, x), x, `pre : c(${x}) = ${x} (pass-through, jamais clampé)`);
  }
  // concret : un springCurve à son pic analytique (u* = 0,2049) DÉPASSE 1 — avant #6, écrasé à 1
  const peak = springCurveEase(1, 2, 0.20488661584648646); // SPRING_OSC = 2
  assert.ok(peak > 1.1 && peak < 1.2, `springCurve pic ≈ 1,164 (mesuré ${peak})`);
  assert.equal(curveValue(FIN, ANIM_EASE.pre, peak), peak, 'le pic springCurve pré-easé traverse curveValue INTACT (#6)');
  // anticipation : un bezier « back » (y1 < 0) dippe sous 0 en début de course — pre le laisse passer
  const dip = cubicBezier01(0.68, -0.55, 0.265, 1.55, 0.12);
  assert.ok(dip < 0, `bezier anticipation dippe <0 (mesuré ${dip})`);
  assert.equal(curveValue(FIN, ANIM_EASE.pre, dip), dip, "l'anticipation bezier pré-easée traverse INTACT (#6)");
  // NON-RÉGRESSION : un ease NON-pre reste clampé (contraste avec A1 — seul `pre` change)
  assert.equal(curveValue(FIN, ANIM_EASE.smooth, 1.164), 1, 'smooth (non-pre) : 1,164 → 1 CLAMPÉ (inchangé)');
  assert.equal(curveValue(FIN, ANIM_EASE.smooth, -0.3), 0, 'smooth (non-pre) : −0,3 → 0 CLAMPÉ (inchangé)');
});

test('anim A2 : eases in-shader — valeurs mi-course (brackets) + monotonie linear + overshoot outBack', () => {
  assert.equal(easeApply(ANIM_EASE.linear, 0.5), 0.5);
  assert.equal(easeApply(ANIM_EASE.smooth, 0.5), 0.5, 'smoothstep est symétrique');
  assert.equal(easeApply(ANIM_EASE.inOutCubic, 0.5), 0.5, 'inOutCubic est symétrique');
  assert.ok(Math.abs(easeApply(ANIM_EASE.smooth, 0.25) - 0.15625) < 1e-12, 't²(3−2t) @ 0.25');
  assert.ok(Math.abs(easeApply(ANIM_EASE.inOutCubic, 0.25) - 0.0625) < 1e-12, '4t³ @ 0.25');
  // outBack : dépasse 1 en vol (c'est SA sémantique), atterrit exactement à 1 (A1)
  let overshoot = 0;
  for (let i = 0; i <= 40; i++) overshoot = Math.max(overshoot, easeApply(ANIM_EASE.outBack, i / 40));
  assert.ok(overshoot > 1.05 && overshoot < 1.15, `outBack déborde en vol (max ${overshoot})`);
  // pre/inconnu = identité (le progress arrive déjà easé du CPU)
  assert.equal(easeApply(ANIM_EASE.pre, 0.37), 0.37);
  assert.equal(easeApply(9, 0.37), 0.37);
});

test('anim A3 : périodiques — throb/sin/tri/saw aux points cardinaux (exacts arithmétiques, brackets libm)', () => {
  // throb ∈ [0,1] : (1−cos 2πφ)/2
  assert.equal(curveValue(ANIM_KIND.throb, 0, 0), 0);
  assert.ok(Math.abs(curveValue(ANIM_KIND.throb, 0, 0.5) - 1) < 1e-12);
  assert.ok(Math.abs(curveValue(ANIM_KIND.throb, 0, 0.25) - 0.5) < 1e-12);
  assert.ok(Math.abs(curveValue(ANIM_KIND.throb, 0, 1.25) - curveValue(ANIM_KIND.throb, 0, 0.25)) < 1e-12, 'périodicité (frac)');
  // sin ∈ [−1,1] — la leçon T4.a : detSin(π) ≈ 1e-16, bracket jamais ===
  assert.equal(curveValue(ANIM_KIND.sin, 0, 0), 0);
  assert.ok(Math.abs(curveValue(ANIM_KIND.sin, 0, 0.25) - 1) < 1e-12);
  assert.ok(Math.abs(curveValue(ANIM_KIND.sin, 0, 0.5)) < 1e-12);
  assert.ok(Math.abs(curveValue(ANIM_KIND.sin, 0, 0.75) + 1) < 1e-12);
  // tri : EXACT (pure arithmétique) — 0→0, ¼→1, ½→0, ¾→−1
  assert.equal(curveValue(ANIM_KIND.tri, 0, 0), 0);
  assert.equal(curveValue(ANIM_KIND.tri, 0, 0.25), 1);
  assert.equal(curveValue(ANIM_KIND.tri, 0, 0.5), 0);
  assert.equal(curveValue(ANIM_KIND.tri, 0, 0.75), -1);
  assert.equal(curveValue(ANIM_KIND.tri, 0, 1.75), -1, 'périodicité tri');
  // saw : −1 → +1, dent à la période
  assert.equal(curveValue(ANIM_KIND.saw, 0, 0), -1);
  assert.equal(curveValue(ANIM_KIND.saw, 0, 0.5), 0);
  assert.equal(curveValue(ANIM_KIND.saw, 0, 0.75), 0.5);
  assert.equal(curveValue(ANIM_KIND.saw, 0, 2.5), 0, 'périodicité saw');
});

test('anim A4 : spring — amortie analytique (overshoot borné, décroissance, settle A1)', () => {
  const c = (u) => curveValue(ANIM_KIND.spring, 0, u);
  let overshoot = 0;
  for (let i = 0; i <= 100; i++) overshoot = Math.max(overshoot, c(i / 100));
  assert.ok(overshoot > 1.13 && overshoot < 1.18, `dépassement pro ≈ 16,4 % (pic ANALYTIQUE à u* = 0,2049 : tan 4πu* = −8/4π — mesuré ${overshoot})`);
  assert.ok(Math.abs(c(0.8) - 1) < Math.abs(c(0.32) - 1), 'l\'enveloppe décroît (e^-8u)');
  assert.ok(c(0.05) > 0 && c(0.05) < 1, 'départ progressif');
});

test('anim A5 : hold — créneau exact (u=1 DANS la fenêtre, 1+ε dehors, négatif dehors)', () => {
  const c = (u) => curveValue(ANIM_KIND.hold, 0, u);
  assert.equal(c(0), 1);
  assert.equal(c(0.999), 1);
  assert.equal(c(1), 1, 'la borne ≥ (frontières exactes — la règle TTL T4.b)');
  assert.equal(c(1.0000001), 0);
  assert.equal(c(-0.001), 0, 'avant le bord = 0');
});

test('anim A6 : transitoires d\'effet — bounce/pulse/shake : c(0)=0, c(≥1)=0 (le repos EST le settle)', () => {
  for (const kind of [ANIM_KIND.bounce, ANIM_KIND.pulse, ANIM_KIND.shake]) {
    assert.equal(curveValue(kind, 0, 0), 0, `kind ${kind} : départ 0`);
    assert.equal(curveValue(kind, 0, 1), 0, `kind ${kind} : settle 0 (jamais de re-bake)`);
    assert.equal(curveValue(kind, 0, 3), 0, `kind ${kind} : après = 0`);
  }
  // bounce : 3 demi-arches amorties — signe alterné, premier lobe positif
  assert.ok(Math.abs(curveValue(ANIM_KIND.bounce, 0, 1 / 6) - (5 / 6)) < 1e-12, 'lobe 1 : (1−u)·sin(π/2)');
  assert.ok(Math.abs(curveValue(ANIM_KIND.bounce, 0, 0.5) - (-0.5)) < 1e-12, 'lobe 2 négatif : sin(1.5π)');
  // pulse : jamais négatif (une seule arche)
  for (let i = 0; i <= 20; i++) assert.ok(curveValue(ANIM_KIND.pulse, 0, i / 20) >= 0, 'pulse ≥ 0');
  assert.ok(Math.abs(curveValue(ANIM_KIND.pulse, 0, 0.5) - 0.5) < 1e-12, 'pic pulse (1−.5)·sin(π/2)');
  // shake : oscille des DEUX côtés (SHAKE_CYC cycles)
  let lo = 0, hi = 0;
  for (let i = 0; i <= 80; i++) { const v = curveValue(ANIM_KIND.shake, 0, i / 80); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert.ok(hi > 0.4 && lo < -0.4, `le shake secoue bilatéral (${lo}..${hi})`);
});

test('anim A7 : noise — value-noise 1D déterministe, borné, continu, treillis exact', () => {
  for (let i = -8; i <= 8; i++) {
    const h = noiseHash(i);
    assert.ok(h >= -1 && h <= 1, 'hash ∈ [−1,1]');
    assert.equal(h, noiseHash(i), 'déterministe (jamais Math.random — la règle maison)');
    assert.equal(valueNoise(i), h, 'au nœud du treillis, le noise EST le hash');
  }
  for (let i = 0; i <= 64; i++) {
    const t = i * 0.37;
    const v = valueNoise(t);
    assert.ok(v >= -1 && v <= 1, 'borné');
    assert.ok(Math.abs(valueNoise(t + 1e-5) - v) < 1e-3, 'continu (lissage smoothstep)');
  }
  assert.notEqual(noiseHash(3), noiseHash(4), 'les cellules varient');
});

test('anim A-T7J1 : signaux VIFS — now = IDENTITÉ raw-clock, rand = hash-flicker ∈ [0,1] (miroir WGSL exact)', () => {
  // now : c(clock) = clock TEL QUEL (le miroir de `if (kind == 12u) return clock`) —
  // K·c = K·elapsed_sec (spin continu). Jamais clampé, jamais wrappé ICI (le wrap
  // NOW_WRAP est l'affaire du CPU à l'écriture du slot — overlay).
  for (const x of [0, 0.25, 1, 1.5, 42, 4095.75, -0.5]) {
    assert.equal(curveValue(ANIM_KIND.now, 0, x), x, `now : c(${x}) = ${x} (identité)`);
  }
  assert.equal(curveValue(ANIM_KIND.now, ANIM_EASE.smooth, 7), 7, "l'ease est IGNORÉE (identité — linear au progOf)");
  // rand : c(clock) = (noiseHash(⌊clock⌋)+1)/2 — borné [0,1], PALIER par ms entière
  // (⌊·⌋ : même valeur sur [n, n+1)), déterministe, décorrélé entre entiers voisins.
  for (const ms of [0, 1, 16, 17, 1000, 12345]) {
    const v = curveValue(ANIM_KIND.rand, 0, ms);
    assert.ok(v >= 0 && v <= 1, `rand ∈ [0,1] @${ms}`);
    assert.equal(v, (noiseHash(ms) + 1) * 0.5, 'rand = le hash maison recentré (noiseHash ≡ animHash WGSL bit-à-bit)');
    assert.equal(curveValue(ANIM_KIND.rand, 0, ms + 0.75), v, 'palier : même valeur sur toute la ms (⌊clock⌋)');
  }
  assert.notEqual(curveValue(ANIM_KIND.rand, 0, 16), curveValue(ANIM_KIND.rand, 0, 17), 'deux frames (ms ≠) ⇒ deux valeurs (le flicker)');
  // seed ⊕ CPU (⌊ms⌋ ^ seed à l'écriture du slot) : la RÉFÉRENCE reste la même courbe —
  // deux clocks xorés distincts rendent des valeurs distinctes (séquences décorrélées)
  assert.notEqual(curveValue(ANIM_KIND.rand, 0, 1000 ^ 7), curveValue(ANIM_KIND.rand, 0, 1000), 'seedé ≠ nu au même instant (le ⊕ décale la séquence)');
});

test('anim A8 : cubicBezier01 — contrôle linéaire ≡ identité, bornes exactes, monotone au défaut CSS', () => {
  assert.equal(cubicBezier01(0.25, 0.1, 0.25, 1, 0), 0);
  assert.equal(cubicBezier01(0.25, 0.1, 0.25, 1, 1), 1);
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    assert.ok(Math.abs(cubicBezier01(1 / 3, 1 / 3, 2 / 3, 2 / 3, t) - t) < 1e-6, `bezier linéaire @${t} ≈ t`);
  }
  let prev = -1;
  for (let i = 0; i <= 40; i++) {
    const v = cubicBezier01(0.25, 0.1, 0.25, 1, i / 40);
    assert.ok(v >= prev - 1e-9, 'ease CSS défaut : monotone');
    prev = v;
  }
  // springCurveEase : bornes exactes + défauts sûrs (k/d dégénérés → repli)
  assert.equal(springCurveEase(2, 3, 0), 0);
  assert.equal(springCurveEase(2, 3, 1), 1);
  assert.equal(springCurveEase(0, -1, 1), 1, 'params dégénérés = repli, jamais NaN');
  assert.ok(Number.isFinite(springCurveEase(0, 0, 0.5)));
});

test('anim A9 : packSel — encodage entier exact f32 (ease·256 + kind·16 + canal), round-trip', () => {
  for (const [ch, kind, ease] of [[0, 1, 0], [7, 11, 3], [4, 8, 15], [1, 2, 1]]) {
    const sel = packSel(ch, kind, ease);
    assert.equal(sel, Math.fround(sel), 'entier exact en f32');
    assert.equal(sel % 16, ch, 'canal récupérable');
    assert.equal(Math.floor(sel / 16) % 16, kind, 'kind récupérable');
    assert.equal(Math.floor(sel / 256), ease, 'ease récupérable');
  }
  assert.equal(packSel(0, 0, 0), 0, 'slot inerte = 0 (le défaut des uniforms)');
  // T7.d #10 — bit 12 (amp-fed) : DISJOINT de canal/kind/ease ; ease récupérable MASQUÉE à &15u (obstacle B)
  for (const [ch, kind, ease] of [[1, 3, 0], [4, 1, 3], [7, 11, 15]]) {
    const plain = packSel(ch, kind, ease, false);
    const fed = packSel(ch, kind, ease, true);
    assert.equal(fed - plain, 4096, 'amp-fed = +4096 (bit 12)');
    assert.equal(fed, Math.fround(fed), 'entier exact en f32 même avec le bit 12');
    assert.deepEqual([fed % 16, Math.floor(fed / 16) % 16, Math.floor(fed / 256) % 16], [ch, kind, ease], 'canal/kind/ease intacts sous le bit 12 (ease via &15u — le bit ne la corrompt PAS)');
    assert.deepEqual([Math.floor(fed / 4096) % 2, Math.floor(plain / 4096) % 2], [1, 0], 'bit 12 = 1 amp-fed / 0 défaut (byte-identique legacy sans amp:feed)');
  }
  assert.equal(ANIM_SLOTS, 3, 'cap gravé — bump conscient exigé (uniforms a0/a1/a2)');
});

// ═══ §B — extraction (patron stateDeps) ══════════════════════════════════════

const one = (props, o) => {
  const anim = extractSceneAnim([ND(props, o)]);
  return anim[0];
};

test('anim B1 : P1..P4 — les 4 patterns × signes × wrappers (K composé exact)', () => {
  // P1 : gen nu
  const p1 = one({ size: GEN('throb', [N(0.4)]) });
  assert.equal(p1.progs.length, 1);
  assert.deepEqual([p1.progs[0].ch, p1.progs[0].kind, p1.progs[0].k, p1.progs[0].ms, p1.progs[0].fin], [ANIM_CH.half, ANIM_KIND.throb, 1, 400, false]);
  assert.equal(p1.dropped, 0);
  // P2 : A ± G (les DEUX ordres, les DEUX signes)
  assert.equal(one({ size: MOD(N(6), '+', GEN('throb', [])) }).progs[0].k, 1, 'A + G');
  assert.equal(one({ size: MOD(N(6), '-', GEN('throb', [])) }).progs[0].k, -1, 'A − G ⇒ −K');
  assert.equal(one({ size: MOD(GEN('throb', []), '-', N(6)) }).progs[0].k, 1, 'G − A garde le signe de G');
  // P3 : K·G (les deux ordres)
  assert.equal(one({ size: MOD(N(4), '*', GEN('throb', [])) }).progs[0].k, 4);
  assert.equal(one({ size: MOD(GEN('throb', []), '*', N(4)) }).progs[0].k, 4);
  // P4 : A ± K·G
  assert.equal(one({ size: MOD(N(6), '+', MOD(N(3), '*', GEN('throb', []))) }).progs[0].k, 3);
  assert.equal(one({ size: MOD(N(6), '-', MOD(N(3), '*', GEN('throb', []))) }).progs[0].k, -3);
  // neg : wrapper de signe (nu + composé)
  assert.equal(one({ size: NEG(GEN('throb', [])) }).progs[0].k, -1);
  assert.equal(one({ size: NEG(MOD(N(2), '*', GEN('throb', []))) }).progs[0].k, -2);
  // neg(num) comme K const
  assert.equal(one({ size: MOD(NEG(N(4)), '*', GEN('throb', [])) }).progs[0].k, -4);
});

test('anim B2 : hors-pattern = BASE compté (jamais un throw, jamais silencieux)', () => {
  // deux gens dans la même prop
  assert.deepEqual([one({ size: MOD(GEN('throb', []), '+', GEN('ramp', [])) }).progs.length, one({ size: MOD(GEN('throb', []), '+', GEN('ramp', [])) }).dropped], [0, 1]);
  // opérateurs hors v1
  assert.equal(one({ size: MOD(N(6), '/', GEN('throb', [])) }).dropped, 1);
  assert.equal(one({ size: MOD(N(6), '%', GEN('throb', [])) }).dropped, 1);
  // K non-const (feed × gen)
  assert.equal(one({ size: MOD(COL(0), '*', GEN('throb', [])) }).dropped, 1);
  // gen NICHÉ dans un gen (lerp(1, 2, throb) — combinateur au-dessus du temporel)
  assert.equal(one({ size: GEN('lerp', [N(1), N(2), GEN('throb', [])]) }).dropped, 1);
  // per ENVELOPPANT le gen (per-rangée de temporels = v1 base)
  assert.equal(one({ size: PER(GEN('throb', []), N(3)) }).dropped, 1);
  // pair racine (segment 2-points) porteur de temps = base
  assert.equal(one({ at: PAIR(COORD(N(0), GEN('throb', [])), COORD(N(1), N(2))) }).dropped, 1);
  // prop sans canal (content, fill paint) — T7.j.4 : glow N'EST PLUS de cette classe
  // (chOfProp('glow') = 14, le driver du halo — voir §T7J4G ci-dessous)
  assert.equal(one({ fill: GEN('spring', [COL(0)]) }).dropped, 1, 'paint : jamais le quartet');
  // when/key porteurs de temps : comptés, jamais animés
  assert.equal(one({}, { when: GEN('ramp', []) }).dropped, 1);
  assert.equal(one({}, { key: GEN('throb', []) }).dropped, 1);
  // nœud sans temporalité → null
  assert.equal(one({ size: N(4), at: COORD({ r: 'bar', dx: 0 }, COL(0)) }), null);
});

test('anim B3 : A per-barre/per-rangée LÉGAL côté A (l\'additif commute avec le packé)', () => {
  // A = colonne feed (per-barre) + G : le delta draw-uniforme s'ajoute à toute barre
  const a = one({ size: MOD(COL(0), '+', GEN('throb', [])) });
  assert.deepEqual([a.progs.length, a.progs[0].k, a.dropped], [1, 1, 0]);
  // A = per (per-rangée) time-free + G : pareil
  const b = one({ size: MOD(PER(N(2), N(4)), '+', GEN('throb', [])) });
  assert.deepEqual([b.progs.length, b.dropped], [1, 0]);
  // self/screen dans A : l'état commute aussi (le rebake re-évalue A, le delta s'ajoute)
  const c = one({ size: MOD({ r: 'self', f: 'glow' }, '+', GEN('throb', [])) });
  assert.equal(c.progs.length, 1);
});

test('anim B4 : coord — composantes @x/@y (chacune son canal), anchor transparent', () => {
  const xy = one({ at: COORD(MOD({ r: 'bar', dx: 0 }, '+', GEN('wave', [GEN('sin'), N(0.5), DUR(2000)])), MOD(COL(0), '+', GEN('throb', []))) });
  assert.equal(xy.progs.length, 2);
  const px = xy.progs.find((p) => p.prop === '@x');
  const py = xy.progs.find((p) => p.prop === '@y');
  assert.deepEqual([px.ch, px.kind, px.k], [ANIM_CH.x, ANIM_KIND.sin, 0.5]);
  assert.deepEqual([py.ch, py.kind], [ANIM_CH.y, ANIM_KIND.throb]);
  // anchor : delta à travers l'ancre (±Npx const transparent)
  const an = one({ at: COORD(null, ANCHOR(MOD(COL(0), '+', GEN('throb', [])), -8)) });
  assert.deepEqual([an.progs.length, an.progs[0].ch], [1, ANIM_CH.y]);
});

test('anim B5 : mapping prop→canal (size/r/w/h/rotate/width) + opacité STRICTE P1/P3', () => {
  assert.equal(one({ r: GEN('throb', []) }).progs[0].ch, ANIM_CH.half);
  assert.equal(one({ w: GEN('throb', []) }).progs[0].ch, ANIM_CH.halfX);
  assert.equal(one({ h: GEN('throb', []) }).progs[0].ch, ANIM_CH.halfY);
  assert.equal(one({ rotate: GEN('wave', [GEN('saw'), N(1), DUR(1000)]) }).progs[0].ch, ANIM_CH.rot);
  assert.equal(one({ width: GEN('throb', []) }, { t: 'line' }).progs[0].ch, ANIM_CH.segW);
  // opacité : P1 et P3 passent (canal MULTIPLICATIF), P2/P4 = base comptée
  assert.deepEqual([one({ opacity: GEN('ramp', [DUR(500)]) }).progs[0].ch, one({ opacity: GEN('ramp', [DUR(500)]) }).progs[0].ms], [ANIM_CH.alpha, 500]);
  assert.equal(one({ opacity: MOD(N(0.5), '*', GEN('throb', [])) }).progs[0].k, 0.5, 'P3 opacité');
  assert.equal(one({ opacity: MOD(N(0.5), '+', GEN('throb', [])) }).dropped, 1, 'P2 opacité = base (multiplicatif sans forme uniforme)');
  assert.equal(one({ opacity: NEG(GEN('throb', [])) }).dropped, 1, 'neg(opacité) = P1 strict refusé (racine ≠ gen)');
});

test('anim B6 : la table des gens — durées/périodes/K par générateur (défauts + args)', () => {
  // ramp : linear, durée défaut 300, arg dur
  const r1 = one({ opacity: GEN('ramp', []) }).progs[0];
  assert.deepEqual([r1.kind, r1.ease, r1.ms, r1.fin, r1.settleZero], [FIN, ANIM_EASE.linear, RAMP_MS, true, false]);
  assert.equal(one({ opacity: GEN('ramp', [DUR(900)]) }).progs[0].ms, 900);
  // sweep : K = b−a, ease smooth, fin
  const sw = one({ size: GEN('sweep', [PAIR(N(3), N(11)), DUR(2000)]) }).progs[0];
  assert.deepEqual([sw.kind, sw.ease, sw.k, sw.ms, sw.fin], [FIN, ANIM_EASE.smooth, 8, 2000, true]);
  // sweep composé : 2 × (b−a)
  assert.equal(one({ size: MOD(N(2), '*', GEN('sweep', [PAIR(N(3), N(11)), DUR(100)])) }).progs[0].k, 16);
  // sweep de feeds (pair non-const) = per-instance → base (registre T6-runtime)
  assert.equal(one({ size: GEN('sweep', [PAIR(COL(0), COL(1)), DUR(100)]) }).dropped, 1);
  // tween : ease nommée in-shader / appliquée pré-easée
  const t1 = one({ size: GEN('tween', [PAIR(N(0), N(10)), DUR(300), GEN('outBack')]) }).progs[0];
  assert.deepEqual([t1.ease, t1.k], [ANIM_EASE.outBack, 10]);
  const t2 = one({ size: GEN('tween', [PAIR(N(0), N(10)), DUR(300), GEN('cubicBezier', [N(0.25), N(0.1), N(0.25), N(1)])]) }).progs[0];
  assert.deepEqual([t2.ease, t2.easeName, t2.easeArgs], [ANIM_EASE.pre, 'cubicBezier', [0.25, 0.1, 0.25, 1]]);
  const t3 = one({ size: GEN('tween', [PAIR(N(0), N(10)), DUR(300), GEN('outBack', [N(2.5)])]) }).progs[0];
  assert.deepEqual([t3.ease, t3.easeName, t3.easeArgs], [ANIM_EASE.pre, 'outBack', [2.5]], 'outBack(s custom) = pré-easé');
  const t4 = one({ size: GEN('tween', [PAIR(N(0), N(10)), DUR(300)]) }).progs[0];
  assert.equal(t4.ease, ANIM_EASE.smooth, 'ease absente = smooth');
  // wave : kind du gen-0-arg ré-encodé, K = k·amp, période requise
  const w1 = one({ size: GEN('wave', [GEN('tri'), N(4), DUR(1500)]) }).progs[0];
  assert.deepEqual([w1.kind, w1.k, w1.ms, w1.fin], [ANIM_KIND.tri, 4, 1500, false]);
  assert.equal(one({ size: MOD(N(2), '*', GEN('wave', [GEN('sin'), N(4), DUR(1500)])) }).progs[0].k, 8, 'K composé × amp');
  assert.equal(one({ size: GEN('wave', [{ r: 'token', t: 'sin' }, N(4), DUR(1500)]) }).dropped, 1, 'token legacy (forge) = base');
  // T7.d #10 — amp:feed (v1) : amp = COLONNE per-instance ({r:col}) ⇒ prog ampFeed, K amp-LIBRE (l'amplitude
  // chevauche i_amp au kernel, gate bit sel 12), ampRef porte la colonne. (Avant T7.d : dropped=1 → BASE.)
  const wf = one({ size: GEN('wave', [GEN('sin'), COL(0), DUR(1500)]) });
  assert.deepEqual([wf.progs.length, wf.dropped], [1, 0], 'amp:feed = UN prog transporté, jamais dropped');
  assert.deepEqual([wf.progs[0].kind, wf.progs[0].k, wf.progs[0].ampFeed], [ANIM_KIND.sin, 1, true], 'ampFeed=true, K amp-LIBRE (1, pas k·amp)');
  assert.deepEqual([wf.progs[0].ampRef.r, wf.progs[0].ampRef.c], ['col', 0], 'ampRef = la colonne feed {r:col, c:0}');
  // amp non-const NI colonne (mod/pair) reste hors v1 = BASE
  assert.equal(one({ size: GEN('wave', [GEN('sin'), MOD(COL(0), '*', N(2)), DUR(1500)]) }).dropped, 1, 'amp = expression (mod) ≠ colonne nue = base (registre)');
  // throb : période en SECONDES (scalaire), défaut THROB_S
  assert.equal(one({ size: GEN('throb', []) }).progs[0].ms, THROB_S * 1000);
  assert.equal(one({ size: GEN('throb', [N(0.4)]) }).progs[0].ms, 400);
  // spring : runtime (from/to au tick), durée = SPRING_MS/k
  const sp = one({ size: GEN('spring', [COL(0)]) }).progs[0];
  assert.deepEqual([sp.kind, sp.needsRuntime, sp.ms, sp.fin], [ANIM_KIND.spring, true, SPRING_MS, true]);
  assert.equal(one({ size: GEN('spring', [COL(0), N(2)]) }).progs[0].ms, SPRING_MS / 2);
  assert.equal(one({ size: MOD(N(3), '*', GEN('spring', [COL(0)])) }).progs[0].k, 3, 'K d\'auteur porté (le (to−from) runtime s\'y multiplie)');
  // hold : créneau K=v, settleZero (le repos est le bake — jamais de re-bake)
  const h1 = one({ size: GEN('hold', [N(9), DUR(150)]) }).progs[0];
  assert.deepEqual([h1.kind, h1.k, h1.ms, h1.fin, h1.settleZero], [ANIM_KIND.hold, 9, 150, true, true]);
  assert.equal(one({ size: GEN('hold', [COL(0), DUR(150)]) }).dropped, 1, 'hold(feed) = base');
  // noise : K = k·s, période 1000/v
  const n1 = one({ size: GEN('noise', []) }).progs[0];
  assert.deepEqual([n1.kind, n1.k, n1.ms], [ANIM_KIND.noise, 1, NOISE_MS]);
  const n2 = one({ size: GEN('noise', [N(2), N(4)]) }).progs[0];
  assert.deepEqual([n2.k, n2.ms], [2, 250]);
  assert.equal(one({ size: GEN('noise', [N(2), N(0)]) }).dropped, 1, 'vélocité 0 = base');
});

test('anim B7 : stagger — héritage du PLUS PROCHE ancêtre, drapeau/scalaire/clamp, NodeAnim sans progs', () => {
  const G = (props, parent = -1, t = 'group') => ({ op: 0, t, parent, perBar: false, key: null, when: null, count: null, props });
  // drapeau nu (lowering : const 1) = spread défaut
  const a = extractSceneAnim([G({ stagger: N(1) }), ND({ size: GEN('throb', []) }, { parent: 0 })]);
  assert.equal(a[1].spread, STAGGER_SPREAD, 'l\'enfant hérite');
  assert.equal(a[0].spread, STAGGER_SPREAD, 'le conteneur se marque aussi');
  // scalaire custom + clamp
  assert.equal(extractSceneAnim([G({ stagger: N(0.3) }), ND({}, { parent: 0, props: { size: GEN('ramp', []) } })])[1].spread, 0.3);
  assert.equal(extractSceneAnim([G({ stagger: N(5) }), ND({ size: GEN('ramp', []) }, { parent: 0 })])[1].spread, STAGGER_MAX, 'clamp < 1 (columnProgress exige 1−spread > 0)');
  assert.equal(extractSceneAnim([G({ stagger: N(0) }), ND({ size: GEN('ramp', []) }, { parent: 0 })])[1]?.spread ?? 0, 0, 'stagger ≤ 0 = aucun');
  // niché : le PLUS PROCHE gagne
  const n = extractSceneAnim([
    G({ stagger: N(0.5) }),
    { ...G({ stagger: N(0.2) }, 0, 'repeat'), count: 4 },
    ND({ size: GEN('throb', []) }, { parent: 1 }),
  ]);
  assert.equal(n[2].spread, 0.2);
  // un nœud SANS temporalité sous stagger reste un NodeAnim (spread porté, progs vides)
  const s = extractSceneAnim([G({ stagger: N(1) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([s[1].progs.length, s[1].dropped, s[1].spread], [0, 0, STAGGER_SPREAD]);
  // stagger non-const : ignoré côté enfant… ET COMPTÉ sur le groupe (purge r1 A-INFO-a ;
  // pin B-r2 : le mutant drop.n++-retiré survivait à la suite ENTIÈRE — purge sans pin)
  const sNc = extractSceneAnim([G({ stagger: COL(0) }), ND({ size: N(1) }, { parent: 0 })]);
  assert.equal(sNc[1], null, 'l\'enfant sans temporalité reste null');
  assert.deepEqual([sNc[0].dropped, sNc[0].spread, sNc[0].progs.length], [1, 0, 0], 'le GROUPE compte le stagger non-const (jamais un silencieux, jamais une cadence fantôme)');
});

test('anim B8 : multi-props = multi-progs ; l\'extraction est TOTALE sur PV inconnus', () => {
  const m = one({ size: GEN('throb', []), rotate: GEN('wave', [GEN('sin'), N(1), DUR(800)]), opacity: GEN('ramp', []) });
  assert.equal(m.progs.length, 3);
  assert.deepEqual(new Set(m.progs.map((p) => p.ch)), new Set([ANIM_CH.half, ANIM_CH.rot, ANIM_CH.alpha]));
  // PV hors-grammaire (défense) : jamais un throw
  assert.equal(one({ size: { r: 'zzz' } }), null);
  assert.equal(one({ size: MOD({ r: 'zzz' }, '+', GEN('throb', [])) }).progs.length, 1, 'A inconnu = time-free (total)');
});

test('anim B9 : pvHasTimeGen — la frontière du prédicat (TIME_GENS ∪ LIVE_GENS, descentes complètes)', () => {
  // T7.j.1 (ré-émission justifiée) : now/rand/pick SORTENT de la liste « pas un
  // temporel » — ce sont désormais des LIVE_GENS (set SÉPARÉ : signaux vifs extraits
  // en progs par le même pipeline). TIME_GENS reste la famille normalisée à 8 (la
  // frontière historique TIENT — le pin ci-dessous est INCHANGÉ) ; le prédicat
  // pvHasTimeGen couvre l'UNION (l'extraction voit les deux familles).
  assert.equal(TIME_GENS.size, 8, 'ramp/throb/wave/sweep/tween/spring/hold/noise');
  assert.equal(LIVE_GENS.size, 3, 'now/rand/pick — le trio vif (T7.j.1)');
  assert.deepEqual([...LIVE_GENS].sort(), ['now', 'pick', 'rand']);
  for (const g of LIVE_GENS) assert.equal(TIME_GENS.has(g), false, `${g} ∉ TIME_GENS (sets DISJOINTS — la famille bornée/finie reste à 8)`);
  for (const g of ['hover', 'isLast', 'lerp', 'since', 'linear', 'outBack']) {
    assert.equal(pvHasTimeGen(GEN(g, [])), false, `${g} n'est PAS un temporel (état/combinateur/ease — registre)`);
  }
  for (const g of TIME_GENS) assert.equal(pvHasTimeGen(GEN(g, [])), true);
  for (const g of LIVE_GENS) assert.equal(pvHasTimeGen(GEN(g, [])), true, `${g} : signal VIF extrait (T7.j.1)`);
  // descentes : mod/neg/pair/coord/anchor/per/fmt/args
  assert.equal(pvHasTimeGen(MOD(N(1), '+', NEG(GEN('throb', [])))), true);
  assert.equal(pvHasTimeGen(COORD(null, ANCHOR(GEN('ramp', []), 4))), true);
  assert.equal(pvHasTimeGen(PER(N(1), PAIR(N(0), GEN('noise', [])))), true);
  assert.equal(pvHasTimeGen({ r: 'fmt', f: 'num', args: [GEN('sweep', [])] }), true);
  assert.equal(pvHasTimeGen(GEN('lerp', [GEN('throb', [])])), true, 'temporel NICHÉ détecté (pattern le refuse, le prédicat le voit)');
});

test('anim B-T7J1a : extraction now/rand — progs VIFS (kind 12/13, ms 0, fin false), patterns, seed', () => {
  // P3 : rotate = rate·now() → canal rot, kind now, K = rate, ms 0 (aucune période), JAMAIS fini
  const n = one({ rotate: MOD(N(0.5), '*', GEN('now', [])) });
  assert.equal(n.progs.length, 1);
  assert.deepEqual(
    [n.progs[0].ch, n.progs[0].kind, n.progs[0].k, n.progs[0].ms, n.progs[0].fin, n.progs[0].settleZero, n.progs[0].needsRuntime],
    [ANIM_CH.rot, ANIM_KIND.now, 0.5, 0, false, false, false], 'rot: now()·rate = spin continu (delta additif K·t, jamais de settle)');
  assert.deepEqual([n.dropped, n.progs[0].seed], [0, undefined], 'now : zéro drop, jamais de seed');
  // P1 : opacity = rand() nu (alphaStrict admet P1) → canal alpha, kind rand, K = 1 (amplitude)
  const r = one({ opacity: GEN('rand', []) });
  assert.deepEqual([r.progs[0].ch, r.progs[0].kind, r.progs[0].k, r.progs[0].ms, r.progs[0].fin], [ANIM_CH.alpha, ANIM_KIND.rand, 1, 0, false]);
  assert.equal(r.progs[0].seed, undefined, 'rand() nu : pas de seed (clock = ms écoulées brutes)');
  assert.equal(r.progs[0].baseA, null, 'rand-sur-opacity : base 0 au fil (clamp(K·c) — jamais un terme animMeta.z)');
  // P4 : size = 6 + 3·rand(7) → K composé, seed CONST porté au prog (i32)
  const s = one({ size: MOD(N(6), '+', MOD(N(3), '*', GEN('rand', [N(7)]))) });
  assert.deepEqual([s.progs[0].ch, s.progs[0].kind, s.progs[0].k, s.progs[0].seed], [ANIM_CH.half, ANIM_KIND.rand, 3, 7]);
  assert.equal(one({ size: GEN('rand', [NEG(N(5))]) }).progs[0].seed, -5, 'seed neg(num) : constOf le résout');
  // seed NON-const (feed) : hors v1 ⇒ BASE compté (jamais silencieux)
  const nc = one({ size: GEN('rand', [COL(0)]) });
  assert.deepEqual([nc.progs.length, nc.dropped], [0, 1], 'rand(feed) : drop-compté');
  // coord DATA : le vif ride le canal x comme un temporel (dataUnit 1 — K ×view.sx au render)
  const cx = one({ at: COORD(MOD({ r: 'bar', dx: 0 }, '+', GEN('now', [])), COL(0)) });
  assert.deepEqual([cx.progs[0].ch, cx.progs[0].kind, cx.progs[0].dataUnit], [ANIM_CH.x, ANIM_KIND.now, 1]);
});

test('anim B-T7J1b : les vifs REFUSENT le batch éphémère ; fan-out conteneur (ch0/ch12) les transporte', () => {
  // ephBatchAnimOK : kind ≠ fin ⇒ un nœud à signal vif reste per-row (le kernel EphA
  // dérive clock_j = z − msInv·t0s[j] — aucune unité pour un clock sec/ms vif)
  assert.equal(ephBatchAnimOK(one({ size: GEN('rand', []) })), false, 'rand : jamais batché');
  assert.equal(ephBatchAnimOK(one({ rotate: MOD(N(2), '*', GEN('now', [])) })), false, 'now : jamais batché');
  assert.equal(ephBatchAnimOK(one({ size: GEN('sweep', [PAIR(N(2), N(4)), DUR(100)]) })), true, 'contrôle : la finie pure batche toujours');
  // fan-out ch0 (T7.f.2) : group{opacity: rand()} → la feuille hérite le prog vif (flicker de GROUPE, phase uniforme)
  const GC = (props) => ({ op: 0, t: 'group', parent: -1, perBar: false, key: null, when: null, count: null, props });
  const fo = extractSceneAnim([GC({ opacity: GEN('rand', []) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([fo[1].progs[0].ch, fo[1].progs[0].kind, fo[1].progs[0].fromOp, fo[1].progs[0].settleZero],
    [ANIM_CH.alpha, ANIM_KIND.rand, 0, true], 'opacity vive de conteneur : héritée (settleZero posé — inerte ici, un vif ne settle jamais)');
  // affine-VS (T7.f.3) : group{rotate: rate·now()} → ch12 kind now hérité (spin de conteneur CONTINU)
  const ro = extractSceneAnim([GC({ rotate: MOD(N(0.25), '*', GEN('now', [])) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([ro[1].progs[0].ch, ro[1].progs[0].kind, ro[1].progs[0].k], [ANIM_CH.containerRot, ANIM_KIND.now, 0.25], 'rotate vif de conteneur : θ = K·t autour de P');
});

test('anim B-T7J1B : pick([...]) — drop j.1a LEVÉ : prog VIF kind 14, pickArgs const capturés, curveValue(pick) = 1 EXACT, hors-v1 comptés', () => {
  // curveValue : CONST 1 — le miroir WGSL kind==14u (delta = K·1 ; la sélection vit CPU,
  // K = k·args[idx] réécrit per-frame par l'overlay). clock ET ease INERTES par contrat.
  for (const [ease, clock] of [[ANIM_EASE.linear, 0], [ANIM_EASE.smooth, 0.37], [ANIM_EASE.pre, -2], [ANIM_EASE.linear, 1e9]]) {
    assert.equal(curveValue(ANIM_KIND.pick, ease, clock), 1, `curveValue(pick, ${ease}, ${clock}) = 1 EXACT (const — clock/ease inertes)`);
  }
  assert.equal(ANIM_KIND.pick, 14, 'kind 14 — le prochain libre après rand 13 (miroir WGSL kind==14u, 4 bits du sel)');
  // P1 : size = pick([10, 20, 30]) → prog vif, pickArgs = les args const DÉROULÉS (canvas rest-scalar)
  const p = one({ size: GEN('pick', [N(10), N(20), N(30)]) });
  assert.deepEqual([p.progs.length, p.dropped], [1, 0], 'DROP LEVÉ (j.1b) : pick extrait en prog vif, plus jamais compté');
  assert.deepEqual(
    [p.progs[0].ch, p.progs[0].kind, p.progs[0].k, p.progs[0].ms, p.progs[0].fin, p.progs[0].settleZero, p.progs[0].needsRuntime],
    [ANIM_CH.half, ANIM_KIND.pick, 1, 0, false, false, false], 'canal de la prop (chOfProp — pas de canal neuf), ms 0 (aucune période), JAMAIS fini (needsFrames permanent)');
  assert.deepEqual(p.progs[0].pickArgs, [10, 20, 30], 'pickArgs = les valeurs const capturées (voyage CPU-side — jamais l\'uniform GPU)');
  assert.equal(p.progs[0].seed, undefined, 'jamais de seed (l\'entrée hash est ⌊nowMs⌋, portée overlay)');
  // P3 : K composé du chemin — 2·pick : k = 2, args INCHANGÉS (K final = k·args[idx] à l'overlay)
  const p3 = one({ size: MOD(N(2), '*', GEN('pick', [N(5), N(8)])) });
  assert.deepEqual([p3.progs[0].k, p3.progs[0].pickArgs], [2, [5, 8]]);
  // neg(num) const : constOf le résout (l'encodage num/neg du draw-list)
  assert.deepEqual(one({ size: GEN('pick', [N(3), NEG(N(5))]) }).progs[0].pickArgs, [3, -5]);
  // opacity : alphaStrict admet P1 (racine gen) — canal alpha, baseA null (clamp(K·c) au fil, jamais un terme animMeta.z)
  const al = one({ opacity: GEN('pick', [N(0.25), N(0.75)]) });
  assert.deepEqual([al.progs[0].ch, al.progs[0].baseA], [ANIM_CH.alpha, null]);
  // hors-v1 = BASE compté (jamais silencieux) : arg feed/dynamique (per-barre×per-frame — registre) ; N = 0 (schéma min 0)
  const fd = one({ size: GEN('pick', [N(1), COL(0)]) });
  assert.deepEqual([fd.progs.length, fd.dropped], [0, 1], 'pick([const, feed]) : drop-compté (args const SEULS — borne v1)');
  const e0 = one({ size: GEN('pick', []) });
  assert.deepEqual([e0.progs.length, e0.dropped], [0, 1], 'pick([]) : drop-compté — rien à sélectionner');
  // batch éphémère : refusé (kind ≠ fin — l'horloge per-instance EphA n'a pas d'unité pour un vif)
  assert.equal(ephBatchAnimOK(one({ size: GEN('pick', [N(1), N(2)]) })), false, 'pick : jamais batché');
});

test('anim B-T7J2N-1 : NAISSANCE bare-pair — paire NUE scalaire-prop → sweep(a→b) IMPLICITE (kind fin, smooth, RAMP_MS, K = b−a, genRef = LE pair)', () => {
  // T7.j.2 — `r: 6->24` (paire nue const, AUCUN gen enveloppant) : le drop-à-BASE est LEVÉ,
  // l'extraction émet le sweep implicite — les défauts EXACTS du sweep authoré sans dur/ease.
  const pv = PAIR(N(6), N(24));
  const na = one({ r: pv });
  assert.deepEqual([na.progs.length, na.dropped], [1, 0], 'paire nue scalaire : ARMÉE, jamais comptée');
  const p = na.progs[0];
  assert.deepEqual(
    [p.ch, p.kind, p.ease, p.easeName, p.k, p.ms, p.fin, p.settleZero, p.needsRuntime, p.baseA, p.dataUnit],
    [ANIM_CH.half, FIN, ANIM_EASE.smooth, null, 18, RAMP_MS, true, false, false, null, 0],
    'sweep implicite : fin/smooth/RAMP_MS (les défauts sweep), K = b−a = 18, baseA null (canal géométrique)');
  assert.equal(p.genRef, pv, 'genRef = LE PV pair (identité objet — la clé du bake côté-a au pack)');
  // direction a→b LOAD-BEARING (draw.test « la pair nue garde sa direction ») : K SIGNÉ
  assert.equal(one({ r: PAIR(N(24), N(6)) }).progs[0].k, -18, 'direction a→b PRÉSERVÉE — 24->6 descend (K = −18), jamais b→a');
  // opacity : baseA = a (canal alpha multiplicatif — animA = clamp(a + (b−a)·c), la loi d4 ; à u=1 exactement b)
  const op = one({ opacity: PAIR(N(0.2), N(0.9)) }).progs[0];
  assert.deepEqual([op.ch, op.baseA, op.k], [ANIM_CH.alpha, 0.2, 0.9 - 0.2], 'opacity 0.2->0.9 : base k·a = 0,2 + K = 0,7 (le miroir sweep-sur-opacity)');
  // constOf : neg(num) admis des DEUX côtés (le const du draw-list)
  assert.equal(one({ size: PAIR(NEG(N(6)), N(24)) }).progs[0].k, 30, 'a = neg(num) : constOf le résout (K = 24 − (−6))');
  // tous les canaux scalaires de chOfProp : size/w/h/rotate/width
  assert.equal(one({ size: PAIR(N(2), N(8)) }).progs[0].ch, ANIM_CH.half);
  assert.equal(one({ w: PAIR(N(1), N(2)) }).progs[0].ch, ANIM_CH.halfX);
  assert.equal(one({ h: PAIR(N(1), N(2)) }).progs[0].ch, ANIM_CH.halfY);
  assert.equal(one({ rotate: PAIR(N(0), N(1)) }).progs[0].ch, ANIM_CH.rot);
  assert.equal(one({ width: PAIR(N(1), N(3)) }, { t: 'line' }).progs[0].ch, ANIM_CH.segW);
  // batch éphémère : la naissance est une finie PURE smooth sans fromOp ⇒ batchable
  // (une instance éphémère joue son entrée depuis SON bornMs — per-instance, la loi c2.b)
  assert.equal(ephBatchAnimOK(one({ r: PAIR(N(6), N(24)) })), true, 'finie pure : batchable (l\'entrée per-instance)');
});

test('anim B-T7J2N-2 : SCOPE naissance — segment 2-points / peinture / per / time-gen-arg / non-const : JAMAIS armés (BASE, comptage INCHANGÉ)', () => {
  // ① segment 2-points (`at: p0->p1`) : pas un canal scalaire (chOfProp('at') = null) ⇒ BASE.
  // Un `line p0->p1` ne doit JAMAIS sweeper ses endpoints (la régression gardée du design).
  assert.equal(one({ at: PAIR(COORD(N(0), N(1)), COORD(N(2), N(3))) }, { t: 'line' }), null,
    'paire de coords const : AUCUN prog, rien compté (nœud sans temporalité — le monde d\'avant)');
  const segT = one({ at: PAIR(COORD(N(0), GEN('throb', [])), COORD(N(1), N(2))) });
  assert.deepEqual([segT.progs.length, segT.dropped], [0, 1], 'segment PORTEUR de temps : BASE compté (le pin B2), jamais un sweep');
  // ② peinture : fill/stroke/color `A->B` (le `->` de colorMix au lang) ⇒ BASE (chOfProp null)
  assert.equal(one({ fill: PAIR({ r: 'color', v: 0xff0000ff }, { r: 'color', v: 0x00ff00ff }) }), null, 'fill: A->B (colorMix) : jamais la naissance');
  assert.equal(one({ color: PAIR({ r: 'token', t: 'up' }, { r: 'token', t: 'down' }) }), null, 'color: tokenA->tokenB : pareil');
  assert.equal(one({ stroke: PAIR(N(1), N(2)) }), null, 'même une paire NUM sur une jambe de peinture : chOfProp(stroke) = null ⇒ BASE');
  // ③ per : jamais armé (per-rangée ≠ naissance)
  assert.equal(one({ size: PER(N(2), N(4)) }), null, 'per const : AUCUN prog');
  assert.equal(one({ size: PER(GEN('throb', []), N(3)) }).dropped, 1, 'per porteur de temps : BASE compté (inchangé — le pin B2)');
  // ④ time-gen dans a/b : hors v1 ⇒ drop-registre (BASE compté), JAMAIS un sweep armé
  const tgA = one({ size: PAIR(GEN('throb', []), N(4)) });
  assert.deepEqual([tgA.progs.length, tgA.dropped], [0, 1], 'time-gen côté a : BASE compté');
  const tgB = one({ size: PAIR(N(4), GEN('ramp', [])) });
  assert.deepEqual([tgB.progs.length, tgB.dropped], [0, 1], 'time-gen côté b : BASE compté');
  // ⑤ côté non-const TIME-FREE (feed/col) : per-instance ⇒ BASE NON-compté (aucun porteur de
  // temps — le monde d'avant exact, miroir du sweep authoré pair-de-feeds qui, LUI, compte
  // parce que le gen sweep EST un porteur)
  assert.equal(one({ size: PAIR(COL(0), N(4)) }), null, 'côté a feed : BASE non-compté');
  assert.equal(one({ size: PAIR(N(4), COL(0)) }), null, 'côté b feed : BASE non-compté');
  // ⑥ conteneur : une paire const sur group (rotate/scale/opacity) n'arme RIEN (pas de draw —
  // le drop conteneur existant ; la naissance vise les FEUILLES seules)
  const GC = (props) => ({ op: 0, t: 'group', parent: -1, perBar: false, key: null, when: null, count: null, props });
  const cont = extractSceneAnim([GC({ rotate: PAIR(N(0), N(1)), opacity: PAIR(N(0), N(1)) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([cont[0], cont[1]], [null, null], 'conteneur à paires const : rien d\'armé nulle part (ni au groupe ni à la feuille)');
});

// ═══ §C — intégration compile (DrawProgram.anim) ═════════════════════════════

const mkPlan = (nodes, feeds = 1) => {
  let instances = 0;
  const mult = [];
  for (const n of nodes) {
    const pm = n.parent >= 0 ? mult[n.parent] : 1;
    const m = pm * (n.count ?? 1);
    mult.push(m);
    if (n.t !== 'group' && n.t !== 'repeat') instances += m;
  }
  return { v: 'scene-plan-v1', feeds, nodes, events: [], pools: [], ambient: [], budgets: { ops: nodes.length, instances } };
};
const P = (props, o = {}) => ({ t: 'dot', parent: -1, key: null, when: null, count: null, props, ...o });
const pv = { C: (v) => ({ p: 'const', v }), F: (col) => ({ p: 'feed', col }), D: (ms) => ({ p: 'dur', ms }), G: (g, args = []) => ({ p: 'gen', g, args }), M: (a, op, b) => ({ p: 'mod', op, a, b }), CO: (x, y) => ({ p: 'coord', x, y, space: 'data' }) };

test('anim C1 : compileDrawProgram porte anim[] (plan animé → programme ; plan nu → null partout)', () => {
  const plan = mkPlan([
    P({ at: pv.CO({ p: 'bar', dx: 0 }, pv.F(0)), size: pv.M(pv.C(6), '+', pv.G('throb', [pv.C(0.4)])) }),
    P({ at: pv.CO({ p: 'bar', dx: 0 }, pv.F(0)), r: pv.C(3) }),
  ]);
  const prog = compileDrawProgram(plan);
  assert.equal(prog.anim.length, 2);
  assert.deepEqual([prog.anim[0].progs[0].ch, prog.anim[0].progs[0].kind, prog.anim[0].progs[0].ms], [ANIM_CH.half, ANIM_KIND.throb, 400]);
  assert.equal(prog.anim[1], null, 'nœud sans temporalité = null');
  // plan entièrement nu : anim = [null] (le pin d'inertie — un plan sans anim ne PORTE rien)
  const nu = compileDrawProgram(mkPlan([P({ at: pv.CO({ p: 'bar', dx: 0 }, pv.F(0)), r: pv.C(3) })]));
  assert.deepEqual(nu.anim, [null]);
});

test('anim C2 : le wave ré-encodé (pipeline plan réel) traverse le compile jusqu\'au programme', () => {
  const plan = mkPlan([P({ at: pv.CO({ p: 'bar', dx: 0 }, pv.F(0)), size: pv.G('wave', [pv.G('sin'), pv.C(4), pv.D(2000)]) })]);
  const prog = compileDrawProgram(plan);
  assert.deepEqual([prog.anim[0].progs[0].kind, prog.anim[0].progs[0].k, prog.anim[0].progs[0].ms], [ANIM_KIND.sin, 4, 2000]);
});

// ═══ §S — pins du SWEEP T5.a (blindage mécanique : chaque pin ferme une famille) ═══

test('anim S1 : LE CONTRAT DE FIL en littéraux — tables/constantes/hash (anti-tautologie, leçon rgbaToLE T3)', () => {
  // les valeurs NUMÉRIQUES voyagent vers le WGSL (T5.b hardcode les mêmes entiers) :
  // pinner via les constantes serait tautologique (le mutant bouge les DEUX côtés)
  assert.deepEqual({ ...ANIM_CH }, { alpha: 0, half: 1, halfX: 2, halfY: 3, x: 4, y: 5, rot: 6, segW: 7, mixFill: 8, mixStroke: 9, alphaFillLeg: 10, alphaStrokeLeg: 11, containerRot: 12, containerScale: 13, glow: 14 }); // T7.e #8 : 8/9 = les canaux mix (3e classe) ; #9 : 10/11 = alpha per-jambe (fade, multiplicatif défaut 1) ; T7.f.3 : 12/13 = affine-conteneur (θ additif / s multiplicatif — canaux bits 0-3, DISTINCTS des bits ampFed 4096 / SEL_AUXBASE 8192) ; T7.j.4 : 14 = glow (halo — le CANAL bits 0-3, DISTINCT des bits sel 14/15 SEL_WHENGATE/SEL_GATEDIR qui vivent sur des slots ch0 ; ch15 LIBRE)
  assert.deepEqual({ ...ANIM_KIND }, { none: 0, fin: 1, throb: 2, sin: 3, tri: 4, saw: 5, spring: 6, hold: 7, noise: 8, bounce: 9, pulse: 10, shake: 11, now: 12, rand: 13, pick: 14 }); // T7.j.1 : 12/13 = signaux vifs (now identité / rand hash-flicker) ; T7.j.1b : 14 = pick (CONST 1 — la sélection vit CPU) — kinds 4-7 du sel, miroir WGSL kind==12u/13u/14u
  assert.deepEqual({ ...ANIM_EASE }, { linear: 0, smooth: 1, inOutCubic: 2, outBack: 3, pre: 15 });
  assert.equal(packSel(4, 8, 15), 3972, '15·256 + 8·16 + 4 — littéral');
  assert.equal(packSel(7, 11, 3), 951, '3·256 + 11·16 + 7 — littéral');
  assert.equal(packSel(1, 3, 0, true), 4145, 'T7.d #10 — 0·256 + 3·16 + 1 + 4096 (amp-fed bit 12) — littéral (le WGSL lit (sel>>12u)&1u)');
  assert.deepEqual([RAMP_MS, SPRING_MS, SPRING_DECAY, NOISE_MS, NOISE_WRAP, THROB_S, STAGGER_SPREAD, STAGGER_MAX, NOW_WRAP], [300, 800, 8, 1000, 256, 1.2, 0.55, 0.9, 4096]); // T7.j.1 : NOW_WRAP = 4096 s (wrap f32 du clock now)
  // hash : 3 sorties LITTÉRALES (la parité WGSL T5.b se juge sur CES octets ; le seed
  // doré évite hash(0) = −1 dégénéré — toute courbe noise démarrait épinglée à −K)
  assert.ok(Math.abs(noiseHash(0) - (-0.5182107505388558)) < 1e-15);
  assert.ok(Math.abs(noiseHash(1) - 0.1248751082457602) < 1e-15);
  assert.ok(Math.abs(noiseHash(42) - (-0.9396853856742382)) < 1e-15);
  // câblages curveValue restés hors-matrice : noise routé, kind inconnu = 0, spring pré-né
  assert.equal(curveValue(ANIM_KIND.noise, 0, 3.7), valueNoise(3.7), 'noise câblé sur valueNoise');
  assert.equal(curveValue(99, 0, 0.5), 0, 'kind inconnu = 0 (slot inerte)');
  assert.equal(curveValue(ANIM_KIND.spring, 0, -0.5), 0, 'spring pré-naissance = 0');
  // bezier EXTRÊME (S-curve 1,0,0,1) : le repli bissection ne rattrape pas un solveur
  // faussé sur une courbe raide — bornes exactes + symétrie + monotonie
  assert.equal(cubicBezier01(1, 0, 0, 1, 0), 0);
  assert.equal(cubicBezier01(1, 0, 0, 1, 1), 1);
  assert.ok(Math.abs(cubicBezier01(1, 0, 0, 1, 0.5) - 0.5) < 1e-6, 'symétrie de la S-curve');
  let prev = -1;
  for (let i = 0; i <= 32; i++) { const v = cubicBezier01(1, 0, 0, 1, i / 32); assert.ok(v >= prev - 1e-7, 'S-curve monotone'); prev = v; }
  // springCurveEase : valeurs à t = 0,3 (⚠ t = 0,5 avec d = 2 tombe sur cos 2π = cos 0 —
  // les replis d-dégénérés y COÏNCIDENT ; 0,3 discrimine) + k/d FRACTIONNAIRES (les
  // seuils > 0 ne sont pas des seuils > 1 — trouvés au sweep passe 2)
  assert.ok(Math.abs(springCurveEase(1, 2, 0.5) - 0.9816843611112658) < 1e-12);
  assert.ok(Math.abs(springCurveEase(1, 2, 0.3) - 1.0733923659060474) < 1e-12);
  assert.ok(Math.abs(springCurveEase(0.5, 2, 0.3) - 1.2436712360443407) < 1e-12, 'k = 0,5 HALVE la décroissance (jamais le repli)');
  assert.ok(Math.abs(springCurveEase(1, 0.5, 0.3) - 0.9466773249383259) < 1e-12, 'd = 0,5 est une fréquence LÉGALE (jamais le repli)');
  assert.equal(springCurveEase(0, 2, 0.3), springCurveEase(1, 2, 0.3), 'k dégénéré → 1');
  assert.equal(springCurveEase(1, 0, 0.3), springCurveEase(1, 2, 0.3), 'd dégénéré → SPRING_OSC');
  // branche POW d'inOutCubic (t ≥ 0,5 — A2 ne testait que 0,25) + intérieur du noise
  assert.equal(inOutCubic(0.75), 0.9375, '1 − (−2t+2)³/2 @ 0,75 — EXACT');
  assert.ok(Math.abs(valueNoise(0.5) - (-0.1966678211465478)) < 1e-15, 'intérieur du treillis (lerp lissé) — littéral');
});

test('anim S2 : pins d\'extraction du sweep — bornes de fuel, args dégénérés, familles fermées', () => {
  // FUEL : la frontière de profondeur (famille depth±1/guard — un pin de BORNE tue le lot)
  const chain = (n) => { let v = GEN('throb', []); for (let i = 0; i < n; i++) v = NEG(v); return v; };
  const deep31 = one({ size: chain(31) });
  assert.deepEqual([deep31.progs.length, deep31.progs[0].k], [1, -1], 'neg×31 (impair) : sous le fuel, k = −1');
  const deep34 = one({ size: chain(34) });
  assert.deepEqual([deep34.progs.length, deep34.dropped], [0, 1], 'neg×34 : fuel 32 dépassé = base comptée');
  // gen TEMPOREL à arg gen-temporel niché = base (L286 — la ceinture args.some)
  assert.equal(one({ size: GEN('throb', [GEN('ramp', [])]) }).dropped, 1);
  // A + combinateur-porteur-de-temps sans pattern (lerp) = base (L299 !m)
  assert.equal(one({ size: MOD(N(1), '+', GEN('lerp', [N(1), N(2), GEN('throb', [])])) }).dropped, 1);
  // gen × gen = base (L310 — la jambe K·G exige K const, jamais NaN silencieux)
  assert.equal(one({ size: MOD(GEN('throb', []), '*', GEN('ramp', [])) }).dropped, 1);
  // pair MIXTE const→feed d'un sweep = base (L350 — les DEUX côtés const requis)
  assert.equal(one({ size: GEN('sweep', [PAIR(N(3), COL(0)), DUR(100)]) }).dropped, 1);
  assert.equal(one({ size: GEN('sweep', [PAIR(COL(0), N(3)), DUR(100)]) }).dropped, 1);
  // throb : période ≤ 0 ou négative = défaut (L357)
  assert.equal(one({ size: GEN('throb', [N(0)]) }).progs[0].ms, THROB_S * 1000);
  assert.equal(one({ size: GEN('throb', [N(-1)]) }).progs[0].ms, THROB_S * 1000);
  // spring : raideur ≤ 0 = défaut (L372)
  assert.equal(one({ size: GEN('spring', [COL(0), N(0)]) }).progs[0].ms, SPRING_MS);
  // wave : kind gen INCONNU (forge) = base ; SANS période = base ; SANS args du tout =
  // base (le guard !kindArg est PORTEUR : désarmé, kindArg.g jetterait — totalité)
  assert.equal(one({ size: GEN('wave', [GEN('cosine'), N(4), DUR(1500)]) }).dropped, 1);
  assert.equal(one({ size: GEN('wave', [GEN('sin'), N(4)]) }).dropped, 1);
  assert.equal(one({ size: GEN('wave', []) }).dropped, 1);
  // spring : raideur FRACTIONNAIRE légale (le seuil est > 0, jamais > 1)
  assert.equal(one({ size: GEN('spring', [COL(0), N(0.5)]) }).progs[0].ms, SPRING_MS / 0.5);
  // profondeur via l'enveloppe ANCHOR (l'arithmétique de fuel des JAMBES compte aussi —
  // la chaîne pure-neg ne passait pas par elles)
  const aw = (v) => ({ r: 'anchor', base: v, dxPx: 2 });
  assert.equal(one({ size: aw(chain(30)) }).progs.length, 1, 'anchor + neg×30 : sous le fuel');
  assert.equal(one({ size: aw(chain(33)) }).dropped, 1, 'anchor + neg×33 : fuel dépassé');
  // hold SANS args = base (L376 — la ceinture ?? {r:'na'})
  assert.equal(one({ size: GEN('hold', []) }).dropped, 1);
  // noise : 1-arg garde SON échelle ; arg feed = base (L382/L384)
  assert.equal(one({ size: GEN('noise', [N(2)]) }).progs[0].k, 2);
  assert.equal(one({ size: GEN('noise', [COL(0)]) }).dropped, 1);
  // ramp : durée 0 = défaut ; durée 1 ms = 1 (L261 — la borne > 0 exacte)
  assert.equal(one({ opacity: GEN('ramp', [DUR(0)]) }).progs[0].ms, RAMP_MS);
  assert.equal(one({ opacity: GEN('ramp', [DUR(1)]) }).progs[0].ms, 1);
  // eases nues restantes + springCurve bare + args non-const (L326/329/330/331)
  assert.equal(one({ size: GEN('tween', [PAIR(N(0), N(1)), DUR(100), GEN('linear')]) }).progs[0].ease, ANIM_EASE.linear);
  assert.equal(one({ size: GEN('tween', [PAIR(N(0), N(1)), DUR(100), GEN('inOutCubic')]) }).progs[0].ease, ANIM_EASE.inOutCubic);
  const scb = one({ size: GEN('tween', [PAIR(N(0), N(1)), DUR(100), GEN('springCurve')]) }).progs[0];
  assert.deepEqual([scb.ease, scb.easeName], [ANIM_EASE.pre, 'springCurve'], 'springCurve nue = pré-easée (jamais outBack)');
  const nc = one({ size: GEN('tween', [PAIR(N(0), N(1)), DUR(100), GEN('cubicBezier', [COL(0)])]) }).progs[0];
  assert.deepEqual([nc.ease, nc.easeName, nc.easeArgs], [ANIM_EASE.pre, 'cubicBezier', []], 'args non-const = pre à args VIDES (total)');
  // stagger 0 STRICT : le nœud reste null (L430 — jamais un NodeAnim spread-0 fantôme)
  const G0 = { op: 0, t: 'group', parent: -1, perBar: false, key: null, when: null, count: null, props: { stagger: N(0) } };
  assert.deepEqual(extractSceneAnim([G0, ND({ size: N(4) }, { parent: 0 })]), [null, null]);
  // sans temporalité : pair/paint const ne fabriquent JAMAIS un NodeAnim (L456/461)
  assert.equal(one({ at: PAIR(COORD(N(0), N(1)), COORD(N(2), N(3))) }), null);
  assert.equal(one({ fill: { r: 'token', t: 'up' }, size: N(4) }), null);
});

test('anim C3 : constantes d\'effet — kinds/canaux/gains gravés (source unique T5.b/c)', () => {
  assert.deepEqual([EFFECT_KIND.bounce, EFFECT_KIND.pulse, EFFECT_KIND.shake], [ANIM_KIND.bounce, ANIM_KIND.pulse, ANIM_KIND.shake]);
  assert.deepEqual([EFFECT_CH.bounce, EFFECT_CH.pulse, EFFECT_CH.shake], [ANIM_CH.y, ANIM_CH.half, ANIM_CH.x]);
  assert.deepEqual([BOUNCE_PX, PULSE_PX, SHAKE_PX, SHAKE_CYC], [10, 3, 6, 4]);
});

test('anim B10 : canal ALPHA — admission par KIND (multiplicatif pur) + conteneurs sans transport (purge r3 T5.c)', () => {
  // admis : les gens à DÉPART NUL (c(0) = 0 — painted = clamp(K·c) est exact)
  assert.equal(one({ opacity: GEN('throb', []) }).progs[0].ch, ANIM_CH.alpha);
  assert.equal(one({ opacity: GEN('ramp', [DUR(100)]) }).progs[0].fin, true);
  assert.equal(one({ opacity: MOD(N(0.5), '*', GEN('ramp', [DUR(100)])) }).progs[0].k, 0.5, 'P3 : K = 0,5 — le fold couleurs se fait à 1, animA porte k·c');
  assert.equal(one({ opacity: GEN('hold', [N(0.8), DUR(200)]) }).progs[0].settleZero, true);
  // T6R.d d4 (FLIP du refus B10) : le DÉPART NON NUL voyage en TERME DE BASE
  // (animA = clamp(baseA + K·c), animMeta.z) — sweep/tween ⇒ baseA = k·a const ;
  // spring ⇒ baseA null (base = k·from RUNTIME, l'overlay per-frame).
  const sw = one({ opacity: GEN('sweep', [PAIR(N(0.2), N(0.9)), DUR(300)]) });
  assert.equal(sw.progs.length, 1, 'sweep sur opacity : ADMIS (d4)');
  assert.ok(Math.abs(sw.progs[0].baseA - 0.2) < 1e-12, 'baseA = k·a = 0,2');
  assert.ok(Math.abs(sw.progs[0].k - 0.7) < 1e-12, 'K = k·(b−a) = 0,7');
  const tw = one({ opacity: MOD(N(0.5), '*', GEN('tween', [PAIR(N(0), N(1)), DUR(300)])) });
  assert.ok(Math.abs(tw.progs[0].baseA - 0) < 1e-12, 'tween 0→1 sous k=0,5 : baseA = 0');
  assert.ok(Math.abs(tw.progs[0].k - 0.5) < 1e-12);
  const sp = one({ opacity: GEN('spring', [COL(0)]) });
  assert.equal(sp.progs.length, 1, 'spring sur opacity : ADMIS (d4)');
  assert.equal(sp.progs[0].baseA, null, 'spring : base RUNTIME (null au compile)');
  assert.equal(sp.progs[0].needsRuntime, true);
  // le baseA des canaux NON-alpha reste null (le départ vit aux OCTETS, pas au slot)
  assert.equal(one({ size: GEN('sweep', [PAIR(N(2), N(10)), DUR(300)]) }).progs[0].baseA, null, 'sweep géométrique : baseA null');
  // conteneurs : AUCUN transport SUR EUX-MÊMES (pas de draw — attachAnim ne les attache
  // jamais). T7.f.2 (FLIP du drop opacity) : une opacity time-gen TRANSPORTABLE est
  // désormais HÉRITÉE par les feuilles (fan-out ch0 — voir T7F2-*) : le conteneur ne
  // l'arme PAS (progs 0) et ne la compte PLUS dropped ; T7.f.3 (FLIP rotate/scale) :
  // pareil pour rotate/scale TRANSPORTABLES (affine-VS ch12/13 — voir T7F3-*) ; les
  // formes hors-pattern (spring, sweep-scale a≠0, amp:feed…) restent droppées-comptées.
  const G2 = (props, t = 'group') => ({ op: 0, t, parent: -1, perBar: false, key: null, when: null, count: null, props });
  const cont = extractSceneAnim([G2({ opacity: GEN('ramp', [DUR(100)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(cont[0], null, 'group{opacity: ramp} : le conteneur n\'arme RIEN (pas de draw) et n\'est PLUS dropped-compté (transporté aux feuilles — T7.f.2)');
  const cont2 = extractSceneAnim([G2({ scale: GEN('throb', []) }, 'repeat'), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(cont2[0], null, 'repeat{scale: throb} : transporté (ch13, centre-feuille) — le conteneur ni armé ni compté (T7.f.3)');
  assert.deepEqual(cont2[1].progs.map((p) => [p.ch, p.fromOp]), [[ANIM_CH.containerScale, 0]], '… la feuille hérite le ch13');
  const cont3 = extractSceneAnim([G2({ rotate: GEN('ramp', []) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(cont3[0], null, 'group{rotate: ramp} : transporté (ch12) — plus de drop conteneur (T7.f.3)');
  const cont4 = extractSceneAnim([G2({ scale: GEN('spring', [COL(0)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(cont4[0].dropped, 1, 'spring de conteneur (hors-pattern affine) : toujours droppé-compté');
});

// ═══ §T7E8 — colorMix (#8) : extraction des gens de PEINTURE mix ═════════════

const TOK = (t) => ({ r: 'token', t });
const CLR = (v) => ({ r: 'color', v });
const MIX = (a, b, curve) => GEN('mix', [a, b, curve]);

test('anim T7E8-1 : mix — fill→canal 8, stroke→9, color→9 (stroke-like) ; A/B portés, kind/K de la courbe', () => {
  // fill: mix(up, down, throb()) → prog canal mixFill, kind throb, mixB = down
  const f = one({ fill: MIX(TOK('up'), TOK('down'), GEN('throb', [])) });
  assert.equal(f.progs.length, 1);
  const p = f.progs[0];
  assert.deepEqual([p.ch, p.kind, p.k, p.ms, p.fin], [ANIM_CH.mixFill, ANIM_KIND.throb, 1, 1200, false], 'canal 8, throb défaut 1,2 s, K=1 (la courbe pilote t)');
  assert.deepEqual(p.mixB, TOK('down'), 'B porté pour le pack (uniforme p0.z)');
  assert.equal(p.genRef, f.progs[0].genRef, 'genRef = le gen de courbe (identité du bake/settle)');
  assert.equal(f.dropped, 0);
  // stroke: mix(#f00, #00f, ramp()) → canal 9, fin
  const s = one({ stroke: MIX(CLR(0xff0000ff), CLR(0x0000ffff), GEN('ramp', [DUR(500)])) });
  assert.deepEqual([s.progs[0].ch, s.progs[0].kind, s.progs[0].fin, s.progs[0].ms], [ANIM_CH.mixStroke, FIN, true, 500]);
  assert.deepEqual(s.progs[0].mixB, CLR(0x0000ffff));
  // color (stroke-like — line/text) → canal 9 ; le PACK droppe via KCH si le kernel ne le porte pas
  const c = one({ color: MIX(TOK('up'), TOK('down'), GEN('throb', [])) });
  assert.equal(c.progs[0].ch, ANIM_CH.mixStroke);
  // K composé du chemin de la COURBE : mix(A, B, 0.5·throb()) → K = 0,5
  const k = one({ fill: MIX(TOK('up'), TOK('down'), MOD(N(0.5), '*', GEN('throb', []))) });
  assert.equal(k.progs[0].k, 0.5, 'matchTimeTerm compose K sur la courbe');
  assert.equal(k.progs[0].genRef.g, 'throb', 'genRef = le gen INTERNE (la clé du bake)');
});

test('anim T7E8-2 : matrice {fill seul, stroke seul, les 2, aucun} + t const = PAS de prog (reste couleur)', () => {
  const both = one({
    fill: MIX(TOK('up'), TOK('down'), GEN('throb', [])),
    stroke: MIX(CLR(0x11223344), CLR(0x55667788), GEN('ramp', [DUR(200)])),
  });
  assert.deepEqual(both.progs.map((p) => p.ch).sort(), [ANIM_CH.mixFill, ANIM_CH.mixStroke], 'les 2 canaux, 1 prog chacun');
  assert.equal(both.dropped, 0);
  const fillOnly = one({ fill: MIX(TOK('up'), TOK('down'), GEN('throb', [])), stroke: CLR(0x11223344) });
  assert.deepEqual(fillOnly.progs.map((p) => p.ch), [ANIM_CH.mixFill]);
  const strokeOnly = one({ stroke: MIX(TOK('up'), TOK('down'), GEN('throb', [])), fill: TOK('up') });
  assert.deepEqual(strokeOnly.progs.map((p) => p.ch), [ANIM_CH.mixStroke]);
  assert.equal(one({ fill: TOK('up'), stroke: CLR(0x11223344) }), null, 'aucun mix = aucun NodeAnim');
  // t CONST (forge — le lang fold en amont) : pas un time-gen ⇒ AUCUN prog, PAS compté
  // (la couleur FOLD au pack — jamais un canal)
  const tconst = one({ fill: MIX(TOK('up'), TOK('down'), N(0.5)) });
  assert.equal(tconst, null, 't const : pas de prog, pas de dropped (fold couleur)');
});

test('anim T7E8-3 : refus = BASE compté — courbe hors-pattern, spring, amp-col, opérandes non-couleur, fade (#9)', () => {
  // courbe non reconnue (deux gens) → dropped++
  const d1 = one({ fill: MIX(TOK('up'), TOK('down'), MOD(GEN('throb', []), '+', GEN('throb', []))) });
  assert.deepEqual([d1.progs.length, d1.dropped], [0, 1], 'courbe hors-pattern v1 = BASE compté');
  // spring (needsRuntime — K = (to−from) scalaire runtime, pas un facteur [0,1]) → dropped
  const d2 = one({ fill: MIX(TOK('up'), TOK('down'), GEN('spring', [COL(0)])) });
  assert.deepEqual([d2.progs.length, d2.dropped], [0, 1], 'spring hors v1 mix');
  // wave à amplitude-COLONNE (amp:feed — i_amp per-instance, animMix est per-draw) → dropped
  const d3 = one({ fill: MIX(TOK('up'), TOK('down'), GEN('wave', [GEN('sin', []), COL(0), DUR(1000)])) });
  assert.deepEqual([d3.progs.length, d3.dropped], [0, 1], 'amp:feed hors v1 mix');
  // wave à amplitude CONST : ADMIS (repliée dans K — chemin historique)
  const w = one({ fill: MIX(TOK('up'), TOK('down'), GEN('wave', [GEN('sin', []), N(0.5), DUR(1000)])) });
  assert.deepEqual([w.progs[0].ch, w.progs[0].kind, w.progs[0].k], [ANIM_CH.mixFill, ANIM_KIND.sin, 0.5]);
  // A non-couleur (forge const-at-paint-root) → dropped (le pack rend na — jamais un garbage)
  const d4 = one({ fill: MIX(N(3), TOK('down'), GEN('throb', [])) });
  assert.deepEqual([d4.progs.length, d4.dropped], [0, 1], 'A num : refusé COMPTÉ');
  // B non-couleur (col/gen) → dropped
  const d5 = one({ fill: MIX(TOK('up'), COL(0), GEN('throb', [])) });
  assert.deepEqual([d5.progs.length, d5.dropped], [0, 1], 'B colonne : refusé COMPTÉ');
  // fade d'un mix NICHÉ : DRAINÉ (dernier volet — nestedFadeMix arme les 2 canaux de la jambe :
  // mix ch8 + fade ch10) ; la MATRICE complète (drain + filtre triple + fadeCurveProg) est en §T7EC
  const d6 = one({ fill: GEN('fade', [MIX(TOK('up'), TOK('down'), GEN('throb', [])), GEN('ramp', [DUR(100)])]) });
  assert.deepEqual([d6.progs.length, d6.dropped], [2, 0], 'fade(mix(…), courbe) : DRAINÉ (nestedFadeMix — 2 canaux, 0 dropped)');
  // mixPaintProg — la SOURCE UNIQUE d'acceptation (le pack la partage) : mêmes verdicts
  assert.equal(mixPaintProg('fill', MIX(TOK('up'), TOK('down'), GEN('throb', []))).ch, ANIM_CH.mixFill);
  assert.equal(mixPaintProg('stroke', MIX(TOK('up'), TOK('down'), GEN('throb', []))).ch, ANIM_CH.mixStroke);
  assert.equal(mixPaintProg('fill', MIX(N(3), TOK('down'), GEN('throb', []))), null);
  assert.equal(mixPaintProg('fill', MIX(TOK('up'), TOK('down'), N(0.5))), null);
  assert.equal(mixPaintProg('fill', GEN('throb', [])), null, 'pas un gen mix');
});

test('anim T7E8-4 : pipeline compile réel — le plan mix (formes du lang 40615df64) traverse compileDrawProgram', () => {
  // le plan EXACT que le lowering émet : {p:'gen',g:'mix',args:[token, token, gen]}
  const plan = mkPlan([P({
    at: pv.CO({ p: 'bar', dx: 0 }, pv.F(0)),
    fill: { p: 'gen', g: 'mix', args: [{ p: 'token', t: 'up' }, { p: 'token', t: 'down' }, { p: 'gen', g: 'throb', args: [] }] },
  })]);
  const prog = compileDrawProgram(plan);
  assert.equal(prog.anim[0].progs.length, 1);
  assert.deepEqual([prog.anim[0].progs[0].ch, prog.anim[0].progs[0].kind], [ANIM_CH.mixFill, ANIM_KIND.throb]);
  assert.deepEqual(prog.anim[0].progs[0].mixB, { r: 'token', t: 'down' }, 'B résolu en DrawPV token');
});

// ═══ §T7E9 — fade (#9) : extraction des gens de PEINTURE fade (alpha per-jambe) ═══

const FADE = (a, curve) => GEN('fade', [a, curve]);

test('anim T7E9-1 : fade — fill→canal 10, stroke→11, color→11 (stroke-like) ; kind/K/ms de la courbe, AUCUN mixB', () => {
  // fill: fade(up, throb()) → prog canal alphaFillLeg, kind throb — la courbe pilote l'alpha
  const f = one({ fill: FADE(TOK('up'), GEN('throb', [])) });
  assert.equal(f.progs.length, 1);
  const p = f.progs[0];
  assert.deepEqual([p.ch, p.kind, p.k, p.ms, p.fin], [ANIM_CH.alphaFillLeg, ANIM_KIND.throb, 1, 1200, false], 'canal 10, throb défaut 1,2 s, K=1');
  assert.equal(p.ch, 10, 'canal 10 = alphaFillLeg (littéral — le contrat de fil)');
  assert.equal(p.mixB, undefined, 'AUCUN B : la courbe seule pilote l\'alpha (pas d\'uniforme)');
  assert.equal(p.baseA, null, 'pas de terme de base (animMeta.z est ch0 seul)');
  assert.equal(f.dropped, 0);
  // stroke: fade(#f00@80, ramp 500 ms) → canal 11, fin
  const s = one({ stroke: FADE(CLR(0xff000080), GEN('ramp', [DUR(500)])) });
  assert.deepEqual([s.progs[0].ch, s.progs[0].kind, s.progs[0].fin, s.progs[0].ms], [ANIM_CH.alphaStrokeLeg, FIN, true, 500]);
  assert.equal(s.progs[0].ch, 11, 'canal 11 = alphaStrokeLeg (littéral)');
  // color (kernel-aveugle) → stroke-leg 11 par défaut ; le PACK résout le leg au baking (miroir mix)
  const c = one({ color: FADE(TOK('up'), GEN('throb', [])) });
  assert.equal(c.progs[0].ch, ANIM_CH.alphaStrokeLeg);
  // K composé du chemin de la COURBE : fade(A, 0.5·throb()) → K = 0,5 (alpha ∈ [0, 0,5])
  const k = one({ fill: FADE(TOK('up'), MOD(N(0.5), '*', GEN('throb', []))) });
  assert.equal(k.progs[0].k, 0.5, 'matchTimeTerm compose K sur la courbe');
  assert.equal(k.progs[0].genRef.g, 'throb', 'genRef = le gen INTERNE (la clé du bake/settle)');
});

test('anim T7E9-2 : matrice {fill-fade, stroke-fade, les 2, aucun} + croisements fade⊗mix (canaux disjoints) + t const = PAS de prog', () => {
  const both = one({
    fill: FADE(TOK('up'), GEN('throb', [])),
    stroke: FADE(CLR(0x11223344), GEN('ramp', [DUR(200)])),
  });
  assert.deepEqual(both.progs.map((p) => p.ch).sort((a, b) => a - b), [ANIM_CH.alphaFillLeg, ANIM_CH.alphaStrokeLeg], 'les 2 canaux, 1 prog chacun');
  assert.equal(both.dropped, 0);
  const fillOnly = one({ fill: FADE(TOK('up'), GEN('throb', [])), stroke: CLR(0x11223344) });
  assert.deepEqual(fillOnly.progs.map((p) => p.ch), [ANIM_CH.alphaFillLeg]);
  const strokeOnly = one({ stroke: FADE(TOK('up'), GEN('throb', [])), fill: TOK('up') });
  assert.deepEqual(strokeOnly.progs.map((p) => p.ch), [ANIM_CH.alphaStrokeLeg]);
  assert.equal(one({ fill: TOK('up'), stroke: CLR(0x11223344) }), null, 'aucun fade = aucun NodeAnim (chemin historique intact)');
  // CROISEMENTS fade⊗mix — jambes différentes, canaux DISJOINTS (2 slots, jamais une collision)
  const fm = one({ fill: FADE(TOK('up'), GEN('throb', [])), stroke: MIX(TOK('up'), TOK('down'), GEN('ramp', [DUR(300)])) });
  assert.deepEqual(fm.progs.map((p) => p.ch).sort((a, b) => a - b), [ANIM_CH.mixStroke, ANIM_CH.alphaFillLeg], 'fill fade (10) + stroke mix (9)');
  const mf = one({ fill: MIX(TOK('up'), TOK('down'), GEN('throb', [])), stroke: FADE(TOK('down'), GEN('ramp', [DUR(300)])) });
  assert.deepEqual(mf.progs.map((p) => p.ch).sort((a, b) => a - b), [ANIM_CH.mixFill, ANIM_CH.alphaStrokeLeg], 'fill mix (8) + stroke fade (11)');
  // t CONST (forge — le lang fold fade(A, const) en withAlpha plan-données) : pas un
  // time-gen ⇒ AUCUN prog, PAS compté (le pack peint A@255 statique — jamais un canal)
  const tconst = one({ fill: FADE(TOK('up'), N(0.5)) });
  assert.equal(tconst, null, 't const : pas de prog, pas de dropped');
});

test('anim T7E9-3 : refus = BASE compté — courbe hors-pattern, spring, amp-col, A non-couleur (#9-out : sweep/tween NE sont plus refusés — voir T7E9out)', () => {
  // courbe non reconnue (deux gens) → dropped++
  const d1 = one({ fill: FADE(TOK('up'), MOD(GEN('throb', []), '+', GEN('throb', []))) });
  assert.deepEqual([d1.progs.length, d1.dropped], [0, 1], 'courbe hors-pattern v1 = BASE compté');
  // spring (needsRuntime — K = (to−from) runtime, pas un facteur [0,1]) → dropped
  const d2 = one({ fill: FADE(TOK('up'), GEN('spring', [COL(0)])) });
  assert.deepEqual([d2.progs.length, d2.dropped], [0, 1], 'spring hors v1 fade');
  // wave à amplitude-COLONNE (amp:feed — i_amp per-instance, animAlphaLeg est per-draw) → dropped
  const d3 = one({ fill: FADE(TOK('up'), GEN('wave', [GEN('sin', []), COL(0), DUR(1000)])) });
  assert.deepEqual([d3.progs.length, d3.dropped], [0, 1], 'amp:feed hors v1 fade');
  // wave à amplitude CONST : ADMIS (repliée dans K ; c ∈ [−1,1] — le kernel clampe [0,1])
  const w = one({ fill: FADE(TOK('up'), GEN('wave', [GEN('sin', []), N(0.5), DUR(1000)])) });
  assert.deepEqual([w.progs[0].ch, w.progs[0].kind, w.progs[0].k], [ANIM_CH.alphaFillLeg, ANIM_KIND.sin, 0.5]);
  // hold : ADMIS (créneau — settleZero, le canal retombe à 0)
  const h = one({ fill: FADE(TOK('up'), GEN('hold', [N(1), DUR(800)])) });
  assert.deepEqual([h.progs[0].ch, h.progs[0].kind, h.progs[0].settleZero], [ANIM_CH.alphaFillLeg, ANIM_KIND.hold, true]);
  // #9-out : sweep/tween NE sont PLUS refusés (le canal per-jambe porte désormais un terme de
  // base k·a dans p0.z/w) — leur ACCEPTATION (baseA/K) est pinnée dans les tests T7E9out ci-dessous.
  // A non-couleur (forge const-at-paint-root) → dropped (le pack rend na — jamais un garbage)
  const d6 = one({ fill: FADE(N(3), GEN('throb', [])) });
  assert.deepEqual([d6.progs.length, d6.dropped], [0, 1], 'A num : refusé COMPTÉ');
  // A manquant (forge 1-arg) → dropped, zéro crash (totalité)
  const d7 = one({ fill: GEN('fade', [GEN('throb', [])]) });
  assert.deepEqual([d7.progs.length, d7.dropped], [0, 1], 'fade(courbe) sans A : refusé COMPTÉ');
  // fadePaintProg — la SOURCE UNIQUE d'acceptation : mêmes verdicts
  assert.equal(fadePaintProg('fill', FADE(TOK('up'), GEN('throb', []))).ch, ANIM_CH.alphaFillLeg);
  assert.equal(fadePaintProg('stroke', FADE(TOK('up'), GEN('throb', []))).ch, ANIM_CH.alphaStrokeLeg);
  assert.equal(fadePaintProg('color', FADE(TOK('up'), GEN('throb', []))).ch, ANIM_CH.alphaStrokeLeg, 'color = stroke-like (le pack résout le leg)');
  assert.equal(fadePaintProg('fill', FADE(N(3), GEN('throb', []))), null);
  assert.equal(fadePaintProg('fill', FADE(TOK('up'), N(0.5))), null);
  assert.equal(fadePaintProg('fill', FADE(TOK('up'), GEN('sweep', [PAIR(N(0), N(1)), DUR(400)]))).ch, ANIM_CH.alphaFillLeg, 'sweep ADMIS (#9-out : la base per-jambe voyage dans p0.z/w)');
  assert.equal(fadePaintProg('fill', MIX(TOK('up'), TOK('down'), GEN('throb', []))), null, 'pas un gen fade (mix = mixPaintProg)');
  assert.equal(fadePaintProg('fill', GEN('throb', [])), null, 'pas un gen fade');
});

test('anim T7E9-4 : pipeline compile réel — le plan fade (formes du lang 47dc1c49a) traverse compileDrawProgram', () => {
  // le plan EXACT que le lowering émet : {p:'gen',g:'fade',args:[token, gen]}
  const plan = mkPlan([P({
    at: pv.CO({ p: 'bar', dx: 0 }, pv.F(0)),
    fill: { p: 'gen', g: 'fade', args: [{ p: 'token', t: 'up' }, { p: 'gen', g: 'throb', args: [] }] },
  })]);
  const prog = compileDrawProgram(plan);
  assert.equal(prog.anim[0].progs.length, 1);
  assert.deepEqual([prog.anim[0].progs[0].ch, prog.anim[0].progs[0].kind], [ANIM_CH.alphaFillLeg, ANIM_KIND.throb]);
  assert.equal(prog.anim[0].progs[0].mixB, undefined, 'aucun B au fil (le fade n\'a pas d\'uniforme)');
});

// ═══ §T7E9out — fade-OUT (#9-out) : sweep/tween per-jambe ADMIS + TERME DE BASE k·α ═══
// Le différé « sweep/tween sur fade = pas de base per-jambe » est LEVÉ : progOf pose baseA
// aux canaux 10/11 (comme ch0), le pack le transporte en bits f32 dans p0.z/w, le WGSL fait
// clamp(base + K·c). fade-OUT = sweep(1→0) : baseA 1, K −1 ⇒ clamp(1 − c).

test('anim T7E9out-1 : fade(A, sweep(α→β)) ADMIS — canal 10/11, baseA = k·α, K = k·(β−α) (fade-OUT = sweep(1→0))', () => {
  // fill: fade(#f00, sweep(1→0)) — LE fade-OUT : baseA = 1 (départ PLEIN), K = 0−1 = −1
  const out = one({ fill: FADE(CLR(0xff0000ff), GEN('sweep', [PAIR(N(1), N(0)), DUR(400)])) });
  assert.equal(out.progs.length, 1, 'sweep ADMIS (plus dropped — le différé #9-out est LEVÉ)');
  const p = out.progs[0];
  assert.deepEqual([p.ch, p.kind, p.k, p.fin, p.ms], [ANIM_CH.alphaFillLeg, FIN, -1, true, 400], 'canal 10, fin, K = k·(β−α) = −1');
  assert.equal(p.baseA, 1, 'baseA = k·α = 1 (le départ per-jambe — clamp(1 + (−1)·c) = fade-OUT)');
  assert.equal(out.dropped, 0, 'aucun drop');
  // stroke: fade(A, sweep(1→0)) → canal 11, mêmes baseA/K
  const s = one({ stroke: FADE(CLR(0x0000ffff), GEN('sweep', [PAIR(N(1), N(0)), DUR(200)])) });
  assert.deepEqual([s.progs[0].ch, s.progs[0].baseA, s.progs[0].k], [ANIM_CH.alphaStrokeLeg, 1, -1], 'canal 11, baseA 1, K −1');
  // color (kernel-aveugle) → stroke-leg 11 ; baseA porté aussi
  const c = one({ color: FADE(CLR(0xff0000ff), GEN('sweep', [PAIR(N(1), N(0)), DUR(400)])) });
  assert.deepEqual([c.progs[0].ch, c.progs[0].baseA], [ANIM_CH.alphaStrokeLeg, 1], 'color = stroke-like, baseA 1 (le pack résout le leg)');
  // paire ARBITRAIRE sweep(0,25→0,75) : baseA = 0,25, K = 0,5 (u=1 rend k·β = 0,75)
  const pair = one({ fill: FADE(CLR(0xff0000ff), GEN('sweep', [PAIR(N(0.25), N(0.75)), DUR(400)])) });
  assert.deepEqual([pair.progs[0].baseA, pair.progs[0].k], [0.25, 0.5], 'sweep(0,25→0,75) : baseA 0,25, K 0,5');
});

test('anim T7E9out-2 : tween ADMIS idem + sweep(0→1) ≡ fade-in (baseA 0) + K/baseA composés de la courbe + ramp reste baseA null', () => {
  // tween(1→0) — même classe que sweep (le prog porte l'ease custom ; baseA/K identiques aux bornes)
  const tw = one({ fill: FADE(CLR(0xff0000ff), GEN('tween', [PAIR(N(1), N(0)), DUR(400)])) });
  assert.deepEqual([tw.progs[0].ch, tw.progs[0].baseA, tw.progs[0].k], [ANIM_CH.alphaFillLeg, 1, -1], 'tween fade-out : canal 10, baseA 1, K −1');
  // sweep(0→1) = le fade-IN par sweep : baseA = k·0 = 0, K = k·1 = 1 (clamp(0 + 1·c) ≡ ramp)
  const in01 = one({ fill: FADE(CLR(0xff0000ff), GEN('sweep', [PAIR(N(0), N(1)), DUR(400)])) });
  assert.deepEqual([in01.progs[0].baseA, in01.progs[0].k], [0, 1], 'sweep(0→1) : baseA 0, K 1 (= fade-in)');
  // K COMPOSÉ du chemin : fade(A, 0,5·sweep(1→0)) → K = 0,5·(0−1) = −0,5 ; baseA = 0,5·1 = 0,5
  const k = one({ fill: FADE(CLR(0xff0000ff), MOD(N(0.5), '*', GEN('sweep', [PAIR(N(1), N(0)), DUR(400)]))) });
  assert.deepEqual([k.progs[0].baseA, k.progs[0].k], [0.5, -0.5], 'matchTimeTerm compose K ET baseA (les DEUX portent le facteur du chemin)');
  // fade-IN par ramp : baseA RESTE null (ramp ne pose pas de base — le pack ne touche PAS mixB, byte-identique)
  const ramp = one({ fill: FADE(CLR(0xff0000ff), GEN('ramp', [DUR(400)])) });
  assert.equal(ramp.progs[0].baseA, null, 'ramp : baseA null (fade-in base-0 : byte-identique au pack)');
  // throb (périodique) : baseA null aussi (le canal oscille clamp(0 + K·c), pas de départ décalé)
  const throb = one({ fill: FADE(CLR(0xff0000ff), GEN('throb', [])) });
  assert.equal(throb.progs[0].baseA, null, 'throb : baseA null (fade-in périodique)');
});

// ═══ §T7EK — colorMix (#8) + fade (#9) ÉTENDUS à seg/mesh/tex : ADMISSION KCH par kernel ═══
// L'extraction (mixPaintProg/fadePaintProg) est KERNEL-AVEUGLE (fill→8/10, color/stroke→9/11 —
// pinné T7E8-1/T7E9-1) ; c'est la table KCH qui ADMET le canal sur le kernel. T7EK élargit KCH :
// les 4 kernels de peinture portent désormais mix + fade, chacun sur le leg de SON prop.

test('anim T7EK : KCH admet le mix/fade sur les 4 kernels — fill→8/10 (mesh), color/stroke→9/11 (seg, tex), fill+stroke (shape)', () => {
  // mesh (path FILL) : le leg est le FILL ⇒ 8 (mixFill) + 10 (alphaFillLeg), PAS les canaux stroke
  assert.ok(KCH.mesh.has(ANIM_CH.mixFill) && KCH.mesh.has(ANIM_CH.alphaFillLeg), 'mesh porte 8 (mixFill) + 10 (alphaFillLeg)');
  assert.ok(!KCH.mesh.has(ANIM_CH.mixStroke) && !KCH.mesh.has(ANIM_CH.alphaStrokeLeg), 'mesh ne porte PAS 9/11 (son leg est le fill — un swap lit la mauvaise lane p0)');
  // seg (line/contour) + tex (glyph/image) : le leg est le STROKE/color ⇒ 9 (mixStroke) + 11 (alphaStrokeLeg)
  for (const [name, set] of [['seg', KCH.seg], ['tex', KCH.tex]]) {
    assert.ok(set.has(ANIM_CH.mixStroke) && set.has(ANIM_CH.alphaStrokeLeg), `${name} porte 9 (mixStroke) + 11 (alphaStrokeLeg)`);
    assert.ok(!set.has(ANIM_CH.mixFill) && !set.has(ANIM_CH.alphaFillLeg), `${name} ne porte PAS 8/10 (leg color/stroke → p0.w, jamais p0.z)`);
  }
  // shape : les DEUX jambes (fill + stroke) — inchangé (T7.e #8/#9 d'origine)
  assert.ok([8, 9, 10, 11].every((ch) => KCH.shape.has(ch)), 'shape porte les 4 canaux (fill + stroke)');
});

// ═══ §T7EC — `sweep-du-t-de-mix` + `fade(mix)` NICHÉ : drain des 2 derniers différés ═══
// Un mix PARTIEL (mix(a,b,sweep(0.2,0.8))) porte une base au facteur t (progOf baseA ch8/9) ;
// un fade(mix(...)) NICHÉ arme les DEUX canaux de la jambe (nestedFadeMix). Le TRIPLE (fade
// d'un mix partiel) est FILTRÉ → base-compté (nestedFadeMix rend null, une jambe ≠ 2 bases).

test('anim T7EC-0 : SEL_AUXBASE = bit 13 (8192), DISJOINT des bits ch/kind/ease/ampFed', () => {
  assert.equal(SEL_AUXBASE, 8192, 'bit 13 = 8192 (après ampFed bit 12 = 4096) — le contrat de fil');
  // aucun sel légal (ch ≤ 11, kind ≤ 11, ease ≤ 15, ampFed) ne pose le bit 13 : packSel MAX < 8192
  const maxSel = packSel(11, ANIM_KIND.shake, ANIM_EASE.pre, true); // 15·256 + 11·16 + 11 + 4096 = 8043
  assert.ok((maxSel & SEL_AUXBASE) === 0 && maxSel < SEL_AUXBASE, `packSel MAX (${maxSel}) n'atteint JAMAIS le bit 13 (décision POST-hoc |=)`);
});

test('anim T7EC-1 : progOf sweep/tween sur mixFill(8)/mixStroke(9) → baseA = k·a (était null #8) ; mix PLEIN reste base 0/null', () => {
  // mix(a, b, sweep(0.2, 0.8)) : le facteur t va de 0,2 à 0,8 ⇒ baseA = k·0,2, K = k·(0,8−0,2) = 0,6
  // (comparaisons à tolérance — b−a n'est pas exact en f64 ; cf. B10)
  const f = mixPaintProg('fill', MIX(CLR(0xff0000ff), CLR(0x00ff00ff), GEN('sweep', [PAIR(N(0.2), N(0.8)), DUR(300)])));
  assert.equal(f.ch, ANIM_CH.mixFill, 'mixFill : canal 8');
  assert.ok(Math.abs(f.baseA - 0.2) < 1e-12 && Math.abs(f.k - 0.6) < 1e-12, 'mixFill : baseA = 0,2 (le t-base), K = 0,6');
  const s = mixPaintProg('stroke', MIX(CLR(0xff0000ff), CLR(0x00ff00ff), GEN('tween', [PAIR(N(0.25), N(0.75)), DUR(300)])));
  assert.deepEqual([s.ch, s.baseA, s.k], [ANIM_CH.mixStroke, 0.25, 0.5], 'mixStroke : baseA = 0,25, K = 0,5 (tween même classe, valeurs f64-exactes)');
  // K COMPOSÉ du chemin : mix(a, b, 0,5·sweep(0.4, 0.8)) → baseA = 0,5·0,4 = 0,2 ; K = 0,5·(0,8−0,4) = 0,2
  const k = mixPaintProg('fill', MIX(CLR(0xff0000ff), CLR(0x00ff00ff), MOD(N(0.5), '*', GEN('sweep', [PAIR(N(0.4), N(0.8)), DUR(300)]))));
  assert.ok(Math.abs(k.baseA - 0.2) < 1e-12 && Math.abs(k.k - 0.2) < 1e-12, 'matchTimeTerm compose K ET baseA (les deux portent le facteur du chemin)');
  // mix PLEIN : throb (baseA null) ; sweep(0→1) (baseA = k·0 = 0 ≠ null mais 0 ⇒ le pack ne pose PAS d'aux)
  assert.equal(mixPaintProg('fill', MIX(CLR(0xff0000ff), CLR(0x00ff00ff), GEN('throb'))).baseA, null, 'throb : baseA null (mix plein périodique — byte-identique #8)');
  assert.equal(mixPaintProg('fill', MIX(CLR(0xff0000ff), CLR(0x00ff00ff), GEN('sweep', [PAIR(N(0), N(1)), DUR(300)]))).baseA, 0, 'sweep(0→1) : baseA 0 (mix plein — le pack n\'arme pas l\'aux)');
});

test('anim T7EC-2 : nestedFadeMix — fade(mix(...)) → 2 progs {mix ch8 mixB=B, fade ch10} ; leg color/stroke → 9/11', () => {
  // fill : fade(mix(up, down, throb()), ramp()) — mix PLEIN + fade-in ⇒ mix ch8 (mixB=down) + fade ch10
  const nf = nestedFadeMix('fill', FADE(MIX(TOK('up'), TOK('down'), GEN('throb')), GEN('ramp', [DUR(100)])));
  assert.ok(nf, 'fade(mix) reconnu');
  assert.deepEqual([nf.mix.ch, nf.mix.kind], [ANIM_CH.mixFill, ANIM_KIND.throb], 'mix → canal 8, kind throb');
  assert.deepEqual(nf.mix.mixB, TOK('down'), 'mix porte B (down) pour le pack');
  assert.equal(nf.mix.baseA, null, 'mix PLEIN (throb) : baseA null');
  assert.deepEqual([nf.fade.ch, nf.fade.kind], [ANIM_CH.alphaFillLeg, ANIM_KIND.fin], 'fade → canal 10, ramp (fin)');
  // color (stroke-like) : mix → 9, fade → 11 (le pack résout le leg comme #8/#9)
  const nc = nestedFadeMix('color', FADE(MIX(CLR(0xff0000ff), CLR(0x00ff00ff), GEN('throb')), GEN('throb')));
  assert.deepEqual([nc.mix.ch, nc.fade.ch], [ANIM_CH.mixStroke, ANIM_CH.alphaStrokeLeg], 'color = stroke-like : mix 9 + fade 11');
  // mix interne à FULL sweep (baseA 0, pas partiel) : ADMIS
  const full = nestedFadeMix('fill', FADE(MIX(CLR(0xff0000ff), CLR(0x00ff00ff), GEN('sweep', [PAIR(N(0), N(1)), DUR(300)])), GEN('ramp', [DUR(100)])));
  assert.ok(full && full.mix.baseA === 0, 'mix FULL sweep (baseA 0) : fade(mix) ADMIS');
});

test('anim T7EC-3 : le TRIPLE (fade d\'un mix PARTIEL) est FILTRÉ → null (base-compté) ; refus divers rendent null', () => {
  // fade(mix(a, b, sweep(0.2, 0.8)), ramp()) : le mix interne est PARTIEL (baseA 0,2) ⇒ 2 bases sur
  // 1 jambe ⇒ REJET (nestedFadeMix null) — le tout retombe base-compté (paintAt photographie statique)
  const triple = nestedFadeMix('fill', FADE(MIX(CLR(0xff0000ff), CLR(0x00ff00ff), GEN('sweep', [PAIR(N(0.2), N(0.8)), DUR(300)])), GEN('ramp', [DUR(100)])));
  assert.equal(triple, null, 'TRIPLE (mix partiel + fade) : null (base-compté, jamais 2 bases sur 1 jambe)');
  // pas un fade au top ⇒ null (mix seul passe par mixPaintProg)
  assert.equal(nestedFadeMix('fill', MIX(TOK('up'), TOK('down'), GEN('throb'))), null, 'mix nu : pas un fade(mix)');
  // fade(COULEUR) (A pas un mix) ⇒ null (fade plain passe par fadePaintProg)
  assert.equal(nestedFadeMix('fill', FADE(TOK('up'), GEN('throb'))), null, 'fade(couleur) : pas un mix interne');
  // mix interne inacceptable (B non-couleur) ⇒ null (mixPaintProg rend null)
  assert.equal(nestedFadeMix('fill', FADE(MIX(TOK('up'), COL(0), GEN('throb')), GEN('ramp', [DUR(100)]))), null, 'mix interne refusé (B colonne) ⇒ null');
  // courbe de fade inacceptable (spring) ⇒ null (fadeCurveProg rend null)
  assert.equal(nestedFadeMix('fill', FADE(MIX(TOK('up'), TOK('down'), GEN('throb')), GEN('spring', [COL(0)]))), null, 'courbe α spring (needsRuntime) ⇒ null');
});

test('anim T7EC-4 : fadeCurveProg (refactor) préserve TOUS les verdicts de fadePaintProg — fade plain + mix intacts', () => {
  // fade PLAIN inchangé : throb → ch10, ramp → fin, sweep(1→0) admis (#9-out)
  assert.equal(fadePaintProg('fill', FADE(CLR(0xff0000ff), GEN('throb'))).ch, ANIM_CH.alphaFillLeg, 'fade plain throb → ch10 (intact)');
  assert.equal(fadePaintProg('fill', FADE(CLR(0xff0000ff), GEN('ramp', [DUR(300)]))).fin, true, 'fade plain ramp → fin (intact)');
  assert.equal(fadePaintProg('fill', FADE(CLR(0xff0000ff), GEN('sweep', [PAIR(N(1), N(0)), DUR(400)]))).baseA, 1, 'fade-out sweep(1→0) : baseA 1 (#9-out intact)');
  // rejets préservés (le cœur fadeCurveProg rejette needsRuntime/ampFeed comme avant)
  assert.equal(fadePaintProg('fill', FADE(CLR(0xff0000ff), GEN('spring', [COL(0)]))), null, 'spring (needsRuntime) rejeté (intact)');
  assert.equal(fadePaintProg('fill', FADE(CLR(0xff0000ff), GEN('wave', [GEN('sin'), COL(0), DUR(1000)]))), null, 'amp:feed rejeté (intact)');
  assert.equal(fadePaintProg('fill', FADE(N(3), GEN('throb'))), null, 'A non-couleur rejeté (isColor intact)');
  // mixPaintProg intact
  assert.equal(mixPaintProg('fill', MIX(TOK('up'), TOK('down'), GEN('throb'))).ch, ANIM_CH.mixFill, 'mix plain intact');
});

test('anim T7EC-5 : intégration via extractSceneAnim (dispatch) — drain 2 progs, triple base-compté, leg stroke', () => {
  // fill : fade(mix(...)) DRAINÉ → 2 progs {ch8, ch10}, dropped 0
  const drain = one({ fill: FADE(MIX(TOK('up'), TOK('down'), GEN('throb')), GEN('ramp', [DUR(100)])) });
  assert.deepEqual(drain.progs.map((p) => p.ch).sort((a, b) => a - b), [ANIM_CH.mixFill, ANIM_CH.alphaFillLeg], 'fill : mix 8 + fade 10 (2 canaux)');
  assert.equal(drain.dropped, 0, 'DRAINÉ, jamais compté');
  // stroke : fade(mix(...)) → {ch9, ch11}
  const st = one({ stroke: FADE(MIX(CLR(0x11223344), CLR(0x55667788), GEN('throb')), GEN('throb')) });
  assert.deepEqual(st.progs.map((p) => p.ch).sort((a, b) => a - b), [ANIM_CH.mixStroke, ANIM_CH.alphaStrokeLeg], 'stroke : mix 9 + fade 11');
  // TRIPLE : le dispatch retombe base-compté (nestedFadeMix null, puis mix/fadePaintProg null aussi)
  const triple = one({ fill: FADE(MIX(CLR(0xff0000ff), CLR(0x00ff00ff), GEN('sweep', [PAIR(N(0.2), N(0.8)), DUR(300)])), GEN('ramp', [DUR(100)])) });
  assert.deepEqual([triple.progs.length, triple.dropped], [0, 1], 'TRIPLE : 0 prog, 1 dropped (base-compté, jamais silencieux)');
});

// ═══ §T7F2 — #7 opacity de CONTENEUR : fan-out ch0 (héritage aux feuilles) ═══
// Le conteneur n'a pas de draw ⇒ son opacity time-gen est TRANSPORTÉE : un prog ch0
// origine-conteneur (fromOp) dans les progs de CHAQUE feuille descendante — animAlpha
// multiplie feuille × conteneur(s) (machinerie scellée, zéro WGSL). Gates per-feuille
// drop-comptés : stagger (phase per-instance ⊗ fondu de groupe) et base animMeta.z
// partagée (≤ 1 ch0-à-base par draw, et seul). Périmètre = OPACITY (rotate/scale = f.3).

const GRP = (props, extra = {}) => ({ op: 0, t: extra.t ?? 'group', parent: extra.parent ?? -1, perBar: false, key: null, when: null, count: extra.count ?? null, props });

test('anim T7F2-1 : throb/ramp de conteneur → prog ch0 hérité (fromOp, settleZero) ; le conteneur n\'arme rien ni ne compte', () => {
  for (const [gen, kind] of [[GEN('throb', []), ANIM_KIND.throb], [GEN('ramp', [DUR(400)]), FIN]]) {
    const a = extractSceneAnim([GRP({ opacity: gen }), ND({ size: N(4) }, { parent: 0 })]);
    assert.equal(a[0], null, 'conteneur : progs 0, dropped 0 (transporté — ni armé ni compté)');
    assert.equal(a[1].progs.length, 1, 'feuille : UN prog hérité');
    const p = a[1].progs[0];
    assert.deepEqual([p.ch, p.kind, p.k, p.prop], [ANIM_CH.alpha, kind, 1, 'opacity'], 'canal 0 (alpha), MÊME chemin que l\'opacity d\'une feuille');
    assert.equal(p.fromOp, 0, 'origine-conteneur marquée (index du group)');
    assert.equal(p.settleZero, true, 'le slot hérité ne settle-marque JAMAIS (c(u≥1)=1 tient le settle au fil — pas de re-fold cross-feuilles)');
    assert.equal(a[1].dropped, 0);
  }
  // P3 : const·gen (alphaStrict) — K composé
  const k = extractSceneAnim([GRP({ opacity: MOD(N(0.5), '*', GEN('throb', [])) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(k[1].progs[0].k, 0.5, 'P3 conteneur : K = 0,5');
  // le MÊME objet prog pour toutes les feuilles (genRef partagé = identité settle/bake)
  const two = extractSceneAnim([GRP({ opacity: GEN('throb', []) }), ND({ size: N(4) }, { parent: 0 }), ND({ size: N(6) }, { parent: 0, op: 2 })]);
  assert.equal(two[1].progs[0], two[2].progs[0], 'UN AnimProg partagé (mémo par conteneur — le genRef est l\'identité settle/bake)');
});

test('anim T7F2-2 : nesting — un prog ch0 PAR ancêtre à opacity time-gen (ordre proche→racine) ; repeat compte aussi', () => {
  const a = extractSceneAnim([
    GRP({ opacity: GEN('throb', []) }),
    GRP({ opacity: GEN('ramp', [DUR(200)]) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
  ]);
  assert.equal(a[2].progs.length, 2, '2 ancêtres animés ⇒ 2 progs ch0 hérités (animAlpha les multiplie tous)');
  assert.deepEqual(a[2].progs.map((p) => [p.ch, p.kind, p.fromOp]), [[ANIM_CH.alpha, FIN, 1], [ANIM_CH.alpha, ANIM_KIND.throb, 0]], 'ordre proche→racine, fromOp exacts');
  assert.deepEqual([a[0], a[1]], [null, null], 'les DEUX conteneurs : ni armés ni comptés');
  // repeat-conteneur : la même transportabilité
  const r = extractSceneAnim([GRP({ opacity: GEN('throb', []) }, { t: 'repeat', count: 3 }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(r[1].progs[0].fromOp, 0, 'repeat{opacity: throb} : hérité pareil');
});

test('anim T7F2-3 : opacity conteneur STATIQUE (const) ou PER-BARRE (feed) → AUCUN prog hérité (le fold groupFx la garde)', () => {
  const st = extractSceneAnim([GRP({ opacity: N(0.5) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual(st, [null, null], 'const : rien (foldée statique — byte-inertie)');
  const pb = extractSceneAnim([GRP({ opacity: COL(0) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual(pb, [null, null], 'per-barre (feed) : rien (fold dyn.o — un feed n\'est PAS time-gen)');
  // hors-pattern time-gen (P2 additif — alphaStrict refuse) : conteneur DROPPED (l'ancien monde), zéro héritage
  const p2 = extractSceneAnim([GRP({ opacity: MOD(N(0.5), '+', GEN('throb', [])) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([p2[0].dropped, p2[1]], [1, null], 'P2 conteneur : drop-compté AU conteneur, feuille intacte (re-fold genBase au pack)');
  // per-barre × gen (K non-const) : idem — dropped conteneur, jamais hérité
  const pg = extractSceneAnim([GRP({ opacity: MOD(COL(0), '*', GEN('ramp', [])) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([pg[0].dropped, pg[1]], [1, null], 'feed·gen : hors-pattern (matchTimeTerm) — compté, non transporté');
  // spring (needsRuntime) et amp:feed : hors v1 hérité — drop-comptés au conteneur
  const sp = extractSceneAnim([GRP({ opacity: GEN('spring', [COL(0)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([sp[0].dropped, sp[1]], [1, null], 'spring conteneur : état runtime partagé + base fa[14] runtime ⇒ refusé-compté');
  const af = extractSceneAnim([GRP({ opacity: GEN('wave', [GEN('sin'), COL(0), DUR(1000)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([af[0].dropped, af[1]], [1, null], 'amp:feed conteneur : détournerait l\'unique i_amp du draw ⇒ refusé-compté');
  // neg(gen) : alphaStrict (racine ≠ gen|const·gen) — refusé-compté
  const ng = extractSceneAnim([GRP({ opacity: NEG(GEN('throb', [])) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([ng[0].dropped, ng[1]], [1, null], 'neg(throb) : alphaStrict refuse (miroir extractProp ch0)');
});

test('anim T7F2-4 : PHASE UNIFORME — sous un stagger hérité (spread > 0), l\'héritage est REFUSÉ-COMPTÉ à la feuille (slot.w per-draw)', () => {
  const a = extractSceneAnim([
    GRP({ stagger: N(1), opacity: GEN('throb', []) }),
    ND({ size: N(4) }, { parent: 0 }),
  ]);
  assert.equal(a[1].progs.length, 0, 'feuille staggée : AUCUN prog hérité (le fondu se désynchroniserait per-instance)');
  assert.equal(a[1].dropped, 1, 'refus COMPTÉ à la feuille (précédent rotDesync T7.c #4) — jamais silencieux');
  assert.ok(a[1].spread > 0, 'le spread (cadence de naissance) reste, lui');
  // le stagger peut venir d'un AUTRE ancêtre que le conteneur animé
  const b = extractSceneAnim([
    GRP({ stagger: N(0.3) }),
    GRP({ opacity: GEN('ramp', []) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
  ]);
  assert.deepEqual([b[2].progs.length, b[2].dropped], [0, 1], 'stagger d\'un ancêtre ⊗ opacity d\'un autre : refus pareil');
  // une feuille SŒUR hors du stagger transporte, elle
  const c = extractSceneAnim([
    GRP({ opacity: GEN('throb', []) }),
    GRP({ stagger: N(1) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
    ND({ size: N(4) }, { parent: 0, op: 3 }),
  ]);
  assert.deepEqual([c[2].progs.length, c[2].dropped], [0, 1], 'feuille sous le stagger : refusée-comptée');
  assert.deepEqual([c[3].progs.length, c[3].dropped], [1, 0], 'feuille sœur SANS stagger : transporte (spread 0 ⇒ an.stag 0 ⇒ EN PHASE)');
});

test('anim T7F2-5 : BASE animMeta.z partagée — un ch0-à-base (sweep a≠0 / spring propre) doit être SEUL ; l\'hérité cède toujours', () => {
  // conteneur sweep(0.3→1) SEUL sur une feuille nue : admis, baseA = 0,3 (le slot portera animMeta.z)
  const solo = extractSceneAnim([GRP({ opacity: GEN('sweep', [PAIR(N(0.3), N(1)), DUR(300)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(solo[1].progs.length, 1, 'sweep conteneur SEUL : transporté');
  assert.ok(Math.abs(solo[1].progs[0].baseA - 0.3) < 1e-12, 'baseA = k·a = 0,3 (fondu net 1→0 pareil : base 1)');
  // + opacity PROPRE animée (base-free) : le sweep hérité (base ≠ 0) CÈDE — compté ; le propre reste
  const own = extractSceneAnim([GRP({ opacity: GEN('sweep', [PAIR(N(1), N(0)), DUR(300)]) }), ND({ size: N(4), opacity: GEN('throb', []) }, { parent: 0 })]);
  assert.deepEqual([own[1].progs.length, own[1].dropped], [1, 1], 'sweep(1→0) hérité ⊗ throb propre : l\'hérité cède (la base fa[14] polluerait le slot propre)');
  assert.equal(own[1].progs[0].fromOp, undefined, 'le prog restant est le PROPRE (jamais dégradé)');
  // l'inverse : opacity PROPRE à base (sweep a≠0) ⇒ TOUT hérité cède (même base-free)
  const ownBase = extractSceneAnim([GRP({ opacity: GEN('throb', []) }), ND({ size: N(4), opacity: GEN('sweep', [PAIR(N(0.2), N(1)), DUR(300)]) }, { parent: 0 })]);
  assert.deepEqual([ownBase[1].progs.length, ownBase[1].dropped], [1, 1], 'throb hérité ⊗ sweep propre à base : l\'hérité cède');
  assert.ok(Math.abs(ownBase[1].progs[0].baseA - 0.2) < 1e-12, 'le propre garde SA base');
  // spring PROPRE (base runtime fa[14]) ⇒ l'hérité cède aussi
  const ownSpring = extractSceneAnim([GRP({ opacity: GEN('throb', []) }), ND({ size: N(4), opacity: GEN('spring', [COL(0)]) }, { parent: 0 })]);
  assert.deepEqual([ownSpring[1].progs.length, ownSpring[1].dropped], [1, 1], 'spring propre : base RUNTIME per-frame ⇒ l\'hérité cède');
  // deux conteneurs base-free + propre base-free : TOUT compose (3 slots ch0, fa[14] = 0)
  const all = extractSceneAnim([
    GRP({ opacity: GEN('throb', []) }),
    GRP({ opacity: GEN('ramp', []) }, { parent: 0 }),
    ND({ size: N(4), opacity: GEN('sweep', [PAIR(N(0), N(1)), DUR(300)]) }, { parent: 1 }),
  ]);
  assert.deepEqual([all[2].progs.length, all[2].dropped], [3, 0], 'base-free (throb/ramp/sweep 0→1) : les 3 composent');
  // deux conteneurs à base (2 sweeps a≠0) : aucun ne peut coexister ⇒ les DEUX cèdent (comptés)
  const twoB = extractSceneAnim([
    GRP({ opacity: GEN('sweep', [PAIR(N(1), N(0)), DUR(300)]) }),
    GRP({ opacity: GEN('sweep', [PAIR(N(0.5), N(1)), DUR(300)]) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
  ]);
  assert.deepEqual([twoB[2].progs.length, twoB[2].dropped], [0, 2], '2 sweeps-à-base nichés : les deux cèdent (une seule animMeta.z) — comptés, jamais silencieux');
});

test('anim T7F2-6 : ephBatchAnimOK refuse un prog hérité (la voie batchée settle-marque sans consulter settleZero)', () => {
  const a = extractSceneAnim([GRP({ opacity: GEN('ramp', [DUR(200)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(ephBatchAnimOK(a[1]), false, 'fin PURE mais HÉRITÉE (fromOp) : hors-batch (solo = fade depuis SA naissance, exact)');
  assert.equal(ephBatchAnimOK(a[0]), true, 'null : toujours batchable');
  const own = extractSceneAnim([ND({ size: GEN('ramp', []) })]);
  assert.equal(ephBatchAnimOK(own[0]), true, 'fin propre : batchable (inchangé)');
});

test('anim T7F2-7 : conteneur VIDE — l\'opacity transportable à ZÉRO feuille descendante est DROP-COMPTÉE au conteneur (purge finding 2, jamais silencieux)', () => {
  // groupe seul, aucun descendant : transporté à 0 feuille ⇒ ni armé ni hérité ⇒ COMPTÉ ici
  const lone = extractSceneAnim([GRP({ opacity: GEN('ramp', [DUR(200)]) })]);
  assert.deepEqual([lone[0].progs.length, lone[0].dropped], [0, 1], 'groupe vide : dropped 1 (le continue optimiste sautait le compte)');
  // niché VIDE : group{opacity} > group{} — 0 prim sous le porteur ⇒ compté au PORTEUR
  const nested = extractSceneAnim([GRP({ opacity: GEN('throb', []) }), GRP({}, { parent: 0 })]);
  assert.deepEqual([nested[0].progs.length, nested[0].dropped, nested[1]], [0, 1, null], 'group > group (0 feuille) : compté au porteur seul');
  // repeat vide : la même classe
  const rep = extractSceneAnim([GRP({ opacity: GEN('throb', []) }, { t: 'repeat', count: 2 })]);
  assert.deepEqual([rep[0].progs.length, rep[0].dropped], [0, 1], 'repeat vide : compté pareil');
  // GARDE : un conteneur AVEC feuille reste ni-armé-ni-compté (couvert feuille-par-feuille,
  // transporté OU refusé-compté — T7F2-1/-4) : le compte vide ne double-compte JAMAIS.
  const full = extractSceneAnim([GRP({ opacity: GEN('ramp', []) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(full[0], null, 'conteneur habité : toujours null (le fan-out couvre — zéro double-compte)');
  const refused = extractSceneAnim([GRP({ stagger: N(1), opacity: GEN('throb', []) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(refused[0].dropped, 0, 'conteneur habité dont TOUTES les feuilles refusent : le refus est compté À la feuille (1×), jamais re-compté au conteneur');
  assert.equal(refused[1].dropped, 1, '… et la feuille refusante porte bien SON compte');
});

test('anim T7F2-8 (purge r2, owner « GROUP OPACITY WINS THE CAP ») : hérités PRÉPENDÉS avant les progs propres + cap-3 des hérités (le 4e refusé-COMPTÉ)', () => {
  // (a) PRÉPEND — feuille RICHE (3 anims propres) : l'hérité passe DEVANT. Le cap-3 de
  // l'attache garde les 3 PREMIERS transportables ⇒ l'hérité SURVIT, un propre droppe
  // (la perte cap-3 bénigne pré-déclarée). Appendé (le bug r2), il était droppé par le
  // cap PENDANT que le skip groupFx (pré-cap) supprimait le fold ⇒ feuille PLEINE.
  const rich = extractSceneAnim([
    GRP({ opacity: GEN('sweep', [PAIR(N(1), N(0)), DUR(500)]) }),
    ND({ at: COORD(N(0), MOD(COL(0), '+', GEN('ramp', [DUR(300)]))), size: GEN('ramp', [DUR(300)]), rotate: GEN('ramp', [DUR(300)]) }, { parent: 0 }),
  ]);
  assert.equal(rich[1].progs.length, 4, 'feuille riche : 3 propres + 1 hérité — TOUS extraits (le cap de l\'attache tranche les PROPRES)');
  assert.equal(rich[1].progs[0].fromOp, 0, 'PRÉPENDÉ : l\'hérité est progs[0] — il GAGNE le cap-3 de l\'attache (le fondu du groupe atteint la feuille)');
  assert.deepEqual(rich[1].progs.slice(1).map((p) => [p.ch, p.fromOp]), [[ANIM_CH.y, undefined], [ANIM_CH.half, undefined], [ANIM_CH.rot, undefined]], 'les propres SUIVENT, ordre d\'extraction intact');
  assert.equal(rich[1].dropped, 0, 'rien de compté à l\'extraction (l\'excédent PROPRE sera drop-compté à l\'attache)');
  // (b) CAP-3 DES HÉRITÉS — 4 conteneurs-à-opacity nichés : les 3 PROCHES transportés, le
  // plus LOINTAIN (racine) refusé-COMPTÉ à la feuille. Il n'aurait JAMAIS de slot (les 3
  // prépendés ch0 le devancent sur chaque kernel) ⇒ fromOp ∉ progs ⇒ groupFx re-folde son
  // genBASE (le settle du groupe, uniforme au repos) — jamais le skip-plein d'avant.
  const four = extractSceneAnim([
    GRP({ opacity: GEN('throb', []) }),
    GRP({ opacity: GEN('ramp', [DUR(200)]) }, { parent: 0 }),
    GRP({ opacity: GEN('ramp', [DUR(300)]) }, { parent: 1 }),
    GRP({ opacity: GEN('ramp', [DUR(400)]) }, { parent: 2 }),
    ND({ size: N(4) }, { parent: 3 }),
  ]);
  assert.deepEqual([four[4].progs.length, four[4].dropped], [3, 1], '4 nichés : 3 transportés + le 4e refusé-COMPTÉ à la feuille (jamais silencieux)');
  assert.deepEqual(four[4].progs.map((p) => p.fromOp), [3, 2, 1], 'les 3 PROCHES survivent (ordre proche→racine) — la RACINE (0) est le refusé');
  assert.ok(four[4].progs.every((p) => p.ch === ANIM_CH.alpha), 'tous ch0 (transportables sur CHAQUE kernel — l\'invariant du cap-survie)');
  // (c) byte-inertie — sans conteneur time-gen, AUCUN re-ordre (le monde existant intact)
  const own = extractSceneAnim([
    GRP({ opacity: N(0.5) }),
    ND({ at: COORD(N(0), MOD(COL(0), '+', GEN('ramp', [DUR(300)]))), size: GEN('ramp', [DUR(300)]), rotate: GEN('ramp', [DUR(300)]) }, { parent: 0 }),
  ]);
  assert.deepEqual(own[1].progs.map((p) => [p.ch, p.fromOp]), [[ANIM_CH.y, undefined], [ANIM_CH.half, undefined], [ANIM_CH.rot, undefined]], 'conteneur const : zéro hérité, ordre propre INTACT (byte-inertie)');
});

// ═══ §T7F3 — #7 rotate/scale de CONTENEUR : affine-VS autour de P (canaux 12/13) ═══
// Le conteneur n'a pas de draw ⇒ son rotate/scale time-gen est TRANSPORTÉ par l'affine
// per-draw du VS (containerAffine — pxpoint' = P + R(θ)·S(s)·(pxpoint − P)) : un prog
// ch12 (rot, ADDITIF — la loi rotI) / ch13 (scale, MULTIPLICATIF — la loi scaleI)
// origine-conteneur (fromOp) dans les progs de CHAQUE feuille descendante. Gates
// per-feuille drop-comptés : stagger (phase uniforme), cap-3 partagé des hérités, et
// la BORNE v1 « une affine-P par feuille » (les no-pivot COMPOSENT — même P effectif ;
// un 2e pivoté droppe). Le scale est STRICT (P1/P3, sweep a=0 seul — facteur ≡ K·c).

test('anim T7F3-1 : rotate/scale de conteneur → progs ch12/13 hérités (fromOp, settleZero) ; le conteneur n\'arme rien ni ne compte', () => {
  for (const [prop, ch, gen, kind] of [
    ['rotate', ANIM_CH.containerRot, GEN('throb', []), ANIM_KIND.throb],
    ['rotate', ANIM_CH.containerRot, GEN('ramp', [DUR(400)]), FIN],
    ['scale', ANIM_CH.containerScale, GEN('throb', []), ANIM_KIND.throb],
    ['scale', ANIM_CH.containerScale, GEN('ramp', [DUR(400)]), FIN],
  ]) {
    const a = extractSceneAnim([GRP({ [prop]: gen }), ND({ size: N(4) }, { parent: 0 })]);
    assert.equal(a[0], null, `conteneur ${prop} : ni armé ni compté (transporté)`);
    assert.equal(a[1].progs.length, 1, 'feuille : UN prog hérité');
    const p = a[1].progs[0];
    assert.deepEqual([p.ch, p.kind, p.k, p.prop, p.fromOp], [ch, kind, 1, prop, 0], `canal ${ch}, MÊME chemin progOf que la prop de feuille`);
    assert.equal(p.settleZero, true, 'le slot hérité ne settle-marque JAMAIS (c(u≥1)=1 tient le settle au fil — miroir f.2)');
    assert.equal(a[1].dropped, 0);
  }
  // P3 : const·gen — K composé (rotate : 0,8 rad d'amplitude ; scale : ×2 max)
  const k = extractSceneAnim([GRP({ rotate: MOD(N(0.8), '*', GEN('throb', [])), scale: MOD(N(2), '*', GEN('throb', [])) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual(k[1].progs.map((p) => [p.ch, p.k]), [[ANIM_CH.containerRot, 0.8], [ANIM_CH.containerScale, 2]], 'P3 : K composés — rot AVANT scale (l\'ordre du walk, même ancêtre)');
  // rotate + scale du MÊME groupe = 2 progs, même fromOp (même P — ils composent)
  assert.ok(k[1].progs.every((p) => p.fromOp === 0));
  // le MÊME objet prog pour toutes les feuilles (genRef partagé = identité settle/bake)
  const two = extractSceneAnim([GRP({ rotate: GEN('throb', []) }), ND({ size: N(4) }, { parent: 0 }), ND({ size: N(6) }, { parent: 0, op: 2 })]);
  assert.equal(two[1].progs[0], two[2].progs[0], 'UN AnimProg partagé (mémo par conteneur)');
});

test('anim T7F3-2 : le SPLIT des formes — additif rot (P1-P4, sweep a≠0 OK : le côté a folde au bake) vs scale STRICT (P1/P3, sweep a=0 seul)', () => {
  // ROT : P2/P4 admis (canal ADDITIF — le résidu statique folde via le bake pk de groupFx)
  const p2 = extractSceneAnim([GRP({ rotate: MOD(N(0.3), '+', GEN('throb', [])) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([p2[0], p2[1].progs[0].ch, p2[1].progs[0].k], [null, ANIM_CH.containerRot, 1], 'rot P2 (0,3 + throb) : transporté — 0,3 foldera (bake), le slot porte K·c');
  // ROT : sweep(a≠0) admis (le côté a vit au bake « fin → côté a » — jamais une base de slot)
  const sw = extractSceneAnim([GRP({ rotate: GEN('sweep', [PAIR(N(0.2), N(0.9)), DUR(300)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.ok(Math.abs(sw[1].progs[0].k - 0.7) < 1e-12, 'rot sweep(0,2→0,9) : K = b−a = 0,7 (le 0,2 est le bake côté a)');
  assert.equal(sw[1].progs[0].baseA, null, 'JAMAIS un baseA sur ch12 (animMeta.z est au ch0 — aucune pollution)');
  // SCALE : sweep(0→2) admis (facteur = K·c = 2c EXACT — 0→×2)
  const s0 = extractSceneAnim([GRP({ scale: GEN('sweep', [PAIR(N(0), N(2)), DUR(300)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([s0[0], s0[1].progs[0].k], [null, 2], 'scale sweep(0→2) : transporté, K = 2');
  // SCALE : sweep(1→2) REFUSÉ (facteur a + (b−a)c ≠ K·c — pas de lane de base en v1) — compté au conteneur
  const s1 = extractSceneAnim([GRP({ scale: GEN('sweep', [PAIR(N(1), N(2)), DUR(300)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([s1[0].dropped, s1[1]], [1, null], 'scale sweep(a≠0) : hors v1 — drop-compté AU conteneur, feuille intacte (fold genBase au pack)');
  // SCALE : P2 additif REFUSÉ (strict multiplicatif — miroir alphaStrict)
  const sp2 = extractSceneAnim([GRP({ scale: MOD(N(0.3), '+', GEN('throb', [])) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual([sp2[0].dropped, sp2[1]], [1, null], 'scale P2 (0,3 + throb) : refusé-compté (un facteur ne se décompose pas additivement)');
  // spring (needsRuntime) et amp:feed : hors v1 — comptés au conteneur (rot ET scale)
  for (const prop of ['rotate', 'scale']) {
    const sp = extractSceneAnim([GRP({ [prop]: GEN('spring', [COL(0)]) }), ND({ size: N(4) }, { parent: 0 })]);
    assert.deepEqual([sp[0].dropped, sp[1]], [1, null], `spring ${prop} conteneur : refusé-compté`);
    const af = extractSceneAnim([GRP({ [prop]: GEN('wave', [GEN('sin'), COL(0), DUR(1000)]) }), ND({ size: N(4) }, { parent: 0 })]);
    assert.deepEqual([af[0].dropped, af[1]], [1, null], `amp:feed ${prop} conteneur : refusé-compté (containerAffine ne lit pas i_amp)`);
  }
  // statique (const) et per-barre (feed) : AUCUN prog (le fold groupFx/rotI/scaleI les garde)
  const st = extractSceneAnim([GRP({ rotate: N(0.5), scale: N(2) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual(st, [null, null], 'const : rien (foldés statiques — byte-inertie)');
  const pb = extractSceneAnim([GRP({ rotate: COL(0), scale: COL(0) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual(pb, [null, null], 'per-barre (feed) : rien (la voie dyn rotI/scaleI — un feed n\'est PAS time-gen)');
});

test('anim T7F3-3 : BORNE v1 — une affine-P par feuille : les no-pivot COMPOSENT (même P = centre feuille), un 2e pivoté DROPPE', () => {
  const AT = COORD(N(100), N(200), 'screen');
  // 2 no-pivot nichés : COMPOSENT (θ somme, s produit — même P effectif)
  const np = extractSceneAnim([
    GRP({ rotate: GEN('throb', []) }),
    GRP({ scale: GEN('ramp', [DUR(200)]) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
  ]);
  assert.deepEqual(np[2].progs.map((p) => [p.ch, p.fromOp]), [[ANIM_CH.containerScale, 1], [ANIM_CH.containerRot, 0]], '2 no-pivot : les DEUX transportés (ordre proche→racine)');
  assert.equal(np[2].dropped, 0);
  // pivoté (proche) + no-pivot (racine) : le PROCHE gagne, l'autre droppe-compté
  const pv = extractSceneAnim([
    GRP({ rotate: GEN('throb', []) }),
    GRP({ at: AT, rotate: GEN('ramp', [DUR(200)]) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
  ]);
  assert.deepEqual(pv[2].progs.map((p) => [p.ch, p.fromOp]), [[ANIM_CH.containerRot, 1]], 'le pivoté PROCHE transporte seul');
  assert.equal(pv[2].dropped, 1, 'le no-pivot racine droppe-compté (P ≠ — le parent ne porte qu\'UN P)');
  // no-pivot (proche) + pivoté (racine) : pareil — la clé du proche (−1) gagne
  const inv = extractSceneAnim([
    GRP({ at: AT, rotate: GEN('throb', []) }),
    GRP({ scale: GEN('ramp', [DUR(200)]) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
  ]);
  assert.deepEqual(inv[2].progs.map((p) => [p.ch, p.fromOp]), [[ANIM_CH.containerScale, 1]], 'le no-pivot PROCHE gagne (clé −1)');
  assert.equal(inv[2].dropped, 1, 'le pivoté racine droppe-compté');
  // 2 pivotés : le proche gagne (les `at` sont incomparables au compile — même valeur droppe)
  const two = extractSceneAnim([
    GRP({ at: AT, rotate: GEN('throb', []) }),
    GRP({ at: COORD(N(100), N(200), 'screen'), rotate: GEN('ramp', [DUR(200)]) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
  ]);
  assert.deepEqual([two[2].progs.length, two[2].progs[0].fromOp, two[2].dropped], [1, 1, 1], '2 pivotés nichés : le PROCHE transporte, l\'autre compté');
  // le rotate ET le scale du MÊME pivoté composent (même clé — son op)
  const both = extractSceneAnim([
    GRP({ at: AT, rotate: GEN('throb', []), scale: GEN('ramp', [DUR(200)]) }),
    ND({ size: N(4) }, { parent: 0 })]);
  assert.deepEqual(both[1].progs.map((p) => [p.ch, p.fromOp]), [[ANIM_CH.containerRot, 0], [ANIM_CH.containerScale, 0]], 'rot + scale du même groupe pivoté : MÊME P, les deux transportés');
  // l'`at` d'un REPEAT n'est PAS un pivot (clé −1) : compose avec un no-pivot
  const rep = extractSceneAnim([
    GRP({ at: AT, rotate: GEN('throb', []) }, { t: 'repeat', count: 2 }),
    GRP({ scale: GEN('ramp', [DUR(200)]) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
  ]);
  assert.deepEqual(rep[2].progs.map((p) => [p.ch, p.fromOp]), [[ANIM_CH.containerScale, 1], [ANIM_CH.containerRot, 0]], 'repeat{at} : clé centre-feuille (−1) — sa chain n\'a jamais porté de position ⇒ compose avec le no-pivot');
});

test('anim T7F3-4 : gates per-feuille — stagger (phase uniforme) refuse-compte ; cap-3 PARTAGÉ des hérités (opacity gagne d\'abord) ; conteneur vide compté', () => {
  // stagger hérité : les DEUX (rot + scale) refusés-comptés à la feuille
  const st = extractSceneAnim([
    GRP({ stagger: N(1), rotate: GEN('throb', []), scale: GEN('throb', []) }),
    ND({ size: N(4) }, { parent: 0 }),
  ]);
  assert.deepEqual([st[1].progs.length, st[1].dropped], [0, 2], 'stagger ⊗ affine-conteneur : refus compté ×2 (slot.w per-draw — le spin se désynchroniserait)');
  assert.ok(st[1].spread > 0);
  // cap-3 partagé : opacity + rot + scale du même groupe = 3 hérités PLEINS ⇒ un rotate
  // d'un 2e ancêtre (même clé −1) est le 4e : refusé-compté
  const cap = extractSceneAnim([
    GRP({ rotate: GEN('ramp', [DUR(100)]) }),
    GRP({ opacity: GEN('throb', []), rotate: GEN('throb', []), scale: GEN('throb', []) }, { parent: 0 }),
    ND({ size: N(4) }, { parent: 1 }),
  ]);
  assert.equal(cap[2].progs.length, 3, '3 hérités (op + rot + scale du proche) — le cap-3 est PLEIN');
  assert.deepEqual(cap[2].progs.map((p) => [p.ch, p.fromOp]), [[ANIM_CH.alpha, 1], [ANIM_CH.containerRot, 1], [ANIM_CH.containerScale, 1]], 'l\'opacity PRÉPEND d\'abord (le f.2 scellé), puis rot/scale du même walk');
  assert.equal(cap[2].dropped, 1, 'le rotate de l\'ancêtre racine : 4e hérité — refusé-COMPTÉ (re-fold genBase au pack)');
  // conteneur VIDE : rotate/scale transportables à ZÉRO feuille = comptés au porteur
  const lone = extractSceneAnim([GRP({ rotate: GEN('ramp', [DUR(200)]), scale: GEN('throb', []) })]);
  assert.deepEqual([lone[0].progs.length, lone[0].dropped], [0, 2], 'groupe vide : dropped 2 (jamais silencieux)');
  // ephBatchAnimOK refuse un hérité ch12 (fromOp — la voie batchée settle-marque sans consulter settleZero)
  const a = extractSceneAnim([GRP({ rotate: GEN('ramp', [DUR(200)]) }), ND({ size: N(4) }, { parent: 0 })]);
  assert.equal(ephBatchAnimOK(a[1]), false, 'fin PURE mais HÉRITÉE (fromOp ch12) : hors-batch');
});

// ═══ §T7J3 — anim-de-when : l'alpha-gate GPU (le when pur « gen cmp const ») ═══

test('anim B-T7J3-1 : whenGateProg — la forme-signe mod(\'-\') PURE émet LE prog gate (ch0, seuil normalisé, direction, genRef identité)', () => {
  // gen − K ⟺ gen > K : throb() − 0.5 → gate '>' au seuil 0,5 (kind/ease/ms du gen)
  const gThrob = GEN('throb', []);
  const g1 = one({}, { when: MOD(gThrob, '-', N(0.5)) });
  assert.deepEqual([g1.progs.length, g1.dropped], [1, 0], 'GATE émis, ZÉRO drop (le drain — l\'ancien monde comptait 1)');
  const p1 = g1.progs[0];
  assert.deepEqual(
    [p1.gate, p1.ch, p1.kind, p1.ease, p1.k, p1.ms, p1.fin, p1.prop],
    ['>', ANIM_CH.alpha, ANIM_KIND.throb, ANIM_EASE.linear, 0.5, THROB_S * 1000, false, 'when'],
    'prog gate : ch0 alpha, kind throb, K = LE SEUIL (0,5 — jamais une amplitude), période du gen, non-fini',
  );
  assert.equal(p1.genRef, gThrob, 'genRef = LE gen du when (identité objet — le contrat bake/settle, jamais un clone)');
  assert.equal(p1.baseA, null, 'jamais de terme de base (le gate ignore animMeta.z)');
  // K − gen ⟺ gen < K : 0.5 − throb() → gate '<'
  const g2 = one({}, { when: MOD(N(0.5), '-', GEN('throb', [])) });
  assert.deepEqual([g2.progs[0].gate, g2.progs[0].k], ['<', 0.5], 'const − gen = direction \'<\' (même seuil)');
  // seuil neg(num) : throb() − (−0.5) → K = −0,5
  assert.equal(one({}, { when: MOD(GEN('throb', []), '-', NEG(N(0.5))) }).progs[0].k, -0.5, 'seuil négatif (neg(num)) admis — constOf');
  // wave(sin, 2, 2s) − 0.3 : le gain PROPRE du gen (amp 2, plié dans k) se NORMALISE dans le
  // seuil — valeur = 2·c ⇒ (2·c > 0,3) ⟺ (c > 0,15) : le slot compare la COURBE nue au kernel
  const gw = one({}, { when: MOD(GEN('wave', [GEN('sin'), N(2), DUR(2000)]), '-', N(0.3)) });
  assert.deepEqual([gw.progs[0].gate, gw.progs[0].kind, gw.progs[0].k, gw.progs[0].ms], ['>', ANIM_KIND.sin, 0.15, 2000], 'seuil NORMALISÉ T/k = 0,15 (kind sin, période 2000)');
  // gain NÉGATIF (wave amp −2) : la direction FLIPPE — (−2·c > 0,3) ⟺ (c < −0,15)
  const gn = one({}, { when: MOD(GEN('wave', [GEN('sin'), NEG(N(2)), DUR(2000)]), '-', N(0.3)) });
  assert.deepEqual([gn.progs[0].gate, gn.progs[0].k], ['<', -0.15], 'k < 0 : \'>\' devient \'<\' et le seuil garde le signe (T/k)');
  // les VIFS : now() − 3 (visible après 3 s) ; rand(7) − 0.5 (flicker seedé — le seed monte au prog)
  const gnow = one({}, { when: MOD(GEN('now', []), '-', N(3)) });
  assert.deepEqual([gnow.progs[0].gate, gnow.progs[0].kind, gnow.progs[0].k], ['>', ANIM_KIND.now, 3]);
  const grand = one({}, { when: MOD(GEN('rand', [N(7)]), '-', N(0.5)) });
  assert.deepEqual([grand.progs[0].kind, grand.progs[0].seed, grand.progs[0].k], [ANIM_KIND.rand, 7, 0.5], 'rand(seed) : le seed voyage (décorrélation CPU — le fil rand existant)');
  // noise en côté DROIT : 0.2 − noise() → '<' (k = s = 1)
  const gz = one({}, { when: MOD(N(0.2), '-', GEN('noise', [])) });
  assert.deepEqual([gz.progs[0].gate, gz.progs[0].kind, gz.progs[0].k], ['<', ANIM_KIND.noise, 0.2]);
  // un nœud gaté n'est JAMAIS batchable éphémère (kind non-fin — le prédicat existant)
  assert.equal(ephBatchAnimOK(g1), false, 'gate périodique : hors-batch (ephBatchAnimOK — solo per-row, exact)');
});

test('anim B-T7J3-2 : LE SPLIT — composé/gen-vs-gen/formes non-signe/gens hors-v1/conteneur = drop-compté INCHANGÉ ; data-when jamais vu', () => {
  const dropOnly = (o) => { const a = one({}, o); return [a?.progs.length ?? 0, a?.dropped ?? 0]; };
  // COMPOSÉ data ⊗ gen (la part données ne DOIT pas se perdre — jamais alpha-gaté)
  assert.deepEqual(dropOnly({ when: MOD(COL(0), '-', GEN('throb', [])) }), [0, 1], 'col − gen : drop (le seuil n\'est pas const)');
  assert.deepEqual(dropOnly({ when: MOD(GEN('throb', []), '-', COL(0)) }), [0, 1], 'gen − col : drop (pareil, côté miroir)');
  // gen-vs-gen
  assert.deepEqual(dropOnly({ when: MOD(GEN('throb', []), '-', GEN('noise', [])) }), [0, 1], 'gen − gen : drop (deux courbes, pas un seuil)');
  // formes NON-signe : gen nu (pas de seuil), K·gen (côté non-nu), '+' (le moins est canonique)
  assert.deepEqual(dropOnly({ when: GEN('throb', []) }), [0, 1], 'gen NU : drop inchangé');
  assert.deepEqual(dropOnly({ when: MOD(MOD(N(2), '*', GEN('throb', [])), '-', N(1)) }), [0, 1], '2·throb − 1 : le côté gen n\'est pas NU — drop (v1)');
  assert.deepEqual(dropOnly({ when: MOD(GEN('throb', []), '+', N(0.5)) }), [0, 1], 'la forme + : drop (mod \'-\' seul)');
  // gens HORS-v1 dans un when : finis (le gate exigerait la vie settle/refold), spring, hold, pick, amp:feed, gain 0
  assert.deepEqual(dropOnly({ when: MOD(GEN('ramp', []), '-', N(0.5)) }), [0, 1], 'ramp (finie) : drop-registre');
  assert.deepEqual(dropOnly({ when: MOD(GEN('sweep', [PAIR(N(0), N(1)), DUR(300)]), '-', N(0.5)) }), [0, 1], 'sweep (finie) : drop-registre');
  assert.deepEqual(dropOnly({ when: MOD(GEN('spring', [N(1)]), '-', N(0.5)) }), [0, 1], 'spring (needsRuntime) : drop');
  assert.deepEqual(dropOnly({ when: MOD(GEN('hold', [N(1), DUR(500)]), '-', N(0.5)) }), [0, 1], 'hold : drop');
  assert.deepEqual(dropOnly({ when: MOD(GEN('pick', [N(1), N(2)]), '-', N(0.5)) }), [0, 1], 'pick : drop (l\'overlay réécrit K per-frame — il écraserait le seuil)');
  assert.deepEqual(dropOnly({ when: MOD(GEN('wave', [GEN('sin'), COL(0), DUR(2000)]), '-', N(0.5)) }), [0, 1], 'wave amp:feed : drop (i_amp per-instance ≠ gate per-draw)');
  assert.deepEqual(dropOnly({ when: MOD(GEN('noise', [N(0)]), '-', N(0.5)) }), [0, 1], 'gain 0 (noise(0)) : prédicat constant dégénéré — drop');
  // gen aux args PORTEURS de temps (throb(ramp()) niché) : pas un gen NU — drop
  assert.deepEqual(dropOnly({ when: MOD(GEN('throb', [GEN('ramp', [])]), '-', N(0.5)) }), [0, 1], 'gen(gen) niché : drop');
  // when de CONTENEUR : consigné v1 — drop-compté au conteneur (jamais gaté ni fan-out)
  const grp = extractSceneAnim([
    { op: 0, t: 'group', parent: -1, perBar: false, key: null, when: MOD(GEN('throb', []), '-', N(0.5)), count: null, props: {} },
    ND({ size: N(4) }, { parent: 0 }),
  ]);
  assert.deepEqual([grp[0]?.progs.length ?? 0, grp[0]?.dropped ?? 0], [0, 1], 'conteneur à when-signe : drop-compté (consigné v1 — feuilles d\'abord)');
  assert.equal(grp[1], null, 'la feuille n\'hérite RIEN du when de conteneur');
  // data-when SANS time-gen : jamais vu par l'extraction (pack-time INCHANGÉ — pas même un NodeAnim)
  assert.equal(one({}, { when: COL(0) }), null, 'when piloté-données : null (le split — pack-time intact)');
});

test('anim B-T7J3-3 : le GATE en TÊTE ABSOLUE (devant hérités et propres) ; refus compté à ≥ 3 hérités (l\'invariant cap-survie f.2 intact)', () => {
  // 3 anims PROPRES + when : le gate PRÉPEND (progs[0]) — l'excédent propre droppera à l'attache (classe établie)
  const own = one(
    { size: GEN('throb', []), rotate: GEN('throb', []), opacity: GEN('throb', []) },
    { when: MOD(GEN('throb', []), '-', N(0.5)) },
  );
  assert.equal(own.progs.length, 4, 'gate + 3 propres (le cap-3 vit à l\'attache, pas ici)');
  assert.equal(own.progs[0].gate, '>', 'le gate est progs[0] — il GAGNE le cap de l\'attache (contrat de visibilité)');
  assert.deepEqual([own.dropped, own.progs.filter((p) => p.gate !== undefined).length], [0, 1]);
  // héritage f.2 : gate DEVANT l'hérité (l'hérité garde son slot — 2 prépendés ≤ 3)
  const inh = extractSceneAnim([
    { op: 0, t: 'group', parent: -1, perBar: false, key: null, when: null, count: null, props: { opacity: GEN('throb', []) } },
    ND({ size: N(4) }, { parent: 0, when: MOD(GEN('throb', []), '-', N(0.5)) }),
  ]);
  assert.deepEqual(inh[1].progs.map((p) => [p.gate ?? null, p.ch, p.fromOp ?? null]), [['>', ANIM_CH.alpha, null], [null, ANIM_CH.alpha, 0]], 'ordre : [gate, hérité] — les deux slots survivent à l\'attache');
  assert.equal(inh[1].dropped, 0);
  // REFUS à 3 hérités pleins (op + rot + scale) : gate + 3 casserait « fromOp ∈ progs ⟺ slot survit »
  // (groupFx skipperait un fold dont le slot meurt au cap) ⇒ le gate est refusé-COMPTÉ, le nœud
  // garde le pack-time d'aujourd'hui (whenGated lit « un prog gate ∈ progs » — absent ici).
  const full = extractSceneAnim([
    { op: 0, t: 'group', parent: -1, perBar: false, key: null, when: null, count: null, props: { opacity: GEN('throb', []), rotate: GEN('throb', []), scale: GEN('throb', []) } },
    ND({ size: N(4) }, { parent: 0, when: MOD(GEN('throb', []), '-', N(0.5)) }),
  ]);
  assert.equal(full[1].progs.length, 3, '3 hérités pleins — le gate n\'entre pas');
  assert.equal(full[1].progs.every((p) => p.gate === undefined), true, 'aucun gate dans progs (le pack retombe au pack-time)');
  assert.equal(full[1].dropped, 1, 'le gate refusé est COMPTÉ (pathologique, jamais silencieux)');
});

// ═══ §T7J4G — glow Tier 2 : le canal 14 (halo) — driver chOfProp, KCH 4 kernels, constantes ═══
// Le champ self `glow` INERTE (ex-`return null`) devient LE driver du halo : `glow: 0.5`
// = base per-draw packée (u.parent.w — scene-pack), `glow: throb()` = halo pulsé (slot
// ch14, P1-P4 additifs — le patron half/rot). ⚠ bits : ch14 = le CANAL (bits 0-3 du sel),
// DISTINCT des bits sel 14/15 (SEL_WHENGATE/SEL_GATEDIR — slots ch0 seuls). ch15 LIBRE.

test('anim T7J4G-1 : DRIVER — glow time-gen → prog ch14 (P1 gen nu, P3 K·gen, P2/P4 résidu additif, sweep/tween) ; statique/const → AUCUN prog (base pack)', () => {
  // P1 : gen nu — kind/ms du gen, K = 1
  const p1 = one({ glow: GEN('throb', [N(0.4)]) });
  assert.deepEqual([p1.progs.length, p1.dropped], [1, 0], 'glow throb : 1 prog, ZÉRO drop (le champ inerte est DRAINÉ)');
  assert.deepEqual([p1.progs[0].prop, p1.progs[0].ch, p1.progs[0].kind, p1.progs[0].k, p1.progs[0].ms, p1.progs[0].fin], ['glow', ANIM_CH.glow, ANIM_KIND.throb, 1, 400, false]);
  assert.equal(p1.progs[0].dataUnit, 0, 'glow = montant sans dimension (jamais ×view.sx/sy)');
  // P3 : K·gen — K composé
  const p3 = one({ glow: MOD(N(0.6), '*', GEN('ramp', [DUR(500)])) });
  assert.deepEqual([p3.progs[0].ch, p3.progs[0].kind, p3.progs[0].k, p3.progs[0].ms, p3.progs[0].fin], [ANIM_CH.glow, ANIM_KIND.fin, 0.6, 500, true]);
  // P2/P4 : A + K·G — le résidu statique A reste dans la PV (base pack via scalarAt), le canal porte K
  const p4 = one({ glow: MOD(N(0.2), '+', MOD(N(0.5), '*', GEN('throb', []))) });
  assert.deepEqual([p4.progs[0].ch, p4.progs[0].k, p4.dropped], [ANIM_CH.glow, 0.5, 0]);
  // sweep(a→b) : kind fin, K = b − a, baseA NULL (ch14 n'est PAS un canal à baseA — la base
  // du glow voyage par le PACK [parent.w], jamais par animMeta.z/w)
  const sw = one({ glow: GEN('sweep', [PAIR(N(0.2), N(0.8)), DUR(300)]) });
  assert.ok(Math.abs(sw.progs[0].k - 0.6) < 1e-12);
  assert.equal(sw.progs[0].baseA, null, 'baseA null — la base statique vit au pack (parent.w), pas au fil animMeta');
  // statique : const / self / feed = AUCUN prog (pvHasTimeGen faux — la base pack seule)
  assert.equal(one({ glow: N(0.5) }), null, 'glow const : aucun prog (base per-draw au pack)');
  assert.equal(one({ glow: { r: 'self', f: 'glow' } }), null, 'glow: self.glow : aucun prog (état → repack, la voie T4 existante)');
  // hors-pattern : compté, jamais silencieux (la classe B2)
  assert.equal(one({ glow: MOD(GEN('throb', []), '+', GEN('ramp', [])) }).dropped, 1, 'deux gens = BASE compté');
  // vifs (LIVE_GENS — needsFrames permanent, genBase 0) passent aussi
  const nw = one({ glow: MOD(N(0.1), '*', GEN('now', [])) });
  assert.deepEqual([nw.progs[0].ch, nw.progs[0].kind, nw.progs[0].fin], [ANIM_CH.glow, ANIM_KIND.now, false]);
});

test('anim T7J4G-2 : KCH — le canal 14 est admis sur LES 4 KERNELS (shape/seg/tex/mesh) ; constantes GLOW_PX/GLOW_EXT (miroirs WGSL) ; bits 14/15 DISJOINTS', () => {
  for (const k of ['shape', 'seg', 'tex', 'mesh']) assert.ok(KCH[k].has(ANIM_CH.glow), `KCH.${k} porte le canal 14 (le halo marche formes/lignes/texte/paths)`);
  assert.equal(ANIM_CH.glow, 14, 'canal 14 — littéral (le WGSL lit animDelta(14u, …))');
  // constantes du halo (le WGSL hardcode les mêmes littéraux — pin structurel shaders.test)
  assert.equal(GLOW_PX, 6, 'GLOW_PX = 6 px (rayon de chute exp — dans la fourchette 4-8 du brief)');
  assert.equal(GLOW_EXT, 18, 'GLOW_EXT = 18 px = 3×GLOW_PX (support fini : expansion du quad + zéro exact de la fenêtre)');
  // ch14 (bits 0-3) ⊥ bits sel 14/15 (WHENGATE/GATEDIR — slots ch0) : un sel glow ne pose JAMAIS 14/15
  const selGlow = packSel(ANIM_CH.glow, ANIM_KIND.throb, ANIM_EASE.linear);
  assert.equal(selGlow, 46, '2·16 + 14 — littéral');
  assert.equal(selGlow & (SEL_WHENGATE | SEL_GATEDIR), 0, 'aucun bit 14/15 sur un sel glow (canal ≠ bits hauts — zéro collision)');
  assert.equal(selGlow & 15, 14, 'le canal se relit aux bits 0-3');
});

test('anim T7J4G-3 : batch éphémère — un glow FIN pur batch (ephBatchAnimOK), un périodique/vif refuse (la loi c2.b inchangée, canal-agnostique)', () => {
  const fin = one({ glow: GEN('sweep', [PAIR(N(0), N(1)), DUR(300)]) });
  assert.equal(ephBatchAnimOK(fin), true, 'glow sweep (fin, non-pre, non-hérité) : batchable');
  const per = one({ glow: GEN('throb', []) });
  assert.equal(ephBatchAnimOK(per), false, 'glow throb : per-row (le wrap φ est per-draw — la borne établie)');
});

// ═══ §T7J4T — text-size MIX : size de FEUILLE text → scale-affine ch13 (bake-max + settle-rebake) ═══
// Le drain de la 7e vive (la DERNIÈRE) : KCH.tex refuse ch1 (glyphes figés) — une anim de
// `size` sur TEXT était drop-comptée. textSizeProg route les FINIES pures P1/P3 à bornes
// const ≥ 0 (sweep/tween/ramp + la paire nue T7.j.2) vers ch13 : k = K/M et baseA = a/M
// NORMALISÉS par M = max(a, b) (le champ sizeBake) — le pack cuit les glyphes à M en vol
// (s(t) = size(t)/M ≤ 1 : MINIFY, net les 2 directions) et le settle-rebake recuit NATIF.

test('anim T7J4T-1 : ROUTE — size: sweep/tween/paire-nue/ramp sur TEXT → prog ch13 normalisé (sizeBake = M, baseA = a/M, k = (b−a)/M) ; dot INCHANGÉ (ch1)', () => {
  // GROW sweep(12→24) : M = 24 — s(t) = 0,5 + 0,5·c (≤ 1 : minification pure)
  const g = one({ size: GEN('sweep', [PAIR(N(12), N(24)), DUR(300)]) }, { t: 'text' });
  assert.equal(g.progs.length, 1, 'UN prog (la route ch13)');
  const pg = g.progs[0];
  assert.deepEqual(
    [pg.prop, pg.ch, pg.kind, pg.ease, pg.sizeBake, pg.baseA, pg.k, pg.ms, pg.fin, pg.fromOp, pg.dataUnit],
    ['size', ANIM_CH.containerScale, FIN, ANIM_EASE.smooth, 24, 0.5, 0.5, 300, true, undefined, 0],
    'grow : ch13 FEUILLE (fromOp absent — jamais un conteneur), M = 24, base = 12/24, K = (24−12)/24 — s(t) = size(t)/24');
  assert.equal(g.dropped, 0, 'DRAINÉ : zéro drop (l\'ancien monde comptait à l\'attache)');
  // SHRINK sweep(24→12) : M = 24 AUSSI (bake à la GRANDE — minify dans les 2 sens)
  const s = one({ size: GEN('sweep', [PAIR(N(24), N(12)), DUR(300)]) }, { t: 'text' });
  assert.deepEqual([s.progs[0].sizeBake, s.progs[0].baseA, s.progs[0].k], [24, 1, -0.5], 'shrink : M = max = 24, base = 1, K = −0,5 — s : 1 → 0,5');
  // la CONTINUITÉ du settle : baseA + k = b/M dans les DEUX sens (à c = 1 le facteur vaut
  // exactement la taille finale/M — le rebake natif prend le relais sans pop)
  assert.equal(pg.baseA + pg.k, 24 / 24, 'grow : s(1) = b/M = 1');
  assert.equal(s.progs[0].baseA + s.progs[0].k, 12 / 24, 'shrink : s(1) = b/M = 0,5');
  // PAIRE NUE 12->24 (la naissance T7.j.2) : même normalisation, genRef = LE pair (le
  // byte-flip bake côté a / settle côté b de scalarAt case pair)
  const pairPV = PAIR(N(12), N(24));
  const bp = one({ size: pairPV }, { t: 'text' });
  assert.deepEqual([bp.progs[0].ch, bp.progs[0].sizeBake, bp.progs[0].baseA, bp.progs[0].k, bp.progs[0].ms], [ANIM_CH.containerScale, 24, 0.5, 0.5, RAMP_MS], 'paire nue : sweep implicite routé ch13 (défauts RAMP_MS/smooth)');
  assert.equal(bp.progs[0].genRef, pairPV, 'genRef = LE pair (l\'identité settle/bake)');
  // tween à ease in-shader (outBack) : l'ease survit à la normalisation
  const tw = one({ size: GEN('tween', [PAIR(N(12), N(24)), DUR(200), GEN('outBack', [])]) }, { t: 'text' });
  assert.deepEqual([tw.progs[0].ease, tw.progs[0].sizeBake, tw.progs[0].k], [ANIM_EASE.outBack, 24, 0.5], 'tween outBack : ease préservée (l\'overshoot > b = magnification BRÈVE, consignée)');
  // P3 ramp : 24·ramp() — naissance 0 → 24 (M = 24, base = 0 : bit 13 restera UNSET, byte-min)
  const r = one({ size: MOD(N(24), '*', GEN('ramp', [DUR(200)])) }, { t: 'text' });
  assert.deepEqual([r.progs[0].ch, r.progs[0].sizeBake, r.progs[0].baseA, r.progs[0].k], [ANIM_CH.containerScale, 24, 0, 1], 'P3 ramp : M = 24, base 0, K = 1 — s = c');
  // P3 sweep : 2·sweep(6→12) — bakeVal = k_path·a = 12, M = 24 (le miroir du bake pack)
  const p3 = one({ size: MOD(N(2), '*', GEN('sweep', [PAIR(N(6), N(12)), DUR(300)])) }, { t: 'text' });
  assert.deepEqual([p3.progs[0].sizeBake, p3.progs[0].baseA, p3.progs[0].k], [24, 0.5, 0.5], 'P3 : la normalisation vit au NIVEAU PV (k_path·a)');
  // CONTRÔLE : le dot garde le monde ch1 EXACT (la route est TEXT-seule)
  const d = one({ size: GEN('sweep', [PAIR(N(12), N(24)), DUR(300)]) });
  assert.deepEqual([d.progs[0].ch, d.progs[0].sizeBake, d.progs[0].k], [ANIM_CH.half, undefined, 12], 'dot : ch1, K = b−a NON normalisé, sizeBake absent (byte-inertie)');
});

test('anim T7J4T-2 : REFUS → le monde d\'avant EXACT (prog ch1 → drop-compté à l\'attache) — périodiques/spring/hold/P4/négatif/dégénéré/stagger', () => {
  const ch1 = (na, why) => {
    assert.equal(na.progs.length, 1, why);
    assert.deepEqual([na.progs[0].ch, na.progs[0].sizeBake], [ANIM_CH.half, undefined], `${why} : retombe ch1 (KCH.tex droppera-comptera — jamais silencieux)`);
  };
  // périodique (throb) : le MIX exige un settle (le « repos » d'un périodique n'existe pas)
  ch1(one({ size: MOD(N(16), '+', MOD(N(4), '*', GEN('throb', []))) }, { t: 'text' }), 'throb');
  // spring : needsRuntime (base runtime per-frame — pas de lane)
  ch1(one({ size: GEN('spring', [N(20)]) }, { t: 'text' }), 'spring');
  // hold : settleZero (pas de settle-rebake — le repos EST le bake zéroé)
  ch1(one({ size: GEN('hold', [N(20), DUR(300)]) }, { t: 'text' }), 'hold');
  // P4 additif : bakeVal non-const à l'extraction (le résidu vit au pack)
  ch1(one({ size: MOD(N(12), '+', MOD(N(12), '*', GEN('ramp', [DUR(200)]))) }, { t: 'text' }), 'P4');
  // racine neg : hors P1/P3 (et tailles négatives)
  ch1(one({ size: NEG(GEN('sweep', [PAIR(N(12), N(24)), DUR(300)])) }, { t: 'text' }), 'neg');
  // bornes négatives : a < 0 (s < 0 miroirerait les glyphes) / b < 0
  ch1(one({ size: GEN('sweep', [PAIR(N(-6), N(24)), DUR(300)]) }, { t: 'text' }), 'a < 0');
  ch1(one({ size: GEN('sweep', [PAIR(N(24), N(-6)), DUR(300)]) }, { t: 'text' }), 'b < 0');
  // dégénérée 0→0 : M = 0 (rien à cuire)
  ch1(one({ size: GEN('sweep', [PAIR(N(0), N(0)), DUR(300)]) }, { t: 'text' }), '0→0');
  // vifs : now (non-borné — M n'existe pas), rand/pick (flicker sans settle)
  ch1(one({ size: MOD(N(4), '*', GEN('now', [])) }, { t: 'text' }), 'now');
  ch1(one({ size: MOD(N(20), '*', GEN('rand', [])) }, { t: 'text' }), 'rand');
  // STAGGER hérité : la phase per-GLYPHE déchirerait le run (miroir f.3) — retombe ch1
  const st = extractSceneAnim([
    GRP({ stagger: N(1) }),
    ND({ size: GEN('sweep', [PAIR(N(12), N(24)), DUR(300)]) }, { t: 'text', parent: 0 }),
  ]);
  ch1(st[1], 'stagger');
  assert.ok(st[1].spread > 0, 'le spread hérité est posé (la cadence de naissance reste)');
  // paire nue non-const : null → la paire ch1 d'avant refuse AUSSI (côté feed) ⇒ BASE non-compté (le monde T7.j.2 exact)
  const nc = one({ size: PAIR(COL(0), N(24)) }, { t: 'text' });
  assert.equal(nc, null, 'paire à côté feed : ni ch13 ni ch1 (le refus T7.j.2 existant, per-barre = base)');
});

test('anim T7J4T-3 : SURVIE du slot (post-prépends) — compose conteneur-affine = borne v1 (drop-compté) ; index ≥ 3 (cap-3) = drop-compté ; gate/hérités ≤ 2 = survit', () => {
  const SW = () => GEN('sweep', [PAIR(N(12), N(24)), DUR(300)]);
  // borne v1 COMPOSE : un rotate de conteneur hérité (ch12 fromOp) sur la MÊME feuille —
  // u.parent ne porte qu'UN P (le pivot hérité ≠ l'ancre du texte) ⇒ le size-texte droppe-compte
  const cp = extractSceneAnim([
    GRP({ rotate: GEN('throb', []) }),
    ND({ size: SW() }, { t: 'text', parent: 0 }),
  ]);
  assert.deepEqual(cp[1].progs.map((p) => [p.ch, p.fromOp]), [[ANIM_CH.containerRot, 0]], 'l\'affine-CONTENEUR gagne (le précédent « group wins »), le size-texte est retiré');
  assert.equal(cp[1].dropped, 1, 'drop COMPTÉ (le nœud reste au genBASE — la photographie du settle, classe f.2/f.3)');
  assert.equal(cp[1].progs.some((p) => p.sizeBake !== undefined), false);
  // idem scale de conteneur (ch13 hérité) — jamais DEUX ch13 à P différents
  const cs = extractSceneAnim([
    GRP({ scale: GEN('throb', []) }),
    ND({ size: SW() }, { t: 'text', parent: 0 }),
  ]);
  assert.deepEqual([cs[1].progs.length, cs[1].progs[0].ch, cs[1].dropped], [1, ANIM_CH.containerScale, 1], 'scale conteneur hérité seul ; size-texte compté');
  // cap-3 : 3 opacity de conteneurs nichées PRÉPENDÉES — le size-texte serait 4e (l'attache
  // le dropperait PENDANT que le case text cuirait à M) ⇒ retiré-compté ICI
  const cap = extractSceneAnim([
    GRP({ opacity: GEN('throb', []) }),
    GRP({ opacity: GEN('throb', []) }, { parent: 0 }),
    GRP({ opacity: GEN('throb', []) }, { parent: 1 }),
    ND({ size: SW() }, { t: 'text', parent: 2 }),
  ]);
  assert.equal(cap[3].progs.length, 3, '3 hérités ch0 (le cap-3 est PLEIN)');
  assert.ok(cap[3].progs.every((p) => p.ch === ANIM_CH.alpha && p.fromOp !== undefined), 'les 3 slots = les opacity héritées (« group opacity wins the cap »)');
  assert.equal(cap[3].dropped, 1, 'le size-texte (index 3) refusé-COMPTÉ');
  // 2 hérités ch0 + size-texte : index 2 < 3 ⇒ SURVIT (le slot est garanti à l'attache)
  const ok2 = extractSceneAnim([
    GRP({ opacity: GEN('throb', []) }),
    GRP({ opacity: GEN('throb', []) }, { parent: 0 }),
    ND({ size: SW() }, { t: 'text', parent: 1 }),
  ]);
  assert.deepEqual(ok2[2].progs.map((p) => p.ch), [ANIM_CH.alpha, ANIM_CH.alpha, ANIM_CH.containerScale], '2 hérités + size-texte : les 3 slots vivent');
  assert.equal(ok2[2].dropped, 0);
  // gate (when animé, prépendé TÊTE ABSOLUE) + size-texte : index 1 ⇒ survit
  const gt = one({ size: SW() }, { t: 'text', when: MOD(GEN('throb', []), '-', N(0.5)) });
  assert.deepEqual(gt.progs.map((p) => [p.ch, p.gate !== undefined, p.sizeBake !== undefined]), [[ANIM_CH.alpha, true, false], [ANIM_CH.containerScale, false, true]], 'gate en tête, size-texte 2e — les deux vivent');
  assert.equal(gt.dropped, 0);
  // anims propres AVANT size (props-ordre) : opacity + x + y + size ⇒ index 3 ⇒ refusé-compté
  const rich = one({
    opacity: GEN('throb', []),
    at: COORD(MOD(N(2), '+', GEN('throb', [])), MOD(N(100), '+', GEN('throb', [])), 'data'),
    size: SW(),
  }, { t: 'text' });
  assert.equal(rich.progs.length, 3, 'les 3 anims propres (ch0/ch4/ch5) tiennent le cap');
  assert.equal(rich.progs.some((p) => p.sizeBake !== undefined), false, 'le size-texte 4e est retiré');
  assert.equal(rich.dropped, 1, 'refusé-COMPTÉ (jamais silencieux)');
});
