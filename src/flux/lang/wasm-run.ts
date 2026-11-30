// src/flux/lang/wasm-run.ts — P2 étape 6 : le RUNTIME du module compilé, browser-safe.
//
// Split de wasm.ts (étape 6, DESIGN-flux-wasm-runtime §1.2) : CE module instancie et
// pilote des OCTETS déjà compilés-et-gatés — il n'importe JAMAIS binaryen (2,57 Mo gz,
// worker/node seulement) ni le Dag : tout ce dont le handle a besoin voyage dans une
// MÉTA SÉRIALISABLE (postMessage/IndexedDB-safe) produite par compileDagWasm. Le côté
// node (compileDagWasm) construit son handle via CE MÊME attachCompiledFlux — une seule
// implémentation, la gate valide littéralement le code qui servira dans le navigateur.
//
// Discipline inchangée (étape 5, boucle close 2-CLEAN) : canonical-na à la sérialisation
// snapshot (§7.2), throws CONTRÔLÉS miroirs (restore/advance), RunError jamais un throw
// (run), copies BIT-EXACTES via BigUint64Array (les payloads NaN traversent — un .set
// f64 pourrait canonicaliser).

import type { BarData, RunError } from './interp.ts';
import type { Bar } from './interp-live.ts';
import type { Kind } from './kinds.ts';
import { DET_WASM_EXPORTS } from '../../indicators/lib/det-math.ts';
import { N_MAX, MAX_NODES, DETMATH_ID } from './limits.ts'; // §3.2.7 : borne d'instanciation des périodes + budget de graphe (bornes de méta DÉRIVÉES) + identité libm, source unique
import { showForged } from './show-forged.ts'; // O1 (streak r1-A) : une assetKey de MÉTA (string R56-validée mais bidi-libre) est interpolée dans le message de désalignement — échappée (feuille sans import, la clôture worker ne grossit pas)

export const CANON_BITS = 0x7ff8000000000000n;
export const PAGE = 65536;
/** identité des routines det-math ÉPINGLÉES (§2.5 pinnedRoutines) : hashée dans le manifeste
 *  d'un pack ; un consommateur à det-math ≠ refuse (ferme la dérive de routines / libm).
 *  Vit dans limits.ts (feuille — la clé de cache L2 la porte) ; ré-exportée ICI pour ses
 *  consommateurs historiques (writer, loader). */
export { DETMATH_ID };

/** SNAP-VER : magic du blob de snapshot ("FLXSNAP1") + identité de LAYOUT D'ÉTAT.
 * L'identité est INDÉPENDANTE de la capacité (l'état ne dépend pas des colonnes de barres :
 * le G1 inter-buckets restaure un blob 2048 dans un 4096 du MÊME dag — conçu, testé) mais
 * sensible à tout ce qui re-dispose l'état À LARGEUR ÉGALE : SNAP_LAYOUT_VER (à BUMPER à
 * chaque changement de layout de l'émetteur — O4b É0 scratch, hot/cold, delay n≤2…),
 * DETMATH_ID, stateBytes et le bloc de knobs.
 * ⚠ R50-Z7 : la STRUCTURE DU PROGRAMME n'est PAS discriminée — deux dags distincts de même
 * largeur d'état et même bloc de knobs (ema(close, 10) vs smma(close, 10) : 80 octets, 0
 * knob) partagent le moduleId, et restore() ACCEPTE le blob croisé (état permuté = valeurs
 * fausses silencieuses). C'est le CONTRAT APPELANT : ne jamais croiser les snapshots
 * d'instances de programmes différents (un store de checkpoints indexe par programme).
 * Renforcement possible (décision owner) : un digest STRUCTUREL du dag dans la préimage —
 * exige un champ de méta neuf (format de pack : writer/verify/loader), capacité toujours
 * exclue pour préserver G1. */
export const SNAP_MAGIC = 0x464c58534e415031n;
/** v2 = O4b É0 (stepRange) : scratch barre-live de 6 cellules en QUEUE d'état — stateWidth
 * +6, barBase === stateBytes préservé. Le scratch est INERTE (écrit-avant-lu par advance/
 * warmup, re-zéroé en épilogue : tout export return le laisse à 0). Les blobs v1 meurent
 * ici (largeur ET identité) — un blob pré-É0 restauré permuterait l'état en silence. */
export const SNAP_LAYOUT_VER = 'snap-layout-v2';
export function fnv1a64(bytes: Uint8Array): bigint {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < bytes.length; i++) {
    h ^= BigInt(bytes[i]);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h;
}

export function isNanBits(b: bigint): boolean {
  return (b & 0x7ff0000000000000n) === 0x7ff0000000000000n && (b & 0x000fffffffffffffn) !== 0n;
}

/** copie BIT-EXACTE (les payloads NaN traversent — un .set f64 pourrait canonicaliser). */
export function bitCopy(dst: ArrayBuffer, dstByteOff: number, src: Float64Array, n: number): void {
  new BigUint64Array(dst, dstByteOff, n).set(new BigUint64Array(src.buffer, src.byteOffset, n));
}
export function bitRead(src: ArrayBuffer, byteOff: number, n: number): Float64Array {
  const out = new Float64Array(n);
  new BigUint64Array(out.buffer).set(new BigUint64Array(src, byteOff, n));
  return out;
}

// ── surfaces publiques ──────────────────────────────────────────────────────

export interface WasmSink {
  s: 'plot' | 'mark' | 'fill' | 'colorBars' | 'alert' | 'assert' | 'feed';
  label: string | null;
  kinds: Array<Kind | undefined>;
  names: Array<string | null>;
  columns: Float64Array[];
}
export interface WasmRunOk { ok: true; sinks: WasmSink[] }

export interface DetImports {
  log: (x: number) => number; exp: (x: number) => number;
  sin: (x: number) => number; cos: (x: number) => number;
  tan: (x: number) => number; atan: (x: number) => number;
  pow: (x: number, y: number) => number; atan2: (y: number, x: number) => number;
  fmod: (x: number, y: number) => number;
}

/** les routines det ÉPINGLÉES (I7 : les mêmes des deux côtés), fmod COMPRIS depuis P2.1.
 * LIAISON DIRECTE wasm→wasm : les imports sont les exports wasm BRUTS de det-math (mêmes
 * fonctions que les scalaires detLog/… de l'interp, mêmes bits) — le moteur court-circuite
 * le trampoline JS par appel per-bar. P2.1 (det_fmod) : le `%` passait par le DERNIER
 * trampoline JS (`(x,y)=>x%y`, ~20 ns/appel mesurés) — l'AS NativeMath.mod (port musl,
 * algorithme entier exact) est bit-identique au `%` JS sur tout le domaine (NaN fabriquée
 * canonicalisée DANS l'AS — son signe est non-dét cross-moteur sinon ; matrice 1M paires +
 * gate I7 par compile) et se lie direct : ~9.8 ns/appel (−52 %). */
export function defaultDetImports(): DetImports {
  return { ...DET_WASM_EXPORTS };
}

/** méta d'un sink, offsets de colonnes PRÉCALCULÉS (octets) — plus besoin du Dag au runtime. Les `kinds`
 *  sont SÉRIALISABLES : une borne osc ±Infinity (OSC_FULL) y est stockée en null (JSON/jcs n'ont pas
 *  d'Infinity) — voir metaSafeKinds (wasm.ts). Le type reste `Kind` (les consommateurs lisent les bornes
 *  via Number.isFinite ⇒ null ≡ ±Inf ≡ auto-échelle ; miroir de ParamCell.lo/hi, déjà number|null). */
