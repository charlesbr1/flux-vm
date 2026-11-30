// src/layout/db-writer.ts — Palier 0: the single-writer persistence discipline (P-LM · T1).
//
// DESIGN-liquid-layout-engine §13bis (« Écriture sous lock ») + §20 palier 0: persistence has
// ONE writer from the FIRST byte ever written — even single-window. The full hub (SharedWorker,
// presence, rebase distribution) is palier 7; this module is the durable heart it will sit on:
// fenced writes, the PINNED compaction protocol, and boot-time replay.
//
// Contract decisions this module pins:
//  · FENCING IS THE MECHANISM, NOT A CONVENTION. A writer only exists while it holds the
//    `wos-db-writer` lock (Web Locks in the browser — INJECTED here as `WriterLockHost`, so
//    the node gate runs on the reference in-memory host). `openDbWriter` returns null when the
//    lock is already held (the caller stays a reader); losing the lock later (steal — the
//    §13bis soft-drain/supersession path) FENCES the writer: every subsequent write throws a
//    deterministic `FencedError`, never a silent half-write.
//  · THE COMPACTION PROTOCOL IS PINNED (§13bis): append command log → write snapshot(revS) →
//    truncate log ≤ revS. A crash between any two steps leaves a state boot() repairs by
//    construction: the snapshot is authoritative up to its rev and the log TAIL (rev >
//    snapshot.rev) replays idempotently — leftover records ≤ revS are SKIPPED, never
//    re-applied.
//  · REVS ARE THE CALLER'S (the hub-to-be stamps them); the writer VALIDATES strict
//    monotonicity (+1) — a gap or repeat is a second-writer symptom the lock should have made
//    impossible, so it fails loud (belt to the fencing braces). The +1 cursor advances AT
//    ISSUE (`issuedRev`), separately from the durability watermark: the §13bis applied/durable
//    model invites the caller to PIPELINE persists without awaiting each — a legitimate
//    single writer firing rev n and n+1 back-to-back must never read as « a second writer ».
//  · APPLIED vs DURABLE (§13bis two-level durability): applying is the STORE owner's business
//    (in memory, instantly); `persist()` resolves when the record is DURABLY written —
//    `lastDurableRev()` is the watermark the §13bis in-flight ring purges against.
//  · COMPACTION IS THE CALLER'S POLICY (« snapshot compacté sur idle ») — the writer exposes
//    `logSizeSinceSnapshot()` and the `compact(state, rev)` primitive; it never owns a timer
//    or the live state.
//  · Replay TOLERANCE + REPAIR: boot() folds the tail through the store's tryApplyCommand —
//    a refused record is DROPPED and REPORTED, never a crash at startup; a REV GAP in the
//    tail (the scar of a failed append) ends the valid prefix — everything past it drops.
//    When anything dropped, boot REPAIRS: snapshot(the prefix state, at max-rev-seen) then
//    truncate — burning the torn revs so they can never collide with future appends (a naive
//    gap-skip leaves orphans that read as numerically-contiguous at the NEXT boot). The
//    dropped commands converge by §13bis re-submission under fresh revs.
//  · FAIL-STOP: an appendLog failure (quota, tx abort) fences the writer — a torn journal
//    writer is dead; the successor reboots through the repair path. The durability watermark
//    advances CONTIGUOUSLY through a resolved-set (out-of-order resolutions wait for their
//    predecessors) — a resolved rev past a hole must never let the §13bis purge eat an
//    unjournaled command.
//  · Everything is injected (store, lock host, initial-state factory = the migration seam);
//    reference in-memory implementations ship HERE (the reference-host pattern) — the browser
//    glue lands with the integration palier (IndexedDB + navigator.locks), never in wave 1.

import type { LayoutCommand, LayoutState } from './layout-store.ts';
import { tryApplyCommand, isProvenNewerSchema } from './layout-store.ts';
import { isInterpretableCommand, isDurableRev } from './hub-protocol.ts';
export { isDurableRev };  // [R40] le juge vit en hub-protocol (le client le partage) — ré-exporté pour les importeurs existants

/** [R38] a log RECORD is disk bytes too — the door p13 built covers the SNAPSHOT rev, and the
 *  record rev flowed in raw. Measured: rev '3' (a string — a legal IDB key) became core.rev(),
 *  the first legal gesture committed rev '31' (string concat), the p12 repair CEMENTED
 *  {rev:'3'} to disk, the snapshot door then read it as rotten ⇒ absent ⇒ the next boot served
 *  initial() over an EMPTIED journal: TOTAL silent state loss with dropped=[] (a "clean" boot).
 *  rev 1e21 froze the commit rev forever (1e21+1 === 1e21). And a null/undefined ENVELOPE
 *  dereferenced before every belt — a permanent brick, the exact class [R37] closed one level
 *  down at record.cmd. A record that is not {rev: uint, cmd: …} is not a record. */
/** [R39] LE juge unique d'un scalaire rev/ligne venu du DISQUE : un uint SÛR. Deux portes
 *  divergeaient — la porte SNAPSHOT disait `Number.isInteger`, la porte RECORD disait
 *  `isSafeInteger` : un snapshot `{rev: 1e21}` passait la première et gelait le curseur
 *  (`1e21+1 === 1e21`) — le writer écrivait alors un record que SA PROPRE porte de record
 *  classerait déchiré au boot suivant : chaque geste perdu en silence à chaque rechargement,
 *  brique permanente annoncée « dropped=1 » comme une saleté venue d'ailleurs. Le juge
 *  isDurableRev vit en hub-protocol depuis [R40] (le client le partage). */
export const isLogRecordShaped = (r: unknown): r is LogRecord =>
  typeof r === 'object' && r !== null && isDurableRev((r as { rev?: unknown }).rev);

/** [R38] the HIGHEST rev the disk has ever carried — a property of the STORE, not of a fold.
 *  SSOT because the S3ter adoption check compares it against what the booting hub recorded:
 *  measured, the ephemeral arm recorded its FOLD STOP POINT instead (`readDurableState().rev`),
 *  so any journal whose prefix stops early — a plain rev gap, or the [R37] truncation of an
 *  uninterpretable record — made `adoptDbWriter` answer FORKED although no other writer had
 *  touched the store: the hub auto-superseded, every client saw a history-line regression, and
 *  the realm died. Two names for what must be ONE quantity. Doored like every other read. */
/** Read-only fold of the durable store (no lock, no repair): the reader's view. Same rules as
 *  db-writer.boot — sort by rev, skip ≤ snapshot, a gap ends the valid prefix (the WRITER's
 *  boot burns the torn tail later; a reader silently stops before it). */
export async function readDurableState(store: DurableStore, initial: () => LayoutState): Promise<{ state: LayoutState; rev: number }> {
  const rawSnapshot = await store.readSnapshot();
  // p13 HIGH: same doors as the writer's boot (reader parity) — rotten rev ⇒ snapshot
  // ABSENT; and [R37] (réconcilié avec p13) : un record ININTERPRÉTABLE — kind hors de
  // l'union fermée, ou apply qui jette cru — est un TROU : le lecteur s'arrête AVANT lui
  // (jamais une lecture morte ; le writer brûlera la queue). Un refus de kind CONNU reste
  // un no-op contigu.
  const snapshot = rawSnapshot !== null && isDurableRev(rawSnapshot.rev) ? rawSnapshot : null; // [R39]⇄[p18 MED] union sur le juge SSOT isDurableRev (1e21 gelait rev+1===rev), jamais une re-formulation inline
  // [R38] mêmes portes que le writer (parité lecteur, la loi que [R37] a posée) : l'ENVELOPPE
  // d'un record est douée avant le tri (un record null jetait DANS le comparateur — brique
  // permanente côté writer, et `undefined` divergeait writer/reader parce qu'Array#sort le
  // hisse en fin sans appeler le comparateur), et un rev non-uint ne devient jamais un rev.
  const rawLog = await store.readLog();
  const log = rawLog.filter(isLogRecordShaped).sort((a: LogRecord, b: LogRecord) => a.rev - b.rev);
  let state = snapshot !== null ? snapshot.state : initial();
  let rev = snapshot !== null ? snapshot.rev : 0;
  for (const record of log) {
    if (record.rev <= (snapshot !== null ? snapshot.rev : 0)) continue;
    if (record.rev !== rev + 1) break;               // a hole ends the valid prefix
    if (!isInterpretableCommand(record.cmd)) break;  // [R38] récursif dans les batches
    let r: ReturnType<typeof tryApplyCommand>;       // [R37] uninterpretable = a hole, not a refusal
                                                     //       (db-writer's replay door, reader parity)
    try {
      r = tryApplyCommand(state, record.cmd);
    } catch {
      break;                                         // [R37]+p13 : a raw throw must not crash a reader boot
    }
    if (r.applied) state = r.state;
    rev = record.rev;                                // refused-but-contiguous: rev consumed (db-writer parity)
  }
  return { state, rev };
}

export const durableMaxOf = async (store: DurableStore, from: number = 0): Promise<number> => {
  let max = from;
  for (const r of await store.readLog()) if (isLogRecordShaped(r) && r.rev > max) max = r.rev;
  return max;
};

// ── Records ───────────────────────────────────────────────────────────────────────────────────

export interface LogRecord {
  readonly rev: number;
  readonly cmd: LayoutCommand;
}

export interface SnapshotRecord {
  readonly rev: number;
  readonly state: LayoutState;
  /** [R44] F1 — l'ÉPOQUE de l'écrivain (writer-supplied) : le 2e axe de la loi du store.
   *  Sur la voie legacy le rev est CONSTANT (mesuré : 0,0,0,0 sur 4 générations pendant
   *  que line avance 1,2,3,4) — une loi par-rev seule n'y tire JAMAIS ; c'est la ligne
   *  qui discrimine l'octet tardif d'un mort du geste du successeur. Absent (vieux
   *  disques / vieux builds) = 0 — un vieux build qui compacte sur un disque ligné est
   *  REFUSÉ (dégradation lecteur, même classe adjugée que l'axe writes R42). */
  readonly line?: number;
  /** [R44] F2 — le compteur d'ATTERRISSAGE, ASSIGNÉ PAR LE STORE dans la même écriture
   *  que l'état (le design (b) gravé par p25, livré) : il bouge à CHAQUE snapshot posé,
   *  fenced-proof — la fenêtre [snapshot atterri ; writeMeta d'atterrissage] n'est plus
   *  adoptable (l'éviction/dispose Y EST l'événement qui accorde le lease au lecteur de
   *  writes ; mesuré : empreinte 4-axes immobile, adoption ADOPTE, geste effacé). Les
   *  writers ne l'écrivent JAMAIS (toute valeur fournie est écrasée par le store). */
  readonly seq?: number;
  /** [FENCE] le jeton de l'écrivain qui a ÉMIS ce record (stampé par makeWriter, jamais
   *  par le store). La loi le compare à `meta.fence` par ÉGALITÉ STRICTE : un écrivain
   *  vivant stampe exactement le jeton courant (rien ne le bouge tant qu'il tient le
   *  lock) et passe TOUJOURS ; un mort stampe celui d'avant l'acquisition qui l'a tué et
   *  est refusé TOUJOURS — sans consulter rev, ligne, plafond ni seq. */
  readonly fence?: number;
}

// ── Injected surfaces ─────────────────────────────────────────────────────────────────────────

/** [R42] F4 — L'EMPREINTE NE RECULE JAMAIS, et c'est le STORE qui le tient. Une clôture côté
 *  writer ne peut pas rattraper une écriture DÉJÀ ÉMISE : mesuré sur le host mémoire, un
 *  `openDbWriter` volé PENDANT son `writeMeta` de bump rend bien `null` (le check [R41] F2
 *  marche) et son écriture atterrit QUAND MÊME — {line:2, writes:5} par-dessus le
 *  {line:2, writes:6} du successeur, RESTAURANT l'empreinte d'avant son geste durable. Mon
 *  propre commentaire [R41] promettait « le successeur re-bumpe par-dessus (sur-bump
 *  fail-safe) » : FAUX — les deux writers lisent la MÊME base, calculent la MÊME ligne (l'axe
 *  `line` ne discrimine pas), et le perdant SOUS-compte. L'adoption S3ter relisait alors une
 *  empreinte ÉGALE à sa capture et adoptait : le geste du writer légitime effacé,
 *  superseded=false — l'érasure p19 atteinte PAR la porte qui devait la fermer.
 *  Les deux composantes sont non-décroissantes par construction (`line` bumpe à chaque open,
 *  `writes` à chaque compaction et se REPORTE à l'open), donc un recul est toujours le
 *  symptôme d'un écrivain mort. Pourri = ABSENT = 0 (le juge SSOT isDurableRev) : une meta
 *  illisible ne peut pas bloquer l'époque neuve qui la répare. Les deux stores répondent
 *  d'une seule voix, comme l'append-only-par-rev de [R39]. */
/** [R42] F1 — le print de CIBLE du bump p23 doit être INJECTIF. `JSON.stringify` est un
 *  encodeur LOSSY : NaN et ±Infinity deviennent `null`, une clé à `undefined` DISPARAÎT,
 *  `-0` s'écrit `0` — deux images DIFFÉRENTES au MÊME print, donc l'idempotence-par-cible
 *  BLANCHIT le mouvement qu'elle est chargée de compter (mesuré : rect.x=NaN puis
 *  rect.x=Infinity ⇒ un seul writeMeta, le disque porte B, la comptabilité annonce A,
 *  l'adoption S3ter ADOPTE — l'érasure). Ces valeurs sont ATTEIGNABLES : la porte de rejeu
 *  disque refuse volontairement la forme de fil (isCommandShaped) pour ne pas brûler les
 *  queues ackées des builds passés, donc un `rect.x = NaN` s'applique et vit dans l'état.
 *  ASYMÉTRIE qui dicte le remède : une COLLISION (images ≠, print =) est fail-DANGEREUSE ;
 *  une DIVERGENCE (image =, prints ≠) sur-compte et reste fail-SAFE. Le print est donc
 *  rendu injectif quitte à être bavard — les chaînes sont préfixées pour qu'aucune valeur
 *  encodée ne puisse collisionner avec une chaîne authentique. Comparer par RÉFÉRENCE
 *  serait plus simple ET FAUX : le producteur nommé par p23 (le drain legacy) re-tente avec
 *  un état COALESCÉ FRAIS — chaque tentative re-bumperait, et l'île permanente que [R40]
 *  paie rouvrirait. N'est calculé que sur le chemin d'ÉCHEC (le nominal ne stringifie pas). */
