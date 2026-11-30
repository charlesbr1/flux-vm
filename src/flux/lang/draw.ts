// src/flux/lang/draw.ts — P3 étape T2 : l'IR **ScenePlan** + le **CLASSIFIEUR DE STRATES**.
//
// Le plan CANVAS (statements top-level du script — décision owner D2 : la scène OVERLAY de
// l'instance) s'abaisse ici vers un DESCRIPTEUR DE SCÈNE RETENUE : un template statique ×
// des colonnes per-barre. Chaque expression est SPLITTÉE sur la ligne du pare-feu §3.2.5
// (display §2.2, les deux strates) par MAX-MUNCH :
//
//   • sous-arbre ANALYSE **maximal** → nœuds compute + UNE colonne « feed » (sink 'feed',
//     datapath EXISTANT — CSE/hash-consing partagés avec l'analyse via hooks.lowerExpr,
//     I6/I7 gratuits, zéro colonne si la scène ne lit pas le Model) ;
//   • const/tokens → foldés dans le template (littéraux directs ; tout le reste re-consomme
//     le CONST-FOLD BIT-SÛR du Lower : on abaisse, et un nœud resté `const` redevient une
//     constante de template — UNE seule arithmétique de fold dans tout le compilateur) ;
//   • générateurs CANVAS-only → descripteurs cosmétiques strate (b) (compositeur hôte,
//     HORS-oracle) — SAUF les combinateurs Model-purs : `lerp`/`since` à arguments DATA
//     restent strate (a) via le boundary (la géométrie f(Model) reste d'oracle, §2.2) ;
//     `spring` garde son ARGUMENT en feed (bord d'état : la valeur d'arrivée est d'oracle,
//     la trajectoire est cosmétique) ;
//   • forme MIXTE bornée → modulation `mod{op, a, b}` (arbre clos de feuilles
//     const/feed/screen/gen — l'aurore `5% + 4%·noise()`).
//
// LE CLASSIFIEUR POSSÈDE les trois différés T1 (doctrine §3.2.7 maxNodes-au-DAG : le typage
// vérifie la FORME au proxy AST, le lowering RE-VÉRIFIE post-inline exactement) :
//   ① le taint d'écran de NIVEAU VALEUR — l'alias (`s = screen`), la route def
//     (`def sw() = screen.w`) et leur composition n'échappent plus : la classification
//     OUVRE les corps de def (params liés aux classes des arguments) — les 3 pins
//     « limite v1 » de T1 flippent en rejects ;
//   ② le RE-COMPTE exact du budget (ops/instances sur le plan CONSTRUIT — primitives
//     d'événements et pools compris) — divergence assumée avec le proxy T1 : ici l'autorité
//     est le plan abaissé (splices de scène-valeur : hors tranche v1, cf. TRANCHE) ;
//   ③ la re-vérification d'ESPACES post-inline (mix data↔screen au niveau VALEUR, points
//     ET extrémités de segment).
//
// PER-BARRE : un nœud dont une prop/when porte ≥ 1 `feed` est PER-BARRE (le moteur
// l'évalue à chaque barre — classe per-barre §7.2 display, instanciée par le renderer) ;
// un nœud tout-const/cosmétique est STATIQUE (1 instance). Le flag est DÉRIVABLE du
// descripteur (présence de `feed`) — il n'est pas stocké. `bar.i ± k` en x est encodé
// SANS colonne (`{p:'bar', dx}` — le renderer connaît l'index ; l'offset chikou §203).
//
// TRANCHE v1 (limites MOTEUR propres — unsupported[], jamais un diagnostic de langage) :
//   • `for X in COLL { … }` (éléments de collection) et le SPLICE de scène-valeur : la
//     matérialisation d'éléments vec/window est hors tranche dataflow — le budget d'un
//     splice reste couvert par l'inférence (walkChild 'expr' × mult, T1) ;
//   • morph/focus/replay (P4), conteneurs de VUE (plan APP) : hors tranche ici ;
//   • contenu textuel PER-BARRE : `fmt.<f>(…)` s'encode (format ÉPINGLÉ = déterministe,
//     l'étiquette de valeur SANS strings-dataflow) ; toute autre string calculée reste
//     hors tranche (« labels seulement », dag.ts).
//
// ENCODAGE CANONIQUE (display §7.1) : le plan est un objet JSON-sérialisable ; sa forme
// canonique est le **JCS** (clés triées, -0→0, non-finis interdits — na = null), la MÊME
// discipline que le manifeste/meta du pack (pack/manifest.ts — un test épingle
// l'équivalence inter-couches) ⇒ le golden du descripteur et l'octet embarqué au pack
// sont LA MÊME chaîne. `v: SCENE_PLAN_VER` voyage DANS l'objet.
//
// Module SANS import de dag/infer (couche : ast + kinds + canvas + limits) — dag.ts (T2.b)
// fournit les hooks (patron BudgetOracles de canvas.ts) ; le pack (T2.c) consomme
// validateScenePlanShape pour la validation structurelle au load (schéma CLOS).

import type { Kind } from './kinds.ts';
import { measOfKind } from './kinds.ts';
import { showMeasUnits } from './units.ts';
import { presentationFor, type Scale } from './present.ts';
import type {
  Stmt, Expr, BlockItem, PrimStmt, PropEntry, OnStmt, SpawnStmt, EffectStmt, DefStmt,
} from './ast.ts';
import { SCENE_EVENT_NAMES, SCENE_EFFECT_NAMES } from './ast.ts';
import { showForged } from './show-forged.ts';
import {
  CANVAS_BUILTINS, EASE_NAMES, WAVE_KINDS, GROUP_PROPS, REPEAT_PROPS, EFFECT_PROPS, SCENE_PRIMS,
  propsForPrim, splitAnchor, parsePathData, litDurMs, litSpanBars, litPxValue,
  COLOR_TOKENS, SCREEN_FIELDS, SELF_FIELDS, SCENE_TOKEN_NAMES, SCENE_GEN_NAMES, SCENE_FMT_NAMES,
  planStrViolation, sceneStaticProps, pvHasPerBarLeaf, pvScalarViolation,
  pvPaintViolation, pvContentViolation, pvCoordViolation,
  SCENE_GEN_SCHEMA, SCENE_FMT_SCHEMA, genSchemaViolation, pvConstWorstAbs,
} from './canvas.ts';
import type { PathCmd, PropSpec } from './canvas.ts';
import {
  MAX_SCENE_OPS, MAX_SCENE_INSTANCES, SPAWN_POOL_CAP, PATH_CMDS_MAX, SCENE_GEN_ARGS_MAX, SCENE_VALUE_DEPTH_MAX,
  MAX_SCENE_EVENTS, MAX_SCENE_POOLS, MAX_SCENE_AMBIENT, MAX_EVENT_ACTIONS,
  SCENE_CONST_ABS_MAX, SCENE_DUR_MS_MAX, SCENE_SPAN_BARS_MAX, SCENE_BAR_DX_MAX, SCENE_SCALE_CHAIN_MAX,
  POLY_N_MAX,
} from './limits.ts';

// ── §1 — l'IR ───────────────────────────────────────────────────────────────

export const SCENE_PLAN_VER = 'scene-plan-v1';

/** T7.b — l'ÉCHELLE d'une sous-pane (§4.5 multi-échelle), le sous-ensemble PANE de
 * present.ts `Scale` (jamais shared-price [= axe prix, l'ABSENCE de yAxis], jamais
 * signed-auto [= volume, sa propre bande], jamais none). Le KIND du y nomme l'échelle
 * (present.ts, gelé §3.2.6) — c'est l'ADRESSAGE de la pane, pas de syntaxe neuve. */
export type YAxisScale = Extract<Scale, { t: 'fixed' } | { t: 'sym0' } | { t: 'around1' } | { t: 'zero-max' } | { t: 'auto' }>;

/** T7.b — l'AXE Y d'une coordonnée data-space. ABSENT du coord ⇒ axe PRIX (défaut
 * byte-identique — price/level partagent l'axe prix ; num/lit restent px neutres) ;
 * `vol` ⇒ la bande volume hôte ; `pane` ⇒ une sous-pane matchée par son échelle au run. */
export type YAxis = { a: 'vol' } | { a: 'pane'; s: YAxisScale };

/** T7.b — deux axes Y sont COMPATIBLES (même échelle physique, pour un segment) ssi : tous
 * deux prix (undefined), tous deux la bande volume, ou tous deux une pane de MÊME échelle. */
export function yAxisSame(a: YAxis | undefined, b: YAxis | undefined): boolean {
  if (a === undefined || b === undefined) return a === b; // prix ⟺ prix (seul undefined ≡ undefined)
  if (a.a !== b.a) return false; // vol ≠ pane
  if (a.a === 'vol') return true;
  const bs = (b as { a: 'pane'; s: YAxisScale }).s;
  return a.s.t === bs.t && (a.s.t !== 'fixed' || (bs.t === 'fixed' && a.s.lo === bs.lo && a.s.hi === bs.hi));
}

/** T7.b — libellé d'axe Y pour les diagnostics (§4.5). */
export function yAxisLabel(a: YAxis | undefined): string {
  if (a === undefined) return 'prix';
  if (a.a === 'vol') return 'volume';
  return a.s.t === 'fixed' ? `sous-pane [${a.s.lo},${a.s.hi}]` : `sous-pane ${a.s.t}`;
}

/** une VALEUR de prop du plan — l'algèbre close des deux strates. */
export type ScenePV =
  | { p: 'const'; v: number | null } // scalaire const-foldé (null = na)
  | { p: 'str'; v: string } // contenu/clé const
  | { p: 'color'; v: number } // couleur const-foldée (rgba u32)
  | { p: 'token'; t: string } // token/enum hôte (up/down/neutral, blend, waveKind, ease nu)
  | { p: 'dur'; ms: number } // durée wall (2s → 2000)
  | { p: 'span'; bars: number } // durée en barres (200 bars)
  | { p: 'screen'; f: string } // feuille screen.<f> — SYMBOLIQUE en ancre, strate (b) en arithmétique (§4.5)
  | { p: 'self'; f: string } // état de présentation self.<f>
  | { p: 'bar'; dx: number } // x per-barre : bar.i ± k (jamais une colonne)
  | { p: 'lastBar' } // chart.lastBar (fait d'hôte, symbolique)
  | { p: 'feed'; col: number } // colonne per-barre (strate a — colonne du sink 'feed')
  | { p: 'anchor'; base: ScenePV; dxPx: number } // ancre composite dataExpr ± Npx (§4.5 — dxPx SIGNÉ)
  | { p: 'gen'; g: string; args: ScenePV[] } // générateur/combinateur cosmétique (strate b)
  | { p: 'fmt'; f: string; args: ScenePV[] } // format épinglé fmt.<f> (étiquette de valeur)
  | { p: 'mod'; op: '+' | '-' | '*' | '/' | '%'; a: ScenePV; b: ScenePV } // forme mixte bornée
  | { p: 'neg'; a: ScenePV }
  | { p: 'pair'; a: ScenePV; b: ScenePV } // a -> b (prop animable / segment 2-points)
  | { p: 'coord'; x: ScenePV | null; y: ScenePV; space: 'data' | 'screen' | 'neutral'; yAxis?: YAxis } // x=null ⇒ barre live (comète) ; yAxis absent ⇒ axe prix (§4.5, T7.b)
  | { p: 'path'; cmds: PathCmd[] } // géométrie path (forme PARSÉE — jamais la string, T2/A0)
  | { p: 'per'; vals: ScenePV[] }; // par-instance (repeat déroulé, ordre row-major des rangées)

export interface SceneNode {
  /** tag : une primitive du set clos (SCENE_PRIMS), 'group' ou 'repeat'. */
  t: string;
  /** parent dans nodes (-1 = racine). Ordre du tableau = ordre de document (§7.1). */
  parent: number;
  /** identité de diff authorée (`key:` §4.6) — null = identité ordinale implicite. */
  key: ScenePV | null;
  /** condition per-barre `when` — un feed en pratique, un gen si cosmétique (hover). */
  when: ScenePV | null;
  /** multiplicateur d'instances (repeat) — null pour un nœud simple. */
  count: number | null;
  props: Record<string, ScenePV>;
}

export interface ScenePool {
  /** index (nodes) de la primitive poolée — `life:` vit dans ses props. */
  prim: number;
  mode: { m: 'spawn' } | { m: 'burst'; n: number } | { m: 'rate'; r: ScenePV };
  /** plafond CONST host-fixe gravé au plan (§7.3 — le taux runtime est clampé dessus). */
  cap: number;
}

export type SceneEventSpec =
  | { e: 'cond'; on: ScenePV } // bord LIVE d'un signal (0→1 dernière barre)
  | { e: 'every'; bars?: number; ms?: number; approx: boolean } // cadence (bars XOR ms)
  | { e: 'host'; name: string }; // hover/click/drag/enter/exit… (événement d'hôte)

export type SceneAction =
  | { a: 'pool'; pool: number } // déclenche un émetteur (spawn/burst/emit)
  | { a: 'nodes'; nodes: number[] } // instancie des nœuds template (prim/group d'action)
  | { a: 'tween'; path: string; from: ScenePV; to: ScenePV; over: ScenePV | null; ease: ScenePV | null }
  | { a: 'set'; path: string; v: ScenePV }
  | { a: 'effect'; fx: string; target: ScenePV | null; props: Record<string, ScenePV> };

export interface SceneEvent { on: SceneEventSpec; do: SceneAction[] }

export interface ScenePlan {
  v: string; // SCENE_PLAN_VER
  nodes: SceneNode[];
  events: SceneEvent[];
  pools: ScenePool[];
  /** actions AMBIANTES (tween/set/effect/émetteur top-level) — cadence/sémantique : T5. */
  ambient: SceneAction[];
  /** nombre de colonnes feed (les colonnes rident le sink 'feed' unique, dans cet ordre). */
  feeds: number;
  /** RE-COMPTE exact post-inline (②) — l'autorité du budget (§3.2.7 maxNodes-au-DAG). */
  budgets: { ops: number; instances: number };
}

// ── §2 — l'encodage canonique (JCS — la discipline du pack, manifest.ts) ────

/** JCS local (couche lang — le pack ne s'importe pas depuis ici) : clés triées, -0→0,
 * non-finis INTERDITS (na voyage en null), strings JSON. Un test épingle l'équivalence
 * avec pack/manifest.ts canonicalBytes (anti-dérive inter-couches). */
function jcs(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    const n = value as number;
    if (!Number.isFinite(n)) throw new Error('ScenePlan : nombre non fini (na = null)');
    return Object.is(n, -0) ? '0' : String(n);
  }
  if (t === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(jcs).join(',') + ']';
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + jcs(obj[k])).join(',') + '}';
  }
  throw new Error(`ScenePlan : valeur non sérialisable (${t})`);
}

/** LA forme canonique du descripteur (goldens + octet embarqué au pack meta). */
export function encodeScenePlan(plan: ScenePlan): string {
  return jcs(plan);
}

// ── §3 — validation structurelle (schéma CLOS — consommée par le loader T2.c) ──

const NODE_TAGS: ReadonlySet<string> = new Set([...SCENE_PRIMS, 'group', 'repeat']);

/** [R21-F2] ADMISSION effet×tag — dérivée de EFFECT_CH × TAG_KERNELS × KCH (display/
 * scene-anim + display/draw-list ; la loi de couches interdit l'import ici — la PARITÉ est
 * épinglée par test côté display). bounce (canal y=5) et shake (x=4) passent sur les 4
 * kernels ; pulse (half=1) n'existe QUE sur le kernel shape — seg (sommets figés), tex
 * (glyphes — kerning), mesh (tessellation) l'excluent. Absent de la table = tous tags admis.
 * Sans ce gate, un source VALIDE (`line {…, key:"k1"} … pulse "k1"`) traversait infer +
 * lowering + validation puis JETAIT DrawListError au compile display, hors de tout try
 * de production (scene-overlay:220). */
export const EFFECT_TAG_SUPPORT: Readonly<Record<string, ReadonlySet<string>>> = {
  pulse: new Set(['dot', 'circle', 'ring', 'square', 'triangle', 'poly', 'rect', 'backdrop']),
};

/** [R21-F2] tags des prims JUGÉES pour une cible d'effet à key STRING : la prim porteuse,
 * ou les prims DESCENDANTES d'un conteneur ciblé (miroir de descendantPrimOps, display) ;
 * conteneur vide ⇒ [] (skippé-consigné T7.f.1 — bénin, la défense runtime demeure). */
function effectTargetTags(nodes: ReadonlyArray<{ t: string; parent: number; key: unknown }>, keyV: string): string[] {
  const isPrim = (t: string): boolean => t !== 'group' && t !== 'repeat';
  const out: string[] = [];
  for (let ti = 0; ti < nodes.length; ti++) {
    const kk = nodes[ti].key as { p?: unknown; v?: unknown } | null;
    if (!kk || kk.p !== 'str' || kk.v !== keyV) continue;
    if (isPrim(nodes[ti].t)) { out.push(nodes[ti].t); continue; }
    for (let i = 0; i < nodes.length; i++) {
      if (!isPrim(nodes[i].t)) continue;
      let p = nodes[i].parent;
      while (p >= 0 && p !== ti) p = nodes[p].parent;
      if (p === ti) out.push(nodes[i].t);
    }
  }
  return out;
}
const PV_TAGS: ReadonlySet<string> = new Set([
  'const', 'str', 'color', 'token', 'dur', 'span', 'screen', 'self', 'bar', 'lastBar',
  'feed', 'anchor', 'gen', 'fmt', 'mod', 'neg', 'pair', 'coord', 'path', 'per',
]);
const PATH_ARITY: Readonly<Record<string, number>> = { M: 2, L: 2, Q: 4, C: 6, Z: 0 };
// sanitizer T6 (moitié STATIQUE) : les catalogues CLOS de noms — Sets locaux dérivés des
// sources uniques (canvas.ts pour tokens/gens/fmt/champs, ast.ts pour événements/effets).
const SCREEN_FIELD_SET: ReadonlySet<string> = new Set(SCREEN_FIELDS);
const SELF_FIELD_SET: ReadonlySet<string> = new Set(SELF_FIELDS);
/** paths légaux d'un `tween`/`set` du plan — `self.<f>` exactement (miroir infer §5 axe 3). */
const SELF_PATH_SET: ReadonlySet<string> = new Set(SELF_FIELDS.map((f) => `self.${f}`));
const EVENT_NAME_SET: ReadonlySet<string> = new Set(SCENE_EVENT_NAMES);
const EFFECT_NAME_SET: ReadonlySet<string> = new Set(SCENE_EFFECT_NAMES);
// tronque une valeur forgée pour un message d'erreur (jamais une string hostile entière) —
// l'implémentation T6R.a (§6quinquies #2) vit dans la FEUILLE show-forged.ts (O1 streak
// r1-A : partagée avec loader.ts ET wasm-run.ts, qui ne doit pas tirer ast/canvas via ce
// module — les workers de flotte chargent wasm-run). Sémantique et messages INCHANGÉS.
const show = showForged;

