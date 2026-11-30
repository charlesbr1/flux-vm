// src/flux/editor/signature-help.ts — l'AIDE DE SIGNATURE de l'éditeur Flux (H2, D6).
//
// CM6 n'en fournit pas : on la bâtit sur le patron officiel tooltip-over-StateField. Même
// architecture D3 que la complétion : un CŒUR PUR `signatureAt(analysis, source, pos)` →
// données (testable node), un adaptateur CM6 mince (StateField recalculé au doc/selection,
// tooltip au-dessus du curseur, Échap ferme). Le contexte d'appel vient de callContextAt
// (scan texte robuste au code cassé — H1 scellé) ; les params viennent des SPECS DÉRIVÉES
// (BUILTIN_PARAM_SPECS / NAMESPACE_PARAM_SPECS, source unique infer) et, pour un `def`
// UTILISATEUR, de l'AST exposé par l'analyse (noms réels + défauts). Labels courts v1
// (α/n/kindTag…) — M-doc branchera la carte riche sur le même seam.

import { StateField, StateEffect } from '@codemirror/state';
import type { EditorState, Extension } from '@codemirror/state';
import { showTooltip, keymap, EditorView } from '@codemirror/view';
import type { Tooltip } from '@codemirror/view';
import type { Analysis } from './lang-service.ts';
import { callContextAt, stdlibNsLiveAt, StrScan, localBinderNatureAt, ownerVariantStmts, nsBuiltinLiveAt } from './lang-service.ts';
import { sigDetail } from './completions.ts';
import { BUILTIN_PARAM_SPECS, NAMESPACE_PARAM_SPECS, MATH_PRELUDE_NAMES, NAMESPACE_NAMES, UNSHADOWABLE_CALL_NAMES } from '../lang/infer.ts';
import type { BuiltinParam } from '../lang/infer.ts';
import { stdlibParamsOf } from '../lang/stdlib-fns.ts'; // c-1 LOW-6

// T2 (prélude plat, round 2) : les 15 scalaires math s'appellent NUS — la signature du nu
// EST celle du membre qualifié (SSOT MATH_PRELUDE_NAMES, même source que complétions et
// did-you-mean ; sans ce pont, `log(` n'affichait AUCUN indice là où `math.log(` en a).
const MATH_BARE: ReadonlySet<string> = new Set(MATH_PRELUDE_NAMES);

export interface SignatureParam { label: string; opt: boolean }
export interface SignatureInfo {
  callee: string;
  params: SignatureParam[];
  /** index d'argument BRUT du curseur (peut dépasser params.length−1 — voir overflow) */
  activeIndex: number;
  /** l'appel a plus d'arguments que la signature n'a de paramètres */
  overflow: boolean;
  openParen: number;
}

const paramLabel = (s: BuiltinParam): string =>
  s.lit ? s.p : // c-1 LOW-6 : nom SOURCE d'un def stdlib — tel quel
  s.p === 'alpha' ? 'α' : s.p === 'litNat' ? 'n' : s.p === 'cap' ? 'cap' : s.p === 'lambda' ? `λ${s.arity ?? ''}` : s.p === 'kind' ? (s.kindTag ?? 'k') : '…';

// ── le cœur pur ─────────────────────────────────────────────────────────────