const targetPrint = (rev: number, state: LayoutState): string => {
  // [R43] F4 : TOTAL — JSON.stringify JETTE sur un BigInt, que le REJEU admet DÉLIBÉRÉMENT
  // (porte de rejeu plus laxe que la porte de fil, [R42] F1) et que le disque PORTE
  // (structured clone). Or cet appel vit dans le catch de writeSnapshot : le throw
  // REMPLAÇAIT l’erreur réelle du store (QuotaExceededError lue TypeError), puis le else-if
  // du bump jetait AVANT toute décision — plus JAMAIS de snapshot, même store guéri
  // (mesuré bout-en-bout sur IDB : journal qui ne se tronque plus, re-fold intégral à
  // chaque boot). Une image non-sérialisable n’a PAS d’identité : chaque occurrence est
  // une cible NEUVE (sur-compte fail-safe, le bon côté de l’asymétrie [R42] F1) — et le
  // préfixe NUL-échappé la rend incollisionnable avec un print authentique (qui commence
  // par le rev). Le nominal ne stringifie toujours pas : un état BigInt SE COMPACTE
  // (structured clone) — seul le chemin d’échec passe ici.
  try {
    return `${rev}\u0000${JSON.stringify(state, (_k, v: unknown) =>
      typeof v === 'string' ? `s\u0000${v}`
        : typeof v === 'number' && !Number.isFinite(v) ? `n\u0000${String(v)}`
          : Object.is(v, -0) ? 'n\u0000-0'
            : v === undefined ? 'u\u0000' : v)}`;
  } catch {
    // [R44] F3-LOW : sentinelle PAR REV, STABLE — la version « une cible NEUVE par
    // occurrence » DÉTRUISAIT l’anti-île p23 pour les images non-imprimables (mesuré :
    // 6 re-tentatives identiques = 6 bumps, 0 mouvement de disque réel — l’argument du
    // commentaire contre la comparaison par référence condamnait exactement la
    // sentinelle retenue, et mon commit affirmait « anti-île intacte » : FAUX). Depuis
    // p25 (l’atterrissage re-paie) + [R44] F2 (le seq du store bouge à chaque landing),
    // la distinction entre deux non-imprimables DIFFÉRENTES ne protège plus rien : un
    // atterrissage est TOUJOURS compté par le seq, atomiquement. Stable par rev ⇒ les
    // re-tentatives ne re-bumpent pas ; jamais une collision avec un print authentique
    // (préfixe NUL) ni entre revs.
    return `\u0000unprintable\u0000${rev}`;
  }
};

/** [R46] F1 — LE juge de saturation, UN pour les deux records : l'époque n'est épuisée que
 *  si le MAX des deux lignes du disque touche 2^53−1. Le producteur (open) domine les deux
 *  records depuis [R45] ; ses deux lois doivent voir la même quantité — mesuré sinon :
 *  meta 5 + snapshot MAX ⇒ l'open émet le repli 1 et SA PROPRE loi meta le refuse (brique,
 *  jetée à chaque boot, lock relâché — et lignes [1,1,1,1] servies dans le cas aligné :
 *  la RÉUTILISATION d'époque que s3bis-p3 ferme). Atteignable par un rollback OS du record
 *  RELAXED pendant que la meta STRICT survit (la cible promue R46, modélisée). */
export const epochSaturated = (meta: MetaRecord | null, snap: SnapshotRecord | null): boolean => {
  // [R48] F1 : un record à rev POURRI ne témoigne sur AUCUN axe — même trust boundary que
  // la porte de boot (ABSENT). Mesuré sinon : {rev:3.5, line:MAX} gelait la saturation à
  // VIE (le ré-alignement était gardé par isDurableRev(rev), la réparation par dropped>0
  // — journal vide sur la voie legacy ⇒ aucune ne tirait : [1,1,1,1,1,1] et S3ter morte).
  const s = snap !== null && isDurableRev(snap.rev) ? snap : null;
  const metaLine = meta !== null && isDurableRev(meta.line) ? meta.line : 0;
  const snapLine = s !== null && isDurableRev(s.line) ? s.line : 0;
  return Math.max(metaLine, snapLine) === Number.MAX_SAFE_INTEGER;
};

/** [RV3] F1 — LA préservation du jeton, partagée par les DEUX stores (leçon 35 : jamais
 *  deux formulations d'une même porte — IDB avait `Number.isSafeInteger`, le miroir
 *  `isDurableRev` : un jeton NÉGATIF aurait été préservé d'un côté et pas de l'autre,
 *  la classe deux-portes [R39] payée 4 fois dans cette campagne). Le jeton appartient au
 *  DISQUE : une écriture qui n'en porte pas ne peut pas l'effacer. */
export const metaPreservingFence = (prev: MetaRecord | null, next: MetaRecord): MetaRecord => {
  const keep = fenceOf(prev);
  return fenceOf(next) !== 0 || keep === 0 ? next : { ...next, fence: keep };
};
/** [RV3] F1 — LA voix de la loi meta, partagée par les DEUX stores (INV-10.5 : mêmes
 *  messages au préfixe près ; l'ajout de l'axe du jeton les avait fait diverger). */
export const metaVetoMessage = (prev: MetaRecord | null, next: MetaRecord): string =>
  `writeMeta: {line:${next.line}, writes:${next.writes ?? 0}, fence:${next.fence ?? 0}} regresses on {line:${prev?.line}, writes:${prev?.writes ?? 0}, fence:${prev?.fence ?? 0}} — a dead writer's late write?`;

export const metaRegresses = (prev: MetaRecord | null, next: MetaRecord, snap: SnapshotRecord | null): boolean => {
  if (prev === null) return false;
  const prevLine = isDurableRev(prev.line) ? prev.line : 0;
  const prevWrites = isDurableRev(prev.writes) ? prev.writes : 0;
  const nextLine = isDurableRev(next.line) ? next.line : 0;
  const nextWrites = isDurableRev(next.writes) ? next.writes : 0;
  // [RV3] F1 (LA RACINE des quatre findings du round) — LE JETON A UNE LOI DE STORE.
  // Le jeton avait une loi de RECORD (snapshotVeto, égalité, en tête) et AUCUNE loi ICI :
  // or le writer RE-STAMPE son jeton dans chacun de ses trois writeMeta, donc l'octet meta
  // TARDIF d'un mort y réécrivait le SIEN — périmé — et `metaRegresses` ne jugeait que
  // `line` (ÉGALE sous adoption, par contrat INV-8.14) et `writes` (qui AVANCE) : accepté.
  // Le jeton du disque RECULAIT, et le porteur du jeton COURANT se faisait alors refuser
  // par sa propre loi (mesuré : promotion S3ter perdue en un coup ; et 4/4 re-tentatives
  // refusées à vie sur la branche same-target p25, qui n'écrit jamais la meta). C'est la
  // 22e leçon appliquée à MON axe : « une clôture ne rattrape pas un octet ÉMIS — la
  // monotonie appartient au STORE » ([R42] F4), que j'avais lue sans l'appliquer.
  // MONOTONE ici (et non l'ÉGALITÉ du record) : le writer vivant re-stampe le MÊME jeton
  // (égal ⇒ passe) et seule une acquisition le fait monter ; échappement de saturation PAR
  // AXE, comme `writes` ([R43] F3 — sinon le repli légal de nextFenceFrom briquerait).
  // Tier LEGACY : un writeMeta SANS jeton ne juge rien ici — mais il ne peut pas non plus
  // EFFACER le jeton du disque, le store le préserve (voir writeMeta des deux stores).
  // [SEAM] LA LOI DE LA META, RÉDUITE À UNE ÉGALITÉ. Depuis que l'acquisition est une
  // opération ATOMIQUE du store (`acquireEpoch`), plus aucun writer ne CALCULE de jeton :
  // le seul `writeMeta` qui existe est celui d'un writer qui RE-STAMPE le sien (le bump de
  // `writes` de compact). Donc « le jeton de l'écrivain est celui du disque » — un point.
  // Tout le reste (le CAS ±1, les deux sens du mouvement de ligne, l'autorité du tier
  // legacy, le perdant-qui-se-re-tente) était la rançon d'un jeton calculé par le writer :
  // cinq fenêtres, cinq rounds. Sans calcul, sans intervalle, sans cas.
  // Tier LEGACY conservé : un vieux build n'appelle pas `acquireEpoch` ; il n'a donc aucune
  // AUTORITÉ pour bouger la ligne d'un disque jetonné (dégradation déjà adjugée [R44] F1),
  // et son écriture sans jeton n'efface pas celui du disque (`metaPreservingFence`).
  const prevFence = fenceOf(prev);
  const nextFence = isDurableRev(next.fence) ? next.fence : 0;
  const fenceMismatch = nextFence !== 0 && nextFence !== prevFence;
  const legacyLineMove = nextFence === 0 && prevFence !== 0 && nextLine !== prevLine;
  const lineJumpWithoutFence = fenceMismatch || legacyLineMove;
  // [R43] F3 : un axe SATURÉ (2^53−1 — successeur IRREPRÉSENTABLE au juge) n’a plus
  // d’intérieur à protéger — la loi admet le repli de CET axe (l’open et la compaction
  // repartent à 1), sinon une valeur que le juge déclare LÉGALE brique le disque À VIE
  // (mesuré : readOnly=true à chaque boot, à jamais — avant R42 la même graine
  // s’auto-réparait ; « pourri = ABSENT = 0 » couvrait l’illisible, pas le
  // lisible-mais-saturé : classe énumération-au-lieu-de-liste-blanche [R40]). Le repli
  // est PAR AXE : la saturation de `line` n’ouvre rien à `writes`, ni l’inverse.
  // [R46] F1 : l'échappement de saturation lit LES DEUX records (epochSaturated) — la
  // version mono-record (prevLine !== MAX) était copiée d'un monde où prev et la source
  // du repli étaient le MÊME record ; depuis la domination [R45] le repli peut venir du
  // SNAPSHOT saturé pendant que la meta est basse. L'axe writes reste mono-record (une
  // seule source, un seul référentiel — pas de jumeau à consulter).
  const lineRegresses = nextLine < prevLine && !epochSaturated(prev, snap);
  const writesRegresses = nextWrites < prevWrites && prevWrites !== Number.MAX_SAFE_INTEGER;
  return lineRegresses || writesRegresses || lineJumpWithoutFence;
};

/** [R43] F1 — la loi du STORE portée à l’axe SNAPSHOT (la 44e leçon appliquée aux DONNÉES,
 *  pas seulement à l’empreinte) : un snapshot dont le rev RECULE strictement est l’écriture
 *  tardive d’un writer volé/fencé — la servir restaurerait l’image d’avant les gestes
 *  durables du successeur (mesuré : rev 8 → 5, gestes effacés, boot suivant dropped=0,
 *  « boot propre » sur un rollback silencieux — le FencedError du perdant PROUVE que la
 *  clôture [R41] F2 a constaté la perte sans rien rattraper : l’octet était émis). ÉGAL
 *  passe : la re-tentative same-rev du drain legacy (p23 — image coalescée fraîche au
 *  bootRev CONSTANT) est un mouvement LÉGAL que l’axe `writes` compte par ailleurs. Pourri
 *  = ABSENT = 0, même trust boundary que la porte de boot ; et c’est CETTE loi qui rend le
 *  truncateLog tardif d’un mort inoffensif PAR PREUVE (il n’efface que des revs qu’un
 *  snapshot jamais-régressé couvre déjà). */
/** [SPEC-ATK F6] l'AXE du refus — la loi rend l'axe pour que la voix puisse le nommer sans
 *  re-formuler le jugement (deux arbres de décision divergeraient : classe deux-portes
 *  [R39]). `snapshotRegresses` reste le juge booléen historique (wrapper). */
export type SnapshotVetoAxis = 'fence' | 'ceiling' | 'rev' | 'line' | 'seq';
/** [FENCE] le jeton COURANT du disque (porte SSOT — pourri = ABSENT, INV-2.1). */
export const fenceOf = (meta: MetaRecord | null): number =>
  meta !== null && isDurableRev(meta.fence) ? meta.fence : 0;
/** [FENCE] le successeur du jeton, produit par le STORE à chaque acquisition. Repli à 1 à
 *  saturation : SANS danger ici (contrairement à `line` [R43] F3), parce que la loi est
 *  une ÉGALITÉ — après un repli le jeton courant est 1, l'écrivain vivant stampe 1 et
 *  passe, et TOUT ce qui porte un autre jeton (y compris 2^53−1) est refusé. */