/** Vérifie qu'un objet inconnu EST un ScenePlan bien formé (frontière NON FIABLE — un pack
 * meta se forge) : schéma fermé à chaque niveau, index dans les bornes, caps re-vérifiés,
 * et depuis T6 la politique de NOMS close (allowlists tokens/gens/fmt/champs/événements/
 * effets/paths — dérivées des catalogues producteur), clés de props par-prim (vecteur
 * clé-profonde, note T2 #1), `per` exact aux rangées et budgets RE-COMPTÉS (miroir de
 * finish() — un claim forgé ne passe plus). Les clamps de VALEURS runtime = T6-runtime.
 * `sinkFeedCols` = colonnes réelles du sink 'feed' (cohérence). */
export function validateScenePlanShape(x: unknown, sinkFeedCols: number): { ok: true; plan: ScenePlan } | { ok: false; error: string } {
  const fail = (m: string): { ok: false; error: string } => ({ ok: false, error: `scenePlan : ${m}` });
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return fail('objet attendu');
  const o = x as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (!['v', 'nodes', 'events', 'pools', 'ambient', 'feeds', 'budgets'].includes(k)) return fail(`clé inconnue « ${show(k)} » (schéma fermé)`);
  }
  if (o.v !== SCENE_PLAN_VER) return fail(`version « ${show(o.v)} » ≠ ${SCENE_PLAN_VER}`);
  if (typeof o.feeds !== 'number' || !Number.isInteger(o.feeds) || o.feeds < 0 || o.feeds !== sinkFeedCols) {
    return fail(`feeds ${show(o.feeds)} ≠ colonnes du sink feed (${sinkFeedCols})`);
  }
  const feeds = o.feeds;
  if (!Array.isArray(o.nodes) || !Array.isArray(o.events) || !Array.isArray(o.pools) || !Array.isArray(o.ambient)) return fail('nodes/events/pools/ambient : tableaux attendus');
  const bud = o.budgets as Record<string, unknown> | null;
  if (bud === null || typeof bud !== 'object' || Array.isArray(bud) || Object.keys(bud).some((k) => k !== 'ops' && k !== 'instances')) return fail('budgets : { ops, instances } attendu');
  if (typeof bud.ops !== 'number' || typeof bud.instances !== 'number' || !Number.isInteger(bud.ops) || !Number.isInteger(bud.instances)) return fail('budgets : entiers attendus'); // purge A-F4 round 1
  if (bud.ops < 0 || bud.instances < 0 || bud.ops > MAX_SCENE_OPS || bud.instances > MAX_SCENE_INSTANCES) return fail(`budgets ${String(bud.ops)}/${String(bud.instances)} hors caps (${MAX_SCENE_OPS}/${MAX_SCENE_INSTANCES})`);

  let err = '';
  const bad = (m: string): false => { if (!err) err = m; return false; };
  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  // contexte de CONTAINMENT (resserrage round 1 INFO-2 — le validateur reflète les
  // invariants du PRODUCTEUR) : coordOk = position de prop (coord légale) ; inPer/inAnchor
  // = déjà sous un per/une ancre (imbrication interdite) ; rows = rangées du nœud porteur
  // (T6 : un `per` porte EXACTEMENT une val par rangée — dataBoundary n'émet que sous
  // dé-roulage > 1 rangée ; hors nœud [actions/pools/events], rows = 1 ⇒ per interdit).
  type PvCtx = { coordOk: boolean; inPer: boolean; inAnchor: boolean; rows: number };
  const PV_VAL: PvCtx = { coordOk: false, inPer: false, inAnchor: false, rows: 1 };
  const pv = (v: unknown, depth: number, kctx: PvCtx): boolean => {
    if (depth > SCENE_VALUE_DEPTH_MAX) return bad('valeur trop profonde');
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return bad('valeur : objet attendu');
    // T7.a purge r1-F1 (HIGH) : clôture UNIFORME des sous-arbres PURS-CONST — à la
    // RACINE de chaque position (depth 0 : props/when/key/actions/pools), l'éval
    // pire-cas de tout sous-arbre pur ≤ ABS. La borne per-feuille ne bornait pas le
    // PRODUIT d'un mod-tree forgé (×19 feuilles ≤ ABS ≈ 6e302 fini) — aux positions
    // coord il atteignait xfPoint qui fabriquait Inf−Inf = NaN au slot GPU sur plan
    // VALIDÉ (repro A-r1). Forge-only : les émissions légales foldent les tout-const.
    if (depth === 0 && pvConstWorstAbs(v) > SCENE_CONST_ABS_MAX) {
      return bad(`sous-arbre const : éval pire-cas > ${SCENE_CONST_ABS_MAX} (magnitude T7.a — clôture F64 uniforme)`);
    }
    const p = v as Record<string, unknown>;
    if (typeof p.p !== 'string' || !PV_TAGS.has(p.p)) return bad(`valeur : tag « ${show(p.p)} » inconnu`);
    const keysOk = (allowed: string[]): boolean => {
      for (const k of Object.keys(p)) if (k !== 'p' && !allowed.includes(k)) return bad(`valeur ${p.p} : clé « ${show(k)} » inconnue`);
      return true;
    };
    switch (p.p) {
      // magnitude : AUTORITÉ UNIQUE = la clôture uniforme pvConstWorstAbs à la racine
      // (purge r1 — la borne per-feuille ici la SHADOWAIT : mutants survivants, leçon
      // corrupteur en version mutante ; le walker borne toute feuille ET tout produit)
      case 'const': return keysOk(['v']) && (p.v === null || isNum(p.v) || bad('const : nombre fini ou null'));
      case 'str': {
        if (!keysOk(['v'])) return false;
        if (typeof p.v !== 'string') return bad('str : string');
        const why = planStrViolation(p.v); // T6 — politique closed-neutral (note T2 #2)
        return why === null || bad(`str : ${why}`);
      }
      case 'color': return keysOk(['v']) && ((isNum(p.v) && Number.isInteger(p.v) && p.v >= 0 && p.v <= 0xffffffff) || bad('color : u32'));
      case 'token': return keysOk(['t']) && ((typeof p.t === 'string' && SCENE_TOKEN_NAMES.has(p.t)) || bad(`token : « ${show(p.t)} » hors catalogue`));
      case 'dur': return keysOk(['ms']) && ((isNum(p.ms) && p.ms >= 0 && p.ms <= SCENE_DUR_MS_MAX) || bad(`dur : ms dans [0, ${SCENE_DUR_MS_MAX}] (magnitude T7.a)`));
      case 'span': return keysOk(['bars']) && ((isNum(p.bars) && p.bars >= 0 && p.bars <= SCENE_SPAN_BARS_MAX) || bad(`span : bars dans [0, ${SCENE_SPAN_BARS_MAX}] (magnitude T7.a)`));
      case 'screen': return keysOk(['f']) && ((typeof p.f === 'string' && SCREEN_FIELD_SET.has(p.f)) || bad(`screen : champ « ${show(p.f)} » hors catalogue`));
      case 'self': return keysOk(['f']) && ((typeof p.f === 'string' && SELF_FIELD_SET.has(p.f)) || bad(`self : champ « ${show(p.f)} » hors catalogue`));
      case 'bar': return keysOk(['dx']) && ((isNum(p.dx) && Math.abs(p.dx) <= SCENE_BAR_DX_MAX) || bad(`bar : |dx| ≤ ${SCENE_BAR_DX_MAX} (magnitude T7.a)`));
      case 'lastBar': return keysOk([]);
      case 'feed': return keysOk(['col']) && ((isNum(p.col) && Number.isInteger(p.col) && p.col >= 0 && p.col < feeds) || bad(`feed : col hors [0, ${feeds})`));
      case 'anchor':
        // resserrage round 1 (INFO-2) : jamais d'ancre DANS une ancre (splitAnchor rejette
        // la double ancre à la production — le validateur reflète l'invariant producteur)
        if (kctx.inAnchor) return bad('anchor : ancre dans une ancre (double ancre)');
        // magnitude du dxPx : autorité unique = clôture uniforme (le walker compte |dxPx|)
        return keysOk(['base', 'dxPx']) && (isNum(p.dxPx) || bad('anchor : dxPx nombre')) && pv(p.base, depth + 1, { ...kctx, inAnchor: true, coordOk: false });
      case 'gen': case 'fmt': {
        const nameKey = p.p === 'gen' ? 'g' : 'f';
        if (!keysOk([nameKey, 'args'])) return false;
        const nm = p[nameKey];
        if (typeof nm !== 'string' || !(p.p === 'gen' ? SCENE_GEN_NAMES : SCENE_FMT_NAMES).has(nm)) return bad(`${p.p} : nom « ${show(nm)} » hors catalogue`);
        if (!Array.isArray(p.args) || (p.args as unknown[]).length > SCENE_GEN_ARGS_MAX) return bad(`${p.p} : args (tableau ≤ ${SCENE_GEN_ARGS_MAX})`);
        if (!(p.args as unknown[]).every((a) => pv(a, depth + 1, { ...kctx, coordOk: false }))) return false;
        // V0 (T7-frontière) : les args d'un GEN sont un contexte SCALAIRE (le packer les
        // évalue uniformément — un token/str/fmt/coord/path/anchor y rendait un crash
        // pré-T6R.a, désormais na mort-visible ; la classe reste refusée ICI, à la
        // frontière). Le walk court sur des args que pv() vient de shape-valider.
        // T7.e — EXCEPTION portée par le schéma : les slots 'paint' des gens de PEINTURE
        // (mix/fade) sont des COULEURS — leur classe est tenue par genSchemaViolation
        // (→ pvPaintViolation) plus bas ; les autres slots restent le contexte V0.
        if (p.p === 'gen') {
          const slots = SCENE_GEN_SCHEMA[nm]?.slots;
          const args = p.args as unknown[];
          for (let i = 0; i < args.length; i++) {
            if (slots?.[i] === 'paint') continue; // jamais un slot rest — les rest sont scalaires
            const w = pvScalarViolation(args[i]);
            if (w !== null) return bad(`gen ${show(nm)} : arg « ${w} » non scalaire (contexte scalaire du pack v1)`);
          }
        } else {
          // purge V0-r1 (finding A HIGH r1) : les args de FMT = contexte scalaire à
          // EXEMPTION STR-RACINE (textAt scene-pack:642 ne passe verbatim QUE le
          // str-racine — un str IMBRIQUÉ repart à scalarAt et jette ; l'exemption
          // totale du V0 initial laissait fmt.num(token) forgé/légal crasher au paint)
          for (const a of p.args as unknown[]) {
            if ((a as Record<string, unknown>)?.p === 'str') continue;
            const w = pvScalarViolation(a);
            if (w !== null) return bad(`fmt ${show(nm)} : arg « ${w} » non scalaire (scalaire ou str-racine)`);
          }
        }
        // T7.a a2 (typage plein des args) — SCHÉMA en forme ÉMISE : arité + classe par
        // slot, vérificateur UNIQUE partagé avec le garde producteur genGuard (source
        // unique canvas.ts ; complétude noms ≡ schémas pinnée in-suite, patron
        // TAG_KERNELS). La récursion pv() ci-dessus a déjà shape-validé les args ; les
        // corps d'ease appliquée sont re-vérifiés par LEUR schéma via cette récursion.
        {
          const sch = (p.p === 'gen' ? SCENE_GEN_SCHEMA : SCENE_FMT_SCHEMA)[nm];
          if (sch === undefined) return bad(`${p.p} ${show(nm)} : sans schéma (complétude T7.a)`); // ceinture — la complétude est pinnée
          const sv = genSchemaViolation(sch, p.args as unknown[]);
          if (sv !== null) return bad(`${p.p} ${show(nm)} : ${sv} (schéma T7.a)`);
        }
        return true;
      }
      case 'mod':
        return keysOk(['op', 'a', 'b']) && ((['+', '-', '*', '/', '%'] as unknown[]).includes(p.op) || bad('mod : op')) && pv(p.a, depth + 1, { ...kctx, coordOk: false }) && pv(p.b, depth + 1, { ...kctx, coordOk: false });
      case 'neg': return keysOk(['a']) && pv(p.a, depth + 1, { ...kctx, coordOk: false });
      case 'pair': return keysOk(['a', 'b']) && pv(p.a, depth + 1, kctx) && pv(p.b, depth + 1, kctx);
      case 'coord': {
        // resserrage round 1 (INFO-2) : une coordonnée ne vit qu'en POSITION de prop
        // (top, ou côté d'une paire de points top — le segment) — jamais imbriquée
        if (!kctx.coordOk) return bad('coord : hors position de prop');
        if (!keysOk(['x', 'y', 'space', 'yAxis'])) return false;
        if (!(['data', 'screen', 'neutral'] as unknown[]).includes(p.space)) return bad('coord : space');
        // T7.b — yAxis OPTIONNEL (absent ⇒ axe prix) : schéma CLOS, data-space seul, échelle
        // fixed bornée + lo<hi (miroir de la normalisation du producteur — jamais l'auto-check
        // sur plan légal). Un pack forgé ne porte ni vol/pane hors data, ni échelle hors table.
        if (p.yAxis !== undefined) {
          if (p.space !== 'data') return bad('coord : yAxis seulement en data-space');
          const ax = p.yAxis as Record<string, unknown>;
          if (typeof ax !== 'object' || ax === null || Array.isArray(ax)) return bad('coord : yAxis objet');
          if (ax.a === 'vol') {
            if (Object.keys(ax).length !== 1) return bad('coord : yAxis vol (clé unique)');
          } else if (ax.a === 'pane') {
            const s = ax.s as Record<string, unknown>;
            if (Object.keys(ax).length !== 2 || typeof s !== 'object' || s === null || Array.isArray(s)) return bad('coord : yAxis pane');
            if (s.t === 'fixed') {
              if (Object.keys(s).length !== 3 || !isNum(s.lo) || !isNum(s.hi) || Math.abs(s.lo) > SCENE_CONST_ABS_MAX || Math.abs(s.hi) > SCENE_CONST_ABS_MAX || !(s.hi > s.lo)) return bad(`coord : yAxis fixed {lo < hi, |·| ≤ ${SCENE_CONST_ABS_MAX}}`);
            } else if (s.t === 'sym0' || s.t === 'around1' || s.t === 'zero-max' || s.t === 'auto') {
              if (Object.keys(s).length !== 1) return bad('coord : yAxis échelle (clé unique)');
            } else return bad('coord : yAxis échelle hors catalogue');
          } else return bad('coord : yAxis famille');
        }
        if (p.x !== null && !pv(p.x, depth + 1, { ...kctx, coordOk: false })) return false;
        return pv(p.y, depth + 1, { ...kctx, coordOk: false });
      }
      case 'path': {
        if (!keysOk(['cmds']) || !Array.isArray(p.cmds) || (p.cmds as unknown[]).length === 0 || (p.cmds as unknown[]).length > PATH_CMDS_MAX) return bad('path : cmds (1..cap)');
        for (const c of p.cmds as unknown[]) {
          if (c === null || typeof c !== 'object' || Array.isArray(c)) return bad('path : cmd objet');
          const cc = c as Record<string, unknown>;
          if (typeof cc.c !== 'string' || PATH_ARITY[cc.c] === undefined) return bad('path : commande hors M/L/Q/C/Z');
          if (Object.keys(cc).some((k) => k !== 'c' && k !== 'xs')) return bad('path : clé inconnue');
          if (!Array.isArray(cc.xs) || (cc.xs as unknown[]).length !== PATH_ARITY[cc.c] || (cc.xs as unknown[]).some((n) => !isNum(n))) return bad(`path : ${cc.c} arité/nombres`);
          // T7.a purge r1''-F1 (A'' HIGH) : les xs sont des nombres BRUTS hors-PV — LA
          // seule route de magnitude qui échappait au walker (1e300 → ×gsPath Inf →
          // contour cos·Inf−sin·Inf = NaN au buffer de sommets). Miroir du choke
          // parsePathData (producteur/infer).
          if ((cc.xs as number[]).some((n) => Math.abs(n) > SCENE_CONST_ABS_MAX)) return bad(`path : coordonnée hors gamme (|xs| ≤ ${SCENE_CONST_ABS_MAX} — magnitude T7.a)`);
        }
        return true;
      }
      case 'per': {
        // resserrage round 1 (INFO-2) : jamais de per DANS un per (la frontière
        // per-instance ne s'imbrique pas à la production — invariant producteur)
        if (kctx.inPer) return bad('per : per dans un per');
        // T6 : dataBoundary n'émet un per QUE sous dé-roulage (> 1 rangée, non-collapsé)
        // et avec EXACTEMENT une val par rangée du nœud porteur — le miroir est exact.
        if (kctx.rows < 2) return bad('per : hors contexte per-instance (rangées < 2)');
        if (!keysOk(['vals']) || !Array.isArray(p.vals) || (p.vals as unknown[]).length > MAX_SCENE_INSTANCES) return bad('per : vals (1..instances)');
        if ((p.vals as unknown[]).length !== kctx.rows) return bad(`per : ${(p.vals as unknown[]).length} vals ≠ ${kctx.rows} rangées du nœud`);
        return (p.vals as unknown[]).every((a) => pv(a, depth + 1, { ...kctx, inPer: true, coordOk: false }));
      }
    }
    return bad('valeur inconnue');
  };

  const nodes = o.nodes as unknown[];
  if (nodes.length > MAX_SCENE_OPS) return fail(`${nodes.length} nœuds > ${MAX_SCENE_OPS}`);
  // T6 : mult[i] = rangées du nœud (Π counts du chemin, soi compris) — le MÊME produit que
  // finish() du producteur ; nourrit le per-exact et le re-compte des budgets plus bas.
  const mult: number[] = [];
  // T7.a (magnitude — ruling owner « borne au validateur ») : fold de la CHAÎNE de scale
  // const le long des conteneurs (miroir EXACT de finish() producteur) — des consts chacun
  // légaux composent sans borne par-feuille ; le produit se borne ICI.
  const chain: number[] = [];
  // T5.a — les keys STRING des nœuds (cibles d'effet légales : miroir du producteur)
  const nodeKeys = new Set<string>();
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i] as Record<string, unknown>;
    if (n === null || typeof n !== 'object' || Array.isArray(n)) return fail(`nodes[${i}] : objet attendu`);
    for (const k of Object.keys(n)) if (!['t', 'parent', 'key', 'when', 'count', 'props'].includes(k)) return fail(`nodes[${i}] : clé « ${show(k)} » inconnue`);
    if (typeof n.t !== 'string' || !NODE_TAGS.has(n.t)) return fail(`nodes[${i}] : tag « ${show(n.t)} » hors set clos`);
    if (typeof n.parent !== 'number' || !Number.isInteger(n.parent) || n.parent < -1 || n.parent >= i) return fail(`nodes[${i}] : parent ${show(n.parent)} invalide (avant soi, -1 = racine)`);
    // T6 : un enfant ne vit que sous un CONTENEUR (group/repeat) — les prims sont des feuilles
    if (n.parent >= 0) {
      const pt = (nodes[n.parent] as Record<string, unknown>).t;
      if (pt !== 'group' && pt !== 'repeat') return fail(`nodes[${i}] : parent ${String(n.parent)} n'est pas un conteneur (${show(pt)})`);
    }
    // T6 : count ne vit QUE sur un repeat (le producteur ne l'émet nulle part ailleurs —
    // un count forgé sur une prim divergerait re-compte ⇄ packer)
    if (n.count !== null && n.t !== 'repeat') return fail(`nodes[${i}] : count sur un ${n.t} (repeat seulement)`);
    if (n.count !== null && (typeof n.count !== 'number' || !Number.isInteger(n.count) || n.count < 0 || n.count > MAX_SCENE_INSTANCES)) return fail(`nodes[${i}] : count invalide`);
    const m = (n.parent >= 0 ? mult[n.parent] : 1) * (n.t === 'repeat' && typeof n.count === 'number' ? n.count : 1);
    mult.push(m);
    // T7.a — les props de CE nœud ne sont validées que plus bas dans cette itération :
    // lecture DÉFENSIVE (pvConstWorstAbs est total sur forme inconnue — éval EXACTE des
    // sous-arbres purs, purge r1' : la ÷ pure compte sa vraie valeur) ; parent < i ⇒
    // chain[parent] est déjà posé quand un enfant arrive.
    {
      const rawProps = n.props !== null && typeof n.props === 'object' && !Array.isArray(n.props) ? (n.props as Record<string, unknown>) : null;
      const cScale = n.t === 'group' || n.t === 'repeat' ? Math.max(1, pvConstWorstAbs(rawProps?.scale)) : 1;
      const ch = (n.parent >= 0 ? chain[n.parent] : 1) * cScale;
      chain.push(ch);
      if (ch > SCENE_SCALE_CHAIN_MAX) return fail(`nodes[${i}] : chaîne de scale const ×${ch} > ${SCENE_SCALE_CHAIN_MAX} (magnitude T7.a — assemblage F64 borné)`);
    }
    const vctx: PvCtx = { coordOk: false, inPer: false, inAnchor: false, rows: m };
    err = '';
    if (n.key !== null && !pv(n.key, 0, vctx)) return fail(`nodes[${i}].key : ${err}`);
    if (n.key !== null && (n.key as Record<string, unknown>).p === 'str') nodeKeys.add((n.key as { v: string }).v);
    if (n.when !== null && !pv(n.when, 0, vctx)) return fail(`nodes[${i}].when : ${err}`);
    // V1 (T7-frontière) : when = contexte SCALAIRE (scalarAt à i ou -1 — un token/str y
    // jetait au paint, cellules mesurées). key = jamais évalué au pack (résolution
    // structurelle draw-list, index 0) — pas de règle, documenté.
    if (n.when !== null) {
      const w = pvScalarViolation(n.when);
      if (w !== null) return fail(`nodes[${i}].when : « ${w} » hors classe scalar (contexte du pack v1 — T7F)`);
    }
    if (n.props === null || typeof n.props !== 'object' || Array.isArray(n.props)) return fail(`nodes[${i}].props : objet attendu`);
    // T6 (note T2 #1 — vecteur clé-profonde) : les clés de props sont CLOSES par le modèle
    // du tag (tables null-proto de canvas.ts ⇒ __proto__/constructor n'y existent jamais)
    const spec = n.t === 'group' ? GROUP_PROPS : n.t === 'repeat' ? REPEAT_PROPS : propsForPrim(n.t); // V2 : repeat = TRIO fx seul
    const statik = sceneStaticProps(n.t as string);
    const pctx: PvCtx = { coordOk: true, inPer: false, inAnchor: false, rows: m };
    for (const [k2, v2] of Object.entries(n.props as Record<string, unknown>)) {
      if (spec[k2] === undefined) return fail(`nodes[${i}].props : clé « ${show(k2)} » hors modèle de ${n.t}`);
      if (!pv(v2, 0, pctx)) return fail(`nodes[${i}].props.${k2} : ${err}`);
      // T6 (purge A round 1) : position STATIQUE du pack — jamais de feuille per-barre
      // (le packer évalue ces props à i=-1 ; un feed/bar y jetterait AU PAINT). Le walk
      // court sur un PV que pv() vient de shape-valider (profondeur déjà bornée).
      if (statik.includes(k2) && pvHasPerBarLeaf(v2)) {
        return fail(`nodes[${i}].props.${k2} : per-barre à une position STATIQUE du pack (${n.t}.${k2} — T6)`);
      }
      // V1 (T7-frontière) : la CLASSE de la racine suit la position (PropSpec.t — la
      // même table que la clôture des clés). Forge-seule : un token/str/fmt/coord/path/
      // anchor à une racine scalaire-évaluée jetait « résidu non scalaire » au paint
      // (43 cellules mesurées) ; blend/lifespan/keyid/pathData = non-lus ou défensifs
      // au pack v1 (0 cellule de crash) — pas de règle, documenté.
      {
        const cls = spec[k2].t;
        const w = cls === 'scalar' || cls === 'depthz' || cls === 'geomN' ? pvScalarViolation(v2)
          : cls === 'content' ? pvContentViolation(v2)
          : cls === 'paint' ? pvPaintViolation(v2)
          : cls === 'coord' ? pvCoordViolation(v2)
          : null;
        if (w !== null) return fail(`nodes[${i}].props.${k2} : « ${w} » hors classe ${cls} (contexte du pack v1 — T7F)`);
        // T7.a a3 (ratification n-gons) : geomN = const ENTIER 3..POLY_N_MAX à la RACINE —
        // le chemin légal est borné à l'infer ; un forge {p:'feed'}/{v:5.5} donnait un n
        // per-instance FRACTIONNAIRE au pack (pick arrondit, le fs non — INFO r8 T4.a).
        // La ceinture pack (round+clamp au param poly) reste la défense en profondeur.
        if (cls === 'geomN') {
          const g = v2 as Record<string, unknown>;
          if (g.p !== 'const' || typeof g.v !== 'number' || !Number.isInteger(g.v) || g.v < 3 || g.v > POLY_N_MAX) {
            return fail(`nodes[${i}].props.${k2} : geomN = const entier 3..${POLY_N_MAX} (ratification T7.a)`);
          }
        }
      }
    }
  }
  const pools = o.pools as unknown[];
  if (pools.length > MAX_SCENE_POOLS) return fail(`${pools.length} pools > ${MAX_SCENE_POOLS} (T6)`);
  const actOk = (a: unknown, where: string): { ok: true } | { ok: false; error: string } => {
    if (a === null || typeof a !== 'object' || Array.isArray(a)) return fail(`${where} : objet attendu`);
    const ac = a as Record<string, unknown>;
    err = '';
    switch (ac.a) {
      case 'pool':
        if (Object.keys(ac).some((k) => k !== 'a' && k !== 'pool')) return fail(`${where} : clé inconnue`);
        if (typeof ac.pool !== 'number' || !Number.isInteger(ac.pool) || ac.pool < 0 || ac.pool >= pools.length) return fail(`${where} : pool hors bornes`);
        return { ok: true };
      case 'nodes':
        if (Object.keys(ac).some((k) => k !== 'a' && k !== 'nodes')) return fail(`${where} : clé inconnue`);
        if (!Array.isArray(ac.nodes) || (ac.nodes as unknown[]).some((v) => typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= nodes.length)) return fail(`${where} : nodes hors bornes`);
        return { ok: true };
      case 'tween':
        if (Object.keys(ac).some((k) => !['a', 'path', 'from', 'to', 'over', 'ease'].includes(k))) return fail(`${where} : clé inconnue`);
        if (typeof ac.path !== 'string' || !SELF_PATH_SET.has(ac.path)) return fail(`${where} : path « ${show(ac.path)} » hors self.<f>`);
        if (!pv(ac.from, 0, PV_VAL) || !pv(ac.to, 0, PV_VAL)) return fail(`${where} : ${err}`);
        if (ac.over !== null && !pv(ac.over, 0, PV_VAL)) return fail(`${where} : ${err}`);
        if (ac.ease !== null && !pv(ac.ease, 0, PV_VAL)) return fail(`${where} : ${err}`);
        return { ok: true };
      case 'set':
        if (Object.keys(ac).some((k) => !['a', 'path', 'v'].includes(k))) return fail(`${where} : clé inconnue`);
        if (typeof ac.path !== 'string' || !SELF_PATH_SET.has(ac.path)) return fail(`${where} : path « ${show(ac.path)} » hors self.<f>`);
        if (!pv(ac.v, 0, PV_VAL)) return fail(`${where} : ${err}`);
        return { ok: true };
      case 'effect': {
        if (Object.keys(ac).some((k) => !['a', 'fx', 'target', 'props'].includes(k))) return fail(`${where} : clé inconnue`);
        if (typeof ac.fx !== 'string' || !EFFECT_NAME_SET.has(ac.fx)) return fail(`${where} : fx « ${show(ac.fx)} » hors vocabulaire`);
        if (ac.target !== null && !pv(ac.target, 0, PV_VAL)) return fail(`${where} : ${err}`);
        // T5.a (ruling cible 2026-07-17) : target v1 = la key STRING d'un nœud déclaré ;
        // flash reste le voile global (cible refusée) — miroir exact du producteur (finish).
        if (ac.target !== null) {
          if (ac.fx === 'flash') return fail(`${where} : flash ne prend pas de cible (voile global v1 — T5)`);
          const tp = ac.target as Record<string, unknown>;
          if (tp.p !== 'str') return fail(`${where} : cible d'effet v1 = key string const (reçu ${show(tp.p)} — T5)`);
          if (!nodeKeys.has(tp.v as string)) return fail(`${where} : cible « ${show(tp.v)} » sans nœud à cette key (T5)`);
          // [R21-F2] canal×kernel : le même refus que le producteur (finish) — un plan
          // forgé line×pulse ne doit jamais atteindre le throw de compileDrawProgram
          const supV = EFFECT_TAG_SUPPORT[ac.fx];
          if (supV !== undefined) {
            const tgs = effectTargetTags(nodes as ReadonlyArray<{ t: string; parent: number; key: unknown }>, tp.v as string);
            if (tgs.length > 0 && !tgs.some((t2) => supV.has(t2))) {
              return fail(`${where} : effet '${ac.fx}' sur '${show(tp.v)}' (${[...new Set(tgs)].join('/')}) : canal hors-kernel (KCH)`);
            }
          }
        }
        if (ac.props === null || typeof ac.props !== 'object' || Array.isArray(ac.props)) return fail(`${where} : props objet`);
        for (const [k2, v2] of Object.entries(ac.props as Record<string, unknown>)) {
          if (EFFECT_PROPS[k2] === undefined) return fail(`${where} : clé « ${show(k2)} » hors modèle d'effet`);
          if (!pv(v2, 0, PV_VAL)) return fail(`${where}.${k2} : ${err}`);
        }
        return { ok: true };
      }
      default: return fail(`${where} : action « ${show(ac.a)} » inconnue`);
    }
  };
  for (let i = 0; i < pools.length; i++) {
    const pl = pools[i] as Record<string, unknown>;
    if (pl === null || typeof pl !== 'object' || Array.isArray(pl)) return fail(`pools[${i}] : objet attendu`);
    if (Object.keys(pl).some((k) => !['prim', 'mode', 'cap'].includes(k))) return fail(`pools[${i}] : clé inconnue`);
    if (typeof pl.prim !== 'number' || !Number.isInteger(pl.prim) || pl.prim < 0 || pl.prim >= nodes.length) return fail(`pools[${i}] : prim hors bornes`);
    if (pl.cap !== SPAWN_POOL_CAP) return fail(`pools[${i}] : cap ${show(pl.cap)} ≠ plafond host (${SPAWN_POOL_CAP})`);
    const md = pl.mode as Record<string, unknown> | null;
    if (md === null || typeof md !== 'object' || Array.isArray(md)) return fail(`pools[${i}] : mode objet`);
    err = '';
    if (md.m === 'spawn') { if (Object.keys(md).length !== 1) return fail(`pools[${i}] : mode spawn`); }
    else if (md.m === 'burst') { if (Object.keys(md).some((k) => k !== 'm' && k !== 'n') || typeof md.n !== 'number' || !Number.isInteger(md.n) || md.n < 1 || md.n > SPAWN_POOL_CAP) return fail(`pools[${i}] : burst n (1..cap)`); }
    else if (md.m === 'rate') { if (Object.keys(md).some((k) => k !== 'm' && k !== 'r') || !pv(md.r, 0, PV_VAL)) return fail(`pools[${i}] : rate — ${err}`); }
    else return fail(`pools[${i}] : mode « ${show(md.m)} » inconnu`);
  }
  // T6 : le claim budgets est RE-COMPTÉ — miroir EXACT de finish() (ops = nœuds + pools ;
  // instances = Σ prims × Π counts + Σ pools au plafond). Un plan forgé ne peut plus
  // sous-déclarer : le claim ≤ caps (vérifié plus haut) borne transitivement le réel.
  {
    let realInst = 0;
    for (let i = 0; i < nodes.length; i++) {
      const t = (nodes[i] as Record<string, unknown>).t;
      if (t !== 'group' && t !== 'repeat') realInst += mult[i];
    }
    realInst += pools.length * (SPAWN_POOL_CAP - 1); // la prim du pool a déjà compté 1 (cap ≡ SPAWN_POOL_CAP, épinglé)
    const realOps = nodes.length + pools.length;
    if (bud.ops !== realOps || bud.instances !== realInst) {
      return fail(`budgets ${String(bud.ops)}/${String(bud.instances)} ≠ re-compte ${realOps}/${realInst}`);
    }
  }
  const events = o.events as unknown[];
  if (events.length > MAX_SCENE_EVENTS) return fail(`${events.length} événements > ${MAX_SCENE_EVENTS} (T6)`);
  for (let i = 0; i < events.length; i++) {
    const evx = events[i] as Record<string, unknown>;
    if (evx === null || typeof evx !== 'object' || Array.isArray(evx)) return fail(`events[${i}] : objet attendu`);
    if (Object.keys(evx).some((k) => k !== 'on' && k !== 'do')) return fail(`events[${i}] : clé inconnue`);
    const on = evx.on as Record<string, unknown> | null;
    if (on === null || typeof on !== 'object' || Array.isArray(on)) return fail(`events[${i}].on : objet attendu`);
    err = '';
    if (on.e === 'cond') { if (Object.keys(on).some((k) => k !== 'e' && k !== 'on') || !pv(on.on, 0, PV_VAL)) return fail(`events[${i}].on : cond — ${err}`); }
    else if (on.e === 'every') {
      if (Object.keys(on).some((k) => !['e', 'bars', 'ms', 'approx'].includes(k)) || typeof on.approx !== 'boolean') return fail(`events[${i}].on : every`);
      const hasBars = on.bars !== undefined, hasMs = on.ms !== undefined;
      if (hasBars === hasMs) return fail(`events[${i}].on : every porte bars XOR ms`);
      const q = (hasBars ? on.bars : on.ms) as unknown;
      if (!isNum(q) || q <= 0) return fail(`events[${i}].on : every quantité > 0`);
      // purge A-F1 r5 : une cadence en BARRES est un ENTIER ≥ 1 (miroir de l'inférence)
      if (hasBars && !Number.isInteger(q)) return fail(`events[${i}].on : every bars entier`);
    } else if (on.e === 'host') { if (Object.keys(on).some((k) => k !== 'e' && k !== 'name') || typeof on.name !== 'string' || !EVENT_NAME_SET.has(on.name)) return fail(`events[${i}].on : host « ${show(on.name)} » hors vocabulaire`); }
    else return fail(`events[${i}].on : « ${show(on.e)} » inconnu`);
    if (!Array.isArray(evx.do)) return fail(`events[${i}].do : tableau attendu`);
    const doList = evx.do as unknown[];
    if (doList.length > MAX_EVENT_ACTIONS) return fail(`events[${i}].do : ${doList.length} actions > ${MAX_EVENT_ACTIONS} (T6)`);
    for (let j = 0; j < doList.length; j++) {
      const r = actOk(doList[j], `events[${i}].do[${j}]`);
      if (!r.ok) return r;
    }
  }
  const amb = o.ambient as unknown[];
  if (amb.length > MAX_SCENE_AMBIENT) return fail(`${amb.length} actions ambient > ${MAX_SCENE_AMBIENT} (T6)`);
  for (let j = 0; j < amb.length; j++) {
    const r = actOk(amb[j], `ambient[${j}]`);
    if (!r.ok) return r;
  }
  return { ok: true, plan: o as unknown as ScenePlan };
}