export interface SinkMeta {
  s: WasmSink['s'];
  label: string | null;
  kinds: Array<Kind | undefined>;
  names: Array<string | null>;
  colOffsets: number[];
}

/** cellule de knob dans le bloc de params (module param-RUNTIME, DESIGN §2.3) : où le
 *  consommateur écrit un f64, ce que reset() clampe (miroir inputVal). Absent en mode const. */
export interface ParamCell { inputId: number; offset: number; lo: number | null; hi: number | null; def: number; period?: boolean }

/** MÉTA SÉRIALISABLE du module compilé (postMessage/IndexedDB-safe — que des plain data). */
export interface CompiledMeta {
  capacity: number;
  pages: number;
  totalBytes: number;
  stateBytes: number;
  barBase: number;
  sinkColumnCount: number;
  sinks: SinkMeta[];
  /** module param-RUNTIME (pack) : cellules de knobs ; absent/[] pour un module const (éditeur). */
  paramCells?: ParamCell[];
  /** T2 multi-actifs : clés TRIÉES — l'ordre = le layout des colonnes d'actifs (6 par clé,
   * champs time/open/high/low/close/volume) ET l'index de stageAsset. Absent = mono-actif. */
  assetKeys?: string[];
  /** P3.1 : MASQUE 6 bits des colonnes PRIMAIRES (bit c = colonne c ∈ time..volume) que le module
   * LIT réellement — run()/warmupRange() n'uploadent QUE ces colonnes (copie d'entrée élaguée).
   * ABSENT (octets/méta pré-P3.1 en cache IDB, ou pack phase 1) ⇒ 63 = toutes copiées (fallback
   * conservateur, patron É6). Entier ∈ [0,63] validé par validateMeta. Le masque ⊇ lectures est
   * PROUVÉ par la gate I7 (run élagué ≡ interp à la compile), jamais supposé. */
  usedCols?: number;
}

export interface CompiledFlux {
  /** l'artefact validé par la gate (les octets exacts de l'instance qui sert). */
  bytes: Uint8Array;
  /** la méta sérialisable (transport worker→main, cache IndexedDB). */
  meta: CompiledMeta;
  capacity: number;
  /** allocation réelle (pages min=max × 64 Ko) et total exact du layout (≤ memoryBytes). */
  memoryBytes: number;
  layoutBytes: number;
  /** largeur du snapshot en cellules de 8 octets (header barCount compris). */
  stateWidth: number;
  /** P2.12 (Slice F) : LE WebAssembly.Module de l'instance gatée — retenu par l'attache
   * pour le TRANSPORT (postMessage = clone structuré qui PARTAGE le NativeModule V8 :
   * le code TurboFan déjà tiéré par l'exécution de la gate voyage avec l'objet, zéro
   * recompile côté main). Jamais sérialisé dans la méta (objet vivant, hors JSON). */
  wasmModule: WebAssembly.Module;
  gate: { bars: number; mixedBars: number; sinkColumns: number; liveChecked: boolean; realDataChecked: boolean };
  /** P3.1 : colonnes PRIMAIRES copiées au dernier run()/warmupRange() (0 sur skip Q1). Observable
   * de l'élagage : sma(close,20)→1, hl2→2, un composite OHLCV→6. Sans lui, un refactor qui
   * recopierait les 6 colonnes serait STRICTEMENT invisible (mêmes valeurs). */
  readonly colsCopied: number;
  /** batch (reset + n barres). `dataRev` = jeton EXPLICITE de version du dataset (Q1
   * dirty-flag P1.5) : même jeton fini + même n ⇒ bitCopy des colonnes SAUTÉ — voir le
   * contrat complet à l'implémentation (unique par dataset, jamais d'auto-détection). */
  run(data: BarData, dataRev?: number): WasmRunOk | RunError;
  advance(bar: Bar): boolean;
  /** M5 (§8) : avance l'état SANS écritures de colonnes ni borne de capacité (fenêtrage). */
  warmup(bar: Bar): boolean;
  /** É6 (P2.6) : warmup BATCH — n ≤ capacity barres en UN passage wasm (supprime la taxe
   * de frontière JS→wasm par barre, ~30-60 ns/barre). Écrase les colonnes de barres
   * (chunk de refill) ⇒ INVALIDE le jeton dirty-flag Q1. false si n > capacity. */
  warmupRange(data: BarData): boolean;
  /** M5 (§8) : ouvre la fenêtre d'écriture (writeIdx←0), l'état intact. */
  beginWindow(): void;
  /** M5 (§8) : barres de FENÊTRE écrites (== bars() sur les chemins historiques). */
  windowBars(): number;
  bars(): number;
  sinkColumns(): WasmSink[];
  /** P3.2 : le buffer de mémoire du module (stable — §2.2 min===max, jamais détaché). Sert
   *  l'observable d'IDENTITÉ : `sinkColumns()[i].columns[j].buffer === memoryBuffer` prouve qu'on
   *  rend une VUE flyweight, pas une copie (une régression vers bitRead aurait un buffer DISTINCT,
   *  invisible aux tests de valeur). */
  readonly memoryBuffer: ArrayBuffer;
  /** dernière valeur d'une colonne de sink, O(1) (NaN si 0 barre / hors-bornes). */
  current(sinkIdx: number, colIdx: number): number;
  /** SNAP-VER : blob = [magic, identité, …état]. Identité = fnv1a64(SNAP_LAYOUT_VER |
   *  DETMATH_ID | stateBytes | knobs) — capacité EXCLUE (le G1 inter-buckets reste valide),
   *  layout INCLUS : un blob périmé ou cross-version est REJETÉ net par restore() au lieu
   *  de restaurer un état silencieusement permuté (verrou préalable à tout changement de
   *  layout à largeur égale — bump SNAP_LAYOUT_VER à chaque re-layout de l'émetteur). */
  snapshot(): Float64Array;
  /** P3.13 : écrit le blob [magic, identité, …état canon] DANS le tampon de l'appelant à
   *  l'offset `at` (cellules), zéro allocation. snapshot() en est le wrapper compat. Le store
   *  de checkpoints possède déjà son tampon (store.alloc) ⇒ la pression GC du scrubbing disparaît. */
  snapshotInto(out: Float64Array, at?: number): void;
  restore(snap: Float64Array): void;
  reset(): void;
  /** module param-RUNTIME : écrit des knobs bruts (id de nœud input → valeur) dans le bloc
   *  de params ; le CLAMP lo/hi (miroir inputVal) a lieu au prochain reset()/run(). No-op sur
   *  un module const (aucune cellule). Renvoie le nb de cellules écrites (ids inconnus ignorés). */
  setParams(values: ReadonlyMap<number, number>): number;
  /** ids de knobs pilotables (ordre du bloc de params) ; [] si module const. */
  paramInputIds(): number[];
}

interface WasmExports {
  memory: WebAssembly.Memory;
  run(n: number): number;
  advance(t: number, o: number, h: number, l: number, c: number, v: number): number;
  /** T2 : dépose la barre alignée de l'actif k au scratch (absent sur les octets pré-T2/mono-actif). */
  stageAsset?(k: number, t: number, o: number, h: number, l: number, c: number, v: number): number;
  warmup(t: number, o: number, h: number, l: number, c: number, v: number): number;
  /** warmup BATCH É6 (P2.6) — ABSENT des octets pré-É6 (cache IDB) : le handle retombe
   * sur la boucle par-barre. */
  warmupRange?(n: number): number;
  beginWindow(): void;
  reset(): void;
}