export const nextFenceFrom = (prevFence: number): number => (isDurableRev(prevFence + 1) ? prevFence + 1 : 1);
export const snapshotVeto = (prev: SnapshotRecord | null, next: SnapshotRecord, meta: MetaRecord | null): SnapshotVetoAxis | null => {
  // ── [FENCE] LA loi de clôture, en TÊTE et en UNE comparaison ────────────────────────
  // Un écrivain vivant stampe EXACTEMENT le jeton que le store lui a assigné à sa prise
  // de rôle, et rien ne peut le bouger tant qu'il tient le lock (seule une ACQUISITION le
  // bumpe — et une acquisition, c'est précisément ce qui le tue). Donc : le vivant passe
  // toujours, le mort est refusé toujours, sans consulter aucun autre axe. C'est le
  // remède structurel aux 22 « défauts dans le fix » : les axes de substitution (rev
  // gelé sur la voie legacy, ligne gelée sous adoption, plafond, CAS) avaient chacun un
  // angle mort, et chaque round trouvait une NOUVELLE intersection de ces angles. Un
  // jeton d'identité n'a pas d'angle mort : il ne dépend ni du rev, ni de la ligne, ni de
  // l'ordre d'atterrissage, ni de l'état du disque.
  // ÉGALITÉ, pas monotonie : un jeton SUPÉRIEUR au courant n'a aucun producteur légitime
  // (le store bumpe la meta AVANT de servir) — ça ferme d'un coup ce que le PLAFOND [R47]
  // fermait par un axe séparé, et sans la brique de saturation ([R43] F3 : après un repli
  // à 1, un mort porteur de 2^53−1 est refusé, là où une monotonie l'aurait admis).
  // Tier LEGACY : jeton absent des deux côtés (vieux disque, vieux build, fixture qui
  // modélise un monde pré-jeton) ⇒ la loi CÈDE aux axes de substitution ci-dessous, qui
  // gardent toute leur valeur là où le jeton n'existe pas.
  const metaFence = fenceOf(meta);
  const nextFence = isDurableRev(next.fence) ? next.fence : 0;
  if (nextFence !== 0 && nextFence !== metaFence) return 'fence';
  // [R48] F3 : le PLAFOND s'applique AUSSI au premier record (prev === null) — un premier
  // record au-dessus de la meta n'a pas plus de producteur légitime qu'un second (mesuré :
  // après une session de guérison SANS compact, record null ⇒ le poison {line:MAX}
  // échappait au plafond et la ligne 1 était servie DEUX fois). Et [R48] F1 : un record
  // à rev POURRI ne témoigne pas (p = null) — mais le plafond, lui, tire quand même.
  const metaLineCap = meta !== null && isDurableRev(meta.line) ? meta.line : 0;
  const nextLineCap = isDurableRev(next.line) ? next.line : 0;
  if (nextLineCap > metaLineCap) return 'ceiling';
  const p = prev !== null && isDurableRev(prev.rev) ? prev : null;
  if (p !== null) {
    const prevRev = p.rev;
    const nextRev = isDurableRev(next.rev) ? next.rev : 0;
    // [R44] F1 (classe loi-sur-un-seul-axe [R43], payée un round plus tard) : le rev seul ne
    // discrimine RIEN sur la voie legacy (bootRev constant — rev du snapshot 0,0,0,0 mesuré
    // sur 4 générations) : l'octet tardif d'un writer fencé atterrissait à rev ÉGAL et
    // effaçait le geste durable du successeur, empreinte 4-axes IMMOBILE, adoption ADOPTE.
    // Le 2e axe est la LIGNE (l'époque discrimine le mort du successeur là où le rev est
    // gelé) ; même repli de saturation PAR AXE que metaRegresses [R43] F3 (l'open replie à
    // 1 après 2^53−1 — la loi l'admet, sinon la brique). Le rev, lui, n'a PAS de clause de
    // saturation : aucun producteur ne replie les revs, et aucune brique n'existe (à rev
    // saturé la compaction continue à rev ÉGAL — seule persist refuse, honnêtement, R41 F5).
    const prevLine = isDurableRev(p.line) ? p.line : 0;
    const nextLine = nextLineCap;
    const metaLine = metaLineCap;
    if (nextRev < prevRev) return 'rev';
    // [R46] F1+F3 : la loi CÈDE quand le disque porte la SIGNATURE DE WRAP/ROT — une meta
    // STRICTEMENT sous la ligne du record (metaLine < prevLine). En régime normal la meta
    // domine toujours le record (l'open bumpe la meta au-dessus de tout ce qu'il domine) ;
    // les seules façons d'atteindre meta < record sont le repli d'époque (l'open a écrit
    // {line:1} par-dessus une meta saturée — F1) et la meta POURRIE lue 0 sous un record
    // ligné (F3, la session de convalescence R45) : dans les deux cas REFUSER perdait
    // chaque geste de la session EN SILENCE (readOnly=false, flush résolu — mesuré). La
    // fenêtre cédée vit UNE session (le premier compact re-aligne record et meta) ;
    // l'écriture tardive d'un mort y reste bornée par l'axe REV, par le PLAFOND, et
    // depuis [SPEC-ATK F1] par l'axe SEQ (le CAS ferme le same-rev d'un producteur mort).
    // [R47] F1 : PLAFOND — un snapshot dont la ligne DÉPASSE la meta courante n'a AUCUN
    // producteur légitime (l'open écrit la meta AVANT de servir ; compact et réparation
    // écrivent line === meta.line) : c'est l'octet tardif d'un writer d'AVANT le repli
    // (mesuré : un franchissement LÉGAL de frontière + son byte de compaction déjà émis =
    // record empoisonné à 2^53−1 À VIE, lignes [1,1,1,1,1,1], promotion S3ter morte —
    // fourche à CHAQUE hand-off). Et la clause d'échappement `prevLine !== MAX` SAUTE :
    // elle admettait TOUTE décroissance sur un record saturé (un mort ligne 5 par-dessus
    // MAX quand meta==MAX) — le couple {signature de wrap, plafond} couvre tout ce qu'elle
    // couvrait, sans le trou.
    if (nextLine < prevLine && metaLine >= prevLine) return 'line';
  }
  // [SPEC-ATK F1] l'AXE SEQ — le CAS d'atterrissage. Un producteur VIVANT fournit son
  // attente (`next.seq` = le seq qu'il croit atterri, son compteur local) ; la loi la
  // compare au seq réellement ATTERRI (landedSeqOf — porte-par-rev, INV-2.2). Mesuré
  // sinon (sonde p1 de l'attaque de spec) : un successeur ADOPTÉ (S3ter — MÊME ligne,
  // c'est son contrat INV-8.14) sur la voie legacy (rev GELÉ, son seul rev de compaction
  // légal est durableMax) ne laisse AUCUN axe discriminant : l'octet parqué du mort
  // atterrissait {rev égal, line égale} par-dessus le compact de l'adopté — 2 gestes
  // durables effacés, boot suivant dropped=0, le rollback « propre » de R43-F1 par la
  // 3e porte (leçon 66 : rev aveugle sur legacy ∧ line aveugle sous adoption — leur
  // INTERSECTION était le trou). L'attente est OPTIONNELLE (absente = pas de CAS) : les
  // vieux builds n'en émettent pas (l'axe line les refuse déjà sur un disque ligné) et
  // les semis de fixtures restent légaux. Jugée MÊME sur prev absent/pourri (le jour-1 :
  // attente 0 contre disque vierge passe ; un mort {seq:n} sur disque re-vierge refuse,
  // fail-safe). Le seq STOCKÉ reste assigné par le store — l'attente ne s'écrit jamais.
  if (isDurableRev(next.seq) && next.seq !== landedSeqOf(prev)) return 'seq';
  return null;
};
export const snapshotRegresses = (prev: SnapshotRecord | null, next: SnapshotRecord, meta: MetaRecord | null): boolean =>
  snapshotVeto(prev, next, meta) !== null;

/** [SPEC-ATK F6/F7] LA voix de la loi — UN composeur pour les deux stores (leçon 35) : le
 *  plafond ne cite plus un record que le juge n'a jamais regardé (mesuré : « regresses on
 *  rev undefined (line 0) » sur disque vierge, dans les DEUX stores — la classe R48-F4
 *  que INV-9.4 déclarait fermée), et les voix redeviennent identiques au préfixe près
 *  (INV-10.5 par construction). La paire est TOUJOURS nommée — IDB est un jugement
 *  d'atterrissage par nature (la portée sérialise, INV-9.1 mesuré R48). */
export const snapshotVetoMessage = (
  axis: SnapshotVetoAxis,
  prev: SnapshotRecord | null,
  next: SnapshotRecord,
  meta: MetaRecord | null,
  pair: 'entrée' | 'atterrissage',
): string => {
  const metaLine = meta !== null && isDurableRev(meta.line) ? meta.line : 0;
  const nextLine = isDurableRev(next.line) ? next.line : 0;
  // [FENCE] la voix porte « regresses … a dead writer's late write? » — c'est LE diagnostic
  // que la couche rend depuis [R42], et le jeton ne fait que le rendre TOTAL.
  if (axis === 'fence') return `writeSnapshot: rev ${next.rev} (fence ${isDurableRev(next.fence) ? next.fence : 0}) regresses on the current fence ${fenceOf(meta)} (${pair}) — a dead writer's late write?`;
  if (axis === 'ceiling') return `writeSnapshot: rev ${next.rev} (line ${nextLine}) exceeds the meta line ${metaLine} (${pair}) — no legitimate producer above the meta`;
  if (axis === 'seq') return `writeSnapshot: rev ${next.rev} (expected seq ${next.seq}) mismatches the landed seq ${landedSeqOf(prev)} (${pair}) — a dead writer's late write?`;
  const p = prev !== null && isDurableRev(prev.rev) ? prev : null;
  // [RV1 obs-1] défensif : les axes rev/line ne sont rendus que sous p ≠ null (la loi),
  // mais le composeur est EXPORTÉ — un appelant désynchronisé ne doit jamais refabriquer
  // « regresses on rev undefined » (la forme exacte de R48-F4).
  if (p === null) return `writeSnapshot: rev ${next.rev} (line ${nextLine}) vetoed on axis ${axis} against an absent record (${pair}) — mismatched veto/pair?`;
  const pLine = isDurableRev(p.line) ? p.line : 0;
  return `writeSnapshot: rev ${next.rev} (line ${nextLine}) regresses on rev ${p.rev} (line ${pLine}, meta ${metaLine}, ${pair}) — a dead writer's late write?`;
};

/** [SPEC-ATK F1] le seq ATTERRI d'un record — sous la MÊME trust boundary que partout
 *  (INV-2.2 : un record à rev POURRI ne témoigne sur AUCUN axe, son seq est lu 0). C'est
 *  LA porte que le CAS et l'assignation partagent : si l'une continuait depuis un rot
 *  pendant que l'autre le lit ABSENT, le compteur local d'un writer et le seq assigné
 *  divergeraient au premier disque rot — chaque CAS suivant refusé à tort. */
export const landedSeqOf = (snap: SnapshotRecord | null): number => {
  const s = snap !== null && isDurableRev(snap.rev) ? snap : null;
  return s !== null && isDurableRev(s.seq) ? s.seq : 0;
};
/** [SPEC-ATK F1] LA formule d'avancement, partagée par le store (assignation) et les
 *  producteurs (compteur local d'attente) : deux implémentations divergeraient (classe
 *  deux-portes [R39]). Repli de saturation du producteur [R43] F3 : axe épuisé ⇒ espace neuf. */
export const nextSeqFrom = (prevSeq: number): number => (isDurableRev(prevSeq + 1) ? prevSeq + 1 : 1);
/** [SEAM] LE calcul d'acquisition, partagé par les deux stores — un seul endroit où
 *  l'époque servie et le jeton se produisent (leçon 35 : jamais deux formulations).
 *  Domination [R45] : l'époque servie DOMINE toute ligne que le disque PORTE (max des
 *  deux records) ; repli juge-légal à saturation ([R43] F3) ; le record à rev POURRI ne
 *  témoigne sur aucun axe ([R48] F1, INV-2.2). L'adoption garde sa ligne (INV-8.14). */
export const computeEpoch = (meta: MetaRecord | null, snap: SnapshotRecord | null, bumpLine: boolean): { line: number; writes: number; fence: number } => {
  const line0 = meta !== null && isDurableRev(meta.line) ? meta.line : 0;
  const writes = meta !== null && isDurableRev(meta.writes) ? meta.writes : 0;
  const trusted = snap !== null && isDurableRev(snap.rev) ? snap : null;
  const snapLine0 = trusted !== null && isDurableRev(trusted.line) ? trusted.line : 0;
  const base = Math.max(line0, snapLine0);
  const line = bumpLine ? (isDurableRev(base + 1) ? base + 1 : 1) : line0;
  return { line, writes, fence: nextFenceFrom(fenceOf(meta)) };
};

/** [R44] F2 — le seq d'atterrissage : PRODUIT PAR LE STORE (SSOT des deux stores), jamais
 *  par un writer (une valeur fournie est une ATTENTE — voir l'axe seq de snapshotVeto —
 *  jamais ce qui s'écrit). */
export const nextSnapshotSeq = (prev: SnapshotRecord | null): number => nextSeqFrom(landedSeqOf(prev));

/** Store-level metadata — OUTSIDE the snapshot/log cycle (persists across compactions and
 *  survives an empty log). Today: the §13bis history-line epoch (S3bis). */
export interface MetaRecord {
  /** the history-line epoch — bumped by EVERY writer boot (Raft-term style: a booting
   *  writer cannot know what was lost, so every new writer IS a new line). */
  readonly line: number;
  /** seal p19 HIGH — the adoption fingerprint: bumped by every COMPACTION (the one store
   *  mutation the {line, durableMax} predicate cannot see — the legacy twin persists
   *  snapshot-on-change at a FROZEN rev, so its whole session moved nothing the predicate
   *  reads and an « unchanged » adoption ERASED its gestures). Absent (old disks) reads 0. */
  readonly writes?: number;
  /** [FENCE] LE jeton de clôture — ASSIGNÉ PAR LE STORE à CHAQUE prise de rôle (open ET
   *  adoption), dans la MÊME transaction STRICT que le bump de ligne. C'est l'identité de
   *  l'écrivain COURANT, pas une propriété de l'histoire : `line` reste l'époque visible
   *  du client (STABLE sous adoption — la détection de fourche en dépend), `fence` est
   *  l'AUTORITÉ D'ÉCRITURE (elle bouge à chaque acquisition, sans exception).
   *  Cette CONFUSION des deux rôles est la racine des 22 « défauts dans le fix » de la
   *  campagne : `line` ne pouvait pas clôturer (l'adoption la garde par contrat), alors
   *  trois axes de substitution (rev, plafond, seq/CAS) ont été boulonnés par-dessus — et
   *  chaque défaut est né de l'INTERSECTION de leurs angles morts (leçon 66, payée 22×).
   *  Absent (vieux disques) = tier legacy : les axes de substitution décident encore. */
  readonly fence?: number;
}

/** The durable storage seam (IndexedDB in the browser glue; the in-memory reference here).
 *  Each op is atomic; ordering per call site is the writer's job. */
export interface DurableStore {
  readMeta(): Promise<MetaRecord | null>;
  /** [R42] F4 — MONOTONE : une empreinte dont `line` ou `writes` RECULE est REFUSÉE (voir
   *  metaRegresses). L'écriture tardive d'un writer volé/fencé restaurerait sinon l'empreinte
   *  d'avant le geste de son successeur, et l'adoption S3ter effacerait ce geste en croyant
   *  le disque immobile. Les deux stores refusent d'une seule voix. */
  writeMeta(meta: MetaRecord): Promise<void>;
  readSnapshot(): Promise<SnapshotRecord | null>;
  /** record ORDER IS UNSPECIFIED — pipelined appends may commit out of order, so the physical
   *  journal can hold [n+1, n]; boot() sorts by rev before folding (the reference store
   *  deliberately returns insertion order to MODEL that reality). */
  readLog(): Promise<readonly LogRecord[]>;
  /** append-only PAR REV [R39] : un rev déjà journalisé REFUSE (jamais un remplacement —
   *  l'append tardif d'un writer fencé écraserait un record acké, le rollback silencieux
   *  que §13bis interdit). Les deux stores répondent d'une seule voix (IDB : add()). */
  appendLog(record: LogRecord): Promise<void>;
  /** [R43] F1 + [R44] — MONOTONE par (rev, line) (voir snapshotRegresses) : l’écriture
   *  tardive d’un writer volé restaurerait l’image d’avant les gestes durables du
   *  successeur — le rev est GELÉ sur la voie legacy, c’est la LIGNE qui y discrimine.
   *  ÉGAL passe sur les deux axes (la re-tentative same-rev du même writer, drain p23).
   *  Le store ASSIGNE `seq` (atterrissage) dans la même écriture — les writers ne le
   *  fournissent jamais. Une voix par store. */
  writeSnapshot(snapshot: SnapshotRecord): Promise<void>;
  /** [SEAM] L'ACQUISITION DU RÔLE, EN UNE SEULE OPÉRATION ATOMIQUE.
   *
   *  C'est le remède STRUCTUREL aux cinq fenêtres payées de RV3 à RV7. Toutes avaient la
   *  MÊME forme : l'octet d'un writer mort atterrissait dans l'intervalle [le successeur
   *  acquiert ; le successeur écrit], et aucun axe ne le distinguait parce que TOUS les
   *  axes comparent des ÉTATS — et que dans cet intervalle l'état est ambigu par
   *  construction. Le jeton devait sortir de là (comparer une IDENTITÉ), mais tant qu'un
   *  writer le CALCULAIT (lire, puis écrire), deux acquéreurs pouvaient dériver le même
   *  jeton de la même lecture, et le jeton n'était qu'un cinquième axe d'état.
   *
   *  Ici le STORE assigne : dans UNE transaction, il lit la meta ET le snapshot, produit
   *  le jeton suivant, calcule l'époque servie (domination [R45] : max des deux lignes) et
   *  écrit la meta. Conséquences, par CONSTRUCTION et non par énumération de cas :
   *   · aucun writer ne calcule jamais un jeton ⇒ deux writers n'en portent jamais le même ;
   *   · l'acquisition n'a plus d'INTERVALLE : elle a commis ou elle n'a rien fait, donc il
   *     n'existe plus d'« octet d'acquisition en vol » à juger tardivement ;
   *   · la loi de la meta se réduit à UNE égalité (seul le PORTEUR du jeton courant écrit),
   *     sans clause de sens, de tier, de saturation, ni de « perdant du CAS ».
   *
   *  `bumpLine: true` = un boot aveugle (une NOUVELLE ligne d'historique, §13bis) ;
   *  `false` = une adoption S3ter, qui GARDE sa ligne par contrat (INV-8.14) et ne prend
   *  qu'un jeton neuf. Rend ce qui a été écrit, plus le snapshot LU dans la même tx (le
   *  writer en a besoin pour le ré-alignement de repli, sans re-lecture donc sans fenêtre). */
  acquireEpoch(bumpLine: boolean, stillAuthorized?: () => boolean): Promise<{ line: number; writes: number; fence: number; snapshot: SnapshotRecord | null }>;
  /** delete every log record with rev ≤ upToRev — AND every TORN record (an envelope that is
   *  not `{rev: safe uint}`, see isLogRecordShaped). [R38] A torn record is unaddressable by
   *  any rev range (a STRING key sorts above every number in the IDB key order; 1e21 sits
   *  beyond every legal rev), so a rev-only truncate leaves it on disk forever: the boot
   *  repair re-tears on it at EVERY boot and each writer starts fenced — a soft brick the
   *  repair believed it had burned. Rot the store can prove is rot never survives a truncate. */
  truncateLog(upToRev: number): Promise<void>;
}

