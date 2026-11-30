// src/flux/display/scene-geom.ts — P3-T3.b2 : les ALGORITHMES de contenu de la scène
// (CPU purs, zéro dépendance — consommés par le packer T3.c ; les kernels GPU sont
// aveugles à tout ceci). Trois algorithmes SOTA, choisis pour qualité visuelle + perf
// (directive owner : les deux sont CRITIQUES) :
//
// · edt8 — transformée de distance EUCLIDIENNE exacte (Felzenszwalb & Huttenlocher,
//   paraboles 1D × 2 passes, O(n)) : bake d'atlas de GLYPHES SDF. L'hôte rastérise le
//   glyphe au navigateur (OffscreenCanvas, 2× la taille cible), edt8 convertit la
//   couverture en champ de distance SIGNÉ 8-bit (0.5 = le contour) ; le kernel sceneTex
//   (mode glyphe) rend par smoothstep — NET à tout zoom/DPR dans la plage ~0,25-4×,
//   la technique de référence (Valve 2007) au coût d'un atlas bitmap.
// · flattenPath — aplatissement ADAPTATIF des béziers (De Casteljau récursif, critère
//   de PLANÉITÉ en px — le standard Skia) : un tracé M/L/Q/C/Z devient des polylignes
//   à tolérance 0,25 px par défaut — jamais sur-tessellé (perf), jamais facetté
//   (qualité). Le stroke passe au kernel SEG (capsules — joins/caps ronds gratuits).
// · earClip — triangulation par oreilles (polygone SIMPLE, orientation quelconque,
//   O(n²) — les tracés de scène sont bornés PATH_CMDS_MAX, et les cmds sont STATIQUES
//   par construction ⇒ tessellé UNE fois au compile, instancié N fois) : le FILL des
//   paths fermés → kernel sceneMesh. L'AA des bords en single-sample = le contour
//   auto 1 px self-colored (le packer T3.c stroke l'outline dans la couleur du fill).

import type { PathCmd } from '../lang/canvas.ts';

// ── §1 — EDT (SDF 8-bit) — PROMUE au tier moteur (TEXT-UNIFY S-A) ───────────
// edt8 vit désormais dans chart-3d/webgpu/text/sdf.ts (LE bake SDF de la plateforme —
// une seule source) ; ce re-export garde l'API flux et ses tests BYTE-identiques.

export { edt8 } from '../../chart-3d/webgpu/text/sdf.ts';
// S-E fold: rgbaToLE promoted to the engine text-emitter at S-A; ONE source — the shim
// keeps flux's import surface stable (the edt8 precedent above).
export { rgbaToLE } from '../../chart-3d/webgpu/text/text-emitter.ts';

// ── §2 — aplatissement adaptatif des tracés ─────────────────────────────────

/** planéité d'un cubique : distance max des contrôles à la corde (borne de Wang). */
function flatEnoughC(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, tol: number): boolean {
  const ux = 3 * x1 - 2 * x0 - x3;
  const uy = 3 * y1 - 2 * y0 - y3;
  const vx = 3 * x2 - 2 * x3 - x0;
  const vy = 3 * y2 - 2 * y3 - y0;
  return Math.max(ux * ux, vx * vx) + Math.max(uy * uy, vy * vy) <= 16 * tol * tol;
}

/** aplatit un tracé M/L/Q/C/Z (les cmds PARSÉES du plan — jamais une string) en
 * polylignes px : { pts: [x0,y0, x1,y1, …], closed }[] — une par sous-tracé M. Les
 * quadratiques sont ÉLEVÉES en cubiques (exact) puis De Casteljau récursif au critère
 * de planéité `tol` px (0,25 = qualité écran, jamais sur-tessellé). Déterministe. */