// ── §4 — les hooks (fournis par dag.ts en T2.b — le module reste découplé) ──

export interface DrawHooks {
  /** abaisse un sous-arbre ANALYSE (Lower.expr — CSE/hash-consing partagés avec l'analyse) ;
   * null = échec, l'unsupported est DÉJÀ signalé côté hooks (anti-cascade : draw se tait).
   * env = liaisons nom → nœud visibles pour cet arbre (env top-level VIVANT du Lower +
   * liaisons de rangée du dé-roulage).
   * CONTRAT (consigné r6 pour le branchement T2.b) : ① lowerExpr est READ-ONLY sur env
   * (draw réutilise le même env entre dataPV/rangées/statements — seul lowerStmt mute via
   * les binds) ; ② les nœuds structurellement identiques DOIVENT être hash-consés (le
   * collapse per-instance et la dédup de colonnes en dépendent). */
  lowerExpr(e: Expr, env: Map<string, number>): number | null;
  /** abaisse un STATEMENT d'ANALYSE déroulé par le poly-plan repeat (plot/mark/…/bind). */
  lowerStmt(s: Stmt, env: Map<string, number>): void;
  /** nœud const (liaison de binder d'instance `i := k`). */
  constNode(v: number, at: { from: number; to: number }): number;
  /** valeur d'un nœud resté CONST après fold — la détection const des frontières (une seule
   * arithmétique de fold : celle du Lower, bit-sûre). */
  constValueOf(id: number): number | undefined;
  /** kind d'un expr au niveau template (annotation d'inférence — MÉTADONNÉE des feeds ;
   * best-effort : un corps de def multi-site porte l'annotation du dernier site typé ;
   * un kind ABSENT dégrade componentSpace vers 'neutral' — fail-open sur l'ESPACE data
   * seulement, le taint écran ① reste au classifieur ; consigné r6 pour T2.b). */
  kindAt(e: Expr): Kind | undefined;
  /** diagnostic de LANGAGE au lowering (ErrDim/ErrSceneBudget — ①②③ du classifieur). */
  diag(code: string, at: { from: number; to: number }, msg: string): void;
  /** limite de TRANCHE moteur (unsupported[] — jamais un diagnostic). */
  unsup(at: { from: number; to: number }, what: string): void;
}