export interface WriterLease {
  /** resolves when the lock is LOST (stolen/released elsewhere) — the fencing signal. */
  readonly lost: Promise<void>;
  /** [RV8] F4/F1 — LA PERTE, LUE SYNCHRONEMENT. `lost.then(cb)` place `cb` dans la file de
   *  microtâches : un acquéreur peut donc franchir son check ALORS QUE le lock est déjà
   *  perdu. Mesuré sur l'adaptateur EXPÉDIÉ (`createWebLocksHost`) : `lost` est une promesse
   *  NEUVE résolue depuis un `.catch()`, donc à DEUX sauts du signal plateforme — le check
   *  de l'acquisition ne tirait à AUCUNE profondeur d'attente (0→10). Le remède du round
   *  précédent (« un tour de microtâche suffit ») avait été validé contre le host mémoire,
   *  dont le signal est synchrone : plus rapide que la plateforme.
   *  Une lecture SYNCHRONE ne peut pas être doublée par la file — c'est la seule forme de
   *  vérité utilisable DANS une transaction de store (voir `acquireEpoch(…, stillAuthorized)`). */
  isLost(): boolean;
  release(): void;
}

/** [RV8] F1/F2 — l'acquisition REFUSÉE PAR LE STORE parce que son demandeur n'a plus le
 *  droit d'acquérir. Ce n'est PAS une panne : c'est le contrat du perdant, et les deux
 *  points d'entrée le mappent sur leur réponse de perdant (lecteur / fourche). */
export class UnauthorizedAcquisitionError extends Error {
  constructor(where: string) {
    super(`${where}: acquisition refusée — le demandeur ne tient plus le lock au moment de commettre`);
    this.name = 'UnauthorizedAcquisitionError';
  }
}

/** The Web-Locks seam: exclusive, non-blocking acquire (`null` = someone else holds it). */
export interface WriterLockHost {
  acquire(name: string): Promise<WriterLease | null>;
}

export class FencedError extends Error {
  readonly op: string;
  constructor(op: string) {
    super(`db-writer.${op}: fenced (the wos-db-writer lock is no longer held)`);
    this.name = 'FencedError';
    this.op = op;
  }
}

export interface DbWriterOptions {
  readonly store: DurableStore;
  readonly lockHost: WriterLockHost;
  /** the platform-wide writer lock name (§13bis) — override only in tests. */
  readonly lockName?: string;
}

export interface BootResult {
  readonly state: LayoutState;
  readonly rev: number;
  /** tail records refused against the rebuilt state — reported, never a boot crash. */
  readonly dropped: readonly LogRecord[];
}

export interface DbWriter {
  /** rebuild: snapshot + idempotent tail replay; empty storage starts at `initial()`, rev 0. */
  boot(initial: () => LayoutState): Promise<BootResult>;
  /** durably append one command at `rev` (strictly lastRev + 1); resolves when durable. */
  persist(cmd: LayoutCommand, rev: number): Promise<void>;
  /** the pinned compaction: snapshot(rev) then truncate ≤ rev (caller-driven, on idle). */
  compact(state: LayoutState, rev: number): Promise<void>;
  lastDurableRev(): number;
  logSizeSinceSnapshot(): number;
  /** the §13bis history-line epoch this writer serves (bumped+persisted at open). */
  line(): number;
  fenced(): boolean;
  /** [RV10] F1 — la CAUSE du fencing : `true` ⇔ mon jeton a été PÉRIMÉ par un acquéreur
   *  (le disque est SAIN, un successeur tient le rôle), `false` ⇔ le store a refusé ou le
   *  lease a été perdu. Les deux appellent des réponses OPPOSÉES chez l'appelant : refus de
   *  store ⇒ dégradation SANS waiter (doctrine p15) ; périmage ⇒ dégradation AVEC waiter,
   *  puisqu'il existe quelqu'un à qui la main peut revenir. */
  perime(): boolean;
  /** release the lock (a fenced writer is already released). Idempotent. */
  dispose(): void;
}

// ── The writer ────────────────────────────────────────────────────────────────────────────────

export const WRITER_LOCK_NAME = 'wos-db-writer';

/** Acquire the writer role — null when another context holds it (stay a reader). */
export async function openDbWriter(opts: DbWriterOptions): Promise<DbWriter | null> {
  const lease = await opts.lockHost.acquire(opts.lockName ?? WRITER_LOCK_NAME);
  if (lease === null) return null;
  const store = opts.store;
  // [R41] F2 / [R42] F4 — L'HISTOIRE, ET CE QUI EN RESTE. Il vivait ici un await entre le
  // readMeta et le writeMeta du bump : volé PENDANT, un contexte SANS lock écrivait
  // {line: vieille+1, writes: vieux} par-dessus le bump du successeur (époque ET empreinte
  // RECULÉES, bi-clé aveugle, adoption faussement « inchangée » — mesuré {2,6} restauré en
  // {2,5}). Deux rounds ont établi que la clôture ne peut PAS rattraper un octet DÉJÀ ÉMIS
  // (ceinture ici, bretelle dans le store) — puis trois de plus que les axes d'état ne
  // savent pas discriminer DANS cette fenêtre.
  // [SEAM] LA FENÊTRE N'EXISTE PLUS : l'acquisition est UNE opération du store
  // (`acquireEpoch`) — elle a commis ou elle n'a rien fait, il n'y a plus d'octet
  // d'acquisition en vol, donc plus rien à rattraper. Le tracker ci-dessous reste, pour
  // une raison qui n'a jamais changé : le lease peut se perdre à N'IMPORTE quel await, et
  // le contrat du perdant est « lecteur » (null), le même que « lock déjà tenu ». Il est
  // consulté COLLÉ avant l'acquisition (rien d'écrit) et de nouveau après (jamais servir).
  let stolen = false;
  void lease.lost.then(() => { stolen = true; });
  // [RV10] F4 — UNE SEULE FORMULATION DE « J'AI PERDU LE RÔLE », consultée à CHAQUE site.
  // Mesuré : cinq sites lisaient le tracker ASYNCHRONE (`stolen`) et trois la vérité
  // SYNCHRONE — et j'avais écrit dans le commentaire du jumeau qu'ils étaient symétriques.
  // Volé au même instant, l'adoption FOURCHAIT et l'open SERVAIT un writer déjà mort :
  // `boot()` lève, `bootHub` rejette, `server.bind` n'est jamais appelé — zéro frame, zéro
  // bannière, `terminate` jamais appelé donc AUCUN respawn, et la dédupe d'URL reconnecte au
  // même realm mort : le dommage que le sceau p17 déclare fermé.
  // Une loi qui a DEUX formulations en a une fausse ; on n'en garde qu'une.
  const perduLeRole = (): boolean => stolen || lease.isLost();

  // §13bis line epoch (S3bis): a NEW writer = a NEW history line. Bump-and-persist BEFORE
  // any serving, under the freshly-held lock — never two concurrent lines, never a reuse
  // (two respawns must never share a line, or a client's ring goes blind to the fork).
  // FENCED: a store failure here must release the fresh lease — the caller has no writer
  // handle yet, so an unreleased lock would be a zombie holder degrading every later boot.
  let line: number;
  let writes = 0;
  let fence = 0;                                     // [FENCE] le jeton assigné à CETTE prise de rôle
  let replied = false;
  let snapSeq = 0;                                   // [SPEC-ATK F1] l'attente du CAS, calée sur la lecture de CET open
  try {
    // [SEAM] UN SEUL GESTE, ATOMIQUE : le store lit meta+snapshot, produit l'époque
    // (domination [R45], repli juge-légal [R43] F3) et le jeton, et écrit la meta — dans
    // sa transaction. Le writer ne CALCULE plus rien, donc il n'y a plus d'intervalle
    // [lecture ; écriture] où un acquéreur concurrent existe : les cinq fenêtres payées de
    // RV3 à RV7 vivaient toutes là. La clôture reste COLLÉE ([R41] F2) : volé AVANT ⇒
    // lecteur, sans avoir rien écrit.
    // [SEAM/RV8] LA CLÔTURE D'AVANT, ET POURQUOI ELLE N'A PLUS BESOIN D'UN YIELD.
    // Histoire : ce check était DEAD CODE (le tracker `stolen` est armé quelques lignes plus
    // haut sans aucun await entre les deux, donc il ne pouvait jamais être vrai), et un
    // perdant qui acquiert quand même PÉRIME le jeton du vainqueur déjà servi — mesuré,
    // 0/4 compacts du vivant, `fenced()=false`, zéro signal. RV8 avait donc ajouté un
    // `await Promise.resolve()` pour laisser le tracker ASYNCHRONE se mettre à jour.
    // ⚠ [RV11] F3 — J'AVAIS RETIRÉ CE YIELD EN ÉCRIVANT « mesuré redondant ». C'ÉTAIT FAUX,
    // et le commentaire de retrait réutilisait le raisonnement qu'un round venait de réfuter.
    // Re-mesuré (3 tirages, instruments scellés) : SANS le yield, à µ0 un perdant COMMET une
    // acquisition condamnée qui PÉRIME le jeton du détenteur vivant ; à µ1 un writer DÉJÀ
    // MORT est SERVI. Avec le yield : rien commis, et refusé. Le mutant survivait au gate
    // parce qu'aucun témoin ne visait ces deux instants — « survit » n'est pas « inutile »,
    // exactement la règle que ce dépôt s'est donnée sur les retraits de mutants.
    // Ce que le yield fait : laisser la notification de perte DÉJÀ EN FILE s'installer avant
    // qu'on décide. `isLost()` couvre la perte que l'adaptateur CONNAÎT ; le yield couvre
    // celle qu'il est en train d'apprendre.
    await Promise.resolve();
    if (perduLeRole()) { lease.release(); return null; }
    // [RV8] F1 — ET la garde voyage AVEC la demande : le store la relit à l'instant de
    // COMMETTRE. Le check ci-dessus ne peut pas suffire — `acquireEpoch` commence par ouvrir
    // la connexion (le chemin de boot de prod), donc le demandeur est garé APRÈS son check
    // et AVANT que sa transaction n'existe ; un vol + l'acquisition complète du successeur
    // tiennent dans cette fenêtre, et le perdant PÉRIME alors le jeton d'un writer vivant.
    // `isLost()` est SYNCHRONE : c'est la seule vérité qu'une transaction puisse consulter.
    const acquis = await store.acquireEpoch(true, () => !perduLeRole());
    line = acquis.line; writes = acquis.writes; fence = acquis.fence;
    const rawSnap0 = acquis.snapshot;                // lu DANS la même tx : aucune re-lecture, aucune fenêtre
    // [R48] F1 : même porte que le boot — un record à rev pourri est ABSENT partout ici
    const snapTrusted0 = rawSnap0 !== null && isDurableRev(rawSnap0.rev) ? rawSnap0 : null;
    const snapLine0 = snapTrusted0 !== null && isDurableRev(snapTrusted0.line) ? snapTrusted0.line : 0;
    replied = line < snapLine0;                      // [R47] F1 : un repli SOUS le record — à ré-aligner
    // [R47] F1 : le repli RÉ-ALIGNE le record DANS LE MÊME GESTE — sans quoi le record
    // saturé maintient epochSaturated à vrai et chaque session suivante re-sert la ligne
    // 1 (mesuré : [1,1,1,1,1,1] tant qu'aucun compact n'atterrit — le témoin R46
    // compactait en session 1 et ratait ce chemin, et le commit R46 le disait payé :
    // 19e « défaut dans le fix », d'ADJUDICATION autant que de code). La signature de
    // wrap (meta 1 < record) admet la décroissance ; le plafond passe (line == meta).
    // Un record à rev POURRI n'est PAS ré-estampillé : il est INERTE — aucun juge ne
    // l'écoute ([R48] F1 / [SPEC-ATK F2]) — et le premier snapshot venu l'écrase ; la
    // réparation de boot, elle, ne tire que sur dropped>0 ([SPEC-ATK F3] : sur la voie
    // legacy à journal VIDE elle ne le réécrira JAMAIS — l'inertie est la vraie garantie).
    snapSeq = landedSeqOf(rawSnap0);
    if (replied && snapTrusted0 !== null) {
      if (perduLeRole()) { lease.release(); return null; }
      // [SPEC-ATK F5] le re-stamp est BEST-EFFORT : c'est un geste de MAINTENANCE (l'état
      // et le rev sont déjà sur le disque — seule la ligne se ré-aligne), pas un geste
      // FONDATEUR comme le bump de meta (lui reste fatal : servir sans ligne persistée
      // serait une réutilisation non bornée). Mesuré avant : sous un quota qui ne refuse
      // que les GROS writes (la forme p12), l'open JETAIT — quatre sessions = quatre
      // throws, AUCUN writer, persisted=0 — pendant que le même store cassé SANS repli
      // servait un writer ligne 4 qui journalisait (persisted=3). L'échec avalé laisse le
      // record saturé : les sessions suivantes re-servent la ligne 1 (réutilisation
      // BORNÉE à la fenêtre de panne — l'adoption fourche par snapLine>line et durableMax,
      // les revs restent contigus) et le PREMIER write réussi ré-aligne (le compact passe
      // par la signature de wrap ; la session d'après domine par la meta). Volé PENDANT
      // le re-stamp : lecteur (null), le contrat du perdant — jamais un throw.
      try {
        await store.writeSnapshot({ rev: snapTrusted0.rev, state: snapTrusted0.state, line, seq: snapSeq, fence });
        snapSeq = nextSeqFrom(snapSeq);
      } catch {
        if (perduLeRole()) { lease.release(); return null; }
        // [RV1] pas de recalage ICI : le chemin réel est open → boot, et le boot recale
        // TOUJOURS l'attente sur SA lecture ([SPEC-ATK F1] — témoigné par
        // M-RV1-BOOT-RESYNC) ; un recalage au re-stamp serait du code qu'aucun chemin de
        // production ne peut discriminer. Le catch de compact recale tout le reste.
      }
    }
  } catch (err) {
    // ⚠ [RV10] LE PRÉDICAT SE LIT AVANT LE RELEASE. `release()` résout `lost` ET pose le
    // drapeau synchrone — c'est le contrat du lease writer (« lost = stolen OR released »).
    // Le lire APRÈS notre propre release répond donc TOUJOURS « perdu », et une vraie panne
    // de store se déguiserait en « lecteur » : mesuré à l'instant où j'ai posé le prédicat
    // unique, le témoin M-SEAM-FAIL-HONEST est passé au rouge. Le verdict est CAPTURÉ ici.
    const avaitPerduLeRole = perduLeRole();
    lease.release();
    // [RV8] F1 : le refus d'acquisition n'est PAS une panne — c'est le contrat du perdant,
    // prononcé par le store parce que lui seul peut le prononcer À TEMPS.
    if (err instanceof UnauthorizedAcquisitionError) return null;
    // [SEAM] volé PENDANT l'acquisition ⇒ le contrat du perdant est « lecteur », pas
    // « exception » — et c'est le SEUL motif d'avaler l'échec ici. (Avant le seam, ce bras
    // couvrait aussi le REFUS de la loi sur un writeMeta d'acquisition régressif : cette
    // écriture n'existe plus, le store PRODUIT l'époque au lieu de la juger.) Un échec de
    // store SANS vol reste un throw honnête — le caller n'a pas de handle, un lock non
    // relâché serait un zombie holder.
    if (avaitPerduLeRole) return null;
    throw err;
  }
  if (perduLeRole()) { lease.release(); return null; }   // [SEAM] volé PENDANT l'acquisition (le seul await) : ne JAMAIS servir — le successeur ré-acquiert, et le jeton qu'il prend périme celui-ci

  return makeWriter(store, lease, line, writes, snapSeq, fence);
}

