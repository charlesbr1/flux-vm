// src/flux/editor/lesson-figures.ts — P12 : les FIGURES des leçons guidées.
//
// Une figure = un petit SVG PROCÉDURAL (jamais de raster, convention repo) illustrant le
// concept de la leçon : séries synthétiques DÉTERMINISTES (tableaux constants — aucun calcul
// d'indicateur au runtime, la lang-service reste hors du chemin UI), classes stylées/animées
// par chart.css (`.fxe-fig-*` : draw-in des lignes, pulse des points — coupées sous
// `prefers-reduced-motion`). Le registre est CLÉ PAR ID DE LEÇON : lessons.ts n'importe rien
// d'ici (zéro cycle), le shell fait le join à l'affichage. Le test de parité impose une
// figure pour CHAQUE leçon — une leçon future sans figure ne peut pas shipper.
//
// a11y : le SVG est aria-hidden (décoratif) — le conteneur du shell porte role="img" +
// aria-label={label} (a11y PAR FIGURE, convention codex).

import { LESSONS } from './lessons.ts';

export interface LessonFigure {
  /** id ≡ id de la leçon (classe racine `fxe-fig-<id>`). */
  id: string;
  /** libellé accessible de la figure (posé par le shell en aria-label). */
  label: string;
  /** balisage SVG inline complet (source INTERNE de confiance — jamais du contenu user). */
  svg: string;
}

const W = 120;
const H = 44;

/** "x1,y1 x2,y2 …" depuis des paires [x, y]. */
const pts = (xs: ReadonlyArray<readonly [number, number]>): string =>
  xs.map(([x, y]) => `${x},${y}`).join(' ');

/** répartit n abscisses régulières sur la largeur utile. */
const xs = (n: number): number[] => Array.from({ length: n }, (_, i) => Math.round((i * (W - 8)) / (n - 1)) + 4);

const zip = (ys: readonly number[]): Array<readonly [number, number]> => {
  const ax = xs(ys.length);
  return ys.map((y, i) => [ax[i], y] as const);
};

const poly = (cls: string, ys: readonly number[]): string =>
  `<polyline class="${cls}" points="${pts(zip(ys))}"/>`;

const svg = (id: string, inner: string): string =>
  `<svg class="fxe-fig fxe-fig-${id}" viewBox="0 0 ${W} ${H}" aria-hidden="true" focusable="false">${inner}</svg>`;

// ── les six figures ──────────────────────────────────────────────────────────

/** RSI : une onde qui respire entre les niveaux 30/70 (zone teintée). */
const figRsiBorne = (): string => svg('rsi-borne',
  '<rect class="fxe-fig-band" x="4" y="14" width="112" height="16"/>'
  + '<line class="fxe-fig-dash" x1="4" y1="14" x2="116" y2="14"/>'
  + '<line class="fxe-fig-dash" x1="4" y1="30" x2="116" y2="30"/>'
  + poly('fxe-fig-line', [22, 12, 8, 16, 26, 34, 30, 20, 10, 15, 24, 36, 28, 18]));

/** Croisement : deux moyennes, un point qui pulse à l'intersection. */
const figCroisement = (): string => svg('croisement',
  poly('fxe-fig-line2', [21, 21, 20.5, 20, 19.5, 19, 18.5, 18])
  + poly('fxe-fig-line', [30, 28, 25, 22, 19.4, 16, 13, 10])
  + '<circle class="fxe-fig-dot" cx="68" cy="19.4" r="3"/>');

/** Bandes : un prix nerveux dans une enveloppe (remplissage léger). */
const figBandes = (): string => {
  const mid = [26, 22, 24, 18, 20, 14, 16, 12, 14];
  const up = mid.map((y) => y - 8);
  const dn = mid.map((y) => y + 8);
  const area = `<polygon class="fxe-fig-band" points="${pts(zip(up))} ${pts(zip(dn).reverse())}"/>`;
  return svg('bandes', area + poly('fxe-fig-line2', up) + poly('fxe-fig-line2', dn) + poly('fxe-fig-line', mid));
};

/** input() : un slider (rail + poignée) au-dessus de deux RSI — nerveux vs lissé. */
const figPeriodeReglable = (): string => svg('periode-reglable',
  '<line class="fxe-fig-rail" x1="14" y1="8" x2="106" y2="8"/>'
  + '<circle class="fxe-fig-knob" cx="48" cy="8" r="3.5"/>'
  + poly('fxe-fig-ghost', [30, 18, 34, 22, 36, 24, 30, 34, 26, 30, 36, 26, 30, 34])
  + poly('fxe-fig-line', [30, 27, 29, 27, 30, 28, 27, 29, 26, 27, 29, 28, 27, 28]));

/** mark : le croisement, plus des triangles aux PREMIÈRES BARRES où le signal est vrai
 * (sémantique discrète de mark — apex sous x≈54 et x≈116, les sign-flips des séries). */
const figCroisementMarque = (): string => svg('croisement-marque',
  poly('fxe-fig-line2', [22, 22, 21.5, 21, 20.5, 20, 19.5, 19, 18.5, 18])
  + poly('fxe-fig-line', [30, 28, 25, 21.5, 18, 14, 11, 13, 16, 19.2])
  + '<path class="fxe-fig-mark" d="M50 36 l4 -6 l4 6 z"/>'
  + '<path class="fxe-fig-mark" d="M112 36 l4 -6 l4 6 z"/>');

/** tunnel : les EMA du plus haut et du plus bas encadrent un prix en zigzag. */
const figTunnelEma = (): string => svg('tunnel-ema',
  poly('fxe-fig-line2', [14, 13, 12, 12, 11, 10, 10, 9, 9])
  + poly('fxe-fig-line2', [34, 33, 33, 32, 31, 31, 30, 29, 29])
  + poly('fxe-fig-line', [24, 18, 28, 20, 30, 16, 26, 14, 22]));

const FIGURES: ReadonlyMap<string, { label: string; build: () => string }> = new Map([
  ['rsi-borne', { label: 'Un oscillateur qui évolue entre les niveaux 30 et 70', build: figRsiBorne }],
  ['croisement', { label: 'Une moyenne rapide croise une moyenne lente', build: figCroisement }],
  ['bandes', { label: 'Le prix évolue entre une bande haute et une bande basse', build: figBandes }],
  ['periode-reglable', { label: 'Un slider règle la période : la courbe se lisse', build: figPeriodeReglable }],
  ['croisement-marque', { label: 'Des marques posées sous chaque croisement', build: figCroisementMarque }],
  ['tunnel-ema', { label: 'Deux moyennes du plus haut et du plus bas encadrent le prix', build: figTunnelEma }],
]);

/** la figure d'une leçon (null si inconnue — le shell n'affiche alors rien). */
export function lessonFigure(lessonId: string): LessonFigure | null {
  const f = FIGURES.get(lessonId);
  return f ? { id: lessonId, label: f.label, svg: f.build() } : null;
}

/** gate de PARITÉ bidirectionnel (consommé par le test) : chaque leçon publiée a sa
 * figure (missing) ET chaque figure pointe une leçon vivante (orphans — code mort sinon). */
export function figureParity(): { missing: string[]; orphans: string[] } {
  const ids = new Set(LESSONS.map((l) => l.id));
  return {
    missing: LESSONS.filter((l) => !FIGURES.has(l.id)).map((l) => l.id),
    orphans: [...FIGURES.keys()].filter((id) => !ids.has(id)),
  };
}
