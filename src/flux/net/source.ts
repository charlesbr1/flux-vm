// src/flux/net/source.ts — N10 flux-net : le profil SOURCE (§7.3) — schémas canoniques
// Trade/Bar, la COUTURE backfill↔live (watermark/splice/dédup/guérison), les flags de
// QUALITÉ, l'`aggregate` à seed, l'estampillage de tag (B,Q) const-foldé, la clé de cache.
//
// ── Ce que ce module EST (et n'est pas) ────────────────────────────────────────────────
// Les MACHINES PURES du raccord backfill↔live d'un `net:source` (§7.3). Il n'émet aucune
// requête (la recette `history(Range)` est appliquée par N11), ne tient aucun store de
// `Series` (la couture `toSource`/`engine.setLive` = TEA-blocked), ne replie aucun tick
// (le fold `bars(tf)` = N8). Il DÉCIDE de l'ordre d'entrée des BARRES CLOSES dans le store :
// « (1) s'abonner au live d'abord (bufferiser), (2) backfiller jusqu'au plus ancien élément
// bufferisé, (3) splice au watermark de temps-de-barre, dédup du chevauchement » — et
// RE-JOUE cette même couture À CHAQUE reprise (« jamais un reprendre à l'aveugle », le
// patron tickerplant kdb+/watchOHLCV ccxt).
//
// ── Les six livrables ──────────────────────────────────────────────────────────────────
// 1. `validateTradeKind`/`validateBarKind` — les GATES des schémas canoniques (§7.3 : le
//    `schema` du NetSpec live « (Tick ou Bar) décide le mode ») : champs requis par NOM
//    CANONIQUE §7.3 (time/price/qty ; openTime/open/high/low/close/volume — la forme interne
//    N8 {t,o,h,l,c,vol} est mappée par le seam toSource N15) + classe de feuille via le classifieur SSOT SCELLÉ
//    `classifyLeaf` (doctrine : jamais un prédicat de feuille recalculé qui dérive) — t est
//    un Time (A10), les prix/quantités Dec|num (A11 : Dec recommandé), champs EXTRA tolérés
//    (§189 tolerant-reader — side/id/… passent).
// 2. `makeSplice` — LA machine de couture, par-instance, phases seam⇄live :
//    • seam : `onLiveBar` d'un bucket PÉRIMÉ (openTime ≤ lastEmitted) est droppé+compté
//      lateDropped (r3 : sinon il empoisonnait le watermark, défaussant tout le backfill de
//      downtime) ; sinon BUFFERISE (FIFO borné — débordement ⇒ AUTO-SEAL + compté : la
//      couture qui traîne se termine, jamais un enfle) ; `onHistoryPage` ACCUMULE (borné
//      historyCap ⇒ barres excédentaires rejetées+comptées PAR BARRE r9 ; pages dans N'IMPORTE quel ordre —
//      le backfill est ARRIÈRE §7.3 — triées au seal ; même t re-vu : premier-gagne, contenu
//      DIFFÉRENT ⇒ histConflicts++).
//    • `sealSeam` : watermark = min(t) du buffer live (+∞ si vide) ; émet l'histoire TRIÉE
//      dans (lastEmitted, watermark), puis le buffer live TRIÉ (r13 : l'ordre d'arrivée
//      perdait un bucket backfillé effacé au profit d'un live désordonné jamais-émis ; tri
//      stable, même-t premier-arrivé TIENT) — dup résiduel : bucket ÉMIS ⇒ confrontation
//      qualité r6, anneau évincé ⇒ lateDropped ; I2 : le premier émis TIENT ; ⇒ 'live'.
//    • live : `onLiveBar` passe-through STRICTEMENT croissant (t ≤ lastEmitted ⇒
//      lateDropped — jamais une révision, I2) ; une page d'histoire arrivée APRÈS le seal
//      est PÉRIMÉE (staleHistory++, rien n'entre).
//    • guérison : `onGap()` ré-ouvre la couture (healSeams++) — l'hôte (N11) connaît
//      [t_drop, t_reconnect] et bâtit la requête auto-`history(downtime)` avec
//      `lastEmittedT()` ; le PROCHAIN sealSeam recoud. QUALITÉ : toute re-livraison d'un
//      bucket DÉJÀ ÉMIS (barre d'histoire en guérison, dup intra-live au flush r6) est
//      confrontée à l'anneau de signatures des K dernières émises — contenu DIFFÉRENT ⇒
//      qualityFlags++ + temps flaggé borné-DÉDUPLIQUÉ (« une barre déjà clôturée incomplète
//      n'est JAMAIS acceptée en silence » — elle n'entre pas, elle est COMPTÉE ; chaque COPIE
//      d'un dup de pages voit l'anneau, r7) ; identique ⇒ chevauchement bénin ; miss DANS la
//      fenêtre d'anneau ⇒ gapDropped (trou passé PROUVÉ jamais-émis, r7 — anneau non plein :
//      TOUT miss, r8) ; SOUS un anneau PLEIN ⇒ unverifiable++ (émis-puis-évincé ou trou
//      ancien — indécidable, honnête).
// 3. `runAggregate` — l'applieur du slot `aggregate` à SEED (§7.3, recette host-form comme
//    `next` §5.2) : fold total borné, recette qui lève ⇒ err fail-closed.
// 4. `stampTag` — l'estampillage (B,Q) CONST-FOLDÉ depuis `meta` (§7.3 + asset-currency
//    §4.2/§4.4) : la branche PRIX est le DÉFAUT du variant v1 — Index (le défaut)/Venue +
//    littéraux statiques ⇒ price[B,Q]/volume[B] (Spot/Perp/Synthetic extensibles additifs) ;
//    Fx ⇒ fx[quote/base] (la quote au NUMÉRATEUR) ; Metric ⇒ AUCUN tag (RÉSERVÉE-INERTE v1) ;
//    meta absente/dynamique ⇒ défaut sûr price[⊤,⊤]. JAMAIS un parse du fil (« parser
//    BTCUSDT serait le parse data-dépendant interdit, A12 ») — les codecs restent
//    tag-transparents, l'identité est DÉCLARÉE.
// 5. `cacheKey` — la clé de cache ancrée sur id+tf+plage+version-de-schéma (§7.3 — le
//    triplet (B,Q,venue) est l'IDENTITÉ dimensionnelle, JAMAIS la clé : il collisionne).
// 6. Compteurs de qualité — consommés par la télémétrie §8.3 (dataQuality).
//
// ── Invariants ─────────────────────────────────────────────────────────────────────────
// I2/I3 : l'ordre émis est STRICTEMENT croissant en t ; une barre émise n'est JAMAIS
// ré-émise ni révisée. Totalité : 0 throw (chaque entrée gardée, recette enveloppée),
// bornes partout (buffer/histoire/anneau/flags). Déterminisme I7 : aucune horloge lue —
// les barres portent leur temps ; sorties = fonction pure de la séquence d'appels.
// Par-instance (multi-sources). Lanes num/Dec : la signature de qualité canonise via
// toStringDec (A11 — jamais un collapse f64).
//
// Réfs : DESIGN-flux-net.md §7.3 (couture/backfill/qualité/estampillage/cache), §2.1
// (théorème de placement), §5.1 (bars N8), §5.2 (paginate N9 — le backfill EST une
// paginate arrière) ; DESIGN-flux-asset-currency.md §4.4 (tags).

