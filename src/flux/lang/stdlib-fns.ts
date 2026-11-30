/** P1-c (c.1) — le PRÉLUDE de fonctions : un catalogue écrit EN FLUX (D-C1, design
 * c.0 M1-M4). La source flux EST la doc (Q-C « auto-documenté ») ; le book la cite
 * telle quelle. Liste FERMÉE D-C4 — un helper non-exporté n'existe pas en v1.
 *
 * Mécanismes (annexe c.0 du NOTES-fns-P1bcde) :
 * - M1 registre DÉRIVÉ du parse (zéro table à la main — zéro drift), avec la SEULE
 *   exception que la grammaire force : les membres homonymes d'un MOT-CLÉ (`then`,
 *   `not`) s'écrivent `then_`/`not_` dans la source et s'exportent sous le nom nu
 *   (RENAME_KEYWORD, prouvé par sonde : `def then(…)` ne parse pas).
 * - M2 rename QUALIFIÉ au chargement : def.name devient 'ns.membre' — defStack
 *   unique (un def utilisateur `asc` ne collisionne jamais le check de récursion),
 *   messages d'erreur qualifiés gratuits. La résolution SIBLING passe par M3.
 * - M3 portée CLOSE : nsDefsOf(def) rend la map des SIBLINGS (noms plats → DefStmt
 *   renommés) — l'invocation d'un def stdlib swappe this.defs dessus (try/finally,
 *   les deux étages, c.2) : un corps de prélude ne voit QUE ses siblings + les
 *   builtins, jamais un def utilisateur.
 * - M4 spans DÉCALÉS d'une base par namespace (hors de portée de toute source
 *   utilisateur) : la frontière d'invocation (c.2) ré-ancre au site d'appel tout
 *   diagnostic né dans un corps (« dans « order.asc » : … »).
 * Chargement UNIQUE par realm (lazy) ⇒ chaque corps est un SINGLETON d'AST —
 * la normalisation comparateur→clé (c.3, D-C3-bis) reconnaît par IDENTITÉ. */
import type { DefStmt, Expr, Program } from './ast.ts';
import { lowerProgram } from './ast.ts';
import { parseFlux } from './parse.ts';

/** Base de span par namespace — au-delà de toute source utilisateur (M4). Un span
 * ≥ STDLIB_SPAN_BASE identifie un nœud de prélude (le remap frontière s'y fie). */
export const STDLIB_SPAN_BASE = 16_000_000;
const NS_SPAN_STRIDE = 1_000_000;

/** La grammaire ne sait pas déclarer `def then` / `def not` (mots-clés) : la source
 * écrit le nom SUFFIXÉ, l'export porte le nom nu. SEULES entrées admises ici —
 * toute autre divergence nom-source/nom-export est un bug de catalogue. */
const RENAME_KEYWORD: Readonly<Record<string, string>> = { then_: 'then', not_: 'not' };

