// src/flux/display/scene-geom.test.mjs — T3.b2 : matrices des algorithmes de contenu
// (EDT Felzenszwalb, aplatissement adaptatif, ear-clip). Doctrine T2 : références
// INDÉPENDANTES écrites au test (l'EDT se vérifie contre un brute-force O(n²) exact,
// l'aplatissement contre l'évaluation directe des béziers, la triangulation par
// conservation d'AIRE — jamais un ré-appel du module).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edt8, flattenPath, earClip } from './scene-geom.ts';

// ── EDT ─────────────────────────────────────────────────────────────────────

/** référence brute-force O(n²) : distance euclidienne EXACTE au plus proche pixel de
 * l'autre classe, signée (>0 dedans), même quantification que edt8. */
function edtRef(alpha, w, h, range = 8) {
  const n = w * h;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const xi = i % w, yi = (i / w) | 0;
    const covered = alpha[i] >= 128;
    let best = Infinity;
    for (let j = 0; j < n; j++) {
      if ((alpha[j] >= 128) === covered) continue;
      const dx = (j % w) - xi, dy = ((j / w) | 0) - yi;
      const d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
    const sd = (covered ? 1 : -1) * (best === Infinity ? w + h : Math.sqrt(best));
    const t = 128 + (sd * 128) / range;
    out[i] = t < 0 ? 0 : t > 255 ? 255 : Math.round(t);
  }
  return out;
}

test('G1 edt8 ≡ brute-force exact : disque, rectangle, L concave, diagonale, pixel isolé, damier', () => {
  const shapes = [
    ['disque', (x, y) => ((x - 8) ** 2 + (y - 8) ** 2 <= 25 ? 255 : 0)],
    ['rect', (x, y) => (x >= 4 && x < 12 && y >= 6 && y < 10 ? 255 : 0)],
    ['L', (x, y) => ((x < 8 && y < 14) || (y >= 10 && y < 14 && x < 14) ? 255 : 0)],
    ['diag', (x, y) => (Math.abs(x - y) <= 1 ? 255 : 0)],
    ['pixel', (x, y) => (x === 7 && y === 9 ? 255 : 0)],
    ['damier', (x, y) => (((x >> 2) + (y >> 2)) & 1 ? 255 : 0)],
  ];
  for (const [name, f] of shapes) {
    const w = 16, h = 16;
    const a = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = f(x, y);
    const got = edt8(a, w, h);
    const ref = edtRef(a, w, h);
    for (let i = 0; i < w * h; i++) {
      assert.ok(Math.abs(got[i] - ref[i]) <= 1, `${name}@(${i % w},${(i / w) | 0}) : ${got[i]} ≠ ref ${ref[i]} (±1 d'arrondi admis)`);
    }
  }
});

test('G1c edt8 : seeds FRACTIONNAIRES (tiny-sdf) — un bord antialiasé place le contour en sous-pixel', () => {
  // colonne x<6 pleine, x=6 à α=0.75, x>6 vide : le contour analytique est à x = 6.25
  const w = 12, h = 3;
  const a = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = x < 6 ? 255 : x === 6 ? 191 : 0;
  const s8 = edt8(a, w, h, 8);
  // le modèle tiny-sdf : la correction fractionnaire vit AU texel de bord — sd(x=6) ≈
  // +(α−0.5) ≈ +0.249 px → 128 + 0.249·16 ≈ 132 ; les voisins mesurent centre-à-centre
  // (x=7 → −1 px = 112 ; x=5 → +sqrt(1 + (α−0.5)²) ≈ +1.03 px ≈ 144-145)
  assert.ok(Math.abs(s8[1 * w + 6] - 132) <= 1, `bord fractionnaire : ${s8[1 * w + 6]} ≉ 132`);
  assert.equal(s8[1 * w + 7], 112, 'voisin vide : centre-à-centre −1 px');
  assert.ok(Math.abs(s8[1 * w + 5] - 144) <= 1, `plein adjacent : ${s8[1 * w + 5]} ≉ 144`);
  // LA propriété porteuse : le franchissement 128 interpolé tombe en SOUS-PIXEL, près
  // du contour analytique 6.25 (une couverture binaire l'aurait quantifié à 6.5)
  const cross = 6 + (s8[1 * w + 6] - 128) / (s8[1 * w + 6] - s8[1 * w + 7]);
  assert.ok(cross > 6.05 && cross < 6.35, `franchissement 128 à ${cross.toFixed(3)} ∉ ]6.05, 6.35[ (analytique 6.25)`);
});