// ── §5 — le classifieur / SceneLowerer ──────────────────────────────────────

/** classe d'une expression — bits de PROVENANCE (le treillis du split §2.2) : un bit se
 * POSE à la feuille et se PROPAGE à travers toute composition (y compris la frontière
 * d'appel d'un def — c'est le taint de NIVEAU VALEUR ①). */
interface Cls {
  data: boolean; // lit le Model (per-barre, abaissable — strate a)
  screen: boolean; // contient une feuille d'ÉCRAN au niveau VALEUR (①)
  cos: boolean; // contient un générateur/état de présentation (strate b)
}
const C = (data = false, screen = false, cos = false): Cls => ({ data, screen, cos });
const or2 = (a: Cls, b: Cls): Cls => C(a.data || b.data, a.screen || b.screen, a.cos || b.cos);

/** entrée de portée du classifieur (liaisons canvas locales + binders d'instance + params
 * de def ouverts). La valeur s'encode PARESSEUSEMENT au site de lecture. */
interface ScopeEntry {
  cls: Cls;
  /** expression liée (bind local / argument de def) — encodée au site avec SA portée. */
  expr?: Expr;
  /** portée où `expr` se classifie/encode (celle du SITE de liaison, capture lexicale). */
  exprScope?: Scope;
  /** alias du RECORD screen (`s = screen`) — un membre s.<f> redevient une feuille écran. */
  screenRec?: boolean;
  /** binder d'instance (repeat as i) : résolu par l'ENV de rangée (nœud const). */
  binder?: boolean;
}

class Scope {
  private readonly m = new Map<string, ScopeEntry>();
  private readonly parent: Scope | null;
  constructor(parent: Scope | null) { this.parent = parent; }
  get(n: string): ScopeEntry | null { return this.m.get(n) ?? this.parent?.get(n) ?? null; }
  set(n: string, e: ScopeEntry): void { this.m.set(n, e); }
}

/** contexte d'instance du dé-roulage : une rangée = un env (binder → nœud const) ; les
 * rangées d'un repeat imbriqué sont le PRODUIT row-major (ordre de document). Hors
 * dé-roulage : UNE rangée = l'env top-level VIVANT du Lower. */
interface InstCtx { rows: Array<Map<string, number>> }

const NA_PV: ScenePV = { p: 'const', v: null };

/** kinds de statements TOP-LEVEL que le dag route au SceneLowerer (T2.b) — la tranche
 * scène v1 STRICTE. `For` en fait partie (unsup « for-canvas » NET au lowering) ;
 * Morph/Focus/Replay/UiElement/App/Tool/Repr n'y sont PAS : le dag les compte sans les
 * router (ils compilent comme avant T2.b — leur abaissement est hors tranche v1).
 * ≠ isCanvasStmt (routage INTERNE du poly-plan, qui doit voir aussi Morph & co pour
 * les traiter en unsup imbriqué A-F3). */
export const SCENE_ROUTED_KINDS: ReadonlySet<string> = new Set([
  'Prim', 'Group', 'Repeat', 'For', 'On', 'Spawn', 'Tween', 'Set', 'Effect',
]);

export class SceneLowerer {
  private readonly nodes: SceneNode[] = [];
  private readonly events: SceneEvent[] = [];
  private readonly pools: ScenePool[] = [];
  private readonly ambient: SceneAction[] = [];
  /** registre des feeds : nœud → colonne (CSE des colonnes — un même nœud = UNE colonne). */
  private readonly feedIdxOf = new Map<number, number>();
  private readonly feedDeps: number[] = [];
  private readonly feedKinds: Array<Kind | undefined> = [];
  /** garde d'expansion (patron infer Q2) : compteur déterministe, jamais un wall-clock. */
  private fuel = MAX_SCENE_OPS * 256;
  private fuelOut = false;
  private sawCanvas = false;
  /** defs du programme (ouverts PAR LE CLASSIFIEUR — le taint ① traverse l'appel). */
  private defs: ReadonlyMap<string, DefStmt> = new Map();
  private readonly h: DrawHooks;

  constructor(h: DrawHooks) { this.h = h; }

  setDefs(defs: ReadonlyMap<string, DefStmt>): void { this.defs = defs; }

  // ── feeds (frontières du max-munch) ──────────────────────────────────────

  /** DÉSUCRE les combinateurs canvas Model-purs d'un sous-arbre DATA avant abaissement —
   * le Lower ne connaît ni `lerp` ni `since` : lerp(a,b,t) → a + (b − a)·t (arith pure,
   * dans l'oracle) ; since(sig) → barssince(sig) (le kernel d'analyse existant). Fabrique
   * des nœuds AST plats aux spans d'origine (diagnostics ancrés) ; récursif. */
  /** PRÉPARE un sous-arbre DATA pour l'abaissement (purges A-F1/A-F2 round 1) :
   *  ① SUBSTITUE les liaisons de travail canvas (un bind de bloc `group { m = ema(close,5) …}`
   *    n'existe pas dans l'env du Lower — sa valeur se splice STRUCTURELLEMENT, capture
   *    lexicale : la valeur se re-prépare dans SA portée de liaison ; capture-sûr PAR
   *    CONSTRUCTION : les formes traversées ne lient aucun nom) ;
   *  ② DÉSUCRE lerp/since Model-purs (lerp(a,b,t) → a+(b−a)·t ; since → barssince) — SAUF
   *    si un def utilisateur MASQUE le nom (lerp/since : le def gagne, le Lower l'inline ;
   *    barssince masqué : le kernel visé n'est plus adressable ⇒ pas de réécriture) ;
   *  ③ une forme NON traversée (let/match/bloc…) qui RÉFÉRENCE une liaison de bloc part en
   *    unsup PROPRE (le Lower ne peut pas la résoudre — fail-closed, jamais silencieux).
   * Retour null = unsup émis (anti-cascade : l'appelant rend na et se tait). */
  private prepData(e: Expr, sc: Scope): Expr | null {
    const walk = (x: Expr): Expr | null => this.prepData(x, sc);
    switch (e.kind) {
      case 'Ident': {
        const ent = sc.get(e.name);
        if (ent?.expr && ent.exprScope) return this.prepData(ent.expr, ent.exprScope);
        return e; // binder (l'env de rangée le résout) / host ref / bind top-level
      }
      case 'Call': {
        const callee = e.callee;
        const at = { from: e.from, to: e.to };
        const mk = (name: string, vals: Expr[]): Expr =>
          ({ kind: 'Call', callee: { kind: 'Ident', name, ...at }, args: vals.map((v) => ({ label: null, value: v, ...at })), ...at } as Expr);
        const lerpOf = (a: Expr, b: Expr, t: Expr): Expr =>
          ({ kind: 'Binary', op: '+', lhs: a, rhs: { kind: 'Binary', op: '*', lhs: { kind: 'Binary', op: '-', lhs: b, rhs: a, ...at } as Expr, rhs: t, ...at } as Expr, ...at } as Expr);
        // gardes def-shadow (A-F2) : classify résout les defs D'ABORD — le desugar suit la
        // MÊME règle, sinon miscompile silencieux (`def since(x) = x + 999`)
        const freeLerp = !this.defs.has('lerp') && !sc.get('lerp');
        const freeSince = !this.defs.has('since') && !this.defs.has('barssince') && !sc.get('since');
        if (callee.kind === 'Ident' && callee.name === 'lerp' && freeLerp && e.args.length === 3) {
          const a0 = walk(e.args[0].value), a1 = walk(e.args[1].value), a2 = walk(e.args[2].value);
          return a0 && a1 && a2 ? lerpOf(a0, a1, a2) : null;
        }
        if (callee.kind === 'Ident' && callee.name === 'since' && freeSince && e.args.length === 1) {
          const a0 = walk(e.args[0].value);
          return a0 ? mk('barssince', [a0]) : null;
        }
        if (callee.kind === 'Member' && callee.field === 'lerp' && freeLerp && e.args.length === 2) {
          const r = walk(callee.receiver), a0 = walk(e.args[0].value), a1 = walk(e.args[1].value);
          return r && a0 && a1 ? lerpOf(r, a0, a1) : null;
        }
        if (callee.kind === 'Member' && callee.field === 'since' && freeSince && e.args.length === 0) {
          const r = walk(callee.receiver);
          return r ? mk('barssince', [r]) : null;
        }
        const args: typeof e.args = [];
        for (const a of e.args) {
          const v = walk(a.value);
          if (!v) return null;
          args.push({ ...a, value: v });
        }
        if (callee.kind === 'Member') {
          const r = walk(callee.receiver);
          if (!r) return null;
          return { ...e, callee: { ...callee, receiver: r }, args };
        }
        return { ...e, args };
      }
      case 'Binary': { const l = walk(e.lhs), r = walk(e.rhs); return l && r ? { ...e, lhs: l, rhs: r } : null; }
      case 'Arrow': { const l = walk(e.lhs), r = walk(e.rhs); return l && r ? { ...e, lhs: l, rhs: r } : null; }
      case 'Neg': case 'Not': { const o = walk(e.operand); return o ? ({ ...e, operand: o } as Expr) : null; }
      case 'Paren': {
        const items: typeof e.items = [];
        for (const it of e.items) {
          const v = walk(it.value);
          if (!v) return null;
          const rt = it.rangeTo ? walk(it.rangeTo) : null;
          if (it.rangeTo && !rt) return null;
          items.push({ ...it, value: v, rangeTo: it.rangeTo ? rt! : it.rangeTo });
        }
        return { ...e, items };
      }
      case 'Ternary': case 'If': {
        const c = walk(e.cond), t = walk(e.then), f = walk(e.else);
        return c && t && f ? { ...e, cond: c, then: t, else: f } : null;
      }
      case 'Coalesce': { const l = walk(e.lhs), r = walk(e.rhs); return l && r ? { ...e, lhs: l, rhs: r } : null; }
      case 'Index': { const r = walk(e.receiver), i = walk(e.index); return r && i ? { ...e, receiver: r, index: i } : null; }
      case 'Clock': { const r = walk(e.receiver); return r ? { ...e, receiver: r } : null; }
      case 'Member': {
        if (e.receiver.kind === 'Ident') {
          const ent = sc.get(e.receiver.name);
          if (ent?.expr && ent.exprScope) {
            const r = this.prepData(ent.expr, ent.exprScope);
            return r ? { ...e, receiver: r } : null;
          }
          return e;
        }
        const r = walk(e.receiver);
        return r ? { ...e, receiver: r } : null;
      }
      default:
        // forme que la tranche dataflow possède telle quelle (let/match/bloc/record/…) —
        // MAIS une liaison de BLOC dedans est irrésoluble par le Lower : unsup net (③)
        if (this.refsBlockBind(e, sc)) {
          this.h.unsup(e, 'liaison de bloc canvas lue sous une forme hors tranche v1 (let/match/…) — déplacer le bind au niveau du script');
          return null;
        }
        return e;
    }
  }

  /** l'objet contient-il une référence à une liaison de BLOC (entrée de portée à expr) ? */
  private refsBlockBind(e: Expr, sc: Scope): boolean {
    let found = false;
    const walk = (x: unknown): void => {
      if (found || x === null || typeof x !== 'object') return;
      if (Array.isArray(x)) { for (const it of x) walk(it); return; }
      const n = x as Record<string, unknown> & { kind?: unknown; name?: unknown };
      if (n.kind === 'Ident' && typeof n.name === 'string' && sc.get(n.name)?.expr) { found = true; return; }
      for (const k of Object.keys(n)) walk(n[k]);
    };
    walk(e);
    return found;
  }

  /** matérialise un sous-arbre DATA : prépare (substitution + désucrage) puis abaisse via le
   * Lower ; un nœud resté CONST redevient une constante de template (couleur const → `color`
   * par le kind) ; sinon UNE colonne. */
  private dataPV(eIn: Expr, sc: Scope, env: Map<string, number>): ScenePV {
    const e = this.prepData(eIn, sc);
    if (e === null) return NA_PV; // unsup déjà émis (③)
    const id = this.h.lowerExpr(e, env);
    if (id === null) return NA_PV; // hors tranche : déjà signalé côté hooks (anti-cascade)
    const cv = this.h.constValueOf(id);
    // kind : TOUJOURS l'expr ORIGINALE (les nœuds substitués/désucrés n'ont pas d'annotation)
    const k = this.h.kindAt(eIn);
    if (cv !== undefined) {
      if (!Number.isFinite(cv)) return NA_PV; // na-total : un fold non-fini EST na (sémantique donnée, jamais un diag)
      if (k && k.k === 'color' && Number.isInteger(cv) && cv >= 0 && cv <= 0xffffffff) return { p: 'color', v: cv };
      return this.numPV(cv, eIn, 'valeur const-foldée'); // T7.a — magnitude bornée (diag PROPRE)
    }
    const got = this.feedIdxOf.get(id);
    if (got !== undefined) return { p: 'feed', col: got };
    const col = this.feedDeps.length;
    this.feedIdxOf.set(id, col);
    this.feedDeps.push(id);
    this.feedKinds.push(k);
    return { p: 'feed', col };
  }

  /** frontière PER-INSTANCE : sous un dé-roulage (> 1 rangée), matérialise PAR RANGÉE puis
   * COLLAPSE si toutes les rangées rendent la même valeur — la dépendance au binder peut
   * être DIRECTE (i dans l'expr) ou MÉDIÉE PAR L'ENV (un bind d'analyse du corps déroulé :
   * `x = ema(close, 10·(i+1))` puis `at:(bar.i, x)`) ; matérialiser-partout est la seule
   * règle qui couvre les deux, et le hash-consing du Lower rend les rangées identiques
   * GRATUITES (même nœud ⇒ même colonne ⇒ collapse). */
  private dataBoundary(e: Expr, sc: Scope, ctx: InstCtx): ScenePV {
    if (ctx.rows.length > 1) {
      const vals = ctx.rows.map((env) => this.dataPV(e, sc, env));
      const first = jcs(vals[0] as unknown);
      if (vals.every((v2) => jcs(v2 as unknown) === first)) return vals[0];
      return { p: 'per', vals };
    }
    return this.dataPV(e, sc, ctx.rows[0]);
  }

  // ── classification (bottom-up ; les defs S'OUVRENT — taint ① niveau valeur) ──

