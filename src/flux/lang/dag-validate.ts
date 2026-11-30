// src/flux/lang/dag-validate.ts — P2 : la garde de FORME d'un DAG (browser-safe, single-source).
//
// validateDagShape était local à wasm.ts ; extrait ici (browser-safe, single-source) comme garde
// de FORME d'un DAG potentiellement FORGÉ (API exportée : emitDagWasm/compileDagWasm l'appliquent
// avant l'émission) — un dag impossible (cycle/avant-référence, délai énorme) produirait un offset
// de layout négatif ou ferait BOUCLER/OOM l'interpréteur (un try/catch attrape un throw, pas un hang).
//
// Garde STRUCTURELLE : ids denses, deps/paramDeps STRICTEMENT topologiques (d < id — rejette
// self-cycle, avant-référence, indice négatif), délais naturels bornés [0, N_MAX], sinks dans
// le graphe. TOTAL : rend un message d'erreur (string) ou null, jamais un throw.

import type { Dag } from './dag.ts';
import { KERNELS, MATH_FN_NAMES, MATH2_FN_NAMES, SOURCES } from './dag.ts';
import { N_MAX, MAX_NODES } from './limits.ts';
import { showForged } from './show-forged.ts'; // MT-SHOW : échappement bidi/contrôles des valeurs forgées dans les diagnostics (feuille sans import)

/** Arité EXACTE des ops à arité FIXE — le contrat que les consommateurs (émetteur, interp)
 *  supposent en lisant `deps[k]`. UNION P2.11 (scalaires purs + src/const/input/delay/cross) +
 *  R2-Z7 (@clock) — `arityErrorOf`/`bodyArityErrorOf` (R3) sont la SOURCE UNIQUE partagée par
 *  validateDagShape, runDag et makeLive (math = exact par fn ; kernel/gkernel = séries exactes
 *  DÉRIVÉES de KERNELS depuis la revue-gate #17 F3 — jamais une seconde table). Tables à
 *  PROTOTYPE NULL (revue-gate O1/O2, classe math.constructor Q3-B) : un op forgé en clé
 *  héritée (`hasOwnProperty`) résolvait une FONCTION comme arité — message interpolant du
 *  code natif ; null-proto ⇒ chute propre vers le rejet op-inconnu d'opEnumErrorOf. */
export const FIXED_ARITY: Record<string, number> = Object.assign(Object.create(null), {
  src: 0, const: 0, input: 0,
  neg: 1, not: 1, delay: 1, proj: 1,
  bin: 2, cmp: 2, cross: 2, logic: 2, nz: 2,
  select: 3,
  bstart: 1, clkgate: 1, clkagg: 2, clkaggfm: 2, gcross: 3, gdelay: 2,
});
/** R2-Z7 : arité MINIMALE des ops à arité variable dont l'émetteur lit au moins ces deps —
 *  kernel(≥1 série) ; gkernel(gate + ≥1 série). Un 0/1-dep forgé crashait avant. Retombée
 *  des ids inconnus/hérités seulement depuis #17 F3 (id connu ⇒ arité série EXACTE). */
export const MIN_ARITY: Record<string, number> = Object.assign(Object.create(null), { kernel: 1, gkernel: 2 });
/** fns math BINAIRES — DÉRIVÉES de la table d'arité de dag.ts (revue-gate O4 : la liste en
 *  dur {pow, atan2, min, max} était une seconde vérité sans filet ; MATH1 = le reste). */
const MATH2_FNS: ReadonlySet<string> = new Set(MATH2_FN_NAMES);

/** R4-Z7 : DISCRIMINANTS d'op ROUTEURS — un `o.o`/`id` forgé hors-enum route en silence un
 *  fallback de moteur (`bin.o='^'` calculait `%` en batch/live quand wasm rejetait ⇒
 *  mirror-break) ou fait rejeter les 3 moteurs quand validate passait (`kernel.id` inconnu).
 *  SOURCE UNIQUE partagée validateDagShape/runDag/makeLive (wasm hérite via validateDagShape).
 *  RULING (borne du rejet, RÉVISÉ R7) : la SEULE forge de plomberie cohérente-na restante est
 *  la dep de `clkgate` re-câblée (mutation prouvée mordante, 4 voies concordent en na). Les
 *  DEUX autres entrées historiques du ruling sont TOMBÉES, chacune sur une forge VACUEUSE :
 *  « champ fantôme KERNEL-record » (R4 mutait `o.f` au lieu de `o.field`) → rejeté 4 voies
 *  depuis R5/R6 (projErrorOf) ; « src.field » (R4 mutait un champ INEXISTANT — l'op src n'a
 *  qu'un `name`) → en réalité un `src.name` forgé ROUTAIT ohlc4 en batch/live contre 0 en
 *  wasm (silent-wrong dans les voies non-gatées) — validé ci-dessous depuis R7. `record.names`
 *  est MOOT (record top-level rejeté en bloc depuis R4). LEÇON ×2 : une forge doit PROUVER
 *  qu'elle mord (muter la VRAIE clé ; le témoin non-muté doit différer du muté). */