/** D-C4 — la liste FERMÉE v1. Chaque `///` est la doc citée par le book. */
const SOURCES: ReadonlyArray<readonly [string, string]> = [
  ['order', `
/// order.asc : le comparateur croissant — (a, b) -> dir (-1 | 0 | +1).
def asc(a, b) = if a < b then -1 else if a > b then 1 else 0
/// order.desc : le comparateur décroissant.
def desc(a, b) = if a < b then 1 else if a > b then -1 else 0
/// order.by(p) : trie par la CLÉ p — (a, b) -> asc(p(a), p(b)).
def by(p) = (a, b) -> asc(p(a), p(b))
/// order.byDesc(p) : trie par la clé p, décroissant.
def byDesc(p) = (a, b) -> desc(p(a), p(b))
/// order.then(c1, c2) : lexicographique — c2 départage les ex æquo de c1.
def then_(c1, c2) = (a, b) -> let d = c1(a, b) in if d == 0 then c2(a, b) else d
/// order.reverse(c) : le comparateur inversé.
def reverse(c) = (a, b) -> c(b, a)
`],
  ['pred', `
/// pred.above(k) : (x) -> x > k.
def above(k) = (x) -> x > k
/// pred.below(k) : (x) -> x < k.
def below(k) = (x) -> x < k
/// pred.between(a, b) : bornes INCLUSES.
def between(a, b) = (x) -> x >= a and x <= b
/// pred.outside(a, b) : strictement hors bornes.
def outside(a, b) = (x) -> x < a or x > b
/// pred.isNa : (x) -> is_na(x).
def isNa(x) = is_na(x)
/// pred.not(p) : la négation du prédicat.
def not_(p) = (x) -> not (p(x))
/// pred.all(p, q) : p ET q.
def all(p, q) = (x) -> p(x) and q(x)
/// pred.any(p, q) : p OU q.
def any(p, q) = (x) -> p(x) or q(x)
`],
  ['fn', `
/// fn.id : l'identité.
def id(x) = x
/// fn.const(k) : (x) -> k.
def const(k) = (x) -> k
/// fn.compose(f, g) : f ∘ g — (x) -> f(g(x)).
def compose(f, g) = (x) -> f(g(x))
/// fn.pipe(f, g) : g ∘ f — (x) -> g(f(x)).
def pipe(f, g) = (x) -> g(f(x))
`],
  ['agg', `
/// agg.sum : pas de fold (acc, x) -> acc + nz(x) — seed 0.
def sum(acc, x) = acc + nz(x)
/// agg.lowest : le plus bas non-na — seed na.
def lowest(acc, x) = if is_na(acc) then x else if is_na(x) then acc else if x < acc then x else acc
/// agg.highest : le plus haut non-na — seed na.
def highest(acc, x) = if is_na(acc) then x else if is_na(x) then acc else if x > acc then x else acc
/// agg.first : la première valeur non-na — seed na.
def first(acc, x) = if is_na(acc) then x else acc
/// agg.last : la dernière valeur non-na — seed na.
def last(acc, x) = if is_na(x) then acc else x
/// agg.count : le compte des non-na — seed 0.
def count(acc, x) = acc + (if is_na(x) then 0 else 1)
`],
];

export interface StdlibEntry {
  qualified: string; // 'order.asc'
  ns: string;
  member: string; // 'asc' (le nom de SURFACE — après RENAME_KEYWORD)
  def: DefStmt; // def.name = qualifié (M2) ; SINGLETON (identité = la clé de c.3)
}

interface StdlibRegistry {
  fnParamIdx: ReadonlyMap<string, ReadonlySet<number>>; // b-18 F-1 : 'order.by' → {0} — les positions de PARAMÈTRE APPLIQUÉ dans le corps (dérivé, zéro table à la main)
  docs: ReadonlyMap<string, string>; // rc3 F-7 : 'order.by' → la ligne /// de la SOURCE (D-C1 : la source EST la doc)
  byQualified: ReadonlyMap<string, StdlibEntry>;
  namespaces: ReadonlySet<string>;
  nsDefs: ReadonlyMap<string, ReadonlyMap<string, DefStmt>>; // ns → (nom PLAT source → DefStmt)
  nsOfDef: WeakMap<DefStmt, ReadonlyMap<string, DefStmt>>; // identité → siblings (M3)
  bodySingletons: ReadonlyMap<string, Expr>; // 'order.by' → le CORPS (identité D-C3-bis)
}

let registry: StdlibRegistry | null = null;

/** Décale tous les spans {from, to} de l'AST d'une base (M4) — marche générique,
 * même convention que les walkers d'ast (les clés 'from'/'to' sont des spans). */
function shiftSpans(o: unknown, base: number): void {
  if (o === null || typeof o !== 'object') return;
  if (Array.isArray(o)) { for (const it of o) shiftSpans(it, base); return; }
  const rec = o as Record<string, unknown>;
  if (typeof rec.from === 'number') rec.from = (rec.from as number) + base;
  if (typeof rec.to === 'number') rec.to = (rec.to as number) + base;
  for (const k of Object.keys(rec)) {
    if (k === 'from' || k === 'to') continue;
    shiftSpans(rec[k], base);
  }
}

/** rc3 F-7 : les lignes /// qui précèdent chaque def d'une source de prélude, par nom
 * de def SOURCE (avant RENAME_KEYWORD) — le scanner minimal que le format D-C4 permet. */
function extractDocs(src: string): Map<string, string> {
  const out = new Map<string, string>();
  let pending: string[] = [];
  for (const line of src.split('\n')) {
    const t = line.trim();
    if (t.startsWith('///')) { pending.push(t.replace(/^\/\/\/\s?/, '')); continue; }
    const m = /^def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(t);
    if (m !== null && pending.length > 0) out.set(m[1], pending.join(' '));
    if (t !== '') pending = [];
  }
  return out;
}

