// src/flux/net/pipeline.ts — N8 flux-net : l'ALGÈBRE DE FLUX totale et bornée (§5.1) + la
// CONTRE-PRESSION déclarée (§5.3) — le moteur de stages host-side entre le framer (N2) et la
// livraison `msg` (N15/TEA).
//
// ── Ce que ce module EST (et n'est pas) ────────────────────────────────────────────────
// La machinerie PURE des combinateurs DÉRIVÉS de §5.1 (decode/dedup/sample/throttle/debounce/
// merge-k/bars — chacun « défini par abaissement vers un primitif gelé sous une borne
// const-foldée ») + les stages primitifs (map/scan/window/take/drop) + le TERMINAL de
// contre-pression (§5.3 : les 5 politiques, `Dropped`/`Lagged`, coalescing UPSERT). Il ne
// tient AUCUN fd (N11/N15), ne connaît AUCUNE horloge murale (temps INJECTÉ), ne livre rien
// (le drain est tiré par l'hôte). Un pipeline est une INSTANCE par connexion — état
// par-instance, JAMAIS de scratch module-global (contrairement aux codecs par-appel N3-N6 :
// un pipeline est LONG-VIVANT et plusieurs connexions coexistent).
//
// ── Le modèle de temps — VIRTUEL, injecté, déterministe (I7) ───────────────────────────
// Zéro `Date.now` : chaque `push(input, nowMs)` porte l'estampille d'arrivée de l'hôte ; les
// stages temporels (throttle/debounce/sample/bars) publient leur ÉCHÉANCE (`nextDeadline()`)
// et l'hôte appelle `advanceTo(nowMs)` (ou pousse — push avance d'abord le temps). Les
// échéances dues se déclenchent en ordre TOTAL (échéance, index de stage) — la sortie est une
// fonction PURE de la séquence (événement, temps) : rejouable, testable en lockstep, I7.
// Temps MONOTONE : un `now` régressif est clampé à `lastNow` (compté timeRegressions).
//
// ── L'ordre des couches — algèbre au rythme PRODUCTEUR, terminal au rythme CONSOMMATEUR ─
// framer → [stages : decode → …algèbre…] → TERMINAL (file BP | coalesceur upsert) → drain.
// L'algèbre court au rythme du producteur : OBLIGATOIRE pour le coalescing (« l'upsert borne
// la file ET le travail par tick » §5.3 — il doit ABSORBER le flot avant la file) et pour le
// dedup/DecodeError par-frame. PROMOTION (§4.2 « une feuille qui survit au tick est promue ») :
// à CHAQUE point de RÉTENTION — le TERMINAL (enfilage) ET tout stage qui RETIENT une valeur
// au-delà du push courant (window/scan/throttle/debounce/sample — r5 : retenir la vue BRUTE
// livrait null sur toute frame retenue au-delà du recyclage d'arène : un throttle sur un
// record à champs string perdait ses données). Une vue zéro-copie ne survit donc JAMAIS au
// push courant nulle part ; staleViews ne compte plus que les vues DÉJÀ mortes à l'arrivée
// (bug de tick amont), jamais une rétention légitime.
//
// ── Les sorties — le sous-ensemble des bras `Recv` que N8 POSSÈDE (§2.2) ───────────────
//   Data(value[, branch])  — décodée, post-algèbre, PROMUE (possédée)
//   DecodeError(field, reason) — PAR-FRAME : la frame fautive est sautée + comptée, le canal
//                                SURVIT (§2.2 : « une erreur de DONNÉE n'abat jamais la
//                                connexion ») ; aussi le bord fail-safe d'une recette qui lève
//   Dropped(count) — évictions de contre-pression (Latest/DropOldest/DropNewest), AGRÉGÉES :
//                    UN événement par drain (le compte depuis le drain précédent), émis AVANT
//                    les données (la perte précède ce qui suit le trou). Les DecodeError sont
//                    batchés pareil (contrôle avant données) — leur ENTRELACEMENT relatif aux
//                    Data d'un même drain n'est PAS contractuel (seul le par-frame + le compte
//                    le sont) ; un consommateur qui veut l'ordre exact draine plus souvent.
//   Lagged(engaged) — bords discrets SANS PERTE : la protection s'engage (seuil haut/pause)
//                     ou se relâche (seuil bas) — hystérésis HWM=⌈3n/4⌉ / LWM=⌊n/4⌋
// NetErr/SchemaMismatch/Revoked = SESSION (N11), jamais émis ici.
//
// ── Les 5 politiques (§5.3) — sémantiques épinglées ────────────────────────────────────
//   Latest(n) / DropOldest(n) : anneau borné n, au plein ÉVINCE LA PLUS ANCIENNE (dropped++).
//     Mécaniquement IDENTIQUES par la lettre de §5.3 (« garde les n DERNIÈRES » ≡ « évince la
//     plus ancienne ») — la distinction est d'INTENTION (Latest = conflation par défaut des
//     feeds ; DropOldest = file bornée explicite) ; documenté, pas de divergence cachée.
//   DropNewest(n) : au plein REFUSE l'entrante (dropped++) — les n plus anciennes survivent.
//   Sample(tfMs) : garde-le-dernier, émis au TIC de la grille tf ALIGNÉE ÉPOQUE
//     (échéance = (⌊now/tf⌋+1)·tf) — le remplacement entre tics est du COALESCING VOULU
//     (barres pré-agrégées §5.3), JAMAIS compté Dropped (la spec lie Dropped à Latest/Drop*).
//   Block(cap) : JAMAIS un drop — absorbe (FIFO cap), demande la PAUSE au seuil haut
//     (`control().wantPause`, étage (i) §5.3 — l'hôte cesse de lire si le transport l'expose),
//     à SATURATION demande la COUPURE PROPRE (`wantCut` — étage (iii), NetErr(Closed)+backfill
//     = N11) ; un push après saturation est REFUSÉ + compté `blockRefused` (observable —
//     l'hôte devait cesser de pousser ; la guérison passe par la re-couture §7.3).
//   Coalescing UPSERT (terminal 'coalesce') : slotmap keyé DERNIER-ÉCRIT-GAGNE — l'anti-`dedup`
//     (§5.3 : dedup est PREMIER-gagne et « figerait le carnet ») ; drain = les clés SALES en
//     ordre de premier-salissement (déterministe), chacune UNE fois avec sa DERNIÈRE valeur ;
//     clé neuve au-delà de n niveaux vivants → dropped++ (carnet borné par déclaration).
//     Une clé admise est un SLOT PERMANENT pour la vie du pipeline (jamais libérée — un niveau
//     drainé reste upsertable sans re-compter ; le renouvellement du keyspace passe par la
//     reconnexion N11, qui recrée le pipeline). Décision assumée : n = le CARDINAL DÉCLARÉ de
//     niveaux (plan APP §5b), pas un LRU.
//
// ── Doctrine reprise (N3-N7) ───────────────────────────────────────────────────────────
// Totalité DES DEUX CÔTÉS (N7) : `makePipeline` valide TOUT (caps fail-closed, recettes =
// fonctions, schéma decode via les portes SSOT validateWireSchema + schemaTooComplex — jamais
// re-spécifiées) ; une recette hôte qui LÈVE est un bord fail-safe (frame sautée + comptée
// stageErrors + DecodeError '$stage<i>'), jamais un crash du canal. Déterminisme I7 (temps
// virtuel + ordres totaux). Bornes par construction : chaque état de stage est O(1) ou O(n
// const-foldé) — « chaque cardinal est const-foldé, chaque accumulateur est borné » (§5.1).
// `bars` : fold causal tick→OHLCV — buckets ⌊t/tf⌋, tick TARDIF REJETÉ+compté (I2/I3, jamais
// de révision d'une barre close), lanes num/Dec EXACTES via le foyer A11 (cmpDec/addDec —
// JAMAIS un collapse f64 d'un Dec), barre close émise au flux ; la barre EN FORMATION est
// exposée (`forming()`, couture N10), les buckets VIDES sont ABSENTS (politique de remplissage
// = N10). Le tableau de drain est un SCRATCH RÉUTILISÉ (garbage-less, valide jusqu'au drain
// suivant — le contrat du framer N2).
//
// Réfs : DESIGN-flux-net.md §5.1 (table des combinateurs + abaissements), §5.3 (BackPressure/
// Dropped/Lagged/upsert), §2.2 (enveloppe Recv), §4.2 (promotion au bord) ; N7 spec.ts
// (descripteur BackPressure + CAPS SSOT) ; plan APP §5b (slotmap/tombstones).

