// src/flux/lang/collections.ts — S2 flux-collections : les FAITS de kinds des containers
// (DESIGN-flux-collections §3/§6, note as-built §3/§4). Source UNIQUE de :
//   — la forme plate de cellules d'un kind (cellCountOf / flatCellKindsOf) ;
//   — la grammaire des noms de cellules `k{i}@{c}` / `v{i}@{c}` / marqueur `empty@{fam}@{N}`
//     (injectivité S0-R3 F5 : `@` est imprononçable en Ident utilisateur, indices POSITIONNELS) ;
//   — la gate d'admissibilité de clé §4 (DEUX conditions par CELLULE : égalité décidable ET
//     ordre canonique SSOT) — les motifs d'exclusion sont NOMMÉS et distincts.
// Importé par infer (gate au resolveKind) et dag (dispatch structurel + réseaux) ; n'importe
// QUE kinds.ts (aucun cycle — les réseaux qui exigent le Lower le prennent en interface
// STRUCTURELLE, jamais par import).
//
// Ordre canonique du bundle (ÉPINGLÉ — le layout du snapshot d'état en scan) : bloc CLÉS puis
// bloc VALEURS, slot-majeur dans chaque bloc — Map(K,V,N) = k0@0…k0@{|K|−1}, k1@0…, puis
// v0@0…v{N−1}@{|G|−1} ; Set(K,N) = bloc clés seul. Tous producteurs/consommateurs passent ici.

import type { Kind } from './kinds.ts';

// ── primitives de RÉSEAU partagées (§6 note — canonKey/eqKeyNet/totalLessNet…) ──────────
// Constructeurs de réseaux sur une interface STRUCTURELLE minimale (le Lower la satisfait
// par typage structurel via netCtx(at) — aucun import de dag.ts, zéro cycle). Toutes les
// conds rendues sont CRISP 0/1 (na coalescé par nz) — jamais un na en cond de select.

export interface NetCtx {
  cst(v: number): number;
  bin(o: '+' | '-' | '*', a: number, b: number): number;
  cmp(o: '==' | '!=' | '<' | '<=' | '>' | '>=', a: number, b: number): number;
  logic(o: 'and' | 'or', a: number, b: number): number;
  select(c: number, t: number, f: number): number;
  nz(a: number, d: number): number;
  isSome(x: number): number; // brique par-cellule (isSomeCell du Lower — crisp)
  isNa(x: number): number;
}

/** hygiène de clé : −0 → +0 à l'entrée (1 nœud : IEEE −0+0 = +0, x+0 = x ailleurs, na
 *  propage, ±Inf préservés). Appliquée au PROBE et à toute cellule ÉCRITE (les cellules
 *  stockées sont canoniques par induction). */
export function canonCellNet(cx: NetCtx, x: number): number {
  return cx.bin('+', x, cx.cst(0));
}

/** égalité de clé par CELLULES (≈3/cellule) — crisp : nz(a==b, 0), AND en chaîne. Une
 *  cellule na d'un côté ⇒ 0 (un slot LIBRE n'est jamais égal ; le probe na est gaté par
 *  `usable` en amont — F4(a)). */
export function eqCellsNet(cx: NetCtx, a: readonly number[], b: readonly number[]): number {
  let acc: number | null = null;
  for (let c = 0; c < a.length; c++) {
    const eq = cx.nz(cx.cmp('==', a[c], b[c]), cx.cst(0));
    acc = acc === null ? eq : cx.logic('and', acc, eq);
  }
  return acc ?? cx.cst(1);
}

/** ordre TOTAL-sur-na, LEXICOGRAPHIQUE par cellules (≈5-6/cellule) : na en QUEUE — less(a,b)
 *  ⟺ ∃c : (∀c'<c : a=b) ∧ (isSome(a_c) ∧ (isNa(b_c) ∨ a_c < b_c)). LE prédicat d'échange
 *  des tris container (JAMAIS le bourrage nz(·,±∞) du réseau vec — il confondrait une clé
 *  ±∞ RÉELLE avec un slot libre, R1 F10). Sert les 3 classes d'ordre admises (§4) : les
 *  scalaires [CmpOrd], dir/color (énuméré) et variant nullaire (index de tag) sont tous
 *  NUMÉRIQUES au runtime — un seul comparateur. */
