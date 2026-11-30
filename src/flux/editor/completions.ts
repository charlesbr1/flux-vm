// src/flux/editor/completions.ts — la COMPLÉTION kind-aware de l'éditeur Flux (H2, D5).
//
// Architecture (D3, même patron que lang-service) : un CŒUR PUR `completionsAt(analysis,
// source, pos)` → données, testable en node ; l'adaptateur CM6 (fluxCompletionSource) est une
// projection mince, prouvée en e2e. Split délibéré : le CONTEXTE (où est le curseur — membre,
// tête de statement, chaîne/commentaire) se lit sur le SOURCE LIVE (robuste à la frappe
// pré-debounce) ; le SAVOIR (kinds, bindings, catalogues) vient de la DERNIÈRE analyse —
// les lookups par NOM (bindings, host refs) sont insensibles aux décalages de positions ;
// seuls les kinds d'EXPRESSIONS composées (`macd(close).`) exigent une analyse fraîche
// (source identique), sinon on dégrade honnêtement (UFCS générique, jamais un kind faux.)
//
// §10.1 : après `.` → membres du record + UFCS (builtins dont le 1er param ACCEPTE le kind du
// récepteur — l'autocomplétion ENSEIGNE le système dimensionnel) ; en tête de statement → les
// verbes de sortie/déclaration (le débutant DÉCOUVRE plot) ; filtrage kind = jamais un faux
// négatif (acceptsKind, treillis leq).

import type { CompletionContext, CompletionResult, Completion } from '@codemirror/autocomplete';
import type { Analysis } from './lang-service.ts';
import { acceptsKind, callContextAt, StrScan, ownerVariantStmts, nsBuiltinLiveAt } from './lang-service.ts';
import {
  BUILTIN_SURFACE_NAMES, MATH_PRELUDE_NAMES, BUILTIN_PARAM_SPECS, HOST_REF_NAMES, HOST_REF_KINDS,
  NAMESPACE_NAMES, NAMESPACE_MEMBER_NAMES, NAMESPACE_PARAM_SPECS,
} from '../lang/infer.ts';
import type { BuiltinParam } from '../lang/infer.ts';
import type { Kind } from '../lang/kinds.ts';
import { showKind } from '../lang/kinds.ts';
import { kindAt, stdlibNsLiveAt } from './lang-service.ts';
import { stdlibNsMembers, stdlibNsNames, stdlibParamsOf } from '../lang/stdlib-fns.ts'; // c-1 LOW-6

// T2 (prélude plat, round 3) : toute dérivation PAR NOM (specs d'appel, detail) doit
// connaître les 15 nus — même Set que doc-render/signature-help (SSOT MATH_PRELUDE_NAMES).
const MATH_BARE: ReadonlySet<string> = new Set(MATH_PRELUDE_NAMES);

// ── le contexte TEXTE au curseur (scanner unique, live-source) ──────────────

export interface TextContext {
  /** dans une chaîne / un commentaire de ligne → pas de complétion */
  suppressed: boolean;
  /** début du mot partiel en cours (== pos si aucun) */
  wordFrom: number;
  word: string;
  /** chemin récepteur si le mot est précédé d'un `.` (`close.` → 'close', `a.b.` → 'a.b') */
  dotReceiver: string | null;
  /** tête de statement : rien d'autre que du blanc depuis le début de la ligne */
  atStmtHead: boolean;
}