const OP_ENUMS: Record<string, ReadonlySet<string>> = Object.assign(Object.create(null), {
  bin: new Set(['+', '-', '*', '/', '%']),
  cmp: new Set(['<', '>', '<=', '>=', '==', '!=']),
  logic: new Set(['and', 'or']),
  cross: new Set(['up', 'down']),
  gcross: new Set(['up', 'down']),
}); // null-proto (revue-gate O1) : OP_ENUMS['toString'] hérité jetait `en.has is not a function`
/** Revue-gate #17 F1 : registre des ops TOP-LEVEL légaux — DÉRIVÉ des tables d'arité (la
 *  source unique qui recense déjà chaque op : un op nouveau DOIT y déclarer son arité, le
 *  registre suit) + les arités-variables gardées ailleurs (math par fn ; scan/gscan corps
 *  validé) + les ops de LOWERING (sprev/scap/record/dec/sph) dont le rejet DÉDIÉ à message
 *  épinglé (R4) reste prioritaire dans chaque voie. Avant : un op totalement inconnu
 *  ({op:'zzz'}) passait validate ET TOURNAIT en live (NaN silencieux via le default
 *  d'advance) pendant que batch/wasm rejetaient — miroir cassé deux façons. Dérive
 *  fail-safe : un op légal manquant ici rougit toute la suite (3 jambes le consultent). */
const TOP_OPS: ReadonlySet<string> = new Set([
  ...Object.keys(FIXED_ARITY), ...Object.keys(MIN_ARITY),
  'math', 'scan', 'gscan',
  'sprev', 'scap', 'record', 'dec', 'sph',
]);
/** R5-Z7 : le catalogue math ÉPINGLÉ (dag.ts MATH_FNS = interp MATH1∪MATH2 = wasm, égalité
 *  prouvée par test lockstep) — un `math.fn` forgé hors catalogue était rejeté par les 3
 *  moteurs mais PAS par validate (dernier discriminant routeur non couvert). */
const MATH_FNS_SET: ReadonlySet<string> = new Set(MATH_FN_NAMES);
/** R8-Z7 : champs légaux d'une colonne d'actif — MIROIR de resolveDag (wasm.ts) ; jugé en
 *  lockstep par test (pas d'import wasm→ ici : le sens des couches est dag-validate → wasm). */
const ASSET_FIELDS: ReadonlySet<string> = new Set(['time', 'open', 'high', 'low', 'close', 'volume']);
/** R56-Z7 : présentation SÛRE d'une valeur FORGÉE dans un message de rejet. `${v}` et même
 *  `String(v)` jettent sur un objet à toString jetant ou à prototype null (String() ne couvre
 *  que Symbol) — le rejet nommé devenait un throw NON CONTRÔLÉ, violant la totalité que le
 *  message annonce ; et le valueOf-jetant passait PAR CHANCE (ToString n'appelle jamais
 *  valueOf). Partagé avec les moteurs (même patron source-unique que arityErrorOf).
 *  MT-SHOW (post-O1, GO owner — la classe « show moteur no-throw NON-échappant » fermée en
 *  entier : ICI [partagé interp/interp-live, parité tri-moteurs], wasm-run:225, interp:886) :
 *  la présentation passe par showForged — un nom/discriminant forgé à bidi ressortait BRUT
 *  (trojan-source, différé O1 §4.4). Le try local GARDE la totalité R56 (showForged fait
 *  String(v), jetable sur toString hostile — CE catch l'absorbe) ; une valeur légale ASCII
 *  est INVARIANTE (les pins de messages existants ne bougent pas). */
