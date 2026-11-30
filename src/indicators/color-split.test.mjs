// src/indicators/color-split.test.mjs — S11 (§10) : le codec u32 ⇄ 2 colonnes f32.
//
// La loi de ce fichier tient en une phrase : le round-trip est EXACT **à travers un
// Float32Array**, pas seulement entre nombres JS. C'est la seule chose qui compte — le transport
// réel est un Float32Array, et une assertion sur des f64 laisserait passer un découpage qui
// perd des bits à l'écriture (le mutant 16/16 en est exactement là).
import test from 'node:test';
import assert from 'node:assert/strict';
import { COLOR_RGB, COLOR_A, colorRgbOf, colorAlphaOf, colorJoin } from './color-split.ts';

/** le round-trip RÉEL : découpe → Float32Array → recompose. */
const through = (c) => {
  const rgb = new Float32Array(1), a = new Float32Array(1);
  rgb[0] = colorRgbOf(c);
  a[0] = colorAlphaOf(c);
  return colorJoin(rgb[0], a[0]);
};

test('S11 — round-trip EXACT à travers f32, sur les bornes et un balayage', () => {
  const cases = [0x00000000, 0xffffffff, 0x000000ff, 0xffffff00, 0x1fb68dff, 0xdb4b68ff, 0x7d8696ff,
    0x00000001, 0x01000000, 0xfefefefe, 0x80808080];
  for (const c of cases) assert.equal(through(c), c >>> 0, `0x${(c >>> 0).toString(16).padStart(8, '0')}`);
  // balayage : TOUS les alphas (l'octet que le rendu teste) × un pas sur rgb
  let n = 0;
  for (let a = 0; a <= 255; a++) {
    for (let rgb = 0; rgb <= 0xffffff; rgb += 0x010101) {
      const c = ((rgb * 256) + a) >>> 0;
      assert.equal(through(c), c, `rgb=${rgb} a=${a}`);
      n++;
    }
  }
  assert.equal(n, 256 * 256, '256 alphas × 256 pas de rgb');
});

test('S11 — la borne d’exactitude f32, et CE QUI la franchit vraiment : la colonne UNIQUE', () => {
  const f = new Float32Array(1);
  // rgb max = 0xFFFFFF = 16 777 215 < 2²⁴ ⇒ exact, au bit près.
  f[0] = 0xffffff; assert.equal(f[0], 0xffffff, 'rgb max survit au f32');
  f[0] = 0x1000000; assert.equal(f[0], 0x1000000, '2²⁴ : encore exact');
  f[0] = 0x1000001; assert.notEqual(f[0], 0x1000001, '2²⁴+1 : le premier entier NON représentable');
  // ⚠ CORRECTION D'UNE CROYANCE (ce test l'a réfutée quand il a été écrit) : « une moitié 16
  // bits décalée ne survivrait pas » est FAUX. f32 représente tout m·2^e avec m < 2²⁴ — donc
  // 0xFFFF0000 = 0xFFFF·2¹⁶ est EXACT. Un découpage 16/16 serait donc exact lui aussi, et le
  // mutant correspondant est un ÉQUIVALENT (consigné dans color-split.ts, hors catalogue).
  // Le choix 24/8 se justifie par la SÉMANTIQUE (l'alpha lisible seul), pas par l'arithmétique.
  f[0] = 0xffff0000; assert.equal(f[0], 0xffff0000, '0xFFFF·2¹⁶ EST exact — la croyance inverse était fausse');
  // Ce qui franchit VRAIMENT la borne, et motive donc le découpage : le u32 ENTIER en une seule
  // colonne. 0xFFFFFFFF a 32 bits significatifs ⇒ il arrondit, et la couleur est perdue.
  f[0] = 0xffffffff;
  assert.notEqual(f[0], 0xffffffff, 'le u32 entier NE survit PAS à une colonne f32 unique');
  assert.equal(f[0], 0x100000000, 'il arrondit au-dessus — une couleur silencieusement fausse');
});

test('S11 — na (NaN) se transporte en TRANSPARENT, sans garde', () => {
  // `mod.current` rend NaN quand la couleur est absente. Le découpage doit rendre 0/0 SANS
  // garde explicite (NaN >>> 8 === 0) — c'est exactement le `na → 0` du canal plein.
  assert.equal(colorRgbOf(NaN), 0);
  assert.equal(colorAlphaOf(NaN), 0);
  assert.equal(through(NaN), 0, 'na → transparent');
  // colonnes ABSENTES / barre hors fenêtre : les cases f32 non écrites valent 0 ; un NaN
  // résiduel doit lui aussi rendre 0, jamais une couleur arbitraire.
  assert.equal(colorJoin(NaN, NaN), 0);
  assert.equal(colorJoin(0, 0), 0);
});

test('S11 — l’alpha se lit SANS recomposer : c’est le prédicat « y a-t-il un override ? »', () => {
  // le rendu teste `(c & 255) === 0` pour retomber sur la classe de base. Avec le découpage
  // sémantique, ce test EST la colonne alpha — aucune recomposition, aucun décalage.
  for (const c of [0x1fb68dff, 0xdb4b6800, 0x00000000, 0xffffff01]) {
    assert.equal(colorAlphaOf(c) === 0, (c & 255) === 0, `0x${(c >>> 0).toString(16)}`);
  }
});

test('S11 — les noms de colonnes ne peuvent PAS entrer en collision avec un nom de série', () => {
  // les noms de séries flux sont des identifiants, ou `v`/`v<j>`, et la dédup produit
  // `<nom>#<indice>` — jamais une chaîne COMMENÇANT par `#`. Structurel, pas probabiliste.
  for (const nm of [COLOR_RGB, COLOR_A]) {
    assert.equal(nm[0], '#', `${nm} commence par #`);
    assert.ok(!/^[A-Za-z_]/.test(nm), `${nm} n’est pas un identifiant`);
  }
  assert.notEqual(COLOR_RGB, COLOR_A, 'deux colonnes DISTINCTES');
});