export function textContextAt(source: string, pos: number): TextContext {
  // P8a : chaîne/commentaire via l'automate PARTAGÉ StrScan (miroir byte du lexer — quotes
  // `"` ET `'`, `\` échappe tout, interpolations empilées, récupération \n héritée H2-R-B/R-C
  // documentée à l'automate). L'INTÉRIEUR d'un `{…}` de chaîne est du CODE : la complétion y
  // VIT (suppressed=false) — seuls le TEXTE des fragments et les commentaires suppriment.
  const scan = new StrScan();
  for (let i = 0; i < pos && i < source.length; ) i += scan.feed(source, i).consumed;
  if (scan.inText() || scan.inComment()) return { suppressed: true, wordFrom: pos, word: '', dotReceiver: null, atStmtHead: false };

  // mot partiel : ident-chars vers l'arrière
  let w = pos;
  while (w > 0 && /[A-Za-z0-9_]/.test(source[w - 1])) w--;
  const word = source.slice(w, pos);
  if (/^[0-9]/.test(word)) return { suppressed: true, wordFrom: w, word, dotReceiver: null, atStmtHead: false }; // dans un littéral numérique

  // récepteur : un `.` juste avant le mot — 3 cas : chemin d'ident (`close.`, `a.b.`),
  // EXPRESSION (`macd(close).` / `xs[0].` — dotReceiver reste null, l'appelant route par kind),
  // ou littéral décimal en frappe (`1.`) / point orphelin (`+ .`) → supprimé.
  let dotReceiver: string | null = null;
  if (w > 0 && source[w - 1] === '.') {
    let r = w - 1;
    while (r > 0 && /[A-Za-z0-9_.]/.test(source[r - 1])) r--;
    const path = source.slice(r, w - 1);
    if (/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(path)) dotReceiver = path;
    else if (path === '' && (source[w - 2] === ')' || source[w - 2] === ']')) { /* expr-dot : membre par kind */ }
    else return { suppressed: true, wordFrom: w, word, dotReceiver: null, atStmtHead: false };
  }

  // tête de statement : seulement du blanc depuis le début de ligne
  const lineStart = source.lastIndexOf('\n', w - 1) + 1;
  const atStmtHead = dotReceiver === null && /^[ \t]*$/.test(source.slice(lineStart, w));
  return { suppressed: false, wordFrom: w, word, dotReceiver, atStmtHead };
}

// ── options ────────────────────────────────────────────────────────────────

export interface CompOption {
  label: string;
  /** icône CM6 (`cm-completionIcon-<type>`) — variable/function/property/constant/namespace/keyword/method/type */
  type: string;
  detail?: string;
  boost?: number;
}

export interface CompResult { from: number; options: CompOption[] }

// les verbes proposés en tête de statement (§10.1 — la découvrabilité de plot) ; familles M1
const STMT_HEAD_KEYWORDS: readonly string[] = [
  'plot', 'mark', 'fill', 'alert', 'assert', 'def', 'let', 'type', 'variant', 'record',
  'representation', 'tool', 'app', 'import', 'on', 'group', 'repeat', 'for', 'color',
];
// mots-expression admis en position de valeur
const EXPR_KEYWORDS: readonly string[] = ['if', 'match', 'input', 'tween', 'true', 'false', 'na', 'not', 'let'];
// P8(b) : les méta-clés d'input — miroir de l'allowlist infer §3.2.6 (test anti-dérive par comportement)
// 'unit' = A14 units §3 (mergé depuis game-draft) — resync avec l'allowlist infer au point de merge
const INPUT_META_KEYS: readonly string[] = ['title', 'group', 'tooltip', 'inline', 'unit'];

/** builtins UFCS/candidats dont le 1er paramètre accepte `k` (jamais un faux négatif : les
 * builtins SANS paramètre valeur en tête — sourceless — sont exclus de l'UFCS, pas du global). */
function ufcsBuiltins(k: Kind): string[] {
  const out: string[] = [];
  for (const name of BUILTIN_SURFACE_NAMES) {
    const specs = BUILTIN_PARAM_SPECS[name];
    if (!specs || specs.length === 0) continue;
    const p0 = specs[0];
    if (p0.p === 'lambda' || p0.p === 'cap') continue;       // pas des receveurs de série
    if (acceptsKind(p0, k)) out.push(name);
  }
  // Batch C (contreseing flag 4) : le prélude MATH est UFCS-able (§4.6.3, 3ᵉ habit du même
  // nom) — les 15 scalaires dont le 1er param accepte le kind du receveur, specs via le
  // pont T2 (NAMESPACE_PARAM_SPECS, source unique avec l'appel qualifié).
  for (const name of MATH_PRELUDE_NAMES) {
    const specs = NAMESPACE_PARAM_SPECS[`math.${name}`];
    if (!specs || specs.length === 0) continue;
    if (acceptsKind(specs[0], k)) out.push(name);
  }
  return out;
}