import { type ByteView, isByteView } from './bytes.ts';
import { decodeFrame } from './codec.ts';
import {
  type WireSchema, type WireValue, type ValueCodecKind, promoteValue, validateWireSchema, isDec,
} from './schema.ts';
import { type BackPressure, CAPS, schemaTooComplex } from './spec.ts';
import { type Dec, cmpDec, addDec } from '../lang/decimal.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. Descripteurs de stages (host-form, INERTES) + bornes.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Recette hôte PURE/TOTALE (le contrat des slots host-form §5.2/§7.3 — « une fonction pure
 * que l'hôte rappelle ») ; reçoit (valeur, branche). Une recette qui lève est un bord
 * fail-safe compté, jamais un crash. */
export type Recipe = (v: WireValue, branch: number) => WireValue;
export type KeyRecipe = (v: WireValue, branch: number) => string | null;
export type NumRecipe = (v: WireValue, branch: number) => number | Dec | null;

export type StageSpec =
  | { readonly tag: 'decode'; readonly codec: ValueCodecKind; readonly schema: WireSchema }
  | { readonly tag: 'map'; readonly fn: Recipe }
  | { readonly tag: 'scan'; readonly seed: WireValue; readonly fn: (acc: WireValue, v: WireValue, branch: number) => WireValue }
  | { readonly tag: 'window'; readonly n: number }
  | { readonly tag: 'take'; readonly n: number }
  | { readonly tag: 'drop'; readonly n: number }
  | { readonly tag: 'dedup'; readonly key: KeyRecipe; readonly k: number }
  | { readonly tag: 'throttle'; readonly ms: number }
  | { readonly tag: 'debounce'; readonly ms: number }
  | { readonly tag: 'sample'; readonly tfMs: number }
  | { readonly tag: 'bars'; readonly tfMs: number; readonly time: NumRecipe; readonly price: NumRecipe; readonly qty: NumRecipe | null };

/** Le TERMINAL : la file de contre-pression (§5.3, descripteur N7) OU le coalesceur upsert. */
export type TerminalSpec =
  | { readonly mode: 'queue'; readonly back: BackPressure }
  | { readonly mode: 'coalesce'; readonly key: KeyRecipe; readonly n: number };