/** R56-Z7 : présentation SÛRE d'une valeur FORGÉE dans un message de rejet — `${v}`/`String(v)`
 *  jettent sur toString-jetant/null-proto (Symbol seul est couvert par String()) : le rejet
 *  nommé devenait un throw NON CONTRÔLÉ hors du try/catch d'attach. MIROIR de show()
 *  (dag-validate) — wasm-run n'importe jamais le Dag (browser-safe, patron ASSET_FIELDS).
 *  MT-SHOW (post-O1, GO owner) : la présentation passe par showForged — un champ de méta
 *  forgé en STRING bidi (`totalBytes:'ev\u202Eil'`, écrit ici en ÉCHAPPEMENT : en clair,
 *  le caractère réordonnerait visuellement la suite de CE commentaire — l'aléa même qu'il
 *  décrit) ressortait BRUT dans le diagnostic
 *  (trojan-source, différé O1 §4.4) ; le try local GARDE la totalité (showForged fait
 *  String(v), jetable sur toString hostile — c'est CE catch qui l'absorbe). */
const show = (v: unknown): string => { try { return showForged(v); } catch { return `«${typeof v} imprésentable»`; } };

/** R61-Z7 (audit pilote de la classe R60/R61) : coercition SÛRE d'un champ de barre vers f64.
 *  Le boundary JS→wasm coerce par ToNumber : un champ à MÉTHODE hostile (valueOf jetant,
 *  Symbol) faisait THROW advance/warmup/stageAsset NON CONTRÔLÉ (le contrat documente
 *  « champ absent = coercé NaN, barre na ») et BigInt (transport-légal) jetait aussi.
 *  number = identité (zéro octet bougé sur le légal, un typeof sur le chemin chaud) ;
 *  string/bool/valueOf-sain = même conversion que ToNumber ; hostile/Symbol = NaN ;
 *  BigInt = converti (Number(5n) = 5). MIROIR : interp-live coerce à l'identique. */
const f64 = (v: unknown): number => { if (typeof v === 'number') return v; try { return Number(v); } catch { return NaN; } };

/** garde de méta FORGÉE (même classe que validateDagShape/OPTS étape 5 : API exportée —
 * totalité sur entrée hostile, jamais un throw non-contrôlé). */
function validateMeta(meta: CompiledMeta): string | null {
  if (!meta || typeof meta !== 'object') return 'méta forgée : objet attendu';
  for (const k of ['capacity', 'pages', 'totalBytes', 'stateBytes', 'barBase', 'sinkColumnCount'] as const) {
    if (!Number.isInteger(meta[k]) || meta[k] < 0) return `méta forgée : ${k} = ${show(meta[k])} (entier ≥ 0 exigé)`;
  }
  // P3.1 : usedCols est un masque 6 bits (colonnes primaires) — s'il est présent il DOIT être un
  // entier ∈ [0,63]. Borne STRUCTURELLE seulement (la correction sémantique masque ⊇ lectures est
  // prouvée par la gate I7 à la compile) ; les bits ≥6 seraient ignorés par run(), on les rejette.
  if (meta.usedCols !== undefined && (!Number.isInteger(meta.usedCols) || meta.usedCols < 0 || meta.usedCols > 63)) return `méta forgée : usedCols = ${show(meta.usedCols)} (masque 6 bits, entier ∈ [0,63] exigé)`;
  // BORNE AUTONOME capacity↔layout (pass-5) : sans elle, une méta à SINKS VIDES et capacity
  // gonflée passait (capacity n'était employée que dans le bound par-colOffset) puis run()
  // faisait bitCopy(barBase + k*capacity*8) NON gardé ⇒ RangeError JETÉ — viole « run() rend
  // RunError, jamais un throw ». Les 6 colonnes de barres = barBase + 6·capacity·8 ≤ totalBytes.
  // R55-Z7 (sœur de surface) : assetKeys NON-array porteur de .length (ex. une string)
  // franchissait la porte puis uploadAssets ITÉRAIT dessus — écritures CANON au-delà des
  // nCols validées ci-dessous (la dérivation suppose Array.isArray ; le runtime itère tout
  // porteur de .length). Les deux jambes doivent lire le MÊME type — motif R49/R55.
  if (meta.assetKeys !== undefined && !Array.isArray(meta.assetKeys)) return `méta forgée : assetKeys doit être un tableau (${typeof meta.assetKeys})`;
  const nCols = 6 + 6 * (Array.isArray(meta.assetKeys) ? meta.assetKeys.length : 0); // T2 : + colonnes d'actifs
  if (meta.barBase + nCols * meta.capacity * 8 > meta.totalBytes) return `méta forgée : capacity ${meta.capacity} hors layout (${nCols} colonnes de barres > totalBytes)`;
  // COUPLAGE anti-amplification (audit NEW-3) : dans le layout RÉEL, la région d'état finit EXACTEMENT
  // où les 6 colonnes de barres commencent (buildLayout : `barBase = stateBytes`). Un pack OPEN a un
  // meta.json forgeable ; sans ce couplage, stateBytes pouvait être gonflé (≤ totalBytes) INDÉPENDAMMENT
  // de barBase ⇒ snapshot()/replay du consommateur allouait stateBytes/8 cellules gonflées (DoS
  // d'amplification, borné par pages mais réel). Exiger barBase === stateBytes lie stateBytes à barBase —
  // et barBase est couplé-par-le-différentiel (le forger décale les I/O de run() ⇒ divergence vs l'IR).
  // Donc stateBytes ne peut plus être gonflé sans casser run(). No-op pour tout module honnête.
  if (meta.barBase !== meta.stateBytes) return `méta forgée : barBase ${meta.barBase} ≠ stateBytes ${meta.stateBytes} (région d'état/barres décollée)`;
  if (!Array.isArray(meta.sinks)) return 'méta forgée : sinks doit être un tableau';
  // BORNES DE LONGUEUR (pass-2 sibling anti-DoS) : une méta forgée (pack) à sinks/paramCells
  // massifs ferait O(n) d'attache — un module légitime a une poignée de chaque (≤ MAX_NODES,
  // la borne DÉRIVE du budget de graphe : R4-ties l'a désolidarisée du littéral 1024 qui
  // rouvrait un no-man's-land dag-accepte/attache-rejette à chaque bump du budget)
  if (meta.sinks.length > MAX_NODES) return `méta forgée : ${meta.sinks.length} sinks > ${MAX_NODES}`;
  if (meta.paramCells !== undefined && Array.isArray(meta.paramCells) && meta.paramCells.length > MAX_NODES) return `méta forgée : ${meta.paramCells.length} paramCells > ${MAX_NODES}`;
  if (Array.isArray(meta.assetKeys) && meta.assetKeys.length > MAX_NODES) return `méta forgée : ${meta.assetKeys.length} assetKeys > ${MAX_NODES}`; // R54-Z7 : le seul tableau de méta qui échappait au jeu de bornes anti-DoS (complète paramCells/sinks/colOffsets)
  // R56-Z7 : les ÉLÉMENTS d'assetKeys sont des PROPERTY KEYS au runtime (`data.assets?.[keys[a]]`
  // dans uploadAssets, `bar.assets?.[keys[a]]` dans stageAssets) — ToPropertyKey coerce en string :
  // un élément forgé toString-jetant faisait jeter run() NON CONTRÔLÉ (repro : capacity=0 esquive
  // la borne layout, n=0 + data.assets présent atteint la boucle). Le contrat du champ est string[].
  if (Array.isArray(meta.assetKeys)) {
    for (const k of meta.assetKeys) if (typeof k !== 'string') return `méta forgée : assetKey non-string (${typeof k})`;
  }
  // BORNE DE LA SOMME DES colOffsets (pass-3 HIGH) : readSinks alloue une Float64Array PAR
  // colOffset — le seul site « alloc-fraîche-par-élément-non-fiable ». Le cap par-sink ne
  // suffit pas (1024 sinks × 1024 = 1M ⇒ multi-Go) : borner la SOMME.
  // [R42] F3 — ⚠ ce commentaire disait « Σ arités = sinkColumnCount = uniqueDeps.length ≤
  // MAX_NODES » : l'ÉGALITÉ EST FAUSSE (uniqueDeps DÉDOUBLONNE, colOffsets non — mesuré
  // uniqueDeps=2 pendant que Σarités=3074 sur 1 537 `fill a..b` partageant deux colonnes).
  // C'est une INÉGALITÉ (Σ arités ≥ uniqueDeps.length) et la borne est LA SIENNE PROPRE, pas
  // un corollaire. Le producteur la porte désormais aussi (dag.ts, à côté du cap sinks) :
  // une source légale ne peut plus produire ce que cette porte appelle « méta forgée ».
  // Rejet O(1) avant l'O(n) — la garde reste, c'est la JUSTIFICATION qui était fausse.
  let totalCols = 0;
  for (const s of meta.sinks) {
    if (!s || !Array.isArray(s.colOffsets)) return 'méta forgée : sink malformé';
    totalCols += s.colOffsets.length;
    if (totalCols > MAX_NODES) return `méta forgée : ${totalCols} colOffsets au total > ${MAX_NODES}`;
    for (const off of s.colOffsets) {
      if (!Number.isInteger(off) || off < 0 || off + meta.capacity * 8 > meta.totalBytes) {
        return `méta forgée : offset de colonne ${show(off)} hors layout`;
      }
    }
  }
  if (meta.stateBytes % 8 !== 0 || meta.stateBytes > meta.totalBytes) return 'méta forgée : stateBytes incohérent';
  if (meta.pages * PAGE < meta.totalBytes) return 'méta forgée : pages < layout';
  if (meta.paramCells !== undefined) {
    if (!Array.isArray(meta.paramCells)) return 'méta forgée : paramCells doit être un tableau';
    for (const c of meta.paramCells) {
      // cellules dans le bloc de params [8, stateBytes) — jamais le header ni hors état
      if (!c || !Number.isInteger(c.offset) || c.offset < 8 || c.offset + 8 > meta.stateBytes) {
        return `méta forgée : cellule de param à l'offset ${show(c?.offset)} hors bloc`;
      }
      if (!Number.isInteger(c.inputId) || c.inputId < 0) return `méta forgée : inputId ${show(c?.inputId)} invalide`;
      // R55-Z7 : les 4 champs RESTANTS de ParamCell type-checkés — jumeau de SURFACE de R49
      // (validateDagShape garde le TYPE de input.def côté DAG ; la méta ne le gardait pas).
      // `def` est ÉCRIT dans la mémoire linéaire à l'attache : un BigInt (TRANSPORT-LÉGAL,
      // survit à structuredClone) ou un objet à valueOf jetant ⇒ TypeError NON CONTRÔLÉ à
      // memF64[off>>3]=def. `lo`/`hi` sont COMPARÉS dans badPeriod : le même objet jetant
      // faisait jeter run() (contrat RunError, jamais un throw). `period` ne peut pas jeter
      // (truthiness) mais ferme la classe : TOUT champ de l'interface est désormais gardé.
      // La garde est de TYPE, pas de valeur (NaN = number, PASSE — domaine moteurs, R49).
      if (typeof c.def !== 'number') return `méta forgée : def de cellule de param non-numérique (${typeof c.def})`;
      if (c.lo !== null && typeof c.lo !== 'number') return `méta forgée : lo de cellule de param invalide (${typeof c.lo})`;
      if (c.hi !== null && typeof c.hi !== 'number') return `méta forgée : hi de cellule de param invalide (${typeof c.hi})`;
      if (c.period !== undefined && typeof c.period !== 'boolean') return `méta forgée : period de cellule de param invalide (${typeof c.period})`;
    }
  }
  return null;
}