/** P7 S3ter — adopter le rôle writer depuis la STANCE ÉPHÉMÈRE, sous un lease DÉJÀ tenu
 *  (waitAcquire bloquant de l'assemblage). Contrairement au boot aveugle (openDbWriter,
 *  qui bumpe la ligne car « un writer ne peut pas savoir ce qu'il a perdu »), le promu
 *  SAIT : son tail mémoire est la continuité exacte depuis sa base — SI l'IDB n'a pas
 *  bougé. Relecture du prédicat SOUS le lease (le lock est à nous — ferme ; les tx d'un
 *  contexte mort sont abortées par la plateforme) : `meta.line === expectLine` ET
 *  `max(snapshot.rev, log revs) === expectDurableRev`. Inchangé ⇒ writer MÊME LIGNE, pas
 *  de bump, curseurs semés au point durable (le journal-forward du tail part de là).
 *  Avancé ⇒ vraie fourche : release du lease ICI (jamais de zombie holder — le respawn le
 *  prendra) et `{forked}` — l'appelant draine (auto-supersede fail-stop). */
export interface AdoptDbWriterOptions {
  readonly store: DurableStore;
  readonly lease: WriterLease;
  readonly expectLine: number;
  readonly expectDurableRev: number;
  /** p19 — the adoption fingerprint read at the ephemeral boot (MetaRecord.writes). */
  readonly expectWrites: number;
  /** [R41] F4 — le 4e axe : le rev du SNAPSHOT. La réparation torn-tail d'un locataire
   *  (writeSnapshot(maxSeen) + truncateLog, SANS writeMeta) est la seule mutation de store
   *  qui ne bouge AUCUN autre axe — p21 l'a nommée et fermée sur la fenêtre du FOLD, pas
   *  sur la fenêtre capture→waitAcquire→adoption, incomparablement plus longue. Mesuré :
   *  la capture voit snapRev 5→8, la porte à 3 axes répond ADOPTÉ. Le calcul existait
   *  déjà ici ; seule la comparaison manquait. */
  readonly expectSnapRev: number;
  /** [R44] F2 — le 5e axe : le seq d'ATTERRISSAGE assigné par le store (design (b) de p25,
   *  livré). Il bouge à CHAQUE snapshot posé — y compris quand l'éviction/le dispose tue
   *  le writeMeta d'atterrissage DANS la fenêtre (writes gelé, disque bougé : mesuré
   *  adoption ADOPTE, geste effacé, superseded=false) et sur la voie legacy à rev CONSTANT
   *  (writes bouge aussi, mais writes est compté APRÈS un contrôle de fence — le seq est
   *  compté PAR le disque). */
  readonly expectSnapSeq: number;
}
export async function adoptDbWriter(opts: AdoptDbWriterOptions): Promise<{ writer: DbWriter } | { forked: true }> {
  const store = opts.store;
  let stolen = false;                                // [RV3] F2 : le jumeau du tracker de l'open
  void opts.lease.lost.then(() => { stolen = true; });
  const perduLeRole = (): boolean => stolen || opts.lease.isLost();   // [RV10] F4 : le MÊME prédicat que le jumeau
  let line: number;
  let writes: number;
  let snapRev: number;
  let snapSeq: number;
  let durableMax: number;
  // [SEAM] plus de `fence0` : le jeton ne se DÉRIVE plus d'une lecture (c'était [RV3] F4,
  // « de la lecture DU PRÉDICAT, jamais d'une seconde »). Le store l'ASSIGNE — il n'y a plus
  // de lecture dont il pourrait se dériver, donc plus de choix à faire ni à documenter.
  try {
    const rawMeta = await store.readMeta();
    // [R39]⇄[p19] la même porte LIGNE partout (pourrie => 0), sur le juge SSOT isDurableRev ;
    // p19 ajoute le fingerprint `writes` — même juge.
    line = rawMeta !== null && isDurableRev(rawMeta.line) ? rawMeta.line : 0;
    writes = rawMeta !== null && isDurableRev(rawMeta.writes) ? rawMeta.writes : 0;
    const snap = await store.readSnapshot();
    // p19 MED: the THIRD reader of snapshot.rev gets the SAME door as its two twins (p18) —
    // unported, a rotten rev seeded durableMaxOf and every adoption PHANTOM-FORKED
    // (noticeForked => drain => realm terminated + bi-key regression at every window).
    // [SPEC-ATK F2] et la MÊME trust boundary que les six autres juges (INV-2.2) : un
    // record à rev POURRI ne témoigne ICI NON PLUS. Mesuré sinon (sonde p2 de l'attaque
    // de spec) : {rev:3.5, line:MAX} lisait sa LIGNE sans la porte de rev et faisait
    // fourcher CHAQUE adoption (phantom-fork → drain → realm terminated — la classe p19)
    // pendant que epochSaturated, la loi, le lecteur, la domination et le re-stamp le
    // tenaient tous pour ABSENT ; l'intersection des portes, une fois de plus (leçon 66).
    const st = snap !== null && isDurableRev(snap.rev) ? snap : null;
    snapRev = st !== null ? st.rev : 0;
    snapSeq = landedSeqOf(snap);   // [R44] F2 : le 5e axe — [RV1 obs-3] par LA porte (INV-2.1 : jamais une re-formulation inline de landedSeqOf)
    // [R46] F2 : l'adoption ne DOMINE pas (elle garde la ligne — c'est son contrat), donc
    // elle FOURCHE quand le record domine la ligne qu'elle servirait : mesuré sinon, meta
    // pourrie (lue 0) sous record ligné 7 ⇒ adoption servie ligne 0, 4/4 compacts refusés,
    // seq immobile, geste PERDU, fenced=false — et l'adoption ne bumpe jamais : AUCUNE
    // convergence. Fourcher est cohérent avec p27 (« burning revs is only legal on a
    // fresh line ») : le respawn passe par openDbWriter, qui DOMINE (mesuré : ligne 8,
    // 4/4 compacts verts).
    const snapLine = st !== null && isDurableRev(st.line) ? st.line : 0;
    if (snapLine > line) {
      opts.lease.release();
      return { forked: true };
    }
    durableMax = await durableMaxOf(store, snapRev);
  } catch (err) {
    opts.lease.release();                            // store mort à la relecture : pas de zombie holder
    throw err;
  }
  // p19 HIGH: the predicate sees the legacy twin's motion too — snapshot-on-change at a
  // frozen rev moved NOTHING in {line, durableMax}; the writes fingerprint is the missing
  // third axis (measured: 3 legacy gestures erased by an « unchanged » adoption).
  // [R44] F2 : + snapSeq — l'axe que le STORE compte au moment où l'octet atterrit (les 4
  // autres peuvent être gelés/fauchés dans la fenêtre d'atterrissage ; celui-ci jamais).
  if (line !== opts.expectLine || durableMax !== opts.expectDurableRev || writes !== opts.expectWrites || snapRev !== opts.expectSnapRev || snapSeq !== opts.expectSnapSeq) {
    opts.lease.release();
    return { forked: true };
  }
  // [FENCE] L'ADOPTION EST UNE PRISE DE RÔLE : elle garde la LIGNE (son contrat — la
  // détection de fourche client en dépend) mais elle prend un JETON NEUF, comme tout
  // acquéreur. C'est exactement la séparation que la campagne n'avait pas : l'octet parqué
  // du writer qu'elle remplace porte le jeton d'AVANT et devient inoffensif par une seule
  // comparaison — là où SPEC-ATK F1 avait dû inventer l'axe seq (puis RV1 son recalage,
  // puis RV2 sa ré-émission) faute de pouvoir discriminer par la ligne.
  // Acquis APRÈS le prédicat (une fourche n'écrit RIEN) et en STRICT ; un échec ⇒ release
  // + throw, jamais un writer servi sans jeton.
  // [SEAM] l'adoption est une PRISE DE RÔLE : même geste atomique, mais `bumpLine: false`
  // — elle GARDE sa ligne (son contrat, INV-8.14 : la détection de fourche client en
  // dépend) et ne prend qu'un JETON neuf. Le store l'assigne, donc deux adoptions (ou une
  // adoption et un open) ne peuvent plus dériver le même jeton d'une même lecture : c'est
  // la racine des fenêtres RV5 et RV7, supprimée par construction. La clôture reste COLLÉE
  // avant ET après (INV-8.2 / RV4-F2) : volée ⇒ fourche, le contrat du perdant.
  if (perduLeRole()) { opts.lease.release(); return { forked: true }; }
  let acquis: { line: number; writes: number; fence: number; snapshot: SnapshotRecord | null };
  try {
    // [RV8] F2 : le JUMEAU EXACT de l'open — même fenêtre, même dommage. Mon commentaire
    // d'en dessous affirmait « le jeton déjà pris n'est pas un dommage : AUCUN writer ne le
    // porte » : MESURÉ FAUX (une adoption volée pendant son acquisition périmait un
    // `openDbWriter` concurrent DÉJÀ SERVI — vainqueur à 0/4 compacts, fenced()=false).
    acquis = await store.acquireEpoch(false, () => !perduLeRole());
  } catch (err) {
    opts.lease.release();
    if (err instanceof UnauthorizedAcquisitionError) return { forked: true };   // le contrat du perdant
    throw err;
  }
  if (perduLeRole()) { opts.lease.release(); return { forked: true }; }
  // [SEAM] LE PRÉDICAT SE RE-VÉRIFIE SUR LA LECTURE DE L'ACQUISITION. Entre le prédicat
  // ci-dessus et cette acquisition vivent trois await (readSnapshot, readLog de
  // durableMaxOf) : c'est EXACTEMENT l'intervalle que le seam supprime pour l'open, et il
  // faut le supprimer ici aussi — tant qu'aucune acquisition n'a péri son jeton, l'octet de
  // compact d'un mort y atterrit encore, et l'adoption SERVIRAIT alors une empreinte que le
  // disque ne porte plus (son propre bump la fige : mesuré comme classe en RV5). Le store a
  // lu ces axes DANS sa transaction : les comparer est atomique par construction. Un disque
  // qui a BOUGÉ sous le prédicat EST une fourche — la définition même de l'adoption
  // (INV-8.14), pas une nouveauté ; on répond juste un instant plus tard, et exactement.
  // ⚠ [RV8] F2 : j'avais écrit ici « le jeton déjà pris n'est pas un dommage : AUCUN writer
  // ne le porte ». MESURÉ FAUX — une adoption volée pendant son acquisition périmait le
  // jeton d'un `openDbWriter` concurrent DÉJÀ SERVI (vainqueur 0/4 compacts, fenced()=false).
  // C'est pour ça que l'autorisation voyage désormais JUSQUE DANS la transaction : le seul
  // instant où « ai-je encore le droit » a une réponse utile est celui où l'on commet.
  // ⚠ [RV8] F3 — j'avais écrit ici : « `durableMax` (le journal) reste hors transaction — il
  // est couvert par le rev ET le seq du record, tous deux relus ici : le journal ne bouge pas
  // sans que l'un des deux bouge. » MESURÉ FAUX. `appendLog` n'a AUCUNE loi de clôture (le
  // journal est le seul magasin sans jeton : `add()` nu des deux côtés) et ne touche NI
  // `snapshot.rev` NI `seq`. Le producteur est réel et nommé : le `persist` PIPELINÉ du
  // writer qu'on remplace (§13bis invite à ne pas attendre chaque persist), garé sur son
  // `appendLog` au moment du hand-off. Mesuré : adoption ADOPTÉE avec `lastDurableRev()`
  // PÉRIMÉ, premier geste en fail-stop (« rev N already journaled »), et le record du rev N
  // porte LE GESTE DU MORT — sur `hub-worker-main`, `promote()` compacte et TRONQUE à ligne
  // non bumpée (la précondition exacte du HIGH p27) avant de découvrir la collision.
  // Le journal se relit donc ICI, comme les autres axes. Le coût est un `readLog` sur le
  // SEUL chemin de hand-off — le prix d'un axe qui n'a pas de loi ailleurs.
  const acqSnapRev = acquis.snapshot !== null && isDurableRev(acquis.snapshot.rev) ? acquis.snapshot.rev : 0;
  let durableMaxFrais: number;
  try {
    durableMaxFrais = await durableMaxOf(store, acqSnapRev);
  } catch (err) {
    opts.lease.release();
    throw err;
  }
  if (acquis.line !== line || acquis.writes !== writes || acqSnapRev !== snapRev
      || landedSeqOf(acquis.snapshot) !== snapSeq || durableMaxFrais !== durableMax) {
    opts.lease.release();
    return { forked: true };
  }
  // [RV9] F4 : la clôture après le NOUVEAU dernier await. En déplaçant `durableMaxOf` APRÈS
  // l'acquisition (le recheck du journal), j'ai créé un await de plus entre le dernier
  // stolen-check et le service — et je n'ai pas déplacé la clôture avec lui. Le jumeau
  // `openDbWriter` a la sienne juste avant `makeWriter` ; c'est la loi INV-8.2, et elle vaut
  // pour CHAQUE await ajouté, pas seulement pour ceux qui existaient quand elle a été écrite.
  if (perduLeRole()) { opts.lease.release(); return { forked: true }; }
  return { writer: makeWriter(store, opts.lease, line, writes, snapSeq, acquis.fence, { issuedRev: durableMax, durableRev: durableMax, logSize: durableMax - snapRev }) };
}