export function signatureAt(analysis: Analysis, source: string, pos: number): SignatureInfo | null {
  const cc = callContextAt(source, pos);
  if (!cc) return null;

  // P8(c) : `input` n'est PAS un builtin à specs (nœud AST spécial, grammaire dédiée) —
  // pseudo-signature SYNTHÉTIQUE alignée sur la grammaire : input(défaut, lo..hi | méta…).
  // Après le défaut, bornes et méta-clés se mélangent librement (inputArg*) : les positions
  // ≥ 1 pointent le 2e paramètre affiché, jamais un overflow mensonger.
  if (cc.callee === 'input') {
    return {
      callee: 'input',
      params: [{ label: 'défaut', opt: false }, { label: 'lo..hi | title:/group:/tooltip:/inline:/unit:', opt: true }],
      activeIndex: Math.min(cc.argIndex, 1),
      overflow: false,
      openParen: cc.openParen,
    };
  }

  // builtin / membre de namespace (specs dérivées, source unique). Ceinture Array.isArray :
  // cc.callee = texte UTILISATEUR (frontière non-fiable) — les tables sont à prototype null
  // (racine fixée), la ceinture garde la frontière si une table future régresse.
  // rc3 F-6 : le prélude ne répond que si son ns n'est PAS shadowé (D-C2 — un `agg = …`
  // utilisateur gagne : la signature du prélude serait FAUSSE ; l'UFCS réel répond plus bas).
  const stdlibDot = cc.callee.lastIndexOf('.');
  const stdlibPfx = stdlibDot > 0 ? cc.callee.slice(0, stdlibDot) : null;
  const stdlibLive = stdlibPfx !== null && stdlibNsLiveAt(analysis, stdlibPfx, pos); // c-4 F-3/F-4 : séquentiel (un bind APRÈS pos ne shadow pas) + rails type
  // c9-F4 : L'ÉCHELLE DU CALLEE vaut aussi ici — un DEF utilisateur homonyme d'un builtin
  // reçoit l'appel au langage (def-precedence D1) : son aide passe D'ABORD (le même
  // defs-d'abord que le bras UFCS D7 de ce fichier ; 130/134 noms servaient le builtin).
  // b24-F-3 : le SOMMET de l'échelle d'abord — UNSHADOWABLE/formes-kernel gardent le
  // builtin (window/fold/map/loop : le langage exécute le builtin, pas le def) ; `count`
  // dispatch PAR ARITÉ (D4) — l'aide ne connaît pas l'arité finale en cours de frappe :
  // fail vers le builtin (comportement pré-c9-F4, honnête).
  // c11-F-2 : les rungs sur la BONNE table — (i) une fiche Binding de DEF porte le kind
  // de son RETOUR (un def rendant une fn matchait « fn-liaison » et perdait sa fiche —
  // l'idiome central du catalogue) : !isDef ; (ii) SÉQUENTIEL comme stdlibNsLiveAt (un
  // bind ne shadow qu'après sa ligne) ; (iii) count : D4 ne vaut qu'à l'ARITÉ 1 —
  // argIndex ≥ 1 lève l'ambiguïté (2e arg tapé ⇒ le def).
  const fnLiaisonHom = analysis.bindings.some((b) => !b.isDef && b.name === cc.callee && b.kind.k === 'fn' && b.stmtSpan.to < pos);
  // c16-F-4a : le rung CTOR porte la DÉMOTION du TRIPLE (c15-F-6b — le langage exécute le
  // def quand ctor ∧ liaison-DONNÉES séquentielle ∧ def : la fiche doit le suivre, c9-F4
  // « l'aide lit la même échelle » ; hier null quand le langage rendait [2,2]).
  const dataLiaisonSeq = analysis.bindings.some((b) => !b.isDef && b.name === cc.callee && b.kind.k !== 'fn' && b.stmtSpan.to < pos);
  const defExists = analysis.program.stmts.some((st) => st.kind === 'Def' && st.name === cc.callee);
  // c23-F-3 (remH) : le rung lit les décls PROPRIÉTAIRES seules (first-wins v22 — une
  // redécl REFUSÉE n'existe pas au langage : son ctor fantôme démotait un def homonyme
  // et l'aide se taisait où le langage EXÉCUTE).
  // b39-F-1 ≡ c25-F-4 : propriétaires PAR NOM inter-familles (helper partagé)
  const ctorHom = ownerVariantStmts(analysis.program.stmts).some((st) =>
    st.ctors.some((c) => c.name === cc.callee),
  ) && !(defExists && dataLiaisonSeq); // c10-F-2 : rung CTOR (loi b-7) ; démoté sur le TRIPLE
  // b26-F-3 : l'arité de count se LIT dans la source (virgule top-level après la parenthèse)
  // — la fiche d'un appel COMPLET ne change plus avec le curseur.
  // b26-F-3 rév. b27-F-1 : l'arité de count se lit PARSE-AWARE — StrScan (l'automate
  // PARTAGÉ du lexer : chaînes/commentaires) + profondeur de TOUS les crochets ()/[]/{},
  // multi-lignes jusqu'à la parenthèse fermante (le scanner de texte brut comptait les
  // virgules des vecteurs/records/chaînes et s'arrêtait au 1er saut de ligne).
  // b26-F-3 rév. b27-F-1 rév. b28-F-1 : le scan DISPATCHE PAR ÉVÉNEMENT (le patron de
  // callContextAt, r.ev — mon 1er jet lisait inText() APRÈS le feed et calculait st.ev
  // sans le lire : les interpolations déséquilibraient la profondeur, 150/650 fiches
  // fausses). openInterp/closeInterp = ±1 de profondeur (leurs virgules sont internes) ;
  // seul l'événement 'code' porte crochets et virgules.
  const countHasComma = cc.callee === 'count' && (() => {
    const scan = new StrScan();
    for (let i = 0; i < cc.openParen + 1 && i < source.length; ) i += scan.feed(source, i).consumed;
    let d = 0;
    // b29-F-4 : PAS de budget arbitraire (le 4 Kio était inerte [ablation verte] ET
    // régressif [arg > 4 Kio ⇒ fiche builtin] ; mesure b-29 : l'appel en QUEUE réaliste
    // = ×1,02 — le coût dominant est le pré-scan depuis l'octet 0, inhérent et partagé
    // avec callContextAt ; l'appel OUVERT en tête d'un très gros fichier reste le seul
    // cas cher, count-spécifique et transitoire à la frappe — consigné).
    for (let i = cc.openParen + 1; i < source.length; ) {
      const st = scan.feed(source, i);
      if (st.ev === 'openInterp') d++;
      else if (st.ev === 'closeInterp') d = Math.max(0, d - 1);
      else if (st.ev === 'code') {
        const ch = source[i];
        if (ch === '(' || ch === '[' || ch === '{') d++;
        else if (ch === ')' || ch === ']' || ch === '}') { if (ch === ')' && d === 0) return false; d = Math.max(0, d - 1); }
        else if (ch === ',' && d === 0) return true;
      }
      i += st.consumed;
    }
    return false;
  })();
  // b29-F-1/F-2/F-3 : verdict TERNAIRE du lieur local innermost — 'ambiguous' (params :
  // impossibilité statique prouvée, g9(fn.id)+g9(3)=202) et 'fn' ⇒ NULL PRÉCOCE (jamais
  // la fiche du builtin ni du def — le muet honnête de b-26) ; 'data' ⇒ le def sert
  // (c9-F3 : la donnée n'a pas rang, le def exécute) ; kindIndex par SPAN EXACT, sans
  // gate de fraîcheur (un miss ⇒ 'ambiguous', jamais le prédicat syntaxique).
  const localNature = localBinderNatureAt(analysis, cc.callee, pos);
  if (cc.callee.indexOf('.') < 0 && (localNature === 'fn' || localNature === 'ambiguous')) return null;
  const defHom = cc.callee.indexOf('.') < 0 && !UNSHADOWABLE_CALL_NAMES.has(cc.callee) && !(cc.callee === 'count' && cc.argIndex === 0 && !countHasComma) && !fnLiaisonHom && !ctorHom
    ? analysis.program.stmts.find((st) => st.kind === 'Def' && st.name === cc.callee) : undefined;
  if (defHom !== undefined && defHom.kind === 'Def') {
    return {
      callee: cc.callee,
      params: defHom.params.map((p) => ({ label: p.default_ !== null ? `${p.name} = …` : p.name, opt: p.default_ !== null })),
      activeIndex: cc.argIndex,
      overflow: cc.argIndex >= defHom.params.length,
      openParen: cc.openParen,
    };
  }
  // c28-F-2 : la table PLEINE d'un ns builtin CÉDÉ ne sert plus sa fiche (le bras UFCS
  // reprend, symétrique du prélude stdlibLive) — SSOT nsBuiltinLiveAt.
  const nsDot = cc.callee.indexOf('.');
  const nsRootLive = nsDot < 0 || nsBuiltinLiveAt(analysis, cc.callee.slice(0, nsDot));
  const raw = BUILTIN_PARAM_SPECS[cc.callee] ?? (nsRootLive ? NAMESPACE_PARAM_SPECS[cc.callee] : undefined) ?? (stdlibLive ? stdlibParamsOf(cc.callee) : undefined); // c-1 LOW-6 : prélude fns (dérivé du def SSOT)
  const specs = Array.isArray(raw) ? (raw as readonly BuiltinParam[]) : undefined;
  if (specs) {
    return {
      callee: cc.callee,
      params: specs.map((s) => ({ label: paramLabel(s), opt: !!s.opt })),
      activeIndex: cc.argIndex,
      overflow: cc.argIndex >= specs.length,
      openParen: cc.openParen,
    };
  }

  // (c10-F-2 : le chemin def « legacy » d'ici est MORT — le bloc defs-first en tête
  // (c9-F4) sert tous les defs D1-éligibles AVANT les builtins, avec les rungs de
  // l'échelle [UNSHADOWABLE, count-arité, fn-LIAISON, CTOR] ; un def qui ne passe pas
  // ces rungs ne doit PAS être servi ici non plus — ce chemin les court-circuitait.)

  // T2 (prélude plat, round 2) : forme NUE des 15 scalaires math — APRÈS les defs (D7 : un
  // def homonyme SHADOW le prélude), miroir de l'ordre de résolution d'infer (où le
  // fallback math précède juste ErrUnbound).
  const mraw = MATH_BARE.has(cc.callee) ? NAMESPACE_PARAM_SPECS[`math.${cc.callee}`] : undefined;
  const mspecs = Array.isArray(mraw) ? (mraw as readonly BuiltinParam[]) : undefined;
  if (mspecs) {
    return {
      callee: cc.callee,
      params: mspecs.map((s) => ({ label: paramLabel(s), opt: !!s.opt })),
      activeIndex: cc.argIndex,
      overflow: cc.argIndex >= mspecs.length,
      openParen: cc.openParen,
    };
  }
  // Batch C (contreseing flag 4) : UFCS `recv.f(` — le receveur EST l'argument 0 (déjà
  // fourni devant le point) : specs du def/builtin/prélude MOINS le 1er param, activeIndex
  // inchangé (les parens commencent au 2ᵉ). Les appels QUALIFIÉS (math.log) matchent la
  // table PLEINE en amont — jamais ici. Ordre D7 : def d'abord (un homonyme utilisateur
  // gagne), puis builtins (kernels — close.rsi( était AUSSI muet, trou pré-existant fermé),
  // puis le prélude math (le 3ᵉ habit).
  // R16 : « jamais ici » ci-dessus ne vaut que pour les namespaces à table PEUPLÉE. Les 7
  // namespaces compute sont déclarés VIDES : `econ.fisher(`, `geom.norm(`, `mat.norm(`
  // tombaient donc dans le bras UFCS, où le builtin/def HOMONYME répondait à leur place —
  // « trop d'arguments » sur du code qui COMPILE, ou l'arité d'un def que le compilateur
  // rejette. Un `ns.f(` n'est JAMAIS un UFCS : même SSOT que le lowering (dag.ts:8583).
  {
    const dot = cc.callee.lastIndexOf('.');
    if (dot > 0 && !((NAMESPACE_NAMES as readonly string[]).includes(cc.callee.slice(0, dot)) && nsBuiltinLiveAt(analysis, cc.callee.slice(0, dot))) && !stdlibLive) { // c-1 LOW-6 : même règle R16 pour le prélude ; rc3 F-6 : shadowé ⇒ l'UFCS RÉEL reprend la parole ; c28-F-2 : ns builtin cédé ⇒ idem
      const field = cc.callee.slice(dot + 1);
      const emit = (params: { label: string; opt: boolean }[]): SignatureInfo => ({
        callee: cc.callee, params, activeIndex: cc.argIndex,
        overflow: cc.argIndex >= params.length, openParen: cc.openParen,
      });
      // c16-F-4b : le ctor QUALIFIÉ d'abord — `V8.A8(` construit LE VARIANT (jamais
      // démoté, FN-PB30) : la fiche sert les CHARGES du ctor. Hier ce bras tombait au
      // def homonyme et rendait ses params moins un receveur imaginaire — une fiche
      // FAUSSE, pas du silence.
      const vd = ownerVariantStmts(analysis.program.stmts).find((st) => st.name === cc.callee.slice(0, dot)); // b39-F-1 : propriétaire PAR NOM
      if (vd && vd.kind === 'VariantDecl') {
        const ct = vd.ctors.find((c) => c.name === field);
        if (ct) {
          const params = (ct.payload ?? []).map((f, i) => ({ label: f.name ?? `charge ${i + 1}`, opt: false }));
          return {
            callee: cc.callee, params, activeIndex: cc.argIndex,
            // b31-F-4 rév. b32-F-3 ≡ c18-F-2 : un ctor 0-aire s'appelle LÉGALEMENT
            // V8.A8() — pas de badge à l'INDEX 0 (l'appel vide est légal) ; dès
            // l'index ≥ 1 l'info est VRAIE (« attend 0, reçu 2 ») et le badge revient —
            // Math.max réalise exactement l'intention annoncée (mon narrow v17 tuait le
            // badge à TOUS les index : 3e régime muet vs def z9()/typical( scellés).
            overflow: cc.argIndex >= Math.max(params.length, 1),
            openParen: cc.openParen,
          };
        }
        // b31-F-3 : le champ n'est PAS un ctor de CE variant — le langage refuse
        // (« constructeur inconnu ») : le silence est la seule fiche honnête (hier ce
        // bras tombait au def/builtin homonyme et servait une fiche FAUSSE)
        return null;
      }
      const d = analysis.program.stmts.find((st) => st.kind === 'Def' && st.name === field);
      if (d && d.kind === 'Def' && d.params.length >= 1) {
        return emit(d.params.slice(1).map((p) => ({ label: p.default_ ? `${p.name} = …` : p.name, opt: p.default_ !== null })));
      }
      const uraw = BUILTIN_PARAM_SPECS[field] ?? (MATH_BARE.has(field) ? NAMESPACE_PARAM_SPECS[`math.${field}`] : undefined);
      const uspecs = Array.isArray(uraw) ? (uraw as readonly BuiltinParam[]) : undefined;
      if (uspecs && uspecs.length >= 1) {
        return emit(uspecs.slice(1).map((sp) => ({ label: paramLabel(sp), opt: !!sp.opt })));
      }
    }
  }
  return null;                                              // appelé inconnu : pas de tooltip mensonger
}

