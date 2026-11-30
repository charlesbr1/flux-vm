// scripts/check-flux-svg.mjs — the geometry gate for the 33 figures in docs/flux/assets/.
//
// Text overflow is the defect this corpus cannot see by reading. Three adversarial rounds passed
// over the figures and found nothing; the fourth did the arithmetic and found ELEVEN — captions
// running off the 960 canvas, annotations drawn straight through a box and over its label, mono
// rows in a box sized for sans. A figure with a sentence hanging off its right edge is not a
// stylistic blemish: it is a sentence the reader never finishes, which is what happened to
// fluxpack-anatomy ("…so consent rests on" — and then nothing).
//
// So it becomes arithmetic, run on every commit. Three checks:
//
//   1. CANVAS   — no glyph may start left of 0 or end right of the viewBox width.
//   2. BOX      — no line may CROSS a border. The test is a straddle, not a containment: a text
//                 is either wholly inside a rect or wholly outside it, and this framing needs no
//                 guess about which box a text "belongs" to. Guessing is what the first draft did,
//                 and it blamed the wrong rect for a real defect.
//   3. COLLIDE  — two texts on the same baseline whose x-ranges overlap are drawn on top of each
//                 other. This is how `slot = k mod p` came to be printed over `bb.lower`.
//
// Advance widths are the averages STYLE §7 itself quotes — sans ≈ 0.54em, mono ≈ 0.60em. Because
// they are averages, the error grows with the line: a 90-character caption carries ±30px of
// uncertainty. So both the straddle and the canvas test are tolerant in proportion (8% of the
// line, never less than 6px), and a straddle must be substantial on BOTH sides — a caption that
// grazes a neighbouring border by seven pixels is not a defect; a line with a real body on each
// side of a border is, because either it is running out of its own box or it is being drawn
// through someone else's. A gate that cries wolf gets switched off, and then it protects nothing.
//
// Usage:  node scripts/check-flux-svg.mjs [--verbose]
// Exit:   0 = clean, 1 = defects found.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'docs/flux/assets';
const VERBOSE = process.argv.includes('--verbose');
// The advance widths below are averages, so the error grows with the line. A 90-character caption
// carries ±30px of uncertainty at a 5% estimate error, which makes an "11px overflow" pure noise.
// The tolerance is therefore proportional: a line is failed only when it exceeds its bound by more
// than 8% of its own width (never less than 6px). That is what separates a real defect — a caption
// running 98px off the canvas, a panel whose text starts 40px outside its own frame — from the
// rounding of a font metric. A gate that cries wolf gets switched off, and then it protects nothing.

const SANS = 0.54; // em, average advance
const MONO = 0.6;

// Fall back to these when a class carries no explicit font — the house sizes.
const DEFAULT_SIZE = 12;

function styleTable(svg) {
  // class -> { size, mono } from the <style> block: `.t2 { … font:500 11.5px … }`
  const table = new Map();
  const style = /<style[^>]*>([\s\S]*?)<\/style>/.exec(svg)?.[1] ?? '';
  for (const m of style.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) {
    const [, cls, body] = m;
    const size = /(\d+(?:\.\d+)?)px/.exec(body)?.[1];
    if (!size) continue;
    table.set(cls, { size: parseFloat(size), mono: /mono/i.test(body) });
  }
  return table;
}

function extents(file) {
  const svg = readFileSync(join(DIR, file), 'utf8');
  const width = parseFloat(/viewBox="0 0 (\d+)/.exec(svg)?.[1] ?? '960');
  const classes = styleTable(svg);

  const rects = [...svg.matchAll(/<rect\b([^>]*)\/?>/g)]
    .map((m) => {
      const at = (k) => parseFloat(new RegExp(`${k}="(-?[\\d.]+)"`).exec(m[1])?.[1] ?? 'NaN');
      const cls = /class="([^"]+)"/.exec(m[1])?.[1] ?? '';
      return { x: at('x'), y: at('y'), w: at('width'), h: at('height'), cls };
    })
    // only the framing rects — a swatch or a tick is not a container
    .filter((r) => Number.isFinite(r.x) && r.w >= 60 && r.h >= 24);

  const texts = [];
  for (const m of svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const [, attrs, inner] = m;
    const at = (k) => parseFloat(new RegExp(`${k}="(-?[\\d.]+)"`).exec(attrs)?.[1] ?? 'NaN');
    const x = at('x');
    const y = at('y');
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue; // positioned by a parent transform
    const cls = (/class="([^"]+)"/.exec(attrs)?.[1] ?? '').split(/\s+/)[0];
    const anchor = /text-anchor="([^"]+)"/.exec(attrs)?.[1] ?? 'start';
    const font = classes.get(cls) ?? { size: DEFAULT_SIZE, mono: false };
    const label = inner.replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, 'x').trim();
    const w = label.length * font.size * (font.mono ? MONO : SANS);
    const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
    texts.push({ x0, x1: x0 + w, y, label, cls });
  }
  return { width, rects, texts };
}

// A text is either wholly inside a box or wholly outside it. Anything else — a line that crosses
// a border — is a defect, and this framing is what makes the check sound: it needs no guess about
// which box a text "belongs" to. Guessing is what a first draft of this script did, and it
// mis-blamed the wrong rect for a real defect: inference-walkthrough's two right-hand panels are
// drawn at x=740 while every line of their text starts at x=700, so each line begins 40px OUTSIDE
// its own frame. The straddle test names that directly. (Their correct sibling, the panel above,
// is at x=676 with the same text — which is how you know 740 is the typo.)
const tol = (t) => Math.max(6, 0.08 * (t.x1 - t.x0));