const fieldOptions = (k: Kind): CompOption[] =>
  k.k === 'record' ? k.fields.map((f) => ({ label: f.name, type: 'property', detail: showKind(f.kind), boost: 2 })) : [];

/** le kind d'un nom (binding > host ref) — lookup par NOM, insensible aux décalages. */
function kindOfName(analysis: Analysis, name: string): Kind | null {
  const b = analysis.bindings.find((x) => x.name === name);
  if (b) return b.kind;
  return HOST_REF_KINDS[name] ?? null;
}

// ── le cœur pur ─────────────────────────────────────────────────────────────

export function completionsAt(analysis: Analysis, source: string, pos: number): CompResult | null {
  const tc = textContextAt(source, pos);
  if (tc.suppressed) return null;

  // A — MEMBRE : `recv.` (chemin d'ident) OU `expr.` (kind à l'analyse). En position `.`,
  // on ne retombe JAMAIS sur la liste générale (offrir `plot` après un point serait faux) —
  // membre ou rien. Le kind d'une expr composée exige une analyse FRAÎCHE (positions valides
  // ssi source identique) ; périmée ⇒ dégradation honnête : null, la re-analyse (120 ms) suit.
  const isDotPos = tc.dotReceiver !== null || (tc.wordFrom > 0 && source[tc.wordFrom - 1] === '.');
  if (isDotPos) {
    const exprDot = tc.dotReceiver === null && source === analysis.source;
    const options: CompOption[] = [];
    if (tc.dotReceiver !== null && (NAMESPACE_NAMES as readonly string[]).includes(tc.dotReceiver) && nsBuiltinLiveAt(analysis, tc.dotReceiver)) {
      // namespace root : ses membres (boostés) — `time.` cumule ns + UFCS (time = host ref aussi)
      // c28-F-1 : un ns OMBRABLE cédé (record Set / Map = […] — SSOT SHADOWABLE_NS_NAMES)
      // ne pousse RIEN : la porte remFT reprend la main (le langage refuse Set.of ici)
      const prefix = `${tc.dotReceiver}.`;
      for (const flat of NAMESPACE_MEMBER_NAMES) {
        if (!flat.startsWith(prefix)) continue;
        const specs = NAMESPACE_PARAM_SPECS[flat];
        options.push({ label: flat.slice(prefix.length), type: 'function', detail: sigDetail(specs), boost: 3 });
      }
    }
    if (tc.dotReceiver !== null && stdlibNsLiveAt(analysis, tc.dotReceiver, pos)) { // c-4 F-3/F-4 : séquentiel + 5 rails
      // prélude fns (order/pred/fn/agg) — mêmes options que les ns builtins, SSOT stdlib-fns.
      // rc3 F-6 : un bind/def utilisateur SHADOW (D-C2 dernier-recours) — offrir le prélude
      // sur un `agg` lié serait une info FAUSSE (pire que le silence du jumeau builtin).
      for (const m of stdlibNsMembers(tc.dotReceiver)) {
        options.push({ label: m, type: 'function', detail: sigDetail(stdlibParamsOf(`${tc.dotReceiver}.${m}`)), boost: 3 });
      }
    }
    // c18-LOW (le jumeau de b31-F-3 à CETTE surface) : un récepteur VARIANT déclaré
    // propose SES ctors — et RIEN d'autre (hier : 132 builtins UFCS que le langage
    // refuse « constructeur inconnu », et jamais les ctors).
    // b33-F-2 rév. b34-F-2/F-3 ≡ c20-F-3 : la branche VARIANT DÉCIDE TOUJOURS — elle ne
    // tombe JAMAIS au repli builtin (mon vd.to < pos « rendait le silence » en théorie
    // et TOMBAIT A TRAVERS en pratique : les 132 builtins refusables re-servis, tués 3×).
    // Récupération de parse = pos DANS la décl (elle a avalé la ligne du curseur) ⇒ null ;
    // partout ailleurs — décl AVANT ou APRÈS pos — SES ctors (le langage hoiste ; NB :
    // une ligne courante à POINT PENDANT détruit la décl-après à la récupération —
    // stmts sans VariantDecl, rien à servir ici, repli générique pré-existant) ;
    // labels non-vides ; variant vide ⇒ null.
    if (tc.dotReceiver !== null) {
      // b35-F-2 rév. b36-F-2 (HIGH) : la prémisse « le langage les admet tous » était
      // FAUSSE (témoin vacuous — les redéclarations divergeaient en VALEUR) ; le
      // contrat est désormais FIRST-WINS + redéclaration REFUSÉE à la décl. La surface
      // suit LE LANGAGE : la PREMIÈRE décl sert, les suivantes (refusées) jamais.
      // b39-F-1 ≡ c25-F-4 : le PROPRIÉTAIRE PAR NOM (inter-familles) — si le nom appartient
      // à un record/type, les ctors du variant homonyme sont FANTÔMES (null honnête).
      const vds = ownerVariantStmts(analysis.program.stmts).filter((st) => st.name === tc.dotReceiver);
      if (vds.length > 0) {
        const vd0 = vds[0];
        // b35-signalé : les spans vd ne sont fiables que sur une analyse FRAÎCHE —
        // périmée, service par NOM (insensible aux décalages), sans test de
        // récupération. b36-F-5 : la récupération ne juge que LA décl propriétaire
        // (vd0) — une décl REFUSÉE plus bas qui englobe pos ne masque pas la saine.
        const freshVd = source === analysis.source;
        if (freshVd && vd0.kind === 'VariantDecl' && pos >= vd0.from && pos <= vd0.to) return null;
        if (vd0.kind === 'VariantDecl') {
          for (const c of vd0.ctors) {
            if (c.name === '') continue;
            options.push({ label: c.name, type: 'function', detail: c.payload === null ? '()' : `(${c.payload.map((f, i) => f.name ?? `charge ${i + 1}`).join(', ')})`, boost: 3 });
          }
        }
        return options.length ? { from: tc.wordFrom, options: dedupe(options) } : null;
      }
      // b40-F-2 (remFT) rév. b41-F-1 ≡ c27-F-1 (fixFT) : la branche DÉCIDE quand le nom
      // possédé par un record/alias n'est NI une valeur NI un namespace servi — null
      // honnête, jamais le repli builtin des 132. MAIS une décl de TYPE ne shadow pas :
      // (a) le NAMESPACE de valeur (record math + math.abs(close) COMPILE — les options
      // ns/prélude déjà collectées se SERVENT, le return-sec les jetait) ; (b) une
      // LIAISON-VALEUR homonyme (record V8 + V8 = [1,2] : V8.map(...) COMPILE — le
      // chemin kindOfName sert l'UFCS légal). kvOwn ⊤ = def homonyme (pas une valeur
      // v1) ; kvOwn fn = UFCS de liaison-fn, hors v1 (consigné) — null pour les deux.
      const ownedType = analysis.program.stmts.some((st) =>
        (st.kind === 'TypeDecl' || st.kind === 'RecordDecl' || st.kind === 'VariantDecl') && st.name === tc.dotReceiver);
      const kvOwn = kindOfName(analysis, tc.dotReceiver);
      // b42-F-1 (remW1 — la composition b-41 × c-27) : quand le nom est possédé sans
      // valeur, les options DÉJÀ collectées (namespace vivant / prélude) se servent
      // SEULES et on RETOURNE — jamais le repli UFCS des 132 (le conjoint
      // options.length===0 de v27 laissait le flux tomber dans ufcsBuiltins dès que
      // le ns avait rempli l'accumulateur : 117 options refusables re-servies).
      if (ownedType && (kvOwn === null || kvOwn.k === 'top' || kvOwn.k === 'fn')) {
        return options.length ? { from: tc.wordFrom, options: dedupe(options) } : null;
      }
    }
    // kind du récepteur : par NOM (binding/host ref — insensible aux décalages), sinon repli
    // kindAt sur l'expr finissant au `.` (analyse FRAÎCHE exigée) — couvre les params de def
    // dans un corps DÉJÀ instancié (`def f(a) = a.` + un appel) et les chemins `a.b.`.
    const fresh = source === analysis.source;
    const k = tc.dotReceiver !== null
      ? kindOfName(analysis, tc.dotReceiver) ?? (fresh ? kindAt(analysis, tc.wordFrom - 2)?.kind ?? null : null)
      : exprDot ? kindAt(analysis, tc.wordFrom - 2)?.kind ?? null : null;
    if (k) {
      options.push(...fieldOptions(k));
      for (const name of ufcsBuiltins(k)) options.push({ label: name, type: 'function', detail: sigDetail(BUILTIN_PARAM_SPECS[name]) });
    }
    return options.length ? { from: tc.wordFrom, options: dedupe(options) } : null;
  }

  // B/C — IDENT (tête de statement = mêmes options + verbes boostés)
  const options: CompOption[] = [];
  if (tc.atStmtHead) for (const kw of STMT_HEAD_KEYWORDS) options.push({ label: kw, type: 'keyword', boost: 4 });
  for (const kw of EXPR_KEYWORDS) options.push({ label: kw, type: 'keyword', boost: -1 });

  // P8(d) : dans le CORPS d'un def, ses PARAMS sont en portée — un def jamais instancié n'a
  // AUCUNE annotation (l'infer n'infère que les corps appelés) : offrir les NOMS, kind ⊤
  // honnête, boost portée-la-plus-proche. Les defs sont top-level (imbrication impossible,
  // prouvé M8) : au plus un corps contient pos.
  for (const st of analysis.program.stmts) {
    if (st.kind === 'Def' && pos >= st.body.from && pos <= st.body.to) {
      for (const p of st.params) options.push({ label: p.name, type: 'variable', detail: '⊤ (param)', boost: 2 });
      break;
    }
  }

  // boost par ARGUMENT : dans un appel, les valeurs dont le kind ACCEPTE le param actif montent
  const cc = callContextAt(source, pos);
  const rawSpecs = cc
    ? BUILTIN_PARAM_SPECS[cc.callee] ?? NAMESPACE_PARAM_SPECS[cc.callee]
      ?? (MATH_BARE.has(cc.callee) ? NAMESPACE_PARAM_SPECS[`math.${cc.callee}`] : undefined) // T2 r3 : boost par-argument dans un appel NU
    : undefined;
  const activeSpec: BuiltinParam | null = (cc && Array.isArray(rawSpecs) ? rawSpecs[cc.argIndex] : null) ?? null; // Array.isArray = ceinture frontière-utilisateur (cf. signature-help)
  const valueBoost = (k: Kind | null): number => (activeSpec && k ? (acceptsKind(activeSpec, k) ? 3 : -2) : 0);

  // P8(b) : dans `input(…)` à argIndex ≥ 1, les MÉTA-CLÉS UI en tête de liste. La liste est
  // FIXE et miroir de l'allowlist SÉMANTIQUE de l'infer (§3.2.6 : title/group/tooltip/inline/unit)
  // — l'anti-dérive est un test par COMPORTEMENT (chaque clé passe l'infer sans ErrArg, une
  // clé bidon le déclenche), jamais un export de plus du module scellé.
  if (cc && cc.callee === 'input' && cc.argIndex >= 1 && cc.direct) {
    for (const k of INPUT_META_KEYS) options.push({ label: `${k}:`, type: 'keyword', detail: 'méta UI (chaîne littérale)', boost: 5 });
  }

  for (const b of analysis.bindings) options.push({ label: b.name, type: b.isDef ? 'function' : 'variable', detail: b.isDef ? b.label : showKind(b.kind), boost: 1 + valueBoost(b.kind) });
  for (const name of HOST_REF_NAMES) options.push({ label: name, type: 'constant', detail: showKind(HOST_REF_KINDS[name]), boost: 1 + valueBoost(HOST_REF_KINDS[name] ?? null) });
  for (const name of BUILTIN_SURFACE_NAMES) options.push({ label: name, type: 'function', detail: sigDetail(BUILTIN_PARAM_SPECS[name]) });
  for (const name of MATH_PRELUDE_NAMES) options.push({ label: name, type: 'function', detail: sigDetail(NAMESPACE_PARAM_SPECS[`math.${name}`]) }); // T2 r3 : detail = la signature, parité avec les builtins (:198)
  for (const ns of NAMESPACE_NAMES) options.push({ label: ns, type: 'namespace' });
  for (const ns of stdlibNsNames()) if (stdlibNsLiveAt(analysis, ns, pos)) options.push({ label: ns, type: 'namespace' }); // c-1 LOW-6 ; rc3 F-6 rév. c-4 F-3/F-4 : vivant À CETTE POSITION
  return { from: tc.wordFrom, options: dedupe(options) };
}

