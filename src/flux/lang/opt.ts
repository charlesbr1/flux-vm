// src/flux/lang/opt.ts — §7.1 : l'optimiseur DAG→DAG (pipeline de passes, M0 infrastructure).
//
// DESIGN (docs/DESIGN-flux-optimizer.md — décisions actées M0) :
//   • L'optimiseur agit au NIVEAU GRAPHE, en AMONT de l'émission (emitDagWasm reste une
//     émission pure du dag fourni ; binaryen O3 reste OBLIGATOIRE en aval). Il ne touche
//     JAMAIS le chemin de serve immédiat de l'éditeur (interp sur dag-O0) : il vit dans
//     compileDagWasm/compileDagWasmPack (worker/node), derrière leur gate.
//   • LA LOI (§7.1) : bit-identique à la sémantique de référence = interp(dag-O0). La gate
//     de compile compare interp(dag-O0) au wasm(dag-opt) — UNE comparaison couvre
//     optimiseur ET émetteur ; échec ⇒ retry O0 (fallback servi + optDiag, jamais bloquer).
//   • CHARTE D'UNE RÈGLE (obligations de preuve, détaillées au design doc) : bit-exacte en
//     IEEE-754 f64 sur TOUTES les entrées, chemins na (NaN canonique), ±0 et ±Inf compris ;
//     la ré-association flottante est INTERDITE (§7.2) ; chaque règle porte `why` (l'argument
//     IEEE écrit). Contre-exemples canoniques REJETÉS : x+0→x (−0+0=+0), 0−x→neg(x)
//     (0−0=+0 ≠ −0), select(c,x,x)→x (c na ⇒ na, pas x), x−x→0 (na/±Inf ⇒ na).
//   • REBUILD hash-consé : une passe reconstruit le graphe en ordre topologique via la MÊME
//     clé structurelle que le lowering (nodeKey, source unique) — le CSE en cascade des
//     réécritures est gratuit ; `input` n'est JAMAIS consé (identité de réglage UI).
//   • RENUMÉROTATION MONOTONE (invariant ABI) : l'ordre relatif des nœuds survivants est
//     préservé ⇒ l'ordre des `input` (donc les cells du bloc de params WASM) est stable.
//   • GARDE ABI KNOBS (M0) : une passe qui éliminerait un nœud `input` du dag d'entrée est
//     ÉCARTÉE (identité + failed) — le schéma de params (manifeste/UI) reste celui du O0.
//     À lever seulement avec un versionnement de schéma explicite (design doc §5).
//   • TERMINAISON : passes répétées jusqu'au point fixe (zéro hit ET zéro changement
//     structurel), bornées par maxPasses (défaut 8) — total, déterministe, jamais un throw.
//   • IDENTITÉ STRICTE : zéro changement ⇒ le dag d'ORIGINE est rendu PAR RÉFÉRENCE
//     (changed:false) — le caller saute toute la plomberie (traductions, réécriture meta),
//     et les octets émis sont STRICTEMENT ceux d'aujourd'hui (M0 : T1_RULES vide ⇒ no-op).
//
// L'optimiseur ne transporte ni ne sérialise RIEN : la présentation, le manifeste et le
// schéma de params dérivent TOUJOURS du dag-O0 chez les callers (writer/verify/service) —
// seuls les OCTETS du module viennent du dag optimisé (« pas d'IR livré », §2.4).

import type { Dag, DagNode, DagOp, NaClass, SinkSpec } from './dag.ts';
import { nodeKey, planMemory, sweepDag, foldPureOp } from './dag.ts';
import { validateDagShape } from './dag-validate.ts';
import { MAX_NODES, N_ACTIVE_MAX } from './limits.ts';
import type { Kind } from './kinds.ts';
// Q3 (P1.3) : le fold det-const EXÉCUTE la libm AS embarquée à la compilation — les MÊMES
// routines épinglées que l'interp (interp.ts MATH1/MATH2) et que les imports det_* du wasm
// (wasm.ts IMPORT1/pow/atan2). JAMAIS Math.* hôte : libm différente = bits différents = illégal.
import { detLog, detPow, detExp, detSin, detCos, detTan, detAtan, detAtan2 } from '../../indicators/lib/det-math.ts';

// ── API des règles ──────────────────────────────────────────────────────────

/** Vue d'un nœud offert à la réécriture : `node` = le nœud d'ORIGINE (op/naClass/kind/
 * positions), `deps`/`paramDeps` = ses dépendances DÉJÀ traduites en ids du NOUVEAU graphe
 * (lisibles via `b.nodeAt`). */
export interface RewriteView {
  readonly node: DagNode;
  readonly deps: readonly number[];
  readonly paramDeps: readonly number[];
}

/** Constructeur du nouveau graphe mis à disposition d'une règle : lire (`nodeAt`) et bâtir
 * (`node`/`cst`, hash-consés). Une règle retourne l'id (nouveau monde) qui REMPLACE le
 * nœud courant — un alias (`deps[i]`) ou un sous-graphe qu'elle vient de construire. */
export interface Rebuilder {
  nodeAt(id: number): DagNode;
  node(o: DagOp, deps: number[], paramDeps: number[], naClass: NaClass, at: { from: number; to: number }, kind?: Kind): number;
  cst(v: number, at: { from: number; to: number }): number;
}

export interface RewriteRule {
  readonly name: string;
  /** l'argument IEEE écrit (obligation de preuve — na/−0/±Inf) ; revue 2-CLEAN par règle. */
  readonly why: string;
  /** null = pas de match. Un id retourné DOIT exister dans le nouveau graphe. */
  rewrite(v: RewriteView, b: Rebuilder): number | null;
}

// ── table de production T1 (M1) ─────────────────────────────────────────────
// Chaque règle satisfait la charte (design doc §3) : bit-exacte IEEE-754 sur TOUT le
// domaine RUNNABLE (na/±0/±Inf/subnormaux/near-overflow — zone N du corpus de gate),
// déterministe, jamais un input touché. Écartées avec motif (§6) : x−0/x+(−0) (sûres
// mais fréquence nulle — cost/benefit), x+x→2·x (+1 nœud const, témoin de moteur
// seulement), 0−x/x+0/select(c,x,x)/x−x (UNSOUND — contre-exemples §3).

