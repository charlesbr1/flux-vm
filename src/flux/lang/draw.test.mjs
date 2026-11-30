// src/flux/lang/draw.test.mjs — P3-T2.a : IR ScenePlan + CLASSIFIEUR DE STRATES (draw.ts).
//
// MATRICES data-driven sur le classifieur, AVEC UN MOCK du Lower (hash-consing + const-fold
// miroir — le module draw se teste indépendamment de dag.ts, qui le branchera en T2.b).
// La LÉGALITÉ de langage (schémas de props, kinds, pare-feu) est couverte par
// canvas-infer.test.mjs — ici on teste le SPLIT (max-munch, feeds, strates), le taint de
// NIVEAU VALEUR (les pins « limite v1 » T1 flippent ici), le dé-roulage poly-plan, les
// re-comptes post-inline, l'encodage canonique (JCS ≡ pack) et le validateur de plan.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseFlux } from './parse.ts';
// EXCEPTION à la politique mock du fichier (V2-r2, HIGH A-r3 : la capacité repeat-trio
// était PROD-INATTEIGNABLE — l'infer la rejetait en bloc et TOUTE la batterie passait
// par scene() qui bypasse l'inférence) : les pins de REACHABILITY du V2 vérifient
// inferProgram-diags-vides sur les MÊMES srcs que les pins d'attache. Le corpus
// goldens reste un contrat de LOWERING (mock-kinds by design) ; la reachability prod
// se prouve ICI et à canvas-infer.test.
import { inferProgram } from './infer.ts';
import { lowerProgram } from './ast.ts';
import {
  SceneLowerer, encodeScenePlan, validateScenePlanShape, SCENE_PLAN_VER,
} from './draw.ts';
import { parsePathData, SCENE_PRIMS, planStrViolation, SCENE_GEN_SCHEMA, SCENE_FMT_SCHEMA, SCENE_GEN_NAMES, SCENE_FMT_NAMES } from './canvas.ts';
import { UNIT_SYMBOL_NAMES, showMeasUnits, MEAS_COMPOSITE_NAMES } from './units.ts';   // U-D1.d : le catalogue CLOS des symboles + les alias SI + le rendu (propriété exhaustive sur les strings de plan)
import { MAX_SCENE_OPS, MAX_SCENE_INSTANCES, SPAWN_POOL_CAP, PATH_CMDS_MAX, PATH_DATA_MAX_LEN, SCENE_GEN_ARGS_MAX, SCENE_VALUE_DEPTH_MAX, SCENE_CONST_ABS_MAX, SCENE_DUR_MS_MAX, SCENE_SPAN_BARS_MAX, SCENE_BAR_DX_MAX, SCENE_SCALE_CHAIN_MAX } from './limits.ts';
import { canonicalBytes } from '../pack/manifest.ts';
import { compileDrawProgram, materializeDrawScene, evalFmt } from '../display/draw-list.ts';
import { packScene } from '../display/scene-pack.ts';

// ── mock du Lower : hash-consing + const-fold structurels (miroir dag.ts) ───

const PRICEY = new Set(['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume']);
const COLOR_CALLS = new Set(['mix', 'rgb', 'rgba', 'hsl', 'hex', 'lighten', 'darken']);

/** kind best-effort du mock (draw ne lit que k === 'dim' | 'color') : un appel couleur →
 * color ; une expr touchant une source prix/volume → dim ; sinon undefined. */
function mockKind(e) {
  if (e && e.kind === 'Call' && e.callee.kind === 'Ident' && COLOR_CALLS.has(e.callee.name)) return { k: 'color' };
  let dim = false;
  const walk = (x) => {
    if (dim || x === null || typeof x !== 'object') return;
    if (x.kind === 'Ident' && PRICEY.has(x.name)) { dim = true; return; }
    for (const k of Object.keys(x)) {
      const v = x[k];
      if (Array.isArray(v)) { for (const it of v) walk(it); } else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(e);
  return dim ? { k: 'dim' } : undefined;
}

export class MockHooks {
  constructor(kindFn = mockKind) {
    this.keys = new Map(); // clé structurelle → id (hash-consing miroir)
    this.ops = [];
    this.consts = new Map(); // id → valeur si le nœud est resté const
    this.stmts = []; // lowerStmt(s) : {kind, envSnapshot}
    this.unsups = [];
    this.diags = [];
    this.kindFn = kindFn;
  }
  node(key, cv) {
    const got = this.keys.get(key);
    if (got !== undefined) return got;
    const id = this.ops.length;
    this.ops.push(key);
    this.keys.set(key, id);
    if (cv !== undefined) this.consts.set(id, cv);
    return id;
  }
  cst(v) { return this.node(`c|${Object.is(v, -0) ? '-0' : String(v)}`, v); }
  lowerExpr(e, env) {
    switch (e.kind) {
      case 'Number': return this.cst(e.value);
      case 'Pct': return this.cst(Number(e.raw.slice(0, -1)) / 100);
      case 'Px': return this.cst(Number(/^[+-]?\d+(?:\.\d+)?/.exec(e.raw)?.[0]));
      case 'Na': return this.cst(NaN);
      case 'Ident': {
        if (env.has(e.name)) return env.get(e.name);
        return this.node(`src|${e.name}`); // host ref / source (permissif — dag tranchera)
      }
      case 'Member': {
        if (e.receiver.kind === 'Ident' && !env.has(e.receiver.name)) return this.node(`src|${e.receiver.name}.${e.field}`);
        const r = this.lowerExpr(e.receiver, env);
        return r === null ? null : this.node(`proj|${r}|${e.field}`);
      }
      case 'Paren': {
        if (e.items.length === 1 && !e.items[0].rangeTo) return this.lowerExpr(e.items[0].value, env);
        this.unsups.push('paren multi'); return null;
      }
      case 'Neg': {
        const v = this.lowerExpr(e.operand, env);
        if (v === null) return null;
        const cv = this.consts.get(v);
        return cv !== undefined ? this.cst(-cv) : this.node(`neg|${v}`);
      }
      case 'Not': {
        const v = this.lowerExpr(e.operand, env);
        return v === null ? null : this.node(`not|${v}`);
      }
      case 'Binary': {
        const l = this.lowerExpr(e.lhs, env);
        const r = this.lowerExpr(e.rhs, env);
        if (l === null || r === null) return null;
        const cl = this.consts.get(l), cr = this.consts.get(r);
        if (cl !== undefined && cr !== undefined && ['+', '-', '*', '/', '%'].includes(e.op)) {
          const v = e.op === '+' ? cl + cr : e.op === '-' ? cl - cr : e.op === '*' ? cl * cr : e.op === '/' ? cl / cr : cl % cr;
          return this.cst(v);
        }
        return this.node(`bin|${e.op}|${l}|${r}`);
      }
      case 'Ternary': case 'If': {
        const c = this.lowerExpr(e.cond, env), t = this.lowerExpr(e.then, env), f = this.lowerExpr(e.else, env);
        return c === null || t === null || f === null ? null : this.node(`sel|${c}|${t}|${f}`);
      }
      case 'Index': {
        const r = this.lowerExpr(e.receiver, env), i = this.lowerExpr(e.index, env);
        return r === null || i === null ? null : this.node(`delay|${r}|${i}`);
      }
      case 'Clock': {
        const r = this.lowerExpr(e.receiver, env);
        return r === null ? null : this.node(`clock|${r}`);
      }
      case 'Call': {
        const callee = e.callee;
        const deps = [];
        if (callee.kind === 'Member') {
          const r = this.lowerExpr(callee.receiver, env);
          if (r === null) return null;
          deps.push(r);
        } else if (callee.kind !== 'Ident') { this.unsups.push('callee'); return null; }
        for (const a of e.args) {
          const v = this.lowerExpr(a.value, env);
          if (v === null) return null;
          deps.push(v);
        }
        const name = callee.kind === 'Ident' ? callee.name : callee.field;
        return this.node(`call|${name}|${deps.join(',')}`);
      }
      case 'List': this.unsups.push('vec hors tranche'); return null;
      case 'String': this.unsups.push('string dataflow'); return null;
      case 'Dur': case 'Span': case 'Rate': this.unsups.push('durée dataflow'); return null;
      case 'Scene': case 'TweenSig': this.unsups.push('valeur de présentation'); return null;
      default: this.unsups.push(`expr ${e.kind}`); return null;
    }
  }
  lowerStmt(s, env) {
    // miroir dag : un Bind ALIMENTE l'env de la rangée ; un sink d'analyse s'abaisse
    if (s.kind === 'Bind' && s.pat.tag === 'ident') {
      const id = this.lowerExpr(s.value, env);
      if (id !== null) env.set(s.pat.name, id);
      return;
    }
    const snapshot = new Map(env);
    if (s.kind === 'Plot') for (const x of s.exprs) this.lowerExpr(x, env);
    if (s.kind === 'Mark' || s.kind === 'Alert' || s.kind === 'Assert' || s.kind === 'ColorBars') this.lowerExpr(s.cond, env);
    this.stmts.push({ kind: s.kind, env: snapshot });
  }
  constNode(v, _at) { return this.cst(v); }
  constValueOf(id) { return this.consts.get(id); }
  kindAt(e) { return this.kindFn(e); }
  diag(code, _at, msg) { this.diags.push({ code, msg }); }
  unsup(_at, what) { this.unsups.push(what); }
}

const PRESENTATION = new Set(['Prim', 'Group', 'Repeat', 'For', 'On', 'Spawn', 'Tween', 'Set', 'Effect', 'Morph', 'Focus', 'Replay', 'UiElement']);
const SINKS = new Set(['Plot', 'Mark', 'Fill', 'ColorBars', 'Alert', 'Assert']);

/** pilote : parse réel → route les statements comme dag.ts le fera en T2.b. */
export function scene(src, kindFn) {
  const { tree, errors } = parseFlux(src);
  assert.deepEqual(errors, [], `parse errors:\n${src}`);
  const prog = lowerProgram(src, tree);
  const h = new MockHooks(kindFn);
  const sl = new SceneLowerer(h);
  const defs = new Map();
  for (const s of prog.stmts) if (s.kind === 'Def') defs.set(s.name, s);
  sl.setDefs(defs);
  const env = new Map();
  for (const s of prog.stmts) {
    if (s.kind === 'Def' || s.kind === 'TypeDecl' || s.kind === 'VariantDecl' || s.kind === 'RecordDecl' || s.kind === 'Import') continue;
    if (s.kind === 'Bind') { h.lowerStmt(s, env); continue; }
    if (SINKS.has(s.kind)) { h.lowerStmt(s, env); continue; }
    if (PRESENTATION.has(s.kind)) { sl.stmt(s, env); continue; }
  }
  const fin = sl.finish(prog);
  return { plan: fin.plan, feedDeps: fin.feedDeps, feedKinds: fin.feedKinds, h };
}

export const diagCodes = (h) => h.diags.map((d) => d.code);

// ── 1. encodage canonique : JCS ≡ pack (anti-dérive inter-couches) ──────────

test('draw T2 — encodage : JCS du plan ≡ canonicalBytes du pack, na = null, -0 = 0', () => {
  const { plan } = scene('dot { at: (bar.i, close), r: 4 }');
  const mine = encodeScenePlan(plan);
  const pack = new TextDecoder().decode(canonicalBytes(JSON.parse(mine)));
  assert.equal(mine, pack, 'la forme canonique du descripteur EST celle du pack');
  // version dans l'objet + clés triées (JCS)
  assert.ok(mine.includes(`"v":"${SCENE_PLAN_VER}"`));
  const keys = Object.keys(JSON.parse(mine));
  assert.deepEqual(keys.sort(), keys.length === 7 ? ['ambient', 'budgets', 'events', 'feeds', 'nodes', 'pools', 'v'] : keys.sort());
  // -0 → 0 (discipline JCS)
  assert.equal(encodeScenePlan({ ...plan, budgets: { ops: -0, instances: 0 } }).includes('"ops":0'), true);
  // non-fini : interdit (na voyage en const null)
  assert.throws(() => encodeScenePlan({ ...plan, budgets: { ops: NaN, instances: 0 } }));
});

// ── 2. scène statique : zéro feed, zéro octet d'analyse ─────────────────────

test('draw T2 — statique : consts/tokens/écran symbolique, ZÉRO colonne feed', () => {
  const { plan, h } = scene('square { at: (screen.cx, screen.cy), size: 12, fill: neutral }');
  assert.equal(plan.feeds, 0, 'aucune colonne — « zéro coût si la scène ne lit pas le Model »');
  assert.equal(plan.nodes.length, 1);
  const n = plan.nodes[0];
  assert.equal(n.t, 'square');
  assert.deepEqual(n.props.at, { p: 'coord', x: { p: 'screen', f: 'cx' }, y: { p: 'screen', f: 'cy' }, space: 'screen' });
  assert.deepEqual(n.props.size, { p: 'const', v: 12 });
  assert.deepEqual(n.props.fill, { p: 'token', t: 'neutral' });
  assert.deepEqual(diagCodes(h), []);
  assert.deepEqual(h.unsups, []);
});

// ── 3. max-munch : le sous-arbre ANALYSE maximal = UNE colonne ──────────────

test('draw T2 — max-munch : une expr d’analyse composée = UN feed (pas trois)', () => {
  const { plan, h } = scene('dot { at: (bar.i, ema(close, 20) - ema(close, 50)), r: 4 }');
  assert.equal(plan.feeds, 1, 'la soustraction ENTIÈRE est abaissée — le split est au-dessus');
  const at = plan.nodes[0].props.at;
  assert.deepEqual(at.x, { p: 'bar', dx: 0 }, 'bar.i en x = jamais une colonne');
  assert.deepEqual(at.y, { p: 'feed', col: 0 });
  assert.equal(at.space, 'data');
  // le mock a bien vu passer la forme composée (bin -) et pas deux feeds
  assert.ok(h.ops.some((k) => k.startsWith('bin|-|')));
});

test('draw T2 — dédup des feeds : même expr = même colonne (CSE par nœud)', () => {
  const { plan } = scene('dot { at: (bar.i, rsi(close, 14)) }\ncircle { at: (bar.i, rsi(close, 14)), r: 2 }');
  assert.equal(plan.feeds, 1, 'deux lecteurs, une colonne');
  assert.deepEqual(plan.nodes[0].props.at.y, plan.nodes[1].props.at.y);
});

test('draw T2 — offset chikou §203 : bar.i − 26 = {p:bar, dx:-26} (sans colonne)', () => {
  const { plan } = scene('dot { at: (bar.i - 26, close) }');
  assert.deepEqual(plan.nodes[0].props.at.x, { p: 'bar', dx: -26 });
  assert.equal(plan.feeds, 1); // close seul
});

// ── 4. formes mixtes (aurore) : mod-tree + couleur per-barre en feed ────────

test('draw T2 — aurore §15 : fill per-barre au backdrop ROUVERT (T6R.b b2, ruling B\') ; opacity strate b intacte', () => {
  // Histoire : la purge A r1 (T6-LANG) avait REFERMÉ ce fill en unsup NET (le paint du
  // backdrop s'évaluait à i=−1 — crash latent « col en contexte statique »). T6R.b b2
  // le ROUVRE : le packer résout la teinte au contexte LIVE (scene.lastBar, ruling B'
  // owner 2026-07-17 — stable au scroll). L'aurore revit : fill = colonne couleur
  // VIVANTE, zéro unsup, zéro diag.
  const { plan, h } = scene('backdrop { fill: mix(down, up, norm(ema(close, 50) - ema(close, 200))), opacity: 5% + 4% * noise() }');
  assert.deepEqual([h.unsups, diagCodes(h)], [[], []], 'plus AUCUN unsup — la position est rouverte');
  const n = plan.nodes[0];
  assert.deepEqual(n.props.fill, { p: 'feed', col: 0 }, 'le fill VIT : colonne couleur de l\'analyse (mix per-barre)');
  assert.equal(plan.feeds, 1, 'la colonne allouée est SERVIE (plus morte sous unsup)');
  assert.deepEqual(n.props.opacity, {
    p: 'mod', op: '+',
    a: { p: 'const', v: 0.05 },
    b: { p: 'mod', op: '*', a: { p: 'const', v: 0.04 }, b: { p: 'gen', g: 'noise', args: [] } },
  }, 'la strate b (const/gen, SANS feuille per-barre) inchangée');
});

test('draw T2 — spring garde son argument en feed (bord d’état §2.2)', () => {
  const { plan } = scene('circle { at: (spring(close)), glow: 16, trail: 24 }');
  const at = plan.nodes[0].props.at;
  assert.equal(at.x, null, 'comète : y seul, x = barre live');
  assert.deepEqual(at.y, { p: 'gen', g: 'spring', args: [{ p: 'feed', col: 0 }] });
  assert.equal(at.space, 'data', 'kind price de spring(close) → axe données (métadonnée d’ann)');
});

test('draw T2 — lerp/since à args DATA restent STRATE A (désucrés, dans l’oracle)', () => {
  // lerp(a, b, t) → a + (b − a)·t abaissé — AUCUN gen dans le descripteur
  const one = scene('dot { at: (bar.i, close), glow: norm(volume).lerp(2, 0.5) }');
  assert.equal(one.plan.feeds, 2, 'close + le lerp désucré');
  assert.deepEqual(one.plan.nodes[0].props.glow, { p: 'feed', col: 1 });
  assert.ok(one.h.ops.some((k) => k.startsWith('bin|+|')), 'l’arith du désucrage a été abaissée');
  assert.ok(!JSON.stringify(one.plan).includes('"g":"lerp"'), 'jamais un gen lerp quand tout est Model-pur');
  // since(sig) → barssince(sig) (kernel d’analyse)
  const two = scene('dot { at: (bar.i, close), opacity: since(close > open) }');
  assert.ok(two.h.ops.some((k) => k.startsWith('call|barssince|')), 'since = sucre de barssince');
  assert.ok(!JSON.stringify(two.plan).includes('"g":"since"'));
  // MAIS lerp à borne cosmétique reste un gen (il module du per-frame)
  const three = scene('dot { at: (bar.i, close), glow: lerp(2, 24, throb(0.4)) }');
  assert.ok(JSON.stringify(three.plan).includes('"g":"lerp"'), 'lerp cosmétique = descripteur');
  assert.ok(JSON.stringify(three.plan).includes('"g":"throb"'));
});

test('draw T2 — pick([…]) : éléments encodés, JAMAIS un vec abaissé', () => {
  // V0 (T7-frontière) : le pick de COULEURS ([up, down]) est refermé (args de gen
  // scalaires — le packer jetait sur le token) ; l'intention de CE pin — le listLit
  // s'encode élément par élément sans toucher le dataflow — vit sur le pick SCALAIRE.
  const { plan, h } = scene('dot { at: (bar.i, close), r: pick([3, 5, 8]) }');
  assert.deepEqual(plan.nodes[0].props.r, { p: 'gen', g: 'pick', args: [{ p: 'const', v: 3 }, { p: 'const', v: 5 }, { p: 'const', v: 8 }] });
  assert.deepEqual(h.unsups, [], 'le listLit n’a jamais touché le dataflow');
});

test('draw T2 — fmt.* : étiquette de valeur = descripteur épinglé + feed (zéro string au dataflow)', () => {
  // catalogue CLOS (T6 — ruling owner 2026-07-16) : le nom légal s'encode épinglé…
  const { plan, h } = scene('text { content: fmt.num(close, 2), at: (bar.i, high + 8px) }');
  assert.deepEqual(plan.nodes[0].props.content, { p: 'fmt', f: 'num', args: [{ p: 'feed', col: 0 }, { p: 'const', v: 2 }] });
  assert.deepEqual(plan.nodes[0].props.at.y, { p: 'anchor', base: { p: 'feed', col: 1 }, dxPx: 8 });
  assert.ok(!h.unsups.some((u) => u.includes('string')), 'fmt n’est pas parti au dataflow');
  // …et l'ex-« nom ouvert » (as-built T3.a : fmt.p2 voyageait tel quel) est une erreur de
  // LANGAGE — diag ErrArg, contenu na, l'arg n'alloue AUCUNE colonne (early-return)
  const closed = scene('text { content: fmt.p2(close), at: (bar.i, high + 8px) }');
  assert.deepEqual(diagCodes(closed.h), ['ErrArg'], 'fmt.p2 : format inconnu = diag');
  assert.match(closed.h.diags[0].msg, /fmt\.p2 : format inconnu/);
  assert.deepEqual(closed.plan.nodes[0].props.content, { p: 'const', v: null });
  assert.equal(closed.plan.feeds, 1, 'l’arg du fmt refusé n’a pas ouvert de colonne (seul high de l’ancre)');
});

// ── 5. ancres ±Npx : dxPx SIGNÉ consommé (CV-anchor-sign) ───────────────────

test('draw T2 — ancre composite : dxPx SIGNÉ dans le descripteur (±8px, x et y)', () => {
  const { plan } = scene('text "hi" { at: (bar.i, high + 8px) }\ntext "lo" { at: (bar.i, low - 8px) }\ndot { at: (screen.cx + 10px, screen.cy - 10px) }');
  assert.deepEqual(plan.nodes[0].props.at.y, { p: 'anchor', base: { p: 'feed', col: 0 }, dxPx: 8 });
  assert.deepEqual(plan.nodes[1].props.at.y, { p: 'anchor', base: { p: 'feed', col: 1 }, dxPx: -8 });
  assert.deepEqual(plan.nodes[2].props.at.x, { p: 'anchor', base: { p: 'screen', f: 'cx' }, dxPx: 10 });
  assert.deepEqual(plan.nodes[2].props.at.y, { p: 'anchor', base: { p: 'screen', f: 'cy' }, dxPx: -10 });
});

// ── 6. TAINT DE NIVEAU VALEUR (① — les 3 pins « limite v1 » de T1 flippent) ──

test('draw T2 — taint valeur : alias, route def, segment — TOUS rejetés post-inline', () => {
  // pin T1 #1 : alias du record
  const a = scene('group { s = screen\n dot { at: (s.w * 0.5, close) } }');
  assert.deepEqual(diagCodes(a.h), ['ErrDim'], 'alias : s.w * 0.5 EST de l’espace écran');
  // pin T1 #2 : route def
  const b = scene('def sw() = screen.w\ndot { at: (sw() * 0.5, close) }');
  assert.deepEqual(diagCodes(b.h), ['ErrDim'], 'def : le corps porte la provenance');
  // pin T1 #3 : extrémité de segment
  const c = scene('def sw() = screen.w\nline { at: (sw(), close) -> (bar.i, high) }');
  assert.deepEqual(diagCodes(c.h), ['ErrDim'], 'segment : même mécanisme en extrémité');
  // durcissements au-delà des pins : alias TRANSITIF + param de def
  const d = scene('group { s = screen\n t = s\n dot { at: (t.w, close) } }');
  assert.deepEqual(diagCodes(d.h), ['ErrDim'], 'alias transitif');
  const e = scene('def f(v) = v * 2\ndot { at: (f(screen.w), close) }');
  assert.deepEqual(diagCodes(e.h), ['ErrDim'], 'la provenance traverse un PARAMÈTRE');
  // purge A-F1 r15 : le garde de POINT dans les DEUX SENS — data-x/screen-y (le premier
  // disjoint, jamais éprouvé). ⚠ RECORD #8 (B16) : les témoins close-en-x ci-dessous sont
  // INFER-ILLÉGAUX (close en x = ErrDim toujours) — pins STRUCTURELS qui tuent les
  // mutants ; les témoins PRODUCTION-SHAPED (infer-clean, prouvés B16) suivent.
  const h2 = scene('dot { at: (close, screen.cy) }');
  assert.deepEqual(diagCodes(h2.h), ['ErrDim'], 'point : x donnée / y écran (structurel)');
  const h3 = scene('def sw() = screen.w\ndot { at: (close, sw()) }');
  assert.deepEqual(diagCodes(h3.h), ['ErrDim'], 'point : x donnée / y écran via def (structurel)');
  // témoins PRODUCTION (infer-clean vérifiés) : ratio data-classé en x, écran en y
  const h2p = scene('dot { at: (volume / volume * 100, screen.cy) }', (e) => (e?.kind === 'Binary' ? { k: 'dim' } : mockKind(e)));
  assert.deepEqual(diagCodes(h2p.h), ['ErrDim'], 'point production-shaped : x data / y écran');
  const h3p = scene('def sw() = screen.w\ndot { at: (volume / volume * 100, sw()) }', (e) => (e?.kind === 'Binary' ? { k: 'dim' } : mockKind(e)));
  assert.deepEqual(diagCodes(h3p.h), ['ErrDim'], 'point production-shaped via def');
  // INFO-1 B16 (frontière mock ÉPINGLÉE, patron color-const) : (bar.i, sw()) passe
  // l'inférence (limite v1 T1) — c'est le kindAt RÉEL de bar.i (barindex, dim) qui arme
  // le garde de draw en production ; sous kindFn forcé le mix se voit
  const bk = scene('def sw() = screen.w\ndot { at: (bar.i, sw()) }', (e) => (e?.kind === 'Member' && e.receiver?.name === 'bar' ? { k: 'dim' } : mockKind(e)));
  assert.deepEqual(diagCodes(bk.h), ['ErrDim'], '(bar.i, sw()) : rejeté avec le kindAt réel (mock-aveugle sans lui)');
  // INFO r15 fermé en cohérence : le FOLD d'espace (x non-neutre gagne)
  const h4 = scene('dot { at: (close, throb(0.4)) }');
  assert.deepEqual(diagCodes(h4.h), []);
  assert.equal(h4.plan.nodes[0].props.at.space, 'data', 'x data / y neutre ⇒ espace data');
  // négatifs : tout-écran = légal (le % de viewport idiomatique)
  const f = scene('group { s = screen\n dot { at: (s.w * 0.5, s.h * 0.5) } }');
  assert.deepEqual(diagCodes(f.h), [], 'tout-écran : aucun mélange');
  const g = scene('def sw() = screen.w\ndot { at: (sw() * 0.5, screen.h) }');
  assert.deepEqual(diagCodes(g.h), []);
  // anti-cascade : UN message par faute racine (le segment fautif au point ne re-signale pas)
  assert.equal(c.h.diags.length, 1);
});

// ── 6b. PURGES ROUND 1 (A-F1/A-F2/A-F3/A-F5 — repros du relecteur A, re-joués) ──

test('draw T2 — purge A-F1 : une liaison de BLOC canvas se SUBSTITUE au boundary (jamais perdue)', () => {
  // repro A : bind de group lu en coordonnée — la valeur ema(close,5) doit atteindre le Lower
  const a = scene('group { m = ema(close, 5)\n dot { at: (bar.i, m) } }');
  const closeId = a.h.keys.get('src|close');
  assert.ok(a.h.keys.has(`call|ema|${closeId},${a.h.keys.get('c|5')}`), 'ema(close,5) abaissée');
  assert.ok(!a.h.keys.has('src|m'), 'm n’est JAMAIS résolu comme host ref');
  assert.deepEqual(a.plan.nodes[1].props.at.y, { p: 'feed', col: 0 });
  // repro B : bind const dans une arith — le const 3 traverse (fold du Lower)
  const b = scene('group { k = 3\n dot { at: (bar.i, close + k) } }');
  assert.ok(b.h.keys.has(`bin|+|${b.h.keys.get('src|close')}|${b.h.keys.get('c|3')}`), 'close + 3 (substitué puis foldé)');
  assert.ok(!b.h.keys.has('src|k'));
  // repro C : bind dans une action d'on lu par set
  const c = scene('on click -> { g = ema(close, 9)\n set self.y = g }');
  assert.equal(c.plan.events[0].do[0].a, 'set');
  assert.deepEqual(c.plan.events[0].do[0].v, { p: 'feed', col: 0 });
  assert.ok(!c.h.keys.has('src|g'));
  // contrôle : le bind top-level passe par l'env du Lower (inchangé)
  const d = scene('m = ema(close, 5)\ndot { at: (bar.i, m) }');
  assert.deepEqual(d.plan.nodes[0].props.at.y, { p: 'feed', col: 0 });
  // bind de bloc SOUS repeat : substitution × rangées (PerInst si i-dépendant)
  const e = scene('repeat 2 as i { group { m = ema(close, 5 * (i + 1))\n dot { at: (bar.i, m) } } }');
  const y = e.plan.nodes[2].props.at.y;
  assert.equal(y.p, 'per');
  assert.deepEqual(y.vals, [{ p: 'feed', col: 0 }, { p: 'feed', col: 1 }]);
  // compte de repeat lu depuis une liaison de bloc (repeatCount préparé aussi)
  const f = scene('group { n = 3\n repeat n as i { dot { at: (bar.i, close) } } }');
  assert.equal(f.plan.nodes.find((nn) => nn.t === 'repeat').count, 3);
  // forme NON traversée porteuse d'un bind de bloc : unsup NET (jamais silencieux)
  const g = scene('group { m = ema(close, 5)\n dot { at: (bar.i, (let q = m in q)) } }');
  assert.ok(g.h.unsups.some((u) => u.includes('liaison de bloc')), JSON.stringify(g.h.unsups));
});

test('draw T2 — purge A-F2 : un def utilisateur MASQUE lerp/since (le desugar suit classify)', () => {
  // def since : le def gagne — jamais barssince
  const a = scene('def since(x) = x + 999\ndot { at: (bar.i, since(close)) }');
  assert.ok(!Array.from(a.h.keys.keys()).some((k) => k.startsWith('call|barssince|')), 'PAS de barssince');
  assert.ok(Array.from(a.h.keys.keys()).some((k) => k.startsWith('call|since|')), 'l’appel part au Lower (qui inline le def)');
  // def lerp : le def gagne — jamais l'arith désucrée
  const b = scene('def lerp(a, b, c) = a\ndot { at: (bar.i, lerp(close, open, high)) }');
  assert.ok(Array.from(b.h.keys.keys()).some((k) => k.startsWith('call|lerp|')), 'l’appel part au Lower');
  // barssince masqué : since NE se réécrit PAS (le kernel visé n'est plus adressable)
  const c = scene('def barssince(x) = x\ndot { at: (bar.i, close), opacity: since(close > open) }');
  assert.ok(!Array.from(c.h.keys.keys()).some((k) => k.startsWith('call|barssince|')), 'jamais routé vers le def barssince');
  // contrôle : sans def, le désucrage reste actif
  const d = scene('dot { at: (bar.i, close), opacity: since(close > open) }');
  assert.ok(Array.from(d.h.keys.keys()).some((k) => k.startsWith('call|barssince|')));
});

test('draw T2 — purge A-F3 : émetteur/événement/action IMBRIQUÉ sous group/repeat = hors tranche NET', () => {
  const a = scene('repeat 3 as i { spawn dot { at: (bar.i, close), life: 2s } }');
  assert.ok(a.h.unsups.some((u) => u.includes('émetteur imbriqué')), JSON.stringify(a.h.unsups));
  assert.equal(a.plan?.pools.length ?? 0, 0, 'aucun pool hissé à la racine');
  const b = scene('group { rotate: 45\n on click -> set self.glow = 4 }');
  assert.ok(b.h.unsups.some((u) => u.includes('événement imbriqué')));
  assert.equal(b.plan?.events.length ?? 0, 0);
  const c = scene('repeat 2 as i { tween self.opacity 0 -> 1 over 200ms }');
  assert.ok(c.h.unsups.some((u) => u.includes('tween imbriqué')));
  // contrôles : au niveau du script et sous on, tout reste légal
  const d = scene('spawn dot { at: (bar.i, close), life: 2s }\non click -> burst(3) ring { at: (bar.i, close) }');
  assert.deepEqual(d.h.unsups, []);
  assert.equal(d.plan.pools.length, 2);
});

test('draw T2 — purge A-F1 (round 2) : caps producteur ⇄ validateur PARTAGÉS (pick, profondeur)', () => {
  // pick > cap : limite de tranche PROPRE (unsup), jamais l'auto-check (réservé à l'impossible)
  // (éléments CONST depuis V0 — le pick de couleurs est refermé [args de gen scalaires],
  // l'intention de CE pin est le CAP partagé, pas la couleur)
  const over = scene(`dot { at: (bar.i, close), fill: pick([${Array.from({ length: SCENE_GEN_ARGS_MAX + 1 }, () => '7').join(', ')}]) }`);
  assert.deepEqual(diagCodes(over.h), [], 'JAMAIS un ErrTotal d’auto-check pour un programme légal');
  assert.ok(over.h.unsups.some((u) => u.includes('cap du descripteur')), JSON.stringify(over.h.unsups));
  // à la borne : passe et round-trip le validateur
  const at = scene(`dot { at: (bar.i, close), fill: pick([${Array.from({ length: SCENE_GEN_ARGS_MAX }, () => '7').join(', ')}]) }`);
  assert.deepEqual(at.h.unsups, []);
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(at.plan)), at.plan.feeds).ok, true);
  // profondeur : une arith d'écran de 40 étages = unsup propre ; 10 étages = OK
  const deep = scene(`dot { at: (${Array.from({ length: 40 }, () => 'screen.w').join(' + ')}, screen.h) }`);
  assert.deepEqual(diagCodes(deep.h), []);
  assert.ok(deep.h.unsups.some((u) => u.includes('trop profonde')), JSON.stringify(deep.h.unsups));
  const shallow = scene(`dot { at: (${Array.from({ length: 10 }, () => 'screen.w').join(' + ')}, screen.h) }`);
  assert.deepEqual(shallow.h.unsups, []);
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(shallow.plan)), shallow.plan.feeds).ok, true);
});