/** b-18 F-1 : les indices de paramètres APPLIQUÉS dans un corps de def — un param dont
 * le nom apparaît en CALLEE (`p(a)`) est une position FONCTION du membre ; les autres
 * sont des positions DONNÉE (le `_` y compose vers l'extérieur, scan des deux étages).
 * Dérivé de la SOURCE : exact pour les 24 entrées v1 (aucun param passé à un autre
 * combinateur sans être appelé). */
export function appliedParamIdxOf(def: DefStmt, isCtor: (name: string) => boolean = () => false): ReadonlySet<number> { // b-20 F-2 : partagée — les defs UTILISATEUR à corps-Arrow reçoivent le même carve-out ; isCtor (c8-F2) : un motif nu homonyme d'un CTOR est un TEST (ne lie rien) — les appelants passent leur table (le prélude n'en a pas)
  // c-7 F-2 : SCOPE-AWARE — un lieur INTERNE homonyme masque le param : son application
  // ne compte plus (`def s9(k) = (x) -> (let k = fn.id in k(x))` comptait k → le `_`
  // était CAPTURÉ en silence à une position DONNÉE ; l'α-jumeau refusait). L'énumération
  // des lieurs est CELLE du scan `_` d'ast.ts (Arrow/Let/binds de bloc/bras de match/
  // for-repeat — leçon b-3, la même vérité au 3e endroit ; les 24 corps du prélude n'ont
  // AUCUN masquage, l'assertion d'épinglage du chargement le re-prouve à chaque realm).
  const applied = new Set<string>();
  const patNames = (p: unknown): string[] => {
    if (p === null || typeof p !== 'object') return [];
    const rec = p as { tag?: string; name?: string; fields?: string[]; args?: unknown[] };
    const out: string[] = [];
    // c8-F2 : un {tag:'bind'} homonyme d'un CTOR est un TEST — il ne lie RIEN (prouvé au
    // langage) ; le nom d'un {tag:'ctor'} n'est jamais un lieur (ses charges, si).
    if (typeof rec.name === 'string' && rec.tag !== 'ctor' && !isCtor(rec.name)) out.push(rec.name);
    for (const f of rec.fields ?? []) out.push(f);
    for (const a of rec.args ?? []) out.push(...patNames(a));
    return out;
  };
  const arrowNames = (lhs: unknown): string[] => {
    const rec = lhs as { kind?: string; name?: string; items?: Array<{ name?: string; value?: { name?: string } }> } | null;
    if (rec === null || typeof rec !== 'object') return [];
    if (rec.kind === 'Ident' && typeof rec.name === 'string') return [rec.name];
    return (rec.items ?? []).map((it) => it.value?.name ?? it.name ?? '').filter((n) => n !== '');
  };
  const plus = (base: ReadonlySet<string>, names: string[]): ReadonlySet<string> =>
    names.length === 0 ? base : new Set([...base, ...names]);
  const walk = (o: unknown, sh: ReadonlySet<string>): void => {
    if (o === null || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const it of o) walk(it, sh); return; }
    const rec = o as Record<string, unknown>;
    if (rec.kind === 'Call') {
      const cal = rec.callee as Record<string, unknown> | null;
      if (cal !== null && typeof cal === 'object' && cal.kind === 'Ident' && !sh.has(String(cal.name))) applied.add(String(cal.name));
      walk(rec.callee, sh); walk(rec.args, sh);
      return;
    }
    if (rec.kind === 'Arrow') { walk(rec.lhs, sh); walk(rec.rhs, plus(sh, arrowNames(rec.lhs))); return; }
    if (rec.kind === 'Let') { walk(rec.value, sh); walk(rec.body, plus(sh, patNames(rec.pat))); return; }
    if (rec.kind === 'BlockExpr') {
      let cur = sh;
      for (const bd of (rec.binds as Array<{ name?: string; value?: unknown }> ?? [])) {
        walk(bd.value, cur);
        if (typeof bd.name === 'string') cur = plus(cur, [bd.name]);
      }
      walk(rec.result, cur);
      return;
    }
    if (rec.kind === 'Match') {
      walk(rec.scrutinee, sh);
      for (const arm of (rec.arms as Array<{ patterns?: unknown[]; guard?: unknown; body?: unknown }> ?? [])) {
        // c8-F2 : une ALTERNANCE (patterns.length > 1) ne lie RIEN (ast.ts : « un bras à
        // plusieurs motifs ne lie RIEN », v1) — aucun masquage.
        const armPats = arm.patterns ?? [];
        const nb = armPats.length > 1 ? sh : plus(sh, armPats.flatMap((p) => patNames(p)));
        walk(arm.guard, nb); walk(arm.body, nb);
      }
      return;
    }
    if (rec.kind === 'For' || rec.kind === 'Repeat') {
      walk(rec.kind === 'For' ? rec.coll : rec.count, sh);
      const nb = typeof rec.binder === 'string' ? plus(sh, [rec.binder]) : sh;
      walk(rec.kind === 'For' ? rec.children : rec.body, nb);
      return;
    }
    for (const k of Object.keys(rec)) { if (k !== 'from' && k !== 'to') walk(rec[k], sh); }
  };
  walk(def.body, new Set<string>());
  const out = new Set<number>();
  def.params.forEach((p, i) => { if (applied.has(p.name)) out.add(i); });
  return out;
}