test('G1b edt8 : bords du domaine — tout-couvert / tout-vide / non-carré, contour à 128', () => {
  const w = 12, h = 5;
  assert.ok(edt8(new Uint8Array(w * h).fill(255), w, h).every((v) => v === 255), 'tout-couvert sature DEDANS');
  assert.ok(edt8(new Uint8Array(w * h), w, h).every((v) => v === 0), 'tout-vide sature DEHORS');
  // un demi-plan vertical : la frontière x=6 — le pixel couvert adjacent au bord vaut
  // 128 + 128·(dist 0 côté couvert... la classe change entre 5 et 6 : sd(x=6)=+? le
  // pixel x=6 (couvert) a son plus proche LIBRE à x=5 ⇒ inside=1 ⇒ sd=+1 ⇒ 144.
  const a = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = x >= 6 ? 255 : 0;
  const s = edt8(a, w, h);
  assert.equal(s[2 * w + 6], 144, 'premier pixel couvert : sd = +1 px = 144');
  assert.equal(s[2 * w + 5], 112, 'dernier pixel libre : sd = −1 px = 112');
});

// ── flattenPath ─────────────────────────────────────────────────────────────

const M = (x, y) => ({ c: 'M', xs: [x, y] });
const L = (x, y) => ({ c: 'L', xs: [x, y] });
const Q = (cx, cy, x, y) => ({ c: 'Q', xs: [cx, cy, x, y] });
const CU = (a, b, c, d, e, f) => ({ c: 'C', xs: [a, b, c, d, e, f] });
const Z = { c: 'Z', xs: [] };

/** évaluation DIRECTE d'un cubique (référence). */
const cubicAt = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

test('G2 flattenPath : lignes verbatim, sous-tracés M multiples, Z ferme, tolérance respectée', () => {
  const subs = flattenPath([M(0, 0), L(10, 0), L(10, 5), Z, M(20, 20), L(30, 20)]);
  assert.equal(subs.length, 2);
  assert.deepEqual(subs[0], { pts: [0, 0, 10, 0, 10, 5], closed: true });
  assert.deepEqual(subs[1], { pts: [20, 20, 30, 20], closed: false });
  // cubique : chaque point de la polyligne est SUR la courbe (De Casteljau ne fait que
  // subdiviser — les sommets sont exacts) ET la corde ne s'écarte jamais > tol de la
  // courbe (échantillonnage serré de la référence contre les segments)
  const tol = 0.25;
  const [sub] = flattenPath([M(0, 0), CU(10, 40, 30, -40, 40, 0)], tol);
  assert.ok(sub.pts.length >= 8, 'un S serré se subdivise');
  const distToSeg = (px, py, ax, ay, bx, by) => {
    const vx = bx - ax, vy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1)));
    const dx = px - (ax + t * vx), dy = py - (ay + t * vy);
    return Math.hypot(dx, dy);
  };
  for (let k = 0; k <= 400; k++) {
    const t = k / 400;
    const x = cubicAt(0, 10, 30, 40, t), y = cubicAt(0, 40, -40, 0, t);
    let best = Infinity;
    for (let i = 0; i + 3 < sub.pts.length; i += 2) {
      best = Math.min(best, distToSeg(x, y, sub.pts[i], sub.pts[i + 1], sub.pts[i + 2], sub.pts[i + 3]));
    }
    assert.ok(best <= tol * 1.05, `t=${t} : écart ${best.toFixed(4)} > tol`);
  }
});

