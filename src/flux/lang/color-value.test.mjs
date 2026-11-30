// src/flux/lang/color-value.test.mjs — #14b : l'encodage RGBA u32 (0xRRGGBBAA en entier f64 exact).
import test from 'node:test';
import assert from 'node:assert/strict';

import { packRGBA, channel, COLOR_CONSTS, isColorConst, rgb, rgba, hsl, hex, withAlpha, clamp8, semanticColorU32, oklabMix, lighten, darken } from './color-value.ts';

test('packRGBA — 0xRRGGBBAA, entier f64 exact et POSITIF même pour R≥0x80', () => {
  assert.equal(packRGBA(0x1f, 0xb6, 0x8d, 0xff), 0x1fb68dff, 'up');
  // down : R=0xDB=219 ⇒ le packing dépasse 2³¹ ; l'arithmétique de MULTIPLICATION reste positive
  // (un `<<24` JS le rendrait NÉGATIF — int32 signé).
  const down = packRGBA(0xdb, 0x4b, 0x68, 0xff);
  assert.equal(down, 0xdb4b68ff);
  assert.ok(down > 0 && down > 2 ** 31, 'positif au-delà de 2³¹');
  assert.ok(Number.isInteger(down) && down < 2 ** 32, 'u32 exact');
  assert.equal(packRGBA(0, 0, 0, 0), 0);
  assert.equal(packRGBA(255, 255, 255, 255), 0xffffffff);
  // canaux clampés au masque 8 bits (l'appelant clampe le domaine ; ici, robustesse du packing)
  assert.equal(packRGBA(256 + 1, 0, 0, 0), 0x01000000, 'masque &255');
});

test('channel — dépacke chaque canal (0=A … 3=R)', () => {
  const c = packRGBA(0x12, 0x34, 0x56, 0x78);
  assert.equal(channel(c, 3), 0x12, 'R');
  assert.equal(channel(c, 2), 0x34, 'G');
  assert.equal(channel(c, 1), 0x56, 'B');
  assert.equal(channel(c, 0), 0x78, 'A');
  // round-trip sur les constantes
  for (const name of Object.keys(COLOR_CONSTS)) {
    const v = COLOR_CONSTS[name];
    assert.equal(packRGBA(channel(v, 3), channel(v, 2), channel(v, 1), channel(v, 0)), v, name);
  }
});

test('COLOR_CONSTS — épinglées, opaques, alignées thème ; isColorConst', () => {
  assert.equal(COLOR_CONSTS.up, 0x1fb68dff);
  assert.equal(COLOR_CONSTS.down, 0xdb4b68ff);
  assert.equal(COLOR_CONSTS.neutral, 0x7d8696ff);
  for (const name of ['up', 'down', 'neutral']) {
    assert.equal(channel(COLOR_CONSTS[name], 0), 0xff, name + ' opaque (alpha 255)');
    assert.ok(isColorConst(name));
  }
  assert.ok(!isColorConst('close'));
  assert.ok(!isColorConst('toString'), 'pas de piège sur le proto');
});

test('étape B — rgb/rgba : canaux [0,255], alpha [0,1], clamp + arrondi, na propagé', () => {
  assert.equal(rgb(255, 0, 0), 0xff0000ff, 'rouge opaque');
  assert.equal(rgb(0x1f, 0xb6, 0x8d), COLOR_CONSTS.up, 'rgb ≡ up');
  assert.equal(rgba(255, 0, 0, 0.5), 0xff000080, 'alpha 0.5 → 0x80 (round 127.5)');
  assert.equal(rgba(0, 0, 0, 0), 0, 'alpha 0 = transparent');
  assert.equal(rgb(300, -5, 128), 0xff0080ff, 'clamp hors [0,255]');
  assert.ok(Number.isNaN(rgb(NaN, 0, 0)), 'na sur un canal ⇒ na');
  assert.equal(clamp8(127.5), 128); assert.equal(clamp8(300), 255); assert.equal(clamp8(-1), 0);
});