/** the writer body, shared by the blind-boot path (openDbWriter — line just bumped) and the
 *  ephemeral-promotion path (adoptDbWriter — SAME line, cursors seeded at the durable point). */
function makeWriter(
  store: DurableStore,
  lease: WriterLease,
  line: number,
  metaWrites: number,
  snapSeq0: number,
  fence: number,                                     // [FENCE] le jeton de CE writer — stampé sur chaque record émis
  seed?: { readonly issuedRev: number; readonly durableRev: number; readonly logSize: number },
): DbWriter {
  let fenced = false;
  // [SPEC-ATK F1] le compteur local d'ATTENTE du CAS : calé sur la dernière lecture du
  // record par CE writer (open/adoption : la porte landedSeqOf ; boot : resynchronisé sur
  // SA lecture), avancé par LA formule partagée (nextSeqFrom) à chaque écriture RÉUSSIE —
  // jamais sur un échec (la re-tentative p23/p25 re-porte la même attente : l'octet n'a
  // pas atterri, le seq du disque non plus). Un compact est UN-À-LA-FOIS par writer
  // (le drain idle est séquentiel — le pipelining est celui de persist) : le compteur
  // n'a pas de course à perdre.
  let snapSeq = snapSeq0;
  let bumpPending = false;                           // [R40] F2 : un bump annoncé dont le snapshot n'a jamais abouti — la re-tentative le réutilise
  let bumpTarget = '';                               // p23: ...pour la MÊME cible seulement (rev + image) — jamais pour une image différente
  let landingNeedsBump = false;                      // p25: l'annonce consommée par un échec — l'ATTERRISSAGE la re-paie
  let disposed = false;
  // [RV10] F1 — LE FAIL-STOP DOIT ÊTRE LISIBLE, PAS SEULEMENT BRUYANT. `fenced()` a
  // désormais DEUX causes qui appellent des réponses OPPOSÉES : (a) le store a refusé un
  // geste (quota, réparation impossible) — la doctrine p15 dégrade en stance éphémère SANS
  // waiter de promotion, « pas d'adoption S3ter au-dessus d'un store qui vient de refuser » ;
  // (b) mon jeton a été PÉRIMÉ — le disque est SAIN et un successeur tient le rôle, donc la
  // bonne réponse est exactement l'INVERSE : servir en mémoire ET armer le waiter, parce
  // qu'il y a quelqu'un à qui la main peut revenir. Mesuré sans cette distinction :
  // `ephemeral=true, ephemeralBase=null, superseded()=false`, zéro bannière, zéro respawn —
  // LECTEUR PERMANENT pour la vie du document, alors que le signal existait.
  let perime = false;
  let issuedRev = seed?.issuedRev ?? 0;              // the +1 cursor — advances at ISSUE
  let durableRev = seed?.durableRev ?? 0;            // the §13bis watermark — at RESOLUTION
  let logSize = seed?.logSize ?? 0;
  const resolved = new Set<number>();                // out-of-order resolutions parked here
  void lease.lost.then(() => { fenced = true; });

  // [RV10] F4 (le TROISIÈME jumeau) : `fenced` est armé par `lost.then` — donc ASYNCHRONE,
  // comme les `stolen` des deux points d'entrée. Un writer dont le lock vient d'être volé
  // franchissait son propre guard et se faisait refuser par la loi du store, où
  // `constaterPerimage` le rattrapait APRÈS coup. Lire la vérité synchrone ici, c'est
  // échouer PLUS TÔT et sur le bon motif — et c'est la même loi aux trois sites.
  const guard = (op: string): void => {
    if (disposed || fenced) throw new FencedError(op);
    // ⚠ [RV11] F1 — MES DEUX CORRECTIFS DE RV10 S'ANNULAIENT. Ce guard lit la vérité
    // synchrone (bien), mais il JETAIT — donc `ecrireMeta()` n'était jamais atteint, donc
    // `constaterPerimage()` n'était jamais appelé, donc la CAUSE n'était jamais posée :
    // `perime()` restait faux, `hub-core` n'armait pas le waiter, et le lecteur permanent
    // que le second correctif devait supprimer restait EXACTEMENT inchangé (mesuré sur six
    // cellules). Un fix qui désarme l'autre : la classe même que ce module poursuit.
    // Ici la cause n'a besoin d'AUCUNE lecture disque pour être connue : si le lock est
    // perdu, quelqu'un l'a pris — un successeur EXISTE, et c'est la définition du périmage.
    if (lease.isLost()) { fenced = true; perime = true; throw new FencedError(op); }
  };

  // [RV9] F1 — CE QUI ÉTAIT ICI ÉTAIT UN TROU, ET LE DILEMME QUI LE PROUVE.
  // RV8 avait fait ajouter une REPRISE : un refus reçu alors qu'on tient encore le lock ne
  // dit pas « tu es mort », il dit « le disque a bougé sous toi » — donc ré-acquérir et
  // ré-émettre une fois, gardé par `!lease.isLost()`. Le commentaire promettait : « un vrai
  // mort ne passe jamais par là : `lease.isLost()` est vrai pour lui. »
  // **C'est FAUX exactement là où le mécanisme existe.** Le résiduel est, par sa définition
  // même, l'instant entre « la plateforme a accordé au successeur » et « la plateforme nous
  // l'a dit » : dans cet instant `isLost()` est FAUX pour un mort. D'où le dilemme, qui n'a
  // pas de troisième branche : si le résiduel n'existe pas, la reprise est du code mort ;
  // s'il existe, la reprise est un trou. MESURÉ (deux agents, repro rejouée) : le compact
  // d'un mort RÉUSSIT ENTIÈREMENT — il re-prend le jeton du vivant (2→3) et son image
  // périmée ÉCRASE celle du successeur au MÊME rev (« égal passe » : le drain legacy, la
  // promotion à bootRev constant, la réparation de boot). `fenced()` FAUX des deux côtés,
  // donc `hub-core` ne supersede jamais : ROLLBACK SILENCIEUX d'un geste durable.
  // La reprise ré-alignait à elle seule TROIS des axes de substitution du mort (`snapSeq`
  // par le catch de compact, `line`+plafond et `fence` par elle-même) : il ne restait que
  // le `rev`, et le rev est le seul axe où l'égalité PASSE.
  //
  // LE REMÈDE EST DE NE PAS RÉ-ACQUÉRIR. Un writer ne peut pas savoir s'il est le vivant ou
  // le mort — aucune information locale ne les sépare dans cette fenêtre. Ce qu'il PEUT
  // faire, c'est ce que le module fait partout ailleurs (doctrine p13 : « un échec de store
  // doit toujours fencer ») : constater que son jeton n'est plus celui du disque et
  // FAIL-STOP. Le dommage devient BRUYANT et BORNÉ — `fenced()` passe à vrai, `hub-core`
  // supersede, le realm draine et respawn, et le boot suivant DOMINE. C'est la seule
  // réponse qui soit sûre pour le mort ET honnête pour le vivant : elle ne prétend pas
  // distinguer ce qui n'est pas distinguable, elle refuse de servir sur un doute.
  const constaterPerimage = async (): Promise<void> => {
    if (fenced || disposed) return;
    let frais: number;
    try { frais = fenceOf(await store.readMeta()); } catch { return; }   // store mort : l'échec d'origine remonte tel quel
    if (frais === fence) return;                     // mon jeton est encore celui du disque ⇒ VRAIE panne
    fenced = true;                                   // périmé : je ne sers plus, et je le DIS (supersede en aval)
    perime = true;                                   // [RV10] F1 : et je dis POURQUOI — voir `perime()`
  };
  /** [RV9] F1 : les trois sites de re-stamp du writer passent par ICI — une seule
   *  formulation de « j'écris ma meta, et si le disque m'a périmé je me FENCE » (leçon 35). */
  const ecrireMeta = async (): Promise<void> => {
    try {
      await store.writeMeta({ line, writes: metaWrites, fence });
    } catch (err) {
      await constaterPerimage();
      throw err;
    }
  };

  return {
    async boot(initial) {
      guard('boot');
      const rawSnapshot = await store.readSnapshot();
      // seal S4-3 p13 HIGH(b): the snapshot rev is DOORED — a non-uint rev used to flow
      // into maxSeen and the p12 repair then WROTE {rev: undefined} back, CEMENTING it:
      // every later session died at its first gesture (welcome(undefined) → commit(NaN) →
      // monotonicity guard → supersede → realm terminated; reboot identical). A rotten rev
      // means the snapshot is untrustworthy: treated as ABSENT — the fold restarts from
      // initial() plus the journal tail, the same trust boundary as no snapshot at all.
      const snapshot = rawSnapshot !== null && isDurableRev(rawSnapshot.rev) ? rawSnapshot : null; // [R39]⇄[p18 MED] les DEUX lanes ont payé le même jour : SAFE integer (1e21 gelait le curseur) — union sur le juge SSOT isDurableRev, jamais une re-formulation inline
      // [SPEC-ATK F1] le compteur d'attente se RESYNCHRONISE sur la lecture de CE boot
      // (pas celle de l'open) : entre les deux, l'octet tardif d'un mort a pu atterrir et
      // bumper le seq — une attente calée sur la lecture d'avant ferait refuser la
      // réparation de CE fold (qui, lui, est frais) par son propre CAS.
      snapSeq = landedSeqOf(rawSnapshot);
      // SORT BY REV before folding: pipelined appends commit out of order, so the PHYSICAL
      // journal can hold [n+1, n] — folded raw, an acked-durable pair would read as a hole
      // and get burned (a silent rollback §13bis forbids). The sort is the belt; the readLog
      // contract note is the brace.
      // [R38] the ENVELOPE door comes BEFORE the sort: a null record threw in the comparator
      // itself, so no belt downstream could ever run. A malformed envelope is a torn record —
      // it counts as a hole, exactly like a rotten cmd (isLogRecordShaped above).
      const rawLog = await store.readLog();
      const tornEnvelopes = rawLog.filter((r) => !isLogRecordShaped(r));
      const log = rawLog.filter(isLogRecordShaped).sort((a, b) => a.rev - b.rev);
      let state = snapshot !== null ? snapshot.state : initial();
      let rev = snapshot !== null ? snapshot.rev : 0;
      const snapRev = rev;
      // Un envelope déchiré est REPORTÉ (donc la réparation se déclenche) mais ne force PAS le
      // gap : son rev est inconnu, or s'il en portait un DANS le tail, son absence de la série
      // triée devient un TROU DE REV que la ceinture d'à côté attrape déjà — et la conclusion y
      // est plus fine (le préfixe prouvé contigu SURVIT). Forcer gapped ici faisait perdre tout
      // le tail sain sur un seul octet pourri, sans rien prouver de plus.
      const dropped: LogRecord[] = [...tornEnvelopes];
      let maxSeen = rev;
      let tail = tornEnvelopes.length;
      let gapped = false;
      for (const record of log) {
        if (record.rev <= snapRev) continue;         // pre-compaction leftovers: skipped, idempotent
        if (record.rev > maxSeen) maxSeen = record.rev;
        tail += 1;
        if (gapped || record.rev !== rev + 1) {      // a hole ends the valid prefix — nothing
          gapped = true;                             // past it may apply (orphan poisoning)
          dropped.push(record);
          continue;
        }
        // [R37] the replay DOOR (measured): an UNINTERPRETABLE record is a HOLE, not a
        // refusal — its EFFECT was never defined here, so every successor's precondition is
        // unknowable: it ends the valid prefix exactly like a rev gap. Uninterpretable is
        // exactly two things: (a) a kind TODAY's closed union does not carry, and (b) an
        // apply that throws raw (a payload the reducer cannot even read — cmd=null,
        // rect=null, commands=5). NOT the full wire shape: isCommandShaped tightens across
        // builds, and folding HISTORY through today's wire door would burn acked tails
        // behind every tightening (measured: the detach-'' poison seed — shape-refused,
        // reducer-interpretable, repaired downstream — turned five witnesses red). A KNOWN
        // kind that REFUSES stays a contiguous no-op; known-but-dirty applies and the boot
        // repair owns it. Shipped without this door, the p11 cure routed unknown kinds into
        // the refusal channel — the healthy tail applied OVER the skipped effect and was
        // COMPACTED canonical while three texts promised truncation; and cmd=null re-threw
        // the same TypeError on every boot, snap:null, log intact — a PERMANENT brick
        // ("real bugs stay loud" is the LIVE path's law; at replay, loud = bricked).
        // RÉCONCILIATION seal S4-3 p13 HIGH(a) ⇄ [R37] (les deux lanes ont payé le MÊME
        // crash le même jour) : p13(a) pliait un throw « comme un refus » (drop-one, la
        // monotonie continue) pour que le boot survive à un état de snapshot pourri. Le
        // raffinement [R37] garde toute sa moitié vive — JAMAIS un boot mort, la ceinture
        // attrape, la ligne d'époque cesse d'enfler — et durcit la moitié queue : un throw
        // signifie que l'effet N'A JAMAIS EU LIEU, donc les successeurs plieraient sur un
        // état qui ne le porte pas — le même orphan poisoning qu'un trou de rev (mesuré :
        // un dock-as-tab dépendant appliqué contre le pane non déplacé, puis COMPACTÉ
        // canonique). Les témoins p13 tiennent sous cette sémantique : ils épinglent la
        // survie et le serve sous porte, pas le drop-one (un seul record, rien après).
        // [R38] RÉCURSIF dans les batches (voir isInterpretableCommand) : ne juger que le kind
        // du SOMMET laissait `batch[ kind-étranger ]` passer pour interprétable — le bras batch
        // recurse applyToWs, dont le default total REFUSE, donc le fold voyait un no-op contigu
        // et la queue saine s'appliquait par-dessus un effet qui n'a jamais eu lieu.
        if (!isInterpretableCommand(record.cmd)) {
          gapped = true;
          dropped.push(record);
          continue;
        }
        let r: ReturnType<typeof tryApplyCommand>;
        try {
          r = tryApplyCommand(state, record.cmd);
        } catch {
          gapped = true;
          dropped.push(record);
          continue;
        }
        if (r.applied) {
          state = r.state;
        } else {
          dropped.push(record);                      // refused-but-contiguous: rev consumed —
        }                                            // monotonicity continues past it
        rev = record.rev;
      }
      issuedRev = maxSeen;
      durableRev = maxSeen;
      logSize = tail;
      // seal S4-3 p12 HIGH ×2 (measured): the torn-tail repair is (a) FENCED — it used to
      // write BEFORE isProvenNewerSchema was ever consulted, so a v1 build booting on a v2
      // disk OVERWROTE the newer snapshot with the v1 fold and TRUNCATED the newer build's
      // journal (its rev-6 gesture never replayable again; both the hub and legacy twins);
      // a proven-newer state boots read-only and never appends, so torn revs need no
      // burning — and (b) BEST-EFFORT: the bare awaits made a write failure (a quota that
      // lets the small writeMeta through and refuses the BIG writeSnapshot) REJECT boot()
      // — the p6 chain at a new site (hub never bound / legacy white screen), against
      // boot-layout's own graved invariant « a writes-broken store must degrade this boot
      // to READER ». A failed repair fences the writer (the module's fail-stop): the state
      // stays served, the first persist sees the fence, the hub supersedes.
      if (dropped.length > 0 && !isProvenNewerSchema(state)) {
        try {
          // REPAIR (pinned order): burn the torn revs — snapshot the valid prefix AT
          // maxSeen, then truncate. Future appends start past every rev the journal has
          // ever carried; a crash between the two steps leaves ≤ maxSeen leftovers.
          guard('boot');                             // [R41] F2 : la MÊME loi au jumeau — entre
          try {
            await store.writeSnapshot({ rev: maxSeen, state, line, seq: snapSeq, fence });
          } catch (err) {
            // [RV2] F1 ⇄ seals p42/p43 : la lane sœur a payé la MÊME fenêtre le même jour,
            // avec la version COMPLÈTE (re-lecture, garde `newerNow` contre le dommage p12,
            // loi du perdant qui DÉGRADE sans jeter). Sa guérison vit dans le catch de la
            // réparation, plus bas. Ma ré-émission ICI n'avait pas la garde de schéma :
            // je la retire au profit de la sienne — la meilleure implémentation gagne.
            throw err;
          }
          snapSeq = nextSeqFrom(snapSeq);            // l'octet a atterri — le compteur suit
          guard('boot');                             // readSnapshot+readLog : un vol pendant ces
                                                     // await laissait un writer fencé AVANCER la
                                                     // marque durable (5→9 mesuré) sur un disque
                                                     // qu'il ne possède plus, puis sauter la
                                                     // troncature : le successeur sert rev 9 avec
                                                     // dropped:0 alors que le record est encore là.
          await store.truncateLog(maxSeen);
          logSize = 0;
        } catch (err) {
          if (err instanceof FencedError) throw err; // the guard mirror stays loud (sealed witness)
          // seal p42 MED (measured): the repair's CAS expectation was captured at :725,
          // BEFORE readLog + the whole fold — the LONGEST window of the module. A dead
          // writer's parked byte landing inside it made the LIVE repair refuse and fence
          // for the whole session (legacy default path: no ring — the entire session lost
          // at reload; measured 2 bricks / 56 landing points, exactly readLog and this
          // write). Re-sync and RETRY once, ONLY when the disk actually moved — the
          // `landed !== snapSeq` guard IS the condition, not an ornament: retry-on-any-
          // failure was measured RED against [R43] F1 (a STOLEN boot redoing the rollback)
          // and p13 MED (a transient store failure must still fence).
          let healed = false;
          try {
            // seal p43 HIGH (measured): the p12 law (!isProvenNewerSchema, above) was
            // evaluated on the disk read at BOOT — the heal writes against a disk whose
            // content CHANGED (that IS its precondition). Before p42 the seq axis
            // accidentally shielded the newer byte (refusal ⇒ fence); the heal re-syncs and
            // walks right past it: measured, a v1 fold OVERWROTE a v2 snapshot and
            // TRUNCATED its journal (the rev-9 gesture of the newer build destroyed, never
            // replayable) — the p12 damage reopened by my own retry arm. Re-read testifies:
            // same trust boundary as landedSeqOf (a rot-rev record testifies on no axis).
            const reread = await store.readSnapshot();
            const newerNow = reread !== null && isDurableRev(reread.rev) && isProvenNewerSchema(reread.state);
            const landed = landedSeqOf(reread);
            // the vol-during-heal law is the LOSER'S law (sealed twin witness): DEGRADE,
            // never throw — soft checks here, no guard() (a stolen heal ends fenced=true
            // with boot() still resolving, exactly like the original repair's failure arm).
            if (landed !== snapSeq && !newerNow && !fenced && !disposed) {   // FOREIGN byte, not a store failure — and never over a newer schema (p43)
              snapSeq = landed;
              // [RV3] F3 ⇄ seal p46 — 10e RÉCONCILIATION CROISÉE : les DEUX lanes ont trouvé
              // et payé ce site le même jour, avec le même remède. Commentaire retenu : le leur
              // (il nomme le mécanisme — les checks mous sont SYNCHRONES et l'octet atterrit ENTRE eux).
              // seal p46 HIGH (measured): the heal is the 4th write site of the module and was
              // the ONLY one not stamping the [FENCE] token — its three siblings (:626 re-stamp,
              // :904 repair, :1093 compact) all do. The p45 soft checks are SYNCHRONOUS: the
              // entry one sees fenced=false, the truncate one sees fenced=true, and BETWEEN
              // them the byte has already landed. A successor ACQUIRING mid-write bumps
              // line+fence in the meta without touching the snapshot, so the seq/rev/line axes
              // all pass — only the fence axis can refuse, and an unstamped record cannot be
              // judged on it: measured, the loser's v1 fold DESTROYED the winner's image.
              await store.writeSnapshot({ rev: maxSeen, state, line, seq: snapSeq, fence });
              if (!fenced && !disposed) {            // stolen DURING the heal write ⇒ never the destructive truncate
                snapSeq = nextSeqFrom(snapSeq);
                await store.truncateLog(maxSeen); logSize = 0; healed = true;
              }
            }
          } catch { /* store failure during the heal: fall through to the fail-stop */ }
          // [RV10] F1 : la réparation de boot est le QUATRIÈME site qui peut fencer, et le
          // seul qui n'enregistrait pas la CAUSE. Or c'est précisément là que le périmage
          // frappe un boot (mesuré : `ephemeral=true, ephemeralBase=null` — lecteur permanent
          // alors qu'un successeur tenait le rôle). On CONSTATE avant de fencer : le constat
          // lit le disque et ne pose `perime` que si le jeton n'est plus le nôtre — une vraie
          // panne de store reste une panne, et la stance p15 la couvre comme avant.
          if (!healed) { await constaterPerimage(); fenced = true; }
        }
      }
      return { state, rev: maxSeen, dropped };
    },

    async persist(cmd, rev) {
      guard('persist');
      if (!isDurableRev(rev) || rev !== issuedRev + 1) {   // [R41] F5 : même juge que tout scalaire rev (2^53 passait isInteger et issuedRev+1 pouvait le rejoindre par flottant — le curseur gelé une couche SOUS les portes de fil)
        throw new Error(`db-writer.persist: rev ${rev} breaks monotonicity (issued ${issuedRev}) — a second writer?`);
      }
      issuedRev = rev;                               // at ISSUE — pipelined persists stay legal
      logSize += 1;
      try {
        await store.appendLog({ rev, cmd });
      } catch (err) {
        fenced = true;                               // FAIL-STOP: a torn journal writer is dead
        throw err;
      }
      if (fenced) throw new FencedError('persist');  // lost mid-write: the caller must not purge
      // CONTIGUOUS watermark: a resolution past a hole parks until its predecessors land —
      // the §13bis purge must never eat a command whose journal write actually failed.
      resolved.add(rev);
      while (resolved.has(durableRev + 1)) {
        resolved.delete(durableRev + 1);
        durableRev += 1;
      }
    },

    async compact(state, rev) {
      // [R40 F1]⇄[p20 LOW] — LES DEUX LANES ONT PAYÉ CE MÊME DÉFAUT LE MÊME SOIR (4e
      // réconciliation du jour) : le bump p19 s'écrivait AVANT la clôture, donc un writer
      // FENCÉ/disposé (steal §13bis — le drill scellé ; compaction idle tirée après la
      // perte du rôle ; drain du jumeau legacy qui re-compacte à CHAQUE geste) réécrivait
      // {line: SA vieille ligne} par-dessus celle de son successeur : époque RECULÉE
      // ({line:2}→{line:1}), le boot suivant réémettait une ligne DÉJÀ SERVIE et la
      // régression bi-clé §13bis redevenait aveugle. Le témoin scellé n'épinglait que le
      // JET, jamais l'absence d'EFFET DE BORD (classe gate-d'un-seul-côté [R30]) — d'où la
      // loi neuve : un témoin de refus LIT l'état après le rejet.
      guard('compact');
      if (!isDurableRev(rev) || rev > durableRev) {   // [R41] F5 : même juge — un rev de compaction non-sûr écrirait un snapshot que la porte de boot classerait pourri (ABSENT) : toute l'histoire compactée perdue au reboot suivant
        throw new Error(`db-writer.compact: rev ${rev} is ahead of the durable log (durable ${durableRev})`);
      }
      // p19: bump the adoption fingerprint FIRST — a crash between the bump and the
      // snapshot over-counts, which forks a pending adoption WRONGLY ONCE (fail-safe);
      // bump-last would let a moved snapshot hide under an unmoved counter (the erasure).
      // [R41] F3 ⇄ seal p23 (les DEUX lanes ont payé le MÊME 13e « défaut dans le fix »
      // le même soir — 6e réconciliation) : mon revert rendait le bump INCONDITIONNEL par
      // tentative (l'arbitrage : SUR-compter est fail-SAFE — une fourche réparable —,
      // SOUS-compter est fail-DANGEREUX — l'érasure silencieuse p19) ; p23 a mesuré la
      // MÊME érasure (drain legacy à bootRev CONSTANT, re-tentative post-échec avec une
      // image coalescée FRAÎCHE ⇒ disque bougé à writes IMMOBILE, 3 gestes durables
      // effacés, superseded=false) et porte la cure COMPLÈTE là où mon revert était
      // conservateur : l'idempotence est PAR CIBLE (rev + image) — re-tenter la MÊME image
      // ne re-bumpe pas (la propriété anti-île [R40] survit : « wrongly ONCE » PAR IMAGE),
      // une image DIFFÉRENTE sous bump en attente est UN MOUVEMENT DE PLUS et re-bumpe.
      // Arbitre des unions : les témoins des deux lanes verts ENSEMBLE (le mien discrimine
      // par images distinctes au rev gelé ; le leur épingle le « once » same-image).
      // seal p23 HIGH (measured): the pending bump covers ONE target — an « idempotent under
      // failure » counter must be idempotent PER TARGET, or the idempotence launders the very
      // movement it is charged to count. Reused for a DIFFERENT image, the window
      // [writeMeta landed ; next writeSnapshot landed] moved the disk at writes IMMOBILE —
      // and the one producer is the DEFAULT production path: the legacy drain compacts at a
      // CONSTANT bootRev (line/snapRev/durableMax all frozen), retries after any failure
      // with a FRESH coalesced state. Measured: gesture lost to quota, hub captures
      // writes=2, next gesture LANDS at writes=2, adoption « unchanged » ⇒ promotion erased
      // 3 durable gestures, superseded=false. The target print is computed ONLY on the
      // failure path and under a pending bump — the nominal path never stringifies.
      if (!bumpPending) {
        metaWrites = isDurableRev(metaWrites + 1) ? metaWrites + 1 : 1;   // [R43] F3 : le producteur n’émet que du juge-légal — axe saturé ⇒ espace neuf (la loi du store l’admet)
        await ecrireMeta();                          // [FENCE] un writer RE-STAMPE son jeton ; [RV9] F1 : et se FENCE si le disque l'a périmé (jamais de reprise)
        bumpPending = true;
      } else if (targetPrint(rev, state) !== bumpTarget) {   // [R42] F1 : print INJECTIF (JSON écrase NaN/±∞/-0/undefined — deux images distinctes au même print blanchissaient le mouvement)
        metaWrites = isDurableRev(metaWrites + 1) ? metaWrites + 1 : 1;   // [R43] F3 idem — a DIFFERENT image under a pending bump is one more disk movement
        await ecrireMeta();                          // [FENCE] un writer RE-STAMPE son jeton ; [RV9] F1 : et se FENCE si le disque l'a périmé (jamais de reprise)
        landingNeedsBump = false;                    // fresh announce, back-to-back with its landing
      } else {
        // seal p25 HIGH (measured): the SAME image retried used to land WITHOUT a bump —
        // writes marked the ANNOUNCE, not the LANDING, so any capture inside
        // [writeMeta landed ; writeSnapshot landed] read two IDENTICAL prints over a disk
        // that MOVED (producer: a drag dropped in place re-emits move-float at the same
        // rect — JSON-identical image — and the legacy drain retries it after a transient
        // quota; measured: adoption « unchanged », promotion erased the gesture, 55→10,
        // realm alive). The landing re-pays the announce the earlier failure consumed.
        // [R44] F2 : le résiduel gravé ici est FERMÉ — le design (b) est livré (le store
        // assigne `seq` dans la même écriture que l'état, et l'adoption le compare en 5e
        // axe). La fenêtre annonce→atterrissage n'était PAS étroite : l'événement qui
        // fence (éviction/dispose) EST celui qui accorde le lease au lecteur de writes
        // (waitAcquire bloquant du hand-off) — le guard SÉLECTIONNAIT le cas où la
        // comptabilité manque. Ce writeMeta d'atterrissage reste la CEINTURE (p19-compat).
        landingNeedsBump = true;
      }
      // The PINNED §13bis order: snapshot(revS) FIRST, truncate ≤ revS SECOND — a crash
      // between the two leaves harmless ≤ revS leftovers that boot() skips.
      // [R41] F2 — la clôture est COLLÉE à l'écriture, pas seulement en tête d'appel :
      // entre le guard d'entrée [R40] et ce writeSnapshot vit un await (le writeMeta du
      // bump), et un vol PENDANT cet await laissait un writer fencé ÉCRASER le snapshot du
      // writer légitime (mesuré : rollback silencieux servi). HORS du try : un FencedError
      // n'est pas un échec de snapshot — il ne doit jamais mémoriser une cible.
      guard('compact');
      // [RV1] F1 ⇄ seal p41 HIGH — LES DEUX LANES ONT PAYÉ LE MÊME DÉFAUT LE MÊME JOUR
      // (7e réconciliation croisée ; code IDENTIQUE au caractère près, mesures jumelles) :
      // le CAS BOUCLANT. Un compteur d'attente qui ne re-lit JAMAIS échoue pour
      // toujours — l'octet d'un mort atterri dans la fenêtre [open/boot du successeur ;
      // son premier snapshot] portait une attente FRAÎCHE (la 5e porte de R43-F1 : rev
      // gelé ∧ record encore à la ligne du MORT ∧ plafond aveugle ∧ CAS vierge — et
      // sous §11.5 ou l'adoption, l'axe ligne n'existe pas du tout) ; le compteur du
      // successeur devenait STALE À VIE : 3-4 compacts consécutifs refusés par SON
      // PROPRE CAS (« the law accuses the living »), fenced=false, zéro signal, journal
      // jamais tronqué, boot suivant ≡ l'image du mort — mesuré des DEUX côtés : SANS
      // l'axe seq le même successeur convergeait (le 21e « défaut dans le fix »).
      // [RV2] F1 — ET LA RE-TENTATIVE VIT ICI (le 22e) : RV1 recalait l'attente en
      // comptant sur « la re-tentative du drain » — or la re-tentative appartient à
      // l'APPELANT, et trois appelants sur quatre n'en ont pas (mesuré : promote() S3ter
      // DISPOSE au premier échec — promotion perdue, 40 gestes d'une session effacés au
      // rechargement, realm terminé sous cap serré ; la réparation de boot FENÇAIT sans
      // même recaler — lecteur pour la vie du document ; seul le drain legacy re-tentait).
      // La boucle est donc DANS compact (SSOT — leçon 35, jamais quatre appelants) : au
      // refus, recaler sur la VÉRITÉ du disque (une lecture, sous le lock) et ré-émettre
      // UNE fois — la garde « l'attente a BOUGÉ au recalage » distingue le refus-CAS
      // (un octet étranger a atterri : on le RECOUVRE) d'un échec de store (quota : rien
      // n'a atterri, l'attente ne bouge pas, on jette — p23/p25 intacts, le drain reste
      // la 2e ceinture). Un DEUXIÈME octet étranger entre le recalage et la ré-émission
      // (hostile continu) fait échouer honnêtement (une seule ré-émission — jamais une
      // boucle infinie ; fail-safe, consigné). Le MORT, lui, ne repasse jamais ici
      // (fencé au guard d'entrée — mesuré : sa promesse rejette).
      // [FENCE] la boucle RESTE — mais son emploi a CHANGÉ de main : contre un writer
      // moderne, l'octet du mort ne peut plus atterrir (jeton), donc rien n'empoisonne
      // l'attente. Elle couvre désormais le TIER LEGACY : un octet SANS jeton (vieux
      // build, disque d'avant la clôture) échappe à la loi de clôture et peut encore
      // bouger le disque sous le vivant — c'est exactement RV1/RV2, et les retirer
      // rouvrirait leur trou sur ce chemin. Recaler puis ré-émettre UNE fois (la garde
      // « l'attente a BOUGÉ » distingue l'octet étranger d'un échec de store).
      for (let attempt = 0; ; attempt++) {
        try {
          await store.writeSnapshot({ rev, state, line, seq: snapSeq, fence });   // [FENCE] l'autorité ; [R44] F1 l'époque ; [SPEC-ATK F1] l'attente intra-writer
          break;
        } catch (err) {
          bumpTarget = targetPrint(rev, state);      // cold: only a failed image is remembered
          const staleBefore = snapSeq;
          try { snapSeq = landedSeqOf(await store.readSnapshot()); } catch { /* store mort à la relecture : l'attente reste — le prochain échec recale */ }
          if (attempt === 0 && snapSeq !== staleBefore && !fenced && !disposed) continue;
          // [RV9] F1 : le JUMEAU, sur le record — un refus peut porter l'axe du JETON (un
          // acquéreur a périmé le mien dans le résiduel du CAS) et non l'axe seq. On ne
          // ré-acquiert PAS (voir constaterPerimage) : on constate, on se fence, on jette.
          await constaterPerimage();
          throw err;
        }
      }
      bumpPending = false; bumpTarget = '';          // le mouvement annoncé a atteint le disque
      snapSeq = nextSeqFrom(snapSeq);                // [SPEC-ATK F1] — et le compteur d'attente le suit
      guard('compact');                              // a steal DURING the snapshot write must
      if (landingNeedsBump) {                        // p25: re-pay the consumed announce AT the landing (guarded above — a fenced
        landingNeedsBump = false;                    // writer never writes; window snapshot→this writeMeta = the graved residual)
        metaWrites = isDurableRev(metaWrites + 1) ? metaWrites + 1 : 1;   // [R43] F3 ⇄ p25 (union) : le 3e site producteur de writes, arrivé PAR le merge — même repli juge-légal que ses deux jumeaux
        await ecrireMeta();                          // [FENCE] un writer RE-STAMPE son jeton ; [RV9] F1 : et se FENCE si le disque l'a périmé (jamais de reprise)
      }
      await store.truncateLog(rev);                  // never reach the destructive truncate
      logSize = issuedRev - rev;                     // exact: revs are contiguous (+1 enforced)
    },

    lastDurableRev: () => durableRev,
    line: () => line,
    logSizeSinceSnapshot: () => logSize,
    fenced: () => fenced || disposed,
    perime: () => perime,                            // [RV10] F1 : la CAUSE, pour que l'appelant réponde juste
    dispose() {
      if (disposed) return;
      disposed = true;
      lease.release();
    },
  };
}