test('draw T2 — purge A-F1 (round 3) : les pairs INTERNES (sweep/tween imbriqués) comptent dans la profondeur', () => {
  const nest = (n) => Array.from({ length: n }).reduce((acc) => `sweep(${acc} -> 1, 2s)`, '0');
  // 17 imbrications légales (infer-clean) : limite de tranche PROPRE — JAMAIS l'auto-check
  const over = scene(`dot { at: (bar.i, close), opacity: ${nest(17)} }`);
  assert.deepEqual(diagCodes(over.h), [], 'jamais un ErrTotal d’auto-check pour un programme légal');
  assert.ok(over.h.unsups.some((u) => u.includes('trop profonde')), JSON.stringify(over.h.unsups));
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(over.plan)), over.plan.feeds).ok, true);
  // sous la borne : encode + round-trip (chaque sweep = 2 niveaux comptés : gen + pair)
  const under = scene(`dot { at: (bar.i, close), opacity: ${nest(6)} }`);
  assert.deepEqual(under.h.unsups, []);
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(under.plan)), under.plan.feeds).ok, true);
  // position PIRE-CAS : au fond d'une ancre d'extrémité de segment — même garantie
  const seg = scene(`line { at: (bar.i, ${nest(17)} + 8px) -> (bar.i, high) }`);
  assert.deepEqual(diagCodes(seg.h), []);
  assert.ok(seg.h.unsups.some((u) => u.includes('trop profonde')));
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(seg.plan)), seg.plan.feeds).ok, true);
  // pin du DÉCRÉMENT (M-A2 relecteur) : deux props sœurs profondes s'encodent TOUTES LES
  // DEUX (une fuite de pvDepth ferait rougir la seconde)
  const sib = scene(`dot { at: (bar.i, close), opacity: ${nest(10)}, glow: ${nest(10)} }`);
  assert.deepEqual(sib.h.unsups, [], 'pvDepth se restaure entre props sœurs');
  assert.equal(sib.plan.nodes[0].props.glow.p, 'gen');
});

test('draw T2 — pin A-F2 (round 2) : la substitution du RÉCEPTEUR Member (bind de bloc projeté)', () => {
  // st.st sur un bind de bloc : la projection s'abaisse, JAMAIS un feed fantôme src|st.st
  const a = scene('group { st = superTrend(10, 3)\n dot { at: (bar.i, st.st) } }');
  const stCall = Array.from(a.h.keys.keys()).find((k) => k.startsWith('call|superTrend|'));
  assert.ok(stCall, 'superTrend abaissée');
  assert.ok(a.h.keys.has(`proj|${a.h.keys.get(stCall)}|st`), 'la PROJECTION du champ traverse la substitution');
  assert.ok(!a.h.keys.has('src|st.st'), 'jamais un host ref fantôme');
  // pin STRUCTUREL de la marche TABLEAUX de refsBlockBind (source infer-illégal — draw reste
  // total ; le message « liaison de bloc » discrimine la détection via un champ-tableau)
  const b = scene('group { m = ema(close, 5)\n dot { at: (bar.i, [m, close]) } }');
  assert.ok(b.h.unsups.some((u) => u.includes('liaison de bloc')), JSON.stringify(b.h.unsups));
});

test('draw T2 — pins A-F5 + M-A : mix d’espaces au SEGMENT (2 sens) et espace neutre', () => {
  // segment screen→data via defs (les DEUX points internement cohérents — infer aveugle)
  const a = scene('def sw() = screen.w\ndef sh() = screen.h\nline { at: (sw(), sh()) -> (bar.i, close) }');
  assert.deepEqual(diagCodes(a.h), ['ErrDim'], 'segment écran -> donnée');
  const b = scene('def sw() = screen.w\ndef sh() = screen.h\nline { at: (bar.i, close) -> (sw(), sh()) }');
  assert.deepEqual(diagCodes(b.h), ['ErrDim'], 'segment donnée -> écran');
  // pin M-A : x neutre (générateur) + y écran = CLEAN, l'espace du point = écran
  const c = scene('dot { at: (sweep(0 -> 100, 2s), screen.cy) }');
  assert.deepEqual(diagCodes(c.h), []);
  assert.equal(c.plan.nodes[0].props.at.space, 'screen');
  // purge A-F1 r12 : la DIRECTION de la pair interne (a=from, b=to) est portée
  assert.deepEqual(c.plan.nodes[0].props.at.x, {
    p: 'gen', g: 'sweep',
    args: [{ p: 'pair', a: { p: 'const', v: 0 }, b: { p: 'const', v: 100 } }, { p: 'dur', ms: 2000 }],
  }, 'sweep 0 -> 100 : jamais 100 -> 0');
});

test('draw T2 — taint valeur : les formes NON ÉNUMÉRÉES ne blanchissent jamais (durcissement pré-revue)', () => {
  // let-in-expr : la feuille écran traverse la liaison
  const a = scene('dot { at: ((let s = screen.w in s), close) }');
  assert.deepEqual(diagCodes(a.h), ['ErrDim'], 'let ne blanchit pas une feuille écran');
  // ternaire / coalesce / index : bits en union à travers toute composition
  const b = scene('dot { at: (if close > open then screen.w else 0, close) }');
  assert.deepEqual(diagCodes(b.h), ['ErrDim'], 'branche de ternaire écran');
  const c = scene('dot { at: (screen.w ?? 0, close) }');
  assert.deepEqual(diagCodes(c.h), ['ErrDim'], 'coalesce écran');
  // sur-taint CONSERVATEUR consigné (fail-closed) : un let qui MASQUE un alias écran
  // sur-taint — au pire un ErrDim de trop sur l'idiome tordu, jamais une feuille blanchie
  const d = scene('group { s = screen\n dot { at: ((let s = 0 in s + bar.i), close) } }');
  assert.deepEqual(diagCodes(d.h), ['ErrDim'], 'limite v1 ÉPINGLÉE : sur-taint du masquage (conservateur)');
});

// ── 7. dé-roulage POLY-PLAN (repeat) ────────────────────────────────────────

test('draw T2 — ruban 8-EMA §15 : les plots du corps se DÉROULENT (binder ↦ const)', () => {
  const { plan, h } = scene('repeat 3 as i { plot ema(close, 8 * (i + 1)) }');
  assert.equal(plan, null, 'aucun canvas — le plan est vide, les sinks vivent au dag');
  assert.equal(h.stmts.filter((s) => s.kind === 'Plot').length, 3, '3 rangées = 3 plots');
  // les 3 instanciations sont distinctes (8, 16, 24) — le fold du Lower a résolu i
  const closeId = h.keys.get('src|close');
  for (const len of [8, 16, 24]) {
    assert.ok(h.keys.has(`call|ema|${closeId},${h.keys.get(`c|${len}`)}`), `ema(close, ${len}) instanciée`);
  }
});

test('draw T2 — repeat canvas : template 1 op × n instances, props i-dépendantes en PerInst', () => {
  const { plan } = scene('repeat 3 as i { dot { at: (bar.i, ema(close, 8 * (i + 1))), r: 2 } }');
  assert.equal(plan.nodes.length, 2, 'repeat + dot (template, jamais 3 dots)');
  assert.equal(plan.nodes[0].t, 'repeat');
  assert.equal(plan.nodes[0].count, 3);
  assert.equal(plan.nodes[1].parent, 0);
  const y = plan.nodes[1].props.at.y;
  assert.equal(y.p, 'per', 'i-dépendant ⇒ par-instance');
  assert.deepEqual(y.vals, [{ p: 'feed', col: 0 }, { p: 'feed', col: 1 }, { p: 'feed', col: 2 }]);
  assert.deepEqual(plan.nodes[1].props.r, { p: 'const', v: 2 }, 'i-indépendant ⇒ partagé');
  assert.equal(plan.budgets.instances, 3);
});

test('draw T2 — repeat canvas i-indépendant : une seule colonne (pas n copies)', () => {
  const { plan } = scene('repeat 4 as i { dot { at: (bar.i, close), r: 2 } }');
  assert.equal(plan.feeds, 1, 'close ne dépend pas de i — les 4 rangées fusionnent');
  assert.deepEqual(plan.nodes[1].props.at.y, { p: 'feed', col: 0 });
});

test('draw T2 — repeat imbriqué : produit row-major + CSE inter-rangées', () => {
  const { plan } = scene('repeat 2 as i { repeat 2 as j { dot { at: (bar.i, ema(close, (i + 1) * (j + 1) * 5)), r: 1 } } }');
  assert.equal(plan.nodes.length, 3, 'repeat + repeat + dot');
  const y = plan.nodes[2].props.at.y;
  assert.equal(y.p, 'per');
  // rangées (i,j) = (0,0) (0,1) (1,0) (1,1) → ema 5, 10, 10, 20 — les deux 10 PARTAGENT
  assert.equal(y.vals.length, 4, 'row-major : 4 rangées');
  assert.deepEqual(y.vals[1], y.vals[2], 'CSE : ema(close,10) des deux rangées = MÊME colonne');
  assert.equal(plan.feeds, 3, '4 rangées, 3 colonnes');
  assert.equal(plan.budgets.instances, 4);
});

test('draw T2 — repeat mixte : plots déroulés PAR RANGÉE, canvas en template, binds visibles', () => {
  const { plan, h } = scene('repeat 2 as i { x = ema(close, 10 * (i + 1))\n plot x\n dot { at: (bar.i, x), r: 1 } }');
  assert.equal(h.stmts.filter((s) => s.kind === 'Plot').length, 2, 'le bind par-rangée alimente le plot déroulé');
  // purge A-F5 r16 : le routage poly-plan — AUCUN statement CANVAS ne part à lowerStmt
  assert.ok(h.stmts.every((st) => !['Prim', 'Group', 'Repeat', 'For', 'On', 'Spawn', 'Tween', 'Set', 'Effect'].includes(st.kind)), 'les statements canvas restent au template');
  const y = plan.nodes[1].props.at.y;
  assert.equal(y.p, 'per', 'le bind i-dépendant rend la prop per-instance');
  assert.equal(plan.feeds, 2, 'ema(close,10) et ema(close,20) — partagées avec les plots (CSE)');
});

test('draw T2 — purge r17 : repeat 0 — zéro rangée, zéro template (garde porteuse)', () => {
  // repeat 0 est LÉGAL (inférence : « entier ≥ 0 ») — le garde « prodRows vide » est la
  // SEULE protection contre dataPV(ctx.rows[0] === undefined) ; mutant DR-repeat0-guard.
  const a = scene('repeat 0 as i { dot { at: (bar.i, close), r: 2 } }');
  assert.equal(a.plan, null, 'zéro instance et aucun autre prim — plan vide');
  assert.equal(a.h.diags.length + a.h.unsups.length, 0, 'dégénéré mais légal : ni diag ni unsup');
  const b = scene('dot { at: (bar.i, close), r: 1 }\nrepeat 0 as i { dot { at: (bar.i, close), r: 3 } }');
  assert.equal(b.plan.nodes.length, 1, 'passthrough : le dot hors repeat SEUL, aucun nœud repeat');
  assert.equal(b.plan.nodes[0].t, 'dot');
  assert.equal(b.plan.budgets.instances, 1);
  assert.equal(b.plan.feeds, 1, 'le corps mort n’ajoute aucune colonne');
});

// ── 8. événements, pools, ambient ───────────────────────────────────────────

test('draw T2 — feu d’artifice : cond = feed, burst = pool plafonné', () => {
  const { plan } = scene('on close > highest(close, 250)[1] -> burst(40) dot { at: (bar.i, close), life: 2s }');
  assert.equal(plan.events.length, 1);
  const ev = plan.events[0];
  assert.equal(ev.on.e, 'cond');
  assert.deepEqual(ev.on.on, { p: 'feed', col: 0 });
  assert.deepEqual(ev.do, [{ a: 'pool', pool: 0 }]);
  assert.deepEqual(plan.pools[0].mode, { m: 'burst', n: 40 });
  assert.equal(plan.pools[0].cap, SPAWN_POOL_CAP);
  const prim = plan.nodes[plan.pools[0].prim];
  assert.equal(prim.t, 'dot');
  assert.deepEqual(prim.props.life, { p: 'dur', ms: 2000 });
});

test('draw T2 — météo : émetteur AMBIENT à taux data-dépendant (mod de feed)', () => {
  const { plan } = scene('emit rate(norm(volume) * 40) dot { at: (bar.i, close), r: 2, life: 3s }');
  assert.equal(plan.ambient.length, 1);
  assert.deepEqual(plan.ambient[0], { a: 'pool', pool: 0 });
  const r = plan.pools[0].mode;
  assert.equal(r.m, 'rate');
  // la prim du pool encode d'abord (close = col 0) ; le taux norm(volume)·40 = UN feed
  assert.deepEqual(r.r, { p: 'feed', col: 1 }, 'norm(volume)·40 = UN feed (max-munch)');
});

test('draw T2 — purge A-F1/F2/F4 (round 10) : pins de VALEUR des surfaces cartographiées', () => {
  // key authorée (§4.6) : la VALEUR est portée (pas seulement key:null du golden)
  const k = scene('dot { at: (bar.i, close), key: 7 }');
  assert.deepEqual(k.plan.nodes[0].key, { p: 'const', v: 7 });
  // props de GROUP : valeurs portées (la galerie ne vérifiait que la structure)
  const g = scene('group { rotate: 45, opacity: 0.8, stagger\n  dot { at: (bar.i, close), r: 3 }\n}');
  assert.deepEqual(g.plan.nodes[0].props.rotate, { p: 'const', v: 45 });
  assert.deepEqual(g.plan.nodes[0].props.opacity, { p: 'const', v: 0.8 });
  assert.deepEqual(g.plan.nodes[0].props.stagger, { p: 'const', v: 1 }, 'drapeau nu = const 1');
  // effet à CIBLE non-nulle — T5.a (ruling cible) : v1 = la key STRING d'un nœud déclaré
  // (l'ancien porteur `self.glow` de r10 est devenu un diag de loi — matrice au test T5.a)
  const fx = scene('dot { at: (bar.i, close), key: "d1" }\non click -> shake "d1"');
  assert.deepEqual(fx.plan.events[0].do[0], { a: 'effect', fx: 'shake', target: { p: 'str', v: 'd1' }, props: {} });
  // encodeur blend (2ᵉ feuille — réfute le « unique » du message r9, record #5)
  const bl = scene('backdrop { fill: up, blend: add }');
  assert.deepEqual(bl.plan.nodes[0].props.blend, { p: 'token', t: 'add' });
  // action a:'nodes' — prim NUE et group sous on (la 5ᵉ variante, jamais pinée)
  const nd = scene('on click -> dot { at: (bar.i, close), r: 3 }');
  assert.deepEqual(nd.plan.events[0].do, [{ a: 'nodes', nodes: [0] }]);
  assert.equal(nd.plan.nodes[0].t, 'dot');
  const ng = scene('on click -> group { dot { at: (bar.i, close), r: 1 }\n triangle { at: (bar.i, close), r: 2 } }');
  assert.deepEqual(ng.plan.events[0].do, [{ a: 'nodes', nodes: [0] }]);
  assert.equal(ng.plan.nodes[0].t, 'group');
  assert.equal(ng.plan.nodes[1].parent, 0);
  assert.equal(ng.plan.nodes[2].parent, 0);
  // openDefPV : DÉFAUT de paramètre + receveur UFCS d'un def cosmétique
  const dd = scene('def g(x = 3) = throb(x)\ndot { at: (bar.i, close), glow: g() }');
  assert.deepEqual(dd.plan.nodes[0].props.glow, { p: 'gen', g: 'throb', args: [{ p: 'const', v: 3 }] });
  const du = scene('def bump(v, x) = throb(v)\ndot { at: (bar.i, close), glow: hover.bump(3) }');
  assert.deepEqual(du.plan.nodes[0].props.glow, { p: 'gen', g: 'throb', args: [{ p: 'gen', g: 'hover', args: [] }] });
  // coord y-NU (sans parens) : l'espace se calcule aussi (INFO r10)
  const ynu = scene('dot { at: close }');
  assert.equal(ynu.plan.nodes[0].props.at.space, 'data');
  // purge A-F1/F2/F3 (round 11, contre-cartographie) : les 3 encodeurs restants VALUE-pinés
  const lb = scene('dot { at: (chart.lastBar, close) }');
  assert.deepEqual(lb.plan.nodes[0].props.at.x, { p: 'lastBar' }, 'chart.lastBar = symbolique hôte');
  const il = scene('dot { at: (bar.i, close) } when bar.isLast');
  assert.deepEqual(il.plan.nodes[0].when, { p: 'gen', g: 'isLast', args: [] }, 'bar.isLast = gen hôte');
  const ng2 = scene('dot { at: (bar.i, close), opacity: -throb(0.4) }');
  assert.deepEqual(ng2.plan.nodes[0].props.opacity, { p: 'neg', a: { p: 'gen', g: 'throb', args: [{ p: 'const', v: 0.4 }] } }, 'le SIGNE du wrapper neg est porté');
  // INFO r11 : le booléen approx traverse l'ENCODAGE (le golden ne pinait aucun booléen)
  const ap = scene('on every(~ 500ms) -> pulse\ndot { at: (bar.i, close) }');
  assert.ok(encodeScenePlan(ap.plan).includes('"approx":true'), 'booléen JCS piné');
  // purge A-F1 r12 : la pair d'Arrow NU dans la descente (3ᵉ site interne)
  const ar = scene('dot { at: (bar.i, close), glow: throb(0.4) * (hover -> 1) }');
  assert.deepEqual(ar.plan.nodes[0].props.glow, {
    p: 'mod', op: '*',
    a: { p: 'gen', g: 'throb', args: [{ p: 'const', v: 0.4 }] },
    b: { p: 'pair', a: { p: 'gen', g: 'hover', args: [] }, b: { p: 'const', v: 1 } },
  }, 'la pair nue garde sa direction');
  // purge A-F2 r12 → V0 → T5.a : la SURFACE waveKind (le token orphelin de r12) est
  // désormais le RÉ-ENCODAGE gen-0-arg (ruling ④ — wave rouvert par le patron
  // tween-ease ; un ident HORS catalogue reste token ⇒ genGuard unsup, fail-closed).
  const wv = scene('dot { at: (bar.i, close), glow: wave(sin, 4, 2s) }');
  assert.deepEqual([wv.h.unsups, diagCodes(wv.h)], [[], []], 'wave servi (T5.a)');
  assert.deepEqual(wv.plan.nodes[0].props.glow, { p: 'gen', g: 'wave', args: [{ p: 'gen', g: 'sin', args: [] }, { p: 'const', v: 4 }, { p: 'dur', ms: 2000 }] }, 'waveKind ré-encodé (surface r12)');
  const wbad = scene('dot { at: (bar.i, close), glow: wave(cosine, 4, 2s) }');
  assert.equal(wbad.h.unsups.length, 1, 'waveKind hors catalogue = token conservé ⇒ unsup (fail-closed)');
  assert.match(wbad.h.unsups[0], /wave\(…\) : argument « token » non scalaire/);
  assert.deepEqual(wbad.plan.nodes[0].props.glow, { p: 'const', v: null }, 'refus = NA_PV');
  // INFO r12 : le tag color d'un CONST-FOLDÉ (frontière mock — kindFn forcé, le vrai dag
  // folde rgb(255,0,0) en const de kind color)
  const cc = scene('dot { at: (bar.i, close), fill: 2 + 3 }', (e) => (e?.kind === 'Binary' ? { k: 'color' } : mockKind(e)));
  assert.deepEqual(cc.plan.nodes[0].props.fill, { p: 'color', v: 5 }, 'const-foldé kind color = {p:color}, jamais {p:const}');
});

test('draw T2 — cadences + hôte + actions : every(1 bars), every(~500ms), click/tween, hover/set, drag/flash', () => {
  const { plan } = scene([
    'on every(1 bars) -> spawn ring { at: (bar.i, close), r: 6 -> 24, life: 900ms }',
    'on every(~ 500ms) -> pulse',
    'on click -> tween self.opacity 0.2 -> 1.0 over 300ms',
    'on hover -> set self.glow = 12',
    'on drag -> flash { color: up, over: 200ms }',
  ].join('\n'));
  assert.deepEqual(plan.events[0].on, { e: 'every', bars: 1, approx: false });
  assert.deepEqual(plan.events[0].do, [{ a: 'pool', pool: 0 }]);
  const ring = plan.nodes[plan.pools[0].prim];
  assert.deepEqual(ring.props.r, { p: 'pair', a: { p: 'const', v: 6 }, b: { p: 'const', v: 24 } });
  assert.deepEqual(plan.events[1].on, { e: 'every', ms: 500, approx: true });
  // purge A-F1 (round 4) : formes non-canoniques du LEXER — mêmes valeurs encodées
  const nc = scene('on every(1e3ms) -> pulse\non every(.5s) -> pulse\ndot { at: (bar.i, close), life: 5e-1s }');
  assert.deepEqual(nc.plan.events[0].on, { e: 'every', ms: 1000, approx: false }, '1e3ms = 1000ms (jamais un bars:1 fantôme)');
  assert.deepEqual(nc.plan.events[1].on, { e: 'every', ms: 500, approx: false }, '.5s = 500ms');
  assert.deepEqual(nc.plan.nodes[0].props.life, { p: 'dur', ms: 500 }, '5e-1s = 500ms (jamais droppée en na)');
  assert.deepEqual(nc.h.unsups, []);
  // purge B-F1 (round 5) : un littéral en DÉPASSEMENT f64 (finitude jugée sur le PRODUIT)
  // = unsup « illisible » PROPRE côté draw (défense — l'inférence rejette déjà), diags []
  const ov = scene('dot { at: (bar.i, close), life: 1E308s }');
  assert.deepEqual(diagCodes(ov.h), [], 'jamais l’auto-check');
  assert.ok(ov.h.unsups.some((u) => u.includes('illisible')), JSON.stringify(ov.h.unsups));
  // purge A-F1 (round 6) : Px = MÊME grammaire numérique que le lexer (l'exposant était
  // JETÉ : high + 1e3px encodait dxPx 1 — miscompile silencieux ; .5px → NaN → auto-check)
  const px = scene('dot { at: (bar.i, high + 1e3px) }\ndot { at: (bar.i, high + .5px) }\ndot { at: (bar.i, low - 2E-1px) }\ndot { at: (bar.i, close), r: 1e2px }\nsparkline close@"1d" { at: (screen.cx, screen.cy), w: 1e3px, h: 20 }');
  assert.deepEqual(px.h.unsups, []);
  assert.deepEqual(diagCodes(px.h), []);
  assert.equal(px.plan.nodes[0].props.at.y.dxPx, 1000, '1e3px = 1000 (jamais 1)');
  assert.equal(px.plan.nodes[1].props.at.y.dxPx, 0.5, '.5px = 0.5 (jamais NaN)');
  assert.equal(px.plan.nodes[2].props.at.y.dxPx, -0.2, '2E-1px signé = -0.2');
  assert.deepEqual(px.plan.nodes[3].props.r, { p: 'const', v: 100 }, 'r: 1e2px = 100');
  assert.deepEqual(px.plan.nodes[4].props.w, { p: 'const', v: 1000 }, 'w: 1e3px = 1000');
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(px.plan)), px.plan.feeds).ok, true);
  // dépassement : unsup PROPRE des deux routes (ancre + littéral nu), jamais l'auto-check
  const pxo = scene('dot { at: (bar.i, high + 1e309px) }\ndot { at: (bar.i, close), r: 1e400px }');
  assert.deepEqual(diagCodes(pxo.h), []);
  assert.ok(pxo.h.unsups.some((u) => u.includes('± Npx illisible')), JSON.stringify(pxo.h.unsups));
  assert.ok(pxo.h.unsups.some((u) => u.includes('littéral px illisible')));
  // INFO-1 (round 6) : cadence non-const = unsup SYMÉTRIQUE (jamais un bars:1 silencieux)
  const evnc = scene('on every(close) -> pulse');
  assert.ok(evnc.h.unsups.some((u) => u.includes('cadence non-const')), JSON.stringify(evnc.h.unsups));
  assert.deepEqual(plan.events[1].do, [{ a: 'effect', fx: 'pulse', target: null, props: {} }]);
  assert.deepEqual(plan.events[2].on, { e: 'host', name: 'click' });
  assert.deepEqual(plan.events[2].do, [{ a: 'tween', path: 'self.opacity', from: { p: 'const', v: 0.2 }, to: { p: 'const', v: 1 }, over: { p: 'dur', ms: 300 }, ease: null }]);
  assert.deepEqual(plan.events[3].do, [{ a: 'set', path: 'self.glow', v: { p: 'const', v: 12 } }]);
  assert.deepEqual(plan.events[4].do, [{ a: 'effect', fx: 'flash', target: null, props: { color: { p: 'token', t: 'up' }, over: { p: 'dur', ms: 200 } } }]);
});

test('draw T2 — when per-barre : la condition du marqueur est un feed', () => {
  const { plan } = scene('dot { at: (bar.i, high), r: 4, fill: up, glow: throb(0.4) } when volume > sma(volume, 20) * 2');
  const n = plan.nodes[0];
  assert.deepEqual(n.when, { p: 'feed', col: 1 });
  assert.deepEqual(n.props.glow, { p: 'gen', g: 'throb', args: [{ p: 'const', v: 0.4 }] });
});

// ── 9. re-comptes post-inline (②) ───────────────────────────────────────────

test('draw T2 — purge A-F1 (round 9) : la contribution des POOLS au re-compte ② est ÉPINGLÉE', () => {
  // 1 pool : instances = SPAWN_POOL_CAP exactement (la prim compte 1, le pool cap−1) ;
  // ops = nœuds + émetteurs — l'autorité du budget (§3.2.7) se pinne à la VALEUR
  const one = scene('emit rate(12) dot { at: (bar.i, close), r: 2, life: 3s }');
  assert.equal(one.plan.budgets.instances, SPAWN_POOL_CAP, '1 pool = le plafond, ni ±1');
  assert.equal(one.plan.budgets.ops, one.plan.nodes.length + one.plan.pools.length, 'ops = nœuds + émetteurs');
  // 3 pools (ambient + 2 sous on) : k × plafond, cohérent avec le pré-inline canvas.ts
  const three = scene([
    'spawn dot { at: (bar.i, close), life: 2s }',
    'on click -> burst(3) ring { at: (bar.i, close), life: 1s }',
    'on close > open -> spawn square { at: (bar.i, close), life: 5 bars }',
  ].join('\n'));
  assert.equal(three.plan.pools.length, 3);
  assert.equal(three.plan.budgets.instances, 3 * SPAWN_POOL_CAP, '3 pools = 3 × plafond');
  assert.equal(three.plan.budgets.ops, three.plan.nodes.length + 3);
});

test('draw T2 — purge A-F2 (round 9) : easePV épinglé (token nu + courbe à args const, signe compris)', () => {
  const { plan, h } = scene('dot { at: (bar.i, close), glow: tween(0 -> 100, 300ms, linear) }\ndot { at: (bar.i, close), opacity: tween(0 -> 1, 200ms, cubicBezier(.1, -.5, .3, 1)) }');
  assert.deepEqual(diagCodes(h), []);
  const g = plan.nodes[0].props.glow;
  assert.equal(g.p, 'gen');
  assert.equal(g.g, 'tween');
  // V0 (T7-frontière) : l'ease NUE d'un tween-PROP se ré-encode en gen 0-arg (le token
  // jetait au pack — contexte scalaire des args de gen ; même patron que la forme
  // appliquée outBack(1.7), T5 lit le NOM du gen). L'ease d'ACTION garde son token.
  assert.deepEqual(g.args[2], { p: 'gen', g: 'linear', args: [] }, 'ease nommée = gen 0-arg (V0)');
  // purge A-F1 r12 : direction de la pair du tween-générateur
  assert.deepEqual(g.args[0], { p: 'pair', a: { p: 'const', v: 0 }, b: { p: 'const', v: 100 } });
  // 2ᵉ nom NU du catalogue — le NOM est porteur (un mutant qui force 'linear' ne peut
  // pas survivre à ce pin)
  const two = scene('dot { at: (bar.i, close), glow: tween(0 -> 1, 100ms, inOutCubic) }');
  assert.deepEqual(two.plan.nodes[0].props.glow.args[2], { p: 'gen', g: 'inOutCubic', args: [] });
  const o = plan.nodes[1].props.opacity;
  assert.deepEqual(o.args[2], {
    p: 'gen', g: 'cubicBezier',
    args: [{ p: 'const', v: 0.1 }, { p: 'const', v: -0.5 }, { p: 'const', v: 0.3 }, { p: 'const', v: 1 }],
  }, 'courbe appliquée = gen à args const, NÉGATIF compris');
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(plan)), plan.feeds).ok, true);
});