test('étape B — hsl : piecewise-linéaire (roue des teintes), 0 transcendantal', () => {
  assert.equal(hsl(0, 1, 0.5), 0xff0000ff, 'rouge');
  assert.equal(hsl(120, 1, 0.5), 0x00ff00ff, 'vert');
  assert.equal(hsl(240, 1, 0.5), 0x0000ffff, 'bleu');
  assert.equal(hsl(0, 0, 0), 0x000000ff, 'noir'); assert.equal(hsl(0, 0, 1), 0xffffffff, 'blanc');
  assert.equal(hsl(360, 1, 0.5), hsl(0, 1, 0.5), 'wrap 360≡0');
  assert.ok(Number.isNaN(hsl(NaN, 1, 0.5)));
});

test('étape B — hex : #rgb/#rgba/#rrggbb/#rrggbbaa ; invalide ⇒ na (total)', () => {
  assert.equal(hex('#f00'), 0xff0000ff);
  assert.equal(hex('#1FB68D'), COLOR_CONSTS.up, 'insensible casse');
  assert.equal(hex('#00ff0080'), 0x00ff0080, 'rrggbbaa');
  assert.equal(hex('#f008'), 0xff000088, 'rgba court');
  assert.ok(Number.isNaN(hex('bad')), 'sans # ⇒ na');
  assert.ok(Number.isNaN(hex('#xyz')), 'non-hex ⇒ na');
  assert.ok(Number.isNaN(hex('#12345')), 'longueur invalide ⇒ na');
});

test('étape B — withAlpha : remplace l’alpha, conserve RGB', () => {
  assert.equal(withAlpha(COLOR_CONSTS.up, 0.5), 0x1fb68d80);
  assert.equal(withAlpha(COLOR_CONSTS.up, 1), COLOR_CONSTS.up, 'alpha 1 = inchangé');
  assert.equal(withAlpha(COLOR_CONSTS.up, 0), 0x1fb68d00, 'alpha 0');
  assert.ok(Number.isNaN(withAlpha(NaN, 0.5)));
});

test('étape C — oklabMix : interpolation PERCEPTUELLE (endpoints exacts, self-mix, midpoint NON gris, na)', () => {
  const RED = rgb(255, 0, 0), GREEN = rgb(0, 255, 0), BLUE = rgb(0, 0, 255);
  // endpoints EXACTS (le round-trip OKLab est u8-exact à t=0/1) + self-mix
  assert.equal(oklabMix(RED, GREEN, 0), RED, 't=0 → a exact');
  assert.equal(oklabMix(RED, GREEN, 1), GREEN, 't=1 → b exact');
  assert.equal(oklabMix(RED, RED, 0.5), RED, 'mix(c,c,·) = c');
  // t clampé [0,1]
  assert.equal(oklabMix(RED, GREEN, -1), RED); assert.equal(oklabMix(RED, GREEN, 2), GREEN);
  // midpoint PERCEPTUEL (OKLab, PAS un lerp sRGB gris) — rouge×vert → doré, rouge×bleu → violet vif
  assert.equal(oklabMix(RED, GREEN, 0.5), 0xd0a800ff, 'rouge×vert = doré perceptuel (208,168,0)');
  assert.equal(oklabMix(RED, BLUE, 0.5), 0x8c53a2ff, 'rouge×bleu = violet (140,83,162)');
  const mid = oklabMix(RED, GREEN, 0.5); // NON gris : les canaux ne sont pas tous égaux
  assert.ok(!(channel(mid, 3) === channel(mid, 2) && channel(mid, 2) === channel(mid, 1)), 'pas un gris');
  // déterministe + na propagé + alpha lerp linéaire
  assert.equal(oklabMix(RED, BLUE, 0.37), oklabMix(RED, BLUE, 0.37));
  assert.ok(Number.isNaN(oklabMix(NaN, GREEN, 0.5)) && Number.isNaN(oklabMix(RED, GREEN, NaN)));
  assert.equal(channel(oklabMix(0xff000000, 0xff0000ff, 0.5), 0), 128, 'alpha 0→255 @ .5 = 128');
  // arrondi ties-to-EVEN (pas half-up) : alpha 1→252 @ .5 = 126.5 → 126 (un Math.round donnerait 127)
  assert.equal(channel(oklabMix(0x00000001, 0x000000fc, 0.5), 0), 126, 'tie 126.5 → ties-to-even 126');
});