/** x·1 → x, 1·x → x. IEEE-754 : la multiplication par 1.0 rend x EXACTEMENT (finis,
 * ±0 [−0·1 = −0], ±Inf, subnormaux) ; x = NaN ⇒ NaN des deux côtés, canonicalisé pareil
 * aux frontières observables (canonStore interp / canonAt sinks wasm). Element-wise ⇒
 * période-indépendante (charte #5 : exempte). */
const RULE_MUL_ONE: RewriteRule = {
  name: 'mul-one',
  why: 'IEEE-754 : x×1 = x exactement pour tout x (±0/±Inf/subnormaux ; NaN→NaN canonicalisé pareil).',
  rewrite(v, b) {
    if (v.node.o.op !== 'bin' || v.node.o.o !== '*') return null;
    const l = b.nodeAt(v.deps[0]), r = b.nodeAt(v.deps[1]);
    // ORTHOGONALITÉ M4 (Q4) : le tout-const appartient au miroir const-fold (pli complet)
    if (l.o.op === 'const' && r.o.op === 'const') return null;
    if (r.o.op === 'const' && r.o.v === 1) return v.deps[0];
    if (l.o.op === 'const' && l.o.v === 1) return v.deps[1];
    return null;
  },
};

/** x÷1 → x (JAMAIS 1÷x). IEEE-754 : la division par 1.0 rend x EXACTEMENT (mêmes cas
 * que ×1, dont −0/1 = −0). Element-wise ⇒ période-indépendante. */
const RULE_DIV_ONE: RewriteRule = {
  name: 'div-one',
  why: 'IEEE-754 : x÷1 = x exactement pour tout x (−0÷1 = −0 ; NaN→NaN canonicalisé pareil).',
  rewrite(v, b) {
    if (v.node.o.op !== 'bin' || v.node.o.o !== '/') return null;
    // ORTHOGONALITÉ M4 (Q4) : le tout-const appartient au miroir const-fold
    if (b.nodeAt(v.deps[0]).o.op === 'const') return null;
    const r = b.nodeAt(v.deps[1]);
    return r.o.op === 'const' && r.o.v === 1 ? v.deps[0] : null;
  },
};

/** −(−x) → x. La négation IEEE est un FLIP DU BIT DE SIGNE (pas une opération
 * arithmétique arrondie) : involutive sur tout motif binaire, ±0/±Inf/NaN compris —
 * et les frontières observables canonicalisent tout NaN au même motif. Interp : les
 * colonnes de CHAQUE nœud passent canonStore ⇒ neg(neg(NaN-canon)) ≡ NaN-canon ≡ x.
 * Element-wise ⇒ période-indépendante. */
const RULE_NEG_NEG: RewriteRule = {
  name: 'neg-neg',
  why: 'IEEE-754 : neg = flip du bit de signe, involutif (±0/±Inf ; NaN canonicalisé aux frontières).',
  rewrite(v, b) {
    if (v.node.o.op !== 'neg') return null;
    const d = b.nodeAt(v.deps[0]);
    return d.o.op === 'neg' ? d.deps[0] : null;
  },
};

/** sma(x, p) → sum(x, p) ÷ p — l'UNIFICATION D'ÉTAT KERNEL (design §6 M1) : normalise
 * sma vers le primitif sum ⇒ un sma et un sum de mêmes (x, p) partagent UN SEUL ring
 * n+3 (CSE en cascade), et la forme normale sert T2. Gratuit côté produit : le dag-opt
 * n'est JAMAIS interprété (émission wasm seule, M0 §1) et le wasm émet DÉJÀ sma comme
 * k_slide+div (mêmes kernels, gate I7 verte par construction).
 *
 * BYTE-EXACTITUDE (oracle interp, LA loi) : kSma = kRolling(mean) stocke S/period aux
 * MÊMES barres où kSum stocke S (mêmes anchored/finite) ; le nœud ÷ calcule S/p, la
 * MÊME opération f64 sur le MÊME S — warmup : na/p = na ; overflow : ±Inf/p = ±Inf.
 *
 * GARDE DE DOMAINE (soundness wasm runtime) : p doit être un CONST (checkLen-validé
 * entier ≥ 1) ou un input à lo ≥ 1 ET hi DÉCLARÉ — sinon le clamp période du kernel
 * ([1, bound], clampPF) et le clamp valeur du nœud input (lo/hi seuls, pValF)
 * divergent : setParams(0) donnerait sma-période-1 vs division-par-0. Sur le domaine
 * gardé (v ∈ [lo, hi] ⊆ [1, bound]), les deux clamps coïncident.
 *
 * POST-P2.5 (revue P3-B F4) : un knob de LONGUEUR sans hi déclaré porte désormais la
 * borne IMPLICITE (limits.implicitLenHi) — valeur et période clampent au même point,
 * l'ancienne raison « période-plafonnée-nMax vs valeur libre » ne tient plus. Le garde
 * reste VOLONTAIREMENT déclaré-seul : (a) sous-optimisation = toujours saine ; (b) le
 * motif lo-absent (setParams(0)) reste nécessaire de toute façon ; (c) étendre la règle
 * aux implicites = décision d'optimiseur byte-changeante à part entière (preuve dédiée,
 * golden, revue) — consignée pour une future vague T1, PAS un oubli.
 *
 * Règle KERNEL ⇒ charte #5 : preuve dédiée à période max réelle dans la suite
 * (au-delà du plafond de sweep §2.3). */
const RULE_SMA_TO_SUM: RewriteRule = {
  name: 'sma-to-sum',
  why: 'kSma ≡ kSum puis ÷p (même récurrence kRolling, même S, même division f64) ; domaine gardé const|input(lo≥1,hi) où clamp-période ≡ clamp-valeur.',
  rewrite(v, b) {
    if (v.node.o.op !== 'kernel' || v.node.o.id !== 'sma') return null;
    if (v.paramDeps.length !== 1) return null;
    const p = b.nodeAt(v.paramDeps[0]);
    const domainOk =
      p.o.op === 'const' ||
      (p.o.op === 'input' && p.o.lo !== undefined && p.o.lo >= 1 && p.o.hi !== undefined);
    if (!domainOk) return null;
    const at = { from: v.node.from, to: v.node.to };
    const sum = b.node({ op: 'kernel', id: 'sum', field: null }, [...v.deps], [...v.paramDeps], 'warmup', at);
    return b.node({ op: 'bin', o: '/' }, [sum, v.paramDeps[0]], [], 'propagate', at, v.node.kind);
  },
};