export function flattenPath(cmds: readonly PathCmd[], tol = 0.25): Array<{ pts: number[]; closed: boolean }> {
  // plancher DÉFENSIF (r2 t3.b, A-LOW) : tol === 0 exact ⇒ flatEnoughC toujours faux ⇒
  // récursion pleine 2^24 segments/courbe (termine par le cap mais alloue ~16M pts) —
  // le plancher 1e-3 px rend la falaise inatteignable pour tout appelant (T3.c packe à
  // 0,25 fixe aujourd'hui ; un tol d'appelant futur reste sûr par construction).
  tol = Number.isFinite(tol) ? Math.max(Math.abs(tol), 1e-3) : 0.25; // NaN/±Inf → défaut (r3 A-INFO : Math.max(NaN,…) = NaN eût rouvert la falaise)
  const subs: Array<{ pts: number[]; closed: boolean }> = [];
  let cur: { pts: number[]; closed: boolean } | null = null;
  let x = 0, y = 0;
  let sx = 0, sy = 0;
  const line = (nx: number, ny: number) => { if (cur) { cur.pts.push(nx, ny); } x = nx; y = ny; };
  const cubic = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, depth: number): void => {
    if (depth >= 24 || flatEnoughC(x, y, x1, y1, x2, y2, x3, y3, tol)) { line(x3, y3); return; }
    // De Casteljau à t = 1/2 (stable, exact en flottant dyadique)
    const ax = (x + x1) / 2, ay = (y + y1) / 2;
    const bx = (x1 + x2) / 2, by = (y1 + y2) / 2;
    const cx2 = (x2 + x3) / 2, cy2 = (y2 + y3) / 2;
    const dx = (ax + bx) / 2, dy = (ay + by) / 2;
    const ex = (bx + cx2) / 2, ey = (by + cy2) / 2;
    const mx = (dx + ex) / 2, my = (dy + ey) / 2;
    cubic(ax, ay, dx, dy, mx, my, depth + 1);
    cubic(ex, ey, cx2, cy2, x3, y3, depth + 1);
  };
  for (const c of cmds) {
    if (c.c === 'M') {
      cur = { pts: [c.xs[0], c.xs[1]], closed: false };
      subs.push(cur);
      x = sx = c.xs[0];
      y = sy = c.xs[1];
    } else if (c.c === 'L') {
      line(c.xs[0], c.xs[1]);
    } else if (c.c === 'Q') {
      // élévation exacte Q→C : c1 = p0 + 2/3(q−p0), c2 = p2 + 2/3(q−p2)
      const qx = c.xs[0], qy = c.xs[1], px2 = c.xs[2], py2 = c.xs[3];
      cubic(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), px2 + (2 / 3) * (qx - px2), py2 + (2 / 3) * (qy - py2), px2, py2, 0);
    } else if (c.c === 'C') {
      cubic(c.xs[0], c.xs[1], c.xs[2], c.xs[3], c.xs[4], c.xs[5], 0);
    } else { // Z
      if (cur) { cur.closed = true; x = sx; y = sy; }
    }
  }
  return subs;
}

// ── §3 — triangulation par oreilles (polygone simple) ───────────────────────

/** aire signée ×2 (>0 = CCW). */
function area2(pts: readonly number[]): number {
  let a = 0;
  const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += (pts[j * 2] - pts[i * 2]) * (pts[j * 2 + 1] + pts[i * 2 + 1]);
  return a;
}

/** triangule un polygone SIMPLE (fermé, orientation quelconque, ≥ 3 sommets distincts)
 * en indices de triangles (ear-clipping O(n²) — tracés bornés, tessellé 1× au compile).
 * Retourne [] si dégénéré (< 3 sommets utiles, aire nulle). Les colinéaires sont sûrs
 * (oreilles d'aire ~0 clippées en dernier recours par le fallback anti-blocage). */
export function earClip(pts: readonly number[]): number[] {
  const n0 = pts.length / 2;
  if (n0 < 3) return [];
  const idx: number[] = [];
  for (let i = 0; i < n0; i++) idx.push(i);
  // orientation normalisée CCW (aire signée)
  if (area2(pts) < 0) idx.reverse();
  const X = (i: number) => pts[idx[i] * 2];
  const Y = (i: number) => pts[idx[i] * 2 + 1];
  const cross = (o: number, a: number, b: number) => (X(a) - X(o)) * (Y(b) - Y(o)) - (Y(a) - Y(o)) * (X(b) - X(o));
  const inTri = (px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
    const d1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const d2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
    const d3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
    return d1 >= 0 && d2 >= 0 && d3 >= 0;
  };
  const out: number[] = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 4 * n0 * n0) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const p = (i + idx.length - 1) % idx.length;
      const nx = (i + 1) % idx.length;
      if (cross(p, i, nx) <= 0) continue; // réflexe ou plat : pas une oreille
      let empty = true;
      for (let j = 0; j < idx.length; j++) {
        if (j === p || j === i || j === nx) continue;
        if (inTri(X(j), Y(j), X(p), Y(p), X(i), Y(i), X(nx), Y(nx))) { empty = false; break; }
      }
      if (!empty) continue;
      out.push(idx[p], idx[i], idx[nx]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) { // anti-blocage (colinéaires/dégénérés) : clippe le premier convexe-plat
      let cut = -1;
      for (let i = 0; i < idx.length; i++) {
        const p = (i + idx.length - 1) % idx.length;
        const nx = (i + 1) % idx.length;
        if (cross(p, i, nx) >= 0) { cut = i; break; }
      }
      if (cut < 0) return out; // polygone entièrement réflexe = non-simple : rend ce qu'on a
      const p = (cut + idx.length - 1) % idx.length;
      const nx = (cut + 1) % idx.length;
      out.push(idx[p], idx[cut], idx[nx]);
      idx.splice(cut, 1);
    }
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}