test('étape F — semanticColorU32 : dir/signal → u32 épinglé (mapping direct, dir non produisible en tranche)', () => {
  // dir : + → up, 0 → neutral, − → down (mutant up↔down mordu ici)
  assert.equal(semanticColorU32(1, 'dir'), COLOR_CONSTS.up);
  assert.equal(semanticColorU32(0, 'dir'), COLOR_CONSTS.neutral);
  assert.equal(semanticColorU32(-1, 'dir'), COLOR_CONSTS.down);
  // signal : true → up, false → down
  assert.equal(semanticColorU32(1, 'signal'), COLOR_CONSTS.up);
  assert.equal(semanticColorU32(0, 'signal'), COLOR_CONSTS.down);
  // na → 0 transparent (les deux kinds)
  assert.equal(semanticColorU32(NaN, 'dir'), 0);
  assert.equal(semanticColorU32(NaN, 'signal'), 0);
});

// ═══════════════════════════════════════════════════════════════════════════════════════════
// T3a RETROFIT — MATRICES + LOIS byte + MORSURE mécanique. color-value.ts est l'ORACLE sur lequel
// repose color.test.mjs (le sous-graphe DAG y est comparé à ces fonctions) : le sous-tester
// fragilise tout l'oracle différentiel aval. Un oracle byte « indépendant » est IMPOSSIBLE pour du
// float-exact (deux calculs corrects divergent aux ULP) ⇒ on verrouille par LOIS byte-exactes
// (dérivables indépendamment : identités, périodicité, achromatie) + PINS de régression + MORSURE
// par MUTANT-DISTINGUISH (définir une variante plausible-fausse et prouver que le verrou la sépare).
// ═══════════════════════════════════════════════════════════════════════════════════════════

// ── pack∘channel : round-trip byte ∀(r,g,b,a) sur une grille (incl. R≥0x80 > 2³¹) + morsure <<24 ──
test('color-value LOI — pack∘channel = identité ∀ canaux (grille 7⁴) + morsure décalage signé', () => {
  const S = [0, 1, 0x7f, 0x80, 0xdb, 0xfe, 0xff];
  let n = 0;
  for (const r of S) for (const g of S) for (const b of S) for (const a of S) {
    const v = packRGBA(r, g, b, a);
    assert.ok(Number.isInteger(v) && v >= 0 && v < 2 ** 32, `u32 exact (${r},${g},${b},${a})`);
    assert.equal(channel(v, 3), r); assert.equal(channel(v, 2), g); assert.equal(channel(v, 1), b); assert.equal(channel(v, 0), a);
    assert.equal(packRGBA(channel(v, 3), channel(v, 2), channel(v, 1), channel(v, 0)), v, 'pack∘channel');
    n++;
  }
  // MORSURE : un packing par décalage signé (<<24) rendrait R≥0x80 NÉGATIF ⇒ distinct du packing ×
  const packSigned = (r) => ((r & 255) << 24);
  assert.ok(packSigned(0xdb) < 0 && packRGBA(0xdb, 0x4b, 0x68, 0xff) > 2 ** 31, 'morsure : <<24 signé diverge (négatif) vs × positif');
  console.log(`  pack∘channel : ${n} quadruplets round-trip byte (× > <<24 signé)`);
});