/** Sorties du drain — le sous-ensemble des bras Recv possédé par N8 (tête de module). */
export type PipeOut =
  | { readonly tag: 'data'; readonly value: WireValue; readonly branch: number }
  | { readonly tag: 'decodeError'; readonly field: string; readonly reason: string }
  | { readonly tag: 'dropped'; readonly count: number }
  | { readonly tag: 'lagged'; readonly engaged: boolean };

export interface PipeCounters {
  readonly dropped: number; //        évictions/refus BP (Latest/Drop*) + clés upsert refusées
  readonly dedupDropped: number; //   doublons éliminés par dedup (premier-gagne, télémétrie §8.3)
  readonly decodeErrors: number; //   frames à required cassé (DecodeError émis)
  readonly decodeDiags: number; //    diags NON-fatals cumulés (na+diag des codecs)
  readonly stageErrors: number; //    recettes qui ont levé (bord fail-safe)
  readonly staleViews: number; //     vues mortes rencontrées à la promotion (bug de tick amont)
  readonly coalesced: number; //      remplacements upsert (dernier-écrit-gagne) + Sample
  readonly lateDropped: number; //    ticks bars ANTÉRIEURS au bucket courant (I2/I3)
  readonly ticksRejected: number; //  ticks bars malformés (temps/prix invalide, lane mixte, débord vol)
  readonly blockRefused: number; //   pushes refusés APRÈS saturation Block (l'hôte devait couper)
  readonly timeRegressions: number; // now régressifs clampés (monotonie)
}

/** Barre OHLCV close/en-formation (host-form ; couture Series = N10). Lanes num|Dec EXACTES. */
export interface Bar {
  readonly t: number; // début de bucket (ms époque, ⌊t/tf⌋·tf)
  readonly o: number | Dec; readonly h: number | Dec; readonly l: number | Dec; readonly c: number | Dec;
  readonly vol: number | Dec; readonly n: number; // nb de ticks reployés
}

export const N_MAX_WINDOW = 10_000; //  §5.1 : « n ≤ N_max (10 000) const-foldé »
export const MAX_STAGES = 64;
export const MAX_BRANCHES = CAPS.POOL_MAX; // merge-k : k const ≤ le cardinal WT poolé (§2.3)
export const MAX_DEDUP_K = 1 << 20;
const HYST_NUM = 3; // HWM = ⌈3n/4⌉ (engage) ; LWM = ⌊n/4⌋ (relâche) — hystérésis Lagged

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. Validation TOTALE (doctrine N7 : fail-closed des deux côtés, jamais un throw).
// ════════════════════════════════════════════════════════════════════════════════════════

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFn = (v: unknown): v is (...a: unknown[]) => unknown => typeof v === 'function';
const isIntIn = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

const STAGE_TAGS = ['decode', 'map', 'scan', 'window', 'take', 'drop', 'dedup', 'throttle', 'debounce', 'sample', 'bars'];
const BACK_TAGS = ['Latest', 'DropOldest', 'DropNewest', 'Sample', 'Block'];
const CODECS: readonly string[] = ['Json', 'Utf8', 'Raw', 'Csv', 'Tsv', 'Url', 'Cbor', 'MsgPack', 'XmlFeed'];

/** Valide stages ⊗ terminal ⊗ branches — TOTAL, liste de raisons (vide = valide). Chaque cap
 * fail-closed ; le schéma du stage decode passe par les portes SSOT (validateWireSchema N3 +
 * schemaTooComplex N7 — bord enrobé, jamais re-spécifié). */