test('draw T2 — passe Fable (pré-r14) : every-nu, spawn-nu, over-bars, trio ambient, fuel', () => {
  // every(3) NOMBRE NU : la valeur bars traverse le chemin nombre-nu (≠ chemin span piné)
  const f = scene('on every(3) -> pulse\ndot { at: (bar.i, close) }');
  assert.deepEqual(f.plan.events[0].on, { e: 'every', bars: 3, approx: false });
  // spawn NU : le mode exact {m:'spawn'} (burst et rate étaient pinés, pas le nu)
  const g = scene('spawn dot { at: (bar.i, close), life: 200 bars }');
  assert.deepEqual(g.plan.pools[0].mode, { m: 'spawn' });
  assert.deepEqual(g.plan.nodes[0].props.life, { p: 'span', bars: 200 });
  // over d'un tween d'action en BARRES (le chemin ms était piné, pas le span)
  const h = scene('on click -> tween self.opacity 0 -> 1 over 10 bars');
  assert.deepEqual(h.plan.events[0].do[0].over, { p: 'span', bars: 10 });
  // trio AMBIENT tween/set/effect top-level (seul l'ambient-pool était piné) — une scène
  // ambient-SEULE rend un plan non-null (la condition de finish inclut ambient)
  const i = scene('tween self.opacity 0 -> 1 over 300ms\nset self.glow = 4\nflash { color: up, over: 100ms }');
  assert.deepEqual(i.plan.ambient, [
    { a: 'tween', path: 'self.opacity', from: { p: 'const', v: 0 }, to: { p: 'const', v: 1 }, over: { p: 'dur', ms: 300 }, ease: null },
    { a: 'set', path: 'self.glow', v: { p: 'const', v: 4 } },
    { a: 'effect', fx: 'flash', target: null, props: { color: { p: 'token', t: 'up' }, over: { p: 'dur', ms: 100 } } },
  ]);
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(i.plan)), i.plan.feeds).ok, true);
  // FUEL : un def-exponentiel infer-CLEAN (nz-fan 2^16, vérifié infer []) épuise le budget
  // d'expansion du classifieur → ErrTotal PROPRE + plan null (jamais un plan mal-tainté)
  const defs = Array.from({ length: 17 }, (_, k) => k === 0 ? 'def b0(x) = nz(ema(x, 2), ema(x, 3))' : `def b${k}(x) = b${k - 1}(b${k - 1}(x))`).join('\n');
  const l = scene(`${defs}\ndot { at: (bar.i, b16(close)) }`);
  assert.deepEqual(diagCodes(l.h), ['ErrTotal'], 'budget d’expansion épuisé = ErrTotal net');
  assert.equal(l.plan, null);
  // purge A-F1 r13 : le 4ᵉ site de direction de pair — le SEGMENT de coordPV (les 4
  // segments existants étaient tous des cas taint/profondeur, NA avant la pair) :
  // un segment PROPRE porte ses extrémités DANS L'ORDRE from -> to
  const seg = scene('line { at: (bar.i - 5, low) -> (bar.i, high), width: 1 }');
  assert.deepEqual(diagCodes(seg.h), []);
  assert.deepEqual(seg.plan.nodes[0].props.at, {
    p: 'pair',
    a: { p: 'coord', x: { p: 'bar', dx: -5 }, y: { p: 'feed', col: 0 }, space: 'data' },
    b: { p: 'coord', x: { p: 'bar', dx: 0 }, y: { p: 'feed', col: 1 }, space: 'data' },
  }, 'segment : from -> to, jamais inversé');
});

test('draw T2 — purge r16 : diagonale lerp/since, ops de mod, feuilles classifieur, poly-plan', () => {
  // A-F1 — la DIAGONALE manquante : lerp en IDENT (infer-clean), since en MEMBER via life
  const li = scene('dot { at: (bar.i, close), glow: lerp(norm(close), norm(open), 0.5) }');
  assert.ok(!JSON.stringify(li.plan).includes('"g":"lerp"'), 'lerp-Ident Model-pur DÉSUCRÉ (jamais un gen)');
  assert.deepEqual(li.plan.nodes[0].props.glow.p, 'feed');
  const sm = scene('sig = close > open\nspawn dot { at: (bar.i, close), life: sig.since() }');
  assert.ok(!JSON.stringify(sm.plan).includes('"g":"since"'), 'since-Member = sucre de barssince');
  assert.ok(Array.from(sm.h.keys.keys()).some((k) => k.startsWith('call|barssince|')));
  // A-F1 — gardes bind-shadow (STRUCTURELS : l'inférence rejette ces sources [ErrArg],
  // les gardes sc.get de prepData sont la défense de COHÉRENCE classify⇄desugar — pinés
  // sur la forme draw : l'appel masqué part au Lower TEL QUEL, jamais désucré)
  const bl = scene('group { lerp = 4\n dot { at: (bar.i, close), glow: lerp(norm(close), norm(open), 0.5) } }');
  assert.ok(!Array.from(bl.h.keys.keys()).some((k) => k.startsWith('bin|+|')), 'lerp MASQUÉ par bind : jamais désucré');
  const bs = scene('group { since = 4\n dot { at: (bar.i, close), life: since(close > open) } }');
  assert.ok(!Array.from(bs.h.keys.keys()).some((k) => k.startsWith('call|barssince|')), 'since MASQUÉ : jamais réécrit');
  // A-F2 — les 3 ops de mod jamais mordus + le peephole bar.i + k
  const m1 = scene('dot { at: (bar.i, close), opacity: 1 - throb(0.4) }');
  assert.deepEqual(m1.plan.nodes[0].props.opacity, { p: 'mod', op: '-', a: { p: 'const', v: 1 }, b: { p: 'gen', g: 'throb', args: [{ p: 'const', v: 0.4 }] } });
  const m2 = scene('dot { at: (bar.i, close), opacity: throb(0.4) / 2 }');
  assert.equal(m2.plan.nodes[0].props.opacity.op, '/');
  const m3 = scene('dot { at: (bar.i, close), opacity: throb(0.4) % 2 }');
  assert.equal(m3.plan.nodes[0].props.opacity.op, '%');
  assert.deepEqual(m1.h.unsups, []);
  const bp = scene('dot { at: (bar.i + 3, close) }');
  assert.deepEqual(bp.plan.nodes[0].props.at.x, { p: 'bar', dx: 3 }, 'bar.i + k : jamais une colonne');
  // A-F3 — feuilles de présentation au CLASSIFIEUR (pas seulement au peephole/encodage)
  const lb2 = scene('dot { at: (chart.lastBar - 26, close) }');
  assert.deepEqual(lb2.plan.nodes[0].props.at.x, { p: 'mod', op: '-', a: { p: 'lastBar' }, b: { p: 'const', v: 26 } }, 'lastBar HORS peephole = classifié cos, jamais un feed fantôme');
  assert.equal(lb2.plan.feeds, 1, 'close seul — pas de colonne src|chart.lastBar');
  const sn = scene('dot { at: (bar.i, close), glow: self }');
  assert.ok(!sn.h.keys.has('src|self'), 'self NU jamais au dataflow (structurel — infer rejette la source)');
  assert.deepEqual(sn.plan.nodes[0].props.glow, { p: 'const', v: null });
});

test('draw T2 — budgets recomptés sur le plan CONSTRUIT (ops, instances)', () => {
  const many = Array.from({ length: MAX_SCENE_OPS + 1 }, (_, k) => `dot { at: (bar.i, close), r: ${k} }`).join('\n');
  const over = scene(many);
  assert.equal(over.plan, null);
  assert.deepEqual(diagCodes(over.h), ['ErrSceneBudget']);
  const inst = scene(`repeat ${MAX_SCENE_INSTANCES + 1} as i { dot { at: (bar.i, close) } }`);
  assert.equal(inst.plan, null);
  assert.deepEqual(diagCodes(inst.h), ['ErrSceneBudget']);
  const okPlan = scene(`repeat ${MAX_SCENE_INSTANCES} as i { dot { at: (bar.i, close) } }`);
  assert.equal(okPlan.plan.budgets.instances, MAX_SCENE_INSTANCES, 'à la borne : passe');
});

// ── 10. tranche v1 propre (unsupported, jamais un diagnostic) ────────────────

test('draw T2 — hors tranche v1 : for-canvas, morph/focus/replay, vue, masquage de bind', () => {
  const a = scene('for u in [1, 2, 3] { dot { at: (bar.i, close), r: u } }');
  assert.equal(a.plan, null);
  assert.ok(a.h.unsups.some((u) => u.includes('for-canvas')));
  assert.deepEqual(diagCodes(a.h), [], 'limite MOTEUR — jamais un diagnostic de langage');
  const b = scene('morph chart over 500ms');
  assert.ok(b.h.unsups.some((u) => u.includes('morph')));
  const c = scene('x = ema(close, 5)\ngroup { x = 4\n dot { at: (bar.i, close), r: x } }');
  assert.ok(c.h.unsups.some((u) => u.includes('masque')), 'bind local qui masque un bind d’analyse = hors tranche NET');
});

// ── 11. poly n: / path d: (T2/A0 — owner GO, prêts pour T6) ─────────────────

test('draw T2 — poly n: et path d: : géométrie PARSÉE au plan (jamais la string)', () => {
  const { plan } = scene('poly { at: (bar.i, close), n: 6, r: 8 }\npath { at: (screen.cx, screen.cy), d: "M 0 0 L 10 5 Q 4 4 8 8 C 1 2 3 4 5 6 Z" }');
  assert.deepEqual(plan.nodes[0].props.n, { p: 'const', v: 6 });
  const d = plan.nodes[1].props.d;
  assert.equal(d.p, 'path');
  assert.deepEqual(d.cmds, [
    { c: 'M', xs: [0, 0] }, { c: 'L', xs: [10, 5] }, { c: 'Q', xs: [4, 4, 8, 8] },
    { c: 'C', xs: [1, 2, 3, 4, 5, 6] }, { c: 'Z', xs: [] },
  ]);
  assert.ok(!encodeScenePlan(plan).includes('M 0 0'), 'la string d’auteur ne franchit JAMAIS le plan');
});

test('draw T2 — parsePathData : sous-ensemble CLOS (matrice hostile)', () => {
  assert.deepEqual(parsePathData('M 0 0 Z'), { cmds: [{ c: 'M', xs: [0, 0] }, { c: 'Z', xs: [] }] });
  assert.deepEqual(parsePathData('M0,0L1.5,-2.5'), { cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [1.5, -2.5] }] });
  assert.ok('error' in parsePathData(''), 'vide');
  assert.ok('error' in parsePathData('L 0 0'), 'ne commence pas par M');
  assert.ok('error' in parsePathData('M 0 0 l 1 1'), 'minuscule (relatif) hors sous-ensemble');
  assert.ok('error' in parsePathData('M 0 0 A 1 1 0 0 0 5 5'), 'arc hors sous-ensemble');
  assert.ok('error' in parsePathData('M 0 0 L 1'), 'arité');
  assert.ok('error' in parsePathData('M 0 0 L 1e3 0'), 'exposant interdit (forme close)');
  assert.ok('error' in parsePathData('M 0 0 L Infinity 0'), 'non-nombre');
  assert.ok('error' in parsePathData('M 0 0; alert(1)'), 'injection : caractère hors forme');
  assert.ok('error' in parsePathData('M ' + '0 0 L '.repeat(PATH_CMDS_MAX + 2) + '0 0'), 'cap commandes');
  assert.ok('error' in parsePathData('M 0 0 ' + ' '.repeat(PATH_DATA_MAX_LEN) + 'Z'), 'cap longueur (refus tôt)');
});

// ── 12. validateScenePlanShape : schéma CLOS (frontière non fiable) ─────────

test('draw T2 — validateur : round-trip OK + matrice de forges rejetées', () => {
  const { plan } = scene('on close > open -> burst(3) dot { at: (bar.i, close), life: 2 bars }\ndot { at: (bar.i, close), key: 7 } when close > open');
  const rt = validateScenePlanShape(JSON.parse(encodeScenePlan(plan)), plan.feeds);
  assert.equal(rt.ok, true, JSON.stringify(rt));

  const forge = (mut) => {
    const x = JSON.parse(encodeScenePlan(plan));
    mut(x);
    return validateScenePlanShape(x, plan.feeds);
  };
  const cases = [
    ['clé racine inconnue', (x) => { x.evil = 1; }],
    ['version', (x) => { x.v = 'scene-plan-v0'; }],
    ['feeds ≠ colonnes', (x) => { x.feeds += 1; }],
    ['budget ops hors cap', (x) => { x.budgets.ops = MAX_SCENE_OPS + 1; }],
    ['tag hors set', (x) => { x.nodes[0].t = 'dott'; }],
    ['parent en avant', (x) => { x.nodes[0].parent = 5; }],
    ['clé de nœud inconnue', (x) => { x.nodes[0].zz = 1; }],
    ['pv tag inconnu', (x) => { x.nodes[0].props.at = { p: 'evil' }; }],
    ['feed col hors bornes', (x) => { x.nodes[0].props.at = { p: 'feed', col: 99 }; }],
    ['mod op inconnu', (x) => { x.nodes[0].props.at = { p: 'mod', op: '**', a: { p: 'const', v: 1 }, b: { p: 'const', v: 2 } }; }],
    ['per vide', (x) => { x.nodes[0].props.r = { p: 'per', vals: [] }; }],
    ['path arité', (x) => { x.nodes[0].props.d = { p: 'path', cmds: [{ c: 'M', xs: [0] }] }; }],
    ['path commande', (x) => { x.nodes[0].props.d = { p: 'path', cmds: [{ c: 'A', xs: [] }] }; }],
    ['pool cap forgé', (x) => { x.pools[0].cap = 9999; }],
    ['pool burst hors cap', (x) => { x.pools[0].mode = { m: 'burst', n: SPAWN_POOL_CAP + 1 }; }],
    ['pool prim hors bornes', (x) => { x.pools[0].prim = 99; }],
    ['event every bars ET ms', (x) => { x.events[0].on = { e: 'every', bars: 1, ms: 100, approx: false }; }],
    ['event every quantité nulle', (x) => { x.events[0].on = { e: 'every', ms: 0, approx: false }; }], // pin M-A4 r3
    ['event every quantité négative', (x) => { x.events[0].on = { e: 'every', bars: -1, approx: false }; }],
    ['event every bars fractionnaire', (x) => { x.events[0].on = { e: 'every', bars: 2.5, approx: false }; }], // purge A-F1 r5
    ['self-parent (cycle 1-nœud)', (x) => { x.nodes[0].parent = 0; }], // purge A-F2 r6
    // purge A-F2 r15 : count = le SEUL champ à cap jamais forgé
    ['count au-delà du cap', (x) => { x.nodes[0].count = MAX_SCENE_INSTANCES + 1; }],
    // purge A-F4 r16 : une forge PAR DISJOINT (pas par ligne) — les conjoints jamais mordus
    ['budget ops négatif', (x) => { x.budgets.ops = -1; }],
    ['budget instances négatif', (x) => { x.budgets.instances = -1; }],
    ['budget instances au-delà du cap', (x) => { x.budgets.instances = MAX_SCENE_INSTANCES + 1; }],
    ['color fractionnaire', (x) => { x.nodes[0].props.fill = { p: 'color', v: 1.5 }; }],
    ['dur négative', (x) => { x.nodes[0].props.life = { p: 'dur', ms: -1 }; }],
    ['span négatif', (x) => { x.nodes[0].props.life = { p: 'span', bars: -1 }; }],
    ['feed col négative', (x) => { x.nodes[0].props.r = { p: 'feed', col: -1 }; }],
    ['per au-delà du cap', (x) => { x.nodes[0].props.r = { p: 'per', vals: Array.from({ length: MAX_SCENE_INSTANCES + 1 }, () => ({ p: 'const', v: 1 })) }; }],
    ['parent sous -1', (x) => { x.nodes[0].parent = -3; }],
    ['clé surnuméraire dans une VALEUR', (x) => { x.nodes[0].props.r = { p: 'const', v: 1, zz: 2 }; }],
    ['burst fractionnaire', (x) => { x.pools[0].mode = { m: 'burst', n: 2.5 }; }],
    ['path au-delà du cap de commandes', (x) => { x.nodes[0].props.d = { p: 'path', cmds: Array.from({ length: PATH_CMDS_MAX + 1 }, () => ({ c: 'Z', xs: [] })) }; }],
    ['pool prim négatif', (x) => { x.pools[0].prim = -1; }],
    ['action nodes négatif', (x) => { x.events[0].do = [{ a: 'nodes', nodes: [-1] }]; }],
    ['every quantité non-num', (x) => { x.events[0].on = { e: 'every', ms: 'x', approx: false }; }],
    ['approx non-booléen', (x) => { x.events[0].on = { e: 'every', ms: 100, approx: 1 }; }],
    ['count négatif', (x) => { x.nodes[0].count = -5; }],
    ['count fractionnaire', (x) => { x.nodes[0].count = 2.5; }],
    // purge A-F3 r10 : une forge PAR branche structurelle du schéma clos
    ['gen args au-delà du cap', (x) => { x.nodes[0].props.r = { p: 'gen', g: 'x', args: Array.from({ length: 9 }, () => ({ p: 'const', v: 1 })) }; }],
    ['tween path non-string', (x) => { x.events[0].do = [{ a: 'tween', path: 5, from: { p: 'const', v: 0 }, to: { p: 'const', v: 1 }, over: null, ease: null }]; }],
    ['effect fx non-string', (x) => { x.events[0].do = [{ a: 'effect', fx: 5, target: null, props: {} }]; }],
    ['effect target difforme', (x) => { x.events[0].do = [{ a: 'effect', fx: 'flash', target: { p: 'evil' }, props: {} }]; }],
    ['set clé inconnue', (x) => { x.events[0].do = [{ a: 'set', path: 'self.x', v: { p: 'const', v: 1 }, zz: 1 }]; }],
    // purge A-F2 r10 : à la borne EXACTE (v === nodes.length — un off-by-one > ne mord que là)
    ['action nodes hors bornes (frontière exacte)', (x) => { x.events[0].do = [{ a: 'nodes', nodes: [x.nodes.length] }]; }],
    ['action inconnue', (x) => { x.events[0].do = [{ a: 'evil' }]; }],
    ['action pool hors bornes', (x) => { x.events[0].do = [{ a: 'pool', pool: 42 }]; }],
    ['const non fini', (x) => { x.nodes[0].props.r = { p: 'const', v: 'NaN' }; }],
    ['color hors u32', (x) => { x.nodes[0].props.fill = { p: 'color', v: -1 }; }],
    ['profondeur de valeur', (x) => { let v = { p: 'const', v: 1 }; for (let i = 0; i < 40; i++) v = { p: 'neg', a: v }; x.nodes[0].props.r = v; }],
    // purge A-F4 : budgets ENTIERS
    ['budget ops non entier', (x) => { x.budgets.ops = 1.5; }],
    ['budget instances non entier', (x) => { x.budgets.instances = 3.7; }],
    // resserrage INFO-2 : imbrications jamais produites (invariants producteur)
    ['per dans un per', (x) => { x.nodes[0].props.r = { p: 'per', vals: [{ p: 'per', vals: [{ p: 'const', v: 1 }] }] }; }],
    ['ancre dans une ancre', (x) => { x.nodes[0].props.at = { p: 'coord', x: null, y: { p: 'anchor', base: { p: 'anchor', base: { p: 'const', v: 1 }, dxPx: 2 }, dxPx: 3 }, space: 'data' }; }],
    ['coord hors position de prop', (x) => { x.nodes[0].props.r = { p: 'mod', op: '+', a: { p: 'coord', x: null, y: { p: 'const', v: 1 }, space: 'data' }, b: { p: 'const', v: 1 } }; }],
    ['coord dans le when', (x) => { x.nodes[0].when = { p: 'coord', x: null, y: { p: 'const', v: 1 }, space: 'data' }; }],
  ];
  for (const [label, mut] of cases) {
    const r = forge(mut);
    assert.equal(r.ok, false, `forge « ${label} » DOIT être rejetée`);
  }
});

// ── 13. galerie §15 de bout en bout (le pilote encode tout, zéro unsup/diag) ──

test('draw T2 — galerie §15 : chaque idiome T1-clean s’ENCODE (zéro unsup, zéro diag)', () => {
  const idioms = [
    'circle { at: (spring(close)), glow: 16, trail: 24 }',
    'dot { at: (bar.i, high), r: 4, fill: up, glow: throb(0.4) } when volume > sma(volume, 20) * 2',
    'on close > highest(close, 250)[1] -> burst(40) dot { at: (bar.i, close), life: 2s }',
    'on every(1 bars) -> spawn ring { at: (bar.i, close), r: 6 -> 24, life: 900ms }',
    // l'aurore §15 RE-ENTRE au zéro-unsup à T6R.b b2 (fill per-barre du backdrop ROUVERT,
    // contexte LIVE — ruling B') ; elle était sortie à la purge A r1 (position refermée)
    'backdrop { fill: mix(down, up, norm(ema(close, 50) - ema(close, 200))), opacity: 5% + 4% * noise() }',
    'emit rate(norm(volume) * 40) dot { at: (bar.i, close), r: 2, life: 3s }',
    'line { at: (sweep(0 -> 100, 2s), close), width: 1 }',
    'sparkline close@"1d" { at: (screen.right - 8px, screen.top + 8px), w: 60, h: 20 }',
    'square { at: (screen.cx, screen.cy), size: 12, fill: neutral }',
    // le pick de COULEURS sort de la galerie zéro-unsup au V0 (T7-frontière) — args de
    // gen scalaires (crash latent au paint) ; son contrat exact vit au test V0
    'circle { at: (bar.i, close), fill: up, r: 5 } when ema(close, 9) cross_up ema(close, 21)',
    'on close cross_up highest(high, 50)[1] -> spawn line { at: (bar.i, close), life: 200 bars }',
    'group { rotate: 45, opacity: 0.8, stagger\n  dot { at: (bar.i, close), r: 3 }\n  triangle { at: (bar.i, low), r: 6, fill: down } when close < open\n}',
  ];
  for (const src of idioms) {
    const { plan, h } = scene(src);
    assert.notEqual(plan, null, src);
    assert.deepEqual(diagCodes(h), [], `${src}\n${JSON.stringify(h.diags)}`);
    assert.deepEqual(h.unsups, [], `${src}\n${JSON.stringify(h.unsups)}`);
    const rt = validateScenePlanShape(JSON.parse(encodeScenePlan(plan)), plan.feeds);
    assert.equal(rt.ok, true, `${src} → ${JSON.stringify(rt)}`);
  }
});

// ── 14. golden du descripteur (forme canonique pinée — sceau de l'encodage) ──

test('draw T2 — golden : descripteur canonique stable (statique + feed + ancre)', () => {
  const { plan } = scene('text "hi" { at: (bar.i, high + 8px), size: 12 }');
  assert.equal(
    encodeScenePlan(plan),
    '{"ambient":[],"budgets":{"instances":1,"ops":1},"events":[],"feeds":1,"nodes":[{"count":null,"key":null,"parent":-1,"props":{"at":{"p":"coord","space":"data","x":{"dx":0,"p":"bar"},"y":{"base":{"col":0,"p":"feed"},"dxPx":8,"p":"anchor"}},"content":{"p":"str","v":"hi"},"size":{"p":"const","v":12}},"t":"text","when":null}],"pools":[],"v":"scene-plan-v1"}',
  );
});

// ── 12. BLINDAGE r18 : corrupteur GÉNÉRÉ du validateur ──────────────────────
// Le balayage de mutation exhaustif pré-round-18 a montré que les ~40 forges
// manuelles ne frappent qu'une fraction des décisions du validateur (classe
// A-F4 r16 étendue : chaque ===/borne/clé mutée en version LAXISTE survivait).
// Parade générée : un plan RICHE couvrant tout le vocabulaire + un walker qui
// produit les corruptions UNIVERSELLES (delete de chaque clé [sauf noms de
// props, libres], clé étrangère sur chaque objet, objet→42, array→{},
// nombre→NaN et →'x', string→123, bool→'x', PV→tag inconnu) + les bornes
// BILATÉRALES (borne exacte acceptée, ±1 rejeté). Chaque décision du schéma
// clos est frappée par construction.