// ── clamp8 : ties-to-EVEN aux demi-entiers + clamp [0,255] + morsure vs half-up ──
test('color-value LOI — clamp8 ties-to-even + clamp [0,255] (+ morsure half-up)', () => {
  for (const [x, want] of [[0.5, 0], [1.5, 2], [2.5, 2], [3.5, 4], [126.5, 126], [127.5, 128], [254.5, 254], [253.5, 254]]) assert.equal(clamp8(x), want, `clamp8(${x})`);
  assert.equal(clamp8(-1), 0); assert.equal(clamp8(-1e9), 0); assert.equal(clamp8(300), 255); assert.equal(clamp8(255), 255); assert.equal(clamp8(0), 0);
  assert.ok(Number.isNaN(clamp8(NaN)));
  // MORSURE : half-up donnerait 127 sur 126.5 ; clamp8 (ties-even) donne 126 ⇒ distinct
  const halfUp = (x) => (x !== x ? NaN : Math.min(255, Math.max(0, Math.round(x))));
  assert.equal(halfUp(126.5), 127); assert.notEqual(clamp8(126.5), halfUp(126.5), 'morsure : ties-even ≠ half-up');
  console.log('  clamp8 : ties-to-even verrouillé (126.5→126), half-up distingué');
});

// ── hsl : LOIS byte de la roue — primaires exactes × achromatie × extrêmes × périodicité + morsure c↔x ──
test('color-value LOI — hsl roue : primaires/secondaires × achromatie × extrêmes × périodicité (byte)', () => {
  const pure = { 0: 0xff0000ff, 60: 0xffff00ff, 120: 0x00ff00ff, 180: 0x00ffffff, 240: 0x0000ffff, 300: 0xff00ffff };
  for (const [h, want] of Object.entries(pure)) assert.equal(hsl(+h, 1, 0.5), want, `hsl(${h},1,.5) pur`);
  // achromatie : s=0 ⇒ gris pack(g,g,g,255), g=clamp8(l·255), ∀h
  for (const h of [0, 37, 120, 200, 300, 359]) for (const l of [0, 0.25, 0.5, 0.75, 1]) { const g = clamp8(l * 255); assert.equal(hsl(h, 0, l), packRGBA(g, g, g, 255), `achromatie h=${h} l=${l}`); }
  // extrêmes : l=0 noir, l=1 blanc, ∀h,s
  for (const h of [0, 90, 180, 270]) for (const s of [0, 0.5, 1]) { assert.equal(hsl(h, s, 0), 0x000000ff, `noir h=${h}s=${s}`); assert.equal(hsl(h, s, 1), 0xffffffff, `blanc h=${h}s=${s}`); }
  // périodicité byte : hsl(h) ≡ hsl(h±360)
  for (const h of [0, 17, 60, 123, 240, 359]) for (const s of [0.3, 1]) for (const l of [0.2, 0.5, 0.8]) { assert.equal(hsl(h + 360, s, l), hsl(h, s, l), `h+360`); assert.equal(hsl(h - 360, s, l), hsl(h, s, l), `h-360`); }
  assert.ok(Number.isNaN(hsl(NaN, 1, 0.5)) && Number.isNaN(hsl(0, NaN, 0.5)) && Number.isNaN(hsl(0, 1, NaN)));
  // MORSURE c↔x : à h=30,s=1,l=.5 l'impl donne (c,x)=(1,.5)→(255,128,0) ; un swap c↔x donne (128,255,0)
  assert.equal(hsl(30, 1, 0.5), packRGBA(255, clamp8(0.5 * 255), 0, 255), 'orange h=30');
  assert.notEqual(hsl(30, 1, 0.5), packRGBA(clamp8(0.5 * 255), 255, 0, 255), 'morsure c↔x : orange ≠ swap');
  console.log('  hsl : primaires/achromatie/extrêmes/périodicité byte ; c↔x distingué');
});

// ── rgb/rgba : matrice clamp+arrondi × alpha + loi rgba(·,1)≡rgb + na ──
test('color-value LOI — rgb/rgba : matrice clamp/arrondi × alpha + rgba(r,g,b,1)≡rgb', () => {
  const CH = [-5, 0, 0.4, 0.5, 127.5, 128, 255, 300];
  for (const r of CH) for (const g of CH) for (const b of CH) {
    const want = packRGBA(clamp8(r), clamp8(g), clamp8(b), 255);
    assert.equal(rgb(r, g, b), want, `rgb(${r},${g},${b})`);
    assert.equal(rgba(r, g, b, 1), rgb(r, g, b), `rgba(·,1)≡rgb`); // alpha 1 → opaque
  }
  for (const a of [-1, 0, 0.5, 1, 2]) assert.equal(channel(rgba(10, 20, 30, a), 0), clamp8(Math.max(0, Math.min(1, a)) * 255), `alpha ${a}`);
  for (const bad of [[NaN, 0, 0], [0, NaN, 0], [0, 0, NaN]]) assert.ok(Number.isNaN(rgb(...bad)), 'na canal ⇒ na');
  assert.ok(Number.isNaN(rgba(0, 0, 0, NaN)), 'na alpha ⇒ na');
  console.log('  rgb/rgba : matrice clamp/arrondi + rgba(·,1)≡rgb + na');
});