  private classify(e: Expr, sc: Scope, ctx: InstCtx): Cls {
    if (this.fuel-- <= 0) { this.fuelOut = true; return C(); }
    switch (e.kind) {
      case 'Number': case 'Dec': case 'Dur': case 'Pct': case 'Px': case 'Rate': case 'Span':
      case 'String': case 'Bool': case 'Na':
        return C();
      case 'Ident': {
        const ent = sc.get(e.name);
        if (ent) return ent.cls;
        if (ctx.rows[0]?.has(e.name)) return C(true); // bind top-level d'ANALYSE (env vivant)
        if (e.name === 'screen') return C(false, true);
        if (e.name === 'hover' || e.name === 'self') return C(false, false, true);
        if (COLOR_TOKENS.has(e.name)) return C(); // tokens couleur (const de template)
        return C(true); // host refs / inconnu ⇒ la tranche dataflow tranchera au boundary
      }
      case 'Member': {
        if (e.receiver.kind === 'Ident') {
          const rn = e.receiver.name;
          const ent = sc.get(rn);
          if (ent?.screenRec) return C(false, true);
          if (ent) return ent.cls;
          if (!ctx.rows[0]?.has(rn)) {
            if (rn === 'screen') return C(false, true);
            if (rn === 'self') return C(false, false, true);
            if (rn === 'chart' && e.field === 'lastBar') return C(false, false, true);
            if (rn === 'bar' && e.field === 'isLast') return C(false, false, true);
          }
        }
        return this.classify(e.receiver, sc, ctx);
      }
      case 'Neg': case 'Not': return this.classify(e.operand, sc, ctx);
      case 'Paren': {
        let c = C();
        for (const it of e.items) {
          c = or2(c, this.classify(it.value, sc, ctx));
          if (it.rangeTo) c = or2(c, this.classify(it.rangeTo, sc, ctx));
        }
        return c;
      }
      case 'Binary': return or2(this.classify(e.lhs, sc, ctx), this.classify(e.rhs, sc, ctx));
      case 'Arrow': return or2(this.classify(e.lhs, sc, ctx), this.classify(e.rhs, sc, ctx));
      case 'Ternary': case 'If': return or2(or2(this.classify(e.cond, sc, ctx), this.classify(e.then, sc, ctx)), this.classify(e.else, sc, ctx));
      case 'Coalesce': return or2(this.classify(e.lhs, sc, ctx), this.classify(e.rhs, sc, ctx));
      case 'Index': return or2(this.classify(e.receiver, sc, ctx), this.classify(e.index, sc, ctx));
      case 'TweenSig': {
        let c = C(false, false, true);
        c = or2(c, this.classify(e.pair.from_, sc, ctx));
        c = or2(c, this.classify(e.pair.to_, sc, ctx));
        for (const a of e.args) c = or2(c, this.classify(a.value, sc, ctx));
        return c;
      }
      case 'Call': {
        const callee = e.callee;
        let argc = C();
        for (const a of e.args) argc = or2(argc, this.classify(a.value, sc, ctx));
        if (callee.kind === 'Ident' && !sc.get(callee.name) && !ctx.rows[0]?.has(callee.name)) {
          const d = this.defs.get(callee.name);
          if (d) return this.classifyDefBody(d, e.args.map((a) => ({ label: a.label, value: a.value })), null, sc, ctx);
          if (CANVAS_BUILTINS[callee.name]) {
            // combinateurs Model-purs : lerp/since à args non-cosmétiques restent strate (a)
            if ((callee.name === 'lerp' || callee.name === 'since') && !argc.cos && !argc.screen) return argc;
            return or2(C(false, false, true), argc);
          }
          return or2(argc, C(true)); // kernel/builtin d'analyse
        }
        if (callee.kind === 'Member') {
          const recv = this.classify(callee.receiver, sc, ctx);
          // fmt.<f> : format ÉPINGLÉ (déterministe — la VALEUR reste strate a via ses
          // feeds) mais l'ENCODAGE est structurel (fmt-PV, jamais une string au dataflow)
          // ⇒ bit cos = « exige la descente structurée », pas « hors-oracle »
          if (callee.receiver.kind === 'Ident' && callee.receiver.name === 'fmt' && !sc.get('fmt') && !ctx.rows[0]?.has('fmt')) return or2(argc, C(false, false, true));
          const d = this.defs.get(callee.field);
          if (d) return this.classifyDefBody(d, e.args.map((a) => ({ label: a.label, value: a.value })), callee.receiver, sc, ctx);
          if (CANVAS_BUILTINS[callee.field]) {
            const all = or2(recv, argc);
            if ((callee.field === 'lerp' || callee.field === 'since') && !all.cos && !all.screen) return all;
            return or2(C(false, false, true), all);
          }
          return or2(or2(recv, argc), C(true)); // UFCS kernel
        }
        return or2(argc, this.classify(callee, sc, ctx));
      }
      case 'Scene': return C(); // valeur ui : jamais une valeur de prop légale (infer a rejeté)
      default:
        // Let/Match/List/Record/With/BlockExpr/Clock/Input/Interp/SafeNav/ErrorExpr :
        // classe DATA (abaissable dans la tranche dataflow, ou unsup PROPRE au boundary) —
        // MAIS les bits de provenance se PROPAGENT quand même (durcissement pré-revue :
        // un `let s = screen.w in s`, un bras de match ou un bloc ne BLANCHISSENT jamais
        // une feuille d'écran/cosmétique — la marche générique re-classifie chaque
        // sous-expression, wrappers non-Expr traversés tels quels).
        return or2(C(true), this.classifyChildren(e, sc, ctx));
    }
  }

  /** provenance des ENFANTS d'une forme non énumérée : marche générique de l'objet AST
   * (patron hasScreenLeaf) qui RE-CLASSIFIE chaque sous-expression rencontrée.
   * CONSERVATEUR par construction (bits en UNION, liaisons locales des formes non
   * énumérées non suivies) : un `let` qui MASQUE un alias écran sur-taint — fail-CLOSED
   * (au pire un ErrDim de trop sur un idiome tordu), jamais une feuille blanchie. */
  private classifyChildren(e: Expr, sc: Scope, ctx: InstCtx): Cls {
    let acc = C();
    const walk = (x: unknown): void => {
      if ((acc.screen && acc.cos) || x === null || typeof x !== 'object') return;
      if (Array.isArray(x)) { for (const it of x) walk(it); return; }
      const n = x as Record<string, unknown> & { kind?: unknown };
      if (typeof n.kind === 'string') {
        acc = or2(acc, this.classify(n as unknown as Expr, sc, ctx));
        return;
      }
      for (const k of Object.keys(n)) walk(n[k]);
    };
    for (const k of Object.keys(e)) {
      if (k === 'kind' || k === 'from' || k === 'to') continue;
      walk((e as unknown as Record<string, unknown>)[k]);
    }
    return acc;
  }

  /** ouvre un corps de def AU CLASSIFIEUR (①) : params liés aux CLASSES des arguments du
   * site (+ receveur UFCS en 1er paramètre) — la provenance traverse l'appel. */
  private classifyDefBody(d: DefStmt, args: Array<{ label: string | null; value: Expr }>, recv: Expr | null, sc: Scope, ctx: InstCtx): Cls {
    const inner = new Scope(null);
    const positional = args.filter((a) => !a.label).map((a) => a.value);
    if (recv) positional.unshift(recv);
    for (let i = 0; i < d.params.length; i++) {
      const p = d.params[i];
      const arg = args.find((a) => a.label === p.name)?.value ?? positional[i] ?? p.default_ ?? null;
      if (arg) {
        inner.set(p.name, {
          cls: this.classify(arg, sc, ctx),
          screenRec: this.isScreenRecordRef(arg, sc, ctx),
        });
      } else inner.set(p.name, { cls: C() });
    }
    return this.classify(d.body, inner, ctx);
  }

  /** l'expr désigne-t-elle le RECORD screen lui-même (alias transitifs compris) ? */
  private isScreenRecordRef(e: Expr, sc: Scope, ctx: InstCtx): boolean {
    if (e.kind !== 'Ident') return false;
    const ent = sc.get(e.name);
    if (ent) return ent.screenRec === true;
    return e.name === 'screen' && !ctx.rows[0]?.has('screen');
  }

  // ── littéraux structurels ────────────────────────────────────────────────

  private durPV(e: Expr): ScenePV | null {
    // source unique canvas.ts (litDurMs/litSpanBars — purge A-F2 r3 : la MÊME lecture que
    // le check de valeur de l'inférence, zéro dérive)
    if (e.kind === 'Dur') {
      const ms = litDurMs(e.raw);
      if (ms !== null) {
        if (ms > SCENE_DUR_MS_MAX) { this.h.diag('ErrArg', e, `durée ${e.raw} > borne du plan (${SCENE_DUR_MS_MAX} ms — magnitude T7.a)`); return NA_PV; }
        return { p: 'dur', ms };
      }
    }
    if (e.kind === 'Span') {
      const bars = litSpanBars(e.raw);
      if (bars !== null) {
        if (bars > SCENE_SPAN_BARS_MAX) { this.h.diag('ErrArg', e, `span ${e.raw} > borne du plan (${SCENE_SPAN_BARS_MAX} barres — magnitude T7.a)`); return NA_PV; }
        return { p: 'span', bars };
      }
    }
    return null;
  }

  /** T7.a (magnitude, ruling owner « borne au validateur ») : LE constructeur des consts
   * du plan — fini ET |v| ≤ SCENE_CONST_ABS_MAX, sinon diag ErrArg PROPRE + NA_PV (jamais
   * l'auto-check — leçon finding B T6). Miroir exact du case 'const' du validateur ; le
   * bras non-fini ferme AUSSI la fenêtre Pct pré-existante (1e400% encodait Infinity que
   * l'encodeur JCS refusait ⇒ ErrTotal auto-check sur un programme légal — consigné TRIAGE). */
  private numPV(v: number, at: { from: number; to: number }, what: string): ScenePV {
    if (!Number.isFinite(v)) {
      this.h.diag('ErrArg', at, `${what} : valeur non finie — le plan n'encode que des nombres finis (JCS)`);
      return NA_PV;
    }
    if (Math.abs(v) > SCENE_CONST_ABS_MAX) {
      this.h.diag('ErrArg', at, `${what} : ${v} hors gamme du plan (|const| ≤ ${SCENE_CONST_ABS_MAX} — magnitude T7.a)`);
      return NA_PV;
    }
    return { p: 'const', v };
  }

  /** littéraux directs (aucun nœud émis). null = pas un littéral encodable ici. */
  private litPV(e: Expr, sc: Scope, ctx: InstCtx): ScenePV | null {
    switch (e.kind) {
      case 'Number': return Number.isFinite(e.value) ? this.numPV(e.value, e, 'nombre') : NA_PV; // Inf littéral : na silencieux pré-existant (le lexer fold 1e400)
      case 'Pct': return this.numPV(Number(e.raw.slice(0, -1)) / 100, e, 'pourcentage');
      case 'Px': {
        // purge A-F1 r6 : lecture PARTAGÉE litPxValue (la regex chiffres-de-tête jetait
        // l'exposant — r: 1e2px encodait 1) ; illisible (dépassement) = unsup PROPRE
        const v = litPxValue(e.raw);
        if (v === null) { this.h.unsup(e, `littéral px illisible — ${e.raw}`); return NA_PV; }
        return this.numPV(v, e, 'littéral px');
      }
      case 'Na': return NA_PV;
      case 'String': {
        // T6 — même prédicat que le validateur (closed-neutral) : un littéral hostile
        // (contrôle, bidi explicite, surrogate isolé, > cap) est une erreur de LANGAGE
        const why = planStrViolation(e.value);
        if (why !== null) { this.h.diag('ErrArg', e, `string de plan : ${why}`); return NA_PV; }
        return { p: 'str', v: e.value };
      }
      case 'Dur': case 'Span': return this.durPV(e);
      case 'Ident':
        if (!sc.get(e.name) && !ctx.rows[0]?.has(e.name) && COLOR_TOKENS.has(e.name)) return { p: 'token', t: e.name };
        return null;
      case 'Paren': return e.items.length === 1 && !e.items[0].rangeTo ? this.litPV(e.items[0].value, sc, ctx) : null;
      default: return null;
    }
  }

  // ── l'encodage d'une VALEUR (les frontières du split) ────────────────────

  /** encode une valeur de prop générique : littéral direct ; DATA pur → frontière
   * (feed/const/per-instance) ; sinon descente structurée (mod/gen/pair/fmt…). */
  private valuePV(e: Expr, sc: Scope, ctx: InstCtx): ScenePV {
    const cls = this.classify(e, sc, ctx);
    if (!cls.screen && !cls.cos) {
      const lit = this.litPV(e, sc, ctx);
      if (lit) return lit;
      return this.dataBoundary(e, sc, ctx); // data OU const-composée : le fold du Lower tranche
    }
    return this.mixedPV(e, sc, ctx);
  }

  /** formes MIXTES / cosmétiques / écran : descente structurée — les sous-arbres NON
   * cosmétiques deviennent des frontières ICI (max-munch), le reste s'encode en clair. */
  private pvDepth = 0;
  /** marge des ENVELOPPES posées HORS-descente (coord + anchor + pair + per + fmt/gen de
   * tête) : le garde producteur tire à cap − marge pour que la profondeur FINALE du
   * descripteur reste ≤ au cap du validateur QUELLE QUE SOIT la position de la valeur
   * (une arith profonde au fond d'une ancre d'un segment per-instance comprise). */
  private static readonly PV_WRAP_MARGIN = 8;
  /** construit un NIVEAU de descripteur supplémentaire SOUS le garde de profondeur —
   * purge A-F1 r3 : toute enveloppe créée PENDANT la descente (pair de sweep/tween/Arrow)
   * compte dans le budget, sinon le descripteur croît en multiple de pvDepth et l'auto-
   * check devient l'issue d'un programme légal (sweep imbriqué ×17). */
  private depthWrapped(at: { from: number; to: number }, build: () => ScenePV): ScenePV {
    if (this.pvDepth >= SCENE_VALUE_DEPTH_MAX - SceneLowerer.PV_WRAP_MARGIN) {
      this.h.unsup(at, `valeur de présentation trop profonde (> ${SCENE_VALUE_DEPTH_MAX - SceneLowerer.PV_WRAP_MARGIN} étages) — hors tranche scène v1 (aplatir/lier au niveau du script)`);
      return NA_PV;
    }
    this.pvDepth++;
    try {
      return build();
    } finally {
      this.pvDepth--;
    }
  }

  private mixedPV(e: Expr, sc: Scope, ctx: InstCtx): ScenePV {
    // purge A-F1 round 2 (même classe que le cap gen-args) : la PROFONDEUR de la valeur
    // encodée est bornée par la MÊME vérité que le validateur — au-delà, limite de tranche
    // PROPRE (une arith d'écran de 33 étages est légale au typage, pas au descripteur v1)
    if (this.pvDepth >= SCENE_VALUE_DEPTH_MAX - SceneLowerer.PV_WRAP_MARGIN) {
      this.h.unsup(e, `valeur de présentation trop profonde (> ${SCENE_VALUE_DEPTH_MAX - SceneLowerer.PV_WRAP_MARGIN} étages) — hors tranche scène v1 (aplatir/lier au niveau du script)`);
      return NA_PV;
    }
    this.pvDepth++;
    try {
      return this.mixedPVImpl(e, sc, ctx);
    } finally {
      this.pvDepth--;
    }
  }