test('draw T2 — blindage r18 : corrupteur généré du validateur (universels + bornes bilatérales)', () => {
  const F = 3;
  // RICH LÉGALISÉ T6 : clés du MODÈLE dot (fill/stroke/z/w/life/trail — plus de noms libres),
  // vocabulaire des catalogues (lerp/up/pct), paths self.<f>, per = 4 vals ≡ count 4 (exact),
  // budgets = re-compte réel (ops 8 = 5 nœuds + 3 pools ; instances 771 = 4 + 1 + 1 + 3×255).
  const RICH = {
    v: SCENE_PLAN_VER,
    feeds: F,
    budgets: { ops: 8, instances: 771 },
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: {} },
      { t: 'repeat', parent: 0, key: { p: 'str', v: 'k' }, when: { p: 'const', v: 1 }, count: 4, props: {} },
      // V0 (T7-frontière) : les args de gen sont SCALAIRES — les porteurs de corruption
      // migrent vers leurs positions LÉGALES (token → fill paint, fmt → content d'un
      // text ; le stroke reste un GEN à args const — cible des corruptions g/args)
      { t: 'text', parent: 1, key: null, when: null, count: null, props: {
        at: { p: 'coord', space: 'data', x: { p: 'bar', dx: -26 }, y: { p: 'per', vals: [{ p: 'feed', col: 0 }, { p: 'feed', col: 2 }, { p: 'feed', col: 1 }, { p: 'const', v: 5 }] } },
        r: { p: 'mod', op: '*', a: { p: 'const', v: 2 }, b: { p: 'neg', a: { p: 'screen', f: 'w' } } },
        fill: { p: 'token', t: 'up' },
        color: { p: 'color', v: 0xffffffff },
        content: { p: 'fmt', f: 'pct', args: [{ p: 'const', v: null }] },
        // T7.a a2 : fixture LÉGALISÉE au schéma d'args (lerp = arité 3 exacte — la forme
        // 2-args n'était émissible par aucune source, infer-clean ou non ; patron M6-T6)
        stroke: { p: 'gen', g: 'lerp', args: [{ p: 'const', v: 0 }, { p: 'const', v: 1 }, { p: 'const', v: 0.5 }] },
        z: { p: 'lastBar' }, // V1 : z = classe depthz (scalaire) — l'exercice pair-de-coords migre sur la LINE (at pairable, sa position LÉGALE)
        w: { p: 'dur', ms: 0 },
        life: { p: 'span', bars: 0 },
        trail: { p: 'const', v: 24 }, // V1 : trail = classe scalaire — le porteur path-PV migre au d: du prim path (nodes[4], sa position légale)
      } },
      // V1 : le porteur pair-de-coords (screen/lastBar/self/anchor/espaces) vit à sa
      // position LÉGALE — l'at PAIRABLE d'un segment (line) ; z est redevenu scalaire
      { t: 'line', parent: -1, key: null, when: null, count: null, props: {
        at: { p: 'pair', a: { p: 'coord', space: 'screen', x: null, y: { p: 'screen', f: 'cy' } }, b: { p: 'coord', space: 'neutral', x: { p: 'lastBar' }, y: { p: 'anchor', base: { p: 'self', f: 'y' }, dxPx: -8 } } },
      } },
      { t: 'path', parent: -1, key: null, when: null, count: null, props: {
        d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [1, 1] }, { c: 'Q', xs: [1, 2, 3, 4] }, { c: 'C', xs: [1, 2, 3, 4, 5, 6] }, { c: 'Z', xs: [] }] },
      } },
    ],
    pools: [
      { prim: 2, mode: { m: 'spawn' }, cap: SPAWN_POOL_CAP },
      { prim: 2, mode: { m: 'burst', n: 1 }, cap: SPAWN_POOL_CAP },
      { prim: 2, mode: { m: 'rate', r: { p: 'const', v: 2 } }, cap: SPAWN_POOL_CAP },
    ],
    events: [
      { on: { e: 'cond', on: { p: 'feed', col: 1 } }, do: [{ a: 'pool', pool: 2 }, { a: 'nodes', nodes: [0, 2] }] },
      { on: { e: 'every', bars: 3, approx: false }, do: [{ a: 'tween', path: 'self.opacity', from: { p: 'const', v: 0 }, to: { p: 'const', v: 1 }, over: { p: 'dur', ms: 150 }, ease: { p: 'str', v: 'ease-out' } }] },
      { on: { e: 'every', ms: 0.5, approx: true }, do: [{ a: 'set', path: 'self.x', v: { p: 'const', v: null } }] },
      // T5.a : target LÉGALISÉ (v1 = key string d'un nœud déclaré — nodes[1].key = 'k' ;
      // l'ancien porteur {p:'self'} est désormais un REJET de loi cible, corrompu plus bas)
      { on: { e: 'host', name: 'click' }, do: [{ a: 'effect', fx: 'shake', target: { p: 'str', v: 'k' }, props: { amp: { p: 'const', v: 2 } } }] },
    ],
    ambient: [{ a: 'tween', path: 'self.y', from: { p: 'const', v: 0 }, to: { p: 'const', v: 1 }, over: null, ease: null }],
  };
  const rt = validateScenePlanShape(structuredClone(RICH), F);
  assert.equal(rt.ok, true, `RICH doit round-tripper : ${rt.ok ? '' : rt.error}`);
  // T6.c (leçon sweep) : le CONTRAT de retour {ok, plan} — openFluxPack consomme rt.plan ;
  // un court-circuit qui rend l'{ok:true} d'un actOk (sans plan) doit mordre ICI
  assert.equal(rt.plan.nodes.length, 5, 'rt.plan EST le plan (le contrat consommé au loader)');
  assert.equal(rt.plan.v, SCENE_PLAN_VER);
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(RICH)), F).ok, true, 'RICH via JCS');

  const getAt = (o, p) => p.reduce((c, s) => c[s], o);
  const cases = []; // [desc, planMuté, sinkFeedCols, motifD'erreur?]
  // pat (optionnel) épingle la RAISON du rejet — indispensable quand une couche T6 (le
  // re-compte budgets) SHADOWE la couche visée : sans motif, désarmer la couche laisse
  // ok=false via le budget et son mutant survit (leçon mutate T6.a : DR-count-bound/DR-self-parent)
  const push = (desc, fn, feeds = F, pat = null) => { const m = structuredClone(RICH); fn(m); cases.push([desc, m, feeds, pat]); };

  // universels
  const NULLABLE = new Set(['key', 'when', 'count', 'x', 'over', 'ease', 'target']); // positions où null est LÉGAL (jamais →null là)
  const walk = (val, path) => {
    const at = path.join('.');
    if (Array.isArray(val)) {
      push(`${at} array→{}`, (m) => { getAt(m, path.slice(0, -1))[path.at(-1)] = {}; });
      val.forEach((v, i) => walk(v, [...path, i]));
      return;
    }
    if (val !== null && typeof val === 'object') {
      if (path.length) push(`${at} obj→42`, (m) => { getAt(m, path.slice(0, -1))[path.at(-1)] = 42; });
      // T6.c (leçon sweep) : →null LÀ OÙ null est ILLÉGAL — sous un guard typeof désarmé,
      // Object.keys(null)/entries(null) JETTERAIT : ces cas épinglent la TOTALITÉ du
      // validateur (jamais un throw), pas seulement l'issue ok=false
      if (path.length && !NULLABLE.has(String(path.at(-1)))) {
        push(`${at} →null`, (m) => { getAt(m, path.slice(0, -1))[path.at(-1)] = null; });
      }
      const freeKeys = path.at(-1) === 'props'; // props : clés OPTIONNELLES (delete légal) — T6 les CLÔT par le modèle
      push(`${at} +clé zz`, (m) => { getAt(m, path).zz = 1; }); // sur props : rejet par le MODÈLE (T6), avant même la valeur non-PV
      if (typeof val.p === 'string') push(`${at} PV→{p:'zz'}`, (m) => { getAt(m, path.slice(0, -1))[path.at(-1)] = { p: 'zz' }; });
      for (const k of Object.keys(val)) {
        if (!freeKeys) push(`${at}.${k} delete`, (m) => { delete getAt(m, path)[k]; });
        walk(val[k], [...path, k]);
      }
      return;
    }
    if (typeof val === 'number') {
      push(`${at} num→NaN`, (m) => { getAt(m, path.slice(0, -1))[path.at(-1)] = NaN; });
      push(`${at} num→'x'`, (m) => { getAt(m, path.slice(0, -1))[path.at(-1)] = 'x'; });
    } else if (typeof val === 'string') {
      push(`${at} str→123`, (m) => { getAt(m, path.slice(0, -1))[path.at(-1)] = 123; });
    } else if (typeof val === 'boolean') {
      push(`${at} bool→'x'`, (m) => { getAt(m, path.slice(0, -1))[path.at(-1)] = 'x'; });
    }
  };
  walk(RICH, []);

  // bornes et sets clos (côté REJET)
  push('version inconnue', (m) => { m.v = 'scene-plan-v0'; });
  push('feeds ≠ sink', (m) => { m.feeds = F + 1; });
  push('feeds négatif (sink aligné)', (m) => { m.feeds = -1; }, -1, /feeds/);
  push('feeds négatif SANS feed-PV (la forme seule doit mordre)', (m) => { m.nodes = m.nodes.slice(0, 3); m.nodes[2].props = { r: { p: 'const', v: 1 } }; m.events = []; m.pools = []; m.ambient = []; m.feeds = -1; m.budgets = { ops: 3, instances: 4 }; }, -1, /feeds/);
  push('feeds fractionnaire (sink aligné)', (m) => { m.feeds = 0.5; }, 0.5);
  push('budgets.ops -1', (m) => { m.budgets.ops = -1; }, F, /hors caps/);
  push('budgets.ops cap+1', (m) => { m.budgets.ops = MAX_SCENE_OPS + 1; }, F, /hors caps/);
  push('budgets.ops 0.5', (m) => { m.budgets.ops = 0.5; }, F, /entiers attendus/);
  push('budgets.instances -1', (m) => { m.budgets.instances = -1; }, F, /hors caps/);
  push('budgets.instances cap+1', (m) => { m.budgets.instances = MAX_SCENE_INSTANCES + 1; }, F, /hors caps/);
  push('nodes cap+1', (m) => { m.nodes = Array.from({ length: MAX_SCENE_OPS + 1 }, () => ({ t: 'dot', parent: -1, key: null, when: null, count: null, props: {} })); m.pools = []; m.events = []; m.ambient = []; }, F, /257 nœuds > 256/);
  push('node.t hors set', (m) => { m.nodes[2].t = 'zz'; }, F, /hors set clos/);
  push('PV tag inconnu (raison — couche PV_TAGS, pas le default du switch)', (m) => { m.nodes[2].props.opacity = { p: 'zz' }; }, F, /tag « zz » inconnu/);
  cases.push(['plan entier null', null, F, /objet attendu/]);
  push('parent -2', (m) => { m.nodes[1].parent = -2; });
  push('parent = soi', (m) => { m.nodes[1].parent = 1; }, F, /parent 1 invalide/);
  push('parent avant (2)', (m) => { m.nodes[1].parent = 2; }, F, /parent 2 invalide/);
  push('parent 0.5', (m) => { m.nodes[1].parent = 0.5; }, F, /parent 0\.5 invalide/);
  push('count -1', (m) => { m.nodes[1].count = -1; }, F, /count invalide/);
  push('count cap+1', (m) => { m.nodes[1].count = MAX_SCENE_INSTANCES + 1; }, F, /count invalide/);
  push('count 0.5', (m) => { m.nodes[1].count = 0.5; }, F, /count invalide/);
  push('color -1', (m) => { m.nodes[2].props.color.v = -1; }); // porteur color dédié depuis V0 (fill = token)
  push('color 2^32', (m) => { m.nodes[2].props.color.v = 0x100000000; });
  push('color 0.5', (m) => { m.nodes[2].props.color.v = 0.5; });
  push('dur.ms -1', (m) => { m.nodes[2].props.w.ms = -1; });
  push('span.bars -1', (m) => { m.nodes[2].props.life.bars = -1; });
  push('feed.col -1', (m) => { m.nodes[2].props.at.y.vals[0].col = -1; });
  push('feed.col = feeds', (m) => { m.nodes[2].props.at.y.vals[0].col = F; });
  push('feed.col 0.5', (m) => { m.nodes[2].props.at.y.vals[0].col = 0.5; });
  push('anchor dans anchor', (m) => { m.nodes[3].props.at.b.y.base = { p: 'anchor', base: { p: 'self', f: 'y' }, dxPx: 1 }; }); // porteur migré V1 (at pairable de la line)
  push('per dans per', (m) => { m.nodes[2].props.at.y.vals[0] = { p: 'per', vals: [{ p: 'const', v: 1 }] }; }, F, /per dans un per/); // raison épinglée (l'égalité-rangées aval shadowe)
  push('per.vals vide', (m) => { m.nodes[2].props.at.y.vals = []; });
  push('per.vals cap+1', (m) => { m.nodes[2].props.at.y.vals = Array.from({ length: MAX_SCENE_INSTANCES + 1 }, () => ({ p: 'const', v: 1 })); });
  // T6 : per EXACT aux rangées (bilatéral autour de 4 = count du repeat ancêtre)
  push('per.vals rangées−1 (3)', (m) => { m.nodes[2].props.at.y.vals = m.nodes[2].props.at.y.vals.slice(0, 3); });
  push('per.vals rangées+1 (5)', (m) => { m.nodes[2].props.at.y.vals.push({ p: 'const', v: 9 }); });
  push('per hors dé-roulage (racine)', (m) => { m.nodes[0].props.opacity = { p: 'per', vals: [{ p: 'const', v: 1 }] }; });
  push('coord imbriquée (mod.a)', (m) => { m.nodes[2].props.r.a = { p: 'coord', space: 'data', x: null, y: { p: 'const', v: 1 } }; });
  push('coord.space hors set', (m) => { m.nodes[2].props.at.space = 'zz'; });
  push('gen.args cap+1', (m) => { m.nodes[2].props.stroke.args = Array.from({ length: SCENE_GEN_ARGS_MAX + 1 }, () => ({ p: 'const', v: 1 })); });
  push('mod.op hors set', (m) => { m.nodes[2].props.r.op = '^'; });
  push('path.cmds vide', (m) => { m.nodes[4].props.d.cmds = []; }); // porteur migré V1 (d: du prim path)
  push('path.cmds cap+1', (m) => { m.nodes[4].props.d.cmds = Array.from({ length: PATH_CMDS_MAX + 1 }, () => ({ c: 'M', xs: [0, 0] })); });
  push('path cmd hors set', (m) => { m.nodes[4].props.d.cmds[0].c = 'A'; }, F, /hors M\/L\/Q\/C\/Z/); // raison épinglée (l'arité aval shadowe)
  push('path M arité 1', (m) => { m.nodes[4].props.d.cmds[0].xs = [0]; });
  push('path M arité 3', (m) => { m.nodes[4].props.d.cmds[0].xs = [0, 0, 0]; });
  push('path Z arité 1', (m) => { m.nodes[4].props.d.cmds[4].xs = [0]; });
  // ── T6 : allowlists de NOMS (une forge par surface close) + trio hostile + budgets ──
  push('token hors catalogue', (m) => { m.nodes[2].props.fill.t = 'accent'; }); // porteur migré V0 (fill paint — les args de gen sont scalaires)
  push('screen.f hors catalogue', (m) => { m.nodes[2].props.r.b.a.f = 'zz'; });
  push('self.f hors catalogue', (m) => { m.nodes[3].props.at.b.y.base.f = 'zz'; });
  push('gen hors catalogue', (m) => { m.nodes[2].props.stroke.g = 'zz'; }); // porteur migré T7.e (mix est ENTRÉ au catalogue — gen de peinture)
  push('fmt hors catalogue (p2 refermé)', (m) => { m.nodes[2].props.content.f = 'p2'; }); // porteur migré V0 (content — position légale du fmt)
  push('host hors vocabulaire', (m) => { m.events[3].on.name = 'dblclick'; });
  push('fx hors vocabulaire', (m) => { m.events[3].do[0].fx = 'zz'; });
  push('tween.path hors self.<f>', (m) => { m.events[1].do[0].path = 'n0.r'; });
  push('set.path self.champ-inconnu', (m) => { m.events[2].do[0].path = 'self.zz'; });
  push('ambient.path hors self.<f>', (m) => { m.ambient[0].path = 'n2.o'; });
  push('props clé __proto__ (own-key JSON)', (m) => { m.nodes[2].props = JSON.parse('{"__proto__":{"p":"const","v":1}}'); });
  push('props clé constructor', (m) => { m.nodes[2].props = { constructor: { p: 'const', v: 1 } }; });
  push('props clé prototype', (m) => { m.nodes[2].props = { prototype: { p: 'const', v: 1 } }; });
  push('effect.props clé hors modèle', (m) => { m.events[3].do[0].props.zz = { p: 'const', v: 1 }; });
  push('count sur une prim', (m) => { m.nodes[2].count = 2; }, F, /count sur un text/); // prim porteuse = text depuis V0 (porteurs token/fmt migrés)
  push('parent = prim (non-conteneur)', (m) => { m.nodes.push({ t: 'dot', parent: 2, key: null, when: null, count: null, props: {} }); }, F, /n'est pas un conteneur/);
  // borne EXACTE parent ≥ 0 (leçon sweep : >= → > survivait — parent 0 doit être vérifié aussi)
  push('parent 0 = prim (borne basse du check conteneur)', (m) => {
    m.nodes = [
      { t: 'dot', parent: -1, key: null, when: null, count: null, props: {} },
      { t: 'dot', parent: 0, key: null, when: null, count: null, props: {} },
    ];
    m.pools = []; m.events = []; m.ambient = [];
    m.budgets = { ops: 2, instances: 2 }; // exacts — la forge doit mordre sur le CONTENEUR, pas le budget
  }, F, /n'est pas un conteneur/);
  push('budgets.ops menteur (re-compte 6)', (m) => { m.budgets.ops = 5; });
  push('budgets.instances menteur (re-compte 769)', (m) => { m.budgets.instances = 768; });
  // leçon sweep : per en position d'ACTION (rows ≡ 1 hors nœud) — jamais forgé jusqu'ici
  push('per en position d\'action (tween.from)', (m) => { m.events[1].do[0].from = { p: 'per', vals: [{ p: 'const', v: 1 }, { p: 'const', v: 2 }] }; }, F, /per : hors contexte per-instance/);
  push('pool.prim -1', (m) => { m.pools[0].prim = -1; });
  push('pool.prim = nodes.length', (m) => { m.pools[0].prim = m.nodes.length; }); // dérivé (V1 : RICH a 5 nœuds)
  push('pool.prim 0.5', (m) => { m.pools[0].prim = 0.5; });
  push('pool.cap -1', (m) => { m.pools[0].cap = SPAWN_POOL_CAP - 1; });
  push('pool.cap +1', (m) => { m.pools[0].cap = SPAWN_POOL_CAP + 1; });
  push('pool.mode inconnu', (m) => { m.pools[0].mode = { m: 'zz' }; });
  push('burst.n 0', (m) => { m.pools[1].mode.n = 0; });
  push('burst.n cap+1', (m) => { m.pools[1].mode.n = SPAWN_POOL_CAP + 1; });
  push('burst.n 0.5', (m) => { m.pools[1].mode.n = 0.5; });
  push('every bars 0', (m) => { m.events[1].on.bars = 0; });
  push('every bars -1', (m) => { m.events[1].on.bars = -1; });
  push('every bars 1.5', (m) => { m.events[1].on.bars = 1.5; });
  push('every ms 0', (m) => { m.events[2].on.ms = 0; });
  push('every bars ET ms', (m) => { m.events[1].on.ms = 100; });
  push('on.e inconnu', (m) => { m.events[0].on = { e: 'zz' }; });
  push('action inconnue', (m) => { m.events[0].do[0] = { a: 'zz' }; });
  push('action.pool -1', (m) => { m.events[0].do[0].pool = -1; });
  push('action.pool = pools.length', (m) => { m.events[0].do[0].pool = 3; });
  push('action.nodes [-1]', (m) => { m.events[0].do[1].nodes = [-1]; });
  push('action.nodes [= length]', (m) => { m.events[0].do[1].nodes = [m.nodes.length]; }); // dérivé (V1 : RICH a 5 nœuds)
  push('action.nodes [0.5]', (m) => { m.events[0].do[1].nodes = [0.5]; });
  const deepNeg = (k) => { let v = { p: 'const', v: 1 }; for (let i = 0; i < k; i++) v = { p: 'neg', a: v }; return v; };
  push('profondeur cap+1', (m) => { m.nodes[2].props.opacity = deepNeg(33); }, F, /trop profonde/); // clé LÉGALE (T6) — mordre sur la PROFONDEUR, pas la clé
  push('profondeur cap+1 en position d\'ACTION (tween.from)', (m) => { m.events[1].do[0].from = deepNeg(33); }, F, /trop profonde/); // leçon sweep : le seed des pv() d'actions était hors-matrice

  for (const [desc, mut, feeds, pat] of cases) {
    const r = validateScenePlanShape(mut, feeds);
    assert.equal(r.ok, false, `corruption NON rejetée : ${desc}`);
    assert.ok(typeof r.error === 'string' && r.error.length > 0, `erreur vide : ${desc}`);
    if (pat) assert.match(r.error, pat, `raison du rejet dérivée : ${desc}`);
  }
  assert.ok(cases.length >= 300, `volume du générateur : ${cases.length}`);

  // bornes côté LÉGAL (tue les mutants STRICTS : la borne exacte reste acceptée)
  const okCase = (desc, fn, feeds = F) => {
    const m = structuredClone(RICH); fn(m);
    const r = validateScenePlanShape(m, feeds);
    assert.equal(r.ok, true, `borne légale rejetée : ${desc}${r.ok ? '' : ` — ${r.error}`}`);
  };
  // T6 : les bornes légales sont COORDONNÉES (budgets exacts re-comptés, per ≡ rangées)
  okCase('nodes = cap exact', (m) => {
    m.nodes = Array.from({ length: MAX_SCENE_OPS }, () => ({ t: 'dot', parent: -1, key: null, when: null, count: null, props: {} }));
    m.pools = []; m.events = []; m.ambient = [];
    m.budgets = { ops: MAX_SCENE_OPS, instances: MAX_SCENE_OPS };
  });
  okCase('instances au cap EXACT (repeat 4096 réel, claim = cap)', (m) => {
    m.nodes = [
      { t: 'repeat', parent: -1, key: null, when: null, count: MAX_SCENE_INSTANCES, props: {} },
      { t: 'dot', parent: 0, key: null, when: null, count: null, props: {} },
    ];
    m.pools = []; m.events = []; m.ambient = [];
    m.budgets = { ops: 2, instances: MAX_SCENE_INSTANCES };
  });
  okCase('count & per = cap exact (couplés : per ≡ rangées)', (m) => {
    m.nodes = m.nodes.slice(0, 3); // V1 : RICH porte 2 prims racines de plus (line/path) — le cap EXACT se mesure sur group+repeat+text
    m.nodes[1].count = MAX_SCENE_INSTANCES;
    m.nodes[2].props.at.y.vals = Array.from({ length: MAX_SCENE_INSTANCES }, () => ({ p: 'const', v: 1 }));
    m.pools = []; m.events = []; m.ambient = [];
    m.budgets = { ops: 3, instances: MAX_SCENE_INSTANCES };
  });
  okCase('count 0 (per remplacé — zéro rangée n\'a pas de per)', (m) => {
    m.nodes[1].count = 0;
    m.nodes[2].props.at.y = { p: 'const', v: 1 };
    m.budgets = { ops: 8, instances: 767 }; // V1 : +2 prims racines (line/path)
  });
  // leçon sweep : repeat SANS count (null = ×1) — la sémantique du mult était non-testée
  okCase('repeat count null = ×1 (mult et re-compte)', (m) => {
    m.nodes[1].count = null;
    m.nodes[2].props.at.y = { p: 'const', v: 1 }; // 1 rangée ⇒ per interdit
    m.budgets = { ops: 8, instances: 768 }; // 1 prim ×1 + line + path + 3×255 (V1)
  });
  okCase('color 0', (m) => { m.nodes[2].props.color.v = 0; });
  okCase('feed.col = feeds-1', (m) => { m.nodes[2].props.at.y.vals[0].col = F - 1; });
  // T7.a a2 : le porteur du cap GÉNÉRIQUE devient pick (rest-scalar, seul schéma à
  // admettre le cap plein) — lerp est à arité 3 EXACTE depuis le typage des args
  okCase('gen.args = cap exact', (m) => { m.nodes[2].props.stroke = { p: 'gen', g: 'pick', args: Array.from({ length: SCENE_GEN_ARGS_MAX }, () => ({ p: 'const', v: 1 })) }; });
  okCase('path.cmds = cap exact', (m) => { m.nodes[4].props.d.cmds = Array.from({ length: PATH_CMDS_MAX }, () => ({ c: 'M', xs: [0, 0] })); });
  okCase('burst.n = cap exact', (m) => { m.pools[1].mode.n = SPAWN_POOL_CAP; });
  assert.equal(SCENE_VALUE_DEPTH_MAX, 32, 'borne pinnée EN DUR (deepNeg 32/33) — bump conscient exigé');
  okCase('profondeur = cap exact', (m) => { m.nodes[2].props.opacity = deepNeg(32); });
  okCase('profondeur ACTION = cap exact (le seed des pv d\'actions)', (m) => { m.events[1].do[0].from = deepNeg(32); });
  okCase('feeds 0 sans feed-PV', (m) => {
    m.nodes = m.nodes.slice(0, 3); m.nodes[2].props = { r: { p: 'const', v: 1 } }; m.feeds = 0;
    m.events = []; m.pools = []; m.ambient = [];
    m.budgets = { ops: 3, instances: 4 };
  }, 0);
});

// ── 13. BLINDAGE r18 : goldens de scène (batterie différentielle FIGÉE) ─────
// 126 programmes (toutes les sources scene() du fichier + formes prepData/na
// dédiées) figés en snapshot INTÉGRAL {plan encodé JCS, unsups, codes de diag}.
// Générés au tip blindé par le harnais différentiel (scratchpad/t2a-sweep) : tout
// mutant du lowering qui altère UN SEUL plan/na/unsup de la batterie rougit ici.

test('draw T2 — blindage r18 : goldens de scène — la batterie différentielle est figée', () => {
  const goldens = JSON.parse(fs.readFileSync(new URL('./corpus/scene-goldens.json', import.meta.url), 'utf8'));
  assert.equal(goldens.length, 128, 'la batterie complète (128 = 126 + repeat-trio V2 + repeat-stagger union T5-CORE — bump conscient)');
  for (const g of goldens) {
    const { plan, h } = scene(g.src);
    assert.equal(plan ? encodeScenePlan(plan) : null, g.p, `plan : ${g.src.slice(0, 80)}`);
    assert.deepEqual(h.unsups, g.u, `unsups : ${g.src.slice(0, 80)}`);
    assert.deepEqual(h.diags.map((x) => x.code), g.d, `diags : ${g.src.slice(0, 80)}`);
  }
});

test('draw T2 — blindage r18 : parsePathData — caps aux bornes EXACTES + séparateurs', () => {
  assert.equal(PATH_DATA_MAX_LEN, 4096, 'bornes pinnées EN DUR — bump conscient exigé');
  assert.equal(PATH_CMDS_MAX, 256, 'bornes pinnées EN DUR — bump conscient exigé');
  const okLen = 'M 0 0' + ' '.repeat(4096 - 5);
  assert.ok(!('error' in parsePathData(okLen)), 'longueur = cap exact acceptée');
  assert.ok('error' in parsePathData(okLen + ' '), 'longueur cap+1 rejetée');
  const many = 'M 0 0 ' + 'L 1 1 '.repeat(255);
  const r = parsePathData(many);
  assert.ok(!('error' in r) && r.cmds.length === 256, 'cmds = cap exact accepté');
  assert.ok('error' in parsePathData(many + 'L 2 2'), 'cmds cap+1 rejeté');
  // séparateurs de la forme close : espace, virgule, \t, \n, \r — TOUS skippés
  assert.deepEqual(parsePathData('M\t0\n0\rL 1,1'), { cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [1, 1] }] });
});

// ── 14. BLINDAGE r18 : témoins de l'AUDIT des équivalents (Tier A) ──────────
// L'audit adversarial des « équivalents-batterie » a montré l'angle mort du
// fingerprint différentiel (codes de diag seulement, sources ni tout-const ni
// UFCS-membre ni homonymes d'hôte). Ces témoins portent des asserts CIBLÉS —
// chacun tue au moins un mutant qui survivait à la batterie (draw.ts:514/716/
// 719/720/945/653/664/665).

test('draw T2 — blindage r18 : témoins d’audit — lerp tout-const, def-UFCS, gen-membre, homonymes d’hôte', () => {
  // 514 : lerp TOUT-CONST se désucre et se FOLD en const (jamais une colonne)
  const a = scene('dot { at: (bar.i, close), glow: lerp(2, 24, 0.5) }');
  assert.deepEqual(a.plan.nodes[0].props.glow, { p: 'const', v: 13 }, '2 + (24-2)·0.5 = 13, const');
  assert.equal(a.plan.feeds, 1, 'close seul — le lerp const n’alloue AUCUNE colonne');
  // 716 : def UFCS (close.sw()) s’OUVRE au classifieur — le corps écran classe écran
  const b = scene('def sw(x) = screen.w\ndot { at: (bar.i, close.sw()) }');
  assert.deepEqual(b.plan.nodes[0].props.at.y, { p: 'screen', f: 'w' });
  assert.equal(b.plan.feeds, 0, 'zéro colonne — le récepteur data ignoré par le corps');
  // 719/720/945 : builtin-membre NON-lerp/since (throb) = générateur cosmétique GARDÉ
  const c = scene('dot { at: (bar.i, close), glow: norm(volume).throb() }');
  assert.equal(c.plan.nodes[0].props.glow.p, 'gen');
  assert.equal(c.plan.nodes[0].props.glow.g, 'throb');
  assert.equal(c.plan.nodes[0].props.glow.args[0].p, 'feed', 'l’argument data reste une colonne');
  assert.deepEqual([c.h.unsups, diagCodes(c.h)], [[], []], 'jamais un unsup/diag sur ce patron légal');
  // 653 : un bind d'ANALYSE homonyme d'un nom-hôte (hover) GAGNE — colonne, pas cosmétique
  // (témoin porté par `glow` depuis la purge A r1 — à l'époque `opacity` était une
  // position STATIQUE du pack ; ROUVERTE T6R.b b1, glow reste le témoin de résolution)
  const d = scene('hover = close\ndot { at: (bar.i, close), glow: hover }');
  assert.deepEqual(d.plan.nodes[0].props.glow, { p: 'feed', col: 0 });
  // 664/665 : un bind local/top-level SHADOWE le record écran — data, jamais l'espace écran
  const e = scene('group { screen = close\n dot { at: (bar.i, screen.x) } }');
  assert.deepEqual(e.plan.nodes.at(-1).props.at.y, { p: 'feed', col: 0 });
  assert.deepEqual([e.h.unsups, diagCodes(e.h)], [[], []]);
  const f = scene('screen = close\ndot { at: (bar.i, screen.x) }');
  assert.deepEqual(f.plan.nodes[0].props.at.y, { p: 'feed', col: 0 });
});

// ── 15. PURGE r18 : bornes PRODUCTEUR exactes (finding A18 + advisories) ────
// A18 : la borne ops de finish() n'était pinnée qu'à cap+1 — une scène de
// MAX_SCENE_OPS EXACTEMENT est LÉGALE (infer-acceptée) ; le mutant > → >= la
// rejetait à tort en survivant à toute la suite (le sweep l'avait mal classée
// EQ : aucun golden n'est une scène de 256 ops). Même classe, pinnée dans la
// foulée : color u32 de dataPV et profondeur du producteur, BILATÉRALES.

test('draw T2 — purge r18 : bornes producteur — ops à la borne, color u32 bilatéral, profondeur bilatérale', () => {
  assert.equal(MAX_SCENE_OPS, 256, 'borne pinnée EN DUR ci-dessous — bump conscient exigé');
  const src256 = Array.from({ length: 256 }, (_, k) => `dot { at: (bar.i, close), r: ${k} }`).join('\n');
  const big = scene(src256);
  assert.notEqual(big.plan, null, 'à la borne : passe (mutant DR-ops-boundary)');
  assert.equal(big.plan.budgets.ops, 256);
  assert.deepEqual([big.h.unsups, diagCodes(big.h)], [[], []]);
  // color u32 de dataPV — bilatéral via lerp TOUT-CONST (seul chemin mock vers un
  // cv const à kind color : kindFn force Call→color, le desugar fold la valeur)
  const kf = (e) => (e.kind === 'Call' ? { k: 'color' } : undefined);
  const fillOf = (args) => scene(`dot { at: (bar.i, close), fill: lerp(${args}) }`, kf).plan.nodes[0].props.fill;
  assert.deepEqual(fillOf('0, 0, 0'), { p: 'color', v: 0 }, 'borne basse 0 : color');
  assert.deepEqual(fillOf('0, 4294967295, 1'), { p: 'color', v: 0xffffffff }, 'borne haute u32 : color');
  assert.deepEqual(fillOf('-1, -1, 0'), { p: 'const', v: -1 }, 'négatif : const, jamais color');
  assert.deepEqual(fillOf('2.5, 2.5, 0'), { p: 'const', v: 2.5 }, 'fractionnaire : const');
  assert.deepEqual(fillOf('4294967296, 4294967296, 0'), { p: 'const', v: 4294967296 }, 'u32+1 : const');
  // profondeur PRODUCTEUR bilatérale — chaque Binary cosmétique consomme 2 étages
  // (mixedPV + wrap du mod) : la borne du garde 32−8 tombe entre 11 et 12 Binary
  const deep = (n) => { let e = 'screen.w'; for (let k = 0; k < n; k++) e = `(${e} + ${k + 1})`; return e; };
  const ok = scene(`dot { at: (bar.i, close), opacity: ${deep(11)} }`);
  assert.deepEqual([ok.h.unsups, diagCodes(ok.h)], [[], []], '11 étages : sous la borne, passe');
  const over = scene(`dot { at: (bar.i, close), opacity: ${deep(12)} }`);
  assert.equal(over.h.unsups.length, 1, '12 étages : unsup net');
  assert.ok(over.h.unsups[0].includes('trop profonde'), over.h.unsups[0]);
});

// ── 16. PURGE r19 : la MARGE de profondeur verrouillée par PARITÉ (finding A19) ──
// Le pin r18 (famille Binary, deep()) n'atterrit que sur des profondeurs PAIRES
// (2 étages/niveau : deep(11)=22, deep(12)=24) — il encadre le seuil dans {23,24}
// sans le fixer : PV_WRAP_MARGIN 8→9 (seuil 23) survivait en rejetant à tort
// nest(12) (famille sweep, parité IMPAIRE, infer-VALIDE). nest(12)-clean exclut
// margin ≥ 9 ; deep(12)-unsup (r18) exclut margin ≤ 7 ⇒ seuil = 24 EXACTEMENT.

test('draw T2 — purge r19 : parité impaire de la borne de profondeur (sweep) — le seuil est 24 exactement', () => {
  const nest = (n) => Array.from({ length: n }).reduce((acc) => `sweep(${acc} -> 1, 2s)`, '0');
  const ok = scene(`dot { at: (bar.i, close), opacity: ${nest(12)} }`);
  assert.notEqual(ok.plan, null);
  assert.deepEqual([ok.h.unsups, diagCodes(ok.h)], [[], []], 'nest(12) atterrit sur 23 : SOUS le seuil, passe (mutant DR-margin-boundary)');
  const over = scene(`dot { at: (bar.i, close), opacity: ${nest(13)} }`);
  assert.equal(over.h.unsups.length, 1, 'nest(13) : au-delà, unsup net');
  assert.ok(over.h.unsups[0].includes('trop profonde'), over.h.unsups[0]);
});

// ── 16. T6 — sanitizer statique : la matrice clés×prims du vecteur clé-profonde ─────