// ── hex : matrice des formes valides + loi #rgb≡#rrggbb-doublé + invalides→na ──
test('color-value LOI — hex : #rgb/#rgba/#rrggbb/#rrggbbaa + #rgb≡doublé + invalides→na', () => {
  // #rgb ≡ #rrggbb aux chiffres doublés, ∀ digits
  const D = '0369cfF';
  for (const r of D) for (const g of D) for (const b of D) assert.equal(hex(`#${r}${g}${b}`), hex(`#${r}${r}${g}${g}${b}${b}`), `#${r}${g}${b}`);
  assert.equal(hex('#f00'), 0xff0000ff); assert.equal(hex('#1FB68D'), COLOR_CONSTS.up); assert.equal(hex('#1fb68d'), COLOR_CONSTS.up, 'insensible casse');
  assert.equal(hex('#00ff0080'), 0x00ff0080); assert.equal(hex('#f008'), 0xff000088);
  for (const bad of ['bad', '#xyz', '#12345', '#1234567', '', '#', 'ff0000']) assert.ok(Number.isNaN(hex(bad)), `invalide « ${bad} » ⇒ na`);
  console.log('  hex : formes valides + #rgb≡doublé + invalides→na');
});

// ── withAlpha : matrice alpha × conservation RGB + idempotence ──
test('color-value LOI — withAlpha : remplace alpha, conserve RGB + idempotence', () => {
  const C = [COLOR_CONSTS.up, COLOR_CONSTS.down, rgb(10, 200, 90), 0x00000000];
  for (const c of C) for (const a of [0, 0.25, 0.5, 0.75, 1]) {
    const w = withAlpha(c, a);
    assert.equal(channel(w, 3), channel(c, 3), 'R conservé'); assert.equal(channel(w, 2), channel(c, 2), 'G'); assert.equal(channel(w, 1), channel(c, 1), 'B');
    assert.equal(channel(w, 0), clamp8(a * 255), 'alpha remplacé');
    assert.equal(withAlpha(withAlpha(c, 0.3), a), withAlpha(c, a), 'idempotence : le 2e alpha écrase'); // l'alpha final ne dépend que du dernier
  }
  assert.ok(Number.isNaN(withAlpha(NaN, 0.5)) && Number.isNaN(withAlpha(COLOR_CONSTS.up, NaN)));
  console.log('  withAlpha : matrice + idempotence + na');
});

// ── oklabMix : self-mix ∀t, endpoints ∀couleur, alpha lerp, clamp t, déterminisme, na (matrice) ──
test('color-value LOI — oklabMix : self-mix, endpoints, alpha-lerp, clamp-t, déterminisme (byte)', () => {
  const C = [rgb(255, 0, 0), rgb(0, 255, 0), rgb(0, 0, 255), rgb(200, 168, 0), COLOR_CONSTS.up, COLOR_CONSTS.down, rgb(17, 133, 240)];
  const TS = [0, 0.1, 0.25, 0.5, 0.73, 1];
  for (const c of C) {
    for (const t of TS) assert.equal(oklabMix(c, c, t), c, `self-mix(${c.toString(16)},t=${t})`); // round-trip u8-exact ∀t
    for (const c2 of C) {
      assert.equal(oklabMix(c, c2, 0), c, 'endpoint t=0 = a'); assert.equal(oklabMix(c, c2, 1), c2, 'endpoint t=1 = b');
      assert.equal(oklabMix(c, c2, -0.5), oklabMix(c, c2, 0), 't clampé bas'); assert.equal(oklabMix(c, c2, 1.5), oklabMix(c, c2, 1), 't clampé haut');
      assert.equal(oklabMix(c, c2, 0.4), oklabMix(c, c2, 0.4), 'déterministe');
    }
  }
  // alpha lerp linéaire + morsure ties-to-even (126.5→126, pas 127)
  assert.equal(channel(oklabMix(0xff000000, 0xff0000ff, 0.5), 0), 128, 'alpha 0→255 @.5 = 128');
  assert.equal(channel(oklabMix(0x00000001, 0x000000fc, 0.5), 0), 126, 'tie 126.5 → ties-even 126');
  assert.ok(Number.isNaN(oklabMix(NaN, C[0], 0.5)) && Number.isNaN(oklabMix(C[0], NaN, 0.5)) && Number.isNaN(oklabMix(C[0], C[1], NaN)));
  console.log('  oklabMix : self-mix/endpoints/clamp-t/alpha-lerp byte + ties-even');
});