function load(): StdlibRegistry {
  const fnParamIdx = new Map<string, ReadonlySet<number>>();
  const docs = new Map<string, string>();
  const byQualified = new Map<string, StdlibEntry>();
  const namespaces = new Set<string>();
  const nsDefs = new Map<string, ReadonlyMap<string, DefStmt>>();
  const nsOfDef = new WeakMap<DefStmt, ReadonlyMap<string, DefStmt>>();
  const bodySingletons = new Map<string, Expr>();
  SOURCES.forEach(([ns, src], nsIdx) => {
    const nsDocs = extractDocs(src); // rc3 F-7
    const { tree, errors } = parseFlux(src);
    if (errors.length > 0) throw new Error(`stdlib-fns: le prélude « ${ns} » ne parse pas — ${JSON.stringify(errors[0])}`);
    const prog: Program = lowerProgram(src, tree);
    shiftSpans(prog, STDLIB_SPAN_BASE + nsIdx * NS_SPAN_STRIDE);
    const flat = new Map<string, DefStmt>();
    for (const st of prog.stmts) {
      if (st.kind !== 'Def') throw new Error(`stdlib-fns: « ${ns} » ne contient pas que des defs (${st.kind})`);
      const srcName = st.name;
      const member = RENAME_KEYWORD[srcName] ?? srcName;
      const qualified = `${ns}.${member}`;
      flat.set(srcName, st); // la résolution SIBLING est au nom PLAT de la source
      st.name = qualified; // M2 — messages/defStack qualifiés
      byQualified.set(qualified, { qualified, ns, member, def: st });
      bodySingletons.set(qualified, st.body);
      const doc = nsDocs.get(srcName); // rc3 F-7 : la doc suit le RENAME (then_ → then)
      if (doc !== undefined) docs.set(qualified, doc);
      fnParamIdx.set(qualified, appliedParamIdxOf(st)); // b-18 F-1
    }
    namespaces.add(ns);
    nsDefs.set(ns, flat);
    for (const d of flat.values()) nsOfDef.set(d, flat);
  });
  // assertions de chargement (M1) : la liste fermée, comptes et arités épinglés —
  // un prélude cassé casse AU CHARGEMENT, jamais en silence chez l'utilisateur.
  for (const q of byQualified.keys()) {
    if (!docs.has(q)) throw new Error(`stdlib-fns: « ${q} » sans ligne /// — la source EST la doc (D-C1, rc3 F-7) : chaque entrée se documente`);
  }
  // b-19 consigné-payé : les positions-fn DÉRIVÉES sont ÉPINGLÉES (le patron des arités) —
  // une extension du catalogue qui ferait dériver appliedParamIdx (callee parenthésé,
  // param passé sans être appelé) casse AU CHARGEMENT, jamais en silence dans le scan `_`.
  const fnIdx: Record<string, readonly number[]> = {
    'order.asc': [], 'order.desc': [], 'order.by': [0], 'order.byDesc': [0], 'order.then': [0, 1], 'order.reverse': [0],
    'pred.above': [], 'pred.below': [], 'pred.between': [], 'pred.outside': [], 'pred.isNa': [], 'pred.not': [0], 'pred.all': [0, 1], 'pred.any': [0, 1],
    'fn.id': [], 'fn.const': [], 'fn.compose': [0, 1], 'fn.pipe': [0, 1],
    'agg.sum': [], 'agg.lowest': [], 'agg.highest': [], 'agg.first': [], 'agg.last': [], 'agg.count': [],
  };
  for (const [q, want] of Object.entries(fnIdx)) {
    const got = [...(fnParamIdx.get(q) ?? new Set<number>())].sort();
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`stdlib-fns: positions-fn de « ${q} » dérivées ${JSON.stringify(got)} ≠ épinglées ${JSON.stringify(want)} (b-19 : la dérivation a dérivé)`);
  }
  // c12-F-2 : l'assertion gardait la TABLE figée, pas le CATALOGUE — une 25e entrée (avec
  // ses arities complétées, le geste que le message d'à côté impose) chargeait MIXTE sans
  // un mot. Les DEUX sens + l'invariant no-mixte EXPLICITE (la forme PLATE du scan/gates
  // prélude repose dessus — c11-F-1/F-3) :
  for (const q of byQualified.keys()) {
    if (!(q in fnIdx)) throw new Error(`stdlib-fns: « ${q} » absent de l'épinglage fnIdx (c12-F-2 : toute EXTENSION du catalogue s'épingle — positions-fn incluses)`);
    const st = fnParamIdx.get(q);
    const entry = byQualified.get(q);
    if (st !== undefined && entry !== undefined && st.size !== 0 && st.size !== entry.def.params.length) {
      throw new Error(`stdlib-fns: « ${q} » est MIXTE (${st.size}/${entry.def.params.length} positions-fn) — l'invariant no-mixte porte la forme PLATE du scan et des gates prélude (c11) : un membre mixte exige d'abord leur passage à la D14 résolue`);
    }
  }
  for (const m of nsDefs.get('agg')?.keys() ?? []) {
    if (AGG_SEEDS[m] === undefined) throw new Error(`stdlib-fns: « agg.${m} » sans graine dans AGG_SEEDS (rc1 F-4 — la table d'enforcement doit suivre le catalogue)`);
  }
  const arities: Record<string, number> = {
    'order.asc': 2, 'order.desc': 2, 'order.by': 1, 'order.byDesc': 1, 'order.then': 2, 'order.reverse': 1,
    'pred.above': 1, 'pred.below': 1, 'pred.between': 2, 'pred.outside': 2, 'pred.isNa': 1, 'pred.not': 1, 'pred.all': 2, 'pred.any': 2,
    'fn.id': 1, 'fn.const': 1, 'fn.compose': 2, 'fn.pipe': 2,
    'agg.sum': 2, 'agg.lowest': 2, 'agg.highest': 2, 'agg.first': 2, 'agg.last': 2, 'agg.count': 2,
  };
  const want = Object.keys(arities);
  if (byQualified.size !== want.length) {
    throw new Error(`stdlib-fns: catalogue ${byQualified.size} entrées ≠ ${want.length} attendues`);
  }
  for (const q of want) {
    const e = byQualified.get(q);
    if (e === undefined) throw new Error(`stdlib-fns: « ${q} » absent du catalogue`);
    if (e.def.params.length !== arities[q]) {
      throw new Error(`stdlib-fns: « ${q} » arité ${e.def.params.length} ≠ ${arities[q]}`);
    }
  }
  return { fnParamIdx, docs, byQualified, namespaces, nsDefs, nsOfDef, bodySingletons };
}