test('draw T6 — clés de props PAR-PRIM : les exclusives suivent propsForPrim (content/n/d), group ≠ prim', () => {
  const tryKey = (t, key, val) => {
    const isCont = t === 'group' || t === 'repeat';
    const m = {
      v: SCENE_PLAN_VER, feeds: 0, pools: [], events: [], ambient: [],
      budgets: { ops: 1, instances: isCont ? 0 : 1 },
      nodes: [{ t, parent: -1, key: null, when: null, count: null, props: { [key]: val } }],
    };
    return validateScenePlanShape(m, 0).ok;
  };
  const PATHPV = { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }] };
  // content : CONTENT_PRIMS seulement (text/image/svg/sparkline) — V1 : le content de
  // sparkline est classe DEPTHZ (une SÉRIE scalaire — un str y jetait via scalarAt),
  // sa légalité de CLÉ se prouve avec un PV scalaire
  for (const t of ['text', 'image', 'svg']) assert.equal(tryKey(t, 'content', { p: 'str', v: 'x' }), true, `content légal sur ${t}`);
  assert.equal(tryKey('sparkline', 'content', { p: 'const', v: 1 }), true, 'content légal sur sparkline (classe depthz — scalaire)');
  assert.equal(tryKey('sparkline', 'content', { p: 'str', v: 'x' }), false, 'str en content de sparkline = hors classe (V1)');
  for (const t of ['dot', 'line', 'rect', 'poly', 'path', 'group']) assert.equal(tryKey(t, 'content', { p: 'str', v: 'x' }), false, `content interdit sur ${t}`);
  // n : poly seulement ; d : path seulement
  assert.equal(tryKey('poly', 'n', { p: 'const', v: 5 }), true);
  assert.equal(tryKey('dot', 'n', { p: 'const', v: 5 }), false);
  assert.equal(tryKey('path', 'd', PATHPV), true);
  assert.equal(tryKey('square', 'd', PATHPV), false);
  // conteneurs : GROUP_PROPS (scale/stagger/clip), jamais le modèle prim (r) — et réciproquement
  assert.equal(tryKey('group', 'scale', { p: 'const', v: 2 }), true);
  // V2 : repeat = REPEAT_PROPS ⊂ GROUP_PROPS — at/blend/clip sont clé-hors-modèle
  // sur repeat (group-seuls) ; trio légal ; stagger a REJOINT le modèle à l'union
  // T5-CORE (2026-07-17 — AN-6/AN-10 forgent des plans repeat staggés)
  assert.equal(tryKey('repeat', 'stagger', { p: 'const', v: 1 }), true, 'stagger légal sur repeat (union T5-CORE)');
  assert.equal(tryKey('repeat', 'at', { p: 'coord', space: 'screen', x: null, y: { p: 'screen', f: 'cy' } }), false, 'at (pivot) = group-seul');
  for (const k of ['opacity', 'rotate', 'scale']) assert.equal(tryKey('repeat', k, { p: 'const', v: 1 }), true, `${k} légal sur repeat (trio V2)`);
  assert.equal(tryKey('dot', 'scale', { p: 'const', v: 2 }), false, 'scale est un prop de CONTENEUR');
  assert.equal(tryKey('group', 'r', { p: 'const', v: 2 }), false, 'r est un prop de PRIM');
  // toute prim × clé inconnue = forge (la clé-profonde ne passe par AUCUN tag)
  for (const t of [...SCENE_PRIMS, 'group', 'repeat']) assert.equal(tryKey(t, 'zz', { p: 'const', v: 1 }), false, `clé zz interdite sur ${t}`);
});

// ── 17. T6.b — strings closed-neutral (planStrViolation) + budgets déclaratifs ──────

test('draw T6.b — strings de plan : la matrice closed-neutral (frontière)', () => {
  const withStr = (v) => ({
    v: SCENE_PLAN_VER, feeds: 0, pools: [], events: [], ambient: [],
    budgets: { ops: 1, instances: 1 },
    nodes: [{ t: 'text', parent: -1, key: null, when: null, count: null, props: { content: { p: 'str', v } } }],
  });
  const ok = (v, why) => assert.equal(validateScenePlanShape(withStr(v), 0).ok, true, why);
  const ko = (v, pat, why) => {
    const r = validateScenePlanShape(withStr(v), 0);
    assert.equal(r.ok, false, why);
    assert.match(r.error, pat, why);
  };
  // LÉGAL : l'unicode réel du monde — accents, astral, emoji ZWJ (Cf admis), RTL NATUREL
  ok('Prix : 42,50 €', 'label fr');
  ok('👨\u200d👩\u200d👦 🎯', 'emoji ZWJ (Cf hors-bidi admis)');
  ok('سلام עולם', 'RTL naturel SANS contrôles — passe (l’algo bidi Unicode suffit)');
  ok('x'.repeat(256), 'cap exact 256');
  ok('', 'string vide légale');
  // FORGE : longueur, C0/C1 (bornes bilatérales 1f/20, 7e/7f, 9f/a0), bidi, surrogates
  ko('x'.repeat(257), /longueur 257 > 256/, 'cap+1');
  ko('a\u0000b', /contrôle U\+0000/, 'NUL');
  ko('a\u000ab', /contrôle U\+000A/, 'LF (v1 single-line)');
  ko('a\u0009b', /contrôle U\+0009/, 'TAB');
  ko('a\u001fb', /contrôle U\+001F/, 'borne haute C0');
  ok('a b', 'espace U+0020 = premier non-contrôle');
  ok('a~b', 'U+007E = dernier ASCII imprimable');
  ko('a\u007fb', /contrôle U\+007F/, 'DEL');
  ko('a\u009fb', /contrôle U\+009F/, 'borne haute C1');
  ok('a\u00a0b', 'NBSP U+00A0 = premier post-C1');
  ko('a\u202eb', /bidi U\+202E/, 'RLO (trojan-source)');
  ko('a\u202ab', /bidi U\+202A/, 'LRE (borne basse overrides)');
  ko('a\u2066b', /bidi U\+2066/, 'LRI (isolates)');
  ko('a\u2069b', /bidi U\+2069/, 'PDI (borne haute isolates)');
  ko('a\u200eb', /bidi U\+200E/, 'LRM');
  ko('a\u061cb', /bidi U\+061C/, 'ALM');
  ok('a\u2065b', 'U+2065 (hors plage isolates) admis');
  ok('a\u200db', 'ZWJ nu admis (Cf hors-bidi)');
  ko('a\ud800b', /surrogate isolé/, 'haute isolée');
  ko('a\udc00b', /surrogate isolé/, 'basse isolée');
  ko('a\ud800', /surrogate isolé/, 'haute en FIN de string');
  ok('a😀b', 'paire valide (astral) passe');
  // le motif de fmt.time est un str-PV ARG — même frontière (zéro code dédié)
  const timeBad = withStr('x');
  timeBad.nodes[0].props.content = { p: 'fmt', f: 'time', args: [{ p: 'const', v: 0 }, { p: 'str', v: 'YYYY\u0000' }] };
  assert.equal(validateScenePlanShape(timeBad, 0).ok, false, 'motif time hostile = forge (via la règle str)');
});

test('draw T6.b — budgets déclaratifs : caps de cardinaux à la frontière (bilatéral exact)', () => {
  const base = () => ({
    v: SCENE_PLAN_VER, feeds: 0, pools: [], events: [], ambient: [],
    budgets: { ops: 1, instances: 1 },
    nodes: [{ t: 'dot', parent: -1, key: null, when: null, count: null, props: {} }],
  });
  const EV = () => ({ on: { e: 'host', name: 'click' }, do: [{ a: 'nodes', nodes: [0] }] });
  const AMB = () => ({ a: 'set', path: 'self.x', v: { p: 'const', v: 1 } });
  const e64 = base(); e64.events = Array.from({ length: 64 }, EV);
  assert.equal(validateScenePlanShape(e64, 0).ok, true, 'events = cap exact');
  const e65 = base(); e65.events = Array.from({ length: 65 }, EV);
  const rE = validateScenePlanShape(e65, 0);
  assert.equal(rE.ok, false); assert.match(rE.error, /65 événements > 64/);
  const d16 = base(); d16.events = [{ on: { e: 'host', name: 'click' }, do: Array.from({ length: 16 }, () => AMB()) }];
  assert.equal(validateScenePlanShape(d16, 0).ok, true, 'do = cap exact');
  const d17 = base(); d17.events = [{ on: { e: 'host', name: 'click' }, do: Array.from({ length: 17 }, () => AMB()) }];
  const rD = validateScenePlanShape(d17, 0);
  assert.equal(rD.ok, false); assert.match(rD.error, /17 actions > 16/);
  const a16 = base(); a16.ambient = Array.from({ length: 16 }, AMB);
  assert.equal(validateScenePlanShape(a16, 0).ok, true, 'ambient = cap exact');
  const a17 = base(); a17.ambient = Array.from({ length: 17 }, AMB);
  const rA = validateScenePlanShape(a17, 0);
  assert.equal(rA.ok, false); assert.match(rA.error, /17 actions ambient > 16/);
  // pools : 17 + claim MENTEUR (le chemin honnête est tué par le cap d'instances en
  // amont — la borne pools attrape le claim qui ment) ; 16 pools réels = 4096 EXACT
  const p17 = base();
  p17.pools = Array.from({ length: 17 }, () => ({ prim: 0, mode: { m: 'spawn' }, cap: SPAWN_POOL_CAP }));
  p17.budgets = { ops: 18, instances: 4096 }; // mensonge (réel : 1 + 17×255 = 4336)
  const rP = validateScenePlanShape(p17, 0);
  assert.equal(rP.ok, false); assert.match(rP.error, /17 pools > 16/);
  const p16 = base();
  p16.nodes = Array.from({ length: 16 }, () => ({ t: 'dot', parent: -1, key: null, when: null, count: null, props: {} }));
  p16.pools = Array.from({ length: 16 }, (_, k) => ({ prim: k, mode: { m: 'spawn' }, cap: SPAWN_POOL_CAP }));
  p16.budgets = { ops: 32, instances: 16 + 16 * (SPAWN_POOL_CAP - 1) };
  assert.equal(p16.budgets.instances, 4096, 'la borne implicite gravée : 16 pools ⇒ 4096 EXACT');
  assert.equal(validateScenePlanShape(p16, 0).ok, true, 'pools = cap exact (claim exact au cap)');
});

test('draw T6.b — producteur : mêmes lois (littéral hostile = diag, budgets = ErrSceneBudget)', () => {
  // littéral avec TAB réel (échappement JS → tab au lexer flux) — même prédicat partagé
  const tab = scene('text "a\u0009b" { at: (bar.i, close) }');
  assert.deepEqual(diagCodes(tab.h), ['ErrArg']);
  assert.match(tab.h.diags[0].msg, /contrôle U\+0009/);
  // leçon sweep : le REFUS rend NA_PV (const null) — jamais un null nu dans les props
  assert.deepEqual(tab.plan.nodes[0].props.content, { p: 'const', v: null });
  const long = scene(`text "${'x'.repeat(257)}" { at: (bar.i, close) }`);
  assert.deepEqual(diagCodes(long.h), ['ErrArg']);
  assert.match(long.h.diags[0].msg, /longueur 257/);
  const legal = scene('text "سلام 🎯" { at: (bar.i, close) }');
  assert.deepEqual([legal.h.unsups, diagCodes(legal.h)], [[], []]);
  // 65 `on` → ErrSceneBudget NET (jamais l'auto-check) ; 64 passent
  const on64 = scene(Array.from({ length: 64 }, () => 'on hover -> set self.glow = 1').join('\n') + '\ndot { at: (bar.i, close) }');
  assert.deepEqual(diagCodes(on64.h), [], '64 événements passent');
  assert.equal(on64.plan.events.length, 64);
  const on65 = scene(Array.from({ length: 65 }, () => 'on hover -> set self.glow = 1').join('\n') + '\ndot { at: (bar.i, close) }');
  assert.deepEqual(diagCodes(on65.h), ['ErrSceneBudget']);
  assert.match(on65.h.diags[0].msg, /65 événements > budget \(64\)/);
  // 17 set top-level (ambient) → ErrSceneBudget ; 16 passent
  const amb16 = scene(Array.from({ length: 16 }, () => 'set self.glow = 1').join('\n') + '\ndot { at: (bar.i, close) }');
  assert.deepEqual(diagCodes(amb16.h), [], '16 ambient passent');
  const amb17 = scene(Array.from({ length: 17 }, () => 'set self.glow = 1').join('\n') + '\ndot { at: (bar.i, close) }');
  assert.deepEqual(diagCodes(amb17.h), ['ErrSceneBudget']);
  assert.match(amb17.h.diags[0].msg, /17 actions ambient > budget \(16\)/);
  // finding B round 1 : la forme BLOC d'un `on` émet 1 do-action PAR item (grammaire
  // `action { statement | Block }`) — 17 = ErrSceneBudget NET (JAMAIS l'ErrTotal
  // auto-check, qui avortait toute la compilation) ; 16 passent
  const blk = (n) => scene('on click -> {\n' + Array.from({ length: n }, () => '  set self.glow = 1').join('\n') + '\n}\ndot { at: (bar.i, close) }');
  const do16 = blk(16);
  assert.deepEqual(diagCodes(do16.h), [], '16 actions de bloc passent');
  assert.equal(do16.plan.events[0].do.length, 16);
  const do17 = blk(17);
  assert.deepEqual(diagCodes(do17.h), ['ErrSceneBudget'], 'la classe du diag est le CONTRAT (pas ErrTotal)');
  assert.match(do17.h.diags[0].msg, /17 actions dans un `on` > budget \(16\)/);
  assert.equal(do17.plan, null, 'fail-closed : plan nul sous diag budget');
});

test('draw T6 purge A (round 1) — positions STATIQUES du pack : per-barre = unsup producteur, forge = rejet validateur', () => {
  // Finding A round 1 (HIGH, préexistant T2/T3) : le packer évalue certaines positions à
  // i=-1 (fx conteneur groupFx :272-276, opacity hissée :320, styles/ancres backdrop/path/
  // sparkline/text) — une feuille per-barre (feed/bar) y jetait AU PAINT. Doctrine v1 :
  // unsup PROPRE au producteur ; le validateur re-vérifie (SCENE_STATIC_PROPS partagée).
  const UNSUP_RX = /position STATIQUE au pack/;
  const NA = { p: 'const', v: null };
  const refuse = (src, why) => {
    const r = scene(src);
    assert.equal(r.h.unsups.length, 1, `${why} : 1 unsup attendu\n${JSON.stringify(r.h.unsups)}`);
    assert.match(r.h.unsups[0], UNSUP_RX, why);
    assert.deepEqual(diagCodes(r.h), [], `${why} : classe unsup (limite moteur), jamais un diag`);
    return r;
  };
  // group : fx de conteneur — le TRIO per-barre est ROUVERT à T6R.b b4 (fxDyn au
  // packer : per-instance, descendant statique à la barre LIVE — extension B') ;
  // le PIVOT (`at`) reste statique v1 (gravé).
  for (const [src, why] of [
    ['group {\n  opacity: rsi(close, 14) / 100\n  dot { at: (bar.i, close), r: 4 }\n}', 'group.opacity'],
    ['group {\n  rotate: rsi(close, 14)\n  dot { at: (bar.i, close), r: 4 }\n}', 'group.rotate'],
    ['group {\n  scale: norm(volume)\n  dot { at: (bar.i, close), r: 4 }\n}', 'group.scale'],
  ]) {
    const ok = scene(src);
    assert.deepEqual([ok.h.unsups, diagCodes(ok.h)], [[], []], `${why} per-barre = ROUVERT (T6R.b b4)`);
  }
  refuse('group {\n  at: (bar.i, close)\n  dot { at: (screen.cx, screen.cy), r: 4 }\n}', 'group.at (pivot)');
  // T6R.b b1 : l'opacity de TOUTE prim est ROUVERTE per-instance (opacAt au packer) —
  // le per-barre y est désormais LÉGAL (contrôle bilatéral ; le témoin historique du
  // finding migre sur les positions RESTANTES, path.rotate ci-dessous).
  const okOp = scene('dot { at: (bar.i, close), r: 4, opacity: since(close > open) }');
  assert.deepEqual([okOp.h.unsups, diagCodes(okOp.h)], [[], []], 'dot.opacity per-barre = ROUVERTE (T6R.b b1)');
  // T6R.b b3 : les TAILLES sont ROUVERTES (per-instance text, per-ancre path.width,
  // contexte LIVE B' sparkline) ; les ANCRES restent statiques v1 (gravé).
  for (const [src, why] of [
    ['text fmt.price(close) { at: (bar.i, high), size: rsi(close, 14) }', 'text.size'],
    ['sparkline close { at: (screen.cx, screen.cy), w: rsi(close, 14) }', 'sparkline.w'],
  ]) {
    const ok = scene(src);
    assert.deepEqual([ok.h.unsups, diagCodes(ok.h)], [[], []], `${why} per-barre = ROUVERT (T6R.b b3)`);
  }
  refuse('sparkline close { at: (bar.i, close), w: 40 }', 'sparkline.at (ancre hissée)');
  // T6R.b b2 : les COULEURS sont ROUVERTES (contrôles bilatéraux — per-instance pour
  // text/path, contexte LIVE B' pour backdrop)
  for (const [src, why] of [
    ['text fmt.price(close) { at: (bar.i, high), color: mix(down, up, norm(close)) }', 'text.color'],
    ['backdrop { fill: mix(down, up, norm(close)) }', 'backdrop.fill'],
    ['path { d: "M 0 0 L 10 10 Z", at: (bar.i, close), fill: mix(down, up, norm(close)) }', 'path.fill'],
  ]) {
    const ok = scene(src);
    assert.deepEqual([ok.h.unsups, diagCodes(ok.h)], [[], []], `${why} per-barre = ROUVERT (T6R.b b2)`);
  }
  // finding A-r2 : bar.isLast = la 3e feuille per-barre (gen isLast) — b3 la ROUVRE
  // aussi à text.size (le pin de la feuille vit au validateur sur path.rotate)
  const okIL = scene('text "x" { at: (screen.cx, screen.cy), size: bar.isLast }');
  assert.deepEqual([okIL.h.unsups, diagCodes(okIL.h)], [[], []], 'text.size = bar.isLast : ROUVERT (b3)');
  // contrôles : positions lues À i (per-barre par design) restent LÉGALES
  const ok1 = scene('dot { at: (bar.i, close), r: 4, fill: mix(down, up, norm(close)) }');
  assert.deepEqual([ok1.h.unsups, diagCodes(ok1.h)], [[], []], 'dot.fill per-barre = position i (légal)');
  assert.deepEqual(ok1.plan.nodes[0].props.fill, { p: 'feed', col: 1 }, 'le feed voyage aux positions per-barre');
  const ok2 = scene('group { rotate: 45, opacity: 0.8\n  dot { at: (bar.i, close), r: 3 }\n}');
  assert.deepEqual([ok2.h.unsups, diagCodes(ok2.h)], [[], []], 'fx CONST de conteneur = légal');
  const ok3 = scene('text "x" { at: (screen.cx, screen.cy), size: screen.w }');
  assert.deepEqual([ok3.h.unsups, diagCodes(ok3.h)], [[], []], 'screen.* = statique-sûr (lu sans i)');
  const ok4 = scene('repeat 3 as k {\n  text "t" { at: (screen.cx, screen.cy + k), size: 10 + k }\n}');
  assert.deepEqual([ok4.h.unsups, diagCodes(ok4.h)], [[], []], 'per par-RANGÉE (vals const) à position statique = légal');
  const ok5 = scene('dot { at: (bar.i, close), r: 4 } when bar.isLast');
  assert.deepEqual([ok5.h.unsups, diagCodes(ok5.h)], [[], []], 'bar.isLast en when (position per-barre) = légal');

  // ── validateur : un plan FORGÉ porte ce qu'il veut — la règle positionnelle re-vérifie ──
  const vbase = { v: SCENE_PLAN_VER, feeds: 1, pools: [], events: [], ambient: [], budgets: { ops: 1, instances: 1 } };
  const withNode = (t, props) => ({ ...vbase, nodes: [{ t, parent: -1, key: null, when: null, count: null, props }] });
  const F = { p: 'feed', col: 0 };
  const rej = (plan, rx, why) => {
    const r = validateScenePlanShape(plan, 1);
    assert.equal(r.ok, false, why);
    assert.match(r.error, /per-barre à une position STATIQUE/, `${why} : raison ÉPINGLÉE (anti-shadowing)`);
    assert.match(r.error, rx, why);
  };
  // chaque BRANCHE LOGIQUE du walk pvHasPerBarLeaf porte sa forge (feuille nue →
  // imbrications, LES DEUX côtés de mod/pair — V1-r4 : l'ancien libellé « chaque
  // constructeur » était un claim de complétude FAUX, mod.b seul était forgé)
  // T6R.b b3 : text.size ROUVERTE — la feuille « bar nu » reste couverte par
  // sparkline.at (coord.x-bar, même bras du walker que feed) ; contrôle bilatéral.
  assert.equal(validateScenePlanShape(withNode('text', { size: { p: 'bar', dx: 0 } }), 1).ok, true, 'text.size=bar nu : ROUVERTE (b3)');
  // T6R.b b2 : text.color ROUVERTE — la forge « feed sous gen.args » migre sur
  // path.rotate (statique v1) ; contrôle bilatéral sur la position rouverte.
  rej(withNode('path', { rotate: { p: 'gen', g: 'spring', args: [F] } }), /path\.rotate/, 'feed sous gen.args (porteur migré b2)');
  assert.equal(validateScenePlanShape(withNode('text', { color: { p: 'gen', g: 'spring', args: [F] } }), 1).ok, true, 'text.color spring(feed) : ROUVERTE (b2)');
  // T6R.b b3 : text.size et path.width ROUVERTES — les forges de BRANCHES (neg.a,
  // mod.a/mod.b, pair.a/pair.b — purge V1-r4 : LES DEUX côtés) migrent TOUTES sur
  // path.rotate, le porteur FINAL (statique v1 gravé) : la couverture par-branche du
  // walker pvHasPerBarLeaf survit intégralement à la réouverture.
  rej(withNode('path', { rotate: { p: 'neg', a: F } }), /path\.rotate/, 'feed sous neg.a (migré b3)');
  rej(withNode('path', { rotate: { p: 'mod', op: '+', a: { p: 'const', v: 1 }, b: F } }), /path\.rotate/, 'feed sous mod.b (migré b3)');
  rej(withNode('path', { rotate: { p: 'mod', op: '+', a: F, b: { p: 'const', v: 1 } } }), /path\.rotate/, 'feed sous mod.a (migré b3)');
  rej(withNode('path', { rotate: { p: 'pair', a: F, b: { p: 'const', v: 1 } } }), /path\.rotate/, 'feed sous pair.a (migré b3)');
  rej(withNode('path', { rotate: { p: 'pair', a: { p: 'const', v: 1 }, b: F } }), /path\.rotate/, 'feed sous pair.b (migré b3)');
  assert.equal(validateScenePlanShape(withNode('text', { size: { p: 'neg', a: F } }), 1).ok, true, 'text.size neg(feed) : ROUVERTE (b3)');
  assert.equal(validateScenePlanShape(withNode('path', { width: { p: 'pair', a: F, b: { p: 'const', v: 5 } } }), 1).ok, true, 'path.width pair(feed,const) — producteur-atteignable (width: close -> 5) : ROUVERTE (b3)');
  rej(withNode('sparkline', { at: { p: 'coord', space: 'data', x: { p: 'bar', dx: 0 }, y: { p: 'const', v: 1 } } }), /sparkline\.at/, 'bar sous coord.x');
  rej(withNode('sparkline', { at: { p: 'coord', space: 'data', x: null, y: { p: 'anchor', base: F, dxPx: 4 } } }), /sparkline\.at/, 'feed sous anchor.base');
  // T6R.b b2 : backdrop.fill ROUVERT (contexte LIVE B') — la forge « feuille nue »
  // migre sur path.rotate (le porteur FINAL, statique v1 gravé).
  rej(withNode('path', { rotate: F }), /path\.rotate/, 'feed nu (porteur migré b2)');
  assert.equal(validateScenePlanShape(withNode('backdrop', { fill: F }), 1).ok, true, 'backdrop.fill=feed : ROUVERT (b2)');
  // finding A-r2 : gen-isLast = feuille (nu + imbriqué), miroir drawPVPerBar col/bar/isLast
  // — b3 rouvre text.size : le porteur du « nu » migre sur path.rotate (l'imbriqué y est déjà)
  rej(withNode('path', { rotate: { p: 'gen', g: 'isLast', args: [] } }), /path\.rotate/, 'gen isLast nu (migré b3)');
  assert.equal(validateScenePlanShape(withNode('text', { size: { p: 'gen', g: 'isLast', args: [] } }), 1).ok, true, 'text.size gen-isLast : ROUVERTE (b3)');
  // T6R.b b1 : la forge « isLast sous mod.b » MIGRE de dot.opacity (rouverte) vers
  // path.rotate — statique v1 GRAVÉ (la couverture par-branche du walker survit à la
  // réouverture position par position).
  rej(withNode('path', { rotate: { p: 'mod', op: '*', a: { p: 'const', v: 0.5 }, b: { p: 'gen', g: 'isLast', args: [] } } }), /path\.rotate/, 'isLast sous mod.b (porteur migré b1)');
  assert.equal(validateScenePlanShape(withNode('dot', { opacity: { p: 'mod', op: '*', a: { p: 'const', v: 0.5 }, b: { p: 'gen', g: 'isLast', args: [] } } }), 1).ok, true, 'dot.opacity isLast-sous-mod : ROUVERTE (b1)');
  assert.equal(validateScenePlanShape(withNode('dot', { opacity: F }), 1).ok, true, 'dot.opacity=feed nu : ROUVERTE (b1)');
  assert.equal(validateScenePlanShape(withNode('backdrop', { opacity: F }), 1).ok, true, 'backdrop.opacity=feed : ROUVERTE (b1 — contexte LIVE au pack, ruling B\')');
  // repeat per-barre : ROUVERT b4 (groupFx dynamique lit TOUT parent per-instance) —
  // le forge-control migre sur repeat.STAGGER (resté statique, méta const)
  assert.equal(validateScenePlanShape({ ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: { rotate: F } },
    { t: 'dot', parent: 0, key: null, when: null, count: null, props: {} },
  ] }, 1).ok, true, 'repeat.rotate=feed forgé : ROUVERT (b4)');
  rej({ ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: { stagger: F } },
    { t: 'dot', parent: 0, key: null, when: null, count: null, props: {} },
  ] }, /repeat\.stagger/, 'repeat.stagger forgé (méta const — porteur migré b4)');
  // per dont UNE val porte un feed, à une position statique (rangées = 2 exactes) —
  // b3 rouvre text.size : le porteur migre sur path.rotate (statique v1)
  rej({ ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
    { t: 'path', parent: 0, key: null, when: null, count: null, props: { rotate: { p: 'per', vals: [F, { p: 'const', v: 1 }] } } },
  ] }, /path\.rotate/, 'feed sous per.vals (migré b3)');
  assert.equal(validateScenePlanShape({ ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
    { t: 'text', parent: 0, key: null, when: null, count: null, props: { content: { p: 'str', v: 'x' }, size: { p: 'per', vals: [F, { p: 'const', v: 12 }] } } },
  ] }, 1).ok, true, 'text.size per[feed,const] : ROUVERTE (b3)');
  // contrôles bilatéraux : même PV hors position statique / même position en statique
  assert.equal(validateScenePlanShape(withNode('dot', { fill: F }), 1).ok, true, 'dot.fill=feed : position i, légal');
  assert.equal(validateScenePlanShape(withNode('text', { size: { p: 'screen', f: 'w' } }), 1).ok, true, 'screen statique-sûr');
  assert.equal(validateScenePlanShape(withNode('dot', { opacity: { p: 'const', v: 0.5 } }), 1).ok, true, 'const à position statique');
  assert.equal(validateScenePlanShape(withNode('backdrop', { fill: { p: 'token', t: 'up' } }), 1).ok, true, 'token à position statique');
  assert.equal(validateScenePlanShape(withNode('dot', { glow: { p: 'gen', g: 'isLast', args: [] } }), 1).ok, true, 'gen isLast à position NON statique (glow) = légal');
});