test('G2b flattenPath : Q élevé en C EXACT (la parabole échantillonnée tombe sur la polyligne), adaptativité (droite plate = 1 segment)', () => {
  const [flat] = flattenPath([M(0, 0), CU(10, 0, 20, 0, 30, 0)]);
  assert.deepEqual(flat.pts, [0, 0, 30, 0], 'un cubique PLAT ne se subdivise jamais (adaptatif)');
  const tol = 0.25;
  const [q] = flattenPath([M(0, 0), Q(15, 30, 30, 0)], tol);
  const quadAt = (p0, p1, p2, t) => { const u = 1 - t; return u * u * p0 + 2 * u * t * p1 + t * t * p2; };
  const distToSeg = (px, py, ax, ay, bx, by) => {
    const vx = bx - ax, vy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1)));
    return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
  };
  for (let k = 0; k <= 200; k++) {
    const t = k / 200;
    const x = quadAt(0, 15, 30, t), y = quadAt(0, 30, 0, t);
    let best = Infinity;
    for (let i = 0; i + 3 < q.pts.length; i += 2) best = Math.min(best, distToSeg(x, y, q.pts[i], q.pts[i + 1], q.pts[i + 2], q.pts[i + 3]));
    assert.ok(best <= tol * 1.05, `Q t=${t} : ${best.toFixed(4)}`);
  }
  // grosse tolérance ⇒ MOINS de segments (le critère pilote vraiment)
  const fine = flattenPath([M(0, 0), Q(15, 30, 30, 0)], 0.05)[0].pts.length;
  const coarse = flattenPath([M(0, 0), Q(15, 30, 30, 0)], 2)[0].pts.length;
  assert.ok(coarse < fine, `adaptatif : tol 2 (${coarse} pts) < tol 0.05 (${fine} pts)`);
  // plancher défensif (r2 t3.b A-LOW) : tol 0 exact = la falaise 2^24 — le plancher
  // 1e-3 la rend inatteignable (compte borné, identique à tol=1e-3)
  const zero = flattenPath([M(0, -22), CU(10, 40, 30, -40, 40, 0)], 0)[0].pts.length;
  const floor = flattenPath([M(0, -22), CU(10, 40, 30, -40, 40, 0)], 1e-3)[0].pts.length;
  assert.equal(zero, floor, 'tol 0 ≡ plancher 1e-3 (jamais 16M points)');
  assert.ok(zero < 5000, `borné (${zero} pts)`);
});

// ── earClip ─────────────────────────────────────────────────────────────────

/** aire d'une liste de triangles (référence de conservation). */
const triArea = (pts, tris) => {
  let a = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const [p, q, r] = [tris[i], tris[i + 1], tris[i + 2]];
    a += Math.abs((pts[q * 2] - pts[p * 2]) * (pts[r * 2 + 1] - pts[p * 2 + 1]) - (pts[r * 2] - pts[p * 2]) * (pts[q * 2 + 1] - pts[p * 2 + 1])) / 2;
  }
  return a;
};

test('G3 earClip : conservation d\'aire (convexe, concave, CW et CCW, étoile), comptes n−2, dégénérés sûrs', () => {
  const cases = [
    ['carré CCW', [0, 0, 10, 0, 10, 10, 0, 10], 100],
    ['carré CW', [0, 0, 0, 10, 10, 10, 10, 0], 100],
    ['L concave', [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10], 10 * 4 + 4 * 6],
    ['flèche concave', [0, 0, 8, 4, 0, 8, 3, 4], 2 * (8 * 4 / 2 - 8 * 3 / 2) + 8 * 3 - 8 * 3 + 20], // aire calculée ci-dessous par le shoelace de référence
    ['étoile 5', null, null], // générée
  ];
  const shoelace = (pts) => {
    let a = 0;
    const n = pts.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) a += pts[j * 2] * pts[i * 2 + 1] - pts[i * 2] * pts[j * 2 + 1];
    return Math.abs(a) / 2;
  };
  for (const [name, ptsIn] of cases) {
    let pts = ptsIn;
    if (name === 'étoile 5') {
      pts = [];
      for (let k = 0; k < 10; k++) {
        const r = k % 2 === 0 ? 10 : 4;
        const a = (k / 10) * 2 * Math.PI;
        pts.push(50 + r * Math.cos(a), 50 + r * Math.sin(a));
      }
    }
    const tris = earClip(pts);
    const n = pts.length / 2;
    assert.equal(tris.length, (n - 2) * 3, `${name} : ${n - 2} triangles`);
    assert.ok(Math.abs(triArea(pts, tris) - shoelace(pts)) < 1e-9, `${name} : aire conservée`);
    for (const ix of tris) assert.ok(ix >= 0 && ix < n, `${name} : indice borné`);
  }
  assert.deepEqual(earClip([0, 0, 1, 1]), [], '2 sommets = []');
  assert.deepEqual(earClip([]), [], 'vide = []');
  const flat = earClip([0, 0, 5, 0, 10, 0]); // colinéaire pur : aire 0 — ne boucle JAMAIS
  assert.ok(flat.length === 0 || flat.length === 3, 'colinéaire : sûr (0 aire)');
});

test('G2c flattenPath : tol NaN/±Inf → défaut 0,25 (jamais la falaise rouverte — r3 A-INFO)', () => {
  const ref = flattenPath([M(0, -22), CU(10, 40, 30, -40, 40, 0)], 0.25)[0].pts.length;
  assert.equal(flattenPath([M(0, -22), CU(10, 40, 30, -40, 40, 0)], NaN)[0].pts.length, ref);
  assert.equal(flattenPath([M(0, -22), CU(10, 40, 30, -40, 40, 0)], Infinity)[0].pts.length, ref);
});
