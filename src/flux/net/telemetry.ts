// src/flux/net/telemetry.ts — N14 flux-net : la télémétrie EST un flux (§8.3) — deux
// FAMILLES disjointes par leur statut d'ORACLE, instantané borné, anneau LOD décimé,
// isolation per-app stricte, promotion en Series réservée au comptable.
//
// ── La loi que ce module rend STRUCTURELLE ─────────────────────────────────────────────
// §8.3 : « Un déclencheur `Govern` CLASSÉ ne lit qu'un COMPTE ou un RATIO-de-budget
// server-reproductible (jamais un taux par-seconde-wall ni une jauge instantanée de backlog
// comme `queueDepth`), sinon le rejeu du superviseur dépendrait d'une valeur device-variable
// — cassant son propre anti-triche. »
//
// Une telle loi ne survit pas en commentaire : au 3ᵉ champ ajouté, quelqu'un branchera une
// politique sur `byteRate` parce que « c'est juste un nombre ». On la rend donc VRAIE PAR
// CONSTRUCTION, en une seule table :
//
//   • `FIELDS` est l'UNIQUE endroit où la famille d'un champ est déclarée (doctrine N7 :
//     un classifieur = 1 table SSOT, jamais un prédicat qui dérive). `FIELD_FAMILY` en est
//     une VUE dérivée et gelée — la SSOT a changé de nom en r5, quand la table est passée
//     de chaînes à des enregistrements {fam, rec} (puis {fam, rec, loc} en r16).
//   • Les TYPES en sont DÉRIVÉS (`CountedPath`/`MeasuredPath` par mapped type) : le
//     compilateur refuse déjà `classedRead(s, 'byteRate')`.
//   • Les deux GARDES d'exécution lisent la MÊME table : `classedRead` (le seul lecteur
//     qu'un déclencheur classé ait le droit d'appeler) et `seriesPoint` (la seule promotion
//     vers `net:source`). Elles ne peuvent donc pas DIVERGER — et un champ ajouté SANS
//     entrée de table est, par défaut, ni lisible ni promouvable (fail-closed).
//   • Un chemin MESURÉ demandé à `classedRead` rend `null` ET s'incrémente dans un compteur
//     (`measuredRefused`) : la tentative est elle-même observable, jamais silencieuse.
//
// ── Comptée vs mesurée (§8.3, le critère est l'ORACLE, pas l'unité) ────────────────────
// (i) COMPTÉE — host-autoritative, DÉTERMINISTE, byte-identique : cumuls (`bytesIn`,
//     `bytesOut`, `msgs`), santé COMPTÉE (`errors`, `reconnects`), RATIOS de budget
//     (`budgetUse.*`, déterministes car cumul/budget) et qualité de feed (`dataQuality.*`,
//     comptés au rang d'un événement). Promouvables en `Series` ET lisibles par un
//     raisonnement de gouvernance REJOUABLE.
// (ii) MESURÉE — wall-clock ou résident device-variable : `byteRate`, `msgRate` (un
//     DÉNOMINATEUR wall-clock n'est pas byte-identique), `stalenessBars` (now − dernière
//     barre close), `queueDepth` (jauge de backlog instantanée : arrivées − drains) et
//     `openedAtMs` (r16 — la lecture BRUTE de l'horloge hôte : ni un COMPTE ni un RATIO,
//     les deux seuls termes de l'énumération §8.3, et non server-reproductible au même
//     titre que `ram`). Présentation/bus SEUL — jamais une `Series`, jamais l'oracle.
// Le couple est délibéré LÀ OÙ IL EXISTE : `msgRate↔msgs`, `byteRate↔bytesIn/Out`, plus les
// ratios `budgetUse.*` — un déclencheur se branche sur le second, exactement la discipline
// §8.5 « déclencher sur budgetUse.bytesPct, jamais sur byteRate brut ».
// r22 : la formule d'origine — « CHAQUE champ mesuré a son comptable » — était une
// UNIVERSELLE FAUSSE : elle ne tient que pour 2 des 9 mesurés. Elle a DÉRIVÉ sous deux
// correctifs qui ne l'ont pas relue — r11 a ajouté les quatre mesures de pane
// (cpuPct/gpuPct/lastFrameMs/ram), r16 a fait passer `openedAtMs` dans cette famille.
// `openedAtMs`, `stalenessBars`, `queueDepth` et les quatre mesures de pane sont donc des
// ORPHELINS ASSUMÉS : aucune route server-reproductible n'existe pour eux. Ce qu'il faut en
// retenir est l'inverse de ce que la phrase fausse suggérait — un besoin de gouvernance sur
// l'un d'eux exige un CHAMP COMPTÉ NEUF, JAMAIS un reclassement : ce serait l'erreur r16 à
// l'envers, sur la loi même que cette table existe pour rendre structurelle.
// FORME ≠ ORACLE (r16) : les quatre mesurés du BLOC `measured` sont OPTIONNELS (leur
// absence n'empêche jamais un instantané — ils ne servent qu'à l'affichage) et les comptés
// sont REQUIS et ATTESTÉS (un compteur malformé refuse l'instantané ENTIER plutôt que de
// fabriquer un 0 : un déclencheur ne doit jamais tirer sur un nombre inventé). Mais la
// FORME du record ne se DÉDUIT pas de la famille : `openedAtMs` est mesuré ET requis ET au
// sommet, parce que §8.3 le déclare ainsi dans `ConnTelemetry`. La table porte donc TROIS
// faits indépendants — `fam` (statut d'oracle), `rec` (quel record le porte), `loc` (où il
// vit dans la forme) — et chaque consommateur lit CELUI qui le concerne.
//
// ── Les autres lois §8.3 ───────────────────────────────────────────────────────────────
// • MÉTADONNÉES SEULES : « observer le réseau ne fuit aucune charge utile d'autrui ».
//   L'instantané est une PROJECTION EN LISTE BLANCHE, jamais un spread — il n'existe
//   aucun chemin par lequel un octet de charge utile entre (test : le jeu de clés de la
//   sortie est EXACTEMENT celui de la table + les étiquettes).
// • BORNÉ : anneau LOD à deux étages — les `fine` derniers instantanés en pleine
//   résolution, puis 1-sur-`decim` des plus anciens dans `coarse`. Mémoire bornée
//   fine+coarse, poussée O(1), décimation pilotée par un SEQ interne (jamais une horloge :
//   I7 — deux hôtes qui poussent la même suite gardent le même anneau).
// • ISOLATION PER-APP STRICTE : `net:observe` SANS `net:govern` ⇒ sa PROPRE télémétrie
//   seulement ; le superviseur (les deux) ⇒ la vue globale. *Voir ≠ contrôler* : `net:govern`
//   SEUL ne montre RIEN (contrôler n'est pas un octroi d'observation) ; observateur
//   malformé ⇒ vue VIDE (fail-closed : on ne peut pas prouver à qui appartient quoi).
//
// ── Invariants ─────────────────────────────────────────────────────────────────────────
// Totalité : 0 throw sur toute entrée objet-plat, 0 instantané malformé scellé (chaque
// compteur re-typé, chaque discriminant clos confronté à son set ENTIER) ; A12 : caps
// partout (identifiants, anneau, chemins), ZÉRO regex ; I7 : aucune horloge/entropie lue —
// le temps et les mesures sont INJECTÉS, l'itération est ordonnée.
//
// Threat model (celui de la campagne, N7+) : objet PLAT. Un accesseur PIÉGÉ / un Proxy est
// HORS modèle — les instantanés viennent de la membrane et du driver, code PROPRE de
// l'engine, dont on assainit les RETOURS, pas le comportement. La projection lit néanmoins
// chaque propriété UNE SEULE FOIS (r4), si bien que la promesse « aucun octet de charge
// utile n'entre » ne dépend PAS de cette clause ; ce qui reste hors modèle, et assumé, est
// le seul cas d'un accesseur qui JETTE (il traverserait buildSnapshot).
//
// Réfs : DESIGN-flux-net.md §8.3 (télémétrie, deux familles, isolation), §8.5 (le
// superviseur déclenche sur un ratio, pas un taux), §7.1 (budgetUse) ; N12 membrane.ts
// (ConnView — le point d'instrumentation unique) + grant.ts (BudgetMachine.usage) ;
// N11 session.ts (l'état de session) ; N10 source.ts (les compteurs dataQuality).