export function lexLessNet(cx: NetCtx, a: readonly number[], b: readonly number[]): number {
  let less: number | null = null;
  let allEq: number | null = null;
  for (let c = 0; c < a.length; c++) {
    const lc = cx.logic('and', cx.isSome(a[c]), cx.logic('or', cx.isNa(b[c]), cx.nz(cx.cmp('<', a[c], b[c]), cx.cst(0))));
    const term = allEq === null ? lc : cx.logic('and', allEq, lc);
    less = less === null ? term : cx.logic('or', less, term);
    if (c < a.length - 1) {
      const eq = cx.nz(cx.cmp('==', a[c], b[c]), cx.cst(0));
      allEq = allEq === null ? eq : cx.logic('and', allEq, eq);
    }
  }
  return less ?? cx.cst(0);
}

// ── comptage de cellules (la représentation f64 plate d'une VALEUR) ─────────

/** Nombre de cellules f64 d'une valeur du kind k — null = AUCUNE représentation en cellules
 *  (string/clock/ui/opaque/⊤ : hors dataflow — les ops qui l'exigent rejettent proprement).
 *  ⊥ = 0 cellule (la forme-vide des marqueurs C.empty : concrétisée aux sites donneurs).
 *  Un VARIANT compte tag + slots de charge à l'arité MAX (le layout ctorValue du dag) ; les
 *  kinds de slot doivent s'accorder en COMPTE entre ctors (sinon null — pas de forme plate). */
export function cellCountOf(k: Kind): number | null {
  switch (k.k) {
    case 'lit': case 'ratio': case 'osc': case 'signal': case 'dir': case 'depth':
    case 'num': case 'quantity': case 'dim': case 'color':
      return 1; // scalaires f64 (color = u32 encodé f64 ; la repr DÉCIMALE reste 1 cellule —
    //             la ceinture A11 vit aux ARGS des ops, miroir vec.*)
    case 'bot':
      return 0;
    case 'vec': {
      const el = cellCountOf(k.el);
      return el === null ? null : k.n * el;
    }
    case 'record': {
      let sum = 0;
      for (const f of k.fields) {
        const c = cellCountOf(f.kind);
        if (c === null) return null;
        sum += c;
      }
      return sum;
    }
    case 'variant': {
      // tag (1) + par POSITION de slot : les charges des ctors doivent s'accorder en compte
      const maxAr = Math.max(0, ...k.ctors.map((c) => c.payload.length));
      let sum = 1;
      for (let j = 0; j < maxAr; j++) {
        let slot: number | null = null;
        for (const c of k.ctors) {
          if (j >= c.payload.length) continue;
          const cc = cellCountOf(c.payload[j]);
          if (cc === null) return null;
          if (slot === null) slot = cc;
          else if (slot !== cc) return null; // formes de slot discordantes : pas de forme plate
        }
        sum += slot ?? 1; // slot jamais porté par aucun ctor (impossible par maxAr) — défensif
      }
      return sum;
    }
    case 'map': {
      const kk = cellCountOf(k.key), vv = cellCountOf(k.val);
      return kk === null || vv === null ? null : k.n * (kk + vv);
    }
    case 'set': {
      const kk = cellCountOf(k.key);
      return kk === null ? null : k.n * kk;
    }
    case 'tree': {
      const gg = cellCountOf(k.el);
      return gg === null ? null : k.n * gg + 2 * k.n + 2; // e-bloc + fc/ns + rt + fh (T1 amendé)
    }
    case 'deque': {
      const gg = cellCountOf(k.el);
      return gg === null ? null : k.n * gg + 2; // e-bloc + hd + ln (D1)
    }
    default:
      return null; // top/string/clock/ui/opaque : hors cellules
  }
}

// ── admissibilité de clé (§4 — gate à DEUX conditions, par CELLULE) ─────────

/** Rejet d'admissibilité : code du motif (messages distincts §8) + le kind fautif. */
export interface KeyReject {
  motif: 'no-eq' | 'no-order' | 'hidden' | 'no-cells';
  what: string; // showKind du composant fautif (le message d'infer l'insère)
}

/** Admissibilité d'une CLÉ de Map/Set — récursif par cellule (§4). Admis : scalaires
 *  [CmpOrd] (num/lit/osc/ratio/depth/famille dim), dir/color (ordre énuméré), variant
 *  NULLAIRE (ordre = index de constructeur, SSOT §3.5 étendue), composites record/vec
 *  (lexicographique récursif). Exclus (motifs DISTINCTS) : clock/ui/opaque (pas d'égalité
 *  décidable), variant À CHARGE et signal (pas d'ordre canonique SSOT), containers
 *  (représentation cachée). string/decimal PASSENT ici (tranche : les ceintures A11/A12
 *  vivent aux ops du lowering, miroir vec.* — jamais un diagnostic de langage).
 *  ⊤/⊥ passent (⊥ = forme C.empty ; ⊤ = poison déjà diagnostiqué en amont). */