export const show = (v: unknown): string => { try { return showForged(v); } catch { return `«${typeof v} imprésentable»`; } };
export function opEnumErrorOf(o: { op: string; o?: string; id?: string; fn?: string }): string | null {
  // revue-gate #17 F1 : l'op lui-même est le PREMIER discriminant — hors registre ⇒ rejet
  // (avant, seuls les discriminants INTERNES des familles connues étaient gardés).
  if (!TOP_OPS.has(o.op)) return `op « ${show(o.op)} » inconnu`;
  const en = OP_ENUMS[o.op];
  if (en !== undefined && !en.has(o.o as string)) return `${o.op} opérateur « ${show(o.o)} » inconnu`;
  // revue-gate #17 F4 : lookup OWN-KEY — un id hérité (constructor/toString/__proto__)
  // résolvait via le prototype et PASSAIT validate pendant que les 3 moteurs rejetaient
  // (le miroir 4-voies cassé pour les clés héritées ; la voie mergée fuyait le TypeError
  // de stateCellsOf). hasOwn ferme la classe sans toucher les ids légaux.
  if ((o.op === 'kernel' || o.op === 'gkernel') && (typeof o.id !== 'string' || !Object.hasOwn(KERNELS, o.id))) return `${o.op} id « ${show(o.id)} » inconnu`; // R56-Z7 : hasOwn(=ToPropertyKey) jette sur une clé toString-jetante — typeof d'abord
  // message CANONIQUE des moteurs (parité d'erreurs interp ≡ wasm épinglée par test — wasm
  // rejette désormais via validateDagShape AVANT son propre pré-check, le texte doit matcher)
  if (o.op === 'math' && !MATH_FNS_SET.has(o.fn as string)) return `math.${show(o.fn)} non routé det-math (rebuild étape 3) — déterminisme d'abord`;
  // R7-Z7 : un src.name hors-catalogue tombait dans le fallback ohlc4 de batch/live pendant
  // que wasm émettait 0 (usedCols ne charge pas O/H/L/C) — silent-WRONG-VALUE dans les voies
  // non-gatées. Catalogue : les 9 sources + bar.i (ordinal) + colonnes d'actif asset:K:champ.
  if (o.op === 'src') {
    const nm = (o as { name?: string }).name;
    if (typeof nm !== 'string' || !(SOURCES.has(nm) || nm === 'bar.i' || nm.startsWith('asset:'))) {
      return `src « ${show(nm)} » hors catalogue`;
    }
    // R8-Z7 : la STRUCTURE d'un name d'actif — miroir EXACT de resolveDag (wasm.ts « source
    // d'actif malformée ») : R7 ne validait que le préfixe ⇒ `asset:X:bogusfield` passait
    // validate/batch/live (colonne NaN) quand wasm rejetait (split 3-contre-1). Lockstep
    // prouvé par test (les deux règles jugent la même matrice de noms à l'identique).
    if (nm.startsWith('asset:')) {
      const cut = nm.lastIndexOf(':');
      const key = nm.slice(6, cut), field = nm.slice(cut + 1);
      // MT-SHOW purge r1-A (MED-2) : show(nm) — le nom d'actif MALFORMÉ est une string libre
      // forgée (asset:BIDI:champBogus fuyait brut) ; le voisin :112 échappait déjà. Parité de
      // texte avec le miroir compile (wasm.ts resolveDag) — les deux passent par show.
      if (cut <= 6 || !key || !ASSET_FIELDS.has(field)) return `source d'actif malformée « ${show(nm)} » (asset:CLÉ:champ)`;
    }
  }
  return null;
}

/** R6-Z7 : forme d'un `proj` — SOURCE UNIQUE consommée par LES TROIS jambes (validateDagShape
 *  + runDag + makeLive depuis la revue-gate R4 F-1 — l'inline live exigeait `field === null`
 *  STRICT là où cette fabrique traite un field OMIS/undefined comme non-projeté : live seul
 *  rejetait un dag que les 3 autres voies acceptaient en servant des valeurs correctes ;
 *  wasm hérite via validateDagShape). Un proj n'est constructible par lowerToDag QUE sur un
 *  kernel-RECORD (field === null, table fields non-null) ou un scan-record, avec un champ
 *  EXISTANT. Avant : chaque voie n'attrapait qu'un SOUS-ENSEMBLE des forges (kernel.field ≠
 *  null sous proj : batch et wasm servaient NaN, live seul rejetait — et le gate I7 ne lance
 *  jamais makeLive, aveugle au split ; proj sur kernel SCALAIRE : les 3 moteurs rejetaient,
 *  validate passait). */