import type { Profile } from './grant.ts';
import type { SessionState } from './session.ts';

// ════════════════════════════════════════════════════════════════════════════════════════
// 0. Bornes locales (A12) + gardes.
// ════════════════════════════════════════════════════════════════════════════════════════

export const APP_ID_LEN = 256; //        identifiant d'app
export const CONN_ID_LEN = 256; //       identifiant de connexion (miroir membrane.ts)
export const DOMAIN_LEN = 253; //        clé de domaine (borne DNS, miroir grant.ts)
export const RING_FINE_CAP = 4096; //    étage pleine résolution
export const RING_COARSE_CAP = 4096; //  étage décimé
export const DECIM_CAP = 4096; //        facteur de décimation déclarable

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
/** Un COMPTEUR attesté : entier fini ≥ 0. Ni NaN, ni ∞, ni fractionnaire, ni négatif —
 * un compte ne se fabrique pas (les ratios ont leur propre garde, `isRatio`). */
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
/** Un RATIO de budget : fini dans [0, 1] — `usage()` (N12) le borne déjà, on le re-type ici
 * parce qu'un instantané peut être assemblé par un driver, pas seulement par la membrane. */
const isRatio = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
/** Une MESURE (famille ii) : finie ≥ 0. Jamais requise — son absence est légale. */
const isMeasure = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
/** Une ESTAMPILLE (§8.3 : le record dit `openedAt: **time**`) — FINIE, et rien de plus.
 * r15 : c'est EXACTEMENT le domaine de son PRODUCTEUR, `ConnView.openedAtMs`, que la
 * membrane N12 (scellée) pose depuis un `now` gardé par `isFin` seul — vérifié par
 * exécution : `open(now = 1234.5 | -5 | 1e300)` rend `ok` et stocke la valeur VERBATIM.
 * La juger par `isCount` confondait un HORODATAGE avec un COMPTEUR : une horloge hôte
 * sous-milliseconde (forme `performance.now`) produisait un instantané REFUSÉ — et la
 * famille comptée étant tout-ou-rien, c'est l'instantané ENTIER qui disparaissait :
 * déclencheur §8.5 muet sur une connexion à 99 % de son budget, anneau vide, connexion
 * absente de la vue du superviseur. Le module échouait CLOS, mais la gouvernance qu'il
 * nourrit échouait OUVERT. C'est la classe r5 (`Idle` faisant perdre l'instantané entier)
 * et la règle r14-F2 (« deux domaines qui se touchent doivent COÏNCIDER »), ici appliquée
 * à la LETTRE : ni ≥ 0 ni ≤ MAX_SAFE_INTEGER ne sont dans le domaine du producteur, et les
 * y ajouter ne fermerait que la MOITIÉ de la divergence. L'intégralité n'est d'ailleurs
 * pas ce qui rend une Series byte-identique : un double fractionnaire l'est tout autant —
 * l'argument r12 (au-delà de 2^53, n et n+1 sont le MÊME double) vaut pour un compteur
 * qu'on INCRÉMENTE, pas pour une estampille qu'on ENREGISTRE. Le temps est `isFin` partout
 * ailleurs dans le moteur (membrane, `submit`, fenêtre `SetSchedule`, disjoncteur), et
 * `stalenessBars` — une DURÉE — accepte déjà le fractionnaire par `isMeasure`. */