function reg(): StdlibRegistry {
  if (registry === null) registry = load();
  return registry;
}

/** La lookup du DERNIER RECOURS (D-C2, c.2) : 'ns.membre' → l'entrée, ou undefined. */
export function stdlibLookup(ns: string, member: string): StdlibEntry | undefined {
  return reg().byQualified.get(`${ns}.${member}`);
}

/** Un des 4 namespaces du prélude ? (les noms ne sont PAS réservés — la résolution
 * ne s'insère qu'au point ErrUnbound, D-C2.) */
export function stdlibNs(ns: string): boolean {
  return reg().namespaces.has(ns);
}

/** rc1 F-4 — les GRAINES contractuelles des agg.* (D-C4/ST10 : « seeds documentés dans
 * la source ») : la table d'ENFORCEMENT du funnel accumulateur (fold/scan/loop). 'na' =
 * la graine bootstrap des gardes is_na. Assertion de chargement : toute entrée agg a sa
 * graine — un catalogue qui dérive casse AU CHARGEMENT. */
const AGG_SEEDS: Readonly<Record<string, number | 'na'>> = { sum: 0, lowest: 'na', highest: 'na', first: 'na', last: 'na', count: 0 };
export function stdlibAggSeedOf(member: string): number | 'na' | undefined {
  return AGG_SEEDS[member];
}