export function validatePipeline(stages: readonly StageSpec[], terminal: TerminalSpec, branches: number): string[] {
  const e: string[] = [];
  if (!Array.isArray(stages)) return ['stages : liste attendue'];
  if (!isIntIn(branches, 1, MAX_BRANCHES)) e.push(`branches invalide (1..${MAX_BRANCHES})`);
  if (stages.length > MAX_STAGES) e.push(`trop de stages (${stages.length} > ${MAX_STAGES})`);

  for (let i = 0; i < stages.length; i++) {
    const s = stages[i] as unknown;
    const at = `stage[${i}]`;
    if (!isObj(s) || typeof s.tag !== 'string' || !STAGE_TAGS.includes(s.tag)) { e.push(`${at} : tag hors set clos (${STAGE_TAGS.join('|')})`); continue; }
    switch (s.tag as StageSpec['tag']) {
      case 'decode': {
        if (i !== 0) e.push(`${at} : decode doit être le stage 0 (il consomme la FRAME brute)`);
        if (typeof s.codec !== 'string' || !CODECS.includes(s.codec)) e.push(`${at}.codec hors du catalogue clos`);
        const sch = s.schema as WireSchema;
        if (!isObj(sch) || !isObj(sch.kind) || typeof sch.kind.k !== 'string') e.push(`${at}.schema : WireSchema attendu (kind présent)`);
        else if (schemaTooComplex(sch)) e.push(`${at}.schema : trop complexe (porte N7)`);
        else try { for (const r of validateWireSchema(sch, CODECS.includes(s.codec as string) ? s.codec as ValueCodecKind : undefined)) e.push(`${at}.schema : ${r}`); } catch { e.push(`${at}.schema : kind structurellement malformé`); }
        break;
      }
      case 'map': if (!isFn(s.fn)) e.push(`${at}.fn : recette attendue`); break;
      case 'scan': if (!isFn(s.fn)) e.push(`${at}.fn : recette attendue`); break; // seed : kind borné = contrat host-form (§5.1)
      case 'window': if (!isIntIn(s.n, 1, N_MAX_WINDOW)) e.push(`${at}.n invalide (1..${N_MAX_WINDOW} — §5.1 N_max)`); break;
      case 'take': case 'drop': if (!isIntIn(s.n, 0, 0x7fffffff)) e.push(`${at}.n invalide (entier ≥ 0 const)`); break;
      case 'dedup':
        if (!isFn(s.key)) e.push(`${at}.key : recette de clé attendue`);
        if (!isIntIn(s.k, 1, MAX_DEDUP_K)) e.push(`${at}.k invalide (1..${MAX_DEDUP_K})`);
        break;
      case 'throttle': case 'debounce':
        if (!isIntIn(s.ms, 1, CAPS.DURATION_MS)) e.push(`${at}.ms invalide (1..${CAPS.DURATION_MS})`);
        break;
      case 'sample': if (!isIntIn(s.tfMs, 1, CAPS.DURATION_MS)) e.push(`${at}.tfMs invalide (1..${CAPS.DURATION_MS})`); break;
      case 'bars':
        if (!isIntIn(s.tfMs, 1, CAPS.DURATION_MS)) e.push(`${at}.tfMs invalide (1..${CAPS.DURATION_MS})`);
        if (!isFn(s.time)) e.push(`${at}.time : recette attendue`);
        if (!isFn(s.price)) e.push(`${at}.price : recette attendue`);
        if (s.qty != null && !isFn(s.qty)) e.push(`${at}.qty : recette ou na`);
        break;
    }
  }

  const t = terminal as unknown;
  if (!isObj(t) || (t.mode !== 'queue' && t.mode !== 'coalesce')) e.push('terminal : mode queue|coalesce attendu');
  else if (t.mode === 'queue') {
    const b = t.back as unknown;
    if (!isObj(b) || typeof b.tag !== 'string' || !BACK_TAGS.includes(b.tag)) e.push('terminal.back : politique hors set clos (§5.3)');
    else if ((b.tag === 'Latest' || b.tag === 'DropOldest' || b.tag === 'DropNewest') && !isIntIn(b.n, 1, CAPS.BP_N)) e.push(`terminal.back.${b.tag}.n invalide (1..${CAPS.BP_N})`);
    else if (b.tag === 'Sample' && !isIntIn(b.tfMs, 1, CAPS.DURATION_MS)) e.push('terminal.back.Sample.tfMs invalide');
    else if (b.tag === 'Block' && !isIntIn(b.cap, 1, CAPS.BP_N)) e.push(`terminal.back.Block.cap invalide (1..${CAPS.BP_N})`);
  } else {
    if (!isFn(t.key)) e.push('terminal.key : recette de clé attendue');
    if (!isIntIn(t.n, 1, CAPS.BP_N)) e.push(`terminal.n invalide (1..${CAPS.BP_N})`);
  }
  return e;
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. États de stage (par-instance, O(1) ou O(n const)).
// ════════════════════════════════════════════════════════════════════════════════════════

interface StageState {
  readonly spec: StageSpec;
  // scan/throttle/debounce/sample : valeur retenue (1 frame max — « 1 frame retenue, O(1) »)
  held: WireValue; heldBranch: number; hasHeld: boolean;
  acc: WireValue; //           scan
  ring: WireValue[]; //        window (anneau n)
  ringLen: number; ringAt: number;
  count: number; //            take/drop : consommé
  lastEmit: number; //         throttle : dernier passage (-∞ initial)
  deadline: number; //         échéance virtuelle (Infinity = aucune)
  keys: Map<string, number>; // dedup : clé → rang d'insertion
  keyRing: string[]; //        dedup : anneau d'éviction (K const)
  keyAt: number; keyLen: number;
  // bars
  bar: { t: number; o: number | Dec; h: number | Dec; l: number | Dec; c: number | Dec; vol: number | Dec; n: number } | null;
  lane: 'num' | 'dec' | null;
}

function mkStage(spec: StageSpec): StageState {
  return {
    spec, held: null, heldBranch: 0, hasHeld: false,
    acc: spec.tag === 'scan' ? spec.seed : null,
    ring: [], ringLen: 0, ringAt: 0, count: 0,
    lastEmit: -Infinity, deadline: Infinity,
    keys: new Map(), keyRing: [], keyAt: 0, keyLen: 0,
    bar: null, lane: null,
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Le pipeline — instance, temps virtuel, terminal, drain.
// ════════════════════════════════════════════════════════════════════════════════════════

export interface Pipeline {
  /** Pousse une entrée (frame brute si stage0=decode, valeur sinon) à l'instant `nowMs`
   * (estampille hôte). Avance d'abord le temps virtuel (échéances dues déclenchées AVANT la
   * frame — ordre total). `branch` = port merge-k (0 par défaut). */
  push(input: ByteView | WireValue, nowMs: number, branch?: number): void;
  /** Avance le temps virtuel seul (tic hôte) — déclenche les échéances dues en ordre total. */
  advanceTo(nowMs: number): void;
  /** La plus proche échéance virtuelle (throttle/debounce/sample/bars/terminal), null si aucune. */
  nextDeadline(): number | null;
  /** Tire jusqu'à `max` sorties : contrôle d'abord (Lagged, Dropped agrégé), puis données.
   * ⚠ SCRATCH RÉUTILISÉ — valide jusqu'au drain suivant (contrat framer N2). */
  drain(max: number): readonly PipeOut[];
  /** Signaux Block (§5.3 étages i/iii) — l'hôte les lit après chaque push. */
  control(): { readonly wantPause: boolean; readonly wantCut: boolean };
  /** Barre EN FORMATION du premier stage bars (couture N10) — null si aucune. */
  forming(): Bar | null;
  counters(): PipeCounters;
  /** Nombre d'éléments en attente dans le terminal (file ou clés sales). */
  pending(): number;
}

export function makePipeline(stages: readonly StageSpec[], terminal: TerminalSpec, branches = 1): { ok: Pipeline } | { err: readonly string[] } {
  const reasons = validatePipeline(stages, terminal, branches);
  if (reasons.length > 0) return { err: reasons };

  const st = stages.map(mkStage);
  const isCoalesce = terminal.mode === 'coalesce';
  const back: BackPressure | null = isCoalesce ? null : (terminal as { mode: 'queue'; back: BackPressure }).back;

  // ── terminal : file (anneau borné) OU coalesceur (slotmap dernier-écrit-gagne) ─────────
  const qCap = back === null ? 0
    : back.tag === 'Latest' || back.tag === 'DropOldest' || back.tag === 'DropNewest' ? back.n
    : back.tag === 'Block' ? back.cap : 1; // Sample : garde-le-dernier (1 slot)
  const isSampleQ = back !== null && back.tag === 'Sample';
  const isBlock = back !== null && back.tag === 'Block';
  const evictOldest = back !== null && (back.tag === 'Latest' || back.tag === 'DropOldest');
  // file = VRAI anneau borné (tête+longueur) — éviction ET drain O(1) par élément (§5.3
  // « écriture fonctionnelle O(1) amortie ») ; un shift() de tableau serait O(n) par éviction,
  // quadratique sous flot (10k/s sur une file 1M).
  const qRing: ({ v: WireValue; b: number } | null)[] = qCap > 0 ? new Array(qCap).fill(null) : [];
  let qHead = 0, qLen = 0;
  const qPush = (it: { v: WireValue; b: number }): void => { qRing[(qHead + qLen) % qCap] = it; qLen++; };
  const qShift = (): { v: WireValue; b: number } => { const it = qRing[qHead]!; qRing[qHead] = null; qHead = (qHead + 1) % qCap; qLen--; return it; }; // tombstone null (le ramasse-miettes libère)
  const co = new Map<string, { v: WireValue; b: number; dirty: boolean }>(); // coalesceur
  const dirtyOrder: string[] = []; //                clés sales en ordre de premier-salissement
  let dirtyHead = 0; //                              tête logique (compactée par drain — amorti O(1))
  let sampleHeld: { v: WireValue; b: number } | null = null;
  let sampleDeadline = Infinity;

  // hystérésis Lagged (file/Block seulement — n ≥ 1)
  const hwm = qCap > 0 ? Math.max(1, Math.ceil((qCap * HYST_NUM) / 4)) : 0;
  const lwm = qCap > 0 ? Math.floor(qCap / 4) : 0;
  let laggedEngaged = false;
  let wantPause = false;
  let wantCut = false;

  // compteurs + événements de contrôle
  const c = {
    dropped: 0, dedupDropped: 0, decodeErrors: 0, decodeDiags: 0, stageErrors: 0,
    staleViews: 0, coalesced: 0, lateDropped: 0, ticksRejected: 0, blockRefused: 0, timeRegressions: 0,
  };
  // ctrl = DecodeError seulement — CAPPÉ car COUNT-BACKED (decodeErrors/stageErrors survivent
  // à l'éviction ; au-delà du cap : compté seulement, jamais un enfle).
  const ctrl: PipeOut[] = [];
  const CTRL_CAP = 64;
  // Les bords Lagged sont SANS PERTE (§5.3 — l'événement EST le signal, aucun compteur de
  // secours) ⇒ tampon DÉDIÉ, jamais le ring cappé partagé (r1-F1 : un flot de DecodeError
  // évinçait l'engage ⇒ release orphelin). Borné PAR CONSTRUCTION à 2 : l'ENGAGE n'arrive
  // qu'ENTRE deux drains (qLen ne croît qu'au push ; l'hystérésis bloque un 2e engage avant
  // relâche) et la RELÂCHE n'arrive que PENDANT un drain (qLen ne décroît qu'au drain — une
  // éviction fait shift+push, longueur constante) ⇒ ≤ 1 engage en attente + ≤ 1 relâche
  // par drain, flushés à chaque drain.
  const laggedCtrl: PipeOut[] = [];
  let now = -Infinity; //        temps virtuel courant
  let lastDropped = 0; //        base d'agrégation Dropped (un événement par drain, delta)
  const outScratch: PipeOut[] = []; // drain — SCRATCH réutilisé

  const pushCtrl = (evt: PipeOut): void => { if (ctrl.length < CTRL_CAP) ctrl.push(evt); };

  const laggedCheck = (): void => {
    if (qCap === 0 || isSampleQ) return; // Sample : conflation voulue, jamais une « protection »
    if (!laggedEngaged && qLen >= hwm) { laggedEngaged = true; laggedCtrl.push({ tag: 'lagged', engaged: true }); if (isBlock) wantPause = true; }
    else if (laggedEngaged && qLen <= lwm) { laggedEngaged = false; laggedCtrl.push({ tag: 'lagged', engaged: false }); if (isBlock && !wantCut) wantPause = false; }
  };

  /** Promotion au point de RÉTENTION (§4.2) : toute valeur qui survit au push courant est
   * possédée AVANT d'être retenue (r5 — cf. tête de module). Idempotent sur du déjà-possédé. */
  const own = (v: WireValue): WireValue => {
    const { value, stale } = promoteValue(v);
    c.staleViews += stale;
    return value;
  };

  // ── enfilage terminal (PROMOTION au bord §4.2) ─────────────────────────────────────────
  const enqueue = (v0: WireValue, branch: number): void => {
    const v = own(v0);
    if (isCoalesce) {
      const t = terminal as { mode: 'coalesce'; key: KeyRecipe; n: number };
      let key: string | null;
      try { key = t.key(v, branch); } catch { c.stageErrors++; return; }
      if (key === null || typeof key !== 'string') { c.stageErrors++; return; }
      const cur = co.get(key);
      if (cur !== undefined) {
        if (cur.dirty) c.coalesced++; else dirtyOrder.push(key); // ré-upsert d'une clé propre → re-salie
        cur.v = v; cur.b = branch; cur.dirty = true;
        return;
      }
      if (co.size >= t.n) { c.dropped++; return; } // carnet borné : clé NEUVE refusée + comptée
      co.set(key, { v, b: branch, dirty: true });
      dirtyOrder.push(key);
      return;
    }
    if (isSampleQ) {
      if (sampleHeld !== null) c.coalesced++; // remplacement = coalescing voulu (jamais Dropped)
      sampleHeld = { v, b: branch };
      const tf = (back as { tag: 'Sample'; tfMs: number }).tfMs;
      sampleDeadline = (Math.floor(now / tf) + 1) * tf;
      return;
    }
    if (isBlock) {
      if (wantCut) { c.blockRefused++; return; } //   saturé : l'hôte devait couper (observable)
      if (qLen >= qCap) { wantCut = true; wantPause = true; c.blockRefused++; return; }
      qPush({ v, b: branch });
      laggedCheck();
      return;
    }
    // Latest / DropOldest / DropNewest
    if (qLen >= qCap) {
      if (evictOldest) { qShift(); qPush({ v, b: branch }); } // évince la plus ancienne (O(1))
      c.dropped++;
      laggedCheck();
      return;
    }
    qPush({ v, b: branch });
    laggedCheck();
  };

  // ── moteur de stages : feed(i, v, branch) — chaque émission nourrit le stage suivant ──
  const feed = (i: number, v: WireValue, branch: number): void => {
    if (i >= st.length) { enqueue(v, branch); return; }
    const s = st[i];
    const sp = s.spec;
    switch (sp.tag) {
      case 'decode': {
        if (!isByteView(v)) { c.stageErrors++; pushCtrl({ tag: 'decodeError', field: `$stage${i}`, reason: 'decode attend une FRAME (ByteView)' }); return; }
        const r = decodeFrame(sp.codec, sp.schema, v);
        c.decodeDiags += r.diags.length + r.diagsDropped;
        if ('err' in r) { c.decodeErrors++; pushCtrl({ tag: 'decodeError', field: r.err.field, reason: r.err.reason }); return; }
        feed(i + 1, r.ok, branch);
        return;
      }
      case 'map': {
        let out: WireValue;
        try { out = sp.fn(v, branch); } catch { c.stageErrors++; pushCtrl({ tag: 'decodeError', field: `$stage${i}`, reason: 'recette map a levé' }); return; }
        feed(i + 1, out, branch);
        return;
      }
      case 'scan': {
        let acc: WireValue;
        try { acc = sp.fn(s.acc, v, branch); } catch { c.stageErrors++; pushCtrl({ tag: 'decodeError', field: `$stage${i}`, reason: 'recette scan a levé' }); return; }
        s.acc = own(acc); // l'acc SURVIT au push (la recette peut y avoir enchâssé la vue fraîche) — possédé (§4.2)
        feed(i + 1, s.acc, branch);
        return;
      }
      case 'window': {
        const pv = own(v); // la valeur SURVIT dans l'anneau au-delà de ce push — possédée (§4.2)
        if (s.ringLen < sp.n) { s.ring.push(pv); s.ringLen++; }
        else { s.ring[s.ringAt] = pv; s.ringAt = (s.ringAt + 1) % sp.n; }
        // COPIE fraîche par émission (un scratch alias-erait les entrées de file — correction avant tout)
        const snap: WireValue[] = new Array(s.ringLen);
        for (let j = 0; j < s.ringLen; j++) snap[j] = s.ring[(s.ringAt + j) % s.ringLen];
        feed(i + 1, snap, branch);
        return;
      }
      case 'take':
        if (s.count >= sp.n) return; // flux mort au-delà du préfixe const
        s.count++;
        feed(i + 1, v, branch);
        return;
      case 'drop':
        if (s.count < sp.n) { s.count++; return; }
        feed(i + 1, v, branch);
        return;
      case 'dedup': {
        let key: string | null;
        try { key = sp.key(v, branch); } catch { c.stageErrors++; pushCtrl({ tag: 'decodeError', field: `$stage${i}`, reason: 'recette de clé dedup a levé' }); return; }
        if (key === null || typeof key !== 'string') { c.stageErrors++; return; }
        if (s.keys.has(key)) { c.dedupDropped++; return; } // PREMIER-gagne (§5.1 — l'anti-upsert)
        if (s.keyLen < sp.k) { s.keyRing.push(key); s.keyLen++; }
        else { s.keys.delete(s.keyRing[s.keyAt]); s.keyRing[s.keyAt] = key; s.keyAt = (s.keyAt + 1) % sp.k; } // dédup à FENÊTRE K (totalité)
        s.keys.set(key, 1);
        feed(i + 1, v, branch);
        return;
      }
      case 'throttle': {
        if (now - s.lastEmit >= sp.ms) { s.lastEmit = now; feed(i + 1, v, branch); return; } // front
        if (s.hasHeld) c.coalesced++; //  la retenue précédente est remplacée (conflation)
        s.held = own(v); s.heldBranch = branch; s.hasHeld = true; // la retenue SURVIT au push — possédée (§4.2)
        s.deadline = s.lastEmit + sp.ms; // queue : émission au bord de fenêtre
        return;
      }
      case 'debounce': {
        if (s.hasHeld) c.coalesced++;
        s.held = own(v); s.heldBranch = branch; s.hasHeld = true; // possédée (§4.2)
        s.deadline = now + sp.ms; // ré-armé à CHAQUE arrivée (silence requis)
        return;
      }
      case 'sample': {
        if (s.hasHeld) c.coalesced++;
        s.held = own(v); s.heldBranch = branch; s.hasHeld = true; // possédée (§4.2)
        s.deadline = (Math.floor(now / sp.tfMs) + 1) * sp.tfMs; // grille alignée époque
        return;
      }
      case 'bars': {
        barTick(s, sp, i, v, branch);
        return;
      }
    }
  };

  // ── bars : fold causal tick→OHLCV (I2/I3, lanes exactes A11) ──────────────────────────
  const barTick = (s: StageState, sp: Extract<StageSpec, { tag: 'bars' }>, i: number, v: WireValue, branch: number): void => {
    let t: number | Dec | null, p: number | Dec | null, qy: number | Dec | null;
    // recette qty ABSENTE ⇒ qy = null (r4 : « ? 0 » — un NUMBER — rendait la branche zéro-Dec
    // de qv inatteignable ⇒ lane Dec sans volume rejetait 100 % des ticks ; les deux « pas de
    // quantité » (recette absente / recette rendant null) convergent désormais)
    try { t = sp.time(v, branch); p = sp.price(v, branch); qy = sp.qty === null ? null : sp.qty(v, branch); }
    catch { c.stageErrors++; pushCtrl({ tag: 'decodeError', field: `$stage${i}`, reason: 'recette bars a levé' }); return; }
    if (typeof t !== 'number' || !Number.isFinite(t) || p === null) { c.ticksRejected++; return; }
    // lane FAIL-CLOSED (r1-F2) : num = number FINI ; dec = un VRAI Dec (isDec) — une recette
    // contract-violante (string/objet) est REJETÉE+comptée, jamais une barre à prix-string
    // (cmpDec sur non-Dec rendrait NaN silencieux).
    const lane: 'num' | 'dec' | null = typeof p === 'number' ? (Number.isFinite(p) ? 'num' : null) : (isDec(p as WireValue) ? 'dec' : null);
    if (lane === null) { c.ticksRejected++; return; }
    if (s.lane !== null && s.lane !== lane) { c.ticksRejected++; return; } // lane FIXÉE au 1er tick ACCEPTÉ (jamais de mix num/Dec)
    const qv: number | Dec = qy === null ? (lane === 'num' ? 0 : { unscaled: 0n, scale: 0, precision: null }) : qy;
    const qOk = lane === 'num' ? (typeof qv === 'number' && Number.isFinite(qv)) : isDec(qv as WireValue);
    if (!qOk) { c.ticksRejected++; return; } // qty suit la lane, même garde fail-closed
    s.lane = lane; // COMMIT après TOUTES les gardes — un tick rejeté ne mute JAMAIS l'état (atomicité)

    const bucket = Math.floor(t / sp.tfMs) * sp.tfMs;
    // tick TARDIF (I2, jamais de révision) : antérieur au bucket OUVERT, OU ≤ au dernier bucket
    // CLOS (s.lastEmit réutilisé = début du dernier bucket clos — sans ce garde, un tick tardif
    // arrivant APRÈS une clôture au bord de temps ROUVRIRAIT un bucket déjà émis)
    if ((s.bar !== null && bucket < s.bar.t) || bucket <= s.lastEmit) { c.lateDropped++; return; }
    if (s.bar === null || bucket > s.bar.t) {
      if (s.bar !== null) { s.lastEmit = s.bar.t; feed(i + 1, closedBar(s.bar), 0); } // clôt la formée (branche 0 : artefact d'horloge, neutre) ; bucket VIDE = absent
      s.bar = { t: bucket, o: p, h: p, l: p, c: p, vol: qv, n: 1 };
      s.deadline = bucket + sp.tfMs; // clôture au bord de temps même sans tick suivant
      return;
    }
    // même bucket : replie
    const b = s.bar;
    if (lane === 'num') {
      const pn = p as number, qn = qv as number;
      if (pn > (b.h as number)) b.h = pn;
      if (pn < (b.l as number)) b.l = pn;
      b.c = pn; b.vol = (b.vol as number) + qn; b.n++;
    } else {
      const pd = p as Dec, qd = qv as Dec;
      // TOUTES les gardes AVANT toute écriture (r2-F1 : muter b.h/b.l puis rejeter sur le
      // débord addDec laissait un extrême fantôme d'un tick NON compté — barre révisée par
      // un tick rejeté, I2 violé ; l'atomicité vaut pour le BAR autant que pour la lane)
      const nv = addDec(b.vol as Dec, qd);
      if (nv === null) { c.ticksRejected++; return; } // débord de précision A11 : tick ENTIER rejeté + compté
      if (cmpDec(pd, b.h as Dec) > 0) b.h = pd;
      if (cmpDec(pd, b.l as Dec) < 0) b.l = pd;
      b.c = pd; b.vol = nv; b.n++;
    }
  };
  const closedBar = (b: NonNullable<StageState['bar']>): WireValue =>
    ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, vol: b.vol, n: b.n }) as unknown as WireValue;

  // ── temps virtuel : déclenche les échéances dues en ordre TOTAL (échéance, index) ─────
  const fireDue = (upTo: number): void => {
    for (;;) {
      let best = Infinity, bestI = -1;
      for (let i = 0; i < st.length; i++) {
        const d = st[i].deadline;
        if (d <= upTo && d < best) { best = d; bestI = i; }
      }
      if (isSampleQ && sampleHeld !== null && sampleDeadline <= upTo && sampleDeadline < best) { best = sampleDeadline; bestI = st.length; }
      if (bestI < 0) return;
      now = best; // le déclenchement s'exécute À l'échéance (déterminisme)
      if (bestI === st.length) { // terminal Sample : livre la retenue dans le slot unique → drain
        const h = sampleHeld!;
        sampleHeld = null; sampleDeadline = Infinity;
        if (qLen > 0) { qShift(); c.coalesced++; } // slot occupé non drainé : garde-le-DERNIER (conflation)
        qPush(h);
      } else {
        const s = st[bestI];
        const sp = s.spec;
        s.deadline = Infinity;
        if (sp.tag === 'throttle' && s.hasHeld) {
          const v = s.held, b = s.heldBranch;
          s.hasHeld = false; s.held = null; s.lastEmit = best;
          feed(bestI + 1, v, b);
        } else if ((sp.tag === 'debounce' || sp.tag === 'sample') && s.hasHeld) {
          const v = s.held, b = s.heldBranch;
          s.hasHeld = false; s.held = null;
          feed(bestI + 1, v, b);
        } else if (sp.tag === 'bars' && s.bar !== null) {
          const closed = s.bar;
          s.bar = null;
          s.lastEmit = closed.t; // garde anti-réouverture (I2) — un tick ≤ ce bucket est TARDIF
          feed(bestI + 1, closedBar(closed), 0); // clôture au bord de temps (branche 0 : bord d'horloge)
        }
      }
    }
  };

  const advanceTo = (nowMs: number): void => {
    if (!Number.isFinite(nowMs)) { c.timeRegressions++; return; }
    if (nowMs < now) { c.timeRegressions++; return; } // monotone : régressif clampé (no-op)
    fireDue(nowMs);
    now = nowMs;
  };

  return {
    ok: {
      push(input, nowMs, branch = 0) {
        advanceTo(nowMs); //           échéances dues AVANT la frame (ordre total)
        if (!Number.isInteger(branch) || branch < 0 || branch >= branches) { c.stageErrors++; return; }
        feed(0, input as WireValue, branch);
      },
      advanceTo,
      nextDeadline() {
        let best = Infinity;
        for (const s of st) if (s.deadline < best) best = s.deadline;
        if (isSampleQ && sampleHeld !== null && sampleDeadline < best) best = sampleDeadline;
        return best === Infinity ? null : best;
      },
      drain(max) {
        outScratch.length = 0;
        if (!Number.isInteger(max) || max < 0) return outScratch;
        for (const evt of laggedCtrl) outScratch.push(evt); // bords Lagged d'abord (SANS PERTE — tampon dédié)
        laggedCtrl.length = 0;
        for (const evt of ctrl) outScratch.push(evt); //       puis DecodeError (count-backed, cappé)
        ctrl.length = 0;
        if (c.dropped > lastDropped) { outScratch.push({ tag: 'dropped', count: c.dropped - lastDropped }); lastDropped = c.dropped; }
        if (isCoalesce) {
          let taken = 0;
          while (taken < max && dirtyHead < dirtyOrder.length) {
            const key = dirtyOrder[dirtyHead++];
            const entry = co.get(key);
            if (entry === undefined || !entry.dirty) continue; // défensif (jamais de dupe par construction)
            entry.dirty = false;
            outScratch.push({ tag: 'data', value: entry.v, branch: entry.b });
            taken++;
          }
          if (dirtyHead > 0) { dirtyOrder.splice(0, dirtyHead); dirtyHead = 0; } // compaction amortie (1 splice/drain)
          return outScratch;
        }
        let taken = 0;
        while (taken < max && qLen > 0) {
          const it = qShift();
          outScratch.push({ tag: 'data', value: it.v, branch: it.b });
          taken++;
        }
        laggedCheck(); // relâche éventuelle — bord flushé DANS CE drain (contrôle hors quota max)
        for (const evt of laggedCtrl) outScratch.push(evt);
        laggedCtrl.length = 0;
        return outScratch;
      },
      control() { return { wantPause, wantCut }; },
      forming() {
        for (const s of st) if (s.spec.tag === 'bars' && s.bar !== null) {
          const b = s.bar;
          return { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, vol: b.vol, n: b.n };
        }
        return null;
      },
      counters() { return { ...c }; },
      pending() { return isCoalesce ? dirtyOrder.length - dirtyHead : (isSampleQ ? (sampleHeld !== null ? 1 : 0) + qLen : qLen); },
    },
  };
}