  private mixedPVImpl(e: Expr, sc: Scope, ctx: InstCtx): ScenePV {
    const sub = (x: Expr): ScenePV => this.valuePV(x, sc, ctx);
    switch (e.kind) {
      case 'Binary': {
        if (e.op === '+' || e.op === '-' || e.op === '*' || e.op === '/' || e.op === '%') {
          return { p: 'mod', op: e.op, a: sub(e.lhs), b: sub(e.rhs) };
        }
        this.h.unsup(e, `opérateur « ${e.op} » sur une valeur de présentation (strate b) — hors tranche v1`);
        return NA_PV;
      }
      case 'Neg': return { p: 'neg', a: sub(e.operand) };
      case 'Paren':
        if (e.items.length === 1 && !e.items[0].rangeTo) return this.mixedPV(e.items[0].value, sc, ctx);
        this.h.unsup(e, 'forme parenthésée de présentation hors tranche v1');
        return NA_PV;
      case 'Arrow': return this.depthWrapped(e, () => ({ p: 'pair', a: sub(e.lhs), b: sub(e.rhs) }));
      case 'Ident': {
        const ent = sc.get(e.name);
        if (ent?.expr && ent.exprScope) return this.valuePV(ent.expr, ent.exprScope, ctx);
        if (!ent && !ctx.rows[0]?.has(e.name)) {
          if (e.name === 'hover') return { p: 'gen', g: 'hover', args: [] };
          if (e.name === 'screen') { this.h.diag('ErrArg', e, 'le record screen ne se lit pas nu — un champ screen.<f> (§4.5)'); return NA_PV; }
        }
        return NA_PV;
      }
      case 'Member': {
        if (e.receiver.kind === 'Ident') {
          const rn = e.receiver.name;
          const ent = sc.get(rn);
          if (ent?.screenRec || (!ent && !ctx.rows[0]?.has(rn) && rn === 'screen')) return { p: 'screen', f: e.field };
          if (ent?.expr && ent.exprScope) {
            // membre d'une liaison locale (alias non-screen) : ré-encode au site
            return this.mixedPV({ ...e, receiver: ent.expr } as Expr, ent.exprScope, ctx);
          }
          if (!ent && !ctx.rows[0]?.has(rn)) {
            if (rn === 'self') return { p: 'self', f: e.field };
            if (rn === 'chart' && e.field === 'lastBar') return { p: 'lastBar' };
            if (rn === 'bar' && e.field === 'isLast') return { p: 'gen', g: 'isLast', args: [] };
          }
        }
        this.h.unsup(e, 'membre de présentation hors tranche v1');
        return NA_PV;
      }
      case 'TweenSig': {
        const args: ScenePV[] = [this.depthWrapped(e, () => ({ p: 'pair', a: sub(e.pair.from_), b: sub(e.pair.to_) }))];
        if (e.args[0]) args.push(this.durLike(e.args[0].value, sc, ctx));
        if (e.args[1]) {
          // V0 (T7-frontière) : l'ease NUE d'un tween-PROP se ré-encode en gen 0-arg
          // ({p:'gen',g:'linear'} — même patron que la forme APPLIQUÉE outBack(1.7)) :
          // un token dans les args d'un gen est REFUSÉ (contexte scalaire V0 ; le résidu
          // rendrait na au pack de toute façon, totalité T6R.a) — le gen 0-arg est TOTAL
          // (genBase → 0, T5 lit le nom ; schéma lens {0, arité}, T7.a).
          // Les eases d'ACTIONS (champ `ease` séparé du plan) gardent leur token.
          const ez = this.easePV(e.args[1].value);
          args.push(ez.p === 'token' ? { p: 'gen', g: ez.t, args: [] } : ez);
        }
        return this.genGuard({ p: 'gen', g: 'tween', args }, e);
      }
      case 'Call': {
        const callee = e.callee;
        if (callee.kind === 'Ident' && !sc.get(callee.name) && !ctx.rows[0]?.has(callee.name)) {
          const d = this.defs.get(callee.name);
          if (d) return this.openDefPV(d, e.args.map((a) => ({ label: a.label, value: a.value })), null, sc, ctx);
          if (CANVAS_BUILTINS[callee.name]) return this.genPV(callee.name, e.args.map((a) => a.value), sc, ctx, e);
          // T7.e #8 — gens de PEINTURE : mix(A, B, t)/fade(c, t) à courbe COSMÉTIQUE
          // (le bit cos des args route ici — un t const/donnée reste plan-données via
          // le boundary, jamais ce bras). Les couleurs (tokens/consts) et la courbe
          // passent par valuePV ; le garde est paintGenGuard (JAMAIS genGuard : son
          // pvScalarViolation racine rejetterait les tokens couleur).
          if (callee.name === 'mix' || callee.name === 'fade') {
            return this.paintGenGuard({ p: 'gen', g: callee.name, args: e.args.map((a) => this.valuePV(a.value, sc, ctx)) }, e);
          }
        }
        if (callee.kind === 'Member') {
          if (callee.receiver.kind === 'Ident' && callee.receiver.name === 'fmt' && !sc.get('fmt') && !ctx.rows[0]?.has('fmt')) {
            // T6 : le catalogue fmt est CLOS (« noms ouverts » = choix T3.a, refermé —
            // ruling owner 2026-07-16) ; nom inconnu = erreur de LANGAGE, jamais un
            // encodage ouvert (le validateur du plan forge le même nom en face)
            if (!SCENE_FMT_NAMES.has(callee.field)) {
              this.h.diag('ErrArg', e, `fmt.${callee.field} : format inconnu (catalogue épinglé : ${[...SCENE_FMT_NAMES].join('/')})`);
              return NA_PV;
            }
            // U-D1.d — `fmt.meas(x)` : le SYMBOLE d'unité n'est pas une valeur, c'est le TAG
            // du kind. Il est MATÉRIALISÉ ici en 2ᵉ argument string ÉPINGLÉ (précédent
            // `fmt.time`, dont le motif est aussi une constante de compilation) : le plan
            // reste déterministe et rejouable, et `evalFmt` n'a besoin d'aucune connaissance
            // du système de kinds. L'auteur n'écrit QU'UN argument — la variante `locale`
            // (§6, CLDR de DESIGN-flux-i18n.md) reste une frontière NOMMÉE, hors-tranche.
            // La variante `fmt.meas(x, locale)` est LÉGALE au langage (param optionnel du spec
            // infer) mais le moteur de scène ne l'implémente pas : c'est une LIMITE DE TRANCHE
            // (unsup), jamais une erreur de langage — et surtout jamais un argument silencieuse-
            // ment ignoré, ce que la culture A11/A14 (« aucune surprise silencieuse ») interdit.
            if (callee.field === 'meas' && e.args.length !== 1) {
              this.h.unsup(e, `fmt.meas(x, locale) : la variante LOCALE (§6 — machinerie CLDR de DESIGN-flux-i18n.md) est hors-tranche ; fmt.meas(x) rend le symbole ÉPINGLÉ du tag`);
              return NA_PV;
            }
            const fpv: ScenePV = { p: 'fmt', f: callee.field, args: e.args.map((a) => sub(a.value)) };
            // T7.a a2 (typage plein des args de fmt — le « reste T7 » gravé draw-list) :
            // schéma partagé, vérificateur UNIQUE (l'infer ne borne pas les fmt canvas —
            // le diag de LANGAGE vit ICI, une seule autorité, reachability in-suite ;
            // fmt.time : motif = littéral string strict — le scalaire-ignoré d'evalFmt
            // reste total en face, mais l'auteur mérite le diag)
            {
              const sv = genSchemaViolation(SCENE_FMT_SCHEMA[callee.field], fpv.args);
              if (sv !== null) {
                this.h.diag('ErrArg', e, `fmt.${callee.field} : ${sv} (typage T7.a)`);
                return NA_PV;
              }
            }
            // purge V0-r1 (finding A HIGH) : les args de FMT sont un contexte scalaire à
            // EXEMPTION STR-RACINE — textAt (scene-pack:642) ne passe verbatim QUE le
            // str-racine ; tout autre arg part à scalarAt qui JETTE sur token/anchor/
            // path/coord (fmt.num(up) légal crashait au paint). Même doctrine que
            // genGuard ; l'exemption couvre le motif fmt.time("YYYY…").
            for (const a of fpv.args) {
              if ((a as { p?: string }).p === 'str') continue;
              const w = pvScalarViolation(a);
              if (w !== null) {
                this.h.unsup(e, `fmt.${callee.field}(…) : argument « ${w} » non scalaire — forme non évaluable au pack v1 (args de fmt : scalaires, ou littéral string) ; réouverture = registre T6-runtime`);
                return NA_PV;
              }
            }
            // U-D1.d : le symbole est APPENDU après les gardes d'args authorés (arité, classe
            // scalaire) — ainsi les diagnostics parlent de ce que l'AUTEUR a écrit, tandis que
            // le plan émis porte la forme 2-args que le validateur attend (miroir exact).
            // Tag INDISPONIBLE (annotation kindAt best-effort, corps de def multi-site) ⇒ on
            // n'appende RIEN : `evalFmt` rend alors la valeur NUE — dégradation TOTALE et
            // honnête (une information de moins, jamais une unité fausse). L'infer a déjà
            // rejeté un argument non-mesure en amont (ErrArg, infer.ts « fmt.meas s'applique
            // à une mesure »), donc ce chemin est le seul angle mort résiduel.
            if (callee.field === 'meas') {
              const k = this.h.kindAt(e.args[0].value);
              const tag = k ? measOfKind(k) : null;
              if (tag) fpv.args.push({ p: 'str', v: showMeasUnits(tag) });
            }
            return fpv;
          }
          const d = this.defs.get(callee.field);
          if (d && !sc.get(callee.field)) return this.openDefPV(d, e.args.map((a) => ({ label: a.label, value: a.value })), callee.receiver, sc, ctx);
          if (CANVAS_BUILTINS[callee.field] && !sc.get(callee.field)) {
            return this.genPV(callee.field, [callee.receiver, ...e.args.map((a) => a.value)], sc, ctx, e);
          }
        }
        this.h.unsup(e, 'appel de présentation hors tranche v1');
        return NA_PV;
      }
      default:
        this.h.unsup(e, 'forme de présentation hors tranche v1');
        return NA_PV;
    }
  }

  /** V0 (T7-frontière) : les args de gen d'un plan v1 sont SCALAIRES — le packer les
   * évalue uniformément (genBase — args.map(scalarAt), scene-pack, réf symbolique) ; un
   * résidu str/token/fmt/coord/path/anchor y rendait un crash pré-T6R.a, désormais na
   * mort-visible (la frontière refuse AVANT). Émetteurs légaux fermés :
   * wave (waveKind token INTRINSÈQUE), pick de couleurs/strings, spring/hold(couleur),
   * ease nue de tween (ré-encodée en gen, voir TweenSig) — formes JAMAIS évaluées au
   * pack (genBase = 0/arg0) : limite moteur v1 = unsup PROPRE, implémentation réelle
   * au REGISTRE T5/T6-runtime. Le PV refusé devient NA_PV (l'auto-check porte le même
   * prédicat — leçon finding B). */
  private genGuard(pv: ScenePV, at: { from: number; to: number }): ScenePV {
    if (pv.p !== 'gen') return pv;
    const w = pvScalarViolation(pv);
    if (w !== null) {
      this.h.unsup(at, `${pv.g}(…) : argument « ${w} » non scalaire — forme non évaluable au pack v1 (les args de gen sont scalaires : const/feed/screen/self/durée) ; réouverture = registre T6-runtime`);
      return NA_PV;
    }
    // T7.a a2 — le producteur garde SON schéma (vérificateur UNIQUE genSchemaViolation,
    // partagé avec le validateur) : une source infer-DIRTY (lowerToDag rend le dag
    // malgré l'erreur, drivers mock) émet schéma-vrai ou refuse PROPRE — l'auto-check
    // reste impossible (leçon finding B). Les formes infer-CLEAN passent toujours
    // (l'arité des builtins est déjà tenue par canvasCall ; l'ease NUE ré-encodée
    // gen-0 est ADMISE par lens {0, arité}).
    const sch = SCENE_GEN_SCHEMA[pv.g];
    if (sch !== undefined) {
      const sv = genSchemaViolation(sch, pv.args);
      if (sv !== null) {
        this.h.unsup(at, `${pv.g}(…) : ${sv} — hors schéma d'args du plan (typage T7.a ; source non typée)`);
        return NA_PV;
      }
    }
    return pv;
  }

  /** T7.e #8 — garde des gens de PEINTURE (mix/fade animés), sœur de genGuard — JAMAIS
   * genGuard ici (son pvScalarViolation racine rejette les tokens couleur) :
   *  · arité + classe PAR SLOT via genSchemaViolation (le slot 'paint' admet couleur/token
   *    — pvPaintViolation, le vérificateur UNIQUE partagé avec le validateur) ;
   *  · les slots 'scalar' (la courbe t) gardent le contexte scalaire V0 EN PROFONDEUR
   *    (pvScalarViolation sur CET arg — le schéma ne rejette que la pair à ce slot).
   * Le PV refusé devient NA_PV (l'auto-check porte le même prédicat — leçon finding B). */
  private paintGenGuard(pv: ScenePV, at: { from: number; to: number }): ScenePV {
    if (pv.p !== 'gen') return pv;
    const sch = SCENE_GEN_SCHEMA[pv.g];
    if (sch === undefined) { // ceinture — mix/fade sont au schéma (complétude pinnée in-suite)
      this.h.unsup(at, `${pv.g}(…) : sans schéma (complétude T7.a)`);
      return NA_PV;
    }
    const sv = genSchemaViolation(sch, pv.args);
    if (sv !== null) {
      this.h.unsup(at, `${pv.g}(…) : ${sv} — hors schéma d'args du plan (typage T7.a ; source non typée)`);
      return NA_PV;
    }
    for (let i = 0; i < pv.args.length; i++) {
      if ((sch.slots[i] ?? sch.rest) === 'paint') continue; // couleur : déjà tenue par le schéma
      const w = pvScalarViolation(pv.args[i]);
      if (w !== null) {
        this.h.unsup(at, `${pv.g}(…) : argument « ${w} » non scalaire — la courbe d'un gen de peinture est un contexte scalaire du pack v1 (const/feed/screen/self/durée/gen temporel)`);
        return NA_PV;
      }
    }
    return pv;
  }

  /** encode un générateur canvas — waveKind/durée en forme structurelle ; un `vec`
   * LITTÉRAL (pick([up, down])) s'encode ÉLÉMENT PAR ÉLÉMENT (jamais abaissé — les vecs
   * sont hors tranche dataflow) ; le reste par la frontière générique (un argument DATA
   * de spring/wave devient un feed : bord d'état). */
  private genPV(g: string, args: Expr[], sc: Scope, ctx: InstCtx, at: { from: number; to: number }): ScenePV {
    const sig = CANVAS_BUILTINS[g];
    const out: ScenePV[] = [];
    for (let i = 0; i < args.length; i++) {
      const spec = sig.params[Math.min(i, sig.params.length - 1)];
      const a = args[i];
      if (spec?.p === 'waveKind' && a.kind === 'Ident') {
        // T5.a (réouverture wave — ruling ④) : le waveKind est INTRINSÈQUE au générateur ;
        // un token dans les args d'un gen jette au pack (contexte scalaire T7F) — il se
        // ré-encode en gen-0-arg, le patron EXACT de l'ease nue de tween (genBase → 0,
        // TOTAL au pack ; l'extraction T5 lit le nom). Hors-catalogue = token conservé
        // (genGuard unsup, fail-closed — l'inférence a déjà rejeté ce chemin).
        out.push(WAVE_KINDS.has(a.name) ? { p: 'gen', g: a.name, args: [] } : { p: 'token', t: a.name });
        continue;
      }
      if (spec?.p === 'duration') { out.push(this.durLike(a, sc, ctx)); continue; }
      if (spec?.p === 'pair' && a.kind === 'Arrow') {
        // paire d'un générateur (sweep(0 -> 100, 2s)) : chaque côté par la frontière —
        // la pair est un NIVEAU de descripteur (depthWrapped, purge A-F1 r3)
        out.push(this.depthWrapped(a, () => ({ p: 'pair', a: this.valuePV(a.lhs, sc, ctx), b: this.valuePV(a.rhs, sc, ctx) })));
        continue;
      }
      if (spec?.p === 'vec') {
        if (a.kind === 'List') {
          // purge A-F1 round 2 : cap PARTAGÉ producteur ⇄ validateur — un pick trop long
          // est une limite de tranche PROPRE, jamais l'auto-check (réservé à l'impossible)
          if (a.items.length > SCENE_GEN_ARGS_MAX) {
            this.h.unsup(a, `${g} : ${a.items.length} éléments > ${SCENE_GEN_ARGS_MAX} (cap du descripteur) — hors tranche scène v1`);
            out.push(NA_PV);
            continue;
          }
          for (const el of a.items) out.push(this.valuePV(el, sc, ctx));
          continue;
        }
        this.h.unsup(a, `${g} : collection non littérale hors tranche scène v1 (listLit [a, b, …])`);
        out.push(NA_PV);
        continue;
      }
      out.push(this.valuePV(a, sc, ctx));
    }
    return this.genGuard({ p: 'gen', g, args: out }, at);
  }

  /** ouvre un def au NIVEAU VALEUR pour l'ENCODAGE (corps encodé avec params liés aux
   * expressions des arguments — capture lexicale : chaque arg garde SA portée de site). */
  private openDefPV(d: DefStmt, args: Array<{ label: string | null; value: Expr }>, recv: Expr | null, sc: Scope, ctx: InstCtx): ScenePV {
    if (this.fuel-- <= 0) { this.fuelOut = true; return NA_PV; }
    const inner = new Scope(null);
    const positional = args.filter((a) => !a.label).map((a) => a.value);
    if (recv) positional.unshift(recv);
    for (let i = 0; i < d.params.length; i++) {
      const p = d.params[i];
      const arg = args.find((a) => a.label === p.name)?.value ?? positional[i] ?? p.default_ ?? null;
      if (arg) {
        inner.set(p.name, {
          cls: this.classify(arg, sc, ctx),
          expr: arg,
          exprScope: sc,
          screenRec: this.isScreenRecordRef(arg, sc, ctx),
        });
      } else inner.set(p.name, { cls: C() });
    }
    return this.mixedPV(d.body, inner, ctx);
  }

  private durLike(e: Expr, sc: Scope, ctx: InstCtx): ScenePV {
    const d = this.durPV(e);
    if (d) return d;
    // purge A-F1 r4 (défense — l'inférence rejette déjà) : un LITTÉRAL Dur/Span illisible
    // ne retombe JAMAIS sur le chemin DATA (qui droppait la durée en na avec un unsup
    // trompeur « durée dataflow ») — unsup PROPRE au bon endroit
    if (e.kind === 'Dur' || e.kind === 'Span') {
      this.h.unsup(e, `littéral de durée/span illisible — ${e.raw}`);
      return NA_PV;
    }
    return this.valuePV(e, sc, ctx);
  }

  private easePV(e: Expr): ScenePV {
    if (e.kind === 'Ident' && EASE_NAMES.has(e.name)) return { p: 'token', t: e.name };
    if (e.kind === 'Call' && e.callee.kind === 'Ident' && EASE_NAMES.has(e.callee.name)) {
      const easeName = e.callee.name;
      const cargs: ScenePV[] = e.args.map((a) => {
        if (a.value.kind === 'Number') return this.numPV(a.value.value, a.value, `ease ${easeName}`);
        if (a.value.kind === 'Neg' && a.value.operand.kind === 'Number') return this.numPV(-a.value.operand.value, a.value, `ease ${easeName}`);
        return NA_PV; // non-const : déjà rejeté à l'inférence
      });
      // T7.a purge r1-F2 (MEDIUM) : easePV était LE seul constructeur de gen sans garde
      // (genPV passe par genGuard) — une sous-ease d'arité fausse (source infer-dirty :
      // cubicBezier(1,2)) filait au plan et l'AUTO-CHECK tirait (la classe interdite).
      // Garde au MÊME vérificateur unique ; le NA_PV rendu fait ensuite refuser PROPRE
      // le tween de tête (slot easegen ≠ const) — cascade unsup, jamais l'auto-check.
      const esch = SCENE_GEN_SCHEMA[easeName];
      if (esch !== undefined) {
        const sv = genSchemaViolation(esch, cargs);
        if (sv !== null) {
          this.h.unsup(e, `ease ${easeName} : ${sv} — hors schéma d'args du plan (typage T7.a ; source non typée)`);
          return NA_PV;
        }
      }
      return { p: 'gen', g: e.callee.name, args: cargs };
    }
    return NA_PV;
  }

  // ── coordonnées (§4.5 — ① taint valeur + ③ espaces post-inline) ──────────

  /** espace VALEUR d'une composante : écran si sa CLASSE porte le bit screen (① — alias,
   * defs, arith compris) ; sinon l'axe du kind template (l'inférence a déjà validé la
   * légalité par-site — le kind est une métadonnée sûre pour data/neutre). */
  private componentSpace(e: Expr, sc: Scope, ctx: InstCtx, axis: 'x' | 'y'): 'data' | 'screen' | 'neutral' {
    const cls = this.classify(e, sc, ctx);
    if (cls.screen) return 'screen';
    const k = this.h.kindAt(e);
    if (k && k.k === 'dim') return 'data'; // price/level/volume en y ; barindex/time en x
    // T7.b : osc/ratio (RSI, norm…) migrent 'neutral'→'data' — leur axe est une SOUS-PANE
    // (§4.5), pas du px — SEULEMENT en Y. En X un oscillateur reste neutre (ce n'est pas un
    // barindex). MIROIR EXACT de infer.coordComponent (sa branche x classe osc/ratio
    // isStyleScalar→neutral) — sans l'axe-conscience `screen.cx × rsi` divergerait (infer
    // clean, lowering ErrDim). En Y : `screen × osc` = [ErrDim] aux DEUX étages.
    if (axis === 'y' && k && (k.k === 'osc' || k.k === 'ratio')) return 'data';
    return 'neutral';
  }