export function keyReject(K: Kind, show: (k: Kind) => string): KeyReject | null {
  switch (K.k) {
    case 'lit': case 'ratio': case 'osc': case 'num': case 'quantity': case 'depth':
    case 'dim': case 'dir': case 'color': case 'string':
    case 'top': case 'bot':
      return null;
    case 'signal':
      return { motif: 'no-order', what: show(K) }; // hors [CmpOrd] et hors liste §6
    case 'clock': case 'ui': case 'opaque':
      return { motif: 'no-eq', what: show(K) };
    case 'variant':
      return K.ctors.every((c) => c.payload.length === 0)
        ? null // NULLAIRE : ordonné par index de constructeur (owner 2026-07-13)
        : { motif: 'no-order', what: show(K) }; // à charge : (ctor, charge) hors-SSOT
    case 'record': {
      for (const f of K.fields) {
        const r = keyReject(f.kind, show);
        if (r !== null) return r;
      }
      return null;
    }
    case 'vec':
      return keyReject(K.el, show);
    case 'map': case 'set': case 'tree': case 'deque':
      return { motif: 'hidden', what: show(K) }; // S3-R3 NIT : container = représentation cachée (pas 'no-cells' — il A des cellules)
    default:
      return { motif: 'no-cells', what: show(K) };
  }
}

// ── grammaire des noms de cellules (injectivité S0-R3 F5) ───────────────────

export type ContainerFamily = 'map' | 'set' | 'tree' | 'deque';

/** Noms canoniques des cellules d'un Map(|K| cellules de clé, |G| de valeur, N slots) —
 *  bloc clés puis bloc valeurs, slot-majeur. */
export function mapCellNames(kCells: number, vCells: number, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) for (let c = 0; c < kCells; c++) out.push(`k${i}@${c}`);
  for (let i = 0; i < n; i++) for (let c = 0; c < vCells; c++) out.push(`v${i}@${c}`);
  return out;
}

export function setCellNames(kCells: number, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) for (let c = 0; c < kCells; c++) out.push(`k${i}@${c}`);
  return out;
}

/** Noms canoniques des cellules d'un Tree(|G| cellules de valeur, N slots) — bloc valeurs
 *  slot-majeur `e{i}@{c}`, puis liens `fc{i}@` ×N, `ns{i}@` ×N, `rt@`, `fh@` (les noms de
 *  lien portent un `@` TERMINAL — jamais un Ident utilisateur, injectivité F5 motif (4) ;
 *  T1 amendé : fc des slots LIBRES = na = bit de vivacité, lu RAW). */
export function treeCellNames(gCells: number, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) for (let c = 0; c < gCells; c++) out.push(`e${i}@${c}`);
  for (let i = 0; i < n; i++) out.push(`fc${i}@`);
  for (let i = 0; i < n; i++) out.push(`ns${i}@`);
  out.push('rt@', 'fh@');
  return out;
}

/** Noms canoniques des cellules d'un Deque(|G| cellules de valeur, N slots) — bloc valeurs
 *  slot-majeur `e{i}@{c}`, puis `hd@`, `ln@` (D1 : anneau dense aux positions (hd+j)%N,
 *  j<ln ; cellules HORS fenêtre = na — canonique ; @ TERMINAL, injectivité F5 motif (4)). */
export function dequeCellNames(gCells: number, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) for (let c = 0; c < gCells; c++) out.push(`e${i}@${c}`);
  out.push('hd@', 'ln@');
  return out;
}

/** Marqueur C.empty(N) — bundle MONO-champ (concrétisé au premier site DONNEUR-DE-FORME). */
export function emptyMarkerName(fam: ContainerFamily, n: number): string {
  return `empty@${fam}@${n}`;
}

const MARKER_RE = /^empty@(map|set|tree|deque)@(\d+)$/;
/** Reconnaît un marqueur C.empty — null sinon. Inforgeable : exige le segment-famille puis
 *  un N-chiffres, sur un bundle MONO-champ (le caller vérifie l'arité du bundle). */
export function parseEmptyMarker(field: string): { fam: ContainerFamily; n: number } | null {
  const m = MARKER_RE.exec(field);
  return m === null ? null : { fam: m[1] as ContainerFamily, n: Number(m[2]) };
}

/** Signature structurelle d'un bundle container (dispatch R23-safe du dag) : lit la liste
 *  de champs d'un record-bundle et rend famille + géométrie, ou null si ce n'est pas une
 *  forme container canonique. Reconnaît AUSSI le marqueur (kCells/vCells = null). */