test('draw T7F V0 — args de gen SCALAIRES : les formes légales-crashantes refermées, ease de tween ré-encodée', () => {
  // V0 (lot T7-frontière) : le packer évalue les args de gen UNIFORMÉMENT en scalaire
  // (scene-pack:134 args.map(scalarAt) → genBase) — un token/str y JETAIT au paint
  // (« résidu non scalaire », draw-list:588). Formes légales fermées (jamais évaluées au
  // pack — genBase 0/arg0) : pick de couleurs/strings, spring/hold(couleur) — RESTÉES
  // fermées (ruling T5 ④ : colorMix = registre T6-runtime/T7). L'ease NUE de tween se
  // RÉ-ENCODE (gen 0-arg) ; T5.a ROUVRE wave par le MÊME patron (waveKind intrinsèque
  // token → gen-0-arg, sin/tri/saw ∈ SCENE_GEN_NAMES — genBase 0 TOTAL, l'extraction
  // d'animation lit le nom).
  const UNSUP_RX = /non scalaire — forme non évaluable au pack v1/;
  const refuse = (src, rx, why) => {
    const r = scene(src);
    assert.equal(r.h.unsups.length, 1, `${why} : 1 unsup\n${JSON.stringify(r.h.unsups)}`);
    assert.match(r.h.unsups[0], UNSUP_RX, why);
    assert.match(r.h.unsups[0], rx, `${why} : gen + tag fautif nommés`);
    assert.deepEqual(diagCodes(r.h), [], `${why} : classe unsup, jamais un diag`);
    return r;
  };
  // T5.a (réouverture ruling ④) : wave SERVI, encodage exact + round-trip validateur
  const w1 = scene('dot { at: (bar.i, close), r: wave(sin, 4, 900ms) }');
  assert.deepEqual([w1.h.unsups, diagCodes(w1.h)], [[], []], 'wave(sin) = servi (T5.a)');
  assert.deepEqual(w1.plan.nodes[0].props.r, { p: 'gen', g: 'wave', args: [{ p: 'gen', g: 'sin', args: [] }, { p: 'const', v: 4 }, { p: 'dur', ms: 900 }] }, 'waveKind ré-encodé gen-0-arg (patron tween-ease)');
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(w1.plan)), w1.plan.feeds).ok, true, 'sin ∈ SCENE_GEN_NAMES (validateur)');
  const w2 = scene('dot { at: (bar.i, close), glow: wave(tri, 4, 2s) }');
  assert.deepEqual([w2.h.unsups, diagCodes(w2.h)], [[], []], 'wave(tri) sur glow = servi');
  assert.deepEqual(w2.plan.nodes[0].props.glow.args[0], { p: 'gen', g: 'tri', args: [] });
  const w3 = scene('dot { at: (bar.i, close), r: wave(saw, 1, 500ms) }');
  assert.deepEqual(w3.plan.nodes[0].props.r.args[0], { p: 'gen', g: 'saw', args: [] }, 'saw ré-encodé');
  refuse('circle { at: (bar.i, close), fill: pick([up, down]), r: 5 }', /pick\(…\) : argument « token »/, 'pick de couleurs (ex-idiome galerie)');
  refuse('text pick(["hi", "yo"]) { at: (bar.i, close) }', /pick\(…\) : argument « str »/, 'pick de strings (content — textAt→scalarAt jetait)');
  refuse('dot { at: (bar.i, close), r: 4, fill: spring(up) }', /spring/, 'spring(couleur)');
  refuse('dot { at: (bar.i, close), r: 4, fill: hold(up, 2s) }', /hold/, 'hold(couleur)');
  // purge V0-r1 (finding 1 HIGH) : fmt à arg non-str-non-scalaire — textAt ne passe
  // verbatim QUE le str-racine ; fmt.num(up) LÉGAL crashait au paint (l'exemption fmt
  // du V0 initial était trop large)
  refuse('text fmt.num(up) { at: (screen.cx, screen.cy) }', /fmt\.num\(…\) : argument « token »/, 'fmt.num(couleur)');
  const okTime = scene('text fmt.time(close, "YYYY-MM") { at: (bar.i, high) }');
  assert.deepEqual([okTime.h.unsups, diagCodes(okTime.h)], [[], []], 'fmt.time(str-racine) = légal (exemption)');
  // contrôles : les gens SAINS restent légaux (et leurs encodages exacts)
  const okScalar = scene('dot { at: (bar.i, close), r: pick([3, 5, 8]) }');
  assert.deepEqual([okScalar.h.unsups, diagCodes(okScalar.h)], [[], []], 'pick scalaire = légal');
  const okSpring = scene('dot { at: (bar.i, close), r: spring(close) }');
  assert.deepEqual(okSpring.plan.nodes[0].props.r, { p: 'gen', g: 'spring', args: [{ p: 'feed', col: 0 }] }, 'spring(data) = feed arg, légal');
  const okLerp = scene('dot { at: (bar.i, close), glow: lerp(2, 24, throb(0.4)) }');
  assert.deepEqual([okLerp.h.unsups, diagCodes(okLerp.h)], [[], []], 'gen imbriqué scalaire = légal');
  const okSweep = scene('line { at: (sweep(0 -> 100, 2s), close), width: 1 }');
  assert.deepEqual([okSweep.h.unsups, diagCodes(okSweep.h)], [[], []], 'pair d’un gen (sweep) = légal');
  // ease de tween-PROP : ré-encodée token → gen 0-arg (capacité PRÉSERVÉE, crash clos) ;
  // round-trip validateur ok — le gen 0-arg est un contexte scalaire vide
  const tw = scene('dot { at: (bar.i, close), glow: tween(0 -> 100, 300ms, outBack) }');
  assert.deepEqual([tw.h.unsups, diagCodes(tw.h)], [[], []]);
  assert.deepEqual(tw.plan.nodes[0].props.glow.args[2], { p: 'gen', g: 'outBack', args: [] });
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(tw.plan)), tw.plan.feeds).ok, true);

  // ── validateur : forge des args de gen (chaque tag fautif + imbrications) ──
  const vbase = { v: SCENE_PLAN_VER, feeds: 1, pools: [], events: [], ambient: [], budgets: { ops: 1, instances: 1 } };
  const withR = (rpv) => ({ ...vbase, nodes: [{ t: 'dot', parent: -1, key: null, when: null, count: null, props: { r: rpv } }] });
  const G = (args) => ({ p: 'gen', g: 'pick', args });
  const rejV = (pv, rx, why) => {
    const r = validateScenePlanShape(withR(pv), 1);
    assert.equal(r.ok, false, why);
    assert.match(r.error, /non scalaire \(contexte scalaire du pack v1\)/, `${why} : raison ÉPINGLÉE`);
    assert.match(r.error, rx, why);
  };
  rejV(G([{ p: 'token', t: 'up' }]), /« token »/, 'token nu en arg');
  rejV(G([{ p: 'str', v: 'x' }]), /« str »/, 'str nu en arg');
  rejV(G([{ p: 'fmt', f: 'num', args: [{ p: 'const', v: 1 }] }]), /« fmt »/, 'fmt en arg de gen');
  rejV(G([{ p: 'path', cmds: [{ c: 'M', xs: [0, 0] }] }]), /« path »/, 'path en arg');
  rejV(G([{ p: 'anchor', base: { p: 'const', v: 1 }, dxPx: 4 }]), /« anchor »/, 'anchor en arg');
  rejV(G([{ p: 'mod', op: '+', a: { p: 'const', v: 1 }, b: { p: 'token', t: 'up' } }]), /« token »/, 'token sous mod dans l’arg');
  rejV(G([{ p: 'gen', g: 'noise', args: [{ p: 'str', v: 'x' }] }]), /« str »/, 'gen imbriqué porteur');
  // purge V0-r1 (finding 2 MED) : les branches de DESCENTE du walker, chacune épinglée
  // (3 mutants survivants démontrés A-r1 : neg sans descente, côté-A de mod/pair, per)
  rejV(G([{ p: 'neg', a: { p: 'token', t: 'up' } }]), /« token »/, 'token sous neg (descente neg)');
  rejV(G([{ p: 'mod', op: '+', a: { p: 'token', t: 'up' }, b: { p: 'const', v: 1 } }]), /« token »/, 'token côté A de mod');
  rejV(G([{ p: 'pair', a: { p: 'token', t: 'up' }, b: { p: 'const', v: 1 } }]), /« token »/, 'token côté A de pair');
  // purge V1-r3 (MED A-r3, 3e morsure de la classe) : pair-B SCALAIRE en pin DÉDIÉ —
  // aujourd'hui masqué par le partage de ligne mod/pair (le pin mod-b tient la récursion
  // commune) ; un futur SPLIT du case couperait pair-b sans test rouge (mod porte `op`,
  // les formes divergent). 18 branches logiques, 18 pins.
  rejV(G([{ p: 'pair', a: { p: 'const', v: 1 }, b: { p: 'token', t: 'up' } }]), /« token »/, 'token côté B de pair (descente pair-b scalaire, pin dédié)');
  {
    const perGen = { ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
      { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
      { t: 'dot', parent: 0, key: null, when: null, count: null, props: { r: { p: 'gen', g: 'pick', args: [{ p: 'per', vals: [{ p: 'token', t: 'up' }, { p: 'const', v: 1 }] }] } } },
    ] };
    const r = validateScenePlanShape(perGen, 1);
    assert.equal(r.ok, false, 'per porteur dans un arg de gen (descente per)');
    assert.match(r.error, /« token » non scalaire/, 'per porteur : raison épinglée');
  }
  // purge V0-r1 (finding 1) : forge des args de FMT — str-RACINE exempt, le reste scalaire
  const withContent = (cpv) => ({ ...vbase, nodes: [{ t: 'text', parent: -1, key: null, when: null, count: null, props: { content: cpv } }] });
  const rF = validateScenePlanShape(withContent({ p: 'fmt', f: 'num', args: [{ p: 'token', t: 'up' }] }), 1);
  assert.equal(rF.ok, false, 'fmt à arg token forgé');
  assert.match(rF.error, /fmt num : arg « token » non scalaire \(scalaire ou str-racine\)/, 'raison épinglée fmt');
  assert.equal(validateScenePlanShape(withContent({ p: 'fmt', f: 'num', args: [{ p: 'anchor', base: { p: 'const', v: 1 }, dxPx: 2 }] }), 1).ok, false, 'fmt à arg anchor forgé');
  assert.equal(validateScenePlanShape(withContent({ p: 'fmt', f: 'num', args: [{ p: 'mod', op: '+', a: { p: 'str', v: 'x' }, b: { p: 'const', v: 1 } }] }), 1).ok, false, 'str IMBRIQUÉ dans un arg de fmt (seule la RACINE est exempte)');
  // contrôles bilatéraux : args scalaires-sûrs OK ; str en arg de FMT reste LÉGAL (motif
  // fmt.time — textAt le passe verbatim) ; ease FORGÉE d'une ACTION reste hors-règle
  assert.equal(validateScenePlanShape(withR(G([{ p: 'dur', ms: 500 }, { p: 'feed', col: 0 }, { p: 'screen', f: 'w' }, { p: 'gen', g: 'linear', args: [] }])), 1).ok, true, 'args scalaires-sûrs');
  assert.equal(validateScenePlanShape({ ...vbase, nodes: [{ t: 'text', parent: -1, key: null, when: null, count: null, props: { content: { p: 'fmt', f: 'time', args: [{ p: 'feed', col: 0 }, { p: 'str', v: 'YYYY-MM' }] } } }] }, 1).ok, true, 'fmt garde ses args str');
  const actEase = { ...vbase, budgets: { ops: 1, instances: 1 }, events: [{ on: { e: 'host', name: 'click' }, do: [{ a: 'tween', path: 'self.glow', from: { p: 'const', v: 0 }, to: { p: 'const', v: 1 }, over: { p: 'dur', ms: 300 }, ease: { p: 'token', t: 'outBack' } }] }], nodes: [{ t: 'dot', parent: -1, key: null, when: null, count: null, props: {} }] };
  assert.equal(validateScenePlanShape(actEase, 1).ok, true, 'ease d’ACTION (champ dédié, runtime total) : token admis — la règle ne vise que les args de gen');
});

test('draw T5.a — cible d\'effet (ruling ③) : key string du monde clos, flash sans cible, défaut = hit+pane', () => {
  // LÉGAL : key déclarée + cible = cette key — par un `on` ET en ambient
  const ok = scene('dot { at: (bar.i, close), key: "d1" }\non click -> bounce "d1"\npulse "d1"');
  assert.deepEqual([ok.h.unsups, diagCodes(ok.h)], [[], []]);
  assert.deepEqual(ok.plan.events[0].do[0], { a: 'effect', fx: 'bounce', target: { p: 'str', v: 'd1' }, props: {} });
  assert.deepEqual(ok.plan.ambient[0].target, { p: 'str', v: 'd1' }, 'le chemin ambient porte la cible aussi');
  // ABSENTE = null porté (le défaut hit+pane est un fait de RUNTIME T5.c, pas du plan)
  const abs = scene('on click -> bounce');
  assert.equal(abs.plan.events[0].do[0].target, null);
  // cible inconnue = ErrArg net (monde clos — les keys sont toutes connues à finish)
  const unk = scene('dot { at: (bar.i, close), key: "d1" }\non click -> bounce "zz"');
  assert.equal(unk.plan, null);
  assert.deepEqual(diagCodes(unk.h), ['ErrArg']);
  assert.match(unk.h.diags[0].msg, /aucune prim déclarée à key "zz"/);
  // cible non-str = ErrArg PROPRE (v1 = key string const — l'ancien porteur self de r10).
  // ⚠ CODE épinglé sur CHAQUE rejet (trouvé au sweep T5.a : guard producteur mort ⇒
  // l'AUTO-CHECK avale en ErrTotal dont le MESSAGE contient la sous-chaîne du validateur —
  // un match de message seul ne distingue pas la classe ; la leçon finding-B T6).
  const bad = scene('dot { at: (bar.i, close), key: "d1" }\non click -> pulse self.glow');
  assert.equal(bad.plan, null);
  assert.deepEqual(diagCodes(bad.h), ['ErrArg'], 'classe PROPRE, jamais l\'auto-check');
  assert.match(bad.h.diags[0].msg, /cible v1 = la key \(string const\)/);
  // flash + cible = ErrArg (flash reste le voile global v1)
  const fl = scene('dot { at: (bar.i, close), key: "d1" }\non click -> flash "d1"');
  assert.equal(fl.plan, null);
  assert.deepEqual(diagCodes(fl.h), ['ErrArg'], 'classe PROPRE, jamais l\'auto-check');
  assert.match(fl.h.diags[0].msg, /flash ne prend pas de cible/);
  // le chemin AMBIENT est vérifié aussi (les deux boucles de finish)
  const am = scene('shake "zz"');
  assert.equal(am.plan, null);
  assert.deepEqual(diagCodes(am.h), ['ErrArg']);
  // une key NON-str (key: 7) n'entre pas au monde des cibles
  const k7 = scene('dot { at: (bar.i, close), key: 7 }\non click -> bounce "7"');
  assert.equal(k7.plan, null, 'key const-num ≠ cible str');
  assert.deepEqual(diagCodes(k7.h), ['ErrArg']);
  // ── VALIDATEUR (forge) : les MÊMES lois en face ──
  const base = JSON.parse(encodeScenePlan(ok.plan));
  const forge = (mut) => { const p = structuredClone(base); mut(p); return validateScenePlanShape(p, p.feeds); };
  assert.equal(forge(() => {}).ok, true, 'round-trip propre');
  let v = forge((p) => { p.events[0].do[0].target = { p: 'str', v: 'zz' }; });
  assert.equal(v.ok, false, 'key inconnue forgée');
  assert.match(v.error, /sans nœud à cette key/);
  v = forge((p) => { p.events[0].do[0].target = { p: 'self', f: 'glow' }; });
  assert.equal(v.ok, false, 'classe non-str forgée');
  assert.match(v.error, /cible d'effet v1 = key string/);
  v = forge((p) => { p.events[0].do[0].fx = 'flash'; });
  assert.equal(v.ok, false, 'flash ciblé forgé');
  assert.match(v.error, /flash ne prend pas de cible/);
  v = forge((p) => { p.nodes[0].key = { p: 'const', v: 7 }; });
  assert.equal(v.ok, false, 'key str retirée ⇒ cible orpheline (le monde clos se re-vérifie au load)');
});

test('draw T5.a — stagger : position STATIQUE du pack (per-barre = unsup, forge = rejet) + formes légales', () => {
  // formes LÉGALES : drapeau nu (const 1 — pin r10) et scalaire const
  const okFlag = scene('group { stagger\n  dot { at: (bar.i, close), r: 3 } }');
  assert.deepEqual([okFlag.h.unsups, diagCodes(okFlag.h)], [[], []]);
  const okS = scene('group { stagger: 0.3\n  dot { at: (bar.i, close), r: 3 } }');
  assert.deepEqual(okS.plan.nodes[0].props.stagger, { p: 'const', v: 0.3 });
  // per-barre = unsup PROPRE (T5.a a ajouté stagger à SCENE_STATIC_PROPS — la cadence
  // per-instance est un MÉTA lu par l'extraction au compile, jamais une valeur per-barre)
  const pb = scene('group { stagger: close\n  dot { at: (bar.i, close), r: 3 } }');
  assert.equal(pb.h.unsups.length, 1);
  assert.match(pb.h.unsups[0], /group\.stagger per-barre — position STATIQUE au pack/);
  assert.deepEqual(pb.plan.nodes[0].props.stagger, { p: 'const', v: null }, 'refus = NA_PV');
  // forge : per-barre dans stagger rejeté au validateur (la table est PARTAGÉE)
  const base = JSON.parse(encodeScenePlan(okS.plan));
  base.nodes[0].props.stagger = { p: 'feed', col: 0 };
  const v = validateScenePlanShape(base, base.feeds);
  assert.equal(v.ok, false);
  assert.match(v.error, /per-barre à une position STATIQUE du pack \(group\.stagger/);
});

test('draw T7F V1 — classe-valeur des RACINES : matrice forge par classe (cellules mesurées, forge-seules)', () => {
  // V1 : la CLASSE de la racine suit la position (PropSpec.t). Forge-seule (l'infer
  // rejette tout chemin légal — prouvé V0-r2) : token/str/fmt/coord/path/anchor à une
  // racine scalaire-évaluée jetait « résidu non scalaire » au paint. paint/content ont
  // leurs exemptions PROPRES (les récursions réelles de paintAt/textAt) ; les
  // composantes de coord passent componentPx (anchor admis) ; blend/lifespan/keyid/
  // pathData = non-lus/défensifs au pack v1 (0 cellule) — pas de règle, documenté.
  const vbase = { v: SCENE_PLAN_VER, feeds: 1, pools: [], events: [], ambient: [], budgets: { ops: 1, instances: 1 } };
  const AT = { p: 'coord', space: 'data', x: { p: 'bar', dx: 0 }, y: { p: 'feed', col: 0 } };
  const withProp = (t, key, pv) => ({ ...vbase, nodes: [{ t, parent: -1, key: null, when: null, count: null, props: { at: AT, [key]: pv } }] });
  const BADS = [
    ['token', { p: 'token', t: 'up' }], ['str', { p: 'str', v: 'x' }],
    ['fmt', { p: 'fmt', f: 'num', args: [{ p: 'const', v: 1 }] }],
    ['coord', { p: 'coord', space: 'screen', x: null, y: { p: 'screen', f: 'cy' } }],
    ['path', { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }] }],
    ['anchor', { p: 'anchor', base: { p: 'const', v: 1 }, dxPx: 4 }],
  ];
  const rejC = (plan, tag, cls, why) => {
    const r = validateScenePlanShape(plan, 1);
    assert.equal(r.ok, false, why);
    assert.match(r.error, new RegExp(`« ${tag} » hors classe ${cls}`), `${why} : raison ÉPINGLÉE`);
  };
  // scalar (r) / depthz (z) / geomN (n) / when — le contexte scalaire aux 6 tags
  for (const [tag, pv] of BADS) {
    rejC(withProp('dot', 'r', pv), tag, 'scalar', `dot.r × ${tag}`);
    rejC(withProp('dot', 'z', pv), tag, 'depthz', `dot.z × ${tag}`);
    rejC(withProp('poly', 'n', pv), tag, 'geomN', `poly.n × ${tag}`);
    if (tag === 'coord') {
      // when × coord : la ceinture AMONT coordOk:false (vctx) tire la première — la
      // même équivalence mesurée que T7F-walk-coord ; raison amont épinglée
      const rw = validateScenePlanShape({ ...vbase, nodes: [{ t: 'dot', parent: -1, key: null, when: pv, count: null, props: { at: AT } }] }, 1);
      assert.equal(rw.ok, false, 'when × coord');
      assert.match(rw.error, /coord : hors position de prop/, 'when × coord : raison amont (ceinture coordOk)');
    } else {
      rejC({ ...vbase, nodes: [{ t: 'dot', parent: -1, key: null, when: pv, count: null, props: { at: AT } }] }, tag, 'scalar', `when × ${tag}`);
    }
  }
  // paint (fill) : token/color EXEMPTS (paintAt), le reste scalaire
  for (const [tag, pv] of BADS) {
    if (tag === 'token') continue;
    rejC(withProp('dot', 'fill', pv), tag, 'paint', `dot.fill × ${tag}`);
  }
  // content (text) : str/fmt EXEMPTS à la racine (textAt), le reste scalaire
  for (const [tag, pv] of BADS) {
    if (tag === 'str' || tag === 'fmt') continue;
    rejC({ ...vbase, nodes: [{ t: 'text', parent: -1, key: null, when: null, count: null, props: { at: AT, content: pv } }] }, tag, 'content', `text.content × ${tag}`);
  }
  // coord : COMPOSANTES en contexte scalaire (componentPx)
  rejC(withProp('dot', 'at', { p: 'coord', space: 'data', x: { p: 'token', t: 'up' }, y: { p: 'const', v: 1 } }), 'token', 'coord', 'coord.x × token');
  rejC(withProp('dot', 'at', { p: 'coord', space: 'data', x: null, y: { p: 'str', v: 'x' } }), 'str', 'coord', 'coord.y × str');
  // récursions PROPRES des walkers de classe (descentes per/pair/anchor)
  rejC({ ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
    { t: 'dot', parent: 0, key: null, when: null, count: null, props: { at: AT, fill: { p: 'per', vals: [{ p: 'str', v: 'x' }, { p: 'color', v: 255 }] } } },
  ] }, 'str', 'paint', 'paint per[str] (descente per du walker paint)');
  rejC(withProp('dot', 'fill', { p: 'pair', a: { p: 'str', v: 'x' }, b: { p: 'color', v: 255 } }), 'str', 'paint', 'paint pair(str) (descente pair)');
  rejC(withProp('dot', 'at', { p: 'coord', space: 'data', x: null, y: { p: 'anchor', base: { p: 'token', t: 'up' }, dxPx: 4 } }), 'token', 'coord', 'anchor.base × token (descente anchor)');
  // purge V1-r1 (finding MED A-r1) : les 4 sous-branches de descente restantes, chacune
  // épinglée (mutants non-équivalents démontrés : pair routé content, per de content,
  // per de composante coord, côté-B de la paire coord)
  rejC({ ...vbase, nodes: [{ t: 'text', parent: -1, key: null, when: null, count: null, props: { at: AT, content: { p: 'pair', a: { p: 'str', v: 'a' }, b: { p: 'str', v: 'b' } } } }] }, 'str', 'content', 'content × pair(str,str) — la pair de content route SCALAIRE (textAt n\'a pas de case pair)');
  rejC({ ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
    { t: 'text', parent: 0, key: null, when: null, count: null, props: { at: AT, content: { p: 'per', vals: [{ p: 'token', t: 'up' }, { p: 'str', v: 'x' }] } } },
  ] }, 'token', 'content', 'content × per[token,…] (descente per du walker content)');
  rejC({ ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
    { t: 'dot', parent: 0, key: null, when: null, count: null, props: { at: { p: 'coord', space: 'data', x: null, y: { p: 'per', vals: [{ p: 'str', v: 'x' }, { p: 'const', v: 1 }] } } } },
  ] }, 'str', 'coord', 'coord.y × per[str,…] (descente per des composantes)');
  rejC(withProp('line', 'at', { p: 'pair', a: { p: 'coord', space: 'screen', x: null, y: { p: 'screen', f: 'cy' } }, b: { p: 'coord', space: 'data', x: null, y: { p: 'token', t: 'up' } } }), 'token', 'coord', 'pair segment × coord-B fautive (côté B de la récursion pair)');
  // purge V1-r2 (MED A-r2, énumération systématique 17 branches) : les 2 MIROIRS —
  // paint-pair côté-B (LE côté que le pack évalue : paintAt settle b) et coord-pair
  // côté-A (un segment évalue ses DEUX extrémités, scene-pack:431-432)
  rejC(withProp('dot', 'fill', { p: 'pair', a: { p: 'color', v: 255 }, b: { p: 'str', v: 'x' } }), 'str', 'paint', 'paint pair(ok, str-B) — le côté ÉVALUÉ au pack (settle b)');
  rejC(withProp('line', 'at', { p: 'pair', a: { p: 'coord', space: 'data', x: null, y: { p: 'token', t: 'up' } }, b: { p: 'coord', space: 'screen', x: null, y: { p: 'screen', f: 'cy' } } }), 'token', 'coord', 'pair segment × coord-A fautive (les deux extrémités sont évaluées)');
  // contrôles bilatéraux : chaque classe accepte SES formes du pack
  const okC = (plan, why) => { const r = validateScenePlanShape(plan, 1); assert.equal(r.ok, true, `${why}${r.ok ? '' : ` — ${r.error}`}`); };
  okC(withProp('dot', 'r', { p: 'gen', g: 'noise', args: [] }), 'scalar : gen');
  okC(withProp('dot', 'r', { p: 'dur', ms: 500 }), 'scalar : dur (arg de temps)');
  okC(withProp('dot', 'z', { p: 'lastBar' }), 'depthz : lastBar');
  okC(withProp('dot', 'fill', { p: 'token', t: 'up' }), 'paint : token');
  okC(withProp('dot', 'fill', { p: 'color', v: 255 }), 'paint : color');
  okC(withProp('dot', 'fill', { p: 'feed', col: 0 }), 'paint : colonne couleur');
  okC(withProp('dot', 'fill', { p: 'pair', a: { p: 'token', t: 'up' }, b: { p: 'token', t: 'down' } }), 'paint : pair de tokens (anim)');
  okC({ ...vbase, nodes: [{ t: 'text', parent: -1, key: null, when: null, count: null, props: { at: AT, content: { p: 'str', v: 'x' } } }] }, 'content : str');
  okC({ ...vbase, nodes: [{ t: 'text', parent: -1, key: null, when: null, count: null, props: { at: AT, content: { p: 'feed', col: 0 } } }] }, 'content : scalaire (String(s))');
  okC(withProp('dot', 'at', { p: 'coord', space: 'data', x: null, y: { p: 'anchor', base: { p: 'screen', f: 'cy' }, dxPx: -8 } }), 'coord : anchor(screen) en composante');
  // INFO-3 B-r2 : l'acceptation des per LÉGAUX sous les walkers de classe, committée
  // (garde contre un futur sur-serrage des descentes per — plus incidental-par-goldens)
  okC({ ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
    { t: 'text', parent: 0, key: null, when: null, count: null, props: { at: AT, content: { p: 'per', vals: [{ p: 'str', v: 'a' }, { p: 'str', v: 'b' }] } } },
  ] }, 'content : per[str,str] par-rangée LÉGAL');
  okC({ ...vbase, budgets: { ops: 2, instances: 2 }, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} },
    { t: 'dot', parent: 0, key: null, when: null, count: null, props: { at: { p: 'coord', space: 'data', x: null, y: { p: 'per', vals: [{ p: 'const', v: 1 }, { p: 'const', v: 2 }] } } } },
  ] }, 'coord : per[const,const] en composante LÉGAL');
  okC({ ...vbase, nodes: [{ t: 'dot', parent: -1, key: { p: 'str', v: 'k' }, when: null, count: null, props: { at: AT } }] }, 'keyid : PAS de règle (jamais évalué au pack — documenté)');
});