/** b-18 F-1 — les positions-FONCTION d'un membre ('order'/'by' → {0}) : le scan `_`
 * des deux étages saute ces positions (lecture interne D-B1) et fait COMPOSER les
 * positions DONNÉE vers l'extérieur. undefined ⇔ pas une entrée du prélude. */
export function stdlibFnParamIdx(ns: string, member: string): ReadonlySet<number> | undefined {
  return reg().fnParamIdx.get(`${ns}.${member}`);
}

/** rc3 F-7 — la ligne /// d'une entrée ('order.by' → sa doc source, D-C1) : le hover
 * éditeur la rend enfin (docOf fallback, doc-data). Assertion de chargement plus bas :
 * TOUTE entrée du catalogue est documentée — une source muette casse au chargement. */
export function stdlibDocOf(qualified: string): string | undefined {
  return reg().docs.get(qualified);
}

/** c-1 LOW-6 (surfaces ÉDITEUR) — les 4 noms de namespaces, triés. Jamais injectés dans
 * NAMESPACE_NAMES : dag.ts:3703 exige les deux ensembles DISJOINTS (le prélude ne se
 * résout qu'en dernier recours, D-C2). */
export function stdlibNsNames(): readonly string[] {
  return [...reg().namespaces].sort();
}

/** c-1 LOW-6 — les params d'une entrée qualifiée, au format des specs de l'éditeur
 * ({ p, opt } structurel — même forme que BuiltinParam sans importer infer). Dérivé du
 * def SSOT : pas de table parallèle à maintenir. undefined ⇔ pas du prélude. */
export function stdlibParamsOf(qualified: string): readonly { p: string; opt: boolean; lit: true }[] | undefined {
  const e = reg().byQualified.get(qualified);
  return e?.def.params.map((p) => ({ p: p.name, opt: p.default_ !== null, lit: true as const }));
}

/** M3 — la portée CLOSE : les SIBLINGS (noms plats) d'un def stdlib, par IDENTITÉ.
 * undefined ⇔ le def n'est pas du prélude. */
export function stdlibNsDefsOf(def: DefStmt): ReadonlyMap<string, DefStmt> | undefined {
  return reg().nsOfDef.get(def);
}

/** D-C3-bis (c.3) — le CORPS singleton d'une entrée ('order.by' → l'Expr) : la
 * normalisation comparateur→clé reconnaît par identité (`lam.body === …`). */
export function stdlibBody(qualified: string): Expr | undefined {
  return reg().bodySingletons.get(qualified);
}

/** P1-c c.2 (D-C2) — les membres de SURFACE d'un namespace, triés : la liste que cite
 * le refus nommé « n'est pas dans le prélude » (la source EST la doc, D-C1). */
export function stdlibNsMembers(ns: string): string[] {
  const out: string[] = [];
  for (const e of reg().byQualified.values()) if (e.ns === ns) out.push(e.member);
  return out.sort();
}

/** P1-c c.2 (M3/M4 aux APPLYS) — l'entrée du prélude dont le def CONTIENT un span. Un
 * corps-lambda rendu par un def stdlib (`order.by` → `(a, b) -> asc(…)`) s'échappe de
 * l'invocation par sa fermeture ; à l'apply, son span décalé (M4) est la SEULE identité
 * restante — elle rend le namespace (portée close des siblings) et le nom qualifié
 * (remap « (dans « order.by ») »). Scan linéaire : 24 entrées, chemin froid (gardé par
 * isStdlibSpan en amont). */
export function stdlibEntryOfSpan(from: number): StdlibEntry | undefined {
  if (from < STDLIB_SPAN_BASE) return undefined;
  for (const e of reg().byQualified.values()) {
    if (from >= e.def.from && from <= e.def.to) return e;
  }
  return undefined;
}

/** Un span appartient-il au prélude ? (M4 — le remap frontière de c.2.) */
export function isStdlibSpan(from: number): boolean {
  return from >= STDLIB_SPAN_BASE;
}