// ── lighten/darken : LOI byte lighten(c,a)≡darken(c,-a) + identité a=0 + plafond/plancher L + na ──
test('color-value LOI — lighten/darken : lighten(c,a)≡darken(c,-a), a=0 identité, plafond/plancher, na', () => {
  const C = [COLOR_CONSTS.up, COLOR_CONSTS.down, COLOR_CONSTS.neutral, rgb(255, 0, 0), rgb(30, 120, 200), rgb(0, 0, 0), rgb(255, 255, 255)];
  for (const c of C) {
    assert.equal(lighten(c, 0), c, `a=0 identité (round-trip u8-exact) ${c.toString(16)}`);
    assert.equal(darken(c, 0), c, `darken a=0 identité`);
    for (const a of [0.05, 0.2, 0.5]) assert.equal(lighten(c, a), darken(c, -a), `lighten(c,${a})≡darken(c,-${a}) [même adjustL]`); // LOI byte non-circulaire
    // plafond L=1 (éclaircir à outrance → très clair) ; plancher L=0 (assombrir → très sombre)
    assert.equal(lighten(c, 100), lighten(c, 1000), 'plafond L clampé à 1 (byte-stable)');
    assert.equal(darken(c, 100), darken(c, 1000), 'plancher L clampé à 0 (byte-stable)');
  }
  // lighten CHANGE une couleur non-max ; na propagé
  assert.notEqual(lighten(COLOR_CONSTS.up, 0.2), COLOR_CONSTS.up, 'lighten modifie');
  assert.ok(Number.isNaN(lighten(NaN, 0.2)) && Number.isNaN(darken(COLOR_CONSTS.up, NaN)));
  // ANCRE ABSOLUE (fix D6 — audit T6) : la LOI ≡darken(-a) ci-dessus est TAUTOLOGIQUE (les deux
  // évaluent adjustL) ⇒ un mutant d'adjustL (gamma faux, L+=0.9·dL) y SURVIT. Ces u32 sont VÉRIFIÉS
  // INDÉPENDAMMENT vs une réimplémentation OKLab Ottosson (Math.pow, AUCUN code partagé avec adjustL) :
  // byte-exact aux 4 cas. Toute dérive d'adjustL = ROUGE. Recalibrer OKLab = mettre à jour ces pins.
  assert.equal(lighten(COLOR_CONSTS.up, 0.2), 0x74f8ccff, 'lighten(up,0.2) — OKLab absolu (réf. Ottosson indépendante)');
  assert.equal(darken(COLOR_CONSTS.down, 0.3), 0x720018ff, 'darken(down,0.3) — OKLab absolu');
  assert.equal(lighten(COLOR_CONSTS.neutral, 0.15), 0xabb4c5ff, 'lighten(neutral,0.15) — OKLab absolu');
  assert.equal(darken(COLOR_CONSTS.up, 0.25), 0x006945ff, 'darken(up,0.25) — OKLab absolu');
  console.log('  lighten/darken : loi ≡darken(-a) + a=0 identité + plafond/plancher + na + ANCRE OKLab absolue (D6)');
});