export function projErrorOf(depO: { op: string; field?: string | null; fields?: readonly string[] | null; id?: string } | undefined, field: string): string | null {
  if (depO == null) return 'proj sans dep';
  if (depO.op === 'kernel' || depO.op === 'gkernel') {
    if (depO.field !== null && depO.field !== undefined) return `proj sur un kernel déjà projeté (.${show(depO.field)})`;
    // hasOwn (revue-gate R2 O-3, style F4) : un id hérité donnait déjà le BON verdict
    // (toute valeur du prototype est sans .fields ⇒ rejet) — own-key par cohérence.
    const kf = typeof depO.id === 'string' && Object.hasOwn(KERNELS, depO.id) ? KERNELS[depO.id].fields : undefined; // R56-Z7 : typeof avant hasOwn (clé forgée jette)
    if (kf == null) return `proj sur un kernel scalaire (${show(depO.id)})`;
    if (!kf.includes(field)) return `proj .${show(field)} absent des champs du kernel ${show(depO.id)}`;
    return null;
  }
  if (depO.op === 'scan' || depO.op === 'gscan') {
    // revue-gate R5 F-1 : Array.isArray, pas == null — un fields forgé truthy NON-array
    // (42/true/{}, JSON-représentable) traversait vers `.includes` = TypeError (la fabrique
    // jure « TOTAL, jamais un throw » ; batch l'atteignait depuis sa ceinture). Le non-array
    // tombe dans le rejet propre ; les moteurs le rejettent désormais EN AMONT du proj
    // (« fields malformés », miroir de validate) — ici = totalité en appel direct.
    if (!Array.isArray(depO.fields)) return `proj sur un ${show(depO.op)} scalaire`;
    if (!depO.fields.includes(field)) return `proj .${show(field)} absent des champs du ${show(depO.op)}`;
    return null;
  }
  return `proj sur un dep sans champs (op « ${show(depO.op)} »)`;
}

/** R3-Z7 : arité d'un op TOP-LEVEL — SOURCE UNIQUE partagée par validateDagShape ET les
 *  oracles (runDag/makeLive), pour que les 3 moteurs rejettent une forge d'arité EN MIROIR
 *  (avant, seul validateDagShape gardait ⇒ runDag throw / makeLive diverge). `math` = exact
 *  par fn (pow/atan2/min/max = 2, sinon 1). Rend un message, ou null si l'arité est légale. */
export function arityErrorOf(o: { op: string; fn?: string; id?: string }, depsLen: number): string | null {
  // R56-Z7 : un op forgé NON-STRING jetait au lookup FIXED_ARITY[o.op] (ToPropertyKey coerce
  // la clé — toString-jetant/null-proto) AVANT le rejet nommé d'opEnumErrorOf ; message canonique.
  if (typeof o.op !== 'string') return `op « ${show(o.op)} » inconnu`;
  if (o.op === 'math') { const need = o.fn !== undefined && MATH2_FNS.has(o.fn) ? 2 : 1; return depsLen === need ? null : `math.${show(o.fn)} attend ${need} arg(s), reçu ${depsLen}`; }
  const fx = FIXED_ARITY[o.op];
  if (fx !== undefined) return depsLen === fx ? null : `${o.op} attend ${fx} dep(s), reçu ${depsLen}`;
  // revue-gate #17 F3 : arité SÉRIE exacte des kernels, DÉRIVÉE de KERNELS[id].series (patron
  // KERNEL_LEN_SLOTS — jamais une seconde table). Un multi-séries SOUS-alimenté (supertrend à
  // 1 dep) passait MIN_ARITY ≥ 1 puis batch JETAIT (colonne absente), live TOURNAIT, wasm
  // rendait « bug émetteur — signaler » ; un SUR-alimenté passait partout en silence. Id
  // inconnu/hérité ⇒ retombée MIN_ARITY (opEnumErrorOf le rejette juste après, hasOwn) ;
  // gkernel = gate + séries.
  if ((o.op === 'kernel' || o.op === 'gkernel') && typeof o.id === 'string' && Object.hasOwn(KERNELS, o.id)) { // R56-Z7 : typeof avant hasOwn (clé forgée jette)
    const need = KERNELS[o.id].series.length + (o.op === 'gkernel' ? 1 : 0);
    return depsLen === need ? null : `${o.op} ${o.id} attend ${need} dep(s) (séries), reçu ${depsLen}`;
  }
  const mn = MIN_ARITY[o.op];
  if (mn !== undefined && depsLen < mn) return `${o.op} attend ≥ ${mn} dep(s), reçu ${depsLen}`;
  return null;
}
/** Revue-gate R2 F-A : arité des PARAMDEPS d'un kernel/gkernel — slot k REQUIS ssi
 *  series.length + k < minArgs (DÉRIVÉ de KERNELS, patron F3 — jamais une seconde table) ;
 *  jamais plus que paramCount = maxArgs − séries. Un dag lowerToDag est toujours conforme
 *  (court LÉGAL = slots OPTIONNELS seulement : macd() 0..3, alma/bollinger en queue — les
 *  défauts des moteurs y sont ALIGNÉS AU BIT, parité épinglée par test). Avant : un slot
 *  REQUIS manquant forgé splittait les verdicts tri-moteurs (mcginley/stderr/percentrank :
 *  batch TOURNAIT sur un défaut inline 14/21/100 ; alma/hammingMa : live seul rejetait) —
 *  les défauts par-kernel existent en 3 copies non réconciliées ; le rejet ici les rend
 *  belt-shadowed sur les slots requis (plus jamais atteints). Les trous SPARSE
 *  (paramDeps[k] === undefined) sont rejetés par la ceinture topologique (Number.isInteger). */