function straddles(r, t) {
  const s = tol(t);
  if (t.y < r.y || t.y > r.y + r.h) return false;
  const inPart = Math.min(t.x1, r.x + r.w) - Math.max(t.x0, r.x); // the glyphs inside the box
  const outPart = t.x1 - t.x0 - Math.max(0, inPart); // the glyphs outside it
  // Both halves must be substantial. A caption that merely GRAZES a neighbouring border by seven
  // pixels is not a defect; a line with a real body on each side of it is — either it is running
  // out of its own box, or it is being drawn through someone else's.
  return inPart > s && outPart > s;
}

// ── arrowhead colour + orientation ──────────────────────────────────────────
// The user's rule: an arrowhead is the colour of the line it ends. The house convention encodes
// it in the marker id (aw- grey, awa- mint, aww- warn), but the id is a promise, not a proof —
// this checks the marker's actual fill against the actual stroke of every line that references it.
const FAMILY = { '#7f8b96': 'grey', '#22d3a3': 'mint', '#17a583': 'mint', '#d96b76': 'warn', '#c25b66': 'warn' };
const fam = (c) => (c ? (FAMILY[c.toLowerCase()] ?? c.toLowerCase()) : null);

function arrowheadDefects(svg) {
  const bad = [];
  const markerFill = {};
  for (const m of svg.matchAll(/<marker\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/marker>/g)) {
    const f = /fill="([^"]+)"/.exec(m[2])?.[1] ?? /fill:\s*([^;"'\s]+)/.exec(m[2])?.[1];
    markerFill[m[1]] = fam(f);
  }
  const classStroke = {};
  const style = /<style[^>]*>([\s\S]*?)<\/style>/.exec(svg)?.[1] ?? '';
  for (const m of style.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) {
    const st = /stroke:\s*(#[0-9a-fA-F]{6})/.exec(m[2])?.[1];
    if (st) classStroke[m[1]] = fam(st);
  }
  for (const m of svg.matchAll(/<(?:path|line|polyline)\b([^>]*?)\/?>/g)) {
    const a = m[1];
    const mid = /marker-(?:end|start|mid)="url\(#([^)]+)\)"/.exec(a)?.[1];
    if (!mid) continue;
    const inline = /(?:^|\s)stroke="([^"]+)"/.exec(a)?.[1];
    const cls = /class="([^"]+)"/.exec(a)?.[1]?.split(/\s+/).find((c) => classStroke[c]);
    const lineFam = inline ? fam(inline) : cls ? classStroke[cls] : null;
    const headFam = markerFill[mid];
    if (lineFam && headFam && lineFam !== headFam)
      bad.push(`arrowhead #${mid} is ${headFam} on a ${lineFam} line — colour the head to match the stroke`);
  }
  return bad;
}

// ── animation discipline (STYLE §7) ─────────────────────────────────────────
// Motion is allowed, but it must be CSS (never a <script>) and must ship a reduced-motion
// fallback — an animated figure with no `prefers-reduced-motion` block is an accessibility defect.
function motionDefects(svg) {
  const bad = [];
  if (/<script[\s>]/.test(svg)) bad.push('contains a <script> — banned; animate with CSS in <style>');
  const style = /<style[^>]*>([\s\S]*?)<\/style>/.exec(svg)?.[1] ?? '';
  if (/@keyframes|animation\s*:/.test(style) && !/prefers-reduced-motion/.test(style))
    bad.push('animates but ships no @media (prefers-reduced-motion: reduce) fallback — non-negotiable');
  return bad;
}

let bad = 0;
for (const file of readdirSync(DIR).filter((f) => f.endsWith('.svg')).sort()) {
  const { width, rects, texts } = extents(file);
  const svg = readFileSync(join(DIR, file), 'utf8');
  const say = (what, detail) => {
    console.log(`  ✗ ${what.padEnd(8)} ${file} — ${detail}`);
    bad++;
  };
  for (const d of arrowheadDefects(svg)) say('ARROW', d);
  for (const d of motionDefects(svg)) say('MOTION', d);

  for (const t of texts) {
    // 1. canvas
    if (t.x1 > width + tol(t))
      say('CANVAS', `"${t.label.slice(0, 44)}" ends at ${Math.round(t.x1)} on a ${width} canvas`);
    else if (t.x0 < -tol(t))
      say('CANVAS', `"${t.label.slice(0, 44)}" starts at ${Math.round(t.x0)}`);

    // 2. box — a line that crosses a border
    for (const r of rects)
      if (straddles(r, t))
        say(
          'BOX',
          `"${t.label.slice(0, 36)}" spans ${Math.round(t.x0)}..${Math.round(t.x1)}, crossing the edge of a .${r.cls} box at ${r.x}..${r.x + r.w}`,
        );
  }

  // 3. same-baseline collision
  for (let i = 0; i < texts.length; i++)
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i],
        b = texts[j];
      if (a.y !== b.y) continue;
      const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      if (overlap > Math.max(6, 0.08 * Math.min(a.x1 - a.x0, b.x1 - b.x0)))
        say(
          'COLLIDE',
          `"${a.label.slice(0, 28)}" and "${b.label.slice(0, 28)}" overlap by ${Math.round(overlap)}px at y=${a.y}`,
        );
    }

  if (VERBOSE) console.log(`  · ${file}: ${texts.length} texts, ${rects.length} boxes`);
}

const n = readdirSync(DIR).filter((f) => f.endsWith('.svg')).length;
console.log(`\n${n} figures · ${bad === 0 ? 'CLEAN' : `${bad} DEFECTS`} (tolerance: 8% of the line, min 6px)`);
process.exit(bad === 0 ? 0 : 1);