/** rendu texte (aussi utilisé par les tests — un seul chemin de fabrication du DOM). */
export function renderSignature(info: SignatureInfo): HTMLElement {
  const el = document.createElement('div');
  el.className = 'fxe-sig';
  el.setAttribute('role', 'tooltip');
  const head = document.createElement('span');
  head.className = 'fxe-sig-callee';
  head.textContent = info.callee;
  el.appendChild(head);
  el.appendChild(document.createTextNode('('));
  info.params.forEach((p, i) => {
    if (i > 0) el.appendChild(document.createTextNode(', '));
    const ps = document.createElement('span');
    const active = i === Math.min(info.activeIndex, info.params.length - 1) && !info.overflow;
    ps.className = 'fxe-sig-param' + (active ? ' fxe-sig-active' : '');
    ps.textContent = p.label + (p.opt ? '?' : '');
    el.appendChild(ps);
  });
  el.appendChild(document.createTextNode(')'));
  if (info.overflow) {
    const warn = document.createElement('span');
    warn.className = 'fxe-sig-overflow';
    warn.textContent = ' — trop d’arguments';
    el.appendChild(warn);
  }
  return el;
}

// ── adaptateur CM6 : StateField + tooltip (prouvé en e2e M-e2e) ─────────────

/** fermeture explicite (Échap) — réarmée à la prochaine frappe dans un appel. */
const dismissSignature = StateEffect.define<boolean>();