  /** T7.b — l'axe Y (multi-échelle) dérivé du KIND du y (present.ts = l'adressage gelé
   * §3.2.6/§4.5). undefined ⇒ axe PRIX (price/level P=1 partagent l'axe prix ; num/lit sont
   * px neutres, jamais data). volume (V=1) ⇒ bande hôte ; osc/ratio ⇒ sous-pane à l'échelle
   * du kind (fixed{lo,hi}/sym0/around1/auto). Le fixed est NORMALISÉE lo<hi ET BORNÉE en
   * magnitude (|lo|,|hi| ≤ ABS) : un osc SCALÉ hors gamme (rsi × 9e13 = osc(0,9e15) ⇒
   * présentation fixed[0,9e15]) dégrade en 'auto' — miroir COMPLET du validateur (draw:379,
   * lo<hi ET magnitude). Sans la 2e moitié, le producteur émettait un fixed que la frontière
   * REJETTE ⇒ ErrTotal auto-check sur plan LÉGAL (la classe interdite ; A-r1 T7.b 2-streak). */
  /** T7.b — L'ADRESSAGE §4.5 : le KIND d'une coordonnée Y data-space nomme son axe.
   *
   * price/level    → undefined (axe PRIX partagé — le défaut byte-identique, aucun champ émis)
   * volume (V=1)   → {a:'vol'}  (la bande volume de l'hôte)
   * osc / ratio    → {a:'pane', s} où `s` = present.ts `presentationFor(k).scale` (gelé §3.2.6)
   * tout le reste  → undefined (retombe sur prix)
   *
   * Pas de syntaxe neuve : l'échelle est DÉDUITE du kind via la table de présentation gelée.
   * Deux invariants tiennent le producteur⇄validateur (doctrine du miroir) :
   *   • une échelle `fixed` est NORMALISÉE lo<hi ET bornée en magnitude (SCENE_CONST_ABS_MAX),
   *     sinon dégradée en `auto` — SINON le lowering émettrait un plan que le validateur rejette
   *     (la « classe interdite » ErrTotal, trouvée au r1 b1+b2).
   *   • un kind mock/malformé (sans `dim`) retombe sur prix — jamais un throw dans le lowering. */
  private yAxisOf(k: Kind | undefined): YAxis | undefined {
    if (!k) return undefined;
    // k.dim garde : les kinds réels le portent toujours ; un kind mock/malformé (sans dim)
    // retombe sur l'axe prix (undefined) — jamais un throw dans le lowering.
    if (k.k === 'dim' && k.dim && k.dim.V === 1 && k.dim.P === 0 && k.dim.T === 0 && k.dim.I === 0 && k.dim.rad === 0) return { a: 'vol' };
    if (k.k === 'osc' || k.k === 'ratio') {
      const s = presentationFor(k).scale;
      if (s.t === 'fixed') {
        const lo = Math.min(s.lo, s.hi), hi = Math.max(s.lo, s.hi);
        // MIROIR COMPLET du validateur (lo<hi ET magnitude) — A-r1 2-streak
        const ok = hi > lo && Math.abs(lo) <= SCENE_CONST_ABS_MAX && Math.abs(hi) <= SCENE_CONST_ABS_MAX;
        return ok ? { a: 'pane', s: { t: 'fixed', lo, hi } } : { a: 'pane', s: { t: 'auto' } };
      }
      if (s.t === 'sym0' || s.t === 'around1' || s.t === 'zero-max' || s.t === 'auto') return { a: 'pane', s };
    }
    return undefined;
  }

  /** encode une composante : strippe l'ancre ± Npx (splitAnchor — consomme dxPx SIGNÉ, le
   * mutant CV-anchor-sign l'épingle), peephole bar.i ± k (x sans colonne), puis générique. */
  private componentPV(e: Expr, axis: 'x' | 'y', sc: Scope, ctx: InstCtx): { pv: ScenePV; space: 'data' | 'screen' | 'neutral'; yAxis?: YAxis } {
    const split = splitAnchor(e);
    if (split === 'double') return { pv: NA_PV, space: 'neutral' }; // déjà rejeté à l'inférence
    if (!Number.isFinite(split.dxPx)) {
      // purge A-F1 r6 (défense — l'inférence rejette déjà) : jamais un dxPx NaN/Inf au plan
      this.h.unsup(e, `ancre : décalage ± Npx illisible — hors tranche`);
      return { pv: NA_PV, space: 'neutral' };
    }
    if (Math.abs(split.dxPx) > SCENE_CONST_ABS_MAX) {
      // T7.a — magnitude : un décalage d'ancre légal (litPxValue fini) peut dépasser la
      // gamme du plan (1e300px) ; diag PROPRE, jamais l'auto-check
      this.h.diag('ErrArg', e, `ancre : décalage ± Npx hors gamme du plan (|dxPx| ≤ ${SCENE_CONST_ABS_MAX} — magnitude T7.a)`);
      return { pv: NA_PV, space: 'neutral' };
    }
    const base = split.base;
    const space = this.componentSpace(base, sc, ctx, axis);
    let basePV: ScenePV;
    const barDx = axis === 'x' ? this.barPeephole(base, sc, ctx) : null;
    if (barDx !== null && Math.abs(barDx) > SCENE_BAR_DX_MAX) {
      this.h.diag('ErrArg', e, `bar.i ± k : |k| ≤ ${SCENE_BAR_DX_MAX} (magnitude T7.a)`);
      return { pv: NA_PV, space: 'neutral' };
    }
    if (barDx !== null) basePV = { p: 'bar', dx: barDx };
    else if (base.kind === 'Member' && base.receiver.kind === 'Ident' && base.receiver.name === 'chart' && base.field === 'lastBar' && !sc.get('chart') && !ctx.rows[0]?.has('chart')) basePV = { p: 'lastBar' };
    else basePV = this.valuePV(base, sc, ctx);
    const pv: ScenePV = split.dxPx !== 0 ? { p: 'anchor', base: basePV, dxPx: split.dxPx } : basePV;
    // T7.b — l'axe Y (multi-échelle) : dérivé du kind du y, SEULEMENT en data-space (l'axe
    // x est toujours ordinal/temps ; screen/neutral n'ont pas d'échelle data). undefined
    // pour l'axe prix ⇒ sérialisation SANS le champ ⇒ byte-identique au parent.
    const yAxis = axis === 'y' && space === 'data' ? this.yAxisOf(this.h.kindAt(base)) : undefined;
    return { pv, space, yAxis };
  }

  /** bar.i / bar.i ± k (k const littéral) — l'x per-barre SANS colonne (le renderer connaît
   * l'index de rangée ; l'offset d'affichage du chikou §203 : at:(bar.i − 26, …)). */
  private barPeephole(e: Expr, sc: Scope, ctx: InstCtx): number | null {
    const isBarI = (x: Expr): boolean =>
      x.kind === 'Member' && x.field === 'i' && x.receiver.kind === 'Ident' && x.receiver.name === 'bar'
      && !sc.get('bar') && !ctx.rows[0]?.has('bar');
    if (isBarI(e)) return 0;
    if (e.kind === 'Binary' && (e.op === '+' || e.op === '-') && isBarI(e.lhs) && e.rhs.kind === 'Number') {
      return e.op === '-' ? -e.rhs.value : e.rhs.value;
    }
    return null;
  }

  /** encode `at:` — formes (x,y) / (y) / y-nu / paire de points (segments line/rect) ;
   * ③ le mix d'espaces se RE-VÉRIFIE ici au niveau VALEUR (les pins « limite v1 »
   * flippent — point ET extrémités de segment). */
  private coordPV(v: NonNullable<PropEntry['value']>, at: PropEntry, sc: Scope, ctx: InstCtx): ScenePV {
    const onePoint = (e: Expr): ScenePV => {
      if (e.kind === 'Paren' && !e.items.some((i) => i.rangeTo)) {
        if (e.items.length === 2) {
          const x = this.componentPV(e.items[0].value, 'x', sc, ctx);
          const y = this.componentPV(e.items[1].value, 'y', sc, ctx);
          if ((x.space === 'data' && y.space === 'screen') || (x.space === 'screen' && y.space === 'data')) {
            this.h.diag('ErrDim', e, `un point mélange les espaces au niveau VALEUR (${x.space === 'screen' ? 'x écran, y donnée' : 'x donnée, y écran'}) — §4.5, classifieur T2 (post-inline)`);
            return NA_PV;
          }
          const space = x.space === 'neutral' ? y.space : x.space;
          // T7.b — yAxis SPREAD CONDITIONNEL : absent pour l'axe prix ⇒ octets JCS identiques
          return { p: 'coord', x: x.pv, y: y.pv, space, ...(y.yAxis ? { yAxis: y.yAxis } : {}) };
        }
        if (e.items.length === 1) {
          const y = this.componentPV(e.items[0].value, 'y', sc, ctx);
          return { p: 'coord', x: null, y: y.pv, space: y.space, ...(y.yAxis ? { yAxis: y.yAxis } : {}) };
        }
        return NA_PV; // arité : déjà rejetée à l'inférence
      }
      const y = this.componentPV(e, 'y', sc, ctx);
      return { p: 'coord', x: null, y: y.pv, space: y.space, ...(y.yAxis ? { yAxis: y.yAxis } : {}) };
    };
    if (v.tag === 'pair') {
      const a = onePoint(v.pair.from_);
      const b = onePoint(v.pair.to_);
      const sp = (p: ScenePV): string => (p.p === 'coord' ? p.space : 'neutral');
      if ((sp(a) === 'data' && sp(b) === 'screen') || (sp(a) === 'screen' && sp(b) === 'data')) {
        this.h.diag('ErrDim', at, `un segment mélange les espaces au niveau VALEUR (${sp(a)} -> ${sp(b)}) — §4.5, classifieur T2 (post-inline)`);
        return NA_PV;
      }
      // T7.b — dans data-space, les DEUX extrémités doivent partager le MÊME axe Y (§4.5 :
      // axe prix ≠ sous-pane ≠ bande volume sont des espaces distincts ; un segment qui les
      // traverse relie deux échelles incohérentes). Post-inline, comme le mix d'espaces.
      if (sp(a) === 'data' && sp(b) === 'data') {
        const ya = a.p === 'coord' ? a.yAxis : undefined;
        const yb = b.p === 'coord' ? b.yAxis : undefined;
        if (!yAxisSame(ya, yb)) {
          this.h.diag('ErrDim', at, `un segment mélange les axes Y (${yAxisLabel(ya)} -> ${yAxisLabel(yb)}) — les deux extrémités vivent sur la même échelle (§4.5, multi-échelle T7.b)`);
          return NA_PV;
        }
      }
      return { p: 'pair', a, b };
    }
    if (v.tag === 'expr') return onePoint(v.expr);
    return NA_PV; // range : déjà rejeté à l'inférence
  }

  // ── props / primitives / conteneurs ──────────────────────────────────────

  private propPV(spec: PropSpec, p: PropEntry, sc: Scope, ctx: InstCtx): ScenePV | null {
    if (!p.value) return spec.flag ? { p: 'const', v: 1 } : null; // drapeau nu (stagger/clip)
    if (spec.t === 'coord') return this.coordPV(p.value, p, sc, ctx);
    if (p.value.tag === 'range') return null; // rejeté à l'inférence
    if (p.value.tag === 'pair') {
      if (!spec.pairable) return null; // rejeté à l'inférence
      const a = this.propExprPV(spec, p.value.pair.from_, sc, ctx);
      const b = this.propExprPV(spec, p.value.pair.to_, sc, ctx);
      return { p: 'pair', a, b };
    }
    return this.propExprPV(spec, p.value.expr, sc, ctx);
  }

  private propExprPV(spec: PropSpec, e: Expr, sc: Scope, ctx: InstCtx): ScenePV {
    switch (spec.t) {
      case 'blend': return e.kind === 'Ident' ? { p: 'token', t: e.name } : NA_PV; // enum validé infer
      case 'lifespan': return this.durLike(e, sc, ctx);
      case 'pathData': {
        if (e.kind !== 'String') return NA_PV; // rejeté à l'inférence
        const r = parsePathData(e.value);
        return 'error' in r ? NA_PV : { p: 'path', cmds: r.cmds };
      }
      default:
        return this.valuePV(e, sc, ctx); // scalar/paint/depthz/content/keyid/geomN — générique
    }
  }

  /** T6 (purge A round 1) : une prop à position STATIQUE du pack (SCENE_STATIC_PROPS —
   * évaluée à i=-1 par le packer) ne porte JAMAIS de feuille per-barre : feed/bar y
   * jetterait au paint. Limite moteur v1 = unsup PROPRE (per-barre à ces positions =
   * capacité per-instance T5/T6-runtime) ; le PV refusé devient NA_PV — ne jamais émettre
   * le per-barre : l'auto-check de finish() porte le MÊME prédicat (leçon finding B :
   * une garde producteur absente ⇒ ErrTotal auto-check sur un programme légal). */
  private staticPosPV(tag: string, p: PropEntry, pvv: ScenePV): ScenePV {
    if (!sceneStaticProps(tag).includes(p.name) || !pvHasPerBarLeaf(pvv)) return pvv;
    this.h.unsup(p, `${tag}.${p.name} per-barre — position STATIQUE au pack (fx/style hissé, évalué hors barre) ; per-barre ici = per-instance (registre T6-runtime) — donner une valeur constante (ou screen.*/self.*)`);
    return NA_PV;
  }

  private primNode(s: PrimStmt, parent: number, sc: Scope, ctx: InstCtx): number {
    this.sawCanvas = true;
    const table = propsForPrim(s.prim);
    const props: Record<string, ScenePV> = {};
    let key: ScenePV | null = null;
    if (s.content) {
      const spec = table.content ?? ({ t: 'content' } as PropSpec);
      props.content = this.propExprPV(spec, s.content, sc, ctx);
    }
    if (s.style) {
      for (const it of s.style) {
        if (it.tag !== 'prop') continue;
        const spec = table[it.prop.name];
        if (!spec) continue; // prop inconnue : déjà rejetée à l'inférence
        if (it.prop.name === 'key' ? key !== null : props[it.prop.name] !== undefined) continue; // dup : déjà rejeté
        const pvv = this.propPV(spec, it.prop, sc, ctx);
        if (pvv === null) continue;
        if (it.prop.name === 'key') key = pvv;
        else props[it.prop.name] = this.staticPosPV(s.prim, it.prop, pvv);
      }
    }
    const when = s.when ? this.valuePV(s.when, sc, ctx) : null;
    const idx = this.nodes.length;
    this.nodes.push({ t: s.prim, parent, key, when, count: null, props });
    return idx;
  }

  private groupNode(items: BlockItem[] | null, parent: number, sc: Scope, ctx: InstCtx, env: Map<string, number>): number {
    this.sawCanvas = true;
    const idx = this.nodes.length;
    this.nodes.push({ t: 'group', parent, key: null, when: null, count: null, props: {} });
    if (items) {
      const inner = new Scope(sc);
      const props: Record<string, ScenePV> = {};
      for (const it of items) {
        if (it.tag === 'prop') {
          const spec = (GROUP_PROPS as Record<string, PropSpec>)[it.prop.name];
          if (!spec || props[it.prop.name] !== undefined) continue;
          const pvv = this.propPV(spec, it.prop, inner, ctx);
          if (pvv !== null) props[it.prop.name] = this.staticPosPV('group', it.prop, pvv);
        } else {
          this.stmtIn(it.stmt, idx, inner, ctx, env);
        }
      }
      this.nodes[idx].props = props;
    }
    return idx;
  }

  // ── statements (POLY-PLAN : canvas → template ; analyse → hooks, déroulé) ──

  /** un statement du plan CANVAS au NIVEAU RACINE (dag.ts route ici, T2.b). env =
   * l'environnement top-level VIVANT du Lower (binds d'analyse déjà abaissés visibles). */
  stmt(s: Stmt, env: Map<string, number>): void {
    this.stmtIn(s, -1, this.rootScope, { rows: [env] }, env);
  }
  private readonly rootScope = new Scope(null);

