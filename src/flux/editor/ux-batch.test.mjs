// src/flux/editor/ux-batch.test.mjs — P8(b-e) : méta-clés input · pseudo-signature input ·
// params de def non instanciés · peinture clock-ref + PropPath. Matrices par item +
// anti-dérive COMPORTEMENTAL (la liste des méta-clés ≡ l'allowlist sémantique de l'infer,
// prouvé par analyse — jamais un export de plus du module scellé).
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, callContextAt } from './lang-service.ts';
import { completionsAt } from './completions.ts';
import { signatureAt } from './signature-help.ts';
import { semanticMarks } from './semantic-tokens.ts';

const A = analyze('plot close');
// miroir de l'allowlist infer §3.2.6 — 'unit' ajouté par A14 units §3 (mergé depuis game-draft) :
// le test anti-dérive ci-dessous a PRÉDIT « une 5e clé ajoutée côté infer casserait ICI » → resync
const META = ['title', 'group', 'tooltip', 'inline', 'unit'];

// ── (b) méta-clés input ─────────────────────────────────────────────────────

test('P8(b) — les méta-clés à argIndex ≥ 1 de input(…), jamais ailleurs', () => {
  const labels = (src) => completionsAt(A, src, src.length)?.options.map((o) => o.label) ?? [];
  const metas = (src) => labels(src).filter((l) => l.endsWith(':'));
  assert.deepStrictEqual(metas('x = input(14, '), META.map((k) => `${k}:`), 'argIndex 1 : toutes, dans l’ordre');
  assert.deepStrictEqual(metas('x = input(14, 2..100, '), META.map((k) => `${k}:`), 'après les bornes aussi');
  assert.deepStrictEqual(metas('x = input('), [], 'argIndex 0 : jamais (position du défaut)');
  assert.deepStrictEqual(metas('x = ema(close, '), [], 'un autre appel : jamais');
  assert.deepStrictEqual(metas('x = input(14, tit'), META.map((k) => `${k}:`), 'mot partiel : proposées (le filtre CM6 fera le tri)');
});