const isStamp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const PROFILES = new Set<string>(['Fetch', 'Stream', 'Source']);
const STATES = new Set<string>(['Connecting', 'Ready', 'Resuming', 'Down', 'Revoked']);

// ════════════════════════════════════════════════════════════════════════════════════════
// 1. La table SSOT des familles — l'UNIQUE déclaration du statut d'oracle d'un champ.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Le statut d'ORACLE de chaque champ quantitatif de `ConnTelemetry` (§8.3). AJOUTER UN
 * CHAMP SANS L'INSCRIRE ICI le rend inerte des deux côtés (ni déclencheur classé, ni
 * Series) — c'est le défaut VOULU : fail-closed. Les chemins imbriqués sont écrits à plat
 * (`budgetUse.bytesPct`) : un déclencheur nomme un CHEMIN, pas un objet. */
export const FIELDS = Object.freeze({
  // — ConnTelemetry, famille (i) COMPTÉE : byte-identique ⇒ Series + déclencheur REJOUABLE —
  bytesIn: { fam: 'counted', rec: 'conn', loc: 'top' }, //     cumul d'octets entrants
  bytesOut: { fam: 'counted', rec: 'conn', loc: 'top' }, //    cumul d'octets sortants
  msgs: { fam: 'counted', rec: 'conn', loc: 'top' }, //        le COMPTABLE de msgRate
  errors: { fam: 'counted', rec: 'conn', loc: 'top' }, //      incidents de transport
  reconnects: { fam: 'counted', rec: 'conn', loc: 'top' }, //  reprises réussies
  'budgetUse.bytesPct': { fam: 'counted', rec: 'conn', loc: 'top' }, //  cumul/budget — déterministe
  'budgetUse.connsPct': { fam: 'counted', rec: 'conn', loc: 'top' },
  'budgetUse.msgPct': { fam: 'counted', rec: 'conn', loc: 'top' },
  'dataQuality.lateDropped': { fam: 'counted', rec: 'conn', loc: 'top' }, // late-prints droppés (§7.3, I2)
  'dataQuality.gapsDetected': { fam: 'counted', rec: 'conn', loc: 'top' },
  'dataQuality.ticksRejected': { fam: 'counted', rec: 'conn', loc: 'top' },
  'dataQuality.decodeErrors': { fam: 'counted', rec: 'conn', loc: 'top' },
  'dataQuality.schemaMismatches': { fam: 'counted', rec: 'conn', loc: 'top' },
  // — ConnTelemetry, famille (ii) MESURÉE : wall-clock ⇒ bus SEUL, JAMAIS l'oracle —
  // r16 : `openedAtMs` EN FAIT PARTIE. §8.3 énonce la loi comme une ÉNUMÉRATION FERMÉE —
  // « un déclencheur `Govern` CLASSÉ ne lit qu'un COMPTE ou un RATIO-de-budget
  // server-reproductible » — et une estampille n'est NI l'un NI l'autre : le record du
  // design l'écrit `openedAt: **time**` quand tout compté y est `num`, et il ANNOTE
  // « byte-identiques → net:source » sur `bytesIn/bytesOut` et `dataQuality.*` — jamais sur
  // la ligne « errors, reconnects, openedAt // santé ». Le classer compté servait à l'oracle
  // la LECTURE BRUTE de l'horloge hôte, pendant que sa DÉRIVÉE `stalenessBars` (now − …)
  // était refusée : l'incohérence était dans cette table même. Vérifié par exécution — deux
  // hôtes exécutant la MÊME suite logique, seule l'origine d'horloge différant (epoch-ms vs
  // forme `performance.now`), rendaient 13/14 chemins comptés byte-identiques et
  // divergeaient sur celui-ci SEUL ; le déclencheur « openedAtMs > 1e9 » tirait chez l'un et
  // pas chez l'autre, et `seriesPoint` promouvait la valeur dans `net:source` — plan ANALYSE,
  // où `clock:wall` est `[ErrFirewall]`. C'est le « rejeu du superviseur dépendrait d'une
  // valeur device-variable, cassant son propre anti-triche » du design, mot pour mot.
  // Il reste REQUIS et au SOMMET (§8.3 le déclare ainsi), lisible par le tableau de bord via
  // `presentationRead`, et son refus par la porte classée est COMPTÉ (`measuredRefused`) —
  // jamais silencieux. Ce qu'il quitte : la Series et l'oracle.
  openedAtMs: { fam: 'measured', rec: 'conn', loc: 'top' }, // estampille d'ouverture — lecture
  //   BRUTE de l'horloge hôte, non server-reproductible (même critère que `ram`, famille (ii))
  byteRate: { fam: 'measured', rec: 'conn', loc: 'measured' }, // dénominateur wall-clock
  msgRate: { fam: 'measured', rec: 'conn', loc: 'measured' },
  stalenessBars: { fam: 'measured', rec: 'conn', loc: 'measured' }, // now − dernière barre close
  queueDepth: { fam: 'measured', rec: 'conn', loc: 'measured' }, //  jauge de backlog instantanée
  // — PaneTelemetry (§8.3, facette PRÉSENTATION) : la MÊME table les classe, parce que §8.3
  //   leur assigne LUI-MÊME une famille — « drawOps/instances/msgCount … lisibles par un
  //   raisonnement de gouvernance REJOUABLE (drawOps > plafond) ». Les omettre rendait le
  //   déclencheur CANONIQUE du design irrecevable par la porte censée l'autoriser, et
  //   faisait tomber les quatre mesurés en « chemin INCONNU » au lieu de « MESURÉ refusé »
  //   (measuredRefused ne tirait donc jamais pour eux). Transcrire une classification que
  //   §8.3 énonce n'est pas inventer la sémantique du plan d'affichage — que ce module
  //   continue de ne pas appliquer. Le champ `rec` dit QUEL record les porte : un
  //   instantané de CONNEXION n'a pas de drawOps, donc la Series n'en attend pas.
  drawOps: { fam: 'counted', rec: 'pane', loc: 'top' },
  instances: { fam: 'counted', rec: 'pane', loc: 'top' },
  msgCount: { fam: 'counted', rec: 'pane', loc: 'top' },
  cpuPct: { fam: 'measured', rec: 'pane', loc: 'top' },
  gpuPct: { fam: 'measured', rec: 'pane', loc: 'top' },
  lastFrameMs: { fam: 'measured', rec: 'pane', loc: 'top' },
  ram: { fam: 'measured', rec: 'pane', loc: 'top' }, //        résident runtime-variable
} as const); // GELÉE — voir le gel PROFOND ci-dessous.