export function paramArityErrorOf(o: { op: string; id?: string }, paramDepsLen: number): string | null {
  if ((o.op !== 'kernel' && o.op !== 'gkernel') || typeof o.id !== 'string' || !Object.hasOwn(KERNELS, o.id)) return null; // R56-Z7 : typeof avant hasOwn (clé forgée jette) — l'id non-string est rejeté nommé par opEnumErrorOf juste après
  const spec = KERNELS[o.id];
  const paramCount = spec.maxArgs - spec.series.length;
  const required = Math.max(0, spec.minArgs - spec.series.length);
  if (paramDepsLen < required) return `${o.op} ${o.id} attend ≥ ${required} paramDep(s) (slots requis), reçu ${paramDepsLen}`;
  if (paramDepsLen > paramCount) return `${o.op} ${o.id} attend ≤ ${paramCount} paramDep(s), reçu ${paramDepsLen}`;
  return null;
}
/** R3-Z5/Z7 : arité d'un op de CORPS de scan — SOURCE UNIQUE partagée par badScanBody ET la
 *  boucle de corps de validateDagShape (mirror-break : batch/live acceptaient NaN, wasm rejetait). */
const BODY_ARITY: Record<string, number> = Object.assign(Object.create(null), { sprev: 0, scap: 0, const: 0, neg: 1, not: 1, bin: 2, cmp: 2, logic: 2, nz: 2, select: 3 }); // null-proto (revue-gate O1)
export function bodyArityErrorOf(o: { op: string; fn?: string }, depsLen: number): string | null {
  if (typeof o.op !== 'string') return `corps : op « ${show(o.op)} » inconnu`; // R56-Z7 : lookup BODY_ARITY[op] jette sur clé forgée
  if (o.op === 'math') { const need = o.fn !== undefined && MATH2_FNS.has(o.fn) ? 2 : 1; return depsLen === need ? null : `corps : math.${show(o.fn)} attend ${need} arg(s)`; }
  const a = BODY_ARITY[o.op];
  return a !== undefined && depsLen !== a ? `corps : ${o.op} attend ${a} dep(s), reçu ${depsLen}` : null;
}