/** signature courte depuis les specs (`(α, n?)`) — M-doc remplacera par la carte riche. */
export function sigDetail(specs: readonly BuiltinParam[] | undefined): string | undefined {
  if (!specs) return undefined;
  const tok = (s: BuiltinParam): string => {
    const base = s.lit ? s.p : s.p === 'alpha' ? 'α' : s.p === 'litNat' ? 'n' : s.p === 'cap' ? 'cap' : s.p === 'lambda' ? 'λ' : s.p === 'kind' ? (s.kindTag ?? 'k') : '…'; // lit (c-1 LOW-6) : nom source stdlib tel quel
    return s.opt ? `${base}?` : base;
  };
  return `(${specs.map(tok).join(', ')})`;
}

/** doublons par label : garder la MEILLEURE (boost max) — `time` host-ref vs namespace, etc. */
function dedupe(options: CompOption[]): CompOption[] {
  const best = new Map<string, CompOption>();
  for (const o of options) {
    const prev = best.get(o.label);
    if (!prev || (o.boost ?? 0) > (prev.boost ?? 0)) best.set(o.label, o);
  }
  return [...best.values()];
}

// ── adaptateur CM6 (mince — prouvé en e2e M-e2e) ────────────────────────────

/** source de complétion CM6 ; `getAnalysis` = la dernière analyse (façade debouncée du shell). */
export function fluxCompletionSource(getAnalysis: () => Analysis | null) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const analysis = getAnalysis();
    if (!analysis) return null;
    const source = ctx.state.doc.toString();
    const tc = textContextAt(source, ctx.pos);
    if (tc.suppressed) return null;
    if (!ctx.explicit && tc.word === '' && tc.dotReceiver === null && !(tc.wordFrom > 0 && source[tc.wordFrom - 1] === '.')) return null; // pas de popup spontané hors `.`/mot
    const r = completionsAt(analysis, source, ctx.pos);
    if (!r) return null;
    const options: Completion[] = r.options.map((o) => ({ label: o.label, type: o.type, detail: o.detail, boost: o.boost }));
    return { from: r.from, options, validFor: /^[A-Za-z_][A-Za-z0-9_]*$/ };
  };
}