export interface ContainerSig {
  fam: ContainerFamily;
  n: number;
  kCells: number | null; // null ⇔ marqueur (forme encore ⊥) ; pour tree/deque CONCRET = |G|
  //                        (alias de gCells — l'invariant « kCells === null ⇔ marqueur » reste TOTAL)
  vCells: number | null; // null pour set, tree, deque ET marqueur
  gCells?: number; // présent ⟺ sig tree/deque CONCRÈTE : |G| cellules de valeur par slot
}
export function containerSigOf(fields: readonly string[]): ContainerSig | null {
  if (fields.length === 1) {
    const mk = parseEmptyMarker(fields[0]);
    if (mk !== null) return { fam: mk.fam, n: mk.n, kCells: null, vCells: null }; // gCells ABSENT : présent ⟺ sig tree CONCRÈTE
  }
  // forme concrète TREE : e0@0 … e{n−1}@{gc−1}, fc0@ … fc{n−1}@, ns0@ … ns{n−1}@, rt@, fh@
  if (/^e0@0$/.test(fields[0]) && fields.length >= 5 && fields[fields.length - 1] === 'fh@' && fields[fields.length - 2] === 'rt@') {
    let nE = 0;
    while (nE < fields.length && fields[nE].startsWith('e')) nE++;
    const lastE = /^e(\d+)@(\d+)$/.exec(fields[nE - 1]);
    if (lastE === null) return null;
    const n = Number(lastE[1]) + 1, gc = Number(lastE[2]) + 1;
    if (nE !== n * gc || fields.length !== n * gc + 2 * n + 2) return null;
    for (let i = 0; i < n; i++) for (let c = 0; c < gc; c++) if (fields[i * gc + c] !== `e${i}@${c}`) return null;
    for (let i = 0; i < n; i++) if (fields[nE + i] !== `fc${i}@`) return null;
    for (let i = 0; i < n; i++) if (fields[nE + n + i] !== `ns${i}@`) return null;
    return { fam: 'tree', n, kCells: gc, vCells: null, gCells: gc };
  }
  // forme concrète DEQUE : e0@0 … e{n−1}@{gc−1}, hd@, ln@ (suffixe discriminant vs tree rt@/fh@)
  if (/^e0@0$/.test(fields[0]) && fields.length >= 3 && fields[fields.length - 1] === 'ln@' && fields[fields.length - 2] === 'hd@') {
    let nE = 0;
    while (nE < fields.length && fields[nE].startsWith('e')) nE++;
    const lastE = /^e(\d+)@(\d+)$/.exec(fields[nE - 1]);
    if (lastE === null) return null;
    const n = Number(lastE[1]) + 1, gc = Number(lastE[2]) + 1;
    if (nE !== n * gc || fields.length !== n * gc + 2) return null;
    for (let i = 0; i < n; i++) for (let c = 0; c < gc; c++) if (fields[i * gc + c] !== `e${i}@${c}`) return null;
    return { fam: 'deque', n, kCells: gc, vCells: null, gCells: gc };
  }
  // forme concrète MAP/SET : k0@0 … k{n−1}@{kc−1} [v0@0 … v{n−1}@{vc−1}]
  let nK = 0;
  while (nK < fields.length && fields[nK].startsWith('k')) nK++;
  if (nK === 0) return null;
  const nV = fields.length - nK;
  const head = /^k0@0$/.test(fields[0]);
  if (!head) return null;
  // géométrie des clés : dernier champ de clé = k{n−1}@{kc−1}
  const lastK = /^k(\d+)@(\d+)$/.exec(fields[nK - 1]);
  if (lastK === null) return null;
  const n = Number(lastK[1]) + 1, kc = Number(lastK[2]) + 1;
  if (nK !== n * kc) return null;
  for (let i = 0; i < n; i++) for (let c = 0; c < kc; c++) if (fields[i * kc + c] !== `k${i}@${c}`) return null;
  if (nV === 0) return { fam: 'set', n, kCells: kc, vCells: null };
  const lastV = /^v(\d+)@(\d+)$/.exec(fields[fields.length - 1]);
  if (lastV === null || Number(lastV[1]) + 1 !== n) return null;
  const vc = Number(lastV[2]) + 1;
  if (nV !== n * vc) return null;
  for (let i = 0; i < n; i++) for (let c = 0; c < vc; c++) if (fields[nK + i * vc + c] !== `v${i}@${c}`) return null;
  return { fam: 'map', n, kCells: kc, vCells: vc };
}