/** Q3 (P1.3) — fold det-const : `math:fn(const…)` → const, en EXÉCUTANT la libm AS
 * embarquée à la compilation. Familles : 1-arg log/exp/sin/cos/tan/atan (IMPORT1 wasm),
 * 2-args pow/atan2. Les natifs abs/floor/ceil/sqrt/round et la chaîne A8 min/max ne sont
 * PAS pliés ici (miroir const-fold général = Q4/P2.2).
 *
 * BYTE-PREUVE (loi 4) : la libm AS est PURE et cross-machine déterministe — même fonction,
 * même argument ⇒ mêmes 64 bits, que l'évaluation ait lieu à la compilation, au reset ou
 * par barre ; l'émission reste une fonction pure du script, et DETMATH_ID (bumpé avec ce
 * fold — décision owner) porte la provenance dans la clé de cache canonique L2 (un
 * artefact pré-fold ne peut pas se re-servir en silence). La gate I7 le re-prouve à
 * CHAQUE compile (interp O0 évalue la MÊME libm par barre) ; l'oracle 663 (SORTIES)
 * reste vert par construction.
 *
 * GARDE na MIROIR : les deux moteurs gardent l'appel det — interp `x!==x ? NaN : f(x)`,
 * wasm `f64.ne(x,x) ? NAN : det_fn(x)` (det ne voit JAMAIS na) — le fold la reproduit :
 * const NaN ⇒ cst(NaN) canonique sans appeler la libm. Résultats spéciaux BAKÉS tels
 * quels : log(-1)=NaN-de-LA-libm (motif canonicalisé aux frontières observables comme au
 * runtime), log(±0)=−Inf, exp(710)=+Inf, pow(0,0)=1, pow(−0,3)=−0 et atan2(−0,·)=±0/±π
 * signés — nodeKey distingue EXPLICITEMENT 'nan' et '-0' (dag.ts) : aucune fusion CSE
 * ±0 possible. Element-wise ⇒ période-indépendante (charte #5 : exempte). */
const DET_FOLD1: Record<string, (x: number) => number> = { log: detLog, exp: detExp, sin: detSin, cos: detCos, tan: detTan, atan: detAtan };
const DET_FOLD2: Record<string, (x: number, y: number) => number> = { pow: detPow, atan2: detAtan2 };
// anti-prototype (même classe que MATH1/MATH2 interp) : un dag forgé fn:'constructor'
// ne doit pas matcher `in` par héritage — prototype null, le pli ne mord que sa famille
Object.setPrototypeOf(DET_FOLD1, null);
Object.setPrototypeOf(DET_FOLD2, null);
const RULE_DET_CONST_FOLD: RewriteRule = {
  name: 'det-const-fold',
  why: 'loi 4 : libm AS embarquée pure et cross-machine déterministe — mêmes 64 bits compile-time ou runtime ; garde na miroir reproduite (det ne voit jamais na) ; nan/−0 distingués par nodeKey.',
  rewrite(v, b) {
    if (v.node.o.op !== 'math') return null;
    const fn = v.node.o.fn;
    const one = fn in DET_FOLD1; // patron interp (MATH1/MATH2 : `in`, jamais l'indexation nue)
    if (!one && !(fn in DET_FOLD2)) return null;
    const a = b.nodeAt(v.deps[0]);
    if (a.o.op !== 'const') return null;
    const at = { from: v.node.from, to: v.node.to };
    const x = a.o.v;
    if (one) {
      return b.node({ op: 'const', v: x !== x ? NaN : DET_FOLD1[fn](x) }, [], [], 'pure', at, v.node.kind);
    }
    const c2 = b.nodeAt(v.deps[1]);
    if (c2.o.op !== 'const') return null;
    const y = c2.o.v;
    return b.node({ op: 'const', v: x !== x || y !== y ? NaN : DET_FOLD2[fn](x, y) }, [], [], 'pure', at, v.node.kind);
  },
};

// ── batch T1 #1 (Q4 / P2.2) ─────────────────────────────────────────────────

/** Miroir du pli const du LOWERING (Q4/P2.2 — enabler) : les cascades de règles créent
 * des consts (det-const-fold, div-pow2…) à côté d'opérandes const EXISTANTS que le
 * lowering avait déjà dépassés — sans miroir, ces résidus `bin(const,const)` restent
 * non pliés. SOURCE UNIQUE : foldPureOp (dag.ts) — mêmes ops f64 IEEE que le lowering
 * ET que les moteurs (JS + − × ÷ ≡ f64.add/sub/mul/div ; `%` ≡ l'import fmod runtime
 * `(x,y)=>x%y` ; cmp na⇒na puis trichotomie réelle ±0 comprise ; not na⇒na, −0===0 ⇒
 * not(−0)=1 ; and/or à opérande na = PAS plié, Kleene conservatif ≡ lowering).
 * Element-wise ⇒ période-indépendante (charte #5 : exempte). */
const RULE_CONST_FOLD_MIRROR: RewriteRule = {
  name: 'const-fold-mirror',
  why: 'source unique foldPureOp (lowering) : mêmes ops f64 IEEE que les 3 moteurs ; cmp na⇒na ; and/or-na conservés (Kleene) ; not(−0)=1 ; résultats NaN/−0 distingués par nodeKey.',
  rewrite(v, b) {
    const o = v.node.o;
    const at = { from: v.node.from, to: v.node.to };
    if (o.op === 'not') {
      const a = b.nodeAt(v.deps[0]);
      if (a.o.op !== 'const') return null;
      const f = foldPureOp('not', a.o.v);
      return f === null ? null : b.node({ op: 'const', v: f }, [], [], 'pure', at, v.node.kind);
    }
    if (o.op !== 'bin' && o.op !== 'cmp' && o.op !== 'logic') return null;
    const a = b.nodeAt(v.deps[0]), c = b.nodeAt(v.deps[1]);
    if (a.o.op !== 'const' || c.o.op !== 'const') return null;
    const f = foldPureOp(o.o, a.o.v, c.o.v);
    return f === null ? null : b.node({ op: 'const', v: f }, [], [], 'pure', at, v.node.kind);
  },
};