  private stmtIn(s: Stmt, parent: number, sc: Scope, ctx: InstCtx, env: Map<string, number>): void {
    switch (s.kind) {
      case 'Prim':
        this.primNode(s, parent, sc, ctx);
        return;
      case 'Group':
        this.groupNode(s.body, parent, sc, ctx, env);
        return;
      case 'Repeat': {
        // POLY-PLAN (T1) : chaque enfant garde son plan — les statements d'ANALYSE du corps
        // se DÉROULENT (binder ↦ const k, rangée par rangée, ordre du document par rangée) ;
        // les statements CANVAS restent UN template (1 op, n instances — §7.3), leurs props
        // i-dépendantes matérialisées PAR RANGÉE aux frontières (PerInst).
        const n = this.repeatCount(s.count, sc, ctx);
        if (n === null) return; // non-const : déjà rejeté à l'inférence
        const prodRows: Array<Map<string, number>> = [];
        for (const outer of ctx.rows) {
          for (let k = 0; k < n; k++) {
            const rowEnv = new Map(outer);
            rowEnv.set(s.binder, this.h.constNode(k, s.count));
            prodRows.push(rowEnv);
          }
        }
        if (prodRows.length === 0) return; // repeat 0 : zéro rangée, zéro template
        const innerCtx: InstCtx = { rows: prodRows };
        const inner = new Scope(sc);
        inner.set(s.binder, { cls: C(true), binder: true });
        if (!s.body) return;
        // 1) statements d'ANALYSE + binds d'analyse : PAR RANGÉE (le ruban 8-EMA → n sinks)
        for (const rowEnv of innerCtx.rows) {
          for (const it of s.body) {
            if (it.tag !== 'stmt' || this.isCanvasStmt(it.stmt)) continue;
            this.h.lowerStmt(it.stmt, rowEnv);
          }
        }
        // 2) statements CANVAS : UNE fois (template sous un nœud repeat)
        if (s.body.some((it) => it.tag === 'stmt' && this.isCanvasStmt(it.stmt))) {
          this.sawCanvas = true;
          const idx = this.nodes.length;
          // V2 (T7-frontière, ruling owner) : le TRIO fx {opacity, rotate, scale} de
          // repeat est HONORÉ (le packer accumulait déjà tout parent — seul le
          // producteur jetait en silence, T6 purge A sonde P5) ; les autres clés GROUP
          // (at/blend/clip) = unsup NET (le pivot de repeat serait
          // lu-mais-ignoré ; blend/clip = T5, group-seuls ; stagger HONORÉ à
          // l'union T5-CORE — cadence des instances, cf. REPEAT_PROPS). Props abaissées
          // dans la portée INTERNE (binder visible) : un fx k-dépendant devient un per
          // par-rangée — le packer prend la rangée 0 (la MÊME limitation consignée que
          // group-dans-repeat, à typer T7).
          const rProps: Record<string, ScenePV> = {};
          for (const it of s.body) {
            if (it.tag !== 'prop') continue;
            const rspec = (REPEAT_PROPS as Record<string, PropSpec>)[it.prop.name];
            if (!rspec) {
              if ((GROUP_PROPS as Record<string, PropSpec>)[it.prop.name] !== undefined) {
                this.h.unsup(it.prop, `${it.prop.name} de repeat hors v1 — {opacity, rotate, scale, stagger} seuls (pour ${it.prop.name} : poser un group imbriqué)`);
              }
              continue; // clé hors GROUP aussi : déjà rejetée à l'inférence
            }
            if (rProps[it.prop.name] !== undefined) continue; // dup : PREMIER-GAGNE (même politique que primNode/groupNode — INFO A-r1 : « déjà rejeté » était inexact)
            const pvv = this.propPV(rspec, it.prop, inner, innerCtx);
            if (pvv !== null) rProps[it.prop.name] = this.staticPosPV('repeat', it.prop, pvv);
          }
          this.nodes.push({ t: 'repeat', parent, key: null, when: null, count: n, props: rProps });
          for (const it of s.body) {
            if (it.tag === 'stmt' && this.isCanvasStmt(it.stmt)) this.stmtIn(it.stmt, idx, inner, innerCtx, env);
          }
        }
        return;
      }
      case 'For':
        // tranche v1 : matérialiser les ÉLÉMENTS d'une collection (vec/window) est hors
        // tranche dataflow — consigné (limite MOTEUR propre) ; repeat couvre l'instancing
        this.h.unsup(s, 'for-canvas (éléments de collection) hors tranche scène v1 — repeat n as i couvre l’instancing');
        return;
      case 'On': {
        // purge A-F3 round 1 : un événement/émetteur/action IMBRIQUÉ sous group/repeat
        // perdrait le transform/multiplicateur du conteneur (la prim se hissait à la
        // racine) — hors tranche v1 NET (la sémantique des émetteurs imbriqués = T5)
        if (parent !== -1) { this.h.unsup(s, 'événement imbriqué sous group/repeat — hors tranche scène v1 (T5) ; poser le `on` au niveau du script'); return; }
        const spec = this.eventSpec(s, sc, ctx);
        const actions: SceneAction[] = [];
        const items: BlockItem[] = s.action.tag === 'stmt' ? [{ tag: 'stmt', stmt: s.action.stmt }] : s.action.items;
        const inner = new Scope(sc);
        for (const it of items) {
          if (it.tag !== 'stmt') continue; // prop nue : déjà rejetée à l'inférence
          const a = this.actionOf(it.stmt, inner, ctx, env);
          if (a) actions.push(a);
        }
        this.events.push({ on: spec, do: actions });
        return;
      }
      case 'Spawn': {
        if (parent !== -1) { this.h.unsup(s, 'émetteur imbriqué sous group/repeat — hors tranche scène v1 (T5) ; poser le spawn/burst/emit au niveau du script'); return; } // purge A-F3
        const a = this.spawnAction(s, sc, ctx);
        if (a) this.ambient.push(a);
        return;
      }
      case 'Tween': case 'Set': case 'Effect': {
        if (parent !== -1) { this.h.unsup(s, `${s.kind.toLowerCase()} imbriqué sous group/repeat — hors tranche scène v1 (T5) ; poser l'action au niveau du script ou sous un on`); return; } // purge A-F3
        const a = this.actionOf(s, sc, ctx, env);
        if (a) this.ambient.push(a);
        return;
      }
      case 'Bind': {
        // bind LOCAL d'un bloc canvas (« liaison de travail ») : classée, encodée
        // PARESSEUSEMENT au site de lecture ; l'alias du record screen est MARQUÉ (①)
        if (s.pat.tag === 'ident') {
          this.rootBindGuard(s.pat.name, ctx);
          sc.set(s.pat.name, {
            cls: this.classify(s.value, sc, ctx),
            expr: s.value,
            exprScope: sc,
            screenRec: this.isScreenRecordRef(s.value, sc, ctx),
          });
        }
        return;
      }
      case 'Morph': case 'Focus': case 'Replay':
        this.h.unsup(s, `${s.kind.toLowerCase()} : plan TRANSITION/vue (P4) — hors tranche scène v1`);
        return;
      case 'UiElement':
        this.h.unsup(s, 'conteneur de VUE (plan APP) — hors tranche scène v1');
        return;
      default:
        // Plot/Mark/… sous canvas : IMPOSSIBLE (pare-feu d'inférence) ; défense en
        // profondeur si un chemin neuf routait ici.
        this.h.unsup(s, `statement ${s.kind} inattendu dans le plan scène`);
        return;
    }
  }

  /** un bind de bloc canvas qui MASQUE un nom du dataflow (env vivant) rendrait la
   * portée du classifieur ≠ celle du Lower — hors tranche, net (jamais silencieux). */
  private rootBindGuard(name: string, ctx: InstCtx): void {
    if (ctx.rows[0]?.has(name)) {
      // le Lower verrait l'ANCIEN nœud là où le classifieur voit la liaison locale
      this.h.unsup({ from: 0, to: 0 }, `bind local « ${name} » masque un bind d'analyse dans un bloc canvas — hors tranche v1 (renommer)`);
    }
  }

  private isCanvasStmt(s: Stmt): boolean {
    switch (s.kind) {
      case 'Prim': case 'Group': case 'Repeat': case 'For': case 'On': case 'Spawn':
      case 'Tween': case 'Set': case 'Effect': case 'Morph': case 'Focus': case 'Replay':
      case 'UiElement':
        return true;
      default:
        return false; // Plot/Mark/Fill/ColorBars/Alert/Assert/Bind : plan d'ANALYSE (poly-plan)
    }
  }

  private repeatCount(e: Expr, sc: Scope, ctx: InstCtx): number | null {
    // le compte est CONST-foldé (infer l'a exigé) — re-consommer le fold du Lower ; prépare
    // d'abord (purge A-F1 : un compte lu depuis une liaison de bloc — `group { n = 4\n
    // repeat n as i … }` — se substitue comme toute frontière DATA)
    const p = this.prepData(e, sc);
    if (p === null) return null;
    const id = this.h.lowerExpr(p, ctx.rows[0]);
    if (id === null) return null;
    const v = this.h.constValueOf(id);
    if (v === undefined || !Number.isInteger(v) || v < 0) return null; // déjà diagnostiqué
    return v;
  }

  private eventSpec(s: OnStmt, sc: Scope, ctx: InstCtx): SceneEventSpec {
    const ev = s.event;
    if (ev.tag === 'named') return { e: 'host', name: ev.name };
    if (ev.tag === 'cond') return { e: 'cond', on: this.valuePV(ev.cond, sc, ctx) };
    const d = this.durPV(ev.operand);
    if (d && d.p === 'dur') return { e: 'every', ms: d.ms, approx: ev.approx };
    if (d && d.p === 'span') return { e: 'every', bars: d.bars, approx: ev.approx };
    // purge A-F1 r4 (défense) : un Dur/Span illisible n'encode JAMAIS un bars:1 fantôme
    if (ev.operand.kind === 'Dur' || ev.operand.kind === 'Span') {
      this.h.unsup(ev.operand, `littéral de durée/span illisible — ${ev.operand.raw}`);
      return { e: 'every', bars: 1, approx: ev.approx }; // placeholder — l'unsup rend le dag null
    }
    // N barres const (nombre nu — infer a validé entier ≥ 1)
    const pvv = this.valuePV(ev.operand, sc, ctx);
    if (pvv.p !== 'const' || pvv.v === null) {
      // symétrie fail-closed (INFO-1 r6, défense — l'inférence rejette every(non-const)) :
      // jamais un bars:1 SILENCIEUX pour un opérande non-const
      this.h.unsup(ev.operand, 'every : cadence non-const — hors tranche (l’inférence la rejette)');
      return { e: 'every', bars: 1, approx: ev.approx }; // placeholder — l'unsup rend le dag null
    }
    return { e: 'every', bars: pvv.v, approx: ev.approx };
  }

  private actionOf(s: Stmt, sc: Scope, ctx: InstCtx, env: Map<string, number>): SceneAction | null {
    switch (s.kind) {
      case 'Spawn': return this.spawnAction(s, sc, ctx);
      case 'Tween': {
        const from = this.valuePV(s.pair.from_, sc, ctx);
        const to = this.valuePV(s.pair.to_, sc, ctx);
        const over = s.over ? this.durLike(s.over, sc, ctx) : null;
        return { a: 'tween', path: s.path.join('.'), from, to, over, ease: null };
      }
      case 'Set': return { a: 'set', path: s.path.join('.'), v: this.valuePV(s.value, sc, ctx) };
      case 'Effect': return this.effectAction(s, sc, ctx);
      case 'Prim': {
        const idx = this.primNode(s, -1, sc, ctx);
        return { a: 'nodes', nodes: [idx] };
      }
      case 'Group': {
        const idx = this.groupNode(s.body, -1, sc, ctx, env);
        return { a: 'nodes', nodes: [idx] };
      }
      case 'Bind':
        this.stmtIn(s, -1, sc, ctx, env);
        return null;
      case 'Morph': case 'Focus': case 'Replay':
        this.h.unsup(s, `${s.kind.toLowerCase()} : plan TRANSITION/vue (P4) — hors tranche scène v1`);
        return null;
      default:
        this.h.unsup(s, `action ${s.kind} hors tranche scène v1`);
        return null;
    }
  }

  private spawnAction(s: SpawnStmt, sc: Scope, ctx: InstCtx): SceneAction | null {
    const primIdx = this.primNode(s.prim, -1, sc, ctx);
    let mode: ScenePool['mode'];
    if (s.mode.tag === 'spawn') mode = { m: 'spawn' };
    else if (s.mode.tag === 'burst') {
      const pvv = this.valuePV(s.mode.count, sc, ctx);
      mode = { m: 'burst', n: pvv.p === 'const' && pvv.v !== null ? pvv.v : 1 }; // const (infer : 1..cap)
    } else {
      mode = { m: 'rate', r: this.valuePV(s.mode.rate, sc, ctx) }; // data-dépendant admis (clampé au pool)
    }
    const pool = this.pools.length;
    this.pools.push({ prim: primIdx, mode, cap: SPAWN_POOL_CAP });
    return { a: 'pool', pool };
  }

  private effectAction(s: EffectStmt, sc: Scope, ctx: InstCtx): SceneAction {
    const props: Record<string, ScenePV> = {};
    if (s.style) {
      for (const it of s.style) {
        if (it.tag !== 'prop') continue;
        const spec = (EFFECT_PROPS as Record<string, PropSpec>)[it.prop.name];
        if (!spec || props[it.prop.name] !== undefined) continue;
        const pvv = this.propPV(spec, it.prop, sc, ctx);
        if (pvv !== null) props[it.prop.name] = pvv;
      }
    }
    return { a: 'effect', fx: s.effect, target: s.target ? this.valuePV(s.target, sc, ctx) : null, props };
  }

  // ── clôture : re-compte ② + auto-check ───────────────────────────────────

  /** termine le plan : RE-COMPTE exact post-inline (② — ops = nœuds de template + émetteurs,
   * instances = Σ feuilles × Π counts du chemin parent + pools au plafond) + AUTO-CHECK
   * structurel (le validateur du loader tourne sur notre propre sortie — un plan mal formé
   * ne sort JAMAIS d'ici sans diagnostic ; classe « perf-invisible » H3c).
   * CONTRAT (consigné r6) : un plan rendu ici n'est SERVI que si unsupported[] est VIDE —
   * les placeholders des chemins unsup (bars:1, const null) n'existent que sous un dag
   * déjà nul ; dag.ts (T2.b) retient scenePlan sous le MÊME guard que le dag. */
  finish(at: { from: number; to: number }): { plan: ScenePlan | null; feedDeps: number[]; feedKinds: Array<Kind | undefined> } {
    if (this.fuelOut) {
      this.h.diag('ErrTotal', at, 'plan de scène : budget d’expansion du classifieur épuisé — découper la scène (§3.2.7)');
      return { plan: null, feedDeps: [], feedKinds: [] };
    }
    if (!this.sawCanvas && this.events.length === 0 && this.ambient.length === 0 && this.pools.length === 0) {
      return { plan: null, feedDeps: [], feedKinds: [] };
    }
    let ops = this.nodes.length + this.pools.length;
    let instances = 0;
    const mult: number[] = [];
    const chain: number[] = []; // T7.a — fold de la chaîne de scale const (miroir EXACT du validateur)
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const pm = n.parent >= 0 ? mult[n.parent] : 1;
      const m = pm * (n.count ?? 1);
      mult.push(m);
      if (n.t !== 'group' && n.t !== 'repeat') instances += m;
      const ch = (n.parent >= 0 ? chain[n.parent] : 1)
        * (n.t === 'group' || n.t === 'repeat' ? Math.max(1, pvConstWorstAbs(n.props.scale)) : 1);
      chain.push(ch);
      if (ch > SCENE_SCALE_CHAIN_MAX) {
        this.h.diag('ErrArg', at, `chaîne de scale const ×${ch} > borne du plan (${SCENE_SCALE_CHAIN_MAX}) — magnitude T7.a (l'assemblage F64 du pack reste fini par construction)`);
        return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
      }
    }
    for (const p of this.pools) instances += p.cap - 1; // la prim du pool a déjà compté 1
    if (ops > MAX_SCENE_OPS) {
      this.h.diag('ErrSceneBudget', at, `plan de ${ops} ops > budget (${MAX_SCENE_OPS}) — re-compte post-inline (§3.2.7, l'autorité est le plan abaissé)`);
      return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
    }
    if (instances > MAX_SCENE_INSTANCES) {
      this.h.diag('ErrSceneBudget', at, `${instances} instances > budget (${MAX_SCENE_INSTANCES}) — re-compte post-inline (§3.2.7)`);
      return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
    }
    // T6 — budgets DÉCLARATIFS des cardinaux d'événements/ambient/do (diag PROPRE ici,
    // jamais l'auto-check : un script légal de 65 `on` mérite une erreur de langage nette).
    // PAS de guard pools côté producteur : PROUVÉ mort — chaque pool pèse ≥ cap−1 = 255
    // instances (même sous count-0), donc 17 pools ⇒ ≥ 4335 > MAX_SCENE_INSTANCES et le
    // diag instances ci-dessus tire toujours avant (MAX_SCENE_POOLS reste la borne
    // DÉCLARATIVE explicite — le validateur, lui, la vérifie : un claim forgé peut mentir).
    if (this.events.length > MAX_SCENE_EVENTS) {
      this.h.diag('ErrSceneBudget', at, `${this.events.length} événements > budget (${MAX_SCENE_EVENTS})`);
      return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
    }
    if (this.ambient.length > MAX_SCENE_AMBIENT) {
      this.h.diag('ErrSceneBudget', at, `${this.ambient.length} actions ambient > budget (${MAX_SCENE_AMBIENT})`);
      return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
    }
    // Guard do-list VIVANT : la forme BLOC d'un `on` (`action { statement | Block }`,
    // flux.grammar) émet 1 do-action PAR item au lowering On — le retrait T6.c
    // (« mort-par-grammaire ») reposait sur une prémisse FAUSSE, réfutée au round 1 du
    // scellage (finding B : 17 set → ErrTotal auto-check qui avortait la compilation).
    // Le validateur re-vérifie MAX_EVENT_ACTIONS de son côté (un plan forgé porte ce qu'il veut).
    for (const ev of this.events) {
      if (ev.do.length > MAX_EVENT_ACTIONS) {
        this.h.diag('ErrSceneBudget', at, `${ev.do.length} actions dans un \`on\` > budget (${MAX_EVENT_ACTIONS})`);
        return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
      }
    }
    // T5.a — cible d'effet (ruling owner 2026-07-17) : v1 = la `key` STRING CONST d'un
    // nœud déclaré (réutilise node.key — zéro concept de nommage neuf) ; absente = défaut
    // hit + pane au runtime (T5.c) ; flash reste le voile global (cible refusée). Diag de
    // LANGAGE net ici (monde clos au plan — les keys sont toutes connues à finish) ; le
    // validateur re-vérifie les MÊMES lois en face (un plan forgé porte ce qu'il veut).
    // T7.a (typage — record) : la cible RICHE (expressions non-str, multi-cibles) reste
    // consignée au registre « multi-cibles inst » (masque per-instance/slots per-row,
    // post-T7) — même feature, une seule réouverture le jour venu.
    {
      const nodeKeys = new Set<string>();
      for (const n of this.nodes) if (n.key && n.key.p === 'str') nodeKeys.add(n.key.v);
      for (const acts of [this.ambient, ...this.events.map((ev) => ev.do)]) {
        for (const a of acts) {
          if (a.a !== 'effect' || a.target === null) continue;
          if (a.fx === 'flash') {
            this.h.diag('ErrArg', at, 'flash ne prend pas de cible (voile global v1) — bounce/pulse/shake ciblent');
            return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
          }
          if (a.target.p !== 'str') {
            this.h.diag('ErrArg', at, `${a.fx} : cible v1 = la key (string const) d'une prim déclarée — ex. dot { key: "d1"; … } puis ${a.fx} "d1"`);
            return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
          }
          if (!nodeKeys.has(a.target.v)) {
            this.h.diag('ErrArg', at, `${a.fx} "${a.target.v}" : aucune prim déclarée à key "${a.target.v}"`);
            return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
          }
          // [R21-F2] canal×kernel AU COMPILE : pulse (half) n'existe pas sur seg/tex/mesh —
          // sans ce gate le programme validait puis compileDrawProgram JETAIT (totalité)
          const sup = EFFECT_TAG_SUPPORT[a.fx];
          if (sup !== undefined) {
            const tgs = effectTargetTags(this.nodes, a.target.v);
            if (tgs.length > 0 && !tgs.some((t2) => sup.has(t2))) {
              this.h.diag('ErrArg', at, `effet '${a.fx}' sur '${a.target.v}' (${[...new Set(tgs)].join('/')}) : canal hors-kernel — cible×kind invalide (KCH), rejeté au compile`);
              return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
            }
          }
        }
      }
    }
    const plan: ScenePlan = {
      v: SCENE_PLAN_VER,
      nodes: this.nodes,
      events: this.events,
      pools: this.pools,
      ambient: this.ambient,
      feeds: this.feedDeps.length,
      budgets: { ops, instances },
    };
    let shaped: unknown;
    try {
      shaped = JSON.parse(encodeScenePlan(plan));
    } catch {
      this.h.diag('ErrTotal', at, 'plan de scène non sérialisable (auto-check)');
      return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
    }
    const shape = validateScenePlanShape(shaped, this.feedDeps.length);
    if (!shape.ok) {
      this.h.diag('ErrTotal', at, `plan de scène mal formé (auto-check) : ${shape.error}`);
      return { plan: null, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
    }
    return { plan, feedDeps: this.feedDeps, feedKinds: this.feedKinds };
  }
}