// r6 : `Object.freeze` est SUPERFICIEL. En r5 j'ai changé les valeurs de la table de
// CHAÎNES en OBJETS {fam, rec} — et par là ROUVERT le trou que r3 avait fermé : la racine
// restait gelée, mais `FIELDS.byteRate.fam = 'counted'` passait, livrant à `classedRead`
// le taux wall-clock que §8.3 interdit à l'oracle, pendant que COUNTED_PATHS (figée au
// chargement) l'excluait toujours — les deux portes DIVERGEAIENT de nouveau. Le test r3
// ne l'a pas vu parce qu'il vérifiait la vue DÉRIVÉE, pas la table LUE par les gardes.
for (const k of Object.keys(FIELDS)) Object.freeze(FIELDS[k as keyof typeof FIELDS]);

type FieldTable = typeof FIELDS;
export type FieldPath = keyof FieldTable;
/** Chemins LISIBLES par un déclencheur classé (les DEUX records — un superviseur gouverne
 * les deux plans) — DÉRIVÉS de la table : le compilateur refuse déjà `'byteRate'`. */
export type CountedPath = { [K in keyof FieldTable]: FieldTable[K]['fam'] extends 'counted' ? K : never }[keyof FieldTable];
export type MeasuredPath = { [K in keyof FieldTable]: FieldTable[K]['fam'] extends 'measured' ? K : never }[keyof FieldTable];

/** Vue « famille seule » de la table — l'ancienne forme, DÉRIVÉE (jamais une 2ᵉ liste). */
export const FIELD_FAMILY: Readonly<Record<FieldPath, 'counted' | 'measured'>> = Object.freeze(
  Object.fromEntries((Object.keys(FIELDS) as FieldPath[]).map((k) => [k, FIELDS[k].fam])) as Record<FieldPath, 'counted' | 'measured'>,
);

/** Les chemins comptés, ORDRE STABLE (I7) — TOUS records confondus. */
export const COUNTED_PATHS: readonly CountedPath[] = Object.freeze(
  (Object.keys(FIELDS) as FieldPath[]).filter((k): k is CountedPath => FIELDS[k].fam === 'counted'),
);
export const MEASURED_PATHS: readonly MeasuredPath[] = Object.freeze(
  (Object.keys(FIELDS) as FieldPath[]).filter((k): k is MeasuredPath => FIELDS[k].fam === 'measured'),
);
/** Les chemins comptés que porte un instantané de CONNEXION — ce que `seriesPoint` promeut.
 * Dérivé de la MÊME table (le champ `rec`), jamais d'une liste parallèle. */
export const CONN_COUNTED_PATHS: readonly CountedPath[] = Object.freeze(
  COUNTED_PATHS.filter((k) => FIELDS[k].rec === 'conn'),
);
/** Les chemins mesurés que porte un instantané de CONNEXION — ce que la porte classée
 * REFUSE en les comptant (`measuredRefused`). */
export const CONN_MEASURED_PATHS: readonly MeasuredPath[] = Object.freeze(
  MEASURED_PATHS.filter((k) => FIELDS[k].rec === 'conn'),
);
/** …et ceux que `ConnTelemetry` range dans son sous-record OPTIONNEL `measured` — le
 * TROISIÈME fait de la table (r16). Un chemin POINTÉ nomme déjà son conteneur
 * (`budgetUse.bytesPct`) ; pour un chemin SIMPLE il faut le DIRE, depuis que `openedAtMs`
 * est mesuré ET au SOMMET (§8.3 le déclare ainsi dans le record, et il est REQUIS quand les
 * quatre du bloc sont facultatifs). Dériver cette liste de la seule FAMILLE — ce qu'elle
 * faisait avant r16 — aurait projeté un `measured.openedAtMs` que le design ne déclare pas
 * et que `rawRead` ne lit pas là : la forme du record aurait suivi une décision d'ORACLE,
 * deux faits que rien n'oblige à coïncider. */
export const CONN_MEASURED_BLOCK: readonly MeasuredPath[] = Object.freeze(
  CONN_MEASURED_PATHS.filter((k) => FIELDS[k].loc === 'measured'),
);

/** La famille d'un chemin — TOTAL : un chemin hors table (forgé, ou un champ neuf non
 * déclaré) rend `null`, et `null` n'ouvre AUCUNE des deux portes. `hasOwn` : jamais
 * l'accesseur prototype (doctrine N4 — `familyOf('toString')` ne rend pas une famille). */
export function recordOf(path: unknown): 'conn' | 'pane' | null {
  if (typeof path !== 'string' || !Object.hasOwn(FIELDS, path)) return null;
  return FIELDS[path as FieldPath].rec;
}