test('draw T7F V2 — repeat-trio : {opacity,rotate,scale} HONORÉS, le reste = unsup net (le silent-drop est mort)', () => {
  // V2 (ruling owner) : le packer accumulait DÉJÀ les fx de tout parent (groupFx) —
  // seul le producteur jetait les props de repeat en silence (T6 purge A, sonde P5).
  // Trio + stagger honorés (stagger : UNION T5-CORE 2026-07-17, le contrat
  // d'animation cadence les instances d'un repeat staggé — AN-6/AN-10) ;
  // at/blend/clip = unsup NET ; per-barre = unsup statique
  // (staticPosPV, table T6) ; k-dépendant = per par-rangée, rangée 0 au pack (la
  // même limitation consignée que group-dans-repeat, à typer T7).
  const trio = scene('repeat 3 as k {\n  opacity: 0.5\n  rotate: 15\n  scale: 2\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.deepEqual([trio.h.unsups, diagCodes(trio.h)], [[], []], 'trio const = légal');
  const rep = trio.plan.nodes.find((x) => x.t === 'repeat');
  assert.deepEqual(rep.props, { opacity: { p: 'const', v: 0.5 }, rotate: { p: 'const', v: 15 }, scale: { p: 'const', v: 2 } }, 'le trio est ATTACHÉ (plus de silent-drop)');
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(trio.plan)), trio.plan.feeds).ok, true, 'round-trip');
  const at = scene('repeat 3 as k {\n  at: (screen.cx, screen.cy)\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.equal(at.h.unsups.length, 1);
  assert.match(at.h.unsups[0], /at de repeat hors v1 — \{opacity, rotate, scale, stagger\} seuls/, 'at (pivot) = unsup net actionnable');
  // UNION T5-CORE : stagger HONORÉ sur repeat (stag = spread/(count−1), settle à la
  // DERNIÈRE instance — AN-6/AN-10 scene-anim-runtime) ; drapeau nu et valué, parité group.
  const stag = scene('repeat 3 as k {\n  stagger\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.deepEqual([stag.h.unsups, diagCodes(stag.h)], [[], []], 'stagger (drapeau nu) légal sur repeat — union T5-CORE');
  assert.deepEqual(stag.plan.nodes.find((x) => x.t === 'repeat').props.stagger, { p: 'const', v: 1 }, 'drapeau nu = const 1 (parité group)');
  const stagV = scene('repeat 3 as k {\n  stagger: 0.4\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.deepEqual(stagV.plan.nodes.find((x) => x.t === 'repeat').props.stagger, { p: 'const', v: 0.4 }, 'stagger valué ATTACHÉ');
  assert.equal(validateScenePlanShape(JSON.parse(encodeScenePlan(stagV.plan)), stagV.plan.feeds).ok, true, 'round-trip stagger (le plan que consomme AN-6)');
  const stagPb = scene('repeat 3 as k {\n  stagger: close\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.match(stagPb.h.unsups[0] ?? '', /repeat\.stagger per-barre — position STATIQUE/, 'stagger per-barre = statique (la cadence est un MÉTA, CONTAINER_STATIC_PROPS)');
  // T6R.b b4 : le trio per-barre est ROUVERT (fxDyn au packer — per-instance,
  // descendant statique à la barre LIVE, extension B') ; stagger RESTE statique.
  const pb = scene('repeat 3 as k {\n  opacity: since(close > open)\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.deepEqual([pb.h.unsups, diagCodes(pb.h)], [[], []], 'repeat.opacity per-barre = ROUVERT (T6R.b b4)');
  // REACHABILITY (V2-r2) : les srcs des pins d'attache sont INFER-CLEAN — le lien
  // que toute la chaîne V2 n'avait pas (scene() bypasse l'infer ; le driver prod gate
  // sur les diags AVANT le lowering — un pin d'attache sans ce lien pinne du code mort)
  const inferClean = (src) => {
    const inf = inferProgram(lowerProgram(src, parseFlux(src).tree));
    // NB : le champ est `diagnostics` — un `.diags ?? []` rendrait ce pin VACUEUX
    // (toujours vide), il passerait même sur le parent cassé (vécu V2-r2)
    assert.deepEqual(inf.diagnostics.map((d) => d.code), [], `infer-clean : ${src.slice(0, 50)}`);
  };
  inferClean('repeat 3 as k {\n  opacity: 0.5\n  rotate: 15\n  scale: 2\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  inferClean('repeat 3 as k {\n  opacity: 0.3 + k / 10\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  // et l'infer REJETTE désormais par-clé avec le message actionnable (schéma REPEAT_PROPS)
  {
    const inf = inferProgram(lowerProgram('repeat 2 as k {\n  at: (screen.cx, screen.cy)\n  dot { at: (bar.i, close), r: 4 }\n}', parseFlux('repeat 2 as k {\n  at: (screen.cx, screen.cy)\n  dot { at: (bar.i, close), r: 4 }\n}').tree));
    assert.ok(inf.diagnostics.some((d) => /prop inconnue « at » sur repeat — props légales : opacity rotate scale/.test(d.message ?? '')), 'infer : rejet par-clé actionnable');
  }
  // A-r3 (3e jambe de la matrice per-barre) : scale aussi — ROUVERT b4
  const scPb = scene('repeat 2 as k {\n  scale: rsi(close, 14)\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.deepEqual([scPb.h.unsups, diagCodes(scPb.h)], [[], []], 'repeat.scale per-barre = ROUVERT (T6R.b b4, 3e jambe)');
  const kd = scene('repeat 3 as k {\n  opacity: 0.3 + k / 10\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.deepEqual([kd.h.unsups, diagCodes(kd.h)], [[], []]);
  const kdRep = kd.plan.nodes.find((x) => x.t === 'repeat');
  assert.equal(kdRep.props.opacity.p, 'per', 'k-dépendant = per par-rangée (rangée 0 au pack — limitation consignée)');
  assert.equal(kdRep.props.opacity.vals.length, 3);
  // purge V2-r1 (HIGH A-r1) : le kd DOIT traverser le PIPELINE ENTIER — compile (le
  // modèle de rangées des props PROPRES d'un repeat inclut son count, miroir
  // validateur) puis pack (per lu à row=0, rangée-0 consignée). Le pin producteur-seul
  // était le trou exact du corollaire V0-r2 (« reachability = pipeline réel »).
  {
    const prog = compileDrawProgram(JSON.parse(encodeScenePlan(kd.plan))); // ne jette pas
    const sceneM = materializeDrawScene(prog, Array.from({ length: kd.plan.feeds }, () => Float64Array.from({ length: 8 }, (_, i) => 50 + i)), 8);
    const draws = packScene(sceneM, { i0: 0, i1: 8, sx: 10, tx: 40, sy: -2, ty: 400, rect: { x: 40, y: 20, w: 600, h: 300 } }, { glyph: () => null, asset: () => null, token: () => 0x8899aaff });
    assert.ok(draws.length >= 1, 'le kd PACKE (rangée-0)');
    // nested : per vals ≡ produit (2×2) au nœud INTERNE — compile aligné aussi
    const nested2 = scene('repeat 2 as i {\n  repeat 2 as j {\n    opacity: 0.2 + j / 10\n    dot { at: (bar.i, close), r: 3 + i + j }\n  }\n}');
    assert.deepEqual([nested2.h.unsups, diagCodes(nested2.h)], [[], []]);
    compileDrawProgram(JSON.parse(encodeScenePlan(nested2.plan))); // per[4] ≡ 2×2 — ne jette pas
    // forge bilatérale AU COMPILE : vals ≠ rangées jette toujours (défense fail-closed)
    const forged = JSON.parse(encodeScenePlan(kd.plan));
    forged.nodes.find((x) => x.t === 'repeat').props.opacity.vals.pop();
    assert.throws(() => compileDrawProgram(forged), /per 2 vals ≠ rangées de repeat 3/, 'compile : per ≠ rangées = throw net');
  }
  // validateur : trio forgé const = clé légale ; les ex-clés GROUP forgées = hors modèle
  const vb = { v: SCENE_PLAN_VER, feeds: 0, pools: [], events: [], ambient: [], budgets: { ops: 2, instances: 2 } };
  const mkRep = (props) => ({ ...vb, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props },
    { t: 'dot', parent: 0, key: null, when: null, count: null, props: {} },
  ] });
  assert.equal(validateScenePlanShape(mkRep({ opacity: { p: 'const', v: 0.5 } }), 0).ok, true);
  const rBlend = validateScenePlanShape(mkRep({ blend: { p: 'token', t: 'add' } }), 0);
  assert.equal(rBlend.ok, false);
  assert.match(rBlend.error, /clé « blend » hors modèle de repeat/, 'blend forgé sur repeat = hors modèle (V2)');
  // MATRICE complète des clés GROUP-seules → unsup net (les 3 depuis l'union
  // T5-CORE : at ci-dessus + blend/clip ici — stagger a rejoint le modèle repeat)
  for (const src of ['blend: add', 'clip']) {
    const r = scene(`repeat 2 as k {\n  ${src}\n  dot { at: (bar.i, close), r: 4 + k }\n}`);
    assert.equal(r.h.unsups.length, 1, `${src} : unsup net`);
    assert.match(r.h.unsups[0], /de repeat hors v1 — \{opacity, rotate, scale, stagger\} seuls/, src);
  }
  // MATRICE trio × per-barre : ROUVERT b4 aux 3 jambes (opacity/rotate/scale — fxDyn)
  const rotPb = scene('repeat 2 as k {\n  rotate: rsi(close, 14)\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.deepEqual([rotPb.h.unsups, diagCodes(rotPb.h)], [[], []], 'repeat.rotate per-barre = ROUVERT (T6R.b b4, 2e jambe)');
  // CORNER : repeat 0 s'évanouit AVANT les props (0 rangée ⇒ 0 nœud, 0 unsup — l'ordre
  // vanish-avant-props est le contrat r17, pinné pour prévenir la surprise)
  const zero = scene('repeat 0 as k {\n  at: (screen.cx, screen.cy)\n  dot { at: (bar.i, close), r: 4 + k }\n}');
  assert.deepEqual([zero.h.unsups, (zero.plan?.nodes ?? []).length], [[], 0], 'repeat 0 : vanish avant props');
  // CORNER : repeat SANS enfant canvas = pas de nœud repeat ⇒ props jamais traitées (même classe vanish)
  const noCanvas = scene('repeat 2 as k {\n  at: (screen.cx, screen.cy)\n  s = close + k\n}\ndot { at: (bar.i, close), r: 4 }');
  assert.deepEqual(noCanvas.h.unsups, [], 'repeat sans canvas : pas de nœud, pas d\'unsup (vanish)');
  // EDGE : repeat IMBRIQUÉ — trio attaché au nœud INTERNE aussi
  const nested = scene('repeat 2 as i {\n  repeat 2 as j {\n    opacity: 0.5\n    dot { at: (bar.i, close), r: 3 + i + j }\n  }\n}');
  const inner = nested.plan.nodes.filter((x) => x.t === 'repeat')[1];
  assert.deepEqual(inner.props.opacity, { p: 'const', v: 0.5 }, 'trio attaché au repeat imbriqué');
  // VALIDATEUR : per sur les props PROPRES du repeat — rangées ≡ count DU nœud (m inclut
  // son propre count), bilatéral exact
  const perOwn = (nvals) => ({ ...vb, nodes: [
    { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: { opacity: { p: 'per', vals: Array.from({ length: nvals }, () => ({ p: 'const', v: 0.5 })) } } },
    { t: 'dot', parent: 0, key: null, when: null, count: null, props: {} },
  ] });
  assert.equal(validateScenePlanShape(perOwn(2), 0).ok, true, 'per ≡ count sur les props propres du repeat');
  const rPer = validateScenePlanShape(perOwn(3), 0);
  assert.equal(rPer.ok, false);
  assert.match(rPer.error, /per : 3 vals ≠ 2 rangées/, 'per ≠ count : rejeté, raison épinglée');
});

test('draw T6.c — surrogates : LES QUATRE BORNES exactes (trouvées au sweep — d800/dbff × dc00/dfff)', () => {
  // le sweep mécanique a montré la matrice T6.b aveugle aux bornes HAUTES (\udbff/\udfff)
  // et aux paires extrêmes — chaque comparaison de la machine a désormais son pin bilatéral
  const withStr = (v) => ({
    v: SCENE_PLAN_VER, feeds: 0, pools: [], events: [], ambient: [],
    budgets: { ops: 1, instances: 1 },
    nodes: [{ t: 'text', parent: -1, key: null, when: null, count: null, props: { content: { p: 'str', v } } }],
  });
  const ok = (v, why) => assert.equal(validateScenePlanShape(withStr(v), 0).ok, true, why);
  const ko = (v, why) => {
    const r = validateScenePlanShape(withStr(v), 0);
    assert.equal(r.ok, false, why);
    assert.match(r.error, /surrogate isolé/, why);
  };
  ko('a\udbffb', 'haute BORNE HAUTE isolée (dbff — le sweep l’a montrée aveugle)');
  ko('a\udfffb', 'basse BORNE HAUTE isolée (dfff)');
  ko('a\udbff', 'dbff en FIN de string');
  ok('a\ud800\udc00b', 'paire aux bornes BASSES exactes (U+10000)');
  ok('a\udbff\udfffb', 'paire aux bornes HAUTES exactes (U+10FFFF)');
  ok('a\ud800\udfffb', 'paire mixte (basse à dfff exact)');
  ko('a\ud800\ud800b', 'deux hautes de suite = isolée (lo hors [dc00,dfff])');
});

// ── T6R.a — show() : sanitisation des diagnostics (§6quinquies #2) ───────────────────
// Une valeur FORGÉE montrée dans un message de rejet voyage jusqu'au loader — les unités
// hostiles sont ÉCHAPPÉES \uXXXX (classes = MIROIR EXACT de planStrViolation, prouvé
// mécaniquement ci-dessous) ; le légal passe VERBATIM (les motifs épinglés ne bougent
// pas) ; borne 64 par ATOMES (jamais une paire ni un échappement coupés).

test('draw T6R.a — show() : hostiles échappés (miroir planStrViolation), légal verbatim, borne 64 par atomes', () => {
  const mk = () => JSON.parse(encodeScenePlan(scene('dot { at: (bar.i, close), fill: up }').plan));
  const diagFor = (t) => {
    const m = mk();
    m.nodes[0].props.fill.t = t;
    const v = validateScenePlanShape(m, m.feeds);
    assert.equal(v.ok, false, 'le nom forgé est rejeté (allowlist)');
    return v.error;
  };
  // 1) une unité représentative PAR CLASSE hostile — échappée, brute ABSENTE, et la classe
  //    est rejetée par planStrViolation (le miroir prouvé, jamais deux listes qui dérivent)
  for (const cp of [0x0000, 0x000a, 0x001f, 0x007f, 0x009f, 0x061c, 0x200e, 0x200f, 0x202a, 0x202e, 0x2066, 0x2069, 0xd800, 0xdfff]) {
    const ch = String.fromCharCode(cp);
    assert.notEqual(planStrViolation(ch), null, `miroir : U+${cp.toString(16)} rejeté à la frontière`);
    const err = diagFor(`up${ch}x`);
    const esc = '\\u' + cp.toString(16).toUpperCase().padStart(4, '0');
    assert.ok(err.includes(esc), `échappement ${esc} présent`);
    assert.ok(!err.includes(ch), `unité brute U+${cp.toString(16)} ABSENTE du diagnostic`);
  }
  // 2) légal : accents, CJK, RTL NATUREL, paire emoji — verbatim (et légal à la frontière)
  for (const s of ['héllo', '日本', 'שלום', '🚀']) {
    assert.equal(planStrViolation(s), null, `miroir : « ${s} » légal à la frontière`);
    assert.ok(diagFor(`nope-${s}`).includes(`nope-${s}`), `« ${s} » verbatim`);
  }
  // 3) borne 64 : 100×a → exactement 64 montrés
  const err100 = diagFor('a'.repeat(100));
  assert.ok(err100.includes('a'.repeat(64)) && !err100.includes('a'.repeat(65)), 'borne 64 exacte');
  // 4) atome ÉCHAPPEMENT au bord : 63×a + bidi (6 unités ne rentrent pas) → coupé NET à 63
  const err63 = diagFor('a'.repeat(63) + '‮' + 'zzz');
  assert.ok(err63.includes('« ' + 'a'.repeat(63) + ' »'), 'jamais un échappement partiel au bord');
  // 5) atome PAIRE au bord : 63×a + 🚀 → la paire ENTIÈRE tombe, zéro surrogate isolé émis
  //    (l'ancien String(v).slice(0,64) COUPAIT la paire — le diagnostic portait un isolé)
  const errPair = diagFor('a'.repeat(63) + '🚀');
  const shown = errPair.match(/« (.*) »/)[1];
  assert.equal(shown, 'a'.repeat(63), 'paire jamais coupée');
  assert.ok(!/[\ud800-\udfff]/.test(shown), 'zéro surrogate isolé dans le diagnostic');
});

test('draw T6R.a purge r3 — les sites-FRÈRES du schéma échappent AUSSI (clés/tags/version/feeds/parent forgés — invariant §6quinquies #2 TOTAL)', () => {
  const mk = () => JSON.parse(encodeScenePlan(scene('dot { at: (bar.i, close), fill: up }').plan));
  const errOf = (mut) => {
    const m = mk();
    const fc = m.feeds; // sinkFeedCols = paramètre CONFIANCE (le loader passe le compte du sink RÉEL,
    mut(m); //            jamais le méta forgé) — capturé AVANT la mutation
    const v = validateScenePlanShape(m, fc);
    assert.equal(v.ok, false, 'la forge est rejetée');
    return v.error;
  };
  // bidi RLO + surrogate isolé dans CHAQUE position de schéma — échappés, JAMAIS bruts
  // (A-r3 F1 : 8 sites interpolaient le forgé brut en contournant show())
  const cases = [
    ['clé top-level', (m) => { m['k‮z\ud800'] = 1; }],
    ['version', (m) => { m.v = 'sp‮v1\ud800'; }],
    ['feeds non-number', (m) => { m.feeds = 'f‮z\ud800'; }],
    ['tag de PV', (m) => { m.nodes[0].props.fill = { p: 'bad‮tag\ud800' }; }],
    ['clé de PV', (m) => { m.nodes[0].props.fill['k‮z\ud800'] = 1; }],
    ['clé de nœud', (m) => { m.nodes[0]['k‮z\ud800'] = 1; }],
    ['tag de nœud', (m) => { m.nodes[0].t = 'bad‮tag\ud800'; }],
    ['parent non-number', (m) => { m.nodes[0].parent = 'p‮z\ud800'; }],
    // purge r4 (A-r4-F1) : les 4 sites au-delà de la troncature du sweep r3
    ['tag d\'action', (m) => { m.ambient.push({ a: 'X‮Y\ud800Z' }); }],
    ['cap de pool', (m) => { m.nodes.push({ t: 'dot', parent: -1, key: null, when: null, count: null, props: {} }); m.pools.push({ prim: m.nodes.length - 1, cap: 'X‮Y\ud800Z', mode: { m: 'spawn' } }); }],
    ['mode de pool', (m) => { m.nodes.push({ t: 'dot', parent: -1, key: null, when: null, count: null, props: {} }); m.pools.push({ prim: m.nodes.length - 1, cap: 256, mode: { m: 'X‮Y\ud800Z' } }); }],
    ['déclencheur d\'événement', (m) => { m.events.push({ on: { e: 'X‮Y\ud800Z' }, do: [] }); }],
  ];
  for (const [label, mut] of cases) {
    const err = errOf(mut);
    assert.ok(err.includes('\\u202E'), `${label} : bidi échappé \\u202E présent`);
    assert.ok(err.includes('\\uD800'), `${label} : surrogate échappé \\uD800 présent`);
    assert.ok(!err.includes('‮'), `${label} : RLO brut ABSENT`);
    assert.ok(!/[\ud800-\udfff]/.test(err), `${label} : zéro surrogate isolé brut`);
  }
});

// ── T7.a — bornes de MAGNITUDE du plan (ruling owner « borne au validateur ») ──

test('draw T7.a — théorème de F64-finitude : les bornes composent sous DBL_MAX', () => {
  // pire terme d'assemblage à consts émis-bornés : |const| × Π scale const ≤ ABS × CHAIN ;
  // marge ×4 pour les sommes de termes (xfPoint : pivot + R·S·(p − pivot))
  const worst = SCENE_CONST_ABS_MAX * SCENE_SCALE_CHAIN_MAX;
  assert.equal(Number.isFinite(worst), true);
  assert.equal(worst * 4 < Number.MAX_VALUE, true, 'marge sommes : 4 termes pire-cas restent finis');
  // cohérence de la famille : aucune borne annexe ne dépasse la borne const générale
  assert.ok(SCENE_BAR_DX_MAX <= SCENE_CONST_ABS_MAX);
  assert.ok(SCENE_DUR_MS_MAX <= SCENE_CONST_ABS_MAX);
  assert.ok(SCENE_SPAN_BARS_MAX <= SCENE_CONST_ABS_MAX);
});

test('draw T7.a — validateur : bornes de magnitude aux frontières EXACTES (motif épinglé)', () => {
  const { plan } = scene('dot { at: (bar.i, close), r: 4, life: 2s }');
  const forge = (mut) => { const x = JSON.parse(encodeScenePlan(plan)); mut(x); return validateScenePlanShape(x, plan.feeds); };
  // à la borne : PASSE (l'off-by-one > ne mord que là — patron A-F2 r10)
  const okCases = [
    ['const à +borne', (x) => { x.nodes[0].props.r = { p: 'const', v: SCENE_CONST_ABS_MAX }; }],
    ['const à −borne', (x) => { x.nodes[0].props.r = { p: 'const', v: -SCENE_CONST_ABS_MAX }; }],
    ['dur à la borne', (x) => { x.nodes[0].props.life = { p: 'dur', ms: SCENE_DUR_MS_MAX }; }],
    ['span à la borne', (x) => { x.nodes[0].props.life = { p: 'span', bars: SCENE_SPAN_BARS_MAX }; }],
    ['bar dx à −borne', (x) => { x.nodes[0].props.at = { p: 'coord', x: { p: 'bar', dx: -SCENE_BAR_DX_MAX }, y: { p: 'const', v: 1 }, space: 'data' }; }],
    ['anchor dxPx à la borne', (x) => { x.nodes[0].props.at = { p: 'coord', x: null, y: { p: 'anchor', base: { p: 'const', v: 1 }, dxPx: SCENE_CONST_ABS_MAX }, space: 'data' }; }],
    ['époque ms légale en coord', (x) => { x.nodes[0].props.at = { p: 'coord', x: { p: 'const', v: 1_721_000_000_000 }, y: { p: 'const', v: 50_000 }, space: 'data' }; }],
  ];
  for (const [label, mut] of okCases) {
    const r = forge(mut);
    assert.equal(r.ok, true, `borne exacte « ${label} » DOIT passer — ${JSON.stringify(r)}`);
  }
  // au-delà : REJET, et pour la RAISON magnitude (leçon corrupteur — jamais ok=false-par-ailleurs)
  const koCases = [
    ['const au-delà (+ulp)', (x) => { x.nodes[0].props.r = { p: 'const', v: SCENE_CONST_ABS_MAX * (1 + Number.EPSILON) }; }],
    ['const au-delà (négatif)', (x) => { x.nodes[0].props.r = { p: 'const', v: -SCENE_CONST_ABS_MAX * (1 + Number.EPSILON) }; }],
    ['dur au-delà', (x) => { x.nodes[0].props.life = { p: 'dur', ms: SCENE_DUR_MS_MAX + 1 }; }],
    ['span au-delà', (x) => { x.nodes[0].props.life = { p: 'span', bars: SCENE_SPAN_BARS_MAX + 1 }; }],
    ['bar dx au-delà', (x) => { x.nodes[0].props.at = { p: 'coord', x: { p: 'bar', dx: SCENE_BAR_DX_MAX + 1 }, y: { p: 'const', v: 1 }, space: 'data' }; }],
    ['anchor dxPx au-delà', (x) => { x.nodes[0].props.at = { p: 'coord', x: null, y: { p: 'anchor', base: { p: 'const', v: 1 }, dxPx: -(SCENE_CONST_ABS_MAX * (1 + Number.EPSILON)) }, space: 'data' }; }],
    // le choke est UNIFORME : la même borne mord un const NICHÉ (mod, args de gen)
    ['const niché sous mod', (x) => { x.nodes[0].props.r = { p: 'mod', op: '+', a: { p: 'const', v: 9e15 }, b: { p: 'const', v: 1 } }; }],
    ['const niché en arg de gen', (x) => { x.nodes[0].props.r = { p: 'gen', g: 'noise', args: [{ p: 'const', v: 9e15 }] }; }],
  ];
  for (const [label, mut] of koCases) {
    const r = forge(mut);
    assert.equal(r.ok, false, `forge « ${label} » DOIT être rejetée`);
    assert.match(r.error, /magnitude T7\.a/, `${label} : la RAISON est la magnitude — ${r.error}`);
  }
});

test('draw T7.a — validateur : chaîne de scale const bornée au PRODUIT (mod-× forgé compté)', () => {
  const g = (parent, scalePV) => ({ t: 'group', parent, key: null, when: null, count: null, props: scalePV === null ? {} : { scale: scalePV } });
  const C = (v) => ({ p: 'const', v });
  const mk = (scale3) => ({
    v: SCENE_PLAN_VER,
    nodes: [g(-1, C(1e15)), g(0, C(1e15)), g(1, scale3), { t: 'dot', parent: 2, key: null, when: null, count: null, props: {} }],
    events: [], pools: [], ambient: [], feeds: 0, budgets: { ops: 4, instances: 1 },
  });
  // 1e15 × 1e15 = borne EXACTE (les deux jambes calculent le MÊME double) : passe
  assert.equal(validateScenePlanShape(mk(null), 0).ok, true, 'produit à la borne : passe');
  const over = validateScenePlanShape(mk(C(1.1)), 0);
  assert.equal(over.ok, false);
  assert.match(over.error, /chaîne de scale/, over.error);
  // un mod{×} FORGÉ de consts chacun légaux est compté par le fold arithmétique pire-cas
  // (le producteur folde les tout-const — cette forme n'existe qu'en forge). Le mod est
  // le SEUL moteur du dépassement (1e15 × [1e10×1e10] = 1e35) : un fold dégénéré en
  // max-de-feuilles donnerait 1e15 × 1e10 = 1e25 ≤ borne et la forge passerait —
  // l'assertion tue ce mutant (adéquation du site, pas un doublon du cas const).
  const mk2 = (scale2) => ({
    v: SCENE_PLAN_VER,
    nodes: [g(-1, C(1e15)), g(0, scale2), { t: 'dot', parent: 1, key: null, when: null, count: null, props: {} }],
    events: [], pools: [], ambient: [], feeds: 0, budgets: { ops: 3, instances: 1 },
  });
  const modMul = validateScenePlanShape(mk2({ p: 'mod', op: '*', a: C(1e10), b: C(1e10) }), 0);
  assert.equal(modMul.ok, false, 'mod{×, 1e10, 1e10} forgé = ×1e20 sur la chaîne (1e35 > borne)');
  assert.match(modMul.error, /chaîne de scale/);
  // témoin : le même mod en + reste sous la borne (2e10) — le fold distingue les ops
  assert.equal(validateScenePlanShape(mk2({ p: 'mod', op: '+', a: C(1e10), b: C(1e10) }), 0).ok, true);
});

test('draw T7.a — producteur : magnitudes en diag PROPRE (jamais l’auto-check)', () => {
  const cases = [
    ['const littéral', 'dot { at: (bar.i, close), r: 1e16 }', /hors gamme du plan/],
    ['const-foldée', 'dot { at: (bar.i, close), r: 1e8 * 1e8 }', /hors gamme du plan/],
    ['pourcentage', 'dot { at: (bar.i, close), opacity: 999999999999999999% }', /hors gamme du plan/],
    ['littéral px en valeur', 'dot { at: (bar.i, close), r: 1e300px }', /hors gamme du plan/],
    ['ancre ± Npx', 'text "x" { at: (bar.i, high + 1e300px), size: 10 }', /Npx hors gamme du plan/],
    ['durée', 'dot { at: (bar.i, close), life: 1e13s }', /borne du plan/],
    ['peephole bar.i ± k', 'dot { at: (bar.i + 2000000, close), r: 3 }', /magnitude T7\.a/],
    ['ease appliquée', 'dot { at: (bar.i, close), r: tween(1 -> 2, 2s, outBack(1e16)) }', /ease outBack.*hors gamme/],
  ];
  for (const [label, src, motif] of cases) {
    const { h } = scene(src);
    assert.ok(diagCodes(h).includes('ErrArg'), `${label} : ErrArg attendu — ${JSON.stringify(h.diags)}`);
    assert.match(h.diags.map((d) => d.msg).join('\n'), motif, label);
  }
  // témoin de légalité : une époque ms en coordonnée x reste dans la gamme (zéro diag)
  const ok = scene('dot { at: (1721000000000, close), r: 3 }');
  assert.deepEqual(diagCodes(ok.h), [], JSON.stringify(ok.h.diags));
  assert.notEqual(ok.plan, null);
});

test('draw T7.a — producteur : chaîne de scale const bornée à finish() (diag net, borne exacte passe)', () => {
  const over = scene('group { scale: 1e15\n  group { scale: 1e15\n    group { scale: 2\n      dot { at: (bar.i, close), r: 3 }\n    }\n  }\n}');
  assert.ok(diagCodes(over.h).includes('ErrArg'), JSON.stringify(over.h.diags));
  assert.match(over.h.diags.map((d) => d.msg).join('\n'), /chaîne de scale/);
  const at = scene('group { scale: 1e15\n  group { scale: 1e15\n    dot { at: (bar.i, close), r: 3 }\n  }\n}');
  assert.deepEqual(diagCodes(at.h), [], 'produit à la borne EXACTE : zéro diag');
  assert.notEqual(at.plan, null);
});

test('draw T7.a — ratification geomN : n = const ENTIER 3..POLY_N_MAX au validateur (forge)', () => {
  const { plan } = scene('poly { at: (bar.i, close), n: 5, r: 6 }');
  const forge = (mut) => { const x = JSON.parse(encodeScenePlan(plan)); mut(x); return validateScenePlanShape(x, plan.feeds); };
  for (const [label, pv] of [
    ['n = feed (per-instance fractionnaire au pack)', { p: 'feed', col: 0 }],
    ['n fractionnaire', { p: 'const', v: 5.5 }],
    ['n = 2 (sous plancher)', { p: 'const', v: 2 }],
    ['n = 65 (sur POLY_N_MAX)', { p: 'const', v: 65 }],
    ['n = null', { p: 'const', v: null }],
  ]) {
    const r = forge((x) => { x.nodes[0].props.n = pv; });
    assert.equal(r.ok, false, `forge « ${label} » DOIT être rejetée`);
    assert.match(r.error, /ratification T7\.a/, `${label} — ${r.error}`);
  }
  assert.equal(forge((x) => { x.nodes[0].props.n = { p: 'const', v: 64 }; }).ok, true, 'borne exacte 64 passe');
  assert.equal(forge((x) => { x.nodes[0].props.n = { p: 'const', v: 3 }; }).ok, true, 'borne exacte 3 passe');
});

// ── T7.a a2 — schémas d'args gen/fmt (forme ÉMISE) : complétude + arités + slots ──

test('draw T7.a — complétude des schémas : noms ≡ schémas (patron TAG_KERNELS)', () => {
  assert.deepEqual(Object.keys(SCENE_GEN_SCHEMA).sort(), [...SCENE_GEN_NAMES].sort(),
    'SCENE_GEN_NAMES ≡ clés de SCENE_GEN_SCHEMA — un nom FUTUR sans schéma rougit ICI, jamais au paint');
  assert.deepEqual(Object.keys(SCENE_FMT_SCHEMA).sort(), [...SCENE_FMT_NAMES].sort(),
    'SCENE_FMT_NAMES ≡ clés de SCENE_FMT_SCHEMA');
});

test('draw T7.a — validateur : schémas d’args (arités, slots, forme émise des eases)', () => {
  const { plan } = scene('dot { at: (bar.i, close), r: 4 }');
  const forge = (mut) => { const x = JSON.parse(encodeScenePlan(plan)); mut(x); return validateScenePlanShape(x, plan.feeds); };
  const C1 = { p: 'const', v: 1 };
  const P1 = { p: 'pair', a: C1, b: C1 };
  const G = (g, ...args) => ({ p: 'gen', g, args });
  const setR = (pv) => (x) => { x.nodes[0].props.r = pv; };
  // au-delà/hors-slot : REJET pour la raison SCHÉMA (chaque branche du vérificateur)
  const ko = [
    ['now avec arg (arité 0)', G('now', C1)],
    ['wave arité 2', G('wave', G('sin'), C1)],
    ['wave slot 0 ≠ wavegen', G('wave', G('linear'), C1, { p: 'dur', ms: 100 })],
    ['spring arité 3', G('spring', C1, C1, C1)],
    ['spring slot scalar = pair', G('spring', P1)],
    ['tween arité 0', G('tween')],
    ['tween slot 0 ≠ pair', G('tween', C1)],
    ['tween ease ≠ easegen', G('tween', P1, { p: 'dur', ms: 100 }, G('noise'))],
    ['sweep slot durlike = pair', G('sweep', P1, P1)],
    ['outBack arité 2 (lens 0/1)', G('outBack', C1, C1)],
    ['outBack const null', G('outBack', { p: 'const', v: null })],
    ['cubicBezier arité 3 (lens 0/4)', G('cubicBezier', C1, C1, C1)],
    ['lerp arité 2', G('lerp', C1, C1)],
    ['fmt.num arité 0', { p: 'fmt', f: 'num', args: [] }],
    ['fmt.time motif ≠ str', { p: 'fmt', f: 'time', args: [C1, C1] }],
  ];
  for (const [label, pv] of ko) {
    const r = forge(setR(pv));
    assert.equal(r.ok, false, `forge « ${label} » DOIT être rejetée`);
    assert.match(r.error, /schéma T7\.a/, `${label} : la RAISON est le schéma — ${r.error}`);
  }
  // MIROIR DE L'ÉMISSION (pin de doctrine) : l'ease NUE ré-encodée gen-0 par le
  // lowering (T7F V0 scellé) VALIDE — y compris pour une ease à paramètres ; la
  // forme appliquée aussi
  for (const [label, pv] of [
    ['outBack gen-0 (ré-encodage tween-ease)', G('outBack')],
    ['outBack appliquée 1 const', G('outBack', { p: 'const', v: 1.7 })],
    ['springCurve gen-0', G('springCurve')],
    ['tween pair-seul (arité 1)', G('tween', P1)],
  ]) {
    const r = forge(setR(pv));
    assert.equal(r.ok, true, `forme émise « ${label} » DOIT valider — ${JSON.stringify(r)}`);
  }
});

test('draw T7.a — producteur : schéma sur source NON TYPÉE (unsup propre) + diags fmt', () => {
  // spring 3-args = infer-DIRTY (canvasCall borne l'arité 1..2) — le mock bypasse
  // l'infer : le garde du lowering refuse PROPRE, l'auto-check reste impossible
  // (leçon finding B). NB lerp(1,2) tout-const n'est PAS une sonde valable : un
  // combinateur Model-pur à args DATA part en strate (a) via le boundary (en-tête
  // draw.ts) — jamais par genPV. spring, lui, reste un gen cosmétique (bord d'état).
  const dirty = scene('dot { at: (bar.i, close), r: spring(1, 2, 3) }');
  assert.equal(dirty.h.unsups.length, 1, JSON.stringify(dirty.h.unsups));
  assert.match(dirty.h.unsups[0], /spring\(…\) : arité 3 hors schéma.*source non typée/);
  assert.deepEqual(diagCodes(dirty.h), [], 'unsup, jamais un diag (l’infer a déjà le sien en prod)');
  // fmt : l'infer ne borne PAS les fmt canvas — le diag de LANGAGE vit au producteur
  const cases = [
    ['fmt.num()', 'text fmt.num() { at: (bar.i, high) }', /arité 0 hors schéma/],
    ['fmt.price 2 args', 'text fmt.price(close, 2) { at: (bar.i, high) }', /arité 2 hors schéma/],
    ['fmt.time motif scalaire', 'text fmt.time(close, 5) { at: (bar.i, high) }', /hors slot str/],
  ];
  for (const [label, src, motif] of cases) {
    const { h } = scene(src);
    assert.ok(diagCodes(h).includes('ErrArg'), `${label} — ${JSON.stringify(h.diags)}`);
    assert.match(h.diags.map((d) => d.msg).join('\n'), motif, label);
  }
  // témoins de légalité (zéro unsup, zéro diag)
  for (const src of [
    'text fmt.num(close, 2) { at: (bar.i, high) }',
    'text fmt.cat("v=", close) { at: (bar.i, high) }',
    'text fmt.time(close, "YYYY-MM") { at: (bar.i, high) }',
    'dot { at: (bar.i, close), r: 2 + ramp() * 4 }',
  ]) {
    const r = scene(src);
    assert.deepEqual([r.h.unsups, diagCodes(r.h)], [[], []], src);
  }
});

test('draw T7.a — reachability prod : magnitude infer-CLEAN, le garde du LOWERING tire', () => {
  // une seule autorité (patron planStrViolation) : l'infer ne borne pas la magnitude —
  // le chemin légal atteint donc bien le garde du producteur (leçon reachability V2)
  const src = 'dot { at: (bar.i, close), r: 1e16 }';
  const inf = inferProgram(lowerProgram(src, parseFlux(src).tree));
  assert.deepEqual(inf.diagnostics.map((d) => d.code), [], 'infer-clean (pas de borne au typage)');
  const { h } = scene(src);
  assert.ok(diagCodes(h).includes('ErrArg'), JSON.stringify(h.diags));
});

// ── T7.a PURGE r1 (2-streak round 1 : A DIRTY ×2 — les repros du reviewer, gelés) ──

test('draw T7.a purge r1-F1 (HIGH) : sous-arbres PURS-CONST bornés UNIFORMÉMENT — le NaN-xfPoint ferme', () => {
  // Repro A-r1 : mod-tree ×19 de feuilles CHACUNE ≤ ABS ≈ 6e302 (fini, per-feuille
  // aveugle) en position COORD → sous pivot+rotation+scale=ABS, xfPoint fabriquait
  // Inf−Inf = NaN au slot GPU sur plan VALIDÉ. La clôture UNIFORME (pvConstWorstAbs
  // à la racine de chaque pv) le tue à la frontière.
  const { plan } = scene('dot { at: (bar.i, close), r: 4 }');
  const forge = (mut) => { const x = JSON.parse(encodeScenePlan(plan)); mut(x); return validateScenePlanShape(x, plan.feeds); };
  const CC = (v) => ({ p: 'const', v });
  const M = (a, b) => ({ p: 'mod', op: '*', a, b });
  const ABS = SCENE_CONST_ABS_MAX;
  let big = CC(ABS);
  for (let i = 1; i < 19; i++) big = M(CC(ABS), big);
  const r1 = forge((x) => { x.nodes[0].props.at = { p: 'coord', x: big, y: { p: 'neg', a: big }, space: 'data' }; });
  assert.equal(r1.ok, false, 'mod-tree pur-const en COORD rejeté (le trou du théorème initial)');
  assert.match(r1.error, /clôture F64 uniforme/, r1.error);
  // un sous-arbre pur NICHÉ sous racine MIXTE ne se blanchit pas (le walk descend)
  const r2 = forge((x) => { x.nodes[0].props.r = { p: 'mod', op: '*', a: { p: 'feed', col: 0 }, b: M(CC(ABS), CC(ABS)) }; });
  assert.equal(r2.ok, false, 'pur-const ABS² niché sous racine mixte rejeté');
  assert.match(r2.error, /clôture F64 uniforme/);
  // SYMÉTRIE des pins de descente (durcissement scellant r2, INFO — le walk descend
  // AUSSI p.vals d'un per, pas seulement a/b [mod] et args [gen]) : un const énorme
  // sous per-instance (repeat 2) est borné pareil
  const r3 = forge((x) => {
    x.nodes[0] = { t: 'repeat', parent: -1, key: null, when: null, count: 2, props: {} };
    x.nodes.push({ t: 'dot', parent: 0, key: null, when: null, count: null, props: { r: { p: 'per', vals: [M(CC(ABS), CC(ABS)), CC(1)] } } });
    x.budgets = { ops: 2, instances: 2 };
  });
  assert.equal(r3.ok, false, 'const ABS² sous per-vals rejeté (descente per du walker)');
  assert.match(r3.error, /clôture F64 uniforme/);
  // témoins de légalité : époque const en coord ; mixte à feuille const ≤ ABS (classe
  // GIGO/F3 documentée — la clôture ne mord pas le runtime)
  assert.equal(forge((x) => { x.nodes[0].props.at = { p: 'coord', x: CC(1.7e12), y: CC(50000), space: 'data' }; }).ok, true);
  assert.equal(forge((x) => { x.nodes[0].props.r = { p: 'mod', op: '*', a: { p: 'feed', col: 0 }, b: CC(ABS) }; }).ok, true);
});

test('draw T7.a purge r1\'-F1 (HIGH) : la ÷ PURE s’évalue EXACTE — l’amplification par diviseur < 1 ferme', () => {
  // Repro A-r1' : mod{÷, 1, 1e-300} = 1e300 FINI — l'ancien walker « majoré par |a| »
  // comptait 1, le plan validait, et sous pivot xfPoint fabriquait NaN. L'éval EXACTE
  // des sous-arbres purs (ce sont des consts) compte 1e300 → rejet frontière.
  const { plan } = scene('dot { at: (bar.i, close), r: 4 }');
  const forge = (mut) => { const x = JSON.parse(encodeScenePlan(plan)); mut(x); return validateScenePlanShape(x, plan.feeds); };
  const CC = (v) => ({ p: 'const', v });
  const DIV = (a, b) => ({ p: 'mod', op: '/', a, b });
  const r1 = forge((x) => { x.nodes[0].props.at = { p: 'coord', x: DIV(CC(1), CC(1e-300)), y: CC(0), space: 'data' }; });
  assert.equal(r1.ok, false, '÷ pure amplifiante en coord rejetée');
  assert.match(r1.error, /clôture F64 uniforme/, r1.error);
  const r2 = forge((x) => { x.nodes[0].props.r = DIV(CC(1), CC(0)); });
  assert.equal(r2.ok, false, '÷0 pure (→ ±Inf) rejetée');
  assert.match(r2.error, /clôture F64 uniforme/);
  // CHAÎNE : le fold de scale utilise la MÊME éval exacte — g1 ÷-amplifiée (1e15, ≤ ABS
  // donc la clôture uniforme passe) × g2 1e15 × g3 1.1 = 1.1e30 > borne ⇒ motif CHAÎNE.
  // Un bras ÷ « majoré par a » compterait g1 = 1 (1.1e15, passe) — ce cas le tue.
  const g = (parent, scalePV) => ({ t: 'group', parent, key: null, when: null, count: null, props: scalePV ? { scale: scalePV } : {} });
  const chainPlan = {
    v: SCENE_PLAN_VER,
    nodes: [g(-1, DIV(CC(1), CC(1e-15))), g(0, CC(1e15)), g(1, CC(1.1)), { t: 'dot', parent: 2, key: null, when: null, count: null, props: {} }],
    events: [], pools: [], ambient: [], feeds: 0, budgets: { ops: 4, instances: 1 },
  };
  const rc = validateScenePlanShape(chainPlan, 0);
  assert.equal(rc.ok, false, 'chaîne ÷-amplifiée rejetée (éval exacte au fold)');
  assert.match(rc.error, /chaîne de scale/, rc.error);
  // témoins : la ÷ MIXTE (runtime — classe GIGO/F3) et la ÷ pure INOFFENSIVE restent admises
  assert.equal(forge((x) => { x.nodes[0].props.r = DIV({ p: 'feed', col: 0 }, CC(2)); }).ok, true);
  assert.equal(forge((x) => { x.nodes[0].props.r = DIV(CC(1), CC(2)); }).ok, true, '0.5 pur ≤ ABS : admis');
});

test('draw T7.a purge r1\'\'-F1 (HIGH A\'\') : coords de path = nombres BRUTS bornés — le NaN au buffer de sommets ferme', () => {
  // Repro A'' : les cmds[].xs sont HORS-PV (jamais vus du walker, jamais bornés au
  // case path) — un path à coord 1e300 VALIDAIT ; sous group{scale,rotate},
  // sub.pts × gsPath = Inf puis le contour rx = cos·Inf − sin·Inf = NaN au buffer de
  // sommets seg. LA seule route nombre-brut non bornée (énumération A'') — fermée au
  // case (validateur) + au choke parsePathData (producteur/infer, surface légale).
  const nan = {
    v: SCENE_PLAN_VER,
    nodes: [
      { t: 'group', parent: -1, key: null, when: null, count: null, props: { scale: { p: 'const', v: 1e15 }, rotate: { p: 'const', v: 0.5 } } },
      { t: 'path', parent: 0, key: null, when: null, count: null, props: { at: { p: 'coord', x: { p: 'const', v: 0 }, y: { p: 'const', v: 0 }, space: 'data' }, d: { p: 'path', cmds: [{ c: 'M', xs: [0, 0] }, { c: 'L', xs: [1e300, 0] }, { c: 'Z', xs: [] }] } } },
    ],
    events: [], pools: [], ambient: [], feeds: 0, budgets: { ops: 2, instances: 1 },
  };
  const r = validateScenePlanShape(nan, 0);
  assert.equal(r.ok, false, 'le plan-repro A\'\' est REJETÉ à la frontière');
  assert.match(r.error, /coordonnée hors gamme/, r.error);
  // frontières EXACTES du case (base = un path légal)
  const { plan } = scene('path { at: (bar.i, close), d: "M 0 0 L 10 5 Z" }');
  const forge = (mut) => { const x = JSON.parse(encodeScenePlan(plan)); mut(x); return validateScenePlanShape(x, plan.feeds); };
  assert.equal(forge((x) => { x.nodes[0].props.d.cmds = [{ c: 'M', xs: [SCENE_CONST_ABS_MAX, -SCENE_CONST_ABS_MAX] }, { c: 'Z', xs: [] }]; }).ok, true, 'xs à ±borne : passe');
  const ko = forge((x) => { x.nodes[0].props.d.cmds = [{ c: 'M', xs: [SCENE_CONST_ABS_MAX * (1 + Number.EPSILON), 0] }, { c: 'Z', xs: [] }]; });
  assert.equal(ko.ok, false);
  assert.match(ko.error, /magnitude T7\.a/, ko.error);
});

test('draw T7.a purge r1\'\'-F2 (INFO A\'\' défensif) : arbre forgé ULTRA-profond — rejet TOTAL, jamais un RangeError', () => {
  // Le walker courait à la racine AVANT la borne de profondeur de pv — un neg-chain
  // ~5000 forgé explosait la pile (masqué prod par la canonicité jcs try/catchée,
  // fail-closed ; régression vs base où pv seul rejetait proprement). Cap propre.
  // LEÇON (survivant au 1er kill-run) : le seuil de pile V8 VARIE par contexte — à
  // 5000 le walker sans cap ne throwait pas ICI (A'' l'avait vu throw chez lui) ;
  // le pin se met HORS DE PORTÉE de toute pile (200k frames, leur max prouvé).
  const { plan } = scene('dot { at: (bar.i, close), r: 4 }');
  let deep = { p: 'const', v: 1 };
  for (let i = 0; i < 200000; i++) deep = { p: 'neg', a: deep };
  const x = JSON.parse(encodeScenePlan(plan));
  x.nodes[0].props.r = deep;
  let r;
  assert.doesNotThrow(() => { r = validateScenePlanShape(x, plan.feeds); }, 'frontière TOTALE même en appel standalone');
  assert.equal(r.ok, false, 'rejeté fail-closed (cap-magnitude ou profondeur)');
});

test('draw T7.a purge r1-F2 (MEDIUM) : sous-ease d’arité fausse — refus PROPRE en cascade, JAMAIS l’auto-check', () => {
  // easePV était LE seul constructeur de gen sans garde (genPV passe par genGuard) —
  // une source infer-dirty (l'infer borne l'arité exacte des eases) filait au plan et
  // l'AUTO-CHECK tirait (la classe interdite, doctrine a2). Désormais : unsup easePV +
  // cascade genGuard du tween de tête (slot easegen ≠ const-NA), zéro ErrTotal.
  for (const [label, src, motif] of [
    ['cubicBezier(1,2)', 'dot { at: (bar.i, close), r: tween(1 -> 2, 2s, cubicBezier(1, 2)) }', /ease cubicBezier : arité 2 hors schéma/],
    ['springCurve(1)', 'dot { at: (bar.i, close), r: tween(1 -> 2, 2s, springCurve(1)) }', /ease springCurve : arité 1 hors schéma/],
    ['outBack(1,2)', 'dot { at: (bar.i, close), r: tween(1 -> 2, 2s, outBack(1, 2)) }', /ease outBack : arité 2 hors schéma/],
  ]) {
    const r = scene(src);
    assert.ok(r.h.unsups.length >= 1, `${label} : unsup PROPRE attendu — ${JSON.stringify(r.h.unsups)}`);
    assert.match(r.h.unsups.join('\n'), motif, label);
    assert.ok(!diagCodes(r.h).includes('ErrTotal'), `${label} : JAMAIS l'auto-check — ${JSON.stringify(r.h.diags)}`);
  }
});

// ── T7.e #8 — gens de PEINTURE : mix/fade ANIMÉS (courbe cosmétique) ─────────

test('draw T7.e — mix/fade animés SERVIS : DrawPV gen (plus « appel de présentation hors tranche v1 »)', () => {
  // mix(A, B, courbe) : le bit cos de la courbe route à mixedPV — le gen de peinture
  // remplace l'unsup historique ; A/B tokens, la courbe = gen temporel
  const m = scene('dot { at: (bar.i, close), fill: mix(up, down, throb()) }');
  assert.deepEqual([m.h.unsups, diagCodes(m.h)], [[], []], `mix animé SERVI — ${JSON.stringify(m.h.unsups)}`);
  assert.deepEqual(m.plan.nodes[0].props.fill, {
    p: 'gen', g: 'mix',
    args: [{ p: 'token', t: 'up' }, { p: 'token', t: 'down' }, { p: 'gen', g: 'throb', args: [] }],
  });
  assert.equal(m.plan.feeds, 1, 'close seul — tokens/courbe n\'allouent AUCUNE colonne');
  // fade(couleur, courbe) en stroke
  const f = scene('dot { at: (bar.i, close), stroke: fade(down, ramp()) }');
  assert.deepEqual([f.h.unsups, diagCodes(f.h)], [[], []]);
  assert.deepEqual(f.plan.nodes[0].props.stroke, {
    p: 'gen', g: 'fade',
    args: [{ p: 'token', t: 'down' }, { p: 'gen', g: 'ramp', args: [] }],
  });
  // couleurs CONST (patron INFO r12 : le vrai dag folde hex/rgb en const de kind color —
  // frontière mock, kindFn forcé) : {p:'color'} admis aux slots paint
  const kf = (e) => (e?.kind === 'Binary' ? { k: 'color' } : mockKind(e));
  const c = scene('dot { at: (bar.i, close), fill: mix(2 + 3, 4 + 5, throb()) }', kf);
  assert.deepEqual([c.h.unsups, diagCodes(c.h)], [[], []]);
  assert.deepEqual(c.plan.nodes[0].props.fill, {
    p: 'gen', g: 'mix',
    args: [{ p: 'color', v: 5 }, { p: 'color', v: 9 }, { p: 'gen', g: 'throb', args: [] }],
  });
  // paire ANIMABLE de paints (fill pairable) : mix animé -> token — pair→paint récurse
  const pr = scene('dot { at: (bar.i, close), fill: mix(up, down, throb()) -> down }');
  assert.deepEqual([pr.h.unsups, diagCodes(pr.h)], [[], []]);
  assert.equal(pr.plan.nodes[0].props.fill.p, 'pair');
  assert.equal(pr.plan.nodes[0].props.fill.a.g, 'mix');
  // le VALIDATEUR accepte le plan émis (round-trip explicite — l'auto-check de finish()
  // le garantit déjà : plan non-null ⇒ shape-validé)
  const rt = validateScenePlanShape(JSON.parse(encodeScenePlan(m.plan)), m.plan.feeds);
  assert.equal(rt.ok, true, `plan mix/fade animé shape-valide — ${JSON.stringify(rt)}`);
  // reachability PROD (patron V2-r2) : l'infer accepte ces MÊMES srcs — zéro changement infer
  for (const src of [
    'dot { at: (bar.i, close), fill: mix(up, down, throb()) }',
    'dot { at: (bar.i, close), stroke: fade(down, ramp()) }',
  ]) {
    const inf = inferProgram(lowerProgram(src, parseFlux(src).tree));
    assert.deepEqual(inf.diagnostics.map((d) => d.code), [], `infer-clean : ${src}`);
  }
});

test('draw T7.e — gens de peinture : rejets PROPRES (unsup + NA_PV, jamais l\'auto-check)', () => {
  for (const [label, src, motif] of [
    ['arité 2 ≠ 3', 'dot { at: (bar.i, close), fill: mix(up, throb()) }', /mix\(…\) : arité 2 hors schéma \(3\.\.3\)/],
    ['fade arité 3', 'dot { at: (bar.i, close), fill: fade(up, down, throb()) }', /fade\(…\) : arité 3 hors schéma \(2\.\.2\)/],
    ['slot paint = string', 'dot { at: (bar.i, close), fill: mix("red", down, throb()) }', /mix\(…\) : arg 0 hors slot paint/],
    ['slot courbe = pair', 'dot { at: (bar.i, close), fill: mix(up, down, throb() -> 1) }', /mix\(…\) : arg 2 hors slot scalar/],
    ['courbe à feuille token (garde PROFOND)', 'dot { at: (bar.i, close), stroke: fade(up, down * throb()) }', /fade\(…\) : argument « token » non scalaire/],
  ]) {
    const r = scene(src);
    assert.equal(r.h.unsups.length, 1, `${label} : UN unsup PROPRE — ${JSON.stringify(r.h.unsups)}`);
    assert.match(r.h.unsups[0], motif, label);
    assert.deepEqual(diagCodes(r.h), [], `${label} : jamais l'auto-check — ${JSON.stringify(r.h.diags)}`);
    const prop = src.includes('stroke:') ? 'stroke' : 'fill';
    assert.deepEqual(r.plan.nodes[0].props[prop], { p: 'const', v: null }, `${label} : refus = NA_PV`);
  }
  // DIVERGENCE brief consignée : mix(2, down, throb()) — const NU au slot paint = ADMIS
  // (pvPaintViolation ≡ la classe de la RACINE fill : un const y est une couleur u32
  // scalaire — même prédicat slot ⇄ racine, paintAt→scalarAt en face) ; la borne
  // prod = l'infer (mix exige COLOR en A/B), pinnée NÉGATIVE ici
  const cst = scene('dot { at: (bar.i, close), fill: mix(2, down, throb()) }');
  assert.deepEqual([cst.h.unsups, diagCodes(cst.h)], [[], []], 'const au slot paint : admis (classe partagée)');
  assert.deepEqual(cst.plan.nodes[0].props.fill.args[0], { p: 'const', v: 2 });
  const srcKo = 'dot { at: (bar.i, close), fill: mix(2, down, throb()) }';
  const inf = inferProgram(lowerProgram(srcKo, parseFlux(srcKo).tree));
  assert.ok(inf.diagnostics.length >= 1, 'la borne PROD du const-nu vit à l\'infer (COLOR exigé)');
});

test('draw T7.e — non-régression : mix/fade plan-DONNÉES inchangés + gens existants intacts', () => {
  // t = DONNÉE (cos=false) : la forme ENTIÈRE reste frontière data (colonne couleur du
  // run — mock : call non foldé ⇒ feed ; le vrai dag folde/colonne, aurore §15 en-suite)
  const d = scene('dot { at: (bar.i, close), fill: mix(down, up, norm(close)) }');
  assert.deepEqual([d.h.unsups, diagCodes(d.h)], [[], []]);
  assert.deepEqual(d.plan.nodes[0].props.fill, { p: 'feed', col: 1 }, 'mix per-barre = colonne (JAMAIS un gen de présentation)');
  // t CONST : reste plan-données (le vrai dag const-folde en {p:color} — COLOR_NUM_CTORS)
  const c = scene('dot { at: (bar.i, close), fill: mix(up, down, 0.5) }');
  assert.deepEqual([c.h.unsups, diagCodes(c.h)], [[], []]);
  assert.equal(c.plan.nodes[0].props.fill.p, 'feed', 'mock : call data non foldé = feed — pas un gen');
  const fc = scene('dot { at: (bar.i, close), stroke: fade(up, 0.5) }');
  assert.deepEqual([fc.h.unsups, diagCodes(fc.h)], [[], []]);
  assert.equal(fc.plan.nodes[0].props.stroke.p, 'feed');
  // un gen existant nu : throb() inchangé (genGuard/pvScalarViolation intacts)
  const t = scene('dot { at: (bar.i, close), opacity: throb() }');
  assert.deepEqual(t.plan.nodes[0].props.opacity, { p: 'gen', g: 'throb', args: [] });
});

test('draw T7.e — validateur : forge des gens de peinture (slots, racines, imbrication)', () => {
  const { plan } = scene('dot { at: (bar.i, close), r: 4 }');
  const forge = (mut) => { const x = JSON.parse(encodeScenePlan(plan)); mut(x); return validateScenePlanShape(x, plan.feeds); };
  const G = (g, ...args) => ({ p: 'gen', g, args });
  const T = (t) => ({ p: 'token', t });
  // rejets — chaque étage du vérificateur
  const ko = [
    ['mix slot paint = str', (x) => { x.nodes[0].props.fill = G('mix', { p: 'str', v: 'x' }, T('down'), G('throb')); }, /schéma T7\.a/],
    ['fade arité 1', (x) => { x.nodes[0].props.fill = G('fade', T('up')); }, /schéma T7\.a/],
    ['mix courbe = token (contexte scalaire V0)', (x) => { x.nodes[0].props.fill = G('mix', T('up'), T('down'), T('up')); }, /non scalaire \(contexte scalaire du pack v1\)/],
    ['gen de peinture à une racine SCALAR', (x) => { x.nodes[0].props.r = G('mix', T('up'), T('down'), G('throb')); }, /hors classe scalar/],
  ];
  for (const [label, mut, motif] of ko) {
    const r = forge(mut);
    assert.equal(r.ok, false, `forge « ${label} » DOIT être rejetée`);
    assert.match(r.error, motif, `${label} — ${r.error}`);
  }
  // admis : forme émise, imbrication paint-dans-paint (récursion du prédicat), pair de paints
  for (const [label, mut] of [
    ['forme émise mix', (x) => { x.nodes[0].props.fill = G('mix', T('up'), T('down'), G('throb')); }],
    ['fade(mix animé, courbe) imbriqué', (x) => { x.nodes[0].props.fill = G('fade', G('mix', T('up'), T('down'), G('ramp')), G('throb')); }],
    ['pair de paints (mix -> token)', (x) => { x.nodes[0].props.fill = { p: 'pair', a: G('mix', T('up'), T('down'), G('throb')), b: T('down') }; }],
  ]) {
    const r = forge(mut);
    assert.equal(r.ok, true, `« ${label} » DOIT valider — ${JSON.stringify(r)}`);
  }
});

// ── U-D1.d : `fmt.meas` — le symbole d'unité MATÉRIALISÉ du tag à la compile ────────────

test('U-D1.d — fmt.meas : le SYMBOLE vient du TAG, épinglé en 2ᵉ arg (jamais une valeur au dataflow)', () => {
  const meas = (units, bit) => (e) => (e?.kind === 'Ident' || e?.kind === 'Call' || e?.kind === 'Member'
    ? { k: 'num', meas: { units, ...(bit ? { bit } : {}) } } : undefined);
  // l'auteur écrit UN argument ; le plan en porte DEUX — le second est le symbole épinglé
  const km = scene('text { content: fmt.meas(close), at: (bar.i, high + 8px) }', meas([{ sym: 'km', exp: 1 }]));
  assert.deepEqual(km.plan.nodes[0].props.content,
    { p: 'fmt', f: 'meas', args: [{ p: 'feed', col: 0 }, { p: 'str', v: 'km' }] });
  assert.deepEqual(km.h.diags, [], 'aucun diagnostic sur la forme légale');
  // le BIT point|delta ne descend PAS dans l'étiquette (même règle que l'axe : °C, pas °C·point)
  const c = scene('text { content: fmt.meas(close), at: (bar.i, high) }', meas([{ sym: 'C', exp: 1 }], 'point'));
  assert.deepEqual(c.plan.nodes[0].props.content.args[1], { p: 'str', v: '°C' });
  // un composite garde sa forme d'affichage
  const sp = scene('text { content: fmt.meas(close), at: (bar.i, high) }', meas([{ sym: 'm', exp: 1 }, { sym: 's', exp: -1 }]));
  assert.deepEqual(sp.plan.nodes[0].props.content.args[1], { p: 'str', v: 'm·s⁻¹' });
  // TAG INDISPONIBLE (kindAt best-effort) : on n'appende RIEN — evalFmt rend la valeur NUE.
  // Dégradation totale et honnête : une information de moins, jamais une unité FAUSSE.
  const blind = scene('text { content: fmt.meas(close), at: (bar.i, high) }', () => undefined);
  assert.deepEqual(blind.plan.nodes[0].props.content, { p: 'fmt', f: 'meas', args: [{ p: 'feed', col: 0 }] });
  // `fmt.meas(x, locale)` est LÉGAL au langage (param optionnel du spec infer) — le moteur de
  // scène ne l'implémente pas : LIMITE DE TRANCHE (unsup), jamais une erreur de langage, et
  // surtout jamais un argument silencieusement ignoré.
  const two = scene('text { content: fmt.meas(close, "fr"), at: (bar.i, high) }', meas([{ sym: 'km', exp: 1 }]));
  assert.deepEqual(two.h.diags, [], 'aucun diagnostic de LANGAGE : la forme est légale');
  assert.equal(two.h.unsups.length, 1, 'une limite de tranche, nommée');
  assert.match(two.h.unsups[0], /variante LOCALE/);
});

test('U-D1.d — `meas` rejoint le catalogue CLOS : nom légal au producteur ET au validateur (miroir)', () => {
  assert.ok(SCENE_FMT_NAMES.has('meas'), 'le nom est au catalogue épinglé');
  // le schéma décrit la forme ENCODÉE (1..2) — sinon le validateur rejetterait le plan que
  // le producteur vient d'émettre (l'invariant « le validateur est le miroir exact »)
  assert.deepEqual(SCENE_FMT_SCHEMA.meas, { min: 1, max: 2, slots: ['scalar', 'str'] });
  // Le producteur pousse le symbole DANS une string de plan : la propriété doit tenir pour
  // TOUT le catalogue, pas pour un échantillon — sinon un symbole futur au glyphe exotique
  // ferait rejeter le plan AU CHARGEMENT (échec tardif). Le catalogue est CLOS et ÉPINGLÉ :
  // aucun texte utilisateur n'atteint jamais ce slot, donc la garantie est totale et vérifiable.
  assert.ok(UNIT_SYMBOL_NAMES.length >= 30, `catalogue non vide (${UNIT_SYMBOL_NAMES.length} symboles)`);
  for (const name of UNIT_SYMBOL_NAMES) {
    const shown = showMeasUnits({ units: [{ sym: name, exp: 1 }] });
    assert.equal(planStrViolation(shown), null, `symbole « ${name} » → « ${shown} » admissible au plan`);
    // et sous exposant (la forme composite passe aussi : exposants en exposants Unicode)
    assert.equal(planStrViolation(showMeasUnits({ units: [{ sym: name, exp: -12 }] })), null, `« ${name}⁻¹² » admissible`);
  }
  // Q6-opt2 : `fmt.meas` pousse aussi des noms SI DÉRIVÉS (« N », « J »…) dans une string de
  // plan — la propriété doit les couvrir, sinon un alias au glyphe exotique ferait rejeter le
  // plan AU CHARGEMENT (échec tardif), exactement le risque écarté pour les symboles.
  const aliases = Object.values(MEAS_COMPOSITE_NAMES);
  assert.ok(aliases.length > 0, 'table d’alias non vide');
  for (const a of aliases) assert.equal(planStrViolation(a), null, `alias « ${a} » admissible au plan`);
});

test('U-D1.d — le symbole survit le ROUND-TRIP JCS du plan puis nourrit evalFmt (« 50 km »)', () => {
  // Le pont que CETTE tranche ajoute va du TAG (compile) au DrawPV (plan encodé/décodé).
  // Ce test le parcourt en entier sur l'encodage CANONIQUE réel — la suite (atlas de glyphes,
  // peinture) est la plomberie PARTAGÉE de fmt.time, hors périmètre units.
  const kmTag = (e) => (e?.kind === 'Ident' ? { k: 'num', meas: { units: [{ sym: 'km', exp: 1 }] } } : undefined);
  const { plan } = scene('text { content: fmt.meas(close), at: (bar.i, close) }', kmTag);
  const prog = compileDrawProgram(JSON.parse(encodeScenePlan(plan)));   // JCS aller-retour RÉEL
  const content = prog.nodes[0].props.content;
  assert.equal(content.r, 'fmt');
  assert.equal(content.f, 'meas');
  assert.equal(content.args.length, 2, 'la valeur ET le symbole ont traversé l’encodage canonique');
  assert.deepEqual(content.args[1], { r: 'str', v: 'km' }, 'le symbole est intact après round-trip');
  // et la jonction finale : textAt passe un arg `str` VERBATIM à evalFmt (scene-pack:2044) —
  // on rejoue exactement cette convention sur les args résolus.
  assert.equal(evalFmt(content.f, [50, content.args[1].v]), '50 km');
});

// ── [R21-F2] canal×kernel au COMPILE ─────────────────────────────────────────
import { validateScenePlanShape as kchValidate, EFFECT_TAG_SUPPORT as kchSupport } from './draw.ts';

test('draw [R21-F2] — pulse sur seg/tex/mesh : ErrArg nommé au lowerer, refus au validateur (plus jamais un throw display)', () => {
  // le trio mesuré (R21) traversait infer + lowering + validateScenePlanShape puis
  // compileDrawProgram JETAIT DrawListError — hors de tout try de production
  // (scene-overlay:220, appelé depuis le callback onReady de scene-mount:291)
  for (const [src, what] of [
    ['line { at: (bar.i - 5, low) -> (bar.i, high), width: 1, key: "k1" }\non click -> pulse "k1"', 'line × pulse (voie on)'],
    ['line { at: (bar.i - 5, low) -> (bar.i, high), width: 1, key: "k1" }\npulse "k1"', 'line × pulse (voie ambiante)'],
  ]) {
    const r = scene(src);
    assert.equal(r.plan, null, `${what} : plan null`);
    assert.deepEqual(diagCodes(r.h), ['ErrArg'], `${what} : ErrArg`);
    assert.match(r.h.diags[0].msg, /canal hors-kernel.*KCH/, `${what} : message KCH`);
  }
  // NOTE : une key de GROUP n'est pas ciblable au niveau SOURCE en v1 (« aucune prim
  // déclarée à key » — contrôle d'existence pré-existant) ; la descendance conteneur est
  // couverte côté VALIDATEUR par les plans forgés (DL-T7F1-1..5, display)
  // jumeaux LÉGAUX — 0 sur-réjection
  for (const [src, what] of [
    ['dot { at: (bar.i, close), key: "d1" }\non click -> pulse "d1"', 'dot × pulse'],
    ['line { at: (bar.i - 5, low) -> (bar.i, high), width: 1, key: "k1" }\non click -> bounce "k1"', 'line × bounce'],
    ['line { at: (bar.i - 5, low) -> (bar.i, high), width: 1, key: "k1" }\non click -> shake "k1"', 'line × shake'],
  ]) {
    const r = scene(src);
    assert.ok(r.plan !== null, `${what} : accepté`);
    assert.equal(r.h.diags.length, 0, `${what} : 0 diag`);
  }
  // la FORGE équivalente est refusée par le validateur (un plan forgé porte ce qu'il veut) :
  // plan légal line×bounce, fx re-forgé en pulse — nœuds/props intacts, seul le canal ment
  const okL = scene('line { at: (bar.i - 5, low) -> (bar.i, high), width: 1, key: "k1" }\non click -> bounce "k1"');
  assert.ok(okL.plan !== null);
  const forged = JSON.parse(JSON.stringify(okL.plan));
  forged.events[0].do[0].fx = 'pulse';
  const v = kchValidate(forged, forged.feeds);
  assert.equal(v.ok, false, 'plan forgé line×pulse : refusé AVANT compileDrawProgram');
  assert.match(v.error, /hors-kernel.*KCH/, 'message KCH');
  // la table d'admission ne connaît que pulse (bounce/shake : tous tags)
  assert.deepEqual(Object.keys(kchSupport), ['pulse']);
});