export function validateDagShape(dag: Dag, nMax: number = N_MAX, maxNodes: number = MAX_NODES): string | null {
  // item 3 panier (round 1 scellage — finding A) : garde nMax non-fini. Un nMax forgé NaN
  // désarmait EN SILENCE la borne de délai `n > nMax` (ci-dessous) — `n > NaN` = false ⇒ un
  // délai > N_MAX passait ⇒ maxLen géant ⇒ sur-allocation d'état (prouvé : plot close[50000]
  // sous nMax=NaN émettait 11.7 Mo, comme SERVEUR au lieu du défaut conservateur). Cette VOIE
  // (validateDagShape, appelée par emitDagWasm/compileDagWasm*/optimizeDag/mergeDags) manquait
  // aux gardes resolveDag/badPeriod. Retombée conservatrice N_MAX ; nMax fini INCHANGÉ (oracle).
  nMax = Number.isFinite(nMax) ? nMax : N_MAX;
  // PRÉSENCE structurelle d'abord : les gardes de valeurs déréférencent node.o et itèrent
  // deps/paramDeps — un dag null-ish forgé jetterait un TypeError avant elles
  if (!dag || !Array.isArray(dag.nodes) || !Array.isArray(dag.sinks)) return 'dag forgé : structure racine malformée';
  const N = dag.nodes.length;
  // BORNE DU COMPTE DE NŒUDS (pass-2 HIGH) : le seul multiplicateur d'allocation non borné.
  // runDag alloue une Float64Array PAR nœud et les retient toutes ⇒ un IR forgé non fiable à
  // ~470k nœuds fait OOM (~5,6 Go) verifyPack AVANT même de conclure « IR ≠ wasm ». Un dag
  // légitime (lowerToDag) est ≤ MAX_NODES (dag.ts) ; borner ici protège verifyPack (IR de
  // pack) ET emitDagWasm — rejet en O(1) avant toute allocation.
  // maxNodes par défaut = budget PAR-SCRIPT ; un DAG GLOBAL (mergeDags §7.1 T2) passe la
  // borne élargie N_ACTIVE_MAX×MAX_NODES — la garde anti-DoS reste bornée dans tous les cas.
  if (N > maxNodes) return `dag forgé : ${N} nœuds > maxNodes (${maxNodes})`;
  for (let i = 0; i < N; i++) {
    const node = dag.nodes[i];
    if (!node || node.o == null || !Array.isArray(node.deps) || !Array.isArray(node.paramDeps)) {
      return `dag forgé : nœud ${i} structurellement malformé`;
    }
    if (node.id !== i) return `dag forgé : nodes[${i}].id = ${show(node.id)} (ids denses exigés)`;
    for (const d of node.deps) {
      if (!Number.isInteger(d) || d < 0 || d >= i) return `dag forgé : dep ${show(d)} du nœud ${i} hors ordre topologique`;
    }
    for (const d of node.paramDeps) {
      if (!Number.isInteger(d) || d < 0 || d >= i) return `dag forgé : paramDep ${show(d)} du nœud ${i} hors ordre topologique`;
    }
    // ARITÉ (scellage P2.11 A-F1 + revues R2/R3-Z7) : la garde ne vérifiait PAS deps.length. Un
    // dag forgé d'arité courte passait le contrôle puis les consommateurs lisaient `deps[k]` =
    // undefined ⇒ pré-scan `dag.nodes[undefined].o` = TypeError hors compileDagWasm, THROW runDag,
    // DIVERGE makeLive. `arityErrorOf` (R3) est la SOURCE UNIQUE partagée par validateDagShape,
    // runDag ET makeLive (math exact par fn) — le rejet vise la forge (un dag lowerToDag est exact).
    { const ae = arityErrorOf(node.o, node.deps.length); if (ae !== null) return `dag forgé : nœud ${i} — ${ae}`; }
    // revue-gate R2 F-A : arité des paramDeps (slots REQUIS présents, jamais > paramCount) —
    // source unique paramArityErrorOf, miroir runDag/makeLive (wasm hérite d'ici).
    { const pae = paramArityErrorOf(node.o, node.paramDeps.length); if (pae !== null) return `dag forgé : nœud ${i} — ${pae}`; }
    // R4-Z7 : discriminants routeurs (source unique, miroir batch/live). Le cas `math` sort
    // NON wrappé : son texte est le message canonique des moteurs (parité interp ≡ wasm).
    { const oe = opEnumErrorOf(node.o); if (oe !== null) return node.o.op === 'math' ? oe : `dag forgé : nœud ${i} — ${oe}`; }
    // R4/R5/R6-Z7 : forme d'un proj — SOURCE UNIQUE projErrorOf (l'historique des trous par
    // sous-ensemble — scan-ghost R4, kernel-ghost R5, kernel.field≠null et kernel scalaire
    // R6 — est documenté sur la fonction).
    if (node.o.op === 'proj') {
      const pe = projErrorOf(dag.nodes[node.deps[0]]?.o, node.o.field);
      if (pe !== null) return `dag forgé : ${pe} (nœud ${i})`;
    }
    // revue Z7-F1 : un paramDep de kernel/gkernel désigne une PÉRIODE / multiplicateur — const
    // ou input UNIQUEMENT (l'émetteur wasm lit son cell/valeur brute). Un bin/src forgé y
    // faisait crasher compileDagWasmPack (throw) alors que validateDagShape passait. Revue-gate
    // R2 F-B : la claim historique « interp/live rendent déjà {ok:false} » était FAUSSE pour
    // les params LIBRES (bollinger.mult, alma.sigma — jamais length-checkés : batch/live
    // servaient des colonnes NaN ok:true EN SILENCE, seule la jambe LONGUEUR badLen
    // backstoppait) — le rejet est désormais MIROIR : ici + runDag + makeLive.
    if (node.o.op === 'kernel' || node.o.op === 'gkernel') {
      for (const d of node.paramDeps) {
        const po = dag.nodes[d]?.o;
        if (po != null && po.op !== 'const' && po.op !== 'input') return `dag forgé : paramDep du ${node.o.op} nœud ${i} n'est pas const|input (op « ${po.op} »)`;
      }
    }
    if (node.o.op === 'delay' && (!Number.isInteger(node.o.n) || node.o.n < 0 || node.o.n > nMax)) {
      return `dag forgé : délai ${show(node.o.n)} hors [0, ${nMax}]`;
    }
    // ── @clock : mêmes gardes de FORME que leurs jumeaux chart-domaine (un pas de clock
    //    forgé non-fini/≤0 corromprait la grille ; un gdelay géant sur-allouerait le ring) ──
    if (node.o.op === 'bstart' && (!Number.isFinite(node.o.step) || node.o.step <= 0 || typeof node.o.mon !== 'boolean')) {
      return `dag forgé : bstart step ${show(node.o.step)} (fini > 0 exigé) / mon ${show(node.o.mon)}`;
    }
    if ((node.o.op === 'clkagg' || node.o.op === 'clkaggfm') && !['first', 'max', 'min', 'last', 'sum'].includes(node.o.f)) {
      return `dag forgé : ${node.o.op} f « ${show(node.o.f)} » inconnu`;
    }
    if (node.o.op === 'gdelay' && (!Number.isInteger(node.o.n) || node.o.n < 0 || node.o.n > nMax)) {
      return `dag forgé : gdelay ${show(node.o.n)} hors [0, ${nMax}]`;
    }
    // T5 : forme d'un corps de scan (ops PURES, deps topo internes, feuilles bornées) ;
    // 'sph' = placeholder interne du lowering, JAMAIS dans un dag rendu
    if (node.o.op === 'sph') return `dag forgé : placeholder d'état 'sph' au nœud ${i} (interne lowering)`;
    // R4-Z7 : sprev/scap sont des ops DE CORPS de scan — top-level = forge (batch rejetait au
    // run, live rendait NaN silencieux, validate passait : miroir cassé 3 façons). Vue string :
    // l'union DagOp ne les admet pas top-level — c'est PRÉCISÉMENT ce que la forge viole.
    { const opn = (node.o as { op: string }).op; if (opn === 'sprev' || opn === 'scap') return `dag forgé : op de corps de scan '${opn}' au nœud ${i} (top-level interdit)`; }
    // R4-Z7 : un record ne survit jamais dans un dag RENDU (déréférencé puis DCE au lowering) —
    // les 3 moteurs le rejettent déjà, validate passait (dernier miroir manquant)
    if (node.o.op === 'record') return `dag forgé : record au nœud ${i} (bundle de lowering — devrait être DCE)`;
    // T7a : un nœud DÉCIMAL est compile-time pur (matérialisé en const f64 aux ponts) — il ne
    // peut jamais atteindre un moteur (la série ANALYSE est f64, A11)
    if (node.o.op === 'dec') return `dag forgé : nœud décimal 'dec' au nœud ${i} (interne lowering — matérialiser par toFloat)`;
    if (node.o.op === 'scan' || node.o.op === 'gscan') {
      const o = node.o;
      // R4-Z7 : fields forgés (non-array / non-string / DUPLIQUÉS) — un record d'état à noms
      // dupliqués fabriquait des colonnes de champs incohérentes (batch rejetait à la proj,
      // live tournait). Vérifié AVANT nF (un fields forgé non-array fausserait le compte).
      // R6-Z7 : + fields VIDE `[]` (nF=0) — `Array.isArray([])===true` traversait le garde R5 ;
      // aucun dag rendu n'a fields=[] (scalaire = null, record = ≥1 champ), mais un scan forgé
      // à fields:[]/roots:[]/corps-sans-sprev SPLITTAIT (batch+live ok:true col NaN ; le codegen
      // wasm suppose nF≥1 → `local.get must have proper type` → « bug émetteur » trompeur).
      if (o.fields !== null && (!Array.isArray(o.fields) || o.fields.length === 0 || o.fields.some((f) => typeof f !== 'string') || new Set(o.fields).size !== o.fields.length)) {
        return `dag forgé : fields de ${o.op} malformés au nœud ${i}`;
      }
      const nF = o.fields === null ? 1 : o.fields.length;
      const nCaps = node.deps.length - nF - (o.op === 'gscan' ? 1 : 0);
      if (nCaps < 0) return `dag forgé : ${o.op} au nœud ${i} — deps insuffisantes (${node.deps.length} < seeds ${nF})`;
      const B = o.body;
      if (!B || !Array.isArray(B.nodes) || !Array.isArray(B.roots) || B.roots.length !== nF) return `dag forgé : corps de ${o.op} malformé au nœud ${i}`;
      if (B.nodes.length > maxNodes) return `dag forgé : corps de ${o.op} à ${B.nodes.length} nœuds > maxNodes`;
      const OPS = new Set(['sprev', 'scap', 'const', 'bin', 'neg', 'not', 'cmp', 'logic', 'select', 'nz', 'math']);
      for (let k = 0; k < B.nodes.length; k++) {
        const bn = B.nodes[k];
        if (!bn || !bn.o || !OPS.has(bn.o.op) || !Array.isArray(bn.deps)) return `dag forgé : op de corps invalide (${o.op} nœud ${i})`;
        for (const d of bn.deps) if (!Number.isInteger(d) || d < 0 || d >= k) return `dag forgé : dep de corps hors ordre topo (${o.op} nœud ${i})`;
        // R6-Z7 : catalogue math du CORPS (miroir du top-level opEnumErrorOf — badScanBody
        // le garde déjà côté moteurs, validate était la seule voie aveugle)
        if (bn.o.op === 'math' && !MATH_FNS_SET.has(bn.o.fn as string)) return `dag forgé : corps de ${o.op} — math.${show(bn.o.fn)} hors catalogue (nœud ${i})`;
        // R56-Z7 : TYPE de const.v de corps — jumeau du check top-level (les moteurs coercent à l'éval/émission)
        if (bn.o.op === 'const' && typeof bn.o.v !== 'number') return `dag forgé : corps de ${o.op} — const v non-numérique (${typeof bn.o.v}) (nœud ${i})`;
        if (bn.o.op === 'sprev' && !(Number.isInteger(bn.o.f) && bn.o.f >= 0 && bn.o.f < nF)) return `dag forgé : sprev.f hors champ (nœud ${i})`;
        if (bn.o.op === 'scap' && !(Number.isInteger(bn.o.k) && bn.o.k >= 0 && bn.o.k < nCaps)) return `dag forgé : scap.k hors captures (nœud ${i})`;
        { const be = bodyArityErrorOf(bn.o, bn.deps.length); if (be !== null) return `dag forgé : ${o.op} nœud ${i} — ${be}`; } // R3-Z5/Z7 : arité des ops de corps (mirror-break)
      }
      for (const r of B.roots) if (!Number.isInteger(r) || r < 0 || r >= B.nodes.length) return `dag forgé : root de corps hors bornes (nœud ${i})`;
    }
    // ceinture RD3 (OBS validation-P rounds 11-12, owner GO 2026-07-12) : bornes DÉCLARÉES
    // d'un input — lo > hi ou borne non finie est INCONSTRUCTIBLE par lowerToDag (infer
    // rejette en diagnostics) mais un dag FORGÉ l'apportait aux clamps des moteurs, où
    // l'ordre des jambes (lo-avant-hi) devient PORTEUR (divergence pré-existante, blame
    // antérieur à P2.5). Rejet en MIROIR tri-moteurs (émission ici ; batch interp.ts ;
    // live interp-live.ts — même patron que la borne de délai ci-dessus). lo == hi légal
    // (borne dégénérée cohérente) ; def hors [lo, hi] légal (clamp runtime, tests P2.5).
    // R56-Z7 (jumeau exact de R49-def) : le TYPE de const.v — le contrat du champ est number.
    // Un v forgé non-number (toString-jetant/Symbol/null-proto) jetait à la coercion : batch
    // (out.fill) et wasm/pack (f64.const binaryen) THROW pendant que merged rejetait — throws
    // + discordance compile-jambes. v=NaN/±Inf reste un number : domaine des MOTEURS
    // (résiduel ratifié « const.v non-fini »), inchangé.
    if (node.o.op === 'const' && typeof node.o.v !== 'number') {
      return `dag forgé : const ${i} v non-numérique (${typeof node.o.v})`;
    }
    if (node.o.op === 'input') {
      const { lo, hi } = node.o;
      if ((lo !== undefined && !Number.isFinite(lo)) || (hi !== undefined && !Number.isFinite(hi))) {
        return `dag forgé : input ${i} borne déclarée non finie (lo ${show(lo)}, hi ${show(hi)})`;
      }
      if (lo !== undefined && hi !== undefined && lo > hi) {
        return `dag forgé : input ${i} bornes déclarées incohérentes (lo ${lo} > hi ${hi})`;
      }
      // R49-Z7 : le TYPE de def n'était jamais validé (la garde ne couvrait que lo/hi) —
      // un def NON-NOMBRE forgé ("osc"/{}/[7]) ne clampe pas, checkLenSrc ne teste que la
      // BORNE, et setParams (host) SAUTE silencieusement les non-nombres ⇒ le pack M3 ne
      // restaurait jamais le défaut forgé : compileDagWasmPack ACCEPTAIT là où wasm/merged/
      // batch/live rejettent (discordance compile-jambes). Un def non-number = garbage
      // STRUCTUREL (le contrat du champ est number) → validate le nomme ; def=NaN reste
      // un number : domaine des MOTEURS (rejet concordant « longueur NaN invalide »), inchangé.
      if (typeof node.o.def !== 'number') {
        return `dag forgé : input ${i} def non-numérique (${typeof node.o.def})`;
      }
    }
  }
  // borne le compte de sinks (pass-3 sibling) : un dag légitime a ≤ MAX_NODES sinks ;
  // runDag référence (pas d'alloc fraîche par sink), donc plus doux, mais borné par cohérence
  if (dag.sinks.length > maxNodes) return `dag forgé : ${dag.sinks.length} sinks > maxNodes (${maxNodes})`;
  for (const k of dag.sinks) {
    if (!k || !Array.isArray(k.deps)) return 'dag forgé : sink structurellement malformé';
    for (const d of k.deps) {
      if (!Number.isInteger(d) || d < 0 || d >= N) return `dag forgé : dep de sink ${show(d)} hors graphe`;
    }
  }
  return null;
}