function computeTooltip(state: EditorState, getAnalysis: () => Analysis | null): Tooltip | null {
  const analysis = getAnalysis();
  if (!analysis) return null;
  const sel = state.selection.main;
  if (!sel.empty) return null;
  const info = signatureAt(analysis, state.doc.toString(), sel.head);
  if (!info) return null;
  return {
    pos: sel.head,
    above: true,
    strictSide: false,
    arrow: false,
    create: () => ({ dom: renderSignature(info) }),
  };
}

/** l'extension signature-help complète (field + affichage + Échap). */
export function fluxSignatureHelp(getAnalysis: () => Analysis | null): Extension {
  const field = StateField.define<{ tip: Tooltip | null; dismissed: boolean }>({
    create: (state) => ({ tip: computeTooltip(state, getAnalysis), dismissed: false }),
    update(value, tr) {
      let dismissed = value.dismissed;
      for (const e of tr.effects) if (e.is(dismissSignature)) dismissed = e.value;
      if (tr.docChanged) dismissed = false;                  // la frappe réarme
      if (!tr.docChanged && !tr.selection && dismissed === value.dismissed) return value;
      return { tip: dismissed ? null : computeTooltip(tr.state, getAnalysis), dismissed };
    },
    provide: (f) => showTooltip.from(f, (v) => v.tip),
  });
  const esc = keymap.of([{
    key: 'Escape',
    run: (view: EditorView) => {
      const v = view.state.field(field, false);
      if (!v || !v.tip) return false;                        // rien à fermer ⇒ laisser passer (ne vole pas Échap)
      view.dispatch({ effects: dismissSignature.of(true) });
      return true;
    },
  }]);
  return [field, esc];
}