// ── Reference implementations (the reference-host pattern — tests + dev harnesses) ────────────

/** In-memory DurableStore with an optional WRITE GATE (hold writes pending to test the
 *  applied-vs-durable separation) and full introspection. */
export function createMemoryDurableStore(): DurableStore & {
  /** snapshot of the raw storage (introspection — crash tests rebuild a writer over it). */
  peek(): { snapshot: SnapshotRecord | null; log: readonly LogRecord[]; meta: MetaRecord | null };
  /** hold every subsequent JOURNAL write (append/snapshot/truncate) un-resolved until
   *  `open()` runs — or fail them via `drop()` (the OS-loss twin). Boot-control meta
   *  writes pass through (the instrument models §13bis durability lag, not a dead IDB). */
  gate(): { open(): void; drop(): void };
} {
  let snapshot: SnapshotRecord | null = null;
  let log: LogRecord[] = [];
  let meta: MetaRecord | null = null;
  let pending: { resolve: () => void; reject: (e: Error) => void }[] | null = null;
  const gatePoint = (): Promise<void> => {
    if (pending === null) return Promise.resolve();
    return new Promise((resolve, reject) => { (pending as { resolve: () => void; reject: (e: Error) => void }[]).push({ resolve, reject }); });
  };
  return {
    readMeta: async () => meta,
    async writeMeta(next) {
      // NOT gated: the gate instruments the JOURNAL cycle (§13bis durability lag on
      // append/snapshot/truncate); meta is a boot-control write — a gated boot would
      // deadlock every gate-then-respawn witness while modeling nothing real.
      // [R42] F4 : mais MONOTONE — l'écriture tardive d'un writer volé ne restaure jamais
      // l'empreinte d'avant le geste de son successeur (parité op-for-op avec IDB).
      if (metaRegresses(meta, next, snapshot)) {   // [R46] F1 : le juge voit les DEUX records ; [RV3] F1 : + l'axe du JETON
        throw new Error(metaVetoMessage(meta, next));
      }
      // [RV3] F1 : une écriture SANS jeton ne peut pas EFFACER celui du disque (un vieux
      // build, une fixture) — sinon le writer vivant se ferait refuser par la loi de
      // record (son jeton ≠ meta absente). Le store le PRÉSERVE : le jeton n'appartient
      // pas à l'écrivain qui passe, il appartient au disque.
      meta = metaPreservingFence(meta, next);
    },
    readSnapshot: async () => snapshot,
    // [SEAM] l'acquisition ATOMIQUE : ici, le modèle d'exécution mono-thread de JS EST
    // l'atomicité (aucun await entre la lecture et l'écriture) — l'analogue exact de la
    // transaction IDB d'en face. Elle NE PASSE PAS par la loi de `writeMeta` : c'est le
    // store lui-même qui produit la valeur, il n'y a pas d'octet tardif à juger.
    async acquireEpoch(bumpLine, stillAuthorized) {
      const e = computeEpoch(meta, snapshot, bumpLine);
      // [RV8] F1 : l'AUTORISATION se lit à l'instant de COMMETTRE, pas à celui de demander.
      if (stillAuthorized !== undefined && !stillAuthorized()) throw new UnauthorizedAcquisitionError('memory acquireEpoch');
      meta = { line: e.line, writes: e.writes, fence: e.fence };
      return { ...e, snapshot };
    },
    readLog: async () => [...log],
    async appendLog(record) {
      await gatePoint();
      // [R39] parité op-for-op avec IDB (keyPath 'rev') ET §13bis : un rev déjà journalisé
      // ne se réécrit JAMAIS — mesuré, IDB `put` remplaçait en dernier-gagne (l'append
      // tardif d'un writer fencé écraserait un record acké : rollback silencieux), pendant
      // que ce miroir empilait le doublon. IDB passe à add() (ConstraintError) ; le miroir
      // refuse pareil — les deux stores répondent d'une seule voix.
      // [SPEC-ATK F8] la parité est une parité de CLÉ, pas de forme : IDB `add()` (keyPath
      // 'rev') refuse par ConstraintError toute clé ÉGALE — enveloppe déchirée comprise
      // (mesuré sur fake-indexeddb : {rev:'3'} deux fois = 1er accepté, 2e refusé ; le
      // miroir empilait les deux). Le doublon se juge donc sur la clé BRUTE. Divergences
      // résiduelles CONSIGNÉES (§10 de la spec) : une clé invalide pour IDB (NaN, null,
      // objet) y meurt au PREMIER add (DataError) quand le miroir l'accepte — hostile pur,
      // persist() doue chaque rev avant d'écrire.
      const rev = (record as { rev?: unknown } | null)?.rev;
      if (log.some((r) => (r as { rev?: unknown } | null)?.rev === rev)) {
        throw new Error(`appendLog: rev ${String(rev)} already journaled — a second writer?`);
      }
      log.push(record);
    },
    async writeSnapshot(next) {
      // [R47] F2 : les jumeaux sont capturés à L'ENTRÉE (l'analogue de la portée IDB,
      // prise à la CRÉATION de la tx — [SNAP,META] verrouillés avant tout autre write) :
      // jugé à l'atterrissage avec l'état vivant, le miroir rendait le verdict OPPOSÉ à
      // la plateforme dans LES DEUX sens (mort accepté / convalescent refusé — mesuré).
      // Résiduel documenté : le gate() modélise la LATENCE de durabilité, pas la
      // contention de portée (en IDB un writeMeta émis APRÈS un writeSnapshot en vol
      // ATTEND la portée ; le miroir le laisse atterrir — l'ordre d'ÉMISSION fait foi).
      const prevAtEntry = snapshot;
      const metaAtEntry = meta;
      await gatePoint();
      // [R48] F2 : le jugement est DOUBLE — l'ENTRÉE ET l'ATTERRISSAGE. Mon modèle R47
      // était FAUX : la portée IDB SÉRIALISE (un tx retardé lit l'état COURANT quand il
      // s'exécute = jugement-atterrissage) ; la capture seule GELAIT prev===null sur le
      // disque vierge — la 1re compaction parquée d'un mort effaçait 3 gestes durables du
      // successeur (jour 1, chemin nominal, boot propre), R43-F1 ROUVERTE — et parkSnap,
      // l'instrument des témoins R43, est structurellement aveugle au gel (prevAtEntry ===
      // prevAtLanding par construction) : la suite restait verte sur une loi INERTE.
      // Refuser sous L'UNE OU L'AUTRE paire — matrice mesurée : octet-du-mort ⇒ entrée
      // refuse ; compact-tardif R43 ⇒ atterrissage refuse ; nominal et re-stamp ⇒ passent.
      // [R48] F4 : le message nomme la paire qui a refusé (jamais un record non jugé).
      const atEntry = snapshotVeto(prevAtEntry, next, metaAtEntry);
      const atLanding = snapshotVeto(snapshot, next, meta);
      if (atEntry !== null || atLanding !== null) {
        // [SPEC-ATK F6/F7] la voix vient du COMPOSEUR partagé (une seule voix, l'axe nommé,
        // jamais un record fantôme sur le plafond) — la paire reste celle qui a refusé.
        const entry = atEntry !== null;
        throw new Error(snapshotVetoMessage(entry ? atEntry : (atLanding as SnapshotVetoAxis), entry ? prevAtEntry : snapshot, next, entry ? metaAtEntry : meta, entry ? 'entrée' : 'atterrissage'));
      }
      snapshot = { ...next, seq: nextSnapshotSeq(snapshot) };   // [R44] F2 : le seq est ASSIGNÉ ICI, atomique avec l'état — l'ATTENTE fournie ([SPEC-ATK F1]) ne s'écrit jamais
    },
    async truncateLog(upToRev) {
      await gatePoint();
      // [R38] the torn clause of the contract: an unshaped envelope (null record, string
      // rev, 1e21) is unaddressable by rev — kept, it re-tears every future boot (and the
      // OLD filter even THREW on a null record, fencing the repair it was serving).
      log = log.filter((r) => isLogRecordShaped(r) && r.rev > upToRev);
    },
    peek: () => ({ snapshot, log: [...log], meta }),
    gate() {
      pending = [];
      const mine = pending;
      return {
        open() {
          if (pending === mine) pending = null;
          for (const w of mine) w.resolve();
        },
        drop() {
          // the OS-loss twin (§13bis crash between applied and durable): gated writes FAIL
          // and their mutations never land — the journal keeps only what preceded the gate.
          if (pending === mine) pending = null;
          for (const w of mine) w.reject(new Error('memory-store: write dropped (simulated loss)'));
        },
      };
    },
  };
}

/** In-memory WriterLockHost: one holder per name; `steal(name)` fences the current holder and
 *  lets the next acquire succeed (the §13bis supersession drill). */
export function createMemoryLockHost(): WriterLockHost & { steal(name: string): void } {
  const holders = new Map<string, { fence(): void }>();
  return {
    async acquire(name) {
      if (holders.has(name)) return null;
      let fenceResolve: () => void = () => {};
      const lost = new Promise<void>((resolve) => { fenceResolve = resolve; });
      let perdu = false;                               // [RV8] la vérité SYNCHRONE de la perte
      const marquer = (): void => { perdu = true; fenceResolve(); };
      const entry = { fence: marquer };
      holders.set(name, entry);
      return {
        lost,
        isLost: () => perdu,
        release: () => {
          if (holders.get(name) === entry) holders.delete(name);
          marquer();
        },
      };
    },
    steal(name) {
      const holder = holders.get(name);
      if (holder) {
        holders.delete(name);
        holder.fence();
      }
    },
  };
}