import { type Kind } from '../lang/kinds.ts';
import { type Dec, toStringDec } from '../lang/decimal.ts';
import { isDec, type WireValue } from './schema.ts';
import { classifyLeaf, CTag } from './codec-csv.ts';
import { CAPS } from './spec.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. Schémas canoniques Trade/Bar — gates par le classifieur SSOT.
// ════════════════════════════════════════════════════════════════════════════════════════

type CTagV = (typeof CTag)[keyof typeof CTag];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Classes admissibles par champ canonique : t=Time (A10) ; prix/quantités Dec|F64 (A11 —
 * Dec recommandé, F64 toléré pour un feed déjà flottant). */
const NUMERIC: readonly CTagV[] = [CTag.Dec, CTag.F64];

function gateCanonical(kind: unknown, req: readonly { name: string; tags: readonly CTagV[]; label: string }[], what: string): string[] {
  const e: string[] = [];
  const k = kind as Kind;
  if (!isObj(k) || k.k !== 'record' || !Array.isArray((k as { fields?: unknown }).fields)) return [`${what} : record canonique attendu (§7.3)`];
  const byName = new Map<string, Kind>();
  for (const f of (k as Extract<Kind, { k: 'record' }>).fields) {
    if (isObj(f) && typeof f.name === 'string' && isObj(f.kind)) byName.set(f.name, f.kind as Kind);
  }
  for (const r of req) {
    const fk = byName.get(r.name);
    if (fk === undefined) { e.push(`${what}.${r.name} : champ canonique requis absent (§7.3)`); continue; }
    let tag: CTagV;
    try { tag = classifyLeaf(fk).tag; } catch { e.push(`${what}.${r.name} : kind malformé`); continue; } // bord SSOT gardé (kind host-forgé)
    if (!r.tags.includes(tag)) e.push(`${what}.${r.name} : ${r.label} attendu (classifieur SSOT — reçu tag ${tag})`);
  }
  return e; // champs EXTRA tolérés (§189 — side/id/venue passent)
}