/**
 * Instancie des octets compilés + leur méta en handle CompiledFlux. C'est LE runtime
 * unique : compileDagWasm (node, post-gate) et le chemin navigateur (octets du worker ou
 * du cache — DÉJÀ gatés par construction : seuls des artefacts gate-passés sont mis en
 * cache/transportés) construisent le même handle. `det` par défaut = routines épinglées.
 * `precompiled` (Q2, cache de modules P1.4) : un WebAssembly.Module DÉJÀ compilé de CES
 * octets — l'instanciation le réutilise (NativeModule partagé ⇒ code TurboFan retenu,
 * l'instance démarre CHAUDE — mesuré : run#1 14 vs 95 ns/barre octets-froids) au lieu de
 * recompiler. L'APPELANT garantit module ≡ bytes (les deux sortent de la MÊME entrée de
 * cache, stockés ensemble — jamais assemblés de sources différentes) ; `bytes` reste
 * porté par le handle (provenance, ré-attaches, transport).
 */
export function attachCompiledFlux(bytes: Uint8Array, meta: CompiledMeta, det: DetImports = defaultDetImports(), nMax: number = N_MAX, precompiled?: WebAssembly.Module): { ok: true; mod: CompiledFlux } | RunError {
  // item 3 panier post-P (S3-A/S5-B) : garde nMax non-fini — un nMax forgé (NaN) désarmait
  // badPeriod EN SILENCE (`v > NaN` = false ⇒ aucune période rejetée à l'instanciation).
  // Retombée conservatrice au défaut navigateur N_MAX ; en prod nMax vient de TARGET_BROWSER/
  // SERVER (fini) ⇒ AUCUN octet ne bouge (chemin forgé seul).
  nMax = Number.isFinite(nMax) ? nMax : N_MAX;
  const metaErr = validateMeta(meta);
  if (metaErr) return { ok: false, error: metaErr };
  let exports: WasmExports;
  let wasmModule: WebAssembly.Module;
  try {
    wasmModule = precompiled ?? new WebAssembly.Module(bytes as BufferSource);
    const inst = new WebAssembly.Instance(wasmModule, { detmath: det as unknown as WebAssembly.ModuleImports });
    exports = inst.exports as unknown as WasmExports;
  } catch (e) {
    return { ok: false, error: `instanciation wasm impossible : ${String(e)}` };
  }
  // R53-Z7 : la SURFACE d'exports est validée AVANT toute déréf — un module wasm VALIDE
  // (magic OK, instancie) mais d'une autre toolchain (sans `memory` : TypeError non
  // contrôlé sur mem.buffer ; sans `run`/`reset` : attach rendait ok:true puis les
  // méthodes du handle levaient à l'usage) est rejeté PROPREMENT ici, même classe que
  // validateMeta (« API exportée — jamais un throw non-contrôlé »).
  if (!(exports.memory instanceof WebAssembly.Memory)) {
    return { ok: false, error: 'module wasm : export `memory` absent ou invalide — artefact d’une autre toolchain ?' };
  }
  for (const fn of ['run', 'advance', 'warmup', 'beginWindow', 'reset'] as const) {
    if (typeof exports[fn] !== 'function') {
      return { ok: false, error: `module wasm : export \`${fn}\` absent — artefact d’une autre toolchain ?` };
    }
  }
  const mem = exports.memory;
  if (mem.buffer.byteLength !== meta.pages * PAGE) {
    return { ok: false, error: `méta incohérente : mémoire ${mem.buffer.byteLength} ≠ pages déclarées ${meta.pages}` };
  }
  // SNAP-VER : identité de layout d'état (voir SNAP_LAYOUT_VER) — capacité EXCLUE (inter-
  // buckets G1), knobs et largeur INCLUS. Calculée une fois à l'attache.
  const moduleId = fnv1a64(new TextEncoder().encode(
    `${SNAP_LAYOUT_VER}|${DETMATH_ID}|${meta.stateBytes}|${(meta.paramCells ?? []).map((c) => `${c.inputId}:${c.offset}`).join(',')}`,
  ));
  const cap = meta.capacity;
  // P3.12 — VUES HÔTES PERSISTANTES (design docs/DESIGN-flux-zero-alloc-datapath.md §1/§3).
  // Le buffer ne se détache JAMAIS : la Memory du module est min===max (le loader rejette toute
  // mémoire croissante) et `memory.grow` n'est émis NULLE PART (épinglé par le pin de précondition
  // §2.2). Donc une vue construite UNE FOIS ici reste valide pour toute la vie de l'instance ⇒ on
  // supprime l'allocation par-appel de current()/barCount/writeIdx/badPeriod/setParams/snapshot/
  // restore (current : 45,4 ns → ~2 ns, le plus gros gain de la campagne — cf. §0 du design).
  // NOTE (colBaseIdx différé) : le design ajoute un Int32Array plat des bases par (sink,col) pour
  // épargner le dernier ~1 ns de lookup de propriété dans current() ; l'ALLOCATION (les 45 ns)
  // part avec les vues seules, l'inline `off >> 3` préserve le contrat optional-chain À L'IDENTIQUE.
  // colBaseIdx = micro-opt reportée au bench (mirroir de la discipline « mesurer avant P3.3 »).
  const memF64 = new Float64Array(mem.buffer);
  const memU64 = new BigUint64Array(mem.buffer);
  const memI32 = new Int32Array(mem.buffer);
  const barCount = () => memI32[0];
  // M5 (§8) : l'INDEX D'ÉCRITURE des colonnes (i32@4, même cell de header que barCount —
  // snapshot/reset le couvrent). Les LECTURES de colonnes suivent writeIdx : en batch/live
  // historique writeIdx == barCount (rien d'observable ne change) ; en fenêtré, writeIdx =
  // le nombre de barres de FENÊTRE écrites.
  const writeIdx = () => Math.min(memI32[1], cap); // i32@4 octets = index 1 (P3.12 : vue persistante)
  const paramCells = meta.paramCells ?? [];
  // module param-RUNTIME : poser les DÉFAUTS à l'attache (un handle frais = aux défauts,
  // avant tout setParams ; reset() clampera lo/hi). Un module const n'a aucune cellule.
  for (const c of paramCells) memF64[c.offset >> 3] = c.def; // P3.12 : vue persistante (offset 8-aligné par layout)

  const readSinks = (n: number): WasmSink[] =>
    meta.sinks.map((k) => ({
      s: k.s, label: k.label, kinds: k.kinds, names: k.names,
      // P3.2 : VUE flyweight zéro-copie dans la mémoire du module (plus de bitRead alloc+copie —
      // 8,8 Mo/run supprimés sur le chart 11 plots). Mêmes OCTETS que bitRead (qui copiait DEPUIS
      // mem.buffer) ⇒ oracle byte-identique. Vue valide jusqu'au prochain run/advance/reset/restore ;
      // le buffer ne se détache JAMAIS (§2.2 : min===max, aucun memory.grow — cf. §1 du design).
      // CONTRAT : « copiez pour retenir ». Census 2026-07-14 : tous les consommateurs de prod COPIENT
      // (toDisplaySinks dans sink-f32.ts) ou lisent immédiatement (gate) ; unique rétention prod
      // runShared.lastRun (flux-service.ts) sûre par l'invariant single-writer du module de set.
      columns: k.colOffsets.map((off) => memF64.subarray(off >> 3, (off >> 3) + n)),
    }));

  // §3.2.7 : la VALEUR d'un knob de PÉRIODE (length-slot) doit être un ENTIER 0 < n ≤ N_max — validé à
  // l'instanciation, MIROIR EXACT d'interp (checkLen sur la valeur CLAMPÉE lo/hi). Sans cela le WASM
  // tronquait une valeur fractionnaire en i32 → divergence interp≡wasm. Renvoie l'erreur ou null.
  const badPeriod = (): string | null => {
    for (const c of paramCells) {
      if (!c.period) continue;
      const raw = memF64[c.offset >> 3]; // P3.12 : vue persistante
      const v = c.lo !== null && raw < c.lo ? c.lo : (c.hi !== null && raw > c.hi ? c.hi : raw); // clamp lo/hi (miroir inputVal)
      if (!Number.isInteger(v) || v <= 0 || v > nMax) return `longueur ${v} invalide à l'instanciation (entier 0 < n ≤ ${nMax}, §3.2.7)`;
    }
    return null;
  };

  /** Q1 dirty-flag : dernier (jeton, n) dont les colonnes sont DÉJÀ dans la mémoire du
   * module — null tant qu'aucun run à jeton fini n'a copié. Par instance (la mémoire l'est). */
  let lastCopy: { rev: number; n: number } | null = null;

  // P3.1 — élagage des colonnes SOURCES. `usedMask` = masque 6 bits des primaires que le module
  // LIT (usedCols de la méta) ; absent (méta pré-P3.1 en cache IDB, ou pack phase 1) ⇒ 0x3f = les
  // 6 copiées (fallback conservateur, patron É6). Les colonnes NON copiées restent STALE — jamais
  // lues (DCE), donc sans effet observable (prouvé par le POISON test + la gate I7 : un masque
  // trop étroit ⇒ divergence run≡interp à la compile). Les colonnes d'ACTIF (≥6) restent uploadées
  // en entier (phase 1). colsCopiedN = colonnes copiées au DERNIER run (observable) — 0 sur skip Q1.
  const usedMask = typeof meta.usedCols === 'number' ? meta.usedCols : 0x3f;
  let colsCopiedN = 0;

  /** T2 : uploade les colonnes d'actifs (ordre méta) dans la région de barres — clé/champ
   * absent = CANON na (« pas de donnée ») ; colonne présente de longueur ≠ n = REJET (miroir
   * EXACT de l'oracle interp — l'hôte doit pré-aligner via asofAlign). Partagé run()/warmupRange(). */
  const uploadAssets = (data: BarData, n: number): string | null => {
    const keys = meta.assetKeys ?? [];
    for (let a = 0; a < keys.length; a++) {
      const ab = data.assets?.[keys[a]];
      const fields = [ab?.time, ab?.open, ab?.high, ab?.low, ab?.close, ab?.volume];
      for (let f = 0; f < 6; f++) {
        const col = fields[f];
        const base = meta.barBase + (6 + 6 * a + f) * cap * 8;
        if (col instanceof Float64Array && col.length === n) bitCopy(mem.buffer, base, col, n);
        // O1 (streak r1-A) : keys[a] vient du meta.json d'un PACK — string garantie (R56) mais
        // bidi/contrôles libres : interpolée brute, elle rendait ce rejet trojan-source (la
        // classe fermée côté loader s'étend à LA valeur d'actif que l'admission O1 rend vivante).
        else if (col instanceof Float64Array) return `série d'actif « ${showForged(keys[a])} » : longueur ${col.length} ≠ ${n} (colonnes alignées exigées)`;
        else if (n > 0) memU64.fill(CANON_BITS, base >> 3, (base >> 3) + n); // P3.12 : vue persistante (base 8-aligné)
      }
    }
    return null;
  };

  /** T2 : dépose les barres d'actifs ALIGNÉES au scratch via l'export stageAsset (ordre
   * méta) avant un pas live — clé absente = barre na (miroir batch « pas de donnée »).
   * No-op mono-actif ou octets pré-T2 (export absent). */
  const stageAssets = (bar: Bar): void => {
    const keys = meta.assetKeys;
    if (!keys || keys.length === 0 || typeof exports.stageAsset !== 'function') return;
    for (let a = 0; a < keys.length; a++) {
      const ab = bar.assets?.[keys[a]];
      // R63-Z7 : `?? NaN` — MIROIR VRAI d'interp-live (`f64(ab[field] ?? NaN)`) : sans lui,
      // un champ d'actif null donnait 0 (Number(null) ≡ ToNumber(null), divergence PRÉ-R61)
      // pendant que les DEUX interps rendent NaN — 0 fantôme silencieux qui corrompt l'état
      // aval (ema divergeait dès la barre 2). Les 4 voies s'accordent désormais : na.
      if (ab) exports.stageAsset(a, f64(ab.time ?? NaN), f64(ab.open ?? NaN), f64(ab.high ?? NaN), f64(ab.low ?? NaN), f64(ab.close ?? NaN), f64(ab.volume ?? NaN)); // R61-Z7 : champs method-hostiles → NaN (barre na), jamais un throw au boundary
      else exports.stageAsset(a, NaN, NaN, NaN, NaN, NaN, NaN);
    }
  };

  // P3.13 — snapshot SANS allocation. Écrit le blob [magic, identité, …état canon] DANS le
  // tampon de l'appelant à l'offset `at`. La vue u64 du tampon appelant est mémoïsée par tampon
  // (WeakMap) : le store de checkpoints réutilise SON tampon (store.alloc) ⇒ zéro allocation en
  // régime établi (la pression GC du scrubbing disparaît). Float64Array.byteOffset est 8-aligné
  // par construction ⇒ la vue BigUint64Array est valide. La canonicalisation §7.2 (NaN → CANON)
  // est IDENTIQUE à l'ancien snapshot() : octets du blob inchangés.
  const outU64 = new WeakMap<Float64Array, BigUint64Array>();
  const doSnapshotInto = (out: Float64Array, at: number): void => {
    const cells = meta.stateBytes / 8;
    // throw CONTRÔLÉ (miroir de la garde de largeur de restore) : tampon trop court = corruption
    // silencieuse (écriture typed-array hors-bornes = ignorée) ⇒ rejet net.
    if (!(out instanceof Float64Array) || !Number.isInteger(at) || at < 0 || at + 2 + cells > out.length) {
      // R59-Z7 (durcissement du ruling owner) : le message est un throw CONTRÔLÉ (miroir
      // restore), mais `${at}`/`${at + 2 + cells}` interpolaient l'offset FORGÉ brut (classe
      // R56 exacte : un at objet toString-jetant faisait jeter LA CONSTRUCTION du message —
      // le throw contrôlé virait au throw non contrôlé). show() présente at sans coercion
      // jetante ; l'arithmétique sur at est retirée (at peut n'être pas un nombre ici).
      throw new Error(`snapshotInto : tampon ${out?.length ?? 'aucun'} cellules trop court pour un blob de ${2 + cells} cellules à l'offset ${show(at)}`);
    }
    let u = outU64.get(out);
    if (u === undefined) { u = new BigUint64Array(out.buffer, out.byteOffset, out.length); outU64.set(out, u); }
    u[at] = SNAP_MAGIC;
    u[at + 1] = moduleId;
    u.set(memU64.subarray(0, cells), at + 2);
    for (let i = at + 2; i < at + 2 + cells; i++) if (isNanBits(u[i])) u[i] = CANON_BITS; // §7.2 canonical-na (état seul — le header est hors-état)
  };

  const handle: CompiledFlux = {
    bytes,
    meta,
    capacity: cap,
    memoryBytes: meta.pages * PAGE,
    layoutBytes: meta.totalBytes,
    stateWidth: meta.stateBytes / 8,
    get colsCopied(): number { return colsCopiedN; }, // P3.1 : observable de l'élagage (colonnes copiées au dernier run)
    wasmModule,
    gate: { bars: 0, mixedBars: 0, sinkColumns: meta.sinkColumnCount, liveChecked: false, realDataChecked: false },
    /** Q1 dirty-flag (catalogue P1.5) — `dataRev` : JETON EXPLICITE de version du dataset.
     * Même jeton fini + même n que le run précédent ⇒ le bitCopy des 6 colonnes est SAUTÉ
     * (le module n'écrit jamais les colonnes de barres : le corps de plage ne store que
     * état/sinks/header — le scratch barre-live est DANS la région d'état).
     * LE JETON EST LE CONTRAT DE L'APPELANT : jamais d'auto-détection par identité JS (le
     * chart mute ses arrays IN PLACE au live-append — un bump raté servirait des colonnes
     * périmées que la gate ne peut pas voir) ; le jeton doit être UNIQUE PAR DATASET, pas
     * seulement monotone par bundle (un rev qui repart à 1 au switch d'actif = la classe
     * de STALE mordue en revue S4 — combiner identité-de-bundle et rev côté appelant).
     * undefined/non-fini ⇒ copie ; n différent ⇒ copie (le miss est TOUJOURS-correct).
     * reset/restore/setParams n'invalident pas (colonnes ≠ état). Consommateur réel =
     * drag de knob en mode runtime (É4/Slice P) ; les chemins batch actuels sont déjà
     * mémoïsés AU-DESSUS de run() (runFor cols.rev, runShared par tick). */
    run(data: BarData, dataRev?: number): WasmRunOk | RunError {
      if (!data || !data.close) return { ok: false, error: 'run : données absentes (BarData avec 6 colonnes exigé)' }; // contrat : RunError, jamais un throw (pass-6)
      const n = data.close.length;
      // R60-Z7 : longueur de colonne FORGÉE — en prod data vient de Float64Array (length
      // entier ≥ 0 par construction) mais run() est une API exportée TOTALE : un length
      // non-entier désarmait les DEUX gardes de forme (`-1 > cap` = false, `c.length < NaN`
      // = false) ⇒ RangeError (-1) / TypeError (BigInt) NON CONTRÔLÉ au bitCopy, ou
      // silent-wrong (NaN → 0 barres, 2.5 → floor). Miroir interp runDag (batch).
      if (!Number.isInteger(n) || n < 0) return { ok: false, error: `run : longueur de colonne ${show(n)} invalide (entier ≥ 0 exigé)` };
      if (n > cap) return { ok: false, error: `run : ${n} barres > capacité ${cap} (recompiler avec capacity)` };
      const cols = [data.time, data.open, data.high, data.low, data.close, data.volume];
      // R61-Z7 : `instanceof Float64Array` — un objet forgé à length ENTIER valide (le bord
      // exact que R60 ne couvrait pas) franchissait la garde : `{length:5, buffer:court}` →
      // RangeError NON CONTRÔLÉE au bitCopy ; array JS → bitCopy no-op ⇒ colonnes STALE
      // servies ok:true, DIVERGENT de l'interp qui indexe (deux accepts incohérents, split
      // I7). La voie ACTIFS (uploadAssets) garde déjà instanceof aux 2 moteurs et la compile
      // aussi (wasm.ts pass-6) — run() était le seul maillon nu. Miroir interp runDag (batch).
      if (cols.some((c) => !(c instanceof Float64Array) || c.length < n)) return { ok: false, error: 'run : colonnes absentes, non-Float64Array ou de longueurs inégales (6 colonnes Float64Array ≥ close.length exigées)' }; // contrat : RunError, jamais un throw (pass-2 + pass-6)
      const pe = badPeriod(); if (pe) return { ok: false, error: pe }; // §3.2.7 miroir interp (avant tout calcul)
      const tokened = typeof dataRev === 'number' && Number.isFinite(dataRev);
      colsCopiedN = 0; // P3.1 : 0 par défaut (un skip Q1 ne copie rien)
      if (!(tokened && lastCopy !== null && lastCopy.rev === dataRev && lastCopy.n === n)) {
        for (let k = 0; k < 6; k++) if (usedMask & (1 << k)) { bitCopy(mem.buffer, meta.barBase + k * cap * 8, cols[k], n); colsCopiedN++; } // P3.1 : n'uploade QUE les primaires lues (élagage)
        // T2 : colonnes d'actifs — rejet MIROIR interp sur désalignement (revue T2 F2).
        // ⚠ contrat du jeton Q1 : dataRev doit être unique par DATASET, actifs COMPRIS
        // (réutiliser un rev en ne changeant que data.assets servirait des colonnes périmées).
        const ae = uploadAssets(data, n);
        if (ae) return { ok: false, error: `run : ${ae}` };
        lastCopy = tokened ? { rev: dataRev as number, n } : null;
      }
      const st = exports.run(n);
      if (st !== 0) return { ok: false, error: `run : statut wasm ${st}` };
      return { ok: true, sinks: readSinks(n) };
    },
    advance(bar: Bar): boolean {
      // throw CONTRÔLÉ miroir de restore() (pass-7) : un `false` confondrait « capacité
      // pleine » et « entrée invalide » ; les champs absents restent coercés NaN (barre na)
      if (!bar || typeof bar !== 'object') throw new Error('advance : bar {time,open,high,low,close,volume} attendu');
      stageAssets(bar); // T2
      return exports.advance(f64(bar.time), f64(bar.open), f64(bar.high), f64(bar.low), f64(bar.close), f64(bar.volume)) === 0; // R61-Z7 : coercition sûre (valueOf-jetant/Symbol → NaN, le contrat « champ absent = NaN » ; BigInt converti)
    },
    bars: barCount,
    /** M5 (§8) : avance l'ÉTAT sans écrire de colonnes ni consommer la capacité — la
     * séquence fenêtrée est reset → warmup×a → beginWindow() → advance×(b−a). */
    warmup(bar: Bar): boolean {
      if (!bar || typeof bar !== 'object') throw new Error('warmup : bar {time,open,high,low,close,volume} attendu');
      stageAssets(bar); // T2
      return exports.warmup(f64(bar.time), f64(bar.open), f64(bar.high), f64(bar.low), f64(bar.close), f64(bar.volume)) === 0; // R61-Z7 : miroir advance
    },
    warmupRange(data: BarData): boolean {
      // throw CONTRÔLÉ miroir advance/warmup sur entrée malformée ; false = capacité
      if (!data || !data.close) throw new Error('warmupRange : BarData avec 6 colonnes exigé');
      const n = data.close.length;
      // R60-Z7 : miroir de la garde run() — un length forgé non-entier passait `-1 > cap`
      // = false puis jetait RangeError NON CONTRÔLÉ au bitCopy ; contrat local = entrée
      // malformée → throw CONTRÔLÉ (patron « colonnes absentes » ci-dessous).
      if (!Number.isInteger(n) || n < 0) throw new Error(`warmupRange : longueur de colonne ${show(n)} invalide (entier ≥ 0 exigé)`);
      if (n > cap) return false;
      const cols = [data.time, data.open, data.high, data.low, data.close, data.volume];
      // R61-Z7 : miroir run() — instanceof (un objet forgé à length entier valide passait
      // puis bitCopy jetait BRUT ou no-opait stale) ; contrat local malformé = throw CONTRÔLÉ
      if (cols.some((c) => !(c instanceof Float64Array) || c.length < n)) throw new Error('warmupRange : colonnes absentes, non-Float64Array ou de longueurs inégales');
      if (n === 0) return true; // NO-OP TOTAL côté hôte aussi (revue A4) : ni bitCopy ni invalidation Q1
      if (typeof exports.warmupRange !== 'function') { // R54-Z7 : miroir de stageAsset (:421) — un warmupRange NON-fonction (module étranger, global forgé) retombe sur le chemin par-barre au lieu de throw à l'usage ; l'ancien `=== undefined` ne couvrait que l'absence
        // octets pré-É6 (cache IDB) : chemin par-barre — mêmes octets de sortie. Le
        // fallback n'écrase PAS les colonnes ⇒ le jeton Q1 (lastCopy) RESTE VALIDE —
        // cohérent : seul le chemin batch (bitCopy du chunk) invalide (revue A4).
        const keys = meta.assetKeys ?? [];
        // R61-Z7 (audit pilote) : pré-validation des colonnes d'actif MIROIR uploadAssets —
        // `ab.time[i]` sur un actif forgé sans colonnes jetait TypeError NON CONTRÔLÉ ;
        // F64 alignée = colonne ; F64 désalignée = throw CONTRÔLÉ (même message que le
        // chemin batch) ; non-F64/absente = barre na (NaN), la sémantique CANON du batch.
        const acols = keys.map((k) => {
          const ab = data.assets?.[k];
          return [ab?.time, ab?.open, ab?.high, ab?.low, ab?.close, ab?.volume].map((col) => {
            if (col instanceof Float64Array && col.length === n) return col;
            if (col instanceof Float64Array) throw new Error('warmupRange : colonnes d’actif désalignées (asofAlign côté hôte)');
            return null;
          });
        });
        for (let i = 0; i < n; i++) {
          if (keys.length) { // T2 (revue F1) : stager la barre d'actifs ALIGNÉE de chaque tick
            const assets: NonNullable<Bar['assets']> = {};
            for (let a = 0; a < keys.length; a++) {
              const [t, o, h, l, cl, vo] = acols[a];
              assets[keys[a]] = { time: t?.[i] ?? NaN, open: o?.[i] ?? NaN, high: h?.[i] ?? NaN, low: l?.[i] ?? NaN, close: cl?.[i] ?? NaN, volume: vo?.[i] ?? NaN };
            }
            stageAssets({ time: data.time[i], open: data.open[i], high: data.high[i], low: data.low[i], close: data.close[i], volume: data.volume[i], assets });
          }
          exports.warmup(data.time[i], data.open[i], data.high[i], data.low[i], data.close[i], data.volume[i]);
        }
        return true;
      }
      colsCopiedN = 0;
      for (let k = 0; k < 6; k++) if (usedMask & (1 << k)) { bitCopy(mem.buffer, meta.barBase + k * cap * 8, cols[k], n); colsCopiedN++; } // P3.1 : n'uploade QUE les primaires lues (élagage)
      // T2 (revue F1 HIGH) : le warmup BATCH relit les colonnes d'actifs depuis barBase —
      // sans cet upload, un rendu fenêtré de series() warmait sur des cellules périmées
      // (sortie fausse SILENCIEUSE). Miroir run() : rejet sur désalignement.
      if (uploadAssets(data, n)) throw new Error('warmupRange : colonnes d’actif désalignées (asofAlign côté hôte)');
      lastCopy = null; // Q1 : les colonnes ne correspondent PLUS au dernier jeton — un run(data, même rev) doit RECOPIER
      return exports.warmupRange(n) === 0;
    },
    /** M5 (§8) : ouvre la fenêtre d'écriture (writeIdx←0), l'état intact. */
    beginWindow(): void { exports.beginWindow(); },
    /** M5 (§8) : barres de FENÊTRE écrites (== bars() sur les chemins historiques). */
    windowBars: writeIdx,
    sinkColumns(): WasmSink[] { return readSinks(writeIdx()); },
    memoryBuffer: mem.buffer, // P3.2 : buffer stable (§2.2 min===max, jamais détaché) — support de l'observable d'IDENTITÉ (vue vs copie)
    current(sinkIdx: number, colIdx: number): number {
      // R59-Z7 (durcissement du ruling owner) : un index FORGÉ non-entier (objet toString-
      // jetant / Symbol) coercerait à `meta.sinks[sinkIdx]` (ToPropertyKey) = throw NON
      // CONTRÔLÉ. current() rend NaN sur tout index invalide (contrat : entier hors-borne →
      // NaN, cf. raw ci-dessous) ⇒ le non-entier suit la même porte. Inatteignable en prod
      // (flux-service:530 passe sinkIdx/colIdx entiers), garde de parité R56 sur la surface.
      if (!Number.isInteger(sinkIdx) || !Number.isInteger(colIdx)) return NaN;
      // lecture O(1) de la DERNIÈRE valeur d'une colonne de sink (l'adaptateur REC du
      // chart lit par-barre — copier la colonne entière serait O(n) par advance).
      // raw ∈ [1, cap] = des colonnes écrites (le buffer PLEIN, raw==cap, lit le slot
      // cap-1 — le contrat pré-M5, finding pass-4 : l'ancien garde >= cap le NaN-ait à
      // tort) ; raw == 0 = rien d'écrit ; raw == cap+1 = SENTINELLE warmup ⇒ na.
      const raw = memI32[1]; // P3.12 : vue persistante (writeIdx @ i32[1]) — était new Int32Array par appel
      if (raw <= 0 || raw > cap) return NaN;
      const n = raw;
      if (n <= 0) return NaN;
      const off = meta.sinks[sinkIdx]?.colOffsets[colIdx];
      if (off === undefined) return NaN;
      return memF64[(off >> 3) + (n - 1)]; // P3.12 : indexation directe, zéro allocation (contrat inchangé : rend un nombre)
    },
    snapshot(): Float64Array {
      // wrapper de compatibilité P3.13 : alloue un tampon frais puis délègue (contrat inchangé
      // — rend un Float64Array [magic, identité, …état] neuf ; octets IDENTIQUES à l'ancien).
      const out = new Float64Array(2 + meta.stateBytes / 8);
      doSnapshotInto(out, 0);
      return out;
    },
    snapshotInto(out: Float64Array, at: number = 0): void { doSnapshotInto(out, at); },
    restore(snap: Float64Array): void {
      const cells = meta.stateBytes / 8;
      // throws par DESIGN (contrat documenté), mais toujours CONTRÔLÉS — miroir de la garde de largeur
      if (!(snap instanceof Float64Array) || snap.length !== 2 + cells) throw new Error(`restore : ${snap?.length ?? 'aucune'} cellules ≠ ${2 + cells} (Float64Array [magic, identité, …état] exigé)`);
      const u = new BigUint64Array(snap.buffer, snap.byteOffset, 2 + cells);
      if (u[0] !== SNAP_MAGIC) throw new Error('restore : blob sans magic SNAP-VER (snapshot d\'une autre version ou données forgées)');
      if (u[1] !== moduleId) throw new Error('restore : identité de module ≠ (autre toolchain, autre layout d\'état ou autre bloc de knobs — restauration refusée ; ⚠ la STRUCTURE du programme n\'est pas discriminée : à largeur/knobs ÉGAUX un blob d\'un autre programme est ACCEPTÉ — contrat appelant, ne pas croiser les instances)');
      memU64.set(u.subarray(2), 0); // P3.12 : vue persistante du module (écrit les cells cellules d'état @ 0)
    },
    reset(): void { const pe = badPeriod(); if (pe) throw new Error(pe); exports.reset(); }, // §3.2.7 : throw CONTRÔLÉ (miroir restore) sur période fractionnaire
    /** CONTRAT RATIFIÉ (catalogue optim v1 « Decision record », épinglé par le verrou L6) :
     * écrit la cellule BRUTE sans reset — les barres suivantes RE-LISENT la cellule (par
     * barre). Knob-PÉRIODE : la sûreté [1,bound] s'applique PAR LECTURE dans le module
     * (NaN/<1→1, >bound→bound). Knob-VALEUR (ex. mult) : lecture BRUTE par barre, AUCUN
     * [1,bound]. Dans les deux cas le clamp lo/hi déclaré ne s'applique qu'AU RESET
     * (miroir inputVal). Au changement de p, le contenu de fenêtre se re-base (positions
     * dérivées mod p) : transition mécanisme-définie, puis convergence ≡ interp(p) en
     * ≤ p barres — SAUF les kernels à ÉTAT DÉRIVÉ DES PARAMS posé au reset (winw :
     * alma/hammingMa — la table de poids reste celle de l'ANCIENNE période) : état hybride
     * mécanisme-défini JUSQU'AU PROCHAIN RESET, jamais convergent (épinglé par L6 ; tout
     * futur chemin knob-live doit reset() ces kernels ou re-poser leur table). */
    setParams(values: ReadonlyMap<number, number>): number {
      if (!values || typeof values.get !== 'function') return 0; // totalité : entrée forgée = no-op
      let wrote = 0;
      for (const c of paramCells) {
        const v = values.get(c.inputId);
        if (typeof v === 'number') { memF64[c.offset >> 3] = v; wrote++; } // P3.12 : vue persistante ; brut, reset() clampe (miroir inputVal)
      }
      return wrote;
    },
    paramInputIds(): number[] { return paramCells.map((c) => c.inputId); },
  };
  return { ok: true, mod: handle };
}