/** x ÷ ±2^k → x · ±2^∓k (Q4/P2.2). ±2^k et ±2^∓k (|k| ≤ 1022 : c ET 1/c normaux) sont
 * EXACTEMENT représentables ⇒ x/c et x·(1/c) arrondissent LE MÊME réel une seule fois ⇒
 * bits identiques pour TOUT x : finis (mantisse inchangée, exposant décalé), résultats
 * subnormaux (même arrondi d'underflow), ±0 (signe préservé), ±Inf, NaN (propagation
 * quiète, canonicalisée aux frontières). hlc3 (÷3) exclu à jamais : 1/3 inexact (double
 * arrondi). Ni binaryen (div→mul gaté derrière fastMath, épinglé false) ni V8 ne le
 * font. Gain : div 8.7 → mul 1.5 cu. Element-wise ⇒ période-indépendante. */
const RULE_DIV_POW2: RewriteRule = {
  name: 'div-pow2',
  why: '±2^k exacts (|k|≤1022, c et 1/c normaux) ⇒ un seul et même arrondi : bits identiques ∀x (subnormaux, ±0, ±Inf, NaN canonicalisé) ; 1/3 inexact ⇒ hlc3 exclu.',
  rewrite(v, b) {
    if (v.node.o.op !== 'bin' || v.node.o.o !== '/') return null;
    // ORTHOGONALITÉ M4 : dividende const ⇒ miroir const-fold ; diviseur +1 ⇒ div-one
    if (b.nodeAt(v.deps[0]).o.op === 'const') return null;
    const d = b.nodeAt(v.deps[1]);
    if (d.o.op !== 'const') return null;
    const c = d.o.v;
    if (c === 1) return null;
    // ±2^k par les BITS : mantisse nulle, exposant normal e ∈ [1, 2046] ; k = e−1023 ;
    // |k| ≤ 1022 ⇒ 1/c d'exposant 2046−e+... reste normal (e=1 → recip 2045 ; e=2045 → 1)
    const f = new Float64Array([c]);
    const bits = new BigUint64Array(f.buffer)[0];
    const mant = bits & 0xfffffffffffffn;
    const e = Number((bits >> 52n) & 0x7ffn);
    if (mant !== 0n || e < 1 || e > 2046) return null;
    const k = e - 1023;
    if (k < -1022 || k > 1022) return null;
    const at = { from: v.node.from, to: v.node.to };
    const recip = b.node({ op: 'const', v: 1 / c }, [], [], 'pure', at);
    return b.node({ op: 'bin', o: '*' }, [v.deps[0], recip], [], 'propagate', at, v.node.kind);
  },
};

/** not(cmp(a,b,op)) → cmp(a,b,¬op) (Q4/P2.2). Légal PAR la sémantique 3-valuée : cmp et
 * not sont tous deux na-PROPAGATEURS — le piège IEEE classique (¬(a<b) ≠ a≥b sous NaN)
 * disparaît : na ⇒ na des DEUX côtés ; sur réels, trichotomie exacte ±0 comprise
 * (0==−0 vrai, ordres cohérents). Gain : 7.9 cu par not. Element-wise ⇒ exempte #5. */
const NOT_OF: Record<string, '<' | '<=' | '>' | '>=' | '==' | '!='> = { '<': '>=', '<=': '>', '>': '<=', '>=': '<', '==': '!=', '!=': '==' };
Object.setPrototypeOf(NOT_OF, null);
const RULE_NOT_CMP: RewriteRule = {
  name: 'not-cmp',
  why: 'sémantique 3-valuée : cmp ET not na-propagateurs (na⇒na des deux côtés — le piège NaN de ¬(a<b)≠a≥b n\'existe pas ici) ; trichotomie réelle ±0 comprise sinon.',
  rewrite(v, b) {
    if (v.node.o.op !== 'not') return null;
    const d = b.nodeAt(v.deps[0]);
    if (d.o.op !== 'cmp') return null;
    const at = { from: v.node.from, to: v.node.to };
    return b.node({ op: 'cmp', o: NOT_OF[d.o.o] }, [...d.deps], [], 'propagate', at, v.node.kind);
  },
};

/** Domaine BOOLÉEN prouvé : x ∈ {0, 1, na} ⇔ x est la sortie d'un cmp/logic/not/cross
 * (obligatoire — contre-exemples hors domaine : not(not(5)) = 1 ≠ 5 ; and(0.5,0.5) = 1
 * ≠ 0.5). Le select N'EST PAS dans le domaine (ses bras sont libres). */
const BOOL_OPS = new Set(['cmp', 'logic', 'not', 'cross']);

/** not(not(x)) → x SOUS preuve de domaine booléen (Q4/P2.2) : sur {0,1,na}, not est
 * involutif (0↔1, na⇒na — na-propagateur). Couvre les chaînes logiques que not-cmp ne
 * réduit pas (not(not(cross))…) ; not(not(cmp)) collapse déjà via not-cmp ×2 + CSE. */
const RULE_NOT_NOT_BOOL: RewriteRule = {
  name: 'not-not-bool',
  why: 'involution de not sur le domaine booléen PROUVÉ {0,1,na} (sortie cmp/logic/not/cross) ; hors domaine : not(not(5))=1≠5 — d\'où la garde.',
  rewrite(v, b) {
    if (v.node.o.op !== 'not') return null;
    const d = b.nodeAt(v.deps[0]);
    if (d.o.op !== 'not') return null;
    const x = b.nodeAt(d.deps[0]);
    return BOOL_OPS.has(x.o.op) ? d.deps[0] : null;
  },
};

/** select(b, 1, 0) → b SOUS preuve de domaine booléen (Q4/P2.2) : b=1 ⇒ bras 1 = b ;
 * b=0 ⇒ bras 0 = b ; b=na ⇒ na (select est na-STRICT sur sa condition) = b. Les bras
 * sont exigés +1 et +0 par BITS (Object.is) : un −0 au bras faux romprait le signe
 * (select(0,1,−0) = −0 ≠ b=0). Gain : 4.1 cu par select (idiome Pine `cond ? 1 : 0`). */