/** Gate du schéma canonique TRADE (§7.3 : `record Trade { time ; price ; qty ; id|na ;
 * side|na }`) — les NOMS LONGS de la spec sont NORMATIFS (« les champs NOMMÉS du canonique
 * sont exactement ce que la machinerie lit ») ; id/side optionnels (| na) passent par la
 * tolérance §189 des extras. r1 : les noms courts t/o/h/l/c/vol sont la forme INTERNE du
 * fold N8 — le seam toSource (N15) mappe fold→canonique AVANT cette couche. */
export function validateTradeKind(kind: unknown): string[] {
  return gateCanonical(kind, [
    { name: 'time', tags: [CTag.Time], label: 'Time (A10)' },
    { name: 'price', tags: NUMERIC, label: 'decimal|num (A11)' },
    { name: 'qty', tags: NUMERIC, label: 'decimal|num (A11)' },
  ], 'trade');
}

/** Gate du schéma canonique BAR (§7.3 : `record Bar { openTime ; open ; high ; low ;
 * close ; volume }`). */
export function validateBarKind(kind: unknown): string[] {
  return gateCanonical(kind, [
    { name: 'openTime', tags: [CTag.Time], label: 'Time (A10)' },
    { name: 'open', tags: NUMERIC, label: 'decimal|num (A11)' },
    { name: 'high', tags: NUMERIC, label: 'decimal|num (A11)' },
    { name: 'low', tags: NUMERIC, label: 'decimal|num (A11)' },
    { name: 'close', tags: NUMERIC, label: 'decimal|num (A11)' },
    { name: 'volume', tags: NUMERIC, label: 'decimal|num (A11)' },
  ], 'bar');
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. La machine de couture — makeSplice.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Une barre CLOSE CANONIQUE (§7.3 `record Bar`) au seuil de la couture : `openTime` = début
 * de bucket (ms époque) — le nom NORMATIF que « la machinerie lit » (r1 ; la forme interne
 * du fold N8 {t,o,h,l,c,vol,n} est mappée au canonique par le seam toSource N15 AVANT cette
 * couche). Les autres champs voyagent opaques — seule la SIGNATURE de qualité canonise
 * open/high/low/close/volume (lanes num|Dec). */
export type SpliceBar = { readonly openTime: number } & Record<string, WireValue>;

export interface SpliceCounters {
  readonly malformedBars: number; //   t absent/non-fini (barre rejetée)
  readonly seamOverflow: number; //    buffer live plein ⇒ AUTO-SEAL déclenché
  readonly histOverflow: number; //    histoire au-delà de historyCap — granularité BARRE (r9 ; staleHistory est par PAGE)
  readonly histConflicts: number; //   même t re-vu dans l'HISTOIRE avec contenu différent (région NON encore émise — dans la région émise, l'anneau prime r7)
  readonly overlapDeduped: number; //  chevauchement bénin : histoire couverte par le live bufferisé, ou re-livraison IDENTIQUE d'un bucket émis (premier émis tient)
  readonly lateDropped: number; //     barre live t ≤ lastEmitted jamais émise telle quelle (phase live, entrée de seam r3, flush du seal r6) — I2
  readonly staleHistory: number; //    page d'histoire arrivée APRÈS le seal (périmée)
  readonly qualityFlags: number; //    bucket DÉJÀ ÉMIS ≠ backfill (barre close incomplète §7.3)
  readonly gapDropped: number; //      barre d'histoire d'un bucket PROUVÉ jamais émis (trou passé DANS la fenêtre d'anneau) — jamais insérée rétroactivement (I3, r7)
  readonly unverifiable: number; //    bucket ≤ lastEmitted sous un anneau PLEIN : émis-puis-évincé OU trou ancien — INDÉCIDABLE (honnête ; anneau non plein ⇒ tout miss est décidable, r8)
  readonly healSeams: number; //       coutures de reprise (onGap)
}

export interface SpliceMachine {
  /** Une barre CLOSE arrive du fold live (N8). En seam : bufferisée (débordement ⇒ auto-seal,
   * les émissions du seal sont RENDUES). En live : passe-through strictement croissant. */
  onLiveBar(bar: WireValue): readonly SpliceBar[];
  /** Une page de backfill arrive (ordre LIBRE — le backfill est arrière). En live : périmée. */
  onHistoryPage(bars: readonly WireValue[]): void;
  /** Coud : émet histoire(lastEmitted, watermark) triée + buffer live TRIÉ dédupliqué (r13) ; ⇒ 'live'. */
  sealSeam(): readonly SpliceBar[];
  /** Reprise après coupure : ré-ouvre la couture (l'hôte N11 bâtit auto-history(downtime)
   * avec lastEmittedT() ; le PROCHAIN sealSeam recoud). */
  onGap(): void;
  phase(): 'seam' | 'live';
  lastEmittedT(): number; // -Infinity avant toute émission
  pending(): { readonly liveBuffered: number; readonly historyHeld: number };
  counters(): SpliceCounters;
  /** Les temps de bucket flaggés qualité (borné + DÉDUPLIQUÉ — les excédents sont seulement comptés). */
  flaggedTimes(): readonly number[];
}

export const SPLICE_LIVE_BUF_CAP = 4096;
export const SPLICE_HISTORY_CAP = CAPS.MAX_BARS; // 100k — miroir maxBarsPerRequest (N7 §7.3)
export const QUALITY_RING_K = 512;
export const FLAGGED_TIMES_CAP = 64;

/** Signature de qualité d'une barre : canonique, lanes num|Dec confondues (A11 : toStringDec,
 * jamais un collapse f64). Champs CANONIQUES §7.3 seuls (open/high/low/close/volume) — les
 * extras (side/id, et le n interne N8) ne participent pas à la comparaison de contenu.
 * INJECTIVE par segment : les strings sont LONGUEUR-PRÉFIXÉES (un « | » injecté ne forge
 * jamais une égalité inter-champs, r8) ; les autres segments ne contiennent pas « | ».
 * Hors-canon (asBar ne valide qu'openTime) : bool → 'b'+v, autres classes → TAG DE CLASSE
 * borné (A12 — la divergence INTRA-classe exotique reste hors-signature ; les barres
 * gate-valides n'en portent pas, r7). Un Dec FORGÉ hors A11 (scale ∉ 0..38 entier) ne passe
 * JAMAIS à toStringDec (padStart(scale) throw sur ∞/2^30, méga-signature sur 1e6 — hors
 * contrat decimal.ts) : jeton fail-closed borné par l'entrée, divergence préservée (r8). */
function barSig(b: SpliceBar): string {
  const s = (v: WireValue): string => {
    if (typeof v === 'number') return String(v);
    if (isDec(v)) {
      const d = v as Dec;
      if (Number.isInteger(d.scale) && d.scale >= 0 && d.scale <= 38) return 'd' + toStringDec(d);
      return 'dX' + String(d.unscaled) + '@' + String(d.scale); // Dec insain : total, O(entrée)
    }
    if (v === null) return 'na';
    if (typeof v === 'string') return 's' + v.length + ':' + v;
    if (typeof v === 'boolean') return 'b' + v;
    return '?' + (Array.isArray(v) ? 'arr' : typeof v);
  };
  return `${b.openTime}|${s(b.open ?? null)}|${s(b.high ?? null)}|${s(b.low ?? null)}|${s(b.close ?? null)}|${s(b.volume ?? null)}`;
}

export function makeSplice(opts?: { liveBufCap?: number; historyCap?: number }): { ok: SpliceMachine } | { err: readonly string[] } {
  const liveBufCap = opts?.liveBufCap ?? SPLICE_LIVE_BUF_CAP;
  const historyCap = opts?.historyCap ?? SPLICE_HISTORY_CAP;
  const e: string[] = [];
  if (!Number.isInteger(liveBufCap) || liveBufCap < 1 || liveBufCap > SPLICE_LIVE_BUF_CAP) e.push(`liveBufCap invalide (1..${SPLICE_LIVE_BUF_CAP})`);
  if (!Number.isInteger(historyCap) || historyCap < 1 || historyCap > SPLICE_HISTORY_CAP) e.push(`historyCap invalide (1..${SPLICE_HISTORY_CAP})`);
  if (e.length > 0) return { err: e };

  let phase: 'seam' | 'live' = 'seam';
  let lastT = -Infinity;
  const liveBuf: SpliceBar[] = [];
  const hist: SpliceBar[] = [];
  // anneau de signatures des K dernières barres ÉMISES (t → sig) — la mémoire de qualité
  const ring = new Map<number, string>();
  const ringOrder: number[] = [];
  let ringAt = 0;
  let ringEvicted = false; // une éviction a-t-elle JAMAIS eu lieu ? (r9 : le prédicat de décidabilité — à EXACTEMENT K émissions le buffer est à capacité mais rien n'a été évincé)
  const flagged: number[] = [];
  const c = {
    malformedBars: 0, seamOverflow: 0, histOverflow: 0, histConflicts: 0, overlapDeduped: 0,
    lateDropped: 0, staleHistory: 0, qualityFlags: 0, gapDropped: 0, unverifiable: 0, healSeams: 0,
  };

  const ringAdd = (b: SpliceBar): void => {
    if (ringOrder.length < QUALITY_RING_K) { ringOrder.push(b.openTime); }
    else { ring.delete(ringOrder[ringAt]); ringOrder[ringAt] = b.openTime; ringAt = (ringAt + 1) % QUALITY_RING_K; ringEvicted = true; }
    ring.set(b.openTime, barSig(b));
  };
  const emit1 = (out: SpliceBar[], b: SpliceBar): void => { out.push(b); lastT = b.openTime; ringAdd(b); };
  const asBar = (v: WireValue): SpliceBar | null => {
    if (!isObj(v)) return null;
    const t = (v as { openTime?: unknown }).openTime; // le nom CANONIQUE §7.3 (r1)
    if (typeof t !== 'number' || !Number.isFinite(t)) return null;
    return v as SpliceBar;
  };
  /** Borne basse de la fenêtre DÉCIDABLE de l'anneau (+∞ si aucune émission — inatteignable
   * en confrontation). JAMAIS ÉVINCÉ ⇒ l'anneau contient TOUTES les émissions ⇒ tout miss
   * est PROUVÉ jamais-émis (−∞, r8 — « émis-puis-évincé » y est impossible ; r9 : le
   * prédicat est « une éviction a eu lieu », PAS « le buffer est à capacité » — à
   * EXACTEMENT K émissions, length === K mais rien n'est encore évincé, la 1re éviction
   * arrive à la K+1e). ÉVINCÉ ⇒ la plus ancienne retenue est l'entrée à ringAt (la
   * prochaine évincée) ; t d'émission strictement croissant ⇒ couverture
   * [ringOldest, lastEmitted] SANS trou d'émission : un miss ≥ ringOldest est PROUVÉ
   * jamais-émis (r7). */
  const ringOldest = (): number => (ringOrder.length === 0 ? Infinity : !ringEvicted ? -Infinity : ringOrder[ringAt]);
  /** Une barre pour un bucket ≤ lastEmitted : confrontation de qualité (jamais ré-émise). */
  const qualityCheck = (b: SpliceBar): void => {
    const sig = ring.get(b.openTime);
    if (sig === undefined) {
      // miss d'anneau (r7) : DANS la fenêtre couverte ⇒ bucket PROUVÉ jamais émis (trou passé
      // de la région scellée — droppé+compté, jamais inséré rétroactivement I3) ; SOUS la
      // fenêtre ⇒ émis-puis-évincé ou trou ancien — indécidable, honnête.
      if (b.openTime >= ringOldest()) c.gapDropped++; else c.unverifiable++;
      return;
    }
    if (sig === barSig(b)) { c.overlapDeduped++; return; } // chevauchement bénin
    c.qualityFlags++; //  barre close INCOMPLÈTE détectée (§7.3) — comptée, jamais acceptée
    // dédup (scan borné ≤ 64) : un bucket re-conflictuel à CHAQUE guérison ne mange pas le
    // cap ni ne fait sur-compter les buckets distincts au consommateur télémétrie (r6)
    if (flagged.length < FLAGGED_TIMES_CAP && !flagged.includes(b.openTime)) flagged.push(b.openTime);
  };

  const seal = (): readonly SpliceBar[] => {
    const out: SpliceBar[] = [];
    // frontière de la région DÉJÀ scellée AVANT ce seal (r7) : en-deçà, toute copie est une
    // re-livraison d'une région émise (l'anneau prime — et l'anneau n'est pas encore pollué
    // par CE seal, les émissions viennent après dans l'ordre trié) ; au-delà, la région est
    // FRAÎCHE (la dédup intra-histoire premier-gagne s'applique, histConflicts).
    const sealedT = lastT;
    // watermark = plus ancien élément bufferisé (§7.3) ; +∞ si le live n'a encore rien donné
    let watermark = Infinity;
    for (const b of liveBuf) if (b.openTime < watermark) watermark = b.openTime;
    // histoire : triée croissante, premier-gagne par t (conflit de contenu ⇒ histConflicts)
    hist.sort((a, b) => a.openTime - b.openTime);
    let prevT = NaN;
    let prevSig = '';
    for (const b of hist) {
      // TOUTE copie ≤ sealedT voit l'anneau — AVANT la dédup intra-histoire (r7 : sinon un
      // dup de pages chevauchantes MASQUAIT une close incomplète divergente — seule la 1re
      // copie triée était confrontée, la 2e ne voyait que la 1re ⇒ histConflicts sans
      // qualityFlag). histConflicts garde la région FRAÎCHE (> sealedT) de CE seal.
      if (b.openTime <= sealedT) { qualityCheck(b); continue; } // région scellée (guérison) — jamais ré-émis
      if (b.openTime === prevT) { if (barSig(b) !== prevSig) c.histConflicts++; continue; } // dup intra-histoire (région fraîche)
      prevT = b.openTime; prevSig = barSig(b);
      if (b.openTime >= watermark) { c.overlapDeduped++; continue; } // couvert par le live bufferisé
      emit1(out, b);
    }
    // live bufferisé : TRIÉ croissant (r13 — le flush à l'ordre d'ARRIVÉE perdait un bucket
    // backfillé : l'histoire ≥ watermark s'efface au profit du live, mais un live désordonné
    // jamais-émis tombait « tardif » ⇒ NI l'un NI l'autre n'émettait ; le tri émet TOUT
    // bucket bufferisé — live monotone en-contrat ⇒ ordre inchangé, byte-identique ; tri
    // STABLE ⇒ même-t garde l'ordre d'arrivée, le premier arrivé TIENT). Un t ≤ lastEmitted
    // résiduel est un DUP intra-live (l'histoire s'arrête < watermark ≤ tout le buffer, r6) :
    // bucket ÉMIS ⇒ confrontation qualité (identique = bénin, DIFFÉRENT = flag — une révision
    // live d'une close ne passe jamais en silence) ; anneau évincé ⇒ tardif. I2 tient.
    liveBuf.sort((a, b) => a.openTime - b.openTime);
    for (const b of liveBuf) {
      if (b.openTime <= lastT) { if (ring.has(b.openTime)) qualityCheck(b); else c.lateDropped++; continue; }
      emit1(out, b);
    }
    liveBuf.length = 0;
    hist.length = 0;
    phase = 'live';
    return out;
  };

  return {
    ok: {
      onLiveBar(v) {
        const b = asBar(v);
        if (b === null) { c.malformedBars++; return []; }
        if (phase === 'live') {
          if (b.openTime <= lastT) { c.lateDropped++; return []; } // I2 : jamais une révision
          const out: SpliceBar[] = [];
          emit1(out, b);
          return out;
        }
        // r3 : une barre live PÉRIMÉE (bucket ≤ lastEmitted — la re-livraison classique de la
        // dernière close au reconnect) est droppée+comptée ICI, symétrique de la phase live
        // (politique de skew §7.3 « tardif ⇒ droppé + compté ») — la bufferiser EMPOISONNAIT
        // le watermark (min du buffer → lastT) et défaussait TOUT le backfill de downtime en
        // « overlapDeduped » : la guérison entière perdue en silence.
        if (b.openTime <= lastT) { c.lateDropped++; return []; }
        if (liveBuf.length >= liveBufCap) { c.seamOverflow++; const out = seal() as SpliceBar[]; // couture qui traîne : AUTO-SEAL
          if (b.openTime > lastT) emit1(out, b); else if (ring.has(b.openTime)) qualityCheck(b); else c.lateDropped++; // r6 : ≡ flush du seal
          return out;
        }
        liveBuf.push(b);
        return [];
      },
      onHistoryPage(bars) {
        if (!Array.isArray(bars)) { c.malformedBars++; return; }
        if (phase === 'live') { c.staleHistory++; return; } // page arrivée après le seal : périmée
        for (const v of bars) {
          const b = asBar(v);
          if (b === null) { c.malformedBars++; continue; }
          if (hist.length >= historyCap) { c.histOverflow++; continue; } // profondeur déclarée
          hist.push(b);
        }
      },
      sealSeam() {
        if (phase === 'live') return []; // idempotent (déjà cousu)
        return seal();
      },
      onGap() {
        if (phase === 'live') { phase = 'seam'; c.healSeams++; } // re-couture §7.3 (idempotent en seam)
      },
      phase() { return phase; },
      lastEmittedT() { return lastT; },
      pending() { return { liveBuffered: liveBuf.length, historyHeld: hist.length }; },
      counters() { return { ...c }; },
      flaggedTimes() { return flagged.slice(); },
    },
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. `aggregate` à seed — l'applieur total (§7.3, recette host-form).
// ════════════════════════════════════════════════════════════════════════════════════════

export const AGGREGATE_MAX_ITEMS = 1 << 20;

/** Applique le fold `aggregate` (seed borné + step PURE host-form — les deux PROPRES,
 * hasOwn r6, et le seed DÉFINI r10 : ni un seed ABSENT ni un `seed: undefined` (∉ WireValue)
 * ne fold en silence — `null` reste le na légal ; le prototype ne fournit rien) sur des
 * items bornés. Une recette qui lève ⇒ err fail-closed (item fautif indiqué) — jamais un
 * crash. Le RETOUR de step est DÉFINI (r12, miroir du seed r10 et du `next` N9 qui valide
 * sa décision) : un `return` oublié ⇒ err à l'item fautif — jamais `{ok: undefined}` ni un
 * fold silencieux depuis undefined. */
export function runAggregate(
  agg: { readonly seed: WireValue; readonly step: (acc: WireValue, item: WireValue) => WireValue },
  items: readonly WireValue[],
): { ok: WireValue } | { err: string } {
  if (!isObj(agg) || !Object.hasOwn(agg, 'seed') || (agg as Record<string, unknown>).seed === undefined || !Object.hasOwn(agg, 'step') || typeof agg.step !== 'function') return { err: 'aggregate : {seed DÉFINI, step(fonction pure)} PROPRES attendus (§7.3)' };
  if (!Array.isArray(items)) return { err: 'aggregate : items — liste attendue' };
  if (items.length > AGGREGATE_MAX_ITEMS) return { err: `aggregate : trop d'items (${items.length} > ${AGGREGATE_MAX_ITEMS})` };
  let acc = agg.seed as WireValue;
  for (let i = 0; i < items.length; i++) {
    try { acc = agg.step(acc, items[i]); } catch { return { err: `aggregate : la recette step a levé à l'item ${i} (contrat pure/totale violé)` }; }
    if (acc === undefined) return { err: `aggregate : la recette step a rendu undefined à l'item ${i} (∉ WireValue — return oublié ?)` }; // r12
  }
  return { ok: acc };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. Estampillage de tag (B,Q) const-foldé (§7.3 + asset-currency §4.4).
// ════════════════════════════════════════════════════════════════════════════════════════

/** meta host-form d'un producteur `net:source` — LITTÉRAUX STATIQUES seulement (le
 * const-fold ; une clé dynamique côté ANALYSE retombe sur ⊤ en amont). */
export interface SourceMeta {
  /** Le variant v1 (§7.3/asset-currency §4.4) : `Index` (le DÉFAUT) | `Venue` | `Fx` |
   * `Metric` — r4 : la branche PRIX est le DÉFAUT (« le fx UNIQUEMENT par Fx, le metric
   * UNIQUEMENT par Metric, jamais par défaut » §4.4 ⇒ tout kind ∉ {Fx, Metric} produit
   * price[B,Q]) ; le set est EXTENSIBLE ADDITIVEMENT (Spot/Perp/Synthetic futurs §4.2 —
   * price-producteurs par la même règle de défaut). */
  readonly kind: 'Index' | 'Venue' | 'Fx' | 'Metric';
  readonly base?: string; //   littéral statique (ex. 'BTC') — jamais parsé du fil (A12)
  readonly quote?: string; //  littéral statique (ex. 'USDT')
  readonly venue?: string; //  identité, JAMAIS la clé de cache (§7.3)
  readonly metricId?: string; // pour kind='Metric' (série hors-prix RÉSERVÉE-INERTE v1)
}

/** Le descripteur d'estampillage consommé au seuil `toSource` (TEA) : les colonnes prix
 * reçoivent `price`, volume reçoit `volume`, un producteur Fx reçoit `fx` (quote au
 * NUMÉRATEUR — l'orientation de la dérivation lang §8.5c). `top` = défaut sûr
 * price[⊤base,⊤quote] (meta absente/dynamique) ; `inert` = AUCUN tag (Metric v1). */
export type TagStamp =
  | { readonly tag: 'price'; readonly base: string; readonly quote: string } // price[B,Q] + volume[B]
  | { readonly tag: 'fx'; readonly num: string; readonly den: string } //       fx[quote/base]
  | { readonly tag: 'top' } //                                                   price[⊤,⊤] (défaut sûr)
  | { readonly tag: 'inert' }; //                                                Metric : hors-prix, aucun tag

const isLit = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 32;

/** Const-fold PUR : meta → TagStamp. JAMAIS un parse d'un symbole de fil (A12 — l'identité
 * est DÉCLARÉE en meta, les codecs sont tag-transparents). Total. */
export function stampTag(meta: unknown): TagStamp {
  if (!isObj(meta)) return { tag: 'top' }; //          meta absente/malformée → défaut sûr
  const m = meta as Partial<SourceMeta>;
  if (typeof m.kind !== 'string' || m.kind.length === 0) return { tag: 'top' }; // kind malformé → défaut sûr
  if (m.kind === 'Metric') return { tag: 'inert' }; // hors-prix RÉSERVÉ-INERTE v1 (jamais un tag de prix)
  if (m.kind === 'Fx') {
    return isLit(m.base) && isLit(m.quote) ? { tag: 'fx', num: m.quote, den: m.base } : { tag: 'top' }; // fx[Q/B] — quote au NUMÉRATEUR
  }
  // r4 : la branche PRIX est le DÉFAUT du variant (§4.4 : Index (défaut)/Venue v1, Spot/Perp/
  // Synthetic extensibles) — l'ancien pivot sur 'Spot' (extension FUTURE) rendait le tag
  // INERTE pour les deux seuls kinds-prix v1 ⇒ price[⊤,⊤] partout ⇒ sûreté-unités désactivée.
  return isLit(m.base) && isLit(m.quote) ? { tag: 'price', base: m.base, quote: m.quote } : { tag: 'top' };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. Clé de cache (§7.3) — id+tf+plage+version, JAMAIS l'identité (B,Q,venue).
// ════════════════════════════════════════════════════════════════════════════════════════

/** Clé DÉTERMINISTE du cache d'historique : ancrée sur l'`id` host-unique + tf + plage +
 * version-de-schéma. Le triplet (B,Q,venue) n'y entre JAMAIS (il collisionne : indice maison
 * vs flux brut — §7.3). null si un composant est invalide (fail-closed, jamais une clé vague). */
export function cacheKey(id: string, tfMs: number, fromMs: number, toMs: number, schemaVersion: number): string | null {
  if (typeof id !== 'string' || id.length === 0 || id.length > 256) return null;
  if (!Number.isInteger(tfMs) || tfMs < 1 || tfMs > CAPS.DURATION_MS) return null;
  if (!Number.isSafeInteger(fromMs) || !Number.isSafeInteger(toMs) || fromMs < 0 || fromMs > toMs) return null;
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 0) return null;
  // INJECTIVE quel que soit le contenu de l'id : le suffixe « tf:<int> r:<int>-<int> v:<int> »
  // (champs RÉELLEMENT digit-only, r6 : entiers SÛRS ≥ 0 — l'époque ms n'est jamais négative
  // ici, et un entier non-sûr rendrait l'exposant « 1e+21 » ; séparateurs fixes) se re-parse
  // SANS ambiguïté depuis la DROITE ⇒ deux tuples distincts ne produisent jamais la même clé.
  return `src:${id} tf:${tfMs} r:${fromMs}-${toMs} v:${schemaVersion}`;
}