test('P8(b) — ANTI-DÉRIVE comportemental : la liste ≡ l’allowlist infer (bidirectionnel)', () => {
  const metaErr = (src) => analyze(src).diagnostics.some((d) => /clé meta d’input inconnue|clé meta d'input inconnue/.test(d.message));
  for (const k of META) {
    assert.equal(metaErr(`x = input(14, ${k}: "s")\nplot rsi(close, x)`), false, `${k}: admise par l'infer`);
  }
  for (const bad of ['wat', 'label', 'name', 'step', 'hint']) {
    assert.equal(metaErr(`x = input(14, ${bad}: "s")\nplot rsi(close, x)`), true, `${bad}: rejetée par l'infer (ma liste n'est pas un sous-ensemble)`);
  }
  // R-D : la direction « l'infer accepte X ∉ ma liste » — le MESSAGE d'erreur ÉNUMÈRE
  // l'allowlist (« attendu title/group/tooltip/inline ») : une 5e clé ajoutée côté infer
  // ferait diverger le message et casser ICI (l'oracle le plus fort sans export du scellé)
  const msg = analyze('x = input(14, zz: "s")\nplot rsi(close, x)').diagnostics.find((d) => /clé meta/.test(d.message))?.message ?? '';
  const advertised = /attendu ([a-z/]+)/.exec(msg)?.[1]?.split('/') ?? [];
  assert.deepStrictEqual([...advertised].sort(), [...META].sort(), 'l’allowlist ANNONCÉE par l’infer ≡ INPUT_META_KEYS');
});

// ── (c) pseudo-signature input ──────────────────────────────────────────────

test('P8(c) — signature input( : pseudo-signature synthétique, activeIndex clampé, jamais overflow', () => {
  const s0 = signatureAt(A, 'x = input(', 10);
  assert.equal(s0?.callee, 'input');
  assert.equal(s0?.params.length, 2);
  assert.equal(s0?.params[0].label, 'défaut');
  assert.equal(s0?.params[0].opt, false);
  assert.match(s0?.params[1].label ?? '', /lo\.\.hi.*title:/, 'le 2e paramètre annonce bornes + méta');
  assert.equal(s0?.activeIndex, 0);
  const s1 = signatureAt(A, 'x = input(14, ', 14);
  assert.equal(s1?.activeIndex, 1);
  const s3src = 'x = input(14, 2..100, title: "a", ';
  const s3 = signatureAt(A, s3src, s3src.length);
  assert.equal(s3?.activeIndex, 1, 'argIndex 3 → clampé au 2e paramètre (inputArg*)');
  assert.equal(s3?.overflow, false, 'jamais un overflow mensonger');
  // les autres signatures inchangées
  const e = signatureAt(A, 'x = ema(close, ', 15);
  assert.equal(e?.callee, 'ema');
  assert.ok((e?.params.length ?? 0) >= 2, 'les specs builtins vivent toujours');
});

// ── (d) params de def non instanciés ────────────────────────────────────────

test('P8(d) — les params du def ENGLOBANT complètent dans son corps, kind ⊤ honnête', () => {
  const src = 'def f(alpha, n) = alp';
  const a = analyze(src);
  const params = (s, p) => completionsAt(a, s, p)?.options.filter((o) => o.detail === '⊤ (param)').map((o) => o.label) ?? [];
  assert.deepStrictEqual(params(src, src.length), ['alpha', 'n'], 'dans le corps : les 2 params');
  assert.deepStrictEqual(params(src, 4), [], 'HORS corps (sur le nom du def) : rien');
  // def instancié : proposés aussi (l'ajout ne dépend pas de l'instanciation)
  const src2 = 'def g(width) = ema(close, width)\ny = g(9)\nplot y';
  const a2 = analyze(src2);
  const inBody = src2.indexOf('ema(close, width') + 'ema(close, w'.length;
  assert.ok(completionsAt(a2, src2, inBody)?.options.some((o) => o.label === 'width' && o.detail === '⊤ (param)'), 'def instancié : param proposé');
  // multi-defs : seuls les params du def CONTENANT
  const src3 = 'def h1(aa) = aa\ndef h2(bb) = b';
  const a3 = analyze(src3);
  const opts3 = completionsAt(a3, src3, src3.length)?.options.filter((o) => o.detail === '⊤ (param)').map((o) => o.label);
  assert.deepStrictEqual(opts3, ['bb'], 'jamais les params d’un AUTRE def');
  // bornes du corps : à body.from et body.to inclus
  const a4 = analyze('def k(zz) = zz + 1\nplot close');
  const bodyFrom = 'def k(zz) = '.length;
  assert.ok(completionsAt(a4, 'def k(zz) = zz + 1\nplot close', bodyFrom)?.options.some((o) => o.label === 'zz'), 'à body.from');
});

// ── (e) peinture clock-ref + PropPath ───────────────────────────────────────

const paints = (src, cls) => semanticMarks(analyze(src)).filter((m) => m.cls === cls).map((m) => src.slice(m.from, m.to));

test('P8(e) — clock : le NOM de la ref (@tf, @nue) est peint fxe-clock ; string/paren jamais', () => {
  assert.deepStrictEqual(paints('lower = sma(close, 9)@tf("4h")\nplot lower', 'fxe-clock'), ['@', 'tf'], 'ref à args');
  assert.deepStrictEqual(paints('h = close@w\nplot close', 'fxe-clock'), ['@', 'w'], 'ref NUE (même non liée — peinture AST)');
  assert.deepStrictEqual(paints('htf = ema(close, 50)@"1d"\nplot htf', 'fxe-clock'), ['@'], 'clock STRING : le @ seul');
  assert.deepStrictEqual(paints('p = close@(clockOf(x))\nplot close', 'fxe-clock'), ['@'], 'clock EXPR parenthésée : le @ seul');
});

test('P8(e) — PropPath : chaque segment de set/tween peint fxe-field, séquentiel, mot-clé immunisé', () => {
  assert.deepStrictEqual(paints('on hover -> set p.glow = 16', 'fxe-field'), ['p', 'glow'], 'set 2 segments');
  assert.deepStrictEqual(paints('on click -> set a.b.c = 2', 'fxe-field'), ['a', 'b', 'c'], 'set 3 segments, dans l’ordre');
  assert.deepStrictEqual(paints('on hover -> set set.x = 1', 'fxe-field'), ['set', 'x'], 'un segment nommé « set » ne re-matche pas le MOT-CLÉ');
  const tw = 'on click -> tween p.r 6->24 over 300ms';
  assert.deepStrictEqual(paints(tw, 'fxe-field'), ['p', 'r'], 'tween : path peint');
  // séquentiel : segments identiques p.p → deux spans DISJOINTS croissants
  const marks = semanticMarks(analyze('on hover -> set p.p = 1')).filter((m) => m.cls === 'fxe-field');
  assert.equal(marks.length, 2);
  assert.ok(marks[0].to <= marks[1].from, 'spans disjoints, ordre croissant');
});

test('P8(e) — métamorphique : paths générés 1..4 segments — chaque segment peint UNE fois, ordre croissant, borné au statement', () => {
  const segs = ['p', 'glow', 'x', 'r', 'alpha'];
  for (let n = 1; n <= 4; n++) {
    for (let rot = 0; rot < segs.length; rot++) {
      const path = Array.from({ length: n }, (_, i) => segs[(rot + i) % segs.length]);
      const src = `on hover -> set ${path.join('.')} = 1`;
      const a = analyze(src);
      if (a.diagnostics.some((d) => d.code === 'ErrParse')) continue;   // forme non grammaticale : hors loi
      const marks = semanticMarks(a).filter((m) => m.cls === 'fxe-field');
      assert.equal(marks.length, path.length, `${src} : ${path.length} segments peints`);
      for (let i = 0; i < marks.length; i++) {
        assert.equal(src.slice(marks[i].from, marks[i].to), path[i], `${src} : segment ${i} exact`);
        if (i > 0) assert.ok(marks[i].from >= marks[i - 1].to, `${src} : ordre croissant disjoint`);
        assert.ok(marks[i].to <= src.length, 'borné');
      }
    }
  }
});

test('P8(b) — R-B : les méta-clés n’apparaissent QUE en argument DIRECT de input (jamais dans paren/liste/interp imbriquées)', () => {
  const metas = (src) => completionsAt(A, src, src.length)?.options.filter((o) => o.label.endsWith(':')).map((o) => o.label) ?? [];
  assert.deepStrictEqual(metas('x = input(14, (a + '), [], 'paren de groupe : rien');
  assert.deepStrictEqual(metas('x = input(14, ['), [], 'liste : rien');
  assert.deepStrictEqual(metas('x = input(14, "vol {'), [], 'interpolation : rien');
  assert.deepStrictEqual(metas('x = input(14, max('), [], 'appel imbriqué : rien (le callee actif change)');
  assert.deepStrictEqual(metas('x = input(14, '), META.map((k) => `${k}:`), 'argument direct : les 4 (contrôle)');
  // et le champ direct lui-même : vrai au niveau de l'appel, faux sous un cadre non-call
  assert.equal(callContextAt('x = input(14, ', 14)?.direct, true);
  assert.equal(callContextAt('x = input(14, (a + ', 19)?.direct, false);
  // le cas noté par R-B en lacune : dotReceiver sur un param ⊤ — null honnête (UFCS vide)
  const aDef = analyze('def f(a) = a.');
  assert.equal(completionsAt(aDef, 'def f(a) = a.', 13), null, 'a. sur un param ⊤ : rien, honnête');
});