const RULE_SELECT_B10: RewriteRule = {
  name: 'select-b10',
  why: 'sur domaine booléen prouvé : b∈{0,1,na}, select(b,1,0) reproduit b exactement (na-strict ⇒ na=b) ; bras +1/+0 par BITS (Object.is — −0 exclu).',
  rewrite(v, b) {
    if (v.node.o.op !== 'select') return null;
    const cond = b.nodeAt(v.deps[0]);
    if (!BOOL_OPS.has(cond.o.op)) return null;
    const a1 = b.nodeAt(v.deps[1]), a0 = b.nodeAt(v.deps[2]);
    if (a1.o.op !== 'const' || !Object.is(a1.o.v, 1)) return null;
    if (a0.o.op !== 'const' || !Object.is(a0.o.v, 0)) return null;
    return v.deps[0];
  },
};

/** Table de production T1 (M1+Q3+Q4) : peepholes element-wise + unification d'état
 * kernel + fold det-const + batch #1 (miroir const, div-pow2, not-cmp, involutions
 * booléennes). Ordre = première-qui-matche PAR NŒUD : const-fold-mirror AVANT div-pow2
 * (le pli complet const/const prime sur la réécriture) ; div-one AVANT div-pow2 (x/1
 * sort en alias direct sans const 1.0 résiduel). Activer une règle change les octets
 * émis des programmes qui matchent — l'invalidation de cache passe par la clé canonique
 * L2 (FLUXC_VERSION pour l'émetteur, DETMATH_ID pour le fold det-const — décision
 * owner : FLUXC_VERSION reste '1' intra-v1, changements tracés aux goldens). */
export const T1_RULES: readonly RewriteRule[] = [
  RULE_MUL_ONE, RULE_DIV_ONE, RULE_NEG_NEG, RULE_SMA_TO_SUM, RULE_DET_CONST_FOLD,
  RULE_CONST_FOLD_MIRROR, RULE_DIV_POW2, RULE_NOT_CMP, RULE_NOT_NOT_BOOL, RULE_SELECT_B10,
];

// ── résultat ────────────────────────────────────────────────────────────────

export interface OptStats {
  passes: number;
  hits: Record<string, number>;
  nodesBefore: number;
  nodesAfter: number;
  /** présent ⇒ l'optimiseur s'est ÉCARTÉ (identité rendue) : panne de règle, post-shape
   * invalide, ou garde ABI knobs — le caller le remonte en optDiag (jamais un throw). */
  failed?: string;
}

export interface OptResult {
  dag: Dag;
  /** id du dag d'ENTRÉE → id du dag optimisé ; ABSENT = nœud éliminé (mort). Identité
   * (i→i) quand changed:false. */
  remap: ReadonlyMap<number, number>;
  changed: boolean;
  stats: OptStats;
}

// ── moteur ──────────────────────────────────────────────────────────────────

class Rebuild implements Rebuilder {
  readonly nodes: DagNode[] = [];
  private readonly cse = new Map<string, number>();

  nodeAt(id: number): DagNode {
    return this.nodes[id];
  }

  node(o: DagOp, deps: number[], paramDeps: number[], naClass: NaClass, at: { from: number; to: number }, kind?: Kind): number {
    const cseable = o.op !== 'input'; // identité de réglage UI — jamais fusionné (dag.ts)
    const key = nodeKey(o, deps, paramDeps);
    if (cseable) {
      const hit = this.cse.get(key);
      if (hit !== undefined) return hit;
    }
    // plafond de CONSTRUCTION (même filet que Lower.node, §3.2.7) : une règle constructrice
    // pathologique (croissance exponentielle par passe) doit échouer en identité+failed
    // via le catch d'optimizeDag — JAMAIS un OOM pendant le rebuild (le check final
    // validateDagShape arriverait trop tard)
    if (this.nodes.length >= MAX_NODES * 64) throw new RangeError('budget de rebuild (§3.2.7)');
    const id = this.nodes.length;
    this.nodes.push({ id, o, deps, paramDeps, naClass, kind, from: at.from, to: at.to });
    if (cseable) this.cse.set(key, id);
    return id;
  }

  cst(v: number, at: { from: number; to: number }): number {
    return this.node({ op: 'const', v }, [], [], 'pure', at);
  }
}

interface PassOut {
  nodes: DagNode[];
  sinks: SinkSpec[];
  map: Map<number, number>;
  /** hits de règles + compaction structurelle (CSE en cascade) — zéro des deux = point fixe. */
  changed: boolean;
}

function runPass(nodes: readonly DagNode[], sinks: readonly SinkSpec[], rules: readonly RewriteRule[], hits: Record<string, number>): PassOut {
  const b = new Rebuild();
  const map = new Map<number, number>();
  let ruleHits = 0;
  for (const n of nodes) {
    const deps = n.deps.map((d) => map.get(d) as number);
    const paramDeps = n.paramDeps.map((d) => map.get(d) as number);
    let out: number | null = null;
    const view: RewriteView = { node: n, deps, paramDeps };
    for (const rule of rules) {
      const r = rule.rewrite(view, b); // première-qui-matche (ordre de table, déterministe)
      if (r === null) continue;
      if (!Number.isInteger(r) || r < 0 || r >= b.nodes.length) {
        throw new Error(`règle ${rule.name} : id ${r} hors du graphe en construction`);
      }
      out = r;
      ruleHits++;
      hits[rule.name] = (hits[rule.name] ?? 0) + 1;
      break;
    }
    map.set(n.id, out ?? b.node(n.o, deps, paramDeps, n.naClass, { from: n.from, to: n.to }, n.kind));
  }
  const newSinks = sinks.map((k) => ({ ...k, deps: k.deps.map((d) => map.get(d) as number) }));
  let structChanged = b.nodes.length !== nodes.length;
  if (!structChanged) for (const [o, nw] of map) if (o !== nw) { structChanged = true; break; }
  return { nodes: b.nodes, sinks: newSinks, map, changed: ruleHits > 0 || structChanged };
}

function compose(total: Map<number, number> | null, next: ReadonlyMap<number, number>): Map<number, number> {
  if (total === null) return new Map(next);
  const out = new Map<number, number>();
  for (const [o, mid] of total) {
    const n = next.get(mid);
    if (n !== undefined) out.set(o, n);
  }
  return out;
}