export function familyOf(path: unknown): 'counted' | 'measured' | null {
  if (typeof path !== 'string' || !Object.hasOwn(FIELDS, path)) return null;
  return FIELDS[path as FieldPath].fam;
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 2. L'instantané — projection en LISTE BLANCHE (métadonnées seules).
// ════════════════════════════════════════════════════════════════════════════════════════

export interface BudgetUse { readonly bytesPct: number; readonly connsPct: number; readonly msgPct: number }
export interface DataQuality {
  readonly lateDropped: number; readonly gapsDetected: number; readonly ticksRejected: number;
  readonly decodeErrors: number; readonly schemaMismatches: number;
}

/** Famille (ii) — toutes OPTIONNELLES (`null` = non mesurée) : leur absence n'empêche
 * jamais un instantané, puisqu'elles ne servent qu'à l'affichage. */
export interface Measured {
  readonly byteRate: number | null; readonly msgRate: number | null;
  readonly stalenessBars: number | null; readonly queueDepth: number | null;
}

/** `ConnTelemetry` (§8.3) — ÉTIQUETTES + famille comptée + famille mesurée. AUCUN champ de
 * charge utile n'existe : la structure elle-même interdit la fuite. */
/** Les états qu'une CONNEXION peut rapporter (§8.3 en fixe cinq). `Idle` — 6ᵉ inhabitant
 * de `SessionState` (N11) — en est ABSENT à raison : une session qui n'a pas composé n'a
 * pas de connexion à décrire. Le TYPE le dit désormais, au lieu de promettre `SessionState`
 * et d'en refuser un membre à l'exécution : un hôte qui passait `session.state()` perdait
 * l'instantané ENTIER (la famille comptée est tout-ou-rien) dès qu'un flux était déclaré
 * mais pas encore composé. */
export type ReportedState = Exclude<SessionState, 'Idle'>;

export interface ConnTelemetry {
  readonly connId: string; readonly appId: string; readonly domaine: string;
  readonly profil: Profile; readonly state: ReportedState;
  readonly bytesIn: number; readonly bytesOut: number; readonly msgs: number;
  readonly errors: number; readonly reconnects: number; readonly openedAtMs: number;
  readonly budgetUse: BudgetUse;
  readonly dataQuality: DataQuality;
  readonly measured: Measured;
}

/** Les étiquettes, séparées des quantités : elles n'ont pas de famille (ce ne sont pas des
 * nombres à déclencher) mais elles sont GARDÉES comme tout le reste. */
export interface SnapshotInput {
  readonly connId: unknown; readonly appId: unknown; readonly domaine: unknown;
  readonly profil: unknown; readonly state: unknown;
  readonly bytesIn: unknown; readonly bytesOut: unknown; readonly msgs: unknown;
  readonly errors: unknown; readonly reconnects: unknown; readonly openedAtMs: unknown;
  readonly budgetUse: unknown;
  readonly dataQuality: unknown;
  /** Famille (ii) — facultative en BLOC et champ par champ. */
  readonly measured?: unknown;
}

/** Le REGISTRE d'attestation (r3) — un `WeakSet` de portée MODULE, jamais une propriété
 * portée par l'objet. Un instantané n'est « le nôtre » que si `buildSnapshot` l'y a INSCRIT.
 *
 * r2 avait posé une marque `Symbol` NON ÉNUMÉRABLE sur l'objet, en croyant cela
 * infalsifiable : c'était faux, et le contournement remarchait verbatim —
 * `Object.getOwnPropertySymbols` IGNORE `enumerable:false` (la non-énumérabilité cache
 * d'`Object.keys`/JSON, jamais de la RÉFLEXION), si bien qu'un appelant récupérait le
 * Symbol sur n'importe quel instantané rendu et le REPOSAIT sur un forgé porteur de charge
 * utile. Un WeakSet renverse la propriété : rien n'est sur l'objet, la seule référence au
 * registre vit dans cette portée, et on ne peut pas s'inscrire dans un ensemble qu'on ne
 * peut pas nommer. (Les entrées ne fuient pas : clés FAIBLES.) */
const ATTESTED = new WeakSet<object>();


/** Assemble un instantané ATTESTÉ. Les comptés sont REQUIS et re-typés un par un — un
 * compteur malformé refuse l'instantané ENTIER (jamais un 0 fabriqué : un déclencheur
 * classé ne doit pas pouvoir tirer sur un nombre inventé, et une Series ne porte pas de
 * trou). Les mesurés sont facultatifs : malformés ⇒ `null` (présentation dégradée), jamais
 * un refus (l'affichage n'est pas l'oracle). TOTAL : 0 throw. */
export function buildSnapshot(input: unknown): { ok: ConnTelemetry } | { err: readonly string[] } {
  const e: string[] = [];
  if (!isObj(input)) return { err: ['télémétrie : instantané record attendu'] };
  const i = input as unknown as SnapshotInput;
  // LECTURE UNIQUE (r4) : chaque propriété est lue UNE FOIS dans un local, VALIDÉE sur ce
  // local, puis PROJETÉE depuis lui. La version précédente validait `i.connId` puis
  // projetait `i.connId` — deux lectures — si bien qu'une source rendant deux valeurs
  // différentes faisait ATTESTER ce que le validateur venait de refuser. Le modèle de
  // menace de la campagne place les accesseurs piégés HORS modèle (cf. § Threat model
  // ci-dessous), donc ce n'était pas une brèche in-model ; mais la lecture unique rend la
  // promesse « aucun octet de charge utile n'entre » INCONDITIONNELLE plutôt que
  // subordonnée à une clause — et elle ne coûte rien.
  const connId = i.connId, appId = i.appId, domaine = i.domaine, profil = i.profil, state = i.state;
  const counts: Record<string, unknown> = {};
  for (const k of ['bytesIn', 'bytesOut', 'msgs', 'errors', 'reconnects', 'openedAtMs'] as const) counts[k] = i[k];
  const bu = i.budgetUse;
  const buV: Record<string, unknown> = {};
  if (isObj(bu)) for (const k of ['bytesPct', 'connsPct', 'msgPct'] as const) buV[k] = bu[k];
  const dq = i.dataQuality;
  const dqV: Record<string, unknown> = {};
  if (isObj(dq)) for (const k of ['lateDropped', 'gapsDetected', 'ticksRejected', 'decodeErrors', 'schemaMismatches'] as const) dqV[k] = dq[k];

  if (!isStr(connId, CONN_ID_LEN)) e.push('télémétrie : connId string 1..256 attendu');
  if (!isStr(appId, APP_ID_LEN)) e.push('télémétrie : appId string 1..256 attendu');
  if (!isStr(domaine, DOMAIN_LEN)) e.push('télémétrie : domaine string 1..253 attendu');
  if (typeof profil !== 'string' || !PROFILES.has(profil)) e.push('télémétrie : profil hors set clos (Fetch|Stream|Source)');
  if (typeof state !== 'string' || !STATES.has(state)) e.push('télémétrie : state hors set clos (Connecting|Ready|Resuming|Down|Revoked)');
  for (const k of ['bytesIn', 'bytesOut', 'msgs', 'errors', 'reconnects'] as const) {
    if (!isCount(counts[k])) e.push(`télémétrie : ${k} — compte entier fini ≥ 0 attendu (jamais fabriqué)`);
  }
  // r15 : l'estampille n'est PAS un compteur — son domaine est celui de son producteur (isFin).
  if (!isStamp(counts.openedAtMs)) e.push('télémétrie : openedAtMs — estampille FINIE attendue (le domaine EXACT de son producteur, ConnView/membrane N12 : isFin — un horodatage n\'est pas un compte)');
  if (!isObj(bu)) e.push('télémétrie : budgetUse record attendu');
  else for (const k of ['bytesPct', 'connsPct', 'msgPct'] as const) {
    if (!isRatio(buV[k])) e.push(`télémétrie : budgetUse.${k} — ratio fini 0..1 attendu`);
  }
  if (!isObj(dq)) e.push('télémétrie : dataQuality record attendu');
  else for (const k of ['lateDropped', 'gapsDetected', 'ticksRejected', 'decodeErrors', 'schemaMismatches'] as const) {
    if (!isCount(dqV[k])) e.push(`télémétrie : dataQuality.${k} — compte entier fini ≥ 0 attendu`);
  }
  if (e.length > 0) return { err: e };
  const m = i.measured;
  const mo = isObj(m) ? m : null; //  bloc absent/malformé ⇒ toutes les mesures nulles
  const measured = {} as Record<string, number | null>;
  for (const k of CONN_MEASURED_BLOCK) { const v = mo !== null ? mo[k] : undefined; measured[k] = isMeasure(v) ? v : null; } // lecture UNIQUE ici aussi ; r16 : le BLOC, pas la famille
  // Projection en LISTE BLANCHE — champ par champ, JAMAIS un spread de l'entrée : c'est le
  // seul rempart mécanique contre une fuite de charge utile (§8.3 « métadonnées seules »).
  // Projection depuis les LOCAUX VALIDÉS — jamais une relecture de l'entrée (r4).
  const out: ConnTelemetry = {
    connId: connId as string, appId: appId as string, domaine: domaine as string,
    profil: profil as Profile, state: state as ReportedState,
    bytesIn: counts.bytesIn as number, bytesOut: counts.bytesOut as number, msgs: counts.msgs as number,
    errors: counts.errors as number, reconnects: counts.reconnects as number, openedAtMs: counts.openedAtMs as number,
    budgetUse: { bytesPct: buV.bytesPct as number, connsPct: buV.connsPct as number, msgPct: buV.msgPct as number },
    dataQuality: {
      lateDropped: dqV.lateDropped as number, gapsDetected: dqV.gapsDetected as number, ticksRejected: dqV.ticksRejected as number,
      decodeErrors: dqV.decodeErrors as number, schemaMismatches: dqV.schemaMismatches as number,
    },
    measured: measured as unknown as Measured,
  };
  // GELÉ puis INSCRIT (r3). Le gel ferme la retouche EN PLACE : sans lui, `viewFor` et
  // l'anneau rendent des ALIAS VIVANTS, et réécrire `vue[0].budgetUse.bytesPct = 0` sur
  // l'original gardait l'attestation — un déclencheur §8.5 (« bytesPct > 0.9 ») cessait de
  // tirer, la Series promouvait la valeur réécrite, et un `payload` ajouté après coup
  // ressortait par la vue. Les sous-records sont gelés AUSSI : geler la racine seule
  // laisserait `snap.budgetUse.bytesPct` réassignable.
  Object.freeze(out.budgetUse); Object.freeze(out.dataQuality); Object.freeze(out.measured);
  Object.freeze(out);
  ATTESTED.add(out); //  l'inscription est le SEUL moyen d'être attesté, et elle n'est faite qu'ici
  return { ok: out };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 3. Les DEUX portes de l'oracle — même table, donc jamais divergentes.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Défense EN COUCHES du bord de lecture (les instantanés reçus sont host-form) :
 * `isSnapshot` prouve que les DÉRÉFÉRENCEMENTS sont sûrs (aucun throw), `num` prouve que
 * la VALEUR lue en est une. Sans ce second étage, un instantané forgé à champ compté
 * ABSENT rendait `undefined` — ni un nombre ni le `null` du contrat : un TROU se glissait
 * dans une Series (§8.3 l'interdit) et un déclencheur comparait de l'`undefined`. */
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Lecture d'un SOUS-RECORD tolérante (r3). L'attestation prouve la PROVENANCE, pas la
 * forme instantanée : `isSnapshot` ayant cessé d'être une garde de forme en r2, un
 * `s.budgetUse.bytesPct` JETAIT dès que le sous-record manquait — l'invariant « 0 throw »
 * ne peut pas dépendre du fait qu'aucun chemin n'y mène aujourd'hui. */
const sub = (o: unknown, k: string): unknown => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined);

/** Lit un champ d'un instantané SANS égard à sa famille — usage PRÉSENTATION/bus seul.
 * Interne : les deux portes publiques passent par elle après avoir tranché la famille. */
function rawRead(s: ConnTelemetry, path: FieldPath): number | null {
  switch (path) {
    case 'bytesIn': return num(s.bytesIn);
    case 'bytesOut': return num(s.bytesOut);
    case 'msgs': return num(s.msgs);
    case 'errors': return num(s.errors);
    case 'reconnects': return num(s.reconnects);
    case 'openedAtMs': return num(s.openedAtMs);
    case 'budgetUse.bytesPct': return num(sub(s.budgetUse, 'bytesPct'));
    case 'budgetUse.connsPct': return num(sub(s.budgetUse, 'connsPct'));
    case 'budgetUse.msgPct': return num(sub(s.budgetUse, 'msgPct'));
    case 'dataQuality.lateDropped': return num(sub(s.dataQuality, 'lateDropped'));
    case 'dataQuality.gapsDetected': return num(sub(s.dataQuality, 'gapsDetected'));
    case 'dataQuality.ticksRejected': return num(sub(s.dataQuality, 'ticksRejected'));
    case 'dataQuality.decodeErrors': return num(sub(s.dataQuality, 'decodeErrors'));
    case 'dataQuality.schemaMismatches': return num(sub(s.dataQuality, 'schemaMismatches'));
    case 'byteRate': return num(sub(s.measured, 'byteRate'));
    case 'msgRate': return num(sub(s.measured, 'msgRate'));
    case 'stalenessBars': return num(sub(s.measured, 'stalenessBars'));
    case 'queueDepth': return num(sub(s.measured, 'queueDepth'));
    default: return null; // set CLOS confronté en entier — un chemin neuf non câblé rend null
  }
}

export interface ClassedReader {
  /** LE lecteur d'un déclencheur `Govern` CLASSÉ (§8.3/§8.5). Rend un nombre SSI le chemin
   * est de la famille COMPTÉE ; un chemin MESURÉ (ou hors table, ou forgé) rend `null` —
   * et la tentative est COMPTÉE, jamais silencieuse. Un déclencheur sur `null` ne tire
   * pas : le rejeu du superviseur ne dépend donc d'aucune valeur device-variable. */
  read(s: unknown, path: unknown): number | null;
  counters(): { readonly reads: number; readonly measuredRefused: number; readonly notCarried: number; readonly unknownPath: number; readonly malformed: number };
}

export function makeClassedReader(): ClassedReader {
  const c = { reads: 0, measuredRefused: 0, notCarried: 0, unknownPath: 0, malformed: 0 };
  return {
    read(s: unknown, path: unknown): number | null {
      if (!isSnapshot(s)) { c.malformed++; return null; }
      const fam = familyOf(path);
      if (fam === null) { c.unknownPath++; return null; } //     hors table : fail-closed
      if (fam === 'measured') { c.measuredRefused++; return null; } // §8.3 — la loi
      // r6 : un chemin COMPTÉ que CE record ne porte pas (les champs PaneTelemetry sur un
      // instantané de connexion) n'est pas une LECTURE — il était compté `reads` tout en
      // rendant null, donc un déclencheur que l'opérateur croit armé restait inerte SANS
      // trace distinctive. La tentative doit rester observable (en-tête : « jamais
      // silencieuse »), et la porte doit dire QUEL record fournirait ce chemin.
      if (FIELDS[path as FieldPath].rec !== 'conn') { c.notCarried++; return null; }
      c.reads++;
      return rawRead(s, path as FieldPath);
    },
    counters: () => ({ ...c }),
  };
}

/** Lecture PRÉSENTATION (bus/affichage) — les DEUX familles, parce que l'affichage a le
 * droit de montrer un débit. Ce lecteur n'est JAMAIS celui d'un déclencheur classé : la
 * séparation des deux fonctions EST la séparation des deux plans. */
export function presentationRead(s: unknown, path: unknown): number | null {
  if (!isSnapshot(s) || familyOf(path) === null) return null;
  return rawRead(s, path as FieldPath);
}

/** Un point de `Series` promouvable en `net:source` : les chemins COMPTÉS seuls, dans
 * l'ORDRE STABLE de la table (I7 — byte-identique cross-process). Un instantané malformé
 * ⇒ `null` : une Series ne porte pas de trou (et `buildSnapshot` a déjà refusé les
 * comptes non attestés, donc ce `null` ne signale qu'un objet forgé). */
export function seriesPoint(s: unknown): { readonly path: CountedPath; readonly value: number }[] | null {
  if (!isSnapshot(s)) return null;
  const out: { path: CountedPath; value: number }[] = [];
  for (const p of CONN_COUNTED_PATHS) { //  ce que porte un instantané de CONNEXION
    const v = rawRead(s, p);
    if (v === null) return null; //  un compté absent = instantané non attesté
    out.push({ path: p, value: v });
  }
  return out;
}

/** Un instantané ATTESTÉ — c'est-à-dire PROJETÉ par `buildSnapshot`, seul poseur de la
 * marque (r2). Remplace l'ancienne garde de FORME, qui laissait passer tout objet ayant la
 * bonne silhouette : un forgé porteur de `payload`/`headers` (et de discriminants hors set
 * clos) traversait alors `viewFor` VERBATIM, faisant mentir le « aucun chemin par lequel un
 * octet de charge utile entre » de l'en-tête. La marque rend les TROIS bords de lecture
 * forts d'un coup, en O(1) et sans re-projeter. */
function isSnapshot(s: unknown): s is ConnTelemetry {
  return typeof s === 'object' && s !== null && ATTESTED.has(s);
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 4. L'anneau LOD — borné, décimé, DÉTERMINISTE.
// ════════════════════════════════════════════════════════════════════════════════════════

/** Anneau à DEUX étages (§8.3 « snapshots décimés (anneau LOD) ») : les `fine` derniers
 * instantanés en pleine résolution ; en sortant du fin, 1 sur `decim` descend dans le
 * grossier (les autres sont perdus — c'est la définition d'un LOD). Mémoire bornée
 * fine+coarse par construction, poussée O(1) amortie. La décimation suit un SEQ INTERNE,
 * jamais une horloge : deux hôtes qui poussent la même suite obtiennent le MÊME anneau
 * (I7). Les pertes sont COMPTÉES (`decimated`) — un LOD qui jette en silence mentirait
 * sur sa propre résolution. */
export interface TelemetryRing {
  push(s: unknown): boolean; //           false = instantané malformé (compté, jamais accepté)
  /** L'anneau entier, du PLUS ANCIEN au plus récent : grossier ++ fin. */
  snapshots(): readonly ConnTelemetry[];
  size(): number;
  counters(): { readonly pushed: number; readonly promoted: number; readonly decimated: number; readonly evicted: number; readonly malformed: number };
}

export function makeTelemetryRing(opts: unknown): { ok: TelemetryRing } | { err: readonly string[] } {
  const o = isObj(opts) ? opts : null;
  if (o === null) return { err: ['anneau LOD : options {fine, coarse, decim} attendues'] };
  const fineCap = o.fine, coarseCap = o.coarse, decim = o.decim;
  if (!isIntIn(fineCap, 1, RING_FINE_CAP)) return { err: [`anneau LOD : fine entier 1..${RING_FINE_CAP} attendu`] };
  if (!isIntIn(coarseCap, 0, RING_COARSE_CAP)) return { err: [`anneau LOD : coarse entier 0..${RING_COARSE_CAP} attendu`] };
  if (!isIntIn(decim, 2, DECIM_CAP)) return { err: [`anneau LOD : decim entier 2..${DECIM_CAP} attendu (1 ne décime pas)`] };
  // r1-F4 : le rang voyage AVEC l'élément, jamais dans une table indexée par IDENTITÉ —
  // pousser DEUX FOIS le même objet écrasait son rang et le `?? 0` de repli le promouvait
  // systématiquement : deux hôtes poussant la même SUITE DE VALEURS obtenaient alors des
  // anneaux différents, ce que l'invariant I7 du module interdit noir sur blanc.
  const fine: { readonly snap: ConnTelemetry; readonly rank: number }[] = [];
  const coarse: ConnTelemetry[] = [];
  let seq = 0;
  const c = { pushed: 0, promoted: 0, decimated: 0, evicted: 0, malformed: 0 };
  return {
    ok: {
      push(s: unknown): boolean {
        // r1-F5 : le bord d'ÉCRITURE RE-PROJETTE (il ne se contente pas d'une garde de
        // forme). Sans cela un objet passant `isSnapshot` mais porteur de `payload`/
        // `headers` — et de `profil`/`state` hors set clos — entrait tel quel dans l'anneau
        // et ressortait VERBATIM par snapshots()/viewFor : le « aucun chemin par lequel un
        // octet de charge utile entre » de l'en-tête devenait faux. C'est le seul chemin
        // d'écriture de l'anneau : il doit être aussi fort que buildSnapshot.
        const r = buildSnapshot(s);
        if (!('ok' in r)) { c.malformed++; return false; }
        fine.push({ snap: r.ok, rank: seq });
        seq++;
        c.pushed++;
        if (fine.length > (fineCap as number)) {
          const out = fine.shift() as { snap: ConnTelemetry; rank: number };
          if (out.rank % (decim as number) === 0 && (coarseCap as number) > 0) {
            coarse.push(out.snap);
            c.promoted++;
            if (coarse.length > (coarseCap as number)) { coarse.shift(); c.evicted++; }
          } else c.decimated++;
        }
        return true;
      },
      snapshots: () => Object.freeze([...coarse, ...fine.map((f) => f.snap)]),
          size: () => coarse.length + fine.length,
      counters: () => ({ ...c }),
    },
  };
}

const isIntIn = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

// ════════════════════════════════════════════════════════════════════════════════════════
// 5. Isolation per-app — *voir* ≠ *contrôler*.
// ════════════════════════════════════════════════════════════════════════════════════════

export const CAP_OBSERVE = 'net:observe';
export const CAP_GOVERN = 'net:govern';

export interface Viewer { readonly appId: unknown; readonly caps: unknown }

/** Quelle télémétrie cet observateur a-t-il le droit de voir (§8.3) ?
 *   • `net:observe` + `net:govern` (le SUPERVISEUR) ⇒ la vue GLOBALE, toutes apps.
 *   • `net:observe` seul                            ⇒ sa PROPRE télémétrie, rien d'autre.
 *   • `net:govern` seul                             ⇒ RIEN — « voir ≠ contrôler : deux
 *     capacités distinctes » : détenir le plan de contrôle n'octroie aucune observation.
 *   • observateur malformé                          ⇒ RIEN (fail-closed : sans appId
 *     attesté on ne peut même pas décider ce qui est « sien »).
 * TOTAL, et l'ordre d'entrée est préservé (I7). */
export function viewFor(viewer: unknown, snapshots: unknown): readonly ConnTelemetry[] {
  const EMPTY: readonly ConnTelemetry[] = Object.freeze([]);
  if (!isObj(viewer) || !Array.isArray(snapshots)) return EMPTY;
  const v = viewer as unknown as Viewer;
  if (!isStr(v.appId, APP_ID_LEN) || !Array.isArray(v.caps)) return EMPTY;
  let observe = false, govern = false;
  for (const cap of v.caps) { if (cap === CAP_OBSERVE) observe = true; else if (cap === CAP_GOVERN) govern = true; }
  if (!observe) return EMPTY; //                     govern SEUL ne montre rien
  const own = v.appId as string;
  const out: ConnTelemetry[] = [];
  for (const s of snapshots) {
    if (!isSnapshot(s)) continue; //                 un forgé n'entre pas dans une vue
    if (govern || (s as ConnTelemetry).appId === own) out.push(s as ConnTelemetry);
  }
  return Object.freeze(out);
}