/** M3b-2 (design §9.3) : ordonnancement glouton par LIBÉRATION — parmi les nœuds PRÊTS
 * (toutes lectures émises), émettre celui qui libère le plus de slots A13 (ses deps dont
 * il est le dernier utilisateur restant, hors vivant-en-sortie), tie-break id d'origine
 * CROISSANT (I-M3-4 : déterminisme total). Never-worse STRICT (I-M3-3) : si le pic simulé
 * ne baisse pas, null (l'original gagne — zéro churn d'octets). Les sinks ne sont JAMAIS
 * réordonnés (leur ordre = ABI des colonnes) ; l'ordre relatif des `input` entre eux est
 * PRÉSERVÉ (invariant load-bearing de sweepDag : les cells du bloc de params WASM suivent
 * l'ordre des inputs — resolveDag énumère par id croissant). Topologie par construction ;
 * O((n+e)·log n). Rend le dag renuméroté dense + remap TOTAL ancien→nouveau, ou null. */
function orderForLiveness(nodes: readonly DagNode[], sinks: readonly SinkSpec[]): { nodes: DagNode[]; sinks: SinkSpec[]; remap: Map<number, number> } | null {
  const n = nodes.length;
  if (n <= 2) return null;
  const users: Array<Set<number>> = Array.from({ length: n }, () => new Set());
  const depsDistinct: number[][] = new Array(n);
  for (const nd of nodes) {
    const ds = [...new Set([...nd.deps, ...nd.paramDeps])];
    depsDistinct[nd.id] = ds;
    for (const d of ds) users[d].add(nd.id);
  }
  const sinkLive = new Uint8Array(n);
  for (const k of sinks) for (const d of k.deps) sinkLive[d] = 1;
  // libérations initiales : d n'a qu'UN utilisateur ⇒ cet utilisateur libère d en s'émettant
  const releasedNow = new Int32Array(n);
  for (let d = 0; d < n; d++) {
    if (!sinkLive[d] && users[d].size === 1) releasedNow[users[d].values().next().value as number]++;
  }
  const pending = new Int32Array(n);
  for (let i = 0; i < n; i++) pending[i] = depsDistinct[i].length;
  // stabilité intra-inputs : un input n'est éligible qu'après l'input d'id inférieur le
  // plus proche (les inputs n'ont AUCUNE dep ⇒ released≡0 : zéro distorsion du glouton)
  const inputOrder: number[] = [];
  const inputRank = new Int32Array(n).fill(-1);
  for (const nd of nodes) if (nd.o.op === 'input') { inputRank[nd.id] = inputOrder.length; inputOrder.push(nd.id); }
  // tas max lazy (released desc, id asc) — les entrées périmées sont sautées à la pop
  const heap: Array<{ r: number; id: number }> = [];
  const ahead = (a: { r: number; id: number }, b: { r: number; id: number }) => (a.r !== b.r ? a.r > b.r : a.id < b.id);
  const push = (r: number, id: number) => {
    heap.push({ r, id });
    let i = heap.length - 1;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (ahead(heap[i] as { r: number; id: number }, heap[par] as { r: number; id: number })) { const t = heap[i] as { r: number; id: number }; heap[i] = heap[par] as { r: number; id: number }; heap[par] = t; i = par; } else break;
    }
  };
  const pop = (): { r: number; id: number } | undefined => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length && last) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, rr = l + 1;
        let b = i;
        if (l < heap.length && ahead(heap[l] as { r: number; id: number }, heap[b] as { r: number; id: number })) b = l;
        if (rr < heap.length && ahead(heap[rr] as { r: number; id: number }, heap[b] as { r: number; id: number })) b = rr;
        if (b === i) break;
        const t = heap[i] as { r: number; id: number }; heap[i] = heap[b] as { r: number; id: number }; heap[b] = t; i = b;
      }
    }
    return top;
  };
  const emitted = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (pending[i] === 0) push(releasedNow[i], i);
  const pi: number[] = [];
  let guard = 0;
  while (pi.length < n) {
    if (++guard > 4 * n + heap.length + 8) return null; // belt : jamais une boucle folle (dag forgé)
    const e = pop();
    if (!e) return null; // belt : dag non-topologique forgé — l'appelant garde l'original
    if (emitted[e.id] || e.r !== releasedNow[e.id]) continue; // périmée
    const rk = inputRank[e.id];
    if (rk > 0 && !emitted[inputOrder[rk - 1] as number]) continue; // input hors ordre : re-poussé à l'émission du précédent
    emitted[e.id] = 1;
    pi.push(e.id);
    if (rk >= 0 && rk + 1 < inputOrder.length) {
      const nx = inputOrder[rk + 1] as number;
      if (!emitted[nx] && pending[nx] === 0) push(releasedNow[nx], nx);
    }
    for (const d of depsDistinct[e.id] as number[]) {
      (users[d] as Set<number>).delete(e.id);
      if (!sinkLive[d] && (users[d] as Set<number>).size === 1) {
        const u = (users[d] as Set<number>).values().next().value as number;
        if (!emitted[u]) { releasedNow[u]++; if (pending[u] === 0) push(releasedNow[u], u); }
      }
    }
    for (const c of users[e.id] as Set<number>) {
      pending[c]--;
      if (pending[c] === 0) push(releasedNow[c], c);
    }
  }
  let ident = true;
  for (let k = 0; k < n; k++) if (pi[k] !== k) { ident = false; break; }
  if (ident) return null;
  const newId = new Int32Array(n);
  for (let k = 0; k < n; k++) newId[pi[k] as number] = k;
  const nodes2: DagNode[] = pi.map((old, k) => ({
    ...(nodes[old] as DagNode),
    id: k,
    deps: (nodes[old] as DagNode).deps.map((d) => newId[d] as number),
    paramDeps: (nodes[old] as DagNode).paramDeps.map((d) => newId[d] as number),
  }));
  const sinks2: SinkSpec[] = sinks.map((k) => ({ ...k, deps: k.deps.map((d) => newId[d] as number) }));
  if (planMemory(nodes2, sinks2).valueSlots >= planMemory(nodes, sinks).valueSlots) return null; // I-M3-3 strict
  const remap = new Map<number, number>();
  for (let i = 0; i < n; i++) remap.set(i, newId[i] as number);
  return { nodes: nodes2, sinks: sinks2, remap };
}

/** Optimise un DAG (passes de réécriture → point fixe borné → DCE → re-plan A13). TOTAL :
 * jamais un throw — toute panne rend l'IDENTITÉ avec `stats.failed` (le caller sert O0).
 * Pur et déterministe : fonction de (dag, rules, maxPasses) seule. */
export function optimizeDag(dag: Dag, opts?: { rules?: readonly RewriteRule[]; maxPasses?: number; nMax?: number; maxNodes?: number }): OptResult {
  // garde de TOTALITÉ (finding pass-B HIGH) : l'API est exportée — un dag null-ish forgé
  // déréférençait dag.nodes dans identity() (fast-path ET catch) ⇒ throw à l'appelant,
  // en contradiction avec le contrat F1. Après cette garde, identity() est totale.
  const forged = dag as unknown as { nodes?: unknown; sinks?: unknown } | null | undefined;
  if (!forged || !Array.isArray(forged.nodes) || !Array.isArray(forged.sinks)) {
    return {
      dag,
      remap: new Map(),
      changed: false,
      stats: { passes: 0, hits: {}, nodesBefore: 0, nodesAfter: 0, failed: 'dag forgé : structure racine malformée (garde de totalité)' },
    };
  }
  const rules = opts?.rules ?? T1_RULES;
  const maxPasses = opts?.maxPasses ?? 8;
  const identity = (passes: number, failed?: string): OptResult => {
    const remap = new Map<number, number>();
    for (const n of dag.nodes) remap.set(n.id, n.id);
    return {
      dag,
      remap,
      changed: false,
      stats: { passes, hits: {}, nodesBefore: dag.nodes.length, nodesAfter: dag.nodes.length, ...(failed !== undefined ? { failed } : {}) },
    };
  };
  if (rules.length === 0) return identity(0); // M0 : table vide ⇒ no-op strict
  try {
    let nodes: readonly DagNode[] = dag.nodes;
    let sinks: readonly SinkSpec[] = dag.sinks;
    let total: Map<number, number> | null = null;
    const hits: Record<string, number> = {};
    let passes = 0;
    while (passes < maxPasses) {
      const p = runPass(nodes, sinks, rules, hits);
      passes++;
      if (!p.changed) break; // point fixe : zéro hit ET zéro compaction
      nodes = p.nodes;
      sinks = p.sinks;
      total = compose(total, p.map);
    }
    // M3b-2 (§9.3) : l'ordering s'applique dans les DEUX chemins — zéro hit de règle
    // (le dag d'origine peut quand même réduire son pic) comme post-sweep. Never-worse
    // et identité rendent null ⇒ les chemins retombent sur l'existant à l'identique.
    if (total === null) {
      const ord = orderForLiveness(nodes, sinks);
      if (ord === null) return identity(passes); // ni réécriture ni permutation — dag d'ORIGINE par référence
      hits['~order'] = 1;
      nodes = ord.nodes;
      sinks = ord.sinks;
      total = new Map(ord.remap);
    } else {
      const swept = sweepDag(nodes, sinks);
      total = compose(total, swept.remap);
      nodes = swept.nodes;
      sinks = swept.sinks;
      const ord = orderForLiveness(nodes, sinks);
      if (ord !== null) {
        hits['~order'] = 1;
        nodes = ord.nodes;
        sinks = ord.sinks;
        total = compose(total, ord.remap);
      }
    }
    // garde ABI (M0) : le schéma de knobs du dag d'entrée doit survivre INTÉGRALEMENT et
    // BIJECTIVEMENT — cells du bloc de params, manifeste et UI dérivent de l'ensemble des
    // input, et l'inverse du remap n'est bien défini sur les knobs que si l'image est
    // injective ET input-typée (un alias knob→knob fusionnerait deux réglages distincts).
    // (l'ordering est une bijection input-typée par construction — la garde reste uniforme)
    const inputImages = new Set<number>();
    for (const n of dag.nodes) {
      if (n.o.op !== 'input') continue;
      const img = total.get(n.id);
      if (img === undefined) {
        return identity(passes, `la passe élimine le knob ${n.id} (garde ABI params — design doc §5)`);
      }
      if (nodes[img].o.op !== 'input' || inputImages.has(img)) {
        return identity(passes, `la passe fusionne/retype le knob ${n.id} (garde ABI params — design doc §5)`);
      }
      inputImages.add(img);
    }
    const out: Dag = { nodes: nodes as DagNode[], sinks: sinks as SinkSpec[], memPlan: planMemory(nodes, sinks) };
    // post-shape aux bornes de la CIBLE (finding pass-2 M2b-1) : sans nMax/maxNodes threadés,
    // un délai serveur > 10000 ou un MERGED > 1024 nœuds LÉGITIMES faux-rejetaient la
    // réécriture ⇒ optimiseur désarmé en silence + optDiag spurieux (pack non-scellable).
    // Purement défensif : l'entrée a DÉJÀ passé la garde à la même cible, et aucune règle
    // ne crée de delay ni n'échappe au budget du Rebuild — élargir n'admet rien d'unsafe.
    // maxNodes CLAMPÉ à la seule borne légitime (miroir emitDagWasm — opts = surface forgée).
    const shapeMaxNodes = Math.min(Number.isFinite(opts?.maxNodes as number) ? (opts?.maxNodes as number) : MAX_NODES, N_ACTIVE_MAX * MAX_NODES);
    const shape = validateDagShape(out, opts?.nMax, shapeMaxNodes);
    if (shape) return identity(passes, `post-shape : ${shape}`);
    return {
      dag: out,
      remap: total,
      changed: true,
      stats: { passes, hits, nodesBefore: dag.nodes.length, nodesAfter: out.nodes.length },
    };
  } catch (e) {
    return identity(0, `panne de passe : ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ── CSE INTER-SCRIPTS (§7.1 T2 « la grosse », design §6 M2a) ────────────────
//
// Fusionne N scripts co-actifs OUVERTS en UN DAG global : les sous-expressions
// structurellement identiques (le ema(close,20) partagé…) sont émises UNE fois — même
// clé nodeKey, même moteur Rebuild que les passes ⇒ le CSE croise les scripts gratis,
// et `input` n'est JAMAIS consé (deux input(14) de deux scripts = deux réglages).
// GARANTIE (relation métamorphique M2a, gatée par la suite) : chaque script co-actif
// est BYTE-IDENTIQUE à son exécution solo — pureté : mêmes (op, deps, params) ⇒ même
// trajectoire de valeurs ET d'état, l'assignation partagée est inobservable (§7.3).
// L'ORACLE du merged reste PAR SCRIPT (interp des dags solo vs sa tranche de sinks du
// merged — jamais interp(merged) en prod : pas d'OOM oracle, M2b câblera la gate).
// Les packs `closed` (wasm-only, pas de source⇒pas de DAG) sont EXCLUS par construction.
// Positions from/to du merged : héritées du PREMIER script émetteur (informatif seul —
// le merged n'est jamais diagnostiqué utilisateur).

export interface MergedScript {
  /** tranche [sinkStart, sinkStart+sinkCount) de merged.sinks — l'ordre d'entrée des
   * scripts ET l'ordre local de leurs sinks sont préservés. */
  sinkStart: number;
  sinkCount: number;
  /** id du dag du script → id du dag GLOBAL (traduction des réglages par script). */
  remap: ReadonlyMap<number, number>;
}

/** Fusionne des DAGs de scripts co-actifs (1 ≤ N ≤ N_ACTIVE_MAX, chacun ≤ MAX_NODES —
 * le GLOBAL est borné à N_ACTIVE_MAX×MAX_NODES). TOTAL : {ok:false} propre, jamais un
 * throw. Déterministe : fonction de la SÉQUENCE des dags (l'ordre d'entrée est l'ordre
 * d'émission ; la value-invariance par script sous permutation est gatée par la suite).
 * `nMax` = plafond de la CIBLE (§3.2.7, défaut navigateur) — threadé dans les gardes de
 * forme, sinon un dag SERVEUR légitime (délai > 10000) serait faux-rejeté (finding
 * pass-1 M2a, même leçon que emitDagWasm). */
export function mergeDags(dags: readonly Dag[], nMax?: number): { ok: true; dag: Dag; scripts: MergedScript[] } | { ok: false; error: string } {
  if (!Array.isArray(dags) || dags.length === 0) return { ok: false, error: 'mergeDags : au moins un script' };
  if (dags.length > N_ACTIVE_MAX) return { ok: false, error: `mergeDags : ${dags.length} scripts > N_active (${N_ACTIVE_MAX}, §7.3)` };
  for (let i = 0; i < dags.length; i++) {
    const shape = validateDagShape(dags[i], nMax); // budget PAR-SCRIPT standard (anti-DoS)
    if (shape) return { ok: false, error: `mergeDags : script ${i} — ${shape}` };
  }
  try {
    const b = new Rebuild();
    const sinks: SinkSpec[] = [];
    const preSweep: Array<{ sinkStart: number; sinkCount: number; map: Map<number, number> }> = [];
    for (const dag of dags) {
      const map = new Map<number, number>();
      for (const n of dag.nodes) {
        const deps = n.deps.map((d: number) => map.get(d) as number);
        const paramDeps = n.paramDeps.map((d: number) => map.get(d) as number);
        map.set(n.id, b.node(n.o, deps, paramDeps, n.naClass, { from: n.from, to: n.to }, n.kind));
      }
      const sinkStart = sinks.length;
      for (const k of dag.sinks) sinks.push({ ...k, deps: k.deps.map((d: number) => map.get(d) as number) });
      preSweep.push({ sinkStart, sinkCount: dag.sinks.length, map });
    }
    // borne de SINKS du runtime (finding pass-3 M2b-1) : l'attache (validateMeta) plafonne
    // à MAX_NODES sinks — sans ce rejet TÔT, un set légitime de MAX_NODES+1..N_ACTIVE_MAX×MAX_NODES plots passait
    // la forme puis mourait à l'attache avec un faux « méta forgée ». Message de
    // DÉGRADATION (§7.3) : c'est un budget produit, pas une forge.
    if (sinks.length > MAX_NODES) {
      return { ok: false, error: `mergeDags : ${sinks.length} sinks co-actifs > ${MAX_NODES} (budget d'attache — réduire les plots co-actifs, §7.3)` };
    }
    // [R43] F2 ⇄ [R42] F3 : un budget borne TOUS ses axes CHEZ TOUS ses producteurs — le
    // cap mono-script (dag.ts) borne le nombre ET la Σ des arités, l'attache aval borne la
    // Σ globale en criant « méta forgée » (validateMeta) ; sans ce miroir, un set de
    // scripts INDIVIDUELLEMENT légaux (mesuré : 2 × Σ=1552) traversait puis mourait à
    // l'attache avec un faux diagnostic de FORGERIE — la politique de dégradation §7.3
    // court-circuitée, la classe même de M2b-1 une arité plus loin.
    let sinkCols = 0;
    for (const k of sinks) sinkCols += k.deps.length;
    if (sinkCols > MAX_NODES) {
      return { ok: false, error: `mergeDags : ${sinkCols} colonnes de sortie co-actives (Σ des arités de ${sinks.length} sinks) > ${MAX_NODES} (budget d'attache — réduire les plots co-actifs, §7.3)` };
    }
    // hygiène : un dag d'entrée FORGÉ peut porter des morts — sweep (les dags lowerToDag
    // sont déjà DCE-és : sweep = no-op dessus) ; les remaps par script se composent, et
    // chaque MergedScript est construit en UNE fois avec son remap FINAL (pas de mutation
    // d'un champ readonly — finding qualité pass-1).
    const swept = sweepDag(b.nodes, sinks);
    const scripts: MergedScript[] = preSweep.map((s) => {
      const composed = new Map<number, number>();
      for (const [o, mid] of s.map) {
        const nid = swept.remap.get(mid);
        if (nid !== undefined) composed.set(o, nid);
      }
      return { sinkStart: s.sinkStart, sinkCount: s.sinkCount, remap: composed };
    });
    const merged: Dag = { nodes: swept.nodes, sinks: swept.sinks, memPlan: planMemory(swept.nodes, swept.sinks) };
    const shape = validateDagShape(merged, nMax, N_ACTIVE_MAX * MAX_NODES); // borne GLOBALE élargie
    if (shape) return { ok: false, error: `mergeDags : global — ${shape}` };
    return { ok: true, dag: merged, scripts };
  } catch (e) {
    return { ok: false, error: `mergeDags : ${e instanceof Error ? e.message : String(e)}` };
  }
}
